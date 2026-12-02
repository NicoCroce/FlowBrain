import { describe, expect, it } from "vitest";
import { FILTERS_JS } from "../src/viewer-filters.js";
import { PRODUCT_JS } from "../src/viewer-product.js";

/** The Features catalog with a minimal DOM: it uses the same filter and statistics as the other list screens. */
type Listener = (ev: { target: Record<string, unknown> }) => void;
const feat = (id: string, tests = 0) => ({
  id, exposes: [], uses: [], code: [], files: 3, data: [], usesFeatures: [], usedBy: [],
  tests: tests ? [{ file: `${id}.test.ts`, cases: Array.from({ length: tests }, (_, i) => ({ name: `caso ${i}`, line: i + 1 })) }] : [],
});
function mount(lang?: "es") {
  const features = [feat("front/feat-agenda", 2), feat("back/feat-agenda"), feat("back/feat-cobros")];
  const byId: Record<string, { n: string; r: string | null }> = {
    "front/feat-agenda": { n: "Agenda", r: "Calendario del club" },
    "back/feat-agenda": { n: "Agenda", r: "Calendario del club" },
    "back/feat-cobros": { n: "Cobros", r: null },
  };
  const saved = new Map<string, string>();
  const sessionStorage = { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v) };
  const listeners: Record<string, Listener[]> = {};
  const root = { innerHTML: "", addEventListener(t: string, f: Listener) { (listeners[t] ??= []).push(f); } };
  const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const colorBrain = (v: string) => ({ front: "#111111", back: "#222222" })[v] ?? "";
  const window = { viewerBrain: { D: { features: features, edges: [] }, byId: byId, esc, brainColor: colorBrain }, filtersBrain: null as unknown, productBrain: null as null | { show(h: string): void }, brainI18n: lang ? { lang } : undefined };
  const document = { getElementById: (id: string) => (id === "product" ? root : null) };
  new Function("window", "document", "sessionStorage", FILTERS_JS)(window, document, sessionStorage);
  new Function("window", "document", "sessionStorage", PRODUCT_JS)(window, document, sessionStorage);
  window.productBrain!.show("/funcionalidades");
  const fire = (kind: string, target: Record<string, unknown>) => (listeners[kind] ?? []).forEach((f) => f({ target }));
  const button = (attrs: Record<string, string>) => ({ closest: () => ({ getAttribute: (k: string) => attrs[k] ?? null }) });
  return {
    page: () => root.innerHTML,
    touch: (attrs: Record<string, string>) => fire("click", button(attrs)),
    change: (id: string, value: string) => fire("change", { id, value }),
    write: (value: string) => fire("input", { id: "ft-q", value }),
    figures: () => [...root.innerHTML.matchAll(/<div class="fd-figure[^"]*"[^>]*><b[^>]*>([^<]+)<\/b><span>([^<]+)</g)].map((m) => `${m[1]} ${m[2]}`),
    cards: () => [...root.innerHTML.matchAll(/<h3><a [^>]*>([^<]+)<\/a><\/h3>/g)].map((m) => m[1]),
  };
}

describe("Features screen", () => {
  it("it has the figures, groups, search box, brain filter and statistics of the other screens", () => {
    const v = mount();
    expect(v.figures()).toEqual(["2 features", "3 cards, one per brain that has it", "1 no description", "1 untested"]);
    expect(v.page()).toContain('placeholder="Search by name or description…"');
    expect(v.page()).toContain("<h2>By brain</h2>");
    // The brain carries its color, the same as the 3D map, in the bar and on the card.
    expect(v.page()).toContain("background:#222222");
    expect(v.page()).toContain('<span class="pc" style="background:#111111"></span>front');
    expect(v.cards()).toEqual(["Agenda", "Cobros"]);
  });

  it("it filters by group, brain and text, and an empty state says why", () => {
    const v = mount();
    v.touch({ "data-fl": "ft", "data-group": "sintests" });
    expect(v.cards()).toEqual(["Cobros"]);
    v.touch({ "data-fl": "ft", "data-group": "sintests" });
    v.change("ft-brain", "front");
    expect(v.cards()).toEqual(["Agenda"]);
    v.write("cobros");
    v.change("ft-brain", "front");
    expect(v.page()).toContain("No feature matches brain front, text “cobros”.");
    expect(v.page()).toContain("Clear filters");
  });

  it("in Spanish: the same usual texts, with the unit's gender", () => {
    const v = mount("es");
    expect(v.figures()).toEqual(["2 funcionalidades", "3 fichas, una por cerebro que la tiene", "1 sin descripción", "1 sin tests"]);
    expect(v.page()).toContain('placeholder="Buscar por nombre o descripción…"');
    expect(v.page()).toContain("<h2>Por cerebro</h2>");
    v.write("cobros");
    v.change("ft-brain", "front");
    expect(v.page()).toContain("Ninguna funcionalidad coincide con cerebro front, texto «cobros».");
    expect(v.page()).toContain("Quitar filtros");
  });
});
