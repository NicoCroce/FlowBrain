import { crearContexto, crearIndiceCodigo, crearRecorredor, VERSION_INDICE, type Contexto, type EstructuraArchivo, type Ficha, type Graph, type GraphNode } from "../src/index.js";

/**
 * Un back chico, genérico, para la fase 2 (capas y profundidad): un controlador que llama a un servicio y a un
 * repositorio de auditoría; el servicio llama a una función suelta (sin capa) que también guarda en auditoría, y a
 * su repositorio. Así el repositorio de auditoría se alcanza a 1 llamada del controlador y a 3 por el servicio.
 * `servicioPrimero` cambia solo el orden en que están escritas las dos llamadas del controlador.
 */
export function backDePedidos(servicioPrimero = true): { ctx: Contexto; graph: Graph; estructura: Map<string, EstructuraArchivo> } {
  const nodo = (id: string, tipo: GraphNode["tipo"], atributos: Record<string, unknown> = {}): GraphNode => ({ actualizado: null, aliases: [], atributos, estado: "vigente", id, nombre: id, origen: "parser", pagina: null, resumen: null, tecnologia: [], tipo, verificado: null });
  const EP = "svc-a:POST:/pedidos";
  const graph: Graph = {
    version: 1,
    nodes: [
      nodo("feat-pedidos", "feat"),
      nodo("svc-a", "svc"),
      nodo(EP, "endpoint", { evidencia: "repo-a:src/pedidos.controller.ts#L1" }),
      nodo("tabla-pedidos", "tabla"),
      nodo("tabla-auditoria", "tabla"),
    ],
    edges: [
      { desde: EP, verbo: "implementa", hasta: "feat-pedidos", evidencia: "repo-a:src/pedidos.controller.ts#L1", confianza: 1, origen: "parser", estado: "vigente", endpoint: null, dato: null },
      { desde: "svc-a", verbo: "contiene", hasta: EP, evidencia: null, confianza: 1, origen: "parser", estado: "vigente", endpoint: null, dato: null },
    ] as unknown as Graph["edges"],
  };
  const llamadas = [
    { desde: "PedidosController.crear", archivo: "src/pedidos.service.ts", simbolo: "PedidosService.crear" },
    { desde: "PedidosController.crear", archivo: "src/auditoria.repository.ts", simbolo: "AuditoriaRepo.guardar" },
  ];
  if (!servicioPrimero) llamadas.reverse();
  const archivos = [
    { ruta: "src/pedidos.controller.ts", simbolos: [{ nombre: "PedidosController", tipo: "clase", linea: 1, fin: 10 }, { nombre: "PedidosController.crear", tipo: "metodo", linea: 1, fin: 10 }], importa: [], invoca: llamadas.map((l, i) => ({ ...l, linea: 2 + i })) },
    { ruta: "src/pedidos.service.ts", simbolos: [{ nombre: "PedidosService", tipo: "clase", linea: 1, fin: 10 }, { nombre: "PedidosService.crear", tipo: "metodo", linea: 1, fin: 10 }], importa: [], invoca: [{ desde: "PedidosService.crear", archivo: "src/util/armar.ts", simbolo: "armarPedido", linea: 2 }, { desde: "PedidosService.crear", archivo: "src/pedidos.repository.ts", simbolo: "PedidosRepo.insertar", linea: 3 }] },
    { ruta: "src/util/armar.ts", simbolos: [{ nombre: "armarPedido", tipo: "funcion", linea: 1, fin: 5 }], importa: [], invoca: [{ desde: "armarPedido", archivo: "src/auditoria.repository.ts", simbolo: "AuditoriaRepo.guardar", linea: 2 }] },
    { ruta: "src/pedidos.repository.ts", simbolos: [{ nombre: "PedidosRepo", tipo: "clase", linea: 1, fin: 5 }, { nombre: "PedidosRepo.insertar", tipo: "metodo", linea: 1, fin: 5 }], importa: [], invoca: [] },
    { ruta: "src/auditoria.repository.ts", simbolos: [{ nombre: "AuditoriaRepo", tipo: "clase", linea: 1, fin: 5 }, { nombre: "AuditoriaRepo.guardar", tipo: "metodo", linea: 1, fin: 5 }], importa: [], invoca: [] },
  ];
  const accesos = [
    { dato: null, desde: "svc-a", endpoint: null, evidencia: "repo-a:src/pedidos.repository.ts#L2", hasta: "tabla-pedidos", origen: "parser", verbo: "escribe_en" },
    { dato: null, desde: "svc-a", endpoint: null, evidencia: "repo-a:src/auditoria.repository.ts#L2", hasta: "tabla-auditoria", origen: "parser", verbo: "escribe_en" },
  ];
  const estructura = new Map(archivos.map((a) => [`repo-a:${a.ruta}`, { simbolos: a.simbolos, importa: a.importa, invoca: a.invoca }])) as unknown as Map<string, EstructuraArchivo>;
  const rec = crearRecorredor(graph, estructura, accesos as never);
  const ficha = { id: "feat-pedidos", codigo: ["repo-a:src"], cuerpo: "", archivos: 5, implementan: [], expone: [EP], usa: [], datos: [], usaFuncionalidades: [], usadaPor: [], recorridos: [rec.desdeEndpoint(EP)], dominio: [], pantallas: [], tests: [], especificaciones: [] } as unknown as Ficha;
  const indice = crearIndiceCodigo(graph, [ficha], [JSON.stringify({ repo: "repo-a", version: VERSION_INDICE, archivos })], [JSON.stringify({ accesos })]);
  return { ctx: crearContexto(graph, [], new Map(), indice), graph, estructura };
}
