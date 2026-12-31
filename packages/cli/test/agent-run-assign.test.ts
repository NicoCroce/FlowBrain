import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readRegistry, toPosix } from "@flowbrain/core";
import { createAgent, whereIsRepo, assignBatchRequest, MAX_ASSIGN_BATCH } from "../src/agent.js";
import { splitBatches } from "../src/batches.js";
import { execute } from "../src/main.js";
import { absoluteRule, claudeCode } from "../src/providers.js";
import { createViewerServer, type ViewerServer } from "../src/viewer-server.js";

/**
 * "Send to the agent" of Unassigned: an `assign` batch with all the files, split into batches by brain and
 * repo. The batches of a brain go one after another (they edit its pages); the brains, in parallel. When each
 * batch finishes the server compiles the brain and counts which files are no longer unassigned. A fake agent assigns
 * each file to the only feature of its brain, except those called "deja".
 */
let dir: string, reg: string, s: ViewerServer;
const w = async (path: string, text: string) => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), text);
};
function httpRequest(method: string, path: string, body?: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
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
        ok({ status: res.statusCode ?? 0, json });
      });
    });
    req.on("error", wrong);
    req.end(data ?? undefined);
  });
}
type Tr = Record<string, any>;
async function waitBatch(id: string): Promise<{ run: Tr; jobs: Tr[] }> {
  for (let i = 0; i < 600; i++) {
    const e = (await httpRequest("GET", "/api/agent")).json as { jobs: Tr[]; runs: Tr[] };
    const batch = e.runs.find((l) => l["id"] === id);
    if (batch?.["status"] === "finished") return { run: batch, jobs: e.jobs.filter((t) => t["run"] === id) };
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("el lote no terminó");
}
const file = (brain: string, a: string) => ({ brain: brain, file: a, line: `- ${a} (brain ${brain}): no hint: nothing links it to a feature` });
const api = Array.from({ length: 35 }, (_, i) => `repo-api:src/extra/a${i + 1}${i === 4 ? "-deja" : ""}.ts`);
const web = ["repo-web:src/web/w1.ts", "repo-web:src/web/w2.ts", "repo-web:src/web/w3.ts"];
const adm = ["repo-admin:src/panel/p1.ts", "repo-admin:src/panel/p2-FALLA.ts"];

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-asociar-"));
  reg = join(dir, ".flowbrain");
  const repos: Record<string, string[]> = { api, web, admin: adm };
  for (const [folder, files] of Object.entries(repos)) {
    await w(`repos/${folder}/package.json`, `{ "name": "${folder}" }\n`);
    await w(`repos/${folder}/src/main.ts`, "export const main = 1;\n");
    for (const a of files) await w(`repos/${folder}/${a.slice(a.indexOf(":") + 1)}`, `export const x = "${a}";\n`);
    execFileSync("git", ["init", "-q"], { cwd: join(dir, "repos", folder) });
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "add", "."], { cwd: join(dir, "repos", folder) });
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "x"], { cwd: join(dir, "repos", folder) });
  }
  await mkdir(reg, { recursive: true });
  await writeFile(join(reg, "flowbrain.yaml"), "version: 1\nbrains:\n  - name: shop\n    repos: [{ path: ../repos/api, id: repo-api }, { path: ../repos/web, id: repo-web }]\n  - name: admin\n    repos: [{ path: ../repos/admin, id: repo-admin }]\n");
  expect((await execute(["brains", "apply", "--root", reg], {}, dir)).code).toBe(0);
  await writeFile(join(reg, "shop/product/feat-pedidos.md"), ["---", "id: feat-pedidos", "type: feat", 'name: "Pedidos"', 'summary: "Alta de pedidos."', "code:", "  - repo-api:src/main.ts", "  - repo-web:src/main.ts", "---", "# Pedidos", ""].join("\n"));
  await writeFile(join(reg, "admin/product/feat-usuarios.md"), ["---", "id: feat-usuarios", "type: feat", 'name: "Usuarios"', 'summary: "Alta de usuarios."', "code:", "  - repo-admin:src/main.ts", "---", "# Usuarios", ""].join("\n"));
  expect((await execute(["brains", "apply", "--root", reg], {}, dir)).code).toBe(0);

  const fake = join(dir, "claude-falso.mjs");
  await writeFile(fake, [
    "#!/usr/bin/env node",
    'import { appendFileSync, readFileSync, writeFileSync } from "node:fs";',
    'import { join } from "node:path";',
    "const a = process.argv.slice(2);",
    'if (a[0] === "--version") { console.log("9.9.9 (Claude Code)"); process.exit(0); }',
    'if (a[0] === "auth") { console.log(JSON.stringify({ loggedIn: true })); process.exit(0); }',
    'const prompt = readFileSync(0, "utf8");',
    "const desde = Date.now();",
    "const cerebro = (/\\(brain ([a-z]+)[,)]/.exec(prompt) || [])[1];",
    "const archivos = [...prompt.matchAll(/^- (repo-[a-z]+:\\S+) \\(brain/gm)].map((m) => m[1]);",
    "await new Promise((r) => setTimeout(r, 400));",
    `appendFileSync(${JSON.stringify(join(dir, "tandas.jsonl"))}, JSON.stringify({ brain: cerebro, files: archivos, from: desde, to: Date.now(), args: a, guide: prompt.includes("Do not modify the project's repositories"), where: (/^Where the repo is: (.*)$/m.exec(prompt) || [])[1], compiles: prompt.includes("flowbrain compile --brain <brain>") }) + "\\n");`,
    'if (archivos.some((x) => x.includes("FALLA"))) { console.error("se cayó el agente"); process.exit(1); }',
    `const pagina = join(process.env.FLOWBRAIN_ROOT, cerebro, "product", cerebro === "admin" ? "feat-usuarios.md" : "feat-pedidos.md");`,
    'const nuevos = archivos.filter((x) => !x.includes("deja")).map((x) => "  - " + x + "\\n").join("");',
    'writeFileSync(pagina, readFileSync(pagina, "utf8").replace("code:\\n", "code:\\n" + nuevos));',
    'const dejados = archivos.filter((x) => x.includes("deja")).map((x) => ({ ref: x, reason: "It is shared code, not a feature" }));',
    'const fin = dejados.length ? "\\n```flowbrain-pending\\n" + JSON.stringify(dejados) + "\\n```" : "";',
    'console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "Asocié " + archivos.length + "; dejé los que dicen deja." + fin, total_cost_usd: 0.05 }));',
  ].join("\n"));
  await chmod(fake, 0o755);
  s = createViewerServer(reg, { agent: createAgent(() => readRegistry(reg), { providers: [claudeCode(process.execPath, [fake])] }) });
  await new Promise<void>((ok) => s.server.listen(0, "127.0.0.1", ok));
}, 120_000);
afterAll(async () => {
  await new Promise((ok) => s.server.close(ok));
  await rm(dir, { recursive: true, force: true });
});

