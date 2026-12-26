import { fieldsOfCall } from "./code.js";
import { cmp, cmpTuple } from "../canonical.js";
import { ENDPOINT_REF, VERBS, normalizePath, type Status, type GraphEdge, type GraphNode, type Verb } from "../schema.js";
import type { Context } from "./context.js";
import { adjust, nodeConf, endpointsOf, PROJECTIONS, project, tokens, type WithBudget, type Item, type Projection } from "./projection.js";
import { conceptsIn } from "./vocabulary.js";
import { searchWords, type WordSearch } from "./words.js";

export class QueryError extends Error {
  constructor(
    public readonly code: "unknown_node" | "invalid_parameter",
    message: string,
  ) {
    super(message);
    this.name = "ConsultaError";
  }
}

/**
 * Queries answer whole unless the asker requests a budget: what FlowBrain understands of the project
 * is not trimmed by default (dec. 260). The same for depth: no cap.
 */
export const DEFAULT_BUDGET: number | null = null;
export const MAX_DEPTH = Infinity;

interface Common {
  projection?: Projection;
  budget_tokens?: number | null;
}

function common(c: Common, byDefault: Projection): { projection: Projection; budget: number | null } {
  const projection = c.projection ?? byDefault;
  if (!PROJECTIONS.includes(projection)) throw new QueryError("invalid_parameter", `invalid projection: ${String(projection)}`);
  const budget = c.budget_tokens === undefined ? DEFAULT_BUDGET : c.budget_tokens;
  if (budget !== null && (!Number.isInteger(budget) || budget < 1)) {
    throw new QueryError("invalid_parameter", "budget_tokens must be a positive integer or null");
  }
  return { projection: projection, budget };
}

function nodeOrThrow(ctx: Context, id: string): GraphNode {
  const n = ctx.node.get(id);
  if (!n) throw new QueryError("unknown_node", `no such node: ${id}`);
  return n;
}

/** Edge as it appears in `via` and in the hops. */
export interface EdgeRef {
  confidence: number;
  from: string;
  endpoint: string | null;
  status: Status;
  evidence: string | null;
  to: string;
  verb: Verb;
}

const ref = (e: GraphEdge): EdgeRef => ({
  confidence: e.confidence,
  from: e.from,
  endpoint: e.endpoint,
  status: e.status,
  evidence: e.evidence,
  to: e.to,
  verb: e.verb,
});
const edgeKey = (e: GraphEdge) => [e.from, e.verb, e.to, e.endpoint ?? ""];

// ============================== find_node ==============================

export interface FindParams extends Common {
  text: string;
  types?: string[];
  limit?: number;
}

export const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();

export function levenshtein(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let minRow = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur.push(v);
      if (v < minRow) minRow = v;
    }
    if (minRow > max) return max + 1;
    prev = cur;
  }
  return prev[b.length]!;
}

/** `contains`: the text is inside the name or an alias. `text`: appears in the summary or in the page prose. */
const RANGE = { exact: 5, prefix: 4, contains: 3, column: 3, fuzzy: 2, text: 1 } as const;
type Match = keyof typeof RANGE;
/** Minimum length to search inside names and text: with less, almost everything matches. */
const MIN_CONTAINS_LENGTH = 3;

export interface FoundSymbol {
  symbol: string;
  type: string;
  /** Where it is defined: `repo:path#Ln`. */
  ev: string;
  match: "exact" | "prefix" | "contains" | "words";
  /** With `match: "words"`, which words of the question it matched. */
  words?: string[];
}

/** Answer of a search by words: what was looked up and what appears nowhere. */
export interface SearchedWords {
  searched: string[];
  /** Words used nowhere in the graph, with the closest ones used in names (they may be none). */
  unmatched?: WordSearch["unmatched"];
  hint?: string;
}

const HINT = "names are in the graph as the code writes them: search again with one of `similar`, or with the word the code would use (its language, a synonym)";

/** Line where a symbol is defined, from its index key (`repo:path#Name`). */
export function symbolAt(ctx: Context, name: string, k: string): Pick<FoundSymbol, "symbol" | "type" | "ev"> {
  const file = k.slice(0, k.lastIndexOf("#"));
  const s = ctx.code?.structure.get(file)?.symbols.find((x) => x.name === name);
  return { symbol: name, type: s?.type ?? "symbol", ev: s ? `${file}#L${s.line}` : file };
}

