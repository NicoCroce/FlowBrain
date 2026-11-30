import { describe, expect, it } from "vitest";
import { crearRecorredor, recorridosDeTraza, redDeFlujo, trazabilidad, vistaDeTraza, type EstructuraArchivo, type Graph, type Paso } from "../src/index.js";
import { calcularConPila, recorrerConPila } from "../src/pila.js";

/** H11 (dec. 300): una cadena de miles de métodos no desborda la pila en el recorrido ni en la vista de trazabilidad. */
const N = 6000;

describe("recorridos sin recursión", () => {
  it("la pila explícita visita en el mismo orden que la recursión", () => {
    const hijos: Record<string, string[]> = { a: ["b", "c"], b: ["d"], c: [], d: [] };
    const recursivo: string[] = [];
    const rec = (x: string): void => {
      recursivo.push(`in ${x}`);
      for (const h of hijos[x]!) rec(h);
      recursivo.push(`out ${x}`);
    };
    rec("a");
    const conPila: string[] = [];
    recorrerConPila(function* (x: string): Generator<[string], void, void> {
      conPila.push(`in ${x}`);
      for (const h of hijos[x]!) yield [h];
      conPila.push(`out ${x}`);
    }, "a");
    expect(conPila).toEqual(recursivo);
    // Con valor de vuelta: la altura del árbol.
    expect(calcularConPila(function* (x: string): Generator<[string], number, number> {
      let m = 0;
      for (const h of hijos[x]!) m = Math.max(m, yield [h]);
      return m + 1;
    }, "a")).toBe(3);
    const largo: Record<number, number[]> = {};
    for (let i = 0; i < N; i++) largo[i] = i + 1 < N ? [i + 1] : [];
    expect(calcularConPila(function* (x: number): Generator<[number], number, number> {
      let m = 0;
      for (const h of largo[x]!) m = Math.max(m, yield [h]);
      return m + 1;
    }, 0)).toBe(N);
  });

  it(`una cadena de ${N} métodos: el recorrido llega a la tabla del final`, () => {
    const simbolos = Array.from({ length: N }, (_, i) => ({ nombre: `f${i}`, tipo: "funcion", linea: i * 3 + 1, fin: i * 3 + 3 }));
    const invoca = Array.from({ length: N - 1 }, (_, i) => ({ desde: `f${i}`, archivo: "src/cadena.ts", simbolo: `f${i + 1}`, linea: i * 3 + 2 }));
    const estructura = new Map<string, EstructuraArchivo>([["repo-x:src/cadena.ts", { simbolos, importa: [], invoca } as unknown as EstructuraArchivo]]);
    const graph: Graph = { version: 2, nodes: [], edges: [] };
    const aristas = [{ desde: "svc-x", verbo: "lee_de", hasta: "tabla-final", endpoint: null, evidencia: `repo-x:src/cadena.ts#L${(N - 1) * 3 + 2}` }];
    const r = crearRecorredor(graph, estructura, aristas as never).desdeSimbolo("repo-x:src/cadena.ts", "f0");
    expect(r.truncado).toBe(false);
    expect(r.pasos.at(-1)).toMatchObject({ simbolo: `f${N - 1}`, profundidad: N - 1, toca: [{ verbo: "lee_de", hasta: "tabla-final" }] });
  });

  it(`una cadena de ${N} métodos: la trazabilidad y su vista se arman`, () => {
    const ev = (i: number) => `repo-api:src/m${i}.ts#L1`;
    const pasos: Paso[] = Array.from({ length: N }, (_, i) => ({ simbolo: `M${i}.run`, evidencia: ev(i), capa: "logica", nivel: i, desde: i ? `M${i - 1}.run` : null, toca: i === N - 1 ? [{ verbo: "lee_de", hasta: "tabla-a", endpoint: null }] : [] }));
    const fichas = [{ id: "feat-x", recorridos: [{ endpoint: "svc-api:GET:/x", pasos }] }];
    const red = redDeFlujo({ nodos: [{ id: "svc-api", tipo: "svc" }, { id: "svc-api:GET:/x", tipo: "endpoint" }, { id: "tabla-a", tipo: "tabla" }], aristas: [], fichas } as never);
    const t = trazabilidad(red, "svc-api:GET:/x")!;
    expect(t.nodos.some((n) => n.id === "tabla-a")).toBe(true);
    const v = vistaDeTraza(t, recorridosDeTraza(fichas as never));
    // Todos los métodos llegan a datos: ninguno queda oculto como «no lleva a nada».
    expect(Object.values(v.oculto).filter((x) => x === "u")).toEqual([]);
  });
});
