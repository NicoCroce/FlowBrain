import { resolveObjectURL } from "node:buffer";
import { describe, expect, it } from "vitest";
import { agentCount } from "./agent-helper.js";
import { MARKDOWN_JS } from "../src/viewer-markdown.js";
import { REQUEST_JS } from "../src/viewer-request.js";

/** The agent request, the viewer's single component, with a minimal DOM and two test types registered. */
type Listener = (ev: { target: Record<string, unknown> }) => void;
type Item = { type: string; k: string; brain: string; repo: string | null; data: Record<string, unknown> };
interface RequestItem {
  register(kind: string, def: Record<string, unknown>): void;
  button(o: { type: string; k: string; et: string; keys?: string[] }): string;
  add(kind: string, k: string): void;
  update(): void;
  this(kind: string, k: string): boolean;
  items(kind: string): Item[];
  prune(kind: string, fn: (x: Item) => Item | null): void;
  listen(f: (ev: string) => void): void;
}

function mount(options: { local?: Map<string, string>; agent?: boolean; found?: Record<string, unknown>; fetch?: (url: string, init: { method: string; body?: string }) => Promise<unknown>; lang?: "es" } = {}) {
  const local = options.local ?? new Map<string, string>();
  const localStorage = { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v), removeItem: (k: string) => void local.delete(k) };
  const elements = new Map<string, { innerHTML: string; className: string; listeners: Record<string, Listener>; addEventListener(t: string, f: Listener): void }>();
  const el = (id: string) => {
    if (!elements.has(id)) {
      const e = { innerHTML: "", className: "", listeners: {} as Record<string, Listener>, addEventListener(t: string, f: Listener) { e.listeners[t] = f; } };
      elements.set(id, e);
    }
    return elements.get(id)!;
  };
  const downloaded: Array<{ name: string; text: () => Promise<string> }> = [];
  const classes = new Set<string>();
  const doc = {
    getElementById: el,
    body: { appendChild() {}, removeChild() {}, classList: { add: (c: string) => void classes.add(c), remove: (c: string) => void classes.delete(c) } },
    createElement: () => ({ href: "", download: "", click() { const h = this.href; downloaded.push({ name: this.download, text: () => resolveObjectURL(h)!.text() }); } }),
  };
  const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const agentLocal = { unavailable: null, providers: [{ id: "claude-code", name: "Claude Code", models: [{ id: "opus", name: "Opus", default: true, costByRuleUsd: 0.4, costByFileUsd: 0.1 }, { id: "other", name: "Otro" }] }] };
  const window = { viewerBrain: { esc }, FLOWBRAIN_EDITING: options.agent ? { token: "t", agent: { ...agentLocal, ...options.found } } : null, brainI18n: options.lang ? { lang: options.lang } : undefined, requestBrain: null as unknown as RequestItem };
  new Function("window", "document", "localStorage", "fetch", REQUEST_JS)(window, doc, localStorage, options.fetch);
  const P = window.requestBrain;
  const buttonLocal = (attrs: Record<string, string>) => ({ closest: () => ({ getAttribute: (k: string) => attrs[k] ?? null }) });
  return {
    P,
    panel: () => el("request-panel").innerHTML,
    open: () => el("request-panel").className === "sp-panel open" && classes.has("with-request"),
    tray: () => el("request-tray").innerHTML,
    write: (type: string, k: string, value: string) => el("request-panel").listeners["input"]!({ target: { value, getAttribute: (a: string) => (a === "data-ctx" ? k : a === "data-type" ? type : null) } }),
    touch: (attrs: Record<string, string>) => el(attrs["data-action"] === "panel" ? "request-tray" : "request-panel").listeners["click"]!({ target: buttonLocal(attrs) }),
    change: (id: string, value: string) => el("request-panel").listeners["change"]!({ target: { id, value } }),
    saved: () => JSON.parse(local.get("flowbrain.request")!) as { items: Item[]; panel: boolean; chosen: Record<string, string>; hidden: string[]; stage: string },
    downloaded: downloaded,
  };
}

// Two test types: rules (like Specifications) and files (like Unassigned). Each button "k" adds its items.
const rule = (id: string, brainLocal = "web"): Item => ({ type: "test", k: `${brainLocal}/feat|${id}`, brain: brainLocal, repo: "repo-web", data: { rule: id, text: `La regla ${id}` } });
const file = (path: string): Item => ({ type: "assign", k: `web|repo-web:${path}`, brain: "web", repo: "repo-web", data: { file: `repo-web:${path}` } });
const BUTTONS: Record<string, Item[]> = { r1: [rule("r1")], case: [rule("r1"), rule("r2")], many: Array.from({ length: 16 }, (_, i) => rule(`m${i}`)), a: [file("src/a.ts")], folder: [file("src/a.ts"), file("src/b.ts"), file("src/c.ts")] };
// What the "test" type has to review (the rules to decide): a run that leaves more moves the panel to "To review".
const REVIEW = { n: 1, loading: false };
function registerLocal(P: RequestItem) {
  REVIEW.n = 1; REVIEW.loading = false;
  P.register("test", {
    name: "Tests", unit: ["rule", "rules", "regla", "reglas"],
    keys: (k: string) => (BUTTONS[k] ?? []).filter((x) => x.type === "test").map((x) => x.k),
    items: (k: string) => (BUTTONS[k] ?? []).filter((x) => x.type === "test"),
    card: (it: Item) => `<p>${String(it.data["text"])}</p>`,
    summary: (xs: Item[]) => [`${xs.length} de negocio`],
    cost: (mo: { costByRuleUsd?: number }) => mo.costByRuleUsd ?? null,
    run: (xs: Item[]) => ({ type: "test", rules: xs.map((x) => ({ rule: x.data["rule"] })) }),
    md: { file: "requested-tests.md", text: (xs: Item[]) => `# Tests\n${xs.map((x) => `- ${String(x.data["rule"])}`).join("\n")}\n` },
    key: (it: Item) => String(it.data["rule"]),
    batch: { list: "rules", key: (x: string) => x },
    tracking: { reindexing: "Reindexando", asking: (n: number) => `Pidiendo ${n} reglas`, summary: () => "listo" },
    review: () => ({ n: REVIEW.n, html: "<p>Resultados de los tests</p>", loading: REVIEW.loading }),
  });
  P.register("assign", {
    name: "Files to assign", unit: ["file", "files", "archivo", "archivos"],
    keys: (k: string) => (BUTTONS[k] ?? []).filter((x) => x.type === "assign").map((x) => x.k),
    items: (k: string) => (BUTTONS[k] ?? []).filter((x) => x.type === "assign"),
    card: (it: Item) => `<code>${String(it.data["file"])}</code>`,
    cost: (mo: { costByFileUsd?: number }) => mo.costByFileUsd ?? null,
    run: (xs: Item[]) => ({ type: "assign", files: xs.map((x) => ({ file: x.data["file"] })) }),
    md: { file: "requested-files.md", text: (xs: Item[]) => `# Files\n${xs.map((x) => `- ${String(x.data["file"])}`).join("\n")}\n` },
    batch: { list: "files", key: (x: string) => x },
    tracking: { asking: (n: number) => `Asociando ${n}` },
  });
}
const wait = async () => { for (let i = 0; i < 6; i++) await new Promise((ok) => setTimeout(ok, 0)); };

