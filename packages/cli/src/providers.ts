import { realpathSync } from "node:fs";
import { relative } from "node:path";
import { isInside, spawnSyncCommand, toPosix } from "@flowbrain/core";

/**
 * The agents that can serve a viewer request, behind a single interface: adding one does not touch the queue, the batch or
 * the screen. Claude Code has its own adapter, here; every other agent goes through the Agent Client Protocol (`acp.ts`).
 * The screen only offers those installed on the machine.
 *
 * Permissions are the same for all and FlowBrain defines them (`POLICY`); each adapter translates them to the way
 * its tool understands them. No agent commits or pushes, and the `Read` tool does not open `.env` nor is there any
 * web search. That is not isolation: a tests request runs the project's tests (`npm test`, `pytest`…), which
 * are repo code with network and disk, and the `test` and `drift` requests write repo code, not only `.flowbrain/`.
 */

export interface AgentModel {
  /** What is passed to the tool (`--model <id>`). */
  id: string;
  name: string;
  /** The one marked when choosing a provider. At most one per provider. */
  default?: boolean;
  /** `id` is an alias, not a version: the tool resolves it to the latest model of that family it knows. */
  latest?: boolean;
  /** Who serves it, when the agent offers models of several (OpenCode): the selector groups by it. */
  group?: string;
  /** The estimates below are only known for some models: without them the screen says there is no estimate. */
  /** Dollars per rule, approximate (batch of 10 to 15): enough to estimate the cost before requesting. */
  costByRuleUsd?: number;
  /**
   * Dollars per file to assign (Unassigned), approximate: open the file and edit a page's frontmatter,
   * without writing or running tests. Initial estimate (dec. 227), to be adjusted with the real cost each batch shows.
   */
  costByFileUsd?: number;
  /**
   * Dollars per item of a specifications request (dec. 230), approximate: group a feature's loose rules
   * (tidy what is written), write a feature's cases and rules (read its code and tests) and
   * fix a marked case or a rule. And those of the Features screen (dec. 233): describe a feature
   * (business name and description, reading its screens and endpoints) and propose those of a whole brain. And review a
   * draft returned with a note (Drafts screen, dec. 234).
   * Initial estimate, to be adjusted with the real cost each batch shows.
   */
  costByPageUsd?: { group: number; write: number; fix: number; review?: number; feature: number; propose: number; draft: number };
  /**
   * Dollars per file of a fidelity request (dec. 231), approximate: open the code at each missing line,
   * declare it in `calls.yaml` (or write an extractor) and check it. Initial estimate, to be adjusted with the real cost.
   */
  costByFidelityUsd?: number;
  /**
   * Dollars per problem of a drift request (dec. 232), approximate: open the call or look for who uses the
   * endpoint, fix or declare, and reindex. Initial estimate, to be adjusted with the real cost.
   */
  costByDriftUsd?: number;
}

/** What FlowBrain allows any agent. */
export const POLICY = {
  /** Terminal commands it may run (prefixes). */
  allowedCommands: [
    "flowbrain", "cd", "ls", "git status", "git diff",
    "npx vitest", "npx jest", "npm test", "npm run test", "pnpm test", "pnpm vitest", "pnpm exec vitest", "pnpm exec jest",
    "yarn test", "yarn jest", "yarn vitest",
    "vendor/bin/phpunit", "./vendor/bin/phpunit", "php bin/phpunit", "php vendor/bin/phpunit", "composer test",
    "pytest", "python -m pytest", "python3 -m pytest",
  ],
  /** Commands it never runs. */
  forbiddenCommands: ["git commit", "git push", "git reset", "git checkout"],
  /** Files it never opens. */
  forbiddenFiles: ["**/.env", "**/.env.*"],
  /** No network. */
  noNetwork: true,
} as const;

