import { spawnSync } from "node:child_process";
import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { argsOf, grade, normalizeItem, prepare, promptOf, readRun, readSuite, runOne, summary, type Question } from "../src/agent.js";
import { REPO_ROOT } from "../src/index.js";

const SUITE = join(REPO_ROOT, "fixtures/agent-bench/front-back.yaml");
const q = (items: Question["items"], expected: string[], also?: string[]): Question => ({ id: "x", kind: "trace", ask: "?", items, expected, ...(also ? { also } : {}) });
const answer = (...lines: string[]) => `Text.\n\n\`\`\`answer\n${lines.join("\n")}\n\`\`\`\n`;

let dir: string;
beforeEach(async () => void (dir = await mkdtemp(join(tmpdir(), "flowbrain-agent-test-"))));
afterEach(() => rm(dir, { recursive: true, force: true }));

/** An agent that spends nothing: it answers `text` and says it cost `cost`. */
async function fake(text: string, cost = 0.1): Promise<string> {
  const f = join(dir, "agent.mjs");
  const events = [
    { type: "system", subtype: "init", model: "fake-1" },
    { type: "assistant", message: { content: [{ type: "tool_use", name: "Grep" }, { type: "tool_use", name: "mcp__flowbrain__find_node" }] } },
    { type: "result", subtype: "success", result: text, total_cost_usd: cost, duration_ms: 2000, num_turns: 3, usage: { input_tokens: 10, cache_read_input_tokens: 80, cache_creation_input_tokens: 10, output_tokens: 5 } },
  ];
  await writeFile(f, `#!/usr/bin/env node\nprocess.stdin.resume().on("end", () => process.stdout.write(${JSON.stringify(events.map((e) => JSON.stringify(e)).join("\n") + "\n")}));\n`);
  await chmod(f, 0o755);
  return f;
}

describe("the agent bench (dec. 391)", () => {
  it("compares items however they are written", () => {
    expect(normalizeItem("- `./api/src/a.ts:12`", "path")).toBe("api/src/a.ts");
    expect(normalizeItem("post /API/loans/:id/", "endpoint")).toBe(normalizeItem("`POST /api/loans/{loanId}`", "endpoint"));
    expect(normalizeItem("* Users", "name")).toBe("users");
  });

  it("grades what was found, what is missing and what was invented", () => {
    const g = grade(q("name", ["a", "b"], ["c"]), answer("- `A`", "c", "z"));
    expect(g).toMatchObject({ found: ["a"], missing: ["b"], wrong: ["z"], recall: 0.5, precision: 0.5, complete: false });
    expect(grade(q("name", ["a", "b"], ["c"]), answer("b", "a", "a", "c")).complete).toBe(true);
    // The last block counts; without one there is no answer.
    expect(grade(q("name", ["a"]), answer("z") + answer("a")).complete).toBe(true);
    expect(grade(q("name", ["a"]), "it is a")).toMatchObject({ recall: 0, precision: 0, complete: false });
  });

  it("each arm differs only in FlowBrain", () => {
    const o = { model: "sonnet", maxUsd: 1 };
    const without = argsOf("without", "/p/.flowbrain", o), tools = argsOf("tools", "/p/.flowbrain", o), full = argsOf("full", "/p/.flowbrain", o);
    expect(without.join(" ").replace("Read(**/.flowbrain/**)", "")).not.toMatch(/flowbrain/i);
    expect(tools.join(" ")).toMatch(/serve[\s\S]*hint\.mjs/);
    expect(tools).not.toContain("--append-system-prompt");
    expect(full.slice(0, tools.length)).toEqual(tools);
    for (const a of [without, tools, full]) {
      expect(a).toEqual(expect.arrayContaining(["--restricted", "--strict-mcp-config", "--max-budget-usd"]));
      expect(a.join(" ")).not.toMatch(/Bash|Edit|Write/);
      expect(a[a.indexOf("--disallowedTools") + 1]).toContain("Read(**/.flowbrain/**)");
    }
  });

  it("an unfinished or failed run is broken, not a bad answer", () => {
    expect(readRun("garbage\n").error).toBe("the agent did not finish");
    expect(readRun(JSON.stringify({ type: "result", subtype: "error_max_budget_usd", total_cost_usd: 0.6 }))).toMatchObject({ error: "error_max_budget_usd", costUsd: 0.6 });
  });

  it("the public suite works from end to end with an agent that spends nothing", async () => {
    const suite = await readSuite(SUITE);
    const p = await prepare(suite, SUITE);
    try {
      // The agent does not see the brain nor the rules: without FlowBrain it must not find them.
      expect((await readdir(p.folder)).sort()).toEqual(["api", "web"]);
      expect(await readdir(join(p.folder, "api"))).not.toContain("CLAUDE.md");
      expect(await readFile(join(p.registry, "flowbrain.yaml"), "utf8")).toContain("api");
      const guard = suite.questions.find((x) => x.id === "where-guard")!;
      expect(promptOf(guard)).toContain("fenced code block tagged `answer`");
      const r = await runOne(guard, "full", 1, p, { model: "x", maxUsd: 1, command: process.execPath, leading: [await fake(answer("api/src/middleware.ts"))] });
      expect(r).toMatchObject({ complete: true, graphCalls: 1, costUsd: 0.1, inputTokens: 100, model: "fake-1", error: null, notices: 0 });
      expect(summary([r])).toContain("| full | 1 | 100 % | 100 % | 1/1 | 1/1 | 1.0 |");
    } finally {
      await p.clean();
    }
  });

  it.skipIf(process.platform === "win32")("without --spend it runs nothing; with it, it never passes the cap; and never in CI", async () => {
    const agent = await fake(answer("x"), 0.4);
    const { CI: _ci, ...env } = process.env;
    const run = (args: string[], extra: object = {}) => spawnSync(join(REPO_ROOT, "node_modules/.bin/tsx"), [join(REPO_ROOT, "packages/bench/src/agent-main.ts"), SUITE, ...args], { encoding: "utf8", env: { ...env, FLOWBRAIN_AGENT: agent, ...extra } });
    expect(run([]).stdout).toContain("nothing was run");
    expect(run(["--spend", "9"], { CI: "1" })).toMatchObject({ status: 2, stdout: "" });
    const out = join(dir, "out.json");
    const r = run(["--spend", "1", "--max-run", "0.5", "--out", out]);
    // 0.4 + 0.5 fits in 1; 0.8 + 0.5 does not.
    expect(r.stdout).toMatch(/spent \$0\.80 \(list price\); 6 runs NOT done/);
    expect((JSON.parse(await readFile(out, "utf8")) as { runs: unknown[] }).runs).toHaveLength(2);
    // An agent cut short does not say what it spent: it counts as the most it could have, and the cap still holds.
    await writeFile(agent, `#!/usr/bin/env node\nconsole.log(JSON.stringify({ type: "system", subtype: "init", model: "x" }));\n`);
    expect(run(["--spend", "1", "--max-run", "0.5"]).stdout).toMatch(/spent \$1\.00 \(list price\); 6 runs NOT done/);
  });
});
