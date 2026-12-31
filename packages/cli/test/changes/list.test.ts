import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Registry } from "@flowbrain/core";
import { git } from "../../src/changes/git.js";
import { conflictFiles, kindOfFile, readChanges } from "../../src/changes/list.js";
import { PrError, type PrReader, type RemotePr } from "../../src/changes/providers.js";

let dir: string, bare: string, work: string, solo: string, other: string;
const saved = { ...process.env };
const g = (cwd: string, ...args: string[]) => git(cwd, args).then((s) => s.trim());
const commit = async (cwd: string, file: string, text: string, msg: string) => {
  await writeFile(join(cwd, file), text);
  await g(cwd, "add", "--", file);
  await g(cwd, "commit", "-q", "-m", msg);
  return g(cwd, "rev-parse", "HEAD");
};
const registry = (...repos: Array<{ brain: string; paths: string[] }>): Registry =>
  ({ folder: dir, lang: null, brains: repos.map((r) => ({ name: r.brain, description: null, root: join(dir, `brain-${r.brain}`), curated: false, repos: r.paths.map((p) => ({ path: p, id: null })) })), connections: [], internal: [], review: { minimumCoverage: 80, commands: {} } }) as unknown as Registry;
const prOf = (n: number, branch: string, headSha: string, extra: Partial<RemotePr> = {}): RemotePr => ({
  number: n, title: `PR ${n}`, description: null, url: `https://github.com/acme/shop/pull/${n}`, draft: false, branch, base: "main", headSha, headRepo: null, author: "ana", updated: "2026-01-01T00:00:00Z", commits: 2,
  ci: { state: "none", passed: 0, total: 0, pending: [] }, reviewers: [], conflicts: null, ...extra,
});
const reader = (prs: RemotePr[]): PrReader => ({ open: async () => prs });
const refsOf = (cwd: string) => g(cwd, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads", "refs/remotes");

let shas: Record<string, string>;
beforeAll(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "changes-list-")));
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@t" });
  bare = join(dir, "remote.git");
  work = join(dir, "shop");
  solo = join(dir, "solo");
  other = join(dir, "other");
  await mkdir(bare);
  await g(bare, "init", "-q", "--bare", "-b", "main");
  await mkdir(work);
  await g(work, "init", "-q", "-b", "main");
  // The remote is a GitHub URL as the user declared it; a rewrite sends the traffic to the local bare repo.
  await g(work, "remote", "add", "origin", "https://github.com/acme/shop.git");
  await g(work, "config", `url.${bare}.insteadOf`, "https://github.com/acme/shop.git");
  await commit(work, "README.md", "one\ntwo\n", "c0");
  await g(work, "push", "-q", "-u", "origin", "main");
  await g(work, "remote", "set-head", "origin", "main");
  // A branch that will conflict with main.
  await g(work, "checkout", "-q", "-b", "feat-conf");
  await commit(work, "README.md", "A\ntwo\n", "conf");
  await g(work, "push", "-q", "origin", "feat-conf");
  await g(work, "checkout", "-q", "main");
  const main2 = await commit(work, "README.md", "B\ntwo\n", "main2");
  await g(work, "push", "-q", "origin", "main");
  // Merged branch, published.
  await g(work, "branch", "old");
  await g(work, "push", "-q", "origin", "old");
  // Open branch with a worktree and uncommitted files.
  await g(work, "checkout", "-q", "-b", "feat-a");
  await commit(work, "a.txt", "a\n", "a1");
  await g(work, "push", "-q", "origin", "feat-a");
  await g(work, "checkout", "-q", "main");
  // Local only.
  await g(work, "checkout", "-q", "-b", "local-only");
  await commit(work, "lo.txt", "lo\n", "lo1");
  await g(work, "checkout", "-q", "main");
  // A pull request whose branch is in the clone.
  await g(work, "checkout", "-q", "-b", "feat-b");
  const b = await commit(work, "b.txt", "b\n", "b1");
  await g(work, "push", "-q", "origin", "feat-b");
  await g(work, "checkout", "-q", "main");
  // Pull requests whose commits the clone does not have: pushed from another clone.
  await g(dir, "clone", "-q", bare, other);
  await g(other, "checkout", "-q", "-b", "feat-c");
  const c = await commit(other, "c.txt", "c\n", "c1");
  await g(other, "push", "-q", "origin", "feat-c");
  await g(other, "checkout", "-q", "-b", "fork");
  const f = await commit(other, "f.txt", "f\n", "f1");
  await g(other, "push", "-q", "origin", "fork:refs/pull/12/head");
  shas = { main2, b, c, f };

  // Worktrees.
  await g(work, "worktree", "add", "-q", join(dir, "wt-a"), "feat-a");
  await writeFile(join(dir, "wt-a/a.txt"), "a changed\n");
  await writeFile(join(dir, "wt-a/new.txt"), "new\n");
  await g(work, "worktree", "add", "-q", "--detach", join(dir, "wt-det"), "main");
  await mkdir(join(dir, "elsewhere"));
  await g(work, "worktree", "add", "-q", "--detach", join(dir, "elsewhere/wt-det"), "main");
  await g(work, "worktree", "add", "-q", join(dir, "wt-old"), "old");
  await writeFile(join(dir, "wt-old/scratch.txt"), "scratch\n");

  await mkdir(solo);
  await g(solo, "init", "-q", "-b", "main");
  await commit(solo, "x.txt", "x\n", "x0");
  await writeFile(join(solo, "x.txt"), "x changed\n");
});
afterAll(async () => {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
  await rm(dir, { recursive: true, force: true });
});

