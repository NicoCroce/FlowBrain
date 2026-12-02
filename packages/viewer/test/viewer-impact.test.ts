import { describe, expect, it } from "vitest";
import { codeImpactEntry, CODE_IMPACT_JS, impactOf, viewerSymbols, ASCEND_JS } from "@flowbrain/core";
import { VIEWER_IMPACT_JS } from "../src/viewer-impact.js";
import { ordersBackend } from "../../core/test/fixture-layers.js";

type Level = Array<{ id: string; via: string; verb: string; depth: number }>;
const viewer = new Function(`${ASCEND_JS}\n${CODE_IMPACT_JS}\n${VIEWER_IMPACT_JS}; return { viewerIndex: viewerIndex, viewerImpact: viewerImpact };`)() as {
  viewerIndex(cod: unknown): unknown;
  viewerImpact(id: string, x: unknown, g: unknown): Level[];
};

describe("Viewer impact = MCP impact (dec. 283)", () => {
  it("the same symbol gives the same pieces, at the same depth and along the same path", () => {
    const { ctx } = ordersBackend(true);
    const ix = ctx.code!;
    // The viewer, with its data (what the page embeds): the short index, the nodes, the cards and the dependencies.
    const nodes = ctx.graph.nodes.map((n) => ({ id: n.id, t: n.type, n: n.name, ...(Object.keys(n.attributes).length ? { at: n.attributes } : {}) }));
    const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
    const X = viewer.viewerIndex(viewerSymbols(ctx));
    const id = "repo-a:src/auditoria.repository.ts#AuditoriaRepo.guardar";
    const ofViewer = viewer.viewerImpact(id, X, { nodes, cards: [...ix.cards.values()], deps: ix.dependencies, byId: byId }).flat();
    // The MCP.
    const mcp = (impactOf(ctx, { piece: "AuditoriaRepo.guardar" }) as unknown as { affected: Array<{ depth: number; piece: string }> }).affected;
    const fromMcp = mcp.map((a) => `${a.depth} ${a.piece.includes(" @ ") ? `${a.piece.split(" @ ")[1]!.replace(/#L\d+$/, "")}#${a.piece.split(" @ ")[0]}` : a.piece}`);
    expect(ofViewer.map((x) => `${x.depth} ${x.id}`)).toEqual(fromMcp);
    expect(ofViewer.length).toBeGreaterThan(3);
    // The path (through whom each was reached) also matches: the core's entry and the viewer's give the same.
    const { codeImpact: impactOfCode } = new Function(`${ASCEND_JS}\n${CODE_IMPACT_JS}; return { codeImpact: codeImpact };`)() as { codeImpact: (o: string[], e: unknown) => Level[] };
    const ofCore = impactOfCode([id], codeImpactEntry(ctx, ix)).flat();
    expect(ofViewer.map((x) => [x.id, x.via, x.verb, x.depth])).toEqual(ofCore.map((x) => [x.id, x.via, x.verb, x.depth]));
  });

  it("a feature that owns by folder is also a bridge (before, the viewer only saw the one named by the exact file)", () => {
    const { ctx } = ordersBackend(true);
    const nodes = ctx.graph.nodes.map((n) => ({ id: n.id, t: n.type }));
    const X = viewer.viewerIndex(viewerSymbols(ctx));
    const r = viewer.viewerImpact("repo-a:src/pedidos.repository.ts#PedidosRepo.insertar", X, { nodes, cards: [...ctx.code!.cards.values()], deps: ctx.code!.dependencies, byId: Object.fromEntries(nodes.map((n) => [n.id, n])) }).flat();
    expect(r.find((x) => x.id === "feat-pedidos")).toMatchObject({ verb: "has_code", depth: 1 });
  });

  it("with several brains (ids with \"brain/\"), the owning feature and the endpoint are found all the same", () => {
    const { ctx } = ordersBackend(true);
    const cod = viewerSymbols(ctx)!;
    // As the multi-brain viewer builds it: files, nodes and cards with the prefix; the card's code, without it.
    const withPre = { ...cod, files: cod.files.map(([a, ss]) => [`api/${a}`, ss] as typeof cod.files[number]), handler: cod.handler.map(([i, ep]) => [i, `api/${ep}`] as [number, string]) };
    const nodes = ctx.graph.nodes.map((n) => ({ id: `api/${n.id}`, t: n.type }));
    const cards = [...ctx.code!.cards.values()].map((f) => ({ ...f, id: `api/${f.id}` }));
    const deps = ctx.code!.dependencies.map((d) => [`api/${d[0]}`, `api/${d[1]}`, d[2], d[3]]);
    const r = viewer.viewerImpact("api/repo-a:src/auditoria.repository.ts#AuditoriaRepo.guardar", viewer.viewerIndex(withPre), { nodes, cards: cards, deps, byId: Object.fromEntries(nodes.map((n) => [n.id, n])) }).flat();
    expect(r.map((x) => `${x.depth} ${x.id}`)).toEqual([
      "1 api/feat-pedidos",
      "1 api/repo-a:src/orders.controller.ts#PedidosController.crear",
      "1 api/repo-a:src/util/armar.ts#buildRequest",
      "2 api/repo-a:src/orders.service.ts#PedidosService.crear",
      "2 api/svc-a:POST:/orders",
    ]);
  });
});
