import { readFileSync } from "node:fs";
import { METHODS_WITH_WRAPPER, normalizePath } from "@flowbrain/core";
import { join } from "node:path";
import { packageOf, type WrapperScope, type RawFile, type RawEndpoint, type Wrapper, type Extraction, type SourceRepo, type WrapperRole } from "./types.js";

/**
 * Endpoint wrapper (`wraps`): what runs before or around its handler (middleware, guards, interceptors, validation
 * pipes, filters, decorators) is neither a flow step nor a loose cross-cutting piece: it is the chain that wraps the
 * endpoint, in order (`cors → auth → validation → handler`). It is read from text, the same for every ecosystem, from
 * where it is registered:
 *
 * - **Global** (`scope: "global"`): what is registered on the application (`app.use`, `addHook`, `useGlobalGuards`,
 *   `APP_GUARD`, `consumer.apply`, Next `middleware.ts`, Django `MIDDLEWARE`, `add_middleware`, `before_request`,
 *   Laravel Kernel `$middleware`, Spring filters and interceptors, ASP.NET `app.Use…`, Go root-router `r.Use`, Rails
 *   `config.middleware.use`). It applies to the package's endpoints, except those declared earlier in the same file;
 *   with a prefix (`app.use("/api", …)`), only to routes that start with it.
 * - **Group** (`group`): that of a router or group (`router.use`, `r.Group("/x", mw)`, `Route::middleware()->group`,
 *   `APIRouter(dependencies=…)`, `MapGroup(…).RequireAuthorization()`, a tRPC base procedure such as
 *   `protectedProcedure = t.procedure.use(isAuthed)`): to that router's routes declared afterwards, or inside the
 *   group.
 * - **Class** (`class`): decorators or attributes of the controller class (`@UseGuards`, `[Authorize]`,
 *   `@PreAuthorize`), Rails `before_action`, DRF `permission_classes`.
 * - **Route** (`path`): that of the route itself (`router.get("/x", auth, h)`, `->middleware('auth')`, method
 *   decorators, `Depends(…)`, tRPC `.input(schema)`, a handler wrapper such as `asyncHandler(h)`).
 *
 * The chain order is global → group → class → route and, inside each, registration order. Decorators, annotations and
 * attributes only count if their role is recognized (or they wrap by definition, like `@UseGuards`): documentation or
 * mapping ones are not wrappers.
 */

/** By extension: the reader's ecosystem. Other languages are declared by an extractor (`wrapper` signal). */
const ECOSYSTEMS: Array<[RegExp, Ecosystem]> = [
  [/\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/, "js"],
  [/\.php$/, "php"],
  [/\.py$/, "python"],
  [/\.(java|kt|kts)$/, "jvm"],
  [/\.cs$/, "dotnet"],
  [/\.go$/, "go"],
  [/\.rb$/, "ruby"],
];
type Ecosystem = "js" | "php" | "python" | "jvm" | "dotnet" | "go" | "ruby";
export const wrapperEcosystem = (path: string): Ecosystem | null => ECOSYSTEMS.find(([r]) => r.test(path))?.[1] ?? null;

/** Entry methods that have an HTTP wrapper (a cron, an event or an rpc do not go through HTTP middleware). */
export const hasHttpWrapper = (method: string) => METHODS_WITH_WRAPPER.has(method.toUpperCase());

// ------------------------------------------------------------------ roles

/** Words (prefix of each part of the name) that state the role, in priority order. */
const WORDS_ROLE: Array<[WrapperRole, string[]]> = [
  ["error_handling", ["error", "exception", "rescue", "fault", "recover", "catch"]],
  // Before the guard: `loginLimiter` limits attempts, it does not require identity.
  ["limit", ["rate", "ratelimit", "limiter", "throttle", "throttler", "slowdown"]],
  ["guard", ["auth", "guard", "jwt", "token", "login", "admin", "permission", "role", "acl", "protect", "passport", "secured", "preauthorize", "postauthorize", "rolesallowed", "isgranted", "signed", "apikey", "verified", "requireuser", "expressjwt"]],
  ["validation", ["valid", "schema", "zod", "joi", "yup", "pipe", "sanitiz", "input", "celebrate", "dto"]],
  ["cors", ["cors"]],
  ["security", ["helmet", "security", "csrf", "xss", "hsts", "antiforgery", "securityheaders", "httpsredirect", "trustproxies", "trusthosts"]],
  ["log", ["log", "logger", "logging", "morgan", "pino", "winston", "trace", "tracing", "audit", "monitor", "metric", "telemetry", "sentry"]],
  ["parsing", ["bodyparser", "json", "urlencoded", "cookie", "cookies", "multipart", "multer", "formidable", "busboy", "upload", "parser"]],
  ["cache", ["cache", "cacheable", "etag", "outputcache", "responsecache"]],
  ["transaction", ["transaction", "transactional", "atomic", "unitofwork"]],
];

/**
 * Parts of a lowercase name: `isAuthed` → is, authed; `express.json` → express, json; `login_required` → login,
 * required.
 */
function partsOf(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((p) => p.toLowerCase());
}

/** A piece's role by its name (generic: words, not specific library names except the well-known ones). */
export function wrapperRole(name: string, byDefault: WrapperRole = "middleware"): WrapperRole {
  // `can:editar,post` (Laravel), `role:admin`, `permission:x`: an authorization with parameters.
  if (/^(?:can|ability|abilities|role|roles|permission|permissions|scope|scopes):/.test(name)) return "guard";
  // `author…` is not `auth…` (`authorLoader`); `authorize`/`authorization` are.
  const ps = partsOf(name).map((p) => (p.startsWith("author") && !/^authori[sz]/.test(p) ? `_${p}` : p));
  const along = ps.join("");
  for (const [role, words] of WORDS_ROLE) {
    if (!words.some((w) => ps.some((p) => p.startsWith(w)) || (w.length > 6 && along.includes(w)))) continue;
    // A guard rejects requests; something that only records who the user is (and lets everyone through) is not one.
    if (role === "guard" && registersIdentity(name, ps)) return byDefault === "guard" ? "middleware" : byDefault;
    return role;
  }
  return byDefault;
}

/**
 * Pieces that record identity without requiring it: they attach the user to the request if present (`request.user`) and
 * let everyone through. Django's and Starlette's `AuthenticationMiddleware`, ASP.NET's `UseAuthentication`,
 * `passport.initialize()` and `passport.session()`, or a name that says load or attach (`loadUser`, `attachUser`,
 * `optionalAuth`) without saying it requires (`require`, `ensure`, `only`, `protect`…).
 */
const IDENTITY_KNOWN = /^(?:passport\.(?:initialize|session)|AuthenticationMiddleware|Authentication|RemoteUserMiddleware|PersistentRemoteUserMiddleware|SessionAuthenticationMiddleware)$/;
const VERB_IDENTITY = new Set(["load", "loads", "attach", "attaches", "populate", "populates", "deserialize", "initialize", "init", "set", "optional", "maybe", "identify"]);
const VERB_REQUIRES = /^(?:require|required|requires|ensure|ensured|must|only|protect|protected|enforce|restrict|restricted|deny|block|check|verify|verified|validate|is|has|can|admin|role|roles|permission|permissions|authorize|authorized|authorization|login)$/;
export function registersIdentity(name: string, parts = partsOf(name)): boolean {
  if (IDENTITY_KNOWN.test(name)) return true;
  return parts.some((p) => VERB_IDENTITY.has(p)) && !parts.some((p) => VERB_REQUIRES.test(p));
}

// ------------------------------------------------------------------ text

interface Source {
  file: string;
  package: string;
  echo: Ecosystem;
  /** Original. */
  src: string;
  /** Without comments, with strings intact. */
  sc: string;
  /** Without comments or string contents (same length): to count parentheses and braces. */
  t: string;
  starts: number[];
}

/** Removes comments (and, with `clearTexts`, the contents of strings), keeping the same length. */
function clean(src: string, echo: Ecosystem, clearTexts: boolean): string {
  const out = src.split("");
  const hash = echo === "python" || echo === "ruby" || echo === "php";
  const slashes = echo !== "python" && echo !== "ruby";
  for (let i = 0; i < out.length; i++) {
    const c = src[i]!;
    if (slashes && c === "/" && src[i + 1] === "/") {
      while (i < out.length && src[i] !== "\n") out[i++] = " ";
      i--;
    } else if (slashes && c === "/" && src[i + 1] === "*") {
      while (i < out.length && !(src[i] === "*" && src[i + 1] === "/")) {
        if (src[i] !== "\n") out[i] = " ";
        i++;
      }
      if (i < out.length) out[i] = out[i + 1] = " ";
      i++;
    } else if (hash && c === "#" && !(echo === "php" && src[i + 1] === "[")) {
      while (i < out.length && src[i] !== "\n") out[i++] = " ";
      i--;
    } else if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < out.length && src[j] !== c && (c === "`" || src[j] !== "\n")) {
        if (src[j] === "\\" && c !== "`") {
          if (clearTexts) {
            if (src[j + 1] !== "\n") out[j + 1] = " ";
            out[j] = " ";
          }
          j += 2;
          continue;
        }
        if (clearTexts && src[j] !== "\n") out[j] = " ";
        j++;
      }
      i = j;
    }
  }
  return out.join("");
}

function source(repo: SourceRepo, file: string, echo: Ecosystem): Source | null {
  let src: string;
  try {
    src = readFileSync(join(repo.root, file), "utf8");
  } catch {
    return null;
  }
  const t = clean(src, echo, true);
  const starts = [0];
  for (let i = 0; i < src.length; i++) if (src[i] === "\n") starts.push(i + 1);
  return { file, package: packageOf(repo, file), echo, src, sc: clean(src, echo, false), t, starts };
}

const lineOf = (f: Source, pos: number) => {
  let item = 0, hi = f.starts.length - 1;
  while (item < hi) {
    const m = (item + hi + 1) >> 1;
    if (f.starts[m]! <= pos) item = m;
    else hi = m - 1;
  }
  return item + 1;
};
const linePos = (f: Source, l: number) => f.starts[Math.max(0, Math.min(f.starts.length - 1, l - 1))]!;
const lineText = (f: Source, l: number) => f.sc.slice(linePos(f, l), l < f.starts.length ? f.starts[l]! - 1 : f.sc.length);

const OPEN = "([{", CLOSE = ")]}";
/** Index of the closer matching the opener at `i` (over the string-less text), or -1. */
function close(t: string, i: number): number {
  let depth = 0;
  for (let k = i; k < t.length; k++) {
    if (OPEN.includes(t[k]!)) depth++;
    else if (CLOSE.includes(t[k]!) && --depth === 0) return k;
  }
  return -1;
}

interface Arg {
  text: string;
  pos: number;
}
/** Top-level arguments between `opens` and its closer, with the original text (without comments). */
function parseArguments(f: Source, opens: number): { args: Arg[]; closing: number } {
  const closing = close(f.t, opens);
  if (closing < 0) return { args: [], closing: opens };
  const args: Arg[] = [];
  let depth = 0, fromCommit = opens + 1;
  for (let k = opens + 1; k <= closing; k++) {
    const c = f.t[k]!;
    if (k === closing || (c === "," && depth === 0)) {
      const raw = f.sc.slice(fromCommit, k);
      const lead = raw.length - raw.trimStart().length;
      if (raw.trim()) args.push({ text: raw.trim(), pos: fromCommit + lead });
      fromCommit = k + 1;
    } else if (OPEN.includes(c)) depth++;
    else if (CLOSE.includes(c)) depth--;
  }
  return { args, closing };
}

/** `close` on an already split argument: the same relative indexes of the string-less text. */
const tOf = (f: Source, a: Arg) => f.t.slice(a.pos, a.pos + a.text.length);

