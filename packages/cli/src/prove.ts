import { createHash } from "node:crypto";
import { lstat, readFile, realpath, rm, utimes, writeFile } from "node:fs/promises";
import { cpus } from "node:os";
import { join, relative } from "node:path";
import { caseResult, FILE_DID_NOT_RUN, isInside, type Break } from "@flowbrain/core";
import { copyRepo, cloneOf, installMark } from "./repo-copy.js";
import { planAll, runAll, runTests, type TestResultsMap } from "./changes/tests-run.js";

/**
 * Whether the tests of a rule notice when it stops being true. Each way to break it (`breaks` of the rule) is applied in a copy
 * of the repo and its tests run there: they have to fail. What an agent says of its tests is never taken for proof.
 *
 * - `caught`: a test that passed before fails with the code broken.
 * - `missed`: they still pass. The rule can be broken and nobody finds out.
 * - `not_reached`: they still pass even with that whole file unreadable: they never run it (a mock replaces it, or it is another).
 * - `stale`: the text to change is not in the file, or is there more than once: the code changed since it was written.
 * - `unknown`: it cannot be said, and why: the tests did not pass before, or with the code broken they did not get to run.
 */
export type Verdict = "caught" | "missed" | "not_reached" | "stale" | "unknown";

export interface BreakResult {
  file: string;
  find: string;
  replace: string;
  verdict: Verdict;
  /** `caught`: the test that noticed and what it said. */
  test?: string;
  error?: string;
  /** `unknown` and `stale`: why. */
  why?: string;
  /** What was read when it was checked: with another code or another test, it says nothing. */
  of: string;
}

export interface ToProve {
  key: string;
  brain: string;
  repo: string;
  /** Folder of the repo. */
  folder: string;
  tests: Array<{ path: string; case: string | null }>;
  breaks: Break[];
}

type PlanOptions = Parameters<typeof planAll>[2];

const sha = (xs: string[]) => createHash("sha256").update(xs.join("\u0000")).digest("hex").slice(0, 24);
const TEST_PATH = /(?:^|\/)(?:__tests__|__mocks__|tests?|specs?)\/|\.(?:test|spec)\.[^/]+$|_test\.\w+$|(?:^|\/)test_[^/]+\.py$|Tests?\.\w+$/;

/** The file a break changes, if it is the product's code inside its repo. */
export async function codeOf(folder: string, b: Break): Promise<{ path: string; text: string } | { why: string }> {
  const path = b.file.slice(b.file.indexOf(":") + 1), abs = join(folder, path);
  if (!isInside(abs, folder) || path.split(/[\\/]/).includes("..")) return { why: "it is outside its repo" };
  if (TEST_PATH.test(path)) return { why: "it changes a test, not the code" };
  const s = await lstat(abs).catch(() => null);
  if (!s?.isFile()) return { why: "the file is not there any more" };
  return { path, text: await readFile(abs, "utf8") };
}

/** The text with the break applied. The end of line is the file's: whoever wrote the break did not see it. */
export function broken(text: string, b: Pick<Break, "find" | "replace">): { text: string } | { why: string } {
  const eol = text.includes("\r\n"), as = (s: string) => (eol ? s.replace(/\r?\n/g, "\r\n") : s);
  const find = as(b.find), at = text.indexOf(find);
  if (at < 0) return { why: "the text to change is not in the file: the code changed" };
  if (text.indexOf(find, at + 1) >= 0) return { why: "the text to change is more than once in the file" };
  const out = text.slice(0, at) + as(b.replace) + text.slice(at + find.length);
  return out === text ? { why: "it changes nothing" } : { text: out };
}

/** What a result is about: the break, the code it changes and the tests of the rule, as they are on disk. */
export async function stampOf(x: ToProve, b: Break, read: (path: string) => Promise<string> = (p) => readFile(p, "utf8").catch(() => "")): Promise<string> {
  const files = [b.file.slice(b.file.indexOf(":") + 1), ...new Set(x.tests.map((t) => t.path))];
  return sha([b.file, b.find, b.replace, ...x.tests.map((t) => `${t.path}::${t.case ?? ""}`), ...(await Promise.all(files.map((f) => read(join(x.folder, f)))))]);
}

