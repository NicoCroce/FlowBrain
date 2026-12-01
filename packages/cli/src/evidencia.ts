import { readdir, readFile, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { leerGrafo, cerebroLiviano, cmp, crucesDelRegistro, endpointsQueAtienden, type CerebroLiviano, type Graph, type Registro } from "@flowbrain/core";
import { leerRepo } from "@flowbrain/parsers";
import { L } from "./idioma.js";

/**
 * Evidencia de comunicación real entre servicios, para que un modelo (o una persona) decida a qué servicio va cada
 * llamada. Método y ruta no alcanzan: dos APIs pueden exponer las mismas rutas. Lo que sí distingue un destino es la
 * base de la URL (una variable o un host), así que el informe agrupa las llamadas por base y junta, para cada una,
 * dónde se define y con qué endpoints de qué cerebros coincide.
 *
 * No decide nada ni escribe en el registro. Tampoco abre archivos `.env` reales: solo los de ejemplo.
 *
 * Además arma las `candidatas`: por cada base que ninguna persona confirmó, a dónde parece ir, en qué se apoya y qué
 * dato falta, con la pregunta ya escrita. El valor que decide un destino suele vivir en un `.env` real, que no se
 * abre: quien lo sabe es la persona, y se le pregunta antes de declarar la conexión (dec. 318).
 */

export interface EvidenciaBase {
  /** `cerebro/svc` que hace las llamadas. */
  desde: string;
  /** Base de la URL tal como está en el código: `${VARIABLE}`, una expresión o un host. */
  base: string;
  llamadas: number;
  ejemplos: Array<{ llamada: string; evidencia: string }>;
  /** Con qué servicios de otros cerebros coinciden esas llamadas por método y ruta, sin mirar la comunicación ni las conexiones. */
  coincide: Array<{ destino: string; llamadas: number; soloAhi: number }>;
  /** Llamadas que no coinciden con ningún endpoint de ningún cerebro. */
  sinDestino: number;
  /** Dónde se define cada identificador de la base, en el código y en archivos de configuración o de ejemplo. */
  definiciones: Array<{ nombre: string; archivo: string; texto: string | null }>;
  /** Conexiones ya declaradas en el registro que aplican a esta base. */
  declaradas: Array<{ hacia: string; por: string | null; origen: string }>;
}

/** Una relación entre servicios que la evidencia sugiere y que ninguna persona confirmó: lo que hay que preguntar. */
export interface Candidata {
  desde: string;
  base: string;
  llamadas: number;
  /** El destino que sugiere la evidencia (o el que ya declaró un modelo); `null` si hay más de uno posible o ninguno. */
  hacia: string | null;
  /** Los destinos posibles: los servicios de otros cerebros con los que coinciden las llamadas, del más al menos probable. */
  opciones: string[];
  /** En qué se apoya la sugerencia: frases con su archivo y línea. */
  apoyo: string[];
  /** Lo que solo puede decir una persona. */
  falta: string[];
  /** Un valor de la configuración ubica el destino en un solo cerebro, que además atiende esas llamadas. */
  firme: boolean;
  /** El destino que el registro ya declara para esta base con `origen: modelo`: falta que una persona lo confirme. */
  declarada: string | null;
  /** La pregunta para la persona, lista para hacerla. */
  pregunta: string;
}

export interface Evidencia {
  registro: string;
  cerebros: Array<{ nombre: string; repos: string[]; comunicadoCon: string[]; servicios: Array<{ id: string; endpoints: number; prefijos: Array<{ prefijo: string; endpoints: number }> }> }>;
  bases: EvidenciaBase[];
  /** Lo que hay que preguntarle a una persona antes de declarar conexiones: una por base sin confirmar, de más a menos llamadas. */
  candidatas: Candidata[];
  /** Con la comunicación y las conexiones de hoy: cuántas llamadas no se unieron por coincidir en más de un cerebro, por base. */
  disputadas: Array<{ desde: string; base: string; llamadas: number; entre: string[] }>;
  avisos: string[];
}

const MAX_BYTES = 400_000;
const TEXTO = /\.(?:[cm]?[jt]sx?|php|json|ya?ml|toml|ini|conf|properties|env|example|sample|dist|template|md|sh|gradle|xml|plist)$|(?:^|\/)(?:Dockerfile|Caddyfile|Makefile)[^/]*$/i;
/** Archivos de entorno reales: nunca se abren. Los de ejemplo sí. */
const ES_ENV = /(?:^|[./_-])env(?:[./_-]|$)/i;
const ES_EJEMPLO = /example|sample|dist|template|defaults/i;
const esSecreto = (ruta: string) => {
  const n = basename(ruta);
  return ES_ENV.test(n) && !ES_EJEMPLO.test(n) && !/\.(?:[cm]?[jt]sx?|php|md)$/i.test(n);
};
const DELATA_SECRETO = /secret|token|passw|api[_-]?key|private|credential|bearer/i;
const GENERICOS = new Set(["env", "process", "import", "meta", "string", "trim", "replace", "this", "config", "const", "window", "location", "origin", "base", "url", "uri", "api", "http", "https", "true", "false", "null", "undefined", "new", "return", "query", "params", "options"]);

/** Identificadores de una base: `${env:VITE_API_URL}` → `VITE_API_URL`; `${getApiBase() || import.meta.env.API}` → `getApiBase`, `API`. */
export function identificadores(base: string): string[] {
  // Una base sin `${}` que es un nombre de variable (`core_base_url`: un extractor la declaró como host) también se busca.
  if (!base.includes("${")) return /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/i.test(base) ? [base] : [];
  return [...new Set((base.match(/[A-Za-z_$][\w$]*/g) ?? []).map((x) => x.replace(/^\$/, "")).filter((x) => x.length >= 3 && !GENERICOS.has(x.toLowerCase())))].slice(0, 4);
}

/** Los archivos de texto de unos repos, uno por uno con su contenido. Nunca un archivo de entorno real ni un lock. */
async function porArchivo(repos: string[], cada: (raiz: string, archivo: string, texto: string) => void): Promise<void> {
  for (const raiz of repos) {
    let archivos: string[];
    try {
      archivos = leerRepo(raiz).archivos;
    } catch {
      continue;
    }
    for (const a of archivos) {
      if (!TEXTO.test(a) || esSecreto(a) || /(?:^|\/)(?:package-lock|pnpm-lock|yarn\.lock|composer\.lock)/.test(a)) continue;
      const abs = join(raiz, a);
      if ((await stat(abs).then((s) => s.size, () => MAX_BYTES + 1)) > MAX_BYTES) continue;
      cada(raiz, a, await readFile(abs, "utf8").catch(() => ""));
    }
  }
}

async function definicionesEn(repos: string[], nombres: string[]): Promise<Map<string, Array<{ archivo: string; texto: string | null }>>> {
  const out = new Map<string, Array<{ archivo: string; texto: string | null; peso: number }>>(nombres.map((n) => [n, []]));
  if (!nombres.length) return new Map();
  // Un nombre todo en minúsculas es una base que llegó como host: en el código está en mayúsculas (`CORE_BASE_URL`).
  const sinCaja = (n: string) => n === n.toLowerCase();
  const patrones = nombres.map((n) => ({ n, re: new RegExp(`(?:^|[^\\w$.])${n.replace(/[$]/g, "\\$")}\\s*(?::\\s*[\\w<>\\[\\] |]+)?\\s*[=:(]`, sinCaja(n) ? "i" : "") }));
  await porArchivo(repos, (raiz, a, texto) => {
    const bajo = nombres.some(sinCaja) ? texto.toLowerCase() : "";
    if (!nombres.some((n) => (sinCaja(n) ? bajo.includes(n) : texto.includes(n)))) return;
    texto.split("\n").forEach((linea, i) => {
      for (const { n, re } of patrones) {
        if (!(sinCaja(n) ? linea.toLowerCase().includes(n) : linea.includes(n)) || !re.test(linea)) continue;
        const conUrl = /https?:\/\/|localhost|\d+\.\d+\.\d+\.\d+|:\d{2,5}\b/.test(linea);
        out.get(n)!.push({ archivo: `${basename(raiz)}/${a}#L${i + 1}`, texto: DELATA_SECRETO.test(linea) ? null : linea.trim().slice(0, 220), peso: (conUrl ? 2 : 0) + (ES_EJEMPLO.test(a) || /compose|docker|\.ya?ml$|config/i.test(a) ? 1 : 0) });
      }
    });
  });
  // Primero las que traen una URL o un host, y las de configuración; hasta 6 por identificador.
  return new Map([...out.entries()].map(([n, xs]) => [n, xs.sort((x, y) => y.peso - x.peso || cmp(x.archivo, y.archivo)).slice(0, 6).map(({ archivo, texto }) => ({ archivo, texto }))]));
}

/** Un valor de URL que el proyecto escribe para una base: en un archivo de ejemplo, en la configuración o como defecto en el código. */
interface Valor {
  nombre: string | null;
  url: string;
  host: string;
  puerto: string | null;
  /** Dónde está escrito (`repo/ruta#Ln`), o `null` si es el defecto que trae la propia base. */
  archivo: string | null;
}
const URL_EN = /https?:\/\/([a-z0-9][a-z0-9.-]*)(?::(\d{2,5}))?|\b(localhost|\d{1,3}(?:\.\d{1,3}){3}):(\d{2,5})\b/gi;
const ES_LOCAL = /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0)$/i;
const urlsDe = (texto: string) => [...texto.matchAll(URL_EN)].map((m) => ({ url: m[0], host: (m[1] ?? m[3])!.toLowerCase(), puerto: m[2] ?? m[4] ?? null }));

