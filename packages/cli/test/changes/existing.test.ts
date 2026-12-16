import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ChangeCase } from "@flowbrain/core";
import { diffReader } from "../../src/changes/diff.js";
import { reviewsOf, testsAltered, writeReviews } from "../../src/changes/existing.js";
import type { ChangeTarget } from "../../src/changes/target.js";
import type { TestResultsMap } from "../../src/changes/tests-run.js";

/** The tests that were already there, compared with real git diffs. */
let dir: string, repo: string, base: string;
const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...a], { cwd: repo, encoding: "utf8" }).trim();
const w = async (p: string, text: string) => { const f = join(repo, p); await mkdir(dirname(f), { recursive: true }); await writeFile(f, text); };
const T = (name: string, body: string[]) => [`  it('${name}', () => {`, ...body.map((l) => `    ${l}`), "  });"].join("\n");
const file = (...tests: string[]) => `describe('pay', () => {\n${tests.join("\n\n")}\n});\n`;
const charges = T("charges", ["const u = new Pay(repo);", "expect(u.run()).toBe(5);"]), refunds = T("refunds", ["const u = new Pay(repo);", "expect(u.back()).toEqual([", "  'a',", "]);"]);
const target = (): ChangeTarget => ({ id: "x", brain: "shop", brains: ["shop"], repoId: "repo-x", name: "x", clone: repo, base, head: git("rev-parse", "HEAD"), checkout: null, uncommitted: false });
/** What a change that leaves those files says. `null` deletes one. */
async function after(files: Record<string, string | null>, o: { results?: TestResultsMap; cases?: ChangeCase[] } = {}) {
  git("reset", "-q", "--hard", base);
  for (const [p, t] of Object.entries(files)) if (t === null) await rm(join(repo, p)); else await w(p, t);
  git("add", "-A"); git("commit", "-qm", "y");
  const t = target();
  return (await testsAltered(t, await diffReader.files(t), o.cases ?? [], o.results ?? null, diffReader)).altered;
}
const brief = (xs: Awaited<ReturnType<typeof after>>) => xs.map((x) => [x.level, x.what, x.name, ...(x.by ? [x.by] : [])]);
const PAY = "test/pay.test.ts";

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-existing-"));
  repo = join(dir, "repo");
  await mkdir(repo, { recursive: true });
  git("init", "-q", "-b", "main");
  await w("src/pay.ts", "export const a = 1;\n");
  await w(PAY, file(charges, refunds));
  await w("test/__snapshots__/pay.test.ts.snap", "exports[`a`] = `1`;\n");
  await w("test/fixtures/data.ts", "export const data = 1;\n");
  await w("tests/PayTest.php", "<?php\nclass PayTest extends TestCase {\n    public function testTotal() {\n        $t = total();\n        $this->assertSame(5, $t);\n    }\n}\n");
  git("add", "-A"); git("commit", "-qm", "x");
  base = git("rev-parse", "HEAD");
});
afterAll(() => rm(dir, { recursive: true, force: true }));

