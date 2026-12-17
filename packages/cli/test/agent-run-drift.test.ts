import { appendFile, chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadContext, drift, readRegistry } from "@flowbrain/core";
import { driftKey, driftKeys, createAgent, requestHints, driftBatchRequest, requestPermissions, MAX_DRIFT_BATCH, type DriftProblem } from "../src/agent.js";
import { applyBrain, brainDrift } from "../src/brains.js";
import { execute } from "../src/main.js";
import { absoluteRule, claudeCode } from "../src/providers.js";
import { createViewerServer, type ViewerServer } from "../src/viewer-server.js";

/**
 * Batch drift requests (dec. 232): calls nobody serves, endpoints nobody calls and fields that do not
 * match. A brain with two repos: the front end (`shop-web`) calls `/orders`, which exists, and `/pedido-viejo`,
 * which does not; the back end (`shop-api`) has `/health` and `/webhooks/pago`, which nobody calls. The fake agent fixes the
 * broken call in the front end (it becomes `/orders`) and leaves a note for the endpoints, deleting nothing.
 */
let dir: string, reg: string, s: ViewerServer;
const WEB = "repo-shop-web", API = "repo-shop-api";
const w = async (path: string, lines: string[]) => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), lines.join("\n") + "\n");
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
  for (let i = 0; i < 900; i++) {
    const e = (await httpRequest("GET", "/api/agent")).json as { jobs: Tr[]; runs: Tr[] };
    const batch = e.runs.find((l) => l["id"] === id);
    if (batch?.["status"] === "finished") return { run: batch, jobs: e.jobs.filter((t) => t["run"] === id) };
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("el lote no terminó");
}
const todayDrift = async () => (await brainDrift(await readRegistry(reg), "shop"))!;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-deriva-"));
  reg = join(dir, "registro");
  await mkdir(reg, { recursive: true });
  await w("repos/shop-api/package.json", ['{ "name": "shop-api", "dependencies": { "express": "4" } }']);
  await w("repos/shop-api/src/app.ts", ['import express from "express";', "const app = express();", 'app.get("/orders", (req, res) => res.json([]));', 'app.post("/webhooks/pago", (req, res) => res.json({}));', 'app.get("/health", (req, res) => res.json({}));', "export default app;"]);
  await w("repos/shop-web/package.json", ['{ "name": "shop-web" }']);
  await w("repos/shop-web/src/client.ts", ["const API = process.env.API;", "export async function listar() {", "  return fetch(`${API}/orders`);", "}", "export async function viejo() {", "  return fetch(`${API}/pedido-viejo`);", "}"]);
  await writeFile(join(reg, "flowbrain.yaml"), ["version: 1", "brains:", "  - name: shop", "    repos: [{ path: ../repos/shop-api }, { path: ../repos/shop-web }]", ""].join("\n"));
  expect((await execute(["brains", "apply", "--root", reg], {}, dir)).code).toBe(0);
  // The fake agent: notes what it received; fixes the front end's broken call and leaves a note for each endpoint.
  const fake = join(dir, "claude-falso.mjs");
  await writeFile(fake, [
    "#!/usr/bin/env node",
    'import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";',
    'import { join } from "node:path";',
    "const a = process.argv.slice(2);",
    'if (a[0] === "--version") { console.log("9.9.9 (Claude Code)"); process.exit(0); }',
    'if (a[0] === "auth") { console.log(JSON.stringify({ loggedIn: true })); process.exit(0); }',
    'const prompt = readFileSync(0, "utf8");',
    "const items = [...prompt.matchAll(/^- \\[ \\] (.+)$/gm)].map((m) => m[1]);",
    "const desde = Date.now();",
    "await new Promise((r) => setTimeout(r, 150));",
    `appendFileSync(${JSON.stringify(join(dir, "tandas.jsonl"))}, JSON.stringify({ items, from: desde, to: Date.now(), args: a, prompt }) + "\\n");`,
    `const cliente = ${JSON.stringify(join(dir, "repos/shop-web/src/client.ts"))};`,
    'if (prompt.includes("/pedido-viejo")) writeFileSync(cliente, readFileSync(cliente, "utf8").replace("/pedido-viejo", "/orders"));',
    'const notas = join(process.env.FLOWBRAIN_ROOT, "shop", "_drafts");',
    'if (prompt.includes("endpoint nobody calls")) { mkdirSync(notas, { recursive: true }); appendFileSync(join(notas, "drift-notes.md"), "## /health\\nProposal: delete it (nothing calls it).\\n"); }',
    'console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "Fixed the call; left a note for the endpoints.", total_cost_usd: 0.05 }));',
  ].join("\n"));
  await chmod(fake, 0o755);
  s = createViewerServer(reg, {
    agent: createAgent(() => readRegistry(reg), { providers: [claudeCode(process.execPath, [fake])], reindex: async (n) => void (await applyBrain((await readRegistry(reg)).brain(n)!)) }),
  });
  await new Promise<void>((ok) => s.server.listen(0, "127.0.0.1", ok));
}, 120_000);
afterAll(async () => {
  await new Promise((ok) => s.server.close(ok));
  await rm(dir, { recursive: true, force: true });
});

