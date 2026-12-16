import { describe, expect, it } from "vitest";
import { joinTwins, scopeDiff, splitByPrefix } from "../../src/changes/parts.js";
import type { ChangeCase } from "../../src/changes/types.js";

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

describe("the same use case in two brains", () => {
  const rule = (id: string, text: string, file: string) => ({ id, text, type: "business", how: "changed" as const, files: [file], code: [], tests: [], missing: true });
  const one = (id: string, name: string, how: "changed" | "reached", rules: ReturnType<typeof rule>[]): ChangeCase => ({ id, name, who: null, feature: { id: id.split("|")[0]!, name: "Orders" }, how, rules, unaffected: 1, files: [`${id[0]}.ts`], coverage: { covered: 1, total: 2 } });
  it("is one case, with the rules of both and each file saying its brain", () => {
    const j = joinTwins([
      one("app/feat-orders|approve", "Approve", "reached", [rule("notify", "the list refreshes", "repo-app:a.ts#L1")]),
      one("server/feat-orders|approve", "Approve", "changed", [rule("notify", "the customer gets an e-mail", "repo-server:b.ts#L2")]),
    ]);
    expect(j).toHaveLength(1);
    expect(j[0]).toMatchObject({ id: "server/feat-orders|approve", how: "changed", twins: ["app/feat-orders"], unaffected: 2, files: ["a.ts", "s.ts"], coverage: { covered: 2, total: 4 } });
    expect(j[0]!.rules.map((r) => [r.id, r.files])).toEqual([["notify", ["server/repo-server:b.ts#L2"]], ["app/notify", ["app/repo-app:a.ts#L1"]]]);
    // Its test is asked for where the rule is written.
    expect(j[0]!.rules.map((r) => r.source)).toEqual([undefined, { feature: "app/feat-orders", id: "notify" }]);
  });
  it("another name, another id or the same brain is another case", () => {
    const xs = [one("app/feat-a|x", "X", "changed", []), one("server/feat-a|x", "Y", "changed", []), one("server/feat-b|x", "X", "changed", []), one("app/feat-c|", "", "changed", [])];
    expect(joinTwins(xs)).toEqual(xs);
  });
});
