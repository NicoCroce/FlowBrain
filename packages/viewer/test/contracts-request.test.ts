import { resolveObjectURL } from "node:buffer";
import { describe, expect, it } from "vitest";
import { agentCount } from "./agent-helper.js";
import type { Graph, GraphNode } from "@flowbrain/core";
import { brainsData } from "../src/brains.js";
import type { ViewerDrift } from "../src/viewer.js";
import { CONTRACTS_JS } from "../src/viewer-contracts.js";
import { FILTERS_JS } from "../src/viewer-filters.js";
import { SCHEMA_JS } from "../src/viewer-schema.js";
import { REQUEST_JS } from "../src/viewer-request.js";

/**
 * Contracts' drift adds its problems to the agent request (the single component, dec. 232) and marks an endpoint
 * "Unused on purpose". The screen runs with a minimal DOM, together with the request component.
 */
const OF_REQUEST = new Set(["panel", "close-panel", "remove", "empty", "request-all", "download-list", "cancel-run", "close-run"]);
type Listener = (ev: { target: Record<string, unknown> }) => void;
type Fetch = (url: string, init: { method: string; body?: string }) => Promise<unknown>;
function mount(data: Record<string, unknown>, options: { editing?: unknown; fetch?: Fetch; local?: Map<string, string> } = {}) {
  const saved = new Map<string, string>();
  const sessionStorage = { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v) };
  const local = options.local ?? new Map<string, string>();
  const localStorage = { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v) };
  const elements = new Map<string, { innerHTML: string; listeners: Record<string, Listener>; addEventListener(t: string, f: Listener): void }>();
  const el = (id: string) => {
    if (!elements.has(id)) {
      const e = { innerHTML: "", listeners: {} as Record<string, Listener>, addEventListener(t: string, f: Listener) { e.listeners[t] = f; } };
      elements.set(id, e);
    }
    return elements.get(id)!;
  };
  const byId: Record<string, { n: string }> = {};
  for (const n of (data["nodes"] as Array<{ id: string; n: string }> | undefined) ?? []) byId[n.id] = n;
  const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const window = { viewerBrain: { D: data, byId: byId, esc }, filtersBrain: null as unknown, contractsBrain: null as null | { show(): void }, FLOWBRAIN_EDITING: options.editing };
  const downloaded: Array<{ name: string; text: () => Promise<string> }> = [];
  const doc = { getElementById: el, body: { appendChild() {}, removeChild() {} }, createElement: () => ({ href: "", download: "", click() { const h = this.href; downloaded.push({ name: this.download, text: () => resolveObjectURL(h)!.text() }); } }) };
  const root = el("contracts");
  let html = "";
  Object.defineProperty(root, "innerHTML", {
    get: () => html,
    set: (v: string) => {
      html = v;
      const i = v.indexOf('<div id="ct-list">');
      el("ct-list").innerHTML = i < 0 ? "" : v.slice(i);
    },
  });
  new Function("window", "document", "sessionStorage", FILTERS_JS)(window, doc, sessionStorage);
  new Function("window", "document", "localStorage", "fetch", REQUEST_JS)(window, doc, localStorage, options.fetch);
  new Function("window", SCHEMA_JS)(window);
  new Function("window", "document", "sessionStorage", CONTRACTS_JS)(window, doc, sessionStorage);
  window.contractsBrain!.show();
  // The list is repainted on its own: the page is what is above it and the list as it is now.
  const page = () => (html.includes('<div id="ct-list">') ? html.slice(0, html.indexOf('<div id="ct-list">')) + el("ct-list").innerHTML : html);
  const button = (attrs: Record<string, string>) => ({ closest: () => ({ getAttribute: (k: string) => attrs[k] ?? null, hasAttribute: (k: string) => k in attrs }) });
  return {
    page: page,
    touch: (attrs: Record<string, string>) => (OF_REQUEST.has(attrs["data-action"] ?? "") ? el(attrs["data-action"] === "panel" ? "request-tray" : "request-panel") : root).listeners["click"]!({ target: button(attrs) }),
    panel: () => el("request-panel").innerHTML,
    tray: () => el("request-tray").innerHTML,
    downloaded: downloaded,
    // The data-k of the page's "Request" buttons, in order.
    buttons: () => [...page().matchAll(/data-action="request" data-type="drift" data-k="([^"]+)"/g)].map((m) => m[1]!.replace(/&#124;/g, "|").replace(/&#36;/g, "$")),
  };
}

