/**
 * Secretos que el código puede dejar en el índice o en el visor: credenciales dentro de una URL, tokens en el query
 * string y literales evidentes (claves de AWS, GitHub, OpenAI/Stripe, Slack, JWT, claves privadas). FlowBrain nunca los
 * escribe en claro: las URLs se guardan limpias (`limpiarUrl`) y, antes de escribir cada JSON del índice y la página
 * del visor, lo que quede se tapa (`taparSecretos`) con un aviso que dice cuántos y de qué tipo, nunca el valor.
 *
 * Los patrones son conservadores a propósito: tapar código legítimo (un hash, un UUID, una clase CSS) rompe el índice;
 * un caso dudoso que pasa es preferible a eso. Cada patrón exige un prefijo conocido o una forma inconfundible.
 */

export type TipoSecreto =
  | "credenciales_en_url"
  | "cadena_de_conexion"
  | "token_en_url"
  | "clave_aws"
  | "token_github"
  | "clave_api"
  | "clave_stripe"
  | "token_slack"
  | "jwt"
  | "clave_privada";

export interface HallazgoSecreto {
  tipo: TipoSecreto;
  /** Los primeros 4 caracteres y «…»: alcanza para reconocerlo, no para usarlo. */
  muestra: string;
  /** Posición (índice en el texto) donde empieza. */
  posicion: number;
  /** Largo del tramo tapado (interno: lo usa `taparSecretos`). */
  largo: number;
}

/** Un valor que es una plantilla o un marcador (`${x}`, `{x}`, `<x>`, `%s`, `:x`), no un secreto escrito. */
const esPlantilla = (s: string) => /[$<>{}%]|^:/.test(s);

/** Tiene minúsculas, mayúsculas y dígitos: la forma de una clave generada, no la de un nombre. */
const mezclado = (s: string) => /[a-z]/.test(s) && /[A-Z]/.test(s) && /\d/.test(s);

interface Patron {
  tipo: TipoSecreto | ((m: RegExpExecArray) => TipoSecreto);
  re: RegExp;
  /** Grupo con el tramo a tapar (por defecto, todo el match). */
  grupo?: number;
  /** Descarta un match que no es un secreto. */
  valido?: (m: RegExpExecArray) => boolean;
}

