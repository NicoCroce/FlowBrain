import { cmpTuple } from "./canonical.js";
import { IS_TEST, type Card } from "./features.js";
import type { Graph } from "./schema.js";
import { ASCEND_JS, type CallForAscent } from "./ascend.js";

/**
 * Dependency model of the viewer: "A depends on B" (if B changes, A may be affected). It feeds two views: the dependency
 * map between features and the impact analysis. It combines the technical graph (services that call, read or write) with
 * what the cards derive (a feature that uses another, touches a table or calls an endpoint), so it works for any piece:
 * table, endpoint, service, external or feature.
 */

/** [from, to, verb, times]: `from` depends on `to`. */
export type Dependency = [string, string, string, number];

/** Graph verbs that express dependency, in the direction of the edge. */
const DEPENDENCY_VERBS = new Set(["calls", "publishes_to", "consumes_from", "reads_from", "writes_to", "depends_on", "uses"]);

export function graphDependencies(graph: Graph, cards: Card[]): Dependency[] {
  const type = new Map(graph.nodes.map((n) => [n.id, n.type]));
  const m = new Map<string, Dependency>();
  const add = (from: string, until: string, verb: string, times = 1) => {
    if (from === until || !type.has(from) || !type.has(until)) return;
    const k = `${from}\u0000${until}\u0000${verb}`;
    const d = m.get(k);
    if (d) d[3] += times;
    else m.set(k, [from, until, verb, times]);
  };
  for (const e of graph.edges) {
    if (e.status === "deprecated") continue;
    // What leaves a feature is added by the cards below, with their counts
    // (except towards a library: that is not in the cards).
    if (DEPENDENCY_VERBS.has(e.verb) && (type.get(e.from) !== "feat" || type.get(e.to) === "lib")) {
      add(e.from, e.to, e.verb);
      if (e.endpoint) add(e.from, e.endpoint, "calls");
    }
    // A feature depends on the service that implements it; a table, on the database where it lives.
    if (e.verb === "implements") add(e.to, e.from, "implements");
    if (e.verb === "lives_in" && type.get(e.from) === "table") add(e.from, e.to, "lives_in");
    // A queue depends on whoever publishes to it: if the message changes, its consumers are affected.
    if (e.verb === "publishes_to") add(e.to, e.from, "feeds");
  }
  // A feature uses the components that render its screens: changing a design-system component reaches them (the screen
  // does not drag its feature by propagation, so it is added directly).
  const featuresOf = new Map<string, string[]>();
  for (const e of graph.edges) if (e.verb === "implements" && type.get(e.from) === "screen" && type.get(e.to) === "feat") featuresOf.set(e.from, [...(featuresOf.get(e.from) ?? []), e.to]);
  for (const e of graph.edges) if (e.verb === "uses" && e.status !== "deprecated" && type.get(e.to) === "component") for (const f of featuresOf.get(e.from) ?? []) add(f, e.to, "uses");
  for (const f of cards) {
    for (const u of f.usesFeatures) {
      const owner = cards.find((x) => x.id === u);
      const endpoints = owner ? new Set(f.uses.filter((x) => x.endpoint && owner.exposes.includes(x.endpoint)).map((x) => x.endpoint)).size : 0;
      add(f.id, u, "uses", Math.max(1, endpoints));
    }
    for (const d of f.data) {
      if (d.writes) add(f.id, d.table, "writes_to", d.writes);
      if (d.reads) add(f.id, d.table, "reads_from", d.reads);
    }
    for (const u of f.uses) {
      if (u.endpoint) add(f.id, u.endpoint, "calls", u.times);
      else add(f.id, u.to, "calls", u.times);
    }
  }
  return [...m.values()].sort((a, b) => cmpTuple([a[0], a[1], a[2]], [b[0], b[1], b[2]]));
}

/**
 * Reverse walk by levels, in plain JavaScript: the viewer (embedded) and the tests (evaluated) use it, so there is a
 * single implementation. Level 1 is the pieces that depend directly on the origin; level 2, those that depend on those.
 * `implements` is only followed from the origin: changing a service affects what it implements, but reaching a service by
 * propagation does not drag all its features. A queue reached because its publisher changed affects the consumers, not
 * the other publishers.
 */
export const IMPACT_JS = String.raw`function impact(deps, origin) {
  var incoming = {};
  deps.forEach(function (d) { (incoming[d[1]] = incoming[d[1]] || []).push(d); });
  var seen = {}, reachedBy = {}, levels = [], frontier = [origin];
  seen[origin] = true;
  while (frontier.length) {
    var level = [];
    frontier.forEach(function (id) {
      (incoming[id] || []).forEach(function (d) {
        if (d[2] === "implements" && id !== origin) return;
        if (d[2] === "publishes_to" && reachedBy[id] === "feeds") return;
        if (seen[d[0]]) return;
        seen[d[0]] = true;
        reachedBy[d[0]] = d[2];
        level.push({ id: d[0], via: id, verb: d[2] });
      });
    });
    if (!level.length) break;
    level.sort(function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; });
    levels.push(level);
    frontier = level.map(function (x) { return x.id; });
  }
  return levels;
}`;

