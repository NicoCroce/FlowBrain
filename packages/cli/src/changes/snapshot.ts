import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, lstat, mkdir, readdir, readFile, realpath, rename, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { bringOldFormat, INDEX_VERSION, isInside, toPosix, type Brain, type Registry } from "@flowbrain/core";
import { indexCopy } from "./apart.js";
import { VERSION } from "../init.js";
import { indexedRepos } from "../state.js";
import { partsOf, type ChangePart, type ChangeTarget } from "./target.js";
import type { PairedPages } from "./paired.js";

/**
 * The index of the code of a change, built apart: the project's index describes its current checkout, so to analyze another
 * branch its code is indexed in a temporary copy. Nothing here writes in the user's folders: the code is read with
 * `git archive` (or in place, read-only, when the checkout already is the change), and the brain is copied before indexing.
 */

export interface Snapshot {
  /** The original registry with the brains of the change replaced by their copies. */
  registry: Registry;
  /** The copy of the first brain; the others of a monorepo are in `registry`. */
  brain: Brain;
  /** Folder with the code of the change. */
  code: string;
  /** The project's index was used as it is. */
  live: boolean;
  notices: string[];
}

/** Written last inside a snapshot folder: without it, the folder is half built and is discarded. */
const MARK = "ready.json";
const KEEP = 12;
const MAX_AGE_DAYS = 14;
/** Folders that hold dependencies: the parser resolves types through them. */
const LINKED = ["node_modules", "vendor"];
/** What a brain regenerates (or holds only for the user): it is not copied. */
const NOT_COPIED = new Set(["_build", "_drafts", "node_modules", ".git", "flowbrain.html"]);
const APPROVALS = ["_build/approved-extractors.json", "_build/extractores-aprobados.json"];
const SKIP_PACKAGE_DIRS = new Set([".git", "node_modules", "vendor", "coverage", "build", "dist", "target", "out", ".venv", "venv", "__pycache__"]);

interface Ready {
  version: 2;
  finished: string;
  head: string;
  /** Each brain of the change: the folder of its copy, relative to the snapshot folder, and its repos read from the change. */
  brains: Array<{ name: string; folder: string; repos: Array<{ path: string; id: string | null; prefix: string }> }>;
  /** Code folder: relative to the snapshot folder when it was extracted, absolute when it is a checkout read in place. */
  code: string;
  codeInPlace: boolean;
  /** Absolute links made inside the snapshot (removed before the folder is). */
  links: string[];
  notices: string[];
}

const git = (cwd: string, args: string[]): Promise<string> =>
  new Promise((ok, fail) => {
    execFile("git", args, { cwd, maxBuffer: 1 << 30, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" } }, (e, out, err) => {
      if (e) fail(new Error(`git ${args[0] ?? ""} failed: ${String(err).trim() || e.message}`));
      else ok(String(out));
    });
  });
const run = (program: string, args: string[], cwd: string): Promise<string> =>
  new Promise((ok, fail) => {
    execFile(program, args, { cwd, maxBuffer: 1 << 30 }, (e, out, err) => {
      if (e) fail(new Error(`${program} failed: ${String(err).trim() || e.message}`));
      else ok(String(out));
    });
  });

const real = (p: string) => realpath(p).catch(() => resolve(p));
const isDir = (p: string) => stat(p).then((s) => s.isDirectory(), () => false);
const exists = (p: string) => stat(p).then(() => true, () => false);
const sha = (parts: string[]) => {
  const h = createHash("sha256");
  for (const p of parts) h.update(p).update("\0");
  return h.digest("hex");
};

/** `git status --porcelain -z` of a folder (every untracked file, not only its folder), without refreshing its index. */
const porcelain = (folder: string) => git(folder, ["status", "--porcelain", "-z", "--untracked-files=all"]);

/** Paths in a porcelain output (the new one of a rename; its old one is skipped). */
function porcelainPaths(out: string): string[] {
  const parts = out.split("\0");
  const paths: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    if (!p) continue;
    paths.push(p.slice(3));
    if (p[0] === "R" || p[0] === "C") i++;
  }
  return paths;
}

