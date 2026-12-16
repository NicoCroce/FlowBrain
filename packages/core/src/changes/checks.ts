import type { ChangeAltered, ChangeCase, ChangeCheck, ChangeGone, ChangeKind, ChangeReviewer, ChangeState, CoverageState, TestRunState } from "./types.js";

/** The conditions that come from the analysis, in the order the screen shows them: existing rules, tests, rules, coverage. */
export function analysisChecks(a: { cases: ChangeCase[]; gone?: ChangeGone[] | undefined; coverage: CoverageState; run: TestRunState }): ChangeCheck[] {
  return [existingCheck(a.cases, a.gone ?? []), testsCheck(a.run), rulesCheck(a.cases), coverageCheck(a.coverage)];
}

/** Rules that already stood and the change alters: a person has to say that each one still holds. */
function existingCheck(cases: ChangeCase[], gone: ChangeGone[]): ChangeCheck {
  const altered = new Map<string, { level: ChangeAltered["level"]; done: boolean }>();
  for (const c of cases) for (const r of c.rules) if (r.altered) altered.set(`${r.source?.feature ?? c.feature.id}|${r.source?.id ?? r.id}`, { level: r.altered.level, done: !!r.altered.reviewed });
  for (const g of gone) altered.set(`${g.feature.id}|${g.id}`, { level: "agreed", done: !!g.reviewed });
  const all = [...altered.values()], pending = all.filter((x) => !x.done).length;
  const data = { total: all.length, pending, first: all.filter((x) => x.level !== "guarded").length, broken: all.filter((x) => x.level === "broken").length };
  if (!all.length && !cases.some((c) => c.rules.length)) return { id: "existing", state: "unknown", data, why: "no use case reaches this code: it cannot be said which rules it alters" };
  return { id: "existing", state: pending ? "unmet" : "met", data };
}

function testsCheck(run: TestRunState): ChangeCheck {
  const data = { passed: run.passed, failed: run.failed, skipped: run.skipped };
  if (run.status === "failed" || run.failed > 0) return { id: "tests", state: "unmet", data };
  if (run.status === "never" || run.status === "running") {
    return { id: "tests", state: "unknown", data, why: run.why ?? (run.status === "running" ? "the tests are running" : "the tests were not run for this change") };
  }
  // A run that finished with nothing in it proves nothing: it is not "all passed".
  if (run.passed + run.skipped === 0) return { id: "tests", state: "unknown", data: { ...data, none: true }, why: run.why ?? "the run found no tests to execute" };
  return { id: "tests", state: "met", data };
}

function rulesCheck(cases: ChangeCase[]): ChangeCheck {
  // The same rule can be in several cases: it counts once.
  const rules = new Map<string, boolean>();
  for (const c of cases) for (const r of c.rules) rules.set(`${r.source?.feature ?? c.feature.id}|${r.source?.id ?? r.id}`, r.missing);
  const total = rules.size, missing = [...rules.values()].filter(Boolean).length;
  const data = { missing, total };
  if (!total) return { id: "rules", state: "unknown", data, why: "no use case reaches this code: it cannot be said that its rules are covered" };
  return { id: "rules", state: missing ? "unmet" : "met", data };
}

function coverageCheck(c: CoverageState): ChangeCheck {
  if (!c.changed) return { id: "coverage", state: "unknown", data: { percent: null, minimum: c.minimum, covered: null, total: null }, why: c.why ?? "there is no coverage report for this change" };
  const { covered, total } = c.changed;
  if (!total) return { id: "coverage", state: "met", data: { none: true, percent: null, minimum: c.minimum, covered: 0, total: 0 } };
  // Compared as it is (never rounded up to reach the minimum) and told rounded down, so 79.9% is not shown as 80%.
  const percent = Math.floor((covered * 100) / total);
  return { id: "coverage", state: covered * 100 >= c.minimum * total ? "met" : "unmet", data: { percent, minimum: c.minimum, covered, total } };
}

/** Where a change stands: only a pull request has a state; anything not met or not known is a problem; then the reviews. */
export function changeState(kind: ChangeKind, checks: ChangeCheck[], reviewers: ChangeReviewer[]): ChangeState {
  if (kind !== "pr") return "none";
  if (checks.some((c) => c.state !== "met")) return "problems";
  if (reviewers.some((r) => r.state === "changes_requested")) return "problems";
  if (reviewers.some((r) => r.state === "pending")) return "review";
  return "ready";
}
