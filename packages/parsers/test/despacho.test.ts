import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { AVISO_DESPACHO, cargarContexto, cobertura, compileDir, fidelidad, quienLlama, recorrido, type Contexto } from "@flowbrain/core";
import { escribirIndex, indexar } from "../src/index.js";

/**
 * Ejecutores genéricos y despacho dinámico: una llamada sobre un parámetro tipado con una interfaz con varias
 * implementaciones (`useCase.execute()`, `handler.handle()`, un mediator) no abre el recorrido a todas: cada endpoint
 * baja solo por la que le pasa su llamador. Un fixture sintético por variante en `fixtures/despacho/<variante>`: TS y
 * PHP los lee el parser; Java/Spring, C#/MediatR, Python y Go, un extractor del proyecto
 * (`fixtures/despacho/extractores/<variante>.mjs`) con `despacho` y `liga`.
 */
const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FX = (v: string) => join(RAIZ, "fixtures/despacho", v);
const pagina = (id: string, tipo: string, extra: string[] = []) => ["---", `id: ${id}`, `tipo: ${tipo}`, `nombre: ${id}`, `resumen: ${id}.`, ...extra, "---", `# ${id}`].join("\n") + "\n";

const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

async function montar(v: string, tablasDelBrain: string[], extractor = false): Promise<Contexto> {
  const brain = await mkdtemp(join(tmpdir(), `brain-despacho-${v}-`));
  dirs.push(brain);
  const repo = `repo-${v}`;
  await mkdir(join(brain, "technology"), { recursive: true });
  await writeFile(join(brain, "technology", `${repo}.md`), pagina(repo, "repo"));
  await writeFile(join(brain, "technology", "svc-api.md"), pagina("svc-api", "svc", [`vive_en: [${repo}]`]));
  for (const t of tablasDelBrain) await writeFile(join(brain, "technology", `tabla-${t.toLowerCase()}.md`), ["---", `id: tabla-${t.toLowerCase()}`, "tipo: tabla", `nombre: ${t}`, `resumen: ${t}.`, "---", `# ${t}`].join("\n") + "\n");
  if (extractor) {
    await mkdir(join(brain, "extractors", repo), { recursive: true });
    await copyFile(join(RAIZ, "fixtures/despacho/extractores", `${v}.mjs`), join(brain, "extractors", repo, `${v}.mjs`));
  }
  await escribirIndex(brain, await indexar(FX(v), brain, { extractores: { aprobar: true } }));
  await compileDir(brain);
  return cargarContexto(brain);
}

/** Los pasos de un endpoint como `nivel símbolo [toca] (aviso)`. */
function pasos(ctx: Contexto, endpoint: string): string[] {
  const r = recorrido(ctx, { desde: endpoint, budget_tokens: null }) as { pasos: Array<{ n: number; simbolo: string; toca?: string[]; aviso?: string }> };
  return r.pasos.map((p) => `${"  ".repeat(p.n)}${p.simbolo}${p.toca ? ` [${p.toca.join(", ")}]` : ""}${p.aviso ? " (aviso)" : ""}`);
}
const tablas = (ps: string[]) => [...new Set(ps.flatMap((p) => [...p.matchAll(/(?:lee_de|escribe_en) ([\w-]+)/g)].map((m) => m[1]!)))].sort();

