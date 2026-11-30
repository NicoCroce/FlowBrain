import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { cargarContexto, compileDir, recorrido, type Contexto } from "@flowbrain/core";
import { escribirIndex, indexar, leerRepo, tsParser, type Extraccion } from "../src/index.js";

/**
 * Fase 1 de la auditoría (dec. 270 a 279): exactitud del parser de TS/JS. Un fixture mínimo por punto en
 * `fixtures/fase1/<caso>`.
 */
const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FX = (c: string) => join(RAIZ, "fixtures/fase1", c);
const extraer = (c: string) => tsParser.extract(leerRepo(FX(c))) as Extraccion;
/** `desde -> archivo#simbolo` de todas las invocaciones del archivo. */
const invoca = (x: Extraccion, archivo: string) => (x.archivos.find((a) => a.ruta === archivo)?.invoca ?? []).map((i) => `${i.desde} -> ${i.archivo}#${i.simbolo}`);
const endpoints = (x: Extraccion) => x.endpoints.map((e) => `${e.metodo} ${e.ruta} ${e.archivo}:${e.linea}`).sort();

const pagina = (id: string, tipo: string, extra: string[] = []) => ["---", `id: ${id}`, `tipo: ${tipo}`, `nombre: ${id}`, `resumen: ${id}.`, ...extra, "---", `# ${id}`].join("\n") + "\n";
const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

/** Indexa el fixture en un brain con un servicio y esas tablas, y lo compila. */
async function montar(c: string, tablas: string[] = [], arranque?: string): Promise<{ ctx: Contexto; r: Awaited<ReturnType<typeof indexar>> }> {
  const brain = await mkdtemp(join(tmpdir(), `brain-fase1-${c}-`));
  dirs.push(brain);
  const repo = `repo-${c}`;
  await mkdir(join(brain, "technology"), { recursive: true });
  await writeFile(join(brain, "technology", `${repo}.md`), pagina(repo, "repo"));
  await writeFile(join(brain, "technology", "svc-api.md"), pagina("svc-api", "svc", [`vive_en: [${repo}]`, ...(arranque ? ["puntos_de_entrada:", `  arranque: ${arranque}`] : [])]));
  for (const t of tablas) await writeFile(join(brain, "technology", `tabla-${t}.md`), pagina(`tabla-${t}`, "tabla"));
  const r = await indexar(FX(c), brain);
  await escribirIndex(brain, r);
  await compileDir(brain);
  return { ctx: await cargarContexto(brain), r };
}
type Rec = { atiende: string | null; pasos: Array<{ simbolo: string; toca?: string[] }>; avisos: string[] };
const rec = (ctx: Contexto, desde: string) => recorrido(ctx, { desde, budget_tokens: null }) as unknown as Rec;

describe("punto 3 · monorepo: imports de workspace y paths del tsconfig de arriba (fixtures/fase1/monorepo)", () => {
  const x = extraer("monorepo");
  const inv = invoca(x, "apps/api/src/users/users.controller.ts");

  it("un paquete del workspace (`@acme/shared`, con `main` en dist/) va a su fuente", () => {
    expect(inv).toContain("UsersController.ver -> packages/shared/src/index.ts#helperCompartido");
  });
  it("una subruta del paquete (`@acme/shared/fechas`) también", () => {
    expect(inv).toContain("UsersController.ver -> packages/shared/src/fechas.ts#hoy");
  });
  it("un alias de `paths` declarado solo en el tsconfig de la raíz alcanza al paquete que no tiene tsconfig", () => {
    expect(inv).toContain("UsersController.ver -> apps/api/src/users/users.service.ts#UsersService.buscar");
    expect(x.archivos.find((a) => a.ruta === "apps/api/src/users/users.controller.ts")?.importa).toEqual(
      expect.arrayContaining(["apps/api/src/users/users.service.ts", "packages/shared/src/fechas.ts", "packages/shared/src/index.ts"]),
    );
  });
});

