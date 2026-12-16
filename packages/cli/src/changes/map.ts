import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { flowNetwork, traceability, traceView, traceWalks, cmp, withPrefix, type Card, type ChangeCase, type ChangeMap, type ChangeMapNode, type CoverageRatio, type FlowNetwork, type LineCoverage, type NetworkEntry, type Registry, type Step, type TraceView, type TraceWalk, type Traceability } from "@flowbrain/core";
import { registryViewerData } from "../brains.js";
import { casePaths } from "./paths.js";

/**
 * The map of a change: the end-to-end chain (screen → hook → endpoint → service → repository → table, across brains) of the
 * pieces the change touches, and the same read by use case, path by path (`paths.ts`), which is what the screen shows.
 *
 * The chain is the same reading the viewer does in the browser (`flowNetwork` over the same entry, `traceability` and
 * `traceView` of each piece), computed here over a registry whose brain may be a copy indexed from the change's code.
 * Nothing is cut: what changes and is no step goes to `unplaced`, and what could not be measured, to `notices`.
 */

export interface MapInput {
  registry: Registry;
  /** What the change touches, by the folder each brain indexes: one, or several in a monorepo. */
  own: Array<{
    brain: string;
    /** `repo-…` id in that brain. */
    repo: string;
    /** Folder of the clone (`""`: all of it). The paths below are relative to it. */
    prefix: string;
    /** `repo:path#Symbol` (no brain prefix) of each changed symbol, with its file and the changed lines inside it. */
    changed: Map<string, { path: string; lines: Set<number> }>;
    changedPaths: string[];
  }>;
  cases: ChangeCase[];
  /** `path` (from the root of the clone) → line → state, of the changed lines that can run. */
  coverage: Record<string, Record<number, LineCoverage>>;
  /** What the related pull requests (other repos, same branch name) touch. */
  related: Array<{ brain: string; repo: string; paths: string[] }>;
}

type ViewerData = NonNullable<Awaited<ReturnType<typeof registryViewerData>>>;
/** The nodes of the viewer's data as the map reads them (`t` type, `n` name, `c` brain index, `at` attributes). */
interface DataNode {
  id: string;
  t: string;
  n: string;
  c?: number;
  at?: Record<string, unknown>;
}
interface Gap {
  l: string;
  ev: string;
}
interface DriftEntry {
  c?: number;
  noEndpoint?: Gap[];
  ambiguous?: Gap[];
  disputed?: Gap[];
}

/** Test files are not an origin: a test that changes says nothing about what the product does. */
const TEST_FILE = /(^|\/)(__tests__|__mocks__|tests?|specs?|e2e|cypress)\/|\.(test|spec|e2e)\.[cm]?[jt]sx?$|_test\.(go|py|rb)$|(^|\/)test_[^/]*\.py$|Tests?\.(java|kt|cs|php|swift)$/i;

/** Types that are never part of the map: the feature is already seen as a use case; the rest is containment, not flow. */
const NOT_IN_MAP = new Set(["feat", "repo", "lib", "db", "team", "decision"]);

const fileOfEvidence = (ev: string | null | undefined) => (ev ? ev.split("#")[0]! : null);
const lineOfEvidence = (ev: string | null | undefined) => {
  const m = /#L(\d+)/.exec(ev ?? "");
  return m ? Number(m[1]) : null;
};
const stripBrain = (id: string, brain: string) => (id.startsWith(`${brain}/`) ? id.slice(brain.length + 1) : id);

/** The symbols of a file as the index has them: where each starts and ends. */
interface SymbolRange {
  line: number;
  end: number;
}

/** `path` → symbol name → range, of one brain's files, from its index (`_build/files`). `null`: it could not be read. */
async function readRanges(root: string): Promise<Map<string, Map<string, SymbolRange>> | null> {
  const dir = join(root, "_build/files");
  const names = (await readdir(dir).catch(() => [] as string[])).filter((n) => n.endsWith(".json")).sort(cmp);
  if (!names.length) return null;
  const out = new Map<string, Map<string, SymbolRange>>();
  for (const n of names) {
    let j: { repo?: string; files?: Array<{ path: string; symbols?: Array<{ name: string; line: number; end?: number }> }> };
    try {
      j = JSON.parse(await readFile(join(dir, n), "utf8"));
    } catch {
      continue;
    }
    for (const f of j.files ?? []) {
      const m = new Map<string, SymbolRange>();
      for (const s of f.symbols ?? []) m.set(s.name, { line: s.line, end: s.end ?? s.line });
      out.set(`${j.repo}:${f.path}`, m);
    }
  }
  return out;
}

