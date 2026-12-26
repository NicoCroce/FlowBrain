import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnCommand, spawnSyncCommand } from "@flowbrain/core";
import { rulesBlock } from "@flowbrain/hooks";
import { parse } from "yaml";
import { z } from "zod";
import { REPO_ROOT } from "./index.js";

/**
 * The agent bench (dec. 391): the same agent answers the same questions with and without FlowBrain. The other bench measures
 * what FlowBrain knows; this one, whether that makes the agent answer better, faster or cheaper. It spends real money, so it
 * is run by hand, with a cap, and never in CI.
 */

const QuestionSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    /** `trace`: it takes following the code through several files. `control`: one search answers it, FlowBrain should add nothing. */
    kind: z.enum(["trace", "control"]),
    ask: z.string().min(1),
    /** What each line of the answer is: it decides how they are compared. */
    items: z.enum(["path", "endpoint", "name"]),
    /** Written by reading the code, never copied from what FlowBrain answers. */
    expected: z.array(z.string().min(1)).min(1),
    /** Right too, but not required: it neither adds nor takes away. */
    also: z.array(z.string().min(1)).optional(),
  })
  .strict();
const SuiteSchema = z
  .object({
    name: z.string().min(1),
    /** The folder the agent works in, with a `.flowbrain` in it or above. Relative to this file; `~/` works. */
    folder: z.string().min(1).optional(),
    /** Or a sample of the repository (its `repos/`): it is copied and indexed apart. */
    sample: z.string().min(1).optional(),
    questions: z.array(QuestionSchema).min(1),
  })
  .strict()
  .refine((s) => !!s.folder !== !!s.sample, "either `folder` or `sample`");
export type Question = z.infer<typeof QuestionSchema>;
export type Suite = z.infer<typeof SuiteSchema>;

export async function readSuite(file: string): Promise<Suite> {
  const s = SuiteSchema.parse(parse(await readFile(file, "utf8")));
  const ids = s.questions.map((q) => q.id);
  const twice = ids.find((x, i) => ids.indexOf(x) !== i);
  if (twice) throw new Error(`${file}: repeated question: ${twice}`);
  return s;
}

/** `without`: the agent alone. `tools`: the MCP server and the hooks. `full`: also the rules block `flowbrain install` leaves in CLAUDE.md. */
export const ARMS = ["without", "tools", "full"] as const;
export type Arm = (typeof ARMS)[number];

const FORMAT: Record<Question["items"], string> = {
  path: "a file path relative to the current folder, without line numbers",
  endpoint: "an HTTP endpoint as `METHOD /full/path`, with its parameters as `{name}`",
  name: "just the name",
};
export const promptOf = (q: Question) =>
  `${q.ask}\n\nThis is a read-only question: do not change anything. End your answer with a fenced code block tagged \`answer\` that has one item per line and nothing else, each one ${FORMAT[q.items]}.`;

/** One item, written the same way whoever wrote it. */
export function normalizeItem(raw: string, items: Question["items"]): string {
  const s = raw.trim().replace(/^(?:[-*•]|\d+[.)])\s+/, "").replace(/^`+|`+$/g, "").trim();
  if (items === "path") return s.replace(/\\/g, "/").replace(/^\.\//, "").replace(/(?::\d+(?:-\d+)?|#L\d+.*)$/, "");
  if (items === "endpoint") {
    const m = /^([a-z]+)\s+(\S+)/i.exec(s);
    return m ? `${m[1]!.toUpperCase()} ${m[2]!.replace(/:\w+|\{[^}]*\}/g, "{}").replace(/(.)\/$/, "$1").toLowerCase()}` : s;
  }
  return s.toLowerCase();
}

export interface Grade {
  found: string[];
  missing: string[];
  /** Claimed and not right: an invented or mistaken item. */
  wrong: string[];
  recall: number;
  precision: number;
  /** All of it and nothing else. */
  complete: boolean;
}

/** Compares the last `answer` block with what was expected. No model grades: the same answer always gets the same score. */
export function grade(q: Question, answer: string): Grade {
  const block = [...answer.matchAll(/```answer[^\n]*\n([\s\S]*?)```/g)].at(-1)?.[1] ?? "";
  const norm = (x: string) => normalizeItem(x, q.items);
  const said = [...new Set(block.split(/\r?\n/).map(norm).filter(Boolean))];
  const expected = [...new Set(q.expected.map(norm))], also = new Set((q.also ?? []).map(norm));
  const found = expected.filter((x) => said.includes(x)), missing = expected.filter((x) => !said.includes(x));
  const wrong = said.filter((x) => !expected.includes(x) && !also.has(x));
  return { found, missing, wrong, recall: found.length / expected.length, precision: found.length + wrong.length ? found.length / (found.length + wrong.length) : 0, complete: !missing.length && !wrong.length };
}

