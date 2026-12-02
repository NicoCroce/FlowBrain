import { describe, expect, it } from "vitest";
import { createContext, createCodeIndex, whoCalls, risk, type Graph, type GraphNode } from "../src/index.js";

/** H3 (dec. 301): code the framework invokes, with no visible caller: never "nobody calls it" silently nor "low" risk. */
const R = "repo-api";
const node = (id: string, type: GraphNode["type"], attributes: Record<string, unknown> = {}): GraphNode => ({ updated: null, aliases: [], attributes: attributes, status: "active", id, name: id, origin: "parser", page: null, summary: null, technology: [], type: type, verified: null });
const graph: Graph = { version: 2, nodes: [node("svc-api", "svc"), node(`repo-api`, "repo")], edges: [] };
const files = JSON.stringify({
  repo: R,
  files: [
    { path: "src/suscriptor.ts", symbols: [{ name: "AlCrearPedido", type: "class", line: 1, end: 10 }, { name: "AlCrearPedido.handle", type: "method", line: 2, end: 9 }], imports: [], invokes: [{ from: "AlCrearPedido.handle", file: "src/util.ts", symbol: "formatear", line: 4 }] },
    { path: "src/util.ts", symbols: [{ name: "formatear", type: "function", line: 1, end: 5 }], imports: [], invokes: [] },
  ],
});
const ctx = createContext(graph, [], new Map(), createCodeIndex(graph, [], [files], []));

describe("no known caller", () => {
  it("who_calls says so with a notice, instead of a mute empty list", () => {
    const r = whoCalls(ctx, { symbol: "AlCrearPedido.handle" }) as { calls: unknown[]; noKnownCaller?: true; notices: string[] };
    expect(r.calls).toEqual([]);
    expect(r.noKnownCaller).toBe(true);
    expect(r.notices[0]).toMatch(/^no known caller for AlCrearPedido\.handle: .*framework invokes it.*dead code$/);
    // What does have a caller carries no notice.
    const u = whoCalls(ctx, { symbol: "formatear" }) as { noKnownCaller?: true; notices: string[] };
    expect(u.noKnownCaller).toBeUndefined();
    expect(u.notices.some((a) => a.startsWith("no known caller"))).toBe(false);
  });

  it("risk: changing it is never \"low\" just because nobody is seen above", () => {
    const r = risk(ctx, { files: ["src/suscriptor.ts"], repo: R }) as { level: string; reasons: string[]; noKnownCaller?: string[]; notices: string[] };
    expect(r.level).toBe("medium");
    expect(r.reasons).toContain("1 changed function has no known caller (code the framework invokes, or dead code): its reach is unknown");
    expect(r.noKnownCaller).toEqual(["AlCrearPedido.handle @ repo-api:src/suscriptor.ts#L2"]);
    expect(r.notices.some((a) => a.startsWith("no known caller for AlCrearPedido.handle"))).toBe(true);
  });
});
