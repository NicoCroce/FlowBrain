import { describe, expect, it } from "vitest";
import type { Crossing, Graph, GraphEdge, GraphNode } from "@flowbrain/core";
import { brainsData, GRAPH3D_JS, renderBrainsViewer } from "../src/index.js";

const node = (id: string, kind: GraphNode["type"], attributes: Record<string, unknown> = {}): GraphNode => ({ updated: null, aliases: [], attributes: attributes, status: "active", id, name: id, origin: "parser", page: null, summary: null, technology: [], type: kind, verified: null });
const edge = (sinceValue: string, verb: GraphEdge["verb"], to: string): GraphEdge => ({ confidence: 0.9, data: null, from: sinceValue, endpoint: null, status: "active", evidence: null, to: to, origin: "parser", verb: verb });
const front: Graph = { version: 1, nodes: [node("repo-shop", "repo"), node("svc-web", "svc"), node("svc-web:/orders", "screen", { path: "/orders" })], edges: [edge("svc-web", "lives_in", "repo-shop")] };
const back: Graph = {
  version: 1,
  // Same repo id as in the other brain, on purpose.
  nodes: [node("repo-shop", "repo"), node("svc-api", "svc"), node("svc-api:GET:/orders", "endpoint", { method: "GET", path: "/orders" })],
  edges: [edge("svc-api", "lives_in", "repo-shop"), edge("svc-api", "contains", "svc-api:GET:/orders")],
};
const crossings: Crossing[] = [
  { from: { brain: "front", svc: "svc-web", evidence: "repo-shop:src/api.ts#L3", screens: [] }, toward: { brain: "back", endpoint: "svc-api:GET:/orders" }, declared: false },
  { from: { brain: "front", svc: "svc-web", evidence: "repo-shop:src/api.ts#L9", screens: [] }, toward: { brain: "back", endpoint: "svc-api:GET:/orders" }, declared: false },
  // This one comes from a hook a screen uses: the relation is the screen's, not the service's.
  { from: { brain: "front", svc: "svc-web", evidence: "repo-shop:src/hooks/useOrders.ts#L4", screens: ["svc-web:/orders"] }, toward: { brain: "back", endpoint: "svc-api:GET:/orders" }, declared: false },
];
const brains = [
  { name: "front", unreviewed: false, graph: front, features: [] },
  { name: "back", unreviewed: true, graph: back, features: [] },
];

