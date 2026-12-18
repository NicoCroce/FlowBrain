import { describe, expect, it } from "vitest";
import { analyzeChange, changedLines, changedSymbols, createContext, type Card, type CardSpec, type ChangeFile, type CodeIndex, type Context, type CoverageState, type Graph, type TestResults } from "../../src/index.js";

const REPO = "repo-a";
const f = (p: string) => `${REPO}:${p}`;
const sym = (name: string, line: number, end: number, type = "function") => ({ name, type, line, end });

function hunk(path: string, from: number, oldLines: string[], newLines: string[]): string {
  return [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, `@@ -${from},${oldLines.length} +${from},${newLines.length} @@`, ...oldLines.map((l) => `-${l}`), ...newLines.map((l) => `+${l}`), ""].join("\n");
}

const spec = (id: string, files: string[], tests: CardSpec["tests"] = [], extra: Partial<CardSpec> = {}): CardSpec => ({ id, text: `rule ${id}`, type: "business", status: "confirmed", files, tests, broken: [], ...extra });

const TEST_FILE = f("test/pay.test.ts");
const card: Card = {
  id: "feat-pay", code: [f("src")], body: "", files: 0, implement: [], exposes: [], uses: [], data: [], usesFeatures: [], usedBy: [], walks: [], domain: [], screens: [], tests: [],
  specs: [
    spec("s1", [f("src/api.ts#L2")], [{ file: TEST_FILE, case: "charges the card", line: 3 }]),
    spec("s2", [f("src/api.ts#L8")]),
    spec("s3", [f("src/repo.ts#L5")], [], { manual: "checked by hand each release" }),
    spec("s4", [f("src/api.ts#L15")], [{ file: TEST_FILE, case: "refunds" }]),
    spec("s5", [f("src/repo.ts")], [{ file: TEST_FILE, cases: 3 }]),
    spec("s7", [f("src/api.ts#L21")]),
  ],
  cases: [
    { id: "a", name: "Pay", who: "customer", specs: ["s1", "s7"] },
    { id: "b", name: "Refund", specs: ["s2"] },
    { id: "c", name: "Ledger", specs: ["s3"] },
    { id: "d", name: "Void", specs: ["s4"] },
  ],
};

function build(over: { cards?: Card[]; extraFiles?: Record<string, { symbols: ReturnType<typeof sym>[]; cases?: Array<{ name: string; line: number; group?: string }> }>; code?: boolean } = {}): Context {
  const structure = new Map<string, unknown>([
    [f("src/repo.ts"), { symbols: [sym("save", 1, 10)], imports: [], invokes: [] }],
    [f("src/api.ts"), { symbols: [sym("postPay", 1, 5), sym("postRefund", 7, 12), sym("postVoid", 14, 18), sym("unrelated", 20, 25)], imports: [], invokes: [] }],
    [f("src/misc.ts"), { symbols: [sym("helper", 1, 5)], imports: [], invokes: [] }],
    [TEST_FILE, { symbols: [], imports: [], invokes: [], cases: [{ name: "charges the card", line: 3, group: "pay" }, { name: "refunds", line: 8, group: "pay" }, { name: "voids", line: 12 }] }],
    ...Object.entries(over.extraFiles ?? {}).map(([p, v]) => [f(p), { imports: [], invokes: [], ...v }] as const),
  ]);
  const callers = new Map([
    [f("src/repo.ts#save"), [{ key: f("src/api.ts#postPay"), line: 3 }, { key: f("src/api.ts#postRefund"), line: 9 }]],
    [f("src/api.ts#postPay"), [{ key: f("src/api.ts#postVoid"), line: 15 }]],
  ]);
  const ix = {
    cards: new Map((over.cards ?? [card]).map((c) => [c.id, c])), dependencies: [], structure, commits: {}, dirty: {}, roots: {}, current: {}, callers, use: new Map(), noReferences: new Set(), byName: new Map(),
    handler: new Map(), wrappers: new Map(), wrappedVia: new Map(), endpointCall: new Map(), touchTable: new Map(), byFile: new Map(), joinedCalls: [], callFields: new Map(), noFields: new Set(), pendingCalls: [],
    accesses: { total: 0, withColumns: 0 },
  } as unknown as CodeIndex;
  const graph = { nodes: [{ id: "feat-pay", type: "feat", name: "Payments" }, { id: REPO, type: "repo", name: REPO }], edges: [] } as unknown as Graph;
  return createContext(graph, [], new Map(), over.code === false ? null : ix);
}

