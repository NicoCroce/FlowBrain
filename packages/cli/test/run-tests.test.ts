import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readRegistry } from "@flowbrain/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requestPermissions } from "../src/agent.js";
import { mayDo } from "../src/acp.js";
import { runTestFiles } from "../src/run-tests.js";
import { createProject, type Project } from "./changes/project.js";

let dir: string, project: Project;
beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "flowbrain-run-tests-")); project = await createProject(dir); }, 120_000);
afterAll(() => rm(dir, { recursive: true, force: true }));
const run = async (refs: string[], cwd = dir, brain?: string) => runTestFiles(await readRegistry(project.registry), refs, cwd, brain ? { brain } : {});

describe("flowbrain test", () => {
  it.skipIf(process.platform === "win32")("runs a file however it is named, with the runner of its repo", async () => {
    for (const [ref, cwd] of [["repo-shop-api:test/renew.test.ts::charges the ones that renew today", dir], ["test/renew.test.ts", project.api], ["repos/shop-api/test/renew.test.ts", dir], [join(project.api, "test/renew.test.ts"), dir], ["test/renew.test.ts", dir]] as const) {
      const r = await run([ref], cwd);
      expect(r).toMatchObject({ ok: true });
      expect(r.text).toContain("repo-shop-api: 1 passed, 0 failed");
      expect(r.text).toContain("✔ charges the ones that renew today");
    }
  }, 60_000);
  it("says what is wrong with what it was given, and never leaves the project's repos", async () => {
    await expect(run([])).rejects.toThrow(/which test files/);
    await expect(run(["repo-shop-api:../../secret.test.ts"])).rejects.toThrow(/is not a file of a repo/);
    await expect(run(["/etc/hosts"])).rejects.toThrow(/is not a file of a repo/);
    await expect(run(["repo-shop-api:test"])).rejects.toThrow(/is a folder/);
    await expect(run(["repo-shop-api:test/renew.test.ts"], dir, "web")).rejects.toThrow(/is not a file of a repo/);
  });
  it("the agents that write or fix tests may run it, and those that do not, may not", () => {
    const may = (type: Parameters<typeof requestPermissions>[0]) => mayDo({ kind: "execute", rawInput: { command: "flowbrain test repo-shop-api:test/renew.test.ts" } }, { prompt: "", cwd: dir, extraFolders: [], ...requestPermissions(type, [], [project.api]) });
    expect([may("test"), may("code"), may("repair"), may("fidelity"), may("write")]).toEqual([true, true, true, false, false]);
  });
});