describe("punto 4 · tipos mínimos de Promise, Array y Map (fixtures/fase1/nolib)", () => {
  const inv = invoca(extraer("nolib"), "src/usa.ts");
  it.each([
    ["conAwait", "Usuario.guardar"],
    ["conMap", "Usuario.auditar"],
    ["conPromiseAll", "Usuario.guardar"],
    ["conThen", "Usuario.auditar"],
    ["conForOf", "Usuario.guardar"],
    ["conMapGet", "Usuario.auditar"],
  ])("%s llega a %s", (desde, hacia) => {
    expect(inv).toContain(`Uso.${desde} -> src/modelos.ts#${hacia}`);
  });
});

describe("puntos 1, 2 y 6 · servidores: handlers en línea, prefijos de montaje y CommonJS (fixtures/fase1/servidores)", async () => {
  const x = extraer("servidores");
  it("cada ruta lleva el prefijo de cada montaje en cadena (Express, Fastify, Koa, Hono), y la ruta se evalúa (constantes, `.route().get().post()`)", () => {
    expect(x.endpoints.map((e) => `${e.metodo} ${e.ruta}`).sort()).toEqual([
      "GET /admin/reportes/diario",
      "GET /api/health",
      "GET /api/users/{id}",
      "GET /api/users/{id}/orders",
      "GET /b/x",
      "GET /hono/libros",
      "GET /interno/ping",
      "GET /koa/cosas",
      "GET /legacy/items",
      "GET /sin-montar",
      "GET /v2/items",
      "GET /v2/items/{id}",
      "HEAD /v2/items/{id}",
      "POST /api/users",
      "POST /api/users/{id}/orders",
      "POST /legacy/remota",
    ]);
  });
  it("un router que nadie monta queda como hueco de lectura de su archivo, no como ruta cierta sin aviso", () => {
    expect(x.archivos.find((a) => a.ruta === "src/express/suelto.ts")?.lectura?.map((l) => `${l.tipo} L${l.linea}`)).toEqual(["prefijo L4"]);
  });
  it("el handler escrito en el lugar es un símbolo con lo que llama su cuerpo", () => {
    expect(invoca(x, "src/express/users.ts")).toEqual(expect.arrayContaining(["GET /:id -> src/servicio.ts#Servicio.ver", "POST / -> src/servicio.ts#Servicio.crear"]));
    expect(invoca(x, "src/koa/server.ts")).toContain("GET /cosas -> src/servicio.ts#Servicio.items");
    expect(invoca(x, "src/hono/app.ts")).toContain("GET /libros -> src/servicio.ts#Servicio.items");
  });
  it("CommonJS: `require` de express y axios, `exports.x = function` y `module.exports.x` son símbolos", () => {
    expect(invoca(x, "src/cjs/legacy.js")).toEqual(["GET /legacy/items -> src/cjs/svc.js#listar", "POST /legacy/remota -> src/cjs/svc.js#remota"]);
    expect(invoca(x, "src/cjs/svc.js")).toEqual(["listar -> src/cjs/svc.js#otra"]);
    expect(x.llamadas.map((l) => `${l.archivo}:${l.linea} ${l.metodo} ${l.url.ruta}`)).toEqual(["src/cjs/svc.js:6 GET /externo/v1/cosas"]);
    expect(x.archivos.find((a) => a.ruta === "src/cjs/legacy.js")?.importa).toEqual(["src/cjs/svc.js"]);
  });
  it("de punta a punta: el recorrido del endpoint con handler en línea llega a la tabla", async () => {
    const { ctx } = await montar("servidores", ["user", "order", "item"]);
    const r = rec(ctx, "GET /api/users/{id}");
    expect(r.atiende).toBe("GET /:id @ repo-servidores:src/express/users.ts#L8");
    expect(r.pasos.flatMap((p) => p.toca ?? [])).toContain("lee_de tabla-user");
    const o = rec(ctx, "POST /api/users/{id}/orders");
    expect(o.pasos.flatMap((p) => p.toca ?? [])).toContain("escribe_en tabla-order");
  });
});