/** Code symbols (classes, methods, functions, types) whose name matches; a method also by its name without the class. */
function findSymbols(ctx: Context, q: string): FoundSymbol[] {
  const ix = ctx.code;
  if (!ix) return [];
  const out: FoundSymbol[] = [];
  for (const [name, keys] of ix.byName) {
    const n = normalize(name), short = n.slice(n.lastIndexOf(".") + 1);
    const c = n === q || short === q ? "exact" : n.startsWith(q) || short.startsWith(q) ? "prefix" : q.length >= MIN_CONTAINS_LENGTH && n.includes(q) ? "contains" : null;
    if (!c) continue;
    for (const k of keys) out.push({ ...symbolAt(ctx, name, k), match: c });
  }
  const range = (s: FoundSymbol) => (s.match === "words" ? 0 : RANGE[s.match]);
  return out.sort((a, b) => range(b) - range(a) || cmp(a.symbol, b.symbol) || cmp(a.ev, b.ev));
}

export function findNode(ctx: Context, p: FindParams) {
  const { projection: projection, budget } = common(p, "summary");
  const q = normalize(p.text ?? "");
  if (q === "") throw new QueryError("invalid_parameter", "empty texto");
  const limit = p.limit ?? 10;
  if (!Number.isInteger(limit) || limit < 1) throw new QueryError("invalid_parameter", "limit must be a positive integer");

  const hits: Array<{ n: GraphNode; c: Match }> = [];
  for (const n of ctx.graph.nodes) {
    if (p.types && p.types.length > 0 && !p.types.includes(n.type)) continue;
    const keys = [n.id, n.name, ...n.aliases].map(normalize);
    // Inside the name: for a file only its name counts, not the folders (otherwise each folder drags everything along).
    const names = (n.type === "file" ? [n.name.slice(n.name.lastIndexOf("/") + 1)] : [n.name, ...n.aliases]).map(normalize);
    let c: Match | null = null;
    if (keys.some((k) => k === q)) c = "exact";
    else if (keys.some((k) => k.startsWith(q))) c = "prefix";
    else if (q.length >= MIN_CONTAINS_LENGTH && names.some((k) => k.includes(q))) c = "contains";
    // A table is also found by the exact name of one of its columns.
    else if (n.type === "table" && ((n.attributes["columns"] as Array<{ name: string }> | undefined) ?? []).some((col) => normalize(col.name) === q)) c = "column";
    else if (keys.some((k) => levenshtein(q, k, 2) <= 2)) c = "fuzzy";
    else if (q.length >= MIN_CONTAINS_LENGTH && [n.summary ?? "", ctx.prose.get(n.id) ?? ""].some((t) => normalize(t).includes(q))) c = "text";
    if (c) hits.push({ n, c });
  }
  const withSymbols = !p.types || p.types.length === 0 || p.types.includes("symbol");
  const found = withSymbols ? findSymbols(ctx, q) : [];
  hits.sort((a, b) => RANGE[b.c] - RANGE[a.c] || nodeConf(b.n) - nodeConf(a.n) || cmp(a.n.id, b.n.id));
  const matches: Array<{ n: GraphNode; extra: Record<string, unknown> }> = hits.map(({ n, c }) => ({ n, extra: { match: c } }));
  // Nothing has that text in its name: it is looked up word by word, after what matched the whole text (dec. 389).
  let words: SearchedWords | null = null;
  if (!found.length && !hits.some((h) => RANGE[h.c] >= RANGE.contains)) {
    const already = new Set(hits.map((h) => h.n.id));
    const w = searchWords(ctx, p.text, (h) => (h.node ? !p.types?.length || p.types.includes(h.node.type) : withSymbols));
    for (const h of w.hits) {
      if (h.symbol) found.push({ ...symbolAt(ctx, h.symbol.name, h.symbol.key), match: "words", words: h.words });
      else if (!already.has(h.node!.id)) matches.push({ n: h.node!, extra: { match: "words", words: h.words } });
    }
    const empty = !matches.length && !found.length;
    if (w.hits.length || empty) words = { searched: w.words, ...(w.unmatched.length ? { unmatched: w.unmatched } : {}), ...(w.unmatched.length || empty ? { hint: HINT } : {}) };
  }
  const symbols = found.slice(0, limit);
  const total = matches.length;
  const nodes = matches.slice(0, limit).map(({ n, extra }) => project(ctx, n, projection, extra));
  // The project may call it otherwise in the code: the answer says how.
  const concepts = conceptsIn(ctx, p.text);
  const base = { query: { limit: limit, projection: projection, text: p.text, types: p.types ?? [] }, tool: "find_node" as const, ...(words ? { words } : {}), ...(concepts.length ? { concepts } : {}), nodes: nodes, total };
  if (!found.length) return adjust(base, budget);
  // Symbols enter the budget first: they are one line each; then the nodes are trimmed.
  const r = adjust({ ...base, symbols: symbols, totalSymbols: found.length }, budget);
  let omitted = 0;
  while (budget !== null && r.symbols.length && tokens({ ...r, omittedSymbols: omitted + 1 }) > budget) {
    r.symbols.pop();
    omitted++;
  }
  return omitted ? { ...r, omittedSymbols: omitted, truncated: true } : r;
}

