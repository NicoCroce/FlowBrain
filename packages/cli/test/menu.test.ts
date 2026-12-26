import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { AGENTS, agentsWithMcp, split, refreshMcp } from "../src/agents.js";
import { wizard } from "../src/wizard.js";
import { execute } from "../src/main.js";
import { setLocale, locale } from "../src/locale.js";
import { action, menu, menuContext, draw, choose, isNewer, options, ANALYSIS_PROMPT, FROM_SCRATCH_PROMPT, analysisPrompt, next, lastPublished, type MenuContext, type Environment } from "../src/menu.js";
import { indexOutdated, analysisOutdated, analysisVersionOf, stampAnalysis } from "../src/state.js";
import { GRAPH_FORMAT, INDEX_VERSION, ANALYSIS_VERSION, ANALYSIS_FILE } from "@flowbrain/core";
import { mcpCommand } from "../src/init.js";

/** How a registration line is run: through `sh -c` on POSIX; on Windows split into words, without a shell (shellLine). */
const viaShell = process.platform === "win32" ? "" : "sh -c ";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-menu-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** A fake environment: records what is run and answers with the given keys and answers. */
function fake(keys: string[] = [], responses: string[] = []) {
  const runs: string[] = [];
  const output: string[] = [];
  const e: Environment = {
    flowbrain: async (args, cwd) => {
      runs.push(`flowbrain ${args.join(" ")} @${cwd}`);
      return { code: 0, stdout: "hecho\n", stderr: "" };
    },
    run: async (p, args, cwd) => {
      runs.push(`${p} ${args.join(" ").slice(0, 40)} @${cwd}`);
      return 0;
    },
    write: (t) => void output.push(t),
    key: async () => keys.shift() ?? "exit",
    ask: async () => responses.shift() ?? "",
    clean: () => {},
  };
  return { e, runs: runs, output: output };
}

/** After an analysis the menu reads what is left for a person (dec. 328): the fake answers with no list, so it offers nothing. */
const ASKS = "flowbrain questions --json @/p";

const base: MenuContext = { project: "/p", registry: null, brains: [], missingIndex: [], missingAnalysis: [], viewer: null, mcp: false, mcpIn: [], agents: ["claude"], git: true, version: "dev", new: null };