/**
 * The other direction: what a piece depends on (what, if it changes, affects it), by levels. The same rules:
 * "implements" only from the origin, and a service reached is not expanded (it would be everything that service touches).
 * `typeOf(id)` gives the type of each piece. The viewer and the MCP use it.
 */
export const DEPENDS_JS = String.raw`function dependsOn(deps, origin, typeOf, limit) {
  var outgoing = {};
  deps.forEach(function (d) { (outgoing[d[0]] = outgoing[d[0]] || []).push(d); });
  var seen = {}, levels = [], frontier = [origin];
  seen[origin] = true;
  // No limit by default (dec. 264): it ends because it does not repeat pieces. limit only if the caller asks for it.
  while (frontier.length && levels.length < (limit || Infinity)) {
    var level = [];
    frontier.forEach(function (id) {
      if (id !== origin && typeOf(id) === "svc") return;
      (outgoing[id] || []).forEach(function (d) {
        if (d[2] === "implements" && id !== origin) return;
        if (seen[d[1]]) return;
        seen[d[1]] = true;
        level.push({ id: d[1], via: id, verb: d[2] });
      });
    });
    if (!level.length) break;
    level.sort(function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; });
    levels.push(level);
    frontier = level.map(function (x) { return x.id; });
  }
  return levels;
}`;

export interface Affected {
  id: string;
  /** Piece it depends on (from the previous level) and how. */
  via: string;
  verb: string;
}

export const impact = new Function(`${IMPACT_JS}; return impact;`)() as (deps: Dependency[], origin: string) => Affected[][];
export const dependsOn = new Function(`${DEPENDS_JS}; return dependsOn;`)() as (deps: Dependency[], origin: string, typeOf: (id: string) => string | undefined, limit?: number) => Affected[][];

/**
 * Code impact (a symbol or those of a file), with a single implementation for the MCP (`impact` of a symbol) and the
 * viewer (Impact), dec. 283. There used to be two: the viewer followed calls and type uses and jumped to the graph through
 * the endpoints and features reached; the MCP's `impact` was `who_calls` (only calls, without following the graph), and
 * the same question gave two answers.
 *
 * Breadth-first from `origin` (symbol ids), so each piece ends at its minimum `depth` (dec. 281):
 * - Code: whoever calls (`calls`) or names (`uses`) each symbol reached; above a generic executor, only the callers that
 *   pass it the class it was reached through (`ascendByCall`, dec. 259).
 * - Bridges to the graph (`e.bridges(id)`): the endpoint a symbol serves, the one it wraps (a middleware, a guard) and the
 *   feature that owns its file.
 * - Graph: the same rules as `impact` (`implements` only from a piece reached through a bridge; a queue reached because its
 *   publisher changed affects the consumers).
 *
 * `e`: `{ ascends(id) → [{ o, v, x }], class(id), bridges(id) → [{ id, verb, via? }], deps, isPiece(id), marked? }`.
 * Returns the pieces by depth (`levels[i]` = depth i + 1; there may be an empty one in the middle, when the only thing
 * that happens at that depth is climbing again through an executor with another class). Needs `ASCEND_JS`.
 */
export const CODE_IMPACT_JS = String.raw`function codeImpact(origin, e) {
  var incoming = {};
  (e.deps || []).forEach(function (d) { (incoming[d[1]] = incoming[d[1]] || []).push(d); });
  var seen = {}, reachedBy = {}, bridged = {}, levels = [], frontier = [], expanded = {};
  (e.marked || []).forEach(function (id) { seen[id] = true; });
  origin.forEach(function (id) { seen[id] = true; expanded[id + "|"] = true; frontier.push({ id: id, r: null, isCode: true }); });
  var byId = function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; };
  // Everything in id order: the MCP and the viewer name each symbol the same (repo:path#Name), so they reach the same
  // things by the same path (each piece's "via"), whatever order each one keeps the calls in.
  for (var depth = 1; frontier.length; depth++) {
    var level = [], nextFrontier = [];
    frontier.sort(function (a, b) { return byId(a, b) || ((a.r ? a.r.by + "=" + a.r.class : "") < (b.r ? b.r.by + "=" + b.r.class : "") ? -1 : 1); });
    frontier.forEach(function (f) {
      if (f.isCode) {
        e.ascends(f.id).slice().sort(function (a, b) { return a.o < b.o ? -1 : a.o > b.o ? 1 : a.v < b.v ? -1 : a.v > b.v ? 1 : 0; }).forEach(function (r) {
          var s = ascendByCall(f.r, r.x || {}, e.class(f.id));
          if (!s.follows) return;
          if (!seen[r.o]) { seen[r.o] = true; level.push({ id: r.o, via: f.id, verb: r.v, depth: depth }); }
          var k = r.o + "|" + (s.r ? s.r.by + "=" + s.r.class : "");
          if (!expanded[k]) { expanded[k] = true; nextFrontier.push({ id: r.o, r: s.r, isCode: true }); }
        });
        e.bridges(f.id).slice().sort(byId).forEach(function (p) {
          if (seen[p.id] || !e.isPiece(p.id)) return;
          seen[p.id] = true; bridged[p.id] = true;
          level.push({ id: p.id, via: p.via || f.id, verb: p.verb, depth: depth });
          nextFrontier.push({ id: p.id, isCode: false });
        });
      } else {
        (incoming[f.id] || []).forEach(function (d) {
          if (d[2] === "implements" && !bridged[f.id]) return;
          if (d[2] === "publishes_to" && reachedBy[f.id] === "feeds") return;
          if (seen[d[0]]) return;
          seen[d[0]] = true; reachedBy[d[0]] = d[2];
          level.push({ id: d[0], via: f.id, verb: d[2], depth: depth });
          nextFrontier.push({ id: d[0], isCode: false });
        });
      }
    });
    level.sort(function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; });
    levels.push(level);
    frontier = nextFrontier;
  }
  while (levels.length && !levels[levels.length - 1].length) levels.pop();
  return levels;
}`;

