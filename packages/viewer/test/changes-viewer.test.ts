import { describe, expect, it, vi } from "vitest";
import { CHANGES_CSS } from "../src/viewer-changes-css.js";
import { CHANGES_MAP_JS } from "../src/viewer-changes-map.js";
import { CHANGES_JS } from "../src/viewer-changes.js";
import { CHANGES_TEXTS_JS } from "../src/viewer-changes-texts.js";
import { BLOCKS_JS } from "../src/viewer-blocks.js";
import { MARKDOWN_JS } from "../src/viewer-markdown.js";
import { viewerPage } from "../src/viewer.js";

/**
 * The Changes screens (`#/changes` and `#/change/<id>/<tab>`) over a minimal DOM and a fake server: the list with its
 * filters and its polling, the detail with the analysis in progress and done, each tab, and the way everything that comes
 * from outside is escaped. Same approach as the Drafts screen.
 */
type Listener = (ev: { target: Record<string, unknown> }) => void;
interface Call { url: string; method: string; body: Record<string, unknown> | null; token: string | null }

// Always the same afternoon: past midnight, what was changed two hours ago is not of today.
vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 5, 17, 16, 0) });
const NOW = Date.now();
// What is dated some minutes ago is from yesterday when the suite runs just after midnight.
const DAY = new Date(NOW - 10 * 60_000).toDateString() === new Date(NOW).toDateString() ? "hoy" : "ayer";
const iso = (minutesAgo: number) => new Date(NOW - minutesAgo * 60000).toISOString();
const ID = "tienda-api~pr~84";
const check = (id: string, state: string, data: Record<string, unknown> = {}, why?: string) => ({ id, state, data, ...(why ? { why } : {}) });
const CHECKS_ANALYSIS = [check("existing", "met", { total: 0, pending: 0, first: 0, broken: 0 }), check("tests", "met", { passed: 6, failed: 0, skipped: 0 }), check("rules", "unmet", { missing: 3, total: 8 }), check("coverage", "unmet", { percent: 61, minimum: 80, covered: 22, total: 36 })];
const CHECKS_OWN = [check("ci", "met"), check("conflicts", "met")];
const change = (o: Record<string, unknown> = {}) => ({
  id: ID, kind: "pr", kinds: ["pr", "worktree"], repo: "tienda-api", repoName: "tienda-api", provider: "github", number: 84, title: "Pausar y reanudar una suscripción",
  description: "Primera línea\nSegunda <b>línea</b> & más", url: "https://github.com/o/r/pull/84", draft: false, branch: "feat/pausar", base: "main", head: "abc1234def5678",
  author: "Ana Ruiz", updated: iso(120), commits: 4, ci: { state: "passed", passed: 5, total: 5, pending: [] }, reviewers: [{ name: "Leo Paz", state: "approved" }, { name: "Mora Gil", state: "pending" }],
  state: "problems", checks: [...CHECKS_OWN, ...CHECKS_ANALYSIS], analysis: "done", worktree: null, ahead: null, unpublished: false, ...o,
});
const branch = (o: Record<string, unknown> = {}) => change({ id: "tienda-web~branch~feat/filtro", kind: "branch", kinds: ["branch"], repo: "tienda-web", repoName: "tienda-web", provider: "bitbucket", number: null, title: "feat/filtro", description: null, url: null, branch: "feat/filtro", head: "f00", author: "Ana Ruiz", updated: iso(30), commits: null, ci: { state: "none", passed: 0, total: 0, pending: [] }, reviewers: [], state: "none", checks: [], analysis: "none", unpublished: true, ahead: 3, ...o });
const repo = (o: Record<string, unknown> = {}) => ({
  id: "tienda/tienda-api", name: "tienda-api", brains: ["tienda"], path: "/home/x/tienda-api", provider: "github", url: "https://github.com/o/r", branch: "fix/reintento", defaultBranch: "main", dirty: 2, sync: { ahead: 2, behind: 0 },
  worktrees: [{ path: "/home/x/tienda-api", branch: "fix/reintento", head: "a1", dirty: 3, main: true }, { path: "/home/x/wt/x", branch: null, head: "4f1c2ab9", dirty: 0, main: false }], counts: { prs: 1, branches: 3, worktrees: 2, merged: 4 }, prsError: null, ...o,
});
const LIST = (o: Record<string, unknown> = {}) => ({
  read: iso(1), analyzing: 0, repos: [repo(), repo({ id: "tienda/tienda-web", name: "tienda-web", provider: "bitbucket", branch: "main", dirty: 0, sync: null, worktrees: [], counts: { prs: 0, branches: 1, worktrees: 0, merged: 0 }, prsError: { code: "no_credentials", message: "bb: not logged in" } })],
  changes: [
    change(),
    branch(),
    change({ id: "tienda-web~pr~211", number: 211, title: "Pantalla para pausar", repo: "tienda-web", repoName: "tienda-web", state: "review", kinds: ["pr"], updated: iso(300), checks: [...CHECKS_OWN, check("tests", "met", { passed: 1, failed: 0, skipped: 0 }), check("rules", "met", { missing: 0, total: 2 }), check("coverage", "met", { percent: 90, minimum: 80, covered: 9, total: 10 })] }),
    change({ id: "tienda-mobile~pr~57", number: 57, title: "Ingreso con huella", author: "Mora Gil", repo: "tienda-mobile", repoName: "tienda-mobile", kinds: ["pr"], updated: iso(2000), ci: { state: "failed", passed: 1, total: 2, pending: [{ name: "lint", state: "failed", url: null }] }, checks: [check("ci", "unmet"), check("conflicts", "met"), check("tests", "unmet", { passed: 4, failed: 2, skipped: 0 }), check("rules", "met", { missing: 0, total: 1 }), check("coverage", "met", { percent: 85, minimum: 80, covered: 17, total: 20 })] }),
    change({ id: "tienda-docs~pr~12", number: 12, title: "Guía de despliegue", repo: "tienda-docs", repoName: "tienda-docs", state: "ready", kinds: ["pr"], updated: iso(60 * 24 * 12), reviewers: [], checks: [...CHECKS_OWN, check("tests", "met"), check("rules", "met", { missing: 0, total: 1 }), check("coverage", "met", { percent: 100, minimum: 80, covered: 1, total: 1 })] }),
  ], ...o,
});
const FILES = [
  { path: "src/pause.ts", from: null, status: "modified", additions: 21, deletions: 4, binary: false, test: false },
  { path: "src/resume.ts", from: null, status: "added", additions: 28, deletions: 0, binary: false, test: false },
  { path: "test/pause.spec.ts", from: null, status: "added", additions: 10, deletions: 0, binary: false, test: true },
  { path: "logo.png", from: null, status: "modified", additions: 0, deletions: 0, binary: true, test: false },
];
const DETAIL = (o: Record<string, unknown> = {}) => ({ editable: { ok: true, branch: "feat/pausar", current: "feat/pausar" }, change: change(), files: FILES, additions: 59, deletions: 4, related: [{ id: "tienda-web~pr~211", title: "Pantalla para pausar", number: 211, repoName: "tienda-web", provider: "bitbucket" }], includesUncommitted: false, ...o });
const RULE = (o: Record<string, unknown>) => ({ id: "r1", text: "El cliente elige hasta cuándo pausar", type: "business", how: "changed", files: ["src/pause.ts"], code: [{ file: "repo-api:src/pause.ts#L2", path: "src/pause.ts", line: 2, from: 1, to: 3 }], tests: [], missing: false, ...o });
const CASE_P = "tienda/feat-sub|pause", CASE_R = "tienda/feat-sub|resume";
const ANALYSIS = (o: Record<string, unknown> = {}) => ({
  id: ID, head: "abc1234def5678", altered: [] as object[], failures: [] as object[],
  reach: { level: "high", reasons: ["it writes to a table that other repos read"], features: [{ id: "tienda/feat-sub", name: "Suscripciones" }], screens: [{ id: "s1", name: "Mi suscripción" }], endpoints: [{ id: "e1", name: "POST /subscriptions/:id/pause" }, { id: "e2", name: "POST /subscriptions/:id/resume" }], tables: [{ id: "t1", name: "subscriptions", writes: true }], otherRepos: ["tienda-web"] },
  cases: [
    { id: CASE_P, name: "Pausar una suscripción", who: null, feature: { id: "tienda/feat-sub", name: "Suscripciones" }, how: "changed", unaffected: 2, files: ["src/pause.ts"], coverage: { covered: 18, total: 20 },
      rules: [RULE({ tests: [{ file: "test/pause.spec.ts", name: "pausa hasta la fecha", result: "passed", change: "added" }] }), RULE({ id: "r2", text: "Con un pago pendiente no se puede pausar", how: "reached", missing: true }), RULE({ id: "rX", text: "Regla que solo existe en la rama", missing: true }), RULE({ id: "r4", text: "Se avisa por mail", manual: "Se mira a mano en staging" })] },
    { id: CASE_R, name: "Reanudar una suscripción", who: null, feature: { id: "tienda/feat-sub", name: "Suscripciones" }, how: "changed", unaffected: 0, files: ["src/resume.ts"], coverage: { covered: 4, total: 16 }, rules: [RULE({ id: "r5", text: "Al reanudar conserva el precio", missing: true })] },
  ],
  withoutCase: [{ path: "src/util.ts", symbols: ["daysBetween"], feature: null }],
  testFiles: [{ path: "test/pause.spec.ts", status: "added", cases: [CASE_P] }],
  coverage: { changed: { covered: 22, total: 36 }, repo: { covered: 74, total: 100 }, minimum: 80, lines: { "src/resume.ts": { 8: "covered", 10: "uncovered" } }, files: { "src/pause.ts": { covered: 18, total: 20 }, "src/resume.ts": { covered: 4, total: 16 } }, source: { kind: "run", path: "coverage/lcov.info", date: iso(5) } },
  run: { status: "done", command: "pnpm test", folder: "/home/x/tienda-api", passed: 6, failed: 0, skipped: 0, finished: iso(10) },
  checks: [...CHECKS_OWN, ...CHECKS_ANALYSIS], state: "problems",
  map: {
    brains: ["tienda-web", "tienda-api"],
    nodes: [
      { id: "n1", type: "screen", layer: null, front: true, name: "Mi suscripción", brain: "tienda-web", state: "affected", cases: [CASE_P, CASE_R], coverage: null, ev: null, file: null },
      { id: "n2", type: "method", layer: "interface", front: true, name: "usePauseSubscription", brain: "tienda-web", state: "related", cases: [CASE_P], coverage: null, ev: null, file: null },
      { id: "n3", type: "endpoint", layer: "entry", front: false, name: "POST /subscriptions/:id/pause con un nombre larguísimo que no entra", brain: "tienda-api", state: "changed", cases: [CASE_P], coverage: { covered: 4, total: 4 }, ev: "src/pause.ts#L3", file: "src/pause.ts" },
      { id: "n4", type: "method", layer: "logic", front: false, name: "ResumeSubscription.run", brain: "tienda-api", state: "changed", cases: [CASE_R], coverage: { covered: 4, total: 16 }, ev: "src/resume.ts#L7", file: "src/resume.ts" },
      { id: "n5", type: "table", layer: null, front: false, name: "subscriptions", brain: "tienda-api", state: "affected", cases: [], coverage: null, ev: null, file: null },
      ...[["n6", "PauseCard"], ["n7", "PauseForm"], ["n10", "PauseSubscription.run"]].map(([id, name]) => ({ id, type: "method", layer: "logic", front: false, name, brain: "tienda-api", state: "affected", cases: [CASE_P], coverage: null, ev: "src/" + name + ".ts#L9", file: null })),
      { id: "n8", type: "screen", layer: null, front: true, name: "/ayuda", brain: "tienda-web", state: "changed", cases: [], coverage: null, ev: null, file: null },
      { id: "n9", type: "endpoint", layer: "entry", front: false, name: "GET /permissions", brain: "tienda-api", state: "affected", cases: [], coverage: null, ev: null, file: null },
      { id: "n11", type: "ext", layer: null, front: false, name: "SMTP", brain: "tienda-api", state: "affected", cases: [], coverage: null, ev: null, file: null },
    ],
    edges: [{ from: "n1", to: "n2", verb: "calls", crosses: false }, { from: "n2", to: "n3", verb: "http", crosses: true }, { from: "n3", to: "n4", verb: "calls", crosses: false }, { from: "n4", to: "n5", verb: "writes", crosses: false }],
    cases: [
      { id: CASE_P, others: ["n9"], loose: ["r4"], paths: [{
        endpoint: "n3", from: [[{ id: "n1", rules: [] }, { id: "n6", rules: [] }, { id: "n7", rules: [] }, { id: "n2", rules: [] }], [{ id: "n8", rules: [] }, { id: "n2", rules: [] }]],
        entry: [{ id: "n3", rules: ["r1"] }], branches: [{ steps: [{ id: "n10", rules: ["r2"] }], data: [{ id: "n5", verbs: ["reads_from", "writes_to"] }] }, { steps: [{ id: "n6", rules: [] }], data: [{ id: "n11", verbs: ["calls"] }] }],
      }] },
      { id: CASE_R, others: [], loose: [], paths: [{ endpoint: null, from: [[{ id: "n1", rules: [] }, { id: "n4", rules: ["r5"] }]], entry: [], branches: [] }] },
      { id: "", others: [], loose: [], paths: [{ endpoint: null, from: [[{ id: "n8", rules: [] }]], entry: [], branches: [] }] },
    ],
    unplaced: [{ path: "src/types<x>.ts", symbols: ["PauseInput", "PauseOutput"] }],
    notices: [],
  },
  notices: ["no coverage for tienda-web"], ...o,
});
const DIFF_PAUSE = { path: "src/pause.ts", full: false, lines: [
  { k: "@", o: null, n: null, text: "function pause() <i>" },
  { k: " ", o: 1, n: 1, text: "const a = 1;" },
  { k: "-", o: 2, n: null, text: "old(); </script><script>alert(1)</script>" },
  { k: "+", o: null, n: 2, text: "const s = \"<img src=x onerror=alert(1)>\"; // nota 42" },
  { k: "+", o: null, n: 3, text: "return await x;" },
] };

