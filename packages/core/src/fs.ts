import { randomBytes } from "node:crypto";
import { mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { cmp } from "./canonical.js";
import { compile, inputsFingerprint, type Inputs, type Source, type Outputs } from "./compile.js";
import { normalizeEol } from "./paths.js";
import { eolOf, withEol } from "./platform.js";
import { warn, type Progress } from "./progress.js";
import { VERIFICATION_PATH } from "./schema.js";

async function list(root: string, dir: string, ext: string): Promise<Source[]> {
  let names: string[];
  try {
    names = await readdir(join(root, dir));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
  const out: Source[] = [];
  for (const n of names.filter((x) => x.endsWith(ext)).sort(cmp)) {
    const path = `${dir}/${n}`;
    out.push({ path: path, content: await readFile(join(root, path), "utf8") });
  }
  return out;
}

export async function readInputs(root: string): Promise<Inputs> {
  return {
    pages: [...(await list(root, "product", ".md")), ...(await list(root, "technology", ".md"))],
    contracts: await list(root, "_build/contracts", ".json"),
    files: await list(root, "_build/files", ".json"),
    extractions: await list(root, "_build/extraction", ".json"),
    verification: await readFile(join(root, VERIFICATION_PATH), "utf8").then(
      (content) => ({ path: VERIFICATION_PATH, content: content }),
      () => null,
    ),
  };
}

/**
 * `rename` over an existing file. On Windows it fails with EPERM/EBUSY/EACCES while a reader (another process, an antivirus
 * scan) has the target open; the handle is released in milliseconds, so it is retried with a short backoff for up to
 * `budgetMs` before giving up (like graceful-fs). Elsewhere those codes are real permission errors and are not retried.
 */
export async function renameRetrying(from: string, to: string, platform: NodeJS.Platform = process.platform, budgetMs = 2_000, renameFn: (from: string, to: string) => Promise<void> = rename): Promise<void> {
  const until = Date.now() + budgetMs;
  for (let n = 1; ; n++) {
    try {
      await renameFn(from, to);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      const retryable = platform === "win32" && (code === "EPERM" || code === "EBUSY" || code === "EACCES");
      if (!retryable || Date.now() >= until) throw e;
      await new Promise((r) => setTimeout(r, Math.min(10 * n, 100)));
    }
  }
}

/**
 * Writes a file in one go: first to a temporary file next to it and then `rename`, which on the same file system is atomic.
 * A concurrent reader sees the old file or the new one, never one half written (the audit measured 19 of 1,225 reads of
 * `graph.json` broken while compiling; dec. 293).
 */
export async function writeAtomic(target: string, content: string): Promise<void> {
  await mkdir(dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    await writeFile(tmp, content, "utf8");
    await renameRetrying(tmp, target);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}

/** Lock file of a brain while it is reindexed and compiled (`sync`). */
export const LOCK_FILE = "_build/.lock";

const live = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

/**
 * Takes the brain's lock (`_build/.lock`, with the PID): if another live process holds it, it waits up to `waitMs` and then
 * fails saying who holds it. A lock of a process that no longer exists is taken anyway. Returns how to release it.
 */
export async function lockBrain(root: string, waitMs = 120_000): Promise<() => Promise<void>> {
  const path = join(root, LOCK_FILE);
  await mkdir(dirname(path), { recursive: true });
  const until = Date.now() + waitMs;
  for (;;) {
    try {
      const f = await open(path, "wx");
      await f.writeFile(String(process.pid));
      await f.close();
      return () => rm(path, { force: true });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    const owner = Number((await readFile(path, "utf8").catch(() => "")).trim());
    const age = await stat(path).then((s) => Date.now() - s.mtimeMs, () => 0);
    // With no readable PID (just created) it waits; with a dead PID, or the same process (re-entry), it is taken.
    if ((Number.isInteger(owner) && owner > 0 && (!live(owner) || owner === process.pid)) || (!owner && age > 5_000)) {
      await rm(path, { force: true });
      continue;
    }
    if (Date.now() > until) throw new Error(`another FlowBrain process (pid ${owner || "?"}) is indexing or compiling this brain (${path}); wait for it to finish, or delete the file if that process no longer exists`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

/**
 * Whether the compiled graph does not match what is in the index and pages today, and why (in English, for `notices`);
 * `null` if it is up to date. A graph without a fingerprint was compiled by a FlowBrain older than 0.12.
 */
export async function staleGraph(root: string, graph: { inputs?: string }): Promise<string | null> {
  if (!graph.inputs) return "the graph was compiled by an older FlowBrain and cannot tell whether it matches the index: run `flowbrain compile`";
  const now = inputsFingerprint(await readInputs(root));
  return now === graph.inputs ? null : "the graph does not match the index or the pages: the last `flowbrain compile` failed or was not run after indexing, so answers come from an older graph (run `flowbrain sync`, and fix what it reports if it fails)";
}

/** Writes outputs and pages; only touches files whose content changed. Returns the paths written. */
export async function writeOutputs(root: string, s: Outputs): Promise<string[]> {
  const written: string[] = [];
  const all = { ...s.generated, ...s.pages };
  for (const path of Object.keys(all).sort(cmp)) {
    const target = join(root, path);
    const fresh = all[path]!;
    let previous: string | null = null;
    try {
      previous = await readFile(target, "utf8");
    } catch {
      previous = null;
    }
    // A file the person's git turned into CRLF (autocrlf on Windows) is the same file: it is neither rewritten nor flipped back to LF.
    if (previous !== null && normalizeEol(previous) === normalizeEol(fresh)) continue;
    await writeAtomic(target, previous === null ? fresh : withEol(normalizeEol(fresh), eolOf(previous)));
    written.push(path);
  }
  return written;
}

/**
 * `flowbrain compile`: reads, compiles and writes. `extra` adds derived outputs that are not part of the core (the viewer,
 * which lives in its own package).
 */
export async function compileDir(root: string, extra?: (s: Outputs) => Promise<Record<string, string>> | Record<string, string>, progress?: Progress): Promise<{ outputs: Outputs; written: string[] }> {
  warn(progress, { stage: "compile" });
  const outputs = compile(await readInputs(root));
  if (extra) Object.assign(outputs.generated, await extra(outputs));
  return { outputs: outputs, written: await writeOutputs(root, outputs) };
}
