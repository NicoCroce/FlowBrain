import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { cmp, cmpTuple, stringifyCanonical } from "./canonical.js";
import { compile, type Source } from "./compile.js";
import { compileDir, readInputs, writeOutputs } from "./fs.js";
import { dubiousKey, EVIDENCE, VERIFICATION_PATH, VerificationSchema, type Dubious, type Graph, type GraphEdge } from "./schema.js";

/**
 * Verifier (`flowbrain verify`). For each edge with evidence it checks that the file exists in the repo's local clone, that
 * the line exists and, if `_build/files/<repo>.json` records a symbol at that line, that the line still names it. Those that
 * fail stay in `_build/verification.json` and `compile` marks them `dubious`.
 */

/**
 * Repo file reader: returns the file's lines, `null` if the file does not exist and `undefined` if the repo is not
 * available locally (its edges cannot be verified).
 */
export type RepoReader = (repo: string, path: string) => Promise<string[] | null | undefined>;

export interface VerificationResult {
  dubious: Dubious[];
  /** Dubious edges that were not in the previous verification (they make CI fail). */
  new: Dubious[];
  /** They were dubious and now their evidence exists again. */
  recovered: Dubious[];
  verified: number;
  unverifiable: Array<{ repo: string; edges: number }>;
}

/** Symbols by `repo:path` → line → names, from `_build/files/*.json`. */
export function symbolIndex(files: Source[]): Map<string, Map<number, string[]>> {
  const out = new Map<string, Map<number, string[]>>();
  for (const f of files) {
    let j: { repo?: string; files?: Array<{ path: string; symbols: Array<{ line: number; name: string }> }> };
    try {
      j = JSON.parse(f.content) as typeof j;
    } catch {
      continue;
    }
    for (const a of j.files ?? []) {
      const m = new Map<number, string[]>();
      for (const s of a.symbols) m.set(s.line, [...(m.get(s.line) ?? []), s.name]);
      out.set(`${j.repo}:${a.path}`, m);
    }
  }
  return out;
}

