import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadContext, readRegistry, walk } from "@flowbrain/core";
import { bring, readElsewhere } from "../src/elsewhere.js";
import { execute } from "../src/main.js";

/** `app`: the folder FlowBrain reads. `other`: another clone, whose pushes are the news. */
let dir: string, app: string, other: string, reg: string;
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8" }).trim();
const w = async (root: string, path: string, text: string) => { await mkdir(dirname(join(root, path)), { recursive: true }); await writeFile(join(root, path), text); };
const save = (cwd: string, m = "x") => { git(cwd, "add", "-A"); git(cwd, "commit", "-qm", m); };
const push = async (path: string, text: string) => { await w(other, path, text); save(other); git(other, "push", "-q", "origin", "main"); };
const read = async (how: "ask" | "now" | "never" = "now") => readElsewhere(await readRegistry(reg), how);

beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "flowbrain-else-")));
  const origin = join(dir, "origin.git");
  app = join(dir, "app"); other = join(dir, "other"); reg = join(app, ".flowbrain");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  execFileSync("git", ["clone", "-q", origin, app], { stdio: "ignore" });
  for (const [k, v] of [["user.name", "t"], ["user.email", "t@example.com"]]) git(app, "config", k!, v!);
  git(app, "checkout", "-q", "-B", "main");
  await w(app, "server/package.json", '{ "name": "server", "dependencies": { "express": "4" } }');
  await w(app, "server/src/main.ts", 'import { Router } from "express";\nexport const router = Router();\nrouter.get("/orders", function orders(_q, res) { res.json([]); });\n');
  await w(app, ".gitignore", ".flowbrain/\n");
  await w(app, ".flowbrain/flowbrain.yaml", "version: 1\nbrains:\n  - name: server\n    repos: [{ path: ../server }]\n");
  save(app); git(app, "push", "-q", "-u", "origin", "main");
  execFileSync("git", ["clone", "-q", origin, other], { stdio: "ignore" });
  git(app, "checkout", "-q", "-b", "feat/x");
  const r = await execute(["brains", "apply", "--root", reg], {}, app);
  expect(r.code).toBe(0);
}, 60_000);
afterEach(() => rm(dir, { recursive: true, force: true }));

