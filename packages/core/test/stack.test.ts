import { describe, expect, it } from "vitest";
import { createWalker, traceWalks, flowNetwork, traceability, traceView, type FileStructure, type Graph, type Step } from "../src/index.js";
import { computeWithStack, walkWithStack } from "../src/stack.js";

/** H11 (dec. 300): a chain of thousands of methods does not overflow the stack in the walk or in the traceability view. */
const N = 6000;

describe("walks without recursion", () => {
  it("the explicit stack visits in the same order as recursion", () => {
    const children: Record<string, string[]> = { a: ["b", "c"], b: ["d"], c: [], d: [] };
    const recursive: string[] = [];
    const rec = (x: string): void => {
      recursive.push(`in ${x}`);
      for (const h of children[x]!) rec(h);
      recursive.push(`out ${x}`);
    };
    rec("a");
    const withStack: string[] = [];
    walkWithStack(function* (x: string): Generator<[string], void, void> {
      withStack.push(`in ${x}`);
      for (const h of children[x]!) yield [h];
      withStack.push(`out ${x}`);
    }, "a");
    expect(withStack).toEqual(recursive);
    // With a return value: the height of the tree.
    expect(computeWithStack(function* (x: string): Generator<[string], number, number> {
      let m = 0;
      for (const h of children[x]!) m = Math.max(m, yield [h]);
      return m + 1;
    }, "a")).toBe(3);
    const long: Record<number, number[]> = {};
    for (let i = 0; i < N; i++) long[i] = i + 1 < N ? [i + 1] : [];
    expect(computeWithStack(function* (x: number): Generator<[number], number, number> {
      let m = 0;
      for (const h of long[x]!) m = Math.max(m, yield [h]);
      return m + 1;
    }, 0)).toBe(N);
  });

  it(`a chain of ${N} methods: the walk reaches the table at the end`, () => {
    const symbols = Array.from({ length: N }, (_, i) => ({ name: `f${i}`, type: "function", line: i * 3 + 1, end: i * 3 + 3 }));
    const invokes = Array.from({ length: N - 1 }, (_, i) => ({ from: `f${i}`, file: "src/cadena.ts", symbol: `f${i + 1}`, line: i * 3 + 2 }));
    const structure = new Map<string, FileStructure>([["repo-x:src/cadena.ts", { symbols: symbols, imports: [], invokes: invokes } as unknown as FileStructure]]);
    const graph: Graph = { version: 2, nodes: [], edges: [] };
    const edges = [{ from: "svc-x", verb: "reads_from", to: "table-final", endpoint: null, evidence: `repo-x:src/cadena.ts#L${(N - 1) * 3 + 2}` }];
    const r = createWalker(graph, structure, edges as never).fromSymbol("repo-x:src/cadena.ts", "f0");
    expect(r.truncated).toBe(false);
    expect(r.steps.at(-1)).toMatchObject({ symbol: `f${N - 1}`, depth: N - 1, touches: [{ verb: "reads_from", to: "table-final" }] });
  }, 20_000); // It checks the stack, not the speed: Node 20 on the CI takes 3 to 5 s, at the edge of the default limit.

  it(`a chain of ${N} methods: traceability and its view are built`, () => {
    const ev = (i: number) => `repo-api:src/m${i}.ts#L1`;
    const steps: Step[] = Array.from({ length: N }, (_, i) => ({ symbol: `M${i}.run`, evidence: ev(i), layer: "logic", level: i, from: i ? `M${i - 1}.run` : null, touches: i === N - 1 ? [{ verb: "reads_from", to: "table-a", endpoint: null }] : [] }));
    const cards = [{ id: "feat-x", walks: [{ endpoint: "svc-api:GET:/x", steps: steps }] }];
    const network = flowNetwork({ nodes: [{ id: "svc-api", type: "svc" }, { id: "svc-api:GET:/x", type: "endpoint" }, { id: "table-a", type: "table" }], edges: [], cards: cards } as never);
    const t = traceability(network, "svc-api:GET:/x")!;
    expect(t.nodes.some((n) => n.id === "table-a")).toBe(true);
    const v = traceView(t, traceWalks(cards as never));
    // All the methods reach data: none is left hidden as "leads to nothing".
    expect(Object.values(v.hidden).filter((x) => x === "u")).toEqual([]);
  });
});
