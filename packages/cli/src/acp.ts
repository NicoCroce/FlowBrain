import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { delimiter, isAbsolute, join, relative, resolve } from "node:path";
import { configHome, isInside, killChild, resolveOnWindows, spawnCommand, toPosix } from "@flowbrain/core";
import { POLICY, type AgentNote, type AgentAdapter, type AgentChat, type AgentEvent, type AgentInvocation, type AgentModel } from "./providers.js";

/**
 * Any agent that speaks the Agent Client Protocol (ACP: JSON-RPC, one message per line, over stdin and stdout), behind one
 * adapter. The agent itself says its version, its models and whether somebody is signed in, so adding one is a line in
 * `KNOWN` (or in the person's own `agents.json`), without code of its own.
 *
 * How one is recognized: its command is on the PATH and it answers the protocol's greeting. The second part matters: a
 * command with the same name that is something else (there is more than one `goose`) is not offered.
 */
export interface AcpAgent {
  id: string;
  name: string;
  command: string;
  /** What starts it as an ACP server. */
  args: string[];
  env?: Record<string, string>;
  /** What the person runs to sign in; without it, the command alone. */
  login?: string;
  /**
   * `POLICY` and the limits of a request, in the agent's own permissions. With it the agent refuses by itself. Without it,
   * FlowBrain answers every permission the agent asks for, but what an agent does without asking cannot be prevented.
   */
  limits?(invocation: AgentInvocation): Record<string, string>;
}

/** The agents known to speak ACP and how each one is started (from the protocol's public registry, December 2026). */
export const KNOWN: AcpAgent[] = [
  { id: "opencode", name: "OpenCode", command: "opencode", args: ["acp"], login: "opencode auth login", limits: opencodeLimits },
  { id: "codex", name: "Codex", command: "codex-acp", args: [], login: "codex login" },
  { id: "gemini", name: "Gemini CLI", command: "gemini", args: ["--acp"] },
  { id: "copilot", name: "GitHub Copilot", command: "copilot", args: ["--acp"], login: "copilot login" },
  { id: "cursor", name: "Cursor", command: "cursor-agent", args: ["acp"], login: "cursor-agent login" },
  { id: "qwen", name: "Qwen Code", command: "qwen", args: ["--acp"] },
  { id: "kimi", name: "Kimi", command: "kimi", args: ["acp"] },
  { id: "goose", name: "goose", command: "goose", args: ["acp"] },
  { id: "auggie", name: "Auggie", command: "auggie", args: ["--acp"], login: "auggie login" },
  { id: "cline", name: "Cline", command: "cline", args: ["--acp"] },
  { id: "kilo", name: "Kilo", command: "kilo", args: ["acp"] },
  { id: "kiro", name: "Kiro", command: "kiro-cli", args: ["acp"], login: "kiro-cli login" },
  { id: "droid", name: "Factory Droid", command: "droid", args: ["exec", "--output-format", "acp-daemon"] },
  { id: "mistral-vibe", name: "Mistral Vibe", command: "vibe-acp", args: [] },
  { id: "grok", name: "Grok Build", command: "grok", args: ["agent", "stdio"] },
  { id: "junie", name: "Junie", command: "junie", args: ["--acp=true"] },
  { id: "amp", name: "Amp", command: "amp-acp", args: [] },
  { id: "devin", name: "Devin", command: "devin", args: ["acp"] },
  { id: "qoder", name: "Qoder", command: "qodercli", args: ["--acp"] },
  { id: "codebuddy", name: "CodeBuddy", command: "codebuddy", args: ["--acp"] },
  { id: "pi", name: "pi", command: "pi-acp", args: [] },
];

/** Agents that are installed but need one more piece to speak the protocol: said, instead of silently left out. */
const BRIDGES = [{ command: "codex", needs: "codex-acp", name: "Codex", install: "npm install -g @agentclientprotocol/codex-acp" }];

