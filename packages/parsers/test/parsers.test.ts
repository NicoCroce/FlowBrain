import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buscarNodo, cargarContexto, compileDir, deriva, impactoDe, infra, stringifyCanonical } from "@flowbrain/core";
import { VERSION_INDICE } from "@flowbrain/core";
import { correrExtractores, endpointsAlcanzables, esquemaParser, extraccionVacia, escribirIndex, infraParser, indexar, leerRepo, openapiParser, phpParser, tsParser, type Extraccion, type ResultadoIndex } from "../src/index.js";

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const F = (p: string) => join(RAIZ, "fixtures", p);

interface Etiquetas {
  repo: string;
  aristas: Array<Record<string, unknown>>;
  endpoints: Array<Record<string, unknown> & { svc: string }>;
}

describe("ts-parser sobre fixtures/repos/tienda (Express + Prisma)", () => {
  let r: ResultadoIndex;
  let etiquetas: Etiquetas;
  beforeAll(async () => {
    r = await indexar(F("repos/tienda"), F("checkout"));
    etiquetas = JSON.parse(await readFile(F("repos/tienda.etiquetas.json"), "utf8")) as Etiquetas;
  });

  it("recupera ≥ 90% de las aristas y endpoints etiquetados a mano", () => {
    const claves = (xs: Array<Record<string, unknown>>) => new Set(xs.map((x) => stringifyCanonical(x)));
    const extraidas = claves(r.aristas as unknown as Array<Record<string, unknown>>);
    const endpoints = claves(r.contratos.flatMap((c) => c.endpoints.map((e) => ({ ...e, svc: c.svc }))));
    const aciertos =
      etiquetas.aristas.filter((a) => extraidas.has(stringifyCanonical(a))).length +
      etiquetas.endpoints.filter((e) => endpoints.has(stringifyCanonical(e))).length;
    const total = etiquetas.aristas.length + etiquetas.endpoints.length;
    expect(aciertos / total).toBeGreaterThanOrEqual(0.9);
    // Hoy es 100% y sin falsos positivos: si esto cambia, que sea a propósito.
    expect(aciertos).toBe(total);
    expect(r.aristas).toHaveLength(etiquetas.aristas.length);
    expect(r.pendientes).toEqual([]);
  });

  it("los contratos y el árbol de archivos coinciden byte a byte con los del fixture de checkout", async () => {
    for (const c of r.contratos) {
      // Lo que se escribe lleva la versión del índice (dec. 294).
      expect(stringifyCanonical({ ...c, version: VERSION_INDICE })).toBe(await readFile(F(`checkout/_build/contracts/${c.svc}.json`), "utf8"));
    }
    expect(r.contratos.map((c) => c.svc)).toEqual(["svc-bff", "svc-payments"]);
    // El fixture vive dentro del repo de FlowBrain: el commit (y si hay cambios sin commitear) son los de este repo.
    const { commit: _c, sucio: _s, ...archivos } = r.archivos as typeof r.archivos & { commit?: string; sucio?: number };
    expect(stringifyCanonical(archivos)).toBe(await readFile(F("checkout/_build/files/repo-tienda.json"), "utf8"));
  });

  it("es determinístico", async () => {
    const otra = await indexar(F("repos/tienda"), F("checkout"));
    expect(stringifyCanonical(otra)).toBe(stringifyCanonical(r));
  });
});

describe("index → compile de punta a punta", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "brain-index-"));
    for (const d of ["product", "technology"]) await cp(F(`checkout/${d}`), join(dir, d), { recursive: true });
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("indexar el repo de muestra y compilar reproduce el graph.json escrito a mano", async () => {
    const r = await indexar(F("repos/tienda"), dir);
    const escritos = await escribirIndex(dir, r);
    expect(escritos).toContain("_build/contracts/svc-bff.json");
    await compileDir(dir);
    expect(await readFile(join(dir, "_build/graph.json"), "utf8")).toBe(await readFile(F("checkout/expected/graph.json"), "utf8"));
    expect(await escribirIndex(dir, await indexar(F("repos/tienda"), dir))).toEqual([]);
  });
});

describe("deriva compara campos (fixtures/repos/campos: axios tipado contra Express)", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "brain-campos-"));
    await cp(F("campos-brain/technology"), join(dir, "technology"), { recursive: true });
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("el ts-parser registra lo que cada llamada manda, pasa por query y espera, por evidencia", async () => {
    const r = await indexar(F("repos/campos"), dir);
    const L = (n: number) => `repo-campos:apps/web/src/api.ts#L${n}`;
    expect(r.campos[L(25)]).toEqual({
      envia: { tipo: "NuevoPedido", forma: { cantidad: "number", cupon: "string", "nota?": "string", productoId: "string" } },
      espera: { tipo: "Pedido", forma: { entregaEstimada: "string", estado: "string", id: "string", total: "number" } },
    });
    expect(r.campos[L(30)]!.query).toEqual({ tipo: "FiltroPedidos", forma: { "orden?": "string", pagina: "number" } });
    expect(Object.keys(r.campos[L(30)]!.espera!.forma!)).toEqual(["items", "total"]);
    // Un FormData no tiene campos que comparar: queda el tipo, sin forma.
    expect(r.campos[L(35)]).toEqual({ envia: { tipo: "FormData" } });
    // Una llamada directa sin cuerpo se sabe que no manda nada; un GET sin `params`, que no manda query.
    expect(r.campos[L(44)]).toEqual({ envia: { tipo: "sin cuerpo", forma: {} } });
    expect(r.campos[L(39)]!.query).toEqual({ tipo: "sin query", forma: {} });
    // `params` en una config condicional es opcional; la query escrita en la URL también cuenta.
    expect(r.campos[L(48)]!.query!.forma).toEqual({ "orden?": "string", q: "string", limite: "string" });
    // Un cuerpo `x-www-form-urlencoded` armado como texto: sus claves.
    expect(r.campos[L(53)]).toEqual({ envia: { tipo: "formulario", forma: { email: "string" } } });
    // El `<T>` de una envoltura que lo pasa tal cual es la respuesta; el de una que desenvuelve `Envelope<T>`, no.
    expect(r.campos[L(70)]).toBeUndefined();
    expect(r.campos[L(71)]!.espera!.tipo).toBe("Pedido");
    expect(Object.keys(r.campos)).toHaveLength(8);
  });

  it("deriva lista lo que se manda de más, lo requerido que falta, lo esperado que no viene y lo que no se puede comparar", async () => {
    await escribirIndex(dir, await indexar(F("repos/campos"), dir));
    await compileDir(dir);
    const r = deriva(await cargarContexto(dir), { budget_tokens: null }) as unknown as {
      campos: { llamadasUnidas: number; comparadas: number; sinDiferencias: number; conDiferencias: number; noComparables: Array<{ lado: string; motivo: string; llamadas: number; tipos?: string[] }> };
      camposQueNoCoinciden: Array<Record<string, unknown>>;
      avisos: string[];
    };
    // /buscar y /clave no tienen endpoint: no están unidas, no se comparan.
    expect(r.campos).toMatchObject({ llamadasUnidas: 7, comparadas: 5, sinDiferencias: 1, conDiferencias: 4 });
    expect(r.camposQueNoCoinciden).toEqual([
      {
        llamada: "POST /pedidos",
        ev: "repo-campos:apps/web/src/api.ts#L25",
        endpoint: "svc-api:POST:/pedidos",
        evEndpoint: "repo-campos:apps/api/src/rutas.ts#L29",
        cuerpo: { front: "NuevoPedido", back: "CrearPedido", mandaYElBackNoDeclara: ["cupon"], requeridosQueNoManda: ["direccion"] },
        respuesta: { front: "Pedido", back: "PedidoCreado", esperaYNoViene: ["entregaEstimada"] },
      },
      {
        llamada: "POST /pedidos/{id}/confirmar",
        ev: "repo-campos:apps/web/src/api.ts#L44",
        endpoint: "svc-api:POST:/pedidos/{id}/confirmar",
        evEndpoint: "repo-campos:apps/api/src/rutas.ts#L55",
        cuerpo: { front: "sin cuerpo", back: "Confirmacion", requeridosQueNoManda: ["motivo"] },
      },
      {
        llamada: "GET /pedidos/{id}",
        ev: "repo-campos:apps/web/src/api.ts#L39",
        endpoint: "svc-api:GET:/pedidos/{id}",
        evEndpoint: "repo-campos:apps/api/src/rutas.ts#L41",
        respuesta: { front: "Pedido", back: "PedidoDetalle", distintoNombre: ["entregaEstimada ↔ entrega_estimada"] },
      },
      {
        llamada: "GET /pedidos/{id}",
        ev: "repo-campos:apps/web/src/api.ts#L71",
        endpoint: "svc-api:GET:/pedidos/{id}",
        evEndpoint: "repo-campos:apps/api/src/rutas.ts#L41",
        respuesta: { front: "Pedido", back: "PedidoDetalle", distintoNombre: ["entregaEstimada ↔ entrega_estimada"] },
      },
    ]);
    // Lo que no se compara se dice con su motivo, y no cuenta como coincidencia.
    const motivos = r.campos.noComparables.map((n) => `${n.lado}: ${n.motivo}${n.tipos ? ` (${n.tipos.join(", ")})` : ""}`);
    expect(motivos).toEqual([
      "respuesta: the call does not type the response",
      "cuerpo: the call sends a type with no fields to compare (FormData)",
      "query: the back end does not declare the query type",
    ]);
    expect(r.avisos.some((a) => a.includes("top level"))).toBe(true);
  });
});

describe("openapi-parser", () => {
  it("la spec prevalece sobre lo inferido del código; los endpoints solo del código se conservan", async () => {
    const r = await indexar(F("repos/catalogo"), F("catalogo-brain"));
    expect(r.contratos).toHaveLength(1);
    const c = r.contratos[0]!;
    expect(c.fuente).toBe("openapi-parser");
    expect(c.endpoints).toEqual([
      { evidencia: "repo-catalogo:openapi.yaml#L15", metodo: "POST", request: "NuevoProducto", response: "Producto", ruta: "/productos" },
      { evidencia: "repo-catalogo:src/server.ts#L13", metodo: "DELETE", request: null, response: null, ruta: "/productos/{id}" },
      { evidencia: "repo-catalogo:openapi.yaml#L7", metodo: "GET", request: null, response: "Producto", ruta: "/productos/{id}" },
    ]);
    expect(c.tipos).toEqual({
      NuevoProducto: { nombre: "string", precio: "number" },
      Producto: { estado: "'activo' | 'pausado' | undefined", id: "string", nombre: "string", precio: "number" },
    });
    expect(c.tipos.ProductoInferido).toBeUndefined();
  });

  it("detect solo con archivos openapi.* / swagger.*", () => {
    expect(openapiParser.detect(leerRepo(F("repos/catalogo")))).toBe(true);
    expect(openapiParser.detect(leerRepo(F("repos/tienda")))).toBe(false);
  });
});

describe("ts-parser: variantes de frameworks y clientes HTTP", () => {
  const x = tsParser.extract(leerRepo(F("repos/variantes"))) as Extraccion;
  const ep = (archivo: string) => x.endpoints.filter((e) => e.archivo === archivo).map(({ metodo, ruta, request, response, linea }) => ({ metodo, ruta, request, response, linea }));

  it("Fastify con genéricos Body/Reply", () => {
    expect(ep("src/fastify.ts")).toEqual([{ metodo: "POST", ruta: "/login", request: "Login", response: "Sesion", linea: 11 }]);
  });

  it("NestJS: @Controller + @Get/@Post, @Body y Promise<T>", () => {
    expect(ep("src/nest/pedidos.controller.ts")).toEqual([
      { metodo: "GET", ruta: "/pedidos/{id}", request: null, response: "Pedido", linea: 12 },
      { metodo: "POST", ruta: "/pedidos", request: "CrearPedido", response: "Pedido", linea: 17 },
    ]);
  });

  it("Next app router: route.ts, segmentos dinámicos y grupos", () => {
    expect(ep("src/app/api/pedidos/[id]/route.ts").map((e) => `${e.metodo} ${e.ruta}`)).toEqual(["GET /api/pedidos/{id}", "DELETE /api/pedidos/{id}"]);
    expect(ep("src/app/(admin)/api/salud/route.ts").map((e) => `${e.metodo} ${e.ruta}`)).toEqual(["GET /api/salud"]);
  });

  it("axios.create con baseURL de env (otro archivo), axios(config), fetch relativo y host dinámico", () => {
    const ll = x.llamadas.filter((l) => l.archivo === "src/http/usos.ts").map((l) => ({ linea: l.linea, metodo: l.metodo, base: l.url.base, host: l.url.host, ruta: l.url.ruta, dato: l.dato }));
    expect(ll).toEqual([
      { linea: 9, metodo: "GET", base: "dinamica", host: null, ruta: "/usuarios/{param}", dato: null },
      { linea: 10, metodo: "POST", base: "dinamica", host: null, ruta: "/usuarios", dato: "Alta" },
      { linea: 11, metodo: "POST", base: "literal", host: "hooks.slack.example", ruta: "/services/x", dato: "Alta" },
      { linea: 12, metodo: "GET", base: "relativa", host: null, ruta: "/api/salud", dato: null },
      { linea: 13, metodo: "GET", base: "dinamica", host: null, ruta: "/x", dato: null },
    ]);
  });

  it("alias de tsconfig paths, export default de una instancia y URLs en objetos const", () => {
    const l = x.llamadas.filter((y) => y.archivo === "src/usos-alias.ts");
    expect(l.map((y) => ({ linea: y.linea, metodo: y.metodo, base: y.url.base, host: y.url.host, ruta: y.url.ruta }))).toEqual([
      { linea: 8, metodo: "GET", base: "literal", host: "usuarios", ruta: "/perfil" },
    ]);
  });

  it("Prisma con @@map y TypeORM @Entity", () => {
    expect(x.tablas).toEqual([{ paquete: "", archivo: "src/repos.ts", linea: 2, modelo: "Cliente", verbo: "lee_de" }]);
    expect(x.modelos.map((m) => [m.nombre, m.tabla, m.archivo])).toEqual([
      ["Cliente", "clientes", "prisma/schema.prisma"],
      ["Cliente", "clientes", "src/entidades.ts"],
    ]);
  });
});