/** Newest modification time and amount of what the brain's pages, extractors and profile are made of. */
async function brainStamp(root: string): Promise<string> {
  let max = 0;
  let count = 0;
  const walk = async (dir: string) => {
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const p = join(dir, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.isFile()) {
        const s = await stat(p).catch(() => null);
        if (s) {
          max = Math.max(max, s.mtimeMs);
          count++;
        }
      }
    }
  };
  for (const d of ["product", "technology", "extractors"]) await walk(join(root, d));
  for (const e of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!e.isFile() || !/\.(md|ya?ml|json)$/.test(e.name) || ["INDEX.md", "README.md", "SCHEMA.md"].includes(e.name)) continue;
    const s = await stat(join(root, e.name)).catch(() => null);
    if (s) {
      max = Math.max(max, s.mtimeMs);
      count++;
    }
  }
  return `${max}:${count}`;
}

/** The manifest of the brain says its index already is this commit at today's index version. */
async function isLive(brain: Brain, t: ChangeTarget, part: ChangePart, cloneReal: string): Promise<boolean> {
  if (t.uncommitted || !part.repoId) return false;
  if (t.checkout && (await real(t.checkout)) !== cloneReal) return false;
  const entry = (await indexedRepos(brain.root).catch(() => [])).find((r) => r.repo === part.repoId);
  if (!entry || entry.status !== "up to date" || entry.indexed !== t.head || !entry.clone || (await real(entry.clone)) !== (await real(join(cloneReal, part.prefix)))) return false;
  try {
    if ((await git(cloneReal, ["rev-parse", "HEAD"])).trim() !== t.head) return false;
    return (await porcelain(cloneReal)).length === 0;
  } catch {
    return false;
  }
}

/** Where the code is read: a checkout used as it is, or `null` when it has to be extracted from the commit. */
async function checkoutInPlace(t: ChangeTarget): Promise<string | null> {
  if (!t.checkout) return null;
  if (t.uncommitted) return t.checkout;
  try {
    if ((await git(t.checkout, ["rev-parse", "HEAD"])).trim() !== t.head) return null;
    return (await porcelain(t.checkout)).length === 0 ? t.checkout : null;
  } catch {
    return null;
  }
}

async function cacheKey(own: OwnBrain[], t: ChangeTarget, inPlace: string | null, pages?: Map<string, PairedPages>): Promise<string> {
  const parts = [await real(t.clone), t.head, String(INDEX_VERSION), VERSION];
  for (const [name, x] of pages ?? []) parts.push(`${name}:${x.onDisk ? "disk" : x.head}`);
  for (const { brain, parts: mine } of own) parts.push(await real(brain.root), await brainStamp(brain.root), ...mine.map((p) => `${p.repoId ?? t.name}:${p.prefix}`));
  if (t.uncommitted && inPlace) {
    const status = await porcelain(inPlace);
    parts.push(status);
    for (const p of porcelainPaths(status)) {
      const s = await stat(join(inPlace, p)).catch(() => null);
      parts.push(`${p}:${s ? `${s.mtimeMs}:${s.size}` : "gone"}`);
    }
  }
  return sha(parts).slice(0, 32);
}

/** Entries of the tar must stay inside the folder it is extracted to. */
function checkTarList(list: string): void {
  for (const line of list.split("\n")) {
    const name = line.replace(/\r$/, "");
    if (!name) continue;
    if (isAbsolute(name) || /^[a-zA-Z]:/.test(name) || name.split(/[\\/]/).includes("..")) throw new Error(`the archive of the commit has an entry outside its folder: ${name}`);
  }
}

async function link(target: string, path: string, links: string[], notices: string[]): Promise<void> {
  try {
    await symlink(target, path, process.platform === "win32" ? "junction" : undefined);
    links.push(path);
  } catch (e) {
    notices.push(`Could not link ${basename(path)} from the clone (${(e as Error).message}): types that need it may not resolve.`);
  }
}

