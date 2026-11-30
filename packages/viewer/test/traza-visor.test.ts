import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Graph } from "@flowbrain/core";
import { RED_FLUJO_JS, TRAZABILIDAD_JS, VISTA_TRAZA_JS, redDeFlujo, trazabilidad } from "@flowbrain/core";
import { renderViewer } from "../src/index.js";
import { GRAFO3D_JS } from "../src/viewer-3d.js";
import { TRAZA_VISTAS_JS } from "../src/viewer-traza.js";

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const graph = async () => JSON.parse(await readFile(join(RAIZ, "fixtures/checkout/expected/graph.json"), "utf8")) as Graph;
const datos = (html: string) => JSON.parse(/<script type="application\/json" id="datos">([\s\S]*?)<\/script>/.exec(html)![1]!.replace(/<\\\//g, "</").replace(/<\\!--/g, "<!--"));

type Pos = Record<string, { x: number; y: number; w: number; h: number }>;
type Vistas = {
  acomodarDiagrama: (r: unknown) => { pos: Pos; cajas: Array<{ c: number; x: number; ancho: number }> };
  fichaDe: (id: string) => string;
  cerebrosEnOrden: (r: unknown) => number[];
  vistaDiagrama: (r: unknown, verTodo?: boolean, capaOff?: Record<string, boolean>) => { nodos: Array<{ id: string; profundidad?: number; _cc?: { capa: string; clave: number; orden: number }; _col?: number }>; aristas: Array<{ desde: string; hasta: string; por?: string[]; porCapa?: true }>; chips: Record<string, string[]>; nTransv: number };
  r: unknown;
  caminoDiagrama: (id: string, aristas: Array<{ desde: string; hasta: string }>) => { nodos: Record<string, boolean>; flechas: Record<string, boolean> };
  curvaDg: (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) => { d: string; sx: number; sy: number };
  tiraDe: (id: string) => { chips: Array<{ clave: string; w: { nombre: string }; x: number; fila: number; ancho: number }>; mas: { txt: string; x: number; ancho: number; fuera: Array<{ nombre: string }> } | null; total: number; filas: number } | null;
  marcasDiagrama: (r: unknown, v: unknown) => { insignias: Record<string, Array<{ clave: string; nombre: string; falla: boolean; enFlujo?: boolean }>>; chips: Record<string, string[]> };
  claveEnv: (w: unknown, ep: string) => string;
};

/** Las funciones de las vistas con el alcance que les da el mapa 3D, armado a mano (en español). */
function vistas(D: any, multi: boolean, origen: string, by: Record<string, unknown> = {}, sinTraza = false): Vistas {
  const porId: Record<string, any> = {};
  D.nodes.forEach((n: any) => { porId[n.id] = n; });
  const red = redDeFlujo({ multi, nodos: D.nodes.map((n: any) => ({ id: n.id, tipo: n.t, c: n.c || 0, nombre: n.n, envuelve: n.at && n.at.envuelve })), aristas: D.edges, fichas: D.funcionalidades || [], cruzado: D.cruzado || null });
  const r = trazabilidad(red, origen)!;
  const idx: Record<string, unknown> = {};
  r.nodos.forEach((x) => { idx[x.id] = x; });
  const ctx = {
    D, porId, by, MULTI: multi, CEREBROS: D.cerebros || [], RED: red,
    TZ: sinTraza ? null : { id: origen, r, idx, ficha: origen, codigo: null, ns: new Set(), es: [] },
    TIPO: { tabla: { uno: "Tabla" }, endpoint: { uno: "Endpoint" }, pantalla: { uno: "Pantalla" }, feat: { uno: "Funcionalidad" }, archivo: { uno: "Archivo" } },
    CAPAS_TZ: Array.from({ length: 10 }, (_, i) => ["L" + i, "C" + i]),
  };
  const f = new Function("ctx", "impacto", "window",
    "var D = ctx.D, porId = ctx.porId, by = ctx.by, MULTI = ctx.MULTI, CEREBROS = ctx.CEREBROS, RED = ctx.RED, TZ = ctx.TZ, TIPO = ctx.TIPO, CAPAS_TZ = ctx.CAPAS_TZ;" +
    "var L = function (en, es) { return es; }, num = String, pl = function (n, a, b) { return n === 1 ? a : b; };" +
    "var esc = function (s) { return String(s).replace(/[&<>\"']/g, ''); }, colorC = function () { return '#8FA6FF'; }, huecoTxt = String;" +
    "var en3 = function () { return null; }, ui = function () {}, $ = function () { return null; }, canvas = null;" +
    VISTA_TRAZA_JS + "\n" + TRAZA_VISTAS_JS + "; return { acomodarDiagrama: acomodarDiagrama, fichaDe: fichaDe, cerebrosEnOrden: cerebrosEnOrden, vistaDiagrama: vistaDiagrama, r: TZ ? TZ.r : null, caminoDiagrama: caminoDiagrama, curvaDg: curvaDg, tz: TZ, tiraDe: tiraDe, marcasDiagrama: marcasDiagrama, claveEnv: claveEnv };");
  return f(ctx, () => [], {}) as Vistas;
}

describe("trazabilidad: Diagrama (2D) y ficha del nodo", () => {
  it("la página trae las dos vistas con su selector, sin carriles ni librerías de afuera", async () => {
    const html = renderViewer(await graph());
    for (const t of ["Diagrama (2D)", "En los cerebros (3D)", "Trazar desde acá", "Ver código", "Pedir al agente", 'stdDeviation: "6"']) expect(html).toContain(t);
    expect(html).not.toContain("En carriles");
    // La ficha de una funcionalidad y la de una pantalla abren su trazabilidad directo en el Diagrama (2D).
    expect(html).toContain('<a href="#/traza/');
    expect(html).toContain("Ver su trazabilidad completa →");
    expect(html).toContain('V.trazabilidad(m[1], "diagrama")');
    expect(html).not.toMatch(/<script[^>]+src=|https?:\/\//);
  });

  it("las funciones de las vistas no pisan ningún nombre del mapa 3D (comparten su alcance)", () => {
    const declarados = (js: string) => new Set(Array.from(js.matchAll(/^ {2}(?:function|var) ([A-Za-z_$][\w$]*)/gm), (m) => m[1]!));
    const mapa = GRAFO3D_JS.replace(TRAZA_VISTAS_JS, "").replace(RED_FLUJO_JS, "").replace(TRAZABILIDAD_JS, "").replace(VISTA_TRAZA_JS, "");
    const propios = declarados(TRAZA_VISTAS_JS), ajenos = declarados(mapa);
    expect([...propios].filter((n) => ajenos.has(n))).toEqual([]);
    expect(GRAFO3D_JS).toContain(TRAZA_VISTAS_JS);
  });

  it("el diagrama pone una caja por cerebro en el sentido de los saltos y una columna por capa, sin piezas encimadas", () => {
    const D = {
      cerebros: [{ nombre: "api" }, { nombre: "web" }],
      nodes: [
        { id: "web/pantalla:/x", t: "pantalla", n: "/x", c: 1 },
        { id: "web/repo:src/api.ts", t: "archivo", n: "src/api.ts", c: 1 },
        { id: "api/svc:GET:/x", t: "endpoint", n: "GET /x", c: 0, at: { metodo: "GET", ruta: "/x", request: "XReq", response: "XRes" } },
        { id: "api/tabla-x", t: "tabla", n: "x", c: 0, at: { columnas: [{ nombre: "id", tipo: "number", nulo: false, pk: true }] } },
        { id: "api/tabla-y", t: "tabla", n: "y", c: 0, at: { columnas: [] } },
      ],
      edges: [
        { s: "web/pantalla:/x", h: "web/repo:src/api.ts", v: "llama_a", ev: "repo:src/x.tsx#L3", p: null },
        { s: "web/repo:src/api.ts", h: "api/svc:GET:/x", v: "llama_a", ev: "repo:src/api.ts#L9", p: null },
        { s: "api/svc:GET:/x", h: "api/tabla-x", v: "lee_de", ev: "repo-api:x.ts#L4", p: null },
        { s: "api/svc:GET:/x", h: "api/tabla-y", v: "escribe_en", ev: "repo-api:x.ts#L5", p: null },
      ],
      dependencias: [],
    };
    const v = vistas(D, true, "api/svc:GET:/x");
    const red = redDeFlujo({ multi: true, nodos: D.nodes.map((n) => ({ id: n.id, tipo: n.t, c: n.c, nombre: n.n })), aristas: D.edges });
    const r = trazabilidad(red, "api/svc:GET:/x")!;
    expect(v.cerebrosEnOrden(r)).toEqual([1, 0]);
    const m = v.acomodarDiagrama(r);
    expect(m.cajas.map((c) => c.c)).toEqual([1, 0]);
    expect(m.cajas[0]!.x + m.cajas[0]!.ancho).toBeLessThan(m.cajas[1]!.x);
    const p = m.pos;
    expect(Object.keys(p).sort()).toEqual(D.nodes.map((n) => n.id).sort());
    expect(p["web/pantalla:/x"]!.x).toBeLessThan(p["web/repo:src/api.ts"]!.x);
    expect(p["api/svc:GET:/x"]!.x).toBeLessThan(p["api/tabla-x"]!.x);
    // Las dos tablas van en la misma columna, una debajo de la otra.
    expect(p["api/tabla-x"]!.x).toBe(p["api/tabla-y"]!.x);
    expect(Math.abs(p["api/tabla-x"]!.y - p["api/tabla-y"]!.y)).toBeGreaterThanOrEqual(p["api/tabla-x"]!.h);
  });

  it("el diagrama oculta las piezas transversales, une cada llamador con lo que el ejecutor llamó para él y ordena los métodos de la misma capa por sus llamadas", () => {
    const paso = (simbolo: string, archivo: string, nivel: number, toca: unknown[] = []) => ({ simbolo, evidencia: `repo:${archivo}#L1`, capa: "logica", nivel, desde: null, toca });
    const D = {
      cerebros: [], dependencias: [],
      nodes: [
        { id: "svc:POST:/x", t: "endpoint", n: "POST /x" },
        { id: "tabla-a", t: "tabla", n: "a" },
        { id: "tabla-b", t: "tabla", n: "b" },
      ],
      edges: [],
      funcionalidades: [{
        id: "feat-x",
        recorridos: [{
          endpoint: "svc:POST:/x",
          pasos: [
            paso("Ctrl.run", "ctrl.ts", 0),
            paso("Svc.run", "svc.ts", 1),
            paso("exec", "exec.ts", 2),
            paso("Err.adapt", "err.ts", 3),
            paso("Err.map", "err.ts", 4),
            paso("CasoA.execute", "a.ts", 3),
            paso("RepoA.save", "repo-a.ts", 4, [{ verbo: "escribe_en", hasta: "tabla-a", endpoint: null }]),
            paso("exec", "exec.ts", 4),
            paso("CasoB.execute", "b.ts", 5),
            paso("Err.adapt", "err.ts", 6),
            paso("RepoB.get", "repo-b.ts", 6, [{ verbo: "lee_de", hasta: "tabla-b", endpoint: null }]),
          ],
        }],
      }],
    };
    const v = vistas(D, false, "svc:POST:/x");
    const m = (archivo: string, simbolo: string) => `m:repo:${archivo}#${simbolo}`;
    const oc = v.vistaDiagrama(v.r);
    const ids = oc.nodos.map((x) => x.id);
    // El ejecutor (lo llaman dos y llega a datos) y el adaptador de errores (lo llaman dos y no llega a nada) se ocultan,
    // con lo que solo el adaptador llama.
    expect(oc.nTransv).toBe(3);
    for (const id of [m("exec.ts", "exec"), m("err.ts", "Err.adapt"), m("err.ts", "Err.map")]) expect(ids).not.toContain(id);
    // Cada llamador va a lo que el ejecutor llamó para él, no a todo lo que el ejecutor llama.
    const via = oc.aristas.filter((a) => a.por).map((a) => `${a.desde} -> ${a.hasta} (${a.por!.join()})`);
    expect(via.sort()).toEqual([`${m("a.ts", "CasoA.execute")} -> ${m("b.ts", "CasoB.execute")} (exec)`, `${m("svc.ts", "Svc.run")} -> ${m("a.ts", "CasoA.execute")} (exec)`].sort());
    expect(oc.chips[m("b.ts", "CasoB.execute")]).toEqual(["Err.adapt"]);
    // Columnas: todos son de la capa lógica; dentro de ella, el orden de las llamadas sin el ejecutor (dec. 282).
    const niv = Object.fromEntries(oc.nodos.filter((x) => x._cc !== undefined).map((x) => [x.id.slice(x.id.indexOf("#") + 1), x._cc!.orden]));
    expect(niv).toEqual({ "Ctrl.run": 0, "Svc.run": 1, "CasoA.execute": 2, "RepoA.save": 3, "CasoB.execute": 3, "RepoB.get": 4 });
    // Con todo a la vista: nada oculto ni unido por un ejecutor, y el ciclo exec → CasoA → exec no dispara los niveles.
    const todo = v.vistaDiagrama(v.r, true);
    expect(todo.nTransv).toBe(0);
    expect(todo.aristas.some((a) => a.por)).toBe(false);
    const nivT = Object.fromEntries(todo.nodos.filter((x) => x._cc !== undefined).map((x) => [x.id.slice(x.id.indexOf("#") + 1), x._cc!.orden]));
    expect(nivT["exec"]).toBe(2);
    expect(nivT["CasoA.execute"]).toBe(3);
    expect(Math.max(...Object.values(nivT) as number[])).toBeLessThan(8);
  });

  it("el filtro es por capa (dec. 282): columnas en el orden del flujo, lo apagado se va con flechas puenteadas, y la profundidad no cambia", () => {
    // entrada → lógica → (sin capa) → datos → tabla; la lógica también lee directo otra tabla.
    const paso = (simbolo: string, archivo: string, capa: string, nivel: number, toca: unknown[] = []) => ({ simbolo, evidencia: `repo:${archivo}#L1`, capa, nivel, desde: null, toca });
    const D = {
      cerebros: [], dependencias: [],
      nodes: [{ id: "svc:GET:/x", t: "endpoint", n: "GET /x" }, { id: "tabla-a", t: "tabla", n: "a" }, { id: "tabla-b", t: "tabla", n: "b" }],
      edges: [],
      funcionalidades: [{ id: "feat-x", recorridos: [{ endpoint: "svc:GET:/x", pasos: [
        paso("XController.get", "x.controller.ts", "entrada", 0),
        paso("XService.get", "x.service.ts", "logica", 1, [{ verbo: "lee_de", hasta: "tabla-b", endpoint: null }]),
        paso("armar", "util/armar.ts", "sin_capa", 2),
        paso("XRepo.find", "x.repository.ts", "datos", 3, [{ verbo: "lee_de", hasta: "tabla-a", endpoint: null }]),
      ] }] }],
    };
    const v = vistas(D, false, "svc:GET:/x");
    const m = (a: string, s: string) => `m:repo:${a}#${s}`;
    const todo = v.vistaDiagrama(v.r, true, {});
    const col = (id: string) => todo.nodos.find((x) => x.id === id)!._col!;
    // Entrada, lógica, el sin capa al lado de quien lo llama (lógica), datos: de izquierda a derecha.
    expect(col(m("x.controller.ts", "XController.get"))).toBeLessThan(col(m("x.service.ts", "XService.get")));
    expect(col(m("x.service.ts", "XService.get"))).toBeLessThan(col(m("util/armar.ts", "armar")));
    expect(col(m("util/armar.ts", "armar"))).toBeLessThan(col(m("x.repository.ts", "XRepo.find")));
    expect(todo.nodos.find((x) => x.id === m("util/armar.ts", "armar"))!._cc!.capa).toBe("sin_capa");
    // Profundidad desde el endpoint: el controlador 1, el servicio 2, el sin capa 3, el repo 4.
    expect(Object.fromEntries(todo.nodos.filter((x) => x._cc).map((x) => [x.id.slice(x.id.indexOf("#") + 1), x.profundidad]))).toEqual({ "XController.get": 1, "XService.get": 2, armar: 3, "XRepo.find": 4 });
    // Apagar «lógica» y «sin capa»: se van, y el controlador queda unido al repo y a la tabla que leía el servicio.
    const sin = v.vistaDiagrama(v.r, true, { logica: true, sin_capa: true });
    const ids = sin.nodos.map((x) => x.id);
    expect(ids).not.toContain(m("x.service.ts", "XService.get"));
    expect(ids).not.toContain(m("util/armar.ts", "armar"));
    const puentes = sin.aristas.filter((a) => a.porCapa).map((a) => `${a.desde.slice(a.desde.indexOf("#") + 1)} -> ${a.hasta.slice(a.hasta.indexOf("#") + 1)} (${a.por!.join(",")})`).sort();
    expect(puentes).toEqual(["XController.get -> XRepo.find (XService.get,armar)", "XController.get -> tabla-b (XService.get)"]);
    // Lo que queda conserva su profundidad y su columna (no dependen de lo que se oculta).
    expect(sin.nodos.find((x) => x.id === m("x.repository.ts", "XRepo.find"))!.profundidad).toBe(4);
    expect(sin.nodos.find((x) => x.id === m("x.repository.ts", "XRepo.find"))!._col).toBe(col(m("x.repository.ts", "XRepo.find")));
  });

  it("una capa apagada no corta los caminos que además pasan por un ejecutor compartido oculto (dec. 317)", () => {
    // Como la muestra de reembolsos: dos endpoints, cada controlador → servicio → ejecutar (compartido) → caso de uso
    // → tabla o adaptador. Con «lógica» apagada, el ejecutor (ya oculto como transversal) no puede cortar el puente.
    const paso = (simbolo: string, archivo: string, capa: string, nivel: number, toca: unknown[] = []) => ({ simbolo, evidencia: `repo:${archivo}#L1`, capa, nivel, desde: null, toca });
    const D = {
      cerebros: [], dependencias: [],
      nodes: [{ id: "feat-x", t: "feat", n: "x" }, { id: "svc:POST:/refund", t: "endpoint", n: "POST /refund" }, { id: "svc:POST:/cancel", t: "endpoint", n: "POST /cancel" }, { id: "tabla-r", t: "tabla", n: "r" }, { id: "tabla-p", t: "tabla", n: "p" }, { id: "tabla-a", t: "tabla", n: "a" }],
      edges: [{ s: "svc:POST:/refund", h: "feat-x", v: "implementa", ev: null, p: null }, { s: "svc:POST:/cancel", h: "feat-x", v: "implementa", ev: null, p: null }],
      funcionalidades: [{ id: "feat-x", recorridos: [
        { endpoint: "svc:POST:/refund", pasos: [
          paso("Ops.refund", "routes/ops.ts", "entrada", 0),
          paso("Audit.save", "audit.repository.ts", "datos", 1, [{ verbo: "escribe_en", hasta: "tabla-a", endpoint: null }]),
          paso("Pagos.refund", "services/pagos.ts", "logica", 1),
          paso("ejecutar", "usecases/ejecutor.ts", "logica", 2),
          paso("Refund.execute", "usecases/refund.ts", "logica", 3, [{ verbo: "escribe_en", hasta: "tabla-r", endpoint: null }]),
          paso("Avisos.mail", "adapters/avisos.ts", "datos", 4),
        ] },
        { endpoint: "svc:POST:/cancel", pasos: [
          paso("Ops.cancel", "routes/ops.ts", "entrada", 0),
          paso("Pagos.cancel", "services/pagos.ts", "logica", 1),
          paso("ejecutar", "usecases/ejecutor.ts", "logica", 2),
          paso("Cancel.execute", "usecases/cancel.ts", "logica", 3, [{ verbo: "escribe_en", hasta: "tabla-p", endpoint: null }]),
        ] },
      ] }],
    };
    const v = vistas(D, false, "feat-x");
    const corto = (id: string) => id.slice(id.indexOf("#") + 1);
    const lista = (as: Array<{ desde: string; hasta: string; por?: string[]; porCapa?: true }>) => as.map((a) => `${corto(a.desde)} -> ${corto(a.hasta)}${a.porCapa ? ` (${a.por!.join(",")})` : ""}`).sort();
    // Con todo a la vista, el ejecutor es transversal y se oculta.
    expect(v.vistaDiagrama(v.r, false, {}).nodos.map((x) => corto(x.id))).not.toContain("ejecutar");
    const sin = v.vistaDiagrama(v.r, false, { logica: true });
    const aristas = lista(sin.aristas);
    // Cada camino que pasaba por «lógica» sigue como flecha punteada entre lo visible; las que no pasaban, igual.
    expect(aristas).toEqual([
      "Audit.save -> tabla-a",
      "Ops.cancel -> tabla-p (Pagos.cancel,ejecutar,Cancel.execute)",
      "Ops.refund -> Audit.save",
      "Ops.refund -> Avisos.mail (Pagos.refund,ejecutar,Refund.execute)",
      "Ops.refund -> tabla-r (Pagos.refund,ejecutar,Refund.execute)",
      "svc:POST:/cancel -> Ops.cancel",
      "svc:POST:/refund -> Ops.refund",
      "feat-x -> svc:POST:/cancel",
      "feat-x -> svc:POST:/refund",
    ].sort());
    // Sin flechas duplicadas: cada par desde → hasta una sola vez.
    expect(new Set(sin.aristas.map((a) => a.desde + ">" + a.hasta)).size).toBe(sin.aristas.length);
  });

  it("cada flecha sale de un punto en el borde de su caja (derecho, o izquierdo si va hacia atrás)", () => {
    const v = vistas({ cerebros: [], dependencias: [], nodes: [{ id: "e", t: "endpoint", n: "e" }], edges: [] }, false, "e");
    const a = { x: 100, y: 40, w: 200, h: 46 };
    const adelante = v.curvaDg(a, { x: 400, y: 200, w: 200, h: 46 });
    expect([adelante.sx, adelante.sy]).toEqual([300, 63]);
    expect(adelante.d.startsWith("M300,63 ")).toBe(true);
    const atras = v.curvaDg(a, { x: -300, y: 200, w: 200, h: 46 });
    expect([atras.sx, atras.sy]).toEqual([100, 63]);
    // La página dibuja el punto de salida del color de la caja.
    expect(TRAZA_VISTAS_JS).toContain('"class": "tz-dg-sale"');
  });

  it("la trazabilidad de una pieza en el diagrama: todo lo que llega a ella y todo lo que sale, nada de los hermanos", () => {
    const v = vistas({ cerebros: [], dependencias: [], nodes: [{ id: "e", t: "endpoint", n: "e" }], edges: [] }, false, "e");
    const ar = [["feat", "e"], ["e", "ctrl"], ["ctrl", "svc"], ["svc", "casoA"], ["svc", "casoB"], ["casoA", "repoA"], ["casoB", "repoB"], ["repoA", "t1"], ["repoB", "t2"], ["casoB", "repoA"]].map(([desde, hasta]) => ({ desde: desde!, hasta: hasta! }));
    const c = v.caminoDiagrama("casoA", ar);
    expect(Object.keys(c.nodos).sort()).toEqual(["casoA", "ctrl", "e", "feat", "repoA", "svc", "t1"]);
    // La flecha del hermano al mismo repositorio no es de este camino.
    expect(Object.keys(c.flechas).map((k) => k.replace("\u0000", ">")).sort()).toEqual(["casoA>repoA", "ctrl>svc", "e>ctrl", "feat>e", "repoA>t1", "svc>casoA"]);
  });

  it("la ficha muestra solo lo que el grafo tiene y dice lo que falta", () => {
    const D = {
      cerebros: [], dependencias: [],
      nodes: [
        { id: "svc:GET:/x", t: "endpoint", n: "GET /x", at: { metodo: "GET", ruta: "/x", request: "XReq", response: "XRes", evidencia: "repo:x.ts#L2" } },
        { id: "tabla-x", t: "tabla", n: "x", at: { columnas: [{ nombre: "id", tipo: "number", nulo: false, pk: true }] } },
      ],
      edges: [{ s: "svc:GET:/x", h: "tabla-x", v: "lee_de", ev: "repo:x.ts#L4", p: null }],
    };
    const tabla = vistas(D, false, "tabla-x").fichaDe("tabla-x");
    expect(tabla).toContain("Columnas");
    expect(tabla).toContain("number");
    expect(tabla).toContain("El grafo no registra claves foráneas.");
    expect(tabla).toContain("Quién la lee");
    expect(tabla).toContain("La fidelidad se mide por archivo");
    const ep = vistas(D, false, "svc:GET:/x").fichaDe("svc:GET:/x");
    expect(ep).toContain("GET /x");
    expect(ep).toContain("XReq");
    expect(ep).toContain("sus campos no están en el grafo");
    expect(ep).toContain("El grafo no tiene infraestructura de su servicio.");
    expect(ep).toContain("repo:x.ts#L2");
  });

  it("la ficha dice el origen perfil como tal (no «inferido») y muestra cobertura y confianza con los tramos de Fidelidad", () => {
    const D = {
      cerebros: [], dependencias: [],
      nodes: [
        { id: "svc:GET:/x", t: "endpoint", n: "GET /x", o: "perfil", at: { metodo: "GET", ruta: "/x", evidencia: "repo:x.ts#L2" } },
        { id: "tabla-x", t: "tabla", n: "x", o: "parser", at: {} },
      ],
      edges: [{ s: "svc:GET:/x", h: "tabla-x", v: "lee_de", ev: "repo:x.ts#L4", p: null }],
      fidelidad: { archivos: [{ a: "repo:x.ts", p: 85, cf: 72, o: { perfil: 2, parser: 1 }, l: "ts", k: "entrada", f: [], s: { entradas: [1, 1] }, t: [] }], inciertos: [] },
    };
    const ep = vistas(D, false, "svc:GET:/x").fichaDe("svc:GET:/x");
    expect(ep).toContain("Lo unió una regla del perfil del proyecto");
    expect(ep).not.toContain("Inferido (perfil)");
    // 85 es verde también acá (Fidelidad: <40 mal, <80 atención, el resto bien), y la confianza va al lado.
    expect(ep).toContain('style="color:var(--bien);border-color:var(--bien)" title="Cobertura');
    expect(ep).toContain("confianza 72");
    expect(ep).not.toContain("--ok");
  });

  it("la ficha no recorta listas en silencio: el código de las vistas no tiene topes fijos", () => {
    expect(TRAZA_VISTAS_JS).not.toMatch(/\.slice\(0, \d+\)/);
  });

  it("dentro de una traza, la ficha de la tabla marca las columnas que la cadena escribe y lee, y dice lo que falta", () => {
    const paso = (simbolo: string, evidencia: string, nivel: number, toca: unknown[] = []) => ({ simbolo, evidencia, capa: "datos", nivel, desde: null, toca });
    const col = (nombre: string, pk = false) => ({ nombre, tipo: "string", nulo: false, pk });
    const D = {
      cerebros: [], dependencias: [],
      nodes: [
        { id: "svc:POST:/clave", t: "endpoint", n: "POST /clave", at: { metodo: "POST", ruta: "/clave" } },
        { id: "tabla-usuarios", t: "tabla", n: "Usuarios", at: { columnas: [col("id", true), col("email"), col("clave"), col("renovar_clave"), col("nombre")] } },
      ],
      edges: [],
      funcionalidades: [{
        id: "feat-acceso",
        recorridos: [{
          endpoint: "svc:POST:/clave",
          pasos: [
            paso("UsersController.changePassword", "repo:users.controller.ts#L3", 0),
            paso("UsersRepo.validateUser", "repo:users.repo.ts#L9", 1, [{ verbo: "lee_de", hasta: "tabla-usuarios", endpoint: null }]),
            paso("UsersRepo.loadUser", "repo:users.repo.ts#L15", 1, [{ verbo: "lee_de", hasta: "tabla-usuarios", endpoint: null, columnas: ["email", "id", "legajo"] }]),
            paso("UsersRepo.changePassword", "repo:users.repo.ts#L20", 1, [{ verbo: "escribe_en", hasta: "tabla-usuarios", endpoint: null, columnas: ["clave", "renovar_clave"] }]),
          ],
        }],
      }],
    };
    const f = vistas(D, false, "svc:POST:/clave").fichaDe("tabla-usuarios");
    // Resumen arriba: cuántas escribe de las del esquema, cuántas lee y las que el esquema no tiene.
    expect(f).toContain("Esta cadena escribe <b>2</b> de 5 columnas · lee <b>3</b>");
    expect(f).toContain("1 no está en el esquema");
    // La grilla: primero las tocadas (resaltadas, con su marca), después la del esquema que no aparece, después el resto.
    const filas = Array.from(f.matchAll(/<tr( class="tz-toca")?><td>([a-z_]+)/g), (m) => `${m[2]}${m[1] ? "*" : ""}`);
    expect(filas).toEqual(["id*", "email*", "clave*", "renovar_clave*", "legajo*", "nombre"]);
    // Cada fila marcada dice quién la toca.
    // (por el número de su chip: 1 changePassword, 2 loadUser, 3 validateUser).
    expect(f).toMatch(/<td>clave<\/td><td class="tz-cad"><span class="tz-uso esc">escribe<\/span><span class="tz-qn"><span class="tz-num" title="UsersRepo.changePassword">1<\/span><\/span><\/td>/);
    expect(f).toMatch(/<td>email<\/td><td class="tz-cad"><span class="tz-uso lee">lee<\/span><span class="tz-qn"><span class="tz-num" title="UsersRepo.loadUser">2<\/span><\/span><\/td>/);
    expect(f).toContain("legajo <small class=\"tz-falta\">no está en el esquema</small>");
    // Un acceso sin columnas detectadas no queda mudo: se nombra y se dice cómo completarlo.
    expect(f).toContain("Sin columnas detectadas en <code>lee: UsersRepo.validateUser</code>");
    expect(f).toContain("/flowbrain-study");
    // Quién la lee / la escribe, con las columnas de cada método.
    expect(f).toContain("UsersRepo.changePassword</button> <small>clave, renovar_clave</small>");
    expect(f).toContain("UsersRepo.loadUser</button> <small>email, id, legajo</small>");
    // Un chip por método de la cadena que la toca, para ver solo lo suyo.
    expect(f).toContain('data-acc="tz-filtro" data-m="">Toda la cadena</button>');
    expect(f).toContain('data-m="m:repo:users.repo.ts#UsersRepo.loadUser" title="UsersRepo.loadUser"><span class="tz-num">2</span>loadUser</button>');
  });

  it("filtrada por un método, la ficha de la tabla muestra solo lo suyo; la ficha del método trae un bloque por tabla", () => {
    const paso = (simbolo: string, evidencia: string, nivel: number, toca: unknown[] = []) => ({ simbolo, evidencia, capa: "datos", nivel, desde: null, toca });
    const col = (nombre: string) => ({ nombre, tipo: "string", nulo: false, pk: false });
    const D = {
      cerebros: [], dependencias: [],
      nodes: [
        { id: "svc:POST:/doc", t: "endpoint", n: "POST /doc" },
        { id: "tabla-usuarios", t: "tabla", n: "Usuarios", at: { columnas: ["id", "nombre", "email", "clave"].map(col) } },
        { id: "tabla-documentos", t: "tabla", n: "Documentos", at: { columnas: ["id", "firmado"].map(col) } },
      ],
      edges: [],
      funcionalidades: [{
        id: "feat-doc",
        recorridos: [{
          endpoint: "svc:POST:/doc",
          pasos: [
            paso("DocsCtrl.run", "repo:docs.ctrl.ts#L1", 0),
            paso("DocsRepo.getUnsigned", "repo:docs.repo.ts#L5", 1, [{ verbo: "lee_de", hasta: "tabla-usuarios", endpoint: null, columnas: ["id", "nombre"] }, { verbo: "lee_de", hasta: "tabla-documentos", endpoint: null, columnas: ["firmado"] }]),
            paso("PermRepo.getAdmins", "repo:perm.repo.ts#L5", 1, [{ verbo: "lee_de", hasta: "tabla-usuarios", endpoint: null, columnas: ["email", "id"] }]),
          ],
        }],
      }],
    };
    const v = vistas(D, false, "svc:POST:/doc") as Vistas;
    const docs = "m:repo:docs.repo.ts#DocsRepo.getUnsigned";
    // La ficha del método: un bloque por tabla con sus columnas y cuántas de las del esquema.
    const fm = v.fichaDe(docs);
    expect(fm).toMatch(/<span class="tz-tbm-tipo"[^>]*>Tabla<\/span><button type="button" class="tz-tbm-nom tz-ir" data-tz-ir="tabla-usuarios"[^>]*>Usuarios<\/button><span class="tz-tbm-n">lee <b>2<\/b> de 4<\/span>/);
    expect(fm).toMatch(/data-tz-ir="tabla-documentos"[^>]*>Documentos<\/button><span class="tz-tbm-n">lee <b>1<\/b> de 2<\/span>/);
    // El esquema siempre a la vista: las suyas primero y resaltadas, el resto después.
    const usuarios = fm.slice(fm.indexOf('data-tz-ir="tabla-usuarios"'), fm.indexOf('data-tz-ir="tabla-documentos"') > fm.indexOf('data-tz-ir="tabla-usuarios"') ? fm.indexOf('data-tz-ir="tabla-documentos"') : undefined);
    expect(Array.from(usuarios.matchAll(/<tr( class="tz-toca")?><td>([a-z_]+)/g), (m) => `${m[2]}${m[1] ? "*" : ""}`)).toEqual(["id*", "nombre*", "email", "clave"]);
    expect(fm).not.toContain("<details");
    // Toda la cadena: Usuarios lee 3 (id, nombre de un método; email del otro).
    expect(v.fichaDe("tabla-usuarios")).toContain("Esta cadena escribe <b>0</b> de 4 columnas · lee <b>3</b>");
    // Filtrada por el repositorio de documentos: solo lo suyo, sin email.
    const tz = (v as any).tz;
    tz.filtro = { tabla: "tabla-usuarios", metodo: docs };
    const ff = v.fichaDe("tabla-usuarios");
    expect(ff).toContain("<code>getUnsigned</code> escribe <b>0</b> de 4 columnas · lee <b>2</b>");
    expect(ff).toContain('class="chip tz-filtro on" data-acc="tz-filtro" data-m="' + docs + '"');
    expect(ff).not.toMatch(/<tr class="tz-toca"><td>email/);
  });

  it("efectos externos: el externo es una columna de la traza, la ficha del método dice qué hace y la del externo quién lo usa", () => {
    const paso = (simbolo: string, evidencia: string, nivel: number, toca: unknown[] = []) => ({ simbolo, evidencia, capa: "servicio", nivel, desde: null, toca });
    const efecto = { categoria: "mail", dependencia: "nodemailer", env: ["SMTP_HOST", "SMTP_USER"], clasificado: true, usos: [{ evidencia: "repo:mail.ts#L83", llamada: "transporter.sendMail" }] };
    const D = {
      cerebros: [], dependencias: [],
      nodes: [
        { id: "svc:POST:/certificados", t: "endpoint", n: "POST /certificados" },
        { id: "ext-smtp-nodemailer", t: "ext", n: "SMTP · nodemailer", o: "parser", at: { efecto } },
      ],
      edges: [],
      funcionalidades: [{
        id: "feat-cert",
        recorridos: [{
          endpoint: "svc:POST:/certificados",
          pasos: [
            paso("CertCtrl.alta", "repo:cert.ctrl.ts#L1", 0),
            paso("MailService.sendOne", "repo:mail.ts#L74", 1, [{ verbo: "llama_a", hasta: "ext-smtp-nodemailer", endpoint: null, llamada: "transporter.sendMail", linea: 83 }]),
            paso("CertRepo.guardar", "repo:cert.repo.ts#L5", 1),
          ],
        }],
      }],
    };
    const v = vistas(D, false, "svc:POST:/certificados") as Vistas;
    const mail = "m:repo:mail.ts#MailService.sendOne";
    // En la traza: una arista del método al externo, con la línea de la llamada.
    expect(v.vistaDiagrama(v.r).aristas.some((a) => a.desde === mail && a.hasta === "ext-smtp-nodemailer")).toBe(true);
    expect((v.r as { aristas: Array<{ desde: string; hasta: string; ev: string }> }).aristas.find((a) => a.hasta === "ext-smtp-nodemailer")!.ev).toBe("repo:mail.ts#L83");
    const fm = v.fichaDe(mail);
    expect(fm).toContain("Efectos externos");
    expect(fm).toMatch(/envía mail por <button[^>]*data-tz-ir="ext-smtp-nodemailer"[^>]*>SMTP · nodemailer<\/button> · L83 <code>transporter.sendMail<\/code>/);
    expect(fm).toContain('data-acc="tz-codigo-ev" data-ev="repo:mail.ts#L83"');
    // No toca tablas, pero no es un vacío: lo que hace va al externo.
    expect(fm).toContain("no toca tablas (en su recorrido); lo que hace va a los sistemas externos de arriba");
    // Un método que no hace nada detectable lo dice.
    const repo = v.fichaDe("m:repo:cert.repo.ts#CertRepo.guardar");
    expect(repo).toContain("ninguno detectado");
    expect(repo).toContain("no toca tablas ni llama a sistemas externos");
    // La ficha del externo: qué es, su configuración y quién lo usa.
    const fe = v.fichaDe("ext-smtp-nodemailer");
    expect(fe).toContain('<span class="chip">Mail</span> <code>nodemailer</code>');
    expect(fe).toContain("<code>SMTP_HOST</code> <code>SMTP_USER</code>");
    expect(fe).toContain('data-tz-ir="' + mail + '"');
    expect(fe).toContain("generado por el índice");
  });

  it("fuera de una traza, la ficha de la tabla queda como siempre: sin resumen ni marcas", () => {
    const D = {
      cerebros: [], dependencias: [],
      nodes: [
        { id: "svc:GET:/x", t: "endpoint", n: "GET /x" },
        { id: "tabla-x", t: "tabla", n: "x", at: { columnas: [{ nombre: "id", tipo: "number", nulo: false, pk: true }] } },
      ],
      edges: [{ s: "svc:GET:/x", h: "tabla-x", v: "lee_de", ev: "repo:x.ts#L4", p: null, col: ["id"] }],
    };
    const dentro = vistas(D, false, "svc:GET:/x").fichaDe("tabla-x");
    expect(dentro).toContain("En esta cadena");
    expect(dentro).toContain('class="tz-toca"');
    // La misma tabla abierta desde el mapa, sin estar en la cadena puesta (otro origen): como siempre.
    const D2 = { ...D, nodes: [...D.nodes, { id: "svc:GET:/y", t: "endpoint", n: "GET /y" }] };
    const fuera = vistas(D2, false, "svc:GET:/y", { "tabla-x": { tipo: "tabla", nombre: "x", c: 0 } }).fichaDe("tabla-x");
    expect(fuera).toContain("Columnas");
    expect(fuera).not.toContain("En esta cadena");
    expect(fuera).not.toContain("tz-toca");
    expect(fuera).not.toContain("<th>cadena</th>");
    // Quién la lee sigue mostrando las columnas de cada pieza, si se conocen.
    expect(fuera).toContain("<small>id</small>");
  });

  it("ficha única: la misma, con las mismas secciones y en el mismo orden, en el mapa (sin traza) y en la traza", () => {
    const D = {
      cerebros: [], dependencias: [],
      nodes: [
        { id: "svc:GET:/x", t: "endpoint", n: "GET /x", at: { metodo: "GET", ruta: "/x", evidencia: "repo:x.ts#L2" } },
        { id: "tabla-x", t: "tabla", n: "x", at: { columnas: [{ nombre: "id", tipo: "number", nulo: false, pk: true }] } },
      ],
      edges: [{ s: "svc:GET:/x", h: "tabla-x", v: "lee_de", ev: "repo:x.ts#L4", p: null, col: ["id"] }],
    };
    const by = { "svc:GET:/x": { tipo: "endpoint", nombre: "GET /x", c: 0 }, "tabla-x": { tipo: "tabla", nombre: "x", c: 0 } };
    const orden = ["Qué es", "Dónde vive", "Confianza", "Si cambia", "Conexiones", "Acciones"];
    const secciones = (h: string) => [...h.matchAll(/<h4 class="tz-sec">([^<]+)<\/h4>/g)].map((m) => m[1]);
    const mapa = vistas(D, false, "svc:GET:/x", by, true);
    const traza = vistas(D, false, "svc:GET:/x", by);
    for (const id of ["svc:GET:/x", "tabla-x"]) {
      expect(secciones(mapa.fichaDe(id))).toEqual(orden);
      expect(secciones(traza.fichaDe(id))).toEqual(orden);
    }
    const fm = mapa.fichaDe("tabla-x");
    // Sin traza: lo de la cadena no aparece, el cuerpo por tipo sí, y se cierra como el detalle del mapa.
    expect(fm).toContain("Columnas");
    expect(fm).not.toContain("En esta cadena");
    expect(fm).not.toContain("Trazar desde acá");
    expect(fm).toContain('data-acc="close"');
    // «Qué es» va arriba de la fidelidad, y las conexiones que no se pueden contar dicen por qué.
    expect(fm.indexOf("Columnas")).toBeLessThan(fm.indexOf("Fidelidad"));
    expect(fm).toContain("Las conexiones se cuentan en el mapa 3D");
    // Los enlaces sueltos de antes no están: los cubren las secciones.
    expect(fm).not.toContain("Ficha técnica");
    expect(fm).not.toContain("¿Qué se ve afectado si cambia?");
    // Las piezas que nombra se eligen en el mapa (data-pick); en la traza, dentro de la cadena (data-tz-ir).
    expect(mapa.fichaDe("svc:GET:/x")).not.toContain("data-tz-ir");
    const ft = traza.fichaDe("tabla-x");
    expect(ft).toContain("En esta cadena");
    expect(ft).toContain("Trazar desde acá");
    expect(ft).toContain('data-acc="tz-ficha-cerrar"');
  });

  it("camino de error y envoltura: insignias en la caja, tira en el endpoint y la ficha de cada pieza, sin flechas", () => {
    const paso = (simbolo: string, archivo: string, nivel: number, extra: Record<string, unknown> = {}) => ({ simbolo, evidencia: `repo:${archivo}#L1`, capa: "logica", nivel, desde: null, toca: [], ...extra });
    const envuelve = [
      { nombre: "cors", rol: "cors", alcance: "global", evidencia: "repo:app.ts#L3" },
      { nombre: "isAuthed", rol: "guarda", alcance: "grupo", evidencia: "repo:trpc.ts#L84", simbolo: "repo:trpc.ts#protectedProcedure" },
      { nombre: "input", rol: "validacion", alcance: "ruta", evidencia: "repo:ctrl.ts#L9" },
    ];
    const D = {
      cerebros: [], dependencias: [],
      nodes: [
        { id: "svc:POST:/x", t: "endpoint", n: "POST /x", at: { metodo: "POST", ruta: "/x", envuelve } },
        { id: "svc:GET:/y", t: "endpoint", n: "GET /y", at: { metodo: "GET", ruta: "/y" } },
        { id: "tabla-a", t: "tabla", n: "a" },
      ],
      edges: [],
      // El índice de código, para que la ficha del manejador encuentre la línea donde se declara.
      codigo: { archivos: [["repo:err.ts", [["ErrAdapter.adapt", "metodo", 5]]], ["repo:svc.ts", [["Svc.run", "metodo", 1]]]], llaman: [], usan: [] },
      funcionalidades: [{
        id: "feat-x",
        recorridos: [{
          endpoint: "svc:POST:/x",
          pasos: [
            paso("Ctrl.run", "ctrl.ts", 0),
            paso("Svc.run", "svc.ts", 1, { siFalla: [{ simbolo: "ErrAdapter.adapt", archivo: "repo:err.ts", evidencia: "repo:svc.ts#L7", rol: "manejo_errores" }], toca: [{ verbo: "lee_de", hasta: "tabla-a", endpoint: null }] }),
          ],
        }],
      }],
    };
    const v = vistas(D, false, "svc:POST:/x");
    const ep = "svc:POST:/x", svc = "m:repo:svc.ts#Svc.run", adapt = "m:repo:err.ts#ErrAdapter.adapt";
    // La tira: las piezas en orden, cada una con su clave (nombre y dónde se registra).
    const tira = v.tiraDe(ep)!;
    expect(tira.chips.map((c) => c.w.nombre)).toEqual(["cors", "isAuthed", "input"]);
    expect(tira.chips[1]!.clave).toBe("w:isAuthed@repo:trpc.ts#L84");
    expect(tira.mas).toBeNull();
    expect(v.tiraDe("svc:GET:/y")).toBeNull();
    // La caja del endpoint crece para la tira; las demás no.
    const vd = v.vistaDiagrama(v.r);
    const M = v.acomodarDiagrama(vd);
    expect(M.pos[ep]!.h).toBeGreaterThan(46);
    expect(M.pos[svc]!.h).toBe(46);
    // El camino de error no es una caja ni una flecha: es una insignia en la caja del método que lo llama.
    expect(Object.keys(M.pos)).not.toContain(adapt);
    expect(vd.aristas.some((a) => a.hasta === adapt)).toBe(false);
    const mc = v.marcasDiagrama(v.r, vd);
    expect(mc.insignias[svc]).toEqual([expect.objectContaining({ clave: adapt, nombre: "ErrAdapter.adapt", falla: true })]);
    // La ficha del endpoint: «Envoltura» en orden, con su rol, alcance y evidencia, y cada pieza se puede abrir.
    const fe = v.fichaDe(ep);
    expect(fe).toContain("Envoltura");
    expect(fe.indexOf("cors")).toBeLessThan(fe.indexOf("isAuthed"));
    expect(fe.indexOf("isAuthed")).toBeLessThan(fe.indexOf(">input<"));
    expect(fe).toContain("guarda");
    expect(fe).toContain('data-tz-ir="w:isAuthed@repo:trpc.ts#L84"');
    expect(fe).toContain("su handler");
    // Un endpoint sin envoltura lo dice y dice por qué.
    expect(vistas(D, false, "svc:GET:/y").fichaDe("svc:GET:/y")).toContain("Ninguna registrada");
    // El método: «Si falla» con su llamada y la línea.
    const fm = v.fichaDe(svc);
    expect(fm).toContain("Si falla");
    expect(fm).toContain('data-tz-ir="' + adapt + '"');
    expect(fm).toContain("L7");
    // El manejador, que no es paso de nada: tiene ficha, dice por qué no está en el flujo y quién lo usa si falla.
    const fa = v.fichaDe(adapt);
    expect(fa).toContain("No es un paso de ningún recorrido");
    expect(fa).toContain("La usan si falla 1 pieza");
    expect(fa).toContain("manejo de errores");
    expect(fa).toContain("repo:err.ts#L5");
    // Una pieza de envoltura: su rol, su alcance, su código y a cuántos endpoints envuelve, plegado con la cifra.
    const fw = v.fichaDe("w:isAuthed@repo:trpc.ts#L84");
    expect(fw).toContain("Envoltura · guarda");
    expect(fw).toContain("Envuelve a 1 endpoint");
    expect(fw).toContain('data-tz-ir="m:repo:trpc.ts#protectedProcedure"');
    expect(v.fichaDe("w:cors@repo:app.ts#L3")).toContain("de afuera del repo");
    // El código de la envoltura (protectedProcedure) también tiene ficha, con «Envuelve a».
    expect(v.fichaDe("m:repo:trpc.ts#protectedProcedure")).toContain("Envuelve a 1 endpoint");
  });

  it("con varios cerebros, el manejador de un camino de error tiene un solo id aunque su archivo llegue con prefijo", () => {
    // La página de varios cerebros le pone prefijo a todo texto que es el id de un nodo: también al archivo del manejador.
    const paso = (archivo: string) => ({ simbolo: "Svc.run", evidencia: "repo:svc.ts#L1", capa: "logica", nivel: 0, desde: null, toca: [], siFalla: [{ simbolo: "Err.adapt", archivo, evidencia: "repo:svc.ts#L7", rol: "manejo_errores" }] });
    const red = redDeFlujo({ multi: true, nodos: [{ id: "api/svc:POST:/x", tipo: "endpoint", c: 0, nombre: "POST /x" }, { id: "api/svc:POST:/y", tipo: "endpoint", c: 0, nombre: "POST /y" }],
      aristas: [], fichas: [{ id: "api/feat-x", recorridos: [{ endpoint: "api/svc:POST:/x", pasos: [paso("api/repo:err.ts")] }, { endpoint: "api/svc:POST:/y", pasos: [paso("repo:err.ts")] }] }] as never });
    expect(Object.keys(red.fallaDe)).toEqual(["m:api/repo:err.ts#Err.adapt"]);
    expect(red.fallaDe["m:api/repo:err.ts#Err.adapt"]!.archivo).toBe("api/repo:err.ts");
  });

  it("una tira larga se recorta con «+N» al final, en orden y sin salirse de la caja", () => {
    const envuelve = Array.from({ length: 10 }, (_, i) => ({ nombre: "middlewareNumero" + i, rol: "middleware", alcance: "global", evidencia: `repo:app.ts#L${i + 1}` }));
    const v = vistas({ cerebros: [], dependencias: [], nodes: [{ id: "e", t: "endpoint", n: "e", at: { envuelve } }], edges: [] }, false, "e");
    const t = v.tiraDe("e")!;
    expect(t.total).toBe(10);
    expect(t.filas).toBe(2);
    expect(t.mas).not.toBeNull();
    expect([...t.chips.map((c) => c.w.nombre), ...t.mas!.fuera.map((w) => w.nombre)]).toEqual(envuelve.map((w) => w.nombre));
    expect(t.mas!.txt).toBe("+" + t.mas!.fuera.length);
    for (const c of [...t.chips, t.mas!]) expect(c.x + c.ancho).toBeLessThanOrEqual(206 - 20);
  });

  it("con los datos de la página de un ejemplo real, cada pieza de la cadena tiene ficha", async () => {
    const D = datos(renderViewer(await graph()));
    const ep = D.nodes.find((n: any) => n.t === "endpoint" && D.edges.some((e: any) => e.s === n.id && (e.v === "lee_de" || e.v === "escribe_en")));
    const v = vistas(D, false, ep.id);
    const red = redDeFlujo({ nodos: D.nodes.map((n: any) => ({ id: n.id, tipo: n.t, c: 0, nombre: n.n })), aristas: D.edges, fichas: D.funcionalidades || [] });
    for (const x of trazabilidad(red, ep.id)!.nodos) expect(v.fichaDe(x.id)).toContain('class="m3-caja tz-ficha"');
  });
});
