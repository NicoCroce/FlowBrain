import { keyClass, ascentSignature, ascendByCall, type AscentConstraint, type CallForAscent } from "../ascend.js";
import { cmp } from "../canonical.js";
import { IS_TEST } from "../features.js";
import { layerOf } from "../layers.js";
import { CONFIDENCE, ENDPOINT_REF, normalizePath, type EndpointWrapper, type Origin } from "../schema.js";
import { screenRoots } from "../screens.js";
import { cites, index, indexNotices, parts, resolveEndpoints, resolveScreen, resolveSymbol, suggestions, versions } from "./code.js";
import type { Context } from "./context.js";
import { QueryError, normalize } from "./tools.js";

/**
 * The path between any two pieces: a screen, a feature, an endpoint, a method, a table, a queue, an external. Method by
 * method, each hop with its line, and crossing brains where an HTTP call is served by another one (dec. 395).
 *
 * It looks first for what the code always does and was read with certainty. Only if that joins nothing does it look at the
 * rest: calls on the error path, implementations it could not choose among, crossings nobody confirmed, navigation, types,
 * and last what the graph only knows of a whole piece. So a short doubtful hop never hides the real chain.
 *
 * If neither piece reaches the other, it says where they meet: what both reach, or what reaches both.
 */

/** A brain in the search. `name`: null when there is only one. */
export interface PathBrain {
  name: string | null;
  ctx: Context;
}

/** A hop between brains: the line that calls and the piece of the other brain that answers. */
export interface PathCrossing {
  from: { brain: string; evidence: string };
  toward: { brain: string; id: string };
  verb: string;
  unconfirmed?: true;
}

export interface PathParams {
  from: string;
  to: string;
}

type Bindings = ReadonlyMap<string, string[][]>;

/** 0: what the code always does, read with certainty. 1: also the rest. 2: also what the graph only knows of a whole piece. */
type Search = 0 | 1 | 2;
const SEARCHES: readonly Search[] = [0, 1, 2];

interface Edge {
  a: string;
  b: string;
  verb: string;
  ev: string | null;
  confidence: number;
  origin?: string;
  via?: string;
  /** In which search it takes part (`Search`). */
  search?: Search;
  onFailure?: true;
  unconfirmed?: true;
  /** What the graph knows of the whole piece, without the methods in between. */
  whole?: true;
  /** Dynamic dispatch: the parameter it goes by, and the classes that could answer that same call. */
  dispatch?: { by: string; classes: string[] };
  binding?: CallForAscent["binding"];
}

interface Net {
  out: Map<string, Edge[]>;
  in: Map<string, Edge[]>;
}

/** Pieces everything hangs from: joined through them, any two pieces would be related. */
const HUBS = new Set(["svc", "repo", "team"]);
/** Where two pieces meet with a meaning: sharing a helper function says nothing. */
const DATA = new Set(["table", "queue", "ext", "endpoint", "db"]);
const confidenceOf = (origin: string | undefined) => CONFIDENCE[(origin ?? "parser") as Origin] ?? CONFIDENCE.parser;
const READS: Record<string, string> = {
  calls: "calls", calls_endpoint: "calls", serves: "is served by", wraps: "is wrapped by", draws: "draws", uses: "uses", names: "names", reads_from: "reads", writes_to: "writes to", publishes_to: "publishes to",
  delivers_to: "delivers to", implements: "includes", exposes: "exposes", contains: "contains", navigates_to: "leads to", depends_on: "depends on", is_code: "is the code of",
};

const nets = new WeakMap<Context, Net>();

