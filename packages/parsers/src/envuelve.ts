import { readFileSync } from "node:fs";
import { METODOS_CON_ENVOLTURA, normalizarRuta } from "@flowbrain/core";
import { join } from "node:path";
import { paqueteDe, type AlcanceEnvoltura, type ArchivoCrudo, type EndpointCrudo, type Envoltura, type Extraccion, type RepoFuente, type RolEnvoltura } from "./tipos.js";

/**
 * Envoltura de un endpoint (`envuelve`): lo que corre antes o alrededor de su handler —middleware, guardas,
 * interceptores, pipes de validación, filtros, decoradores— no es un paso del flujo ni una pieza transversal suelta: es
 * la cadena que envuelve al endpoint, en orden (`cors → auth → validación → handler`). Se lee por texto, igual para
 * todos los ecosistemas, desde donde se registra:
 *
 * - **Global** (`alcance: "global"`): lo que se registra en la aplicación (`app.use`, `addHook`, `useGlobalGuards`,
 *   `APP_GUARD`, `consumer.apply`, Next `middleware.ts`, `MIDDLEWARE` de Django, `add_middleware`, `before_request`,
 *   `$middleware` del Kernel de Laravel, filtros e interceptores de Spring, `app.Use…` de ASP.NET, `r.Use` del router
 *   raíz de Go, `config.middleware.use` de Rails). Aplica a los endpoints del paquete, salvo los que se declaran antes en
 *   el mismo archivo; con un prefijo (`app.use("/api", …)`), solo a las rutas que empiezan así.
 * - **Grupo** (`grupo`): lo de un router o grupo (`router.use`, `r.Group("/x", mw)`, `Route::middleware()->group`,
 *   `APIRouter(dependencies=…)`, `MapGroup(…).RequireAuthorization()`, un procedimiento base de tRPC como
 *   `protectedProcedure = t.procedure.use(isAuthed)`): a las rutas de ese router declaradas después, o adentro del grupo.
 * - **Clase** (`clase`): decoradores o atributos de la clase del controlador (`@UseGuards`, `[Authorize]`,
 *   `@PreAuthorize`), `before_action` de Rails, `permission_classes` de DRF.
 * - **Ruta** (`ruta`): lo de la ruta misma (`router.get("/x", auth, h)`, `->middleware('auth')`, decoradores del método,
 *   `Depends(…)`, `.input(schema)` de tRPC, un envoltorio del handler como `asyncHandler(h)`).
 *
 * El orden de la cadena es global → grupo → clase → ruta y, adentro, el de registro. Los decoradores, anotaciones y
 * atributos solo cuentan si se reconoce su rol (o son de los que envuelven por definición, como `@UseGuards`): los de
 * documentación o de mapeo no son envoltura.
 */

/** Por extensión: el ecosistema del lector. Los demás lenguajes los declara un extractor (señal `envoltura`). */
const ECOSISTEMAS: Array<[RegExp, Ecosistema]> = [
  [/\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/, "js"],
  [/\.php$/, "php"],
  [/\.py$/, "python"],
  [/\.(java|kt|kts)$/, "jvm"],
  [/\.cs$/, "dotnet"],
  [/\.go$/, "go"],
  [/\.rb$/, "ruby"],
];
type Ecosistema = "js" | "php" | "python" | "jvm" | "dotnet" | "go" | "ruby";
export const ecosistemaDeEnvoltura = (ruta: string): Ecosistema | null => ECOSISTEMAS.find(([r]) => r.test(ruta))?.[1] ?? null;

/** Métodos de entrada que tienen envoltura HTTP (un cron, un evento o un rpc no pasan por middleware HTTP). */
export const tieneEnvolturaHttp = (metodo: string) => METODOS_CON_ENVOLTURA.has(metodo.toUpperCase());

// ------------------------------------------------------------------ roles

/** Palabras (prefijo de cada parte del nombre) que dicen el rol, en orden de prioridad. */
const PALABRAS_ROL: Array<[RolEnvoltura, string[]]> = [
  ["manejo_errores", ["error", "exception", "rescue", "fault", "recover", "catch"]],
  // Antes que la guarda: `loginLimiter` limita intentos, no exige identidad.
  ["limite", ["rate", "ratelimit", "limiter", "throttle", "throttler", "slowdown"]],
  ["guarda", ["auth", "guard", "jwt", "token", "login", "admin", "permission", "role", "acl", "protect", "passport", "secured", "preauthorize", "postauthorize", "rolesallowed", "isgranted", "signed", "apikey", "verified", "requireuser", "expressjwt"]],
  ["validacion", ["valid", "schema", "zod", "joi", "yup", "pipe", "sanitiz", "input", "celebrate", "dto"]],
  ["cors", ["cors"]],
  ["seguridad", ["helmet", "security", "csrf", "xss", "hsts", "antiforgery", "securityheaders", "httpsredirect", "trustproxies", "trusthosts"]],
  ["log", ["log", "logger", "logging", "morgan", "pino", "winston", "trace", "tracing", "audit", "monitor", "metric", "telemetry", "sentry"]],
  ["parseo", ["bodyparser", "json", "urlencoded", "cookie", "cookies", "multipart", "multer", "formidable", "busboy", "upload", "parser"]],
  ["cache", ["cache", "cacheable", "etag", "outputcache", "responsecache"]],
  ["transaccion", ["transaction", "transactional", "atomic", "unitofwork"]],
];

/** Partes de un nombre en minúsculas: `isAuthed` → is, authed; `express.json` → express, json; `login_required` → login, required. */
function partesDe(nombre: string): string[] {
  return nombre
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((p) => p.toLowerCase());
}

/** El rol de una pieza por su nombre (genérico: palabras, no nombres de librerías puntuales salvo las conocidas). */
export function rolDeEnvoltura(nombre: string, porDefecto: RolEnvoltura = "middleware"): RolEnvoltura {
  // `can:editar,post` (Laravel), `role:admin`, `permission:x`: una autorización con parámetros.
  if (/^(?:can|ability|abilities|role|roles|permission|permissions|scope|scopes):/.test(nombre)) return "guarda";
  // `author…` no es `auth…` (`authorLoader`); `authorize`/`authorization` sí.
  const ps = partesDe(nombre).map((p) => (p.startsWith("author") && !/^authori[sz]/.test(p) ? `_${p}` : p));
  const junto = ps.join("");
  for (const [rol, palabras] of PALABRAS_ROL) {
    if (!palabras.some((w) => ps.some((p) => p.startsWith(w)) || (w.length > 6 && junto.includes(w)))) continue;
    // Una guarda rechaza pedidos; lo que solo registra quién es el usuario (y deja pasar a todos) no lo es.
    if (rol === "guarda" && registraIdentidad(nombre, ps)) return porDefecto === "guarda" ? "middleware" : porDefecto;
    return rol;
  }
  return porDefecto;
}

/**
 * Piezas que registran la identidad sin exigirla: adjuntan el usuario al pedido si viene (`request.user`) y dejan pasar
 * a todos. `AuthenticationMiddleware` de Django y de Starlette, `UseAuthentication` de ASP.NET, `passport.initialize()` y
 * `passport.session()`, o un nombre que dice cargar o adjuntar (`loadUser`, `attachUser`, `optionalAuth`) sin
 * decir que exige (`require`, `ensure`, `only`, `protect`…).
 */
const IDENTIDAD_CONOCIDA = /^(?:passport\.(?:initialize|session)|AuthenticationMiddleware|Authentication|RemoteUserMiddleware|PersistentRemoteUserMiddleware|SessionAuthenticationMiddleware)$/;
const VERBO_IDENTIDAD = new Set(["load", "loads", "attach", "attaches", "populate", "populates", "deserialize", "initialize", "init", "set", "optional", "maybe", "identify"]);
const VERBO_EXIGE = /^(?:require|required|requires|ensure|ensured|must|only|protect|protected|enforce|restrict|restricted|deny|block|check|verify|verified|validate|is|has|can|admin|role|roles|permission|permissions|authorize|authorized|authorization|login)$/;
export function registraIdentidad(nombre: string, partes = partesDe(nombre)): boolean {
  if (IDENTIDAD_CONOCIDA.test(nombre)) return true;
  return partes.some((p) => VERBO_IDENTIDAD.has(p)) && !partes.some((p) => VERBO_EXIGE.test(p));
}

// ------------------------------------------------------------------ texto

interface Fuente {
  archivo: string;
  paquete: string;
  eco: Ecosistema;
  /** Original. */
  src: string;
  /** Sin comentarios, con los textos intactos. */
  sc: string;
  /** Sin comentarios ni contenido de textos (mismo largo): para contar paréntesis y llaves. */
  t: string;
  inicios: number[];
}

/** Borra comentarios (y, con `vaciarTextos`, el contenido de los textos), dejando el mismo largo. */
function limpiar(src: string, eco: Ecosistema, vaciarTextos: boolean): string {
  const out = src.split("");
  const hash = eco === "python" || eco === "ruby" || eco === "php";
  const barras = eco !== "python" && eco !== "ruby";
  for (let i = 0; i < out.length; i++) {
    const c = src[i]!;
    if (barras && c === "/" && src[i + 1] === "/") {
      while (i < out.length && src[i] !== "\n") out[i++] = " ";
      i--;
    } else if (barras && c === "/" && src[i + 1] === "*") {
      while (i < out.length && !(src[i] === "*" && src[i + 1] === "/")) {
        if (src[i] !== "\n") out[i] = " ";
        i++;
      }
      if (i < out.length) out[i] = out[i + 1] = " ";
      i++;
    } else if (hash && c === "#" && !(eco === "php" && src[i + 1] === "[")) {
      while (i < out.length && src[i] !== "\n") out[i++] = " ";
      i--;
    } else if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < out.length && src[j] !== c && (c === "`" || src[j] !== "\n")) {
        if (src[j] === "\\" && c !== "`") {
          if (vaciarTextos) {
            if (src[j + 1] !== "\n") out[j + 1] = " ";
            out[j] = " ";
          }
          j += 2;
          continue;
        }
        if (vaciarTextos && src[j] !== "\n") out[j] = " ";
        j++;
      }
      i = j;
    }
  }
  return out.join("");
}

function fuente(repo: RepoFuente, archivo: string, eco: Ecosistema): Fuente | null {
  let src: string;
  try {
    src = readFileSync(join(repo.raiz, archivo), "utf8");
  } catch {
    return null;
  }
  const t = limpiar(src, eco, true);
  const inicios = [0];
  for (let i = 0; i < src.length; i++) if (src[i] === "\n") inicios.push(i + 1);
  return { archivo, paquete: paqueteDe(repo, archivo), eco, src, sc: limpiar(src, eco, false), t, inicios };
}

const lineaDe = (f: Fuente, pos: number) => {
  let lo = 0, hi = f.inicios.length - 1;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (f.inicios[m]! <= pos) lo = m;
    else hi = m - 1;
  }
  return lo + 1;
};
const posDeLinea = (f: Fuente, l: number) => f.inicios[Math.max(0, Math.min(f.inicios.length - 1, l - 1))]!;
const textoDeLinea = (f: Fuente, l: number) => f.sc.slice(posDeLinea(f, l), l < f.inicios.length ? f.inicios[l]! - 1 : f.sc.length);

const ABRE = "([{", CIERRA = ")]}";
/** Índice del que cierra al que abre en `i` (sobre el texto sin textos), o -1. */
function cerrar(t: string, i: number): number {
  let prof = 0;
  for (let k = i; k < t.length; k++) {
    if (ABRE.includes(t[k]!)) prof++;
    else if (CIERRA.includes(t[k]!) && --prof === 0) return k;
  }
  return -1;
}

interface Arg {
  texto: string;
  pos: number;
}
/** Argumentos de primer nivel entre `abre` y su cierre, con el texto original (sin comentarios). */
function argumentos(f: Fuente, abre: number): { args: Arg[]; cierre: number } {
  const cierre = cerrar(f.t, abre);
  if (cierre < 0) return { args: [], cierre: abre };
  const args: Arg[] = [];
  let prof = 0, desde = abre + 1;
  for (let k = abre + 1; k <= cierre; k++) {
    const c = f.t[k]!;
    if (k === cierre || (c === "," && prof === 0)) {
      const crudo = f.sc.slice(desde, k);
      const lead = crudo.length - crudo.trimStart().length;
      if (crudo.trim()) args.push({ texto: crudo.trim(), pos: desde + lead });
      desde = k + 1;
    } else if (ABRE.includes(c)) prof++;
    else if (CIERRA.includes(c)) prof--;
  }
  return { args, cierre };
}

/** `cerrar` sobre un argumento ya separado: los mismos índices relativos del texto sin textos. */
const tDe = (f: Fuente, a: Arg) => f.t.slice(a.pos, a.pos + a.texto.length);

