import { describe, expect, it } from "vitest";
import { ARCHITECTURE_JS } from "../src/viewer-architecture.js";
import { FILTERS_JS } from "../src/viewer-filters.js";
import { SHELL_JS } from "../src/viewer-shell.js";

/** What the menu says of each section: a number, a check when nothing is left, a dash when it could not be measured (dec. 403). */
function mount(D: Record<string, unknown>, o: { lang?: "en" | "es"; drafts?: string; brain?: string } = {}) {
  const el = (): Record<string, unknown> => {
    const attrs: Record<string, string> = {};
    return { attrs, textContent: "", className: "", title: "", innerHTML: "", classList: { toggle() {}, add() {}, remove() {}, contains: () => true }, addEventListener() {}, querySelectorAll: () => [], setAttribute: (k: string, v: string) => void (attrs[k] = v), removeAttribute: (k: string) => void delete attrs[k], getAttribute: (k: string) => attrs[k] ?? null };
  };
  const counts = new Map<string, Record<string, unknown>>(), els = new Map<string, Record<string, unknown>>();
  const get = (m: typeof els, k: string) => m.get(k) ?? m.set(k, el()).get(k)!;
  const menu = { ...el(), querySelector: (q: string) => get(counts, /data-count="(\w+)"/.exec(q)![1]!) };
  const document = { body: el(), addEventListener() {}, getElementById: (id: string) => (id === "menu" ? menu : get(els, id)) };
  const window: Record<string, unknown> = {
    viewerBrain: { D, byId: {}, esc: String, onlyBrain() {} }, brainI18n: { lang: o.lang ?? "en" }, addEventListener() {},
    draftsBrain: { howMany: () => 0, state: () => o.drafts ?? "read" },
  };
  const storage = { getItem: () => null, setItem() {} }, location = { hash: "" };
  for (const js of [FILTERS_JS, ARCHITECTURE_JS, SHELL_JS]) new Function("window", "document", "location", "sessionStorage", "localStorage", js)(window, document, location, storage, storage);
  if (o.brain) (window["filtersBrain"] as { follow(n: string): void }).follow(o.brain);
  (window["shellBrain"] as { refresh(): void }).refresh();
  return (k: string) => { const e = get(counts, k); return [e["textContent"], e["className"], e["title"]]; };
}
const structure = (c: number, more = {}) => ({ rules: [], bad: [], v: [], cy: [], l: [], sg: [], ce: [], none: 0, blind: {}, c, ...more });
const drift = (c: number, more = {}) => ({ c, noEndpoint: [], noCalls: [], disputed: [], ambiguous: [], fields: null, ...more });
const rule = (more = {}) => ({ id: "r", tests: [{}], ...more });
const cycle = (more = {}) => ({ k: "index", f: ["r:a.ts", "r:index.ts"], l: [], ex: [], cut: [], th: ["r:index.ts"], ...more });
const clean = {
  brains: [{ name: "app" }, { name: "server" }], features: [{ id: "f", specs: [rule(), rule({ tests: [], manual: "by eye" })], cases: [] }],
  drift: [drift(0), drift(1)], structure: [structure(0), structure(1)], fidelity: { files: [{ to: "a", p: 100, c: 0 }] }, unassigned: [],
};
const ALL = ["specs", "contracts", "fidelity", "unassigned", "architecture", "drafts"];

describe("the check of the menu", () => {
  it("with nothing left, every section has its check and says what it means, in both languages", () => {
    for (const lang of ["en", "es"] as const) {
      const of = mount(clean, { lang });
      for (const k of ALL) expect(of(k), k).toEqual(["✓", "sb-n ok", expect.stringMatching(/\w{4}/)]);
    }
    expect(mount(clean, { lang: "es" })("specs")[2]).toContain("Todas las reglas tienen un test");
  });

  it("what is pending is still a number", () => {
    const of = mount({ ...clean, features: [{ id: "f", specs: [rule({ tests: [] })] }], structure: [structure(0, { cy: [cycle()] }), structure(1)], unassigned: [{ c: 0 }] });
    expect([of("specs")[0], of("architecture")[0], of("unassigned")[0]]).toEqual(["1", "1", "1"]);
    expect(of("specs")[1]).toBe("sb-n");
  });

  it("a cycle the project accepts is not pending", () => {
    expect(mount({ ...clean, structure: [structure(0, { cy: [cycle({ ok: 1 })] }), structure(1)] })("architecture")[0]).toBe("✓");
  });

  it("what could not be measured is never a check, and says why", () => {
    const bare = mount({ ...clean, features: [{ id: "f", specs: [rule()] }, { id: "g", specs: [] }], drift: null, structure: null, fidelity: null, unassigned: null }, { drafts: "failed" });
    for (const k of ALL) expect(bare(k).slice(0, 2), k).toEqual(["—", "sb-n na"]);
    expect(bare("specs")[2]).toBe("1 feature has no rules written");
    expect(mount({ ...clean, features: [{ id: "f", specs: [rule({ problem: "no" })] }] })("specs")[0]).toBe("—");
    expect(mount({ ...clean, structure: [structure(0, { blind: { cs: 4 } }), structure(1)] })("architecture")[0]).toBe("—");
    // Until the server answers it is not known: neither one nor the other.
    expect(mount(clean, { drafts: "waiting" })("drafts")[0]).toBe("");
  });

  it("speaks of the brain that is followed", () => {
    const half = { ...clean, drift: [drift(0)] };
    expect([mount(half)("contracts")[0], mount(half, { brain: "app" })("contracts")[0], mount(half, { brain: "server" })("contracts")[0]]).toEqual(["—", "✓", "—"]);
  });

  it("the check of contracts says how many calls could not be compared", () => {
    const of = mount({ ...clean, drift: [drift(0, { fields: { withDifferences: 0, notComparable: [{ calls: 2 }] } }), drift(1)] });
    expect(of("contracts")).toEqual(["✓", "sb-n ok", "Every contract adds up; 2 calls could not be compared"]);
  });
});
