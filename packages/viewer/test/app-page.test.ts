import { describe, expect, it } from "vitest";
import { APP_JS } from "../src/app.js";

/** The page of one project in the app (dec. 404): the setup step by step, who does the analysis and how it goes. */
const AGENTS = [{ id: "claude", name: "Claude Code", connected: true, models: [{ id: "opus", name: "Opus" }, { id: "sonnet", name: "Sonnet" }] }, { id: "opencode", name: "OpenCode", connected: false, models: [], paste: "{}", file: "~/x.json" }];
const repo = (name: string) => ({ path: `/p/packages/${name}`, name, stack: ["react"], languages: ["typescript"], extensions: [], endpoints: 1, screens: 0, tables: 0 });
const base = { id: "p-1", name: "p", path: "/p", brains: ["app"], stale: [], questions: 0, next: "analyze", viewer: true, state: "unanalyzed", needsScratch: false, agents: AGENTS, prompt: "do it", jobs: [], setup: { machine: true, repos: true, index: true, agent: true, analysis: false } };

async function mount(project: Record<string, unknown>, lang: "en" | "es" = "en") {
  const sent: Array<Record<string, unknown>> = [], listeners: Record<string, Array<(ev: unknown) => void>> = {};
  const node = (): Record<string, unknown> => ({ innerHTML: "", textContent: "", classList: { toggle() {} }, querySelector: () => null, querySelectorAll: () => [], appendChild() {}, contains: () => false, getAttribute: () => null, setAttribute() {}, removeAttribute() {} });
  const els = new Map<string, Record<string, unknown>>(), get = (id: string) => els.get(id) ?? els.set(id, node()).get(id)!;
  get("ap-view")["parentNode"] = node();
  get("ap-job")["querySelector"] = () => ({ scrollTop: 0, clientHeight: 0, scrollHeight: 0 });
  const on = (t: string, f: (ev: unknown) => void) => void (listeners[t] ??= []).push(f);
  const document = { hidden: false, title: "", activeElement: null, getElementById: (id: string) => (id === "ap-slot" || id === "ap-scratch" ? null : get(id)), addEventListener: on };
  const window = { FLOWBRAIN_SERVER: { token: "t", locale: lang }, brainI18n: { lang, L: (a: string, b: string) => (lang === "es" ? b : a), num: String, onChange() {} }, addEventListener() {}, scrollTo() {}, flowbrainOpening() {} };
  const answer = (path: string, o?: { body?: string }) => {
    if (o?.body) sent.push(JSON.parse(o.body) as Record<string, unknown>);
    return path.includes("/detect") ? { folder: "/p", max: 8, repos: [{ ...repo("p"), path: "/p" }], parts: [repo("app"), repo("server")] } : path.includes("/project") ? project : {};
  };
  const fetch = (path: string, o?: { body?: string }) => Promise.resolve({ ok: true, json: () => Promise.resolve(answer(path, o)) });
  const store: Record<string, string> = {}, localStorage = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => void (store[k] = v) };
  new Function("window", "document", "location", "fetch", "localStorage", "navigator", "setTimeout", "clearTimeout", APP_JS)(window, document, { hash: "#/project/p-1" }, fetch, localStorage, {}, () => 0, () => {});
  const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
  await settle();
  const press = async (attrs: Record<string, string>) => { listeners["click"]!.forEach((f) => f({ target: { closest: (q: string) => (q === "[data-action]" ? { getAttribute: (k: string) => attrs[k] ?? null } : null) } })); await settle(); };
  const pick = (who: string, value: string) => listeners["change"]!.forEach((f) => f({ target: { value, getAttribute: (k: string) => (k === "data-who" ? who : null) } }));
  return { html: () => String(get("ap-view")["innerHTML"]), sent, press, pick };
}

describe("a project in the app", () => {
  it("without FlowBrain: every step in view, its applications apart and one button for everything", async () => {
    const unset = { ...base, state: "unset", next: "configure", brains: [], viewer: false, setup: { machine: false, repos: false, index: false, agent: true, analysis: false } };
    const v = await mount(unset, "es");
    for (const t of ["Configurar FlowBrain acá", "Esta computadora", "Repositorios", "Índice", "Conexión con el agente", "Análisis con IA", "Hacer todo", "Solo lo que no usa IA", "varias aplicaciones adentro", "Opus (recomendado)"]) expect(v.html()).toContain(t);
    v.pick("model", "sonnet");
    await v.press({ "data-action": "setup", "data-k": "all" });
    expect(v.sent.at(-1)).toMatchObject({ action: "setup", agent: "claude", model: "sonnet", split: true, repos: ["/p/packages/app", "/p/packages/server"] });
    await v.press({ "data-action": "parts" });
    await v.press({ "data-action": "setup", "data-k": "" });
    expect(v.sent.at(-1)).toMatchObject({ action: "setup", repos: ["/p"], analyze: false });
  });

  it("of an earlier version: says what has to be done again, and does it all", async () => {
    const v = await mount({ ...base, state: "outdated", next: "analyze", needsScratch: true, setup: { ...base.setup, index: false } });
    for (const t of ["Bring this project to the new version", "it has to be read again", "again from scratch", "Do everything"]) expect(v.html()).toContain(t);
  });

  it("an agent whose model is chosen inside it says so, and its hand-made connection does not stop the rest", async () => {
    const v = await mount(base);
    v.pick("agent", "opencode");
    expect(v.html()).toContain("It uses the model you have chosen in OpenCode");
    expect(v.html()).toContain("does not stop the rest");
    await v.press({ "data-action": "setup", "data-k": "all" });
    expect(v.sent.at(-1)).toEqual({ action: "setup", agent: "opencode", analyze: true, id: "p-1" });
  });

  it("while the analysis works it tells what is written, and what to do if it stopped", async () => {
    const analysis = { started: Date.now() - 60_000, agent: "claude", model: "sonnet", scratch: false, opened: true, command: "cd /p && x", study: { done: 1, total: 2 }, features: 3, specs: 1, finished: false, last: Date.now() };
    const v = await mount({ ...base, analysis });
    for (const t of ["The analysis is under way", "Repositories studied: 1 of 2", "Features described: 3", "With their rules: 1 of 3", "This page updates by itself"]) expect(v.html()).toContain(t);
    expect(v.html()).not.toContain('data-action="setup"');
    await v.press({ "data-action": "resume" });
    expect(v.sent.at(-1)).toMatchObject({ action: "analyze", agent: "claude", model: "sonnet" });
    expect((await mount({ ...base, analysis: { ...analysis, last: Date.now() - 3_600_000 } })).html()).toContain("If you closed its console");
  });

  it("what failed is marked, and everything done stays done", async () => {
    const v = await mount({ ...base, setup: { ...base.setup, index: false }, jobs: [{ id: "j", kind: "setup", status: "failure", step: "index", lines: ["boom"] }] });
    expect(v.html()).toContain("It stopped halfway");
    expect(v.html()).toMatch(/class="bad"[^>]*><span class="ap-mark">✕<\/span><div><b>Index/);
  });

  it("with everything done there is no setup, and the project is opened", async () => {
    const v = await mount({ ...base, state: "ready", next: null, setup: { ...base.setup, analysis: true } });
    expect(v.html()).not.toContain("ap-steps");
    expect(v.html()).toContain('class="button pri" href="/p/p-1/"');
  });
});
