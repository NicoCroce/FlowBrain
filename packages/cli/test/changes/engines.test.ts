import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Brain } from "@flowbrain/core";
import { approveEngine, enginesOf } from "../../src/changes/engines.js";
import { planAll, planTests, runTests, type TestPlan } from "../../src/changes/tests-run.js";
import { approveEngines, listEngines, tryEngines } from "../../src/test-engines.js";

/**
 * Engines of the profile (dec. 343). The runners of Java, C# and Ruby are small scripts that leave what Maven, Gradle, `dotnet
 * test` and RSpec leave; `node --test` is a real one FlowBrain does not recognize by itself.
 */
let dir: string, repo: string, out: string, brain: Brain;
const w = async (path: string, text: string, root = repo) => { await mkdir(dirname(join(root, path)), { recursive: true }); await writeFile(join(root, path), text); };
const profile = (tests: object[]) => w("profiles/repo-shop.yaml", JSON.stringify({ version: 1, tests }), brain.root);
const engine = (o: object = {}) => ({ id: "unit", engine: "JUnit 5 with Maven", files: "**/*Test.java", all: "node run.mjs", some: "node run.mjs {targets}", results: { format: "junit", path: "target/reports/TEST-*.xml" }, evidence: [{ file: "pom.xml", contains: "junit" }], ...o });
const load = async (approved = true) => {
  const { engines, errors } = await enginesOf(brain, "repo-shop");
  expect(errors).toEqual([]);
  if (approved) for (const x of engines) await approveEngine(x);
  return (await enginesOf(brain, "repo-shop")).engines;
};
const plan = async (files: string[], approved = true) => {
  const p = await planTests(repo, files, { out, engines: await load(approved) });
  if ("why" in p) throw new Error(p.why);
  return p as TestPlan;
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "fb-engines-"));
  repo = join(dir, "shop"); out = join(dir, "out");
  brain = { name: "shop", description: null, root: join(dir, "brain"), curated: false, repos: [{ path: repo, id: "repo-shop" }] } as unknown as Brain;
  await w("pom.xml", "<artifactId>junit-jupiter</artifactId>");
  await w("src/shop/PayTest.java", "package shop;\nclass PayTest { @Test void pays() {} }");
  await w("src/shop/CartTest.java", "package shop;\nclass CartTest { @Test void adds() {} }");
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe("running the tests with the engine of the profile", () => {
  it("Maven and Gradle: one report per class, each test in its file, and nothing of an earlier run", async () => {
    await w("run.mjs", `import { mkdirSync, writeFileSync } from "node:fs";
mkdirSync("target/reports", { recursive: true });
writeFileSync("target/reports/TEST-shop.PayTest.xml", '<testsuite name="shop.PayTest"><testcase name="pays()" classname="shop.PayTest"/><testcase name="refunds" classname="shop.PayTest$Nested"><failure message="expected 1 &lt; 2"/></testcase></testsuite>');
writeFileSync("target/reports/TEST-shop.CartTest.xml", '<testsuite name="shop.CartTest"><testcase name="adds" classname="shop.CartTest"><skipped/></testcase></testsuite>');
writeFileSync("target/args.txt", process.argv.slice(2).join(" "));`);
    await w("target/reports/TEST-shop.OldTest.xml", '<testsuite><testcase name="old" classname="shop.OldTest"/></testsuite>');
    await utimes(join(repo, "target/reports/TEST-shop.OldTest.xml"), new Date(0), new Date(0));
    await profile([engine({ target: "{class}", join: ",", some: "node run.mjs -Dtest={targets}" })]);
    const p = await plan(["src/shop/PayTest.java", "src/shop/CartTest.java"]), r = await runTests(p).done;
    expect(await readFile(join(repo, "target/args.txt"), "utf8")).toBe("-Dtest=shop.CartTest,shop.PayTest");
    expect(r.state).toMatchObject({ status: "done", passed: 1, failed: 1, skipped: 1 });
    expect(r.results!.get("src/shop/PayTest.java")).toEqual([{ name: "pays", result: "passed" }, { name: "refunds", result: "failed", error: "expected 1 < 2" }]);
    expect([...r.results!.keys()].sort()).toEqual(["src/shop/CartTest.java", "src/shop/PayTest.java"]);
    // What was in the repo stays: it is told apart by its date, not deleted.
    expect(await readFile(join(repo, "target/reports/TEST-shop.OldTest.xml"), "utf8")).toContain("old");
  });

  it("dotnet: reads the trx, left outside the repo", async () => {
    await w("Shop.Tests/PayTests.cs", "namespace Shop.Tests;\npublic class PayTests {}");
    await w("run.mjs", `import { writeFileSync } from "node:fs";
writeFileSync(process.argv[2], '<TestRun><Results><UnitTestResult testId="1" testName="Shop.Tests.PayTests.Pays" outcome="Passed" /><UnitTestResult testId="2" testName="Shop.Tests.PayTests.Refunds(amount: 1)" outcome="Failed"><Output><ErrorInfo><Message>Assert &gt; 0</Message></ErrorInfo></Output></UnitTestResult></Results><TestDefinitions><UnitTest id="1"><TestMethod className="Shop.Tests.PayTests" name="Pays" /></UnitTest><UnitTest id="2"><TestMethod className="Shop.Tests.PayTests" name="Refunds" /></UnitTest></TestDefinitions></TestRun>');`);
    await profile([engine({ engine: "xUnit", files: "**/*Tests.cs", some: undefined, all: "node run.mjs {out}/r.trx", results: { format: "trx", path: "{out}/r.trx" } })]);
    const p = await plan(["Shop.Tests/PayTests.cs"]), r = await runTests(p).done;
    expect(p.notices.join()).toContain("cannot run only some tests");
    expect(r.results!.get("Shop.Tests/PayTests.cs")).toEqual([{ name: "Pays", result: "passed" }, { name: "Refunds(amount: 1)", result: "failed", error: "Assert > 0" }]);
  });

  it("RSpec: reads its JSON from the standard output, with something printed before", async () => {
    await w("spec/pay_spec.rb", "describe 'Pay' do\nend");
    await w("run.mjs", `console.log("warning: {old}"); console.log(JSON.stringify({ version: "3.13", examples: [{ file_path: "./spec/pay_spec.rb", full_description: "Pay charges", status: "passed" }, { file_path: "./spec/pay_spec.rb", full_description: "Pay refunds", status: "pending" }] }));`);
    await profile([engine({ engine: "RSpec", files: "spec/**/*_spec.rb", results: { format: "rspec" } })]);
    const r = await runTests(await plan(["spec/pay_spec.rb"])).done;
    expect(r.results!.get("spec/pay_spec.rb")).toEqual([{ name: "Pay charges", result: "passed" }, { name: "Pay refunds", result: "skipped" }]);
  });

  it("an engine that leaves nothing to read only says whether it passed", async () => {
    await w("run.mjs", "process.exit(process.argv[2] ? 1 : 0)");
    await profile([engine({ some: undefined, results: { format: "none" } })]);
    expect(await runTests(await plan(["src/shop/PayTest.java"])).done).toMatchObject({ state: { status: "done", passed: 0, why: expect.stringContaining("leaves no result") }, results: null });
    await profile([engine({ results: { format: "none" } })]);
    expect((await runTests(await plan(["src/shop/PayTest.java"])).done).state).toMatchObject({ status: "failed", why: expect.stringContaining("did not pass") });
  });

  it("a real one that FlowBrain does not recognize: node --test", async () => {
    await w("package.json", JSON.stringify({ type: "module", scripts: { test: "node --test" } }));
    await w("checks/pay.check.js", 'import test from "node:test"; import assert from "node:assert"; test("pays", () => {}); test("breaks", () => assert.equal(1, 2));');
    await profile([engine({ engine: "node:test", files: "checks/*.check.js", all: "node --test", some: "node --test --test-reporter=junit --test-reporter-destination={out}/r.xml {targets}", results: { format: "junit", path: "{out}/r.xml" }, evidence: [{ file: "package.json", contains: "node --test" }] })]);
    expect((await runTests(await plan(["checks/pay.check.js"])).done).state).toMatchObject({ status: "done", passed: 1, failed: 1 });
  });
});

