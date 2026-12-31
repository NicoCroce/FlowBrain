import { afterEach, describe, expect, it, vi } from "vitest";
import { STABLE_ASKS } from "@flowbrain/core";
import { ARCHITECTURE_JS } from "../src/viewer-architecture.js";
import { FILTERS_JS } from "../src/viewer-filters.js";
import { PATH_CSS, PATH_JS } from "../src/viewer-path.js";

/** The path to a stable project, in Home (dec. 407): the order, one next step, and what each project asks. */
type Zero = (k: string) => { ok: boolean; says: string } | null;
function mount(D: Record<string, unknown>, o: { counts?: Record<string, number>; zero?: Zero; lang?: "en" | "es"; brain?: number; editing?: object | null } = {}) {
  const els = new Map<string, { innerHTML: string; addEventListener(): void }>(), on: Record<string, (ev: object) => void> = {};
  const document = { getElementById: (id: string) => els.get(id) ?? els.set(id, { innerHTML: "", addEventListener() {} }).get(id), addEventListener: (t: string, f: (ev: object) => void) => void (on[t] = f) };
  const byId = Object.fromEntries(((D["features"] ?? []) as Array<{ id: string; c?: number }>).map((f) => [f.id, { n: `Name of ${f.id}`, c: f.c ?? 0 }]));
  const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const window: Record<string, unknown> = { viewerBrain: { D, byId, esc }, brainI18n: { lang: o.lang ?? "en" }, FLOWBRAIN_EDITING: o.editing === undefined ? { token: "t" } : o.editing };
  const storage = { getItem: () => null, setItem() {} };
  for (const js of [FILTERS_JS, ARCHITECTURE_JS, PATH_JS]) new Function("window", "document", "sessionStorage", "localStorage", js)(window, document, storage, storage);
  const P = window["pathBrain"] as { html(o: object): string; waiting(o: object): Record<string, boolean> };
  const html = P.html({ counts: { fidelity: 0, drafts: 0, contracts: 0, unassigned: 0, ...o.counts }, zero: o.zero ?? (() => ({ ok: true, says: "" })), inBrain: (c: number) => o.brain === undefined || c === o.brain });
  const press = (at: Record<string, string>) => on["click"]!({ target: { closest: () => ({ getAttribute: (a: string) => at[a] ?? null }) } });
  return { html, now: () => els.get("ho-path")!.innerHTML, check: (k: string, asked: boolean) => press({ "data-pt-ask": k, "data-pt-on": asked ? "1" : "0" }), step: (k: string) => press({ "data-pt-step": k }), waiting: (o2: object) => P.waiting(o2) };
}
const structure = (c: number, more = {}) => ({ rules: [{ f: ["domain"], t: ["data"], n: 5, v: 1, s: "x" }], bad: [], v: [], cy: [], l: [], sg: [], ce: [], none: 0, blind: {}, pr: [], un: [], co: [], st: { ...STABLE_ASKS }, c, ...more });
const broken = [{ r: 0, e: ["app/repo-a:src/x.ts", 7, "repo-a:src/db.ts"], l: ["domain", "data"] }];
const rule = (file: string, more = {}) => ({ id: "r", tests: [], files: [`${file}#L3`], text: "t", ...more });
const project = (st = {}) => ({
  brains: [{ name: "app" }, { name: "server" }],
  features: [{ id: "f", specs: [rule("repo-a:src/x.ts"), rule("app/repo-a:src/db.ts"), rule("repo-a:src/x.ts", { manual: "by eye" }), rule("repo-a:src/other.ts")] }, { id: "g", c: 1, specs: [rule("repo-a:src/x.ts", { tests: [{}] })] }],
  structure: [structure(0, { v: broken, pr: [{ s: "p", f: ["domain"], t: ["logic"], n: 3, o: 12 }], st: { ...STABLE_ASKS, ...st } }), structure(1, { st: { ...STABLE_ASKS, ...st } })],
});
const nextOf = (html: string) => /pt-next.*?<b>(.*?)<\/b>/.exec(html)?.[1];

