import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { cmp } from "./canonical.js";

/** What the last indexing left about a project extractor (`_build/extractors/<repo>.json`). */
export interface BriefExtractorReport {
  repo: string;
  extractor: string;
  /** It ran and failed (it crashed, took too long or did not print a JSON): the cause. */
  error?: string;
  accepted: Record<string, number>;
  rejected: number;
  reasons: string[];
  before?: number;
  drop?: true;
  /** Not run: new or changed without approval, or without sandbox and not accepted. `notice` says how to unblock it. */
  blocked?: "unapproved" | "no_sandbox";
  notice?: string;
  /** It did not run or failed, but the last good output of an approved version was used. */
  previous?: true;
}

/**
 * What a person has to know about an extractor after indexing, or null if it did its job: it failed, it did not run or it
 * returned much less than last time. Every place that reports on an index (apply, sync, index, status, coverage, the MCP)
 * says it with this same text: a failed extractor used to take its relations out of the graph and only `coverage` told.
 */
export function extractorNotice(e: Omit<BriefExtractorReport, "reasons"> & { reasons?: string[] }): string | null {
  const meanwhile = (good: string) => (e.previous ? `; meanwhile its last ${good} output is used` : "; nothing it declares is in the index");
  if (e.blocked) return `${e.notice ?? `extractor ${e.repo}/${e.extractor} did not run (${e.blocked})`}${meanwhile("approved")}`;
  if (e.error) return `extractor ${e.repo}/${e.extractor} failed: ${e.error}${meanwhile("good")}`;
  if (e.drop) return `extractor ${e.repo}/${e.extractor} returned much less than last time (${Object.values(e.accepted).reduce((a, b) => a + b, 0)} now, ${e.before} before): the code changed and it may be outdated`;
  return null;
}

/** The extractor reports of a brain's last indexing. An unreadable file is skipped: the next indexing writes it again. */
export async function readExtractorReports(root: string): Promise<BriefExtractorReport[]> {
  const dir = join(root, "_build/extractors");
  const out: BriefExtractorReport[] = [];
  for (const n of (await readdir(dir).catch(() => [] as string[])).filter((x) => x.endsWith(".json")).sort(cmp)) {
    try {
      const j = JSON.parse(await readFile(join(dir, n), "utf8")) as { repo?: string; extractors?: Array<Omit<BriefExtractorReport, "repo">> };
      // A report from before the English rename (`extractores`) says nothing about this version: it is regenerated.
      for (const e of j.extractors ?? []) out.push({ ...e, accepted: e.accepted ?? {}, repo: j.repo ?? n.slice(0, -5) });
    } catch {
      /* skipped */
    }
  }
  return out;
}
