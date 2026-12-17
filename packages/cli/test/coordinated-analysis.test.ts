import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execute } from "../src/main.js";
import { COORDINATOR_GUIDE, FEATURES_GUIDE, SPECS_GUIDE, STUDY_GUIDE } from "../src/guide.js";
import { waves, type Plan } from "../src/plan.js";
import { guideBody, renderClaude, renderCodex, renderOpenCode, role, ROLES, tomlMultiline } from "../src/subagents.js";

/**
 * The coordinated analysis (dec. 321): FlowBrain plans (`plan`), lets a study subagent measure its repo without writing
 * (`profile test`), merges the per-repo files and installs the subagent roles; the agent launches them. Two brains: a
 * front that calls `${API_URL}/pedidos` and an Express back that serves it.
 */
let dir: string, reg: string;
const w = async (path: string, lines: string[]) => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), lines.join("\n") + "\n");
};
const flowbrain = (args: string[], env: NodeJS.ProcessEnv = {}) => execute([...args, "--root", reg], env, dir);
const json = async <T>(args: string[]) => {
  const r = await flowbrain(args);
  expect(r.stderr).toBe("");
  return JSON.parse(r.stdout) as T;
};

/** Every file under `_build/` with its content hash: to prove a command wrote nothing. */
async function snapshot(root: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const walk = async (d: string): Promise<void> => {
    for (const e of await readdir(join(root, d), { withFileTypes: true }).catch(() => [])) {
      const p = `${d}/${e.name}`;
      if (e.isDirectory()) await walk(p);
      else out[p] = createHash("sha256").update(await readFile(join(root, p))).digest("hex");
    }
  };
  await walk("_build");
  return out;
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-coordinated-"));
  reg = join(dir, "registry");
  await mkdir(reg, { recursive: true });
  await w("repos/shop-api/package.json", ['{ "name": "shop-api", "dependencies": { "express": "4" } }']);
  await w("repos/shop-api/src/main.ts", [
    'import { Router, type Request, type Response } from "express";',
    "export async function listOrders(req: Request, res: Response) { res.json([]); }",
    "export async function createOrder(req: Request, res: Response) { res.status(201).end(); }",
    "export const router = Router();",
    'router.get("/pedidos", listOrders);',
    'router.post("/pedidos", createOrder);',
  ]);
  await w("repos/shop-web/package.json", ['{ "name": "shop-web", "dependencies": { "react": "19" } }']);
  await w("repos/shop-web/src/api.ts", ["const API_URL = import.meta.env.VITE_API_URL;", "export async function listOrders(): Promise<unknown> {", "  const res = await fetch(`${API_URL}/pedidos`);", "  return res.json();", "}"]);
  await writeFile(join(reg, "flowbrain.yaml"), ["version: 1", "brains:", "  - name: front", "    repos: [{ path: ../repos/shop-web }]", "  - name: back", "    repos: [{ path: ../repos/shop-api }]", ""].join("\n"));
  const r = await flowbrain(["brains", "apply"]);
  expect(r.code).toBe(0);
}, 60_000);
afterAll(() => rm(dir, { recursive: true, force: true }));