const node = (id: string, kind: GraphNode["type"], attributes: Record<string, unknown> = {}): GraphNode => ({ updated: null, aliases: [], attributes: attributes, status: "active", id, name: id, origin: "parser", page: null, summary: null, technology: [], type: kind, verified: null });
const graph: Graph = {
  version: 1,
  nodes: [node("svc-api", "svc"), node("svc-web", "svc"), node("svc-api:GET:/salud", "endpoint", { method: "GET", path: "/salud" }), node("svc-api:POST:/hook", "endpoint", { method: "POST", path: "/hook" }), node("svc-api:GET:/pedidos", "endpoint", { method: "GET", path: "/pedidos" })],
  edges: [],
};
const drift: ViewerDrift = {
  callsWithoutEndpoint: [{ from: "svc-web", call: "GET ${API}/request-old", ev: "repo-web:src/cliente.ts#L6", existsWithOtherMethod: ["svc-api:GET:/pedidos"] }],
  ambiguousCalls: [],
  endpointsWithoutDetectedCalls: [{ endpoint: "svc-api:GET:/salud", ev: "repo-api:src/app.ts#L5" }, { endpoint: "svc-api:POST:/hook", ev: "repo-api:src/app.ts#L4" }],
  indexedConsumers: { "svc-api": ["svc-web"] },
  fields: { joinedCalls: 1, compared: 1, noDifferences: 0, withDifferences: 1, notComparable: [] },
  mismatchedFields: [{ call: "GET /pedidos", ev: "repo-web:src/cliente.ts#L3", endpoint: "svc-api:GET:/pedidos", evEndpoint: "repo-api:src/app.ts#L3", response: { front: "Pedido", back: "PedidoDto", expectedButMissing: ["total"] } }],
  notices: [],
};
const data = (d: ViewerDrift = drift) => brainsData([{ name: "tienda", unreviewed: false, graph, features: [], drift: d }], [], []) as unknown as Record<string, unknown>;
const agent = { providers: [{ id: "claude-code", name: "Claude Code", models: [{ id: "claude-opus-5-5", name: "Opus 5.5", default: true, costByDriftUsd: 0.3 }] }] };
const open = (ep: string) => ({ "data-action": "ep", "data-k": `tienda/svc-api:${ep}` });
const group = (g: string) => ({ "data-fl": "ct", "data-group": g });
const K_BROKEN = "p|noEndpoint|0|repo-web:src/cliente.ts#L6|GET ${API}/request-old";
const responder = (requests: Array<{ url: string; body: Record<string, unknown> | null }>, extra: Record<string, unknown> = {}): Fetch => (url, init) => {
  requests.push({ url, body: init.body ? (JSON.parse(init.body) as Record<string, unknown>) : null });
  const json = url === "/api/agent/run" ? { run: { id: "l1", type: "drift", status: "running" }, jobs: [] } : url === "/api/edit" ? { written: "tienda/not-product.yaml", ...extra } : { jobs: [], runs: [] };
  return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(json) });
};