const readLog = async () => (await readFile(join(dir, "tandas.jsonl"), "utf8")).trim().split("\n").map((l) => JSON.parse(l) as { items: string[]; from: number; to: number; args: string[]; prompt: string });
const BROKEN: DriftProblem = { brain: "shop", class: "noEndpoint", ev: `${WEB}:src/client.ts#L6`, call: "GET ${env:API}/pedido-viejo", what: "Nobody serves this call, made from svc-shop-web." };
const HEALTH: DriftProblem = { brain: "shop", class: "noCalls", ev: `${API}:src/app.ts#L5`, endpoint: "svc-shop-api:GET:/health", what: "No indexed consumer calls this endpoint." };
const WEBHOOK: DriftProblem = { brain: "shop", class: "noCalls", ev: `${API}:src/app.ts#L4`, endpoint: "svc-shop-api:POST:/webhooks/pago", what: "No indexed consumer calls this endpoint." };

describe("drift batches", () => {
  it("the brain's drift has the broken call and the two endpoints without calls", async () => {
    const d = await todayDrift();
    expect(d.callsWithoutEndpoint.map((x) => [x.ev, x.call])).toEqual([[BROKEN.ev, BROKEN.call]]);
    expect(d.endpointsWithoutDetectedCalls.map((x) => [x.endpoint, x.ev])).toEqual([[HEALTH.endpoint, HEALTH.ev], [WEBHOOK.endpoint, WEBHOOK.ev]]);
    expect(driftKeys("shop", d)).toEqual(new Set([BROKEN, HEALTH, WEBHOOK].map(driftKey)));
  });

  it("a call is recognized by its file and its text, without the line; an endpoint, by its id", () => {
    expect(driftKey({ ...BROKEN, ev: `${WEB}:src/client.ts#L9` })).toBe(driftKey(BROKEN));
    expect(driftKey({ ...BROKEN, call: "GET /otra" })).not.toBe(driftKey(BROKEN));
    expect(driftKey(HEALTH)).toBe("shop|noCalls|svc-shop-api:GET:/health");
  });

  it("a batch's request: each problem with its evidence, in English; the guide says nothing is ever deleted", () => {
    const p = driftBatchRequest([BROKEN, HEALTH], WEB, "shop", 2, 3);
    expect(p).toContain(`- [ ] call nobody serves: GET \${env:API}/pedido-viejo at ${BROKEN.ev}. Nobody serves this call`);
    expect(p).toContain(`- [ ] endpoint nobody calls: svc-shop-api:GET:/health at ${HEALTH.ev}.`);
    expect(p).toContain("batch 2 of 3");
    expect(p).toContain(".flowbrain/shop/_drafts/drift-notes.md");
    const g = requestHints("drift", p);
    expect(g).toContain("**Never make a destructive change.**");
    expect(g).toContain("Never delete it.");
    expect(g).toContain("«Unused on purpose»");
    expect(g).toContain("## How to resolve each problem");
    expect(g).toContain("- **Mismatched fields**: Align the side that is wrong.");
    expect(g).not.toContain("$ARGUMENTS");
    expect(MAX_DRIFT_BATCH).toBe(10);
  });

  it("with limited permissions: the batch repo's code, and calls.yaml and notes of the brain; no tests or git that changes anything", () => {
    // Finding out how the tests run writes only the profiles, and never runs nor approves a command.
    const e = requestPermissions("engine", ["/x/.flowbrain/shop"]);
    expect(e.write).toEqual(["/x/.flowbrain/shop/profiles/*.yaml", "/x/.flowbrain/shop/profiles/*.yml"]);
    expect(e.commands!.some((c) => "flowbrain profile tests try --approve".startsWith(c) || c === "flowbrain")).toBe(false);
    const p = requestPermissions("drift", ["/x/.flowbrain/shop"], ["/x/repos/web"]);
    expect(p.write).toEqual([posix.join("/x/repos/web", "**"), posix.join("/x/.flowbrain/shop", "calls.yaml"), posix.join("/x/.flowbrain/shop", "_drafts", "**")]);
    expect(requestPermissions("drift", ["/x/.flowbrain/shop"]).write).toEqual([posix.join("/x/.flowbrain/shop", "calls.yaml"), posix.join("/x/.flowbrain/shop", "_drafts", "**")]);
    expect(p.commands).toContain("flowbrain drift");
    expect(p.commands).toContain("flowbrain brains apply");
    for (const no of ["npx vitest", "node", "rm", "git checkout", "git commit"]) expect(p.commands).not.toContain(no);
  });
});