// ============================== walk_graph ==============================

export interface WalkGraphParams extends Common {
  node: string;
  verbs?: string[];
  direction?: "out" | "in" | "both";
  depth?: number;
}

/** `depends_on` in queries includes the data verbs (SCHEMA §3). */
const SUPERVERB: Partial<Record<Verb, Verb[]>> = {
  depends_on: ["depends_on", "calls", "publishes_to", "consumes_from", "reads_from", "writes_to"],
};

function expandVerbs(verbs: string[] | undefined): Set<Verb> {
  if (!verbs || verbs.length === 0) return new Set(VERBS.filter((v) => v !== "contains" && v !== "exposes"));
  const out = new Set<Verb>();
  for (const v of verbs) {
    if (!(VERBS as readonly string[]).includes(v)) throw new QueryError("invalid_parameter", `unknown verb: ${v}`);
    for (const x of SUPERVERB[v as Verb] ?? [v as Verb]) out.add(x);
  }
  return out;
}

export function walkGraph(ctx: Context, p: WalkGraphParams) {
  const { projection: projection, budget } = common(p, "summary");
  const root = nodeOrThrow(ctx, p.node);
  const direction = p.direction ?? "out";
  if (!["out", "in", "both"].includes(direction)) throw new QueryError("invalid_parameter", `invalid direction: ${direction}`);
  const depth = p.depth ?? 1;
  if (!Number.isInteger(depth) || depth < 1) {
    throw new QueryError("invalid_parameter", "depth must be a positive integer");
  }
  const verbs = expandVerbs(p.verbs);

  const visited = new Set([root.id]);
  const nodes: Item[] = [project(ctx, root, projection, { depth: 0, via: null })];
  let boundary = [root.id];
  for (let level = 1; level <= depth && boundary.length > 0; level++) {
    const best = new Map<string, GraphEdge>();
    const consider = (neighbor: string, e: GraphEdge) => {
      if (visited.has(neighbor)) return;
      const prev = best.get(neighbor);
      if (!prev || e.confidence > prev.confidence || (e.confidence === prev.confidence && cmpTuple(edgeKey(e), edgeKey(prev)) < 0)) {
        best.set(neighbor, e);
      }
    };
    for (const id of boundary) {
      if (direction !== "in") for (const e of ctx.outgoing.get(id) ?? []) if (verbs.has(e.verb)) consider(e.to, e);
      if (direction !== "out") for (const e of ctx.incoming.get(id) ?? []) if (verbs.has(e.verb)) consider(e.from, e);
    }
    const sortedLevel = [...best.entries()].sort(([a, ea], [b, eb]) => eb.confidence - ea.confidence || cmp(a, b));
    boundary = [];
    for (const [id, e] of sortedLevel) {
      visited.add(id);
      boundary.push(id);
      nodes.push(project(ctx, ctx.node.get(id)!, projection, { depth: level, via: ref(e) }));
    }
  }
  return adjust(
    {
      query: { direction: direction, node: root.id, depth: depth, projection: projection, verbs: p.verbs ?? [] },
      tool: "walk_graph" as const,
      nodes: nodes,
    },
    budget,
  );
}

// ============================== contract_of ==============================

export interface ContractParams extends Common {
  node: string;
  endpoint?: string;
}

