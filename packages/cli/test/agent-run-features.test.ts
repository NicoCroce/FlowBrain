import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readRegistry } from "@flowbrain/core";
import { createAgent, requestHints, pagesBatchRequest, requestPermissions, resolvedInDraft, pageBatches, MAX_PAGES_BATCH, type PageItem } from "../src/agent.js";
import { execute } from "../src/main.js";
import { absoluteRule, claudeCode, PROVIDERS } from "../src/providers.js";
import { createViewerServer, type ViewerServer } from "../src/viewer-server.js";

/**
 * The batch Features screen requests (dec. 233): describe features without a business name or
 * description, or propose those of a brain that has none. They go with the `flowbrain features --guide` guide and
 * write ONLY drafts in `_drafts/product/`; when each batch finishes the server looks at the drafts. A fake agent
 * writes the draft of each feature the request names (except "feat-deja") and, in a proposal, a
 * new feature for the brain (except the brain "vacio").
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
const page = (id: string, name: string, summary: string) => ["---", `id: ${id}`, "type: feat", `name: "${name}"`, `summary: "${summary}"`, "code:", "  - repo-api:src/main.ts", "---", `# ${name}`, ""].join("\n");
const describeItem = (brain: string, feature: string): PageItem => ({ brain: brain, feature: feature, line: `- ${feature} (today: x), brain ${brain}: 3 files. No business name or description yet.` });
const propose = (brain: string): PageItem => ({ brain: brain, feature: "", line: `- brain ${brain} (repos: repo-x): it has no features yet.` });

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-funcionalidades-"));
  reg = join(dir, ".flowbrain");
  for (const folder of ["api", "admin", "vacio"]) {
    await w(`repos/${folder}/package.json`, `{ "name": "${folder}" }\n`);
    await w(`repos/${folder}/src/main.ts`, "export const main = 1;\n");
    execFileSync("git", ["init", "-q"], { cwd: join(dir, "repos", folder) });
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "add", "."], { cwd: join(dir, "repos", folder) });
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "x"], { cwd: join(dir, "repos", folder) });
  }
  await mkdir(reg, { recursive: true });
  await writeFile(join(reg, "flowbrain.yaml"), "version: 1\nbrains:\n  - name: shop\n    repos: [{ path: ../repos/api, id: repo-api }]\n  - name: admin\n    repos: [{ path: ../repos/admin, id: repo-admin }]\n  - name: vacio\n    repos: [{ path: ../repos/vacio, id: repo-vacio }]\n");
  expect((await execute(["brains", "apply", "--root", reg], {}, dir)).code).toBe(0);
  await writeFile(join(reg, "shop/product/feat-envios.md"), page("feat-envios", "envios", "Draft: generado desde src/shipments"));
  await writeFile(join(reg, "shop/product/feat-deja.md"), page("feat-deja", "deja", "Draft: generado"));
  expect((await execute(["brains", "apply", "--root", reg], {}, dir)).code).toBe(0);

  const fake = join(dir, "claude-falso.mjs");
  await writeFile(fake, [
    "#!/usr/bin/env node",
    'import { appendFileSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";',
    'import { join } from "node:path";',
    "const a = process.argv.slice(2);",
    'if (a[0] === "--version") { console.log("9.9.9 (Claude Code)"); process.exit(0); }',
    'if (a[0] === "auth") { console.log(JSON.stringify({ loggedIn: true })); process.exit(0); }',
    'const prompt = readFileSync(0, "utf8");',
    "const describir = [...prompt.matchAll(/^- (feat-[a-z]+) \\(today: [^)]*\\), brain ([a-z]+)/gm)].map((m) => ({ feat: m[1], brain: m[2] }));",
    "const proponer = [...prompt.matchAll(/^- brain ([a-z]+)\\b/gm)].map((m) => m[1]);",
    `appendFileSync(${JSON.stringify(join(dir, "tandas.jsonl"))}, JSON.stringify({ describir, proponer, args: a, guide: prompt.includes("complete this project's feature catalog"), onlyDrafts: prompt.includes("write ONLY drafts") }) + "\\n");`,
    'const escribir = (cerebro, id, resumen) => { const c = join(process.env.FLOWBRAIN_ROOT, cerebro, "_drafts", "product"); mkdirSync(c, { recursive: true }); writeFileSync(join(c, id + ".md"), ["---", "id: " + id, "type: feat", "name: Envíos a domicilio", "summary: " + resumen, "code: [repo-api:src/main.ts]", "---", "# Envíos", ""].join("\\n")); };',
    'for (const x of describir) if (x.feat !== "feat-deja") escribir(x.brain, x.feat, "Elegir cómo y cuándo llega la compra.");',
    'for (const c of proponer) if (c !== "vacio") escribir(c, "feat-nueva", "Lo que hace la gente en " + c + ".");',
    'console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "Listo.", total_cost_usd: 0.05 }));',
  ].join("\n"));
  await chmod(fake, 0o755);
  s = createViewerServer(reg, { agent: createAgent(() => readRegistry(reg), { providers: [claudeCode(process.execPath, [fake])] }) });
  await new Promise<void>((ok) => s.server.listen(0, "127.0.0.1", ok));
}, 120_000);
afterAll(async () => {
  await new Promise((ok) => s.server.close(ok));
  await rm(dir, { recursive: true, force: true });
});

const readLog = async () => (await readFile(join(dir, "tandas.jsonl"), "utf8")).trim().split("\n").map((l) => JSON.parse(l) as { describe: Array<{ feat: string; brain: string }>; propose: string[]; args: string[]; guide: boolean; onlyDrafts: boolean });

describe("Features requests", () => {
  it("a proposal is for a whole brain: it goes in its group, and features go 5 at a time", () => {
    expect(MAX_PAGES_BATCH.feature).toBe(5);
    const xs = [describeItem("shop", "feat-a"), propose("shop"), propose("admin"), describeItem("admin", "feat-a")];
    expect(pageBatches(xs, 2).map((t) => t.map((x) => x.feature || `@${x.brain}`).join(","))).toEqual(["feat-a,feat-a", "@shop,@admin"]);
  });
  it("the request uses the flowbrain features --guide guide and says to write only drafts, in English", () => {
    const p = pagesBatchRequest("feature", [describeItem("shop", "feat-a"), propose("admin")], 1, 2);
    expect(p).toContain("batch 1 of 2");
    expect(p).toContain("Complete this FlowBrain feature with a business name");
    expect(p).toContain("This FlowBrain brain has no features yet. Propose them");
    expect(p).toContain("write ONLY drafts in .flowbrain/<brain>/_drafts/product/");
    expect(p).not.toContain("compile each brain");
    const ind = requestHints("feature", p);
    expect(ind).toContain("complete this project's feature catalog");
    expect(ind).not.toContain("description: Deduce");
  });
  it("with limited permissions: only drafts in _drafts/product, and read FlowBrain and propose with flowbrain draft", () => {
    const p = requestPermissions("feature", ["/x/.flowbrain/shop"]);
    expect(p.write).toEqual([posix.join("/x/.flowbrain/shop", "_drafts", "product", "**")]);
    expect(p.commands).toContain("flowbrain draft");
    expect(p.commands).not.toContain("flowbrain promote");
    expect(p.commands!.some((c) => /vitest|npm|pnpm/.test(c))).toBe(false);
  });
  it("each model estimates describing a feature and proposing those of a brain", () => {
    for (const m of PROVIDERS.flatMap((f) => f().models())) {
      expect(m.costByPageUsd!.feature).toBeGreaterThan(0);
      expect(m.costByPageUsd!.propose).toBeGreaterThan(m.costByPageUsd!.feature);
    }
  });
  it("resolved: the feature's draft with a real name and summary; a proposal, a new one since it started", async () => {
    const root = join(dir, "solo-borradores");
    await mkdir(join(root, "_drafts", "product"), { recursive: true });
    await writeFile(join(root, "_drafts/product/feat-a.md"), page("feat-a", "A", "Hace A."));
    await writeFile(join(root, "_drafts/product/feat-b.md"), page("feat-b", "b", "Draft: generado"));
    expect(await resolvedInDraft(root, { feature: "feat-a" })).toBe(true);
    expect(await resolvedInDraft(root, { feature: "feat-b" })).toBe(false);
    expect(await resolvedInDraft(root, { feature: "feat-c" })).toBe(false);
    expect(await resolvedInDraft(root, { feature: "" })).toBe(true);
    const old = new Date(Date.now() - 60_000);
    await utimes(join(root, "_drafts/product/feat-a.md"), old, old);
    expect(await resolvedInDraft(root, { feature: "" }, Date.now() - 1000)).toBe(false);
  });
});

describe("feature run", () => {
  it("rejects what is not a feature or a known brain; accepts the proposal without a feature", async () => {
    expect((await httpRequest("POST", "/api/agent/run", { type: "feature", items: [{ brain: "nadie", line: "x" }] })).status).toBe(400);
    expect((await httpRequest("POST", "/api/agent/run", { type: "feature", items: [{ brain: "shop", feature: "feat a", line: "x" }] })).status).toBe(400);
    expect((await httpRequest("POST", "/api/agent/run", { type: "feature", items: [{ brain: "shop", case: "c", feature: "feat-a", line: "x" }] })).status).toBe(400);
    // Only "feature" accepts an item without a feature.
    expect((await httpRequest("POST", "/api/agent/run", { type: "write", items: [{ brain: "shop", line: "x" }] })).status).toBe(400);
  });

  it("describes and proposes, writes only drafts and measures in them what got done", async () => {
    const items = [describeItem("shop", "feat-envios"), describeItem("shop", "feat-deja"), propose("admin"), propose("vacio")].map(({ feature: feature, ...x }) => (feature ? { ...x, feature: feature } : x));
    const r = await httpRequest("POST", "/api/agent/run", { type: "feature", items, provider: "claude-code", model: "claude-sonnet-5-5" });
    expect(r.status).toBe(200);
    expect((r.json["run"] as Tr)["type"]).toBe("feature");
    const { jobs: jobs } = await waitBatch((r.json["run"] as Tr)["id"]);
    // They fit in one batch (up to 5): the two shop cards and the two brains to propose.
    expect(jobs.map((t) => t["label"])).toEqual(["2 features · proposal for 2 brains"]);
    const resolved = jobs.flatMap((t) => t["resolved"] ?? []).map((x: Tr) => `${x["brain"]}|${x["feature"]}`);
    const remain = jobs.flatMap((t) => t["remain"] ?? []).map((x: Tr) => `${x["brain"]}|${x["feature"]}`);
    expect(resolved.sort()).toEqual(["admin|", "shop|feat-envios"]);
    expect(remain.sort()).toEqual(["shop|feat-deja", "vacio|"]);
    // The product page was not touched: the draft waits for a person to promote it.
    expect(await readFile(join(reg, "shop/product/feat-envios.md"), "utf8")).toContain("Draft: generado");
    expect(await readFile(join(reg, "shop/_drafts/product/feat-envios.md"), "utf8")).toContain("Envíos a domicilio");
    const log = await readLog();
    expect(log.every((t) => t.guide && t.onlyDrafts)).toBe(true);
    const permissions = log[0]!.args.join(" ");
    expect(permissions).toContain(`Write(${absoluteRule(join(reg, "shop", "_drafts", "product", "**"))})`);
    expect(permissions).not.toContain(absoluteRule(join(reg, "shop", "product", "feat-")));
    expect(permissions).toContain("Bash(flowbrain draft:*)");
  });
});