/** What each piece of a brain does with the others, method by method. Ids: those of the graph and `repo:file#Symbol`. */
function netOf(ctx: Context): Net {
  const known = nets.get(ctx);
  if (known) return known;
  const ix = index(ctx);
  const net: Net = { out: new Map(), in: new Map() };
  const add = (e: Edge) => {
    if (e.a === e.b) return;
    (net.out.get(e.a) ?? net.out.set(e.a, []).get(e.a)!).push(e);
    (net.in.get(e.b) ?? net.in.set(e.b, []).get(e.b)!).push(e);
  };
  // A line outside any function belongs to its file.
  const point = (k: string) => k.replace(/#L\d+(?:-L?\d+)?$/, "");
  const read = { confidence: CONFIDENCE.parser };
  for (const [file, s] of ix.structure) {
    const repo = file.slice(0, file.indexOf(":"));
    const groups = new Map<string, string[]>();
    const group = (i: (typeof s.invokes)[number]) => `${i.from}\u0000${i.line}\u0000${i.dispatch!.by}`;
    const classOf = (i: (typeof s.invokes)[number]) => keyClass(`${repo}:${i.file}#${i.symbol}`) ?? "";
    for (const i of s.invokes) if (i.dispatch) groups.set(group(i), [...(groups.get(group(i)) ?? []), classOf(i)]);
    for (const i of s.invokes) {
      const origin = i.extractor ? "extractor" : i.profile ? "profile" : undefined;
      add({
        a: `${file}#${i.from}`, b: `${repo}:${i.file}#${i.symbol}`, verb: "calls", ev: `${file}#L${i.line}`, confidence: confidenceOf(origin),
        ...(origin ? { origin } : {}), ...(i.via ? { via: i.via } : {}), ...(i.onFailure ? { onFailure: true as const, search: 1 as const } : {}),
        ...(i.dispatch ? { dispatch: { by: i.dispatch.by, classes: groups.get(group(i))! } } : {}), ...(i.binding?.length ? { binding: i.binding } : {}),
      });
    }
    for (const r of s.references ?? []) add({ a: `${file}#${r.from}`, b: `${repo}:${r.file}#${r.symbol}`, verb: "names", ev: `${file}#L${r.line}`, ...read, search: 1 });
  }
  const touch = (a: string, b: string, t: { evidence: string; origin?: string }, verb: string) => add({ a, b, verb, ev: t.evidence, confidence: confidenceOf(t.origin), ...(t.origin ? { origin: t.origin } : {}) });
  for (const [table, ts] of ix.touchTable) for (const t of ts) touch(point(t.key), table, t, t.verb);
  for (const [ep, cs] of ix.endpointCall) for (const c of cs) touch(point(c.key), ep, c, "calls");
  for (const t of ix.outside) {
    if (t.verb === "consumes_from") touch(t.to, point(t.key), t, "delivers_to");
    else touch(point(t.key), t.to, t, t.verb);
  }
  for (const [k, eps] of ix.handler) for (const ep of eps) add({ a: ep, b: k, verb: "serves", ev: (ctx.node.get(ep)?.attributes["evidence"] as string | undefined) ?? null, ...read });
  for (const [ep, ws] of ix.wrappers as Map<string, EndpointWrapper[]>) for (const w of ws) if (w.symbol) add({ a: ep, b: w.symbol, verb: "wraps", ev: w.evidence, ...read });
  for (const n of ctx.graph.nodes) {
    if (n.type === "screen") for (const c of screenRoots(n.attributes)) add({ a: n.id, b: c, verb: "draws", ev: (n.attributes["evidence"] as string | undefined) ?? null, ...read });
    const file = n.type === "component" ? (n.attributes["file"] as string | undefined) : undefined;
    if (file) for (const s of ix.structure.get(file)?.symbols ?? []) if (s.name === n.name || s.name.startsWith(`${n.name}.`)) add({ a: n.id, b: `${file}#${s.name}`, verb: "is_code", ev: `${file}#L${s.line}`, ...read });
  }
  for (const f of ix.cards.values()) for (const ep of f.exposes) add({ a: f.id, b: ep, verb: "exposes", ev: (ctx.node.get(ep)?.attributes["evidence"] as string | undefined) ?? null, ...read });
  for (const e of ctx.graph.edges) {
    if (e.status === "deprecated" || e.verb === "lives_in") continue;
    const to = e.endpoint && ctx.node.has(e.endpoint) ? e.endpoint : e.to;
    const a = ctx.node.get(e.from)?.type, b = ctx.node.get(to)?.type;
    if (!a || !b || (a === "repo" && b === "file")) continue;
    const x = { ev: e.evidence, confidence: e.confidence, ...(e.origin && e.origin !== "parser" ? { origin: e.origin } : {}) };
    // The feature includes its screens and endpoints: the graph writes it the other way around.
    if (e.verb === "implements" && b === "feat") add({ a: to, b: e.from, verb: "implements", ...x, ...(HUBS.has(a) ? { search: 1 as const } : {}) });
    else if (e.verb === "consumes_from") add({ a: to, b: e.from, verb: "delivers_to", ...x, search: 2, whole: true });
    else if (e.verb === "contains" || (e.verb === "uses" && b === "component")) add({ a: e.from, b: to, verb: e.verb, ...x });
    else add({ a: e.from, b: to, verb: e.verb, ...x, ...(["calls", "reads_from", "writes_to", "publishes_to"].includes(e.verb) ? { search: 2 as const, whole: true as const } : { search: 1 as const }) });
  }
  nets.set(ctx, net);
  return net;
}

const SEP = "\u0001";
const signature = (b: Bindings | null) => (b?.size ? [...b].map(([k, v]) => `${k}=${v.map((c) => c.join(">")).join("+")}`).sort(cmp).join(";") : "");

/** A state of the search: a piece and, inside a generic executor, which classes it was given. */
interface State {
  n: string;
  b: Bindings | null;
  depth: number;
  /** Every way of getting here in the fewest hops. */
  by: Array<{ from: State; e: Edge }>;
}

export function pathBetween(brains: PathBrain[], crossings: PathCrossing[], p: PathParams, home?: string | null) {
  const byName = new Map(brains.map((b) => [b.name ?? "", b]));
  const at = (n: string) => {
    const i = n.indexOf(SEP);
    return { brain: byName.get(n.slice(0, i))!, id: n.slice(i + 1) };
  };
  const full = (brain: string | null, id: string) => `${brain ?? ""}${SEP}${id}`;
  const typeOf = (n: string) => at(n).brain.ctx.node.get(at(n).id)?.type ?? null;

  // ---- the crossings, from the function that writes the call
  const crossOut = new Map<string, Edge[]>(), crossIn = new Map<string, Edge[]>();
  for (const x of crossings) {
    const from = byName.get(x.from.brain);
    if (!from || !byName.has(x.toward.brain)) continue;
    const m = /^([^#]+)#L(\d+)/.exec(x.from.evidence);
    const s = m ? index(from.ctx).structure.get(m[1]!) : undefined;
    const line = Number(m?.[2]);
    const inside = (s?.symbols ?? []).filter((y) => (y.type === "method" || y.type === "function") && y.line <= line && line <= (y.end ?? y.line)).sort((a, b) => b.line - a.line)[0];
    const e: Edge = { a: full(x.from.brain, m ? (inside ? `${m[1]}#${inside.name}` : m[1]!) : x.from.evidence), b: full(x.toward.brain, x.toward.id), verb: x.verb, ev: x.from.evidence, confidence: x.unconfirmed ? CONFIDENCE.inferred : CONFIDENCE.parser, ...(x.unconfirmed ? { unconfirmed: true as const, search: 1 as const } : {}) };
    crossOut.set(e.a, [...(crossOut.get(e.a) ?? []), e]);
    crossIn.set(e.b, [...(crossIn.get(e.b) ?? []), e]);
  }

  // ---- which pieces were asked for
  /** `loose`: a route only matched through a parameter (`/login` in `/{token}`): any other match is better. */
  const piecesIn = (b: PathBrain, ref: string, loose: boolean): string[] => {
    const { ctx } = b, ix = index(ctx);
    if (ctx.node.has(ref)) return [ref];
    const eps = resolveEndpoints(ctx, ref);
    const route = ENDPOINT_REF.exec(ref)?.[2] ?? ref;
    const literal = eps.filter((e) => normalizePath(route) === ctx.node.get(e)?.attributes["path"]);
    if (literal.length) return literal;
    if (loose) return eps;
    if (ref.startsWith("/") || /^screen\s+\//i.test(ref)) {
      try {
        const s = resolveScreen(ctx, ref);
        if (s) return [s.id];
      } catch (e) {
        if (!(e instanceof QueryError) || e.code !== "unknown_node") throw e;
      }
    }
    const symbols = resolveSymbol(ix, ref);
    if (symbols.length) return symbols;
    const q = normalize(ref);
    const named = ctx.graph.nodes.filter((n) => n.type !== "file" && [n.name, ...n.aliases].some((k) => normalize(k) === q)).map((n) => n.id);
    if (named.length) return named.sort(cmp);
    return [...ix.structure.keys()].filter((f) => f.slice(f.indexOf(":") + 1) === ref);
  };
  const resolvePiece = (ref: string) => {
    const slash = ref.indexOf("/");
    const chosen = slash > 0 ? byName.get(ref.slice(0, slash)) : undefined;
    const own = home != null ? byName.get(home) : undefined;
    const name = chosen ? ref.slice(slash + 1) : ref;
    const search = (loose: boolean) => (chosen ? [chosen] : brains).map((b) => ({ b, ids: piecesIn(b, name, loose) })).filter((x) => x.ids.length);
    const exact = search(false), found = exact.length ? exact : search(true);
    if (!found.length) {
      const s = [...new Set((chosen ? [chosen] : brains).flatMap((b) => suggestions(index(b.ctx), name)))];
      throw new QueryError("unknown_node", `could not resolve the piece: ${ref}${s.length ? ` (${s.join(", ")}?)` : ""}${brains.length > 1 && !chosen ? ` (searched in the brains ${brains.map((b) => b.name).join(", ")})` : ""}`);
    }
    // The brain of the repo you are in, if it has the piece; if not, all those that have one with that name.
    const mine = own ? found.filter((x) => x.b === own) : [];
    const used = mine.length ? mine : found;
    const nodes = new Set<string>();
    for (const { b, ids } of used)
      for (const id of ids) {
        nodes.add(full(b.name, id));
        // A file is everything written in it.
        const s = index(b.ctx).structure.get(id);
        if (s) for (const x of [...s.symbols.map((y) => y.name), ...s.invokes.map((i) => i.from)]) nodes.add(full(b.name, `${id}#${x}`));
      }
    return { asked: ref, matched: used.flatMap(({ b, ids }) => ids.map((id) => cite(full(b.name, id)))), alsoIn: found.filter((x) => !used.includes(x)).map((x) => x.b.name!), nodes };
  };
  const cite = (n: string) => {
    const { brain, id } = at(n);
    if (brain.ctx.node.has(id) || !id.includes("#")) return brain.name ? `${brain.name}/${id}` : id;
    return cites(index(brain.ctx), id);
  };

  const from = resolvePiece(p.from), to = resolvePiece(p.to);
  if ([...from.nodes].some((n) => to.nodes.has(n))) throw new QueryError("invalid_parameter", `\`from\` and \`to\` name the same piece, or one is inside the other: ${p.from}, ${p.to}`);

  // ---- the hops
  const isTest = (n: string) => {
    const { id } = at(n);
    return id.includes(":") && !byName.get(at(n).brain.name ?? "")!.ctx.node.has(id) && IS_TEST.test(id.slice(id.indexOf(":") + 1).replace(/#[^#]*$/, ""));
  };
  const asked = (n: string) => from.nodes.has(n) || to.nodes.has(n);
  const lifted = new Map<string, Edge[]>();
  const around = (n: string, dir: "out" | "in"): Edge[] => {
    const k = `${dir}${n}`;
    const known = lifted.get(k);
    if (known) return known;
    const { brain, id } = at(n);
    const own = (netOf(brain.ctx)[dir].get(id) ?? []).map((e) => ({ ...e, a: full(brain.name, e.a), b: full(brain.name, e.b) }));
    const all = [...own, ...((dir === "out" ? crossOut : crossIn).get(n) ?? [])];
    lifted.set(k, all);
    return all;
  };
  /** Whether a hop can be taken, and with which bindings it is entered. `null`: not from here. */
  const enter = (e: Edge, b: Bindings | null, search: Search): { b: Bindings | null; oneOf?: number } | null => {
    if ((e.search ?? 0) > search) return null;
    let oneOf: number | undefined;
    if (e.dispatch) {
      const given = e.dispatch.by === "?" ? undefined : b?.get(e.dispatch.by);
      const cls = keyClass(at(e.b).id) ?? "";
      if (given) {
        // The first class of each chain (itself or a base) that implements it, as `walk` does.
        if (!given.some((chain) => chain.find((c) => e.dispatch!.classes.includes(c)) === cls)) return null;
      } else if (e.dispatch.classes.length > 1) {
        if (!search) return null;
        oneOf = e.dispatch.classes.length;
      }
    }
    const next = new Map<string, string[][]>();
    for (const l of e.binding ?? []) {
      const v = l.to?.length ? l.to : l.of !== undefined ? b?.get(l.of) : undefined;
      if (v) next.set(l.by, v);
    }
    return { b: next.size ? next : null, ...(oneOf ? { oneOf } : {}) };
  };
  const through = (n: string) => asked(n) || (!HUBS.has(typeOf(n) ?? "") && !isTest(n));

  /** Everything reached from some pieces, each at its fewest hops. With `goal`, also how it is entered: the shortest way for each verb. */
  const descend = (starts: ReadonlySet<string>, search: Search, goal?: ReadonlySet<string>) => {
    const states = new Map<string, State>(), byPiece = new Map<string, State[]>();
    const open = (n: string, b: Bindings | null, depth: number) => {
      const k = `${n}${SEP}${signature(b)}`;
      const known = states.get(k);
      if (known) return { s: known, fresh: false };
      const s: State = { n, b, depth, by: [] };
      states.set(k, s);
      (byPiece.get(n) ?? byPiece.set(n, []).get(n)!).push(s);
      return { s, fresh: true };
    };
    let front = [...starts].sort(cmp).map((n) => open(n, null, 0).s);
    const arrivals = new Map<string, State[]>();
    while (front.length) {
      const next: State[] = [];
      for (const s of front) {
        if (s.depth && !through(s.n)) continue;
        for (const e of around(s.n, "out")) {
          const x = enter(e, s.b, search);
          if (!x) continue;
          const by = { from: s, e: x.oneOf ? { ...e, confidence: Math.min(e.confidence, CONFIDENCE.inferred) } : { ...e, dispatch: undefined as never } };
          if (goal?.has(e.b)) {
            // Reading a table and writing it are two answers; the other verbs are the same one.
            const how = e.verb === "reads_from" || e.verb === "writes_to" ? e.verb : "";
            const ends = arrivals.get(how) ?? arrivals.set(how, []).get(how)!;
            if (ends.length && ends[0]!.depth < s.depth + 1) continue;
            const end = ends.find((y) => y.n === e.b) ?? (ends.push({ n: e.b, b: null, depth: s.depth + 1, by: [] }), ends[ends.length - 1]!);
            end.by.push(by);
            continue;
          }
          const { s: t, fresh } = open(e.b, x.b, s.depth + 1);
          if (t.depth !== s.depth + 1) continue;
          t.by.push(by);
          if (fresh) next.push(t);
        }
      }
      front = next;
    }
    return { byPiece, arrivals };
  };

  /** Of all the shortest chains to some states, the one whose weakest hop is strongest, and how many others there are. */
  const best = (ends: State[]) => {
    const memo = new Map<State, { weakest: number; ways: number; key: string; e?: Edge; from?: State }>();
    const solve = (s: State): { weakest: number; ways: number; key: string; e?: Edge; from?: State } => {
      const known = memo.get(s);
      if (known) return known;
      let r: { weakest: number; ways: number; key: string; e?: Edge; from?: State } = { weakest: s.by.length ? -1 : 1, ways: s.by.length ? 0 : 1, key: s.n };
      const counted = new Set<State>();
      for (const { from: f, e } of s.by) {
        const x = solve(f), weakest = Math.min(x.weakest, e.confidence), key = `${x.key}\u0000${e.verb}\u0000${s.n}`;
        // Two lines that make the same call are one way of getting there.
        const ways = r.ways + (counted.has(f) ? 0 : x.ways);
        counted.add(f);
        r = weakest > r.weakest || (weakest === r.weakest && cmp(key, r.key) < 0) ? { weakest, ways, key, e, from: f } : { ...r, ways };
      }
      memo.set(s, r);
      return r;
    };
    const solved = ends.map((s) => ({ s, r: solve(s) })).sort((a, b) => b.r.weakest - a.r.weakest || cmp(a.r.key, b.r.key));
    const chain: Edge[] = [];
    for (let r = solved[0]!.r; r.e; r = solve(r.from!)) chain.unshift(r.e);
    return { chain, others: solved.reduce((n, x) => n + x.r.ways, 0) - 1 };
  };

  const hop = (e: Edge) => ({
    from: cite(e.a),
    verb: e.verb,
    to: cite(e.b),
    ev: e.ev,
    ...(at(e.a).brain.name ? { brain: at(e.a).brain.name } : {}),
    ...(typeOf(e.b) === null && at(e.b).id.includes("#") ? { layer: layerOf(parts(at(e.b).id).file, parts(at(e.b).id).symbol) } : {}),
    confidence: e.confidence,
    ...(e.origin ? { origin: e.origin } : {}),
    ...(e.via ? { via: `event or queue ${e.via}` } : {}),
    ...(e.onFailure ? { onFailure: true as const } : {}),
    ...(e.dispatch ? { oneOf: e.dispatch.classes.length } : {}),
    ...(e.unconfirmed ? { unconfirmed: true as const } : {}),
    ...(e.whole ? { wholePiece: true as const } : {}),
  });
  const brief = (n: string) => (typeOf(n) === null && at(n).id.includes("#") ? parts(at(n).id).symbol : cite(n));
  const said = (es: Edge[]) => (es.length ? brief(es[0]!.a) + es.map((e, i) => `${i ? ", which" : ""} ${READS[e.verb] ?? e.verb.replace(/_/g, " ")} ${brief(e.b)}`).join("") : "");
  const weakestOf = (es: Edge[]) => {
    const w = es.reduce((a, b) => (b.confidence < a.confidence ? b : a));
    return { confidence: w.confidence, hop: `${brief(w.a)} → ${brief(w.b)}` };
  };
  type Direction = "from_to" | "to_from" | "both_reach" | "reached_by";
  const directed = (direction: Direction, search: Search) => {
    const [a, b] = direction === "from_to" ? [from.nodes, to.nodes] : [to.nodes, from.nodes];
    const { arrivals } = descend(a, search, b);
    // A table only written when something fails, or by a doubtful call, is still written.
    if (!search && arrivals.size) for (const [how, ends] of descend(a, 1, b).arrivals) if (how && !arrivals.has(how)) arrivals.set(how, ends);
    return [...arrivals.values()].sort((x, y) => x[0]!.depth - y[0]!.depth).map((ends) => way(direction, ends));
  };
  const way = (direction: Direction, ends: State[]) => {
    const { chain, others } = best(ends);
    return { direction, reads: said(chain), length: chain.length, weakest: weakestOf(chain), hops: chain.map(hop), ...(others ? { otherPathsThisLong: others } : {}) };
  };

  /** What both pieces reach: a table, a queue, an external or an endpoint before a shared function. */
  const bothReach = (search: Search) => {
    const a = descend(from.nodes, search), b = descend(to.nodes, search);
    const common = [...a.byPiece.keys()].filter((n) => b.byPiece.has(n) && !HUBS.has(typeOf(n) ?? "") && !isTest(n));
    const data = common.filter((n) => DATA.has(typeOf(n) ?? ""));
    const depth = (n: string) => a.byPiece.get(n)![0]!.depth + b.byPiece.get(n)![0]!.depth;
    const sorted = (data.length ? data : common).sort((x, y) => depth(x) - depth(y) || cmp(x, y));
    if (!sorted.length) return null;
    const m = sorted[0]!;
    const arm = (r: typeof a) => best(r.byPiece.get(m)!.filter((s) => s.depth === r.byPiece.get(m)![0]!.depth)).chain;
    return meeting("both_reach", m, arm(a), arm(b), sorted.slice(1));
  };
  const meeting = (direction: Direction, m: string, x: Edge[], y: Edge[], others: string[]) => ({
    direction, meetsAt: cite(m), reads: `${said(x)}; ${said(y)}`, length: x.length + y.length, weakest: weakestOf([...x, ...y]), fromSide: x.map(hop), toSide: y.map(hop),
    ...(others.length ? { alsoMeetAt: { total: others.length, pieces: others.map(cite) } } : {}),
  });

  /** Who reaches a piece, upwards: above a generic executor, only the callers that pass it that class (dec. 259). */
  const ascend = (starts: ReadonlySet<string>, search: Search) => {
    type Up = { n: string; r: AscentConstraint | null; next: Up | null; e: Edge | null; depth: number };
    const seen = new Set<string>(), byPiece = new Map<string, Up[]>();
    let front: Up[] = [...starts].sort(cmp).map((n) => ({ n, r: null, next: null, e: null, depth: 0 }));
    for (const u of front) { seen.add(`${u.n}${SEP}`); byPiece.set(u.n, [u]); }
    while (front.length) {
      const next: Up[] = [];
      for (const u of front) {
        if (u.depth && !through(u.n)) continue;
        for (const e of around(u.n, "in")) {
          if ((e.search ?? 0) > search) continue;
          const s = ascendByCall(u.r, { dispatch: e.dispatch && e.dispatch.classes.length > 1 ? e.dispatch.by : undefined, binding: e.binding }, keyClass(at(u.n).id));
          const k = `${e.a}${SEP}${ascentSignature(s.r)}`;
          if (!s.follows || seen.has(k)) continue;
          seen.add(k);
          const up: Up = { n: e.a, r: s.r, next: u, e, depth: u.depth + 1 };
          (byPiece.get(e.a) ?? byPiece.set(e.a, []).get(e.a)!).push(up);
          next.push(up);
        }
      }
      front = next;
    }
    return byPiece;
  };
  /** What reaches both pieces. Each arm is walked down again: only then is it known what an executor was given. */
  const reachedBy = (search: Search) => {
    const a = ascend(from.nodes, search), b = ascend(to.nodes, search);
    const arm = (ups: ReturnType<typeof ascend>, n: string): Edge[] | null => {
      for (const u of ups.get(n)!) {
        const out: Edge[] = [];
        let given: Bindings | null = null, ok = true;
        for (let x = u; x.e; x = x.next!) {
          const step = enter(x.e, given, search);
          if (!step) { ok = false; break; }
          given = step.b;
          out.push(step.oneOf ? { ...x.e, confidence: Math.min(x.e.confidence, CONFIDENCE.inferred) } : { ...x.e, dispatch: undefined as never });
        }
        if (ok) return out;
      }
      return null;
    };
    const common = [...a.keys()].filter((n) => b.has(n) && !HUBS.has(typeOf(n) ?? "") && !isTest(n));
    const depth = (n: string) => a.get(n)![0]!.depth + b.get(n)![0]!.depth;
    const both = common.sort((x, y) => depth(x) - depth(y) || cmp(x, y)).flatMap((n) => {
      const x = arm(a, n), y = arm(b, n);
      return x?.length && y?.length ? [{ n, x, y }] : [];
    });
    // Whoever gets there only through a meeting point already found adds nothing.
    const entry = both.filter((m) => !both.some((o) => o !== m && m.x.some((e) => e.b === o.n) && m.y.some((e) => e.b === o.n)));
    return both.length ? meeting("reached_by", both[0]!.n, both[0]!.x, both[0]!.y, entry.filter((m) => m !== both[0]).map((m) => m.n)) : null;
  };

  const present = <T,>(xs: Array<T | null>): T[] => xs.filter((x): x is T => x !== null);
  const first = <T,>(...tries: Array<() => T[]>): T[] => {
    for (const t of tries) { const r = t(); if (r.length) return r; }
    return [];
  };
  const paths: object[] = first<object>(
    ...SEARCHES.flatMap((search) => [() => directed("from_to", search), () => directed("to_from", search)]),
    ...SEARCHES.map((search) => () => present([bothReach(search), reachedBy(search)])),
  );
  const straight = paths.some((x) => "hops" in x);
  const weak = JSON.stringify(paths);
  const label = (x: typeof from) => ({ asked: x.asked, matched: x.matched, ...(x.alsoIn.length ? { alsoIn: x.alsoIn } : {}) });

  // Without a path, what could not be read on the way: that is where it may be missing.
  const unread: Array<{ in: string; ev: string; call: string }> = [];
  if (!straight)
    for (const side of [from, to])
      for (const [n] of descend(side.nodes, 2).byPiece) {
        const { brain, id } = at(n);
        if (!id.includes("#")) continue;
        const { file, symbol } = parts(id);
        for (const u of index(brain.ctx).structure.get(file)?.unresolved ?? []) if (u.from === symbol && !unread.some((y) => y.ev === `${file}#L${u.line}` && y.call === u.call)) unread.push({ in: symbol, ev: `${file}#L${u.line}`, call: u.call });
      }
  // The state of the index of the brains that take part: without a path, any of them could be the reason.
  const used = brains.filter((b) => !straight || b.name === null || weak.includes(`"brain":"${b.name}"`) || weak.includes(`"to":"${b.name}/`));
  return {
    connected: straight,
    from: label(from),
    to: label(to),
    paths,
    ...(unread.length ? { unreadCalls: unread } : {}),
    notices: [
      ...(straight ? [] : [paths.length ? "neither piece reaches the other in the index: `paths` says where they meet" : "nothing in the index joins these two pieces"]),
      ...(unread.length ? ["`unreadCalls`: calls of these two pieces, or of what they reach, that could not be read: a path may go through one of them"] : []),
      ...(weak.includes('"onFailure"') ? ["`onFailure`: that call happens only if something fails"] : []),
      ...(weak.includes('"oneOf"') ? ["`oneOf`: the call goes to one of that many implementations and the index does not know which: open the line"] : []),
      ...(weak.includes('"unconfirmed"') ? ["`unconfirmed`: no declared connection says that call goes to that brain; it is the only one that serves it"] : []),
      ...(weak.includes('"wholePiece"') ? ["`wholePiece`: known of the whole piece, without the methods in between"] : []),
      ...used.flatMap((b) => indexNotices(index(b.ctx))),
    ],
    index: Object.assign({}, ...used.map((b) => versions(index(b.ctx)))) as Record<string, string>,
  };
}
