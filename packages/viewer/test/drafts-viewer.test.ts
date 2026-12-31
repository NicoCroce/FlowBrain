import { agentCount } from "./agent-helper.js";
import { describe, expect, it } from "vitest";
import { DRAFTS_JS } from "../src/viewer-drafts.js";
import { FILTERS_JS } from "../src/viewer-filters.js";
import { MARKDOWN_JS } from "../src/viewer-markdown.js";
import { REQUEST_JS } from "../src/viewer-request.js";

/**
 * The Drafts screen (dec. 234), with the single request component and the filter, over a minimal DOM and a fake
 * server: it lists what is in `_drafts/`, shows the diff, accepts (and reloads), discards (asking), returns to the agent with a
 * note as a `draft` item of the request, and is the "To review" stage of the "Agent" button (dec. 236), with a single number.
 */
type Listener = (ev: { target: Record<string, unknown>; type?: string }) => void;
interface Call { url: string; body: Record<string, unknown> | null }
const OF_REQUEST = new Set(["panel", "stage", "close-panel", "remove", "empty", "request-all", "download-list", "cancel-run", "close-run"]);

const B = (o: Record<string, unknown>) => ({ brain: "tienda", repo: null, name: null, modified: 1000, ...o });
const LIST = [
  B({ origin: "_drafts/product/feat-avisos.md", id: "feat-avisos", target: "product/feat-avisos.md", status: "new", class: "feature", name: "Avisos", modified: 5000 }),
  B({ origin: "_drafts/product/feat-checkout.md", id: "feat-checkout", target: "product/feat-checkout.md", status: "different", class: "specs", name: "Checkout" }),
  B({ origin: "_drafts/repo-shop/technology/lib-ui.md", id: "lib-ui", target: "technology/lib-ui.md", status: "new", class: "library", repo: "repo-shop" }),
  B({ origin: "_drafts/notes/table-payments.md", id: "table-payments", target: null, status: "note", class: "note" }),
];
const DIFF = {
  ...LIST[1], draft: "---\nsummary: Nuevo.\n---\n", current: "---\nsummary: Viejo.\n---\n",
  changes: [{ where: "field", name: "resumen", change: "changed", lines: [["-", "summary: Viejo."], ["+", "summary: Nuevo."]] }],
};
const AGENT = { unavailable: null, providers: [{ id: "claude", name: "Claude Code", models: [{ id: "opus", name: "Opus", default: true, costByPageUsd: { draft: 0.25 } }] }] };