const TIMEOUT = 3 * 60_000;

export interface ProveOptions {
  /** Its own folder: it is deleted when it ends. */
  dir: string;
  planOptions(x: ToProve): PlanOptions;
  onResult(key: string, r: BreakResult): void | Promise<void>;
  lanes?: number;
  timeoutMs?: number;
}

/** Checks them all. `done` rejects only if it could not start; cancelling keeps what was already known. */
export function prove(xs: ToProve[], options: ProveOptions): { done: Promise<void>; cancel(): void } {
  let cancelled = false;
  const live = new Set<{ cancel(): void }>();

  /** One run, of the given files of a repo, inside a copy. */
  async function run(x: ToProve, folder: string, files: string[], out: string): Promise<{ results: TestResultsMap | null; why?: string }> {
    const p = await planAll(folder, files, { ...options.planOptions(x), out });
    if ("why" in p) return { results: null, why: p.why };
    for (const y of p.plans) if (["vitest", "jest", "pytest"].includes(y.kind)) {
      // Nobody reads the coverage of this run, and it is what takes the longest.
      y.args = y.args.filter((a) => !/^--cov(?:erage)?(?:$|[-.=A-Z])/.test(a));
      y.coverage = null;
    }
    const r = runAll(p.plans, { run: (y, z) => runTests(y, { ...z, timeoutMs: options.timeoutMs ?? TIMEOUT }) });
    live.add(r);
    if (cancelled) r.cancel();
    const res = await r.done.finally(() => live.delete(r));
    const why = res.state.why ?? (res.results ? undefined : res.coverageWhy);
    return { results: res.results, ...(why ? { why } : {}) };
  }

  /** How each test of a rule ended: `null`, it did not get to run. */
  const ended = (x: ToProve, results: TestResultsMap | null) => x.tests.map((t) => {
    const list = results?.get(t.path);
    if (!list?.length || list.some((r) => r.result === "blocked" || r.name === FILE_DID_NOT_RUN)) return null;
    if (t.case !== null) return caseResult(list, t.case);
    const bad = list.find((r) => r.result === "failed");
    return bad ? { result: "failed" as const, ...(bad.error ? { error: bad.error } : {}) } : { result: list.every((r) => r.result === "skipped") ? ("skipped" as const) : ("passed" as const) };
  });

  const done = (async () => {
    await rm(options.dir, { recursive: true, force: true });
    try {
      const clones = new Map<string, ToProve[]>();
      for (const y of xs) {
        // By its real path, as git says the clone: one of them through a link would not be inside the other.
        const x = { ...y, folder: await realpath(y.folder).catch(() => y.folder) }, c = await realpath(await cloneOf(x.folder));
        clones.set(c, [...(clones.get(c) ?? []), x]);
      }
      let n = 0;
      for (const [clone, mine] of clones) {
        if (cancelled) return;
        await oneClone(clone, mine, join(options.dir, String(n++)));
      }
    } finally {
      await rm(options.dir, { recursive: true, force: true }).catch(() => undefined);
    }
  })();

  async function oneClone(clone: string, mine: ToProve[], dir: string): Promise<void> {
    const jobs: Array<{ x: ToProve; b: Break; path: string; text: string; after: string; of: string }> = [];
    const say = async (x: ToProve, b: Break, r: Omit<BreakResult, "file" | "find" | "replace" | "of">, of?: string) => { if (!cancelled) await options.onResult(x.key, { file: b.file, find: b.find, replace: b.replace, ...r, of: of ?? (await stampOf(x, b)) }); };
    for (const x of mine) for (const b of x.breaks) {
      const code = await codeOf(x.folder, b);
      const after = "why" in code ? code : broken(code.text, b);
      if ("why" in code || "why" in after) await say(x, b, { verdict: "stale", why: (after as { why: string }).why });
      else jobs.push({ x, b, path: code.path, text: code.text, after: after.text, of: await stampOf(x, b) });
    }
    if (!jobs.length) return;
    const count = Math.max(1, Math.min(jobs.length, options.lanes ?? Math.min(4, Math.floor(cpus().length / 3))));
    // One after the other: two at once would only fight for the disk.
    const lanes: Array<{ to: string; from: string; out: string }> = [];
    for (let i = 0; i < count && !cancelled; i++) lanes.push({ ...(await copyRepo(clone, join(dir, `copy-${i}`))), out: join(dir, `out-${i}`) });
    if (cancelled) return;
    const inCopy = (lane: { to: string; from: string }, folder: string) => join(lane.to, relative(clone, folder));

    // First, as the code is: a test that does not pass in the copy proves nothing when it fails.
    const base = new Map<string, { results: TestResultsMap | null; why?: string }>();
    const groups = new Map<string, ToProve[]>();
    for (const { x } of jobs) groups.set(`${x.brain}|${x.repo}`, [...(groups.get(`${x.brain}|${x.repo}`) ?? []), x]);
    let g = 0;
    const installed = await installMark(clone);
    for (const [k, group] of groups) {
      if (cancelled) return;
      base.set(k, await run(group[0]!, inCopy(lanes[0]!, group[0]!.folder), [...new Set(group.flatMap((x) => x.tests.map((t) => t.path)))].sort(), join(lanes[0]!.out, `base-${g++}`)));
      // It is told as soon as it happens, and nothing else runs: it should not, and if it does the person has to know.
      if ((await installMark(clone)) !== installed) throw new Error("the dependencies of your folder were installed again while the tests ran in the copy: install them again in your project before going on");
    }

    // Each write is given a later time: a runner that keeps what it compiled by the date of the file would not see the change.
    let clock = Date.now() / 1000;
    const put = async (file: string, text: string) => {
      await writeFile(file, text);
      clock += 5;
      await utimes(file, clock, clock);
    };
    const reached = new Map<string, Promise<boolean>>();
    let next = 0;
    await Promise.all(lanes.map(async (lane) => {
      for (let i = next++; i < jobs.length && !cancelled; i = next++) {
        const { x, b, path, text, after, of } = jobs[i]!;
        const folder = inCopy(lane, x.folder), file = join(folder, path), files = [...new Set(x.tests.map((t) => t.path))].sort();
        const first = base.get(`${x.brain}|${x.repo}`)!, before = ended(x, first.results), good = before.map((r) => r?.result === "passed");
        if (!good.some(Boolean)) {
          await say(x, b, { verdict: "unknown", why: first.why ?? before.find((r) => r?.error)?.error?.split("\n")[0] ?? "its tests do not pass as the code is now" }, of);
          continue;
        }
        const withText = async (t: string, out: string) => {
          await put(file, t);
          try {
            return await run(x, folder, files, join(lane.out, out));
          } finally {
            await put(file, text);
          }
        };
        const res = await withText(after, `${i}`), now = ended(x, res.results);
        if (cancelled) return;
        const hit = now.findIndex((r, j) => good[j] && r?.result === "failed");
        if (hit >= 0) {
          const t = x.tests[hit]!;
          await say(x, b, { verdict: "caught", test: t.case ?? t.path, ...(now[hit]!.error ? { error: now[hit]!.error!.slice(0, 2000) } : {}) }, of);
        } else if (now.some((r, j) => good[j] && r?.result !== "passed")) {
          const fell = files.flatMap((f) => res.results?.get(f) ?? []).find((r) => r.name === FILE_DID_NOT_RUN)?.error?.split("\n")[0];
          await say(x, b, { verdict: "unknown", why: fell ?? res.why ?? "with the code broken, its tests did not get to run" }, of);
        } else {
          // They still pass. Do they even run that file?
          const k = `${x.folder}|${path}|${x.tests.map((t) => `${t.path}::${t.case}`).join("|")}`;
          const runs = reached.get(k) ?? reached.set(k, withText("<<<<<<< flowbrain )]} not code\n", `${i}-reach`).then((r) => ended(x, r.results).some((y, j) => good[j] && y?.result !== "passed"))).get(k)!;
          await say(x, b, { verdict: (await runs) ? "missed" : "not_reached" }, of);
        }
      }
    }));
  }

  return { done, cancel: () => { cancelled = true; for (const r of live) r.cancel(); } };
}
