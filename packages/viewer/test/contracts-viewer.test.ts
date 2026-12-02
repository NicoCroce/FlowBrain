import { describe, expect, it } from "vitest";
import { createContext, parity, parityBetween, type Graph, type GraphEdge, type GraphNode } from "@flowbrain/core";
import { brainsData } from "../src/brains.js";
import { viewerData, viewerDrift } from "../src/viewer.js";
import { CONTRACTS_JS } from "../src/viewer-contracts.js";
import { FILTERS_JS } from "../src/viewer-filters.js";

/** The Contracts screen with a minimal DOM. Parity is computed on the page: here it is checked that it matches the engine. */
type Listener = (ev: { target: Record<string, unknown> }) => void;
interface ParityJs { between: boolean; endpoints: { old: number; new: number; migrated: number; missing: string[]; onlyInNew: string[]; differ: unknown[] }; unmigratedTables: string[] }
function mount(data: Record<string, unknown>, lang?: "es") {
  const saved = new Map<string, string>();
  const sessionStorage = { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v) };
  const listeners: Record<string, Listener[]> = {};
  const root = { innerHTML: "", addEventListener(t: string, f: Listener) { (listeners[t] ??= []).push(f); } };
  const byId: Record<string, { n: string }> = {};
  for (const n of (data["nodes"] as Array<{ id: string; n: string }> | undefined) ?? []) byId[n.id] = n;
  const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const window = { viewerBrain: { D: data, byId: byId, esc }, filtersBrain: null as unknown, contractsBrain: null as null | { show(): void; parity(v: string, n: string): ParityJs }, brainI18n: lang ? { lang } : undefined };
  const document = { getElementById: (id: string) => (id === "contracts" ? root : null) };
  new Function("window", "document", "sessionStorage", FILTERS_JS)(window, document, sessionStorage);
  new Function("window", "document", "sessionStorage", CONTRACTS_JS)(window, document, sessionStorage);
  window.contractsBrain!.show();
  const fire = (kind: string, target: Record<string, unknown>) => (listeners[kind] ?? []).forEach((f) => f({ target }));
  const button = (attrs: Record<string, string>) => ({ closest: () => ({ getAttribute: (k: string) => attrs[k] ?? null, hasAttribute: (k: string) => k in attrs }) });
  return {
    page: () => root.innerHTML,
    parity: window.contractsBrain!.parity,
    touch: (attrs: Record<string, string>) => fire("click", button(attrs)),
    change: (id: string, value: string) => fire("change", { id, value }),
    write: (value: string) => fire("input", { id: "ct-q", value }),
    figures: () => [...root.innerHTML.matchAll(/<div class="fd-figure[^"]*"[^>]*><b[^>]*>([^<]+)<\/b><span>([^<]+)</g)].map((m) => `${m[1]} ${m[2]}`),
  };
}

