import { resolveObjectURL } from "node:buffer";
import { describe, expect, it, vi } from "vitest";
import { agentCount } from "./agent-helper.js";
import { FIDELITY_JS } from "../src/viewer-fidelity.js";
import { FILTERS_JS } from "../src/viewer-filters.js";
import { REQUEST_JS } from "../src/viewer-request.js";

const OF_REQUEST = new Set(["fd-leave", "panel", "close-panel", "remove", "empty", "request-all", "download-list", "cancel-run", "close-run"]);

/**
 * The Fidelity screen is plain JavaScript that runs in the browser. Here it is run with a minimal DOM (elements with
 * `innerHTML` and listeners) to pin down what matters: which list, how it filters and what it says when it ends up empty.
 */
type Listener = (ev: { target: Record<string, unknown> }) => void;
function mount(dataLocal: Record<string, unknown>, options: { blocks?: unknown; drawing?: Record<string, unknown>; usedBy?: (id: string) => unknown; editing?: unknown; lang?: "es"; saved?: Map<string, string>; local?: Map<string, string>; fetch?: (url: string, init: { method: string; body?: string; headers: Record<string, string> }) => Promise<unknown> } = {}) {
  const savedLocal = options.saved ?? new Map<string, string>();
  const sessionStorage = { getItem: (k: string) => savedLocal.get(k) ?? null, setItem: (k: string, v: string) => void savedLocal.set(k, v), removeItem: (k: string) => void savedLocal.delete(k) };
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
  for (const n of (dataLocal["nodes"] as Array<{ id: string; n: string }> | undefined) ?? []) byId[n.id] = n;
  const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const window = { viewerBrain: { D: dataLocal, byId: byId, esc, usedBy: options.usedBy, ...options.drawing }, filtersBrain: null as unknown, fidelityBrain: null as null | { show(id?: string): void }, FLOWBRAIN_EDITING: options.editing, codeBlocks: options.blocks, ...(options.lang ? { brainI18n: { lang: options.lang } } : {}) };
  let reloads = 0;
  new Function("window", "document", "sessionStorage", FILTERS_JS)(window, { getElementById: el }, sessionStorage);
  // "Download .md": the document keeps what is downloaded.
  const downloaded: Array<{ name: string; text: () => Promise<string> }> = [];
  const doc = { getElementById: el, body: { appendChild() {}, removeChild() {} }, createElement: () => ({ href: "", download: "", click() { const h = this.href; downloaded.push({ name: this.download, text: () => resolveObjectURL(h)!.text() }); } }) };
  // The agent request: the viewer's single component, with its panel (#request-panel) and its tray (#request-tray).
  new Function("window", "document", "localStorage", "fetch", REQUEST_JS)(window, doc, localStorage, options.fetch);
  new Function("window", "document", "sessionStorage", "fetch", "location", FIDELITY_JS)(window, doc, sessionStorage, options.fetch, { reload: () => void reloads++ });
  const root = el("fidelity");
  // On repainting the whole page, the list goes inside: it is also left in its element, as the browser would do.
  let html = "";
  Object.defineProperty(root, "innerHTML", {
    get: () => html,
    set: (v: string) => {
      html = v;
      const i = v.indexOf('<div id="fd-list">');
      el("fd-list").innerHTML = i < 0 ? "" : v.slice(i);
    },
  });
  window.fidelityBrain!.show();
  const button = (attrs: Record<string, string>) => ({ closest: (sel: string) => sel === "#app" ? null : ({ getAttribute: (k: string) => attrs[k] ?? null, hasAttribute: (k: string) => k in attrs }) });
  return {
    page: () => root.innerHTML,
    host: el,
    list: () => el("fd-list").innerHTML,
    top: () => el("fd-top").innerHTML,
    // A chart by its title, and a click on one of its bars.
    chart: (title: string) => { const p = root.innerHTML, i = p.indexOf("<h2>" + title + "</h2>"); return i < 0 ? "" : p.slice(i, p.indexOf("</section>", i)); },
    bar: (set: Record<string, string>) => root.listeners["click"]!({ target: button({ "data-fl": "fd", "data-fl-set": JSON.stringify(set) }) }),
    feats: () => [...el("fd-list").innerHTML.matchAll(/class="fd-name">[▸▾] <b>([^<]+)<\/b>/g)].map((m) => m[1]),
    // Opens or closes a feature by its name.
    open: (name: string) => root.listeners["click"]!({ target: button({ "data-action": "open", "data-k": name }) }),
    change: (id: string, value: string) => root.listeners["change"]!({ target: { id, value } }),
    write: (value: string) => root.listeners["input"]!({ target: { id: "fd-q", value } }),
    // The request's buttons (panel and tray) belong to the component; the others, to the screen.
    touch: (attrs: Record<string, string>) => (OF_REQUEST.has(attrs["data-action"] ?? "") ? el(attrs["data-action"] === "panel" ? "request-tray" : "request-panel") : root).listeners["click"]!({ target: button(attrs) }),
    panel: () => el("request-panel").innerHTML,
    tray: () => el("request-tray").innerHTML,
    downloaded: downloaded,
    // From the shared filter: a group or a statistics bar.
    group: (g: string) => root.listeners["click"]!({ target: button({ "data-fl": "fd", "data-group": g }) }),
    put: (id: string, value: string) => void ((el(id) as unknown as { value: string }).value = value),
    check: (id: string, checked: boolean) => void ((el(id) as unknown as { checked: boolean }).checked = checked),
    show: (id: string) => window.fidelityBrain!.show(id),
    reloads: () => reloads,
  };
}

type T = [string, 0 | 1, string, string, number[]];
const row = (c: number, a: string, p: number, f: string[], s: Record<string, [number, number]>, t: T[], l = "ts", k = "otros", u?: 1) => ({ to: a, c, p, l, k, f, s, t, ...(u ? { u } : {}) });
const dataLocal = {
  brains: [{ name: "front" }, { name: "back" }],
  nodes: [{ id: "front/feat-pedidos", n: "Pedidos" }],
  fidelity: {
    files: [
      row(0, "front/repo-web:src/Orders.tsx", 100, ["front/feat-pedidos"], { screens: [1, 1] }, [], "tsx", "interface"),
      row(0, "front/repo-web:src/api.ts", 50, ["front/feat-pedidos"], { http: [1, 2] }, [["http", 1, "1 llamada HTTP cuya ruta no se pudo leer", "Escribir la ruta.", [14]]]),
      // Without a feature: it does not subtract score or have tasks; it is assigned on the Unassigned screen.
      row(0, "front/repo-web:src/loose.ts", 100, [], {}, [], "ts", "otros", 1),
      { ...row(1, "back/repo-api:src/Servicio.php", 60, [], { calls: [1, 2], data: [1, 2] }, [["calls", 1, "1 llamada que no se sabe a qué método va", "Decir a qué método va.", [6]], ["data", 0, "1 acceso a una tabla sin saber qué columnas toca", "Enseñarlo con un extractor.", []]], "php", "logic"), cf: 75, o: { extractor: 1, profile: 1 } },
    ],
    uncertain: [
      { to: "back/repo-api:config.json", m: 0, l: "json", k: "otros", f: [], c: 1 },
      { to: "front/repo-web:src/tipos.ts", m: 1, l: "ts", k: "domain", f: ["front/feat-pedidos"], c: 0 },
    ],
    plan: { rules: ["Editá solo archivos del cerebro."], as: { calls: "declarala en calls.yaml", http: "declarala en la sección http", data: "seguí flowbrain coverage --guide" }, closing: ["Reindexá: flowbrain brains apply <cerebro>."] },
  },
};

