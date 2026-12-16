import { resolveObjectURL } from "node:buffer";
import { describe, expect, it } from "vitest";
import { agentCount } from "./agent-helper.js";
import { FIDELITY_JS } from "../src/viewer-fidelity.js";
import { FILTERS_JS } from "../src/viewer-filters.js";
import { REQUEST_JS } from "../src/viewer-request.js";

const OF_REQUEST = new Set(["panel", "close-panel", "remove", "empty", "request-all", "download-list", "cancel-run", "close-run"]);

/**
 * The Fidelity screen is plain JavaScript that runs in the browser. Here it is run with a minimal DOM (elements with
 * `innerHTML` and listeners) to pin down what matters: which list, how it filters and what it says when it ends up empty.
 */
type Listener = (ev: { target: Record<string, unknown> }) => void;
function mount(dataLocal: Record<string, unknown>, options: { editing?: unknown; lang?: "es"; saved?: Map<string, string>; local?: Map<string, string>; fetch?: (url: string, init: { method: string; body?: string; headers: Record<string, string> }) => Promise<unknown> } = {}) {
  const savedLocal = options.saved ?? new Map<string, string>();
  const sessionStorage = { getItem: (k: string) => savedLocal.get(k) ?? null, setItem: (k: string, v: string) => void savedLocal.set(k, v) };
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
  const window = { viewerBrain: { D: dataLocal, byId: byId, esc }, filtersBrain: null as unknown, fidelityBrain: null as null | { show(): void }, FLOWBRAIN_EDITING: options.editing, ...(options.lang ? { brainI18n: { lang: options.lang } } : {}) };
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
      const g = v.indexOf('<div id="fd-charts">');
      el("fd-charts").innerHTML = g < 0 ? "" : v.slice(g, i < 0 ? undefined : i);
    },
  });
  window.fidelityBrain!.show();
  const button = (attrs: Record<string, string>) => ({ closest: () => ({ getAttribute: (k: string) => attrs[k] ?? null, hasAttribute: (k: string) => k in attrs }) });
  return {
    page: () => root.innerHTML,
    charts: () => el("fd-charts").innerHTML,
    list: () => el("fd-list").innerHTML,
    paths: () => [...el("fd-list").innerHTML.matchAll(/<div class="fd-path"><code>([^<]+)<\/code>/g)].map((m) => m[1]),
    change: (id: string, value: string) => root.listeners["change"]!({ target: { id, value } }),
    write: (value: string) => root.listeners["input"]!({ target: { id: "fd-q", value } }),
    // The request's buttons (panel and tray) belong to the component; the others, to the screen.
    touch: (attrs: Record<string, string>) => (OF_REQUEST.has(attrs["data-action"] ?? "") ? el(attrs["data-action"] === "panel" ? "request-tray" : "request-panel") : root).listeners["click"]!({ target: button(attrs) }),
    panel: () => el("request-panel").innerHTML,
    tray: () => el("request-tray").innerHTML,
    downloaded: downloaded,
    // From the shared filter: a group or a statistics bar.
    group: (g: string) => root.listeners["click"]!({ target: button({ "data-fl": "fd", "data-group": g }) }),
    bar: (set: Record<string, string | number>) => root.listeners["click"]!({ target: button({ "data-fl": "fd", "data-fl-set": JSON.stringify(set) }) }),
    put: (id: string, value: string) => void ((el(id) as unknown as { value: string }).value = value),
    // A checkbox: it is checked on the element and, unless asked not to, the change is announced.
    mark: (id: string, checked: boolean, warn = true) => {
      (el(id) as unknown as { checked: boolean }).checked = checked;
      if (warn) root.listeners["change"]!({ target: { id, checked } });
    },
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

describe("Fidelity screen", () => {
  it("it lists the files of all the brains, from lowest to highest, with what is missing and what to do", () => {
    const v = mount(dataLocal);
    expect(v.paths()).toEqual(["src/api.ts", "src/Servicio.php", "src/Orders.tsx", "src/loose.ts"]);
    expect(v.page()).toContain("average score");
    expect(v.list()).toContain("1 llamada HTTP cuya ruta no se pudo leer");
    expect(v.list()).toContain("Escribir la ruta.");
    expect(v.list()).toContain('<a class="chip fd-nofeat" href="#/unassigned"');
    expect(v.list()).toContain("Complete: everything the index saw here is linked.");
    // What could not be measured is explained, not hidden.
    expect(v.page()).toContain("2 files have uncertain fidelity");
    expect(v.page()).toContain('data-group="uncertain" aria-pressed="false">Uncertain fidelity <small>2</small>');
    v.touch({ "data-action": "order" });
    expect(v.paths()[0]).toBe("src/Orders.tsx");
  });

  it("traceability chain: what was understood, where it is cut and what does not apply", () => {
    const v = mount(dataLocal);
    const chains = [...v.list().matchAll(/<div class="fd-chain"[^>]*>(.*?)<\/div>/g)].map((m) => [...m[1]!.matchAll(/class="fd-state (\w+)"[^>]*>([^<]+)</g)].map((e) => `${e[2]}:${e[1]}`));
    // api.ts: one of two HTTP calls was left unlinked.
    expect(chains[0]).toEqual(["Read:na", "Screen:na", "HTTP 1/2:no", "Endpoint:na", "Calls:na", "Data:na", "External:na"]);
    expect(chains[2]).toEqual(["Read:na", "Screen:ok", "HTTP:na", "Endpoint:na", "Calls:na", "Data:na", "External:na"]);
    // loose.ts: there is nothing to measure, and having no feature does not enter the chain.
    expect(chains[3]).toEqual(["Read:na", "Screen:na", "HTTP:na", "Endpoint:na", "Calls:na", "Data:na", "External:na"]);
  });

  it("a file that only fails in reading shows where it is cut, and the code in the engine's text goes as code", () => {
    const v = mount({ ...dataLocal, fidelity: { ...dataLocal.fidelity, files: [row(0, "front/repo-web:src/broken.ts", 0, [], { readIssues: [0, 1] }, [["readIssues", 0, "1 import that does not resolve: check `paths`", "Open the `tsconfig`.", [5]]])], uncertain: [] } });
    const chain = [...v.list().matchAll(/class="fd-state (\w+)"[^>]*>([^<]+)</g)].map((e) => `${e[2]}:${e[1]}`);
    expect(chain).toEqual(["Read:no", "Screen:na", "HTTP:na", "Endpoint:na", "Calls:na", "Data:na", "External:na"]);
    expect(v.list()).toContain("check <code>paths</code>");
    expect(v.list()).toContain("Open the <code>tsconfig</code>.");
    expect(v.list()).not.toContain("\x60");
  });

  it("it groups by who resolves what is missing; a file with both is in both groups", () => {
    const v = mount(dataLocal);
    expect(v.page()).toContain('data-group="you" aria-pressed="false">You resolve it <small>2</small>');
    expect(v.page()).toContain('data-group="agent" aria-pressed="false">The agent resolves it <small>1</small>');
    expect(v.page()).toContain('data-group="complete" aria-pressed="false">Complete <small>2</small>');
    v.group("agent");
    expect(v.paths()).toEqual(["src/Servicio.php"]);
    v.group("complete");
    expect(v.paths()).toEqual(["src/Orders.tsx", "src/loose.ts"]);
    v.group("you");
    expect(v.paths()).toEqual(["src/api.ts", "src/Servicio.php"]);
  });

  it("the filters and statistics are always visible, and filter by range, brain, type, feature, signal and text", () => {
    const v = mount(dataLocal);
    expect(v.page()).not.toContain('data-action="mas-filters"');
    expect(v.page()).toContain('id="fd-language"');
    expect(v.page()).toContain("By brain");
    v.change("fd-min", "40");
    v.change("fd-max", "60");
    expect(v.paths()).toEqual(["src/api.ts", "src/Servicio.php"]);
    v.change("fd-brain", "1");
    expect(v.paths()).toEqual(["src/Servicio.php"]);
    v.touch({ "data-fl": "fd", "data-fl-clean": "1" });
    v.change("fd-feat", "front/feat-pedidos");
    expect(v.paths()).toEqual(["src/api.ts", "src/Orders.tsx"]);
    v.change("fd-feat", "__ninguna");
    expect(v.paths()).toEqual(["src/loose.ts"]);
    v.change("fd-feat", "");
    v.change("fd-language", "php");
    expect(v.paths()).toEqual(["src/Servicio.php"]);
    v.change("fd-language", "");
    // The summary bars switch their filter on and off.
    v.bar({ signal: "http" });
    expect(v.paths()).toEqual(["src/api.ts"]);
    v.bar({ signal: "http" });
    v.bar({ min: 100, max: 100 });
    expect(v.paths()).toEqual(["src/Orders.tsx", "src/loose.ts"]);
    v.bar({ min: 100, max: 100 });
    v.write("a qué método");
    expect(v.paths()).toEqual(["src/Servicio.php"]);
  });

  it("the statistics are computed over the same set as the list; each panel does not apply its own filter", () => {
    const v = mount(dataLocal);
    const section = (title: string) => { const p = v.charts(), i = p.indexOf("<h2>" + title); return p.slice(i, p.indexOf("</section>", i)); };
    const bar = (sec: string, attr: string) => { const i = sec.indexOf(attr); return sec.slice(i, sec.indexOf("</button>", i)); };
    // Without filters: all the measured files.
    expect(section("Score distribution")).toContain("Across all measured files · 4 files");
    expect(bar(section("Score distribution"), 'data-fl-set="{&#34;min&#34;:100,&#34;max&#34;:100}"')).toContain("2 files");
    expect(bar(section("What was understood"), 'data-fl-set="{&#34;signal&#34;:&#34;http&#34;}"')).toContain("50% · 1 file with gaps");
    // Back brain: the distribution and the signals count only its files; By brain still shows all of them, with back marked.
    v.change("fd-brain", "1");
    expect(section("Score distribution")).toContain("Across brain back · 1 file");
    expect(bar(section("Score distribution"), 'data-fl-set="{&#34;min&#34;:100,&#34;max&#34;:100}"')).toContain("0 files");
    expect(bar(section("Score distribution"), 'data-fl-set="{&#34;min&#34;:60,&#34;max&#34;:79}"')).toContain("1 file");
    expect(section("What was understood")).toContain("Across brain back · 1 file");
    expect(section("What was understood")).not.toContain('data-fl-set="{&#34;signal&#34;:&#34;http&#34;}"');
    expect(section("What was understood")).toContain("Not applicable to these files: HTTP calls, Endpoint flow, Response type, Screens with calls, External effects.");
    expect(bar(section("What was understood"), 'data-fl-set="{&#34;signal&#34;:&#34;calls&#34;}"')).toContain("50% · 1 file with gaps");
    expect(section("By brain")).toContain("Across all measured files · 4 files · ignoring the chosen brain");
    expect(section("By brain")).toContain('data-fl-set="{&#34;brain&#34;:&#34;0&#34;}"');
    expect(section("By brain")).toMatch(/fd-bar on" data-fl="fd" data-fl-set="\{&#34;brain&#34;:&#34;1&#34;\}"/);
    // The other filters too: type tsx leaves a single file in all the panels, and a brain with no matches says so.
    v.change("fd-brain", "");
    v.change("fd-language", "tsx");
    expect(section("Score distribution")).toContain("Across type tsx · 1 file");
    expect(section("By brain")).toContain("<strong>back</strong> · no file matches the other filters");
    // The score range filters the list, but the distribution does not apply it to itself: it marks it in its bar.
    v.change("fd-language", "");
    v.bar({ min: 40, max: 59 });
    expect(section("Score distribution")).toContain("Across all measured files · 4 files · ignoring the score range");
    expect(section("Score distribution")).toMatch(/fd-bar on" data-fl="fd" data-fl-set="\{&#34;min&#34;:40,&#34;max&#34;:59\}"/);
    expect(section("What was understood")).toContain("Across score 40 to 59 · 1 file");
    // An empty set says so and offers a way out.
    v.write("no-existe");
    // Searching repaints the statistics together with the list.
    expect(section("Score distribution")).toContain("No file matches the other filters");
  });

  it("coverage and confidence, side by side: the confidence figure comes from the origins and each row shows it with its detail (dec. 298)", () => {
    const v = mount(dataLocal);
    // (0.7 + 0.8) / 2 = 75: only the file that carries relations by origin.
    expect(v.page()).toContain("<b style=\"color:var(--attention)\">75</b><span>confidence of what is linked, by origin</span>");
    expect(v.list()).toContain('title="Confidence: how sure what is linked is, by origin — 1 declared by an extractor · 1 joined by a profile rule">confidence 75</span>');
    // That row's coverage is still its own.
    expect(v.list()).toContain('border-color:var(--attention)">60</span>');
  });

  it("uncertain fidelity: a section without a score, with the reason for each file, outside the average", () => {
    const v = mount(dataLocal);
    // The average is only of the measured ones: (50 + 60 + 100 + 100) / 4.
    expect(v.page()).toContain("<b style=\"color:var(--attention)\">77.5</b><span>average score (coverage) of what was measured</span>");
    expect(v.page()).toContain("<b>2</b><span>of uncertain fidelity</span>");
    v.group("uncertain");
    // First those with code; each says why it cannot be measured.
    expect(v.paths()).toEqual(["src/tipos.ts", "config.json"]);
    expect(v.list()).toContain('<span class="fd-p fd-inc" title="Uncertain fidelity">?</span>');
    expect(v.list()).toContain("The index saw code, but no relationship to measure");
    expect(v.list()).toContain("The index found nothing here");
    expect(v.list()).toContain("2 files of uncertain fidelity: 1 with code but no relationships, 1 where the index saw nothing");
    expect(v.list()).toContain('<a class="chip" href="#/f/front%2Ffeat-pedidos">Pedidos</a>');
    // There is no plan or tasks for them, and the search filters them too.
    expect(v.list()).not.toContain('data-action="plan"');
    v.write("config");
    expect(v.paths()).toEqual(["config.json"]);
    v.write("nada-que-coincida");
    expect(v.list()).toContain("No uncertain-fidelity file matches the filters. There are 2 files in total.");
  });

  it("an empty state says why it is empty and offers a way out", () => {
    const v = mount(dataLocal);
    v.change("fd-brain", "1");
    v.change("fd-language", "tsx");
    expect(v.paths()).toEqual([]);
    expect(v.list()).toContain("No file matches brain back, type tsx");
    expect(v.list()).toContain("4 measured files in total");
    expect(v.list()).toContain('data-fl-clean="1"');
    // Without a code index there is no list: it says how to get one.
    expect(mount({ brains: [], nodes: [], fidelity: null }).page()).toContain("There is no code index");
  });

  it("it remembers the filter on reload", () => {
    const savedLocal = new Map<string, string>();
    const v = mount(dataLocal, { saved: savedLocal });
    v.group("agent");
    expect(mount(dataLocal, { saved: savedLocal }).paths()).toEqual(["src/Servicio.php"]);
  });

  it("agent request: \"Request\" per file and \"Request all N of the list\", with the relations marked, to the single panel", async () => {
    const local = new Map<string, string>();
    const v = mount(dataLocal, { local });
    // Nothing to copy and paste: no texts or copy buttons.
    expect(v.page()).not.toContain("<textarea");
    expect(v.page()).not.toContain("Copy");
    // The two files with gaps have their "Request"; above, the checkboxes and "Request all 2 of the list".
    expect(v.list().match(/data-action="request" data-type="fidelity" data-k="a\|/g)).toHaveLength(2);
    expect(v.list()).toContain('data-k="l|" data-et="Request the 2 in the list"');
    expect(v.list()).toContain('id="fd-pl-s-http" checked');
    // With no HTTP marked, api.ts (which only has that) is no longer requested.
    v.mark("fd-pl-s-http", false);
    expect(v.list()).toContain('data-et="Request it"');
    expect(v.list().match(/data-k="a\|/g)).toHaveLength(1);
    v.mark("fd-pl-s-http", true);
    v.touch({ "data-action": "request", "data-type": "fidelity", "data-k": "a|front/repo-web:src/api.ts" });
    expect(v.list()).toContain("✔ In the request");
    expect(agentCount(v.tray())).toBe("1");
    // The card: the file, its score and what it lacks.
    expect(v.panel()).toContain("<code>src/api.ts</code> <small>repo-web</small>");
    expect(v.panel()).toContain(">50/100</span>");
    expect(v.panel()).toContain('title="1 llamada HTTP cuya ruta no se pudo leer">HTTP calls · L14</span>');
    expect(v.panel()).toContain('data-action="remove" data-type="fidelity" data-k="front/repo-web:src/api.ts"');
    // The whole list: it adds what is missing (Servicio.php, only with the calls part if data is unchecked).
    v.mark("fd-pl-s-data", false);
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
    expect(fixed.page()).toContain("This page is read-only");
    expect(fixed.page()).toContain("flowbrain viewer --serve");
    expect(fixed.list()).not.toContain('data-action="resolve"');
    expect(fixed.list()).toContain("You resolve it");
    // Adding to the request needs no server: it comes out as .md.
    expect(fixed.list().match(/data-action="request" data-type="fidelity" data-k="a\|/g)).toHaveLength(2);
    const served = mount(dataLocal, { editing: { token: "t", unapplied: ["back"] } });
    expect(served.page()).not.toContain("read-only");
    // What a person resolves has its button; what the agent does, does not. Assigning to a feature is no longer done here.
    expect(served.list()).not.toContain("sumar-sugerida");
    expect(served.list()).toContain(">Write the route</button>");
    expect(served.list()).toContain(">Choose target</button>");
    expect(served.list().match(/The agent resolves it/g)).toHaveLength(1);
    expect(served.page()).toContain('data-action="apply" data-brain="back">Reindex back');
  });

  it("in Spanish: the usual texts, and the plan for the model stays in English", () => {
    const v = mount(dataLocal, { lang: "es" });
    expect(v.page()).toContain("<h1>Fidelidad</h1>");
    expect(v.page()).toContain('data-group="you" aria-pressed="false">Lo resolvés vos <small>2</small>');
    expect(v.page()).toContain("Reparto por puntaje");
    expect(v.page()).toContain("2 archivos tienen fidelidad incierta");
    expect(v.list()).toContain('<span class="fd-state na" title="No aplica a este archivo">Pantalla</span>');
    expect(v.list()).toContain("Qué relaciones pedir");
    expect(v.list()).toContain('data-et="Pedir los 2 de la lista"');
    v.touch({ "data-action": "request", "data-type": "fidelity", "data-k": "l|" });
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
    expect(el("fidelity").innerHTML).toContain("Score distribution");
    i18n.lang = "es";
    listenersLocal.forEach((fn) => fn());
    window.fidelityBrain!.show();
    expect(el("fidelity").innerHTML).toContain("Reparto por puntaje");
    expect(el("fidelity").innerHTML).toContain("Buscar por ruta o por lo que falta…");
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
    v.touch({ "data-action": "resolve", "data-what": "calls", "data-a": "back/repo-api:src/Servicio.php" });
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
    expect(mount(data([])).page()).not.toContain("fd-extractors");
  });
});
