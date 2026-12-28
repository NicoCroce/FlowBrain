import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execute } from "../src/main.js";
import { rulesToReview, SEEN_FILE } from "../src/rules-review.js";

let dir: string, brain: string;
const w = async (path: string, text: string) => { await mkdir(dirname(join(dir, path)), { recursive: true }); await writeFile(join(dir, path), text); };
const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: join(dir, "api"), encoding: "utf8" });
const save = () => { git("add", "-A"); git("commit", "-qm", "x"); };
const run = async (...args: string[]) => { const r = await execute([...args, "--root", join(dir, ".flowbrain")], {}, dir); expect(r.code, r.stderr).toBe(0); };
const CODE = ["export class Pay {", "  charge(total: number) {", "    if (total < 0) {", "      throw new Error('negative');", "    }", "    return total;", "  }", "", "  refund(total: number) {", "    return -total;", "  }", "}", ""];
const rule = (id: string, files: string[], text = id) => [`  - id: ${id}`, `    text: "${text}"`, "    type: business", `    files: [${files.map((f) => `"repo-api:src/${f}"`).join(", ")}]`, "    tests: []", "    status: proposed"];
const page = (...rules: string[][]) => w(".flowbrain/api/product/feat-pay.md", ["---", "id: feat-pay", "type: feat", "name: Pay", "summary: Pays.", "code:", "  - repo-api:src/pay.ts", "specs:", ...rules.flat(), "---", "# Pay", ""].join("\n"));
const NEGATIVE = rule("negative", ["pay.ts#L4"]), REFUND = rule("refund", ["pay.ts#L9"]), WHOLE = rule("whole", ["pay.ts"]);
const code = (f: (lines: string[]) => string[]) => w("api/src/pay.ts", f([...CODE]).join("\n"));
const left = async (still?: string[]) => (await rulesToReview(brain, new Set(still))).map((x) => x.rule);

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "flowbrain-look-"));
  brain = join(dir, ".flowbrain/api");
  await w("api/package.json", '{ "name": "api" }'); await code((x) => x);
  await w(".flowbrain/flowbrain.yaml", "version: 1\nbrains:\n  - name: api\n    repos: [{ path: ../api, id: repo-api }]\n");
  git("init", "-q"); save();
  await run("brains", "apply");
  await page(NEGATIVE, REFUND, WHOLE);
  await run("compile", "--brain", "api");
}, 60_000);
afterEach(() => rm(dir, { recursive: true, force: true }));

describe("the rules whose code changed since they were written (dec. 437)", () => {
  it("only those of the function that changed, and the ones that cite the whole file; reindexing does not clear them", async () => {
    expect(await left()).toEqual([]);
    await code((x) => { x[2] = "    if (total <= 0) {"; return x; });
    expect(await left()).toEqual(["negative", "whole"]);
    await run("brains", "apply");
    expect(await left()).toEqual(["negative", "whole"]);
    // As it was: there is nothing to look at.
    await code((x) => x);
    expect(await left()).toEqual([]);
  }, 60_000);

  it("code that only moves, or that a formatter rewrites, changes no rule", async () => {
    await left();
    await code((x) => ["// one", "// two", "// three", ...x]);
    expect(await left()).toEqual(["whole"]);
    await code((x) => { x[1] = "  charge(total: number)   {"; x.splice(2, 3, "    if (", "      total < 0", "    ) {", "      throw new Error(", "        'negative',", "      );", "    }"); return x; });
    expect(await left()).toEqual([]);
  }, 60_000);

  it("stops being to review when a person says it holds or it is written again, and starts from there", async () => {
    await left();
    await code((x) => ["// moved", ...x.map((l) => l.replace("return -total", "return 0 - total").replace("total < 0", "total <= 0"))]);
    expect(await left()).toEqual(["negative", "refund", "whole"]);
    expect(await left(["feat-pay|refund"])).toEqual(["negative", "whole"]);
    await page(rule("negative", ["pay.ts#L5"], "Zero is not charged either."), REFUND, WHOLE);
    await run("compile", "--brain", "api");
    expect(await left()).toEqual(["whole"]);
    // The page still says the old line of refund: it is found by its first line.
    await code((x) => x.map((l) => l.replace("return -total", "return total * -1").replace("total < 0", "total <= 0")));
    expect(await left()).toEqual(["refund", "whole"]);
  }, 60_000);

  it("the first time, what changed after the index counts; a rule that arrives later is taken with its code", async () => {
    await rm(join(brain, "_build", SEEN_FILE), { force: true });
    await code((x) => { x[9] = "    return 0;"; return x; });
    // Indexing is what would lose how it was: it is kept before.
    await run("brains", "apply");
    expect(await left()).toEqual(["refund", "whole"]);
    await page(NEGATIVE, REFUND, WHOLE, rule("late", ["pay.ts#L10"]));
    await run("compile", "--brain", "api");
    expect(await left()).toEqual(["refund", "whole"]);
  }, 60_000);

  it("a change at the start of a long function counts for a rule that cites its end", async () => {
    const long = (first: string) => w("api/src/long.ts", ["export class Long {", "  async run({", "    input,", "  }: { input: number }): Promise<number> {", `    ${first}`, ...Array.from({ length: 90 }, (_, i) => `    const a${i} = input + ${i};`), "    try {", "      return a1;", "    } catch {", "      return 0;", "    }", "  }", "}", ""].join("\n"));
    await long("");
    await page(rule("end", ["long.ts#L97"]));
    await run("compile", "--brain", "api");
    expect(await left()).toEqual([]);
    await long("await this.assertAdmin();");
    expect(await left()).toEqual(["end"]);
  }, 60_000);

  it("a deleted file is said, and asking without changes writes nothing", async () => {
    await left();
    const file = join(brain, "_build", SEEN_FILE), before = await stat(file);
    await left();
    expect((await stat(file)).mtimeMs).toBe(before.mtimeMs);
    expect(await readFile(file, "utf8")).not.toContain("negative'");
    await rm(join(dir, "api/src/pay.ts"));
    expect((await rulesToReview(brain))[0]!.files).toEqual([{ ref: "repo-api:src/pay.ts#L4", gone: true }]);
  }, 60_000);
});
