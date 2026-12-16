import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { diffReader } from "../../src/changes/diff.js";
import { git } from "../../src/changes/git.js";
import type { ChangeTarget } from "../../src/changes/target.js";

let dir: string, repo: string, outside: string;
const saved = { ...process.env };
const g = (cwd: string, ...args: string[]) => git(cwd, args).then((s) => s.trim());
const target = (over: Partial<ChangeTarget>): ChangeTarget => ({ id: "t", brain: "b", brains: ["b"], repoId: null, name: "r", clone: repo, base: null, head: "", checkout: null, uncommitted: false, ...over });
let base: string, head: string;

beforeAll(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "changes-diff-")));
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@t" });
  repo = join(dir, "r");
  outside = join(dir, "outside.txt");
  await mkdir(join(repo, "src"), { recursive: true });
  await g(repo, "init", "-q", "-b", "main");
  const lines = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join("\n") + "\n";
  await writeFile(join(repo, "src/app.ts"), lines);
  await writeFile(join(repo, "src/old name.ts"), "export const a = 1;\nexport const b = 2;\nexport const c = 3;\nexport const d = 4;\n");
  await writeFile(join(repo, "src/gone.ts"), "bye\n");
  await writeFile(join(repo, "logo.bin"), Buffer.from([0, 1, 2, 3]));
  await writeFile(join(repo, "ñandú 'q'.txt"), "x\n");
  await writeFile(join(repo, "tail.txt"), "no newline at end");
  await g(repo, "add", "-A");
  await g(repo, "commit", "-q", "-m", "base");
  base = await g(repo, "rev-parse", "HEAD");

  await writeFile(join(repo, "src/app.ts"), lines.replace("line 10\n", "line 10 changed\n").replace("line 2\n", "line 2\nAKIAABCDEFGHIJKLMNOP\n"));
  await g(repo, "mv", "src/old name.ts", "src/new name.ts");
  await writeFile(join(repo, "src/new name.ts"), "export const a = 1;\nexport const b = 22;\nexport const c = 3;\nexport const d = 4;\n");
  await g(repo, "rm", "-q", "src/gone.ts");
  await writeFile(join(repo, "logo.bin"), Buffer.from([0, 1, 2, 3, 4]));
  await writeFile(join(repo, "ñandú 'q'.txt"), "x\ny\n");
  await writeFile(join(repo, "tail.txt"), "no newline at end!");
  await writeFile(join(repo, "src/app.test.ts"), "it('a', () => {});\n");
  await g(repo, "add", "-A");
  await g(repo, "commit", "-q", "-m", "change");
  head = await g(repo, "rev-parse", "HEAD");
});
afterAll(async () => {
  Object.assign(process.env, saved);
  await rm(dir, { recursive: true, force: true });
});