describe("what the project has and the indexed folder does not (dec. 435)", () => {
  it("nothing anywhere else: nothing said; news of the remote are asked for without moving the person's references", async () => {
    expect(await read()).toEqual([]);
    const before = git(app, "for-each-ref", "refs/heads", "refs/remotes");
    await push("server/src/bills.ts", "export const bills = 1;\n");
    expect(await read("never")).toEqual([]);
    expect(await read()).toMatchObject([{ clone: "app", top: app, branch: "feat/x", folders: [], newer: [{ name: "main", commits: 1, files: ["server/src/bills.ts"], packages: false }] }]);
    expect((await read())[0]!.newer[0]!.blocked).toBeUndefined();
    expect(git(app, "for-each-ref", "refs/heads", "refs/remotes")).toBe(before);
    expect(existsSync(join(app, ".git/FETCH_HEAD"))).toBe(false);
  }, 60_000);

  it("what is not code of the indexed folders does not count, nor what is already the same here", async () => {
    await push("docs/a.ts", "1\n"); await push("server/README.md", "1\n");
    expect(await read()).toEqual([]);
    // Merged there as a single commit: another commit, the same code.
    await w(app, "server/src/bills.ts", "export const bills = 1;\n"); save(app);
    await push("server/src/bills.ts", "export const bills = 1;\n");
    expect(await read()).toEqual([]);
  }, 60_000);

  it("brings it into the active branch, keeps what is uncommitted, and pushes nothing", async () => {
    await w(app, "server/src/mine.ts", "export const mine = 1;\n"); save(app, "mine");
    await w(app, "server/src/main.ts", "// half written\n");
    await push("server/src/bills.ts", "export const bills = 1;\n");
    const [e] = await read(), remote = git(other, "ls-remote", "origin");
    expect(await bring(await readRegistry(reg), e!.top, e!.newer[0]!.at)).toEqual({ branch: "feat/x", commits: 1 });
    expect(git(app, "log", "-1", "--format=%s")).toBe("Merge branch 'main' into feat/x");
    expect(existsSync(join(app, "server/src/bills.ts"))).toBe(true);
    expect(await readFile(join(app, "server/src/main.ts"), "utf8")).toBe("// half written\n");
    expect(git(other, "ls-remote", "origin")).toBe(remote);
    expect(await read()).toEqual([]);
    await expect(bring(await readRegistry(reg), e!.top, e!.newer[0]!.at)).rejects.toThrow(/not ahead/);
  }, 60_000);

  it("without commits of its own the branch just moves on; a changed lockfile is said", async () => {
    await push("pnpm-lock.yaml", "a: 1\n"); await push("server/src/bills.ts", "export const bills = 1;\n");
    const [e] = await read();
    expect(e!.newer[0]).toMatchObject({ commits: 2, packages: true });
    await bring(await readRegistry(reg), e!.top, e!.newer[0]!.at);
    expect(git(app, "rev-parse", "HEAD")).toBe(e!.newer[0]!.at);
  }, 60_000);

  it("says beforehand why it cannot: conflicts, uncommitted files in the way, something staged; and touches nothing", async () => {
    const refused = async (why: string, files: string[]) => {
      const [e] = await read(), head = git(app, "rev-parse", "HEAD"), status = git(app, "status", "--porcelain");
      expect(e!.newer[0]!.blocked).toEqual({ why, files });
      await expect(bring(await readRegistry(reg), e!.top, e!.newer[0]!.at)).rejects.toThrow(/cannot be brought/);
      expect([git(app, "rev-parse", "HEAD"), git(app, "status", "--porcelain")]).toEqual([head, status]);
    };
    await push("server/src/bills.ts", "export const bills = 1;\n");
    await w(app, "server/src/bills.ts", "mine\n");
    await refused("uncommitted", ["server/src/bills.ts"]);
    git(app, "add", "-A");
    await refused("staged", ["server/src/bills.ts"]);
    git(app, "commit", "-qm", "mine");
    await refused("conflicts", ["server/src/bills.ts"]);
    git(app, "checkout", "-q", "--detach", "HEAD~1");
    await refused("no_branch", []);
  }, 60_000);

  it("a hook of the project that refuses the merge leaves everything as it was", async () => {
    await w(app, "server/src/mine.ts", "export const mine = 1;\n"); save(app);
    await writeFile(join(app, ".git/hooks/commit-msg"), "#!/bin/sh\necho no merges here >&2\nexit 1\n", { mode: 0o755 });
    await push("server/src/bills.ts", "export const bills = 1;\n");
    const [e] = await read(), head = git(app, "rev-parse", "HEAD");
    await expect(bring(await readRegistry(reg), e!.top, e!.newer[0]!.at)).rejects.toThrow(/as it was: .*no merges here/s);
    expect([git(app, "rev-parse", "HEAD"), git(app, "status", "--porcelain")]).toEqual([head, ""]);
  }, 60_000);

  it("another folder of the repo counts while its code is in neither of the two, committed or not", async () => {
    const tree = join(dir, "tree");
    git(app, "worktree", "add", "-q", "-b", "fix/y", tree);
    expect(await read()).toEqual([]);
    await w(tree, "server/src/fix.ts", "export const fix = 1;\n"); await w(tree, "notes.md", "x\n");
    expect((await read())[0]!.folders).toMatchObject([{ name: "tree", path: tree, branch: "fix/y", files: ["server/src/fix.ts"], uncommitted: 1 }]);
    save(tree);
    expect((await read())[0]!.folders).toMatchObject([{ files: ["server/src/fix.ts"], uncommitted: 0 }]);
    // Merged as a single commit: the folder has nothing of its own any more, and the main branch is ahead.
    await push("server/src/fix.ts", "export const fix = 1;\n");
    expect(await read()).toMatchObject([{ folders: [], newer: [{ files: ["server/src/fix.ts"] }] }]);
  }, 60_000);

  it("whoever asks the graph is told too, without that making the index old", async () => {
    await push("server/src/bills.ts", "export const bills = 1;\n");
    git(app, "fetch", "-q");
    const r = await execute(["status", "--root", join(reg, "server")], {}, app);
    expect([r.code, r.stdout]).toEqual([0, expect.stringContaining("main is 1 commit ahead of the indexed folder of repo-server, with 1 code file")]);
    const a = walk(await loadContext(join(reg, "server")), { from: "GET /orders" }) as { notices?: string[] };
    expect(a.notices).toContainEqual(expect.stringContaining("code not in this index: main is 1 commit ahead"));
  }, 60_000);

  it("a remote that does not answer is said, and what was known stays", async () => {
    await push("server/src/bills.ts", "export const bills = 1;\n");
    await read();
    git(app, "remote", "set-url", "origin", join(dir, "gone.git"));
    expect(await read()).toMatchObject([{ offline: expect.any(String), newer: [{ commits: 1 }] }]);
  }, 60_000);
});