export interface AffectedCode extends Affected {
  depth: number;
}
export interface CodeImpactEntry {
  ascends(id: string): Array<{ o: string; v: string; x?: CallForAscent | null }>;
  class(id: string): string | null;
  bridges(id: string): Array<{ id: string; verb: string; via?: string }>;
  deps: Dependency[];
  isPiece(id: string): boolean;
  marked?: string[];
}
export const codeImpact = new Function(`${ASCEND_JS}; ${CODE_IMPACT_JS}; return codeImpact;`)() as (origin: string[], e: CodeImpactEntry) => AffectedCode[][];

/**
 * What a method is used for, as the index sees it (dec. 374): who calls or names it directly (the tests apart) and, climbing
 * to the end with the same rule as `who_calls`, which endpoints and screens get there. The MCP's `fidelity` and the
 * viewer use this same function. A test is not a use: climbing does not go through it. Needs `ASCEND_JS`.
 *
 * `e`: `{ ascends(id) → [{ o, x }], class(id), handles(id) → endpoints, screensOf(id) → screens of a component or an endpoint }`.
 */
export const USED_BY_JS = `var TEST_FILE = new RegExp(${JSON.stringify(IS_TEST.source)});
` + String.raw`function usedBy(origin, e) {
  var direct = {}, tests = {}, endpoints = {}, screens = {}, expanded = {}, routes = [], front = [{ id: origin, r: null, way: [origin] }];
  expanded[origin + "|"] = true;
  var into = function (set, ids) { ids.forEach(function (id) { set[id] = true; }); };
  while (front.length) {
    var next = [];
    front.forEach(function (f) {
      // The way down from each end, the shortest: by levels, the first one to get there.
      var start = false, end = function (id, seen) { start = true; if (!seen[id]) routes.push({ to: id, steps: f.way }); seen[id] = true; };
      e.screensOf(f.id).forEach(function (s) { end(s, screens); });
      e.handles(f.id).forEach(function (ep) { end(ep, endpoints); into(screens, e.screensOf(ep)); });
      e.ascends(f.id).forEach(function (r) {
        var s = ascendByCall(f.r, r.x || {}, e.class(f.id));
        if (!s.follows || r.o === origin) return;
        var isTest = TEST_FILE.test(r.o.slice(r.o.indexOf(":") + 1, r.o.lastIndexOf("#")));
        if (f.id === origin) (isTest ? tests : direct)[r.o] = true;
        if (!isTest) start = true;
        var k = r.o + "|" + (s.r ? s.r.by + "=" + s.r.class : "");
        if (!isTest && !expanded[k]) { expanded[k] = true; next.push({ id: r.o, r: s.r, way: [r.o].concat(f.way) }); }
      });
      // Nobody calls it, and it is no end: the way starts there.
      if (!start) routes.push({ to: null, steps: f.way });
    });
    front = next;
  }
  return { callers: Object.keys(direct).sort(), tests: Object.keys(tests).sort(), endpoints: Object.keys(endpoints).sort(), screens: Object.keys(screens).sort(), routes: routes };
}`;
export interface UsedByEntry {
  ascends(id: string): Array<{ o: string; x?: CallForAscent | null }>;
  class(id: string): string | null;
  handles(id: string): readonly string[];
  screensOf(id: string): readonly string[];
}
export const usedBy = new Function(`${ASCEND_JS}; ${USED_BY_JS}; return usedBy;`)() as (origin: string, e: UsedByEntry) => { callers: string[]; tests: string[]; endpoints: string[]; screens: string[]; routes: Array<{ to: string | null; steps: string[] }> };