/** Dependency folders of the clone, linked where the commit has none (the root and the packages of a monorepo). */
async function linkDependencies(clone: string, code: string, links: string[], notices: string[]): Promise<string[]> {
  const rels = [""];
  let seen = 0;
  const level = async (base: string, depth: number) => {
    for (const e of (await readdir(join(code, base), { withFileTypes: true }).catch(() => [])).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (!e.isDirectory() || e.name.startsWith(".") || SKIP_PACKAGE_DIRS.has(e.name) || seen++ > 5000) continue;
      const rel = base ? `${base}/${e.name}` : e.name;
      rels.push(rel);
      if (depth < 2) await level(rel, depth + 1);
    }
  };
  await level("", 1);
  const linked: string[] = [];
  for (const rel of rels) {
    for (const name of LINKED) {
      const from = join(clone, rel, name);
      const to = join(code, rel, name);
      if (!(await isDir(from)) || (await lstat(to).then(() => true, () => false))) continue;
      await link(from, to, links, notices);
      linked.push(toPosix(join(rel, name)));
    }
  }
  return linked;
}

/** A small git repository over the extracted files, so the indexer lists them like git does and records the commit. */
async function attachGit(clone: string, code: string, head: string, linked: string[]): Promise<void> {
  try {
    await git(code, ["init", "-q"]);
    await git(code, ["config", "core.autocrlf", "false"]);
    const objects = resolve(clone, (await git(clone, ["rev-parse", "--git-path", "objects"])).trim());
    await mkdir(join(code, ".git/objects/info"), { recursive: true });
    await writeFile(join(code, ".git/objects/info/alternates"), objects + "\n");
    await git(code, ["update-ref", "--no-deref", "HEAD", head]);
    await git(code, ["read-tree", head]);
    await mkdir(join(code, ".git/info"), { recursive: true });
    await writeFile(join(code, ".git/info/exclude"), linked.map((l) => `/${l}`).join("\n") + "\n");
  } catch (e) {
    await rm(join(code, ".git"), { recursive: true, force: true });
    throw e;
  }
}

/**
 * Copies a folder someone may be writing in (the agent, the viewer, an indexing). The temporary file of a write in one go is
 * not part of it, nor is a file that went away after being listed: only that one is left out.
 */
export async function copyLive(from: string, to: string, filter: (src: string) => boolean = () => true): Promise<void> {
  const entries = await readdir(from, { withFileTypes: true });
  await mkdir(to, { recursive: true });
  for (const e of entries) {
    const src = join(from, e.name);
    if (e.name.endsWith(".tmp") || !filter(src)) continue;
    try {
      if (e.isDirectory()) await copyLive(src, join(to, e.name), filter);
      else await cp(src, join(to, e.name), { verbatimSymlinks: true });
    } catch (x) {
      if ((x as NodeJS.ErrnoException).code !== "ENOENT") throw x;
    }
  }
}

/** Copies the brain without what is regenerated, keeping the approvals of its extractors. */
async function copyBrain(from: string, to: string): Promise<void> {
  const top = (p: string) => relative(from, p).split(sep)[0] ?? "";
  await copyLive(from, to, (src) => !NOT_COPIED.has(top(src)));
  for (const a of APPROVALS) {
    if (!(await exists(join(from, a)))) continue;
    await mkdir(join(to, "_build"), { recursive: true });
    await cp(join(from, a), join(to, a));
  }
  // The last output of each approved extractor (it is reused while a changed one awaits approval).
  const dir = join(from, "_build/extractors");
  for (const r of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (r.isDirectory()) await cp(join(dir, r.name), join(to, "_build/extractors", r.name), { recursive: true });
  }
}

const building = new Map<string, Promise<Snapshot>>();

/** A brain of the change, with the folders of the clone it indexes. */
interface OwnBrain {
  brain: Brain;
  parts: ChangePart[];
}