describe("assign batches", () => {
  it("go up to 30 files, as even as possible", () => {
    expect(MAX_ASSIGN_BATCH).toBe(30);
    expect([1, 30, 31, 35, 60, 61].map((n) => splitBatches(Array.from({ length: n }, (_, i) => i), MAX_ASSIGN_BATCH, (x) => [String(x)])[0]!.items.length)).toEqual([1, 30, 16, 18, 30, 21]);
  });
  it("a batch's request carries its files, its repo, its brain and which one it is of how many", () => {
    const p = assignBatchRequest([file("shop", "repo-api:src/x.ts")], "repo-api", "shop", 2, 3);
    expect(p).toContain("Assign this file of repo-api (brain shop, batch 2 of 3)");
    expect(p).toContain("- repo-api:src/x.ts (brain shop): no hint");
    expect(p).toContain("only handle these");
  });
  it("says which folder the repo is in: its id is not always the folder name", () => {
    expect(whereIsRepo("repo-shop", "/p/repos/shop", "/p")).toBe("Where the repo is: repo-shop is the folder `repos/shop/` (from the working folder), so a reference repo-shop:path is the file `repos/shop/path`.");
    expect(whereIsRepo("repo-x", "/p", "/p")).toBe("Where the repo is: repo-x is the folder `./` (from the working folder), so a reference repo-x:path is the file `path`.");
    // Outside the working folder, the absolute path (with its drive on Windows, always with `/`).
    const y = toPosix(resolve("/otro/y"));
    expect(whereIsRepo("repo-y", "/otro/y", "/p")).toBe(`Where the repo is: repo-y is the folder \`${y}/\`, so a reference repo-y:path is the file \`${y}/path\`.`);
  });
});

