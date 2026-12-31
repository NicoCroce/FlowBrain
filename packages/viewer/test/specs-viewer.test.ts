import { resolveObjectURL } from "node:buffer";
import { describe, expect, it } from "vitest";
import { agentCount } from "./agent-helper.js";
import { TESTS_GUIDE } from "@flowbrain/core";
import { SPECS_JS } from "../src/viewer-specs.js";
import { FILTERS_JS } from "../src/viewer-filters.js";
import { BLOCKS_JS } from "../src/viewer-blocks.js";
import { REQUEST_JS } from "../src/viewer-request.js";

const OF_REQUEST = new Set(["panel", "stage", "close-panel", "remove", "empty", "request-all", "download-list", "cancel-run", "close-run", "rule-wrong", "code-wrong", "undo", "corregir-reglas", "download-development"]);

/** The Specifications screen, run with a minimal DOM: use cases joined across brains, filters, what is missing and "This is wrong". */
type Listener = (ev: { target: Record<string, unknown> }) => void;
function mount(data: Record<string, unknown>, options: { editing?: unknown; fetch?: (url: string, init: { method: string; body: string; headers: Record<string, string> }) => Promise<unknown>; local?: Map<string, string>; lang?: "es"; specs?: (url: string, body?: string) => unknown; folded?: true } = {}) {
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
  let draft = "";
  const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const window = { viewerBrain: { D: data, byId: byId, esc }, specsBrain: null as null | { show(f?: string | null): void }, FLOWBRAIN_EDITING: options.editing, FLOWBRAIN_TESTS_GUIDE: TESTS_GUIDE, scrollTo() {}, brainI18n: options.lang ? { lang: options.lang } : undefined };
  const descargas: Array<{ file: string; text: () => Promise<string> }> = [];
  const doc = {
    getElementById: el,
    body: { appendChild() {}, removeChild() {} },
    createElement: () => ({ href: "", download: "", click() { const h = this.href; descargas.push({ file: this.download, text: () => resolveObjectURL(h)!.text() }); } }),
  };
  new Function("window", "document", "sessionStorage", FILTERS_JS)(window, doc, sessionStorage);
  new Function("window", "document", "localStorage", "fetch", REQUEST_JS)(window, doc, localStorage, options.fetch);
  new Function("window", "document", BLOCKS_JS)(window, doc);
  // The last run of the tests is asked for on showing: answered apart, so each test sees only its own requests.
  const specsFetch = options.fetch && ((url: string, init: Parameters<NonNullable<typeof options.fetch>>[1]) =>
    /^\/api\/specs\/(?:tests|review)/.test(url) ? Promise.resolve().then(() => { const r = options.specs?.(url, init.body) ?? {}; return { ok: true, json: () => Promise.resolve(r) }; }) : options.fetch!(url, init));
  new Function("window", "document", "sessionStorage", "localStorage", "fetch", SPECS_JS)(window, doc, sessionStorage, localStorage, specsFetch);
  const root = el("specs");
  let html = "";
  Object.defineProperty(root, "innerHTML", {
    get: () => html,
    set: (v: string) => {
      html = v;
      const i = v.indexOf('<div id="sp-list">');
      el("sp-list").innerHTML = i < 0 ? "" : v.slice(i);
    },
  });
  window.specsBrain!.show();
  const button = (attrs: Record<string, string>) => ({ closest: () => ({ getAttribute: (k: string) => attrs[k] ?? null, hasAttribute: (k: string) => k in attrs }) });
  // All start folded: the first feature is unfolded, as a person would, to look inside.
  const first = options.folded ? null : /data-action="open" data-k="([^"]+)"/.exec(el("sp-list").innerHTML);
  if (first) root.listeners["click"]!({ target: button({ "data-action": "open", "data-k": first[1]! }) });
  return {
    brain: window.specsBrain!,
    window, el,
    run: () => el("sp-run").innerHTML,
    page: () => root.innerHTML,
    list: () => el("sp-list").innerHTML,
    panel: () => el("request-panel").innerHTML,
    tray: () => el("request-tray").innerHTML,
    descargas,
    cases: () => [...el("sp-list").innerHTML.matchAll(/<p class="sp-name"><a[^>]*>([^<]+)<\/a>/g)].map((m) => m[1]),
    rules: () => [...el("sp-list").innerHTML.matchAll(/<p class="sp-text">([^<]+?) <span/g)].map((m) => m[1]),
    change: (id: string, value: string) => (id.startsWith("request-") ? el("request-panel") : root).listeners["change"]!({ target: { id, value } }),
    write: (value: string, id = "sp-q") => { draft = value; root.listeners["input"]!({ target: { id, value } }); },
    // The request's buttons (panel and tray) belong to the component, as do the run's results (in the panel).
    click: (target: unknown) => root.listeners["click"]!({ target } as never),
    touch: (attrs: Record<string, string>) => (OF_REQUEST.has(attrs["data-action"] ?? "") ? el(attrs["data-action"] === "panel" ? "request-tray" : "request-panel") : root).listeners["click"]!({ target: button(attrs) }),
  };
}

const useCase = (name: string, line: number) => ({ name: name, line: line });
const rule = (id: string, content: string, files: string[], tests: unknown[]) => ({ id, text: content, type: "business", status: "proposed", files: files, tests, broken: [] });
const T = (file: string, useCase: string, line: number) => ({ file: file, case: useCase, line: line });
// The same feature (feat-pagos) in two brains, with the case "pagar" in both; feat-envios with nothing written.
const data = () => ({
  brains: [{ name: "front" }, { name: "back" }],
  nodes: [{ id: "front/feat-pagos", n: "Pagos", c: 0, r: "Cobrar el carrito." }, { id: "back/feat-pagos", n: "Pagos", c: 1 }, { id: "front/feat-envios", n: "Envíos", c: 0 }],
  features: [
    {
      id: "front/feat-pagos",
      specs: [
        rule("vencida", "No se puede pagar con una tarjeta vencida.", ["front/repo-web:src/pagos/cobrar.ts#L4"], [T("front/repo-web:src/pagos/cobrar.test.ts", "rechaza una tarjeta vencida", 3)]),
        rule("motivo", "Si el pago falla se muestra el motivo.", ["front/repo-web:src/pagos/Error.tsx"], []),
        rule("loose", "El botón de pagar se ve abajo.", ["front/repo-web:src/pagos/Boton.tsx"], []),
      ],
      cases: [
        { id: "pagar", name: "Pagar el carrito", who: "Cliente", specs: ["vencida", "motivo"] },
        { id: "ver-recibo", name: "Ver el recibo", specs: [] },
      ],
      tests: [{ file: "front/repo-web:src/pagos/cobrar.test.ts", by: "location", cases: [useCase("rechaza una tarjeta vencida", 3)] }],
    },
    {
      id: "back/feat-pagos",
      specs: [rule("cobro-unico", "Un carrito no se cobra dos veces.", ["back/repo-api:src/Cobro.php"], [{ file: "back/repo-api:tests/CobroTest.php", cases: 4 }])],
      cases: [{ id: "pagar", name: "Pagar el carrito", specs: ["cobro-unico"], problem: "falta el reintento" }],
    },
    { id: "front/feat-envios", specs: [], tests: [{ file: "front/repo-web:src/shipments/enviar.test.ts", by: "location", cases: [useCase("calcula el costo", 2)] }] },
  ],
});