describe("drift run", () => {
  it("one batch per repo, one after another in the brain: reindexes, redoes the drift and measures which problems are gone", async () => {
    const r = await httpRequest("POST", "/api/agent/run", { type: "drift", problems: [BROKEN, HEALTH, WEBHOOK], provider: "claude-code", model: "claude-sonnet-5-5" });
    expect(r.status).toBe(200);
    expect((r.json["run"] as Tr)["type"]).toBe("drift");
    const { run: batch, jobs: jobs } = await waitBatch((r.json["run"] as Tr)["id"]);
    expect(batch["error"]).toBeUndefined();
    expect(jobs).toHaveLength(2);
    const web = jobs.find((t) => t["repo"] === WEB)!, api = jobs.find((t) => t["repo"] === API)!;
    expect(web).toMatchObject({ type: "drift", status: "finished", model: "claude-sonnet-5-5", batch: { n: 1, of: 1 }, label: `${WEB} · 1 problem` });
    expect(web["problems"]).toEqual([BROKEN]);
    expect(web["fixed"]).toEqual([BROKEN]);
    expect(web["persist"]).toBeUndefined();
    // The endpoints remain: the agent left a note and deleted nothing.
    expect(api["label"]).toBe(`${API} · 2 problems`);
    expect(api["persist"]).toEqual([HEALTH, WEBHOOK]);
    expect(await readFile(join(dir, "repos/shop-api/src/app.ts"), "utf8")).toContain('"/health"');
    expect(await readFile(join(reg, "shop", "_drafts", "drift-notes.md"), "utf8")).toContain("## /health");
    // Those of the same brain, one after another; each with the guide and its permissions limited to its repo.
    const log = await readLog();
    expect(log).toHaveLength(2);
    const [a, b] = log.sort((x, y) => x.from - y.from);
    expect(b!.from).toBeGreaterThanOrEqual(a!.to);
    const deWeb = log.find((l) => l.prompt.includes("/pedido-viejo"))!;
    expect(deWeb.prompt).toContain("Never make a destructive change.");
    const permissions = deWeb.args.join(" ");
    expect(permissions).toContain(absoluteRule(join(dir, "repos", "shop-web", "**")));
    expect(permissions).not.toContain(absoluteRule(join(dir, "repos", "shop-api", "**")));
    expect(permissions).toContain(absoluteRule(join(reg, "shop", "calls.yaml")));
    expect(permissions).toContain(absoluteRule(join(reg, "shop", "_drafts", "**")));
    expect(permissions).not.toContain("npx vitest");
    expect((await todayDrift()).callsWithoutEndpoint).toEqual([]);
  }, 120_000);

  it("rejects invalid runs with the same limits as the others", async () => {
    const wrong = async (x: unknown) => (await httpRequest("POST", "/api/agent/run", { type: "drift", problems: [x] })).status;
    expect((await httpRequest("POST", "/api/agent/run", { type: "drift", problems: [] })).status).toBe(400);
    expect((await httpRequest("POST", "/api/agent/run", { type: "drift", files: [HEALTH] })).status).toBe(400);
    expect(await wrong({ ...HEALTH, brain: "other" })).toBe(400);
    expect(await wrong({ ...HEALTH, class: "otra" })).toBe(400);
    expect(await wrong({ ...HEALTH, ev: "sin-linea:src/a.ts" })).toBe(400);
    expect(await wrong({ ...HEALTH, what: "dos\nlíneas" })).toBe(400);
    expect(await wrong({ ...HEALTH, endpoint: undefined })).toBe(400);
    expect(await wrong({ ...HEALTH, call: "GET /x" })).toBe(400);
    expect(await wrong({ ...BROKEN, call: undefined })).toBe(400);
    expect((await httpRequest("POST", "/api/agent/run", { type: "drift", problems: [HEALTH, HEALTH] })).status).toBe(400);
    const many = Array.from({ length: 3001 }, (_, i) => ({ ...HEALTH, endpoint: `svc-shop-api:GET:/e${i}` }));
    const r = await httpRequest("POST", "/api/agent/run", { type: "drift", problems: many });
    expect(r.status).toBe(400);
    expect(String(r.json["error"])).toContain("1 to 3000 problems");
  });
});

