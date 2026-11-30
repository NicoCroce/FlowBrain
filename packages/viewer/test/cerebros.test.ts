import { describe, expect, it } from "vitest";
import type { Cruce, Graph, GraphEdge, GraphNode } from "@flowbrain/core";
import { datosDeCerebros, GRAFO3D_JS, renderViewerCerebros } from "../src/index.js";

const nodo = (id: string, tipo: GraphNode["tipo"], atributos: Record<string, unknown> = {}): GraphNode => ({ actualizado: null, aliases: [], atributos, estado: "vigente", id, nombre: id, origen: "parser", pagina: null, resumen: null, tecnologia: [], tipo, verificado: null });
const arista = (desde: string, verbo: GraphEdge["verbo"], hasta: string): GraphEdge => ({ confianza: 0.9, dato: null, desde, endpoint: null, estado: "vigente", evidencia: null, hasta, origen: "parser", verbo });
const front: Graph = { version: 1, nodes: [nodo("repo-tienda", "repo"), nodo("svc-web", "svc"), nodo("svc-web:/pedidos", "pantalla", { ruta: "/pedidos" })], edges: [arista("svc-web", "vive_en", "repo-tienda")] };
const back: Graph = {
  version: 1,
  // Mismo id de repo que en el otro cerebro, a propósito.
  nodes: [nodo("repo-tienda", "repo"), nodo("svc-api", "svc"), nodo("svc-api:GET:/pedidos", "endpoint", { metodo: "GET", ruta: "/pedidos" })],
  edges: [arista("svc-api", "vive_en", "repo-tienda"), arista("svc-api", "contiene", "svc-api:GET:/pedidos")],
};
const cruces: Cruce[] = [
  { desde: { cerebro: "front", svc: "svc-web", evidencia: "repo-tienda:src/api.ts#L3", pantallas: [] }, hacia: { cerebro: "back", endpoint: "svc-api:GET:/pedidos" }, declarada: false },
  { desde: { cerebro: "front", svc: "svc-web", evidencia: "repo-tienda:src/api.ts#L9", pantallas: [] }, hacia: { cerebro: "back", endpoint: "svc-api:GET:/pedidos" }, declarada: false },
  // Esta sale de un hook que usa una pantalla: la relación es de la pantalla, no del servicio.
  { desde: { cerebro: "front", svc: "svc-web", evidencia: "repo-tienda:src/hooks/usePedidos.ts#L4", pantallas: ["svc-web:/pedidos"] }, hacia: { cerebro: "back", endpoint: "svc-api:GET:/pedidos" }, declarada: false },
];
const cerebros = [
  { nombre: "front", sinRevisar: false, graph: front, funcionalidades: [] },
  { nombre: "back", sinRevisar: true, graph: back, funcionalidades: [] },
];