export interface AgentInvocation {
  /** What the agent receives: the guide and the request. */
  prompt: string;
  /** Id of one of `models()`; without it, the tool's own. */
  model?: string;
  /** Project folder: it runs there. */
  cwd: string;
  /** Repos that are outside `cwd` and that it must be able to read and write. */
  extraFolders: string[];
  /**
   * Limited permissions of a request (`requestPermissions`): absolute paths (globs) where it may edit and write, and the
   * only commands it may run. Without them, those of `POLICY`.
   */
  write?: string[];
  /** Paths (absolute globs) it never edits or writes, even if they fall inside `write`. */
  forbidden?: string[];
  commands?: string[];
}

/** What a line of the agent's output says, in plain words. */
export interface AgentEvent {
  /** What it is doing: "Reads src/x.ts", "Runs: …". */
  steps: string[];
  /** The final answer. */
  result?: string;
  /** The exact model that is answering, when the agent says it: an alias (`opus`) does not tell which version it was. */
  model?: string;
  costUsd?: number;
  /** If it ended with an error, what it said. */
  error?: string;
}

/** An agent that is on the machine and cannot be offered: `why` it is, and the `detail` to solve it (a command, or what went wrong). */
export interface AgentNote {
  why: "file" | "missing" | "silent" | "bridge";
  name: string;
  detail: string;
}

/** An agent that is talked to while it works, instead of given everything at the start. */
export interface AgentChat {
  /** The first line it is sent. */
  open: string;
  /** A line it wrote: what it says, the lines to answer, and `done` when the request is over (the process is then ended). */
  read(line: string): (AgentEvent & { send?: string[]; done?: boolean }) | null;
}

/**
 * How to add a provider: if it speaks ACP, a line in `KNOWN` (`acp.ts`). Otherwise an object with this shape, added to
 * `PROVIDERS` (or to `createAgent({ providers })`).
 * - `detect`: is it installed? It is tried once (`<command> --version`) and not installed = it does not appear in the selector.
 * - `signedOut`, `signedOutBy` (optional): is nobody signed in? Its requests are then not launched and stay in the list.
 * - `models`: those it offers, with the default one marked.
 * - `build`: the command and arguments to run without conversation, with `POLICY` translated to its permissions.
 * - `readLine`: a line of what it writes to stdout (ideally JSON per line) → steps, answer and cost.
 */
export interface AgentAdapter {
  id: string;
  name: string;
  /**
   * How the limits of a request hold: `own`, the agent refuses by itself; `asked`, FlowBrain answers what it asks for and
   * stops it if it goes beyond, but cannot prevent what it does without asking. The screen says it.
   */
  limits?: "own" | "asked";
  /** Finds out whether it is there, when that takes a conversation: `detect` then answers what it saw. */
  look?(): Promise<void>;
  detect(): { installed: boolean; version?: string; reason?: string };
  /**
   * Why it cannot work right now although it is installed: nobody is signed in. `null` when it can, or when it cannot be
   * told (then it is launched, and it says so itself). Asked every time: a session ends or starts while the viewer is open.
   */
  signedOut?(): string | null;
  /** The same reason, if that is what an error of a run means (the session ended while it was working). */
  signedOutBy?(error: string): string | null;
  models(): AgentModel[];
  /**
   * `stdin`, when present, is written to the process and closed: the prompt goes there instead of the command line, which
   * on Windows (`.cmd` shims through `cmd.exe`) is capped at about 8 KB and loses its line breaks.
   */
  build(invocation: AgentInvocation): { command: string; args: string[]; stdin?: string; env?: Record<string, string>; chat?: AgentChat };
  readLine(line: string, cwd: string): AgentEvent | null;
}

const realReal = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};