describe("tests that were already there and a change alters", () => {
  it("only the code of the product, a new test, a move or another format alter none", async () => {
    expect(await after({ "src/pay.ts": "export const a = 2;\n", "test/new.test.ts": file(T("new", ["expect(1).toBe(1);"])) })).toEqual([]);
    expect(await after({ [PAY]: file(charges, T("in between", ["expect(1).toBe(1);"]), refunds, T("last", ["expect(1).toBe(1);"])) })).toEqual([]);
    expect(await after({ [PAY]: file(charges, refunds).replace("toEqual([\n      'a',\n    ])", "toEqual(['a'])") })).toEqual([]);
    expect(await after({ [PAY]: file(charges), "test/back.test.ts": file(refunds) })).toEqual([]);
  });

  it("tells what it checks from how it prepares, with only its own lines", async () => {
    const [x, ...more] = await after({ [PAY]: file(charges.replace("toBe(5)", "toBe(6)"), T("other", ["expect(1).toBe(1);"]), refunds.replace("new Pay(repo)", "build()")) });
    expect(x).toMatchObject({ level: "checks", what: "edited", name: "charges", group: "pay", file: PAY, ref: "repo-x:" + PAY, brain: "shop", line: 2 });
    expect(x!.lines.filter((l) => l.k !== " ").map((l) => l.k + l.text.trim())).toEqual(["-expect(u.run()).toBe(5);", "+expect(u.run()).toBe(6);"]);
    expect(x!.lines.some((l) => l.text.includes("other") || l.text.includes("refunds"))).toBe(false);
    expect(brief(more)).toEqual([["setup", "edited", "refunds"]]);
  });

  it("an expected value alone in its line is part of what it checks", async () => {
    expect(brief(await after({ [PAY]: file(charges, refunds.replace("'a',", "'b',")) }))).toEqual([["checks", "edited", "refunds"]]);
  });

  it("one that another takes the place of, one that only changes its name and one that is gone", async () => {
    expect(brief(await after({ [PAY]: file(T("asks the bank", ["const d = build();", "expect(d.bank).toHaveBeenCalled();"]), refunds) }))).toEqual([["checks", "replaced", "charges", "asks the bank"]]);
    expect(brief(await after({ [PAY]: file(charges.replace("'charges'", "'charges once'"), refunds) }))).toEqual([["setup", "renamed", "charges", "charges once"]]);
    const gone = await after({ [PAY]: file(refunds) });
    expect(brief(gone)).toEqual([["checks", "deleted", "charges"]]);
    expect(gone[0]!.line).toBeNull();
    expect(gone[0]!.lines.every((l) => l.k === "-")).toBe(true);
    expect(brief(await after({ [PAY]: null }))).toEqual([["checks", "deleted", "charges"], ["checks", "deleted", "refunds"]]);
  });

  it("moved to another file and edited, it is compared there; snapshots and fixtures are said by their file", async () => {
    const [m] = await after({ [PAY]: file(refunds), "test/charge.test.ts": file(charges.replace("toBe(5)", "toBe(9)")) });
    expect(m).toMatchObject({ what: "edited", level: "checks", name: "charges", file: "test/charge.test.ts", line: 2 });
    expect(brief(await after({ "test/__snapshots__/pay.test.ts.snap": "exports[`a`] = `2`;\n", "test/fixtures/data.ts": "export const data = 2;\n" })).sort()).toEqual([["checks", "snapshot", null], ["setup", "support", null]]);
  });

  it("works for any language whose tests are recognized", async () => {
    const php = (await diffReader.code({ ...target(), head: base }, "tests/PayTest.php")).lines.map((l) => l.text).join("\n") + "\n";
    expect(brief(await after({ "tests/PayTest.php": php.replace("assertSame(5", "assertSame(7") }))).toEqual([["checks", "edited", "total"]]);
  });

  it("one that fails goes first, edited or not; a new one that fails is not one of them", async () => {
    const results: TestResultsMap = new Map([[PAY, [{ name: "pay charges", result: "failed", error: "expected 5" }, { name: "pay refunds", result: "failed" }, { name: "pay brand new", result: "failed" }]]]);
    const xs = await after({ [PAY]: file(charges, refunds.replace("new Pay(repo)", "build()"), T("brand new", ["expect(1).toBe(2);"])) }, { results });
    expect(brief(xs)).toEqual([["broken", "edited", "refunds"], ["broken", "same", "charges"]]);
    expect(xs[1]).toMatchObject({ error: "expected 5", line: 2 });
    expect(xs[1]!.lines.map((l) => l.k).join("")).toBe("    ");
    // What was looked at before it failed has to be looked at again.
    const before = await after({ [PAY]: file(charges, refunds.replace("new Pay(repo)", "build()")) });
    expect(before[0]!.key).not.toBe(xs[0]!.key);
  });

  it("says the rules each one verifies, also when the page already names the one in its place", async () => {
    const rule = (id: string, name: string) => ({ id, text: "Rule " + id, tests: [{ file: PAY, name }] });
    const cases = [{ id: "shop/feat-pay|a", feature: { id: "shop/feat-pay", name: "Pay" }, rules: [rule("new", "asks the bank"), rule("old", "refunds")] }] as unknown as ChangeCase[];
    const xs = await after({ [PAY]: file(T("asks the bank", ["expect(bank).toHaveBeenCalled();"]), refunds) }, { cases });
    expect(xs.map((x) => x.rules)).toEqual([[{ case: "shop/feat-pay|a", feature: { id: "shop/feat-pay", name: "Pay" }, id: "new", text: "Rule new" }]]);
  });

  it("what a person looked at is kept, and can be taken back", async () => {
    const root = join(dir, "brain");
    expect(await reviewsOf(root)).toEqual({});
    await writeReviews(root, ["a", "b"], true);
    await writeReviews(root, ["a"], false);
    expect(Object.keys(await reviewsOf(root))).toEqual(["b"]);
  });
});