describe("the agent request (single component)", () => {
  it("nobody signed in to the agent: says which command to run, once, and the list stays as it was", async () => {
    const no = "Claude Code has no active session: run claude auth login in a terminal and request it again";
    let sent = 0;
    const status: { jobs: unknown[]; runs: unknown[] } = { jobs: [], runs: [] };
    const fetch = (url: string) => {
      if (url === "/api/agent/run") sent++;
      return Promise.resolve(url === "/api/agent/run" ? { ok: false, status: 409, json: () => Promise.resolve({ error: no }) } : { ok: true, status: 200, json: () => Promise.resolve(status) });
    };
    const v = mount({ agent: true, lang: "es", fetch });
    registerLocal(v.P);
    await wait();
    v.P.add("test", "case");
    v.P.add("assign", "a");
    v.touch({ "data-action": "request-all" });
    await wait();
    expect(sent).toBe(1);
    expect(v.panel()).toContain('<p class="fd-msg error">No se pudo mandar: Claude Code no tiene la sesión iniciada. Corré claude auth login en una terminal y volvé a pedirlo.</p>');
    expect(v.P.items("test")).toHaveLength(2);
    expect(v.P.items("assign")).toHaveLength(1);
    // The session ended with the run in progress: its batch did not fail, and its items are still to be requested.
    status.runs = [{ id: "LT", type: "test", status: "finished" }];
    status.jobs = [{ id: "t1", run: "LT", repo: "repo-web", batch: { n: 1, of: 1 }, status: "cancelled", steps: [], error: no, rules: ["r1", "r2"] }];
    v.P.update();
    await wait();
    v.touch({ "data-action": "stage", "data-k": "working" });
    expect(v.panel()).toContain("Corré claude auth login en una terminal");
    expect(v.panel()).toContain("No se hizo: sigue en «Por pedir».");
    expect(v.P.items("test")).toHaveLength(2);
  });

  it("a single list for all types: the light-blue button, the \"Agent\" button with ONE number and the panel in three stages", () => {
    const v = mount();
    registerLocal(v.P);
    // The "Agent" button is always there; its number is what waits for the person: to request + to review ("1" to decide).
    expect(v.tray()).toContain('data-action="panel" aria-expanded="false" aria-controls="request-panel"');
    expect(v.tray()).toContain("Agent");
    expect(agentCount(v.tray())).toBe("1");
    expect(agentCount(mount().tray())).toBe("");
    expect(v.P.button({ type: "test", k: "case", et: "Request the test" })).toContain('data-action="request" data-type="test" data-k="case" data-et="Request the test" aria-pressed="false"');
    v.P.add("test", "r1");
    // Already requested: the same button says "✔ In the request"; the whole case's does not, because r2 is missing.
    expect(v.P.button({ type: "test", k: "r1", et: "Request" })).toContain('aria-pressed="true" title="Click to remove it from the request">✔ In the request</button>');
    expect(v.P.button({ type: "test", k: "case", et: "Request" })).toContain('aria-pressed="false"');
    // Its tooltip says how many it asks for, and that nothing is sent yet.
    expect(v.P.button({ type: "test", k: "case", et: "Request" })).toMatch(/title="Asks the agent for \d+ tests?[^"]*\. Adds it to the request/);
    v.P.add("assign", "folder");
    v.P.add("test", "case");
    expect(v.open()).toBe(true);
    // ONE number: 5 to request + 1 to review; the detail goes in the title and in the stages.
    expect(agentCount(v.tray())).toBe("6");
    expect(v.tray()).toContain('title="5 to request · 0 working · 1 to review"');
    const p = v.panel();
    expect(p).toContain("<h2>Agent</h2>");
    expect(p).toContain('data-action="stage" data-k="request">To request <span class="rq-num">5</span>');
    expect(p).toContain('data-action="stage" data-k="working">Working <span class="rq-num">0</span>');
    expect(p).toContain('data-action="stage" data-k="review">To review <span class="rq-num">1</span>');
    expect(p).toContain('<div class="rq-stage" data-stage="request">');
    expect(p).toContain("<b>2 rules</b><small>Tests</small><span>2 de negocio</span>");
    expect(p).toContain("<b>3 files</b><small>Files to assign</small>");
    expect(p).toContain('<section class="rq-group" data-type="test"><h3>Tests <span class="chip">2</span></h3>');
    expect(p).toContain('data-ctx="web|repo-web:src/b.ts" data-type="assign"');
    // What a type has to review goes in "To review", not in "To request".
    expect(p).not.toContain("<p>Resultados de los tests</p>");
    v.touch({ "data-action": "stage", "data-k": "review" });
    expect(v.panel()).toContain('<div class="rq-stage" data-stage="review"><section class="rq-review" data-type="test"><p>Resultados de los tests</p></section></div>');
    expect(v.saved().stage).toBe("review");
    v.touch({ "data-action": "stage", "data-k": "working" });
    expect(v.panel()).toContain("Nothing runs from this page");
    v.touch({ "data-action": "stage", "data-k": "request" });
    // Without a server: nothing is sent, the .md is downloaded.
    expect(p).toContain("This page is read-only");
    expect(p).toMatch(/data-action="request-all" disabled>Request all \(5\)<\/button>/);
    // Touching an already requested button again removes it; "Remove" removes one; "Empty" everything.
    v.P.add("test", "case");
    expect(v.P.items("test")).toEqual([]);
    v.touch({ "data-action": "remove", "data-type": "assign", "data-k": "web|repo-web:src/b.ts" });
    expect(v.P.items("assign").map((x) => x.k)).toEqual(["web|repo-web:src/a.ts", "web|repo-web:src/c.ts"]);
    expect(v.saved().items).toHaveLength(2);
    // A "Request" button painted inside the panel (what a type puts at the end) adds just like on the screen.
    v.touch({ "data-action": "request", "data-type": "test", "data-k": "r1" });
    expect(v.P.items("test").map((x) => x.k)).toEqual(["web/feat|r1"]);
    v.touch({ "data-action": "empty" });
    expect(v.panel()).toContain("Nothing to request. Click «Request» on a rule, a file or a folder, on any screen");
    expect(v.panel()).toContain('data-action="stage" data-k="review">Review what came back</button>');
    // In Spanish.
    const es = mount({ lang: "es" });
    registerLocal(es.P);
    es.P.add("assign", "a");
    expect(es.tray()).toContain("Agente");
    expect(agentCount(es.tray())).toBe("2");
    expect(es.panel()).toContain("<h2>Agente</h2>");
    expect(es.panel()).toContain("Por pedir <span");
    expect(es.panel()).toContain("A revisar <span");
    expect(es.panel()).toContain("<b>1 archivo</b>");
    expect(es.P.button({ type: "assign", k: "a", et: "Pedir" })).toContain(">✔ En el pedido</button>");
  });

  it("it lasts under a single key, survives reload and opens and closes from the tray", () => {
    const local = new Map<string, string>();
    const v = mount({ local });
    registerLocal(v.P);
    v.P.add("test", "r1");
    v.P.add("assign", "a");
    expect([...local.keys()]).toEqual(["flowbrain.request"]);
    expect(v.saved()).toMatchObject({ panel: true, items: [{ type: "test", k: "web/feat|r1", brain: "web", repo: "repo-web" }, { type: "assign", k: "web|repo-web:src/a.ts" }] });
    // Another page, the same browser: the list comes back, even if the type is not registered yet.
    const w = mount({ local });
    expect(agentCount(w.tray())).toBe("2");
    registerLocal(w.P);
    expect(w.P.this("test", "web/feat|r1")).toBe(true);
    w.touch({ "data-action": "close-panel" });
    expect(w.open()).toBe(false);
    expect(w.saved().panel).toBe(false);
    w.touch({ "data-action": "panel" });
    expect(w.open()).toBe(true);
    // Prune: the screen removes what is no longer pending (it was assigned elsewhere) and brings the rest up to date.
    w.P.prune("assign", () => null);
    expect(w.saved().items.map((x) => x.type)).toEqual(["test"]);
  });

  it("it moves the earlier lists (one per screen) to the new key, losing nothing, and deletes the old ones", () => {
    const local = new Map<string, string>([
      ["flowbrain.especificaciones.pedidos", JSON.stringify([{ k: "web/feat-pagos|motivo", brain: "web", feature: "feat-pagos", rule: "reason", type: "business", text: "El motivo", files: [], repo: "repo-web", line: "- Brain web…" }, { broken: true }])],
      ["flowbrain.especificaciones.panel", "false"],
      ["flowbrain.especificaciones.agente", JSON.stringify({ provider: "claude-code", model: "other" })],
      ["flowbrain.especificaciones.lotes", JSON.stringify(["L0", "oculto:L1"])],
      ["flowbrain.sinasociar.pedidos", JSON.stringify([{ k: "web|repo-web:src/a.ts", brain: "web", file: "repo-web:src/a.ts", name: "a.ts", class: "nohint", line: "- repo-web:src/a.ts" }])],
      ["flowbrain.sinasociar.panel", "true"],
      ["flowbrain.sinasociar.lotes", JSON.stringify(["L2"])],
      ["flowbrain.specs.brains", JSON.stringify(["web"])],
    ]);
    const v = mount({ local, agent: true });
    const g = v.saved();
    expect(g.items).toEqual([
      { type: "test", k: "web/feat-pagos|motivo", brain: "web", repo: "repo-web", data: expect.objectContaining({ rule: "reason", text: "El motivo" }) },
      { type: "assign", k: "web|repo-web:src/a.ts", brain: "web", repo: "repo-web", data: expect.objectContaining({ name: "a.ts" }) },
    ]);
    expect(g.panel).toBe(true);
    expect(g.chosen).toEqual({ provider: "claude-code", model: "other" });
    expect(g.hidden).toEqual(["L1", "L2"]);
    // The earlier request's keys are deleted; what is not part of the request (the chosen brains) stays.
    expect([...local.keys()].sort()).toEqual(["flowbrain.request", "flowbrain.specs.brains"]);
    expect(agentCount(v.tray())).toBe("2");
    // Once migrated, it is not migrated again.
    local.set("flowbrain.sinasociar.pedidos", JSON.stringify([{ k: "other", line: "x" }]));
    expect(mount({ local }).saved().items).toHaveLength(2);
  });

  it("a list saved with the old Spanish names (types, keys, fields, stage) is renamed on load, nothing is orphaned", () => {
    const spanish = {
      v: 1,
      items: [
        { tipo: "agrupar", k: "web/feat-a", cerebro: "web", repo: null, datos: { cerebro: "web", funcionalidad: "feat-a", nombre: "A", n: 2, linea: "- a" } },
        { tipo: "escribir", k: "web/feat-b", cerebro: "web", repo: null, datos: { cerebro: "web", funcionalidad: "feat-b", nombre: "B", linea: "- b" } },
        { tipo: "corregir", k: "web/feat-c|regla|r1", cerebro: "web", repo: "repo-web", datos: { cerebro: "web", regla: "r1", texto: "T", hoy: "x", linea: "- c" } },
        { tipo: "corregir", k: "web/feat-c|caso|c1", cerebro: "web", repo: "repo-web", datos: { caso: "c1", casoNombre: "C", problema: "P", linea: "- c1" } },
        { tipo: "funcionalidad", k: "proponer|web", cerebro: "web", repo: null, datos: { cerebro: "web", funcionalidad: "", repos: [], linea: "- web" } },
        { tipo: "fidelidad", k: "web|repo-web:a.ts", cerebro: "web", repo: "repo-web", datos: { a: "web|repo-web:a.ts", cerebro: "web", archivo: "repo-web:a.ts", p: 50, t: [] } },
      ],
      panel: true,
      elegido: { proveedor: "claude-code", modelo: "other" },
      limpios: ["L0"], ocultos: ["L1"], seguidos: [], avisos: [],
      res: { "corregir|web/feat-c|regla|r1": { l: "L0", ok: true, c: { borrador: "d1" }, m: null, it: { tipo: "corregir", k: "web/feat-c|regla|r1", cerebro: "web", repo: null, datos: { regla: "r1" } } } },
      etapa: "revisar", alTerminar: null,
    };
    const v = mount({ local: new Map([["flowbrain.request", JSON.stringify(spanish)]]), agent: true });
    const g = v.saved() as unknown as { items: Item[]; chosen: Record<string, string>; stage: string; hidden: string[]; res: Record<string, { c: unknown; it: Item }>; clean: string[] };
    expect(g.items.map((x) => `${x.type}|${x.k}`)).toEqual(["group|web/feat-a", "write|web/feat-b", "fix|web/feat-c|rule|r1", "fix|web/feat-c|case|c1", "feature|propose|web", "fidelity|web|repo-web:a.ts"]);
    expect(g.items[0]).toEqual({ type: "group", k: "web/feat-a", brain: "web", repo: null, data: { brain: "web", feature: "feat-a", name: "A", n: 2, line: "- a" } });
    expect(g.items[2]!.data).toEqual({ brain: "web", rule: "r1", text: "T", today: "x", line: "- c" });
    expect(g.items[3]!.data).toEqual({ case: "c1", caseName: "C", problem: "P", line: "- c1" });
    expect(g.items[5]!.data).toMatchObject({ to: "web|repo-web:a.ts", file: "repo-web:a.ts" });
    expect(g.chosen).toEqual({ provider: "claude-code", model: "other" });
    expect(g.stage).toBe("review");
    expect(g.hidden).toEqual(["L1"]);
    expect(Object.keys(g.res)).toEqual(["fix|web/feat-c|rule|r1"]);
    expect(g.res["fix|web/feat-c|rule|r1"]!.c).toEqual({ draft: "d1" });
    expect(g.res["fix|web/feat-c|rule|r1"]!.it.type).toBe("fix");
  });

  it("says in which branch it is going to write, as the folder has it now", async () => {
    const folders = [{ name: "shop", branch: "feat/x", brains: ["web", "api"] }, { name: "other", branch: null, brains: ["other"] }];
    let asked = 0;
    const fetch = (url: string) => { if (url === "/api/agent") asked++; return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ jobs: [], runs: [], folders }) }); };
    const v = mount({ agent: true, fetch });
    await wait();
    const P = v.P as unknown as { whereWritten(x: object[]): string; open(o: boolean): void };
    expect(P.whereWritten([{ brain: "web" }, { brain: "api" }])).toBe("It writes in your folder, without committing. Active branch: <b>feat/x</b> (shop)");
    expect(P.whereWritten([{ brain: "other" }])).toContain("none (a detached commit) (other)");
    expect(P.whereWritten([{ brain: "unknown" }])).toBe("");
    // It may have changed since: opening the panel asks again.
    const before = asked;
    P.open(true);
    expect(asked).toBe(before + 1);
  });

  it("with an agent: it estimates the total cost, Request all sends one run per type and follows each; what is resolved leaves the list", async () => {
    const calls: Array<{ url: string; body: Record<string, any> | null }> = [];
    const status: { jobs: Array<Record<string, unknown>>; runs: Array<Record<string, unknown>> } = { jobs: [], runs: [] };
    const fetch = (url: string, init: { method: string; body?: string }) => {
      const bodyContent = init.body ? (JSON.parse(init.body) as Record<string, any>) : null;
      calls.push({ url, body: bodyContent });
      const j = url === "/api/agent/run" ? { run: { id: bodyContent!["type"] === "test" ? "LT" : "LA", type: bodyContent!["type"], status: "running" }, jobs: [] } : url === "/api/agent" ? status : {};
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(j) });
    };
    const local = new Map<string, string>();
    const v = mount({ agent: true, fetch, local });
    registerLocal(v.P);
    const notices: string[] = [];
    v.P.listen((ev) => notices.push(ev));
    await wait();
    v.P.add("test", "case");
    v.P.add("assign", "a");
    let p = v.panel();
    expect(p).toContain('<select id="request-model">');
    // By type and in total: 2 rules at 0.40 and 1 file at 0.10.
    expect(p).toContain("Estimated cost: ≈ US$ 0.80 <small>(approx., with Opus)</small>");
    expect(p).toContain("Estimated cost: ≈ US$ 0.10 <small>(approx., with Opus)</small>");
    expect(p).toContain("<b>Total: 3 items</b><span>Estimated cost: ≈ US$ 0.90</span>");
    expect(p).toContain('data-action="request-all">Request all (3)</button>');
    // A model without an estimate says so, and the total warns that something is missing.
    v.change("request-model", "other");
    expect(v.saved().chosen).toEqual({ provider: "claude-code", model: "other" });
    expect(notices).toContain("chosen");
    expect(v.panel()).toContain("no estimate for this model");
    expect(v.panel()).toContain(" (plus what has no estimate)");
    v.change("request-model", "opus");

    v.touch({ "data-action": "request-all" });
    status.runs = [{ id: "LT", type: "test", status: "running" }, { id: "LA", type: "assign", status: "running" }];
    status.jobs = [
      { id: "t1", run: "LT", repo: "repo-web", batch: { n: 1, of: 1 }, status: "running", steps: ["Corre los tests"], rules: ["r1", "r2"] },
      { id: "a1", run: "LA", repo: "repo-web", batch: { n: 1, of: 1 }, status: "running", steps: [], files: ["web|repo-web:src/a.ts"] },
    ];
    await wait();
    const runsLocal = calls.filter((x) => x.url === "/api/agent/run").map((x) => x.body);
    expect(runsLocal).toEqual([
      { type: "test", rules: [{ rule: "r1" }, { rule: "r2" }], provider: "claude-code", model: "opus", parallel: 4 },
      { type: "assign", files: [{ file: "repo-web:src/a.ts" }], provider: "claude-code", model: "opus", parallel: 4 },
    ]);
    p = v.panel();
    expect(p).toContain('<section class="sp-run" data-type="test"><div class="sp-heading"><h3>Pidiendo 2 reglas</h3>');
    expect(p).toContain("<h3>Asociando 1</h3>");
    expect(p).toContain("Corre los tests");
    // On sending, the panel moves by itself to "Working": what goes in a run is seen there, without "Remove", and does not add to the button.
    expect(p).toContain('<div class="rq-stage" data-stage="working">');
    expect(v.saved().stage).toBe("working");
    expect(p).toContain('<p class="rq-status na">The agent is working on it…</p>');
    expect(p).not.toMatch(/data-action="remove" data-type="test"/);
    expect(p).toContain('data-k="working">Working <span class="rq-num">3</span>');
    expect(p).toContain('data-k="request">To request <span class="rq-num">0</span>');
    expect(agentCount(v.tray())).toBe("1");
    expect(v.tray()).toContain('<span class="rq-live"');
    // With the two runs in progress, another is not sent.
    v.touch({ "data-action": "stage", "data-k": "request" });
    expect(v.panel()).toContain("Nothing to request");
    expect(v.panel()).toContain('data-action="stage" data-k="working">See what\'s running</button>');
    v.touch({ "data-action": "stage", "data-k": "working" });

    // They finish with the panel closed: r1 was resolved, r2 did not come back; the file was assigned. Each item carries its outcome.
    v.touch({ "data-action": "close-panel" });
    const r = (rule: string, how: string, tests: number, o: object = {}) => ({ brain: "web", feature: "feat", featureName: "Pagos", rule, text: `Rule <${rule}>`, how, tests, ...o });
    status.runs = [{ id: "LT", type: "test", status: "finished", changed: [r("r1", "tests", 2, { first: true, case: { id: "pay", name: "Pagar" } }), r("n", "new", 1), r("more", "tests", 1)], tests: { why: "node" } }, { id: "LA", type: "assign", status: "finished" }];
    status.jobs = [
      { ...status.jobs[0], status: "finished", costUsd: 0.5, result: "Listo.", outcomes: [{ item: "r1", resolved: true, change: { result: "a", tests: ["repo-web:src/pay/a.test.ts::r1"] } }, { item: "r2", resolved: false, reason: { code: "no_response", agent: "Needs a database", detail: "the agent did not return a valid outcome for this rule" } }] },
      { ...status.jobs[1], status: "finished", outcomes: [{ item: "web|repo-web:src/a.ts", resolved: true, change: { assigned: true } }] },
    ];
    v.touch({ "data-action": "cancel-run", "data-k": "LT" });
    await wait();
    expect(calls.find((x) => x.url === "/api/agent/run/cancel")!.body).toEqual({ id: "LT" });
    p = v.panel();
    // It left nothing new to review: it stays on "Working", which shows how each item ended.
    expect(v.saved().stage).toBe("working");
    expect(p).toContain("Finished · Tests");
    for (const t of ["What changed", "1 new rule · 1 rule that had no test has one now · 4 tests linked", "One more test", '<a href="#/c/feat%7Cpay">Pagos › Pagar</a>', '<a href="#/f/web%2Ffeat">Pagos</a>', "Has a test now", "The new tests were not run by themselves: the Node the project asks for is not installed"]) expect(p, t).toContain(t);
    expect(p).not.toContain("Rule <r1>");
    expect(p).toContain("Actual cost: US$ 0.50");
    // Everything in the runs leaves the list and stays with its outcome (dec. 235), the same for both types.
    expect(v.P.items("test")).toEqual([]);
    expect(v.P.items("assign")).toEqual([]);
    expect(notices).toContain("jobs");
    expect(notices).toContain("list");
    expect(p).toContain("<span>1 resolved · 1 could not be resolved · listo.</span>");
    expect(p).toContain("<small>1 resolved · 1 could not be resolved</small>");
    expect(p).toContain('<h5>What the agent answered</h5><p class="sp-result">Listo.</p>');
    expect(p).toContain('<p class="rq-status no">✕ It could not resolve it: the agent didn\'t return a valid result. The agent says: «Needs a database» <small>(the agent did not return a valid outcome for this rule)</small></p>');
    expect(p).toContain('<button type="button" class="button small rq-again" data-action="other-time" data-type="test" data-k="web/feat|r2" title="Request again" aria-label="Request again"><svg');
    expect(p).toContain('<p class="rq-status ok">✔ Resolved by the agent · new test <code>repo-web:src/pay/a.test.ts::r1</code></p>');
    expect(p).toContain('<p class="rq-status ok">✔ Resolved by the agent · file assigned</p>');
    expect(p).not.toContain("Reload to see the changes");
    // The same mark next to each "Request" button: resolved, or not (and the button says "Request again").
    expect(v.P.button({ type: "test", k: "r1", et: "Request" })).toContain('>Request</button><span class="rq-mark ok" title="Resolved by the agent: new test repo-web:src/pay/a.test.ts::r1">✔ Resolved by the agent · new test <code>a.test.ts::r1</code></span>');
    expect(v.P.button({ type: "test", k: "case", et: "Request both" })).toContain('>Request again</button><span class="rq-mark no" title="the agent didn&#39;t return a valid result. The agent says: «Needs a database» (the agent did not return a valid outcome for this rule)">✕ It could not resolve it</span>');
    expect(v.P.button({ type: "assign", k: "a", et: "Request" })).toContain("✔ Resolved by the agent · file assigned");
    // The "Agent" button announces it finished (with the panel closed) until the panel is opened.
    expect(v.tray()).toContain('<span class="rq-notice"');
    expect(v.tray()).toContain(">finished</span>");
    v.touch({ "data-action": "panel" });
    v.touch({ "data-action": "panel" });
    expect(v.tray()).not.toContain("rq-notice");
    // "Request again" adds it back, with its mark gone.
    v.touch({ "data-action": "other-time", "data-type": "test", "data-k": "web/feat|r2" });
    expect(v.P.items("test").map((x) => x.k)).toEqual(["web/feat|r2"]);
    expect(v.P.button({ type: "test", k: "case", et: "Request both" })).not.toContain("rq-mark");
    v.touch({ "data-action": "stage", "data-k": "request" });
    expect(v.panel()).toContain('data-action="request-all">Request all (1)</button>');
    v.touch({ "data-action": "stage", "data-k": "working" });
    // Closing a summary hides it (and is remembered), along with that run's outcomes.
    v.touch({ "data-action": "close-run", "data-k": "LT" });
    expect(v.P.button({ type: "test", k: "r1", et: "Request" })).not.toContain("rq-mark");
    expect(v.P.button({ type: "assign", k: "a", et: "Request" })).toContain("rq-mark ok");
    expect(v.panel()).not.toContain('data-type="test"><div class="sp-heading"><h3>Finished');
    expect(v.saved().hidden).toEqual(["LT"]);
    // A run cleans the list only once: if r1 is requested again, it stays.
    v.P.add("test", "r1");
    v.P.add("test", "r1");
    v.P.add("test", "r1");
    await wait();
    expect(v.P.this("test", "web/feat|r1")).toBe(true);

    // Real test: a cancelled run reports no cost (it does not show "US$ 0" as if nothing had been spent), and what is in
    // progress goes above the finished summaries, so that "Cancel all" does not end up out of view.
    status.runs = [{ id: "LT3", type: "test", status: "finished" }, { id: "LA2", type: "assign", status: "running" }];
    status.jobs = [
      { id: "t3", run: "LT3", repo: "repo-web", batch: { n: 1, of: 1 }, status: "cancelled", steps: [], rules: ["r9"], outcomes: [{ item: "r9", resolved: false, reason: { code: "cancelled" } }] },
      { id: "a2", run: "LA2", repo: "repo-web", batch: { n: 1, of: 1 }, status: "running", steps: [], files: ["web|repo-web:src/b.ts"] },
    ];
    v.P.update();
    await wait();
    v.touch({ "data-action": "stage", "data-k": "working" });
    p = v.panel();
    const inProgress = p.indexOf('<section class="sp-run" data-type="assign">'), finished = p.indexOf('<section class="sp-run" data-type="test">');
    expect(inProgress).toBeGreaterThanOrEqual(0);
    expect(finished).toBeGreaterThan(inProgress);
    expect(p).toContain('<small class="rq-none-cost"> (without the canceled batches: the agent reports no cost for them)</small>');
  });

  it("how many batches work at the same time in each repo is chosen, remembered and sent; one that waits says for what", async () => {
    const bodies: Array<Record<string, any>> = [], status: { jobs: unknown[]; runs: unknown[] } = { jobs: [], runs: [] }, local = new Map<string, string>();
    const fetch = (url: string, init: { method: string; body?: string }) => {
      if (url === "/api/agent/run") bodies.push(JSON.parse(init.body!) as Record<string, any>);
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(url === "/api/agent/run" ? { run: { id: "LT", type: "test", status: "running", parallel: 2 }, jobs: [] } : url === "/api/agent" ? status : {}) });
    };
    const v = mount({ agent: true, fetch, local });
    registerLocal(v.P);
    await wait();
    v.P.add("test", "r1");
    expect(v.panel()).not.toContain("request-parallel");
    v.P.add("test", "many");
    expect(v.panel()).toContain('<option value="4" selected>4</option>');
    v.change("request-parallel", "2");
    const again = mount({ agent: true, fetch, local });
    registerLocal(again.P);
    await wait();
    again.P.update();
    expect(again.panel()).toContain('<option value="2" selected>2</option>');
    const batch = (n: number, status: string, more = {}) => ({ id: `t${n}`, run: "LT", repo: "repo-web", batch: { n, of: 4 }, status, steps: [], rules: [`m${n}`], ...more });
    status.runs = [{ id: "LT", type: "test", status: "running", parallel: 2 }];
    status.jobs = [batch(1, "running"), batch(2, "queued", { waits: { batch: 1 } }), batch(3, "queued"), batch(4, "queued", { waits: {} })];
    again.touch({ "data-action": "request-all" });
    await wait();
    expect(bodies[0]!["parallel"]).toBe(2);
    const p = again.panel();
    expect(p).toContain("It touches the same as batch 1: it waits for it to finish.");
    expect(p).toContain("Waits for one of the 2 that work at the same time to finish.");
    expect(p).toContain("It touches the same as another request that is running");
  });

  it("a run that finishes and leaves something new to review moves the panel to \"To review\" (and it is remembered on reload)", async () => {
    const status: { jobs: Array<Record<string, unknown>>; runs: Array<Record<string, unknown>> } = { jobs: [], runs: [] };
    const fetch = (url: string, init: { body?: string }) => {
      const bodyContent = init.body ? (JSON.parse(init.body) as Record<string, any>) : null;
      const j = url === "/api/agent/run" ? { run: { id: "LT", type: bodyContent!["type"], status: "running" }, jobs: [] } : url === "/api/agent" ? status : {};
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(j) });
    };
    const local = new Map<string, string>();
    const v = mount({ agent: true, fetch, local });
    registerLocal(v.P);
    await wait();
    v.P.add("test", "r1");
    status.runs = [{ id: "LT", type: "test", status: "running" }];
    status.jobs = [{ id: "t1", run: "LT", repo: "repo-web", batch: { n: 1, of: 1 }, status: "running", rules: ["r1"] }];
    v.touch({ "data-action": "request-all" });
    await wait();
    expect(v.saved().stage).toBe("working");
    // It finishes; while the screen reads its own again, the panel waits (it does not decide with the old number).
    REVIEW.loading = true;
    status.runs = [{ id: "LT", type: "test", status: "finished" }];
    status.jobs = [{ ...status.jobs[0], status: "finished", outcomes: [{ item: "r1", resolved: true, change: { result: "c" } }] }];
    (v.P as unknown as { update(): void }).update();
    await wait();
    expect(v.saved().stage).toBe("working");
    // It already read: there is one more rule to decide.
    REVIEW.n = 2; REVIEW.loading = false;
    (v.P as unknown as { paint(): void }).paint();
    await wait();
    expect(v.saved().stage).toBe("review");
    expect(v.panel()).toContain('<div class="rq-stage" data-stage="review">');
    expect(agentCount(v.tray())).toBe("2");
    // With the panel open, the stage that changed by itself already shows it: the button does not add the "finished" notice.
    expect(v.tray()).not.toContain("rq-notice");
    // The open stage is remembered.
    const other = mount({ local });
    registerLocal(other.P);
    expect(other.panel()).toContain('<div class="rq-stage" data-stage="review">');
  });

  it("the .md carries each type; with a single type, its file", async () => {
    const v = mount();
    registerLocal(v.P);
    v.P.add("assign", "a");
    v.touch({ "data-action": "download-list" });
    expect(v.downloaded[0]!.name).toBe("requested-files.md");
    v.P.add("test", "r1");
    v.touch({ "data-action": "download-list" });
    expect(v.downloaded[1]!.name).toBe("flowbrain-request.md");
    expect(await v.downloaded[1]!.text()).toBe("# Tests\n- r1\n\n---\n\n# Files\n- repo-web:src/a.ts\n");
  });
});

