import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { aristasFinas } from "../src/finas.js";
import {
  BUDGET_MCP,
  compile,
  ConsultaError,
  contextoDeSalidas,
  crearRecorredor,
  leerEntradas,
  paginar,
  stringifyCompact,
  trazabilidadDe,
  type Contexto,
  type Contrato,
  type EstructuraArchivo,
  type Graph,
  type GraphNode,
} from "../src/index.js";

const FIXTURE = resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/checkout");
const tokensDe = (v: unknown) => Math.ceil(stringifyCompact(v).length / 4);

describe("respuestas por páginas (dec. 262)", () => {
  const grande = () => ({
    origen: "x",
    resumen: { piezas: 3000 },
    cadena: Array.from({ length: 3000 }, (_, i) => ({ id: `m:repo:a${i}.ts#Clase.metodo${i}`, ev: `repo:a${i}.ts#L${i + 1}`, capa: "service/method" })),
    aristas: Array.from({ length: 1200 }, (_, i) => ({ desde: `a${i}`, hasta: `b${i}`, verbo: "llama_a" })),
    huecos: [{ en: "a", texto: "sin_resolver:x", ev: null }],
  });

  it("una respuesta que entra va tal cual, sin cabecera", () => {
    const r = { a: [1, 2, 3], b: "x" };
    expect(paginar(r, undefined)).toBe(r);
    expect(paginar(r, 10)).toBe(r);
  });

  it("una grande se reparte: cada página entra en el presupuesto y entre todas está todo, sin repetir", () => {
    const r = grande();
    expect(tokensDe(r)).toBeGreaterThan(BUDGET_MCP);
    const p1 = paginar(r, undefined) as ReturnType<typeof grande> & { _paginacion: { paginas: number; porPagina: number; listas: Record<string, { total: number; enEstaPagina: string | null }>; siguiente: string | null } };
    expect(tokensDe(p1)).toBeLessThanOrEqual(BUDGET_MCP);
    const { paginas } = p1._paginacion;
    expect(paginas).toBeGreaterThan(1);
    expect(p1._paginacion.listas["cadena"]!.total).toBe(3000);
    expect(p1._paginacion.listas["aristas"]!.total).toBe(1200);
    expect(p1._paginacion.siguiente).toMatch(/pagina: 2/);
    // Lo suelto (resumen) va en todas; las listas se reparten.
    const cadena: unknown[] = [], aristas: unknown[] = [];
    for (let i = 1; i <= paginas; i++) {
      const p = paginar(r, undefined, i) as typeof p1;
      expect(tokensDe(p)).toBeLessThanOrEqual(BUDGET_MCP);
      expect(p.resumen).toEqual({ piezas: 3000 });
      cadena.push(...p.cadena);
      aristas.push(...p.aristas);
    }
    expect(cadena).toEqual(r.cadena);
    expect(aristas).toEqual(r.aristas);
    // La cabecera va al frente al serializar (las claves se ordenan y `_` va antes que las letras).
    expect(stringifyCompact(p1).startsWith('{"_paginacion"')).toBe(true);
  });

  it("budget_tokens elige el tamaño de página; null devuelve todo junto; una página que no existe es un error claro", () => {
    const r = grande();
    const chica = paginar(r, 2000) as { _paginacion: { paginas: number } };
    const media = paginar(r, 8000) as { _paginacion: { paginas: number } };
    expect(chica._paginacion.paginas).toBeGreaterThan(media._paginacion.paginas);
    expect(paginar(r, null)).toBe(r);
    expect(() => paginar(r, 2000, 10_000)).toThrow(ConsultaError);
    expect(() => paginar({ a: 1 }, undefined, 2)).toThrow(ConsultaError);
  });

  it("si un solo elemento no entra, la página lo trae entero y lo dice", () => {
    const r = { items: [{ texto: "x".repeat(4000) }, { texto: "y".repeat(4000) }] };
    const p = paginar(r, 100) as { items: unknown[]; _paginacion: { excede?: string; paginas: number } };
    expect(p.items).toHaveLength(1);
    expect(p._paginacion.paginas).toBe(2);
    expect(p._paginacion.excede).toMatch(/does not fit/);
  });
});