describe("the menu asks what the analysis left open, without a model (dec. 328)", () => {
  const ready = { ...base, registry: "/p/.flowbrain", brains: ["web", "api"], mcp: true };
  const q = (id: string, about: string, question: string, extra: object = {}) => ({ id, brain: "web", source: "page", about, file: `web/product/${about}.md`, line: 9, question, answer: null, status: "open", ...extra });
  /** A fake whose `flowbrain questions --json` answers with `list`, and that keeps what is answered. */
  function withQuestions(list: object[], responses: string[]) {
    const f = fake([], responses);
    const flowbrain = f.e.flowbrain;
    f.e.flowbrain = async (args, cwd) => {
      const r = await flowbrain(args, cwd);
      if (args[0] === "questions" && args[1] === "--json") return { code: 0, stdout: JSON.stringify({ questions: list }), stderr: "" };
      if (args[0] === "questions" && args[1] === "answer") return args[3] === "bad" ? { code: 1, stdout: "", stderr: "error: that answer is refused\n" } : { code: 0, stdout: `Answer written for ${args[2]}.\n`, stderr: "" };
      return r;
    };
    return f;
  }

  it("the option appears only with questions waiting, with how many", () => {
    expect(options(ready).map((o) => o.key)).not.toContain("questions");
    expect(options({ ...ready, questions: 0 }).map((o) => o.key)).not.toContain("questions");
    const ops = options({ ...ready, questions: 12 });
    expect(ops.map((o) => o.key)).toEqual(["configure", "analyze", "questions", "reindex", "status", "mcp", "update", "locale", "app", "exit"]);
    expect(ops[2]!.title).toBe("Answer the open questions (12)");
  });

  it("goes through them one by one: each answer is written with the command, a refused one is asked again, Enter skips", async () => {
    const f = withQuestions([q("q-1", "feat-cart", "Is the cart kept between sessions?"), q("q-2", "feat-cart", "Who can empty it?"), q("q-3", "feat-cart", "Answered already?", { answer: "yes", status: "answered" })], ["bad", "Yes, 30 days.", ""]);
    const c = { ...ready, questions: 2 };
    expect(await action(options(c)[2]!, c, f.e)).toBe(true);
    expect(f.runs).toEqual(["flowbrain questions --json @/p", "flowbrain questions answer q-1 bad @/p", "flowbrain questions answer q-1 Yes, 30 days. @/p"]);
    const out = f.output.join("");
    expect(out).toMatch(/\[1\/2\] web · feat-cart {2}\(web\/product\/feat-cart\.md:9\)\nIs the cart kept between sessions\?/);
    expect(out).toMatch(/error: that answer is refused\nAnswer written for q-1\.\n[\s\S]*\[2\/2\][\s\S]*Who can empty it\?/);
    expect(out).toMatch(/1 answered, 1 still open/);
    // The one already answered is not asked again.
    expect(out).not.toContain("Answered already?");
  });

  it("after the analysis it offers to go through what is left; a no leaves them in the list and says where", async () => {
    const list = [q("q-1", "feat-cart", "Is the cart kept between sessions?"), { ...q("q-9", "connections", "A note of the registry"), brain: null, source: "connection" }];
    const c = { ...ready, missingAnalysis: ["web", "api"] };
    // The answers, in order: which agent (Enter: the first), go through them now (Enter: yes), the answer.
    const yes = withQuestions(list, ["", "", "Yes."]);
    await action(options(c)[1]!, c, yes.e);
    expect(yes.runs.slice(1)).toEqual(["flowbrain questions --json @/p", "flowbrain questions --json @/p", "flowbrain questions answer q-1 Yes. @/p"]);
    expect(yes.runs[0]).toMatch(/^claude /);
    // The note of the registry is not FlowBrain's to answer: it is not counted in the offer, and the walk says so.
    expect(yes.output.join("")).toMatch(/1 answered, 1 still open[\s\S]*1 note in flowbrain\.yaml/);
    const no = withQuestions(list, ["", "n"]);
    await action(options(c)[1]!, c, no.e);
    expect(no.runs.slice(1)).toEqual(["flowbrain questions --json @/p"]);
    expect(no.output.join("")).toMatch(/They stay in the list: this menu's "Answer the open questions" or flowbrain questions ask/);
    // The request to the agent also asks for it, but the menu does not depend on the agent doing it.
    expect(ANALYSIS_PROMPT).toContain("Then ask me the questions `flowbrain questions` lists");
  });

  it("menuContext counts what the brains' files hold and nobody answered", async () => {
    const reg = join(dir, ".flowbrain");
    await mkdir(join(reg, "web/product"), { recursive: true });
    await mkdir(join(reg, "web/repos/repo-web"), { recursive: true });
    await writeFile(join(reg, "flowbrain.yaml"), ["version: 1", "brains:", "  - name: web", "    repos: [{ path: ../web }]", ""].join("\n"));
    await writeFile(join(reg, "web/product/feat-cart.md"), ["---", "id: feat-cart", "---", "## Open questions", "", "- Is the cart kept between sessions?", "- Who can empty it?", "  - Answer: anyone.", ""].join("\n"));
    await writeFile(join(reg, "web/repos/repo-web/questions.md"), "- Which queue does it publish to?\n");
    expect((await menuContext(dir, { hasCommand: () => false, mcpConfig: [], last: async () => null })).questions).toBe(2);
  });
});

describe("menu", () => {
  it("unconfigured: set up first; reindex, viewer and status do not appear", () => {
    const ops = options(base).map((o) => o.key);
    expect(ops).toEqual(["configure", "analyze", "mcp", "update", "locale", "app", "exit"]);
    expect(options(base)[1]!.detail).toContain("sets it up first");
  });

  it("configured and with a viewer: all the options, and the status in the header", () => {
    const c = { ...base, registry: "/p/.flowbrain", brains: ["web", "api"], viewer: "/p/.flowbrain/flowbrain.html", mcp: true };
    expect(options(c).map((o) => o.key)).toEqual(["configure", "analyze", "reindex", "viewer", "status", "mcp", "update", "locale", "app", "exit"]);
    const t = draw(c, options(c), 0);
    expect(t).toContain("2 brains: web, api");
    expect(t).toContain("MCP connected");
  });

  it("detects the project from a subdirectory and reads its brains", async () => {
    await mkdir(join(dir, ".flowbrain"), { recursive: true });
    await writeFile(join(dir, ".flowbrain/flowbrain.yaml"), "version: 1\nbrains:\n  - name: web\n    repos:\n      - path: \"../web\"\n");
    await mkdir(join(dir, "web/src"), { recursive: true });
    const c = await menuContext(join(dir, "web/src"), { hasCommand: () => false, mcpConfig: [] });
    expect(c.project).toBe(dir);
    expect(c.brains).toEqual(["web"]);
    expect(c.agents).toEqual([]);
    expect(options(c).find((o) => o.key === "analyze")!.detail).toContain("I give you the instructions");
  });

  it("choose with arrows, with the number, or quit with q", async () => {
    const ops = options(base);
    expect((await choose(base, ops, fake(["down", "down", "up", "enter"]).e)).key).toBe("analyze");
    expect((await choose(base, ops, fake(["3"]).e)).key).toBe("mcp");
    expect((await choose(base, ops, fake(["9", "exit"]).e)).key).toBe("exit");
  });

  it("analyze configured: indexes what is missing and opens Claude Code with the full analysis, in the project", async () => {
    const f = fake();
    const c = { ...base, registry: "/p/.flowbrain", brains: ["web"], missingIndex: ["web"], missingAnalysis: ["web"] };
    expect(await action(options(c)[1]!, c, f.e)).toBe(true);
    // The coordinator runs on Opus and follows the plan's guide, delegating to the three roles (dec. 321).
    expect(f.runs).toEqual(["flowbrain brains apply @/p", `claude ${["--model", "opus", ANALYSIS_PROMPT].join(" ").slice(0, 40)} @/p`, ASKS]);
    expect(ANALYSIS_PROMPT).toMatch(/plan --guide[\s\S]*explicitly ask you to use subagents[\s\S]*flowbrain-study[\s\S]*flowbrain-features[\s\S]*flowbrain-specs/);
    expect(ANALYSIS_PROMPT).toMatch(/ask me all the questions together and wait/);
  });

  it("the analysis is done with the chosen agent, or with the instructions to paste into any", async () => {
    const c = { ...base, registry: "/p/.flowbrain", brains: ["web"], missingAnalysis: ["web"], agents: ["claude", "codex", "opencode"] as MenuContext["agents"] };
    const analyze = options(c)[1]!;
    const codex = fake([], ["2"]);
    await action(analyze, c, codex.e);
    expect(codex.runs).toEqual([`codex ${ANALYSIS_PROMPT.slice(0, 40)} @/p`, ASKS]);
    const oc = fake([], ["3"]);
    await action(analyze, c, oc.e);
    expect(oc.runs).toEqual([`opencode --prompt ${ANALYSIS_PROMPT.slice(0, 31)} @/p`, ASKS]);
    // "Other" (and without any agent installed): runs nothing, prints the full request.
    for (const [ctx, resp] of [[c, "4"], [{ ...c, agents: [] }, ""]] as Array<[MenuContext, string]>) {
      const other = fake([], [resp]);
      await action(analyze, ctx, other.e);
      expect(other.runs).toEqual([]);
      expect(other.output.join("")).toContain(ANALYSIS_PROMPT);
    }
  });

  it("the chosen model does all the work, its subagents too; Opus leaves each one with its own", () => {
    const claude = AGENTS.find((a) => a.id === "claude")!;
    expect(claude.models[0]!.id).toBe("opus");
    expect(claude.analyze("x")).toEqual({ program: "claude", args: ["--model", "opus", "x"] });
    expect(claude.analyze("x", "sonnet")).toEqual({ program: "claude", args: ["--model", "sonnet", "x"], env: { CLAUDE_CODE_SUBAGENT_MODEL: "sonnet", CLAUDE_CODE_SUBAGENT_MODEL_FORCE: "1" } });
  });

  it("MCP in Codex runs its command; in OpenCode, and in another, it shows what to paste", async () => {
    const c = { ...base, agents: ["claude", "codex", "opencode"] as MenuContext["agents"], mcpIn: ["codex"] as MenuContext["mcpIn"], mcp: true };
    const mcp = options(c).find((o) => o.key === "mcp")!;
    expect(mcp.detail).toContain("connected in Codex (OpenAI)");
    const codex = fake([], ["2", "s"]);
    await action(mcp, c, codex.e);
    // It was already connected: it removes it and registers it again.
    expect(codex.runs[0]).toBe("codex mcp remove flowbrain @/p");
    expect(codex.runs[1]!.startsWith(`${viaShell}codex mcp add flowbrain -- `)).toBe(true);
    const oc = fake([], ["3"]);
    await action(mcp, c, oc.e);
    expect(oc.runs).toEqual([]);
    expect(oc.output.join("")).toMatch(/opencode\.json[\s\S]*"type": "local"[\s\S]*"serve",\s*"--sync"/);
    const other = fake([], ["4"]);
    await action(mcp, c, other.e);
    expect(other.output.join("")).toMatch(/Claude Code:[\s\S]*Codex \(OpenAI\):[\s\S]*OpenCode, in[\s\S]*serve --sync {2}\(stdio\)/);
  });

  it("detects in which agents the MCP is registered and splits the command into words", async () => {
    await mkdir(join(dir, ".codex"), { recursive: true });
    await writeFile(join(dir, ".codex/config.toml"), 'model = "x"\n\n[mcp_servers.flowbrain]\ncommand = "flowbrain"\n');
    await writeFile(join(dir, "opencode.json"), '{ "mcp": { "other": {}, "flowbrain": { "type": "local" } } }');
    await writeFile(join(dir, "claude.json"), '{ "mcpServers": {} }');
    expect(await agentsWithMcp([join(dir, "claude.json"), join(dir, ".codex/config.toml"), join(dir, "opencode.json"), join(dir, "no-existe.json")])).toEqual(["codex", "opencode"]);
    expect(split(`'/a b/tsx' /c/main.ts`)).toEqual(["/a b/tsx", "/c/main.ts"]);
    expect(split(`'it'\\''s' x`)).toEqual(["it's", "x"]);
  });

  it("the next step follows the order repos → index → analysis → MCP, and the menu starts standing on it", async () => {
    const c = { ...base, registry: "/p/.flowbrain", brains: ["web", "api"] };
    expect(next(base)?.key).toBe("configure");
    expect(next({ ...c, missingIndex: ["web"], missingAnalysis: ["web", "api"] })?.key).toBe("reindex");
    expect(next({ ...c, missingAnalysis: ["web", "api"] })).toEqual({ key: "analyze", reason: "full analysis missing in all the brains" });
    // A brain indexed by an earlier FlowBrain is reindexed before the analysis (otherwise the analysis does not see the external effects).
    expect(next({ ...c, oldIndex: ["api"], missingAnalysis: ["web", "api"] })).toEqual({ key: "reindex", reason: "api indexed by an earlier FlowBrain whose index format changed" });
    expect(next(c)?.key).toBe("mcp");
    expect(next({ ...c, mcp: true })).toBeNull();
    const withAnalysis = { ...c, missingAnalysis: ["api"] };
    expect(draw(withAnalysis, options(withAnalysis), 0)).toContain("Next step:");
    expect((await choose(withAnalysis, options(withAnalysis), fake(["enter"]).e)).key).toBe("analyze");
  });

  it("connecting the MCP asks for confirmation; without a yes nothing runs", async () => {
    const mcp = options(base).find((o) => o.key === "mcp")!;
    const no = fake([], ["1", "n"]);
    await action(mcp, base, no.e);
    expect(no.runs).toEqual([]);
    const si = fake([], ["1", "s"]);
    await action(mcp, base, si.e);
    expect(si.runs).toHaveLength(1);
    expect(si.runs[0]!.startsWith(`${viaShell}claude mcp add --scope user flowbrain`)).toBe(true);
  });

  it("the language option toggles English and Spanish, stores it, says where and the menu redraws in the new language", async () => {
    try {
      const saved: string[] = [];
      const f = fake();
      f.e.saveLocale = async (lang) => (saved.push(lang), "/home/x/.config/flowbrain/config.json");
      const op = options(base).find((o) => o.key === "locale")!;
      expect(op.title).toBe("Language: English · switch to Español");
      expect(await action(op, base, f.e)).toBe(true);
      expect(locale()).toBe("es");
      expect(saved).toEqual(["es"]);
      expect(f.output.join("")).toContain("Quedó guardado en /home/x/.config/flowbrain/config.json");
      const es = draw(base, options(base), 0);
      expect(es).toContain("Configurar este proyecto");
      expect(es).toContain("Idioma: castellano · cambiar a English");
      // And back; without somewhere to store it, it says so.
      const g = fake();
      g.e.saveLocale = async () => null;
      await action(options(base).find((o) => o.key === "locale")!, base, g.e);
      expect(locale()).toBe("en");
      expect(g.output.join("")).toContain("only for this session");
      expect(draw(base, options(base), 0)).toContain("Set up / update this project");
    } finally {
      setLocale("en");
    }
  });

  it("quit ends the menu", async () => {
    expect(await action({ key: "exit", title: "Salir", detail: "" }, base, fake().e)).toBe(false);
  });
});

/** A project with two synthetic subrepos: a front end and an API. */
async function project(): Promise<string> {
  const p = join(dir, "shop");
  const w = async (f: string, t: string) => {
    await mkdir(join(p, f, ".."), { recursive: true });
    await writeFile(join(p, f), t);
  };
  await mkdir(join(p, "web/.git"), { recursive: true });
  await mkdir(join(p, "api/.git"), { recursive: true });
  await w("web/package.json", '{ "name": "web", "dependencies": { "react": "18.0.0" } }');
  await w("web/src/main.ts", "export const hola = () => fetch(\"/api/pedidos\");\n");
  await w("api/package.json", '{ "name": "api", "dependencies": { "express": "4.0.0" } }');
  await w("api/src/app.ts", "import express from \"express\";\nconst app = express();\napp.get(\"/api/pedidos\", (_q, r) => r.json([]));\n");
  return p;
}

describe("new-project wizard", () => {
  /** Test environment: `setup` does not touch the machine; the rest of flowbrain runs for real. */
  function environment(responses: string[]) {
    const f = fake([], responses);
    f.e.flowbrain = async (args, cwd) => {
      f.runs.push(`flowbrain ${args.join(" ")}`);
      return args[0] === "setup" ? { code: 0, stdout: "", stderr: "" } : execute(args, { FLOWBRAIN_COMMAND: "flowbrain" }, cwd, async () => "");
    };
    f.e.context = (cwd) => menuContext(cwd, { hasCommand: () => true, mcpConfig: [] });
    return f;
  }

  it("in order: machine, repos (confirmed), index; MCP and analysis only with a yes", async () => {
    const p = await project();
    // folder (Enter), outside (none), one per repo, confirm, MCP no, analysis no, viewer no.
    const f = environment(["", "", "1", "", "n", "n", "n"]);
    await wizard(await f.e.context!(p), f.e);
    expect(f.runs).toEqual(["flowbrain setup", "flowbrain brains apply"]);
    for (const b of ["web", "api"]) expect(existsSync(join(p, ".flowbrain", b, "_build/graph.json"))).toBe(true);
    const text = f.output.join("");
    expect(text).toMatch(/1\. api: express[\s\S]*2\. web: react/);
    expect(text).toContain("Whatever is left unchecked is still pending");
    // Resumes: the project is already configured and indexed; what follows is the analysis.
    expect(next(await f.e.context!(p))?.key).toBe("analyze");
  });

  it("leaves out the chosen repos and, with a yes, starts the full analysis", async () => {
    const p = await project();
    const f = environment(["", "2", "", "n", "s", "1", "n"]);
    await wizard(await f.e.context!(p), f.e);
    expect(existsSync(join(p, ".flowbrain/flowbrain.yaml"))).toBe(true);
    const c = await f.e.context!(p);
    // A single repo: one brain named after the project, without the repo that was left out.
    expect(c.brains).toEqual(["shop"]);
    const yaml = readFileSync(join(p, ".flowbrain/flowbrain.yaml"), "utf8");
    expect(yaml).toMatch(/path: "\.\.\/api"/);
    expect(yaml).not.toMatch(/ruta: "\.\.\/web"/);
    expect(f.runs.at(-1)).toBe(`claude ${["--model", "opus", ANALYSIS_PROMPT].join(" ").slice(0, 40)} @${p}`);
  });

  it("without code it creates nothing: says so and waits for there to be code", async () => {
    await writeFile(join(dir, "README.md"), "# idea\n");
    const f = environment(["", "n"]);
    await wizard(await f.e.context!(dir), f.e);
    expect(existsSync(join(dir, ".flowbrain"))).toBe(false);
    expect(f.output.join("")).toContain("No code found");
  });

  it("if not confirmed, it touches nothing", async () => {
    const p = await project();
    const f = environment(["", "", "1", "n"]);
    await wizard(await f.e.context!(p), f.e);
    expect(existsSync(join(p, ".flowbrain"))).toBe(false);
  });
});


describe("new version and Update FlowBrain", () => {
  it("compares published versions; a suffix (-stage) never wins", () => {
    expect(isNewer("0.1.2", "0.1.1")).toBe(true);
    expect(isNewer("0.10.0", "0.9.9")).toBe(true);
    expect(isNewer("0.1.1", "0.1.1")).toBe(false);
    expect(isNewer("0.1.0", "0.1.1")).toBe(false);
    expect(isNewer("0.0.0-stage", "0.1.1")).toBe(false);
    expect(isNewer("0.2.0", "dev")).toBe(false);
  });

  it("the menu shows the version and recommends updating when there is a new one", () => {
    const c: MenuContext = { ...base, version: "0.1.1", new: "0.1.2" };
    const ops = options(c);
    const text = draw(c, ops, 0);
    expect(text).toContain("0.1.1");
    expect(text).toMatch(/New version 0\.1\.2 available.*you have 0\.1\.1.*Update FlowBrain/);
    expect(ops.find((o) => o.key === "update")?.detail).toContain("installs 0.1.2");
    expect(draw({ ...c, new: null }, ops, 0)).not.toContain("New version");
  });

  it("installs the new one and lets it register the MCP with its version (setup --mcp)", async () => {
    const f = fake([], ["s"]);
    const c: MenuContext = { ...base, version: "0.1.1", new: "0.1.2" };
    await action(options(c).find((o) => o.key === "update")!, c, f.e);
    expect(f.runs).toEqual(["npm install -g @nicocroce/flowbrain@latest @/p", "flowbrain setup --mcp @/p"]);
  });

  it("after updating a configured project, the NEW binary's menu takes over to check the index and the analysis", async () => {
    const f = fake([], ["s"]);
    const c: MenuContext = { ...base, registry: "/p/.flowbrain", brains: ["web", "api"], version: "0.1.1", new: "0.2.0" };
    // The old menu closes: the person goes on in the new version's menu.
    expect(await action(options(c).find((o) => o.key === "update")!, c, f.e)).toBe(false);
    expect(f.runs).toEqual([
      "npm install -g @nicocroce/flowbrain@latest @/p",
      "flowbrain setup --mcp @/p",
      `flowbrain menu --after-update --lang ${locale()} @/p`,
    ]);
    expect(f.output.join("")).toMatch(/Opening the new version/);
  });

  it("if the new version does not open after the update, it says so and the old menu stays", async () => {
    const f = fake([], ["s"]);
    f.e.run = async (p, args) => (args.includes("--after-update") ? 1 : 0);
    const c: MenuContext = { ...base, registry: "/p/.flowbrain", brains: ["web"], version: "0.1.1", new: "0.2.0" };
    expect(await action(options(c).find((o) => o.key === "update")!, c, f.e)).toBe(true);
    expect(f.output.join("")).toMatch(/did not open[\s\S]*run flowbrain again/);
  });

  it("the new menu after an update says when the index and the analysis are already up to date", async () => {
    const f = fake(["exit"], [""]);
    const c: MenuContext = { ...base, registry: "/p/.flowbrain", brains: ["web"], oldIndex: [], oldAnalysis: [], version: "0.2.0" };
    await menu("/p", { ...f.e, context: async () => c }, { afterUpdate: true });
    expect(f.runs).toEqual([]);
    expect(f.output.join("")).toMatch(/0\.2\.0: the index and the analysis are up to date/);
  });

  it("opening the menu on a project indexed with an earlier format reindexes it before showing the menu", async () => {
    const f = fake(["exit"], [""]);
    const c: MenuContext = { ...base, registry: "/p/.flowbrain", brains: ["web", "api"], oldIndex: ["web", "api"] };
    await menu("/p", { ...f.e, context: async () => c });
    expect(f.runs).toEqual(["flowbrain brains apply @/p"]);
    expect(f.output.join("")).toMatch(/All the brains were indexed by an earlier FlowBrain[\s\S]*reindexing the whole project/);
  });

  it("an index of the current format does not trigger the reindex on open", async () => {
    const f = fake(["exit"], []);
    const c: MenuContext = { ...base, registry: "/p/.flowbrain", brains: ["web"], oldIndex: [] };
    await menu("/p", { ...f.e, context: async () => c });
    expect(f.runs).toEqual([]);
  });

  it("refreshMcp registers again only where it points to another version", async () => {
    const cmd = "npx -y @nicocroce/flowbrain@0.1.2";
    const claude = join(dir, "claude.json"), codex = join(dir, "config.toml"), opencode = join(dir, "opencode.json");
    await writeFile(claude, JSON.stringify({ mcpServers: { flowbrain: { command: "npx", args: ["-y", "@nicocroce/flowbrain@0.1.1", "serve", "--sync"] } } }));
    await writeFile(codex, '[mcp_servers.flowbrain]\ncommand = "npx"\nargs = ["-y", "@nicocroce/flowbrain@0.1.2", "serve", "--sync"]\n');
    await writeFile(opencode, JSON.stringify({ mcp: { flowbrain: { type: "local", command: ["npx", "-y", "@nicocroce/flowbrain@0.1.1", "serve", "--sync"] } } }));
    const runs: string[] = [];
    const lines = await refreshMcp(cmd, { configs: { claude, codex, opencode: [opencode] }, run: (p, a) => (runs.push(`${p} ${a.join(" ")}`), 0) });
    // Claude Code was on 0.1.1: it is removed and added again; Codex was already on 0.1.2: it is left alone.
    expect(runs).toEqual(["claude mcp remove --scope user flowbrain", `${viaShell}claude mcp add --scope user flowbrain -- ${mcpCommand(cmd)} serve --sync`]);
    expect(lines.join("\n")).toMatch(/Claude Code registered again/);
    expect(lines.join("\n")).toMatch(/OpenCode is configured by hand[\s\S]*0\.1\.2/);
  });
});

describe("new version notice", () => {
  it("with FLOWBRAIN_NO_UPDATE_CHECK it does not go out to the network and returns null", async () => {
    const fake = vi.fn(async () => new Response(JSON.stringify({ version: "99.0.0" })));
    vi.stubGlobal("fetch", fake);
    try {
      expect(await lastPublished({ FLOWBRAIN_NO_UPDATE_CHECK: "1" })).toBeNull();
      expect(await lastPublished({ FLOWBRAIN_NO_UPDATE_CHECK: "" })).toBeNull();
      expect(fake).not.toHaveBeenCalled();
      // Without the variable it does query the npm registry.
      expect(await lastPublished({})).toBe("99.0.0");
      expect(fake).toHaveBeenCalledTimes(1);
      expect(String((fake.mock.calls[0] as unknown[])[0])).toContain("registry.npmjs.org");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("index format after an update", () => {
  const brain = async (graph: unknown, files: Record<string, unknown> = {}) => {
    const root = join(dir, "brain");
    await mkdir(join(root, "_build/files"), { recursive: true });
    if (graph !== undefined) await writeFile(join(root, "_build/graph.json"), JSON.stringify(graph));
    for (const [n, j] of Object.entries(files)) await writeFile(join(root, "_build/files", n), JSON.stringify(j));
    return root;
  };

  it("a brain compiled and indexed with the current formats is not outdated", async () => {
    expect(indexOutdated(await brain({ version: GRAPH_FORMAT }, { "repo-a.json": { version: INDEX_VERSION } }))).toBe(false);
  });

  it("an older graph format (or a graph without version, before 0.12) is outdated", async () => {
    expect(indexOutdated(await brain({ version: GRAPH_FORMAT - 1 }, { "repo-a.json": { version: INDEX_VERSION } }))).toBe(true);
    await rm(join(dir, "brain"), { recursive: true, force: true });
    expect(indexOutdated(await brain({}, { "repo-a.json": { version: INDEX_VERSION } }))).toBe(true);
  });

  it("a repo indexed with an older index version is outdated", async () => {
    expect(indexOutdated(await brain({ version: GRAPH_FORMAT }, { "repo-a.json": { version: INDEX_VERSION }, "repo-b.json": { version: INDEX_VERSION - 1 } }))).toBe(true);
  });

  it("a brain never compiled is missing, not outdated", async () => {
    expect(indexOutdated(await brain(undefined))).toBe(false);
  });
});

describe("from-scratch analysis and analysis version (dec. 322)", () => {
  const analyzed: MenuContext = { ...base, registry: "/p/.flowbrain", brains: ["web"], missingAnalysis: [], oldAnalysis: [], mcp: true };
  const claude = (prompt: string) => `claude ${["--model", "opus", prompt].join(" ").slice(0, 40)} @/p`;

  it("with an analysis already there it asks, explaining what from scratch means; no by default", async () => {
    const f = fake([], ["", "1"]);
    await action(options(analyzed)[1]!, analyzed, f.e);
    expect(f.output.join("")).toMatch(/as if FlowBrain had never been installed[\s\S]*rewrites the profiles, the extractors, the notes and the checks[\s\S]*connections, the features and the specifications[\s\S]*takes long/);
    expect(f.runs).toEqual([claude(ANALYSIS_PROMPT), ASKS]);
  });

  it("on yes the coordinator plans with --all and rewrites, keeping what a person confirmed", async () => {
    const f = fake([], ["y", "1"]);
    const seen: string[] = [];
    f.e.run = async (p, args) => (seen.push(args.at(-1)!), 0);
    await action(options(analyzed)[1]!, analyzed, f.e);
    expect(seen).toEqual([analysisPrompt(true)]);
    expect(analysisPrompt(true)).toContain(FROM_SCRATCH_PROMPT);
    expect(FROM_SCRATCH_PROMPT).toMatch(/flowbrain plan --json --all[\s\S]*rewrite \(not patch\)[\s\S]*origin: person[\s\S]*curated pages/);
    expect(ANALYSIS_PROMPT).toMatch(/flowbrain plan --done/);
  });

  it("without an analysis there is no question: it is already from scratch", async () => {
    const f = fake();
    const c = { ...analyzed, missingAnalysis: ["web"] };
    await action(options(c)[1]!, c, f.e);
    expect(f.output.join("")).not.toMatch(/Start from scratch/);
    expect(f.runs).toEqual([claude(ANALYSIS_PROMPT), ASKS]);
  });

  it("an older analysis version is the next step, before the index", () => {
    const s = next({ ...analyzed, missingIndex: ["web"], oldAnalysis: ["web"] });
    expect(s?.key).toBe("analyze");
    expect(s?.reason).toMatch(/requires analyzing web again from scratch/);
  });

  it("on open, an older analysis says so before the menu and, on yes, reindexes and starts from scratch", async () => {
    const f = fake(["exit"], ["", "1", ""]);
    const seen: string[] = [];
    f.e.run = async (p, args) => (seen.push(`${p} ${args.at(-1)}`), 0);
    const c = { ...analyzed, oldIndex: ["web"], oldAnalysis: ["web"] };
    await menu("/p", { ...f.e, context: async () => c });
    const out = f.output.join("");
    // One message, even though the index format changed too: the analysis indexes first.
    expect(out).toMatch(/requires reindexing and analyzing the whole project again from scratch[\s\S]*as if FlowBrain had never been installed/);
    expect(out).not.toMatch(/indexed by an earlier FlowBrain/);
    expect(f.runs).toEqual(["flowbrain brains apply @/p", ASKS]);
    expect(seen).toEqual([`claude ${analysisPrompt(true)}`]);
  });

  it("on open, a no leaves it pending (the next step points to it) and only reindexes an outdated index", async () => {
    const f = fake(["exit"], ["n", ""]);
    const c = { ...analyzed, oldIndex: ["web"], oldAnalysis: ["web"] };
    const draws: string[] = [];
    const write = f.e.write;
    await menu("/p", { ...f.e, write: (t) => (draws.push(t), write(t)), context: async () => c });
    expect(f.output.join("")).toMatch(/stays pending/);
    expect(f.runs).toEqual(["flowbrain brains apply @/p"]);
    expect(draws.join("")).toMatch(/Next step:.*Analyze the whole project.*again from scratch/);
  });

  it("the analysis version: unstamped analysis counts as 1, never analyzed is null, a lower stamp is outdated", async () => {
    const root = join(dir, "brain");
    await mkdir(root, { recursive: true });
    expect(analysisVersionOf(root)).toBeNull();
    expect(analysisOutdated(root)).toBe(false);
    await mkdir(join(root, "profiles"));
    expect(analysisVersionOf(root)).toBe(1);
    expect(analysisOutdated(root)).toBe(ANALYSIS_VERSION > 1);
    await writeFile(join(root, ANALYSIS_FILE), JSON.stringify({ version: 0 }));
    expect(analysisOutdated(root)).toBe(true);
    await stampAnalysis(root, new Date("2026-12-02T10:00:00Z"));
    expect(JSON.parse(readFileSync(join(root, ANALYSIS_FILE), "utf8"))).toEqual({ version: ANALYSIS_VERSION, date: "2026-12-02" });
    expect(analysisOutdated(root)).toBe(false);
  });

  it("flowbrain plan --done stamps every brain (or the one given) and the menu reads it", async () => {
    await mkdir(join(dir, ".flowbrain"), { recursive: true });
    await writeFile(join(dir, ".flowbrain/flowbrain.yaml"), 'version: 1\nbrains:\n  - name: web\n    repos:\n      - path: "../web"\n  - name: api\n    repos:\n      - path: "../api"\n');
    const reg = join(dir, ".flowbrain");
    for (const b of ["web", "api"]) await mkdir(join(reg, b), { recursive: true });
    const r = await execute(["plan", "--done", "--brain", "web", "--root", reg], {}, dir, async () => "");
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/stamped as finished.*in web\./);
    const c = await menuContext(dir, { hasCommand: () => false, mcpConfig: [] });
    expect(c.oldAnalysis).toEqual([]);
    const all = await execute(["plan", "--done", "--root", reg], {}, dir, async () => "");
    expect(all.stdout).toMatch(/in web, api\./);
  });
});
