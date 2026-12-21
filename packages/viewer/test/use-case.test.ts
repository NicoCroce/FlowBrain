import { describe, expect, it } from "vitest";
import { FLOW_NETWORK_JS, TRACEABILITY_JS } from "@flowbrain/core";
import { CASE_CSS, CASE_JS } from "../src/viewer-case.js";

/** The card of a use case, with the real network: "pay" is met by `charge`, which only POST /pay runs; GET /list is another path. */
function mount() {
  const { flowNetwork, traceability } = new Function(`${FLOW_NETWORK_JS}\n${TRACEABILITY_JS}\nreturn { flowNetwork: flowNetwork, traceability: traceability };`)() as { flowNetwork(d: object): { type: Record<string, string> }; traceability(n: object, id: string): { nodes: { id: string; type: string }[]; edges: object[] } };
  const nodes = [{ id: "svc:POST:/pay", t: "endpoint", n: "POST /pay" }, { id: "svc:GET:/list", t: "endpoint", n: "GET /list" }, ...["a", "b", "c"].map((x) => ({ id: `svc:GET:/${x}`, t: "endpoint", n: `GET /${x}` })), { id: "table-pay", t: "table", n: "Payments" }, { id: "table-x", t: "table", n: "Other" }, { id: "repo:a.ts", t: "file", n: "a.ts" }, { id: "feat-a", t: "feat", n: "Pay" }];
  const step = (symbol: string, line: number, level: number, to?: string) => ({ symbol, evidence: `repo:a.ts#L${line}`, level, depth: level + 1, layer: "logic", from: null, touches: to ? [{ to, verb: "writes_to", endpoint: null }] : [] });
  const card = { id: "feat-a", code: ["repo:a.ts"], walks: [{ endpoint: "svc:POST:/pay", steps: [step("charge", 10, 0, "table-pay"), step("session", 40, 1)] }, { endpoint: "svc:GET:/list", steps: [step("list", 30, 0, "table-x"), step("session", 40, 1)] }, ...["a", "b", "c"].map((x) => ({ endpoint: `svc:GET:/${x}`, steps: [step("session", 40, 0)] }))], screens: [] };
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
  const net = flowNetwork({ multi: false, nodes: nodes.map((n) => ({ id: n.id, type: n.t, c: 0, name: n.n })), edges: [], cards: [card] });
  const SIMS = [["charge", 10], ["fee", 20], ["list", 30], ["session", 40]].map(([n, l], i) => ({ id: `repo:a.ts#${n}`, n, t: "function", to: "repo:a.ts", l, i }));
  const rule = (text: string, line: number, tests: object[]) => ({ e: { text, files: [`repo:a.ts#L${line}`], tests }, f: card, state: tests.length ? ["ok", "With a test"] : ["missing", "Untested"] });
  const useCase = { k: "feat-a|pay", name: "Pay the cart", who: "Client", cls: "missing", txt: "Untested", problems: [], feature: "feat-a", featureName: "Pay", brains: [""], rules: [rule("It charges once.", 12, [{ file: "repo:a.test.ts", case: "charges", line: 3 }]), rule("The fee is 2 %.", 21, []), rule("It asks for a session.", 41, [])] };
  const root = { innerHTML: "" }, drawn: string[] = [], reached: string[][] = [], shown: string[][] = [];
  const window: Record<string, unknown> = {
    specsBrain: { useCase: (k: string) => (k === useCase.k ? useCase : null), mount: (_: object, f: string, k: string) => shown.push([f, k]) },
    productBrain: { walks: (f: { walks: { endpoint: string }[] }) => `<details>${f.walks[0]!.endpoint}</details>` },
    // `fee` is in no walk: only `charge` calls it.
    pieceBrain: { index: { SIMS, simsOfFile: { "repo:a.ts": [0, 1, 2, 3] }, call: { 1: [{ o: 0 }] } }, tabs: (_: string, on: string) => `<nav>${on}</nav>`, trace: () => "<div></div>", draw: (id: string) => drawn.push(id), impactOf: (_id: string, _n: string, ids: string[]) => { reached.push(ids); return ""; } },
  };
  const traceOf = (id: string) => { const own = (window["caseBrain"] as { network(i: string, n: object): object | null }).network(id, net); return own ? traceability(own, id) : null; };
  window["viewerBrain"] = { D: { nodes, features: [card], brains: [] }, byId, esc: String, typeName: (t: string) => t, traceOf };
  new Function("window", "document", CASE_JS)(window, { getElementById: () => root });
  return { drawn, reached, shown, show: (tab?: string, k = useCase.k) => { (window["caseBrain"] as { show(k: string, t?: string): void }).show(k, tab); return root.innerHTML; } };
}

describe("the card of a use case", () => {
  it("the summary has its rules and only what the case goes through", () => {
    const p = mount().show();
    expect(p).toContain("Pay the cart");
    expect(p).toContain("2. The fee is 2 %.");
    expect(p).toContain("POST /pay");
    expect(p).toContain("Payments");
    // Every endpoint asks for the session, and one rule names it: the others are still not part of the case.
    for (const no of ["GET /list", "GET /a", "Other"]) expect(p).not.toContain(no);
  });

  it("the code says which rule each symbol meets, and runs only the endpoints of the case", () => {
    const p = mount().show("code");
    expect(p).toMatch(/>fee<\/a>[\s\S]*Rule 2: The fee is 2 %\./);
    expect(p).toContain("<details>svc:POST:/pay</details>");
    expect(p).not.toContain("svc:GET:/list");
  });

  it("the tests show the case as Specifications does, there, and each test with what it verifies", () => {
    const v = mount(), p = v.show("tests");
    expect(v.shown).toEqual([["feat-a", "feat-a|pay"]]);
    expect(p).not.toContain("#/specs");
    expect(p).toContain("Verifies rule 1: It charges once.");
  });

  it("the trace and the impact start from all of its code; an unknown case says so", () => {
    const v = mount();
    v.show("trace");
    expect(v.drawn).toEqual(["case:feat-a|pay"]);
    v.show("impact");
    expect(v.reached).toEqual([["repo:a.ts#charge", "repo:a.ts#fee", "repo:a.ts#session"]]);
    expect(v.show("", "feat-a|nope")).toContain("There's no use case");
  });

  it("is plain JavaScript that asks nothing from the network", () => {
    for (const s of [CASE_JS, CASE_CSS]) { expect(s).not.toContain("`"); expect(s).not.toContain("${"); expect(s).not.toMatch(/https?:\/\//); }
  });
});