describe("php-parser sobre fixtures/repos/envios (Laravel + Eloquent)", () => {
  let r: ResultadoIndex;
  let etiquetas: Etiquetas;
  beforeAll(async () => {
    r = await indexar(F("repos/envios"), F("envios-brain"));
    etiquetas = JSON.parse(await readFile(F("repos/envios.etiquetas.json"), "utf8")) as Etiquetas;
  });

  it("recupera ≥ 80% de las aristas y endpoints etiquetados a mano", () => {
    const claves = (xs: Array<Record<string, unknown>>) => new Set(xs.map((x) => stringifyCanonical(x)));
    const extraidas = claves(r.aristas as unknown as Array<Record<string, unknown>>);
    const endpoints = claves(r.contratos.flatMap((c) => c.endpoints.map((e) => ({ ...e, svc: c.svc }))));
    const aciertos =
      etiquetas.aristas.filter((a) => extraidas.has(stringifyCanonical(a))).length +
      etiquetas.endpoints.filter((e) => endpoints.has(stringifyCanonical(e))).length;
    const total = etiquetas.aristas.length + etiquetas.endpoints.length;
    expect(aciertos / total).toBeGreaterThanOrEqual(0.8);
    expect(aciertos).toBe(total);
    expect(r.aristas).toHaveLength(etiquetas.aristas.length);
  });

  it("el host dinámico sin endpoint conocido queda pendiente, no se inventa", () => {
    expect(r.pendientes.map((p) => [p.evidencia, p.referencia])).toEqual([["repo-envios:app/Services/Correo.php#L21", "GET ${env:TRACKING_URL}/track"]]);
  });

  it("contrato con formas de FormRequest y JsonResource", () => {
    const c = r.contratos[0]!;
    expect(c.fuente).toBe("php-parser");
    expect(c.tipos).toEqual({
      CrearEnvioRequest: { destino: "string", notas: "string | null | undefined", peso: "number", zona: "string" },
      EnvioResource: { costo: "unknown", estado: "unknown", id: "unknown" },
    });
  });

  it("árbol de archivos con clases PHP", () => {
    const a = r.archivos.archivos.find((x) => x.ruta === "app/Http/Controllers/EnvioController.php");
    // La clase y sus métodos con rango; y de quién es cada llamada, por el tipo que el constructor inyecta.
    expect(a?.simbolos.map((s) => `${s.tipo} ${s.nombre} ${s.linea}-${s.fin ?? ""}`)).toEqual([
      "clase EnvioController 11-35",
      "metodo EnvioController.__construct 13-15",
      "metodo EnvioController.store 17-23",
      "metodo EnvioController.show 25-28",
      "metodo EnvioController.cancelar 30-34",
    ]);
    expect(a?.invoca).toEqual([{ desde: "EnvioController.store", archivo: "app/Services/Correo.php", simbolo: "Correo.despachar", linea: 21 }]);
    // Las clases que nombra cada método (firma, `new`, `X::`), y la clase base: lo que sigue `riesgo` si cambian.
    expect(a?.referencias?.map((x) => `${x.desde} → ${x.simbolo} L${x.linea}`)).toEqual([
      "EnvioController → Controller L11",
      "EnvioController.__construct → Correo L13",
      "EnvioController.store → CrearEnvioRequest L17",
      "EnvioController.store → EnvioResource L17",
      "EnvioController.store → Tarifa L19",
      "EnvioController.store → Envio L20",
      "EnvioController.show → Envio L25",
      "EnvioController.show → EnvioResource L25",
      "EnvioController.cancelar → Envio L30",
    ]);
  });

  it("es determinístico", async () => {
    expect(stringifyCanonical(await indexar(F("repos/envios"), F("envios-brain")))).toBe(stringifyCanonical(r));
  });
});

describe("php-parser: Symfony (atributos, anotaciones, Doctrine)", () => {
  let x: Extraccion;
  beforeAll(async () => {
    x = await phpParser.extract(leerRepo(F("repos/symfony")));
  });

  it("#[Route] y @Route con prefijo de clase; OPTIONS/HEAD se descartan; GET por defecto", () => {
    expect(x.endpoints.map((e) => [e.metodo, e.ruta, e.archivo, e.linea])).toEqual([
      ["GET", "/facturas", "src/Controller/FacturaController.php", 17],
      ["POST", "/facturas/{id}/emitir", "src/Controller/FacturaController.php", 24],
      ["GET", "/legacy/clientes/{id}", "src/Controller/LegacyController.php", 16],
      ["GET", "/legacy/ping", "src/Controller/LegacyController.php", 25],
    ]);
  });

  it("HttpClient->request() con URL literal y curl_init con getenv", () => {
    expect(x.llamadas.map((l) => [l.archivo, l.linea, l.metodo, l.url.base, l.url.host, l.url.ruta])).toEqual([
      ["src/Controller/FacturaController.php", 26, "POST", "literal", "fiscal.example", "/api/comprobantes"],
      ["src/Controller/LegacyController.php", 18, "GET", "dinamica", null, "/clientes/{param}"],
    ]);
  });

  it("entidades Doctrine (atributo y anotación), getRepository y persist", () => {
    expect(x.modelos.map((m) => [m.nombre, m.tabla])).toEqual([
      ["Cliente", "clientes"],
      ["Factura", "facturas_emitidas"],
    ]);
    expect(x.tablas.map((t) => [t.archivo, t.linea, t.modelo, t.verbo])).toEqual([
      ["src/Controller/FacturaController.php", 19, "Factura", "lee_de"],
      ["src/Controller/FacturaController.php", 28, "Factura", "escribe_en"],
      ["src/Controller/LegacyController.php", 19, "Cliente", "lee_de"],
    ]);
  });

  it("detect solo con archivos .php", () => {
    expect(phpParser.detect(leerRepo(F("repos/symfony")))).toBe(true);
    expect(phpParser.detect(leerRepo(F("repos/tienda")))).toBe(false);
  });
});

describe("resolución de llamadas con base dinámica", () => {
  const eps = [
    { metodo: "GET", ruta: "/api/user/get/me" },
    { metodo: "GET", ruta: "/api/user/get/{id}" },
    { metodo: "GET", ruta: "/{token}" },
    { metodo: "PUT", ruta: "/api/user/switcher/club/{clubId}" },
    { metodo: "GET", ruta: "/v1/club/list" },
    { metodo: "GET", ruta: "/v2/club/list" },
  ];
  const r = (m: string, ruta: string) => endpointsAlcanzables(eps, m, ruta).map((e) => e.ruta);

  it("por sufijo cuando la base incluye un prefijo literal (/api)", () => {
    expect(r("PUT", "/user/switcher/club/{param}")).toEqual(["/api/user/switcher/club/{clubId}"]);
  });
  it("prefiere la coincidencia más específica", () => {
    expect(r("GET", "/user/get/me")).toEqual(["/api/user/get/me"]);
  });
  it("una ruta solo de parámetros no se resuelve (evita rutas comodín)", () => {
    expect(r("GET", "/{param}")).toEqual([]);
  });
  it("prefijos distintos que empatan quedan ambiguos", () => {
    expect(r("GET", "/club/list")).toEqual(["/v1/club/list", "/v2/club/list"]);
  });
  it("el prefijo nunca contiene parámetros", () => {
    expect(r("GET", "/get/me")).toEqual(["/api/user/get/me"]);
    expect(endpointsAlcanzables([{ metodo: "GET", ruta: "/{tenant}/club/list" }], "GET", "/club/list")).toEqual([]);
  });
});

describe("desempate por prefijo aprendido de la base dinámica", () => {
  it("si las llamadas sin ambigüedad de una base revelan /api, se usa para elegir entre /api/login y /api/ulite/login", async () => {
    const r = await indexar(F("repos/prefijo"), F("prefijo-brain"));
    expect(r.aristas.map((a) => [a.evidencia, a.endpoint, a.origen])).toEqual([
      ["repo-cliente:src/api.ts#L3", "svc-api:GET:/api/usuarios/{id}", "inferido"],
      ["repo-cliente:src/api.ts#L4", "svc-api:POST:/api/login", "inferido"],
    ]);
    expect(r.pendientes).toEqual([]);
  });
});

describe("fusionar: tests y duplicados", () => {
  const ep = (archivo: string, linea: number) => ({ paquete: ".", metodo: "GET", ruta: "/health/live", archivo, linea, request: null, response: null });
  const base = { parser: "ts", archivos: [], llamadas: [], tablas: [], modelos: [], formas: {}, autoritativo: [] };
  it("descarta endpoints de archivos de test y deja uno por ruta", async () => {
    const { fusionar, esArchivoDeTest } = await import("../src/indexar.js");
    expect(esArchivoDeTest("src/metrics/metrics.test.ts")).toBe(true);
    expect(esArchivoDeTest("tests/Feature/UserTest.php")).toBe(true);
    expect(esArchivoDeTest("src/http/health.controller.ts")).toBe(false);
    const x = fusionar([{ ...base, endpoints: [ep("src/b.ts", 3), ep("src/metrics.test.ts", 1), ep("src/a.ts", 9)] } as never]);
    expect(x.endpoints.map((e) => `${e.archivo}#${e.linea}`)).toEqual(["src/a.ts#9"]);
  });
});

