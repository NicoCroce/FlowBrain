import { describe, expect, it } from "vitest";
import { STALE_CSS, STALE_HTML, STALE_JS } from "../src/viewer-stale.js";

type Stale = { indexed: string; version: string; brains: Array<{ brain: string; files: Array<{ file: string; state: string }>; old?: true }>; auto?: boolean; settled?: boolean; busy?: boolean; mark?: string };
const file = (f: string, state = "edited") => ({ file: `repo-api:${f}`, state });

/** The header with its server: `now` is what `/api/stale` answers; the timers run by hand. */
function mount(o: { lang?: string; server?: boolean; now?: Partial<Stale>; apply?: (brain: string) => { errors: string[] } | Error; writing?: boolean; kept?: Map<string, string> } = {}) {
  let time = 0; const kept = o.kept ?? new Map<string, string>(), chosen: boolean[] = [];
  const now: Stale = { indexed: "a", version: "1", brains: [], ...o.now };
  const applied: string[] = [], soon: Array<() => void> = [], on: Record<string, () => void> = {};
  let click = (_: unknown) => {}, every = () => {}, reloads = 0, asked = 0;
  const box = { innerHTML: "", addEventListener: (_: string, f: (e: unknown) => void) => void (click = f) };
  const document = { hidden: false, getElementById: () => box, addEventListener: (t: string, f: () => void) => void (on[t] = f), querySelectorAll: () => (o.writing ? [{ readOnly: false, offsetParent: {}, value: "because", defaultValue: "" }] : []) };
  const window = { FLOWBRAIN_EDITING: o.server === false ? undefined : { token: "t", indexed: "a" }, brainI18n: { lang: o.lang ?? "en", num: String, onChange() {} }, requestBrain: { reload: () => void reloads++ }, addEventListener: (t: string, f: () => void) => void (on[t] = f) };
  const answer = (ok: boolean, j: unknown) => Promise.resolve({ ok, json: () => Promise.resolve(j) });
  const fetch = (path: string, q: { body?: string }) => {
    if (path === "/api/stale") { asked++; return answer(true, structuredClone(now)); }
    if (path === "/api/stale/auto") { now.auto = (JSON.parse(q.body!) as { on: boolean }).on; chosen.push(now.auto); return answer(true, {}); }
    const brain = (JSON.parse(q.body!) as { brain: string }).brain, r = o.apply?.(brain) ?? { errors: [] };
    applied.push(brain);
    return r instanceof Error ? answer(false, { error: r.message }) : answer(true, r);
  };
  new Function("window", "document", "fetch", "setTimeout", "clearTimeout", "setInterval", "Date", "sessionStorage", STALE_JS)(window, document, fetch, (f: () => void) => soon.push(f), () => {}, (f: () => void) => void (every = f), { now: () => time }, { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
  const rest = () => new Promise((r) => setImmediate(r));
  return {
    now, applied, document, rest, html: () => box.innerHTML, text: () => box.innerHTML.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|"),
    ask: async () => { every(); await rest(); }, focus: async () => { on["focus"]!(); await rest(); }, soon: async () => { soon.splice(0).forEach((f) => f()); await rest(); },
    press: (what: string) => { expect(box.innerHTML).toContain(`data-stale="${what}"`); click({ target: { closest: () => ({ getAttribute: () => what }) } }); },
    away: () => void (time += 60_000), touch: () => on["keydown"]!(), kept, chosen, reloads: () => reloads, asked: () => asked,
  };
}

describe("the header says that the code changed since the index (dec. 412)", () => {
  it("nothing changed or no server: nothing in the header", async () => {
    const v = mount(); await v.rest();
    expect([v.html(), v.asked()]).toEqual(["", 1]);
    const file = mount({ server: false }); await file.rest();
    expect([file.html(), file.asked()]).toEqual(["", 0]);
  });

  it("says how many files, names them on hover, and reindexes only the brains that changed before reloading in place", async () => {
    const v = mount({ lang: "es", now: { brains: [{ brain: "api", files: [file("src/a<b>.ts"), file("src/old.ts", "deleted")] }, { brain: "web", files: [file("src/n.ts", "added")] }] } });
    await v.rest();
    expect(v.text()).toBe("|El código cambió: 3 archivos|Reindexar|");
    expect(v.html()).toContain("src/a&#60;b&#62;.ts (editado)\nsrc/old.ts (borrado)\nsrc/n.ts (nuevo)");
    v.press("index");
    expect(v.text()).toContain("Reindexando…");
    await v.rest();
    expect([v.applied, v.reloads()]).toEqual([["api", "web"], 1]);
  });

  it("an index of an earlier FlowBrain is told too, and only its brains are indexed (dec. 418)", async () => {
    const v = mount({ lang: "es", now: { brains: [{ brain: "api", files: [], old: true }] } });
    await v.rest();
    expect(v.text()).toBe("|FlowBrain ahora lee más de tu código|Reindexar|");
    v.press("index"); await v.rest();
    expect([v.applied, v.reloads()]).toEqual([["api"], 1]);
    const both = mount({ now: { brains: [{ brain: "api", files: [file("a.ts")], old: true }] } });
    await both.rest();
    expect(both.text()).toBe("|The code changed: 1 file|Reindex|");
    expect(both.html()).toContain("reads more than the one that made this index");
  });

  it("notices it by itself while the page is in view, and when coming back to it", async () => {
    const v = mount(); await v.rest();
    v.now.brains = [{ brain: "api", files: [file("src/a.ts")] }];
    v.document.hidden = true; await v.ask();
    expect(v.html()).toBe("");
    v.document.hidden = false; await v.focus();
    expect(v.text()).toContain("The code changed: 1 file");
    v.now.brains = []; await v.ask();
    expect(v.html()).toBe("");
  });

  it("if someone else indexed it, offers the new data once they have finished", async () => {
    const v = mount(); await v.rest();
    Object.assign(v.now, { indexed: "b", version: "2" }); await v.ask();
    expect(v.html()).toBe("");
    v.now.version = "3"; await v.soon();
    expect(v.html()).toBe("");
    await v.soon();
    expect(v.text()).toBe("|The project was reindexed|See the new data|");
    v.press("reload");
    expect([v.applied, v.reloads()]).toEqual([[], 1]);
  });

  describe("it is indexed by itself (dec. 436)", () => {
    const changed = (o: object = {}) => ({ brains: [{ brain: "api", files: [file("src/a.ts")] }], auto: true, settled: true, busy: false, mark: "m1", ...o });
    it("when nobody writes any more and no agent works; until then it says so and the button stays", async () => {
      const v = mount({ lang: "es", now: changed({ settled: false }) }); await v.rest();
      expect(v.text()).toBe("|El código cambió: 1 archivo|Reindexar| Solo|");
      Object.assign(v.now, { settled: true, busy: true }); await v.ask();
      expect(v.applied).toEqual([]);
      v.now.busy = false; v.away(); await v.ask();
      expect([v.applied, v.reloads()]).toEqual([["api"], 1]);
    });
    it("whoever is using the page is not reloaded: the new data waits until they stop", async () => {
      const v = mount({ now: changed() }); await v.rest();
      expect([v.applied, v.reloads(), v.text()]).toEqual([["api"], 0, "|The project was reindexed|See the new data|"]);
      Object.assign(v.now, { brains: [], indexed: "b" });
      await v.ask(); await v.soon();
      expect(v.reloads()).toBe(0);
      v.away(); await v.ask();
      expect(v.reloads()).toBe(1);
    });
    it("once for the same change, also after a reload, and again when the code changes again; an error does not repeat", async () => {
      const v = mount({ now: changed(), apply: () => ({ errors: ["no"] }) }); await v.rest(); await v.ask();
      expect([v.applied, v.html()]).toEqual([["api"], expect.stringContaining("It could not be reindexed: no")]);
      const again = mount({ now: changed(), kept: v.kept }); await again.rest();
      expect(again.applied).toEqual([]);
      v.now.mark = "m2"; await v.ask();
      expect(v.applied).toEqual(["api", "api"]);
    });
    it("turned off, it only offers the button; what an earlier FlowBrain indexed is never done alone", async () => {
      const v = mount({ now: changed({ auto: false }) }); await v.rest();
      expect(v.applied).toEqual([]);
      v.press("auto"); await v.rest();
      expect([v.chosen, v.applied]).toEqual([[true], ["api"]]);
      const old = mount({ now: changed({ brains: [{ brain: "api", files: [], old: true }] }) }); await old.rest();
      expect(old.applied).toEqual([]);
    });
  });

  it("an error stays in view with a way to try again, and something half written is not lost", async () => {
    const now = { brains: [{ brain: "api", files: [file("src/a.ts")] }] };
    let errors = ["src: <no>"];
    const v = mount({ now, apply: () => ({ errors }) }); await v.rest();
    v.press("index"); await v.rest(); await v.ask();
    expect(v.html()).toContain("It could not be reindexed: src: &#60;no&#62;");
    expect(v.reloads()).toBe(0);
    errors = []; v.press("index"); await v.rest();
    expect(v.reloads()).toBe(1);
    const refused = mount({ now, apply: () => new Error("no such brain") }); await refused.rest();
    refused.press("index"); await refused.rest();
    expect(refused.html()).toContain("no such brain");
    const writing = mount({ now, writing: true }); await writing.rest();
    writing.press("index"); await writing.rest();
    expect([writing.reloads(), writing.text()]).toEqual([0, "|The project was reindexed|See the new data|"]);
  });

  it("is plain JavaScript that asks nothing from outside", () => {
    for (const s of [STALE_JS, STALE_CSS, STALE_HTML]) { expect(s).not.toContain("`"); expect(s).not.toContain("${"); expect(s).not.toMatch(/https?:\/\//); }
  });
});
