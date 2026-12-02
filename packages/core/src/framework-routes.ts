import { cmp } from "./canonical.js";
import type { Context } from "./engine/context.js";
import { METHODS, normalizePath } from "./schema.js";

/**
 * `flowbrain check --routes` (dec. 289): the list of routes the framework itself gives is the external truth the graph is
 * measured against. It reads the output of Symfony's `debug:router` (text or `--format=json`), Laravel's `route:list`
 * (text or `--json`), Nest's startup log (`Mapped {/x, GET} route`), `rails routes`, a generic JSON or a file with one
 * route per line (`GET /x`). It says which framework routes are not in the graph (what the index did not see: the recall
 * measured in the real project) and which graph endpoints the framework does not have (invented or dead).
 */

export interface FrameworkRoute {
  /** `ANY` if the route accepts any method. */
  method: string;
  path: string;
  /** The line of the file it came from (or the index in a JSON). */
  line: number;
}

const METHOD = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|ANY)(\|(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|ANY))*$/i;

/** The methods of a cell (`GET|HEAD` → GET; `ANY` or empty → ANY). */
function methods(cell: string): string[] {
  const ms = cell.toUpperCase().split(/[|,\s]+/).filter(Boolean);
  if (!ms.length || ms.includes("ANY")) return ["ANY"];
  const withoutHead = ms.includes("GET") ? ms.filter((m) => m !== "HEAD") : ms;
  return [...new Set(withoutHead)];
}

/** Framework route to the graph's form: `/users/{}` (unnamed parameters: each framework names them differently). */
export function comparableRoute(path: string): string {
  const r = path
    .trim()
    .replace(/\(\.:format\)$/, "")
    .replace(/\([^)]*\)/g, "")
    .replace(/<(?:\w+:)?(\w+)>/g, "{$1}")
    .replace(/\{(\w+)[?:][^}]*\}/g, "{$1}")
    .replace(/\*\w*/g, "{}");
  return normalizePath(r).replace(/\{[^}]*\}/g, "{}");
}

function fromJson(text: string): FrameworkRoute[] | null {
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    return null;
  }
  const out: FrameworkRoute[] = [];
  const add = (x: Record<string, unknown>, i: number) => {
    const path = [x["path"], x["uri"], x["route"], x["url"], x["path"]].find((v): v is string => typeof v === "string");
    if (!path) return;
    const m = [x["method"], x["methods"], x["verb"], x["method"]].find((v) => typeof v === "string" || Array.isArray(v));
    for (const met of methods(Array.isArray(m) ? m.join("|") : ((m as string | undefined) ?? ""))) out.push({ method: met, path: path, line: i + 1 });
  };
  if (Array.isArray(j)) j.forEach((x, i) => x && typeof x === "object" && add(x as Record<string, unknown>, i));
  else if (j && typeof j === "object") Object.values(j as Record<string, unknown>).forEach((x, i) => x && typeof x === "object" && add(x as Record<string, unknown>, i));
  return out;
}

