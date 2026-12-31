import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readRegistry } from "@flowbrain/core";
import { createAgent, extractResults } from "../src/agent.js";
import { splitBatches } from "../src/batches.js";
import { edit } from "../src/editing.js";
import { execute } from "../src/main.js";
import { claudeCode } from "../src/providers.js";
import { createViewerServer, type ViewerServer } from "../src/viewer-server.js";

/**
 * "Request all": a batch of rules split by repo (in parallel) and by batch, with a fake agent that answers the
 * four outcomes (a verified, b already covered, c the code does not satisfy it, d cannot be tested without touching code).
 * A batch that fails does not stop the others.
 */
let dir: string, reg: string, fake: string, s: ViewerServer;
const w = async (path: string, text: string) => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), text);
};
function httpRequest(method: string, path: string, body?: unknown): Promise<{ status: number; json: Record<string, unknown>; body: string }> {
  const port = (s.server.address() as { port: number }).port;
  const data = body === undefined ? null : JSON.stringify(body);
  return new Promise((ok, wrong) => {
    const req = request({ host: "127.0.0.1", port: port, method: method, path: path, headers: { host: `127.0.0.1:${port}`, "x-flowbrain-token": s.token, ...(data ? { "content-type": "application/json" } : {}) } }, (res) => {
      let t = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => (t += c));
      res.on("end", () => {
        let json: Record<string, unknown> = {};
        try { json = JSON.parse(t) as Record<string, unknown>; } catch { /* html */ }
        ok({ status: res.statusCode ?? 0, json, body: t });
      });
    });
    req.on("error", wrong);
    req.end(data ?? undefined);
  });
}
type Tr = Record<string, any>;
async function status(): Promise<{ jobs: Tr[]; runs: Tr[] }> {
  return (await httpRequest("GET", "/api/agent")).json as unknown as { jobs: Tr[]; runs: Tr[] };
}
async function waitBatch(id: string): Promise<Tr[]> {
  for (let i = 0; i < 300; i++) {
    const e = await status();
    if (e.runs.find((l) => l["id"] === id)?.["status"] === "finished") return e.jobs.filter((t) => t["run"] === id);
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("el lote no terminó");
}
const rule = (repo: string, id: string, extra = "") => ({ brain: "shop", feature: "feat-pedidos", rule: id, repo, line: `- Brain shop, feat-pedidos (Pedidos), rule ${id} [business]: text ${id}${extra}` });
const ids = (repo: string, n: number) => Array.from({ length: n }, (_, i) => `${repo.replace("repo-", "")}-${i + 1}`);

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-lote-"));
  reg = join(dir, ".flowbrain");
  for (const [folder, id] of [["api", "repo-api"], ["web", "repo-web"]] as const) {
    await w(`repos/${folder}/package.json`, `{ "name": "${folder}", "dependencies": { "express": "4" } }\n`);
    await w(`repos/${folder}/src/main.ts`, 'import { Router } from "express";\nexport const router = Router();\nrouter.get("/orders", (_q, r) => r.end());\n');
    // The tests the stand-in agent says it wrote or found.
    const named = [...ids(id, 18), "lenta-1"].map((x) => `it("${x} funciona", () => {});\nit("${x} ya estaba", () => {});`).join("\n");
    await w(`repos/${folder}/src/main.test.ts`, named);
    await w(`repos/${folder}/src/viejo.test.ts`, named);
    execFileSync("git", ["init", "-q"], { cwd: join(dir, "repos", folder) });
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "add", "."], { cwd: join(dir, "repos", folder) });
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "x"], { cwd: join(dir, "repos", folder) });
    void id;
  }
  await mkdir(reg, { recursive: true });
  await writeFile(join(reg, "flowbrain.yaml"), "version: 1\nbrains:\n  - name: shop\n    repos: [{ path: ../repos/api, id: repo-api }, { path: ../repos/web, id: repo-web }]\n");
  expect((await execute(["brains", "apply", "--root", reg], {}, dir)).code).toBe(0);
  const rules = [...ids("repo-api", 18), ...ids("repo-web", 4), "lenta-1"].map((id) => `  - id: ${id}\n    text: "texto ${id}"\n    type: business\n    files: [${id.startsWith("web") ? "repo-web" : "repo-api"}:src/main.ts]`);
  await writeFile(join(reg, "shop/product/feat-pedidos.md"), ["---", "id: feat-pedidos", "type: feat", 'name: "Pedidos"', 'summary: "Alta de pedidos."', "code:", "  - repo-api:src/main.ts", "  - repo-web:src/main.ts", "specs:", ...rules, "---", "# Pedidos", ""].join("\n"));
  expect((await execute(["brains", "apply", "--root", reg], {}, dir)).code).toBe(0);

  fake = join(dir, "claude-falso.mjs");
  await writeFile(fake, [
    "#!/usr/bin/env node",
    'import { appendFileSync, readFileSync } from "node:fs";',
    "const a = process.argv.slice(2);",
    'if (a[0] === "--version") { console.log("9.9.9 (Claude Code)"); process.exit(0); }',
    'if (a[0] === "auth") { console.log(JSON.stringify({ loggedIn: true })); process.exit(0); }',
    'const prompt = readFileSync(0, "utf8");',
    "const desde = Date.now();",
    "const repo = (/repo (repo-[a-z]+)/.exec(prompt) || [])[1];",
    "const reglas = [...prompt.matchAll(/rule ([a-z0-9-]+) \\[/g)].map((m) => m[1]);",
    'if (prompt.includes("lenta-1")) await new Promise((r) => setTimeout(r, 20000));',
    'await new Promise((r) => setTimeout(r, 500));',
    `appendFileSync(${JSON.stringify(join(dir, "tandas.jsonl"))}, JSON.stringify({ repo, rules: reglas, from: desde, to: Date.now(), model: a[a.indexOf("--model") + 1], args: a }) + "\\n");`,
    'if (prompt.includes("FALLA")) { console.error("se cayó el agente"); process.exit(1); }',
    "const salida = reglas.map((r, i) => {",
    '  const base = { brain: "shop", feature: "feat-pedidos", rule: r };',
    '  const k = i % 4;',
    '  if (k === 0) return { ...base, result: "a", tests: [`${repo}:src/main.test.ts::${r} funciona`] };',
    '  if (k === 1) return { ...base, result: "b", tests: [`${repo}:src/viejo.test.ts::${r} ya estaba`] };',
    '  if (k === 2) return { ...base, result: "c", today: "src/main.ts#L3: responde sin validar", change: "Validar el cuerpo antes de responder.", test: `it("${r}", () => { expect(1).toBe(2) })` };',
    '  return { ...base, result: "d", adjustment: "Exportar la función para poder probarla." };',
    "});",
    'const ev = (o) => console.log(JSON.stringify(o));',
    'ev({ type: "system", subtype: "init", model: "claude-sonnet-5-6" });',
    'ev({ type: "assistant", message: { content: [{ type: "text", text: "Miro cómo testea el repo." }] } });',
    'ev({ type: "result", subtype: "success", is_error: false, result: "Listo.\\n```flowbrain-results\\n" + JSON.stringify(salida) + "\\n```", total_cost_usd: 0.1 });',
  ].join("\n"));
  await chmod(fake, 0o755);
  const apply = async (ed: Parameters<typeof edit>[1]) => edit(await readRegistry(reg), ed);
  s = createViewerServer(reg, { agent: createAgent(() => readRegistry(reg), { providers: [claudeCode(process.execPath, [fake])], apply: apply }) });
  await new Promise<void>((ok) => s.server.listen(0, "127.0.0.1", ok));
}, 90_000);
afterAll(async () => {
  await new Promise((ok) => s.server.close(ok));
  await rm(dir, { recursive: true, force: true });
});

