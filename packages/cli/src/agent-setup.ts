import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { agentsWithMcp, CONFIGS_MCP } from "./agents.js";
import { ALL_HOOKS, missingHooks } from "./init.js";
import { L } from "./locale.js";

/**
 * Whether an agent on this machine reaches the graph (dec. 390): without the MCP server it cannot ask, and without the hooks
 * nothing reminds it to. Both used to be missing in silence. `status` and the menu say it.
 */
export interface AgentSetup {
  /** Claude Code's events without FlowBrain's hook; empty if Claude Code is not used here. */
  hooks: string[];
  mcp: boolean;
}

export const claudeSettings = () => join(homedir(), ".claude/settings.json");

export async function agentSetup(options: { settings?: string; mcpConfig?: string[] } = {}): Promise<AgentSetup> {
  const settings = options.settings ?? claudeSettings();
  return {
    hooks: existsSync(dirname(settings)) ? await missingHooks(settings) : [],
    mcp: (await agentsWithMcp(options.mcpConfig ?? CONFIGS_MCP())).length > 0,
  };
}

/** What is missing of the hooks, in one line, with how to add it; `null` if nothing is. */
export const hooksNotice = (missing: string[]): string | null =>
  !missing.length
    ? null
    : missing.length === ALL_HOOKS
      ? L("Claude Code hooks not installed: nothing brings the graph to the agent on its own (flowbrain setup installs them)", "faltan los hooks de Claude Code: nada le acerca el grafo al agente por su cuenta (flowbrain setup los instala)")
      : L(`Claude Code hooks from an earlier FlowBrain: ${missing.join(" and ")} missing (flowbrain setup adds them)`, `hooks de Claude Code de un FlowBrain anterior: falta ${missing.join(" y ")} (flowbrain setup los suma)`);

export function agentSetupText(s: AgentSetup): string {
  const lines = [
    ...(s.mcp ? [] : [L("no agent has the FlowBrain MCP server: none can query the graph (flowbrain menu, Connect an agent)", "ningún agente tiene el servidor MCP de FlowBrain: ninguno puede consultar el grafo (flowbrain menu, Conectar un agente)")]),
    ...[hooksNotice(s.hooks)].filter((x): x is string => x !== null),
  ];
  return lines.length ? [L("Agents on this machine:", "Agentes en esta máquina:"), ...lines.map((l) => `  ${L("warning", "aviso")}: ${l}`)].join("\n") + "\n" : "";
}
