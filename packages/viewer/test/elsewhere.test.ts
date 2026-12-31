import { describe, expect, it } from "vitest";
import { ELSEWHERE_CSS, ELSEWHERE_HTML, ELSEWHERE_JS } from "../src/viewer-elsewhere.js";

const newer = (o: object = {}) => ({ name: "main", at: "abc", commits: 20, files: ["src/a<b>.ts", "src/c.ts"], packages: false, ...o });
const clone = (o: object = {}) => ({ clone: "app", top: "/p/app", branch: "feat/x", newer: [newer()], folders: [], ...o });
const tree = { name: "app-fix", path: "/p/app-fix", branch: "fix/y", head: "h1", files: ["src/z.ts"], uncommitted: 1 };

function mount(clones: unknown[], o: { server?: boolean; lang?: string; bring?: Error; kept?: Map<string, string> } = {}) {
  const now = { clones }, sent: unknown[] = [], kept = o.kept ?? new Map<string, string>();
  let click = (_: unknown) => {}, every = () => {}, indexed = 0;
  const box = { innerHTML: "", addEventListener: (_: string, f: (e: unknown) => void) => void (click = f) };
  const document = { hidden: false, getElementById: () => box, addEventListener() {} };
  const window = { FLOWBRAIN_EDITING: o.server === false ? undefined : { token: "t" }, brainI18n: { lang: o.lang ?? "es", num: String, onChange() {} }, staleBrain: { index: () => void indexed++ }, addEventListener() {} };
  const fetch = (path: string, q: { body?: string }) => {
    if (path === "/api/elsewhere") return Promise.resolve({ ok: true, json: () => Promise.resolve(structuredClone(now)) });
    sent.push(JSON.parse(q.body!));
    return Promise.resolve({ ok: !o.bring, json: () => Promise.resolve(o.bring ? { error: o.bring.message } : {}) });
  };
  const localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
  new Function("window", "document", "fetch", "localStorage", "setInterval", ELSEWHERE_JS)(window, document, fetch, localStorage, (f: () => void) => void (every = f));
  const rest = () => new Promise((r) => setImmediate(r));
  return {
    now, sent, kept, rest, html: () => box.innerHTML, text: () => box.innerHTML.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|"), indexed: () => indexed, ask: async () => { every(); await rest(); },
    press: (act: string) => { const k = new RegExp(`data-act="${act}" data-k="([^"]*)"`).exec(box.innerHTML)?.[1]; expect(k, act).toBeDefined(); click({ target: { closest: () => ({ getAttribute: (a: string) => (a === "data-act" ? act : k) }) } }); },
  };
}

describe("the header says what the project has and this folder does not (dec. 435)", () => {
  it("nothing, or no server: nothing in the header", async () => {
    const v = mount([]); await v.rest();
    expect(v.html()).toBe("");
    const f = mount([clone()], { server: false }); await f.rest();
    expect(f.html()).toBe("");
  });

  it("the main branch is ahead: asks once saying where it goes, brings it and has it indexed", async () => {
    const v = mount([clone({ newer: [newer({ packages: true })] })]); await v.rest();
    expect(v.text()).toBe("|main| tiene 20 commits que no están acá|Traer y reindexar|✕|");
    expect(v.html()).toContain("src/a&#60;b&#62;.ts\nsrc/c.ts");
    v.press("sure");
    expect(v.text()).toContain("Se unen a |feat/x|, en la carpeta app: 2 archivos de código. No se sube nada. Cambian las dependencias");
    expect(v.sent).toEqual([]);
    v.press("no");
    expect(v.text()).toContain("Traer y reindexar");
    v.press("sure"); v.press("yes");
    expect(v.text()).toContain("Trayéndolo…");
    await v.rest();
    expect([v.sent, v.indexed(), v.html()]).toEqual([[{ top: "/p/app", at: "abc" }], 1, ""]);
  });

  it("if it cannot be brought it says why and offers no button; an error stays in view", async () => {
    const why = async (blocked: object) => { const v = mount([clone({ newer: [newer({ blocked })] })]); await v.rest(); expect(v.html()).not.toContain('data-act="sure"'); return v.text(); };
    expect(await why({ why: "uncommitted", files: ["AGENTS.md", "b.ts"] })).toContain("antes commiteá tus cambios en |AGENTS.md y 1 más|");
    expect(await why({ why: "conflicts", files: ["b.ts"] })).toContain("conflictos para resolver a mano en |b.ts|");
    expect(await why({ why: "halfway", files: [] })).toContain("a medias");
    const v = mount([clone()], { bring: new Error("hook <x>") }); await v.rest();
    v.press("sure"); v.press("yes"); await v.rest(); await v.ask();
    expect(v.html()).toContain("hook &#60;x&#62;");
    expect(v.indexed()).toBe(0);
  });

  it("another folder of the repo with code of its own is said, with the way to Changes", async () => {
    const v = mount([clone({ newer: [], folders: [tree, { ...tree, path: "/p/z" }] })]); await v.rest();
    expect(v.text()).toBe("|Hay código en |app-fix| que no está acá: 1 archivo (y 1 carpeta más)|Verlo|✕|");
    expect(v.html()).toContain('href="#/changes"');
  });

  it("put away stays away, also in another page, until it is another commit", async () => {
    const v = mount([clone()]); await v.rest();
    v.press("away");
    expect(v.html()).toBe("");
    const again = mount([clone()], { kept: v.kept }); await again.rest();
    expect(again.html()).toBe("");
    again.now.clones = [clone({ newer: [newer({ at: "def", commits: 21 })] })]; await again.ask();
    expect(again.text()).toContain("21 commits");
  });

  it("is plain JavaScript that asks nothing from outside", () => {
    for (const s of [ELSEWHERE_JS, ELSEWHERE_CSS, ELSEWHERE_HTML]) { expect(s).not.toContain("`"); expect(s).not.toContain("${"); expect(s).not.toMatch(/https?:\/\//); }
  });
});