const prs = () => [
  prOf(10, "feat-b", shas["b"]!),
  prOf(11, "feat-c", shas["c"]!),
  prOf(12, "fork", shas["f"]!, { headRepo: "someone/shop" }),
  prOf(13, "gone", "9".repeat(40)),
];

describe("readChanges", () => {
  it("lists pull requests, branches and worktrees of a clone with their counts", async () => {
    const r = await readChanges(registry({ brain: "web", paths: [work] }), { prs: reader(prs()) });
    const repo = r.list.repos[0]!;
    expect(repo).toMatchObject({ id: "web/repo-shop", name: "shop", provider: "github", url: "https://github.com/acme/shop", branch: "main", defaultBranch: "main", prsError: null, dirty: 0 });
    expect(repo.sync).toEqual({ ahead: 0, behind: 0 });
    expect(repo.counts).toEqual({ prs: 4, branches: 5, worktrees: 5, merged: 1 });
    expect(repo.worktrees[0]).toMatchObject({ main: true, branch: "main", dirty: 0 });
    expect(repo.worktrees.slice(1).map((w) => [w.branch, w.dirty]).sort()).toEqual([["feat-a", 2], ["old", 1], [null, 0], [null, 0]].sort());
    const ids = r.list.changes.map((c) => c.id.replace("web/repo-shop~", "")).sort();
    expect(ids).toEqual(["branch~feat-a", "branch~feat-conf", "branch~local-only", "pr~10", "pr~11", "pr~12", "pr~13", "worktree~wt-det", "worktree~wt-det-2", "worktree~wt-old"]);
    const dates = r.list.changes.map((c) => c.updated);
    expect([...dates].sort().reverse()).toEqual(dates);
    expect(r.list.analyzing).toBe(0);
  });

  it("reads a pull request whose commit comes shortened, as Bitbucket gives it", async () => {
    const read = async (list: RemotePr[]) => (await readChanges(registry({ brain: "web", paths: [work] }), { prs: reader(list) }));
    const whole = await read(prs()), short = await read(prs().map((p) => ({ ...p, headSha: p.headSha.slice(0, 12) })));
    for (const n of [10, 11]) {
      const id = `web/repo-shop~pr~${n}`;
      expect(short.targets.get(id)).toBeTruthy();
      expect(short.targets.get(id)).toEqual(whole.targets.get(id));
    }
    expect(short.targets.get("web/repo-shop~pr~13") ?? null).toBeNull();
  });

  it("says how a branch with a closed pull request ended, unless it went on after it", async () => {
    const top = join(dir, "closed");
    await mkdir(top);
    await g(top, "init", "-q", "-b", "main");
    await g(top, "remote", "add", "origin", "https://github.com/acme/closed.git");
    await commit(top, "a.txt", "one\n", "c0");
    const branch = async (name: string) => {
      await g(top, "checkout", "-q", "-b", name, "main");
      const sha = await commit(top, `${name}.txt`, "x\n", name);
      await g(top, "checkout", "-q", "main");
      return sha;
    };
    const merged = await branch("merged"), declined = await branch("declined"), went = await branch("went-on");
    await g(top, "checkout", "-q", "went-on");
    await commit(top, "more.txt", "y\n", "after");
    await g(top, "checkout", "-q", "main");
    const closed = (number: number, name: string, headSha: string, state: "merged" | "declined") => ({ number, title: `PR ${number}`, url: `u/${number}`, branch: name, headSha, headRepo: null, state });
    const prs: PrReader = { open: async () => [], closed: async () => [closed(1, "merged", merged.slice(0, 12), "merged"), closed(2, "declined", declined, "declined"), closed(3, "went-on", went, "merged")] };
    const r = await readChanges(registry({ brain: "web", paths: [top] }), { prs, fetch: false });
    expect(r.list.changes.map((c) => [c.title, c.past?.number])).toEqual([["went-on", 3]]);
    expect(r.list.repos[0]!.done).toMatchObject([{ branch: "declined", state: "declined", number: 2 }, { branch: "merged", state: "merged", number: 1 }]);
    expect(r.list.repos[0]!.counts.merged).toBe(1);
  });

  it("a branch merged with a squash is merged, even if the base went on; what is uncommitted in it is still shown, alone", async () => {
    const top = join(dir, "squash");
    await mkdir(top);
    await g(top, "init", "-q", "-b", "main");
    await commit(top, "a.txt", "one\ntwo\nthree\n", "c0");
    await g(top, "checkout", "-q", "-b", "done");
    await commit(top, "a.txt", "ONE\ntwo\nthree\n", "d1");
    await commit(top, "b.txt", "b\n", "d2");
    await g(top, "checkout", "-q", "-b", "half");
    await commit(top, "c.txt", "c\n", "not merged");
    await g(top, "checkout", "-q", "main");
    await g(top, "merge", "-q", "--squash", "done");
    await g(top, "commit", "-q", "-m", "done (#1)");
    // The same lines change again: merging it now would conflict, and it is merged all the same.
    await commit(top, "a.txt", "ONE again\ntwo\nthree\n", "c1");
    const read = async () => (await readChanges(registry({ brain: "web", paths: [top] }), { prs: reader([]) }));
    let r = await read();
    expect(r.list.changes.map((c) => c.title)).toEqual(["half"]);
    expect(r.list.repos[0]!.counts).toMatchObject({ branches: 2, merged: 1 });
    await g(top, "checkout", "-q", "done");
    await writeFile(join(top, "new.txt"), "new\n");
    r = await read();
    const left = r.list.changes.find((c) => c.title === "done")!;
    expect(left).toMatchObject({ kind: "worktree", ahead: 0 });
    expect(r.targets.get(left.id)).toMatchObject({ uncommitted: true, base: left.head });
  });

  it("says which files conflict with the base, and none when it can be merged", async () => {
    expect(await conflictFiles(work, "main", "feat-conf")).toEqual(["README.md"]);
    expect(await conflictFiles(work, "main", "feat-a")).toEqual([]);
    expect(await conflictFiles(work, "main", "no-such-branch")).toBeNull();
  });

  it("branches: kinds, publication, uncommitted checkout and the checks of the list", async () => {
    const r = await readChanges(registry({ brain: "web", paths: [work] }), { prs: reader(prs()) });
    const by = (id: string) => r.list.changes.find((c) => c.id === `web/repo-shop~${id}`)!;
    const a = by("branch~feat-a");
    expect(a).toMatchObject({ kind: "branch", kinds: ["branch", "worktree"], title: "feat-a", base: "main", ahead: 1, unpublished: false, state: "none", analysis: "none" });
    expect(a.checks.map((c) => c.id)).toEqual(["ci", "conflicts"]);
    expect(a.checks.find((c) => c.id === "conflicts")).toMatchObject({ state: "met", data: { base: "main" } });
    expect(a.checks.find((c) => c.id === "ci")).toMatchObject({ state: "unknown", data: { passed: 0, total: 0, state: "none" } });
    const t = r.targets.get(a.id)!;
    expect(t).toMatchObject({ checkout: join(dir, "wt-a"), uncommitted: true, clone: work, repoId: null, brain: "web", name: "shop" });
    expect(t.base).toBe(shas["main2"]);
    expect(by("branch~local-only")).toMatchObject({ kinds: ["branch"], unpublished: true });
    expect(r.targets.get(by("branch~local-only").id)!.uncommitted).toBe(false);
    expect(by("branch~feat-conf").checks.find((c) => c.id === "conflicts")!.state).toBe("unmet");
    // The default branch and the merged one are not changes.
    expect(r.list.changes.some((c) => c.branch === "main" || c.id.endsWith("branch~old"))).toBe(false);
  });

  it("worktrees: detached ones and a merged branch with files of its own", async () => {
    const r = await readChanges(registry({ brain: "web", paths: [work] }), { prs: reader(prs()) });
    const det = r.list.changes.find((c) => c.id === "web/repo-shop~worktree~wt-det")!;
    expect(det).toMatchObject({ kind: "worktree", kinds: ["worktree"], title: "wt-det", branch: null, head: shas["main2"], state: "none" });
    const second = r.list.changes.find((c) => c.id === "web/repo-shop~worktree~wt-det-2")!;
    // Same folder name in two places: one keeps the name, the other gets `-2`.
    expect([r.targets.get(det.id)!.checkout, r.targets.get(second.id)!.checkout].sort()).toEqual([join(dir, "elsewhere/wt-det"), join(dir, "wt-det")]);
    expect(r.targets.get(det.id)).toMatchObject({ uncommitted: false });
    const old = r.list.changes.find((c) => c.id.endsWith("worktree~wt-old"))!;
    expect(old).toMatchObject({ kind: "worktree", branch: "old", worktree: { dirty: 1 } });
    expect(r.targets.get(old.id)).toMatchObject({ checkout: join(dir, "wt-old"), uncommitted: true });
    // Its date is not older than the file it holds.
    expect(Date.parse(old.updated)).toBeGreaterThanOrEqual(Date.now() - 60_000);
  });

  it("pull requests: fetches missing commits into refs/flowbrain and leaves the user's refs, index and files alone", async () => {
    const before = [await refsOf(work), await g(work, "status", "--porcelain"), await g(work, "rev-parse", "HEAD"), await g(work, "reflog", "-1")];
    const r = await readChanges(registry({ brain: "web", paths: [work] }), { prs: reader(prs()) });
    const after = [await refsOf(work), await g(work, "status", "--porcelain"), await g(work, "rev-parse", "HEAD"), await g(work, "reflog", "-1")];
    expect(after).toEqual(before);
    expect(await g(work, "for-each-ref", "--format=%(refname)", "refs/flowbrain")).toContain("refs/flowbrain/pr-11");
    const by = (n: number) => r.list.changes.find((c) => c.id.endsWith(`~pr~${n}`))!;
    expect(by(10)).toMatchObject({ kind: "pr", kinds: ["pr"], number: 10, title: "PR 10", commits: 2, unpublished: false, state: "review", ahead: 1 });
    expect(r.targets.get(by(10).id)).toMatchObject({ head: shas["b"], base: shas["main2"], checkout: null, uncommitted: false });
    expect(r.targets.get(by(11).id)).toMatchObject({ head: shas["c"], base: shas["main2"] });
    // A fork comes through refs/pull/<n>/head.
    expect(r.targets.get(by(12).id)).toMatchObject({ head: shas["f"] });
    // Unreachable: in the list, with no target and a reason.
    expect(r.targets.has(by(13).id)).toBe(false);
    expect(by(13).checks.find((c) => c.id === "conflicts")).toMatchObject({ state: "unknown" });
    expect(by(13).checks.find((c) => c.id === "conflicts")!.why).toBeTruthy();
    // Their branches are not listed twice as plain branches.
    expect(r.list.changes.some((c) => c.kind === "branch" && c.branch === "feat-b")).toBe(false);
  });

  it("with fetch: false it fetches nothing", async () => {
    const r = await readChanges(registry({ brain: "web", paths: [solo] }), { prs: reader([]), fetch: false });
    expect(r.list.repos[0]!.prsError).toMatchObject({ code: "no_remote" });
    const w = await readChanges(registry({ brain: "web", paths: [work] }), { prs: reader([prOf(14, "feat-c", "d".repeat(40))]), fetch: false });
    const pr = w.list.changes.find((c) => c.number === 14)!;
    expect(w.targets.has(pr.id)).toBe(false);
    const known = prOf(11, "feat-c", shas["c"]!);
    const w2 = await readChanges(registry({ brain: "web", paths: [work] }), { prs: reader([known]), fetch: false });
    // Fetched by an earlier test into refs/flowbrain: the commit is already in the clone, so it has a target.
    expect(w2.targets.has(w2.list.changes.find((c) => c.number === 11)!.id)).toBe(true);
  });

  it("the default branch with uncommitted files is a worktree change; no remote and a failing host are told", async () => {
    const r = await readChanges(registry({ brain: "tools", paths: [solo] }), { prs: reader([]) });
    expect(r.list.repos[0]).toMatchObject({ id: "tools/repo-solo", dirty: 1, provider: null, url: null, prsError: { code: "no_remote" }, counts: { prs: 0, branches: 1, worktrees: 1, merged: 0 } });
    expect(r.list.changes).toHaveLength(1);
    expect(r.list.changes[0]).toMatchObject({ id: "tools/repo-solo~worktree~solo", kind: "worktree", title: "main", branch: "main" });
    expect(r.targets.get("tools/repo-solo~worktree~solo")).toMatchObject({ uncommitted: true, checkout: solo });

    const failing: PrReader = { open: async () => { throw new PrError("no_credentials", "no token"); } };
    const f = await readChanges(registry({ brain: "web", paths: [work] }), { prs: failing });
    expect(f.list.repos[0]!.prsError).toEqual({ code: "no_credentials", message: "no token" });
    // Without pull requests every unmerged branch is a change on its own.
    expect(f.list.changes.some((c) => c.id.endsWith("branch~feat-b"))).toBe(true);
  });

  it("a clone shared by two brains appears once; a broken folder does not stop the others", async () => {
    const missing = join(dir, "nowhere");
    const r = await readChanges(registry({ brain: "a", paths: [work, missing] }, { brain: "b", paths: [work, solo] }), { prs: reader([]) });
    expect(r.list.repos.map((x) => x.id)).toEqual(["a/repo-shop", "a/repo-nowhere", "b/repo-solo"]);
    expect(r.list.repos[0]!.brains).toEqual(["a", "b"]);
    expect(r.list.repos[1]!.error).toBeTruthy();
    expect(r.list.changes.filter((c) => c.repo === "a/repo-shop").length).toBeGreaterThan(0);
  });

  it("says what the uncommitted files are: code, tests or FlowBrain's own pages", async () => {
    expect(["src/a.ts", "src/a.test.ts", "README.md", ".flowbrain/app/product/feat-x.md", ".flowbrain/technology/table-y.md", ".flowbrain/app/architecture.yaml", ".flowbrain/app/_drafts/product/feat-z.md"].map(kindOfFile))
      .toEqual(["code", "test", "other", "product", "technology", "flowbrain", "draft"]);
    const r = await readChanges(registry({ brain: "tools", paths: [solo] }), { cwd: dir, providers: reader([]) } as never);
    const w = r.list.repos[0]!.worktrees[0]!;
    expect(Object.values(w.files ?? {}).reduce((a, b) => a + b, 0)).toBe(w.dirty);
  });

  it("a worktree whose folder is gone carries an error and no dirty count", async () => {
    await g(work, "worktree", "add", "-q", "--detach", join(dir, "wt-gone"), "main");
    await rm(join(dir, "wt-gone"), { recursive: true });
    const r = await readChanges(registry({ brain: "web", paths: [work] }), { prs: reader([]) });
    const gone = r.list.repos[0]!.worktrees.find((w) => w.path.endsWith("wt-gone"))!;
    expect(gone.dirty).toBeNull();
    expect(gone.error).toBeTruthy();
    expect(r.list.changes.some((c) => c.id.endsWith("wt-gone"))).toBe(false);
    await g(work, "worktree", "prune");
  });

  it("ignores a pull request branch that is not a valid ref", async () => {
    const r = await readChanges(registry({ brain: "web", paths: [work] }), { prs: reader([prOf(20, "--upload-pack=evil", "e".repeat(40)), prOf(21, "bad..name", "e".repeat(40))]) });
    for (const n of [20, 21]) {
      const pr = r.list.changes.find((c) => c.number === n)!;
      expect(r.targets.has(pr.id)).toBe(false);
      expect(pr.checks.find((c) => c.id === "conflicts")!.why).toMatch(/not a valid git ref/);
    }
  });
});
