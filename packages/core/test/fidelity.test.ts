import { describe, expect, it } from "vitest";
import { architectureOf, QueryError, confidenceOf, originConfidence, coverage, createContext, createCodeIndex, fidelity, filesFidelity, sourcesFidelity, fidelityPlan, unassigned, type Card, type Graph, type GraphEdge, type GraphNode } from "../src/index.js";

/**
 * A minimal back and front, assembled by hand so each file has a distinct, known gap:
 * - `api/orders.ts` serves two endpoints: one reaches a table (with columns) and the other reaches nothing;
 * - `api/service.ts` has a resolved call, an unresolved one and an access to a table without a page;
 * - `web/Orders.tsx` draws a screen that calls the back; `web/Ayuda.tsx`, one that calls nobody;
 * - `web/api.ts` has a joined HTTP call and another without a path;
 * - `web/loose.ts` has symbols but belongs to no feature; `web/datos.json` has nothing.
 */
const R = "repo-shop";
const node = (id: string, type: GraphNode["type"], attributes: Record<string, unknown> = {}): GraphNode => ({ updated: null, aliases: [], attributes: attributes, status: "active", id, name: id, origin: "parser", page: null, summary: null, technology: [], type: type, verified: null });
const edge = (from: string, verb: GraphEdge["verb"], until: string): GraphEdge => ({ confidence: 0.9, data: null, from: from, endpoint: null, status: "active", evidence: null, to: until, origin: "parser", verb: verb });

const EP_LIST = "svc-api:GET:/orders", EP_REMOVE = "svc-api:DELETE:/orders/{id}";
const graph: Graph = {
  version: 1,
  nodes: [
    node("svc-api", "svc"),
    node("svc-web", "svc"),
    node("table-pedido", "table"),
    node("feat-pedidos", "feat"),
    node(EP_LIST, "endpoint", { method: "GET", path: "/orders", evidence: `${R}:api/orders.ts#L2`, response: "Pedido[]" }),
    node(EP_REMOVE, "endpoint", { method: "DELETE", path: "/orders/{id}", evidence: `${R}:api/orders.ts#L12` }),
    node("svc-web:screen:/orders", "screen", { path: "/orders", components: [`${R}:web/Orders.tsx#Pedidos`] }),
    node("svc-web:screen:/ayuda", "screen", { path: "/ayuda", components: [`${R}:web/Ayuda.tsx#Ayuda`] }),
  ],
  edges: [edge("svc-api", "contains", EP_LIST), edge("svc-api", "contains", EP_REMOVE)],
};
const fn = (name: string, line: number, end: number) => ({ name: name, type: "function", line: line, end: end });
const files = JSON.stringify({
  repo: R,
  files: [
    { path: "api/orders.ts", symbols: [fn("listar", 1, 10), fn("borrar", 11, 20)], imports: [], invokes: [{ from: "listar", file: "api/service.ts", symbol: "buscar", line: 3 }] },
    { path: "api/service.ts", symbols: [fn("buscar", 1, 10)], imports: [], invokes: [{ from: "buscar", file: "api/service.ts", symbol: "buscar", line: 9 }], unresolved: [{ from: "buscar", line: 6, call: "repo.traer" }] },
    { path: "web/Orders.tsx", symbols: [fn("Pedidos", 1, 10)], imports: [], invokes: [{ from: "Pedidos", file: "web/api.ts", symbol: "traerPedidos", line: 4 }] },
    { path: "web/Ayuda.tsx", symbols: [fn("Ayuda", 1, 10)], imports: [], invokes: [] },
    { path: "web/api.ts", symbols: [fn("traerPedidos", 1, 10), fn("otra", 11, 20)], imports: [], invokes: [] },
    { path: "web/loose.ts", symbols: [fn("formatear", 1, 5)], imports: [], invokes: [] },
    { path: "web/datos.json", symbols: [], imports: [], invokes: [] },
    { path: "web/api.test.ts", symbols: [fn("test", 1, 5)], imports: [], invokes: [] },
  ],
});
const extraction = JSON.stringify({
  repo: R,
  accesses: [
    { from: "svc-api", verb: "reads_from", to: "table-pedido", endpoint: null, evidence: `${R}:api/service.ts#L4`, columns: ["id", "total"] },
    { from: "svc-web", verb: "calls", to: "svc-api", endpoint: EP_LIST, evidence: `${R}:web/api.ts#L3` },
  ],
  pending: [
    { verb: "writes_to", from: "svc-api", reference: "auditoria", goal: "auditoria", reason: "tabla sin página", evidence: `${R}:api/service.ts#L8`, candidates: [] },
    { verb: "calls", from: "svc-web", reference: "GET ${url}", reason: "URL without a recognizable path", evidence: `${R}:web/api.ts#L14`, candidates: [], call: { method: "GET", path: null, base: "${url}" } },
  ],
});
const card = { id: "feat-pedidos", code: [`${R}:api`, `${R}:web/Orders.tsx`, `${R}:web/Ayuda.tsx`, `${R}:web/api.ts`], body: "", files: 5, implement: [], exposes: [], uses: [], data: [], usesFeatures: [], usedBy: [], walks: [], domain: [], screens: [], tests: [], specs: [] } as Card;
const ctx = createContext(graph, [], new Map(), createCodeIndex(graph, [card], [files], [extraction]));

