import { describe, expect, it } from "vitest";
import { layerOf, withDepth, createWalker, fidelity, impactOf, layerOrigin, whoCalls, walk, registerLayerSource, traceabilityOf, type Step } from "../src/index.js";
import { ordersBackend } from "./fixture-layers.js";

const EP = "svc-a:POST:/orders";
const short = (k: string) => k.slice(k.lastIndexOf("#") + 1);

describe("layer and depth, two different axes (phase 2, dec. 280-283)", () => {
  it("depth does not depend on the order in which the calls are written; the tree indentation does (dec. 281)", () => {
    const byOrder = [true, false].map((firstService) => {
      const { graph, structure: structure, ctx } = ordersBackend(firstService);
      const accesses = [...ctx.code!.touchTable.entries()].flatMap(([t, qs]) => qs.map((q) => ({ data: null, from: "svc-a", endpoint: null, evidence: q.evidence, to: t, origin: "parser", verb: q.verb })));
      return createWalker(graph, structure, accesses as never).fromEndpoint(EP).steps;
    });
    const expanded = (ps: Step[], s: string) => ps.find((p) => p.symbol === s && !p.repeats)!;
    // The audit repository: the controller calls it directly and, further down, so does the function that builds the order.
    expect(byOrder.map((ps) => expanded(ps, "AuditoriaRepo.guardar").level)).toEqual([3, 1]);
    expect(byOrder.map((ps) => expanded(ps, "AuditoriaRepo.guardar").depth)).toEqual([2, 2]);
    // All the appearances of the same method carry the same number.
    for (const ps of byOrder) expect(new Set(ps.filter((p) => p.symbol === "AuditoriaRepo.guardar").map((p) => p.depth))).toEqual(new Set([2]));
    // And both orders give the same depths.
    const map = (ps: Step[]) => Object.fromEntries(ps.map((p) => [p.symbol, p.depth]));
    expect(map(byOrder[0]!)).toEqual(map(byOrder[1]!));
    expect(map(byOrder[0]!)).toEqual({ "PedidosController.crear": 1, "PedidosService.crear": 2, buildRequest: 3, "PedidosRepo.insertar": 3, "AuditoriaRepo.guardar": 2 });
  });

  it("withDepth: breadth-wise over the tree, with a base; a repeated method takes the lowest", () => {
    const p = (symbol: string, level: number): Step => ({ symbol: symbol, evidence: `r:${symbol}.ts#L1`, layer: "logic", level: level, from: null, touches: [] });
    const ps = withDepth([p("H", 0), p("A", 1), p("B", 2), p("R", 3), p("R", 1)], 0);
    expect(ps.map((x) => `${x.symbol}${x.depth}`)).toEqual(["H0", "A1", "B2", "R1", "R1"]);
    // A cycle is not walked twice.
    const cycle = withDepth([p("A", 0), p("B", 1), p("A", 2)], 5);
    expect(cycle.map((x) => x.depth)).toEqual([5, 6, 5]);
  });

  it("walk, traceability and impact give the same depth for the same piece from the same start", () => {
    const { ctx } = ordersBackend(true);
    const rec = walk(ctx, { from: EP }) as unknown as { steps: Array<{ symbol: string; depth: number; layer: string }> };
    const fromWalk = Object.fromEntries(rec.steps.map((p) => [p.symbol, p.depth]));
    const t = traceabilityOf(ctx, { node: EP });
    const fromTrace = Object.fromEntries(t.chain.filter((c) => "method" in c).map((c) => [(c as { method: string }).method, c.depth]));
    expect(fromTrace).toEqual(fromWalk);
    // Tables, one hop more than the method that touches them.
    expect(t.chain.find((c) => c.id === "table-auditoria")!.depth).toBe(3);
    // Each step and each piece of code carries its layer; the loose function is left without a layer.
    expect(Object.fromEntries(rec.steps.map((p) => [p.symbol, p.layer]))).toMatchObject({ "PedidosController.crear": "entry", "PedidosService.crear": "logic", buildRequest: "no_layer", "AuditoriaRepo.guardar": "data" });
    expect(t.summary.byLayer).toEqual({ entry: 1, logic: 1, data: 2, no_layer: 1 });
    expect(t.summary.byPiece).toMatchObject({ "service/method": 6, table: 2 });
  });

  it("who_calls: each caller once, at its minimum depth, with its layer and the count by layer", () => {
    const { ctx } = ordersBackend(true);
    const r = whoCalls(ctx, { symbol: "AuditoriaRepo.guardar" });
    expect(r.calls.map((l) => `${l.depth} ${short(l.who.split(" @ ")[0]!)} ${l.layer}`)).toEqual(["1 PedidosController.crear entry", "1 buildRequest no_layer", "2 PedidosService.crear logic", "3 PedidosController.crear entry"]);
    // Calls are one at a time (the controller calls the repo and the service); callers are counted once.
    expect(r.summary).toEqual({ callers: 3, byLayer: { entry: 1, logic: 1, no_layer: 1 }, byDepth: { "1": 2, "2": 1 } });
  });

  it("impact of a symbol: what calls or names it and, through the endpoints and features, the graph, with depth", () => {
    const { ctx } = ordersBackend(true);
    const r = impactOf(ctx, { piece: "AuditoriaRepo.guardar" }) as unknown as { affected: Array<{ depth: number; piece: string; type: string; layer?: string; because: string }>; endpoints: string[]; features: string[]; summary: { byLayer: Record<string, number> } };
    const line = (a: (typeof r.affected)[number]) => `${a.depth} ${a.piece.split(" @ ")[0]} ${a.layer ?? "-"}`;
    expect(r.affected.map(line)).toEqual([
      "1 feat-pedidos -",
      "1 PedidosController.crear entry",
      "1 buildRequest no_layer",
      "2 PedidosService.crear logic",
      `2 ${EP} -`,
    ]);
    expect(r.endpoints).toEqual([EP]);
    expect(r.features).toEqual(["feat-pedidos"]);
    expect(r.affected.find((a) => a.piece === EP)!.because).toBe("is served by PedidosController.crear, which calls AuditoriaRepo.guardar");
  });

  it("layers can be declared per project: a registered source overrides the convention, and can be removed (dec. 280)", () => {
    expect(layerOf("repo-a:src/util/armar.ts", "buildRequest")).toBe("no_layer");
    expect(layerOrigin("repo-a:src/util/armar.ts")).toBe("convencion");
    const remove = registerLayerSource({ name: "profile", layer: (p) => (p.repo === "repo-a" && p.path.startsWith("src/util/") ? "domain" : undefined) });
    try {
      expect(layerOf("repo-a:src/util/armar.ts", "buildRequest")).toBe("domain");
      expect(layerOrigin("repo-a:src/util/armar.ts")).toBe("profile");
      // What the source does not say still comes from the convention.
      expect(layerOf("repo-a:src/orders.service.ts")).toBe("logic");
      // The source reaches the answers without touching the engine.
      const { ctx } = ordersBackend(true);
      expect(whoCalls(ctx, { symbol: "AuditoriaRepo.guardar" }).summary.byLayer).toEqual({ entry: 1, logic: 1, domain: 1 });
    } finally {
      remove();
    }
    expect(layerOf("repo-a:src/util/armar.ts")).toBe("no_layer");
    // A source that says null leaves the piece without a layer (it does not fall back to the convention).
    const unregisterProfile = registerLayerSource({ name: "profile", layer: () => null });
    try {
      expect(layerOf("repo-a:src/orders.service.ts")).toBe("no_layer");
    } finally {
      unregisterProfile();
    }
  });

  it("fidelity counts files without a layer and says so", () => {
    const { ctx } = ordersBackend(true);
    const f = fidelity(ctx) as unknown as { files: { noLayer: number }; notices: string[]; byLayer: Array<{ id: string }> };
    expect(f.files.noLayer).toBe(1);
    expect(f.byLayer.map((c) => c.id)).toContain("no_layer");
    expect(f.notices.some((a) => a.startsWith("1 files have no architecture layer"))).toBe(true);
  });
});
