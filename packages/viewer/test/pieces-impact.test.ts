import { describe, expect, it } from "vitest";
import { FILTERS_JS } from "../src/viewer-filters.js";
import { MAP_JS } from "../src/viewer-map.js";
import { PIECES_JS } from "../src/viewer-pieces.js";

/** A page with the two modules running: a feature that reads a table, the endpoint it exposes and a file with a class. */
function mount() {
  type Listener = (ev: unknown) => void;
  const el = () => {
    const on: Record<string, Listener[]> = {};
    return { innerHTML: "", hidden: false, classList: { toggle: () => {}, add: () => {}, remove: () => {} }, addEventListener: (e: string, f: Listener) => { (on[e] ??= []).push(f); }, querySelectorAll: () => [], scrollIntoView: () => {}, fire: (e: string, ev: unknown) => (on[e] ?? []).forEach((f) => f(ev)) };
  };
  const els: Record<string, ReturnType<typeof el>> = {};
  for (const id of ["product", "impact", "fidelity", "specs", "unassigned", "contracts", "drafts", "changes", "home", "graph", "app", "presets"]) els[id] = el();
  const nodes = [
    { id: "feat-a", t: "feat", n: "Pay", o: "curated", r: "Pays" },
    { id: "svc-x:GET:/trace", t: "endpoint", n: "GET /trace", o: "parser", at: { method: "GET", path: "/trace" } },
    { id: "table-t", t: "table", n: "T", o: "parser" },
    { id: "repo-x:src/a.ts", t: "file", n: "src/a.ts", o: "parser" },
  ];
  const D = {
    nodes, edges: [], brains: [], screens: [],
    dependencies: [["feat-a", "table-t", "reads_from"], ["svc-x:GET:/trace", "table-t", "reads_from"]],
    features: [{ id: "feat-a", code: [], walks: [], screens: [], exposes: ["svc-x:GET:/trace"], uses: [], data: [{ table: "table-t", reads: true }], implement: [], specs: [{ id: "r1", text: "It charges once.", files: ["repo-x:src/a.ts#L4"], tests: [] }] }],
    code: { files: [["repo-x:src/a.ts", [["Card", "class", 1], ["charge", "function", 3]]]], call: [[1, 0, 5]], use: [], handler: [] },
  };
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
  const location = { hash: "", replace(h: string) { this.hash = h; } };
  const drawn: string[] = [];
  const window: Record<string, unknown> = {
    viewerBrain: { D, byId, esc: (s: unknown) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;"), color: () => "#fff", embed: (_: unknown, o: { id: string }) => { drawn.push(o.id); return true; } },
    productBrain: { show: () => {} }, addEventListener: (_: string, f: () => void) => { window["go"] = f; }, scrollTo: () => {}, innerWidth: 1200,
  };
  const document = { getElementById: (id: string) => els[id] ?? (id === "pc-trace" ? { ...el() } : null), querySelectorAll: () => [] };
  for (const js of [FILTERS_JS, PIECES_JS, MAP_JS]) new Function("window", "document", "location", "navigator", js)(window, document, location, {});
  return {
    window, drawn,
    go: (h: string) => { location.hash = `#${h}`; (window["go"] as () => void)(); return els["impact"]!.innerHTML; },
  };
}

describe("Impact and code pieces, in sections by type", () => {
  it("Impact says what can break and what it needs, each type in its own section", () => {
    const v = mount(), p = v.go("/impact/table-t");
    expect(p).toContain("If you change T");
    const broken = p.slice(p.indexOf('id="im-affects"'), p.indexOf('id="im-depends"'));
    expect([...broken.matchAll(/data-type="(\w+)"/g)].map((m) => m[1])).toEqual(["feat", "endpoint"]);
    expect(p).toContain("Needs in order to work");
    expect(p).toContain("does not depend on other pieces in the graph");
  });

  it("with no piece chosen it opens on the product piece that most depend on", () => {
    expect(mount().go("/impact")).toContain("If you change T");
  });

  it("a piece's card has its tabs, and an id that ends like one is still the id", () => {
    const v = mount(), id = encodeURIComponent("svc-x:GET:/trace");
    expect(v.go(`/n/${id}`)).toContain('aria-current="page" href="#/n/svc-x%3AGET%3A%2Ftrace">Summary');
    v.go(`/n/${id}?tab=trace`);
    expect(v.drawn).toEqual(["svc-x:GET:/trace"]);
    const file = v.go(`/n/${encodeURIComponent("repo-x:src/a.ts")}?tab=tests`);
    expect(file).toContain("It charges once.");
    expect(file).toContain("Untested");
  });

  it("the pieces are split by type or by feature, and a rule counts in the symbol that holds its line", () => {
    const v = mount(), P = v.window["piecesBrain"] as { html(): string; handle(ev: object): boolean };
    const press = (pz: string, k: string) => P.handle({ target: { closest: () => ({ getAttribute: (a: string) => (a === "data-pz" ? pz : k) }) } });
    expect([...P.html().matchAll(/data-pz="open" data-k="([^"]+)"/g)].map((m) => m[1])).toEqual(["t|endpoint", "t|class", "t|function", "t|table", "t|file"]);
    press("open", "t|function");
    expect(P.html()).toMatch(/charge<\/a>[\s\S]*?1 untested/);
    press("by", "feat"); press("open", "f|Pay");
    expect(P.html()).toContain('data-k="f|Pay|function"');
  });
});