function assemble(registry: Registry, copies: Brain[], code: string, notices: string[]): Snapshot {
  const brains = registry.brains.map((b) => copies.find((c) => c.name === b.name) ?? b);
  const byName = (n: string) => brains.find((b) => b.name === n) ?? null;
  const next: Registry = {
    ...registry,
    brains: brains,
    neighbors: (n) => registry.neighbors(n).map((b) => byName(b.name) ?? b),
    brain: byName,
    fromDirectory: (dir) => {
      const d = resolve(dir);
      const hits = brains.flatMap((b) => [...b.repos.map((x) => x.path), b.root].filter((p) => isInside(d, p, { orEqual: true })).map((p) => ({ b, long: p.length })));
      return hits.sort((x, y) => y.long - x.long)[0]?.b ?? null;
    },
  };
  return { registry: next, brain: copies[0]!, code: code, live: false, notices: notices };
}

async function readMark(dir: string): Promise<Ready | null> {
  try {
    const r = JSON.parse(await readFile(join(dir, MARK), "utf8")) as Ready;
    return r.version === 2 ? r : null;
  } catch {
    return null;
  }
}

/** Removes a snapshot folder, taking the links off first so a dependency folder of the project is never entered. */
async function removeSnapshot(dir: string): Promise<void> {
  const mark = await readMark(dir);
  for (const l of mark?.links ?? []) await rm(l, { force: true, recursive: false }).catch(() => undefined);
  // Links of a half-built folder carry no mark: anything left that is a link goes before the recursive removal.
  const strip = async (d: string, depth: number) => {
    for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
      const p = join(d, e.name);
      if (e.isSymbolicLink()) await rm(p, { force: true }).catch(() => undefined);
      else if (e.isDirectory() && depth < 5 && e.name !== ".git") await strip(p, depth + 1);
    }
  };
  await strip(dir, 0);
  await rm(dir, { recursive: true, force: true });
}

async function build(registry: Registry, own: OwnBrain[], t: ChangeTarget, options: { onStage?: (s: "copy" | "index") => void; pages?: Map<string, PairedPages> }, dir: string, inPlace: string | null, cloneReal: string): Promise<Snapshot> {
  const notices: string[] = [];
  const links: string[] = [];
  options.onStage?.("copy");
  await removeSnapshot(dir);
  await mkdir(dir, { recursive: true, mode: 0o700 });

  // 1. The code.
  let code: string;
  if (inPlace) code = inPlace;
  else {
    code = join(dir, "code", t.name);
    await mkdir(code, { recursive: true });
    // Relative and with "/": the GNU tar that git brings on Windows reads `C:\…` as a remote host.
    const tar = join(dir, "code.tar");
    await git(t.clone, ["archive", "--format=tar", "-o", tar, t.head]);
    checkTarList(await run("tar", ["-tf", "code.tar"], dir));
    await run("tar", ["-xf", "code.tar", "-C", `code/${t.name}`], dir);
    await rm(tar, { force: true });
    const linked = await linkDependencies(cloneReal, code, links, notices);
    await attachGit(t.clone, code, t.head, linked).catch((e: Error) => notices.push(`The extracted code has no git metadata (${e.message}): the index lists its files from the disk.`));
  }

  const copies: Brain[] = [];
  const marks: Ready["brains"] = [];
  for (const { brain, parts } of own) {
    const { copy, mark } = await buildBrain(brain, parts, t, options, dir, code, cloneReal, notices);
    copies.push(copy);
    marks.push(mark);
  }
  const ready: Ready = { version: 2, finished: new Date().toISOString(), head: t.head, brains: marks, code: inPlace ? code : relative(dir, code), codeInPlace: !!inPlace, links, notices };
  await writeFile(join(dir, `${MARK}.tmp`), JSON.stringify(ready, null, 2) + "\n");
  await rename(join(dir, `${MARK}.tmp`), join(dir, MARK));
  return assemble(registry, copies, code, notices);
}

