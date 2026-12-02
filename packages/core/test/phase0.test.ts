import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { fineEdges } from "../src/fine.js";
import {
  BUDGET_MCP,
  compile,
  QueryError,
  outputsContext,
  createWalker,
  readInputs,
  paginate,
  stringifyCompact,
  traceabilityOf,
  type Context,
  type Contract,
  type FileStructure,
  type Graph,
  type GraphNode,
} from "../src/index.js";

const FIXTURE = resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/checkout");
const tokensOf = (v: unknown) => Math.ceil(stringifyCompact(v).length / 4);

describe("paged responses (dec. 262)", () => {
  const large = () => ({
    origin: "x",
    summary: { pieces: 3000 },
    chain: Array.from({ length: 3000 }, (_, i) => ({ id: `m:repo:a${i}.ts#Clase.metodo${i}`, ev: `repo:a${i}.ts#L${i + 1}`, layer: "service/method" })),
    edges: Array.from({ length: 1200 }, (_, i) => ({ from: `a${i}`, to: `b${i}`, verb: "calls" })),
    gaps: [{ at: "a", text: "unresolved:x", ev: null }],
  });

  it("a response that fits goes as is, without a header", () => {
    const r = { to: [1, 2, 3], b: "x" };
    expect(paginate(r, undefined)).toBe(r);
    expect(paginate(r, 10)).toBe(r);
  });

  it("a big one is split: each page fits in the budget and between all of them everything is there, without repeating", () => {
    const r = large();
    expect(tokensOf(r)).toBeGreaterThan(BUDGET_MCP);
    const p1 = paginate(r, undefined) as ReturnType<typeof large> & { _pagination: { pages: number; byPage: number; lists: Record<string, { total: number; onThisPage: string | null }>; next: string | null } };
    expect(tokensOf(p1)).toBeLessThanOrEqual(BUDGET_MCP);
    const { pages: pages } = p1._pagination;
    expect(pages).toBeGreaterThan(1);
    expect(p1._pagination.lists["chain"]!.total).toBe(3000);
    expect(p1._pagination.lists["edges"]!.total).toBe(1200);
    expect(p1._pagination.next).toMatch(/page: 2/);
    // The loose part (summary) goes in all of them; the lists are split.
    const chain: unknown[] = [], edges: unknown[] = [];
    for (let i = 1; i <= pages; i++) {
      const p = paginate(r, undefined, i) as typeof p1;
      expect(tokensOf(p)).toBeLessThanOrEqual(BUDGET_MCP);
      expect(p.summary).toEqual({ pieces: 3000 });
      chain.push(...p.chain);
      edges.push(...p.edges);
    }
    expect(chain).toEqual(r.chain);
    expect(edges).toEqual(r.edges);
    // The header goes up front when serializing (keys are sorted and `_` comes before letters).
    expect(stringifyCompact(p1).startsWith('{"_pagination"')).toBe(true);
  });

  it("budget_tokens chooses the page size; null returns everything together; a page that does not exist is a clear error", () => {
    const r = large();
    const small = paginate(r, 2000) as { _pagination: { pages: number } };
    const middle = paginate(r, 8000) as { _pagination: { pages: number } };
    expect(small._pagination.pages).toBeGreaterThan(middle._pagination.pages);
    expect(paginate(r, null)).toBe(r);
    expect(() => paginate(r, 2000, 10_000)).toThrow(QueryError);
    expect(() => paginate({ to: 1 }, undefined, 2)).toThrow(QueryError);
  });

  it("if a single element does not fit, the page brings it whole and says so", () => {
    const r = { items: [{ text: "x".repeat(4000) }, { text: "y".repeat(4000) }] };
    const p = paginate(r, 100) as { items: unknown[]; _pagination: { exceeds?: string; pages: number } };
    expect(p.items).toHaveLength(1);
    expect(p._pagination.pages).toBe(2);
    expect(p._pagination.exceeds).toMatch(/does not fit/);
  });
});