function mount(options: { editing?: boolean; list?: unknown[]; runs?: unknown[]; jobs?: unknown[]; accept?: unknown; confirm?: boolean; diff?: unknown } = {}) {
  const calls: Call[] = [];
  let listLocal = [...((options.list ?? LIST) as Array<Record<string, unknown>>)];
  let runsLocal = options.runs ?? [], jobsLocal = options.jobs ?? [];
  const responder = (url: string, bodyContent: Record<string, unknown> | null): [number, unknown] => {
    if (url === "/api/drafts") return [200, { drafts: listLocal }];
    if (url.startsWith("/api/drafts/diff")) return [200, options.diff ?? DIFF];
    if (url === "/api/drafts/accept") return [200, options.accept ?? { brains: [{ brain: "tienda", moved: (bodyContent!["drafts"] as Array<{ origin: string }>).map((b) => b.origin), skipped: [], errors: [] }] }];
    if (url === "/api/drafts/discard") { listLocal = listLocal.filter((x) => x["origin"] !== bodyContent!["origin"]); return [200, { discarded: bodyContent!["origin"] }]; }
    if (url === "/api/agent") return [200, { jobs: jobsLocal, runs: runsLocal }];
    if (url === "/api/agent/run") return [200, { run: { id: "l1", type: "draft", created: 1, status: "running" }, jobs: [] }];
    return [404, { error: "no" }];
  };
  const fetch = (url: string, init?: { body?: string }) => {
    const bodyContent = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    calls.push({ url, body: bodyContent });
    const [status, j] = responder(url, bodyContent);
    return Promise.resolve({ ok: status === 200, status: status, json: () => Promise.resolve(j) });
  };
  const saved = new Map<string, string>();
  const sessionStorage = { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) };
  const local = new Map<string, string>();
  const localStorage = { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v) };
  type El = { innerHTML: string; textContent: string; attributes: Record<string, string>; listeners: Record<string, Listener>; addEventListener(t: string, f: Listener): void; setAttribute(k: string, v: string): void };
  const elements = new Map<string, El>();
  const el = (id: string) => {
    if (!elements.has(id)) {
      const e: El = { innerHTML: "", textContent: "", attributes: {}, listeners: {}, addEventListener(t, f) { const before = e.listeners[t]; e.listeners[t] = before ? (ev) => { before(ev); f(ev); } : f; }, setAttribute(k, v) { e.attributes[k] = v; } };
      elements.set(id, e);
    }
    return elements.get(id)!;
  };
  const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  let reloads = 0;
  const questions: string[] = [];
  const window = {
    viewerBrain: { D: { brains: [{ name: "tienda" }] }, byId: { "table-payments": { n: "payments" } }, esc },
    FLOWBRAIN_EDITING: options.editing === false ? undefined : { token: "t", unapplied: [], agent: AGENT },
    location: { hash: "#/drafts", reload: () => { reloads++; } },
    confirm: (p: string) => { questions.push(p); return options.confirm !== false; },
    addEventListener() {},
    draftsBrain: null as null | { show(): void },
    requestBrain: null as null | { paint(): void; update(): void },
  };
  const doc = { getElementById: el, body: { appendChild() {}, removeChild() {} } };
  const root = el("drafts");
  let html = "";
  Object.defineProperty(root, "innerHTML", {
    get: () => html,
    set: (v: string) => {
      html = v;
      const i = v.indexOf('<div id="dr-list">');
      el("dr-list").innerHTML = i < 0 ? "" : v.slice(i);
    },
  });
  if (options.diff) new Function("window", MARKDOWN_JS)(window);
  new Function("window", "document", "sessionStorage", FILTERS_JS)(window, doc, sessionStorage);
  new Function("window", "document", "localStorage", "fetch", REQUEST_JS)(window, doc, localStorage, fetch);
  new Function("window", "document", "sessionStorage", "fetch", DRAFTS_JS)(window, doc, sessionStorage, fetch);
  const button = (attrs: Record<string, string>) => ({ closest: () => ({ disabled: false, getAttribute: (k: string) => attrs[k] ?? null, hasAttribute: (k: string) => k in attrs }) });
  const wait = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); };
  return {
    calls: calls, saved: saved, questions: questions, local,
    reloads: () => reloads,
    goTo: (h: string) => { window.location.hash = h; window.requestBrain!.paint(); },
    show: async () => { window.draftsBrain!.show(); await wait(); return html; },
    page: () => html,
    list: () => el("dr-list").innerHTML,
    count: () => agentCount(el("request-tray").innerHTML),
    // An agent run that changes (and what is in _drafts/ afterwards): the component asks again.
    agent: async (o: { runs: unknown[]; jobs: unknown[]; list?: unknown[] }) => { runsLocal = o.runs; jobsLocal = o.jobs; if (o.list) listLocal = [...(o.list as Array<Record<string, unknown>>)]; window.requestBrain!.update(); await wait(); },
    requestSaved: () => JSON.parse(local.get("flowbrain.request") ?? "{}") as { stage?: string },
    panel: () => el("request-panel").innerHTML,
    tray: () => el("request-tray").innerHTML,
    touch: async (attrs: Record<string, string>) => {
      const target = OF_REQUEST.has(attrs["data-action"] ?? "") ? el(attrs["data-action"] === "panel" ? "request-tray" : "request-panel") : root;
      target.listeners["click"]!({ target: button(attrs) });
      await wait();
    },
    touchPanel: async (attrs: Record<string, string>) => { el("request-panel").listeners["click"]!({ target: button(attrs) }); await wait(); },
    writePanel: (k: string, text: string) => el("request-panel").listeners["input"]!({ type: "input", target: { tagName: "TEXTAREA", value: text, getAttribute: (a: string) => (a === "data-k" ? k : null) } }),
    writeContext: (k: string, text: string) => el("request-panel").listeners["input"]!({ type: "input", target: { tagName: "TEXTAREA", value: text, getAttribute: (a: string) => (a === "data-ctx" ? k : a === "data-type" ? "draft" : null) } }),
    write: (k: string, text: string) => root.listeners["input"]!({ type: "input", target: { tagName: "TEXTAREA", value: text, getAttribute: (a: string) => (a === "data-k" ? k : null) } }),
  };
}
const K = (origin: string) => `tienda|${origin}`;

