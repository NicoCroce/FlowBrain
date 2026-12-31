import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { ANALYSIS_FILE, REPOS_FOLDER, type Registry } from "@flowbrain/core";
import { brainRepos } from "./plan.js";

/**
 * How far a full analysis has got, for whoever is looking at the app while the agent works in its console. The agent does
 * not report to anybody: what is known is what it has written since it started, so it is told from the brains' files.
 */
export interface AnalysisProgress {
  /** Repos whose profile was written since it started. */
  study: { done: number; total: number };
  /** Features written since it started, and how many of them already have their rules. */
  features: number;
  specs: number;
  /** Every brain has the stamp the coordinator leaves at the end. */
  finished: boolean;
  /** When it last wrote something; `null`: nothing yet. */
  last: number | null;
}

const time = (path: string) => stat(path).then((s) => s.mtimeMs, () => 0);

export async function analysisProgress(registry: Registry, since: number): Promise<AnalysisProgress> {
  const out: AnalysisProgress = { study: { done: 0, total: 0 }, features: 0, specs: 0, finished: registry.brains.length > 0, last: null };
  // The clock of some disks only keeps seconds.
  const from = Math.floor(since / 1000) * 1000;
  const seen = (t: number) => {
    if (t < from) return false;
    out.last = Math.max(out.last ?? 0, t);
    return true;
  };
  for (const b of registry.brains) {
    for (const r of await brainRepos(b)) {
      out.study.total++;
      if (seen(await time(join(b.root, "profiles", `${r.id}.yaml`)))) out.study.done++;
      for (const dir of [join(b.root, "extractors", r.id), join(b.root, REPOS_FOLDER, r.id)]) for (const n of await readdir(dir).catch(() => [] as string[])) seen(await time(join(dir, n)));
    }
    const product = join(b.root, "product");
    for (const n of await readdir(product).catch(() => [] as string[])) {
      if (!/^feat-.+\.md$/.test(n) || !seen(await time(join(product, n)))) continue;
      out.features++;
      if (/^specs:\s*$|^specs:\s*\[?\s*\S/m.test((await readFile(join(product, n), "utf8").catch(() => "")).split(/^---\s*$/m)[1] ?? "")) out.specs++;
    }
    if (!seen(await time(join(b.root, ANALYSIS_FILE)))) out.finished = false;
  }
  return out;
}