export interface Usage {
  costUsd: number;
  seconds: number;
  turns: number;
  /** Everything the model read, cached or not. */
  inputTokens: number;
  outputTokens: number;
  tools: Record<string, number>;
  /** How many of those calls asked the graph. */
  graphCalls: number;
  answer: string;
  model: string | null;
  error: string | null;
}

/** A run cut short never says what it cost. */
export const UNFINISHED = "the agent did not finish";

/** What a `claude -p --output-format stream-json` run did and cost. */
export function readRun(jsonl: string): Usage {
  const u: Usage = { costUsd: 0, seconds: 0, turns: 0, inputTokens: 0, outputTokens: 0, tools: {}, graphCalls: 0, answer: "", model: null, error: UNFINISHED };
  for (const line of jsonl.split("\n")) {
    let ev: Record<string, any>;
    try {
      ev = JSON.parse(line) as Record<string, any>;
    } catch {
      continue;
    }
    if (ev["type"] === "system" && ev["subtype"] === "init") u.model = ev["model"] ?? null;
    if (ev["type"] === "assistant")
      for (const b of ev["message"]?.content ?? [])
        if (b.type === "tool_use") {
          u.tools[b.name] = (u.tools[b.name] ?? 0) + 1;
          if (/^mcp__flowbrain__/.test(b.name)) u.graphCalls++;
        }
    if (ev["type"] === "result") {
      const t = ev["usage"] ?? {};
      u.costUsd = ev["total_cost_usd"] ?? 0;
      u.seconds = (ev["duration_ms"] ?? 0) / 1000;
      u.turns = ev["num_turns"] ?? 0;
      u.inputTokens = (t.input_tokens ?? 0) + (t.cache_read_input_tokens ?? 0) + (t.cache_creation_input_tokens ?? 0);
      u.outputTokens = t.output_tokens ?? 0;
      u.answer = ev["result"] ?? "";
      u.error = ev["is_error"] || ev["subtype"] !== "success" ? String(ev["result"] ?? ev["subtype"]) : null;
    }
  }
  return u;
}

const TSX = join(REPO_ROOT, "node_modules/.bin", process.platform === "win32" ? "tsx.cmd" : "tsx");
const MAIN = join(REPO_ROOT, "packages/cli/src/main.ts");
const HINT = join(REPO_ROOT, "packages/hooks/src/hint.mjs");

/**
 * The arguments of a run. Both arms start clean: `--restricted` leaves out the person's settings, plugins and CLAUDE.md, takes
 * away the shell and keeps the files to the folder. What changes from one arm to the other is only FlowBrain.
 */
export function argsOf(arm: Arm, registry: string, o: { model: string; maxUsd: number }): string[] {
  const hook = (command: string, matcher?: string) => [{ ...(matcher ? { matcher } : {}), hooks: [{ type: "command", command }] }];
  const cli = `"${TSX}" "${MAIN}" hook claude-code --root "${registry}"`, light = `node "${HINT}" hook claude-code --root "${registry}"`;
  const mcp = arm === "without" ? {} : { flowbrain: { type: "stdio", command: TSX, args: [MAIN, "serve", "--root", registry] } };
  return [
    "-p", "--output-format", "stream-json", "--verbose", "--no-session-persistence",
    "--restricted", "--strict-mcp-config", "--mcp-config", JSON.stringify({ mcpServers: mcp }),
    "--model", o.model, "--max-budget-usd", String(o.maxUsd),
    "--tools", "Read,Grep,Glob,ToolSearch",
    "--allowedTools", ["Read", "Grep", "Glob", "ToolSearch", ...(arm === "without" ? [] : ["mcp__flowbrain"])].join(","),
    // A brain left inside a repo would hand its answers to the arm without FlowBrain: no arm reads one as a file.
    "--disallowedTools", "Read(**/.env*),Read(**/secret/**),Read(**/.flowbrain/**)",
    ...(arm === "without" ? [] : ["--settings", JSON.stringify({ hooks: { UserPromptSubmit: hook(cli), PreToolUse: hook(light, "^(Read|Grep|Glob|mcp__flowbrain__.*)$") } })]),
    ...(arm === "full" ? ["--append-system-prompt", rulesBlock()] : []),
  ];
}

export interface Prepared {
  folder: string;
  registry: string;
  clean(): Promise<void>;
}

