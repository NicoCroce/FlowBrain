import { describe, expect, it } from "vitest";
import { citedFiles, share, splitBatches } from "../src/batches.js";

/** How a request is split so that several agents work at the same time (dec. 439). */
const rule = (id: string, feature: string, ...files: string[]) => ({ brain: "shop", feature, repo: "repo-x", rule: id, line: `- Brain shop, ${feature}, rule ${id} [business]: text.${files.length ? ` Fulfilled by: ${files.join(", ")}.` : ""}` });
const many = (n: number, id: string, ...files: string[]) => Array.from({ length: n }, (_, i) => rule(`${id}-${i}`, "feat-x", ...files));

describe("splitting in batches", () => {
  it("reads the files a rule cites, without line or test name; without any, its feature", () => {
    expect(citedFiles({ brain: "shop", feature: "feat-x", repo: "repo-web", line: "Fulfilled by: repo-web:src/[id]/(app)/page.tsx#L33. It already has tests: repo-web:src/a.spec.ts::does it, twice; repo-web:src/a.spec.ts::other." }))
      .toEqual(["repo-web:src/[id]/(app)/page.tsx", "repo-web:src/a.spec.ts"]);
    expect(citedFiles(rule("r", "feat-x"))).toEqual(["tests of shop feat-x in repo-x"]);
  });
  it("what cites the same file goes together, in any order asked, with no more batches than needed", () => {
    const a = many(10, "a", "repo-x:a.ts"), b = many(10, "b", "repo-x:b.ts"), c = many(10, "c", "repo-x:c.ts");
    const out = splitBatches(a.flatMap((x, i) => [x, b[i]!, c[i]!]), 15, citedFiles);
    expect(out.map((x) => x.items.length)).toEqual([10, 10, 10]);
    expect(out.every((x) => x.touches.size === 1)).toBe(true);
    const packed = splitBatches([...many(9, "a", "repo-x:a.ts"), ...many(6, "b", "repo-x:b.ts"), ...many(15, "c", "repo-x:c.ts")], 15, citedFiles);
    expect(packed.map((x) => x.items.length)).toEqual([15, 15]);
    expect(share(packed[0]!.touches, packed[1]!.touches)).toBe(false);
  });
  it("those that do not fit in one are split evenly, share the file, and go before the free ones; none is lost nor repeated", () => {
    const rules = [...many(3, "b", "repo-x:b.ts"), ...many(16, "a", "repo-x:a.ts")], out = splitBatches(rules, 15, citedFiles);
    expect(out.every((x) => x.items.length <= 15)).toBe(true);
    expect(share(out[0]!.touches, out[1]!.touches)).toBe(true);
    expect(out.flatMap((x) => x.items.map((r) => r.rule)).sort()).toEqual(rules.map((r) => r.rule).sort());
    expect(splitBatches(many(16, "a", "repo-x:a.ts"), 15, citedFiles).map((x) => x.items.length)).toEqual([8, 8]);
    expect(splitBatches(many(1, "a"), 15, citedFiles)).toHaveLength(1);
  });
});