describe("Drafts screen", () => {
  it("without a server it does not invent a list: it says why and gives the terminal commands", async () => {
    const v = mount({ editing: false });
    const h = await v.show();
    expect(h).toContain("read-only");
    expect(h).toContain("flowbrain viewer --serve");
    expect(h).toContain("flowbrain promote &#60;id...&#62; --write --brain tienda");
    expect(v.calls.filter((l) => l.url.startsWith("/api/drafts"))).toEqual([]);
    // The "To review" stage of the "Agent" button says the same: the viewer must be served.
    await v.touch({ "data-action": "stage", "data-k": "review" });
    expect(v.panel()).toContain("Reviewing the drafts needs the served viewer");
    expect(v.panel()).toContain("from the flowbrain menu («Open the viewer»)");
    expect(v.count()).toBe("");
  });

  it("it lists the drafts with their class and change, counts them with ONE number (\"Agent\" button and title) and filters by class", async () => {
    const v = mount();
    const h = await v.show();
    expect(v.count()).toBe("4");
    expect(h).toContain('<h1>Drafts <span class="chip" title="4 drafts to review">4</span></h1>');
    for (const t of ["Avisos", "Checkout", "lib-ui", "table-payments", "New page", "Changes a page", "Note to review", "Accept all (3)"]) expect(h).toContain(t);
    // The common filter's groups: one per class with what there is.
    expect(h).toContain('data-group="note"');
    expect(h).not.toContain('data-group="technology"');
    await v.touch({ "data-fl": "dr", "data-group": "note" });
    expect(v.page()).not.toContain("Avisos");
    expect(v.page()).not.toContain("Accept all");
  });

  it("empty: it explains where drafts come from and offers the way", async () => {
    const v = mount({ list: [] });
    const h = await v.show();
    expect(h).toContain("No drafts to review");
    expect(h).toContain('href="#/features"');
  });

  it("\"See changes\" brings the field-by-field diff against the page", async () => {
    const v = mount();
    await v.show();
    await v.touch({ "data-action": "view", "data-k": K("_drafts/product/feat-checkout.md") });
    expect(v.calls.some((l) => l.url === "/api/drafts/diff?brain=tienda&origin=_drafts%2Fproduct%2Ffeat-checkout.md")).toBe(true);
    expect(v.list()).toContain("Replaces <code>product/feat-checkout.md</code>");
    expect(v.list()).toContain('<span class="dr-l dr-minus">- summary: Viejo.</span><span class="dr-l dr-more">+ summary: Nuevo.</span>');
  });

  it("\"Accept\" sends that draft, and if it compiled, reloads the page with a notice for afterwards", async () => {
    const v = mount();
    await v.show();
    await v.touch({ "data-action": "accept", "data-k": K("_drafts/product/feat-avisos.md") });
    expect(v.calls.find((l) => l.url === "/api/drafts/accept")?.body).toEqual({ drafts: [{ brain: "tienda", origin: "_drafts/product/feat-avisos.md" }] });
    expect(v.reloads()).toBe(1);
    expect(v.saved.get("flowbrain.drafts.notice")).toBe('{"n":1}');
    // On repainting (after reloading), the notice is shown once.
    expect(await v.show()).toContain("Accepted 1 draft");
    expect(v.saved.has("flowbrain.drafts.notice")).toBe(false);
  });

  it("if the brain stops compiling it does not reload: it shows that it was undone and the errors", async () => {
    const v = mount({ accept: { brains: [{ brain: "tienda", moved: [], skipped: [], errors: ["technology/lib-ui.md:3: unknown repo"] }] } });
    await v.show();
    await v.touch({ "data-action": "accept", "data-k": K("_drafts/repo-shop/technology/lib-ui.md") });
    expect(v.reloads()).toBe(0);
    expect(v.page()).toContain("Nothing was accepted: the brain stopped compiling, so it was undone");
    expect(v.page()).toContain("technology/lib-ui.md:3: unknown repo");
  });

  it("\"Accept all\" takes the filtered list without the notes and says how many pages it replaces", async () => {
    const v = mount();
    await v.show();
    await v.touch({ "data-action": "accept-all" });
    expect(v.questions[0]).toContain("Accept 3 drafts? 1 page is replaced");
    expect((v.calls.find((l) => l.url === "/api/drafts/accept")?.body?.["drafts"] as Array<{ origin: string }>).map((b) => b.origin)).toEqual([
      "_drafts/product/feat-avisos.md", "_drafts/product/feat-checkout.md", "_drafts/repo-shop/technology/lib-ui.md",
    ]);
  });

  it("\"Discard\" asks (it cannot be undone); without confirming it deletes nothing", async () => {
    const no = mount({ confirm: false });
    await no.show();
    await no.touch({ "data-action": "discard", "data-k": K("_drafts/notes/table-payments.md") });
    expect(no.questions[0]).toContain("can't be undone");
    expect(no.calls.some((l) => l.url === "/api/drafts/discard")).toBe(false);
    const v = mount();
    await v.show();
    await v.touch({ "data-action": "discard", "data-k": K("_drafts/notes/table-payments.md") });
    expect(v.calls.find((l) => l.url === "/api/drafts/discard")?.body).toEqual({ brain: "tienda", origin: "_drafts/notes/table-payments.md" });
    expect(v.page()).toContain("Discarded: _drafts/notes/table-payments.md");
    expect(v.count()).toBe("3");
  });

  it("\"Request correction\" adds a \"draft\" item to the single request with the note, and goes out in a batch in English", async () => {
    const v = mount();
    await v.show();
    const k = K("_drafts/product/feat-checkout.md");
    await v.touch({ "data-action": "view", "data-k": k });
    expect(v.list()).toContain('data-action="request" data-type="draft"');
    // Without a note it can be asked for too: the agent compares it with the code (dec. 414).
    expect(v.list()).toContain("What to fix (optional)");
    await v.touch({ "data-action": "request", "data-type": "draft", "data-k": k });
    expect(v.panel()).toContain('data-k="request">To request <span class="rq-num">1</span>');
    await v.touch({ "data-action": "request", "data-type": "draft", "data-k": k });
    expect(v.panel()).toContain('data-k="request">To request <span class="rq-num">0</span>');
    v.write(k, "El resumen tiene que decir que se paga con tarjeta");
    await v.touch({ "data-action": "request", "data-type": "draft", "data-k": k });
    // Returned to the agent: it moves from "To review" to "To request" (it waits for the agent, not the person); the number does not count twice.
    expect(v.panel()).toContain('data-k="request">To request <span class="rq-num">1</span>');
    expect(v.panel()).toContain('data-k="review">To review <span class="rq-num">3</span>');
    expect(v.count()).toBe("4");
    expect(v.page()).toContain('title="3 drafts to review">3</span>');
    expect(v.panel()).toContain("El resumen tiene que decir que se paga con tarjeta");
    expect(v.panel()).toContain("≈ US$ 0.25");
    await v.touch({ "data-action": "request-all" });
    expect(v.calls.find((l) => l.url === "/api/agent/run")?.body).toEqual({
      type: "draft", provider: "claude", model: "opus", parallel: 4,
      items: [{ brain: "tienda", feature: "feat-checkout", draft: "_drafts/product/feat-checkout.md", line: "- brain tienda · draft _drafts/product/feat-checkout.md (replaces product/feat-checkout.md) · the person asks: El resumen tiene que decir que se paga con tarjeta" }],
    });
    // A note already says its own: it is requested without writing anything.
    await v.touch({ "data-action": "request", "data-type": "draft", "data-k": K("_drafts/notes/table-payments.md") });
    expect(v.panel()).toContain('data-k="request">To request <span class="rq-num">2</span>');
    expect(v.panel()).toContain('data-k="review">To review <span class="rq-num">2</span>');
  });

  it("the \"To review\" stage of the \"Agent\" button: the same rows, diff, correction and \"Accept all\"; no loose tab or notice", async () => {
    const v = mount({ runs: [{ id: "l0", type: "feature", created: 4000, status: "finished", brains: ["tienda"] }] });
    await v.show();
    // Neither a loose link in the bar nor another number: what the agent left is a mark on its row.
    expect(v.tray()).not.toContain('href="#/drafts"');
    expect(v.tray()).not.toContain("new draft");
    expect(v.list()).toContain("From the agent");
    await v.touch({ "data-action": "stage", "data-k": "review" });
    let p = v.panel();
    expect(p).toContain('data-k="review">To review <span class="rq-num">4</span>');
    expect(p).toContain("<span>4 drafts to review</span>");
    expect(p).toContain('data-action="accept-all">Accept all (3)</button>');
    expect(p).toContain('<a class="button small" href="#/drafts" data-action="close-panel">Open the full review</a>');
    expect(p).toContain("From the agent");
    expect(p).toContain('data-action="discard" data-k="tienda|_drafts/product/feat-checkout.md"');
    // "See changes" in the panel: the same diff as on the screen.
    const k = K("_drafts/product/feat-checkout.md");
    await v.touchPanel({ "data-action": "view", "data-k": k });
    expect(v.panel()).toContain("Replaces <code>product/feat-checkout.md</code>");
    expect(v.panel()).toContain('<textarea id="bp-note-1"');
    // "Request correction" from the panel, with the note written there: it moves to "To request".
    v.writePanel(k, "Falta el caso de tarjeta rechazada");
    await v.touchPanel({ "data-action": "request", "data-type": "draft", "data-k": k });
    p = v.panel();
    expect(v.requestSaved().stage).toBe("request");
    expect(p).toContain("Falta el caso de tarjeta rechazada");
    expect(p).toContain('data-k="review">To review <span class="rq-num">3</span>');
    // "Accept all" in the panel takes what is to review (without the notes or what was returned to the agent).
    await v.touch({ "data-action": "stage", "data-k": "review" });
    await v.touchPanel({ "data-action": "accept-all" });
    expect((v.calls.find((l) => l.url === "/api/drafts/accept")?.body?.["drafts"] as Array<{ origin: string }>).map((b) => b.origin)).toEqual([
      "_drafts/product/feat-avisos.md", "_drafts/repo-shop/technology/lib-ui.md",
    ]);
  });

  it("when a run that left new drafts finishes, the panel moves by itself to \"To review\"", async () => {
    const v = mount({ list: LIST.slice(1) });
    await v.show();
    expect(v.count()).toBe("3");
    const batch = { id: "t1", run: "l1", repo: "repo-shop", batch: { n: 1, of: 1 }, status: "running", items: [] };
    await v.agent({ runs: [{ id: "l1", type: "feature", created: 4000, status: "running" }], jobs: [batch] });
    expect(v.requestSaved().stage).toBe("request");
    await v.agent({ runs: [{ id: "l1", type: "feature", created: 4000, status: "finished" }], jobs: [{ ...batch, status: "finished", finished: 1, outcomes: [] }], list: LIST });
    expect(v.requestSaved().stage).toBe("review");
    expect(v.count()).toBe("4");
    expect(v.panel()).toContain('<div class="rq-stage" data-stage="review">');
    expect(v.panel()).toContain("From the agent");
  });
});

