import { shellLine, spawnSyncCommand, splitWords } from "@flowbrain/core";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { registeredMcp } from "./state.js";
import { L } from "./locale.js";
import { brainCommand, mcpCommand } from "./init.js";
import { isYes, type MenuContext, type Environment } from "./menu.js";

/**
 * The analysis does not depend on a model: it is done by whichever coding agent the person uses. FlowBrain gives any of them
 * the same instructions (the guides the CLI prints) and verifies what it writes. Here is the only thing that changes
 * from one agent to another: how it is opened with a request and how the MCP server is registered with it.
 */

export interface Agent {
  id: "claude" | "codex" | "opencode";
  name: string;
  /** The command that has to be on the PATH. */
  command: string;
  /** The models it can be opened with, the recommended one first. Empty: it uses the one chosen inside it. */
  models: Array<{ id: string; name: string }>;
  /** How to open it, interactive, with the request already written. Without a model, the recommended one. */
  analyze(request: string, model?: string): { program: string; args: string[]; env?: Record<string, string> };
  /** How to register the MCP server with it: a line that is run, or a text to paste into its configuration. */
  mcp(cmd: string): { run: string; remove: { program: string; args: string[] } } | { paste: string; file: string };
}

export const AGENTS: Agent[] = [
  {
    id: "claude",
    name: "Claude Code",
    command: "claude",
    // The coordinator of the analysis runs on Opus (dec. 321); its subagents carry their own model.
    // They go by alias, as in the agent panel (dec. 379): Claude Code takes the latest of each family.
    models: [{ id: "opus", name: "Opus" }, { id: "sonnet", name: "Sonnet" }, { id: "fable", name: "Fable" }, { id: "haiku", name: "Haiku" }],
    // Another model is for all the work, and the subagents do most of it: without this they would stay on theirs.
    analyze: (p, model = "opus") => ({ program: "claude", args: ["--model", model, p], ...(model === "opus" ? {} : { env: { CLAUDE_CODE_SUBAGENT_MODEL: model, CLAUDE_CODE_SUBAGENT_MODEL_FORCE: "1" } }) }),
    mcp: (cmd) => ({ run: `claude mcp add --scope user flowbrain -- ${mcpCommand(cmd)} serve --sync`, remove: { program: "claude", args: ["mcp", "remove", "--scope", "user", "flowbrain"] } }),
  },
  {
    id: "codex",
    name: "Codex (OpenAI)",
    command: "codex",
    models: [],
    analyze: (p) => ({ program: "codex", args: [p] }),
    mcp: (cmd) => ({ run: `codex mcp add flowbrain -- ${mcpCommand(cmd)} serve --sync`, remove: { program: "codex", args: ["mcp", "remove", "flowbrain"] } }),
  },
  {
    id: "opencode",
    name: "OpenCode",
    command: "opencode",
    models: [],
    analyze: (p) => ({ program: "opencode", args: ["--prompt", p] }),
    // OpenCode has no command to add it without questions: the entry for its configuration goes instead.
    mcp: (cmd) => ({
      file: "~/.config/opencode/opencode.json",
      paste: JSON.stringify({ mcp: { flowbrain: { type: "local", command: [...split(mcpCommand(cmd)), "serve", "--sync"], enabled: true } } }, null, 2),
    }),
  },
];

/** Splits a shell command into words, respecting the quotes that `quotes` adds (single on POSIX, double on Windows). */
export const split = splitWords;

/** Configurations where each agent stores its MCP servers. */
export const CONFIGS_MCP = (): string[] => [
  join(homedir(), ".claude.json"),
  join(process.cwd(), ".mcp.json"),
  join(homedir(), ".codex/config.toml"),
  join(homedir(), ".config/opencode/opencode.json"),
  join(homedir(), ".config/opencode/opencode.jsonc"),
];

/** Which agents already have FlowBrain's server registered, according to the given configuration files. */
export async function agentsWithMcp(configs: string[]): Promise<Agent["id"][]> {
  const out = new Set<Agent["id"]>();
  for (const p of configs) {
    if (p.endsWith(".toml")) {
      const t = await readFile(p, "utf8").catch(() => "");
      if (/^\s*\[mcp_servers\.(?:"?flowbrain"?)\]/m.test(t)) out.add("codex");
    } else if (/opencode/.test(basename(p))) {
      const t = await readFile(p, "utf8").catch(() => "");
      if (/"mcp"\s*:[\s\S]*"flowbrain"\s*:/.test(t)) out.add("opencode");
    } else if (await registeredMcp([p])) out.add("claude");
  }
  return [...out];
}

