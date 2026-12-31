import { resolve } from "node:path";
import { extname } from "node:path/posix";
import { cmp } from "../canonical.js";
import { commitOf } from "../git.js";
import { changesOfRepos, type RepoChanges } from "../changed-since.js";
import { newerNotices } from "../elsewhere.js";
import { toPosix } from "../paths.js";
import { INDEX_VERSION, indexVersion } from "../externals.js";
import {
  extractionEdges,
  NO_TABLE_NOTICE,
  withDepth,
  createWalker,
  IS_TEST,
  AGENT_LIMITS,
  lineSymbol,
  tablesWithoutPage,
  type FileStructure,
  type Card,
  type Step,
  type Walker,
  type ExtraTouches,
  answerText,
} from "../features.js";
import { graphDependencies, dependsOn as walkDependencies, impact as walkImpact, codeImpact, type Dependency, type CodeImpactEntry, usedBy, type UsedByEntry } from "../impact.js";
import { isWithin, ENDPOINT_REF, normalizePath, NO_CALLER, type EndpointWrapper, type Graph, type GraphNode } from "../schema.js";
import { compactWrapper } from "../traceability.js";
import { unspecified } from "../unspecified.js";
import { layerOf, countByLayer, registerProfileLayers, type Layer } from "../layers.js";
import { externalOf, type External, type SaidOfBase } from "../registry.js";
import { keyClass, ascentSignature, ascendByCall, type CallForAscent, type AscentConstraint } from "../ascend.js";
import { notesOf, type Context } from "./context.js";
import { QueryError, normalize, pathMatches } from "./tools.js";
import { screenForPath, screenRoots } from "../screens.js";
import { isEndpointMark, type NotProductMark } from "../not-product.js";
import { tokens } from "./projection.js";

/**
 * Queries over the code and the product, designed for an agent: short answers, with `repo:path#Ln` on every
 * fact, and explicit about what they do not know (`notices`) and about which version of the code they came from (`index`).
 * They rely on `_build/features.json`, `_build/files/*.json` (symbols, imports, invocations) and
 * `_build/extraction/*.json` (table accesses and calls with their line).
 */

export interface CodeIndex {
  /** The graph does not match the index or today's pages (a `compile` that failed or was not run): why (dec. 292). */
  oldGraph?: string;
  cards: Map<string, Card>;
  dependencies: Dependency[];
  structure: Map<string, FileStructure>;
  walker: Walker;
  /** repo → HEAD commit at indexing time. */
  commits: Record<string, string>;
  /** repo → uncommitted changes the clone had at indexing time (`dirty` in the manifest); only those that had any. */
  dirty: Record<string, number>;
  /** repo → content those files had when they were read (`dirtyFiles` in the manifest). */
  dirtyFiles?: Record<string, Record<string, string>>;
  /** repo → what changed in the clone since the index, read at query time (`updateHeads`); absent if git cannot compare. */
  changes?: Record<string, RepoChanges>;
  /** What the project has and the indexed folder does not (another branch is ahead), read at query time (`updateHeads`). */
  elsewhere?: string[];
  /** Repos indexed by an earlier FlowBrain (`version` lower than `INDEX_VERSION`): they do not see everything the current one sees. */
  previousIndex?: string[];
  /** Project extractors that failed, did not run or returned much less than before in the last indexing. */
  extractorNotices?: string[];
  /** repo → path of the clone relative to the brain (from `_build/files`). */
  roots: Record<string, string>;
  /** repo → current HEAD of the clone, read at query time (`updateHeads`); absent if it could not be read. */
  current: Record<string, string>;
  /** `repo:path#Symbol` → who calls it, with the line of the call. */
  /** `onFailure`: it calls it only on its error path (inside a `catch`, a `.catch(cb)`, an `if err != nil`). */
  callers: Map<string, Array<{ key: string; line: number; via?: string | undefined; onFailure?: true | undefined } & CallForAscent>>;
  /** `repo:path#Type` (type, interface, enum, class or constant) → symbols that name it, with the line. */
  use: Map<string, Array<{ key: string; line: number }>>;
  /** Repos whose index has no `references` (indexed before recording them, or a parser that does not follow them). */
  noReferences: Set<string>;
  /** Symbol name → `repo:path#Symbol` keys. */
  byName: Map<string, string[]>;
  /** `repo:path#Symbol` → endpoints it serves. */
  handler: Map<string, string[]>;
  /** Endpoint → its wrapper (middleware, guards, validation…), in order. */
  wrappers: Map<string, EndpointWrapper[]>;
  /** Code of a wrapper (`repo:path#Symbol`) → the pieces it registers and which endpoints they wrap. */
  wrappedVia: Map<string, Array<{ name: string; role: string; evidence: string; endpoints: string[] }>>;
  /** Endpoint → methods that call it over HTTP (from any repo), with their evidence. */
  endpointCall: Map<string, Array<{ key: string; evidence: string; origin?: string }>>;
  /** What the code calls outside, publishes or consumes, by method. `origin`, here and in the two around it: only if FlowBrain did not read it itself. */
  outside: Array<{ key: string; verb: string; to: string; evidence: string; origin?: string }>;
  /** Table → methods that read or write it, with their evidence. */
  touchTable: Map<string, Array<{ key: string; verb: string; evidence: string; origin?: string }>>;
  /** Table accesses of the index, and how many say which columns they read or write. */
  accesses: { total: number; withColumns: number };
  /** HTTP calls the index could not join to an endpoint (`pending` of the extraction). */
  pendingCalls: Array<{ from: string; reference: string; reason: string; evidence: string; candidates: string[]; call?: { method: string; path: string | null; base: string } }>;
  /** File (`repo:path`) → how much of what the index saw there ended up joined: used by `fidelity`. */
  byFile: Map<string, FileData>;
  /** HTTP calls joined to an endpoint of this brain, one per evidence. */
  joinedCalls: Array<{ from: string; endpoint: string; evidence: string }>;
  /** Evidence of a call → what it sends and expects, field by field (`fields` of the extraction). */
  callFields: Map<string, CallFields>;
  /** Repos whose extraction has no `fields` (indexed before recording them). */
  noFields: Set<string>;
}

/** One side of a call: the type the code names it with and its first-level fields, if it is an object. */
export interface CallSide {
  type: string;
  shape?: Record<string, string>;
}

/** What a call sends (`sends`), passes by query (`query`) and expects from the response (`expects`). */
export interface CallFields {
  sends?: CallSide;
  query?: CallSide;
  expects?: CallSide;
  /**
   * The client is typed with the server's router (tRPC, dec. 371): this type. Both sides share one contract and TypeScript
   * checks it, so there is nothing to compare field by field.
   */
  router?: string;
  /** The project's hook that makes the call and what it gives. */
  hook?: CallHook;
}

/**
 * What a hook that wraps a call gives to whoever uses it: `$result` if it hands over the library's whole result
 * (`$hook`, the function that gives it, still to be called), or the
 * fields of the object it builds. `$data` is the endpoint's output and `$send` the function that fires it.
 */
export interface CallHook {
  name: string;
  gives?: string | Record<string, string>;
}

/** What leaves a file according to the extraction: calls to other services and table accesses. */
export interface FileData {
  /** Calls joined to a service, external or endpoint. */
  calls: number;
  /** Table accesses with a page, and how many say which columns they touch. */
  accesses: number;
  withColumns: number;
  /** Table accesses that have no page in the brain, with their line. */
  noPage: Array<{ table: string; line: number }>;
  /** Accesses to a table with a page that do not say which columns they touch: the table's id and the line. */
  noColumns: Array<{ table: string; line: number }>;
  /** Calls to external systems (SDKs, libraries, third-party APIs), and those of an unclassified dependency. */
  effects: number;
  unclassified: Array<{ dependency: string; line: number }>;
  /** How many accesses and calls of the extraction come from each origin (`parser`, `profile`, `extractor`, `inferred`): the confidence (dec. 298). */
  origins: Record<string, number>;
}

const key = (file: string, symbol: string) => `${file}#${symbol}`;
export const parts = (k: string) => {
  const i = k.lastIndexOf("#");
  return { file: k.slice(0, i), symbol: k.slice(i + 1) };
};

const declaredBy = (a: { origin?: string }) => (a.origin && a.origin !== "parser" ? { origin: a.origin } : {});

