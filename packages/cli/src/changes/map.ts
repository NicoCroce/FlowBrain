import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { flowNetwork, traceability, traceView, traceWalks, cmp, withPrefix, type Card, type ChangeCase, type ChangeMap, type ChangeMapNode, type CoverageRatio, type FlowNetwork, type LineCoverage, type NetworkEntry, type Registry, type Step, type TraceView, type TraceWalk, type Traceability } from "@flowbrain/core";
import { registryViewerData } from "../brains.js";

/**
 * The map of a change ("Map 2D" of the change's detail): the end-to-end chain (screen → hook → endpoint → service →
 * repository → table, across brains) of the pieces the change touches, with the use cases each piece belongs to.
 *
 * It is the same reading the viewer does in the browser (`flowNetwork` over the same entry, `traceability` and `traceView`
 * of each piece), computed here over a registry whose brain may be a copy indexed from the change's code. Nothing is cut:
 * whatever could not be placed or measured goes to `notices`.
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
  const empty = (why: string): ChangeMap => ({ brains: [], nodes: [], edges: [], notices: [...notices, why] });
  const data: ViewerData | null = await registryViewerData(input.registry);
  if (!data) return empty("No brain of the registry is indexed: there is no map to draw.");
  const brainNames = (data.brains as Array<{ name: string }>).map((b) => b.name);
  const ownParts = input.own.filter((p) => brainNames.includes(p.brain));
  for (const p of input.own) if (!ownParts.includes(p)) notices.push(`Brain ${p.brain} is not indexed in the registry: there is no map to draw.`);
  if (!ownParts.length) return { brains: [], nodes: [], edges: [], notices: notices };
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
      const nodes = nodesOfFile.get(key.split("#")[0]!) ?? [];
      const first = nodes.filter((id) => byId.get(id)!.t !== "file");
      own.push(...(first.length ? first : nodes));
    }
    for (const id of own) origins.add(id);
    standIn.set(key, own);
  }
  // A changed file with no symbol at all (a template, a view): it is its file's pieces that changed.
  const withSymbols = new Set(sourceKeys.map((k) => k.split("#")[0]!));
  const changedSymbolPaths = new Set(ownParts.flatMap((p) => [...p.changed.values()].map((v) => `${p.brain}/${p.repo}:${v.path}`)));
  let withoutSymbols = 0;
  for (const { path, file } of [...ownPaths].sort((a, b) => cmp(a.file, b.file))) {
    if (TEST_FILE.test(path)) continue;
    if (withSymbols.has(file) || changedSymbolPaths.has(file)) continue;
    const nodes = (nodesOfFile.get(file) ?? []).filter((id) => byId.get(id)!.t !== "file");
    const use = nodes.length ? nodes : (nodesOfFile.get(file) ?? []);
    if (use.length) for (const id of use) origins.add(id);
    else withoutSymbols++;
  }

  // ------------------------------------------------------------------ the chain of each origin, joined
  interface Piece {
    id: string;
    t: Traceability["nodes"][number];
    key: number | null;
    dist: number;
  }
  const pieces = new Map<string, Piece>();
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
    for (const x of v.nodes) {
      const k = v.column[x.id];
      const old = pieces.get(x.id);
      if (!old) pieces.set(x.id, { id: x.id, t: x, key: k ? k.key : null, dist: x.dist });
      else if (k && (old.key === null || k.key < old.key)) old.key = k.key;
    }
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
  // The edges of a file that is not drawn go to its methods, so nobody is left hanging.
  edges = edges.filter((e) => !dropped.has(e.from) && !dropped.has(e.to));
  const linked = new Set(edges.flatMap((e) => [e.from, e.to]));
  // A piece with no relation left is no part of a chain: a service that only contained, an origin with nothing around it.
  const inMap = new Set([...pieces.keys()].filter((id) => keep(id) && !dropped.has(id) && linked.has(id)));
  const notInMap = sourceKeys.filter((key) => !(standIn.get(key) ?? []).some((id) => inMap.has(id)));
  if (notInMap.length) notices.push(`${notInMap.length} changed ${notInMap.length === 1 ? "symbol is" : "symbols are"} in no chain of the index (nothing reaches them nor do they reach anything the map draws): ${notInMap.map((k) => k.slice(k.indexOf("/") + 1)).join(", ")}.`);
  if (withoutSymbols) notices.push(`${withoutSymbols} changed ${withoutSymbols === 1 ? "file has" : "files have"} no symbol the index knows and no screen or component either: nothing to draw for ${withoutSymbols === 1 ? "it" : "them"}.`);
  if (!inMap.size && !changed.size && !ownPaths.length) notices.push("The change touches no file: there is no map to draw.");
  else if (!inMap.size) notices.push("None of the changed code is in a chain of the index: the map is empty.");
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
    base: number;
    file: string | null;
    start: number | null;
    end: number | null;
  }
  const drafts = new Map<string, Draft>();
  const codeLayer = (x: Traceability["nodes"][number]) => (x.type === "method" ? (x.codeLayer && x.codeLayer !== "otros" ? x.codeLayer : "no_layer") : null);
  for (const id of [...inMap].sort(cmp)) {
    const p = pieces.get(id)!;
    const x = p.t;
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
        if (own && fs.some((f) => changedFiles.has(`${brain}/${f}`))) state = "changed";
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
      base: x.layer + (p.key !== null && x.type === "method" ? p.key / 10 : 0),
      file: file,
      start: start,
      end: end,
      node: {
        id: id,
        type: x.type,
        layer: codeLayer(x),
        front: x.type === "method" ? !!network.method[id]?.front : false,
        name: x.name,
        brain: brain,
        column: 0,
        state: state,
        cases: [],
        coverage: coverage,
        ev: ev,
        file: part && inPart !== null && part.changedPaths.includes(inPart) ? rel : null,
      },
    });
  }
  if (approximated) notices.push("Some symbols have no recorded end line in the index: each one was taken to end where the next starts, so its coverage and its use cases may include a few lines beside it.");

  // ------------------------------------------------------------------ use cases
  const down = new Map<string, string[]>();
  const up = new Map<string, string[]>();
  for (const e of edges) {
    (down.get(e.from) ?? down.set(e.from, []).get(e.from)!).push(e.to);
    (up.get(e.to) ?? up.set(e.to, []).get(e.to)!).push(e.from);
  }
  const reach = (seeds: string[], next: Map<string, string[]>) => {
    const seen = new Set(seeds);
    const queue = [...seeds];
    for (let i = 0; i < queue.length; i++) for (const y of next.get(queue[i]!) ?? []) if (!seen.has(y)) { seen.add(y); queue.push(y); }
    return seen;
  };
  // The map's pieces by file (with the brain), for the rule's `repo:path#Ln`.
  const byFile = new Map<string, Draft[]>();
  for (const d of drafts.values()) {
    if (!d.file) continue;
    const k = `${d.node.brain}\u0000${d.file}`;
    (byFile.get(k) ?? byFile.set(k, []).get(k)!).push(d);
  }
  for (const d of drafts.values()) if (d.node.type === "screen") for (const f of filesOf(d.id)) {
    const k = `${d.node.brain}\u0000${f}`;
    if (!(byFile.get(k) ?? []).includes(d)) (byFile.get(k) ?? byFile.set(k, []).get(k)!).push(d);
  }
  for (const c of [...input.cases].sort((a, b) => cmp(a.id, b.id))) {
    const featureBrain = c.feature.id.includes("/") ? c.feature.id.slice(0, c.feature.id.indexOf("/")) : null;
    const seeds = new Set<string>();
    for (const rule of c.rules) {
      for (const raw of rule.files) {
        let ref = raw;
        let brain = featureBrain;
        const i = ref.indexOf("/");
        if (i > 0 && brainNames.includes(ref.slice(0, i)) && ref.indexOf(":") > i) {
          brain = ref.slice(0, i);
          ref = ref.slice(i + 1);
        }
        const { file, from, to } = linesOf(ref);
        const pools = brain ? [byFile.get(`${brain}\u0000${file}`) ?? []] : brainNames.map((b) => byFile.get(`${b}\u0000${file}`) ?? []);
        let pool = pools.flat();
        if (!pool.length && brain) pool = brainNames.flatMap((b) => byFile.get(`${b}\u0000${file}`) ?? []);
        if (!pool.length) continue;
        const methods = pool.filter((d) => d.node.type === "method");
        const hit = from === null ? methods : methods.filter((d) => d.start !== null && d.end !== null && d.start <= to! && from <= d.end);
        // No method holds the line (a screen, a component, a file): the piece of that file stands for it.
        const use = hit.length ? hit : from === null && methods.length ? methods : pool.filter((d) => d.node.type !== "method");
        for (const d of use) seeds.add(d.id);
      }
    }
    if (!seeds.size) continue;
    const list = [...seeds].sort(cmp);
    const members = new Set([...reach(list, down), ...reach(list, up)]);
    for (const id of members) drafts.get(id)?.node.cases.push(c.id);
  }

  // ------------------------------------------------------------------ columns, brains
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

  for (const brain of brains) {
    const own = [...drafts.values()].filter((d) => d.node.brain === brain).sort((a, b) => a.base - b.base || cmp(a.id, b.id));
    // The diagram's order: one column for each distinct place (kind, then layer and order of calls for the methods).
    const rank = new Map<number, number>();
    for (const d of own) if (!rank.has(d.base)) rank.set(d.base, rank.size);
    const inside = edges.filter((e) => drafts.get(e.from)!.node.brain === brain && drafts.get(e.to)!.node.brain === brain).sort((a, b) => cmp(a.from, b.from) || cmp(a.to, b.to) || cmp(a.verb, b.verb));
    const out = new Map<string, string[]>();
    for (const e of inside) (out.get(e.from) ?? out.set(e.from, []).get(e.from)!).push(e.to);
    // Depth-first, without recursion: the edges that go back (a cycle) are left out of the order; the rest keeps going to the right.
    const state = new Map<string, 1 | 2>();
    const finish: string[] = [];
    const forward = new Map<string, string[]>();
    const hasIn = new Set(inside.map((e) => e.to));
    for (const root of [...own.filter((d) => !hasIn.has(d.id)), ...own]) {
      if (state.has(root.id)) continue;
      const stack: Array<[string, number]> = [[root.id, 0]];
      state.set(root.id, 1);
      forward.set(root.id, []);
      while (stack.length) {
        const top = stack[stack.length - 1]!;
        const list = out.get(top[0]) ?? [];
        if (top[1] < list.length) {
          const h = list[top[1]++]!;
          if (state.get(h) === 1) continue;
          forward.get(top[0])!.push(h);
          if (!state.has(h)) {
            state.set(h, 1);
            forward.set(h, []);
            stack.push([h, 0]);
          }
        } else {
          state.set(top[0], 2);
          finish.push(top[0]);
          stack.pop();
        }
      }
    }
    const level = new Map(own.map((d) => [d.id, rank.get(d.base)!]));
    for (const id of finish.reverse()) for (const h of forward.get(id) ?? []) if (level.get(h)! < level.get(id)! + 1) level.set(h, level.get(id)! + 1);
    const used = [...new Set(level.values())].sort((a, b) => a - b);
    const dense = new Map(used.map((v, i) => [v, i]));
    for (const d of own) d.node.column = dense.get(level.get(d.id)!)!;
  }

  const nodes = [...drafts.values()].map((d) => ({ ...d.node, cases: [...new Set(d.node.cases)].sort(cmp) }));
  nodes.sort((a, b) => brainIndex.get(a.brain)! - brainIndex.get(b.brain)! || a.column - b.column || cmp(a.type, b.type) || cmp(a.id, b.id));
  const outEdges = edges.map((e) => ({ from: e.from, to: e.to, verb: e.verb, crosses: drafts.get(e.from)!.node.brain !== drafts.get(e.to)!.node.brain })).sort((a, b) => cmp(a.from, b.from) || cmp(a.to, b.to) || cmp(a.verb, b.verb));
  return { brains: brains, nodes: nodes, edges: outEdges, notices: notices };
}