describe("TS: ejecutor genérico por sitio de llamada (fixtures/despacho/ts-ejecutor)", async () => {
  const ctx = await montar("ts-ejecutor", ["Pedido", "Sesion", "Auditoria"]);

  it("con el caso adentro de un objeto (`ejecutar({ caso: this._crear })`): baja solo a CrearPedido", () => {
    const ps = pasos(ctx, "POST /pedidos");
    expect(ps.map((p) => p.trim().split(" ")[0])).toEqual(["crearPedido", "PedidosServicio.crear", "ejecutar", "CrearPedido.execute"]);
    expect(tablas(ps)).toEqual(["tabla-pedido"]);
  });

  it("subiendo por el ejecutor (quien_llama): solo los llamadores que le pasan ese caso (dec. 259)", () => {
    const q = quienLlama(ctx, { simbolo: "CrearPedido.execute", profundidad: 6 }) as unknown as { endpoints: string[]; llamadas: Array<{ quien: string }> };
    // `POST /casos/{tipo}` despacha por una variable sin resolver (`?`): puede ser CrearPedido, así que se sigue.
    expect(q.endpoints).toEqual(["svc-api:POST:/casos/{tipo}", "svc-api:POST:/pedidos"]);
    expect(q.llamadas.some((l) => /cerrar|auditar/i.test(l.quien))).toBe(false);
  });

  it("posicional (`correr(this._cerrar, x)`): solo CerrarSesion", () => {
    const ps = pasos(ctx, "DELETE /sesiones/{id}");
    expect(ps.some((p) => p.includes("CerrarSesion.execute"))).toBe(true);
    expect(ps.some((p) => p.includes("CrearPedido.execute") || p.includes("Auditar.execute"))).toBe(false);
    expect(tablas(ps)).toEqual(["tabla-sesion"]);
  });

  it("un ejecutor que pasa su parámetro a otro (`conLog(new Auditar())` → `ejecutar({ caso })`): la ligadura se encadena", () => {
    const ps = pasos(ctx, "POST /auditoria");
    expect(ps.map((p) => p.trim().split(" ")[0])).toEqual(["auditar", "PedidosServicio.auditar", "Auditar", "conLog", "ejecutar", "Auditar.execute"]);
    expect(tablas(ps)).toEqual(["tabla-auditoria"]);
  });

  it("un bus de comandos (`bus.execute(new ArchivarPedido())`): va al manejador registrado para ese mensaje", () => {
    const ps = pasos(ctx, "POST /pedidos/{id}/archivar");
    expect(ps.some((p) => p.includes("ArchivarPedidoHandler.execute"))).toBe(true);
    expect(tablas(ps)).toEqual(["tabla-pedido"]);
  });

  it("una variable local que no se puede resolver: un paso con aviso y los candidatos, sin abrir ninguno", () => {
    const r = recorrido(ctx, { desde: "POST /casos/{tipo}", budget_tokens: null }) as { pasos: Array<{ simbolo: string; aviso?: string }> };
    const aviso = r.pasos.find((p) => p.aviso?.startsWith(AVISO_DESPACHO));
    expect(aviso?.simbolo).toBe("CasoDeUso.execute");
    expect(aviso?.aviso).toContain("3 implementations (Auditar.execute, CerrarSesion.execute, CrearPedido.execute)");
    expect(r.pasos.some((p) => /^(CrearPedido|CerrarSesion|Auditar)\.execute$/.test(p.simbolo))).toBe(false);
  });

  it("recorrido del ejecutor solo (sin saber quién lo llama): aviso en vez de abanico", () => {
    const r = recorrido(ctx, { desde: "ejecutar", budget_tokens: null }) as { pasos: Array<{ simbolo: string; aviso?: string }> };
    expect(r.pasos.filter((p) => p.aviso?.startsWith(AVISO_DESPACHO)).map((p) => p.simbolo)).toEqual(["CasoDeUso.execute"]);
    expect(r.pasos.some((p) => p.simbolo === "CrearPedido.execute")).toBe(false);
  });

  it("las relaciones del grafo endpoint → tabla salen del recorrido resuelto: sin tablas ajenas", () => {
    const de = (ep: string) => ctx.graph.edges.filter((e) => e.desde === `svc-api:${ep}` && (e.verbo === "lee_de" || e.verbo === "escribe_en")).map((e) => e.hasta).sort();
    expect(de("POST:/pedidos")).toEqual(["tabla-pedido"]);
    expect(de("DELETE:/sesiones/{id}")).toEqual(["tabla-sesion"]);
    expect(de("POST:/casos/{tipo}")).toEqual([]);
  });

  it("cobertura y fidelidad informan el despacho sin resolver como hueco (solo el de la variable local)", () => {
    const c = cobertura(ctx);
    expect(c.despachos.total).toBe(3);
    expect(c.despachos.sinResolver).toBe(1);
    expect(c.despachos.ejemplos[0]).toContain("PedidosServicio.porTipo: caso.execute (3 implementations, unresolved variable)");
    expect(c.avisos.some((a) => a.includes("dynamic dispatches unresolved"))).toBe(true);
    const f = fidelidad(ctx, { archivo: "src/servicios.ts" }) as { archivos?: Array<{ faltas: string[]; tareas: Array<{ resuelve: string; hacer: string }> }>; faltas?: string[]; tareas?: Array<{ resuelve: string; hacer: string }> };
    const a = f.archivos?.[0] ?? (f as { faltas: string[]; tareas: Array<{ resuelve: string; hacer: string }> });
    expect(a.faltas.some((x) => x.includes("unresolved dynamic dispatch"))).toBe(true);
    expect(a.tareas.find((t) => t.hacer.includes("liga"))?.resuelve).toBe("agente");
    // El ejecutor, ligado en todos sus llamadores, no es un hueco.
    const ej = fidelidad(ctx, { archivo: "src/ejecutor.ts" }) as { faltas?: string[]; archivos?: Array<{ faltas: string[] }> };
    expect((ej.archivos?.[0] ?? ej).faltas ?? []).toEqual([]);
  });
});

