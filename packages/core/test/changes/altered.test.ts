import { describe, expect, it } from "vitest";
import { alteredRule, changesChecks, goneRules, joinAltered, rulesOfPage, runsOfCase, type AlteredCite, type AlteredTest, type PageRules, type Run } from "../../src/changes/altered.js";

const run = (at: number, removed: string[], added: string[]): Run => ({ at, removed, added });
const cite = (o: Partial<AlteredCite> = {}): AlteredCite => ({ state: "modified", line: 12, from: 10, to: 20, runs: [], ...o });
const test = (o: Partial<AlteredTest> = {}): AlteredTest => ({ change: null, result: "not_run", deleted: false, elsewhere: false, runs: [], ...o });
const rule = { key: "feat-pay|limit", text: "The limit is 10." };
const of = (cites: AlteredCite[], tests: AlteredTest[] = [], pages: PageRules | null = null) => { const a = alteredRule(rule, cites, tests, pages); return a && [a.level, a.why]; };
const pages = (before: Array<[string, string]>, after: Array<[string, string]>, known = true): PageRules => ({ known, before: new Map(before), after: new Map(after) });

describe("which rules that already stood a change alters", () => {
  it("its line or the rest of its block changes; with no test from before, nothing guarded it", () => {
    expect(of([cite({ runs: [run(12, ["a"], ["b"])] })])).toEqual(["unguarded", ["line"]]);
    expect(of([cite({ runs: [run(18, ["a"], ["b"])] })])).toEqual(["unguarded", ["block"]]);
    expect(of([cite({ runs: [run(15, ["a"], [])] })], [test()])).toEqual(["guarded", ["block"]]);
    // A test this same change writes does not say how it was before.
    expect(of([cite({ runs: [run(18, ["a"], ["b"])] })], [test({ change: "added", result: "passed" })])).toEqual(["unguarded", ["block"]]);
  });

  it("outside its block, or only using what changed, it is not altered", () => {
    expect(of([cite({ runs: [run(30, ["a"], ["b"]), run(9, ["a"], [])] })])).toBeNull();
    expect(of([cite({ state: "same" })], [test()])).toBeNull();
    expect(of([cite({ state: "elsewhere" })], [test({ elsewhere: true })])).toBeNull();
  });

  it("a rule whose code the change writes is new, unless its test or the pages say it already stood", () => {
    expect(of([cite({ state: "added" })])).toBeNull();
    expect(of([cite({ runs: [run(11, [], ["a", "b", "c"])] })])).toBeNull();
    expect(of([cite({ runs: [run(10, [], Array(11).fill("a"))] })])).toBeNull();
    // Moved to another file: the test that verified it was already there.
    expect(of([cite({ state: "added" })], [test()])).toEqual(["guarded", ["line"]]);
    expect(of([cite({ runs: [run(11, [], ["a", "b"])] })], [], pages([["feat-pay|limit", "The limit is 10."]], [["feat-pay|limit", "The limit is 10."]]))).toEqual(["unguarded", ["line"]]);
    // Its page is the one that says it is new, if the brain already had rules written.
    const fresh = pages([], [["feat-pay|limit", "The limit is 10."]]);
    expect(of([cite({ runs: [run(12, ["a"], ["b"])] })], [], fresh)).toBeNull();
    expect(of([cite({ runs: [run(12, ["a"], ["b"])] })], [], { ...fresh, known: false })).toEqual(["unguarded", ["line"]]);
  });

  it("what was agreed goes before: its text, what its test checks, or that its code or its test is gone; and a failing test before all", () => {
    const p = pages([["feat-pay|limit", "The limit is 5."]], [["feat-pay|limit", "The limit is 10."]]);
    expect(alteredRule(rule, [cite({ state: "same" })], [test()], p)).toMatchObject({ level: "agreed", why: ["text"], before: "The limit is 5." });
    expect(of([cite({ state: "same" })], [], pages([["feat-pay|limit", "The  limit\nis 10."]], [["feat-pay|limit", "The limit is 10."]]))).toBeNull();
    expect(of([cite({ state: "same" })], [test({ change: "edited", runs: [run(5, ["  expect(x).toBe(5);"], ["  expect(x).toBe(10);"])] })])).toEqual(["agreed", ["test_checks"]]);
    expect(of([cite({ state: "same" })], [test({ change: "edited", runs: [run(5, ["  const u = new Use(repo);"], ["  const u = build();"])] })])).toEqual(["guarded", ["test_setup"]]);
    expect(of([cite({ state: "same" })], [test({ deleted: true })])).toEqual(["agreed", ["test_deleted"]]);
    expect(of([cite({ state: "deleted" })])).toEqual(["agreed", ["code_deleted"]]);
    expect(of([cite({ state: "same" })], [test({ result: "failed" })])).toEqual(["broken", ["test_failed"]]);
    expect(of([cite({ runs: [run(12, ["a"], ["b"])] })], [test(), test({ change: "added", result: "failed" })])).toEqual(["guarded", ["line"]]);
  });

  it("what a person looked at is named by what changed: the same in another place is the same, another edit is not", () => {
    const key = (r: Run, c: Partial<AlteredCite> = {}) => alteredRule(rule, [cite({ runs: [r], ...c })], [], null)!.key;
    expect(key(run(13, ["a"], ["b"]))).toBe(key(run(33, ["a"], ["b"]), { line: 32, from: 30, to: 40 }));
    expect(key(run(13, ["a"], ["b"]))).not.toBe(key(run(13, ["a"], ["c"])));
  });

  it("a value that is checked counts as a check, whatever the language", () => {
    for (const l of ["    'users:read',", "  assert total == 5", "  $this->assertSame(5, $t);", "  amount: 10,", "  if got != want { t.Errorf(\"x\") }"]) expect(changesChecks([run(1, [], [l])]), l).toBe(true);
    for (const l of ["const a = build();", "  await seed(db);", "  repo = FakeRepo()", "});", "// why", ""]) expect(changesChecks([run(1, [], [l])]), l).toBe(false);
  });

  it("a test added or deleted next to another says nothing about it", () => {
    const after = run(9, [], ["", "  it('T6', () => {", "    expect(1).toBe(1);", "  });"]);
    expect(runsOfCase([after], 4, 10)).toEqual([]);
    expect(runsOfCase([run(9, ["", "  it('gone', () => {", "  });"], [])], 4, 10)).toEqual([]);
    expect(runsOfCase([run(6, ["a"], ["b"]), after], 4, 10)).toEqual([run(6, ["a"], ["b"])]);
  });

  it("reads the rules of the pages, also the ones with the old names, and tells which ones are gone from the ones moved", () => {
    const m = new Map<string, string>();
    rulesOfPage("a.md", "---\nid: feat-pay\ntype: feat\nname: Pay\nspecs:\n  - id: limit\n    text: The limit is 5.\n    type: business\n---\n", m);
    rulesOfPage("b.md", "no frontmatter", m);
    expect([...m]).toEqual([["feat-pay|limit", "The limit is 5."]]);
    expect(goneRules(pages([["f|a", "One"], ["f|b", "Two"], ["f|c", "Three"]], [["f|a", "One"], ["g|b", "Two"]])).map((g) => [g.feature, g.id, g.text])).toEqual([["f", "c", "Three"]]);
  });

  it("the same rule in two parts of a change keeps the most serious", () => {
    const a = { level: "guarded" as const, why: ["block" as const], key: "1" }, b = { level: "agreed" as const, why: ["text" as const], before: "x", key: "2" };
    expect(joinAltered(a, b)).toMatchObject({ level: "agreed", why: ["block", "text"], before: "x" });
    expect(joinAltered(a, b)!.key).toBe(joinAltered(b, a)!.key);
    expect(joinAltered(undefined, a)).toBe(a);
  });
});