describe("the path to a stable project", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("has one next step: the first thing left, in the order that makes the next one safer", () => {
    const at = (counts = {}, st = {}) => nextOf(mount(project(st), { counts }).html);
    expect(at({ fidelity: 2, contracts: 3 })).toBe("Complete what was not understood");
    expect(at({ contracts: 3 })).toBe("Decide the proposed rules");
    expect(at({ contracts: 3 }, { define: false })).toBe("Cover what will move with tests");
    expect(at({ contracts: 3 }, { define: false, near: false })).toBe("Solve the imports that break a rule");
    // A step of which nothing is asked is neither done nor pending.
    expect(mount(project({ fidelity: false, drafts: false })).html).toContain("0 of 3 steps done");
    const { html } = mount(project(), { counts: { contracts: 3 }, lang: "es" });
    expect(html.match(/class="pt-next"/g)).toHaveLength(1);
    expect(html).toContain("1 de 4 pasos listos");
    for (const t of ["Entenderlo", "Definir qué está bien", "Proteger lo que se va a mover", "Corregir"]) expect(html).toContain(t);
    expect(html).toContain('href="#/architecture/define"');
  });

  it("asks a test only for the rules in the code that will be fixed; the rest can wait", () => {
    const { html } = mount(project());
    expect(html).toContain("2 rules without a test in the code that will be fixed");
    expect(html).toContain('<a href="#/specs/f">Name of f</a> <small>app · 2</small>');
    expect(html).toMatch(/1 other rule without a test<\/a> <small>can wait/);
    // With nothing to fix there is nothing to protect first.
    expect(mount({ ...project(), structure: [structure(0), structure(1)] }).html).not.toContain("in the code that will be fixed</a>");
  });

  it("is stable when nothing of what it asks is left, and never by what could not be measured", () => {
    const calm = { ...project(), structure: [structure(0), structure(1)] };
    const { html } = mount(calm, { counts: { unassigned: 9 } });
    expect(html).toContain("It is stable, by what this project asks");
    expect(html).toContain("9 files with no feature");
    expect(nextOf(html)).toBeUndefined();
    const blind = mount(calm, { zero: (k) => (k === "contracts" ? { ok: false, says: "no <index>" } : { ok: true, says: "" }) }).html;
    expect(blind).not.toContain("It is stable");
    expect(blind).toContain("Not measured: no &#60;index&#62;");
    expect(blind).toContain("being able to measure the rest");
    // A static page never has the drafts: that is not a lack of the project.
    expect(mount(calm, { editing: null, zero: (k) => (k === "drafts" ? { ok: false, says: "x" } : { ok: true, says: "" }) }).html).toContain("It is stable");
  });

  it("what got worse goes before everything, and without a baseline it says so", () => {
    const worse = { ...project(), structure: [structure(0, { v: [{ ...broken[0], w: 1 }], bl: { date: "2026-12-01", solved: 0 } }), structure(1, { bl: { date: "2026-12-01", solved: 0 } })] };
    const { html } = mount(worse, { counts: { fidelity: 3 } });
    expect(nextOf(html)).toBe("Undo what got worse");
    expect(html).toContain("1 new problem since the baseline");
    expect(html).not.toContain("take today as the baseline");
    expect(mount(project()).html).toContain("take today as the baseline");
  });

  it("shows the step it is at, and the one that is chosen", () => {
    const v = mount(project()), shown = (h: string) => [...h.matchAll(/data-pt-panel="(\w+)">/g)].map((m) => m[1]);
    expect(shown(v.html)).toEqual(["define"]);
    v.step("fix");
    expect(shown(v.now())).toEqual(["fix"]);
    expect(v.now()).toContain('data-pt-step="fix" aria-pressed="true"');
  });

  it("tells the menu which numbers speak only of what can wait", () => {
    const o = { counts: { fidelity: 2, contracts: 3 }, zero: () => ({ ok: true, says: "" }), inBrain: () => true };
    expect(mount(project({ contracts: false })).waiting(o)).toEqual({ fidelity: false, contracts: true, specs: false, architecture: false });
  });

  it("speaks of the brain that is followed", () => {
    expect(mount(project(), { brain: 1 }).html).toContain("It is stable");
  });

  it("what it asks is changed in every brain that is followed, and a mistake is said", async () => {
    const post = vi.fn((_: string, _o: { body: string }) => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }));
    vi.stubGlobal("fetch", post);
    const v = mount(project());
    v.check("define", false);
    await vi.waitFor(() => expect(v.now()).toContain("Saved."));
    expect(post.mock.calls.map((c) => JSON.parse(c[1].body))).toEqual(["app", "server"].map((brain) => ({ type: "stable", brain, ask: "define", asked: false })));
    expect(nextOf(v.now())).toBe("Cover what will move with tests");
    expect(v.now()).toMatch(/1 rule proposed to decide<\/a> <small>can wait/);
    post.mockImplementation(() => Promise.resolve({ ok: false, json: () => Promise.resolve({ error: "nope" }) } as never));
    v.check("near", false);
    await vi.waitFor(() => expect(v.now()).toContain("nope"));
    expect(nextOf(v.now())).toBe("Cover what will move with tests");
    expect(mount(project(), { editing: null }).html).not.toContain("data-pt-ask");
  });

  it("is plain JavaScript that asks nothing from outside", () => {
    for (const s of [PATH_JS, PATH_CSS]) { expect(s).not.toContain("`"); expect(s).not.toContain("${"); expect(s).not.toMatch(/https?:\/\//); }
  });
});