export function contractOf(ctx: Context, p: ContractParams) {
  const { projection: projection, budget } = common(p, "summary");
  let n = nodeOrThrow(ctx, p.node);
  let filter: string | null = null;
  if (n.type === "endpoint") {
    filter = n.id;
    n = nodeOrThrow(ctx, n.id.slice(0, n.id.indexOf(":")));
  }
  if (n.type !== "svc") throw new QueryError("invalid_parameter", `contract_of requires a svc or an endpoint; ${n.id} is ${n.type}`);
  const contract = ctx.contracts.get(n.id);
  if (!contract) throw new QueryError("unknown_node", `${n.id} has no contract`);
  if (p.endpoint !== undefined) {
    const m = ENDPOINT_REF.exec(p.endpoint);
    filter = m ? `${n.id}:${m[1]}:${normalizePath(m[2]!)}` : p.endpoint;
    if (ctx.node.get(filter)?.type !== "endpoint") throw new QueryError("unknown_node", `nonexistent endpoint: ${p.endpoint}`);
  }
  // The svc goes with the requested projection but always with its endpoints (it is the object of the query).
  const item = project(ctx, n, projection);
  item.endpoints = endpointsOf(ctx, n.id).filter((e) => filter === null || e.id === filter);
  const events = filter === null ? [...contract.events] : [];
  // Who calls it from this same brain, with what the code sends and what its hook gives.
  const callers = filter === null ? [] : (ctx.code?.joinedCalls ?? []).filter((c) => c.endpoint === filter).map((c) => ({ from: c.from, ev: c.evidence, ...fieldsOfCall(ctx.code!.callFields, c.evidence, c.endpoint) }));
  return adjust(
    {
      ...(callers.length ? { callers } : {}),
      query: { endpoint: p.endpoint ?? null, node: p.node, projection: projection },
      events: events,
      source: contract.source,
      tool: "contract_of" as const,
      nodes: [item],
    },
    budget,
  );
}

// ============================== trace ==============================

export interface TraceParams extends Common {
  from: string;
  to?: string;
}

export interface Hop extends EdgeRef {
  data: string | null;
  /** How many hops from the start this edge is (1 = leaves the start), the lowest: breadth-wise (dec. 281). */
  depth: number;
}

/** Matches a concrete path against a pattern with `{param}`. */
export function pathMatches(pattern: string, path: string): boolean {
  const a = pattern.split("/");
  const b = path.split("/");
  return a.length === b.length && a.every((s, i) => (s.startsWith("{") && s.endsWith("}")) || s === b[i]);
}

interface Start {
  /** Level-1 edges that do not leave an expanded node (incoming calls, evidence of a file). */
  seeds: GraphEdge[];
  /** Nodes that are expanded at the first BFS level. */
  expand: string[];
  /** Level at which they are expanded. */
  expansionLevel: number;
}

