/**
 * What changed in a clone after it was indexed, committed or not (dec. 394): an answer names the files it cites that are
 * no longer the ones that were read, instead of leaving the agent to trust lines that moved.
 */
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { readdir, readFile, stat } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { cmp } from "./canonical.js";
import type { CodeIndex } from "./engine/code.js";
import { INDEX_VERSION, indexVersion } from "./externals.js";
import { toPosix } from "./paths.js";

export type FileChange = "edited" | "deleted" | "added";
/** Path (relative to the indexed folder) → what happened to it since the index. */
export type RepoChanges = Map<string, FileChange>;

/** In the manifest, a file with uncommitted changes that the index did not read (too large, a name that cannot be cited). */
const UNREAD = "-";
/** In the manifest, a file deleted without committing. */
const GONE = "";
/** Neither the brain's own files nor installed packages are the project's code. */
const NOT_CODE = /(^|\/)(\.flowbrain|node_modules)\//;

/** `GIT_OPTIONAL_LOCKS=0`: a query must never make the person's own git command fail because the index is locked. */
export const gitText = (cwd: string, args: string[]) =>
  new Promise<string | null>((ok) =>
    execFile("git", ["-c", "core.fsmonitor=false", ...args], { cwd, encoding: "utf8", maxBuffer: 1 << 30, windowsHide: true, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } }, (e, out) => ok(e ? null : out)),
  );

/** What differs between the working tree and a commit, new files included. `null` if git cannot say (no git, a commit that is gone). */
async function differences(root: string, commit: string): Promise<RepoChanges | null> {
  const [diff, others] = await Promise.all([
    gitText(root, ["diff", "--name-status", "-z", "--no-renames", "--relative", commit, "--", "."]),
    gitText(root, ["ls-files", "-z", "--others", "--exclude-standard"]),
  ]);
  if (diff === null || others === null) return null;
  const out: RepoChanges = new Map();
  const parts = diff.split("\0");
  for (let i = 0; i + 1 < parts.length; i += 2) out.set(parts[i + 1]!, parts[i] === "D" ? "deleted" : parts[i] === "A" ? "added" : "edited");
  // A file git stopped tracking and is still there shows up as deleted in one list and as new in the other.
  for (const p of others.split("\0")) if (p) out.set(p, out.has(p) ? "edited" : "added");
  for (const p of out.keys()) if (NOT_CODE.test(p)) out.delete(p);
  return out;
}

/** Only of files the index reads: the large ones are already out. */
async function contentOf(file: string): Promise<string> {
  try {
    return createHash("sha256").update(await readFile(file)).digest("hex");
  } catch {
    return GONE;
  }
}

/** At indexing time: the content of what was not committed, to tell it apart from what changes later. `read`: the files the index reads. */
export async function uncommittedContent(root: string, commit: string, read: ReadonlySet<string>): Promise<Record<string, string>> {
  const all = [...((await differences(root, commit)) ?? [])].sort(([a], [b]) => cmp(a, b));
  return Object.fromEntries(await Promise.all(all.map(async ([p, state]) => [p, state === "deleted" ? GONE : read.has(p) ? await contentOf(join(root, p)) : UNREAD] as const)));
}

/** What changed since the index: what differs from its commit, except what already differed in the same way when it was read. */
export async function changesSince(root: string, commit: string, uncommitted: Record<string, string> = {}): Promise<RepoChanges | null> {
  const out = await differences(root, commit);
  if (!out) return null;
  await Promise.all(
    Object.entries(uncommitted).map(async ([p, before]) => {
      if (before === UNREAD) return void out.delete(p);
      const now = await contentOf(join(root, p));
      if (now === before) out.delete(p);
      else out.set(p, now === GONE ? "deleted" : before === GONE ? "added" : "edited");
    }),
  );
  return out;
}

/** The indexed repos an answer can cite, each with what changed in it. */
export interface IndexedRepo {
  repo: string;
  changes: RepoChanges;
  /** The files the index read. */
  files: ReadonlySet<string>;
}