interface Options { editing?: boolean; hash?: string; list?: unknown; detail?: unknown; analysis?: unknown | unknown[]; lang?: "en" | "es"; features?: unknown[]; failList?: boolean; failDetail?: boolean; bigDiff?: boolean; review?: unknown; local?: Record<string, string>; io?: boolean }
function mount(options: Options = {}) {
  const calls: Call[] = [];
  const answers = Array.isArray(options.analysis) ? [...(options.analysis as unknown[])] : [options.analysis ?? { status: "done", analysis: ANALYSIS() }];
  const responder = (url: string, body: Record<string, unknown> | null): [number, unknown] => {
    if (url.startsWith("/api/changes/diff")) {
      const path = decodeURIComponent(/path=([^&]*)/.exec(url)![1]!);
      if (options.bigDiff && path === "src/resume.ts") return [200, { path, full: false, lines: Array.from({ length: 1501 }, (_, i) => ({ k: "+", o: null, n: i + 1, text: "line " + i })) }];
      if (path === "src/pause.ts") return [200, url.includes("full=1") ? { ...DIFF_PAUSE, full: true } : DIFF_PAUSE];
      return [200, { path, full: false, lines: [{ k: "+", o: null, n: 8, text: "x = 1" }, { k: "+", o: null, n: 10, text: "y = 2" }] }];
    }
    if (url.startsWith("/api/changes/code")) {
      const path = decodeURIComponent(/path=([^&]*)/.exec(url)![1]!);
      if (path.includes("broken")) return [400, { error: "no <b>way</b>" }];
      const line = (n: number, text: string, k = " ") => ({ k, o: k === "+" ? null : n, n: k === "-" ? null : n, text });
      return [200, { path, changed: path !== "src/same.ts", block: /line=3/.test(url) ? { from: 3, to: 5 } : null, lines: [line(1, "outside()"), line(2, "before()"), line(3, "it('x', () => {"), line(4, "old()", "-"), line(4, "now(<a>)", "+"), line(5, "});"), line(6, "after()")] }];
    }
    if (url.startsWith("/api/changes/detail")) return options.failDetail ? [404, { error: "that change is gone <x>" }] : [200, options.detail ?? DETAIL()];
    if (url.startsWith("/api/changes/analysis")) { const x = answers.length > 1 ? answers.shift() : answers[0]; return x === "lost" ? [500, { error: "lost" }] : [200, x]; }
    if (url === "/api/changes/review") return [200, { status: "done", analysis: ALTERED("2026-12-16T10:00:00Z") }];
    if (url === "/api/changes/engine") return [200, { id: "j1", type: "engine", status: "queued" }];
    if (url === "/api/changes/tests") return [200, { status: "running", command: "pnpm test", folder: "/home/x/tienda-api", passed: 0, failed: 0, skipped: 0 }];
    if (url === "/api/changes/tests/node") return [200, { status: "done", command: "pnpm test", folder: "/x", passed: 1, failed: 2, skipped: 0, node: { asked: "22.12.0", from: ".nvmrc", version: "22.12.0", found: true } }];
    if (url === "/api/changes/tests/cancel") return [200, { status: "failed", command: "pnpm test", folder: "/home/x/tienda-api", passed: 0, failed: 0, skipped: 0 }];
    if (url === "/api/changes/reanalyze") return [200, { status: "working", stage: "copy" }];
    if (url.startsWith("/api/changes")) return options.failList ? [500, { error: "git exploded" }] : [200, options.list ?? LIST()];
    return [404, { error: "no" }];
  };
  const fetch = (url: string, init?: { method?: string; body?: string; headers?: Record<string, string> }) => {
    const body = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    calls.push({ url, method: init?.method ?? "GET", body, token: init?.headers?.["x-flowbrain-token"] ?? null });
    const [status, j] = responder(url, body);
    return Promise.resolve({ ok: status === 200, status, json: () => Promise.resolve(j) });
  };
  const timers: Array<{ ms: number; fn: () => void; live: boolean }> = [];
  const setTimeout_ = (fn: () => void, ms: number) => { timers.push({ ms, fn, live: true }); return timers.length; };
  const clearTimeout_ = (n: number) => { if (timers[n - 1]) timers[n - 1]!.live = false; };
  const local = new Map<string, string>(Object.entries(options.local ?? {}));
  const localStorage = { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v) };
  type El = { innerHTML: string; value: string; listeners: Record<string, Listener>; addEventListener(t: string, f: Listener): void; scrolled: number };
  const elements = new Map<string, El>();
  const el = (id: string) => {
    if (!elements.has(id)) { const e: El = { innerHTML: "", value: "", scrolled: 0, listeners: {}, addEventListener(t, f) { e.listeners[t] = f; } }; elements.set(id, e); }
    return elements.get(id)!;
  };
  const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const root = el("changes");
  // Painting the whole screen replaces its parts, like the real DOM.
  let html = "";
  Object.defineProperty(root, "innerHTML", { get: () => html, set: (v: string) => { html = v; elements.forEach((e, k) => { if (k !== "changes") { e.innerHTML = ""; e.scrolled = 0; } }); } });
  const requested = new Set<string>();
  const request = {
    types: {} as Record<string, { items(k: string): Array<{ data: Record<string, unknown> }>; run(xs: unknown[]): { items: Array<Record<string, unknown>> }; card(x: unknown): string; md: { text(xs: unknown[]): string } }>,
    register(type: string, d: never) { request.types[type] = d; },
    finders: [] as Array<(type: string, it: unknown) => boolean>,
    finder(f: never) { request.finders.push(f); },
    root() {}, listen() {}, this: (_t: string, k: string) => requested.has(k),
    add: (_t: string, k: string) => { requested.add(k.replace(/^test\|/, "")); }, remove: (_t: string, k: string) => { requested.delete(k); },
    button: (o: { type: string; k: string; et: string }) => `<button type="button" data-action="request" data-type="${o.type}" data-k="${o.k}">${o.et}</button>`,
  };
  const spots: unknown[] = [];
  const window = {
    spotlightBrain: { on: (find: unknown) => { spots.push(find); return true; } },
    viewerBrain: { D: { features: options.features ?? [{ id: "tienda/feat-sub", specs: [{ id: "r1" }, { id: "r2" }, { id: "r4" }, { id: "r5" }] }] }, esc },
    FLOWBRAIN_EDITING: options.editing === false ? undefined : { token: "tok" },
    location: { hash: options.hash ?? "#/changes" },
    brainI18n: { lang: options.lang ?? "en" },
    requestBrain: request, specsBrain: options.review ? { review: options.review } : undefined, changesMap: null as unknown, changesBrain: null as null | { show(): void }, scrollTo() {},
  };
  const doc = { getElementById: el };
  const globals: Record<string, unknown> = { IntersectionObserver: undefined };
  new Function("window", MARKDOWN_JS)(window);
  new Function("window", "document", BLOCKS_JS)(window, doc);
  new Function("window", "document", "localStorage", "fetch", "setTimeout", "clearTimeout", CHANGES_MAP_JS)(window, doc, localStorage, fetch, setTimeout_, clearTimeout_);
  new Function("window", "document", "localStorage", "fetch", "setTimeout", "clearTimeout", CHANGES_JS)(window, doc, localStorage, fetch, setTimeout_, clearTimeout_);
  void globals;
  const wait = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };
  const button = (attrs: Record<string, string>) => ({ closest: () => ({ disabled: false, getAttribute: (k: string) => attrs[k] ?? null }) });
  const all = () => [...elements.values()].map((e) => e.innerHTML).join("\n");
  return {
    calls, local, timers, requested, el, types: request.types, finders: request.finders, spots, window,
    all, root: () => html,
    go: async (hash: string) => { window.location.hash = hash; window.changesBrain!.show(); await wait(); },
    show: async () => { window.changesBrain!.show(); await wait(); return all(); },
    click: async (a: string, k = "") => { root.listeners["click"]!({ target: button({ "data-a": a, "data-k": k }) }); await wait(); },
    request: async (type: string, k: string) => { root.listeners["click"]!({ target: button({ "data-action": "request", "data-type": type, "data-k": k }) }); await wait(); },
    search: async (value: string) => { el("ch-q").value = value; root.listeners["input"]!({ target: { id: "ch-q", value } }); await wait(); },
    fire: async (ms: number) => { const t = timers.filter((x) => x.live && x.ms === ms).pop(); if (t) { t.live = false; t.fn(); } await wait(); },
    setLang: (l: "en" | "es") => { window.brainI18n.lang = l; },
    get: (url: string) => calls.filter((c) => c.url.startsWith(url)),
  };
}
const hashOf = (id: string, tab = "", q = "") => `#/change/${encodeURIComponent(id)}${tab ? "/" + tab : ""}${q}`;

/** Three tests that were already there: one replaced, one that only fails and one that only prepares otherwise. */
const ALTERED = (reviewed?: string) => {
  const A = ANALYSIS(), rules = (id: string, text: string) => [{ case: CASE_P, feature: { id: "tienda/feat-sub", name: "Suscripciones" }, id, text }];
  const t = (key: string, o: object) => ({ key, file: "test/pause.spec.ts", ref: "repo-api:test/pause.spec.ts", brain: "tienda", name: key, line: 4, what: "edited", level: "checks", lines: [], rules: [], ...o });
  return { ...A, checks: [...CHECKS_OWN, check("existing", "unmet", { total: 3, pending: reviewed ? 2 : 3, first: 2, broken: 1 }), ...CHECKS_ANALYSIS.slice(1)], altered: [
    t("fails", { level: "broken", what: "same", error: "expected <b>5</b>", lines: [{ k: " ", o: 9, n: 9, text: "expect(x).toBe(5);" }] }),
    t("old one", { what: "replaced", by: "new <i>one</i>", rules: rules("r2", "Regla <b>acordada</b>"), lines: [{ k: "-", o: 4, n: null, text: "expect(result).toBe(perms);" }, { k: "+", o: null, n: 4, text: "expect(bank).toHaveBeenCalled();" }], ...(reviewed ? { reviewed } : {}) }),
    t("prepares", { level: "setup", rules: rules("r1", "Otra regla"), lines: [{ k: "-", o: 7, n: null, text: "const u = new Use();" }, { k: "+", o: null, n: 7, text: "const u = build();" }] }),
  ] };
};

