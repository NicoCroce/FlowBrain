import { beforeEach, describe, expect, it } from "vitest";
import { FILTERS_JS } from "../src/viewer-filters.js";
import { MAP_JS } from "../src/viewer-map.js";
import { PIECES_JS } from "../src/viewer-pieces.js";

/** A page with the two modules running: a feature that reads a table, the endpoint it exposes and a file with a class. */
function mount(more: { nodes?: object[]; features?: object[]; symbols?: unknown[] } = {}) {
  type Listener = (ev: unknown) => void;
  const el = () => {
    const on: Record<string, Listener[]> = {};
    return { innerHTML: "", hidden: false, classList: { toggle: () => {}, add: () => {}, remove: () => {} }, addEventListener: (e: string, f: Listener) => { (on[e] ??= []).push(f); }, querySelectorAll: () => [], scrollIntoView: () => {}, fire: (e: string, ev: unknown) => (on[e] ?? []).forEach((f) => f(ev)) };
  };
  const els: Record<string, ReturnType<typeof el>> = {};
  for (const id of ["product", "impact", "fidelity", "specs", "unassigned", "contracts", "drafts", "changes", "home", "graph", "app", "presets", "pz", "pz-rows"]) els[id] = el();
  const nodes = [
    { id: "feat-a", t: "feat", n: "Pay", o: "curated", r: "Pays" },
    { id: "svc-x:GET:/trace", t: "endpoint", n: "GET /trace", o: "parser", at: { method: "GET", path: "/trace" } },
    { id: "table-t", t: "table", n: "T", o: "parser" },
    { id: "repo-x:src/a.ts", t: "file", n: "src/a.ts", o: "parser" },
    ...((more.nodes ?? []) as Array<{ id: string; t: string; n: string; o: string }>),
  ];
  const D = {
    nodes, edges: [], brains: [], screens: [],
    dependencies: [["feat-a", "table-t", "reads_from"], ["svc-x:GET:/trace", "table-t", "reads_from"]],
    features: [{ id: "feat-a", code: [], walks: [], screens: [], exposes: ["svc-x:GET:/trace"], uses: [], data: [{ table: "table-t", reads: true }], implement: [], specs: [{ id: "r1", text: "It charges once.", files: ["repo-x:src/a.ts#L4"], tests: [] }] }, ...(more.features ?? [])],
    code: { files: [["repo-x:src/a.ts", [["Card", "class", 1], ["charge", "function", 3]]], ...(more.symbols ?? [])], call: [[1, 0, 5]], use: [], handler: [] },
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
    window, drawn, els,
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

});

