import { describe, expect, it } from "vitest";
import { failureCauses, type TestResults } from "../../src/index.js";

const of = (xs: Record<string, Array<[string, string | undefined, string?]>>) => failureCauses(new Map(Object.entries(xs).map(([f, ts]) => [f, ts.map(([name, error, result]) => ({ name, result: (result ?? "failed") as "failed", ...(error ? { error } : {}) }))])) as TestResults["byFile"]);

describe("what fails, by its cause", () => {
  it("one error in the same place of the project is one cause, whatever tests it breaks; the one that breaks more, first", () => {
    const setup = "TypeError: no clear\n    at src/test/setup.ts:7:16\n    at file:///x/node_modules/runner/index.js:1:1";
    const xs = of({ "a.test.ts": [["one", setup], ["two", setup], ["fine", undefined, "passed"], ["out", "x", "blocked"]], "b.test.ts": [["three", setup], ["four", "expected 1 to be 2\n    at fn (src/pay.test.ts:9:3)"]] });
    expect(xs.map((x) => [x.where, x.tests.map((t) => t.name)])).toEqual([["src/test/setup.ts:7", ["one", "two", "three"]], ["src/pay.test.ts:9", ["four"]]]);
    expect(new Set(xs.map((x) => x.key)).size).toBe(2);
  });
  it("with no place of the project, the same words in two tests are two", () => {
    expect(of({ "a.test.ts": [["one", "expected false to be true"], ["two", "expected false to be true\n at node_modules/x/i.js:1:1"], ["three", undefined]] }).map((x) => [x.where, x.tests.length])).toEqual([[null, 1], [null, 1], [null, 1]]);
  });
});