/** The copy of one brain, with its folders of the clone read from the code of the change. */
async function buildBrain(brain: Brain, parts: ChangePart[], t: ChangeTarget, options: { onStage?: (s: "copy" | "index") => void; pages?: Map<string, PairedPages> }, dir: string, code: string, cloneReal: string, notices: string[]): Promise<{ copy: Brain; mark: Ready["brains"][number] }> {
  // 2. The brain.
  const folder = `brains/${brain.name}`;
  const copyRoot = join(dir, folder);
  await mkdir(dirname(copyRoot), { recursive: true });
  await copyBrain(brain.root, copyRoot);
  // A registry versioned inside the repo: the pages of the commit are the ones of that version of the project.
  const brainReal = await real(brain.root);
  if (isInside(brainReal, cloneReal)) {
    const inside = join(code, relative(cloneReal, brainReal));
    if ((await real(inside)) !== brainReal && (await isDir(inside))) {
      for (const d of ["product", "technology"]) {
        if (!(await isDir(join(inside, d)))) continue;
        await rm(join(copyRoot, d), { recursive: true, force: true });
        await cp(join(inside, d), join(copyRoot, d), { recursive: true, verbatimSymlinks: true });
      }
    }
  }

  // A brain in another repo: its pages of the paired branch. With that branch checked out, the copy already has them.
  const paired = options.pages?.get(brain.name);
  if (paired && !paired.onDisk) await pagesOfBranch(paired, copyRoot);

  // 3. The index of the copy. A draft of a product page is never promoted without review: the copy is curated.
  const changed: Ready["brains"][number]["repos"] = [];
  for (const part of parts) {
    const at = await real(join(cloneReal, part.prefix));
    let target: Brain["repos"][number] | undefined;
    for (const r of brain.repos) if (!target && (await real(r.path)) === at) target = r;
    target ??= brain.repos.find((r) => r.id !== null && r.id === part.repoId);
    if (!target) throw new Error(`The brain ${brain.name} has no repo for ${t.name}${part.prefix ? `/${part.prefix}` : ""}.`);
    // A package the change deletes whole is still indexed, empty: what used it has to show that it is gone.
    if (part.prefix && !(await isDir(join(code, part.prefix)))) {
      if (!isInside(code, dir)) throw new Error(`${part.prefix} is not in the code of this change.`);
      await mkdir(join(code, part.prefix), { recursive: true });
    }
    changed.push({ path: target.path, id: part.repoId ?? target.id, prefix: part.prefix });
  }
  const repos = reposOf(brain, changed, code);
  const copy: Brain = { ...brain, root: copyRoot, curated: true, repos: repos };
  options.onStage?.("index");
  // The pages can come from an old commit: in a copy their old ids are brought to this format without asking anyone.
  await bringOldFormat(copyRoot, { pages: true });
  const res = await indexCopy(copy);
  for (const r of res.repos) {
    if (!r.error) continue;
    const text = `Could not index ${r.path}: ${r.error}`;
    // Another repo of the brain (its folder may not be on this machine) does not stop the analysis of this one.
    if (changed.some((x) => join(code, x.prefix) === r.path)) throw new Error(text);
    notices.push(text);
  }
  for (const e of res.errors) notices.push(`The index of the change has a problem: ${e}`);
  for (const n of res.extractorsNotices ?? []) notices.push(n);
  return { copy, mark: { name: brain.name, folder, repos: changed } };
}

async function pagesOfBranch(x: PairedPages, copyRoot: string): Promise<void> {
  for (const d of ["product", "technology"]) {
    const folder = x.prefix ? `${x.prefix}/${d}` : d;
    const files = (await git(x.repo, ["ls-tree", "-r", "--name-only", x.head, "--", folder])).split("\n").filter(Boolean);
    if (!files.length) continue;
    await rm(join(copyRoot, d), { recursive: true, force: true });
    for (const f of files) {
      const to = join(copyRoot, d, f.slice(folder.length + 1));
      if (!isInside(to, copyRoot)) throw new Error(`${f} is not in the pages of the brain.`);
      await mkdir(dirname(to), { recursive: true });
      await writeFile(to, await git(x.repo, ["show", `${x.head}:${f}`]));
    }
  }
}

/** The repos of a brain with the ones of the change pointing at its code. */
const reposOf = (brain: Brain, changed: Ready["brains"][number]["repos"], code: string): Brain["repos"] =>
  brain.repos.map((r) => {
    const x = changed.find((c) => c.path === r.path);
    return x ? { path: join(code, x.prefix), id: x.id } : r;
  });

