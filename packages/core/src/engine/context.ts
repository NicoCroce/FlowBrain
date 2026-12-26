import { extractorNotice, readExtractorReports } from "../extractor-reports.js";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { cmp } from "../canonical.js";
import { normalizeEol } from "../paths.js";
import type { Outputs } from "../compile.js";
import { END_MARK, START_MARK, withoutLegacyBacklinks } from "../render.js";
import type { Card } from "../features.js";
import { loadExcluded, type Exclusion } from "../excluded.js";
import { loadNotProduct, type NotProductMark } from "../not-product.js";
import type { Contract, Graph, GraphEdge, GraphNode } from "../schema.js";
import { updateHeads, createCodeIndex, type CodeIndex } from "./code.js";
import { readProfileReports, type BriefProfileReport } from "./profile.js";
import { readGraph } from "./graph-io.js";
import { loadArchitecture, type ArchitectureRules } from "./structure.js";
import { readCards } from "./cards-io.js";
import { staleGraph } from "../fs.js";

/** Everything the engine needs, already indexed. Immutable once built. */
export interface Context {
  graph: Graph;
  node: Map<string, GraphNode>;
  outgoing: Map<string, GraphEdge[]>;
  incoming: Map<string, GraphEdge[]>;
  contracts: Map<string, Contract>;
  /** Prose of each page (without frontmatter or backlinks), by node id. */
  prose: Map<string, string>;
  /** Features, symbols, invocations and accesses by method. `null` if the brain has no code index. */
  code: CodeIndex | null;
  /** Notes pending review (`_drafts/notes/<id>.md`), by file name: what someone saw that contradicts the brain. */
  notes: Map<string, string[]>;
  /** What is marked as not product (`not-product.yaml`): it is not listed as unassigned. Absent: nothing marked. */
  notProduct?: NotProductMark[];
  /** What a person left out of the fidelity analysis (`excluded.yaml`, dec. 409). Absent: nothing. */
  excluded?: Exclusion[];
  /** The rules the project declares about its layers and import cycles (`architecture.yaml`, dec. 398). Absent: none. */
  architectureRules?: ArchitectureRules;
  /** What each repo's profile left at indexing time (`_build/profile`, dec. 285-287). Absent: none. */
  profiles?: BriefProfileReport[];
}

/** File name of a node's notes: its id with whatever is not a letter, digit or dash turned into `_`. */
export const noteKey = (id: string) => id.replace(/[^a-z0-9-]+/gi, "_");
export const notesOf = (ctx: Context, id: string): string[] => ctx.notes.get(noteKey(id)) ?? [];

export function createContext(graph: Graph, contracts: Contract[], prose: Map<string, string>, code: CodeIndex | null = null, notes: Map<string, string[]> = new Map()): Context {
  const node = new Map(graph.nodes.map((n) => [n.id, n]));
  const outgoing = new Map<string, GraphEdge[]>();
  const incoming = new Map<string, GraphEdge[]>();
  for (const e of graph.edges) {
    (outgoing.get(e.from) ?? outgoing.set(e.from, []).get(e.from)!).push(e);
    (incoming.get(e.to) ?? incoming.set(e.to, []).get(e.to)!).push(e);
  }
  return { graph, node: node, outgoing: outgoing, incoming: incoming, contracts: new Map(contracts.map((c) => [c.svc, c])), prose: prose, code: code, notes: notes };
}

/** Page body → prose: without the backlinks section and without extra whitespace. */
export function extractProse(pageContent: string): string {
  const text = normalizeEol(pageContent.replace(/^\uFEFF/, ""));
  const closing = /^---[ \t]*$/m.exec(text.slice(4));
  let body = withoutLegacyBacklinks(closing ? text.slice(4 + closing.index + closing[0].length) : text);
  const i = body.indexOf(START_MARK);
  const f = body.indexOf(END_MARK);
  if (i !== -1 && f > i) body = body.slice(0, i) + body.slice(f + END_MARK.length);
  return body.trim();
}

/** Context from the output of `compile` (without touching disk). */
export function outputsContext(s: Outputs, contracts: Contract[], sources?: { files: string[]; extractions: string[] }): Context {
  const prose = new Map<string, string>();
  for (const n of s.graph.nodes) {
    if (n.page && s.pages[n.page] !== undefined) prose.set(n.id, extractProse(s.pages[n.page]!));
  }
  const code = sources ? createCodeIndex(s.graph, s.features, sources.files, sources.extractions) : null;
  return createContext(s.graph, contracts, prose, code);
}

async function jsonOf(dir: string): Promise<string[]> {
  let names: string[] = [];
  try {
    names = (await readdir(dir)).filter((n) => n.endsWith(".json")).sort(cmp);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  return Promise.all(names.map((n) => readFile(join(dir, n), "utf8")));
}

/** Context from a brain already compiled on disk (`_build/graph.json`). */
export async function loadContext(root: string): Promise<Context> {
  const graph = await readGraph(root);
  const contracts: Contract[] = [];
  let names: string[] = [];
  try {
    names = (await readdir(join(root, "_build/contracts"))).filter((n) => n.endsWith(".json")).sort(cmp);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  for (const n of names) contracts.push(JSON.parse(await readFile(join(root, "_build/contracts", n), "utf8")) as Contract);
  const prose = new Map<string, string>();
  for (const n of graph.nodes) {
    if (!n.page) continue;
    // A page the graph names and is not there (another branch, a deleted file): the rest is still read, and `staleGraph` says it.
    const text = await readFile(join(root, n.page), "utf8").catch((e: NodeJS.ErrnoException) => { if (e.code === "ENOENT") return null; throw e; });
    if (text !== null) prose.set(n.id, extractProse(text));
  }
  // Always through `readCards`: the file stores the walks as a shared DAG (format 2) and validates the version.
  const cards = await readCards(root);
  const files = await jsonOf(join(root, "_build/files"));
  const code = files.length ? createCodeIndex(graph, cards, files, await jsonOf(join(root, "_build/extraction"))) : null;
  if (code) {
    await updateHeads(code, root);
    const old = await staleGraph(root, graph);
    if (old) code.oldGraph = old;
    const extractors = (await readExtractorReports(root)).map(extractorNotice).filter((x): x is string => x !== null);
    if (extractors.length) code.extractorNotices = extractors;
  }
  const notes = new Map<string, string[]>();
  const notesDir = join(root, "_drafts/notes");
  for (const n of (await readdir(notesDir).catch(() => [] as string[])).filter((x) => x.endsWith(".md")).sort(cmp)) {
    const lines = (await readFile(join(notesDir, n), "utf8")).split(/\r?\n/).filter((l) => l.startsWith("- ")).map((l) => l.slice(2).trim());
    if (lines.length) notes.set(n.slice(0, -3), lines);
  }
  const [notProduct, architectureRules, excluded] = await Promise.all([loadNotProduct(root), loadArchitecture(root), loadExcluded(root)]);
  const profiles = await readProfileReports(root);
  return { ...createContext(graph, contracts, prose, code, notes), ...(notProduct.length ? { notProduct: notProduct } : {}), ...(architectureRules ? { architectureRules } : {}), ...(excluded.length ? { excluded } : {}), ...(profiles.length ? { profiles: profiles } : {}) };
}
