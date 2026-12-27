import { chmod, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findCoverageFile, planTests, runTests, type TestPlan } from "../../src/changes/tests-run.js";

/**
 * A project with a fake `vitest` in node_modules/.bin: a node script that writes the JSON and the lcov the real one would,
 * and behaves as `FAKE_MODE` says. So the plan, the run and the reading of what it left are tested with no real runner.
 */

const FAKE = `#!/usr/bin/env node
const fs = require("fs");
const path = require("path");
const args = process.argv.slice(2);
const arg = (p) => (args.find((a) => a.startsWith(p)) || "").slice(p.length);
const mode = process.env.FAKE_MODE || "ok";
const root = process.cwd();
if (process.env.FAKE_PID) fs.writeFileSync(process.env.FAKE_PID, String(process.pid));
if (mode === "hang") { console.log("\\u001b[31mstarted\\u001b[0m"); setInterval(() => {}, 1000); return; }
if (mode === "crash") { console.error("SyntaxError: boom"); process.exit(2); }
const files = args.filter((a) => !a.startsWith("-") && a !== "run");
const failing = mode === "fail";
const json = {
  testResults: files.map((f, i) => ({
    name: path.join(root, f),
    status: failing && i === 0 ? "failed" : "passed",
    assertionResults: [
      { fullName: f + " adds", title: "adds", status: "passed", failureMessages: [] },
      { fullName: f + " subtracts", title: "subtracts", status: failing && i === 0 ? "failed" : "passed", failureMessages: failing && i === 0 ? ["\\u001b[31mexpected 1 to be 2\\u001b[0m"] : [] },
      { fullName: f + " later", title: "later", status: "pending", failureMessages: [] },
    ],
  })),
};
if (mode === "missing") json.testResults.forEach((t, i) => { t.assertionResults = []; t.status = "failed"; t.message = ['Failed to resolve import "@acme/design/ui" from "src/a.ts". Does the file exist?', "There was an error when mocking a module.", "Cannot find module './gone' from '" + process.cwd() + "/src/c.test.ts'"][i]; });
fs.writeFileSync(arg("--outputFile="), JSON.stringify(json));
const dir = arg("--coverage.reportsDirectory=");
if (dir && mode !== "nocoverage") { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "lcov.info"), "SF:src/a.ts\\nDA:1,1\\nend_of_record\\n"); }
console.log("x".repeat(20000));
console.log("tail-marker");
process.exit(mode === "threshold" ? 1 : failing ? 1 : 0);
`;

let dir: string;
let n = 0;
const out = () => join(dir, `out-${++n}`);
const w = async (rel: string, text: string, mode?: number) => {
  await mkdir(dirname(join(dir, rel)), { recursive: true });
  await writeFile(join(dir, rel), text);
  if (mode) await chmod(join(dir, rel), mode);
};
const plan = async (tests: string[], extra: Partial<Parameters<typeof planTests>[2]> = {}, folder = dir): Promise<TestPlan> => {
  const p = await planTests(folder, tests, { out: out(), ...extra });
  if ("why" in p) throw new Error(p.why);
  return p;
};

const posix = process.platform !== "win32";
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "fb-tests-run-"));
  await w("package.json", JSON.stringify({ name: "p", devDependencies: { vitest: "^3.0.0" } }));
  await w("node_modules/.bin/vitest", FAKE, 0o755);
  await w("node_modules/vitest/package.json", JSON.stringify({ name: "vitest", version: "3.9.1" }));
  await w("node_modules/@vitest/coverage-v8/package.json", JSON.stringify({ name: "@vitest/coverage-v8", version: "3.9.1" }));
  await w("src/a.test.ts", "");
  await w("src/b.test.ts", "");
});
afterAll(() => rm(dir, { recursive: true, force: true }));

