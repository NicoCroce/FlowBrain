import { describe, expect, it } from "vitest";
import { caseNamed, citedCase, filledIn, sameTest } from "../src/index.js";

const cases = [{ name: "goes to %s when %s", line: 3 }, { name: "goes to /home when it is late", line: 9 }, { name: "adds", line: 12, group: "Cart" }];

describe("a case whose name is filled in when it runs", () => {
  it("is the one the runner names, with any of the ways to leave a blank", () => {
    expect(sameTest("Login goes to /panel when there is access", "goes to %s when %s")).toBe(true);
    expect(sameTest("adds 1 and 2", "adds $a and $b.c")).toBe(true);
    expect(sameTest("adds 1 and 2", "adds ${a} and ${b}")).toBe(true);
    expect(sameTest("goes to /panel", "goes to %s when %s")).toBe(false);
    // Only blanks: it would be any test.
    expect(filledIn("whatever", "%s")).toBe(false);
    expect(filledIn("costs $100", "costs $100")).toBe(false);
  });
  it("one with that very name goes first", () => {
    expect(caseNamed(cases, "goes to /home when it is late")?.line).toBe(9);
    expect(caseNamed(cases, "goes to /x when y")?.line).toBe(3);
  });
  it("a page can cite it as the code writes it, by group, or as it comes out", () => {
    expect(citedCase(cases, "goes to %s when %s")?.line).toBe(3);
    expect(citedCase(cases, "Cart › adds")?.line).toBe(12);
    expect(citedCase(cases, "goes to /a when b")?.line).toBe(3);
    expect(citedCase(cases, "never written")).toBeUndefined();
    expect(citedCase([...cases, { name: "(several cases built at run time, by `n`)", line: 20 }], "never seen")?.line).toBe(20);
  });
});
