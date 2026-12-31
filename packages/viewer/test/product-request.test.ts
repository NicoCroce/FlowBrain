import { resolveObjectURL } from "node:buffer";
import { describe, expect, it } from "vitest";
import { agentCount } from "./agent-helper.js";
import { SPECS_JS } from "../src/viewer-specs.js";
import { FILTERS_JS } from "../src/viewer-filters.js";
import { REQUEST_JS } from "../src/viewer-request.js";
import { PRODUCT_JS } from "../src/viewer-product.js";

/**
 * Features in the agent request (the single component, dec. 233): "Request description" on the card, "Request all
 * N" in the catalog, Specifications' "write" request with its same key, and on the empty screen, proposing the
 * features of each brain. Features and Specifications are run with a minimal DOM, together with the component.
 */
const OF_REQUEST = new Set(["panel", "close-panel", "remove", "empty", "request-all", "download-list", "cancel-run", "close-run"]);
type Listener = (ev: { target: Record<string, unknown> }) => void;
type Fetch = (url: string, init: { method: string; body?: string }) => Promise<unknown>;
function mount(data: Record<string, unknown>, options: { editing?: unknown; fetch?: Fetch; local?: Map<string, string>; pieces?: unknown } = {}) {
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
  const window = { viewerBrain: { D: data, byId: byId, esc }, productBrain: null as null | { show(h: string, tab?: string): void }, specsBrain: null as null | { show(f?: string | null): void }, FLOWBRAIN_EDITING: options.editing, pieceBrain: options.pieces, scrollTo() {} };
  const downloaded: Array<{ name: string; text: () => Promise<string> }> = [];
  const doc = { getElementById: el, body: { appendChild() {}, removeChild() {} }, createElement: () => ({ href: "", download: "", click() { const h = this.href; downloaded.push({ name: this.download, text: () => resolveObjectURL(h)!.text() }); } }) };
  const root = el("product");
  const specs = el("specs");
  let html = "", htmlIs = "";
  Object.defineProperty(root, "innerHTML", {
    get: () => html,
    set: (v: string) => {
      html = v;
      const i = v.indexOf('<div id="cards">');
      el("cards").innerHTML = i < 0 ? "" : v.slice(i);
    },
  });
  Object.defineProperty(specs, "innerHTML", {
    get: () => htmlIs,
    set: (v: string) => {
      htmlIs = v;
      const i = v.indexOf('<div id="sp-list">');
      el("sp-list").innerHTML = i < 0 ? "" : v.slice(i);
    },
  });
  new Function("window", "document", "sessionStorage", FILTERS_JS)(window, doc, sessionStorage);
  new Function("window", "document", "localStorage", "fetch", REQUEST_JS)(window, doc, localStorage, options.fetch);
  new Function("window", "document", "sessionStorage", PRODUCT_JS)(window, doc, sessionStorage);
  new Function("window", "document", "sessionStorage", "localStorage", "fetch", SPECS_JS)(window, doc, sessionStorage, localStorage, options.fetch);
  const button = (attrs: Record<string, string>) => ({ closest: () => ({ getAttribute: (k: string) => attrs[k] ?? null, hasAttribute: (k: string) => k in attrs }) });
  const buttons = (h: string) => [...h.matchAll(/data-action="request" data-type="([^"]+)" data-k="([^"]+)" data-et="([^"]+)" aria-pressed="(true|false)"/g)].map((m) => ({ type: m[1], k: m[2], et: m[3], already: m[4] === "true" }));
  return {
    go: (h: string, tab?: string) => window.productBrain!.show(h, tab),
    specs: () => { window.specsBrain!.show(); return htmlIs; },
    page: () => root.innerHTML,
    buttons: () => buttons(root.innerHTML),
    buttonsIs: () => buttons(htmlIs),
    touch: (attrs: Record<string, string>) => (OF_REQUEST.has(attrs["data-action"] ?? "") ? el(attrs["data-action"] === "panel" ? "request-tray" : "request-panel") : root).listeners["click"]!({ target: button(attrs) }),
    panel: () => el("request-panel").innerHTML,
    tray: () => el("request-tray").innerHTML,
    local,
    downloaded: downloaded,
  };
}

