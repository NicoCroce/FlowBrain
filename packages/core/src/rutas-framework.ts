import { cmp } from "./canonical.js";
import type { Contexto } from "./engine/contexto.js";
import { METODOS, normalizarRuta } from "./schema.js";

/**
 * `flowbrain check --routes` (dec. 289): la lista de rutas que da el propio framework es la verdad externa contra la
 * que se mide el grafo. Lee la salida de `debug:router` de Symfony (texto o `--format=json`), `route:list` de Laravel
 * (texto o `--json`), el log de arranque de Nest (`Mapped {/x, GET} route`), `rails routes`, un JSON genérico o un
 * archivo con una ruta por línea (`GET /x`). Dice qué rutas del framework no están en el grafo (lo que el índice no
 * vio: el recall medido en el proyecto real) y qué endpoints del grafo el framework no tiene (inventados o muertos).
 */

export interface RutaDeFramework {
  /** `ANY` si la ruta acepta cualquier método. */
  metodo: string;
  ruta: string;
  /** La línea del archivo de donde salió (o el índice en un JSON). */
  linea: number;
}

const METODO = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|ANY)(\|(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|ANY))*$/i;

/** Los métodos de una celda (`GET|HEAD` → GET; `ANY` o vacío → ANY). */
function metodos(celda: string): string[] {
  const ms = celda.toUpperCase().split(/[|,\s]+/).filter(Boolean);
  if (!ms.length || ms.includes("ANY")) return ["ANY"];
  const sinHead = ms.includes("GET") ? ms.filter((m) => m !== "HEAD") : ms;
  return [...new Set(sinHead)];
}

/** Ruta del framework a la forma del grafo: `/users/{}` (los parámetros sin nombre: cada framework los nombra distinto). */
export function rutaComparable(ruta: string): string {
  const r = ruta
    .trim()
    .replace(/\(\.:format\)$/, "")
    .replace(/\([^)]*\)/g, "")
    .replace(/<(?:\w+:)?(\w+)>/g, "{$1}")
    .replace(/\{(\w+)[?:][^}]*\}/g, "{$1}")
    .replace(/\*\w*/g, "{}");
  return normalizarRuta(r).replace(/\{[^}]*\}/g, "{}");
}

function desdeJson(texto: string): RutaDeFramework[] | null {
  let j: unknown;
  try {
    j = JSON.parse(texto);
  } catch {
    return null;
  }
  const out: RutaDeFramework[] = [];
  const agregar = (x: Record<string, unknown>, i: number) => {
    const ruta = [x["path"], x["uri"], x["route"], x["url"], x["ruta"]].find((v): v is string => typeof v === "string");
    if (!ruta) return;
    const m = [x["method"], x["methods"], x["verb"], x["metodo"]].find((v) => typeof v === "string" || Array.isArray(v));
    for (const met of metodos(Array.isArray(m) ? m.join("|") : ((m as string | undefined) ?? ""))) out.push({ metodo: met, ruta, linea: i + 1 });
  };
  if (Array.isArray(j)) j.forEach((x, i) => x && typeof x === "object" && agregar(x as Record<string, unknown>, i));
  else if (j && typeof j === "object") Object.values(j as Record<string, unknown>).forEach((x, i) => x && typeof x === "object" && agregar(x as Record<string, unknown>, i));
  return out;
}