/** Reads a framework's route list, in any of the known formats. */
export function readFrameworkRoutes(text: string): FrameworkRoute[] {
  const json = /^\s*[[{]/.test(text) ? fromJson(text) : null;
  if (json) return json;
  const out: FrameworkRoute[] = [];
  text.split(/\r?\n/).forEach((l, i) => {
    const line = i + 1;
    // Nest: `[RouterExplorer] Mapped {/users/:id, GET} route`.
    const nest = /Mapped \{([^,}]+),\s*(\w+)\}/.exec(l);
    if (nest) {
      for (const m of methods(nest[2]!)) out.push({ method: m, path: nest[1]!.trim(), line: line });
      return;
    }
    const t = l.replace(/[│|]\s*$/, "").trim().split(/\s+/).filter(Boolean);
    const im = t.findIndex((x) => METHOD.test(x));
    if (im < 0) return;
    const rest = t.slice(im + 1);
    // Symfony: Name Method Scheme Host Path → the first one that starts with `/`. Laravel: the URI has no leading `/`.
    const path = rest.find((x) => x.startsWith("/")) ?? rest.find((x) => !METHOD.test(x) && /^[\w{}:.*-]+(\/[\w{}:.?*-]*)*$/.test(x) && !/^\.+$/.test(x));
    if (!path) return;
    for (const m of methods(t[im]!)) out.push({ method: m, path: path, line: line });
  });
  return out;
}

export interface RouteComparison {
  framework: number;
  graph: number;
  match: number;
  /** Of the framework's routes, how many are in the graph (%). */
  recall: number | null;
  /** Of the graph's endpoints, how many the framework has (%). */
  precision: number | null;
  /** Framework routes the graph does not have. */
  missing: string[];
  /** Graph endpoints the framework does not have. */
  extra: string[];
  /** Missing ones that match a graph endpoint if a prefix is ignored (a mount or global prefix the index did not see). */
  byPrefix: Array<{ framework: string; graph: string }>;
  /** The framework's own routes (`/_profiler`, `/_wdt`…): they are not the project's code. */
  fromFramework: string[];
  notices: string[];
}

/** Compares the framework's routes with the graph's HTTP endpoints (or those of one repo, if given). */
export function compareRoutes(ctx: Context, paths: FrameworkRoute[], options: { repo?: string } = {}): RouteComparison {
  const repoServices = options.repo ? new Set(ctx.graph.edges.filter((e) => e.verb === "lives_in" && e.to === options.repo).map((e) => e.from)) : null;
  const http = new Set<string>(METHODS);
  const eps = ctx.graph.nodes
    .filter((n) => n.type === "endpoint" && http.has(String(n.attributes["method"]).toUpperCase()))
    .filter((n) => !repoServices || repoServices.has(n.id.slice(0, n.id.indexOf(":"))))
    .map((n) => ({ id: n.id, method: String(n.attributes["method"]).toUpperCase(), path: comparableRoute(String(n.attributes["path"])) }));
  return compareRouteLists(eps, paths);
}

/**
 * Compares the framework's routes with a list of endpoints (`path` already through `comparableRoute`): those of the graph,
 * or those a repo gives in memory (`flowbrain profile test --routes`, dec. 321).
 */
export function compareRouteLists(eps: Array<{ id: string; method: string; path: string }>, paths: FrameworkRoute[]): RouteComparison {
  const framework: string[] = [];
  const own = paths.filter((r) => {
    const internal = /^\/?_(profiler|wdt|error|ignition|debugbar)|^\/?(sanctum\/csrf-cookie|telescope|horizon|up)(\/|$)/.test(r.path.replace(/^\//, "/"));
    if (internal) framework.push(`${r.method} ${r.path}`);
    return !internal;
  });
  const matches = (r: FrameworkRoute, e: { method: string; path: string }, path = comparableRoute(r.path)) => e.path === path && (r.method === "ANY" || r.method === e.method);
  const seen = new Set<string>();
  const missing: string[] = [];
  const byPrefix: RouteComparison["byPrefix"] = [];
  let match = 0;
  for (const r of own) {
    const hits = eps.filter((e) => matches(r, e));
    if (hits.length) {
      match++;
      for (const h of hits) seen.add(h.id);
      continue;
    }
    const path = comparableRoute(r.path);
    const suffix = eps.find((e) => (r.method === "ANY" || r.method === e.method) && e.path !== path && (path.endsWith(e.path) || e.path.endsWith(path)) && e.path !== "/");
    if (suffix) byPrefix.push({ framework: `${r.method} ${r.path}`, graph: suffix.id });
    missing.push(`${r.method} ${r.path}`);
  }
  const extra = eps.filter((e) => !seen.has(e.id)).map((e) => e.id).sort(cmp);
  const pct = (n: number, de: number) => (de ? Math.round((1000 * n) / de) / 10 : null);
  const notices: string[] = [];
  if (!paths.length) notices.push("no route could be read from the file: pass the output of the framework's route list (debug:router, route:list, rails routes, Nest's startup log) or a file with one `METHOD /path` per line");
  if (byPrefix.length) notices.push(`${byPrefix.length} missing routes match a graph endpoint once a prefix is ignored: a global prefix or a mount the index did not see`);
  return {
    framework: own.length,
    graph: eps.length,
    match: match,
    recall: pct(match, own.length),
    precision: pct(eps.length - extra.length, eps.length),
    missing: missing.sort(cmp),
    extra: extra,
    byPrefix: byPrefix,
    fromFramework: framework,
    notices: notices,
  };
}
