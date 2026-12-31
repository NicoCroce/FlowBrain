import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { readRegistry } from "@flowbrain/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { edit } from "../src/editing.js";
import { createSpecsTests, type SpecsRun } from "../src/specs-tests.js";
import { createProject, type Project } from "./changes/project.js";

let dir: string, project: Project;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "flowbrain-specs-tests-"));
  project = await createProject(dir);
}, 120_000);
afterAll(() => rm(dir, { recursive: true, force: true }));

let on = true;
const choice = { on: async () => on, set: async (x: boolean) => { on = x; } };
const service = (cache = "cache") => createSpecsTests(() => readRegistry(project.registry), { cacheDir: join(dir, cache), choice });
const ended = async (s: ReturnType<typeof service>) => {
  let run: SpecsRun = await s.last();
  for (let i = 0; run.state.status === "running" && i < 200; i++) { await new Promise((ok) => setTimeout(ok, 100)); run = await s.last(); }
  return run;
};

describe("the tests of the rules, from Specifications", () => {
  it("shows what would run before running anything", async () => {
    const s = service();
    const plan = await s.plan(undefined);
    expect(plan.state.status).toBe("never");
    expect(plan.state.command).toContain("vitest");
    expect((await s.last()).state.status).toBe("never");
  });

  // The project's fake vitest is a POSIX script, as in the tests of the changes.
  it.skipIf(process.platform === "win32")("runs them, gives each rule its result and keeps it for the next time", async () => {
    const s = service();
    await s.run(undefined);
    let run: SpecsRun = await s.last();
    for (let i = 0; run.state.status === "running" && i < 200; i++) {
      await new Promise((ok) => setTimeout(ok, 100));
      run = await s.last();
    }
    expect(run.state.status).toBe("done");
    // Only the tests that are on disk: the pause ones are of a branch that is not checked out.
    expect(run.rules).toEqual({ "api/feat-subscriptions|charges-today": [{ file: "repo-shop-api:test/renew.test.ts", case: "charges the ones that renew today", result: "passed" }] });
    await new Promise((ok) => setTimeout(ok, 200));
    expect((await service().last()).state.status).toBe("done");
  }, 60_000);

  it.skipIf(process.platform === "win32")("says the branch it ran on, and that the clone is on another one now", async () => {
    const before = await service().last();
    const api = before.where!.find((x) => x.repo === "shop-api")!;
    expect(api.commit).toMatch(/^[0-9a-f]{7,}$/);
    execFileSync("git", ["switch", "-q", "-c", "other"], { cwd: project.api });
    const after = await service().last();
    expect(after.where).toEqual(before.where);
    expect(after.now!.find((x) => x.repo === "shop-api")!.branch).toBe("other");
  });

  it.skipIf(process.platform === "win32")("runs them by itself after an agent, only what a person already ran here, and never if it was turned off", async () => {
    const s = service("again");
    // Nobody has seen the command yet.
    expect(await s.again(["api"])).toEqual({ why: "never" });
    expect((await s.last()).state.status).toBe("never");
    expect((await s.run(["api"])).auto).toBeUndefined();
    // Asked for while they run: they run again when it ends.
    expect(await s.again(["api"])).toEqual({ started: true });
    let run = await s.last();
    for (let i = 0; !(run.auto && run.state.finished) && i < 200; i++) { await new Promise((ok) => setTimeout(ok, 100)); run = await s.last(); }
    expect(run).toMatchObject({ auto: true, again: true, brains: ["api"], state: { status: "done", passed: 1 } });
    expect((await s.setAgain(false)).again).toBe(false);
    expect(await s.again(["api"])).toEqual({ why: "off" });
    await expect(s.setAgain("yes")).rejects.toThrow(/true or false/);
    on = true;
  }, 60_000);

  it.skipIf(process.platform === "win32")("breaks the rules in a copy, keeps what it found and says when it is of other code", async () => {
    const s = service("proof"), key = "api/feat-subscriptions|charges-today", at = join(project.api, "test/renew.test.ts");
    await expect(s.prove(["api"])).rejects.toThrow(/how to break it/);
    const b = { file: "repo-shop-api:src/subscription.repository.ts", find: "return r.rows;", replace: "return [];", what: "Nobody is charged" };
    const said = { type: "results" as const, brain: "api", feature: "feat-subscriptions", items: [{ id: "charges-today", tests: ["repo-shop-api:test/renew.test.ts::charges the ones that renew today"], breaks: [b] }] };
    expect((await edit(await readRegistry(project.registry), said)).change).toBe(true);
    // Another one is added to it, and the same one is not repeated.
    expect((await edit(await readRegistry(project.registry), said)).change).toBe(false);
    const done = async () => { let r = await s.last(); for (let i = 0; r.proof!.status === "running" && i < 200; i++) { await new Promise((ok) => setTimeout(ok, 100)); r = await s.last(); } return r.proof!; };
    expect((await s.prove(["api"])).proof).toMatchObject({ status: "running", total: 1 });
    // The runner of this project says that everything passes, whatever the code is.
    expect(await done()).toMatchObject({ status: "done", done: 1, rules: { [key]: [{ verdict: "not_reached", find: "return r.rows;" }] } });
    expect((await service("proof").last()).proof).toMatchObject({ status: "done", rules: { [key]: [{ verdict: "not_reached" }] } });
    await expect(s.prove(["api"])).rejects.toThrow(/already checked/);
    const text = await readFile(at, "utf8");
    await writeFile(at, `${text}// other\n`);
    expect((await s.last()).proof!.rules[key]![0]!.old).toBe(true);
    await writeFile(at, text);
    // A person says that it does not break the rule: it goes, and what was found with it too.
    await edit(await readRegistry(project.registry), { type: "break", brain: "api", feature: "feat-subscriptions", id: "charges-today", file: b.file, find: b.find, replace: b.replace });
    expect((await s.last()).proof!.rules).toEqual({});
  }, 60_000);

  it("takes only names of brains, never a path", async () => {
    await expect(service().plan(["../x"])).rejects.toThrow(/brains/);
  });
});
