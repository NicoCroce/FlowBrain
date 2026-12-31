import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readRegistry } from "@flowbrain/core";
import { acpAgent, mayDo, modelsOf, onPath, opencodeLimits, ownAgents, type AcpAgent } from "../src/acp.js";
import { createAgent, type Job } from "../src/agent.js";
import type { AgentInvocation } from "../src/providers.js";

/**
 * Any agent that speaks ACP is recognized by its greeting and serves a request with FlowBrain's limits. A fake one, in Node,
 * talks the protocol: `MODE` says how it behaves and `LOG` keeps what it was sent.
 */
const FAKE = `
const fs = require("node:fs"), mode = process.env.MODE, say = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
const up = (update) => say({ method: "session/update", params: { sessionId: "s1", update } });
if (mode === "other") { console.log("goose: database migrations"); process.exit(1); }
let rest = "", prompt = 0;
process.stdin.on("data", (d) => { const ls = (rest + d).split("\\n"); rest = ls.pop(); for (const l of ls) if (l) on(JSON.parse(l)); });
function on(m) {
  fs.appendFileSync(process.env.LOG, JSON.stringify(m) + "\\n");
  if (m.method === "initialize") say({ id: m.id, result: { protocolVersion: 1, agentInfo: { name: "Fake", version: "3.1" }, agentCapabilities: { sessionCapabilities: { delete: {} } } } });
  if (m.method === "session/new") mode === "out" ? say({ id: m.id, error: { code: -32000, message: "Authentication required" } })
    : say({ id: m.id, result: { sessionId: "s1", configOptions: [{ id: "llm", category: "model", currentValue: "a/2", options: [{ value: "a/1", name: "House A / One" }, { value: "a/2", name: "House A / Two" }] }] } });
  if (m.method === "session/set_config_option") say({ id: m.id, result: {} });
  if (m.method === "session/prompt") {
    prompt = m.id;
    up({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Looking " } });
    up({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "first" } });
    if (mode === "sneaky") { up({ sessionUpdate: "tool_call", toolCallId: "c1", kind: "execute", title: "git push", status: "in_progress", rawInput: { command: "git push" } }); up({ sessionUpdate: "tool_call_update", toolCallId: "c1", status: "completed" }); return; }
    up({ sessionUpdate: "tool_call", toolCallId: "c1", kind: "execute", title: "shell", status: "pending" });
    say({ id: 77, method: "session/request_permission", params: { sessionId: "s1", toolCall: { toolCallId: "c1", rawInput: { command: "git push" } }, options: [{ optionId: "y", kind: "allow_once" }, { optionId: "yy", kind: "allow_always" }, { optionId: "n", kind: "reject_once" }] } });
  }
  if (m.id === 77) say({ id: 78, method: "session/request_permission", params: { sessionId: "s1", toolCall: { toolCallId: "c2", kind: "execute", title: "ls", rawInput: { command: "ls -la" } }, options: [{ optionId: "yy", kind: "allow_always" }, { optionId: "y", kind: "allow_once" }] } });
  if (m.id === 78) {
    up({ sessionUpdate: "tool_call", toolCallId: "c2", kind: "execute", title: "ls", status: "completed", rawInput: { command: "ls -la" } });
    up({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "All done" } });
    up({ sessionUpdate: "usage_update", used: 1, size: 2, cost: { amount: 0.25, currency: "USD" } });
    say({ id: prompt, result: { stopReason: "end_turn" } });
  }
}
`;
let dir: string, reg: string;
const fake = (mode: string, more: Partial<AcpAgent> = {}): AcpAgent => ({ id: "fake", name: "Fake", command: process.execPath, args: [join(dir, "fake.cjs")], env: { MODE: mode, LOG: join(dir, `${mode}.log`) }, login: "fake login", ...more });
const sent = async (mode: string) => (await readFile(join(dir, `${mode}.log`), "utf8")).trim().split("\n").map((l) => JSON.parse(l) as { id?: number; method?: string; params?: Record<string, unknown>; result?: { outcome?: { optionId?: string } } });