/** An event of `claude -p --output-format stream-json`, in plain words for the screen. */
export function eventSteps(ev: unknown, cwd: string): string[] {
  const e = ev as { type?: string; message?: { content?: Array<{ type?: string; text?: string; name?: string; input?: Record<string, unknown> }> } };
  if (e?.type !== "assistant" || !Array.isArray(e.message?.content)) return [];
  // The folder may arrive through a link (/var and /private/var on macOS): either of the two counts.
  const bases = [cwd, realReal(cwd)];
  const rel = (p: unknown) => {
    if (typeof p !== "string") return "";
    const b = bases.find((x) => isInside(p, x));
    return b ? toPosix(relative(b, p)) : p;
  };
  const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  const out: string[] = [];
  for (const c of e.message!.content!) {
    if (c.type === "text" && c.text?.trim()) out.push(short(c.text.trim().replace(/\s+/g, " "), 240));
    if (c.type !== "tool_use") continue;
    const i = c.input ?? {};
    if (c.name === "Read") out.push(`Reads ${rel(i["file_path"])}`);
    else if (c.name === "Edit" || c.name === "MultiEdit") out.push(`Edits ${rel(i["file_path"])}`);
    else if (c.name === "Write") out.push(`Writes ${rel(i["file_path"])}`);
    else if (c.name === "Bash") out.push(`Runs: ${short(String(i["command"] ?? "").replace(/\s+/g, " "), 160)}`);
    else if (c.name === "Grep" || c.name === "Glob") out.push(`Searches ${short(String(i["pattern"] ?? ""), 80)}`);
  }
  return out;
}

export const ALLOWED_TOOLS = [
  "Read", "Glob", "Grep", "Edit", "MultiEdit", "Write", "TodoWrite",
  ...POLICY.allowedCommands.map((c) => `Bash(${c}:*)`),
];
/**
 * An absolute path as Claude Code's permission rules want it: `//path`. On Windows `C:\\Users\\me\\x` is `//c/Users/me/x`
 * (the drive as the first segment, in lowercase, with `/`).
 */
export function absoluteRule(r: string): string {
  const p = toPosix(r).replace(/^([A-Za-z]):(?=\/|$)/, (_, d: string) => `/${d.toLowerCase()}`);
  return `/${p.startsWith("/") ? p : `/${p}`}`;
}

/**
 * Claude Code's tools for an invocation: with `write`, edit and write only on those paths (absolute `//path`)
 * and run only `commands`; without, the usual ones. With limited permissions they do not go in `acceptEdits` mode, which
 * would accept any edit inside the folder: whatever is not allowed is rejected by itself (`-p` does not ask).
 */
export function toolsOf(o: Pick<AgentInvocation, "write" | "commands">): { allowed: string[]; mode: string } {
  if (!o.write) return { allowed: ALLOWED_TOOLS, mode: "acceptEdits" };
  const abs = absoluteRule;
  return {
    allowed: ["Read", "Glob", "Grep", "TodoWrite", ...o.write.flatMap((r) => [`Edit(${abs(r)})`, `MultiEdit(${abs(r)})`, `Write(${abs(r)})`]), ...(o.commands ?? []).map((c) => `Bash(${c}:*)`)],
    mode: "default",
  };
}
/** The paths an invocation may not edit or write (`forbidden`), as Claude Code rules that deny. */
export function forbiddenOf(o: Pick<AgentInvocation, "forbidden">): string[] {
  const abs = absoluteRule;
  return (o.forbidden ?? []).flatMap((r) => [`Edit(${abs(r)})`, `MultiEdit(${abs(r)})`, `Write(${abs(r)})`]);
}
export const FORBIDDEN_TOOLS = [...POLICY.forbiddenCommands.map((c) => `Bash(${c}:*)`), ...POLICY.forbiddenFiles.map((a) => `Read(${a})`), "WebFetch", "WebSearch"];

/**
 * Claude Code. `command` is the executable (`claude`, or `FLOWBRAIN_AGENT` to try another one). Models go by
 * their alias in `--model` (dec. 379): the installed Claude Code resolves it to the latest it knows, and says which one it was. `leadingArgs` go before every other argument: to run a script through an interpreter
 * (`node agent.mjs`), which Windows cannot launch by its shebang.
 */