describe("batches", () => {
  it("splits as evenly as possible, without exceeding 15", () => {
    expect([1, 10, 15, 16, 20, 30, 31, 45].map((n) => splitBatches(Array.from({ length: n }, (_, i) => i), 15, (x) => [String(x)])[0]!.items.length)).toEqual([1, 10, 15, 8, 10, 15, 11, 15]);
  });
  it("reads the results block and discards what is no good", () => {
    const ok = '```flowbrain-results\n[{"brain":"c","feature":"feat-x","rule":"r","result":"A","tests":["repo-a:src/x.test.ts::va"]},{"brain":"c","feature":"feat-x","rule":"s","result":"c"},{"brain":"c","feature":"feat-x","rule":"t","result":"a","tests":["suelto"]}]\n```';
    const r = extractResults(ok);
    expect(r.results.map((x) => `${x.rule}:${x.result}`)).toEqual(["r:a"]);
    expect(r.errors).toHaveLength(2);
    expect(extractResults("nada").errors[0]).toContain("flowbrain-results");
  });
  it("still accepts the old flowbrain-resultados block name", () => {
    const old = '```flowbrain-resultados\n[{"brain":"c","feature":"feat-x","rule":"r","result":"a","tests":["repo-a:src/x.test.ts::va"]}]\n```';
    const r = extractResults(old);
    expect(r.errors).toEqual([]);
    expect(r.results.map((x) => `${x.rule}:${x.result}`)).toEqual(["r:a"]);
  });
});