// The same feature on both sides: a screen that calls an endpoint, whose method writes a table without saying its columns.
const joined = {
  brains: [{ name: "front" }, { name: "back" }],
  nodes: [
    { id: "front/feat-pedidos", n: "Pedidos", t: "feat", c: 0 }, { id: "back/feat-orders", n: "pedidos", t: "feat", c: 1 }, { id: "back/feat-vacia", n: "Vacía", t: "feat", c: 1 },
    { id: "front/scr", n: "Lista", t: "screen", at: { path: "/orders" } }, { id: "back/ep", n: "x", t: "endpoint", at: { method: "POST", path: "/api/orders" } }, { id: "back/tbl", n: "orders_t", t: "table" },
  ],
  features: [{ id: "front/feat-pedidos", walks: [] }, { id: "back/feat-orders", walks: [] }, { id: "back/feat-vacia", walks: [] }],
  edges: [{ s: "front/scr", h: "back/svc", p: "back/ep" }],
  // A walk another brain gives comes without its endpoint inside: it is its key.
  cross: { backs: { "back/ep": { steps: [{ symbol: "Repo.create", evidence: "repo-api:src/Repo.ts#L3" }] } } },
  fidelity: {
    files: [
      { ...row(0, "front/repo-web:src/List.tsx", 100, ["front/feat-pedidos"], { screens: [1, 1], http: [2, 2] }, []), o: { parser: 3 } },
      { ...row(1, "back/repo-api:src/Repo.ts", 50, ["back/feat-orders"], { data: [1, 3] }, [["data", 0, "engine text", "engine advice", [7, 9], "no_columns", [{ l: 7, s: "Repo.create", n: "back/tbl" }, { l: 9, s: "Repo.other", n: "back/tbl" }]] as unknown as T], "ts", "data"), o: { parser: 1, extractor: 1 } },
    ],
    uncertain: [{ to: "back/repo-api:src/types.ts", m: 1, l: "ts", k: "domain", f: ["back/feat-orders"], c: 1 }],
    plan: dataLocal.fidelity.plan,
  },
};