describe("the error path is walked and its tables count (dec. 265)", () => {
  // `Service.create` tries to insert and, if it fails on a duplicate, looks up the existing one: the "find or create".
  const structure = (): Map<string, FileStructure> =>
    new Map([
      [
        "repo-a:src/service.ts",
        {
          symbols: [{ name: "Servicio.crear", type: "method", line: 1, end: 10 }],
          imports: [],
          invokes: [
            { from: "Servicio.crear", file: "src/repository.ts", symbol: "Repositorio.insertar", line: 3 },
            { from: "Servicio.crear", file: "src/repository.ts", symbol: "Repositorio.buscarExistente", line: 6, onFailure: true },
          ],
        },
      ],
      [
        "repo-a:src/repository.ts",
        {
          symbols: [
            { name: "Repositorio.insertar", type: "method", line: 1, end: 3 },
            { name: "Repositorio.buscarExistente", type: "method", line: 4, end: 6 },
          ],
          imports: [],
          invokes: [],
        },
      ],
    ]) as unknown as Map<string, FileStructure>;
  const accesses = [
    { data: null, from: "svc-a", endpoint: null, evidence: "repo-a:src/repository.ts#L2", to: "table-payments", origin: "parser", verb: "writes_to" },
    { data: null, from: "svc-a", endpoint: null, evidence: "repo-a:src/repository.ts#L5", to: "table-pagos-previos", origin: "parser", verb: "reads_from" },
  ];

  it("the walk follows what is called in the catch, marked onlyOnFailure, with what it touches", () => {
    const graph = { nodes: [], edges: [] } as unknown as Graph;
    const { steps: steps } = createWalker(graph, structure(), accesses).fromSymbol("repo-a:src/service.ts", "Servicio.crear");
    expect(steps.map((p) => [p.level, p.symbol, p.touches.map((t) => `${t.verb} ${t.to}`).join(","), p.onlyOnFailure ?? false])).toEqual([
      [0, "Servicio.crear", "", false],
      [1, "Repositorio.insertar", "writes_to table-payments", false],
      [1, "Repositorio.buscarExistente", "reads_from table-pagos-previos", true],
    ]);
    // The step above still annotates it (the viewer shows it as a badge).
    expect(steps[0]!.onFailure?.map((f) => f.symbol)).toEqual(["Repositorio.buscarExistente"]);
  });

  it("when compiling, the endpoint ends up related to the error path's table (impact sees it)", () => {
    const node = (id: string, type: GraphNode["type"], attributes: Record<string, unknown> = {}): GraphNode => ({ updated: null, aliases: [], attributes: attributes, status: "active", id, name: id, origin: "parser", page: null, summary: null, technology: [], type: type, verified: null });
    const graph: Graph = {
      version: 1,
      nodes: [node("svc-a", "svc"), node("svc-a:POST:/pagos", "endpoint", { evidence: "repo-a:src/service.ts#L1" }), node("table-payments", "table"), node("table-pagos-previos", "table")],
      edges: [],
    };
    const fine = fineEdges(graph, [], accesses as never, structure(), []);
    const deEndpoint = fine.filter((e) => e.from === "svc-a:POST:/pagos").map((e) => `${e.verb} ${e.to}`).sort();
    expect(deEndpoint).toEqual(["reads_from table-pagos-previos", "writes_to table-payments"]);
  });

  it("when compiling, a long and deep walk does not lose relations with tables (without the cap of 200 steps and 12 levels, dec. 264)", () => {
    // A chain of 40 levels with 300 methods on the side; the table is at the end.
    const symbols = [], invokes = [];
    for (let i = 0; i < 40; i++) {
      symbols.push({ name: `C.n${i}`, type: "method", line: i * 10 + 1, end: i * 10 + 9 });
      if (i < 39) invokes.push({ from: `C.n${i}`, file: "src/c.ts", symbol: `C.n${i + 1}`, line: i * 10 + 2 });
    }
    for (let j = 0; j < 300; j++) {
      symbols.push({ name: `C.lado${j}`, type: "method", line: 1000 + j * 10, end: 1000 + j * 10 + 5 });
      invokes.push({ from: "C.n0", file: "src/c.ts", symbol: `C.lado${j}`, line: 3 });
    }
    const fileStructures = new Map([["repo-a:src/c.ts", { symbols: symbols, imports: [], invokes: invokes }]]) as unknown as Map<string, FileStructure>;
    const access = [{ data: null, from: "svc-a", endpoint: null, evidence: "repo-a:src/c.ts#L392", to: "table-final", origin: "parser", verb: "writes_to" }];
    const node = (id: string, type: GraphNode["type"], attributes: Record<string, unknown> = {}): GraphNode => ({ updated: null, aliases: [], attributes: attributes, status: "active", id, name: id, origin: "parser", page: null, summary: null, technology: [], type: type, verified: null });
    const graph: Graph = { version: 1, nodes: [node("svc-a", "svc"), node("svc-a:GET:/x", "endpoint", { evidence: "repo-a:src/c.ts#L1" }), node("table-final", "table")], edges: [] };
    const fine = fineEdges(graph, [], access as never, fileStructures, []);
    expect(fine.some((e) => e.from === "svc-a:GET:/x" && e.to === "table-final" && e.verb === "writes_to")).toBe(true);
  });
});