describe("the agents found on the machine", () => {
  const open = (found: Record<string, unknown>, local = new Map([["flowbrain.request", JSON.stringify({ items: [rule("r1")], panel: true, chosen: { provider: "x", model: "" } })]])) => {
    const v = mount({ agent: true, found, local });
    registerLocal(v.P);
    v.touch({ "data-action": "stage", "data-k": "request" });
    return v.panel();
  };
  it("models of several houses go grouped, with the usual one chosen; with limits of its own nothing is warned", () => {
    const p = open({ providers: [{ id: "x", name: "OpenCode", limits: "own", models: [{ id: "a/1", name: "One", group: "House A" }, { id: "b/2", name: "Two", group: "House B", default: true }] }] });
    expect(p).toContain('<optgroup label="House A"><option value="a/1">One</option></optgroup><optgroup label="House B"><option value="b/2" selected>Two (default)</option></optgroup>');
    expect(p).toContain("no estimate for this model");
    expect(p).not.toContain("no limits of its own");
  });
  it("one that does not say its models has no model to choose, and one without limits says so", () => {
    const p = open({ providers: [{ id: "x", name: "Copilot", limits: "asked", models: [] }] });
    expect(p).not.toContain("request-model");
    expect(p).toContain("Copilot has no limits of its own that FlowBrain can set");
  });
  it("what is installed and cannot be offered says why, escaped", () => {
    const p = open({ notes: [{ why: "bridge", name: "Codex", detail: "npm install -g <x>" }, { why: "silent", name: "goose", detail: "did not answer" }] });
    expect(p).toContain("needs one more piece to receive requests: <code>npm install -g &#60;x&#62;</code>");
    expect(p).toContain("<b>goose</b> is installed, but can't be used: did not answer");
  });
});