const feat = (id: string, extra: Record<string, unknown> = {}) => ({
  id, exposes: [], uses: [], data: [], usesFeatures: [], usedBy: [], code: [], files: 3, walks: [], domain: [], implement: [], tests: [], body: "", cases: [], specs: [], ...extra,
});
// feat-pagos in two brains: in front with a description, in back without; feat-envios (front) with no description or anything written.
const withFeatures = () => ({
  brains: [{ name: "front" }, { name: "back" }],
  nodes: [{ id: "front/feat-pagos", n: "Pagos", c: 0, r: "Cobrar el carrito." }, { id: "back/feat-pagos", n: "Pagos", c: 1, r: "Draft: generado" }, { id: "front/feat-envios", n: "Envíos", c: 0 }],
  edges: [],
  features: [
    feat("front/feat-pagos", { specs: [{ id: "vencida", text: "No se paga con tarjeta vencida.", type: "business", status: "proposed", files: [], tests: [], broken: [] }] }),
    feat("back/feat-pagos"),
    feat("front/feat-envios", { exposes: ["front/svc:GET:/shipments"] }),
  ],
});
// Without any feature: two brains, each with its repo.
const empty = () => ({ brains: [{ name: "tienda" }, { name: "admin" }], nodes: [{ id: "shop/repo-api", n: "repo-api", t: "repo", c: 0 }, { id: "admin/repo-admin", n: "repo-admin", t: "repo", c: 1 }], edges: [], features: [] });
const agent = { providers: [{ id: "claude-code", name: "Claude Code", models: [{ id: "claude-opus-5-5", name: "Opus 5.5", default: true, costByPageUsd: { group: 0.15, write: 1.2, fix: 0.25, feature: 0.22, propose: 2.5 } }] }] };
const responder = (requests: Array<{ url: string; body: Record<string, unknown> | null }>): Fetch => (url, init) => {
  requests.push({ url, body: init.body ? (JSON.parse(init.body) as Record<string, unknown>) : null });
  const json = url === "/api/agent/run" ? { run: { id: "l1", type: "feature", status: "running" }, jobs: [] } : { jobs: [], runs: [] };
  return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(json) });
};
const ready = () => new Promise((r) => setTimeout(r, 0));

