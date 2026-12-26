import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLocale } from "../src/locale.js";
import { init, installHooksClaudeCode, backUp, quotes, hintFile, missingHooks } from "../src/init.js";
import { execute } from "../src/main.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const run = promisify(execFile);
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-init-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("flowbrain init", () => {
  it("creates the structure, compiles and does not overwrite existing files", async () => {
    await mkdir(join(dir, "b"), { recursive: true });
    await writeFile(join(dir, "b/README.md"), "mío\n");
    const r = await init(join(dir, "b"), { env: { FLOWBRAIN_COMMAND: "flowbrain" } });
    expect(r.created).toEqual(["INDEX.md", "SCHEMA.md", "_build/backlinks.json", "_build/graph.json", "_build/limits.json", "_build/map.mmd", "_build/viewer.html", "product/.gitkeep", "technology/.gitkeep"]);
    expect(await readFile(join(dir, "b/README.md"), "utf8")).toBe("mío\n");
    expect(await readFile(join(dir, "b/SCHEMA.md"), "utf8")).toBe(await readFile(join(ROOT, "SCHEMA.md"), "utf8"));
    // The root goes through `quotes`: bare on POSIX temp paths, in double quotes on Windows (backslashes are not bare-safe).
    expect(r.mcp).toBe(`claude mcp add --scope user flowbrain -- flowbrain serve --root ${quotes(join(dir, "b"))}`);
    expect(r.hooks).toBeNull();
    expect((await init(join(dir, "b"), { env: { FLOWBRAIN_COMMAND: "flowbrain" } })).created).toEqual([]);
  });

  it("--claude-code registers its hooks, keeps others' and replaces its own", async () => {
    const settings = join(dir, "settings.json");
    const foreign = { matcher: "", hooks: [{ type: "command", command: "otro-hook" }] };
    await writeFile(settings, JSON.stringify({ model: "x", hooks: { UserPromptSubmit: [foreign, { hooks: [{ type: "command", command: "viejo hook claude-code --root /a" }] }] } }));
    expect(await installHooksClaudeCode(settings, "flowbrain hook claude-code --root /b")).toBe(true);
    const s = JSON.parse(await readFile(settings, "utf8")) as { model: string; hooks: Record<string, unknown[]> };
    expect(s.model).toBe("x");
    expect(s.hooks.UserPromptSubmit).toEqual([foreign, { hooks: [{ type: "command", command: "flowbrain hook claude-code --root /b" }] }]);
    expect(s.hooks.SessionEnd).toEqual([{ hooks: [{ type: "command", command: "flowbrain hook claude-code --root /b" }] }]);
    // Before each search and after a compaction, the light script: copied next to the settings, not the whole CLI (dec. 390).
    const light = { type: "command", command: `node ${quotes(hintFile(settings))} hook claude-code --root /b`, timeout: 5 };
    expect(s.hooks.PreToolUse).toEqual([{ matcher: "^(Read|Grep|Glob|Bash|Edit|Write|MultiEdit|mcp__(flow)?brain__.*)$", hooks: [light] }]);
    expect(s.hooks.SessionStart).toEqual([{ matcher: "compact", hooks: [light] }]);
    expect(await readFile(hintFile(settings), "utf8")).toBe(await readFile(join(ROOT, "packages/hooks/src/hint.mjs"), "utf8"));
    expect(await missingHooks(settings)).toEqual([]);
    // One left by a version that did not listen to the edits is missing too.
    const older = join(dirname(settings), "older.json");
    await writeFile(older, (await readFile(settings, "utf8")).replace("Edit|Write|MultiEdit|", ""));
    expect(await missingHooks(older)).toEqual(["PreToolUse"]);
    expect(await installHooksClaudeCode(settings, "flowbrain hook claude-code --root /b")).toBe(false);
    const baks = (await readdir(dir)).filter((n) => /^settings\.json\.flowbrain\..+\.bak$/.test(n));
    expect(baks).toHaveLength(1);
    expect(await readFile(join(dir, baks[0]!), "utf8")).toContain("viejo hook claude-code");
  });

  it("with null it only removes FlowBrain's hooks; each change leaves a dated backup without overwriting the previous one", async () => {
    const settings = join(dir, "settings.json");
    const foreign = { matcher: "", hooks: [{ type: "command", command: "otro-hook" }] };
    await writeFile(settings, JSON.stringify({ model: "x", hooks: { UserPromptSubmit: [foreign] } }));
    expect(await installHooksClaudeCode(settings, "flowbrain hook claude-code")).toBe(true);
    expect(await installHooksClaudeCode(settings, null)).toBe(true);
    const s = JSON.parse(await readFile(settings, "utf8")) as { model: string; hooks: Record<string, unknown[]> };
    expect(s).toEqual({ model: "x", hooks: { UserPromptSubmit: [foreign] } });
    expect(existsSync(hintFile(settings))).toBe(false);
    expect(await missingHooks(settings)).toEqual(["UserPromptSubmit", "SessionEnd", "PreToolUse", "SessionStart"]);
    // Without FlowBrain hooks there is nothing to do (the file is not even reformatted); without a file, none is created.
    expect(await installHooksClaudeCode(settings, null)).toBe(false);
    expect(await installHooksClaudeCode(join(dir, "no-existe.json"), null)).toBe(false);
    expect(existsSync(join(dir, "no-existe.json"))).toBe(false);
    const baks = (await readdir(dir)).filter((n) => n.startsWith("settings.json.flowbrain.") && n.endsWith(".bak")).sort();
    expect(baks).toHaveLength(2);
    expect(baks.every((n) => /^settings\.json\.flowbrain\.\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z(-\d+)?\.bak$/.test(n))).toBe(true);
    // Two backups in the same instant do not overwrite each other.
    const now = new Date("2026-11-30T10:00:00.000Z");
    const a = await backUp(settings, "uno", now), b = await backUp(settings, "dos", now);
    expect(a).not.toBe(b);
    expect(await readFile(a, "utf8")).toBe("uno");
    expect(await readFile(b, "utf8")).toBe("dos");
  });

  it("flowbrain uninstall removes FlowBrain's hooks and commands, leaves others', prints how to remove the MCP; --no-hooks does not touch ~/.claude", async () => {
    const claude = join(dir, "claude");
    const settings = join(claude, "settings.json");
    const env = { FLOWBRAIN_COMMAND: "flowbrain", PATH: join(dir, "bin") };
    const foreign = { hooks: [{ type: "command", command: "otro-hook" }] };
    await mkdir(join(claude, "commands"), { recursive: true });
    await writeFile(settings, JSON.stringify({ hooks: { SessionEnd: [foreign] } }));
    await writeFile(join(claude, "commands", "mio.md"), "mío\n");
    // --no-hooks: neither settings nor commands.
    const without = await execute(["setup", "--no-hooks", "--settings", settings, "--bin", join(dir, "bin")], env, dir);
    expect(without.code).toBe(0);
    expect(without.stdout).toContain("--no-hooks");
    expect(JSON.parse(await readFile(settings, "utf8"))).toEqual({ hooks: { SessionEnd: [foreign] } });
    expect((await readdir(join(claude, "commands"))).sort()).toEqual(["mio.md"]);
    // setup installs them; uninstall removes them.
    expect((await execute(["setup", "--settings", settings, "--bin", join(dir, "bin")], env, dir)).code).toBe(0);
    expect((await readdir(join(claude, "commands"))).length).toBeGreaterThan(1);
    const r = await execute(["uninstall", "--settings", settings], env, dir);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("claude mcp remove --scope user flowbrain");
    expect(r.stdout).toContain("FlowBrain hooks removed");
    expect(JSON.parse(await readFile(settings, "utf8"))).toEqual({ hooks: { SessionEnd: [foreign] } });
    expect(await readdir(join(claude, "commands"))).toEqual(["mio.md"]);
    // A second time there is nothing to remove.
    const other = await execute(["uninstall", "--settings", settings], env, dir);
    expect(other.stdout).toContain("There were no FlowBrain hooks");
    expect((await execute(["help"], env, dir)).stdout).toContain("uninstall");
  });

  it("does not touch an invalid settings.json", async () => {
    const settings = join(dir, "settings.json");
    await writeFile(settings, "{ roto");
    await expect(installHooksClaudeCode(settings, "flowbrain hook claude-code")).rejects.toThrow(/is not valid JSON/);
    setLocale("es");
    try {
      await expect(installHooksClaudeCode(settings, "flowbrain hook claude-code")).rejects.toThrow(/no es JSON válido/);
    } finally {
      setLocale("en");
    }
    expect(await readFile(settings, "utf8")).toBe("{ roto");
  });

  it("through the CLI it prints the MCP line and the next steps", async () => {
    const r = await execute(["init", "b", "--claude-code", "--settings", "s.json"], { FLOWBRAIN_COMMAND: "flowbrain" }, dir);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain(`claude mcp add --scope user flowbrain -- flowbrain serve --root ${quotes(join(dir, "b"))}`);
    expect(r.stdout).toContain(`Claude Code hooks registered in ${join(dir, "s.json")}`);
  });
});

