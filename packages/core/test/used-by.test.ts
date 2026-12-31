import { describe, expect, it } from "vitest";
import { usedBy } from "../src/index.js";

/** The ways down to a method, one per end and the shortest (dec. 375). */
describe("usedBy: ways", () => {
  const id = (n: string) => `repo-a:src/${n}.ts#${n}`;
  const run = (calls: Record<string, string[]>, handles: Record<string, string[]> = {}, screens: Record<string, string[]> = {}) =>
    usedBy(id("m"), { ascends: (k) => (calls[k] ?? []).map((o) => ({ o })), class: () => null, handles: (k) => handles[k] ?? [], screensOf: (k) => screens[k] ?? [] });

  it("from each endpoint, the shortest one", () => {
    const r = run({ [id("m")]: [id("a"), id("b")], [id("a")]: [id("c")], [id("b")]: [id("d")], [id("d")]: [id("c")] }, { [id("c")]: ["ep"] }, { ep: ["scr"] });
    expect(r.routes).toEqual([{ to: "ep", steps: [id("c"), id("a"), id("m")] }]);
    expect(r.screens).toEqual(["scr"]);
  });
  it("a method nobody calls is where it starts; a test does not count, and a cycle ends", () => {
    expect(run({ [id("m")]: [id("a"), "repo-a:test/x.test.ts#x"], [id("a")]: [] }).routes).toEqual([{ to: null, steps: [id("a"), id("m")] }]);
    expect(run({}).routes).toEqual([{ to: null, steps: [id("m")] }]);
    expect(run({ [id("m")]: [id("a")], [id("a")]: [id("a"), id("m")] }).routes).toEqual([]);
  });
});
