import { compileDirWithViewer } from "@flowbrain/viewer";
import { keepSeen } from "./rules-review.js";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, delimiter, join, resolve } from "node:path";
import { bringOldFormat, oldFormatNotices, oldIndexFiles, extractorNotice, readExtractorReports, toPosix, warn, profileNotices, lockBrain, loadContext, cmp, commitOf, CompileError, onlyInIndex, isWithin, IS_TEST, formatError, unlinkedByType, staleGraph, readGraph, GRAPH_FORMAT, INDEX_VERSION, indexVersion, ANALYSIS_VERSION, ANALYSIS_FILE, analysisVersion, REPOS_FOLDER, type Context, type Progress } from "@flowbrain/core";
import { writeIndex, index, type ExtractorsOptions, type IndexResult } from "@flowbrain/parsers";
import { missingHooks } from "./init.js";
import { L } from "./locale.js";
import { readBrainQuestions } from "./questions.js";

/**
 * Whether a compiled brain was indexed or compiled by an earlier FlowBrain whose formats this one replaced: some repo's
 * manifest (`_build/files/<repo>.json`) has an older `INDEX_VERSION`, or `_build/graph.json` an older `GRAPH_FORMAT`
 * (a graph without `version` predates 0.12). After an update that changes them, the whole project has to be reindexed.
 * A brain that was never compiled is not "outdated": it is missing, which the menu handles on its own.
 */