describe("which command runs", () => {
  it("one nobody approved is said as such; what FlowBrain recognizes by itself goes before it", async () => {
    await profile([engine()]);
    expect((await plan(["src/shop/PayTest.java"], false)).engine).toMatchObject({ id: "unit", approved: false, tried: null });
    await w("package.json", JSON.stringify({ devDependencies: { vitest: "3" } }));
    await w("node_modules/.bin/vitest", ""); await w("node_modules/.bin/vitest.cmd", "");
    await w("a.test.ts", "");
    await profile([engine({ engine: "Vitest", files: "*.test.ts" })]);
    expect((await plan(["a.test.ts"], false)).kind).toBe("vitest");
    expect((await plan(["a.test.ts"], true)).engine).toMatchObject({ name: "Vitest", approved: true });
  });

  it("changing the command asks for approval again; changing its name does not", async () => {
    await profile([engine()]);
    expect((await load())[0]!.ref.approved).toBe(true);
    await profile([engine({ engine: "JUnit 6" })]);
    expect((await load(false))[0]!.ref.approved).toBe(true);
    await profile([engine({ some: "node other.mjs {targets}" })]);
    expect((await load(false))[0]!.ref.approved).toBe(false);
  });

  it("another branch may run its tests with something else: the engine is not used there, and it says why", async () => {
    await profile([engine()]);
    const engines = await load();
    await w("pom.xml", "testng");
    expect(await planTests(repo, ["src/shop/PayTest.java"], { out, engines })).toEqual({ why: expect.stringContaining('does not describe this code: pom.xml no longer says "junit"') });
  });

  it("in a monorepo each package runs with its own", async () => {
    await w("web/a.check.js", "");
    await w("profiles/repo-shop.yaml", JSON.stringify({ version: 1, tests: [engine({ folder: "src" }), engine({ id: "web", engine: "Web", folder: "web", files: "*.check.js" })] }), brain.root);
    const r = await planAll(repo, ["src/shop/PayTest.java", "web/a.check.js"], { out, engines: await load() });
    if ("why" in r) throw new Error(r.why);
    expect(r.plans.map((p) => [p.engine!.id, p.folder, p.args.at(-1)]).sort()).toEqual([["unit", join(repo, "src"), "shop/PayTest.java"], ["web", join(repo, "web"), "a.check.js"]]);
  });
});

