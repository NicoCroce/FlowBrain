import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pairedPages } from "../../src/changes/paired.js";
import type { ChangeTarget } from "../../src/changes/target.js";
import { writtenRules } from "../../src/changes/written.js";

const PAGE = (rules: string[]) => ["---", "id: feat-players", "type: feat", "name: Players", "specs:", ...rules.flatMap((id) => [`  - id: ${id}`, `    text: "Rule ${id}."`]), "---", ""].join("\n");
const PATH = ".flowbrain/web/product/feat-players.md";
let dir: string, hub: string, code: string;
const git = (...args: string[]) => execFileSync("git", args, { cwd: hub, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "Ana", GIT_AUTHOR_EMAIL: "a@a", GIT_COMMITTER_NAME: "Ana", GIT_COMMITTER_EMAIL: "a@a" } }).trim();
const put = async (path: string, text: string) => {
  await mkdir(dirname(join(hub, path)), { recursive: true });
  await writeFile(join(hub, path), text);
};
const commit = async (branch: string, files: Array<[string, string]>) => {
  git("checkout", "-q", "-b", branch, "main");
  for (const [path, text] of files) await put(path, text);
  git("add", "-A");
  git("commit", "-q", "-m", branch);
  git("checkout", "-q", "main");
};

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "flowbrain-paired-"));
  hub = join(dir, "hub");
  code = join(dir, "web");
  await mkdir(hub, { recursive: true });
  await mkdir(code, { recursive: true });
  git("init", "-q", "-b", "main");
  await put(PATH, PAGE(["list"]));
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  await commit("feat/height", [[PATH, PAGE(["list", "by-height"])]]);
  await commit("docs/weight", [[PATH, PAGE(["list", "by-weight"])], [".flowbrain/_work/weight.yaml", "feature: feat-players\nbranches:\n  - { repo: web, branch: feat/weight }\n"]]);
});
afterAll(() => rm(dir, { recursive: true, force: true }));

const rulesOn = async (branch: string) => {
  const x = await pairedPages(code, join(hub, ".flowbrain/web"), branch);
  return { branch: x.pages?.branch ?? null, rules: [...(await writtenRules({ clone: code, base: null } as ChangeTarget, join(hub, ".flowbrain/web"), [], code, x.pages))], notice: x.notice };
};

describe("the rules of a change when the brain is in another repo", () => {
  it("are those of the branch with the same name", async () => {
    expect(await rulesOn("feat/height")).toMatchObject({ branch: "feat/height", rules: [["feat-players|by-height", "added"]] });
  });
  it("are those of the branch whose work file names the branch of the code", async () => {
    expect(await rulesOn("feat/weight")).toMatchObject({ branch: "docs/weight", rules: [["feat-players|by-weight", "added"]] });
  });
  it("are said to be missing when there is no such branch", async () => {
    const x = await rulesOn("feat/other");
    expect(x).toMatchObject({ branch: null, rules: [] });
    expect(x.notice).toContain("feat/other");
  });
  it("include what is not committed with that branch checked out", async () => {
    git("checkout", "-q", "feat/height");
    await put(PATH, PAGE(["list", "by-height", "by-age"]));
    expect((await rulesOn("feat/height")).rules.map((x) => x[0])).toEqual(["feat-players|by-height", "feat-players|by-age"]);
    git("checkout", "-q", "--", ".");
    git("checkout", "-q", "main");
  });
});