describe("ts-parser: auxiliares de ruta y Kysely", () => {
  let dir: string;
  beforeAll(async () => {
    const { mkdir, writeFile } = await import("node:fs/promises");
    dir = await mkdtemp(join(tmpdir(), "brain-ts-"));
    const w = async (p: string, t: string) => {
      await mkdir(dirname(join(dir, p)), { recursive: true });
      await writeFile(join(dir, p), t);
    };
    await w("package.json", JSON.stringify({ name: "x", dependencies: { axios: "1", kysely: "0.29.7", "react-router": "7" } }));
    await w(
      "src/api.ts",
      [
        'import axios from "axios";',
        'import { generatePath } from "react-router";',
        "const buildPath = generatePath;",
        'const EP = { doc: "/archivos/descargar/:fileId", grupos: "/grupos/buscar" } as const;',
        "const withId = (endpoint: string, id: string) => `${endpoint}/${id}`;",
        "export const a = (fileId: string) => axios.get(`${import.meta.env.VITE_API}${buildPath(EP.doc, { fileId })}`);",
        "export const b = (id: string) => axios.get(`${import.meta.env.VITE_API}${withId(EP.grupos, id)}`);",
        "",
      ].join("\n"),
    );
    await w(
      "src/repo.ts",
      [
        'import { sql } from "kysely";',
        "declare const db: any;",
        "const DESDE = sql`FROM zona_test w JOIN category c ON c.id = w.category_id`;",
        "export const contar = () => sql`SELECT COUNT(*) ${DESDE}`.execute(db);",
        'export const leer = () => db.selectFrom("pedido_tiene_items as pti").innerJoin("item as i", "i.id", "pti.item_id").selectAll().execute();',
        'export const escribir = () => db.insertInto("user_token").values({}).execute();',
        'export const borrar = () => db.deleteFrom("payment").execute();',
        "",
      ].join("\n"),
    );
    // CTE declarado en un fragmento y usado en otro: `vp` no es una tabla.
    await w(
      "src/cte.ts",
      [
        'import { sql } from "kysely";',
        "declare const db: any;",
        "const ctes = () => sql`WITH vp AS (SELECT * FROM votes)`;",
        "const DESDE_VP = sql`FROM vp`;",
        "export const q = () => sql`${ctes()} SELECT * ${DESDE_VP}`.execute(db);",
        "",
      ].join("\n"),
    );
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("resuelve rutas armadas con funciones auxiliares y constructores de librería", async () => {
    const x = await tsParser.extract(leerRepo(dir));
    expect(x.llamadas.map((l) => `${l.metodo} ${l.url.ruta}`).sort()).toEqual(["GET /archivos/descargar/{fileId}", "GET /grupos/buscar/{param}"]);
  });

  it("extrae accesos a tablas de Kysely", async () => {
    const x = await tsParser.extract(leerRepo(dir));
    expect(x.tablas.map((t) => `${t.verbo} ${t.modelo}`).sort()).toEqual([
      "escribe_en payment",
      "escribe_en user_token",
      "lee_de category",
      "lee_de category",
      "lee_de item",
      "lee_de pedido_tiene_items",
      "lee_de votes",
      "lee_de zona_test",
      "lee_de zona_test",
    ]);
    // El fragmento cuenta donde se declara y, además, en la línea donde se interpola.
    expect(x.tablas.filter((t) => t.modelo === "zona_test").map((t) => t.linea)).toEqual([3, 4]);
  });
});

describe("ts-parser: estructura interna (símbolos, imports e invocaciones)", () => {
  let dir: string;
  beforeAll(async () => {
    const { mkdir, writeFile } = await import("node:fs/promises");
    dir = await mkdtemp(join(tmpdir(), "brain-capas-"));
    const w = async (p: string, t: string[]) => {
      await mkdir(dirname(join(dir, p)), { recursive: true });
      await writeFile(join(dir, p), t.join("\n") + "\n");
    };
    await w("package.json", [JSON.stringify({ name: "x", dependencies: { "@nestjs/common": "10" } })]);
    await w("src/pagos/domain/pago.ts", ["export interface Pago { id: string }", "export type Estado = 'ok' | 'error';", "export enum Medio { Tarjeta }"]);
    await w("src/pagos/domain/limites.ts", [
      'import { Medio, type Estado } from "./pago";',
      "export const MAXIMO = 10;",
      "export type Resultado = { estado: Estado };",
      "export const api = {",
      "  medio: Medio.Tarjeta,",
      "  tope: () => MAXIMO * 2,",
      "};",
      "export function crear(): Resultado { return { estado: 'ok' }; }",
    ]);
    await w("src/pagos/domain/pago.port.ts", ['import type { Pago } from "./pago";', "export abstract class PagoPort {", "  abstract guardar(p: Pago): Promise<void>;", "}"]);
    await w("src/pagos/infrastructure/pago.repository.ts", [
      'import { PagoPort } from "../domain/pago.port";',
      'import type { Pago } from "../domain/pago";',
      "export class PagoRepository extends PagoPort {",
      "  async guardar(p: Pago) {}",
      "}",
    ]);
    await w("src/pagos/application/pago.service.ts", [
      'import { PagoPort } from "../domain/pago.port";',
      "export class PagoService {",
      "  constructor(private readonly repo: PagoPort) {}",
      "  crear() {",
      "    return this.repo.guardar({ id: '1' });",
      "  }",
      "}",
    ]);
    await w("src/pagos/http/pago.controller.ts", [
      'import { Controller, Post } from "@nestjs/common";',
      'import { PagoService } from "../application/pago.service";',
      '@Controller("pagos")',
      "export class PagoController {",
      "  constructor(private readonly svc: PagoService) {}",
      "  @Post()",
      "  crear() {",
      "    return this.svc.crear();",
      "  }",
      "}",
    ]);
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("guarda métodos (línea del nombre), interfaces, tipos y enums con su rango", async () => {
    const x = await tsParser.extract(leerRepo(dir));
    const de = (r: string) => x.archivos.find((a) => a.ruta === r)!;
    expect(de("src/pagos/domain/pago.ts").simbolos.map((s) => `${s.tipo} ${s.nombre} ${s.linea}-${s.fin}`)).toEqual(["interfaz Pago 1-1", "tipo Estado 2-2", "enum Medio 3-3"]);
    expect(de("src/pagos/http/pago.controller.ts").simbolos.map((s) => `${s.tipo} ${s.nombre} ${s.linea}`)).toEqual(["clase PagoController 3", "metodo PagoController.crear 7"]);
    expect(x.endpoints[0]).toMatchObject({ archivo: "src/pagos/http/pago.controller.ts", linea: 6 });
  });

  it("registra quién nombra un tipo, interfaz, enum, clase o constante del repo, y las constantes como símbolos", async () => {
    const x = await tsParser.extract(leerRepo(dir));
    const de = (r: string) => x.archivos.find((a) => a.ruta === r)!;
    const refs = (r: string) => (de(r).referencias ?? []).map((y) => `${y.desde} → ${y.simbolo} L${y.linea}`);
    expect(de("src/pagos/domain/limites.ts").simbolos.map((s) => `${s.tipo} ${s.nombre}`)).toEqual(["constante MAXIMO", "tipo Resultado", "objeto api", "metodo api.tope", "funcion crear"]);
    // Un tipo dentro de otro, un enum en un objeto, una constante en un método del objeto y un tipo en una firma.
    expect(refs("src/pagos/domain/limites.ts")).toEqual(["Resultado → Estado L3", "api → Medio L5", "api.tope → MAXIMO L6", "crear → Resultado L8"]);
    // En la firma de un método abstracto, en la herencia y en la inyección por constructor (que es de la clase).
    expect(refs("src/pagos/domain/pago.port.ts")).toEqual(["PagoPort.guardar → Pago L3"]);
    expect(refs("src/pagos/infrastructure/pago.repository.ts")).toEqual(["PagoRepository → PagoPort L3", "PagoRepository.guardar → Pago L4"]);
    expect(refs("src/pagos/http/pago.controller.ts")).toEqual(["PagoController → PagoService L5"]);
  });

  it("registra imports del repo y llamadas entre métodos; un método abstracto va a su implementación", async () => {
    const x = await tsParser.extract(leerRepo(dir));
    const de = (r: string) => x.archivos.find((a) => a.ruta === r)!;
    expect(de("src/pagos/http/pago.controller.ts").importa).toEqual(["src/pagos/application/pago.service.ts"]);
    expect(de("src/pagos/http/pago.controller.ts").invoca).toEqual([{ desde: "PagoController.crear", archivo: "src/pagos/application/pago.service.ts", simbolo: "PagoService.crear", linea: 8 }]);
    expect(de("src/pagos/application/pago.service.ts").invoca).toEqual([
      { desde: "PagoService.crear", archivo: "src/pagos/infrastructure/pago.repository.ts", simbolo: "PagoRepository.guardar", linea: 5 },
    ]);
  });
});

describe("ts-parser: llamadas indirectas (eventos, colas, inyección por token) y sin resolver", () => {
  let dir: string;
  beforeAll(async () => {
    const { mkdir, writeFile } = await import("node:fs/promises");
    dir = await mkdtemp(join(tmpdir(), "brain-indirectas-"));
    const w = async (p: string, t: string[]) => {
      await mkdir(dirname(join(dir, p)), { recursive: true });
      await writeFile(join(dir, p), t.join("\n") + "\n");
    };
    await w("package.json", [JSON.stringify({ name: "x", dependencies: { "@nestjs/common": "10" } })]);
    await w("src/mail.port.ts", ['export const MAIL = Symbol("MAIL");', "export interface MailPort {", "  enviar(a: string): void;", "}", "export interface Huerfana {", "  nadie(): void;", "}"]);
    await w("src/smtp.mail.ts", ["export class SmtpMail {", "  enviar(a: string) {}", "}"]);
    await w("src/app.module.ts", ['import { MAIL } from "./mail.port";', 'import { SmtpMail } from "./smtp.mail";', "export const providers = [{ provide: MAIL, useExisting: SmtpMail }];"]);
    await w("src/jobs.ts", ['export const AVISO_JOB = { name: "aviso" };', "export const nombres = new Set<string>();"]);
    await w("src/aviso.service.ts", [
      'import { Inject } from "@nestjs/common";',
      'import { MAIL, type MailPort, type Huerfana } from "./mail.port";',
      'import { AVISO_JOB, nombres } from "./jobs";',
      "export class AvisoService {",
      "  constructor(@Inject(MAIL) private readonly mail: MailPort, private readonly cola: any, private readonly bus: any, private readonly h: Huerfana) {}",
      "  onModuleInit(registro: { register(k: unknown, h: unknown): void }) {",
      '    registro.register(AVISO_JOB, { handle: (p: { a: string }) => this.mandar(p.a), failureMessage: () => "x" });',
      "  }",
      "  pedir(a: string) {",
      "    this.cola.enqueue(AVISO_JOB, { a });",
      '    this.bus.emit("usuario.creado", { a });',
      "    nombres.add(a);",
      "  }",
      "  mandar(a: string) {",
      "    this.mail.enviar(a);",
      "    this.h.nadie();",
      "  }",
      "}",
    ]);
    await w("src/rutas.ts", ['import { applyDecorators, HttpCode, Put } from "@nestjs/common";', "export const MiPut = (path?: string) => applyDecorators(Put(path), HttpCode(200));", 'export function Fijo() { return Put("fijo"); }']);
    await w("src/sesion.controller.ts", [
      'import { Controller } from "@nestjs/common";',
      'import { MiPut, Fijo } from "./rutas";',
      '@Controller("api")',
      "export class SesionController {",
      '  @MiPut("login")',
      "  login() {}",
      "  @Fijo()",
      "  otro() {}",
      "}",
    ]);
    await w("src/escucha.ts", ['import { OnEvent } from "@nestjs/event-emitter";', "export class Escucha {", '  @OnEvent("usuario.creado")', "  alCrear() {}", "}"]);
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("un decorador propio que envuelve uno de ruta de Nest cuenta como endpoint", async () => {
    const x = await tsParser.extract(leerRepo(dir));
    expect(x.endpoints.filter((e) => e.metodo === "PUT").map((e) => `${e.metodo} ${e.ruta} L${e.linea}`).sort()).toEqual(["PUT /api/fijo L7", "PUT /api/login L5"]);
  });

  it("publicar con una clave llama en diferido a quien se suscribe con la misma; @Inject(TOKEN) va a la clase ligada", async () => {
    const x = await tsParser.extract(leerRepo(dir));
    const de = (r: string) => x.archivos.find((a) => a.ruta === r)!;
    expect(de("src/aviso.service.ts").invoca).toEqual([
      { desde: "AvisoService.mandar", archivo: "src/mail.port.ts", simbolo: "Huerfana.nadie", linea: 16 },
      { desde: "AvisoService.mandar", archivo: "src/smtp.mail.ts", simbolo: "SmtpMail.enviar", linea: 15 },
      { desde: "AvisoService.onModuleInit", archivo: "src/aviso.service.ts", simbolo: "AvisoService.mandar", linea: 7 },
      { desde: "AvisoService.pedir", archivo: "src/aviso.service.ts", simbolo: "AvisoService.mandar", linea: 10, via: "AVISO_JOB" },
      { desde: "AvisoService.pedir", archivo: "src/escucha.ts", simbolo: "Escucha.alCrear", linea: 11, via: '"usuario.creado"' },
    ]);
    // `any` e interfaz sin implementación: se registran; `Set.add` (de la librería estándar) no.
    expect(de("src/aviso.service.ts").sinResolver).toEqual([
      { desde: "AvisoService.pedir", linea: 10, llamada: "this.cola.enqueue" },
      { desde: "AvisoService.pedir", linea: 11, llamada: "this.bus.emit" },
      { desde: "AvisoService.mandar", linea: 16, llamada: "this.h.nadie" },
    ]);
  });
});

describe("ts-parser: tipos de request y response en Nest", () => {
  let dir: string;
  beforeAll(async () => {
    const { mkdir, writeFile } = await import("node:fs/promises");
    dir = await mkdtemp(join(tmpdir(), "brain-tipos-"));
    const w = async (p: string, t: string[]) => {
      await mkdir(dirname(join(dir, p)), { recursive: true });
      await writeFile(join(dir, p), t.join("\n") + "\n");
    };
    await w("package.json", [JSON.stringify({ name: "x", dependencies: { "@nestjs/common": "10" } })]);
    await w("src/turno.ts", [
      "export interface Turno { id: string; dia: string }",
      "export class CrearTurnoDto {",
      "  dia: string;",
      "  nota?: string;",
      "  private interno: number;",
      "}",
      "export declare const FormBody: () => ParameterDecorator;",
    ]);
    await w("src/turno.service.ts", [
      'import type { Turno } from "./turno";',
      "export class TurnoService {",
      "  async crear(): Promise<Turno> { return { id: '1', dia: 'lunes' }; }",
      "  listar(): Array<Turno> { return []; }",
      "  mapa(): Promise<Record<string, unknown>> { return Promise.resolve({}); }",
      "  estado(activo: boolean) { return { ok: true, mensaje: 'listo', activo }; }",
      "  mixto(x: boolean) { if (x) return 1; return this.listar(); }",
      "}",
    ]);
    await w("src/turno.controller.ts", [
      'import { Body, Controller, Get, Post, Query } from "@nestjs/common";',
      'import { CrearTurnoDto, FormBody } from "./turno";',
      'import { TurnoService } from "./turno.service";',
      '@Controller("turnos")',
      "export class TurnoController {",
      "  constructor(private readonly svc: TurnoService) {}",
      "  @Post()",
      "  crear(@Body() dto: CrearTurnoDto) { return this.svc.crear(); }",
      '  @Post("form")',
      "  porFormulario(@FormBody() dto: CrearTurnoDto) { return this.svc.crear(); }",
      "  @Get()",
      "  async listar() { return await this.svc.listar(); }",
      '  @Get("mapa")',
      "  mapa() { return this.svc.mapa(); }",
      '  @Get("estado")',
      "  estado() { return this.svc.estado(true); }",
      '  @Get("salud")',
      "  salud() { return { ok: true, version: 2 }; }",
      '  @Get("ramas")',
      "  ramas(@Query(\"desde\") desde: string, @Query(\"limite\") limite?: number) { if (!desde) return { ok: false, motivo: \"falta\" }; return { ok: true, total: 3 }; }",
      '  @Get("filtrar")',
      "  filtrar(@Query() filtro: CrearTurnoDto) { return this.svc.listar(); }",
      '  @Get("mixto")',
      "  mixto() { return this.svc.mixto(true); }",
      "}",
    ]);
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("sin tipo de retorno anotado sigue la delegación; el cuerpo también llega por un decorador propio", async () => {
    const x = await tsParser.extract(leerRepo(dir));
    expect(x.endpoints.map((e) => `${e.metodo} ${e.ruta}: ${e.request} → ${e.response}${e.query ? ` ?${e.query}` : ""}`).sort()).toEqual([
      "GET /turnos/estado: null → TurnoService.estado:respuesta",
      "GET /turnos/filtrar: null → Turno[] ?CrearTurnoDto",
      "GET /turnos/mapa: null → Record<string, unknown>",
      "GET /turnos/mixto: null → null",
      "GET /turnos/ramas: null → TurnoController.ramas:respuesta ?TurnoController.ramas:query",
      "GET /turnos/salud: null → TurnoController.salud:respuesta",
      "GET /turnos: null → Turno[]",
      "POST /turnos/form: CrearTurnoDto → Turno",
      "POST /turnos: CrearTurnoDto → Turno",
    ]);
    const formas = x.formas[""]!;
    expect(formas["CrearTurnoDto"]).toEqual({ dia: "string", nota: "string | undefined" });
    expect(formas["TurnoController.salud:respuesta"]).toEqual({ ok: "boolean", version: "number" });
    // Dos `return` con objetos literales: una sola forma; lo que no está en los dos lleva `?`.
    expect(formas["TurnoController.ramas:respuesta"]).toEqual({ ok: "boolean", "motivo?": "string", "total?": "number" });
    expect(formas["TurnoController.ramas:query"]).toEqual({ desde: "string", "limite?": "number" });
    expect(formas["TurnoService.estado:respuesta"]).toEqual({ activo: "boolean", mensaje: "string", ok: "boolean" });
  });
});

describe("tablasDeSql (Kysely sql`…`)", () => {
  it("escrituras, lecturas, comillas y esquema; ignora CTE y FROM de funciones", async () => {
    const { tablasDeSql } = await import("../src/ts-parser.js");
    const r = (s: string) => tablasDeSql(s).map((x) => `${x.verbo} ${x.tabla} +${x.saltos}`);
    expect(r("\n  UPDATE `user` SET api_token = NULL\n  WHERE id = ?")).toEqual(["escribe_en user +1"]);
    expect(r("SELECT the_value FROM mockup m JOIN app.club c ON c.id = m.club_id")).toEqual(["lee_de mockup +0", "lee_de club +0"]);
    expect(r("DELETE FROM payment WHERE id = ?")).toEqual(["escribe_en payment +0"]);
    expect(r("INSERT INTO invoice (a) SELECT a FROM payment")).toEqual(["escribe_en invoice +0", "lee_de payment +0"]);
    expect(r("WITH ult AS (SELECT * FROM pago) SELECT EXTRACT(YEAR FROM fecha) FROM ult")).toEqual(["lee_de pago +0"]);
    expect(r("INSERT INTO top (a, b) VALUES (?, ?) ON DUPLICATE KEY UPDATE b = VALUES(b)")).toEqual(["escribe_en top +0"]);
  });
});

describe("ts-parser: pantallas y navegación del front", () => {
  let dir: string;
  beforeAll(async () => {
    const { mkdir, writeFile } = await import("node:fs/promises");
    dir = await mkdtemp(join(tmpdir(), "brain-front-"));
    const w = async (p: string, t: string[]) => {
      await mkdir(dirname(join(dir, p)), { recursive: true });
      await writeFile(join(dir, p), t.join("\n"));
    };
    await w("package.json", ['{ "name": "front", "dependencies": { "react-router": "7.0.0" } }']);
    await w("src/rutas.ts", ['export const ROUTES = { login: "/login", home: "/", perfil: "/perfil/:id" } as const;']);
    await w("src/lib.tsx", [
      "export declare function Navigate(p: any): any;",
      "export declare function Link(p: any): any;",
      "export declare function useNavigate(): (to: string) => void;",
      "export declare function memo<T>(f: T): T;",
      "export const lazyScreen = (load: () => Promise<any>, pick: (m: any) => any) => async () => ({ Component: pick(await load()) });",
    ]);
    await w("src/api.ts", ["export const api = { login: (u: string) => fetch(`/api/login?u=${u}`) };"]);
    await w("src/Perfil.tsx", ["export function Perfil() { return null; }"]);
    await w("src/Login.tsx", [
      'import { memo, useNavigate, Link } from "./lib";',
      'import { ROUTES } from "./rutas";',
      'import { api } from "./api";',
      "function Formulario(p: { onOk: () => void }) { api.login(\"x\"); p.onOk(); return null; }",
      "export const Login = memo(() => {",
      "  const navigate = useNavigate();",
      "  return <div><Formulario onOk={() => navigate(ROUTES.home)} /><Link to={`/perfil/${7}`} /></div>;",
      "});",
    ]);
    await w("src/router.tsx", [
      'import { Navigate, lazyScreen } from "./lib";',
      'import { ROUTES } from "./rutas";',
      'import { Login } from "./Login";',
      "function RequireAuth() { return <Navigate to={ROUTES.login} replace />; }",
      "function Shell() { return null; }",
      "const MENU = [{ path: ROUTES.perfil, titulo: \"Perfil\" }];",
      "export const rutas = [",
      "  { element: <RequireAuth />, children: [",
      "    { path: ROUTES.home, element: <Shell />, children: [",
      '      { path: "perfil/:id", lazy: lazyScreen(() => import("./Perfil"), (m) => m.Perfil) },',
      "    ] },",
      "  ] },",
      "  { path: ROUTES.login, element: <Login /> },",
      "];",
    ]);
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("rutas con su componente (directo, memo o diferido), paths anidados y lo que las envuelve", async () => {
    const x = await tsParser.extract(leerRepo(dir));
    const p = x.pantallas.map((s) => `${s.ruta} ${s.componente?.simbolo} [${s.envuelta.map((e) => e.simbolo).join(">")}] L${s.linea}`).sort();
    expect(p).toEqual(["/login Login [] L13", "/perfil/{id} Perfil [RequireAuth>Shell] L10"]);
  });

  it("navegaciones: navigate, enlaces, redirecciones de guardas e ítems de menú", async () => {
    const x = await tsParser.extract(leerRepo(dir));
    const n = x.navegaciones.map((v) => `${v.tipo} ${v.ruta} ${v.desde} ${v.archivo}#L${v.linea}`).sort();
    expect(n).toEqual([
      "enlace /perfil/{id} null src/router.tsx#L6",
      "enlace /perfil/{param} Login src/Login.tsx#L7",
      "navega / Login src/Login.tsx#L7",
      "redirige /login RequireAuth src/router.tsx#L4",
    ]);
  });

  it("un componente envuelto en memo es un símbolo y dibujar <X /> cuenta como llamarlo", async () => {
    const x = await tsParser.extract(leerRepo(dir));
    const login = x.archivos.find((a) => a.ruta === "src/Login.tsx")!;
    expect(login.simbolos.map((s) => s.nombre)).toContain("Login");
    expect(login.invoca?.filter((i) => i.desde === "Login").map((i) => i.simbolo)).toContain("Formulario");
  });
});

describe("ts-parser: Vue 3 con vue-router y componentes de un solo archivo", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "brain-vue-"));
    const w = async (p: string, t: string[]) => {
      await mkdir(dirname(join(dir, p)), { recursive: true });
      await writeFile(join(dir, p), t.join("\n"));
    };
    await w("package.json", ['{ "name": "web", "dependencies": { "vue": "3.4.0", "vue-router": "4.3.0", "axios": "1.6.0" } }']);
    await w("src/api/http.ts", ['import axios from "axios";', "export const http = axios.create({ baseURL: import.meta.env.VITE_API_URL });"]);
    await w("src/api/reservas.ts", ['import { http } from "./http";', "export const reservasApi = {", "  listar: () => http.get(`/reservas`),", "  crear: (r: unknown) => http.post(`/reservas`, r),", "};"]);
    await w("src/router/index.ts", [
      'import { createRouter, createWebHistory } from "vue-router";',
      'import Inicio from "../views/Inicio.vue";',
      "export const router = createRouter({ history: createWebHistory(), routes: [",
      '  { path: "/", name: "inicio", component: Inicio },',
      '  { path: "/reservas", component: () => import("../views/ReservasView.vue"), children: [',
      '    { path: ":id", name: "detalle", component: () => import("../views/reservas/index.vue") },',
      "  ] },",
      "] });",
    ]);
    await w("src/views/Inicio.vue", ["<template>", '  <router-link to="/reservas">Reservar</router-link>', '  <router-link :to="`/reservas/${r.id}`">Ver</router-link>', "  <router-link :to=\"{ name: 'detalle', params: { id: 1 } }\">Detalle</router-link>", "</template>", '<script setup lang="ts">', "const x = 1;", "</script>"]);
    await w("src/views/ReservasView.vue", [
      "<template>",
      '  <button @click="$router.push(\'/reservas/1\')">Ver</button>',
      "</template>",
      '<script setup lang="ts">',
      'import { onMounted } from "vue";',
      'import { reservasApi } from "../api/reservas";',
      'import { useRouter } from "vue-router";',
      "const router = useRouter();",
      'const cargar = async () => { await reservasApi.listar(); router.push({ name: "inicio" }); };',
      "onMounted(() => cargar());",
      "</script>",
    ]);
    await w("src/views/reservas/index.vue", ["<script setup>", 'import { reservasApi } from "../../api/reservas";', "reservasApi.crear({});", "</script>"]);
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("pantallas con su componente .vue, navegaciones del template y llamadas desde el script", () => {
    const x = tsParser.extract(leerRepo(dir)) as Extraccion;
    expect(x.pantallas.find((p) => p.ruta === "/reservas/{id}")!.envuelta).toEqual([{ archivo: "src/views/ReservasView.vue", simbolo: "ReservasView" }]);
    expect(x.pantallas.map((p) => `${p.ruta} ${p.componente?.archivo}#${p.componente?.simbolo}`).sort()).toEqual([
      "/ src/views/Inicio.vue#Inicio",
      // `/reservas` tiene hijas: es el layout que las envuelve, no una pantalla.
      "/reservas/{id} src/views/reservas/index.vue#reservasIndex",
    ]);
    expect(x.navegaciones.map((n) => `${n.archivo}#${n.linea} ${n.desde} ${n.ruta} ${n.tipo}`).sort()).toEqual([
      "src/views/Inicio.vue#2 Inicio /reservas enlace",
      // Plantilla con parámetro y ruta nombrada, en el template; ruta nombrada desde el script.
      "src/views/Inicio.vue#3 Inicio /reservas/{id} enlace",
      "src/views/Inicio.vue#4 Inicio /reservas/{id} enlace",
      "src/views/ReservasView.vue#2 ReservasView /reservas/1 navega",
      "src/views/ReservasView.vue#9 cargar / navega",
    ]);
    expect(x.llamadas.map((l) => `${l.archivo}#${l.linea} ${l.metodo} ${l.url.texto}`).sort()).toEqual(["src/api/reservas.ts#3 GET ${env:VITE_API_URL}/reservas", "src/api/reservas.ts#4 POST ${env:VITE_API_URL}/reservas"]);
    // El componente llega a la función que llama a la API.
    const vista = x.archivos.find((a) => a.ruta === "src/views/ReservasView.vue")!;
    expect(vista.lenguaje).toBe("vue");
    expect(vista.invoca?.map((i) => `${i.desde} → ${i.archivo}#${i.simbolo}`).sort()).toEqual(["ReservasView → src/views/ReservasView.vue#cargar", "cargar → src/api/reservas.ts#reservasApi.listar"]);
    expect(x.archivos.find((a) => a.ruta === "src/views/reservas/index.vue")!.invoca?.map((i) => `${i.desde} → ${i.simbolo}`)).toEqual(["reservasIndex → reservasApi.crear"]);
  });
});

describe("ts-parser: pantallas de React Router v5", () => {
  let dir: string;
  beforeAll(async () => {
    const { mkdir, writeFile } = await import("node:fs/promises");
    dir = await mkdtemp(join(tmpdir(), "brain-front-v5-"));
    const w = async (p: string, t: string[]) => {
      await mkdir(dirname(join(dir, p)), { recursive: true });
      await writeFile(join(dir, p), t.join("\n"));
    };
    await w("package.json", ['{ "name": "front", "dependencies": { "react-router-dom": "5.3.4" } }']);
    await w("src/lib.tsx", [
      "export declare function Route(p: any): any;",
      "export declare function Switch(p: any): any;",
      "export declare function Redirect(p: any): any;",
      "export declare function lazy<T>(f: () => Promise<{ default: T }>): T;",
    ]);
    await w("src/pages/Login.tsx", ["export default function Login() { return null; }"]);
    await w("src/pages/Club.tsx", ["export default function Club() { return null; }"]);
    await w("src/pages/Pago.tsx", ["export default function Pago() { return null; }"]);
    await w("src/pages/Panel.tsx", ["export function Panel() { return null; }"]);
    await w("src/pages/Usuarios.tsx", ["export function Usuarios() { return null; }"]);
    await w("src/LayoutRoute.tsx", [
      'import { Route } from "./lib";',
      "export default function LayoutRoute(p: any) { return <Route {...p} />; }",
    ]);
    await w("src/App.tsx", [
      'import { Route, Switch, Redirect, lazy } from "./lib";',
      'import LayoutRoute from "./LayoutRoute";',
      'import { Panel } from "./pages/Panel";',
      'import { Usuarios } from "./pages/Usuarios";',
      'const Login = lazy (() => import ("./pages/Login"));',
      'const Club = lazy(() => import("./pages/Club"));',
      'const Pago = lazy(() => import("./pages/Pago"));',
      "export function App() {",
      "  return <Switch>",
      '    <Route exact path="/" render={() => <Redirect to="/login" />} />',
      '    <LayoutRoute exact path="/login" component={Login} />',
      '    <Route exact path="/club/:id">',
      "      <Club />",
      "    </Route>",
      '    <Route path="/pago" render={() => <Pago />} />',
      '    <Route path="/admin">',
      "      <Panel>",
      '        <Route exact path="/admin/usuarios" component={Usuarios} />',
      "      </Panel>",
      "    </Route>",
      "  </Switch>;",
      "}",
    ]);
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("componente como hijo, por render o diferido con lazy; envolturas propias; sin redirecciones ni layouts como pantallas", async () => {
    const x = await tsParser.extract(leerRepo(dir));
    const p = x.pantallas.map((s) => `${s.ruta} ${s.componente?.simbolo} ${s.componente?.archivo} [${s.envuelta.map((e) => e.simbolo).join(">")}] L${s.linea}`).sort();
    expect(p).toEqual([
      "/admin/usuarios Usuarios src/pages/Usuarios.tsx [Panel] L18",
      "/club/{id} Club src/pages/Club.tsx [] L12",
      "/login Login src/pages/Login.tsx [LayoutRoute] L11",
      "/pago Pago src/pages/Pago.tsx [] L15",
    ]);
  });
});

describe("ts-parser: pantallas de React Navigation", () => {
  let dir: string;
  beforeAll(async () => {
    const { mkdir, writeFile } = await import("node:fs/promises");
    dir = await mkdtemp(join(tmpdir(), "brain-front-rn-"));
    const w = async (p: string, t: string[]) => {
      await mkdir(dirname(join(dir, p)), { recursive: true });
      await writeFile(join(dir, p), t.join("\n"));
    };
    await w("package.json", ['{ "name": "app", "dependencies": { "@react-navigation/native-stack": "7.0.0" } }']);
    await w("src/lib.tsx", [
      "export declare const Stack: { Navigator(p: any): any; Screen(p: any): any };",
      "export declare function useNavigation(): { navigate(n: any, p?: any): void; reset(s: any): void; push(n: string): void };",
    ]);
    await w("src/features/home/HomeScreen.tsx", [
      'import { useNavigation } from "../../lib";',
      "export function HomeScreen() {",
      "  const navigation = useNavigation();",
      '  navigation.navigate("perfilScreen", { id: 1 });',
      '  navigation.navigate({ name: "ajustesScreen" });',
      "  return null;",
      "}",
    ]);
    await w("src/features/home/index.ts", ['export { HomeScreen } from "./HomeScreen";']);
    await w("src/features/perfil/PerfilScreen.tsx", [
      'import { useNavigation } from "../../lib";',
      "export default function PerfilScreen() {",
      "  const navigation = useNavigation();",
      '  navigation.reset({ index: 0, routes: [{ name: "homeScreen" }] });',
      "  return null;",
      "}",
    ]);
    await w("src/features/ajustes/Ajustes.tsx", ["export function Ajustes(p: any) { return null; }"]);
    await w("src/navigation/HomeStack.tsx", [
      'import { Stack } from "../lib";',
      'import { HomeScreen } from "../features/home";',
      'import PerfilScreen from "../features/perfil/PerfilScreen";',
      'import { Ajustes } from "../features/ajustes/Ajustes";',
      "export function HomeStack() {",
      "  return <Stack.Navigator>",
      '    <Stack.Screen name="homeScreen" component={HomeScreen} />',
      '    <Stack.Screen name="perfilScreen" component={PerfilScreen as any} />',
      '    <Stack.Screen name="ajustesScreen">{(props) => <Ajustes {...props} />}</Stack.Screen>',
      "  </Stack.Navigator>;",
      "}",
    ]);
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("cada Screen es una pantalla /<name> con su componente real, aunque venga de un barril o de una función hija", async () => {
    const x = await tsParser.extract(leerRepo(dir));
    const p = x.pantallas.map((s) => `${s.ruta} ${s.componente?.simbolo} ${s.componente?.archivo} L${s.linea}`).sort();
    expect(p).toEqual([
      "/ajustesScreen Ajustes src/features/ajustes/Ajustes.tsx L9",
      "/homeScreen HomeScreen src/features/home/HomeScreen.tsx L7",
      "/perfilScreen PerfilScreen src/features/perfil/PerfilScreen.tsx L8",
    ]);
  });

  it("navegaciones por nombre: navigate(nombre), navigate({ name }) y reset({ routes })", async () => {
    const x = await tsParser.extract(leerRepo(dir));
    const n = x.navegaciones.map((v) => `${v.tipo} ${v.ruta} ${v.desde} ${v.archivo}#L${v.linea}`).sort();
    expect(n).toEqual([
      "navega /ajustesScreen HomeScreen src/features/home/HomeScreen.tsx#L5",
      "navega /perfilScreen HomeScreen src/features/home/HomeScreen.tsx#L4",
      "redirige /homeScreen PerfilScreen src/features/perfil/PerfilScreen.tsx#L4",
    ]);
  });
});

describe("eventos y colas: del código al contrato y al grafo", () => {
  let dir: string, brain: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "brain-eventos-"));
    brain = join(dir, "brain");
    const repo = join(dir, "avisos");
    const w = async (base: string, ruta: string, lineas: string[]) => {
      await mkdir(dirname(join(base, ruta)), { recursive: true });
      await writeFile(join(base, ruta), lineas.join("\n") + "\n");
    };
    const pagina = (id: string, tipo: string, extra: string[] = []) => ["---", `id: ${id}`, `tipo: ${tipo}`, `nombre: ${id}`, `resumen: ${id}.`, ...extra, "---", `# ${id}`];
    await w(brain, "technology/repo-avisos.md", pagina("repo-avisos", "repo"));
    await w(brain, "technology/svc-avisos.md", pagina("svc-avisos", "svc", ["vive_en: [repo-avisos]"]));
    await w(brain, "technology/queue-turno-creado.md", pagina("queue-turno-creado", "queue", ['aliases: ["turno.creado"]']));
    await w(repo, "package.json", ['{ "name": "avisos", "dependencies": { "@nestjs/common": "10" } }']);
    await w(repo, "src/turno.controller.ts", [
      'import { Controller, Post } from "@nestjs/common";',
      'import { TurnoService } from "./turno.service";',
      '@Controller("turnos")',
      "export class TurnoController {",
      "  constructor(private readonly turnos: TurnoService) {}",
      "  @Post()",
      "  crear() { return this.turnos.crear(); }",
      "}",
    ]);
    await w(repo, "src/turno.service.ts", [
      'import { RECORDATORIO } from "./claves";',
      "export class TurnoService {",
      "  constructor(private readonly bus: { emit(k: string, p: unknown): void; send(k: string): void }, private readonly vistos: Set<string>) {}",
      "  crear() {",
      '    this.bus.emit("turno.creado", { id: 1 });',
      "    this.bus.emit(RECORDATORIO, {});",
      '    this.bus.send("sin.suscriptor");',
      '    this.vistos.add("no.es.evento");',
      "    this.bus.emit(String(Date.now()), {});",
      "    const local = this.vistos.size > 0 ? 'a' : 'b';",
      "    this.bus.emit(local, {});",
      "    return true;",
      "  }",
      "}",
    ]);
    await w(repo, "src/claves.ts", ['export const RECORDATORIO = "turno.recordatorio";']);
    await w(repo, "src/escucha.ts", ['import { OnEvent } from "@nestjs/event-emitter";', "export class Escucha {", '  @OnEvent("turno.creado")', "  alCrear() {}", "}"]);
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("el contrato lista lo que publica y consume; con página de cola, el servicio y el endpoint quedan unidos a ella", async () => {
    const r = await indexar(join(dir, "avisos"), brain);
    const contrato = r.contratos.find((c) => c.svc === "svc-avisos")!;
    // `send` sin suscriptor, `Set.add` y una clave que es una variable suelta no son eventos; la constante se resuelve a su valor.
    expect(contrato.eventos.map((e) => `${e.direccion} ${e.nombre} → ${e.cola} @ ${e.evidencia}`)).toEqual([
      "consume turno.creado → queue-turno-creado @ repo-avisos:src/escucha.ts#L3",
      "publica turno.creado → queue-turno-creado @ repo-avisos:src/turno.service.ts#L5",
      "publica turno.recordatorio → null @ repo-avisos:src/turno.service.ts#L6",
    ]);
    expect(r.aristas.filter((a) => a.hasta === "queue-turno-creado").map((a) => `${a.desde} ${a.verbo} ${a.evidencia}`)).toEqual([
      "svc-avisos consume_de repo-avisos:src/escucha.ts#L3",
      "svc-avisos publica_en repo-avisos:src/turno.service.ts#L5",
    ]);
    await escribirIndex(brain, r);
    await compileDir(brain);
    const g = JSON.parse(await readFile(join(brain, "_build/graph.json"), "utf8")) as { edges: Array<{ desde: string; verbo: string; hasta: string }> };
    expect(g.edges.filter((e) => e.hasta === "queue-turno-creado").map((e) => `${e.desde} ${e.verbo}`)).toEqual([
      "svc-avisos consume_de",
      "svc-avisos publica_en",
      "svc-avisos:POST:/turnos publica_en",
    ]);
  });
});

describe("esquema-parser: tablas, columnas y claves foráneas desde DDL en cualquier archivo", () => {
  let dir: string, brain: string, repo: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "brain-esquema-"));
    brain = join(dir, "brain");
    repo = join(dir, "agenda");
    const w = async (base: string, ruta: string, lineas: string[]) => {
      await mkdir(dirname(join(base, ruta)), { recursive: true });
      await writeFile(join(base, ruta), lineas.join("\n") + "\n");
    };
    const pagina = (id: string, tipo: string, extra: string[] = []) => ["---", `id: ${id}`, `tipo: ${tipo}`, `nombre: ${id}`, `resumen: ${id}.`, ...extra, "---", `# ${id}`];
    await w(brain, "technology/repo-agenda.md", pagina("repo-agenda", "repo"));
    await w(brain, "technology/tabla-turno.md", pagina("tabla-turno", "tabla", ["aliases: [turno]"]));
    await w(brain, "technology/tabla-paciente.md", pagina("tabla-paciente", "tabla", ["aliases: [paciente]"]));
    // La página usa el nombre de la clase; la tabla física, snake_case.
    await w(brain, "technology/tabla-salaespera.md", pagina("tabla-salaespera", "tabla", ["aliases: [SalaEspera]"]));
    await w(repo, "db/002_sala.sql", ["CREATE TABLE sala_espera (id INT PRIMARY KEY, capacidad INT);"]);
    await w(repo, "db/001_inicial.sql", [
      "CREATE TABLE paciente (",
      "  id INT NOT NULL AUTO_INCREMENT,",
      "  nombre VARCHAR(120) NOT NULL,",
      "  apodo VARCHAR(40),",
      "  PRIMARY KEY (id)",
      ");",
      "CREATE TABLE IF NOT EXISTS `turno` (",
      "  `id` BIGINT PRIMARY KEY,",
      "  `paciente_id` INT NOT NULL,",
      "  `inicio` TIMESTAMP WITH TIME ZONE NOT NULL,",
      "  `importe` DECIMAL(10, 2),",
      "  CONSTRAINT fk_turno_paciente FOREIGN KEY (`paciente_id`) REFERENCES `paciente` (`id`)",
      ");",
      "CREATE TABLE borrador (id INT);",
      "CREATE TABLE copia AS SELECT * FROM turno;",
    ]);
    // Migración en otro lenguaje: el SQL va dentro de strings.
    await w(repo, "migrations/Version002.php", [
      "<?php",
      "final class Version002 {",
      "  public function up($schema): void {",
      "    $this->addSql('ALTER TABLE paciente ADD email VARCHAR(255) DEFAULT NULL, DROP apodo');",
      "    $this->addSql('ALTER TABLE turno ADD sala_id INT NOT NULL');",
      "    $this->addSql('DROP TABLE borrador');",
      "  }",
      "  // El rollback deshace lo de up(): no es el esquema vigente.",
      "  public function down($schema): void {",
      "    $this->addSql('ALTER TABLE paciente DROP email, ADD apodo VARCHAR(40)');",
      "    $this->addSql('DROP TABLE turno');",
      "  }",
      "}",
    ]);
    // Lo mismo con migraciones de JavaScript: `down` como método o como propiedad.
    await w(repo, "migrations/Version003.js", [
      "module.exports = {",
      "  up: async (q) => { await q.sequelize.query('ALTER TABLE turno ADD sala_nombre VARCHAR(80)'); },",
      "  down: async (q) => { await q.sequelize.query('DROP TABLE paciente'); },",
      "};",
    ]);
    await w(repo, "migrations/Version004.ts", [
      "export class Nota {",
      "  async up(q: Runner): Promise<void> { await q.query(`ALTER TABLE turno ADD nota TEXT`); }",
      "  async down(q: Runner): Promise<void> {",
      "    await q.query(`ALTER TABLE turno DROP nota`);",
      "    await q.query(`DROP TABLE turno`);",
      "  }",
      "}",
    ]);
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("aplica CREATE, ALTER y DROP en orden y deja el esquema final; los rollback (down) no cuentan", () => {
    const x = esquemaParser.extract(leerRepo(repo)) as Extraccion;
    const texto = (x.esquema ?? []).map((t) => `${t.tabla} @ ${t.archivo}#L${t.linea}: ${t.columnas.map((c) => `${c.nombre} ${c.tipo}${c.pk ? " pk" : ""}${c.nulo ? " null" : ""}`).join(" | ")}`);
    expect(texto).toEqual([
      "paciente @ db/001_inicial.sql#L1: id int pk | nombre varchar(120) | email varchar(255) null",
      "sala_espera @ db/002_sala.sql#L1: id int pk | capacidad int null",
      "turno @ db/001_inicial.sql#L7: id bigint pk | paciente_id int | inicio timestamp with time zone | importe decimal(10, 2) null | sala_id int | sala_nombre varchar(80) null | nota text null",
    ]);
    expect(x.esquema!.find((t) => t.tabla === "turno")!.fks).toEqual([{ columnas: ["paciente_id"], tabla: "paciente", columnasRef: ["id"], archivo: "db/001_inicial.sql", linea: 12 }]);
  });

  it("en el grafo: columnas en la tabla, la clave foránea como dependencia, y se busca por columna", async () => {
    await escribirIndex(brain, await indexar(repo, brain));
    const { salidas } = await compileDir(brain);
    const g = salidas.graph;
    expect((g.nodes.find((n) => n.id === "tabla-turno")!.atributos["columnas"] as Array<{ nombre: string }>).map((c) => c.nombre)).toEqual(["id", "paciente_id", "inicio", "importe", "sala_id", "sala_nombre", "nota"]);
    expect((g.nodes.find((n) => n.id === "tabla-salaespera")!.atributos["columnas"] as Array<{ nombre: string }>).map((c) => c.nombre)).toEqual(["id", "capacidad"]);
    expect(g.edges.filter((e) => e.desde === "tabla-turno").map((e) => `${e.verbo} ${e.hasta} (${e.dato}) ${e.evidencia}`)).toEqual(["depende_de tabla-paciente (paciente_id → id) repo-agenda:db/001_inicial.sql#L12"]);
    const ctx = await cargarContexto(brain);
    expect(buscarNodo(ctx, { texto: "sala_id" }).nodos.map((n) => `${n.id} ${n.coincidencia}`)).toEqual(["tabla-turno columna"]);
    // Cambiar la tabla referenciada alcanza a la que la referencia, y el impacto trae las columnas.
    const imp = impactoDe(ctx, { pieza: "tabla-paciente" }) as { columnas: string[]; tecnicas: Array<{ id: string }> };
    expect(imp.columnas).toEqual(["id int pk", "nombre varchar(120)", "email varchar(255) null"]);
    expect(imp.tecnicas.map((t) => t.id)).toContain("tabla-turno");
  });
});

describe("infra-parser: imágenes, compose, pipelines, variables y proxy", () => {
  let dir: string, brain: string, repo: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "brain-infra-"));
    brain = join(dir, "brain");
    repo = join(dir, "agenda");
    const w = async (base: string, ruta: string, lineas: string[]) => {
      await mkdir(dirname(join(base, ruta)), { recursive: true });
      await writeFile(join(base, ruta), lineas.join("\n") + "\n");
    };
    const pagina = (id: string, tipo: string, extra: string[] = []) => ["---", `id: ${id}`, `tipo: ${tipo}`, `nombre: ${id}`, `resumen: ${id}.`, ...extra, "---", `# ${id}`];
    await w(brain, "technology/repo-agenda.md", pagina("repo-agenda", "repo"));
    await w(brain, "technology/svc-agenda.md", pagina("svc-agenda", "svc", ["aliases: [api]", "vive_en: [repo-agenda]"]));
    await w(brain, "technology/db-agenda.md", pagina("db-agenda", "db", ["aliases: [db]"]));
    await w(repo, "package.json", ['{ "name": "agenda" }']);
    await w(repo, "Dockerfile", ["ARG BASE=node:22", "FROM ${BASE} AS build", "RUN npm ci", "FROM build AS pruebas", "FROM node:22-slim", "WORKDIR /app", "EXPOSE 3000", 'CMD ["node", "dist/main.js"]']);
    await w(repo, "docker-compose.yml", [
      "services:",
      "  api:",
      "    build: .",
      "    ports:",
      '      - "3000:3000"',
      "    depends_on: [db, cache]",
      "    environment:",
      "      DATABASE_URL: postgres://usuario:clave-de-compose@db/agenda",
      "  db:",
      "    image: postgres:16",
      "  cache:",
      "    image: redis:7",
    ]);
    await w(repo, ".env.example", ["# ejemplo", "DATABASE_URL=postgres://localhost/agenda", "export JWT_SECRET=cambiar", "", "PUERTO=3000"]);
    await w(repo, ".env", ["JWT_SECRET=valor-real-que-no-debe-salir"]);
    await w(repo, "bitbucket-pipelines.yml", [
      "definitions:",
      "  steps:",
      "    - step: &check",
      "        name: Check",
      "        script:",
      "          - npm test",
      "pipelines:",
      "  branches:",
      "    main:",
      "      - step: *check",
      "      - step:",
      "          name: Publicar",
      "          deployment: production",
      "          script:",
      "            - ./deploy.sh",
    ]);
    await w(repo, ".github/workflows/ci.yml", ["name: CI", "on: [push, pull_request]", "jobs:", "  test:", "    runs-on: ubuntu-latest", "    steps:", "      - uses: actions/checkout@v4", "      - name: Tests", "        run: npm test"]);
    await w(repo, ".gitlab-ci.yml", ["stages: [deploy]", ".base:", "  script: [echo no]", "desplegar:", "  stage: deploy", "  environment: staging", "  script:", "    - ./deploy.sh staging"]);
    await w(repo, "ops/nginx.conf", ["server {", "  listen 80;", "  server_name agenda.test;", "  location /api/ {", "    proxy_pass http://api:3000/;", "  }", "  location / {", "    root /usr/share/nginx/html;", "  }", "}"]);
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("extrae cada pieza con su archivo y línea; de las variables, solo los nombres de los archivos de ejemplo", () => {
    const x = infraParser.extract(leerRepo(repo)) as Extraccion;
    expect((x.infra ?? []).map((i) => `${i.archivo}#L${i.linea} ${i.clase} ${i.nombre}: ${i.detalle.join(" | ")}`)).toEqual([
      ".env.example#L1 variables .env.example: DATABASE_URL | JWT_SECRET | PUERTO",
      ".github/workflows/ci.yml#L4 pipeline CI: test: cuando push, pull_request | usa actions/checkout@v4 | paso Tests | corre npm test",
      ".gitlab-ci.yml#L4 pipeline desplegar: etapa deploy | despliega en staging | corre ./deploy.sh staging",
      "Dockerfile#L5 imagen node:22-slim: etapa build: node:22 | etapa pruebas: node:22 | base node:22-slim | directorio /app | puerto 3000 | comando [\"node\", \"dist/main.js\"]",
      "bitbucket-pipelines.yml#L9 pipeline branches main: paso Check | corre npm test | paso Publicar | despliega en production | corre ./deploy.sh",
      "docker-compose.yml#L2 servicio api: construye . | puerto 3000:3000 | depende de cache | depende de db | variable DATABASE_URL",
      "docker-compose.yml#L9 servicio db: imagen postgres:16",
      "docker-compose.yml#L11 servicio cache: imagen redis:7",
      "ops/nginx.conf#L1 proxy servidor: escucha 80 | nombre agenda.test",
      "ops/nginx.conf#L4 proxy /api/: → http://api:3000/",
      "ops/nginx.conf#L7 proxy /: archivos de /usr/share/nginx/html",
    ]);
  });

  it("en el brain: la infraestructura queda en su nodo, compose aporta dependencias y la consulta infra filtra por texto", async () => {
    const r = await indexar(repo, brain);
    await escribirIndex(brain, r);
    const json = await readFile(join(brain, "_build/files/repo-agenda.json"), "utf8");
    // Ni el `.env` real ni los valores de compose o del ejemplo llegan al brain.
    for (const secreto of ["valor-real-que-no-debe-salir", "clave-de-compose", "cambiar", "postgres://"]) expect(json).not.toContain(secreto);
    await compileDir(brain);
    const ctx = await cargarContexto(brain);
    expect(ctx.graph.edges.filter((e) => e.verbo === "depende_de").map((e) => `${e.desde} → ${e.hasta} ${e.evidencia}`)).toEqual(["svc-agenda → db-agenda repo-agenda:docker-compose.yml#L2"]);
    const de = (p: Parameters<typeof infra>[1]) => (infra(ctx, p) as { items: Array<{ de: string; clase: string; nombre: string; detalle: string[] }> }).items.map((i) => `${i.de} ${i.clase} ${i.nombre}: ${i.detalle.join(" | ")}`);
    // Un solo servicio en el repo: lo del repo es suyo; el servicio de compose `db` va a la base.
    expect(de({ nodo: "db-agenda" })).toEqual(["db-agenda servicio db: imagen postgres:16"]);
    expect(de({ texto: "DATABASE_URL" })).toEqual(["svc-agenda variables .env.example: DATABASE_URL", "svc-agenda servicio api: variable DATABASE_URL"]);
    expect(de({ nodo: "svc-agenda", texto: "despliega" })).toEqual([
      "svc-agenda pipeline desplegar: despliega en staging",
      "svc-agenda pipeline branches main: despliega en production",
    ]);
    expect((infra(ctx, { texto: "kubernetes" }) as { avisos: string[] }).avisos).toEqual(["nothing matches: no infrastructure is declared for that in the indexed repos"]);
  });
});

describe("php-parser: llamadas que el código no declara", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "brain-php-sin-tipo-"));
    await mkdir(join(dir, "src"), { recursive: true });
    await writeFile(join(dir, "composer.json"), '{ "require": { "symfony/framework-bundle": "6" } }\n');
    await writeFile(
      join(dir, "src/PedidoController.php"),
      ["<?php", "class PedidoController {", "  public function crear(Request $request) {", "    $svc = $this->container->get('facturador');", "    $svc->emitir();", "    $svc->getId();", "    $request->get('id');", "    return $this->json([]);", "  }", "}", ""].join("\n"),
    );
    await writeFile(join(dir, "src/Facturador.php"), ["<?php", "class Facturador {", "  public function emitir() { return strtoupper('f'); }", "  public function getId() { return 1; }", "}", ""].join("\n"));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("una llamada sin tipo a un método que existe en el repo queda anotada con sus candidatos; lo del framework no", async () => {
    const x = await phpParser.extract(leerRepo(dir));
    const a = x.archivos.find((f) => f.ruta === "src/PedidoController.php");
    // `$svc` no tiene tipo: no se adivina, pero se anota a qué puede ir. `$request->get` y `$this->json` son del
    // framework, y `getId` no llama a nada: ninguno de los tres puede cortar un recorrido.
    expect(a?.invoca).toBeUndefined();
    expect(a?.sinResolver).toEqual([{ desde: "PedidoController.crear", linea: 5, llamada: "$svc->emitir", candidatos: ["Facturador.emitir"] }]);
  });
});

describe("ts-parser: funciones que envuelven la llamada HTTP", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "brain-ts-envoltura-"));
    await mkdir(join(dir, "src"), { recursive: true });
    await writeFile(join(dir, "package.json"), '{ "name": "tienda-web", "dependencies": { "axios": "1" } }\n');
    await writeFile(
      join(dir, "src/http.ts"),
      ['import axios from "axios";', "export const cliente = axios.create({ baseURL: process.env.API_URL });", "export const get = async <T>(url: string) => (await cliente.get<T>(url)).data;", "export const traer = <T>(ruta: string) => get<T>(ruta);", ""].join("\n"),
    );
    await writeFile(
      join(dir, "src/premios.ts"),
      ['import { get, traer } from "./http";', 'const RUTAS = { estado: "/premios/estado", clubes: "/premios/clubes" } as const;', "export const premiosApi = {", "  estado: () => get(RUTAS.estado),", "  clubes: () => traer(RUTAS.clubes),", "};", ""].join("\n"),
    );
    // Un objeto que reúne funciones por referencia, y quien lo usa.
    await writeFile(join(dir, "src/votos.ts"), ['import { get } from "./http";', 'const traerVotos = () => get("/votos");', 'const contar = () => get("/votos/total");', "export const votosApi = { traerVotos, total: contar };", ""].join("\n"));
    await writeFile(join(dir, "src/usaVotos.ts"), ['import { votosApi } from "./votos";', "export function useVotos() {", "  votosApi.traerVotos();", "  return votosApi.total();", "}", ""].join("\n"));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("la llamada es la de quien invoca a la envoltura, con su ruta; la envoltura sola no cuenta", async () => {
    const x = await tsParser.extract(leerRepo(dir));
    expect(x.llamadas.map((l) => `${l.archivo}#L${l.linea} ${l.metodo} ${l.url.ruta}`).sort()).toEqual(["src/premios.ts#L4 GET /premios/estado", "src/premios.ts#L5 GET /premios/clubes", "src/votos.ts#L2 GET /votos", "src/votos.ts#L3 GET /votos/total"]);
  });

  it("llamar a una propiedad de un objeto que apunta a una función es llamar a esa función", async () => {
    const x = await tsParser.extract(leerRepo(dir));
    const a = x.archivos.find((f) => f.ruta === "src/usaVotos.ts");
    expect(a?.invoca?.map((i) => `${i.desde} → ${i.simbolo}@${i.linea}`)).toEqual(["useVotos → contar@4", "useVotos → traerVotos@3"]);
  });
});

