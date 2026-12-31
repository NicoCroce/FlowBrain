import { afterEach, describe, expect, it, vi } from "vitest";
import { ARCHITECTURE_JS } from "../src/viewer-architecture.js";
import { FILTERS_JS } from "../src/viewer-filters.js";

/** The Architecture screen with a minimal DOM (dec. 398): what it says of each thing, and why when there is nothing. */
type Listener = (ev: { target: Record<string, unknown> }) => void;
function mount(data: Record<string, unknown>, lang: "en" | "es" = "en", editing: Record<string, unknown> | null = null) {
  const elements = new Map<string, { innerHTML: string; listeners: Record<string, Listener>; addEventListener(t: string, f: Listener): void }>();
  const el = (id: string) => elements.get(id) ?? elements.set(id, { innerHTML: "", listeners: {}, addEventListener(t, f) { this.listeners[t] = f; } }).get(id)!;
  const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const refresh = vi.fn();
  const window = { FLOWBRAIN_EDITING: editing, shellBrain: { refresh }, viewerBrain: { D: data, byId: { "back/repo-a:src/x.ts": {} }, esc }, brainI18n: { lang }, architectureBrain: null as null | { show(to?: string): boolean; pending(f: (c: number) => boolean): number; kinds(f: (c: number) => boolean): { n: object; moves: object } } };
  const storage = { getItem: () => null, setItem: () => undefined };
  new Function("window", "document", "sessionStorage", "localStorage", FILTERS_JS)(window, { getElementById: el }, storage, storage);
  new Function("window", "document", ARCHITECTURE_JS)(window, { getElementById: el });
  window.architectureBrain!.show();
  const press = (attrs: Record<string, string>) => el("architecture").listeners["click"]!({ target: { closest: (q: string) => (Object.keys(attrs).some((k) => q === `[${k}]`) ? { getAttribute: (k: string) => attrs[k] ?? null } : null) } });
  const show = window.architectureBrain!.show, tab = (to: string) => { show(to); return el("architecture").innerHTML; };
  // page: the four tabs, one after the other. now: what is on the screen.
  return { page: () => ["", "dictionary", "rules", "findings"].map(tab).join("\n"), tab, now: () => el("architecture").innerHTML, list: () => el("ar-list").innerHTML, refresh, type: (value: string, id = "ar-why") => el("architecture").listeners["input"]!({ target: { id, value } }), words: () => el("ar-dictionary").innerHTML, press, pending: window.architectureBrain!.pending, show, kinds: window.architectureBrain!.kinds };
}
const X = "back/repo-a:src/x.ts", Y = "repo-a:src/index.ts";
const empty = { rules: [], bad: [], v: [], cy: [], l: [], sg: [], ce: [], none: 0, blind: {} };
const brain = {
  ...empty, c: 1, none: 9, un: ["repo-a:a.ts", "repo-a:b.ts", "repo-a:c.ts"], blind: { cs: 4 },
  rules: [{ f: ["domain"], t: ["data"], n: 5, v: 1, w: "no <db>", s: "domain must not depend on data" }, { a: "src/{name}/**", i: 1, n: 0, v: 0 }], bad: ["architecture.yaml: rule 3: bad"],
  v: [{ r: 0, e: [X, 7, "repo-a:src/db.ts"], l: ["domain", "data"], t: 1 }],
  cy: [
    { k: "index", f: [X, Y], l: ["logic"], ex: [[X, 1, Y], [Y, 2, X]], cut: [[X, 1, Y]], th: [Y], ban: 1 },
    { k: "types", f: [X, Y], l: ["domain"], ex: [[X, 3, Y], [Y, 4, X]], cut: [[X, 3, Y]] },
    { k: "cycle", nk: 1, f: [X, Y], l: ["logic"], ex: [[X, 0, Y], [Y, 0, X]], cut: [[X, 0, Y]] },
  ],
  l: [["domain", "domain", 9], ["domain", "data", 1], ["data", "domain", 40]],
  sg: [{ f: "domain", n: "entry", a: 2, ty: 2, o: 30, ev: [[X, 9, Y]] }],
  ce: Array.from({ length: 40 }, (_, i) => ({ f: `repo-a:src/c${i}.ts`, l: "logic", u: 50 - i, r: 90, p: 1 })),
};
const data = { brains: [{ name: "front" }, { name: "back" }], structure: [{ ...empty, c: 0 }, brain] };