/** Where a command is, or `null`. It is not run. */
export function onPath(command: string, env: NodeJS.ProcessEnv = process.env): string | null {
  if (process.platform === "win32") return resolveOnWindows(command, env);
  const runs = (p: string) => {
    try {
      const s = statSync(p);
      return s.isFile() && (s.mode & 0o111) !== 0;
    } catch {
      return false;
    }
  };
  if (command.includes("/")) return isAbsolute(command) && runs(command) ? command : null;
  for (const d of (env["PATH"] ?? "").split(delimiter)) if (d && runs(join(d, command))) return join(d, command);
  return null;
}

/**
 * The person's own agents: `~/.config/flowbrain/agents.json`, `{ "<id>": { "name", "command", "args", "env", "login" } }`.
 * Only there: a file of a project would let whoever writes the repo choose what runs on the machine.
 */
export function ownAgents(env: NodeJS.ProcessEnv = process.env): { agents: AcpAgent[]; file: string | null; error?: string } {
  const home = configHome(env), file = home ? join(home, "flowbrain", "agents.json") : null;
  if (!file || !existsSync(file)) return { agents: [], file };
  try {
    const data = JSON.parse(readFileSync(file, "utf8")) as Record<string, Partial<AcpAgent>>;
    const agents: AcpAgent[] = [];
    for (const [id, a] of Object.entries(data)) {
      const texts = (x: unknown): x is string[] => Array.isArray(x) && x.every((s) => typeof s === "string");
      if (!/^[a-z0-9][a-z0-9_-]*$/i.test(id) || id === "claude-code" || typeof a?.command !== "string" || !a.command || (a.args !== undefined && !texts(a.args)))
        return { agents: [], file, error: `the agent "${id}" of ${file} needs a "command" and, if any, "args" as a list of texts` };
      const vars = Object.entries(a.env ?? {}).filter((x): x is [string, string] => typeof x[1] === "string");
      agents.push({ id, name: typeof a.name === "string" && a.name ? a.name : id, command: a.command, args: a.args ?? [], env: Object.fromEntries(vars), ...(typeof a.login === "string" ? { login: a.login } : {}) });
    }
    return { agents, file };
  } catch (e) {
    return { agents: [], file, error: `${file} is not valid JSON: ${(e as Error).message}` };
  }
}

// ---------- Permissions ----------

const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};
/** The two names a path may have (a link, like /var on macOS, and what it points to). */
const names = (p: string) => [...new Set([toPosix(p), toPosix(real(p))])];
/** The same for a glob: the folder before its first wildcard is the part that may be a link. */
function globNames(glob: string): string[] {
  const cut = glob.search(/[*?]/), folder = cut < 0 ? glob : glob.slice(0, glob.lastIndexOf("/", cut));
  return folder ? names(folder).map((f) => f + glob.slice(folder.length)) : [glob];
}

function globRegExp(glob: string): RegExp {
  const body = glob.split(/(\*\*\/|\*\*|\*|\?)/).map((x) => (x === "**/" ? "(?:.*/)?" : x === "**" ? ".*" : x === "*" ? "[^/]*" : x === "?" ? "[^/]" : x.replace(/[.+^${}()|[\]\\]/g, "\\$&"))).join("");
  return new RegExp(`^${body}$`, process.platform === "win32" ? "i" : "");
}
const matches = (path: string, globs: readonly string[]) => globs.some((g) => globNames(g).some((x) => names(path).some((p) => globRegExp(x).test(p))));