describe("a finished batch reads as a conversation (dec. 413)", () => {
  const RESULT = "`a.ts` went from 78 to **100/100**.\n\n| Line | Action |\n| --- | --- |\n| L45 | create |\n\n```flowbrain-explained\n[{ \"ref\": \"r1\", \"what\": \"It saves <b>\" }]\n```\n";
  const job = (o: Record<string, unknown> = {}) => ({ id: "t1", run: "LT", type: "test", status: "finished", repo: "repo-web", provider: "claude-code", batch: { n: 1, of: 1 }, rules: ["r1"], request: "Do **this**", result: RESULT, steps: ["I look first.", "Reads src/a.ts", "Runs: npx vitest <x>", "Not allowed: Runs: git push", "`a.ts` went from 78 to **100/100**. | Line…"], changes: [{ repo: "repos/web", files: ["src/a.ts"] }], outcomes: [{ item: "r1", resolved: true }], ...o });
  const show = async (jobs: unknown[], lang?: "es") => {
    const local = new Map([["flowbrain.request", JSON.stringify({ items: [rule("r1")], panel: true, stage: "working" })]]);
    const v = mount({ agent: true, local, ...(lang ? { lang } : {}), fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({ jobs, runs: [{ id: "LT", type: "test", status: "finished" }] }) }) });
    registerLocal(v.P); v.P.update();
    await new Promise((r) => setTimeout(r, 5));
    return v.panel();
  };
  const markdown = {} as { viewerMarkdown?: unknown };
  new Function("window", MARKDOWN_JS)(markdown);

  it("shows what was asked, the answer without the blocks meant for FlowBrain, each step in words and what changed", async () => {
    const p = await show([job()], "es");
    expect(p).toMatch(/<h5>Lo que pediste<\/h5><ul class="rq-asked"><li><p>La regla r1<\/p><\/li><\/ul><details class="tf" data-fold="t1:request"><summary>El pedido completo, como lo recibió el agente \(en inglés\)<\/summary>/);
    expect(p).toContain("<h5>Lo que respondió Claude Code</h5>");
    expect(p).not.toContain("flowbrain-explained");
    expect(p).toContain('Cómo lo hizo, paso a paso <span class="chip">4</span>');
    expect(p).toContain('<li class="rq-thought">I look first.</li><li><b>Leyó</b> <code>src/a.ts</code></li><li><b>Corrió</b> <code>npx vitest &#60;x&#62;</code></li><li><b>No se le permitió</b> <b>Corrió</b> <code>git push</code></li>');
    expect(p).toContain("<b>repos/web</b>: <code>src/a.ts</code>");
  });

  it("a block that cannot be read, or that nobody shows, stays; with several batches the answers start closed", async () => {
    expect(await show([job({ result: "Hi\n```flowbrain-pending\n[oops\n```" })])).toContain("flowbrain-pending");
    expect(await show([job({ outcomes: undefined })])).toContain("flowbrain-explained");
    const two = await show([job({ batch: { n: 1, of: 2 } }), job({ id: "t2", batch: { n: 2, of: 2 }, earlierSteps: 40 })]);
    expect(two).toContain('<details class="tf" data-fold="t1:answer"><summary>What Claude Code answered</summary>');
    expect(two).toContain('<span class="chip">44</span>');
    expect(two).toContain("The first 40 are not kept: these are the last 4.");
  });

  it("the answer is drawn as Markdown", async () => {
    const window = { viewerBrain: { esc: String }, FLOWBRAIN_EDITING: { token: "t", agent: { unavailable: null, providers: [] } }, viewerMarkdown: markdown.viewerMarkdown, requestBrain: null as unknown as { answer(t: unknown): string } };
    new Function("window", "document", "localStorage", "fetch", REQUEST_JS)(window, { getElementById: () => null }, { getItem: () => null, setItem() {} }, () => new Promise(() => {}));
    const h = window.requestBrain.answer(job());
    expect(h).toContain("<p><code>a.ts</code> went from 78 to <strong>100/100</strong>.</p>");
    expect(h).toContain("<table><thead><tr><th>Line</th>");
    expect(h).not.toContain("flowbrain-explained");
  });
});