export async function verifyEdges(
  graph: Graph,
  read: RepoReader,
  symbols: Map<string, Map<number, string[]>>,
  previous: Dubious[] = [],
): Promise<VerificationResult> {
  const dubious: Dubious[] = [];
  const notAvailable = new Map<string, number>();
  let verified = 0;
  const edges = graph.edges.filter((e): e is GraphEdge & { evidence: string } => e.evidence !== null && e.status !== "deprecated");
  for (const e of edges) {
    const m = EVIDENCE.exec(e.evidence);
    if (!m) continue;
    const [, repo, path, lines] = m as unknown as [string, string, string, string | undefined];
    const content = await read(repo, path);
    if (content === undefined) {
      notAvailable.set(repo, (notAvailable.get(repo) ?? 0) + 1);
      continue;
    }
    verified++;
    const flagDubious = (reason: string) => dubious.push({ from: e.from, endpoint: e.endpoint, evidence: e.evidence, to: e.to, reason: reason, verb: e.verb });
    if (content === null) {
      flagDubious("file does not exist");
      continue;
    }
    if (!lines) continue;
    const [from, until] = lines.replace(/#L/, "").split("-L").map(Number) as [number, number | undefined];
    const last = until ?? from;
    if (last > content.length) {
      flagDubious(`line ${last} outside the file (${content.length} lines)`);
      continue;
    }
    const expected = symbols.get(`${repo}:${path}`)?.get(from);
    // Methods are stored as `Class.method`; the line only shows the method's name.
    if (expected && !expected.some((s) => (content[from - 1] ?? "").includes(s.slice(s.lastIndexOf(".") + 1)))) {
      flagDubious(`line ${from} no longer contains \`${expected.join("`, `")}\``);
    }
  }
  // Dubious edges of unavailable repos are kept: a missing clone is no evidence of anything.
  for (const d of previous) {
    const repo = EVIDENCE.exec(d.evidence)?.[1];
    if (repo && notAvailable.has(repo) && edges.some((e) => dubiousKey(e) === dubiousKey(d))) dubious.push(d);
  }
  const order = (a: Dubious, b: Dubious) => cmpTuple([a.from, a.verb, a.to, a.endpoint ?? "", a.evidence], [b.from, b.verb, b.to, b.endpoint ?? "", b.evidence]);
  const current = [...new Map(dubious.map((d) => [dubiousKey(d), d])).values()].sort(order);
  const previousKeys = new Set(previous.map(dubiousKey));
  const now = new Set(current.map(dubiousKey));
  return {
    dubious: current,
    new: current.filter((d) => !previousKeys.has(dubiousKey(d))),
    recovered: previous.filter((d) => !now.has(dubiousKey(d))).sort(order),
    verified: verified,
    unverifiable: [...notAvailable].map(([repo, n]) => ({ repo, edges: n })).sort((a, b) => cmp(a.repo, b.repo)),
  };
}

/** Page nodes not verified in `days` days (or never), relative to `today` (YYYY-MM-DD). */
export function unverifiedNodes(graph: Graph, today: string, days: number): Array<{ id: string; verified: string | null }> {
  const limit = new Date(Date.parse(`${today}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
  return graph.nodes
    .filter((n) => n.page !== null && (n.verified === null || n.verified < limit))
    .map((n) => ({ id: n.id, verified: n.verified }))
    .sort((a, b) => cmp(a.id, b.id));
}

const withoutPrefix = (id: string) => id.slice(id.indexOf("-") + 1);

/** Resolves each repo's local clone: explicit map or a folder with its id, the id without prefix or an alias. */
export async function locateRepos(graph: Graph, map: Record<string, string>, folders: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>(Object.entries(map));
  for (const n of graph.nodes.filter((x) => x.type === "repo" && !out.has(x.id))) {
    for (const c of folders) {
      for (const name of [n.id, withoutPrefix(n.id), ...n.aliases]) {
        const path = join(c, name);
        if (await stat(path).then((s) => s.isDirectory(), () => false)) {
          out.set(n.id, path);
          break;
        }
      }
      if (out.has(n.id)) break;
    }
  }
  return out;
}

export async function readVerification(root: string): Promise<Dubious[]> {
  const t = await readFile(join(root, VERIFICATION_PATH), "utf8").catch(() => null);
  if (t === null) return [];
  return VerificationSchema.parse(JSON.parse(t)).dubious;
}

/**
 * `flowbrain verify`: compiles in memory, verifies, writes `_build/verification.json` and recompiles so `graph.json`
 * reflects the `dubious` ones. Reads limited to the local clones.
 */
export async function verifyDir(
  root: string,
  options: { repos?: Record<string, string>; folders?: string[]; today: string; days?: number },
): Promise<VerificationResult & { unverified: Array<{ id: string; verified: string | null }>; written: string[] }> {
  const entries = await readInputs(root);
  const { graph } = compile(entries);
  const clones = await locateRepos(graph, options.repos ?? {}, options.folders ?? []);
  const cache = new Map<string, Promise<string[] | null>>();
  const read: RepoReader = (repo, path) => {
    const base = clones.get(repo);
    if (base === undefined) return Promise.resolve(undefined);
    const k = `${repo}:${path}`;
    if (!cache.has(k)) {
      cache.set(
        k,
        readFile(join(base, path), "utf8").then(
          (t) => t.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n"),
          // A folder exists even if it cannot be read as text (evidence of a feat's `code`).
          (e: NodeJS.ErrnoException) => (e.code === "EISDIR" ? [] : null),
        ),
      );
    }
    return cache.get(k)!;
  };
  const r = await verifyEdges(graph, read, symbolIndex(entries.files), await readVerification(root));
  const written = await writeOutputs(root, {
    graph,
    generated: { [VERIFICATION_PATH]: stringifyCanonical({ dubious: r.dubious, version: 1 }) },
    pages: {},
    features: [],
  });
  const s = await compileDir(root);
  written.push(...s.written);
  return { ...r, unverified: unverifiedNodes(s.outputs.graph, options.today, options.days ?? 90), written: [...new Set(written)].sort(cmp) };
}