describe("extractores del proyecto", () => {
  let dir: string, repo: string, brain: string;
  const extractor = (nombre: string, salida: unknown) => writeFile(join(brain, "extractors/repo-pedidos", nombre), `console.log(JSON.stringify(${JSON.stringify(salida)}));\n`);
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "brain-extractores-"));
    repo = join(dir, "pedidos");
    brain = join(dir, "brain");
    // Un back en un lenguaje que FlowBrain no conoce: los parsers no ven nada.
    await mkdir(join(repo, "src"), { recursive: true });
    await writeFile(join(repo, "src/rutas.go"), ["package main", "", 'r.POST("/api/pedidos", h.Crear)', ""].join("\n"));
    await writeFile(join(repo, "src/handler.go"), ["package main", "", "func (h *PedidosHandler) Crear(c *gin.Context) {", "  h.repo.Guardar(p)", "}", ""].join("\n"));
    await writeFile(join(repo, "src/repo.go"), ["package main", "", "func (r *PedidosRepo) Guardar(p Pedido) {", '  r.db.Exec("UPDATE pedidos SET estado = ?, total = ? WHERE id = ?")', "}", ""].join("\n"));
    await writeFile(join(repo, "src/pedido.go"), ["package main", "", "type Pedido struct {", "  Estado string", "}", ""].join("\n"));
    await mkdir(join(brain, "extractors/repo-pedidos"), { recursive: true });
    await mkdir(join(brain, "technology"), { recursive: true });
    await mkdir(join(brain, "product"), { recursive: true });
    await extractor("10-capas.mjs", {
      simbolos: [
        { archivo: "src/handler.go", nombre: "PedidosHandler.Crear", tipo: "metodo", linea: 3, fin: 5 },
        { archivo: "src/repo.go", nombre: "PedidosRepo.Guardar", tipo: "metodo", linea: 3, fin: 5 },
        { archivo: "src/pedido.go", nombre: "Pedido", tipo: "tipo", linea: 3, fin: 5 },
        { archivo: "src/no-existe.go", nombre: "Fantasma", tipo: "metodo", linea: 1 },
      ],
      referencias: [
        { desde: { archivo: "src/repo.go", simbolo: "PedidosRepo.Guardar" }, hacia: { archivo: "src/pedido.go", simbolo: "Pedido" }, linea: 3 },
        { desde: { archivo: "src/repo.go", simbolo: "PedidosRepo.Guardar" }, hacia: { archivo: "src/pedido.go", simbolo: "Fantasma" }, linea: 3 },
      ],
      invocaciones: [
        { desde: { archivo: "src/handler.go", simbolo: "PedidosHandler.Crear" }, hacia: { archivo: "src/repo.go", simbolo: "PedidosRepo.Guardar" }, linea: 4 },
        { desde: { archivo: "src/handler.go", simbolo: "PedidosHandler.Crear" }, hacia: { archivo: "src/repo.go", simbolo: "PedidosRepo.Guardar" }, linea: 40 },
      ],
      endpoints: [{ metodo: "post", ruta: "/api/pedidos", archivo: "src/handler.go", linea: 3 }],
      accesos: [
        { archivo: "src/repo.go", linea: 4, tabla: "pedidos", verbo: "escribe", columnas: ["total", "estado"] },
        { archivo: "src/repo.go", linea: 400, tabla: "pedidos", verbo: "escribe" },
        // Solo quiere completar columnas de un acceso que ya exista (una lectura en esa línea): como no existe, no la crea.
        { archivo: "src/repo.go", linea: 4, tabla: "pedidos", verbo: "lee", columnas: ["x"], soloColumnas: true },
      ],
    });
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("lo que cita archivo y línea reales entra al índice; lo demás se rechaza con el motivo", async () => {
    const r = await indexar(repo, brain, { permitirRepoNuevo: true, repo: "repo-pedidos", extractores: { aprobar: true } });
    expect(r.extractores).toHaveLength(1);
    const inf = r.extractores[0]!;
    expect(inf.error).toBeUndefined();
    expect(inf.aceptados).toMatchObject({ simbolos: 3, invocaciones: 1, referencias: 1, endpoints: 1, accesos: 1 });
    expect(inf.rechazados).toBe(4);
    expect(inf.omitidos).toBe(1);
    expect(r.pendientes.some((p) => p.verbo === "lee_de")).toBe(false);
    expect(inf.motivos.join("\n")).toMatch(/el archivo no existe en el repo[\s\S]*la línea no está dentro del símbolo que llama[\s\S]*la línea no existe en ese archivo/);
    const handler = r.archivos.archivos.find((a) => a.ruta === "src/handler.go");
    expect(handler?.simbolos).toEqual([{ linea: 3, nombre: "PedidosHandler.Crear", tipo: "metodo", fin: 5 }]);
    expect(handler?.invoca).toEqual([{ desde: "PedidosHandler.Crear", archivo: "src/repo.go", simbolo: "PedidosRepo.Guardar", linea: 4, extractor: true }]);
    // Una referencia une un símbolo con un tipo que nombra; la que apunta a un símbolo que no existe se rechaza.
    expect(r.archivos.archivos.find((a) => a.ruta === "src/repo.go")?.referencias).toEqual([{ desde: "PedidosRepo.Guardar", archivo: "src/pedido.go", simbolo: "Pedido", linea: 3 }]);
    expect(inf.motivos.join("\n")).toMatch(/referencias: no existe el símbolo `hacia`/);
    // El acceso existe aunque todavía no haya página de la tabla: queda pendiente, a nombre de `pedidos`.
    expect(r.pendientes.filter((p) => p.verbo === "escribe_en").map((p) => `${p.evidencia} ${p.objetivo}`)).toEqual(["repo-pedidos:src/repo.go#L4 pedidos"]);
  });

  it("un extractor aporta el esquema de una tabla que ningún parser entiende; lo que no aparece en el archivo se rechaza", async () => {
    await writeFile(join(repo, "src/modelo.go"), ["package main", "", "type Pedido struct {", "  ID int", "  Estado string", "}", ""].join("\n"));
    await writeFile(join(brain, "technology/tabla-pedidos.md"), ["---", "id: tabla-pedidos", "tipo: tabla", "nombre: pedidos", "resumen: Pedidos.", "aliases: [pedidos]", "---", "# Pedidos", ""].join("\n"));
    await extractor("40-esquema.mjs", {
      esquema: [
        { tabla: "pedidos", archivo: "src/modelo.go", linea: 3, columnas: [{ nombre: "id", tipo: "int", pk: true }, { nombre: "estado", tipo: "text", nulo: true }] },
        { tabla: "facturas", archivo: "src/modelo.go", linea: 3, columnas: [{ nombre: "cae", tipo: "text" }] },
        { tabla: "vacia", archivo: "src/modelo.go", linea: 3, columnas: [] },
      ],
    });
    const r = await indexar(repo, brain, { permitirRepoNuevo: true, repo: "repo-pedidos", extractores: { aprobar: true } });
    const inf = r.extractores.find((e) => e.extractor === "40-esquema.mjs")!;
    expect([inf.aceptados.esquema, inf.rechazados]).toEqual([1, 2]);
    expect(inf.motivos.join("\n")).toMatch(/ni la tabla ni sus columnas aparecen en ese archivo[\s\S]*faltan `columnas`/);
    expect(r.archivos.esquema).toEqual([{ tabla: "tabla-pedidos", evidencia: "repo-pedidos:src/modelo.go#L3", columnas: [{ nombre: "id", tipo: "int", nulo: false, pk: true }, { nombre: "estado", tipo: "text", nulo: true, pk: false }], fks: [] }]);
    await rm(join(brain, "extractors/repo-pedidos/40-esquema.mjs"));
    await rm(join(brain, "technology/tabla-pedidos.md"));
  });

  it("handler, host, eventos, importa, navegación desde una pantalla y quitar lo que el parser inventó", async () => {
    await writeFile(join(repo, "src/app.dart"), ["import 'pedidos.dart';", "class PedidosPage {", "  void abrir() {", "    context.go('/pedidos/1');", "  }", "}", ""].join("\n"));
    await writeFile(join(repo, "src/pedidos.dart"), ["// api", "Future<void> cobrar() => http.post(Uri.parse('https://api.stripe.com/v1/charges'));", ""].join("\n"));
    await writeFile(join(repo, "src/eventos.dart"), ["const pedidoNuevo = 'pedido.creado';", "", "void avisar() => bus.publish(pedidoNuevo);", ""].join("\n"));
    await extractor("50-mas.mjs", {
      simbolos: [
        { archivo: "src/handler.go", nombre: "PedidosHandler.Crear", tipo: "metodo", linea: 3, fin: 5 },
        { archivo: "src/app.dart", nombre: "PedidosPage", tipo: "clase", linea: 2, fin: 6 },
      ],
      endpoints: [
        { metodo: "POST", ruta: "/api/pedidos", archivo: "src/rutas.go", linea: 3, handler: { archivo: "src/handler.go", simbolo: "PedidosHandler.Crear" } },
        { metodo: "GET", ruta: "/x", archivo: "src/rutas.go", linea: 3, handler: { archivo: "src/handler.go", simbolo: "NoExiste" } },
      ],
      llamadas: [{ archivo: "src/pedidos.dart", linea: 2, metodo: "post", ruta: "/v1/charges", host: "https://api.stripe.com/v1" }],
      pantallas: [{ ruta: "/pedidos", archivo: "src/app.dart", linea: 2, componente: { archivo: "src/app.dart", simbolo: "PedidosPage" } }],
      navegaciones: [{ archivo: "src/app.dart", linea: 4, desde: "/pedidos", ruta: "/pedidos/{id}" }],
      eventos: [
        // La línea publica por la constante que nombra al evento.
        { archivo: "src/eventos.dart", linea: 3, nombre: "pedido.creado", constante: "pedidoNuevo", direccion: "publica" },
        { archivo: "src/repo.go", linea: 4, nombre: "x", direccion: "manda" },
        // La línea 4 de repo.go es un UPDATE: no publica ningún evento.
        { archivo: "src/repo.go", linea: 4, nombre: "pedido.creado", direccion: "publica" },
      ],
      importa: [{ archivo: "src/app.dart", importa: ["src/pedidos.dart"] }],
    });
    const x = extraccionVacia("prueba");
    // Lo que "leyó un parser": un endpoint y un acceso inventados, que el extractor quita.
    x.endpoints.push({ paquete: "", metodo: "GET", ruta: "/debug", request: null, response: null, archivo: "src/rutas.go", linea: 1 });
    x.tablas.push({ paquete: "", archivo: "src/repo.go", linea: 4, modelo: "estado", verbo: "lee_de" });
    await extractor("60-quitar.mjs", { quitar: [{ tipo: "endpoint", ruta: "/debug" }, { tipo: "acceso", tabla: "estado" }, { tipo: "endpoint", ruta: "/nada" }] });
    const inf = await correrExtractores(brain, "repo-pedidos", leerRepo(repo), x, { aprobar: true });
    const mas = inf.find((i) => i.extractor === "50-mas.mjs")!;
    expect(mas.aceptados).toMatchObject({ endpoints: 1, llamadas: 1, eventos: 1, importa: 1, navegaciones: 1 });
    expect(mas.motivos.join("\n")).toMatch(/símbolo del `handler`[\s\S]*`direccion`[\s\S]*eventos: en la línea 4 no aparece el evento \(«pedido.creado»\)/);
    // El endpoint queda donde se atiende: de ahí arrancan el recorrido y la traza.
    expect(x.endpoints.map((e) => `${e.metodo} ${e.ruta} ${e.archivo}#${e.linea}`)).toEqual(["POST /api/pedidos src/handler.go#3"]);
    expect(x.llamadas[0]!.url).toEqual({ base: "literal", host: "api.stripe.com", ruta: "/v1/charges", texto: "https://api.stripe.com/v1/charges" });
    expect(x.eventos).toEqual([{ paquete: "", archivo: "src/eventos.dart", linea: 3, nombre: "pedido.creado", direccion: "publica", extractor: true }]);
    expect(x.navegaciones[0]!.desde).toBe("PedidosPage");
    expect(x.archivos.find((a) => a.ruta === "src/app.dart")!.importa).toEqual(["src/pedidos.dart"]);
    expect(x.tablas.map((t) => t.modelo)).toEqual(["pedidos"]);
    expect(inf.find((i) => i.extractor === "60-quitar.mjs")).toMatchObject({ aceptados: { quitar: 2 }, rechazados: 1 });
    for (const n of ["50-mas.mjs", "60-quitar.mjs"]) await rm(join(brain, "extractors/repo-pedidos", n));
    for (const n of ["src/app.dart", "src/pedidos.dart", "src/eventos.dart"]) await rm(join(repo, n));
  });

  it("un extractor que corrige una llamada conserva los campos del parser y puede declarar los suyos", async () => {
    await extractor("70-campos.mjs", {
      llamadas: [
        { archivo: "src/repo.go", linea: 4, metodo: "POST", ruta: "/pedidos", base: "API" },
        { archivo: "src/repo.go", linea: 3, metodo: "GET", ruta: "/pedidos", base: "API", espera: { items: "Pedido[]", "total?": "number" }, esperaTipo: "Listado", envia: ["no", "vale"] },
      ],
    });
    const x = extraccionVacia("prueba");
    // Lo que "leyó un parser" en la línea 4: con el cuerpo, pero sin la ruta.
    x.llamadas.push({ paquete: "", archivo: "src/repo.go", linea: 4, metodo: "POST", url: { base: "dinamica", host: null, ruta: null, texto: "${u}" }, dato: "Pedido", campos: { envia: { tipo: "Pedido", forma: { estado: "string" } } } });
    await correrExtractores(brain, "repo-pedidos", leerRepo(repo), x, { aprobar: true });
    const por = (l: number) => x.llamadas.find((y) => y.linea === l)!;
    expect(por(4)).toMatchObject({ url: { ruta: "/pedidos" }, campos: { envia: { tipo: "Pedido", forma: { estado: "string" } } } });
    // `envia` que no es un objeto de textos se ignora; `espera` queda con el tipo declarado.
    expect(por(3).campos).toEqual({ espera: { tipo: "Listado", forma: { items: "Pedido[]", "total?": "number" } } });
    await rm(join(brain, "extractors/repo-pedidos/70-campos.mjs"));
  });

  it("un extractor que falla no rompe la indexación: queda anotado", async () => {
    await writeFile(join(brain, "extractors/repo-pedidos/20-roto.mjs"), "process.exit(3);\n");
    const r = await indexar(repo, brain, { permitirRepoNuevo: true, repo: "repo-pedidos", extractores: { aprobar: true } });
    expect(r.extractores.map((e) => `${e.extractor} ${e.error ? "error" : "ok"}`)).toEqual(["10-capas.mjs ok", "20-roto.mjs error"]);
    await rm(join(brain, "extractors/repo-pedidos/20-roto.mjs"));
  });

  it("sin red y sin escribir en el disco (macOS)", async () => {
    if (process.platform !== "darwin") return;
    await writeFile(join(brain, "extractors/repo-pedidos/30-travieso.mjs"), ['import { writeFileSync } from "node:fs";', "let escribio = true;", 'try { writeFileSync(process.argv[2] + "/pisado.txt", "x"); } catch { escribio = false; }', "console.log(JSON.stringify({ endpoints: escribio ? [{ metodo: 'GET', ruta: '/escribio', archivo: 'src/rutas.go', linea: 1 }] : [] }));", ""].join("\n"));
    const r = await indexar(repo, brain, { permitirRepoNuevo: true, repo: "repo-pedidos", extractores: { aprobar: true } });
    expect(r.extractores.find((e) => e.extractor === "30-travieso.mjs")).toMatchObject({ aceptados: { endpoints: 0 } });
    await rm(join(brain, "extractors/repo-pedidos/30-travieso.mjs"));
  });
});

