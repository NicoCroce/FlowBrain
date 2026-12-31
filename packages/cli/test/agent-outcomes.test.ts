import { describe, expect, it } from "vitest";
import { pendingClosing, batchOutcomes, batchItems, driftBatchRequest, fidelityBatchRequest, pagesBatchRequest, agentPending, agentExplained, type Job } from "../src/agent.js";

/**
 * The outcome of each item of a batch (dec. 235): the same for all types. What was resolved says what changed; what
 * was not says why (what the server measured and, if it said so, what the agent said in its `flowbrain-pending` block).
 */
const base = (p: Partial<Job>): Job => ({ id: "t", type: "test", label: "", request: "", brains: ["c"], status: "finished", created: 0, steps: [], changes: [], ...p });
const pending = (xs: Array<{ ref: string; reason: string }>) => "Done.\n```flowbrain-pending\n" + JSON.stringify(xs) + "\n```\n";

describe("agentPending", () => {
  it("reads the last block, without backticks or a line in the ref", () => {
    const m = agentPending("```flowbrain-pending\n[{\"ref\":\"viejo\",\"reason\":\"x\"}]\n```\n" + pending([{ ref: "`repo-a:src/x.ts#L4`", reason: "No route for it" }, { ref: "", reason: "y" }]));
    expect([...m]).toEqual([["repo-a:src/x.ts", "No route for it"]]);
  });
  it("without a block or with a broken block, there are no reasons", () => {
    expect(agentPending(undefined).size).toBe(0);
    expect(agentPending("```flowbrain-pending\nno es json\n```").size).toBe(0);
  });
});

