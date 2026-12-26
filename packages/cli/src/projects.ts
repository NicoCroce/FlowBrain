import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { configHome, isRegistry, PROJECT_FOLDER, readRegistry, samePath, writeAtomic, type Registry } from "@flowbrain/core";
import { analysisProgress } from "./analysis-progress.js";
import { git } from "./changes/git.js";
import { indexedRepos } from "./state.js";
import { menuContext, next, type Key, type MenuContext } from "./menu.js";
import { realPath } from "./viewer-server.js";

/**
 * The projects the app shows: a list of folders of this person (`~/.config/flowbrain/projects.json`). A project enters when
 * it is imported, found in a folder the person asked to search, or opened from the terminal. Taking one off the list never
 * touches its folder. What is known of each one (its state) is read from its own `.flowbrain/` every time.
 */

export interface SavedProject {
  path: string;
  /** When it was last opened, to put first what is used. */
  opened?: number;
  /** The last full analysis started from the app: what tells how it is going, also after a restart. */
  analysis?: StartedAnalysis;
}

export interface StartedAnalysis {
  started: number;
  agent: string;
  model?: string;
  scratch: boolean;
  /** The project needed it: until it finishes it is not analyzed, however much was written. */
  needed?: boolean;
  /** The person said its console is not working any more. */
  stopped?: boolean;
  /** Whether its console opened; if not, why. The command does the same by hand. */
  opened: boolean;
  why?: string;
  command: string;
}

export const projectId = (path: string) =>
  `${basename(path).toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "project"}-${createHash("sha1").update(path).digest("hex").slice(0, 6)}`;

export const projectsFile = (env: NodeJS.ProcessEnv = process.env): string | null => {
  const base = configHome(env);
  return base ? join(base, "flowbrain", "projects.json") : null;
};

export async function savedProjects(env: NodeJS.ProcessEnv = process.env): Promise<SavedProject[]> {
  const file = projectsFile(env);
  if (!file || !existsSync(file)) return [];
  let j: { projects?: unknown };
  try {
    j = JSON.parse(await readFile(file, "utf8")) as typeof j;
  } catch (e) {
    // Never taken for an empty list: the next write would erase it.
    throw new Error(`${file} is not valid JSON: ${(e as Error).message}`);
  }
  return (Array.isArray(j.projects) ? (j.projects as Array<Partial<SavedProject>>) : []).filter((p): p is SavedProject => typeof p?.path === "string");
}

// One write at a time: two projects imported at once do not erase each other.
let queue: Promise<unknown> = Promise.resolve();
function change(f: (xs: SavedProject[]) => SavedProject[], env: NodeJS.ProcessEnv): Promise<void> {
  const r = queue.then(async () => {
    const file = projectsFile(env);
    if (!file) return;
    const projects = f(await savedProjects(env));
    await mkdir(dirname(file), { recursive: true });
    await writeAtomic(file, JSON.stringify({ projects }, null, 2) + "\n");
  });
  queue = r.catch(() => undefined);
  return r;
}

/** Adds projects (the ones already there stay as they are); with `opened`, it also notes that they were opened now. */
export const addProjects = (paths: string[], env: NodeJS.ProcessEnv = process.env, opened = false): Promise<void> =>
  change((xs) => {
    const out = [...xs];
    for (const p of paths.map(realPath)) {
      const i = out.findIndex((x) => samePath(x.path, p));
      const entry: SavedProject = { ...(i < 0 ? { path: p } : out[i]!), ...(opened ? { opened: Date.now() } : {}) };
      if (i < 0) out.push(entry);
      else out[i] = entry;
    }
    return out;
  }, env);

/** Notes the analysis that was started, or forgets it. */
export const noteAnalysis = (id: string, analysis: StartedAnalysis | null, env: NodeJS.ProcessEnv = process.env): Promise<void> =>
  change((xs) => xs.map((x) => (projectId(x.path) !== id ? x : analysis ? { ...x, analysis } : { path: x.path, ...(x.opened !== undefined ? { opened: x.opened } : {}) })), env);

export const removeProject = (id: string, env: NodeJS.ProcessEnv = process.env): Promise<void> => change((xs) => xs.filter((x) => projectId(x.path) !== id), env);

/** Notes a project opened from the terminal, so it appears in the app. It never gets in the way of what was asked. */
export const noteProject = (registry: string, env: NodeJS.ProcessEnv = process.env): Promise<void> =>
  basename(registry) === PROJECT_FOLDER ? addProjects([dirname(registry)], env, true).catch(() => undefined) : Promise.resolve();

/** What the app says of a project, from more to less urgent. */
export type ProjectState = "missing" | "unset" | "broken" | "outdated" | "unindexed" | "stale" | "unanalyzed" | "questions" | "ready";

export interface ProjectView {
  id: string;
  name: string;
  path: string;
  opened: number;
  state: ProjectState;
  brains: string[];
  /** Repos that moved since they were indexed: how many commits (`null`: it cannot be told) and when they were indexed. */
  stale: Array<{ repo: string; commits: number | null; indexed: number | null }>;
  questions: number;
  /** What it needs to work: the same the terminal menu recommends. New commits are not that, they come all day long. */
  next: Key | null;
  /** Whether there is a viewer to open. */
  viewer: boolean;
  error?: string;
}