export interface ChangedSinceIndex {
  /** Files this answer cites that changed after they were read. */
  files?: Array<{ file: string; state: FileChange }>;
  /** Other code files that changed or are new: whatever they add is not in this answer. */
  elsewhere?: number;
  note: string;
}

/** The changed repos of a code index, by what `updateHeads` read. */
export function changedRepos(ix: Pick<CodeIndex, "changes" | "structure">): IndexedRepo[] {
  const changed = Object.entries(ix.changes ?? {}).filter(([, c]) => c.size);
  if (!changed.length) return [];
  const files = new Map(changed.map(([r]) => [r, new Set<string>()]));
  for (const k of ix.structure.keys()) {
    const i = k.indexOf(":");
    files.get(k.slice(0, i))?.add(k.slice(i + 1));
  }
  return changed.map(([repo, changes]) => ({ repo, changes, files: files.get(repo)! }));
}

function textsIn(x: unknown): string {
  const out = new Set<string>();
  const stack: unknown[] = [x];
  while (stack.length) {
    const v = stack.pop();
    if (typeof v === "string") out.add(v);
    else if (Array.isArray(v)) for (const y of v) stack.push(y);
    else if (v && typeof v === "object") for (const [k, y] of Object.entries(v)) { out.add(k); stack.push(y); }
  }
  return [...out].join("\n");
}

/** `repo:src/a.ts` is cited, and not just the start of `repo:src/a.tsx` or `repo:src/a.ts.snap`. */
function cites(text: string, file: string): boolean {
  for (let i = text.indexOf(file); i !== -1; i = text.indexOf(file, i + 1)) {
    if (!/^(?:[\w-]|[./][\w-])/.test(text.slice(i + file.length, i + file.length + 2)) && !/[\w-]/.test(text[i - 1] ?? "")) return true;
  }
  return false;
}

/** A file the index read, or a new one of a kind it reads: a README that changes makes no answer old. */
const isCode = (files: ReadonlySet<string>, kinds: ReadonlySet<string>, path: string, state: FileChange) => files.has(path) || (state !== "deleted" && kinds.has(extname(path)));

/**
 * What an answer has to say about changes after the index; `null` if there is nothing to say. `neighbors`: repos that count
 * only if the answer cites them (those of another brain).
 */
export function changedSinceIndex(answer: unknown, repos: IndexedRepo[], neighbors: IndexedRepo[] = []): ChangedSinceIndex | null {
  if (!repos.length && !neighbors.length) return null;
  const text = textsIn(answer);
  const files: NonNullable<ChangedSinceIndex["files"]> = [];
  let elsewhere = 0;
  for (const r of [...repos, ...neighbors.filter((n) => text.includes(`${n.repo}:`))]) {
    const kinds = new Set([...r.files].map((f) => extname(f)));
    for (const [path, state] of r.changes) {
      if (cites(text, `${r.repo}:${path}`)) files.push({ file: `${r.repo}:${path}`, state });
      else if (isCode(r.files, kinds, path, state)) elsewhere++;
    }
  }
  if (!files.length && !elsewhere) return null;
  files.sort((a, b) => cmp(a.file, b.file));
  return {
    ...(files.length ? { files } : {}),
    ...(elsewhere ? { elsewhere } : {}),
    note: files.length
      ? `\`files\` changed after they were indexed: read them, their lines and calls may not match this answer${elsewhere ? "; `elsewhere` counts other changed or new code files, whose calls are not here either" : ""}`
      : "no file of this answer changed after it was indexed; `elsewhere` counts other changed or new code files, whose calls are not here",
  };
}

/** The answer with its `changedSinceIndex`, if there is something to say. */
export function withChanges<T>(answer: T, repos: IndexedRepo[], neighbors: IndexedRepo[] = []): T {
  if (typeof answer !== "object" || answer === null || Array.isArray(answer)) return answer;
  const c = changedSinceIndex(answer, repos, neighbors);
  return c ? { ...answer, changedSinceIndex: c } : answer;
}

