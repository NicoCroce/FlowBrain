import { resolveObjectURL } from "node:buffer";
import { describe, expect, it } from "vitest";
import { agentCount } from "./agent-helper.js";
import { UNASSIGNED_JS } from "../src/viewer-unassigned.js";
import { FILTERS_JS } from "../src/viewer-filters.js";
import { REQUEST_JS } from "../src/viewer-request.js";

const OF_REQUEST = new Set(["panel", "stage", "close-panel", "remove", "empty", "request-all", "download-list", "cancel-run", "close-run"]);

/** The Unassigned screen, run with a minimal DOM: what it groups, what it recommends, what it says when there is nothing and what it sends on assigning. */
type Listener = (ev: { target: Record<string, unknown> }) => void;
function mount(data: Record<string, unknown>, options: { editing?: unknown; lang?: "es"; confirm?: (content: string) => boolean; reload?: () => void; local?: Map<string, string>; fetch?: (url: string, init: { method: string; body: string; headers: Record<string, string> }) => Promise<unknown> } = {}) {
  const saved = new Map<string, string>();
  const sessionStorage = { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v) };
  const local = options.local ?? new Map<string, string>();
  const localStorage = { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v) };
  const elements = new Map<string, { innerHTML: string; value?: string; listeners: Record<string, Listener>; addEventListener(t: string, f: Listener): void }>();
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
  const window = { viewerBrain: { D: data, byId: byId, esc }, brainUnassigned: null as null | { show(id?: string): void }, FLOWBRAIN_EDITING: options.editing, ...(options.confirm ? { confirm: options.confirm } : {}), ...(options.reload ? { location: { reload: options.reload } } : {}), ...(options.lang ? { brainI18n: { lang: options.lang } } : {}) };
  new Function("window", "document", "sessionStorage", FILTERS_JS)(window, { getElementById: el }, sessionStorage);
  // "Download .md": the document keeps what is downloaded.
  const downloaded: Array<{ name: string; text: () => Promise<string> }> = [];
  const doc = { getElementById: el, body: { appendChild() {}, removeChild() {} }, createElement: () => ({ href: "", download: "", click() { const h = this.href; downloaded.push({ name: this.download, text: () => resolveObjectURL(h)!.text() }); } }) };
  // The agent request: the viewer's single component, with its panel (#request-panel) and its tray (#request-tray).
  new Function("window", "document", "localStorage", "fetch", REQUEST_JS)(window, doc, localStorage, options.fetch);
  new Function("window", "document", "sessionStorage", "localStorage", "fetch", UNASSIGNED_JS)(window, doc, sessionStorage, localStorage, options.fetch);
  const root = el("unassigned");
  let html = "";
  Object.defineProperty(root, "innerHTML", {
    get: () => html,
    set: (v: string) => {
      html = v;
      const i = v.indexOf('<div id="un-list">');
      el("un-list").innerHTML = i < 0 ? "" : v.slice(i);
    },
  });
  window.brainUnassigned!.show();
  const button = (attrs: Record<string, string>) => ({ closest: () => ({ getAttribute: (k: string) => attrs[k] ?? null, hasAttribute: (k: string) => k in attrs }) });
  return {
    page: () => root.innerHTML,
    list: () => el("un-list").innerHTML,
    panel: () => el("request-panel").innerHTML,
    openPanel: () => (el("request-panel") as unknown as { className: string }).className,
    tray: () => el("request-tray").innerHTML,
    folders: () => [...el("un-list").innerHTML.matchAll(/<h3><code>([^<]+)<\/code>/g)].map((m) => m[1]),
    files: () => [...el("un-list").innerHTML.matchAll(/<li class="un-row"><div class="un-what"><code title="[^"]*">([^<]+)<\/code>/g)].map((m) => m[1]),
    change: (id: string, value: string) => (id.startsWith("request-") ? el("request-panel") : root).listeners["change"]!({ target: { id, value } }),
    write: (value: string) => root.listeners["input"]!({ target: { id: "un-q", value } }),
    // The request's buttons (panel and tray) belong to the component; the others, to the screen.
    touch: (attrs: Record<string, string>) => (OF_REQUEST.has(attrs["data-action"] ?? "") ? el(attrs["data-action"] === "panel" ? "request-tray" : "request-panel") : root).listeners["click"]!({ target: button(attrs) }),
    put: (id: string, value: string) => void (el(id).value = value),
    downloaded: downloaded,
    show: (id: string) => window.brainUnassigned!.show(id),
  };
}

const W = "front/repo-web:";
const data = () => ({
  brains: [{ name: "front" }, { name: "back" }],
  nodes: [
    { id: "front/feat-pagos", n: "Pagos", t: "feat", p: "product/feat-pagos.md", c: 0 },
    { id: "front/feat-envios", n: "Envíos", t: "feat", p: "product/feat-envios.md", c: 0 },
    { id: "back/feat-stock", n: "Stock", t: "feat", p: "product/feat-stock.md", c: 1 },
  ],
  features: [{ id: "front/feat-pagos" }, { id: "front/feat-envios" }, { id: "back/feat-stock" }],
  unassigned: [
    // g: [id, reason in English, confidence, signals]; o: [id, reason, signals]. moneda.ts comes without signals or confidence (older data).
    { to: `${W}src/shared/dinero.ts`, l: "ts", k: "otros", g: ["front/feat-pagos", "imported by 2 files of Pagos", "high", [["used_by", 2]]], o: [["front/feat-envios", "imports 1 file of Envíos", [["uses", 1]]]], cl: 1, c: 0 },
    { to: `${W}src/shared/moneda.ts`, l: "ts", k: "otros", g: ["front/feat-pagos", "lo importa 1 archivo de Pagos"], cl: 1, c: 0 },
    { to: `${W}src/shared/fecha.ts`, l: "ts", k: "otros", m: 3, cl: 1, c: 0 },
    { to: `${W}src/pagos/nota.ts`, l: "ts", k: "logic", g: ["front/feat-pagos", "4 folder neighbors belong to Pagos", "low", [["neighbors", 4]]], c: 0 },
    { to: "back/repo-api:src/Util/Texto.php", l: "php", k: "otros", cl: 1, c: 1 },
  ],
});

