import { describe, expect, it } from "vitest";
import { BACK_CSS, BACK_HTML, BACK_JS, CRUMBS_JS } from "../src/viewer-back.js";

/** A browser with its history: each entry keeps its address and its state. */
function mount(lang = "en") {
  const entries: { hash: string; state: unknown }[] = [{ hash: "#/", state: null }];
  let at = 0;
  const button = () => { const c = new Set(["hidden"]), on: Record<string, () => void> = {}, attrs: Record<string, string> = {}; return { title: "", textContent: "", on, attrs, classList: { toggle: (k: string, v: boolean) => void (v ? c.add(k) : c.delete(k)), has: (k: string) => c.has(k) }, setAttribute: (k: string, v: string) => void (attrs[k] = v), addEventListener: (t: string, f: () => void) => void (on[t] = f) }; };
  const btn = button(), to = button(), location = { get hash() { return entries[at]!.hash; } };
  const NAMES: Record<string, string> = { product: "Features", specs: "Specifications", changes: "Changes", home: "Home" };
  const document = { getElementById: (id: string) => (id === "back-btn" ? btn : to), addEventListener() {}, querySelector: (q: string) => ({ textContent: NAMES[/data-view="(\w+)"/.exec(q)![1]!] }), documentElement: { scrollHeight: 9000 } };
  const view = (h: string) => (/^#\/(f|c|features)/.test(h) ? "product" : /^#\/specs/.test(h) ? "specs" : /^#\/change/.test(h) ? "changes" : "home");
  const run = () => {
    const window: Record<string, unknown> = {
      viewerBrain: { byId: { "web/feat-a": { n: "Checkout" } } }, caseBrain: { name: () => "Pay" }, changesBrain: { title: () => "Fix the total" }, brainI18n: { lang },
      history: { get state() { return entries[at]!.state; }, replaceState: (s: unknown) => { entries[at]!.state = structuredClone(s); }, back: () => { at--; enter(); } }, addEventListener() {}, scrollTo() {}, scrollY: 0, innerHeight: 800,
    };
    new Function("window", "document", "location", BACK_JS)(window, document, location);
    return window["backBrain"] as { enter(v: string): void };
  };
  let brain = run();
  const enter = () => brain.enter(view(location.hash));
  enter();
  return {
    go: (hash: string) => { entries.splice(at + 1); entries.push({ hash, state: null }); at++; enter(); },
    back: () => btn.on["click"]!(), reload: () => { brain = run(); enter(); }, again: enter,
    says: () => (btn.classList.has("hidden") ? "" : to.textContent), hash: () => location.hash,
  };
}

describe("the way back", () => {
  it("says where it leads, step by step, until where one started", () => {
    const v = mount();
    expect(v.says()).toBe("");
    v.go("#/f/web%2Ffeat-a");
    expect(v.says()).toBe("Back to Home");
    v.go("#/f/web%2Ffeat-a?tab=tests");
    v.go("#/c/feat-a%7Cpay");
    expect(v.says()).toBe("Back to Checkout · Tests");
    v.go("#/specs/web%2Ffeat-a?case=x");
    expect(v.says()).toBe("Back to Pay");
    v.back(); v.back();
    expect([v.hash(), v.says()]).toEqual(["#/f/web%2Ffeat-a?tab=tests", "Back to Checkout"]);
    v.back(); v.back();
    expect([v.hash(), v.says()]).toEqual(["#/", ""]);
  });

  it("outlives a reload, and drawing the same screen again adds nothing", () => {
    const v = mount();
    v.go("#/change/web~pr~1/tests");
    v.go("#/f/web%2Ffeat-a");
    v.reload(); v.again();
    expect(v.says()).toBe("Back to Fix the total · Tests");
    v.back();
    expect(v.says()).toBe("Back to Home");
  });

  it("speaks the viewer's language", () => {
    const v = mount("es");
    v.go("#/f/web%2Ffeat-a?tab=tests"); v.go("#/specs");
    expect(v.says()).toBe("Volver a Checkout · Pruebas");
  });

  it("the route escapes its texts and only links the steps before", () => {
    const crumbs = new Function("esc", "L", `${CRUMBS_JS}\nreturn crumbs;`)((s: string) => s.replace(/</g, "&lt;"), (en: string) => en) as (x: string[][]) => string;
    expect(crumbs([["Features", "#/features"], ["<b>"]])).toMatch(/<a href="#\/features">Features<\/a><i aria-hidden="true">›<\/i><span aria-current="page" title="&lt;b>">&lt;b><\/span>/);
  });

  it("is plain JavaScript that asks nothing from the network", () => {
    for (const s of [BACK_JS, BACK_CSS, BACK_HTML, CRUMBS_JS]) { expect(s).not.toContain("`"); expect(s).not.toContain("${"); expect(s).not.toMatch(/https?:\/\//); }
  });
});
