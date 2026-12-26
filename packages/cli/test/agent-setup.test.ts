import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { agentSetup, agentSetupText } from "../src/agent-setup.js";
import { installHooksClaudeCode } from "../src/init.js";
import { draw, options, type MenuContext } from "../src/menu.js";

let dir: string;
beforeEach(async () => void (dir = await mkdtemp(join(tmpdir(), "flowbrain-setup-"))));
afterEach(() => rm(dir, { recursive: true, force: true }));

it("says which hooks and whether the MCP server are missing, and nothing when all is there (dec. 390)", async () => {
  const settings = join(dir, "claude/settings.json"), mcp = join(dir, "claude.json");
  const o = { settings, mcpConfig: [mcp] };
  // Without Claude Code on the machine its hooks are not missing.
  expect(await agentSetup(o)).toEqual({ hooks: [], mcp: false });
  await mkdir(join(dir, "claude"));
  expect((await agentSetup(o)).hooks).toHaveLength(4);
  expect(agentSetupText(await agentSetup(o))).toMatch(/no agent has the FlowBrain MCP server[\s\S]*hooks not installed/);
  // What an earlier version registered: recognized by its arguments, whatever the path of the command.
  const old = [{ hooks: [{ type: "command", command: "/x/tsx /x/main.ts hook claude-code" }] }];
  await writeFile(settings, JSON.stringify({ hooks: { UserPromptSubmit: old, SessionEnd: old } }));
  await writeFile(mcp, JSON.stringify({ mcpServers: { flowbrain: { command: "npx", args: ["serve"] } } }));
  const partial = await agentSetup(o);
  expect(partial).toEqual({ hooks: ["PreToolUse", "SessionStart"], mcp: true });
  expect(agentSetupText(partial)).toContain("PreToolUse and SessionStart missing (flowbrain setup adds them)");
  const c: MenuContext = { project: "/p", registry: "/p/.flowbrain", brains: ["a"], missingIndex: [], missingAnalysis: [], viewer: null, mcp: true, mcpIn: ["claude"], missingHooks: partial.hooks, agents: ["claude"], git: true, version: "dev", new: null };
  expect(draw(c, options(c), 0)).toContain("flowbrain setup adds them");
  expect(draw(c, options(c), 0)).not.toContain("All up to date");
  await installHooksClaudeCode(settings, "/x/tsx /x/main.ts hook claude-code");
  expect(agentSetupText(await agentSetup(o))).toBe("");
});