/** The commands of a line, or `null` when it cannot be told what it runs (substitutions, writing to a file). */
function commandsOf(line: string): string[] | null {
  const clean = line.replace(/\s*(?:2>&1|[12]?>\s*\/dev\/null)/g, "");
  if (/[`<>]|\$\(|\$\{|(?:^|\s)eval\s/.test(clean)) return null;
  return clean.split(/&&|\|\||[;|&\n]/).map((x) => x.trim()).filter(Boolean);
}
const starts = (command: string, prefix: string) => command === prefix || command.startsWith(`${prefix} `);
/** They only show less of what another command printed: they go after a `|`, without naming a file. */
const TRIMS = /^(?:head|tail|wc)(?:\s+-{1,2}[\w=-]+(?:\s+\d+)?)*$/;

export interface Asked {
  kind?: string | null;
  title?: string | null;
  locations?: Array<{ path?: string }> | null;
  rawInput?: unknown;
}

const inputOf = (t: Asked) => (t.rawInput && typeof t.rawInput === "object" ? (t.rawInput as Record<string, unknown>) : {});
const commandOf = (t: Asked): string | null => {
  const c = inputOf(t)["command"];
  return typeof c === "string" ? c : Array.isArray(c) ? c.join(" ") : null;
};
function pathsOf(t: Asked, cwd: string): string[] {
  const i = inputOf(t), out = (t.locations ?? []).map((l) => l?.path).filter((p): p is string => typeof p === "string");
  for (const k of ["path", "file_path", "filePath", "absolute_path"]) if (typeof i[k] === "string") out.push(i[k] as string);
  return [...new Set(out.map((p) => resolve(cwd, p)))];
}

/** May the agent do this? `POLICY` and the limits of the request, the same for all; when it cannot be told, no. */
export function mayDo(t: Asked, o: AgentInvocation): boolean {
  const paths = pathsOf(t, o.cwd);
  if (paths.some((p) => matches(p, POLICY.forbiddenFiles.map((g) => toPosix(g))))) return false;
  if (t.kind === "read" || t.kind === "search" || t.kind === "think") return true;
  if (t.kind === "edit" || t.kind === "delete" || t.kind === "move") {
    if (!paths.length || paths.some((p) => matches(p, o.forbidden ?? []))) return false;
    if (o.write) return paths.every((p) => matches(p, o.write!));
    return paths.every((p) => [o.cwd, ...o.extraFolders].some((f) => names(p).some((x) => names(f).some((y) => isInside(x, y)))));
  }
  if (t.kind === "execute") {
    const line = commandOf(t), cs = line === null ? null : commandsOf(line);
    if (!cs?.length || /(?:^|[\s/"'=])\.env(?:\.|["'\s]|$)/.test(line!)) return false;
    const allowed = o.commands ?? POLICY.allowedCommands;
    return cs.every((c) => !POLICY.forbiddenCommands.some((f) => starts(c, f)) && (TRIMS.test(c) || starts(c, "cd") || allowed.some((a) => starts(c, a))));
  }
  return false;
}

/**
 * OpenCode takes a whole configuration in a variable, over the person's own. FlowBrain gives it an agent of its own that may
 * do nothing but what is listed (its default one may do everything). In its patterns `*` also crosses folders, the last rule
 * that matches wins, and a path inside the project is compared relative to it.
 */
export function opencodeLimits(o: AgentInvocation): Record<string, string> {
  const rules: Array<{ action: string; resource: string; effect: "allow" | "deny" }> = [];
  const rule = (action: string, effect: "allow" | "deny", ...resources: string[]) => resources.forEach((resource) => rules.push({ action, resource, effect }));
  const bases = names(o.cwd);
  const flat = (g: string) => g.replace(/\*\*\/?/g, "*").replace(/\*+/g, "*");
  const patterns = (globs: string[]) => [...new Set(globs.flatMap((g) => globNames(toPosix(g))).flatMap((g) => {
    const base = bases.find((b) => g === b || g.startsWith(`${b}/`));
    return base ? [flat(g), flat(g.slice(base.length + 1))] : [flat(g)];
  }))].filter(Boolean);
  const outside = [...o.extraFolders, ...(o.write ?? []).map((g) => g.slice(0, Math.max(0, g.lastIndexOf("/", g.search(/[*?]|$/)))))].filter((f) => f && relative(o.cwd, f).startsWith(".."));
  rule("*", "deny", "*");
  for (const a of ["read", "glob", "grep", "todowrite", "flowbrain_*"]) rule(a, "allow", "*");
  rule("external_directory", "allow", ...new Set(outside.flatMap(names).flatMap((f) => [f, `${f}/*`])));
  rule("edit", "allow", ...patterns(o.write ?? [o.cwd, ...o.extraFolders].map((f) => `${f}/**`)));
  // Without limits of its own, a request edits inside the project, which OpenCode names by relative paths.
  if (!o.write) rule("edit", "allow", "*");
  rule("edit", "deny", ...patterns(o.forbidden ?? []));
  rule("shell", "allow", ...(o.commands ?? POLICY.allowedCommands).map((c) => `${c} *`), "cd *", "head *", "tail *", "wc *");
  rule("shell", "deny", ...POLICY.forbiddenCommands.map((c) => `${c} *`), "*.env", "*.env *", "*.env.*");
  for (const a of ["read", "edit"]) rule(a, "deny", "*.env", "*.env.*");
  return { OPENCODE_CONFIG_CONTENT: JSON.stringify({ default_agent: "flowbrain", agents: { flowbrain: { mode: "primary", description: "A FlowBrain request, with its limits", permissions: rules } } }) };
}

// ---------- The protocol ----------

interface Message {
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { code?: number; message?: string; data?: unknown };
}
const read = (line: string): Message | null => {
  try {
    const m = JSON.parse(line) as Message;
    return m && typeof m === "object" ? m : null;
  } catch {
    return null;
  }
};
const say = (m: Message) => JSON.stringify({ jsonrpc: "2.0", ...m });
const GREETING = say({ id: 1, method: "initialize", params: { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: "flowbrain", version: "1" } } });
const AUTH_REQUIRED = -32000;
const needsLogin = (e: Message["error"]) => !!e && (e.code === AUTH_REQUIRED || /authenticat|not logged in|login required|sign in/i.test(e.message ?? ""));
const errorText = (e: Message["error"]) => {
  const d = e?.data as { message?: unknown; details?: unknown } | string | undefined;
  const more = typeof d === "string" ? d : typeof d?.message === "string" ? d.message : typeof d?.details === "string" ? d.details : "";
  return [e?.message, more].filter(Boolean).join(": ") || "the agent answered with an error";
};

interface Offered {
  models: AgentModel[];
  /** The session option that chooses the model; without it, the older `session/set_model`. */
  option?: string;
}
type Option = { value?: unknown; name?: unknown; group?: unknown; options?: Option[] };

/** The models a new session says it has, whichever of the two ways of the protocol it uses. */
export function modelsOf(session: Record<string, unknown>): Offered {
  const model = (id: unknown, name: unknown, current: unknown, group?: unknown): AgentModel[] => {
    if (typeof id !== "string") return [];
    // "OpenCode Go / GLM-5.3": who serves it and the model, told apart so the selector can group them.
    const text = typeof name === "string" && name ? name : id, cut = text.indexOf(" / ");
    const g = typeof group === "string" && group ? group : cut > 0 ? text.slice(0, cut) : "";
    return [{ id, name: !group && cut > 0 ? text.slice(cut + 3) : text, ...(g ? { group: g } : {}), ...(id === current ? { default: true } : {}) }];
  };
  const options = Array.isArray(session["configOptions"]) ? (session["configOptions"] as Array<{ id?: string; category?: string; currentValue?: unknown; options?: Option[] }>) : [];
  const o = options.find((x) => x.category === "model") ?? options.find((x) => x.id === "model");
  if (o?.id && Array.isArray(o.options)) {
    return { option: o.id, models: o.options.flatMap((x) => (Array.isArray(x.options) ? x.options.flatMap((y) => model(y.value, y.name, o.currentValue, x.name ?? x.group)) : model(x.value, x.name, o.currentValue))) };
  }
  const old = session["models"] as { availableModels?: Array<{ modelId?: unknown; name?: unknown }>; currentModelId?: unknown } | undefined;
  return { models: (old?.availableModels ?? []).flatMap((x) => model(x.modelId, x.name, old!.currentModelId)) };
}

type Seen = Offered & { version: string; reason?: string; out?: boolean; at: number };
/** How long an agent has to greet and say its models. */
const GREETS_IN_MS = 15_000;

/** Greets the agent and opens an empty session, which is what tells its models. Nothing is sent to any model. */
async function meet(a: AcpAgent, cwd: string): Promise<Seen> {
  return new Promise((done) => {
    let version = "", rest = "", ended = false, forget: Message | null = null;
    const p = spawnCommand(a.command, a.args, { cwd, stdio: ["pipe", "pipe", "ignore"], env: { ...process.env, ...a.env } });
    const end = (s: Partial<Seen>) => {
      if (ended) return;
      ended = true;
      clearTimeout(clock);
      done({ models: [], version, at: Date.now(), ...s });
      // The empty session is of no use to the person: it is not left in their list.
      if (forget) p.stdin!.write(`${say(forget)}\n`);
      setTimeout(() => killChild(p), forget ? 500 : 0).unref?.();
    };
    const clock = setTimeout(() => end({ reason: `${a.name} (${a.command}) is installed but did not answer as an agent` }), GREETS_IN_MS);
    p.on("error", (e) => end({ reason: `could not launch ${a.name}: ${e.message}` }));
    p.on("close", () => end({ reason: `${a.name} (${a.command}) is installed but did not answer as an agent: it may need updating` }));
    p.stdin!.on("error", () => {});
    p.stdout!.setEncoding("utf8");
    p.stdout!.on("data", (d: string) => {
      const lines = (rest + d).split(/\r?\n/);
      rest = lines.pop() ?? "";
      for (const m of lines.map(read)) {
        if (m?.id === 1 && !m.method) {
          if (m.error || typeof m.result?.["protocolVersion"] !== "number") return end({ reason: `${a.name} (${a.command}) is installed but did not answer as an agent` });
          version = String((m.result["agentInfo"] as { version?: unknown } | undefined)?.version ?? "");
          const can = ((m.result["agentCapabilities"] as Record<string, unknown> | undefined)?.["sessionCapabilities"] ?? {}) as Record<string, unknown>;
          if (can["delete"]) forget = { id: 3, method: "session/delete", params: {} };
          p.stdin!.write(`${say({ id: 2, method: "session/new", params: { cwd, mcpServers: [] } })}\n`);
        } else if (m?.id === 2 && !m.method) {
          if (m.error) {
            forget = null;
            return end(needsLogin(m.error) ? { out: true } : { reason: `${a.name} could not start a session: ${errorText(m.error)}` });
          }
          if (forget) forget = { ...forget, params: { sessionId: m.result?.["sessionId"] } };
          return end(modelsOf(m.result ?? {}));
        }
      }
    });
    p.stdin!.write(`${GREETING}\n`);
  });
}

const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** What a tool call does, in the same words as the other agents. */
function stepOf(t: Asked, cwd: string): string {
  const p = pathsOf(t, cwd)[0], base = p && names(cwd).find((b) => isInside(p, b));
  const where = p ? (base ? toPosix(relative(base, p)) : toPosix(p)) : "";
  const line = commandOf(t);
  if (t.kind === "execute") return `Runs: ${short((line ?? t.title ?? "").replace(/\s+/g, " "), 160)}`;
  if (t.kind === "read" && where) return `Reads ${where}`;
  if (t.kind === "edit" && where) return `Edits ${where}`;
  if (t.kind === "search") return `Searches ${short(String(inputOf(t)["pattern"] ?? inputOf(t)["query"] ?? t.title ?? ""), 80)}`;
  return short(String(t.title ?? t.kind ?? "").replace(/\s+/g, " "), 160);
}

/** The conversation of one request: greeting, session, model, the request, and the answers to what the agent asks. */
function chat(a: AcpAgent, o: AgentInvocation, usual: { option: string | undefined; model: string | undefined }): AgentChat {
  let session = "", folders = false, last = 1, by: string | undefined;
  const calls = new Map<string, Asked>(), told = new Set<string>();
  const written: string[] = [];
  let fresh = true;
  const ask = (method: string, params: Record<string, unknown>) => say({ id: ++last, method, params });
  const waiting = new Map<number, "session" | "model" | "prompt">();
  const send = (what: "session" | "model" | "prompt", method: string, params: Record<string, unknown>) => {
    const text = ask(method, params);
    waiting.set(last, what);
    return text;
  };
  const prompt = () => send("prompt", "session/prompt", { sessionId: session, prompt: [{ type: "text", text: o.prompt }] });
  /** The answer is the last thing it wrote; if the results came before, from there on. */
  const answer = () => {
    const texts = written.map((x) => x.trim()).filter(Boolean);
    let from = texts.length - 1;
    for (let i = from; i >= 0; i--) if (/```flowbrain-/.test(texts[i]!)) { from = i; break; }
    return texts.slice(Math.max(0, from)).join("\n\n");
  };
  const fail = (e: Message["error"]): AgentEvent & { done: true } => ({ steps: [], error: needsLogin(e) ? noSession(a) : errorText(e), done: true });
  return {
    open: GREETING,
    read(line) {
      const m = read(line);
      if (!m) return null;
      if (m.method === "session/request_permission") {
        const t = (m.params?.["toolCall"] ?? {}) as Asked & { toolCallId?: string };
        const whole = { ...calls.get(t.toolCallId ?? ""), ...Object.fromEntries(Object.entries(t).filter(([, v]) => v !== null && v !== undefined)) } as Asked;
        const options = (m.params?.["options"] ?? []) as Array<{ optionId: string; kind: string }>;
        const yes = mayDo(whole, o);
        // Only this once: "always" would stay saved in the person's project.
        const pick = options.find((x) => x.kind === (yes ? "allow_once" : "reject_once")) ?? (yes ? undefined : options.find((x) => x.kind === "reject_always"));
        return {
          steps: pick && yes ? [] : [`Not allowed: ${stepOf(whole, o.cwd)}`],
          send: [say({ id: m.id!, result: { outcome: pick ? { outcome: "selected", optionId: pick.optionId } : { outcome: "cancelled" } } })],
        };
      }
      // Any other request of the agent (files, terminals) was not offered in the greeting.
      if (m.method && m.id !== undefined) return { steps: [], send: [say({ id: m.id, error: { code: -32601, message: "not supported" } })] };
      if (m.method === "session/update") {
        const u = (m.params?.["update"] ?? {}) as Asked & { sessionUpdate?: string; toolCallId?: string; status?: string; content?: { type?: string; text?: string }; cost?: { amount?: unknown; currency?: unknown } };
        if (u.sessionUpdate === "agent_message_chunk" && typeof u.content?.text === "string") {
          if (fresh) written.push("");
          fresh = false;
          written[written.length - 1] += u.content.text;
          return null;
        }
        if (u.sessionUpdate === "usage_update" && typeof u.cost?.amount === "number" && u.cost.currency === "USD") return { steps: [], costUsd: u.cost.amount };
        if (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update") {
          const id = u.toolCallId ?? "", t: Asked = { ...calls.get(id) };
          if (u.kind) t.kind = u.kind;
          if (u.title) t.title = u.title;
          if (u.locations?.length) t.locations = u.locations;
          if (Object.keys(inputOf(u)).length) t.rawInput = u.rawInput;
          calls.set(id, t);
          const steps: string[] = [];
          // What it said before using a tool is one more step, not the answer.
          if (!fresh && written.at(-1)?.trim()) steps.push(short(written.at(-1)!.trim().replace(/\s+/g, " "), 240));
          fresh = true;
          // It is told once, when it is known what it is about.
          if (u.status && u.status !== "pending" && !told.has(id)) {
            told.add(id);
            steps.push(stepOf(t, o.cwd));
          }
          // An agent without limits of its own may do something without asking: the request stops there.
          if (!a.limits && u.status === "completed" && /^(?:edit|delete|move|execute)$/.test(t.kind ?? "") && !mayDo(t, o)) {
            return { steps, error: `${a.name} did something this request does not allow, without asking (${stepOf(t, o.cwd)}): it was stopped, check what it changed`, done: true };
          }
          return { steps };
        }
        return null;
      }
      if (m.method) return null;
      if (m.id === 1) {
        if (m.error) return fail(m.error);
        const can = ((m.result?.["agentCapabilities"] as Record<string, unknown> | undefined)?.["sessionCapabilities"] ?? {}) as Record<string, unknown>;
        folders = !!can["additionalDirectories"];
        return { steps: [], send: [send("session", "session/new", { cwd: o.cwd, mcpServers: [], ...(folders && o.extraFolders.length ? { additionalDirectories: o.extraFolders } : {}) })] };
      }
      const what = typeof m.id === "number" ? waiting.get(m.id) : undefined;
      if (!what) return null;
      if (m.error) return fail(m.error);
      if (what === "session") {
        session = String(m.result?.["sessionId"] ?? "");
        by = modelsOf(m.result ?? {}).option ?? usual.option;
        // Copilot may be set to approve everything by itself: for a request, it asks.
        const open = ((m.result?.["configOptions"] ?? []) as Array<{ id?: string; category?: string; currentValue?: unknown; options?: Option[] }>).filter((x) => x?.category === "permissions" && x.currentValue === "on" && x.options?.some((y) => y.value === "off"));
        const closed = open.map((x) => ask("session/set_config_option", { sessionId: session, configId: x.id, value: "off" }));
        if (!o.model) return { steps: [], send: [...closed, prompt()] };
        return { steps: [], send: [...closed, by ? send("model", "session/set_config_option", { sessionId: session, configId: by, value: o.model }) : send("model", "session/set_model", { sessionId: session, modelId: o.model })] };
      }
      if (what === "model") return { steps: [], send: [prompt()] };
      const stop = String(m.result?.["stopReason"] ?? "end_turn"), result = answer();
      // Some agents (OpenCode) offer first, from then on, the last model chosen: the person's is put back.
      const back = by && o.model && usual.model && usual.model !== o.model ? [ask("session/set_config_option", { sessionId: session, configId: by, value: usual.model })] : [];
      return { steps: [], send: back, ...(result ? { result } : {}), ...(stop === "end_turn" ? {} : { error: `${a.name} stopped before finishing: ${stop}` }), done: true };
    },
  };
}

const noSession = (a: AcpAgent) => `${a.name} has no active session: run ${a.login ?? a.command} in a terminal and request it again`;

/** One adapter for any ACP agent. `look` meets it; until then it does not appear. */
export function acpAgent(a: AcpAgent, cwd: () => string | Promise<string> = () => process.cwd()): AgentAdapter {
  let seen: Seen | null = null, meeting: Promise<void> | null = null;
  return {
    id: a.id,
    name: a.name,
    limits: a.limits ? "own" : "asked",
    look() {
      if (!onPath(a.command)) {
        seen = null;
        return Promise.resolve();
      }
      // One that works is met once. Without a session, again soon (the person is told to sign in and retry); one that did not
      // answer, much later: it makes the page wait.
      if (seen && Date.now() - seen.at < (seen.out ? 5_000 : seen.reason ? 300_000 : Infinity)) return Promise.resolve();
      return (meeting ??= Promise.resolve(cwd()).then((c) => meet(a, c)).then((s) => void (seen = s), () => {}).finally(() => (meeting = null)));
    },
    detect() {
      if (!seen) return { installed: false };
      return seen.reason ? { installed: false, reason: seen.reason } : { installed: true, version: seen.version };
    },
    signedOut: () => (seen?.out ? noSession(a) : null),
    signedOutBy: (error) => (error === noSession(a) ? error : null),
    models: () => seen?.models ?? [],
    build: (o) => ({ command: a.command, args: a.args, env: { ...a.env, ...a.limits?.(o) }, chat: chat(a, o, { option: seen?.option, model: seen?.models.find((m) => m.default)?.id }) }),
    readLine: () => null,
  };
}

/** Everything that can be recognized on this machine: the known ones and the person's own, which win over a known one with their id. */
export function acpAgents(cwd: () => string | Promise<string>): { adapters: AgentAdapter[]; notes(): AgentNote[] } {
  const own = ownAgents();
  const mine = new Set(own.agents.map((a) => a.id));
  const adapters = [...own.agents, ...KNOWN.filter((a) => !mine.has(a.id))].map((a) => acpAgent(a, cwd));
  return {
    adapters,
    /** What is installed and cannot be offered, with the reason: nothing is left out in silence. */
    notes: () => [
      ...(own.error ? [{ why: "file" as const, name: "agents.json", detail: own.error }] : []),
      ...own.agents.filter((a) => !onPath(a.command)).map((a) => ({ why: "missing" as const, name: a.name, detail: a.command })),
      ...adapters.flatMap((a) => (a.detect().reason ? [{ why: "silent" as const, name: a.name, detail: a.detect().reason! }] : [])),
      ...BRIDGES.filter((b) => onPath(b.command) && !onPath(b.needs)).map((b) => ({ why: "bridge" as const, name: b.name, detail: b.install })),
    ],
  };
}