describe("Architecture screen", () => {
  it("says what each thing is, with its line and its card, in both languages", () => {
    const en = mount(data).page(), es = mount(data, "es").page();
    expect(en).toContain('<a href="#/n/back%2Frepo-a%3Asrc%2Fx.ts"><code>src/x.ts:7</code></a> → <code>src/db.ts</code>');
    expect(en).toContain("Domain must not depend on Data: no &#60;db&#62; · it only brings types");
    expect(es).toContain("Dominio no debe depender de Datos");
    expect(es).toContain("src/{name}/**: separados entre sí, salvo a través de su index");
    expect(en).toContain("it is closed by <code>src/index.ts</code>");
    expect(en).toContain("the project forbids it");
    expect(en).toContain("Only types go around");
    expect(en).toContain("this index does not say. Reindex the repo");
    expect(en).toContain("applies to no file");
    expect(en).toContain("back/architecture.yaml: rule 3: bad");
    expect(en).toContain("3 files have a layer nobody decided");
    expect(en).toContain("4 .cs");
    expect(en).toContain('1 <span class="ar-broken"');
    expect(es.replace(/<pre[\s\S]*?<\/pre>/g, "")).not.toMatch(/must not depend|Import cycle|Only types/);
  });

  it("filters by what it is, shows more on demand and counts what is pending by brain", () => {
    const v = mount(data);
    v.press({ "data-fl": "ar", "data-group": "central" });
    expect(v.page()).toContain("40 findings match (most used)");
    expect(v.page()).toContain("Show 10 more");
    v.press({ "data-action": "more" });
    expect(v.list()).toContain("c39.ts");
    expect(v.list()).not.toContain("Show ");
    expect([v.pending(() => true), v.pending((c) => c === 0)]).toEqual([3, 0]);
  });

  it("a cycle the project accepts stays in the list, but nobody is asked to solve it", () => {
    const v = mount({ brains: [{ name: "back" }], structure: [{ ...empty, c: 0, ok: [{ r: "*", o: "allow-index" }], cy: [{ ...brain.cy[0], ban: undefined, ok: 1 }] }] });
    expect(v.page()).toContain("Nothing to solve");
    expect(v.page()).toContain("1 cycle accepted by the project.");
    expect(v.page()).toContain("the project accepts it");
    expect(v.page()).toContain("<code>cycles: allow-index</code>");
    expect(v.page()).not.toContain("No rules yet");
    expect(v.pending(() => true)).toBe(0);
  });

  it("opens with what can be acted on, and each kind says what to do with it", () => {
    const v = mount(data);
    expect(v.now()).toContain("Where to start");
    for (const t of ["1 import breaks a rule", "1 import cycle<", "1 cycle closed by an index", "1 dependency against the usual direction", "Nothing to do with 1 cycle of types only", "Take care when changing 40 very used files"]) expect(v.page()).toContain(t);
    expect(v.page()).not.toContain("No rules yet"); // The brain declares some.
    // Going to a kind drops what would hide it: the button's count and the list's are the same.
    v.press({ "data-fl": "ar", "data-fl-set": '{"layer":"logic"}' });
    v.press({ "data-action": "go", "data-kind": "habit" });
    expect(v.page()).toContain("1 finding matches (against the usual direction)");
    expect(v.page()).toContain("It is a clue, not a mistake");
    expect(v.page()).toContain("<b>Domain</b> imports <b>Entry</b> 2 times; the usual is the other way round (30). They only bring types");
    const calm = mount({ brains: [], structure: [{ ...empty, c: 0, rules: [{ f: ["domain"], t: ["data"], n: 5, v: 0 }] }] }, "es").page();
    expect(calm).toContain("Nada para resolver");
  });

  it("the table reads in words, and marks only the part of a cell that goes against the usual direction", () => {
    const rare = { ...empty, c: 0, l: [["logic", "logic", 90], ["logic", "entry", 3], ["logic", "domain", 7], ["entry", "logic", 60]], sg: [{ f: "logic", n: "entry", a: 3, o: 60, ev: [[X, 9, Y]] }] };
    const other = { ...empty, c: 1, l: [["logic", "entry", 100], ["entry", "logic", 100]] };
    const one = mount({ brains: [{ name: "a" }], structure: [rare] }).page(), two = mount({ brains: [{ name: "a" }, { name: "b" }], structure: [rare, other] }).page();
    expect(one).toContain("Outside itself, it leans most on <b>Domain</b> (70 %). Against the usual direction: Entry.");
    expect(one).toMatch(/>3 ↩<\/button>/);
    expect(two).toMatch(/103 <button[^>]*>3 ↩<\/button>/);
    expect(two).toContain("it leans most on <b>Entry</b> (94 %).<");
    expect(two).toContain("all the brains added up");
    expect(one).not.toContain("all the brains added up");
  });

  it("without rules it says how to write them; without an index, why it is empty; with nothing found, too", () => {
    const none = mount({ brains: [], structure: [{ ...empty, c: 0 }] }).page();
    expect(none).toContain("no rules declared yet");
    expect(none).toContain("cycles: forbid");
    expect(none).toContain("No cycles, no broken rules");
    expect(mount({ brains: [], structure: null }).page()).toContain("There is no code index");
  });

  it("opens where the link says, once, and tells which files solving it would move (dec. 407)", () => {
    const v = mount(data);
    expect(v.show("habit")).toBe(false); // There is nothing to scroll in this DOM.
    expect(v.page()).toContain("1 finding matches (against the usual direction)");
    expect(v.kinds((c) => c === 1)).toEqual({ n: { rule: 1, cycle: 1, index: 1, habit: 1, define: 0, layers: 3, words: 0, worse: 0 }, open: 1, moves: { "repo-a:src/x.ts": 1, "repo-a:src/db.ts": 1, "repo-a:src/index.ts": 1 } });
    expect(v.kinds((c) => c === 0).moves).toEqual({});
  });

  it("answers one question per tab, and every link opens in its own (dec. 441)", () => {
    const v = mount(data), on = (to: string) => /class="tab on" aria-current="page" href="([^"]*)"/.exec(v.tab(to))![1];
    expect(["", "baseline", "dictionary", "rules", "define", "findings", "cycle", "central", "whatever"].map(on)).toEqual(["", "", "/dictionary", "/rules", "/rules", "/findings", "/findings", "/findings", ""].map((x) => "#/architecture" + x));
    const [home, words, rules, found] = ["", "dictionary", "rules", "findings"].map(v.tab) as [string, string, string, string];
    for (const t of ["Where to start", "So it does not get worse", "Which layer depends on which"]) { expect(home).toContain(t); expect(words + rules + found).not.toContain(t); }
    expect(rules).toContain("The project's rules");
    expect(home + words + found).not.toContain('id="ar-rules"');
    expect(home).toContain('Findings <b>4</b>');
    // A rule is broken: it goes before what waits to be defined.
    expect(rules.indexOf('id="ar-rules"')).toBeLessThan(rules.indexOf('id="ar-define"'));
  });

  it("the very used files do not hide what is to be solved, but a search still finds them", () => {
    const v = mount(data);
    expect(v.tab("findings")).toContain("40 very used files");
    expect(v.now()).not.toContain("src/c1.ts");
    v.type("c39.ts", "ar-q");
    expect(v.list()).toContain("src/c39.ts");
    v.type("", "ar-q");
    v.press({ "data-action": "central" });
    expect(v.now()).toContain("src/c1.ts");
  });

  it("the dictionary has each word once, whatever brains define it, and is searched by any of its names", async () => {
    const co = [[{ n: "Términos", m: "what is accepted", al: ["disclaimer"] }, { n: "Licencia", m: "a leave", al: ["license"] }], [{ n: "Licencia", m: "a leave", al: ["license", "Certificados"] }, { n: "Empleado", m: "who <works>" }]];
    const two = (words = co) => mount({ brains: [{ name: "app" }, { name: "server" }], structure: words.map((w, c) => ({ ...empty, c, co: w })) }, "en", { token: "t" });
    const v = two(), p = v.tab("dictionary");
    expect(p).toContain("Dictionary <b>3</b>");
    expect(p).toContain("3 words defined");
    expect(p.match(/<dt>[^<]*/g)).toEqual(["<dt>Empleado", "<dt>Licencia", "<dt>Términos"]);
    expect(p).toContain("<dt>Licencia<small>app and server</small>");
    expect(p).toContain("<code>license</code> <code>Certificados</code>");
    expect(p).toContain("who &#60;works&#62;");
    v.type("DISCLAIMER", "ar-word-q");
    expect(v.words()).toContain("1 word defined with that name");
    v.type("terminos", "ar-word-q");
    expect(v.words()).toContain("Términos");
    v.type("nothing", "ar-word-q");
    expect(v.words()).toContain("No word is called like that");
    expect(two([[{ n: "Fee", m: "one", al: [] }], [{ n: "fee", m: "another", al: [] }]]).tab("dictionary")).toMatch(/Each brain says something different[\s\S]*app:<\/b> one[\s\S]*server:<\/b> another/);
    // Taking it out asks first, and does it in both.
    const post = vi.fn((_: string, _o: { body: string }) => Promise.resolve({ ok: true, json: () => Promise.resolve({ written: "x" }) })), reload = vi.fn();
    vi.stubGlobal("fetch", post); vi.stubGlobal("location", { reload });
    v.type("", "ar-word-q");
    v.press({ "data-action": "word-out", "data-k": "w:0:1,1:0" });
    expect(v.words()).toContain("Take it out of app and server?");
    expect(post).not.toHaveBeenCalled();
    v.press({ "data-action": "word-no", "data-k": "w:0:1,1:0" });
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(post.mock.calls.map((c) => JSON.parse(c[1].body))).toEqual(["app", "server"].map((brain) => ({ type: "define", brain, decision: "no", concept: "Licencia" })));
    vi.unstubAllGlobals();
  });

  it("each rule says which files it speaks of, the ones that break it first (dec. 442)", () => {
    const files = [[X, 9], ...Array.from({ length: 44 }, (_, i) => [`repo-a:src/domain/f${i}.ts`, i])];
    const v = mount({ ...data, structure: [data.structure[0], { ...brain, fs: files, rules: [
      { ...brain.rules[0], n: 45, fi: files.map((_, i) => i) },
      { f: ["src/pages/**"], t: ["src/api/**"], n: 1, v: 0, fi: [1], w: ".claude/rules/app.md, «Layers»: pages never call the api", s: "x" },
      { f: ["src/a/**"], t: ["data"], n: 0, v: 0, fi: [], w: "CLAUDE.md, rule 5: «no one reaches inside»; the index is public", s: "y" },
    ] }] });
    const p = v.tab("rules");
    expect(p).toContain("<h3>Pages never call the api</h3>");
    expect(p).toContain("From .claude/rules/app.md, «Layers»");
    expect(p).toContain("<h3>No one reaches inside</h3>");
    expect(p).toContain("The index is public");
    expect(p).toContain("See the 45 files");
    expect(p).toContain("See the file<");
    expect(p).not.toContain("f3.ts");
    v.press({ "data-action": "files", "data-k": "r:1:0" });
    const open = v.now();
    expect(open).toContain("Hide the files");
    expect(open.indexOf("They break it")).toBeLessThan(open.indexOf("<h4>src/domain/</h4>"));
    expect(open).toContain("<code>src/x.ts</code> <small>→ src/db.ts</small>");
    expect(open).toContain("<code>f0.ts</code> <small>imports nothing of the project</small>");
    expect(open).toContain("40 of 45");
    // Without a server there is no code to read, and it is said.
    expect(open).toContain("To see their code here");
    v.press({ "data-action": "files", "data-k": "r:1:0" });
    expect(v.now()).not.toContain("f0.ts");
  });

  describe("deciding", () => {
    afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
    const copied = () => { const writeText = vi.fn((_: string) => Promise.resolve()); vi.stubGlobal("navigator", { clipboard: { writeText } }); return writeText; };
    const fresh = () => structuredClone(data) as typeof data;

    it("copies a request that studies, asks how far to go and only then changes the code", async () => {
      const w = copied(), v = mount(fresh(), "es");
      v.press({ "data-action": "ask", "data-k": "k:rule" });
      await vi.waitFor(() => expect(v.page()).toContain("Copiado: pegalo"));
      const text = w.mock.calls[0]![0];
      for (const t of ["Do not change anything until I answer", "Talk to me in Spanish", "### Rule: domain must not depend on data (brain back)", "comes from: no <db>", "- repo-a:src/x.ts:7 -> repo-a:src/db.ts (only types)", "split it in stages", "Then stop and wait for my answer", "Never loosen a rule", "flowbrain architecture --check --brain back"]) expect(text).toContain(t);
      expect(text).not.toContain("back/repo-a");
      v.press({ "data-action": "review", "data-k": "r:1:0" });
      await vi.waitFor(() => expect(w).toHaveBeenCalledTimes(2));
      expect(w.mock.calls[1]![0]).toContain("Help me decide whether an architecture rule");
    });

    it("each kind asks for what suits it, and without a clipboard the text is there to copy", () => {
      vi.stubGlobal("navigator", {});
      const v = mount(fresh());
      const ask = (k: string) => { v.press({ "data-action": "ask", "data-k": k }); return v.page(); };
      expect(ask("k:index")).toContain("cycles: allow-index).");
      expect(ask("k:cycle")).toContain("It may be of types only, and harmless");
      expect(ask("k:habit")).toContain("domain imports entry");
      expect(v.page()).toContain("copy it from here");
      expect(v.page()).toContain("This page is read-only");
      expect(v.page()).not.toContain('data-action="accept"');
    });

    it("accepts with a reason, which leaves the pending ones, and takes it back", async () => {
      const post = vi.fn((_: string, _o: { body: string }) => Promise.resolve({ ok: true, json: () => Promise.resolve({ written: "back/architecture.yaml" }) }));
      vi.stubGlobal("fetch", post);
      const v = mount(fresh(), "en", { token: "t" });
      v.press({ "data-action": "accept", "data-k": "r:1:0" });
      expect(v.page()).toContain('id="ar-why"');
      v.press({ "data-action": "accept-save", "data-k": "r:1:0" });
      expect(v.page()).toContain("Write why");
      expect(post).not.toHaveBeenCalled();
      v.type("it goes <soon>");
      v.press({ "data-action": "accept-save", "data-k": "r:1:0" });
      await vi.waitFor(() => expect(v.page()).toContain("1 dependency accepted, with the reason."));
      expect(JSON.parse(post.mock.calls[0]![1].body)).toEqual({ type: "architecture", brain: "back", why: "it goes <soon>", imports: ["repo-a:src/x.ts -> repo-a:src/db.ts"], rule: "domain must not depend on data" });
      expect(v.page()).toContain("Why: it goes &#60;soon&#62;");
      expect(v.page()).not.toContain('class="ar-broken"');
      expect(v.pending(() => true)).toBe(2);
      expect(v.page()).toContain("it is no longer pending. (back/architecture.yaml)");
      expect(v.refresh).toHaveBeenCalled();
      v.press({ "data-action": "undo", "data-k": "a:1:0" });
      await vi.waitFor(() => expect(v.pending(() => true)).toBe(3));
      expect(JSON.parse(post.mock.calls[1]![1].body).why).toBeNull();
      // A cycle goes with its files; what the server says when it cannot is shown, and the reason is not lost.
      post.mockImplementation(() => Promise.resolve({ ok: false, json: () => Promise.resolve({ error: "nope" }) } as never));
      v.press({ "data-action": "accept", "data-k": "i:1" });
      v.type("legacy");
      v.press({ "data-action": "accept-save", "data-k": "i:1" });
      await vi.waitFor(() => expect(v.page()).toContain("nope"));
      expect(JSON.parse(post.mock.calls[2]![1].body).cycle).toEqual(["repo-a:src/x.ts", "repo-a:src/index.ts"]);
      expect(v.page()).toContain(">legacy</textarea>");
      expect(v.pending(() => true)).toBe(3);
    });

    it("proposes rules, layers and words, and each one is decided or taken to the agent", async () => {
      const w = copied(), reload = vi.fn(), post = vi.fn((_: string, _o: { body: string }) => Promise.resolve({ ok: true, json: () => Promise.resolve({ written: "back/architecture.yaml" }) }));
      vi.stubGlobal("fetch", post); vi.stubGlobal("location", { reload });
      const more = { pr: [{ s: "domain must not depend on logic", p: "back/repo-a", f: ["domain"], t: ["logic"], n: 62, o: 361 }, { s: "cycles: forbid", cy: 1, n: 80, o: 300 }], dis: [{ rule: "old one" }], un: ["repo-a:src/odd.ts"], co: [{ n: "Licencia", m: "a leave", al: ["Certificate"], p: 1 }, { n: "Recibo", m: "a <payslip>" }], vo: { features: [{ name: "Mis licencias", folders: ["repo-a:src/Certificates"], tables: ["certificados"] }], sameName: [{ name: "Fee", files: ["back/repo-a:src/a/fee.ts", "repo-a:src/b/fee.ts"] }] }, repos: 1 };
      const with2 = () => { const d = fresh(); Object.assign(d.structure[1]!, more); return d; };
      const v = mount(with2(), "es", { token: "t" }), p = v.page();
      for (const t of ["Lo que falta definir", "Ninguno de los 62 archivos de Dominio importa a Lógica; al revés hay 361 imports.", "Sin ciclos de imports", "1 propuesta que descartaste", "1 archivo no dice", "Tu agente propuso estas", "También se llama: </span><code>Certificate</code>", "1 palabra definida<", "a &#60;payslip&#62;"]) expect(p).toContain(t);
      expect(v.pending(() => true)).toBe(3); // A proposal is not pending.
      v.press({ "data-action": "words", "data-k": "words" });
      await vi.waitFor(() => expect(w).toHaveBeenCalledTimes(1));
      for (const t of ["Do not change anything until I answer", "- Mis licencias: code in repo-a:src/Certificates; tables certificados", "- Fee: repo-a:src/a/fee.ts, repo-a:src/b/fee.ts", "- Licencia (not confirmed): a leave Also: Certificate", "Renaming code is not part of this"]) expect(w.mock.calls[0]![0]).toContain(t);
      v.press({ "data-action": "layers", "data-k": "layers" });
      await vi.waitFor(() => expect(w).toHaveBeenCalledTimes(2));
      expect(w.mock.calls[1]![0]).toContain("- repo-a:src/odd.ts");
      v.press({ "data-action": "rule-yes", "data-k": "p:1:0" });
      expect(v.page()).toContain("el código ya funciona así</textarea>");
      v.press({ "data-action": "rule-save", "data-k": "p:1:0" });
      await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
      for (const [action, k] of [["rule-no", "p:1:1"], ["rule-undo", "d:1:0"], ["word-yes", "w:1:0"], ["rule-save", "h:4"]] as const) { const n = reload.mock.calls.length; v.press({ "data-action": action, "data-k": k }); await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(n + 1)); }
      expect(post.mock.calls.map((c) => { const { type, brain: b, why, ...rest } = JSON.parse(c[1].body); return rest; })).toEqual([
        { decision: "yes", rule: "domain must not depend on logic", repo: "repo-a" }, { decision: "no", rule: "cycles: forbid" }, { decision: "undo", rule: "old one" }, { decision: "yes", concept: "Licencia" }, { decision: "yes", rule: "domain must not depend on entry" },
      ]);
      // Without a server it is only shown, with how to write it.
      const still = mount(with2()).page();
      expect(still).toContain("- { from: [domain], not: [logic] }");
      expect(still).not.toContain('data-action="rule-yes"');
    });

    it("says what each proposal means, what it is for and when not to take it, in both languages", () => {
      const L5 = ["interface", "entry", "logic", "domain", "data"], props = (pr: object[], lang: "en" | "es") => { const d = fresh(); Object.assign(d.structure[1]!, { pr }); return mount(d, lang, { token: "t" }).page().split('<li class="ar-prop">').slice(1).map((x) => x.split('</li>')[0]!); };
      const one = (r: object, lang: "en" | "es" = "es") => props([{ s: "x", n: 20, o: 30, ...r }], lang)[0]!;
      const usual = one({ f: ["logic"], t: ["entry"] });
      for (const t of ["Recomendada", "Un archivo de Lógica (servicios, casos de uso) no puede importar nada de Entrada (controladores, rutas). Al revés se sigue pudiendo.", "desde otra ruta, una tarea programada o un test", "Hacela regla si", "No es una regla si</b><p>es casualidad"]) expect(usual).toContain(t);
      // The two that are a choice of each project are not recommended, and say why not.
      expect(one({ f: ["data"], t: ["entry", "domain"] })).toMatch(/Depende de tu proyecto[\s\S]*nada de Entrada \(.*\) ni de Dominio[\s\S]*devolver entidades del dominio/);
      expect(one({ f: ["logic"], t: ["data"] }, "en")).toMatch(/Depends on your project[\s\S]*call the repositories directly/);
      expect(one({ cy: 1 })).toContain("si A importa a B, B no puede terminar importando a A");
      expect(one({ a: "src/features/{name}/**", i: 1, m: 4 })).toContain("Cada carpeta de src/features se usa solo a través de su index");
      expect(one({ a: "{name}/**", i: 1, m: 4 })).toContain("Cada carpeta de la raíz del repo se usa");
      // Every pair that can be proposed has its words.
      for (const f of L5) for (const t of L5) if (L5.indexOf(t) < L5.indexOf(f) || (t === "data" && f !== "data")) for (const lang of ["en", "es"] as const) expect(one({ f: [f], t: [t] }, lang)).not.toMatch(/undefined|null/);
    });

    it("takes the baseline, marks what is new before the rest and saves what was solved (dec. 408)", async () => {
      const reload = vi.fn(), post = vi.fn((_: string, _o: { body: string }) => Promise.resolve({ ok: true, json: () => Promise.resolve({ written: "back/architecture-baseline.json" }) }));
      vi.stubGlobal("fetch", post); vi.stubGlobal("location", { reload });
      const none = mount(fresh(), "es", { token: "t" });
      expect(none.page()).toContain("Tomar hoy como punto de partida");
      none.press({ "data-action": "baseline", "data-k": "bl:take" });
      await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
      expect(post.mock.calls.map((c) => JSON.parse(c[1].body))).toEqual([{ type: "baseline", brain: "front", all: true }, { type: "baseline", brain: "back", all: true }]);
      const d = fresh();
      for (const x of d.structure) Object.assign(x, { bl: { date: "2026-12-01", solved: 2 } });
      Object.assign((d.structure[1] as unknown as { cy: object[] }).cy[2]!, { w: 1 });
      const v = mount(d, "en", { token: "t" }), p = v.page();
      expect(p).toContain("Since the baseline of 2026-12-01, 4 solved");
      expect(p).toContain("1 new problem</p>");
      // Something got worse: it is the first thing of the summary.
      expect(p.indexOf("So it does not get worse")).toBeLessThan(p.indexOf("Where to start"));
      expect(v.kinds(() => true)).toMatchObject({ n: { worse: 1 }, open: 0 });
      // The new one goes first, before the broken rule that was there.
      expect(p.indexOf('ar-new">new')).toBeLessThan(p.indexOf("src/x.ts:7"));
      expect(p.match(/ar-new">new/g)).toHaveLength(1);
      v.press({ "data-action": "baseline", "data-k": "bl:less" });
      await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(2));
      expect(JSON.parse(post.mock.calls.at(-1)![1].body)).toMatchObject({ all: false });
      expect(mount(fresh()).page()).toContain("flowbrain architecture --baseline");
    });

    it("says what changed since the request was copied", () => {
      vi.useFakeTimers();
      const store: Record<string, string> = { "flowbrain.architecture.watch": JSON.stringify({ v: "1", n: { rule: 4, cycle: 1, index: 1, habit: 1 } }) };
      vi.stubGlobal("sessionStorage", { getItem: (k: string) => store[k] ?? null, setItem: (k: string, x: string) => { store[k] = x; }, removeItem: (k: string) => { delete store[k]; } });
      expect(mount(fresh(), "en", { token: "t", version: "2" }).page()).toContain("✔ The project changed. Broken rules: 4 → 1.");
      expect(mount(fresh(), "en", { token: "t", version: "2" }).page()).not.toContain("The project changed");
      expect(mount(fresh(), "en", { token: "t", version: "3" }).page()).toContain("reindexing may be missing");
    });
  });
});