/** Una función escrita en el lugar (con nombre o sin él). */
const ES_FUNCION = /^(?:async\s+)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|[A-Za-z_$][\w$]*\s*=>)/;
const ANONIMA = /^(?:async\s+)?(?:function\s*\*?\s*\(|\(|[A-Za-z_$][\w$]*\s*=>|fn\s*\(|func\s*\(|lambda\b|->|\{)/;

/**
 * El nombre de lo que se registra, por su expresión: `async function isAuthed(…)` → isAuthed, `cors({…})` → cors,
 * `new AuthGuard()` → AuthGuard, `Auth::class` → Auth, `typeof(X)` → X, `'auth:sanctum'` → auth:sanctum,
 * `Depends(get_user)` → get_user, `this.auth.check` → auth.check. `null` si es una función anónima.
 */
export function nombreDeExpresion(expr: string): string | null {
  let e = expr.trim().replace(/^await\s+/, "");
  const fn = /^(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/.exec(e);
  if (fn) return fn[1]!;
  if (ANONIMA.test(e)) return null;
  const texto = /^(['"])([^'"]+)\1$/.exec(e);
  if (texto) return texto[2]!.split(/[\\]/).pop()!;
  const dep = /^(?:Depends|Security|Annotated\s*\[[^,]+,\s*Depends)\s*\(\s*([\w.]+)/.exec(e);
  if (dep) return dep[1]!.split(".").pop()!;
  const ty = /^typeof\s*\(\s*([\w.]+)\s*\)/.exec(e);
  if (ty) return ty[1]!.split(".").pop()!;
  const cls = /^\\?([\w\\]+)::class\b/.exec(e);
  if (cls) return cls[1]!.split("\\").pop()!;
  const nuevo = /^new\s+([\w$.\\]+)/.exec(e);
  if (nuevo) return nuevo[1]!.split(/[.\\]/).pop()!;
  e = e.replace(/^(?:this|self|static|\$this)\s*(?:\.|->|::)\s*/, "");
  const id = /^([A-Za-z_$][\w$]*(?:\s*(?:\.|->|::)\s*[A-Za-z_$][\w$]*)*)/.exec(e);
  return id ? id[1]!.replace(/\s+/g, "").replace(/->|::/g, ".") : null;
}

// ------------------------------------------------------------------ registros

/** Una envoltura leída, antes de saber a qué endpoints aplica. */
interface Registro {
  nombre: string;
  rol: RolEnvoltura;
  archivo: string;
  linea: number;
  alcance: AlcanceEnvoltura;
  paquete: string;
  eco: Ecosistema;
  /** Global con prefijo de ruta: solo las rutas que empiezan así. */
  prefijos?: string[];
  /** Rutas que deja afuera (`.unless({ path })` de express-jwt), con sus métodos si los dice. */
  excluye?: Array<{ ruta: string | RegExp; metodos?: string[] }>;
  /** Grupo: el receptor (router) cuyas rutas envuelve, en el mismo archivo, declaradas después. */
  receptor?: string;
  /** Grupo o clase: rango de líneas (en el mismo archivo) cuyas rutas envuelve. */
  rango?: [number, number];
  /** Rails: solo estas acciones (`only:`) o todas menos estas (`except:`). */
  solo?: string[];
  excepto?: string[];
  /** Símbolo del repo con el código de la envoltura (`archivo#Símbolo`), si se sabe sin buscar por nombre. */
  simbolo?: string;
  /** El rol depende de la ruta (las reglas de un `SecurityFilterChain`): el que devuelve, para cada endpoint. */
  porRuta?: (metodo: string, ruta: string) => RolEnvoltura;
  /** Un registro que borra (`skip_before_action`, `withoutMiddleware`, `[AllowAnonymous]` sobre una guarda). */
  quita?: true;
  /** Una función escrita ahí mismo (`app.use(async function x(…) {…})`): su código es el del símbolo que la contiene. */
  enLinea?: true;
  /** `Depends(x)` en un parámetro del handler (FastAPI): puede ser un proveedor de inyección y no una envoltura (dec. 295). */
  proveedor?: true;
  /** El nombre no es de un símbolo (`input` de tRPC): no se busca. */
  sinSimbolo?: true;
  /** Default de DRF (`REST_FRAMEWORK`): solo para las vistas de DRF que no declaran su propia lista de ese tipo. */
  drf?: TipoDrf;
}

type TipoDrf = "permission" | "authentication" | "throttle";

const ES_APP = /^(?:app|application|server|srv|fastify|instance|koa|hono|api|expressApp|httpServer|webApp|builder)$|App$/;
/** Receptores de `.use(` que no son middleware HTTP (plugins de librerías). */
const NO_HTTP = /^(?:passport|chai|i18n|i18next|React|Vue|vue|pinia|mongoose|sinon|nock|dayjs|moment|marked|md|remark|unified|rehype|showdown|axios|Handlebars|nunjucks|ajv|t|trpc|z|yup|joi|io|socket|bot|client|program|cli|yargs)$/;
/** Lo que se monta con `.use` y no envuelve (un router, una app hija, archivos estáticos, el adaptador de tRPC/GraphQL). */
const ES_MONTAJE = /(?:^|\.)(?:Router|router|routes?|Routes?|static|serveStatic|createExpressMiddleware|createHTTPHandler|createHTTPServer|graphqlHTTP|expressMiddleware|serve|setup|swaggerUi|apolloServer|getMiddleware|applyMiddleware)\b|(?:Router|Routes?|Controller|Module)$|^(?:router|routes|api|v\d+|app)$/;

/** Lee las envolturas de una fuente. */
function registrosDe(f: Fuente, todo: Map<string, Fuente>): Registro[] {
  switch (f.eco) {
    case "js":
      return registrosJs(f);
    case "php":
      return registrosPhp(f);
    case "python":
      return registrosPython(f);
    case "jvm":
      return registrosJvm(f);
    case "dotnet":
      return registrosDotnet(f);
    case "go":
      return registrosGo(f);
    case "ruby":
      return registrosRuby(f, todo);
  }
}

const reg = (f: Fuente, nombre: string, linea: number, alcance: AlcanceEnvoltura, extra: Partial<Registro> = {}, rol?: RolEnvoltura): Registro => ({
  nombre,
  rol: rol ?? rolDeEnvoltura(nombre),
  archivo: f.archivo,
  linea,
  alcance,
  paquete: f.paquete,
  eco: f.eco,
  ...extra,
});

/** Prefijos de ruta de los textos de una lista de argumentos (`"/api"`, `'/admin/**'` → `/admin`). */
function prefijosDe(args: Arg[]): string[] {
  return args.flatMap((a) => {
    const m = /^(['"`])(\/[^'"`]*)\1$/.exec(a.texto);
    return m ? [prefijoDeRuta(m[2]!)] : [];
  });
}
/** `/api/:path*` → `/api`, `/admin/**` → `/admin`, `/(.*)` → `/`. */
const prefijoDeRuta = (r: string) => r.replace(/[:{(*[].*$/, "").replace(/\/+$/, "") || "/";

/** Nombres de una expresión que puede ser una lista (`[a, b]`, `array(a, b)`) o un valor. */
function nombresDeLista(f: Fuente, a: Arg): Array<{ nombre: string | null; linea: number; pos: number }> {
  const t = tDe(f, a);
  const abre = /^(?:\[|array\s*\(|listOf\s*\(|arrayOf\s*\(|new\s*\[\]\s*\{)/.exec(t);
  if (abre) {
    const i = a.pos + abre[0].length - 1;
    return argumentos(f, i).args.flatMap((x) => nombresDeLista(f, x));
  }
  return [{ nombre: nombreDeExpresion(a.texto), linea: lineaDe(f, a.pos), pos: a.pos }];
}

// ---------- JS / TS

/** `X.metodo(` en la línea: el receptor de una ruta (`router.get(`, `app.post(`, `r.GET(`, `g.MapGet(`). */
const LLAMADA_RUTA = /\b([A-Za-z_$][\w$]*)\s*\.\s*(get|post|put|patch|delete|del|all|options|head|route|any|GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|Any|Handle|HandleFunc|Get|Post|Put|Patch|Delete|MapGet|MapPost|MapPut|MapPatch|MapDelete|MapMethods|Map|match|api_route|add_url_rule|websocket)\s*\(/;

function registrosJs(f: Fuente): Registro[] {
  const out: Registro[] = [];
  // app.use / router.use / fastify.addHook
  for (const m of f.t.matchAll(/(^|[^.\w$])([A-Za-z_$][\w$]*)\s*\.\s*(use|addHook|pre)\s*\(/g)) {
    const receptor = m[2]!;
    if (NO_HTTP.test(receptor) || /procedure$/i.test(receptor)) continue;
    const abre = m.index! + m[0].length - 1;
    const { args } = argumentos(f, abre);
    if (!args.length) continue;
    const linea = lineaDe(f, m.index! + m[1]!.length);
    let resto = args;
    let prefijos: string[] | undefined;
    if (m[3] === "addHook") {
      // Fastify: solo los hooks que corren antes del handler.
      const hook = /^['"](\w+)['"]$/.exec(args[0]!.texto)?.[1];
      if (!hook || !/^(?:onRequest|preParsing|preValidation|preHandler)$/.test(hook)) continue;
      resto = args.slice(1);
    } else if (/^['"`]\//.test(args[0]!.texto)) {
      prefijos = prefijosDe([args[0]!]);
      resto = args.slice(1);
    }
    for (const a of resto) {
      for (const n of nombresDeLista(f, a)) {
        if (n.nombre && ES_MONTAJE.test(n.nombre)) continue;
        // `app.use(router)`: un identificador que la misma fuente crea con `Router()` es un montaje.
        if (n.nombre && new RegExp(`\\b${n.nombre.replace(/\$/g, "\\$")}\\s*=\\s*(?:express\\.)?Router\\s*\\(|\\b${n.nombre.replace(/\$/g, "\\$")}\\s*=\\s*new\\s+(?:Hono|Router|Koa)\\b`).test(f.t)) continue;
        const nombre = n.nombre ?? "(anonymous)";
        const enLinea = !n.nombre || ES_FUNCION.test(a.texto);
        const excluye = exclusionesUnless(a.texto);
        out.push(reg(f, nombre, n.linea, ES_APP.test(receptor) ? "global" : "grupo", { ...(prefijos ? { prefijos } : {}), ...(excluye ? { excluye } : {}), ...(ES_APP.test(receptor) ? {} : { receptor }), ...(enLinea ? { enLinea: true as const } : {}) }));
      }
    }
  }
  // NestJS global: useGlobalGuards/Interceptors/Pipes/Filters, APP_GUARD…, consumer.apply(…).forRoutes(…)
  const ROL_NEST: Record<string, RolEnvoltura> = { Guards: "guarda", Pipes: "validacion", Filters: "manejo_errores", GUARD: "guarda", PIPE: "validacion", FILTER: "manejo_errores" };
  // Un guard de Nest es guarda salvo que su nombre diga otra cosa (`ThrottlerGuard` limita, no exige identidad).
  const rolNest = (tipo: string, n: string) => (ROL_NEST[tipo] === "guarda" ? rolDeEnvoltura(n, "guarda") : (ROL_NEST[tipo] ?? rolDeEnvoltura(n)));
  for (const m of f.t.matchAll(/\buseGlobal(Guards|Interceptors|Pipes|Filters)\s*\(/g)) {
    for (const a of argumentos(f, m.index! + m[0].length - 1).args) {
      const n = nombreDeExpresion(a.texto);
      if (n) out.push(reg(f, n, lineaDe(f, a.pos), "global", {}, rolNest(m[1]!, n)));
    }
  }
  for (const m of f.sc.matchAll(/provide\s*:\s*APP_(GUARD|INTERCEPTOR|PIPE|FILTER)\s*,\s*use(?:Class|Existing|Value)\s*:\s*(?:new\s+)?([\w$]+)/g)) {
    out.push(reg(f, m[2]!, lineaDe(f, m.index!), "global", {}, rolNest(m[1]!, m[2]!)));
  }
  for (const m of f.t.matchAll(/\b\w+\s*\.\s*apply\s*\(/g)) {
    const { args, cierre } = argumentos(f, m.index! + m[0].length - 1);
    const fr = /^\s*\.\s*forRoutes\s*\(/.exec(f.t.slice(cierre + 1));
    if (!fr) continue;
    const rutas = argumentos(f, cierre + 1 + fr[0].length - 1).args;
    const prefijos = prefijosDe(rutas).filter((p) => p !== "/");
    for (const a of args) {
      const n = nombreDeExpresion(a.texto);
      if (n) out.push(reg(f, n, lineaDe(f, a.pos), "global", prefijos.length ? { prefijos } : {}));
    }
  }
  // Next.js: middleware.ts / proxy.ts en la raíz del paquete o en src/.
  const rel = f.archivo.slice(f.paquete ? f.paquete.length + 1 : 0);
  // Solo el middleware de Next (`export function middleware`/`proxy`, `export default`, o que importa `next/server`): un
  // `middleware.ts` de Express con `export function requireMember` no es global (lo destapó el banco, dec. 295).
  if (/^(?:src\/)?(?:middleware|proxy)\.[cm]?[jt]s$/.test(rel) && (/export\s+(?:async\s+)?(?:function\s+(?:middleware|proxy)\b|const\s+(?:middleware|proxy)\b)|export\s+default\b/.test(f.t) || /from\s+['"]next\/server['"]/.test(f.sc))) {
    const nombre = /export\s+(?:default\s+)?(?:async\s+)?function\s+(\w+)/.exec(f.t)?.[1] ?? /export\s+const\s+(\w+)\s*=/.exec(f.t)?.[1] ?? "middleware";
    const mt = /\bmatcher\s*:\s*/.exec(f.t);
    let prefijos: string[] = [];
    if (mt) {
      const desde = mt.index + mt[0].length;
      const lista = f.t[desde] === "[" ? argumentos(f, desde).args : [{ texto: f.sc.slice(desde, f.t.slice(desde).search(/[,}\n]/) + desde).trim(), pos: desde }];
      prefijos = prefijosDe(lista);
    }
    const l = lineaDe(f, f.t.search(/export\s+(?:default\s+)?(?:async\s+)?(?:function|const)\b|export\s+default\b/));
    out.push(reg(f, nombre, l, "global", prefijos.length && !prefijos.includes("/") ? { prefijos } : {}, nombre === "middleware" && /\b(?:auth\w*|session|token|jwt|signIn|login)\b/i.test(f.sc.slice(0, 4000)) ? "guarda" : rolDeEnvoltura(nombre)));
  }
  return out;
}

/** Procedimientos base de tRPC del paquete: `protectedProcedure = t.procedure.use(isAuthed)`, encadenados. */
interface Procedimiento {
  base: string;
  usos: Registro[];
}
function procedimientosTrpc(fuentes: Fuente[]): Map<string, Procedimiento> {
  const out = new Map<string, Procedimiento>();
  for (const f of fuentes) {
    if (!/\.use\s*\(|procedure/i.test(f.t)) continue;
    for (const m of f.t.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*/g)) {
      const nombre = m[1]!;
      const desde = m.index! + m[0].length;
      const c = cadena(f, desde);
      if (!c || !(c.segmentos.some((s) => s.nombre === "use") || /procedure$/i.test(c.base))) continue;
      if (!c.segmentos.every((s) => /^(?:use|input|output|meta|concat|unstable_concat|experimental_caller)$/.test(s.nombre))) continue;
      const usos: Registro[] = [];
      for (const s of c.segmentos) {
        if (s.nombre !== "use") continue;
        for (const a of s.args) {
          const n = nombreDeExpresion(a.texto);
          // `t.middleware(fn)`, una flecha o una función sin nombre: la envoltura lleva el nombre del procedimiento.
          const anon = !n || /(?:^|\.)middleware$/.test(n);
          const fnNombre = anon ? /function\s+([A-Za-z_$][\w$]*)/.exec(a.texto.slice(0, 200))?.[1] : undefined;
          // Escrita en el lugar: su código es el del procedimiento (`protectedProcedure`).
          const enLinea = anon || ES_FUNCION.test(a.texto);
          usos.push({ ...reg(f, fnNombre ?? (anon ? nombre : n!), lineaDe(f, a.pos), "grupo"), ...(enLinea ? { simbolo: `${f.archivo}#${nombre}` } : {}) });
        }
      }
      out.set(nombre, { base: c.base.split(".").pop()!, usos });
    }
  }
  return out;
}

interface Segmento {
  nombre: string;
  args: Arg[];
  pos: number;
}
/** Una cadena `base.seg(…).seg(…)` desde `desde` (sobre el texto sin textos). */
function cadena(f: Fuente, desde: number): { base: string; segmentos: Segmento[]; fin: number } | null {
  const b = /^([A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*?)(?=\s*\.\s*[A-Za-z_$][\w$]*\s*\()/.exec(f.t.slice(desde, desde + 400));
  if (!b) return null;
  let k = desde + b[0].length;
  const segmentos: Segmento[] = [];
  for (;;) {
    const s = /^\s*\.\s*([A-Za-z_$][\w$]*)\s*(?:<[^>()]*>)?\s*\(/.exec(f.t.slice(k, k + 200));
    if (!s) break;
    const abre = k + s[0].length - 1;
    const { args, cierre } = argumentos(f, abre);
    segmentos.push({ nombre: s[1]!, args, pos: k + s[0].indexOf(s[1]!) });
    k = cierre + 1;
  }
  return segmentos.length ? { base: b[1]!.replace(/\s+/g, ""), segmentos, fin: k } : null;
}

/** La envoltura propia de una ruta de JS/TS en la línea de su declaración. */
function rutaJs(f: Fuente, linea: number, procs: Map<string, Procedimiento>, soloTrpc = false): Registro[] {
  const out: Registro[] = [];
  const ini = posDeLinea(f, linea);
  const ventana = f.t.slice(ini, posDeLinea(f, linea + 3));
  // tRPC: `x = protectedProcedure.input(schema).mutation(executeService(fn))`.
  const tr = /\b([A-Za-z_$][\w$]*)(?=\s*\.\s*(?:use|input|output|meta|query|mutation|subscription)\s*\()/g;
  for (const m of ventana.matchAll(tr)) {
    if (!procs.has(m[1]!) && !/procedure$/i.test(m[1]!)) continue;
    const c = cadena(f, ini + m.index!);
    if (!c) continue;
    const base: Registro[] = [];
    const vistos = new Set<string>();
    for (let p = procs.get(m[1]!); p && !vistos.has(p.base); p = procs.get(p.base)) {
      vistos.add(p.base);
      base.unshift(...p.usos);
    }
    out.push(...base);
    for (const s of c.segmentos) {
      if (s.nombre === "use") for (const a of s.args) out.push(reg(f, nombreDeExpresion(a.texto) ?? "(anonymous)", lineaDe(f, a.pos), "ruta"));
      else if (s.nombre === "input" && s.args[0]) {
        // `.input(Schema)` nombra el esquema; `.input(z.object({…}))` o una expresión, "input".
        const n = /^[A-Za-z_$][\w$]*/.exec(s.args[0].texto)?.[0];
        const conNombre = n && n !== "z" && /^[A-Za-z_$][\w$]*(?:\.[\w$]+\(\))*$/.test(s.args[0].texto.replace(/\s+/g, ""));
        out.push(reg(f, conNombre ? n! : "input", lineaDe(f, s.args[0].pos), "ruta", conNombre ? {} : { sinSimbolo: true }, "validacion"));
      } else if (/^(?:query|mutation|subscription)$/.test(s.nombre) && s.args[0]) out.push(...envoltorioDeHandler(f, s.args[0]));
    }
    return out;
  }
  // Express / Koa / Hono / Fastify: `router.get("/x", mw1, mw2, handler)`; Fastify `{ preHandler: [a, b] }`. Solo en
  // la línea donde se registra la ruta: en la del handler, `this.service.get(Number(id))` no es un registro (dec. 295).
  if (soloTrpc) return out;
  // `this.patients.get(Number(id))` en el cuerpo de un handler de Nest no es un registro: el receptor viene de otro miembro.
  const r = [...ventana.matchAll(new RegExp(LLAMADA_RUTA.source, "g"))].find((x) => !/[.\w$]\s*\.\s*$/.test(ventana.slice(0, x.index!)));
  if (!r) return out;
  const { args } = argumentos(f, ini + r.index + r[0].length - 1);
  const resto = /^['"`]/.test(args[0]?.texto ?? "") ? args.slice(1) : args;
  resto.forEach((a, i) => {
    const t = tDe(f, a);
    if (t.startsWith("{")) {
      for (const h of a.texto.matchAll(/\b(onRequest|preParsing|preValidation|preHandler|beforeHandler)\s*:\s*/g)) {
        const p = a.pos + h.index! + h[0].length;
        const v = f.t[p] === "[" ? argumentos(f, p).args : [{ texto: f.sc.slice(p).split(/[,}\n]/)[0]!.trim(), pos: p }];
        for (const x of v) {
          const n = nombreDeExpresion(x.texto);
          if (n) out.push(reg(f, n, lineaDe(f, x.pos), "ruta"));
        }
      }
      return;
    }
    if (i === resto.length - 1) {
      out.push(...envoltorioDeHandler(f, a));
      return;
    }
    for (const n of nombresDeLista(f, a)) if (n.nombre) out.push(reg(f, n.nombre, n.linea, "ruta"));
  });
  return out;
}

/** `asyncHandler(fn)`, `executeService(this.svc.x.bind(this.svc))`, `auth(log(h))`: los que envuelven al handler. */
function envoltorioDeHandler(f: Fuente, a: Arg): Registro[] {
  const out: Registro[] = [];
  let actual: Arg | undefined = a;
  for (let i = 0; actual && i < 5; i++) {
    const m = /^([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)?)\s*\(/.exec(tDe(f, actual));
    if (!m || /\.bind$|^(?:async|function|new)$/.test(m[1]!)) break;
    const { args } = argumentos(f, actual.pos + m[0].length - 1);
    const dentro: Arg | undefined = args[0];
    // Solo si lo de adentro es una función (una referencia, un bind, otra llamada que envuelve o una flecha).
    if (!dentro || !(/^[A-Za-z_$][\w$.]*$/.test(dentro.texto) || /\.bind\s*\(/.test(dentro.texto) || ANONIMA.test(dentro.texto) || /^[A-Za-z_$][\w$.]*\s*\(/.test(dentro.texto))) break;
    out.push(reg(f, m[1]!, lineaDe(f, actual.pos), "ruta"));
    actual = /^[A-Za-z_$][\w$.]*\s*\(/.test(dentro.texto) && !/\.bind\s*\(/.test(dentro.texto) ? dentro : undefined;
  }
  return out;
}

// ---------- decoradores, anotaciones y atributos (Nest, Python, Spring, ASP.NET, PHP)

interface Decorador {
  nombre: string;
  args: Arg[];
  linea: number;
}

/** Línea donde empieza la declaración (método o clase) a la que se refiere la línea `l` (que puede ser su decorador). */
function declaracionDesde(f: Fuente, l: number): number {
  const esDeco = (s: string) => /^\s*(?:@|#\[|\[(?!\s*\])[A-Za-z])/.test(s);
  let d = l;
  // Bajar por decoradores (y sus líneas de continuación) hasta la declaración.
  for (let i = 0; i < 40 && d < f.inicios.length; i++) {
    const s = textoDeLinea(f, d);
    if (!s.trim()) {
      d++;
      continue;
    }
    if (!esDeco(s)) break;
    // Un decorador de varias líneas: saltar hasta donde cierra.
    const p = posDeLinea(f, d) + s.search(/[@#[]/);
    const abre = f.t.slice(p).search(/[(\]\n]/);
    if (abre >= 0 && f.t[p + abre] === "(") d = lineaDe(f, cerrar(f.t, p + abre)) + 1;
    else d++;
  }
  return d;
}

/** Los decoradores que preceden a la declaración de la línea `d`. */
function decoradoresDe(f: Fuente, d: number): Decorador[] {
  const fin = posDeLinea(f, d);
  // Hacia atrás, hasta un `;`, `{` o `}` de primer nivel (C-like) o una línea que no es decorador (Python).
  let k = fin - 1, prof = 0;
  for (; k >= 0; k--) {
    const c = f.t[k]!;
    // Una `}` de primer nivel cierra el miembro anterior (`ver() { … }`): sus decoradores no son de este.
    if (prof === 0 && c === "}") break;
    if (CIERRA.includes(c)) prof++;
    else if (ABRE.includes(c)) {
      if (prof === 0) break;
      prof--;
    } else if (prof === 0 && (c === ";" || c === "}")) break;
    else if (prof === 0 && c === "\n" && k + 1 < fin) {
      const sig = f.t.slice(k + 1, f.t.indexOf("\n", k + 1) >>> 0 || undefined).trim();
      if (sig && !/^(?:@|#\[|\[)/.test(sig) && !(f.eco !== "python" && /^(?:\)|\]|,|\w+\s*[=:(]|['"])/.test(sig)) && !/^(?:export|public|private|protected|internal|static|async|override|abstract|final|default|def|fun|func)\b/.test(sig)) break;
      if (f.eco === "python" && sig && !sig.startsWith("@") && !/^[\])},]/.test(sig)) break;
    }
  }
  const region = k + 1;
  const out: Decorador[] = [];
  const re = f.eco === "dotnet" ? /\[\s*([A-Za-z_][\w.]*)/g : f.eco === "php" ? /#\[\s*\\?([A-Za-z_][\w\\]*)/g : /@([A-Za-z_][\w.]*)/g;
  re.lastIndex = region;
  for (let m = re.exec(f.t); m && m.index < fin; m = re.exec(f.t)) {
    let i = m.index + m[0].length;
    const nombres: Array<{ n: string; i: number }> = [{ n: m[1]!, i }];
    // C#: `[Authorize, ValidateAntiForgeryToken]`; PHP: `#[A, B]`.
    if (f.eco === "dotnet" || f.eco === "php") {
      const cierre = cerrar(f.t, m.index + (f.eco === "php" ? 1 : 0));
      if (cierre > 0) {
        const dentro = f.t.slice(i, cierre);
        let prof2 = 0, desde = 0;
        const partes: Array<{ s: string; o: number }> = [];
        for (let j = 0; j <= dentro.length; j++) {
          const c = dentro[j];
          if (j === dentro.length || (c === "," && prof2 === 0)) {
            partes.push({ s: dentro.slice(desde, j), o: desde });
            desde = j + 1;
          } else if (c && ABRE.includes(c)) prof2++;
          else if (c && CIERRA.includes(c)) prof2--;
        }
        for (const p of partes.slice(1)) {
          const n = /^\s*\\?([A-Za-z_][\w.\\]*)/.exec(p.s);
          if (n) nombres.push({ n: n[1]!, i: i + p.o + n[0].length });
        }
        re.lastIndex = cierre + 1;
      }
    }
    for (const { n, i: j } of nombres) {
      const abre = /^\s*\(/.exec(f.t.slice(j, j + 50));
      const args = abre ? argumentos(f, j + abre[0].length - 1).args : [];
      out.push({ nombre: n.split(/[.\\]/).pop()!.replace(/Attribute$/, ""), args, linea: lineaDe(f, m.index) });
    }
    void i;
  }
  return out;
}

/** Decoradores que envuelven por definición, con su rol; el resto solo si el nombre dice un rol. */
const DECORADORES_ENVOLTURA: Record<string, RolEnvoltura | "args"> = {
  UseGuards: "guarda",
  UseInterceptors: "args",
  UsePipes: "validacion",
  UseFilters: "manejo_errores",
  Authorize: "guarda",
  ServiceFilter: "args",
  TypeFilter: "args",
  Middleware: "args",
  PreAuthorize: "guarda",
  PostAuthorize: "guarda",
  Secured: "guarda",
  RolesAllowed: "guarda",
  IsGranted: "guarda",
  Transactional: "transaccion",
  Cacheable: "cache",
  method_decorator: "args",
  permission_classes: "args",
  authentication_classes: "args",
  throttle_classes: "args",
};
/** Decoradores que no envuelven aunque su nombre lo parezca (mapeo de rutas, documentación, inyección). */
const NO_ENVUELVE = /^(?:Get|Post|Put|Patch|Delete|Head|Options|All|Http\w+|Route|Controller|ApiController|RestController|RequestMapping|\w+Mapping|ApiOperation|ApiResponse|ApiTags|ApiBearerAuth|ApiBody|ApiParam|ApiQuery|Operation|Parameter|Body|Param|Query|Headers|Req|Res|Inject|Injectable|Module|Override|ResponseStatus|HttpCode|Header|Produces\w*|Consumes|From\w+|Tags|Summary|Description|Deprecated|property|staticmethod|classmethod|abstractmethod|dataclass|app|router|bp|blueprint|api_view|csrf_exempt|AllowAnonymous|Public|SkipAuth|Valid|Validated|Schema|Field|Column|Entity|Table|Id|Autowired|Component|Service|Repository|Configuration|Bean|Value|Data|Getter|Setter|Builder|NoArgsConstructor|AllArgsConstructor|RequiredArgsConstructor|Slf4j|Log4j2?|Logger|Serializable|JsonProperty|JsonIgnore|Expose|Exclude|Type|Transform|IsString|IsNumber|IsOptional|IsInt|IsEmail|IsNotEmpty|IsBoolean|IsArray|IsEnum|IsDate|ValidateNested|Min|Max|Length|MinLength|MaxLength|Matches)$/;

/** Las envolturas de una lista de decoradores, en orden. */
function deDecoradores(f: Fuente, ds: Decorador[], alcance: AlcanceEnvoltura): Registro[] {
  const out: Registro[] = [];
  for (const d of ds) {
    // Python: `@app.get(…)`/`@router.post(…, dependencies=[Depends(x)])` es la ruta; sus dependencias envuelven.
    if (f.eco === "python") {
      for (const a of d.args) {
        const dep = /^dependencies\s*=\s*/.exec(a.texto);
        if (!dep) continue;
        const p = a.pos + dep[0].length;
        if (f.t[p] === "[") for (const x of argumentos(f, p).args) {
          const n = nombreDeExpresion(x.texto);
          if (n) out.push(reg(f, n, lineaDe(f, x.pos), alcance, {}, rolDeEnvoltura(n, "guarda")));
        }
      }
    }
    const fijo = DECORADORES_ENVOLTURA[d.nombre];
    if (fijo === "args") {
      for (const a of d.args) {
        if (/^\w+\s*=/.test(a.texto) && !/^(?:typeof|new)\b/.test(a.texto)) continue;
        for (const n of nombresDeLista(f, a)) if (n.nombre) out.push(reg(f, n.nombre, n.linea, alcance, {}, d.nombre === "UseInterceptors" ? rolDeEnvoltura(n.nombre) : rolDeEnvoltura(n.nombre, d.nombre.endsWith("classes") ? (d.nombre.startsWith("throttle") ? "limite" : "guarda") : "middleware")));
      }
      continue;
    }
    if (fijo) {
      // `@UseGuards(A, B)`: una por argumento; `@PreAuthorize("hasRole('X')")`, `[Authorize(Roles = "x")]`: una.
      const porArg = d.nombre.startsWith("Use");
      if (porArg) for (const a of d.args) {
        const n = nombreDeExpresion(a.texto);
        if (n) out.push(reg(f, n, lineaDe(f, a.pos), alcance, {}, fijo === "guarda" ? rolDeEnvoltura(n, "guarda") : fijo));
      }
      else out.push(reg(f, d.nombre, d.linea, alcance, {}, fijo));
      continue;
    }
    if (NO_ENVUELVE.test(d.nombre)) continue;
    const rol = rolDeEnvoltura(d.nombre, "middleware");
    // Uno propio: cuenta si su nombre dice un rol, o si es un filtro/middleware/interceptor por nombre.
    if (rol !== "middleware" || /(?:Filter|Middleware|Interceptor|Guard)$/.test(d.nombre)) out.push(reg(f, d.nombre, d.linea, alcance, {}, rol));
  }
  return out;
}

/** La clase que contiene la línea `l` y la línea de su declaración. */
function claseQueContiene(f: Fuente, l: number): { linea: number; fin: number; nombre: string; base?: string } | null {
  let mejor: { linea: number; fin: number; nombre: string; base?: string } | null = null;
  if (f.eco === "python" || f.eco === "ruby") {
    const sangria = (s: string) => /^[ \t]*/.exec(s)![0].length;
    const sl = sangria(textoDeLinea(f, l));
    for (let i = l - 1; i >= 1; i--) {
      const s = textoDeLinea(f, i);
      const m = f.eco === "python" ? /^([ \t]*)class\s+(\w+)\s*(?:\(([^)]*)\))?/.exec(s) : /^([ \t]*)class\s+([\w:]+)\s*(?:<\s*([\w:]+))?/.exec(s);
      if (m && m[1]!.length < sl) return { linea: i, fin: f.inicios.length, nombre: m[2]!, ...(m[3] ? { base: m[3].trim() } : {}) };
    }
    return null;
  }
  for (const m of f.t.matchAll(/\b(?:class|interface|object)\s+([A-Za-z_]\w*)[^{;]*\{/g)) {
    const abre = m.index! + m[0].length - 1;
    const cierre = cerrar(f.t, abre);
    const desde = lineaDe(f, m.index!), hasta = lineaDe(f, cierre);
    if (desde <= l && hasta >= l && (!mejor || desde > mejor.linea)) mejor = { linea: desde, fin: hasta, nombre: m[1]! };
  }
  return mejor;
}

/** Envoltura de decoradores del método (en la línea `l` o el que le sigue) y de su clase. */
function decoradoresDeEndpoint(f: Fuente, l: number, quitaGuarda: (marca: string, g: Registro) => boolean = () => true): { clase: Registro[]; ruta: Registro[]; publico: string | null } {
  const d = declaracionDesde(f, l);
  const ruta = deDecoradores(f, decoradoresDe(f, d), "ruta");
  // Parámetros del método: `Depends(x)` / `Security(x)` (FastAPI), `@Valid` (Spring).
  const firmaFin = (() => {
    const p = posDeLinea(f, d);
    const abre = f.t.indexOf("(", p);
    return abre >= 0 && abre - p < 300 ? cerrar(f.t, abre) : -1;
  })();
  if (firmaFin > 0) {
    const firma = f.sc.slice(posDeLinea(f, d), firmaFin);
    for (const m of firma.matchAll(/\b(?:Depends|Security)\s*\(\s*([\w.]+)/g)) {
      const rol = rolDeEnvoltura(m[1]!, /^Security/.test(m[0]) ? "guarda" : "middleware");
      ruta.push(reg(f, m[1]!.split(".").pop()!, lineaDe(f, posDeLinea(f, d) + m.index!), "ruta", rol === "middleware" ? { proveedor: true } : {}, rol));
    }
    if (f.eco === "jvm" && /@Valid(?:ated)?\b/.test(firma)) ruta.push(reg(f, "Valid", d, "ruta", {}, "validacion"));
  }
  const c = claseQueContiene(f, d);
  let clase: Registro[] = [];
  if (c) {
    clase = deDecoradores(f, decoradoresDe(f, c.linea), "clase");
    // DRF: `permission_classes = [IsAuthenticated]` en el cuerpo de la clase.
    if (f.eco === "python") {
      // Todo el cuerpo de la clase (por sangría), aunque la lista vaya después de los métodos.
      const py = clasePyEn(f, c.linea);
      const base = posDeLinea(f, c.linea);
      const cuerpo = f.sc.slice(base, py && py.fin < f.inicios.length ? posDeLinea(f, py.fin + 1) : f.sc.length);
      for (const m of cuerpo.matchAll(/^[ \t]*(permission_classes|authentication_classes|throttle_classes)\s*=\s*[[(]([^\])]*)[\])]/gm)) {
        const l = lineaDe(f, base + m.index! + m[0].indexOf(m[1]!));
        // La autenticación solo registra quién es; los permisos exigen; el throttling limita.
        for (const n of m[2]!.split(",").map((s) => s.trim()).filter(Boolean)) clase.push(reg(f, n.split(".").pop()!, l, "clase", {}, m[1]!.startsWith("throttle") ? "limite" : m[1]!.startsWith("authentication") ? "middleware" : rolDeEnvoltura(n, "guarda")));
      }
    }
  }
  // `[AllowAnonymous]`, `@Public()`, `@PermitAll`, `AllowAny` (DRF) en el método o en su clase: el endpoint es público.
  // Saca las guardas de la clase y también las globales y de grupo (`APP_GUARD`, `UseAuthorization`), que leen esa marca.
  const publico = [...decoradoresDe(f, d), ...ruta, ...(c ? [...decoradoresDe(f, c.linea), ...clase] : [])].find((x) => PUBLICO.test(x.nombre))?.nombre ?? null;
  ruta.splice(0, ruta.length, ...ruta.filter((r) => !PUBLICO.test(r.nombre)));
  clase = clase.filter((r) => !PUBLICO.test(r.nombre) && !(publico && r.rol === "guarda" && quitaGuarda(publico, r)));
  return { clase, ruta, publico };
}

/** Cuerpo (texto sin comentarios) de la función, constante o clase del repo con ese nombre, hasta la siguiente de nivel superior. */
function cuerpoDeNombre(nombre: string, fuentes: Fuente[]): string | null {
  const n = nombre.replace(/[^\w$]/g, "");
  if (!n) return null;
  const re = new RegExp(`(?:^|\\n)[ \\t]*(?:export\\s+)?(?:default\\s+)?(?:async\\s+)?(?:function\\s*\\*?\\s*${n}\\b|(?:const|let|var)\\s+${n}\\s*[=:]|class\\s+${n}\\b|def\\s+${n}\\s*\\()`);
  for (const f of fuentes) {
    const m = re.exec(f.sc);
    if (!m) continue;
    const desde = m.index + m[0].length;
    const sig = /\n(?:export\s+|async\s+)*(?:function|const|let|var|class|def)\s/.exec(f.sc.slice(desde));
    return f.sc.slice(m.index, sig ? desde + sig.index : undefined);
  }
  return null;
}
/** ¿El código de esa pieza rechaza pedidos? (responde 401/403 o lanza una excepción de autenticación o permisos). */
const RECHAZA = /\b(?:401|403|Unauthori[sz]ed\w*|Forbidden\w*|HTTP_40[13]\w*|NotAuthenticated|AuthenticationFailed|PermissionDenied|AuthenticationError)\b/;
function rechazaPedido(nombre: string, fuentes: Fuente[]): boolean {
  const c = cuerpoDeNombre(nombre, fuentes);
  return !!c && RECHAZA.test(c);
}
/**
 * Nest: ¿el guard lee la metadata que pone la marca de público? La marca del repo es `SetMetadata(CLAVE, …)` (directo o
 * dentro de `applyDecorators`); el guard la lee si su código nombra esa clave. Sin la definición de alguno de los dos
 * en el repo no se puede confirmar: el guard sigue (dec. 279).
 */
function leeMarcaPublica(marca: string, guard: string, fuentes: Fuente[]): boolean {
  const def = cuerpoDeNombre(marca, fuentes);
  const clave = def ? /SetMetadata\s*\(\s*([\w$.]+|'[^']*'|"[^"]*")/.exec(def)?.[1] : undefined;
  const cuerpo = cuerpoDeNombre(guard, fuentes);
  if (!clave || !cuerpo) return false;
  return /^['"]/.test(clave) ? cuerpo.includes(clave.slice(1, -1)) : new RegExp(`\\b${clave.split(".").pop()!.replace(/\$/g, "\\$")}\\b`).test(cuerpo);
}
/** `jwt({…}).unless({ path: ["/login", /^\\/public/, { url: "/x", methods: ["GET"] }] })`: lo que deja afuera. */
function exclusionesUnless(texto: string): Array<{ ruta: string | RegExp; metodos?: string[] }> | null {
  const i = texto.search(/\.unless\s*\(/);
  if (i < 0) return null;
  const arg = texto.slice(i);
  const out: Array<{ ruta: string | RegExp; metodos?: string[] }> = [];
  for (const m of arg.matchAll(/\{\s*url\s*:\s*(['"`])(\/[^'"`]*)\1\s*,\s*methods?\s*:\s*\[([^\]]*)\]/g)) out.push({ ruta: m[2]!, metodos: [...m[3]!.matchAll(/['"](\w+)['"]/g)].map((x) => x[1]!.toUpperCase()) });
  const sinObjetos = arg.replace(/\{\s*url\s*:[^}]*\}/g, "");
  for (const m of sinObjetos.matchAll(/(['"`])(\/[^'"`]*)\1/g)) out.push({ ruta: m[2]! });
  const sinTextos = sinObjetos.replace(/(['"`])(?:\\.|(?!\1)[^\\])*\1/g, '""');
  for (const m of sinTextos.matchAll(/(?<![\w)\]])\/((?:\\.|[^/\n])+)\/([gimsuy]*)/g)) {
    try {
      out.push({ ruta: new RegExp(m[1]!, m[2]!.replace("g", "")) });
    } catch {
      /* no es una expresión regular */
    }
  }
  return out.length ? out : null;
}

/** Marcas de endpoint público: quien las pone dice que no se exige identidad. */
const PUBLICO = /^(?:AllowAnonymous|AllowAny|Public|IsPublic|SkipAuth|SkipAuthorization|PermitAll|NoAuth|Anonymous)$/;

// ---------- PHP (Laravel, Symfony)

function registrosPhp(f: Fuente): Registro[] {
  const out: Registro[] = [];
  const middlewares = (a: Arg) => nombresDeLista(f, a).flatMap((n) => (n.nombre ? [{ ...n, nombre: n.nombre }] : []));
  // Grupos: `Route::middleware([...])->group(function () { … })`, `Route::group(['middleware' => 'auth'], function () { … })`.
  for (const m of f.t.matchAll(/Route\s*::\s*(middleware|group|prefix|controller|name|domain)\s*\(/g)) {
    // Recorre la cadena hasta `->group(`.
    let k = m.index! + m[0].length - 1;
    const nombres: Array<{ nombre: string; linea: number }> = [];
    let seg = m[1]!;
    let cuerpo: [number, number] | null = null;
    for (let i = 0; i < 8; i++) {
      const { args, cierre } = argumentos(f, k);
      if (seg === "middleware") for (const a of args) nombres.push(...middlewares(a));
      if (seg === "group") {
        const arr = args.find((a) => tDe(f, a).startsWith("["));
        if (arr) for (const x of argumentos(f, arr.pos).args) {
          const mw = /^['"]middleware['"]\s*=>\s*/.exec(x.texto);
          if (mw) nombres.push(...middlewares({ texto: x.texto.slice(mw[0].length), pos: x.pos + mw[0].length }));
        }
        const fn = args.find((a) => /^(?:static\s+)?function\b|^fn\b/.test(a.texto));
        if (fn) {
          const llave = f.t.indexOf("{", fn.pos);
          const fin = llave >= 0 ? cerrar(f.t, llave) : -1;
          if (fin > 0) cuerpo = [lineaDe(f, llave), lineaDe(f, fin)];
        }
        break;
      }
      const sig = /^\s*->\s*(\w+)\s*\(/.exec(f.t.slice(cierre + 1, cierre + 100));
      if (!sig) break;
      seg = sig[1]!;
      k = cierre + 1 + sig[0].length - 1;
    }
    if (cuerpo) for (const n of nombres) out.push(reg(f, n.nombre, n.linea, "grupo", { rango: cuerpo }));
  }
  // Kernel (Laravel ≤10): `$middleware = [...]` global; `$middlewareGroups = ['web' => [...], 'api' => [...]]`.
  for (const m of f.t.matchAll(/\$(middleware|middlewareGroups)\s*=\s*\[/g)) {
    const { args } = argumentos(f, m.index! + m[0].length - 1);
    if (m[1] === "middleware") {
      for (const a of args) for (const n of middlewares(a)) out.push(reg(f, n.nombre, n.linea, "global"));
    } else {
      for (const a of args) {
        const g = /^['"](\w+)['"]\s*=>\s*/.exec(a.texto);
        if (!g) continue;
        const inner = f.t.indexOf("[", a.pos + g[0].length - 1);
        if (inner < 0) continue;
        for (const x of argumentos(f, inner).args) for (const n of middlewares(x)) out.push(reg(f, n.nombre, n.linea, "global", { receptor: `routes/${g[1]}.php` }));
      }
    }
  }
  // Laravel 11: bootstrap/app.php `$middleware->append(X::class)` / `->prepend(…)` / `->web(append: [...])`.
  for (const m of f.t.matchAll(/\$middleware\s*->\s*(append|prepend|use|web|api)\s*\(/g)) {
    const { args } = argumentos(f, m.index! + m[0].length - 1);
    for (const a of args) {
      const v = a.texto.replace(/^\w+\s*:\s*/, "");
      const off = a.texto.length - v.length;
      for (const n of middlewares({ texto: v, pos: a.pos + off })) out.push(reg(f, n.nombre, n.linea, "global", /web|api/.test(m[1]!) ? { receptor: `routes/${m[1]}.php` } : {}));
    }
  }
  return out;
}

function rutaPhp(f: Fuente, linea: number): Registro[] {
  const out: Registro[] = [];
  const ini = posDeLinea(f, linea);
  const fin = f.t.indexOf(";", ini);
  const tramo = f.t.slice(ini, fin < 0 ? undefined : fin);
  for (const m of tramo.matchAll(/->\s*(middleware|withoutMiddleware|can)\s*\(/g)) {
    const { args } = argumentos(f, ini + m.index! + m[0].length - 1);
    for (const a of args) {
      for (const n of nombresDeLista(f, a)) {
        if (!n.nombre) continue;
        if (m[1] === "can") out.push(reg(f, `can:${n.nombre}`, n.linea, "ruta", {}, "guarda"));
        else out.push(reg(f, n.nombre, n.linea, "ruta", m[1] === "withoutMiddleware" ? { quita: true } : {}));
      }
    }
  }
  return out;
}

/** La acción y la fuente del controlador de Laravel que atiende un endpoint: el método en esa línea, o el de la ruta. */
function accionLaravel(fh: Fuente | undefined, linea: number, fd: Fuente | undefined, lineaDecl: number, todo: Map<string, Fuente>): { f: Fuente; linea: number; accion: string } | null {
  if (fh) {
    const d = declaracionDesde(fh, linea);
    const m = /\bfunction\s+&?\s*(\w+)\s*\(/.exec(textoDeLinea(fh, d));
    if (m) return { f: fh, linea: d, accion: m[1]! };
  }
  if (!fd) return null;
  // `[PostController::class, 'store']` o `'PostController@store'` en la declaración de la ruta.
  const s = fd.sc.slice(posDeLinea(fd, lineaDecl), Math.max(fd.sc.indexOf(";", posDeLinea(fd, lineaDecl)), posDeLinea(fd, lineaDecl + 1)));
  const r = /\[\s*\\?([\w\\]+)::class\s*,\s*['"](\w+)['"]/.exec(s) ?? /['"]\\?([\w\\]+)@(\w+)['"]/.exec(s);
  if (!r) return null;
  const clase = r[1]!.split("\\").pop()!;
  for (const f of todo.values()) {
    if (f.eco !== "php") continue;
    const c = new RegExp(`\\bclass\\s+${clase}\\b`).exec(f.t);
    if (!c) continue;
    const m = new RegExp(`\\bfunction\\s+&?\\s*${r[2]}\\s*\\(`).exec(f.t.slice(c.index));
    if (m) return { f, linea: lineaDe(f, c.index + m.index), accion: r[2]! };
  }
  return null;
}

/**
 * Laravel: el middleware que declara el controlador para sus acciones (alcance `clase`), respetando `only`/`except`:
 * `$this->middleware('auth')->only(['store'])` en el constructor (Laravel ≤10) y `public static function middleware()`
 * con `new Middleware('x', only: [...], except: [...])` (Laravel 11, `HasMiddleware`).
 */
function middlewareDeControlador(f: Fuente, linea: number, accion: string): Registro[] {
  const c = claseQueContiene(f, linea);
  if (!c) return [];
  const desde = posDeLinea(f, c.linea);
  const hasta = c.fin < f.inicios.length ? posDeLinea(f, c.fin + 1) : f.t.length;
  const clase = f.t.slice(desde, hasta);
  const out: Registro[] = [];
  const lista = (a: Arg | undefined) => (a ? nombresDeLista(f, a).flatMap((n) => (n.nombre ? [n.nombre] : [])) : undefined);
  const aplica = (solo?: string[], excepto?: string[]) => (!solo || solo.includes(accion)) && !excepto?.includes(accion);
  const cuerpoDe = (re: RegExp): [number, number] | null => {
    const m = re.exec(clase);
    if (!m) return null;
    const abre = desde + m.index + m[0].length - 1;
    const cierre = cerrar(f.t, abre);
    return cierre < 0 ? null : [abre, cierre];
  };
  const agregar = (a: Arg, solo?: string[], excepto?: string[]) => {
    if (!aplica(solo, excepto)) return;
    for (const n of nombresDeLista(f, a)) {
      const enLinea = !n.nombre;
      out.push(reg(f, n.nombre ?? "(anonymous)", n.linea, "clase", { ...(solo ? { solo } : {}), ...(excepto ? { excepto } : {}), ...(enLinea ? { enLinea: true as const } : {}) }));
    }
  };
  // Constructor: `$this->middleware(x)->only(…)->except(…)`.
  const ctor = cuerpoDe(/\bfunction\s+__construct\s*\([^)]*\)[^{;]*\{/);
  if (ctor) {
    for (const m of f.t.slice(ctor[0], ctor[1]).matchAll(/\$this\s*->\s*middleware\s*\(/g)) {
      const { args, cierre } = argumentos(f, ctor[0] + m.index! + m[0].length - 1);
      let solo: string[] | undefined, excepto: string[] | undefined;
      for (let k = cierre + 1; ; ) {
        const s = /^\s*->\s*(only|except)\s*\(/.exec(f.t.slice(k, k + 100));
        if (!s) break;
        const sub = argumentos(f, k + s[0].length - 1);
        const nombres = sub.args.flatMap((a) => lista(a) ?? []);
        if (s[1] === "only") solo = nombres;
        else excepto = nombres;
        k = sub.cierre + 1;
      }
      for (const a of args) agregar(a, solo, excepto);
    }
  }
  // Laravel 11: `public static function middleware(): array { return ['auth', new Middleware('log', only: [...])]; }`.
  const est = cuerpoDe(/\bstatic\s+function\s+middleware\s*\(\s*\)[^{;]*\{/);
  if (est) {
    const ret = /\breturn\s*\[/.exec(f.t.slice(est[0], est[1]));
    if (ret) {
      for (const a of argumentos(f, est[0] + ret.index + ret[0].length - 1).args) {
        const nuevo = /^new\s+\\?(?:[\w\\]*\\)?Middleware\s*\(/.exec(tDe(f, a));
        if (!nuevo) {
          agregar(a);
          continue;
        }
        const sub = argumentos(f, a.pos + nuevo[0].length - 1).args;
        const nombrado = (k: string) => {
          const x = sub.find((y) => new RegExp(`^${k}\\s*:(?!:)`).test(y.texto));
          if (!x) return undefined;
          const off = /^\w+\s*:\s*/.exec(x.texto)![0].length;
          return lista({ texto: x.texto.slice(off), pos: x.pos + off });
        };
        const primero = sub.find((y) => !/^\w+\s*:(?!:)/.test(y.texto));
        if (primero) agregar(primero, nombrado("only"), nombrado("except"));
      }
    }
  }
  return out;
}

// ---------- Python (Django, Flask, FastAPI)

function registrosPython(f: Fuente): Registro[] {
  const out: Registro[] = [];
  // Django: `MIDDLEWARE = [ "x.y.Z", … ]`.
  for (const m of f.t.matchAll(/^MIDDLEWARE(?:_CLASSES)?\s*[+]?=\s*[[(]/gm)) {
    for (const a of argumentos(f, m.index! + m[0].length - 1).args) {
      const n = nombreDeExpresion(a.texto);
      if (n) out.push(reg(f, n.split(".").pop()!, lineaDe(f, a.pos), "global"));
    }
  }
  // FastAPI/Starlette: `app.add_middleware(X, …)`; `@app.middleware("http")`; Flask `@app.before_request`.
  for (const m of f.t.matchAll(/\b(\w+)\s*\.\s*add_middleware\s*\(/g)) {
    const a = argumentos(f, m.index! + m[0].length - 1).args[0];
    const n = a && nombreDeExpresion(a.texto);
    if (n) out.push(reg(f, n.split(".").pop()!, lineaDe(f, a.pos), ES_APP.test(m[1]!) ? "global" : "grupo", ES_APP.test(m[1]!) ? {} : { receptor: m[1]! }));
  }
  for (const m of f.t.matchAll(/^[ \t]*@(\w+)\s*\.\s*(middleware|before_request|before_app_request)\b[^\n]*\n(?:[ \t]*@[^\n]*\n)*[ \t]*(?:async\s+)?def\s+(\w+)/gm)) {
    const global = ES_APP.test(m[1]!) || m[2] === "before_app_request";
    out.push(reg(f, m[3]!, lineaDe(f, m.index! + m[0].lastIndexOf("def")), global ? "global" : "grupo", global ? {} : { receptor: m[1]! }));
  }
  // DRF: `REST_FRAMEWORK = { "DEFAULT_PERMISSION_CLASSES": [...], … }` (o `dict(DEFAULT_…=[...])`) en settings: las
  // clases por defecto de las vistas de DRF. Los permisos exigen (guarda; `AllowAny` es público y no entra), la
  // autenticación solo registra quién es (middleware) y el throttling limita.
  for (const m of f.t.matchAll(/^REST_FRAMEWORK\s*=\s*(?:dict\s*\(|\{)/gm)) {
    for (const a of argumentos(f, m.index! + m[0].length - 1).args) {
      const k = /^(?:['"](DEFAULT_(PERMISSION|AUTHENTICATION|THROTTLE)_CLASSES)['"]\s*:|(DEFAULT_(PERMISSION|AUTHENTICATION|THROTTLE)_CLASSES)\s*=)\s*/.exec(a.texto);
      if (!k) continue;
      const tipo = (k[2] ?? k[4])!.toLowerCase() as TipoDrf;
      const p = a.pos + k[0].length;
      const valores = f.t[p] === "[" || f.t[p] === "(" ? argumentos(f, p).args : [];
      for (const x of valores) {
        const n = nombreDeExpresion(x.texto)?.split(".").pop();
        if (!n || PUBLICO.test(n)) continue;
        const rol: RolEnvoltura = tipo === "permission" ? rolDeEnvoltura(n, "guarda") : tipo === "throttle" ? "limite" : "middleware";
        out.push(reg(f, n, lineaDe(f, x.pos), "global", { drf: tipo }, rol));
      }
    }
  }
  // `router = APIRouter(dependencies=[Depends(x)])` / `app = FastAPI(dependencies=[...])`.
  for (const m of f.t.matchAll(/^(\w+)\s*=\s*(?:fastapi\.)?(APIRouter|FastAPI)\s*\(/gm)) {
    for (const a of argumentos(f, m.index! + m[0].length - 1).args) {
      const dep = /^dependencies\s*=\s*/.exec(a.texto);
      if (!dep || f.t[a.pos + dep[0].length] !== "[") continue;
      for (const x of argumentos(f, a.pos + dep[0].length).args) {
        const n = nombreDeExpresion(x.texto);
        if (n) out.push(reg(f, n, lineaDe(f, x.pos), m[2] === "FastAPI" ? "global" : "grupo", m[2] === "FastAPI" ? {} : { receptor: m[1]! }, rolDeEnvoltura(n, "guarda")));
      }
    }
  }
  return out;
}

/** Una clase de Python: su línea, la última de su cuerpo (por sangría) y sus bases. */
interface ClasePy {
  f: Fuente;
  linea: number;
  fin: number;
  bases: string[];
}
function clasePyEn(f: Fuente, linea: number): ClasePy | null {
  const m = /^([ \t]*)class\s+\w+\s*(?:\(([^)]*)\))?/.exec(textoDeLinea(f, linea));
  if (!m) return null;
  let fin = linea;
  for (let i = linea + 1; i <= f.inicios.length; i++) {
    const s = textoDeLinea(f, i);
    if (!s.trim()) continue;
    if (/^[ \t]*/.exec(s)![0].length <= m[1]!.length) break;
    fin = i;
  }
  return { f, linea, fin, bases: (m[2] ?? "").split(",").map((b) => b.trim().split(".").pop()!).filter((b) => b && !/=/.test(b)) };
}

/** Clases de DRF: las del framework por su nombre (`APIView`, `GenericAPIView`, `ModelViewSet`, `ListAPIView`…). */
const CLASE_DRF = /^(?:\w*APIView|\w*ViewSet|ViewSetMixin)$/;
const DECLARA_DRF = /^[ \t]+(permission|authentication|throttle)_classes\s*(?::[^=\n]+)?=/gm;

/**
 * ¿El endpoint lo atiende una vista de DRF? (una función con `@api_view` o una clase que hereda, directo o por clases
 * del repo, de `APIView`/`ViewSet`). Devuelve qué listas declara la vista (o una clase del repo de la que hereda), que
 * reemplazan a las de `REST_FRAMEWORK`, y las envolturas que trae de esas clases padre.
 */
function vistaDrf(f: Fuente, linea: number, fuentes: Fuente[]): { declara: Set<TipoDrf>; heredadas: Registro[] } | null {
  const d = declaracionDesde(f, linea);
  const declara = new Set<TipoDrf>();
  const heredadas: Registro[] = [];
  if (decoradoresDe(f, d).some((x) => x.nombre === "api_view")) {
    for (const x of decoradoresDe(f, d)) if (/^(?:permission|authentication|throttle)_classes$/.test(x.nombre)) declara.add(x.nombre.replace(/_classes$/, "") as TipoDrf);
    return { declara, heredadas };
  }
  const propia = clasePyEn(f, d) ?? (() => {
    const c = claseQueContiene(f, d);
    return c ? clasePyEn(f, c.linea) : null;
  })();
  if (!propia) return null;
  // Las clases del repo por nombre, para seguir la herencia (`class Base(APIView)` en otro archivo).
  const delRepo = (nombre: string): ClasePy | null => {
    for (const x of fuentes) {
      if (x.eco !== "python") continue;
      const m = new RegExp(`^[ \\t]*class\\s+${nombre}\\b`, "m").exec(x.t);
      if (m) return clasePyEn(x, lineaDe(x, m.index + m[0].indexOf("class")));
    }
    return null;
  };
  let esDrf = false;
  const vistas = new Set<string>();
  const pendientes: Array<{ c: ClasePy; propia: boolean }> = [{ c: propia, propia: true }];
  while (pendientes.length) {
    const { c, propia: esPropia } = pendientes.shift()!;
    const clave = `${c.f.archivo}:${c.linea}`;
    if (vistas.has(clave)) continue;
    vistas.add(clave);
    const cuerpo = c.f.sc.slice(posDeLinea(c.f, c.linea + 1), c.fin < c.f.inicios.length ? posDeLinea(c.f, c.fin + 1) : c.f.sc.length);
    for (const m of cuerpo.matchAll(DECLARA_DRF)) {
      const tipo = m[1] as TipoDrf;
      if (declara.has(tipo) && !esPropia) continue;
      declara.add(tipo);
      // Las de la vista misma ya las lee `decoradoresDeEndpoint`; las de una clase padre del repo se suman acá.
      if (esPropia) continue;
      const desde = posDeLinea(c.f, c.linea + 1) + m.index! + m[0].length;
      const lista = /^\s*[[(]([^\])]*)[\])]/.exec(c.f.sc.slice(desde));
      for (const n of (lista?.[1] ?? "").split(",").map((x) => x.trim()).filter(Boolean)) {
        const nombre = n.split(".").pop()!;
        if (PUBLICO.test(nombre)) continue;
        heredadas.push(reg(c.f, nombre, lineaDe(c.f, desde), "clase", {}, tipo === "throttle" ? "limite" : tipo === "authentication" ? "middleware" : rolDeEnvoltura(nombre, "guarda")));
      }
    }
    for (const b of c.bases) {
      if (CLASE_DRF.test(b)) esDrf = true;
      const padre = delRepo(b);
      if (padre) pendientes.push({ c: padre, propia: false });
    }
  }
  return esDrf ? { declara, heredadas } : null;
}

// ---------- JVM (Spring)

function registrosJvm(f: Fuente): Registro[] {
  const out: Registro[] = [];
  // Filtros de servlet e interceptores: una clase que los implementa (con @Component/@Configuration o registrada).
  for (const m of f.t.matchAll(/\bclass\s+(\w+)[^{]*?\b(?:extends|implements|:)\s+[^{]*?\b(OncePerRequestFilter|GenericFilterBean|Filter|HandlerInterceptor|HandlerInterceptorAdapter|WebFilter|AbstractAuthenticationProcessingFilter)\b/g)) {
    if (m[2] === "Filter" && !/import\s+(?:javax|jakarta)\.servlet\.(?:\*|Filter)\b/.test(f.t + f.sc)) continue;
    const nombre = m[1]!;
    // Un interceptor registrado con rutas: `registry.addInterceptor(new X()).addPathPatterns("/api/**")` (en otra clase: se busca al juntar).
    out.push(reg(f, nombre, lineaDe(f, m.index!), "global", {}, rolDeEnvoltura(nombre, "middleware")));
  }
  for (const m of f.t.matchAll(/@(RestControllerAdvice|ControllerAdvice)\b[^]*?\bclass\s+(\w+)/g)) out.push(reg(f, m[2]!, lineaDe(f, m.index!), "global", {}, "manejo_errores"));
  // Spring Security: la cadena exige identidad solo en las rutas que sus reglas protegen (`authenticated()`,
  // `hasRole(…)`…); las de `permitAll()` y las que ninguna regla decide no llevan guarda (queda como middleware).
  for (const m of f.t.matchAll(/\b(?:SecurityFilterChain|SecurityWebFilterChain)\s+(\w+)\s*\(/g)) {
    const reglas = reglasSpring(f, m.index! + m[0].length - 1);
    out.push(reg(f, m[1]!, lineaDe(f, m.index!), "global", { porRuta: (metodo, ruta) => (reglas(metodo, ruta) === "exige" ? "guarda" : "middleware") }, "middleware"));
  }
  return out;
}

/** Patrón de Ant/Spring (`/public/**`, `/users/*`, `/a/{id}`) como expresión sobre la ruta del endpoint. */
function patronAnt(p: string): RegExp {
  const cuerpo = p
    .replace(/\/\*\*$/, "\u0000")
    .split(/(\*\*|\*|\{[^}]*\}|\u0000)/)
    .map((x) => (x === "**" ? ".*" : x === "*" ? "[^/]*" : x === "\u0000" ? "(?:/.*)?" : /^\{.*\}$/.test(x) ? "[^/]+" : x.replace(/[.+?^$()|[\]\\]/g, "\\$&")))
    .join("");
  return new RegExp(`^${cuerpo}/?$`);
}

/**
 * Reglas de autorización de un `SecurityFilterChain` en orden (gana la primera que coincide, como en Spring), y la de
 * `anyRequest()`/`anyExchange()`. Devuelve qué decide para un endpoint: `permite`, `exige` o `null` si ninguna dice.
 */
function reglasSpring(f: Fuente, abreParams: number): (metodo: string, ruta: string) => "permite" | "exige" | null {
  const finParams = cerrar(f.t, abreParams);
  const abre = finParams < 0 ? -1 : f.t.indexOf("{", finParams);
  const cierre = abre < 0 ? -1 : cerrar(f.t, abre);
  if (cierre < 0) return () => null;
  const cuerpo = f.t.slice(abre, cierre);
  const EXIGE = /^(?:authenticated|fullyAuthenticated|hasRole|hasAnyRole|hasAuthority|hasAnyAuthority|access|denyAll|hasIpAddress|rememberMe)$/;
  // `desconocida`: los patrones no son textos (una constante, un arreglo): esa regla puede o no decidir la ruta.
  const reglas: Array<{ metodo?: string; patrones: RegExp[]; permite: boolean; desconocida?: true }> = [];
  let resto: boolean | null = null;
  const decision = (verbo: string): boolean | null => (verbo === "permitAll" ? true : EXIGE.test(verbo) ? false : null);
  for (const m of cuerpo.matchAll(/\b(requestMatchers|antMatchers|mvcMatchers|pathMatchers|regexMatchers|anyRequest|anyExchange)\s*\(/g)) {
    const pos = abre + m.index! + m[0].length - 1;
    const { args, cierre: c } = argumentos(f, pos);
    const verbo = /^\s*\.\s*(\w+)\s*\(/.exec(f.t.slice(c + 1, c + 80))?.[1];
    const d = verbo ? decision(verbo) : null;
    if (d === null) continue;
    if (m[1] === "anyRequest" || m[1] === "anyExchange") {
      if (resto === null) resto = d;
      continue;
    }
    const metodo = args.map((a) => /^HttpMethod\.(\w+)$/.exec(a.texto)?.[1]).find(Boolean);
    const patrones = args.flatMap((a) => {
      const t = /^"([^"]*)"$/.exec(a.texto)?.[1];
      if (t === undefined) return [];
      try {
        return [m[1] === "regexMatchers" ? new RegExp(`^${t.replace(/\\\\/g, "\\")}$`) : patronAnt(t)];
      } catch {
        return [];
      }
    });
    const sinTexto = args.some((a) => !/^"[^"]*"$/.test(a.texto) && !/^HttpMethod\.\w+$/.test(a.texto));
    reglas.push({ ...(metodo ? { metodo } : {}), patrones: patrones.length ? patrones : sinTexto ? [] : [/.*/], permite: d, ...(sinTexto ? { desconocida: true as const } : {}) });
  }
  // DSL de Kotlin: `authorize("/public/**", permitAll)`, `authorize(HttpMethod.GET, "/x", authenticated)`, `authorize(anyRequest, authenticated)`.
  for (const m of f.sc.slice(abre, cierre).matchAll(/\bauthorize\s*\(\s*(?:HttpMethod\.(\w+)\s*,\s*)?(?:"([^"]*)"|(anyRequest|anyExchange))\s*,\s*(\w+)/g)) {
    const d = decision(m[4]!);
    if (d === null) continue;
    if (m[3]) {
      if (resto === null) resto = d;
    } else reglas.push({ ...(m[1] ? { metodo: m[1] } : {}), patrones: [patronAnt(m[2]!)], permite: d });
  }
  const decidir = (i: number, metodo: string, ruta: string): "permite" | "exige" | null => {
    for (; i < reglas.length; i++) {
      const r = reglas[i]!;
      if (r.metodo && r.metodo !== metodo) continue;
      if (r.patrones.some((p) => p.test(ruta))) return r.permite ? "permite" : "exige";
      // Una regla que no se puede leer decide o deja pasar a las siguientes: solo se afirma si da igual.
      if (r.desconocida) {
        const siguiente = decidir(i + 1, metodo, ruta);
        return siguiente === (r.permite ? "permite" : "exige") ? siguiente : null;
      }
    }
    return resto === null ? null : resto ? "permite" : "exige";
  };
  return (metodo, ruta) => decidir(0, metodo, ruta);
}

/** Rutas de `addInterceptor(new X()).addPathPatterns("/a/**")` en cualquier fuente JVM: X → prefijos. */
function patronesDeInterceptores(fuentes: Fuente[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const f of fuentes) {
    if (f.eco !== "jvm") continue;
    for (const m of f.t.matchAll(/addInterceptor\s*\(/g)) {
      const { args, cierre } = argumentos(f, m.index! + m[0].length - 1);
      const n = args[0] && nombreDeExpresion(args[0].texto);
      const p = /^\s*\.\s*addPathPatterns\s*\(/.exec(f.t.slice(cierre + 1, cierre + 80));
      if (n && p) out.set(n, prefijosDe(argumentos(f, cierre + 1 + p[0].length - 1).args));
    }
  }
  return out;
}

// ---------- .NET (ASP.NET Core)

const NO_ENVUELVE_NET = /^(?:Routing|Endpoints|StaticFiles|DefaultFiles|FileServer|Swagger|SwaggerUI|SpaStaticFiles|Spa|ReDoc|WebSockets|Hsts|HttpsRedirection|DeveloperExceptionPage|Https|Mvc|MvcWithDefaultRoute|Blazor\w*|Antiforgery|PathBase|Status\w+|Welcome\w*|Directory\w*)$/;
function registrosDotnet(f: Fuente): Registro[] {
  const out: Registro[] = [];
  for (const m of f.t.matchAll(/\b(\w+)\s*\.\s*Use([A-Z]\w*)\s*(?:<\s*([\w.]+)\s*>)?\s*\(/g)) {
    if (!ES_APP.test(m[1]!) && !/^(?:app|application|webApp)$/i.test(m[1]!)) continue;
    const nombre = m[2] === "Middleware" && m[3] ? m[3].split(".").pop()! : m[2]!;
    if (m[2] !== "Middleware" && NO_ENVUELVE_NET.test(nombre)) continue;
    // `UseAuthentication` solo identifica al usuario; `UseAuthorization` exige algo solo en los endpoints con
    // `[Authorize]`/`RequireAuthorization` (que salen aparte) o si hay una política por defecto (`FallbackPolicy`).
    const rol =
      nombre === "Authentication" ? "middleware" : nombre === "Authorization" ? (/\bFallbackPolicy\s*=/.test(f.sc) ? "guarda" : "middleware") : rolDeEnvoltura(nombre, "middleware");
    out.push(reg(f, nombre, lineaDe(f, m.index!), "global", {}, rol));
  }
  // Filtros globales: `options.Filters.Add<X>()` / `Filters.Add(new X())` / `Filters.Add(typeof(X))`.
  for (const m of f.t.matchAll(/\bFilters\s*\.\s*Add(?:Service)?\s*(?:<\s*([\w.]+)\s*>)?\s*\(/g)) {
    const a = argumentos(f, m.index! + m[0].length - 1).args[0];
    const n = m[1]?.split(".").pop() ?? (a ? nombreDeExpresion(a.texto) : null);
    if (n) out.push(reg(f, n, lineaDe(f, m.index!), "global", {}, rolDeEnvoltura(n)));
  }
  // Minimal API: `var g = app.MapGroup("/x").RequireAuthorization().AddEndpointFilter<F>()`.
  for (const m of f.t.matchAll(/\b(?:var\s+)?(\w+)\s*=\s*\w+\s*\.\s*MapGroup\s*\(/g)) {
    const { cierre } = argumentos(f, m.index! + m[0].length - 1);
    for (const r of cadenaNet(f, cierre + 1)) out.push({ ...r, alcance: "grupo", receptor: m[1]! });
  }
  return out;
}

/** `.RequireAuthorization()`, `.AddEndpointFilter<X>()`, `.RequireRateLimiting(…)`, `.RequireCors(…)` encadenados. */
function cadenaNet(f: Fuente, desde: number): Registro[] {
  const out: Registro[] = [];
  let k = desde;
  for (let i = 0; i < 12; i++) {
    const s = /^\s*\.\s*(\w+)\s*(?:<\s*([\w.]+)\s*>)?\s*\(/.exec(f.t.slice(k, k + 200));
    if (!s) break;
    const abre = k + s[0].length - 1;
    const { args, cierre } = argumentos(f, abre);
    const l = lineaDe(f, k + s[0].indexOf(s[1]!));
    if (s[1] === "RequireAuthorization") out.push(reg(f, "RequireAuthorization", l, "ruta", {}, "guarda"));
    else if (s[1] === "RequireRateLimiting") out.push(reg(f, "RequireRateLimiting", l, "ruta", {}, "limite"));
    else if (s[1] === "RequireCors") out.push(reg(f, "RequireCors", l, "ruta", {}, "cors"));
    else if (s[1] === "AddEndpointFilter" || s[1] === "AddEndpointFilterFactory") {
      const n = s[2]?.split(".").pop() ?? (args[0] ? nombreDeExpresion(args[0].texto) : null);
      out.push(reg(f, n ?? "(anonymous)", l, "ruta"));
    }
    k = cierre + 1;
  }
  return out;
}

// ---------- Go (gin, chi, echo, fiber, gorilla, net/http)

/** Una función de Go, con nombre o escrita en el lugar (`func(r chi.Router) { … }`), y el rango de llaves de su cuerpo. */
interface FuncionGo {
  pos: number;
  abre: number;
  cierre: number;
  literal: boolean;
  /** Literal: el nombre de su primer parámetro (`r` en `func(r chi.Router)`). */
  param: string | null;
}

/** Las funciones de una fuente de Go con cuerpo (no los tipos `func(…)` de una firma o un campo). */
function funcionesGo(f: Fuente): FuncionGo[] {
  const t = f.t;
  const out: FuncionGo[] = [];
  const blancos = (k: number) => {
    while (k < t.length && (t[k] === " " || t[k] === "\t")) k++;
    return k;
  };
  for (const m of t.matchAll(/\bfunc\b/g)) {
    let k = blancos(m.index! + 4);
    let params = -1;
    if (t[k] === "(") {
      params = k;
      const c = cerrar(t, k);
      if (c < 0) continue;
      k = blancos(c + 1);
    }
    // `func main(`, `func (h *H) Crear(`, `func Map[T any](`: con nombre. Sin nombre y con parámetros: literal.
    const nombre = /^[A-Za-z_]\w*(?=\s*[([])/.exec(t.slice(k, k + 200));
    const literal = !nombre;
    if (nombre) {
      k = blancos(k + nombre[0].length);
      if (t[k] === "[") {
        const c = cerrar(t, k);
        if (c < 0) continue;
        k = blancos(c + 1);
      }
      if (t[k] !== "(") continue;
      params = k;
      const c = cerrar(t, k);
      if (c < 0) continue;
      k = c + 1;
    } else if (params < 0) continue;
    // El cuerpo: la primera `{` de primer nivel en la misma línea, saltando los `interface{}`/`struct{}` del tipo de retorno.
    let abre = -1, prof = 0;
    for (let j = k; j < t.length && t[j] !== "\n"; j++) {
      const c = t[j]!;
      if (c === "(" || c === "[") prof++;
      else if (c === ")" || c === "]") {
        if (--prof < 0) break;
      } else if (c === "{" && prof === 0) {
        if (/\b(?:interface|struct)\s*$/.test(t.slice(k, j))) {
          const c2 = cerrar(t, j);
          if (c2 < 0) break;
          j = c2;
          continue;
        }
        abre = j;
        break;
      } else if (prof === 0 && (c === "=" || c === ";" || c === ",")) break;
    }
    if (abre < 0) continue;
    const cierre = cerrar(t, abre);
    if (cierre < 0) continue;
    const param = literal ? (/^\(\s*([A-Za-z_]\w*)\s+[^,)\s]/.exec(t.slice(params, params + 200))?.[1] ?? null) : null;
    out.push({ pos: m.index!, abre, cierre, literal, param });
  }
  return out;
}

/** La función más interna cuyo cuerpo contiene la posición. */
const funcionEn = (fs: FuncionGo[], pos: number): FuncionGo | null =>
  fs.reduce<FuncionGo | null>((mejor, x) => (x.abre < pos && pos < x.cierre && (!mejor || x.abre > mejor.abre) ? x : mejor), null);

/** Índice del que abre al que cierra en `i` (hacia atrás, sobre el texto sin textos), o -1. */
function abrirDesde(t: string, i: number): number {
  let prof = 0;
  for (let k = i; k >= 0; k--) {
    if (CIERRA.includes(t[k]!)) prof++;
    else if (ABRE.includes(t[k]!) && --prof === 0) return k;
  }
  return -1;
}

/** El `(` de la llamada de la que `pos` es argumento (si lo más cercano que abre es una llave, no es argumento): -1. */
function llamadaQueContiene(t: string, pos: number): number {
  let prof = 0;
  for (let k = pos - 1; k >= 0; k--) {
    const c = t[k]!;
    if (CIERRA.includes(c)) prof++;
    else if (ABRE.includes(c)) {
      if (prof === 0) return c === "(" ? k : -1;
      prof--;
    }
  }
  return -1;
}

/**
 * `r.With(a, b).Group(func(r chi.Router) { … })`: los argumentos de los `With` de la cadena que recibe la función
 * escrita en el lugar, que envuelven a lo que se declara en su cuerpo.
 */
function withDeLlamada(f: Fuente, fn: FuncionGo): Arg[] {
  const out: Arg[] = [];
  const primera = llamadaQueContiene(f.t, fn.pos);
  let k = primera;
  while (k > 0) {
    const antes = /\.\s*(\w+)\s*$/.exec(f.t.slice(Math.max(0, k - 200), k));
    if (!antes) break;
    const punto = k - antes[0].length;
    if (antes[1] === "With" && k !== primera) out.unshift(...argumentos(f, k).args);
    let j = punto - 1;
    while (j >= 0 && /\s/.test(f.t[j]!)) j--;
    if (f.t[j] !== ")") break;
    k = abrirDesde(f.t, j);
  }
  return out;
}

function registrosGo(f: Fuente): Registro[] {
  const out: Registro[] = [];
  const raices = new Set<string>();
  const fns = funcionesGo(f);
  // Alcance léxico: lo registrado dentro de una función vale hasta el fin de su cuerpo (desde la línea del registro).
  const hastaFin = (desde: number): Partial<Registro> => {
    const fn = funcionEn(fns, desde);
    return fn ? { rango: [lineaDe(f, desde), lineaDe(f, fn.cierre)] } : {};
  };
  for (const m of f.t.matchAll(/\b(\w+)\s*:?=\s*(gin\.(Default|New)|chi\.NewRouter|echo\.New|fiber\.New|mux\.NewRouter|http\.NewServeMux)\s*\(/g)) {
    raices.add(m[1]!);
    // gin.Default() trae Logger y Recovery.
    if (m[3] === "Default") {
      const l = lineaDe(f, m.index!);
      out.push(reg(f, "gin.Logger", l, "global", {}, "log"), reg(f, "gin.Recovery", l, "global", {}, "manejo_errores"));
    }
  }
  for (const m of f.t.matchAll(/\b(\w+)\s*\.\s*(Use|Pre|UseMiddleware)\s*\(/g)) {
    const receptor = m[1]!;
    // chi: `r.Group(func(r chi.Router) { r.Use(X); … })` / `r.Route("/x", func(r chi.Router) { … })`: el `r` de adentro
    // es el parámetro de la función, no el router raíz; `X` envuelve solo lo que se declara después en ese cuerpo (y en
    // sus funciones anidadas).
    const fn = funcionEn(fns, m.index!);
    const local = !!fn?.literal && fn.param === receptor;
    const global = !local && raices.has(receptor);
    for (const a of argumentos(f, m.index! + m[0].length - 1).args) {
      if (/^['"`]/.test(a.texto)) continue;
      const n = nombreDeExpresion(a.texto) ?? "(anonymous)";
      const extra: Partial<Registro> = local ? { rango: [lineaDe(f, m.index!), lineaDe(f, fn!.cierre)] } : global ? {} : { receptor, ...hastaFin(m.index!) };
      out.push(reg(f, n, lineaDe(f, a.pos), global ? "global" : "grupo", extra));
    }
  }
  // Grupos con middleware: `api := r.Group("/api", auth)` (gin, echo); chi `r.With(mw)` va por ruta.
  for (const m of f.t.matchAll(/\b(\w+)\s*:?=\s*\w+\s*\.\s*Group\s*\(/g)) {
    const { args } = argumentos(f, m.index! + m[0].length - 1);
    for (const a of args.slice(1)) {
      const n = nombreDeExpresion(a.texto);
      if (n) out.push(reg(f, n, lineaDe(f, a.pos), "grupo", { receptor: m[1]!, ...hastaFin(m.index!) }));
    }
  }
  // chi: `r.With(mw).Group(func(r chi.Router) { … })`: el middleware de `With` envuelve lo del cuerpo.
  for (const fn of fns) {
    if (!fn.literal) continue;
    for (const a of withDeLlamada(f, fn)) {
      const n = nombreDeExpresion(a.texto);
      if (n) out.push(reg(f, n, lineaDe(f, a.pos), "grupo", { rango: [lineaDe(f, fn.abre), lineaDe(f, fn.cierre)] }));
    }
  }
  return out;
}

function rutaGo(f: Fuente, linea: number): Registro[] {
  const out: Registro[] = [];
  const ini = posDeLinea(f, linea);
  const ventana = f.t.slice(ini, posDeLinea(f, linea + 2));
  const r = LLAMADA_RUTA.exec(ventana);
  if (!r) return out;
  // chi: `r.With(auth).Get(…)`.
  const antes = f.t.slice(ini, ini + r.index + r[0].length);
  for (const w of antes.matchAll(/\.\s*With\s*\(/g)) {
    for (const a of argumentos(f, ini + w.index! + w[0].length - 1).args) {
      const n = nombreDeExpresion(a.texto);
      if (n) out.push(reg(f, n, lineaDe(f, a.pos), "ruta"));
    }
  }
  const { args } = argumentos(f, ini + r.index + r[0].length - 1);
  const resto = /^['"`]/.test(args[0]?.texto ?? "") ? args.slice(1) : args;
  if (!resto.length) return out;
  // echo pone el middleware después del handler: `e.GET("/x", h, mw)`.
  const echo = /labstack\/echo/.test(f.sc);
  const mws = echo ? resto.slice(1) : resto.slice(0, -1);
  for (const a of mws) {
    const n = nombreDeExpresion(a.texto);
    if (n) out.push(reg(f, n, lineaDe(f, a.pos), "ruta"));
  }
  out.push(...envoltorioDeHandler(f, echo ? resto[0]! : resto[resto.length - 1]!));
  return out;
}

// ---------- Ruby (Rails)

function registrosRuby(f: Fuente, _todo: Map<string, Fuente>): Registro[] {
  const out: Registro[] = [];
  for (const m of f.sc.matchAll(/config\.middleware\.(?:use|insert_before|insert_after|insert)\s*\(?\s*(?:[\w:"']+\s*,\s*)?([A-Z][\w:]*)/g)) out.push(reg(f, m[1]!.split("::").pop()!, lineaDe(f, m.index!), "global"));
  return out;
}

/** `before_action :x, only: [:a]` de un controlador de Rails (y de sus padres en `app/controllers`). */
function accionesRails(f: Fuente, todo: Map<string, Fuente>, vistos = new Set<string>()): Registro[] {
  if (vistos.has(f.archivo)) return [];
  vistos.add(f.archivo);
  const out: Registro[] = [];
  const c = /^\s*class\s+([\w:]+)\s*<\s*([\w:]+)/m.exec(f.sc);
  if (c) {
    const padre = c[2]!.split("::").pop()!.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
    const dir = f.archivo.slice(0, f.archivo.lastIndexOf("/") + 1);
    const pf = todo.get(`${dir}${padre}.rb`) ?? [...todo.values()].find((x) => x.archivo.endsWith(`/controllers/${padre}.rb`));
    if (pf) out.push(...accionesRails(pf, todo, vistos));
  }
  const lista = (s: string | undefined) => (s ? [...s.matchAll(/:(\w+)|['"](\w+)['"]/g)].map((x) => (x[1] ?? x[2])!) : undefined);
  for (const m of f.sc.matchAll(/^\s*(skip_before_action|prepend_before_action|before_action|around_action|before_filter)\s+([^\n]+)/gm)) {
    const solo = lista(/\bonly:\s*(\[[^\]]*\]|:\w+)/.exec(m[2]!)?.[1]);
    const excepto = lista(/\bexcept:\s*(\[[^\]]*\]|:\w+)/.exec(m[2]!)?.[1]);
    for (const n of m[2]!.replace(/\b(?:only|except|if|unless|raise)\s*:.*$/, "").matchAll(/:(\w+[!?]?)/g)) {
      out.push(reg(f, n[1]!, lineaDe(f, m.index!), "clase", { ...(solo ? { solo } : {}), ...(excepto ? { excepto } : {}), ...(m[1] === "skip_before_action" ? { quita: true } : {}) }));
    }
  }
  return out;
}

// ------------------------------------------------------------------ juntar

const RANGO_ALCANCE: Record<AlcanceEnvoltura, number> = { global: 0, grupo: 1, clase: 2, ruta: 3 };
const empiezaCon = (ruta: string, prefijo: string) => prefijo === "/" || ruta === prefijo || ruta.startsWith(prefijo.endsWith("/") ? prefijo : `${prefijo}/`);

/** Receptor de la ruta declarada en la línea (`router` en `router.get(…)`), o null. */
function receptorEn(f: Fuente, linea: number): string | null {
  const r = LLAMADA_RUTA.exec(f.t.slice(posDeLinea(f, linea), posDeLinea(f, linea + 2)));
  if (r) return r[1]!;
  // Python: el decorador de la ruta (`@router.get(…)`) puede estar arriba de la línea del `def`.
  const py = [...f.t.slice(posDeLinea(f, Math.max(1, linea - 4)), posDeLinea(f, linea + 2)).matchAll(/@(\w+)\s*\.\s*(?:get|post|put|patch|delete|route|api_route)\s*\(/g)];
  return py.length ? py[py.length - 1]![1]! : null;
}

/** Acción de Rails de un endpoint: el método del controlador en esa línea, o el `to: "c#a"` / `resources` de routes.rb. */
function accionRails(f: Fuente, linea: number, ep: EndpointCrudo, todo: Map<string, Fuente>): { controlador: Fuente; accion: string } | null {
  if (/controllers\//.test(f.archivo)) {
    for (let i = linea; i >= 1; i--) {
      const d = /^\s*def\s+(\w+[!?]?)/.exec(textoDeLinea(f, i));
      if (d) return { controlador: f, accion: d[1]! };
    }
    return null;
  }
  const s = textoDeLinea(f, linea);
  const to = /(?:to:|=>)\s*['"]([\w/]+)#(\w+)['"]/.exec(s);
  const ctrl = (n: string) => [...todo.values()].find((x) => x.archivo.endsWith(`controllers/${n}_controller.rb`));
  if (to) {
    const c = ctrl(to[1]!);
    return c ? { controlador: c, accion: to[2]! } : null;
  }
  const rs = /^\s*resources?\s+:(\w+)/.exec(s);
  if (rs) {
    const c = ctrl(rs[1]!);
    const conId = /\{[^}]+\}$/.test(ep.ruta);
    const accion = ({ GET: conId ? "show" : "index", POST: "create", PUT: "update", PATCH: "update", DELETE: "destroy" } as Record<string, string>)[ep.metodo];
    return c && accion ? { controlador: c, accion } : null;
  }
  return null;
}

/**
 * Lee la envoltura de cada endpoint HTTP del repo y la deja en `envuelve` (en orden). `simbolos` resuelve el nombre de
 * una envoltura a un símbolo del repo (`archivo#Símbolo`) para que `impacto` y `quien_llama` lleguen desde el código.
 */
export function envolturasDelRepo(repo: RepoFuente, x: Extraccion): void {
  const eps = x.endpoints.filter((e) => tieneEnvolturaHttp(e.metodo));
  if (!eps.length) return;
  const paquetes = new Set(eps.map((e) => e.paquete));
  const ecos = new Set(eps.flatMap((e) => [e.archivo, e.declarado?.archivo ?? e.archivo].map(ecosistemaDeEnvoltura)).filter(Boolean));
  const todo = new Map<string, Fuente>();
  for (const a of repo.archivos) {
    const eco = ecosistemaDeEnvoltura(a);
    if (!eco || !ecos.has(eco) || !paquetes.has(paqueteDe(repo, a)) || /(?:^|\/)(?:node_modules|vendor|dist|build|__tests__|tests?|spec)\//.test(a) || /\.(?:test|spec|d)\.[cm]?[jt]sx?$/.test(a)) continue;
    const f = fuente(repo, a, eco);
    if (f) todo.set(a, f);
  }
  const fuentes = [...todo.values()];
  const registros = fuentes.flatMap((f) => registrosDe(f, todo));
  const procs = procedimientosTrpc(fuentes.filter((f) => f.eco === "js"));
  const patrones = patronesDeInterceptores(fuentes);
  for (const r of registros) if (patrones.has(r.nombre)) r.prefijos = patrones.get(r.nombre)!;
  const simbolo = indiceDeSimbolos(x.archivos);

  for (const ep of eps) {
    const decl = ep.declarado ?? { archivo: ep.archivo, linea: ep.linea };
    const fd = todo.get(decl.archivo), fh = todo.get(ep.archivo);
    const eco = ecosistemaDeEnvoltura(decl.archivo);
    const receptor = fd ? receptorEn(fd, decl.linea) : null;
    // DRF: las clases por defecto de `REST_FRAMEWORK` valen para las vistas de DRF que no declaran las suyas.
    const drf = fh?.eco === "python" && registros.some((r) => r.drf && r.paquete === ep.paquete) ? vistaDrf(fh, ep.linea, fuentes) : null;
    const lista: Registro[] = [];
    for (const r of registros) {
      if (r.paquete !== ep.paquete || r.eco !== eco) continue;
      if (r.alcance === "global") {
        if (r.drf && (!drf || drf.declara.has(r.drf))) continue;
        if (r.archivo === decl.archivo && r.linea > decl.linea && !r.receptor) continue;
        if (r.prefijos && !r.prefijos.some((p) => empiezaCon(ep.ruta, p))) continue;
        // express-jwt y similares: `.unless({ path: [...] })` deja afuera esas rutas.
        if (r.excluye?.some((x) => (!x.metodos || x.metodos.includes(ep.metodo)) && (typeof x.ruta === "string" ? normalizarRuta(x.ruta) === ep.ruta : x.ruta.test(ep.ruta)))) continue;
        // Grupo de Laravel por archivo de rutas (`api` → routes/api.php).
        if (r.receptor && !decl.archivo.endsWith(r.receptor)) continue;
        const rol = r.porRuta?.(ep.metodo, ep.ruta);
        lista.push(rol && rol !== r.rol ? { ...r, rol } : r);
      } else if (r.alcance === "grupo" && r.archivo === decl.archivo && (r.rango || r.receptor)) {
        // Un rango (el cuerpo de un grupo) y un receptor (el router del grupo): si están, los dos tienen que coincidir.
        const enRango = !r.rango || (decl.linea >= r.rango[0] && decl.linea <= r.rango[1]);
        const delReceptor = !r.receptor || (r.receptor === receptor && r.linea < decl.linea);
        if (enRango && delReceptor) lista.push(r);
      }
    }
    if (fd) {
      // tRPC: el procedimiento está en el handler (`x = protectedProcedure.input(…).mutation(…)`), no donde se monta.
      if (fd.eco === "js") lista.push(...rutaJs(fd, decl.linea, procs), ...(fh && fh !== fd ? rutaJs(fh, ep.linea, procs, true) : []));
      if (fd.eco === "php") {
        // El middleware que declara el controlador (constructor o `HasMiddleware`) para la acción que atiende.
        const a = accionLaravel(fh, ep.linea, fd, decl.linea, todo);
        if (a) lista.push(...middlewareDeControlador(a.f, a.linea, a.accion));
        lista.push(...rutaPhp(fd, decl.linea));
      }
      if (fd.eco === "go") lista.push(...rutaGo(fd, decl.linea));
      if (fd.eco === "dotnet") {
        const r = LLAMADA_RUTA.exec(fd.t.slice(posDeLinea(fd, decl.linea), posDeLinea(fd, decl.linea + 2)));
        if (r) lista.push(...cadenaNet(fd, argumentos(fd, posDeLinea(fd, decl.linea) + r.index + r[0].length - 1).cierre + 1));
      }
      if (fd.eco === "ruby") {
        const a = accionRails(fd, decl.linea, ep, todo);
        if (a) for (const r of accionesRails(a.controlador, todo)) if ((!r.solo || r.solo.includes(a.accion)) && !r.excepto?.includes(a.accion)) lista.push(r);
      }
    }
    // Decoradores, anotaciones y atributos del handler y de su clase (Nest, Python, Spring, ASP.NET, Symfony).
    if (fh && fh.eco !== "go" && fh.eco !== "ruby") {
      // En Nest, `@Public()` no es del framework: es metadata (`SetMetadata(CLAVE, true)`) que solo apaga un guard que
      // la lee (`reflector.getAllAndOverride(CLAVE, …)`). Se quita el guard solo si su código lee esa clave (dec. 279).
      // En ASP.NET, Spring y DRF la marca la respeta el framework.
      // `AllowAny` de DRF solo reemplaza los permisos de DRF (los por defecto ya no aplican porque la vista declara los
      // suyos): no apaga una guarda de Django que corre antes (un middleware que exige sesión).
      const quita =
        fh.eco === "js" ? (marca: string, g: Registro) => leeMarcaPublica(marca, g.nombre, fuentes) : fh.eco === "python" ? (marca: string, g: Registro) => marca !== "AllowAny" || g.alcance === "clase" || g.alcance === "ruta" : () => true;
      const d = decoradoresDeEndpoint(fh, ep.linea, quita);
      if (d.publico) for (let i = lista.length - 1; i >= 0; i--) if (lista[i]!.rol === "guarda" && quita(d.publico, lista[i]!)) lista.splice(i, 1);
      lista.push(...(drf?.heredadas.filter((r) => !(d.publico && r.rol === "guarda")) ?? []), ...d.clase, ...d.ruta);
    }
    // Lo que se quita (`skip_before_action`, `withoutMiddleware`) saca lo anterior con ese nombre.
    const cadena: Registro[] = [];
    for (const r of lista) {
      if (r.quita) {
        for (let i = cadena.length - 1; i >= 0; i--) if (cadena[i]!.nombre === r.nombre) cadena.splice(i, 1);
        continue;
      }
      if (!cadena.some((c) => c.nombre === r.nombre && c.archivo === r.archivo && c.linea === r.linea)) cadena.push(r);
    }
    cadena.sort((a, b) => RANGO_ALCANCE[a.alcance] - RANGO_ALCANCE[b.alcance] || (a.alcance === "global" ? a.archivo.localeCompare(b.archivo) : 0) || (a.archivo === b.archivo ? a.linea - b.linea : 0));
    if (!cadena.length) continue;
    // Un «usuario actual» (`currentUser`, `get_current_user`) es guarda solo si su código rechaza el pedido (401, 403,
    // una excepción de autenticación); si solo adjunta quién es, es middleware (dec. 279).
    // `svc: X = Depends(get_service)`: si la función no rechaza pedidos, es un proveedor de inyección (lo que el handler
    // recibe), no algo que envuelva al endpoint; si rechaza (401/403), es guarda (dec. 295, lo destapó el banco).
    for (let i = cadena.length - 1; i >= 0; i--) {
      const r = cadena[i]!;
      if (!r.proveedor) continue;
      if (rechazaPedido(r.nombre, fuentes)) cadena[i] = { ...r, rol: "guarda" };
      else cadena.splice(i, 1);
    }
    if (!cadena.length) continue;
    // Lo mismo para cualquier pieza del repo que el nombre no clasificó (`requireMember`, `onlyStaff`): si su código
    // responde 401/403 o lanza una excepción de autenticación, rechaza pedidos y es guarda (dec. 295).
    for (let i = 0; i < cadena.length; i++) {
      const r = cadena[i]!;
      if ((/current_?user/i.test(r.nombre) || r.rol === "middleware") && r.rol !== "guarda" && rechazaPedido(r.nombre, fuentes)) cadena[i] = { ...r, rol: "guarda" };
    }
    ep.envuelve = cadena.map((r) => {
      const s = r.simbolo ?? (r.sinSimbolo ? undefined : simbolo(r.enLinea ? "(anonymous)" : r.nombre, r.archivo, r.linea));
      return { nombre: r.nombre, rol: r.rol, alcance: r.alcance, archivo: r.archivo, linea: r.linea, ...(s ? { simbolo: s } : {}) };
    });
  }
}

/** Una ruta coincide con la de un extractor: igual, o con `*` al final como prefijo (`/api/*`). */
const rutaCoincide = (ruta: string, patron: string | undefined) => !patron || (patron.endsWith("*") ? empiezaCon(ruta, prefijoDeRuta(patron)) : ruta === patron);

/**
 * Aplica lo que declararon los extractores: suma sus envolturas (a los endpoints del paquete del archivo, o a los de
 * `metodo`/`ruta`) y quita las que pidieron sacar. Sin `alcance`, `ruta` si nombra una ruta exacta, `grupo` si es un
 * prefijo y `global` si no dice. Sin `rol`, por el nombre.
 */
export function aplicarEnvolturasDeExtractores(repo: RepoFuente, x: Extraccion): void {
  const e = x.envolturasExtractor;
  if (!e) return;
  for (const ep of x.endpoints) {
    if (!tieneEnvolturaHttp(ep.metodo)) continue;
    let lista = ep.envuelve ?? [];
    for (const q of e.quitar) if ((!q.metodo || q.metodo === ep.metodo) && rutaCoincide(ep.ruta, q.ruta)) lista = lista.filter((w) => w.nombre !== q.nombre);
    for (const a of e.agregar) {
      if ((a.metodo && a.metodo !== ep.metodo) || !rutaCoincide(ep.ruta, a.ruta) || (!a.ruta && !a.metodo && paqueteDe(repo, a.archivo) !== ep.paquete)) continue;
      if (lista.some((w) => w.nombre === a.nombre && w.archivo === a.archivo && w.linea === a.linea)) continue;
      const alcance = a.alcance ?? (a.ruta && !a.ruta.endsWith("*") ? "ruta" : a.ruta ? "grupo" : "global");
      lista = [...lista, { nombre: a.nombre, rol: a.rol ?? rolDeEnvoltura(a.nombre), alcance, archivo: a.archivo, linea: a.linea, ...(a.simbolo ? { simbolo: a.simbolo } : {}) }];
    }
    lista = lista.map((w, i) => ({ w, i })).sort((p, q) => RANGO_ALCANCE[p.w.alcance] - RANGO_ALCANCE[q.w.alcance] || p.i - q.i).map((p) => p.w);
    if (lista.length) ep.envuelve = lista;
    else delete ep.envuelve;
  }
  delete x.envolturasExtractor;
}

/**
 * Símbolo del repo de una envoltura por su nombre: en el mismo archivo, o único en el repo (función, clase, constante
 * o método por su nombre corto). Una anónima va al símbolo que la contiene (`initMiddlewares`, `protectedProcedure`).
 */
function indiceDeSimbolos(archivos: ArchivoCrudo[]): (nombre: string, archivo: string, linea: number) => string | undefined {
  const porNombre = new Map<string, string[]>();
  for (const a of archivos)
    for (const s of ES_TEST.test(a.ruta) ? [] : a.simbolos) {
      if (!/^(?:funcion|clase|constante|metodo|objeto|variable)$/.test(s.tipo)) continue;
      for (const k of new Set([s.nombre, s.nombre.split(".").pop()!])) (porNombre.get(k) ?? porNombre.set(k, []).get(k)!).push(`${a.ruta}#${s.nombre}`);
    }
  const porRuta = new Map(archivos.map((a) => [a.ruta, a]));
  return (nombre, archivo, linea) => {
    if (nombre === "(anonymous)") {
      const s = porRuta.get(archivo)?.simbolos.filter((x) => x.linea <= linea && (x.fin ?? x.linea) >= linea && x.tipo !== "clase").pop();
      return s ? `${archivo}#${s.nombre}` : undefined;
    }
    const corto = nombre.split(/[.:]/).pop()!.replace(/[!?]$/, "");
    const cs = porNombre.get(nombre) ?? porNombre.get(corto) ?? [];
    const mismo = cs.filter((c) => c.startsWith(`${archivo}#`));
    // Una clase gana a sus métodos (`AuthGuard` → la clase, no `AuthGuard.canActivate`).
    const elegir = (xs: string[]) => {
      const exactos = xs.filter((c) => c.slice(c.indexOf("#") + 1) === corto || c.slice(c.indexOf("#") + 1) === nombre);
      return exactos.length === 1 ? exactos[0] : xs.length === 1 ? xs[0] : undefined;
    };
    return elegir(mismo) ?? elegir(cs);
  };
}

const ES_TEST = /(?:^|\/)(?:__tests__|tests?|specs?|spec)\/|[._-](?:test|spec)s?\.\w+$|_test\.go$|Tests?\.(?:java|kt|cs)$/;

