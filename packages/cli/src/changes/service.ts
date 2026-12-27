import { createHash } from "node:crypto";
import { mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import {
  analysisChecks, analyzeChange, blockAt, changedCoverage, changedLines, changedSymbols, changeState, joinParts, loadContext, parseCoverage, QueryError, relativeReport, scopeDiff, scopeFiles, splitByPrefix, totalCoverage, withoutPrefix, writeAtomic,
  type AnalysisAnswer, type ChangeAnalysis, type ChangeCheck, type ChangeDetail, type ChangesList, type ChangeSummary, type Context, type ChangeEditable, type ChangeFailure, type ChangeRulesFrom, type CoverageState, type FileCode, type FileDiff, type Registry, type TestRunState, toPosix } from "@flowbrain/core";
import { testImports } from "@flowbrain/parsers";
import { diffReader } from "./diff.js";
import { git } from "./git.js";
import { approveEngine, enginesOfChange, noteTried, runsFile, type LoadedEngine } from "./engines.js";
import { conflictFiles, readChanges } from "./list.js";
import { changeMap } from "./map.js";
import { changeSnapshot, pruneSnapshots, type Snapshot } from "./snapshot.js";
import { writtenRules } from "./written.js";
import { pairedPages, type PairedPages } from "./paired.js";
import { failuresOf, reviewsOf, testsAltered, writeReviews } from "./existing.js";
import { partsOf, type ChangePart, type ChangesReading, type ChangeTarget, type DiffReader } from "./target.js";
import { installMissing } from "../node-install.js";
import { describePlans, findCoverageFile, planAll, runAll, runTests, withNode, type AllTestsResult, type TestPlan, type TestResultsMap } from "./tests-run.js";

/**
 * What the Changes screens ask the local server. It joins the pieces of this folder and keeps what is expensive: the last
 * reading of git and the hosts, the analysis of each change (one at a time: each indexes a copy of the code) and its last
 * test run. A change is always named by its id from the list: a request never brings a path, a commit or a command.
 */
export interface ChangesService {
  /** `quiet`: only what is open, without analyzing the pull requests. */
  list(refresh?: boolean, quiet?: boolean): Promise<ChangesList>;
  detail(id: unknown): Promise<ChangeDetail>;
  diff(id: unknown, path: unknown, full: boolean): Promise<FileDiff>;
  /** Whether its branch is the active one in the clone, asked to git now. `clone`: where. */
  editable(id: unknown): Promise<ChangeEditable & { clone: string }>;
  /** The code of a file some rule of the change cites or is verified by, and the block that starts at `line`. */
  code(id: unknown, path: unknown, line: number | null): Promise<FileCode>;
  /** Starts the analysis if there is none for what the change is now, and says how it goes. */
  analysis(id: unknown): Promise<AnalysisAnswer>;
  reanalyze(id: unknown): Promise<AnalysisAnswer>;
  /** `approve`: the commands of a profile the person has just approved, by their hash. */
  runTests(id: unknown, approve?: unknown): Promise<TestRunState>;
  /** Installs the Node its tests ask for, when it is missing, and says how they would run now. */
  installNode(id: unknown): Promise<TestRunState>;
  /** What to ask an agent so it finds out how the tests of a change run: the request and the brains it writes in. */
  engineRequest(id: unknown): Promise<{ request: string; brains: string[]; label: string }>;
  /** What to ask an agent so it writes the use cases and rules of what a change adds. */
  /** A person says which branch of the brain's repo carries the rules of a change (`null`: found by itself again). */
  chooseRulesBranch(id: unknown, brain: unknown, branch: unknown): Promise<AnalysisAnswer>;
  describeRequest(id: unknown): Promise<{ request: string; brains: string[]; label: string }>;
  cancelTests(id: unknown): Promise<TestRunState>;
  /** A cause of failure of the last run, as the analysis has it. */
  failure(id: unknown, key: unknown): Promise<ChangeFailure>;
  /** A person says that tests the change alters are right as it leaves them (or takes it back), by the `key` of each one. */
  review(id: unknown, keys: unknown, still: boolean): Promise<AnalysisAnswer>;
  /** A person decided in the project's pages that a rule needs no test: the analyses already done take it. */
  marksChanged(): Promise<void>;
  /** The agent wrote in the project: what is on disk is read again, with what its pages say now. */
  projectChanged(): Promise<void>;
  /** Stops what is running (the server closes). */
  close(): void;
}

/** The pieces, replaceable in tests. */
export interface ChangesParts {
  read: typeof readChanges;
  diff: DiffReader;
  snapshot: typeof changeSnapshot;
  map: typeof changeMap;
  plan: typeof planAll;
  run: typeof runTests;
  install: typeof installMissing;
}

/** A reading older than this is read again by itself; "Refresh" does not wait. */
const FRESH_MS = 5 * 60 * 1000;

/** Goes up when what is kept of a run says something else. */
const RUN_VERSION = 2;

interface StoredRun {
  state: TestRunState;
  results: TestResultsMap | null;
  /** The text of each report (the folder where the runner left it is temporary) and the folder of the repo it ran in. */
  coverage: Array<{ text: string; file: string; date: string; base?: string }>;
  coverageWhy?: string;
}

interface Entry {
  id: string;
  key: string;
  status: "queued" | "working" | "done" | "failed";
  stage: "copy" | "index" | "analyze" | "wait";
  error?: string;
  analysis?: ChangeAnalysis;
  /** The analysis as it came out of the change's code, before what a person says in the project's pages. */
  raw?: ChangeAnalysis;
  snapshot?: Snapshot;
  plans?: TestPlan[];
  /** The engines of the profiles its run was planned with: if they change, it is planned again. */
  engines?: string;
}

const sha = (...xs: string[]) => createHash("sha256").update(xs.join("\u0000")).digest("hex").slice(0, 24);
const missing = (id: unknown) => new QueryError("unknown_node", `no such change: ${String(id)}. Refresh the list: it may have been merged, closed or deleted`);

/**
 * Adds to the reach what gets to the change from other brains: going up the map from what changed, their screens and the
 * brains that call this one. A change another repo consumes is always of high reach, as in `risk`. `brains`: the ones the
 * change touches (several in a monorepo): the screens of one that get to what changed in another count too.
 */
export function reachAcross(reach: ChangeAnalysis["reach"], map: ChangeAnalysis["map"], brains: string[]): ChangeAnalysis["reach"] {
  const up = new Map<string, string[]>();
  for (const e of map.edges) (up.get(e.to) ?? up.set(e.to, []).get(e.to)!).push(e.from);
  const others = new Map<string, ChangeAnalysis["map"]["nodes"][number]>();
  for (const brain of brains) {
    const seen = new Set(map.nodes.filter((n) => n.state === "changed" && n.brain === brain).map((n) => n.id)), front = [...seen];
    for (let id = front.pop(); id !== undefined; id = front.pop()) for (const x of up.get(id) ?? []) if (!seen.has(x)) { seen.add(x); front.push(x); }
    for (const n of map.nodes) if (n.brain !== brain && seen.has(n.id)) others.set(n.id, n);
  }
  if (!others.size) return reach;
  const known = new Set(reach.screens.map((x) => x.id));
  const outside = [...others.values()].map((n) => n.brain).filter((b) => !brains.includes(b));
  const otherRepos = [...new Set([...reach.otherRepos, ...outside])].sort();
  return { ...reach, level: outside.length ? "high" : reach.level, screens: [...reach.screens, ...[...others.values()].filter((n) => n.type === "screen" && !known.has(n.id)).map((n) => ({ id: n.id, name: `${n.name} (${n.brain})` }))], otherRepos };
}

/** The folders of the clone this change touches, each with its files, and what is said about the files no brain indexes. */
export function partsOfChange(t: ChangeTarget, paths: string[]): { own: Array<{ part: ChangePart; paths: Set<string> }>; notices: string[] } {
  const all = partsOf(t), indexed = all.filter((p) => p.repoId !== null);
  if (!indexed.length) throw new Error(`${t.name} is not indexed yet: run flowbrain brains apply ${t.brain}`);
  const split = splitByPrefix(paths, all.map((p) => p.prefix));
  const notices: string[] = [];
  for (const p of all) if (p.repoId === null && split.has(p.prefix)) notices.push(`${p.prefix || t.name} is not indexed yet (run flowbrain brains apply ${p.brain}): what this change touches there could not be measured`);
  const inside = new Set([...split.values()].flat());
  const outside = paths.filter((p) => !inside.has(p));
  if (outside.length) notices.push(`files outside every folder the brains index (their use cases and reach could not be measured): ${outside.join(", ")}`);
  const own = indexed.filter((p) => split.has(p.prefix)).map((part) => ({ part, paths: new Set(split.get(part.prefix)) }));
  // A change that only touches what no brain indexes still has an answer: an empty one, with the reason above.
  return { own: own.length ? own : [{ part: indexed[0]!, paths: new Set() }], notices };
}

export function createChangesService(registry: () => Promise<Registry>, options: { parts?: Partial<ChangesParts>; cacheDir?: string; auto?: boolean } = {}): ChangesService {
  const parts: ChangesParts = { read: readChanges, diff: diffReader, snapshot: changeSnapshot, map: changeMap, plan: planAll, run: runTests, install: installMissing, ...options.parts };
  const cacheDir = options.cacheDir ?? join(tmpdir(), "flowbrain-changes");
  /** Pull requests are analyzed by themselves after each reading, so the list can say which are ready. */
  const auto = options.auto ?? true;

  let reading: { value: ChangesReading; at: number } | null = null;
  let inFlight: Promise<ChangesReading> | null = null;
  const entries = new Map<string, Entry>();
  /** `live`: until its results are in the analysis. Meanwhile `shown` is the state to tell: `stored` may already have the end. */
  const runs = new Map<string, { stored: StoredRun; live: { cancel(): void } | null; shown?: TestRunState }>();
  const waiting: string[] = [];
  let working = false, closed = false;

  /** The last reading whose pull requests were sent to analyze. */
  let sent: ChangesReading | null = null;
  async function analyzeAll(value: ChangesReading): Promise<ChangesReading> {
    if (!auto || sent === value) return value;
    sent = value;
    for (const c of value.list.changes) if (c.kind === "pr" && value.targets.has(c.id)) await enqueue(value, c.id, false);
    return value;
  }
  const read = async (refresh = false): Promise<ChangesReading> => analyzeAll(await readQuiet(refresh));
  /** The reading alone: the viewer counts what is open on every page, and that must not start analyses. */
  async function readQuiet(refresh = false): Promise<ChangesReading> {
    if (!refresh && reading && Date.now() - reading.at < FRESH_MS) return reading.value;
    inFlight ??= (async () => {
      const value = await parts.read(await registry());
      reading = { value, at: Date.now() };
      void pruneSnapshots({ cacheDir }).catch(() => undefined);
      return value;
    })().finally(() => { inFlight = null; });
    return inFlight;
  }

  /**
   * Whether the clone of a change is no longer as it was read: another branch is active, there are new commits, or its files
   * on disk count now and did not before (or the other way round). The list is kept for minutes; what is in view is not.
   */
  const moved = new Map<string, string>();
  async function hasMoved(r: ChangesReading, id: unknown): Promise<boolean> {
    const c = r.list.changes.find((x) => x.id === id), places = r.list.repos.find((x) => x.id === c?.repo)?.worktrees ?? [];
    for (const w of places.filter((x) => !x.error && (x.main || x.branch === c!.branch))) {
      const now = await Promise.all([
        git(w.path, ["symbolic-ref", "--short", "-q", "HEAD"]).catch(() => ""), git(w.path, ["rev-parse", "HEAD"]), git(w.path, ["status", "--porcelain", "--untracked-files=all"]),
      ]).then(([b, h, s]) => [b.trim(), h.trim(), s.trim() ? "dirty" : ""].join("|"), () => null);
      if (now === null || now === [w.branch ?? "", w.head, (w.dirty ?? 0) > 0 ? "dirty" : ""].join("|")) continue;
      // Once per state: if the reading does not see it the same way, it is not read over and over.
      if (moved.get(w.path) === now) continue;
      moved.set(w.path, now);
      return true;
    }
    return false;
  }

  async function find(id: unknown): Promise<{ r: ChangesReading; c: ChangeSummary }> {
    let r = await read();
    if (await hasMoved(r, id)) r = await read(true);
    const c = typeof id === "string" ? r.list.changes.find((x) => x.id === id) : undefined;
    if (!c) throw missing(id);
    return { r, c };
  }

  function targetOf(r: ChangesReading, c: ChangeSummary): ChangeTarget {
    const t = r.targets.get(c.id);
    if (!t) throw new QueryError("invalid_parameter", c.checks.find((x) => x.id === "conflicts" && x.why)?.why ?? "the code of this change is not in the clone and could not be fetched");
    return t;
  }

  /** The agent writes in the person's own folder: only if what they are reviewing is what is there. */
  async function editableOf(t: ChangeTarget, c: ChangeSummary): Promise<ChangeEditable> {
    const current = (await git(t.clone, ["symbolic-ref", "--short", "-q", "HEAD"]).catch(() => "")).trim() || null;
    const base = { branch: c.branch, current };
    if (!c.branch || current !== c.branch) return { ok: false, ...base, why: "other_branch" };
    // The same name is not enough: the clone may be behind the pull request, or it may be another repository's branch.
    const has = await git(t.clone, ["merge-base", "--is-ancestor", t.head, "HEAD"]).then(() => true, () => false);
    return has ? { ok: true, ...base } : { ok: false, ...base, why: "behind" };
  }

  /** What identifies the code of a change now: with files on disk, the commit is not enough. */
  async function keyOf(t: ChangeTarget): Promise<string> {
    const pages = [...(await pairingsOf(t)).pages.values()];
    const stamps = await Promise.all(pages.map(async (x) => (x.onDisk ? `${x.head}:${await git(x.repo, ["status", "--porcelain", "--", x.prefix || "."])}:${await git(x.repo, ["diff", x.head, "--", x.prefix || "."])}` : x.head)));
    return sha(t.id, t.base ?? "", t.head, t.uncommitted ? await parts.diff.raw(t) : "", ...stamps);
  }

  async function enqueue(r: ChangesReading, id: string, first: boolean): Promise<Entry> {
    const t = r.targets.get(id)!;
    const key = await keyOf(t);
    const old = entries.get(id);
    if (old && old.key === key) {
      // Someone opened it: it goes before the ones waiting in the background.
      if (first && old.status === "queued") { waiting.splice(waiting.indexOf(id), 1); waiting.unshift(id); }
      return old;
    }
    const e: Entry = { id, key, status: "queued", stage: "wait" };
    entries.set(id, e);
    if (waiting.includes(id)) waiting.splice(waiting.indexOf(id), 1);
    if (first) waiting.unshift(id); else waiting.push(id);
    void work();
    return e;
  }

  async function work(): Promise<void> {
    if (working || closed) return;
    working = true;
    try {
      for (let id = waiting.shift(); id !== undefined && !closed; id = waiting.shift()) {
        const e = entries.get(id);
        if (!e || e.status !== "queued") continue;
        e.status = "working";
        try {
          const r = reading!.value, t = r.targets.get(id);
          if (!t) throw new Error("the change is no longer in the list");
          e.analysis = await withMarks((e.raw = await analyze(r, t, e)));
          e.status = "done";
        } catch (x) {
          e.status = "failed";
          e.error = (x as Error).message;
        }
      }
    } finally {
      working = false;
    }
  }

  /** Where the last test run of a change is kept: in the cache, named by its code. */
  const runFile = (e: Entry) => join(cacheDir, "runs", `${e.key}.json`);
  async function runOf(e: Entry): Promise<StoredRun | null> {
    const live = runs.get(e.key);
    if (live) return live.stored;
    try {
      const j = JSON.parse(await readFile(runFile(e), "utf8")) as Omit<StoredRun, "results"> & { version?: number; results: Array<[string, TestResultsMap extends Map<string, infer V> ? V : never]> | null };
      // One of an earlier version took for failures what could not run: it is run again.
      if (j.version !== RUN_VERSION) return null;
      const { version: _, ...rest } = j;
      const stored: StoredRun = { ...rest, results: j.results ? new Map(j.results) : null };
      runs.set(e.key, { stored, live: null });
      return stored;
    } catch {
      return null;
    }
  }

  async function coverageOf(t: ChangeTarget, code: string, changedPaths: string[], raw: string, run: StoredRun | null, minimum: number): Promise<CoverageState> {
    const none = (why: string): CoverageState => ({ changed: null, repo: null, minimum, lines: {}, files: {}, source: null, why });
    let source: { kind: "run" | "file"; path: string; date: string; reports: Array<{ text: string; file: string; base?: string }> } | null = null;
    let why = "the tests have not been run with coverage yet, and no coverage report was found in the clone";
    if (run?.coverage.length) source = { kind: "run", path: [...new Set(run.coverage.map((x) => x.file))].join(", "), date: run.coverage.at(-1)!.date, reports: run.coverage };
    else {
      if (run?.coverageWhy) why = run.coverageWhy;
      // A report left by the user's own run only counts for exactly this code: that of a checkout with this commit.
      if (t.checkout) {
        const since = new Date((await git(t.clone, ["show", "-s", "--format=%cI", t.head])).trim());
        const f = await findCoverageFile(t.checkout, since);
        if (f && !f.stale) source = { kind: "file", path: f.path, date: f.date.toISOString(), reports: [{ text: await readFile(f.path, "utf8"), file: basename(f.path) }] };
        else if (f) why = `the report ${basename(f.path)} is older than the last commit: run the tests again`;
      }
    }
    if (!source) return none(why);
    try {
      const roots = [...new Set([code, await realpath(code).catch(() => code), ...(t.checkout ? [t.checkout] : []), t.clone])];
      const read = source.reports.map((x) => ({ report: parseCoverage(x.text, x.file), base: x.base ?? "" }));
      const joined: ReturnType<typeof parseCoverage> = new Map();
      for (const x of read) for (const [path, lines] of relativeReport(x.report, roots, changedPaths, x.base)) {
        const into = joined.get(path) ?? joined.set(path, new Map()).get(path)!;
        for (const [l, hits] of lines) into.set(l, (into.get(l) ?? 0) + hits);
      }
      const c = changedCoverage(changedLines(raw), joined);
      return {
        ...c, minimum,
        // A run from here covers only the tests of the change: its total would say nothing about the repo.
        repo: source.kind === "file" ? totalCoverage(read[0]!.report) : null,
        source: { kind: source.kind, path: source.path, date: source.date },
      };
    } catch (e) {
      return none(`the coverage report could not be read: ${(e as Error).message}`);
    }
  }

  const stampOf = (xs: LoadedEngine[]) => JSON.stringify(xs.map((x) => [x.ref, x.engine]));
  /** The files of a change. Which ones are tests is also for the project to say: an engine of its profile names them. */
  async function filesOf(t: ChangeTarget, engines: LoadedEngine[]) {
    return (await parts.diff.files(t)).map((f) => (!f.test && engines.some((x) => runsFile(x, f.path)) ? { ...f, test: true, kind: "test" as const } : f));
  }

  /** The branch a person chose for the rules of a change, kept in the brain's own `_build/` (never committed). */
  const chosenFile = (brainRoot: string) => join(brainRoot, "_build/rules-branch.json");
  const chosenIn = async (brainRoot: string): Promise<Record<string, string>> => {
    try {
      return JSON.parse(await readFile(chosenFile(brainRoot), "utf8")) as Record<string, string>;
    } catch {
      return {};
    }
  };

  /** For each brain of the change kept in another repo, the branch that carries its rules. */
  async function pairingsOf(t: ChangeTarget): Promise<{ pages: Map<string, PairedPages>; notices: string[]; from: ChangeRulesFrom[] }> {
    const reg = await registry(), branch = reading?.value.list.changes.find((x) => x.id === t.id)?.branch ?? null;
    const pages = new Map<string, PairedPages>(), notices: string[] = [], from: ChangeRulesFrom[] = [];
    let files: string[] | null = null;
    for (const name of new Set(partsOf(t).map((p) => p.brain))) {
      const brain = reg.brain(name);
      if (!brain) continue;
      const changed = async () => {
        files ??= (await parts.diff.files(t)).map((f) => f.path);
        return partsOf(t).filter((p) => p.brain === name && p.repoId).flatMap((p) => files!.filter((f) => !p.prefix || f.startsWith(`${p.prefix}/`)).map((f) => `${p.repoId}:${withoutPrefix(f, p.prefix)}`));
      };
      const x = await pairedPages(t.clone, brain.root, branch, { changed, chosen: (await chosenIn(brain.root))[t.id] ?? null });
      if (x.pages) pages.set(name, x.pages);
      if (x.notice) notices.push(x.notice);
      if (x.branches.length) from.push({ brain: name, branch: x.pages?.branch ?? null, by: x.by, branches: x.branches });
    }
    return { pages, notices: [...new Set(notices)], from };
  }

  async function analyze(r: ChangesReading, t: ChangeTarget, e: Entry): Promise<ChangeAnalysis> {
    const c = r.list.changes.find((x) => x.id === t.id)!;
    const reg = await registry();
    const engines = await enginesOfChange(reg, t);
    e.engines = stampOf(engines);
    const [files, raw] = [await filesOf(t, engines), await parts.diff.raw(t)];
    const { own, notices } = partsOfChange(t, files.map((f) => f.path));
    const paired = await pairingsOf(t);
    const snap = (e.snapshot = await parts.snapshot(reg, t, { cacheDir, pages: paired.pages, parts: own.map((x) => x.part), onStage: (s) => { e.stage = s; } }));
    e.stage = "analyze";
    const paths = files.map((f) => f.path);
    const stored = await runOf(e);
    const coverage = await coverageOf(t, snap.code, paths, raw, stored, reg.review.minimumCoverage);
    const contexts = new Map<string, Context>();
    const scoped = [];
    for (const { part, paths: mine } of own) {
      const ctx = contexts.get(part.brain) ?? (await loadContext(snap.registry.brain(part.brain)!.root));
      contexts.set(part.brain, ctx);
      const written = await writtenRules(t, reg.brain(part.brain)!.root, files, snap.code, paired.pages.get(part.brain) ?? null);
      scoped.push({ part, ctx, written, files: scopeFiles(files, mine, part.prefix), raw: scopeDiff(raw, mine, part.prefix) });
    }
    const strip = <T>(o: Iterable<[string, T]>, prefix: string) => [...o].filter(([p]) => !prefix || p.startsWith(`${prefix}/`)).map(([p, v]) => [withoutPrefix(p, prefix), v] as const);
    const a = joinParts(scoped.filter((x) => x.files.length || x.written.size).map(({ part, ctx, files, raw, written }) => ({
      prefix: part.prefix,
      analysis: analyzeChange({
        ctx, repo: part.repoId!, brain: part.brain, rawDiff: raw, files, written,
        coverage: { lines: Object.fromEntries(strip(Object.entries(coverage.lines), part.prefix)), files: Object.fromEntries(strip(Object.entries(coverage.files), part.prefix)) },
        results: stored?.results ? { byFile: new Map(strip(stored.results, part.prefix)) } : null,
      }),
    })));

    // And the code each test file imports: what it validates even with no rule naming it.
    for (const f of a.testFiles) for (const path of f.status === "deleted" ? [] : testImports(snap.code, f.path)) if (!f.covers.some((x) => x.path === path)) f.covers.push({ path, line: null, by: "import" });

    const { altered, notices: unread } = await testsAltered(t, files, a.cases, stored?.results ?? null, parts.diff);
    // The tests to run: those that verify the affected rules, and those the change itself brings.
    const tests = [...new Set([...[...a.cases, ...a.sustained].flatMap((x) => x.rules.flatMap((y) => y.tests.filter((z) => !z.file.includes(":")).map((z) => z.file))), ...files.filter((f) => f.test && f.status !== "deleted").map((f) => f.path)])].sort();
    const custom = reg.review.commands[t.name];
    const plan = tests.length ? await parts.plan(snap.code, tests, { out: join(cacheDir, "out", e.key), ...(custom ? { custom } : {}), engines }) : { why: "no test verifies what this change touches, and the change brings none" };
    if ("why" in plan) delete e.plans; else e.plans = plan.plans;
    const run: TestRunState = {
      ...(stored?.state ?? { status: "never", passed: 0, failed: 0, skipped: 0 }),
      ...("why" in plan ? { command: null, folder: null } : describePlans(plan.plans)), ...("why" in plan ? { why: plan.why, ...(tests.length ? { unknown: true } : {}) } : {}),
    };

    const related = r.list.changes.filter((x) => x.kind === "pr" && x.id !== c.id && x.repo !== c.repo && x.branch !== null && x.branch === c.branch);
    const relatedPaths: Array<{ brain: string; repo: string; paths: string[] }> = [];
    for (const x of related) {
      const rt = r.targets.get(x.id);
      if (!rt) continue;
      const split = splitByPrefix((await parts.diff.files(rt)).map((f) => f.path), partsOf(rt).map((p) => p.prefix));
      for (const p of partsOf(rt)) if (p.repoId && split.has(p.prefix)) relatedPaths.push({ brain: p.brain, repo: p.repoId, paths: split.get(p.prefix)!.map((x) => withoutPrefix(x, p.prefix)) });
    }
    const map = await parts.map({ registry: snap.registry, own: scoped.map(({ part, ctx, files, raw }) => ({ brain: part.brain, repo: part.repoId!, prefix: part.prefix, changed: changedSymbols(ctx, part.repoId!, raw), changedPaths: files.map((f) => f.path) })), cases: a.cases, coverage: coverage.lines, related: relatedPaths });
    // The reach comes from one brain's index; the screens and repos of the others that get to what changed are in the map.
    const reach = reachAcross(a.reach, map, [...new Set(own.map((x) => x.part.brain))]);
    const checks = [...c.checks.filter((x) => x.id === "ci" || x.id === "conflicts"), ...analysisChecks({ altered, cases: a.cases, coverage, run, withoutCase: a.withoutCase })];
    return {
      ...a, altered, failures: failuresOf(t, a.cases, stored?.results ?? null), reach, ...(paired.from.length ? { rulesFrom: paired.from } : {}), id: t.id, head: t.head, coverage, run, map, checks, state: changeState(c.kind, checks, c.reviewers),
      notices: [...new Set([...snap.notices, ...paired.notices, ...notices, ...unread, ...a.notices, ...("why" in plan ? [] : plan.notices)])],
    };
  }

  /**
   * "Needs no test" is a decision of a person about the rule, written in the project's pages: the pages of the change's code
   * may not have it yet, and asking for the test again there would say it was not decided. Those pages also say which tests
   * are already written in the active branch: the change still lacks them, but asking for them again would write them twice.
   */
  async function withMarks(a: ChangeAnalysis): Promise<ChangeAnalysis> {
    const reg = await registry(), manual = new Map<string, string>(), written = new Map<string, NonNullable<ChangeAnalysis["cases"][number]["rules"][number]["elsewhere"]>>();
    const brains = new Set(a.cases.flatMap((c) => c.rules.map((r) => (r.source?.feature ?? c.feature.id).split("/")[0]!)));
    for (const b of brains) {
      const root = reg.brain(b)?.root;
      const ctx = root ? await loadContext(root).catch(() => null) : null;
      for (const f of ctx?.code?.cards.values() ?? []) for (const s of f.specs) {
        if (s.manual) manual.set(`${b}/${f.id}|${s.id}`, s.manual);
        else if (s.tests.length) written.set(`${b}/${f.id}|${s.id}`, s.tests.map((x) => ({ file: x.file, name: x.case ?? null })));
      }
    }
    const seen = new Map<string, string>();
    for (const b of new Set(a.altered.map((x) => x.brain))) for (const [k, v] of Object.entries(await reviewsOf(reg.brain(b)?.root))) seen.set(k, v);
    const cases = a.cases.map((c) => ({
      ...c,
      rules: c.rules.map((r) => {
        const k = `${r.source?.feature ?? c.feature.id}|${r.source?.id ?? r.id}`, m = r.manual ?? manual.get(k), w = written.get(k);
        return m ? { ...r, manual: m, missing: false } : r.missing && w ? { ...r, elsewhere: w } : r;
      }),
    }));
    const altered = a.altered.map((x) => (seen.has(x.key) ? { ...x, reviewed: seen.get(x.key)! } : x));
    const own = a.checks.filter((x) => x.id === "ci" || x.id === "conflicts"), checks = [...own, ...analysisChecks({ altered, cases, coverage: a.coverage, run: a.run, withoutCase: a.withoutCase })];
    const c = reading?.value.list.changes.find((x) => x.id === a.id);
    return { ...a, altered, cases, checks, state: c ? changeState(c.kind, checks, c.reviewers) : a.state };
  }

  /** The list as it came from git and the hosts, with what is known of each analysis. */
  function decorated(r: ChangesReading): ChangesList {
    const changes = r.list.changes.map((c) => {
      const e = entries.get(c.id);
      // Only a pull request is approved: a branch has no conditions pending.
      if (!e?.analysis && c.kind !== "pr") return { ...c, analysis: e?.status ?? ("none" as const) };
      const own = c.checks.filter((x) => x.id === "ci" || x.id === "conflicts");
      const why = e?.status === "failed" ? e.error! : r.targets.has(c.id) ? "not analyzed yet" : "its code could not be fetched";
      const rest: ChangeCheck[] = e?.analysis ? e.analysis.checks.filter((x) => !own.some((o) => o.id === x.id)) : (["existing", "tests", "rules", "coverage"] as const).map((id) => ({ id, state: "unknown" as const, data: {}, why }));
      const checks = [...own, ...rest];
      return { ...c, checks, state: changeState(c.kind, checks, c.reviewers), analysis: e?.status ?? ("none" as const) };
    });
    return { ...r.list, changes, analyzing: [...entries.values()].filter((e) => e.status === "queued" || e.status === "working").length };
  }

  async function again(): Promise<void> {
    for (const e of entries.values()) if (e.raw && e.analysis) e.analysis = await withMarks({ ...e.raw, run: e.analysis.run });
  }

  const answer = (e: Entry): AnalysisAnswer => {
    if (e.status === "failed") return { status: "failed", error: e.error! };
    if (e.status !== "done") return { status: e.status, stage: e.stage };
    const live = runs.get(e.key);
    // While the tests run, the analysis is the one before them with the state of the run.
    return { status: "done", analysis: live?.live ? { ...e.analysis!, run: { ...(live.shown ?? live.stored.state), command: e.analysis!.run.command, folder: e.analysis!.run.folder } } : e.analysis! };
  };

  async function runChangeTests(id: unknown, approve: unknown = []): Promise<TestRunState> {
    const { r, c } = await find(id);
    targetOf(r, c);
    const e = await enqueue(r, c.id, true);
    if (e.status !== "done" || !e.analysis) throw new QueryError("invalid_parameter", "the change is still being analyzed: wait for it to finish");
    if (runs.get(e.key)?.live) return (answer(e) as { analysis: ChangeAnalysis }).analysis.run;
    if (!e.plans) throw new QueryError("invalid_parameter", e.analysis.run.why ?? "there is no way to run the tests of this change");
    // The Node may have been installed since the change was analyzed.
    const plans = await withNode(e.plans), out = join(cacheDir, "out", e.key), t = targetOf(r, c);
    // The command of a profile runs only approved, and only as the person saw it: by what it does, not by its name.
    const engines = await enginesOfChange(await registry(), t), seen = new Set(Array.isArray(approve) ? approve : []);
    const engineOf = (p: TestPlan) => engines.find((x) => p.engine && x.ref.brain === p.engine.brain && x.ref.repo === p.engine.repo && x.ref.id === p.engine.id);
    for (const p of plans) {
      if (!p.engine) continue;
      const x = engineOf(p);
      if (!x || x.ref.hash !== p.engine.hash) throw new QueryError("invalid_parameter", "how the tests run changed in the profile since it was shown: look at the command again");
      if (!x.ref.approved && !seen.has(x.ref.hash)) throw new QueryError("invalid_parameter", `nobody approved on this machine the command the profile gives for ${p.engine.name}`);
    }
    for (const p of plans) { const x = engineOf(p); if (x && !x.ref.approved) await approveEngine(x); }
    await rm(out, { recursive: true, force: true });
    for (const i of plans.keys()) await mkdir(join(out, String(i)), { recursive: true, mode: 0o700 });
    const state: TestRunState = { status: "running", ...describePlans(plans), started: new Date().toISOString(), passed: 0, failed: 0, skipped: 0 };
    const p = runAll(plans, { run: parts.run, onOutput: (tail) => { state.output = tail; } });
    runs.set(e.key, { stored: { state, results: null, coverage: [] }, live: p, shown: state });
    void p.done.then(async (res: AllTestsResult) => {
      const coverage: StoredRun["coverage"] = [];
      for (const x of res.coverage) {
        const text = await readFile(x.file, "utf8").catch(() => null);
        if (text !== null) coverage.push({ text, file: basename(x.file), date: new Date().toISOString(), base: x.base });
      }
      if (res.results) for (const p of plans) {
        const x = engineOf(p), mine = p.tests.flatMap((f) => res.results!.get(f) ?? []);
        if (x && mine.length) await noteTried(x, { passed: mine.filter((y) => y.result === "passed").length, failed: mine.filter((y) => y.result === "failed").length });
      }
      const stored: StoredRun = { state: res.state, results: res.results, coverage, ...(res.coverageWhy ? { coverageWhy: res.coverageWhy } : {}) };
      await mkdir(join(cacheDir, "runs"), { recursive: true, mode: 0o700 });
      await writeAtomic(runFile(e), JSON.stringify({ version: RUN_VERSION, ...stored, results: stored.results ? [...stored.results] : null }));
      // With the results, the same analysis again: the copy is already indexed, so it only crosses them.
      const t = reading?.value.targets.get(c.id);
      // It is not over until its results are in the analysis: answering in between would say that nothing ran.
      Object.assign(state, { reading: true, passed: res.state.passed, failed: res.state.failed, skipped: res.state.skipped });
      runs.set(e.key, { stored, live: p, shown: state });
      if (t && entries.get(c.id) === e) e.analysis = await withMarks((e.raw = await analyze(reading!.value, t, e)));
      runs.set(e.key, { stored, live: null });
    }).catch((x: Error) => {
      runs.set(e.key, { stored: { state: { ...state, status: "failed", output: x.message }, results: null, coverage: [] }, live: null });
      if (e.analysis) e.analysis = { ...e.analysis, run: { ...state, status: "failed", output: x.message } };
    });
    return state;
  }

  async function installChangeNode(id: unknown): Promise<TestRunState> {
    const { r, c } = await find(id);
    const e = await enqueue(r, c.id, true);
    if (e.status !== "done" || !e.analysis) throw new QueryError("invalid_parameter", "the change is still being analyzed: wait for it to finish");
    if (e.plans && !runs.get(e.key)?.live) {
      await parts.install(e.plans);
      const { node } = describePlans(await withNode(e.plans));
      if (node && e.analysis) e.analysis = { ...e.analysis, run: { ...e.analysis.run, node } };
    }
    return (answer(e) as { analysis: ChangeAnalysis }).analysis.run;
  }

  return {
    installNode: installChangeNode,
    list: async (refresh = false, quiet = false) => decorated(await (quiet ? readQuiet(refresh) : read(refresh))),
    async detail(id) {
      const { r, c } = await find(id);
      const t = targetOf(r, c);
      const files = await filesOf(t, await enginesOfChange(await registry(), t));
      const sum = (k: "additions" | "deletions") => files.reduce((n, f) => n + f[k], 0);
      const related = c.branch === null ? [] : r.list.changes.filter((x) => x.kind === "pr" && x.repo !== c.repo && x.branch === c.branch);
      return {
        change: decorated(r).changes.find((x) => x.id === c.id)!,
        files, additions: sum("additions"), deletions: sum("deletions"),
        related: related.map((x) => ({ id: x.id, title: x.title, number: x.number, repoName: x.repoName, provider: x.provider })),
        into: {
          behind: t.into ? await git(t.clone, ["rev-list", "--count", `${t.head}..${t.into}`]).then(Number, () => null) : null,
          conflicts: t.into ? await conflictFiles(t.clone, t.into, t.head) : null,
        },
        includesUncommitted: t.uncommitted,
        editable: await editableOf(t, c),
      };
    },
    async diff(id, path, full) {
      const { r, c } = await find(id);
      if (typeof path !== "string" || !path) throw new QueryError("invalid_parameter", "path is missing");
      return parts.diff.file(targetOf(r, c), path, full);
    },
    async editable(id) {
      const { r, c } = await find(id);
      const t = targetOf(r, c);
      return { ...(await editableOf(t, c)), clone: t.clone };
    },
    async code(id, path, line) {
      const { r, c } = await find(id);
      const t = targetOf(r, c);
      const a = entries.get(c.id)?.analysis;
      // Only what the analysis names: with files on disk, any other path could be one that git ignores.
      const cited = a?.testFiles.some((x) => x.path === path || x.covers.some((z) => z.path === path)) || [...(a?.cases ?? []), ...(a?.sustained ?? [])].some((x) => x.rules.some((y) => y.code.some((z) => z.path === path) || y.tests.some((z) => z.file === path))) || a?.altered.some((x) => x.file === path);
      if (typeof path !== "string" || !cited) throw new QueryError("invalid_parameter", "no rule of this change names that file");
      const { lines, changed, reason } = await parts.diff.code(t, path);
      const now = lines.filter((l) => l.n !== null).map((l) => l.text);
      return { path, lines, changed, block: line === null ? null : blockAt(now, line), ...(reason ? { reason } : {}) };
    },
    async analysis(id) {
      const { r, c } = await find(id);
      targetOf(r, c);
      const e = await enqueue(r, c.id, true);
      // The profile says something else about how its tests run, or it was approved meanwhile.
      if (e.status === "done" && e.analysis && !runs.get(e.key)?.live && e.engines !== undefined && e.engines !== stampOf(await enginesOfChange(await registry(), targetOf(r, c)))) e.analysis = await withMarks((e.raw = await analyze(r, targetOf(r, c), e)));
      return answer(e);
    },
    async reanalyze(id) {
      const { r, c } = await find(id);
      targetOf(r, c);
      const e = entries.get(c.id);
      if (e && (e.status === "done" || e.status === "failed") && !runs.get(e.key)?.live) entries.delete(c.id);
      return answer(await enqueue(r, c.id, true));
    },
    runTests: runChangeTests,
    async chooseRulesBranch(id, brain, branch) {
      const { r, c } = await find(id);
      const t = targetOf(r, c);
      const b = (await registry()).brain(String(brain));
      const known = (await pairingsOf(t)).from.find((x) => x.brain === brain);
      if (!b || !known) throw new QueryError("invalid_parameter", "the rules of this change do not come from another repository");
      if (branch !== null && !(typeof branch === "string" && known.branches.includes(branch))) throw new QueryError("invalid_parameter", "that repository has no such branch");
      const chosen = await chosenIn(b.root);
      if (branch === null) delete chosen[c.id];
      else chosen[c.id] = branch;
      await mkdir(dirname(chosenFile(b.root)), { recursive: true });
      await writeFile(chosenFile(b.root), JSON.stringify(chosen, null, 2) + "\n");
      const e = entries.get(c.id);
      if (e && (e.status === "done" || e.status === "failed") && !runs.get(e.key)?.live) entries.delete(c.id);
      return answer(await enqueue(r, c.id, true));
    },
    async describeRequest(id) {
      const { r, c } = await find(id);
      const t = targetOf(r, c);
      // It writes about the code of the folder: only with this change checked out there.
      const can = await editableOf(t, c);
      if (!can.ok) throw new QueryError("invalid_parameter", `switch your folder to the branch of this change (${c.branch ?? "it has none"}) to describe it: it is on ${can.current ?? "no branch"}`);
      const files = (await parts.diff.files(t)).filter((f) => f.kind === "product" && f.status !== "deleted").map((f) => f.path);
      if (!files.length) throw new QueryError("invalid_parameter", "this change touches no product code: there is nothing to describe");
      const own = partsOf(t).filter((p) => p.repoId && files.some((f) => !p.prefix || f.startsWith(`${p.prefix}/`)));
      if (!own.length) throw new QueryError("invalid_parameter", `${t.name} is not indexed yet: run flowbrain brains apply ${t.brain}`);
      return {
        brains: [...new Set(own.map((p) => p.brain))], label: `What ${c.number ? `#${c.number}` : c.title} adds`,
        request: [
          "Write in the feature pages the use cases and rules of what this change adds or modifies, so that the review of the change says it in product terms. Each rule names the code that fulfills it (`files`) and the existing test that verifies it (`tests`); leave `tests` empty when there is none. Do not remove or rewrite what other code still fulfills. Do not edit the product's code.", "",
          `Change: ${c.title}${c.branch ? ` (branch ${c.branch})` : ""}`, ...own.map((p) => `- ${p.repoId}, brain ${p.brain}: the folder \`${toPosix(join(t.clone, p.prefix))}\``),
          "", "Product files it touches:", ...files.map((f) => `- ${f}`),
        ].join("\n"),
      };
    },
    async engineRequest(id) {
      const { r, c } = await find(id);
      const t = targetOf(r, c), a = entries.get(c.id)?.analysis;
      if (!a) throw new QueryError("invalid_parameter", "the change is still being analyzed: wait for it to finish");
      const own = partsOf(t).filter((p) => p.repoId), engines = await enginesOfChange(await registry(), t);
      if (!own.length) throw new QueryError("invalid_parameter", `${t.name} is not indexed yet: run flowbrain brains apply ${t.brain}`);
      const files = [...new Set([...a.cases.flatMap((x) => x.rules.flatMap((y) => y.tests.filter((z) => !z.file.includes(":")).map((z) => z.file))), ...a.testFiles.map((f) => f.path)])].sort();
      // Only the repos with tests nobody knows how to run; if that cannot be told, all of the change.
      const lost = own.filter((p) => files.some((f) => (!p.prefix || f.startsWith(`${p.prefix}/`)) && !engines.some((x) => x.ref.repo === p.repoId && runsFile(x, f)))), asked = lost.length ? lost : own;
      return {
        brains: [...new Set(asked.map((p) => p.brain))], label: `How the tests of ${asked.map((p) => p.repoId).join(", ")} run`,
        request: [
          "Find out how these repos run their tests and write it in their profile:", "",
          ...asked.map((p) => `- ${p.repoId}, brain ${p.brain}: the folder \`${toPosix(join(t.clone, p.prefix))}\`. Profile: \`.flowbrain/${p.brain}/profiles/${p.repoId}.yaml\`.`),
          "", `FlowBrain could not run them by itself: ${a.run.why ?? "no reason"}.`, "Test files of the change:", ...files.map((f) => `- ${f}`),
        ].join("\n"),
      };
    },
    async cancelTests(id) {
      const { c } = await find(id);
      const e = entries.get(c.id), run = e ? runs.get(e.key) : undefined;
      if (!e || !run?.live || run.shown?.reading) throw new QueryError("invalid_parameter", "no tests of this change are running");
      run.live.cancel();
      return run.stored.state;
    },
    async review(id, keys, still) {
      const { c } = await find(id);
      const e = entries.get(c.id), a = e?.analysis;
      if (!e?.raw || !a) throw new QueryError("invalid_parameter", "the change is still being analyzed: wait for it to finish");
      // Only what this analysis shows: the page may have been open since before the code changed again.
      const known = new Map(a.altered.map((x) => [x.key, x.brain]));
      if (!Array.isArray(keys) || !keys.length || keys.some((k) => typeof k !== "string" || !known.has(k))) throw new QueryError("invalid_parameter", "that is not what the change alters now: refresh the page and look at it again");
      const reg = await registry(), byRoot = new Map<string, string[]>();
      for (const k of keys as string[]) {
        const root = reg.brain(known.get(k)!)?.root;
        if (!root) throw new QueryError("invalid_parameter", "the brain of that test is no longer in the registry");
        byRoot.set(root, [...(byRoot.get(root) ?? []), k]);
      }
      for (const [root, ks] of byRoot) await writeReviews(root, ks, still);
      e.analysis = await withMarks({ ...e.raw, run: a.run });
      return answer(e);
    },
    async failure(id, key) {
      const { r, c } = await find(id);
      const e = entries.get(c.id), x = e?.analysis?.failures.find((f) => f.key === key), t = targetOf(r, c);
      if (!e || !x) throw new QueryError("invalid_parameter", "that failure is not in the last run of the change: run the tests again");
      // Of other code than the one there is now: what it said may be fixed already.
      if (e.key !== (await keyOf(t))) throw new QueryError("invalid_parameter", "the code changed after the last run: run the tests again");
      return x;
    },
    marksChanged: again,
    async projectChanged() {
      if (reading) reading.at = 0;
      await again();
    },
    close() {
      closed = true;
      waiting.length = 0;
      for (const x of runs.values()) x.live?.cancel();
    },
  };
}