/** `#L12` or `#L12-L20` (or `#L12-20`): the lines a rule's evidence points at. `null`: the whole file. */
function linesOf(ref: string): { file: string; from: number; to: number } | { file: string; from: null; to: null } {
  const file = ref.split("#")[0]!;
  const m = /#L(\d+)(?:-L?(\d+))?/.exec(ref);
  if (!m) return { file: file, from: null, to: null };
  const a = Number(m[1]);
  return { file: file, from: a, to: m[2] ? Number(m[2]) : a };
}

export async function changeMap(input: MapInput): Promise<ChangeMap> {
  const notices: string[] = [];
  const empty = (why: string): ChangeMap => ({ brains: [], nodes: [], edges: [], cases: [], unplaced: [], notices: [...notices, why] });
  const data: ViewerData | null = await registryViewerData(input.registry);
  if (!data) return empty("No brain of the registry is indexed: there is no map to draw.");
  const brainNames = (data.brains as Array<{ name: string }>).map((b) => b.name);
  const ownParts = input.own.filter((p) => brainNames.includes(p.brain));
  for (const p of input.own) if (!ownParts.includes(p)) notices.push(`Brain ${p.brain} is not indexed in the registry: there is no map to draw.`);
  if (!ownParts.length) return { brains: [], nodes: [], edges: [], cases: [], unplaced: [], notices: notices };
  // From here on every file and symbol of the change carries its brain: two packages can have the same path.
  const changed = new Map<string, { path: string; lines: Set<number> }>(ownParts.flatMap((p) => [...p.changed].map(([k, v]) => [`${p.brain}/${k}`, v] as const)));
  const ownPaths = ownParts.flatMap((p) => p.changedPaths.map((path) => ({ part: p, path, file: `${p.brain}/${p.repo}:${path}` })));
  const ownBrains = new Set(ownParts.map((p) => p.brain));
  const partOf = (brain: string, file: string | null) => (file === null ? undefined : ownParts.find((p) => p.brain === brain && file.startsWith(`${p.repo}:`)));
  const brainOf = (c: number | undefined) => brainNames[c ?? 0] ?? brainNames[0]!;

  // ------------------------------------------------------------------ the network, built once, as the viewer builds it
  const dataNodes = data.nodes as unknown as DataNode[];
  const byId = new Map(dataNodes.map((n) => [n.id, n]));
  const gaps: NonNullable<NetworkEntry["gaps"]> = [];
  for (const [i, x] of ((data.drift ?? []) as unknown as DriftEntry[]).entries()) {
    if (!x) continue;
    const pref = `${brainOf(x.c === undefined ? i : x.c)}/`;
    for (const h of x.noEndpoint ?? []) gaps.push({ pref: pref, ev: h.ev, text: h.l });
    for (const h of [...(x.ambiguous ?? []), ...(x.disputed ?? [])]) gaps.push({ pref: pref, ev: h.ev, text: `${h.l} (ambiguous)` });
  }
  for (const x of data.code?.unresolved ?? []) gaps.push({ pref: "", ev: `${x[0]}#L${x[1]}`, type: "unresolved_code", text: x[2] + (x[3] ? ` (${x[3]})` : "") });
  const network: FlowNetwork = flowNetwork({
    multi: true,
    nodes: dataNodes.map((n) => ({ id: n.id, type: n.t, c: n.c ?? 0, name: n.n, file: n.t === "component" && n.at ? ((n.at["file"] as string | undefined) ?? null) : null, wraps: n.t === "endpoint" && n.at?.["wraps"] ? (n.at["wraps"] as never) : null })),
    edges: data.edges as unknown as NetworkEntry["edges"],
    cards: (data.features ?? []) as unknown as Card[],
    ...(data.cross ? { cross: data.cross as unknown as NonNullable<NetworkEntry["cross"]> } : {}),
    gaps: gaps,
  });
  // The walks traceView needs (`indices().recs` of the viewer): those of the cards and of the traces between brains.
  const walks: TraceWalk[] = traceWalks((data.features ?? []) as unknown as Card[], true);
  const cross = (data.cross ?? { screens: {}, backs: {} }) as unknown as { screens: Record<string, { steps: Step[] }>; backs: Record<string, { steps: Step[] }> };
  const pref = (id: string) => {
    const i = id.indexOf("/");
    return i > 0 ? id.slice(0, i + 1) : "";
  };
  for (const part of [cross.screens, cross.backs]) {
    for (const id of Object.keys(part).sort(cmp)) {
      const steps = part[id]!.steps;
      if (steps?.length) walks.push({ owner: id, steps: steps, mids: steps.map((p) => `m:${pref(id)}${p.evidence.split("#")[0]}#${p.symbol}`) });
    }
  }

  // ------------------------------------------------------------------ the code index: who calls whom, symbol by symbol
  const symbolIds: string[] = [];
  const symbolLine = new Map<string, number>();
  for (const [file, list] of (data.code?.files ?? []) as Array<[string, Array<[string, string, number]>]>) for (const x of list) { symbolIds.push(`m:${file}#${x[0]}`); symbolLine.set(`m:${file}#${x[0]}`, x[2]); }
  /** Classes: they are built, not called, and what their body touches is already in each of their methods. */
  const classes = new Set<string>();
  for (const [file, list] of (data.code?.files ?? []) as Array<[string, Array<[string, string, number]>]>) for (const x of list) if (x[1] === "class") classes.add(`m:${file}#${x[0]}`);
  const codeCallers = new Map<string, string[]>();
  /** Generic executors: what they run is what each caller passes to them, so a call of theirs is never of everyone. */
  const executors = new Set<string>();
  for (const [to, from, , extra] of data.code?.call ?? []) {
    const a = symbolIds[from], b = symbolIds[to];
    if (!a || !b) continue;
    (codeCallers.get(b) ?? codeCallers.set(b, []).get(b)!).push(a);
    if (extra?.dispatch) executors.add(a);
  }

  // ------------------------------------------------------------------ where each node lives (repo:path, no brain prefix)
  const screens = new Map(((data.screens ?? []) as unknown as Array<{ id: string; components?: string[]; evidence?: string }>).map((s) => [s.id, s]));
  /** Files (`repo:path`, with no brain prefix) that define a piece, for what is not a method. */
  const filesOf = (id: string): string[] => {
    const n = byId.get(id);
    if (!n) return [];
    const b = brainOf(n.c);
    if (n.t === "file" || n.t === "test") return [stripBrain(id, b)];
    if (n.t === "component") return n.at?.["file"] ? [stripBrain(String(n.at["file"]), b)] : [];
    if (n.t === "screen") {
      const s = screens.get(id);
      const fs = [...(s?.components ?? []).map((c) => fileOfEvidence(c)!), fileOfEvidence(s?.evidence)].filter((f): f is string => !!f);
      return [...new Set(fs)];
    }
    if (n.t === "endpoint") {
      const f = fileOfEvidence(n.at?.["evidence"] as string | undefined);
      return f ? [f] : [];
    }
    if (n.t === "table") {
      const f = fileOfEvidence(n.at?.["schema"] as string | undefined);
      return f ? [f] : [];
    }
    return [];
  };
  /** `repo:path` of a method, no brain prefix; its symbol. */
  const methodParts = (id: string) => {
    const m = network.method[id];
    const rest = id.slice(2);
    const sharp = rest.indexOf("#");
    const brain = rest.slice(0, rest.indexOf("/"));
    return { brain: brain, file: m ? fileOfEvidence(m.ev)! : stripBrain(rest.slice(0, sharp), brain), symbol: m ? m.symbol : rest.slice(sharp + 1) };
  };

  /**
   * The lines of each screen's route: several share one file of routes, and a new one does not change its neighbours. A route
   * ends where the next one starts; the last one is taken to be as long as the shortest of its file.
   */
  const routeLines = new Map<string, { file: string; from: number; to: number }>();
  {
    const inFile = new Map<string, Array<{ id: string; line: number }>>();
    for (const n of dataNodes) {
      if (n.t !== "screen") continue;
      const ev = screens.get(n.id)?.evidence, line = lineOfEvidence(ev), file = fileOfEvidence(ev);
      if (file && line !== null) (inFile.get(`${brainOf(n.c)}/${file}`) ?? inFile.set(`${brainOf(n.c)}/${file}`, []).get(`${brainOf(n.c)}/${file}`)!).push({ id: n.id, line: line });
    }
    for (const [file, list] of inFile) {
      const lines = [...new Set(list.map((x) => x.line))].sort((a, b) => a - b);
      const shortest = Math.min(...lines.slice(1).map((l, i) => l - lines[i]!), Number.MAX_SAFE_INTEGER);
      for (const x of list) {
        const next = lines.find((l) => l > x.line);
        routeLines.set(x.id, { file: file, from: x.line, to: next !== undefined ? next - 1 : lines.length > 1 ? x.line + shortest - 1 : Number.MAX_SAFE_INTEGER });
      }
    }
  }
  const linesOfFile = new Map<string, Set<number>>();
  for (const [key, info] of changed) {
    const f = key.slice(0, key.lastIndexOf("#"));
    const all = linesOfFile.get(f) ?? linesOfFile.set(f, new Set()).get(f)!;
    for (const l of info.lines) all.add(l);
  }
  const ownFiles = new Set(ownPaths.map((p) => p.file));
  /** A screen changes with the component it draws or with the lines of its own route. */
  const screenChanged = (id: string): boolean => {
    const n = byId.get(id), s = screens.get(id);
    if (!n) return false;
    const b = brainOf(n.c), route = routeLines.get(id);
    if ((s?.components ?? []).some((c) => { const f = `${b}/${stripBrain(fileOfEvidence(c)!, b)}`; return ownFiles.has(f) && f !== route?.file; })) return true;
    return !!route && [...(linesOfFile.get(route.file) ?? [])].some((l) => l >= route.from && l <= route.to);
  };

  // ------------------------------------------------------------------ origins
  const origins = new Set<string>();
  // Each changed symbol with the pieces that stand for it in the index: it is in a chain if one of them ends up in the map.
  const standIn = new Map<string, string[]>();
  // The handlers of the code index: symbol (`brain/repo:path#Symbol`) → the endpoints it serves.
  const handlerOf = new Map<string, string[]>();
  {
    const symbols: Array<{ file: string; name: string }> = [];
    for (const [file, list] of (data.code?.files ?? []) as Array<[string, Array<[string, string, number]>]>) for (const s of list) symbols.push({ file: file, name: s[0] });
    for (const [idx, ep] of data.code?.handler ?? []) {
      const s = symbols[idx];
      if (!s || !byId.has(ep)) continue;
      const b = pref(ep).slice(0, -1);
      const key = `${b}/${stripBrain(s.file, b)}#${s.name}`;
      (handlerOf.get(key) ?? handlerOf.set(key, []).get(key)!).push(ep);
    }
  }
  // Pieces by file, of the change's brains: the fallback when the changed symbol is not a method of any walk.
  const nodesOfFile = new Map<string, string[]>();
  for (const n of dataNodes) {
    if (!ownBrains.has(brainOf(n.c)) || !["component", "screen", "file"].includes(n.t)) continue;
    for (const f of filesOf(n.id).map((x) => `${brainOf(n.c)}/${x}`)) (nodesOfFile.get(f) ?? nodesOfFile.set(f, []).get(f)!).push(n.id);
  }
  // The endpoints by the file that defines them: one whose line of definition is among the changed lines changed itself.
  const endpointsOfFile = new Map<string, Array<{ id: string; line: number }>>();
  for (const n of dataNodes) {
    if (n.t !== "endpoint" || !ownBrains.has(brainOf(n.c))) continue;
    const ev = n.at?.["evidence"] as string | undefined;
    const line = lineOfEvidence(ev);
    const file = fileOfEvidence(ev);
    const f = file ? `${brainOf(n.c)}/${file}` : null;
    if (f && line !== null) (endpointsOfFile.get(f) ?? endpointsOfFile.set(f, []).get(f)!).push({ id: n.id, line: line });
  }
  const sourceKeys = [...changed.keys()].filter((k) => !TEST_FILE.test(changed.get(k)!.path)).sort(cmp);
  for (const key of sourceKeys) {
    const mid = `m:${key}`;
    const own: string[] = [];
    if (network.type[mid] === "method") own.push(mid);
    for (const ep of handlerOf.get(key) ?? []) if (network.type[ep]) own.push(ep);
    for (const ep of endpointsOfFile.get(key.split("#")[0]!) ?? []) if (changed.get(key)!.lines.has(ep.line) && network.type[ep.id] && !own.includes(ep.id)) own.push(ep.id);
    if (!own.length) {
      // Not a method of any walk: the components, screens or file of the graph that live in its file.
      const nodes = (nodesOfFile.get(key.split("#")[0]!) ?? []).filter((id) => byId.get(id)!.t !== "screen" || screenChanged(id));
      const first = nodes.filter((id) => byId.get(id)!.t !== "file");
      own.push(...(first.length ? first : nodes));
    }
    for (const id of own) origins.add(id);
    standIn.set(key, own);
  }
  // A changed file with no symbol at all (a template, a view): it is its file's pieces that changed.
  const withSymbols = new Set(sourceKeys.map((k) => k.split("#")[0]!));
  const changedSymbolPaths = new Set(ownParts.flatMap((p) => [...p.changed.values()].map((v) => `${p.brain}/${p.repo}:${v.path}`)));
  const withoutSymbols: string[] = [];
  for (const { path, file } of [...ownPaths].sort((a, b) => cmp(a.file, b.file))) {
    if (TEST_FILE.test(path)) continue;
    if (withSymbols.has(file) || changedSymbolPaths.has(file)) continue;
    const nodes = (nodesOfFile.get(file) ?? []).filter((id) => byId.get(id)!.t !== "file");
    const use = nodes.length ? nodes : (nodesOfFile.get(file) ?? []);
    if (use.length) for (const id of use) origins.add(id);
    else withoutSymbols.push(file);
  }

  // ------------------------------------------------------------------ the chain of each origin, joined
  const pieces = new Map<string, { id: string; t: Traceability["nodes"][number] }>();
  const edgeMap = new Map<string, { from: string; to: string; verb: string; crosses: boolean }>();
  const originList = [...origins].sort(cmp);
  for (const origin of originList) {
    const r = traceability(network, origin, Infinity);
    if (!r) {
      notices.push(`The chain of ${origin} could not be computed: it is not a node of the index.`);
      continue;
    }
    if (r.truncated) notices.push(`The chain of ${origin} was cut: ${r.truncated.shown} of ${r.truncated.total} pieces kept.`);
    const v: TraceView = traceView(r, walks, false);
    for (const x of v.nodes) if (!pieces.has(x.id)) pieces.set(x.id, { id: x.id, t: x });
    for (const e of v.edges) {
      if (e.verb === "contains" || e.from === e.to) continue;
      edgeMap.set(`${e.from}\u0000${e.to}\u0000${e.verb}`, { from: e.from, to: e.to, verb: e.verb, crosses: e.crosses });
    }
  }

  // What the map does not draw: the feature (it is already a use case), containment and the rest of the non-flow types.
  const keep = (id: string) => {
    const p = pieces.get(id);
    return !!p && !NOT_IN_MAP.has(p.t.type) && p.t.type !== "test";
  };
  let edges = [...edgeMap.values()].filter((e) => keep(e.from) && keep(e.to));
  // A file the map already draws through one of its methods is not drawn again.
  const filesWithMethod = new Set<string>();
  for (const p of pieces.values()) if (p.t.type === "method" && p.t.file) filesWithMethod.add(p.t.file);
  const dropped = new Set<string>();
  for (const p of pieces.values()) if (p.t.type === "file" && filesWithMethod.has(p.id)) dropped.add(p.id);
  // What an executor runs is joined to whoever asked for it: left on the executor too, everyone would reach everything.
  const into = new Map<string, Set<string>>();
  for (const e of edges) (into.get(e.to) ?? into.set(e.to, new Set()).get(e.to)!).add(e.from);
  edges = edges.filter((e) => !executors.has(e.from) || ![...(into.get(e.from) ?? [])].some((caller) => into.get(e.to)!.has(caller)));
  // The edges of a file that is not drawn go to its methods, so nobody is left hanging.
  edges = edges.filter((e) => !dropped.has(e.from) && !dropped.has(e.to));
  const linked = new Set(edges.flatMap((e) => [e.from, e.to]));
  // A piece with no relation left is no part of a chain: a service that only contained, an origin with nothing around it.
  const inMap = new Set([...pieces.keys()].filter((id) => keep(id) && !dropped.has(id) && linked.has(id)));
  if (!inMap.size && !changed.size && !ownPaths.length) notices.push("The change touches no file: there is no map to draw.");
  edges = edges.filter((e) => inMap.has(e.from) && inMap.has(e.to));

  // ------------------------------------------------------------------ symbol ranges (coverage and use cases)
  const ranges = new Map<string, Promise<Map<string, Map<string, SymbolRange>> | null>>();
  const rangesOf = (brain: string) => {
    let m = ranges.get(brain);
    if (!m) {
      const root = input.registry.brains.find((b) => b.name === brain)?.root;
      m = root ? readRanges(root) : Promise.resolve(null);
      ranges.set(brain, m);
    }
    return m;
  };
  // Without the structure of the index, each symbol ends where the next one starts: it is said, since it is an approximation.
  const approx = new Map<string, Map<string, SymbolRange>>();
  {
    const out = new Map<string, Map<string, SymbolRange>>();
    for (const [file, list] of (data.code?.files ?? []) as Array<[string, Array<[string, string, number]>]>) {
      const sorted = [...list].sort((a, b) => a[2] - b[2]);
      const m = new Map<string, SymbolRange>();
      sorted.forEach((s, i) => m.set(s[0], { line: s[2], end: i + 1 < sorted.length ? Math.max(s[2], sorted[i + 1]![2] - 1) : Number.MAX_SAFE_INTEGER }));
      out.set(file, m);
    }
    for (const [k, v] of out) approx.set(k, v);
  }
  let approximated = false;
  const rangeOf = async (brain: string, file: string, symbol: string): Promise<SymbolRange | null> => {
    const exact = (await rangesOf(brain))?.get(file)?.get(symbol);
    if (exact) return exact;
    const guess = approx.get(`${brain}/${file}`)?.get(symbol) ?? approx.get(file)?.get(symbol) ?? null;
    if (guess) approximated = true;
    return guess;
  };

  // ------------------------------------------------------------------ the nodes
  const changedFiles = new Set<string>([...ownPaths.map((p) => p.file), ...[...changed.keys()].map((k) => k.split("#")[0]!)]);
  const changedLines = new Map<string, Set<number>>();
  for (const [key, info] of changed) {
    const f = key.split("#")[0]!;
    const s = changedLines.get(f) ?? changedLines.set(f, new Set()).get(f)!;
    for (const l of info.lines) s.add(l);
  }
  const relatedFiles = new Map<string, Set<string>>();
  for (const x of input.related) {
    const s = relatedFiles.get(x.brain) ?? relatedFiles.set(x.brain, new Set()).get(x.brain)!;
    for (const p of x.paths) s.add(`${x.repo}:${p}`);
  }
  const handlerChanged = (id: string) => [...handlerOf].some(([key, eps]) => changed.has(key) && eps.includes(id));
  const servedChanged = new Set<string>();
  for (const e of edges) if (e.verb === "serves" && network.type[e.to] === "method") {
    const b = brainOf(network.brain[e.to] as number);
    if (changed.has(`${b}/${methodParts(e.to).file}#${methodParts(e.to).symbol}`)) servedChanged.add(e.from);
  }

  const covOf = (path: string, from: number, to: number): CoverageRatio | null => {
    const lines = input.coverage[path];
    if (!lines) return null;
    let covered = 0;
    let total = 0;
    for (const k of Object.keys(lines)) {
      const l = Number(k);
      if (l < from || l > to) continue;
      total++;
      if (lines[l] === "covered") covered++;
    }
    return total ? { covered: covered, total: total } : null;
  };

  interface Draft {
    id: string;
    node: ChangeMapNode;
    file: string | null;
    start: number | null;
    end: number | null;
  }
  const drafts = new Map<string, Draft>();
  const codeLayer = (x: { type: string; codeLayer?: string | undefined }) => (x.type === "method" ? (x.codeLayer && x.codeLayer !== "otros" ? x.codeLayer : "no_layer") : null);
  /** A piece as the map shows it: one of the chains, one only the paths go through, or one only the code index knows. */
  const draft = async (id: string): Promise<void> => {
    if (drafts.has(id)) return;
    const method = network.method[id], side = !network.type[id];
    const x = pieces.get(id)?.t ?? {
      id: id, type: side ? "method" : network.type[id]!, name: side ? id.slice(id.lastIndexOf("#") + 1) : network.name[id]!,
      c: side ? brainNames.indexOf(id.slice(2, id.indexOf("/"))) : network.brain[id]!, codeLayer: method?.layer ?? (side ? "interface" : undefined), ev: method?.ev ?? (side ? `${stripBrain(id.slice(2, id.lastIndexOf("#")), id.slice(2, id.indexOf("/")))}#L${symbolLine.get(id) ?? 1}` : undefined),
    };
    const brain = brainOf(x.c as number);
    const own = ownBrains.has(brain);
    let file: string | null = null; // repo:path, no brain prefix
    let ev: string | null = null;
    let state: ChangeMapNode["state"] = "affected";
    let coverage: CoverageRatio | null = null;
    let start: number | null = null;
    let end: number | null = null;
    const related = relatedFiles.get(brain);
    if (x.type === "method") {
      const mp = methodParts(id);
      file = mp.file;
      ev = x.ev ?? null;
      const key = `${brain}/${mp.file}#${mp.symbol}`;
      if (changed.has(key)) state = "changed";
      else if (related?.has(file)) state = "related";
      const r = await rangeOf(brain, mp.file, mp.symbol);
      if (r) {
        start = r.line;
        end = r.end;
      } else if (x.ev) {
        start = lineOfEvidence(x.ev);
        end = start;
      }
    } else {
      const fs = filesOf(id);
      file = fs[0] ?? null;
      const n = byId.get(id);
      if (x.type === "endpoint") {
        ev = (n?.at?.["evidence"] as string | undefined) ?? null;
        const line = lineOfEvidence(ev);
        const defLine = file && own && line !== null && changedLines.get(`${brain}/${file}`)?.has(line);
        if (own && (handlerChanged(id) || servedChanged.has(id) || defLine)) state = "changed";
        else if (file && related?.has(file)) state = "related";
      } else if (x.type === "table") {
        ev = (n?.at?.["schema"] as string | undefined) ?? null;
        if (own && fs.some((f) => changedFiles.has(`${brain}/${f}`))) state = "changed";
        else if (fs.some((f) => related?.has(f))) state = "related";
      } else if (x.type === "screen") {
        ev = screens.get(id)?.evidence ?? null;
        if (own && screenChanged(id)) state = "changed";
        else if (fs.some((f) => related?.has(f))) state = "related";
      } else if (x.type === "file" || x.type === "component") {
        ev = file;
        if (own && file && changedFiles.has(`${brain}/${file}`)) state = "changed";
        else if (file && related?.has(file)) state = "related";
      }
    }
    // Coverage of the lines the change touches, for what lives in the change's own repo.
    const part = partOf(brain, file);
    const inPart = part && file ? file.slice(part.repo.length + 1) : null;
    const rel = part && inPart !== null ? withPrefix(inPart, part.prefix) : null;
    if (rel !== null && (x.type === "method" || x.type === "file" || x.type === "component" || x.type === "screen")) {
      coverage = x.type === "method" ? (start !== null && end !== null ? covOf(rel, start, end) : null) : covOf(rel, 0, Number.MAX_SAFE_INTEGER);
    }
    drafts.set(id, {
      id: id,
      file: file,
      start: start,
      end: end,
      node: {
        id: id,
        type: x.type,
        layer: codeLayer(x),
        front: x.type === "method" ? (side ? true : !!method?.front) : false,
        name: x.name,
        brain: brain,
        state: state,
        cases: [],
        coverage: coverage,
        ev: ev,
        file: part && inPart !== null && part.changedPaths.includes(inPart) ? rel : null,
      },
    });
  };
  for (const id of [...inMap].sort(cmp)) await draft(id);

  // ------------------------------------------------------------------ what the walks leave out
  // A component that only draws reaches no data, so no walk keeps it. If it changes, it hangs from whoever draws it.
  const aside = new Map<string, string[]>();
  const sideIds = new Set<string>();
  for (const key of sourceKeys) {
    const mid = `m:${key}`;
    if (network.type[mid]) continue;
    const seen = new Set([mid]), queue = [mid];
    const links: Array<[string, string]> = [];
    let found = false;
    for (let i = 0; i < queue.length; i++) for (const c of codeCallers.get(queue[i]!) ?? []) {
      if (TEST_FILE.test(c.slice(0, c.lastIndexOf("#")))) continue;
      links.push([c, queue[i]!]);
      if (network.type[c]) found = true;
      else if (!seen.has(c)) { seen.add(c); queue.push(c); }
    }
    if (!found || (classes.has(mid) && Object.keys(network.method).some((m) => m.startsWith(`${mid}.`)))) continue;
    for (const [from, to] of links) { const l = aside.get(from) ?? aside.set(from, []).get(from)!; if (!l.includes(to)) l.push(to); }
    for (const x of seen) sideIds.add(x);
  }

  // ------------------------------------------------------------------ use cases
  /** The pieces by file (with the brain), for a rule's `repo:path#Ln`. */
  const byFile = new Map<string, string[]>();
  const inFile = (file: string, id: string) => { const l = byFile.get(file) ?? byFile.set(file, []).get(file)!; if (!l.includes(id)) l.push(id); };
  for (const id of [...Object.keys(network.method), ...sideIds]) inFile(id.slice(2, id.lastIndexOf("#")), id);
  for (const n of dataNodes) if (["screen", "component", "endpoint"].includes(n.t)) for (const f of filesOf(n.id)) inFile(`${brainOf(n.c)}/${f}`, n.id);
  const spanOf = async (id: string) => {
    if (!id.startsWith("m:")) {
      const route = routeLines.get(id);
      return route && byId.get(id)?.t === "screen" ? { line: route.from, end: route.to } : null;
    }
    const brain = id.slice(2, id.indexOf("/"));
    return rangeOf(brain, stripBrain(id.slice(2, id.lastIndexOf("#")), brain), id.slice(id.lastIndexOf("#") + 1));
  };
  const piecesOf = async (raw: string, featureBrain: string | null): Promise<string[]> => {
    let ref = raw, brain = featureBrain;
    const i = ref.indexOf("/");
    if (i > 0 && brainNames.includes(ref.slice(0, i)) && ref.indexOf(":") > i) {
      brain = ref.slice(0, i);
      ref = ref.slice(i + 1);
    }
    const { file, from, to } = linesOf(ref);
    let pool = brain ? (byFile.get(`${brain}/${file}`) ?? []) : [];
    if (!pool.length) pool = brainNames.flatMap((b) => byFile.get(`${b}/${file}`) ?? []);
    const methods = pool.filter((id) => id.startsWith("m:"));
    if (from === null) return methods.length ? methods : pool;
    const hits: Array<{ id: string; size: number }> = [];
    for (const id of pool) {
      // A screen is also in the file of its page, where the lines of its route say nothing.
      if (byId.get(id)?.t === "screen" && routeLines.get(id)?.file !== `${brain}/${file}`) continue;
      const s = await spanOf(id);
      if (s && s.line <= to! && from <= s.end) hits.push({ id: id, size: s.end - s.line });
    }
    // The innermost one: a function inside a hook, not the hook.
    const least = Math.min(...hits.map((h) => h.size));
    const inner = hits.filter((h) => h.size === least).map((h) => h.id);
    // No piece holds the line (a component's page, a file): the one of that file that is not a method stands for it.
    return inner.length ? inner : pool.filter((id) => byId.get(id)?.t === "component");
  };
  const slug = (id: string) => id.slice(id.indexOf("/") + 1);
  const featuresOf = new Map<string, Set<string>>();
  for (const f of (data.features ?? []) as unknown as Card[]) for (const w of f.walks ?? []) (featuresOf.get(w.endpoint) ?? featuresOf.set(w.endpoint, new Set()).get(w.endpoint)!).add(slug(f.id));
  const cases = [];
  for (const c of input.cases) {
    const featureBrain = c.feature.id.includes("/") ? c.feature.id.slice(0, c.feature.id.indexOf("/")) : null;
    const rules = [];
    for (const rule of c.rules) rules.push({ id: rule.id, pieces: [...new Set((await Promise.all(rule.files.map((f) => piecesOf(f, featureBrain)))).flat())] });
    cases.push({ id: c.id, rules: rules, features: new Set([c.feature.id, ...(c.twins ?? [])].map(slug)) });
  }
  for (const id of sideIds) await draft(id);
  const changedIds = new Set([...drafts.values()].filter((d) => d.node.state === "changed").map((d) => d.id));
  for (const key of sourceKeys) for (const id of standIn.get(key) ?? []) if (id.startsWith("m:")) changedIds.add(id);
  const read = casePaths({ network: network, walks: walks, executors: executors, classes: classes, aside: aside, changed: changedIds, cases: cases, featuresOf: featuresOf });
  const ofCase = new Map<string, Set<string>>();
  for (const c of read.cases) {
    const ids = [...c.paths.flatMap((p) => [...p.from.flat(), ...p.entry, ...p.branches.flatMap((b) => [...b.steps, ...b.data])].map((x) => x.id)), ...c.others];
    for (const id of ids) await draft(id);
    if (c.id) for (const id of ids) if (!c.others.includes(id)) (ofCase.get(id) ?? ofCase.set(id, new Set()).get(id)!).add(c.id);
  }
  if (!read.cases.some((c) => c.paths.length) && (changed.size || ownPaths.length)) notices.push("None of the changed code is in a chain of the index: the map is empty.");
  for (const [id, xs] of ofCase) drafts.get(id)!.node.cases = [...xs].sort(cmp);

  // ------------------------------------------------------------------ what changes and is no step
  const unplaced = new Map<string, string[]>();
  const toDiff = (file: string) => {
    const brain = file.slice(0, file.indexOf("/")), f = stripBrain(file, brain), part = partOf(brain, f);
    return part ? withPrefix(f.slice(part.repo.length + 1), part.prefix) : f;
  };
  const drawnMethods = [...read.placed].filter((id) => id.startsWith("m:"));
  for (const key of sourceKeys) {
    const mid = `m:${key}`;
    // Its own step, the endpoint or table it stands for, or, for a class, any of its methods.
    if ((standIn.get(key) ?? []).concat(mid).some((id) => read.placed.has(id)) || drawnMethods.some((m) => m.startsWith(`${mid}.`))) continue;
    const file = key.slice(0, key.lastIndexOf("#"));
    if ([...read.placed].some((id) => byId.get(id)?.t === "table" && filesOf(id).some((f) => `${brainOf(byId.get(id)!.c)}/${f}` === file))) continue;
    (unplaced.get(toDiff(file)) ?? unplaced.set(toDiff(file), []).get(toDiff(file))!).push(key.slice(key.lastIndexOf("#") + 1));
  }
  for (const f of withoutSymbols) if (!unplaced.has(toDiff(f))) unplaced.set(toDiff(f), []);

  if (approximated) notices.push("Some symbols have no recorded end line in the index: each one was taken to end where the next starts, so its coverage and its use cases may include a few lines beside it.");

  // ------------------------------------------------------------------ brains
  // The brains in the direction of the calls: the one that calls others the most and receives the least goes first.
  const brainIndex = new Map<string, number>();
  const present: string[] = [];
  const balance = new Map<string, number>();
  for (const d of drafts.values()) if (!present.includes(d.node.brain)) present.push(d.node.brain);
  present.sort((a, b) => brainNames.indexOf(a) - brainNames.indexOf(b));
  for (const e of edges) {
    const a = drafts.get(e.from)!.node.brain;
    const b = drafts.get(e.to)!.node.brain;
    if (!e.crosses && a === b) continue;
    if (a === b) continue;
    balance.set(a, (balance.get(a) ?? 0) - 1);
    balance.set(b, (balance.get(b) ?? 0) + 1);
  }
  const brains = present.sort((a, b) => (balance.get(a) ?? 0) - (balance.get(b) ?? 0) || brainNames.indexOf(a) - brainNames.indexOf(b));
  brains.forEach((b, i) => brainIndex.set(b, i));

  const nodes = [...drafts.values()].map((d) => ({ ...d.node }));
  nodes.sort((a, b) => brainIndex.get(a.brain)! - brainIndex.get(b.brain)! || cmp(a.type, b.type) || cmp(a.id, b.id));
  const outEdges = edges.map((e) => ({ from: e.from, to: e.to, verb: e.verb, crosses: drafts.get(e.from)!.node.brain !== drafts.get(e.to)!.node.brain })).sort((a, b) => cmp(a.from, b.from) || cmp(a.to, b.to) || cmp(a.verb, b.verb));
  return { brains: brains, nodes: nodes, edges: outEdges, cases: read.cases, unplaced: [...unplaced].sort((a, b) => cmp(a[0], b[0])).map(([path, symbols]) => ({ path: path, symbols: symbols.sort(cmp) })), notices: notices };
}
