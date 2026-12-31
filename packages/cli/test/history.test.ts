import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readRegistry } from "@flowbrain/core";
import { createAgent, type Job } from "../src/agent.js";
import { createHistory, type HistorySummary } from "../src/history.js";
import type { AgentAdapter } from "../src/providers.js";
import { writerOf } from "../src/viewer-server.js";

/** What was asked of the agent is kept, with the files it changed and the commits (dec. 415), over a real git repository. */
let dir: string, env: NodeJS.ProcessEnv, project: string;
const KEY = `AKIA${"ABCDEFGHIJKLMNOP"}`;
const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Ana", "-c", "user.email=a@example.com", ...args], { cwd: project, encoding: "utf8" }).trim();
const put = async (path: string, text: string) => { await mkdir(dirname(join(project, path)), { recursive: true }); await writeFile(join(project, path), text); };
const job = (o: Partial<Job> = {}): Job => ({ id: "a1b2c3d4e5f6", type: "fidelity", label: "1 file", request: "Do it", brains: ["shop"], status: "running", created: Date.now(), started: Date.now(), steps: [], changes: [], ...o });
const HERE = () => git("symbolic-ref", "--short", "HEAD");
const NONE: ReadonlySet<string> = new Set();
/** Everything git keeps, to see that the history writes nothing there. */
const gitFolder = async () => createHash("sha1").update((await Promise.all((await readdir(join(project, ".git"), { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map(async (e) => { const p = join(e.parentPath, e.name); return `${p} ${createHash("sha1").update(await readFile(p)).digest("hex")}`; }))).sort().join("\n")).digest("hex");

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "flowbrain-history-test-"));
  env = { XDG_CONFIG_HOME: join(dir, "config"), APPDATA: join(dir, "config") };
  project = join(dir, "shop");
  await mkdir(project);
  git("init", "-q");
  await put(".gitignore", "secret/\n");
  await put("src/a.ts", "one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\n");
  await put("src/gone.ts", "x\n");
  await put(".flowbrain/flowbrain.yaml", "version: 1\nbrains:\n  - name: shop\n    repos: [{ path: .., id: repo-shop }]\n");
  git("add", "-A"); git("commit", "-qm", "first");
});
afterAll(() => rm(dir, { recursive: true, force: true }));