describe("a draft is read as a page, with its date (dec. 414)", () => {
  const PAGE = { fields: [{ name: "id", value: "feat-checkout" }, { name: "summary", value: "New <one>." }, { name: "code", value: ["a", "b", "c", "d", "e", "f", "g"] }, { name: "cases", value: [{ id: "pay", name: "Pay", steps: ["one"] }] }], sections: [{ name: "", text: "# Checkout" }, { name: "What it is", text: "**Pays** with [[table-payments]]." }] };
  const CHANGED = { ...DIFF, page: PAGE, changes: [...DIFF.changes.map((c) => ({ ...c, name: "summary" })), { where: "section", name: "What it is", change: "new", lines: [["+", "x"]] }, { where: "section", name: "Old", change: "removed", lines: [["-", "y"]] }] };
  it("its fields and its text, with what changes marked, and line by line when asked", async () => {
    const v = mount({ diff: CHANGED });
    await v.show();
    const k = K("_drafts/product/feat-checkout.md");
    await v.touch({ "data-action": "view", "data-k": k });
    const h = v.list();
    expect(h).toContain('<dt>Summary <span class="chip sp-notice">changes</span></dt><dd>New &#60;one&#62;.</dd>');
    expect(h).toContain("<details><summary>7</summary><ul><li><code>a</code></li>");
    expect(h).toContain('<strong>Pay</strong><dl class="dr-fields"><dt>Id</dt><dd><code>pay</code></dd>');
    expect(h).toContain('<h3>What it is <span class="chip sp-ok">added</span></h3><p><strong>Pays</strong> with <a href="#/n/table-payments">payments</a>.</p>');
    expect(h).toContain("Removed: Old.");
    expect(h).not.toContain("dr-minus");
    await v.touch({ "data-action": "draft-view", "data-v": "text", "data-k": k });
    expect(v.list()).toContain('<span class="dr-l dr-minus">- summary: Viejo.</span>');
  });

  it("the newest first, under the day it was written", async () => {
    const day = 86_400_000, now = Date.now();
    const v = mount({ list: [{ ...LIST[0], modified: now - 40 * day }, { ...LIST[1], modified: now }, { ...LIST[2], modified: now }] });
    const h = await v.show();
    expect(h).toMatch(/<h3>Today <span class="chip">2<\/span><\/h3>[^]*Checkout[^]*lib-ui[^]*<li class="dr-day"><h3>[A-Z][a-z]+ \d+[^<]* <span class="chip">1<\/span>[^]*Avisos/);
    expect(h).toMatch(/Written: Today \d\d:\d\d<\/small>/);
    await v.touch({ "data-action": "stage", "data-k": "review" });
    expect(v.panel()).toContain('<li class="dr-day"><h3>Today <span class="chip">2</span></h3></li>');
  });

  it("the note can also be written or changed in «To request»", async () => {
    const v = mount();
    await v.show();
    const k = K("_drafts/product/feat-checkout.md");
    await v.touch({ "data-action": "request", "data-type": "draft", "data-k": k });
    v.writeContext(k, "Say it\nshorter");
    await v.touch({ "data-action": "request-all" });
    expect((v.calls.find((l) => l.url === "/api/agent/run")?.body?.["items"] as Array<{ line: string }>)[0]).toEqual({ brain: "tienda", feature: "feat-checkout", draft: "_drafts/product/feat-checkout.md", line: "- brain tienda · draft _drafts/product/feat-checkout.md (replaces product/feat-checkout.md) · the person asks: Say it shorter" });
  });
});

