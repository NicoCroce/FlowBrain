import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Break } from "@flowbrain/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { broken, prove, stampOf, type BreakResult, type ToProve } from "../src/prove.js";

/** A runner that does run the tests: the verdicts come from the code, not from what a fake says. */
const RUNNER = `#!/usr/bin/env node
const fs = require("fs"), path = require("path"), args = process.argv.slice(2);
const testResults = args.filter((a) => !a.startsWith("-") && a !== "run").map((f) => {
  const file = path.resolve(f), all = [];
  global.it = (name, fn) => { try { fn(); all.push({ fullName: name, title: name, status: "passed", failureMessages: [] }); } catch (e) { all.push({ fullName: name, title: name, status: "failed", failureMessages: [String(e.message)] }); } };
  try { require(file); } catch (e) { return { name: file, status: "failed", message: String(e.message), assertionResults: [] }; }
  return { name: file, status: "passed", assertionResults: all };
});
fs.writeFileSync(args.find((a) => a.startsWith("--outputFile=")).slice(13), JSON.stringify({ testResults }));
`;

let dir: string, clone: string, app: string;
const w = async (path: string, text: string) => { await mkdir(dirname(join(clone, path)), { recursive: true }); await writeFile(join(clone, path), text); };
const git = (...a: string[]) => execFileSync("git", a, { cwd: clone, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "A", GIT_AUTHOR_EMAIL: "a@a", GIT_COMMITTER_NAME: "A", GIT_COMMITTER_EMAIL: "a@a" } });

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "flowbrain-prove-"));
  clone = join(dir, "shop"); app = join(clone, "packages/app");
  await mkdir(clone);
  git("init", "-q", "-b", "main");
  await w(".gitignore", "node_modules\nsecret.json\n");
  await w("packages/app/package.json", '{ "name": "app", "devDependencies": { "vitest": "3" } }');
  await w("packages/app/node_modules/.bin/vitest", RUNNER);
  await chmod(join(app, "node_modules/.bin/vitest"), 0o755);
  await w("packages/app/secret.json", '{ "company": 7 }');
  await w("packages/app/src/orders.js", 'exports.mine = (xs, c) => xs.filter((x) => x.company === c);\nexports.late = (a, b) => a > b;\n');
  await w("packages/app/src/orders.test.js", 'const { mine, late } = require("./orders"), { company } = require("../secret.json");\nit("only those of the company", () => { if (mine([{ company: 7 }, { company: 8 }], company).length !== 1) throw new Error("saw another company"); });\nit("says something of the dates", () => { late(2, 1); });\nit("is already red", () => { throw new Error("red"); });\n');
  await w("packages/app/src/other.test.js", 'it("uses a stand-in", () => {});\n');
  await w("packages/rules/package.json", '{ "name": "@shop/rules", "main": "index.js" }');
  await w("packages/rules/index.js", "exports.limit = 10;\n");
  await w("packages/app/src/limit.test.js", 'it("stops at ten", () => { if (require("@shop/rules").limit !== 10) throw new Error("other limit"); });\n');
  await mkdir(join(app, "node_modules/@shop"), { recursive: true });
  await symlink("../../../rules", join(app, "node_modules/@shop/rules"));
  git("add", "-A"); git("commit", "-q", "-m", "x");
  // Not committed yet: it is the code of the folder that is checked.
  await w("packages/app/src/orders.js", (await readFile(join(app, "src/orders.js"), "utf8")) + "exports.fresh = 1;\n");
}, 60_000);
afterAll(() => rm(dir, { recursive: true, force: true }));

const b = (file: string, find: string, replace: string): Break => ({ file: `repo-shop:packages/${file}`, find, replace, what: "x" });
const x = (key: string, test: string, cases: Array<string | null>, ...breaks: Break[]): ToProve => ({ key, brain: "shop", repo: "repo-shop", folder: clone, tests: cases.map((c) => ({ path: `packages/app/src/${test}`, case: c })), breaks });
async function check(xs: ToProve[], lanes = 2): Promise<Record<string, BreakResult[]>> {
  const out: Record<string, BreakResult[]> = {};
  await prove(xs, { dir: join(dir, "copies"), lanes, planOptions: () => ({ out: "" }), onResult: (k, r) => void (out[k] ??= []).push(r) }).done;
  return out;
}