describe("context for what is to be requested (dec. 414)", () => {
  it("each item can carry one, it is optional, and it goes to the server, to the .md and to what was asked", async () => {
    const calls: Array<{ url: string; body: { rules?: unknown; files?: unknown } }> = [];
    let answer: { jobs: unknown[]; runs: unknown[] } = { jobs: [], runs: [] };
    const v = mount({ agent: true, fetch: (url, init) => { if (init.body) calls.push({ url, body: JSON.parse(init.body) as never }); return Promise.resolve({ ok: true, json: () => Promise.resolve(url === "/api/agent/run" ? { run: { id: "LA", type: "assign", status: "running" }, jobs: [] } : answer) }); } });
    registerLocal(v.P);
    v.P.add("assign", "a"); v.P.add("assign", "folder");
    expect(v.panel()).toContain("<summary>Add context (optional)</summary>");
    const [a] = v.P.items("assign").map((x) => x.k);
    v.write("assign", a!, "Used by <another>\n team ");
    expect((v.saved().items as Array<{ context?: string }>)[0]!.context).toBe("Used by <another>\n team ");
    v.touch({ "data-action": "download-list" });
    const md = await v.downloaded[0]!.text();
    expect(md).toContain("What the person added to some of them:\n");
    expect(md.trimEnd().endsWith(": Used by <another> team")).toBe(true);
    v.touch({ "data-action": "request-all" });
    await new Promise((r) => setTimeout(r, 5));
    const sent = calls.find((x) => x.url === "/api/agent/run")!.body.files as Array<{ context?: string }>;
    expect(sent.map((x) => x.context)).toEqual(["Used by <another>\n team", ...sent.slice(1).map(() => undefined)]);
    const now = Date.now();
    answer = { runs: [{ id: "LA", type: "assign", status: "finished", created: now }], jobs: [{ id: "t", run: "LA", repo: "repo-web", batch: { n: 1, of: 1 }, status: "finished", steps: [], result: "ok", files: [a], outcomes: [{ item: a, resolved: true }] }] };
    v.P.update();
    await new Promise((r) => setTimeout(r, 5));
    expect(v.panel()).toContain('<p class="rq-added"><b>You added: </b>Used by &#60;another&#62;\n team </p>');
    expect(v.panel()).toMatch(/<small class="rq-when">Requested: Today \d\d:\d\d<\/small>/);
    // Deleting it leaves the item as if it had never had one.
    v.write("assign", v.P.items("assign")[0]!.k, "x"); v.write("assign", v.P.items("assign")[0]!.k, "  ");
    expect(v.P.items("assign")[0]).not.toHaveProperty("context");
  });
});