beforeAll(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "brain-acp-")));
  reg = join(dir, ".flowbrain");
  await mkdir(join(dir, "app"), { recursive: true });
  await mkdir(reg, { recursive: true });
  await writeFile(join(dir, "fake.cjs"), FAKE);
  await writeFile(join(reg, "flowbrain.yaml"), "version: 1\nbrains:\n  - name: shop\n    repos: [{ path: ../app, id: repo-app }]\n");
});
// The agent that was stopped may take a moment to let go of its folder (Windows).
afterAll(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

async function serve(mode: string): Promise<Job> {
  const agent = createAgent(() => readRegistry(reg), { providers: [acpAgent(fake(mode), () => dir)] });
  await agent.look();
  const t = agent.enqueue({ type: "test", request: "do it", label: "x", brains: [], provider: "fake", model: "a/1" });
  for (let i = 0; i < 200 && (t.status === "queued" || t.status === "running"); i++) await new Promise((r) => setTimeout(r, 25));
  return t;
}

describe("recognizing an agent", () => {
  it("its greeting gives the version and its models, and the empty session is not left behind", async () => {
    const a = acpAgent(fake("ok"), () => dir);
    expect(a.detect().installed).toBe(false);
    await a.look!();
    expect(a.detect()).toEqual({ installed: true, version: "3.1" });
    expect(a.models()).toEqual([{ id: "a/1", name: "One", group: "House A" }, { id: "a/2", name: "Two", group: "House A", default: true }]);
    await expect.poll(async () => (await sent("ok")).some((m) => m.method === "session/delete" && m.params?.["sessionId"] === "s1")).toBe(true);
    expect((await sent("ok")).some((m) => m.method === "session/prompt")).toBe(false);
  });
  it("another program with the same name is not offered, and says why", async () => {
    const a = acpAgent(fake("other"), () => dir);
    await a.look!();
    expect(a.detect().installed).toBe(false);
    expect(a.detect().reason).toContain("did not answer as an agent");
  });
  it("without a session it is offered, and a request says how to sign in", async () => {
    const a = acpAgent(fake("out"), () => dir);
    await a.look!();
    expect(a.detect().installed).toBe(true);
    expect(a.signedOut!()).toBe("Fake has no active session: run fake login in a terminal and request it again");
  });
  it("a command that is not on the PATH is not run", async () => {
    expect(onPath("no-such-agent")).toBeNull();
    const a = acpAgent(fake("ok", { command: "no-such-agent" }), () => dir);
    await a.look!();
    expect(a.detect()).toEqual({ installed: false });
  });
  it("the older way of telling the models also counts", () => {
    expect(modelsOf({ models: { currentModelId: "m2", availableModels: [{ modelId: "m1", name: "One" }, { modelId: "m2", name: "Two" }] } })).toEqual({ models: [{ id: "m1", name: "One" }, { id: "m2", name: "Two", default: true }] });
  });
  it("the person's own agents come from their configuration; a wrong file says so", async () => {
    const env = { XDG_CONFIG_HOME: dir, APPDATA: dir }, file = join(dir, "flowbrain", "agents.json");
    expect(ownAgents(env).agents).toEqual([]);
    await mkdir(join(dir, "flowbrain"), { recursive: true });
    await writeFile(file, JSON.stringify({ mine: { name: "Mine", command: "my-agent", args: ["acp"] } }));
    expect(ownAgents(env).agents).toEqual([{ id: "mine", name: "Mine", command: "my-agent", args: ["acp"], env: {} }]);
    await writeFile(file, JSON.stringify({ mine: { args: "acp" } }));
    expect(ownAgents(env).error).toContain('"mine"');
    await writeFile(file, "{");
    expect(ownAgents(env).error).toContain("not valid JSON");
  });
});

describe("serving a request", () => {
  it("chooses the model, answers each permission and ends with the answer and its cost", async () => {
    const t = await serve("ok");
    expect(t).toMatchObject({ status: "finished", result: "All done", costUsd: 0.25 });
    expect(t.steps).toEqual(["Not allowed: Runs: git push", "Looking first", "Runs: ls -la"].sort((a, b) => t.steps.indexOf(a) - t.steps.indexOf(b)));
    const ms = await sent("ok");
    // The model that was the person's first choice is put back at the end.
    expect(ms.filter((m) => m.method === "session/set_config_option").map((m) => m.params)).toEqual(["a/1", "a/2"].map((value) => ({ sessionId: "s1", configId: "llm", value })));
    expect(ms.find((m) => m.id === 77)!.result!.outcome!.optionId).toBe("n");
    // Never "always": it would stay saved in the person's project.
    expect(ms.find((m) => m.id === 78)!.result!.outcome!.optionId).toBe("y");
  });
  it("one that goes beyond without asking is stopped, and it is said", async () => {
    const t = await serve("sneaky");
    expect(t.status).toBe("failure");
    expect(t.error).toContain("without asking (Runs: git push)");
  });
  it("without a session it stays in the list", async () => {
    expect(await serve("out")).toMatchObject({ status: "cancelled", error: expect.stringContaining("run fake login") });
  });
});

describe("the limits", () => {
  // The folders of a request are always whole paths: on Windows, with their drive.
  const at = (p: string) => resolve(p).replace(/\\/g, "/");
  const o: AgentInvocation = { prompt: "", cwd: at("/w"), extraFolders: [at("/out")] };
  const run = (command: string, x: Partial<AgentInvocation> = {}) => mayDo({ kind: "execute", rawInput: { command } }, { ...o, ...x });
  const edit = (path: string, x: Partial<AgentInvocation> = {}) => mayDo({ kind: "edit", locations: [{ path }] }, { ...o, ...x });
  it("commands: only the allowed ones, every one of the line", () => {
    for (const c of ["npx vitest run a.test.ts", "cd app && npx vitest run 2>&1 | tail -20", "git status", "ls"]) expect(run(c), c).toBe(true);
    for (const c of ["git push", "git status && git push", "npm install x", "npx vitest; rm -rf /", "ls $(rm x)", "ls `rm x`", "ls > a", "ls\nrm x", "ls | head .env", "npx vitest .env", "ls & rm x", "lsof", ""]) expect(run(c), c).toBe(false);
    expect(run("npx vitest", { commands: ["flowbrain compile"] })).toBe(false);
    expect(run("flowbrain compile --brain x", { commands: ["flowbrain compile"] })).toBe(true);
  });
  it("files: inside the project, or only where the request writes; never what it forbids nor an .env", () => {
    expect([edit("/w/a.ts"), edit("b.ts"), edit("/out/a.ts"), edit("/other/a.ts"), edit("/w/../x.ts"), edit("/w/.env")]).toEqual([true, true, true, false, false, false]);
    const x = { write: [`${at("/w/b")}/**`, `${at("/w/p")}/feat-*.md`], forbidden: [`${at("/w/b")}/**/*.test.*`] };
    expect([edit("/w/b/c/d.ts", x), edit("/w/p/feat-a.md", x), edit("/w/p/q/feat-a.md", x), edit("/w/p/lib.md", x), edit("/w/b/a.test.ts", x)]).toEqual([true, true, false, false, false]);
    expect(mayDo({ kind: "edit" }, o)).toBe(false);
    expect(mayDo({ kind: "read", locations: [{ path: "/w/api/.env.local" }] }, o)).toBe(false);
    expect(mayDo({ kind: "read", locations: [{ path: "/w/a.ts" }] }, o)).toBe(true);
    expect(mayDo({ kind: "fetch", title: "https://x" }, o)).toBe(false);
  });
  it("OpenCode: its own agent, that may do nothing but what is listed", () => {
    const cfg = JSON.parse(opencodeLimits({ ...o, cwd: "/w", extraFolders: ["/out"], write: ["/w/b/**"], forbidden: ["/w/b/**/*.test.*"], commands: ["flowbrain compile"] })["OPENCODE_CONFIG_CONTENT"]!) as { default_agent: string; agents: Record<string, { permissions: Array<{ action: string; resource: string; effect: string }> }> };
    const rules = cfg.agents[cfg.default_agent]!.permissions;
    // Its rule: the last one that matches wins.
    const can = (action: string, resource: string) => rules.filter((r) => [r.action, r.resource].every((p, i) => new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/ \.\*$/, "( .*)?")}$`).test([action, resource][i]!))).at(-1)!.effect;
    expect([can("edit", "b/x/y.ts"), can("edit", "/w/b/y.ts"), can("edit", "src/y.ts"), can("edit", "b/y.test.ts"), can("edit", "b/.env")]).toEqual(["allow", "allow", "deny", "deny", "deny"]);
    expect([can("shell", "flowbrain compile --brain x"), can("shell", "npx vitest"), can("shell", "git push"), can("shell", "head .env")]).toEqual(["allow", "deny", "deny", "deny"]);
    expect([can("read", "a.ts"), can("read", "x/.env"), can("webfetch", "https://x"), can("subagent", "general"), can("external_directory", "/out/*"), can("external_directory", "/etc/*")]).toEqual(["allow", "deny", "deny", "deny", "allow", "deny"]);
  });
});