const file = (path: string, over: Partial<ChangeFile> = {}): ChangeFile => ({ path, from: null, status: "modified", additions: 1, deletions: 1, binary: false, test: false, kind: "product", ...over });

// repo.ts#save lines 2-3, api.ts#postPay line 2, api.ts#postRefund lines 8-9, misc.ts#helper line 2
const DIFF = [
  hunk("src/repo.ts", 2, ["o", "o"], ["n", "n"]),
  hunk("src/api.ts", 2, ["o"], ["n"]),
  hunk("src/api.ts", 8, ["o", "o"], ["n", "n"]),
  hunk("src/misc.ts", 2, ["o"], ["n"]),
].join("");
const FILES = ["src/repo.ts", "src/api.ts", "src/misc.ts"].map((p) => file(p));
const COVERAGE: Pick<CoverageState, "lines" | "files"> = {
  lines: { "src/repo.ts": { 2: "covered", 3: "uncovered" }, "src/api.ts": { 2: "covered", 8: "uncovered", 9: "uncovered" } },
  files: {},
};
const run = (o: { ctx?: Context; diff?: string; files?: ChangeFile[]; coverage?: Pick<CoverageState, "lines" | "files"> | null; results?: TestResults | null } = {}) =>
  analyzeChange({ ctx: o.ctx ?? build(), repo: REPO, brain: "b", rawDiff: o.diff ?? DIFF, files: o.files ?? FILES, coverage: o.coverage === undefined ? COVERAGE : o.coverage, results: o.results ?? null });

describe("changedLines", () => {
  it("gives the new lines of each path and skips blocks that only delete", () => {
    const d = hunk("a.ts", 3, ["x"], ["y", "z"]) + ["diff --git a/b.ts b/b.ts", "--- a/b.ts", "+++ b/b.ts", "@@ -5,2 +4,0 @@", "-p", "-q", ""].join("\n");
    const out = changedLines(d);
    expect([...out.get("a.ts")!]).toEqual([3, 4]);
    expect(out.has("b.ts")).toBe(false);
  });

  it("does not mistake an added line that looks like a header", () => {
    const d = ["--- a/a.ts", "+++ b/a.ts", "@@ -1,1 +1,2 @@", " keep", "+++ looks like a header", ""].join("\n");
    expect([...changedLines(d).get("a.ts")!]).toEqual([2]);
  });

  it("ignores deleted files", () => {
    expect(changedLines(["--- a/gone.ts", "+++ /dev/null", "@@ -1,2 +0,0 @@", "-a", "-b", ""].join("\n")).size).toBe(0);
  });
});

describe("changedSymbols", () => {
  it("attributes each changed line to the smallest symbol and reports touched ones without lines", () => {
    const s = changedSymbols(build(), REPO, DIFF);
    expect([...s.keys()].sort()).toEqual([f("src/api.ts#postPay"), f("src/api.ts#postRefund"), f("src/misc.ts#helper"), f("src/repo.ts#save")]);
    expect([...s.get(f("src/repo.ts#save"))!.lines]).toEqual([2, 3]);
    const del = changedSymbols(build(), REPO, ["--- a/src/api.ts", "+++ b/src/api.ts", "@@ -9,1 +8,0 @@", "-x", ""].join("\n"));
    expect([...del.keys()]).toEqual([f("src/api.ts#postRefund")]);
    expect(del.get(f("src/api.ts#postRefund"))!.lines.size).toBe(0);
  });
  it("is empty without an index", () => expect(changedSymbols(build({ code: false }), REPO, DIFF).size).toBe(0));
});