/** The folder where the agent works: the person's project as it is, or a sample copied and indexed apart. */
export async function prepare(suite: Suite, file: string): Promise<Prepared> {
  if (suite.folder) {
    const folder = resolve(dirname(file), suite.folder.replace(/^~(?=\/)/, process.env["HOME"] ?? "~"));
    for (let d = folder; ; d = dirname(d)) {
      if (existsSync(join(d, ".flowbrain/flowbrain.yaml"))) return { folder, registry: join(d, ".flowbrain"), clean: async () => {} };
      if (dirname(d) === d) throw new Error(`${folder} has no FlowBrain project`);
    }
  }
  // The repos go in a folder of their own: the agent works there and does not see the brain, nor the rules `install` writes.
  const top = await realpath(await mkdtemp(join(tmpdir(), "flowbrain-agent-bench-"))), folder = join(top, "repos");
  const from = resolve(dirname(file), suite.sample!, "repos");
  const sh = (command: string, args: string[], cwd: string) => {
    const r = spawnSyncCommand(command, args, { cwd, encoding: "utf8", env: { ...process.env, XDG_CONFIG_HOME: join(top, ".config") } });
    if (r.status !== 0) throw new Error(`${command} ${args.join(" ")}: ${r.stderr}`);
  };
  for (const n of await readdir(from)) {
    await cp(join(from, n), join(folder, n), { recursive: true });
    sh("git", ["init", "-q"], join(folder, n));
    sh("git", ["add", "-A"], join(folder, n));
    sh("git", ["-c", "user.name=bench", "-c", "user.email=bench@example.com", "commit", "-qm", "sample"], join(folder, n));
  }
  await mkdir(join(top, ".bin"));
  sh(TSX, [MAIN, "install", "--no-hooks", "--bin", join(top, ".bin")], top);
  for (const n of await readdir(folder)) for (const f of ["CLAUDE.md", "AGENTS.md"]) await rm(join(folder, n, f), { force: true });
  return { folder, registry: join(top, ".flowbrain"), clean: () => rm(top, { recursive: true, force: true }) };
}

export interface Run extends Usage, Grade {
  question: string;
  kind: Question["kind"];
  arm: Arm;
  round: number;
  /** Notices the hooks gave it while it searched (dec. 390). */
  notices: number;
}

export async function runOne(q: Question, arm: Arm, round: number, p: Prepared, o: { model: string; maxUsd: number; command: string; leading?: string[]; timeoutMs?: number }): Promise<Run> {
  const state = await mkdtemp(join(tmpdir(), "flowbrain-agent-state-"));
  try {
    const out = await new Promise<string>((ok, wrong) => {
      const c = spawnCommand(o.command, [...(o.leading ?? []), ...argsOf(arm, p.registry, o)], { cwd: p.folder, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, FLOWBRAIN_HINTS_DIR: state } });
      let text = "", errors = "";
      const late = setTimeout(() => c.kill(), o.timeoutMs ?? 10 * 60_000);
      c.stdout!.setEncoding("utf8").on("data", (d: string) => (text += d));
      c.stderr!.setEncoding("utf8").on("data", (d: string) => (errors += d));
      c.on("error", wrong);
      c.on("close", () => (clearTimeout(late), text ? ok(text) : wrong(new Error(errors.trim() || "the agent said nothing"))));
      c.stdin!.on("error", () => {});
      c.stdin!.end(promptOf(q));
    });
    const u = readRun(out);
    const files = await readdir(state, { recursive: true });
    return { question: q.id, kind: q.kind, arm, round, ...u, ...grade(q, u.answer), notices: files.filter((f) => /(?:search|read)-\d$/.test(String(f))).length };
  } finally {
    await rm(state, { recursive: true, force: true });
  }
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/** One row per arm. Runs that broke are counted apart: they say nothing about the answers. */
export function summary(runs: Run[]): string {
  const pct = (x: number) => `${Math.round(x * 100)} %`;
  const rows = ARMS.filter((a) => runs.some((r) => r.arm === a)).map((a) => {
    const all = runs.filter((r) => r.arm === a), ok = all.filter((r) => !r.error);
    const m = (f: (r: Run) => number) => mean(ok.map(f));
    const reads = (r: Run) => Object.entries(r.tools).reduce((n, [t, k]) => n + (/^(?:Read|Grep|Glob)$/.test(t) ? k : 0), 0);
    return [a, String(ok.length), pct(m((r) => r.recall)), pct(m((r) => r.precision)), `${ok.filter((r) => r.complete).length}/${ok.length}`, `${ok.filter((r) => r.graphCalls).length}/${ok.length}`, m(reads).toFixed(1), `${Math.round(m((r) => r.inputTokens) / 1000)}k`, `$${m((r) => r.costUsd).toFixed(3)}`, `${m((r) => r.seconds).toFixed(0)} s`, String(all.length - ok.length)];
  });
  const head = ["arm", "runs", "found", "right", "complete", "asked the graph", "searches and reads", "tokens in", "cost", "time", "broken"];
  return [head, head.map(() => "---"), ...rows].map((r) => `| ${r.join(" | ")} |`).join("\n");
}