describe("Unassigned screen", () => {
  it("it isolates the files by folder, each with its recommendation and the reason", () => {
    const v = mount(data());
    // From the folder with the most files to the one with the fewest.
    expect(v.folders()).toEqual(["src/shared/", "src/Util/", "src/pagos/"]);
    expect(v.files()).toEqual(["dinero.ts", "moneda.ts", "fecha.ts", "Texto.php", "nota.ts"]);
    const p = v.page();
    // Figures: 5 unassigned, 3 with a recommendation, 1 shared, 1 with no hint, 3 folders.
    expect([...p.matchAll(/<div class="fd-figure[^"]*"[^>]*><b[^>]*>(\d+)<\/b>/g)].map((m) => m[1])).toEqual(["5", "3", "1", "1", "3"]);
    expect(p).toMatch(/→ <a href="#\/f\/front%2Ffeat-pagos">Pagos<\/a><\/span> <span class="fd-state ok un-conf" title="[^"]+">High confidence<\/span> <small>used by 2 files of Pagos<\/small>/);
    // Without signals, the engine's text and no confidence label.
    expect(p).toContain('Pagos</a></span> <small>lo importa 1 archivo de Pagos</small>');
    // The folder has a recommendation because more than half of its files vote for it.
    expect(p).toContain("Recommended: Pagos (2 of 3)");
    expect(p).toContain("Shared code</span> <small>Used by 3 features");
    expect(p).toContain("No hint</span> <small>Nothing links it to a feature");
    // Without a server it is read-only: it says so and does not offer to assign.
    expect(p).toContain("flowbrain viewer --serve");
    expect(p).not.toContain('data-action="asociar');
    // In Spanish, the same screen with its usual texts.
    const es = mount(data(), { lang: "es" }).page();
    expect(es).toContain("<h1>Sin asociar</h1>");
    expect(es).toContain("Recomendada: Pagos (2 de 3)");
    expect(es).toContain("Código compartido</span> <small>Lo usan 3 funcionalidades");
    expect(es).toContain("Sin pista</span> <small>Nada lo une a una funcionalidad");
    // The reason and the confidence, in Spanish: the viewer builds them from the signals, not from the engine's English text.
    expect(es).toContain(">Confianza alta</span> <small>lo usan 2 archivos de Pagos</small>");
    expect(es).toContain(">Confianza baja</span> <small>4 vecinos de carpeta son de Pagos</small>");
    expect(es).not.toContain("imported by 2 files");
  });

  it("opens on the file another screen sends to, marked, whatever was filtered (dec. 409)", () => {
    const hit = (p: string) => [...p.matchAll(/<li class="un-[\w-]+ un-hit">(?:<div class="un-what">)?<code[^>]*>([^<]+)<\/code>/g)].map((m) => m[1]);
    const v = mount({ ...data(), architecture: [{ to: "back/repo-api:src/index.ts", r: "start", b: "App", c: 1 }], notProduct: [{ e: "back/repo-api:scripts", m: "script", n: 2, c: 1 }] });
    v.change("un-confidence", "high");
    v.show(`${W}src/shared/fecha.ts`);
    expect(hit(v.page())).toEqual(["fecha.ts"]);
    v.show("back/repo-api:src/index.ts");
    expect(hit(v.page())).toEqual(["repo-api:src/index.ts"]);
    expect(v.page()).toContain('<details class="tf un-arch" open>');
    v.show("back/repo-api:scripts/seed.ts");
    expect(hit(v.page())).toEqual(["repo-api:scripts"]);
    v.show(`${W}src/gone.ts`);
    expect(hit(v.page())).toEqual([]);
    expect(v.page()).toContain("That file is no longer unassigned");
  });

  it("it filters by confidence, with its panel; what has no recommendation is counted apart", () => {
    const v = mount(data());
    expect(v.page()).toContain("Confidence of the recommendation");
    expect(v.page()).toContain("no recommendation, so no confidence");
    v.change("un-confidence", "high");
    expect(v.files()).toEqual(["dinero.ts"]);
    v.change("un-confidence", "low");
    expect(v.files()).toEqual(["nota.ts"]);
    v.change("un-confidence", "medium");
    expect(v.list()).toContain("No file matches confidence medium. 5 unassigned files in total.");
  });

  it("it filters by hint type, recommended, brain and text; an empty state says why", () => {
    const v = mount(data());
    v.touch({ "data-fl": "un", "data-group": "shared" });
    expect(v.files()).toEqual(["fecha.ts"]);
    v.touch({ "data-fl": "un", "data-group": "nohint" });
    expect(v.files()).toEqual(["Texto.php"]);
    v.change("un-brain", "0");
    expect(v.list()).toContain("No file matches no hint, brain front. 5 unassigned files in total.");
    v.touch({ "data-fl": "un", "data-fl-clean": "1" });
    v.change("un-recommended", "front/feat-pagos");
    expect(v.files()).toEqual(["dinero.ts", "moneda.ts", "nota.ts"]);
    v.change("un-recommended", "");
    v.write("util");
    expect(v.files()).toEqual(["Texto.php"]);
  });

  it("it adds to the request one file at a time, by folder or the filtered list; the side panel opens, removes, empties and is remembered", async () => {
    const local = new Map<string, string>();
    const v = mount(data(), { local });
    // With nothing added, the "Agent" button carries no number, and each row, folder and the list have their light-blue "Add".
    expect(agentCount(v.tray())).toBe("");
    expect(v.list()).toContain(`data-action="request" data-type="assign" data-k="a|${W}src/shared/dinero.ts" data-et="Request" aria-pressed="false"`);
    expect(v.list()).toMatch(/class="button sp-request" data-action="request" data-type="assign" data-k="c\|0\|front\/repo-web:src\/shared"[^>]*>Request the 3<\/button>/);
    expect(v.list()).toContain(">Request the 5 in the list</button>");
    // One file: the button changes to "In the request" and the panel opens with it.
    v.touch({ "data-action": "request", "data-k": `a|${W}src/shared/dinero.ts` });
    expect(v.list()).toMatch(/class="button sp-request in-list" data-action="request" data-type="assign" data-k="a\|front\/repo-web:src\/shared\/dinero.ts"[^>]*>✔ In the request<\/button>/);
    // The panel is the agent request's, single for the whole viewer.
    expect(v.panel()).toContain("<h2>Agent</h2>");
    expect(v.panel()).toContain("<b>1 file</b>");
    expect(v.panel()).toContain("→ Pagos</span>");
    expect(v.panel()).toContain(">High confidence</span>");
    // The card carries the reason, like the rule in "Requested tests".
    expect(v.panel()).toContain("<code>dinero.ts</code> <small>used by 2 files of Pagos</small>");
    expect(v.panel()).toContain('<small class="sp-file">File: <code>repo-web:src/shared/dinero.ts</code></small>');
    expect(v.tray()).toContain('data-action="panel" aria-expanded="true" aria-controls="request-panel"');
    expect(agentCount(v.tray())).toBe("1");
    // The folder adds the missing ones; touching it again removes them.
    v.touch({ "data-action": "request", "data-k": "c|0|front/repo-web:src/shared" });
    expect(v.panel()).toContain("<b>3 files</b>");
    expect(v.panel()).toContain("2 with a recommendation · 1 shared · 0 with no hint");
    v.touch({ "data-action": "request", "data-k": "c|0|front/repo-web:src/shared" });
    // With a filter, the folder adds only what is seen (what the button says): fecha.ts, the only shared one.
    v.touch({ "data-fl": "un", "data-group": "shared" });
    v.touch({ "data-action": "request", "data-k": "c|0|front/repo-web:src/shared" });
    expect(v.panel()).toContain("<b>1 file</b>");
    expect(v.panel()).toContain("<code>fecha.ts</code>");
    v.touch({ "data-fl": "un", "data-group": "" });
    v.touch({ "data-action": "request", "data-k": "c|0|front/repo-web:src/shared" });
    expect(v.panel()).toContain("<b>3 files</b>");
    v.touch({ "data-action": "request", "data-k": "c|0|front/repo-web:src/shared" });
    expect(v.panel()).toContain("Nothing to request. Click «Request» on a rule, a file or a folder, on any screen");
    // The whole filtered list.
    v.touch({ "data-action": "request", "data-k": "l|" });
    expect(v.panel()).toContain("<b>5 files</b>");
    // Static: "Request all" is not possible; "Download .md" downloads the list (in English: it is for the model) and says so.
    const p = v.panel();
    expect(p).toContain("This page is read-only: it can't send the requests. Download the .md and give it to your agent");
    expect(p).toMatch(/data-action="request-all" disabled>Request all \(5\)<\/button><button type="button" class="button" data-action="download-list">Download \.md<\/button><button type="button" class="button" data-action="empty">Empty the list<\/button>/);
    v.touch({ "data-action": "download-list" });
    expect(v.downloaded[0]!.name).toBe("requested-files.md");
    const md = await v.downloaded[0]!.text();
    expect(md).toContain("# Files to assign in FlowBrain");
    expect(md).toContain("5 files (3 with a recommendation, 1 shared, 1 with no hint) in 2 repos.");
    expect(md).toContain("### brain front, repo-web (4)");
    expect(md).toContain("- repo-web:src/shared/dinero.ts (brain front): recommended feat-pagos (imported by 2 files of Pagos); others: feat-envios");
    expect(md).toContain("- repo-web:src/shared/fecha.ts (brain front): shared code, used by 3 features");
    expect(md).toContain("- repo-api:src/Util/Texto.php (brain back): no hint");
    expect(md).toContain("`flowbrain compile --brain <brain>` (`front`, `back`)");
    // Remove one by one.
    v.touch({ "data-action": "remove", "data-type": "assign", "data-k": "back|repo-api:src/Util/Texto.php" });
    expect(v.panel()).toContain("<b>4 files</b>");
    expect(v.panel()).not.toContain("Texto.php");
    // The list and the open panel are remembered, under a single key: another page, the same browser.
    const saved = () => JSON.parse(local.get("flowbrain.request")!) as { items: Array<{ type: string; k: string; repo: string }>; panel: boolean };
    expect(saved().items).toHaveLength(4);
    expect(saved().items[0]).toMatchObject({ type: "assign", k: "front|repo-web:src/shared/dinero.ts", repo: "repo-web" });
    expect(saved().panel).toBe(true);
    const other = mount(data(), { local });
    expect(other.openPanel()).toBe("sp-panel open");
    expect(other.panel()).toContain("<b>4 files</b>");
    // What is no longer unassigned leaves the request on opening.
    const d = data();
    d.unassigned = d.unassigned.filter((x) => !x.to.endsWith("dinero.ts"));
    expect(mount(d, { local }).panel()).toContain("<b>3 files</b>");
    // Closing the panel remembers it closed; the button next to the title opens it again.
    other.touch({ "data-action": "close-panel" });
    expect(saved().panel).toBe(false);
    expect(other.openPanel()).toBe("sp-panel");
    expect(other.tray()).toContain('aria-expanded="false" aria-controls="request-panel"');
    expect(agentCount(other.tray())).toBe("4");
    other.touch({ "data-action": "panel" });
    expect(saved().panel).toBe(true);
    other.touch({ "data-action": "empty" });
    expect(other.panel()).toContain("Nothing to request.");
    expect(saved().items).toEqual([]);
    // In Spanish, the same texts as "Requested tests"; the text for the agent, in English.
    const es = mount(data(), { lang: "es" });
    expect(es.list()).toContain(">Pedir</button>");
    expect(es.list()).toContain(">Pedir los 3</button>");
    expect(es.list()).toContain(">Pedir los 5 de la lista</button>");
    es.touch({ "data-action": "request", "data-k": "l|" });
    expect(es.list()).toContain(">✔ En el pedido</button>");
    expect(es.panel()).toContain("<h2>Agente</h2>");
    expect(es.panel()).toContain("3 con recomendación · 1 compartido · 1 sin pista");
    expect(es.panel()).toContain(">Descargar .md</button>");
    expect(es.panel()).toContain(">Vaciar la lista</button>");
    expect(es.panel()).toContain("<code>dinero.ts</code> <small>lo usan 2 archivos de Pagos</small>");
  });

  it("without an index, without features or with nothing to assign it explains what is happening", () => {
    const d = data();
    expect(mount({ ...d, unassigned: null }).page()).toContain("There is no code index");
    expect(mount({ ...d, features: [] }).page()).toContain("There are no features yet");
    expect(mount({ ...d, unassigned: [] }).page()).toContain("Every file in the index belongs to a feature or library");
  });

  it("with the server: it assigns a file, or the whole folder if nothing in it has an owner, and what was assigned leaves the list", async () => {
    const requests: Array<Record<string, unknown>> = [];
    const fetch = (url: string, init: { method: string; body: string; headers: Record<string, string> }) => {
      requests.push({ url, token: init.headers["x-flowbrain-token"], ...(JSON.parse(init.body) as Record<string, unknown>) });
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ message: "Ahora es parte de Pagos.", written: "front/product/feat-pagos.md", change: true }) });
    };
    const v = mount(data(), { editing: { token: "secreto", unapplied: [] }, fetch });
    const wait = () => new Promise((ok) => setTimeout(ok, 0));
    const l = v.list();
    expect(l).toContain(`data-action="assign" data-f="front/feat-pagos" data-a="${W}src/shared/dinero.ts">Assign to Pagos</button>`);
    // The other candidate, as a secondary button; and the free folder can be assigned whole.
    expect(l).toContain(`data-action="assign" data-f="front/feat-envios" title="imports 1 file of Envíos" data-a="${W}src/shared/dinero.ts">Envíos</button>`);
    expect(l).toContain(`data-action="assign-folder" data-k="0|${W}src/shared" data-f="front/feat-pagos">Assign the folder to Pagos</button>`);
    // In src/pagos there are already files with an owner: it is assigned one by one, and it says so.
    expect(l).not.toContain(`data-k="0|${W}src/pagos"`);
    expect(l).toContain("here you assign them one by one");

    v.touch({ "data-action": "assign", "data-a": `${W}src/pagos/nota.ts`, "data-f": "front/feat-pagos" });
    await wait();
    // The brain's ids travel, without the viewer's prefix.
    expect(requests[0]).toEqual({ url: "/api/edit", token: "secreto", type: "feature", brain: "front", file: "repo-web:src/pagos/nota.ts", feature: "feat-pagos" });
    expect(v.files()).toEqual(["dinero.ts", "moneda.ts", "fecha.ts", "Texto.php"]);
    expect(v.list()).toContain("Ahora es parte de Pagos. (front/product/feat-pagos.md)");

    // Assigning a loose file of a free folder takes away the folder's option to be assigned whole.
    const otherLocal = mount(data(), { editing: { token: "secreto", unapplied: [] }, fetch });
    otherLocal.touch({ "data-action": "assign", "data-a": `${W}src/shared/moneda.ts`, "data-f": "front/feat-pagos" });
    await wait();
    expect(otherLocal.list()).not.toContain(`data-k="0|${W}src/shared"`);
    requests.pop();

    v.touch({ "data-action": "assign-folder", "data-k": `0|${W}src/shared`, "data-f": "front/feat-pagos" });
    await wait();
    expect(requests[1]).toMatchObject({ file: "repo-web:src/shared/dinero.ts", feature: "feat-pagos", entry: "repo-web:src/shared" });
    expect(v.files()).toEqual(["Texto.php"]);
    expect(v.list()).toContain("3 files left the list.");

    // No hint: it is chosen by hand, among the features of its same brain.
    v.touch({ "data-action": "other", "data-k": "back/repo-api:src/Util/Texto.php" });
    expect(v.list()).toContain('<option value="back/feat-stock">Stock</option>');
    expect(v.list()).not.toContain("front/feat-envios");
    v.put("un-feat", "back/feat-stock");
    v.touch({ "data-action": "assign-chosen", "data-k": "back/repo-api:src/Util/Texto.php" });
    await wait();
    expect(requests[2]).toMatchObject({ brain: "back", file: "repo-api:src/Util/Texto.php", feature: "feat-stock" });
    expect(v.page()).toContain("Done: no unassigned files left.");
  });

  it("with the server: it accepts the high-confidence ones in a batch, after confirming how many", async () => {
    const requests: Array<Record<string, unknown>> = [];
    const questions: string[] = [];
    let responder = false;
    const fetch = (url: string, init: { method: string; body: string; headers: Record<string, string> }) => {
      requests.push({ url, ...(JSON.parse(init.body) as Record<string, unknown>) });
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ message: "ok", written: "front/product/feat-pagos.md", change: true }) });
    };
    const d = data();
    // Two of high confidence: one more in another folder.
    (d.unassigned as Array<Record<string, unknown>>).push({ to: `${W}src/cobros/tarjeta.ts`, l: "ts", k: "logic", g: ["front/feat-pagos", "imports 3 files of Pagos", "high", [["uses", 3]]], c: 0 });
    const v = mount(d, { editing: { token: "secreto", unapplied: [] }, fetch, confirm: (t) => (questions.push(t), responder) });
    const wait = () => new Promise((ok) => setTimeout(ok, 0));
    expect(v.list()).toContain('data-action="accept-high">Accept the high-confidence ones (2)</button>');
    // Without confirming it sends nothing; the question says how many.
    v.touch({ "data-action": "accept-high" });
    expect(questions[0]).toContain("Assign 2 files to their high-confidence recommended feature?");
    expect(requests).toEqual([]);
    responder = true;
    v.touch({ "data-action": "accept-high" });
    for (let i = 0; i < 6; i++) await wait();
    // With the same endpoint as the Assign button, one by one.
    expect(requests.map((p) => [p["url"], p["file"], p["feature"]])).toEqual([
      ["/api/edit", "repo-web:src/shared/dinero.ts", "feat-pagos"],
      ["/api/edit", "repo-web:src/cobros/tarjeta.ts", "feat-pagos"],
    ]);
    expect(v.files()).toEqual(["moneda.ts", "fecha.ts", "Texto.php", "nota.ts"]);
    expect(v.list()).toContain("2 files were assigned to their recommended feature.");
    // There is no high one left: it says so instead of offering an empty button.
    expect(v.list()).toContain("No file in this list has a high-confidence recommendation to accept in bulk");
    // It respects the filters: with another brain chosen there are no high ones.
    const otherLocal = mount(data(), { editing: { token: "secreto", unapplied: [] }, fetch, lang: "es" });
    expect(otherLocal.list()).toContain("Aceptar las de confianza alta (1)");
    otherLocal.change("un-brain", "1");
    expect(otherLocal.list()).toContain("Ningún archivo de esta lista tiene una recomendación de confianza alta");
  });

  it("See code: with the server it reads the file through /api/file; without a server it does not appear and the notice says why", async () => {
    expect(mount(data()).list()).not.toContain('data-action="code"');
    expect(mount(data()).page()).toContain("view each file's code or send the requests to the agent, open it with <code>flowbrain viewer --serve</code>: a static page cannot read the repos");
    const urls: string[] = [];
    let response: Record<string, unknown> = { lines: ["export const x = 1;", "if (a < b) {}"], trimmed: { shown: 2, total: 2500, bytes: 90000 } };
    const fetch = (url: string, init: { method: string; headers: Record<string, string> }) => {
      urls.push(url + " " + init.method + " " + init.headers["x-flowbrain-token"]);
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(response) });
    };
    const v = mount(data(), { editing: { token: "secreto", unapplied: [] }, fetch: fetch as never });
    const wait = () => new Promise((ok) => setTimeout(ok, 0));
    expect(v.list()).toContain(`data-action="code" data-a="${W}src/shared/dinero.ts">View code</button>`);
    v.touch({ "data-action": "code", "data-a": `${W}src/shared/dinero.ts` });
    expect(v.list()).toContain("Reading the file…");
    await wait(); await wait();
    expect(urls).toEqual(["/api/file?brain=front&file=repo-web%3Asrc%2Fshared%2Fdinero.ts&content=1 GET secreto"]);
    const l = v.list();
    expect(l).toContain('<span class="un-ln">2</span>if (a &#60; b) {}');
    expect(l).toContain("Showing 2 of 2,500 lines.");
    expect(l).toContain(">Hide code</button>");
    // Touching it again closes it; a file that is no longer there explains it.
    v.touch({ "data-action": "code", "data-a": `${W}src/shared/dinero.ts` });
    expect(v.list()).not.toContain("un-pre");
    response = { error: "the file is not in the clone" };
    v.touch({ "data-action": "code", "data-a": `${W}src/pagos/nota.ts` });
    await wait(); await wait();
    expect(v.list()).toContain("There is no code to show for <code>repo-web:src/pagos/nota.ts</code>: the file is not in the clone");
  });

  it("it sends the panel's list as Request all: provider and model, runs, progress, Cancel all and the summary; without an agent, the .md", async () => {
    const requests: Array<Record<string, any>> = [];
    let reloads = 0;
    const status: { jobs: Array<Record<string, unknown>>; runs: Array<Record<string, unknown>> } = { jobs: [{ id: "other", type: "test", run: "LT", status: "running", label: "De otra pantalla", steps: [] }], runs: [{ id: "LT", type: "test", status: "running" }] };
    const fetch = (url: string, init: { method: string; body?: string; headers: Record<string, string> }) => {
      requests.push({ url, method: init.method, ...(init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {}) });
      const j = url === "/api/agent" && init.method === "GET" ? status
        : url === "/api/agent/run" ? { run: { id: "L1", type: "assign", status: "running", brains: ["front", "back"] }, jobs: [] }
        : url === "/api/agent" ? { id: "s1", type: "assign", status: "queued", label: "Propose a feature for 1 file", steps: [], changes: [] }
        : { jobs: [] };
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(j) });
    };
    const agent = { unavailable: null, providers: [{ id: "claude-code", name: "Claude Code", version: "1", models: [{ id: "claude-sonnet-5-5", name: "Sonnet 5.5", costByFileUsd: 0.03 }, { id: "claude-opus-5-5", name: "Opus 5.5", default: true, costByFileUsd: 0.08 }] }] };
    const local = new Map<string, string>();
    const v = mount(data(), { editing: { token: "secreto", unapplied: [], agent: agent }, fetch: fetch as never, reload: () => void reloads++, local });
    const wait = async () => { for (let i = 0; i < 4; i++) await new Promise((ok) => setTimeout(ok, 0)); };
    await wait();
    // On opening, the component checks how the agent is doing; the standalone requests from another screen are not shown on this one.
    expect(requests[0]).toMatchObject({ url: "/api/agent", method: "GET" });
    expect(v.page()).not.toContain("De otra pantalla");
    // A test run in progress (from Specifications) does not stop the files one: each type sends its own.
    // There is no longer a request box in the middle of the page: it is added and sent from the panel.
    expect(v.page()).not.toContain('data-action="request-box"');
    // 4 of the 5 are added: without dinero.ts.
    v.touch({ "data-action": "request", "data-k": "l|" });
    v.touch({ "data-action": "remove", "data-type": "assign", "data-k": "front|repo-web:src/shared/dinero.ts" });
    let p = v.panel();
    expect(p).toContain('<option value="claude-code" selected>Claude Code</option>');
    expect(p).toContain('<option value="claude-opus-5-5" selected>Opus 5.5 (default)</option>');
    expect(p).toContain("<b>4 files</b>");
    expect(p).toContain("2 with a recommendation · 1 shared · 1 with no hint");
    // front/repo-web and back/repo-api: two runs.
    expect(p).toContain("In 2 batches of up to 30 files of the same repo");
    expect(p).toContain('data-action="request-all">Request all (4)</button>');
    expect(p).toContain('data-action="download-list">Download .md</button>');
    // The estimated cost, per file and with the chosen model (as in "Requested tests").
    expect(p).toContain("Estimated cost: ≈ US$ 0.32 <small>(approx., with Opus 5.5)</small>");
    // The chosen model is remembered in this browser, under the request's key.
    v.change("request-model", "claude-sonnet-5-5");
    expect(JSON.parse(local.get("flowbrain.request")!).chosen).toEqual({ provider: "claude-code", model: "claude-sonnet-5-5" });
    expect(v.panel()).toContain("Estimated cost: ≈ US$ 0.12 <small>(approx., with Sonnet 5.5)</small>");

    v.touch({ "data-action": "request-all" });
    status.runs = [{ id: "L1", type: "assign", status: "running", brains: ["front", "back"] }, ...status.runs];
    status.jobs = [
      { id: "t1", type: "assign", run: "L1", repo: "repo-web", batch: { n: 1, of: 1 }, status: "running", steps: ["Lee src/shared/fecha.ts"], files: ["moneda", "fecha"].map((n) => ({ brain: "front", file: `repo-web:src/shared/${n}.ts` })).concat([{ brain: "front", file: "repo-web:src/pagos/nota.ts" }]) },
      { id: "t2", type: "assign", run: "L1", repo: "repo-api", batch: { n: 1, of: 1 }, status: "queued", steps: [], files: [{ brain: "back", file: "repo-api:src/Util/Texto.php" }] },
      ...status.jobs,
    ];
    await wait();
    // It sends what is in the list, not everything filtered.
    const post = requests.find((x) => x.url === "/api/agent/run")!;
    expect(post).toMatchObject({ type: "assign", provider: "claude-code", model: "claude-sonnet-5-5" });
    expect(post["files"]).toHaveLength(4);
    expect(post["files"].map((a: { file: string }) => a.file)).not.toContain("repo-web:src/shared/dinero.ts");
    expect(post["files"][0]).toEqual({ brain: "front", file: "repo-web:src/shared/moneda.ts", line: "- repo-web:src/shared/moneda.ts (brain front): recommended feat-pagos (lo importa 1 archivo de Pagos)" });
    p = v.panel();
    expect(p).toContain("Assigning 4 files in 2 repos");
    expect(p).toContain("0 of 2 batches");
    expect(p).toContain("Lee src/shared/fecha.ts");
    expect(p).toContain("Waits for the previous batch to finish.");
    expect(p).toContain('data-action="cancel-run" data-k="L1">Cancel all</button>');
    // On sending, the panel moves to "Working": what is in a run cannot be removed, and nothing is left to request.
    expect(p).toContain('<div class="rq-stage" data-stage="working">');
    expect(p).toContain('<p class="rq-status na">The agent is working on it…</p>');
    expect(p).not.toMatch(/data-action="remove" data-type="assign" data-k="back\|repo-api:src\/Util\/Texto.php"/);
    v.touch({ "data-action": "stage", "data-k": "request" });
    expect(v.panel()).toContain("Nothing to request");
    v.touch({ "data-action": "stage", "data-k": "working" });
    v.touch({ "data-action": "cancel-run", "data-k": "L1" });
    await wait();
    expect(requests.find((x) => x.url === "/api/agent/run/cancel")).toMatchObject({ id: "L1" });

    // It is followed even if reloaded: another page, the same browser, sees it on opening. What was assigned leaves the list.
    status.runs[0]!["status"] = "finished";
    status.jobs[0] = { ...status.jobs[0], status: "finished", costUsd: 0.3, result: "Asocié 2; dejé nota.ts: no sé de quién es.", finished: Date.now() + 60_000, assigned: ["moneda", "fecha"].map((n) => ({ brain: "front", file: `repo-web:src/shared/${n}.ts` })), follow: [{ brain: "front", file: "repo-web:src/pagos/nota.ts" }],
      outcomes: [
        ...["moneda", "fecha"].map((n) => ({ item: { brain: "front", file: `repo-web:src/shared/${n}.ts` }, resolved: true, change: { assigned: true } })),
        { item: { brain: "front", file: "repo-web:src/pagos/nota.ts" }, resolved: false, reason: { code: "follows", agent: "No feature covers notes" } },
      ] };
    status.jobs[1] = { ...status.jobs[1], status: "cancelled" };
    const other = mount(data(), { editing: { token: "secreto", unapplied: [], agent: agent }, fetch: fetch as never, reload: () => void reloads++, local });
    await wait();
    p = other.panel();
    expect(p).toContain("Finished");
    expect(p).toContain("2 of 2 batches");
    expect(p).toContain("Actual cost: US$ 0.30");
    expect(p).toContain("2 resolved · 1 could not be resolved · 1 batch canceled.");
    expect(p).toContain("Asocié 2; dejé nota.ts: no sé de quién es.");
    expect(p).not.toContain("Reload to see the changes");
    expect(p).toContain("It could not resolve it: after the batch it is still pending. The agent says: «No feature covers notes»");
    expect(p).toContain('data-action="other-time" data-type="assign" data-k="front|repo-web:src/pagos/nota.ts" title="Request again" aria-label="Request again"><svg');
    // What is in a run cancelled before starting stays in the list ("To request"); the rest left with its outcome.
    expect(p).toContain('data-k="request">To request <span class="rq-num">1</span>');
    expect(JSON.parse(local.get("flowbrain.request")!).items.map((e: { k: string }) => e.k)).toEqual(["back|repo-api:src/Util/Texto.php"]);
    // The row of the file that remained carries the mark, and its button says "Request again".
    expect(other.list()).toContain('>Request again</button><span class="rq-mark no"');
    // The run changed something after the page loaded: the new data is fetched by itself (without a manual "Reload").
    expect(reloads).toBeGreaterThanOrEqual(1);
    other.touch({ "data-action": "close-run", "data-k": "L1" });
    expect(other.panel()).not.toContain('<section class="sp-run" data-type="assign"');
    expect(JSON.parse(local.get("flowbrain.request")!).hidden).toEqual(["L1"]);

    // "Propose a new feature" remains a standalone request, next to its row, with the chosen model.
    other.touch({ "data-action": "new-feat", "data-a": "back/repo-api:src/Util/Texto.php" });
    expect(other.list()).toMatch(/Texto\.php[\s\S]*<h2>Propose a new feature<\/h2>/);
    expect(other.list()).toContain('<select id="un-req-model">');
    other.touch({ "data-action": "send" });
    await wait();
    expect(requests.filter((x) => x.url === "/api/agent" && x.method === "POST").pop()).toMatchObject({ type: "assign", brains: ["back"], model: "claude-sonnet-5-5" });

    // In Spanish, the same panel.
    const es = mount(data(), { lang: "es", editing: { token: "secreto", unapplied: [], agent: agent }, fetch: fetch as never, local: new Map() });
    await wait();
    es.touch({ "data-action": "request", "data-k": "l|" });
    expect(es.panel()).toContain("Pedir todos (5)");
    expect(es.panel()).toContain("En 2 tandas de hasta 30 archivos de un mismo repo");
    es.touch({ "data-action": "stage", "data-k": "working" });
    expect(es.panel()).toContain("Trabajando <span");
    expect(es.panel()).toContain("Costo real: US$ 0.30");
    expect(es.panel()).toContain("2 resueltos · 1 sin resolver");
    expect(es.panel()).not.toContain("Recargar para ver los cambios");

    // With the server but no agent: it says so and offers the .md.
    const sin = mount(data(), { editing: { token: "secreto", unapplied: [], agent: { unavailable: "Claude Code (claude) was not found on this machine", providers: [] } }, fetch: fetch as never });
    sin.touch({ "data-action": "request", "data-k": "l|" });
    expect(sin.panel()).toContain("There's no agent installed on this machine: Claude Code (claude) was not found on this machine. Download the .md and give it to your agent");
    expect(sin.panel()).toMatch(/data-action="request-all" disabled/);
    expect(sin.panel()).toContain('data-action="download-list">Download .md</button>');
  });

  it("the run and the .md carry the whole list, without the cap of 80; a model with no cost per file says so", async () => {
    const d = data();
    (d as Record<string, unknown>).unassigned = Array.from({ length: 85 }, (_, i) => ({ to: `${W}src/x/a${i}.ts`, l: "ts", k: "otros", c: 0 }));
    const v = mount(d, { editing: { token: "t", unapplied: [], agent: { unavailable: null, providers: [{ id: "claude-code", name: "Claude Code", models: [{ id: "m", name: "Otro" }] }] } } });
    v.touch({ "data-action": "request", "data-k": "l|" });
    const p = v.panel();
    expect(p).toContain("Request all (85)");
    expect(p).toContain("In 3 batches");
    expect(p).toContain("Estimated cost: no estimate for this model: the actual cost shows while it runs");
    v.touch({ "data-action": "download-list" });
    const md = await v.downloaded[0]!.text();
    expect(md.match(/^- repo-web:src\/x\/a\d+\.ts/gm)).toHaveLength(85);
  });

  it("shared code: it is assigned to a library of the same brain, or a request is made to create one", async () => {
    const requests: Array<Record<string, unknown>> = [];
    const fetch = (url: string, init: { method: string; body: string; headers: Record<string, string> }) => {
      requests.push({ url, ...(JSON.parse(init.body) as Record<string, unknown>) });
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ message: "Ahora es parte de Común.", written: "front/technology/lib-comun.md", change: true }) });
    };
    // With no libraries in the brain, it says so and does not offer to assign to one.
    const noLib = mount(data(), { editing: { token: "t", unapplied: [] }, fetch });
    expect(noLib.list()).toContain("This brain has no library yet: «Create library» asks the agent for one.");
    expect(noLib.list()).not.toContain('data-action="lib"');
    const d = data();
    (d.nodes as Array<Record<string, unknown>>).push({ id: "front/lib-comun", n: "Común", t: "lib", p: "technology/lib-comun.md", c: 0 }, { id: "back/lib-util", n: "Util", t: "lib", p: "technology/lib-util.md", c: 1 });
    const v = mount(d, { editing: { token: "t", unapplied: [] }, fetch });
    const wait = () => new Promise((ok) => setTimeout(ok, 0));
    expect(v.list()).toContain(`data-action="lib" data-a="${W}src/shared/fecha.ts">Assign to a library…</button>`);
    v.touch({ "data-action": "lib", "data-a": `${W}src/shared/fecha.ts` });
    // Only the libraries of its brain.
    expect(v.list()).toContain('<option value="front/lib-comun">Común</option>');
    expect(v.list()).not.toContain("back/lib-util");
    v.put("un-lib", "front/lib-comun");
    v.touch({ "data-action": "assign-lib", "data-k": `${W}src/shared/fecha.ts` });
    await wait();
    expect(requests[0]).toEqual({ url: "/api/edit", type: "feature", brain: "front", file: "repo-web:src/shared/fecha.ts", feature: "lib-comun" });
    expect(v.files()).not.toContain("fecha.ts");

    // "Create a library" builds the request (static: to copy) with the shared ones of its folder.
    const est = mount(data());
    est.touch({ "data-action": "create-lib", "data-a": `${W}src/shared/fecha.ts` });
    const l = est.list();
    expect(l).toContain("<h2>Create a library</h2>");
    expect(l).toContain("Create a library in FlowBrain for this shared file");
    expect(l).toContain("_drafts/&#60;repo-id&#62;/technology/lib-&#60;id&#62;.md");
    expect(l).toContain("- repo-web:src/shared/fecha.ts (brain front): shared code, used by 3 features");
    expect(l).toContain("This page is static");
  });

  it("it says what it is for: how much has an owner, what each file is, who uses it and what to do", async () => {
    const d = data() as unknown as Record<string, unknown> & { unassigned: Array<Record<string, unknown>> };
    d["fidelity"] = { files: [1, 2, 3].map((i) => ({ to: `${W}src/pagos/${i}.ts`, c: 0 })), uncertain: d.unassigned.map((x) => ({ to: x["to"], c: x["c"] })) };
    Object.assign(d.unassigned[2]!, { w: [`${W}src/pagos/1.ts`, `${W}src/envios/9.ts`], wf: [["front/feat-pagos", 1], ["front/feat-envios", 1]], wt: 2 });
    d.unassigned.push({ to: `${W}vite.config.ts`, l: "ts", k: "otros", r: "config", c: 0 }, { to: `${W}src/viejo.ts`, l: "ts", k: "otros", r: "unused", g: ["front/feat-pagos", "x", "low", [["neighbors", 1]]], c: 0 });
    (d["fidelity"] as { uncertain: unknown[] }).uncertain.push({ to: "x", c: 0 }, { to: "y", c: 0 });
    const calls: Array<Record<string, unknown>> = [];
    const fetch = (url: string, init: { method: string; body: string; headers: Record<string, string> }) => {
      calls.push({ url, ...(init.body ? JSON.parse(init.body) as Record<string, unknown> : {}) });
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(url.startsWith("/api/file") ? { lines: ["export const hoy = 1;"] } : { message: "ok", written: "w", change: true }) });
    };
    const v = mount(d, { editing: { token: "t", unapplied: [] }, fetch, lang: "es" }), p = v.page();
    expect(p).toContain("De <b>10</b> archivos de código, FlowBrain sabe de qué funcionalidad o librería son <b>3</b>. De los otros <b>7</b>");
    expect(p).toContain("<b>33%</b> · 3 de 9");
    // Each kind with its count, its way out and its filter; all the charts are still there.
    expect(p).toContain("<td>Configuración</td>");
    for (const t of ["Qué es cada uno", "Por cerebro", "Por capa", "Funcionalidad recomendada", "Confianza de la recomendación"]) expect(p).toContain(t);
    const l = v.list();
    expect(l).toMatch(/Lo usan <a href="#\/n\/[^"]+" title="repo-web:src\/pagos\/1.ts"><code>1.ts<\/code><\/a>, .*y 2 tests\. Funcionalidades: <a href="#\/f\/front%2Ffeat-pagos">Pagos<\/a> \(1\)/);
    expect(l).toContain("Sin uso a la vista</span> <small>El índice no ve a nadie que lo use.");
    // Low confidence is not the main button; the request goes last, after the explanation.
    expect(l).toContain(`class="button" data-action="assign" data-f="front/feat-pagos" data-a="${W}src/viejo.ts"`);
    expect(l.indexOf(`data-action="explain" data-a="${W}src/viejo.ts"`)).toBeLessThan(l.indexOf(`data-k="a|${W}src/viejo.ts"`));
    v.touch({ "data-fl": "un", "data-fl-set": '{"what":"config"}' });
    expect(v.files()).toEqual(["vite.config.ts"]);
    v.touch({ "data-action": "not-all" });
    for (let i = 0; i < 4; i++) await new Promise((ok) => setTimeout(ok, 0));
    expect(calls).toEqual([{ url: "/api/edit", type: "not_product", brain: "front", file: "repo-web:vite.config.ts", entry: "repo-web:vite.config.ts", reason: "config" }]);
    expect(v.page()).toContain("1 archivo quedó marcado como no de producto.");
    // The prompt for the person's LLM: without a clipboard it is shown, with the code and who uses it.
    v.touch({ "data-fl": "un", "data-fl-clean": "1" });
    v.touch({ "data-action": "explain", "data-a": `${W}src/shared/fecha.ts` });
    for (let i = 0; i < 4; i++) await new Promise((ok) => setTimeout(ok, 0));
    const t = v.list();
    expect(t).toContain("Talk to me in Spanish");
    expect(t).toContain("shared code, used by 3 features; used by src/pagos/1.ts, src/envios/9.ts (feat-pagos: 1, feat-envios: 1)");
    expect(t).toContain("export const hoy = 1;");
    // A static page prepares the request with everything, whatever the filters.
    const est = mount(d);
    est.touch({ "data-action": "all-list" });
    expect(est.panel()).toContain("<b>7 files</b>");
  });

  it("no hint: it proposes a new feature, or is marked \"Not product\" (file or folder) and undone", async () => {
    const requests: Array<Record<string, unknown>> = [];
    let reloads = 0;
    const fetch = (url: string, init: { method: string; body: string; headers: Record<string, string> }) => {
      requests.push({ url, ...(JSON.parse(init.body) as Record<string, unknown>) });
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ message: "ok", written: "back/not-product.yaml", change: true }) });
    };
    const est = mount(data(), { lang: "es" });
    est.touch({ "data-action": "new-feat", "data-a": "back/repo-api:src/Util/Texto.php" });
    expect(est.list()).toContain("<h2>Proponer funcionalidad nueva</h2>");
    expect(est.list()).toContain("Propose a new feature in FlowBrain for this file");
    expect(est.list()).toContain("_drafts/product/feat-&#60;id&#62;.md");
    // Static: it cannot be marked.
    expect(est.list()).not.toContain('data-action="noprod"');

    const v = mount(data(), { editing: { token: "t", unapplied: [] }, fetch, reload: () => void reloads++ });
    const wait = () => new Promise((ok) => setTimeout(ok, 0));
    // Only those with no hint offer it.
    expect(v.list().match(/data-action="noprod"/g)).toHaveLength(1);
    v.touch({ "data-action": "noprod", "data-a": "back/repo-api:src/Util/Texto.php" });
    const l = v.list();
    expect(l).toContain('<option value="back/repo-api:src/Util/Texto.php">This file (Texto.php)</option>');
    expect(l).toContain('<option value="back/repo-api:src/Util">The folder src/Util/ (1 unassigned file)</option>');
    expect(l).toContain('<option value="back/repo-api:src">The folder src/ (1 unassigned file)</option>');
    expect(l).toContain("not-product.yaml");
    v.put("un-np-entry", "back/repo-api:src/Util");
    v.put("un-np-reason", "script");
    v.touch({ "data-action": "noprod-mark", "data-a": "back/repo-api:src/Util/Texto.php" });
    await wait();
    expect(requests[0]).toEqual({ url: "/api/edit", type: "not_product", brain: "back", file: "repo-api:src/Util/Texto.php", entry: "repo-api:src/Util", reason: "script" });
    expect(v.files()).toEqual(["dinero.ts", "moneda.ts", "fecha.ts", "nota.ts"]);
    expect(v.list()).toContain("1 file is marked as not product (script) and left the list.");
    expect(v.list()).toContain("Marked as not product: 1 file (1 entry)");
    expect(v.page()).toContain("marked as not product (not listed)");
    // Undo removes the mark and reloads so its files come back.
    v.touch({ "data-action": "noprod-undo", "data-k": "0" });
    await wait();
    expect(requests[1]).toEqual({ url: "/api/edit", type: "not_product", brain: "back", entry: "repo-api:src/Util", reason: null });
    expect(reloads).toBe(1);
  });

  it("a brain with no features is not at 100%: it says so, how to create them, and its files do not count (dec. 387)", () => {
    const base = data(), files = (n: number, c: number) => Array.from({ length: n }, () => ({ to: "x", c }));
    const loose = base.unassigned.filter((x) => x.c === 0);
    const d = { ...base, brains: [...base.brains, { name: "api" }], features: base.features.filter((x) => !x.id.startsWith("back/")), unassigned: loose, fidelity: { files: files(8, 0), uncertain: [...files(5, 1), ...files(1200, 2)] } };
    const p = mount(d, { lang: "es" }).page();
    expect(p).toContain(`De <b>8</b> archivos de código, FlowBrain sabe de qué funcionalidad o librería son <b>${8 - loose.length}</b>`);
    expect(p).not.toContain("<b>100%</b>");
    expect(p.match(/Sin funcionalidades todavía/g)).toHaveLength(2);
    expect(p).toContain("<b>back</b>, <b>api</b> todavía no tienen funcionalidades: no hay a qué asociar sus archivos (1205) y no cuentan acá. Se crean con <code>/flowbrain-features</code>");
    const empty = mount({ ...d, unassigned: [] }).page();
    expect(empty).toContain("In the brains with features, every file belongs to a feature or library.");
    expect(empty).toContain("have no features yet");
    expect(mount(data()).page()).not.toContain("no features yet");
  });

  it("configuration and start-up go in a folded line with who reads them, and one can be put back in the list (dec. 386)", async () => {
    const d = { ...data(), architecture: [{ to: `${W}vite.config.ts`, r: "config", b: "Vite", c: 0 }, { to: `${W}jest.setup.ts`, r: "config", b: "Tests", c: 0 }, { to: "back/repo-api:main.go", r: "start", b: "App", c: 1 }], fidelity: { files: [], uncertain: Array.from({ length: 10 }, () => ({ to: "x", c: 0 })) } };
    const l = mount(d, { lang: "es" }).list();
    expect(l).toContain("De arquitectura, no cuentan: 3 archivos");
    expect(l).toContain("Lo lee Vite.");
    expect(l).toContain("Prepara los tests.");
    expect(l).toContain("Pone en marcha la app.");
    expect(l).not.toContain('data-action="arch-back"');
    // They leave the total: 10 files, 3 of architecture, 5 without an owner.
    expect(mount(d).page()).toContain("Of <b>7</b> code files, FlowBrain knows which feature or library <b>2</b> belong to.");
    expect(mount(d).page()).toContain("of architecture (not counted)");
    const empty = mount({ ...d, unassigned: [] }, { lang: "es" }).page();
    expect(empty).toContain("3 archivos de configuración o arranque no la necesitan: abajo se ven.");
    expect(empty).toContain("un-arch-row");

    const requests: Array<Record<string, unknown>> = [];
    let reloads = 0;
    const fetch = (url: string, init: { method: string; body: string; headers: Record<string, string> }) => {
      requests.push({ url, ...(JSON.parse(init.body) as Record<string, unknown>) });
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ message: "ok", written: "w", change: true }) });
    };
    const wait = () => new Promise((ok) => setTimeout(ok, 0));
    const v = mount({ ...d, unassigned: [...data().unassigned, { to: `${W}src/main.ts`, l: "ts", k: "entry", r: "start", p: 1, c: 0 }] }, { editing: { token: "t", unapplied: [] }, fetch, reload: () => void reloads++ });
    expect(v.list()).toContain("You said it is product: choose its feature.");
    v.touch({ "data-action": "arch-back", "data-k": "0" });
    await wait();
    v.touch({ "data-action": "arch-out", "data-a": `${W}src/main.ts` });
    await wait();
    const one = { url: "/api/edit", type: "not_product", brain: "front" };
    expect(requests).toEqual([{ ...one, file: "repo-web:vite.config.ts", entry: "repo-web:vite.config.ts", reason: "product" }, { ...one, file: "repo-web:src/main.ts", entry: "repo-web:src/main.ts", reason: null }]);
    expect(reloads).toBe(2);
  });

  it("what is marked as not product is counted and explained, also with the list empty and on the static page", () => {
    const d = { ...data(), notProduct: [{ e: "front/repo-web:scripts", m: "script", n: 2, c: 0 }, { e: "front/repo-web:tools/viejo.ts", m: "other", n: 0, c: 0 }] };
    const v = mount(d);
    expect([...v.page().matchAll(/<div class="fd-figure[^"]*"[^>]*><b[^>]*>(\d+)<\/b>/g)].map((m) => m[1])).toEqual(["5", "3", "1", "1", "3", "2"]);
    const l = v.list();
    expect(l).toContain("Marked as not product: 2 files (2 entries)");
    expect(l).toContain("<code>repo-web:scripts</code>");
    expect(l).toContain("it hides no unassigned file today");
    expect(l).toContain("remove the entry from that file and recompile");
    expect(l).not.toContain("noprod-undo");
    const empty = mount({ ...d, unassigned: [] }).page();
    expect(empty).toContain("Every file in the index belongs to a feature or library. There is nothing to assign. 2 files are marked as not product and not listed: see them below.");
    expect(empty).toContain("Marked as not product: 2 files");
  });
});