describe("punto 2 · NestJS: prefijo global con exclusiones, versión URI, RouterModule, constantes, arreglos y @All (fixtures/fase1/nest)", () => {
  it("cada endpoint con la ruta que arma Nest", () => {
    expect(extraer("nest").endpoints.map((e) => `${e.metodo} ${e.ruta}`).sort()).toEqual([
      "DELETE /api/v1/pedidos/todo",
      "GET /api/neutro",
      "GET /api/v1/admin/reportes/diario",
      "GET /api/v1/admin/usuarios",
      "GET /api/v1/pedidos/a",
      "GET /api/v1/pedidos/b",
      "GET /api/v1/pedidos/todo",
      "GET /api/v1/pedidos/{id}",
      "GET /api/v3/ordenes/{id}",
      "GET /v1/health",
      "PATCH /api/v1/pedidos/todo",
      "POST /api/v1/pedidos/todo",
      "POST /api/v2/pedidos",
      "PUT /api/v1/pedidos/todo",
    ]);
  });
});

describe("punto 5 · métodos redefinidos e interfaz inyectada en un campo (fixtures/fase1/herencia)", async () => {
  const x = extraer("herencia");
  const inv = (a: string) => (x.archivos.find((f) => f.ruta === a)?.invoca ?? []).map((i) => `${i.desde} -> ${i.simbolo}${i.despacho ? ` [despacho ${i.despacho.por}]` : ""}`);
  it("un campo tipado con la base, cuando una subclase redefine el método, es un despacho sin resolver (no la base como cierta)", () => {
    expect(inv("src/orders.service.ts").filter((l) => l.startsWith("OrdersService.guardarVirtual"))).toEqual([
      "OrdersService.guardarVirtual -> BaseRepository.guardar [despacho ?]",
      "OrdersService.guardarVirtual -> OrdersRepository.guardar [despacho ?]",
    ]);
  });
  it("lo construido (`new OrdersRepository()` aunque la variable sea de la base) va a la redefinición", () => {
    expect(inv("src/orders.service.ts")).toContain("OrdersService.guardarNuevo -> OrdersRepository.guardar");
    expect(inv("src/orders.service.ts")).not.toContain("OrdersService.guardarNuevo -> BaseRepository.guardar");
  });
  it("interfaz en un campo: con dos implementaciones, despacho con aviso; con un token ligado por `useFactory`, la que construye", () => {
    expect(inv("src/pagos.ts")).toEqual([
      "PagosConToken.pagar -> StripePasarela.cobrar",
      "PagosService.pagar -> MpPasarela.cobrar [despacho ?]",
      "PagosService.pagar -> StripePasarela.cobrar [despacho ?]",
    ]);
  });
  it("una sola implementación de producción (la de tests no cuenta) se resuelve a esa", () => {
    expect(inv("src/notificar.ts")).toEqual(["Avisos.enviar -> EmailNotificador.avisar"]);
  });
  it("de punta a punta: el despacho sin resolver deja aviso y no marca la tabla de la base como cierta", async () => {
    const { ctx } = await montar("herencia", ["user", "order", "payment", "mail"]);
    const r = rec(ctx, "OrdersService.guardarVirtual");
    expect(r.pasos.flatMap((p) => p.toca ?? [])).not.toContain("escribe_en tabla-user");
    expect(r.pasos.some((p) => (p as { aviso?: string }).aviso)).toBe(true);
  });
});

