import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, realpath, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// The script is plain JavaScript on purpose (it is copied to the person's machine as it is): its shape is declared here.
type Kind = { kind: "query" | "search" | "read"; paths?: string[]; text?: string | null } | null;
interface Hint {
  hint(entry: object, o: { root?: string | null; state: string; now?: number }): string | null;
  classify(tool: string, input: object, cwd: string): Kind;
  asQuery(text: unknown): string | null;
  shellCommands(text: string): string[][];
  hold(entry: object, o: { root?: string | null; state: string; now?: number }): string | null;
  limitsText(entry: object, o: { root?: string | null; state: string }): string | null;
  readBrains(folder: string): Array<{ name: string; root: string; repos: string[] }>;
}
const SCRIPT = fileURLToPath(new URL("../src/hint.mjs", import.meta.url));
const { hint, classify, asQuery, shellCommands, readBrains, hold, limitsText } = (await import(/* @vite-ignore */ SCRIPT)) as Hint;

let dir: string, api: string, state: string;
const MIN = 60_000;
beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "flowbrain-hint-")));
  api = join(dir, "repos/api");
  state = join(dir, "state");
  await mkdir(join(api, "src"), { recursive: true });
  await mkdir(join(dir, "repos/web"), { recursive: true });
  await mkdir(join(dir, "other"), { recursive: true });
  await writeFile(join(api, "src/refund.ts"), "");
  await writeFile(join(api, "notes.md"), "");
  await writeFile(join(dir, "other/x.ts"), "");
  for (const b of ["api", "web"]) {
    await mkdir(join(dir, ".flowbrain", b, "_build"), { recursive: true });
    await writeFile(join(dir, ".flowbrain", b, "_build/graph.json"), "{}");
  }
  await writeFile(join(dir, ".flowbrain/flowbrain.yaml"), 'version: 1\nbrains:\n  - name: api   # the back\n    curated: true\n    repos:\n      - path: "../repos/api"\n  - name: web\n    repos: [{ path: ../repos/web }]\n\ncommunication:\n  - { between: [api, web], active: true }\n');
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const pre = (tool: string, input: object, extra: object = {}) => ({ hook_event_name: "PreToolUse", session_id: "s1", cwd: api, tool_name: tool, tool_input: input, ...extra });
const grep = (extra: object = {}) => pre("Grep", { pattern: "refund order" }, extra);