describe("Changes screens: page", () => {
  it("every embedded script parses, the nav leads with Changes and the container is there", () => {
    const page = viewerPage({ nodes: [], edges: [], brains: [], initialTypes: [] });
    expect(page).toContain('<a class="sb" href="#/changes" data-view="changes">');
    expect(page.indexOf('data-view="changes"')).toBeLessThan(page.indexOf('data-view="product"'));
    expect(page).toContain('<div id="changes" class="page hidden"></div>');
    expect(() => new Function(CHANGES_JS)).not.toThrow();
    expect(() => new Function(CHANGES_MAP_JS)).not.toThrow();
    for (const s of [CHANGES_JS, CHANGES_MAP_JS, CHANGES_CSS]) { expect(s).not.toContain("`"); expect(s).not.toContain("${"); expect(s).not.toMatch(/https?:\/\//); }
    // The router knows the new address and the old Spanish one.
    expect(page).toContain('view = "changes"');
    expect(page).toContain("/cambios?");
  });

  it("without a server it says it needs flowbrain viewer --serve and asks for nothing", async () => {
    const v = mount({ editing: false });
    const h = await v.show();
    expect(h).toContain("flowbrain viewer --serve");
    expect(h).toContain("read-only");
    expect(v.calls).toEqual([]);
    const d = mount({ editing: false, hash: hashOf(ID) });
    expect(await d.show()).toContain('href="#/changes"');
  });
});

describe("Changes: the list", () => {
  it("pull requests that could not be read are never counted as zero", async () => {
    const repos = [repo({ prsError: { code: "denied", message: "401" } })];
    const v = mount({ list: LIST({ repos, changes: [branch()] }) });
    await v.show();
    for (const s of ["review", "problems", "ready"]) expect(v.el("ch-states").innerHTML).toMatch(new RegExp(`data-k="${s}"[^>]*><span class="ch-big"[^>]*><span title="[^"]+">\\?</span>`));
    // The menu says it too, and what is open is counted without starting any analysis.
    const open = (v as unknown as { window: { changesBrain: { open(): Record<string, unknown> } } }).window.changesBrain.open();
    expect(open).toMatchObject({ prs: 0, unread: true, loading: false });
  });

  it("groups by what there is to do, keeps what is over folded and says which host is not connected", async () => {
    const repos = [repo({ done: [{ branch: "feat/vieja", state: "merged", number: 7, url: "https://x/7", title: "Old" }] }), repo({ id: "w", name: "tienda-web", provider: "bitbucket", prsError: { code: "denied", message: "401" } })];
    const v = mount({ list: LIST({ repos, changes: [branch({ past: { number: 3, state: "declined", url: "u" } }), change()] }) });
    await v.show();
    const t = v.el("ch-table").innerHTML;
    expect(t.indexOf("Open pull requests")).toBeGreaterThan(-1);
    expect(t.indexOf("Open pull requests")).toBeLessThan(t.indexOf("Branches with no pull request"));
    expect(t).toContain("#3 declined");
    expect(t).toMatch(/Merged or declined <span class="ch-soft">1<\/span>[\s\S]*feat\/vieja/);
    const c = v.el("ch-conn").innerHTML;
    expect(c).toMatch(/GitHub<\/b>[^]*Connected/);
    expect(c).toMatch(/<details class="tf" open><summary><b>Bitbucket<\/b>[^]*Not connected[^]*type="password"/);
  });

  it("filters by repository and never says there are no PRs when they could not be read", async () => {
    const repos = [repo({ id: "tienda-api" }), repo({ id: "tienda-web", name: "tienda-web", prsError: { code: "denied", message: "401" } })];
    const v = mount({ list: LIST({ repos, changes: [change(), branch({ unpublished: false })] }) });
    await v.show();
    expect(v.el("ch-repo-box").innerHTML).toContain('<option value="tienda-web">tienda-web</option>');
    expect(v.el("ch-table").innerHTML).toContain("those of tienda-web could not be read");
    expect(v.el("ch-table").innerHTML).toContain("PRs not read");
    const pick = async (value: string) => { v.el("changes").listeners["change"]!({ target: { id: "ch-repo", value } }); };
    await pick("tienda-web");
    expect(v.el("ch-table").innerHTML).toContain("feat/filtro");
    expect(v.el("ch-table").innerHTML).not.toContain("Pausar y reanudar");
    expect(v.el("ch-kinds").innerHTML).toMatch(/PRs <span class="ch-soft"><span title="[^"]*">\?<\/span>/);
    await pick("tienda-api");
    expect(v.el("ch-table").innerHTML).toContain("Pausar y reanudar");
    expect(v.el("ch-table").innerHTML).not.toContain("could not be read");
  });

  it("lists the repositories and the changes, newest first, with what each lacks to be approved", async () => {
    const v = mount();
    const h = await v.show();
    expect(v.get("/api/changes")[0]).toMatchObject({ url: "/api/changes", token: "tok" });
    for (const t of ["Changes", "Repositories", "tienda-api", "GitHub", "Bitbucket", "1 PR · 3 branches · 2 worktrees", "4 already merged", "fix/reintento", "0↓ 2↑", "Not published", "Read 1 minute ago"]) expect(h).toContain(t);
    // Failed repo: the reason and how to solve it are visible without opening anything.
    expect(h).toContain("Its pull requests could not be read");
    expect(h).toContain("bb: not logged in");
    expect(h).toContain("Sign in");
    const order = ["Pausar y reanudar", "Ingreso con huella", "Guía de despliegue"].map((t) => h.indexOf(t));
    expect(order[0]!).toBeGreaterThan(-1);
    expect(order[0]!).toBeLessThan(order[1]!);
    expect(order[1]!).toBeLessThan(order[2]!);
    for (const t of ["1 rule with no test", "3 rules with no test · 61% coverage", "2 tests fail", "Waiting for 1 review", "Everything met", "Branch not published", "CI green", "CI red", "No CI", "href=\"#/change/tienda-api~pr~84\""]) expect(h.includes(t) || h.includes(t.replace("1 rule", "3 rules"))).toBe(true);
    expect(h).toContain('href="#/change/tienda-web~branch~feat%2Ffiltro"');
  });

  it("counts by state, filters with the four cards and with Todo/PRs/Branches/Worktrees, and clears", async () => {
    const v = mount();
    await v.show();
    const states = v.el("ch-states").innerHTML;
    expect(states).toMatch(/data-k="none"[^>]*><span class="ch-big"[^>]*>1<\/span>/);
    expect(states).toMatch(/data-k="problems"[^>]*><span class="ch-big"[^>]*>2<\/span>/);
    await v.click("state", "ready");
    expect(v.el("ch-states").innerHTML).toContain('aria-pressed="true"');
    expect(v.el("ch-table").innerHTML).toContain("Guía de despliegue");
    expect(v.el("ch-table").innerHTML).not.toContain("Ingreso con huella");
    await v.click("state", "ready");
    await v.click("kind", "branch");
    expect(v.el("ch-table").innerHTML).toContain("feat/filtro");
    expect(v.el("ch-table").innerHTML).not.toContain("Ingreso con huella");
    expect(v.el("ch-kinds").innerHTML).toMatch(/Branches with no PR <span class="ch-soft">1<\/span>/);
    await v.click("kind", "worktree");
    expect(v.el("ch-table").innerHTML).toContain("Pausar y reanudar");
    await v.click("kind", "");
    // No match: it says so and offers to clear.
    await v.search("zzz");
    expect(v.el("ch-table").innerHTML).toContain("No change matches the filters.");
    await v.click("clear");
    expect(v.el("ch-q").value).toBe("");
    expect(v.el("ch-table").innerHTML).toContain("Guía de despliegue");
  });

  it("searches by title, branch, repository or author", async () => {
    const v = mount();
    await v.show();
    await v.search("huella");
    expect(v.el("ch-table").innerHTML).toContain("Ingreso con huella");
    expect(v.el("ch-table").innerHTML).not.toContain("Guía de despliegue");
    await v.search("feat/filtro");
    expect(v.el("ch-table").innerHTML).toContain("feat/filtro");
    await v.search("ana ruiz");
    expect(v.el("ch-table").innerHTML).not.toContain("Ingreso con huella");
  });

  it("opens the worktrees of a repo: folder, branch or loose commit, and uncommitted files", async () => {
    const v = mount();
    await v.show();
    expect(v.el("ch-repos").innerHTML).toContain('aria-expanded="false"');
    await v.click("repo", "0");
    const h = v.el("ch-repos").innerHTML;
    expect(h).toContain('aria-expanded="true"');
    for (const t of ["/home/x/wt/x", "detached commit 4f1c2ab", "3 uncommitted files", "No changes", "Clone"]) expect(h).toContain(t);
  });

  it("Refresh asks with refresh=1 and says Refreshing… meanwhile", async () => {
    const v = mount();
    await v.show();
    const p = v.click("refresh");
    expect(v.el("ch-top").innerHTML).toContain("Refreshing…");
    await p;
    expect(v.calls.some((c) => c.url === "/api/changes?refresh=1")).toBe(true);
    expect(v.el("ch-top").innerHTML).toContain("Refresh</button>");
  });

  it("while analyses run it asks again every 4 s and repaints only the parts: the search stays", async () => {
    const v = mount({ list: LIST({ analyzing: 2 }) });
    await v.show();
    await v.search("huella");
    const before = v.get("/api/changes").length;
    const root = v.root();
    await v.fire(4000);
    expect(v.get("/api/changes").length).toBe(before + 1);
    expect(v.root()).toBe(root);
    expect(v.el("ch-q").value).toBe("huella");
    expect(v.el("ch-table").innerHTML).not.toContain("Guía de despliegue");
    // Without analyses running it does not schedule anything more.
    const quiet = mount();
    await quiet.show();
    expect(quiet.timers.filter((t) => t.live && t.ms === 4000)).toHaveLength(0);
  });

  it("a failed read says why and offers to try again; zero changes say why", async () => {
    const f = mount({ failList: true });
    const h = await f.show();
    expect(h).toContain("The changes could not be read: git exploded");
    expect(h).toContain("Try again");
    const z = mount({ list: LIST({ changes: [], repos: [] }) });
    expect(await z.show()).toContain("repos has its folder on this machine");
    const z2 = mount({ list: LIST({ changes: [] }) });
    const h2 = await z2.show();
    expect(h2).toContain("Nothing is open");
    expect(h2).toContain("1 repository&#39;s pull requests could not be read");
  });

  it("everything from outside is escaped: titles, branches, authors, repo errors", async () => {
    const evil = "<script>alert(1)</script>";
    const v = mount({ list: LIST({ changes: [change({ title: evil, branch: evil, author: evil })], repos: [repo({ prsError: { code: "other", message: evil }, name: evil })] }) });
    const h = await v.show();
    expect(h).not.toContain(evil);
    expect(h).toContain("&#60;script&#62;alert(1)&#60;/script&#62;");
  });

  it("in Castellano it uses the words of the design and relative dates", async () => {
    const v = mount({ lang: "es" });
    const h = await v.show();
    for (const t of ["Cambios", "Repositorios", "Leído hace 1 minuto", "Actualizar", "Sin PR", "En revisión", "Con problemas", "Listo para aprobar", "Ramas sin PR", "Todo", "Para aprobar", "Último cambio", "Repositorio y autor", "3 reglas sin test · 61 % de cobertura", "2 tests fallan", "Espera 1 revisión", "Todo cumplido", "Rama sin publicar", "CI en verde", "CI en rojo", "Sin CI", "4 ya mergeadas", DAY === "hoy" ? "Hoy" : "Ayer", "Sin publicar", "Buscar por título"]) expect(h).toContain(t);
    expect(h).toMatch(/\d\d\/\d\d\/\d\d/);
  });
});

describe("Changes: the detail", () => {
  it("its head and Code come from the detail and do not wait for the analysis, which shows its stage and asks every 1.5 s until done", async () => {
    const v = mount({ hash: hashOf(ID), analysis: [{ status: "working", stage: "copy" }, { status: "working", stage: "index" }, { status: "done", analysis: ANALYSIS() }] });
    let h = await v.show();
    expect(v.get("/api/changes/detail")[0]!.url).toBe("/api/changes/detail?id=tienda-api~pr~84");
    for (const t of ["Pausar y reanudar una suscripción", "#84", "Open on GitHub", "Open PR", "tienda-api", "feat/pausar → main", "Ana Ruiz · 4 commits · 2 hours ago", "+59", "−4", "in 4 files"]) expect(h).toContain(t);
    expect(h).toContain("Copying the code…");
    expect(h).toContain('<b>4</b>');
    expect(h).not.toContain("untested");
    await v.fire(1500);
    expect(v.all()).toContain("Indexing…");
    await v.fire(1500);
    h = v.all();
    expect(h).not.toContain("Indexing…");
    expect(h).toContain("2 of 6 conditions are missing to approve");
    expect(h).toContain("<b>3 untested</b>");
    expect(v.timers.filter((t) => t.live && t.ms === 1500)).toHaveLength(0);
    // Code does not wait: with the analysis still running it already lists the files.
    const c = mount({ hash: hashOf(ID, "code"), analysis: { status: "working", stage: "wait" } });
    const hc = await c.show();
    expect(hc).toContain("src/pause.ts");
    expect(hc).toContain("The use case filters and the coverage appear when the analysis is done.");
  });

  it("the host button is a safe link only for a pull request with an https address", async () => {
    const ok = await mount({ hash: hashOf(ID) }).show();
    expect(ok).toContain('href="https://github.com/o/r/pull/84" target="_blank" rel="noopener noreferrer"');
    const http = await mount({ hash: hashOf(ID), detail: DETAIL({ change: change({ url: "javascript:alert(1)" }) }) }).show();
    expect(http).not.toContain("javascript:");
    expect(http).not.toContain("Open on GitHub");
    const none = await mount({ hash: hashOf("tienda-web~branch~feat/filtro"), detail: DETAIL({ change: branch(), related: [] }) }).show();
    expect(none).not.toContain("Open on");
    expect(none).toContain("Branch with no PR");
    expect(none).toContain("Not ready for a pull request yet");
    expect(none).toContain("Publish the branch: it exists only on this machine");
    // What only a pull request has is not shown empty.
    expect(none).not.toContain("Reviews");
    expect(none).not.toContain("conditions are missing");
    const bb = await mount({ hash: hashOf(ID), detail: DETAIL({ change: change({ provider: "bitbucket" }) }) }).show();
    expect(bb).toContain("Open on Bitbucket");
    expect(bb).toContain("It is approved on Bitbucket");
  });

  it("failed: it says the error and Try again asks the server to analyze again", async () => {
    const v = mount({ hash: hashOf(ID), analysis: { status: "failed", error: "git: bad object <x>" } });
    const h = await v.show();
    expect(h).toContain("This change could not be analyzed.");
    expect(h).toContain("git: bad object &#60;x&#62;");
    await v.click("reanalyze");
    expect(v.calls.find((c) => c.url === "/api/changes/reanalyze")?.body).toEqual({ id: ID });
    expect(v.all()).toContain("Copying the code…");
  });

  it("a detail that cannot be read says so, with the way back and Try again", async () => {
    const v = mount({ hash: hashOf("nope~pr~1"), failDetail: true });
    const h = await v.show();
    expect(h).toContain("This change could not be read: that change is gone &#60;x&#62;");
    expect(h).toContain('href="#/changes"');
    expect(h).toContain("Try again");
  });

  it("Summary: how it is, what is left in order, what it is made of, its use cases and how far it reaches", async () => {
    const files = [...FILES.map((f) => ({ ...f, kind: f.test ? "test" : f.binary ? "other" : "product" })), { path: "pnpm-lock.yaml", from: null, status: "modified", additions: 40, deletions: 7, binary: false, test: false, kind: "other" }];
    const checks = [check("ci", "met"), check("conflicts", "unmet", { base: "main" }), ...CHECKS_ANALYSIS];
    const v = mount({ hash: hashOf(ID), detail: DETAIL({ files, into: { behind: 42, conflicts: ["src/a<b>.ts", "src/c.ts"] }, change: change({ checks }) }), analysis: { status: "done", analysis: ANALYSIS({ checks }) } });
    const h = await v.show();
    for (const t of ["Not ready to approve yet", "It changes 2 use cases.", "Scope: high", "Bring main in: it is 42 commits behind and it conflicts in 2 files", "src/a&#60;b&#62;.ts", "Cover 3 rules with no test", "Raise the coverage: 61 %, the minimum is 80 %"]) expect(h, t).toContain(t);
    expect(h.indexOf("Bring main in")).toBeLessThan(h.indexOf("Cover 3 rules"));
    for (const t of ["5 of 8", "3 with no test", "The change alters none", "2 files", "42 commits behind main", "61 %", "6 of 6 tests pass"]) expect(h, t).toContain(t);
    for (const t of ["110 lines touched", "Product: <b>53</b>", "in 2 files", "Tests: <b>10</b>", "Configuration and others: <b>47</b>"]) expect(h, t).toContain(t);
    // The ones with more rules with no test go first, and each one opens its tests.
    expect(h).toContain(`<a class="ch-cname" href="#/change/${encodeURIComponent(ID)}/tests?case=${encodeURIComponent(CASE_P)}"`);
    expect(h).toContain("2 of 4 with no test");
    expect(h).toContain("1 file that changes is in no use case.");
    for (const t of ["How far it reaches", "<b>2</b><span class=\"ch-s ch-mid\">endpoints</span>", "POST /subscriptions/:id/resume", "Mi suscripción", "(writes)", "Other repositories use it: tienda-web."]) expect(h, t).toContain(t);
    expect(h).not.toContain("it writes to a table that other repos read");
    // Of a pull request, also its conditions and who reviews it.
    for (const t of ["3 of 6 conditions are missing to approve", "It is approved on GitHub", "CI is green", "6 of 6 pass", "Leo Paz", "Approved", "Pending", 'href="#/change/tienda-web~pr~211"']) expect(h, t).toContain(t);
    // Markdown, with its line breaks: the HTML in the description is not interpreted.
    expect(h).toContain('<div class="md"><p>Primera línea<br>Segunda &#60;b&#62;línea&#60;/b&#62; &#38; más</p></div>');
    expect(h).toContain("no coverage for tienda-web");
  });

  it("Summary: the cases that only use the code go together, what fails goes first, and nothing is left out when there are many", async () => {
    const of = (id: string, how: string, rules: object[]) => ({ id: "tienda/feat-sub|" + id, name: "Caso " + id, who: null, feature: { id: "tienda/feat-sub", name: "Suscripciones" }, how, unaffected: 0, files: [], coverage: null, rules });
    const many = Array.from({ length: 9 }, (_, i) => of("d" + i, "changed", [RULE({ id: "a" + i, manual: "x" })]));
    const broken = of("roto", "changed", [RULE({ id: "z", tests: [{ file: "t.spec.ts", ref: "r:t.spec.ts", line: 1, name: "n", result: "failed", change: null }] })]);
    const v = mount({ lang: "es", hash: hashOf(ID), analysis: { status: "done", analysis: ANALYSIS({ cases: [...many, broken, of("usa", "reached", [RULE({ id: "u", missing: true })])] }) } });
    const h = await v.show();
    expect(h).toContain("Cambia 10 casos de uso; otro usa ese código.");
    expect(h.indexOf("Caso roto")).toBeLessThan(h.indexOf("Caso d0"));
    expect(h).toContain("1 regla falla");
    expect(h).toContain("Otros 2 que cambia");
    for (let i = 0; i < 9; i++) expect(h).toContain("Caso d" + i);
    expect(h).toContain('data-d="sum-used"><summary>1 caso de uso solo usa el código que cambia');
  });

  it("Summary: with everything met it says so, and a branch is ready for its pull request", async () => {
    const met = [check("existing", "met", { total: 0 }), check("tests", "met", { passed: 6, failed: 0 }), check("rules", "met", { missing: 0, total: 4 }), check("coverage", "met", { percent: 90, minimum: 80 })];
    const analysis = { status: "done", analysis: ANALYSIS({ checks: [...CHECKS_OWN, ...met] }) };
    expect(await mount({ hash: hashOf(ID), analysis }).show()).toContain("Ready to approve");
    const b = await mount({ lang: "es", hash: hashOf(ID), analysis, detail: DETAIL({ into: { behind: 0, conflicts: [] }, change: branch({ id: ID, unpublished: false }) }) }).show();
    for (const t of ["Lista para abrir un PR", "3 commits todavía no tienen un PR.", "Al día con main"]) expect(b, t).toContain(t);
  });

  it("Summary in Castellano", async () => {
    const v = mount({ hash: hashOf(ID), lang: "es" });
    const h = await v.show();
    for (const t of ["Todavía no está listo para aprobar", "Alcance: alto", "Cubrir 3 reglas sin test", "Subir la cobertura: 61 %, el mínimo es 80 %", "Reglas con test", "5 de 8", "Tests existentes por revisar", "Conflictos con main", "De qué está hecho", "Producto", "Qué cambia en el producto", "Hasta dónde llega", "Lo usan otros repositorios: tienda-web.", "Faltan 2 de 6 condiciones para aprobar", "Se aprueba en GitHub", "Cumple", "Falta", "Revisiones", "Cambio relacionado", "Descripción", "Ver cuáles", "Ver sin cubrir", "Aprobó", "Pendiente", "hace 2 horas", "Abrir en GitHub", "PR abierto", "Lo que no se pudo medir", "3 sin test"]) expect(h, t).toContain(t);
  });

  it("a condition with no data says so and why", async () => {
    const un = ANALYSIS({ checks: [...CHECKS_OWN, check("tests", "unknown", { passed: 0, failed: 0, skipped: 0 }, "the tests were not run for this change"), check("rules", "met", { missing: 0, total: 2 }), check("coverage", "unknown", { percent: null, minimum: 80, covered: null, total: null }, "there is no coverage report for this change")] });
    const v = mount({ hash: hashOf(ID), analysis: { status: "done", analysis: un } });
    const h = await v.show();
    expect(h).toContain("No data");
    expect(h).toContain("the tests were not run for this change");
    expect(h).toContain("there is no coverage report for this change");
  });
});

describe("Changes: Code", () => {
  it("asks each diff by file, four at a time at most, and draws escaped, colored code with the coverage and '@' as a separator", async () => {
    const v = mount({ hash: hashOf(ID, "code") });
    const h = await v.show();
    expect(v.get("/api/changes/diff")).toHaveLength(3);
    expect(v.get("/api/changes/diff").some((c) => c.url.includes("logo.png"))).toBe(false);
    for (const t of ["Files", "0 of 4 seen", "The whole change", "Pausar una suscripción", "Only with uncovered lines", "Unified", "Side by side", "Covered by a test", "Not covered", "22 of 36 lines covered", "18 of 20 covered", "4 of 16 covered", "A binary file", "Mark as seen", "New"]) expect(h).toContain(t);
    const pause = v.el("ch-f-0").innerHTML;
    expect(pause).toContain('<div class="ch-ln hunk"><span class="cv"></span><span class="hk">⋯ function pause() &#60;i&#62;</span></div>');
    expect(pause).not.toContain("<script>");
    expect(pause).toContain("&#60;/script&#62;&#60;script&#62;alert(");
    expect(pause).toContain('<span class="ch-k">return</span>');
    expect(pause).toContain('<span class="ch-k">await</span>');
    expect(pause).toContain('<span class="ch-s2">&#34;&#60;img src=x onerror=alert(1)&#62;&#34;</span>');
    expect(pause).toContain('<span class="ch-c">// nota 42</span>');
    expect(pause).toContain('<span class="ch-n">1</span>');
    // The case links go to Tests with that case chosen.
    expect(pause).toContain(`href="#/change/${encodeURIComponent(ID)}/tests?case=${encodeURIComponent(CASE_P)}"`);
    // Coverage by the number of the new line.
    expect(v.el("ch-f-1").innerHTML).toContain('<span class="cv c"></span>');
    expect(v.el("ch-f-1").innerHTML).toContain('<span class="cv u"></span>');
  });

  it("without IntersectionObserver every diff is asked, in series of four", async () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ path: `src/f${i}.ts`, from: null, status: "modified", additions: 1, deletions: 0, binary: false, test: false }));
    const v = mount({ hash: hashOf(ID, "code"), detail: DETAIL({ files: many }), analysis: { status: "working", stage: "index" } });
    await v.show();
    expect(v.get("/api/changes/diff")).toHaveLength(9);
  });

  it("Unified or Side by side is remembered in localStorage", async () => {
    const v = mount({ hash: hashOf(ID, "code") });
    await v.show();
    expect(v.el("ch-f-0").innerHTML).toContain('class="ch-code"');
    await v.click("split", "1");
    expect(v.local.get("flowbrain.changes.split")).toBe("1");
    expect(v.el("ch-files").innerHTML).toContain('class="ch-split"');
    expect(v.el("ch-ctrl").innerHTML).toContain('data-k="1" aria-pressed="true"');
    const again = mount({ hash: hashOf(ID, "code"), local: { "flowbrain.changes.split": "1" } });
    await again.show();
    expect(again.el("ch-f-0").innerHTML).toContain('class="ch-split"');
  });

  it("Mark as seen folds it, counts it, remembers it by change and commit; opening shows it again", async () => {
    const v = mount({ hash: hashOf(ID, "code") });
    await v.show();
    await v.click("seen", "0");
    expect(v.local.get("flowbrain.changes.seen")).toBe(JSON.stringify({ [ID + "@abc1234def5678"]: { "src/pause.ts": 1 } }));
    expect(v.el("ch-tree").innerHTML).toContain("1 of 4 seen");
    expect(v.el("ch-f-0").innerHTML).toContain("Folded because you already saw it.");
    expect(v.el("ch-f-0").innerHTML).toContain('aria-pressed="true">Seen<');
    await v.click("open-file", "0");
    expect(v.el("ch-f-0").innerHTML).toContain('class="ch-code"');
    // Another visit with the same commit still has it seen.
    const again = mount({ hash: hashOf(ID, "code"), local: { "flowbrain.changes.seen": v.local.get("flowbrain.changes.seen")! } });
    await again.show();
    expect(again.el("ch-tree").innerHTML).toContain("1 of 4 seen");
    expect(again.get("/api/changes/diff").some((c) => c.url.includes("pause.ts"))).toBe(false);
  });

  it("filters by use case (also from the hash) and by uncovered lines", async () => {
    const v = mount({ hash: hashOf(ID, "code") });
    await v.show();
    await v.click("casesel", CASE_R);
    expect(v.el("ch-files").innerHTML).toContain("src/resume.ts");
    expect(v.el("ch-files").innerHTML).not.toContain("src/pause.ts");
    await v.click("casesel", "");
    await v.click("unc");
    expect(v.el("ch-files").innerHTML).toContain("src/pause.ts");
    expect(v.el("ch-files").innerHTML).toContain("src/resume.ts");
    expect(v.el("ch-files").innerHTML).not.toContain("pause.spec.ts");
    await v.click("unc");
    await v.click("only-tests");
    expect(v.el("ch-files").innerHTML).toContain("pause.spec.ts");
    expect(v.el("ch-files").innerHTML).not.toContain("src/pause.ts");
    expect(v.el("ch-tree").innerHTML).not.toContain("resume.ts");
    const pre = mount({ hash: hashOf(ID, "code", "?case=" + encodeURIComponent(CASE_R)) });
    await pre.show();
    expect(pre.el("ch-files").innerHTML).toContain("src/resume.ts");
    expect(pre.el("ch-files").innerHTML).not.toContain("src/pause.ts");
    // One selector for the code, the tests and the trace, and going from one to another keeps the case.
    expect(pre.el("ch-casebar").innerHTML).toContain(`<option value="${CASE_R}" selected>Reanudar una suscripción`);
    for (const t of ["tests", "map"]) expect(pre.el("ch-tabs").innerHTML).toContain(`/${t}?case=${encodeURIComponent(CASE_R)}"`);
    expect(pre.el("ch-tabs").innerHTML).not.toMatch(/branch[^"]*\?case=|~84\?case=/);
  });

  it("opens the file the hash points to and brings the whole file with full=1", async () => {
    const v = mount({ hash: hashOf(ID, "code", "?file=" + encodeURIComponent("src/resume.ts")) });
    await v.show();
    expect(v.get("/api/changes/diff").some((c) => c.url.includes("resume.ts"))).toBe(true);
    await v.click("full", "0");
    expect(v.calls.some((c) => c.url === "/api/changes/diff?id=tienda-api~pr~84&path=src%2Fpause.ts&full=1")).toBe(true);
    expect(v.el("ch-f-0").innerHTML).toContain("See only what changed");
  });

  it("a diff of more than 1500 lines starts folded saying how many, never cut, and Open shows it all", async () => {
    const v = mount({ hash: hashOf(ID, "code"), bigDiff: true });
    await v.show();
    expect(v.el("ch-f-1").innerHTML).toContain("This diff has 1,501 lines.");
    expect(v.el("ch-f-1").innerHTML).toContain("nothing is cut");
    expect(v.el("ch-f-1").innerHTML).not.toContain("line 5<");
    await v.click("open-file", "1");
    expect(v.el("ch-f-1").innerHTML).toContain('line <span class="ch-n">1500</span>');
    expect(v.el("ch-f-1").innerHTML.match(/class="ch-ln add"/g)).toHaveLength(1501);
  });

  it("the files are a tree: each folder says how many it has, and what is folded stays so (dec. 443)", async () => {
    const v = mount({ hash: hashOf(ID, "code") });
    await v.show();
    const tree = () => v.el("ch-tree").innerHTML, h = tree();
    expect(h).toMatch(/<details data-d="tree\|src" open><summary title="src"><svg class="ch-fo"[\s\S]*?<span class="ch-fn">src<\/span><span class="ch-n2" title="\d files"/);
    // The file goes inside, by its name; its whole path is in the title.
    expect(h).toContain('data-k="0" title="src/pause.ts"><span class="ch-m">pause.ts</span>');
    // The number of each folder is of the files under it, and all of them are in the tree once.
    expect(h.match(/data-a="goto"/g)).toHaveLength(4);
    await v.click("seen", "0");
    expect(tree()).toContain('<span aria-label="seen">✓ </span>pause.ts');
  });

  it("Code in Castellano", async () => {
    const v = mount({ hash: hashOf(ID, "code"), lang: "es" });
    const h = await v.show();
    for (const t of ["Archivos", "0 de 4 vistos", "Todo el cambio", "Solo con líneas sin cubrir", "Unificado", "Lado a lado", "Cubierta por un test", "Sin cubrir", "22 de 36 líneas cubiertas", "Marcar visto", "Nuevo", "4 de 16 cubiertas"]) expect(h).toContain(t);
  });
});