describe("visor de varios cerebros", () => {
  it("une los cerebros sin mezclar ids repetidos, marca de cuál es cada nodo y agrega lo que cruza", () => {
    const d = datosDeCerebros(cerebros, cruces, []);
    expect(d.cerebros).toEqual([{ nombre: "front", sinRevisar: false, nodos: 3 }, { nombre: "back", sinRevisar: true, nodos: 3 }]);
    expect(d.nodes.map((n) => `${n.c} ${n.id}`)).toEqual(["0 front/repo-tienda", "0 front/svc-web", "0 front/svc-web:/pedidos", "1 back/repo-tienda", "1 back/svc-api", "1 back/svc-api:GET:/pedidos"]);
    // La ficha técnica lee los atributos del nodo; las pantallas ya vienen aparte.
    expect(d.nodes.find((n) => n.id === "back/svc-api:GET:/pedidos")?.at).toEqual({ metodo: "GET", ruta: "/pedidos" });
    expect(d.nodes.find((n) => n.id === "front/svc-web:/pedidos")).not.toHaveProperty("at");
    // Dos llamadas al mismo endpoint son una relación entre cerebros, con sus veces.
    expect(d.mapa3d.aristas.filter((a) => a[0].startsWith("front/") && a[1].startsWith("back/"))).toEqual([["front/svc-web:/pedidos", "back/svc-api:GET:/pedidos", "llama_a", 1], ["front/svc-web", "back/svc-api:GET:/pedidos", "llama_a", 2]]);
    expect(d.edges.filter((e) => e.s === "front/svc-web" && e.h === "back/svc-api").map((e) => e.p)).toEqual(["back/svc-api:GET:/pedidos"]);
    // El impacto también cruza: cambiar el endpoint del back llega a la pantalla del front que lo llama.
    expect(d.dependencias.filter((x) => x[2] === "llama_a" && x[0].startsWith("front/"))).toEqual([["front/svc-web:/pedidos", "back/svc-api:GET:/pedidos", "llama_a", 1]]);
    // Sin cruces (comunicación apagada) no hay relaciones entre cerebros.
    expect(datosDeCerebros(cerebros, [], []).mapa3d.aristas.filter((a) => a[0].startsWith("front/") && a[1].startsWith("back/"))).toEqual([]);
  });

  it("la página embebe los cerebros y los interruptores, y el código del mapa es JavaScript válido", () => {
    const html = renderViewerCerebros(cerebros, cruces, []);
    expect(html).toContain('"cerebros":[{"nombre":"front"');
    expect(html).toContain('id="m3-cerebros"');
    // Las trazas entre cerebros viajan en los datos, y la ficha las dibuja en cascada.
    const traza = { pantallas: { "front/svc-web:/pedidos": { pasos: [], endpoints: ["back/svc-api:GET:/pedidos"] } }, backs: {} };
    expect(renderViewerCerebros(cerebros, cruces, [], traza)).toContain('"cruzado":{"pantallas":{"front/svc-web:/pedidos"');
    expect(html).toContain('"cruzado":{"pantallas":{},"backs":{}}');
    expect(html).toContain("function filasTraza");
    // El borde del panel de detalle se arrastra para ensancharlo.
    expect(html).toContain('id="m3-asa"');
    expect(html).toContain("var(--der, 300px)");
    for (const pieza of ["data-cerebro=", "data-foco-cerebro=", 'data-tipos="ninguno"', "hiddenBrains", "data-todas=", "data-tab-c=", "moverCerebro", "m3-asa", "COLOR_C"]) expect(GRAFO3D_JS).toContain(pieza);
    expect(() => new Function(GRAFO3D_JS)).not.toThrow();
  });

  it("el mapa 3D habla inglés por defecto y castellano con el switch, y rehace sus paneles al cambiar de idioma", () => {
    for (const par of [['"Turn all on"', '"Prender todo"'], ['"What travels between brains"', '"Qué viaja entre cerebros"'], ['["Features", "Feature", "Funcionalidades", "Funcionalidad"]'], ['llama_a: "calls"']]) for (const t of par) expect(GRAFO3D_JS).toContain(t);
    expect(GRAFO3D_JS).toContain("window.brainI18n.alCambiar(function () { rotular(); ui(); resultados(); panelIzq.rotular(); })");
  });

  it("fidelidad: cada fila dice de qué cerebro es, con sus ids prefijados; un cerebro sin índice no aporta filas", () => {
    const frontConArchivo: Graph = { ...front, nodes: [...front.nodes, nodo("repo-tienda:src/api.ts", "archivo"), nodo("feat-pedidos", "feat")] };
    const fila = { archivo: "repo-tienda:src/api.ts", puntaje: 50, cobertura: 50, confianza: 85, porOrigen: { parser: 1, extractor: 1 }, lenguaje: "ts", capa: "otros", funcionalidades: ["feat-pedidos"], signals: { http: { ok: 1, total: 2 } }, faltas: ["1 llamada HTTP sin ruta (L9)"], tareas: [{ signal: "http" as const, que: "1 llamada HTTP cuya ruta no se pudo leer", hacer: "Escribir la ruta.", resuelve: "persona" as const, lineas: [9] }] };
    const d = datosDeCerebros([{ ...cerebros[0]!, graph: frontConArchivo, fidelidad: { archivos: [fila], inciertos: [{ archivo: "repo-tienda:datos.json", motivo: "sin_nada" as const, lenguaje: "json", capa: "otros", funcionalidades: [] }] } }, cerebros[1]!], cruces, []);
    expect(d.fidelidad).toEqual({
      archivos: [{ a: "front/repo-tienda:src/api.ts", c: 0, p: 50, cf: 85, o: { parser: 1, extractor: 1 }, l: "ts", k: "otros", f: ["front/feat-pedidos"], s: { http: [1, 2] }, t: [["http", 1, "1 llamada HTTP cuya ruta no se pudo leer", "Escribir la ruta.", [9]]] }],
      inciertos: [{ a: "repo-tienda:datos.json", m: 0, l: "json", k: "otros", f: [], c: 0 }],
      plan: { reglas: expect.any(Array), como: expect.objectContaining({ http: expect.stringContaining("calls.yaml") }), cierre: expect.any(Array) },
    });
    // Sin índice de código en ningún cerebro, la pantalla lo explica en vez de mostrar una lista vacía.
    expect(datosDeCerebros(cerebros, cruces, []).fidelidad).toBeNull();
    const html = renderViewerCerebros(cerebros, cruces, []);
    expect(html).toContain('href="#/fidelidad"');
    expect(html).toContain("No hay índice de código, así que no hay archivos para medir");
  });
});