describe("Contracts: the drift in the agent request", () => {
  it("each problem has its light-blue \"Request\" button, and each kind asks for all the ones in view", () => {
    const v = mount(data());
    // Closed, an endpoint only shows its tag; the calls nobody handles have their own block.
    expect(v.buttons()).toEqual(["s|noEndpoint", K_BROKEN]);
    v.touch(open("GET:/salud"));
    v.touch(open("GET:/pedidos"));
    expect(v.buttons()).toEqual(["s|noEndpoint", K_BROKEN, "p|fields|0|repo-web:src/cliente.ts#L3|GET /pedidos", "p|noCalls|0|tienda/svc-api:GET:/salud"]);
    v.touch(group("noCalls"));
    expect(v.buttons()).toEqual(["s|noCalls", "p|noCalls|0|tienda/svc-api:GET:/salud"]);
    expect(v.page()).toContain("Request the 2");
    // Without a server it cannot be marked: adding does work (it comes out as .md).
    expect(v.page()).not.toContain('data-action="unused"');
  });

  it("\"Request\" adds the card (what is broken, where, Remove) and the button becomes \"✔ In the request\"; the .md carries the rules", async () => {
    const v = mount(data());
    v.touch({ "data-action": "request", "data-type": "drift", "data-k": K_BROKEN });
    expect(v.panel()).toContain("Nobody handles them");
    expect(v.panel()).toContain("<code>repo-web:src/cliente.ts#L6</code>");
    expect(v.panel()).toContain('data-action="remove" data-type="drift"');
    expect(agentCount(v.tray())).toBe("1");
    v.touch(group("noCalls"));
    v.touch({ "data-action": "request", "data-type": "drift", "data-k": "s|noCalls" });
    expect(agentCount(v.tray())).toBe("3");
    v.touch({ "data-action": "download-list" });
    expect(v.downloaded[0]!.name).toBe("drift-fixes.md");
    const md = await v.downloaded[0]!.text();
    expect(md).toContain("# Contract drift to fix");
    expect(md).toContain("**Never make a destructive change.**");
    expect(md).toContain("- **endpoint nobody calls**: Look for who uses it");
    expect(md).toContain("### tienda / repo-api");
    expect(md).toContain("- [ ] call nobody serves: GET ${API}/request-old at repo-web:src/cliente.ts#L6. Nobody serves this call, made from svc-web. It exists with another method: GET /pedidos.");
    expect(md).toContain("- [ ] endpoint nobody calls: svc-api:GET:/salud at repo-api:src/app.ts#L5. No indexed consumer calls this endpoint (its service is called by svc-web).");
    expect(md).toContain("## When done");
  });

  it("served with an agent: it estimates the cost per problem and \"Request all\" sends a \"drift\" batch", async () => {
    const requests: Array<{ url: string; body: Record<string, unknown> | null }> = [];
    const v = mount(data(), { editing: { token: "t", agent: agent }, fetch: responder(requests) });
    v.touch({ "data-action": "request", "data-type": "drift", "data-k": K_BROKEN });
    v.touch({ "data-action": "request", "data-type": "drift", "data-k": "s|fields" });
    expect(v.panel()).toContain("≈ US$ 0.60");
    expect(v.panel()).toContain("In 1 batch of up to 10 problems of the same repo");
    v.touch({ "data-action": "request-all" });
    await new Promise((ok) => setTimeout(ok, 0));
    const run = requests.find((p) => p.url === "/api/agent/run")!.body!;
    expect(run).toMatchObject({ type: "drift", provider: "claude-code", model: "claude-opus-5-5" });
    expect(run["problems"]).toEqual([
      { brain: "tienda", class: "noEndpoint", ev: "repo-web:src/cliente.ts#L6", call: "GET ${API}/request-old", what: "Nobody serves this call, made from svc-web. It exists with another method: GET /pedidos." },
      { brain: "tienda", class: "fields", ev: "repo-web:src/cliente.ts#L3", call: "GET /pedidos", what: "Response (Pedido -> PedidoDto): expected but missing: total. Endpoint svc-api:GET:/pedidos, handled at repo-api:src/app.ts#L3." },
    ]);
  });

  it("\"Unused on purpose\" saves the mark, removes the endpoint from the drift and from the request, and is undone from the same screen", async () => {
    const requests: Array<{ url: string; body: Record<string, unknown> | null }> = [];
    const v = mount(data(), { editing: { token: "t", agent: agent }, fetch: responder(requests) });
    const k = "noCalls|0|tienda/svc-api:POST:/hook";
    v.touch(open("POST:/hook"));
    v.touch({ "data-action": "request", "data-type": "drift", "data-k": "p|" + k });
    expect(agentCount(v.tray())).toBe("1");
    v.touch({ "data-action": "unused", "data-k": k });
    await new Promise((ok) => setTimeout(ok, 0));
    expect(requests.find((p) => p.url === "/api/edit")!.body).toEqual({ type: "not_product", brain: "tienda", entry: "svc-api:POST:/hook", reason: "unused" });
    expect(v.buttons()).not.toContain("p|" + k);
    expect(v.page()).toContain("Unused on purpose");
    expect(v.page()).toContain("is marked as unused on purpose and left the drift");
    expect(v.page()).toContain('data-action="undo-unused" data-c="0" data-e="tienda/svc-api:POST:/hook"');
    expect(agentCount(v.tray())).not.toBe("1");
    v.touch({ "data-action": "undo-unused", "data-c": "0", "data-e": "tienda/svc-api:POST:/hook" });
    await new Promise((ok) => setTimeout(ok, 0));
    expect(requests.filter((p) => p.url === "/api/edit")[1]!.body).toEqual({ type: "not_product", brain: "tienda", entry: "svc-api:POST:/hook", reason: null });
    expect(v.buttons()).toContain("p|" + k);
    expect(v.page()).not.toContain('data-action="undo-unused"');
  });

  it("what arrives already marked is listed apart and undone; if someone calls it, it does not return to the drift", async () => {
    const requests: Array<{ url: string; body: Record<string, unknown> | null }> = [];
    const marked = { ...drift, endpointsWithoutDetectedCalls: [drift.endpointsWithoutDetectedCalls[0]!], intentionallyUnused: [{ endpoint: "svc-api:POST:/hook", ev: "repo-api:src/app.ts#L4", nobodyCallsIt: false }] };
    const v = mount(data(marked), { editing: { token: "t", agent: agent }, fetch: responder(requests) });
    v.touch(open("POST:/hook"));
    expect(v.page()).toContain("Unused on purpose");
    v.touch({ "data-action": "undo-unused", "data-c": "0", "data-e": "tienda/svc-api:POST:/hook" });
    await new Promise((ok) => setTimeout(ok, 0));
    expect(v.buttons()).not.toContain("p|noCalls|0|tienda/svc-api:POST:/hook");
    expect(v.page()).toContain("is no longer marked.");
  });

  it("on load, what is no longer in the drift leaves the saved request", () => {
    const local = new Map<string, string>();
    const v = mount(data(), { local });
    v.touch({ "data-action": "request", "data-type": "drift", "data-k": K_BROKEN });
    const sin = { ...drift, callsWithoutEndpoint: [] };
    const other = mount(data(sin), { local });
    expect(agentCount(other.tray())).not.toBe("1");
  });
});