describe("who wrote each draft (dec. 415)", () => {
  it("says it and leads to the request; the ones equal to their page do not count and go apart", async () => {
    const v = mount({ list: [
      { ...LIST[0], by: { kind: "request", id: "a1b2c3d4e5f6", created: Date.now() } }, { ...LIST[1], by: null }, { ...LIST[2], by: { kind: "index" } },
      { ...LIST[2], origin: "_drafts/repo-shop/technology/svc-shop.md", id: "svc-shop", status: "equal", by: { kind: "index" } },
    ] });
    const h = await v.show();
    expect(v.count()).toBe("3");
    expect(h).toMatch(/Written by: your request of Today \d\d:\d\d\. <button type="button" class="rq-go dr-by" data-action="history" data-k="a1b2c3d4e5f6">See what was asked and answered<\/button>/);
    expect(h).toContain("Written by: not known");
    expect(h).toContain("Written by: FlowBrain, when indexing.");
    expect(h).toContain("Accept all (3)");
    expect(h).toMatch(/<details class="dr-same"><summary>Same as their page: nothing to decide <span class="chip">1<\/span>[^]*svc-shop/);
    await v.touch({ "data-action": "history", "data-k": "a1b2c3d4e5f6" });
    expect(v.panel()).toContain('data-stage="history"');
    expect(v.calls.some((c) => c.url === "/api/agent/history/entry?id=a1b2c3d4e5f6")).toBe(true);
  });
});