export async function projectContext(path: string): Promise<MenuContext> {
  const c = await menuContext(path);
  // Only the project's own folder counts: `.flowbrain/` of a folder above is another project.
  if (c.registry && !samePath(dirname(c.registry), path)) return { ...c, project: path, registry: null, brains: [], missingIndex: [], oldIndex: [], missingAnalysis: [], oldAnalysis: [], viewer: null, questions: 0 };
  return c;
}

/** Whether the analysis the project needed was started and has not finished. */
export const halfway = async (p: SavedProject, registry: Registry): Promise<boolean> => !!p.analysis?.needed && !(await analysisProgress(registry, p.analysis.started)).finished;

export async function projectView(p: SavedProject): Promise<ProjectView> {
  const base = { id: projectId(p.path), name: basename(p.path), path: p.path, opened: p.opened ?? 0, brains: [], stale: [], questions: 0, next: null, viewer: false };
  if (!existsSync(p.path)) return { ...base, state: "missing" };
  const folder = join(p.path, PROJECT_FOLDER);
  if (!(await isRegistry(folder))) return { ...base, state: "unset", next: "configure" };
  try {
    const [registry, c] = await Promise.all([readRegistry(folder), projectContext(p.path)]);
    const stale = (await Promise.all(registry.brains.map(async (b) => Promise.all((await indexedRepos(b.root)).filter((r) => r.status === "stale").map(async (r) => ({
      repo: r.repo,
      commits: await git(r.clone!, ["rev-list", "--count", `${r.indexed}..HEAD`]).then((n) => Number(n.trim()) || null, () => null),
      indexed: await stat(join(b.root, "_build/files", `${r.repo}.json`)).then((s) => s.mtimeMs, () => null),
    })))))).flat();
    const state: ProjectState = c.missingIndex.length ? "unindexed" : c.oldIndex?.length || c.oldAnalysis?.length ? "outdated" : c.missingAnalysis.length ? "unanalyzed" : stale.length ? "stale" : c.questions ? "questions" : "ready";
    // Halfway there are already profiles and pages: only its stamp says that the first analysis finished.
    if (await halfway(p, registry) && ["ready", "questions", "stale"].includes(state)) return { ...base, state: "unanalyzed", brains: c.brains, stale, questions: c.questions ?? 0, next: "analyze", viewer: true };
    const step = next(c)?.key ?? null;
    return { ...base, state, brains: c.brains, stale, questions: c.questions ?? 0, next: step === "mcp" ? null : step, viewer: c.brains.length > c.missingIndex.length };
  } catch (e) {
    return { ...base, state: "broken", error: (e as Error).message };
  }
}

/** Folders that hold other people's code or the system's: never a project. */
const SKIP = new Set(["node_modules", "vendor", "Library", "Applications", "dist", "build"]);

/** The projects with `.flowbrain/` under a folder. `full`: it was too big and something was left without looking. */
export async function searchProjects(folder: string, options: { limit?: number } = {}): Promise<{ found: string[]; full: boolean }> {
  const limit = options.limit ?? 150_000;
  const found: string[] = [];
  let seen = 0, level = [resolve(folder)], full = false;
  while (level.length) {
    if (seen > limit) {
      full = true;
      break;
    }
    const below: string[] = [];
    for (let i = 0; i < level.length; i += 32) {
      await Promise.all(
        level.slice(i, i + 32).map(async (dir) => {
          seen++;
          const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
          if (entries.some((e) => e.isDirectory() && e.name === PROJECT_FOLDER) && (await isRegistry(join(dir, PROJECT_FOLDER)))) found.push(realPath(dir));
          for (const e of entries) if (e.isDirectory() && !e.name.startsWith(".") && !SKIP.has(e.name)) below.push(join(dir, e.name));
        }),
      );
    }
    level = below;
  }
  return { found: found.sort(), full };
}

export interface FolderView {
  path: string;
  parent: string | null;
  /** It already has FlowBrain. */
  flowbrain: boolean;
  repo: boolean;
  folders: Array<{ name: string; path: string; flowbrain: boolean; repo: boolean }>;
}

/** What is inside a folder, to choose one. Hidden ones are not listed: a path can always be written. */
export async function listFolder(path: string): Promise<FolderView> {
  const dir = resolve(path), up = dirname(dir);
  const marks = (d: string) => ({ flowbrain: existsSync(join(d, PROJECT_FOLDER)), repo: existsSync(join(d, ".git")) });
  const entries = await readdir(dir, { withFileTypes: true });
  return {
    path: dir,
    parent: up === dir ? null : up,
    ...marks(dir),
    folders: entries.filter((e) => e.isDirectory() && !e.name.startsWith(".") && e.name !== "node_modules").map((e) => ({ name: e.name, path: join(dir, e.name), ...marks(join(dir, e.name)) })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}
