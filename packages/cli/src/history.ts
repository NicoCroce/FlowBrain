import { createHash } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { appendFile, copyFile, mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { configHome, isInside, maskSecrets, QueryError, relativePosix, toPosix, writeAtomic } from "@flowbrain/core";
import type { Job } from "./agent.js";
import { git } from "./changes/git.js";

/**
 * What was asked of the agent, kept after the app closes (dec. 415): what was asked, what it answered, its steps, the files
 * that changed meanwhile with their diff, and the commits that appeared. It is of this person and this machine: it lives in
 * the user's configuration folder, never in the project, and with the secrets masked.
 *
 * What changed is the difference between two pictures of the working tree, one before the agent and one after. Each picture is
 * a git tree written with its own index and its own object folder: nothing is written in the person's repository, and what
 * was already uncommitted is not attributed to the agent.
 */

export interface TouchedFile {
  /** From the project's folder (`../other-repo/src/x.ts` if it is outside). */
  path: string;
  state: "added" | "deleted" | "edited";
  /** The agent edited or wrote it. Otherwise it changed meanwhile: a command it ran (reindexing), or someone else. */
  own: boolean;
  /** Its diff, with secrets masked. Absent if there is none to show. */
  patch?: string;
  /** Why there is no diff: too long, or git does not follow the file. */
  without?: "long" | "ignored";
  /** What git needs, with the diff, to take it back: its clone and the header of the diff. Absent if it cannot be: see `fixed`. */
  undo?: { top: string; head: string };
  /** Why it can only be taken back by hand: its diff is not whole here, or (`shared`) it also has what another request did at the same time. */
  fixed?: "secret" | "long" | "ignored" | "binary" | "shared";
}
/** What a person decided about what a request changed. `pending`: nobody has yet. */
export interface Review { state: "pending" | "accepted" | "discarded"; at?: number; /** Those made with it, one for each clone. */ commits?: Array<{ repo: string; branch: string; hash: string }> }
/** What would be committed of an accepted request, to show it before. */
export interface CommitPlan {
  /** `branch`: the one it is on now. */
  repos: Array<{ repo: string; branch: string; files: string[] }>;
  /** The branch it goes to: it is created if it is not there. */
  to: string;
  /** Git ignores them: they are not committed. */
  left: string[];
  /** They changed again afterwards: what is committed is what was reviewed, and the rest stays uncommitted. */
  later: string[];
  message: string;
}
/** What one commit with everything accepted would have. */
export interface AllPlan extends Omit<CommitPlan, "later"> {
  /** The requests that go in it. */
  requests: string[];
  /** Files that go whole, with what they already had uncommitted: the requests were made over it and it cannot be told apart. */
  whole: string[];
  /** They can only be committed by hand: they stay out. */
  hand: string[];
  /** What is uncommitted and no request changed: it stays out. */
  rest: string[];
}
export interface NewCommit {
  hash: string;
  author: string;
  subject: string;
  repo: string;
}

/** A line of the list. */
export interface HistorySummary {
  id: string;
  run?: string;
  type: string;
  label: string;
  repo?: string;
  batch?: { n: number; of: number };
  brains: string[];
  created: number;
  finished?: number;
  /** `interrupted`: the app closed before it ended. */
  status: Job["status"] | "interrupted";
  resolved?: number;
  total?: number;
  asked: string[];
  files: Array<Pick<TouchedFile, "path" | "own">>;
  commits: number;
  /** Absent if it changed nothing to look at (or only drafts, which have a review of their own). */
  review?: Review["state"];
  /** It was committed from here. */
  committed?: true;
}
/** The whole request, as the viewer draws one that has just finished. */
export interface HistoryEntry extends Omit<Job, "status" | "changes"> {
  status: HistorySummary["status"];
  changes: [];
  touched: TouchedFile[];
  commits: NewCommit[];
  /** Whether git could compare what there was before with what there was after. */
  compared: boolean;
  review?: Review;
}

export interface Trace {
  /**
   * The agent has ended (and nothing else has been touched yet). `edited`: absolute paths it said it edits. `others`: those that requests working at the same time
   * said they edit, which are not changes of this one. `null`: git could not compare. */
  end(edited: Iterable<string>, others?: Iterable<string>): Promise<TouchedFile[] | null>;
}
export interface History {
  /** Before launching the agent. `tops`: the folders of the project and its repos. */
  begin(t: Job, cwd: string, folders: string[]): Promise<Trace>;
  /** The server wrote a page with what the agent answered: it is also a change of that request. */
  wrote(id: string, cwd: string, path: string, before: string, after: string): Promise<void>;
  /** A person accepts what a request changed, or takes it back: all of it or nothing, and never over later work. */
  decide(id: string, state: "accepted" | "discarded", live: ReadonlySet<string>): Promise<HistoryEntry>;
  /** What a commit of an accepted request would have. It rejects, saying why, if it cannot be made. */
  plan(id: string): Promise<CommitPlan>;
  /** Commits only what that request changed, as the person says it, in `to` (the branch the plan says, if absent). Never pushes. */
  commit(id: string, message: string, to?: string): Promise<HistoryEntry>;
  /** Accepts several at once, without opening them. */
  acceptAll(ids: string[], live: ReadonlySet<string>): Promise<HistoryEntry[]>;
  /** What one commit with every accepted request would have. */
  planAll(live: ReadonlySet<string>): Promise<AllPlan>;
  /** One commit (in each clone) with every accepted request of `ids`: those that were shown. Never pushes. */
  commitAll(ids: string[], message: string, live: ReadonlySet<string>, to?: string): Promise<HistoryEntry[]>;
  /** The job has ended, with its outcome. */
  save(t: Job): Promise<void>;
  list(live: ReadonlySet<string>): Promise<HistorySummary[]>;
  entry(id: string, live: ReadonlySet<string>): Promise<HistoryEntry | null>;
}

/** The path without links, even of a file that is no longer there: git answers with real ones. */
function real(p: string): string {
  try {
    return realpathSync.native(p);
  } catch {
    const up = dirname(p);
    return up === p ? p : join(real(up), basename(p));
  }
}

/** The folder itself, or the closest one above that is still there. */
const existing = (p: string): string => (existsSync(p) || dirname(p) === p ? p : existing(dirname(p)));

const LONG = 200_000;
const NO_ENV = [":(exclude,glob)**/.env", ":(exclude,glob)**/.env.*"];
// A large file kept outside git is compared as it is: its filter would write in the person's repository.
const QUIET = ["-c", "core.quotePath=false", "-c", "core.fsmonitor=false", "-c", "filter.lfs.clean=cat", "-c", "filter.lfs.process=", "-c", "filter.lfs.required=false"];

interface Picture { top: string; head: string | null; tree: string; env: Record<string, string> }

/** A picture of the working tree of a repository, new files included (not the ignored ones). `null` if git cannot take it. */
async function picture(top: string, folder: string): Promise<Picture | null> {
  try {
    const at = async (what: string) => resolve(top, (await git(top, ["rev-parse", "--git-path", what])).trim());
    const objects = join(folder, "objects"), index = join(folder, "index");
    await mkdir(objects, { recursive: true });
    // From the real index, git only reads again what changed.
    // The copy keeps its time (rounded down): by it git knows which files may have changed in the instant it was written, and a
    // newer one would make it skip an edit of the person, that would then look like the agent's.
    const own = await at("index");
    await copyFile(own, index).then(async () => { const s = Math.floor((await stat(own)).mtimeMs / 1000); await utimes(index, s, s); }).catch(() => rm(index, { force: true }));
    const env = { GIT_INDEX_FILE: index, GIT_OBJECT_DIRECTORY: objects, GIT_ALTERNATE_OBJECT_DIRECTORIES: await at("objects") };
    return { top, env, ...(await now(top, env)) };
  } catch {
    return null;
  }
}
async function now(top: string, env: Record<string, string>): Promise<{ head: string | null; tree: string }> {
  await git(top, [...QUIET, "add", "-A", "--", ".", ...NO_ENV], { env });
  return { tree: (await git(top, ["write-tree"], { env })).trim(), head: (await git(top, ["rev-parse", "-q", "--verify", "HEAD"], { ok: [1] })).trim() || null };
}

async function difference(before: Picture, after: { head: string | null; tree: string }): Promise<Array<{ path: string; state: TouchedFile["state"]; patch: string; head: string }>> {
  if (before.tree === after.tree) return [];
  const args = ["--no-renames", "--no-ext-diff", "--no-color", before.tree, after.tree];
  const names = (await git(before.top, [...QUIET, "diff", "--name-status", "-z", ...args], { env: before.env })).split("\0");
  const patches = (await git(before.top, [...QUIET, "diff", "-p", ...args], { env: before.env })).split(/^(?=diff --git )/m).filter(Boolean);
  const out: Array<{ path: string; state: TouchedFile["state"]; patch: string; head: string }> = [];
  // Both lists come in the same order.
  for (let i = 0; i + 1 < names.length; i += 2) out.push({ path: names[i + 1]!, state: names[i] === "A" ? "added" : names[i] === "D" ? "deleted" : "edited", ...parted(patches[i / 2] ?? "") });
  return out;
}
/** The header of a diff, which only git needs, apart from what a person reads. */
function parted(whole: string): { head: string; patch: string } {
  const head = /^diff --git [^\n]*\n(?:(?:index|old mode|new mode|new file|deleted file)[^\n]*\n)*/.exec(whole)?.[0] ?? "";
  return { head, patch: whole.slice(head.length) };
}
/** A changed file as it is kept: its diff to read, and what is needed to take it back when it is whole. */
function touched(root: string, top: string, d: { path: string; state: TouchedFile["state"]; patch: string; head: string }, own: boolean, shared = false): TouchedFile {
  const patch = maskSecrets(d.patch), fixed = patch.length > LONG ? "long" as const : patch !== d.patch ? "secret" as const : /^(?:Binary files |GIT binary patch)/m.test(d.patch) && !/^@@/m.test(d.patch) ? "binary" as const : null;
  return { path: relativePosix(root, join(top, d.path)), state: d.state, own, ...(patch.length > LONG ? { without: "long" as const } : { patch }), ...(!own ? {} : fixed ? { fixed } : { undo: { top, head: d.head }, ...(shared ? { fixed: "shared" as const } : {}) }) };
}

/**
 * Takes back what a request changed, in the working tree only (nothing is committed nor added). First it is seen whether every
 * file can: with one that changed again in the same lines, none is touched.
 */
async function takeBack(e: HistoryEntry): Promise<void> {
  const own = e.touched.filter((f) => f.own), hand = own.filter((f) => !f.undo || f.fixed);
  if (hand.length) throw new QueryError("invalid_parameter", `these files can only be taken back by hand: ${hand.map((f) => f.path).join(", ")}`);
  const apply = (top: string, fs: TouchedFile[], check: boolean) => git(top, ["-c", "core.quotePath=false", "apply", "-R", "--whitespace=nowarn", ...(check ? ["--check"] : []), "-"], { input: fs.map((f) => f.undo!.head + (f.patch ?? "")).join("") });
  const changed: string[] = [];
  for (const f of own) await apply(f.undo!.top, [f], true).catch(() => changed.push(f.path));
  if (changed.length) throw new QueryError("invalid_parameter", `changed again since that request: ${changed.join(", ")}`);
  const tops = new Map<string, TouchedFile[]>();
  for (const f of own) tops.set(f.undo!.top, [...(tops.get(f.undo!.top) ?? []), f]);
  for (const [top, fs] of tops) await apply(top, fs, false);
}

const no = (m: string) => new QueryError("invalid_parameter", m);
const patchOf = (fs: TouchedFile[]) => fs.map((f) => f.undo!.head + (f.patch ?? "")).join("");

/** The branch a commit would go to, once it is sure that the clone can take one with nothing else in it. */
async function ready(top: string): Promise<string> {
  const name = basename(top), branch = (await git(top, ["symbolic-ref", "--short", "-q", "HEAD"], { ok: [1] })).trim();
  if (!branch) throw no(`${name} is on no branch: switch to one to commit`);
  for (const m of ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply"]) if (await stat(resolve(top, (await git(top, ["rev-parse", "--git-path", m])).trim())).catch(() => null)) throw no(`${name} is in the middle of a merge or a rebase: finish it first`);
  if ((await git(top, ["diff", "--cached", "--name-only"])).trim()) throw no(`${name} has changes already staged, and they would go in the same commit: commit them or unstage them first`);
  return branch;
}

interface AllGroup { top: string; branch: string; /** What goes line by line, in the order it was made. */ lines: TouchedFile[]; /** Paths in the clone that go as they are on disk. */ whole: string[]; /** Everything that goes, from the project's folder. */ files: string[] }
/**
 * What every accepted request changed, by clone, for one commit. Where their lines can be told apart from what was
 * uncommitted before, only they go; where they cannot (they were made over a file nobody had committed), the file goes whole.
 */
async function allCommittable(es: HistoryEntry[], waiting: HistoryEntry[], root: string, to: (branch: string) => string): Promise<{ groups: AllGroup[]; left: string[]; hand: string[]; whole: string[]; rest: string[] }> {
  if (!es.length) throw no("there is nothing accepted to commit");
  const left = new Set<string>(), hand = new Set<string>(), whole: string[] = [], rest: string[] = [], tops = new Map<string, Map<string, TouchedFile[]>>();
  const inTop = (f: TouchedFile) => /^diff --git a\/([^\n]*) b\/\1$/m.exec(f.undo!.head)?.[1];
  const own = [...es].sort((a, b) => (a.finished ?? a.created) - (b.finished ?? b.created)).flatMap((e) => e.touched.filter((f) => f.own));
  // What the agent wrote for itself outside every clone (a script in the temporary folder) is nothing to commit.
  const inClone = (p: string) => git(existing(dirname(resolve(root, p))), ["rev-parse", "--show-toplevel"]).then(() => true, () => false);
  for (const f of own) if (!f.undo && !left.has(f.path) && !hand.has(f.path)) {
    if (f.fixed !== "ignored") hand.add(f.path);
    else if (await inClone(f.path)) left.add(f.path);
  }
  // One of its requests cannot be read whole: what the others did in it is not all there is.
  for (const f of own) if (f.undo && !hand.has(f.path)) {
    const p = inTop(f);
    if (p === undefined) { hand.add(f.path); continue; }
    if ((await git(f.undo.top, ["check-ignore", "--", p], { ok: [1] })).trim()) { left.add(f.path); continue; }
    const by = tops.get(f.undo.top) ?? tops.set(f.undo.top, new Map()).get(f.undo.top)!;
    by.set(p, [...(by.get(p) ?? []), f]);
  }
  const groups: AllGroup[] = [], undecided = new Set(waiting.flatMap((e) => e.touched.filter((f) => f.own).map((f) => f.path))), mixed: string[] = [];
  for (const [top, by] of tops) {
    const g: AllGroup = { top, branch: await ready(top), lines: [], whole: [], files: [] };
    await withIndex(top, await baseOf(top, g.branch, to(g.branch)), async (env) => {
      const dirty = new Set((await git(top, ["status", "--porcelain", "-z", "--no-renames", "-uall"])).split("\0").filter(Boolean).map((l) => l.slice(3)));
      for (const [p, fs] of by) {
        // Committed by hand, or taken back, since then.
        if (!dirty.has(p)) continue;
        // What two requests did in it at the same time is not told apart by lines.
        let alone = !fs.some((f) => f.fixed === "shared");
        for (const f of fs) alone = alone && await git(top, ["-c", "core.quotePath=false", "apply", "--cached", "--whitespace=nowarn", "-"], { env, input: patchOf([f]) }).then(() => true, () => false);
        g.files.push(fs[0]!.path);
        if (alone) g.lines.push(...fs);
        else {
          g.whole.push(p);
          whole.push(fs[0]!.path);
          if (undecided.has(fs[0]!.path)) mixed.push(fs[0]!.path);
        }
      }
      for (const p of dirty) if (!by.has(p)) rest.push(p);
    });
    if (g.files.length) groups.push(g);
  }
  if (mixed.length) throw no(`these files also have what a request you have not decided on changed: ${mixed.join(", ")}`);
  if (!groups.length) throw no("everything accepted is already committed, or can only be committed by hand");
  return { groups, left: [...left], hand: [...hand], whole, rest };
}

/** Where what the agent does is committed, apart from the branch the person works on. */
const APART = "feat/flowbrain-dev";
const SHARED = /^(?:main|master|trunk|develop|production)$/;

/** Runs `fn` with an index of its own that has what `rev` has: the person's is not touched. */
async function withIndex<T>(top: string, rev: string, fn: (env: Record<string, string>) => Promise<T>): Promise<T> {
  const temp = await mkdtemp(join(tmpdir(), "flowbrain-commit-"));
  try {
    const env = { GIT_INDEX_FILE: join(temp, "index"), GIT_OBJECT_DIRECTORY: join(temp, "objects"), GIT_ALTERNATE_OBJECT_DIRECTORIES: resolve(top, (await git(top, ["rev-parse", "--git-path", "objects"])).trim()) };
    await mkdir(env.GIT_OBJECT_DIRECTORY);
    await git(top, ["read-tree", rev], { env });
    return await fn(env);
  } finally {
    await rm(temp, { recursive: true, force: true }).catch(() => {});
  }
}
/** The commit a new one would go on top of in the branch `to`, once it is sure that what is uncommitted can be taken there. */
async function baseOf(top: string, branch: string, to: string): Promise<string> {
  if (to === branch) return "HEAD";
  await git(top, ["check-ref-format", "--branch", to]).catch(() => { throw no(`that is not a name for a branch: ${to}`); });
  const at = (await git(top, ["rev-parse", "-q", "--verify", `refs/heads/${to}`], { ok: [1] })).trim();
  if (!at) return "HEAD";
  await git(top, ["read-tree", "-n", "-m", "-u", "HEAD", at]).catch((e: Error) => { throw no(`${basename(top)} cannot go to ${to} with what is uncommitted: ${e.message}`); });
  return at;
}
/** Goes to the branch (creating it if it is not there), stages and commits. If it cannot, everything is left as it was, also the branch. */
async function commitIn(top: string, to: string, message: string, stage: () => Promise<void>): Promise<{ repo: string; branch: string; hash: string }> {
  const from = (await git(top, ["symbolic-ref", "--short", "HEAD"])).trim(), created = from !== to && !(await git(top, ["rev-parse", "-q", "--verify", `refs/heads/${to}`], { ok: [1] })).trim();
  if (from !== to) await git(top, created ? ["switch", "-q", "-c", to] : ["switch", "-q", to]).catch((e: Error) => { throw no(`${basename(top)} cannot go to ${to} with what is uncommitted: ${e.message}`); });
  const head = () => git(top, ["rev-parse", "HEAD"]).then((x) => x.trim(), () => ""), at = await head();
  try {
    await stage();
    // With the project's hooks: what they check is asked of this commit too.
    await git(top, ["commit", "-q", "-F", "-"], { input: message.trim() + "\n", timeoutMs: 10 * 60_000 });
  } catch (x) {
    // Nothing was staged before: it is left that way.
    if ((await head()) === at) {
      await git(top, ["reset", "-q"]).catch(() => undefined);
      if (from !== to) await git(top, ["switch", "-q", from]).then(() => (created ? git(top, ["branch", "-q", "-D", to]) : ""), () => undefined).catch(() => undefined);
    }
    throw x;
  }
  return { repo: basename(top), branch: to, hash: await head() };
}

/** What a request changed, by clone, once it is sure that it can be committed alone. Nothing is written. */
async function committable(e: HistoryEntry, to: (branch: string) => string): Promise<{ groups: Array<{ top: string; branch: string; files: TouchedFile[] }>; left: string[]; later: string[] }> {
  if (e.review?.state !== "accepted") throw no("accept it before committing it");
  if (e.review.commits) throw no("it was already committed");
  const own = e.touched.filter((f) => f.own), left = own.filter((f) => f.fixed === "ignored").map((f) => f.path), tops = new Map<string, TouchedFile[]>();
  const hand = own.filter((f) => (!f.undo || f.fixed) && f.fixed !== "ignored");
  if (hand.length) throw no(`these files can only be committed by hand: ${hand.map((f) => f.path).join(", ")}`);
  for (const f of own) if (f.undo) {
    const inTop = /^diff --git a\/([^\n]*) b\/\1$/m.exec(f.undo.head)?.[1];
    // One that is followed is committed even if a rule ignores it, as git does.
    const ignored = inTop !== undefined && !!(await git(f.undo.top, ["check-ignore", "--", inTop], { ok: [1] })).trim();
    if (ignored) left.push(f.path);
    else tops.set(f.undo.top, [...(tops.get(f.undo.top) ?? []), f]);
  }
  if (!tops.size) throw no("git ignores everything it changed: there is nothing to commit");
  const groups: Array<{ top: string; branch: string; files: TouchedFile[] }> = [], later: string[] = [];
  for (const [top, files] of tops) {
    const branch = await ready(top);
    const over: string[] = [];
    await withIndex(top, await baseOf(top, branch, to(branch)), async (env) => { for (const f of files) {
      await git(top, ["-c", "core.quotePath=false", "apply", "-R", "--check", "--whitespace=nowarn", "-"], { input: patchOf([f]) }).catch(() => later.push(f.path));
      // Over what is committed, not over what is on disk: what the person has uncommitted is not in it.
      await git(top, ["-c", "core.quotePath=false", "apply", "--cached", "--check", "--whitespace=nowarn", "-"], { env, input: patchOf([f]) }).catch(() => over.push(f.path));
    } });
    if (over.length) throw no(`it was made over changes that are not committed yet: ${over.join(", ")}`);
    groups.push({ top, branch, files });
  }
  return { groups, left, later };
}

const KIND: Record<string, [string, string]> = { test: ["test", "Tests"], code: ["feat", "Code"], repair: ["fix", "Fix"], drift: ["fix", "Contracts"], fidelity: ["docs", "FlowBrain fidelity"] };
/** A message to start from, in the form the project's commits have. The person changes it. */
async function messageFor(e: HistoryEntry, top: string): Promise<string> {
  const last = (await git(top, ["log", "-20", "--format=%s"]).catch(() => "")).split("\n").filter(Boolean), typed = last.filter((s) => /^[a-z]+(\([^)]*\))?!?: /.test(s)).length * 2 > last.length;
  const [short, long] = KIND[e.type] ?? ["docs", "FlowBrain specifications"], rules = e.rules ?? [];
  const what = rules.length ? `${[...new Set(rules.map((r) => r.feature.replace(/^feat-/, "")))].join(", ")} (${rules.length <= 3 ? rules.map((r) => r.rule).join(", ") : `${rules.length} rules`})` : (e.asked ?? []).length === 1 ? e.asked![0]!.name : e.label;
  return `${typed ? short : long}: ${what}`.replace(/\s+/g, " ").slice(0, 100);
}

async function messageForAll(es: HistoryEntry[], top: string): Promise<string> {
  const one = await messageFor(es[0]!, top);
  if (es.length === 1) return one;
  const types = new Set(es.map((e) => e.type)), rules = es.flatMap((e) => e.rules ?? []), n = new Set(rules.map((r) => `${r.brain}|${r.feature}|${r.rule}`)).size, features = new Set(rules.map((r) => r.feature)).size;
  const start = types.size === 1 ? one.slice(0, one.indexOf(": ")) : /^[a-z]+: /.test(one) ? "chore" : "FlowBrain";
  return `${start}: ${n ? `${n} ${n === 1 ? "rule" : "rules"} in ${features} ${features === 1 ? "feature" : "features"}` : `${es.length} requests`}`;
}

/** The history of a project. `folder`: its `.flowbrain`. Without a home to write in, `null`. */
export function createHistory(folder: string, env: NodeJS.ProcessEnv = process.env): History | null {
  const home = configHome({ HOME: homedir(), ...env });
  if (!home) return null;
  const project = resolve(folder, "..");
  const base = join(home, "flowbrain", "history", `${basename(project).replace(/[^\w.-]/g, "_")}-${createHash("sha256").update(toPosix(project)).digest("hex").slice(0, 10)}`);
  const index = join(base, "index.jsonl");
  const traces = new Map<string, { files: TouchedFile[]; commits: NewCommit[]; compared: boolean }>();
  let queue: Promise<unknown> = Promise.resolve();

  const summary = (e: HistoryEntry): HistorySummary => ({
    id: e.id, type: e.type, label: e.label, brains: e.brains, created: e.created, status: e.status,
    ...(e.run ? { run: e.run } : {}), ...(e.repo ? { repo: e.repo } : {}), ...(e.batch ? { batch: e.batch } : {}), ...(e.finished ? { finished: e.finished } : {}),
    ...(e.outcomes ? { resolved: e.outcomes.filter((x) => x.resolved).length, total: e.outcomes.length } : {}),
    asked: (e.asked ?? []).map((x) => x.name), files: e.touched.map((f) => ({ path: f.path, own: f.own })), commits: e.commits.length, ...(e.review ? { review: e.review.state } : {}), ...(e.review?.commits ? { committed: true as const } : {}),
  });
  const write = async (e: HistoryEntry) => {
    await mkdir(base, { recursive: true, mode: 0o700 });
    await writeAtomic(join(base, `${e.id}.json`), JSON.stringify(e));
    await appendFile(index, `${JSON.stringify(summary(e))}\n`, { mode: 0o600 });
  };
  const read = async (id: string): Promise<HistoryEntry | null> => {
    if (!/^[0-9a-f]{12}$/.test(id)) return null;
    const text = await readFile(join(base, `${id}.json`), "utf8").catch(() => null);
    return text === null ? null : JSON.parse(text) as HistoryEntry;
  };
  /** Never makes the request fail: a full disk loses the history, not the work. */
  const save = (t: Job) => {
    const { changes: _, ...rest } = structuredClone(t), x = traces.get(t.id);
    const e: HistoryEntry = { ...rest, changes: [], touched: x?.files ?? [], commits: x?.commits ?? [], compared: x?.compared ?? false };
    const clean = (s: string | undefined) => (s === undefined ? undefined : maskSecrets(s));
    e.request = maskSecrets(e.request); e.steps = e.steps.map(maskSecrets);
    if (e.result !== undefined) e.result = clean(e.result)!;
    if (e.error !== undefined) e.error = clean(e.error)!;
    if (t.finished) traces.delete(t.id);
    // Drafts are reviewed one by one in their screen.
    if (t.finished && e.touched.some((f) => f.own && !f.path.split("/").includes("_drafts"))) e.review = { state: "pending" };
    const done = queue.then(() => write(e)).catch(() => {});
    queue = done;
    return done;
  };
  /**
   * The branch each clone commits in: the one the person says; otherwise the one they said last time in this project, or
   * FlowBrain's. What they asked to change in their own code stays in the branch they are working on, unless it is a shared one.
   */
  const toBranch = async (es: HistoryEntry[], said?: string): Promise<(branch: string) => string> => {
    const kept = said?.trim() || (await readFile(join(base, "branch"), "utf8").catch(() => "")).trim() || APART, code = !said?.trim() && es.every((e) => e.type === "code" || e.type === "repair");
    return (branch) => (code && !SHARED.test(branch) ? branch : kept);
  };
  /** Committing once in the branch one is on is not a new place for everything. */
  const keepBranch = async (said: string | undefined, groups: Array<{ branch: string }>) => {
    if (said?.trim() && groups.every((g) => g.branch !== said.trim())) await writeFile(join(base, "branch"), said.trim(), { mode: 0o600 }).catch(() => undefined);
  };
  /** The last line of each request. */
  const lines = async (): Promise<HistorySummary[]> => {
    const last = new Map<string, HistorySummary>();
    for (const l of (await readFile(index, "utf8").catch(() => "")).split("\n")) {
      try {
        if (l) { const x = JSON.parse(l) as HistorySummary; last.set(x.id, x); }
      } catch { /* a line cut by a shutdown */ }
    }
    return [...last.values()];
  };
  /** Those accepted and not committed from here, and those that wait for a person. */
  const decided = async (live: ReadonlySet<string>) => {
    const all = (await Promise.all((await lines()).filter((x) => x.review && !live.has(x.id)).map((x) => read(x.id)))).filter((e): e is HistoryEntry => !!e);
    return { accepted: all.filter((e) => e.review?.state === "accepted" && !e.review.commits), waiting: all.filter((e) => e.review?.state === "pending") };
  };
  const seen = <T extends { id: string; status: HistorySummary["status"] }>(x: T, live: ReadonlySet<string>): T => (x.status === "running" && !live.has(x.id) ? { ...x, status: "interrupted" } : x);

  return {
    async begin(t, cwd, folders) {
      await save(t);
      const temp = await mkdtemp(join(tmpdir(), "flowbrain-history-"));
      const tops = [...new Set((await Promise.all([...new Set(folders)].map((f) => git(f, ["rev-parse", "--show-toplevel"]).then((x) => real(x.trim()), () => "")))).filter(Boolean))];
      const before = await Promise.all(tops.map((top, i) => picture(top, join(temp, String(i)))));
      return {
        async end(edited, others = []) {
          const root = real(cwd), own = new Map([...edited].map((p) => real(p)).map((p) => [toPosix(p), p])), foreign = new Set([...others].map((p) => toPosix(real(p))));
          const files: TouchedFile[] = [], commits: NewCommit[] = [];
          let compared = before.length > 0;
          try {
            for (const b of before) {
              if (!b) { compared = false; continue; }
              try {
                const after = await now(b.top, b.env);
                for (const d of await difference(b, after)) {
                  const at = toPosix(join(b.top, d.path)), mine = own.delete(at);
                  if (mine || !foreign.has(at)) files.push(touched(root, b.top, d, mine, foreign.has(at)));
                }
                if (after.head && after.head !== b.head) {
                  const log = await git(b.top, ["log", "--format=%H%x00%an%x00%s", `--since=@${Math.floor((t.started ?? t.created) / 1000)}`, b.head ? `${b.head}..${after.head}` : after.head]);
                  for (const l of log.split("\n").filter(Boolean)) { const [hash = "", author = "", subject = ""] = l.split("\0"); commits.push({ hash, author, subject: maskSecrets(subject), repo: basename(b.top) }); }
                }
              } catch {
                compared = false;
              }
            }
            // It said it edits it and git does not see a change: it is ignored, or it was left as it was.
            for (const p of own.values()) {
              const top = tops.find((x) => isInside(p, x));
              const ignored = !top || !!(await git(top, ["check-ignore", "--", p], { ok: [1] }).catch(() => "")).trim();
              if (ignored) files.push({ path: relativePosix(root, p), state: "edited", own: true, without: "ignored", fixed: "ignored" });
            }
          } finally {
            await rm(temp, { recursive: true, force: true }).catch(() => {});
          }
          files.sort((a, b) => Number(b.own) - Number(a.own) || (a.path < b.path ? -1 : 1));
          traces.set(t.id, { files, commits, compared });
          return compared ? files : null;
        },
      };
    },
    save,
    async wrote(id, cwd, path, before, after) {
      const x = traces.get(id);
      if (!x || before === after) return;
      const temp = await mkdtemp(join(tmpdir(), "flowbrain-history-"));
      try {
        const full = real(path), top = await git(dirname(full), ["rev-parse", "--show-toplevel"]).then((y) => real(y.trim()), () => real(cwd)), rel = relativePosix(top, full);
        await writeFile(join(temp, "a"), before);
        await writeFile(join(temp, "b"), after);
        const { patch } = parted(await git(temp, [...QUIET, "-c", "core.autocrlf=false", "diff", "--no-index", "--no-ext-diff", "--no-color", "a", "b"], { ok: [1] }));
        const named = patch.replace(/^--- [^\n]*\n\+\+\+ [^\n]*\n/, () => `--- a/${rel}\n+++ b/${rel}\n`);
        x.files = [...x.files.filter((f) => f.path !== relativePosix(real(cwd), full)), touched(real(cwd), top, { path: rel, state: "edited", patch: named, head: `diff --git a/${rel} b/${rel}\n` }, true)];
      } catch { /* the history loses that page, not the work */ } finally {
        await rm(temp, { recursive: true, force: true }).catch(() => {});
      }
    },
    decide(id, state, live) {
      const done = queue.then(async () => {
        const e = await read(id);
        if (!e) throw new QueryError("invalid_parameter", "that request is not in the history");
        if (live.has(id) || !e.review) throw new QueryError("invalid_parameter", "there is nothing to decide about that request");
        if (e.review.state === "discarded") throw new QueryError("invalid_parameter", "it was already discarded");
        if (e.review.commits) throw no("it is already committed: revert it with git");
        if (state === "discarded") await takeBack(e);
        e.review = { state, at: Date.now() };
        await write(e);
        return e;
      });
      queue = done.catch(() => {});
      return done;
    },
    async plan(id) {
      const e = await read(id);
      if (!e) throw no("that request is not in the history");
      const aim = await toBranch([e]), { groups, left, later } = await committable(e, aim);
      return { to: aim(groups[0]!.branch), repos: groups.map((g) => ({ repo: basename(g.top), branch: g.branch, files: g.files.map((f) => f.path) })), left, later, message: await messageFor(e, groups[0]!.top) };
    },
    commit(id, message, to) {
      const done = queue.then(async () => {
        const e = await read(id);
        if (!e) throw no("that request is not in the history");
        if (!message.trim()) throw no("write the message of the commit");
        const aim = await toBranch([e], to), { groups } = await committable(e, aim), commits: NonNullable<Review["commits"]> = [];
        for (const g of groups) {
          try {
            commits.push(await commitIn(g.top, aim(g.branch), message, () => git(g.top, ["-c", "core.quotePath=false", "apply", "--cached", "--whitespace=nowarn", "-"], { input: patchOf(g.files) }).then(() => undefined)));
          } catch (x) {
            if (x instanceof QueryError) throw x;
            if (commits.length) { e.review = { ...e.review!, commits }; await write(e); }
            throw no(`${basename(g.top)} did not accept the commit${commits.length ? ` (${commits.map((c) => c.repo).join(", ")} did)` : ""}: ${(x as Error).message}`);
          }
        }
        e.review = { ...e.review!, commits };
        await write(e);
        await keepBranch(to, groups);
        return e;
      });
      queue = done.catch(() => {});
      return done;
    },
    acceptAll(ids, live) {
      const done = queue.then(async () => {
        const out: HistoryEntry[] = [];
        for (const id of ids) {
          const e = live.has(id) ? null : await read(id);
          if (e?.review?.state !== "pending") continue;
          e.review = { state: "accepted", at: Date.now() };
          await write(e);
          out.push(e);
        }
        return out;
      });
      queue = done.catch(() => {});
      return done;
    },
    async planAll(live) {
      const { accepted, waiting } = await decided(live), aim = await toBranch(accepted), { groups, left, hand, whole, rest } = await allCommittable(accepted, waiting, project, aim);
      return { to: aim(groups[0]!.branch), requests: accepted.map((e) => e.id), repos: groups.map((g) => ({ repo: basename(g.top), branch: g.branch, files: [...g.files].sort() })), left, hand, whole, rest, message: await messageForAll(accepted, groups[0]!.top) };
    },
    commitAll(ids, message, live, to) {
      const done = queue.then(async () => {
        if (!message.trim()) throw no("write the message of the commit");
        const { accepted, waiting } = await decided(live);
        if (accepted.length !== ids.length || accepted.some((e) => !ids.includes(e.id))) throw no("what is accepted changed since you looked: look at it again");
        const aim = await toBranch(accepted, to), { groups } = await allCommittable(accepted, waiting, project, aim), commits: Array<NonNullable<Review["commits"]>[number] & { top: string }> = [];
        const note = async () => {
          for (const e of accepted) {
            const its = commits.filter((c) => e.touched.some((f) => f.undo?.top === c.top));
            if (its.length) { e.review = { ...e.review!, commits: its.map(({ top: _, ...c }) => c) }; await write(e); }
          }
        };
        for (const g of groups) {
          try {
            commits.push({ top: g.top, ...(await commitIn(g.top, aim(g.branch), message, async () => {
            for (const f of g.lines) await git(g.top, ["-c", "core.quotePath=false", "apply", "--cached", "--whitespace=nowarn", "-"], { input: patchOf([f]) });
            if (g.whole.length) await git(g.top, ["add", "-A", "--pathspec-from-file=-", "--pathspec-file-nul"], { input: g.whole.map((p) => `:(top,literal)${p}`).join("\0") });
            })) });
          } catch (x) {
            await note();
            if (x instanceof QueryError) throw x;
            throw no(`${basename(g.top)} did not accept the commit${commits.length ? ` (${commits.map((c) => c.repo).join(", ")} did)` : ""}: ${(x as Error).message}`);
          }
        }
        await note();
        await keepBranch(to, groups);
        return accepted;
      });
      queue = done.catch(() => {});
      return done;
    },
    async list(live) {
      return (await lines()).map((x) => seen(x, live)).sort((a, b) => b.created - a.created || (b.batch?.n ?? 0) - (a.batch?.n ?? 0));
    },
    async entry(id, live) {
      const e = await read(id);
      return e && seen(e, live);
    },
  };
}