describe("the history of the requests (dec. 415)", () => {
  const LINE = { id: "a1b2c3d4e5f6", type: "assign", label: "x", brains: ["web"], created: Date.now(), finished: Date.now(), status: "finished", resolved: 1, total: 1, asked: ["repo-web:src/a.ts"], files: [{ path: "src/a.ts", own: true }, { path: "gen.json", own: false }], commits: 1 };
  const WHOLE = { ...LINE, request: "Assign it", result: "Done", steps: ["Reads src/a.ts"], changes: [], provider: "claude-code", costUsd: 0.5, compared: true, asked: [{ name: "repo-web:src/a.ts", context: "careful" }], outcomes: [{ item: {}, resolved: true, change: { assigned: true } }],
    touched: [{ path: "src/a.ts", state: "edited", own: true, patch: "--- a/x\n+++ b/x\n@@ -1,2 +7,2 @@ f\n--- <old>\n+new\n" }, { path: "gen.json", state: "added", own: false, without: "long" }], commits: [{ hash: "0123456789abcdef", author: "Ana", subject: "Oh <no>", repo: "web" }] };
  const open = async (entries: unknown[], whole: unknown = WHOLE) => {
    const v = mount({ agent: true, fetch: (url) => Promise.resolve({ ok: true, json: () => Promise.resolve(url.startsWith("/api/agent/history/entry") ? whole : url === "/api/agent/history" ? { kept: true, entries } : { jobs: [], runs: [] }) }) });
    registerLocal(v.P);
    await new Promise((r) => setTimeout(r, 5));
    v.touch({ "data-action": "stage", "data-k": "history" });
    await new Promise((r) => setTimeout(r, 5));
    return v;
  };

  it("lists them by day, and one opens with its conversation, its diff and its commits", async () => {
    const v = await open([LINE]);
    expect(v.panel()).toContain('data-k="history">History <span class="rq-num">1</span>');
    expect(v.panel()).toContain('<h3 class="rq-day">Today</h3>');
    expect(v.panel()).toContain("1 resolved · 0 could not be resolved · 1 file edited · 1 commit</small>");
    v.touch({ "data-action": "history", "data-k": LINE.id });
    await new Promise((r) => setTimeout(r, 5));
    const p = v.panel();
    expect(p).toContain("<b>You added: </b>careful");
    expect(p).toContain("<h5>What Claude Code answered</h5>");
    expect(p).toContain('<span class="dr-l dr-cut">⋯ L7 f</span><span class="dr-l dr-minus">--- &#60;old&#62;</span><span class="dr-l dr-more">+new</span></pre>');
    expect(p).toContain("Also changed meanwhile");
    expect(p).toContain("Its diff is too long to show here");
    expect(p).toContain("<li><code>012345678</code> Oh &#60;no&#62; <small>Ana · web</small></li>");
    expect(p).toContain("✔ Resolved by the agent · file assigned");
  });

  it("what a request changed waits for a person: it is accepted, or discarded after a second yes, and an error says what to do", async () => {
    const line = { ...LINE, review: "pending" }, own = { path: "src/a.test.ts", state: "added", own: true, patch: "@@ -0,0 +1 @@\n+x\n", undo: { top: "/x", head: "h" } };
    const whole = { ...WHOLE, touched: [own, { ...own, path: "src/b.ts", state: "edited" }], commits: [], review: { state: "pending" } }, sent: unknown[] = [];
    let fails = true;
    const v = mount({ agent: true, fetch: (url, init) => {
      if (url === "/api/agent/history/decide") {
        const b = JSON.parse(String((init as { body?: string }).body)) as { state: string }; sent.push(b);
        return Promise.resolve(fails && b.state === "discarded" ? { ok: false, status: 400, json: () => Promise.resolve({ error: "changed again since that request: src/b.ts" }) } : { ok: true, json: () => Promise.resolve({ entry: { ...whole, review: { state: b.state } } }) });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve(url.startsWith("/api/agent/history/entry") ? whole : url === "/api/agent/history" ? { kept: true, entries: [{ ...line }] } : { jobs: [], runs: [] }) });
    } });
    registerLocal(v.P);
    const tick = () => new Promise((r) => setTimeout(r, 10));
    await tick();
    // The button says it without opening anything.
    expect(v.tray()).toContain("2 to review");
    v.touch({ "data-action": "history", "data-k": LINE.id }); await tick();
    v.touch({ "data-action": "stage", "data-k": "review" }); await tick();
    expect(v.panel()).toContain("What the agent changed");
    expect(v.panel()).toContain("Does it stay?");
    v.touch({ "data-action": "decide-sure", "data-k": LINE.id });
    expect(v.panel()).toContain("deletes 1 new file and undoes what it changed in 1 file");
    expect(sent).toEqual([]);
    v.touch({ "data-action": "decide-discard", "data-k": LINE.id }); await tick();
    expect(v.panel()).toContain("changed again since that request: src/b.ts. Nothing was touched");
    fails = false;
    v.touch({ "data-action": "decide-accept", "data-k": LINE.id }); await tick();
    expect(sent).toEqual([{ id: LINE.id, state: "discarded" }, { id: LINE.id, state: "accepted" }]);
    expect(v.tray()).toContain("1 to review");
    // It stays there to be committed.
    expect(v.panel()).toContain("Accepted, not committed from here");
    expect(v.panel()).toContain('data-action="commit-ask"');
    v.touch({ "data-action": "stage", "data-k": "history" }); await tick();
    expect(v.panel()).toContain("You accepted it");
  });

  it("an accepted request is committed after seeing what goes, where, and with which message", async () => {
    const own = { path: "src/a.test.ts", state: "added", own: true, patch: "@@ -0,0 +1 @@\n+x\n", undo: { top: "/x", head: "h" } }, sent: unknown[] = [];
    const whole = { ...WHOLE, touched: [own], commits: [], review: { state: "accepted" } };
    let error = "it was made over changes that are not committed yet: src/a.test.ts";
    const v = mount({ agent: true, fetch: (url, init) => {
      if (url === "/api/agent/history/commit") {
        const b = JSON.parse(String((init as { body?: string }).body)) as { message?: string }; sent.push(b);
        if (error) return Promise.resolve({ ok: false, status: 400, json: () => Promise.resolve({ error }) });
        return Promise.resolve({ ok: true, json: () => Promise.resolve(b.message === undefined ? { plan: { to: "feat/flowbrain-dev", repos: [{ repo: "shop", branch: "main", files: ["src/a.test.ts"] }], left: ["x.env"], message: "test: <pay>" } } : { entry: { ...whole, review: { state: "accepted", commits: [{ repo: "shop", branch: "main", hash: "0123456789abcdef" }] } } }) });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve(url.startsWith("/api/agent/history/entry") ? whole : url === "/api/agent/history" ? { kept: true, entries: [{ ...LINE, review: "accepted" }] } : { jobs: [], runs: [] }) });
    } });
    registerLocal(v.P);
    const tick = () => new Promise((r) => setTimeout(r, 10));
    v.touch({ "data-action": "history", "data-k": LINE.id }); await tick();
    v.touch({ "data-action": "commit-ask", "data-k": LINE.id }); await tick();
    expect(v.panel()).toContain("Use «Commit everything accepted»");
    error = "";
    v.touch({ "data-action": "commit-ask", "data-k": LINE.id }); await tick();
    for (const t of ["<code>src/a.test.ts</code>", 'value="feat/flowbrain-dev"', "You are on <code>main</code>", "<code>x.env</code>", "test: &#60;pay&#62;", "Nothing is pushed"]) expect(v.panel()).toContain(t);
    expect(sent.every((x) => (x as { message?: string }).message === undefined)).toBe(true);
    v.touch({ "data-action": "commit-yes", "data-k": LINE.id }); await tick();
    expect(sent.at(-1)).toEqual({ id: LINE.id, message: "test: <pay>", to: "feat/flowbrain-dev" });
    expect(v.panel()).toContain("<code>012345678</code> shop · main");
    expect(v.panel()).not.toContain('data-action="decide-sure"');
  });

  it("all that finished is accepted at once after a second yes, and committed together after seeing what goes and what stays out", async () => {
    const id = (n: number) => `${n}`.repeat(12), sent: Array<Record<string, unknown>> = [];
    const lines = [1, 2, 3].map((n) => ({ ...LINE, id: id(n), review: "pending", status: n === 3 ? "cancelled" : "finished", files: [{ path: `src/${n}.test.ts`, own: true }] }));
    let error = "";
    const v = mount({ agent: true, fetch: (url, init) => {
      if (url !== "/api/agent/history/all") return Promise.resolve({ ok: true, json: () => Promise.resolve(url === "/api/agent/history" ? { kept: true, entries: lines.map((x) => ({ ...x })) } : { jobs: [], runs: [] }) });
      const b = JSON.parse(String((init as { body?: string }).body)) as { ids?: string[]; message?: string }; sent.push(b);
      if (error) return Promise.resolve({ ok: false, status: 400, json: () => Promise.resolve({ error }) });
      const of = (ids: string[], review: object) => ids.map((x) => ({ ...WHOLE, id: x, touched: [], commits: [], review }));
      return Promise.resolve({ ok: true, json: () => Promise.resolve(!b.ids ? { plan: { to: "main", requests: [id(1), id(2)], repos: [{ repo: "shop", branch: "main", files: ["src/1.test.ts", "src/2.test.ts"] }], whole: ["src/2.test.ts"], rest: ["src/<mine>.ts"], hand: [], left: [], message: "test: 2 rules" } }
        : { entries: of(b.ids, b.message ? { state: "accepted", commits: [{ repo: "shop", branch: "main", hash: "0123456789" }] } : { state: "accepted" }) }) });
    } });
    registerLocal(v.P);
    const tick = () => new Promise((r) => setTimeout(r, 10)), touch = async (a: string, k = "all") => { v.touch({ "data-action": a, "data-k": k }); await tick(); };
    await touch("stage", "review");
    expect(v.panel()).toContain("Accept the 2");
    await touch("all-sure");
    for (const t of ["2 requests without opening them one by one: 2 files", "1 that was cut short stays"]) expect(v.panel()).toContain(t);
    expect(sent).toEqual([]);
    await touch("all-accept");
    expect(sent).toEqual([{ ids: [id(1), id(2)] }]);
    expect(v.tray()).toContain("2 to review");
    await touch("all-plan");
    for (const t of ["2 accepted requests", "the shared branch", "they go whole", "src/&#60;mine&#62;.ts", "commit that first", "test: 2 rules"]) expect(v.panel(), t).toContain(t);
    error = "these files also have what a request you have not decided on changed: src/2.test.ts";
    await touch("all-commit");
    expect(v.panel()).toContain("Accept it or discard it first");
    error = "";
    await touch("all-commit");
    expect(sent.at(-1)).toEqual({ ids: [id(1), id(2)], message: "test: 2 rules", to: "main" });
    expect(v.panel()).not.toContain("Commit everything accepted");
  });

  it("says when there is nothing yet, when it was cut short and when nothing changed", async () => {
    expect((await open([])).panel()).toContain("Nothing yet. From now on");
    const v = await open([{ ...LINE, status: "interrupted", finished: undefined }], { ...WHOLE, status: "interrupted", compared: false, touched: [], commits: [], outcomes: undefined });
    v.touch({ "data-action": "history", "data-k": LINE.id });
    await new Promise((r) => setTimeout(r, 5));
    expect(v.panel()).toContain("Cut short");
    expect(v.panel()).toContain("The app closed before it ended");
    const same = await open([LINE], { ...WHOLE, touched: [], commits: [] });
    same.touch({ "data-action": "history", "data-k": LINE.id });
    await new Promise((r) => setTimeout(r, 5));
    expect(same.panel()).toContain("No file changed.");
    expect(same.panel()).toContain("No commits: what changed was left for you to review.");
  });
});