describe("the history of the requests", () => {
  it("keeps only what changed while the agent worked, says which it edited, and writes nothing in the repository", async () => {
    const h = createHistory(join(project, ".flowbrain"), env)!;
    // The person already had this uncommitted.
    await put("src/a.ts", "ONE\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\n");
    await put("src/mine.ts", "mine\n");
    const before = await gitFolder(), t = job();
    const trace = await h.begin(t, project, [project, join(project, "src")]);
    expect((await h.list(new Set([t.id])))[0]).toMatchObject({ id: t.id, status: "running" });
    // The app closed here: nobody is running it any more.
    expect((await h.list(NONE))[0]!.status).toBe("interrupted");
    await put("src/a.ts", "ONE\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nNINE\n");
    await put("src/new file.ts", `const k = "${KEY}";\n`);
    await put("generated/index.json", "{}\n");
    await put("secret/x.txt", "x\n");
    await rm(join(project, "src/gone.ts"));
    await trace.end([join(project, "src/a.ts"), join(project, "src/new file.ts"), join(project, "secret/x.txt"), join(project, ".flowbrain/flowbrain.yaml")]);
    await h.save({ ...t, status: "finished", finished: Date.now(), result: `Done with ${KEY}`, asked: [{ name: "repo-shop:src/a.ts", context: "careful" }], outcomes: [{ item: {}, resolved: true }] });
    expect(await gitFolder()).toBe(before);
    const e = (await h.entry(t.id, NONE))!;
    expect(e.compared).toBe(true);
    expect(e.touched.map((f) => [f.path, f.state, f.own, f.without ?? ""])).toEqual([
      ["secret/x.txt", "edited", true, "ignored"], ["src/a.ts", "edited", true, ""], ["src/new file.ts", "added", true, ""],
      ["generated/index.json", "added", false, ""], ["src/gone.ts", "deleted", false, ""],
    ]);
    const patch = e.touched.find((f) => f.path === "src/a.ts")!.patch!;
    expect(patch).toContain("-nine\n+NINE");
    // Not what the person had changed before asking.
    expect(patch).not.toContain("+ONE");
    expect(JSON.stringify(e)).not.toContain(KEY);
    expect(e.commits).toEqual([]);
    const [line] = await h.list(NONE);
    expect(line).toMatchObject({ status: "finished", resolved: 1, total: 1, asked: ["repo-shop:src/a.ts"], commits: 0 });
    if (process.platform !== "win32") expect((await stat(join(dir, "config/flowbrain/history", (await readdir(join(dir, "config/flowbrain/history")))[0]!))).mode & 0o077).toBe(0);
    // Another viewer of the same project reads it; a name that is not one of its own, does not open anything.
    expect((await createHistory(join(project, ".flowbrain"), env)!.list(NONE)).length).toBe(1);
    expect(await h.entry("../../x", NONE)).toBeNull();
  });

  it("an edit made in the same instant as the last git command is still the person's, not the agent's", async () => {
    const h = createHistory(join(project, ".flowbrain"), env)!, file = join(project, "src/tick.ts"), at = Math.floor(Date.now() / 1000) - 60;
    // Same size, same time: only the time of git's index tells that the file has to be read again.
    git("config", "core.trustctime", "false");
    await put("src/tick.ts", "aaa\nbbb\n"); await utimes(file, at, at);
    git("add", "src/tick.ts"); await utimes(join(project, ".git/index"), at, at);
    await put("src/tick.ts", "AAA\nbbb\n"); await utimes(file, at, at);
    const t = job(), trace = await h.begin(t, project, [project]);
    await put("src/tick.ts", "AAA\nBBB\nccc\n");
    await trace.end([file]);
    await h.save({ ...t, status: "finished", finished: Date.now() });
    const patch = (await h.entry(t.id, NONE))!.touched.find((f) => f.path === "src/tick.ts")!.patch!;
    expect(patch).toContain("+BBB");
    expect(patch).not.toContain("+AAA");
    git("config", "--unset", "core.trustctime"); git("rm", "-q", "-f", "--cached", "src/tick.ts"); await rm(file);
  });

  it("tells the commits that appeared meanwhile", async () => {
    const h = createHistory(join(project, ".flowbrain"), env)!, t = job({ id: "bbbbbbbbbbbb" });
    const trace = await h.begin(t, project, [project]);
    await put("src/b.ts", "b\n");
    git("add", "-A"); git("commit", "-qm", "the agent should not");
    await trace.end([]);
    await h.save({ ...t, status: "finished", finished: Date.now() });
    const e = (await h.entry(t.id, NONE))!;
    expect(e.commits).toEqual([{ hash: git("rev-parse", "HEAD"), author: "Ana", subject: "the agent should not", repo: "shop" }]);
    // What was already uncommitted did not change: it only got committed.
    expect(e.touched.map((f) => f.path)).toEqual(["src/b.ts"]);
  });

  it("a request is accepted, or taken back whole: never the person's work, nor over what changed later", async () => {
    const h = createHistory(join(project, ".flowbrain"), env)!, text = (p: string) => readFile(join(project, p), "utf8").catch(() => null);
    await put("src/r.ts", "1\n2\n3\n4\n5\n6\n7\n8\n9\n"); git("add", "-A"); git("commit", "-qm", "r");
    // Uncommitted, of the person.
    await put("src/r.ts", "MINE\n2\n3\n4\n5\n6\n7\n8\n9\n");
    const page = ".flowbrain/shop/product/feat-r.md";
    await put(page, "a\nb\n");
    const asks = async (id: string, work: () => Promise<void>, edited: string[], after?: () => Promise<void>) => {
      const t = job({ id }), trace = await h.begin(t, project, [project]);
      await work(); await trace.end(edited.map((x) => join(project, x))); await after?.();
      await h.save({ ...t, status: "finished", finished: Date.now() });
      return (await h.entry(id, NONE))!;
    };
    const agents = "MINE\n2\n3\n4\n5\n6\n7\n8\nAGENT\n";
    const one = await asks("111111111111", async () => { await put("src/r.ts", agents); await put("src/r.test.ts", "t\n"); await put("src/other.ts", "someone else\n"); }, ["src/r.ts", "src/r.test.ts"], async () => {
      await put(page, "a\nb\nc\n"); await h.wrote("111111111111", project, join(project, page), "a\nb\n", "a\nb\nc\n");
    });
    expect(one.review).toEqual({ state: "pending" });
    expect((await h.list(NONE)).find((x) => x.id === one.id)!.review).toBe("pending");
    // It changed again in the same lines: nothing is touched, and it says which.
    await put("src/r.ts", "MINE\n2\n3\n4\n5\n6\n7\n8\nLATER\n");
    await expect(h.decide(one.id, "discarded", NONE)).rejects.toThrow(/changed again.*src\/r\.ts/);
    expect(await text("src/r.test.ts")).toBe("t\n");
    await put("src/r.ts", agents);
    const before = await gitFolder();
    expect((await h.decide(one.id, "discarded", NONE)).review!.state).toBe("discarded");
    expect([await text("src/r.ts"), await text("src/r.test.ts"), await text("src/other.ts"), await text(page)]).toEqual(["MINE\n2\n3\n4\n5\n6\n7\n8\n9\n", null, "someone else\n", "a\nb\n"]);
    expect(await gitFolder()).toBe(before);
    await expect(h.decide(one.id, "accepted", NONE)).rejects.toThrow(/already discarded/);
    // Its diff is not whole here: it can be accepted, not taken back.
    const two = await asks("222222222222", () => put("src/k.ts", `const k = "${KEY}";\n`), ["src/k.ts"]);
    expect(two.touched[0]).toMatchObject({ fixed: "secret" });
    await expect(h.decide(two.id, "discarded", NONE)).rejects.toThrow(/by hand: src\/k\.ts/);
    expect((await h.decide(two.id, "accepted", NONE)).review!.state).toBe("accepted");
    // Nothing of its own, or only drafts: there is nothing to decide here.
    expect((await asks("333333333333", () => put("src/x.ts", "x\n"), [])).review).toBeUndefined();
    expect((await asks("444444444444", () => put(".flowbrain/shop/_drafts/product/feat-d.md", "x\n"), [".flowbrain/shop/_drafts/product/feat-d.md"])).review).toBeUndefined();
    git("add", "-A"); git("commit", "-qm", "end");
  });

  it("an accepted request is committed alone: without the person's lines, with the project's checks, and saying why when it cannot", async () => {
    const h = createHistory(join(project, ".flowbrain"), env)!, base = "1\n2\n3\n4\n5\n6\n7\n8\n9\n";
    git("config", "user.name", "Ana"); git("config", "user.email", "a@example.com");
    await put("src/m.ts", base); git("add", "-A"); git("commit", "-qm", "test: base");
    await put("src/m.ts", base.replace("1", "MINE")); await put("src/loose.ts", "mine too\n");
    const asks = async (id: string, work: () => Promise<void>, edited: string[]) => {
      const t = job({ id, type: "test", rules: [{ brain: "shop", feature: "feat-pay", rule: "only-once" }] }), trace = await h.begin(t, project, [project]);
      await work(); await trace.end(edited.map((x) => join(project, x)));
      await h.save({ ...t, status: "finished", finished: Date.now() });
    };
    const A = "555555555555", B = "666666666666";
    await asks(A, async () => { await put("src/m.ts", base.replace("1", "MINE").replace("9", "AGENT")); await put("src/m.test.ts", "t\n"); await put("secret/z.txt", "z\n"); }, ["src/m.ts", "src/m.test.ts", "secret/z.txt"]);
    // Made over the previous one, which is not committed yet.
    await asks(B, () => put("src/m.test.ts", "t\nu\n"), ["src/m.test.ts"]);
    await expect(h.plan(A)).rejects.toThrow(/accept it/);
    await h.decide(A, "accepted", NONE); await h.decide(B, "accepted", NONE);
    await expect(h.plan(B)).rejects.toThrow(/not committed yet: src\/m\.test\.ts/);
    expect(await h.plan(A)).toMatchObject({ repos: [{ repo: "shop", files: ["src/m.test.ts", "src/m.ts"] }], left: ["secret/z.txt"], later: ["src/m.test.ts"], message: expect.stringContaining("pay (only-once)") });
    // What the person had staged does not go in it.
    git("add", "src/loose.ts");
    await expect(h.commit(A, "x", HERE())).rejects.toThrow(/already staged/);
    git("reset", "-q");
    // A check of the project says no: nothing is committed nor left staged.
    if (process.platform !== "win32") {
      await put(".git/hooks/pre-commit", "#!/bin/sh\necho 'lint: bad' >&2\nexit 1\n"); await chmod(join(project, ".git/hooks/pre-commit"), 0o755);
      const head = git("rev-parse", "HEAD");
      await expect(h.commit(A, "x", HERE())).rejects.toThrow(/did not accept the commit.*lint: bad/s);
      expect([git("rev-parse", "HEAD"), git("diff", "--cached", "--name-only")]).toEqual([head, ""]);
      await rm(join(project, ".git/hooks/pre-commit"));
    }
    await expect(h.commit(A, "  ")).rejects.toThrow(/message/);
    const done = await h.commit(A, "test: pays once\n\nBecause.", HERE());
    expect(done.review!.commits).toEqual([{ repo: "shop", branch: git("symbolic-ref", "--short", "HEAD"), hash: git("rev-parse", "HEAD") }]);
    expect(git("log", "-1", "--format=%B")).toBe("test: pays once\n\nBecause.");
    expect(git("show", "--name-only", "--format=", "HEAD").split("\n")).toEqual(["src/m.test.ts", "src/m.ts"]);
    expect(git("show", "HEAD:src/m.ts")).toBe(base.replace("9", "AGENT").trim());
    // The person's is still theirs, uncommitted.
    expect(await readFile(join(project, "src/m.ts"), "utf8")).toContain("MINE");
    expect(git("diff", "--name-only")).toContain("src/m.ts");
    expect((await h.list(NONE)).find((x) => x.id === A)).toMatchObject({ review: "accepted", committed: true });
    await expect(h.commit(A, "again")).rejects.toThrow(/already committed/);
    await expect(h.decide(A, "discarded", NONE)).rejects.toThrow(/revert it with git/);
    // Now the second one can.
    expect((await h.commit(B, "test: more", HERE())).review!.commits).toHaveLength(1);
    git("add", "-A"); git("commit", "-qm", "rest");
  });

  it("everything accepted goes in one commit: line by line where it can be told apart, whole where it cannot, and the person's stays out", async () => {
    const h = createHistory(join(project, ".flowbrain"), { XDG_CONFIG_HOME: join(dir, "config-all"), APPDATA: join(dir, "config-all") })!, base = "1\n2\n3\n4\n5\n6\n7\n8\n9\n";
    git("config", "user.name", "Ana"); git("config", "user.email", "a@example.com");
    await put("src/n.ts", base); git("add", "-A"); git("commit", "-qm", "test: base");
    // A page nobody ever committed: what each request did in it cannot be told apart from it.
    await put("page.md", "page\n"); await put("src/n.ts", base.replace("1", "MINE")); await put("src/own.ts", "mine\n"); await put("[odd].ts", "mine\n");
    const asks = async (id: string, work: () => Promise<void>, edited: string[], at: number) => {
      const t = job({ id, type: "test", rules: [{ brain: "shop", feature: "feat-pay", rule: id }] }), trace = await h.begin(t, project, [project]);
      await work(); await trace.end(edited.map((x) => join(project, x)));
      await h.save({ ...t, status: "finished", finished: at });
    };
    const [A, B, C] = ["aaaaaaaaaaaa", "bbbbbbbbbbbb", "cccccccccccc"] as const;
    await asks(A, async () => { await put("page.md", "page\nA\n"); await put("src/n.ts", base.replace("1", "MINE").replace("9", "AGENT")); await put("src/n.test.ts", "a\n"); await put("secret/y.txt", "y\n"); await put("../loose/script.py", "s\n"); }, ["page.md", "src/n.ts", "src/n.test.ts", "secret/y.txt", "../loose/script.py"], 1);
    await asks(B, async () => { await put("page.md", "page\nA\nB\n"); await put("src/n.test.ts", "a\nb\n"); }, ["page.md", "src/n.test.ts"], 2);
    await asks(C, () => put("page.md", "page\nA\nB\nC\n"), ["page.md"], 3);
    await expect(h.planAll(NONE)).rejects.toThrow(/nothing accepted/);
    expect((await h.acceptAll([A, B], NONE)).map((e) => e.review!.state)).toEqual(["accepted", "accepted"]);
    // Alone it cannot go, and together neither while the page has what nobody decided on.
    await expect(h.plan(A)).rejects.toThrow(/not committed yet: page\.md/);
    await expect(h.planAll(NONE)).rejects.toThrow(/not decided on changed: page\.md/);
    await h.acceptAll([C, "ffffffffffff"], NONE);
    const p = await h.planAll(NONE);
    expect(p).toMatchObject({ repos: [{ repo: "shop", files: ["page.md", "src/n.test.ts", "src/n.ts"] }], whole: ["page.md"], left: ["secret/y.txt"], hand: [], message: expect.stringMatching(/: 3 rules in 1 feature$/) });
    expect(p.rest.sort()).toEqual(["[odd].ts", "src/own.ts"]);
    expect(git("diff", "--cached", "--name-only")).toBe("");
    await expect(h.commitAll([A], "x", NONE)).rejects.toThrow(/changed since you looked/);
    if (process.platform !== "win32") {
      await put(".git/hooks/pre-commit", "#!/bin/sh\necho 'lint: bad' >&2\nexit 1\n"); await chmod(join(project, ".git/hooks/pre-commit"), 0o755);
      const head = git("rev-parse", "HEAD");
      await expect(h.commitAll(p.requests, "x", NONE, HERE())).rejects.toThrow(/did not accept the commit.*lint: bad/s);
      expect([git("rev-parse", "HEAD"), git("diff", "--cached", "--name-only")]).toEqual([head, ""]);
      await rm(join(project, ".git/hooks/pre-commit"));
    }
    const done = await h.commitAll(p.requests, "test: all", NONE, HERE()), hash = git("rev-parse", "HEAD");
    expect(done.map((e) => e.review!.commits![0]!.hash)).toEqual([hash, hash, hash]);
    expect(git("show", "--name-only", "--format=", "HEAD").split("\n")).toEqual(["page.md", "src/n.test.ts", "src/n.ts"]);
    expect([git("show", "HEAD:src/n.ts"), git("show", "HEAD:page.md"), git("show", "HEAD:src/n.test.ts")]).toEqual([base.replace("9", "AGENT").trim(), "page\nA\nB\nC", "a\nb"]);
    expect(git("status", "--porcelain", "-uall").split("\n").map((l) => l.trim().split(" ").at(-1)).sort()).toEqual(["[odd].ts", "src/n.ts", "src/own.ts"]);
    await expect(h.planAll(NONE)).rejects.toThrow(/nothing accepted/);
    await expect(h.decide(A, "discarded", NONE)).rejects.toThrow(/revert it with git/);
    git("add", "-A"); git("commit", "-qm", "rest");
  });

  it("what is committed goes to a branch apart by itself: created the first time, used afterwards, and nothing moves if it cannot", async () => {
    const vars = { XDG_CONFIG_HOME: join(dir, "config-branch"), APPDATA: join(dir, "config-branch") }, h = createHistory(join(project, ".flowbrain"), vars)!, home = HERE();
    git("config", "user.name", "Ana"); git("config", "user.email", "a@example.com");
    const asks = async (id: string, path: string, text: string, type: Job["type"] = "test") => {
      const t = job({ id, type }), trace = await h.begin(t, project, [project]);
      await put(path, text); await trace.end([join(project, path)]);
      await h.save({ ...t, status: "finished", finished: Date.now() }); await h.decide(id, "accepted", NONE);
    };
    await put("src/still-mine.ts", "mine\n");
    const [A, B, C, D] = ["0a0a0a0a0a0a", "0b0b0b0b0b0b", "0c0c0c0c0c0c", "0d0d0d0d0d0d"] as const, APART = "feat/flowbrain-dev";
    await asks(A, "src/one.test.ts", "1\n");
    expect(await h.plan(A)).toMatchObject({ to: APART, repos: [{ branch: home }] });
    // A check that says no leaves the branch as it was, and the new one is not left behind.
    if (process.platform !== "win32") {
      await put(".git/hooks/pre-commit", "#!/bin/sh\nexit 1\n"); await chmod(join(project, ".git/hooks/pre-commit"), 0o755);
      await expect(h.commit(A, "x")).rejects.toThrow(/did not accept/);
      expect([HERE(), git("branch", "--list", APART), git("diff", "--cached", "--name-only")]).toEqual([home, "", ""]);
      await rm(join(project, ".git/hooks/pre-commit"));
    }
    const first = git("rev-parse", "HEAD");
    expect((await h.commit(A, "test: one")).review!.commits).toMatchObject([{ branch: APART }]);
    // It stays there, with the person's work as it was; the branch it left has nothing new.
    expect([HERE(), git("rev-parse", home), git("status", "--porcelain", "--", "src/still-mine.ts")]).toEqual([APART, first, "?? src/still-mine.ts"]);
    // From the other branch, it goes to the one that is there now, over what it has.
    git("switch", "-q", home);
    await asks(B, "src/two.test.ts", "2\n");
    expect((await h.planAll(NONE)).to).toBe(APART);
    await h.commitAll([B], "test: two", NONE);
    expect(git("log", "-2", "--format=%s", APART)).toBe("test: two\ntest: one");
    // What is uncommitted would be stepped on over there: it is said before, and nothing moves.
    git("switch", "-q", home); await put("src/one.test.ts", "other\n");
    await asks(C, "src/three.test.ts", "3\n");
    await expect(h.plan(C)).rejects.toThrow(/cannot go to feat\/flowbrain-dev/);
    expect(HERE()).toBe(home);
    await expect(h.commit(C, "x", "bad..name")).rejects.toThrow(/not a name for a branch/);
    // One the person chooses is remembered in this project.
    expect((await h.commit(C, "test: three", "tests/mine")).review!.commits).toMatchObject([{ branch: "tests/mine" }]);
    git("switch", "-q", home); await rm(join(project, "src/one.test.ts")); 
    await asks(D, "src/four.ts", "4\n", "code");
    git("switch", "-q", "-c", "feat/own");
    // What they asked for in their code stays in their branch, unless it is a shared one.
    expect((await h.plan(D)).to).toBe("feat/own");
    git("switch", "-q", "-C", "main");
    expect((await h.plan(D)).to).toBe("tests/mine");
    git("switch", "-q", "-C", home); git("add", "-A"); git("commit", "-qm", "rest");
  });

  it("with two requests at the same time each one keeps its own; a file both edited is not discarded alone, and goes whole in the commit", async () => {
    git("add", "-A"); git("commit", "--allow-empty", "-qm", "clean");
    const h = createHistory(join(project, ".flowbrain"), env)!, one = job({ id: "111111111111" }), two = job({ id: "222222222222" });
    const at = (p: string) => join(project, p), end = async (t: Job) => h.save({ ...t, status: "finished", finished: Date.now() });
    const a = await h.begin(one, project, [project]), b = await h.begin(two, project, [project]);
    await put("par/one.ts", "1\n");
    await put("par/two.ts", "2\n");
    await put("par/both.ts", "1\n");
    await a.end([at("par/one.ts"), at("par/both.ts")], [at("par/two.ts")]);
    await end(one);
    await put("par/both.ts", "1\n2\n");
    await b.end([at("par/two.ts"), at("par/both.ts")], [at("par/one.ts"), at("par/both.ts")]);
    await end(two);
    const files = async (id: string) => (await h.entry(id, NONE))!.touched.map((f) => [f.path, f.own, f.fixed ?? ""]);
    expect(await files(one.id)).toEqual([["par/both.ts", true, ""], ["par/one.ts", true, ""]]);
    expect(await files(two.id)).toEqual([["par/both.ts", true, "shared"], ["par/two.ts", true, ""]]);
    await expect(h.decide(two.id, "discarded", NONE)).rejects.toThrow(/by hand: par\/both\.ts/);
    await h.acceptAll([one.id, two.id], NONE);
    const plan = await h.planAll(NONE);
    expect(plan.whole).toEqual(["par/both.ts"]);
    expect(plan.repos[0]!.files).toEqual(["par/both.ts", "par/one.ts", "par/two.ts"]);
    await h.commitAll([one.id, two.id], "test: both", NONE);
    expect(git("show", "HEAD:par/both.ts")).toBe("1\n2");
  });

  it("without git it says that it could not compare, and keeps the rest", async () => {
    const loose = join(dir, "loose"); await mkdir(join(loose, ".flowbrain"), { recursive: true });
    const h = createHistory(join(loose, ".flowbrain"), env)!, t = job({ id: "cccccccccccc" });
    await (await h.begin(t, loose, [loose])).end([join(loose, "x.ts")]);
    await h.save({ ...t, status: "finished", finished: Date.now(), result: "ok" });
    expect(await h.entry(t.id, NONE)).toMatchObject({ compared: false, result: "ok", touched: [{ path: "x.ts", own: true, without: "ignored" }] });
  });

  it("a real request goes in from its start to its outcome, with what the agent said it edits", async () => {
    const h = createHistory(join(project, ".flowbrain"), env)!;
    const script = `require("fs").writeFileSync("src/c.ts","c\\n");console.log("Edits src/c.ts");console.log("RESULT done")`;
    const fake = { id: "fake", name: "Fake", detect: () => ({ installed: true, version: "1" }), models: () => [], build: () => ({ command: process.execPath, args: ["-e", script] }), readLine: (l: string) => (l.startsWith("RESULT ") ? { steps: [], result: l.slice(7) } : { steps: [l] }) } as unknown as AgentAdapter;
    const agent = createAgent(() => readRegistry(join(project, ".flowbrain")), { providers: [fake], history: h, reindex: async () => {} });
    const { jobs } = agent.enqueueRun({ type: "code", items: [{ id: "k", brain: "shop", file: "repo-shop:src/c.ts", from: 1, to: 1, text: "c", note: "Make it c", branch: git("symbolic-ref", "--short", "HEAD"), clone: project }] });
    for (let i = 0; i < 200 && (await agent.history!.list()).find((x) => x.id === jobs[0]!.id)?.status !== "finished"; i++) await new Promise((r) => setTimeout(r, 50));
    const e = (await agent.history!.entry(jobs[0]!.id))!;
    expect(e).toMatchObject({ status: "finished", result: "done", asked: [{ name: "repo-shop:src/c.ts#L1: Make it c" }], touched: [{ path: "src/c.ts", state: "added", own: true }] });
  }, 30_000);
});

describe("who wrote a draft", () => {
  const S = (o: Partial<HistorySummary>): HistorySummary => ({ id: "r1", type: "fidelity", label: "", brains: [], created: 100, finished: 200_000, status: "finished", asked: [], files: [], commits: 0, ...o });
  const own = { origin: "_drafts/product/feat-a.md", modified: 5_000 }, tech = { origin: "_drafts/repo-shop/technology/svc-a.md", modified: 5_000 };
  it("the request that edited it, or indexing, during a request or not; otherwise it is not known", () => {
    expect(writerOf(own, "p", [S({ files: [{ path: "p", own: true }] })])).toEqual({ kind: "request", id: "r1", created: 100 });
    expect(writerOf(tech, "p", [S({ files: [{ path: "p", own: false }] })])).toEqual({ kind: "index", id: "r1", created: 100 });
    expect(writerOf(tech, "p", [])).toEqual({ kind: "index" });
    expect(writerOf(own, "p", [])).toBeNull();
    // Written again after that request: it was someone else.
    expect(writerOf({ ...own, modified: 900_000 }, "p", [S({ files: [{ path: "p", own: true }] })])).toBeNull();
  });
});