describe("Specifications screen", () => {
  it("every feature starts folded, with its name and its numbers", () => {
    const v = mount(data(), { folded: true });
    expect(v.cases()).toEqual([]);
    expect(v.list()).not.toContain('aria-expanded="true"');
    expect(v.list()).toContain('<span class="chip">2 use cases</span>');
    v.touch({ "data-action": "open", "data-k": "feat-pagos" });
    expect(v.cases()).toEqual(["Pagar el carrito", "Ver el recibo"]);
  });

  it("it joins the feature and the case across brains, with one row per brain and its state", () => {
    const v = mount(data());
    const p = v.page();
    // Figures: 2 cases, 0 met, 1 without a test (pagar: reason has no test), 1 marked, 1 rule without a case, 1 feature with nothing.
    expect([...p.matchAll(/<div class="fd-figure[^"]*"[^>]*><b[^>]*>(\d+)<\/b>/g)].map((m) => m[1])).toEqual(["2", "0", "1", "1", "1", "1"]);
    // Unfolded, with its use cases; folded, only the name and the numbers. A single "Pagos" with the two brains.
    expect(v.cases()).toEqual(["Pagar el carrito", "Ver el recibo"]);
    v.touch({ "data-action": "open", "data-k": "feat-pagos" });
    expect(v.cases()).toEqual([]);
    v.touch({ "data-action": "open", "data-k": "feat-pagos" });
    expect(v.list().match(/<h3>Pagos<\/h3>/g)).toHaveLength(1);
    expect(v.list()).toContain('<span class="chip">2 use cases</span>');
    // What is marked as wrong and what is missing, first.
    expect(v.cases()).toEqual(["Pagar el carrito", "Ver el recibo"]);
    const l = v.list();
    expect(l).toContain("Who: Cliente");
    expect(l).toContain('<tr><th scope="row">front</th>');
    expect(l).toContain("1 of 2 rules untested");
    expect(l).toContain('<tr><th scope="row">back</th><td><code title="repo-api:src/Cobro.php">Cobro.php</code></td><td><div class="sp-verifies"><span><span class="fd-state ok">1 test</span></span></div></td></tr>');
    expect(l).toContain("«falta el reintento» <small>(back)</small>");
    expect(l).toContain(">No rules</span>");
    // The rule that no case groups is said, with the request for the agent.
    expect(l).toContain("1 rule without a use case");
    expect(v.rules()).toContain("El botón de pagar se ve abajo.");
    expect(p).toContain("No use cases or rules (1)");
    // Without a server it is read-only: it says so and does not offer to mark.
    expect(p).toContain("flowbrain viewer --serve");
    expect(l).not.toContain('data-action="mark"');
  });

  it("it filters by untested, marked, met, brain and text, and an empty state says why", () => {
    const v = mount(data());
    v.touch({ "data-action": "group", "data-k": "problem" });
    expect(v.cases()).toEqual(["Pagar el carrito"]);
    expect(v.list()).toContain("Request the fix");
    v.touch({ "data-action": "group", "data-k": "sintest" });
    expect(v.cases()).toEqual(["Pagar el carrito"]);
    expect(v.rules()).toContain("El botón de pagar se ve abajo.");
    v.touch({ "data-action": "group", "data-k": "met" });
    // The sentence is built by the shared filter; what belongs to this screen is the unit, the group and the count.
    expect(v.list()).toContain("use case");
    expect(v.list()).toContain("fulfilled");
    expect(v.list()).toContain("2 use cases and 1 rule without a use case");
    v.touch({ "data-fl": "sp", "data-fl-clean": "1" });
    // Clearing also folds them again, as they start.
    expect(v.cases()).toEqual([]);
    v.touch({ "data-action": "open", "data-k": "feat-pagos" });
    v.touch({ "data-action": "brain", "data-k": "back" });
    expect(v.cases()).toEqual(["Pagar el carrito"]);
    expect(v.page()).not.toContain("No use cases or rules (");
    v.touch({ "data-action": "brain", "data-k": "" });
    v.write("recibo");
    expect(v.cases()).toEqual(["Ver el recibo"]);
  });

  it("choosing several brains: cases count only what is chosen, the rest is named and the choice is saved", () => {
    const local = new Map<string, string>();
    const v = mount(data(), { local });
    expect(v.page()).toContain('data-action="brain" data-k="" aria-pressed="true">All</button>');
    v.touch({ "data-action": "brain", "data-k": "back" });
    // Back only: "pagar" becomes met (its back rule has a test) and "Ver el recibo" (front only) is not there.
    expect([...v.page().matchAll(/<div class="fd-figure[^"]*"[^>]*><b[^>]*>(\d+)<\/b>/g)].map((m) => m[1]).slice(0, 4)).toEqual(["1", "1", "0", "1"]);
    expect(v.page()).toContain("You see back: use cases only count what's in that brain.");
    expect(v.cases()).toEqual(["Pagar el carrito"]);
    expect(v.list()).toContain("1 more brain outside the chosen ones: front.");
    expect(v.list()).not.toContain('<tr><th scope="row">front</th>');
    expect(v.list()).toContain('<span class="chip sp-brain outside"');
    expect(JSON.parse(local.get("flowbrain.specs.brains")!)).toEqual(["back"]);
    // Opened again, it remembers the choice; choosing all returns to "All".
    const other = mount(data(), { local });
    expect(other.page()).toContain('data-k="back" aria-pressed="true">✔ back</button>');
    other.touch({ "data-action": "brain", "data-k": "front" });
    expect(other.page()).toContain('data-k="" aria-pressed="true">All</button>');
    expect(JSON.parse(local.get("flowbrain.specs.brains")!)).toEqual([]);
  });

  it("group, write and fix are added to the single request: card, \"Remove\", .md in English and no boxes", async () => {
    const v = mount(data());
    expect(v.page()).toContain('data-action="request" data-type="group" data-k="group|"');
    v.touch({ "data-action": "request", "data-k": "group|" });
    let p = v.panel();
    expect(p).toContain("<b>1 feature</b>");
    expect(p).toMatch(/<p class="sp-text"><button type="button" class="rq-go" data-action="locate" data-type="\w+" data-k="[^"]+"[^>]*>Pagos<\/button><\/p>/);
    expect(p).toContain('data-action="remove" data-type="group" data-k="front/feat-pagos"');
    v.touch({ "data-action": "request", "data-k": "write|" });
    expect(v.list()).toContain('data-k="write|" data-et="Request them all" aria-pressed="true"');
    v.touch({ "data-action": "group", "data-k": "problem" });
    v.touch({ "data-action": "request", "data-k": "fix|" });
    p = v.panel();
    for (const t of ["Group into use cases", "Write use cases", "Fixes", "Marked as wrong", "«falta el reintento»", "Envíos"]) expect(p).toContain(t);
    expect(agentCount(v.tray())).toBe("3");
    // The request is no longer shown in a box to copy: it goes in the .md (and in the run), in English.
    expect(v.page()).not.toContain("<textarea");
    v.touch({ "data-action": "download-list" });
    const md = await v.descargas.pop()!.text();
    expect(md).toContain("Group into use cases the specifications");
    expect(md).toContain("- feat-pagos (Pagos), brain front: 1 specification without a use case.");
    expect(md).toContain("- feat-envios (Envíos), brain front: 1 test case.");
    expect(md).toContain("- feat-pagos / pagar (Pagar el carrito), brain back: falta el reintento");
    expect(md).toContain("flowbrain specs <feature> --brain <brain>");
    // Touching again removes it; "Remove" too.
    v.touch({ "data-action": "request", "data-k": "fix|" });
    expect(v.panel()).not.toContain("Fixes");
    v.touch({ "data-action": "remove", "data-type": "group", "data-k": "front/feat-pagos" });
    expect(v.panel()).not.toContain("Group into use cases");
    expect(agentCount(v.tray())).toBe("1");
  });

  it("it says what you have to do and builds the test request, of a rule, of a brain or of the whole case", () => {
    const v = mount(data());
    const p = v.page();
    expect(p).toContain("What you need to do");
    expect(p).toContain("Ask it to group 1 loose rule into use cases");
    expect(p).toContain("Pass 1 use case marked as wrong to the agent");
    // It counts the rules of the cases (the loose one goes in "group"): "motivo", a business one, has no test.
    expect(p).toContain("Request the missing tests</b><small>1 business rule untested.");
    expect(v.list()).toContain('class="button sp-request" data-action="request" data-type="test" data-k="test|feat-pagos|pagar"');
    expect(v.list()).toContain("Request the test</button>");
    expect(v.list()).toContain("No test verifies it: if someone breaks it, nothing warns you.");
    // Requesting the test sends nothing: it adds the rule to the list and opens the panel.
    expect(v.panel()).toContain("Nothing to request");
    v.touch({ "data-action": "request", "data-k": "test|feat-pagos|pagar" });
    const l = v.list(), pn = v.panel();
    expect(l).toContain("✔ In the request");
    // The top bar's tray counts what was requested, from any screen.
    expect(agentCount(v.tray())).toBe("1");
    expect(l).not.toContain("Send to the agent");
    expect(pn).toContain("Si el pago falla se muestra el motivo.");
    expect(pn).toContain(">Business<");
    expect(pn).toContain("Pagar el carrito");
    expect(pn).toContain("Pagos");
    expect(pn).toContain(">front<");
    expect(pn).toContain("<code>repo-web:src/pagos/Error.tsx</code>");
    expect(pn).toContain("<b>1 rule</b>");
    // Without a server "Needs no test" is not offered: there is nowhere to save it.
    expect(l).not.toContain('data-action="manual"');
    v.touch({ "data-action": "request", "data-k": "test|feat-pagos|pagar" });
    expect(v.panel()).toContain("Nothing to request");
  });

  it("with the server, Needs no test saves the reason, stops counting and can be undone", async () => {
    const requests: Array<Record<string, unknown>> = [];
    const fetch = (_url: string, init: { body: string }) => {
      requests.push(JSON.parse(init.body) as Record<string, unknown>);
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ message: "ok" }) });
    };
    const v = mount(data(), { editing: { token: "t", unapplied: [] }, fetch });
    v.touch({ "data-action": "manual", "data-k": "front/feat-pagos|motivo" });
    expect(v.list()).toContain('<input id="sp-reason"');
    v.touch({ "data-action": "save-manual", "data-k": "front/feat-pagos|motivo" });
    expect(v.list()).toContain("Write why it&#39;s tested by hand");
    expect(requests).toEqual([]);
    v.write("se ve a mano en cada versión", "sp-reason");
    v.touch({ "data-action": "save-manual", "data-k": "front/feat-pagos|motivo" });
    await new Promise((r) => setTimeout(r, 0));
    expect(requests).toEqual([{ type: "manual", brain: "front", feature: "feat-pagos", id: "motivo", reason: "se ve a mano en cada versión" }]);
    const l = v.list();
    expect(l).toContain("Tested by hand: se ve a mano en cada versión");
    expect(l).toContain("Marked as tested by hand");
    // "pagar" no longer has unverified rules: it stays met.
    expect(v.page()).toContain("✔ Every rule has its test or is tested by hand");
    expect(l).toContain(">Fulfilled</span>");
    v.touch({ "data-action": "automatic", "data-k": "front/feat-pagos|motivo" });
    await new Promise((r) => setTimeout(r, 0));
    expect(requests[1]).toEqual({ type: "manual", brain: "front", feature: "feat-pagos", id: "motivo", reason: null });
    expect(v.list()).toContain("It counts as untested again");
  });

  const PROVIDERS = [{ id: "claude-code", name: "Claude Code", version: "9.9.9", models: [
    { id: "claude-fable-5-2", name: "Fable 5.2", costByRuleUsd: 0.9 }, { id: "claude-opus-5-5", name: "Opus 5.5", default: true, costByRuleUsd: 0.4 },
    { id: "claude-sonnet-5-5", name: "Sonnet 5.5", costByRuleUsd: 0.15 }, { id: "claude-haiku-5-5", name: "Haiku 5.5", costByRuleUsd: 0.04, costByPageUsd: { group: 0.015, write: 0.12, fix: 0.025 } }] }];
  const tick = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); };

  it("offers the latest of each family, keeps the family of a version chosen before, and says which version answered", async () => {
    const providers = [{ id: "claude-code", name: "Claude Code", version: "9.9.9", models: [
      { id: "opus", name: "Opus", latest: true, default: true, costByRuleUsd: 0.4 }, { id: "sonnet", name: "Sonnet", latest: true, costByRuleUsd: 0.15 }] }];
    const local = new Map<string, string>([["flowbrain.request", JSON.stringify({ v: 1, items: [], chosen: { provider: "claude-code", model: "claude-sonnet-5-5" } })]]);
    const calls: Array<{ url: string; body: Record<string, any> | null }> = [];
    const status: { runs: unknown[]; jobs: unknown[] } = { runs: [], jobs: [] };
    const fetch = (url: string, init: { body?: string }) => {
      calls.push({ url, body: init.body ? JSON.parse(init.body) : null });
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(url === "/api/agent/run" ? { run: { id: "L1" }, jobs: [] } : { ...status, providers }) });
    };
    const v = mount(data(), { editing: { token: "t", unapplied: [], agent: { unavailable: null, providers } }, fetch, local });
    v.touch({ "data-action": "request", "data-k": "test|front/feat-pagos|motivo" });
    expect(v.panel()).toContain('<option value="sonnet" selected>Sonnet · latest version</option>');
    expect(v.panel()).toContain('<option value="opus">Opus · latest version (default)</option>');
    status.runs = [{ id: "L1", status: "running", brains: ["front"] }];
    status.jobs = [{ id: "t1", run: "L1", repo: "repo-web", batch: { n: 1, of: 1 }, status: "running", steps: [], usedModel: "claude-sonnet-5-6", rules: [{ brain: "front", feature: "feat-pagos", rule: "motivo" }] }];
    v.touch({ "data-action": "request-all" });
    await tick();
    expect(calls.find((x) => x.url === "/api/agent/run")!.body).toMatchObject({ provider: "claude-code", model: "sonnet" });
    expect(v.panel()).toContain("Model used: Sonnet 5.6");
  });

  it("without Claude Code on the machine, the list stays and says why it is not sent: the .md is downloaded", () => {
    const v = mount(data(), { editing: { token: "t", unapplied: [], agent: { unavailable: "no se encontró Claude Code (claude) en esta máquina" } }, fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }) });
    v.touch({ "data-action": "request", "data-k": "test|feat-pagos|pagar" });
    expect(v.panel()).toContain("There's no agent installed on this machine: no se encontró Claude Code");
    expect(v.panel()).toContain("Download the .md");
    expect(v.panel()).not.toContain('id="request-prov"');
    expect(v.panel()).toMatch(/data-action="request-all" disabled/);
  });

  it("the list is saved, removed one by one or emptied, and the .md carries the guide, the rules per repo and the closing", async () => {
    const local = new Map<string, string>();
    const d = data();
    const v = mount(d, { local });
    v.touch({ "data-action": "request", "data-k": "test|front/feat-pagos|motivo" });
    v.touch({ "data-action": "request", "data-k": "test|front/feat-pagos|loose" });
    expect(v.panel()).toContain("<b>2 rules</b>");
    // Reload the page: the list comes back the same, with the panel open.
    const w = mount(d, { local });
    expect(w.panel()).toContain("<b>2 rules</b>");
    expect(w.panel()).toContain("El botón de pagar se ve abajo.");
    w.touch({ "data-action": "remove", "data-type": "test", "data-k": "front/feat-pagos|loose" });
    expect(w.panel()).toContain("<b>1 rule</b>");
    expect(JSON.parse(local.get("flowbrain.request")!).items).toHaveLength(1);
    w.touch({ "data-action": "open", "data-k": "feat-pagos" });
    w.touch({ "data-action": "request", "data-k": "test|front/feat-pagos|loose" });
    w.touch({ "data-action": "download-list" });
    expect(w.descargas[0]!.file).toBe("requested-tests.md");
    const md = await w.descargas[0]!.text();
    expect(md).toContain("# Tests requested from FlowBrain");
    expect(md).toContain("You need an agent with access to the repo");
    expect(md).toContain("A web chat won't do");
    // The guide comes whole from @flowbrain/core (without its frontmatter), whatever its text.
    const titles = TESTS_GUIDE.split("\n").filter((x) => x.startsWith("## "));
    expect(titles.length).toBeGreaterThan(0);
    for (const t of titles) expect(md).toContain(t);
    expect(md).not.toContain("$ARGUMENTS");
    expect(md).toContain("### repo-web (2)");
    expect(md).toContain("rule motivo [business]: Si el pago falla se muestra el motivo.");
    expect(md).toContain("## When done");
    expect(md).toContain("`flowbrain compile`");
    expect(md).toContain("flowbrain specs <feature> --brain <brain>");
    w.touch({ "data-action": "empty" });
    expect(w.panel()).toContain("Nothing to request");
    expect(JSON.parse(local.get("flowbrain.request")!).items).toEqual([]);
  });

  it("request all: it chooses provider and model, estimates the cost, sends the run, shows progress and separates what came back", async () => {
    const d = data();
    (d.features[0]!.specs[2] as { type: string }).type = "product";
    const status: { jobs: unknown[]; runs: unknown[] } = { jobs: [], runs: [] };
    const calls: Array<{ url: string; body: Record<string, any> | null }> = [];
    const fetch = (url: string, init: { method?: string; body?: string }) => {
      const bodyContent = init.body ? (JSON.parse(init.body) as Record<string, any>) : null;
      calls.push({ url, body: bodyContent });
      const j = url === "/api/agent/run" ? { run: { id: "L1" }, jobs: [] } : url === "/api/agent" ? { ...status, providers: PROVIDERS } : { message: "ok", change: true };
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(j) });
    };
    const v = mount(d, { editing: { token: "t", unapplied: [], agent: { unavailable: null, providers: PROVIDERS } }, fetch });
    v.touch({ "data-action": "request", "data-k": "test|front/feat-pagos|loose" });
    v.touch({ "data-action": "request", "data-k": "test|front/feat-pagos|motivo" });
    let p = v.panel();
    // The selector shows the installed providers; the default model is marked.
    expect(p).toContain('<option value="claude-code" selected>Claude Code</option>');
    expect(p).toContain('<option value="claude-opus-5-5" selected>Opus 5.5 (default)</option>');
    for (const m of ["Fable 5.2", "Sonnet 5.5", "Haiku 5.5"]) expect(p).toContain(">" + m + "</option>");
    expect(p).toContain("<b>2 rules</b>");
    expect(p).toContain("1 business (they go first) · 1 screen");
    expect(p.indexOf("Si el pago falla")).toBeLessThan(p.indexOf("El botón de pagar"));
    expect(p).toContain("Estimated cost: ≈ US$ 0.80");
    v.change("request-model", "claude-haiku-5-5");
    p = v.panel();
    expect(p).toContain("Estimated cost: ≈ US$ 0.080");
    expect(p).toContain('<option value="claude-haiku-5-5" selected>Haiku 5.5</option>');
    expect(p).toContain("Request all (2)");
    expect(p).toContain("Download .md");
    // Nothing was sent until now, except checking how the agent is doing.
    expect(calls.filter((x) => x.body)).toEqual([]);

    v.touch({ "data-action": "request-all" });
    status.runs = [{ id: "L1", status: "running", brains: ["front"] }];
    status.jobs = [{ id: "t1", run: "L1", repo: "repo-web", batch: { n: 1, of: 1 }, status: "running", steps: ["Lee src/pagos/Error.tsx", "Corre: npx vitest run"], rules: [{ brain: "front", feature: "feat-pagos", rule: "motivo" }, { brain: "front", feature: "feat-pagos", rule: "loose" }] }];
    await tick();
    const post = calls.find((x) => x.url === "/api/agent/run")!;
    expect(post.body).toMatchObject({ provider: "claude-code", model: "claude-haiku-5-5" });
    expect((post.body!["rules"] as Array<Record<string, unknown>>).map((r) => r["rule"])).toEqual(["motivo", "loose"]);
    expect(post.body!["rules"][0]).toMatchObject({ brain: "front", feature: "feat-pagos", repo: "repo-web" });
    expect(String(post.body!["rules"][0].line)).toContain("rule motivo [business]: Si el pago falla se muestra el motivo.");
    p = v.panel();
    expect(p).toContain("Requesting 2 rules in 1 repo at once");
    expect(p).toContain("0 of 1 batches");
    expect(p).toContain("repo-web");
    expect(p).toContain("Corre: npx vitest run");
    expect(p).toContain("The agent is working on it…");
    expect(p).toContain('data-action="cancel-run"');
    expect(p).toContain('<div class="rq-stage" data-stage="working">');

    // It finished: one verified with a new test and one with the code that does not satisfy it. It really costs 0.12.
    status.runs = [{ id: "L1", status: "finished", brains: ["front"] }];
    status.jobs = [{ ...(status.jobs[0] as object), status: "finished", costUsd: 0.12, results: [
      { brain: "front", feature: "feat-pagos", rule: "motivo", result: "a", tests: ["repo-web:src/pagos/Error.test.tsx::muestra el motivo"] },
      { brain: "front", feature: "feat-pagos", rule: "loose", result: "c", today: "src/pagos/Boton.tsx#L9: el botón se ve arriba", change: "Mover el botón abajo.", test: "it('abajo', () => {})" }],
      outcomes: [
        { item: { brain: "front", feature: "feat-pagos", rule: "motivo" }, resolved: true, change: { result: "a", tests: ["repo-web:src/pagos/Error.test.tsx::muestra el motivo"] } },
        { item: { brain: "front", feature: "feat-pagos", rule: "loose" }, resolved: true, change: { result: "c" } }] }];
    (v as { change: (a: string, b: string) => void }).change("request-model", "claude-haiku-5-5");
    // The panel asks for the state again every 2 s; here it is forced with another request.
    v.touch({ "data-action": "panel", "data-k": "" }); v.touch({ "data-action": "panel", "data-k": "" });
    await new Promise((r) => setTimeout(r, 2100));
    // It left a rule to decide: the panel moves by itself to "To review", which adds 1 to the "Agent" button.
    p = v.panel();
    expect(p).toContain('<div class="rq-stage" data-stage="review">');
    expect(p).toContain('data-k="review">To review <span class="rq-num">1</span>');
    expect(agentCount(v.tray())).toBe("1");
    expect(p).toContain("Verified");
    expect(p).toContain("repo-web:src/pagos/Error.test.tsx::muestra el motivo");
    expect(p).toContain("To decide");
    expect(p).toContain("<code>src/pagos/Boton.tsx#L9</code>: el botón se ve arriba");
    expect(p).toContain("Mover el botón abajo.");
    expect(p).toContain("The test that proves it");
    expect(p).toContain('data-action="rule-wrong"');
    expect(p).toContain('data-action="code-wrong"');
    // In "Working", how the run and each item ended; what already has a result leaves the list.
    v.touch({ "data-action": "stage", "data-k": "working" });
    expect(v.panel()).toContain("Finished");
    expect(v.panel()).toContain("Actual cost: US$ 0.12");
    expect(v.panel()).toContain("1 verified with a new test · 0 already covered · 1 with code that doesn't fulfill it · 0 that can't be tested without touching code");
    expect(v.panel()).toContain("✔ Resolved by the agent · the code doesn't fulfill it: to decide");
    v.touch({ "data-action": "stage", "data-k": "request" });
    expect(v.panel()).toContain("Nothing to request");
    v.touch({ "data-action": "stage", "data-k": "review" });

    // "The code is wrong" passes it to development and it is saved in the page.
    v.touch({ "data-action": "code-wrong", "data-k": "front/feat-pagos|loose" });
    await tick();
    const dec = calls.filter((x) => x.url === "/api/edit").pop()!;
    expect(dec.body).toEqual({ type: "decision", brain: "front", feature: "feat-pagos", id: "loose", decision: "code_wrong" });
    p = v.panel();
    expect(p).toContain("For development");
    expect(p).toContain("Nothing to decide.");
    expect(p).toContain("Download .md for tickets");
    v.touch({ "data-action": "download-development" });
    const md = await v.descargas.pop()!.text();
    expect(md).toContain("# For development");
    expect(md).toContain("## 1. El botón de pagar se ve abajo.");
    expect(md).toContain("**What the code does today:** src/pagos/Boton.tsx#L9: el botón se ve arriba");
    expect(md).toContain("**What should change:** Mover el botón abajo.");
    expect(md).toContain("it('abajo', () => {})");

    // "The rule is wrong": the agent fixes it.
    v.touch({ "data-action": "undo", "data-k": "front/feat-pagos|loose" });
    await tick();
    v.touch({ "data-action": "rule-wrong", "data-k": "front/feat-pagos|loose" });
    await tick();
    p = v.panel();
    expect(p).toContain("The rule gets fixed");
    expect(p).toContain('data-action="request" data-type="fix" data-k="fix|rules" data-et="Request the fix"');
    // "Request the correction" is added to the request like any other: from the same panel.
    v.touch({ "data-action": "request", "data-k": "fix|rules" });
    p = v.panel();
    expect(p).toContain("The rule is wrong");
    expect(p).toContain("The code today: src/pagos/Boton.tsx#L9: el botón se ve arriba");
    expect(p).toContain("Estimated cost: ≈ US$ 0.025");
    v.touch({ "data-action": "stage", "data-k": "review" });
    expect(v.panel()).toContain("✔ In the request");
    v.touch({ "data-action": "request-all" });
    await tick();
    const corr = calls.find((x) => x.url === "/api/agent/run" && x.body?.["type"] === "fix")!;
    expect(corr.body).toMatchObject({ provider: "claude-code", model: "claude-haiku-5-5", items: [{ brain: "front", feature: "feat-pagos", rule: "loose" }] });
    expect(String(corr.body!["items"][0].line)).toContain("rule loose: «El botón de pagar se ve abajo.». The code today: src/pagos/Boton.tsx#L9");
    expect(calls.some((x) => x.url === "/api/agent" && x.body)).toBe(false);
  }, 15_000);

  it("in Spanish (brainI18n.lang = es) it says the same in Spanish; the agent requests stay in English", async () => {
    const v = mount(data(), { lang: "es" });
    const p = v.page();
    expect(p).toContain("<h1>Especificaciones</h1>");
    expect(p).toContain("Qué te toca hacer");
    expect(p).toContain("Pedir que agrupe 1 regla suelta en casos de uso");
    expect(p).toContain("Pedir los tests que faltan</b><small>1 regla de negocio sin test.");
    expect(v.list()).toContain('<span class="chip">2 casos de uso</span>');
    expect(v.list()).toContain("1 de 2 reglas sin test");
    expect(v.list()).toContain("Pedir el test</button>");
    v.touch({ "data-action": "request", "data-k": "test|feat-pagos|pagar" });
    expect(v.panel()).toContain("<b>1 regla</b>");
    expect(v.panel()).toContain("<h2>Agente</h2>");
    expect(v.tray()).toContain("Agente");
    expect(agentCount(v.tray())).toBe("1");
    v.touch({ "data-action": "request", "data-k": "group|" });
    expect(v.panel()).toContain("Agrupar en casos de uso");
    expect(v.panel()).toContain("1 regla sin caso de uso");
    v.touch({ "data-action": "download-list" });
    expect(await v.descargas.pop()!.text()).toContain("Group into use cases the specifications");
  });

  it("with nothing written or without features it explains what to do", () => {
    const d = data();
    const sin = mount({ ...d, features: d.features.map((f) => ({ ...f, specs: [], cases: [] })) }).page();
    expect(sin).toContain("There are no use cases or written rules yet");
    expect(sin).toContain("No use cases or rules (2)");
    expect(mount({ ...d, features: [] }).page()).toContain("There are no features");
    // A viewer generated before this version does not carry the fields: it is read as "none", it does not break.
    expect(mount({ ...d, features: [{ id: "front/feat-pagos" }] }).page()).toContain("No use cases or rules (1)");
    // Only rules, no cases: it says so and the numbers count rules.
    const solo = mount({ ...d, features: d.features.map((f) => ({ ...f, cases: [] })) }).page();
    expect(solo).toContain("There are no use cases yet: there are 4 written rules");
    expect(solo).toContain("There are no use cases yet: the numbers count rules.");
  });

  it("with the server, This is wrong saves the comment in each of the case's brains and is reflected without reloading", async () => {
    const requests: Array<{ url: string; body: Record<string, unknown>; token: string | undefined }> = [];
    const fetch = (url: string, init: { method: string; body: string; headers: Record<string, string> }) => {
      requests.push({ url, body: JSON.parse(init.body) as Record<string, unknown>, token: init.headers["x-flowbrain-token"] });
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ message: "ok", written: "x", change: true }) });
    };
    const v = mount(data(), { editing: { token: "secreto", unapplied: [] }, fetch });
    expect(v.page()).not.toContain("read-only");
    v.touch({ "data-action": "mark", "data-k": "feat-pagos|ver-recibo" });
    expect(v.list()).toContain('<textarea id="sp-note"');
    // Without text it does not save: the comment is what the agent reads.
    v.touch({ "data-action": "save", "data-k": "feat-pagos|ver-recibo" });
    expect(v.list()).toContain("Write what&#39;s wrong");
    expect(requests).toEqual([]);
    v.write("no existe el recibo", "sp-note");
    v.touch({ "data-action": "save", "data-k": "feat-pagos|ver-recibo" });
    await new Promise((r) => setTimeout(r, 0));
    expect(requests).toEqual([{ url: "/api/edit", body: { type: "case", brain: "front", feature: "feat-pagos", id: "ver-recibo", problem: "no existe el recibo" }, token: "secreto" }]);
    expect(v.list()).toContain("Marked as wrong in front.");
    expect(v.list()).toContain("«no existe el recibo»");
    // "pagar" is in both brains: removing its mark goes to both.
    requests.length = 0;
    v.touch({ "data-action": "unmark", "data-k": "feat-pagos|pagar" });
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(requests.map((x) => [x.body["brain"], x.body["problem"]])).toEqual([["front", null], ["back", null]]);
    expect(v.list()).not.toContain("falta el reintento");
    // Taken as right: the rules of each page in one write, and it can be undone.
    requests.length = 0;
    const wait = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); };
    v.touch({ "data-action": "right", "data-k": "feat-pagos|pagar" });
    await wait();
    expect(requests.map((x) => x.body)).toEqual([
      { type: "spec", brain: "front", feature: "feat-pagos", ids: ["vencida", "motivo"], status: "confirmed" },
      { type: "spec", brain: "back", feature: "feat-pagos", ids: ["cobro-unico"], status: "confirmed" },
    ]);
    expect(v.list()).toContain("✔ Reviewed</span>");
    expect(v.list()).toContain('data-action="unright" data-k="feat-pagos|pagar"');
    // Marking it as wrong takes the approval away.
    v.touch({ "data-action": "mark", "data-k": "feat-pagos|pagar" });
    v.write("falta un caso", "sp-note");
    v.touch({ "data-action": "save", "data-k": "feat-pagos|pagar" });
    await wait();
    expect(v.list()).not.toContain("✔ Reviewed</span>");
    expect(v.list()).not.toContain('data-action="right" data-k="feat-pagos|pagar"');
  });

  it("a rule is said to be right or wrong, and a whole case that it needs no test", async () => {
    const requests: Array<Record<string, unknown>> = [];
    const fetch = (_url: string, init: { body: string }) => { requests.push(JSON.parse(init.body) as Record<string, unknown>); return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}) }); };
    const v = mount(data(), { editing: { token: "t", unapplied: [] }, fetch: fetch as never });
    const wait = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); };
    const K = "front/feat-pagos|vencida";
    v.touch({ "data-action": "rule-right", "data-k": K });
    await wait();
    expect(requests.pop()).toEqual({ type: "spec", id: "vencida", status: "confirmed", brain: "front", feature: "feat-pagos" });
    expect(v.list()).toContain(`data-action="rule-unright" data-k="${K}"`);
    v.touch({ "data-action": "rule-note", "data-k": K });
    v.touch({ "data-action": "rule-note-save", "data-k": K });
    expect(requests).toEqual([]);
    v.write("vale también para <b>débito</b>", "sp-rule-note");
    v.touch({ "data-action": "rule-note-save", "data-k": K });
    await wait();
    expect(requests.pop()).toEqual({ type: "rule", id: "vencida", problem: "vale también para <b>débito</b>", brain: "front", feature: "feat-pagos" });
    expect(v.list()).toContain("«vale también para &#60;b&#62;débito&#60;/b&#62;»");
    expect(v.list()).toContain(`data-type="fix" data-k="fix|rule|${K}"`);
    expect(v.list()).not.toContain(`data-action="rule-unright" data-k="${K}"`);
    // A case with a rule marked as wrong says so and cannot be taken as right.
    expect(v.list()).toContain("1 rule marked as wrong");
    expect(v.list()).not.toContain('data-action="right" data-k="feat-pagos|pagar"');
    // The same decision, with one reason, on each rule of the case that has no test.
    v.touch({ "data-action": "manual", "data-k": "case|feat-pagos|pagar" });
    v.write("se mira en el celular", "sp-reason");
    v.touch({ "data-action": "save-manual", "data-k": "case|feat-pagos|pagar" });
    await wait();
    expect(requests.splice(0)).toEqual([{ type: "manual", brain: "front", feature: "feat-pagos", ids: ["motivo"], reason: "se mira en el celular" }]);
    expect(v.list()).toContain("Tested by hand: se mira en el celular");
  });

  it("a rule whose code changed is said, asked for together or alone, and a person can say that it still holds (dec. 437)", async () => {
    const sent: string[] = [];
    let files = [{ ref: "repo-front:src/<pay>.ts#L3" }, { ref: "repo-front:src/old.ts", gone: true }] as object[] | null;
    const specs = (url: string, body?: string) => { if (url !== "/api/specs/review") return {}; if (body) { sent.push(body); files = null; } return { rules: files ? [{ brain: "front", feature: "feat-pagos", rule: "vencida", files }] : [] }; };
    const v = mount(data(), { editing: { token: "t", unapplied: [] }, fetch: (() => Promise.resolve({ ok: true, json: () => Promise.resolve({}) })) as never, specs: specs as never });
    const wait = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); };
    await wait();
    const K = "front/feat-pagos|vencida";
    expect(v.page()).toContain("1 rule may be out of date");
    expect(v.page()).toContain('data-k="review|all"');
    expect(v.list()).toContain("&#60;pay&#62;.ts</code>");
    expect(v.list()).toContain("old.ts</code> (deleted)");
    v.touch({ "data-action": "request", "data-k": `review|${K}` });
    v.touch({ "data-action": "panel" });
    expect(v.panel()).toContain("data-type=\"review\"");
    v.touch({ "data-action": "rule-still", "data-k": K });
    await wait();
    expect(sent.map((x) => JSON.parse(x) as unknown)).toEqual([{ rules: [{ brain: "front", feature: "feat-pagos", rule: "vencida" }] }]);
    expect(v.page()).not.toContain("may be out of date");
    expect(v.list()).not.toContain("Its code changed since");
  });

  it("runs the tests of the rules: the command is shown first, and each rule gets its result", async () => {
    const asked: string[] = [];
    const run = { state: { status: "done", command: "vitest run", folder: "/x", passed: 0, failed: 1, skipped: 0, finished: "2026-01-01T00:00:00Z" }, brains: ["front"], notices: [], rules: {} as Record<string, unknown[]>,
      where: [{ repo: "shop", folder: "/x", branch: "feat/a", commit: "aaaaaaa", dirty: true }], now: [{ repo: "shop", folder: "/x", branch: "main", commit: "bbbbbbb", dirty: false }] };
    const d = data() as { features: Array<{ id: string; specs?: Array<{ id: string; tests: Array<{ file: string; case: string }> }> }> };
    const f = d.features.find((x) => x.specs?.some((e) => e.tests.length))!, e = f.specs!.find((x) => x.tests.length)!, t = e.tests[0]!, brain = f.id.split("/")[0]!;
    run.rules[`${f.id}|${e.id}`] = [{ file: t.file.replace(`${brain}/`, ""), case: t.case, result: "failed", error: "expected 1 to be 2" }];
    const v = mount(d as never, {
      editing: { token: "t", unapplied: [] },
      fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }),
      specs: (url, body) => {
        asked.push(url);
        if (url.endsWith("/plan")) return { ...run, state: { ...run.state, status: "never" }, rules: {} };
        return body ? run : { ...run, state: { ...run.state, status: "never" }, rules: {} };
      },
    });
    const tick = () => new Promise((ok) => setTimeout(ok, 0));
    await tick();
    expect(v.page()).toContain("have not been run");
    v.touch({ "data-action": "run" });
    await tick();
    expect(asked).toContain("/api/specs/tests/plan");
    v.touch({ "data-action": "run-yes" });
    await tick();
    expect(v.page()).toContain("1 failed");
    expect(v.page()).toContain("with a failing test");
    expect(v.page()).toContain("<code>feat/a</code> · <code>aaaaaaa</code> · with uncommitted changes");
    expect(v.page()).toContain("is now on <code>main</code>");
  });

  it("says whether the test of a rule notices when it breaks: what to ask for, what to check and what came of it", async () => {
    const d = data() as { features: Array<{ id: string; specs?: Array<Record<string, unknown> & { id: string }> }> };
    const rule = d.features.find((x) => x.id === "front/feat-pagos")!.specs!.find((x) => x.id === "vencida")!;
    const b = { file: "front/repo-web:src/pagos/cobrar.ts", find: "a < b", replace: "", what: "Se cobra igual" }, seen = { file: "repo-web:src/pagos/cobrar.ts", find: "a < b", replace: "", of: "x" };
    const asked: Array<[string, unknown]> = [], edits: unknown[] = [];
    let proof: object = { status: "never", done: 0, total: 0, rules: {} };
    const now = (o: object = {}) => ({ state: { status: "done", command: "vitest run", folder: "/x", passed: 1, failed: 0, skipped: 0, finished: "2026-01-01T00:00:00Z" }, brains: ["front"], notices: [], rules: {}, again: true, proof, ...o });
    const tick = () => new Promise((ok) => setTimeout(ok, 0));
    const open = async () => { const v = mount(d as never, { editing: { token: "t", unapplied: [] }, fetch: (_u, i) => { if (i.body) edits.push(JSON.parse(i.body)); return Promise.resolve({ ok: true, json: () => Promise.resolve({}) }); }, specs: (url, body) => { if (body) asked.push([url, JSON.parse(String(body))]); return now(); } }); await tick(); v.write("vencida"); return v; };
    // Nobody said how to break it: it is asked to the agent, not checked.
    let v = await open();
    expect(v.page()).toContain("<b>2</b> unchecked");
    // The two requests are told apart: the one that lowers the number, and the one that does not.
    expect(v.page()).toMatch(/rules? ha(?:s|ve) no test<\/b>/);
    expect(v.page()).toMatch(/Request the (?:\d+ tests|test)</);
    expect(v.page()).toContain("doesn't lower the number of untested ones");
    expect(v.list()).toContain("Request how to check it");
    expect(v.page()).not.toContain('data-action="run-prove"');
    // Written and not checked: the command is shown before.
    rule["breaks"] = [b];
    v = await open();
    v.touch({ "data-action": "run-prove" }); await tick();
    expect(v.run()).toContain("in a copy of your folder");
    v.touch({ "data-action": "run-yes" }); await tick();
    expect(asked.map((x) => x[0])).toEqual(["/api/specs/tests/plan", "/api/specs/tests/prove"]);
    // It still passes with the rule broken: the case is not fulfilled, what was changed is shown and a better test is asked for.
    proof = { status: "done", done: 1, total: 1, rules: { "front/feat-pagos|vencida": [{ ...seen, verdict: "missed" }] } };
    v = await open();
    expect(v.page()).toContain("The test doesn&#39;t notice".replace("&#39;", "'"));
    for (const t of ["this rule can break and no test fails", "<pre><mark>a &#60; b</mark></pre>", "(deleted)", "It still passed", "Request a test that notices", "This doesn't break the rule"]) expect(v.list()).toContain(t);
    // What needs something opens by itself; only what changed is marked.
    expect(v.list()).toMatch(/data-k="pf\|[^"]*" aria-expanded="true"/);
    v.touch({ "data-action": "break-remove", "data-k": "front/feat-pagos|vencida|0" }); await tick();
    expect(edits).toContainEqual({ type: "break", id: "vencida", file: "repo-web:src/pagos/cobrar.ts", find: "a < b", replace: "", brain: "front", feature: "feat-pagos" });
    // It notices; and with other code, what was found no longer counts.
    rule["breaks"] = [b];
    proof = { status: "done", done: 1, total: 1, rules: { "front/feat-pagos|vencida": [{ ...seen, verdict: "caught", test: "rechaza" }] } };
    v = await open();
    expect(v.list()).toContain("Checked: if this rule breaks, ");
    expect(v.list()).toMatch(/data-k="pf\|[^"]*" aria-expanded="false"/);
    expect(v.list()).toContain("It failed, as it should");
    rule["breaks"] = [{ ...b, find: "a !== b", replace: "a.length !== b.length" }];
    v = await open();
    expect(v.list()).toContain("<pre>a !== b</pre>");
    expect(v.list()).toContain("a<mark>.length</mark> !== b<mark>.length</mark>");
    // The "?" explains the same in every rule, and is written only when it is opened.
    expect(v.list()).not.toContain("a badly made one always passes");
    const box = { innerHTML: "", hidden: true }, at: Record<string, string> = { "data-action": "fold", "data-k": "ph|front/feat-pagos|vencida", "data-cur": "caught", "aria-expanded": "false" };
    const button = { disabled: false, getAttribute: (a: string) => at[a] ?? null, setAttribute: (a: string, x: string) => { at[a] = x; }, querySelector: () => null, closest: (q: string): unknown => (q === "[data-action]" ? button : q === ".sm" ? { querySelector: () => box } : null) };
    v.click(button);
    expect(at["aria-expanded"]).toBe("true");
    expect(box.hidden).toBe(false);
    expect(box.innerHTML).toMatch(/<li class="on">[\s\S]*?Checked<\/b> <small>· this rule/);
    expect(box.innerHTML.match(/<li/g)).toHaveLength(4);
    v.click(button);
    expect(box.hidden).toBe(true);
    rule["breaks"] = [b];
    proof = { status: "done", done: 1, total: 1, rules: { "front/feat-pagos|vencida": [{ ...seen, verdict: "caught", old: true }] } };
    v = await open();
    expect(v.list()).toContain("Still to check whether the test notices");
  });

  it("the link of a rule leads to that rule, unfolded and lit, not just to its feature", async () => {
    const v = mount(data(), { folded: true }), lit: Array<() => unknown> = [];
    Object.assign(v.window, { spotlightBrain: { on: (find: () => unknown) => { lit.push(find); return true; } } });
    const S = v.brain as unknown as { verdict(b: string, f: string, r: string): string; show(f: string, c: string | null, r: string | null): void };
    expect(S.verdict("front", "feat-pagos", "motivo")).toContain('href="#/specs/front%2Ffeat-pagos?rule=motivo"');
    const spots = ["vencida", "motivo"].map((r) => ({ getAttribute: () => `r|front/feat-pagos|${r}` })), rules = { open: false };
    Object.assign(v.el("sp-case-feat-pagos|pagar"), { querySelector: () => rules, querySelectorAll: () => spots });
    S.show("front/feat-pagos", null, "motivo");
    await new Promise((r) => setTimeout(r, 5));
    expect(v.list()).toContain('data-spot="r|front/feat-pagos|motivo"');
    expect(rules.open).toBe(true);
    expect(lit.map((f) => f())).toEqual([spots[1]]);
    // Without a rule, or with one that is no longer written, the feature opens and nothing is lit.
    S.show("front/feat-pagos", null, null); S.show("front/feat-pagos", null, "gone");
    await new Promise((r) => setTimeout(r, 5));
    expect(lit.slice(1).map((f) => f())).toEqual([null]);
    expect(v.list()).toContain('data-spot="r|front/feat-pagos|motivo"');
  });

  it("a run that never started says so, and shows why without looking for it", async () => {
    const run = { state: { status: "failed", command: "x", folder: "/x", passed: 0, failed: 0, skipped: 0, finished: "2026-01-01T00:00:00Z", why: "the runner ended (exit code 1) without leaving results", output: "Cannot find module" }, brains: ["front"], notices: [], rules: {} };
    const v = mount(data() as never, { editing: { token: "t", unapplied: [] }, fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }), specs: () => run });
    await new Promise((ok) => setTimeout(ok, 0));
    expect(v.page()).toContain("The tests did not get to run");
    expect(v.page()).not.toContain("0 passed");
    expect(v.page()).toContain("stopped before starting (code 1)");
    expect(v.page()).toContain('<details class="tf" open><summary>Output of the run');
  });

  it("flags the rules whose tests were not in the last run, and says when they ran by themselves", async () => {
    const run = (o: object = {}) => ({ state: { status: "done", command: "x", folder: "/x", passed: 1, failed: 0, skipped: 0, finished: "2026-01-01T00:00:00Z" }, brains: ["front"], notices: [], rules: {}, again: true, ...o });
    const asked: Array<[string, unknown]> = [];
    let now: object = run();
    const open = () => mount(data() as never, { editing: { token: "t", unapplied: [] }, fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }), specs: (url, body) => { if (body) asked.push([url, JSON.parse(String(body))]); return url.endsWith("/again") ? { ...now, again: false } : now; } });
    const tick = () => new Promise((ok) => setTimeout(ok, 0));
    let v = open();
    await tick();
    expect(v.page()).toContain("1 rule has tests that were not in this run");
    expect(v.page()).toContain('id="sp-again" checked');
    v.change("sp-again", "");
    await tick();
    expect(asked).toEqual([["/api/specs/tests/again", { on: false }]]);
    expect(v.run()).not.toContain('id="sp-again" checked');
    now = run({ auto: true, rules: { "front/feat-pagos|vencida": [{ file: "repo-web:src/pagos/cobrar.test.ts", case: "rechaza una tarjeta vencida", result: "passed" }] } });
    v = open();
    await tick();
    expect(v.page()).toContain("By themselves, when the agent finished.");
    expect(v.page()).not.toContain("were not in this run");
  });

  it("says before running that the project's Node is missing, and installs it", async () => {
    const node = (found: boolean) => ({ state: { status: "never", command: "pnpm exec vitest run", folder: "/x", passed: 0, failed: 0, skipped: 0, node: { asked: "22.12.0", from: ".nvmrc", version: found ? "22.12.0" : "26.1.0", found } }, brains: ["front"], notices: [], rules: {} });
    let fails = true;
    const v = mount(data() as never, {
      editing: { token: "t", unapplied: [] }, fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }),
      specs: (url) => { if (url.endsWith("/node")) { if (fails) { fails = false; throw new Error("no network"); } return node(true); } return node(false); },
    });
    const tick = () => new Promise((ok) => setTimeout(ok, 0));
    await tick();
    v.touch({ "data-action": "run" });
    await tick();
    expect(v.run()).toContain("The project asks for Node 22.12.0");
    v.touch({ "data-action": "run-node" });
    expect(v.run()).toContain("Downloading and checking Node");
    await tick();
    expect(v.run()).toContain("It could not be installed: no network");
    v.touch({ "data-action": "run-node" });
    await tick();
    expect(v.run()).toContain("With Node 22.12.0, the one the project asks for");
    expect(v.run()).toContain('data-action="run-yes"');
  });
});

