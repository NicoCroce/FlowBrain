import { createHash } from "node:crypto";
import { mkdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { caseResult, loadContext, QueryError, writeAtomic, type Registry, type TestRunState } from "@flowbrain/core";
import { git } from "./changes/git.js";
import { approveEngine, enginesOf, noteTried, type LoadedEngine } from "./changes/engines.js";
import { describePlans, planAll, runAll, type AllTestsResult, type TestPlan, type TestResultsMap } from "./changes/tests-run.js";
import { installMissing } from "./node-install.js";
import { brainRepos } from "./plan.js";
import { readPreferences, savePreference } from "./locale.js";
import { prove as proveAll, stampOf, type BreakResult, type ToProve } from "./prove.js";
import type { TestsAgain } from "./agent.js";

/**
 * The tests of the rules, run from Specifications: those the pages of the chosen brains name, over the code that is on disk.
 * As with a change, nothing runs until a person asks for it, and the page never sends a path or a command: only brain names.
 */
export interface RuleTestResult {
  /** `repo:path`, as the rule cites it. */
  file: string;
  case: string | null;
  result: "passed" | "failed" | "skipped" | "not_run";
  error?: string;
}

/** A clone the tests run in, and what was checked out there. */
export interface CheckedOut {
  repo: string;
  folder: string;
  /** `null`: detached. */
  branch: string | null;
  commit: string;
  /** It had changes nobody committed (the brain's own folder does not count). */
  dirty: boolean;
}

export interface SpecsRun {
  state: TestRunState;
  /** By `brain/feature|rule`. */
  rules: Record<string, RuleTestResult[]>;
  /** The brains it ran, and what could not be run, said as it is. */
  brains: string[];
  notices: string[];
  /** Where it ran (or would run). */
  where?: CheckedOut[];
  /** The same clones as they are now, to say when the results are of something else. Never kept. */
  now?: CheckedOut[];
  /** Nobody pressed "Run tests": an agent's request left new tests and they were run by themselves. */
  auto?: true;
  /** The commands of the registry it ran, as they are written there. */
  commands?: string[];
  /** Whether they run by themselves when an agent leaves new tests. Never kept. */
  again?: boolean;
  /** Whether the tests notice when a rule is broken. */
  proof?: Proof;
}

export interface Proof {
  status: "never" | "running" | "done" | "failed";
  /** Ways to break a rule already checked, of those asked for. */
  done: number;
  total: number;
  started?: string;
  finished?: string;
  why?: string;
  /** By `brain/feature|rule`. `old`: the code or the tests changed since. */
  rules: Record<string, Array<BreakResult & { old?: true }>>;
}

/** The person's choice of running them by themselves, on this machine. */
export interface AgainChoice { on(): Promise<boolean>; set(on: boolean): Promise<unknown> }
const inPreferences: AgainChoice = {
  on: async () => (await readPreferences(process.env))["testsAfterAgent"] !== false,
  set: (on) => savePreference(process.env, { testsAfterAgent: on }),
};

export interface SpecsTests {
  /** The run going on, or the last one of this project on this machine. */
  last(): Promise<SpecsRun>;
  /** What would run for these brains (all, without names), to show it before; with `prove`, only the tests of what is left to check. */
  plan(brains: unknown, prove?: unknown): Promise<SpecsRun>;
  /** Installs the Node these tests ask for, when it is missing, and answers the plan again. */
  installNode(brains: unknown): Promise<SpecsRun>;
  run(brains: unknown, approve?: unknown): Promise<SpecsRun>;
  cancel(): Promise<SpecsRun>;
  /**
   * Breaks the rules in a copy of the code and looks at whether their tests notice. Only what was not checked with the code and
   * the tests as they are now, unless `all`.
   */
  prove(brains: unknown, approve?: unknown, all?: unknown): Promise<SpecsRun>;
  /**
   * An agent's request left new tests in these brains: runs them again with those of the last run, without asking. Only with a
   * command a person already ran or approved on this machine; otherwise it says why, and the screen asks for it. Then it checks
   * that they notice when their rule is broken; with `tests: false`, only that: it left no new test, only ways to break rules.
   */
  again(brains: string[], what?: { tests: boolean }): Promise<TestsAgain>;
  /** Turns that on or off. */
  setAgain(on: unknown): Promise<SpecsRun>;
  close(): void;
}

interface Cited { key: string; brain: string; repo: string; path: string; case: string | null; line?: number }
interface Planned { brain: string; repo: string; plan: TestPlan; engine?: LoadedEngine }

/** What is checked out in the clones of these folders: one line per clone, whatever brains share it. */
async function checkedOut(folders: string[]): Promise<CheckedOut[]> {
  const tops = new Set<string>();
  for (const f of folders) {
    const top = await git(f, ["rev-parse", "--show-toplevel"]).then((x) => x.trim(), () => null);
    if (top) tops.add(top);
  }
  const out: CheckedOut[] = [];
  for (const folder of [...tops].sort()) {
    const commit = await git(folder, ["rev-parse", "--short", "HEAD"]).then((x) => x.trim(), () => null);
    if (!commit) continue;
    const branch = (await git(folder, ["symbolic-ref", "--short", "-q", "HEAD"]).catch(() => "")).trim() || null;
    const dirty = !!(await git(folder, ["status", "--porcelain", "--", ".", ":(exclude,glob)**/.flowbrain/**"]).catch(() => "")).trim();
    out.push({ repo: basename(folder), folder, branch, commit, dirty });
  }
  return out;
}

const never = (): TestRunState => ({ status: "never", command: null, folder: null, passed: 0, failed: 0, skipped: 0 });

export function createSpecsTests(registry: () => Promise<Registry>, options: { cacheDir?: string; plan?: typeof planAll; run?: typeof runAll; install?: typeof installMissing; choice?: AgainChoice; prove?: typeof proveAll } = {}): SpecsTests {
  const cacheDir = options.cacheDir ?? join(tmpdir(), "flowbrain-changes", "specs");
  const planner = options.plan ?? planAll, runner = options.run ?? runAll;
  let current: SpecsRun | null = null;
  let live: { cancel(): void } | null = null;
  const choice = options.choice ?? inPreferences;
  let starting = false, cancelled = false;
  /** Asked for while another run was going: they run when it ends. */
  let waiting: Set<string> | null = null, waitingTests = false;
  let proof: Proof | null = null, proving: { cancel(): void } | null = null;

  /** One per project: two registries never read each other's last run. */
  async function lastFile(end = ""): Promise<string> {
    const reg = await registry(), id = createHash("sha256").update(reg.brains.map((b) => b.root).sort().join("\u0000")).digest("hex").slice(0, 24);
    return join(cacheDir, `${id}${end}.json`);
  }

  async function prepare(names: unknown): Promise<{ brains: string[]; cited: Cited[]; planned: Planned[]; notices: string[]; commands: string[]; toProve: ToProve[]; options: Map<string, Omit<Parameters<typeof planAll>[2], "out">>; why?: string }> {
    const reg = await registry();
    if (names !== undefined && (!Array.isArray(names) || names.some((n) => !reg.brain(String(n))))) throw new QueryError("invalid_parameter", "brains must be names of brains of this project");
    const asked = Array.isArray(names) && names.length ? (names as string[]) : reg.brains.map((b) => b.name);
    const cited: Cited[] = [], planned: Planned[] = [], notices: string[] = [], commands = new Set<string>();
    const toProve: ToProve[] = [], planOptions = new Map<string, Omit<Parameters<typeof planAll>[2], "out">>();
    let why: string | undefined;
    for (const name of asked) {
      const b = reg.brain(name)!;
      const ctx = await loadContext(b.root).catch(() => null);
      const mine: Cited[] = [];
      for (const f of ctx?.code?.cards.values() ?? []) for (const s of f.specs) for (const t of s.tests) {
        const i = t.file.indexOf(":");
        if (i > 0) mine.push({ key: `${name}/${f.id}|${s.id}`, brain: name, repo: t.file.slice(0, i), path: t.file.slice(i + 1), case: t.case ?? null });
      }
      if (!mine.length) continue;
      cited.push(...mine);
      const repos = await brainRepos(b);
      for (const id of new Set(mine.map((x) => x.repo))) {
        const repo = repos.find((r) => r.id === id && r.exists);
        const files = [...new Set(mine.filter((x) => x.repo === id).map((x) => x.path))].sort();
        if (!repo) {
          notices.push(`${name}: ${id} is not a repo of this brain on this machine, so its tests do not run: ${files.join(", ")}`);
          continue;
        }
        const engines = (await enginesOf(b, id)).engines;
        const custom = reg.review.commands[basename(repo.path)];
        if (custom) commands.add(custom.run);
        const out = join(cacheDir, "out", `${name}-${id}`);
        const how = { ...(custom ? { custom } : {}), engines };
        planOptions.set(`${name}|${id}`, how);
        for (const f of ctx?.code?.cards.values() ?? []) for (const s of f.specs) {
          // A rule is checked in the repo of the code it breaks, with its tests of that repo.
          const breaks = (s.breaks ?? []).filter((b) => b.file.startsWith(`${id}:`)), key = `${name}/${f.id}|${s.id}`;
          const tests = mine.filter((x) => x.key === key && x.repo === id).map((x) => ({ path: x.path, case: x.case }));
          if (breaks.length && tests.length) toProve.push({ key, brain: name, repo: id, folder: repo.path, tests, breaks });
        }
        const p = await planner(repo.path, files, { out, ...how });
        const apart = [...(ctx?.code?.cards.values() ?? [])].flatMap((f) => f.specs.filter((s) => s.breaks?.some((b) => b.file.startsWith(`${id}:`)) && !s.tests.some((t) => t.file.startsWith(`${id}:`)) && s.tests.length).map((s) => `${f.id}/${s.id}`));
        if (apart.length) notices.push(`${name}, ${id}: these rules are broken in this repo and tested in another one, so whether their tests notice cannot be checked: ${apart.join(", ")}`);
        if ("why" in p) {
          why ??= p.why;
          notices.push(`${name}, ${id}: ${p.why}`);
          continue;
        }
        notices.push(...p.notices.map((n) => `${name}, ${id}: ${n}`));
        for (const plan of p.plans) {
          const engine = engines.find((x) => plan.engine && x.ref.id === plan.engine.id && x.ref.repo === plan.engine.repo);
          planned.push({ brain: name, repo: id, plan, ...(engine ? { engine } : {}) });
        }
      }
    }
    if (!planned.length) why ??= cited.length ? "none of the tests the rules name can run" : "no rule of these brains has a test yet: ask for them and they run from here";
    return { brains: asked, cited, planned, notices, commands: [...commands].sort(), toProve, options: planOptions, ...(planned.length || !why ? {} : { why }) };
  }

  const shown = (planned: Planned[]) => (planned.length ? describePlans(planned.map((x) => x.plan)) : { command: null, folder: null });

  const withNow = async (run: SpecsRun): Promise<SpecsRun> => (run.where ? { ...run, now: await checkedOut(run.where.map((x) => x.folder)) } : run);

  async function kept(): Promise<SpecsRun> {
    if (!current) {
      try {
        current = JSON.parse(await readFile(await lastFile(), "utf8")) as SpecsRun;
      } catch {
        return { state: never(), rules: {}, brains: [], notices: [] };
      }
    }
    return current;
  }

  async function keptProof(): Promise<Proof> {
    return (proof ??= await readFile(await lastFile("-proof"), "utf8").then((x) => JSON.parse(x) as Proof, () => ({ status: "never" as const, done: 0, total: 0, rules: {} })));
  }
  /** What was found, and what of it is of other code or other tests. */
  async function proofNow(): Promise<Proof> {
    const p = await keptProof();
    if (p.status === "running" || p.status === "never") return p;
    const now = new Map((await prepare(undefined)).toProve.map((x) => [x.key, x])), rules: Proof["rules"] = {};
    const texts = new Map<string, Promise<string>>(), read = (f: string) => texts.get(f) ?? texts.set(f, readFile(f, "utf8").catch(() => "")).get(f)!;
    for (const [k, rs] of Object.entries(p.rules)) {
      const x = now.get(k), mine: Proof["rules"][string] = [];
      for (const { old: _, ...r } of rs) {
        const b = x?.breaks.find((y) => same(y, r));
        if (b) mine.push({ ...r, ...((await stampOf(x!, b, read)) === r.of ? {} : { old: true as const }) });
      }
      if (mine.length) rules[k] = mine;
    }
    return { ...p, rules };
  }
  const same = (a: { file: string; find: string; replace: string }, b: { file: string; find: string; replace: string }) => a.file === b.file && a.find === b.find && a.replace === b.replace;

  const last = async () => ({ ...(await withNow(await kept())), again: await choice.on(), proof: await proofNow() });
  const whereOf = (planned: Planned[]) => checkedOut(planned.map((x) => x.plan.root));

  /** What is left to check: not checked yet, or with another code or other tests. */
  async function leftToProve(p: { toProve: ToProve[] }, all: boolean): Promise<ToProve[]> {
    const known = await proofNow();
    return p.toProve.map((x) => ({ ...x, breaks: x.breaks.filter((b) => all || !known.rules[x.key]?.some((r) => same(r, b) && !r.old)) })).filter((x) => x.breaks.length);
  }

  const plan = async (names: unknown, toProve: unknown = false): Promise<SpecsRun> => {
    const p = await prepare(names);
    if (toProve === true) {
      // Only their tests: the command with every test of the brain would not be what runs.
      const byRepo = new Map<string, ToProve[]>(), planned: Planned[] = [];
      for (const x of await leftToProve(p, false)) byRepo.set(`${x.brain}|${x.repo}`, [...(byRepo.get(`${x.brain}|${x.repo}`) ?? []), x]);
      for (const [k, xs] of byRepo) {
        const r = await planner(xs[0]!.folder, [...new Set(xs.flatMap((x) => x.tests.map((t) => t.path)))].sort(), { ...p.options.get(k), out: join(cacheDir, "out") });
        if ("why" in r) p.why ??= r.why;
        else planned.push(...r.plans.map((y) => ({ brain: xs[0]!.brain, repo: xs[0]!.repo, plan: y })));
      }
      p.planned = planned;
    }
    return { state: { ...never(), ...shown(p.planned), ...(p.why ? { why: p.why } : {}) }, rules: {}, brains: p.brains, notices: p.notices, where: await whereOf(p.planned) };
  };

  /** The command of a profile runs only approved, and only as the person saw it. */
  async function approved(planned: Planned[], approve: unknown): Promise<void> {
    const seen = new Set(Array.isArray(approve) ? approve : []);
    for (const x of planned) if (x.plan.engine && !x.engine?.ref.approved && !seen.has(x.plan.engine.hash)) throw new QueryError("invalid_parameter", `nobody approved on this machine the command the profile gives for ${x.plan.engine.name}`);
    for (const x of planned) if (x.engine && !x.engine.ref.approved) {
      await approveEngine(x.engine);
      x.engine.ref.approved = true;
    }
  }

  /** What was asked for while something was going, now that it ended. */
  const goOn = () => {
    const next = waiting, tests = waitingTests;
    waiting = null;
    waitingTests = false;
    if (next && !cancelled) void again([...next], { tests }).catch(() => { /* the screen says which rules have tests that were not run */ });
    return !!next && !cancelled;
  };

  const prove: SpecsTests["prove"] = async (names, approve = [], all = false) => {
    if (live || starting || proving) return last();
    starting = true;
    cancelled = false;
    try {
      const p = await prepare(names), known = await proofNow(), xs = await leftToProve(p, all === true);
      if (!p.planned.length) throw new QueryError("invalid_parameter", p.why!);
      if (!xs.length) throw new QueryError("invalid_parameter", p.toProve.length ? "everything there is to check was already checked with this code and these tests" : "no rule of these brains says how to break it yet: ask the agent for it");
      // Only the commands these tests run with, which are the ones the person was shown.
      const mine = new Set(xs.flatMap((x) => x.tests.map((t) => `${x.brain}|${x.repo}|${t.path}`)));
      await approved(p.planned.filter((x) => x.plan.tests.some((t) => mine.has(`${x.brain}|${x.repo}|${t}`))), approve);
      const dir = await lastFile("-copies").then((x) => x.replace(/\.json$/, ""));
      const made: Proof = (proof = { status: "running", done: 0, total: xs.reduce((n, x) => n + x.breaks.length, 0), started: new Date().toISOString(), rules: known.rules });
      // One write after the other: several copies end at the same time.
      let saving: Promise<void> = Promise.resolve();
      const save = () => (saving = saving.catch(() => undefined).then(async () => {
        await mkdir(cacheDir, { recursive: true, mode: 0o700 });
        await writeAtomic(await lastFile("-proof"), JSON.stringify(made.status === "running" ? { ...made, status: "failed", why: "interrupted" } : made));
      }));
      const r = (options.prove ?? proveAll)(xs, {
        dir,
        planOptions: (x) => ({ ...p.options.get(`${x.brain}|${x.repo}`), out: "" }),
        async onResult(key, res) {
          made.rules[key] = [...(made.rules[key] ?? []).filter((y) => !same(y, res)), res];
          made.done++;
          await save();
        },
      });
      proving = { cancel: () => { cancelled = true; r.cancel(); } };
      void r.done
        .then(() => { made.status = cancelled ? "failed" : "done"; if (cancelled) made.why = "cancelled"; }, (e: Error) => { made.status = "failed"; made.why = e.message.split("\n")[0]!; })
        .then(() => { made.finished = new Date().toISOString(); return save(); })
        .catch(() => { /* it is still in view until the app closes */ })
        .finally(() => { proving = null; goOn(); });
      return await last();
    } finally {
      starting = false;
    }
  };

  const run: SpecsTests["run"] = async (names, approve = []) => {
    if (live || starting || proving) return last();
    starting = true;
    cancelled = false;
    try {
      const p = await prepare(names);
      if (!p.planned.length) throw new QueryError("invalid_parameter", p.why!);
      await approved(p.planned, approve);
      await rm(join(cacheDir, "out"), { recursive: true, force: true });
      for (const x of p.planned) await mkdir(join(cacheDir, "out", `${x.brain}-${x.repo}`, String(p.planned.filter((y) => y.brain === x.brain && y.repo === x.repo).indexOf(x))), { recursive: true, mode: 0o700 });

      const state: TestRunState = { status: "running", ...shown(p.planned), started: new Date().toISOString(), passed: 0, failed: 0, skipped: 0 };
      const made: SpecsRun = (current = { state, rules: {}, brains: p.brains, notices: p.notices, where: await whereOf(p.planned), commands: p.commands });
      let stop: (() => void) | null = null;
      live = { cancel: () => { cancelled = true; stop?.(); } };

      void (async () => {
        // One repo after the other, each on its own: two repos may have a test with the same path.
        const byRepo = new Map<string, Planned[]>();
        for (const x of p.planned) (byRepo.get(`${x.brain}|${x.repo}`) ?? byRepo.set(`${x.brain}|${x.repo}`, []).get(`${x.brain}|${x.repo}`)!).push(x);
        const results = new Map<string, TestResultsMap>(), all: AllTestsResult[] = [];
        for (const [k, group] of byRepo) {
          if (cancelled) break;
          const r = runner(group.map((x) => x.plan), { onOutput: (tail) => { state.output = tail; } });
          stop = r.cancel;
          const res = await r.done;
          all.push(res);
          if (res.results) results.set(k, res.results);
          for (const x of group) {
            const tests = x.plan.tests.flatMap((f) => res.results?.get(f) ?? []);
            if (x.engine && tests.length) await noteTried(x.engine, { passed: tests.filter((y) => y.result === "passed").length, failed: tests.filter((y) => y.result === "failed").length });
          }
        }
        for (const t of p.cited) {
          const list = results.get(`${t.brain}|${t.repo}`)?.get(t.path);
          let one: Omit<RuleTestResult, "file" | "case"> = { result: "not_run" };
          if (list && !list.some((x) => x.result === "blocked")) {
            if (t.case !== null) one = caseResult(list, t.case) ?? one;
            else {
              const failed = list.find((x) => x.result === "failed");
              one = failed ? { result: "failed", ...(failed.error ? { error: failed.error } : {}) } : { result: list.every((x) => x.result === "skipped") ? "skipped" : "passed" };
            }
          }
          (made.rules[t.key] ??= []).push({ file: `${t.repo}:${t.path}`, case: t.case, ...one });
        }
        const sum = (k: "passed" | "failed" | "skipped") => all.reduce((n, r) => n + r.state[k], 0);
        const why = all.find((r) => r.state.why)?.state.why;
        const output = all.filter((r) => r.state.status === "failed").flatMap((r) => (r.state.output ? [r.state.output] : [])).join("\n");
        const blocked = all.flatMap((r) => (r.state.blocked ? [r.state.blocked] : []));
        const { output: _, ...rest } = state;
        made.state = {
          ...rest,
          status: cancelled || all.some((r) => r.state.status === "failed") ? "failed" : "done",
          finished: new Date().toISOString(),
          passed: sum("passed"), failed: sum("failed"), skipped: sum("skipped"),
          ...(cancelled ? { why: "cancelled" } : why ? { why } : {}),
          ...(output ? { output } : {}),
          ...(blocked.length ? { blocked: { files: blocked.reduce((n, b) => n + b.files, 0), packages: [...new Set(blocked.flatMap((b) => b.packages))].sort() } } : {}),
        };
        await mkdir(cacheDir, { recursive: true, mode: 0o700 });
        await writeAtomic(await lastFile(), JSON.stringify(made));
      })()
        .catch((e: Error) => { made.state = { ...made.state, status: "failed", output: e.message, finished: new Date().toISOString() }; })
        .finally(() => {
          live = null;
          // Run by themselves for what an agent left: then, whether they notice when their rule is broken.
          if (!goOn() && made.auto && !cancelled) void prove(made.brains).catch(() => { /* nothing to check, or it cannot run: the screen says it */ });
        });
      return made;
    } finally {
      starting = false;
    }
  };

  const again: SpecsTests["again"] = async (brains, what = { tests: true }) => {
    if (!(await choice.on())) return { why: "off" };
    if (live || starting || proving) {
      waiting = new Set([...(waiting ?? []), ...brains]);
      waitingTests ||= what.tests;
      return { started: true };
    }
    const reg = await registry(), before = await kept();
    const p = await prepare([...new Set([...before.brains, ...brains])].filter((n) => reg.brain(n)));
    if (!p.planned.length) return { why: "cannot", ...(p.why ? { detail: p.why } : {}) };
    // Nothing a person has not seen: a profile's command approved as it is now, and the others already run here.
    if (p.planned.some((x) => x.plan.engine && !x.engine?.ref.approved)) return { why: "approve" };
    if (before.state.status === "never" && p.planned.some((x) => !x.plan.engine)) return { why: "never" };
    if (p.commands.some((c) => !before.commands?.includes(c))) return { why: "approve" };
    // With another Node they may fail for that alone: better not run than say that the new tests fail.
    if (p.planned.some((x) => x.plan.node && !x.plan.node.found)) return { why: "node" };
    if (!what.tests) {
      await prove(brains);
      return { started: true };
    }
    await run(p.brains);
    if (current) current.auto = true;
    return { started: true };
  };

  return {
    last,
    plan,
    run,
    prove,
    again,
    async setAgain(on) {
      if (typeof on !== "boolean") throw new QueryError("invalid_parameter", "on must be true or false");
      await choice.set(on);
      return last();
    },
    async installNode(names) {
      await (options.install ?? installMissing)((await prepare(names)).planned.map((x) => x.plan));
      return plan(names);
    },
    async cancel() {
      if (!live && !proving) throw new QueryError("invalid_parameter", "no tests are running");
      live?.cancel();
      proving?.cancel();
      return last();
    },
    close() {
      live?.cancel();
      proving?.cancel();
    },
  };
}