describe("el camino de error se recorre y sus tablas cuentan (dec. 265)", () => {
  // `Servicio.crear` intenta insertar y, si falla por duplicado, busca el existente: el «buscar o crear».
  const estructura = (): Map<string, EstructuraArchivo> =>
    new Map([
      [
        "repo-a:src/servicio.ts",
        {
          simbolos: [{ nombre: "Servicio.crear", tipo: "metodo", linea: 1, fin: 10 }],
          importa: [],
          invoca: [
            { desde: "Servicio.crear", archivo: "src/repositorio.ts", simbolo: "Repositorio.insertar", linea: 3 },
            { desde: "Servicio.crear", archivo: "src/repositorio.ts", simbolo: "Repositorio.buscarExistente", linea: 6, siFalla: true },
          ],
        },
      ],
      [
        "repo-a:src/repositorio.ts",
        {
          simbolos: [
            { nombre: "Repositorio.insertar", tipo: "metodo", linea: 1, fin: 3 },
            { nombre: "Repositorio.buscarExistente", tipo: "metodo", linea: 4, fin: 6 },
          ],
          importa: [],
          invoca: [],
        },
      ],
    ]) as unknown as Map<string, EstructuraArchivo>;
  const accesos = [
    { dato: null, desde: "svc-a", endpoint: null, evidencia: "repo-a:src/repositorio.ts#L2", hasta: "tabla-pagos", origen: "parser", verbo: "escribe_en" },
    { dato: null, desde: "svc-a", endpoint: null, evidencia: "repo-a:src/repositorio.ts#L5", hasta: "tabla-pagos-previos", origen: "parser", verbo: "lee_de" },
  ];

  it("el recorrido sigue lo que se llama en el catch, marcado soloSiFalla, con lo que toca", () => {
    const graph = { nodes: [], edges: [] } as unknown as Graph;
    const { pasos } = crearRecorredor(graph, estructura(), accesos).desdeSimbolo("repo-a:src/servicio.ts", "Servicio.crear");
    expect(pasos.map((p) => [p.nivel, p.simbolo, p.toca.map((t) => `${t.verbo} ${t.hasta}`).join(","), p.soloSiFalla ?? false])).toEqual([
      [0, "Servicio.crear", "", false],
      [1, "Repositorio.insertar", "escribe_en tabla-pagos", false],
      [1, "Repositorio.buscarExistente", "lee_de tabla-pagos-previos", true],
    ]);
    // El paso de arriba lo sigue anotando (el visor lo muestra como insignia).
    expect(pasos[0]!.siFalla?.map((f) => f.simbolo)).toEqual(["Repositorio.buscarExistente"]);
  });

  it("al compilar, el endpoint queda relacionado con la tabla del camino de error (impacto la ve)", () => {
    const nodo = (id: string, tipo: GraphNode["tipo"], atributos: Record<string, unknown> = {}): GraphNode => ({ actualizado: null, aliases: [], atributos, estado: "vigente", id, nombre: id, origen: "parser", pagina: null, resumen: null, tecnologia: [], tipo, verificado: null });
    const graph: Graph = {
      version: 1,
      nodes: [nodo("svc-a", "svc"), nodo("svc-a:POST:/pagos", "endpoint", { evidencia: "repo-a:src/servicio.ts#L1" }), nodo("tabla-pagos", "tabla"), nodo("tabla-pagos-previos", "tabla")],
      edges: [],
    };
    const finas = aristasFinas(graph, [], accesos as never, estructura(), []);
    const deEndpoint = finas.filter((e) => e.desde === "svc-a:POST:/pagos").map((e) => `${e.verbo} ${e.hasta}`).sort();
    expect(deEndpoint).toEqual(["escribe_en tabla-pagos", "lee_de tabla-pagos-previos"]);
  });

  it("al compilar, un recorrido largo y hondo no pierde relaciones con tablas (sin el tope de 200 pasos y 12 niveles, dec. 264)", () => {
    // Una cadena de 40 niveles con 300 métodos al costado; la tabla está al final.
    const simbolos = [], invoca = [];
    for (let i = 0; i < 40; i++) {
      simbolos.push({ nombre: `C.n${i}`, tipo: "metodo", linea: i * 10 + 1, fin: i * 10 + 9 });
      if (i < 39) invoca.push({ desde: `C.n${i}`, archivo: "src/c.ts", simbolo: `C.n${i + 1}`, linea: i * 10 + 2 });
    }
    for (let j = 0; j < 300; j++) {
      simbolos.push({ nombre: `C.lado${j}`, tipo: "metodo", linea: 1000 + j * 10, fin: 1000 + j * 10 + 5 });
      invoca.push({ desde: "C.n0", archivo: "src/c.ts", simbolo: `C.lado${j}`, linea: 3 });
    }
    const est = new Map([["repo-a:src/c.ts", { simbolos, importa: [], invoca }]]) as unknown as Map<string, EstructuraArchivo>;
    const acceso = [{ dato: null, desde: "svc-a", endpoint: null, evidencia: "repo-a:src/c.ts#L392", hasta: "tabla-final", origen: "parser", verbo: "escribe_en" }];
    const nodo = (id: string, tipo: GraphNode["tipo"], atributos: Record<string, unknown> = {}): GraphNode => ({ actualizado: null, aliases: [], atributos, estado: "vigente", id, nombre: id, origen: "parser", pagina: null, resumen: null, tecnologia: [], tipo, verificado: null });
    const graph: Graph = { version: 1, nodes: [nodo("svc-a", "svc"), nodo("svc-a:GET:/x", "endpoint", { evidencia: "repo-a:src/c.ts#L1" }), nodo("tabla-final", "tabla")], edges: [] };
    const finas = aristasFinas(graph, [], acceso as never, est, []);
    expect(finas.some((e) => e.desde === "svc-a:GET:/x" && e.hasta === "tabla-final" && e.verbo === "escribe_en")).toBe(true);
  });
});