/** Builds the index from the contents of the `_build` JSONs (those that cannot be read are ignored). */
export function createCodeIndex(graph: Graph, cards: Card[], files: string[], extractions: string[]): CodeIndex {
  const structure = new Map<string, FileStructure>();
  const commits: Record<string, string> = {};
  const dirty: Record<string, number> = {};
  const dirtyFiles: Record<string, Record<string, string>> = {};
  const previousIndex: string[] = [];
  const roots: Record<string, string> = {};
  const withoutReferences = new Set<string>();
  for (const c of files) {
    try {
      const j = JSON.parse(c) as { repo: string; commit?: string; root?: string; version?: number; layers?: { files: Record<string, Layer>; symbols: Record<string, Layer> }; files: Array<{ path: string } & Partial<FileStructure>> };
      registerProfileLayers(j.repo, j.layers);
      if (j.commit) commits[j.repo] = j.commit;
      // Defensive read: the field is optional and old indexes do not have it.
      const dirtyCount = (j as { dirty?: unknown }).dirty;
      if (typeof dirtyCount === "number" && dirtyCount > 0) dirty[j.repo] = dirtyCount;
      const content = (j as { dirtyFiles?: Record<string, string> }).dirtyFiles;
      if (content) dirtyFiles[j.repo] = content;
      if (indexVersion(j) < INDEX_VERSION) previousIndex.push(j.repo);
      // The clone path is written relative to the brain; one made on Windows may carry `\\`: read it with `/`, which every OS resolves.
      if (j.root) roots[j.repo] = toPosix(j.root);
      for (const a of j.files ?? []) structure.set(`${j.repo}:${a.path}`, { symbols: a.symbols ?? [], imports: a.imports ?? [], invokes: a.invokes ?? [], unresolved: a.unresolved, ...(a.library ? { library: a.library } : {}), ...(a.references ? { references: a.references } : {}), ...(a.cases ? { cases: a.cases } : {}), ...(a.readIssues ? { readIssues: a.readIssues } : {}), ...(a.reasons ? { reasons: a.reasons } : {}), ...(a.answers ? { answers: a.answers } : {}), ...(a.unfinished ? { unfinished: a.unfinished } : {}), ...(a.imported ? { imported: a.imported } : {}) });
      if (!(j.files ?? []).some((a) => a.references)) withoutReferences.add(j.repo);
    } catch {
      /* ignored */
    }
  }
  const edges = extractionEdges(extractions);
  const withoutPage = tablesWithoutPage(extractions);
  const walker = createWalker(graph, structure, edges, withoutPage, AGENT_LIMITS, () => pendingCalls.filter((p) => p.call));
  const callers: CodeIndex["callers"] = new Map();
  const byName = new Map<string, string[]>();
  const use = new Map<string, Array<{ key: string; line: number }>>();
  for (const [file, e] of [...structure.entries()].sort((a, b) => cmp(a[0], b[0]))) {
    const repo = file.slice(0, file.indexOf(":"));
    for (const s of e.symbols) byName.set(s.name, [...(byName.get(s.name) ?? []), key(file, s.name)]);
    for (const i of e.invokes) {
      const target = key(`${repo}:${i.file}`, i.symbol);
      callers.set(target, [...(callers.get(target) ?? []), { key: key(file, i.from), line: i.line, ...(i.via ? { via: i.via } : {}), ...(i.onFailure ? { onFailure: true as const } : {}), ...(i.dispatch ? { dispatch: i.dispatch.by } : {}), ...(i.binding?.length ? { binding: i.binding } : {}) }]);
    }
    for (const r of e.references ?? []) {
      const target = key(`${repo}:${r.file}`, r.symbol);
      use.set(target, [...(use.get(target) ?? []), { key: key(file, r.from), line: r.line }]);
    }
  }
  const handler = new Map<string, string[]>();
  for (const n of graph.nodes) {
    if (n.type !== "endpoint") continue;
    const h = walker.handler(n.id);
    if (h) handler.set(key(h.file, h.symbol), [...(handler.get(key(h.file, h.symbol)) ?? []), n.id]);
  }
  const wrappers = new Map<string, EndpointWrapper[]>();
  const wrapsBy = new Map<string, Array<{ name: string; role: string; evidence: string; endpoints: string[] }>>();
  for (const n of graph.nodes) {
    const ws = n.type === "endpoint" ? (n.attributes["wraps"] as EndpointWrapper[] | undefined) : undefined;
    if (!ws?.length) continue;
    wrappers.set(n.id, ws);
    for (const w of ws) {
      if (!w.symbol) continue;
      const l = wrapsBy.get(w.symbol) ?? wrapsBy.set(w.symbol, []).get(w.symbol)!;
      const x = l.find((y) => y.name === w.name && y.evidence === w.evidence) ?? (l.push({ name: w.name, role: w.role, evidence: w.evidence, endpoints: [] }), l[l.length - 1]!);
      if (!x.endpoints.includes(n.id)) x.endpoints.push(n.id);
    }
  }
  const callEndpoint: CodeIndex["endpointCall"] = new Map();
  const tableTouch: CodeIndex["touchTable"] = new Map();
  const outside: CodeIndex["outside"] = [];
  const alreadyCalls = new Set<string>(), alreadyTouches = new Set<string>();
  const accesses = { total: 0, withColumns: 0 };
  const byFile = new Map<string, FileData>();
  const fileOfEvidence = (evidence: string) => {
    const m = /^([^#]+)#L(\d+)/.exec(evidence);
    if (!m) return null;
    const d = byFile.get(m[1]!) ?? byFile.set(m[1]!, { calls: 0, accesses: 0, withColumns: 0, noPage: [], noColumns: [], effects: 0, unclassified: [], origins: {} }).get(m[1]!)!;
    return { d, line: Number(m[2]) };
  };
  for (const s of withoutPage) fileOfEvidence(s.evidence)?.d.noPage.push({ table: s.table, line: fileOfEvidence(s.evidence)!.line });
  for (const a of edges) {
    const da = fileOfEvidence(a.evidence)?.d;
    if (da && (a.verb === "reads_from" || a.verb === "writes_to" || a.verb === "calls")) da.origins[a.origin ?? "parser"] = (da.origins[a.origin ?? "parser"] ?? 0) + 1;
    if (a.verb === "reads_from" || a.verb === "writes_to") {
      accesses.total++;
      if (a.columns?.length) accesses.withColumns++;
      if (da) {
        da.accesses++;
        if (a.columns?.length) da.withColumns++;
        else da.noColumns.push({ table: a.to, line: fileOfEvidence(a.evidence)!.line });
      }
    } else if (a.verb === "calls" && da) da.calls++;
    if (a.call && da) {
      da.effects++;
      if (a.unclassified) da.unclassified.push({ dependency: a.to.replace(/^ext-/, ""), line: fileOfEvidence(a.evidence)!.line });
    }
    if (a.verb === "calls" && a.endpoint) {
      const m = /^([^#]+)#L(\d+)/.exec(a.evidence);
      const e = m ? structure.get(m[1]!) : undefined;
      const s = e ? lineSymbol(e, Number(m![2])) : null;
      const k = s ? key(m![1]!, s.name) : a.evidence;
      const list = callEndpoint.get(a.endpoint) ?? [];
      // Dedup with a Set (H9, dec. 303): before, a linear search per edge, quadratic on a heavily called endpoint.
      if (!alreadyCalls.has(`${a.endpoint}\u0000${k}`)) {
        alreadyCalls.add(`${a.endpoint}\u0000${k}`);
        list.push({ key: k, evidence: a.evidence, ...declaredBy(a) });
      }
      callEndpoint.set(a.endpoint, list);
    }
    const isAccess = a.verb === "reads_from" || a.verb === "writes_to";
    if (!isAccess && (a.endpoint || (a.verb !== "calls" && a.verb !== "publishes_to" && a.verb !== "consumes_from"))) continue;
    const m = /^([^#]+)#L(\d+)/.exec(a.evidence);
    const e = m ? structure.get(m[1]!) : undefined;
    const s = e ? lineSymbol(e, Number(m![2])) : null;
    const k = s ? key(m![1]!, s.name) : a.evidence;
    if (!isAccess) {
      outside.push({ key: k, verb: a.verb, to: a.to, evidence: a.evidence, ...declaredBy(a) });
      continue;
    }
    const touchList = tableTouch.get(a.to) ?? [];
    if (!alreadyTouches.has(`${a.to}\u0000${k}\u0000${a.verb}`)) {
      alreadyTouches.add(`${a.to}\u0000${k}\u0000${a.verb}`);
      touchList.push({ key: k, verb: a.verb, evidence: a.evidence, ...declaredBy(a) });
    }
    tableTouch.set(a.to, touchList);
  }
  const pendingCalls: CodeIndex["pendingCalls"] = [];
  const callFields = new Map<string, CallFields>();
  const withoutFields = new Set<string>();
  for (const c of extractions) {
    try {
      const j = JSON.parse(c) as { repo?: string; fields?: Record<string, CallFields>; pending?: Array<{ verb: string; from: string; reference: string; reason: string; evidence: string; candidates?: Array<{ endpoint?: string } | string>; call?: { method: string; path: string | null; base: string } }> };
      for (const p of j.pending ?? []) if (p.verb === "calls") pendingCalls.push({ from: p.from, reference: p.reference, reason: p.reason, evidence: p.evidence, candidates: (p.candidates ?? []).map((k) => (typeof k === "string" ? k : k.endpoint ?? "")).filter(Boolean).sort(cmp), ...(p.call ? { call: p.call } : {}) });
      if (j.fields) for (const [ev, k] of Object.entries(j.fields)) callFields.set(ev, k);
      else if (j.repo) withoutFields.add(j.repo);
    } catch {
      /* ignored */
    }
  }
  const joined = new Map<string, { from: string; endpoint: string; evidence: string }>();
  // A call joined to an endpoint the graph no longer has: the caller was indexed against an old contract. It is not
  // joined to anything: it stays pending, with the reason, so that `drift` shows it as unserved.
  const graphEndpoints = new Set(graph.nodes.filter((n) => n.type === "endpoint").map((n) => n.id));
  const alreadyPending = new Set(pendingCalls.map((l) => l.evidence));
  for (const a of edges) {
    if (a.verb !== "calls" || !a.endpoint || joined.has(a.evidence)) continue;
    if (graphEndpoints.has(a.endpoint)) {
      joined.set(a.evidence, { from: a.from, endpoint: a.endpoint, evidence: a.evidence });
      continue;
    }
    if (alreadyPending.has(a.evidence)) continue;
    alreadyPending.add(a.evidence);
    const [svc, method, ...path] = a.endpoint.split(":");
    pendingCalls.push({
      from: a.from,
      reference: `${method ?? ""} ${path.join(":")}`.trim(),
      reason: `endpoint no longer in the contract of ${svc}: ${a.endpoint}; the caller was indexed against an older contract (run flowbrain sync --force)`,
      evidence: a.evidence,
      candidates: [],
      call: { method: method ?? "", path: path.length ? path.join(":") : null, base: "" },
    });
  }
  const joinedCalls = [...joined.values()].sort((a, b) => cmp(a.evidence, b.evidence));
  pendingCalls.sort((a, b) => cmp(a.evidence, b.evidence) || cmp(a.reference, b.reference));
  return { ...(previousIndex.length ? { previousIndex: previousIndex.sort(cmp) } : {}), cards: new Map(cards.map((f) => [f.id, f])), dependencies: graphDependencies(graph, cards), structure: structure, walker: walker, commits, dirty: dirty, dirtyFiles, roots: roots, current: {}, callers: callers, use: use, noReferences: withoutReferences, byName: byName, handler: handler, wrappers: wrappers, wrappedVia: wrapsBy, accesses: accesses, endpointCall: callEndpoint, outside, touchTable: tableTouch, pendingCalls: pendingCalls, byFile: byFile, joinedCalls: joinedCalls, callFields: callFields, noFields: withoutFields };
}

/**
 * Reads the current HEAD of each indexed clone and what changed in it since the index, committed or not. Two git commands per
 * repo, all at once: about 40 ms with 2,400 files.
 */
export async function updateHeads(ix: CodeIndex, rootBrain: string): Promise<void> {
  const current: Record<string, string> = {};
  for (const [repo, r] of Object.entries(ix.roots)) {
    const c = await commitOf(resolve(rootBrain, r));
    if (c) current[repo] = c;
  }
  ix.current = current;
  ix.changes = await changesOfRepos(rootBrain, Object.entries(ix.roots).flatMap(([repo, root]) => (ix.commits[repo] ? [{ repo, root, commit: ix.commits[repo]!, uncommitted: ix.dirtyFiles?.[repo] }] : [])));
  // Only where git knows the indexed commit: the rest is not a clone of what was indexed.
  const kinds = new Map(Object.keys(ix.changes).map((r) => [r, new Set<string>()]));
  for (const k of ix.structure.keys()) kinds.get(k.slice(0, k.indexOf(":")))?.add(extname(k));
  ix.elsewhere = await newerNotices([...kinds].map(([repo, ks]) => ({ repo, root: resolve(rootBrain, ix.roots[repo]!), kinds: ks })));
}

/** What a query has to say about its index: whether it is old, and what the project has that it does not. */
export const indexNotices = (ix: CodeIndex): string[] => outdatedNotices(ix).concat(ix.elsewhere ?? []);

/** Stale index notices: the clone advanced (or changed branch) since it was indexed. Not if the code is the same (a merge that brings nothing). */
export function outdatedNotices(ix: CodeIndex): string[] {
  return (ix.oldGraph ? [ix.oldGraph] : []).concat(Object.keys(ix.commits)
    .sort(cmp)
    .filter((r) => ix.current[r] && ix.current[r] !== ix.commits[r] && ix.changes?.[r]?.size !== 0)
    .map((r) => `outdated index: ${r} was indexed at ${short(ix.commits[r]!)} and the clone is at ${short(ix.current[r]!)}; lines may not match (run \`flowbrain index\` and \`flowbrain compile\`)`)
    .concat(Object.keys(ix.dirty ?? {}).sort(cmp).map((r) => `index of ${r} includes ${ix.dirty[r]} uncommitted changes on top of ${ix.commits[r] ? short(ix.commits[r]!) : "an unknown commit"}`))
    .concat((ix.previousIndex ?? []).map((r) => `index made by an older FlowBrain: ${r} does not show external effects (SDKs, libraries, third-party APIs), the error path (calls made only when something fails show as flow steps) nor the wrapping of endpoints (middleware, guards, validation) and may miss what newer parsers read; run \`flowbrain sync\` (or \`flowbrain brains apply\`) before analyzing`))
    .concat(ix.extractorNotices ?? []));
}

// ------------------------------------------------------------------ utilities

export function index(ctx: Context): CodeIndex {
  if (!ctx.code) throw new QueryError("invalid_parameter", "there is no code index: run `flowbrain index <repo>` and `flowbrain compile`");
  return ctx.code;
}
const short = (c: string) => c.slice(0, 12);
export const versions = (ix: CodeIndex) => Object.fromEntries(Object.entries(ix.commits).map(([r, c]) => [r, short(c)]));
const name = (ctx: Context, id: string) => ctx.node.get(id)?.name ?? id;
/** `repo:path#Class.method` + line → as an evidence cites it: `Class.method @ repo:path#Ln`. */
export const cites = (ix: CodeIndex, k: string, line?: number) => {
  const { file: file, symbol: symbol } = parts(k);
  const l = line ?? ix.structure.get(file)?.symbols.find((s) => s.name === symbol)?.line;
  return `${symbol} @ ${file}${l ? `#L${l}` : ""}`;
};
const owners = (ix: CodeIndex, file: string) => [...ix.cards.values()].filter((f) => f.code.some((c) => isWithin(file, c))).map((f) => f.id);

/** Trims lists from the end, in the given order, until they fit in the budget. Reports how many items it removed. */
export function adjustList<T extends Record<string, unknown>>(r: T, fields: (keyof T & string) | Array<keyof T & string>, budget: number | null | undefined): T & { truncated?: true; omitted?: number } {
  // Without a budget, the answer goes whole: the agent sees everything understood about the project (dec. 260).
  const b = budget === undefined ? null : budget;
  if (b === null || tokens(r) <= b) return r;
  const copy: Record<string, unknown> = { ...r };
  let omitted = 0;
  const measures = () => tokens({ ...copy, truncated: true, omitted: omitted });
  for (const c of Array.isArray(fields) ? fields : [fields]) {
    if (!Array.isArray(copy[c])) continue;
    const list = [...(copy[c] as unknown[])];
    copy[c] = list;
    while (list.length > 0 && measures() > b) {
      list.pop();
      omitted++;
    }
    if (measures() <= b) break;
  }
  return (omitted ? { ...copy, truncated: true, omitted: omitted } : copy) as T & { truncated?: true; omitted?: number };
}

export function resolveEndpoints(ctx: Context, ref: string): string[] {
  if (ctx.node.get(ref)?.type === "endpoint") return [ref];
  const m = ENDPOINT_REF.exec(ref);
  const method = m ? m[1]! : null;
  const path = m ? m[2]! : ref.startsWith("/") ? ref : null;
  if (path === null) return [];
  const r = normalizePath(path);
  return ctx.graph.nodes
    .filter((n) => n.type === "endpoint")
    .filter((n) => {
      const a = n.attributes as { method: string; path: string };
      return (method === null || a.method === method) && pathMatches(a.path, r);
    })
    .map((n) => n.id)
    .sort(cmp);
}

/** Symbol by `repo:path#Symbol`, `path#Symbol` or name (`Class.method`, `function`, `Class` → all its methods). */
export function resolveSymbol(ix: CodeIndex, ref: string): string[] {
  const withFile = /^(.+)#([^#]+)$/.exec(ref);
  let keys: string[];
  if (withFile) {
    const [, a, s] = withFile;
    keys = (ix.byName.get(s!) ?? []).filter((k) => {
      const p = parts(k).file;
      return p === a || p.endsWith(`:${a}`);
    });
  } else keys = ix.byName.get(ref) ?? [];
  // A class includes its methods (and the class itself, through `new Class()`).
  const out = new Set<string>();
  for (const k of keys) {
    out.add(k);
    const { file: file, symbol: symbol } = parts(k);
    for (const s of ix.structure.get(file)?.symbols ?? []) if (s.name.startsWith(`${symbol}.`)) out.add(key(file, s.name));
  }
  return [...out].sort(cmp);
}

/**
 * What the code of a wrapper wraps (by its symbol or, without a symbol, by its name): each piece with its role,
 * where it is registered and which endpoints. The endpoints, at most 30 per piece (`total` says how many there are).
 */
function wrapperEntries(ix: CodeIndex, keys: string[], name?: string) {
  const out: Array<{ wrapper: string; role: string; ev: string; total: number; endpoints: string[] }> = [];
  const addWrapper = (w: { name: string; role: string; evidence: string; endpoints: string[] }) => {
    if (out.some((x) => x.wrapper === w.name && x.ev === w.evidence)) return;
    const eps = [...w.endpoints].sort(cmp);
    out.push({ wrapper: w.name, role: w.role, ev: w.evidence, total: eps.length, endpoints: eps });
  };
  for (const k of keys) for (const w of ix.wrappedVia.get(k) ?? []) addWrapper(w);
  if (name && !out.length) {
    const q = normalize(name);
    const byName = new Map<string, { name: string; role: string; evidence: string; endpoints: string[] }>();
    for (const [ep, ws] of ix.wrappers)
      for (const w of ws) {
        if (normalize(w.name) !== q) continue;
        const x = byName.get(w.evidence) ?? byName.set(w.evidence, { name: w.name, role: w.role, evidence: w.evidence, endpoints: [] }).get(w.evidence)!;
        x.endpoints.push(ep);
      }
    for (const w of byName.values()) addWrapper(w);
  }
  return out.sort((a, b) => cmp(a.ev, b.ev));
}

/** All the endpoints the pieces of `wrapsTarget` wrap (without the cap of 30). */
function endpointsWrapped(ix: CodeIndex, ea: ReturnType<typeof wrapperEntries>): string[] {
  const evs = new Set(ea.map((w) => `${w.wrapper}\u0000${w.ev}`));
  return [...ix.wrappers].filter(([, ws]) => ws.some((w) => evs.has(`${w.name}\u0000${w.evidence}`))).map(([ep]) => ep).sort(cmp);
}

export function suggestions(ix: CodeIndex, ref: string): string[] {
  const q = normalize(ref.replace(/^.*#/, ""));
  return [...ix.byName.keys()].filter((n) => normalize(n).includes(q)).sort(cmp).slice(0, 8);
}

const BEFORE_REPEATS = "already walked: touches summarizes what it touched (itself and what it calls)";
const touch = (t: { verb: string; to: string; endpoint: string | null; noPage?: true; unjoined?: true }) => `${t.verb} ${t.endpoint ?? t.to}${t.noPage ? " (table without a page in the brain)" : t.unjoined ? " (leaves over HTTP: no indexed endpoint serves it)" : ""}`;
/** What a comment explains about some code, with where it is written and the document of the decision it cites. */
export interface Why {
  of?: string;
  why: string;
  ev: string;
  doc?: string;
}
type Reason = NonNullable<FileStructure["reasons"]>[number];
const docOf = (file: string, r: Reason) => (r.doc ? `${file.slice(0, file.indexOf(":"))}:${r.doc}` : null);
/** The reasons written in a file, about the whole of it or about the code `about` picks. */
function whyIn(ix: CodeIndex, file: string, about: (of: string | undefined) => boolean = () => true): Why[] {
  return (ix.structure.get(file)?.reasons ?? []).filter((r) => about(r.of)).map((r) => ({ ...(r.of ? { of: r.of } : {}), why: r.text, ev: `${file}#L${r.line}`, ...(r.doc ? { doc: docOf(file, r)! } : {}) }));
}
/** The reasons about some symbols: their own, those of their class and those of their file. */
function whyOf(ix: CodeIndex, keys: string[]): { why?: Why[] } {
  const byFile = new Map<string, Set<string>>();
  for (const k of keys) {
    const { file, symbol } = parts(k);
    const names = byFile.get(file) ?? byFile.set(file, new Set()).get(file)!;
    names.add(symbol).add(symbol.replace(/\.[^.]*$/, ""));
  }
  const why = [...byFile].flatMap(([file, names]) => whyIn(ix, file, (of) => of === undefined || names.has(of)));
  return why.length ? { why } : {};
}
/** The steps of a walk, each with the reasons of its method and, the first time a class appears, those of the class. */
const stepper = (ix: CodeIndex) => {
  const seen = new Set<string>();
  return (p: Step) => {
    const file = p.evidence.replace(/#L\d+$/, ""), cls = p.symbol.includes(".") ? p.symbol.replace(/\.[^.]*$/, "") : null;
    const why = [p.symbol, cls].flatMap((name) => {
      if (name === null || seen.has(key(file, name))) return [];
      seen.add(key(file, name));
      return (ix.structure.get(file)?.reasons ?? []).filter((r) => r.of === name).map((r) => `L${r.line}${name === cls ? ` (${cls})` : ""}: ${r.text}${r.doc ? ` → ${docOf(file, r)}` : ""}`);
    });
    return { ...step(ix, p), ...(why.length ? { why } : {}) };
  };
};
const step = (ix: CodeIndex, p: Step) => ({
  // `n`: the indentation of the tree (who expanded first); `depth`: the minimum distance from the start (dec. 281).
  n: p.level,
  symbol: p.symbol,
  ev: p.evidence,
  layer: p.layer,
  depth: p.depth ?? p.level,
  ...(p.touches.length ? { touches: p.touches.map(touch) } : {}),
  ...(p.answers ? { answers: p.answers.map((a) => `${answerText(a)} (L${a.line}) and answers whoever called`) } : {}),
  ...(p.unfinished ? { unfinished: `not implemented: all it does is fail saying so (L${p.unfinished})` } : {}),
  ...(p.notice ? { notice: p.notice } : {}),
  ...(p.via ? { via: p.via.startsWith("HTTP ") ? `over HTTP: ${p.via.slice(5)}` : `deferred, through event or queue ${p.via}` } : {}),
  ...(p.repeats ? { repeats: p.repeats === "cycle" ? "recursive call: not expanded" : BEFORE_REPEATS } : {}),
  ...(p.role ? { role: p.role } : {}),
  // The step runs only if something fails (it was reached through the error path of one above): it is walked anyway (dec. 265).
  ...(p.onlyOnFailure ? { onlyOnFailure: true } : {}),
  // The call that leads to this step was joined by a rule of the project's profile (origin `profile`, confidence 0.8).
  ...(p.profile ? { origin: `profile:${p.profile}` } : {}),
  // What this method does only if something fails: it is walked below, in steps with `onlyOnFailure`.
  ...(p.onFailure?.length ? { onFailure: p.onFailure.map((f) => ({ calls: f.symbol, ev: f.evidence, ...(f.role ? { role: f.role } : {}) })) } : {}),
});

/** Unresolved calls inside the steps of a walk: there the walk may continue and we do not know it. */
function withoutResolveInSteps(ix: CodeIndex, steps: Array<{ symbol: string; ev: string }>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const p of steps) {
    const file = p.ev.replace(/#L\d+$/, "");
    const k = `${file}#${p.symbol}`;
    if (seen.has(k)) continue;
    seen.add(k);
    for (const s of ix.structure.get(file)?.unresolved ?? []) if (s.from === p.symbol) out.push(`unresolved call in ${p.symbol}: ${s.call} (${file}#L${s.line})${s.reason ? `: ${s.reason}` : "; the flow may continue there"}`);
  }
  return out;
}

/** Unresolved calls in all the indexed code whose method is named like the one searched: possible callers that are not seen. */
function withoutResolveWithName(ix: CodeIndex, keys: string[]): string[] {
  const names = new Set(keys.map((k) => parts(k).symbol.split(".").pop()!));
  const out: string[] = [];
  for (const [file, e] of ix.structure) {
    if (IS_TEST.test(file)) continue;
    for (const s of e.unresolved ?? []) {
      const m = s.call.split(".").pop()!;
      if (names.has(m)) out.push(`possible unresolved caller: ${s.from} @ ${file}#L${s.line} calls ${s.call} (unresolved type)`);
    }
  }
  out.sort(cmp);
  return out;
}

// ------------------------------------------------------------------ feature

export interface FeatureParams {
  id: string;
  budget_tokens?: number | null;
}

function resolveFeat(ctx: Context, ix: CodeIndex, ref: string): Card {
  const direct = ix.cards.get(ref) ?? ix.cards.get(`feat-${ref}`);
  if (direct) return direct;
  const q = normalize(ref);
  const feats = [...ix.cards.keys()].filter((id) => {
    const n = ctx.node.get(id);
    return n && [n.name, ...n.aliases, id].some((k) => normalize(k) === q);
  });
  if (feats.length === 1) return ix.cards.get(feats[0]!)!;
  const similar = [...ix.cards.keys()].filter((id) => normalize(`${id} ${name(ctx, id)}`).includes(q)).sort(cmp);
  throw new QueryError("unknown_node", `no such feature: ${ref}${similar.length ? ` (${similar.slice(0, 6).join(", ")}?)` : ""}`);
}

export function feature(ctx: Context, p: FeatureParams) {
  const ix = index(ctx);
  const f = resolveFeat(ctx, ix, p.id);
  const n = ctx.node.get(f.id);
  const data = f.data.map((d) => ({ table: d.table, reads: d.reads, writes: d.writes, ev: d.evidence }));
  const via = f.usesFeatures.flatMap((u) =>
    (ix.cards.get(u)?.data ?? []).filter((d) => !f.data.some((x) => x.table === d.table)).map((d) => ({ table: d.table, via: u })),
  );
  const res = {
    id: f.id,
    name: n?.name ?? f.id,
    summary: n?.summary ?? null,
    ...(notesOf(ctx, f.id).length ? { notes: notesOf(ctx, f.id) } : {}),
    code: f.code,
    implement: f.implement,
    uses: f.usesFeatures,
    usedBy: f.usedBy,
    // How much it is tested: test files and cases, with the first names of each. An old build does not bring them.
    tests: {
      files: (f.tests ?? []).length,
      cases: (f.tests ?? []).reduce((n, t) => n + t.cases.length, 0),
      list: [...(f.tests ?? [])].sort((a, b) => b.cases.length - a.cases.length || cmp(a.file, b.file)).map((t) => ({ file: t.file, cases: t.cases.length, by: t.by, examples: t.cases.slice(0, 5).map((c) => `${c.name} (L${c.line})`) })),
    },
    // Why its code is like that, in the words of its comments (dec. 396).
    ...((why) => (why.length ? { why } : {}))([...ix.structure.keys()].filter((file) => f.code.some((c) => isWithin(file, c))).sort(cmp).flatMap((file) => whyIn(ix, file))),
    // Requirements declared in its page: `specs(feature)` gives the detail.
    specs: specsSummary(f),
    exposes: f.exposes.map((ep) => {
      const h = ix.walker.handler(ep);
      return { endpoint: ep, handler: h ? cites(ix, key(h.file, h.symbol)) : null };
    }),
    consume: f.uses.map((u) => ({
      to: u.endpoint ?? u.to,
      ...(u.endpoint ? { of: [...ix.cards.values()].filter((g) => g.id !== f.id && g.exposes.includes(u.endpoint!)).map((g) => g.id) } : {}),
      ev: u.evidence,
      times: u.times,
    })),
    // Front screens it draws (component in its code) and which endpoints they call: `screen(path)` gives the walk.
    screens: f.screens.map((x) => ({ screen: x.id, path: x.path, component: x.component, callsBackend: x.endpoints })),
    data: data,
    dataVia: via,
    sharedDomain: f.domain.filter((d) => d.of || d.usedBy.length).map((d) => ({ file: d.file, elements: d.elements, of: d.of, usedBy: d.usedBy })),
    notices: [
      ...(f.walks.some((r) => r.steps.some((x) => x.notice)) ? [`there are repository steps without a detected table: see walk(endpoint)`] : []),
      ...(f.exposes.length === 0 && f.uses.length === 0 ? ["no endpoints exposed or consumed within code"] : []),
      ...indexNotices(ix),
    ],
    index: versions(ix),
  };
  return adjustList(res, ["why", "sharedDomain", "dataVia", "consume", "screens", "exposes", "data"], p.budget_tokens);
}

// ------------------------------------------------------------------ specs

export interface SpecsParams {
  /** id, suffix or name of a feature. Without it: the summary of all of them. */
  feature?: string;
  status?: string;
  type?: string;
  /** Only those that have no test case that verifies them. */
  untested?: boolean;
  /** Only the use cases a person marked as wrong (`problem`), in themselves or in one of their specifications. */
  with_problem?: boolean;
  /** Only the rules with a finding: the code does not meet them or they cannot be tested without touching it. */
  with_finding?: boolean;
  budget_tokens?: number | null;
}

/**
 * Status of a use case according to its specs: `met` if all have a file that meets them and some
 * test case that verifies them (or a person decided to test it by hand: `manual`); `untested` if any has no test; `no_code` if any declares no file;
 * `no_rules` if the case has no spec at all.
 */
export type CaseStatus = "met" | "untested" | "no_code" | "no_rules";
/** Without a test that verifies it and without anyone having decided to test it by hand. */
const withoutVerify = (e: { tests: unknown[]; manual?: string }) => !e.tests.length && !e.manual;
export function caseStatus(caseSpecs: Array<{ files: string[]; tests: unknown[]; manual?: string }>): CaseStatus {
  if (!caseSpecs.length) return "no_rules";
  if (caseSpecs.some((e) => !e.files.length)) return "no_code";
  if (caseSpecs.some(withoutVerify)) return "untested";
  return "met";
}

/** Use cases of a card with their status, and the specs that are in no case. */
function cardCases(f: Card) {
  const cardSpecs = f.specs ?? [];
  const byId = new Map(cardSpecs.map((e) => [e.id, e]));
  const used = new Set<string>();
  const cases = (f.cases ?? []).map((c) => {
    const theirs = c.specs.map((id) => byId.get(id)).filter((e): e is NonNullable<typeof e> => !!e);
    theirs.forEach((e) => used.add(e.id));
    return { ...c, status: caseStatus(theirs), theirs: theirs };
  });
  return { cases: cases, noCase: cardSpecs.filter((e) => !used.has(e.id)) };
}

/** What each feature does and no rule names: its loose tests, and the endpoints and screens no rule reaches. */
const unspecifiedOf = (ctx: Context, ix: CodeIndex) =>
  unspecified([...ix.cards.values()], (id) => {
    const ev = ctx.node.get(id)?.attributes["evidence"];
    return typeof ev === "string" ? ev : null;
  });

/**
 * Rules an agent could not close with a test, separated as the screen sees them: `toDecide` (the code does not
 * meet it and a person has not yet said whether the rule or the code is wrong), `ruleToFix` (the rule is wrong: the
 * agent fixes it) and `forDevelopment` (the code is wrong, or it cannot be tested without touching it).
 */
export function findingsOf(specList: Array<{ id: string; finding?: { result: string; decision?: string | undefined } | undefined }>) {
  const withFinding = specList.filter((e) => e.finding);
  if (!withFinding.length) return {};
  return {
    rulesWithFinding: withFinding.length,
    toDecide: withFinding.filter((e) => e.finding!.result === "code_does_not_comply" && !e.finding!.decision).length,
    ruleToFix: withFinding.filter((e) => e.finding!.decision === "rule_wrong").length,
    forDevelopment: withFinding.filter((e) => e.finding!.decision === "code_wrong" || e.finding!.result === "not_testable").length,
  };
}

function specsSummary(f: Card) {
  const cardSpecs = f.specs ?? [];
  const { cases: cases, noCase: withoutCase } = cardCases(f);
  return {
    useCases: cases.length,
    metCases: cases.filter((c) => c.status === "met").length,
    ...(cases.some((c) => c.problem) ? { casesWithProblem: cases.filter((c) => c.problem).length } : {}),
    ...(cardSpecs.some((e) => e.problem) ? { specsWithProblem: cardSpecs.filter((e) => e.problem).length } : {}),
    ...(withoutCase.length ? { specsWithoutCase: withoutCase.length } : {}),
    total: cardSpecs.length,
    confirmed: cardSpecs.filter((e) => e.status === "confirmed").length,
    noTest: cardSpecs.filter((e) => withoutVerify(e)).length,
    ...(cardSpecs.some((e) => e.broken.length) ? { withBrokenReferences: cardSpecs.filter((e) => e.broken.length).length } : {}),
  };
}

const HOW_TO_COMPLETE = "Specifications are written in `specs` of the feature page (product/feat-*.md). The guide to deduce them from the code and the tests: `flowbrain specs --guide`.";
const HOW_TO_GROUP = "Some specifications are in no use case: group them in `cases` of the page (name of what someone does, who, and the ids of its specifications). The guide: `flowbrain specs --guide`.";
const HOW_TO_LINK = "Some tests (`casesWithoutSpec`) or ways into the code (`entriesWithoutSpec`) are in no use case: link each one to a rule of a use case that already exists, or say in `technical` why it is not a requirement. Never create a use case for this. The guide: `flowbrain specs --guide`.";
const HOW_TO_FINDINGS = "Some rules have a `finding` (finding): the agent that tried to test them found that the code does not satisfy them (`code_does_not_comply`) or that they cannot be tested without touching the code (`not_testable`). Without `decision`, a person decides; with `rule_wrong`, fix the rule text (or delete it) with /flowbrain-specs and delete the finding; with `code_wrong`, it is development work: don't fix it here. The product code is never changed from a test request.";
const HOW_TO_FIX = "A person marked use cases or specifications as wrong (`problem`): fix the case or the specification according to what it says and delete `problem` from the page.";

/**
 * Business and product requirements of each feature: what must be met, which files meet it and which
 * test cases verify it. They are declared by the feature's page; here they are crossed with the index.
 */
export function specs(ctx: Context, p: SpecsParams = {}) {
  const ix = index(ctx);
  if (p.status && p.status !== "proposed" && p.status !== "confirmed") throw new QueryError("invalid_parameter", `unknown state: ${p.status}. Available: proposed, confirmed`);
  if (p.type && p.type !== "business" && p.type !== "product") throw new QueryError("invalid_parameter", `unknown type: ${p.type}. Available: business, product`);
  const passes = (e: NonNullable<Card["specs"]>[number]) => (!p.status || e.status === p.status) && (!p.type || e.type === p.type) && (!p.untested || withoutVerify(e)) && (!p.with_finding || !!e.finding);

  if (!p.feature) {
    const cards = [...ix.cards.values()];
    const un = unspecifiedOf(ctx, ix);
    const rows = cards
      .map((f) => {
        const passing = (f.specs ?? []).filter(passes);
        const cases = (f.tests ?? []).reduce((n, t) => n + t.cases.length, 0);
        const caseInfo = cardCases(f);
        return { id: f.id, name: name(ctx, f.id), useCases: caseInfo.cases.length, metCases: caseInfo.cases.filter((c) => c.status === "met").length, ...(caseInfo.cases.some((c) => c.problem) ? { casesWithProblem: caseInfo.cases.filter((c) => c.problem).length } : {}), ...((f.specs ?? []).some((e) => e.problem) ? { specsWithProblem: (f.specs ?? []).filter((e) => e.problem).length } : {}), specsWithoutCase: caseInfo.noCase.length, specs: passing.length, confirmed: passing.filter((e) => e.status === "confirmed").length, noTest: passing.filter((e) => withoutVerify(e)).length, testCases: cases, casesWithoutSpec: un.get(f.id)!.tests.length, ...(un.get(f.id)!.entries.length ? { entriesWithoutSpec: un.get(f.id)!.entries.length } : {}) };
      })
      .filter((x) => !p.with_problem || x.casesWithProblem || x.specsWithProblem)
      .sort((a, b) => b.specs - a.specs || b.testCases - a.testCases || cmp(a.id, b.id));
    const all = cards.flatMap((f) => (f.specs ?? []).filter(passes));
    const allCases = cards.flatMap((f) => cardCases(f).cases);
    const withoutCase = cards.reduce((n, f) => n + cardCases(f).noCase.length, 0);
    const res = {
      tool: "specs",
      useCases: allCases.length,
      metCases: allCases.filter((c) => c.status === "met").length,
      casesWithoutTest: allCases.filter((c) => c.status === "untested").length,
      casesWithProblem: allCases.filter((c) => c.problem).length,
      ...findingsOf(cards.flatMap((f) => f.specs ?? [])),
      specsWithoutCase: withoutCase,
      total: all.length,
      confirmed: all.filter((e) => e.status === "confirmed").length,
      proposed: all.filter((e) => e.status === "proposed").length,
      noTest: all.filter((e) => withoutVerify(e)).length,
      withBrokenReferences: all.filter((e) => e.broken.length).length,
      featuresWithoutSpecs: cards.filter((f) => !(f.specs ?? []).length).length,
      features: rows,
      notices: [
        ...(cards.length === 0 ? ["there are no features: first run `flowbrain feature --guide`"] : []),
        ...(all.length === 0 && cards.length ? [HOW_TO_COMPLETE] : []),
        ...(withoutCase ? [HOW_TO_GROUP] : []),
        ...(allCases.some((c) => c.problem) || cards.some((f) => (f.specs ?? []).some((e) => e.problem)) ? [HOW_TO_FIX] : []),
        ...(cards.some((f) => (f.specs ?? []).some((e) => e.finding)) ? [HOW_TO_FINDINGS] : []),
        ...indexNotices(ix),
      ],
    };
    return adjustList(res, "features", p.budget_tokens);
  }

  const f = resolveFeat(ctx, ix, p.feature);
  const un = unspecifiedOf(ctx, ix).get(f.id)!;
  const caseInfo = cardCases(f);
  const useCaseOf = new Map<string, string>();
  caseInfo.cases.forEach((c) => c.theirs.forEach((e) => useCaseOf.set(e.id, c.id)));
  const list = (f.specs ?? []).filter(passes).map((e) => ({
    id: e.id,
    text: e.text,
    type: e.type,
    status: e.status,
    ...(useCaseOf.has(e.id) ? { case: useCaseOf.get(e.id)! } : {}),
    files: e.files,
    tests: e.tests.map((t) => (t.case ? `${t.file}::${t.case}${t.line ? ` (L${t.line})` : ""}` : `${t.file} (${t.cases ?? "?"} cases)`)),
    ...(withoutVerify(e) ? { noTest: true as const } : {}),
    ...(e.manual ? { manual: e.manual } : {}),
    ...(e.finding ? { finding: e.finding } : {}),
    ...(e.problem ? { problem: e.problem } : {}),
    ...(e.breaks ? { breaks: e.breaks } : {}),
    ...(e.broken.length ? { broken: e.broken } : {}),
  }));
  const res = {
    tool: "specs",
    feature: f.id,
    name: name(ctx, f.id),
    ...specsSummary(f),
    ...findingsOf(f.specs ?? []),
    // What someone can do with the feature. The same `id` in another brain is the same case, from the other side.
    cases: caseInfo.cases
      .filter((c) => !p.with_problem || c.problem || c.theirs.some((e) => e.problem))
      .map((c) => ({ id: c.id, name: c.name, ...(c.who ? { who: c.who } : {}), status: c.status, specs: c.theirs.map((e) => e.id), ...(c.problem ? { problem: c.problem } : {}) })),
    ...(caseInfo.noCase.length ? { specsWithoutCase: caseInfo.noCase.map((e) => e.id) } : {}),
    specs: list,
    // Test cases that verify no declared spec: either it is missing to write it, or it is missing to join them.
    casesWithoutSpec: { total: un.tests.length, list: un.tests.map((c) => `${c.file}::${c.case} (L${c.line})`) },
    ...(un.elsewhere.length ? { casesOfAnotherFeature: un.elsewhere.map((c) => `${c.file}::${c.case} (L${c.line}) → ${c.feature}/${c.rule}`) } : {}),
    // Ways into its code that no rule reaches: what the product already does and no use case says.
    ...(un.entries.length ? { entriesWithoutSpec: un.entries.map((e) => ({ id: e.id, kind: e.kind, ...(e.evidence ? { evidence: e.evidence } : {}), ...(e.tests ? { testFiles: e.tests } : {}) })) } : {}),
    ...(un.unread.length ? { entriesUnread: un.unread } : {}),
    ...(un.technical.length ? { technical: un.technical } : {}),
    ...(un.technicalLost.length ? { technicalNotFound: un.technicalLost } : {}),
    notices: [
      ...((f.specs ?? []).length === 0 ? [HOW_TO_COMPLETE] : []),
      ...(caseInfo.noCase.length ? [HOW_TO_GROUP] : []),
      ...(caseInfo.cases.some((c) => c.problem) || (f.specs ?? []).some((e) => e.problem) ? [HOW_TO_FIX] : []),
      ...((f.specs ?? []).some((e) => e.finding) ? [HOW_TO_FINDINGS] : []),
      ...((f.specs ?? []).length && (un.tests.length || un.entries.length) ? [HOW_TO_LINK] : []),
      ...(un.unread.length ? ["`entriesUnread`: what these endpoints execute is unknown or was cut, so it cannot be said whether a rule reaches them"] : []),
      ...(un.recompile ? ["compiled by an older version: run `flowbrain compile` to know which screens no rule reaches"] : []),
      ...((f.specs ?? []).some((e) => e.broken.length) ? ["there are references the index no longer finds (`broken`): a moved file or a renamed test case; fix them in the page"] : []),
      ...indexNotices(ix),
    ],
    index: versions(ix),
  };
  return adjustList(res, "specs", p.budget_tokens);
}

// ------------------------------------------------------------------ walk

export interface WalkParams {
  from: string;
  budget_tokens?: number | null;
  /** With several brains: the calls another brain serves and how to follow the walk there (dec. 319). */
  cross?: WalkCrossings;
}

export type WalkStep = ReturnType<typeof step> & {
  /** Why its method, or its class, is like that, in the words of its comments. */
  why?: string[];
  /** The step runs in another brain: it is what the endpoint called over HTTP executes there. */
  brain?: string;
  /** On the first step of another brain: the wrapper of the endpoint that was reached (guards, validation). */
  wrappedBy?: string[];
};

/**
 * What a walk needs to cross brains. An HTTP call that another brain serves is not a relation
 * of the calling brain (it stays pending in its extraction, the registry's crossings join it): without this, the walk
 * ended at the calling method, without saying where it was going.
 */
export interface WalkCrossings {
  /** Calls of this brain that an endpoint of another serves, by their evidence (`repo:path#Ln`). */
  outgoing: Map<string, { brain: string; endpoint: string; unconfirmed?: true }>;
  /** What that endpoint executes in its brain, already as steps of `walk`; or why it cannot be followed. */
  follow(brain: string, endpoint: string): { steps: WalkStep[]; wrappedBy?: string[] } | { notFollowed: UnfollowedCrossing };
  /**
   * Marks that the walk of an endpoint of this brain is in progress and returns how to close it: if another brain
   * returns the call, the endpoint that was asked about is not expanded again.
   */
  open?(endpoint: string): () => void;
}
/**
 * Why a crossing is left without its steps: the brain that serves it is not compiled; the endpoint is already being
 * walked further up (two services that call each other); or its walk did not come out (nobody was found to serve it).
 */
export type UnfollowedCrossing = "uncompiled" | "in_progress" | "no_walk";
const unconfirmedNotice = (target: string) => `${target} is probable, not confirmed: no declared connection says this call goes there`;
const unfollowedNotice = (target: string, brain: string, reason: UnfollowedCrossing) =>
  reason === "uncompiled"
    ? `calls ${target}, but brain ${brain} could not be loaded (not compiled): what that endpoint executes there is unknown, not empty`
    : reason === "in_progress"
      ? `calls ${target}, which is already being walked above (services that call each other): not expanded again`
      : `calls ${target}, but its flow could not be walked in brain ${brain} (the method serving it was not found): what it executes there is unknown, not empty`;

/**
 * The steps with what crosses brains: the method that contains a call served by another brain adds it to its
 * `touches` (`calls brain/endpoint`) and, after what it calls in its brain, the steps of that endpoint follow
 * in the other, marked with `brain`, one level lower. An endpoint that was already expanded in this walk is not
 * expanded again: its first step is left with `repeats` and the summary of what it touched, like a method repeated inside
 * a brain. A crossing that cannot be followed is flagged by the step that calls: silence is not "it does nothing".
 */
/**
 * The crossings as walker touches, so they get in before pruning: a loose function whose only effect is
 * calling another brain was omitted for "touching nothing", and with it the crossing (happens in Go, Python and TS without classes).
 * The touch is written the same as the one `withCrossings` adds (`calls brain/endpoint`); without `endpoint`, it is not tried
 * to be followed inside this brain.
 */
function crossingsTouches(x: WalkCrossings | undefined): ExtraTouches | undefined {
  if (!x?.outgoing.size) return undefined;
  const out: ExtraTouches = new Map();
  for (const [ev, d] of x.outgoing) {
    const m = /^([^#]+)#L(\d+)/.exec(ev);
    if (m) out.set(m[1]!, [...(out.get(m[1]!) ?? []), { line: Number(m[2]), touch: { verb: "calls", to: `${d.brain}/${d.endpoint}`, endpoint: null } }]);
  }
  return out;
}

function withCrossings(ix: CodeIndex, steps: WalkStep[], x: WalkCrossings | undefined): WalkStep[] {
  if (!x?.outgoing.size) return steps;
  const byFile = new Map<string, Array<{ line: number; target: string }>>();
  for (const [ev, d] of x.outgoing) {
    const m = /^([^#]+)#L(\d+)/.exec(ev);
    if (m) byFile.set(m[1]!, [...(byFile.get(m[1]!) ?? []), { line: Number(m[2]), target: `${d.brain}/${d.endpoint}` }]);
  }
  const confirmed = new Set([...x.outgoing.values()].filter((d) => !d.unconfirmed).map((d) => `${d.brain}/${d.endpoint}`));
  const out: WalkStep[] = [];
  // The endpoints of other brains already expanded in this walk: their first step and what their whole walk touched.
  const facts = new Map<string, { first: WalkStep; touches: string[] }>();
  // What belongs to the other brain goes when closing the subtree of the calling step: like the HTTP hop inside a brain.
  const open: Array<{ n: number; extra: WalkStep[] }> = [];
  const close = (n: number) => {
    while (open.length && open[open.length - 1]!.n >= n) out.push(...open.pop()!.extra);
  };
  for (const p of steps) {
    close(p.n);
    // A step that already comes from another brain brings its crossings resolved.
    const file = p.brain ? "" : p.ev.slice(0, p.ev.indexOf("#"));
    const lines = byFile.get(file);
    if (!lines) {
      out.push(p);
      continue;
    }
    const fromLine = Number(/#L(\d+)/.exec(p.ev)?.[1] ?? 0);
    const symbols = ix.structure.get(file)?.symbols ?? [];
    const s = symbols.find((y) => y.name === p.symbol && y.line === fromLine) ?? symbols.find((y) => y.name === p.symbol);
    const toLine = s?.end ?? fromLine;
    const targets = [...new Set(lines.filter((c) => c.line >= fromLine && c.line <= toLine).map((c) => c.target))].sort(cmp);
    if (!targets.length) {
      out.push(p);
      continue;
    }
    const { notice: notice, ...rest } = p;
    const touches = [...new Set([...(p.touches ?? []), ...targets.map((d) => `calls ${d}`)])];
    // "No table access was detected" no longer holds: what this repository does is ask another service for it.
    const own = notice && notice !== NO_TABLE_NOTICE ? [notice] : [];
    const extra: WalkStep[] = [];
    const notFollowed: string[] = [];
    // A repeated step is not expanded: its `touches` already summarizes what it touched the first time.
    for (const d of p.repeats ? [] : targets) {
      const brain = d.slice(0, d.indexOf("/")), endpoint = d.slice(d.indexOf("/") + 1);
      const via = `over HTTP: ${d}`;
      const cached = facts.get(d);
      if (cached) {
        const { n: _n, symbol: symbol, ev, layer: layer, depth: depth } = cached.first;
        extra.push({ n: p.n + 1, symbol: symbol, ev, layer: layer, depth: p.depth + depth, ...(cached.touches.length ? { touches: cached.touches } : {}), via, repeats: BEFORE_REPEATS, brain: cached.first.brain ?? brain });
        continue;
      }
      const r = x.follow(brain, endpoint);
      if ("notFollowed" in r) {
        notFollowed.push(unfollowedNotice(d, brain, r.notFollowed));
        continue;
      }
      facts.set(d, { first: r.steps[0]!, touches: [...new Set(r.steps.flatMap((h) => h.touches ?? []))] });
      r.steps.forEach((h, i) => extra.push({ ...h, n: p.n + 1 + h.n, depth: p.depth + h.depth, brain: h.brain ?? brain, ...(i === 0 ? { via, ...(r.wrappedBy?.length ? { wrappedBy: r.wrappedBy } : {}) } : {}) }));
    }
    // "No table access was detected" was already removed; what could not be followed is added to the step's notice.
    const notices = [...own, ...targets.filter((d) => !confirmed.has(d)).map(unconfirmedNotice), ...notFollowed];
    out.push({ ...rest, touches: touches, ...(notices.length ? { notice: notices.join("; ") } : {}) });
    if (extra.length) open.push({ n: p.n, extra });
  }
  close(-1);
  return out;
}
/** The notice of a walk that crossed brains. */
const CROSSING_NOTICE = "steps with `brain` run in another brain: they are what the endpoint called over HTTP executes there (the brains are joined by the registry's connections); a step labeled with this same brain is a call that came back to it";

export function walk(ctx: Context, p: WalkParams) {
  const ix = index(ctx);
  const screenNode = resolveScreen(ctx, p.from);
  const extra = crossingsTouches(p.cross);
  if (screenNode) {
    const r = screenWalk(ctx, ix, screenNode, extra);
    const steps = withCrossings(ix, r.steps, p.cross);
    return adjustList({ start: screenNode.id, handler: r.component, steps: steps, ...(r.truncated ? { truncated: true as const } : {}), notices: [...r.notices, ...(steps.some((x) => x.brain) ? [CROSSING_NOTICE] : [])], index: versions(ix) }, "steps", p.budget_tokens);
  }
  const eps = resolveEndpoints(ctx, p.from);
  let walks: Array<{ start: string; handler: string | null; wrappedBy?: string[]; wrapsTarget?: ReturnType<typeof wrapperEntries>; steps: WalkStep[]; truncated?: true }>;
  if (eps.length) {
    walks = eps.map((ep) => {
      const h = ix.walker.handler(ep);
      const r = ix.walker.fromEndpoint(ep, extra);
      // The wrapper (middleware, guards, validation) runs before the handler: it goes apart from the steps.
      const env = ix.wrappers.get(ep);
      return { start: ep, handler: h ? cites(ix, key(h.file, h.symbol)) : null, ...(env ? { wrappedBy: env.map(compactWrapper) } : {}), steps: r.steps.map(stepper(ix)), ...(r.truncated ? { truncated: true as const } : {}) };
    });
  } else {
    const keys = resolveSymbol(ix, p.from).filter((k) => ix.structure.get(parts(k).file)?.symbols.some((s) => s.name === parts(k).symbol && s.type !== "class"));
    if (!keys.length) {
      const s = suggestions(ix, p.from);
      throw new QueryError("unknown_node", `neither an endpoint nor a symbol: ${p.from}${s.length ? ` (${s.join(", ")}?)` : ""}`);
    }
    walks = keys.map((k) => {
      const { file: file, symbol: symbol } = parts(k);
      const r = ix.walker.fromSymbol(file, symbol, 0, extra);
      const ea = wrapperEntries(ix, [k]);
      return { start: k, handler: cites(ix, k), ...(ea.length ? { wrapsTarget: ea } : {}), steps: r.steps.map(stepper(ix)), ...(r.truncated ? { truncated: true as const } : {}) };
    });
  }
  // Unresolved calls are searched in the steps of this brain; then what crosses to another enters.
  const withoutResolve = withoutResolveInSteps(ix, walks.flatMap((r) => r.steps));
  if (p.cross) {
    walks = walks.map((r) => {
      // The endpoint being asked about is in progress while its crossings are followed.
      const close = eps.length ? p.cross!.open?.(r.start) : undefined;
      try {
        return { ...r, steps: withCrossings(ix, r.steps, p.cross) };
      } finally {
        close?.();
      }
    });
  }
  const notices = [
    ...(walks.some((r) => !r.handler) ? ["the method serving some endpoint was not found at its evidence line (a handler built at run time, or a language or framework the parser does not read): the flow of that endpoint is unknown, not empty"] : []),
    ...(walks.some((r) => r.truncated) ? ["flow cut: the walk did not finish"] : []),
    ...(walks.some((r) => r.steps.some((x) => x.brain)) ? [CROSSING_NOTICE] : []),
    ...withoutResolve,
    ...indexNotices(ix),
  ];
  const res = { walks: walks, notices: notices, index: versions(ix) };
  if (walks.length === 1) return adjustList({ ...walks[0]!, notices: notices, index: versions(ix) }, "steps", p.budget_tokens);
  return adjustList(res, "walks", p.budget_tokens);
}

// ------------------------------------------------------------------ screen

type ScreenAttributes = {
  path: string;
  components: string[];
  evidence: string;
  wrappedIn: Array<{ component: string; leaves: Array<{ to: string | null; path: string; type: string; evidence: string }> }>;
  leaves: Array<{ to: string | null; path: string; type: string; evidence: string }>;
  fromWrappers?: Array<{ component: string; type: string; evidence: string }>;
  pending?: string;
};

/**
 * Screen by id, by `screen /path`, by a front path that matches a screen (and no endpoint),
 * or by its component's name. `null` if the reference does not look like a screen.
 */
export function resolveScreen(ctx: Context, ref: string): GraphNode | null {
  const n = ctx.node.get(ref);
  if (n) return n.type === "screen" ? n : null;
  const screens = ctx.graph.nodes.filter((x) => x.type === "screen");
  if (!screens.length) return null;
  const explicit = /^screen\s+(\/.*)$/i.exec(ref.trim());
  const path = explicit ? normalizePath(explicit[1]!) : ref.startsWith("/") && !ENDPOINT_REF.test(ref) ? normalizePath(ref) : null;
  if (path) {
    if (!explicit && resolveEndpoints(ctx, path).length) return null;
    const withPath = screens.map((x) => ({ path: (x.attributes as ScreenAttributes).path, n: x }));
    const hit = screenForPath(path, withPath);
    if (hit) return hit.n;
    if (explicit) throw new QueryError("unknown_node", `there is no screen with the route ${path}`);
    return null;
  }
  const byComponent = screens.filter((x) => x.aliases.includes(ref));
  return byComponent.length === 1 ? byComponent[0]! : null;
}

/** End-to-end walk from a screen's component: it crosses to the back over HTTP. */
function screenWalk(ctx: Context, ix: CodeIndex, n: GraphNode, extra?: ExtraTouches) {
  const a = n.attributes as ScreenAttributes;
  const component = a.components[a.components.length - 1] ?? null;
  const raw: Step[] = [];
  let truncated = false;
  // With several components (the same path declared twice) all are walked, and also what wraps it: what
  // a layout does when it opens, every screen inside does.
  // A wrapper that touches nothing (a design frame) adds no steps.
  const wrappers: string[] = [];
  for (const c of [...screenRoots(a).filter((c) => !a.components.includes(c)), ...a.components]) {
    const { file: file, symbol: symbol } = parts(c);
    const r = ix.walker.fromSymbol(file, symbol, 0, extra);
    const own = a.components.includes(c);
    if (!own && !r.steps.some((x) => x.touches.length)) continue;
    if (!own) wrappers.push(c);
    raw.push(...r.steps);
    truncated ||= r.truncated;
  }
  // The screen is 0 and each start component (it and what wraps it), 1 (dec. 281).
  const steps = withDepth(raw, 1).map(stepper(ix));
  const notices = [
    ...(a.components.length > 1 ? [`route ${a.path} is declared ${a.components.length} times: all its components are walked`] : []),
    ...(a.components.length === 0 ? ["the screen component was not found"] : []),
    ...(wrappers.length ? [`the flow includes what its layouts and guards do (${wrappers.map((c) => parts(c).symbol).join(", ")}): their calls belong to the screen`] : []),
    ...(a.pending ? [`unresolved route: ${a.pending}`] : []),
    ...(truncated ? ["flow cut: the walk did not finish"] : []),
    ...withoutResolveInSteps(ix, steps),
  ];
  return { component: component ? cites(ix, component) : null, steps: steps, truncated: truncated, notices: notices };
}

export interface ScreenParams {
  path: string;
  budget_tokens?: number | null;
}

/** A front screen end to end: where it is reached from, where it leads, what wraps it and what it calls in the back. */
export function screen(ctx: Context, p: ScreenParams) {
  const ix = index(ctx);
  const n = resolveScreen(ctx, p.path.startsWith("/") && !ctx.node.has(p.path) ? `screen ${p.path}` : p.path);
  if (!n) {
    const q = normalize(p.path);
    const similar = ctx.graph.nodes.filter((x) => x.type === "screen" && normalize(`${x.name} ${x.aliases.join(" ")}`).includes(q)).map((x) => x.name);
    throw new QueryError("unknown_node", `no such screen: ${p.path}${similar.length ? ` (${similar.slice(0, 6).join(", ")}?)` : ""}`);
  }
  const a = n.attributes as ScreenAttributes;
  const r = screenWalk(ctx, ix, n);
  // Only what the front itself calls: what hangs from an HTTP hop is discarded (that is already the back).
  let back: number | null = null;
  const front = r.steps.filter((x) => {
    if (back !== null && x.n > back) return false;
    back = x.via?.startsWith("over HTTP") ? x.n : null;
    return back === null;
  });
  const calls = [...new Set(front.flatMap((x) => (x.touches ?? []).filter((t) => t.startsWith("calls ")).map((t) => t.slice(6))))];
  const output = (s: ScreenAttributes["leaves"][number]) => ({ to: s.to ? name(ctx, s.to) : `${s.path} (no known screen)`, type: s.type, ev: s.evidence });
  const enter = ctx.graph.edges.filter((e) => e.verb === "navigates_to" && e.to === n.id);
  const res = {
    id: n.id,
    path: a.path,
    component: r.component,
    features: [...new Set(a.components.flatMap((c) => owners(ix, parts(c).file)))].sort(cmp),
    declared: a.evidence,
    wrappedIn: a.wrappedIn.map((e) => ({ component: cites(ix, e.component), carries: e.leaves.map(output) })),
    arrivesFrom: [
      ...enter.map((e) => ({ from: name(ctx, e.from), ev: e.evidence })),
      ...(a.fromWrappers ?? []).map((d) => ({ from: `${parts(d.component).symbol} (layout or guard, ${d.type})`, ev: d.evidence })),
    ],
    goesTo: a.leaves.map(output),
    callsBackend: calls,
    // Components of a brain's library (a design system) that it draws.
    ...(() => {
      const uses = ctx.graph.edges.filter((e) => e.verb === "uses" && e.from === n.id && ctx.node.get(e.to)?.type === "component");
      return uses.length ? { usesComponents: uses.map((e) => ({ component: e.to, package: String(ctx.node.get(e.to)!.attributes["package"] ?? ""), ev: e.evidence })) } : {};
    })(),
    walk: r.steps,
    notices: [
      ...(enter.length === 0 && !(a.fromWrappers ?? []).length ? ["no known screen leads here: it is entered from outside (link, email, callback) or with a route built at runtime"] : []),
      ...r.notices,
      ...indexNotices(ix),
    ],
    index: versions(ix),
  };
  return adjustList(res, ["walk", "arrivesFrom", "goesTo"], p.budget_tokens);
}

// ------------------------------------------------------------------ who_calls

/** How many pieces there are at each depth (`"1"`, `"2"`…). */
function byDepth(xs: Array<{ depth: number }>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const x of [...xs].sort((a, b) => a.depth - b.depth)) out[String(x.depth)] = (out[String(x.depth)] ?? 0) + 1;
  return out;
}

export interface WhoCallsParams {
  symbol: string;
  depth?: number;
  budget_tokens?: number | null;
}

export function whoCalls(ctx: Context, p: WhoCallsParams) {
  const ix = index(ctx);
  // Without depth, to the end: all that reach it, however far up they are (dec. 260).
  const depth = p.depth ?? Infinity;
  if (depth !== Infinity && (!Number.isInteger(depth) || depth < 1)) throw new QueryError("invalid_parameter", "depth must be a positive integer");
  const start = resolveSymbol(ix, p.symbol);
  if (!start.length) {
    const s = suggestions(ix, p.symbol);
    throw new QueryError("unknown_node", `no such symbol: ${p.symbol}${s.length ? ` (${s.join(", ")}?)` : ""}`);
  }
  const seen = new Set(start);
  // `depth`: how many calls from the symbol the caller is (1 = it calls it directly), the minimum: the first time
  // it is found breadth-wise (dec. 281). `layer`: that of the caller (dec. 280).
  const calls: Array<{ depth: number; layer: Layer; who: string; calls: string; via?: string; onFailure?: true }> = [];
  const alreadyCited = new Set<string>();
  const whoLayer = new Map<string, Layer>();
  const whoDepth: Array<{ depth: number }> = [];
  // Above a generic executor, only the callers that pass it the class it was reached through are followed (dec. 259).
  let front: Array<{ k: string; r: AscentConstraint | null }> = start.map((k) => ({ k, r: null }));
  const expanded = new Set(start.map((k) => `${k}|`));
  for (let hopDepth = 1; hopDepth <= depth && front.length; hopDepth++) {
    const next: typeof front = [];
    for (const { k, r } of front) {
      for (const l of [...(ix.callers.get(k) ?? [])].sort((a, b) => cmp(a.key, b.key))) {
        const s = ascendByCall(r, l, keyClass(k));
        if (!s.follows) continue;
        const who = cites(ix, l.key, l.line), calleeSymbol = parts(k).symbol;
        // A call is cited once, at the minimum depth (before, once per level and with a linear search).
        if (!alreadyCited.has(`${who}\u0000${calleeSymbol}`)) {
          alreadyCited.add(`${who}\u0000${calleeSymbol}`);
          const c = layerOf(parts(l.key).file, parts(l.key).symbol);
          if (!whoLayer.has(l.key)) { whoLayer.set(l.key, c); whoDepth.push({ depth: hopDepth }); }
          calls.push({ depth: hopDepth, layer: c, who: who, calls: calleeSymbol, ...(l.via ? { via: `event or queue ${l.via}` } : {}), ...(l.onFailure ? { onFailure: true as const } : {}) });
        }
        seen.add(l.key);
        const e = `${l.key}|${ascentSignature(s.r)}`;
        if (!expanded.has(e)) {
          expanded.add(e);
          next.push({ k: l.key, r: s.r });
        }
      }
    }
    front = next;
  }
  const reached = [...seen];
  // The code of a wrapper (middleware, guard) is called by nobody in the repo: it runs before the endpoints it wraps.
  const ea = wrapperEntries(ix, reached);
  const wrapped = endpointsWrapped(ix, ea);
  const endpoints = [...new Set([...reached.flatMap((k) => ix.handler.get(k) ?? []), ...wrapped])].sort(cmp);
  const feats = new Set<string>();
  for (const k of reached) for (const f of owners(ix, parts(k).file)) feats.add(f);
  // The features exposed by the wrapped endpoints.
  for (const f of ix.cards.values()) if (wrapped.some((ep) => f.exposes.includes(ep))) feats.add(f.id);
  const consumers = [...ix.cards.values()].filter((f) => f.uses.some((u) => u.endpoint && endpoints.includes(u.endpoint))).map((f) => f.id);
  const withoutStartCaller = !calls.length && !endpoints.length && !ea.length ? withoutKnownCaller(ix, start) : [];
  const res = {
    symbol: start.map((k) => cites(ix, k)),
    ...whyOf(ix, start),
    endpoints,
    features: [...feats].sort(cmp),
    consumersOfThoseEndpoints: consumers.filter((f) => !feats.has(f)).sort(cmp),
    ...(ea.length ? { wraps: ea } : {}),
    byHttp: endpoints.flatMap((ep) =>
      (ix.endpointCall.get(ep) ?? []).map((l) => ({ endpoint: ep, who: l.key.includes("#L") ? l.key : cites(ix, l.key, Number(/#L(\d+)$/.exec(l.evidence)?.[1])) })),
    ),
    // Counts up front (even if `calls` comes in pages): who calls, by layer and by depth.
    summary: { callers: whoLayer.size, byLayer: countByLayer(whoLayer.values()), byDepth: byDepth(whoDepth) },
    calls: calls,
    // Nobody calls it and it is not an entry or wrapper: the framework invokes it or it is dead code (H3, dec. 301). Empty is not "safe".
    ...(withoutStartCaller.length ? { noKnownCaller: true } : {}),
    notices: [
      ...(front.length ? [`there are more callers above depth ${depth}`] : []),
      ...(withoutStartCaller.length ? [callerWithoutNotice(withoutStartCaller.map((k) => parts(k).symbol))] : []),
      ...withoutResolveWithName(ix, start),
      ...indexNotices(ix),
    ],
    index: versions(ix),
  };
  return adjustList(res, ["why", "calls", "byHttp", "consumersOfThoseEndpoints", "endpoints"], p.budget_tokens);
}

/** Impact of a wrapper that is not a symbol of the repo (`cors`, `isAuthed` written inline, `auth:sanctum`). */
function wrapperImpact(ctx: Context, ix: CodeIndex, ea: ReturnType<typeof wrapperEntries>, budget: number | null | undefined) {
  const endpoints = endpointsWrapped(ix, ea);
  const feats = new Set<string>();
  for (const f of ix.cards.values()) if (endpoints.some((ep) => f.exposes.includes(ep))) feats.add(f.id);
  const consumers = [...ix.cards.values()].filter((f) => !feats.has(f.id) && f.uses.some((u) => u.endpoint && endpoints.includes(u.endpoint))).map((f) => f.id);
  const res = {
    piece: ea.map((w) => w.wrapper).filter((n, i, a) => a.indexOf(n) === i).join(", "),
    type: "wrapper",
    wraps: ea,
    endpoints,
    features: [...feats].sort(cmp),
    consumersOfThoseEndpoints: consumers.sort(cmp),
    notices: [...indexNotices(ix)],
    index: versions(ix),
  };
  void ctx;
  return adjustList(res, ["consumersOfThoseEndpoints", "endpoints", "features"], budget);
}

// ------------------------------------------------------------------ impact

export interface ImpactParams {
  piece: string;
  budget_tokens?: number | null;
}

const VERB: Record<string, string> = { uses: "uses", writes_to: "writes to", reads_from: "reads", calls: "calls", implements: "is implemented by", lives_in: "lives in", publishes_to: "publishes to", consumes_from: "consumes from", depends_on: "depends on", feeds: "receives messages from" };

export interface InfraParams {
  /** Service, repo, database, queue, external or endpoint. Without a node: all the brain's infrastructure. */
  node?: string;
  /** Filters by text: an environment variable, a port, an image, a pipeline step, a path. */
  text?: string;
  budget_tokens?: number | null;
}

/**
 * Infrastructure declared in the repos: images, compose services, CI pipelines, environment variables
 * (names only), proxy routes, Kubernetes manifests, Helm charts, Terraform and serverless functions, each
 * with its file. For a service it adds what is in the repo where it lives; for a repo, that of its services; for an
 * endpoint, what reaches it (an Ingress route, an http event, a `route_key`). It needs no code index.
 */
export function infra(ctx: Context, p: InfraParams) {
  type Item = { class: string; name: string; detail: string[]; evidence: string; endpoints?: string[]; endpointsTotal?: number; handler?: { symbol: string; evidence: string } };
  let ids: string[];
  const isEndpoint = p.node !== undefined && ctx.node.get(p.node)?.type === "endpoint";
  if (p.node !== undefined) {
    if (!ctx.node.has(p.node)) throw new QueryError("unknown_node", `no such node: ${p.node}`);
    const lives = (verbFrom: "outgoing" | "incoming") => (ctx[verbFrom].get(p.node!) ?? []).filter((e) => e.verb === "lives_in").map((e) => (verbFrom === "outgoing" ? e.to : e.from));
    ids = isEndpoint ? ctx.graph.nodes.map((n) => n.id) : [p.node, ...lives("outgoing"), ...lives("incoming")];
  } else ids = ctx.graph.nodes.map((n) => n.id);
  const q = p.text ? normalize(p.text) : "";
  const items = [...new Set(ids)].sort(cmp).flatMap((id) =>
    ((ctx.node.get(id)?.attributes["infra"] as Item[] | undefined) ?? [])
      .filter((it) => !isEndpoint || (it.endpoints ?? []).includes(p.node!))
      .filter((it) => !q || [it.class, it.name, ...it.detail, ...(it.endpoints ?? []), it.handler?.symbol ?? ""].some((t) => normalize(t).includes(q)))
      .map((it) => ({
        of: id,
        class: it.class,
        name: it.name,
        detail: q ? it.detail.filter((t) => normalize(t).includes(q) || normalize(it.name).includes(q) || it.class === q) : it.detail,
        ev: it.evidence,
        ...(it.endpoints ? { endpoints: it.endpoints } : {}),
        ...(it.endpointsTotal ? { endpointsTotal: it.endpointsTotal } : {}),
        ...(it.handler ? { handler: it.handler } : {}),
      })),
  );
  const res = {
    ...(p.node !== undefined ? { node: p.node } : {}),
    ...(p.text ? { text: p.text } : {}),
    total: items.length,
    items,
    notices: items.length
      ? []
      : [
          isEndpoint
            ? "no Ingress route, http event or route_key declared in the repos reaches this endpoint"
            : ctx.graph.nodes.some((n) => n.attributes["infra"])
              ? "nothing matches: no infrastructure is declared for that in the indexed repos"
              : "the brain has no indexed infrastructure (run flowbrain index and flowbrain compile)",
        ],
  };
  return adjustList(res, "items", p.budget_tokens);
}

/** What people left written about a piece: decisions that explain it and teams that own it and what is affected. */
function humanContext(ctx: Context, id: string, affected: string[]) {
  const toward = (from: string, verb: string) => (ctx.outgoing.get(from) ?? []).filter((e) => e.verb === verb && e.status !== "deprecated").map((e) => e.to);
  const decisions = toward(id, "decided_by").sort(cmp).map((d) => ({ id: d, name: ctx.node.get(d)?.name ?? d, summary: ctx.node.get(d)?.summary ?? null }));
  const byTeam = new Map<string, string[]>();
  for (const x of [...(id ? [id] : []), ...new Set(affected)]) for (const t of toward(x, "belongs_to")) byTeam.set(t, [...(byTeam.get(t) ?? []), x]);
  const teams = [...byTeam.entries()].sort((a, b) => cmp(a[0], b[0])).map(([team, by]) => ({ team: team, name: ctx.node.get(team)?.name ?? team, by: by.sort(cmp) }));
  // Unreviewed notes about the piece or what is affected: someone saw the code does not match the brain.
  // All of them: if there are many, the MCP answer is split into pages (dec. 262); before, they were cut to 20 without notice.
  const notes = [...(id ? [id] : []), ...new Set(affected)].flatMap((x) => notesOf(ctx, x).map((note) => ({ of: x, note: note })));
  return { ...(decisions.length ? { decisions: decisions } : {}), ...(teams.length ? { teams: teams } : {}), ...(notes.length ? { notes: notes } : {}) };
}

/** Columns of a table as text: `name type`, with `pk` and `null` where applicable. */
function columnsOf(ctx: Context, id: string): string[] | null {
  const cols = ctx.node.get(id)?.attributes["columns"] as Array<{ name: string; type: string; nullable: boolean; pk: boolean }> | undefined;
  return cols?.length ? cols.map((c) => `${c.name} ${c.type}${c.pk ? " pk" : ""}${c.nullable ? " null" : ""}`) : null;
}

/** The input of code impact (`codeImpact`) over the index: the same the viewer builds with its data. */
export function codeImpactEntry(ctx: Context, ix: CodeIndex): CodeImpactEntry {
  return {
    ascends: (k) => [
      ...(ix.callers.get(k) ?? []).map((l) => ({ o: l.key, v: "calls", x: { ...(l.dispatch ? { dispatch: l.dispatch } : {}), ...(l.binding?.length ? { binding: l.binding } : {}) } })),
      ...(ix.use.get(k) ?? []).map((u) => ({ o: u.key, v: "uses" })),
    ].filter((r) => r.o !== k),
    class: keyClass,
    bridges: (k) => [
      ...(ix.handler.get(k) ?? []).map((ep) => ({ id: ep, verb: "handled_by" })),
      ...(ix.wrappedVia.get(k) ?? []).flatMap((w) => w.endpoints.map((ep) => ({ id: ep, verb: "wraps" }))),
      ...owners(ix, parts(k).file).map((f) => ({ id: f, verb: "has_code" })),
    ],
    deps: ix.dependencies,
    isPiece: (id) => ctx.node.has(id),
  };
}

const CODE_VERB: Record<string, string> = { calls: "calls", uses: "uses", handled_by: "is served by", wraps: "is wrapped by", has_code: "holds the code of" };

/** `impact` of a code symbol (dec. 283): `codeImpact`, the same function the viewer's Impact uses. */
function symbolImpact(ctx: Context, ix: CodeIndex, keys: string[], budget: number | null | undefined) {
  const levels = codeImpact(keys, codeImpactEntry(ctx, ix));
  const info = new Map<string, { via: string; verb: string }>();
  for (const nv of levels) for (const x of nv) info.set(x.id, x);
  const isCode = (k: string) => !ctx.node.has(k) && k.includes("#");
  const name = (k: string) => (isCode(k) ? cites(ix, k) : k);
  // The why, from the affected piece toward the symbol: "calls X, which calls Y".
  const because = (x: string) => {
    const out: string[] = [];
    for (let c = info.get(x); c; c = info.get(c.via)) out.push(`${CODE_VERB[c.verb] ?? VERB[c.verb] ?? c.verb} ${isCode(c.via) ? parts(c.via).symbol : c.via}`);
    return out.join(", which ");
  };
  const typeOf = (k: string) => (isCode(k) ? (ix.structure.get(parts(k).file)?.symbols.find((s) => s.name === parts(k).symbol)?.type ?? "symbol") : (ctx.node.get(k)?.type ?? ""));
  const affected = levels.flat().map((x) => ({
    depth: x.depth,
    piece: name(x.id),
    type: typeOf(x.id),
    ...(isCode(x.id) ? { layer: layerOf(parts(x.id).file, parts(x.id).symbol) } : nodeLayer(ctx, x.id)),
    because: because(x.id),
  }));
  const ids = levels.flat().map((x) => x.id);
  const ea = wrapperEntries(ix, keys);
  const res = {
    symbol: keys.map((k) => cites(ix, k)),
    ...whyOf(ix, keys),
    summary: piecesSummary(affected),
    endpoints: ids.filter((k) => ctx.node.get(k)?.type === "endpoint").sort(cmp),
    features: ids.filter((k) => ctx.node.get(k)?.type === "feat").sort(cmp),
    ...(ea.length ? { wraps: ea } : {}),
    affected: affected,
    notices: [
      ...(affected.length ? [] : ["nothing in the index calls or names it: if the framework invokes it (a handler, a subscriber, a command), that caller is not visible here"]),
      ...withoutResolveWithName(ix, keys),
      ...indexNotices(ix),
    ],
    index: versions(ix),
    note: "it is a code symbol: impact = who calls it or names it (types, constants) and, from the endpoints, wrapped endpoints and features reached, the graph impact; `who_calls` lists only the calls, line by line",
  };
  return adjustList(res, ["why", "affected", "endpoints", "features"], budget);
}

/** The layer of a graph node that is code (a file, a component, a test), by its path; nothing if it is not. */
function nodeLayer(ctx: Context, id: string): { layer?: Layer } {
  const n = ctx.node.get(id);
  if (!n) return {};
  const file = n.type === "file" || n.type === "test" ? id : n.type === "component" ? (n.attributes["file"] as string | undefined) : undefined;
  return file ? { layer: layerOf(file, n.type === "component" ? n.name : undefined) } : {};
}

/** How many pieces by type, by layer (only those that are code) and by depth. */
function piecesSummary(xs: Array<{ type: string; layer?: Layer; depth: number }>) {
  const byType: Record<string, number> = {};
  for (const x of xs) byType[x.type] = (byType[x.type] ?? 0) + 1;
  const layers = xs.flatMap((x) => (x.layer ? [x.layer] : []));
  return { pieces: xs.length, byType: Object.fromEntries(Object.entries(byType).sort(([a], [b]) => cmp(a, b))), ...(layers.length ? { byLayer: countByLayer(layers) } : {}), byDepth: byDepth(xs) };
}

const OUTBOUND_VERB: Record<string, string> = { uses: "uses", writes_to: "writes to", reads_from: "reads", calls: "calls", implements: "relies on", lives_in: "lives in", publishes_to: "publishes to", consumes_from: "consumes from", depends_on: "depends on", feeds: "receives messages from" };

export function impactOf(ctx: Context, p: ImpactParams) {
  const ix = index(ctx);
  let id = ctx.node.has(p.piece) ? p.piece : null;
  if (!id) {
    const eps = resolveEndpoints(ctx, p.piece);
    if (eps.length === 1) id = eps[0]!;
  }
  if (!id) {
    const q = normalize(p.piece);
    const nodes = ctx.graph.nodes.filter((n) => n.type !== "file" && [n.name, ...n.aliases].some((k) => normalize(k) === q));
    if (nodes.length === 1) id = nodes[0]!.id;
  }
  // The name of a wrapper without a repo symbol (a library, a function written inline): the endpoints it wraps.
  if (!id && !resolveSymbol(ix, p.piece).length) {
    const ea = wrapperEntries(ix, [], p.piece);
    if (ea.length) return { ...wrapperImpact(ctx, ix, ea, p.budget_tokens), note: "it wraps endpoints (middleware, guard, validation…): impact = the endpoints it wraps and their features" };
  }
  // A code symbol: who calls or names it and, from the endpoints and features reached, the graph
  // impact; the same as the viewer's Impact, with the same implementation (dec. 283).
  if (!id && resolveSymbol(ix, p.piece).length) return symbolImpact(ctx, ix, resolveSymbol(ix, p.piece), p.budget_tokens);
  if (!id) throw new QueryError("unknown_node", `could not resolve the piece: ${p.piece}`);

  const levels = walkImpact(ix.dependencies, id);
  const info = new Map<string, { via: string; verb: string }>();
  for (const nv of levels) for (const x of nv) info.set(x.id, x);
  const because = (x: string) => {
    const out: string[] = [];
    for (let c = info.get(x); c; c = info.get(c.via)) out.push(`${VERB[c.verb] ?? c.verb} ${c.via}`);
    return out.join(", which ");
  };
  // `depth`: how many hops from the piece each affected one is, the shortest path (dec. 281); `layer`, if it is code.
  const affected = levels.flatMap((lvl, i) => lvl.map((x) => ({ depth: i + 1, id: x.id, type: ctx.node.get(x.id)?.type ?? "", ...nodeLayer(ctx, x.id), because: because(x.id) })));
  // The other direction: what the piece depends on (if something here changes, it affects it).
  const outbound = walkDependencies(ix.dependencies, id, (n) => ctx.node.get(n)?.type);
  const outboundInfo = new Map<string, { via: string; verb: string }>();
  for (const nv of outbound) for (const x of nv) outboundInfo.set(x.id, x);
  const outboundBecause = (x: string) => {
    const out: string[] = [];
    for (let c = outboundInfo.get(x); c; c = outboundInfo.get(c.via)) out.unshift(`${c.via} ${OUTBOUND_VERB[c.verb] ?? c.verb}`);
    return out.join(", which ") + ` ${x}`;
  };
  const dependsOf = outbound.flatMap((lvl, i) => lvl.map((x) => ({ depth: i + 1, id: x.id, type: ctx.node.get(x.id)?.type ?? "", ...nodeLayer(ctx, x.id), because: outboundBecause(x.id) })));
  const res = {
    piece: id,
    type: ctx.node.get(id)?.type ?? "",
    ...nodeLayer(ctx, id),
    // Of an endpoint, why the method that serves it is like that; of a file, everything it explains.
    ...(ix.structure.has(id) ? ((why) => (why.length ? { why } : {}))(whyIn(ix, id)) : whyOf(ix, [ix.walker.handler(id)].flatMap((h) => (h ? [key(h.file, h.symbol)] : [])))),
    // Counts up front, even if the lists come in pages: by piece type, by layer (those of code) and by depth.
    summary: piecesSummary(affected),
    features: affected.filter((a) => a.type === "feat"),
    ...(columnsOf(ctx, id) ? { columns: columnsOf(ctx, id) } : {}),
    ...humanContext(ctx, id, affected.map((a) => a.id)),
    ...(ix.touchTable.has(id) ? { touchedBy: ix.touchTable.get(id)!.map((t) => ({ verb: t.verb, who: t.key.includes("#") && !/#L\d/.test(t.key) ? cites(ix, t.key) : t.key, ev: t.evidence })) } : {}),
    technical: affected.filter((a) => a.type !== "feat"),
    dependsOn: dependsOf,
    notices: [...(affected.length ? [] : [`nothing depends on this piece in the graph${dependsOf.length ? "; `dependsOn` lists what affects it if it changes" : ""}`]), ...indexNotices(ix)],
    index: versions(ix),
  };
  return adjustList(res, ["why", "dependsOn", "technical", "touchedBy", "columns", "features"], p.budget_tokens);
}

// ------------------------------------------------------------------ risk of a change

export interface RiskParams {
  /** Unified diff (`git diff`): the touched files and lines come from there. */
  diff?: string;
  /** Touched files, without a diff: `path` or `repo:path` (the whole file counts). */
  files?: string[];
  /** Repo the diff's paths belong to; without this the path is searched in all the indexed repos. */
  repo?: string;
  depth?: number;
  budget_tokens?: number | null;
}

/** Files and new line ranges of a unified diff. A deleted file counts whole (empty range = all). */
export function diffFiles(diff: string): Array<{ path: string; ranges: Array<[number, number]> }> {
  const out: Array<{ path: string; ranges: Array<[number, number]> }> = [];
  let current: { path: string; ranges: Array<[number, number]> } | null = null;
  let old: string | null = null;
  for (const l of diff.split("\n")) {
    const a = /^--- (?:a\/)?(.+?)\s*$/.exec(l);
    if (a) {
      old = a[1] === "/dev/null" ? null : a[1]!;
      continue;
    }
    const b = /^\+\+\+ (?:b\/)?(.+?)\s*$/.exec(l);
    if (b) {
      const path = b[1] === "/dev/null" ? old : b[1]!;
      current = path ? { path: path, ranges: [] } : null;
      if (current) out.push(current);
      continue;
    }
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(l);
    if (h && current) {
      const from = Number(h[1]), n = h[2] === undefined ? 1 : Number(h[2]);
      // A block that only deletes (n = 0) touches the point where it was.
      current.ranges.push([Math.max(1, from), Math.max(1, from + Math.max(n, 1) - 1)]);
    }
  }
  return out;
}

/**
 * Upward from some symbols: who calls them and who names them, level by level, with the same rule for generic executors as
 * every other climb (dec. 259). `seen` includes the starting symbols; `cut`: there were more callers above `depth`.
 */
export function ascendFrom(ix: CodeIndex, starts: Iterable<string>, depth = Infinity): { seen: Set<string>; cut: boolean } {
  const origin = [...starts];
  const seen = new Set(origin);
  // Above a generic executor, only the callers that pass it the class it was reached through (dec. 259).
  let front: Array<{ k: string; r: AscentConstraint | null }> = origin.map((k) => ({ k, r: null })), cut = false;
  const expanded = new Set(origin.map((k) => `${k}|`));
  for (let level = 1; front.length; level++) {
    if (level > depth) { cut = true; break; }
    const sig: typeof front = [];
    for (const { k, r } of front) {
      for (const l of [...(ix.callers.get(k) ?? []), ...(ix.use.get(k) ?? [])]) {
        const s = ascendByCall(r, l as CallForAscent, keyClass(k));
        if (!s.follows) continue;
        seen.add(l.key);
        const e = `${l.key}|${ascentSignature(s.r)}`;
        if (!expanded.has(e)) { expanded.add(e); sig.push({ k: l.key, r: s.r }); }
      }
    }
    front = sig;
  }
  return { seen, cut };
}

/**
 * Risk of a change: from the touched lines to the symbols, from there upward to who calls them, and from there to the
 * endpoints, screens, features, tables, other repos and teams reached. `level` measures reach (how much is
 * affected and how far), not the probability that the change is wrong; `reasons` says where it comes from.
 */
export function risk(ctx: Context, p: RiskParams) {
  const ix = index(ctx);
  const depth = p.depth ?? Infinity;
  if (depth !== Infinity && (!Number.isInteger(depth) || depth < 1)) throw new QueryError("invalid_parameter", "depth must be a positive integer");
  const entries = [...(p.diff ? diffFiles(p.diff) : []), ...(p.files ?? []).map((path) => ({ path: path, ranges: [] as Array<[number, number]> }))];
  if (!entries.length) throw new QueryError("invalid_parameter", "risk needs a diff or a list of files");
  if (p.repo !== undefined && ctx.node.get(p.repo)?.type !== "repo") throw new QueryError("unknown_node", `no such repo: ${p.repo}`);

  const all = [...ix.structure.keys()];
  const outside: string[] = [], ambiguous: string[] = [];
  const touched = new Set<string>(), named = new Set<string>(), files = new Set<string>(), withoutSymbol: string[] = [], touchedInvocable: string[] = [];
  for (const e of entries) {
    const exact = ix.structure.has(e.path) ? [e.path] : p.repo ? (ix.structure.has(`${p.repo}:${e.path}`) ? [`${p.repo}:${e.path}`] : []) : all.filter((k) => k.endsWith(`:${e.path}`));
    if (!exact.length) { outside.push(e.path); continue; }
    if (exact.length > 1) ambiguous.push(e.path);
    for (const file of exact) {
      files.add(file);
      const inside = touchedSymbols(ix.structure.get(file)!.symbols, e.ranges);
      if (!inside.length) withoutSymbol.push(file);
      for (const s of inside) {
        touched.add(key(file, s.name));
        if (!INVOCABLE.has(s.type)) named.add(key(file, s.name));
        else touchedInvocable.push(key(file, s.name));
      }
    }
  }

  // Upward: who calls what was touched and who names a touched type or constant.
  const { seen, cut } = ascendFrom(ix, touched, depth);
  // Direct uses of each touched type or constant; those nobody names say why.
  const uses: string[] = [], withoutUses: string[] = [], withoutRegistry = new Set<string>();
  for (const k of [...named].sort(cmp)) {
    const useSites = ix.use.get(k) ?? [];
    for (const u of [...useSites].sort((a, b) => cmp(a.key, b.key))) uses.push(`${parts(k).symbol} ← ${cites(ix, u.key, u.line)}`);
    if (useSites.length) continue;
    const repo = k.slice(0, k.indexOf(":"));
    if (ix.noReferences.has(repo)) withoutRegistry.add(repo);
    else withoutUses.push(parts(k).symbol);
  }
  const reached = [...seen].sort(cmp);
  const endpoints = [...new Set(reached.flatMap((k) => ix.handler.get(k) ?? []))].sort(cmp);
  // Screens: those that draw a reached component and those that call a reached endpoint.
  const screens = new Set<string>();
  for (const n of ctx.graph.nodes) {
    if (n.type !== "screen") continue;
    if (screenRoots(n.attributes as { components?: string[] }).some((c) => seen.has(c))) screens.add(n.id);
  }
  for (const e of ctx.graph.edges) if (e.verb === "calls" && e.endpoint && endpoints.includes(e.endpoint) && ctx.node.get(e.from)?.type === "screen") screens.add(e.from);
  const feats = new Set<string>();
  for (const a of files) for (const f of owners(ix, a)) feats.add(f);
  for (const k of reached) for (const f of owners(ix, parts(k).file)) feats.add(f);
  for (const e of ctx.graph.edges) if (e.verb === "implements" && (endpoints.includes(e.from) || screens.has(e.from)) && ctx.node.get(e.to)?.type === "feat") feats.add(e.to);
  // Tables: those directly touched by the changed symbols.
  const tables = new Map<string, Set<string>>();
  for (const [table, who] of ix.touchTable) for (const q of who) if (touched.has(q.key)) tables.set(table, (tables.get(table) ?? new Set()).add(q.verb));
  const repoOf = (k: string) => k.slice(0, k.indexOf(":"));
  const own = new Set([...files].map(repoOf));
  const othersRepos = [...new Set(endpoints.flatMap((ep) => (ix.endpointCall.get(ep) ?? []).map((l) => repoOf(l.key))))].filter((r) => !own.has(r)).sort(cmp);
  const human = humanContext(ctx, "", [...feats, ...endpoints, ...tables.keys(), ...[...feats].flatMap((f) => (ctx.incoming.get(f) ?? []).filter((e) => e.verb === "implements" && ctx.node.get(e.from)?.type === "svc").map((e) => e.from))]);

  const writes = [...tables.entries()].filter(([, v]) => v.has("writes_to")).map(([t]) => t).sort(cmp);
  const reasons = [
    ...(othersRepos.length ? [`consumed over HTTP by other repos: ${othersRepos.join(", ")}`] : []),
    ...(feats.size >= 3 ? [`reaches ${feats.size} features`] : []),
    ...(writes.length ? [`changes code that writes to ${writes.join(", ")}`] : []),
    ...(endpoints.length ? [`reaches ${endpoints.length} endpoint${endpoints.length > 1 ? "s" : ""}`] : []),
    ...(screens.size ? [`reaches ${screens.size} screen${screens.size > 1 ? "s" : ""}`] : []),
    ...(feats.size > 0 && feats.size < 3 ? [`reaches ${feats.size} feature${feats.size > 1 ? "s" : ""}`] : []),
  ];
  // What nobody in the indexed code calls (H3, dec. 301): the framework invokes it or it is dead code, and from here it
  // is not known which. Its reach is unknown, so the risk is never "low" just because nobody is seen above.
  const withoutCaller = withoutKnownCaller(ix, touchedInvocable);
  if (withoutCaller.length) reasons.push(`${withoutCaller.length} changed ${withoutCaller.length === 1 ? "function has" : "functions have"} no known caller (code the framework invokes, or dead code): its reach is unknown`);
  const seenLevel = othersRepos.length || feats.size >= 3 || writes.length ? "high" : endpoints.length || screens.size || feats.size === 2 ? "medium" : "low";
  const finalLevel = seenLevel === "low" && withoutCaller.length ? "medium" : seenLevel;
  const res = {
    level: finalLevel,
    reasons: reasons,
    ...(withoutCaller.length ? { noKnownCaller: withoutCaller.map((k) => cites(ix, k)) } : {}),
    changes: [...touched].sort(cmp).map((k) => cites(ix, k)),
    features: [...feats].sort(cmp),
    endpoints,
    screens: [...screens].sort(cmp),
    tables: [...tables.entries()].sort((a, b) => cmp(a[0], b[0])).map(([t, v]) => `${[...v].sort(cmp).join(" y ")} ${t}`),
    otherRepos: othersRepos,
    ...human,
    uses: uses,
    callers: reached.filter((k) => !touched.has(k)).map((k) => cites(ix, k)),
    notices: [
      ...(outside.length ? [`files outside the index (their reach could not be measured): ${outside.join(", ")}`] : []),
      ...(ambiguous.length ? [`path in several repos, all were taken (pass repo): ${ambiguous.join(", ")}`] : []),
      ...(withoutSymbol.length ? [`changes outside any symbol (imports, loose top-level code, configuration): ${[...new Set(withoutSymbol)].sort(cmp).join(", ")}`] : []),
      ...(withoutUses.length ? [`types or constants no indexed symbol names (if used, it is outside the analyzed code: another repo, templates, text or reflection): ${withoutUses.join(", ")}`] : []),
      ...(withoutRegistry.size ? [`the index of ${[...withoutRegistry].sort(cmp).join(", ")} does not record who uses types and constants (indexed before they were recorded, or its parser does not follow them): run \`flowbrain index\` and \`flowbrain compile\` to follow them`] : []),
      ...(cut ? [`there are more callers above depth ${depth}`] : []),
      ...(withoutCaller.length ? [callerWithoutNotice(withoutCaller.map((k) => parts(k).symbol))] : []),
      ...withoutResolveWithName(ix, [...touched]),
      ...indexNotices(ix),
    ],
    index: versions(ix),
  };
  return adjustList(res, ["callers", "uses", "changes", "screens", "endpoints"], p.budget_tokens);
}

const INVOCABLE = new Set(["method", "function"]);

/**
 * Functions or methods with no known caller (H3, dec. 301): nobody in the indexed code calls them, they serve no endpoint
 * or entry (queue, cron, event, command) and wrap no endpoint. The framework invokes them (a listener or
 * subscriber, a message handler, a console command, a lifecycle hook, a method of a framework
 * interface) or they are dead code: the index cannot say which.
 */
function withoutKnownCaller(ix: CodeIndex, keys: string[]): string[] {
  return [...new Set(keys)]
    .filter((k) => !(ix.callers.get(k)?.length) && !(ix.handler.get(k)?.length) && !wrapperEntries(ix, [k]).length)
    .sort(cmp);
}
const callerWithoutNotice = (symbols: string[]) =>
  `no known caller for ${symbols.join(", ")}: nothing in the indexed code calls it and it serves no endpoint or entry. If the framework invokes it (an event listener or subscriber, a message or command handler, a console command, a lifecycle hook, a method of a framework interface), what it affects is not visible here: check how it is registered (configuration, attributes or decorators, the container) before assuming a change is safe. If nothing registers it, it is dead code`;

/** Symbols that are followed by their uses (`references`), not by their calls. */
const NAMEABLE = new Set(["type", "interface", "enum", "constant", "class", "object"]);
/** Classes and objects contain methods: they count only if the change falls on a line of theirs that is not a method's. */
const CONTAINERS = new Set(["class", "object"]);

/**
 * Symbols the ranges touch (empty = the whole file): functions and methods; types, interfaces, enums and
 * constants; and a class or an object if the change falls outside its methods (a property, a decorator, the signature).
 */
export function touchedSymbols<S extends { name: string; type: string; line: number; end?: number | undefined }>(symbols: S[], ranges: Array<[number, number]>): S[] {
  const followed = symbols.filter((s) => INVOCABLE.has(s.type) || NAMEABLE.has(s.type));
  if (!ranges.length) return followed;
  const crosses = (s: S, a: number, b: number) => s.line <= b && a <= (s.end ?? s.line);
  return followed.filter((s) =>
    ranges.some(([a, b]) => {
      if (!crosses(s, a, b)) return false;
      if (!CONTAINERS.has(s.type)) return true;
      const methods = symbols.filter((m) => INVOCABLE.has(m.type) && m.name.startsWith(`${s.name}.`));
      for (let l = Math.max(a, s.line); l <= Math.min(b, s.end ?? s.line); l++) if (!methods.some((m) => m.line <= l && l <= (m.end ?? m.line))) return true;
      return false;
    }),
  );
}

// ------------------------------------------------------------------ contract drift

/**
 * How drift is fixed, said for the model (dec. 232): used by the guide of the server's "drift" request and the
 * .md the viewer downloads, so that they say the same. Never a destructive change: what could be deleted goes to a note.
 */
export const DRIFT_RULES = [
  "**Never make a destructive change.** Do not delete endpoints, routes, handlers, files or tests, and do not remove fields from a contract. When something looks removable, propose it in the note and leave it as it is.",
  "Open the code at the evidence (`repo:path#Ln`) before deciding, and only change what the code confirms. What you cannot determine stays as it is: say why.",
  "Declarations go in the brain's `calls.yaml`; proposals go in the brain's `_drafts/drift-notes.md`, one section per item (the call or endpoint, what you checked, your proposal). Keep what is already there.",
  "Do not open real environment files (`.env` and similar).",
];
export const HOW_TO_RESOLVE_DRIFT: Readonly<Record<"noEndpoint" | "disputed" | "noCalls" | "fields", string>> = {
  noEndpoint: "Open the call. If its path or method is wrong, fix the call so it reaches the endpoint that exists (the problem names one with another method when there is one). If the call is right and the index could not link it (a URL built at runtime, a base that goes to another service), declare its real destination in the brain's `calls.yaml`, section `http`: `{ from: \"repo:path#Symbol\", line: N, method: \"GET\", path: \"/path/{id}\", base: \"<url base>\", origin: \"model\" }`. If it goes to an external service or to one that is not indexed, change nothing: say so.",
  disputed: "It matches more than one endpoint and was linked to none. Open the call, find which service its base URL goes to, and declare it in the brain's `calls.yaml` (section `http`, with its `base`), or fix the call if it is ambiguous by mistake.",
  noCalls: "Look for who uses it (`flowbrain search`, `flowbrain flow`, a search in the repos): another client, a job, a webhook, an external consumer. If a call in an indexed repo uses it and the index missed it, declare that call in `calls.yaml` (section `http`). If it is used from outside (a webhook, a partner, an app that is not indexed), change nothing and write it in the note, so the person marks it «Unused on purpose» in the viewer. If nothing uses it, propose deleting it in the note with what you checked. Never delete it.",
  fields: "Align the side that is wrong. Usually it is the client: send the required fields, stop sending what the back end does not declare, read the response fields that exist. If the contract is the stale side, add to the declared type what the code already sends or returns (never remove a field); if it is in a repo you cannot change, propose the change in the note.",
};
export const DRIFT_CLOSING = [
  "Run `flowbrain brains apply <brain>` so the index sees what you changed, and `flowbrain drift` to check that the problems are gone.",
  "Report briefly what you fixed and where, what you declared, what went to the note, and what you left and why.",
];

export interface DriftParams {
  /** Service to review; without this, all of them. */
  node?: string;
  /** With several brains: what this brain calls in others and what others call in it. Without this, drift looks only at this brain. */
  cross?: CrossDrift;
  /**
   * The brain's marks (`not-product.yaml`): an endpoint marked `unused` (nobody calls it on purpose, dec. 232) does not
   * appear among those nobody calls; it goes apart, in `intentionallyUnused`. Without this, the context's.
   */
  notProduct?: readonly NotProductMark[];
  /** Calls to services outside the project (`externalCalls`), by their evidence: they are not drift. */
  external?: ExternalCalls | undefined;
  budget_tokens?: number | null;
}

/** The calls that go outside the project, by their evidence: which service each one goes to (dec. 374). */
export type ExternalCalls = ReadonlyMap<string, External>;
export function externalCalls(ctx: Context, brain: string, externals: readonly External[]): ExternalCalls {
  const out = new Map<string, External>();
  if (externals.some((x) => x.of.brain === brain)) for (const l of ctx.code?.pendingCalls ?? []) {
    const x = l.call ? externalOf(externals, brain, l.from, l.call) : null;
    if (x) out.set(l.evidence, x);
  }
  return out;
}

/** What a person answered about the calls of a brain: the ones to an external service, and any other answer, by evidence. */
export function answeredCalls(ctx: Context, brain: string, registry: { external: readonly External[]; said: readonly SaidOfBase[] }): { external: ExternalCalls; said: ReadonlyMap<string, string> } {
  const external = externalCalls(ctx, brain, registry.external), said = new Map<string, string>();
  for (const l of registry.said.some((x) => x.of.brain === brain) ? ctx.code?.pendingCalls ?? [] : []) {
    const x = l.call && !external.has(l.evidence) ? registry.said.find((y) => y.of.brain === brain && y.of.svc === l.from && y.base === l.call!.base) : undefined;
    if (x) said.set(l.evidence, x.answer);
  }
  return { external, said };
}

/** Who uses a symbol, according to the index: who calls or names it, and which endpoints and screens end up there. */
export interface UsedBy {
  /** Who calls or names it directly, as symbol keys (`repo:path#Name`); the tests apart. */
  callers: string[];
  tests: string[];
  endpoints: string[];
  screens: string[];
}
const usedByEntries = new WeakMap<Context, UsedByEntry>();
export function usedBySymbol(ctx: Context, symbol: string): UsedBy {
  const ix = index(ctx);
  let e = usedByEntries.get(ctx);
  if (!e) {
    const screensOf = new Map<string, string[]>(), add = (k: string, id: string) => void (screensOf.get(k) ?? screensOf.set(k, []).get(k)!).push(id);
    for (const n of ctx.graph.nodes) if (n.type === "screen") for (const c of screenRoots(n.attributes as { components?: string[] })) add(c, n.id);
    for (const x of ctx.graph.edges) if (x.verb === "calls" && x.endpoint && ctx.node.get(x.from)?.type === "screen") add(x.endpoint, x.from);
    const code = codeImpactEntry(ctx, ix);
    e = { ascends: code.ascends, class: code.class, handles: (k) => ix.handler.get(k) ?? [], screensOf: (k) => screensOf.get(k) ?? [] };
    usedByEntries.set(ctx, e);
  }
  // The ways down are for the viewer: here, `walk` and `traceability` give them whole.
  const { routes: _, ...used } = usedBy(symbol, e);
  return used;
}

/** What crosses brains, seen from one: it comes from the registry's crossings (the same rule as `impact` and `connections`). */
export interface CrossDrift {
  /** Brains with active communication with this one. */
  neighbors: string[];
  /** Calls of this brain that an endpoint of another serves, by their evidence. */
  outgoing: Map<string, { brain: string; endpoint: string; unconfirmed?: true }>;
  /** Endpoints of this brain that another calls: who (`brain/service`). */
  incoming: Map<string, Set<string>>;
  /** Calls that match endpoints of more than one brain and were joined to none, by their evidence. */
  disputed: Map<string, string[]>;
  /** Calls the registry declares internal to the service itself, by their evidence: they are not drift. */
  internal?: Set<string>;
  /** Contract of an endpoint of another brain (the one serving an outgoing call): to compare fields. */
  contractOf?: (brain: string, endpoint: string) => EndpointContract | null;
}

/** What an endpoint declares: the body, query and response types, and the shapes its contract knows. */
export interface EndpointContract {
  ev: string;
  request: string | null;
  response: string | null;
  query: string | null;
  types: Record<string, Record<string, string>>;
}

/** The contract of an endpoint of this brain (`null` if it does not exist). */
export function endpointContract(ctx: Context, endpoint: string): EndpointContract | null {
  const n = ctx.node.get(endpoint);
  if (n?.type !== "endpoint") return null;
  const a = n.attributes as { evidence?: string; request?: string | null; response?: string | null; query?: string | null };
  return { ev: String(a.evidence ?? ""), request: a.request ?? null, response: a.response ?? null, query: a.query ?? null, types: ctx.contracts.get(endpoint.slice(0, endpoint.indexOf(":")))?.types ?? {} };
}

type Fields = Map<string, { optional: boolean; type: string }>;

/** Fields of a shape: the key with `?` or the type with `undefined` mark an optional field. */
function shapeFields(f: Record<string, string>): Fields {
  const out: Fields = new Map();
  for (const [k, t] of Object.entries(f)) {
    const name = k.endsWith("?") ? k.slice(0, -1) : k;
    out.set(name, { optional: k.endsWith("?") || /(^|\|)\s*undefined\s*(\||$)/.test(t), type: t });
  }
  return out;
}

/**
 * The fields of a type declared by the back, with the shapes of its contract. A union (`A | B`) joins the fields of
 * all its parts (optional the one missing in any). Without a shape for some part, or if it is an array, it is not compared.
 */
function backFields(name: string, types: Record<string, Record<string, string>>): Fields | { reason: string } {
  const parts = name.split(" | ").map((x) => x.trim()).filter((x) => x && x !== "null" && x !== "undefined");
  if (!parts.length) return { reason: `the back end declares \`${name}\`, without fields` };
  if (parts.some((x) => x.endsWith("[]"))) return { reason: `the back end declares an array (\`${name}\`): only objects are compared` };
  const without = parts.filter((x) => !types[x]);
  if (without.length) return { reason: `the back end declares \`${without.join(" | ")}\` and the contract does not have its shape` };
  // An empty shape is a type of free keys (`Record<string, …>`, an associative array): it accepts any field.
  if (parts.every((x) => !Object.keys(types[x]!).length)) return { reason: `the back end declares \`${name}\`, with no declared fields (accepts any)` };
  const out: Fields = new Map();
  const seen = new Map<string, number>();
  for (const x of parts)
    for (const [k, v] of shapeFields(types[x]!)) {
      seen.set(k, (seen.get(k) ?? 0) + 1);
      const existing = out.get(k);
      out.set(k, { optional: (existing?.optional ?? false) || v.optional, type: existing?.type ?? v.type });
    }
  for (const [k, n] of seen) if (n < parts.length) out.get(k)!.optional = true;
  return out;
}

/** Name without separators or capitals: `player_id` and `playerId` look alike. */
const compact = (k: string) => k.replace(/[_-]/g, "").toLowerCase();

/** What a call sends (or passes by query) against what the back declares it receives. */
function compareEntry(front: Fields, back: Fields) {
  const extra = [...front.keys()].filter((k) => !back.has(k));
  const missing = [...back.entries()].filter(([k, v]) => !v.optional && !front.has(k)).map(([k]) => k);
  const similar: string[] = [];
  for (const k of [...extra]) {
    const b = [...back.keys()].find((x) => !front.has(x) && compact(x) === compact(k));
    if (!b) continue;
    similar.push(`${k} ↔ ${b}`);
    extra.splice(extra.indexOf(k), 1);
    if (missing.includes(b)) missing.splice(missing.indexOf(b), 1);
  }
  // Sent as optional and required by the back: it may be missing.
  const canBeMissing = [...back.entries()].filter(([k, v]) => !v.optional && front.get(k)?.optional).map(([k]) => k);
  return { extra: extra.sort(cmp), missing: missing.sort(cmp), mayBeMissing: canBeMissing.sort(cmp), similar: similar.sort(cmp) };
}

/** What a call expects from the response against what the back declares it returns. */
function compareResponse(front: Fields, back: Fields) {
  const missing = [...front.keys()].filter((k) => !back.has(k));
  const similar: string[] = [];
  const remain = missing.filter((k) => {
    const b = [...back.keys()].find((x) => !front.has(x) && compact(x) === compact(k));
    if (b) similar.push(`${k} ↔ ${b}`);
    return !b;
  });
  return {
    missing: remain.filter((k) => !front.get(k)!.optional).sort(cmp),
    optionalButMissing: remain.filter((k) => front.get(k)!.optional).sort(cmp),
    similar: similar.sort(cmp),
  };
}

type ComparedSide = "body" | "query" | "response";

/**
 * Compares, field by field, a call joined to an endpoint with what the endpoint declares. Each side (body, query,
 * response) is comparable only if both have a shape: if not, it says why, without counting it as a match.
 */
function compareCall(k: CallFields | undefined, c: EndpointContract, method: string) {
  const differences: Record<string, unknown> = {};
  const notComparable: Array<{ side: ComparedSide; reason: string; type?: string }> = [];
  let compared = 0;
  const withBody = !["GET", "DELETE", "HEAD", "OPTIONS"].includes(method);
  const entry = (side: "body" | "query", front: CallSide | undefined, back: string | null) => {
    if (!front && !back) return;
    if (side === "body" && !front && !withBody) return;
    // It sends nothing and the back declares nothing: there is nothing to compare.
    if (!back && front?.shape && !Object.keys(front.shape).length) return;
    if (!front) return void notComparable.push({ side: side, reason: side === "body" ? "unknown body sent by the call" : "unknown query sent by the call" });
    if (!front.shape) return void notComparable.push({ side: side, reason: "the call sends a type with no fields to compare", type: front.type });
    if (!back) return void notComparable.push({ side: side, reason: side === "body" ? "the back end does not declare the body type" : "the back end does not declare the query type" });
    const b = backFields(back, c.types);
    if ("reason" in b) return void notComparable.push({ side: side, reason: b.reason.replace(/`[^`]*`/, "a type"), type: back });
    compared++;
    const r = compareEntry(shapeFields(front.shape), b);
    if (r.extra.length || r.missing.length || r.mayBeMissing.length || r.similar.length)
      differences[side] = {
        front: front.type,
        back,
        ...(r.extra.length ? { sentButUndeclared: r.extra } : {}),
        ...(r.missing.length ? { requiredButNotSent: r.missing } : {}),
        ...(r.mayBeMissing.length ? { optionalButRequiredByBackend: r.mayBeMissing } : {}),
        ...(r.similar.length ? { differentName: r.similar } : {}),
      };
  };
  entry("body", k?.sends, withBody || k?.sends ? c.request : null);
  entry("query", k?.query, c.query);
  const f = k?.expects;
  if (!f) notComparable.push({ side: "response", reason: "the call does not type the response" });
  else if (!f.shape) notComparable.push({ side: "response", reason: "the call expects a type with no fields to compare", type: f.type });
  else if (!c.response) notComparable.push({ side: "response", reason: "the back end does not declare the response type" });
  else {
    const b = backFields(c.response, c.types);
    if ("reason" in b) notComparable.push({ side: "response", reason: b.reason.replace(/`[^`]*`/, "a type"), type: c.response });
    else {
      compared++;
      const r = compareResponse(shapeFields(f.shape), b);
      if (r.missing.length || r.optionalButMissing.length || r.similar.length)
        differences["response"] = {
          front: f.type,
          back: c.response,
          ...(r.missing.length ? { expectedButMissing: r.missing } : {}),
          ...(r.optionalButMissing.length ? { optionalButMissing: r.optionalButMissing } : {}),
          ...(r.similar.length ? { differentName: r.similar } : {}),
        };
    }
  }
  return { differences: differences, notComparable: notComparable, compared: compared };
}

/**
 * Drift between what is called and what is served: calls to paths that no known endpoint serves (or that
 * exist with another method), calls that match several endpoints, and endpoints nobody calls. The last only
 * says something if the service's consumers are indexed: that is why it reports how many each service has.
 *
 * With one brain per repo, almost everything crosses: a front's calls are served by another brain, and a
 * back's endpoints are called by another. With `cross`, a call served in another brain no longer appears as "without endpoint" (only
 * the one nobody serves stays), and an endpoint another brain calls no longer appears as "without calls".
 */
export function drift(ctx: Context, p: DriftParams) {
  const ix = index(ctx);
  if (p.node !== undefined && ctx.node.get(p.node)?.type !== "svc") throw new QueryError("unknown_node", `no such service: ${p.node}`);
  const endpoints = ctx.graph.nodes.filter((n) => n.type === "endpoint");
  const svcOf = (ep: string) => ep.slice(0, ep.indexOf(":"));
  const x = p.cross;
  const called = new Set([...ctx.graph.edges.filter((e) => e.verb === "calls" && e.endpoint && e.status !== "deprecated").map((e) => e.endpoint!), ...(x?.incoming.keys() ?? [])]);
  // Consumers of each service: other services or screens that call some endpoint of it.
  const consumers = new Map<string, Set<string>>();
  for (const e of ctx.graph.edges) {
    if (e.verb !== "calls" || !e.endpoint || e.from === e.to) continue;
    const who = ctx.node.get(e.from);
    if (who?.type === "svc") consumers.set(e.to, (consumers.get(e.to) ?? new Set()).add(e.from));
  }
  for (const [ep, who] of x?.incoming ?? []) for (const q of who) consumers.set(svcOf(ep), (consumers.get(svcOf(ep)) ?? new Set()).add(q));
  const svcs = (p.node ? [p.node] : [...new Set(endpoints.map((n) => svcOf(n.id)))]).sort(cmp);
  // Nobody calls a scheduled task: its schedule triggers it.
  const scheduled = endpoints.filter((n) => svcs.includes(svcOf(n.id)) && NO_CALLER.has(String(n.attributes["method"]))).length;
  // What a person marked as intentionally unused: it leaves the list and is stated apart, with its evidence.
  const onPurpose = new Set((p.notProduct ?? ctx.notProduct ?? []).filter((m) => isEndpointMark(m)).map((m) => m.entry));
  // nobodyCallsIt: without the mark it would appear among those nobody calls (when the mark is removed, it returns to the list).
  const withoutUse = endpoints
    .filter((n) => svcs.includes(svcOf(n.id)) && onPurpose.has(n.id))
    .map((n) => ({ endpoint: n.id, ev: String(n.attributes["evidence"] ?? ""), nobodyCallsIt: !NO_CALLER.has(String(n.attributes["method"])) && !called.has(n.id) && (consumers.get(svcOf(n.id))?.size ?? 0) > 0 }));
  const withoutCalls = endpoints
    .filter((n) => svcs.includes(svcOf(n.id)) && !NO_CALLER.has(String(n.attributes["method"])) && !called.has(n.id) && !onPurpose.has(n.id) && (consumers.get(svcOf(n.id))?.size ?? 0) > 0)
    .map((n) => ({ endpoint: n.id, ev: String(n.attributes["evidence"] ?? "") }));
  const pathOf = (ref: string) => /^(\w+) (?:\$\{[^}]*\})?(\/\S*)$/.exec(ref);
  const pending = ix.pendingCalls.filter((l) => !p.node || l.from === p.node || endpoints.some((n) => svcOf(n.id) === p.node && l.reason.includes(String(n.attributes["path"]))));
  // Those served by another brain, by brain, with an example of each.
  const outside = new Map<string, { calls: number; unconfirmed: number; endpoints: Set<string>; examples: Array<{ call: string; endpoint: string; ev: string; unconfirmed?: true }> }>();
  for (const l of pending) {
    const d = x?.outgoing.get(l.evidence);
    if (!d) continue;
    const v = outside.get(d.brain) ?? outside.set(d.brain, { calls: 0, unconfirmed: 0, endpoints: new Set(), examples: [] }).get(d.brain)!;
    v.calls++;
    if (d.unconfirmed) v.unconfirmed++;
    if (!v.endpoints.has(d.endpoint) && v.examples.length < 5) v.examples.push({ call: l.reference, endpoint: d.endpoint, ev: l.evidence, ...(d.unconfirmed ? { unconfirmed: true as const } : {}) });
    v.endpoints.add(d.endpoint);
  }
  const disputed = pending.filter((l) => x?.disputed.has(l.evidence)).map((l) => ({ from: l.from, call: l.reference, ev: l.evidence, candidates: x!.disputed.get(l.evidence)! }));
  const withoutEndpoint = pending
    .filter((l) => (l.reason.startsWith("dynamic base and no known endpoint") || l.reason.startsWith("no known endpoint matches") || l.reason.endsWith("matches only ignoring case") || l.reason.startsWith("endpoint no longer in the contract")) && !x?.outgoing.has(l.evidence) && !x?.disputed.has(l.evidence) && !x?.internal?.has(l.evidence) && !p.external?.has(l.evidence))
    .map((l) => {
      const m = pathOf(l.reference);
      const others = m ? endpoints.filter((n) => pathMatches(String(n.attributes["path"]), normalizePath(m[2]!)) && n.attributes["method"] !== m[1]).map((n) => n.id).sort(cmp) : [];
      return { from: l.from, call: l.reference, ev: l.evidence, ...(others.length ? { existsWithOtherMethod: others } : {}) };
    });
  const ambiguous = pending.filter((l) => l.reason === "several endpoints match").map((l) => ({ from: l.from, call: l.reference, ev: l.evidence, candidates: l.candidates }));
  const withoutAnalyze = pending.filter((l) => l.reason === "URL without a recognizable path" && !p.external?.has(l.evidence)).length;
  const outsideProject = new Map<External, { calls: number; evs: string[] }>();
  for (const l of pending) {
    const e = p.external?.get(l.evidence);
    if (!e) continue;
    const v = outsideProject.get(e) ?? outsideProject.set(e, { calls: 0, evs: [] }).get(e)!;
    v.calls++;
    v.evs.push(l.evidence);
  }
  const fields = compareFields(ctx, ix, p.node, pending, x);
  const res = {
    ...(p.node ? { node: p.node } : {}),
    callsWithoutEndpoint: withoutEndpoint,
    ...(x
      ? {
          connectedTo: x.neighbors,
          handledInOtherBrains: [...outside.entries()].sort(([a], [b]) => cmp(a, b)).map(([brain, v]) => ({ brain: brain, calls: v.calls, ...(v.unconfirmed ? { unconfirmed: v.unconfirmed } : {}), endpoints: v.endpoints.size, examples: v.examples })),
          ...(disputed.length ? { disputedAcrossBrains: disputed } : {}),
          ...(x.internal?.size ? { serviceInternal: pending.filter((l) => x.internal!.has(l.evidence)).length } : {}),
        }
      : {}),
    ...(outsideProject.size ? { externalServices: [...outsideProject].map(([e, v]) => ({ from: e.of.svc, base: e.by, ...(e.note ? { what: e.note } : {}), calls: v.calls, ev: v.evs })) } : {}),
    ambiguousCalls: ambiguous,
    endpointsWithoutDetectedCalls: withoutCalls,
    ...(withoutUse.length ? { intentionallyUnused: withoutUse } : {}),
    fields: fields.summary,
    mismatchedFields: fields.differ,
    indexedConsumers: Object.fromEntries(svcs.map((s) => [s, [...(consumers.get(s) ?? [])].sort(cmp)])),
    notices: [
      ...svcs.filter((s) => !(consumers.get(s)?.size ?? 0)).map((s) => `${s} has no indexed consumers${x?.neighbors.length ? ` (neither here nor in ${x.neighbors.join(", ")})` : ""}: it is not possible to say which of its endpoints are unused`),
      ...(x && !x.neighbors.length ? ["this brain has no active communication with any other: what it calls outside shows up as without endpoint (flowbrain brains shows it)"] : []),
      ...(x && withoutEndpoint.length ? [`calls without endpoint are served neither by this brain nor by ${x.neighbors.join(", ") || "any other"}: either the path no longer exists, or the service that serves it is not indexed or not connected`] : []),
      ...(disputed.length ? [`${disputed.length} calls match endpoints of more than one brain: declare which service each URL base goes to (flowbrain evidence lists them)`] : []),
      ...(withoutUse.length ? [`${withoutUse.length} ${withoutUse.length === 1 ? "endpoint is" : "endpoints are"} not counted among the uncalled endpoints because a person marked ${withoutUse.length === 1 ? "it" : "them"} as unused on purpose (reason unused in the brain's not-product.yaml); see \`intentionallyUnused\`. Remove the entry (or use «Undo» in the viewer) to list ${withoutUse.length === 1 ? "it" : "them"} again`] : []),
      ...(scheduled ? [`${scheduled} ${scheduled === 1 ? "entry triggered by a schedule, a queue, an event or the console (CRON, QUEUE, EVENT, COMMAND) is" : "entries triggered by a schedule, a queue, an event or the console (CRON, QUEUE, EVENT, COMMAND) are"} not counted among the uncalled endpoints: nobody calls them over HTTP`] : []),
      ...(withoutAnalyze ? [`${withoutAnalyze} calls with a URL built at runtime could not be analyzed: one of them may be the caller of an endpoint listed as uncalled`] : []),
      ...fields.notices,
      ...indexNotices(ix),
    ],
    index: versions(ix),
  };
  return adjustList(res, ["mismatchedFields", "endpointsWithoutDetectedCalls", "ambiguousCalls", ...(disputed.length ? (["disputedAcrossBrains"] as never[]) : []), "callsWithoutEndpoint"], p.budget_tokens);
}

/**
 * Fields of each call joined to an endpoint (in this brain, or in another with `cross.contractOf`) against what the
 * endpoint declares: what is sent in excess, what is required and not sent, and what is expected from the response and does not come.
 * What cannot be compared (a side without a type or without a shape) is counted by reason, never as a match.
 */
function compareFields(ctx: Context, ix: CodeIndex, node: string | undefined, pending: CodeIndex["pendingCalls"], x: CrossDrift | undefined) {
  const svcOf = (ep: string) => ep.slice(0, ep.indexOf(":"));
  const joined: Array<{ call: string; ev: string; endpoint: string; brain?: string; contract: EndpointContract | null }> = [];
  for (const u of ix.joinedCalls) {
    if (node && u.from !== node && svcOf(u.endpoint) !== node) continue;
    const a = ctx.node.get(u.endpoint)?.attributes as { method?: string; path?: string } | undefined;
    joined.push({ call: `${a?.method ?? ""} ${a?.path ?? ""}`.trim(), ev: u.evidence, endpoint: u.endpoint, contract: endpointContract(ctx, u.endpoint) });
  }
  for (const l of pending) {
    const d = x?.outgoing.get(l.evidence);
    if (d) joined.push({ call: l.reference, ev: l.evidence, endpoint: d.endpoint, brain: d.brain, contract: x?.contractOf?.(d.brain, d.endpoint) ?? null });
  }
  const differ: Array<Record<string, unknown>> = [];
  const reasons = new Map<string, { side: ComparedSide; reason: string; calls: number; types: Set<string>; examples: Array<{ call: string; ev: string }> }>();
  let compared = 0;
  let equal = 0;
  let sameRouter = 0;
  let grpc = 0;
  const annotate = (side: ComparedSide, reason: string, type: string | undefined, u: (typeof joined)[number]) => {
    const k = `${side}\u0000${reason}`;
    const v = reasons.get(k) ?? reasons.set(k, { side: side, reason: reason, calls: 0, types: new Set(), examples: [] }).get(k)!;
    v.calls++;
    if (type) v.types.add(type);
    if (v.examples.length < 3) v.examples.push({ call: u.call, ev: u.ev });
  };
  for (const u of joined) {
    if (!u.contract) {
      annotate("response", u.brain ? `the endpoint contract in ${u.brain} was not loaded` : "the endpoint has no contract", undefined, u);
      continue;
    }
    const method = /^(\w+)/.exec(u.endpoint.slice(u.endpoint.indexOf(":") + 1))?.[1] ?? "";
    // An rpc sends and receives messages of the `.proto`: the index does not read the fields of the client's call.
    if (method === "GRPC") {
      grpc++;
      continue;
    }
    const sent = fieldsOfCall(ix.callFields, u.ev, u.endpoint);
    // tRPC: the client is typed with the server's own router. There are not two contracts to compare.
    if (sent?.router) {
      sameRouter++;
      continue;
    }
    const r = compareCall(sent, u.contract, method);
    for (const n of r.notComparable) annotate(n.side, n.reason, n.type, u);
    if (!r.compared) continue;
    compared++;
    if (!Object.keys(r.differences).length) equal++;
    else differ.push({ call: u.call, ev: u.ev, endpoint: u.endpoint, ...(u.brain ? { brain: u.brain } : {}), evEndpoint: u.contract.ev, ...r.differences });
  }
  // First what breaks: required fields not sent and expected fields that do not come.
  const severe = (d: Record<string, unknown>) =>
    (((d["body"] as { requiredButNotSent?: string[] } | undefined)?.requiredButNotSent?.length ?? 0) +
      ((d["query"] as { requiredButNotSent?: string[] } | undefined)?.requiredButNotSent?.length ?? 0) +
      ((d["response"] as { expectedButMissing?: string[] } | undefined)?.expectedButMissing?.length ?? 0));
  differ.sort((a, b) => severe(b) - severe(a) || cmp(String(a["ev"]), String(b["ev"])));
  // Repos whose index predates the saving of the calls' fields, as data: the viewer says it in its
  // language without having to recognize the notice's text (dec. 315).
  const reposFieldsWithout = [...ix.noFields].sort(cmp);
  const summary = {
    ...(reposFieldsWithout.length ? { reposWithoutFields: reposFieldsWithout } : {}),
    joinedCalls: joined.length,
    ...(sameRouter ? { sameRouter } : {}),
    compared: compared,
    noDifferences: equal,
    withDifferences: differ.length,
    notComparable: [...reasons.values()]
      .sort((a, b) => b.calls - a.calls || cmp(a.side, b.side) || cmp(a.reason, b.reason))
      .map((v) => ({ side: v.side, reason: v.reason, calls: v.calls, ...(v.types.size ? { types: [...v.types].sort(cmp) } : {}), examples: v.examples })),
  };
  const withoutFields = [...ix.noFields].sort(cmp);
  const incoming = node ? [...(x?.incoming.keys() ?? [])].some((e) => svcOf(e) === node) : (x?.incoming.size ?? 0) > 0;
  const notices = [
    ...(withoutFields.length ? [`the index of ${withoutFields.join(", ")} does not include call fields (indexed before they were recorded): run \`flowbrain index\` so \`drift\` compares them`] : []),
    ...(joined.length ? ["fields are compared at the top level of the object (not inside `data`), by name; a side without a type or shape shows up in `fields.notComparable`, not as a match"] : []),
    ...(sameRouter ? [`${sameRouter} linked tRPC ${sameRouter === 1 ? "call is" : "calls are"} typed with the server's router: both sides share one contract and the project's type check guarantees it (\`fields.sameRouter\`), so ${sameRouter === 1 ? "it is" : "they are"} not compared field by field`] : []),
    ...(grpc ? [`${grpc} linked gRPC ${grpc === 1 ? "call is" : "calls are"} not compared by fields: messages live in the \`.proto\` and the index does not read what the client builds`] : []),
    ...(incoming ? ["the fields of calls coming from other brains are compared in the drift of the calling brain"] : []),
  ];
  return { summary: summary, differ: differ, notices: notices };
}

// ------------------------------------------------------------------ parity between two services

export interface ParityParams {
  /** Source service (the one being replaced) and target service (the one replacing it). */
  old: string;
  new: string;
  budget_tokens?: number | null;
}

/**
 * Parity of a migration: compares two services by what they expose (endpoints or screens) and by the tables
 * each piece touches. It pairs by method and path regardless of parameter names; if one side carries a fixed
 * prefix the other does not (`/api`), it discounts it. It does not compare behavior: it says what is missing and where the data differs.
 */
export function parity(ctx: Context, p: ParityParams) {
  return parityBetween({ ctx, svc: p.old }, { ctx, svc: p.new }, p.budget_tokens);
}

/** One side of the comparison: a service of a brain. With `brain`, the service lives in a different brain than the other side. */
export interface ParitySide {
  ctx: Context;
  svc: string;
  brain?: string;
}

/**
 * The same parity, with each service in its own brain: the case of a migration with the old and new system in
 * different brains. Tables are compared by name without separators, because each brain gave the page its own id.
 */
export function parityBetween(old: ParitySide, fresh: ParitySide, budget_tokens?: number | null) {
  const p = { old: old.svc, new: fresh.svc, budget_tokens };
  for (const l of [old, fresh]) if (l.ctx.node.get(l.svc)?.type !== "svc") throw new QueryError("unknown_node", `no such service: ${l.svc}${l.brain ? ` in brain ${l.brain}` : ""}`);
  const brainsBetween = old.ctx !== fresh.ctx;
  // Between brains, the same table can have its page under another id (`table-club-has-users` and `table-clubhasusers`):
  // the name without separators or capitals is compared. Within one brain, the id.
  const table = (id: string) => (brainsBetween ? id.replace(/^(table|db)-/, "").replace(/[^a-z0-9]/gi, "").toLowerCase() : id);
  const withoutPair = (xs: string[], others: string[], key: (x: string) => string) => {
    const o = new Set(others.map(key));
    return xs.filter((x) => !o.has(key(x))).sort(cmp);
  };
  const accessKey = (a: string) => `${a.slice(0, a.indexOf(" "))} ${table(a.slice(a.indexOf(" ") + 1))}`;
  const shape = (path: string) => path.replace(/\{[^}]*\}/g, "{}").toLowerCase();
  const pieces = (l: ParitySide, type: "endpoint" | "screen") =>
    (l.ctx.outgoing.get(l.svc) ?? [])
      .filter((e) => e.verb === "contains" && l.ctx.node.get(e.to)?.type === type)
      .map((e) => {
        const a = l.ctx.node.get(e.to)!.attributes as { method?: string; path: string };
        return { id: e.to, method: a.method ?? "", path: shape(a.path) };
      });
  const tablesOf = (l: ParitySide, id: string) => (l.ctx.outgoing.get(id) ?? []).filter((e) => e.verb === "reads_from" || e.verb === "writes_to").map((e) => `${e.verb} ${e.to}`);
  const compare = (type: "endpoint" | "screen") => {
    const v = pieces(old, type), n = pieces(fresh, type);
    // Fixed prefix of one side (`/api`): the first segment shared by all its paths. It is discounted only if that way
    // more pieces match than without discounting anything.
    const common = (xs: typeof v) => {
      const first = new Set(xs.map((x) => x.path.split("/")[1] ?? ""));
      const unique = first.size === 1 ? [...first][0]! : "";
      return unique && !unique.startsWith("{") ? `/${unique}` : "";
    };
    const key = (x: (typeof v)[number], pre: string) => `${x.method} ${pre && (x.path === pre || x.path.startsWith(`${pre}/`)) ? x.path.slice(pre.length) || "/" : x.path}`;
    const match = (a: string, b: string) => {
      const keys = new Set(n.map((x) => key(x, b)));
      return v.filter((x) => keys.has(key(x, a))).length;
    };
    const [oldPrefix, newPrefix] = ([["", ""], ["", common(n)], [common(v), ""]] as Array<[string, string]>).reduce((best, c) => (match(...c) > match(...best) ? c : best));
    const inNew = new Map(n.map((x) => [key(x, newPrefix), x.id]));
    const inOld = new Map(v.map((x) => [key(x, oldPrefix), x.id]));
    const equal = v.filter((x) => inNew.has(key(x, oldPrefix))).map((x) => ({ old: x.id, new: inNew.get(key(x, oldPrefix))! }));
    const differ = equal.flatMap((pair) => {
      const a = [...new Set(tablesOf(old, pair.old))], b = [...new Set(tablesOf(fresh, pair.new))];
      const onlyOld = withoutPair(a, b, accessKey), onlyNew = withoutPair(b, a, accessKey);
      return onlyOld.length || onlyNew.length ? [{ ...pair, onlyOld: onlyOld, onlyNew: onlyNew }] : [];
    });
    return {
      total: { old: v.length, new: n.length, migrated: equal.length },
      missing: v.filter((x) => !inNew.has(key(x, oldPrefix))).map((x) => x.id).sort(cmp),
      onlyInNew: n.filter((x) => !inOld.has(key(x, newPrefix))).map((x) => x.id).sort(cmp),
      differInTables: differ,
    };
  };
  const svcTables = (l: ParitySide) => new Set([l.svc, ...pieces(l, "endpoint").map((x) => x.id)].flatMap((id) => (l.ctx.outgoing.get(id) ?? []).filter((e) => e.verb === "reads_from" || e.verb === "writes_to").map((e) => e.to)));
  const oldTables = svcTables(old), newTables = svcTables(fresh);
  const endpoints = compare("endpoint"), screens = compare("screen");
  const res = {
    old: p.old,
    new: p.new,
    ...(brainsBetween ? { brains: { old: old.brain ?? null, new: fresh.brain ?? null } } : {}),
    endpoints,
    screens: screens,
    unmigratedTables: withoutPair([...oldTables], [...newTables], table),
    notices: [
      ...(endpoints.total.old + screens.total.old === 0 ? [`${p.old} has no indexed endpoints or screens`] : []),
      ...(endpoints.total.new + screens.total.new === 0 ? [`${p.new} has no indexed endpoints or screens`] : []),
      "matched by method and path: a renamed piece shows up as missing on one side and new on the other",
      ...(brainsBetween ? ["each service is in its own brain: tables are compared by name, ignoring hyphens and case (`table-club-has-users` and `table-clubhasusers` are the same); a renamed table shows up as a difference"] : []),
    ],
  };
  // Trimming by budget: first what is new, then the differences, last what is missing (what matters most).
  const b = p.budget_tokens === undefined ? null : p.budget_tokens;
  let omitted = 0;
  const lists: unknown[][] = [screens.onlyInNew, endpoints.onlyInNew, screens.differInTables, endpoints.differInTables, res.unmigratedTables, screens.missing, endpoints.missing];
  for (const l of lists) while (b !== null && l.length && tokens({ ...res, truncated: true, omitted: omitted + 1 }) > b) { l.pop(); omitted++; }
  return omitted ? { ...res, truncated: true as const, omitted: omitted } : res;
}

export interface UnresolvedParams {
  limit?: number;
  /** What `calls.yaml` says, to report which ones already entered the index. */
  declared?: Array<{ from: string; toward: string; line: number }>;
}

/**
 * Where walks are cut: endpoints whose walk reaches no table and that have, along the way,
 * calls the parser could not attribute (receiver without a declared type). Each brings its candidates, so that whoever
 * reads the code (a person or a model) declares in `calls.yaml` which one it goes to.
 */
/**
 * HTTP calls (with a path) reached from a screen's component tree: those joined to an endpoint and
 * those pending from another brain. It serves to check that a screen still reaches what was verified by hand.
 */
export function screenCalls(ctx: Context, screenId: string): Array<{ method: string; path: string }> {
  const ix = ctx.code;
  const n = ctx.node.get(screenId);
  if (!ix || !n) return [];
  const seen = new Set<string>(screenRoots(n.attributes as { components?: string[] }));
  const queue = [...seen];
  // No cap: the walk ends because it does not repeat symbols; with a cap, a big tree lost calls (dec. 264).
  while (queue.length) {
    const k = queue.pop()!;
    const { file: file, symbol: symbol } = parts(k);
    const repo = file.slice(0, file.indexOf(":"));
    for (const i of ix.structure.get(file)?.invokes ?? []) {
      const sig = `${repo}:${i.file}#${i.symbol}`;
      if (i.from === symbol && !seen.has(sig)) {
        seen.add(sig);
        queue.push(sig);
      }
    }
  }
  const symbolIn = (file: string, line: number) => {
    const inside = (ix.structure.get(file)?.symbols ?? []).filter((s) => s.end !== undefined && s.line <= line && line <= s.end);
    return inside.length ? inside.reduce((a, b) => (b.line >= a.line ? b : a)).name : null;
  };
  const out: Array<{ method: string; path: string }> = [];
  for (const [ep, xs] of ix.endpointCall) {
    const e = ctx.node.get(ep);
    if (e && xs.some((x) => seen.has(x.key))) out.push({ method: String(e.attributes["method"]).toUpperCase(), path: String(e.attributes["path"]) });
  }
  for (const l of ix.pendingCalls) {
    const m = l.call?.path ? /^(.*)#L(\d+)$/.exec(l.evidence) : null;
    const s = m ? symbolIn(m[1]!, Number(m[2])) : null;
    if (m && s && seen.has(`${m[1]}#${s}`)) out.push({ method: l.call!.method, path: l.call!.path! });
  }
  return out;
}

/** `repo:path#Symbol` of the symbol that contains the line of an evidence (the innermost with a range). */
function evidenceKey(ix: CodeIndex, evidence: string): string | null {
  const m = /^(.*)#L(\d+)$/.exec(evidence);
  if (!m) return null;
  const line = Number(m[2]);
  const inside = (ix.structure.get(m[1]!)?.symbols ?? []).filter((s) => s.end !== undefined && s.line <= line && line <= s.end);
  return inside.length ? `${m[1]}#${inside.reduce((a, b) => (b.line >= a.line ? b : a)).name}` : null;
}

/**
 * Screens from whose component tree no HTTP call with a path is reached (joined to an endpoint or pending
 * from another brain). A feature with all its screens like that is suspicious: either it does not talk to the back, or it does so in a
 * way the parser does not understand.
 */
export function screensWithoutCalls(ctx: Context): string[] {
  const ix = index(ctx);
  const call = new Set<string>();
  for (const xs of ix.endpointCall.values()) for (const x of xs) call.add(x.key);
  for (const l of ix.pendingCalls) {
    const k = l.call?.path ? evidenceKey(ix, l.evidence) : null;
    if (k) call.add(k);
  }
  const reaches = (start: string): boolean => {
    const seen = new Set<string>([start]);
    const queue = [start];
    // No cap: with 3,000 symbols a big tree was declared "screen without calls" without being so (dec. 264).
    while (queue.length) {
      const k = queue.pop()!;
      if (call.has(k)) return true;
      const { file: file, symbol: symbol } = parts(k);
      const repo = file.slice(0, file.indexOf(":"));
      for (const i of ix.structure.get(file)?.invokes ?? []) {
        const sig = `${repo}:${i.file}#${i.symbol}`;
        if (i.from === symbol && !seen.has(sig)) {
          seen.add(sig);
          queue.push(sig);
        }
      }
    }
    return false;
  };
  return ctx.graph.nodes.filter((n) => n.type === "screen" && !screenRoots(n.attributes as { components?: string[] }).some(reaches)).map((n) => n.id);
}

export function unresolvedCalls(ctx: Context, p: UnresolvedParams = {}) {
  const ix = index(ctx);
  let total = 0;
  for (const [file, e] of ix.structure) if (!IS_TEST.test(file)) total += e.unresolved?.length ?? 0;
  const endpoints = ctx.graph.nodes.filter((n) => n.type === "endpoint").map((n) => n.id).sort(cmp);
  const withoutMethod: string[] = [];
  const groups: Array<{ endpoint: string; calls: Array<{ from: string; line: number; call: string; candidates: string[] }>; more?: number }> = [];
  let withoutTable = 0;
  for (const ep of endpoints) {
    const r = ix.walker.fromEndpoint(ep);
    if (!r.steps.length) {
      withoutMethod.push(ep);
      continue;
    }
    if (r.steps.some((x) => x.touches.some((t) => t.verb === "reads_from" || t.verb === "writes_to"))) continue;
    withoutTable++;
    const calls: Array<{ from: string; line: number; call: string; candidates: string[] }> = [];
    const seen = new Set<string>();
    for (const step of r.steps) {
      const file = step.evidence.replace(/#L\d+$/, "");
      const k = `${file}#${step.symbol}`;
      if (seen.has(k)) continue;
      seen.add(k);
      for (const s of ix.structure.get(file)?.unresolved ?? []) {
        if (s.from !== step.symbol) continue;
        calls.push({ from: k, line: s.line, call: s.call, candidates: (s.candidates ?? []).flatMap((c) => ix.byName.get(c) ?? []).sort(cmp) });
      }
    }
    if (calls.length) groups.push({ endpoint: ep, calls: calls.slice(0, 8), ...(calls.length > 8 ? { more: calls.length - 8 } : {}) });
  }
  // ---------- On the calling side: what the parser did not see ----------
  const keyOf = (evidence: string) => evidenceKey(ix, evidence);
  // HTTP calls the parser saw but could not determine the path of: they are not joined to any endpoint.
  const withoutPath = ix.pendingCalls.filter((l) => l.call && l.call.path === null && !IS_TEST.test(l.evidence.replace(/#L.*$/, "")));
  const httpPathWithout = withoutPath.map((l) => ({ evidence: l.evidence, from: keyOf(l.evidence), method: l.call!.method, base: l.call!.base }));
  const screens = ctx.graph.nodes.filter((n) => n.type === "screen");
  const silent = screensWithoutCalls(ctx);
  const silentSet = new Set(silent);
  const byFeat = new Map<string, { total: number; silent: string[] }>();
  for (const e of ctx.graph.edges) {
    if (e.verb !== "implements" || ctx.node.get(e.from)?.type !== "screen" || ctx.node.get(e.to)?.type !== "feat") continue;
    const f = byFeat.get(e.to) ?? byFeat.set(e.to, { total: 0, silent: [] }).get(e.to)!;
    f.total++;
    if (silentSet.has(e.from)) f.silent.push(e.from);
  }
  const callsWithoutFeatures = [...byFeat.entries()]
    .filter(([, v]) => v.total > 0 && v.silent.length === v.total)
    .map(([id, v]) => ({ feature: id, code: ix.cards.get(id)?.code ?? [], screens: v.silent.sort(cmp) }))
    .sort((a, b) => cmp(a.feature, b.feature));

  const limit = p.limit ?? 20;
  // The same call cuts many walks (an authentication helper, a serializer): resolve those first.
  const repeated = new Map<string, { from: string; line: number; call: string; candidates: string[]; endpoints: number }>();
  for (const g of groups) {
    for (const l of g.calls) {
      const k = `${l.from}#L${l.line}`;
      const r = repeated.get(k);
      if (r) r.endpoints++;
      else repeated.set(k, { ...l, endpoints: 1 });
    }
  }
  const repeatedMore = [...repeated.values()].filter((r) => r.endpoints > 1).sort((a, b) => b.endpoints - a.endpoints || cmp(a.from, b.from) || a.line - b.line);
  const declared = (p.declared ?? []).map((d) => {
    const fromParts = parts(d.from), a = parts(d.toward);
    const repo = d.toward.slice(0, d.toward.indexOf(":"));
    const ok = (ix.structure.get(fromParts.file)?.invokes ?? []).some((i) => i.from === fromParts.symbol && i.symbol === a.symbol && `${repo}:${i.file}` === a.file);
    return { ...d, inIndex: ok };
  });
  return {
    tool: "unresolved_calls",
    endpoints: endpoints.length,
    /** Endpoints with no method serving them: there the gap is the route parser's, not a call's. */
    noMethod: { total: withoutMethod.length, examples: withoutMethod.slice(0, 5) },
    notReachingTable: withoutTable,
    withUnresolvedCalls: groups.length,
    unresolvedTotal: total,
    ...(repeatedMore.length ? { mostRepeated: repeatedMore } : {}),
    groups: groups.slice(0, limit),
    ...(groups.length > limit ? { omittedGroups: groups.length - limit } : {}),
    ...(screens.length
      ? {
          callerSide: {
            screens: screens.length,
            screensWithoutCalls: silent.length,
            /** Features with screens and no HTTP call in any: review their code. */
            featuresWithoutCalls: callsWithoutFeatures,
            httpWithoutPath: { total: httpPathWithout.length, examples: httpPathWithout.slice(0, limit) },
          },
        }
      : httpPathWithout.length
        ? { callerSide: { httpWithoutPath: { total: httpPathWithout.length, examples: httpPathWithout.slice(0, limit) } } }
        : {}),
    ...(declared.length ? { declared: { total: declared.length, inIndex: declared.filter((d) => d.inIndex).length, missing: declared.filter((d) => !d.inIndex).slice(0, 10).map((d) => `${d.from} → ${d.toward}`) } } : {}),
  };
}

// ------------------------------------------------------------------ symbols for the viewer

/** Functions and constants that start with `use` and a capital letter, in JavaScript or TypeScript: hooks (React, Vue). */
const IS_HOOK = /^use[A-Z0-9]/;
const JS_OR_TS = /\.(?:[cm]?[jt]sx?|vue|svelte)$/;

/**
 * The code index's symbols in the short format the viewer embeds, so that Impact also shows classes,
 * methods, functions, hooks, interfaces, types and constants, with who calls them and who uses them: the same information
 * as `who_calls`. `files`: `[file, [[name, type, line], …]]`; a symbol's index is its position
 * counting in that order. `call` and `use`: `[target, from, line]` (calls and references to types and constants).
 * `handler`: `[symbol, endpoint]`. A hook is a `useX` function or constant of JavaScript or TypeScript.
 * `null` without a code index.
 */
/** Two calls on one line share their evidence: there, the fields of each are kept with its method and the end of its path. */
export const callKey = (ev: string, method: string, path: string): string => `${ev} ${method} ${path.slice(path.lastIndexOf("/") + 1)}`;
/** The fields of the call at `ev` that reaches `endpoint` (`svc:METHOD:/path`). `prefix`: what the map puts before the evidence. */
export function fieldsOfCall<T>(fields: Map<string, T>, ev: string, endpoint: string, prefix = ""): T | undefined {
  const [, method = "", ...path] = endpoint.split(":");
  return fields.get(prefix + ev) ?? fields.get(prefix + callKey(ev, method, path.join(":")));
}

/** For the viewer: each call with what it sends and what its hook gives (`e`: the endpoint of this brain it reaches), and the repos an older FlowBrain indexed. */
export interface ViewerCalls {
  calls: Array<{ ev: string; e: string | null } & CallFields>;
  outdated: string[];
}
export function viewerCalls(ctx: Context): ViewerCalls {
  const ix = ctx.code;
  if (!ix) return { calls: [], outdated: [] };
  // First by their key, for the brains they cross to; then the ones that reach an endpoint of this one.
  return { calls: [...[...ix.callFields].map(([ev, f]) => ({ ev, e: null, ...f })), ...ix.joinedCalls.map((c) => ({ ev: c.evidence, e: c.endpoint, ...fieldsOfCall(ix.callFields, c.evidence, c.endpoint) }))], outdated: ix.previousIndex ?? [] };
}

export function viewerSymbols(ctx: Context): ViewerCode | null {
  const ix = ctx.code;
  if (!ix) return null;
  const pos = new Map<string, number>();
  const files: ViewerCode["files"] = [];
  let k = 0;
  for (const [file, e] of [...ix.structure.entries()].sort((a, b) => cmp(a[0], b[0]))) {
    if (!e.symbols.length) continue;
    const hook = JS_OR_TS.test(file);
    files.push([file, e.symbols.map((s) => {
      pos.set(key(file, s.name), k++);
      return [s.name, hook && (s.type === "function" || s.type === "constant") && IS_HOOK.test(s.name) ? "hook" : s.type, s.line] as [string, string, number];
    })]);
  }
  const edges = (m: Map<string, Array<{ key: string; line: number } & CallForAscent>>) => {
    const out: ViewerCode["call"] = [];
    for (const [target, ls] of m) {
      const d = pos.get(target);
      if (d === undefined) continue;
      for (const l of ls) {
        const o = pos.get(l.key);
        // Dynamic dispatch and bindings: the viewer climbs through a generic executor like `who_calls` (dec. 259).
        const extra = { ...(l.dispatch ? { dispatch: l.dispatch } : {}), ...(l.binding?.length ? { binding: l.binding } : {}) };
        if (o !== undefined && o !== d) out.push(Object.keys(extra).length ? [d, o, l.line, extra] : [d, o, l.line]);
      }
    }
    return out.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  };
  const handler: Array<[number, string]> = [];
  for (const [s, eps] of ix.handler) {
    const i = pos.get(s);
    if (i !== undefined) for (const ep of eps) handler.push([i, ep]);
  }
  handler.sort((a, b) => a[0] - b[0] || cmp(a[1], b[1]));
  // The calls the parser did not resolve, by file: the viewer counts them as gaps in the chain, the same as
  // `traceability` over MCP (`indexGaps`). Without them, the viewer's trace only showed the HTTP gaps.
  const withoutResolve: NonNullable<ViewerCode["unresolved"]> = [];
  for (const [file, e] of [...ix.structure.entries()].sort((a, b) => cmp(a[0], b[0]))) {
    for (const x of e.unresolved ?? []) withoutResolve.push([file, x.line, x.call, x.reason ?? ""]);
  }
  return { files: files, call: edges(ix.callers), use: edges(ix.use), handler: handler, ...(withoutResolve.length ? { unresolved: withoutResolve } : {}) };
}

export interface ViewerCode {
  files: Array<[string, Array<[string, string, number]>]>;
  /** `[target, from, line]`, and a fourth with `dispatch`/`binding` if the call goes through a generic executor. */
  call: Array<[number, number, number] | [number, number, number, CallForAscent]>;
  use: Array<[number, number, number] | [number, number, number, CallForAscent]>;
  handler: Array<[number, string]>;
  /** `[file, line, call, reason]` of each unresolved call of the index (empty reason if there is none). */
  unresolved?: Array<[string, number, string, string]>;
}