const PATRONES: Patron[] = [
  // Clave privada PEM, con su cierre o, si no está (texto recortado), con el cuerpo en base64 que la sigue.
  { tipo: "clave_privada", re: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----(?:[\s\S]*?-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----|(?:[A-Za-z0-9+/=\s]|\\[nr])*)/g },
  // `esquema://usuario:clave@host`: se tapa solo `usuario:clave`. Con `http(s)` es una URL con credenciales; con otro
  // esquema (`postgres`, `mongodb+srv`, `redis`, `amqp`…), una cadena de conexión. La barra puede venir escapada (`:\/\/`).
  {
    tipo: (m) => (/^https?$/i.test(m[1]!) ? "credenciales_en_url" : "cadena_de_conexion"),
    re: /\b([a-z][a-z0-9+.-]{1,20}):\\?\/\\?\/([^\s/\\:@'"`<>(){}[\],;]+:[^\s/\\@'"`<>(){}[\],;]+)@[A-Za-z0-9[]/gi,
    grupo: 2,
    valido: (m) => {
      const [usuario, clave] = [m[2]!.slice(0, m[2]!.indexOf(":")), m[2]!.slice(m[2]!.indexOf(":") + 1)];
      return !!clave && !esPlantilla(usuario) && !esPlantilla(clave);
    },
  },
  // Un parámetro de query con nombre de credencial y un valor escrito (no una plantilla): `?api_key=…`, `&token=…`.
  {
    tipo: "token_en_url",
    re: /(?:[?&]|&amp;)(?:api[_-]?key|apikey|access[_-]?token|auth[_-]?token|refresh[_-]?token|id[_-]?token|token|secret|client[_-]?secret|password|passwd|pwd|signature|sig|key)=([A-Za-z0-9._~+/=%-]{8,})/gi,
    grupo: 1,
    valido: (m) => !esPlantilla(m[1]!.replace(/%[0-9A-F]{2}/gi, "")),
  },
  { tipo: "clave_aws", re: /(?<![A-Za-z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Za-z0-9])/g },
  { tipo: "token_github", re: /(?<![A-Za-z0-9_])(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})(?![A-Za-z0-9_])/g },
  // `sk-…` (OpenAI, Anthropic `sk-ant-…`): no pegado a otra palabra (`task-sk-list`) y con la mezcla de una clave generada.
  { tipo: "clave_api", re: /(?<![\w-])sk-(?:[a-z]+-)*[A-Za-z0-9_-]{20,}(?![\w-])/g, valido: (m) => mezclado(m[0].slice(3)) },
  { tipo: "clave_stripe", re: /(?<![\w-])(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}(?![\w-])/g },
  { tipo: "token_slack", re: /(?<![\w-])xox[bpas]-\d{6,}-[A-Za-z0-9-]{10,}/g },
  // JWT: tres partes en base64url, las dos primeras empiezan con `{"` codificado (`eyJ`). Un `eyJ` suelto no alcanza.
  { tipo: "jwt", re: /(?<![\w-])eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
];

const tipoDe = (p: Patron, m: RegExpExecArray) => (typeof p.tipo === "function" ? p.tipo(m) : p.tipo);

/** Los secretos evidentes del texto, en orden de aparición y sin superponerse, con la muestra enmascarada. */
export function buscarSecretos(texto: string): HallazgoSecreto[] {
  const todos: HallazgoSecreto[] = [];
  for (const p of PATRONES) {
    p.re.lastIndex = 0;
    for (let m = p.re.exec(texto); m; m = p.re.exec(texto)) {
      if (p.valido && !p.valido(m)) continue;
      const tramo = p.grupo ? m[p.grupo]! : m[0];
      // El grupo es siempre la última parte del match (o casi: lo sigue `@` y un carácter), así que su última aparición.
      const posicion = p.grupo ? m.index + m[0].lastIndexOf(tramo) : m.index;
      todos.push({ tipo: tipoDe(p, m), muestra: `${tramo.substring(0, 4)}…`, posicion, largo: tramo.length });
    }
  }
  todos.sort((a, b) => a.posicion - b.posicion || b.largo - a.largo);
  const out: HallazgoSecreto[] = [];
  let fin = -1;
  for (const h of todos) {
    if (h.posicion < fin) continue;
    out.push(h);
    fin = h.posicion + h.largo;
  }
  return out;
}

/** El texto con cada secreto evidente reemplazado por `[secreto oculto: <tipo>]`. */
export function taparSecretos(texto: string): string {
  return taparConInforme(texto).texto;
}

/** Como `taparSecretos`, y además qué se tapó (para avisar cuántos y de qué tipo, sin el valor). */
export function taparConInforme(texto: string): { texto: string; hallazgos: HallazgoSecreto[] } {
  const hallazgos = buscarSecretos(texto);
  if (!hallazgos.length) return { texto, hallazgos };
  let out = "";
  let desde = 0;
  for (const h of hallazgos) {
    out += texto.substring(desde, h.posicion) + `[secreto oculto: ${h.tipo}]`;
    desde = h.posicion + h.largo;
  }
  return { texto: out + texto.substring(desde), hallazgos };
}

/** «N posibles secretos tapados en <dónde> (tipos)»: la línea de aviso, sin ningún valor. */
export function avisoSecretos(hallazgos: HallazgoSecreto[], donde: string): string {
  const tipos = [...new Set(hallazgos.map((h) => h.tipo))].sort();
  return `${hallazgos.length} ${hallazgos.length === 1 ? "possible secret" : "possible secrets"} hidden in ${donde} (${tipos.join(", ")}): FlowBrain never writes them in clear; move them out of the code (environment variables, a secret manager)`;
}

/**
 * La URL sin lo que no debe guardarse: `usuario:clave@` del host, el query string y el fragmento. Queda esquema, host y
 * ruta. No rompe lo que no es una URL absoluta: una ruta relativa (`/items/{id}`), una plantilla (`${API}/items`, con
 * el `?` dentro de `${…}` intacto) o un texto sin esquema; a esos solo se les corta el query string y el fragmento.
 */
export function limpiarUrl(url: string): string {
  // Corte en el primer `?` o `#` fuera de llaves (`${qs ? `?${qs}` : ""}` es parte de la plantilla, no un query).
  let nivel = 0;
  let corte = url.length;
  for (let i = 0; i < url.length; i++) {
    const c = url[i];
    if (c === "{") nivel++;
    else if (c === "}") nivel = Math.max(0, nivel - 1);
    // `#{x}` es la interpolación de Ruby/CoffeeScript, no un fragmento.
    else if ((c === "?" || (c === "#" && url[i + 1] !== "{")) && nivel === 0) {
      corte = i;
      break;
    }
  }
  const sinQuery = url.substring(0, corte);
  // `esquema://autoridad/ruta` o `//autoridad/ruta`: la autoridad pierde lo que va hasta la última `@`.
  const m = /^((?:[a-z][a-z0-9+.-]*:)?\/\/)([^/]*)(.*)$/i.exec(sinQuery);
  if (!m) return sinQuery;
  const autoridad = m[2]!;
  const arroba = autoridad.lastIndexOf("@");
  return m[1]! + (arroba >= 0 ? autoridad.substring(arroba + 1) : autoridad) + m[3]!;
}