export const installed = (c: MenuContext) => AGENTS.filter((a) => c.agents.includes(a.id));

/**
 * Asks which agent, among the installed ones. It always offers "other" (any agent, with the instructions by
 * hand), which is what null is returned for; with none installed, it goes straight to that.
 */
export async function chooseAgent(c: MenuContext, e: Environment, purpose: "analyze" | "mcp"): Promise<Agent | null> {
  const has = installed(c);
  if (!has.length) return null;
  e.write(
    purpose === "mcp"
      ? L("\nWhich agent should I connect it to?\n", "\n¿Con qué agente lo conecto?\n")
      : L("\nWhich agent should run the analysis?\n", "\n¿Con qué agente hago el análisis?\n"),
  );
  has.forEach((a, i) => e.write(`  ${i + 1}. ${a.name}${purpose === "mcp" && c.mcpIn.includes(a.id) ? L(" (already connected)", " (ya conectado)") : ""}\n`));
  e.write(
    purpose === "mcp"
      ? L(`  ${has.length + 1}. Other: I'll show you how to register it\n`, `  ${has.length + 1}. Otro: te muestro cómo se registra\n`)
      : L(`  ${has.length + 1}. Other: I'll show you the instructions to paste into the one you use\n`, `  ${has.length + 1}. Otro: te muestro las instrucciones para pegarlas en el que uses\n`),
  );
  const n = Number((await e.ask(L("Number (Enter: 1) ", "Número (Enter: 1) "))).trim() || "1");
  return Number.isInteger(n) && n >= 1 && n <= has.length ? has[n - 1]! : null;
}

/** The full analysis with the chosen agent; without an agent, the instructions to paste into any. */
export async function analyzeWith(a: Agent | null, request: string, c: MenuContext, e: Environment, model?: string): Promise<void> {
  if (!a) {
    e.write(
      [
        "",
        L("Open your coding agent (one that can run commands in the terminal) in this folder:", "Abrí tu agente de código (uno que pueda correr comandos en la terminal) en esta carpeta:"),
        `  ${c.project}`,
        L("and ask it this:", "y pedile esto:"),
        "",
        request,
        "",
        L(
          "What the agent writes stays in .flowbrain/ and FlowBrain verifies it when indexing; next time the menu sees the analysis as done.",
          "Lo que el agente escribe queda en .flowbrain/ y FlowBrain lo verifica al indexar; la próxima vez el menú ve el análisis hecho.",
        ),
        "",
      ].join("\n"),
    );
    return;
  }
  e.write(
    L(
      `Opening ${a.name} with the full analysis. It will take a while: it studies each repo end to end.\n`,
      `Abriendo ${a.name} con el análisis completo. Va a tardar: estudia cada repo de punta a punta.\n`,
    ),
  );
  const { program: program, args, env } = a.analyze(request, model);
  await e.run(program, args, c.project, env);
}

/** Registers FlowBrain's MCP server in an agent. `confirm` false when the person already said yes. */
export async function connectMcp(c: MenuContext, e: Environment, confirm = true): Promise<void> {
  const cmd = brainCommand();
  const a = await chooseAgent(c, e, "mcp");
  if (!a) {
    e.write(L("\nThis is how FlowBrain's MCP server is registered in each agent (for all your projects):\n", "\nEl servidor MCP de FlowBrain se registra así en cada agente (para todos tus proyectos):\n"));
    for (const x of AGENTS) {
      const m = x.mcp(cmd);
      e.write("run" in m ? `  ${x.name}:\n    ${m.run}\n` : `  ${x.name}, ${L("in", "en")} ${m.file}:\n${m.paste.replace(/^/gm, "    ")}\n`);
    }
    e.write(L(`  Any other MCP client: the command is  ${cmd} serve --sync  (stdio).\n`, `  Cualquier otro cliente MCP: el comando es  ${cmd} serve --sync  (stdio).\n`));
    return;
  }
  const m = a.mcp(cmd);
  if (!("run" in m)) {
    e.write(
      L(
        `\n${a.name} is configured by hand: add this to ${m.file} (if it already has "mcp", add only the flowbrain entry):\n\n${m.paste}\n\nThen open ${a.name} again.\n`,
        `\n${a.name} se configura a mano: agregá esto en ${m.file} (si ya tiene "mcp", sumá solo la entrada flowbrain):\n\n${m.paste}\n\nDespués abrí ${a.name} de nuevo.\n`,
      ),
    );
    return;
  }
  if (
    confirm &&
    !isYes(
      await e.ask(
        L(
          `I'm going to register FlowBrain's MCP server in ${a.name} (for all your projects):\n  ${m.run}\nContinue? (y/N) `,
          `Voy a registrar el servidor MCP de FlowBrain en ${a.name} (para todos tus proyectos):\n  ${m.run}\n¿Sigo? (s/N) `,
        ),
      ),
    )
  )
    return;
  if (c.mcpIn.includes(a.id)) await e.run(m.remove.program, m.remove.args, c.project);
  const line = shellLine(process.platform, m.run);
  const code = await e.run(line.program, line.args, c.project);
  e.write(
    code === 0
      ? L(`Done: open ${a.name} again so it picks it up.\n`, `Listo: abrí ${a.name} de nuevo para que lo tome.\n`)
      : L("Could not register it: check the message above.\n", "No se pudo registrar: revisá el mensaje de arriba.\n"),
  );
}

