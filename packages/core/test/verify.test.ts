import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { compile, compileDir, unverifiedNodes, verifyEdges, verifyDir, type Graph, type GraphEdge } from "../src/index.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const F = (p: string) => join(ROOT, "fixtures", p);

let dir: string;
let brain: string;
let clone: string;
const TODAY = "2026-11-16";
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-verify-"));
  brain = join(dir, "brain");
  clone = join(dir, "clones/shop");
  for (const d of ["product", "technology", "_build"]) await cp(F(`checkout/${d}`), join(brain, d), { recursive: true });
  await cp(F("repos/shop"), clone, { recursive: true });
  await compileDir(brain);
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const graph = async () => JSON.parse(await readFile(join(brain, "_build/graph.json"), "utf8")) as Graph;
const status = async (from: string, until: string) => (await graph()).edges.find((e) => e.from === from && e.to === until)?.status;

describe("flowbrain verify", () => {
  it("over the oracle and its repo: everything active and graph.json unchanged", async () => {
    const before = await readFile(join(brain, "_build/graph.json"), "utf8");
    const r = await verifyDir(brain, { folders: [join(dir, "clones")], today: TODAY });
    expect(r.verified).toBeGreaterThan(0);
    expect(r.dubious).toEqual([]);
    expect(r.unverifiable).toEqual([]);
    expect(await readFile(join(brain, "_build/graph.json"), "utf8")).toBe(before);
  });

  it("marks dubious after deleting the evidence file; new ones only the first time; recovers when it comes back", async () => {
    const file = join(clone, "apps/payments/src/clients/gateway.ts");
    const original = await readFile(file, "utf8");
    await rm(file);
    const r1 = await verifyDir(brain, { repos: { "repo-shop": clone }, today: TODAY });
    expect(r1.new.map((d) => [d.from, d.verb, d.to, d.reason])).toEqual([
      ["svc-payments", "calls", "ext-gateway", "file does not exist"],
      // The endpoint's fine relation cites the same line: it falls with it.
      ["svc-payments:POST:/payments", "calls", "ext-gateway", "file does not exist"],
    ]);
    expect(await status("svc-payments", "ext-gateway")).toBe("dubious");

    const r2 = await verifyDir(brain, { repos: { "repo-shop": clone }, today: TODAY });
    expect(r2.new).toEqual([]);
    expect(r2.dubious).toHaveLength(2);

    await writeFile(file, original);
    const r3 = await verifyDir(brain, { repos: { "repo-shop": clone }, today: TODAY });
    expect(r3.recovered).toHaveLength(2);
    expect(r3.dubious).toEqual([]);
    expect(await status("svc-payments", "ext-gateway")).toBe("active");
  });

  it("detects that the cited line no longer contains the registered symbol", async () => {
    const e = (evidence: string): GraphEdge => ({ confidence: 0.9, data: null, from: "svc-a", endpoint: null, status: "active", evidence: evidence, to: "svc-b", origin: "parser", verb: "calls" });
    const g: Graph = { edges: [e("repo-x:src/a.ts#L2"), e("repo-x:src/a.ts#L3"), e("repo-x:src/a.ts#L9")], nodes: [], version: 1 };
    const symbols = new Map([["repo-x:src/a.ts", new Map([[2, ["cobrar"]], [3, ["pagar"]]])]]);
    const r = await verifyEdges(g, async () => ["// arriba", "export function cobrar() {}", "// la función se movió"], symbols);
    expect(r.dubious.map((d) => [d.evidence, d.reason])).toEqual([
      ["repo-x:src/a.ts#L3", "line 3 no longer contains `pagar`"],
      ["repo-x:src/a.ts#L9", "line 9 outside the file (3 lines)"],
    ]);
  });

  it("without a local clone it neither verifies nor loses previous dubious ones", async () => {
    await rm(join(clone, "apps/payments/src/clients/gateway.ts"));
    await verifyDir(brain, { repos: { "repo-shop": clone }, today: TODAY });
    const r = await verifyDir(brain, { today: TODAY });
    expect(r.verified).toBe(0);
    expect(r.unverifiable).toEqual([{ edges: 11, repo: "repo-shop" }]);
    expect(r.dubious).toHaveLength(2);
    expect(r.new).toEqual([]);
  });

  it("deprecated (marked by a human) overrides dubious", async () => {
    const page = join(brain, "technology/svc-payments.md");
    await writeFile(page, (await readFile(page, "utf8")).replace("#L8\", origin: parser }", "#L8\", origin: parser, status: deprecated }"));
    await rm(join(clone, "apps/payments/src/clients/gateway.ts"));
    const r = await verifyDir(brain, { repos: { "repo-shop": clone }, today: TODAY });
    // Only the endpoint's fine relation stays dubious, which nobody deprecated.
    expect(r.dubious.map((d) => d.from)).toEqual(["svc-payments:POST:/payments"]);
    expect(await status("svc-payments", "ext-gateway")).toBe("deprecated");
  });

  it("a verification with an invalid format makes compile fail with a clear message", () => {
    expect(() => compile({ pages: [], contracts: [], files: [], verification: { path: "_build/verification.json", content: '{"x":1}' } })).toThrow(/verification with invalid format/);
  });
});

describe("unverifiedNodes", () => {
  it("lists pages with a null verified date or older than N days", async () => {
    const g = await graph();
    expect(unverifiedNodes(g, "2026-11-16", 90)).toEqual([]);
    expect(unverifiedNodes(g, "2027-03-01", 90).length).toBe(g.nodes.filter((n) => n.page !== null).length);
  });
});
