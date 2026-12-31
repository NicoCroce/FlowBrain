import { describe, expect, it } from "vitest";
import { FILTERS_JS } from "../src/viewer-filters.js";
import { NEURON_CSS, NEURON_JS } from "../src/viewer-neuron.js";
import { SHELL_JS } from "../src/viewer-shell.js";

/** Home (dec. 444): your changes with what they are, and the product as one neuron per feature. */
type Row = Record<string, unknown>;
function mount(D: Row, o: { lang?: "en" | "es"; open?: Row; dev?: Record<string, number>; later?: Record<string, boolean> } = {}) {
  const el = (): Row => ({ innerHTML: "", textContent: "", className: "", title: "", classList: { toggle() {}, add() {}, remove() {}, contains: () => false }, addEventListener() {}, querySelectorAll: () => [], setAttribute() {}, removeAttribute() {}, focus() {} });
  const els = new Map<string, Row>(), counts = new Map<string, Row>(), on: Array<(ev: object) => void> = [];
  const get = (m: typeof els, k: string) => m.get(k) ?? m.set(k, el()).get(k)!;
  const menu = { ...el(), querySelector: (q: string) => get(counts, /data-count="(\w+)"/.exec(q)![1]!) };
  const document = { body: el(), querySelector: () => null, addEventListener: (t: string, f: (ev: object) => void) => { if (t === "click") on.push(f); }, getElementById: (id: string) => (id === "menu" ? menu : get(els, id)) };
  const byId = Object.fromEntries(((D["features"] ?? []) as Row[]).map((f) => [f["id"], { n: f["name"], c: f["c"] ?? 0, r: f["text"] ?? "" }]));
  const window: Row = {
    viewerBrain: { D, byId, esc: (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`), onlyBrain() {}, embed() {} }, brainI18n: { lang: o.lang ?? "en" }, addEventListener() {}, FLOWBRAIN_EDITING: { token: "t" },
    changesBrain: { open: () => o.open ?? null }, specsBrain: { toDevelop: () => o.dev ?? {} }, pathBrain: { writing: () => false, paint() {}, waiting: () => o.later ?? {} },
  };
  const storage = { getItem: () => null, setItem() {} };
  for (const js of [FILTERS_JS, NEURON_JS, SHELL_JS]) new Function("window", "document", "location", "sessionStorage", "localStorage", js)(window, document, { hash: "" }, storage, storage);
  (window["shellBrain"] as { home(): void }).home();
  return {
    product: () => String(get(els, "ho-product")["innerHTML"]), changes: String(get(els, "ho-todo")["innerHTML"]), count: (k: string) => get(counts, k), draw: (window["neuronBrain"] as { draw(p: object, s: string, t: string): string }).draw,
    actor: (k: string) => on.forEach((f) => f({ target: { closest: (q: string) => (q === "[data-shell]" ? { getAttribute: (a: string) => ({ "data-shell": "actor", "data-k": k })[a] ?? null } : null) } })),
  };
}
const feature = (id: string, name: string, more: Row = {}) => ({ id, name, cases: [], specs: [], screens: [], exposes: [], data: [], ...more });
const who = (...xs: string[]) => xs.map((w) => ({ who: w }));
const names = (html: string) => [...html.matchAll(/<span><b>(.*?)<\/b>/g)].map((m) => m[1]);
const chips = (html: string) => [...html.matchAll(/data-k="([^"]*)" aria-pressed="\w+">([^<]*) <small>(\d+)/g)].map((m) => `${m[2]} ${m[3]}`);

describe("enter through the product", () => {
  const D = { brains: [{ name: "app" }, { name: "server" }], features: [
    feature("a/docs", "My documents", { screens: ["s1"], cases: who("Empleado", "Empleado con un documento que requiere firma"), specs: [{ tests: [{}] }, { tests: [] }] }),
    feature("b/docs", "My documents", { c: 1, exposes: ["GET /a", "POST /b"], data: [{ table: "t1" }, { table: "t1" }], cases: who("Administrador de la empresa"), specs: [{ tests: [], manual: "by eye" }] }),
    feature("a/login", "Login", { cases: who("Empleado o administrador con cuenta") }),
    feature("a/cron", "Report", { cases: who("El sistema, todos los días a las 9") }),
    feature("a/old", "Old", { cases: who("Nadie hoy (ninguna operación lo ofrece)") }),
  ] };

  it("a feature of several brains is one, with the pieces of all of them", () => {
    const html = mount(D, { dev: { "b/docs": 2 } }).product();
    expect(names(html)).toEqual(["My documents", "Login", "Old", "Report"]);
    expect(html).toContain('aria-label="1 screen, 2 endpoints, 1 table"');
    expect(html).toContain("1 of 3 rules with a test, 1 by hand");
    expect(html).toContain("2 to fix in the code");
    expect(html).toContain("No screens, endpoints or tables");
  });

  it("is filtered by who uses it, read from the use cases in the words of each project", () => {
    const v = mount(D);
    expect(chips(v.product())).toEqual(["All 4", "Administrador 2", "Empleado 2", "Sistema 1"]);
    v.actor("sistema");
    expect(names(v.product())).toEqual(["Report"]);
    const en = mount({ features: [feature("x", "X", { cases: who("Logged-in user with two companies") }), feature("y", "Y", { cases: who("User", "Company administrator") }), feature("z", "Z", { cases: who("Administrator") })] });
    expect(chips(en.product())).toEqual(["All 3", "Administrator 2", "User 2"]);
    // With nobody written there is nothing to choose, and every feature is there.
    const bare = mount({ features: [feature("x", "X"), feature("y", "Y")] }).product();
    expect(bare).not.toContain("ho-chips");
    expect(names(bare)).toHaveLength(2);
  });

  it("the neuron has one tip per piece, however many, and is always the same drawing", () => {
    const { draw } = mount({});
    const tips = (svg: string) => [...svg.matchAll(/class="ne-tip" d="([^"]*)"/g)].reduce((n, m) => n + m[1]!.split("M").length - 1, 0);
    for (const p of [{ screen: 1 }, { screen: 1, endpoint: 12, table: 5 }, { endpoint: 90 }]) expect(tips(draw(p, "x", ""))).toBe(Object.values(p).reduce((a: number, b) => a + b, 0));
    expect(draw({ endpoint: 7 }, "x", "")).toBe(draw({ endpoint: 7 }, "x", ""));
    expect(draw({ endpoint: 7 }, "x", "")).not.toBe(draw({ endpoint: 7 }, "y", ""));
    expect(draw({}, "x", "") + draw({ endpoint: 90 }, "", "")).not.toMatch(/NaN|undefined/);
    for (const s of [NEURON_JS, NEURON_CSS]) { expect(s).not.toContain("`"); expect(s).not.toContain("${"); }
  });
});

describe("your changes, in Home", () => {
  const current = { title: "x", branch: "fix/<a>", why: "3 uncommitted files", href: "#/change/1", repo: "", clash: false, base: "main", dirty: 3, files: { product: 2, technology: 1 }, over: { number: 84 } };
  const others = Array.from({ length: 8 }, (_, i) => ({ title: `b${i}`, href: "#", pr: null, why: "1 commit with no PR", clash: i === 0, base: "main", when: "Today", repo: "" }));

  it("says what is uncommitted, and that its pull request already went in", () => {
    const html = mount({}, { open: { current, others, merged: [{ title: "Up", number: 84, url: "https://x/84", when: "Today", repo: "" }], total: 9 } }).changes;
    expect(html).toContain("fix/&#60;a&#62;");
    expect(html).toContain("None of it is code");
    expect(html).toContain("PR 84 of this branch was already merged");
    expect(html).toContain("Conflicts with main");
    expect(html).toContain("PR 84 · Today");
    // What is not shown is said.
    expect(html.match(/class="ho-br"/g)).toHaveLength(6);
    expect(html).toContain("the latest 6 of 8");
    expect(html).toContain("See the 9 open");
  });

  it("with code among them it does not say otherwise, and without changes it says so", () => {
    expect(mount({}, { open: { current: { ...current, files: { code: 1, product: 2 }, over: null } } }).changes).not.toMatch(/None of it|already merged/);
    expect(mount({}, { open: {} }).changes).toContain("No open changes.");
  });
});

it("a number of the menu that can wait goes grey and says it", () => {
  const D = { features: [feature("f", "F", { specs: [{ tests: [] }] })] };
  expect(mount(D, { later: { specs: true } }).count("specs")).toMatchObject({ textContent: "1", className: "sb-n later", title: "1 untested rules: can wait" });
  expect(mount(D).count("specs")).toMatchObject({ className: "sb-n" });
});
