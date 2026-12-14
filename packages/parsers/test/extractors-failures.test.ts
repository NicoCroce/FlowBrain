import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { extractorNotice } from "@flowbrain/core";
import { failureCause } from "../src/extractors.js";
import { approveExtractors, index, listExtractors, writeIndex } from "../src/index.js";

/**
 * An extractor that fails does not empty the graph in silence (its last good output stands in for it and the cause is kept),
 * and what several share is readable from the sandbox and covered by the approval (DECISIONS 330).
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const REPO = "repo-inventory";
const FIXTURE = join(ROOT, "fixtures/extractors/inventory.mjs");
const page = (id: string, type: string, extra: string[] = []) => ["---", `id: ${id}`, `type: ${type}`, `name: ${id}`, `summary: ${id}.`, ...extra, "---", `# ${id}`].join("\n") + "\n";
const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

async function mount() {
  const dir = await mkdtemp(join(tmpdir(), "brain-extractors-fail-"));
  dirs.push(dir);
  const repo = join(dir, "inventory"), brain = join(dir, "brain"), own = join(brain, "extractors", REPO);
  await cp(join(ROOT, "fixtures/extractors/inventory"), repo, { recursive: true });
  await mkdir(join(brain, "technology"), { recursive: true });
  await mkdir(own, { recursive: true });
  await writeFile(join(brain, "technology", `${REPO}.md`), page(REPO, "repo"));
  await writeFile(join(brain, "technology", "svc-inventory.md"), page("svc-inventory", "svc", [`lives_in: [${REPO}]`, "entry_points:", "  startup: app/main.py"]));
  const write = (name: string, text: string) => writeFile(join(own, name), text);
  const run = async (options = {}) => {
    const r = await index(repo, brain, { repo: REPO, extractors: { approve: true, ...options } });
    await writeIndex(brain, r);
    return r;
  };
  return { dir, repo, brain, own, write, run, good: await readFile(FIXTURE, "utf8") };
}
const total = (a: Record<string, number>) => Object.values(a).reduce((x, y) => x + y, 0);

describe("an extractor that fails", () => {
  it("keeps its last good output in the index, with the cause and the notice", async () => {
    const m = await mount();
    await m.write("10-x.mjs", m.good);
    await m.run();
    await m.write("10-x.mjs", 'throw new Error("boom");\n');
    const r = await m.run();
    expect(r.extractors[0]).toMatchObject({ error: "Error: boom", previous: true, rejected: 0 });
    expect(total(r.extractors[0]!.accepted)).toBe(5);
    expect(r.contracts[0]!.endpoints.map((e) => e.path)).toEqual(["/items"]);
    expect(extractorNotice({ ...r.extractors[0]!, repo: REPO })).toBe(`extractor ${REPO}/10-x.mjs failed: Error: boom; meanwhile its last good output is used`);
    // Failing again does not lose it either.
    expect((await m.run()).extractors[0]).toMatchObject({ previous: true });
  });

  it("with no earlier output says that nothing it declares is in the index", async () => {
    const m = await mount();
    await m.write("10-x.mjs", "console.log('[]');\n");
    const r = await m.run();
    expect(r.extractors[0]!.previous).toBeUndefined();
    expect(extractorNotice({ ...r.extractors[0]!, repo: REPO })).toMatch(/failed: it did not print a JSON object; nothing it declares is in the index$/);
  });

  it("a dry run shows what the extractor does now, not its earlier output", async () => {
    const m = await mount();
    await m.write("10-x.mjs", m.good);
    await m.run();
    await m.write("10-x.mjs", 'throw new Error("boom");\n');
    const r = await index(m.repo, m.brain, { repo: REPO, extractors: { approve: true, dryRun: true } });
    expect(r.extractors[0]).toMatchObject({ error: "Error: boom" });
    expect(total(r.extractors[0]!.accepted)).toBe(0);
  });

  it("a drop is measured against the baseline, and down to nothing always counts", async () => {
    const m = await mount();
    await m.write("10-x.mjs", m.good);
    const before = (await m.run()).extractors.map((e) => ({ ...e, repo: REPO }));
    await m.write("10-x.mjs", "console.log('{}');\n");
    await m.run({ baseline: before });
    // The second pass of `brains apply`: the report on disk already says 0.
    expect((await m.run({ baseline: before })).extractors[0]).toMatchObject({ before: 5, drop: true });
    expect((await m.run()).extractors[0]!.drop).toBeUndefined();
  });
});

describe("the cause of a failure is the message, not the stack", () => {
  const of = (stderr: string) => failureCause({ stderr, message: "Command failed: x" });
  it("Node, Python, Ruby and PHP", () => {
    expect(of("file:///x/10.mjs:1\nthrow new Error(\"boom\");\n      ^\n\nError: boom\n    at file:///x/10.mjs:1:7\n\nNode.js v26.13.1\n")).toBe("Error: boom");
    expect(of("node:fs:782\n  return binding.open(\n                 ^\n\nError: EPERM: operation not permitted, open '/x'\n    at Object.openSync (node:fs:782:18) {\n  code: 'EPERM',\n  path: '/x'\n}\n\nNode.js v26.13.1")).toBe("Error: EPERM: operation not permitted, open '/x'");
    expect(of('Traceback (most recent call last):\n  File "x.py", line 1, in <module>\n    import nope\nModuleNotFoundError: No module named \'nope\'\n')).toBe("ModuleNotFoundError: No module named 'nope'");
    expect(of("x.rb:1:in '<main>': boom (RuntimeError)\n\tfrom x.rb:1\n")).toBe("x.rb:1:in '<main>': boom (RuntimeError)");
    expect(of("PHP Fatal error:  Uncaught Exception: boom in /x.php:1\nStack trace:\n#0 {main}")).toMatch(/^PHP Fatal error: {2}Uncaught Exception: boom/);
    expect(failureCause({ killed: true, message: "x" })).toBe("it took more than 180 seconds");
    expect(of("")).toBe("it ended with an error and said nothing");
  });
});

describe("what the extractors of a folder share", () => {
  it("a `_` file, a subfolder and Python modules are read, also inside the sandbox", async () => {
    const m = await mount();
    await m.write("_lib.mjs", "export const extra = {};\n");
    await mkdir(join(m.own, "lib"));
    await writeFile(join(m.own, "lib/more.mjs"), "export const more = {};\n");
    await m.write("10-x.mjs", `import { extra } from "./_lib.mjs";\nimport { more } from "./lib/more.mjs";\nvoid extra; void more;\n${m.good}`);
    const r = await m.run();
    expect(r.extractors[0]!.error).toBeUndefined();
    expect(total(r.extractors[0]!.accepted)).toBe(5);
    expect((await listExtractors(m.brain))[0]!.shared).toEqual(["_lib.mjs", "lib/more.mjs"]);
  });

  it("changing one asks for approval again; without any, the hash is the one of always", async () => {
    const m = await mount();
    await m.write("10-x.mjs", m.good);
    const [alone] = await approveExtractors(m.brain);
    await m.write("_lib.mjs", "export const a = 1;\n");
    expect((await listExtractors(m.brain))[0]).toMatchObject({ approved: false, changed: true });
    await approveExtractors(m.brain);
    expect((await listExtractors(m.brain))[0]).toMatchObject({ approved: true });
    await m.write("_lib.mjs", "export const a = 2;\n");
    expect((await listExtractors(m.brain))[0]).toMatchObject({ approved: false, changed: true });
    expect((await m.run({ approve: false })).extractors[0]!.notice).toMatch(/new or changed \(it, or a file it shares\) without approval/);
    await rm(join(m.own, "_lib.mjs"));
    expect((await listExtractors(m.brain))[0]!.sha256).toBe(alone!.sha256);
    // Python's cache is not part of it: it is never read.
    await mkdir(join(m.own, "__pycache__"));
    await writeFile(join(m.own, "__pycache__/x.pyc"), "x");
    expect((await listExtractors(m.brain))[0]).toMatchObject({ sha256: alone!.sha256, shared: [] });
  });

  it.skipIf(process.platform !== "darwin" || !existsSync("/usr/bin/sandbox-exec"))("the sandbox stays closed for the rest: a link that leaves the folder, another extractor and the rest of the brain", async () => {
    const m = await mount();
    const outside = join(m.dir, "outside.txt");
    await writeFile(outside, "private");
    await symlink(outside, join(m.own, "_link.txt"));
    await m.write("_data.json", "{}");
    await m.write("20-other.mjs", "console.log('{}');\n");
    const paths = { data: join(m.own, "_data.json"), link: join(m.own, "_link.txt"), other: join(m.own, "20-other.mjs"), page: join(m.brain, "technology/svc-inventory.md") };
    await m.write("10-x.mjs", `import { readFileSync } from "node:fs";\nconst open = Object.entries(${JSON.stringify(paths)}).filter(([, p]) => { try { readFileSync(p); return true; } catch { return false; } }).map(([k]) => k);\nthrow new Error("open: " + open.join(","));\n`);
    expect((await m.run()).extractors[0]!.error).toBe("Error: open: data");
  });
});
