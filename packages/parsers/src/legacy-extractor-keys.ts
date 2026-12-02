/**
 * Extractors written before the English rename print their JSON with Spanish keys (`simbolos`, `archivo`, `linea`…) and
 * Spanish values (`"verbo": "escribe"`). They are still accepted: `legacyOutput` translates that output to the current
 * protocol before it is validated, so an approved extractor of an existing brain keeps working without being rewritten.
 * Current keys win: a key is only translated when its English twin is not already there.
 */

/** Section names of the extractor output (and of the list of previous outputs). */
const SECTIONS: Record<string, string> = {
  simbolos: "symbols",
  invocaciones: "invocations",
  referencias: "references",
  llamadas: "calls",
  pantallas: "screens",
  navegaciones: "navigations",
  accesos: "accesses",
  esquema: "schema",
  eventos: "events",
  importa: "imports",
  componentes: "components",
  usos: "uses",
  efectos: "effects",
  envuelve: "wraps",
  quitar: "remove",
};

/** Keys inside the items of a section (and inside the nested `from`/`toward`/`handler`/`component`/`dispatch`/`binding`/`columns` objects). */
const KEYS: Record<string, string> = {
  archivo: "file",
  linea: "line",
  fin: "end",
  nombre: "name",
  tipo: "type",
  simbolo: "symbol",
  desde: "from",
  hacia: "toward",
  metodo: "method",
  ruta: "path",
  componente: "component",
  llamada: "call",
  despacho: "dispatch",
  por: "by",
  liga: "binding",
  a: "to",
  de: "of",
  abstracto: "abstract",
  si_falla: "on_failure",
  tabla: "table",
  columnas: "columns",
  soloColumnas: "onlyColumns",
  verbo: "verb",
  servicio: "service",
  dependencia: "dependency",
  categoria: "category",
  constante: "constant",
  direccion: "direction",
  paquete: "package",
  importa: "imports",
  rol: "role",
  alcance: "scope",
  envuelta: "wrappedIn",
  nulo: "nullable",
};

/** Keys whose value is itself an object with the same kind of keys. */
const NESTED = new Set(["desde", "hacia", "handler", "componente", "despacho", "from", "toward", "component", "dispatch"]);
/** Keys whose value is a list of objects with those keys. */
const NESTED_LISTS = new Set(["liga", "columnas", "envuelta", "binding", "columns", "wrappedIn"]);

const VALUES: Record<string, Record<string, string>> = {
  verb: { escribe: "writes", escribe_en: "writes_to", lee: "reads", lee_de: "reads_from" },
  direction: { publica: "publishes", consume: "consumes" },
  navigation: { navega: "navigate", enlace: "link", redirige: "redirect" },
  category: { almacenamiento: "storage", pagos: "payments", mensajeria: "messaging", ia: "ai", http_externo: "external_http", libreria: "library" },
  role: { guarda: "guard", validacion: "validation", manejo_errores: "error_handling", parseo: "parsing", limite: "limit", seguridad: "security", transaccion: "transaction" },
  scope: { grupo: "group", clase: "class", ruta: "path" },
  remove: { llamada: "call", pantalla: "screen", navegacion: "navigation", acceso: "access", evento: "event", invocacion: "invocation", efecto: "effect", si_falla: "on_failure", envuelve: "wraps" },
  symbol: { metodo: "method", funcion: "function", clase: "class", interfaz: "interface" },
};

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function translateKeys(o: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    const nk = Object.prototype.hasOwnProperty.call(KEYS, k) ? KEYS[k]! : k;
    if (nk !== k && Object.prototype.hasOwnProperty.call(o, nk)) {
      out[k] = v;
      continue;
    }
    out[nk] = isObject(v) && NESTED.has(k) ? translateKeys(v) : Array.isArray(v) && NESTED_LISTS.has(k) ? v.map((x) => (isObject(x) ? translateKeys(x) : x)) : v;
  }
  return out;
}

const mapValue = (kind: keyof typeof VALUES, v: unknown): unknown => (typeof v === "string" && Object.prototype.hasOwnProperty.call(VALUES[kind], v) ? VALUES[kind]![v] : v);

function translateItem(section: string, item: unknown): unknown {
  if (!isObject(item)) return item;
  const o = translateKeys(item);
  switch (section) {
    case "accesses":
      if ("verb" in o) o["verb"] = mapValue("verb", o["verb"]);
      if ("op" in o) o["op"] = mapValue("verb", o["op"]);
      break;
    case "events":
      if ("direction" in o) o["direction"] = mapValue("direction", o["direction"]);
      break;
    case "navigations":
      if ("type" in o) o["type"] = mapValue("navigation", o["type"]);
      break;
    case "effects":
      if ("category" in o) o["category"] = mapValue("category", o["category"]);
      break;
    case "wraps":
      if ("role" in o) o["role"] = mapValue("role", o["role"]);
      if ("scope" in o) o["scope"] = mapValue("scope", o["scope"]);
      break;
    case "remove":
      if ("type" in o) o["type"] = mapValue("remove", o["type"]);
      break;
    case "symbols":
      if ("type" in o) o["type"] = mapValue("symbol", o["type"]);
      break;
  }
  return o;
}

/** Translates the sections of an extractor output written with the old Spanish protocol; current output passes through. */
export function legacyOutput(output: Record<string, unknown>): Record<string, unknown> {
  if (!isObject(output)) return output;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(output)) {
    const section = Object.prototype.hasOwnProperty.call(SECTIONS, k) ? SECTIONS[k]! : k;
    if (section !== k && Object.prototype.hasOwnProperty.call(output, section)) {
      out[k] = v;
      continue;
    }
    out[section] = Array.isArray(v) ? v.map((item) => translateItem(section, item)) : v;
  }
  return out;
}

/** Old name of the variable that accepts running extractors without a sandbox. */
export const LEGACY_ENV_NO_SANDBOX = "FLOWBRAIN_EXTRACTORES_SIN_SANDBOX";
/** Old place of the approvals (`{ aprobados: { "<repo>/<name>": { sha256, sinSandbox? } } }`). */
export const LEGACY_APPROVED_PATH = "_build/extractores-aprobados.json";
/** Old suffix of the last output of an extractor. */
export const LEGACY_PREVIOUS_OUTPUT_SUFFIX = ".salida.json";