/** Los valores de una base: el defecto escrito en ella y lo que cada definición le asigna (lo que sigue al nombre en su línea). */
function valoresDe(base: string, definiciones: EvidenciaBase["definiciones"]): Valor[] {
  const out: Valor[] = urlsDe(base).map((u) => ({ nombre: null, archivo: null, ...u }));
  for (const d of definiciones) {
    // `localhost` y parecidos entran como identificador de una base con defecto: no son una variable con valor.
    if (!d.texto || !/[A-Z_]/.test(d.nombre.replace(/^[a-z]+$/, ""))) continue;
    const i = d.texto.toLowerCase().indexOf(d.nombre.toLowerCase());
    for (const u of urlsDe(d.texto.slice(i + d.nombre.length))) out.push({ nombre: d.nombre, archivo: d.archivo, ...u });
  }
  const vistos = new Set<string>();
  return out.filter((v) => !vistos.has(`${v.host}:${v.puerto}`) && vistos.add(`${v.host}:${v.puerto}`));
}

/** Con qué buscar quién está detrás de un valor: su host (con el puerto, si lo trae), o el puerto si el host es la propia máquina. */
const agujaDe = (v: Valor): { tipo: "host" | "puerto"; texto: string } | null =>
  ES_LOCAL.test(v.host) ? (v.puerto ? { tipo: "puerto", texto: v.puerto } : null) : { tipo: "host", texto: v.puerto ? `${v.host}:${v.puerto}` : v.host };