/** What changed in each repo of an index, at once; those git cannot compare are left out. */
export async function changesOfRepos(brainRoot: string, repos: Array<{ repo: string; root: string; commit: string; uncommitted?: Record<string, string> | undefined }>): Promise<Record<string, RepoChanges>> {
  const all = await Promise.all(repos.map(async (r) => [r.repo, await changesSince(resolve(brainRoot, r.root), r.commit, r.uncommitted)] as const));
  return Object.fromEntries(all.filter((x): x is readonly [string, RepoChanges] => x[1] !== null));
}

/** What the index of a brain says it read of each repo, without loading the rest of it. Kept while its files are the same. */
interface IndexRead {
  repo: string;
  root: string;
  commit: string;
  uncommitted?: Record<string, string>;
  files: ReadonlySet<string>;
}
const READ = new Map<string, { stamp: number; read: IndexRead | null; old: boolean }>();

export interface CodeSinceIndex {
  /** Changes when the code is indexed again, whoever does it; editing the brain's pages does not move it. */
  indexed: string;
  /** The code files that are no longer what the index read, and the new ones of a kind it reads. */
  files: Array<{ file: string; state: FileChange }>;
  /** When the last of them was written, in ms; `0` if none is on disk any more. */
  last: number;
  /** Made by an earlier FlowBrain, which reads less than this one: the code did not change and it is worth indexing again (dec. 418). */
  old: boolean;
}

/**
 * Whether the code of a brain moved since it was indexed, for a screen that asks all the time: a read of the index only when
 * it changed, and two git commands per repo. Empty for a repo git cannot compare.
 */
export async function codeSinceIndex(brainRoot: string): Promise<CodeSinceIndex> {
  const folder = join(brainRoot, "_build", "files");
  const names = (await readdir(folder).catch(() => [] as string[])).filter((f) => f.endsWith(".json")).sort(cmp);
  const all = await Promise.all(names.map(async (name) => {
    const path = join(folder, name);
    try {
      const stamp = (await stat(path)).mtimeMs, kept = READ.get(path);
      if (kept?.stamp === stamp) return kept;
      const j = JSON.parse(await readFile(path, "utf8")) as { version?: unknown; repo: string; root?: string; commit?: string; dirtyFiles?: Record<string, string>; files?: Array<{ path: string }> };
      const read = j.commit && j.root ? { repo: j.repo, root: toPosix(j.root), commit: j.commit, ...(j.dirtyFiles ? { uncommitted: j.dirtyFiles } : {}), files: new Set((j.files ?? []).map((f) => f.path)) } : null;
      const entry = { stamp, read, old: indexVersion(j) < INDEX_VERSION };
      READ.set(path, entry);
      return entry;
    } catch {
      return null; // being written right now: the next question reads it
    }
  }));
  const repos = all.flatMap((x) => (x?.read ? [x.read] : []));
  const changes = await changesOfRepos(brainRoot, repos);
  const files = repos.flatMap((r) => {
    const kinds = new Set([...r.files].map((f) => extname(f)));
    return [...(changes[r.repo] ?? [])].filter(([path, state]) => isCode(r.files, kinds, path, state)).map(([path, state]) => ({ file: `${r.repo}:${path}`, state }));
  });
  const roots = new Map(repos.map((r) => [r.repo, resolve(brainRoot, r.root)]));
  const times = await Promise.all(files.map(({ file }) => stat(join(roots.get(file.slice(0, file.indexOf(":")))!, file.slice(file.indexOf(":") + 1))).then((s) => s.mtimeMs, () => 0)));
  return { indexed: all.map((x) => x?.stamp ?? 0).join("-"), files: files.sort((a, b) => cmp(a.file, b.file)), last: times.reduce((a, b) => Math.max(a, b), 0), old: all.some((x) => x?.old) };
}