describe("fidelity per file", () => {
  const { files: measured, uncertain: uncertain } = filesFidelity(ctx);
  const de = (path: string) => measured.find((a) => a.file === `${R}:${path}`)!;

  it("measures only what applies to each file and gives no score where there is nothing to measure", () => {
    // Without any relation to measure there is no score: fidelity is uncertain, and it says why.
    expect(uncertain.map((a) => [a.file.slice(R.length + 1), a.reason, a.features])).toEqual([["web/datos.json", "none", []], ["web/loose.ts", "no_relations", []]]);
    expect(measured.map((a) => a.file)).not.toContain(`${R}:web/loose.ts`);
    // Tests do not enter.
    expect(measured.map((a) => a.file)).not.toContain(`${R}:web/api.test.ts`);
    expect(de("web/Ayuda.tsx").signals).toEqual({ screens: { ok: 0, total: 1 } });
    expect(de("web/Orders.tsx")).toMatchObject({ score: 100, gaps: [], features: ["feat-pedidos"] });
  });

  it("endpoints: one reaches a table and has a response; the other, neither", () => {
    const a = de("api/orders.ts");
    expect(a.signals).toEqual({ calls: { ok: 1, total: 1 }, inputs: { ok: 1, total: 2 }, contract: { ok: 1, total: 2 } });
    // (2·1 + 2·0.5 + 1·0.5) / 5 = 70
    expect(a.score).toBe(70);
    expect(a.gaps).toEqual(["1 endpoint whose flow reaches nothing (DELETE /orders/{id})", "1 endpoint without a response type"]);
  });

  it("unresolved calls and tables without a page, with their line", () => {
    const a = de("api/service.ts");
    expect(a.signals).toMatchObject({ calls: { ok: 1, total: 2 }, data: { ok: 1, total: 2 } });
    expect(a.score).toBe(50);
    expect(a.gaps[0]).toContain("1 unresolved call (L6)");
    expect(a.gaps[1]).toContain("1 access to tables without a page (auditoria; L8)");
  });

  it("HTTP without a path; not having a feature does not subtract score", () => {
    expect(de("web/api.ts")).toMatchObject({ signals: { http: { ok: 1, total: 2 } }, score: 50 });
    expect(de("web/api.ts").gaps[0]).toContain("1 HTTP call without a path (L14)");
    expect(de("web/api.ts").unassigned).toBeUndefined();
    expect(filesFidelity(ctx).unassigned.map((a) => a.file)).toContain(`${R}:web/loose.ts`);
  });
});

describe("tasks: what to do to reach 100", () => {
  const { files: measured } = filesFidelity(ctx);
  const de = (path: string) => measured.find((a) => a.file === `${R}:${path}`)!;

  it("each gap says what happens, what to do, who resolves it and on which lines", () => {
    expect(de("web/Orders.tsx").tasks).toEqual([]);
    expect(de("api/service.ts").tasks).toEqual([
      { signal: "calls", resolves: "person", kind: "unresolved", lines: [6], places: [{ line: 6, symbol: "buscar", call: "repo.traer" }], what: "1 call whose target method is unknown: the code does not say it with types", do: expect.stringContaining("calls.yaml") },
      { signal: "data", resolves: "agent", kind: "no_page", lines: [8], places: [{ line: 8, symbol: "buscar", call: "auditoria" }], what: "Touches 1 table the brain does not know (auditoria)", do: expect.any(String) },
    ]);
    expect(de("web/api.ts").tasks.map((t) => [t.signal, t.resolves, t.lines])).toEqual([["http", "person", [14]]]);
    expect(de("api/orders.ts").tasks.map((t) => [t.signal, t.resolves])).toEqual([["inputs", "agent"], ["contract", "agent"]]);
    expect(de("web/Ayuda.tsx").tasks.map((t) => t.signal)).toEqual(["screens"]);
    // What has no line of its own says which endpoint or screen it is about (dec. 372).
    expect(de("api/orders.ts").tasks.map((t) => [t.kind, t.places.length, t.places.every((q) => q.node?.includes(":"))])).toEqual([["no_reach", 1, true], ["no_response", 1, true]]);
    expect(de("web/Ayuda.tsx").tasks[0]!.places).toHaveLength(1);
  });

  it("plan for the model: tasks per file, how each type is resolved and what to run at the end", () => {
    const plan = fidelityPlan(measured);
    expect(plan).toContain("bring the fidelity score of 4 files");
    expect(plan).not.toContain("web/loose.ts");
    expect(plan).toContain("- [ ] calls: 1 call whose target method is unknown: the code does not say it with types (L6).");
    expect(plan).toContain("- **calls**: Open the file");
    expect(plan).toContain("flowbrain brains apply");
    // The complete file does not enter; those with the lowest score go first.
    expect(plan).not.toContain("web/Orders.tsx");
    expect(plan.indexOf("web/Ayuda.tsx")).toBeLessThan(plan.indexOf("api/orders.ts"));
    // Only one type of relation, and with a cap.
    const onlyHttp = fidelityPlan(measured, { signals: ["http"] });
    expect(onlyHttp).toContain("score of 1 file in");
    expect(onlyHttp).not.toContain("**calls**");
    expect(fidelityPlan(measured, { limit: 2 })).toContain("2 more are left for another batch");
    expect(fidelityPlan([])).toContain("Nothing to do");
    // From the tool, with the same filters as the report.
    expect(fidelity(ctx, { plan: true, signal: "http" })).toEqual({ tool: "fidelity", files: 1, plan: onlyHttp });
  });
});