describe("the notice when the agent searches by hand (dec. 390)", () => {
  it("reads the registry without parsing the YAML", () => {
    expect(readBrains(join(dir, ".flowbrain"))).toEqual([
      { name: "api", root: join(dir, ".flowbrain/api"), repos: [api] },
      { name: "web", root: join(dir, ".flowbrain/web"), repos: [join(dir, "repos/web")] },
    ]);
  });

  it("names the tool, the brain and the same words, as facts", () => {
    const t = hint(grep(), { state })!;
    expect(t).toContain("brain `api`");
    expect(t).toContain('`find_node` with "refund order"');
    expect(t).not.toMatch(/\b(must|always|never|before you|instead)\b/i);
    expect(hint(pre("Read", { file_path: join(api, "src/refund.ts") }, { session_id: "s2" }), { state })).toContain("refund.ts");
  });

  it("is capped per agent, apart in time, and starts over when the context is compacted", () => {
    const at = (min: number, extra: object = {}) => hint(grep(extra), { state, now: Date.now() + min * MIN });
    expect(at(0)).not.toBeNull();
    expect(at(0)).toBeNull();
    expect(at(0, { agent_id: "sub" })).not.toBeNull();
    expect(at(3)).not.toBeNull();
    expect(at(6)).not.toBeNull();
    expect(at(60)).toBeNull();
    const compact = { hook_event_name: "SessionStart", source: "compact", session_id: "s1", cwd: api };
    expect(hint(compact, { state })).toContain("compacted");
    expect(at(0)).not.toBeNull();
    // Each agent has its own context: the subagent's count stays.
    expect(at(0, { agent_id: "sub" })).toBeNull();
    expect(hint({ ...compact, source: "startup" }, { state })).toBeNull();
    expect(hint({ ...compact, cwd: join(dir, "other") }, { state })).toBeNull();
  });

  it("says nothing after a recent question to the graph, by MCP or by command", () => {
    for (const [i, q] of [pre("mcp__flowbrain__find_node", {}), pre("Bash", { command: "cd /x && flowbrain search refund" })].entries()) {
      const s = { session_id: `q${i}` };
      expect(hint({ ...q, ...s }, { state })).toBeNull();
      expect(hint(grep(s), { state })).toBeNull();
      expect(hint(grep(s), { state, now: Date.now() + 20 * MIN })).not.toBeNull();
    }
  });

  it("says nothing outside the known repos, without an index or for what is not code", async () => {
    const quiet = (e: object) => expect(hint(e, { state }), JSON.stringify(e)).toBeNull();
    quiet(grep({ cwd: join(dir, "other") }));
    quiet(grep({ cwd: tmpdir() }));
    quiet(pre("Read", { file_path: join(dir, "other/x.ts") }));
    quiet(pre("Read", { file_path: join(api, "notes.md") }));
    quiet(pre("Read", { file_path: join(api, "node_modules/a/i.js") }));
    quiet(pre("Glob", { pattern: "**/*.md" }));
    quiet(pre("Grep", { pattern: "x", path: join(dir, "other") }));
    quiet(pre("Edit", { file_path: join(api, "src/refund.ts") }));
    await rm(join(dir, ".flowbrain/api/_build"), { recursive: true });
    quiet(grep());
  });

  it("tells a search in the code from a filter of an output", () => {
    const kind = (command: string) => classify("Bash", { command }, api);
    expect(kind('rg -n "refund order" src')).toEqual({ kind: "search", paths: [join(api, "src")], text: "refund order" });
    expect(kind("cd src && grep -rn refund . | head")).toEqual({ kind: "search", paths: [join(api, "src")], text: "refund" });
    expect(kind("find . -name '*refund*.ts'")).toMatchObject({ kind: "search", text: "*refund*.ts" });
    expect(kind("git grep refund")).toMatchObject({ kind: "search", text: "refund" });
    for (const c of ["pnpm test | grep fail", "git status", "grep x notes.md", "grep x /no/such/file", "echo 'a; grep b'", "find . -name '*.md'", "cat > a <<'E'\ngrep x\nE", ""]) expect(kind(c), c).toBeNull();
    expect(shellCommands("A=1 rg 'a|b' | wc; ls")).toEqual([["A=1", "rg", "a|b"], ["ls"]]);
  });

  it("repeats a pattern only when it reads as words", () => {
    expect(asQuery("\\brefundOrder\\(")).toBe("refundOrder");
    expect(asQuery("**/*refund*.ts")).toBe("refund");
    expect(asQuery("*refund*.ts")).toBe("refund");
    for (const x of ["a|b", "[a-z]+", "x", null, "`rm`", "a".repeat(80)]) expect(asQuery(x), String(x)).toBeNull();
  });

  it("works with --root pointing at a registry or at a single brain", async () => {
    expect(hint(grep(), { state, root: join(dir, ".flowbrain") })).toContain("brain `api`");
    const one = join(dir, "one");
    await mkdir(join(one, "_build/files"), { recursive: true });
    await writeFile(join(one, "_build/graph.json"), "{}");
    await writeFile(join(one, "_build/files/repo-api.json"), JSON.stringify({ root: "../repos/api" }));
    expect(hint(grep({ session_id: "s2" }), { state, root: one })).not.toBeNull();
    expect(hint(grep({ session_id: "s3", cwd: join(dir, "other") }), { state, root: one })).toBeNull();
  });

  it("deletes the counts of old sessions", async () => {
    await mkdir(join(state, "old"), { recursive: true });
    const long = new Date(Date.now() - 5 * 24 * 60 * MIN);
    await utimes(join(state, "old"), long, long);
    hint({ hook_event_name: "SessionStart", source: "compact", session_id: "s1", cwd: api }, { state });
    expect(await readdir(state)).toEqual([]);
  });

  it("as Claude Code runs it: exits with 0, never decides on a search, and is silent on a bad entry", async () => {
    const run = (input: string, env: object = {}, args: string[] = []) => spawnSync(process.execPath, [SCRIPT, "hook", "claude-code", ...args], { input, encoding: "utf8", env: { ...process.env, FLOWBRAIN_HINTS_DIR: state, ...env } });
    const ok = run(JSON.stringify(grep()));
    expect(ok.status).toBe(0);
    const out = JSON.parse(ok.stdout) as { hookSpecificOutput: object };
    expect(Object.keys(out)).toEqual(["hookSpecificOutput"]);
    expect(Object.keys(out.hookSpecificOutput)).toEqual(["hookEventName", "additionalContext"]);
    await writeFile(join(dir, "file"), "");
    const quiet: Array<[string, object?, string[]?]> = [["{ broken"], [""], ["null"], ["[]"], ['{"hook_event_name":"PreToolUse","tool_name":"Bash","tool_input":null}'], [JSON.stringify(grep({ session_id: "n" })), { FLOWBRAIN_NO_HINTS: "1" }], [JSON.stringify(grep({ session_id: "n" })), { FLOWBRAIN_HINTS_DIR: join(dir, "file") }], [JSON.stringify(grep({ session_id: "n" })), {}, ["--root", "/no/such"]]];
    for (const [input, env, args] of quiet) expect(run(input, env, args), input).toMatchObject({ status: 0, stdout: "", stderr: "" });
  });
});

