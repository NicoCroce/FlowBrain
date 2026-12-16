import { describe, expect, it } from "vitest";
import { analysisChecks, changeState, type ChangeCase, type ChangeCheck, type ChangeRule, type CoverageState, type TestRunState } from "../../src/index.js";

const run = (o: Partial<TestRunState> = {}): TestRunState => ({ status: "done", command: "npm test", folder: "/r", passed: 3, failed: 0, skipped: 1, ...o });
const cov = (o: Partial<CoverageState> = {}): CoverageState => ({ changed: { covered: 8, total: 10 }, repo: null, minimum: 80, lines: {}, files: {}, source: null, ...o });
const rule = (id: string, missing: boolean): ChangeRule => ({ id, text: id, type: "business", how: "changed", files: [], code: [], tests: [], missing });
const kase = (feature: string, ...rules: ChangeRule[]): ChangeCase => ({ id: `b/${feature}|c`, name: "c", who: null, feature: { id: `b/${feature}`, name: feature }, how: "changed", rules, unaffected: 0, files: [], coverage: null });
const check = (a: Parameters<typeof analysisChecks>[0], id: ChangeCheck["id"]) => analysisChecks(a).find((c) => c.id === id)!;

describe("analysisChecks", () => {
  it("existing rules: each one altered has to be looked at; the same one in two cases counts once", () => {
    const altered = (level: string, reviewed?: string) => ({ level, why: ["line"], key: level, ...(reviewed ? { reviewed } : {}) });
    const c = (id: string, rules: object[]) => ({ id, feature: { id: "b/f", name: "F" }, rules }) as never;
    const e = (cases: never[], gone?: never[]) => check({ cases, gone, coverage: cov(), run: run() } as never, "existing");
    const one = c("1", [{ id: "a", altered: altered("unguarded") }, { id: "b", altered: altered("guarded", "2026-01-01") }, { id: "n" }]);
    expect(e([one, c("2", [{ id: "a", altered: altered("unguarded") }])])).toMatchObject({ state: "unmet", data: { total: 2, pending: 1, first: 1, broken: 0 } });
    expect(e([c("1", [{ id: "n" }])])).toMatchObject({ state: "met", data: { total: 0 } });
    expect(e([], [{ feature: { id: "b/f", name: "F" }, id: "x", text: "X", key: "k" } as never])).toMatchObject({ state: "unmet", data: { total: 1, first: 1 } });
    expect(e([]).state).toBe("unknown");
  });

  it("returns existing rules, tests, rules and coverage in that order", () => {
    expect(analysisChecks({ cases: [], coverage: cov(), run: run() }).map((c) => c.id)).toEqual(["existing", "tests", "rules", "coverage"]);
  });

  describe("tests", () => {
    const t = (r: TestRunState) => check({ cases: [], coverage: cov(), run: r }, "tests");
    it("met", () => expect(t(run())).toMatchObject({ state: "met", data: { passed: 3, failed: 0, skipped: 1 } }));
    it("unmet when something failed", () => {
      expect(t(run({ failed: 1 })).state).toBe("unmet");
      expect(t(run({ status: "failed", passed: 0, skipped: 0 })).state).toBe("unmet");
    });
    it("unknown when never run, running, or nothing to run", () => {
      expect(t(run({ status: "never", passed: 0, skipped: 0 }))).toMatchObject({ state: "unknown", why: expect.any(String) });
      expect(t(run({ status: "running" })).state).toBe("unknown");
      expect(t(run({ passed: 0, skipped: 0 }))).toMatchObject({ state: "unknown", data: { none: true } });
      expect(t(run({ status: "never", command: null, why: "no runner" })).why).toBe("no runner");
    });
  });

  describe("rules", () => {
    const r = (cases: ChangeCase[]) => check({ cases, coverage: cov(), run: run() }, "rules");
    it("met when none is missing", () => expect(r([kase("f", rule("a", false))])).toMatchObject({ state: "met", data: { missing: 0, total: 1 } }));
    it("unmet counting a rule shared by two cases once", () => {
      const shared = rule("a", true);
      expect(r([kase("f", shared, rule("b", false)), kase("f", shared)])).toMatchObject({ state: "unmet", data: { missing: 1, total: 2 } });
    });
    it("the same rule id in two features is two rules", () => {
      expect(r([kase("f", rule("a", true)), kase("g", rule("a", false))]).data).toEqual({ missing: 1, total: 2 });
    });
    it("unknown when no use case touches the code", () => expect(r([])).toMatchObject({ state: "unknown", data: { missing: 0, total: 0 }, why: expect.any(String) }));
  });

  describe("coverage", () => {
    const c = (s: CoverageState) => check({ cases: [], coverage: s, run: run() }, "coverage");
    it("met at the minimum", () => expect(c(cov())).toMatchObject({ state: "met", data: { percent: 80, minimum: 80, covered: 8, total: 10 } }));
    it("unmet below it, compared without rounding and told rounded down", () => {
      const x = c(cov({ changed: { covered: 799, total: 1000 } }));
      expect(x.state).toBe("unmet");
      expect(x.data.percent).toBe(79);
      expect(c(cov({ changed: { covered: 2, total: 3 }, minimum: 67 })).state).toBe("unmet");
    });
    it("met with none when no changed line can run", () => expect(c(cov({ changed: { covered: 0, total: 0 } }))).toMatchObject({ state: "met", data: { none: true } }));
    it("unknown without a report, with its why", () => expect(c(cov({ changed: null, why: "no report" }))).toMatchObject({ state: "unknown", why: "no report" }));
  });
});

describe("changeState", () => {
  const met = (id: ChangeCheck["id"] = "ci"): ChangeCheck => ({ id, state: "met", data: {} });
  it("is none outside a pull request", () => {
    expect(changeState("branch", [met()], [])).toBe("none");
    expect(changeState("worktree", [{ ...met(), state: "unmet" }], [])).toBe("none");
  });
  it("is problems with anything unmet or unknown", () => {
    expect(changeState("pr", [met(), { ...met("tests"), state: "unmet" }], [])).toBe("problems");
    expect(changeState("pr", [met(), { ...met("rules"), state: "unknown" }], [])).toBe("problems");
  });
  it("is problems when all is met but someone asked for changes", () => {
    expect(changeState("pr", [met()], [{ name: "a", state: "approved" }, { name: "b", state: "changes_requested" }])).toBe("problems");
  });
  it("is review while someone has yet to review", () => {
    expect(changeState("pr", [met()], [{ name: "a", state: "approved" }, { name: "b", state: "pending" }])).toBe("review");
  });
  it("is ready when all is met and nobody waits", () => {
    expect(changeState("pr", [met()], [{ name: "a", state: "approved" }, { name: "b", state: "commented" }])).toBe("ready");
    expect(changeState("pr", [], [])).toBe("ready");
  });
});