describe("fidelity with several brains", () => {
  // A call with a path that this brain does not serve: alone it is taken as understood; with other brains, it depends on whether it crossed.
  const pending = { verb: "calls", from: "svc-web", reference: "GET /stock", reason: "no known endpoint matches GET /stock", evidence: `${R}:web/api.ts#L16`, candidates: [], call: { method: "GET", path: "/stock", base: "${api}" } };
  const j = JSON.parse(extraction) as { pending: unknown[] };
  const withPending = JSON.stringify({ ...j, pending: [...j.pending, pending] });
  const http = (cross?: Set<string>) => sourcesFidelity(graph, [card], [files], [withPending], cross ? { cross: cross } : {}).files.find((a) => a.file === `${R}:web/api.ts`)!;

  it("the call that crosses counts as joined; the one that reaches no brain, as a gap", () => {
    expect(http().signals.http).toEqual({ ok: 2, total: 3 });
    expect(http(new Set([`${R}:web/api.ts#L16`])).signals.http).toEqual({ ok: 2, total: 3 });
    const only = http(new Set());
    expect(only.signals.http).toEqual({ ok: 1, total: 3 });
    expect(only.gaps.join(" ")).toContain("1 HTTP call not linked to any endpoint, in this brain or the connected ones (L16)");
  });
});

describe("coverage and confidence, two axes (dec. 298)", () => {
  // Two files with the same coverage (all joined) and different confidence: one was read by the parser, the other was declared by an
  // extractor and joined by a profile rule.
  const filesJson2 = JSON.stringify({
    repo: R,
    files: [
      { path: "a/leido.ts", symbols: [fn("leer", 1, 10), fn("ayuda", 11, 20)], imports: [], invokes: [{ from: "leer", file: "a/leido.ts", symbol: "ayuda", line: 3 }] },
      { path: "a/declarado.py", symbols: [fn("guardar", 1, 10), fn("other", 11, 20)], imports: [], invokes: [{ from: "guardar", file: "a/declarado.py", symbol: "other", line: 3, profile: "bus" }] },
    ],
  });
  const extractionJson2 = JSON.stringify({
    repo: R,
    accesses: [
      { from: "svc-api", verb: "reads_from", to: "table-pedido", endpoint: null, evidence: `${R}:a/leido.ts#L4`, columns: ["id"] },
      { from: "svc-api", verb: "writes_to", to: "table-pedido", endpoint: null, evidence: `${R}:a/declarado.py#L4`, columns: ["id"], origin: "extractor" },
    ],
    pending: [],
  });
  const ctx2 = createContext(graph, [], new Map(), createCodeIndex(graph, [], [filesJson2], [extractionJson2]));
  const { files: measured } = filesFidelity(ctx2);
  const de = (path: string) => measured.find((a) => a.file === `${R}:${path}`)!;

  it("the same coverage does not hide a different confidence", () => {
    expect(de("a/leido.ts")).toMatchObject({ coverage: 100, score: 100, confidence: 90, byOrigin: { parser: 2 } });
    expect(de("a/declarado.py")).toMatchObject({ coverage: 100, confidence: 75, byOrigin: { extractor: 1, profile: 1 } });
  });

  it("the report and coverage show both axes, with what each origin weighs", () => {
    const r = fidelity(ctx2) as unknown as { coverage: number; score: number; confidence: number; byOrigin: Record<string, { relations: number; weight: number }> };
    expect(r.coverage).toBe(r.score);
    expect(r.confidence).toBe(83);
    expect(r.byOrigin["extractor"]).toMatchObject({ relations: 1, weight: 0.7 });
    const c = coverage(ctx2) as unknown as { confidence: { value: number; byOrigin: Record<string, { relations: number }> } };
    expect(c.confidence.value).toBe(83);
    expect(c.confidence.byOrigin["parser"]!.relations).toBe(2);
  });

  it("without relations there is no confidence (neither 0 nor 100)", () => {
    expect(originConfidence({})).toBeNull();
    expect(originConfidence({ text: 1, inferred: 1 })).toBe(55);
  });
});