function resolveFrom(ctx: Context, from: string): Start {
  const withEndpoints = (eps: string[]): Start => {
    const seeds = eps.flatMap((ep) => (ctx.incoming.get(ep.slice(0, ep.indexOf(":"))) ?? []).filter((e) => e.verb === "calls" && e.endpoint === ep));
    const owners = [...new Set(eps.map((ep) => ep.slice(0, ep.indexOf(":"))))].sort(cmp);
    return { seeds: seeds, expand: owners, expansionLevel: seeds.length > 0 ? 2 : 1 };
  };

  const n = ctx.node.get(from);
  if (n?.type === "endpoint") return withEndpoints([n.id]);
  if (n && n.type !== "file") return { seeds: [], expand: [n.id], expansionLevel: 1 };

  // URL or "METHOD /path"
  let method: string | null = null;
  let path: string | null = null;
  const m = ENDPOINT_REF.exec(from);
  if (m) {
    method = m[1]!;
    path = m[2]!;
  } else if (from.startsWith("/") || /^https?:\/\//.test(from)) {
    path = from.replace(/^https?:\/\/[^/]+/, "").replace(/[?#].*$/, "") || "/";
  }
  if (path !== null) {
    const r = normalizePath(path);
    const eps = ctx.graph.nodes
      .filter((x) => x.type === "endpoint")
      .filter((x) => {
        const a = x.attributes as { method: string; path: string };
        return (method === null || a.method === method) && pathMatches(a.path, r);
      })
      .map((x) => x.id);
    if (eps.length === 0) throw new QueryError("unknown_node", `no endpoint matches: ${from}`);
    return withEndpoints(eps);
  }

  // File: id `repo:path` or relative path; the seeds are the edges whose evidence is in that file.
  const file = n?.type === "file" ? n.id : null;
  const seedEdges = ctx.graph.edges.filter((e) => {
    if (e.evidence === null || e.verb === "contains" || e.verb === "exposes") return false;
    const withoutLine = e.evidence.replace(/#.*$/, "");
    return file !== null ? withoutLine === file : withoutLine.endsWith(`:${from}`);
  });
  if (seedEdges.length > 0) return { seeds: seedEdges, expand: [], expansionLevel: 2 };

  // Last resort: alias or exact name.
  const q = normalize(from);
  const byName = ctx.graph.nodes.filter((x) => [x.name, ...x.aliases].some((k) => normalize(k) === q)).map((x) => x.id);
  if (byName.length === 1) return { seeds: [], expand: byName, expansionLevel: 1 };
  throw new QueryError("unknown_node", `could not resolve from: ${from}`);
}

/** Direction of the data flow of an edge: [origin, destination]. `consumes_from` flows from the queue to the svc. */
const flow = (e: GraphEdge): [string, string] => (e.verb === "consumes_from" ? [e.to, e.from] : [e.from, e.to]);

function dataOf(ctx: Context, e: GraphEdge): string | null {
  if (e.endpoint) {
    const a = ctx.node.get(e.endpoint)?.attributes as { request: string | null; response: string | null } | undefined;
    if (a) return `${a.request ?? "null"} → ${a.response ?? "null"}`;
  }
  return e.data;
}

export function trace(ctx: Context, p: TraceParams) {
  const { projection: projection, budget } = common(p, "summary");
  if (!p.from) throw new QueryError("invalid_parameter", "from is required");
  if (p.to !== undefined) nodeOrThrow(ctx, p.to);
  const start = resolveFrom(ctx, p.from);

  const levelOrder = (a: GraphEdge, b: GraphEdge) => b.confidence - a.confidence || cmp(flow(a)[1], flow(b)[1]) || cmpTuple(edgeKey(a), edgeKey(b));
  const used = new Set<string>();
  const expanded = new Set<string>();
  const hops: Hop[] = [];
  const add = (es: GraphEdge[], level: number): string[] => {
    const fresh: string[] = [];
    for (const e of [...es].sort(levelOrder)) {
      const k = edgeKey(e).join("\u0000");
      if (used.has(k)) continue;
      used.add(k);
      hops.push({ ...ref(e), data: dataOf(ctx, e), depth: level });
      const target = flow(e)[1];
      if (!expanded.has(target) && !fresh.includes(target)) fresh.push(target);
    }
    return fresh;
  };

  let boundary = [...start.expand];
  if (start.seeds.length > 0) {
    const fresh = add(start.seeds, 1);
    if (start.expand.length === 0) boundary = fresh;
  }
  for (let level = start.expansionLevel; level <= MAX_DEPTH && boundary.length > 0; level++) {
    for (const id of boundary) expanded.add(id);
    const candidates: GraphEdge[] = [];
    for (const id of boundary) {
      for (const e of ctx.outgoing.get(id) ?? []) if (e.verb === "calls" || e.verb === "publishes_to" || e.verb === "reads_from" || e.verb === "writes_to") candidates.push(e);
      if (ctx.node.get(id)?.type === "queue") for (const e of ctx.incoming.get(id) ?? []) if (e.verb === "consumes_from") candidates.push(e);
    }
    boundary = add(candidates, level).filter((x) => !expanded.has(x));
  }

  let result = hops;
  let reached: boolean | null = null;
  if (p.to !== undefined) {
    const goal = p.to;
    const arrive = hops.filter((s) => flow(s as unknown as GraphEdge)[1] === goal);
    reached = arrive.length > 0;
    if (!reached) result = [];
    else {
      const levelMin = Math.min(...arrive.map((s) => s.depth));
      const chosen = new Set<Hop>();
      let searched = new Set([goal]);
      for (let level = levelMin; level >= 1 && searched.size > 0; level--) {
        const next = new Set<string>();
        for (const s of hops) {
          if (s.depth !== level) continue;
          const [de, a] = flow(s as unknown as GraphEdge);
          if (searched.has(a)) {
            chosen.add(s);
            next.add(de);
          }
        }
        searched = next;
      }
      result = hops.filter((s) => chosen.has(s));
    }
  }

  const ids = [...new Set(result.flatMap((s) => [s.from, s.to]))].sort(cmp);
  const nodes = ids.map((id) => project(ctx, ctx.node.get(id)!, projection));
  return adjust(
    {
      reached: reached,
      query: { from: p.from, to: p.to ?? null, projection: projection },
      tool: "trace" as const,
      nodes: nodes,
      hops: result,
    },
    budget,
  );
}

export type Result =
  | ReturnType<typeof findNode>
  | ReturnType<typeof walkGraph>
  | ReturnType<typeof contractOf>
  | ReturnType<typeof trace>;
export type { WithBudget };