export function indexOutdated(root: string): boolean {
  const graph = join(root, "_build/graph.json");
  if (!existsSync(graph)) return false;
  try {
    const version = (JSON.parse(readFileSync(graph, "utf8")) as { version?: unknown }).version;
    if (typeof version !== "number" || version < GRAPH_FORMAT) return true;
  } catch {
    /* an unreadable graph is reported by compile, not here */
  }
  const dir = join(root, "_build/files");
  try {
    return readdirSync(dir).filter((n) => n.endsWith(".json")).some((n) => {
      try {
        return indexVersion(JSON.parse(readFileSync(join(dir, n), "utf8")) as { version?: unknown }) < INDEX_VERSION;
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  }
}

/** Whether the model already analyzed a brain: it has a project profile, per-repo files or the notes of the layout before 0.15. */
export function hasAnalysis(root: string): boolean {
  return existsSync(join(root, "profile.md")) || existsSync(join(root, "profiles")) || existsSync(join(root, REPOS_FOLDER));
}

/**
 * The version of a brain's last full analysis (dec. 322): the one stamped in `analysis.json`, 1 for an analysis made
 * before the stamp existed (so an update does not force every project to analyze again), and null if it was never analyzed.
 */
export function analysisVersionOf(root: string): number | null {
  const file = join(root, ANALYSIS_FILE);
  if (existsSync(file)) {
    try {
      return analysisVersion(JSON.parse(readFileSync(file, "utf8")) as { version?: unknown });
    } catch {
      return 1;
    }
  }
  return hasAnalysis(root) ? 1 : null;
}

/** Whether a brain was analyzed by an earlier FlowBrain whose analysis this version replaced: it has to be analyzed again from scratch. */
export function analysisOutdated(root: string): boolean {
  const v = analysisVersionOf(root);
  return v !== null && v < ANALYSIS_VERSION;
}

/** Stamps a finished full analysis in the brain's folder: this version's `ANALYSIS_VERSION` and the date. */
export async function stampAnalysis(root: string, now: Date = new Date()): Promise<void> {
  await writeFile(join(root, ANALYSIS_FILE), JSON.stringify({ version: ANALYSIS_VERSION, date: now.toISOString().slice(0, 10) }, null, 2) + "\n");
}

/**
 * A list of folders in a single variable (`FLOWBRAIN_REPOS`, `--repos`, `PATH`): separated by `path.delimiter`
 * (`:` on macOS and Linux, `;` on Windows, where `:` is part of `C:\`).
 */
export function folderList(v: string | undefined, separator: string = delimiter): string[] {
  return (v ?? "").split(separator).filter(Boolean);
}

/**
 * `sync`, `status` and `doctor`: keep the brain up to date and know what it is missing. The repo manifest is what
 * `flowbrain index` already writes in `_build/files/<repo>.json`: the id, the indexed commit and the clone path relative to the
 * brain. If the clone is not there (another machine), it is looked up by folder name in `--repos` / `FLOWBRAIN_REPOS`.
 */

export interface IndexedRepo {
  repo: string;
  /** HEAD commit when indexing; `null` if the clone was not a git repo. */
  indexed: string | null;
  /** Absolute path of the clone, or `null` if it was not found. */
  clone: string | null;
  /** Current HEAD of the clone. */
  current: string | null;
  /**
   * `previous version`: it was indexed by a FlowBrain that did not see everything the current one sees (external effects, …): reindex.
   * `later version`: it was indexed by a newer FlowBrain; this one does not read it halfway nor overwrite it without `--force` (dec. 294).
   * `unreadable`: the manifest (`_build/files/<repo>.json`) could not be read (half written or edited by hand).
   */
  status: "up to date" | "stale" | "no clone" | "no commit" | "previous version" | "later version" | "unreadable";
}

const exists = (p: string) => stat(p).then((s) => s.isDirectory(), () => false);

export async function indexedRepos(root: string, folders: string[] = []): Promise<IndexedRepo[]> {
  const dir = join(root, "_build/files");
  const names = (await readdir(dir).catch(() => [] as string[])).filter((n) => n.endsWith(".json")).sort(cmp);
  const out: IndexedRepo[] = [];
  for (const n of names) {
    let j: { repo?: string; commit?: string; root?: string; raiz?: string; version?: number };
    try {
      j = JSON.parse(await readFile(join(dir, n), "utf8")) as typeof j;
    } catch {
      // It used to be skipped silently: the repo vanished from `status` and was never reindexed again (audit C, M9).
      out.push({ repo: n.slice(0, -".json".length), indexed: null, clone: null, current: null, status: "unreadable" });
      continue;
    }
    if (!j.repo) continue;
    // `raiz`: its name before the English rename; with it, `sync` still finds the clone and indexes it again.
    const folder = j.root ?? j.raiz;
    const jr = folder ? toPosix(folder) : null;
    const candidates = [...(jr ? [resolve(root, jr)] : []), ...(jr ? folders.map((c) => join(c, basename(resolve(root, jr)))) : [])];
    let clone: string | null = null;
    for (const c of candidates) if (await exists(c)) { clone = c; break; }
    const current = clone ? await commitOf(clone) : null;
    const indexed = j.commit ?? null;
    const status = indexVersion(j) > INDEX_VERSION ? "later version" : !clone ? "no clone" : indexVersion(j) < INDEX_VERSION ? "previous version" : !indexed || !current ? "no commit" : indexed === current ? "up to date" : "stale";
    out.push({ repo: j.repo, indexed: indexed, clone: clone, current: current, status: status });
  }
  return out;
}

/** What a person has to know about the project extractors of a repo just indexed (`extractorNotice`). */
export const extractorNotices = (ix: Pick<IndexResult, "extractors" | "repo">): string[] => ix.extractors.map((e) => extractorNotice({ ...e, repo: ix.repo })).filter((x): x is string => x !== null);

export interface SyncResult {
  /** `error`: the repo could not be reindexed; the others go on (before, an exception cut the whole sync short). */
  repos: Array<IndexedRepo & { reindexed: boolean; error?: string }>;
  /** The compilation failed: the graph stayed as it was and `status` says so. */
  compilationError?: string;
  /** If it was recompiled, the files that changed (possibly none); `null` if no compilation was needed. */
  compiled: string[] | null;
  /** Extractors that failed, did not run or returned much less than last time, and what each repo's index has to say. */
  notices?: string[];
}

/**
 * Reindexes the repos whose clone advanced (or all with `force`) and recompiles if anything changed. `extractors` says how the
 * project's are run: the MCP (`serve --sync`) passes `automatic`, and then a new or changed one never runs.
 */
export async function sync(root: string, options: { folders?: string[]; force?: boolean; progress?: Progress; extractors?: ExtractorsOptions } = {}): Promise<SyncResult> {
  // Two MCPs with `serve --sync` (one session per window) or a manual `sync` at the same time: one waits for the other (dec. 293).
  const drop = await lockBrain(root);
  try {
    return await syncLockWithout(root, options);
  } finally {
    await drop();
  }
}

async function syncLockWithout(root: string, options: { folders?: string[]; force?: boolean; progress?: Progress; extractors?: ExtractorsOptions }): Promise<SyncResult> {
  const { progress: progress } = options;
  await keepSeen(root);
  // The list is read first: a manifest of an earlier format is set aside below, and it says where the clone is.
  const repos = await indexedRepos(root, options.folders);
  // Without its clone, an index of an earlier format cannot be made again: it is left as it is, and it is said.
  const unreadable = new Set((await oldIndexFiles(root)).filter((f) => f.startsWith("_build/files/")).map((f) => f.slice("_build/files/".length, -".json".length)));
  const lost = repos.filter((r) => r.clone === null && unreadable.has(r.repo)).map((r) => r.repo);
  if (lost.length) {
    return {
      repos: repos.map((r) => ({ ...r, reindexed: false })),
      compiled: null,
      compilationError: L(`${lost.join(", ")}: the index is in an earlier FlowBrain's format and the clone was not found to index it again; nothing was touched (pass --repos <clones folder>)`, `${lost.join(", ")}: el índice está en el formato de un FlowBrain anterior y no se encontró el clon para volver a indexarlo; no se tocó nada (pasá --repos <carpeta de clones>)`),
    };
  }
  const brought = await bringOldFormat(root, { pages: options.extractors?.automatic !== true });
  const out: SyncResult["repos"] = [];
  const notices: string[] = oldFormatNotices(brought);
  let changes = brought.backup !== null;
  const touch = repos.filter((r) => r.clone !== null && (options.force === true || r.status === "stale" || r.status === "no commit" || r.status === "previous version"));
  if (repos.some((r) => r.status === "later version") && !options.force)
    notices.push(`${repos.filter((r) => r.status === "later version").map((r) => r.repo).join(", ")}: indexed by a newer FlowBrain; this one does not overwrite it (update FlowBrain, or run \`flowbrain sync --force\` to reindex with this version)`);
  /** Indexes one repo again; returns why it could not. */
  const reindex = async (r: IndexedRepo, n: number, of: number): Promise<string | undefined> => {
      warn(progress, { stage: "repo", repo: r.repo, n, of });
      try {
        const ix = await index(r.clone!, root, { repo: r.repo, ...(progress ? { progress: progress } : {}), ...(options.extractors ? { extractors: options.extractors } : {}) });
        notices.push(...extractorNotices(ix), ...(ix.notices ?? []).map((a) => `${ix.repo}: ${a}`));
        // Secrets masked when writing the index: notified like the rest (they also stay in the listing and in coverage).
        const written = await writeIndex(root, ix, { onMask: (a) => notices.push(a) });
        if (written.length) changes = true;
        return undefined;
      } catch (e) {
        return (e as Error).message;
      }
  };
  for (const r of repos) {
    // Without a commit there is no way to know whether it changed: it is always reindexed when there is a clone.
    const touches = touch.includes(r);
    const error = touches ? await reindex(r, touch.indexOf(r) + 1, touch.length) : undefined;
    out.push({ ...r, reindexed: touches && error === undefined, ...(error !== undefined ? { error } : {}) });
  }
  // Also if the graph does not match the index (an earlier compile that failed): without this it stayed stale forever.
  const old = await readGraph(root).then((g) => staleGraph(root, g), () => "no graph");
  let compiled: string[] | null = null;
  let errorCompilation: string | undefined;
  if (changes || options.force || old) {
    try {
      const done = await compileDirWithViewer(root, progress).catch(async (e: unknown) => {
        // The index is of this commit but the brain's pages are others (a branch was switched): the index is made again.
        const left = out.filter((r) => !r.reindexed && r.error === undefined && r.clone !== null && r.status === "up to date");
        if (!onlyInIndex(e) || !left.length) throw e;
        for (const [i, r] of left.entries()) {
          const error = await reindex(r, i + 1, left.length);
          if (error !== undefined) r.error = error; else r.reindexed = true;
        }
        return compileDirWithViewer(root, progress);
      });
      compiled = done.written;
      notices.push(...unlinkedNotices(done.outputs.graph));
    } catch (e) {
      errorCompilation = e instanceof CompileError ? e.errors.map(formatError).join("\n") : (e as Error).message;
    }
  }
  return { repos: out, compiled: compiled, ...(errorCompilation !== undefined ? { compilationError: errorCompilation } : {}), ...(notices.length ? { notices: notices } : {}) };
}

/**
 * The `sync` the MCP runs with `serve --sync`, on the agent's queries: nobody watches it, so it is an automatic
 * indexing and a new or changed extractor (one that arrived with a `git pull`) never runs from here, it only warns.
 */
export const syncFromMcp = (root: string, env: NodeJS.ProcessEnv = process.env) =>
  sync(root, { folders: folderList(env.FLOWBRAIN_REPOS), extractors: { automatic: true } });

export interface BrainState {
  repos: IndexedRepo[];
  nodes: Record<string, number>;
  edges: Record<string, number>;
  /** Known gaps: each with how many cases there are and out of how many. */
  gaps: Array<{ what: string; howMany: number; of: number; examples: string[] }>;
  /** Pieces no relation joins to another one, by type and with every id (dec. 325). The gaps show them with examples. */
  unlinked: Array<{ type: string; total: number; ids: string[] }>;
  /** The profile of each repo (dec. 285-287): whether it is current, what to study again and the coverage. */
  profiles: Array<{ repo: string; profile: string | null; active: boolean | null; coverage: string; notices: string[] }>;
  /** Project extractors that failed, did not run or returned much less in the last indexing: what they declare is missing or old. */
  extractors: string[];
  /** The graph does not match the index or the pages (a `compile` that failed or was not run): why; `null` if it is up to date. */
  graph: string | null;
  /** What the project has and the indexed folder does not: another branch is ahead of it. It does not make the index stale. */
  elsewhere?: string[];
  /** A repo advanced since it was indexed, a project profile went stale or the graph does not match the index. */
  stale: boolean;
}

const count = (xs: string[]) => Object.fromEntries([...xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>())].sort((a, b) => cmp(a[0], b[0])));

async function draftsOf(root: string): Promise<string[]> {
  const out: string[] = [];
  const work = async (rel: string) => {
    for (const e of await readdir(join(root, rel), { withFileTypes: true }).catch(() => [])) {
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) await work(r);
      else if (e.name.endsWith(".md") && e.name !== "PROMPT.md" && !r.startsWith("_drafts/notes/")) out.push(r);
    }
  };
  await work("_drafts");
  return out.sort(cmp);
}

export async function brainState(root: string, folders: string[] = [], ctx?: Context): Promise<BrainState> {
  const c = ctx ?? (await loadContext(root));
  const repos = await indexedRepos(root, folders);
  const g = c.graph;
  const nodesOfType = (type: string) => g.nodes.filter((n) => n.type === type);
  const gap = (label: string, cases: string[], total: number) => ({ what: label, howMany: cases.length, of: total, examples: cases.slice(0, 5) });
  const withEdge = (verb: string, side: "from" | "to") => new Set(g.edges.filter((e) => e.verb === verb).map((e) => e[side]));
  const feats = nodesOfType("feat");
  // What a library declares as its own (`code`) is not loose either.
  const codes = [...[...(c.code?.cards.values() ?? [])].flatMap((f) => f.code), ...nodesOfType("lib").flatMap((n) => (n.attributes["code"] as string[] | undefined) ?? [])];
  const endpoints = nodesOfType("endpoint"), tables = nodesOfType("table"), screens = nodesOfType("screen");
  const files = nodesOfType("file").filter((n) => !IS_TEST.test(n.id.slice(n.id.indexOf(":") + 1)));
  const livesIn = withEdge("lives_in", "from"), implementsFrom = withEdge("implements", "from"), implemented = withEdge("implements", "to");
  const touch = new Set(g.edges.filter((e) => e.verb === "reads_from" || e.verb === "writes_to").map((e) => e.to));
  const drafts = await draftsOf(root);
  const unlinked = unlinkedByType(g);
  // What the analysis left for a person (dec. 327): the ones still waiting for an answer.
  const asked = await readBrainQuestions(root);
  const gaps = [
    gap(L("endpoints without a response type", "endpoints sin tipo de respuesta"), endpoints.filter((n) => n.attributes["response"] == null).map((n) => n.id), endpoints.length),
    gap(L("endpoints without a feature", "endpoints sin funcionalidad"), endpoints.filter((n) => !implementsFrom.has(n.id)).map((n) => n.id), endpoints.length),
    gap(L("screens without a feature", "pantallas sin funcionalidad"), screens.filter((n) => !implementsFrom.has(n.id)).map((n) => n.id), screens.length),
    gap(L("tables without a database (lives_in)", "tablas sin base de datos (vive_en)"), tables.filter((n) => !livesIn.has(n.id)).map((n) => n.id), tables.length),
    gap(L("tables nobody reads or writes", "tablas que nadie lee ni escribe"), tables.filter((n) => !touch.has(n.id)).map((n) => n.id), tables.length),
    gap(L("features without code that implements them", "funcionalidades sin código que las implemente"), feats.filter((n) => !implemented.has(n.id)).map((n) => n.id), feats.length),
    gap(L("files outside every feature or library", "archivos fuera de toda funcionalidad o librería"), feats.length ? files.filter((n) => !codes.some((k) => isWithin(n.id, k))).map((n) => n.id) : [], files.length),
    gap(L("doubtful relations", "relaciones dudosas"), g.edges.filter((e) => e.status === "dubious").map((e) => `${e.from} ${e.verb} ${e.to}`), g.edges.length),
    gap(L("drafts not promoted", "borradores sin promover"), drafts, drafts.length),
    gap(L("nodes with unreviewed notes", "nodos con notas sin revisar"), [...c.notes.keys()].sort(cmp), c.notes.size),
    gap(L("open questions for a person (flowbrain questions)", "preguntas abiertas para una persona (flowbrain questions)"), asked.filter((q) => !q.answer).map((q) => `${q.about}: ${q.question}`), asked.length),
    gap(L("answered questions not applied yet (flowbrain questions)", "preguntas respondidas sin aplicar (flowbrain questions)"), asked.filter((q) => q.answer).map((q) => `${q.about}: ${q.question}`), asked.length),
    ...unlinked.map((t) => gap(L(`"${t.type}" pieces with no relation to anything${t.ids.length === t.total ? " (all of them: likely a reading rule, not the project)" : ""}`, `piezas "${t.type}" sin ninguna relación${t.ids.length === t.total ? " (todas: probablemente una regla de lectura, no el proyecto)" : ""}`), t.ids, t.total)),
  ].filter((h) => h.howMany > 0);
  const profiles = (c.profiles ?? []).map((i) => ({
    repo: i.repo,
    profile: i.file,
    active: i.validity ? i.validity.active && !i.errors.length : i.errors.length ? false : null,
    coverage: `${i.coverage.covered}/${i.coverage.files}`,
    notices: profileNotices([i]),
  }));
  const graph = await staleGraph(root, g);
  return {
    repos,
    graph: graph,
    nodes: count(g.nodes.map((n) => n.type)),
    edges: count(g.edges.map((e) => e.verb)),
    gaps: gaps,
    unlinked: unlinked,
    profiles: profiles,
    extractors: (await readExtractorReports(root)).map(extractorNotice).filter((x): x is string => x !== null),
    ...(c.code?.elsewhere?.length ? { elsewhere: c.code.elsewhere } : {}),
    stale: graph !== null || repos.some((r) => r.status !== "up to date" && r.status !== "no clone" && r.status !== "no commit") || profiles.some((p) => p.active === false),
  };
}

/** How many examples a line carries; the line says how many it leaves out and where the rest are. */
const UNLINKED_EXAMPLES = 5;

/**
 * One line per type that has pieces with no relation at all (dec. 325), to print after a compile. A whole type alone is
 * said louder: it is almost always a reading rule of the index, not the project.
 */
export function unlinkedNotices(graph: Parameters<typeof unlinkedByType>[0]): string[] {
  return unlinkedByType(graph).map((t) => {
    const n = t.ids.length, all = n === t.total, rest = n - Math.min(n, UNLINKED_EXAMPLES);
    const examples = t.ids.slice(0, UNLINKED_EXAMPLES).join(", ");
    return L(
      `"${t.type}" pieces with no relation to anything: ${n} of ${t.total}${all ? " (all of them: more likely a reading rule of the index than the project)" : ""} — ${examples}${rest ? `, and ${rest} more (flowbrain status --json lists them)` : ""}. The viewer's 3D map lists them and says why.`,
      `piezas "${t.type}" sin ninguna relación: ${n} de ${t.total}${all ? " (todas: es más probable una regla de lectura del índice que el proyecto)" : ""} — ${examples}${rest ? `, y ${rest} más (flowbrain status --json las lista)` : ""}. El Mapa 3D del visor las lista y dice por qué.`,
    );
  });
}

const short = (c: string | null) => (c ? c.slice(0, 12) : "—");

/** The status of a repo in the person's language (the stored value stays in English). */
export const repoStateText = (e: IndexedRepo["status"]): string =>
  e === "up to date" ? L("up to date", "al día") : e === "stale" ? L("outdated", "desactualizado") : e === "no clone" ? L("no clone", "sin clon") : e === "previous version" ? L("indexed by an older FlowBrain (without external effects, the error path or the wrapping of endpoints): run flowbrain sync", "indexado por un FlowBrain anterior (sin efectos externos, camino de error ni envoltura de endpoints): corré flowbrain sync") : e === "later version" ? L("indexed by a newer FlowBrain: update FlowBrain (or flowbrain sync --force to reindex with this one)", "indexado por un FlowBrain más nuevo: actualizá FlowBrain (o flowbrain sync --force para reindexar con este)") : e === "unreadable" ? L("unreadable manifest (_build/files): run flowbrain index on its clone", "manifiesto ilegible (_build/files): corré flowbrain index sobre su clon") : L("no commit", "sin commit");

export function stateText(e: BrainState): string {
  const total = (m: Record<string, number>) => Object.values(m).reduce((a, b) => a + b, 0);
  const list = (m: Record<string, number>) => Object.entries(m).map(([k, v]) => `${k} ${v}`).join(", ");
  return [
    L("Indexed repos:", "Repos indexados:"),
    ...(e.repos.length ? e.repos.map((r) => L(`  ${r.repo}: ${repoStateText(r.status)} (indexed ${short(r.indexed)}, clone ${short(r.current)})`, `  ${r.repo}: ${repoStateText(r.status)} (indexado ${short(r.indexed)}, clon ${short(r.current)})`)) : [L("  none (run flowbrain index <repo-path>)", "  ninguno (corré flowbrain index <ruta-repo>)")]),
    ...(e.elsewhere?.length ? [L("The project has code that is not in the indexed folder:", "El proyecto tiene código que no está en la carpeta indexada:"), ...e.elsewhere.map((a) => `  ${L("warning", "aviso")}: ${a}`)] : []),
    ...(e.graph ? [L(`Graph: OUT OF DATE — ${e.graph}`, `Grafo: DESACTUALIZADO — no corresponde al índice ni a las páginas: el último flowbrain compile falló o no se corrió (corré flowbrain compile y arreglá lo que diga)`)] : [L("Graph: matches the index", "Grafo: corresponde al índice")]),
    L(`Nodes: ${total(e.nodes)} (${list(e.nodes)})`, `Nodos: ${total(e.nodes)} (${list(e.nodes)})`),
    L(`Relations: ${total(e.edges)} (${list(e.edges)})`, `Relaciones: ${total(e.edges)} (${list(e.edges)})`),
    ...(e.profiles.length
      ? [
          L("Project profiles:", "Perfiles del proyecto:"),
          ...e.profiles.map((p) =>
            p.profile
              ? L(`  ${p.repo}: ${p.profile} — ${p.active ? "up to date" : "OUT OF DATE"}, code covered ${p.coverage}`, `  ${p.repo}: ${p.profile} — ${p.active ? "active" : "VIEJO"}, código cubierto ${p.coverage}`)
              : L(`  ${p.repo}: no profile, code covered ${p.coverage}`, `  ${p.repo}: sin perfil, código cubierto ${p.coverage}`),
          ),
          ...e.profiles.flatMap((p) => p.notices.map((a) => `  ${L("warning", "aviso")}: ${a}`)),
        ]
      : []),
    ...(e.extractors.length ? [L("Project extractors that need attention:", "Extractores del proyecto que hay que mirar:"), ...e.extractors.map((a) => `  ${L("warning", "aviso")}: ${a}`)] : []),
    ...(e.gaps.length ? [L("Gaps:", "Huecos:"), ...e.gaps.map((h) => `  ${h.what}: ${h.howMany}${h.of !== h.howMany ? L(` of ${h.of}`, ` de ${h.of}`) : ""} — ${h.examples.join(", ")}${h.howMany > h.examples.length ? ", …" : ""}`)] : [L("Gaps: none", "Huecos: ninguno")]),
  ].join("\n") + "\n";
}

export interface Check {
  what: string;
  ok: boolean;
  detail: string;
}

/** Installation diagnosis. Read-only: it changes no configuration. */
export async function doctor(root: string, options: { folders?: string[]; settings?: string; mcpConfig?: string[] } = {}): Promise<Check[]> {
  const out: Check[] = [];
  let ctx: Context | null = null;
  try {
    ctx = await loadContext(root);
    out.push({ what: L("the graph loads", "el grafo carga"), ok: true, detail: L(`${ctx.graph.nodes.length} nodes, ${ctx.graph.edges.length} relations`, `${ctx.graph.nodes.length} nodos, ${ctx.graph.edges.length} relaciones`) });
  } catch (e) {
    out.push({ what: L("the graph loads", "el grafo carga"), ok: false, detail: L(`${(e as Error).message}; run flowbrain compile`, `${(e as Error).message}; corré flowbrain compile`) });
  }
  out.push({ what: L("there is a code index", "hay índice de código"), ok: !!ctx?.code, detail: ctx?.code ? L(`${ctx.code.structure.size} files`, `${ctx.code.structure.size} archivos`) : L("run flowbrain index <repo-path> and flowbrain compile", "corré flowbrain index <ruta-repo> y flowbrain compile") });
  const repos = await indexedRepos(root, options.folders);
  for (const r of repos) out.push({ what: L(`clone of ${r.repo}`, `clon de ${r.repo}`), ok: r.status === "up to date", detail: r.status === "no clone" ? L("not found; pass --repos <clones folder>", "no se encontró; pasá --repos <carpeta de clones>") : r.status === "stale" ? L("the clone moved ahead; run flowbrain sync", "el clon avanzó; corré flowbrain sync") : repoStateText(r.status) });

  const settings = options.settings ?? join(homedir(), ".claude/settings.json");
  const missing = await missingHooks(settings);
  out.push({
    what: L("Claude Code hooks", "hooks de Claude Code"),
    ok: !missing.length,
    detail: !missing.length
      ? L(`registered in ${settings}`, `registrados en ${settings}`)
      : L(`${missing.join(", ")} not in ${settings}; flowbrain setup registers them`, `${missing.join(", ")} no están en ${settings}; flowbrain setup los registra`),
  });
  const mcp = await registeredMcp(options.mcpConfig);
  out.push({ what: L("MCP server", "servidor MCP"), ok: !!mcp, detail: mcp ? L(`registered in ${mcp}`, `registrado en ${mcp}`) : L("not registered; flowbrain init prints the claude mcp add line", "no está registrado; flowbrain init imprime la línea de claude mcp add") });
  return out;
}

/** Where FlowBrain's MCP server is registered (`~/.claude.json` or `.mcp.json`), or null if it is not. */
export async function registeredMcp(configs: string[] = [join(homedir(), ".claude.json"), join(process.cwd(), ".mcp.json")]): Promise<string | null> {
  const readJson = async (p: string): Promise<Record<string, unknown> | null> => {
    try {
      return JSON.parse(await readFile(p, "utf8")) as Record<string, unknown>;
    } catch {
      return null;
    }
  };
  for (const p of configs) {
    const j = await readJson(p);
    const own = (j?.["mcpServers"] ?? {}) as Record<string, { args?: string[]; command?: string }>;
    const fromProjects = Object.values((j?.["projects"] ?? {}) as Record<string, { mcpServers?: typeof own }>).map((x) => x.mcpServers ?? {});
    // FlowBrain's server: registered under that name (or `brain`, the previous one), or any entry whose command is `flowbrain … serve`.
    const isBrain = ([name, v]: [string, { args?: string[]; command?: string }]) => name === "flowbrain" || name === "brain" || /brain\b.*\bserve\b/.test([v.command ?? "", ...(v.args ?? [])].join(" "));
    if ([own, ...fromProjects].some((m) => Object.entries(m).some(isBrain))) return p;
  }
  return null;
}