describe("flowbrain profile tests", () => {
  it("lists them, tries one file only once approved, and remembers that it worked", async () => {
    await w("run.mjs", `import { mkdirSync, writeFileSync } from "node:fs"; mkdirSync("target/reports", { recursive: true }); writeFileSync("target/reports/TEST-x.xml", '<testsuite><testcase name="adds" classname="shop.CartTest"/></testsuite>');`);
    await profile([engine({ needs: ["Java 21"] })]);
    expect(await listEngines(brain)).toMatchObject([{ repo: "repo-shop", studied: true, engines: [{ id: "unit", approved: false, tried: null, needs: ["Java 21"], some: "node run.mjs {targets}" }] }]);
    expect(await tryEngines(brain)).toMatchObject([{ ok: false, why: expect.stringContaining("nobody approved") }]);
    expect(await tryEngines(brain, { approve: true })).toMatchObject([{ ok: true, passed: 1, failed: 0 }]);
    expect((await listEngines(brain))[0]!.engines[0]).toMatchObject({ approved: true, tried: { passed: 1 } });
    await profile([engine({ files: "**/*.nope" })]);
    expect(await tryEngines(brain)).toMatchObject([{ ok: false, why: "its `files` match no file of the repo" }]);
    expect(await approveEngines(brain, "repo-shop")).toHaveLength(1);
    await expect(listEngines(brain, "repo-x")).rejects.toThrow("has no repo repo-x");
  });
});