export function claudeCode(command = process.env["FLOWBRAIN_AGENT"] ?? "claude", leadingArgs: string[] = []): AgentAdapter {
  let seen: ReturnType<AgentAdapter["detect"]> | undefined;
  const noSession = `Claude Code has no active session: run ${command} auth login in a terminal and request it again`;
  return {
    id: "claude-code",
    name: "Claude Code",
    detect() {
      if (!seen) {
        const test = spawnSyncCommand(command, [...leadingArgs, "--version"], { encoding: "utf8", timeout: 15_000 });
        seen = test.error || test.status !== 0
          ? { installed: false, reason: `Claude Code (${command}) was not found on this machine: install it, or copy the request and paste it into your agent` }
          : { installed: true, version: String(test.stdout).trim().split(/\r?\n/)[0] ?? "" };
      }
      return seen;
    },
    signedOut() {
      // It answers JSON, and exits with an error when nobody is signed in. An API key, a token or a cloud provider count as
      // signed in. Anything else (an old version without this command, another executable) is not proof of a missing session.
      const r = spawnSyncCommand(command, [...leadingArgs, "auth", "status"], { encoding: "utf8", timeout: 10_000 });
      try {
        return (JSON.parse(String(r.stdout)) as { loggedIn?: unknown }).loggedIn === false ? noSession : null;
      } catch {
        return null;
      }
    },
    // A wrong API key also says "run /login", but signing in does not fix it: that one is shown as it comes.
    signedOutBy: (error) => (/claude auth login|please run \/login/i.test(error) && !/api key/i.test(error) ? noSession : null),
    models: () => [
      { id: "fable", name: "Fable", latest: true, costByRuleUsd: 0.9, costByFileUsd: 0.2, costByPageUsd: { group: 0.35, write: 2.7, fix: 0.55, review: 0.55, feature: 0.5, propose: 6.0, draft: 0.55 }, costByFidelityUsd: 0.6, costByDriftUsd: 0.7 },
      { id: "opus", name: "Opus", latest: true, default: true, costByRuleUsd: 0.4, costByFileUsd: 0.08, costByPageUsd: { group: 0.15, write: 1.2, fix: 0.25, review: 0.25, feature: 0.22, propose: 2.5, draft: 0.25 }, costByFidelityUsd: 0.25, costByDriftUsd: 0.3 },
      { id: "sonnet", name: "Sonnet", latest: true, costByRuleUsd: 0.15, costByFileUsd: 0.03, costByPageUsd: { group: 0.06, write: 0.45, fix: 0.09, review: 0.09, feature: 0.08, propose: 0.95, draft: 0.09 }, costByFidelityUsd: 0.1, costByDriftUsd: 0.12 },
      { id: "haiku", name: "Haiku", latest: true, costByRuleUsd: 0.04, costByFileUsd: 0.01, costByPageUsd: { group: 0.015, write: 0.12, fix: 0.025, review: 0.025, feature: 0.02, propose: 0.25, draft: 0.025 }, costByFidelityUsd: 0.03, costByDriftUsd: 0.035 },
    ],
    build: (o) => ({
      command: command,
      args: [
        ...leadingArgs,
        "-p",
        "--output-format", "stream-json", "--verbose",
        ...(o.model ? ["--model", o.model] : []),
        "--permission-mode", toolsOf(o).mode,
        "--allowedTools", ...toolsOf(o).allowed,
        "--disallowedTools", ...FORBIDDEN_TOOLS, ...forbiddenOf(o),
        ...(o.extraFolders.length ? ["--add-dir", ...o.extraFolders] : []),
      ],
      // `claude -p` without a prompt argument reads it from stdin.
      stdin: o.prompt,
    }),
    readLine(line, cwd) {
      let ev: { type?: string; subtype?: string; model?: string; result?: string; is_error?: boolean; total_cost_usd?: number };
      try {
        ev = JSON.parse(line) as typeof ev;
      } catch {
        return null;
      }
      const out: AgentEvent = { steps: eventSteps(ev, cwd) };
      if (ev.type === "system" && ev.subtype === "init" && typeof ev.model === "string") out.model = ev.model;
      if (ev.type === "result") {
        if (typeof ev.result === "string") out.result = ev.result;
        if (typeof ev.total_cost_usd === "number") out.costUsd = ev.total_cost_usd;
        if (ev.is_error) out.error = ev.result ?? "the agent finished with an error";
      }
      return out;
    },
  };
}

/** The providers with an adapter of their own. The others are found by `acpAgents` (`acp.ts`). */
export const PROVIDERS: Array<() => AgentAdapter> = [() => claudeCode()];
