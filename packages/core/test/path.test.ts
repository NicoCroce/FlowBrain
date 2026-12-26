import { describe, expect, it } from "vitest";
import { createCodeIndex, createContext, pathBetween, QueryError, type Graph, type GraphEdge, type GraphNode } from "../src/index.js";

/** How two pieces are related (dec. 395). */
const R = "repo-api";
const node = (id: string, type: GraphNode["type"], attributes: Record<string, unknown> = {}): GraphNode => ({ updated: null, aliases: [], attributes, status: "active", id, name: id.replace(/^\w+-/, ""), origin: "parser", page: null, summary: null, technology: [], type, verified: null });
const edge = (from: string, verb: GraphEdge["verb"], to: string, line: number, origin: GraphEdge["origin"] = "parser"): GraphEdge => ({ from, verb, to, evidence: `${R}:src/a.ts#L${line}`, origin, confidence: origin === "parser" ? 0.9 : 0.7, status: "active", data: null, endpoint: null });
const ep = (path: string, line: number) => node(`svc-api:GET:${path}`, "endpoint", { method: "GET", path, evidence: `${R}:src/a.ts#L${line}` });

/** One function every ten lines: `x` starts at its position. `calls`: from, to, and what is special about the call. */
const names = ["list", "read", "save", "retry", "log", "other", "alone", "guess", "implA", "implB", "publish", "worker", "token"];
const at = (n: string) => names.indexOf(n) * 10 + 1;
type Call = [from: string, to: string, extra?: Record<string, unknown>];
const calls: Call[] = [["list", "read"], ["list", "log"], ["list", "retry", { onFailure: true }], ["retry", "save"], ["other", "log"], ["other", "read"], ["guess", "implA", { dispatch: { by: "?", abstract: "X.run", candidates: 2, call: "x.run" } }], ["guess", "implB", { dispatch: { by: "?", abstract: "X.run", candidates: 2, call: "x.run" } }], ["publish", "worker", { via: "queue-mail" }]];
const touches: Array<[string, string, string, string?]> = [["read", "reads_from", "table-orders"], ["save", "writes_to", "table-orders"], ["implA", "writes_to", "table-audit", "extractor"], ["alone", "reads_from", "table-alone"], ["publish", "publishes_to", "queue-mail"], ["worker", "consumes_from", "queue-mail"], ["token", "reads_from", "table-orders"]];
const graph: Graph = {
  version: 2,
  nodes: [node("svc-api", "svc"), node(R, "repo"), ...["orders", "audit", "alone"].map((t) => node(`table-${t}`, "table")), node("queue-mail", "queue"), ep("/orders", at("list")), ep("/{token}", at("token"))],
  edges: [edge("svc-api", "contains", "svc-api:GET:/orders", 1), edge("svc-api:GET:/orders", "reads_from", "table-orders", at("read") + 2), edge("svc-api", "reads_from", "table-alone", at("alone") + 2)],
};
const file = {
  path: "src/a.ts",
  symbols: names.map((name) => ({ name, type: "function", line: at(name), end: at(name) + 8 })),
  imports: [],
  invokes: calls.map(([from, symbol, extra]) => ({ from, file: "src/a.ts", symbol, line: at(from) + 1, ...extra })),
  unresolved: [{ from: "alone", line: at("alone") + 3, call: "db.any" }],
};
const extraction = { repo: R, accesses: touches.map(([from, verb, to, origin]) => ({ from: "svc-api", verb, to, endpoint: null, evidence: `${R}:src/a.ts#L${at(from) + 2}`, origin: origin ?? "parser" })) };
const ctx = createContext(graph, [], new Map(), createCodeIndex(graph, [], [JSON.stringify({ repo: R, files: [file] })], [JSON.stringify(extraction)]));

interface Way { direction: string; reads: string; length: number; meetsAt?: string; weakest: { confidence: number; hop: string }; hops?: Array<Record<string, unknown>>; otherPathsThisLong?: number; alsoMeetAt?: { total: number } }
const path = (from: string, to: string) => pathBetween([{ name: null, ctx }], [], { from, to }) as unknown as { connected: boolean; from: { matched: string[] }; paths: Way[]; notices: string[]; unreadCalls?: Array<{ call: string }> };

