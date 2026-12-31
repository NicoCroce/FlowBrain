import { describe, expect, it } from "vitest";
import { LEGACY_HASH_JS, LOCALE_JS, renderViewer } from "../src/index.js";

/** A minimal DOM: elements with attributes, `querySelectorAll` by attribute and the switch. */
function mount(saved: string | null = null, extra: Array<[string, string]> = []) {
  const store = new Map<string, string>([...(saved ? [["flowbrain.locale", saved] as [string, string]] : []), ...extra]);
  const localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
  const el = (attrs: Record<string, string>) => {
    const a = new Map(Object.entries(attrs));
    const classes = new Set<string>();
    return {
      textContent: "",
      getAttribute: (k: string) => a.get(k) ?? null,
      setAttribute: (k: string, v: string) => void a.set(k, v),
      classList: { toggle: (c: string, on: boolean) => void (on ? classes.add(c) : classes.delete(c)), contains: (c: string) => classes.has(c) },
    };
  };
  const nav = el({ "data-en": "Features", "data-es": "Funcionalidades" });
  const find = el({ "data-placeholder-en": "Search…", "data-placeholder-es": "Buscar…", placeholder: "Search…" });
  const buttons = [el({ "data-locale": "en" }), el({ "data-locale": "es" })];
  let click: ((ev: unknown) => void) | null = null;
  const sw = { addEventListener: (_: string, fn: (ev: unknown) => void) => void (click = fn) };
  const documentElement = { lang: "" };
  const document = {
    documentElement,
    getElementById: (id: string) => (id === "locale" ? sw : null),
    querySelectorAll: (sel: string) => {
      if (sel === "[data-en]") return [nav];
      if (sel === "[data-placeholder-en]") return [find];
      if (sel === "#locale [data-locale]") return buttons;
      return [];
    },
  };
  const window: { brainI18n?: { lang: string; L(en: string, es: string): string; num(n: number): string; onChange(fn: () => void): void; repaint: (() => void) | null; change(l: string): void } } = {};
  new Function("window", "document", "localStorage", LOCALE_JS)(window, document, localStorage);
  const touch = (lang: string) => click!({ target: { closest: () => buttons.find((b) => b.getAttribute("data-locale") === lang) } });
  return { I: window.brainI18n!, nav, find: find, buttons: buttons, store: store, documentElement, touch: touch };
}

describe("viewer language", () => {
  it("says what a step answers with: the cookie it clears or the session it ends, each once (dec. 419)", () => {
    const { I } = mount("es"), of = (I as unknown as { answers(p: object): string }).answers;
    expect(of({})).toBe("");
    expect(of({ answers: [{ line: 3, what: "clears_cookie", name: "sid" }, { line: 4, what: "ends_session" }, { line: 9, what: "ends_session" }] })).toBe("Responde al front: borra la cookie sid, cierra la sesión");
  });

  it("the keys this browser saved under the old Spanish names move to the English ones (the new one wins if both exist)", () => {
    const { store, I } = mount(null, [["flowbrain.idioma", "es"], ["flowbrain.sinasociar", "x"], ["flowbrain-m3-izq", "plegado"], ["flowbrain-m3-der", "320"], ["flowbrain.impacto", "old"], ["flowbrain.impact", "new"]]);
    expect(I.lang).toBe("es");
    expect(store.get("flowbrain.unassigned")).toBe("x");
    expect(store.get("flowbrain-m3-left")).toBe("folded");
    expect(store.get("flowbrain-m3-right")).toBe("320");
    expect(store.get("flowbrain.impact")).toBe("new");
    expect([...store.keys()].filter((k) => /idioma|sinasociar|izq|der$|impacto/.test(k))).toEqual([]);
  });

  it("by default, English", () => {
    const { I, nav, documentElement, buttons: buttons } = mount();
    expect(I.lang).toBe("en");
    expect(I.L("Features", "Funcionalidades")).toBe("Features");
    expect(nav.textContent).toBe("Features");
    expect(documentElement.lang).toBe("en");
    expect(buttons[0]!.classList.contains("on")).toBe(true);
    expect(I.num(1234)).toBe("1,234");
  });

  it("it starts in Spanish if that was saved", () => {
    const { I, nav, find: find, buttons: buttons } = mount("es");
    expect(I.lang).toBe("es");
    expect(nav.textContent).toBe("Funcionalidades");
    expect(find.getAttribute("placeholder")).toBe("Buscar…");
    expect(buttons[1]!.classList.contains("on")).toBe(true);
    expect(I.num(1234)).toBe((1234).toLocaleString("es"));
  });

  it("the switch changes everything without reloading: the static parts, what each screen registered and the open screen, and it is saved", () => {
    const { I, nav, find: find, store: store, documentElement, touch: touch } = mount();
    const seen: string[] = [];
    I.onChange(() => seen.push(`tabla:${I.L("Table", "Tabla")}`));
    I.repaint = () => seen.push(`pantalla:${I.L("Impact", "Impacto")}`);
    touch("es");
    expect(nav.textContent).toBe("Funcionalidades");
    expect(find.getAttribute("placeholder")).toBe("Buscar…");
    expect(documentElement.lang).toBe("es");
    expect(store.get("flowbrain.locale")).toBe("es");
    // First what each screen builds on load, then the open screen.
    expect(seen).toEqual(["tabla:Tabla", "pantalla:Impacto"]);
    touch("en");
    expect(nav.textContent).toBe("Features");
    expect(store.get("flowbrain.locale")).toBe("en");
    I.change("fr");
    expect(I.lang).toBe("en");
  });

  it("the page carries the EN/ES switch in the header and the static texts in both languages", () => {
    const html = renderViewer({ nodes: [], edges: [] } as never);
    expect(html).toContain('<html lang="en">');
    expect(html).toMatch(/<header id="header">[\s\S]*id="locale"[\s\S]*data-locale="en"[\s\S]*data-locale="es"[\s\S]*<\/header>/);
    expect(html).toContain('data-en="Features" data-es="Funcionalidades">Features</span>');
    expect(html).toContain('placeholder="Search table, endpoint, feature…"');
    // The language runs before any screen.
    expect(html.indexOf("window.brainI18n = I")).toBeLessThan(html.indexOf("window.viewerBrain ="));
  });
});

describe("old Spanish hash routes", () => {
  const legacyHash = new Function(`${LEGACY_HASH_JS}; return legacyHash;`)() as (h: string) => string | null;
  it("they redirect to the English ones, so old bookmarks keep working", () => {
    expect(legacyHash("/funcionalidades")).toBe("/features");
    expect(legacyHash("/grafo/x")).toBe("/graph/x");
    expect(legacyHash("/traza/a/b")).toBe("/trace/a/b");
    expect(legacyHash("/mapa/x")).toBe("/map/x");
    expect(legacyHash("/sin-asociar")).toBe("/unassigned");
    expect(legacyHash("/impacto/m1/afecta")).toBe("/impact/m1/affects");
    expect(legacyHash("/impacto/m1/depende")).toBe("/impact/m1/depends");
  });
  it("the new ones are left alone", () => {
    for (const h of ["/features", "/graph/x", "/impact/m1/affects", "/trace/x", "/unassigned", ""]) expect(legacyHash(h)).toBeNull();
  });
  it("the page applies it before routing", () => {
    expect(renderViewer({ nodes: [], edges: [] } as never)).toContain("legacyHash(h)");
  });
});
