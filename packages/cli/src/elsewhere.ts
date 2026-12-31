import { readFile, readdir, realpath, stat } from "node:fs/promises";
import { basename, extname, join, normalize, resolve } from "node:path";
import { BASE_REFS, codeIn, followed, newerCode, QueryError, type Registry } from "@flowbrain/core";
import { git, mapLimit } from "./changes/git.js";

/**
 * The code of the project that is not in the folder FlowBrain reads (dec. 435): what the main branch has and the active one
 * does not, and what is being written in another folder of the same repo (a worktree). The first can be brought from here:
 * a merge into the active branch, only when it is known that it has no conflicts and that nothing uncommitted is in its way.
 */

/** Why it cannot be brought from here. `files`: the ones in the way. */
export interface Blocked { why: "conflicts" | "uncommitted" | "staged" | "halfway" | "no_branch"; files: string[] }

export interface Newer {
  name: string;
  at: string;
  commits: number;
  /** Code files that are different there, from the root of the clone. */
  files: string[];
  /** The installed packages may no longer be the ones it asks for. */
  packages: boolean;
  blocked?: Blocked;
}

export interface OtherFolder {
  name: string;
  path: string;
  branch: string | null;
  head: string;
  /** Code files that only that folder has as they are there. */
  files: string[];
  uncommitted: number;
}

export interface Elsewhere { clone: string; top: string; branch: string | null; newer: Newer[]; folders: OtherFolder[]; /** The remote could not be asked: what is said is from the last time it was. */ offline?: string }

const no = (m: string) => new QueryError("invalid_parameter", m);
const LOCKS = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|composer\.lock|poetry\.lock|uv\.lock|Pipfile\.lock|requirements[^/]*\.txt|go\.sum|Gemfile\.lock|Cargo\.lock|packages\.lock\.json|gradle\.lockfile)$/;
const lines = (out: string) => out.split("\0").filter(Boolean);

/** The clones of the project, with the folders the brains read in each one and the kinds of file they read. */
async function clones(registry: Registry): Promise<Map<string, Array<{ prefix: string; kinds: Set<string> }>>> {
  const out = new Map<string, Array<{ prefix: string; kinds: Set<string> }>>();
  for (const b of registry.brains) {
    const dir = join(b.root, "_build", "files");
    for (const f of (await readdir(dir).catch(() => [] as string[])).filter((x) => x.endsWith(".json"))) {
      try {
        const j = JSON.parse(await readFile(join(dir, f), "utf8")) as { root?: string; files?: Array<{ path: string }> };
        if (!j.root) continue;
        const [top = "", prefix = ""] = (await git(resolve(b.root, j.root), ["rev-parse", "--show-toplevel", "--show-prefix"])).split("\n");
        if (!top) continue;
        const at = normalize(top);
        out.set(at, [...(out.get(at) ?? []), { prefix: prefix.replace(/\/$/, ""), kinds: new Set((j.files ?? []).map((x) => extname(x.path))) }]);
      } catch { /* not a clone, or an index being written right now */ }
    }
  }
  return out;
}

const uncommitted = async (top: string): Promise<string[]> => {
  const parts = (await git(top, ["status", "--porcelain", "-z", "--untracked-files=all", "--no-renames"])).split("\0");
  return parts.filter((x) => x.length > 3).map((x) => x.slice(3));
};

/** What merging `sha` would leave: its tree, or the files with conflicts. `null`: this git cannot tell without doing it. */
async function merged(top: string, onto: string, sha: string): Promise<{ tree: string } | { conflicts: string[] } | null> {
  try {
    const out = await git(top, ["merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", onto, sha], { ok: [1] });
    const [tree = "", ...files] = lines(out);
    if (!/^[0-9a-f]{40,64}$/.test(tree)) return null;
    return files.length ? { conflicts: [...new Set(files)] } : { tree };
  } catch {
    return null;
  }
}

