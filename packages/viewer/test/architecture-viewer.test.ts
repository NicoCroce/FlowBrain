import { describe, expect, it } from "vitest";
import { ARCHITECTURE_JS } from "../src/viewer-architecture.js";
import { FILTERS_JS } from "../src/viewer-filters.js";

/** The Architecture screen with a minimal DOM (dec. 398): what it says of each thing, and why when there is nothing. */
type Listener = (ev: { target: Record<string, unknown> }) => void;
function mount(data: Record<string, unknown>, lang: "en" | "es" = "en") {
  const elements = new Map<string, { innerHTML: string; listeners: Record<string, Listener>; addEventListener(t: string, f: Listener): void }>();
  const el = (id: string) => elements.get(id) ?? elements.set(id, { innerHTML: "", listeners: {}, addEventListener(t, f) { this.listeners[t] = f; } }).get(id)!;
  const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const window = { viewerBrain: { D: data, byId: { "back/repo-a:src/x.ts": {} }, esc }, brainI18n: { lang }, architectureBrain: null as null | { show(): void; pending(f: (c: number) => boolean): number } };
  const storage = { getItem: () => null, setItem: () => undefined };
  new Function("window", "document", "sessionStorage", "localStorage", FILTERS_JS)(window, { getElementById: el }, storage, storage);
  new Function("window", "document", ARCHITECTURE_JS)(window, { getElementById: el });
  window.architectureBrain!.show();
  const press = (attrs: Record<string, string>) => el("architecture").listeners["click"]!({ target: { closest: (q: string) => (Object.keys(attrs).some((k) => q === `[${k}]`) ? { getAttribute: (k: string) => attrs[k] ?? null } : null) } });
  return { page: () => el("architecture").innerHTML, list: () => el("ar-list").innerHTML, press, pending: window.architectureBrain!.pending };
}
const X = "back/repo-a:src/x.ts", Y = "repo-a:src/index.ts";
const empty = { rules: [], bad: [], v: [], cy: [], l: [], sg: [], ce: [], none: 0, blind: {} };
const brain = {
  ...empty, c: 1, none: 3, blind: { cs: 4 },
  rules: [{ f: ["domain"], t: ["data"], n: 5, v: 1, w: "no <db>" }, { a: "src/{name}/**", i: 1, n: 0, v: 0 }], bad: ["architecture.yaml: rule 3: bad"],
  v: [{ r: 0, e: [X, 7, "repo-a:src/db.ts"], l: ["domain", "data"], t: 1 }],
  cy: [
    { k: "index", f: [X, Y], l: ["logic"], ex: [[X, 1, Y], [Y, 2, X]], cut: [[X, 1, Y]], th: [Y], ban: 1 },
    { k: "types", f: [X, Y], l: ["domain"], ex: [[X, 3, Y], [Y, 4, X]], cut: [[X, 3, Y]] },
    { k: "cycle", nk: 1, f: [X, Y], l: ["logic"], ex: [[X, 0, Y], [Y, 0, X]], cut: [[X, 0, Y]] },
  ],
  l: [["domain", "domain", 9], ["domain", "data", 1], ["data", "domain", 40]],
  sg: [{ f: "domain", n: "entry", a: 2, o: 30, ev: [[X, 9, Y]] }],
  ce: Array.from({ length: 40 }, (_, i) => ({ f: `repo-a:src/c${i}.ts`, l: "logic", u: 50 - i, r: 90, p: 1 })),
};
const data = { brains: [{ name: "front" }, { name: "back" }], structure: [{ ...empty, c: 0 }, brain] };

describe("Architecture screen", () => {
  it("says what each thing is, with its line and its card, in both languages", () => {
    const en = mount(data).page(), es = mount(data, "es").page();
    expect(en).toContain('<a href="#/n/back%2Frepo-a%3Asrc%2Fx.ts"><code>src/x.ts:7</code></a> → <code>src/db.ts</code>');
    expect(en).toContain("Domain must not depend on Data: no &#60;db&#62; · it only brings types");
    expect(es).toContain("Dominio no debe depender de Datos");
    expect(es).toContain("src/{name}/**: separados entre sí, salvo a través de su index");
    expect(en).toContain("it is closed by <code>src/index.ts</code>");
    expect(en).toContain("the project forbids it");
    expect(en).toContain("Only types go around");
    expect(en).toContain("this index does not say. Reindex the repo");
    expect(en).toContain("applies to no file");
    expect(en).toContain("back/architecture.yaml: rule 3: bad");
    expect(en).toContain("3 files have no layer");
    expect(en).toContain("4 .cs");
    expect(en).toContain('1 <span class="ar-broken"');
    expect(es).not.toMatch(/must not depend|Import cycle|Only types/);
  });

  it("filters by what it is, shows more on demand and counts what is pending by brain", () => {
    const v = mount(data);
    v.press({ "data-fl": "ar", "data-group": "central" });
    expect(v.page()).toContain("40 items match (most used)");
    expect(v.page()).toContain("Show 10 more");
    v.press({ "data-action": "more" });
    expect(v.list()).toContain("c39.ts");
    expect(v.list()).not.toContain("Show ");
    expect([v.pending(() => true), v.pending((c) => c === 0)]).toEqual([3, 0]);
  });

  it("without rules it says how to write them; without an index, why it is empty; with nothing found, too", () => {
    const none = mount({ brains: [], structure: [{ ...empty, c: 0 }] }).page();
    expect(none).toContain("no rules declared yet");
    expect(none).toContain("cycles: forbid");
    expect(none).toContain("No cycles, no broken rules");
    expect(mount({ brains: [], structure: null }).page()).toContain("There is no code index");
  });
});