describe.skipIf(!posix)("planTests", () => {
  it("plans vitest with the files, a JSON result and a coverage report", async () => {
    const p = await plan(["src/a.test.ts", "src/b.test.ts"]);
    expect(p.kind).toBe("vitest");
    expect(p.folder).toBe(dir);
    expect(p.args.slice(0, 3)).toEqual(["run", "src/a.test.ts", "src/b.test.ts"]);
    expect(p.args).toContain("--reporter=json");
    expect(p.args).toContain("--coverage.enabled");
    expect(p.results?.format).toBe("jest");
    expect(p.coverage).toMatch(/coverage[\\/]lcov\.info$/);
    expect(p.command).toContain("vitest run src/a.test.ts src/b.test.ts");
  });

  it("without a coverage provider it says which package is missing, with the major of vitest", async () => {
    const d = await mkdtemp(join(tmpdir(), "fb-tests-nocov-"));
    try {
      await mkdir(join(d, "node_modules/.bin"), { recursive: true });
      await mkdir(join(d, "node_modules/vitest"), { recursive: true });
      await writeFile(join(d, "node_modules/.bin/vitest"), "#!/usr/bin/env node\n", { mode: 0o755 });
      await writeFile(join(d, "node_modules/vitest/package.json"), JSON.stringify({ name: "vitest", version: "2.4.0" }));
      await writeFile(join(d, "package.json"), JSON.stringify({ devDependencies: { vitest: "2" } }));
      const p = await plan(["a.test.ts"], {}, d);
      expect(p.coverage).toBeNull();
      expect(p.args).not.toContain("--coverage.enabled");
      expect(p.notices.join("\n")).toContain("@vitest/coverage-v8@2");
    } finally {
      await rm(d, { recursive: true, force: true });
    }
  });

  it("never downloads: a declared runner without its binary is a reason", async () => {
    const d = await mkdtemp(join(tmpdir(), "fb-tests-nobin-"));
    try {
      await writeFile(join(d, "package.json"), JSON.stringify({ devDependencies: { jest: "29" } }));
      const p = await planTests(d, ["a.test.js"], { out: out() });
      expect(p).toHaveProperty("why");
      expect((p as { why: string }).why).toContain("jest");
    } finally {
      await rm(d, { recursive: true, force: true });
    }
  });

  it("plans jest by its local binary, with the coverage flags", async () => {
    const d = await mkdtemp(join(tmpdir(), "fb-tests-jest-"));
    try {
      await mkdir(join(d, "node_modules/.bin"), { recursive: true });
      await writeFile(join(d, "node_modules/.bin/jest"), "#!/usr/bin/env node\n", { mode: 0o755 });
      await writeFile(join(d, "package.json"), JSON.stringify({ devDependencies: { jest: "29" } }));
      const p = await plan(["a.test.js"], {}, d);
      expect(p.kind).toBe("jest");
      expect(p.args).toEqual(expect.arrayContaining(["--json", "--coverage", "--coverageReporters=lcov", "--runTestsByPath", "a.test.js"]));
    } finally {
      await rm(d, { recursive: true, force: true });
    }
  });

  it("a monorepo: uses the package that has most files and names the ones left out", async () => {
    const d = await mkdtemp(join(tmpdir(), "fb-tests-mono-"));
    try {
      await mkdir(join(d, "node_modules/.bin"), { recursive: true });
      await writeFile(join(d, "node_modules/.bin/vitest"), "#!/usr/bin/env node\n", { mode: 0o755 });
      await writeFile(join(d, "node_modules/.bin/jest"), "#!/usr/bin/env node\n", { mode: 0o755 });
      await mkdir(join(d, "packages/web/src"), { recursive: true });
      await mkdir(join(d, "packages/api/src"), { recursive: true });
      await writeFile(join(d, "packages/web/package.json"), JSON.stringify({ devDependencies: { vitest: "3" } }));
      await writeFile(join(d, "packages/api/package.json"), JSON.stringify({ devDependencies: { jest: "29" } }));
      const p = await plan(["packages/web/src/a.test.ts", "packages/web/src/b.test.ts", "packages/api/src/c.test.js", "README.md"], {}, d);
      expect(p.kind).toBe("vitest");
      expect(p.folder).toBe(join(d, "packages/web"));
      expect(p.args.slice(0, 3)).toEqual(["run", "src/a.test.ts", "src/b.test.ts"]);
      const notes = p.notices.join("\n");
      expect(notes).toContain("packages/api/src/c.test.js");
      expect(notes).toContain("README.md");
      expect(p.tests).toEqual(["packages/web/src/a.test.ts", "packages/web/src/b.test.ts"]);
    } finally {
      await rm(d, { recursive: true, force: true });
    }
  });

  it("a custom command wins: split with no shell, {files} replaced, report paths relative to the folder", async () => {
    const p = await plan(["src/a.test.ts", "src/b.test.ts"], { custom: { run: `node 'my runner.js' --only {files} --x "a b"`, coverage: "cov/lcov.info", results: "junit.xml" } });
    expect(p.kind).toBe("custom");
    expect(p.program).toBe("node");
    expect(p.args).toEqual(["my runner.js", "--only", "src/a.test.ts", "src/b.test.ts", "--x", "a b"]);
    expect(p.results).toEqual({ file: join(dir, "junit.xml"), format: "junit" });
    expect(p.coverage).toBe(join(dir, "cov/lcov.info"));
  });

  it("no runner recognized is a reason, not an error", async () => {
    const d = await mkdtemp(join(tmpdir(), "fb-tests-none-"));
    try {
      expect(await planTests(d, ["x.test.ts"], { out: out() })).toHaveProperty("why");
      expect(await planTests(d, [], { out: out() })).toHaveProperty("why");
    } finally {
      await rm(d, { recursive: true, force: true });
    }
  });
});