describe("punto 7 · accesos a datos con tabla y columnas: TypeORM, Sequelize, Mongoose, driver de MongoDB, Drizzle, Knex, SQL crudo y Kysely (fixtures/fase1/datos)", async () => {
  const x = extraer("datos");
  it("cada acceso con su verbo y las columnas que nombra el código", () => {
    expect(x.tablas.map((t) => `${t.archivo}:${t.linea} ${t.verbo} ${t.modelo} ${(t.columnas ?? []).join(",")}`)).toEqual([
      "src/crudo.ts:6 lee_de stock cantidad,deposito,producto",
      "src/crudo.ts:9 escribe_en stock cantidad",
      "src/crudo.ts:12 escribe_en movimientos cantidad,producto",
      "src/drizzle.ts:8 lee_de clientes id,nombre",
      "src/drizzle.ts:11 escribe_en clientes nombre",
      "src/knex.ts:6 lee_de facturas cliente,total",
      "src/knex.ts:9 escribe_en facturas estado",
      "src/kysely.ts:6 lee_de pedidos estado,id,total",
      "src/kysely.ts:9 escribe_en pedidos estado,id",
      "src/mongo.ts:7 escribe_en bitacora evento,fecha",
      "src/mongo.ts:11 lee_de bitacora evento",
      "src/mongoose.ts:7 lee_de Nota titulo",
      "src/mongoose.ts:10 escribe_en Nota leida",
      "src/sequelize.ts:8 lee_de Producto nombre,precio",
      "src/sequelize.ts:11 escribe_en Producto nombre,precio",
      "src/typeorm.ts:16 lee_de Usuario email,id",
      "src/typeorm.ts:19 escribe_en Usuario email",
      "src/typeorm.ts:22 escribe_en Usuario email,id",
    ]);
  });
  it("de punta a punta: cada modelo llega a la página de su tabla física", async () => {
    const { r } = await montar("datos", ["bitacora", "usuarios", "productos", "notas", "clientes", "facturas", "stock", "movimientos", "pedidos"]);
    const tablas = [...new Set(r.aristas.filter((a) => a.verbo === "lee_de" || a.verbo === "escribe_en").map((a) => a.hasta))].sort();
    expect(tablas).toEqual(["tabla-bitacora", "tabla-clientes", "tabla-facturas", "tabla-movimientos", "tabla-notas", "tabla-pedidos", "tabla-productos", "tabla-stock", "tabla-usuarios"]);
    expect(r.aristas.filter((a) => a.verbo === "lee_de" || a.verbo === "escribe_en").every((a) => a.columnas?.length)).toBe(true);
  });
});

describe("punto 8 · entradas del framework: colas, workers, eventos, sockets, subscribers y comandos (fixtures/fase1/entradas)", async () => {
  it("cada una es un endpoint COLA, EVENTO o COMANDO", () => {
    expect(endpoints(extraer("entradas"))).toEqual([
      "COLA /auditoria src/workers.ts:7",
      "COLA /correos/bienvenida src/nest.ts:11",
      "COLA /imagenes/miniatura src/workers.ts:12",
      "COLA /pagos src/workers.ts:16",
      "COMANDO /importar src/workers.ts:19",
      "COMANDO /limpiar src/nest.ts:33",
      "EVENTO /Usuario/afterInsert src/nest.ts:45",
      "EVENTO /pedido.creado src/nest.ts:18",
      "EVENTO /ws/mensaje src/nest.ts:26",
    ]);
  });
  it("es inicio de un recorrido como un endpoint HTTP, también con el handler escrito en el lugar", async () => {
    const { ctx } = await montar("entradas");
    for (const e of ["COLA /auditoria", "COLA /pagos", "COMANDO /importar", "EVENTO /pedido.creado", "COMANDO /limpiar"]) {
      expect(rec(ctx, e).pasos.map((p) => p.simbolo), e).toContain("Servicio.auditar");
    }
  });
});