describe("Features: the agent request", () => {
  it("the catalog requests the cards without a description from the list (\"Request the 2\") and adds them to the single panel", () => {
    const v = mount(withFeatures());
    v.go("");
    expect(v.buttons()).toEqual([{ type: "feature", k: "sindesc", et: "Request the 2", already: false }]);
    v.touch({ "data-action": "request", "data-type": "feature", "data-k": "sindesc" });
    expect(v.panel()).toContain("2 tasks");
    expect(v.panel()).toContain("Pagos");
    expect(v.panel()).toContain("Envíos");
    expect(v.panel()).toContain("Only drafts in _drafts/product/");
    expect(agentCount(v.tray())).toBe("2");
    // Touching it again removes it.
    v.touch({ "data-action": "request", "data-type": "feature", "data-k": "sindesc" });
    expect(agentCount(v.tray())).toBe("");
  });

  it("the card requests its description and the use cases with the same key as Specifications", () => {
    const v = mount(withFeatures());
    v.go("/f/front/feat-envios");
    expect(v.buttons()).toEqual([
      { type: "feature", k: "f|front/feat-envios", et: "Request description", already: false },
      { type: "write", k: "write|feat-envios", et: "Request use cases and specifications", already: false },
    ]);
    v.touch({ "data-action": "request", "data-type": "write", "data-k": "write|feat-envios" });
    expect(v.panel()).toContain('data-type="write"');
    expect(v.panel()).toContain("Envíos");
    // In Specifications, the same button already says "✔ In the request".
    v.specs();
    expect(v.buttonsIs().find((b) => b.k === "write|feat-envios")).toMatchObject({ type: "write", already: true });
    // A card with a description does not request it; one with rules in another brain does not request use cases.
    v.go("/f/front/feat-pagos");
    expect(v.buttons()).toEqual([]);
    v.go("/f/back/feat-pagos");
    expect(v.buttons()).toEqual([{ type: "feature", k: "f|back/feat-pagos", et: "Request description", already: false }]);
  });

  it("\"Request all\" sends a \"feature\" batch with the cards, and the cost is estimated per item", async () => {
    const requests: Array<{ url: string; body: Record<string, unknown> | null }> = [];
    const v = mount(withFeatures(), { editing: { token: "t", agent: agent }, fetch: responder(requests) });
    v.go("/f/front/feat-envios");
    v.touch({ "data-action": "request", "data-type": "feature", "data-k": "f|front/feat-envios" });
    expect(v.buttons()[0]).toMatchObject({ k: "f|front/feat-envios" });
    expect(v.panel()).toContain("≈ US$ 0.22");
    v.touch({ "data-action": "request-all" });
    await ready();
    const run = requests.find((p) => p.url === "/api/agent/run")!.body!;
    expect(run).toMatchObject({ type: "feature", provider: "claude-code", model: "claude-opus-5-5" });
    expect(run["items"]).toEqual([{ brain: "front", feature: "feat-envios", line: "- feat-envios (today: Envíos), brain front: 1 endpoint, 3 files. No business name or description yet." }]);
  });

  it("what already has a description leaves the list on load", () => {
    const local = new Map([["flowbrain.request", JSON.stringify({ v: 1, items: [
      { type: "feature", k: "front/feat-pagos", brain: "front", repo: null, data: { brain: "front", feature: "feat-pagos", name: "Pagos", line: "-" } },
      { type: "feature", k: "front/feat-envios", brain: "front", repo: null, data: { brain: "front", feature: "feat-envios", name: "Envíos", line: "-" } },
    ] })]]);
    const v = mount(withFeatures(), { local });
    v.go("");
    expect(agentCount(v.tray())).toBe("1");
    expect(JSON.parse(local.get("flowbrain.request")!).items.map((x: { k: string }) => x.k)).toEqual(["front/feat-envios"]);
  });
});

describe("Empty features: proposing them per brain", () => {
  it("each brain has its button, and the terminal stays as an alternative without an agent", () => {
    const v = mount(empty());
    v.go("");
    expect(v.buttons().map((b) => b.k)).toEqual(["propose|", "propose|tienda", "propose|admin"]);
    expect(v.buttons()[1]!.et).toBe("Request the features");
    expect(v.page()).toContain("repo-api");
    expect(v.page()).toContain("flowbrain draft &lt;repo&gt;");
    expect(v.page()).toContain("Without an agent on this machine");
  });

  it("with an agent, the terminal is folded; the run carries one item per brain, without a feature, and the .md the guide", async () => {
    const requests: Array<{ url: string; body: Record<string, unknown> | null }> = [];
    const v = mount(empty(), { editing: { token: "t", agent: agent }, fetch: responder(requests) });
    v.go("");
    expect(v.page()).toContain("Or from the terminal");
    v.touch({ "data-action": "request", "data-type": "feature", "data-k": "propose|" });
    expect(v.panel()).toContain("2 brains to propose features for");
    expect(v.panel()).toContain("≈ US$ 5.00");
    v.touch({ "data-action": "download-list" });
    const md = await v.downloaded[0]!.text();
    expect(v.downloaded[0]!.name).toBe("features.md");
    expect(md).toContain("These 2 FlowBrain brains have no features yet");
    expect(md).toContain("flowbrain features --guide");
    expect(md).toContain("- brain tienda (repos: repo-api): it has no features yet.");
    expect(md).toContain("write ONLY drafts in .flowbrain/<brain>/_drafts/product/");
    v.touch({ "data-action": "request-all" });
    await ready();
    expect(requests.find((p) => p.url === "/api/agent/run")!.body!["items"]).toEqual([
      { brain: "admin", line: "- brain admin (repos: repo-admin): it has no features yet." },
      { brain: "tienda", line: "- brain tienda (repos: repo-api): it has no features yet." },
    ]);
  });

  it("with features in one brain and not in another, the catalog offers to propose those of the one that has none", () => {
    const d = withFeatures();
    d.brains.push({ name: "admin" });
    const v = mount(d);
    v.go("");
    expect(v.buttons().map((b) => b.k)).toEqual(["propose|admin", "sindesc"]);
    expect(v.page()).toContain("The brain admin has no features yet.");
  });
});