const node = (id: string, kind: GraphNode["type"], attributes: Record<string, unknown> = {}): GraphNode => ({ updated: null, aliases: [], attributes: attributes, status: "active", id, name: id, origin: "parser", page: null, summary: null, technology: [], type: kind, verified: null });
const edge = (sinceValue: string, verb: GraphEdge["verb"], to: string): GraphEdge => ({ confidence: 0.9, data: null, from: sinceValue, endpoint: null, status: "active", evidence: null, to: to, origin: "parser", verb: verb });
const ep = (svc: string, method: string, path: string) => node(`${svc}:${method}:${path}`, "endpoint", { method: method, path: path });
const eps = [ep("svc-viejo", "GET", "/turnos"), ep("svc-viejo", "GET", "/turnos/{id}"), ep("svc-viejo", "POST", "/turnos"), ep("svc-viejo", "DELETE", "/turnos/{id}"), ep("svc-nuevo", "GET", "/api/turnos"), ep("svc-nuevo", "GET", "/api/turnos/{turnoId}"), ep("svc-nuevo", "POST", "/api/turnos"), ep("svc-nuevo", "GET", "/api/salud")];
const graph: Graph = {
  version: 1,
  nodes: [node("svc-viejo", "svc"), node("svc-nuevo", "svc"), node("table-turno", "table"), node("table-auditoria", "table"), ...eps],
  edges: [
    ...eps.map((e) => edge(e.id.slice(0, e.id.indexOf(":")), "contains", e.id)),
    edge("svc-viejo:POST:/turnos", "writes_to", "table-turno"),
    edge("svc-viejo:POST:/turnos", "writes_to", "table-auditoria"),
    edge("svc-nuevo:POST:/api/turnos", "writes_to", "table-turno"),
  ],
};
const side = (svc: string, rename = false): Graph => {
  const ids = new Set([svc, "table-turno", "table-auditoria", ...eps.filter((e) => e.id.startsWith(`${svc}:`)).map((e) => e.id)]);
  const g: Graph = { version: 1, nodes: graph.nodes.filter((n) => ids.has(n.id)), edges: graph.edges.filter((e) => ids.has(e.from) && ids.has(e.to)) };
  return rename ? (JSON.parse(JSON.stringify(g).replaceAll("table-turno", "table-Tur_no")) as Graph) : g;
};
const drift = {
  callsWithoutEndpoint: [{ from: "svc-viejo", call: "GET ${api}/stock", ev: "repo-a:src/api.ts#L9", existsWithOtherMethod: ["svc-nuevo:POST:/api/turnos"] }],
  ambiguousCalls: [],
  endpointsWithoutDetectedCalls: [{ endpoint: "svc-nuevo:GET:/api/salud", ev: "repo-a:src/salud.ts#L3" }],
  indexedConsumers: { "svc-nuevo": ["svc-viejo"], "svc-viejo": [] },
  notices: ["svc-viejo no tiene consumidores indexados: no se puede decir qué endpoints suyos no se usan"],
};

describe("Contracts screen: parity", () => {
  it("it matches the engine, within a single brain", () => {
    const v = mount(viewerData(graph));
    const js = v.parity("svc-viejo", "svc-nuevo"), engine = parity(createContext(graph, [], new Map()), { old: "svc-viejo", new: "svc-nuevo" });
    expect([js.endpoints.old, js.endpoints.new, js.endpoints.migrated]).toEqual([engine.endpoints.total.old, engine.endpoints.total.new, engine.endpoints.total.migrated]);
    expect(js.endpoints.missing).toEqual(engine.endpoints.missing);
    expect(js.endpoints.onlyInNew).toEqual(engine.endpoints.onlyInNew);
    expect(js.endpoints.differ).toEqual(engine.endpoints.differInTables);
    expect(js.unmigratedTables).toEqual(engine.unmigratedTables);
    expect(js.between).toBe(false);
  });

  it("and across brains, with the same table under another id in each", () => {
    const gv = side("svc-viejo"), gn = side("svc-nuevo", true);
    const v = mount(brainsData([{ name: "legado", unreviewed: false, graph: gv, features: [] }, { name: "back", unreviewed: false, graph: gn, features: [] }], [], []));
    const js = v.parity("legado/svc-viejo", "back/svc-nuevo");
    const engine = parityBetween({ ctx: createContext(gv, [], new Map()), svc: "svc-viejo", brain: "legado" }, { ctx: createContext(gn, [], new Map()), svc: "svc-nuevo", brain: "back" });
    expect(js.between).toBe(true);
    expect(js.endpoints.missing).toEqual(engine.endpoints.missing.map((id) => `legado/${id}`));
    expect(js.endpoints.onlyInNew).toEqual(engine.endpoints.onlyInNew.map((id) => `back/${id}`));
    // `tabla-turno` and `tabla-Tur_no` are the same: the only thing that differs is the audit.
    expect(js.endpoints.differ).toEqual([{ old: "legado/svc-viejo:POST:/turnos", new: "back/svc-nuevo:POST:/api/turnos", onlyOld: ["writes_to legado/table-auditoria"], onlyNew: [] }]);
    expect(js.unmigratedTables).toEqual(["legado/table-auditoria"]);
    expect(engine.unmigratedTables).toEqual(["table-auditoria"]);
  });

  it("the two services are chosen and it shows what is missing, what is extra and where the tables change", () => {
    const v = mount(viewerData(graph));
    v.touch({ "data-tab": "parity" });
    expect(v.page()).toContain("Choose both services");
    expect(v.page()).toContain('<option value="svc-viejo">svc-viejo (4 endpoints)</option>');
    v.change("ct-old", "svc-viejo");
    v.change("ct-new", "svc-viejo");
    expect(v.page()).toContain("You chose the same service on both sides");
    v.change("ct-new", "svc-nuevo");
    expect(v.figures()).toEqual(["3 of 4 endpoints already on the other side (75 %)", "1 not migrated yet", "1 only in the new one", "1 migrated but touching different tables"]);
    expect(v.page()).toContain("<code>DELETE /turnos/{id}</code>");
    expect(v.page()).toContain("Only the old one writes to <code>table-auditoria</code>");
    expect(v.page()).toContain("Tables the new one doesn't touch yet <small>1</small>");
    // Without screens on either side, that block is not shown.
    expect(v.page()).not.toContain("<h2>Pantallas</h2>");
    v.touch({ "data-action": "invert" });
    expect(v.figures()[0]).toBe("3 of 4 endpoints already on the other side (75 %)");
    expect(v.page()).toContain("<code>GET /api/salud</code>");
    v.write("nada-que-coincida");
    expect(v.page()).toContain("Nothing matches text “nada-que-coincida”.");
  });

  it("in Spanish: the usual texts", () => {
    const v = mount(viewerData(graph), "es");
    v.touch({ "data-tab": "parity" });
    expect(v.page()).toContain("Elegí los dos servicios");
    v.change("ct-old", "svc-viejo");
    v.change("ct-new", "svc-nuevo");
    expect(v.figures()).toEqual(["3 de 4 endpoints ya están del otro lado (75 %)", "1 faltan migrar", "1 solo en el nuevo", "1 migrados que tocan tablas distintas"]);
    v.write("nada-que-coincida");
    expect(v.page()).toContain("Ninguno coincide con texto «nada-que-coincida».");
    expect(mount(viewerData(graph, [], undefined, drift), "es").figures()).toEqual(["1 llamadas que nadie atiende", "1 endpoints que nadie llama"]);
  });

  it("with a single service it says there is nothing to compare with", () => {
    const v = mount(viewerData(side("svc-viejo")));
    v.touch({ "data-tab": "parity" });
    expect(v.page()).toContain("there's only one (svc-viejo)");
  });
});