describe.skipIf(!posix)("runTests", () => {
  const withMode = async <T>(mode: string, f: () => Promise<T>, extra: Record<string, string> = {}): Promise<T> => {
    const before = { ...process.env };
    process.env["FAKE_MODE"] = mode;
    Object.assign(process.env, extra);
    try {
      return await f();
    } finally {
      for (const k of ["FAKE_MODE", ...Object.keys(extra)]) if (before[k] === undefined) delete process.env[k];
    }
  };

  it("reads the results by file, counts them and leaves the coverage report", async () => {
    const p = await plan(["src/a.test.ts", "src/b.test.ts"]);
    const r = await withMode("ok", () => runTests(p).done);
    expect(r.state.status).toBe("done");
    expect(r.state).toMatchObject({ passed: 4, failed: 0, skipped: 2, command: p.command, folder: dir });
    expect([...r.results!.keys()]).toEqual(["src/a.test.ts", "src/b.test.ts"]);
    expect(r.results!.get("src/a.test.ts")![2]).toMatchObject({ name: "src/a.test.ts later", result: "skipped" });
    expect(r.coverageFile).toBe(p.coverage);
    expect(await readFile(r.coverageFile!, "utf8")).toContain("SF:src/a.ts");
  });

  it("failed tests are a finished run, with the error and no color codes", async () => {
    const p = await plan(["src/a.test.ts"]);
    const r = await withMode("fail", () => runTests(p).done);
    expect(r.state.status).toBe("done");
    expect(r.state.failed).toBe(1);
    const bad = r.results!.get("src/a.test.ts")!.find((t) => t.result === "failed")!;
    expect(bad.error).toBe("expected 1 to be 2");
    expect(r.state.output).toContain("tail-marker");
  });

  it("a file that falls on a package the project declares could not run: it is not a failure", async () => {
    await w("package.json", JSON.stringify({ name: "p", devDependencies: { vitest: "^3.0.0", "@acme/design": "workspace:*" } }));
    await w("src/b.test.ts", 'vi.mock("@acme/design/ui", async (o) => ({ ...(await o()) }));');
    try {
      const r = await withMode("missing", async () => runTests(await plan(["src/a.test.ts", "src/b.test.ts", "src/c.test.ts"])).done);
      expect(r.state).toMatchObject({ status: "done", failed: 1, blocked: { files: 2, packages: ["@acme/design"] } });
      expect([...r.results!].map(([f, xs]) => [f, xs[0]!.result, xs[0]!.blocked])).toEqual([["src/a.test.ts", "blocked", "@acme/design"], ["src/b.test.ts", "blocked", "@acme/design"], ["src/c.test.ts", "failed", undefined]]);
      // The folder where it ran is not part of the error.
      expect(r.results!.get("src/c.test.ts")![0]!.error).toBe("Cannot find module './gone' from 'src/c.test.ts'");
    } finally {
      await w("package.json", JSON.stringify({ name: "p", devDependencies: { vitest: "^3.0.0" } }));
      await w("src/b.test.ts", "");
    }
  });

  it("a project coverage threshold (exit code 1 with every test green) is not a failure of the tests", async () => {
    const p = await plan(["src/a.test.ts"]);
    const r = await withMode("threshold", () => runTests(p).done);
    expect(r.state.status).toBe("done");
    expect(r.state.failed).toBe(0);
    expect(r.coverageFile).toBe(p.coverage);
  });

  it("no coverage report: the file is null and it says why", async () => {
    const p = await plan(["src/a.test.ts"]);
    const r = await withMode("nocoverage", () => runTests(p).done);
    expect(r.state.status).toBe("done");
    expect(r.coverageFile).toBeNull();
    expect(r.coverageWhy).toContain("no coverage report");
  });

  it("a runner that dies without results is a failed run with the tail of its output", async () => {
    const p = await plan(["src/a.test.ts"]);
    const r = await withMode("crash", () => runTests(p).done);
    expect(r.state.status).toBe("failed");
    expect(r.state.why).toContain("exit code 2");
    expect(r.state.output).toContain("SyntaxError: boom");
    expect(r.results).toBeNull();
  });

  it("keeps only the last 8 KB of the output, with no ANSI codes", async () => {
    const p = await plan(["src/a.test.ts"]);
    const seen: string[] = [];
    const r = await withMode("ok", () => runTests(p, { onOutput: (t) => seen.push(t) }).done);
    expect(seen.length).toBeGreaterThan(0);
    expect(r.state.status).toBe("done");
    const r2 = await withMode("fail", () => runTests(p).done);
    expect(r2.state.output!.length).toBeLessThanOrEqual(8192);
    expect(r2.state.output).not.toContain("\u001b");
  });

  it("cancel stops the process and ends the run", async () => {
    const pidFile = join(dir, "pid-cancel");
    const p = await plan(["src/a.test.ts"]);
    await withMode(
      "hang",
      async () => {
        const run = runTests(p);
        for (let i = 0; i < 100 && !existsSync(pidFile); i++) await new Promise((ok) => setTimeout(ok, 50));
        run.cancel();
        const r = await run.done;
        expect(r.state.status).toBe("failed");
        expect(r.state.why).toContain("cancelled");
        const pid = Number(await readFile(pidFile, "utf8"));
        await new Promise((ok) => setTimeout(ok, 200));
        expect(() => process.kill(pid, 0)).toThrow();
      },
      { FAKE_PID: pidFile },
    );
  });

  it("the time limit stops it and says so", async () => {
    const p = await plan(["src/a.test.ts"]);
    const r = await withMode("hang", () => runTests(p, { timeoutMs: 400 }).done);
    expect(r.state.status).toBe("failed");
    expect(r.state.why).toContain("did not finish");
    expect(r.state.output).toContain("started");
  });

  it("a program that does not exist never throws", async () => {
    const p = await plan(["src/a.test.ts"]);
    const r = await runTests({ ...p, program: join(dir, "nope"), results: null }).done;
    expect(r.state.status).toBe("failed");
    expect(r.state.why).toContain("could not start");
  });

  it("custom: reads a JUnit XML the command left, with files relative to the repo", async () => {
    await w(
      "runner.js",
      // Running the tests never installs: in a copy, whose dependencies are links, it would write over the person's.
      `if (process.env.pnpm_config_verify_deps_before_run !== "false" || process.env.UV_NO_SYNC !== "1") process.exit(9);\nrequire("fs").writeFileSync("junit.xml", ${JSON.stringify(`<?xml version="1.0"?><testsuites><testsuite name="s" file="${dir}/tests/FooTest.php">
<testcase name="test_ok" classname="Foo" file="${dir}/tests/FooTest.php" time="0.1"/>
<testcase name="test_bad" classname="Foo" file="${dir}/tests/FooTest.php"><failure message="Failed &amp;lt; asserting" type="X">trace here</failure></testcase>
<testcase name="test_skip" classname="Foo" file="${dir}/tests/FooTest.php"><skipped/></testcase>
</testsuite><testsuite name="py">
<testcase name="test_other" classname="tests.test_bar.TestBar"><error message="boom"/></testcase>
</testsuite></testsuites>`)});`,
    );
    const p = await plan(["tests/FooTest.php", "tests/test_bar.py"], { custom: { run: "node runner.js {files}", results: "junit.xml" } });
    const r = await runTests(p).done;
    expect(r.state).toMatchObject({ status: "done", passed: 1, failed: 2, skipped: 1 });
    expect(r.results!.get("tests/FooTest.php")!.map((t) => t.result)).toEqual(["passed", "failed", "skipped"]);
    expect(r.results!.get("tests/FooTest.php")![1]!.error).toContain("trace here");
    expect(r.results!.get("tests/test_bar.py")![0]).toMatchObject({ name: "test_other", result: "failed" });
    expect(r.coverageFile).toBeNull();
    expect(r.coverageWhy).toBeTruthy();
  });

  it("go: reads the -json events and puts each test in the file that defines it", async () => {
    const events = [
      { Action: "run", Package: "p", Test: "TestA" },
      { Action: "output", Package: "p", Test: "TestA", Output: "    a_test.go:9: bad\n" },
      { Action: "fail", Package: "p", Test: "TestA" },
      { Action: "run", Package: "p", Test: "TestB" },
      { Action: "pass", Package: "p", Test: "TestB" },
      { Action: "pass", Package: "p", Test: "TestB/sub" },
      { Action: "skip", Package: "p", Test: "TestC" },
      { Action: "fail", Package: "p" },
    ];
    await w("go-events.js", `${JSON.stringify(events)}.forEach((e) => console.log(JSON.stringify(e)));\n`);
    await w("go-events.js", `${JSON.stringify(events)}.forEach((e) => console.log(JSON.stringify(e)));\n`);
    const base = await plan(["src/a.test.ts"]);
    const p: TestPlan = { ...base, kind: "go", program: "node", args: ["go-events.js"], results: { file: join(dir, "go-test.json"), format: "go" }, coverage: null, goTests: { TestA: "pkg/a_test.go", TestB: "pkg/a_test.go", TestC: "pkg/c_test.go" } };
    const r = await runTests(p).done;
    expect(r.state).toMatchObject({ status: "done", passed: 2, failed: 1, skipped: 1 });
    expect(r.results!.get("pkg/a_test.go")![0]).toMatchObject({ name: "TestA", result: "failed" });
    expect(r.results!.get("pkg/a_test.go")![0]!.error).toContain("a_test.go:9: bad");
    expect(r.results!.get("pkg/c_test.go")![0]!.result).toBe("skipped");
  });

  it("runs a real vitest over a small test of this repository", async () => {
    const repo = join(__dirname, "../../../..");
    const tmp = await mkdtemp(join(tmpdir(), "fb-tests-real-"));
    try {
      const p = await planTests(repo, ["packages/cli/test/locale.test.ts"], { out: tmp });
      if ("why" in p) throw new Error(p.why);
      expect(p.kind).toBe("vitest");
      const r = await runTests(p, { timeoutMs: 110_000 }).done;
      expect(r.state.status).toBe("done");
      expect(r.state.failed).toBe(0);
      expect(r.state.passed).toBeGreaterThan(0);
      expect([...r.results!.keys()]).toEqual(["packages/cli/test/locale.test.ts"]);
      // This repository has no coverage provider installed: the run says so instead of failing.
      if (p.coverage === null) expect(p.notices.join(" ")).toContain("@vitest/coverage-v8@");
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }, 120_000);
});

describe("findCoverageFile", () => {
  it("finds the newest report, in the root or in a package, and marks a stale one", async () => {
    const d = await mkdtemp(join(tmpdir(), "fb-cov-"));
    try {
      expect(await findCoverageFile(d, new Date())).toBeNull();
      await mkdir(join(d, "node_modules/x/coverage"), { recursive: true });
      await writeFile(join(d, "node_modules/x/coverage/lcov.info"), "ignored");
      await mkdir(join(d, "packages/web/coverage"), { recursive: true });
      await writeFile(join(d, "packages/web/coverage/lcov.info"), "SF:a\n");
      await writeFile(join(d, "coverage.out"), "mode: set\n");
      const old = new Date(Date.now() - 3 * 86_400_000);
      await utimes(join(d, "coverage.out"), old, old);
      const fresh = await findCoverageFile(d, new Date(Date.now() - 3600_000));
      expect(fresh).toMatchObject({ path: join(d, "packages/web/coverage/lcov.info"), stale: false });
      await utimes(join(d, "packages/web/coverage/lcov.info"), old, old);
      const stale = await findCoverageFile(d, new Date(Date.now() - 3600_000));
      expect(stale?.stale).toBe(true);
      expect(stale?.date.getTime()).toBeLessThan(Date.now() - 86_400_000);
    } finally {
      await rm(d, { recursive: true, force: true });
    }
  });
});