describe("Fidelity screen", () => {
  it("one item per feature, with its parts in every brain together, the ones with gaps first (dec. 372)", () => {
    const v = mount(joined);
    expect(v.feats()).toEqual(["Pedidos", "Vacía"]);
    // 1 screen, 2 HTTP calls and 1 of 3 accesses: 4 of 6.
    expect(v.list()).toContain("66.6%</b> <small>4 of 6</small>");
    expect(v.list()).toContain("2 gaps");
    const chain = [...v.list().matchAll(/class="fd-state (\w+)"[^>]*>([^<]+)</g)].map((e) => `${e[2]}:${e[1]}`);
    expect(chain).toEqual(["Screen:ok", "HTTP:ok", "Data 33.3%:no"]);
    // The criterion, with the project's own numbers, and each link with what it means that it is missing.
    expect(v.page()).toContain("the index saw <b>6</b> relations");
    expect(v.page()).toContain("followed <b>4</b> to the other end");
    expect(v.page()).toContain("What is measured, link by link");
    // Nothing to follow is said, not hidden.
    expect(v.list()).toContain("None of its files is in the index");
    // In one brain, the feature is left with its part in it.
    v.change("fd-brain", "0");
    expect(v.feats()).toEqual(["Pedidos"]);
    expect(v.list()).toContain("100%</b> <small>3 of 3</small>");
  });

  it("a gap can be left out, one by one, and stays listed; the file with no owner leads to itself (dec. 409)", async () => {
    const ep = (id: string, line: number) => ({ id: `back/svc-a:GET:${id}`, n: `GET ${id}`, t: "endpoint", c: 1, at: { method: "GET", path: id, evidence: `repo-api:src/index.ts#L${line}` } });
    const two = [{ n: "back/svc-a:GET:/" }, { n: "back/svc-a:GET:/ok" }];
    const F = { ...row(1, "back/repo-api:src/index.ts", 0, [], { inputs: [0, 2] }, [["inputs", 0, "x", "y", [], "no_reach", two] as unknown as T]), z: [{ k: "unresolved", l: 4, s: "run", c: "job.<run>", w: "a <reason>" }] };
    const D = { brains: dataLocal.brains, nodes: [ep("/", 64), ep("/ok", 70)], features: [], edges: [], architecture: [] as object[], fidelity: { files: [F], uncertain: [], plan: dataLocal.fidelity.plan } };
    const sent: Array<Record<string, unknown>> = [], blocks = { create: () => ({ button: (o: { label: string; line: number; wide: boolean }) => `[${o.label}@${o.line}${o.wide ? "w" : ""}]`, box: () => "", listen() {}, clicked() {}, fresh() {}, typed: () => false, act: () => false }) };
    const v = mount(D, { editing: { token: "t" }, blocks, fetch: (_u, init) => { if (init.body) sent.push(JSON.parse(init.body)); return Promise.resolve({ ok: true, json: () => Promise.resolve({ change: true, written: "back/excluded.yaml" }) }); } });
    v.open("__none");
    const at = { "data-a": F.to }, inside = /data-what="exclude:no_reach"[^>]*data-in="([^"]*)"/.exec(v.list())![1]!;
    expect(v.list()).toContain("[See its block of code@64w]");
    expect(v.list()).toContain("marked as not product");
    expect(v.list()).toContain(`#/unassigned/${encodeURIComponent(F.to)}`);
    expect(v.list()).toContain("1 left out");
    expect(v.list()).toContain("Why: a &#60;reason&#62;");
    v.touch({ ...at, "data-action": "resolve", "data-what": "exclude:no_reach", "data-in": inside });
    expect(v.list()).toContain("An endpoint leaves with all its gaps");
    v.check("fd-z-0", true); v.check("fd-z-1", false); v.put("fd-z-why", "alive");
    v.touch({ ...at, "data-action": "exclude", "data-kind": "no_reach" });
    await vi.waitFor(() => expect(v.reloads()).toBe(1));
    v.touch({ ...at, "data-action": "include", "data-i": "0" });
    await vi.waitFor(() => expect(v.reloads()).toBe(2));
    const base = { type: "exclude", brain: "back", file: "repo-api:src/index.ts" };
    expect(sent).toEqual([{ ...base, items: [{ endpoint: "svc-a:GET:/" }], why: "alive", undo: false }, { ...base, items: [{ gap: "unresolved", in: "run", about: "job.<run>" }], undo: true }]);
    const start = mount({ ...D, architecture: [{ to: F.to, r: "start", b: "App", c: 1 }] });
    start.open("__none");
    expect(start.list()).toContain("it needs none");
    expect(start.list()).not.toContain('data-what="exclude');
  });

  it("the gaps of a file go in one card, those of the same endpoint or method together, and the buttons once (dec. 410)", async () => {
    const ep = (id: string) => ({ id: `back/svc-a:GET:${id}`, n: `GET ${id}`, t: "endpoint", c: 1, at: { method: "GET", path: id } });
    const file = (to: string, t: unknown[]) => ({ ...row(1, `back/repo-api:src/${to}`, 0, [], { inputs: [0, 1], contract: [0, 1], calls: [0, 1], data: [0, 1] }, t as T[]) });
    const same = file("index.ts", [["inputs", 0, "stops", "follow", [], "no_reach", [{ n: "back/svc-a:GET:/" }]], ["contract", 0, "untyped", "type it", [], "no_response", [{ n: "back/svc-a:GET:/" }]]]);
    // From the data to the endpoint: the card goes in the first link, and the other one says where it is.
    const mixed = file("mix.ts", [["data", 0, "no columns", "teach", [9], "no_columns", [{ l: 9, s: "Repo.save", n: "back/tbl" }]], ["calls", 1, "unknown", "say", [7], "unresolved", [{ l: 7, s: "Repo.save", c: "job.run" }]], ["inputs", 0, "stops", "follow", [], "no_reach", [{ n: "back/svc-a:GET:/x" }]]]);
    const D = { brains: dataLocal.brains, nodes: [ep("/"), ep("/x"), { id: "back/tbl", n: "orders_t", t: "table", c: 1 }], features: [], edges: [], fidelity: { files: [same, mixed], uncertain: [], plan: dataLocal.fidelity.plan } };
    const sent: Array<{ items?: unknown }> = [];
    const v = mount(D, { editing: { token: "t" }, fetch: (_u, init) => { if (init.body) sent.push(JSON.parse(init.body)); return Promise.resolve({ ok: true, json: () => Promise.resolve({ change: true, written: "x", lines: ["a"] }) }); } });
    v.open("__none");
    const cards = v.list().split('<div class="fd-gap">').slice(1), [one, two] = cards as [string, string];
    expect(cards).toHaveLength(2);
    expect(one).toContain("<b>GET /</b>: <b>2 problems</b>");
    expect(one.match(/fd-mark" aria-hidden="true">✕/g)).toHaveLength(2);
    expect(one).toContain("It does not say what it returns.");
    for (const a of ["explain", "resolve", "request"]) expect(one.match(new RegExp(`data-action="${a}"`, "g"))).toHaveLength(1);
    expect(one.match(/The agent resolves it/g)).toHaveLength(1);
    expect(two).toContain("<b>3 problems</b>");
    // The method is told once, with its two problems, and the endpoint apart.
    expect(two.match(/<code>Repo\.save<\/code>/g)).toHaveLength(1);
    expect(two.match(/<ol class="fd-route">/g)).toHaveLength(2);
    expect(v.list().match(/it is in its card, above/g)).toHaveLength(2);
    // Leaving it out is for all of them: the endpoint once, and each gap of the method.
    const what = "exclude:no_reach,unresolved,no_columns";
    expect(two).toContain(`data-what="${what}"`);
    v.touch({ "data-a": mixed.to, "data-action": "resolve", "data-what": what, "data-in": "__none" });
    for (const i of [0, 1, 2]) v.check(`fd-z-${i}`, true);
    v.touch({ "data-a": mixed.to, "data-action": "exclude", "data-kind": what.slice(8) });
    await vi.waitFor(() => expect(sent.at(-1)?.items).toHaveLength(3));
    expect(sent.at(-1)!.items).toEqual(expect.arrayContaining([{ endpoint: "svc-a:GET:/x" }, { gap: "unresolved", in: "Repo.save", about: "job.run" }, { gap: "no_columns", in: "Repo.save", about: "tbl" }]));
    // And so is the prompt.
    v.touch({ "data-a": same.to, "data-action": "explain", "data-k": `__none|${same.to}|0,1`, "data-in": "__none", "data-i": "0,1", "data-of": "gap" });
    await vi.waitFor(() => expect(v.list()).toContain("close 2 gaps of the same file"));
    expect(v.list()).toContain("These gaps (inputs, no_reach; contract, no_response)");
    // Filtered by what a person resolves, the card has only that.
    v.group("you");
    expect(v.list()).not.toContain("3 problems");
  });

  it("copies where the code is as a sentence to go on writing in any AI, from the root of the project (dec. 411)", async () => {
    const D = { brains: [{ name: "front" }, { name: "back", roots: { "repo-api": "packages/api" } }], nodes: [{ id: "back/svc-a:GET:/", n: "GET /", t: "endpoint", c: 1, at: { method: "GET", path: "/", evidence: "repo-api:src/index.ts#L64" } }], features: [], edges: [],
      fidelity: { files: [{ ...row(1, "back/repo-api:src/index.ts", 0, [], { inputs: [0, 1], calls: [0, 1] }, [["inputs", 0, "x", "y", [], "no_reach", [{ n: "back/svc-a:GET:/" }]], ["calls", 1, "x", "y", [7], "unresolved", [{ l: 7, s: "run", c: "job.run" }]]] as unknown as T[]) }], uncertain: [], plan: dataLocal.fidelity.plan } };
    const texts = (v: ReturnType<typeof mount>) => { v.open("__none"); return [...new Set([...v.list().matchAll(/data-action="path" data-text="([^"]*)"/g)].map((m) => m[1]))]; };
    // Without a server too: it only needs the page.
    expect(texts(mount(D))).toEqual(expect.arrayContaining(["In the file `packages/api/src/index.ts`: ", "In the file `packages/api/src/index.ts`, on line 64 is the endpoint `GET /`. ", "In the file `packages/api/src/index.ts`, on line 7, inside `run`: "]));
    const es = mount(D, { lang: "es" });
    expect(texts(es)).toContain("En el archivo `packages/api/src/index.ts`, en la línea 64, está el endpoint `GET /`. ");
    expect(es.list()).toContain("Copiar ruta");
    // A project made before this has no folder of its repos: the path inside the repo.
    expect(texts(mount({ ...D, brains: dataLocal.brains }))).toContain("In the file `src/index.ts`: ");
    const writeText = vi.fn((_: string) => Promise.resolve());
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    try { es.touch({ "data-action": "path", "data-text": "En el archivo x: " }); } finally { vi.unstubAllGlobals(); }
    expect(writeText).toHaveBeenCalledWith("En el archivo x: ");
  });

  it("open, each gap says what cannot be taken for granted, where it is, what it touches and where it shows", () => {
    const v = mount(joined);
    v.open("pedidos");
    expect(v.list()).toContain("What you can't take for granted");
    expect(v.list()).toContain("2 table accesses do not say which columns they use");
    expect(v.list()).toContain("If a column of these tables changes");
    expect(v.list()).toContain('<code>Repo.create</code> <small>Repo.ts:7</small>');
    expect(v.list()).toContain('Line 7: gets to <a href="#/n/back%2Ftbl">orders_t</a>, but which columns it uses is unknown.');
    expect(v.list()).toContain('<b>Feature: </b><a href="#/f/back%2Ffeat-orders">pedidos</a>');
    expect(v.list()).toContain("It shows in 1 endpoint and 1 screen");
    expect(v.list()).toContain('<a href="#/contracts/back%2Fep">POST /api/orders</a>');
    expect(v.list()).toContain('<a href="#/p/front%2Fscr">/orders</a>');
    // Where the rest comes from, and its files: the ones with nothing to follow say so.
    expect(v.list()).toContain("<b>80%</b> was read from the code, <b>20%</b> was declared by a project extractor.");
    expect(v.list()).toContain("1 file with code but nothing to follow");
    expect(v.list()).toContain('href="#/f/back%2Ffeat-orders">Its card (back)</a>');
    v.open("pedidos");
    expect(v.list()).not.toContain("What you can't take for granted");
  });

  it("the way to a gap: where it starts, what was followed and the line where it stops (dec. 375)", () => {
    const symbol = "back/repo-api:src/Repo.ts#Repo.create", data = JSON.parse(JSON.stringify(joined)) as typeof joined;
    data.fidelity.files[1]!.t = [["calls", 1, "x", "y", [7], "unresolved", [{ l: 7, s: "Repo.create", c: "res.cookie" }]]] as unknown as T[];
    const usedBy = () => ({ callers: [], tests: [], endpoints: ["back/ep"], screens: ["front/scr"], routes: [
      { to: "back/ep", steps: ["back/repo-api:src/Ctl.ts#Ctl.create", symbol] }, { to: null, steps: ["back/repo-api:src/Job.ts#run", symbol] }, { to: "back/ep2", steps: [symbol] }] });
    const v = mount({ ...data, nodes: [...data.nodes, { id: "back/ep2", n: "y", t: "endpoint", at: { method: "GET", path: "/api/other" } }] }, { usedBy });
    v.open("pedidos");
    const route = v.list().slice(v.list().indexOf('<ol class="fd-route">'), v.list().indexOf("</ol>"));
    const text = route.replace(/<\/li>/g, "|").replace(/<[^>]+>/g, "").replace(/ +(?=\|)/g, "");
    expect(text).toBe("✓Screen /orders|✓Endpoint POST /api/orders|✓Ctl.create Ctl.ts|✓Repo.create Repo.ts:7|✕It stops here. Line 7: calls res.cookie, and which code runs was not found. It may be code of the project the index did not reach, or a method of a library.|");
    // The other endpoint, apart; what nobody calls is no start when an endpoint gets there.
    expect(v.list()).toContain("See 1 more way that gets here");
    expect(v.list()).toContain("GET /api/other");
    expect(v.list()).not.toContain("starts here");
    // No screen or endpoint: it says where it starts.
    const alone = mount({ ...data, cross: { backs: {} } }, { usedBy: () => ({ ...usedBy(), endpoints: [], screens: [], routes: [usedBy().routes[1]!] }) });
    alone.open("pedidos");
    expect(alone.list()).toContain("run</code></a> <small>Job.ts · starts here: no screen or endpoint gets to it");
  });

  it("the address of a feature opens it, even with a filter that left it out", () => {
    const v = mount(joined);
    v.group("complete");
    expect(v.feats()).toEqual([]);
    v.show("back/feat-orders");
    expect(v.list()).toContain("What you can't take for granted");
  });

  it("the code of no feature is one more row, with the way to assign it", () => {
    const v = mount(dataLocal);
    expect(v.feats()).toEqual(["In no feature", "Pedidos"]);
    expect(v.list()).toContain("1 feature and the code of no feature");
    v.open("__none");
    expect(v.list()).toContain('href="#/unassigned"');
    // A gap from before its kinds were told keeps the engine's own text.
    expect(v.list()).toContain("1 llamada que no se sabe a qué método va");
  });

  it("the filters choose features and leave in view only the gaps they name", () => {
    const v = mount(dataLocal);
    v.open("__none");
    v.group("agent");
    expect(v.feats()).toEqual(["In no feature"]);
    expect(v.list()).toContain("1 acceso a una tabla");
    expect(v.list()).not.toContain("1 llamada que no se sabe");
    v.group("agent");
    v.change("fd-signal", "http");
    expect(v.feats()).toEqual(["Pedidos"]);
    v.change("fd-signal", "");
    v.write("Orders.tsx");
    expect(v.feats()).toEqual(["Pedidos"]);
    v.write("no-existe");
    expect(v.list()).toContain("No feature matches");
    expect(v.list()).toContain('data-fl-clean="1"');
    expect(mount({ brains: [], nodes: [], fidelity: null }).page()).toContain("There is no code index");
  });

  it("the charts say how much was followed by brain, file type, layer and link, and how many files are in each range (dec. 373)", () => {
    const v = mount(joined);
    expect(v.chart("By brain")).toMatch(/front <small>1 file<.*100% · no gaps.*back <small>1 file<.*33.3% · 2 gaps/);
    expect(v.chart("By file type")).toMatch(/\.ts <small>.*33.3%.*/);
    expect(v.chart("By file type")).toMatch(/\.tsx <small>.*100%/);
    expect(v.chart("By layer")).toMatch(/Data <small>.*33.3%/);
    expect(v.chart("By link")).toContain("Table accesses");
    expect(v.chart("Files by how much was followed")).toMatch(/20–39%<.*1 file.*100%<.*1 file/);
  });

  it("a bar filters the list and the other charts; its own chart keeps every bar to choose another", () => {
    const v = mount(joined);
    v.bar({ language: ".ts" });
    // Each feature is left with its files of that type, and the ones without any leave.
    expect(v.feats()).toEqual(["pedidos"]);
    expect(v.list()).toContain("33.3%</b> <small>1 of 3</small>");
    expect(v.chart("By file type")).toContain(".tsx");
    expect(v.chart("By file type")).toContain("ignoring the chosen type");
    expect(v.chart("By link")).not.toContain("HTTP calls");
    expect(v.chart("By brain")).toContain("no file matches the other filters");
    v.bar({ language: ".ts" });
    v.bar({ range: "100" });
    expect(v.list()).toContain("100%</b> <small>3 of 3</small>");
    expect(v.chart("Files by how much was followed")).toContain("20–39%");
  });

  it("it remembers the filter and what was open on reload", () => {
    const savedLocal = new Map<string, string>();
    const v = mount(dataLocal, { saved: savedLocal });
    v.group("agent");
    v.open("__none");
    const again = mount(dataLocal, { saved: savedLocal });
    expect(again.feats()).toEqual(["In no feature"]);
    expect(again.list()).toContain("What you can't take for granted");
  });

  it("agent request: \"Request\" per file and \"Request all N of the list\", with the gaps in view, to the single panel", async () => {
    const local = new Map<string, string>();
    const v = mount(dataLocal, { local });
    // Nothing to copy and paste: no texts or copy buttons.
    expect(v.page()).not.toContain("<textarea");
    expect(v.page()).not.toContain("Copy");
    v.open("pedidos"); v.open("__none");
    // Each file has its "Request", whatever it lacks; above, everything the list lacks.
    expect(v.list().match(/data-action="request" data-type="fidelity" data-k="a\|/g)).toHaveLength(2);
    expect(v.list()).toContain('data-k="l|" data-et="Request what the 2 files are missing"');
    v.touch({ "data-action": "request", "data-type": "fidelity", "data-k": "a|front/repo-web:src/api.ts" });
    expect(v.list()).toContain("✔ In the request");
    expect(agentCount(v.tray())).toBe("1");
    // The card: the file, its score and what it lacks.
    expect(v.panel()).toContain("<code>src/api.ts</code> <small>repo-web</small>");
    expect(v.panel()).toContain(">50/100</span>");
    expect(v.panel()).toContain('title="1 llamada HTTP cuya ruta no se pudo leer">HTTP calls · L14</span>');
    expect(v.panel()).toContain('data-action="remove" data-type="fidelity" data-k="front/repo-web:src/api.ts"');
    // The whole list: it adds what is missing (Servicio.php, only with the calls part, the one in view).
    v.group("you");
    v.touch({ "data-action": "request", "data-type": "fidelity", "data-k": "l|" });
    expect(agentCount(v.tray())).toBe("2");
    const items = (JSON.parse(local.get("flowbrain.request")!) as { items: Array<{ type: string; k: string; brain: string; repo: string; data: { file: string; p: number; t: unknown[] } }> }).items;
    expect(items.map((x) => [x.type, x.k, x.brain, x.repo, x.data.file])).toEqual([["fidelity", "front/repo-web:src/api.ts", "front", "repo-web", "repo-web:src/api.ts"], ["fidelity", "back/repo-api:src/Servicio.php", "back", "repo-api", "repo-api:src/Servicio.php"]]);
    expect(items[1]!.data.t).toEqual([["calls", "1 llamada que no se sabe a qué método va", [6]]]);
    // The .md: the same plan as flowbrain fidelity --plan, in English, from lowest to highest score.
    v.touch({ "data-action": "download-list" });
    expect(v.downloaded[0]!.name).toBe("fidelity-plan.md");
    const md = await v.downloaded[0]!.text();
    expect(md).toContain("Goal: bring the fidelity score of 2 files");
    expect(md).toContain("- [ ] calls: 1 llamada que no se sabe a qué método va (L6).");
    expect(md).not.toContain("- [ ] data");
    expect(md).toContain("- **http**: declarala en la sección http");
    expect(md).toContain("1. Reindexá: flowbrain brains apply <cerebro>.");
    expect(md.indexOf("src/api.ts")).toBeLessThan(md.indexOf("src/Servicio.php"));
    // The whole list again: everything is already there, so it removes it.
    v.touch({ "data-action": "request", "data-type": "fidelity", "data-k": "l|" });
    expect(agentCount(v.tray())).toBe("");
  });

  it("on returning, what was requested is brought up to date with what the page measures: what is no longer missing leaves", () => {
    const local = new Map<string, string>();
    const v = mount(dataLocal, { local });
    v.touch({ "data-action": "request", "data-type": "fidelity", "data-k": "l|" });
    expect(agentCount(v.tray())).toBe("2");
    // It was reindexed: api.ts reached 100 and Servicio.php no longer has the data gap.
    const files = (dataLocal.fidelity.files as Array<Record<string, unknown>>).map((x) =>
      x["to"] === "front/repo-web:src/api.ts" ? { ...x, p: 100, s: { http: [2, 2] }, t: [] } : x["to"] === "back/repo-api:src/Servicio.php" ? { ...x, t: (x["t"] as T[]).filter((t) => t[0] !== "data") } : x);
    const other = mount({ ...dataLocal, fidelity: { ...dataLocal.fidelity, files: files } }, { local });
    expect(agentCount(other.tray())).toBe("1");
    const items = (JSON.parse(local.get("flowbrain.request")!) as { items: Array<{ k: string; data: { t: unknown[] } }> }).items;
    expect(items.map((x) => [x.k, x.data.t.length])).toEqual([["back/repo-api:src/Servicio.php", 1]]);
  });

  it("served with an agent: the panel estimates the cost per file and \"Request all\" sends a \"fidelity\" batch", async () => {
    const requests: Array<{ url: string; body: Record<string, unknown> | null }> = [];
    const fetch = (url: string, init: { method: string; body?: string }) => {
      requests.push({ url, body: init.body ? JSON.parse(init.body) : null });
      const json = url === "/api/agent/run" ? { run: { id: "l1", type: "fidelity", status: "running" }, jobs: [] } : { jobs: [], runs: [] };
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(json) });
    };
    const agent = { providers: [{ id: "claude-code", name: "Claude Code", models: [{ id: "claude-opus-5-5", name: "Opus 5.5", default: true, costByFidelityUsd: 0.25 }] }] };
    const v = mount(dataLocal, { editing: { token: "t", unapplied: [], agent: agent }, fetch });
    v.touch({ "data-action": "request", "data-type": "fidelity", "data-k": "l|" });
    expect(v.panel()).toContain("≈ US$ 0.50");
    expect(v.panel()).toContain("3 gaps to resolve");
    expect(v.panel()).toContain("In 2 batches of up to 10 files of the same repo");
    v.touch({ "data-action": "request-all" });
    await new Promise((ok) => setTimeout(ok, 0));
    const run = requests.find((p) => p.url === "/api/agent/run")!.body!;
    expect(run).toMatchObject({ type: "fidelity", provider: "claude-code", model: "claude-opus-5-5" });
    expect(run["files"]).toEqual([
      { brain: "front", file: "repo-web:src/api.ts", score: 50, tasks: [{ signal: "http", what: "1 llamada HTTP cuya ruta no se pudo leer", lines: [14] }] },
      { brain: "back", file: "repo-api:src/Servicio.php", score: 60, tasks: [{ signal: "calls", what: "1 llamada que no se sabe a qué método va", lines: [6] }, { signal: "data", what: "1 acceso a una tabla sin saber qué columnas toca", lines: [] }] },
    ]);
  });

  it("opened as a file it is read-only and says so; served, it offers to resolve what depends on a person", () => {
    const fixed = mount(dataLocal);
    fixed.open("pedidos"); fixed.open("__none");
    expect(fixed.page()).toContain("This page is read-only");
    expect(fixed.page()).toContain("flowbrain viewer --serve");
    expect(fixed.list()).not.toContain('data-action="resolve"');
    expect(fixed.list()).toContain("You resolve it");
    // Adding to the request needs no server: it comes out as .md.
    expect(fixed.list().match(/data-action="request" data-type="fidelity" data-k="a\|/g)).toHaveLength(2);
    const served = mount(dataLocal, { editing: { token: "t", unapplied: ["back"] } });
    served.open("pedidos"); served.open("__none");
    expect(served.page()).not.toContain("read-only");
    // What a person resolves has its button; what the agent does, does not. Assigning to a feature is no longer done here.
    expect(served.list()).not.toContain("sumar-sugerida");
    expect(served.list()).toContain(">Write the route</button>");
    expect(served.list()).toContain(">Choose target</button>");
    expect(served.list().match(/The agent resolves it/g)).toHaveLength(1);
    expect(served.page()).toContain('data-action="apply" data-brain="back">Reindex back');
  });

  it("in Spanish: the usual texts, and the plan for the model stays in English", () => {
    const v = mount(joined, { lang: "es" });
    expect(v.page()).toContain("<h1>Fidelidad</h1>");
    expect(v.page()).toContain("Qué se mide, eslabón por eslabón");
    v.open("pedidos");
    expect(v.list()).toContain("Qué no podés dar por cierto");
    expect(v.list()).toContain("2 accesos a tablas no dicen qué columnas usan");
    v.touch({ "data-action": "request", "data-type": "fidelity", "data-k": "f|pedidos" });
    expect(v.panel()).toContain("<h2>Agente</h2>");
    v.touch({ "data-action": "download-list" });
    return v.downloaded[0]!.text().then((md) => expect(md).toContain("# Fidelity plan"));
  });

  it("on changing language, the filter's fixed texts are redone", () => {
    const listenersLocal: Array<() => void> = [];
    const i18n = { lang: "en", onChange: (fn: () => void) => void listenersLocal.push(fn) };
    const savedLocal = new Map<string, string>();
    const sessionStorage = { getItem: (k: string) => savedLocal.get(k) ?? null, setItem: (k: string, v: string) => void savedLocal.set(k, v) };
    const els = new Map<string, { innerHTML: string; addEventListener(): void }>();
    const el = (id: string) => { if (!els.has(id)) els.set(id, { innerHTML: "", addEventListener() {} }); return els.get(id)!; };
    const window = { viewerBrain: { D: dataLocal, byId: {}, esc: (x: unknown) => String(x) }, filtersBrain: null, brainI18n: i18n, fidelityBrain: null as null | { show(): void } };
    new Function("window", "document", "sessionStorage", FILTERS_JS)(window, { getElementById: el }, sessionStorage);
    new Function("window", "document", REQUEST_JS)(window, { getElementById: el });
    new Function("window", "document", "sessionStorage", FIDELITY_JS)(window, { getElementById: el }, sessionStorage);
    window.fidelityBrain!.show();
    expect(el("fidelity").innerHTML).toContain("Search a feature");
    i18n.lang = "es";
    listenersLocal.forEach((fn) => fn());
    window.fidelityBrain!.show();
    expect(el("fidelity").innerHTML).toContain("Buscar una funcionalidad");
  });

  it("resolve: choosing a target shows the candidates as buttons and sends the brain's ids", async () => {
    const requests: Array<{ url: string; method: string; token: string | undefined; body: unknown }> = [];
    const detail = {
      brain: "back", inputs: ["repo-api:src/Servicio.php", "repo-api:src"], features: [{ id: "feat-stock", name: "Stock" }], owners: [],
      http: [{ line: 9, method: "POST", base: "${api}", from: "Servicio.warn" }],
      calls: [{ line: 6, from: "Servicio.buscar", call: "repo.traer", candidates: ["repo-api:src/RepoA.php#RepoA.traer", "repo-api:src/RepoB.php#RepoB.traer"] }],
    };
    const fetch = (url: string, init: { method: string; body?: string; headers: Record<string, string> }) => {
      requests.push({ url, method: init.method, token: init.headers["x-flowbrain-token"], body: init.body ? JSON.parse(init.body) : null });
      const json = url.startsWith("/api/file") ? detail : { written: "back/calls.yaml", change: true, missingReindex: false, message: "Declarado.", unapplied: [] };
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(json) });
    };
    const v = mount(dataLocal, { editing: { token: "secreto", unapplied: [] }, fetch });
    const wait = () => new Promise((ok) => setTimeout(ok, 0));
    v.open("__none");
    v.touch({ "data-action": "resolve", "data-what": "calls", "data-in": "__none", "data-a": "back/repo-api:src/Servicio.php" });
    expect(v.list()).toContain("Reading the file");
    await wait();
    // The id that travels is the brain's, without the prefix the viewer adds.
    expect(requests[0]).toEqual({ url: "/api/file?brain=back&file=repo-api%3Asrc%2FServicio.php", method: "GET", token: "secreto", body: null });
    expect(v.list()).toContain("there is a call to <code>repo.traer</code>. Where does it go?");
    expect(v.list()).toContain('data-action="declare-call" data-line="6" data-toward="repo-api:src/RepoA.php#RepoA.traer">RepoA.traer');
    expect(v.list()).not.toContain("<select");
    v.touch({ "data-action": "declare-call", "data-line": "6", "data-toward": "repo-api:src/RepoB.php#RepoB.traer" });
    await wait();
    expect(requests[1]!.body).toEqual({ type: "call", line: 6, toward: "repo-api:src/RepoB.php#RepoB.traer", brain: "back", file: "repo-api:src/Servicio.php" });
    expect(v.list()).toContain("Declarado. (back/calls.yaml)");
    v.touch({ "data-action": "reload" });
    expect(v.reloads()).toBe(1);
  });
});

describe("project extractors that need a look", () => {
  const data = (extractors: unknown[]) => ({ ...dataLocal, fidelity: { ...dataLocal.fidelity, extractors: extractors.map((x) => ({ ...(x as object), c: 0 })) } });
  it("says above what failed and whether its last good result is in use, in both languages", () => {
    const x = { n: "repo-a/10-x.mjs", k: "failed", e: "Error: <boom>", v: 1, now: 5, before: 5 };
    const en = mount(data([x])).page();
    expect(en).toContain("failed: <code>Error: &#60;boom&#62;</code>. Meanwhile, its last good result is used.");
    expect(mount(data([{ ...x, v: 0 }]), { lang: "es" }).page()).toContain("Nada de lo que declara está en el índice.");
    expect(mount(data([{ n: "repo-a/x", k: "drop", now: 2, before: 20 }]), { lang: "es" }).page()).toContain("devolvió 2 datos y la vez anterior fueron 20");
    // The ones only waiting for approval go together in one line: what they declared is in use.
    const wait = mount(data([{ n: "repo-a/1", k: "unapproved", v: 1 }, { n: "repo-a/2", k: "unapproved", v: 1 }])).page();
    expect(wait).toContain("<summary>2 project extractors wait for your approval");
    // With several brains the command asks which one: it is said.
    expect(wait).toContain("<code>flowbrain extractors approve --brain front</code>");
    expect(mount(data([])).page()).not.toContain("fd-extractors");
  });

  // A call nobody serves and another one that somebody already said is external (dec. 374).
  const image = { ...dataLocal, fidelity: { ...dataLocal.fidelity, files: [
    { ...row(0, "front/repo-web:src/Image.ts", 50, ["front/feat-pedidos"], { http: [2, 3] }, [["http", 1, "1 HTTP call that reaches no known endpoint", "x", [14], "no_target", [{ l: 14, s: "Image.upload", c: "POST ${IMG}/images", w: "ask Ana" }]] as unknown as T]), x: [{ l: 30, s: "Image.pay", c: "POST ${PAY}/pay", b: "${PAY}", w: "the payment provider" }] },
  ] } };

  it("a call nobody serves is marked as external on the spot; one already external is listed and can be taken back", async () => {
    const edits: Array<Record<string, unknown>> = [];
    const fetch = (url: string, init: { method: string; body?: string }) => {
      if (url === "/api/edit") edits.push(JSON.parse(init.body!));
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ written: "flowbrain.yaml", change: true, missingReindex: false, calls: 2, message: "m" }) });
    };
    const v = mount(image, { editing: { token: "t", unapplied: [] }, fetch });
    v.open("pedidos");
    expect(v.list()).toContain("External services");
    expect(v.list()).toContain("the payment provider");
    expect(v.list()).toContain("«ask Ana»");
    const at = { "data-a": "front/repo-web:src/Image.ts" };
    v.touch({ ...at, "data-action": "resolve", "data-what": "outside:no_target", "data-in": "pedidos" });
    expect(v.list()).toContain('id="fd-x-14"');
    v.put("fd-x-14", "the image server");
    v.touch({ ...at, "data-action": "outside", "data-line": "14" });
    await new Promise((ok) => setTimeout(ok, 0));
    expect(v.list()).toContain("External service: 2 calls are no longer a gap.");
    v.touch({ ...at, "data-action": "inside", "data-line": "30" });
    await new Promise((ok) => setTimeout(ok, 0));
    expect(edits).toMatchObject([{ type: "external", line: 14, what: "the image server" }, { type: "external", line: 30, what: null, undo: true }]);
    // Without a server there is nothing to write it with.
    const fixed = mount(image); fixed.open("pedidos");
    expect(fixed.list()).not.toContain('data-action="outside"');
    expect(fixed.list()).not.toContain('data-action="inside"');
  });

  it("\"Explain what it does\": the prompt for the person's LLM, before \"Request this file\"", () => {
    const v = mount(image, { lang: "es" });
    v.open("pedidos");
    expect(v.list()).toMatch(/data-action="explain"[^>]*><svg[\s\S]*?<\/svg>Explicar funcionalidad<\/button><button[^>]*>Pedir este archivo/);
    v.touch({ "data-action": "explain", "data-k": "pedidos|front/repo-web:src/Image.ts|0", "data-in": "pedidos", "data-a": "front/repo-web:src/Image.ts", "data-i": "0", "data-of": "gap" });
    // Without clipboard it leaves the text in view.
    const text = v.list();
    expect(text).toContain("copialo de acá");
    expect(text).toContain("Talk to me in Spanish");
    expect(text).toContain("line 14, in Image.upload, calls POST ${IMG}/images, a person said: ask Ana");
    expect(text).toContain("The source is not included");
  });

  it("\"Resolve everything\" is on top, says how many and how much, and runs only when confirmed", async () => {
    const runs: Array<Record<string, unknown>> = [];
    const fetch = (url: string, init: { method: string; body?: string }) => {
      if (url === "/api/agent/run") runs.push(JSON.parse(init.body!));
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(url === "/api/agent/run" ? { run: { id: "l1", type: "fidelity", status: "running" }, jobs: [] } : { jobs: [], runs: [] }) });
    };
    const agent = { providers: [{ id: "claude-code", name: "Claude Code", models: [{ id: "claude-opus-5-5", name: "Opus 5.5", default: true, costByFidelityUsd: 0.25 }] }] };
    const v = mount(dataLocal, { editing: { token: "t", unapplied: [], agent }, fetch });
    const p = v.page();
    expect(p.indexOf('data-action="all-ask"')).toBeGreaterThan(0);
    expect(p.indexOf('data-action="all-ask"')).toBeLessThan(p.indexOf('id="fd-list"'));
    expect(p).toContain("≈ US$ 0.50");
    // It looks like the header's "Agent" button.
    expect(p).toContain('class="button sp-request" data-action="all-ask"');
    v.group("you");
    v.touch({ "data-action": "all-ask" });
    expect(runs).toHaveLength(0);
    expect(v.top()).toContain("Start with 2 files");
    v.touch({ "data-action": "all-go" });
    await new Promise((ok) => setTimeout(ok, 0));
    // Everything, whatever the filter shows.
    expect((runs[0]!["files"] as Array<{ tasks: unknown[] }>).map((f) => f.tasks.length)).toEqual([1, 2]);
    // Without an agent it prepares the request to download.
    const fixed = mount(dataLocal);
    fixed.touch({ "data-action": "all-list" });
    expect(agentCount(fixed.tray())).toBe("2");
  });

  it("a call whose code was not found is said to be a library's; the ones already said are listed and can be taken back (dec. 376)", async () => {
    const edits: Array<Record<string, unknown>> = [];
    const fetch = (url: string, init: { method: string; body?: string }) => {
      if (url === "/api/edit") edits.push(JSON.parse(init.body!));
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ written: "calls.yaml", change: true, missingReindex: true, message: "m" }) });
    };
    const file = "front/repo-web:src/cookie.ts";
    const data = { ...dataLocal, fidelity: { ...dataLocal.fidelity, files: [{ ...row(0, file, 50, ["front/feat-pedidos"], { calls: [1, 2] }, [["calls", 1, "x", "y", [15], "unresolved", [{ l: 15, s: "set", c: "res.cookie" }]] as unknown as T]), y: [{ l: 20, s: "clear", c: "res.clearCookie", w: "express" }] }] } };
    const v = mount(data, { editing: { token: "t", unapplied: [] }, fetch });
    v.open("pedidos");
    expect(v.list()).toContain("Calls to libraries");
    expect(v.list()).toContain("<code>res.clearCookie</code>");
    v.touch({ "data-action": "resolve", "data-what": "library", "data-a": file, "data-in": "pedidos" });
    v.put("fd-y-15-0", "express");
    v.touch({ "data-action": "library", "data-a": file, "data-line": "15", "data-call": "res.cookie", "data-from": "fd-y-15-0" });
    await new Promise((ok) => setTimeout(ok, 0));
    expect(v.list()).toContain("it stops being a gap when the brain is reindexed");
    v.touch({ "data-action": "no-library", "data-a": file, "data-line": "20", "data-call": "res.clearCookie" });
    await new Promise((ok) => setTimeout(ok, 0));
    expect(edits).toMatchObject([{ type: "library", line: 15, call: "res.cookie", library: "express" }, { type: "library", line: 20, call: "res.clearCookie", library: null, undo: true }]);
    const fixed = mount(data); fixed.open("pedidos");
    expect(fixed.list()).not.toContain('data-what="library"');
  });

  it("the prompt of a gap also closes it, and the page finds out by measuring again, not by being told (dec. 377)", async () => {
    vi.useFakeTimers();
    try {
      const file = "front/repo-web:src/cookie.ts", saved = new Map<string, string>();
      let version = "aa";
      const fetch = (url: string) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(url === "/api/version" ? { version } : { lines: ["code"] }) });
      const gap = (line: number) => ["calls", 1, "one call", "y", [line], "unresolved", [{ l: line, s: "set", c: "res.cookie" }]] as unknown as T;
      const data = (gaps: T[]) => ({ ...dataLocal, fidelity: { ...dataLocal.fidelity, files: [row(0, file, gaps.length ? 50 : 100, ["front/feat-pedidos"], { calls: [gaps.length ? 1 : 2, 2] }, gaps)] } });
      const page = (gaps: T[], v: string) => mount(data(gaps), { editing: { token: "t", version: v, unapplied: [] }, fetch, saved });
      const first = page([gap(15)], "aa");
      first.open("pedidos");
      first.touch({ "data-action": "explain", "data-k": "pedidos|" + file + "|0", "data-in": "pedidos", "data-a": file, "data-i": "0", "data-of": "gap" });
      await vi.advanceTimersByTimeAsync(10);
      for (const part of ["Step 1. Explain it", "stop and wait for my answer", "repo-web:src/cookie.ts#set", "flowbrain brains apply front", "flowbrain fidelity src/cookie.ts --brain front"]) expect(first.list()).toContain(part);
      expect(first.list()).toContain("Waiting for your LLM");
      // Nothing changed: it keeps waiting. It changed and it is quiet: it reloads.
      await vi.advanceTimersByTimeAsync(9000);
      expect(first.reloads()).toBe(0);
      version = "bb";
      await vi.advanceTimersByTimeAsync(9000);
      expect(first.reloads()).toBe(1);
      // The same gap on another line is still the same gap.
      const second = page([gap(22)], "bb");
      expect(second.page()).not.toContain("Closed in");
      expect(second.list()).toContain("this gap is still here");
      const third = page([], "cc");
      expect(third.page()).toContain("Closed in <code>cookie.ts</code>");
      // Said once.
      expect(page([], "cc").page()).not.toContain("Closed in");
    } finally { vi.useRealTimers(); }
  });
});