describe("diffReader on commits", () => {
  it("lists files sorted by path with status, counts, binary and test flags", async () => {
    const files = await diffReader.files(target({ base, head }));
    expect(files.map((f) => f.path)).toEqual(["logo.bin", "src/app.test.ts", "src/app.ts", "src/gone.ts", "src/new name.ts", "tail.txt", "ñandú 'q'.txt"]);
    const f = (p: string) => files.find((x) => x.path === p)!;
    expect(f("logo.bin")).toMatchObject({ status: "modified", binary: true, additions: 0, deletions: 0 });
    expect(f("src/gone.ts")).toMatchObject({ status: "deleted", additions: 0, deletions: 1 });
    expect(f("src/new name.ts")).toMatchObject({ status: "renamed", from: "src/old name.ts", additions: 1, deletions: 1 });
    expect(f("src/app.test.ts")).toMatchObject({ status: "added", test: true, additions: 1 });
    expect(f("src/app.ts")).toMatchObject({ status: "modified", test: false, from: null, additions: 2, deletions: 1 });
    expect(f("ñandú 'q'.txt")).toMatchObject({ status: "modified", additions: 1 });
  });

  it("file(): hunks with numbers, heading, 3 lines of context and secrets masked", async () => {
    const d = await diffReader.file(target({ base, head }), "src/app.ts", false);
    expect(d.full).toBe(false);
    expect(d.lines.filter((l) => l.k === "@")).toHaveLength(2);
    const plus = d.lines.filter((l) => l.k === "+");
    expect(plus.map((l) => l.text)).toContain("line 10 changed");
    expect(plus.some((l) => l.text.includes("AKIAABCDEFGHIJKLMNOP"))).toBe(false);
    const changed = d.lines.find((l) => l.text === "line 10 changed")!;
    expect(changed).toMatchObject({ k: "+", o: null, n: 11 });
    expect(d.lines.find((l) => l.k === "-")).toMatchObject({ o: 10, n: null, text: "line 10" });
    const ctx = d.lines.find((l) => l.k === " ")!;
    expect(ctx.o).not.toBeNull();
    expect(ctx.n).not.toBeNull();
    expect(d.lines.filter((l) => l.k === " ").length).toBeLessThan(20);
  });

  it("file() with full returns the whole file", async () => {
    const d = await diffReader.file(target({ base, head }), "src/app.ts", true);
    expect(d.full).toBe(true);
    expect(d.lines.filter((l) => l.k === "@")).toHaveLength(1);
    expect(d.lines.filter((l) => l.k !== "@" && l.k !== "+").length).toBe(20);
    expect(d.lines.at(-1)).toMatchObject({ k: " ", o: 20, n: 21 });
  });

  it("rename, delete, binary and the no-newline marker", async () => {
    const t = target({ base, head });
    const r = await diffReader.file(t, "src/new name.ts", false);
    expect(r.lines.filter((l) => l.k === "+" || l.k === "-").map((l) => l.text)).toEqual(["export const b = 2;", "export const b = 22;"]);
    const del = await diffReader.file(t, "src/gone.ts", false);
    expect(del.lines.map((l) => [l.k, l.o, l.n, l.text])).toEqual([["@", null, null, ""], ["-", 1, null, "bye"]]);
    const bin = await diffReader.file(t, "logo.bin", false);
    expect(bin).toMatchObject({ lines: [], reason: "binary" });
    const tail = await diffReader.file(t, "tail.txt", false);
    expect(tail.lines.map((l) => l.text)).toEqual(["", "no newline at end", "no newline at end!"]);
    const accents = await diffReader.file(t, "ñandú 'q'.txt", false);
    expect(accents.lines.some((l) => l.text === "y")).toBe(true);
  });

  it("file() refuses a path that is not in the change", async () => {
    await expect(diffReader.file(target({ base, head }), "README.md", false)).rejects.toThrow(/not part of this change/);
    await expect(diffReader.file(target({ base, head }), "../outside.txt", false)).rejects.toThrow();
  });

  it("code(): a file whole, whether the change touches it or not, with secrets masked", async () => {
    const t = target({ base, head });
    const a = await diffReader.code(t, "src/app.ts");
    expect(a).toMatchObject({ changed: true });
    expect(a.lines.some((l) => l.k === "@")).toBe(false);
    expect(a.lines.filter((l) => l.n !== null)).toHaveLength(21);
    expect(a.lines.filter((l) => l.k === "-").map((l) => l.text)).toEqual(["line 10"]);
    expect(JSON.stringify(a)).not.toContain("AKIAABCDEFGHIJKLMNOP");
    const same = await diffReader.code(target({ base: head, head }), "src/app.ts");
    expect(same.changed).toBe(false);
    expect(same.lines.every((l) => l.k === " " && l.o === l.n)).toBe(true);
    expect(await diffReader.code(t, "src/gone.ts")).toMatchObject({ lines: [], reason: "the change deletes this file" });
    expect(await diffReader.code(t, "nope.ts")).toMatchObject({ lines: [], reason: "the file could not be read" });
  });

  it("raw(): -U0 with a/ b/ prefixes", async () => {
    const raw = await diffReader.raw(target({ base, head }));
    expect(raw).toContain("diff --git a/src/app.ts b/src/app.ts");
    expect(raw).toContain("@@ -10 +11 @@");
    expect(raw).not.toMatch(/^ line/m);
  });

  it("with no base the whole head is added", async () => {
    const files = await diffReader.files(target({ base: null, head: base }));
    expect(files.every((f) => f.status === "added")).toBe(true);
  });
});

describe("diffReader on uncommitted work", () => {
  it("includes tracked changes and new files that are not ignored, and nothing that is ignored", async () => {
    await writeFile(join(repo, ".gitignore"), "ignored.log\n");
    await writeFile(join(repo, "ignored.log"), "x\n");
    await writeFile(join(repo, "src/app.ts"), "brand new content\nsecond\n");
    await writeFile(join(repo, "fresh file.ts"), "const a = 1;\nconst b = 2;\n");
    await writeFile(join(repo, "image.png"), Buffer.from([0x89, 0x50, 0, 0x47]));
    await writeFile(outside, "secret outside\n");
    await symlink(outside, join(repo, "link.txt"));
    const t = target({ base, head, checkout: repo, uncommitted: true });
    const files = await diffReader.files(t);
    const f = (p: string) => files.find((x) => x.path === p)!;
    expect(files.some((x) => x.path === "ignored.log")).toBe(false);
    expect(f("fresh file.ts")).toMatchObject({ status: "added", additions: 2, binary: false });
    expect(f("image.png")).toMatchObject({ status: "added", binary: true });
    // The disk wins over the commit for tracked files.
    expect(f("src/app.ts")).toMatchObject({ status: "modified" });
    const d = await diffReader.file(t, "fresh file.ts", false);
    expect(d.lines.map((l) => [l.k, l.n, l.text])).toEqual([["@", null, ""], ["+", 1, "const a = 1;"], ["+", 2, "const b = 2;"]]);
    expect(await diffReader.file(t, "image.png", false)).toMatchObject({ lines: [], reason: "binary" });
    // A link shows where it points, never what is behind it.
    const link = await diffReader.file(t, "link.txt", false);
    expect(link.lines.map((l) => l.text)).toEqual(["", outside]);
    expect(link.lines.some((l) => l.text.includes("secret outside"))).toBe(false);
    const raw = await diffReader.raw(t);
    expect(raw).toContain("diff --git a/fresh file.ts b/fresh file.ts");
    expect(raw).toContain("+const a = 1;");
    expect(raw).not.toContain("image.png");
    // Without `uncommitted` the disk is not read.
    expect((await diffReader.files(target({ base, head, checkout: repo, uncommitted: false }))).some((x) => x.path === "fresh file.ts")).toBe(false);
  });
});
