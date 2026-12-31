import { describe, expect, it } from "vitest";
import { unspecified, type Card, type CardSpec } from "../src/index.js";

/**
 * What the product does and no use case names (dec. 366): it says something is missing only when it is certain, and
 * a test another feature already uses, or something said to be technical, is not missing.
 */
const step = (evidence: string) => ({ evidence, symbol: evidence, level: 0, depth: 1, from: null, layer: "entry", touches: [] });
const rule = (id: string, x: Partial<CardSpec>): CardSpec => ({ id, text: id, type: "business", status: "proposed", files: [], tests: [], broken: [], ...x });
const card = (id: string, x: Record<string, unknown>): Card => ({ id, code: [`repo-a:src/${id}`], specs: [], tests: [], walks: [], screens: [], cases: [], ...x }) as unknown as Card;
const walk = (endpoint: string, ...ev: string[]) => ({ endpoint, steps: ev.map(step) });
const ctl = "repo-a:src/pay/ctl.ts";

describe("what no use case names", () => {
  const T = "repo-a:src/pay/pay.test.ts";
  const tests = [{ file: T, by: "location", covers: [ctl], cases: [{ name: "charges", line: 1 }, { name: "logs", line: 5, group: "when it fails" }, { name: "sends", line: 9 }, { name: "loose", line: 12 }] }];

  it("a test is loose only if no rule names it here or in another feature, and nobody said it is technical", () => {
    const u = unspecified([
      card("pay", { tests, specs: [rule("once", { tests: [{ file: T, case: "charges", line: 1 }] })], technical: [{ ref: `${T}::when it fails › logs`, why: "a log" }, { ref: `${T}::gone`, why: "x" }] }),
      card("mail", { specs: [rule("send", { tests: [{ file: T, case: "sends", line: 9 }] })] }),
    ]).get("pay")!;
    expect(u.tests.map((t) => t.case)).toEqual(["loose"]);
    expect(u.elsewhere).toEqual([{ file: T, case: "sends", line: 9, feature: "mail", rule: "send" }]);
    expect(u.technicalLost).toEqual([`${T}::gone`]);
  });

  it("an endpoint is named when a rule falls in one of its methods, right above it, or on its route", () => {
    const walks = [walk("in", `${ctl}#L10`), walk("above", `${ctl}#L30`), walk("route", `${ctl}#L50`), walk("none", `${ctl}#L70`), walk("technical", `${ctl}#L90`)];
    const files = [`${ctl}#L14`, `${ctl}#L28`, "repo-a:src/routes.ts#L3"];
    const u = unspecified([card("pay", { walks, tests, specs: [rule("r", { files })], technical: [{ ref: "technical", why: "health" }] })], (id) => (id === "route" ? "repo-a:src/routes.ts#L3" : null)).get("pay")!;
    expect(u.entries).toEqual([{ id: "none", kind: "endpoint", evidence: `${ctl}#L70`, tests: [T] }]);
    expect(u.technicalLost).toEqual([]);
  });

  it("in doubt it is not missing: the whole file, or a line above every method when no rule points at one", () => {
    const walks = [walk("a", `${ctl}#L20`), walk("b", `${ctl}#L40`)];
    const missing = (files: string[]) => unspecified([card("pay", { walks, specs: [rule("r", { files })] })]).get("pay")!.entries.map((e) => e.id);
    expect(missing([ctl])).toEqual([]);
    expect(missing([`${ctl}#L2`])).toEqual([]);
    expect(missing([`${ctl}#L2`, `${ctl}#L22`])).toEqual(["b"]);
  });

  it("what could not be read whole is told apart, and a screen counts by all it is made of", () => {
    const screen = (id: string, reaches?: string[]) => ({ id, component: `repo-a:src/pay/${id}.tsx#X`, walk: { steps: [] }, ...(reaches ? { reaches } : {}) });
    const specs = [rule("r", { files: ["repo-a:src/pay/form.tsx#L3"] })];
    const u = unspecified([card("pay", { specs, walks: [walk("unknown"), { ...walk("cut", `${ctl}#L1`), truncated: true }], screens: [screen("with", ["repo-a:src/pay/with.tsx", "repo-a:src/pay/form.tsx"]), screen("without", ["repo-a:src/pay/without.tsx"])] })]).get("pay")!;
    expect(u.unread).toEqual(["unknown", "cut"]);
    expect(u.entries).toEqual([{ id: "without", kind: "screen", evidence: "repo-a:src/pay/without.tsx", tests: [] }]);
    expect(u.recompile).toBe(false);
    // A card compiled before this existed: it is not said that something is missing without knowing.
    const old = unspecified([card("pay", { specs, screens: [screen("without")], tests: [{ ...tests[0], covers: undefined }], walks: [walk("none", `${ctl}#L70`)] })]).get("pay")!;
    expect(old.recompile).toBe(true);
    expect(old.entries).toEqual([{ id: "none", kind: "endpoint", evidence: `${ctl}#L70`, tests: null }]);
  });
});
