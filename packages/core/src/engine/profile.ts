import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { cmp } from "../canonical.js";

/**
 * What each repo's profile leaves in `_build/profile/<repo>.json` (dec. 285-287), as the engine reads it: rules with
 * their matches, code coverage and validity. Written by `packages/parsers/src/profile`.
 */
export interface BriefProfileReport {
  repo: string;
  file: string | null;
  errors: string[];
  frameworks: string[];
  rules: Array<{ id: string; type: string; origin: "profile" | "parser"; source: string; matches: number; contributions: number; confirms: number; evidence: string[]; problems: string[]; status: "ok" | "no_matches" | "with_problems" }>;
  coverage: { files: number; covered: number; fraction: number; uncovered: string[] };
  /** How its tests run (dec. 343). Absent in a report of an earlier version. */
  tests?: { files: number; engines: Array<{ id: string; engine: string; files: number; outdated?: string }>; unassigned: string[] };
  validity: { active: boolean; reasons: string[]; restudy: Array<{ part: string; because: string }>; rulesWithoutMatches: string[]; rulesThatDropped: Array<{ id: string; before: number; now: number }>; newDependencies: string[] } | null;
}

export const PROFILE_REPORTS_DIR = "_build/profile";

/** The profile reports of all the repos in the brain (empty if there are none). */
export async function readProfileReports(root: string): Promise<BriefProfileReport[]> {
  const dir = join(root, PROFILE_REPORTS_DIR);
  const names = (await readdir(dir).catch(() => [] as string[])).filter((n) => n.endsWith(".json")).sort(cmp);
  const out: BriefProfileReport[] = [];
  for (const n of names) {
    try {
      const j = JSON.parse(await readFile(join(dir, n), "utf8")) as BriefProfileReport;
      // One of an earlier FlowBrain (`errores`, `reglas`) stays here when its repo cannot be indexed again: it says nothing today.
      if (Array.isArray(j?.errors) && Array.isArray(j.rules) && Array.isArray(j.coverage?.uncovered)) out.push(j);
    } catch {
      /* unreadable: it is rewritten on reindex */
    }
  }
  return out;
}

const pct = (f: number) => Math.round(f * 1000) / 10;

/** Profile notices for `coverage`, `status`, fidelity and the MCP: what is stale, what fails, what nobody covers. */
export function profileNotices(reports: BriefProfileReport[]): string[] {
  const out: string[] = [];
  for (const i of reports) {
    if (i.errors.length) out.push(`${i.repo}: the project profile ${i.file} has format errors and was NOT applied: ${i.errors.join("; ")}`);
    if (i.validity && !i.validity.active) {
      out.push(`${i.repo}: the project profile is out of date (${i.validity.reasons.join("; ")}). Study again: ${i.validity.restudy.map((r) => `${r.part} (${r.because})`).join("; ")}. It is never regenerated on its own: run /flowbrain-study for these parts`);
    }
    const withProblems = i.rules.filter((r) => r.origin === "profile" && r.problems.length);
    if (withProblems.length) out.push(`${i.repo}: ${withProblems.length} profile rules could not resolve everything they matched or contradict the parser: ${withProblems.map((r) => `${r.id} (${r.problems.length})`).join(", ")}; see \`coverage\` → profile`);
    if (!i.file && i.coverage.uncovered.length) {
      out.push(`${i.repo}: ${i.coverage.uncovered.length} of ${i.coverage.files} code files are read by no parser and named by no rule (${pct(i.coverage.fraction)}% covered): the repo has no project profile; write one with /flowbrain-study`);
    } else if (i.file && i.coverage.uncovered.length) {
      out.push(`${i.repo}: ${i.coverage.uncovered.length} of ${i.coverage.files} code files are read by no parser and named by no profile rule`);
    }
  }
  return out;
}

/** The per-repo profile summary, without the evidence of each match (it is in `_build/profile/<repo>.json`). */
export function profileSummary(reports: BriefProfileReport[]) {
  return reports.map((i) => ({
    repo: i.repo,
    profile: i.file,
    ...(i.errors.length ? { errors: i.errors } : {}),
    ...(i.frameworks.length ? { frameworks: i.frameworks } : {}),
    ...(i.validity ? { active: i.validity.active, ...(i.validity.restudy.length ? { restudy: i.validity.restudy } : {}) } : {}),
    ...(i.tests && (i.tests.files || i.tests.engines.length) ? { tests: i.tests } : {}),
    coverage: { files: i.coverage.files, covered: i.coverage.covered, pct: pct(i.coverage.fraction), uncovered: i.coverage.uncovered },
    rules: i.rules.map((r) => ({ id: r.id, type: r.type, origin: r.origin, status: r.status, matches: r.matches, contributions: r.contributions, confirms: r.confirms, ...(r.problems.length ? { problems: r.problems } : {}) })),
  }));
}