describe("lo que el parser leía mal: layouts, query string, método", () => {
  let dir: string, brain: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "brain-ts-correcciones-"));
    brain = join(dir, "brain");
    const repo = join(dir, "web");
    await mkdir(join(repo, "src"), { recursive: true });
    await writeFile(join(repo, "package.json"), '{ "name": "panel-web", "dependencies": { "axios": "1", "react-router-dom": "5" } }\n');
    await writeFile(join(repo, "tsconfig.json"), '{ "compilerOptions": { "jsx": "react-jsx", "allowJs": true } }\n');
    await writeFile(
      join(repo, "src/api.ts"),
      [
        'import axios from "axios";',
        "const B = process.env.API_URL;",
        "export const listar = (qs: string) => axios.get(`${B}/usuarios${qs ? `?${qs}` : \"\"}`);",
        "export const opciones = (query: string) => axios.get(`${B}/opciones${query}`);",
        "export const borrar = (id: string) => fetch(`${B}/usuarios/${id}`, { method: \"DELETE\" } as any);",
        "export const editar = (id: string) => { const fd = new FormData(); fd.append(\"_method\", \"PUT\"); return axios.post(`${B}/usuarios/${id}`, fd); };",
        "export const mal = (x: string) => axios.get(`${B}/mal/${x}`);",
        "",
      ].join("\n"),
    );
    await writeFile(join(repo, "src/Marco.tsx"), ["export function Marco(p: { titulo: string; children: unknown }) {", "  return <section>{p.children as never}</section>;", "}", ""].join("\n"));
    await writeFile(join(repo, "src/Usuarios.tsx"), ['import { listar } from "./api";', "export function Usuarios() {", '  listar("");', "  return <div />;", "}", ""].join("\n"));
    await writeFile(join(repo, "src/Viejo.tsx"), ["export function Viejo() {", "  return <div />;", "}", ""].join("\n"));
    await writeFile(
      join(repo, "src/App.tsx"),
      [
        'import { Route, Switch } from "react-router-dom";',
        'import { Marco } from "./Marco";',
        'import { Usuarios } from "./Usuarios";',
        'import { Viejo } from "./Viejo";',
        "export function App() {",
        "  return (",
        "    <Switch>",
        '      <Route path="/admin/usuarios"><Marco titulo="Usuarios"><Usuarios /></Marco></Route>',
        '      <Route path="/viejo"><Viejo /></Route>',
        '      <Route path="/{path}/config"><Viejo /></Route>',
        "    </Switch>",
        "  );",
        "}",
        "",
      ].join("\n"),
    );
    await mkdir(join(brain, "extractors/repo-web"), { recursive: true });
    await mkdir(join(brain, "technology"), { recursive: true });
    await mkdir(join(brain, "product"), { recursive: true });
    await writeFile(
      join(brain, "extractors/repo-web/10-correcciones.mjs"),
      `console.log(JSON.stringify(${JSON.stringify({
        // La línea 7 llama a `/bien/{x}`: reemplaza a lo que leyó el parser, con ruta o sin ella.
        llamadas: [{ archivo: "src/api.ts", linea: 7, metodo: "GET", ruta: "/bien/{x}", base: "API_URL" }],
        // `/viejo` en realidad dibuja `Usuarios`.
        pantallas: [{ ruta: "/viejo", archivo: "src/App.tsx", linea: 9, componente: { archivo: "src/Usuarios.tsx", simbolo: "Usuarios" } }],
        quitar: [
          { tipo: "pantalla", ruta: "/{path}/config" },
          { tipo: "llamada", archivo: "src/api.ts", linea: 1 },
        ],
      })}));\n`,
    );
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("la página de adentro es la pantalla y el layout queda como envoltura", async () => {
    const x = await tsParser.extract(leerRepo(join(dir, "web")));
    const p = x.pantallas.find((y) => y.ruta === "/admin/usuarios");
    expect(p?.componente?.simbolo).toBe("Usuarios");
    expect(p?.envuelta.map((e) => e.simbolo)).toEqual(["Marco"]);
  });

  it("el query string no es un segmento; el método sale de las opciones o de `_method`", async () => {
    const x = await tsParser.extract(leerRepo(join(dir, "web")));
    expect(x.llamadas.map((l) => `L${l.linea} ${l.metodo} ${l.url.ruta}`).sort()).toEqual(["L3 GET /usuarios", "L4 GET /opciones", "L5 DELETE /usuarios/{param}", "L6 PUT /usuarios/{param}", "L7 GET /mal/{param}"]);
  });

  it("un extractor corrige la llamada, el componente de una pantalla, y quita lo que el parser inventó", async () => {
    const r = await indexar(join(dir, "web"), brain, { permitirRepoNuevo: true, repo: "repo-web", extractores: { aprobar: true } });
    const inf = r.extractores[0]!;
    expect(inf.aceptados).toMatchObject({ llamadas: 1, pantallas: 1, quitar: 1 });
    // La segunda entrada de `quitar` no coincide con nada leído por un parser: se rechaza, no se borra a ciegas.
    expect(inf.rechazados).toBe(1);
    expect(inf.motivos[0]).toMatch(/no coincide con nada/);
    const ix = r.archivos as unknown as { pantallas: Array<{ ruta: string; componente: { simbolo: string } | null }>; llamadas?: unknown };
    expect(ix.pantallas.map((p) => `${p.ruta} ${p.componente?.simbolo}`).sort()).toEqual(["/admin/usuarios Usuarios", "/viejo Usuarios"]);
    const todas = JSON.stringify(r);
    expect(todas).not.toContain("/mal/");
    expect(todas).toContain("/bien/{x}");
  });
});
