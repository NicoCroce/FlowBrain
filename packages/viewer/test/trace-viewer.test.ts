import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Graph } from "@flowbrain/core";
import { FLOW_NETWORK_JS, TRACEABILITY_JS, TRACE_VIEW_JS, flowNetwork, traceability } from "@flowbrain/core";
import { renderViewer } from "../src/index.js";
import { GRAPH3D_JS } from "../src/viewer-3d.js";
import { SCHEMA_JS } from "../src/viewer-schema.js";
import { TRACE_VIEWS_JS } from "../src/viewer-trace.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const graph = async () => JSON.parse(await readFile(join(ROOT, "fixtures/checkout/expected/graph.json"), "utf8")) as Graph;
const data = (html: string) => JSON.parse(/<script type="application\/json" id="data">([\s\S]*?)<\/script>/.exec(html)![1]!.replace(/<\\\//g, "</").replace(/<\\!--/g, "<!--"));

type Pos = Record<string, { x: number; y: number; w: number; h: number }>;
type Views = {
  arrangeDiagram: (r: unknown) => { pos: Pos; boxes: Array<{ c: number; x: number; width: number }> };
  cardOf: (id: string) => string;
  brainsInOrder: (r: unknown) => number[];
  diagramView: (r: unknown, showAll?: boolean, layerOff?: Record<string, boolean>) => { nodes: Array<{ id: string; depth?: number; _cc?: { layer: string; key: number; order: number }; _col?: number }>; edges: Array<{ from: string; to: string; by?: string[]; byLayer?: true }>; chips: Record<string, string[]>; nCrossCutting: number };
  r: unknown;
  diagramPath: (id: string, edgesItem: Array<{ from: string; to: string }>) => { nodes: Record<string, boolean>; arrows: Record<string, boolean> };
  placeJumpLabels: (jumps: Array<{ x: number; y: number; w: number; txt: string }>, taken: Array<{ x: number; y: number; w: number; h: number }>) => Array<{ x: number; y: number; w: number; h: number; txt: string; n: number }>;
  curveDg: (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) => { d: string; sx: number; sy: number };
  pullsFrom: (id: string) => { chips: Array<{ key: string; w: { name: string }; x: number; row: number; width: number }>; more: { txt: string; x: number; width: number; outside: Array<{ name: string }> } | null; total: number; rows: number } | null;
  diagramMarks: (r: unknown, v: unknown) => { badges: Record<string, Array<{ key: string; name: string; failure: boolean; inFlow?: boolean }>>; chips: Record<string, string[]> };
  envKey: (w: unknown, ep: string) => string;
};

/** The views' functions with the scope the 3D map gives them, assembled by hand (in Spanish). */
function views(D: any, multi: boolean, origin: string, by: Record<string, unknown> = {}, noTrace = false): Views {
  const byId: Record<string, any> = {};
  D.nodes.forEach((n: any) => { byId[n.id] = n; });
  const net = flowNetwork({ multi, nodes: D.nodes.map((n: any) => ({ id: n.id, type: n.t, c: n.c || 0, name: n.n, wraps: n.at && n.at.wraps })), edges: D.edges, cards: D.features || [], cross: D.cross || null });
  const r = traceability(net, origin)!;
  const idx: Record<string, unknown> = {};
  r.nodes.forEach((x) => { idx[x.id] = x; });
  const ctx = {
    D, byId: byId, by, MULTI: multi, BRAINS: D.brains || [], NET: net,
    TZ: noTrace ? null : { id: origin, r, idx, card: origin, code: null, ns: new Set(), es: [] },
    TYPE: { table: { one: "Tabla" }, endpoint: { one: "Endpoint" }, screen: { one: "Pantalla" }, feat: { one: "Funcionalidad" }, file: { one: "Archivo" } },
    LAYERS_TZ: Array.from({ length: 10 }, (_, i) => ["L" + i, "C" + i]),
  };
  const f = new Function("ctx", "impact", "window",
    "var D = ctx.D, byId = ctx.byId, by = ctx.by, MULTI = ctx.MULTI, BRAINS = ctx.BRAINS, NET = ctx.NET, TZ = ctx.TZ, TYPE = ctx.TYPE, LAYERS_TZ = ctx.LAYERS_TZ;" +
    "var L = function (en, es) { return es; }, num = String, pl = function (n, a, b) { return n === 1 ? a : b; };" +
    "var esc = function (s) { return String(s).replace(/[&<>\"']/g, ''); }, colorC = function () { return '#8FA6FF'; }, huecoTxt = String;" +
    "var in3 = function () { return null; }, ui = function () {}, $ = function () { return null; }, canvas = null;" +
    TRACE_VIEW_JS + "\n" + TRACE_VIEWS_JS + "; return { arrangeDiagram: arrangeDiagram, cardOf: cardOf, brainsInOrder: brainsInOrder, diagramView: diagramView, r: TZ ? TZ.r : null, diagramPath: diagramPath, curveDg: curveDg, placeJumpLabels: placeJumpLabels, tz: TZ, pullsFrom: pullsFrom, diagramMarks: diagramMarks, envKey: envKey };");
  const window = { viewerBrain: { D, byId, esc: String }, brainI18n: { lang: "es", answers: () => "" } };
  new Function("window", SCHEMA_JS)(window);
  return f(ctx, () => [], window) as Views;
}

describe("traceability: Diagram (2D) and node card", () => {
  it("the page carries both views with their selector, with no lanes or outside libraries", async () => {
    const html = renderViewer(await graph());
    for (const t of ["Diagrama (2D)", "En los cerebros (3D)", "Trazar desde acá", "Ver código", "Pedir al agente", 'stdDeviation: "6"']) expect(html).toContain(t);
    expect(html).not.toContain("En carriles");
    // A feature's card and a screen's open their traceability directly in the Diagram (2D).
    expect(html).toContain('<a href="#/trace/');
    expect(html).toContain("Ver su trazabilidad completa →");
    expect(html).toContain('V.openTrace(m[1], "diagram")');
    expect(html).not.toMatch(/<script[^>]+src=|https?:\/\//);
  });

  it("the views' functions do not clash with any name of the 3D map (they share its scope)", () => {
    const declared = (js: string) => new Set(Array.from(js.matchAll(/^ {2}(?:function|var) ([A-Za-z_$][\w$]*)/gm), (m) => m[1]!));
    const map = GRAPH3D_JS.replace(TRACE_VIEWS_JS, "").replace(FLOW_NETWORK_JS, "").replace(TRACEABILITY_JS, "").replace(TRACE_VIEW_JS, "");
    const own = declared(TRACE_VIEWS_JS), foreign = declared(map);
    expect([...own].filter((n) => foreign.has(n))).toEqual([]);
    expect(GRAPH3D_JS).toContain(TRACE_VIEWS_JS);
  });

  it("the diagram puts one box per brain in the direction of the jumps and one column per layer, with no overlapping pieces", () => {
    const D = {
      brains: [{ name: "api" }, { name: "web" }],
      nodes: [
        { id: "web/pantalla:/x", t: "screen", n: "/x", c: 1 },
        { id: "web/repo:src/api.ts", t: "file", n: "src/api.ts", c: 1 },
        { id: "api/svc:GET:/x", t: "endpoint", n: "GET /x", c: 0, at: { method: "GET", path: "/x", request: "XReq", response: "XRes" } },
        { id: "api/table-x", t: "table", n: "x", c: 0, at: { columns: [{ name: "id", type: "number", nullable: false, pk: true }] } },
        { id: "api/table-y", t: "table", n: "y", c: 0, at: { columns: [] } },
      ],
      edges: [
        { s: "web/pantalla:/x", h: "web/repo:src/api.ts", v: "calls", ev: "repo:src/x.tsx#L3", p: null },
        { s: "web/repo:src/api.ts", h: "api/svc:GET:/x", v: "calls", ev: "repo:src/api.ts#L9", p: null },
        { s: "api/svc:GET:/x", h: "api/table-x", v: "reads_from", ev: "repo-api:x.ts#L4", p: null },
        { s: "api/svc:GET:/x", h: "api/table-y", v: "writes_to", ev: "repo-api:x.ts#L5", p: null },
      ],
      dependencies: [],
    };
    const v = views(D, true, "api/svc:GET:/x");
    const net = flowNetwork({ multi: true, nodes: D.nodes.map((n) => ({ id: n.id, type: n.t, c: n.c, name: n.n })), edges: D.edges });
    const r = traceability(net, "api/svc:GET:/x")!;
    expect(v.brainsInOrder(r)).toEqual([1, 0]);
    const m = v.arrangeDiagram(r);
    expect(m.boxes.map((c) => c.c)).toEqual([1, 0]);
    expect(m.boxes[0]!.x + m.boxes[0]!.width).toBeLessThan(m.boxes[1]!.x);
    const p = m.pos;
    expect(Object.keys(p).sort()).toEqual(D.nodes.map((n) => n.id).sort());
    expect(p["web/pantalla:/x"]!.x).toBeLessThan(p["web/repo:src/api.ts"]!.x);
    expect(p["api/svc:GET:/x"]!.x).toBeLessThan(p["api/table-x"]!.x);
    // The two tables go in the same column, one below the other.
    expect(p["api/table-x"]!.x).toBe(p["api/table-y"]!.x);
    expect(Math.abs(p["api/table-x"]!.y - p["api/table-y"]!.y)).toBeGreaterThanOrEqual(p["api/table-x"]!.h);
  });

  it("the diagram hides the cross-cutting pieces, joins each caller with what the executor called for it and orders the methods of the same layer by their calls", () => {
    const stepData = (symbolItem: string, file: string, level: number, touches: unknown[] = []) => ({ symbol: symbolItem, evidence: `repo:${file}#L1`, layer: "logic", level: level, from: null, touches: touches });
    const D = {
      brains: [], dependencies: [],
      nodes: [
        { id: "svc:POST:/x", t: "endpoint", n: "POST /x" },
        { id: "table-a", t: "table", n: "a" },
        { id: "table-b", t: "table", n: "b" },
      ],
      edges: [],
      features: [{
        id: "feat-x",
        walks: [{
          endpoint: "svc:POST:/x",
          steps: [
            stepData("Ctrl.run", "ctrl.ts", 0),
            stepData("Svc.run", "svc.ts", 1),
            stepData("exec", "exec.ts", 2),
            stepData("Err.adapt", "err.ts", 3),
            stepData("Err.map", "err.ts", 4),
            stepData("CasoA.execute", "a.ts", 3),
            stepData("RepoA.save", "repo-a.ts", 4, [{ verb: "writes_to", to: "table-a", endpoint: null }]),
            stepData("exec", "exec.ts", 4),
            stepData("CasoB.execute", "b.ts", 5),
            stepData("Err.adapt", "err.ts", 6),
            stepData("RepoB.get", "repo-b.ts", 6, [{ verb: "reads_from", to: "table-b", endpoint: null }]),
          ],
        }],
      }],
    };
    const v = views(D, false, "svc:POST:/x");
    const m = (file: string, symbolItem: string) => `m:repo:${file}#${symbolItem}`;
    const oc = v.diagramView(v.r);
    const ids = oc.nodes.map((x) => x.id);
    // The executor (two call it and it reaches data) and the error adapter (two call it and it reaches nothing) are hidden,
    // so only the adapter calls.
    expect(oc.nCrossCutting).toBe(3);
    for (const id of [m("exec.ts", "exec"), m("err.ts", "Err.adapt"), m("err.ts", "Err.map")]) expect(ids).not.toContain(id);
    // Each caller goes to what the executor called for it, not to everything the executor calls.
    const via = oc.edges.filter((a) => a.by).map((a) => `${a.from} -> ${a.to} (${a.by!.join()})`);
    expect(via.sort()).toEqual([`${m("a.ts", "CasoA.execute")} -> ${m("b.ts", "CasoB.execute")} (exec)`, `${m("svc.ts", "Svc.run")} -> ${m("a.ts", "CasoA.execute")} (exec)`].sort());
    expect(oc.chips[m("b.ts", "CasoB.execute")]).toEqual(["Err.adapt"]);
    // Columns: all are of the logic layer; within it, the order of the calls without the executor (dec. 282).
    const lvl = Object.fromEntries(oc.nodes.filter((x) => x._cc !== undefined).map((x) => [x.id.slice(x.id.indexOf("#") + 1), x._cc!.order]));
    expect(lvl).toEqual({ "Ctrl.run": 0, "Svc.run": 1, "CasoA.execute": 2, "RepoA.save": 3, "CasoB.execute": 3, "RepoB.get": 4 });
    // With everything in view: nothing hidden or joined by an executor, and the cycle exec → CasoA → exec does not trigger the levels.
    const all = v.diagramView(v.r, true);
    expect(all.nCrossCutting).toBe(0);
    expect(all.edges.some((a) => a.by)).toBe(false);
    const lvlT = Object.fromEntries(all.nodes.filter((x) => x._cc !== undefined).map((x) => [x.id.slice(x.id.indexOf("#") + 1), x._cc!.order]));
    expect(lvlT["exec"]).toBe(2);
    expect(lvlT["CasoA.execute"]).toBe(3);
    expect(Math.max(...Object.values(lvlT) as number[])).toBeLessThan(8);
  });

  it("the filter is by layer (dec. 282): columns in flow order, what is switched off goes away with bridged arrows, and depth does not change", () => {
    // entry → logic → (no layer) → data → table; logic also reads another table directly.
    const stepData = (symbolItem: string, file: string, layer: string, level: number, touches: unknown[] = []) => ({ symbol: symbolItem, evidence: `repo:${file}#L1`, layer: layer, level: level, from: null, touches: touches });
    const D = {
      brains: [], dependencies: [],
      nodes: [{ id: "svc:GET:/x", t: "endpoint", n: "GET /x" }, { id: "table-a", t: "table", n: "a" }, { id: "table-b", t: "table", n: "b" }],
      edges: [],
      features: [{ id: "feat-x", walks: [{ endpoint: "svc:GET:/x", steps: [
        stepData("XController.get", "x.controller.ts", "entry", 0),
        stepData("XService.get", "x.service.ts", "logic", 1, [{ verb: "reads_from", to: "table-b", endpoint: null }]),
        stepData("armar", "util/armar.ts", "no_layer", 2),
        stepData("XRepo.find", "x.repository.ts", "data", 3, [{ verb: "reads_from", to: "table-a", endpoint: null }]),
      ] }] }],
    };
    const v = views(D, false, "svc:GET:/x");
    const m = (a: string, s: string) => `m:repo:${a}#${s}`;
    const all = v.diagramView(v.r, true, {});
    const col = (id: string) => all.nodes.find((x) => x.id === id)!._col!;
    // Entry, logic, the no-layer one next to whoever calls it (logic), data: from left to right.
    expect(col(m("x.controller.ts", "XController.get"))).toBeLessThan(col(m("x.service.ts", "XService.get")));
    expect(col(m("x.service.ts", "XService.get"))).toBeLessThan(col(m("util/armar.ts", "armar")));
    expect(col(m("util/armar.ts", "armar"))).toBeLessThan(col(m("x.repository.ts", "XRepo.find")));
    expect(all.nodes.find((x) => x.id === m("util/armar.ts", "armar"))!._cc!.layer).toBe("no_layer");
    // Depth from the endpoint: the controller 1, the service 2, the no-layer one 3, the repo 4.
    expect(Object.fromEntries(all.nodes.filter((x) => x._cc).map((x) => [x.id.slice(x.id.indexOf("#") + 1), x.depth]))).toEqual({ "XController.get": 1, "XService.get": 2, "armar": 3, "XRepo.find": 4 });
    // Switching off "logic" and "no layer": they go away, and the controller stays joined to the repo and to the table the service read.
    const sin = v.diagramView(v.r, true, { logic: true, no_layer: true });
    const ids = sin.nodes.map((x) => x.id);
    expect(ids).not.toContain(m("x.service.ts", "XService.get"));
    expect(ids).not.toContain(m("util/armar.ts", "armar"));
    const bridges = sin.edges.filter((a) => a.byLayer).map((a) => `${a.from.slice(a.from.indexOf("#") + 1)} -> ${a.to.slice(a.to.indexOf("#") + 1)} (${a.by!.join(",")})`).sort();
    expect(bridges).toEqual(["XController.get -> XRepo.find (XService.get,armar)", "XController.get -> table-b (XService.get)"]);
    // What remains keeps its depth and its column (they do not depend on what is hidden).
    expect(sin.nodes.find((x) => x.id === m("x.repository.ts", "XRepo.find"))!.depth).toBe(4);
    expect(sin.nodes.find((x) => x.id === m("x.repository.ts", "XRepo.find"))!._col).toBe(col(m("x.repository.ts", "XRepo.find")));
  });

  it("a switched-off layer does not cut the paths that also go through a hidden shared executor (dec. 317)", () => {
    // Like the refunds sample: two endpoints, each controller → service → execute (shared) → use case
    // → table or adapter. With "logic" off, the executor (already hidden as cross-cutting) cannot cut the bridge.
    const stepData = (symbolItem: string, file: string, layer: string, level: number, touches: unknown[] = []) => ({ symbol: symbolItem, evidence: `repo:${file}#L1`, layer: layer, level: level, from: null, touches: touches });
    const D = {
      brains: [], dependencies: [],
      nodes: [{ id: "feat-x", t: "feat", n: "x" }, { id: "svc:POST:/refund", t: "endpoint", n: "POST /refund" }, { id: "svc:POST:/cancel", t: "endpoint", n: "POST /cancel" }, { id: "table-r", t: "table", n: "r" }, { id: "table-p", t: "table", n: "p" }, { id: "table-a", t: "table", n: "a" }],
      edges: [{ s: "svc:POST:/refund", h: "feat-x", v: "implements", ev: null, p: null }, { s: "svc:POST:/cancel", h: "feat-x", v: "implements", ev: null, p: null }],
      features: [{ id: "feat-x", walks: [
        { endpoint: "svc:POST:/refund", steps: [
          stepData("Ops.refund", "routes/ops.ts", "entry", 0),
          stepData("Audit.save", "audit.repository.ts", "data", 1, [{ verb: "writes_to", to: "table-a", endpoint: null }]),
          stepData("Pagos.refund", "services/payments.ts", "logic", 1),
          stepData("ejecutar", "usecases/executor.ts", "logic", 2),
          stepData("Refund.execute", "usecases/refund.ts", "logic", 3, [{ verb: "writes_to", to: "table-r", endpoint: null }]),
          stepData("Avisos.mail", "adapters/notices.ts", "data", 4),
        ] },
        { endpoint: "svc:POST:/cancel", steps: [
          stepData("Ops.cancel", "routes/ops.ts", "entry", 0),
          stepData("Pagos.cancel", "services/payments.ts", "logic", 1),
          stepData("ejecutar", "usecases/executor.ts", "logic", 2),
          stepData("Cancel.execute", "usecases/cancel.ts", "logic", 3, [{ verb: "writes_to", to: "table-p", endpoint: null }]),
        ] },
      ] }],
    };
    const v = views(D, false, "feat-x");
    const short = (id: string) => id.slice(id.indexOf("#") + 1);
    const list = (as: Array<{ from: string; to: string; by?: string[]; byLayer?: true }>) => as.map((a) => `${short(a.from)} -> ${short(a.to)}${a.byLayer ? ` (${a.by!.join(",")})` : ""}`).sort();
    // With everything in view, the executor is cross-cutting and is hidden.
    expect(v.diagramView(v.r, false, {}).nodes.map((x) => short(x.id))).not.toContain("ejecutar");
    const sin = v.diagramView(v.r, false, { logic: true });
    const edgesItem = list(sin.edges);
    // Each path that went through "logic" continues as a dotted arrow between what is visible; those that did not, the same.
    expect(edgesItem).toEqual([
      "Audit.save -> table-a",
      "Ops.cancel -> table-p (Pagos.cancel,ejecutar,Cancel.execute)",
      "Ops.refund -> Audit.save",
      "Ops.refund -> Avisos.mail (Pagos.refund,ejecutar,Refund.execute)",
      "Ops.refund -> table-r (Pagos.refund,ejecutar,Refund.execute)",
      "svc:POST:/cancel -> Ops.cancel",
      "svc:POST:/refund -> Ops.refund",
      "feat-x -> svc:POST:/cancel",
      "feat-x -> svc:POST:/refund",
    ].sort());
    // No duplicated arrows: each from → to pair only once.
    expect(new Set(sin.edges.map((a) => a.from + ">" + a.to)).size).toBe(sin.edges.length);
  });

  it("each arrow leaves from a point on its box's border (right, or left if it goes backward)", () => {
    const v = views({ brains: [], dependencies: [], nodes: [{ id: "e", t: "endpoint", n: "e" }], edges: [] }, false, "e");
    const a = { x: 100, y: 40, w: 200, h: 46 };
    const forward = v.curveDg(a, { x: 400, y: 200, w: 200, h: 46 });
    expect([forward.sx, forward.sy]).toEqual([300, 63]);
    expect(forward.d.startsWith("M300,63 ")).toBe(true);
    const back = v.curveDg(a, { x: -300, y: 200, w: 200, h: 46 });
    expect([back.sx, back.sy]).toEqual([100, 63]);
    // The page draws the exit point in the box's color.
    expect(TRACE_VIEWS_JS).toContain('"class": "tz-dg-leaves"');
  });

  it("a piece's traceability in the diagram: everything that reaches it and everything that leaves it, nothing of the siblings", () => {
    const v = views({ brains: [], dependencies: [], nodes: [{ id: "e", t: "endpoint", n: "e" }], edges: [] }, false, "e");
    const ar = [["feat", "e"], ["e", "ctrl"], ["ctrl", "svc"], ["svc", "casoA"], ["svc", "casoB"], ["casoA", "repoA"], ["casoB", "repoB"], ["repoA", "t1"], ["repoB", "t2"], ["casoB", "repoA"]].map(([sinceValue, target]) => ({ from: sinceValue!, to: target! }));
    const c = v.diagramPath("casoA", ar);
    expect(Object.keys(c.nodes).sort()).toEqual(["casoA", "ctrl", "e", "feat", "repoA", "svc", "t1"]);
    // The arrow from the sibling to the same repository is not of this path.
    expect(Object.keys(c.arrows).map((k) => k.replace("\u0000", ">")).sort()).toEqual(["casoA>repoA", "ctrl>svc", "e>ctrl", "feat>e", "repoA>t1", "svc>casoA"]);
  });

  it("the jumps' labels: the same one repeated goes once with how many, and none covers another, a piece or a header (dec. 388)", () => {
    const v = views({ brains: [], dependencies: [], nodes: [{ id: "e", t: "endpoint", n: "e" }], edges: [] }, false, "e");
    const jump = (x: number, y: number, txt: string) => ({ x, y, w: 160, txt });
    const header = { x: 100, y: 130, w: 206, h: 14 };
    const l = v.placeJumpLabels([jump(100, 100, "a"), jump(100, 107, "a"), jump(100, 93, "a"), jump(100, 100, "b"), jump(900, 100, "a")], [header]);
    expect(l.map((x) => [x.txt, x.n])).toEqual([["a", 3], ["b", 1], ["a", 1]]);
    expect(l[0]!.y).toBe(100);
    const all = [...l, header];
    all.forEach((p, i) => all.slice(i + 1).forEach((q) => {
      expect(Math.abs(p.x - q.x) >= (p.w + q.w) / 2 || Math.abs(p.y - q.y) >= (p.h + q.h) / 2).toBe(true);
    }));
  });

  it("the card shows only what the graph has and says what is missing", () => {
    const D = {
      brains: [], dependencies: [],
      nodes: [
        { id: "svc:GET:/x", t: "endpoint", n: "GET /x", at: { method: "GET", path: "/x", request: "XReq", response: "XRes", evidence: "repo:x.ts#L2" } },
        { id: "table-x", t: "table", n: "x", at: { columns: [{ name: "id", type: "number", nullable: false, pk: true }] } },
      ],
      edges: [{ s: "svc:GET:/x", h: "table-x", v: "reads_from", ev: "repo:x.ts#L4", p: null }],
    };
    const table = views(D, false, "table-x").cardOf("table-x");
    expect(table).toContain("Columnas");
    expect(table).toContain("number");
    expect(table).toContain("El grafo no registra claves foráneas.");
    expect(table).toContain("Quién la lee");
    expect(table).toContain("La fidelidad se mide por archivo");
    const ep = views(D, false, "svc:GET:/x").cardOf("svc:GET:/x");
    expect(ep).toContain("GET /x");
    expect(ep).toContain("XReq");
    expect(ep).toContain("Sus campos, en Contratos");
    expect(ep).toContain("XRes");
    expect(ep).toContain("El grafo no tiene infraestructura de su servicio.");
    expect(ep).toContain("repo:x.ts#L2");
  });

  it("the card says the origin profile as such (not \"inferred\") and shows coverage and confidence with the Fidelity bands", () => {
    const D = {
      brains: [], dependencies: [],
      nodes: [
        { id: "svc:GET:/x", t: "endpoint", n: "GET /x", o: "profile", at: { method: "GET", path: "/x", evidence: "repo:x.ts#L2" } },
        { id: "table-x", t: "table", n: "x", o: "parser", at: {} },
      ],
      edges: [{ s: "svc:GET:/x", h: "table-x", v: "reads_from", ev: "repo:x.ts#L4", p: null }],
      fidelity: { files: [{ to: "repo:x.ts", p: 85, cf: 72, o: { profile: 2, parser: 1 }, l: "ts", k: "entry", f: [], s: { inputs: [1, 1] }, t: [] }], uncertain: [] },
    };
    const ep = views(D, false, "svc:GET:/x").cardOf("svc:GET:/x");
    expect(ep).toContain("Lo unió una regla del perfil del proyecto");
    expect(ep).not.toContain("Inferido (perfil)");
    // 85 is green here too (Fidelity: <40 bad, <80 attention, the rest good), and confidence goes next to it.
    expect(ep).toContain('style="color:var(--good);border-color:var(--good)" title="Cobertura');
    expect(ep).toContain("confianza 72");
    expect(ep).not.toContain("--ok");
  });

  it("the card does not silently truncate lists: the views' code has no fixed caps", () => {
    expect(TRACE_VIEWS_JS).not.toMatch(/\.slice\(0, \d+\)/);
  });

  it("inside a trace, the table's card marks the columns the chain writes and reads, and says what is missing", () => {
    const stepData = (symbolItem: string, evidence: string, level: number, touches: unknown[] = []) => ({ symbol: symbolItem, evidence: evidence, layer: "data", level: level, from: null, touches: touches });
    const col = (nameLocal: string, pk = false) => ({ name: nameLocal, type: "string", nullable: false, pk });
    const D = {
      brains: [], dependencies: [],
      nodes: [
        { id: "svc:POST:/clave", t: "endpoint", n: "POST /clave", at: { method: "POST", path: "/clave" } },
        { id: "table-usuarios", t: "table", n: "Usuarios", at: { columns: [col("id", true), col("email"), col("clave"), col("renovar_clave"), col("name")] } },
      ],
      edges: [],
      features: [{
        id: "feat-acceso",
        walks: [{
          endpoint: "svc:POST:/clave",
          steps: [
            stepData("UsersController.changePassword", "repo:users.controller.ts#L3", 0),
            stepData("UsersRepo.validateUser", "repo:users.repo.ts#L9", 1, [{ verb: "reads_from", to: "table-usuarios", endpoint: null }]),
            stepData("UsersRepo.loadUser", "repo:users.repo.ts#L15", 1, [{ verb: "reads_from", to: "table-usuarios", endpoint: null, columns: ["email", "id", "legajo"] }]),
            stepData("UsersRepo.changePassword", "repo:users.repo.ts#L20", 1, [{ verb: "writes_to", to: "table-usuarios", endpoint: null, columns: ["clave", "renovar_clave"] }]),
          ],
        }],
      }],
    };
    const f = views(D, false, "svc:POST:/clave").cardOf("table-usuarios");
    // Summary on top: how many of the schema's it writes, how many it reads and those the schema does not have.
    expect(f).toContain("Esta cadena escribe <b>2</b> de 5 columnas · lee <b>3</b>");
    expect(f).toContain("1 no está en el esquema");
    // The grid: first the touched ones (highlighted, with their mark), then the schema's that does not appear, then the rest.
    const rowsLocal = Array.from(f.matchAll(/<tr( class="tz-touches")?><td>([a-z_]+)/g), (m) => `${m[2]}${m[1] ? "*" : ""}`);
    expect(rowsLocal).toEqual(["id*", "email*", "clave*", "renovar_clave*", "legajo*", "name"]);
    // Each marked row says who touches it.
    // (by the number of its chip: 1 changePassword, 2 loadUser, 3 validateUser).
    expect(f).toMatch(/<td>clave<\/td><td class="tz-chaincell"><span class="tz-use writes">escribe<\/span><span class="tz-qn"><span class="tz-num" title="UsersRepo.changePassword">1<\/span><\/span><\/td>/);
    expect(f).toMatch(/<td>email<\/td><td class="tz-chaincell"><span class="tz-use reads">lee<\/span><span class="tz-qn"><span class="tz-num" title="UsersRepo.loadUser">2<\/span><\/span><\/td>/);
    expect(f).toContain("legajo <small class=\"tz-missing\">no está en el esquema</small>");
    // An access with no detected columns is not left silent: it is named and it says how to complete it.
    expect(f).toContain("Sin columnas detectadas en <code>lee: UsersRepo.validateUser</code>");
    expect(f).toContain("/flowbrain-study");
    // Who reads / writes it, with each method's columns.
    expect(f).toContain("UsersRepo.changePassword</button> <small>clave, renovar_clave</small>");
    expect(f).toContain("UsersRepo.loadUser</button> <small>email, id, legajo</small>");
    // One chip per chain method that touches it, to see only its own.
    expect(f).toContain('data-action="tz-filter" data-m="">Toda la cadena</button>');
    expect(f).toContain('data-m="m:repo:users.repo.ts#UsersRepo.loadUser" title="UsersRepo.loadUser"><span class="tz-num">2</span>loadUser</button>');
  });

  it("filtered by a method, the table's card shows only its own; the method's card carries one block per table", () => {
    const stepData = (symbolItem: string, evidence: string, level: number, touches: unknown[] = []) => ({ symbol: symbolItem, evidence: evidence, layer: "data", level: level, from: null, touches: touches });
    const col = (nameLocal: string) => ({ name: nameLocal, type: "string", nullable: false, pk: false });
    const D = {
      brains: [], dependencies: [],
      nodes: [
        { id: "svc:POST:/doc", t: "endpoint", n: "POST /doc" },
        { id: "table-usuarios", t: "table", n: "Usuarios", at: { columns: ["id", "name", "email", "clave"].map(col) } },
        { id: "table-documentos", t: "table", n: "Documentos", at: { columns: ["id", "firmado"].map(col) } },
      ],
      edges: [],
      features: [{
        id: "feat-doc",
        walks: [{
          endpoint: "svc:POST:/doc",
          steps: [
            stepData("DocsCtrl.run", "repo:docs.ctrl.ts#L1", 0),
            stepData("DocsRepo.getUnsigned", "repo:docs.repo.ts#L5", 1, [{ verb: "reads_from", to: "table-usuarios", endpoint: null, columns: ["id", "name"] }, { verb: "reads_from", to: "table-documentos", endpoint: null, columns: ["firmado"] }]),
            stepData("PermRepo.getAdmins", "repo:perm.repo.ts#L5", 1, [{ verb: "reads_from", to: "table-usuarios", endpoint: null, columns: ["email", "id"] }]),
          ],
        }],
      }],
    };
    const v = views(D, false, "svc:POST:/doc") as Views;
    const docs = "m:repo:docs.repo.ts#DocsRepo.getUnsigned";
    // The method's card: one block per table with its columns and how many of the schema's.
    const fm = v.cardOf(docs);
    expect(fm).toMatch(/<span class="tz-tbl-type"[^>]*>Tabla<\/span><button type="button" class="tz-tbl-name tz-goto" data-tz-go="table-usuarios"[^>]*>Usuarios<\/button><span class="tz-tbl-n">lee <b>2<\/b> de 4<\/span>/);
    expect(fm).toMatch(/data-tz-go="table-documentos"[^>]*>Documentos<\/button><span class="tz-tbl-n">lee <b>1<\/b> de 2<\/span>/);
    // The schema always in view: its own first and highlighted, the rest after.
    const users = fm.slice(fm.indexOf('data-tz-go="table-usuarios"'), fm.indexOf('data-tz-go="table-documentos"') > fm.indexOf('data-tz-go="table-usuarios"') ? fm.indexOf('data-tz-go="table-documentos"') : undefined);
    expect(Array.from(users.matchAll(/<tr( class="tz-touches")?><td>([a-z_]+)/g), (m) => `${m[2]}${m[1] ? "*" : ""}`)).toEqual(["id*", "name*", "email", "clave"]);
    expect(fm).not.toContain("<details");
    // The whole chain: Usuarios reads 3 (id, name from one method; email from the other).
    expect(v.cardOf("table-usuarios")).toContain("Esta cadena escribe <b>0</b> de 4 columnas · lee <b>3</b>");
    // Filtered by the documents repository: only its own, without email.
    const tz = (v as any).tz;
    tz.filter = { table: "table-usuarios", method: docs };
    const ff = v.cardOf("table-usuarios");
    expect(ff).toContain("<code>getUnsigned</code> escribe <b>0</b> de 4 columnas · lee <b>2</b>");
    expect(ff).toContain('class="chip tz-filter on" data-action="tz-filter" data-m="' + docs + '"');
    expect(ff).not.toMatch(/<tr class="tz-touches"><td>email/);
  });

  it("external effects: the external is a column of the trace, the method's card says what it does and the external's who uses it", () => {
    const stepData = (symbolItem: string, evidence: string, level: number, touches: unknown[] = []) => ({ symbol: symbolItem, evidence: evidence, layer: "service", level: level, from: null, touches: touches });
    const effect = { category: "mail", dependency: "nodemailer", env: ["SMTP_HOST", "SMTP_USER"], classified: true, uses: [{ evidence: "repo:mail.ts#L83", call: "transporter.sendMail" }] };
    const D = {
      brains: [], dependencies: [],
      nodes: [
        { id: "svc:POST:/certificados", t: "endpoint", n: "POST /certificados" },
        { id: "ext-smtp-nodemailer", t: "ext", n: "SMTP · nodemailer", o: "parser", at: { effect: effect } },
      ],
      edges: [],
      features: [{
        id: "feat-cert",
        walks: [{
          endpoint: "svc:POST:/certificados",
          steps: [
            stepData("CertCtrl.alta", "repo:cert.ctrl.ts#L1", 0),
            stepData("MailService.sendOne", "repo:mail.ts#L74", 1, [{ verb: "calls", to: "ext-smtp-nodemailer", endpoint: null, call: "transporter.sendMail", line: 83 }]),
            stepData("CertRepo.save", "repo:cert.repo.ts#L5", 1),
          ],
        }],
      }],
    };
    const v = views(D, false, "svc:POST:/certificados") as Views;
    const mail = "m:repo:mail.ts#MailService.sendOne";
    // In the trace: an edge from the method to the external, with the call's line.
    expect(v.diagramView(v.r).edges.some((a) => a.from === mail && a.to === "ext-smtp-nodemailer")).toBe(true);
    expect((v.r as { edges: Array<{ from: string; to: string; ev: string }> }).edges.find((a) => a.to === "ext-smtp-nodemailer")!.ev).toBe("repo:mail.ts#L83");
    const fm = v.cardOf(mail);
    expect(fm).toContain("Efectos externos");
    expect(fm).toMatch(/envía mail por <button[^>]*data-tz-go="ext-smtp-nodemailer"[^>]*>SMTP · nodemailer<\/button> · L83 <code>transporter.sendMail<\/code>/);
    expect(fm).toContain('data-action="tz-code-ev" data-ev="repo:mail.ts#L83"');
    // It touches no tables, but it is not empty: what it does goes to the external.
    expect(fm).toContain("no toca tablas (en su recorrido); lo que hace va a los sistemas externos de arriba");
    // A method that does nothing detectable says so.
    const repo = v.cardOf("m:repo:cert.repo.ts#CertRepo.save");
    expect(repo).toContain("ninguno detectado");
    expect(repo).toContain("no toca tablas ni llama a sistemas externos");
    // The external's card: what it is, its configuration and who uses it.
    const fe = v.cardOf("ext-smtp-nodemailer");
    expect(fe).toContain('<span class="chip">Mail</span> <code>nodemailer</code>');
    expect(fe).toContain("<code>SMTP_HOST</code> <code>SMTP_USER</code>");
    expect(fe).toContain('data-tz-go="' + mail + '"');
    expect(fe).toContain("generado por el índice");
  });

  it("outside a trace, the table's card stays as always: no summary or marks", () => {
    const D = {
      brains: [], dependencies: [],
      nodes: [
        { id: "svc:GET:/x", t: "endpoint", n: "GET /x" },
        { id: "table-x", t: "table", n: "x", at: { columns: [{ name: "id", type: "number", nullable: false, pk: true }] } },
      ],
      edges: [{ s: "svc:GET:/x", h: "table-x", v: "reads_from", ev: "repo:x.ts#L4", p: null, col: ["id"] }],
    };
    const inside = views(D, false, "svc:GET:/x").cardOf("table-x");
    expect(inside).toContain("En esta cadena");
    expect(inside).toContain('class="tz-touches"');
    // The same table opened from the map, without being in the set chain (another origin): as always.
    const D2 = { ...D, nodes: [...D.nodes, { id: "svc:GET:/y", t: "endpoint", n: "GET /y" }] };
    const outsideLocal = views(D2, false, "svc:GET:/y", { "table-x": { type: "table", name: "x", c: 0 } }).cardOf("table-x");
    expect(outsideLocal).toContain("Columnas");
    expect(outsideLocal).not.toContain("En esta cadena");
    expect(outsideLocal).not.toContain("tz-touches");
    expect(outsideLocal).not.toContain("<th>cadena</th>");
    // Who reads it still shows each piece's columns, if known.
    expect(outsideLocal).toContain("<small>id</small>");
  });

  it("single card: the same one, with the same sections in the same order, on the map (without a trace) and in the trace", () => {
    const D = {
      brains: [], dependencies: [],
      nodes: [
        { id: "svc:GET:/x", t: "endpoint", n: "GET /x", at: { method: "GET", path: "/x", evidence: "repo:x.ts#L2" } },
        { id: "table-x", t: "table", n: "x", at: { columns: [{ name: "id", type: "number", nullable: false, pk: true }] } },
      ],
      edges: [{ s: "svc:GET:/x", h: "table-x", v: "reads_from", ev: "repo:x.ts#L4", p: null, col: ["id"] }],
    };
    const by = { "svc:GET:/x": { type: "endpoint", name: "GET /x", c: 0 }, "table-x": { type: "table", name: "x", c: 0 } };
    const ordering = ["Qué es", "Dónde vive", "Confianza", "Si cambia", "Conexiones", "Acciones"];
    const sections = (h: string) => [...h.matchAll(/<h4 class="tz-sec">([^<]+)<\/h4>/g)].map((m) => m[1]);
    const map = views(D, false, "svc:GET:/x", by, true);
    const trace = views(D, false, "svc:GET:/x", by);
    for (const id of ["svc:GET:/x", "table-x"]) {
      expect(sections(map.cardOf(id))).toEqual(ordering);
      expect(sections(trace.cardOf(id))).toEqual(ordering);
    }
    const fm = map.cardOf("table-x");
    // Without a trace: the chain's part does not appear, the body by type does, and it closes like the map's detail.
    expect(fm).toContain("Columnas");
    expect(fm).not.toContain("En esta cadena");
    expect(fm).not.toContain("Trazar desde acá");
    expect(fm).toContain('data-action="close"');
    // "What it is" goes above fidelity, and the connections that cannot be counted say why.
    expect(fm.indexOf("Columnas")).toBeLessThan(fm.indexOf("Fidelidad"));
    expect(fm).toContain("Las conexiones se cuentan en el mapa 3D");
    // The loose links from before are gone: the sections cover them.
    expect(fm).not.toContain("Ficha técnica");
    expect(fm).not.toContain("¿Qué se ve afectado si cambia?");
    // The pieces it names are chosen on the map (data-pick); in the trace, within the chain (data-tz-go).
    expect(map.cardOf("svc:GET:/x")).not.toContain("data-tz-go");
    const ft = trace.cardOf("table-x");
    expect(ft).toContain("En esta cadena");
    expect(ft).toContain("Trazar desde acá");
    expect(ft).toContain('data-action="tz-card-close"');
  });

  it("a method nobody wrote says so in its card, and its code is above everything else (dec. 422)", () => {
    const step = (symbol: string, level: number, more = {}) => ({ symbol, evidence: `repo:${symbol.split(".")[0]}.ts#L4`, layer: "logic", level, from: null, touches: [], ...more });
    const D = { brains: [], dependencies: [], edges: [], nodes: [{ id: "svc:GET:/x", t: "endpoint", n: "GET /x", at: { method: "GET", path: "/x" } }], features: [{ id: "feat-x", walks: [{ endpoint: "svc:GET:/x", steps: [step("Ctl.list", 0), step("Repo.list", 1, { unfinished: 5 })] }] }] };
    const v = views(D, false, "svc:GET:/x"), card = v.cardOf("m:repo:Repo.ts#Repo.list");
    expect(card).toContain("Sin implementar.");
    expect(card).toContain("(línea 5)");
    expect(card.indexOf('data-action="tz-code"')).toBeLessThan(card.indexOf("Qué es"));
    expect(v.cardOf("m:repo:Ctl.ts#Ctl.list")).not.toContain("Sin implementar");
    expect((v.r as unknown as { gaps: Array<{ text: string }> }).gaps.map((g) => g.text)).toEqual(["unfinished"]);
  });

  it("error path and wrapper: badges on the box, strip on the endpoint and each piece's card, with no arrows", () => {
    const stepData = (symbolItem: string, file: string, level: number, extra: Record<string, unknown> = {}) => ({ symbol: symbolItem, evidence: `repo:${file}#L1`, layer: "logic", level: level, from: null, touches: [], ...extra });
    const wraps = [
      { name: "cors", role: "cors", scope: "global", evidence: "repo:app.ts#L3" },
      { name: "isAuthed", role: "guard", scope: "group", evidence: "repo:trpc.ts#L84", symbol: "repo:trpc.ts#protectedProcedure" },
      { name: "input", role: "validation", scope: "path", evidence: "repo:ctrl.ts#L9" },
    ];
    const D = {
      brains: [], dependencies: [],
      nodes: [
        { id: "svc:POST:/x", t: "endpoint", n: "POST /x", at: { method: "POST", path: "/x", wraps: wraps } },
        { id: "svc:GET:/y", t: "endpoint", n: "GET /y", at: { method: "GET", path: "/y" } },
        { id: "table-a", t: "table", n: "a" },
      ],
      edges: [],
      // The code index, so the handler's card finds the line where it is declared.
      code: { files: [["repo:err.ts", [["ErrAdapter.adapt", "method", 5]]], ["repo:svc.ts", [["Svc.run", "method", 1]]]], call: [], use: [] },
      features: [{
        id: "feat-x",
        walks: [{
          endpoint: "svc:POST:/x",
          steps: [
            stepData("Ctrl.run", "ctrl.ts", 0),
            stepData("Svc.run", "svc.ts", 1, { onFailure: [{ symbol: "ErrAdapter.adapt", file: "repo:err.ts", evidence: "repo:svc.ts#L7", role: "error_handling" }], touches: [{ verb: "reads_from", to: "table-a", endpoint: null }] }),
          ],
        }],
      }],
    };
    const v = views(D, false, "svc:POST:/x");
    const ep = "svc:POST:/x", svc = "m:repo:svc.ts#Svc.run", adapt = "m:repo:err.ts#ErrAdapter.adapt";
    // The strip: the pieces in order, each with its key (name and where it is registered).
    const strip = v.pullsFrom(ep)!;
    expect(strip.chips.map((c) => c.w.name)).toEqual(["cors", "isAuthed", "input"]);
    expect(strip.chips[1]!.key).toBe("w:isAuthed@repo:trpc.ts#L84");
    expect(strip.more).toBeNull();
    expect(v.pullsFrom("svc:GET:/y")).toBeNull();
    // The endpoint's box grows for the strip; the others do not.
    const vd = v.diagramView(v.r);
    const M = v.arrangeDiagram(vd);
    expect(M.pos[ep]!.h).toBeGreaterThan(46);
    expect(M.pos[svc]!.h).toBe(46);
    // The error path is neither a box nor an arrow: it is a badge on the box of the method that calls it.
    expect(Object.keys(M.pos)).not.toContain(adapt);
    expect(vd.edges.some((a) => a.to === adapt)).toBe(false);
    const mc = v.diagramMarks(v.r, vd);
    expect(mc.badges[svc]).toEqual([expect.objectContaining({ key: adapt, name: "ErrAdapter.adapt", failure: true })]);
    // The endpoint's card: "Wrapper" in order, with its role, scope and evidence, and each piece can be opened.
    const fe = v.cardOf(ep);
    expect(fe).toContain("Envoltura");
    expect(fe.indexOf("cors")).toBeLessThan(fe.indexOf("isAuthed"));
    expect(fe.indexOf("isAuthed")).toBeLessThan(fe.indexOf(">input<"));
    expect(fe).toContain("guard");
    expect(fe).toContain('data-tz-go="w:isAuthed@repo:trpc.ts#L84"');
    expect(fe).toContain("su handler");
    // An endpoint with no wrapper says so and says why.
    expect(views(D, false, "svc:GET:/y").cardOf("svc:GET:/y")).toContain("Ninguna registrada");
    // The method: "If it fails" with its call and the line.
    const fm = v.cardOf(svc);
    expect(fm).toContain("Si falla");
    expect(fm).toContain('data-tz-go="' + adapt + '"');
    expect(fm).toContain("L7");
    // The handler, which is a step of nothing: it has a card, says why it is not in the flow and who uses it if it fails.
    const fa = v.cardOf(adapt);
    expect(fa).toContain("No es un paso de ningún recorrido");
    expect(fa).toContain("La usan si falla 1 pieza");
    expect(fa).toContain("manejo de errores");
    expect(fa).toContain("repo:err.ts#L5");
    // A wrapper piece: its role, its scope, its code and how many endpoints it wraps, folded with the figure.
    const fw = v.cardOf("w:isAuthed@repo:trpc.ts#L84");
    expect(fw).toContain("Envoltura · guarda");
    expect(fw).toContain("Envuelve a 1 endpoint");
    expect(fw).toContain('data-tz-go="m:repo:trpc.ts#protectedProcedure"');
    expect(v.cardOf("w:cors@repo:app.ts#L3")).toContain("de afuera del repo");
    // The wrapper's code (protectedProcedure) also has a card, with "Wraps".
    expect(v.cardOf("m:repo:trpc.ts#protectedProcedure")).toContain("Envuelve a 1 endpoint");
  });

  it("with several brains, an error path's handler has a single id even if its file arrives prefixed", () => {
    // The multi-brain page prefixes every text that is a node's id: also the handler's file.
    const stepData = (file: string) => ({ symbol: "Svc.run", evidence: "repo:svc.ts#L1", layer: "logic", level: 0, from: null, touches: [], onFailure: [{ symbol: "Err.adapt", file: file, evidence: "repo:svc.ts#L7", role: "error_handling" }] });
    const net = flowNetwork({ multi: true, nodes: [{ id: "api/svc:POST:/x", type: "endpoint", c: 0, name: "POST /x" }, { id: "api/svc:POST:/y", type: "endpoint", c: 0, name: "POST /y" }],
      edges: [], cards: [{ id: "api/feat-x", walks: [{ endpoint: "api/svc:POST:/x", steps: [stepData("api/repo:err.ts")] }, { endpoint: "api/svc:POST:/y", steps: [stepData("repo:err.ts")] }] }] as never });
    expect(Object.keys(net.failureOf)).toEqual(["m:api/repo:err.ts#Err.adapt"]);
    expect(net.failureOf["m:api/repo:err.ts#Err.adapt"]!.file).toBe("api/repo:err.ts");
  });

  it("a long strip is cut with \"+N\" at the end, in order and without leaving the box", () => {
    const wraps = Array.from({ length: 10 }, (_, i) => ({ name: "middlewareNumero" + i, role: "middleware", scope: "global", evidence: `repo:app.ts#L${i + 1}` }));
    const v = views({ brains: [], dependencies: [], nodes: [{ id: "e", t: "endpoint", n: "e", at: { wraps: wraps } }], edges: [] }, false, "e");
    const t = v.pullsFrom("e")!;
    expect(t.total).toBe(10);
    expect(t.rows).toBe(2);
    expect(t.more).not.toBeNull();
    expect([...t.chips.map((c) => c.w.name), ...t.more!.outside.map((w) => w.name)]).toEqual(wraps.map((w) => w.name));
    expect(t.more!.txt).toBe("+" + t.more!.outside.length);
    for (const c of [...t.chips, t.more!]) expect(c.x + c.width).toBeLessThanOrEqual(206 - 20);
  });

  it("with the page data of a real example, each piece of the chain has a card", async () => {
    const D = data(renderViewer(await graph()));
    const ep = D.nodes.find((n: any) => n.t === "endpoint" && D.edges.some((e: any) => e.s === n.id && (e.v === "reads_from" || e.v === "writes_to")));
    const v = views(D, false, ep.id);
    const net = flowNetwork({ nodes: D.nodes.map((n: any) => ({ id: n.id, type: n.t, c: 0, name: n.n })), edges: D.edges, cards: D.features || [] });
    for (const x of traceability(net, ep.id)!.nodes) expect(v.cardOf(x.id)).toContain('class="m3-box tz-card"');
  });
});