describe("fidelity report", () => {
  it("summarizes the brain and lists from lowest to highest", () => {
    const r = fidelity(ctx) as ReturnType<typeof fidelity> & { list: Array<{ file: string; score: number }>; distribution: Record<string, number>; files: unknown; byFeature: unknown[] };
    expect(r.files).toMatchObject({ measured: 5, uncertain: 2, full: 1, unassigned: 2 });
    expect(Object.values(r.distribution).reduce((a, b) => a + b, 0)).toBe(5);
    expect(r.list.map((a) => a.score)).toEqual([...r.list.map((a) => a.score)].sort((a, b) => a - b));
    expect(r.list[0]!.file).toBe(`${R}:web/Ayuda.tsx`);
    expect((r as unknown as { notices: string[] }).notices.join(" ")).toContain("2 files with uncertain fidelity");
  });

  it("the report gives the agent where each gap is (dec. 372)", () => {
    const r = fidelity(ctx) as unknown as { list: Array<{ file: string; where?: unknown[] }> };
    expect(r.list.find((a) => a.file.endsWith("api/service.ts"))!.where![0]).toEqual({ signal: "calls", kind: "unresolved", places: [{ line: 6, symbol: "buscar", call: "repo.traer", usedBy: { callers: [`${R}:api/orders.ts#listar`], tests: [], endpoints: expect.any(Array), screens: expect.any(Array) } }] });
    expect(r.list.find((a) => a.file.endsWith("web/Orders.tsx"))!.where).toBeUndefined();
  });

  it("a call to a service outside the project is not a gap, and is listed with who uses it (dec. 374)", () => {
    const ev = `${R}:web/api.ts#L14`, out = { of: { brain: "x", svc: "svc-web" }, by: "url", note: "the image server", origin: "person" as const };
    const answered = { external: new Map([[ev, out]]), said: new Map<string, string>() };
    const file = filesFidelity(ctx, { answered }).files.find((a) => a.file.endsWith("web/api.ts"))!;
    expect(file.tasks.filter((t) => t.signal === "http")).toEqual([]);
    expect(file.external).toMatchObject([{ line: 14, symbol: "otra", what: "the image server" }]);
    expect((fidelity(ctx, { answered }) as unknown as { externalServices: unknown[] }).externalServices).toHaveLength(1);
    // What they answered without saying it is external stays a gap, with their words.
    const said = filesFidelity(ctx, { answered: { external: new Map(), said: new Map([[ev, "ask Ana"]]) } }).files.find((a) => a.file.endsWith("web/api.ts"))!;
    expect(said.tasks.find((t) => t.signal === "http")!.places[0]!.said).toBe("ask Ana");
  });

  it("filters by range, feature, type and signal", () => {
    const list = (p: Parameters<typeof fidelity>[1]) => (fidelity(ctx, p) as unknown as { list: Array<{ file: string }> }).list.map((a) => a.file.slice(R.length + 1));
    expect(list({ min: 50, max: 75 })).toEqual(["api/service.ts", "web/api.ts", "api/orders.ts"]);
    expect(list({ feature: "none" })).toEqual([]);
    expect(list({ feature: "pedidos", type: "tsx" })).toEqual(["web/Ayuda.tsx", "web/Orders.tsx"]);
    expect(list({ signal: "http" })).toEqual(["web/api.ts"]);
    expect(() => fidelity(ctx, { min: 80, max: 20 })).toThrow(QueryError);
    expect(() => fidelity(ctx, { signal: "otra" })).toThrow(/unknown signal/);
  });

  it("one file: its detail, or why it has no score", () => {
    expect(fidelity(ctx, { file: "api/service.ts" })).toMatchObject({ file: `${R}:api/service.ts`, score: 50, layer: expect.any(String) });
    expect(fidelity(ctx, { file: "web/datos.json" })).toMatchObject({ score: null, uncertain: true, reason: expect.stringContaining("found nothing") });
    expect(fidelity(ctx, { file: "web/loose.ts" })).toMatchObject({ score: null, uncertain: true, reason: expect.stringContaining("saw code, but no relation") });
    // The list of uncertain ones, with how many there are of each reason.
    expect(fidelity(ctx, { uncertain: true })).toMatchObject({ uncertain: 2, measured: 5, byReason: { no_relations: { files: 1 }, none: { files: 1 } }, list: [{ file: `${R}:web/datos.json`, reason: "none" }, { file: `${R}:web/loose.ts`, reason: "no_relations" }] });
    expect(() => fidelity(ctx, { file: "no/existe.ts" })).toThrow(/no indexed file matches/);
  });
});

