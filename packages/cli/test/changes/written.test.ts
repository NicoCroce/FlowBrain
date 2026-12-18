import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChangeFile } from "@flowbrain/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ChangeTarget } from "../../src/changes/target.js";
import { writtenRules } from "../../src/changes/written.js";

const PAGE = (rules: Array<[string, string]>) => ["---", "id: feat-players", "type: feat", "name: Players", "specs:", ...rules.flatMap(([id, text]) => [`  - id: ${id}`, `    text: "${text}"`]), "---", ""].join("\n");
const PATH = ".flowbrain/app/product/feat-players.md";
let dir: string, base: string;
const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "Ana", GIT_AUTHOR_EMAIL: "a@a", GIT_COMMITTER_NAME: "Ana", GIT_COMMITTER_EMAIL: "a@a" } }).trim();

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "flowbrain-written-"));
  await mkdir(join(dir, ".flowbrain/app/product"), { recursive: true });
  git("init", "-q");
  await writeFile(join(dir, PATH), PAGE([["kept", "Stays."], ["reworded", "Before."]]));
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  base = git("rev-parse", "HEAD");
  await writeFile(join(dir, PATH), PAGE([["kept", "Stays."], ["reworded", "After."], ["by-height", "Only players in the height range are listed."]]));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

const file: ChangeFile = { path: PATH, from: null, status: "modified", additions: 1, deletions: 1, binary: false, test: false, kind: "other" };

describe("the rules a change writes in the pages it carries", () => {
  it("tells the new ones and the rewritten ones from those that were so", async () => {
    const t = { clone: dir, base } as ChangeTarget;
    expect([...(await writtenRules(t, join(dir, ".flowbrain/app"), [file], dir))]).toEqual([["feat-players|reworded", "modified"], ["feat-players|by-height", "added"]]);
  });
  it("says nothing of a brain that does not travel with the repo", async () => {
    expect((await writtenRules({ clone: dir, base } as ChangeTarget, tmpdir(), [file], dir)).size).toBe(0);
  });
});