describe("multi-brain viewer", () => {
  it("the tables left out of a brain go with their line, who uses one of that name and the queries that could not be read", () => {
    const table = (id: string, name: string) => ({ ...node(id, "table"), name });
    const uses: Graph = { ...back, nodes: [...back.nodes, table("table-club", "club"), table("table-alone", "alone")], edges: [...back.edges, edge("svc-api", "reads_from", "table-club")] };
    const leftOut = { tables: [{ table: "Club", evidence: "repo-shop:db.d.ts#L3" }, { table: "alone", evidence: "repo-shop:db.d.ts#L9" }], unread: ["repo-shop:src/q.ts#L4"] };
    const d = brainsData([{ ...brains[0]!, leftOut }, { ...brains[1]!, graph: uses }], [], []);
    expect(d.leftOut).toEqual([{ c: 0, unread: ["repo-shop:src/q.ts#L4"], tables: [["Club", "repo-shop:db.d.ts#L3", [1]], ["alone", "repo-shop:db.d.ts#L9", []]] }]);
    expect(brainsData(brains, [], []).leftOut).toEqual([]);
  });

  it("it joins the brains without mixing repeated ids, marks which brain each node is from and adds what crosses", () => {
    const d = brainsData(brains, crossings, []);
    expect(d.brains).toEqual([{ name: "front", unreviewed: false, nodes: 3 }, { name: "back", unreviewed: true, nodes: 3 }]);
    expect(d.nodes.map((n) => `${n.c} ${n.id}`)).toEqual(["0 front/repo-shop", "0 front/svc-web", "0 front/svc-web:/orders", "1 back/repo-shop", "1 back/svc-api", "1 back/svc-api:GET:/orders"]);
    // The technical card reads the node's attributes; the screens already come apart.
    expect(d.nodes.find((n) => n.id === "back/svc-api:GET:/orders")?.at).toEqual({ method: "GET", path: "/orders" });
    expect(d.nodes.find((n) => n.id === "front/svc-web:/orders")).not.toHaveProperty("at");
    // Two calls to the same endpoint are one relation between brains, with their times.
    expect(d.map3d.edges.filter((a) => a[0].startsWith("front/") && a[1].startsWith("back/"))).toEqual([["front/svc-web:/orders", "back/svc-api:GET:/orders", "calls", 1, 1], ["front/svc-web", "back/svc-api:GET:/orders", "calls", 2, 1]]);
    // No connection declares them: they are only probable. One confirmed call confirms its line and its jump.
    expect(d.unconfirmed).toEqual(["front/repo-shop:src/api.ts", "front/repo-shop:src/hooks/useOrders.ts", "front"].map((o) => `${o}\u0000back/svc-api:GET:/orders`).sort());
    const sure = brainsData(brains, crossings.map((c, i) => (i === 0 ? { ...c, declared: true } : c)), []);
    expect(sure.map3d.edges.find((a) => a[0] === "front/svc-web" && a[1].startsWith("back/"))).toEqual(["front/svc-web", "back/svc-api:GET:/orders", "calls", 2]);
    expect(sure.unconfirmed).toEqual(["front/repo-shop:src/hooks/useOrders.ts\u0000back/svc-api:GET:/orders"]);
    expect(d.edges.filter((e) => e.s === "front/svc-web" && e.h === "back/svc-api").map((e) => e.p)).toEqual(["back/svc-api:GET:/orders"]);
    // None of these files is a piece of the graph, so each line falls back to who makes the call.
    expect(d.map3d.noFile).toEqual(["front/svc-web", "front/svc-web:/orders"]);
    // Impact also crosses: changing the back end's endpoint reaches the front-end screen that calls it.
    expect(d.dependencies.filter((x) => x[2] === "calls" && x[0].startsWith("front/"))).toEqual([["front/svc-web:/orders", "back/svc-api:GET:/orders", "calls", 1]]);
    // Full traceability starts from the file only when that file is a piece of the graph.
    expect(d.fileCalls).toEqual([]);
    const withFile = { ...brains[0]!, graph: { ...front, nodes: [...front.nodes, node("repo-shop:src/api.ts", "file")] }, code: { files: [["repo-shop:src/api.ts", [["load", "function", 2], ["save", "function", 8]]]] as Array<[string, Array<[string, string, number]>]>, call: [], use: [], handler: [] } };
    expect(brainsData([withFile, brains[1]!], crossings, []).fileCalls.map((x) => [x.from.symbol, x.endpoint, x.ev])).toEqual([["load", "back/svc-api:GET:/orders", "repo-shop:src/api.ts#L3"], ["save", "back/svc-api:GET:/orders", "repo-shop:src/api.ts#L9"]]);
    // Without crossings (communication off) there are no relations between brains.
    expect(brainsData(brains, [], []).map3d.edges.filter((a) => a[0].startsWith("front/") && a[1].startsWith("back/"))).toEqual([]);
  });

  it("on the map the line to another brain leaves from the file where the call is written, front or back alike", () => {
    // The front has the hook's file as a piece; the plain client file is not in the graph. The back calls a third brain from a file of its own.
    const frontWithHook: Graph = { ...front, nodes: [...front.nodes, node("repo-shop:src/hooks/useOrders.ts", "file")] };
    const backWithClient: Graph = { ...back, nodes: [...back.nodes, node("repo-shop:src/stock/stock.client.ts", "file")] };
    const stock: Graph = { version: 1, nodes: [node("svc-stock", "svc"), node("svc-stock:GET:/stock", "endpoint", { method: "GET", path: "/stock" })], edges: [edge("svc-stock", "contains", "svc-stock:GET:/stock")] };
    const three = [{ ...brains[0]!, graph: frontWithHook }, { ...brains[1]!, graph: backWithClient }, { name: "stock", unreviewed: false, graph: stock, features: [] }];
    const backToBack: Crossing[] = [
      { from: { brain: "back", svc: "svc-api", evidence: "repo-shop:src/stock/stock.client.ts#L12", screens: [] }, toward: { brain: "stock", endpoint: "svc-stock:GET:/stock" }, declared: false },
      { from: { brain: "back", svc: "svc-api", evidence: "repo-shop:src/stock/stock.client.ts#L30", screens: [] }, toward: { brain: "stock", endpoint: "svc-stock:GET:/stock" }, declared: false },
    ];
    const d = brainsData(three, [...crossings, ...backToBack], []);
    const between = d.map3d.edges.filter((a) => a[0].split("/")[0] !== a[1].split("/")[0]);
    expect(between).toEqual([
      // Back to back: from the file, never from the service, with how many calls it writes.
      ["back/repo-shop:src/stock/stock.client.ts", "stock/svc-stock:GET:/stock", "calls", 2, 1],
      // Front: from the hook's file.
      ["front/repo-shop:src/hooks/useOrders.ts", "back/svc-api:GET:/orders", "calls", 1, 1],
      // A file that is not a piece of the graph: the line falls back to the service (there is no screen), and the map says so.
      ["front/svc-web", "back/svc-api:GET:/orders", "calls", 2, 1],
    ]);
    expect(d.map3d.noFile).toEqual(["front/svc-web"]);
    // The screen that reaches the call stays joined to the file, so the chain reads screen → file → endpoint.
    expect(d.map3d.edges).toContainEqual(["front/svc-web:/orders", "front/repo-shop:src/hooks/useOrders.ts", "walk", 1]);
    // Impact and the other screens keep reading who makes the call: the screen.
    expect(d.dependencies.filter((x) => x[2] === "calls" && x[0].startsWith("front/"))).toEqual([["front/svc-web:/orders", "back/svc-api:GET:/orders", "calls", 1]]);
    // The files a line leaves from stay on with their type switched off, and the card says why.
    for (const piece of ["CROSS_FILE", "NO_FILE", "showCrossFiles(); updateActive()", "stays on even with Files switched off", "queda prendido aunque Archivos esté apagado", "is not a piece of the graph"]) expect(GRAPH3D_JS).toContain(piece);
  });

  it("the page embeds the brains and the switches, and the map's code is valid JavaScript", () => {
    const html = renderBrainsViewer(brains, crossings, []);
    expect(html).toContain('"brains":[{"name":"front"');
    expect(html).toContain('id="m3-brains"');
    // The traces between brains travel in the data, and the card draws them in cascade.
    const trace = { screens: { "front/svc-web:/orders": { steps: [], endpoints: ["back/svc-api:GET:/orders"] } }, backs: {} };
    expect(renderBrainsViewer(brains, crossings, [], trace)).toContain('"cross":{"screens":{"front/svc-web:/orders"');
    expect(html).toContain('"cross":{"screens":{},"backs":{}}');
    expect(html).toContain("function rowsTrace");
    // The detail panel's edge is dragged to widen it.
    expect(html).toContain('id="m3-handle"');
    expect(html).toContain("var(--right, clamp(360px, 36%, 540px))");
    for (const piece of ["data-brain=", "data-focus-brain=", 'data-types="none"', "hiddenBrains", "data-all-item=", "data-tab-c=", "moveBrain", "m3-handle", "COLOR_C"]) expect(GRAPH3D_JS).toContain(piece);
    expect(() => new Function(GRAPH3D_JS)).not.toThrow();
    // The pieces with no relation are listed in the panel shown when nothing is chosen: the one of a single brain and the one of several.
    expect(GRAPH3D_JS.match(/\+ looseBox\(\) \+/g)).toHaveLength(2);
  });

  it("the 3D map speaks English by default and Spanish with the switch, and redoes its panels on changing language", () => {
    for (const pair of [['"Turn all on"', '"Prender todo"'], ['"What travels between brains"', '"Qué viaja entre cerebros"'], ['["Features", "Feature", "Funcionalidades", "Funcionalidad"]'], ['calls: "llama a"'], ['walk: "flow"', 'walk: "recorrido"']]) for (const t of pair) expect(GRAPH3D_JS).toContain(t);
    expect(GRAPH3D_JS).toContain("window.brainI18n.onChange(function () { relabel(); if (TZ) { nameAnswers(TZ.r); TZ.mark = marks3D(TZ.r); TZ.gives = answers3D(TZ.r); } ui(); results(); panelLeft.relabel(); })");
  });

  it("fidelity: each row says which brain it is from, with prefixed ids; a brain without an index contributes no rows", () => {
    const frontWithFile: Graph = { ...front, nodes: [...front.nodes, node("repo-shop:src/api.ts", "file"), node("feat-pedidos", "feat")] };
    const row = { file: "repo-shop:src/api.ts", score: 50, coverage: 50, confidence: 85, byOrigin: { parser: 1, extractor: 1 }, language: "ts", layer: "otros", features: ["feat-pedidos"], signals: { http: { ok: 1, total: 2 } }, gaps: ["1 llamada HTTP sin ruta (L9)"], tasks: [{ signal: "http" as const, kind: "no_path" as const, places: [{ line: 9, symbol: "crear", node: "feat-pedidos" }], what: "1 llamada HTTP cuya ruta no se pudo leer", do: "Escribir la ruta.", resolves: "person" as const, lines: [9] }] };
    const d = brainsData([{ ...brains[0]!, graph: frontWithFile, fidelity: { files: [row], uncertain: [{ file: "repo-shop:datos.json", reason: "none" as const, language: "json", layer: "otros", features: [] }] } }, brains[1]!], crossings, []);
    expect(d.fidelity).toEqual({
      files: [{ to: "front/repo-shop:src/api.ts", c: 0, p: 50, cf: 85, o: { parser: 1, extractor: 1 }, l: "ts", k: "otros", f: ["front/feat-pedidos"], s: { http: [1, 2] }, t: [["http", 1, "1 llamada HTTP cuya ruta no se pudo leer", "Escribir la ruta.", [9], "no_path", [{ l: 9, s: "crear", n: "front/feat-pedidos" }]]] }],
      uncertain: [{ to: "repo-shop:datos.json", m: 0, l: "json", k: "otros", f: [], c: 0 }],
      extractors: [],
      plan: { rules: expect.any(Array), as: expect.objectContaining({ http: expect.stringContaining("calls.yaml") }), closing: expect.any(Array) },
    });
    // Without a code index in any brain, the screen explains it instead of showing an empty list.
    expect(brainsData(brains, crossings, []).fidelity).toBeNull();
    const html = renderBrainsViewer(brains, crossings, []);
    expect(html).toContain('href="#/fidelity"');
    expect(html).toContain("No hay índice de código, así que no hay archivos para medir");
  });
});
