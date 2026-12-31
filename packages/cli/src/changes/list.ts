import { lstat, realpath, stat } from "node:fs/promises";
import { basename, normalize, relative } from "node:path";
import { toPosix, type ChangeCheck, type ChangeCi, type ChangedKind, type ChangeKind, type ChangeRepo, type ChangeSummary, type ChangeWorktree, type Registry } from "@flowbrain/core";
import { IS_CODE, isTestFile } from "@flowbrain/parsers";
import { indexedRepos } from "../state.js";
import { git, hideCredentials, mapLimit } from "./git.js";
import { createPrReader, parseRemote, PrError, type ClosedPr, type PrHead, type PrReader, type RemotePr, type RemoteRepo } from "./providers.js";
import type { ChangePart, ChangesReading, ChangeTarget } from "./target.js";

/**
 * The list of the Changes screen: every pull request, branch and worktree of the repos of the registry, read from git and
 * from the hosts. It only reads: the commits of a pull request that the clone does not have are fetched into
 * `refs/flowbrain/…`, a namespace nobody else uses, and never into the user's branches, remotes, index or files.
 */

const NO_CI: ChangeCi = { state: "none", passed: 0, total: 0, pending: [] };
const REFS = "refs/flowbrain";

interface Checkout {
  path: string;
  /** Last segment of its folder, made unique inside the repo (`-2`, `-3`…). */
  slug: string;
  head: string;
  branch: string | null;
  main: boolean;
  /** `null`: its folder could not be read. */
  dirty: number | null;
  files: Partial<Record<ChangedKind, number>>;
  /** Latest modification of its uncommitted files, in ms. */
  mtime: number | null;
  error?: string;
}

interface CloneEntry {
  /** Real root of the clone, or the folder as written when it is not a git repo. */
  key: string;
  top: string | null;
  brains: string[];
  id: string;
  repoId: string | null;
  /** The folders of the clone the brains index: one per folder (the first brain, if several index the same). */
  parts: ChangePart[];
  error?: string;
}

interface BranchInfo {
  name: string;
  local: { sha: string; date: number; author: string } | null;
  remote: { sha: string; date: number; author: string } | null;
}

const toIso = (sec: number) => new Date(sec * 1000).toISOString();
const real = (p: string) => realpath(p).catch(() => p);
const sha1 = (out: string) => out.trim() || null;

/** `null` when the ref does not exist. */
async function resolve(cwd: string, ref: string): Promise<string | null> {
  return sha1(await git(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { ok: [1] }).catch(() => ""));
}

async function validBranch(cwd: string, name: string): Promise<boolean> {
  if (!name || name.startsWith("-")) return false;
  return git(cwd, ["check-ref-format", `refs/heads/${name}`]).then(() => true, () => false);
}

/** Commits `tip` has that `base` does not. */
async function countAhead(cwd: string, base: string, tip: string): Promise<number | null> {
  const out = await git(cwd, ["rev-list", "--count", `${base}..${tip}`]).catch(() => null);
  return out === null ? null : Number(out.trim());
}

async function mergeBase(cwd: string, a: string, b: string): Promise<string | null> {
  return sha1(await git(cwd, ["merge-base", a, b], { ok: [1] }).catch(() => ""));
}

/** Entries of `git status --porcelain -z`: the paths as they are now (a rename lists the old one right after). */
function statusPaths(out: string): string[] {
  const tokens = out.split("\0");
  const paths: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.length < 4) continue;
    paths.push(t.slice(3));
    if (/[RC]/.test(t.slice(0, 2))) i++;
  }
  return paths;
}

/** What a file is, by its path: enough to say in Home whether what is uncommitted is code or FlowBrain's own pages. */
export function kindOfFile(path: string): ChangedKind {
  const own = /(?:^|\/)\.flowbrain\/(.*)$/.exec(path)?.[1];
  if (own !== undefined) return /(?:^|\/)_drafts\//.test(own) ? "draft" : /(?:^|\/)product\//.test(own) ? "product" : /(?:^|\/)technology\//.test(own) ? "technology" : "flowbrain";
  return isTestFile(path) ? "test" : IS_CODE.test(path) ? "code" : "other";
}

