import { describe, expect, it } from "vitest";
import { LOCALE_JS } from "../src/index.js";
import { GRAPH3D_JS } from "../src/viewer-3d.js";

/**
 * Phase 5 (interface audit, docs/auditoria/F-interfaz.md): what was fixed and can be tested without a browser.
 */
function keyboard() {
  let listener: ((ev: unknown) => void) | null = null;
  const document = { addEventListener: (t: string, fn: (ev: unknown) => void) => void (t === "keydown" ? (listener = fn) : null), querySelectorAll: () => [], getElementById: () => null, documentElement: { lang: "" } };
  new Function("window", "document", "localStorage", LOCALE_JS)({}, document, { getItem: () => null, setItem: () => {} });
  const keyLocal = (key: string, target: Record<string, unknown>, defaultPrevented = false) => {
    let prevented = false;
    listener!({ key, target, defaultPrevented, preventDefault: () => void (prevented = true) });
    return prevented;
  };
  return { key: keyLocal };
}
const element = (tag: string, role: string | null, extra: Record<string, unknown> = {}) => {
  const e = { tagName: tag, clicks: 0, getAttribute: (k: string) => (k === "role" ? role : null), click: () => void e.clicks++, ...extra };
  return e;
};

describe("interface: keyboard", () => {
  it("what presents itself as a button (role=button) is activated with Enter or Space, only once", () => {
    const { key: keyLocal } = keyboard();
    const figure = element("DIV", "button");
    expect(keyLocal("Enter", figure)).toBe(true);
    expect(keyLocal(" ", figure)).toBe(true);
    expect(figure.clicks).toBe(2);
    // If the screen already handled it (Specifications has its own handling), it is not repeated.
    keyLocal("Enter", figure, true);
    expect(figure.clicks).toBe(2);
    // Other keys, native buttons and diagram pieces (SVG, which has its own handling) are not touched.
    keyLocal("a", figure);
    const native = element("BUTTON", "button");
    keyLocal("Enter", native);
    const box = element("g", "button", { ownerSVGElement: {} });
    keyLocal("Enter", box);
    expect([figure.clicks, native.clicks, box.clicks]).toEqual([2, 0, 0]);
  });
});

describe("interface: 3D map", () => {
  it("the search box does not silently truncate and says when there is nothing", () => {
    expect(GRAPH3D_JS).toContain("data-all-res");
    expect(GRAPH3D_JS).toContain(" coincidencias");
    expect(GRAPH3D_JS).toContain("Nada del mapa se llama");
    expect(GRAPH3D_JS).not.toMatch(/\.slice\(0, 6\);\s*r\.innerHTML/);
  });
  it("the card counts connections with the same figure in the line and in the fold", () => {
    expect(GRAPH3D_JS).toContain('"Conexiones por cerebro · " + num(n.deg)');
    expect(GRAPH3D_JS).not.toContain('"Conexiones por cerebro · " + n.adj.length');
  });
  it("the chain's gaps include the calls the parser did not resolve, and all of them can be seen", () => {
    expect(GRAPH3D_JS).toContain("D.code.unresolved");
    expect(GRAPH3D_JS).toContain('data-tz-all="h"');
    expect(GRAPH3D_JS).toContain("Ninguno registrado");
  });
});