describe("the first edit of a request waits until the agent says what it understood (dec. 402)", () => {
  let n = 0;
  const ask = (text: string, extra: object = {}) => ({ type: "user", uuid: `u${++n}`, message: { content: text }, ...extra });
  const says = (text: string) => ({ type: "assistant", message: { content: [{ type: "text", text }] } });
  const uses = (name: string) => ({ type: "assistant", message: { content: [{ type: "tool_use", name, input: {} }] } });
  const result = { type: "user", uuid: "r", message: { content: [{ type: "tool_result", content: "ok" }] } };
  const LONG = "I understood that the refund list has to show the total at the top; it touches one screen and nothing else changes in the product.";
  const talk = async (...lines: object[]) => {
    const f = join(dir, `t${++n}.jsonl`);
    await writeFile(f, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
    return f;
  };
  const edit = (transcript_path: string, extra: object = {}) => pre("Edit", { file_path: join(api, "src/refund.ts") }, { transcript_path, ...extra });
  const later = () => Date.now() + MIN;

  it("holds it until there is a message, however short, and never more than three times", async () => {
    const start = [ask("show the total"), uses("Read"), result, says("I check the tests.")];
    const t = await talk(...start);
    expect(hold(edit(t), { state })).toContain("holding this edit");
    // Two edits asked for at the same time wait together and count as one.
    expect(hold(edit(t), { state })).not.toBeNull();
    // Repeating it without telling anything is held again; a message, even a short one, lets it go.
    expect(hold(edit(t), { state, now: later() })).not.toBeNull();
    expect(hold(edit(await talk(...start, says("Only the total is added."))), { state })).toBeNull();
    expect(hold(edit(t), { state, now: later() })).not.toBeNull();
    expect(hold(edit(t), { state, now: later() })).toBeNull();
    expect(hold(edit(await talk(ask("another thing"))), { state })).not.toBeNull();
  });

  it("lets it go when it was told: in a message, a plan or a question, or in the question this message answers", async () => {
    const goes = async (...lines: object[]) => expect(hold(edit(await talk(...lines)), { state }), JSON.stringify(lines)).toBeNull();
    await goes(ask("show the total"), uses("Read"), result, says(LONG));
    // Claude Code keeps short messages between steps as thinking with text; the reasoning itself comes empty.
    const thinks = (thinking: string) => ({ type: "assistant", message: { content: [{ type: "thinking", thinking }] } });
    await goes(ask("show the total"), thinks(LONG));
    expect(hold(edit(await talk(ask("show the total"), thinks(""))), { state })).not.toBeNull();
    await goes(ask("show the total"), uses("ExitPlanMode"), result);
    await goes(ask("show the total"), uses("AskUserQuestion"), result);
    await goes(ask("allow U7"), says(`${LONG} Does U8 enter too?`), ask("yes, both"));
    // What comes after without the person asking is still the same request.
    await goes(ask("show the total"), says(LONG), ask("<task-notification>done</task-notification>"), ask("x", { origin: { kind: "task-notification" } }), ask("y", { isCompactSummary: true }), ask("z", { isMeta: true }));
  });

  it("a new request after finished work is held again, and so is a long one after a question", async () => {
    const waits = async (...lines: object[]) => expect(hold(edit(await talk(...lines)), { state }), JSON.stringify(lines)).not.toBeNull();
    await waits(ask("show the total"), says(LONG), uses("Edit"), result, says(`${LONG} Anything else?`), ask("now sort it"));
    await waits(ask("what does it show?"), says(`${LONG} Shall I go on?`), ask("other thing: ".padEnd(300, "x")));
  });

  it("does not touch what is not the person's code, subagents, or what it cannot read", async () => {
    const t = await talk(ask("show the total"));
    const goes = (e: object) => expect(hold(e, { state }), JSON.stringify(e)).toBeNull();
    goes(edit(t, { agent_id: "sub" }));
    goes(edit(join(dir, "none"), { transcript_path: undefined }));
    goes(pre("Read", { file_path: join(api, "src/refund.ts") }, { transcript_path: t }));
    for (const f of [join(api, "notes.md"), join(api, ".flowbrain/x/extractors/a.mjs"), join(api, "node_modules/a/i.js"), join(dir, "other/x.ts")]) goes(pre("Write", { file_path: f }, { transcript_path: t }));
    goes(edit(await talk(says("no request here"))));
    // A new file in a new folder of the repo is code all the same.
    expect(hold(pre("Write", { file_path: join(api, "src/new/deep/a.ts") }, { transcript_path: t }), { state })).not.toBeNull();
  });

  it("finds the request behind a long turn", async () => {
    const big = { type: "user", uuid: "b", message: { content: [{ type: "tool_result", content: "x".repeat(600_000) }] } };
    expect(hold(edit(await talk(ask("show the total"), big, big, big)), { state })).not.toBeNull();
    expect(hold(edit(await talk(ask("show the total"), says(LONG), big, big, big)), { state })).toBeNull();
  });

  it("as Claude Code runs it: denies with the reason, can be turned off, and an error lets the edit go", async () => {
    const run = (e: object, env: object = {}) => spawnSync(process.execPath, [SCRIPT, "hook", "claude-code"], { input: JSON.stringify(e), encoding: "utf8", env: { ...process.env, FLOWBRAIN_HINTS_DIR: state, ...env } });
    const t = await talk(ask("show the total"));
    expect(run(edit(t), { FLOWBRAIN_NO_HOLD: "1" })).toMatchObject({ status: 0, stdout: "" });
    expect(run(edit(join(dir, "missing.jsonl")))).toMatchObject({ status: 0, stdout: "", stderr: "" });
    const r = run(edit(t));
    expect(r.status).toBe(0);
    expect((JSON.parse(r.stdout) as { hookSpecificOutput: object }).hookSpecificOutput).toMatchObject({ hookEventName: "PreToolUse", permissionDecision: "deny" });
  });

  it("before an edit, says the architecture rules of that file, once per set of rules (dec. 408)", async () => {
    const limits = { version: 1, rules: [{ says: "domain must not depend on data", why: "x".repeat(400) }, { says: "logic must not depend on entry" }], sets: [[], [0], [0, 1]], repos: { "repo-api": { root: "../../repos/api", folders: { "": 0, src: 0, "src/domain": 1 }, files: { "src/refund.ts": 2 } } } };
    const write = (x: unknown) => writeFile(join(dir, ".flowbrain/api/_build/limits.json"), JSON.stringify(x));
    const say = (file: string, extra: object = {}) => limitsText(pre("Edit", { file_path: join(api, file) }, extra), { state });
    expect(say("src/refund.ts")).toBeNull(); // Compiled by an earlier version: there is no file.
    await write(limits);
    const t = say("src/refund.ts")!;
    expect(t).toContain("domain must not depend on data");
    expect(t).toContain("logic must not depend on entry");
    expect(t).toContain("brain `api`");
    expect(t).not.toContain("x".repeat(201));
    expect(t).not.toMatch(/\b(must always|never|before you)\b/i);
    expect(say("src/refund.ts")).toBeNull();
    // A file that is not there yet takes its folder's, or the closest one's.
    expect(say("src/domain/new/deep.ts")).toContain("deep.ts");
    expect(say("src/domain/other.ts")).toBeNull(); // The same set of rules, already told.
    expect(say("src/domain/other.ts", { agent_id: "sub" })).not.toBeNull();
    expect([say("src/plain.ts"), say("notes.md"), say("src/domain/a.test.ts", { session_id: "s9" }), limitsText(pre("Read", { file_path: join(api, "src/refund.ts") }, { session_id: "s9" }), { state })]).toEqual([null, null, null, null]);
    await write(null);
    expect(say("src/refund.ts", { session_id: "s8" })).toBeNull();
    // Through the script, as the agent gets it.
    await write(limits);
    const r = spawnSync(process.execPath, [SCRIPT], { input: JSON.stringify(pre("Write", { file_path: join(api, "src/refund.ts") }, { session_id: "s7" })), encoding: "utf8", env: { ...process.env, FLOWBRAIN_HINTS_DIR: state } });
    expect(JSON.parse(r.stdout).hookSpecificOutput).toEqual({ hookEventName: "PreToolUse", additionalContext: expect.stringContaining("domain must not depend on data") });
  });
});