describe("PHP: el ejecutor recibe la interfaz por parámetro (fixtures/despacho/php-ejecutor)", async () => {
  const ctx = await montar("php-ejecutor", ["pedidos", "sesiones"]);

  it("cada endpoint baja solo por el caso que le pasa su controlador", () => {
    const crear = pasos(ctx, "POST /pedidos");
    expect(crear.map((p) => p.trim().split(" ")[0])).toEqual(["PedidosController.crear", "Ejecutor.correr", "CrearPedido.ejecutar"]);
    expect(tablas(crear)).toEqual(["tabla-pedidos"]);
    const cerrar = pasos(ctx, "DELETE /sesiones/{id}");
    expect(cerrar.some((p) => p.includes("CrearPedido.ejecutar"))).toBe(false);
    expect(tablas(cerrar)).toEqual(["tabla-sesiones"]);
    expect((quienLlama(ctx, { simbolo: "CrearPedido.ejecutar", profundidad: 6 }) as unknown as { endpoints: string[] }).endpoints).toEqual(["svc-api:POST:/pedidos"]);
  });
});

/** Lenguajes que el motor lee por un extractor del proyecto: el extractor declara el despacho y las ligaduras. */
const POR_EXTRACTOR: Array<{ v: string; titulo: string; uno: [string, string, string]; otro: [string, string, string] }> = [
  { v: "java-spring", titulo: "Java/Spring: UseCaseExecutor.run(UseCase useCase, …)", uno: ["POST /orders", "CreateOrder.execute", "tabla-orders"], otro: ["DELETE /sessions/{id}", "CloseSession.execute", "tabla-sessions"] },
  { v: "csharp-mediatr", titulo: "C#/MediatR: _mediator.Send(new CreateOrderCommand()) va a su IRequestHandler", uno: ["POST /orders", "CreateOrderHandler.Handle", "tabla-orders"], otro: ["DELETE /sessions/{id}", "CloseSessionHandler.Handle", "tabla-sessions"] },
  { v: "python-handlers", titulo: "Python: run(handler: Handler, …) con handler.handle()", uno: ["POST /orders", "CreateOrder.handle", "tabla-orders"], otro: ["DELETE /sessions/{id}", "CloseSession.handle", "tabla-sessions"] },
  { v: "go-interfaces", titulo: "Go: Execute(h Handler, …) con una interfaz implementada por varios tipos", uno: ["POST /orders", "CreateOrder.Handle", "tabla-orders"], otro: ["DELETE /sessions/{id}", "CloseSession.Handle", "tabla-sessions"] },
];
for (const x of POR_EXTRACTOR) {
  describe(`${x.titulo} (fixtures/despacho/${x.v}, por extractor)`, async () => {
    const ctx = await montar(x.v, ["orders", "sessions"], true);
    it("cada endpoint baja solo por su implementación y toca solo su tabla", () => {
      for (const [ep, impl, tabla] of [x.uno, x.otro]) {
        const otra = (impl === x.uno[1] ? x.otro : x.uno)[1];
        const ps = pasos(ctx, ep);
        expect(ps.some((p) => p.trim().startsWith(impl))).toBe(true);
        expect(ps.some((p) => p.trim().startsWith(otra))).toBe(false);
        expect(tablas(ps)).toEqual([tabla]);
        // Subiendo por el ejecutor, solo el endpoint que le pasa esa implementación (dec. 259).
        expect((quienLlama(ctx, { simbolo: impl, profundidad: 6 }) as unknown as { endpoints: string[] }).endpoints.map((e) => e.replace(/^svc-api:/, "").replace(":", " "))).toEqual([ep]);
      }
    });
  });
}