describe("flowbrain plan", () => {
  it("lists the brains, their repos with size and state, the study waves (biggest first), features and specs tasks", async () => {
    for (const f of ["feat-a", "feat-b", "feat-c"]) await w(`registry/back/product/${f}.md`, ["---", `id: ${f}`, "---"]);
    const p = await json<Plan>(["plan", "--json", "--parallel", "1", "--specs-batch", "2"]);
    expect(p.parallel).toBe(1);
    expect(p.brains.map((b) => b.name)).toEqual(["front", "back"]);
    const api = p.brains[1]!.repos[0]!;
    expect(api).toMatchObject({ brain: "back", files: 1, lines: 6, status: "never_studied", study: true });
    expect(api.repo).toMatch(/^repo-/);
    expect(p.brains[0]!.repos[0]).toMatchObject({ files: 1, lines: 5, status: "never_studied" });
    // One task per wave with --parallel 1, the biggest repo first, and each wave says which brain to reindex after it.
    expect(p.study.map((s) => [s.wave, s.tasks.map((t) => t.brain), s.apply])).toEqual([[1, ["back"], ["back"]], [2, ["front"], ["front"]]]);
    // No brain has screens: every features task in wave 1.
    expect(p.features.map((f) => [f.brain, f.wave])).toEqual([["front", 1], ["back", 1]]);
    expect(p.specs).toEqual([{ brain: "back", features: ["feat-a", "feat-b"] }, { brain: "back", features: ["feat-c"] }]);
    const text = (await flowbrain(["plan", "--parallel", "1"])).stdout;
    expect(text).toMatch(/wave 1: back\/repo-[^;]+; then brains apply back/);
    for (const f of ["feat-a", "feat-b", "feat-c"]) await rm(join(reg, "back/product", `${f}.md`));
  });

  it("a profile that does not say how the tests run sends the repo to study only that; tests: [] says there are none", async () => {
    const id = (await json<Plan>(["plan", "--json"])).brains[1]!.repos[0]!.repo, page = `registry/back/profiles/${id}.yaml`, study = ["version: 1", "study: { dependencies: [express] }"];
    const planned = async () => { await flowbrain(["brains", "apply", "back"]); return (await json<Plan>(["plan", "--json"])).brains[1]!.repos[0]!; };
    try {
      await w("repos/shop-api/tests/orders.test.ts", ['it("lists orders", () => {});']);
      await w(page, study);
      expect(await planned()).toMatchObject({ status: "up_to_date", study: true, reasons: [expect.stringContaining("does not say how its 1 test files run")] });
      const engine = (contains: string) => [...study, "tests:", "  - { id: unit, engine: Vitest, files: 'tests/**', all: 'pnpm vitest run', results: { format: none }, evidence: [{ file: package.json, contains: '" + contains + "' }] }"];
      await w(page, engine("express"));
      expect(await planned()).toMatchObject({ status: "up_to_date", study: false });
      // What it was read from is gone: the profile is out of date, and it says which part.
      await w(page, engine("jasmine"));
      expect(await planned()).toMatchObject({ status: "stale", study: true, reasons: expect.arrayContaining([expect.stringContaining("study again tests unit")]) });
      await w(page, [...study, "tests: []"]);
      expect(await planned()).toMatchObject({ status: "up_to_date", study: false });
    } finally {
      await rm(join(dir, "repos/shop-api/tests"), { recursive: true, force: true });
      await rm(join(dir, page), { force: true });
      await flowbrain(["brains", "apply", "back"]);
    }
  }, 60_000);

  it("profile tests: an agent launched by FlowBrain cannot approve a command", async () => {
    const r = await flowbrain(["profile", "tests", "approve", "--brain", "back"], { FLOWBRAIN_AGENT: "1" });
    expect(r.code).not.toBe(0);
    expect(r.stdout + r.stderr).toContain("cannot approve a command");
    expect((await json<{ repos: unknown[] }>(["profile", "tests", "--brain", "back"])).repos).toHaveLength(1);
  });

  it("waves put the longest tasks first and split by the parallel limit", () => {
    expect(waves([{ lines: 1 }, { lines: 30 }, { lines: 20 }], 2)).toEqual([[{ lines: 30 }, { lines: 20 }], [{ lines: 1 }]]);
  });

  it("--guide prints the coordinator's instructions and --role a subagent's", async () => {
    expect((await flowbrain(["plan", "--guide"])).stdout).toBe(COORDINATOR_GUIDE);
    expect((await flowbrain(["plan", "--role", "study"])).stdout).toBe(role("study")!.prompt + "\n");
    expect((await flowbrain(["plan", "--role", "nada"])).code).not.toBe(0);
  });
});

