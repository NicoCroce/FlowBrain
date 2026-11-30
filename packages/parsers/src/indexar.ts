import { readFileSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { VERSION_INDICE, avisoSecretos, type HallazgoSecreto, taparConInforme, taparSecretos, escribirAtomico, type Capa, type PaqueteDelRepo, avisar, type Progreso, ES_TEST, aplicarLlamadasDeclaradas, ARCHIVO_LLAMADAS, httpDeclaradasDe, cmp, cmpTuple, commitDe, ConsultaError, FrontmatterSchema, leerLlamadasDeclaradas, parsePagina, stringifyCanonical, endpointId, type Contrato } from "@flowbrain/core";
import { completarAccesosAprendidos } from "./accesos-aprendidos.js";
import { correrExtractores, RUTA_INFORME_EXTRACTORES, type InformeExtractor, type OpcionesExtractores } from "./extractores.js";
import { cambiosSinCommitear, leerRepo, podarPaquetes } from "./repo.js";
import { openapiParser } from "./openapi-parser.js";
import { tsParser } from "./ts-parser.js";
import { phpParser } from "./php-parser.js";
import { baseParser } from "./base/index.js";
import { aplicarPerfilDelRepo, RUTA_INFORME_PERFIL, type InformePerfil } from "./perfil/index.js";
import { esquemaParser } from "./esquema-parser.js";
import { infraParser } from "./infra-parser.js";
import type { CamposLlamada, Extraccion, Forma, InfraCruda, ListadoRepo, LlamadaCruda, Parser, RepoFuente } from "./tipos.js";
import { paqueteDe } from "./tipos.js";
import { libreriasPorAlias } from "./alias.js";
import { casosDeTest, ES_CODIGO_DE_TEST } from "./casos-de-test.js";
import { categoriaDeVariable, efectosDelRepo, esHostExterno, variablesDeEntorno } from "./efectos.js";
import { marcarSiFallaPorTexto } from "./si-falla.js";
import { aplicarEnvolturasDeExtractores, envolturasDelRepo } from "./envuelve.js";
import type { CategoriaEfecto, EfectoCrudo } from "./tipos.js";

/** Parsers en orden de prioridad: los posteriores pisan formas y, si son autoritativos, endpoints. */
export const PARSERS: Parser[] = [tsParser, phpParser, baseParser, openapiParser, esquemaParser, infraParser];

export interface NodoPagina {
  id: string;
  tipo: string;
  nombre: string;
  aliases: string[];
  vive_en: string[];
  puntos_de_entrada: Record<string, string>;
}

export interface AristaExtraida {
  dato: string | null;
  desde: string;
  endpoint: string | null;
  evidencia: string;
  hasta: string;
  /** `extractor`: la llamada, el acceso, el efecto o el evento lo declaró un extractor del proyecto (confianza menor). */
  origen: "parser" | "perfil" | "extractor" | "inferido";
  verbo: "llama_a" | "lee_de" | "escribe_en" | "publica_en" | "consume_de";
  /** Columnas leídas o escritas, en los accesos a tablas donde se conocen. */
  columnas?: string[];
  /** Llamada a un externo (SDK, librería o API de terceros), como está escrita (`transporter.sendMail`). */
  llamada?: string;
  /** El externo es una dependencia de terceros que el catálogo no clasifica: un hueco para el agente. */
  sinClasificar?: true;
}

/**
 * Un sistema externo que el código usa (SDK, librería que ejecuta algo, API de terceros), con el nodo al que va:
 * una página `ext-` que coincide por paquete, servicio o host, o uno generado (`pagina: false`) que `compile` crea.
 */
export interface ExternoIndex {
  id: string;
  nombre: string;
  categoria: CategoriaEfecto;
  /** Dependencia del manifiesto o cliente HTTP. */
  dependencia: string;
  host?: string;
  /** Variables de entorno que lo configuran (nombres). */
  env?: string[];
  /** `false`: dependencia de terceros sin clasificar (hueco). */
  clasificado: boolean;
  /** Hay una página escrita a mano para él. */
  pagina: boolean;
  /** Servicios que lo usan. */
  desde: string[];
  /** Cada llamada: evidencia y lo que se llama. */
  usos: Array<{ evidencia: string; llamada: string }>;
}

export interface EsquemaTabla {
  tabla: string;
  evidencia: string;
  columnas: Array<{ nombre: string; tipo: string; nulo: boolean; pk: boolean }>;
  fks: Array<{ columnas: string[]; hasta: string; columnasRef: string[]; evidencia: string }>;
}

export interface InfraDeNodo {
  de: string;
  clase: string;
  nombre: string;
  detalle: string[];
  evidencia: string;
  /** Nodos de los que depende, cuando los nombres de compose coinciden con páginas del brain. */
  dependeDe?: string[];
  /** Endpoints del dueño a los que llega (ruta de Ingress, evento http, `route_key`), por id; hasta `MAX_ENDPOINTS_INFRA`. */
  endpoints?: string[];
  /** Cuántos endpoints alcanza en total, si son más de los listados. */
  endpointsTotal?: number;
  /** Función del código que la atiende (handler serverless): símbolo y evidencia. */
  atiende?: { simbolo: string; evidencia: string };
}

const MAX_ENDPOINTS_INFRA = 40;

export interface Pendiente {
  candidatos: Array<{ endpoint: string | null; hasta: string }>;
  /** Solo en llamadas HTTP: método, ruta analizada y de dónde sale la base (el host, o la variable `${…}` de la URL). */
  llamada?: { metodo: string; ruta: string | null; base: string };
  desde: string;
  evidencia: string;
  motivo: string;
  /** Lo que falta en el brain para resolverla: host (`host sin nodo`), tabla física (`modelo sin tabla`) o cola (`cola sin nodo`). */
  objetivo: string | null;
  verbo: "llama_a" | "lee_de" | "escribe_en" | "publica_en" | "consume_de";
  /** URL reconstruida, modelo de datos o nombre del evento. */
  referencia: string;
  /** Sale de algo que declaró un extractor del proyecto: lo que el borrador proponga a partir de ella no es curado. */
  extractor?: true;
}

export interface ResultadoIndex {
  /** Qué hizo cada extractor del proyecto en esta corrida. */
  extractores: InformeExtractor[];
  /** El perfil del proyecto y los frameworks reconocidos: reglas, coincidencias, cobertura y vigencia (dec. 285-287). */
  perfil: InformePerfil;
  /** Cómo se listó el repo y lo que no se leyó (sin git, archivos grandes o minificados, carpetas salteadas), si hay algo que avisar. */
  listado?: ListadoRepo;
  /**
   * Lo que esta corrida no pudo hacer y hay que mostrar: un parser que falló (sus archivos no se leyeron, el resto sí),
   * entradas de `calls.yaml` rechazadas (con el prefijo `calls.yaml: `). Solo si hay algo.
   */
  avisos?: string[];
  repo: string;
  /** El repo no tiene página en el brain (solo con `permitirRepoNuevo`). */
  repoNuevo: boolean;
  servicios: Array<{ nuevo: boolean; paquete: string; svc: string }>;
  /** Una arista por (desde, verbo, hasta, endpoint): lo que proponen los borradores. */
  aristas: AristaExtraida[];
  /** Todas las aristas resueltas, una por evidencia: la vista por método y por funcionalidad necesita cada acceso. */
  accesos: AristaExtraida[];
  pendientes: Pendiente[];
  /**
   * Lo que cada llamada HTTP manda y espera, campo por campo, por su evidencia (`repo:ruta#Ln`), esté unida o no a un
   * endpoint: `deriva` lo compara con el tipo que declara el back. Siempre presente (vacío si el parser no lo sabe).
   */
  campos: Record<string, CamposLlamada>;
  /** Sistemas externos usados (SDKs, librerías, APIs de terceros), con su nodo y cada llamada. */
  externos?: ExternoIndex[];
  /** Tablas del esquema (DDL, migraciones, modelos de ORM, extractores) que todavía no tienen página: el borrador las propone. */
  tablasSinPagina?: Array<{ tabla: string; evidencia: string }>;
  contratos: Contrato[];
  archivos: {
    archivos: Extraccion["archivos"];
    pantallas?: Extraccion["pantallas"];
    navegaciones?: Extraccion["navegaciones"];
    /** Esquema de las tablas que tienen página: columnas y claves foráneas hacia otras tablas con página. */
    esquema?: EsquemaTabla[];
    /** Infraestructura, atribuida al servicio del paquete donde está el archivo (o al repo). */
    infra?: InfraDeNodo[];
    /** Nombre con el que se publica cada paquete del repo (su manifiesto): con él lo importan otros repos. */
    paquetes?: PaqueteDelRepo[];
    repo: string; commit?: string; /** Ruta del clon relativa al brain, para comparar su HEAD actual con `commit`. */ raiz: string;
    /** Archivos con cambios sin commitear al indexar: el índice no es exactamente el de `commit`. Solo si hay commit y alguno. */
    sucio?: number;
    /** Versión del índice (`VERSION_INDICE`): uno anterior no ve todo lo que ve este, y se pide reindexar. */
    version: number;
    /** Capas que declara el perfil del proyecto, por archivo y por `archivo#Símbolo`. */
    capas?: { archivos: Record<string, Capa>; simbolos: Record<string, Capa> } };
}

export const normalizar = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
export const slug = (s: string) => normalizar(s).replace(/^@[^/]+\//, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const sinPrefijo = (id: string) => id.slice(id.indexOf("-") + 1);
const clavesDe = (n: NodoPagina) => new Set([n.id, sinPrefijo(n.id), n.nombre, ...n.aliases].map(normalizar));

/** Nodos de página leídos de forma tolerante (las páginas inválidas se ignoran; `compile` las reporta). */
export async function leerNodosPaginas(raizBrain: string): Promise<NodoPagina[]> {
  const out: NodoPagina[] = [];
  for (const dir of ["product", "technology"]) {
    let nombres: string[] = [];
    try {
      nombres = (await readdir(join(raizBrain, dir))).filter((n) => n.endsWith(".md")).sort(cmp);
    } catch {
      continue;
    }
    for (const n of nombres) {
      try {
        const p = parsePagina(`${dir}/${n}`, await readFile(join(raizBrain, dir, n), "utf8"));
        const r = FrontmatterSchema.safeParse(p.data);
        if (!r.success) continue;
        const fm = r.data;
        out.push({
          id: fm.id,
          tipo: fm.tipo,
          nombre: fm.nombre,
          aliases: fm.aliases ?? [],
          vive_en: fm.vive_en ?? [],
          puntos_de_entrada: fm.puntos_de_entrada ?? {},
        });
      } catch {
        /* página ilegible: la reporta compile */
      }
    }
  }
  return out.sort((a, b) => cmp(a.id, b.id));
}

async function leerContratos(raizBrain: string): Promise<Contrato[]> {
  const dir = join(raizBrain, "_build/contracts");
  let nombres: string[] = [];
  try {
    nombres = (await readdir(dir)).filter((n) => n.endsWith(".json")).sort(cmp);
  } catch {
    return [];
  }
  return Promise.all(nombres.map(async (n) => JSON.parse(await readFile(join(dir, n), "utf8")) as Contrato));
}

/** Archivos de test y mocks: sus rutas y llamadas no describen el sistema real. */
export const esArchivoDeTest = (ruta: string) =>
  /(^|\/)(__tests__|__mocks__|tests?|e2e|cypress|fixtures)\//.test(ruta) || /\.(test|spec|e2e-spec|cy)\.[cm]?[jt]sx?$/.test(ruta) || /Test\.php$/.test(ruta);

/**
 * Lee los casos de cada archivo de test del repo, en cualquier lenguaje (por el texto, sin su parser). Un test de un
 * lenguaje que ningún parser lee entra igual al índice, sin símbolos: lo que importa de él son sus casos.
 */
const PARECE_TEST = /[a-z0-9](Test|Tests|Spec)\.(php|java|kt|cs|scala|swift|groovy)$|(^|\/)test_[^/]+\.py$/;

export function agregarCasosDeTest(repo: RepoFuente, x: Extraccion): void {
  const porRuta = new Map(x.archivos.map((a) => [a.ruta, a]));
  let nuevos = false;
  for (const ruta of repo.archivos) {
    // Por ubicación o nombre (`x.test.ts`, `tests/`) es un test seguro; por sufijo (`XTest.php`, `test_x.py`) solo si
    // adentro hay casos: una entidad que se llama `WellnessTest` no es un test.
    const seguro = ES_TEST.test(ruta);
    if ((!seguro && !PARECE_TEST.test(ruta)) || !ES_CODIGO_DE_TEST.test(ruta) || /(^|\/)(__mocks__|fixtures)\//.test(ruta)) continue;
    let texto: string;
    try {
      texto = readFileSync(join(repo.raiz, ruta), "utf8");
    } catch {
      continue;
    }
    if (texto.length > 1_000_000) continue;
    const casos = casosDeTest(texto);
    if (!casos.length && !seguro) continue;
    const a = porRuta.get(ruta);
    if (a) a.casos = casos;
    else if (casos.length) {
      x.archivos.push({ ruta, lenguaje: ruta.slice(ruta.lastIndexOf(".") + 1).toLowerCase(), simbolos: [], casos });
      nuevos = true;
    }
  }
  if (nuevos) x.archivos.sort((a, b) => cmp(a.ruta, b.ruta));
}

/** Agrega `xs` al final de `a` sin spread (que con arrays enormes desborda la pila). */
function sumar<T>(a: T[], xs: readonly T[]): void {
  for (const x of xs) a.push(x);
}

/**
 * Une extracciones: archivos por ruta (gana el primero), endpoints autoritativos por paquete, formas pisadas en orden.
 * Descarta endpoints, llamadas y accesos a tablas de archivos de test, y deja un solo endpoint por (paquete, método,
 * ruta): el de menor (archivo, línea).
 */
export function fusionar(xs: Extraccion[]): Extraccion {
  const autoritativos = new Set(xs.flatMap((x) => x.autoritativo));
  const archivos = new Map<string, Extraccion["archivos"][number]>();
  const formas: Record<string, Record<string, Forma>> = {};
  const out: Extraccion = { parser: xs.map((x) => x.parser).join("+"), archivos: [], endpoints: [], llamadas: [], tablas: [], modelos: [], pantallas: [], navegaciones: [], formas, autoritativo: [...autoritativos].sort(cmp) };
  // Un endpoint declarado por una spec autoritativa pisa al inferido del código con el mismo (paquete, método, ruta);
  // los que solo existen en el código se conservan.
  const clave = (e: { paquete: string; metodo: string; ruta: string }) => `${e.paquete}\u0000${e.metodo}\u0000${e.ruta}`;
  const declarados = new Set(xs.flatMap((x) => x.endpoints.filter((e) => x.autoritativo.includes(e.paquete)).map(clave)));
  for (const x of xs) {
    for (const a of x.archivos) if (!archivos.has(a.ruta)) archivos.set(a.ruta, a);
    for (const e of x.endpoints) {
      if (esArchivoDeTest(e.archivo)) continue;
      if (x.autoritativo.includes(e.paquete) || !declarados.has(clave(e))) out.endpoints.push(e);
    }
    // Con un bucle y no `push(...xs)`: un spread de cientos de miles de elementos desborda la pila.
    sumar(out.llamadas, x.llamadas.filter((l) => !esArchivoDeTest(l.archivo)));
    sumar(out.tablas, x.tablas.filter((t) => !esArchivoDeTest(t.archivo)));
    sumar(out.modelos, x.modelos);
    sumar((out.esquema ??= []), x.esquema ?? []);
    sumar((out.infra ??= []), (x.infra ?? []).filter((i) => !esArchivoDeTest(i.archivo)));
    sumar((out.eventos ??= []), (x.eventos ?? []).filter((e) => !esArchivoDeTest(e.archivo)));
    sumar(out.pantallas, (x.pantallas ?? []).filter((p) => !esArchivoDeTest(p.archivo)));
    sumar(out.navegaciones, (x.navegaciones ?? []).filter((n) => !esArchivoDeTest(n.archivo)));
    if (x.base) sumar((out.base ??= []), x.base);
    for (const [p, fs] of Object.entries(x.formas)) Object.assign((formas[p] ??= {}), fs);
  }
  out.archivos = [...archivos.values()].sort((a, b) => cmp(a.ruta, b.ruta));
  const unicos = new Map<string, Extraccion["endpoints"][number]>();
  for (const e of [...out.endpoints].sort((a, b) => cmpTuple([a.archivo, String(a.linea).padStart(9, "0")], [b.archivo, String(b.linea).padStart(9, "0")]))) {
    if (!unicos.has(clave(e))) unicos.set(clave(e), e);
  }
  out.endpoints = out.endpoints.filter((e) => unicos.get(clave(e)) === e);
  return out;
}

const esParam = (s: string) => s.startsWith("{") && s.endsWith("}");

/** Coincidencia de rutas con `{param}` como comodín en cualquiera de los dos lados. */
function rutasCoinciden(a: string, b: string): boolean {
  const x = a.split("/");
  const y = b.split("/");
  return x.length === y.length && x.every((s, i) => s === y[i] || esParam(s) || esParam(y[i]!));
}

/** Segmentos literales iguales en ambos lados: mide qué tan específica es una coincidencia. */
const literalesIguales = (a: string, b: string) => {
  const y = b.split("/");
  return a.split("/").filter((s, i) => s !== "" && !esParam(s) && s === y[i]).length;
};

/**
 * Endpoints que alcanza una ruta completa cuando el servicio ya se sabe (host literal resuelto): coincidencia exacta con
 * `{param}` como comodín, las más específicas, con al menos un segmento literal igual (un parámetro solo no alcanza).
 */
export function endpointsDeRuta<E extends { ruta: string; metodo: string }>(eps: E[], metodo: string, ruta: string): E[] {
  const hits = eps.filter((e) => e.metodo === metodo && rutasCoinciden(e.ruta, ruta));
  const max = Math.max(0, ...hits.map((e) => literalesIguales(e.ruta, ruta)));
  return max === 0 ? [] : hits.filter((e) => literalesIguales(e.ruta, ruta) === max);
}

/**
 * Endpoints que puede alcanzar una llamada con base dinámica o relativa. Primero coincidencia exacta; si no hay,
 * por sufijo (la base suele incluir un prefijo fijo como `/api` o `/v1`: el endpoint es `<prefijo literal> + ruta`).
 * Entre varias, se queda con las más específicas (más segmentos literales iguales); exige al menos uno.
 */
export function endpointsAlcanzables<E extends { ruta: string; metodo: string }>(eps: E[], metodo: string, ruta: string): E[] {
  if (!ruta.split("/").some((s) => s !== "" && !esParam(s))) return [];
  // Un archivo estático del sitio (`/version.json`) no lo atiende un parámetro de ruta (`/api/{token}`): solo un endpoint que lo nombre.
  const ultimo = ruta.split("/").filter(Boolean).pop() ?? "";
  const estatico = /\.(?:m?js|css|map|png|jpe?g|gif|svg|ico|webp|avif|woff2?|ttf|eot|json|html?|txt|xml|webmanifest)$/i.test(ultimo);
  const delMetodo = eps.filter((e) => e.metodo === metodo && (!estatico || e.ruta.split("/").filter(Boolean).pop() === ultimo));
  const segs = ruta.split("/").filter(Boolean);
  /** Cola del endpoint con la misma cantidad de segmentos que la llamada. */
  const cola = (e: E) => "/" + e.ruta.split("/").filter(Boolean).slice(-segs.length).join("/");
  const puntaje = (e: E) => literalesIguales(cola(e), "/" + segs.join("/"));
  let hits = delMetodo.filter((e) => rutasCoinciden(e.ruta, ruta));
  if (!hits.some((e) => puntaje(e) > 0)) {
    hits = delMetodo.filter((e) => {
      const todos = e.ruta.split("/").filter(Boolean);
      const prefijo = todos.slice(0, todos.length - segs.length);
      return prefijo.length > 0 && prefijo.every((x) => !esParam(x)) && rutasCoinciden(cola(e), "/" + segs.join("/"));
    });
  }
  // Al menos un segmento literal debe coincidir: un parámetro solo no alcanza para afirmar la arista.
  const max = Math.max(0, ...hits.map(puntaje));
  return max === 0 ? [] : hits.filter((e) => puntaje(e) === max);
}

/**
 * `flowbrain index <repo>`: corre los parsers, resuelve contra las páginas del brain y devuelve contratos,
 * árbol de archivos y aristas extraídas (más las pendientes, para el indexador del paso 7). Puro salvo lecturas.
 */
export async function indexar(
  rutaRepo: string,
  raizBrain: string,
  /** `extractores`: si se aprueban los nuevos o cambiados, o si es un indexado automático (ver `OpcionesExtractores`). */
  opciones: { repo?: string; permitirRepoNuevo?: boolean; progreso?: Progreso; extractores?: OpcionesExtractores } = {},
): Promise<ResultadoIndex> {
  const repo = leerRepo(rutaRepo);
  const commit = await commitDe(repo.raiz);
  const sucio = commit ? cambiosSinCommitear(repo.raiz) : 0;
  const ubicacion = relative(resolve(raizBrain), repo.raiz) || ".";
  const nodos = await leerNodosPaginas(raizBrain);
  const porId = new Map(nodos.map((n) => [n.id, n]));

  const repoId =
    opciones.repo ??
    (() => {
      const q = normalizar(basename(repo.raiz));
      const hits = nodos.filter((n) => n.tipo === "repo" && clavesDe(n).has(q));
      if (hits.length === 0 && opciones.permitirRepoNuevo) return `repo-${slug(basename(repo.raiz))}`;
      if (hits.length !== 1) throw new ConsultaError("parametro_invalido", `could not identify repo "${basename(repo.raiz)}" in the brain; use --repo <repo-id>`);
      return hits[0]!.id;
    })();
  const repoNuevo = !porId.has(repoId) && opciones.permitirRepoNuevo === true;
  if (!repoNuevo && porId.get(repoId)?.tipo !== "repo") throw new ConsultaError("nodo_inexistente", `no such repo in the brain: ${repoId}`);

  const { progreso } = opciones;
  // Los parsers corren uno tras otro (son sincrónicos salvo cargar tree-sitter); cada uno avisa su fracción.
  const extraccion = async (p: Parser) => {
    const aviso = (fraccion: number) => avisar(progreso, { etapa: "parsear", repo: repoId, parser: p.nombre, archivos: repo.archivos.length, fraccion });
    aviso(0);
    const r = await p.extract(repo, progreso && aviso);
    aviso(1);
    return r;
  };
  const extracciones: Extraccion[] = [];
  const avisos: string[] = [];
  // Un parser que tira (un archivo que lo rompe, tree-sitter que no carga) no tira el índice: sus archivos quedan sin
  // leer y se avisa; lo de los demás parsers se indexa igual.
  for (const p of PARSERS.filter((p) => p.detect(repo))) {
    try {
      extracciones.push(await extraccion(p));
    } catch (e) {
      avisos.push(`parser ${p.nombre} failed: ${((e as Error)?.message ?? String(e)).split("\n")[0]}; its files were not read`);
    }
  }
  const x = fusionar(extracciones);
  // Efectos externos (SDKs, librerías, APIs de terceros), en cualquier lenguaje: antes de los extractores, que los corrigen.
  x.efectos = efectosDelRepo(repo, { esTest: esArchivoDeTest, propios: paquetesPublicados(repo).flatMap((p) => (p.nombre ? [p.nombre] : [])) });
  // Extractores escritos para este repo (`extractors/<repo>/`): completan lo que los parsers no entienden (camino viejo).
  avisar(progreso, { etapa: "extractores", repo: repoId });
  const extractores = await correrExtractores(raizBrain, repoId, repo, x, opciones.extractores);
  // Frameworks reconocidos y perfil del proyecto (`profiles/<repo>.yaml`): reglas declarativas sobre la base sintáctica.
  // Van después de los extractores: así ven todos los símbolos (los que declara un extractor también) y confirman o
  // contradicen lo que estos dicen, en vez de que un extractor viejo pise una regla.
  const perfil = await aplicarPerfilDelRepo(raizBrain, repoId, repo, x);
  // Camino de error (`si_falla`) en los lenguajes sin parser con árbol, sobre lo que trajeron los extractores.
  marcarSiFallaPorTexto(repo, x);
  // Envoltura de cada endpoint (middleware, guardas, validación…), en cualquier lenguaje, y lo que corrigen los extractores.
  envolturasDelRepo(repo, x);
  perfil.envolturas();
  aplicarEnvolturasDeExtractores(repo, x);
  // Las llamadas iguales a accesos ya reconocidos que el parser o el extractor no vieron (dec. 245).
  completarAccesosAprendidos(repo, x, x.accesosQuitados, esArchivoDeTest);
  agregarCasosDeTest(repo, x);
  avisar(progreso, { etapa: "llamadas", repo: repoId });
  const ev = (archivo: string, linea: number) => `${repoId}:${archivo}#L${linea}`;
  // Lo que alguien resolvió leyendo el código y dejó en `calls.yaml`: llamadas HTTP que el parser no vio o no pudo
  // rutear (acá, antes de unirlas a endpoints) y llamadas entre métodos (más abajo). Sobrevive a reindexar.
  const declaradas = await readFile(join(raizBrain, ARCHIVO_LLAMADAS), "utf8").then(leerLlamadasDeclaradas, () => null);
  const corregidas = new Set<string>();
  // Lo que `calls.yaml` declara y no se pudo usar (mal formado, un símbolo que no existe, una línea fuera de él) se avisa.
  if (declaradas) for (const r of declaradas.rechazadas) avisos.push(r.startsWith(`${ARCHIVO_LLAMADAS}: `) ? r : `${ARCHIVO_LLAMADAS}: ${r}`);
  const httpDeclaradas = declaradas ? httpDeclaradasDe(x.archivos, repoId, declaradas.http) : { validas: [], rechazadas: [] };
  for (const r of httpDeclaradas.rechazadas) avisos.push(`${ARCHIVO_LLAMADAS}: ${r}`);
  for (const h of httpDeclaradas.validas) {
    // Reemplaza a las que haya en esa línea, con o sin ruta: quien la declaró la leyó mejor. Dos declaradas en la misma
    // línea (una URL con dos ramas) conviven.
    if (!corregidas.has(`${h.archivo}#${h.linea}`)) {
      corregidas.add(`${h.archivo}#${h.linea}`);
      x.llamadas = x.llamadas.filter((l) => !(l.archivo === h.archivo && l.linea === h.linea));
    }
    if (x.llamadas.some((l) => l.archivo === h.archivo && l.linea === h.linea && l.metodo === h.metodo && l.url.ruta === h.ruta)) continue;
    x.llamadas.push({ paquete: paqueteDe(repo, h.archivo), archivo: h.archivo, linea: h.linea, metodo: h.metodo, url: { base: h.base ? "dinamica" : "relativa", host: null, ruta: h.ruta, texto: h.base ? `\${${h.base}}${h.ruta}` : h.ruta }, dato: null });
  }

  // ---------- Paquetes → servicios ----------
  const svcsDelRepo = nodos.filter((n) => n.tipo === "svc" && n.vive_en.includes(repoId));
  const servicios: ResultadoIndex["servicios"] = [];
  const svcsDe = new Map<string, string[]>();
  // Los paquetes de otros ecosistemas (y la raíz) cuentan si el índice les encontró algo.
  const conDatos = new Set([...x.endpoints, ...x.llamadas, ...x.pantallas, ...x.tablas, ...(x.eventos ?? [])].map((d) => d.paquete));
  const paquetesConServicio = podarPaquetes(repo, conDatos).paquetes;
  const bajo = (r: string, paquete: string) => r === paquete || r.startsWith(paquete + "/");
  const svcsDelPaquete = (paquete: string) =>
    svcsDelRepo
      .filter((s) => {
        const rutas = Object.values(s.puntos_de_entrada);
        // La raíz no se queda con un servicio cuyas entradas caen todas bajo otro paquete del repo: ese es su paquete.
        if (paquete === "") return !rutas.length || !rutas.every((r) => paquetesConServicio.some((p) => p !== "" && bajo(r, p)));
        return rutas.some((r) => bajo(r, paquete));
      })
      .map((s) => s.id)
      .sort(cmp);
  // Dos paquetes sin servicio con el mismo nombre de carpeta (`apps/web`, `packages/web`) no comparten id: van con la
  // ruta entera (`svc-apps-web`). Solo cuando el nombre se repite; si no, el id corto de siempre.
  const basenames = new Map<string, number>();
  for (const p of paquetesConServicio) if (p !== "" && !svcsDelPaquete(p).length) basenames.set(basename(p), (basenames.get(basename(p)) ?? 0) + 1);
  for (const paquete of paquetesConServicio) {
    const ids = svcsDelPaquete(paquete);
    // Una raíz sin datos propios cuyos servicios son todos de otros paquetes no inventa un servicio nuevo.
    if (ids.length === 0 && paquete === "" && svcsDelRepo.length && paquetesConServicio.length > 1 && !conDatos.has("")) continue;
    if (ids.length === 0) {
      const id = `svc-${slug(paquete === "" ? basename(repo.raiz) : (basenames.get(basename(paquete)) ?? 0) > 1 ? paquete : basename(paquete))}`;
      servicios.push({ nuevo: true, paquete, svc: id });
      svcsDe.set(paquete, [id]);
    } else {
      for (const id of ids) servicios.push({ nuevo: false, paquete, svc: id });
      svcsDe.set(paquete, ids);
    }
  }
  const esNuevo = new Set(servicios.filter((s) => s.nuevo).map((s) => s.svc));

  // ---------- Contratos ----------
  const contratos: Contrato[] = [];
  const eventosPorSvc = new Map<string, Contrato["eventos"]>();
  const llamadasPorSvc = new Map<string, LlamadaCruda[]>();
  for (const l of x.llamadas) for (const s of svcsDe.get(l.paquete) ?? []) llamadasPorSvc.set(s, [...(llamadasPorSvc.get(s) ?? []), l]);
  for (const { paquete, svc } of servicios) {
    if (esNuevo.has(svc)) continue;
    const eps = x.endpoints.filter((e) => e.paquete === paquete);
    // Un evento por (nombre, dirección): la primera evidencia. La cola es la página `queue` con ese nombre o alias, si hay una sola.
    const eventos = new Map<string, Contrato["eventos"][number]>();
    for (const e of (x.eventos ?? []).filter((e) => e.paquete === paquete)) {
      const k = `${e.nombre}\u0000${e.direccion}`;
      if (eventos.has(k)) continue;
      const colas = nodos.filter((n) => n.tipo === "queue" && clavesDe(n).has(normalizar(e.nombre)));
      eventos.set(k, { cola: colas.length === 1 ? colas[0]!.id : null, direccion: e.direccion, evidencia: ev(e.archivo, e.linea), nombre: e.nombre, payload: null });
    }
    if (eps.length === 0 && eventos.size === 0) continue;
    // Dos paquetes del mismo servicio suman sus eventos (el primero gana en un mismo nombre y dirección).
    for (const e of eventosPorSvc.get(svc) ?? []) eventos.set(`${e.nombre}\u0000${e.direccion}`, e);
    eventosPorSvc.set(svc, [...eventos.values()].sort((a, b) => cmpTuple([a.nombre, a.direccion], [b.nombre, b.direccion])));
    // Lo que declaró un extractor no lo leyó ningún parser: si todos los endpoints vienen de extractores, la fuente es esa.
    const leidos = eps.filter((e) => e.origen !== "extractor" && e.origen !== "perfil");
    const deCodigo = leidos.filter((e) => e.origen !== "infra-parser");
    const fuente = x.autoritativo.includes(paquete)
      ? "openapi-parser"
      : eps.length && !leidos.length
        ? eps.some((e) => e.origen === "perfil") ? "perfil" : "extractor"
        : leidos.length && !deCodigo.length
          ? "infra-parser"
          : deCodigo.some((e) => e.archivo.endsWith(".php"))
            ? "php-parser"
            : deCodigo.every((e) => /\.(py|go|java|kt|kts|cs|rb|rake)$/.test(e.archivo))
              ? "base-sintactica"
              : "ts-parser";
    const endpointsDelPaquete = eps
        .map((e) => ({ evidencia: ev(e.archivo, e.linea), metodo: e.metodo as Contrato["endpoints"][number]["metodo"], request: e.request, response: e.response, ruta: e.ruta, ...(e.origen === "extractor" || e.origen === "perfil" ? { origen: e.origen } : {}), ...(e.query ? { query: e.query } : {}), ...(e.horario ? { horario: e.horario } : {}), ...(e.proto ? { proto: ev(e.proto.archivo, e.proto.linea) } : {}), ...(e.envuelve?.length ? { envuelve: e.envuelve.map((w) => ({ nombre: w.nombre, rol: w.rol, alcance: w.alcance, evidencia: ev(w.archivo, w.linea), ...(w.simbolo ? { simbolo: `${repoId}:${w.simbolo}` } : {}), ...(w.origen ? { origen: w.origen } : {}) })) } : {}) }))
        .sort((a, b) => cmpTuple([a.ruta, a.metodo], [b.ruta, b.metodo]));
    // Un servicio con dos paquetes (sus entradas en dos carpetas) tiene un solo contrato: los endpoints se suman, sin
    // repetir método y ruta (gana el del primer paquete).
    const previo = contratos.find((c) => c.svc === svc);
    if (previo) {
      const ya = new Set(previo.endpoints.map((e) => `${e.metodo} ${e.ruta}`));
      previo.endpoints = [...previo.endpoints, ...endpointsDelPaquete.filter((e) => !ya.has(`${e.metodo} ${e.ruta}`))].sort((a, b) => cmpTuple([a.ruta, a.metodo], [b.ruta, b.metodo]));
      previo.eventos = eventosPorSvc.get(svc)!;
      continue;
    }
    contratos.push({ endpoints: endpointsDelPaquete, eventos: eventosPorSvc.get(svc)!, fuente, svc, tipos: {} });
  }
  const conocidos = new Map<string, Contrato>((await leerContratos(raizBrain)).map((c) => [c.svc, c]));
  for (const c of contratos) conocidos.set(c.svc, c);
  const endpointsConocidos = [...conocidos.values()].flatMap((c) => c.endpoints.map((e) => ({ svc: c.svc, metodo: e.metodo, ruta: e.ruta })));

  // ---------- Llamadas ----------
  const aristas: AristaExtraida[] = [];
  const accesosExternos: AristaExtraida[] = [];
  const pendientes: Pendiente[] = [];
  const destinosPorClave = (clave: string, tipos: string[]) => nodos.filter((n) => tipos.includes(n.tipo) && clavesDe(n).has(clave));
  // Hosts que el repo declara para un servicio: el `host` de una regla de Ingress que deriva a él.
  const hostsDeInfra = new Map<string, Set<string>>();
  for (const i of x.infra ?? []) {
    const h = i.destino ? i.detalle.find((d) => d.startsWith("host "))?.slice(5).trim().toLowerCase() : undefined;
    if (h && i.destino) (hostsDeInfra.get(h) ?? hostsDeInfra.set(h, new Set()).get(h)!).add(normalizar(i.destino));
  }
  // Un host literal va al servicio que lo identifica entero: su id, nombre o alias (un host de compose como `api`, un
  // dominio declarado como alias), el nombre de un Service de Kubernetes (`api.ns.svc.cluster.local`) o un host de
  // Ingress del repo. Una página de externo (`ext-`, que describe a un tercero) además por una etiqueta del host que no
  // sea la de primer nivel (`api.stripe.com` → `ext-stripe`), como antes.
  const destinosDeHost = (host: string): string[] => {
    const h = normalizar(host);
    const claves = new Set([h, ...(hostsDeInfra.get(h) ?? [])]);
    const k8s = /^([a-z0-9-]+)(?:\.[a-z0-9-]+)?\.svc(?:\.cluster\.local)?$/.exec(h);
    if (k8s) claves.add(k8s[1]!);
    const svcs = [...claves].flatMap((k) => destinosPorClave(k, ["svc", "ext"]).map((n) => n.id));
    const exts = h.split(".").slice(0, -1).flatMap((e) => destinosPorClave(e, ["ext"]).map((n) => n.id));
    return [...new Set([...svcs, ...exts])].sort(cmp);
  };
  // Servicios que coinciden solo con una etiqueta del host: candidatos de un pendiente, nunca una arista.
  const candidatosPorEtiqueta = (host: string): string[] =>
    [...new Set(normalizar(host).split(".").flatMap((e) => destinosPorClave(e, ["svc"]).map((n) => n.id)))].sort(cmp);
  // Prefijo que aporta cada base dinámica (`${env.apiBaseUrl}` → `/api`), aprendido de las llamadas que
  // resuelven sin ambigüedad. Si es único, desempata las que coinciden con varios endpoints.
  const baseDe = (l: LlamadaCruda) => (l.url.base === "dinamica" ? (/^\$\{[^}]*\}/.exec(l.url.texto)?.[0] ?? "") : "");
  const prefijo = (ruta: string, deLlamada: string) => {
    const s = ruta.split("/").filter(Boolean);
    return "/" + s.slice(0, s.length - deLlamada.split("/").filter(Boolean).length).join("/");
  };
  const prefijosPorBase = new Map<string, Set<string>>();
  for (const l of x.llamadas) {
    if (l.url.base === "literal" || !l.url.ruta) continue;
    const c = endpointsAlcanzables(endpointsConocidos, l.metodo, l.url.ruta);
    if (c.length === 1) prefijosPorBase.set(baseDe(l), (prefijosPorBase.get(baseDe(l)) ?? new Set()).add(prefijo(c[0]!.ruta, l.url.ruta)));
  }

  /** La variable de entorno de la que sale la base dinámica (`${process.env.STRIPE_API_URL}` → `STRIPE_API_URL`). */
  const variableDeBase = (l: LlamadaCruda): string | undefined =>
    variablesDeEntorno(l.url.texto)[0] ?? /^\$\{(?:env:|(?:[\w$]+\.)*)([A-Z_][A-Z0-9_]*)!?\}/.exec(l.url.texto)?.[1];
  // ¿La variable nombra al servicio? `PAYMENTS_URL` nombra a `svc-payments`; `STRIPE_API_URL` no nombra a `svc-api`
  // (las palabras genéricas de una URL no cuentan).
  const GENERICAS = new Set(["api", "url", "uri", "host", "base", "endpoint", "server", "service", "svc", "app", "http", "https", "v1", "v2", "v3"]);
  const nombraServicio = (variable: string, svc: string): boolean => {
    const v = variable.toLowerCase().replace(/[^a-z0-9]/g, "");
    const n = porId.get(svc);
    const claves = n ? [...clavesDe(n)] : [sinPrefijo(svc)];
    return claves.some((k) => {
      const util = k.split(/[^a-z0-9]+/).filter((w) => w && !GENERICAS.has(w)).join("");
      return util.length >= 3 && v.includes(util);
    });
  };
  // Una llamada HTTP a un host de internet que no es de ningún nodo, o a una URL que sale entera de la variable de un
  // proveedor (`EMAIL_HOST`), es un efecto externo: va a un nodo externo (de página o generado), no queda pendiente.
  const efectoHttp = (l: LlamadaCruda): EfectoCrudo | null => {
    const llamada = `${l.metodo} ${l.url.texto}`.slice(0, 120);
    if (l.url.base === "literal" && l.url.host && esHostExterno(l.url.host)) return { paquete: l.paquete, archivo: l.archivo, linea: l.linea, categoria: "http_externo", servicio: l.url.host, dependencia: "http", llamada, host: l.url.host, clasificado: true, ...(l.extractor ? { extractor: true as const } : {}) };
    if (l.url.base !== "dinamica") return null;
    const v = variableDeBase(l);
    const categoria = v ? categoriaDeVariable(v) : null;
    return v && categoria ? { paquete: l.paquete, archivo: l.archivo, linea: l.linea, categoria, servicio: v, dependencia: "http", llamada, env: [v], clasificado: true, ...(l.extractor ? { extractor: true as const } : {}) } : null;
  };
  const efectosHttp = new Set<LlamadaCruda>();
  for (const l of x.llamadas) {
    for (const desde of svcsDe.get(l.paquete) ?? []) {
      const evidencia = ev(l.archivo, l.linea);
      const externo = () => {
        const e = efectoHttp(l);
        if (!e) return false;
        if (!efectosHttp.has(l)) (x.efectos ??= []).push(e);
        efectosHttp.add(l);
        return true;
      };
      const pendiente = (motivo: string, candidatos: Pendiente["candidatos"], objetivo: string | null = null) =>
        pendientes.push({ candidatos, desde, evidencia, motivo, objetivo, referencia: `${l.metodo} ${l.url.texto}`, verbo: "llama_a", llamada: { metodo: l.metodo, ruta: l.url.ruta, base: l.url.base === "literal" ? (l.url.host ?? "") : baseDe(l) }, ...(l.extractor ? { extractor: true as const } : {}) });
      if (l.url.base === "literal" && l.url.host) {
        // El host entero identifica al servicio (`http://api:3000` de compose, un host declarado como alias de su página
        // o en su Ingress); una etiqueta suelta no (`api.tercero.com` no es `svc-api`).
        const hits = destinosDeHost(l.url.host);
        if (hits.length === 0) {
          const porEtiqueta = candidatosPorEtiqueta(l.url.host);
          if (porEtiqueta.length) {
            pendiente(`host sin nodo: ${l.url.host} (solo una parte del host coincide con ${porEtiqueta.join(", ")}: no se une por una etiqueta suelta; si es ese servicio, declarale el host como alias)`, porEtiqueta.map((h) => ({ endpoint: null, hasta: h })), l.url.host);
            continue;
          }
          if (externo()) continue;
        }
        if (hits.length !== 1) {
          pendiente(hits.length === 0 ? `host sin nodo: ${l.url.host}` : "host ambiguo", hits.map((h) => ({ endpoint: null, hasta: h })), l.url.host);
          continue;
        }
        const hasta = hits[0]!;
        // Con el host resuelto, el endpoint necesita al menos un segmento literal igual (como con base dinámica):
        // `/${recurso}` no elige el primer endpoint de un segmento. Si no queda uno solo, la arista va al servicio.
        const eps = l.url.ruta ? endpointsDeRuta(endpointsConocidos.filter((e) => e.svc === hasta), l.metodo, l.url.ruta) : [];
        const ep = eps.length === 1 ? eps[0] : undefined;
        aristas.push({ dato: ep ? null : l.dato, desde, endpoint: ep ? endpointId(ep.svc, ep.metodo, ep.ruta) : null, evidencia, hasta, origen: l.extractor ? "extractor" : "parser", verbo: "llama_a" });
        continue;
      }
      if (!l.url.ruta) {
        if (externo()) continue;
        pendiente("URL sin ruta reconocible", []);
        continue;
      }
      const cands = endpointsAlcanzables(endpointsConocidos, l.metodo, l.url.ruta);
      const conocido = prefijosPorBase.get(baseDe(l));
      const desempate = cands.length > 1 && conocido?.size === 1 ? cands.filter((c) => conocido.has(prefijo(c.ruta, l.url.ruta!))) : [];
      const comoCandidatos = (cs: typeof cands) => cs.map((c) => ({ endpoint: endpointId(c.svc, c.metodo, c.ruta), hasta: c.svc })).sort((a, b) => cmp(a.endpoint, b.endpoint));
      if (cands.length === 1 || desempate.length === 1) {
        const c = (desempate[0] ?? cands[0])!;
        // Una base que sale de la variable de un proveedor (`STRIPE_API_URL`) y solo coincide por la cola de la ruta con
        // un endpoint propio no es ese endpoint: si la variable no nombra al servicio, queda pendiente con el candidato.
        const variable = l.url.base === "dinamica" ? variableDeBase(l) : undefined;
        const porSufijo = !rutasCoinciden(c.ruta, l.url.ruta);
        if (porSufijo && variable && categoriaDeVariable(variable) && !nombraServicio(variable, c.svc)) {
          pendiente(`base from provider variable ${variable}, which does not name ${c.svc}: it matches ${c.metodo} ${c.ruta} only by path suffix`, comoCandidatos([c]));
          continue;
        }
        aristas.push({ dato: null, desde, endpoint: endpointId(c.svc, c.metodo, c.ruta), evidencia, hasta: c.svc, origen: "inferido", verbo: "llama_a" });
      } else if (cands.length > 1) pendiente("varios endpoints coinciden", comoCandidatos(cands));
      else {
        if (externo()) continue;
        // Sin candidatos exactos: una ruta que solo coincide sin mayúsculas (`/Api/Users/5` y `/api/users/{id}`) se
        // informa con su candidato, nunca se une (el router puede distinguirlas).
        const sinMayusculas = endpointsAlcanzables(
          endpointsConocidos.map((e) => ({ ...e, ruta: e.ruta.toLowerCase(), original: e })),
          l.metodo,
          l.url.ruta.toLowerCase(),
        ).map((e) => e.original);
        if (sinMayusculas.length) pendiente(`${l.metodo} ${l.url.ruta} matches only ignoring case`, comoCandidatos(sinMayusculas));
        else pendiente(l.url.base === "dinamica" ? `base dinámica y ningún endpoint conocido coincide con ${l.metodo} ${l.url.ruta}` : `no known endpoint matches ${l.metodo} ${l.url.ruta}`, []);
      }
    }
  }

  // ---------- Tablas ----------
  for (const t of x.tablas) {
    // El modelo del mismo paquete, si lo hay (dos `User` en paquetes distintos son dos modelos); si no, el primero con ese nombre.
    const modelo = x.modelos.find((m) => m.nombre === t.modelo && m.paquete === t.paquete) ?? x.modelos.find((m) => m.nombre === t.modelo);
    const claves = [t.modelo, modelo?.tabla].filter((k): k is string => !!k).map(normalizar);
    const hits = [...new Set(claves.flatMap((k) => destinosPorClave(k, ["tabla"]).map((n) => n.id)))].sort(cmp);
    for (const desde of svcsDe.get(t.paquete) ?? []) {
      const evidencia = ev(t.archivo, t.linea);
      const columnas = t.columnas?.map((c) => modelo?.columnas?.[c] ?? c);
      if (hits.length === 1) aristas.push({ dato: t.modelo, desde, endpoint: null, evidencia, hasta: hits[0]!, origen: t.extractor ? "extractor" : t.perfil ? "perfil" : "parser", verbo: t.verbo, ...(columnas?.length ? { columnas: [...new Set(columnas)] } : {}) });
      else
        pendientes.push({
          candidatos: hits.map((h) => ({ endpoint: null, hasta: h })),
          desde,
          evidencia,
          motivo: hits.length === 0 ? `modelo sin tabla en el brain: ${t.modelo}` : "modelo ambiguo",
          objetivo: modelo?.tabla ?? t.modelo,
          referencia: t.modelo,
          verbo: t.verbo,
          ...(t.extractor ? { extractor: true as const } : {}),
        });
    }
  }

  // ---------- Efectos externos: cada llamada va al nodo externo de página que coincide, o a uno generado ----------
  // No entran en `aristas` (lo que proponen los borradores: un nodo generado no tiene página a la que apuntar);
  // `compile` crea los generados y la relación de cada servicio con ellos.
  const externos = new Map<string, ExternoIndex>();
  const etiqueta = (host: string) => host.split(".").slice(0, -1).pop() ?? host;
  for (const e of x.efectos ?? []) {
    const claves = [e.dependencia, e.servicio, ...(e.host ? [e.host, etiqueta(e.host)] : [])].filter((k) => k && k !== "http").map(normalizar);
    const hits = [...new Set(claves.flatMap((k) => destinosPorClave(k, ["ext"]).map((n) => n.id)))].sort(cmp);
    const generico = /^(smtp|http|aws|redis|memcached)$/i.test(e.servicio) && e.dependencia !== "http";
    const base = e.host ? etiqueta(e.host) : e.servicio === e.dependencia || e.dependencia === "http" ? e.servicio : generico ? `${e.servicio}-${e.dependencia}` : e.servicio;
    const id = hits.length === 1 ? hits[0]! : `ext-${slug(base.replace(/^@/, "").replace(/\//g, "-")) || "externo"}`;
    const nombre = e.host ? e.host : e.dependencia === "http" ? `${e.servicio} · HTTP` : e.servicio === e.dependencia ? e.servicio : `${e.servicio} · ${e.dependencia}`;
    const evidencia = ev(e.archivo, e.linea);
    const x0 = externos.get(id) ?? externos.set(id, { id, nombre: hits.length === 1 ? (nodos.find((n) => n.id === id)?.nombre ?? nombre) : nombre, categoria: e.categoria, dependencia: e.dependencia, ...(e.host ? { host: e.host } : {}), clasificado: e.clasificado, pagina: hits.length === 1, desde: [], usos: [] }).get(id)!;
    if (e.env?.length) x0.env = [...new Set([...(x0.env ?? []), ...e.env])].sort(cmp);
    if (!x0.usos.some((u) => u.evidencia === evidencia && u.llamada === e.llamada)) x0.usos.push({ evidencia, llamada: e.llamada });
    for (const desde of svcsDe.get(e.paquete) ?? []) {
      if (!x0.desde.includes(desde)) x0.desde.push(desde);
      // Una página del externo ya es destino de aristas propuestas; un generado solo vive en los accesos.
      const a: AristaExtraida = { dato: null, desde, endpoint: null, evidencia, hasta: id, origen: e.extractor ? "extractor" : "parser", verbo: "llama_a", llamada: e.llamada, ...(e.clasificado ? {} : { sinClasificar: true as const }) };
      if (x0.pagina) aristas.push(a);
      else accesosExternos.push(a);
    }
  }
  for (const e of externos.values()) {
    e.desde.sort(cmp);
    e.usos.sort((a, b) => cmp(a.evidencia, b.evidencia) || cmp(a.llamada, b.llamada));
  }

  // ---------- Eventos con cola conocida: el servicio publica en ella o consume de ella ----------
  const eventosDeExtractor = new Set((x.eventos ?? []).filter((e) => e.extractor).map((e) => ev(e.archivo, e.linea)));
  for (const [svc, eventos] of eventosPorSvc) {
    for (const e of eventos) {
      const verbo = e.direccion === "publica" ? "publica_en" : "consume_de";
      const deExtractor = eventosDeExtractor.has(e.evidencia);
      if (e.cola) aristas.push({ dato: null, desde: svc, endpoint: null, evidencia: e.evidencia, hasta: e.cola, origen: deExtractor ? "extractor" : "parser", verbo });
      // Sin página de la cola: queda pendiente y el borrador la propone (así quien publica y quien consume se encuentran).
      else pendientes.push({ candidatos: [], desde: svc, evidencia: e.evidencia, motivo: `cola sin nodo: ${e.nombre}`, objetivo: e.nombre, referencia: e.nombre, verbo, ...(deExtractor ? { extractor: true as const } : {}) });
    }
  }

  // ---------- Dedupe (gana la primera evidencia en orden archivo/línea) y orden ----------
  const unicas = new Map<string, AristaExtraida>();
  for (const a of aristas) {
    const k = [a.desde, a.verbo, a.hasta, a.endpoint ?? ""].join("\u0000");
    if (!unicas.has(k)) unicas.set(k, a);
  }
  const todas = new Map<string, AristaExtraida>();
  for (const a of [...aristas, ...accesosExternos]) todas.set([a.evidencia, a.verbo, a.hasta, a.endpoint ?? "", a.desde].join("\u0000"), a);
  const accesos = [...todas.values()].sort((a, b) => cmpTuple([a.evidencia, a.verbo, a.hasta, a.endpoint ?? "", a.desde], [b.evidencia, b.verbo, b.hasta, b.endpoint ?? "", b.desde]));
  const aristasFinales = [...unicas.values()].sort((a, b) => cmpTuple([a.desde, a.verbo, a.hasta, a.endpoint ?? ""], [b.desde, b.verbo, b.hasta, b.endpoint ?? ""]));
  pendientes.sort((a, b) => cmpTuple([a.desde, a.evidencia, a.referencia], [b.desde, b.evidencia, b.referencia]));

  // ---------- Tipos de cada contrato: los nombrados por endpoints y por datos salientes del svc ----------
  for (const c of contratos) {
    // Las formas de todos los paquetes del servicio (el primero gana en un mismo nombre).
    const formas: Record<string, Forma> = {};
    for (const s of [...servicios].reverse()) if (s.svc === c.svc) Object.assign(formas, x.formas[s.paquete] ?? {});
    const nombres = new Set<string>();
    for (const e of c.endpoints) for (const n of [e.request, e.response, e.query]) for (const parte of (n ?? "").split(" | ")) if (parte) nombres.add(parte.replace(/\[\]$/, ""));
    for (const a of aristasFinales) if (a.desde === c.svc && a.dato) nombres.add(a.dato);
    for (const n of [...nombres].sort(cmp)) if (formas[n]) c.tipos[n] = formas[n]!;
  }

  // ---------- Esquema: solo tablas con página; una clave foránea queda si su destino también la tiene ----------
  // El nombre físico (`action_has_subtag`) y el de la página (`ActionHasSubtag`) suelen diferir solo en la convención:
  // sin coincidencia exacta, se comparan sin `_` ni `-`, y solo vale si queda un único candidato.
  const compacta = (k: string) => k.replace(/[_-]/g, "");
  const tablaDe = (nombre: string) => {
    let hits = destinosPorClave(normalizar(nombre), ["tabla"]);
    if (!hits.length) hits = nodos.filter((n) => n.tipo === "tabla" && [...clavesDe(n)].some((k) => compacta(k) === compacta(normalizar(nombre))));
    return hits.length === 1 ? hits[0]!.id : null;
  };
  const esquema: EsquemaTabla[] = [];
  const tablasSinPagina = new Map<string, { tabla: string; evidencia: string }>();
  for (const t of x.esquema ?? []) {
    const id = tablaDe(t.tabla);
    if (!id && !tablasSinPagina.has(normalizar(t.tabla))) tablasSinPagina.set(normalizar(t.tabla), { tabla: t.tabla, evidencia: ev(t.archivo, t.linea) });
    if (!id || esquema.some((e) => e.tabla === id)) continue;
    esquema.push({
      tabla: id,
      evidencia: ev(t.archivo, t.linea),
      columnas: t.columnas,
      fks: t.fks.flatMap((f) => {
        const hasta = tablaDe(f.tabla);
        return hasta ? [{ columnas: f.columnas, hasta, columnasRef: f.columnasRef, evidencia: ev(f.archivo, f.linea) }] : [];
      }),
    });
  }
  esquema.sort((a, b) => cmp(a.tabla, b.tabla));

  // ---------- Infraestructura: del servicio del paquete (o del repo); un servicio de compose, del nodo con su nombre ----------
  const nodoDeCompose = (nombre: string) => {
    const hits = destinosPorClave(normalizar(nombre), ["svc", "db", "queue", "ext"]);
    return hits.length === 1 ? hits[0]!.id : null;
  };
  // Una ruta (de Ingress, de un evento http, un `route_key`) llega a los endpoints del dueño: exacta con método, o
  // todos los que cuelgan del prefijo. Solo si el dueño es un servicio con contrato conocido.
  const endpointsDeRutas = (de: string, rutas: NonNullable<InfraCruda["rutas"]>) => {
    const eps = conocidos.get(de)?.endpoints ?? [];
    const ids = new Set<string>();
    for (const r of rutas) {
      const pre = r.ruta.replace(/\/+$/, "");
      for (const e of eps) {
        // Una ruta HTTP no llega a una tarea programada ni a un rpc.
        if ((r.metodo && e.metodo !== r.metodo) || ["CRON", "GRPC", "COLA", "EVENTO", "COMANDO"].includes(e.metodo)) continue;
        const ok = r.prefijo ? pre === "" || e.ruta === pre || e.ruta.startsWith(pre + "/") || rutasCoinciden(e.ruta.split("/").slice(0, pre.split("/").length).join("/"), pre) : rutasCoinciden(e.ruta, r.ruta);
        if (ok) ids.add(endpointId(de, e.metodo, e.ruta));
      }
    }
    return [...ids].sort(cmp);
  };
  const simboloEn = (archivo: string, linea: number) => x.archivos.find((a) => a.ruta === archivo)?.simbolos.find((s) => s.linea === linea || (s.linea <= linea && (s.fin ?? s.linea) >= linea && s.tipo !== "clase"))?.nombre;
  const infra: InfraDeNodo[] = [];
  for (const i of x.infra ?? []) {
    // Compose, Kubernetes, un chart o un recurso de Terraform con nombre: va al nodo que se llama así, si hay uno solo.
    const nombre = i.destino ?? i.servicio ?? (i.clase === "servicio" ? i.nombre : undefined);
    const propio = nombre !== undefined ? nodoDeCompose(nombre) : null;
    // Una ruta que deriva a un servicio sin página no se une a los endpoints de otro.
    const sinDestino = i.destino !== undefined && !propio;
    const dueños = propio ? [propio] : (svcsDe.get(i.paquete) ?? []).filter((s) => !esNuevo.has(s));
    const deps = [...new Set((i.dependeDe ?? []).flatMap((d) => nodoDeCompose(d) ?? []))].sort(cmp);
    const atiende = i.handler ? { simbolo: simboloEn(i.handler.archivo, i.handler.linea) ?? i.handler.nombre, evidencia: ev(i.handler.archivo, i.handler.linea) } : null;
    for (const de of dueños.length && (propio || i.paquete !== "" || servicios.length === 1) ? dueños : [repoId]) {
      const eps = i.rutas?.length && !sinDestino ? endpointsDeRutas(de, i.rutas) : [];
      infra.push({
        de,
        clase: i.clase,
        nombre: i.nombre,
        detalle: sinDestino ? [...i.detalle, `${i.destino} no tiene página en el brain: sus rutas no se unen a endpoints`] : i.detalle,
        evidencia: ev(i.archivo, i.linea),
        ...(propio && deps.length ? { dependeDe: deps.filter((d) => d !== de) } : {}),
        ...(eps.length ? { endpoints: eps.slice(0, MAX_ENDPOINTS_INFRA), ...(eps.length > MAX_ENDPOINTS_INFRA ? { endpointsTotal: eps.length } : {}) } : {}),
        ...(atiende ? { atiende } : {}),
      });
    }
  }
  // Por dueño, archivo y línea (numérica: L9 antes que L15).
  const lugar = (e: string) => [e.replace(/#L\d+$/, ""), (/#L(\d+)$/.exec(e)?.[1] ?? "0").padStart(9, "0")] as const;
  infra.sort((a, b) => cmpTuple([a.de, ...lugar(a.evidencia), a.nombre], [b.de, ...lugar(b.evidencia), b.nombre]));

  // Lo que el código no dice con tipos y quedó resuelto en `calls.yaml`: se suma acá para que sobreviva a reindexar.
  if (declaradas) for (const r of aplicarLlamadasDeclaradas(x.archivos, repoId, declaradas.llamadas).rechazadas) avisos.push(`${ARCHIVO_LLAMADAS}: ${r}`);
  const publicados = paquetesPublicados(repo);
  const informePerfil = await perfil.informe(x, esArchivoDeTest);
  const capasPerfil = perfil.capas as NonNullable<ResultadoIndex["archivos"]["capas"]>;
  const hayCapas = Object.keys(capasPerfil.archivos).length + Object.keys(capasPerfil.simbolos).length > 0;

  return {
    extractores,
    perfil: informePerfil,
    ...(repo.listado?.avisos.length ? { listado: repo.listado } : {}),
    ...(avisos.length ? { avisos } : {}),
    repo: repoId,
    repoNuevo,
    servicios,
    aristas: aristasFinales,
    accesos,
    pendientes,
    campos: Object.fromEntries(x.llamadas.filter((l) => l.campos).map((l) => [ev(l.archivo, l.linea), l.campos!] as const).sort(([a], [b]) => cmp(a, b))),
    ...(externos.size ? { externos: [...externos.values()].sort((a, b) => cmp(a.id, b.id)) } : {}),
    ...(tablasSinPagina.size ? { tablasSinPagina: [...tablasSinPagina.values()].sort((a, b) => cmp(a.tabla, b.tabla)) } : {}),
    contratos: contratos.sort((a, b) => cmp(a.svc, b.svc)),
    archivos: {
      archivos: x.archivos,
      ...(x.pantallas.length ? { pantallas: x.pantallas } : {}),
      ...(x.navegaciones.length ? { navegaciones: x.navegaciones } : {}),
      ...(esquema.length ? { esquema } : {}),
      ...(infra.length ? { infra } : {}),
      ...(publicados.length ? { paquetes: publicados } : {}),
      raiz: ubicacion, repo: repoId, ...(commit ? { commit } : {}), ...(sucio > 0 ? { sucio } : {}), version: VERSION_INDICE, ...(hayCapas ? { capas: capasPerfil } : {}) },
  };
}

export { commitDe };

/**
 * Cada paquete del repo según su manifiesto: con qué nombre se publica (`@empresa/ui`, `github.com/empresa/pagos`,
 * `empresa_ui`), que es el nombre con el que otro repo lo importa, y de qué paquetes declara depender. Con eso se une
 * un repo con otro del proyecto que lo usa, en cualquier lenguaje: un front con su sistema de diseño, un back con su
 * librería compartida.
 */
export function paquetesPublicados(repo: RepoFuente): PaqueteDelRepo[] {
  const lineaDe = (t: string, i: number) => t.slice(0, i).split("\n").length;
  const json = (t: string) => {
    try {
      return JSON.parse(t) as Record<string, unknown>;
    } catch {
      return null;
    }
  };
  // Las claves de un bloque JSON (`"dependencies": { … }`), con su línea.
  const clavesDeBloque = (t: string, bloques: string[]) => {
    const out: Array<{ nombre: string; linea: number }> = [];
    for (const b of bloques) {
      const m = new RegExp(`"${b}"\\s*:\\s*\\{`).exec(t);
      if (!m) continue;
      const fin = t.indexOf("}", m.index);
      const cuerpo = t.slice(m.index + m[0].length, fin < 0 ? undefined : fin);
      for (const k of cuerpo.matchAll(/"([^"]+)"\s*:/g)) out.push({ nombre: k[1]!, linea: lineaDe(t, m.index + m[0].length + k.index!) });
    }
    return out;
  };
  const MANIFIESTOS: Array<[string, (t: string) => { nombre: string | null; dependeDe: Array<{ nombre: string; linea: number }> }]> = [
    ["package.json", (t) => ({ nombre: typeof json(t)?.["name"] === "string" ? (json(t)!["name"] as string) : null, dependeDe: clavesDeBloque(t, ["dependencies", "devDependencies", "peerDependencies"]) })],
    ["composer.json", (t) => ({ nombre: typeof json(t)?.["name"] === "string" ? (json(t)!["name"] as string) : null, dependeDe: clavesDeBloque(t, ["require", "require-dev"]) })],
    [
      "pubspec.yaml",
      (t) => {
        const dependeDe: Array<{ nombre: string; linea: number }> = [];
        for (const b of t.matchAll(/^(?:dev_)?dependencies:\s*\n((?:[ \t]+.*\n?|\s*\n)*)/gm)) {
          for (const k of b[1]!.matchAll(/^[ ]{2}([a-z0-9_]+):/gm)) dependeDe.push({ nombre: k[1]!, linea: lineaDe(t, b.index! + b[0].indexOf(b[1]!) + k.index!) });
        }
        return { nombre: /^name:\s*([\w-]+)\s*$/m.exec(t)?.[1] ?? null, dependeDe };
      },
    ],
    [
      "go.mod",
      (t) => ({
        nombre: /^module\s+(\S+)/m.exec(t)?.[1] ?? null,
        dependeDe: [...t.matchAll(/^(?:require\s+|\t)([\w.-]+\.[\w./-]+)\s+v\S+/gm)].map((m) => ({ nombre: m[1]!, linea: lineaDe(t, m.index!) })),
      }),
    ],
    ["pyproject.toml", (t) => ({ nombre: /^\[(?:project|tool\.poetry)\][^[]*?^name\s*=\s*"([^"]+)"/ms.exec(t)?.[1] ?? null, dependeDe: [] })],
    ["Cargo.toml", (t) => ({ nombre: /^\[package\][^[]*?^name\s*=\s*"([^"]+)"/ms.exec(t)?.[1] ?? null, dependeDe: [] })],
  ];
  const out: PaqueteDelRepo[] = [];
  for (const carpeta of [...new Set(["", ...repo.paquetes])].sort(cmp)) {
    for (const [archivo, leer] of MANIFIESTOS) {
      const ruta = carpeta ? `${carpeta}/${archivo}` : archivo;
      if (!repo.archivos.includes(ruta)) continue;
      let texto = "";
      try {
        texto = readFileSync(join(repo.raiz, ruta), "utf8");
      } catch {
        continue;
      }
      const { nombre, dependeDe } = leer(texto);
      if (!nombre && !dependeDe.length) continue;
      out.push({ carpeta, manifiesto: ruta, ...(nombre ? { nombre } : {}), ...(dependeDe.length ? { dependeDe } : {}) });
    }
  }
  // Una carpeta con alias exacto del tsconfig (`"@ds": ["./design-system/src"]`) se importa como un paquete: su
  // nombre es el alias y su manifiesto, el tsconfig que lo declara.
  for (const l of libreriasPorAlias(repo)) out.push({ carpeta: l.carpeta, manifiesto: l.manifiesto, nombre: l.nombre });
  return out;
}

export const rutasIndex = (repo: string) => ({
  archivos: `_build/files/${repo}.json`,
  extraccion: `_build/extraction/${repo}.json`,
  contrato: (svc: string) => `_build/contracts/${svc}.json`,
  /** Lo que el listado del repo no leyó (y por qué): lo lee `coverage`. Solo existe si hay algo que avisar. */
  listado: `_build/listing/${repo}.json`,
});

/**
 * Escribe los JSON del index en el brain. Solo toca archivos cuyo contenido cambió.
 *
 * Antes de escribir, cada JSON pasa por `taparSecretos`: un secreto que el código dejó en un literal (una clave, un
 * token, credenciales en una URL) nunca queda en claro. Si se tapó alguno, el listado del repo (`_build/listing`, que
 * leen `index` y `coverage`) lleva el aviso con cuántos y de qué tipo, y `r.listado` queda con ese aviso; `alTapar`
 * recibe la misma línea (la CLI la manda a stderr).
 */
export async function escribirIndex(raizBrain: string, r: ResultadoIndex, opciones: { alTapar?: (aviso: string) => void } = {}): Promise<string[]> {
  const rutas = rutasIndex(r.repo);
  const salidas: Record<string, string> = {
    [rutas.archivos]: stringifyCanonical(r.archivos),
    [rutas.extraccion]: stringifyCanonical({ accesos: r.accesos, aristas: r.aristas, campos: r.campos, ...(r.externos?.length ? { externos: r.externos } : {}), pendientes: r.pendientes, repo: r.repo, servicios: r.servicios, version: VERSION_INDICE }),
  };
  // Cada JSON del índice lleva la versión que lo escribió (dec. 294): otra versión de FlowBrain sabe si lo puede leer.
  for (const c of r.contratos) salidas[rutas.contrato(c.svc)] = stringifyCanonical({ ...c, version: VERSION_INDICE });
  // Sin `ms`: lo que tarda cambia en cada corrida y reescribiría el informe aunque los extractores digan lo mismo.
  if (r.extractores.length) salidas[RUTA_INFORME_EXTRACTORES(r.repo)] = stringifyCanonical({ extractores: r.extractores.map(({ ms: _ms, ...e }) => e), repo: r.repo, version: VERSION_INDICE });
  salidas[RUTA_INFORME_PERFIL(r.repo)] = stringifyCanonical({ ...r.perfil, version: VERSION_INDICE });
  const tapados: HallazgoSecreto[] = [];
  const conSecretos: string[] = [];
  for (const ruta of Object.keys(salidas).sort(cmp)) {
    const t = taparConInforme(salidas[ruta]!);
    if (!t.hallazgos.length) continue;
    salidas[ruta] = t.texto;
    tapados.push(...t.hallazgos);
    conSecretos.push(ruta);
  }
  if (tapados.length) {
    const aviso = avisoSecretos(tapados, conSecretos.join(", "));
    // Sin listado el repo es git y no omitió nada (sin git siempre hay un aviso, y con él un listado).
    const base = r.listado ?? { fuente: "git" as const, omitidos: { carpetas: [], nombres: [], symlinks: [], grandes: [], minificados: [] }, avisos: [] };
    r.listado = { ...base, avisos: [...base.avisos.filter((a) => a !== aviso), aviso] };
    opciones.alTapar?.(aviso);
  }
  if (r.listado) salidas[rutas.listado] = taparSecretos(stringifyCanonical({ ...r.listado, repo: r.repo, version: VERSION_INDICE }));
  const escritos: string[] = [];
  // Si ya no hay nada que avisar, el aviso viejo se borra.
  if (!r.listado && (await rm(join(raizBrain, rutas.listado)).then(() => true, () => false))) escritos.push(rutas.listado);
  for (const ruta of Object.keys(salidas).sort(cmp)) {
    const destino = join(raizBrain, ruta);
    let previo: string | null = null;
    try {
      previo = await readFile(destino, "utf8");
    } catch {
      previo = null;
    }
    if (previo === salidas[ruta]) continue;
    await escribirAtomico(destino, salidas[ruta]!);
    escritos.push(ruta);
  }
  return escritos;
}