describe("unassigned files", () => {
  // A repo with two features and loose files, each with a distinct hint.
  const nd = (id: string, type: GraphNode["type"], name = id, attributes: Record<string, unknown> = {}): GraphNode => ({ ...node(id, type, attributes), name: name });
  const A = "repo-a";
  const arc = (path: string, imports: string[] = []) => ({ path: path, language: "typescript", symbols: [{ name: "f", type: "function", line: 1 }], imports: imports, invokes: [] });
  const index = JSON.stringify({
    repo: A,
    files: [
      arc("src/payments/charge.ts", ["src/shared/money.ts", "src/shared/fecha.ts", "src/lib/http.ts"]),
      arc("src/payments/refund.ts", ["src/shared/money.ts"]),
      arc("src/payments/extra/nota.ts"),
      arc("src/shipments/enviar.ts", ["src/shared/fecha.ts", "src/lib/http.ts"]),
      arc("src/shared/money.ts"),
      arc("src/shared/fecha.ts"),
      arc("src/shared/uses-payments.ts", ["src/payments/charge.ts"]),
      arc("src/sueltos/nada.ts"),
      arc("src/sueltos/nada.test.ts"),
      arc("src/lib/http.ts"),
      arc("src/neighbors/a.ts"),
    ],
  });
  const f = (id: string, code: string[]) => ({ ...card, id, code: code });
  const g: Graph = { version: 1, nodes: [nd("feat-payments", "feat", "Payments"), nd("feat-shipments", "feat", "Shipments"), nd("lib-http", "lib", "HTTP", { code: [`${A}:src/lib`] })], edges: [] };
  const c = createContext(g, [], new Map(), createCodeIndex(g, [f("feat-payments", [`${A}:src/payments/charge.ts`, `${A}:src/payments/refund.ts`, `${A}:src/neighbors/b.ts`]), f("feat-shipments", [`${A}:src/shipments`])], [index], []));
  const { unassigned: loose, files: measured } = filesFidelity(c);
  const de = (path: string) => loose.find((x) => x.file === `${A}:${path}`)!;

  it("they stay apart: neither those of a feature, nor those of a library, nor the tests", () => {
    expect(loose.map((x) => x.file.slice(A.length + 1))).toEqual(["src/neighbors/a.ts", "src/payments/extra/nota.ts", "src/shared/fecha.ts", "src/shared/money.ts", "src/shared/uses-payments.ts", "src/sueltos/nada.ts"]);
    // None has relations to measure: they carry no score, neither 100 nor 0.
    expect(measured).toEqual([]);
    expect(filesFidelity(c).uncertain.every((a) => a.reason === "no_relations")).toBe(true);
  });

  it("recommends by who uses it, what it uses and, if there is nothing more, by the folder neighbors", () => {
    // The reason goes in English (MCP and request to the agent) and structured (the viewer says it in its language), with its confidence.
    expect(de("src/shared/money.ts").recommended).toEqual({ id: "feat-payments", reason: "used by 2 files of Payments", signals: [{ type: "used_by", count: 2 }], confidence: "high" });
    expect(de("src/shared/uses-payments.ts").recommended).toEqual({ id: "feat-payments", reason: "imports 1 file of Payments", signals: [{ type: "uses", count: 1 }], confidence: "medium" });
    // Only neighbors from the folder above: they say where it is, not what it does. Low confidence.
    expect(de("src/payments/extra/nota.ts").recommended).toEqual({ id: "feat-payments", reason: "2 files in src/payments/ belong to Payments", signals: [{ type: "up", count: 2, folder: "src/payments" }], confidence: "low" });
    expect(de("src/sueltos/nada.ts")).toMatchObject({ others: [], freeFolder: true });
    expect(de("src/sueltos/nada.ts").recommended).toBeUndefined();
  });

  it("confidence comes from where the votes come from and how far it leads the second", () => {
    // High: direct votes that alone beat the second, and the second gathers at most half.
    expect(confidenceOf({ direct: 6, points: 6 }, undefined)).toBe("high");
    expect(confidenceOf({ direct: 6, points: 7 }, { points: 3.5 })).toBe("high");
    // Medium: direct, but the second is not far behind; or the direct ones alone do not beat it.
    expect(confidenceOf({ direct: 6, points: 6 }, { points: 4 })).toBe("medium");
    expect(confidenceOf({ direct: 2, points: 5 }, { points: 2 })).toBe("medium");
    // Low: only folder neighbors, or almost a tie (the second gathers 80% or more).
    expect(confidenceOf({ direct: 0, points: 5 }, undefined)).toBe("low");
    expect(confidenceOf({ direct: 6, points: 6 }, { points: 5 })).toBe("low");
    expect(confidenceOf({ direct: 4, points: 4 }, { points: 4 })).toBe("low");
  });

  it("what several features use equally is shared code: no one is recommended", () => {
    const date = de("src/shared/fecha.ts");
    expect(date.recommended).toBeUndefined();
    expect(date.shared).toEqual({ features: 2 });
    expect(date.others.map((o) => o.id)).toEqual(["feat-payments", "feat-shipments"]);
  });

  it("the folder can be assigned whole only if nothing inside has an owner", () => {
    expect(de("src/shared/money.ts").freeFolder).toBe(true);
    // In src/payments there are Payments files; and src/payments/extra is free.
    expect(de("src/payments/extra/nota.ts").freeFolder).toBe(true);
    expect(de("src/neighbors/a.ts").freeFolder).toBe(true);
  });

  it("the query groups them by folder, with the recommended one if the majority agrees", () => {
    const r = unassigned(c, { budget_tokens: null }) as unknown as { total: number; withRecommendation: number; shared: number; noHint: number; folders: Array<{ folder: string; files: number; recommended?: { id: string; files: number }; freeFolder: boolean; shared?: number }> };
    expect([r.total, r.withRecommendation, r.shared, r.noHint]).toEqual([6, 3, 1, 2]);
    expect(r.folders[0]).toMatchObject({ folder: `${A}:src/shared`, files: 3, recommended: { id: "feat-payments", files: 2 }, freeFolder: true, shared: 1 });
    // The MCP output keeps the reason as text and adds the confidence.
    expect((r.folders[0] as unknown as { list: unknown[] }).list).toContainEqual({ file: `${A}:src/shared/money.ts`, recommended: "feat-payments", reason: "used by 2 files of Payments", confidence: "high", usedByFiles: 2 });
    const only = unassigned(c, { folder: "src/payments", budget_tokens: null }) as unknown as { filter: { match: number }; folders: Array<{ folder: string }> };
    expect(only.filter).toEqual({ match: 1 });
    expect((unassigned(c, { feature: "none", budget_tokens: null }) as unknown as { filter: { match: number } }).filter).toEqual({ match: 3 });
    expect((unassigned(c, { feature: "payments", budget_tokens: null }) as unknown as { filter: { match: number } }).filter).toEqual({ match: 3 });
    expect(() => unassigned(c, { feature: "no-existe" })).toThrow(QueryError);
    expect((fidelity(c) as unknown as { notices: string[] }).notices.join(" ")).toContain("6 files belong to no feature or library");
  });

  it("who really uses a file counts through a barrel, and what the code says of each one goes with it", () => {
    const B = "repo-b";
    const x = (path: string, imports: string[] = [], references: string[] = [], symbols = 1) => ({ path, language: "typescript", symbols: symbols ? [{ name: "f", type: "function", line: 1 }] : [], imports, invokes: [], references: references.map((file) => ({ from: "f", file, symbol: "f", line: 2 })) });
    const ix = JSON.stringify({ repo: B, files: [
      x("src/pay/a.ts", ["src/common/index.ts"], ["src/common/types.ts"]),
      x("src/ship/b.ts", ["src/common/index.ts"], ["src/common/types.ts"]),
      x("src/ship/c.ts", ["src/common/index.ts"], ["src/common/types.ts"]),
      x("src/ship/b.test.ts", ["src/common/types.ts"]),
      // The barrel imports everything behind it, and only Payments imports types.ts directly: it used to be Payments', high.
      x("src/common/index.ts", ["src/common/types.ts", "src/common/base.ts", "src/common/left.ts"], [], 0),
      x("src/common/types.ts", [], ["src/common/base.ts"]),
      x("src/common/base.ts"),
      x("src/common/left.ts"),
      x("src/pay/direct.ts", ["src/common/types.ts"]),
      x("src/shell/header.ts", ["src/pay/a.ts"]),
      x("src/shell/page.ts", ["src/shell/header.ts"]),
      x("src/main.ts", ["src/pay/a.ts"]),
      x("vite.config.ts"),
    ] });
    const gb: Graph = { version: 1, nodes: [nd("feat-payments", "feat", "Payments"), nd("feat-shipments", "feat", "Shipments")], edges: [] };
    const cb = createContext(gb, [], new Map(), createCodeIndex(gb, [f("feat-payments", [`${B}:src/pay`]), f("feat-shipments", [`${B}:src/ship`])], [ix], []));
    const of = (path: string) => filesFidelity(cb).unassigned.find((y) => y.file === `${B}:${path}`)!;
    expect(of("src/common/types.ts")).toMatchObject({ shared: { features: 2 }, usedBy: { files: [`${B}:src/pay/a.ts`, `${B}:src/pay/direct.ts`, `${B}:src/ship/b.ts`, `${B}:src/ship/c.ts`], tests: 1, features: [{ id: "feat-payments", files: 2 }, { id: "feat-shipments", files: 2 }] } });
    expect(of("src/common/types.ts").recommended).toBeUndefined();
    // Only shared code uses it: it is shared too. The barrel, by itself, is what it is.
    expect(of("src/common/base.ts")).toMatchObject({ shared: { features: 2, through: true } });
    expect(of("src/common/index.ts")).toMatchObject({ role: "barrel", shared: { features: 2 } });
    // The barrel that re-exports it is not a use.
    expect(of("src/common/left.ts")).toMatchObject({ role: "unused" });
    expect(of("src/common/left.ts").usedBy).toBeUndefined();
    // It uses the feature and nobody of the feature uses it: never high.
    expect(of("src/shell/header.ts").recommended).toMatchObject({ id: "feat-payments", confidence: "medium" });
    // What starts or configures the app is nobody's, whatever it imports: it is not listed.
    expect(of("src/main.ts")).toBeUndefined();
    expect(filesFidelity(cb).architecture).toEqual([{ file: `${B}:src/main.ts`, role: "start", by: "App" }, { file: `${B}:vite.config.ts`, role: "config", by: "Vite" }]);
    const q = unassigned(cb, { budget_tokens: null }) as unknown as { byRole: Record<string, number>; architecture: unknown; notices: string[]; folders: Array<{ list: unknown[] }> };
    expect(q.byRole).toEqual({ unused: expect.any(Number), start: 0, config: 0, barrel: 1 });
    expect(q.architecture).toEqual({ files: 2, by: { "start-up": [`${B}:src/main.ts`], Vite: [`${B}:vite.config.ts`] } });
    expect(q.notices[0]).toContain("2 files are not listed because they are configuration or start-up");
    expect(q.folders.flatMap((y) => y.list)).toContainEqual({ file: `${B}:src/common/base.ts`, shared: "reaches 2 features through other shared code", usedByFiles: 1 });
  });

  it("architecture stays in the list when the product uses it, it serves, draws or reads something, or a person says so (dec. 386)", () => {
    const D = "repo-d";
    const x = (path: string, imports: string[] = []) => ({ path, language: "typescript", symbols: [{ name: "f", type: "function", line: 1 }], imports, invokes: [] });
    const ix = JSON.stringify({ repo: D, files: [
      x("src/pay/a.ts", ["tailwind.config.ts"]), x("tailwind.config.ts"), x("vite.config.ts"), x("vitest.config.ts", ["vite.config.ts"]), x("payment.config.ts"),
      x("apps/api/src/main.ts"), x("apps/worker/src/main.ts"), x("apps/alive/src/main.ts"), x("src/main.tsx"), x("eslint.config.js"),
    ] });
    const ep = (id: string, path: string) => nd(id, "endpoint", id, { method: "GET", path, handler: "f" });
    const served = [["svc-d:GET:/orders", "/orders", "api"], ["svc-d:GET:/health", "/health", "alive"]] as const;
    const gd: Graph = { version: 1, nodes: [nd("feat-payments", "feat", "Payments"), ...served.map(([id, path, app]) => ({ ...ep(id, path), attributes: { method: "GET", path, evidence: `${D}:apps/${app}/src/main.ts#L1`, symbol: "f" } }))], edges: [] };
    const code = createCodeIndex(gd, [f("feat-payments", [`${D}:src/pay`])], [ix], []);
    // Who serves each endpoint, as the index leaves it.
    code.handler = new Map(served.map(([id, , app]) => [`${D}:apps/${app}/src/main.ts#f`, [id]]));
    const cd = createContext(gd, [], new Map(), code);
    const r = filesFidelity(cd), listed = r.unassigned.map((y) => y.file.slice(D.length + 1));
    // Used by the product, unknown to every tool, serves an endpoint. A health check does not count as serving.
    expect(listed).toEqual(["apps/api/src/main.ts", "payment.config.ts", "tailwind.config.ts"]);
    expect(r.architecture.map((y) => y.file.slice(D.length + 1))).toEqual(["apps/alive/src/main.ts", "apps/worker/src/main.ts", "eslint.config.js", "src/main.tsx", "vite.config.ts", "vitest.config.ts"]);
    // A person says it is product: it goes back to the list, even inside a folder marked as not product.
    const back = filesFidelity(cd, { notProduct: [{ entry: `${D}:apps`, reason: "script" }, { entry: `${D}:apps/worker/src/main.ts`, reason: "product" }] });
    expect(back.unassigned.find((y) => y.file === `${D}:apps/worker/src/main.ts`)).toMatchObject({ relisted: true });
    expect(back.architecture.map((y) => y.file)).not.toContain(`${D}:apps/worker/src/main.ts`);
    expect(back.notProduct).toEqual([{ entry: `${D}:apps`, reason: "script", files: 2 }]);
  });

  it("architecture is recognized in every language, and what only looks like it is not", () => {
    const of = (path: string, symbols: string[] = [], others: string[] = [], layer: "no_layer" | "domain" = "no_layer") => architectureOf(path, { symbols: symbols.map((name) => ({ name })), layer, exists: (y) => others.includes(y) });
    const config = ["postcss.config.js", "vite.lib.config.ts", "webpack.config.prod.js", "webpack.common.js", "jest.config.e2e.js", ".eslintrc.cjs", ".storybook/main.ts", "karma.conf.js", "gulpfile.js", "jest.setup.ts", "vite-env.d.ts", "tsconfig.build.json", "app.config.ts",
      "build.gradle.kts", "app/build.gradle.kts", "src/main/java/com/x/package-info.java", "module-info.java", "magefile.go", "build.rs", "setup.py", "conftest.py", "noxfile.py", "gunicorn.conf.py", "docs/conf.py", "src/Api/Properties/AssemblyInfo.cs", "Rakefile", "config/initializers/cors.rb", "config/app.php", "mix.exs", "Package.swift", "pkg/__init__.py", "tools.go"];
    for (const p of config) expect([p, of(p)?.role]).toEqual([p, "config"]);
    for (const p of ["src/main.tsx", "apps/api/src/main.ts", "src/index.ts", "cmd/api/main.go", "src/main.rs", "manage.py", "backend/shop/wsgi.py", "src/Api/Program.cs", "config.ru", "public/index.php", "lib/main.dart"]) expect([p, of(p)?.role]).toEqual([p, "start"]);
    expect(of("src/main/java/com/x/DemoApplication.java", ["DemoApplication", "main"])).toEqual({ role: "start", by: "App" });
    expect(of("shop/settings.py", ["DEBUG"], ["shop/wsgi.py"])).toEqual({ role: "config", by: "Django" });
    // An application for a loan, a study program, the user's settings, the product's tools, a page, Remix's server code, a catalog.
    for (const p of ["src/main/java/com/x/LoanApplication.java", "users/settings.py", "payment.config.ts", "pages/index.tsx", "app/index.tsx", "src/features/orders/app.ts", "app/.server/db.ts", "src/app/app.config.ts", "data/catalog.json", "src/users/setup.ts", "src/build.rs"]) expect([p, of(p, ["f"])]).toEqual([p, null]);
    expect(of("internal/tools.go", ["Hammer"])).toBeNull();
    expect(of("src/Domain/Program.cs", ["Program"], [], "domain")).toBeNull();
    expect(of("pkg/__init__.py", ["load"])).toBeNull();
  });

  it("what is marked \"Not product\" stops being listed, is counted apart and a mark without files is still seen", () => {
    const notProduct = [{ entry: `${A}:src/sueltos`, reason: "script" as const }, { entry: `${A}:src/neighbors/a.ts`, reason: "config" as const }, { entry: `${A}:src/payments/charge.ts`, reason: "other" as const }];
    const r = filesFidelity(c, { notProduct: notProduct });
    expect(r.unassigned.map((x) => x.file.slice(A.length + 1))).toEqual(["src/payments/extra/nota.ts", "src/shared/fecha.ts", "src/shared/money.ts", "src/shared/uses-payments.ts"]);
    // A file with an owner is not covered: charge.ts's mark counts nothing (the tests were already out).
    expect(r.notProduct).toEqual([
      { entry: `${A}:src/neighbors/a.ts`, reason: "config", files: 1 },
      { entry: `${A}:src/payments/charge.ts`, reason: "other", files: 0 },
      { entry: `${A}:src/sueltos`, reason: "script", files: 1 },
    ]);
    // The context loaded from disk brings the marks (`loadContext`); the query counts them and says so.
    const withMarks = { ...c, notProduct: notProduct };
    const q = unassigned(withMarks, { budget_tokens: null }) as unknown as { total: number; noHint: number; ignored: number; notProduct: unknown[]; notices: string[] };
    expect([q.total, q.noHint, q.ignored]).toEqual([4, 0, 2]);
    expect(q.notProduct).toHaveLength(3);
    expect(q.notices.join(" ")).toContain("2 files are not listed because 3 entries of the brain's not-product.yaml mark them as not product code");
    expect((fidelity(withMarks) as unknown as { notices: string[] }).notices.join(" ")).toContain("4 files belong to no feature or library");
    // Without marks: ignored 0 and without the list.
    const without = unassigned(c, { budget_tokens: null }) as unknown as { ignored: number; notProduct?: unknown };
    expect(without.ignored).toBe(0);
    expect(without.notProduct).toBeUndefined();
  });
});

describe("--signal accepts the names it had before the English rename", () => {
  it("envoltura, efectos and errores are aliases of wrapper, effects and errors", () => {
    for (const [old, now] of [["envoltura", "wrapper"], ["efectos", "effects"], ["errores", "errors"], ["llamadas", "calls"], ["lectura", "readIssues"]] as const) {
      expect(fidelity(ctx, { signal: old })).toEqual(fidelity(ctx, { signal: now }));
    }
    expect(() => fidelity(ctx, { signal: "nonsense" })).toThrow(QueryError);
  });
});