describe("a file with nothing to follow can be asked about, and hidden gaps are said (dec. 416)", () => {
  it("each file without gaps to show copies a prompt that asks whether that is true", async () => {
    const v = mount(dataLocal, { lang: "es", editing: { token: "t", unapplied: [] }, fetch: (url) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(url.startsWith("/api/file") ? { lines: ["export type A = 1;"] } : {}) }) });
    v.open("pedidos");
    const to = "front/repo-web:src/tipos.ts", key = /data-k="(l\|[^"]*tipos\.ts)"[^>]*data-of="blank"/.exec(v.list())![1]!;
    expect(v.list()).toContain("Consultar a tu IA</button>");
    v.touch({ "data-action": "explain", "data-k": key, "data-in": /data-in="([^"]*)"[^>]*data-of="blank"/.exec(v.list())![1]!, "data-a": to, "data-i": "0", "data-of": "blank" });
    await new Promise((r) => setTimeout(r, 5));
    const h = v.list();
    // Without a clipboard the text stays in view, and its list stays open.
    expect(h).toContain('<details class="fd-through" open>');
    expect(h).toContain("found nothing to follow in this file");
    expect(h).toContain("- src/tipos.ts (repo-web, brain front)");
    expect(h).toContain("Talk to me in Spanish");
    expect(h).toContain("export type A = 1;");
    expect(h).toContain("flowbrain fidelity src/tipos.ts --brain front --json");
  });

  it("says how many files with gaps the filters hide, with the way to see them", () => {
    const v = mount(dataLocal);
    expect(v.list()).not.toContain("because of the filters");
    v.touch({ "data-fl": "fd", "data-group": "complete" });
    expect(v.list()).toContain("2 files with gaps are not here because of the filters.");
    v.touch({ "data-action": "show-gaps" });
    expect(v.list()).not.toContain("because of the filters");
    expect(v.page()).toMatch(/class="fd-group on"[^>]*data-group="gaps"/);
  });
});

