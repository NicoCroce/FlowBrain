import type { ChangeAltered, ChangeCase, ChangeCheck, ChangeKind, ChangeReviewer, ChangeState, CoverageState, TestRunState } from "./types.js";

/** The conditions that come from the analysis, in the order the screen shows them: tests that were there, tests, rules, coverage. */
export function analysisChecks(a: { altered: ChangeAltered[]; cases: ChangeCase[]; coverage: CoverageState; run: TestRunState; withoutCase?: unknown[] }): ChangeCheck[] {
  return [existingCheck(a.altered), testsCheck(a.run), rulesCheck(a.cases, a.withoutCase?.length ?? 0), coverageCheck(a.coverage)];
}

/** Tests that were already there and the change alters: a person has to say that each one is right as it is now. */
function existingCheck(altered: ChangeAltered[]): ChangeCheck {
  const pending = altered.filter((x) => !x.reviewed).length;
  const data = { total: altered.length, pending, first: altered.filter((x) => x.level !== "setup").length, broken: altered.filter((x) => x.level === "broken").length };
  return { id: "existing", state: pending ? "unmet" : "met", data };
}

function testsCheck(run: TestRunState): ChangeCheck {
  const data = { passed: run.passed, failed: run.failed, skipped: run.skipped };
  if (run.status === "failed" || run.failed > 0) return { id: "tests", state: "unmet", data };
  // What could not run says nothing: it is neither right nor wrong.
  if (run.blocked?.files) return { id: "tests", state: "unknown", data: { ...data, blocked: run.blocked.files }, why: `${run.blocked.files} test files could not run: ${run.blocked.packages.join(", ")} ${run.blocked.packages.length === 1 ? "is" : "are"} not installed` };
  if (run.status === "never" || run.status === "running") {
    return { id: "tests", state: "unknown", data, why: run.why ?? (run.status === "running" ? "the tests are running" : "the tests were not run for this change") };
  }
  // A run that finished with nothing in it proves nothing: it is not "all passed".
  if (run.passed + run.skipped === 0) return { id: "tests", state: "unknown", data: { ...data, none: true }, why: run.why ?? "the run found no tests to execute" };
  return { id: "tests", state: "met", data };
}

/** `undescribed`: changed code files no rule names or reaches. Whoever writes them says what rule they fulfill and what verifies it. */
function rulesCheck(cases: ChangeCase[], undescribed: number): ChangeCheck {
  // The same rule can be in several cases: it counts once.
  const rules = new Map<string, boolean>();
  for (const c of cases) for (const r of c.rules) rules.set(`${r.source?.feature ?? c.feature.id}|${r.source?.id ?? r.id}`, r.missing);
  const total = rules.size, missing = [...rules.values()].filter(Boolean).length;
  const data = { missing, total, undescribed };
  if (undescribed) return { id: "rules", state: "unmet", data };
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