describe("The same view inside a feature or a use case", () => {
  type Brain = { mount(el: object, f: string, k?: string): boolean; leave(): void; show(): void };
  const host = () => ({ innerHTML: "", on: {} as Record<string, (ev: object) => void>, addEventListener(t: string, f: (ev: object) => void) { this.on[t] = f; } });
  const names = (h: string) => [...h.matchAll(/<p class="sp-name"><a[^>]*>([^<]+)<\/a>/g)].map((m) => m[1]);

  it("shows the feature's cases and loose rules, in every brain whatever is chosen, and gives the screen back", () => {
    const local = new Map([["flowbrain.specs.brains", '["back"]']]);
    const v = mount(data(), { local, folded: true }), B = v.brain as unknown as Brain, before = v.page(), h = host();
    expect(B.mount(h, "front/feat-pagos")).toBe(true);
    expect(names(h.innerHTML)).toEqual(["Pagar el carrito", "Ver el recibo"]);
    for (const t of ['<th scope="row">front</th>', '<th scope="row">back</th>', "1 rule without a use case", "falta el reintento"]) expect(h.innerHTML).toContain(t);
    // One at a time: the parts have the same ids.
    expect(v.page()).toBe("");
    B.leave(); B.show();
    // Left drawn there, unfolding a feature in Specifications painted the hidden copy.
    expect(h.innerHTML).toBe("");
    expect(v.page()).toBe(before);
  });

  it("shows only one use case, with its rules open, and says when there is nothing", () => {
    const v = mount(data()), B = v.brain as unknown as Brain, h = host();
    expect(B.mount(h, "back/feat-pagos", "feat-pagos|pagar")).toBe(true);
    expect(names(h.innerHTML)).toEqual(["Pagar el carrito"]);
    expect(h.innerHTML).toContain('<details class="tf sp-rules" open>');
    expect(h.innerHTML).not.toContain("without a use case");
    expect(B.mount(host(), "front/feat-envios")).toBe(false);
    expect(B.mount(host(), "front/feat-pagos", "feat-pagos|nope")).toBe(false);
  });

  it("its buttons work there and nobody else answers them", () => {
    const v = mount(data(), { editing: { token: "t" }, fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }) }), B = v.brain as unknown as Brain, h = host();
    B.mount(h, "front/feat-pagos", "feat-pagos|ver-recibo");
    let stopped = 0;
    const b = { disabled: false, getAttribute: (k: string) => (k === "data-action" ? "mark" : "feat-pagos|ver-recibo") };
    h.on["click"]!({ target: { closest: () => b }, stopPropagation: () => stopped++ });
    expect(stopped).toBe(1);
    expect(v.list()).toContain('id="sp-note"');
  });
});

