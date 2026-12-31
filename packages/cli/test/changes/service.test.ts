import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile, rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileDir, readRegistry, type AnalysisAnswer, type ChangeAnalysis, type ChangesList } from "@flowbrain/core";
import { readChanges } from "../../src/changes/list.js";
import { planAll } from "../../src/changes/tests-run.js";
import { createChangesService, type ChangesService } from "../../src/changes/service.js";
import { createViewerServer } from "../../src/viewer-server.js";
import type { Agent } from "../../src/agent.js";
import { createProject, type Project } from "./project.js";

/** The whole path with real git repos, only with the hosts' answer faked: list, detail, analysis in a copy, tests and map. */
let dir: string, p: Project, s: ChangesService, list: ChangesList;
const refs = (repo: string) => execFileSync("git", ["for-each-ref", "refs/heads", "refs/remotes", "refs/tags"], { cwd: repo, encoding: "utf8" }) + execFileSync("git", ["status", "--porcelain"], { cwd: repo, encoding: "utf8" }) + execFileSync("git", ["worktree", "list"], { cwd: repo, encoding: "utf8" });
const until = async <T>(f: () => Promise<T | null>): Promise<T> => {
  for (let i = 0; i < 600; i++) { const r = await f(); if (r !== null) return r; await new Promise((ok) => setTimeout(ok, 100)); }
  throw new Error("too long");
};
/** Swaps the file in one step: the service may be reading the page in the background, and a half-written one fails the analysis. */
const replace = async (path: string, text: string) => {
  await writeFile(`${path}.tmp`, text);
  await rename(`${path}.tmp`, path);
};
const analyzed = (id: string) => until<ChangeAnalysis>(async () => {
  const a: AnalysisAnswer = await s.analysis(id);
  if (a.status === "failed") throw new Error(a.error);
  return a.status === "done" && a.analysis.run.status !== "running" ? a.analysis : null;
});
const idOf = (n: number) => list.changes.find((c) => c.number === n)!.id;
const check = (a: { checks: ChangeAnalysis["checks"] }, id: string) => a.checks.find((c) => c.id === id)!;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "fb-service-"));
  p = await createProject(dir);
  s = createChangesService(() => readRegistry(p.registry), { cacheDir: join(dir, "cache"), parts: { read: (r) => readChanges(r, { prs: p.prs }) } });
  list = await s.list();
}, 180_000);
afterAll(async () => { s.close(); await rm(dir, { recursive: true, force: true }); });