describe("flowbrain profile test: a study subagent measures its repo without writing", () => {
  it("indexes the repo in memory with its profile, compares with the framework's routes and leaves _build untouched", async () => {
    const p = await json<Plan>(["plan", "--json"]);
    const id = p.brains[1]!.repos[0]!.repo;
    await w(`registry/back/profiles/${id}.yaml`, [
      "version: 1",
      "rules:",
      "  - id: api-routes",
      "    type: endpoint",
      '    call: "router.get|router.post"',
      '    when: { "{a0}": "/*" }',
      '    verb: "{name|uppercase}"',
      '    path: "{a0}"',
      '    handler: "{a-1}"',
    ]);
    await w("routes.txt", ["GET /pedidos", "POST /pedidos", "DELETE /pedidos"]);
    const before = await snapshot(join(reg, "back"));
    const r = await flowbrain(["profile", "test", "--repo", id, "--brain", "back", "--routes", join(dir, "routes.txt"), "--approve-extractors"]);
    expect(r.code).toBe(0);
    const t = JSON.parse(r.stdout) as { written: boolean; before: { coverage: number } | null; profile: { profile: string; rules: Array<{ id: string; matches: number }> }; counts: { endpoints: number }; routes: { missing: string[]; match: number }; notices: string[] };
    expect(t.written).toBe(false);
    expect(t.before).not.toBeNull();
    expect(t.profile.profile).toBe(`profiles/${id}.yaml`);
    expect(t.profile.rules.find((x) => x.id === "api-routes")!.matches).toBe(2);
    expect(t.counts.endpoints).toBe(2);
    expect(t.routes).toMatchObject({ match: 2, missing: ["DELETE /pedidos"] });
    expect(t.notices.join("\n")).toMatch(/nothing was written[\s\S]*repos\/repo-/);
    expect(await snapshot(join(reg, "back"))).toEqual(before);
    // The repo has to be in the brain; the repo id is required.
    const missing = await flowbrain(["profile", "test", "--repo", "repo-nada", "--brain", "back"]);
    expect(missing.code).not.toBe(0);
    expect(missing.stdout + missing.stderr).toMatch(/has no repo repo-nada/);
    expect((await flowbrain(["profile", "test", "--brain", "back"])).code).not.toBe(0);
  });
});

describe("per-repo files are merged when indexing and querying", () => {
  it("repos/<repo>/checks.yaml counts in coverage and repos/<repo>/calls.yaml in calls, next to the brain-level files", async () => {
    const p = await json<Plan>(["plan", "--json"]);
    const api = p.brains[1]!.repos[0]!.repo, web = p.brains[0]!.repos[0]!.repo;
    await w(`registry/back/checks.yaml`, ["controls:", '  - { type: endpoint, method: POST, path: "/pedidos" }']);
    await w(`registry/back/repos/${api}/checks.yaml`, ["controls:", '  - { type: endpoint, method: GET, path: "/pedidos" }', '  - { type: endpoint, method: GET, path: "/nada" }']);
    const cov = await json<{ controls: { total: number; fail: Array<{ path: string }> } }>(["coverage", "--brain", "back"]);
    expect(cov.controls.total).toBe(3);
    expect(cov.controls.fail.map((f) => f.path)).toEqual(["/nada"]);
    await w(`registry/front/repos/${web}/calls.yaml`, ["http:", `  - { from: "${web}:src/api.ts#listOrders", line: 3, method: GET, path: "/pedidos" }`]);
    const calls = await json<{ declaredHttp?: number }>(["calls", "--brain", "front"]);
    expect(calls.declaredHttp).toBe(1);
  });
});

describe("compile takes the brain's lock", () => {
  it("specs subagents of one brain compile one after another; the lock is released after each compile", async () => {
    const [a, b] = await Promise.all([flowbrain(["compile", "--brain", "back"]), flowbrain(["compile", "--brain", "back"])]);
    expect([a.code, b.code]).toEqual([0, 0]);
    expect(existsSync(join(reg, "back/_build/.lock"))).toBe(false);
  });
});