/** A function written in place (named or not). */
const IS_FUNCTION = /^(?:async\s+)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|[A-Za-z_$][\w$]*\s*=>)/;
const ANONYMOUS = /^(?:async\s+)?(?:function\s*\*?\s*\(|\(|[A-Za-z_$][\w$]*\s*=>|fn\s*\(|func\s*\(|lambda\b|->|\{)/;

/**
 * The name of what is registered, from its expression: `async function isAuthed(…)` → isAuthed, `cors({…})` → cors,
 * `new AuthGuard()` → AuthGuard, `Auth::class` → Auth, `typeof(X)` → X, `'auth:sanctum'` → auth:sanctum,
 * `Depends(get_user)` → get_user, `this.auth.check` → auth.check. `null` if it is an anonymous function.
 */
export function expressionName(expr: string): string | null {
  let e = expr.trim().replace(/^await\s+/, "");
  const fn = /^(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/.exec(e);
  if (fn) return fn[1]!;
  if (ANONYMOUS.test(e)) return null;
  const text = /^(['"])([^'"]+)\1$/.exec(e);
  if (text) return text[2]!.split(/[\\]/).pop()!;
  const dep = /^(?:Depends|Security|Annotated\s*\[[^,]+,\s*Depends)\s*\(\s*([\w.]+)/.exec(e);
  if (dep) return dep[1]!.split(".").pop()!;
  const ty = /^typeof\s*\(\s*([\w.]+)\s*\)/.exec(e);
  if (ty) return ty[1]!.split(".").pop()!;
  const cls = /^\\?([\w\\]+)::class\b/.exec(e);
  if (cls) return cls[1]!.split("\\").pop()!;
  const fresh = /^new\s+([\w$.\\]+)/.exec(e);
  if (fresh) return fresh[1]!.split(/[.\\]/).pop()!;
  e = e.replace(/^(?:this|self|static|\$this)\s*(?:\.|->|::)\s*/, "");
  const id = /^([A-Za-z_$][\w$]*(?:\s*(?:\.|->|::)\s*[A-Za-z_$][\w$]*)*)/.exec(e);
  return id ? id[1]!.replace(/\s+/g, "").replace(/->|::/g, ".") : null;
}

// ------------------------------------------------------------------ registrations

/** A wrapper read, before knowing which endpoints it applies to. */
interface Registry {
  name: string;
  role: WrapperRole;
  file: string;
  line: number;
  scope: WrapperScope;
  package: string;
  echo: Ecosystem;
  /** Global with a route prefix: only routes that start with it. */
  prefixes?: string[];
  /** Routes it leaves out (express-jwt's `.unless({ path })`), with their methods if stated. */
  excludes?: Array<{ path: string | RegExp; methods?: string[] }>;
  /** Group: the receiver (router) whose routes it wraps, in the same file, declared afterwards. */
  receiver?: string;
  /** Group or class: line range (in the same file) whose routes it wraps. */
  range?: [number, number];
  /** Rails: only these actions (`only:`) or all but these (`except:`). */
  only?: string[];
  except?: string[];
  /** Repo symbol with the wrapper's code (`file#Symbol`), if known without searching by name. */
  symbol?: string;
  /** The role depends on the route (the rules of a `SecurityFilterChain`): the one it returns, for each endpoint. */
  byPath?: (method: string, path: string) => WrapperRole;
  /** A registration that removes (`skip_before_action`, `withoutMiddleware`, `[AllowAnonymous]` over a guard). */
  removes?: true;
  /**
   * A function written right there (`app.use(async function x(…) {…})`): its code is that of the symbol that contains
   * it.
   */
  inline?: true;
  /** `Depends(x)` in a handler parameter (FastAPI): it may be an injection provider and not a wrapper (dec. 295). */
  provider?: true;
  /** The name is not a symbol's (tRPC's `input`): it is not looked up. */
  noSymbol?: true;
  /** DRF default (`REST_FRAMEWORK`): only for DRF views that do not declare their own list of that kind. */
  drf?: DrfType;
}

type DrfType = "permission" | "authentication" | "throttle";

const IS_APP = /^(?:app|application|server|srv|fastify|instance|koa|hono|api|expressApp|httpServer|webApp|builder)$|App$/;
/** `.use(` receivers that are not HTTP middleware (library plugins). */
const NO_HTTP = /^(?:passport|chai|i18n|i18next|React|Vue|vue|pinia|mongoose|sinon|nock|dayjs|moment|marked|md|remark|unified|rehype|showdown|axios|Handlebars|nunjucks|ajv|t|trpc|z|yup|joi|io|socket|bot|client|program|cli|yargs)$/;
/** What is mounted with `.use` and does not wrap (a router, a child app, static files, the tRPC/GraphQL adapter). */
const IS_MOUNT = /(?:^|\.)(?:Router|router|routes?|Routes?|static|serveStatic|createExpressMiddleware|createHTTPHandler|createHTTPServer|graphqlHTTP|expressMiddleware|serve|setup|swaggerUi|apolloServer|getMiddleware|applyMiddleware)\b|(?:Router|Routes?|Controller|Module)$|^(?:router|routes|api|v\d+|app)$/;

/** Reads the wrappers of a source. */
function registrationsOf(f: Source, allSources: Map<string, Source>): Registry[] {
  switch (f.echo) {
    case "js":
      return jsRegistrations(f);
    case "php":
      return phpRegistrations(f);
    case "python":
      return pythonRegistrations(f);
    case "jvm":
      return jvmRegistrations(f);
    case "dotnet":
      return dotnetRegistrations(f);
    case "go":
      return goRegistrations(f);
    case "ruby":
      return rubyRegistrations(f, allSources);
  }
}

const reg = (f: Source, name: string, line: number, scope: WrapperScope, extra: Partial<Registry> = {}, role?: WrapperRole): Registry => ({
  name,
  role: role ?? wrapperRole(name),
  file: f.file,
  line,
  scope,
  package: f.package,
  echo: f.echo,
  ...extra,
});

/** Route prefixes from the strings of an argument list (`"/api"`, `'/admin/**'` → `/admin`). */
function prefixesOf(args: Arg[]): string[] {
  return args.flatMap((a) => {
    const m = /^(['"`])(\/[^'"`]*)\1$/.exec(a.text);
    return m ? [pathPrefix(m[2]!)] : [];
  });
}
/** `/api/:path*` → `/api`, `/admin/**` → `/admin`, `/(.*)` → `/`. */
const pathPrefix = (r: string) => r.replace(/[:{(*[].*$/, "").replace(/\/+$/, "") || "/";

/** Names from an expression that can be a list (`[a, b]`, `array(a, b)`) or a value. */
function listNames(f: Source, a: Arg): Array<{ name: string | null; line: number; pos: number }> {
  const t = tOf(f, a);
  const opens = /^(?:\[|array\s*\(|listOf\s*\(|arrayOf\s*\(|new\s*\[\]\s*\{)/.exec(t);
  if (opens) {
    const i = a.pos + opens[0].length - 1;
    return parseArguments(f, i).args.flatMap((x) => listNames(f, x));
  }
  return [{ name: expressionName(a.text), line: lineOf(f, a.pos), pos: a.pos }];
}

// ---------- JS / TS

/** `X.method(` on the line: the receiver of a route (`router.get(`, `app.post(`, `r.GET(`, `g.MapGet(`). */
const CALL_PATH = /\b([A-Za-z_$][\w$]*)\s*\.\s*(get|post|put|patch|delete|del|all|options|head|route|any|GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|Any|Handle|HandleFunc|Get|Post|Put|Patch|Delete|MapGet|MapPost|MapPut|MapPatch|MapDelete|MapMethods|Map|match|api_route|add_url_rule|websocket)\s*\(/;

function jsRegistrations(f: Source): Registry[] {
  const out: Registry[] = [];
  // app.use / router.use / fastify.addHook
  for (const m of f.t.matchAll(/(^|[^.\w$])([A-Za-z_$][\w$]*)\s*\.\s*(use|addHook|pre)\s*\(/g)) {
    const receiver = m[2]!;
    if (NO_HTTP.test(receiver) || /procedure$/i.test(receiver)) continue;
    const opens = m.index! + m[0].length - 1;
    const { args } = parseArguments(f, opens);
    if (!args.length) continue;
    const line = lineOf(f, m.index! + m[1]!.length);
    let rest = args;
    let prefixes: string[] | undefined;
    if (m[3] === "addHook") {
      // Fastify: only the hooks that run before the handler.
      const hook = /^['"](\w+)['"]$/.exec(args[0]!.text)?.[1];
      if (!hook || !/^(?:onRequest|preParsing|preValidation|preHandler)$/.test(hook)) continue;
      rest = args.slice(1);
    } else if (/^['"`]\//.test(args[0]!.text)) {
      prefixes = prefixesOf([args[0]!]);
      rest = args.slice(1);
    }
    for (const a of rest) {
      for (const n of listNames(f, a)) {
        if (n.name && IS_MOUNT.test(n.name)) continue;
        // `app.use(router)`: an identifier the same source creates with `Router()` is a mount.
        if (n.name && new RegExp(`\\b${n.name.replace(/\$/g, "\\$")}\\s*=\\s*(?:express\\.)?Router\\s*\\(|\\b${n.name.replace(/\$/g, "\\$")}\\s*=\\s*new\\s+(?:Hono|Router|Koa)\\b`).test(f.t)) continue;
        const name = n.name ?? "(anonymous)";
        const inLine = !n.name || IS_FUNCTION.test(a.text);
        const excludes = exclusionsUnless(a.text);
        out.push(reg(f, name, n.line, IS_APP.test(receiver) ? "global" : "group", { ...(prefixes ? { prefixes } : {}), ...(excludes ? { excludes } : {}), ...(IS_APP.test(receiver) ? {} : { receiver }), ...(inLine ? { inline: true as const } : {}) }));
      }
    }
  }
  // NestJS global: useGlobalGuards/Interceptors/Pipes/Filters, APP_GUARD…, consumer.apply(…).forRoutes(…)
  const NEST_ROLE: Record<string, WrapperRole> = { Guards: "guard", Pipes: "validation", Filters: "error_handling", GUARD: "guard", PIPE: "validation", FILTER: "error_handling" };
  // A Nest guard is a guard unless its name says otherwise (`ThrottlerGuard` limits, it does not require identity).
  const nestRole = (type: string, n: string) => (NEST_ROLE[type] === "guard" ? wrapperRole(n, "guard") : (NEST_ROLE[type] ?? wrapperRole(n)));
  for (const m of f.t.matchAll(/\buseGlobal(Guards|Interceptors|Pipes|Filters)\s*\(/g)) {
    for (const a of parseArguments(f, m.index! + m[0].length - 1).args) {
      const n = expressionName(a.text);
      if (n) out.push(reg(f, n, lineOf(f, a.pos), "global", {}, nestRole(m[1]!, n)));
    }
  }
  for (const m of f.sc.matchAll(/provide\s*:\s*APP_(GUARD|INTERCEPTOR|PIPE|FILTER)\s*,\s*use(?:Class|Existing|Value)\s*:\s*(?:new\s+)?([\w$]+)/g)) {
    out.push(reg(f, m[2]!, lineOf(f, m.index!), "global", {}, nestRole(m[1]!, m[2]!)));
  }
  for (const m of f.t.matchAll(/\b\w+\s*\.\s*apply\s*\(/g)) {
    const { args, closing } = parseArguments(f, m.index! + m[0].length - 1);
    const fr = /^\s*\.\s*forRoutes\s*\(/.exec(f.t.slice(closing + 1));
    if (!fr) continue;
    const paths = parseArguments(f, closing + 1 + fr[0].length - 1).args;
    const prefixes = prefixesOf(paths).filter((p) => p !== "/");
    for (const a of args) {
      const n = expressionName(a.text);
      if (n) out.push(reg(f, n, lineOf(f, a.pos), "global", prefixes.length ? { prefixes } : {}));
    }
  }
  // Next.js: middleware.ts / proxy.ts at the package root or in src/.
  const rel = f.file.slice(f.package ? f.package.length + 1 : 0);
  // Only Next's middleware (`export function middleware`/`proxy`, `export default`, or one importing `next/server`): an
  // Express `middleware.ts` with `export function requireMember` is not global (the bench exposed it, dec. 295).
  if (/^(?:src\/)?(?:middleware|proxy)\.[cm]?[jt]s$/.test(rel) && (/export\s+(?:async\s+)?(?:function\s+(?:middleware|proxy)\b|const\s+(?:middleware|proxy)\b)|export\s+default\b/.test(f.t) || /from\s+['"]next\/server['"]/.test(f.sc))) {
    const name = /export\s+(?:default\s+)?(?:async\s+)?function\s+(\w+)/.exec(f.t)?.[1] ?? /export\s+const\s+(\w+)\s*=/.exec(f.t)?.[1] ?? "middleware";
    const mt = /\bmatcher\s*:\s*/.exec(f.t);
    let prefixes: string[] = [];
    if (mt) {
      const fromCommit = mt.index + mt[0].length;
      const list = f.t[fromCommit] === "[" ? parseArguments(f, fromCommit).args : [{ text: f.sc.slice(fromCommit, f.t.slice(fromCommit).search(/[,}\n]/) + fromCommit).trim(), pos: fromCommit }];
      prefixes = prefixesOf(list);
    }
    const l = lineOf(f, f.t.search(/export\s+(?:default\s+)?(?:async\s+)?(?:function|const)\b|export\s+default\b/));
    out.push(reg(f, name, l, "global", prefixes.length && !prefixes.includes("/") ? { prefixes } : {}, name === "middleware" && /\b(?:auth\w*|session|token|jwt|signIn|login)\b/i.test(f.sc.slice(0, 4000)) ? "guard" : wrapperRole(name)));
  }
  return out;
}

/** The package's tRPC base procedures: `protectedProcedure = t.procedure.use(isAuthed)`, chained. */
interface Procedure {
  base: string;
  uses: Registry[];
}
function trpcProcedures(sources: Source[]): Map<string, Procedure> {
  const out = new Map<string, Procedure>();
  for (const f of sources) {
    if (!/\.use\s*\(|procedure/i.test(f.t)) continue;
    for (const m of f.t.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*/g)) {
      const name = m[1]!;
      const fromCommit = m.index! + m[0].length;
      const c = chain(f, fromCommit);
      if (!c || !(c.segments.some((s) => s.name === "use") || /procedure$/i.test(c.base))) continue;
      if (!c.segments.every((s) => /^(?:use|input|output|meta|concat|unstable_concat|experimental_caller)$/.test(s.name))) continue;
      const uses: Registry[] = [];
      for (const s of c.segments) {
        if (s.name !== "use") continue;
        for (const a of s.args) {
          const n = expressionName(a.text);
          // `t.middleware(fn)`, an arrow or an unnamed function: the wrapper carries the procedure's name.
          const anon = !n || /(?:^|\.)middleware$/.test(n);
          const fnName = anon ? /function\s+([A-Za-z_$][\w$]*)/.exec(a.text.slice(0, 200))?.[1] : undefined;
          // Written in place: its code is the procedure's (`protectedProcedure`).
          const inLine = anon || IS_FUNCTION.test(a.text);
          uses.push({ ...reg(f, fnName ?? (anon ? name : n!), lineOf(f, a.pos), "group"), ...(inLine ? { symbol: `${f.file}#${name}` } : {}) });
        }
      }
      out.set(name, { base: c.base.split(".").pop()!, uses });
    }
  }
  return out;
}

interface Segment {
  name: string;
  args: Arg[];
  pos: number;
}
/** A chain `base.seg(…).seg(…)` from `from` (over the string-less text). */
function chain(f: Source, fromCommit: number): { base: string; segments: Segment[]; end: number } | null {
  const b = /^([A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*?)(?=\s*\.\s*[A-Za-z_$][\w$]*\s*\()/.exec(f.t.slice(fromCommit, fromCommit + 400));
  if (!b) return null;
  let k = fromCommit + b[0].length;
  const segments: Segment[] = [];
  for (;;) {
    const s = /^\s*\.\s*([A-Za-z_$][\w$]*)\s*(?:<[^>()]*>)?\s*\(/.exec(f.t.slice(k, k + 200));
    if (!s) break;
    const opens = k + s[0].length - 1;
    const { args, closing } = parseArguments(f, opens);
    segments.push({ name: s[1]!, args, pos: k + s[0].indexOf(s[1]!) });
    k = closing + 1;
  }
  return segments.length ? { base: b[1]!.replace(/\s+/g, ""), segments, end: k } : null;
}

/** A JS/TS route's own wrapper on its declaration line. */
function jsPath(f: Source, line: number, procs: Map<string, Procedure>, onlyTrpc = false): Registry[] {
  const out: Registry[] = [];
  const ini = linePos(f, line);
  const window = f.t.slice(ini, linePos(f, line + 3));
  // tRPC: `x = protectedProcedure.input(schema).mutation(executeService(fn))`.
  const tr = /\b([A-Za-z_$][\w$]*)(?=\s*\.\s*(?:use|input|output|meta|query|mutation|subscription)\s*\()/g;
  for (const m of window.matchAll(tr)) {
    if (!procs.has(m[1]!) && !/procedure$/i.test(m[1]!)) continue;
    const c = chain(f, ini + m.index!);
    if (!c) continue;
    const base: Registry[] = [];
    const seen = new Set<string>();
    for (let p = procs.get(m[1]!); p && !seen.has(p.base); p = procs.get(p.base)) {
      seen.add(p.base);
      base.unshift(...p.uses);
    }
    out.push(...base);
    for (const s of c.segments) {
      if (s.name === "use") for (const a of s.args) out.push(reg(f, expressionName(a.text) ?? "(anonymous)", lineOf(f, a.pos), "path"));
      else if (s.name === "input" && s.args[0]) {
        // `.input(Schema)` names the schema; `.input(z.object({…}))` or an expression, "input".
        const n = /^[A-Za-z_$][\w$]*/.exec(s.args[0].text)?.[0];
        const withName = n && n !== "z" && /^[A-Za-z_$][\w$]*(?:\.[\w$]+\(\))*$/.test(s.args[0].text.replace(/\s+/g, ""));
        out.push(reg(f, withName ? n! : "input", lineOf(f, s.args[0].pos), "path", withName ? {} : { noSymbol: true }, "validation"));
      } else if (/^(?:query|mutation|subscription)$/.test(s.name) && s.args[0]) out.push(...handlerWrapper(f, s.args[0]));
    }
    return out;
  }
  // Express / Koa / Hono / Fastify: `router.get("/x", mw1, mw2, handler)`; Fastify `{ preHandler: [a, b] }`. Only on
  // the line where the route is registered: on the handler's, `this.service.get(Number(id))` is not a registration
  // (dec. 295).
  if (onlyTrpc) return out;
  // `this.patients.get(Number(id))` in the body of a Nest handler is not a registration: the receiver comes from
  // another member.
  const r = [...window.matchAll(new RegExp(CALL_PATH.source, "g"))].find((x) => !/[.\w$]\s*\.\s*$/.test(window.slice(0, x.index!)));
  if (!r) return out;
  const { args } = parseArguments(f, ini + r.index + r[0].length - 1);
  const rest = /^['"`]/.test(args[0]?.text ?? "") ? args.slice(1) : args;
  rest.forEach((a, i) => {
    const t = tOf(f, a);
    if (t.startsWith("{")) {
      for (const h of a.text.matchAll(/\b(onRequest|preParsing|preValidation|preHandler|beforeHandler)\s*:\s*/g)) {
        const p = a.pos + h.index! + h[0].length;
        const v = f.t[p] === "[" ? parseArguments(f, p).args : [{ text: f.sc.slice(p).split(/[,}\n]/)[0]!.trim(), pos: p }];
        for (const x of v) {
          const n = expressionName(x.text);
          if (n) out.push(reg(f, n, lineOf(f, x.pos), "path"));
        }
      }
      return;
    }
    if (i === rest.length - 1) {
      out.push(...handlerWrapper(f, a));
      return;
    }
    for (const n of listNames(f, a)) if (n.name) out.push(reg(f, n.name, n.line, "path"));
  });
  return out;
}

/** `asyncHandler(fn)`, `executeService(this.svc.x.bind(this.svc))`, `auth(log(h))`: the ones that wrap the handler. */
function handlerWrapper(f: Source, a: Arg): Registry[] {
  const out: Registry[] = [];
  let current: Arg | undefined = a;
  for (let i = 0; current && i < 5; i++) {
    const m = /^([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)?)\s*\(/.exec(tOf(f, current));
    if (!m || /\.bind$|^(?:async|function|new)$/.test(m[1]!)) break;
    const { args } = parseArguments(f, current.pos + m[0].length - 1);
    const inside: Arg | undefined = args[0];
    // Only if what is inside is a function (a reference, a bind, another wrapping call or an arrow).
    if (!inside || !(/^[A-Za-z_$][\w$.]*$/.test(inside.text) || /\.bind\s*\(/.test(inside.text) || ANONYMOUS.test(inside.text) || /^[A-Za-z_$][\w$.]*\s*\(/.test(inside.text))) break;
    out.push(reg(f, m[1]!, lineOf(f, current.pos), "path"));
    current = /^[A-Za-z_$][\w$.]*\s*\(/.test(inside.text) && !/\.bind\s*\(/.test(inside.text) ? inside : undefined;
  }
  return out;
}

// ---------- decorators, annotations and attributes (Nest, Python, Spring, ASP.NET, PHP)

interface Decorator {
  name: string;
  args: Arg[];
  line: number;
}

/** Line where the declaration (method or class) that line `l` refers to starts (`l` may be its decorator). */
function declarationFrom(f: Source, l: number): number {
  const isDeco = (s: string) => /^\s*(?:@|#\[|\[(?!\s*\])[A-Za-z])/.test(s);
  let d = l;
  // Go down through decorators (and their continuation lines) to the declaration.
  for (let i = 0; i < 40 && d < f.starts.length; i++) {
    const s = lineText(f, d);
    if (!s.trim()) {
      d++;
      continue;
    }
    if (!isDeco(s)) break;
    // A multi-line decorator: skip to where it closes.
    const p = linePos(f, d) + s.search(/[@#[]/);
    const opens = f.t.slice(p).search(/[(\]\n]/);
    if (opens >= 0 && f.t[p + opens] === "(") d = lineOf(f, close(f.t, p + opens)) + 1;
    else d++;
  }
  return d;
}

/** The decorators that precede the declaration on line `d`. */
function decoratorsOf(f: Source, d: number): Decorator[] {
  const end = linePos(f, d);
  // Backwards, up to a top-level `;`, `{` or `}` (C-like) or a line that is not a decorator (Python).
  let k = end - 1, depth = 0;
  for (; k >= 0; k--) {
    const c = f.t[k]!;
    // A top-level `}` closes the previous member (`ver() { … }`): its decorators are not this one's.
    if (depth === 0 && c === "}") break;
    if (CLOSE.includes(c)) depth++;
    else if (OPEN.includes(c)) {
      if (depth === 0) break;
      depth--;
    } else if (depth === 0 && (c === ";" || c === "}")) break;
    else if (depth === 0 && c === "\n" && k + 1 < end) {
      const sig = f.t.slice(k + 1, f.t.indexOf("\n", k + 1) >>> 0 || undefined).trim();
      if (sig && !/^(?:@|#\[|\[)/.test(sig) && !(f.echo !== "python" && /^(?:\)|\]|,|\w+\s*[=:(]|['"])/.test(sig)) && !/^(?:export|public|private|protected|internal|static|async|override|abstract|final|default|def|fun|func)\b/.test(sig)) break;
      if (f.echo === "python" && sig && !sig.startsWith("@") && !/^[\])},]/.test(sig)) break;
    }
  }
  const region = k + 1;
  const out: Decorator[] = [];
  const re = f.echo === "dotnet" ? /\[\s*([A-Za-z_][\w.]*)/g : f.echo === "php" ? /#\[\s*\\?([A-Za-z_][\w\\]*)/g : /@([A-Za-z_][\w.]*)/g;
  re.lastIndex = region;
  for (let m = re.exec(f.t); m && m.index < end; m = re.exec(f.t)) {
    let i = m.index + m[0].length;
    const names: Array<{ n: string; i: number }> = [{ n: m[1]!, i }];
    // C#: `[Authorize, ValidateAntiForgeryToken]`; PHP: `#[A, B]`.
    if (f.echo === "dotnet" || f.echo === "php") {
      const closing = close(f.t, m.index + (f.echo === "php" ? 1 : 0));
      if (closing > 0) {
        const inside = f.t.slice(i, closing);
        let depth2 = 0, fromCommit = 0;
        const parts: Array<{ s: string; o: number }> = [];
        for (let j = 0; j <= inside.length; j++) {
          const c = inside[j];
          if (j === inside.length || (c === "," && depth2 === 0)) {
            parts.push({ s: inside.slice(fromCommit, j), o: fromCommit });
            fromCommit = j + 1;
          } else if (c && OPEN.includes(c)) depth2++;
          else if (c && CLOSE.includes(c)) depth2--;
        }
        for (const p of parts.slice(1)) {
          const n = /^\s*\\?([A-Za-z_][\w.\\]*)/.exec(p.s);
          if (n) names.push({ n: n[1]!, i: i + p.o + n[0].length });
        }
        re.lastIndex = closing + 1;
      }
    }
    for (const { n, i: j } of names) {
      const opens = /^\s*\(/.exec(f.t.slice(j, j + 50));
      const args = opens ? parseArguments(f, j + opens[0].length - 1).args : [];
      out.push({ name: n.split(/[.\\]/).pop()!.replace(/Attribute$/, ""), args, line: lineOf(f, m.index) });
    }
    void i;
  }
  return out;
}

/** Decorators that wrap by definition, with their role; the rest only if the name states a role. */
const DECORATORS_WRAPPER: Record<string, WrapperRole | "args"> = {
  UseGuards: "guard",
  UseInterceptors: "args",
  UsePipes: "validation",
  UseFilters: "error_handling",
  Authorize: "guard",
  ServiceFilter: "args",
  TypeFilter: "args",
  Middleware: "args",
  PreAuthorize: "guard",
  PostAuthorize: "guard",
  Secured: "guard",
  RolesAllowed: "guard",
  IsGranted: "guard",
  Transactional: "transaction",
  Cacheable: "cache",
  method_decorator: "args",
  permission_classes: "args",
  authentication_classes: "args",
  throttle_classes: "args",
};
/** Decorators that do not wrap even if their name looks like it (route mapping, documentation, injection). */
const NO_WRAP = /^(?:Get|Post|Put|Patch|Delete|Head|Options|All|Http\w+|Route|Controller|ApiController|RestController|RequestMapping|\w+Mapping|ApiOperation|ApiResponse|ApiTags|ApiBearerAuth|ApiBody|ApiParam|ApiQuery|Operation|Parameter|Body|Param|Query|Headers|Req|Res|Inject|Injectable|Module|Override|ResponseStatus|HttpCode|Header|Produces\w*|Consumes|From\w+|Tags|Summary|Description|Deprecated|property|staticmethod|classmethod|abstractmethod|dataclass|app|router|bp|blueprint|api_view|csrf_exempt|AllowAnonymous|Public|SkipAuth|Valid|Validated|Schema|Field|Column|Entity|Table|Id|Autowired|Component|Service|Repository|Configuration|Bean|Value|Data|Getter|Setter|Builder|NoArgsConstructor|AllArgsConstructor|RequiredArgsConstructor|Slf4j|Log4j2?|Logger|Serializable|JsonProperty|JsonIgnore|Expose|Exclude|Type|Transform|IsString|IsNumber|IsOptional|IsInt|IsEmail|IsNotEmpty|IsBoolean|IsArray|IsEnum|IsDate|ValidateNested|Min|Max|Length|MinLength|MaxLength|Matches)$/;

/** The wrappers of a list of decorators, in order. */
function ofDecorators(f: Source, ds: Decorator[], scope: WrapperScope): Registry[] {
  const out: Registry[] = [];
  for (const d of ds) {
    // Python: `@app.get(…)`/`@router.post(…, dependencies=[Depends(x)])` is the route; its dependencies wrap.
    if (f.echo === "python") {
      for (const a of d.args) {
        const dep = /^dependencies\s*=\s*/.exec(a.text);
        if (!dep) continue;
        const p = a.pos + dep[0].length;
        if (f.t[p] === "[") for (const x of parseArguments(f, p).args) {
          const n = expressionName(x.text);
          if (n) out.push(reg(f, n, lineOf(f, x.pos), scope, {}, wrapperRole(n, "guard")));
        }
      }
    }
    const fixed = DECORATORS_WRAPPER[d.name];
    if (fixed === "args") {
      for (const a of d.args) {
        if (/^\w+\s*=/.test(a.text) && !/^(?:typeof|new)\b/.test(a.text)) continue;
        for (const n of listNames(f, a)) if (n.name) out.push(reg(f, n.name, n.line, scope, {}, d.name === "UseInterceptors" ? wrapperRole(n.name) : wrapperRole(n.name, d.name.endsWith("classes") ? (d.name.startsWith("throttle") ? "limit" : "guard") : "middleware")));
      }
      continue;
    }
    if (fixed) {
      // `@UseGuards(A, B)`: one per argument; `@PreAuthorize("hasRole('X')")`, `[Authorize(Roles = "x")]`: one.
      const byArg = d.name.startsWith("Use");
      if (byArg) for (const a of d.args) {
        const n = expressionName(a.text);
        if (n) out.push(reg(f, n, lineOf(f, a.pos), scope, {}, fixed === "guard" ? wrapperRole(n, "guard") : fixed));
      }
      else out.push(reg(f, d.name, d.line, scope, {}, fixed));
      continue;
    }
    if (NO_WRAP.test(d.name)) continue;
    const role = wrapperRole(d.name, "middleware");
    // A custom one: it counts if its name states a role, or if it is a filter/middleware/interceptor by name.
    if (role !== "middleware" || /(?:Filter|Middleware|Interceptor|Guard)$/.test(d.name)) out.push(reg(f, d.name, d.line, scope, {}, role));
  }
  return out;
}

/** The class that contains line `l` and the line of its declaration. */
function enclosingClass(f: Source, l: number): { line: number; end: number; name: string; base?: string } | null {
  let best: { line: number; end: number; name: string; base?: string } | null = null;
  if (f.echo === "python" || f.echo === "ruby") {
    const indent = (s: string) => /^[ \t]*/.exec(s)![0].length;
    const sl = indent(lineText(f, l));
    for (let i = l - 1; i >= 1; i--) {
      const s = lineText(f, i);
      const m = f.echo === "python" ? /^([ \t]*)class\s+(\w+)\s*(?:\(([^)]*)\))?/.exec(s) : /^([ \t]*)class\s+([\w:]+)\s*(?:<\s*([\w:]+))?/.exec(s);
      if (m && m[1]!.length < sl) return { line: i, end: f.starts.length, name: m[2]!, ...(m[3] ? { base: m[3].trim() } : {}) };
    }
    return null;
  }
  for (const m of f.t.matchAll(/\b(?:class|interface|object)\s+([A-Za-z_]\w*)[^{;]*\{/g)) {
    const opens = m.index! + m[0].length - 1;
    const closing = close(f.t, opens);
    const fromCommit = lineOf(f, m.index!), hasta = lineOf(f, closing);
    if (fromCommit <= l && hasta >= l && (!best || fromCommit > best.line)) best = { line: fromCommit, end: hasta, name: m[1]! };
  }
  return best;
}

/** Wrapper of the method's decorators (on line `l` or the one after it) and of its class. */
function endpointDecorators(f: Source, l: number, removesGuard: (mark: string, g: Registry) => boolean = () => true): { class: Registry[]; path: Registry[]; public: string | null } {
  const d = declarationFrom(f, l);
  const path = ofDecorators(f, decoratorsOf(f, d), "path");
  // Method parameters: `Depends(x)` / `Security(x)` (FastAPI), `@Valid` (Spring).
  const signatureEnd = (() => {
    const p = linePos(f, d);
    const opens = f.t.indexOf("(", p);
    return opens >= 0 && opens - p < 300 ? close(f.t, opens) : -1;
  })();
  if (signatureEnd > 0) {
    const signature = f.sc.slice(linePos(f, d), signatureEnd);
    for (const m of signature.matchAll(/\b(?:Depends|Security)\s*\(\s*([\w.]+)/g)) {
      const role = wrapperRole(m[1]!, /^Security/.test(m[0]) ? "guard" : "middleware");
      path.push(reg(f, m[1]!.split(".").pop()!, lineOf(f, linePos(f, d) + m.index!), "path", role === "middleware" ? { provider: true } : {}, role));
    }
    if (f.echo === "jvm" && /@Valid(?:ated)?\b/.test(signature)) path.push(reg(f, "Valid", d, "path", {}, "validation"));
  }
  const c = enclosingClass(f, d);
  let cls: Registry[] = [];
  if (c) {
    cls = ofDecorators(f, decoratorsOf(f, c.line), "class");
    // DRF: `permission_classes = [IsAuthenticated]` in the class body.
    if (f.echo === "python") {
      // The whole class body (by indentation), even if the list comes after the methods.
      const py = pyClassIn(f, c.line);
      const base = linePos(f, c.line);
      const body = f.sc.slice(base, py && py.end < f.starts.length ? linePos(f, py.end + 1) : f.sc.length);
      for (const m of body.matchAll(/^[ \t]*(permission_classes|authentication_classes|throttle_classes)\s*=\s*[[(]([^\])]*)[\])]/gm)) {
        const l = lineOf(f, base + m.index! + m[0].indexOf(m[1]!));
        // Authentication only records who the user is; permissions require; throttling limits.
        for (const n of m[2]!.split(",").map((s) => s.trim()).filter(Boolean)) cls.push(reg(f, n.split(".").pop()!, l, "class", {}, m[1]!.startsWith("throttle") ? "limit" : m[1]!.startsWith("authentication") ? "middleware" : wrapperRole(n, "guard")));
      }
    }
  }
  // `[AllowAnonymous]`, `@Public()`, `@PermitAll`, `AllowAny` (DRF) on the method or its class: the endpoint is public.
  // It removes the class's guards and also the global and group ones (`APP_GUARD`, `UseAuthorization`), which read that
  // mark.
  const isPublic = [...decoratorsOf(f, d), ...path, ...(c ? [...decoratorsOf(f, c.line), ...cls] : [])].find((x) => PUBLIC.test(x.name))?.name ?? null;
  path.splice(0, path.length, ...path.filter((r) => !PUBLIC.test(r.name)));
  cls = cls.filter((r) => !PUBLIC.test(r.name) && !(isPublic && r.role === "guard" && removesGuard(isPublic, r)));
  return { class: cls, path, public: isPublic };
}

/**
 * Body (text without comments) of the repo function, constant or class with that name, up to the next top-level one.
 */
function nameBody(name: string, sources: Source[]): string | null {
  const n = name.replace(/[^\w$]/g, "");
  if (!n) return null;
  const re = new RegExp(`(?:^|\\n)[ \\t]*(?:export\\s+)?(?:default\\s+)?(?:async\\s+)?(?:function\\s*\\*?\\s*${n}\\b|(?:const|let|var)\\s+${n}\\s*[=:]|class\\s+${n}\\b|def\\s+${n}\\s*\\()`);
  for (const f of sources) {
    const m = re.exec(f.sc);
    if (!m) continue;
    const fromCommit = m.index + m[0].length;
    const sig = /\n(?:export\s+|async\s+)*(?:function|const|let|var|class|def)\s/.exec(f.sc.slice(fromCommit));
    return f.sc.slice(m.index, sig ? fromCommit + sig.index : undefined);
  }
  return null;
}
/**
 * Does that piece's code reject requests? (it answers 401/403 or throws an authentication or permissions exception).
 */
const REJECT = /\b(?:401|403|Unauthori[sz]ed\w*|Forbidden\w*|HTTP_40[13]\w*|NotAuthenticated|AuthenticationFailed|PermissionDenied|AuthenticationError)\b/;
function rejectsOrder(name: string, sources: Source[]): boolean {
  const c = nameBody(name, sources);
  return !!c && REJECT.test(c);
}
/**
 * Nest: does the guard read the metadata the public mark sets? The repo's mark is `SetMetadata(KEY, …)` (directly or
 * inside `applyDecorators`); the guard reads it if its code names that key. Without the definition of either one in the
 * repo it cannot be confirmed: the guard stays (dec. 279).
 */
function readsMarkPublic(mark: string, guard: string, sources: Source[]): boolean {
  const def = nameBody(mark, sources);
  const key = def ? /SetMetadata\s*\(\s*([\w$.]+|'[^']*'|"[^"]*")/.exec(def)?.[1] : undefined;
  const body = nameBody(guard, sources);
  if (!key || !body) return false;
  return /^['"]/.test(key) ? body.includes(key.slice(1, -1)) : new RegExp(`\\b${key.split(".").pop()!.replace(/\$/g, "\\$")}\\b`).test(body);
}
/** `jwt({…}).unless({ path: ["/login", /^\\/public/, { url: "/x", methods: ["GET"] }] })`: what it leaves out. */
function exclusionsUnless(text: string): Array<{ path: string | RegExp; methods?: string[] }> | null {
  const i = text.search(/\.unless\s*\(/);
  if (i < 0) return null;
  const arg = text.slice(i);
  const out: Array<{ path: string | RegExp; methods?: string[] }> = [];
  for (const m of arg.matchAll(/\{\s*url\s*:\s*(['"`])(\/[^'"`]*)\1\s*,\s*methods?\s*:\s*\[([^\]]*)\]/g)) out.push({ path: m[2]!, methods: [...m[3]!.matchAll(/['"](\w+)['"]/g)].map((x) => x[1]!.toUpperCase()) });
  const withoutObjects = arg.replace(/\{\s*url\s*:[^}]*\}/g, "");
  for (const m of withoutObjects.matchAll(/(['"`])(\/[^'"`]*)\1/g)) out.push({ path: m[2]! });
  const withoutTexts = withoutObjects.replace(/(['"`])(?:\\.|(?!\1)[^\\])*\1/g, '""');
  for (const m of withoutTexts.matchAll(/(?<![\w)\]])\/((?:\\.|[^/\n])+)\/([gimsuy]*)/g)) {
    try {
      out.push({ path: new RegExp(m[1]!, m[2]!.replace("g", "")) });
    } catch {
      /* not a regular expression */
    }
  }
  return out.length ? out : null;
}

/** Public endpoint marks: whoever sets them says identity is not required. */
const PUBLIC = /^(?:AllowAnonymous|AllowAny|Public|IsPublic|SkipAuth|SkipAuthorization|PermitAll|NoAuth|Anonymous)$/;

// ---------- PHP (Laravel, Symfony)

function phpRegistrations(f: Source): Registry[] {
  const out: Registry[] = [];
  const middlewares = (a: Arg) => listNames(f, a).flatMap((n) => (n.name ? [{ ...n, name: n.name }] : []));
  // Groups: `Route::middleware([...])->group(function () { … })`, `Route::group(['middleware' => 'auth'], function () {
  // … })`.
  for (const m of f.t.matchAll(/Route\s*::\s*(middleware|group|prefix|controller|name|domain)\s*\(/g)) {
    // Walks the chain up to `->group(`.
    let k = m.index! + m[0].length - 1;
    const names: Array<{ name: string; line: number }> = [];
    let seg = m[1]!;
    let body: [number, number] | null = null;
    for (let i = 0; i < 8; i++) {
      const { args, closing } = parseArguments(f, k);
      if (seg === "middleware") for (const a of args) names.push(...middlewares(a));
      if (seg === "group") {
        const arr = args.find((a) => tOf(f, a).startsWith("["));
        if (arr) for (const x of parseArguments(f, arr.pos).args) {
          const mw = /^['"]middleware['"]\s*=>\s*/.exec(x.text);
          if (mw) names.push(...middlewares({ text: x.text.slice(mw[0].length), pos: x.pos + mw[0].length }));
        }
        const fn = args.find((a) => /^(?:static\s+)?function\b|^fn\b/.test(a.text));
        if (fn) {
          const brace = f.t.indexOf("{", fn.pos);
          const end = brace >= 0 ? close(f.t, brace) : -1;
          if (end > 0) body = [lineOf(f, brace), lineOf(f, end)];
        }
        break;
      }
      const sig = /^\s*->\s*(\w+)\s*\(/.exec(f.t.slice(closing + 1, closing + 100));
      if (!sig) break;
      seg = sig[1]!;
      k = closing + 1 + sig[0].length - 1;
    }
    if (body) for (const n of names) out.push(reg(f, n.name, n.line, "group", { range: body }));
  }
  // Kernel (Laravel ≤10): `$middleware = [...]` global; `$middlewareGroups = ['web' => [...], 'api' => [...]]`.
  for (const m of f.t.matchAll(/\$(middleware|middlewareGroups)\s*=\s*\[/g)) {
    const { args } = parseArguments(f, m.index! + m[0].length - 1);
    if (m[1] === "middleware") {
      for (const a of args) for (const n of middlewares(a)) out.push(reg(f, n.name, n.line, "global"));
    } else {
      for (const a of args) {
        const g = /^['"](\w+)['"]\s*=>\s*/.exec(a.text);
        if (!g) continue;
        const inner = f.t.indexOf("[", a.pos + g[0].length - 1);
        if (inner < 0) continue;
        for (const x of parseArguments(f, inner).args) for (const n of middlewares(x)) out.push(reg(f, n.name, n.line, "global", { receiver: `routes/${g[1]}.php` }));
      }
    }
  }
  // Laravel 11: bootstrap/app.php `$middleware->append(X::class)` / `->prepend(…)` / `->web(append: [...])`.
  for (const m of f.t.matchAll(/\$middleware\s*->\s*(append|prepend|use|web|api)\s*\(/g)) {
    const { args } = parseArguments(f, m.index! + m[0].length - 1);
    for (const a of args) {
      const v = a.text.replace(/^\w+\s*:\s*/, "");
      const off = a.text.length - v.length;
      for (const n of middlewares({ text: v, pos: a.pos + off })) out.push(reg(f, n.name, n.line, "global", /web|api/.test(m[1]!) ? { receiver: `routes/${m[1]}.php` } : {}));
    }
  }
  return out;
}

function phpPath(f: Source, line: number): Registry[] {
  const out: Registry[] = [];
  const ini = linePos(f, line);
  const end = f.t.indexOf(";", ini);
  const stretch = f.t.slice(ini, end < 0 ? undefined : end);
  for (const m of stretch.matchAll(/->\s*(middleware|withoutMiddleware|can)\s*\(/g)) {
    const { args } = parseArguments(f, ini + m.index! + m[0].length - 1);
    for (const a of args) {
      for (const n of listNames(f, a)) {
        if (!n.name) continue;
        if (m[1] === "can") out.push(reg(f, `can:${n.name}`, n.line, "path", {}, "guard"));
        else out.push(reg(f, n.name, n.line, "path", m[1] === "withoutMiddleware" ? { removes: true } : {}));
      }
    }
  }
  return out;
}

/** The action and source of the Laravel controller that serves an endpoint: the method on that line, or the route's. */
function laravelAction(fh: Source | undefined, line: number, fd: Source | undefined, declLine: number, allSources: Map<string, Source>): { f: Source; line: number; action: string } | null {
  if (fh) {
    const d = declarationFrom(fh, line);
    const m = /\bfunction\s+&?\s*(\w+)\s*\(/.exec(lineText(fh, d));
    if (m) return { f: fh, line: d, action: m[1]! };
  }
  if (!fd) return null;
  // `[PostController::class, 'store']` or `'PostController@store'` in the route declaration.
  const s = fd.sc.slice(linePos(fd, declLine), Math.max(fd.sc.indexOf(";", linePos(fd, declLine)), linePos(fd, declLine + 1)));
  const r = /\[\s*\\?([\w\\]+)::class\s*,\s*['"](\w+)['"]/.exec(s) ?? /['"]\\?([\w\\]+)@(\w+)['"]/.exec(s);
  if (!r) return null;
  const cls = r[1]!.split("\\").pop()!;
  for (const f of allSources.values()) {
    if (f.echo !== "php") continue;
    const c = new RegExp(`\\bclass\\s+${cls}\\b`).exec(f.t);
    if (!c) continue;
    const m = new RegExp(`\\bfunction\\s+&?\\s*${r[2]}\\s*\\(`).exec(f.t.slice(c.index));
    if (m) return { f, line: lineOf(f, c.index + m.index), action: r[2]! };
  }
  return null;
}

/**
 * Laravel: the middleware the controller declares for its actions (scope `class`), honoring `only`/`except`:
 * `$this->middleware('auth')->only(['store'])` in the constructor (Laravel ≤10) and `public static function
 * middleware()` with `new Middleware('x', only: [...], except: [...])` (Laravel 11, `HasMiddleware`).
 */
function controllerMiddleware(f: Source, line: number, action: string): Registry[] {
  const c = enclosingClass(f, line);
  if (!c) return [];
  const fromCommit = linePos(f, c.line);
  const hasta = c.end < f.starts.length ? linePos(f, c.end + 1) : f.t.length;
  const cls = f.t.slice(fromCommit, hasta);
  const out: Registry[] = [];
  const list = (a: Arg | undefined) => (a ? listNames(f, a).flatMap((n) => (n.name ? [n.name] : [])) : undefined);
  const applies = (solo?: string[], except?: string[]) => (!solo || solo.includes(action)) && !except?.includes(action);
  const bodyOf = (re: RegExp): [number, number] | null => {
    const m = re.exec(cls);
    if (!m) return null;
    const opens = fromCommit + m.index + m[0].length - 1;
    const closing = close(f.t, opens);
    return closing < 0 ? null : [opens, closing];
  };
  const add = (a: Arg, solo?: string[], except?: string[]) => {
    if (!applies(solo, except)) return;
    for (const n of listNames(f, a)) {
      const inLine = !n.name;
      out.push(reg(f, n.name ?? "(anonymous)", n.line, "class", { ...(solo ? { only: solo } : {}), ...(except ? { except } : {}), ...(inLine ? { inline: true as const } : {}) }));
    }
  };
  // Constructor: `$this->middleware(x)->only(…)->except(…)`.
  const ctor = bodyOf(/\bfunction\s+__construct\s*\([^)]*\)[^{;]*\{/);
  if (ctor) {
    for (const m of f.t.slice(ctor[0], ctor[1]).matchAll(/\$this\s*->\s*middleware\s*\(/g)) {
      const { args, closing } = parseArguments(f, ctor[0] + m.index! + m[0].length - 1);
      let solo: string[] | undefined, except: string[] | undefined;
      for (let k = closing + 1; ; ) {
        const s = /^\s*->\s*(only|except)\s*\(/.exec(f.t.slice(k, k + 100));
        if (!s) break;
        const sub = parseArguments(f, k + s[0].length - 1);
        const names = sub.args.flatMap((a) => list(a) ?? []);
        if (s[1] === "only") solo = names;
        else except = names;
        k = sub.closing + 1;
      }
      for (const a of args) add(a, solo, except);
    }
  }
  // Laravel 11: `public static function middleware(): array { return ['auth', new Middleware('log', only: [...])]; }`.
  const est = bodyOf(/\bstatic\s+function\s+middleware\s*\(\s*\)[^{;]*\{/);
  if (est) {
    const ret = /\breturn\s*\[/.exec(f.t.slice(est[0], est[1]));
    if (ret) {
      for (const a of parseArguments(f, est[0] + ret.index + ret[0].length - 1).args) {
        const fresh = /^new\s+\\?(?:[\w\\]*\\)?Middleware\s*\(/.exec(tOf(f, a));
        if (!fresh) {
          add(a);
          continue;
        }
        const sub = parseArguments(f, a.pos + fresh[0].length - 1).args;
        const named = (k: string) => {
          const x = sub.find((y) => new RegExp(`^${k}\\s*:(?!:)`).test(y.text));
          if (!x) return undefined;
          const off = /^\w+\s*:\s*/.exec(x.text)![0].length;
          return list({ text: x.text.slice(off), pos: x.pos + off });
        };
        const firstName = sub.find((y) => !/^\w+\s*:(?!:)/.test(y.text));
        if (firstName) add(firstName, named("only"), named("except"));
      }
    }
  }
  return out;
}

// ---------- Python (Django, Flask, FastAPI)

function pythonRegistrations(f: Source): Registry[] {
  const out: Registry[] = [];
  // Django: `MIDDLEWARE = [ "x.y.Z", … ]`.
  for (const m of f.t.matchAll(/^MIDDLEWARE(?:_CLASSES)?\s*[+]?=\s*[[(]/gm)) {
    for (const a of parseArguments(f, m.index! + m[0].length - 1).args) {
      const n = expressionName(a.text);
      if (n) out.push(reg(f, n.split(".").pop()!, lineOf(f, a.pos), "global"));
    }
  }
  // FastAPI/Starlette: `app.add_middleware(X, …)`; `@app.middleware("http")`; Flask `@app.before_request`.
  for (const m of f.t.matchAll(/\b(\w+)\s*\.\s*add_middleware\s*\(/g)) {
    const a = parseArguments(f, m.index! + m[0].length - 1).args[0];
    const n = a && expressionName(a.text);
    if (n) out.push(reg(f, n.split(".").pop()!, lineOf(f, a.pos), IS_APP.test(m[1]!) ? "global" : "group", IS_APP.test(m[1]!) ? {} : { receiver: m[1]! }));
  }
  for (const m of f.t.matchAll(/^[ \t]*@(\w+)\s*\.\s*(middleware|before_request|before_app_request)\b[^\n]*\n(?:[ \t]*@[^\n]*\n)*[ \t]*(?:async\s+)?def\s+(\w+)/gm)) {
    const global = IS_APP.test(m[1]!) || m[2] === "before_app_request";
    out.push(reg(f, m[3]!, lineOf(f, m.index! + m[0].lastIndexOf("def")), global ? "global" : "group", global ? {} : { receiver: m[1]! }));
  }
  // DRF: `REST_FRAMEWORK = { "DEFAULT_PERMISSION_CLASSES": [...], … }` (or `dict(DEFAULT_…=[...])`) in settings: the
  // default classes of DRF views. Permissions require (guard; `AllowAny` is public and does not count),
  // authentication only records who the user is (middleware) and throttling limits.
  for (const m of f.t.matchAll(/^REST_FRAMEWORK\s*=\s*(?:dict\s*\(|\{)/gm)) {
    for (const a of parseArguments(f, m.index! + m[0].length - 1).args) {
      const k = /^(?:['"](DEFAULT_(PERMISSION|AUTHENTICATION|THROTTLE)_CLASSES)['"]\s*:|(DEFAULT_(PERMISSION|AUTHENTICATION|THROTTLE)_CLASSES)\s*=)\s*/.exec(a.text);
      if (!k) continue;
      const type = (k[2] ?? k[4])!.toLowerCase() as DrfType;
      const p = a.pos + k[0].length;
      const values = f.t[p] === "[" || f.t[p] === "(" ? parseArguments(f, p).args : [];
      for (const x of values) {
        const n = expressionName(x.text)?.split(".").pop();
        if (!n || PUBLIC.test(n)) continue;
        const role: WrapperRole = type === "permission" ? wrapperRole(n, "guard") : type === "throttle" ? "limit" : "middleware";
        out.push(reg(f, n, lineOf(f, x.pos), "global", { drf: type }, role));
      }
    }
  }
  // `router = APIRouter(dependencies=[Depends(x)])` / `app = FastAPI(dependencies=[...])`.
  for (const m of f.t.matchAll(/^(\w+)\s*=\s*(?:fastapi\.)?(APIRouter|FastAPI)\s*\(/gm)) {
    for (const a of parseArguments(f, m.index! + m[0].length - 1).args) {
      const dep = /^dependencies\s*=\s*/.exec(a.text);
      if (!dep || f.t[a.pos + dep[0].length] !== "[") continue;
      for (const x of parseArguments(f, a.pos + dep[0].length).args) {
        const n = expressionName(x.text);
        if (n) out.push(reg(f, n, lineOf(f, x.pos), m[2] === "FastAPI" ? "global" : "group", m[2] === "FastAPI" ? {} : { receiver: m[1]! }, wrapperRole(n, "guard")));
      }
    }
  }
  return out;
}

/** A Python class: its line, the last line of its body (by indentation) and its bases. */
interface PyClass {
  f: Source;
  line: number;
  end: number;
  bases: string[];
}
function pyClassIn(f: Source, line: number): PyClass | null {
  const m = /^([ \t]*)class\s+\w+\s*(?:\(([^)]*)\))?/.exec(lineText(f, line));
  if (!m) return null;
  let end = line;
  for (let i = line + 1; i <= f.starts.length; i++) {
    const s = lineText(f, i);
    if (!s.trim()) continue;
    if (/^[ \t]*/.exec(s)![0].length <= m[1]!.length) break;
    end = i;
  }
  return { f, line, end, bases: (m[2] ?? "").split(",").map((b) => b.trim().split(".").pop()!).filter((b) => b && !/=/.test(b)) };
}

/** DRF classes: the framework's by name (`APIView`, `GenericAPIView`, `ModelViewSet`, `ListAPIView`…). */
const DRF_CLASS = /^(?:\w*APIView|\w*ViewSet|ViewSetMixin)$/;
const DECLARES_DRF = /^[ \t]+(permission|authentication|throttle)_classes\s*(?::[^=\n]+)?=/gm;

/**
 * Is the endpoint served by a DRF view? (a function with `@api_view` or a class that inherits, directly or through repo
 * classes, from `APIView`/`ViewSet`). Returns which lists the view declares (or a repo class it inherits from), which
 * replace those of `REST_FRAMEWORK`, and the wrappers it brings from those parent classes.
 */
function drfView(f: Source, line: number, sources: Source[]): { declares: Set<DrfType>; inherited: Registry[] } | null {
  const d = declarationFrom(f, line);
  const declares = new Set<DrfType>();
  const inherited: Registry[] = [];
  if (decoratorsOf(f, d).some((x) => x.name === "api_view")) {
    for (const x of decoratorsOf(f, d)) if (/^(?:permission|authentication|throttle)_classes$/.test(x.name)) declares.add(x.name.replace(/_classes$/, "") as DrfType);
    return { declares, inherited };
  }
  const own = pyClassIn(f, d) ?? (() => {
    const c = enclosingClass(f, d);
    return c ? pyClassIn(f, c.line) : null;
  })();
  if (!own) return null;
  // Repo classes by name, to follow inheritance (`class Base(APIView)` in another file).
  const ofRepo = (name: string): PyClass | null => {
    for (const x of sources) {
      if (x.echo !== "python") continue;
      const m = new RegExp(`^[ \\t]*class\\s+${name}\\b`, "m").exec(x.t);
      if (m) return pyClassIn(x, lineOf(x, m.index + m[0].indexOf("class")));
    }
    return null;
  };
  let isDrf = false;
  const views = new Set<string>();
  const pending: Array<{ c: PyClass; own: boolean }> = [{ c: own, own: true }];
  while (pending.length) {
    const { c, own: isOwn } = pending.shift()!;
    const key = `${c.f.file}:${c.line}`;
    if (views.has(key)) continue;
    views.add(key);
    const body = c.f.sc.slice(linePos(c.f, c.line + 1), c.end < c.f.starts.length ? linePos(c.f, c.end + 1) : c.f.sc.length);
    for (const m of body.matchAll(DECLARES_DRF)) {
      const type = m[1] as DrfType;
      if (declares.has(type) && !isOwn) continue;
      declares.add(type);
      // The view's own are already read by `endpointDecorators`; those of a repo parent class are added here.
      if (isOwn) continue;
      const fromCommit = linePos(c.f, c.line + 1) + m.index! + m[0].length;
      const list = /^\s*[[(]([^\])]*)[\])]/.exec(c.f.sc.slice(fromCommit));
      for (const n of (list?.[1] ?? "").split(",").map((x) => x.trim()).filter(Boolean)) {
        const name = n.split(".").pop()!;
        if (PUBLIC.test(name)) continue;
        inherited.push(reg(c.f, name, lineOf(c.f, fromCommit), "class", {}, type === "throttle" ? "limit" : type === "authentication" ? "middleware" : wrapperRole(name, "guard")));
      }
    }
    for (const b of c.bases) {
      if (DRF_CLASS.test(b)) isDrf = true;
      const parent = ofRepo(b);
      if (parent) pending.push({ c: parent, own: false });
    }
  }
  return isDrf ? { declares, inherited } : null;
}

// ---------- JVM (Spring)

function jvmRegistrations(f: Source): Registry[] {
  const out: Registry[] = [];
  // Servlet filters and interceptors: a class that implements them (with @Component/@Configuration or registered).
  for (const m of f.t.matchAll(/\bclass\s+(\w+)[^{]*?\b(?:extends|implements|:)\s+[^{]*?\b(OncePerRequestFilter|GenericFilterBean|Filter|HandlerInterceptor|HandlerInterceptorAdapter|WebFilter|AbstractAuthenticationProcessingFilter)\b/g)) {
    if (m[2] === "Filter" && !/import\s+(?:javax|jakarta)\.servlet\.(?:\*|Filter)\b/.test(f.t + f.sc)) continue;
    const name = m[1]!;
    // An interceptor registered with routes: `registry.addInterceptor(new X()).addPathPatterns("/api/**")` (in another
    // class: looked up when joining).
    out.push(reg(f, name, lineOf(f, m.index!), "global", {}, wrapperRole(name, "middleware")));
  }
  for (const m of f.t.matchAll(/@(RestControllerAdvice|ControllerAdvice)\b[^]*?\bclass\s+(\w+)/g)) out.push(reg(f, m[2]!, lineOf(f, m.index!), "global", {}, "error_handling"));
  // Spring Security: the chain requires identity only on the routes its rules protect (`authenticated()`,
  // `hasRole(…)`…); those with `permitAll()` and those no rule decides carry no guard (it stays as middleware).
  for (const m of f.t.matchAll(/\b(?:SecurityFilterChain|SecurityWebFilterChain)\s+(\w+)\s*\(/g)) {
    const rules = springRules(f, m.index! + m[0].length - 1);
    out.push(reg(f, m[1]!, lineOf(f, m.index!), "global", { byPath: (method, path) => (rules(method, path) === "requires" ? "guard" : "middleware") }, "middleware"));
  }
  return out;
}

/** An Ant/Spring pattern (`/public/**`, `/users/*`, `/a/{id}`) as an expression over the endpoint's path. */
function patternAnt(p: string): RegExp {
  const body = p
    .replace(/\/\*\*$/, "\u0000")
    .split(/(\*\*|\*|\{[^}]*\}|\u0000)/)
    .map((x) => (x === "**" ? ".*" : x === "*" ? "[^/]*" : x === "\u0000" ? "(?:/.*)?" : /^\{.*\}$/.test(x) ? "[^/]+" : x.replace(/[.+?^$()|[\]\\]/g, "\\$&")))
    .join("");
  return new RegExp(`^${body}/?$`);
}

/**
 * Authorization rules of a `SecurityFilterChain` in order (the first that matches wins, as in Spring), and that of
 * `anyRequest()`/`anyExchange()`. Returns what it decides for an endpoint: `allows`, `requires` or `null` if none says.
 */
function springRules(f: Source, openParams: number): (method: string, path: string) => "allows" | "requires" | null {
  const endParams = close(f.t, openParams);
  const opens = endParams < 0 ? -1 : f.t.indexOf("{", endParams);
  const closing = opens < 0 ? -1 : close(f.t, opens);
  if (closing < 0) return () => null;
  const body = f.t.slice(opens, closing);
  const REQUIRE = /^(?:authenticated|fullyAuthenticated|hasRole|hasAnyRole|hasAuthority|hasAnyAuthority|access|denyAll|hasIpAddress|rememberMe)$/;
  // `unknown`: the patterns are not strings (a constant, an array): that rule may or may not decide the route.
  const rules: Array<{ method?: string; patterns: RegExp[]; allows: boolean; unknown?: true }> = [];
  let rest: boolean | null = null;
  const decision = (verb: string): boolean | null => (verb === "permitAll" ? true : REQUIRE.test(verb) ? false : null);
  for (const m of body.matchAll(/\b(requestMatchers|antMatchers|mvcMatchers|pathMatchers|regexMatchers|anyRequest|anyExchange)\s*\(/g)) {
    const pos = opens + m.index! + m[0].length - 1;
    const { args, closing: c } = parseArguments(f, pos);
    const verb = /^\s*\.\s*(\w+)\s*\(/.exec(f.t.slice(c + 1, c + 80))?.[1];
    const d = verb ? decision(verb) : null;
    if (d === null) continue;
    if (m[1] === "anyRequest" || m[1] === "anyExchange") {
      if (rest === null) rest = d;
      continue;
    }
    const method = args.map((a) => /^HttpMethod\.(\w+)$/.exec(a.text)?.[1]).find(Boolean);
    const patterns = args.flatMap((a) => {
      const t = /^"([^"]*)"$/.exec(a.text)?.[1];
      if (t === undefined) return [];
      try {
        return [m[1] === "regexMatchers" ? new RegExp(`^${t.replace(/\\\\/g, "\\")}$`) : patternAnt(t)];
      } catch {
        return [];
      }
    });
    const withoutText = args.some((a) => !/^"[^"]*"$/.test(a.text) && !/^HttpMethod\.\w+$/.test(a.text));
    rules.push({ ...(method ? { method } : {}), patterns: patterns.length ? patterns : withoutText ? [] : [/.*/], allows: d, ...(withoutText ? { unknown: true as const } : {}) });
  }
  // DSL de Kotlin: `authorize("/public/**", permitAll)`, `authorize(HttpMethod.GET, "/x", authenticated)`, `authorize(anyRequest, authenticated)`.
  for (const m of f.sc.slice(opens, closing).matchAll(/\bauthorize\s*\(\s*(?:HttpMethod\.(\w+)\s*,\s*)?(?:"([^"]*)"|(anyRequest|anyExchange))\s*,\s*(\w+)/g)) {
    const d = decision(m[4]!);
    if (d === null) continue;
    if (m[3]) {
      if (rest === null) rest = d;
    } else rules.push({ ...(m[1] ? { method: m[1] } : {}), patterns: [patternAnt(m[2]!)], allows: d });
  }
  const decide = (i: number, method: string, path: string): "allows" | "requires" | null => {
    for (; i < rules.length; i++) {
      const r = rules[i]!;
      if (r.method && r.method !== method) continue;
      if (r.patterns.some((p) => p.test(path))) return r.allows ? "allows" : "requires";
      // A rule that cannot be read either decides or lets the following ones through: it is only asserted if it makes
      // no difference.
      if (r.unknown) {
        const next = decide(i + 1, method, path);
        return next === (r.allows ? "allows" : "requires") ? next : null;
      }
    }
    return rest === null ? null : rest ? "allows" : "requires";
  };
  return (method, path) => decide(0, method, path);
}

/** Routes of `addInterceptor(new X()).addPathPatterns("/a/**")` in any JVM source: X → prefixes. */
function interceptorsPatterns(sources: Source[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const f of sources) {
    if (f.echo !== "jvm") continue;
    for (const m of f.t.matchAll(/addInterceptor\s*\(/g)) {
      const { args, closing } = parseArguments(f, m.index! + m[0].length - 1);
      const n = args[0] && expressionName(args[0].text);
      const p = /^\s*\.\s*addPathPatterns\s*\(/.exec(f.t.slice(closing + 1, closing + 80));
      if (n && p) out.set(n, prefixesOf(parseArguments(f, closing + 1 + p[0].length - 1).args));
    }
  }
  return out;
}

// ---------- .NET (ASP.NET Core)

const NO_WRAP_NET = /^(?:Routing|Endpoints|StaticFiles|DefaultFiles|FileServer|Swagger|SwaggerUI|SpaStaticFiles|Spa|ReDoc|WebSockets|Hsts|HttpsRedirection|DeveloperExceptionPage|Https|Mvc|MvcWithDefaultRoute|Blazor\w*|Antiforgery|PathBase|Status\w+|Welcome\w*|Directory\w*)$/;
function dotnetRegistrations(f: Source): Registry[] {
  const out: Registry[] = [];
  for (const m of f.t.matchAll(/\b(\w+)\s*\.\s*Use([A-Z]\w*)\s*(?:<\s*([\w.]+)\s*>)?\s*\(/g)) {
    if (!IS_APP.test(m[1]!) && !/^(?:app|application|webApp)$/i.test(m[1]!)) continue;
    const name = m[2] === "Middleware" && m[3] ? m[3].split(".").pop()! : m[2]!;
    if (m[2] !== "Middleware" && NO_WRAP_NET.test(name)) continue;
    // `UseAuthentication` only identifies the user; `UseAuthorization` requires something only on endpoints with
    // `[Authorize]`/`RequireAuthorization` (which come out separately) or if there is a default policy
    // (`FallbackPolicy`).
    const role =
      name === "Authentication" ? "middleware" : name === "Authorization" ? (/\bFallbackPolicy\s*=/.test(f.sc) ? "guard" : "middleware") : wrapperRole(name, "middleware");
    out.push(reg(f, name, lineOf(f, m.index!), "global", {}, role));
  }
  // Global filters: `options.Filters.Add<X>()` / `Filters.Add(new X())` / `Filters.Add(typeof(X))`.
  for (const m of f.t.matchAll(/\bFilters\s*\.\s*Add(?:Service)?\s*(?:<\s*([\w.]+)\s*>)?\s*\(/g)) {
    const a = parseArguments(f, m.index! + m[0].length - 1).args[0];
    const n = m[1]?.split(".").pop() ?? (a ? expressionName(a.text) : null);
    if (n) out.push(reg(f, n, lineOf(f, m.index!), "global", {}, wrapperRole(n)));
  }
  // Minimal API: `var g = app.MapGroup("/x").RequireAuthorization().AddEndpointFilter<F>()`.
  for (const m of f.t.matchAll(/\b(?:var\s+)?(\w+)\s*=\s*\w+\s*\.\s*MapGroup\s*\(/g)) {
    const { closing } = parseArguments(f, m.index! + m[0].length - 1);
    for (const r of netChain(f, closing + 1)) out.push({ ...r, scope: "group", receiver: m[1]! });
  }
  return out;
}

/** `.RequireAuthorization()`, `.AddEndpointFilter<X>()`, `.RequireRateLimiting(…)`, `.RequireCors(…)` encadenados. */
function netChain(f: Source, fromCommit: number): Registry[] {
  const out: Registry[] = [];
  let k = fromCommit;
  for (let i = 0; i < 12; i++) {
    const s = /^\s*\.\s*(\w+)\s*(?:<\s*([\w.]+)\s*>)?\s*\(/.exec(f.t.slice(k, k + 200));
    if (!s) break;
    const opens = k + s[0].length - 1;
    const { args, closing } = parseArguments(f, opens);
    const l = lineOf(f, k + s[0].indexOf(s[1]!));
    if (s[1] === "RequireAuthorization") out.push(reg(f, "RequireAuthorization", l, "path", {}, "guard"));
    else if (s[1] === "RequireRateLimiting") out.push(reg(f, "RequireRateLimiting", l, "path", {}, "limit"));
    else if (s[1] === "RequireCors") out.push(reg(f, "RequireCors", l, "path", {}, "cors"));
    else if (s[1] === "AddEndpointFilter" || s[1] === "AddEndpointFilterFactory") {
      const n = s[2]?.split(".").pop() ?? (args[0] ? expressionName(args[0].text) : null);
      out.push(reg(f, n ?? "(anonymous)", l, "path"));
    }
    k = closing + 1;
  }
  return out;
}

// ---------- Go (gin, chi, echo, fiber, gorilla, net/http)

/** A Go function, named or written in place (`func(r chi.Router) { … }`), and the brace range of its body. */
interface GoFunction {
  pos: number;
  opens: number;
  closing: number;
  literal: boolean;
  /** Literal: the name of its first parameter (`r` in `func(r chi.Router)`). */
  param: string | null;
}

/** The functions of a Go source that have a body (not the `func(…)` types of a signature or a field). */
function goFunctions(f: Source): GoFunction[] {
  const t = f.t;
  const out: GoFunction[] = [];
  const blanks = (k: number) => {
    while (k < t.length && (t[k] === " " || t[k] === "\t")) k++;
    return k;
  };
  for (const m of t.matchAll(/\bfunc\b/g)) {
    let k = blanks(m.index! + 4);
    let params = -1;
    if (t[k] === "(") {
      params = k;
      const c = close(t, k);
      if (c < 0) continue;
      k = blanks(c + 1);
    }
    // `func main(`, `func (h *H) Crear(`, `func Map[T any](`: named. Unnamed and with parameters: literal.
    const name = /^[A-Za-z_]\w*(?=\s*[([])/.exec(t.slice(k, k + 200));
    const literal = !name;
    if (name) {
      k = blanks(k + name[0].length);
      if (t[k] === "[") {
        const c = close(t, k);
        if (c < 0) continue;
        k = blanks(c + 1);
      }
      if (t[k] !== "(") continue;
      params = k;
      const c = close(t, k);
      if (c < 0) continue;
      k = c + 1;
    } else if (params < 0) continue;
    // The body: the first top-level `{` on the same line, skipping the `interface{}`/`struct{}` of the return type.
    let opens = -1, depth = 0;
    for (let j = k; j < t.length && t[j] !== "\n"; j++) {
      const c = t[j]!;
      if (c === "(" || c === "[") depth++;
      else if (c === ")" || c === "]") {
        if (--depth < 0) break;
      } else if (c === "{" && depth === 0) {
        if (/\b(?:interface|struct)\s*$/.test(t.slice(k, j))) {
          const c2 = close(t, j);
          if (c2 < 0) break;
          j = c2;
          continue;
        }
        opens = j;
        break;
      } else if (depth === 0 && (c === "=" || c === ";" || c === ",")) break;
    }
    if (opens < 0) continue;
    const closing = close(t, opens);
    if (closing < 0) continue;
    const param = literal ? (/^\(\s*([A-Za-z_]\w*)\s+[^,)\s]/.exec(t.slice(params, params + 200))?.[1] ?? null) : null;
    out.push({ pos: m.index!, opens, closing, literal, param });
  }
  return out;
}

/** The innermost function whose body contains the position. */
const functionIn = (fs: GoFunction[], pos: number): GoFunction | null =>
  fs.reduce<GoFunction | null>((best, x) => (x.opens < pos && pos < x.closing && (!best || x.opens > best.opens) ? x : best), null);

/** Index of the opener matching the closer at `i` (backwards, over the string-less text), or -1. */
function openFrom(t: string, i: number): number {
  let depth = 0;
  for (let k = i; k >= 0; k--) {
    if (CLOSE.includes(t[k]!)) depth++;
    else if (OPEN.includes(t[k]!) && --depth === 0) return k;
  }
  return -1;
}

/** The `(` of the call that `pos` is an argument of (if the nearest opener is a brace, it is not an argument): -1. */
function enclosingCall(t: string, pos: number): number {
  let depth = 0;
  for (let k = pos - 1; k >= 0; k--) {
    const c = t[k]!;
    if (CLOSE.includes(c)) depth++;
    else if (OPEN.includes(c)) {
      if (depth === 0) return c === "(" ? k : -1;
      depth--;
    }
  }
  return -1;
}

/**
 * `r.With(a, b).Group(func(r chi.Router) { … })`: the arguments of the chain's `With` calls that receive the function
 * written in place, which wrap what is declared in its body.
 */
function callWith(f: Source, fn: GoFunction): Arg[] {
  const out: Arg[] = [];
  const first = enclosingCall(f.t, fn.pos);
  let k = first;
  while (k > 0) {
    const before = /\.\s*(\w+)\s*$/.exec(f.t.slice(Math.max(0, k - 200), k));
    if (!before) break;
    const point = k - before[0].length;
    if (before[1] === "With" && k !== first) out.unshift(...parseArguments(f, k).args);
    let j = point - 1;
    while (j >= 0 && /\s/.test(f.t[j]!)) j--;
    if (f.t[j] !== ")") break;
    k = openFrom(f.t, j);
  }
  return out;
}

function goRegistrations(f: Source): Registry[] {
  const out: Registry[] = [];
  const roots = new Set<string>();
  const fns = goFunctions(f);
  // Lexical scope: what is registered inside a function holds until the end of its body (from the registration line).
  const untilEnd = (fromCommit: number): Partial<Registry> => {
    const fn = functionIn(fns, fromCommit);
    return fn ? { range: [lineOf(f, fromCommit), lineOf(f, fn.closing)] } : {};
  };
  for (const m of f.t.matchAll(/\b(\w+)\s*:?=\s*(gin\.(Default|New)|chi\.NewRouter|echo\.New|fiber\.New|mux\.NewRouter|http\.NewServeMux)\s*\(/g)) {
    roots.add(m[1]!);
    // gin.Default() brings Logger and Recovery.
    if (m[3] === "Default") {
      const l = lineOf(f, m.index!);
      out.push(reg(f, "gin.Logger", l, "global", {}, "log"), reg(f, "gin.Recovery", l, "global", {}, "error_handling"));
    }
  }
  for (const m of f.t.matchAll(/\b(\w+)\s*\.\s*(Use|Pre|UseMiddleware)\s*\(/g)) {
    const receiver = m[1]!;
    // chi: `r.Group(func(r chi.Router) { r.Use(X); … })` / `r.Route("/x", func(r chi.Router) { … })`: the inner `r` is
    // the function's parameter, not the root router; `X` wraps only what is declared afterwards in that body (and in
    // its nested functions).
    const fn = functionIn(fns, m.index!);
    const local = !!fn?.literal && fn.param === receiver;
    const global = !local && roots.has(receiver);
    for (const a of parseArguments(f, m.index! + m[0].length - 1).args) {
      if (/^['"`]/.test(a.text)) continue;
      const n = expressionName(a.text) ?? "(anonymous)";
      const extra: Partial<Registry> = local ? { range: [lineOf(f, m.index!), lineOf(f, fn!.closing)] } : global ? {} : { receiver, ...untilEnd(m.index!) };
      out.push(reg(f, n, lineOf(f, a.pos), global ? "global" : "group", extra));
    }
  }
  // Groups with middleware: `api := r.Group("/api", auth)` (gin, echo); chi `r.With(mw)` goes per route.
  for (const m of f.t.matchAll(/\b(\w+)\s*:?=\s*\w+\s*\.\s*Group\s*\(/g)) {
    const { args } = parseArguments(f, m.index! + m[0].length - 1);
    for (const a of args.slice(1)) {
      const n = expressionName(a.text);
      if (n) out.push(reg(f, n, lineOf(f, a.pos), "group", { receiver: m[1]!, ...untilEnd(m.index!) }));
    }
  }
  // chi: `r.With(mw).Group(func(r chi.Router) { … })`: the `With` middleware wraps what is in the body.
  for (const fn of fns) {
    if (!fn.literal) continue;
    for (const a of callWith(f, fn)) {
      const n = expressionName(a.text);
      if (n) out.push(reg(f, n, lineOf(f, a.pos), "group", { range: [lineOf(f, fn.opens), lineOf(f, fn.closing)] }));
    }
  }
  return out;
}

function goPath(f: Source, line: number): Registry[] {
  const out: Registry[] = [];
  const ini = linePos(f, line);
  const window = f.t.slice(ini, linePos(f, line + 2));
  const r = CALL_PATH.exec(window);
  if (!r) return out;
  // chi: `r.With(auth).Get(…)`.
  const before = f.t.slice(ini, ini + r.index + r[0].length);
  for (const w of before.matchAll(/\.\s*With\s*\(/g)) {
    for (const a of parseArguments(f, ini + w.index! + w[0].length - 1).args) {
      const n = expressionName(a.text);
      if (n) out.push(reg(f, n, lineOf(f, a.pos), "path"));
    }
  }
  const { args } = parseArguments(f, ini + r.index + r[0].length - 1);
  const rest = /^['"`]/.test(args[0]?.text ?? "") ? args.slice(1) : args;
  if (!rest.length) return out;
  // echo puts the middleware after the handler: `e.GET("/x", h, mw)`.
  const echo = /labstack\/echo/.test(f.sc);
  const mws = echo ? rest.slice(1) : rest.slice(0, -1);
  for (const a of mws) {
    const n = expressionName(a.text);
    if (n) out.push(reg(f, n, lineOf(f, a.pos), "path"));
  }
  out.push(...handlerWrapper(f, echo ? rest[0]! : rest[rest.length - 1]!));
  return out;
}

// ---------- Ruby (Rails)

function rubyRegistrations(f: Source, _unused: Map<string, Source>): Registry[] {
  const out: Registry[] = [];
  for (const m of f.sc.matchAll(/config\.middleware\.(?:use|insert_before|insert_after|insert)\s*\(?\s*(?:[\w:"']+\s*,\s*)?([A-Z][\w:]*)/g)) out.push(reg(f, m[1]!.split("::").pop()!, lineOf(f, m.index!), "global"));
  return out;
}

/** `before_action :x, only: [:a]` of a Rails controller (and of its parents in `app/controllers`). */
function railsActions(f: Source, allSources: Map<string, Source>, seen = new Set<string>()): Registry[] {
  if (seen.has(f.file)) return [];
  seen.add(f.file);
  const out: Registry[] = [];
  const c = /^\s*class\s+([\w:]+)\s*<\s*([\w:]+)/m.exec(f.sc);
  if (c) {
    const parent = c[2]!.split("::").pop()!.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
    const dir = f.file.slice(0, f.file.lastIndexOf("/") + 1);
    const pf = allSources.get(`${dir}${parent}.rb`) ?? [...allSources.values()].find((x) => x.file.endsWith(`/controllers/${parent}.rb`));
    if (pf) out.push(...railsActions(pf, allSources, seen));
  }
  const list = (s: string | undefined) => (s ? [...s.matchAll(/:(\w+)|['"](\w+)['"]/g)].map((x) => (x[1] ?? x[2])!) : undefined);
  for (const m of f.sc.matchAll(/^\s*(skip_before_action|prepend_before_action|before_action|around_action|before_filter)\s+([^\n]+)/gm)) {
    const solo = list(/\bonly:\s*(\[[^\]]*\]|:\w+)/.exec(m[2]!)?.[1]);
    const except = list(/\bexcept:\s*(\[[^\]]*\]|:\w+)/.exec(m[2]!)?.[1]);
    for (const n of m[2]!.replace(/\b(?:only|except|if|unless|raise)\s*:.*$/, "").matchAll(/:(\w+[!?]?)/g)) {
      out.push(reg(f, n[1]!, lineOf(f, m.index!), "class", { ...(solo ? { only: solo } : {}), ...(except ? { except } : {}), ...(m[1] === "skip_before_action" ? { removes: true } : {}) }));
    }
  }
  return out;
}

// ------------------------------------------------------------------ juntar

const SCOPE_RANGE: Record<WrapperScope, number> = { global: 0, group: 1, class: 2, path: 3 };
const startsWith = (path: string, prefix: string) => prefix === "/" || path === prefix || path.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`);

/** Receiver of the route declared on the line (`router` in `router.get(…)`), or null. */
function receiverIn(f: Source, line: number): string | null {
  const r = CALL_PATH.exec(f.t.slice(linePos(f, line), linePos(f, line + 2)));
  if (r) return r[1]!;
  // Python: the route decorator (`@router.get(…)`) may be above the `def` line.
  const py = [...f.t.slice(linePos(f, Math.max(1, line - 4)), linePos(f, line + 2)).matchAll(/@(\w+)\s*\.\s*(?:get|post|put|patch|delete|route|api_route)\s*\(/g)];
  return py.length ? py[py.length - 1]![1]! : null;
}

/** Rails action of an endpoint: the controller method on that line, or the `to: "c#a"` / `resources` of routes.rb. */
function railsAction(f: Source, line: number, ep: RawEndpoint, allSources: Map<string, Source>): { controller: Source; action: string } | null {
  if (/controllers\//.test(f.file)) {
    for (let i = line; i >= 1; i--) {
      const d = /^\s*def\s+(\w+[!?]?)/.exec(lineText(f, i));
      if (d) return { controller: f, action: d[1]! };
    }
    return null;
  }
  const s = lineText(f, line);
  const to = /(?:to:|=>)\s*['"]([\w/]+)#(\w+)['"]/.exec(s);
  const ctrl = (n: string) => [...allSources.values()].find((x) => x.file.endsWith(`controllers/${n}_controller.rb`));
  if (to) {
    const c = ctrl(to[1]!);
    return c ? { controller: c, action: to[2]! } : null;
  }
  const rs = /^\s*resources?\s+:(\w+)/.exec(s);
  if (rs) {
    const c = ctrl(rs[1]!);
    const withId = /\{[^}]+\}$/.test(ep.path);
    const action = ({ GET: withId ? "show" : "index", POST: "create", PUT: "update", PATCH: "update", DELETE: "destroy" } as Record<string, string>)[ep.method];
    return c && action ? { controller: c, action } : null;
  }
  return null;
}

/**
 * Reads the wrapper of each HTTP endpoint in the repo and stores it in `wraps` (in order). `symbols` resolves a
 * wrapper's name to a repo symbol (`file#Symbol`) so that `impact` and `who_calls` reach it from the code.
 */
export function repoWrappers(repo: SourceRepo, x: Extraction): void {
  const eps = x.endpoints.filter((e) => hasHttpWrapper(e.method));
  if (!eps.length) return;
  const packages = new Set(eps.map((e) => e.package));
  const echoes = new Set(eps.flatMap((e) => [e.file, e.declared?.file ?? e.file].map(wrapperEcosystem)).filter(Boolean));
  const allSources = new Map<string, Source>();
  for (const a of repo.files) {
    const echo = wrapperEcosystem(a);
    if (!echo || !echoes.has(echo) || !packages.has(packageOf(repo, a)) || /(?:^|\/)(?:node_modules|vendor|dist|build|__tests__|tests?|spec)\//.test(a) || /\.(?:test|spec|d)\.[cm]?[jt]sx?$/.test(a)) continue;
    const f = source(repo, a, echo);
    if (f) allSources.set(a, f);
  }
  const sources = [...allSources.values()];
  const registrations = sources.flatMap((f) => registrationsOf(f, allSources));
  const procs = trpcProcedures(sources.filter((f) => f.echo === "js"));
  const patterns = interceptorsPatterns(sources);
  for (const r of registrations) if (patterns.has(r.name)) r.prefixes = patterns.get(r.name)!;
  const symbol = symbolsIndex(x.files);

  for (const ep of eps) {
    const decl = ep.declared ?? { file: ep.file, line: ep.line };
    const fd = allSources.get(decl.file), fh = allSources.get(ep.file);
    const echo = wrapperEcosystem(decl.file);
    const receiver = fd ? receiverIn(fd, decl.line) : null;
    // DRF: the `REST_FRAMEWORK` defaults apply to DRF views that do not declare their own.
    const drf = fh?.echo === "python" && registrations.some((r) => r.drf && r.package === ep.package) ? drfView(fh, ep.line, sources) : null;
    const list: Registry[] = [];
    for (const r of registrations) {
      if (r.package !== ep.package || r.echo !== echo) continue;
      if (r.scope === "global") {
        if (r.drf && (!drf || drf.declares.has(r.drf))) continue;
        if (r.file === decl.file && r.line > decl.line && !r.receiver) continue;
        if (r.prefixes && !r.prefixes.some((p) => startsWith(ep.path, p))) continue;
        // express-jwt and similar: `.unless({ path: [...] })` leaves those routes out.
        if (r.excludes?.some((x) => (!x.methods || x.methods.includes(ep.method)) && (typeof x.path === "string" ? normalizePath(x.path) === ep.path : x.path.test(ep.path)))) continue;
        // Laravel group by routes file (`api` → routes/api.php).
        if (r.receiver && !decl.file.endsWith(r.receiver)) continue;
        const role = r.byPath?.(ep.method, ep.path);
        list.push(role && role !== r.role ? { ...r, role } : r);
      } else if (r.scope === "group" && r.file === decl.file && (r.range || r.receiver)) {
        // A range (a group's body) and a receiver (the group's router): if both are present, both must match.
        const inRange = !r.range || (decl.line >= r.range[0] && decl.line <= r.range[1]);
        const ofReceiver = !r.receiver || (r.receiver === receiver && r.line < decl.line);
        if (inRange && ofReceiver) list.push(r);
      }
    }
    if (fd) {
      // tRPC: the procedure is in the handler (`x = protectedProcedure.input(…).mutation(…)`), not where it is mounted.
      if (fd.echo === "js") list.push(...jsPath(fd, decl.line, procs), ...(fh && fh !== fd ? jsPath(fh, ep.line, procs, true) : []));
      if (fd.echo === "php") {
        // The middleware the controller declares (constructor or `HasMiddleware`) for the action it serves.
        const a = laravelAction(fh, ep.line, fd, decl.line, allSources);
        if (a) list.push(...controllerMiddleware(a.f, a.line, a.action));
        list.push(...phpPath(fd, decl.line));
      }
      if (fd.echo === "go") list.push(...goPath(fd, decl.line));
      if (fd.echo === "dotnet") {
        const r = CALL_PATH.exec(fd.t.slice(linePos(fd, decl.line), linePos(fd, decl.line + 2)));
        if (r) list.push(...netChain(fd, parseArguments(fd, linePos(fd, decl.line) + r.index + r[0].length - 1).closing + 1));
      }
      if (fd.echo === "ruby") {
        const a = railsAction(fd, decl.line, ep, allSources);
        if (a) for (const r of railsActions(a.controller, allSources)) if ((!r.only || r.only.includes(a.action)) && !r.except?.includes(a.action)) list.push(r);
      }
    }
    // Decorators, annotations and attributes of the handler and its class (Nest, Python, Spring, ASP.NET, Symfony).
    if (fh && fh.echo !== "go" && fh.echo !== "ruby") {
      // In Nest, `@Public()` is not the framework's: it is metadata (`SetMetadata(KEY, true)`) that only turns off a
      // guard that reads it (`reflector.getAllAndOverride(KEY, …)`). The guard is removed only if its code reads that
      // key (dec. 279).
      // In ASP.NET, Spring and DRF the framework honors the mark. DRF's `AllowAny` only replaces DRF permissions (the
      // defaults no longer apply because the view declares its
      // own): it does not turn off a Django guard that runs earlier (a middleware that requires a session).
      const removes =
        fh.echo === "js" ? (mark: string, g: Registry) => readsMarkPublic(mark, g.name, sources) : fh.echo === "python" ? (mark: string, g: Registry) => mark !== "AllowAny" || g.scope === "class" || g.scope === "path" : () => true;
      const d = endpointDecorators(fh, ep.line, removes);
      if (d.public) for (let i = list.length - 1; i >= 0; i--) if (list[i]!.role === "guard" && removes(d.public, list[i]!)) list.splice(i, 1);
      list.push(...(drf?.inherited.filter((r) => !(d.public && r.role === "guard")) ?? []), ...d.class, ...d.path);
    }
    // What is removed (`skip_before_action`, `withoutMiddleware`) takes out the earlier one with that name.
    const chain: Registry[] = [];
    for (const r of list) {
      if (r.removes) {
        for (let i = chain.length - 1; i >= 0; i--) if (chain[i]!.name === r.name) chain.splice(i, 1);
        continue;
      }
      if (!chain.some((c) => c.name === r.name && c.file === r.file && c.line === r.line)) chain.push(r);
    }
    chain.sort((a, b) => SCOPE_RANGE[a.scope] - SCOPE_RANGE[b.scope] || (a.scope === "global" ? a.file.localeCompare(b.file) : 0) || (a.file === b.file ? a.line - b.line : 0));
    if (!chain.length) continue;
    // A "current user" (`currentUser`, `get_current_user`) is a guard only if its code rejects the request (401, 403,
    // an authentication exception); if it only attaches who the user is, it is middleware (dec. 279).
    // `svc: X = Depends(get_service)`: if the function does not reject requests, it is an injection provider (what the
    // handler receives), not something that wraps the endpoint; if it rejects (401/403), it is a guard (dec. 295,
    // exposed by the bench).
    for (let i = chain.length - 1; i >= 0; i--) {
      const r = chain[i]!;
      if (!r.provider) continue;
      if (rejectsOrder(r.name, sources)) chain[i] = { ...r, role: "guard" };
      else chain.splice(i, 1);
    }
    if (!chain.length) continue;
    // The same for any repo piece the name did not classify (`requireMember`, `onlyStaff`): if its code answers 401/403
    // or throws an authentication exception, it rejects requests and is a guard (dec. 295).
    for (let i = 0; i < chain.length; i++) {
      const r = chain[i]!;
      if ((/current_?user/i.test(r.name) || r.role === "middleware") && r.role !== "guard" && rejectsOrder(r.name, sources)) chain[i] = { ...r, role: "guard" };
    }
    ep.wraps = chain.map((r) => {
      const s = r.symbol ?? (r.noSymbol ? undefined : symbol(r.inline ? "(anonymous)" : r.name, r.file, r.line));
      return { name: r.name, role: r.role, scope: r.scope, file: r.file, line: r.line, ...(s ? { symbol: s } : {}) };
    });
  }
}

/** A route matches an extractor's: equal, or with a trailing `*` as a prefix (`/api/*`). */
const pathMatches = (path: string, pattern: string | undefined) => !pattern || (pattern.endsWith("*") ? startsWith(path, pathPrefix(pattern)) : path === pattern);

/**
 * Applies what the extractors declared: adds their wrappers (to the endpoints of the file's package, or to those of
 * `method`/`path`) and removes those they asked to take out. Without `scope`, `path` if it names an exact route,
 * `group` if it is a prefix and `global` if it says nothing. Without `role`, by the name.
 */
export function applyExtractorWrappers(repo: SourceRepo, x: Extraction): void {
  const e = x.extractorWrappers;
  if (!e) return;
  for (const ep of x.endpoints) {
    if (!hasHttpWrapper(ep.method)) continue;
    let list = ep.wraps ?? [];
    for (const q of e.remove) if ((!q.method || q.method === ep.method) && pathMatches(ep.path, q.path)) list = list.filter((w) => w.name !== q.name);
    for (const a of e.add) {
      if ((a.method && a.method !== ep.method) || !pathMatches(ep.path, a.path) || (!a.path && !a.method && packageOf(repo, a.file) !== ep.package)) continue;
      if (list.some((w) => w.name === a.name && w.file === a.file && w.line === a.line)) continue;
      const scope = a.scope ?? (a.path && !a.path.endsWith("*") ? "path" : a.path ? "group" : "global");
      list = [...list, { name: a.name, role: a.role ?? wrapperRole(a.name), scope, file: a.file, line: a.line, ...(a.symbol ? { symbol: a.symbol } : {}) }];
    }
    list = list.map((w, i) => ({ w, i })).sort((p, q) => SCOPE_RANGE[p.w.scope] - SCOPE_RANGE[q.w.scope] || p.i - q.i).map((p) => p.w);
    if (list.length) ep.wraps = list;
    else delete ep.wraps;
  }
  delete x.extractorWrappers;
}

/**
 * Repo symbol of a wrapper by its name: in the same file, or unique in the repo (function, class, constant or method by
 * its short name). An anonymous one goes to the symbol that contains it (`initMiddlewares`, `protectedProcedure`).
 */
function symbolsIndex(files: RawFile[]): (name: string, file: string, line: number) => string | undefined {
  const byName = new Map<string, string[]>();
  for (const a of files)
    for (const s of IS_TEST.test(a.path) ? [] : a.symbols) {
      if (!/^(?:function|class|constant|method|object|variable)$/.test(s.type)) continue;
      for (const k of new Set([s.name, s.name.split(".").pop()!])) (byName.get(k) ?? byName.set(k, []).get(k)!).push(`${a.path}#${s.name}`);
    }
  const byPath = new Map(files.map((a) => [a.path, a]));
  return (name, file, line) => {
    if (name === "(anonymous)") {
      const s = byPath.get(file)?.symbols.filter((x) => x.line <= line && (x.end ?? x.line) >= line && x.type !== "class").pop();
      return s ? `${file}#${s.name}` : undefined;
    }
    const short = name.split(/[.:]/).pop()!.replace(/[!?]$/, "");
    const cs = byName.get(name) ?? byName.get(short) ?? [];
    const same = cs.filter((c) => c.startsWith(`${file}#`));
    // A class wins over its methods (`AuthGuard` → the class, not `AuthGuard.canActivate`).
    const choose = (xs: string[]) => {
      const exact = xs.filter((c) => c.slice(c.indexOf("#") + 1) === short || c.slice(c.indexOf("#") + 1) === name);
      return exact.length === 1 ? exact[0] : xs.length === 1 ? xs[0] : undefined;
    };
    return choose(same) ?? choose(cs);
  };
}

const IS_TEST = /(?:^|\/)(?:__tests__|tests?|specs?|spec)\/|[._-](?:test|spec)s?\.\w+$|_test\.go$|Tests?\.(?:java|kt|cs)$/;