describe.skipIf(process.platform === "win32")("whether the tests notice when a rule is broken", () => {
  it("tells the ones that notice from the ones that do not, and why it cannot say", async () => {
    const before = [git("status", "--porcelain"), await readFile(join(app, "src/orders.js"), "utf8")];
    const r = await check([
      x("company", "orders.test.js", ["only those of the company"], b("app/src/orders.js", "x.company === c", "true")),
      x("dates", "orders.test.js", ["says something of the dates"], b("app/src/orders.js", "a > b", "a < b")),
      x("mocked", "other.test.js", [null], b("app/src/orders.js", "a > b", "a < b")),
      x("syntax", "orders.test.js", ["only those of the company"], b("app/src/orders.js", "a > b", "a > (")),
      x("red", "orders.test.js", ["is already red"], b("app/src/orders.js", "a > b", "a < b")),
      x("moved", "orders.test.js", ["only those of the company"], b("app/src/orders.js", "gone", ""), b("app/src/orders.js", "exports", "")),
      x("a-test", "orders.test.js", ["only those of the company"], b("app/src/orders.test.js", "company: 8", "company: 7")),
      // The code of another package of the monorepo, that the app reaches through its dependencies.
      x("package", "limit.test.js", ["stops at ten"], b("rules/index.js", "10", "11")),
    ]);
    expect(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.map((y) => y.verdict)]))).toEqual({
      company: ["caught"], dates: ["missed"], mocked: ["not_reached"], syntax: ["unknown"], red: ["unknown"], moved: ["stale", "stale"], "a-test": ["stale"], package: ["caught"],
    });
    expect(r["company"]![0]).toMatchObject({ test: "only those of the company", error: "saw another company" });
    // The person's folder is as it was, and nothing is left behind.
    expect([git("status", "--porcelain"), await readFile(join(app, "src/orders.js"), "utf8")]).toEqual(before);
    expect(await readdir(dir)).not.toContain("copies");
  }, 60_000);

  it("a result is of the code and the tests it was checked with", async () => {
    const y = x("company", "orders.test.js", ["only those of the company"], b("app/src/orders.js", "x.company === c", "true"));
    const of = await stampOf(y, y.breaks[0]!);
    expect((await check([y]))["company"]![0]!.of).toBe(of);
    await w("packages/app/src/orders.test.js", (await readFile(join(app, "src/orders.test.js"), "utf8")) + "// more\n");
    expect(await stampOf(y, y.breaks[0]!)).not.toBe(of);
  }, 60_000);

  it("stops at once if running in the copy reaches the person's dependencies", async () => {
    await w("packages/app/src/install.test.js", 'const fs = require("fs"), at = fs.realpathSync("node_modules/.bin");\nit("installs", () => { fs.writeFileSync(at + "/other", "x"); });\n');
    await expect(check([x("installs", "install.test.js", ["installs"], b("app/src/orders.js", "a > b", "a < b"))])).rejects.toThrow(/install them again/);
    await rm(join(app, "node_modules/.bin/other")); await rm(join(app, "src/install.test.js"));
  }, 60_000);

  it("stops when it is cancelled and leaves no copy", async () => {
    const seen: string[] = [];
    const p = prove([x("company", "orders.test.js", ["only those of the company"], b("app/src/orders.js", "x.company === c", "true"))], { dir: join(dir, "copies"), planOptions: () => ({ out: "" }), onResult: (k) => void seen.push(k) });
    p.cancel();
    await p.done;
    expect(seen).toEqual([]);
    expect(await readdir(dir)).not.toContain("copies");
  });
});

it("a break is applied with the end of line of the file, and only where there is no doubt", () => {
  expect(broken("a\r\nb\r\nc", { find: "a\nb", replace: "x\ny" })).toEqual({ text: "x\r\ny\r\nc" });
  expect(broken("a a", { find: "a", replace: "b" })).toHaveProperty("why");
  expect(broken("a", { find: "a", replace: "a" })).toHaveProperty("why");
});
