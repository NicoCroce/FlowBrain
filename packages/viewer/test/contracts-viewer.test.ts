import { describe, expect, it } from "vitest";
import type { Graph, GraphEdge, GraphNode } from "@flowbrain/core";
import { brainsData } from "../src/brains.js";
import { viewerData, viewerDrift, type ViewerContract } from "../src/viewer.js";
import { CONTRACTS_JS } from "../src/viewer-contracts.js";
import { FILTERS_JS } from "../src/viewer-filters.js";
import { SCHEMA_JS } from "../src/viewer-schema.js";

/** The Contracts screen (the catalog of endpoints, dec. 370) with a minimal DOM. */
type Listener = (ev: { target: Record<string, unknown> }) => void;
interface Schema { html(id: string): string; brief(id: string): string; unread(id: string): string[]; example(id: string, side: string): unknown }
function mount(data: Record<string, unknown>, options: { lang?: "es"; at?: string } = {}) {
  const saved = new Map<string, string>();
  const sessionStorage = { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v) };
  const listeners: Record<string, Listener[]> = {};
  const root = { innerHTML: "", addEventListener(t: string, f: Listener) { (listeners[t] ??= []).push(f); } };
  const byId: Record<string, { n: string }> = {};
  for (const n of (data["nodes"] as Array<{ id: string; n: string }> | undefined) ?? []) byId[n.id] = n;
  const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const window = { viewerBrain: { D: data, byId: byId, esc }, filtersBrain: null as unknown, schemaBrain: null as null | Schema, contractsBrain: null as null | { show(id?: string): boolean }, brainI18n: options.lang ? { lang: options.lang } : undefined };
  const document = { getElementById: (id: string) => (id === "contracts" ? root : null) };
  new Function("window", "document", "sessionStorage", FILTERS_JS)(window, document, sessionStorage);
  new Function("window", SCHEMA_JS)(window);
  new Function("window", "document", "sessionStorage", CONTRACTS_JS)(window, document, sessionStorage);
  window.contractsBrain!.show(options.at);
  const fire = (kind: string, target: Record<string, unknown>) => (listeners[kind] ?? []).forEach((f) => f({ target }));
  const button = (attrs: Record<string, string>) => ({ closest: () => ({ getAttribute: (k: string) => attrs[k] ?? null, hasAttribute: (k: string) => k in attrs }) });
  const touch = (attrs: Record<string, string>) => fire("click", button(attrs));
  return {
    page: () => root.innerHTML,
    schema: window.schemaBrain!,
    touch,
    open: (id: string) => touch({ "data-action": "ep", "data-k": id }),
    group: (g: string) => touch({ "data-fl": "ct", "data-group": g }),
    change: (id: string, value: string) => fire("change", { id, value }),
    write: (value: string) => fire("input", { id: "ct-q", value }),
    figures: () => [...root.innerHTML.matchAll(/<div class="fd-figure[^"]*"[^>]*><b[^>]*>([^<]+)<\/b><span>([^<]+)</g)].map((m) => `${m[1]} ${m[2]}`),
    rows: () => [...root.innerHTML.matchAll(/<span class="ct-m">([^<]+)<\/span><code>([^<]+)</g)].map((m) => `${m[1]} ${m[2]}`),
    groups: () => [...root.innerHTML.matchAll(/<section class="ct-dom"><button[^>]*><span>. <b>([^<]+)</g)].map((m) => m[1]),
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
const side = (svc: string): Graph => {
  const ids = new Set([svc, "table-turno", "table-auditoria", ...eps.filter((e) => e.id.startsWith(`${svc}:`)).map((e) => e.id)]);
  return { version: 1, nodes: graph.nodes.filter((n) => ids.has(n.id)), edges: graph.edges.filter((e) => ids.has(e.from) && ids.has(e.to)) };
};
const drift = {
  callsWithoutEndpoint: [{ from: "svc-viejo", call: "GET ${api}/stock", ev: "repo-a:src/api.ts#L9", existsWithOtherMethod: ["svc-nuevo:POST:/api/turnos"] }],
  ambiguousCalls: [],
  endpointsWithoutDetectedCalls: [{ endpoint: "svc-nuevo:GET:/api/salud", ev: "repo-a:src/salud.ts#L3" }],
  indexedConsumers: { "svc-nuevo": ["svc-viejo"], "svc-viejo": [] },
  notices: ["svc-viejo no tiene consumidores indexados: no se puede decir qué endpoints suyos no se usan"],
};


// A service with everything a contract can say.
const shop: Graph = {
  version: 1,
  nodes: [
    node("svc-shop", "svc"), node("svc-web", "svc"), node("feat-orders", "feat"), node("table-orders", "table"),
    node("svc-web:screen:/checkout", "screen", { path: "/checkout" }),
    node("svc-shop:POST:/api/orders", "endpoint", { method: "POST", path: "/api/orders", evidence: "repo-shop:src/orders.ts#L10", request: "POST /api/orders:request", response: "Order", declared_in: { request: "repo-shop:src/schemas.ts#L3" } }),
    node("svc-shop:GET:/api/orders/{id}", "endpoint", { method: "GET", path: "/api/orders/{id}", evidence: "repo-shop:src/orders.ts#L30", request: null, response: "Order | null" }),
    node("svc-shop:POST:/api/users/ping", "endpoint", { method: "POST", path: "/api/users/ping", evidence: "repo-shop:src/users.ts#L3", request: null, response: "void", no_input: true }),
    node("svc-shop:POST:/api/users/upload", "endpoint", { method: "POST", path: "/api/users/upload", evidence: "repo-shop:src/users.ts#L9", request: null, response: null, declared_in: { request: "repo-shop:src/users.ts#L8" } }),
  ],
  edges: [
    edge("svc-shop:POST:/api/orders", "implements", "feat-orders"),
    edge("svc-shop:POST:/api/orders", "writes_to", "table-orders"),
    { ...edge("svc-web:screen:/checkout", "calls", "svc-shop"), endpoint: "svc-shop:POST:/api/orders", evidence: "repo-web:src/useOrder.ts#L5" },
  ],
};
const contract: ViewerContract = {
  svc: "svc-shop",
  types: {
    "POST /api/orders:request": { email: "string", "note?": "string", kind: '"gift" | "sale"', lines: "Line[]", "tags?": "string[] | undefined" },
    Line: { sku: "string", quantity: "number", parent: "Line | null" },
    Order: { id: "string", total: "number", paidAt: "Date | null", lines: "Line[]" },
  },
  rules: { "POST /api/orders:request": { email: ["email"], lines: ["min 1"] }, Line: { quantity: ["int", "min 2"] } },
};
const shopData = () => viewerData(shop, [], undefined, { ...drift, callsWithoutEndpoint: [], endpointsWithoutDetectedCalls: [], indexedConsumers: { "svc-shop": ["svc-web"] }, notices: [] }, null, [contract]);
const POST = "svc-shop:POST:/api/orders";

describe("Contracts: what an endpoint receives and returns", () => {
  it("each row says it in one line; a shape with no name of its own is read by its fields", () => {
    const { schema } = mount(shopData());
    expect(schema.brief(POST)).toBe("{ email, note, kind +2 } → Order");
    expect(schema.brief("svc-shop:GET:/api/orders/{id}")).toBe("— → Order | null");
    expect(schema.brief("svc-shop:POST:/api/users/ping")).toBe("— → —");
    expect(schema.brief("svc-shop:POST:/api/users/upload")).toBe("? → ?");
  });

  it("the example follows the types and their validations, and a type that contains itself stops", () => {
    const { schema } = mount(shopData());
    expect(schema.example(POST, "request")).toEqual({ email: "name@example.com", note: "string", kind: "gift", lines: [{ sku: "string", quantity: 2, parent: {} }], tags: ["string"] });
    expect(schema.example(POST, "response")).toMatchObject({ id: "string", total: 1, paidAt: "2026-01-31T12:00:00.000Z" });
  });

  it("the table has every field, the nested ones, what is optional and what validates it", () => {
    const h = mount(shopData()).schema.html(POST);
    expect(h).toContain("<code>email</code></td><td><code>string</code></td><td><span class=\"req\">required</span></td><td><span>valid email</span>");
    expect(h).toContain('<code>note</code></td><td><code>string</code></td><td><span class="opt">optional</span>');
    expect(h).toContain("↳ quantity");
    expect(h).toContain("<span>integer</span> · <span>min 2</span>");
    expect(h).toContain("the same fields again");
    expect(h).not.toContain("POST /api/orders:request");
  });

  it("nothing, not read and seen but not readable are three different things", () => {
    const { schema } = mount(shopData());
    expect(schema.html("svc-shop:POST:/api/users/ping")).toContain("Nothing: it takes no input.");
    const upload = schema.html("svc-shop:POST:/api/users/upload");
    expect(upload).toContain("Its schema is at <code>repo-shop:src/users.ts#L8</code>, but it is built in a way the index cannot read.");
    expect(upload).toContain("Its handler does not say what it returns");
    expect(schema.unread("svc-shop:POST:/api/users/upload")).toEqual(["request", "response"]);
    // A GET with only its route parameter has its input read: the parameter.
    expect(schema.unread("svc-shop:GET:/api/orders/{id}")).toEqual([]);
    expect(schema.html("svc-shop:GET:/api/orders/{id}")).toContain("<h5>Path</h5>");
  });
});

describe("Contracts screen: the catalog", () => {
  it("the endpoints go by the domain of their route, without what all of them share, or by feature", () => {
    const v = mount(shopData());
    expect(v.groups()).toEqual(["orders", "users"]);
    expect(v.rows()).toEqual(["POST /api/orders", "GET /api/orders/{id}", "POST /api/users/ping", "POST /api/users/upload"]);
    expect(v.figures().slice(0, 2)).toEqual(["4 endpoints", "3 of 4 with input and output read"]);
    v.touch({ "data-action": "by", "data-k": "feat" });
    expect(v.groups()).toEqual(["feat-orders", "In no feature"]);
  });

  it("open, it goes from the feature and the screen that calls it to the table, with its code", () => {
    const v = mount(shopData(), { at: POST });
    const p = v.page();
    expect(p).toContain('<a href="#/f/feat-orders">feat-orders</a>');
    expect(p).toContain("useOrder.ts:5");
    expect(p).toContain('screen <a href="#/p/svc-web%3Ascreen%3A%2Fcheckout">');
    expect(p).toContain('<small>writes to</small> <a href="#/n/table-orders">');
    expect(p).toContain("<dt>Handled at</dt>");
    expect(p).toContain("<dt>Input schema</dt>");
    v.open(POST);
    expect(v.page()).not.toContain("<dt>Handled at</dt>");
  });

  it("it is searched by the name of a field, and what was not read is a filter", () => {
    const v = mount(shopData());
    v.write("quantity");
    expect(v.rows()).toEqual(["POST /api/orders", "GET /api/orders/{id}"]);
    v.write("nada-que-coincida");
    expect(v.page()).toContain("No endpoint matches text “nada-que-coincida”.");
    v.write("");
    v.group("unread");
    expect(v.rows()).toEqual(["POST /api/users/upload"]);
    expect(v.page()).toContain("Input and output not read");
  });
});

describe("Contracts screen: the caller's side", () => {
  const calls = { outdated: [], calls: [{ ev: "repo-web:src/useOrder.ts#L5", e: POST, router: "AppRouter", sends: { type: "x", shape: { email: "string", "note?": "unknown" } }, hook: { name: "useOrder", gives: { order: "$data", create: "$send" } } }] };
  const withCalls = (c: typeof calls | { outdated: string[]; calls: [] }) => viewerData(shop, [], undefined, { ...drift, callsWithoutEndpoint: [], endpointsWithoutDetectedCalls: [], indexedConsumers: {}, notices: [], fields: { joinedCalls: 1, sameRouter: 1, compared: 0, noDifferences: 0, withDifferences: 0, notComparable: [] } }, null, c.outdated.length ? [] : [contract], c);

  it("says what each hook sends and gives, and that tRPC shares the contract instead of \"not compared\"", () => {
    const v = mount(withCalls(calls), { at: POST });
    const p = v.page();
    expect(p).toContain("Who uses it and how");
    expect(p).toContain("typed with the server's router (<code>AppRouter</code>)");
    expect(p).toContain("<code>useOrder</code>");
    expect(p).toContain("<code>email</code> <small>string</small>, <code>note</code> <small>string</small> <small>optional</small>");
    expect(p).toContain("<code>order</code> <small>what it returns</small>, <code>create</code> <small>the function that sends it</small>");
    expect(v.figures()).toContain("1 calls with the contract shared through tRPC");
    expect(v.figures().join()).not.toContain("Not compared");
    v.write("useOrder");
    expect(v.rows()).toEqual(["POST /api/orders"]);
  });

  it("an index made by an older FlowBrain says so first: nothing is \"not read\"", () => {
    const v = mount(withCalls({ outdated: ["repo-shop"], calls: [] }), { at: "svc-shop:POST:/api/users/upload" });
    expect(v.page()).toContain("Reindex to see the contracts");
    expect(v.page()).toContain("<code>repo-shop</code>");
    expect(v.page()).toContain("this index was made by an older FlowBrain");
    expect(v.page()).not.toContain("not read</span>");
    expect(v.figures()).toContain("Reindex to see input and output");
  });
});

describe("Contracts screen: drift", () => {
  it("the calls nobody handles go first and the endpoints nobody calls carry their tag; what could not be measured is said", () => {
    const v = mount(viewerData(graph, [], undefined, drift));
    expect(v.figures()).toEqual(["8 endpoints", "0 of 8 with input and output read", "1 endpoints nobody calls", "1 calls nobody handles"]);
    const p = v.page();
    expect(p).toContain("<code>GET ${api}/stock</code> <small>from svc-viejo · <code>repo-a:src/api.ts#L9</code></small>");
    expect(p).toContain("Exists with another method: <code>POST /api/turnos</code>");
    expect(p).toContain("Nothing indexed calls <strong>svc-viejo</strong>");
    expect(p).toContain("What couldn't be measured <small>1</small>");
    // A single brain did not cross with anyone: other brains are not mentioned.
    expect(p).not.toContain("another brain");
    v.group("noCalls");
    expect(v.rows()).toEqual(["GET /api/salud"]);
    expect(v.page()).toContain("Nobody calls it");
  });

  it("an ambiguous call within the brain itself is shown with its candidates", () => {
    const amb = { ...drift, ambiguousCalls: [{ from: "svc-viejo", call: "GET ${api}/turnos/{id}", ev: "repo-a:src/api.ts#L20", candidates: ["svc-viejo:GET:/turnos", "svc-viejo:GET:/turnos/{id}"] }] };
    const v = mount(viewerData(graph, [], undefined, amb));
    v.group("disputed");
    expect(v.page()).toContain("<code>GET ${api}/turnos/{id}</code>");
    expect(v.page()).toContain("Candidates: <code>");
  });

  it("with several brains, each its own drift: what another brain serves goes apart and the lack of communication is stated", () => {
    const front = { ...drift, callsWithoutEndpoint: [], connectedTo: ["back"], handledInOtherBrains: [{ brain: "back", calls: 7, endpoints: 3 }], serviceInternal: 2, disputedAcrossBrains: [{ from: "svc-viejo", call: "GET /x", ev: "repo-a:x.ts#L1", candidates: ["back/svc-a:GET:/x", "otro/svc-b:GET:/x"] }] };
    const v = mount(brainsData([{ name: "legado", unreviewed: false, graph: side("svc-viejo"), features: [], drift: front }, { name: "back", unreviewed: false, graph: side("svc-nuevo"), features: [], drift: { ...drift, connectedTo: [] } }], [], []));
    expect(v.figures()).toEqual(["8 endpoints", "0 of 8 with input and output read", "1 endpoints nobody calls", "1 calls nobody handles", "7 calls handled by another brain"]);
    v.change("ct-brain", "0");
    expect(v.figures()).toEqual(["4 endpoints", "0 of 4 with input and output read", "0 endpoints nobody calls", "0 calls nobody handles", "7 calls handled by another brain"]);
    expect(v.page()).toContain("Cross-referenced with back");
    // Declared internal calls are not drift, and it says how many were left out.
    expect(v.page()).toContain("Neither do the 2 calls to the service's own server that <code>flowbrain.yaml</code> declares internal (<code>internas</code>).");
    expect(v.page()).toContain("back <small>7 calls to 3 endpoints</small>");
    expect(v.page()).toContain("Candidates: <code>back/svc-a:GET:/x</code>, <code>otro/svc-b:GET:/x</code>");
    v.group("noEndpoint");
    expect(v.page()).toContain("Every call with a route has something that handles it.");
    v.group("");
    v.change("ct-brain", "1");
    expect(v.page()).toContain("has no active communication with any other");
  });

  const withFields = {
    ...drift,
    fields: { joinedCalls: 3, compared: 2, noDifferences: 1, withDifferences: 1, notComparable: [{ side: "body", reason: "la llamada manda un tipo sin campos que comparar", calls: 1, types: ["FormData"] }] },
    mismatchedFields: [{ call: "POST ${api}/turnos", ev: "repo-a:src/api.ts#L20", endpoint: "svc-nuevo:POST:/api/turnos", evEndpoint: "repo-b:src/turnos.ts#L8", body: { front: "NuevoTurno", back: "CrearTurno", requiredButNotSent: ["fecha"] }, response: { front: "Turno", back: "TurnoDto", differentName: ["horaInicio ↔ hora_inicio"] } }],
  };
  it("the fields that do not match are on their endpoint, with the call they come from", () => {
    const v = mount(viewerData(graph, [], undefined, withFields), { at: "svc-nuevo:POST:/api/turnos" });
    expect(v.figures()).toContain("1 with mismatched fields, of 2 compared");
    const p = v.page();
    expect(p).toContain("in the call from <code>repo-a:src/api.ts#L20</code>");
    expect(p).toContain("Body (<code>NuevoTurno</code> → <code>CrearTurno</code>): required but not sent: <code>fecha</code>");
    expect(p).toContain("different name: <code>horaInicio ↔ hora_inicio</code>");
    expect(p).toContain("Body: la llamada manda un tipo sin campos que comparar <small>1 call · <code>FormData</code></small>");
    v.group("fields");
    expect(v.rows()).toEqual(["POST /api/turnos"]);
  });

  it("with nothing compared it says so: it is not zero mismatches", () => {
    const none = { ...withFields, fields: { ...withFields.fields, compared: 0, noDifferences: 0, withDifferences: 0, reposWithoutFields: ["repo-a"] }, mismatchedFields: [] };
    const v = mount(viewerData(graph, [], undefined, none));
    expect(v.figures()).toContain("Not compared the fields of 3 calls");
    expect(v.figures().join()).not.toContain("mismatched");
    expect(v.page()).toContain("The index of repo-a is from before call fields were recorded");
  });

  it("without a code index it explains what is needed, and in Spanish too", () => {
    expect(viewerDrift(undefined)).toBeNull();
    expect(mount(viewerData(graph)).page()).toContain("There's no code index");
    const es = mount(viewerData(graph, [], undefined, drift), { lang: "es" });
    expect(es.figures()).toEqual(["8 endpoints", "0 de 8 con entrada y salida leídas", "1 endpoints que nadie llama", "1 llamadas que nadie atiende"]);
    expect(es.page()).toContain("Qué recibe y qué devuelve cada endpoint");
  });
});