/** Lee la lista de rutas de un framework, en cualquiera de los formatos conocidos. */
export function leerRutasDelFramework(texto: string): RutaDeFramework[] {
  const json = /^\s*[[{]/.test(texto) ? desdeJson(texto) : null;
  if (json) return json;
  const out: RutaDeFramework[] = [];
  texto.split("\n").forEach((l, i) => {
    const linea = i + 1;
    // Nest: `[RouterExplorer] Mapped {/users/:id, GET} route`.
    const nest = /Mapped \{([^,}]+),\s*(\w+)\}/.exec(l);
    if (nest) {
      for (const m of metodos(nest[2]!)) out.push({ metodo: m, ruta: nest[1]!.trim(), linea });
      return;
    }
    const t = l.replace(/[│|]\s*$/, "").trim().split(/\s+/).filter(Boolean);
    const im = t.findIndex((x) => METODO.test(x));
    if (im < 0) return;
    const resto = t.slice(im + 1);
    // Symfony: Name Method Scheme Host Path → la primera que empieza con `/`. Laravel: la URI va sin `/` inicial.
    const ruta = resto.find((x) => x.startsWith("/")) ?? resto.find((x) => !METODO.test(x) && /^[\w{}:.*-]+(\/[\w{}:.?*-]*)*$/.test(x) && !/^\.+$/.test(x));
    if (!ruta) return;
    for (const m of metodos(t[im]!)) out.push({ metodo: m, ruta, linea });
  });
  return out;
}

export interface ComparacionDeRutas {
  framework: number;
  grafo: number;
  coinciden: number;
  /** De las rutas del framework, cuántas están en el grafo (%). */
  recall: number | null;
  /** De los endpoints del grafo, cuántos tiene el framework (%). */
  precision: number | null;
  /** Rutas del framework que el grafo no tiene. */
  faltan: string[];
  /** Endpoints del grafo que el framework no tiene. */
  sobran: string[];
  /** Faltantes que coinciden con un endpoint del grafo si se ignora un prefijo (montaje o prefijo global que el índice no vio). */
  porPrefijo: Array<{ framework: string; grafo: string }>;
  /** Rutas propias del framework (`/_profiler`, `/_wdt`…): no son del código del proyecto. */
  delFramework: string[];
  avisos: string[];
}

/** Compara las rutas del framework con los endpoints HTTP del grafo (o los de un repo, si se pasa). */
export function compararRutas(ctx: Contexto, rutas: RutaDeFramework[], opciones: { repo?: string } = {}): ComparacionDeRutas {
  const svcsDelRepo = opciones.repo ? new Set(ctx.graph.edges.filter((e) => e.verbo === "vive_en" && e.hasta === opciones.repo).map((e) => e.desde)) : null;
  const http = new Set<string>(METODOS);
  const eps = ctx.graph.nodes
    .filter((n) => n.tipo === "endpoint" && http.has(String(n.atributos["metodo"]).toUpperCase()))
    .filter((n) => !svcsDelRepo || svcsDelRepo.has(n.id.slice(0, n.id.indexOf(":"))))
    .map((n) => ({ id: n.id, metodo: String(n.atributos["metodo"]).toUpperCase(), ruta: rutaComparable(String(n.atributos["ruta"])) }));
  const delFramework: string[] = [];
  const propias = rutas.filter((r) => {
    const interna = /^\/?_(profiler|wdt|error|ignition|debugbar)|^\/?(sanctum\/csrf-cookie|telescope|horizon|up)(\/|$)/.test(r.ruta.replace(/^\//, "/"));
    if (interna) delFramework.push(`${r.metodo} ${r.ruta}`);
    return !interna;
  });
  const coincide = (r: RutaDeFramework, e: { metodo: string; ruta: string }, ruta = rutaComparable(r.ruta)) => e.ruta === ruta && (r.metodo === "ANY" || r.metodo === e.metodo);
  const vistos = new Set<string>();
  const faltan: string[] = [];
  const porPrefijo: ComparacionDeRutas["porPrefijo"] = [];
  let coinciden = 0;
  for (const r of propias) {
    const hits = eps.filter((e) => coincide(r, e));
    if (hits.length) {
      coinciden++;
      for (const h of hits) vistos.add(h.id);
      continue;
    }
    const ruta = rutaComparable(r.ruta);
    const sufijo = eps.find((e) => (r.metodo === "ANY" || r.metodo === e.metodo) && e.ruta !== ruta && (ruta.endsWith(e.ruta) || e.ruta.endsWith(ruta)) && e.ruta !== "/");
    if (sufijo) porPrefijo.push({ framework: `${r.metodo} ${r.ruta}`, grafo: sufijo.id });
    faltan.push(`${r.metodo} ${r.ruta}`);
  }
  const sobran = eps.filter((e) => !vistos.has(e.id)).map((e) => e.id).sort(cmp);
  const pct = (n: number, de: number) => (de ? Math.round((1000 * n) / de) / 10 : null);
  const avisos: string[] = [];
  if (!rutas.length) avisos.push("no route could be read from the file: pass the output of the framework's route list (debug:router, route:list, rails routes, Nest's startup log) or a file with one `METHOD /path` per line");
  if (porPrefijo.length) avisos.push(`${porPrefijo.length} missing routes match a graph endpoint once a prefix is ignored: a global prefix or a mount the index did not see`);
  return {
    framework: propias.length,
    grafo: eps.length,
    coinciden,
    recall: pct(coinciden, propias.length),
    precision: pct(eps.length - sobran.length, eps.length),
    faltan: faltan.sort(cmp),
    sobran,
    porPrefijo,
    delFramework,
    avisos,
  };
}
