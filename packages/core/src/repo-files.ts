import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { cmp } from "./canonical.js";
import { normalizeEol } from "./paths.js";
import { CALLS_FILE, readDeclaredCalls, type DeclaredCall, type DeclaredHttp, type DeclaredLibrary } from "./calls.js";
import { CHECKS_FILE, readChecks, type Control } from "./engine/coverage.js";

/**
 * Brain files written per repo (dec. 321). The analysis runs one study agent per repo, in parallel: two of them must
 * never write the same file. The profile (`profiles/<repo>.yaml`) and the extractors (`extractors/<repo>/`) were already
 * per repo; what used to be per brain goes to `repos/<repo>/`:
 *
 * - `repos/<repo>/notes.md`: what was learned about the repo (for people; it used to be the brain's `profile.md`).
 * - `repos/<repo>/checks.yaml`: the checks verified by hand for that repo.
 * - `repos/<repo>/calls.yaml`: one-off calls declared for that repo.
 *
 * FlowBrain reads the brain-level file (the layout before 0.15, still valid) and every `repos/<repo>/` file, and merges
 * them in that order. Each per-repo file is the same format as the brain-level one.
 */
export const REPOS_FOLDER = "repos";
export const NOTES_FILE = "notes.md";

/** The folder of a repo's own files, relative to the brain. */
export const repoFolder = (repo: string) => `${REPOS_FOLDER}/${repo}`;

/** The brain-level `file` and each `repos/<repo>/<file>`, in that order, with their path relative to the brain. Missing ones are skipped. */
export async function brainFileParts(root: string, file: string): Promise<Array<{ path: string; text: string }>> {
  const out: Array<{ path: string; text: string }> = [];
  const read = async (path: string) => {
    const text = await readFile(join(root, path), "utf8").catch(() => null);
    if (text !== null) out.push({ path, text: normalizeEol(text) });
  };
  await read(file);
  const repos = await readdir(join(root, REPOS_FOLDER), { withFileTypes: true }).catch(() => []);
  for (const d of repos.filter((x) => x.isDirectory()).map((x) => x.name).sort(cmp)) await read(`${REPOS_FOLDER}/${d}/${file}`);
  return out;
}

/** Prefixes a problem with the file it comes from, without repeating the brain-level name the readers already put. */
const from = (path: string, file: string, problem: string) => `${path}: ${problem.startsWith(`${file}: `) ? problem.slice(file.length + 2) : problem}`;

/**
 * Every declared call of the brain: `calls.yaml` and `repos/<repo>/calls.yaml`. `null` when there is no file at all.
 * Each rejected entry says which file it comes from.
 */
export async function readBrainCalls(root: string): Promise<{ calls: DeclaredCall[]; http: DeclaredHttp[]; libraries: DeclaredLibrary[]; rejected: string[] } | null> {
  const parts = await brainFileParts(root, CALLS_FILE);
  if (!parts.length) return null;
  const out = { calls: [] as DeclaredCall[], http: [] as DeclaredHttp[], libraries: [] as DeclaredLibrary[], rejected: [] as string[] };
  for (const p of parts) {
    const r = readDeclaredCalls(p.text);
    out.calls.push(...r.calls);
    out.http.push(...r.http);
    out.libraries.push(...r.libraries);
    out.rejected.push(...r.rejected.map((x) => from(p.path, CALLS_FILE, x)));
  }
  return out;
}

/** Every check of the brain: `checks.yaml` and `repos/<repo>/checks.yaml`. `null` when there is no file at all. */
export async function readBrainChecks(root: string): Promise<{ controls: Control[]; malformed: string[] } | null> {
  const parts = await brainFileParts(root, CHECKS_FILE);
  if (!parts.length) return null;
  const out = { controls: [] as Control[], malformed: [] as string[] };
  for (const p of parts) {
    const r = readChecks(p.text);
    out.controls.push(...r.controls);
    out.malformed.push(...r.malformed.map((x) => from(p.path, CHECKS_FILE, x)));
  }
  return out;
}