async function readCheckout(c: Checkout): Promise<void> {
  const exists = await stat(c.path).then((s) => s.isDirectory(), () => false);
  if (!exists) {
    c.dirty = null;
    c.error ??= "The folder does not exist (the worktree can be pruned).";
    return;
  }
  try {
    const paths = statusPaths(await git(c.path, ["status", "--porcelain", "-z", "--untracked-files=all"]));
    c.dirty = paths.length;
    for (const p of paths) { const k = kindOfFile(p); c.files[k] = (c.files[k] ?? 0) + 1; }
    if (paths.length > 0) {
      const times = await mapLimit(paths, 32, (p) => lstat(`${c.path}/${p}`).then((s) => s.mtimeMs, () => null));
      const known = times.filter((t): t is number => t !== null);
      c.mtime = known.length > 0 ? Math.max(...known) : null;
    }
  } catch (e) {
    c.dirty = null;
    c.error = (e as Error).message;
  }
}

async function readCheckouts(top: string, current: string | null, head: string | null): Promise<Checkout[]> {
  const out: Checkout[] = [];
  try {
    const blocks = (await git(top, ["worktree", "list", "--porcelain"])).split(/\n\n+/).filter((b) => b.trim());
    for (const block of blocks) {
      let path = "", sha = "", branch: string | null = null, bare = false, prunable: string | null = null;
      for (const line of block.split("\n")) {
        if (line.startsWith("worktree ")) path = normalize(line.slice(9)); // git writes "/" on Windows too
        else if (line.startsWith("HEAD ")) sha = line.slice(5);
        else if (line.startsWith("branch ")) branch = line.slice(7).replace(/^refs\/heads\//, "");
        else if (line === "bare") bare = true;
        else if (line.startsWith("prunable")) prunable = line.slice(8).trim() || "prunable";
      }
      if (!path || bare) continue;
      out.push({ path, slug: "", head: sha, branch, main: out.length === 0, dirty: null, files: {}, mtime: null, ...(prunable !== null ? { error: `The folder is gone (${prunable}).` } : {}) });
    }
  } catch {
    // An old git without `worktree list`: the clone alone.
  }
  if (out.length === 0) out.push({ path: top, slug: "", head: head ?? "", branch: current, main: true, dirty: null, files: {}, mtime: null });
  const seen = new Map<string, number>();
  for (const c of out) {
    const base = basename(c.path) || "worktree";
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    c.slug = n === 1 ? base : `${base}-${n}`;
  }
  await mapLimit(out, 8, readCheckout);
  return out;
}

async function branchRefs(top: string, remote: string | null): Promise<Map<string, BranchInfo>> {
  const fmt = ["%(refname)", "%(objectname)", "%(committerdate:unix)", "%(authorname)", "%(symref)"].join("%09");
  const out = await git(top, ["for-each-ref", `--format=${fmt}`, "refs/heads", "refs/remotes"]);
  const map = new Map<string, BranchInfo>();
  for (const line of out.split("\n")) {
    if (!line) continue;
    const [ref = "", sha = "", date = "0", author = "", symref = ""] = line.split("\t");
    if (symref) continue;
    let name: string | null = null, side: "local" | "remote" = "local";
    if (ref.startsWith("refs/heads/")) name = ref.slice(11);
    else if (remote && ref.startsWith(`refs/remotes/${remote}/`)) {
      name = ref.slice(`refs/remotes/${remote}/`.length);
      side = "remote";
    }
    if (!name) continue;
    const info = map.get(name) ?? { name, local: null, remote: null };
    info[side] = { sha, date: Number(date), author };
    map.set(name, info);
  }
  return map;
}

async function defaultBranch(top: string, remote: string | null, current: string | null, names: Map<string, BranchInfo>): Promise<string | null> {
  if (remote) {
    const head = (await git(top, ["symbolic-ref", "--quiet", "--short", `refs/remotes/${remote}/HEAD`], { ok: [1] }).catch(() => "")).trim();
    if (head.startsWith(`${remote}/`)) return head.slice(remote.length + 1);
  }
  for (const n of ["main", "master"]) if (names.has(n)) return n;
  return current;
}

/** Shortest and safest way to show a branch of a known host on the web. */
function branchUrl(r: RemoteRepo | null, name: string): string | null {
  if (!r) return null;
  const path = name.split("/").map(encodeURIComponent).join("/");
  return r.provider === "github" ? `${r.url}/tree/${path}` : `${r.url}/branch/${path}`;
}

interface PrFetch {
  /** Why the commits of a pull request are not in the clone, by number. */
  why: Map<number, string>;
  /** Commit of each base branch to compare against. */
  bases: Map<string, string>;
}

/** Brings the commits of the open pull requests that the clone lacks, and their bases, into `refs/flowbrain/`. */
async function fetchPrs(top: string, remote: string | null, remoteRepo: RemoteRepo | null, prs: PrHead[], doFetch: boolean): Promise<PrFetch> {
  const why = new Map<number, string>();
  const bases = new Map<string, string>();
  const fetchRef = (spec: string) => git(top, ["fetch", "--no-tags", "--no-write-fetch-head", "--quiet", "--", remote!, spec], { timeoutMs: 90_000 });
  await mapLimit(prs, 3, async (pr) => {
    if (!/^[0-9a-f]{7,64}$/i.test(pr.headSha)) return void why.set(pr.number, "The host gave no head commit.");
    // Bitbucket shortens it to 12 characters: the clone has the whole one, which is what everything after this compares.
    const inClone = async () => {
      const sha = await resolve(top, pr.headSha);
      if (!sha?.toLowerCase().startsWith(pr.headSha.toLowerCase())) return false;
      pr.headSha = sha;
      return true;
    };
    if (await inClone()) return;
    if (!doFetch) return void why.set(pr.number, "The commits of this pull request are not in the clone (not fetched).");
    if (!remote) return void why.set(pr.number, "The clone has no remote to fetch from.");
    let spec: string;
    if (pr.headRepo !== null) {
      if (remoteRepo?.provider !== "github") return void why.set(pr.number, `The branch lives in another repository (${pr.headRepo}) that Bitbucket does not expose through this remote.`);
      spec = `+refs/pull/${pr.number}/head:${REFS}/pr-${pr.number}`;
    } else {
      if (!(await validBranch(top, pr.branch))) return void why.set(pr.number, "The branch name of this pull request is not a valid git ref: it was ignored.");
      spec = `+refs/heads/${pr.branch}:${REFS}/pr-${pr.number}`;
    }
    try {
      await fetchRef(spec);
    } catch (e) {
      return void why.set(pr.number, `Fetching its commits failed: ${hideCredentials((e as Error).message).slice(0, 300)}`);
    }
    if (!(await inClone())) why.set(pr.number, "The fetched branch does not reach the commit the host reports.");
  });
  const names = [...new Set(prs.map((p) => p.base).filter(Boolean))];
  await mapLimit(names, 3, async (b) => {
    if (doFetch && remote && (await validBranch(top, b))) await fetchRef(`+refs/heads/${b}:${REFS}/base/${b}`).catch(() => undefined);
    const sha = (await resolve(top, `${REFS}/base/${b}`)) ?? (remote ? await resolve(top, `refs/remotes/${remote}/${b}`) : null) ?? (await resolve(top, `refs/heads/${b}`));
    if (sha) bases.set(b, sha);
  });
  return { why, bases };
}

/** The remote of a clone and the host behind it. */
async function remoteOf(top: string): Promise<{ remote: string | null; url: string; parsed: RemoteRepo | null }> {
  const remotes = (await git(top, ["remote"]).catch(() => "")).split("\n").filter(Boolean);
  const remote = remotes.includes("origin") ? "origin" : (remotes[0] ?? null);
  // The URL as written, not `get-url`: that one applies `insteadOf` rewrites, and the host is what the user declared.
  const url = remote ? (await git(top, ["config", "--get", `remote.${remote}.url`], { ok: [1] }).catch(() => "")).trim() : "";
  return { remote, url, parsed: url ? parseRemote(url) : null };
}

/** An open pull request with its commits in the clone. `base`: the commit it left its branch from; `null`, with `why`, if it is not known. */
export interface OpenPr { pr: PrHead; base: string | null; why?: string }
export interface OpenPrs { host: RemoteRepo | null; prs: OpenPr[]; error: string | null }

/** The open pull requests of one clone, to compare them with each other: nothing about branches, worktrees, checks or reviews. */
export async function readOpenPrs(top: string, reader: PrReader = createPrReader(), doFetch = true): Promise<OpenPrs> {
  const { remote, url, parsed } = await remoteOf(top);
  if (!remote) return { host: null, prs: [], error: "The clone has no remote: its pull requests cannot be read." };
  if (!parsed) return { host: null, prs: [], error: `The remote ${hideCredentials(url)} is not GitHub or Bitbucket Cloud.` };
  let heads: PrHead[];
  try {
    heads = await (reader.heads ?? reader.open)(parsed);
  } catch (e) {
    return { host: parsed, prs: [], error: hideCredentials(String((e as Error)?.message ?? e)).slice(0, 500) };
  }
  const { why, bases } = await fetchPrs(top, remote, parsed, heads, doFetch);
  const prs = await mapLimit(heads, 6, async (pr): Promise<OpenPr> => {
    const failed = why.get(pr.number), into = bases.get(pr.base);
    if (failed) return { pr, base: null, why: failed };
    const base = into ? await mergeBase(top, into, pr.headSha) : null;
    return base ? { pr, base } : { pr, base, why: into ? `It shares no commit with ${pr.base} in this clone.` : `Its base branch, ${pr.base}, is not in the clone.` };
  });
  return { host: parsed, prs, error: null };
}

interface Draft {
  summary: ChangeSummary;
  target: ChangeTarget | null;
  /** The host's verdict on conflicts, if it gave one. */
  hostConflicts: boolean | null;
  why: string | null;
  baseSha: string | null;
}

const NOBODY = { GIT_AUTHOR_NAME: "x", GIT_AUTHOR_EMAIL: "x", GIT_AUTHOR_DATE: "2000-01-01T00:00:00Z", GIT_COMMITTER_NAME: "x", GIT_COMMITTER_EMAIL: "x", GIT_COMMITTER_DATE: "2000-01-01T00:00:00Z" };
const insideOf = new Map<string, Promise<boolean>>();
/**
 * Whether what a branch brings is already in the base although its commits are not: a squash or rebase merge writes others.
 * Git tells it without asking the host: merging it would change nothing, or the base has a commit with all its changes
 * together (the one a squash writes; its later edits do not matter). Writes loose objects only, always the same ones.
 */
export function isInside(top: string, base: string, tip: string): Promise<boolean> {
  const key = [top, base, tip].join("|"), known = insideOf.get(key);
  if (known) return known;
  const asked = (async () => {
    const tree = async (rev: string) => (await git(top, ["rev-parse", `${rev}^{tree}`])).trim();
    const merged = await git(top, ["merge-tree", "--write-tree", "--no-messages", base, tip]).then((s) => s.trim(), () => null);
    if (merged !== null && merged === (await tree(base))) return true;
    const from = await mergeBase(top, base, tip);
    if (!from) return false;
    const whole = (await git(top, ["commit-tree", await tree(tip), "-p", from, "-m", "x"], { env: NOBODY })).trim();
    return (await git(top, ["cherry", base, whole])).startsWith("-");
  })().catch(() => false);
  insideOf.set(key, asked);
  return asked;
}

async function readRepo(entry: CloneEntry, reader: PrReader, doFetch: boolean): Promise<{ repo: ChangeRepo; drafts: Draft[] }> {
  const top = entry.top!;
  const repoBase: Pick<ChangeRepo, "id" | "name" | "brains" | "path"> = { id: entry.id, name: basename(top), brains: entry.brains, path: top };
  const { remote, url, parsed } = await remoteOf(top);

  let prsError: ChangeRepo["prsError"] = null;
  let prs: RemotePr[] = [];
  const prsRead = (async () => {
    if (!remote) prsError = { code: "no_remote", message: "The clone has no remote: its pull requests cannot be read." };
    else if (!parsed) prsError = { code: "unknown_host", message: `The remote ${hideCredentials(url)} is not GitHub or Bitbucket Cloud.` };
    else {
      try {
        prs = await reader.open(parsed);
      } catch (e) {
        prsError = e instanceof PrError ? { code: e.code, message: e.message } : { code: "other", message: hideCredentials(String((e as Error)?.message ?? e)).slice(0, 500) };
      }
    }
  })();

  const current = sha1(await git(top, ["symbolic-ref", "--quiet", "--short", "HEAD"], { ok: [1] }).catch(() => ""));
  const headSha = await resolve(top, "HEAD");
  const [refs, checkouts] = await Promise.all([branchRefs(top, remote), readCheckouts(top, current, headSha)]);
  await prsRead;

  const def = await defaultBranch(top, remote, current, refs);
  const defInfo = def ? refs.get(def) : undefined;
  // Merged means reached by what the team already published: the remote branch if there is one, else the local one.
  const mergeSha = defInfo ? (defInfo.remote?.sha ?? defInfo.local?.sha ?? null) : null;

  const fetched = await fetchPrs(top, remote, parsed, prs, doFetch);

  // The pull requests that are over, by branch: the last one of each says how the branch ended. Without them git alone says it.
  const over = new Map<string, ClosedPr>();
  if (parsed && !prsError && reader.closed && [...refs.keys()].some((n) => n !== def)) {
    for (const p of await reader.closed(parsed).catch(() => [] as ClosedPr[])) {
      if (p.headRepo === null && (over.get(p.branch)?.number ?? 0) < p.number) over.set(p.branch, p);
    }
  }
  const done: NonNullable<ChangeRepo["done"]> = [];

  // The checkout of the clone itself, by real path.
  const topReal = await real(top);
  const own = (await Promise.all(checkouts.map(async (c) => ((await real(c.path)) === topReal ? c : null)))).find((c) => c) ?? null;

  // Upstream of the current branch.
  let sync: ChangeRepo["sync"] = null;
  if (current) {
    const up = (await git(top, ["for-each-ref", "--format=%(upstream)", `refs/heads/${current}`]).catch(() => "")).trim();
    if (up && (await resolve(top, up))) {
      const lr = (await git(top, ["rev-list", "--left-right", "--count", `refs/heads/${current}...${up}`]).catch(() => "")).trim().split(/\s+/);
      if (lr.length === 2) sync = { ahead: Number(lr[0]), behind: Number(lr[1]) };
    }
  }

  const worktrees: ChangeWorktree[] = checkouts.map((c) => ({ path: c.path, branch: c.branch, head: c.head, dirty: c.dirty, ...(c.dirty ? { files: c.files } : {}), main: c.main, ...(c.error ? { error: c.error } : {}) }));
  const wtOf = (c: Checkout) => worktrees[checkouts.indexOf(c)]!;
  const idOf = (kind: ChangeKind, key: string) => `${entry.id}~${kind}~${key}`;
  const baseCommon = { repo: entry.id, repoName: basename(top), provider: parsed?.provider ?? null };

  const infoOf = new Map<string, { date: number; author: string }>();
  const commitInfo = async (sha: string) => {
    if (!infoOf.has(sha)) {
      const [d = "0", a = ""] = (await git(top, ["log", "-1", "--format=%ct%x09%an", sha]).catch(() => "0\t")).trim().split("\t");
      infoOf.set(sha, { date: Number(d), author: a });
    }
    return infoOf.get(sha)!;
  };
  const updatedOf = (commitSec: number, c: Checkout | null) => new Date(Math.max(commitSec * 1000, c && c.dirty ? (c.mtime ?? 0) : 0)).toISOString();

  const drafts: Draft[] = [];
  const covered = new Set<Checkout>();
  const prBranches = new Set(prs.filter((p) => p.headRepo === null).map((p) => p.branch));
  const byBranch = (name: string) => checkouts.find((c) => c.branch === name) ?? null;
  const added = (c: Checkout | null) => (c && !c.main ? c : null);

  const mk = (init: Omit<Draft["summary"], "state" | "checks" | "analysis" | "ci" | "reviewers"> & Partial<Pick<ChangeSummary, "ci" | "reviewers">>, d: Omit<Draft, "summary">): Draft => ({ summary: { ci: NO_CI, reviewers: [], state: "none", checks: [], analysis: "none", ...init }, ...d });
  const targetOf = (id: string, head: string, base: string | null, checkout: Checkout | null, uncommitted: boolean): ChangeTarget => ({ id, brain: entry.brains[0]!, brains: entry.brains, repoId: entry.repoId, name: basename(top), clone: top, base, head, checkout: checkout?.path ?? null, uncommitted, parts: entry.parts });

  // (a) Open pull requests.
  for (const pr of prs) {
    const id = idOf("pr", String(pr.number));
    const why = fetched.why.get(pr.number) ?? null;
    const baseSha = fetched.bases.get(pr.base) ?? null;
    const ok = why === null;
    const base = ok && baseSha ? await mergeBase(top, baseSha, pr.headSha) : null;
    const byName = pr.headRepo === null ? byBranch(pr.branch) : null;
    const exact = checkouts.find((c) => c.head === pr.headSha) ?? null;
    const place = byName ?? exact;
    if (pr.headRepo === null && added(byName)) covered.add(byName!);
    if (exact) covered.add(exact);
    const ahead = ok && baseSha ? await countAhead(top, baseSha, pr.headSha) : null;
    drafts.push(
      mk(
        { ...baseCommon, id, kind: "pr", kinds: pr.headRepo === null && added(byName) ? ["pr", "worktree"] : ["pr"], number: pr.number, title: pr.title, description: pr.description, url: pr.url, draft: pr.draft, branch: pr.branch, base: pr.base, head: pr.headSha, author: pr.author, updated: pr.updated, commits: pr.commits ?? ahead, ci: pr.ci, reviewers: pr.reviewers, worktree: place ? wtOf(place) : null, ahead, unpublished: false },
        { target: ok ? targetOf(id, pr.headSha, base, exact, false) : null, hostConflicts: pr.conflicts, why: ok ? null : why, baseSha },
      ),
    );
  }

  // (b) Branches with no open pull request.
  const names = [...refs.keys()].filter((n) => n !== def).sort();
  let merged = 0;
  let unmerged = 0;
  await mapLimit(names, 8, async (name) => {
    const b = refs.get(name)!;
    let tip = (b.local ?? b.remote)!;
    if (b.local && b.remote && b.local.sha !== b.remote.sha) {
      const localExtra = await countAhead(top, b.remote.sha, b.local.sha);
      tip = localExtra === 0 ? b.remote : b.local;
    }
    const ahead = mergeSha ? await countAhead(top, mergeSha, tip.sha) : null;
    const isPr = prBranches.has(name);
    const last = isPr ? undefined : over.get(name);
    // Its pull request is over and nothing was added to the branch since.
    const ended = !!last && !!last.headSha && (tip.sha.startsWith(last.headSha) || (await isInside(top, last.headSha, tip.sha)));
    const inBase = !isPr && (ahead === 0 || (!!mergeSha && (await isInside(top, mergeSha, tip.sha))));
    if (inBase || ended) {
      const state = inBase ? "merged" : last!.state;
      done.push({ branch: name, state, number: last?.number ?? null, url: last?.url ?? null, title: last?.title ?? null, ...(last?.when ? { when: last.when } : {}) });
      if (state === "merged") merged++;
      return;
    }
    unmerged++;
    if (isPr) return;
    const place = byBranch(name);
    if (place) covered.add(place);
    const id = idOf("branch", name);
    const base = mergeSha ? await mergeBase(top, mergeSha, tip.sha) : null;
    const uncommitted = !!place && (place.dirty ?? 0) > 0;
    drafts.push(
      mk(
        { ...baseCommon, id, kind: "branch", kinds: added(place) ? ["branch", "worktree"] : ["branch"], number: null, title: name, description: null, url: b.remote ? branchUrl(parsed, name) : null, draft: false, branch: name, base: def, head: tip.sha, author: tip.author || null, updated: updatedOf(tip.date, uncommitted ? place : null), commits: ahead, worktree: place ? wtOf(place) : null, ahead, unpublished: !b.remote, ...(last ? { past: { number: last.number, state: last.state, url: last.url } } : {}) },
        { target: targetOf(id, tip.sha, base, place, uncommitted), hostConflicts: null, why: null, baseSha: mergeSha },
      ),
    );
  });

  // (c) Checkouts no change above explains: detached ones, and merged or default branches with work of their own.
  for (const c of checkouts) {
    if (covered.has(c) || c.error || c.dirty === null || !c.head) continue;
    const dirty = c.dirty > 0;
    let wanted = false;
    if (c.branch === null) wanted = !c.main || dirty;
    else if (c.branch === def) {
      const remoteTip = defInfo?.remote?.sha;
      const unpublished = remoteTip ? ((await countAhead(top, remoteTip, c.head)) ?? 0) > 0 : false;
      wanted = dirty || unpublished;
    } else wanted = dirty;
    if (!wanted) continue;
    const id = idOf("worktree", c.slug);
    const info = await commitInfo(c.head);
    // On a branch that was merged, the only thing left is what is uncommitted.
    const done = !!mergeSha && c.branch !== null && c.branch !== def && (await isInside(top, mergeSha, c.head));
    const base = done ? c.head : mergeSha ? await mergeBase(top, mergeSha, c.head) : null;
    const ahead = done ? 0 : mergeSha ? await countAhead(top, mergeSha, c.head) : null;
    drafts.push(
      mk(
        { ...baseCommon, id, kind: "worktree", kinds: ["worktree"], number: null, title: c.branch ?? c.slug, description: null, url: null, draft: false, branch: c.branch, base: def, head: c.head, author: info.author || null, updated: updatedOf(info.date, c), commits: ahead, worktree: wtOf(c), ahead, unpublished: c.branch !== null && !refs.get(c.branch)?.remote },
        { target: targetOf(id, c.head, base, c, dirty), hostConflicts: null, why: null, baseSha: mergeSha },
      ),
    );
  }

  for (const d of drafts) if (d.target) d.target.into = d.baseSha;

  const repo: ChangeRepo = {
    ...repoBase,
    provider: parsed?.provider ?? null,
    url: parsed?.url ?? null,
    branch: current,
    defaultBranch: def,
    dirty: own?.dirty ?? 0,
    sync,
    worktrees,
    counts: { prs: prs.length, branches: unmerged + (def && defInfo ? 1 : 0), worktrees: checkouts.length, merged },
    ...(done.length ? { done: done.sort((a, b) => (b.number ?? 0) - (a.number ?? 0) || a.branch.localeCompare(b.branch)) } : {}),
    prsError,
  };
  return { repo, drafts };
}

/** `git merge-tree` verdict between the base and the head: exit 1 is a conflict. Writes loose objects only. */
async function conflictsOf(clone: string, base: string, head: string): Promise<boolean | null> {
  try {
    await git(clone, ["merge-tree", "--write-tree", "--no-messages", base, head]);
    return false;
  } catch (e) {
    return (e as { exitCode?: number }).exitCode === 1 ? true : null;
  }
}

/** Files that conflict when merging the head into the base, or `null` if git cannot tell. Writes loose objects only. */
export async function conflictFiles(clone: string, base: string, head: string): Promise<string[] | null> {
  const out = await git(clone, ["merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", base, head], { ok: [1] }).catch(() => "");
  // The tree goes first, and then each file. With no tree there was no merge: it also exits with 1.
  const [tree = "", ...files] = out.split("\0");
  return /^[0-9a-f]{40,}$/.test(tree.trim()) ? [...new Set(files.filter(Boolean))].sort() : null;
}

async function finish(d: Draft): Promise<void> {
  const s = d.summary;
  let conflicts = d.hostConflicts;
  let why: string | undefined;
  if (conflicts === null) {
    if (!d.target) why = d.why ?? "Its commits are not in the clone.";
    else if (!d.baseSha) why = "There is no base branch in the clone to compare with.";
    else {
      conflicts = await conflictsOf(d.target.clone, d.baseSha, d.target.head);
      if (conflicts === null) why = "git could not simulate the merge.";
    }
  }
  const ci: ChangeCheck = { id: "ci", state: s.ci.state === "passed" ? "met" : s.ci.state === "failed" ? "unmet" : "unknown", data: { passed: s.ci.passed, total: s.ci.total, state: s.ci.state } };
  const cf: ChangeCheck = { id: "conflicts", state: conflicts === null ? "unknown" : conflicts ? "unmet" : "met", data: { base: s.base }, ...(why ? { why } : {}) };
  s.checks = [ci, cf];
  s.state = s.kind !== "pr" ? "none" : s.checks.some((c) => c.state === "unmet") ? "problems" : "review";
}

export async function readChanges(registry: Registry, options: { prs?: PrReader; fetch?: boolean } = {}): Promise<ChangesReading> {
  const reader = options.prs ?? createPrReader();
  const doFetch = options.fetch !== false;

  // Every brain's clones, once each: a clone several brains index appears under the first.
  const entries = new Map<string, CloneEntry>();
  const ordered: CloneEntry[] = [];
  for (const brain of registry.brains) {
    const indexed = await indexedRepos(brain.root).catch(() => []);
    const byClone = new Map<string, string>();
    for (const i of indexed) if (i.clone) byClone.set(await real(i.clone), i.repo);
    const tops = await mapLimit(brain.repos, 8, async (r) => {
      const top = (await git(r.path, ["rev-parse", "--show-toplevel"]).catch(() => null))?.trim() || null;
      return { r, top: top ? await real(top) : null, own: await real(r.path) };
    });
    for (const { r, top, own } of tops) {
      const key = top ?? own;
      const known = byClone.get(key) ?? byClone.get(own) ?? null;
      let e = entries.get(key);
      if (!e) {
        e = { key, top, brains: [], id: `${brain.name}/${known ?? r.id ?? `repo-${basename(key)}`}`, repoId: known, parts: [], ...(top ? {} : { error: `${r.path} is not a git repository (or the folder is missing).` }) };
        entries.set(key, e);
        ordered.push(e);
      }
      if (!e.brains.includes(brain.name)) e.brains.push(brain.name);
      if (e.repoId === null && known && e.brains[0] === brain.name) e.repoId = known;
      const prefix = top ? toPosix(relative(top, own)) : "";
      if (!e.parts.some((x) => x.prefix === prefix)) e.parts.push({ brain: brain.name, repoId: byClone.get(own) ?? null, prefix });
    }
  }

  const read = await mapLimit(ordered, 6, async (e) => {
    const name = basename(e.key);
    if (!e.top) {
      const repo: ChangeRepo = { id: e.id, name, brains: e.brains, path: e.key, provider: null, url: null, branch: null, defaultBranch: null, dirty: 0, sync: null, worktrees: [], counts: { prs: 0, branches: 0, worktrees: 0, merged: 0 }, prsError: null, error: e.error! };
      return { repo, drafts: [] as Draft[] };
    }
    try {
      return await readRepo(e, reader, doFetch);
    } catch (err) {
      const repo: ChangeRepo = { id: e.id, name, brains: e.brains, path: e.key, provider: null, url: null, branch: null, defaultBranch: null, dirty: 0, sync: null, worktrees: [], counts: { prs: 0, branches: 0, worktrees: 0, merged: 0 }, prsError: null, error: hideCredentials((err as Error).message).slice(0, 500) };
      return { repo, drafts: [] as Draft[] };
    }
  });

  const drafts = read.flatMap((r) => r.drafts);
  await mapLimit(drafts, 6, finish);
  drafts.sort((a, b) => (a.summary.updated < b.summary.updated ? 1 : a.summary.updated > b.summary.updated ? -1 : a.summary.id < b.summary.id ? -1 : 1));
  const targets = new Map<string, ChangeTarget>();
  for (const d of drafts) if (d.target) targets.set(d.summary.id, d.target);
  return { list: { read: new Date().toISOString(), repos: read.map((r) => r.repo), changes: drafts.map((d) => d.summary), analyzing: 0 }, targets };
}
