import { createHash } from "node:crypto";
import { mkdir, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import {
  analysisChecks, analyzeChange, changedCoverage, changedLines, changedSymbols, changeState, loadContext, parseCoverage, QueryError, relativeReport, totalCoverage, writeAtomic,
  type AnalysisAnswer, type ChangeAnalysis, type ChangeCheck, type ChangeDetail, type ChangesList, type ChangeSummary, type CoverageState, type FileDiff, type Registry, type TestRunState,
} from "@flowbrain/core";
import { diffReader } from "./diff.js";
import { git } from "./git.js";
import { readChanges } from "./list.js";
import { changeMap } from "./map.js";
import { changeSnapshot, pruneSnapshots, type Snapshot } from "./snapshot.js";
import type { ChangesReading, ChangeTarget, DiffReader } from "./target.js";
import { findCoverageFile, planTests, runTests, type TestPlan, type TestRunResult, type TestResultsMap } from "./tests-run.js";

/**
 * What the Changes screens ask the local server. It joins the pieces of this folder and keeps what is expensive: the last
 * reading of git and the hosts, the analysis of each change (one at a time: each indexes a copy of the code) and its last
 * test run. A change is always named by its id from the list: a request never brings a path, a commit or a command.
 */
export interface ChangesService {
  list(refresh?: boolean): Promise<ChangesList>;
  detail(id: unknown): Promise<ChangeDetail>;
  diff(id: unknown, path: unknown, full: boolean): Promise<FileDiff>;
  /** Starts the analysis if there is none for what the change is now, and says how it goes. */
  analysis(id: unknown): Promise<AnalysisAnswer>;
  reanalyze(id: unknown): Promise<AnalysisAnswer>;
  runTests(id: unknown): Promise<TestRunState>;
  cancelTests(id: unknown): Promise<TestRunState>;
  /** Stops what is running (the server closes). */
  close(): void;
}

/** The pieces, replaceable in tests. */
export interface ChangesParts {
  read: typeof readChanges;
  diff: DiffReader;
  snapshot: typeof changeSnapshot;
  map: typeof changeMap;
  plan: typeof planTests;
  run: typeof runTests;
}

/** A reading older than this is read again by itself; "Refresh" does not wait. */
const FRESH_MS = 5 * 60 * 1000;

interface StoredRun {
  state: TestRunState;
  results: TestResultsMap | null;
  /** The report's text: the folder where the runner left it is temporary. */
  coverage: { text: string; file: string; date: string } | null;
  coverageWhy?: string;
}

interface Entry {
  id: string;
  key: string;
  status: "queued" | "working" | "done" | "failed";
  stage: "copy" | "index" | "analyze" | "wait";
  error?: string;
  analysis?: ChangeAnalysis;
  snapshot?: Snapshot;
  plan?: TestPlan;
}

const sha = (...xs: string[]) => createHash("sha256").update(xs.join("\u0000")).digest("hex").slice(0, 24);
const missing = (id: unknown) => new QueryError("unknown_node", `no such change: ${String(id)}. Refresh the list: it may have been merged, closed or deleted`);
/** `repo-x:path` or `brain/repo-x:path` → `path`. */
const pathOf = (ref: string) => ref.slice(ref.indexOf(":") + 1).split("#")[0]!;

/**
 * Adds to the reach what gets to the change from other brains: going up the map from what changed, their screens and the
 * brains that call this one. A change another repo consumes is always of high reach, as in `risk`.
 */
export function reachAcross(reach: ChangeAnalysis["reach"], map: ChangeAnalysis["map"], brain: string): ChangeAnalysis["reach"] {
  const up = new Map<string, string[]>();
  for (const e of map.edges) (up.get(e.to) ?? up.set(e.to, []).get(e.to)!).push(e.from);
  const seen = new Set(map.nodes.filter((n) => n.state === "changed").map((n) => n.id)), front = [...seen];
  for (let id = front.pop(); id !== undefined; id = front.pop()) for (const x of up.get(id) ?? []) if (!seen.has(x)) { seen.add(x); front.push(x); }
  const others = map.nodes.filter((n) => n.brain !== brain && seen.has(n.id));
  if (!others.length) return reach;
  const known = new Set(reach.screens.map((x) => x.id));
  const otherRepos = [...new Set([...reach.otherRepos, ...others.map((n) => n.brain)])].sort();
  return { ...reach, level: "high", screens: [...reach.screens, ...others.filter((n) => n.type === "screen" && !known.has(n.id)).map((n) => ({ id: n.id, name: `${n.name} (${n.brain})` }))], otherRepos };
}

/** A rule can be verified by a test of another repo (`repo-y:path`): it does not run from this one. */
const ownTest = (ref: string, repo: string) => { const i = ref.indexOf(":"); return i < 0 || ref.slice(0, i).split("/").pop() === repo; };

export function createChangesService(registry: () => Promise<Registry>, options: { parts?: Partial<ChangesParts>; cacheDir?: string; auto?: boolean } = {}): ChangesService {
  const parts: ChangesParts = { read: readChanges, diff: diffReader, snapshot: changeSnapshot, map: changeMap, plan: planTests, run: runTests, ...options.parts };
  const cacheDir = options.cacheDir ?? join(tmpdir(), "flowbrain-changes");
  /** Pull requests are analyzed by themselves after each reading, so the list can say which are ready. */
  const auto = options.auto ?? true;

  let reading: { value: ChangesReading; at: number } | null = null;
  let inFlight: Promise<ChangesReading> | null = null;
  const entries = new Map<string, Entry>();
  const runs = new Map<string, { stored: StoredRun; live: { cancel(): void } | null }>();
  const waiting: string[] = [];
  let working = false, closed = false;

  async function read(refresh = false): Promise<ChangesReading> {
    if (!refresh && reading && Date.now() - reading.at < FRESH_MS) return reading.value;
    inFlight ??= (async () => {
      const value = await parts.read(await registry());
      reading = { value, at: Date.now() };
      if (auto) for (const c of value.list.changes) if (c.kind === "pr" && value.targets.has(c.id)) await enqueue(value, c.id, false);
      void pruneSnapshots({ cacheDir }).catch(() => undefined);
      return value;
    })().finally(() => { inFlight = null; });
    return inFlight;
  }

  async function find(id: unknown): Promise<{ r: ChangesReading; c: ChangeSummary }> {
    const r = await read();
    const c = typeof id === "string" ? r.list.changes.find((x) => x.id === id) : undefined;
    if (!c) throw missing(id);
    return { r, c };
  }

  function targetOf(r: ChangesReading, c: ChangeSummary): ChangeTarget {
    const t = r.targets.get(c.id);
    if (!t) throw new QueryError("invalid_parameter", c.checks.find((x) => x.id === "conflicts" && x.why)?.why ?? "the code of this change is not in the clone and could not be fetched");
    return t;
  }

  /** What identifies the code of a change now: with files on disk, the commit is not enough. */
  async function keyOf(t: ChangeTarget): Promise<string> {
    return sha(t.id, t.base ?? "", t.head, t.uncommitted ? await parts.diff.raw(t) : "");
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
          e.analysis = await analyze(r, t, e);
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
      const j = JSON.parse(await readFile(runFile(e), "utf8")) as Omit<StoredRun, "results"> & { results: Array<[string, TestResultsMap extends Map<string, infer V> ? V : never]> | null };
      const stored: StoredRun = { ...j, results: j.results ? new Map(j.results) : null };
      runs.set(e.key, { stored, live: null });
      return stored;
    } catch {
      return null;
    }
  }

  async function coverageOf(t: ChangeTarget, code: string, changedPaths: string[], raw: string, run: StoredRun | null, minimum: number): Promise<CoverageState> {
    const none = (why: string): CoverageState => ({ changed: null, repo: null, minimum, lines: {}, files: {}, source: null, why });
    let source: { kind: "run" | "file"; path: string; date: string; text: string } | null = null;
    let why = "the tests have not been run with coverage yet, and no coverage report was found in the clone";
    if (run?.coverage) source = { kind: "run", path: run.coverage.file, date: run.coverage.date, text: run.coverage.text };
    else {
      if (run?.coverageWhy) why = run.coverageWhy;
      // A report left by the user's own run only counts for exactly this code: that of a checkout with this commit.
      if (t.checkout) {
        const since = new Date((await git(t.clone, ["show", "-s", "--format=%cI", t.head])).trim());
        const f = await findCoverageFile(t.checkout, since);
        if (f && !f.stale) source = { kind: "file", path: f.path, date: f.date.toISOString(), text: await readFile(f.path, "utf8") };
        else if (f) why = `the report ${basename(f.path)} is older than the last commit: run the tests again`;
      }
    }
    if (!source) return none(why);
    try {
      const report = parseCoverage(source.text, basename(source.path));
      const roots = [...new Set([code, await realpath(code).catch(() => code), ...(t.checkout ? [t.checkout] : []), t.clone])];
      const c = changedCoverage(changedLines(raw), relativeReport(report, roots, changedPaths));
      return {
        ...c, minimum,
        // A run from here covers only the tests of the change: its total would say nothing about the repo.
        repo: source.kind === "file" ? totalCoverage(report) : null,
        source: { kind: source.kind, path: source.path, date: source.date },
      };
    } catch (e) {
      return none(`the coverage report could not be read: ${(e as Error).message}`);
    }
  }

  async function analyze(r: ChangesReading, t: ChangeTarget, e: Entry): Promise<ChangeAnalysis> {
    const c = r.list.changes.find((x) => x.id === t.id)!;
    const reg = await registry();
    if (!t.repoId) throw new Error(`${t.name} is not indexed yet: run flowbrain brains apply ${t.brain}`);
    const snap = (e.snapshot = await parts.snapshot(reg, t, { cacheDir, onStage: (s) => { e.stage = s; } }));
    e.stage = "analyze";
    const [ctx, files, raw] = [await loadContext(snap.brain.root), await parts.diff.files(t), await parts.diff.raw(t)];
    const paths = files.map((f) => f.path);
    const stored = await runOf(e);
    const coverage = await coverageOf(t, snap.code, paths, raw, stored, reg.review.minimumCoverage);
    const a = analyzeChange({ ctx, repo: t.repoId, brain: t.brain, rawDiff: raw, files, coverage, results: stored?.results ? { byFile: stored.results } : null });

    // The tests to run: those that verify the affected rules, and those the change itself brings.
    const tests = [...new Set([...a.cases.flatMap((x) => x.rules.flatMap((y) => y.tests.filter((z) => ownTest(z.file, t.repoId!)).map((z) => pathOf(z.file)))), ...files.filter((f) => f.test && f.status !== "deleted").map((f) => f.path)])].sort();
    const custom = reg.review.commands[t.name];
    const plan = tests.length ? await parts.plan(snap.code, tests, { out: join(cacheDir, "out", e.key), ...(custom ? { custom } : {}) }) : { why: "no test verifies what this change touches, and the change brings none" };
    if ("why" in plan) delete e.plan; else e.plan = plan;
    const run: TestRunState = {
      ...(stored?.state ?? { status: "never", passed: 0, failed: 0, skipped: 0 }),
      command: "why" in plan ? null : plan.command, folder: "why" in plan ? null : plan.folder, ...("why" in plan ? { why: plan.why } : {}),
    };

    const related = r.list.changes.filter((x) => x.kind === "pr" && x.id !== c.id && x.repo !== c.repo && x.branch !== null && x.branch === c.branch);
    const relatedPaths: Array<{ brain: string; repo: string; paths: string[] }> = [];
    for (const x of related) {
      const rt = r.targets.get(x.id);
      if (rt?.repoId) relatedPaths.push({ brain: rt.brain, repo: rt.repoId, paths: (await parts.diff.files(rt)).map((f) => f.path) });
    }
    const map = await parts.map({ registry: snap.registry, brain: t.brain, repo: t.repoId, changed: changedSymbols(ctx, t.repoId, raw), changedPaths: paths, cases: a.cases, coverage: coverage.lines, related: relatedPaths });
    // The reach comes from one brain's index; the screens and repos of the others that get to what changed are in the map.
    const reach = reachAcross(a.reach, map, t.brain);
    const checks = [...c.checks.filter((x) => x.id === "ci" || x.id === "conflicts"), ...analysisChecks({ cases: a.cases, coverage, run })];
    return {
      ...a, reach, id: t.id, head: t.head, coverage, run, map, checks, state: changeState(c.kind, checks, c.reviewers),
      notices: [...new Set([...snap.notices, ...a.notices, ...("why" in plan ? [] : plan.notices)])],
    };
  }

  /** The list as it came from git and the hosts, with what is known of each analysis. */
  function decorated(r: ChangesReading): ChangesList {
    const changes = r.list.changes.map((c) => {
      const e = entries.get(c.id);
      // Only a pull request is approved: a branch has no conditions pending.
      if (!e?.analysis && c.kind !== "pr") return { ...c, analysis: e?.status ?? ("none" as const) };
      const own = c.checks.filter((x) => x.id === "ci" || x.id === "conflicts");
      const why = e?.status === "failed" ? e.error! : r.targets.has(c.id) ? "not analyzed yet" : "its code could not be fetched";
      const rest: ChangeCheck[] = e?.analysis ? e.analysis.checks.filter((x) => !own.some((o) => o.id === x.id)) : (["tests", "rules", "coverage"] as const).map((id) => ({ id, state: "unknown" as const, data: {}, why }));
      const checks = [...own, ...rest];
      return { ...c, checks, state: changeState(c.kind, checks, c.reviewers), analysis: e?.status ?? ("none" as const) };
    });
    return { ...r.list, changes, analyzing: [...entries.values()].filter((e) => e.status === "queued" || e.status === "working").length };
  }

  const answer = (e: Entry): AnalysisAnswer => {
    if (e.status === "failed") return { status: "failed", error: e.error! };
    if (e.status !== "done") return { status: e.status, stage: e.stage };
    const live = runs.get(e.key);
    // While the tests run, the analysis is the one before them with the state of the run.
    return { status: "done", analysis: live?.live ? { ...e.analysis!, run: { ...live.stored.state, command: e.analysis!.run.command, folder: e.analysis!.run.folder } } : e.analysis! };
  };

  async function runChangeTests(id: unknown): Promise<TestRunState> {
    const { r, c } = await find(id);
    targetOf(r, c);
    const e = await enqueue(r, c.id, true);
    if (e.status !== "done" || !e.analysis) throw new QueryError("invalid_parameter", "the change is still being analyzed: wait for it to finish");
    if (runs.get(e.key)?.live) return (answer(e) as { analysis: ChangeAnalysis }).analysis.run;
    if (!e.plan) throw new QueryError("invalid_parameter", e.analysis.run.why ?? "there is no way to run the tests of this change");
    const plan = e.plan, out = join(cacheDir, "out", e.key);
    await rm(out, { recursive: true, force: true });
    await mkdir(out, { recursive: true, mode: 0o700 });
    const state: TestRunState = { status: "running", command: plan.command, folder: plan.folder, started: new Date().toISOString(), passed: 0, failed: 0, skipped: 0 };
    const p = parts.run(plan, { onOutput: (tail) => { state.output = tail; } });
    runs.set(e.key, { stored: { state, results: null, coverage: null }, live: p });
    void p.done.then(async (res: TestRunResult) => {
      let coverage: StoredRun["coverage"] = null;
      if (res.coverageFile) coverage = await readFile(res.coverageFile, "utf8").then((text) => ({ text, file: basename(res.coverageFile!), date: new Date().toISOString() }), () => null);
      const stored: StoredRun = { state: res.state, results: res.results, coverage, ...(res.coverageWhy ? { coverageWhy: res.coverageWhy } : {}) };
      await mkdir(join(cacheDir, "runs"), { recursive: true, mode: 0o700 });
      await writeAtomic(runFile(e), JSON.stringify({ ...stored, results: stored.results ? [...stored.results] : null }));
      // With the results, the same analysis again: the copy is already indexed, so it only crosses them.
      const t = reading?.value.targets.get(c.id);
      runs.set(e.key, { stored, live: null });
      if (t && entries.get(c.id) === e) e.analysis = await analyze(reading!.value, t, e);
    }).catch((x: Error) => {
      runs.set(e.key, { stored: { state: { ...state, status: "failed", output: x.message }, results: null, coverage: null }, live: null });
      if (e.analysis) e.analysis = { ...e.analysis, run: { ...state, status: "failed", output: x.message } };
    });
    return state;
  }

  return {
    list: async (refresh = false) => decorated(await read(refresh)),
    async detail(id) {
      const { r, c } = await find(id);
      const t = targetOf(r, c);
      const files = await parts.diff.files(t);
      const sum = (k: "additions" | "deletions") => files.reduce((n, f) => n + f[k], 0);
      const related = c.branch === null ? [] : r.list.changes.filter((x) => x.kind === "pr" && x.repo !== c.repo && x.branch === c.branch);
      return {
        change: decorated(r).changes.find((x) => x.id === c.id)!,
        files, additions: sum("additions"), deletions: sum("deletions"),
        related: related.map((x) => ({ id: x.id, title: x.title, number: x.number, repoName: x.repoName, provider: x.provider })),
        includesUncommitted: t.uncommitted,
      };
    },
    async diff(id, path, full) {
      const { r, c } = await find(id);
      if (typeof path !== "string" || !path) throw new QueryError("invalid_parameter", "path is missing");
      return parts.diff.file(targetOf(r, c), path, full);
    },
    async analysis(id) {
      const { r, c } = await find(id);
      targetOf(r, c);
      return answer(await enqueue(r, c.id, true));
    },
    async reanalyze(id) {
      const { r, c } = await find(id);
      targetOf(r, c);
      const e = entries.get(c.id);
      if (e && (e.status === "done" || e.status === "failed") && !runs.get(e.key)?.live) entries.delete(c.id);
      return answer(await enqueue(r, c.id, true));
    },
    runTests: runChangeTests,
    async cancelTests(id) {
      const { c } = await find(id);
      const e = entries.get(c.id), run = e ? runs.get(e.key) : undefined;
      if (!e || !run?.live) throw new QueryError("invalid_parameter", "no tests of this change are running");
      run.live.cancel();
      return run.stored.state;
    },
    close() {
      closed = true;
      waiting.length = 0;
      for (const x of runs.values()) x.live?.cancel();
    },
  };
}