describe("an endpoint that ends there on purpose (dec. 417)", () => {
  const ends = { ...joined, fidelity: { ...joined.fidelity, files: [{ ...row(1, "back/repo-api:src/Auth.ts", 50, ["back/feat-orders"], { inputs: [0, 1] }, [["inputs", 0, "1 endpoint", "x", [], "no_reach", [{ n: "back/ep" }]] as unknown as T]) }] } };
  it("one click says so: it leaves only that gap, with its reason", async () => {
    const edits: Array<Record<string, unknown>> = [];
    const v = mount(ends as unknown as Record<string, unknown>, { editing: { token: "t", unapplied: [] }, fetch: (url, init) => { if (url === "/api/edit") edits.push(JSON.parse(init.body!) as Record<string, unknown>); return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ written: "excluded.yaml", change: true }) }); } });
    v.open("pedidos");
    expect(v.list()).toMatch(/If the code does nothing else, it is not a gap: <button[^>]*data-action="ends-here" data-a="back\/repo-api:src\/Auth\.ts" data-n="back\/ep">Yes, it ends here<\/button>/);
    v.touch({ "data-action": "ends-here", "data-a": "back/repo-api:src/Auth.ts", "data-n": "back/ep" });
    await new Promise((r) => setTimeout(r, 5));
    expect(edits).toEqual([{ type: "exclude", brain: "back", file: "repo-api:src/Auth.ts", items: [{ gap: "no_reach", about: "ep" }], why: "It ends here on purpose", undo: false }]);
  });
  it("what the agent could not close and explained waits for a person, and can be left out with its reason", async () => {
    const to = "back/repo-api:src/Auth.ts", item = { type: "fidelity", k: to, brain: "back", repo: "repo-api", data: { to, brain: "back", file: "repo-api:src/Auth.ts", p: 50, t: [["inputs", "1 endpoint", [], "no_reach"]] } };
    const local = new Map([["flowbrain.request", JSON.stringify({ v: 1, items: [], panel: true, stage: "working", clean: ["t"], res: { ["fidelity|" + to]: { l: "L", ok: false, c: null, m: { code: "follows", agent: "it is not implemented" }, e: null, it: item } } })]]);
    const edits: Array<Record<string, unknown>> = [];
    const agent = { providers: [{ id: "claude-code", name: "Claude Code", models: [{ id: "opus", name: "Opus", default: true }] }] };
    const v = mount(ends as unknown as Record<string, unknown>, { local, editing: { token: "t", unapplied: [], agent }, fetch: (url, init) => { if (url === "/api/edit") edits.push(JSON.parse(init.body!) as Record<string, unknown>); return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(url === "/api/agent" ? { runs: [{ id: "L", type: "fidelity", status: "finished" }], jobs: [{ id: "t", run: "L", repo: "repo-api", batch: { n: 1, of: 1 }, status: "finished", steps: [], files: [{ brain: "back", file: "repo-api:src/Auth.ts" }], outcomes: [] }] } : { written: "x", change: true }) }); } });
    await new Promise((r) => setTimeout(r, 5));
    const p = v.panel();
    expect(p).toContain("For you to decide");
    expect(p).toContain("It is up to you. The agent says: «it is not implemented»");
    expect(p).not.toContain("It could not resolve it");
    // Its reason is also in the card of the gap, not only in the panel.
    v.open("pedidos");
    expect(v.list()).toMatch(/What the agent said of [^]*<p>it is not implemented<\/p><div class="fd-action"><button[^>]*data-action="fd-leave"/);
    v.touch({ "data-action": "fd-leave", "data-k": to });
    await new Promise((r) => setTimeout(r, 5));
    expect(edits[0]).toMatchObject({ type: "exclude", brain: "back", items: [{ endpoint: "ep" }], why: "it is not implemented" });
  });
});