describe("Code, the third tab of Features", () => {
  // What was chosen is kept in the tab: each test starts with nothing chosen.
  beforeEach(() => { if (typeof sessionStorage !== "undefined") sessionStorage.clear(); });
  const feature = (id: string, code: string[]) => ({ id, code, walks: [], screens: [], exposes: [], uses: [], data: [], implement: [], specs: [] });
  const file = (n: string) => ({ id: `repo-x:${n}`, t: "file", n, o: "parser" });
  /** Opens the tab. `press` clicks a control and `type` writes in the search; both return what is painted. */
  function code(more: Parameters<typeof mount>[0] = {}) {
    const v = mount(more), root = v.els["product"]!;
    v.go("/code");
    const target = (pz: string, k: string, value = "", link = false) => { const t = { value, getAttribute: (a: string) => (a === "data-pz" ? pz : a === "data-k" ? k : null), closest: (sel: string): unknown => (sel === "[data-pz]" || (link && sel === "a") ? t : null) }; return t; };
    return {
      html: root.innerHTML,
      press: (pz: string, k: string, link = false) => { root.fire("click", { target: target(pz, k, "", link) }); return v.els["pz"]!.innerHTML; },
      type: (q: string) => { root.fire("input", { target: target("find", "", q) }); return v.els["pz-rows"]!.innerHTML; },
    };
  }
  const groups = (h: string) => [...h.matchAll(/data-pz="open" data-k="([^"]+)" aria/g)].map((m) => m[1]);
  const row = (h: string, name: string) => h.split('class="pz-row"').find((x) => x.includes(`>${name}</a></b>`) || x.includes(`<b>${name}</b>`)) ?? "";

  it("one row per feature with its pieces by what they do, and a rule counts in the symbol that holds its line", () => {
    const v = code();
    expect(groups(v.html)).toEqual(["f:Pay|in", "f:Pay|do", "f:Pay|data"]);
    const h = v.press("open", "f:Pay|do");
    expect(h).toMatch(/charge<\/a>[\s\S]*?1 untested rule/);
    expect(h).toContain('href="#/impact/repo-x%3Asrc%2Fa.ts%23charge"');
    expect(h).toContain('href="#/n/repo-x%3Asrc%2Fa.ts?tab=code"');
    expect(groups(v.press("by", "type"))).toEqual(["t:endpoint", "t:class", "t:function", "t:table", "t:file"]);
  });

  it("the folders of a feature's page are its code; what several have is shared and what none has is common", () => {
    const { html } = code({
      nodes: [{ id: "feat-b", t: "feat", n: "Bill", o: "curated" }, { id: "feat-c", t: "feat", n: "Send", o: "curated" }, file("src/bill/b.ts"), file("src/billing.ts"), file("src/bill/sub/s.ts")],
      features: [feature("feat-b", ["repo-x:src/bill"]), feature("feat-c", ["repo-x:src/bill/sub/s.ts"])],
    });
    expect(row(html, "Bill")).toContain("2 pieces, 1 only its own");
    expect(row(html, "Send")).toContain("1 piece, none only its own");
    // "src/billing.ts" only starts with the same letters.
    expect(row(html, "Common code")).toContain("1 piece that no feature has as its own");
    expect(html).toMatch(/data-k="shared"[^>]*><b>1<\/b>/);
  });

  it("searching turns off the dots that do not match and leaves only the rows with a match", () => {
    const v = code({ nodes: [file("src/z.ts")] });
    const h = v.type("CHARGE");
    expect(h).toContain("1 of 2");
    expect(h).toContain("pz-off");
    expect(h).not.toContain("Common code");
    expect(v.type("nothing like it")).toContain("No piece matches");
  });

  it("the files are only counted: they do not open a list", () => {
    expect(row(code().html, "Pay")).toContain('<span class="pz-files">1 file</span>');
  });

  it("choosing types in the legend leaves only those in each feature, and says who has none", () => {
    const v = code({ nodes: [{ id: "feat-b", t: "feat", n: "Bill", o: "curated" }, file("src/b.ts")], features: [feature("feat-b", ["repo-x:src/b.ts"])], symbols: [["repo-x:src/b.ts", [["Bill", "class", 1]]]] });
    let h = v.press("type", "function");
    expect(groups(h)).toEqual(["f:Pay|all"]);
    expect(row(h, "Pay")).toContain("1 of 5 pieces");
    expect(h).toMatch(/data-k="function" aria-pressed="true"/);
    expect(h).toContain("1 feature has no pieces of the types you chose.");
    expect(h).toContain('data-pz="row" data-k="f:Pay|all"');
    // Any part of the row opens it, with every piece of the types chosen.
    const list = v.press("row", "f:Pay|all");
    expect(list).toContain("Pay · ");
    expect(list).toContain(">charge</a>");
    expect(list).not.toContain(">Card</a>");
    h = v.press("type", "table");
    expect(groups(h)).toEqual(["f:Pay|all", "f:Pay|all"]);
    expect(h).toContain(">charge</a>");
    expect(h).toContain(">T</a>");
    expect(v.press("row", "f:Pay|all")).not.toContain(">charge</a>");
    expect(groups(v.press("by", "type"))).toEqual(["t:function", "t:table"]);
    expect(groups(v.press("types", ""))).toHaveLength(5);
  });

  it("without types chosen the row does not open whole, and its name is always the link to the feature", () => {
    const v = code();
    expect(v.html).not.toContain('data-pz="row"');
    v.press("type", "function");
    expect(v.press("row", "f:Pay|all", true)).not.toContain(">charge</a>");
  });

  it("a type that this view does not have stops filtering instead of leaving it empty", () => {
    const v = code();
    v.press("by", "type");
    expect(groups(v.press("type", "file"))).toEqual(["t:file"]);
    expect(groups(v.press("by", "feat"))).toEqual(["f:Pay|in", "f:Pay|do", "f:Pay|data"]);
  });

  it("a feature with no code is counted, not left out in silence", () => {
    expect(code({ nodes: [{ id: "feat-b", t: "feat", n: "Bill", o: "curated" }], features: [feature("feat-b", [])] }).html).toContain("1 feature has no code assigned here.");
  });

  it("with too many pieces a dot stands for several, and it says so; the list still opens whole", () => {
    const v = code({ nodes: [file("src/big.ts")], symbols: [["repo-x:src/big.ts", Array.from({ length: 3000 }, (_, i) => [`f${i}`, "function", i + 1])]] });
    expect(v.html).toContain("Each dot is up to 5 pieces");
    expect(v.press("open", "common|do")).toContain("Show 500 more");
    let h = "";
    for (let i = 0; i < 6; i++) h = v.press("more", "function");
    expect(h.match(/class="nm"/g)).toHaveLength(3000);
  });
});