describe("changes service", () => {
  it("lists pull requests of both hosts, branches without one and worktrees", () => {
    expect(list.repos.map((r) => [r.name, r.provider, r.prsError])).toEqual([["shop-web", "bitbucket", null], ["shop-api", "github", null]]);
    expect(list.changes.map((c) => [c.number, c.kinds.join(), c.title]).sort()).toEqual([
      [211, "pr", "Screen to pause the subscription"], [84, "pr", "Pause and resume a subscription"],
      [null, "branch", "feat/price-filter"], [null, "branch,worktree", "fix/retry"],
    ].sort());
  });

  it("gives the detail and the diff without waiting for the analysis, and the related pull request of the other host", async () => {
    const d = await s.detail(idOf(84));
    expect(d.files.map((f) => f.path)).toEqual(["src/subscription.controller.ts", "src/subscription.repository.ts", "src/subscription.service.ts", "test/pause.test.ts"]);
    expect(d.related).toEqual([{ id: idOf(211), title: "Screen to pause the subscription", number: 211, repoName: "shop-web", provider: "bitbucket" }]);
    // Against the branch it goes into: nothing to solve, and how much each part of it is.
    expect(d.into).toEqual({ behind: 0, conflicts: [] });
    expect(d.files.map((f) => f.kind)).toEqual(["product", "product", "product", "test"]);
    const f = await s.diff(idOf(84), "src/subscription.repository.ts", false);
    expect(f.lines.some((l) => l.k === "-" && l.text.includes("return r.rows;"))).toBe(true);
  });

  it("finds the use cases it changes, the rules without a test and the chain across repos, leaving the clones as they were", async () => {
    const before = [refs(p.api), refs(p.web)];
    const a = await analyzed(idOf(84));
    expect([refs(p.api), refs(p.web)]).toEqual(before);
    expect(a.cases.map((c) => c.name).sort()).toEqual(["Charge the monthly renewal", "Pause a subscription", "Resume a subscription"]);
    expect(a.cases.flatMap((c) => c.rules.filter((r) => r.missing).map((r) => r.id)).sort()).toEqual(["keeps-price", "skips-paused"]);
    expect(check(a, "rules")).toMatchObject({ state: "unmet", data: { missing: 2, total: 5 } });
    expect(check(a, "tests").state).toBe("unknown");
    expect(a.run.command).toContain("test/pause.test.ts test/renew.test.ts");
    // The endpoints only exist in the pull request: the front end that calls them joins them in the map.
    expect(a.map.brains).toEqual(["web", "api"]);
    const names = a.map.nodes.map((n) => `${n.brain}:${n.state}:${n.name}`);
    expect(names).toContain("web:related:usePause");
    expect(a.map.nodes.filter((n) => n.brain === "api" && n.state === "changed").length).toBeGreaterThan(4);
    expect(a.map.edges.some((e) => e.crosses)).toBe(true);
    // The screen lives in the other repo: it is part of what the change reaches.
    expect(a.reach).toMatchObject({ level: "high", otherRepos: ["web"], screens: [{ name: "/subscription (web)" }] });
    expect((await s.list()).changes.find((c) => c.number === 84)!.state).toBe("problems");
  }, 120_000);

  it("says which tests that were already there it alters, and a person says they are right as they are now", async () => {
    const id = idOf(84), a = await analyzed(id);
    // Its test file is new: what was there is as it was.
    expect(a.altered).toEqual([]);
    expect(check(a, "existing")).toMatchObject({ state: "met", data: { total: 0 } });
    const other = list.changes.find((c) => c.title === "fix/retry")!.id, wt = list.changes.find((c) => c.title === "fix/retry")!.worktree!.path;
    const file = join(wt, "test/renew.test.ts"), was = await readFile(file, "utf8");
    try {
      await writeFile(file, was.replace("subscriptions.renew()", "subscriptions.cancel()"));
      await s.reanalyze(other);
      const b = await analyzed(other);
      expect(b.altered).toMatchObject([{ level: "checks", what: "edited", file: "test/renew.test.ts", brain: "api" }]);
      const key = b.altered[0]!.key;
      expect(check(b, "existing")).toMatchObject({ state: "unmet", data: { total: 1, pending: 1, first: 1 } });
      // Its code can be asked for, to select a part of it.
      expect((await s.code(other, "test/renew.test.ts", null)).changed).toBe(true);
      await expect(s.review(other, ["nope"], true)).rejects.toThrow("not what the change alters now");
      await expect(s.review(other, [], true)).rejects.toThrow();
      expect(check(((await s.review(other, [key], true)) as { analysis: ChangeAnalysis }).analysis, "existing")).toMatchObject({ state: "met", data: { pending: 0 } });
      await s.reanalyze(other);
      expect(check(await analyzed(other), "existing").state).toBe("met");
      await s.review(other, [key], false);
      expect(check(await analyzed(other), "existing").state).toBe("unmet");
    } finally {
      await writeFile(file, was);
      await s.reanalyze(other);
    }
  }, 120_000);

  it("gives the code of a rule and the block of its test, as the change leaves them", async () => {
    const a = await analyzed(idOf(84));
    const rule = a.cases.find((c) => c.name === "Pause a subscription")!.rules[0]!;
    expect(rule.code).toMatchObject([{ path: "src/subscription.service.ts", line: 8 }]);
    expect(rule.code[0]!.from).toBeLessThanOrEqual(8);
    expect(rule.code[0]!.to).toBeGreaterThanOrEqual(8);
    expect(rule.tests[0]).toMatchObject({ file: "test/pause.test.ts", line: 2 });
    const c = await s.code(idOf(84), "test/pause.test.ts", 2);
    expect(c).toMatchObject({ changed: true, block: { from: 2, to: 2 } });
    expect(c.lines.find((l) => l.n === 2)!.text).toContain("pauses a subscription");
    // One the change does not touch is read too.
    expect(await s.code(idOf(84), "test/renew.test.ts", 1)).toMatchObject({ changed: false });
  }, 120_000);

  it("a rule a person says needs no test stops being missing, in the analysis already done", async () => {
    const path = join(p.registry, "api/product/feat-subscriptions.md"), page = await readFile(path, "utf8");
    expect(check(await analyzed(idOf(84)), "rules")).toMatchObject({ data: { missing: 2 } });
    try {
      await replace(path, page.replace('text: "On resuming it keeps its price."', 'text: "On resuming it keeps its price."\n    manual: "checked by hand"'));
      await compileDir(join(p.registry, "api"));
      await s.marksChanged();
      const a = await analyzed(idOf(84));
      expect(check(a, "rules")).toMatchObject({ state: "unmet", data: { missing: 1, total: 5 } });
      expect(a.cases.flatMap((c) => c.rules).find((r) => r.id === "keeps-price")).toMatchObject({ manual: "checked by hand", missing: false });
    } finally {
      await replace(path, page);
      await compileDir(join(p.registry, "api"));
      await s.marksChanged();
    }
    expect(check(await analyzed(idOf(84)), "rules")).toMatchObject({ data: { missing: 2 } });
  }, 120_000);

  it("a test the agent wrote with another branch active is said to be there: the change goes on without it", async () => {
    const path = join(p.registry, "api/product/feat-subscriptions.md"), page = await readFile(path, "utf8");
    const rule = async () => (await analyzed(idOf(84))).cases.flatMap((c) => c.rules).find((r) => r.id === "keeps-price")!;
    expect((await rule()).elsewhere).toBeUndefined();
    try {
      await replace(path, page.replace('text: "On resuming it keeps its price."', 'text: "On resuming it keeps its price."\n    tests: ["repo-shop-api:test/renew.test.ts::charges the ones that renew today"]'));
      await compileDir(join(p.registry, "api"));
      await s.projectChanged();
      expect(await rule()).toMatchObject({ missing: true, elsewhere: [{ file: "repo-shop-api:test/renew.test.ts", name: "charges the ones that renew today" }] });
      expect(check(await analyzed(idOf(84)), "rules")).toMatchObject({ state: "unmet", data: { missing: 2 } });
    } finally {
      await replace(path, page);
      await compileDir(join(p.registry, "api"));
      await s.projectChanged();
    }
    expect((await rule()).elsewhere).toBeUndefined();
  }, 120_000);

  it("what is written in a branch that is active counts at once, without refreshing the list", async () => {
    const c = list.changes.find((x) => x.title === "feat/price-filter")!, top = list.repos.find((r) => r.id === c.repo)!.path;
    const g = (...xs: string[]) => execFileSync("git", ["-C", top, ...xs], { encoding: "utf8" }).trim(), was = g("symbolic-ref", "--short", "HEAD"), file = join(top, "test-new.test.ts");
    expect((await s.detail(c.id)).includesUncommitted).toBe(false);
    try {
      g("switch", "-q", "feat/price-filter");
      await writeFile(file, 'it("filters", () => {});\n');
      const d = await s.detail(c.id);
      expect(d.includesUncommitted).toBe(true);
      expect(d.files.map((f) => f.path)).toContain("test-new.test.ts");
      expect((await analyzed(c.id)).testFiles.map((f) => f.path)).toContain("test-new.test.ts");
    } finally {
      await rm(file, { force: true });
      g("switch", "-q", was);
    }
    expect((await s.detail(c.id)).includesUncommitted).toBe(false);
  }, 120_000);

  // The fake runner is a script with a shebang: Windows does not start it.
  it.skipIf(process.platform === "win32")("runs its tests only when asked, and crosses results and coverage with rules, cases and map", async () => {
    const started = await s.runTests(idOf(84));
    expect(started.status).toBe("running");
    // From the start to the end it never says that nothing ran, not even while the results are being crossed.
    const said = new Set<string>();
    for (let x = await s.analysis(idOf(84)); ; x = await s.analysis(idOf(84))) {
      if (x.status !== "done") throw new Error(x.status);
      said.add(x.analysis.run.status);
      if (x.analysis.run.status !== "running") break;
      await new Promise((ok) => setTimeout(ok, 2));
    }
    expect([...said]).toEqual(["running", "done"]);
    const a = await until<ChangeAnalysis>(async () => { const x = await analyzed(idOf(84)); return x.run.status === "done" && x.coverage.changed ? x : null; });
    expect(a.run).toMatchObject({ passed: 3, failed: 0 });
    expect(a.failures).toEqual([]);
    await expect(s.failure(idOf(84), "nope")).rejects.toThrow("not in the last run");
    expect(a.cases.find((c) => c.name === "Pause a subscription")!.rules[0]!.tests).toMatchObject([{ name: "pauses a subscription", result: "passed", change: "added" }]);
    expect(a.coverage.changed!.covered).toBeLessThan(a.coverage.changed!.total);
    const byName = (n: string) => a.cases.find((c) => c.name === n)!.coverage!;
    expect(byName("Pause a subscription").covered).toBe(byName("Pause a subscription").total);
    expect(byName("Resume a subscription").covered).toBeLessThan(byName("Resume a subscription").total);
    expect(check(a, "coverage").state).toBe("unmet");
    expect(a.map.nodes.some((n) => n.coverage && n.coverage.covered < n.coverage.total)).toBe(true);
  }, 60_000);

  it("a command the profile gives runs only once a person approves it as they saw it, and then it says it worked", async () => {
    const path = join(p.registry, "api/profiles/repo-shop-api.yaml"), id = idOf(84), old = await readFile(path, "utf8").catch(() => null);
    const write = (word: string) => writeFile(path, JSON.stringify({ version: 1, tests: [{
      id: "unit", engine: "Spec", files: "test/**", needs: ["Ruby"], results: { format: "rspec" }, evidence: [{ file: "package.json", contains: '"name"' }],
      all: `node -e 'process.stdout.write(JSON.stringify({version:"1",examples:[{file_path:"test/pause.test.ts",full_description:"pauses a subscription",status:"${word}"}]}))'`,
    }] }));
    // As if FlowBrain did not recognize the runner: the profile's is the only one.
    const parts = { read: (r: Parameters<typeof readChanges>[0]) => readChanges(r, { prs: p.prs }), plan: ((f, ts, o) => planAll(f, ts, { ...o, engines: (o.engines ?? []).map((x) => ({ ...x, ref: { ...x.ref, approved: true } })) })) as typeof planAll };
    const own = createChangesService(() => readRegistry(p.registry), { cacheDir: join(dir, "cache-engines"), auto: false, parts });
    const done = () => until<ChangeAnalysis>(async () => { const a = await own.analysis(id); if (a.status === "failed") throw new Error(a.error); return a.status === "done" && a.analysis.run.status !== "running" ? a.analysis : null; });
    try {
      await mkdir(dirname(path), { recursive: true });
      await write("passed");
      const before = (await done()).run, hash = before.engines![0]!.hash;
      expect(before).toMatchObject({ status: "never", engines: [{ repo: "repo-shop-api", name: "Spec", needs: ["Ruby"], tried: null }] });
      await expect(own.runTests(id)).rejects.toThrow("nobody approved");
      await expect(own.runTests(id, ["nope"])).rejects.toThrow("nobody approved");
      // It changed after it was shown: what they saw is not what would run.
      await write("failed");
      await expect(own.runTests(id, [hash])).rejects.toThrow("changed in the profile");
      await write("passed");
      await done();
      await own.runTests(id, [hash]);
      const after = await done();
      expect(after.run).toMatchObject({ status: "done", passed: 1 });
      expect(after.cases.flatMap((c) => c.rules.flatMap((r) => r.tests)).find((t) => t.name === "pauses a subscription")).toMatchObject({ result: "passed" });
      expect((await own.analysis(id) as { analysis: ChangeAnalysis }).analysis.run.engines).toMatchObject([{ tried: { passed: 1, failed: 0 } }]);
      // Approved here, it does not ask again.
      expect((await own.runTests(id)).status).toBe("running");
      await done();
      const ask = await own.engineRequest(id);
      expect(ask.brains).toEqual(["api"]);
      expect(ask.request).toContain("Profile: `.flowbrain/api/profiles/repo-shop-api.yaml`");
      expect(ask.request).toContain("- test/pause.test.ts");
    } finally {
      own.close();
      if (old === null) await rm(path, { force: true }); else await writeFile(path, old);
      await rm(join(p.registry, "api/_build/test-engines.json"), { force: true });
    }
  }, 120_000);

  it("analyzes a worktree with its uncommitted files, and again when they change", async () => {
    const id = list.changes.find((c) => c.title === "fix/retry")!.id;
    const a = await analyzed(id);
    expect(a.state).toBe("none");
    expect(a.withoutCase.map((x) => x.path).sort()).toEqual(["src/extra.ts", "src/retry.ts"]);
  }, 60_000);

  it("asks an agent to describe what a change adds only with its branch active in the folder", async () => {
    await expect(s.describeRequest(idOf(84))).rejects.toThrow(/switch your folder to the branch/);
    const worktree = list.changes.find((c) => c.title === "fix/retry")!.id;
    await expect(s.describeRequest(worktree)).rejects.toThrow(/switch your folder|no product code/);
  });

  it("does not take a path, an unknown change or a file outside the change", async () => {
    await expect(s.detail("/etc/passwd")).rejects.toThrow(/no such change/);
    await expect(s.diff(idOf(84), "../../../etc/passwd", true)).rejects.toThrow();
    await expect(s.diff(idOf(84), "src/db.ts", true)).rejects.toThrow();
    // The code shown in place: only of the files its rules name.
    await analyzed(idOf(84));
    for (const path of ["../../../etc/passwd", "src/db.ts", ".env", null]) await expect(s.code(idOf(84), path, null)).rejects.toThrow(/no rule of this change names that file/);
  });

  it("its code can be changed only with its branch active in the clone, and the server asks git again", async () => {
    const g = (...a: string[]) => execFileSync("git", a, { cwd: p.api, encoding: "utf8" }).trim();
    const asked: unknown[] = [];
    const agent = { unavailable: () => null, look: async () => {}, notReady: () => null, providers: () => [], list: () => [], runs: () => [], enqueueRun: (x: unknown) => { asked.push(x); return { run: {}, jobs: [] }; } } as unknown as Agent;
    const v = createViewerServer(p.registry, { changes: s, agent });
    await new Promise<void>((ok) => v.server.listen(0, "127.0.0.1", () => ok()));
    const was = g("symbolic-ref", "--short", "HEAD"), id = idOf(84);
    const sel = { id: "a", change: id, brain: "api", file: "repo-shop-api:src/subscription.service.ts", path: "src/subscription.service.ts", from: 8, to: 9, text: "x", note: " Check it twice " };
    const send = async (o: object = {}) => { const r = await fetch(v.url() + "api/agent/run", { method: "POST", headers: { "x-flowbrain-token": v.token, "content-type": "application/json" }, body: JSON.stringify({ type: "code", items: [{ ...sel, ...o }] }) }); return [r.status, ((await r.json()) as { error?: string }).error ?? ""] as const; };
    try {
      await analyzed(id);
      expect((await s.detail(id)).editable).toEqual({ ok: false, branch: "feat/pause-subscription", current: was, why: "other_branch" });
      expect(await send()).toEqual([409, `to change its code the branch feat/pause-subscription has to be the active one, and ${was} is`]);
      g("switch", "-q", "feat/pause-subscription");
      expect((await s.detail(id)).editable).toEqual({ ok: true, branch: "feat/pause-subscription", current: "feat/pause-subscription" });
      expect((await send())[0]).toBe(200);
      expect(asked).toMatchObject([{ type: "code", items: [{ id: "a", branch: "feat/pause-subscription", note: "Check it twice", from: 8 }] }]);
      // Only a file that a rule of the change names, and the one it says it is.
      expect((await send({ path: "src/db.ts", file: "repo-shop-api:src/db.ts" }))[0]).toBe(400);
      expect((await send({ file: "repo-shop-api:src/db.ts" }))[0]).toBe(400);
      expect((await send({ file: "repo-shop-api:../x.ts" }))[0]).toBe(400);
      expect((await send({ note: " " }))[0]).toBe(400);
      expect((await send({ from: 9, to: 8 }))[0]).toBe(400);
      // The same branch, but a step behind what is being reviewed.
      g("reset", "-q", "--hard", "HEAD~1");
      expect((await s.detail(id)).editable).toMatchObject({ ok: false, why: "behind" });
      expect(asked).toHaveLength(1);
      g("reset", "-q", "--hard", "origin/feat/pause-subscription");
    } finally {
      g("switch", "-q", was);
      await new Promise((ok) => v.server.close(ok));
    }
  }, 120_000);

  it("is served with the page's token only", async () => {
    const v = createViewerServer(p.registry, { changes: s });
    await new Promise<void>((ok) => v.server.listen(0, "127.0.0.1", () => ok()));
    try {
      const get = (path: string, token = v.token) => fetch(v.url() + path, { headers: { "x-flowbrain-token": token } });
      expect((await get("api/changes", "no")).status).toBe(403);
      expect(((await (await get("api/changes")).json()) as ChangesList).changes).toHaveLength(4);
      expect((await get(`api/changes/detail?id=${encodeURIComponent(idOf(84))}`)).status).toBe(200);
      expect((await get("api/changes/detail?id=nope")).status).toBe(404);
      expect((await get("api/changes/tests")).status).toBe(404);
    } finally {
      await new Promise((ok) => v.server.close(ok));
    }
  });

  // Last: it turns the registry into a repo of its own, as a brain shared by several repos is.
  it("with the brain in another repo, a person can choose the branch its rules come from", async () => {
    const id = idOf(84);
    // The server of the test above closed the shared service.
    s = createChangesService(() => readRegistry(p.registry), { cacheDir: join(dir, "cache"), parts: { read: (r) => readChanges(r, { prs: p.prs }) } });
    list = await s.list();
    await analyzed(id); // Done before the repo exists: what follows analyzes it again.
    await expect(s.chooseRulesBranch(id, "api", "x")).rejects.toThrow(/do not come from another repository/);
    const hub = (...args: string[]) => execFileSync("git", ["-C", p.registry, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8" }).trim();
    hub("init", "-q", "-b", "main");
    await writeFile(join(p.registry, ".gitignore"), "*/_build/\n");
    hub("add", "-A");
    hub("commit", "-q", "-m", "brain");
    hub("branch", "docs/rules");
    await s.reanalyze(id);
    expect((await analyzed(id)).rulesFrom).toEqual([{ brain: "api", branch: null, by: null, branches: ["docs/rules"] }]);
    await expect(s.chooseRulesBranch(id, "api", "nope")).rejects.toThrow(/no such branch/);
    await s.chooseRulesBranch(id, "api", "docs/rules");
    expect((await analyzed(id)).rulesFrom).toMatchObject([{ branch: "docs/rules", by: "chosen" }]);
    await s.chooseRulesBranch(id, "api", null);
    expect((await analyzed(id)).rulesFrom).toMatchObject([{ branch: null }]);
  }, 120_000);
});