describe("subagent roles, from one source", () => {
  it("each role carries its guide without the command frontmatter and adapts it to one task", () => {
    expect(guideBody(STUDY_GUIDE)).not.toMatch(/^---|\$ARGUMENTS/);
    const study = role("study")!, features = role("flowbrain-features")!, specs = role("flowbrain_specs")!;
    expect(study.prompt).toContain(guideBody(STUDY_GUIDE));
    expect(features.prompt).toContain(guideBody(FEATURES_GUIDE));
    expect(specs.prompt).toContain(guideBody(SPECS_GUIDE));
    expect(study.prompt).toMatch(/ONE repo[\s\S]*flowbrain profile test --brain <brain> --repo <repo-id>[\s\S]*repos\/<repo-id>\/checks\.yaml[\s\S]*at most 15 lines/);
    expect(study.prompt).toMatch(/Never write the index/);
    expect(features.prompt).toMatch(/ONE brain[\s\S]*Never\s+run `brains apply`/);
    expect(specs.prompt).toMatch(/waits its turn/);
  });

  it("Claude Code: Opus with medium effort; OpenCode: mode subagent with the coordinator's model; Codex: TOML with medium reasoning", () => {
    const r = ROLES[0]!;
    const claude = renderClaude(r);
    expect(claude).toMatch(/^---\nname: flowbrain-study\ndescription: "[^"\n]+"\nmodel: opus\neffort: medium\n---\n\n/);
    const oc = renderOpenCode(r);
    expect(oc).toMatch(/^---\ndescription: "[^"\n]+"\nmode: subagent\n---\n\n/);
    expect(oc).not.toMatch(/^model:/m);
    const codex = renderCodex(r);
    expect(codex).toMatch(/^name = "flowbrain_study"\ndescription = "[^"\n]+"\nmodel_reasoning_effort = "medium"\ndeveloper_instructions = '''\n/);
    expect(codex.trimEnd().endsWith("'''")).toBe(true);
    expect(codex.slice(codex.indexOf("'''") + 3, codex.lastIndexOf("'''"))).not.toContain("'''");
    // Text with ''' goes as a basic string, escaped.
    expect(tomlMultiline(`a ''' b\\c """`)).toBe(`"""\na ''' b\\\\c ""\\""""`);
  });

  it("setup installs them for each agent present and uninstall removes them", async () => {
    const home = join(dir, "home");
    const settings = join(home, ".claude/settings.json");
    const codex = join(home, ".codex"), xdg = join(home, ".config");
    await mkdir(codex, { recursive: true });
    await mkdir(join(xdg, "opencode"), { recursive: true });
    await mkdir(dirname(settings), { recursive: true });
    const env = { FLOWBRAIN_COMMAND: "flowbrain", PATH: join(dir, "bin"), CODEX_HOME: codex, XDG_CONFIG_HOME: xdg };
    const r = await execute(["setup", "--settings", settings, "--bin", join(dir, "bin")], env, dir);
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/\/flowbrain-analyze command/);
    expect(r.stdout).toMatch(/Analysis subagents[^\n]*Claude Code[\s\S]*Codex[\s\S]*OpenCode/);
    expect((await readdir(join(home, ".claude/agents"))).sort()).toEqual(["flowbrain-features.md", "flowbrain-specs.md", "flowbrain-study.md"]);
    expect((await readdir(join(codex, "agents"))).sort()).toEqual(["flowbrain-features.toml", "flowbrain-specs.toml", "flowbrain-study.toml"]);
    expect((await readdir(join(xdg, "opencode/agents"))).sort()).toEqual(["flowbrain-features.md", "flowbrain-specs.md", "flowbrain-study.md"]);
    expect(await readFile(join(home, ".claude/commands/flowbrain-analyze.md"), "utf8")).toBe(COORDINATOR_GUIDE);
    const u = await execute(["uninstall", "--settings", settings], env, dir);
    expect(u.code).toBe(0);
    expect(await readdir(join(home, ".claude/agents"))).toEqual([]);
    expect(await readdir(join(codex, "agents"))).toEqual([]);
    expect(existsSync(join(home, ".claude/commands/flowbrain-analyze.md"))).toBe(false);
  });

  it("with its own --settings and no variables, setup does not touch the person's Codex or OpenCode", async () => {
    const settings = join(dir, "only-claude/settings.json");
    await mkdir(dirname(settings), { recursive: true });
    const r = await execute(["setup", "--settings", settings, "--bin", join(dir, "bin")], { FLOWBRAIN_COMMAND: "flowbrain", PATH: join(dir, "bin") }, dir);
    expect(r.stdout).not.toMatch(/for Codex|for OpenCode/);
  });
});