describe("punto 9 · huecos de lectura por archivo: sintaxis rota e imports del repo sin resolver (fixtures/fase1/lectura)", async () => {
  const x = extraer("lectura");
  const lect = (a: string) => (x.archivos.find((f) => f.ruta === a)?.lectura ?? []).map((l) => `${l.tipo} L${l.linea}`);
  it("un error de sintaxis queda en el archivo, con su línea", () => {
    expect(lect("src/roto.ts")[0]).toMatch(/^sintaxis L[45]$/);
  });
  it("un import relativo o de un alias del tsconfig que no resuelve es un hueco; una librería de afuera o un recurso (estilos, imágenes) no", () => {
    expect(lect("src/usa.ts")).toEqual(["import L2", "import L3"]);
  });
  it("un import que sale del repo (un alias del tsconfig hacia el paquete de al lado, un ../ que pasa la raíz) no es un hueco; uno que apunta adentro y falta, sí (dec. 313)", () => {
    const y = tsParser.extract(leerRepo(join(RAIZ, "fixtures/fase5/fuera-del-repo/web"))) as Extraccion;
    const l = (a: string) => (y.archivos.find((f) => f.ruta === a)?.lectura ?? []).map((h) => `${h.tipo} L${h.linea}: ${h.detalle}`);
    expect(l("src/cliente.ts")).toEqual(["import L3: import of the repo that does not resolve: `@/falta`"]);
    expect(l("eslint.config.js")).toEqual([]);
    expect(y.archivos.find((f) => f.ruta === "src/cliente.ts")?.importa).toEqual(["src/ayuda.ts"]);
  });
  it("llega a `coverage` (avisos y detalle) y a la fidelidad del archivo", async () => {
    const { ctx } = await montar("lectura");
    const { cobertura, fidelidad } = await import("@flowbrain/core");
    const c = cobertura(ctx, {}) as { lectura?: Record<string, string[]>; avisos: string[] };
    expect(c.lectura?.["import"]).toEqual(["repo-lectura:src/usa.ts#L2: import of the repo that does not resolve: `./falta`", "repo-lectura:src/usa.ts#L3: import of the repo that does not resolve: `@/movido/otra`"]);
    expect(c.lectura?.["sintaxis"]?.length).toBeGreaterThan(0);
    expect(c.avisos.some((a) => a.includes("imports of the repo that do not resolve"))).toBe(true);
    const f = fidelidad(ctx, { archivo: "src/usa.ts" }) as { signals: Record<string, { ok: number; total: number }>; faltas: string[] };
    expect(f.signals["lectura"]).toEqual({ ok: 1, total: 3 });
    expect(f.faltas.some((t) => t.includes("./falta"))).toBe(true);
  });
});

describe("punto 10 · guardas: `.unless()` de express-jwt y `currentUser` por lo que hace su código (fixtures/fase1/guardas)", async () => {
  const { envolturasDelRepo } = await import("../src/index.js");
  const repo = leerRepo(FX("guardas"));
  const x = tsParser.extract(repo) as Extraccion;
  envolturasDelRepo(repo, x);
  const cad = Object.fromEntries(x.endpoints.map((e) => [`${e.metodo} ${e.ruta}`, (e.envuelve ?? []).map((w) => `${w.nombre}(${w.rol})`).join(" → ")]));
  it("las rutas que `.unless({ path })` deja afuera (texto, expresión regular, url con métodos) no llevan esa guarda", () => {
    expect(cad["POST /login"]).toBe("currentUser(middleware)");
    expect(cad["GET /publico/precios"]).toBe("currentUser(middleware)");
    expect(cad["GET /salud"]).toBe("currentUser(middleware)");
    expect(cad["POST /salud"]).toBe("currentUser(middleware) → expressjwt(guarda)");
  });
  it("un `currentUser` que solo adjunta es middleware; uno que responde 401 es guarda", () => {
    expect(cad["GET /perfil"]).toBe("currentUser(middleware) → expressjwt(guarda) → requireCurrentUser(guarda)");
  });
});