describe("request all", () => {
  it("the viewer knows which providers there are and with which models; Claude Code's carries the default marked", async () => {
    const page = (await httpRequest("GET", "/")).body;
    expect(page).toContain('"providers":[{"id":"claude-code"');
    const p = ((await status()) as unknown as { providers: Array<{ models: Array<{ id: string; default?: boolean }> }> }).providers[0]!;
    expect(p.models.map((m) => m.id)).toEqual(["fable", "opus", "sonnet", "haiku"]);
    expect(p.models.filter((m) => m.default).map((m) => m.id)).toEqual(["opus"]);
  });

  it("splits by repo in parallel and by batch, a failed batch does not stop the others, and notes the four outcomes", async () => {
    const rules = [...ids("repo-api", 18).map((id, i) => rule("repo-api", id, i === 0 ? " FALLA" : "")), ...ids("repo-web", 4).map((id) => rule("repo-web", id))];
    const r = await httpRequest("POST", "/api/agent/run", { rules: rules, provider: "claude-code", model: "sonnet" });
    expect(r.status).toBe(200);
    const jobs = await waitBatch((r.json["run"] as Tr)["id"]);
    expect(jobs.map((t) => `${t["repo"]} ${t["batch"].n}/${t["batch"].of}`).sort()).toEqual(["repo-api 1/2", "repo-api 2/2", "repo-web 1/1"]);
    const api1 = jobs.find((t) => t["repo"] === "repo-api" && t["batch"].n === 1)!, api2 = jobs.find((t) => t["repo"] === "repo-api" && t["batch"].n === 2)!, web = jobs.find((t) => t["repo"] === "repo-web")!;
    expect(api1["status"]).toBe("failure");
    expect(api1["error"]).toContain("se cayó el agente");
    expect(api2["status"]).toBe("finished");
    expect(web["status"]).toBe("finished");
    expect(web["costUsd"]).toBe(0.1);
    // An alias is requested; the exact version is the one the agent says it used.
    expect(web["model"]).toBe("sonnet");
    expect(web["usedModel"]).toBe("claude-sonnet-5-6");

    // Four outcomes, noted on the page.
    expect(web["results"].map((x: Tr) => `${x["rule"]}:${x["result"]}`)).toEqual(["web-1:a", "web-2:b", "web-3:c", "web-4:d"]);
    const page = await readFile(join(reg, "shop/product/feat-pedidos.md"), "utf8");
    expect(page).toContain("tests:\n      - repo-web:src/main.test.ts::web-1 funciona");
    expect(page).toContain("repo-web:src/viejo.test.ts::web-2 ya estaba");
    expect(page).toMatch(/finding:\n\s+result: "?code_does_not_comply"?/);
    expect(page).toContain('today: "src/main.ts#L3: responde sin validar"');
    expect(page).toMatch(/result: "?not_testable"?/);
    expect(page).toContain("Exportar la función");

    // Repos in parallel; within each repo, one batch after another if they touch the same (here, the same feature).
    const log = (await readFile(join(dir, "tandas.jsonl"), "utf8")).trim().split("\n").map((l) => JSON.parse(l) as { repo: string; from: number; to: number; model: string; args: string[]; rules: string[] });
    const [t1, t2] = log.filter((x) => x.repo === "repo-api").sort((a, b) => a.from - b.from);
    const tw = log.find((x) => x.repo === "repo-web")!;
    expect(t2!.from).toBeGreaterThanOrEqual(t1!.to - 50);
    expect(tw.from).toBeLessThan(t1!.to);
    expect(tw.model).toBe("sonnet");
    expect(tw.args).toContain("Bash(git push:*)");
    expect(log.map((x) => x.rules.length).sort()).toEqual([4, 9, 9]);
  }, 60_000);

  it("several batches of a repo work at the same time, never two that cite a same file, also between two requests", async () => {
    const cites = (id: string, n: number, file: string) => Array.from({ length: n }, (_, i) => rule("repo-api", `${id}-${i}`, `. Fulfilled by: repo-api:src/${file}.ts#L1.`));
    const log = async () => (await readFile(join(dir, "tandas.jsonl"), "utf8")).trim().split("\n").map((l) => JSON.parse(l) as { from: number; to: number; rules: string[]; args: string[] });
    const old = (await log()).length;
    for (const parallel of [0, 9, 1.5, "2"]) expect((await httpRequest("POST", "/api/agent/run", { rules: cites("x", 1, "x"), parallel })).status).toBe(400);
    const r = await httpRequest("POST", "/api/agent/run", { rules: [...cites("same", 30, "same"), ...cites("free", 15, "free"), ...cites("more", 15, "more")], parallel: 2 });
    expect((r.json["run"] as Tr)["parallel"]).toBe(2);
    const other = await httpRequest("POST", "/api/agent/run", { rules: cites("late", 1, "same"), parallel: 8 });
    let waits: unknown[] = [];
    for (let i = 0; i < 50 && waits.length < 2; i++) {
      waits = (await status()).jobs.filter((t) => t["waits"]).map((t) => t["waits"]);
      await new Promise((x) => setTimeout(x, 10));
    }
    expect(waits).toContainEqual({ batch: 1 });
    expect(waits).toContainEqual({});
    const jobs = [...(await waitBatch((r.json["run"] as Tr)["id"])), ...(await waitBatch((other.json["run"] as Tr)["id"]))];
    expect(jobs.map((t) => t["status"])).toEqual(Array(5).fill("finished"));
    expect(jobs.some((t) => t["waits"])).toBe(false);
    expect(jobs.find((t) => t["batch"].of === 4)!["request"]).toContain("Other agents may be working right now");
    const ran = (await log()).slice(old), over = (a: { from: number; to: number }, b: { from: number; to: number }) => a.from < b.to && b.from < a.to;
    expect(ran).toHaveLength(5);
    const same = ran.filter((x) => /^(same|late)/.test(x.rules[0]!));
    expect(same).toHaveLength(3);
    for (const x of same) for (const y of same) if (x !== y) expect(over(x, y)).toBe(false);
    expect(ran.some((x) => ran.some((y) => x !== y && over(x, y)))).toBe(true);
    // Never more than two of the first request at a time.
    const first = ran.filter((x) => !x.rules[0]!.startsWith("late"));
    for (const x of first) expect(first.filter((y) => y.from <= x.from && x.from < y.to).length).toBeLessThanOrEqual(2);
  }, 60_000);

  it("a test the agent says it wrote and is not in the file is not noted: its rule stays to be asked for again", async () => {
    const file = join(dir, "repos/web/src/main.test.ts"), was = await readFile(file, "utf8"), page = join(reg, "shop/product/feat-pedidos.md"), before = await readFile(page, "utf8");
    await writeFile(file, 'it("other", () => {});\n');
    try {
      await writeFile(page, before.replace("      - repo-web:src/main.test.ts::web-1 funciona\n", "").replace(/(id: web-1\n(?:    (?!tests).*\n)*)    tests:\n/, "$1"));
      const r = await httpRequest("POST", "/api/agent/run", { rules: [rule("repo-web", "web-1"), rule("repo-web", "web-2")] });
      const [t] = await waitBatch((r.json["run"] as Tr)["id"]);
      expect(t!["results"].map((x: Tr) => x["rule"])).toEqual(["web-2"]);
      expect(t!["noResult"]).toEqual([{ brain: "shop", feature: "feat-pedidos", rule: "web-1", reason: "the agent named a test that is not in the code: repo-web:src/main.test.ts::web-1 funciona" }]);
      expect(await readFile(page, "utf8")).not.toContain("web-1 funciona");
    } finally {
      await writeFile(file, was);
      await writeFile(page, before);
    }
  }, 60_000);

  it("the MCP and the CLI see the findings; a person's decision stays in the page", async () => {
    const f = (await execute(["specs", "pedidos", "--findings", "--root", join(reg, "shop")], {}, dir)).stdout;
    expect(f).toContain('"finding"');
    expect(f).toContain("code_does_not_comply");
    expect(f).toContain("not_testable");
    const list = (JSON.parse(f) as { specs: Array<{ id: string }> }).specs.map((e) => e.id);
    expect(list).toContain("web-3");
    expect(list).toContain("web-4");
    expect(list).not.toContain("web-1");
    const general = JSON.parse((await execute(["specs", "--root", join(reg, "shop")], {}, dir)).stdout) as Record<string, number>;
    expect(general["rulesWithFinding"]).toBeGreaterThan(0);
    expect(general["toDecide"]).toBeGreaterThan(0);
    const dec = (decision: unknown) => httpRequest("POST", "/api/edit", { brain: "shop", type: "decision", feature: "feat-pedidos", id: "web-3", decision });
    expect((await dec("code_wrong")).json).toMatchObject({ change: true });
    expect(await readFile(join(reg, "shop/product/feat-pedidos.md"), "utf8")).toContain("decision: code_wrong");
    const then = JSON.parse((await execute(["specs", "--root", join(reg, "shop")], {}, dir)).stdout) as Record<string, number>;
    expect(then["forDevelopment"]).toBe((general["forDevelopment"] ?? 0) + 1);
    expect((await dec("otra")).status).toBe(400);
    expect((await httpRequest("POST", "/api/edit", { brain: "shop", type: "decision", feature: "feat-pedidos", id: "web-1", decision: "rule_wrong" })).status).toBe(400);
  }, 60_000);

  it("rejects invalid runs, models the provider does not offer, and cancels a running run", async () => {
    expect((await httpRequest("POST", "/api/agent/run", { rules: [] })).status).toBe(400);
    expect((await httpRequest("POST", "/api/agent/run", { rules: [{ ...rule("repo-api", "api-1"), brain: "other" }] })).status).toBe(400);
    expect((await httpRequest("POST", "/api/agent/run", { rules: [rule("repo-api", "api-1")], model: "gpt-7" })).status).toBe(400);
    expect((await httpRequest("POST", "/api/agent/run", { rules: [rule("repo-api", "api-1")], provider: "codex" })).status).toBe(400);
    const r = await httpRequest("POST", "/api/agent/run", { rules: [rule("repo-api", "lenta-1")] });
    expect(r.status).toBe(200);
    await new Promise((x) => setTimeout(x, 400));
    const c = await httpRequest("POST", "/api/agent/run/cancel", { id: (r.json["run"] as Tr)["id"] });
    expect((c.json["jobs"] as Tr[]).map((t) => t["status"])).toEqual(["cancelled"]);
    expect((await httpRequest("POST", "/api/agent/run/cancel", { id: "no-existe" })).status).toBe(404);
    await waitBatch((r.json["run"] as Tr)["id"]);
  }, 60_000);
});