/** A finished snapshot, read back from its mark. `null` when something it points to is gone. */
async function reuse(registry: Registry, own: OwnBrain[], dir: string): Promise<Snapshot | null> {
  const mark = await readMark(dir);
  if (!mark) return null;
  const code = mark.codeInPlace ? mark.code : join(dir, mark.code);
  if (!(await isDir(code))) return null;
  const copies: Brain[] = [];
  for (const { brain } of own) {
    const m = mark.brains.find((b) => b.name === brain.name);
    if (!m || !(await exists(join(dir, m.folder, "_build/graph.json")))) return null;
    copies.push({ ...brain, root: join(dir, m.folder), curated: true, repos: reposOf(brain, m.repos, code) });
  }
  const now = new Date();
  await utimes(join(dir, MARK), now, now).catch(() => undefined);
  return assemble(registry, copies, code, mark.notices);
}

/**
 * The index of the change's code. With the project's index already at that commit, the project is used as it is; otherwise
 * the code and the brains are copied into the cache and indexed there. Two requests for the same change share one build.
 * `parts`: the folders of a monorepo the change touches (every one it has, if absent).
 */
export async function changeSnapshot(registry: Registry, t: ChangeTarget, options: { onStage?: (s: "copy" | "index") => void; cacheDir?: string; parts?: ChangePart[]; pages?: Map<string, PairedPages> } = {}): Promise<Snapshot> {
  const own: OwnBrain[] = [];
  for (const p of options.parts ?? partsOf(t)) {
    const brain = registry.brain(p.brain);
    if (!brain) throw new Error(`The registry has no brain named ${p.brain}.`);
    const known = own.find((x) => x.brain.name === p.brain);
    if (known) known.parts.push(p);
    else own.push({ brain, parts: [p] });
  }
  const cloneReal = await real(t.clone);
  // Pages that are in a branch nobody has checked out are not the ones of the project's index.
  let live = ![...(options.pages?.values() ?? [])].some((x) => !x.onDisk);
  for (const x of own) for (const p of x.parts) live = live && (await isLive(x.brain, t, p, cloneReal));
  if (live) return { registry, brain: own[0]!.brain, code: t.clone, live: true, notices: [] };
  const inPlace = await checkoutInPlace(t);
  const cacheDir = options.cacheDir ?? join(tmpdir(), "flowbrain-changes");
  await mkdir(cacheDir, { recursive: true, mode: 0o700 });
  const dir = join(cacheDir, await cacheKey(own, t, inPlace, options.pages));
  const running = building.get(dir);
  if (running) return running;
  const job = (async () => (await reuse(registry, own, dir)) ?? build(registry, own, t, options, dir, inPlace, cloneReal).catch(async (e) => {
    await removeSnapshot(dir).catch(() => undefined);
    throw e;
  }))();
  building.set(dir, job);
  try {
    return await job;
  } finally {
    building.delete(dir);
  }
}

/** Removes old snapshots: keeps the `keep` newest and drops those older than `maxAgeDays`. Only folders with the mark are touched. */
export async function pruneSnapshots(options: { cacheDir?: string; keep?: number; maxAgeDays?: number } = {}): Promise<void> {
  const cacheDir = options.cacheDir ?? join(tmpdir(), "flowbrain-changes");
  const keep = options.keep ?? KEEP;
  const limit = Date.now() - (options.maxAgeDays ?? MAX_AGE_DAYS) * 86_400_000;
  const found: Array<{ dir: string; at: number }> = [];
  for (const e of await readdir(cacheDir, { withFileTypes: true }).catch(() => [])) {
    if (!e.isDirectory()) continue;
    const dir = join(cacheDir, e.name);
    if (building.has(dir)) continue;
    const s = await stat(join(dir, MARK)).catch(() => null);
    if (s) found.push({ dir: dir, at: s.mtimeMs });
  }
  found.sort((a, b) => b.at - a.at);
  for (const [i, f] of found.entries()) if (i >= keep || f.at < limit) await removeSnapshot(f.dir).catch(() => undefined);
}