describe("batchOutcomes", () => {
  it("test: the result and its tests, or why it did not come back", () => {
    const t = base({
      type: "test",
      rules: [{ brain: "c", feature: "feat-a", rule: "r1" }, { brain: "c", feature: "feat-a", rule: "r2" }],
      results: [{ brain: "c", feature: "feat-a", rule: "r1", result: "a", tests: ["repo-a:t.test.ts::ok"] }],
      noResult: [{ brain: "c", feature: "feat-a", rule: "r2", reason: "the agent did not return a valid outcome for this rule" }],
    });
    expect(batchOutcomes(t)).toEqual([
      { item: t.rules![0], resolved: true, change: { result: "a", tests: ["repo-a:t.test.ts::ok"] } },
      { item: t.rules![1], resolved: false, reason: { code: "no_response", detail: "the agent did not return a valid outcome for this rule" } },
    ]);
  });
  it("fidelity: the score before and now; what remains, with the agent's reason", () => {
    const a = { brain: "c", file: "repo-a:src/a.ts" }, b = { brain: "c", file: "repo-a:src/b.ts" };
    const t = base({ type: "fidelity", files: [a, b], completed: [{ ...a, score: 100 }], pending: [{ ...b, score: 60 }], result: pending([{ ref: "repo-a:src/b.ts", reason: "The URL is built at runtime" }]) });
    expect(batchOutcomes(t, new Map([["c|repo-a:src/a.ts", 40]]))).toEqual([
      { item: a, resolved: true, change: { score: { before: 40, after: 100 } } },
      { item: b, resolved: false, reason: { code: "follows", agent: "The URL is built at runtime" } },
    ]);
  });
  it("fidelity: what the agent explained goes with each file, resolved or not (dec. 374)", () => {
    const a = { brain: "c", file: "repo-a:src/a.ts" }, b = { brain: "c", file: "repo-a:src/b.ts" };
    const result = "```flowbrain-explained\n" + JSON.stringify([
      { ref: "`repo-a:src/a.ts`", what: "Uploads images", did: "Declared the route", needs: "" },
      { ref: "repo-a:src/b.ts", what: "Resets the password", needs: "Which system is PORTAL?", external: "The portal" },
      { ref: "repo-a:src/c.ts" }, null,
    ]) + "\n```";
    const ds = batchOutcomes(base({ type: "fidelity", files: [a, b], completed: [{ ...a, score: 100 }], pending: [{ ...b, score: 60 }], result }));
    expect(ds.map((d) => d.explained)).toEqual([{ what: "Uploads images", did: "Declared the route" }, { what: "Resets the password", needs: "Which system is PORTAL?", external: "The portal" }]);
    expect(agentExplained("```flowbrain-explained\nnot json\n```").size).toBe(0);
  });
  it("drift: fixed or still there, recognized by its location", () => {
    const p1 = { brain: "c", class: "noEndpoint" as const, ev: "repo-a:src/api.ts#L3", call: "GET /x", what: "nobody serves it" };
    const p2 = { ...p1, ev: "repo-a:src/api.ts#L9", call: "GET /y" };
    const t = base({ type: "drift", problems: [p1, p2], fixed: [p1], persist: [p2], result: pending([{ ref: "repo-a:src/api.ts#L9", reason: "The backend is not in any brain" }]) });
    const ds = batchOutcomes(t);
    expect(ds.map((d) => [d.resolved, d.change ?? d.reason])).toEqual([[true, { fixed: true }], [false, { code: "follows", agent: "The backend is not in any brain" }]]);
  });
  it("pages: the page or draft left; a cancelled or failed batch says so", () => {
    const x = { brain: "c", feature: "feat-a" }, y = { brain: "c", feature: "feat-b", case: "uc-1" };
    expect(batchOutcomes(base({ type: "fix", items: [x, y], resolved: [x], remain: [y], result: pending([{ ref: "feat-b/uc-1", reason: "The use case contradicts the code" }]) })).map((d) => d.change ?? d.reason))
      .toEqual([{ page: "feat-a" }, { code: "follows", agent: "The use case contradicts the code" }]);
    expect(batchOutcomes(base({ type: "feature", items: [x, { brain: "c", feature: "" }], resolved: [x, { brain: "c", feature: "" }] })).map((d) => d.change))
      .toEqual([{ draft: "_drafts/product/feat-a.md" }, { draft: "_drafts/product/" }]);
    expect(batchOutcomes(base({ type: "draft", items: [{ brain: "c", feature: "feat-a", draft: "_drafts/product/feat-a.md" }], resolved: [{ brain: "c", feature: "feat-a", draft: "_drafts/product/feat-a.md" }] }))[0]!.change)
      .toEqual({ draft: "_drafts/product/feat-a.md" });
    expect(batchOutcomes(base({ type: "write", status: "cancelled", items: [x], remain: [x] }))[0]!.reason).toEqual({ code: "cancelled" });
    expect(batchOutcomes(base({ type: "group", error: "c does not compile: bad yaml", items: [x], remain: [x] }))[0]!.reason).toEqual({ code: "failure", detail: "c does not compile: bad yaml" });
  });
  it("each type lists its items in its own field", () => {
    expect(batchItems(base({ type: "assign", files: [{ brain: "c", file: "a" }] }))).toHaveLength(1);
    expect(batchItems(base({ type: "drift" }))).toEqual([]);
  });
});

describe("each batch's request asks for the flowbrain-pending block", () => {
  it("in all the types that are not tests, in English", () => {
    expect(pendingClosing("the file")).toMatch(/^If you could not resolve some of them, end your answer with a ```flowbrain-pending block/);
    expect(driftBatchRequest([{ brain: "c", class: "noEndpoint", ev: "repo-a:x.ts#L1", call: "GET /x", what: "q" }], "repo-a", "c", 1, 1)).toContain("flowbrain-pending");
    expect(fidelityBatchRequest([{ brain: "c", file: "repo-a:x.ts", score: 50, tasks: [{ signal: "calls", what: "q", lines: [1] }] }], "repo-a", "c", 1, 1)).toContain("flowbrain-pending");
    for (const type of ["group", "write", "fix", "feature", "draft"] as const) expect(pagesBatchRequest(type, [{ brain: "c", feature: "feat-a", line: "- feat-a" }], 1, 1)).toContain("flowbrain-pending");
  });
});
