import { describe, expect, it } from "vitest";
import { FILTERS_JS } from "../src/viewer-filters.js";
import { SHELL_CSS, SHELL_JS } from "../src/viewer-shell.js";
import { viewerPage } from "../src/viewer.js";

/** What surrounds every screen: the side menu, the search, Home and the brain that is followed in all of them. */
describe("the viewer's shell", () => {
  const page = viewerPage({ nodes: [], edges: [], brains: [], initialTypes: [] });

  it("the menu reaches every section, each with its own fixed icon and the place for what is pending", () => {
    const menu = page.slice(page.indexOf('<nav id="menu"'), page.indexOf("</nav>"));
    const views = [...menu.matchAll(/data-view="(\w+)"/g)].map((m) => m[1]);
    expect(views).toEqual(["home", "changes", "graph", "product", "impact", "architecture", "specs", "contracts", "fidelity", "unassigned", "drafts"]);
    const icons = [...menu.matchAll(/data-view="\w+"><svg[^>]*><path d="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(icons).size).toBe(views.length);
    // The menu is folded from inside it, not from the header.
    expect(menu).toContain('id="menu-btn"');
    for (const v of views) expect(menu).toContain(`data-count="${v}"`);
    for (const id of ["home", "map-bar", "presets", "find-btn", "menu-btn", "menu-open", "shell-brain"]) expect(page.match(new RegExp(`id="${id}"`, "g"))).toHaveLength(1);
  });

  it("Home always opens with the system, and the path to a stable project comes right after", () => {
    const at = ["ho-hero\"", 'id="ho-path"', 'class="ho-cols"'].map((x) => SHELL_JS.indexOf(x, SHELL_JS.indexOf("home.innerHTML")));
    expect(at.every((x) => x > 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it("is plain JavaScript that asks nothing from the network", () => {
    expect(() => new Function(SHELL_JS)).not.toThrow();
    for (const s of [SHELL_JS, SHELL_CSS]) { expect(s).not.toContain("`"); expect(s).not.toContain("${"); expect(s).not.toMatch(/https?:\/\//); }
  });

  it("a brain that a screen had saved does not outlive the choice of all of them", () => {
    const sessionStorage = { getItem: () => JSON.stringify({ brain: "app" }), setItem: () => {} };
    const window: Record<string, unknown> = { viewerBrain: { esc: String, D: { brains: [{ name: "app" }, { name: "server" }] } } };
    new Function("window", "document", "sessionStorage", FILTERS_JS)(window, { getElementById: () => null }, sessionStorage);
    const FB = window["filtersBrain"] as { create(c: object): { filter(): unknown[] } };
    expect(FB.create({ pre: "a", key: "k", items: () => [{ c: "app" }, { c: "server" }], fields: [{ id: "brain", label: "Brain", of: (x: { c: string }) => x.c }] }).filter()).toHaveLength(2);
  });

  it("the chosen brain is one for every screen, whether it keeps it by name or by number", () => {
    const window: Record<string, unknown> = { viewerBrain: { esc: String, D: { brains: [{ name: "app" }, { name: "server" }] } } };
    new Function("window", "document", FILTERS_JS)(window, { getElementById: () => null });
    const FB = window["filtersBrain"] as { create(c: object): { S(): Record<string, string>; filter(): unknown[]; put(x: object): void }; follow(n: string): void; brain(): string; onBrain(f: (n: string) => void): void };
    const of = (x: { c: unknown }) => x.c;
    const byNumber = FB.create({ pre: "a", items: () => [{ c: 0 }, { c: 1 }, { c: 1 }], fields: [{ id: "brain", label: "Brain", of, labelOf: (v: string) => ["app", "server"][Number(v)] }] });
    const byName = FB.create({ pre: "b", items: () => [{ c: "app" }, { c: "server" }], fields: [{ id: "brain", label: "Brain", of }] });
    const told: string[] = [];
    FB.onBrain((n) => told.push(n));
    expect(byNumber.filter()).toHaveLength(3);
    FB.follow("server");
    expect(byNumber.filter()).toHaveLength(2);
    expect(byName.filter()).toEqual([{ c: "server" }]);
    // Chosen inside a screen, the others follow and the header is told.
    byNumber.put({ brain: "0" });
    expect(FB.brain()).toBe("app");
    expect(told).toEqual(["app"]);
    expect(byName.filter()).toEqual([{ c: "app" }]);
    // A brain that is not in the project does not leave the screens empty.
    FB.follow("other");
    expect(byName.filter()).toHaveLength(2);
  });
});