describe("the walk of a gap, drawn in its place (dec. 422)", () => {
  const ev = "repo-api:src/Repo.ts#L3", step = (symbol: string, more = {}) => ({ symbol, evidence: `repo-api:src/${symbol.split(".")[0]}.ts#L3`, ...more });
  const data = (kind: string, steps: object[]) => ({ ...joined, cross: { backs: { "back/ep": { steps } } }, nodes: joined.nodes.map((n) => (n.id === "back/ep" ? { ...n, at: { method: "POST", path: "/api/orders", evidence: ev } } : n)),
    fidelity: { ...joined.fidelity, files: [{ ...row(1, "back/repo-api:src/Ctl.ts", 50, ["back/feat-orders"], { inputs: [0, 1] }, [["inputs", kind === "unfinished" ? 1 : 0, "1 endpoint", "x", [], kind, [{ n: "back/ep" }]] as unknown as T]) }] } }) as unknown as Record<string, unknown>;
  const rowsOf = (html: string) => html.slice(html.indexOf('<ol class="fd-route">'), html.indexOf("</ol>")).replace(/<\/li>/g, "|").replace(/<[^>]+>/g, "").replace(/ +(?=\|)/g, "");
  const steps = [step("Ctl.list"), step("Repo.list", { unfinished: 9 }), step("Errors.adapt", { onlyOnFailure: true })];

  it("the method nobody wrote is the one that is wrong, and what only runs if something fails goes apart", () => {
    const v = mount(data("unfinished", steps));
    v.open("pedidos");
    expect(rowsOf(v.list())).toBe("✓Screen /orders|✓Endpoint POST /api/orders Copy path|✓Ctl.list Ctl.ts|✕Repo.list Repo.ts:9Not implemented. All it does is fail saying so, so this endpoint always answers with an error.|⋯Only if something fails: Errors.adapt|");
    expect(v.list()).not.toContain('data-action="ends-here"');
    // There is nothing to declare: it is not asked of the agent that only writes in the brain.
    expect(v.list()).not.toContain("Request this file");
    expect(v.page()).toContain("<p>1 endpoint ends in a method that is not implemented: that is code to write, not something to declare.</p>");
  });

  it("it opens on the piece where it stops, with its code, moves with the page and goes back to the map when closed", () => {
    const calls: unknown[][] = [], host = { innerHTML: "", appendChild() {}, scrollIntoView() {} };
    const drawing = { embed: (_h: unknown, o: { id: string; card: string; code: boolean; marks: null | ((y: { id: string }) => boolean) }) => { calls.push(["embed", o.id, o.card, o.code, o.marks ? o.marks({ id: o.card }) : null]); return true; }, move: () => { calls.push(["move"]); return true; }, release: () => void calls.push(["release"]) };
    const at = (v: ReturnType<typeof mount>, m?: string) => { const b = /data-action="walk" data-k="([^"]*)" data-n="([^"]*)" data-m="([^"]*)" aria-expanded="(\w+)"/.exec(v.list())!; v.touch({ "data-action": "walk", "data-k": b[1]!, "data-n": b[2]!, "data-m": m ?? b[3]! }); return b[4]; };
    const v = mount(data("unfinished", steps), { drawing });
    Object.assign(v.host("fd-draw"), host);
    v.open("pedidos");
    expect(v.list()).toContain("See the walk");
    expect(v.list()).not.toContain("See its block of code");
    expect(at(v)).toBe("false");
    // What nobody wrote already says so in the drawing: no other mark.
    expect(calls).toEqual([["embed", "back/ep", "m:back/repo-api:src/Repo.ts#Repo.list", true, null]]);
    expect(v.list()).toContain('id="fd-draw"');
    v.group("all");
    expect(calls.at(-1)).toEqual(["move"]);
    expect(at(v)).toBe("true");
    expect(calls.at(-1)).toEqual(["release"]);
    expect(v.list()).not.toContain('id="fd-draw"');
    // A walk that was cut: its last step is marked.
    const cut = mount(data("no_reach", [step("Ctl.list"), step("Repo.list"), step("Errors.adapt", { onlyOnFailure: true })]), { drawing });
    Object.assign(cut.host("fd-draw"), host);
    cut.open("pedidos"); at(cut);
    expect(calls.at(-1)).toEqual(["embed", "back/ep", "m:back/repo-api:src/Repo.ts#Repo.list", true, true]);
  });
});
