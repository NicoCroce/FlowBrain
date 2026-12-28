import { describe, expect, it } from "vitest";
import { ruleChanges, type RuleShot } from "../src/rule-changes.js";

const shot = (rules: Array<[string, string, string[], string?]>, read = ["api"]): RuleShot => ({
  read: new Set(read),
  rules: new Map(rules.map(([rule, text, tests, c]) => [`api/feat-a|${rule}`, { brain: "api", feature: "feat-a", featureName: "A", rule, text, tests: new Set(tests), breaks: new Set(), ...(c ? { case: { id: c, name: c } } : {}) }])),
});

describe("what a run left different in the rules", () => {
  it("each rule once, by the most important thing that happened to it", () => {
    const before = shot([["same", "s", ["t1"]], ["tested", "t", []], ["said", "old", ["t2"]], ["moved", "m", [], "one"], ["gone", "g", []]]);
    const after = shot([["same", "s", ["t1"]], ["tested", "new text", ["t3", "t4"]], ["said", "new", []], ["moved", "m", [], "two"], ["born", "b", ["t5"], "one"]]);
    expect(ruleChanges(before, after).map((x) => [x.rule, x.how, x.tests]).sort()).toEqual([["born", "new", 1], ["gone", "removed", 0], ["moved", "moved", 0], ["said", "rewritten", 0], ["tested", "tests", 2]]);
    expect(ruleChanges(before, before)).toEqual([]);
  });
  it("a rule that had no test is told apart from one that gains another", () => {
    const before = shot([["bare", "b", []], ["had", "h", ["t1"]]]), after = shot([["bare", "b", ["t2"]], ["had", "h", ["t1", "t3"]]]);
    expect(ruleChanges(before, after).map((x) => [x.rule, x.how, x.first])).toEqual([["bare", "tests", true], ["had", "tests", undefined]]);
  });
  it("a brain that could not be read says nothing of its rules: neither all new nor all removed", () => {
    const some = shot([["a", "a", ["t"]]]), none = shot([], []);
    expect(ruleChanges(none, some)).toEqual([]);
    expect(ruleChanges(some, none)).toEqual([]);
  });
});