/**
 * After updating FlowBrain, the MCP server is still registered with the previous command (`npx -y …@<old version>`).
 * It registers it again with `cmd` in each agent that already had it at user level and points to another command. Those
 * configured by hand (OpenCode) or registered only in a project are left as a notice, with what needs to be done.
 */
export async function refreshMcp(
  cmd: string,
  options: { configs?: { claude: string; codex: string; opencode: string[] }; run?: (program: string, args: string[]) => number } = {},
): Promise<string[]> {
  const configs = options.configs ?? {
    claude: join(homedir(), ".claude.json"),
    codex: join(homedir(), ".codex/config.toml"),
    opencode: [join(homedir(), ".config/opencode/opencode.json"), join(homedir(), ".config/opencode/opencode.jsonc")],
  };
  const run =
    options.run ??
    ((program: string, args: string[]) => {
      return spawnSyncCommand(program, args, { stdio: "inherit" }).status ?? 1;
    });
  const tokens = split(cmd);
  const out: string[] = [];
  const register = (a: Agent) => {
    const m = a.mcp(cmd);
    if (!("run" in m)) return;
    run(m.remove.program, m.remove.args);
    const line = shellLine(process.platform, m.run);
    const ok = run(line.program, line.args) === 0;
    out.push(
      ok
        ? L(`MCP server in ${a.name} registered again with ${cmd}: open ${a.name} again so it picks it up.`, `Servidor MCP en ${a.name} registrado de nuevo con ${cmd}: abrí ${a.name} de nuevo para que lo tome.`)
        : L(`Could not register the MCP server in ${a.name} again: run  ${m.run}`, `No pude volver a registrar el servidor MCP en ${a.name}: corré  ${m.run}`),
    );
  };

  // Claude Code: the user entry (top-level `mcpServers`); a project's is not touched.
  const claude = await readFile(configs.claude, "utf8").then((t) => JSON.parse(t) as Record<string, unknown>, () => null);
  const user = (claude?.["mcpServers"] as Record<string, { command?: string; args?: string[] }> | undefined)?.["flowbrain"];
  if (user) {
    if (![user.command ?? "", ...(user.args ?? [])].join(" ").includes(tokens.join(" "))) register(AGENTS[0]!);
  } else if (claude && (await registeredMcp([configs.claude])))
    out.push(L("Claude Code has FlowBrain's MCP server registered only in a project: register it again from the menu (Connect an agent).", "Claude Code tiene el servidor MCP de FlowBrain registrado solo en un proyecto: registralo de nuevo desde el menú (Conectar un agente)."));

  const codex = await readFile(configs.codex, "utf8").catch(() => "");
  if (/^\s*\[mcp_servers\.(?:"?flowbrain"?)\]/m.test(codex) && !tokens.every((t) => codex.includes(t))) register(AGENTS[1]!);

  for (const p of configs.opencode) {
    const t = await readFile(p, "utf8").catch(() => "");
    if (/"mcp"\s*:[\s\S]*"flowbrain"\s*:/.test(t) && !tokens.every((x) => t.includes(x))) {
      const m = AGENTS[2]!.mcp(cmd);
      if ("paste" in m) out.push(L(`OpenCode is configured by hand: replace the flowbrain entry in ${p} with:\n${m.paste}`, `OpenCode se configura a mano: reemplazá la entrada flowbrain de ${p} por:\n${m.paste}`));
    }
  }
  return out;
}
