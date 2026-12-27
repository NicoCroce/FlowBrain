import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { appendFile, copyFile, mkdir, mkdtemp, readFile, rm, stat, utimes } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { configHome, isInside, maskSecrets, relativePosix, toPosix, writeAtomic } from "@flowbrain/core";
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
}
/** The whole request, as the viewer draws one that has just finished. */
export interface HistoryEntry extends Omit<Job, "status" | "changes"> {
  status: HistorySummary["status"];
  changes: [];
  touched: TouchedFile[];
  commits: NewCommit[];
  /** Whether git could compare what there was before with what there was after. */
  compared: boolean;
}

export interface Trace {
  /** The agent has ended (and nothing else has been touched yet). `edited`: absolute paths it said it edits. */
  end(edited: Iterable<string>): Promise<void>;
}
export interface History {
  /** Before launching the agent. `tops`: the folders of the project and its repos. */
  begin(t: Job, cwd: string, folders: string[]): Promise<Trace>;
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

async function difference(before: Picture, after: { head: string | null; tree: string }): Promise<Array<{ path: string; state: TouchedFile["state"]; patch: string }>> {
  if (before.tree === after.tree) return [];
  const args = ["--no-renames", "--no-ext-diff", "--no-color", before.tree, after.tree];
  const names = (await git(before.top, [...QUIET, "diff", "--name-status", "-z", ...args], { env: before.env })).split("\0");
  const patches = (await git(before.top, [...QUIET, "diff", "-p", ...args], { env: before.env })).split(/^(?=diff --git )/m).filter(Boolean);
  const out: Array<{ path: string; state: TouchedFile["state"]; patch: string }> = [];
  // Both lists come in the same order.
  for (let i = 0; i + 1 < names.length; i += 2) out.push({ path: names[i + 1]!, state: names[i] === "A" ? "added" : names[i] === "D" ? "deleted" : "edited", patch: (patches[i / 2] ?? "").replace(/^diff --git [^\n]*\n(?:(?:index|old mode|new mode|new file|deleted file)[^\n]*\n)*/, "") });
  return out;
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
    asked: (e.asked ?? []).map((x) => x.name), files: e.touched.map((f) => ({ path: f.path, own: f.own })), commits: e.commits.length,
  });
  /** Never makes the request fail: a full disk loses the history, not the work. */
  const save = (t: Job) => {
    const { changes: _, ...rest } = structuredClone(t), x = traces.get(t.id);
    const e: HistoryEntry = { ...rest, changes: [], touched: x?.files ?? [], commits: x?.commits ?? [], compared: x?.compared ?? false };
    const clean = (s: string | undefined) => (s === undefined ? undefined : maskSecrets(s));
    e.request = maskSecrets(e.request); e.steps = e.steps.map(maskSecrets);
    if (e.result !== undefined) e.result = clean(e.result)!;
    if (e.error !== undefined) e.error = clean(e.error)!;
    if (t.finished) traces.delete(t.id);
    const done = queue.then(async () => {
      await mkdir(base, { recursive: true, mode: 0o700 });
      await writeAtomic(join(base, `${e.id}.json`), JSON.stringify(e));
      await appendFile(index, `${JSON.stringify(summary(e))}\n`, { mode: 0o600 });
    }).catch(() => {});
    queue = done;
    return done;
  };
  const seen = <T extends { id: string; status: HistorySummary["status"] }>(x: T, live: ReadonlySet<string>): T => (x.status === "running" && !live.has(x.id) ? { ...x, status: "interrupted" } : x);

  return {
    async begin(t, cwd, folders) {
      await save(t);
      const temp = await mkdtemp(join(tmpdir(), "flowbrain-history-"));
      const tops = [...new Set((await Promise.all([...new Set(folders)].map((f) => git(f, ["rev-parse", "--show-toplevel"]).then((x) => real(x.trim()), () => "")))).filter(Boolean))];
      const before = await Promise.all(tops.map((top, i) => picture(top, join(temp, String(i)))));
      return {
        async end(edited) {
          const root = real(cwd), own = new Map([...edited].map((p) => real(p)).map((p) => [toPosix(p), p]));
          const files: TouchedFile[] = [], commits: NewCommit[] = [];
          let compared = before.length > 0;
          try {
            for (const b of before) {
              if (!b) { compared = false; continue; }
              try {
                const after = await now(b.top, b.env);
                for (const d of await difference(b, after)) {
                  const full = join(b.top, d.path), isOwn = own.delete(toPosix(full));
                  const patch = maskSecrets(d.patch);
                  files.push({ path: relativePosix(root, full), state: d.state, own: isOwn, ...(patch.length > LONG ? { without: "long" as const } : { patch }) });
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
              if (ignored) files.push({ path: relativePosix(root, p), state: "edited", own: true, without: "ignored" });
            }
          } finally {
            await rm(temp, { recursive: true, force: true }).catch(() => {});
          }
          files.sort((a, b) => Number(b.own) - Number(a.own) || (a.path < b.path ? -1 : 1));
          traces.set(t.id, { files, commits, compared });
        },
      };
    },
    save,
    async list(live) {
      const last = new Map<string, HistorySummary>();
      for (const l of (await readFile(index, "utf8").catch(() => "")).split("\n")) {
        try {
          if (l) { const x = JSON.parse(l) as HistorySummary; last.set(x.id, x); }
        } catch { /* a line cut by a shutdown */ }
      }
      return [...last.values()].map((x) => seen(x, live)).sort((a, b) => b.created - a.created || (b.batch?.n ?? 0) - (a.batch?.n ?? 0));
    },
    async entry(id, live) {
      if (!/^[0-9a-f]{12}$/.test(id)) return null;
      const text = await readFile(join(base, `${id}.json`), "utf8").catch(() => null);
      return text === null ? null : seen(JSON.parse(text) as HistoryEntry, live);
    },
  };
}