describe("trazabilidad por MCP con los huecos del índice (dec. 263)", () => {
  let ctx: Contexto;
  beforeAll(async () => {
    const base = await leerEntradas(FIXTURE);
    const extraccion = JSON.stringify({
      aristas: [{ dato: "Pago", desde: "svc-bff", endpoint: null, evidencia: "repo-tienda:apps/bff/src/routes/checkout.ts#L16", hasta: "tabla-pagos", origen: "parser", verbo: "escribe_en" }],
      pendientes: [{ candidatos: [], desde: "svc-bff", evidencia: "repo-tienda:apps/bff/src/routes/checkout.ts#L15", motivo: "base dinámica y ningún endpoint conocido coincide con POST /externo", objetivo: null, referencia: "POST ${base}/externo", verbo: "llama_a" }],
      repo: "repo-tienda",
      servicios: [],
    });
    // Una llamada que el índice no pudo resolver dentro del método que atiende el endpoint.
    const archivos = base.archivos.map((a) => {
      const j = JSON.parse(a.contenido) as { archivos: Array<{ ruta: string; sinResolver?: unknown[] }> };
      const ruta = j.archivos.find((x) => x.ruta === "apps/bff/src/routes/checkout.ts");
      if (!ruta) return a;
      ruta.sinResolver = [{ desde: "postCheckout", linea: 17, llamada: "this.repo.guardarAlgo()", motivo: "receptor sin tipo" }];
      return { ...a, contenido: JSON.stringify(j) };
    });
    // La funcionalidad con su código: así el endpoint tiene recorrido (los pasos del método que lo atiende).
    const paginas = base.paginas.map((p) => (p.ruta === "product/feat-checkout.md" ? { ...p, contenido: p.contenido.replace("verificado: 2026-11-15\n", "verificado: 2026-11-15\ncodigo:\n  - repo-tienda:apps/bff/src\n") } : p));
    const entradas = { ...base, paginas, archivos, extracciones: [{ ruta: "_build/extraction/repo-tienda.json", contenido: extraccion }] };
    const contratos = base.contratos.map((c) => JSON.parse(c.contenido) as Contrato);
    ctx = contextoDeSalidas(compile(entradas), contratos, { archivos: archivos.map((a) => a.contenido), extracciones: [extraccion] });
  });

  it("la cadena de un endpoint dice dónde no pudo seguir: la llamada sin resolver y el HTTP sin endpoint", () => {
    const t = trazabilidadDe(ctx, { nodo: "svc-bff:POST:/checkout" });
    const textos = t.huecos.map((h) => h.texto);
    expect(textos).toContain("sin_resolver:this.repo.guardarAlgo() (receptor sin tipo)");
    expect(textos.some((x) => x.startsWith("sin_resolver:POST ${base}/externo"))).toBe(true);
    expect(t.resumen.huecosPorTipo?.["sin_resolver"]).toBeGreaterThanOrEqual(2);
    expect(t.resumen.piezas).toBe(t.cadena.length);
  });

  it("con varios cerebros, una llamada que atiende otro cerebro es un hueco otro_cerebro con el endpoint", () => {
    const t = trazabilidadDe(ctx, { nodo: "svc-bff:POST:/checkout" }, { salientes: new Map([["repo-tienda:apps/bff/src/routes/checkout.ts#L15", { cerebro: "pagos", endpoint: "svc-pagos:POST:/externo" }]]) });
    expect(t.huecos.map((h) => h.texto)).toContain("otro_cerebro:pagos/svc-pagos:POST:/externo (POST ${base}/externo; query it with cerebro: pagos)");
  });
});