describe("path between two pieces", () => {
  it("goes method by method, with the line of each hop, and not through what the graph sums up of the endpoint", () => {
    const [p] = path("GET /orders", "table-orders").paths;
    expect(p!.reads).toBe("svc-api:GET:/orders is served by list, which calls read, which reads table-orders");
    expect(p!.hops!.map((h) => h["ev"])).toEqual([`${R}:src/a.ts#L1`, `${R}:src/a.ts#L2`, `${R}:src/a.ts#L${at("read") + 2}`]);
    expect(p!.weakest.confidence).toBe(0.9);
  });

  it("a table that is read, and written only when something fails: both, and the second one says so", () => {
    const r = path("GET /orders", "table-orders");
    expect(r.paths.map((p) => p.hops!.at(-1)!["verb"])).toEqual(["reads_from", "writes_to"]);
    expect(r.paths[1]!.hops!.filter((h) => h["onFailure"]).map((h) => h["to"])).toEqual([`retry @ ${R}:src/a.ts#L${at("retry")}`]);
    expect(r.notices.some((n) => n.startsWith("`onFailure`"))).toBe(true);
  });

  it("in whichever order they are asked, it says which one reaches the other", () => {
    expect(path("table-orders", "list").paths[0]).toMatchObject({ direction: "to_from", length: 2 });
    expect(path("list", "table-orders").paths[0]).toMatchObject({ direction: "from_to", length: 2 });
  });

  it("neither reaches the other: where they meet, a table before a helper they share, and what uses both", () => {
    const r = path("list", "other");
    expect(r.connected).toBe(false);
    expect(r.paths[0]).toMatchObject({ direction: "both_reach", meetsAt: "table-orders" });
    const up = path("log", "read").paths.find((p) => p.direction === "reached_by")!;
    expect(up.meetsAt).toMatch(/^(list|other) @/);
    expect(up.alsoMeetAt!.total).toBeGreaterThan(0);
  });

  it("a queue joins the one that publishes with the one that consumes", () => {
    expect(path("publish", "worker").paths[0]).toMatchObject({ length: 1, hops: [{ via: "event or queue queue-mail" }] });
    expect(path("queue-mail", "worker").paths[0]!.reads).toBe("queue-mail delivers to worker");
  });

  it("an implementation it could not choose is told as such, and it is the weakest hop", () => {
    const [p] = path("guess", "table-audit").paths;
    expect(p!.weakest).toEqual({ confidence: 0.5, hop: "guess → implA" });
    expect(p!.hops!.map((h) => [h["oneOf"], h["origin"]])).toEqual([[2, undefined], [undefined, "extractor"]]);
  });

  it("with nothing between them it says so, with the calls it could not read; belonging to the same service is not a relation", () => {
    const r = path("alone", "table-orders");
    expect(r).toMatchObject({ connected: false, paths: [], unreadCalls: [{ call: "db.any" }] });
    expect(r.notices[0]).toBe("nothing in the index joins these two pieces");
  });

  it("what is only known of a whole piece comes last, and marked", () => {
    expect(path("svc-api", "table-alone").paths[0]).toMatchObject({ length: 1, hops: [{ wholePiece: true }] });
  });

  it("a route written as asked is better than one that matches through a parameter", () => {
    expect(path("/orders", "table-orders").from.matched).toEqual(["svc-api:GET:/orders"]);
    expect(path("GET /orders", "table-orders").from.matched).toEqual(["svc-api:GET:/orders"]);
    expect(path("/abc", "table-orders").from.matched).toEqual(["svc-api:GET:/{token}"]);
  });

  it("an unknown piece and the same piece twice are errors with their reason", () => {
    expect(() => path("lis", "table-orders")).toThrow(/could not resolve the piece: lis \(list, publish\?\)/);
    expect(() => path("src/a.ts", "list")).toThrow(QueryError);
  });
});