describe("The code of a rule and of its tests, as in the Tests of a change", () => {
  const code = { path: "src/pagos/cobrar.test.ts", changed: false, line: 3, block: { from: 3, to: 5 }, editable: { ok: true, branch: "feat/pagos", current: "feat/pagos" },
    lines: ["import x", "", 'it("rechaza una tarjeta vencida", () => {', "  expect(<b>1</b>);", "});", "// after"].map((text, i) => ({ k: " ", o: i + 1, n: i + 1, text })) };
  const K = "front/feat-pagos|vencida";
  const open = (answer: unknown = code, ok = true) => {
    const urls: string[] = [];
    const v = mount(data(), { editing: { token: "t" }, fetch: ((url: string) => { urls.push(url); return Promise.resolve({ ok, json: () => Promise.resolve(answer) }); }) as never });
    return { v, urls: () => urls.filter((u) => u.startsWith("/api/specs/code")), wait: () => new Promise((r) => setTimeout(r, 5)) };
  };
  const act = (v: ReturnType<typeof mount>, a: string, k: string, more: Record<string, string> = {}) => v.touch({ "data-a": a, "data-k": k, ...more });

  it("each file and each test opens its code in its place, asked once and only on opening", async () => {
    const { v, urls, wait } = open();
    expect(v.list()).toContain('<details class="ch-vt" data-d="' + K + '"><summary><span class="sp-well">✔ 1 test</span></summary>');
    expect(v.list()).toMatch(/data-a="block" data-k="f\|front\/feat-pagos\|vencida\|0"[^>]*><code>cobrar\.ts<\/code>/);
    expect(v.list()).toContain("«rechaza una tarjeta vencida»</button>");
    expect(urls()).toEqual([]);
    act(v, "block", "b|" + K + "|0"); await wait();
    act(v, "block", "f|" + K + "|0"); await wait();
    expect(urls()).toEqual([
      "/api/specs/code?brain=front&file=repo-web%3Asrc%2Fpagos%2Fcobrar.test.ts&line=3&test=rechaza%20una%20tarjeta%20vencida",
      "/api/specs/code?brain=front&file=repo-web%3Asrc%2Fpagos%2Fcobrar.ts&line=4",
    ]);
    // Only its lines, escaped, with the branch of the folder; "See around it" brings the whole file.
    v.write("vencida");
    const box = () => v.list().slice(v.list().indexOf('data-k="b|' + K));
    for (const t of ["lines 3 to 5", "&#60;b&#62;", "Your folder, branch <code>feat/pagos</code>", "Select lines"]) expect(box()).toContain(t);
    expect(box()).not.toContain("after");
    act(v, "block-ctx", "b|" + K + "|0"); v.write("vencid");
    expect(box()).toContain("after");
    expect(urls()).toHaveLength(2);
  });

  it("the selected lines are asked to the agent with the branch of the folder, and with no change", async () => {
    const { v, wait } = open(), k = "b|" + K + "|0";
    act(v, "block", k); await wait();
    act(v, "pick", k, { "data-n": "4" });
    v.write("Usá el importe real", "ch-code-note");
    act(v, "pick-add", k);
    expect(v.panel() + v.tray()).toContain("Usá el importe real");
    expect(v.panel()).toContain("feat/pagos");
  });

  it("an error and a place that was not found are said", async () => {
    const bad = open({ error: "no such brain" }, false), k = "f|" + K + "|0";
    act(bad.v, "block", k); await bad.wait(); bad.v.write("vencida");
    expect(bad.v.list()).toContain("The code could not be read: no such brain");
    const lost = open({ ...code, moved: true });
    act(lost.v, "block", k); await lost.wait(); lost.v.write("vencida");
    expect(lost.v.list()).toContain("these lines may be others");
  });

  it("without a server the names are left, with no button that does nothing", () => {
    const l = mount(data()).list();
    expect(l).not.toContain('data-a="block"');
    expect(l).toContain('<code title="repo-web:src/pagos/cobrar.ts#L4">cobrar.ts</code>');
    expect(l).toContain("«rechaza una tarjeta vencida»");
  });
});