describe("assign run", () => {
  it("splits by brain and repo, each brain in order and the brains in parallel, and counts what ended up assigned", async () => {
    const files = [...api.map((a) => file("shop", a)), ...web.map((a) => file("shop", a)), ...adm.map((a) => file("admin", a))];
    const r = await httpRequest("POST", "/api/agent/run", { type: "assign", files: files, provider: "claude-code", model: "sonnet", parallel: 1 });
    expect(r.status).toBe(200);
    expect((r.json["run"] as Tr)["type"]).toBe("assign");
    const { run: batch, jobs: jobs } = await waitBatch((r.json["run"] as Tr)["id"]);
    expect(batch["error"]).toBeUndefined();
    expect(jobs.map((t) => `${t["repo"]} ${t["batch"].n}/${t["batch"].of} ${t["files"].length}`).sort()).toEqual(["repo-admin 1/1 2", "repo-api 1/2 18", "repo-api 2/2 17", "repo-web 1/1 3"]);
    for (const t of jobs) expect(t["type"]).toBe("assign");
    expect(jobs.find((t) => t["repo"] === "repo-web")!["model"]).toBe("sonnet");

    // The server counts it, by compiling: "deja" and the failed batch are still unassigned.
    const api1 = jobs.find((t) => t["repo"] === "repo-api" && t["batch"].n === 1)!;
    expect(api1["status"]).toBe("finished");
    expect(api1["assigned"]).toHaveLength(17);
    expect(api1["follow"]).toEqual([{ brain: "shop", file: "repo-api:src/extra/a5-deja.ts" }]);
    expect(jobs.find((t) => t["repo"] === "repo-web")!["assigned"]).toHaveLength(3);
    const admin = jobs.find((t) => t["repo"] === "repo-admin")!;
    expect(admin["status"]).toBe("failure");
    expect(admin["error"]).toContain("se cayó el agente");
    expect(admin["follow"]).toHaveLength(2);
    // Each item ends with its outcome (dec. 235): what was resolved with what changed; the rest, with the agent's reason.
    const ds = api1["outcomes"] as Tr[];
    expect(ds).toHaveLength(18);
    expect(ds.filter((d) => d["resolved"]).every((d) => d["change"].assigned === true)).toBe(true);
    expect(ds.find((d) => !d["resolved"])).toEqual({ item: { brain: "shop", file: "repo-api:src/extra/a5-deja.ts" }, resolved: false, reason: { code: "follows", agent: "It is shared code, not a feature" } });
    expect((admin["outcomes"] as Tr[]).map((d) => [d["resolved"], d["reason"].code, String(d["reason"].detail).includes("se cayó")])).toEqual([[false, "failure", true], [false, "failure", true]]);
    expect(assignBatchRequest([file("shop", "repo-api:src/x.ts")], "repo-api", "shop", 1, 1)).toContain("flowbrain-pending");
    expect(await readFile(join(reg, "shop/product/feat-pedidos.md"), "utf8")).toContain("  - repo-web:src/web/w2.ts");
    const remain = JSON.parse((await execute(["unassigned", "--root", join(reg, "shop")], {}, dir)).stdout) as { total: number };
    expect(remain.total).toBe(1);

    // One brain, one batch after another (they edit the same pages); another brain, at the same time.
    const log = (await readFile(join(dir, "tandas.jsonl"), "utf8")).trim().split("\n").map((l) => JSON.parse(l) as { brain: string; files: string[]; from: number; to: number; args: string[]; guide: boolean; where?: string; compiles: boolean });
    const shop = log.filter((x) => x.brain === "shop").sort((a, b) => a.from - b.from);
    expect(shop).toHaveLength(3);
    for (let i = 1; i < shop.length; i++) expect(shop[i]!.from).toBeGreaterThanOrEqual(shop[i - 1]!.to - 50);
    const ad = log.find((x) => x.brain === "admin")!;
    expect(ad.from).toBeLessThan(shop[0]!.to);
    // With the guide and the limited permissions of the `assign` request: only the feat-*/lib-* pages and _drafts/ of its brain.
    expect(log.every((x) => x.guide)).toBe(true);
    // Each batch says where its repo is on disk and how to compile with several brains (real test with Claude Code).
    expect(log.find((x) => x.files.some((a) => a.startsWith("repo-web:")))!.where).toContain("repo-web is the folder `repos/web/`");
    expect(ad.where).toContain("repo-admin is the folder `repos/admin/`");
    expect(log.every((x) => x.compiles)).toBe(true);
    const permissions = shop[0]!.args.join(" ");
    expect(permissions).toContain(absoluteRule(join(reg, "shop", "product", "feat-*.md")));
    expect(permissions).not.toContain(absoluteRule(join(reg, "admin")));
  }, 90_000);

  it("several batches of a brain work at the same time, but not those for the same page", async () => {
    const to = (feature: string, n: number) => Array.from({ length: n }, (_, i) => ({ brain: "shop", file: `repo-api:src/later/${feature}-${i}-deja.ts`, line: `- repo-api:src/later/${feature}-${i}-deja.ts (brain shop): recommended ${feature} (imports it)` }));
    const read = async () => (await readFile(join(dir, "tandas.jsonl"), "utf8")).trim().split("\n").map((l) => JSON.parse(l) as { files: string[]; from: number; to: number }), old = (await read()).length;
    const r = await httpRequest("POST", "/api/agent/run", { type: "assign", files: [...to("feat-a", 60), ...to("feat-b", 30)] });
    const { jobs } = await waitBatch((r.json["run"] as Tr)["id"]);
    expect(jobs).toHaveLength(3);
    expect(jobs[0]!["request"]).toContain("The pages are shared with them: read the file again right before each edit");
    const ran = (await read()).slice(old), of = (f: string) => ran.filter((x) => x.files[0]!.includes(f)).sort((x, y) => x.from - y.from), [a1, a2] = of("feat-a"), [b] = of("feat-b");
    expect(a2!.from).toBeGreaterThanOrEqual(a1!.to);
    expect(b!.from).toBeLessThan(a1!.to);
  }, 60_000);

  it("rejects invalid assign runs with the same limits as the tests ones", async () => {
    const one = file("shop", "repo-api:src/extra/a1.ts");
    expect((await httpRequest("POST", "/api/agent/run", { type: "other", files: [one] })).status).toBe(400);
    expect((await httpRequest("POST", "/api/agent/run", { type: "assign", files: [] })).status).toBe(400);
    expect((await httpRequest("POST", "/api/agent/run", { type: "assign", rules: [one] })).status).toBe(400);
    expect((await httpRequest("POST", "/api/agent/run", { type: "assign", files: [{ ...one, brain: "other" }] })).status).toBe(400);
    expect((await httpRequest("POST", "/api/agent/run", { type: "assign", files: [{ ...one, file: "sin-repo.ts" }] })).status).toBe(400);
    expect((await httpRequest("POST", "/api/agent/run", { type: "assign", files: [{ ...one, line: " " }] })).status).toBe(400);
    expect((await httpRequest("POST", "/api/agent/run", { type: "assign", files: [one, one] })).status).toBe(400);
    const many = Array.from({ length: 3001 }, (_, i) => file("shop", `repo-api:src/m${i}.ts`));
    const r = await httpRequest("POST", "/api/agent/run", { type: "assign", files: many });
    expect(r.status).toBe(400);
    expect(String(r.json["error"])).toContain("1 to 3000 files");
    expect((await httpRequest("POST", "/api/agent/run", { type: "assign", files: [one], model: "gpt-7" })).status).toBe(400);
  });
});