describe("traceability over MCP with the index's gaps (dec. 263)", () => {
  let ctx: Context;
  beforeAll(async () => {
    const base = await readInputs(FIXTURE);
    const extraction = JSON.stringify({
      edges: [{ data: "Payment", from: "svc-bff", endpoint: null, evidence: "repo-shop:apps/bff/src/routes/checkout.ts#L16", to: "table-payments", origin: "parser", verb: "writes_to" }],
      pending: [{ candidates: [], from: "svc-bff", evidence: "repo-shop:apps/bff/src/routes/checkout.ts#L15", reason: "dynamic base and no known endpoint matches POST /external", goal: null, reference: "POST ${base}/external", verb: "calls" }],
      repo: "repo-shop",
      services: [],
    });
    // A call the index could not resolve inside the method that serves the endpoint.
    const files = base.files.map((a) => {
      const j = JSON.parse(a.content) as { files: Array<{ path: string; unresolved?: unknown[] }> };
      const path = j.files.find((x) => x.path === "apps/bff/src/routes/checkout.ts");
      if (!path) return a;
      path.unresolved = [{ from: "postCheckout", line: 17, call: "this.repo.saveAlgo()", reason: "untyped receiver" }];
      return { ...a, content: JSON.stringify(j) };
    });
    // The feature with its code: so the endpoint has a walk (the steps of the method that serves it).
    const pages = base.pages.map((p) => (p.path === "product/feat-checkout.md" ? { ...p, content: p.content.replace("verified: 2026-11-15\n", "verified: 2026-11-15\ncode:\n  - repo-shop:apps/bff/src\n") } : p));
    const entries = { ...base, pages: pages, files: files, extractions: [{ path: "_build/extraction/repo-shop.json", content: extraction }] };
    const contracts = base.contracts.map((c) => JSON.parse(c.content) as Contract);
    ctx = outputsContext(compile(entries), contracts, { files: files.map((a) => a.content), extractions: [extraction] });
  });

  it("an endpoint's chain says where it could not continue: the unresolved call and the HTTP without endpoint", () => {
    const t = traceabilityOf(ctx, { node: "svc-bff:POST:/checkout" });
    const texts = t.gaps.map((h) => h.text);
    expect(texts).toContain("unresolved:this.repo.saveAlgo() (untyped receiver)");
    expect(texts.some((x) => x.startsWith("unresolved:POST ${base}/external"))).toBe(true);
    expect(t.summary.gapsByType?.["unresolved"]).toBeGreaterThanOrEqual(2);
    expect(t.summary.pieces).toBe(t.chain.length);
  });

  it("with several brains, a call that another brain serves is an other_brain gap with the endpoint", () => {
    const t = traceabilityOf(ctx, { node: "svc-bff:POST:/checkout" }, { outgoing: new Map([["repo-shop:apps/bff/src/routes/checkout.ts#L15", { brain: "payments", endpoint: "svc-payments:POST:/external" }]]) });
    expect(t.gaps.map((h) => h.text)).toContain("other_brain:payments/svc-payments:POST:/external (POST ${base}/external; query it with brain: payments)");
  });
});