describe("Changes: Tests", () => {
  it("three cards, the rules by case, what is missing and what is not", async () => {
    const v = mount({ hash: hashOf(ID, "tests") });
    const h = await v.show();
    for (const t of ["Coverage of what changed", "61 %", "22 of 36 lines. The minimum is 80 %.", "The whole repository: 74 %.", "Rules with a test", "2 of 5", "Tests that pass", "6 of 6", "1 new in this change and 0 that already existed.", "All the rules", "Missing a test", "Pausar una suscripción", "Passed", "pausa hasta la fecha", "No test", "Tested by hand", "Se mira a mano en staging", "Uses code that changed", "2 more rules of this use case do not change", "See the code", "See the trace", "Code in no use case", "src/util.ts", "daysBetween", "Test files of the change", "test/pause.spec.ts", "Run 10 minutes ago".replace("Run 10 minutes ago", "on this machine")]) expect(h).toContain(t);
    expect(h).toContain(`href="#/change/${encodeURIComponent(ID)}/code?case=${encodeURIComponent(CASE_P)}"`);
    expect(h).toContain(`href="#/change/${encodeURIComponent(ID)}/map?case=${encodeURIComponent(CASE_R)}"`);
  });

  it("with the case of the link, only its tests; the way to all of them is in view", async () => {
    const v = mount({ hash: hashOf(ID, "tests", "?case=" + encodeURIComponent(CASE_R)) });
    await v.show();
    const h = v.el("ch-body").innerHTML;
    expect(h).toContain("Al reanudar conserva el precio");
    for (const t of ["El cliente elige hasta cuándo pausar", "Coverage of what changed", "Code in no use case", "Test files of the change"]) expect(h, t).not.toContain(t);
    expect(h).toContain("Only the tests of this use case.");
    expect(h).toContain("Run all the tests of the change");
    // What is counted and asked for is of the case too.
    expect(v.el("ch-filter").innerHTML).toContain('All the rules <span class="ch-soft">1</span>');
    expect(v.el("ch-ask").innerHTML).toContain("Ask the agent for the test");
    await v.go(hashOf(ID, "tests"));
    expect(v.el("ch-body").innerHTML).toContain("El cliente elige hasta cuándo pausar");
    await v.go(hashOf(ID, "tests", "?case=gone"));
    expect(v.el("ch-body").innerHTML).toContain("El cliente elige hasta cuándo pausar");
  });

  it("a rule of a case joined with another brain's is asked for where it is written", async () => {
    const A = ANALYSIS(), first = (A.cases as Array<{ rules: unknown[] }>)[0]!;
    const cases = [{ ...first, rules: [RULE({ id: "web/r2", missing: true, source: { feature: "web/feat-sub", id: "r2" } })] }];
    const v = mount({ hash: hashOf(ID, "tests"), analysis: { status: "done", analysis: { ...A, cases } }, features: [{ id: "web/feat-sub", specs: [{ id: "r2" }] }] });
    const h = await v.show();
    expect(h).toContain('data-k="test|web/feat-sub|r2"');
    expect(h).not.toContain("This rule exists only in the branch");
  });

  it("each rule reads as in Specifications: its type, who fulfills it and who verifies it; its tests are folded", async () => {
    const tests = [{ file: "test/deep/pause.spec.ts", line: 3, name: "throws 403 <x>", result: "not_run", change: "added" }, { file: "test/pause.spec.ts", line: 9, name: "keeps the price", result: "not_run", change: null }];
    const only = (rules: unknown[]) => { const A = ANALYSIS(); return { status: "done", analysis: { ...A, cases: [{ ...(A.cases as object[])[0]!, rules }] } }; };
    const v = mount({ hash: hashOf(ID, "tests", "?case=" + encodeURIComponent(CASE_P)), analysis: only([RULE({ tests })]) });
    await v.show();
    const h = v.el("ch-body").innerHTML;
    expect(h).toContain('class="sp-rule"');
    for (const t of ["Business", "Fulfilled by", "Verified by", '<summary><span class="sp-well">✔ 2 tests</span></summary>', "«throws 403 &#60;x&#62;»", '<code title="test/deep/pause.spec.ts">pause.spec.ts</code>']) expect(h, t).toContain(t);
    // The file of the rule opens its code here, and it is said that the change touches it.
    expect(h).toContain('title="src/pause.ts L2"><code>pause.ts</code></button>');
    expect(h).toContain('aria-label="Changes in this branch"');
    // Only the test the change writes is new, and "not run" is said once, next to the button.
    expect(h.match(/>New</g)).toHaveLength(1);
    expect(h).not.toContain("Not run");
  });

  describe("right or wrong, as in Specifications", () => {
    /** What Specifications exposes, over one case of the project's pages. */
    const pages = (o: { problem?: string; status?: string } = {}) => {
      const said: unknown[][] = [], state = { problems: o.problem ? [{ brain: "tienda", text: o.problem }] : [] as Array<{ brain: string; text: string }>, status: { "tienda/feat-sub|r1": o.status ?? "proposed", "tienda/feat-sub|r2": o.status ?? "proposed", "tienda/feat-sub|r4": o.status ?? "proposed" } as Record<string, string> };
      type Done = (text: string, error: boolean) => void;
      return { said, state, fail: false,
        find: (f: string, c: string) => (c === "pause" ? { k: `${f.split("/")[1]}|${c}`, ...state } : null),
        mark(k: string, text: string, done: Done) { said.push(["mark", k, text]); if (this.fail) return done("no <disk>", true); state.problems = text ? [{ brain: "tienda", text }] : []; done("Saved it.", false); },
        confirm(k: string, on: boolean, ks: string[], done: Done) { said.push(["confirm", k, on, ks]); for (const x of ks) state.status[x] = on ? "confirmed" : "proposed"; done("Reviewed it.", false); },
        busy: () => false };
    };
    const open = async (review: ReturnType<typeof pages>, o: Options = {}) => { const v = mount({ hash: hashOf(ID, "tests", "?case=" + encodeURIComponent(CASE_P)), review, ...o }); await v.show(); return { v, h: () => v.el("ch-body").innerHTML }; };
    const type = (v: ReturnType<typeof mount>, value: string) => v.el("changes").listeners["input"]!({ target: { id: "ch-note", value } });

    it("says at a glance if it is fulfilled, and by which files and tests in each brain", async () => {
      const { h } = await open(pages());
      expect(h()).toMatch(/class="fd-state missing"[^>]*>Untested</);
      expect(h()).toContain('<table class="sp-legs">');
      expect(h()).toContain('<th scope="row">tienda</th><td><code title="src/pause.ts">pause.ts</code></td><td><span class="fd-state missing">2 of 4 rules untested</span> <small>(1 test in the others)</small>');
      const A = ANALYSIS(), one = (A.cases as object[])[0]!;
      const done = await open(pages(), { analysis: { status: "done", analysis: { ...A, cases: [{ ...one, rules: [RULE({ tests: [{ file: "a.ts", line: 1, name: "x", result: "not_run", change: null }] })] }] } } });
      expect(done.h()).toMatch(/class="fd-state ok"[^>]*>Fulfilled</);
      expect(done.h()).toContain("1 test</span></td>");
    });

    it("'This is right' approves the rules in view that the pages have, and can be undone", async () => {
      const p = pages(), { v, h } = await open(p);
      await v.click("rv-right", CASE_P);
      // `rX` is only in the branch: there is nothing to approve in the pages.
      expect(p.said).toEqual([["confirm", "feat-sub|pause", true, ["tienda/feat-sub|r1", "tienda/feat-sub|r2", "tienda/feat-sub|r4"]]]);
      expect(h()).toContain("✔ Reviewed</span>");
      expect(h()).toContain("Reviewed it.");
      await v.click("rv-unright", CASE_P);
      expect(h()).not.toContain("✔ Reviewed</span>");
    });

    it("'This is wrong' asks what should change, saves it, and it can be changed, removed or asked to the agent", async () => {
      const p = pages(), { v, h } = await open(p);
      await v.click("rv-wrong", CASE_P);
      await v.click("rv-save", CASE_P);
      expect(p.said).toEqual([]);
      expect(h()).toContain("Write what&#39;s wrong");
      type(v, " the price <b>changes</b> ");
      await v.click("rv-save", CASE_P);
      expect(p.said).toEqual([["mark", "feat-sub|pause", "the price <b>changes</b>"]]);
      expect(h()).toContain("«the price &#60;b&#62;changes&#60;/b&#62;»");
      expect(h()).toContain("Ask for the fix whenever you want.");
      expect(h()).toContain('data-type="fix" data-k="fix|case|feat-sub|pause"');
      expect(h()).not.toContain('data-a="rv-right"');
      await v.click("rv-wrong", CASE_P);
      expect(h()).toContain("the price &#60;b&#62;changes&#60;/b&#62;</textarea>");
      await v.click("rv-cancel", CASE_P);
      await v.click("rv-unmark", CASE_P);
      expect(p.said.at(-1)).toEqual(["mark", "feat-sub|pause", ""]);
      expect(h()).toContain('data-a="rv-right"');
    });

    it("each rule carries what Specifications says of it, and its buttons are handled there", async () => {
      const p = pages(), got: string[] = [], typed: string[][] = [];
      let tell: ((what: string) => void) | null = null;
      const review = { ...p, said: () => null, listen: (f: (what: string) => void) => { tell = f; }, typed: (id: string, value: string) => { typed.push([id, value]); return true; },
        handle: (b: { getAttribute(k: string): string | null }) => { got.push(`${b.getAttribute("data-action")} ${b.getAttribute("data-k")}`); return true; },
        caseManual: (k: string, ks: string[]) => ({ button: `<i>case ${k} ${ks.join(",")}</i>`, box: "" }),
        rule: (k: string, at: string) => (k.endsWith("|rX") ? null : { chip: "", links: `<i>says ${k} ${at}</i>`, box: "<i>box</i>", noTest: "<i>needs none</i>", askTest: "<i>ask again</i>" }) };
      const v = mount({ hash: hashOf(ID, "tests", "?case=" + encodeURIComponent(CASE_P)), review });
      await v.show();
      const h = () => v.el("ch-body").innerHTML;
      for (const t of ["says tienda/feat-sub|r1 ch", "<i>box</i>", "needs none", "ask again"]) expect(h(), t).toContain(t);
      // Only the rules in view with no test that the pages have: `rX` is of the branch.
      expect(h()).toContain("<i>case feat-sub|pause tienda/feat-sub|r2</i>");
      v.el("changes").listeners["click"]!({ target: { closest: () => ({ disabled: false, getAttribute: (k: string) => ({ "data-action": "rule-right", "data-k": "tienda/feat-sub|r1" })[k] ?? null }) } });
      expect(got).toEqual(["rule-right tienda/feat-sub|r1"]);
      v.el("changes").listeners["input"]!({ target: { id: "ch-reason", value: "by hand" } });
      expect(typed).toEqual([["ch-reason", "by hand"]]);
      // A decision about tests changes what is missing to approve: it is counted again.
      const before = v.get("/api/changes/analysis").length;
      tell!("manual");
      await new Promise((r) => setTimeout(r, 5));
      expect(v.get("/api/changes/analysis")).toHaveLength(before + 1);
    });

    it("a failure keeps what was written; a case that is only in the branch says why it cannot be marked", async () => {
      const p = pages(); p.fail = true;
      const { v, h } = await open(p);
      await v.click("rv-wrong", CASE_P);
      type(v, "keep me");
      await v.click("rv-save", CASE_P);
      expect(h()).toContain("keep me</textarea>");
      expect(h()).toContain("no &#60;disk&#62;");
      await v.go(hashOf(ID, "tests", "?case=" + encodeURIComponent(CASE_R)));
      expect(h()).toContain("This use case exists only in the branch");
      expect(h()).not.toContain('data-a="rv-');
    });
  });

  describe("the code in its place", () => {
    const open = async (over: object) => {
      const A = ANALYSIS();
      const v = mount({ hash: hashOf(ID, "tests", "?case=" + encodeURIComponent(CASE_P)), analysis: { status: "done", analysis: { ...A, cases: [{ ...(A.cases as object[])[0]!, rules: [RULE({ id: "z", ...over })] }] } } });
      await v.show();
      const keys = [...v.el("ch-body").innerHTML.matchAll(/data-a="block" data-k="([^"]+)"[^>]*aria-controls="([^"]+)"/g)].map((m) => ({ k: m[1]!, box: m[2]! }));
      return { v, keys, box: (i: number) => v.el(keys[i]!.box).innerHTML };
    };
    const text = (h: string) => h.replace(/<[^>]+>/g, "");
    const test = (o: object = {}) => ({ file: "test/pause.spec.ts", line: 3, name: "x", result: "not_run", change: null, ...o });

    it("a test opens only its block, with what the change adds and deletes; nothing is asked for before, nor twice", async () => {
      const { v, keys, box } = await open({ tests: [test()], code: [] });
      expect(v.get("/api/changes/code")).toHaveLength(0);
      await v.click("block", keys[0]!.k);
      expect(v.get("/api/changes/code")[0]!.url).toContain("path=test%2Fpause.spec.ts&line=3");
      expect(box(0)).toContain("lines 3 to 5");
      for (const t of ["old()", "now(&#60;a&#62;)", "});"]) expect(text(box(0)), t).toContain(t);
      for (const t of ["outside()", "before()", "after()"]) expect(text(box(0)), t).not.toContain(t);
      expect(box(0).match(/ch-ln (add|del)/g)).toEqual(["ch-ln del", "ch-ln add"]);
      await v.click("block-ctx", keys[0]!.k);
      expect(text(box(0))).toContain("after()");
      expect(box(0)).toContain("Only the block");
      await v.click("block", keys[0]!.k);
      expect(box(0)).toBe("");
      await v.click("block", keys[0]!.k);
      expect(v.get("/api/changes/code")).toHaveLength(1);
    });

    it("a file that fulfills the rule opens the function that holds the line, with the line marked", async () => {
      const { v, keys, box } = await open({ tests: [test()], code: [{ file: "repo-api:src/same.ts#L2", path: "src/same.ts", line: 2, from: 1, to: 2 }, { file: "repo-web:src/web.ts#L1", path: null, line: 1, from: 1, to: 1 }] });
      // One of another repo is named, with no code to open.
      expect(v.el("ch-body").innerHTML).toContain('<code title="repo-web:src/web.ts#L1">web.ts</code>');
      await v.click("block", keys[0]!.k);
      expect(text(box(0))).toContain("before()");
      expect(text(box(0))).not.toContain("now(");
      expect(box(0).match(/class="ch-ln  at"/g)).toHaveLength(1);
      expect(box(0)).toContain("Does not change");
    });

    describe("asking for a change of the selected lines", () => {
      const pick = (v: ReturnType<typeof mount>, k: string, n: number) => { v.el("changes").listeners["click"]!({ target: { closest: () => ({ disabled: false, getAttribute: (a: string) => ({ "data-a": "pick", "data-k": k, "data-n": String(n) })[a] ?? null }) } }); };
      const note = (v: ReturnType<typeof mount>, value: string) => v.el("changes").listeners["input"]!({ target: { id: "ch-code-note", value } });
      const T = { ref: "repo-api:test/pause.spec.ts" };

      it("one line starts the selection and another extends it; what is asked goes with the code, the rule and the branch", async () => {
        const { v, keys, box } = await open({ tests: [test(T)], code: [] });
        const k = keys[0]!.k;
        await v.click("block", k);
        expect(box(0)).toContain("Select lines");
        pick(v, k, 5);
        expect(box(0)).toContain("<b>Line 5.</b>");
        pick(v, k, 4);
        expect(box(0)).toContain("<b>Lines 4 to 5.</b>");
        expect(box(0).match(/class="ch-ln [a-z]* pk"|class="ch-ln  pk"/g)).toHaveLength(2);
        await v.click("pick-add", k);
        expect(box(0)).toContain("Write what should change");
        expect(v.requested.size).toBe(0);
        note(v, " Use <b>now</b> ");
        await v.click("pick-add", k);
        expect(box(0)).toContain("Added to the request.");
        const id = [...v.requested][0]!, it = v.types["code"]!.items(id);
        // The deleted line is not in the file: only what is there now is sent.
        expect(v.types["code"]!.run(it).items).toEqual([{ id, change: ID, brain: "tienda", file: "repo-api:test/pause.spec.ts", path: "test/pause.spec.ts", from: 4, to: 5, text: "now(<a>)\n});", note: "Use <b>now</b>", rule: "feat-sub/z: El cliente elige hasta cuándo pausar" }]);
        expect(v.types["code"]!.card(it[0])).toContain("Use &#60;b&#62;now&#60;/b&#62;");
        expect(v.types["code"]!.md.text(it)).toContain("(branch feat/pausar)");
      });

      it("Escape closes the box and keeps what was written; a click outside closes it only if it is empty; Ctrl+Enter adds it", async () => {
        const { v, keys, box } = await open({ tests: [test(T)], code: [] });
        const k = keys[0]!.k, on = (t: string, e: object) => v.el("changes").listeners[t]!(e as never), outside = { target: { closest: () => null } };
        await v.click("block", k);
        pick(v, k, 4);
        expect(box(0)).toContain('role="dialog"');
        on("click", outside);
        expect(box(0)).not.toContain('role="dialog"');
        pick(v, k, 4);
        note(v, "Use now");
        on("click", outside);
        expect(box(0)).toContain('role="dialog"');
        on("keydown", { key: "Escape" });
        expect(box(0)).not.toContain('role="dialog"');
        pick(v, k, 4);
        expect(box(0)).toContain(">Use now</textarea>");
        on("keydown", { key: "Enter", ctrlKey: true, target: { id: "ch-code-note" }, preventDefault() {} });
        expect(v.requested.size).toBe(1);
      });

      it("with another branch active it can be written and added, and it says which one to switch to before sending it", async () => {
        const A = ANALYSIS();
        const v = mount({ hash: hashOf(ID, "tests", "?case=" + encodeURIComponent(CASE_P)), detail: DETAIL({ editable: { ok: false, branch: "feat/pausar", current: "main", why: "other_branch" } }), analysis: { status: "done", analysis: { ...A, cases: [{ ...(A.cases as object[])[0]!, rules: [RULE({ id: "z", code: [], tests: [test(T)] })] }] } } });
        await v.show();
        const m = /data-a="block" data-k="([^"]+)"[^>]*aria-controls="([^"]+)"/.exec(v.el("ch-body").innerHTML)!;
        await v.click("block", m[1]!);
        pick(v, m[1]!, 4);
        const h = v.el(m[2]!).innerHTML;
        for (const t of ["To send it, switch to its branch", "git switch feat/pausar", 'data-a="pick-check"', 'data-a="pick-add"', "ch-code-note"]) expect(h, t).toContain(t);
        note(v, "Use now");
        await v.click("pick-add", m[1]!);
        expect(v.types["code"]!.items([...v.requested][0]!)[0]!.data["branch"]).toBe("feat/pausar");
      });
    });

    it("stays open when the list is repainted; a lost block and an error say so", async () => {
      const { v, keys } = await open({ tests: [test(), test({ line: 99 }), test({ file: "test/broken.ts" })], code: [] });
      for (const x of keys) await v.click("block", x.k);
      await v.click("run"); await v.click("run-no");
      const h = v.el("ch-body").innerHTML;
      for (const t of ["lines 3 to 5", "Its block was not found in this version of the file", "no &#60;b&#62;way", 'data-a="block-retry"']) expect(h, t).toContain(t);
    });
  });

  describe("tests that were already there and the change alters", () => {
    const open = async (q = "", o: object = {}) => { const v = mount({ hash: hashOf(ID, "tests", q), analysis: { status: "done", analysis: ALTERED() }, ...o }); await v.show(); return v; };
    const body = (v: ReturnType<typeof mount>) => v.el("ch-body").innerHTML;

    it("are what Tests opens with, each with the diff of the test and never the code of the product", async () => {
      const v = await open(), h = body(v);
      for (const t of ["This change alters 3 tests that were already there", "<b>0 of 3</b> reviewed", "Look at first", "Only how they prepare", "«old one»", "Now: «new &#60;i&#62;one&#60;/i&#62;»", "Replaced", "Regla &#60;b&#62;acordada&#60;/b&#62;", "toHaveBeenCalled", "expected &#60;b&#62;5&#60;/b&#62;", "No rule of the specifications names it.", "The change does not edit this test, and it fails."]) expect(h, t).toContain(t);
      expect(h).toMatch(/class="ch-ln del[^>]*>.*perms/);
      // Nothing is asked for: the diff came with the analysis. And the ones that only prepare are folded.
      expect(v.calls.some((c) => c.url.includes("/api/changes/code"))).toBe(false);
      expect(h).not.toContain("«prepares»");
      expect(v.el("ch-filter").innerHTML).toMatch(/data-k="altered" aria-pressed="true">Existing tests altered <span class="ch-soft">3/);
      expect(v.el("ch-tabs").innerHTML).toContain('<b class="warn">3 altered</b>');
      await v.click("alt-more", "");
      expect(body(v)).toContain("«prepares»");
      expect(body(v)).not.toContain("build");
      await v.click("alt-see", "prepares");
      expect(body(v)).toContain("build");
      await v.click("alt-see", "old one");
      expect(body(v)).not.toContain("toHaveBeenCalled");
    });

    it("'Still holds' is told to the server by its key, and what it answers is shown, with its undo", async () => {
      const v = await open();
      await v.click("alt-ok", "old one");
      expect(v.calls.find((c) => c.url === "/api/changes/review")).toMatchObject({ method: "POST", body: { id: ID, keys: ["old one"], still: true }, token: "tok" });
      expect(body(v)).toContain("<b>1 of 3</b> reviewed");
      expect(v.el("ch-tabs").innerHTML).toContain("2 altered");
      await v.click("alt-undo", "old one");
      expect(v.calls.filter((c) => c.url === "/api/changes/review")[1]!.body).toMatchObject({ still: false });
    });

    it("'It's wrong' leaves the request to the agent half written over the lines of the test", async () => {
      const v = await open();
      await v.click("alt-bad", "old one");
      expect(body(v)).toContain("The test should not change");
      await v.click("alt-code", "old one");
      const boxes = [...body(v).matchAll(/<div id="(ch-bk-\d+)">/g)].map((m) => v.el(m[1]!).innerHTML).join("");
      expect(boxes).toContain("This test was already there and has to check the same as before (as it was in main): adapt the code, not the test. </textarea>");
      await v.click("pick-add", "al|old one");
      expect(v.types["code"]!.items([...v.requested][0]!)[0]!.data).toMatchObject({ path: "test/pause.spec.ts", file: "repo-api:test/pause.spec.ts", from: 4, to: 4, text: "expect(bank).toHaveBeenCalled();" });
    });

    it("in the case of the link, only those of its rules; a rule says its test changes; with none, it is said in a line", async () => {
      const v = await open("?case=" + encodeURIComponent(CASE_P));
      expect(body(v)).not.toContain("ch-alt-t");
      expect(body(v)).toContain("Its existing test changes");
      expect(v.el("ch-filter").innerHTML).toMatch(/data-k="altered" aria-pressed="false">Existing tests altered <span class="ch-soft">2/);
      const none = mount({ hash: hashOf(ID, "tests") });
      await none.show();
      expect(none.el("ch-body").innerHTML).toContain("This change alters no test that was already there.");
      expect(none.el("ch-filter").innerHTML).not.toContain('data-k="altered"');
    });

    it("the summary, the list and the map say it too", async () => {
      const pr = mount({ hash: hashOf(ID), analysis: { status: "done", analysis: ALTERED() } });
      const h = await pr.show();
      expect(h).toContain("3 of the 3 altered tests are to be reviewed: 1 of them fail");
      expect(h).toContain("/tests?show=altered");
      const br = mount({ hash: hashOf(ID), detail: DETAIL({ change: change({ kind: "branch" }) }), analysis: { status: "done", analysis: ALTERED() } });
      expect(await br.show()).toContain("Review 3 tests that were already there and this change alters <span class=\"ch-mid\">2 to look at first");
      const list = mount({ hash: "#/changes", list: LIST({ changes: [branch({ checks: [check("existing", "unmet", { total: 4, pending: 4, first: 1, broken: 0 })] })] }) });
      expect(await list.show()).toContain("4 existing tests altered · 1 to look at first");
      const es = mount({ lang: "es", hash: hashOf(ID, "tests"), analysis: { status: "done", analysis: ALTERED() } });
      await es.show();
      for (const t of ["Este cambio altera 3 tests que ya existían", "Mirar primero", "Sigue valiendo", "Reemplazado", "Ocultar el diff"]) expect(es.el("ch-body").innerHTML, t).toContain(t);
    });
  });

  it("while the results are being read it is still running, and an answer that gets lost is asked again", async () => {
    const run = { status: "running", command: "pnpm test", folder: "/x", started: "2026-12-16T15:30:00Z", passed: 0, failed: 0, skipped: 0 }, A = ANALYSIS({ run });
    const v = mount({ hash: hashOf(ID, "tests"), analysis: [{ status: "done", analysis: A }, { status: "done", analysis: { ...A, run: { ...run, reading: true, passed: 3 } } }, "lost", { status: "done", analysis: ANALYSIS() }] });
    await v.show();
    const body = () => v.el("ch-body").innerHTML;
    expect(body()).toContain("Running the tests…");
    await v.fire(1500);
    expect(body()).toContain("The tests finished. Reading the results…");
    for (const t of ['data-a="run-cancel"', 'data-a="run"', "have not been run"]) expect(body(), t).not.toContain(t);
    await v.fire(1500);
    expect(body()).toContain("Reading the results…");
    await v.fire(1500);
    expect(body()).not.toContain("Reading the results…");
    expect(body()).toContain('data-a="run"');
  });

  it("what could not run is told apart from what fails, with what to do; and which Node runs", async () => {
    const T = { file: "test/pause.spec.ts", ref: "repo-api:test/pause.spec.ts", line: 4, name: "pausa", result: "not_run", blocked: "@acme/design", change: null };
    const run = { status: "done", command: "pnpm test", folder: "/x", passed: 1, failed: 0, skipped: 0, finished: iso(1), blocked: { files: 2, packages: ["@acme/design"] }, node: { asked: "22.12.0", from: ".nvmrc", version: "22.12.0", found: true } };
    const v = mount({ lang: "es", hash: hashOf(ID, "tests"), detail: DETAIL({ editable: { ok: false, branch: "feat/pausar", current: "main", why: "other_branch" } }), analysis: { status: "done", analysis: ANALYSIS({ run, cases: [{ ...(ANALYSIS().cases as object[])[0]!, rules: [RULE({ tests: [T] })] }] }) } });
    await v.show();
    for (const t of ["2 archivos de test no se pudieron correr", "<code>@acme/design</code>", "No es un error del código.", "instalá sus paquetes", "no está instalado"]) expect(v.el("ch-body").innerHTML, t).toContain(t);
    await v.click("run");
    expect(v.el("ch-body").innerHTML).toContain("Con Node 22.12.0, el que pide el proyecto (<code>.nvmrc</code>)");
  });

  it("with the project's Node missing, the failures say so and it is installed from there", async () => {
    const run = { status: "done", command: "pnpm test", folder: "/x", passed: 1, failed: 2, skipped: 0, finished: iso(1), node: { asked: "22.12.0", from: ".nvmrc", version: "26.1.0", found: false } };
    const v = mount({ lang: "es", hash: hashOf(ID, "tests"), analysis: { status: "done", analysis: ANALYSIS({ run }) } });
    await v.show();
    for (const t of ["El proyecto pide Node 22.12.0", "no está instalado", "Instalar Node 22.12.0", "El Node de tu terminal no cambia"]) expect(v.el("ch-body").innerHTML, t).toContain(t);
    await v.click("node-install");
    expect(v.calls.find((c) => c.url === "/api/changes/tests/node")).toMatchObject({ method: "POST", body: { id: ID } });
    // It is left ready to run again: the results were of the other one.
    expect(v.el("ch-body").innerHTML).toContain("Con Node 22.12.0, el que pide el proyecto");
    expect(v.el("ch-body").innerHTML).toContain('data-a="run-go"');
  });

  it("what fails is told by its cause, and the agent is asked to fix the code: one, from its test, or all", async () => {
    const T = { file: "test/pause.spec.ts", ref: "repo-api:test/pause.spec.ts", line: 4, name: "pausa", result: "failed", error: "boom", change: null };
    const f = (key: string, o: object = {}) => ({ key, error: "TypeError: no <b>clear</b>\n at src/setup.ts:7:1", where: "src/setup.ts:7", tests: [{ file: "test/pause.spec.ts", name: "sub pausa" }, ...["b", "c", "d"].map((name) => ({ file: "test/b.spec.ts", name }))], brain: "tienda", repo: "repo-api", rules: [{ feature: "tienda/feat-sub", id: "r1", text: "Una regla" }], ...o });
    const run = { status: "done", command: "pnpm test", folder: "/x", passed: 1, failed: 5, skipped: 0, finished: iso(1) };
    const v = mount({ hash: hashOf(ID, "tests"), analysis: { status: "done", analysis: ANALYSIS({ run, failures: [f("one"), f("two", { error: "", where: null, tests: [{ file: "test/z.spec.ts", name: "z" }], rules: [] })], cases: [{ ...(ANALYSIS().cases as object[])[0]!, rules: [RULE({ tests: [T] })] }] }) } });
    await v.show();
    const body = () => v.el("ch-body").innerHTML;
    for (const t of ["5 tests fail for 2 causes", "TypeError: no &#60;b&#62;clear&#60;/b&#62;", "<code>src/setup.ts:7</code>", "Una regla", "and the other test", "It gives no reason.", "never the tests"]) expect(body(), t).toContain(t);
    expect(body()).not.toContain("«d»");
    await v.click("fail-see", "one");
    expect(body()).toContain("«d»");
    await v.click("repair-all", "");
    expect([...v.requested]).toEqual([ID + "|one", ID + "|two"]);
    const its = [...v.requested].flatMap((k) => v.types["repair"]!.items(k));
    // The error and the tests are the server's: from here only which failure.
    expect(v.types["repair"]!.run(its)).toEqual({ type: "repair", items: [{ change: ID, key: "one" }, { change: ID, key: "two" }] });
    expect(v.types["repair"]!.card(its[0])).toContain("feat/pausar");
    expect(v.types["repair"]!.md.text(its)).toContain("- test/b.spec.ts::d");
    await v.click("repair-all", "");
    expect(v.requested.size).toBe(0);
  });

  describe("a request takes to its place", () => {
    const locate = async (v: ReturnType<typeof mount>, type: string, o: object) => { const r = v.finders[0]!(type, o); await v.fire(0); return r; };
    const K = "tienda/feat-sub|r5";

    it("a rule of the change in view: its case unfolded, with no filter hiding it, and the light on it", async () => {
      const v = mount({ hash: hashOf(ID, "tests") });
      await v.show();
      await v.click("tfilter", "missing");
      expect(await locate(v, "test", { k: K, data: { case: "resume" } })).toBe(true);
      expect(v.el("ch-filter").innerHTML).toMatch(/data-k="all" aria-pressed="true"/);
      const h = v.el("ch-body").innerHTML;
      expect(h).toContain('data-spot="r|' + K + '"');
      expect(h).toMatch(/data-d="c\|tienda\/feat-sub\|resume" open/);
      expect(v.spots).toHaveLength(1);
    });

    it("one that this change does not have is left to Specifications; also with no change in view", async () => {
      const v = mount({ hash: hashOf(ID, "tests") });
      await v.show();
      expect(await locate(v, "test", { k: "tienda/feat-x|no", data: {} })).toBe(false);
      expect(await locate(v, "write", { k: "x", data: {} })).toBe(false);
      expect(await locate(v, "fix", { k: "x", data: { brain: "other", feature: "feat-sub", case: "resume" } })).toBe(true);
      const list = mount({ hash: "#/changes" });
      await list.show();
      expect(await locate(list, "test", { k: K, data: {} })).toBe(false);
      expect(v.spots).toHaveLength(1);
    });

    it("from another tab or screen it goes to the tests of its change and waits for the analysis", async () => {
      const v = mount({ hash: "#/changes", analysis: { status: "done", analysis: ANALYSIS({ failures: [{ key: "f1", error: "boom", where: null, tests: [{ file: "a", name: "b" }], brain: "tienda", repo: "repo-api", rules: [] }] }) } });
      await v.show();
      expect(await locate(v, "repair", { k: "x", data: { id: "f1", change: ID } })).toBe(true);
      expect(v.window.location.hash).toBe(hashOf(ID, "tests"));
      expect(v.spots).toHaveLength(0);
      await v.show();
      await v.fire(0);
      expect(v.spots).toHaveLength(1);
      expect(v.el("ch-body").innerHTML).toContain('data-spot="f|f1"');
    });
  });

  it("a failing test opens its rule and goes first; what was opened stays so when the list is repainted", async () => {
    const t = (name: string, result: string) => ({ file: "test/pause.spec.ts", name, result, change: null });
    const A = ANALYSIS();
    const rules = [RULE({ id: "a", text: "Passes", tests: [t("one", "passed")] }), RULE({ id: "b", text: "Lacks", missing: true }), RULE({ id: "c", text: "Fails", type: "product", tests: [t("two", "passed"), t("three", "failed")] })];
    const v = mount({ hash: hashOf(ID, "tests"), analysis: { status: "done", analysis: { ...A, cases: [{ ...(A.cases as object[])[0]!, rules }] } } });
    await v.show();
    const h = () => v.el("ch-body").innerHTML;
    expect([...h().matchAll(/class="sp-text">(\w+)/g)].map((m) => m[1])).toEqual(["Fails", "Lacks", "Passes"]);
    expect(h()).toContain("✘ 1 of 2 tests fail");
    expect(h()).toContain("✔ 1 test passes");
    expect(h()).toContain("1 test fails</span>");
    expect(h()).toMatch(/data-d="t\|[^"]*\|c" open/);
    expect(h()).toMatch(/data-d="t\|[^"]*\|a">/);
    v.el("changes").listeners["toggle"]!({ target: { open: true, getAttribute: () => `t|${CASE_P}|a` } });
    await v.click("run"); await v.click("run-no");
    expect(h()).toMatch(/data-d="t\|[^"]*\|a" open/);
  });

  it("only a rule that exists in the brain can be requested; the one only in the branch says so", async () => {
    const v = mount({ hash: hashOf(ID, "tests") });
    const h = await v.show();
    expect(h).toContain('data-action="request" data-type="test" data-k="test|tienda/feat-sub|r2">Request the test<');
    expect(h).toContain('data-k="test|tienda/feat-sub|r5"');
    expect(h).not.toContain('data-k="test|tienda/feat-sub|rX"');
    expect(h).toContain("This rule exists only in the branch");
    expect(h).toContain("Ask the agent for the 2 tests");
    await v.request("test", "test|tienda/feat-sub|r2");
    expect([...v.requested]).toEqual(["tienda/feat-sub|r2"]);
    await v.click("ask-all");
    expect([...v.requested].sort()).toEqual(["tienda/feat-sub|r2", "tienda/feat-sub|r5"]);
    expect(v.el("ch-ask").innerHTML).toContain("2 tests in the request");
    await v.click("ask-all");
    expect(v.requested.size).toBe(0);
  });

  it("a test already written in the active branch is not asked for again: it says where it is; the others, to switch first", async () => {
    const other = { ok: false, branch: "feat/pausar", current: "main", why: "other_branch" };
    const of = (rules: object[]) => ({ status: "done", analysis: ANALYSIS({ cases: [{ ...(ANALYSIS().cases as object[])[0]!, rules }] }) });
    const there = RULE({ id: "r2", missing: true, elsewhere: [{ file: "repo-api:test/pause.spec.ts", name: "pausa" }] });
    const v = mount({ lang: "es", hash: hashOf(ID, "tests"), detail: DETAIL({ editable: other }), analysis: of([there]) });
    const h = await v.show();
    for (const t of ["1 regla ya tiene su test escrito, pero no en este cambio", "Su test ya está escrito en", "«pausa»", "repo-api:test/pause.spec.ts", "Volver a comprobar"]) expect(h, t).toContain(t);
    expect(v.el("ch-ask").innerHTML).toBe("");
    expect(h).not.toContain('data-k="test|tienda/feat-sub|r2"');
    // One more with no test anywhere: it would be written in the other branch too.
    const w = mount({ lang: "es", hash: hashOf(ID, "tests"), detail: DETAIL({ editable: other }), analysis: of([there, RULE({ id: "r5", missing: true })]) });
    const b = await w.show();
    expect(b).toContain("git switch feat/pausar");
    expect(b).toContain("Se pide con");
    expect(w.el("ch-ask").innerHTML).toContain("disabled");
    await w.click("ask-all");
    expect(w.requested.size).toBe(0);
    // With its branch active, what is left is to commit them, and the rest is asked for as always.
    const x = mount({ lang: "es", hash: hashOf(ID, "tests"), analysis: of([there, RULE({ id: "r5", missing: true })]) });
    expect(await x.show()).toContain("Commitealos, con las páginas de FlowBrain que los nombran, en");
    await x.click("ask-all");
    expect([...x.requested]).toEqual(["tienda/feat-sub|r5"]);
  });

  it("'Missing a test' leaves only the rules with no test", async () => {
    const v = mount({ hash: hashOf(ID, "tests") });
    await v.show();
    await v.click("tfilter", "missing");
    const h = v.el("ch-body").innerHTML;
    expect(h).toContain("Con un pago pendiente no se puede pausar");
    expect(h).not.toContain("El cliente elige hasta cuándo pausar");
  });

  it("running tests: first it shows the command and the folder and asks to confirm; only then it runs, with Cancel", async () => {
    const v = mount({ hash: hashOf(ID, "tests"), analysis: [{ status: "done", analysis: ANALYSIS() }, { status: "done", analysis: ANALYSIS({ run: { status: "running", command: "pnpm test", folder: "/home/x/tienda-api", passed: 2, failed: 0, skipped: 0 } }) }, { status: "done", analysis: ANALYSIS({ run: { status: "done", command: "pnpm test", folder: "/home/x/tienda-api", passed: 6, failed: 1, skipped: 0, finished: iso(0) } }) }] });
    await v.show();
    await v.click("run");
    expect(v.calls.some((c) => c.url === "/api/changes/tests")).toBe(false);
    let h = v.all();
    for (const t of ["Run the tests of this change?", "runs code of the branch", "on this machine", "pnpm test", "/home/x/tienda-api"]) expect(h).toContain(t);
    await v.click("run-no");
    expect(v.all()).not.toContain("Run the tests of this change?");
    await v.click("run");
    await v.click("run-go");
    expect(v.calls.find((c) => c.url === "/api/changes/tests")).toMatchObject({ method: "POST", body: { id: ID }, token: "tok" });
    h = v.all();
    expect(h).toContain("Running the tests…");
    expect(h).toContain("Cancel");
    await v.fire(1500);
    expect(v.all()).toContain("Running the tests…");
    await v.fire(1500);
    expect(v.all()).toContain("6 of 7");
    expect(v.all()).not.toContain("Running the tests…");
    await v.click("run");
    await v.click("run-go");
    await v.click("run-cancel");
    expect(v.calls.find((c) => c.url === "/api/changes/tests/cancel")?.body).toEqual({ id: ID });
  });

  it("a command the profile gives is shown as written by an agent, and running it sends what was approved", async () => {
    const engine = (o: object = {}) => ({ brain: "tienda", repo: "repo-api", id: "unit", name: "JUnit 5 with <Maven>", hash: "h1", approved: false, tried: null, needs: ["Java 21"], ...o });
    const run = (o: object) => ({ status: "never", command: "./mvnw -B test", folder: "/x", passed: 0, failed: 0, skipped: 0, engines: [engine(o)] });
    const v = mount({ lang: "es", hash: hashOf(ID, "tests"), analysis: { status: "done", analysis: ANALYSIS({ run: run({}) }) } });
    await v.show();
    await v.click("run");
    for (const t of ["Este comando lo escribió un agente", "./mvnw -B test", "JUnit 5 with &#60;Maven&#62;", "Sin verificar", "Necesita: Java 21.", "Aprobar y correr"]) expect(v.all(), t).toContain(t);
    await v.click("run-go");
    expect(v.calls.find((c) => c.url === "/api/changes/tests")!.body).toEqual({ id: ID, approve: ["h1"] });
    const ok = mount({ hash: hashOf(ID, "tests"), analysis: { status: "done", analysis: ANALYSIS({ run: run({ approved: true, tried: { date: iso(5), passed: 3, failed: 0 } }) }) } });
    await ok.show();
    await ok.click("run");
    expect(ok.all()).toContain("It worked here");
    expect(ok.all()).not.toContain("Approve and run");
  });

  it("when nothing says how the tests run, the agent can find it out, and what it did is followed", async () => {
    const run = { status: "never", command: null, folder: null, why: "no test runner was recognized for PayTest.java", unknown: true, passed: 0, failed: 0, skipped: 0 };
    const v = mount({ lang: "es", hash: hashOf(ID, "tests"), analysis: { status: "done", analysis: ANALYSIS({ run, checks: [...CHECKS_OWN, check("tests", "unknown")] }) } });
    const P = v.window.requestBrain as unknown as Record<string, unknown>, jobs: object[] = [];
    Object.assign(P, { agent: {}, jobs: () => jobs, live: (t: { status: string }) => t.status === "running", update() {} });
    await v.show();
    await v.click("run");
    expect(v.all()).toContain("PayTest.java");
    expect(v.all()).toContain("Pedirle al agente que lo averigüe");
    jobs.push({ id: "j1", type: "engine", status: "running" });
    await v.click("engine");
    expect(v.calls.find((c) => c.url === "/api/changes/engine")!.body).toMatchObject({ id: ID });
    expect(v.all()).toContain("El agente lo está averiguando…");
    await v.go(hashOf(ID));
    expect(v.all()).toContain("Decir cómo se corren los tests");
  });

  it("when the run failed before giving results it shows the output, escaped; without a runner it says why", async () => {
    const failed = mount({ hash: hashOf(ID, "tests"), analysis: { status: "done", analysis: ANALYSIS({ run: { status: "failed", command: "pnpm test", folder: "/x", passed: 0, failed: 0, skipped: 0, output: "Error: <boom>" } }) } });
    const h = await failed.show();
    expect(h).toContain("What the run said");
    expect(h).toContain("Error: &#60;boom&#62;");
    const none = mount({ hash: hashOf(ID, "tests"), analysis: { status: "done", analysis: ANALYSIS({ run: { status: "never", command: null, folder: null, why: "no runner was recognized", passed: 0, failed: 0, skipped: 0 } }) } });
    await none.show();
    await none.click("run");
    expect(none.all()).toContain("FlowBrain does not know how to run these tests");
    expect(none.all()).not.toContain("Ask the agent to find it out");
    expect(none.all()).toContain("no runner was recognized");
    expect(none.all()).toContain("The tests of this change have not been run on this machine yet");
  });

  it("Tests in Castellano", async () => {
    const v = mount({ hash: hashOf(ID, "tests"), lang: "es" });
    const h = await v.show();
    for (const t of ["Cobertura de lo que cambió", "El mínimo es 80 %.", "Todo el repositorio: 74 %.", "Reglas con test", "2 de 5", "Tests que pasan", "Todas las reglas", "Falta testear", `Corridos ${DAY}`, "en esta máquina", "Correr tests", "Pedir los 2 tests al agente", "Pedir el test", "Sin test", "Se prueba a mano", "Usa código que cambió", "2 reglas más de este caso no cambian", "Ver código", "Ver el recorrido", "Código sin caso de uso", "Archivos de test del cambio", "Pasó", "Esta regla solo está en la rama"]) expect(h).toContain(t);
    await v.click("run");
    expect(v.all()).toContain("¿Correr los tests de este cambio?");
    expect(v.all()).toContain("Carpeta:");
  });

  it("with everything covered it says so, and when no use case reaches the code it says why", async () => {
    const files = FILES.map((f) => ({ ...f, kind: "product" }));
    const empty = mount({ hash: hashOf(ID, "tests"), detail: DETAIL({ files }), analysis: { status: "done", analysis: ANALYSIS({ cases: [], withoutCase: [], testFiles: [] }) } });
    const h = await empty.show();
    expect(h).toContain("No use case reaches this code, so there are no rules to test.");
    expect(h).toContain("All the code that changed belongs to a use case.");
    expect(h).toContain("The change does not add or modify test files.");
  });

  it("with only tests touched it says the product does not change, and shows the rules they hold and what each test file validates", async () => {
    const files = [{ path: "test/pause.spec.ts", from: null, status: "modified", additions: 1, deletions: 1, binary: false, test: true, kind: "test" }];
    const held = { id: "tienda/feat-sub|held", name: "Caso sostenido", who: null, feature: { id: "tienda/feat-sub", name: "Suscripciones" }, how: "reached", unaffected: 0, files: [], coverage: null, rules: [RULE({ id: "h1", text: "La regla sigue valiendo", how: "reached" })] };
    const testFiles = [{ path: "test/pause.spec.ts", status: "modified", cases: [], tests: [{ name: "pauses", line: 3 }], covers: [{ path: "src/pause.ts", line: null, by: "import" }] }];
    const v = mount({ hash: hashOf(ID, "tests"), detail: DETAIL({ files }), analysis: { status: "done", analysis: ANALYSIS({ cases: [], sustained: [held], withoutCase: [], testFiles }) } });
    const h = await v.show();
    expect(h).toContain("It does not change what the product does");
    expect(h).toContain("La regla sigue valiendo");
    expect(h).toContain(">pauses</p>");
    expect(h).toContain("the test file imports it");
    expect(h).toContain("Fulfilled by");
    expect(h).toContain("Verified by");
    expect(h).not.toContain("belongs to a use case");
  });

  it("with tests to review first, the test files of the change are still listed, each with its tests", async () => {
    const testFiles = [{ path: "test/banner.spec.ts", status: "added", cases: [], tests: [{ name: "desktop: all in a row, no dots", line: 3 }], covers: [] }];
    const v = mount({ hash: hashOf(ID, "tests"), analysis: { status: "done", analysis: { ...ALTERED(), testFiles } } });
    expect(await v.show()).toContain(">desktop: all in a row, no dots</p>");
  });
});

describe("Changes: Map", () => {
  it("draws the real 2D diagram of the endpoint it changes, marked, and leaves the step by step one click away", async () => {
    const v = mount({ hash: hashOf(ID, "map") }), A = ANALYSIS() as unknown as { map: { nodes: Array<{ id: string; type: string; state: string }>; cases: Array<{ paths: Array<{ endpoint: string | null }> }> } };
    const ep = A.map.cases.flatMap((c) => c.paths.map((p) => p.endpoint)).find(Boolean)!;
    const asked: Array<{ mode: string; id: string; marks(n: { id: string }): boolean }> = [];
    const V = v.window.viewerBrain as unknown as Record<string, unknown>;
    V["byId"] = { [ep]: { id: ep, t: "endpoint", n: "POST /pause" } };
    V["embed"] = (_: unknown, o: (typeof asked)[number]) => { asked.push(o); return true; };
    V["release"] = () => {};
    await v.show();
    expect(asked.at(-1)).toMatchObject({ mode: "solo", id: ep });
    for (const n of A.map.nodes) expect(asked.at(-1)!.marks(n), n.id).toBe(n.state !== "affected");
    expect(v.el("ch-tracebar").innerHTML).toContain("Full size");
    await v.click("mapview", "paths");
    expect(v.el("ch-mapmain").innerHTML).toContain("ch-step");
  });

  const open = async (o: Options = {}) => { const v = mount({ hash: hashOf(ID, "map"), ...o }); await v.show(); return { v, main: () => v.el("ch-mapmain").innerHTML, det: () => v.el("ch-mapdet").innerHTML }; };
  const steps = (h: string) => [...h.matchAll(/class="ch-step[^"]*"[^>]*data-k="([^"]+)"/g)].map((m) => m[1]);
  const plain = (h: string) => h.replace(/<wbr>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

  it("shows one use case, from the screen to the data, with the whole name and the file of each step", async () => {
    const { v, main } = await open();
    expect(v.el("ch-maplist").innerHTML.match(/data-a="mapcase"/g)).toHaveLength(3);
    expect(plain(v.el("ch-maplist").innerHTML)).toContain("Pausar una suscripción 2 rules with no test");
    const t = plain(main());
    for (const x of ["Screen", "Front", "Into the server", "Server", "Data", "POST /subscriptions/:id/pause con un nombre larguísimo que no entra", "pause.ts:3", "1 rule · with tests", "1 rule · no test", "4 of 4 lines covered", "subscriptions reads and writes", "SMTP external service"]) expect(t, x).toContain(x);
    expect(t).toContain("1 path. 2 of its 9 pieces change. 2 rules have no test.");
    // Each place the path goes to is a branch of its own.
    expect(main().match(/class="ch-mbr (first|last|one)"/g)).toHaveLength(2);
    // Nothing of the other cases is drawn.
    expect(steps(main())).not.toContain("n4");
  });

  it("folds the steps in a row that do not change, says how many they are, and opens them", async () => {
    const { v, main } = await open();
    expect(main()).toContain("+ 2 steps that do not change");
    expect(steps(main()).filter((x) => x === "n7")).toEqual([]);
    // One alone is shown: folding it would only hide its name.
    expect(steps(main())).toContain("n6");
    await v.click("mapfold", "p0f-0");
    expect(steps(main())).toContain("n7");
    await v.click("mapfold", "p0f-0");
    await v.click("mapall");
    expect(steps(main())).toContain("n7");
    expect(main()).not.toContain("that do not change</button>");
  });

  it("opens on the step whose rule has no test; another one shows its rules, its diff and its brain", async () => {
    const { v, det } = await open();
    expect(plain(det())).toContain("PauseSubscription.run Does not change tienda-api");
    expect(det()).toContain("Con un pago pendiente no se puede pausar");
    expect(det()).toContain("Untested");
    await v.click("mapsel", "n3");
    expect(plain(det())).toContain("Changes in this PR");
    expect(det()).toContain("See the diff");
    expect(det()).toContain("With a test");
    await v.click("mapsel", "n5");
    expect(det()).not.toContain("See the diff");
    expect(det()).toContain("No rule of this case points at this step.");
  });

  it("the other screens that get to the same endpoint are said and can be chosen", async () => {
    const { v, main } = await open();
    expect(main()).toContain("+ 1 other way here");
    expect(steps(main())).not.toContain("n8");
    await v.click("mapfold", "wp0");
    await v.click("mapway", "1|n3");
    expect(steps(main())).toContain("n8");
    expect(steps(main())).not.toContain("n1");
  });

  it("the case of the hash is the open one; a path with no endpoint and the code of no case have their place", async () => {
    const { v, main } = await open({ hash: hashOf(ID, "map", "?case=" + encodeURIComponent(CASE_R)) });
    expect(main()).toContain("Reanudar una suscripción");
    expect(main()).toContain("This path calls no endpoint.");
    expect(steps(main())).toEqual(["n1", "n4"]);
    await v.click("mapcase", "");
    expect(main()).toContain("Changed code in no use case");
    expect(steps(main())).toEqual(["n8"]);
  });

  it("says the rules left with no step, what else the screens call and what changes and is no step", async () => {
    const { v, main } = await open();
    expect(main()).toContain("Se avisa por mail");
    expect(main()).toContain("By hand");
    expect(plain(main())).toContain("for something else: GET /permissions");
    const rest = () => v.el("ch-maprest").innerHTML;
    expect(rest()).toContain("2 pieces in 1 file");
    expect(rest()).not.toContain("PauseInput");
    await v.click("maprest");
    expect(rest()).toContain("PauseInput, PauseOutput");
    expect(rest()).toContain("types&#60;x&#62;");
  });

  it("with many paths it shows the first ones and how many are left", async () => {
    const A = ANALYSIS(), one = (A.map.cases as Array<{ paths: object[] }>)[1]!.paths[0]!;
    const cases = [{ id: CASE_P, others: [], loose: [], paths: Array.from({ length: 12 }, () => one) }];
    const { v, main } = await open({ analysis: { status: "done", analysis: { ...A, map: { ...A.map, cases } } } });
    expect(main().match(/ch-mpath"/g)).toHaveLength(5);
    expect(main()).toContain("Show the other 7 paths");
    await v.click("mapmore");
    expect(main().match(/ch-mpath"/g)).toHaveLength(12);
  });

  it("with no use case it says why, with the notices of the engine", async () => {
    const { main } = await open({ analysis: { status: "done", analysis: ANALYSIS({ cases: [], map: { brains: [], nodes: [], edges: [], cases: [], unplaced: [], notices: ["the clone has no index of its code <x>"] } }) } });
    expect(main()).toContain("The map is empty");
    expect(main()).toContain("the clone has no index of its code &#60;x&#62;");
  });

  it("while the analysis works the map shows the stage; in Castellano the words of the design", async () => {
    const w = mount({ hash: hashOf(ID, "map"), analysis: { status: "working", stage: "index" } });
    expect(await w.show()).toContain("Indexing…");
    const es = mount({ hash: hashOf(ID, "map"), lang: "es" });
    await es.show();
    const all = es.all();
    for (const t of ["Casos de uso", "2 reglas sin test", "Mostrar todos los pasos", "Cambia en este PR", "Cambia en el PR relacionado", "No cambia", "Entrada al server", "+ 2 pasos sin cambios", "lee y escribe", "servicio externo", "Ver las pruebas del caso", "Cambió, pero no es un paso de ningún camino", "Pantalla", "Datos"]) expect(all, t).toContain(t);
  });
});

describe("Changes: what the server says", () => {
  const sayIn = (lang: string) => {
    const window = { brainI18n: { lang }, changesSay: null as null | ((t: string) => string) };
    new Function("window", CHANGES_TEXTS_JS)(window);
    return window.changesSay!;
  };
  it("is said in the viewer's language, with its data, and what is not known stays as it came", () => {
    const es = sayIn("es"), en = sayIn("en");
    expect(es("the tests were not run for this change")).toBe("Todavía no se corrieron los tests de este cambio");
    expect(es("shop-web is not indexed yet: run flowbrain brains apply web")).toBe("Shop-web todavía no está indexado: corré flowbrain brains apply web");
    expect(es("Bitbucket denied the read (403). Check that the credential is current and can read repositories and pull requests.")).toContain("(403)");
    expect(es("something new")).toBe("Something new");
    expect(en("the tests were not run for this change")).toBe("The tests were not run for this change");
  });
});
