import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadContext, filesFidelity, readRegistry } from "@flowbrain/core";
import { createAgent, resolvedFidelity, requestHints, fidelityBatchRequest, requestPermissions, MAX_FIDELITY_BATCH, type FidelityFile } from "../src/agent.js";
import { applyBrain } from "../src/brains.js";
import { execute } from "../src/main.js";
import { absoluteRule, claudeCode } from "../src/providers.js";
import { createViewerServer, type ViewerServer } from "../src/viewer-server.js";

/**
 * Batch Fidelity requests (dec. 231): files with what they lack to reach 100. The batches of a brain
 * go one after another, built per repo; when each finishes the server reindexes the brain (so `calls.yaml`
 * gets in) and measures which requested gaps are no longer there. Two identical files: `notices.ts` and `deja.ts`, each with an
 * unresolved call (L4) and an HTTP call without a path (L5). The fake agent declares those of `notices.ts` in `calls.yaml`
 * and leaves those of `deja.ts`.
 */
let dir: string, reg: string, s: ViewerServer;
const R = "repo-shop-api", NOTICES = `${R}:src/notices.ts`, LEAVES = `${R}:src/deja.ts`;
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
// What the viewer measures for each file, as the screen sends it.
async function requestOf(file: string): Promise<FidelityFile> {
  const a = filesFidelity(await loadContext(join(reg, "shop"))).files.find((x) => x.file === file)!;
  return { brain: "shop", file: file, score: a.score, tasks: a.tasks.map((t) => ({ signal: t.signal, what: t.what, lines: t.lines, kind: t.kind })) };
}
const fileItem = (name: string) => [
  "const destinos: Record<string, string> = {};",
  `export async function ${name}(pedido: { canal: string }) {`,
  "  const servicio: any = pedido;",
  "  servicio.registrar(pedido);",
  '  await fetch(destinos[pedido.canal]!, { method: "POST" });',
  "}",
  "export function registrar(pedido: unknown) {",
  "  return pedido;",
  "}",
];

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-fidelidad-"));
  reg = join(dir, "registro");
  await mkdir(reg, { recursive: true });
  await w("repos/shop-api/package.json", ['{ "name": "shop-api", "dependencies": { "express": "4" } }']);
  await w("repos/shop-api/src/notices.ts", fileItem("avisar"));
  await w("repos/shop-api/src/deja.ts", fileItem("dejar"));
  await writeFile(join(reg, "flowbrain.yaml"), ["version: 1", "brains:", "  - name: shop", "    repos: [{ path: ../repos/shop-api }]", ""].join("\n"));
  expect((await execute(["brains", "apply", "--root", reg], {}, dir)).code).toBe(0);

  // The fake agent: notes what it received and, for each "avisos" file in the plan, declares its two calls in calls.yaml.
  const fake = join(dir, "claude-falso.mjs");
  await writeFile(fake, [
    "#!/usr/bin/env node",
    'import { appendFileSync, writeFileSync, readFileSync } from "node:fs";',
    'import { join } from "node:path";',
    "const a = process.argv.slice(2);",
    'if (a[0] === "--version") { console.log("9.9.9 (Claude Code)"); process.exit(0); }',
    'if (a[0] === "auth") { console.log(JSON.stringify({ loggedIn: true })); process.exit(0); }',
    'const prompt = readFileSync(0, "utf8");',
    "const archivos = [...prompt.matchAll(/^### (\\S+) \\(\\d+\\/100\\)/gm)].map((m) => m[1]);",
    "const desde = Date.now();",
    "await new Promise((r) => setTimeout(r, 150));",
    `appendFileSync(${JSON.stringify(join(dir, "tandas.jsonl"))}, JSON.stringify({ files: archivos, from: desde, to: Date.now(), args: a, prompt }) + "\\n");`,
    `if (archivos.includes(${JSON.stringify(NOTICES)})) writeFileSync(join(process.env.FLOWBRAIN_ROOT, "shop", "calls.yaml"), ${JSON.stringify([
      "calls:",
      `  - { from: "${NOTICES}#avisar", line: 4, toward: "${NOTICES}#registrar", origin: model }`,
      "http:",
      `  - { from: "${NOTICES}#avisar", line: 5, method: POST, path: "/avisos", origin: model }`,
      "",
    ].join("\n"))});`,
    'console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "notices.ts reached 100; deja.ts left.", total_cost_usd: 0.04 }));',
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

const readLog = async () => (await readFile(join(dir, "tandas.jsonl"), "utf8")).trim().split("\n").map((l) => JSON.parse(l) as { files: string[]; from: number; to: number; args: string[]; prompt: string });

describe("fidelity batches", () => {
  it("a batch's request is the flowbrain fidelity --plan plan, with its brain and its batch, in English", async () => {
    const p = fidelityBatchRequest([await requestOf(NOTICES)], R, "shop", 2, 3);
    expect(p).toContain("# Fidelity plan");
    expect(p).toContain("## Rules");
    expect(p).toContain("Edit only brain files (pages, `calls.yaml`, extractors). Never the project code.");
    expect(p).toContain("- **calls**: Open the file at the given line");
    expect(p).toContain(`### ${NOTICES} (0/100)`);
    expect(p).toContain("- [ ] http:");
    expect(p).toContain("(L5)");
    expect(p).toContain("brain shop");
    expect(p).toContain("`flowbrain brains apply shop`");
    expect(p).toContain("batch 2 of 3");
    expect(p).toContain("## When done");
    // The guide sets the limits and wraps the plan.
    const g = requestHints("fidelity", p);
    expect(g).toContain("Do not modify the project's repositories.");
    expect(g).toContain("# Fidelity plan");
    // And it asks for the explanation of each file (dec. 374).
    expect(p).toContain("```flowbrain-explained block");
    expect(g).toContain("## Explain each file");
    expect(MAX_FIDELITY_BATCH).toBe(10);
  });

  it("with limited permissions: calls.yaml, extractors and table pages of the brain; read and reindex FlowBrain", () => {
    const p = requestPermissions("fidelity", ["/x/.flowbrain/shop"]);
    expect(p.write).toEqual([posix.join("/x/.flowbrain/shop", "calls.yaml"), posix.join("/x/.flowbrain/shop", "extractors", "**"), posix.join("/x/.flowbrain/shop", "technology", "table-*.md")]);
    expect(p.commands).toContain("flowbrain calls");
    expect(p.commands).toContain("flowbrain brains apply");
    expect(p.commands).not.toContain("npx vitest");
    expect(p.commands).not.toContain("node");
  });

  it("a requested gap is resolved when no gap of that relation cites its lines", () => {
    const requestText = { tasks: [{ signal: "http" as const, kind: "no_path" as const, places: [], what: "x", lines: [5] }] };
    expect(resolvedFidelity(undefined, requestText)).toBe(false);
    expect(resolvedFidelity({ tasks: [] }, requestText)).toBe(true);
    // A method nobody wrote, in the same relation, was not what was asked for.
    const inputs = { tasks: [{ signal: "inputs" as const, kind: "no_reach" as const, what: "x", lines: [] }] }, blank = { signal: "inputs" as const, kind: "unfinished" as const, places: [], what: "x", do: "", resolves: "person" as const, lines: [] };
    expect(resolvedFidelity({ tasks: [blank] }, inputs)).toBe(true);
    expect(resolvedFidelity({ tasks: [{ ...blank, kind: "no_reach" }] }, inputs)).toBe(false);
    expect(resolvedFidelity({ tasks: [{ signal: "http", kind: "no_path" as const, places: [], what: "x", do: "", resolves: "person", lines: [9] }] }, requestText)).toBe(true);
    expect(resolvedFidelity({ tasks: [{ signal: "http", kind: "no_path" as const, places: [], what: "x", do: "", resolves: "person", lines: [5, 9] }] }, requestText)).toBe(false);
    expect(resolvedFidelity({ tasks: [{ signal: "data", kind: "no_columns" as const, places: [], what: "x", do: "", resolves: "agent", lines: [] }] }, { tasks: [{ signal: "data", what: "x", lines: [] }] })).toBe(false);
    // The route is known now and nobody indexed serves it: another gap, not the one that was asked for.
    const unserved = { tasks: [{ signal: "http" as const, kind: "no_target" as const, places: [], what: "x", do: "", resolves: "agent" as const, lines: [5] }] };
    expect(resolvedFidelity(unserved, requestText)).toBe(true);
    expect(resolvedFidelity(unserved, { tasks: [{ ...requestText.tasks[0]!, kind: "no_target" }] })).toBe(false);
  });
});

describe("fidelity run", () => {
  it("one batch per repo: reindexes the brain and measures which files no longer have the requested gaps", async () => {
    const files = [{ ...(await requestOf(NOTICES)), context: "Another team\n uses it " }, await requestOf(LEAVES)];
    expect((await httpRequest("POST", "/api/agent/run", { type: "fidelity", files: [{ ...files[0], context: 3 }] })).status).toBe(400);
    expect(files.map((a) => a.tasks.map((t) => t.signal).sort())).toEqual([["calls", "http"], ["calls", "http"]]);
    const r = await httpRequest("POST", "/api/agent/run", { type: "fidelity", files: files, provider: "claude-code", model: "sonnet" });
    expect(r.status).toBe(200);
    expect((r.json["run"] as Tr)["type"]).toBe("fidelity");
    const { run: batch, jobs: jobs } = await waitBatch((r.json["run"] as Tr)["id"]);
    expect(batch["error"]).toBeUndefined();
    expect(jobs).toHaveLength(1);
    const t = jobs[0]!;
    expect(t).toMatchObject({ type: "fidelity", status: "finished", model: "sonnet", repo: R, batch: { n: 1, of: 1 }, label: `${R} · 2 files` });
    // What the person added to one of them goes at the end, with its name (dec. 414).
    expect((t as { request: string }).request.endsWith(`What the person added to some of them (take it into account; it does not change where you may write):\n- ${NOTICES}: Another team uses it`)).toBe(true);
    expect(t["files"]).toEqual([{ brain: "shop", file: NOTICES }, { brain: "shop", file: LEAVES }]);
    // The score is the screen's: the route is written now, but nobody indexed serves it, so that call is still not joined.
    expect(t["completed"]).toEqual([{ brain: "shop", file: NOTICES, score: 50 }]);
    expect(t["pending"]).toEqual([{ brain: "shop", file: LEAVES, score: 0 }]);
    // With the fidelity guide and permissions limited to the brain's folder.
    const log = await readLog();
    expect(log).toHaveLength(1);
    expect(log[0]!.files).toEqual([LEAVES, NOTICES]);
    expect(log[0]!.prompt).toContain("Do not modify the project's repositories.");
    const permissions = log[0]!.args.join(" ");
    expect(permissions).toContain(absoluteRule(join(reg, "shop", "calls.yaml")));
    expect(permissions).toContain(absoluteRule(join(reg, "shop", "extractors", "**")));
    expect(permissions).not.toContain("npx vitest");
  }, 120_000);

  it("only the requested relations: if only HTTP was requested, it is enough that that gap is gone", async () => {
    // notices.ts is already at 100: deja.ts is measured again asking only for http; the agent does not touch it, so it remains.
    const leaves = await requestOf(LEAVES);
    const r = await httpRequest("POST", "/api/agent/run", { type: "fidelity", files: [{ ...leaves, tasks: leaves.tasks.filter((x) => x.signal === "http") }] });
    expect(r.status).toBe(200);
    const { jobs: jobs } = await waitBatch((r.json["run"] as Tr)["id"]);
    expect(jobs[0]!["pending"]).toEqual([{ brain: "shop", file: LEAVES, score: 0 }]);
    const log = await readLog();
    expect(log[log.length - 1]!.prompt).toContain("- [ ] http:");
    expect(log[log.length - 1]!.prompt).not.toContain("- [ ] llamadas:");
  }, 120_000);

  it("rejects invalid runs with the same limits as the others", async () => {
    const one = await requestOf(LEAVES);
    const wrong = async (x: unknown) => (await httpRequest("POST", "/api/agent/run", { type: "fidelity", files: [x] })).status;
    expect((await httpRequest("POST", "/api/agent/run", { type: "fidelity", files: [] })).status).toBe(400);
    expect((await httpRequest("POST", "/api/agent/run", { type: "fidelity", items: [one] })).status).toBe(400);
    expect(await wrong({ ...one, brain: "other" })).toBe(400);
    expect(await wrong({ ...one, file: "sin-repo" })).toBe(400);
    expect(await wrong({ ...one, score: 101 })).toBe(400);
    expect(await wrong({ ...one, tasks: [] })).toBe(400);
    expect(await wrong({ ...one, tasks: [{ signal: "otra", what: "x", lines: [] }] })).toBe(400);
    expect(await wrong({ ...one, tasks: [{ signal: "http", kind: "no_path" as const, places: [], what: "dos\nlíneas", lines: [] }] })).toBe(400);
    expect(await wrong({ ...one, tasks: [{ signal: "http", kind: "no_path" as const, places: [], what: "x", lines: [0] }] })).toBe(400);
    expect((await httpRequest("POST", "/api/agent/run", { type: "fidelity", files: [one, one] })).status).toBe(400);
    const many = Array.from({ length: 3001 }, (_, i) => ({ ...one, file: `${R}:src/a${i}.ts` }));
    const r = await httpRequest("POST", "/api/agent/run", { type: "fidelity", files: many });
    expect(r.status).toBe(400);
    expect(String(r.json["error"])).toContain("1 to 3000 files");
    expect((await httpRequest("POST", "/api/agent/run", { type: "fidelity", files: [one], model: "gpt-7" })).status).toBe(400);
  });
});