describe("Contracts screen: drift", () => {
  it("it shows the calls nobody serves and the endpoints nobody calls, and what could not be measured", () => {
    const v = mount(viewerData(graph, [], undefined, drift));
    expect(v.figures()).toEqual(["1 calls nobody handles", "1 endpoints nobody calls"]);
    const p = v.page();
    expect(p).toContain("<code>GET ${api}/stock</code> <small>from svc-viejo · <code>repo-a:src/api.ts#L9</code></small>");
    expect(p).toContain("Exists with another method: <code>POST /api/turnos</code>");
    expect(p).toContain("svc-nuevo <small>called by svc-viejo</small>");
    expect(p).toContain("<code>GET /api/salud</code>");
    expect(p).toContain("Nothing indexed calls this service");
    expect(p).toContain("What couldn't be measured <small>1</small>");
    // A single brain did not cross with anyone: other brains are not mentioned.
    expect(p).not.toContain("another brain");
  });

  it("an ambiguous call within the brain itself is shown with its candidates", () => {
    const amb = { ...drift, ambiguousCalls: [{ from: "svc-viejo", call: "GET ${api}/turnos/{id}", ev: "repo-a:src/api.ts#L20", candidates: ["svc-viejo:GET:/turnos", "svc-viejo:GET:/turnos/{id}"] }] };
    const p = mount(viewerData(graph, [], undefined, amb)).page();
    expect(p).toContain("<code>GET ${api}/turnos/{id}</code>");
    expect(p).toContain("Candidates: <code>");
    expect(p).toContain("/turnos/{id}</code>");
  });

  it("with several brains, each its own drift: what another brain serves goes apart and the lack of communication is stated", () => {
    const front = { ...drift, callsWithoutEndpoint: [], connectedTo: ["back"], handledInOtherBrains: [{ brain: "back", calls: 7, endpoints: 3 }], serviceInternal: 2, disputedAcrossBrains: [{ from: "svc-viejo", call: "GET /x", ev: "repo-a:x.ts#L1", candidates: ["back/svc-a:GET:/x", "otro/svc-b:GET:/x"] }] };
    const d = brainsData([{ name: "legado", unreviewed: false, graph: side("svc-viejo"), features: [], drift: front }, { name: "back", unreviewed: false, graph: side("svc-nuevo"), features: [], drift: { ...drift, connectedTo: [] } }], [], []);
    expect((d.drift as Array<{ c: number }>).map((x) => x.c)).toEqual([0, 1]);
    const v = mount(d);
    // With no brain chosen, it adds both; the statistics compare them.
    expect(v.figures()).toEqual(["1 calls nobody handles", "7 calls handled by another brain", "1 disputed between brains", "2 endpoints nobody calls"]);
    expect(v.page()).toContain("<h2>By brain</h2>");
    v.change("ct-brain", "0");
    expect(v.figures()).toEqual(["0 calls nobody handles", "7 calls handled by another brain", "1 disputed between brains", "1 endpoints nobody calls"]);
    expect(v.page()).toContain("Cross-referenced with back");
    // Declared internal calls are not drift, and it says how many were left out.
    expect(v.page()).toContain("Neither do the 2 calls to the service's own server that <code>flowbrain.yaml</code> declares internal (<code>internas</code>).");
    expect(v.page()).toContain("Every call with a route has something that handles it.");
    expect(v.page()).toContain("back <small>7 calls to 3 endpoints</small>");
    expect(v.page()).toContain("Candidates: <code>back/svc-a:GET:/x</code>, <code>otro/svc-b:GET:/x</code>");
    v.change("ct-brain", "1");
    expect(v.page()).toContain("has no active communication with any other");
    expect(v.figures()[0]).toBe("1 calls nobody handles");
  });

  it("it shows the fields that do not match, with evidence from both sides, and what could not be compared", () => {
    const withFields = {
      ...drift,
      fields: { joinedCalls: 3, compared: 2, noDifferences: 1, withDifferences: 1, notComparable: [{ side: "body", reason: "la llamada manda un tipo sin campos que comparar", calls: 1, types: ["FormData"] }] },
      mismatchedFields: [{ call: "POST ${api}/turnos", ev: "repo-a:src/api.ts#L20", endpoint: "svc-nuevo:POST:/api/turnos", brain: "back", evEndpoint: "repo-b:src/turnos.ts#L8", body: { front: "NuevoTurno", back: "CrearTurno", requiredButNotSent: ["fecha"] }, response: { front: "Turno", back: "TurnoDto", differentName: ["horaInicio ↔ hora_inicio"] } }],
    };
    const v = mount(viewerData(graph, [], undefined, withFields));
    expect(v.figures()).toContain("1 with mismatched fields");
    const p = v.page();
    expect(p).toContain("Mismatched fields <small>1</small>");
    expect(p).toContain("<code>POST ${api}/turnos</code> <small>→ <code>back/POST /api/turnos</code> · call <code>repo-a:src/api.ts#L20</code> · handler <code>repo-b:src/turnos.ts#L8</code></small>");
    expect(p).toContain("Body (<code>NuevoTurno</code> → <code>CrearTurno</code>): required but not sent: <code>fecha</code>");
    expect(p).toContain("different name: <code>horaInicio ↔ hora_inicio</code>");
    expect(p).toContain("Body: la llamada manda un tipo sin campos que comparar <small>1 call · <code>FormData</code></small>");
    // A drift without the comparison (computed earlier) says so instead of showing an empty list.
    expect(mount(viewerData(graph, [], undefined, drift)).page()).toContain("doesn't include the field comparison");
    // An older index: it is told by an engine datum (`reposWithoutFields`, dec. 315), not the text of a notice, and it is read in
    // the section in the viewer's language.
    const old = { ...withFields, fields: { ...withFields.fields, reposWithoutFields: ["repo-a"] }, mismatchedFields: [] };
    expect(mount(viewerData(graph, [], undefined, old)).page()).toMatch(/Mismatched fields <small>0<\/small><\/h3><\/summary><p class="notice">The index of repo-a is from before call fields were recorded/);
    // A notice that speaks of call fields but not of an old index is no longer confused with one.
    const otherNotice = { ...withFields, notices: ["the fields of calls coming from other brains are compared in the drift of the calling brain"] };
    expect(mount(viewerData(graph, [], undefined, otherNotice)).page()).not.toContain("<p class=\"aviso\">the fields of calls coming from other brains");
  });

  it("without a code index it explains what is needed", () => {
    expect(viewerDrift(undefined)).toBeNull();
    expect(mount(viewerData(graph)).page()).toContain("There's no code index");
  });
});