describe("'Unused on purpose' (not-product.yaml, reason sin-uso)", () => {
  it("a person marks it from the viewer: it leaves the drift (and the MCP), and it can be undone", async () => {
    const edit = (reason: string | null, entry = WEBHOOK.endpoint!) => httpRequest("POST", "/api/edit", { type: "not_product", brain: "shop", entry: entry, reason: reason });
    const r = await edit("unused");
    expect(r.status).toBe(200);
    expect(String(r.json["message"])).toContain("unused on purpose");
    expect(await readFile(join(reg, "shop", "not-product.yaml"), "utf8")).toContain('entry: "svc-shop-api:POST:/webhooks/pago"');
    const d = await todayDrift();
    expect(d.endpointsWithoutDetectedCalls.map((x) => x.endpoint)).toEqual([HEALTH.endpoint]);
    expect(d.intentionallyUnused).toEqual([{ endpoint: WEBHOOK.endpoint, ev: WEBHOOK.ev, nobodyCallsIt: true }]);
    // The MCP and the CLI read the brain's context, with its marks.
    const ctx = await loadContext(join(reg, "shop"));
    expect((drift(ctx, { budget_tokens: null }) as { endpointsWithoutDetectedCalls: Array<{ endpoint: string }> }).endpointsWithoutDetectedCalls.map((x) => x.endpoint)).toEqual([HEALTH.endpoint]);
    // Only one endpoint of the graph, and only for that reason.
    expect((await edit("unused", "svc-shop-api:GET:/no-existe")).status).toBe(400);
    expect((await edit("script")).status).toBe(400);
    // Undo: back to the drift.
    expect((await edit(null)).status).toBe(200);
    expect((await todayDrift()).endpointsWithoutDetectedCalls.map((x) => x.endpoint)).toEqual([HEALTH.endpoint, WEBHOOK.endpoint]);
    await appendFile(join(dir, "fin"), "");
  }, 60_000);
});
