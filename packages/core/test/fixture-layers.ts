import { createContext, createCodeIndex, createWalker, INDEX_VERSION, type Context, type FileStructure, type Card, type Graph, type GraphNode } from "../src/index.js";

/**
 * A small, generic back for phase 2 (layers and depth): a controller that calls a service and an
 * audit repository; the service calls a loose function (without a layer) that also saves to the audit, and
 * its own repository. So the audit repository is reached at 1 call from the controller and at 3 through the service.
 * `firstService` only changes the order in which the controller's two calls are written.
 */
export function ordersBackend(firstService = true): { ctx: Context; graph: Graph; structure: Map<string, FileStructure> } {
  const node = (id: string, type: GraphNode["type"], attributes: Record<string, unknown> = {}): GraphNode => ({ updated: null, aliases: [], attributes: attributes, status: "active", id, name: id, origin: "parser", page: null, summary: null, technology: [], type: type, verified: null });
  const EP = "svc-a:POST:/orders";
  const graph: Graph = {
    version: 1,
    nodes: [
      node("feat-pedidos", "feat"),
      node("svc-a", "svc"),
      node(EP, "endpoint", { evidence: "repo-a:src/orders.controller.ts#L1" }),
      node("table-pedidos", "table"),
      node("table-auditoria", "table"),
    ],
    edges: [
      { from: EP, verb: "implements", to: "feat-pedidos", evidence: "repo-a:src/orders.controller.ts#L1", confidence: 1, origin: "parser", status: "active", endpoint: null, data: null },
      { from: "svc-a", verb: "contains", to: EP, evidence: null, confidence: 1, origin: "parser", status: "active", endpoint: null, data: null },
    ] as unknown as Graph["edges"],
  };
  const calls = [
    { from: "PedidosController.crear", file: "src/orders.service.ts", symbol: "PedidosService.crear" },
    { from: "PedidosController.crear", file: "src/auditoria.repository.ts", symbol: "AuditoriaRepo.guardar" },
  ];
  if (!firstService) calls.reverse();
  const files = [
    { path: "src/orders.controller.ts", symbols: [{ name: "PedidosController", type: "class", line: 1, end: 10 }, { name: "PedidosController.crear", type: "method", line: 1, end: 10 }], imports: [], invokes: calls.map((l, i) => ({ ...l, line: 2 + i })) },
    { path: "src/orders.service.ts", symbols: [{ name: "PedidosService", type: "class", line: 1, end: 10 }, { name: "PedidosService.crear", type: "method", line: 1, end: 10 }], imports: [], invokes: [{ from: "PedidosService.crear", file: "src/util/armar.ts", symbol: "buildRequest", line: 2 }, { from: "PedidosService.crear", file: "src/pedidos.repository.ts", symbol: "PedidosRepo.insertar", line: 3 }] },
    { path: "src/util/armar.ts", symbols: [{ name: "buildRequest", type: "function", line: 1, end: 5 }], imports: [], invokes: [{ from: "buildRequest", file: "src/auditoria.repository.ts", symbol: "AuditoriaRepo.guardar", line: 2 }] },
    { path: "src/pedidos.repository.ts", symbols: [{ name: "PedidosRepo", type: "class", line: 1, end: 5 }, { name: "PedidosRepo.insertar", type: "method", line: 1, end: 5 }], imports: [], invokes: [] },
    { path: "src/auditoria.repository.ts", symbols: [{ name: "AuditoriaRepo", type: "class", line: 1, end: 5 }, { name: "AuditoriaRepo.guardar", type: "method", line: 1, end: 5 }], imports: [], invokes: [] },
  ];
  const accesses = [
    { data: null, from: "svc-a", endpoint: null, evidence: "repo-a:src/pedidos.repository.ts#L2", to: "table-pedidos", origin: "parser", verb: "writes_to" },
    { data: null, from: "svc-a", endpoint: null, evidence: "repo-a:src/auditoria.repository.ts#L2", to: "table-auditoria", origin: "parser", verb: "writes_to" },
  ];
  const structure = new Map(files.map((a) => [`repo-a:${a.path}`, { symbols: a.symbols, imports: a.imports, invokes: a.invokes }])) as unknown as Map<string, FileStructure>;
  const rec = createWalker(graph, structure, accesses as never);
  const card = { id: "feat-pedidos", code: ["repo-a:src"], body: "", files: 5, implement: [], exposes: [EP], uses: [], data: [], usesFeatures: [], usedBy: [], walks: [rec.fromEndpoint(EP)], domain: [], screens: [], tests: [], specs: [] } as unknown as Card;
  const index = createCodeIndex(graph, [card], [JSON.stringify({ repo: "repo-a", version: INDEX_VERSION, files: files })], [JSON.stringify({ accesses: accesses })]);
  return { ctx: createContext(graph, [], new Map(), index), graph, structure: structure };
}