async function blocked(top: string, sha: string): Promise<Blocked | undefined> {
  if (!(await git(top, ["symbolic-ref", "-q", "HEAD"], { ok: [1] })).trim()) return { why: "no_branch", files: [] };
  for (const m of ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply"]) if (await stat(resolve(top, (await git(top, ["rev-parse", "--git-path", m])).trim())).catch(() => null)) return { why: "halfway", files: [] };
  const staged = lines(await git(top, ["diff", "--cached", "--name-only", "-z"]));
  if (staged.length) return { why: "staged", files: staged };
  const m = await merged(top, "HEAD", sha);
  if (m && "conflicts" in m) return { why: "conflicts", files: m.conflicts };
  const touched = new Set(lines(await git(top, ["diff", "--name-only", "-z", "--no-renames", ...(m ? ["HEAD", m.tree] : [`HEAD...${sha}`])])));
  const inTheWay = (await uncommitted(top)).filter((p) => touched.has(p));
  return inTheWay.length ? { why: "uncommitted", files: inTheWay } : undefined;
}

/** The other folders of the clone with code that is neither here nor in the main branch. */
async function otherFolders(top: string, main: string | null, isCode: (p: string) => boolean): Promise<OtherFolder[]> {
  const found: Array<{ path: string; head: string; branch: string | null }> = [];
  for (const block of (await git(top, ["worktree", "list", "--porcelain"]).catch(() => "")).split(/\n\n+/)) {
    const at = (k: string) => block.split("\n").find((l) => l.startsWith(`${k} `))?.slice(k.length + 1) ?? null, path = at("worktree"), head = at("HEAD");
    if (path && head && !/^(bare|prunable)/m.test(block)) found.push({ path: normalize(path), head, branch: at("branch")?.replace(/^refs\/heads\//, "") ?? null });
  }
  const here = await realpath(top), out: OtherFolder[] = [];
  await mapLimit(found, 6, async (w) => {
    try {
      if ((await realpath(w.path)) === here) return;
      const dirty = (await uncommitted(w.path)).filter(isCode);
      // What joining it would change in this branch and also in the main one: what went in as a single commit changes nothing.
      const brings = async (into: string) => {
        const m = await merged(top, into, w.head);
        return new Set(lines(await git(top, ["diff", "--name-only", "-z", "--no-renames", ...(m && "tree" in m ? [into, m.tree] : [`${into}...${w.head}`])])).filter(isCode));
      };
      const mine = await brings("HEAD"), there = main && mine.size ? await brings(main) : mine, files = [...mine].filter((p) => there.has(p));
      const all = [...new Set([...files, ...dirty])].sort();
      if (all.length) out.push({ name: basename(w.path), ...w, files: all, uncommitted: dirty.length });
    } catch { /* a folder that is gone, or without a commit in common */ }
  });
  return out.sort((a, b) => (a.path < b.path ? -1 : 1));
}

const EACH_MS = 10 * 60_000;
const ASKED = new Map<string, { at: number; error?: string }>();
/** Asks the remote for its main branch, at most every ten minutes. It moves no branch nor reference of the person. */
async function ask(top: string, force: boolean): Promise<string | undefined> {
  const last = ASKED.get(top);
  if (last && !force && Date.now() - last.at < EACH_MS) return last.error;
  const entry: { at: number; error?: string } = { at: Date.now() };
  ASKED.set(top, entry);
  const { remote, branches } = await followed(top);
  if (!remote) return undefined;
  for (const b of branches) await git(top, ["fetch", "--refmap=", "--no-tags", "--no-write-fetch-head", "--quiet", "--", remote, `+refs/heads/${b}:${BASE_REFS}${b}`], { timeoutMs: 60_000 }).catch((e: Error) => {
    // A branch deleted there after its merge is not a remote that does not answer.
    if (!/couldn't find remote ref/i.test(e.message)) entry.error = e.message;
  });
  return entry.error;
}

/** `remote`: `ask` it if it is time, `now`, or `never`. */
export async function readElsewhere(registry: Registry, remote: "ask" | "now" | "never" = "ask"): Promise<Elsewhere[]> {
  const out = await Promise.all([...(await clones(registry))].map(async ([top, parts]): Promise<Elsewhere | null> => {
    const offline = remote === "never" ? undefined : await ask(top, remote === "now");
    const isCode = codeIn(parts), all = await newerCode(top), newer: Newer[] = [];
    for (const n of all) {
      const files = n.files.filter(isCode);
      if (!files.length) continue;
      const b = await blocked(top, n.at);
      newer.push({ name: n.name, at: n.at, commits: n.commits, files, packages: n.files.some((f) => LOCKS.test(f)), ...(b ? { blocked: b } : {}) });
    }
    const branch = (await git(top, ["symbolic-ref", "--short", "-q", "HEAD"], { ok: [1] })).trim() || null;
    const main = (await followed(top)).branches[0], at = main ? (all.find((n) => n.name === main)?.at ?? null) : null;
    const folders = await otherFolders(top, at, isCode);
    return newer.length || folders.length ? { clone: basename(top), top, branch, newer, folders, ...(offline ? { offline } : {}) } : null;
  }));
  return out.filter((x): x is Elsewhere => x !== null).sort((a, b) => (a.top < b.top ? -1 : 1));
}

const SAYS: Record<Blocked["why"], string> = { conflicts: "it has conflicts with the active branch", uncommitted: "there are uncommitted changes in files it brings", staged: "there are changes already staged", halfway: "there is a merge or a rebase halfway", no_branch: "no branch is active" };

/** Merges that commit into the active branch. If it does not go through, the folder is left as it was. Nothing is pushed. */
export async function bring(registry: Registry, top: unknown, at: unknown): Promise<{ branch: string; commits: number }> {
  const e = (await readElsewhere(registry, "never")).find((x) => x.top === top), n = e?.newer.find((x) => x.at === at);
  if (!e || !n) throw no("that is not ahead of the folder any more: look again");
  if (n.blocked) throw no(`${n.name} cannot be brought: ${SAYS[n.blocked.why]}${n.blocked.files.length ? ` (${n.blocked.files.join(", ")})` : ""}`);
  const ahead = (await git(e.top, ["rev-list", "--count", `${n.at}..HEAD`])).trim() !== "0";
  try {
    // With the project's hooks, as any merge.
    await git(e.top, ["merge", "--quiet", ...(ahead ? ["--no-ff", "--no-edit", "-m", n.name === e.branch ? `Merge remote changes of '${n.name}'` : `Merge branch '${n.name}' into ${e.branch}`] : ["--ff-only"]), n.at], { timeoutMs: 10 * 60_000 });
  } catch (x) {
    await git(e.top, ["merge", "--abort"]).catch(() => undefined);
    throw no(`${n.name} could not be brought, and the folder is as it was: ${(x as Error).message}`);
  }
  return { branch: e.branch!, commits: n.commits };
}
