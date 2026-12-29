import { describe, expect, it } from "vitest";
import { SPOTLIGHT_JS } from "../src/viewer-spotlight.js";

/** A page as small as the script needs: elements with parent, children and classes. */
class El {
  children: El[] = []; parentElement: El | null = null; cls = new Set<string>(); attrs: Record<string, string> = {}; scrolled: unknown = null; style: Record<string, string> = {};
  classList = { add: (c: string) => void this.cls.add(c), remove: (...c: string[]) => c.forEach((x) => this.cls.delete(x)) };
  constructor(public id: string, public tagName = "DIV", ...kids: El[]) { kids.forEach((k) => this.append(k)); }
  append(k: El) { k.parentElement = this; this.children.push(k); }
  contains(x: El | null): boolean { return !!x && (x === this || this.contains(x.parentElement)); }
  all(): El[] { return [this, ...this.children.flatMap((c) => c.all())]; }
  hasAttribute(k: string) { return k in this.attrs; }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  scrollIntoView(o: unknown) { this.scrolled = o; }
  focus() {}
}
function page() {
  const rule = new El("rule"), other = new El("other"), one = new El("case", "SECTION", rule, other), list = new El("list", "DIV", one, new El("case2"));
  const body = new El("body", "BODY", new El("header", "HEADER", new El("nav")), list, new El("request-panel", "ASIDE"), new El("", "SCRIPT"));
  const on: Record<string, Array<(ev: object) => void>> = {}, listen = (t: string, f: (ev: object) => void) => { (on[t] ??= []).push(f); };
  let changed = () => {};
  const timers: Array<() => void> = [];
  const document = { body, querySelectorAll: () => body.all().filter((e) => e.cls.size), getElementById: () => null, addEventListener: listen };
  const window = { addEventListener: listen, innerHeight: 800, getComputedStyle: (e: El) => ({ position: e.id === "header" ? "sticky" : "static" }) } as unknown as { spotlightBrain: { on(f: () => El | null): boolean; off(): void } };
  class MutationObserver { constructor(f: () => void) { changed = f; } observe() {} disconnect() { changed = () => {}; } }
  new Function("window", "document", "MutationObserver", "setTimeout", "clearTimeout", SPOTLIGHT_JS)(window, document, MutationObserver, (f: () => void) => timers.push(f), () => {});
  return { window, rule, one, list, body, dim: () => body.all().filter((e) => e.cls.has("spot-dim")).map((e) => e.id), fire: (t: string, ev: object = {}) => on[t]!.forEach((f) => f(ev)), repaint: () => { changed(); timers.splice(0).forEach((f) => f()); } };
}

describe("the spotlight", () => {
  it("dims everything but the piece, what holds it and the agent panel, and brings it into view", () => {
    const p = page();
    expect(p.window.spotlightBrain.on(() => p.rule)).toBe(true);
    expect(p.dim()).toEqual(["nav", "other", "case2"]);
    expect(p.rule.scrolled).toEqual({ block: "center" });
  });
  it("a click anywhere, Escape or another screen take it away", () => {
    for (const [t, ev] of [["click", {}], ["keydown", { key: "Escape" }], ["hashchange", {}]] as const) {
      const p = page();
      p.window.spotlightBrain.on(() => p.rule);
      p.fire("keydown", { key: "a" });
      expect(p.dim()).not.toEqual([]);
      p.fire(t, ev);
      expect(p.dim(), t).toEqual([]);
      expect(p.rule.cls.size).toBe(0);
    }
  });
  it("follows the piece when the screen is repainted, and dims nothing if it is gone", () => {
    const p = page();
    let now: El | null = p.rule;
    p.window.spotlightBrain.on(() => now);
    p.one.children = [];
    p.rule.parentElement = null;
    now = new El("rule again");
    p.one.append(now); p.one.append(new El("new one"));
    p.repaint();
    expect(now.cls.has("spot-on")).toBe(true);
    expect(p.dim()).toEqual(["nav", "new one", "case2"]);
    now.parentElement = null; p.one.children = []; now = null;
    p.repaint();
    expect(p.dim()).toEqual([]);
  });
  it("what arrives late does not push it out of view, unless the person already moved the page", () => {
    const p = page();
    p.window.spotlightBrain.on(() => p.rule);
    p.rule.scrolled = null; p.repaint();
    expect(p.rule.scrolled).toEqual({ block: "center" });
    p.fire("wheel"); p.rule.scrolled = null; p.repaint();
    expect(p.rule.scrolled).toBeNull();
    expect(p.rule.cls.has("spot-on")).toBe(true);
  });
  it("with nothing to show it dims nothing", () => {
    const p = page();
    expect(p.window.spotlightBrain.on(() => null)).toBe(false);
    expect(p.dim()).toEqual([]);
  });
});