/** Una línea que dice en qué puerto escucha un servicio (no una que lo usa para llamar a otro). */
const ESCUCHA = /\bPORT\b|\bport\b\s*[:=)]|listen\s*\(|\bEXPOSE\b|\bports\s*:|--port\b/;

/**
 * Una línea donde un servicio dice que se lo sirve en un host (no una que lo nombra para llamarlo): directivas de
 * proxy y de framework que solo escribe el que atiende (`server_name`, `ServerName`, `ALLOWED_HOSTS`, `allowedHosts`,
 * `VIRTUAL_HOST`, la regla `Host(...)` de Traefik, el bloque de sitio de Caddy). La lista es corta a propósito: una
 * URL asignada a una variable (`API_URL=https://host`) la escribe igual el servicio y su cliente.
 */
const SIRVE = /\bserver_name\b|\bServer(?:Name|Alias)\b|\bALLOWED_HOSTS\b|\ballowedHosts\b|\bVIRTUAL_HOST\b|\bHost\s*\(|^\s*(?:https?:\/\/)?[A-Za-z0-9.-]+(?::\d+)?\s*\{\s*$/;

/** Dónde aparece una aguja en un cerebro (hasta 3 de cada una): `ubica`, las líneas que dicen que el servicio está ahí; `nombra`, las demás. */
interface Mencion {
  ubica: string[];
  nombra: string[];
}

/**
 * En qué cerebros aparece cada aguja y dónde. Un puerto, solo en las líneas donde un servicio dice que escucha ahí.
 * Un host, en cualquier línea que lo nombre, pero aparte las que dicen que el servicio se sirve ahí: nombrarlo no
 * ubica a nadie, porque un cliente de ese host también lo nombra.
 */
async function mencionesDe(agujas: Array<{ tipo: "host" | "puerto"; texto: string }>, cerebros: Array<{ nombre: string; repos: string[] }>): Promise<Map<string, Map<string, Mencion>>> {
  const out = new Map<string, Map<string, Mencion>>(agujas.map((a) => [`${a.tipo}:${a.texto}`, new Map()]));
  if (!agujas.length) return out;
  const con = agujas.map((a) => ({ ...a, clave: `${a.tipo}:${a.texto}`, re: a.tipo === "puerto" ? new RegExp(`(?<![\\d.])${a.texto}(?!\\d)`) : null }));
  for (const c of cerebros) {
    await porArchivo(c.repos, (raiz, archivo, texto) => {
      const bajo = texto.toLowerCase();
      const aca = con.filter((a) => bajo.includes(a.texto));
      if (!aca.length) return;
      texto.split("\n").forEach((linea, i) => {
        for (const a of aca) {
          if (a.re ? !a.re.test(linea) || !ESCUCHA.test(linea) : !linea.toLowerCase().includes(a.texto)) continue;
          const de = out.get(a.clave)!;
          const m = de.get(c.nombre) ?? de.set(c.nombre, { ubica: [], nombra: [] }).get(c.nombre)!;
          const lista = a.re || SIRVE.test(linea) ? m.ubica : m.nombra;
          if (lista.length < 3) lista.push(`${basename(raiz)}/${archivo}#L${i + 1}`);
        }
      });
    });
  }
  return out;
}

async function livianoDe(nombre: string, raiz: string): Promise<CerebroLiviano | null> {
  const leer = async (d: string) => Promise.all((await readdir(join(raiz, d)).catch(() => [] as string[])).filter((n) => n.endsWith(".json")).sort(cmp).map((n) => readFile(join(raiz, d, n), "utf8")));
  try {
    return cerebroLiviano(nombre, (await leerGrafo(raiz)), await leer("_build/extraction"), await leer("_build/files"));
  } catch {
    return null;
  }
}

/**
 * Lo que hay que preguntar antes de declarar conexiones: una candidata por base que ninguna persona confirmó. La
 * sugerencia sale de con quién coinciden las llamadas y de dónde ubican al destino los valores que el proyecto escribe
 * para esa base (un host donde otro cerebro dice que se lo sirve, un puerto donde otro cerebro escucha). Es `firme`
 * solo si un valor la ubica en un único cerebro, que además atiende esas llamadas, y ese host o puerto no es también
 * el del que llama. Que otro cerebro nombre el host va al `apoyo`, pero no ubica: un cliente también lo nombra.
 */
async function candidatasDe(bases: EvidenciaBase[], origenDe: Map<EvidenciaBase, { cerebro: string; svc: string }>, registro: Registro): Promise<Candidata[]> {
  const abiertas = bases.filter((b) => {
    const o = origenDe.get(b)!;
    if (!b.base || b.declaradas.some((d) => d.origen === "persona")) return false;
    return !registro.internas.some((i) => i.de.cerebro === o.cerebro && i.de.svc === o.svc && i.por !== null && b.base.includes(i.por));
  });
  const valores = new Map(abiertas.map((b) => [b, valoresDe(b.base, b.definiciones)]));
  const agujas = new Map<string, { tipo: "host" | "puerto"; texto: string }>();
  for (const vs of valores.values()) for (const v of vs) { const a = agujaDe(v); if (a) agujas.set(`${a.tipo}:${a.texto}`, a); }
  const menciones = await mencionesDe([...agujas.values()], registro.cerebros.map((c) => ({ nombre: c.nombre, repos: c.repos.map((r) => r.ruta) })));
  const cuantas = (n: number) => L(`${n} ${n === 1 ? "call" : "calls"}`, `${n} ${n === 1 ? "llamada" : "llamadas"}`);
  const out: Candidata[] = [];
  for (const b of abiertas) {
    const o = origenDe.get(b)!;
    const ids = identificadores(b.base);
    // `localhost` entra como identificador de una base con valor por defecto: no es el nombre de la variable.
    const variables = ids.filter((n) => !/^[a-z]+$/.test(n));
    const nombre = variables.length ? variables.join(", ") : ids.length ? ids.join(", ") : b.base;
    const opciones = b.coincide.map((c) => c.destino);
    const apoyo = b.coincide.map((c) => L(`${c.llamadas} of ${cuantas(b.llamadas)} match ${c.destino}${c.soloAhi ? ` (${c.soloAhi} only there)` : ""}`, `${c.llamadas} de ${cuantas(b.llamadas)} coinciden con ${c.destino}${c.soloAhi ? ` (${c.soloAhi} solo ahí)` : ""}`));
    const falta: string[] = [];
    let deLaPregunta = 0;
    // Dónde ubican al destino los valores escritos: los cerebros (que no sean el que llama) que dicen que se los sirve en el host o que escuchan en el puerto.
    const ubicados = new Set<string>();
    // Los que solo nombran el host: puede ser el destino o un cliente más, no alcanza para ubicarlo.
    const soloNombran: Array<{ cerebro: string; host: string }> = [];
    let propio: { tipo: "host" | "puerto"; texto: string } | null = null;
    const vs = valores.get(b)!;
    for (const v of vs) {
      apoyo.push(v.archivo ? L(`${v.nombre} = ${v.url} in ${v.archivo}`, `${v.nombre} = ${v.url} en ${v.archivo}`) : L(`default in the code: ${v.url}`, `valor por defecto en el código: ${v.url}`));
      const a = agujaDe(v);
      if (!a) continue;
      for (const [cerebro, m] of menciones.get(`${a.tipo}:${a.texto}`) ?? []) {
        if (cerebro === o.cerebro) {
          // El que llama nombra el host de su destino (ahí está definido): solo cuenta si dice que él mismo está ahí.
          if (m.ubica.length) propio = a;
          continue;
        }
        // Solo cuenta en un cerebro que atiende alguna de estas llamadas: otro que nombra el mismo host puede ser otro cliente.
        if (!opciones.some((d) => d.startsWith(`${cerebro}/`))) continue;
        if (m.ubica.length) {
          ubicados.add(cerebro);
          apoyo.push(a.tipo === "puerto" ? L(`${cerebro} listens on port ${a.texto}: ${m.ubica[0]}`, `${cerebro} escucha en el puerto ${a.texto}: ${m.ubica[0]}`) : L(`${cerebro} is served at ${a.texto}: ${m.ubica[0]}`, `a ${cerebro} se lo sirve en ${a.texto}: ${m.ubica[0]}`));
        } else {
          // Atiende las llamadas y nombra el host, pero también lo haría un cliente de ese host que expone las mismas rutas.
          soloNombran.push({ cerebro, host: a.texto });
          apoyo.push(L(`${cerebro} names ${a.texto}: ${m.nombra[0]}`, `${cerebro} nombra ${a.texto}: ${m.nombra[0]}`));
        }
      }
    }
    const porValor = opciones.filter((d) => ubicados.has(d.slice(0, d.indexOf("/"))));
    if (propio && !porValor.length) propio = null;
    const declarada = b.declaradas.find((d) => d.origen === "modelo")?.hacia ?? null;
    const [primera, segunda] = b.coincide;
    const sugerida = porValor.length === 1 ? porValor[0]! : opciones.length === 1 ? opciones[0]! : primera && primera.soloAhi > 0 && primera.llamadas > (segunda?.llamadas ?? 0) ? primera.destino : null;
    const hacia = declarada ?? sugerida;
    const firme = porValor.length === 1 && !propio && (declarada === null || declarada === porValor[0]);
    if (!firme) {
      if (!vs.length && ids.length) falta.push(L(`the value of ${nombre} in each environment: it is neither in the code nor in an example file, and real environment files are never opened`, `el valor de ${nombre} en cada entorno: no está en el código ni en un archivo de ejemplo, y los archivos de entorno reales no se abren`));
      else if (vs.length && !porValor.length && soloNombran.length) for (const n of soloNombran) falta.push(L(`whether ${n.host} is ${n.cerebro}: it names that host, but so does a client of it, and nothing says it is served there`, `si ${n.host} es ${n.cerebro}: nombra ese host, pero también lo nombra un cliente suyo, y nada dice que se lo sirva ahí`));
      else if (vs.length && !porValor.length) falta.push(L(`whether the real value of ${nombre} is the one written in the project (${vs.map((v) => v.url).join(", ")}): no indexed brain can be placed there`, `si el valor real de ${nombre} es el que está escrito en el proyecto (${vs.map((v) => v.url).join(", ")}): ningún cerebro indexado se ubica ahí`));
      if (propio?.tipo === "puerto") falta.push(L(`port ${propio.texto} is also where ${o.cerebro} itself listens: the port alone does not tell them apart`, `el puerto ${propio.texto} es también donde escucha ${o.cerebro}: el puerto solo no los distingue`));
      if (propio?.tipo === "host") falta.push(L(`${propio.texto} is also where ${o.cerebro} itself is served: the host alone does not tell them apart`, `en ${propio.texto} también se sirve ${o.cerebro}: el host solo no los distingue`));
      // Lo que sigue lo pregunta la propia `pregunta`: va en `falta`, no se repite en su texto.
      deLaPregunta = falta.length;
      if (!hacia && opciones.length > 1) falta.push(L(`which one serves these calls: ${opciones.join(" or ")}`, `cuál atiende estas llamadas: ${opciones.join(" o ")}`));
      if (!opciones.length && !declarada) falta.push(L("which system serves these calls: no indexed brain exposes them (is its repo missing from the project?)", "qué sistema atiende estas llamadas: ningún cerebro indexado las expone (¿falta su repo en el proyecto?)"));
    }
    const que = L(`"${nombre}" (${cuantas(b.llamadas)} from ${b.desde})`, `«${nombre}» (${cuantas(b.llamadas)} desde ${b.desde})`);
    const antes = falta.slice(0, deLaPregunta);
    const resto = antes.length ? L(` Still missing: ${antes.join("; ")}.`, ` Falta saber: ${antes.join("; ")}.`) : "";
    const pregunta = declarada
      ? L(`The registry says ${que} goes to ${declarada}, decided by a model and not confirmed by a person. Is that the relation you expect?${resto}`, `El registro dice que ${que} va a ${declarada}; lo decidió un modelo y ninguna persona lo confirmó. ¿Es la relación que esperás?${resto}`)
      : hacia
        ? L(`${que} looks like it goes to ${hacia}. Is that the relation you expect?${resto}`, `${que} parece ir a ${hacia}. ¿Es la relación que esperás?${resto}`)
        : opciones.length
          ? L(`${que} could go to ${opciones.join(" or ")}: which one?${resto}`, `${que} puede ir a ${opciones.join(" o ")}: ¿a cuál?${resto}`)
          : L(`${que} matches no indexed service: what system is it?${resto}`, `${que} no coincide con ningún servicio indexado: ¿qué sistema es?${resto}`);
    out.push({ desde: b.desde, base: b.base, llamadas: b.llamadas, hacia, opciones, apoyo, falta, firme, declarada, pregunta });
  }
  return out.sort((x, y) => y.llamadas - x.llamadas || cmp(x.desde, y.desde) || cmp(x.base, y.base));
}

/** `flowbrain evidence [--brain <nombre>]`: el informe de todo el registro, o solo de las llamadas que salen de un cerebro. */
export async function evidencia(registro: Registro, solo?: string): Promise<Evidencia> {
  const avisos: string[] = [];
  const livianos: CerebroLiviano[] = [];
  for (const c of registro.cerebros) {
    const l = await livianoDe(c.nombre, c.raiz);
    if (l) livianos.push(l);
    else avisos.push(`brain ${c.nombre} is not indexed: run flowbrain brains apply ${c.nombre}`);
  }
  const svcDe = (ep: string) => ep.slice(0, ep.indexOf(":"));
  const bases: EvidenciaBase[] = [];
  /** De cada base, el cerebro y el servicio que llaman: para armar las candidatas. */
  const origenDe = new Map<EvidenciaBase, { cerebro: string; svc: string }>();
  for (const o of livianos) {
    if (solo && o.nombre !== solo) continue;
    const grupos = new Map<string, typeof o.pendientes>();
    for (const p of o.pendientes) {
      const k = `${p.desde}\u0000${p.base}`;
      grupos.set(k, [...(grupos.get(k) ?? []), p]);
    }
    const repos = registro.cerebro(o.nombre)!.repos.map((r) => r.ruta);
    const defs = await definicionesEn(repos, [...new Set([...grupos.keys()].flatMap((k) => identificadores(k.slice(k.indexOf("\u0000") + 1))))]);
    for (const [k, ps] of grupos) {
      const svc = k.slice(0, k.indexOf("\u0000")), base = k.slice(k.indexOf("\u0000") + 1);
      const por = new Map<string, { llamadas: number; soloAhi: number }>();
      let sinDestino = 0;
      for (const p of ps) {
        const hits = [...new Set(livianos.filter((d) => d.nombre !== o.nombre).flatMap((d) => {
          const cs = endpointsQueAtienden(d, p.metodo, p.ruta, null);
          return cs.length === 1 ? [`${d.nombre}/${svcDe(cs[0]!.id)}`] : [];
        }))];
        if (!hits.length) sinDestino++;
        for (const h of hits) {
          const x = por.get(h) ?? { llamadas: 0, soloAhi: 0 };
          x.llamadas++;
          if (hits.length === 1) x.soloAhi++;
          por.set(h, x);
        }
      }
      const b: EvidenciaBase = {
        desde: `${o.nombre}/${svc}`,
        base,
        llamadas: ps.length,
        ejemplos: ps.slice(0, 3).map((p) => ({ llamada: `${p.metodo} ${p.ruta}`, evidencia: p.evidencia })),
        coincide: [...por.entries()].map(([destino, x]) => ({ destino, ...x })).sort((a, b) => b.llamadas - a.llamadas || cmp(a.destino, b.destino)),
        sinDestino,
        definiciones: identificadores(base).flatMap((n) => (defs.get(n) ?? []).map((d) => ({ nombre: n, ...d }))),
        declaradas: registro.conexiones.filter((c) => c.desde.cerebro === o.nombre && c.desde.svc === svc && (c.por === null || base.includes(c.por))).map((c) => ({ hacia: `${c.hacia.cerebro}/${c.hacia.svc}`, por: c.por, origen: c.origen })),
      };
      bases.push(b);
      origenDe.set(b, { cerebro: o.nombre, svc });
    }
  }
  const candidatas = await candidatasDe(bases, origenDe, registro);
  bases.sort((a, b) => cmp(a.desde, b.desde) || b.llamadas - a.llamadas || cmp(a.base, b.base));
  const disp = new Map<string, { desde: string; base: string; llamadas: number; entre: Set<string> }>();
  for (const d of crucesDelRegistro(livianos, registro.comunicados, registro.conexiones, registro.internas).entreCerebros) {
    if (solo && d.cerebro !== solo) continue;
    const k = `${d.cerebro}/${d.svc}\u0000${d.base}`;
    const x = disp.get(k) ?? { desde: `${d.cerebro}/${d.svc}`, base: d.base, llamadas: 0, entre: new Set<string>() };
    x.llamadas++;
    for (const c of d.candidatos) x.entre.add(c.slice(0, c.indexOf("/")));
    disp.set(k, x);
  }
  return {
    registro: registro.carpeta,
    cerebros: registro.cerebros.map((c) => {
      const l = livianos.find((x) => x.nombre === c.nombre);
      const porSvc = new Map<string, string[]>();
      for (const e of l?.endpoints ?? []) porSvc.set(e.svc, [...(porSvc.get(e.svc) ?? []), e.ruta]);
      return {
        nombre: c.nombre,
        repos: c.repos.map((r) => r.ruta),
        comunicadoCon: registro.vecinos(c.nombre).map((v) => v.nombre),
        servicios: [...porSvc.entries()].sort((a, b) => cmp(a[0], b[0])).map(([id, rutas]) => {
          const pre = new Map<string, number>();
          for (const r of rutas) pre.set(`/${r.split("/").filter(Boolean)[0] ?? ""}`, (pre.get(`/${r.split("/").filter(Boolean)[0] ?? ""}`) ?? 0) + 1);
          return { id, endpoints: rutas.length, prefijos: [...pre.entries()].map(([prefijo, endpoints]) => ({ prefijo, endpoints })).sort((a, b) => b.endpoints - a.endpoints || cmp(a.prefijo, b.prefijo)).slice(0, 4) };
        }),
      };
    }),
    bases,
    candidatas,
    disputadas: [...disp.values()].map((x) => ({ desde: x.desde, base: x.base, llamadas: x.llamadas, entre: [...x.entre].sort(cmp) })).sort((a, b) => b.llamadas - a.llamadas || cmp(a.desde, b.desde)),
    avisos,
  };
}