describe("Features: what no use case names, in the Tests tab (dec. 366)", () => {
  const T = "back/repo-api:src/pay.test.ts";
  const loose = (x: Record<string, unknown> = {}) => ({ tests: [], elsewhere: [], entries: [], unread: [], recompile: false, technical: [], technicalLost: [], ...x });
  const data = (l: Record<string, unknown>, cases = [{ id: "pay", name: "Pay", specs: ["once"] }], names: string[] = ["charges", "logs"]) => ({
    brains: [{ name: "front" }, { name: "back" }],
    nodes: [{ id: "back/feat-pagos", n: "Pagos", c: 1, r: "Cobrar." }, { id: "back/feat-mail", n: "Avisos", c: 1, r: "Avisar." }, { id: "svc:POST:/pay", n: "POST /pay", c: 1 }],
    edges: [],
    features: [feat("back/feat-pagos", { cases, specs: [{ id: "once", text: "Once.", type: "business", status: "proposed", files: [], tests: [], broken: [] }], tests: [{ file: T, by: "location", cases: names.map((name, i) => ({ name, line: i + 1 })) }], loose: l })],
  });
  const tab = (d: Record<string, unknown>) => { const v = mount(d, { editing: { token: "t", agent }, pieces: { tabs: () => "" } }); v.go("/f/back/feat-pagos", "tests"); return v; };

  it("lists only what is in no use case, with one request for both, and the whole list folded", () => {
    const v = tab(data(loose({ tests: [{ file: T, case: "logs", line: 2 }], entries: [{ id: "svc:POST:/pay", kind: "endpoint", evidence: "repo-api:src/pay.ts#L3", tests: [] }] })));
    const p = v.page();
    expect(p).toContain("Tested, but in no use case (1)");
    expect(p).toContain("It exists in the code, but no use case names it (1)");
    expect(p).toMatch(/POST \/pay[\s\S]*untested/);
    expect(p).toMatch(/<summary>All its tests \(2 cases in 1 file\)/);
    expect(p.slice(0, p.indexOf("All its tests"))).not.toContain("charges");
    expect(v.buttons()).toEqual([{ type: "link", k: "link|back/feat-pagos", et: "Request linking them", already: false }]);
    v.touch({ "data-action": "request", "data-type": "link", "data-k": "link|back/feat-pagos" });
    expect(v.panel()).toContain("1 test and 1 endpoint or screen outside the use cases");
    expect(v.panel()).toContain("It never creates use cases");
  });

  it("with everything linked it says so in a line, and which feature verifies the others", () => {
    expect(tab(data(loose(), undefined, ["charges"])).page()).toContain("The only test of this feature already verifies a rule.");
    const p = tab(data(loose({ elsewhere: [{ file: T, case: "logs", line: 2, feature: "back/feat-mail", rule: "send" }], technical: [{ ref: T + "::x", why: "A log." }] }))).page();
    expect(p).toContain("1 test verifies rules of another feature");
    expect(p).toContain("Avisos</a> (1)");
    expect(p).toContain("A log.");
    expect(p).not.toContain("in no use case (");
  });

  it("without use cases there is nothing to link to: no list and no button for it", () => {
    const v = tab(data(loose({ tests: [{ file: T, case: "logs", line: 2 }] }), []));
    expect(v.page()).not.toContain("in no use case (");
    expect(v.buttons()).toEqual([]);
  });
});