describe("analyzeChange", () => {
  it("a test added right after another does not edit it; a line taken out of it does", () => {
    const of = (lines: string[]) => run({ diff: ["--- a/test/pay.test.ts", "+++ b/test/pay.test.ts", ...lines, ""].join("\n"), files: [file("test/pay.test.ts", { test: true })] }).cases.flatMap((c) => c.rules.flatMap((r) => r.tests.filter((t) => t.change).map((t) => [t.name, t.change])));
    // "refunds" starts in line 8: the new lines end with it.
    expect(of(["@@ -6,0 +7,2 @@", "+", "+  it('refunds', () => {"]).filter(([n]) => n === "charges the card")).toEqual([]);
    expect(of(["@@ -5,1 +4,0 @@", "-    expect(x).toBe(1);"]).filter(([n]) => n !== null)).toEqual([["charges the card", "edited"]]);
  });

  const out = run();
  const byId = (id: string) => out.cases.find((c) => c.id === `b/feat-pay|${id}`)!;

  it("keeps only the cases with an affected rule, with the brain prefix and sorted", () => {
    expect(out.cases.map((c) => c.id)).toEqual(["b/feat-pay|b", "b/feat-pay|", "b/feat-pay|c", "b/feat-pay|a", "b/feat-pay|d"]);
    expect(byId("a").feature).toEqual({ id: "b/feat-pay", name: "Payments" });
    expect(byId("a").who).toBe("customer");
  });

  it("marks changed and reached, a case is changed if any rule is, and counts the unaffected", () => {
    expect(byId("a").how).toBe("changed");
    expect(byId("a").rules.map((r) => r.id)).toEqual(["s1"]);
    expect(byId("a").unaffected).toBe(1);
    expect(byId("d").how).toBe("reached");
    expect(byId("d").rules[0]!.how).toBe("reached");
    // a rule that cites a whole file the change edits is changed, in the case made of rules in no case
    expect(byId("").name).toBeNull();
    expect(byId("").rules[0]).toMatchObject({ id: "s5", how: "changed" });
  });

  it("a rule nobody changes nor reaches does not appear anywhere", () => {
    expect(out.cases.flatMap((c) => c.rules.map((r) => r.id))).not.toContain("s7");
    expect(run({ diff: hunk("src/misc.ts", 2, ["o"], ["n"]), files: [file("src/misc.ts")] }).cases).toEqual([]);
  });

  it("a shared repository touches three cases and each gets the coverage of its own symbols", () => {
    expect(byId("a").coverage).toEqual({ covered: 2, total: 3 }); // postPay 1/1 + save 1/2
    expect(byId("b").coverage).toEqual({ covered: 1, total: 4 }); // postRefund 0/2 + save 1/2
    expect(byId("c").coverage).toEqual({ covered: 1, total: 2 }); // save
    expect(byId("a").files).toEqual(["src/api.ts", "src/repo.ts"]);
    expect(byId("c").files).toEqual(["src/repo.ts"]);
  });

  it("coverage is null without a report or without lines of its own", () => {
    expect(run({ coverage: null }).cases.every((c) => c.coverage === null)).toBe(true);
    expect(run({ coverage: { lines: {}, files: {} } }).cases.every((c) => c.coverage === null)).toBe(true);
  });

  it("a manual rule is not missing; one with no test is; one with a test is not", () => {
    expect(byId("c").rules[0]).toMatchObject({ id: "s3", manual: "checked by hand each release", missing: false });
    expect(byId("b").rules[0]).toMatchObject({ id: "s2", missing: true, tests: [] });
    expect(byId("a").rules[0]!.missing).toBe(false);
  });

  it("without results every test is not_run", () => {
    expect(byId("a").rules[0]!.tests).toEqual([{ file: "test/pay.test.ts", ref: TEST_FILE, line: 3, name: "charges the card", result: "not_run", change: null }]);
  });

  it("finds a result by the bare name, by the full name with its describe and by the name with the group", () => {
    const results = (name: string): TestResults => ({ byFile: new Map([["test/pay.test.ts", [{ name, result: "failed", error: "boom" }, { name: "other", result: "passed" }]]]) });
    for (const name of ["charges the card", "pay charges the card", "Pay  Charges the CARD", "pay › charges the card"]) {
      expect(run({ results: results(name) }).cases.find((c) => c.id === "b/feat-pay|a")!.rules[0]!.tests[0]).toMatchObject({ result: "failed", error: "boom" });
    }
    expect(run({ results: results("something else") }).cases.find((c) => c.id === "b/feat-pay|a")!.rules[0]!.tests[0]!.result).toBe("not_run");
  });

  it("a test of the whole file gives one row: failed if any failed, passed if all passed", () => {
    const rows = (r: Array<{ name: string; result: "passed" | "failed" | "skipped" }>) => run({ results: { byFile: new Map([["test/pay.test.ts", r]]) } }).cases.find((c) => c.id === "b/feat-pay|")!.rules[0]!.tests;
    expect(rows([{ name: "x", result: "passed" }, { name: "y", result: "failed" }])).toEqual([{ file: "test/pay.test.ts", ref: TEST_FILE, line: null, name: null, result: "failed", change: null }]);
    expect(rows([{ name: "x", result: "passed" }, { name: "y", result: "skipped" }])[0]!.result).toBe("passed");
    expect(rows([{ name: "x", result: "skipped" }])[0]!.result).toBe("skipped");
    expect(run().cases.find((c) => c.id === "b/feat-pay|")!.rules[0]!.tests[0]!.result).toBe("not_run");
  });

  it("a rule whose test the change edits is changed even if its code is not touched, and the test file is listed with its cases", () => {
    const o = run({ diff: hunk("test/pay.test.ts", 4, ["o"], ["n"]), files: [file("test/pay.test.ts", { test: true })] });
    expect(o.cases.flatMap((c) => c.rules.map((r) => `${r.id}:${r.how}:${r.tests.every((t) => t.change === "edited")}`)).sort()).toEqual(["s1:changed:true", "s5:changed:true"]);
    // Only the test on line 3 is edited: the rule that cites `refunds`, on line 8 of the same file, does not change.
    const other = run({ diff: hunk("test/pay.test.ts", 9, ["o"], ["n"]), files: [file("test/pay.test.ts", { test: true })] });
    expect(other.cases.flatMap((c) => c.rules.map((r) => r.id)).sort()).toEqual(["s4", "s5"]);
    expect(o.testFiles).toMatchObject([{ path: "test/pay.test.ts", status: "modified", cases: ["charges the card", "refunds", "voids"] }]);
    expect(o.testFiles[0]!.tests.map((t) => t.name)).toEqual(["charges the card", "refunds", "voids"]);
    expect(o.testFiles[0]!.covers.every((c) => c.by === "rule")).toBe(true);
    expect(o.withoutCase).toEqual([]);
  });

  it("only a test the change writes is new: one that was in the same file, moved or touched up is not", () => {
    const of = (diff: string, over: Partial<ChangeFile> = {}) => Object.fromEntries(run({ diff, files: [file("test/pay.test.ts", { test: true, ...over })] }).cases.flatMap((c) => c.rules.map((r) => [r.id, r.tests[0]!.change])));
    expect(of(hunk("test/pay.test.ts", 8, [], ['it("refunds", () => {', "});"]))).toEqual({ s4: "added", s5: "edited" });
    expect(of(hunk("test/pay.test.ts", 8, ['it("refunds", async () => {'], ['it("refunds", () => {']))).toEqual({ s4: "edited", s5: "edited" });
    expect(of(hunk("test/pay.test.ts", 9, ["o"], ["n"]))).toEqual({ s4: "edited", s5: "edited" });
    expect(of(hunk("test/pay.test.ts", 1, [], Array.from({ length: 14 }, (_, i) => `line ${i}`)), { status: "added" })).toEqual({ s1: "added", s4: "added", s5: "added" });
  });

  it("lists changed source that no case cites or reaches, with its owner feature", () => {
    expect(out.withoutCase).toEqual([{ path: "src/misc.ts", symbols: ["helper"], feature: { id: "b/feat-pay", name: "Payments" } }]);
    const other = build({ extraFiles: { "lib/x.ts": { symbols: [sym("x", 1, 3)] } } });
    const o = run({ ctx: other, diff: hunk("lib/x.ts", 1, ["o"], ["n"]), files: [file("lib/x.ts"), file("gone.ts", { status: "deleted" }), file("img.png", { binary: true })] });
    expect(o.withoutCase).toEqual([{ path: "lib/x.ts", symbols: ["x"], feature: null }]);
    expect(o.notices.some((n) => n.includes("outside the index") && n.includes("img.png"))).toBe(false);
  });

  it("says in notices what it could not measure, without repeating", () => {
    const o = run({ files: [...FILES, file("docs/new.ts")], diff: DIFF + hunk("docs/new.ts", 1, ["a"], ["b"]) });
    expect(o.notices.filter((n) => n.includes("docs/new.ts"))).toHaveLength(1);
    expect(new Set(o.notices).size).toBe(o.notices.length);
    const none = run({ ctx: build({ code: false }) });
    expect(none.cases).toEqual([]);
    expect(none.notices[0]).toMatch(/no code index/);
    const results = { byFile: new Map([["test/pay.test.ts", [{ name: "zzz", result: "passed" as const }]]]) };
    expect(run({ results }).notices.some((n) => /no result in the run/.test(n))).toBe(true);
    const broken = { ...card, specs: card.specs.map((s) => (s.id === "s2" ? { ...s, broken: ["repo-a:test/gone.test.ts"] } : s)) };
    expect(run({ ctx: build({ cards: [broken] }) }).notices.some((n) => n.includes("feat-pay/s2"))).toBe(true);
  });

  it("reach comes from risk with the brain prefix on graph ids", () => {
    // helper and postRefund have no known caller: risk raises a "low" to "medium" and says why
    expect(out.reach.level).toBe("medium");
    expect(out.reach.reasons.some((r) => /no known caller/.test(r))).toBe(true);
    expect(out.reach.features).toEqual([{ id: "b/feat-pay", name: "Payments" }]);
    expect(out.reach.otherRepos).toEqual([]);
    expect(out.notices.some((n) => /could not be measured/.test(n))).toBe(false);
  });

  it("copes with many touched symbols", () => {
    const n = 400;
    const symbols = Array.from({ length: n }, (_, i) => sym(`fn${i}`, i * 3 + 1, i * 3 + 3));
    const ctx = build({ extraFiles: { "big.ts": { symbols } } });
    const t = Date.now();
    const o = run({ ctx, diff: hunk("big.ts", 1, Array(n * 3).fill("o"), Array(n * 3).fill("n")), files: [file("big.ts")] });
    expect(o.withoutCase[0]!.symbols).toHaveLength(n);
    expect(Date.now() - t).toBeLessThan(5000);
  });
});

describe("the rules a change writes in its pages", () => {
  it("are of the change even if the code they name does not move, and are said to be new", () => {
    const nothing = analyzeChange({ ctx: build(), repo: REPO, brain: "b", rawDiff: "", files: [], coverage: null, results: null });
    expect(nothing.cases).toEqual([]);
    const o = analyzeChange({ ctx: build(), repo: REPO, brain: "b", rawDiff: "", files: [], coverage: null, results: null, written: new Map([["feat-pay|s1", "added"]]) });
    expect(o.cases.flatMap((c) => c.rules.map((r) => [r.id, r.how, r.page]))).toEqual([["s1", "changed", "added"]]);
  });
});