describe("flowbrain package", () => {
  it("the bundle compiles, reports the version and initializes a brain", async () => {
    await run("node", [join(ROOT, "scripts/build.mjs")]);
    const bin = join(ROOT, "packages/flowbrain/dist/flowbrain.mjs");
    const pkg = JSON.parse(await readFile(join(ROOT, "packages/flowbrain/package.json"), "utf8")) as { name: string; version: string };
    expect(pkg.name).toBe("@nicocroce/flowbrain");
    expect((await run("node", [bin, "--version"])).stdout).toBe(`${pkg.version}\n`);
    // The bundle brings all the MCP tools (otherwise the package is stale relative to the code).
    const bundle = await readFile(bin, "utf8");
    for (const h of ["find_node", "walk_graph", "contract_of", "trace", "feature", "walk", "who_calls", "impact"]) expect(bundle).toContain(`"${h}"`);
    const { stdout } = await run("node", [bin, "init", join(dir, "b")], { cwd: dir });
    // On Windows the MCP client launches the npx shim through `cmd /c` (mcpCommand), and the root comes quoted.
    expect(stdout).toContain(`${process.platform === "win32" ? "cmd /c " : ""}npx -y @nicocroce/flowbrain@${pkg.version} serve --root ${quotes(join(dir, "b"))}`);
    expect(await readFile(join(dir, "b/_build/viewer.html"), "utf8")).toContain("<title>FlowBrain · viewer</title>");
  }, 60_000);
});
