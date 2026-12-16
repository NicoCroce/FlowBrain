import { describe, expect, it } from "vitest";
import { scopeDiff, splitByPrefix } from "../../src/changes/parts.js";

describe("a change split by folder", () => {
  it("each path goes to the deepest folder, never by a similar name", () => {
    const m = splitByPrefix(["packages/app/a.ts", "packages/app/sub/b.ts", "packages/app2/c.ts", "d.ts"], ["packages/app", "packages/app/sub"]);
    expect([...m]).toEqual([["packages/app", ["packages/app/a.ts"]], ["packages/app/sub", ["packages/app/sub/b.ts"]]]);
    expect([...splitByPrefix(["a/b.ts"], ["", "a"])]).toEqual([["a", ["a/b.ts"]]]);
  });

  it("rewrites only the headers of the diff, even when the code looks like one", () => {
    const raw = [
      "diff --git a/p/x.sql b/p/x.sql", "index 1..2 100644", "--- a/p/x.sql", "+++ b/p/x.sql", "@@ -1 +1 @@", "--- a/p/old comment", "+++ b/p/new comment",
      "diff --git a/q/y.ts b/q/y.ts", "--- a/q/y.ts", "+++ b/q/y.ts", "@@ -0,0 +1 @@", "+const y = 1;",
      "diff --git a/p/gone.ts b/p/gone.ts", "deleted file mode 100644", "--- a/p/gone.ts", "+++ /dev/null", "@@ -1 +0,0 @@", "-x", "",
    ].join("\n");
    expect(scopeDiff(raw, new Set(["p/x.sql", "p/gone.ts"]), "p")).toBe([
      "diff --git a/p/x.sql b/p/x.sql", "index 1..2 100644", "--- a/x.sql", "+++ b/x.sql", "@@ -1 +1 @@", "--- a/p/old comment", "+++ b/p/new comment",
      "diff --git a/p/gone.ts b/p/gone.ts", "deleted file mode 100644", "--- a/gone.ts", "+++ /dev/null", "@@ -1 +0,0 @@", "-x", "",
    ].join("\n"));
    expect(scopeDiff(raw, new Set(["p/x.sql", "q/y.ts", "p/gone.ts"]), "")).toBe(raw);
  });
});
