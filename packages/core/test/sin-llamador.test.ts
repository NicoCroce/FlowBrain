import { describe, expect, it } from "vitest";
import { crearContexto, crearIndiceCodigo, quienLlama, riesgo, type Graph, type GraphNode } from "../src/index.js";

/** H3 (dec. 301): código que invoca el framework, sin llamador visible: nunca «nadie lo llama» en silencio ni riesgo «bajo». */
const R = "repo-api";
const nodo = (id: string, tipo: GraphNode["tipo"], atributos: Record<string, unknown> = {}): GraphNode => ({ actualizado: null, aliases: [], atributos, estado: "vigente", id, nombre: id, origen: "parser", pagina: null, resumen: null, tecnologia: [], tipo, verificado: null });
const graph: Graph = { version: 2, nodes: [nodo("svc-api", "svc"), nodo(`repo-api`, "repo")], edges: [] };
const archivos = JSON.stringify({
  repo: R,
  archivos: [
    { ruta: "src/suscriptor.ts", simbolos: [{ nombre: "AlCrearPedido", tipo: "clase", linea: 1, fin: 10 }, { nombre: "AlCrearPedido.handle", tipo: "metodo", linea: 2, fin: 9 }], importa: [], invoca: [{ desde: "AlCrearPedido.handle", archivo: "src/util.ts", simbolo: "formatear", linea: 4 }] },
    { ruta: "src/util.ts", simbolos: [{ nombre: "formatear", tipo: "funcion", linea: 1, fin: 5 }], importa: [], invoca: [] },
  ],
});
const ctx = crearContexto(graph, [], new Map(), crearIndiceCodigo(graph, [], [archivos], []));

describe("sin llamador conocido", () => {
  it("quien_llama lo dice con un aviso, en vez de una lista vacía muda", () => {
    const r = quienLlama(ctx, { simbolo: "AlCrearPedido.handle" }) as { llamadas: unknown[]; sinLlamadorConocido?: true; avisos: string[] };
    expect(r.llamadas).toEqual([]);
    expect(r.sinLlamadorConocido).toBe(true);
    expect(r.avisos[0]).toMatch(/^no known caller for AlCrearPedido\.handle: .*framework invokes it.*dead code$/);
    // Lo que sí tiene llamador no lleva el aviso.
    const u = quienLlama(ctx, { simbolo: "formatear" }) as { sinLlamadorConocido?: true; avisos: string[] };
    expect(u.sinLlamadorConocido).toBeUndefined();
    expect(u.avisos.some((a) => a.startsWith("no known caller"))).toBe(false);
  });

  it("riesgo: cambiarlo nunca es «bajo» por no ver a nadie arriba", () => {
    const r = riesgo(ctx, { archivos: ["src/suscriptor.ts"], repo: R }) as { nivel: string; motivos: string[]; sinLlamadorConocido?: string[]; avisos: string[] };
    expect(r.nivel).toBe("medio");
    expect(r.motivos).toContain("1 changed function has no known caller (code the framework invokes, or dead code): its reach is unknown");
    expect(r.sinLlamadorConocido).toEqual(["AlCrearPedido.handle @ repo-api:src/suscriptor.ts#L2"]);
    expect(r.avisos.some((a) => a.startsWith("no known caller for AlCrearPedido.handle"))).toBe(true);
  });
});
