import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { execute } from "../src/main.js";

/** `flowbrain architecture` and its `--check` for CI (dec. 398), with the rules read without reindexing, also by the viewer. */
let dir: string, reg: string;
const w = async (path: string, text: string) => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), text);
};
const run = (...args: string[]) => execute([...args, "--root", reg, "--lang", "en"], {}, dir);
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "flowbrain-arch-cli-"));
  reg = join(dir, ".flowbrain");
  await w("repos/api/package.json", '{ "name": "api" }');
  await w("repos/api/src/domain/order.ts", 'import { save } from "../data/save.repository";\nexport const order = () => save;\n');
  await w("repos/api/src/data/save.repository.ts", 'import { order } from "../domain/order";\nexport const save = () => order;\n');
  await w(".flowbrain/flowbrain.yaml", "version: 1\nbrains:\n  - name: api\n    repos: [{ path: ../repos/api }]\n");
  await run("brains", "apply");
}, 60_000);
afterAll(() => rm(dir, { recursive: true, force: true }));

it("the answer; without rules the check passes and says there are none", async () => {
  expect(JSON.parse((await run("architecture")).stdout)).toMatchObject({ summary: { cycles: 1, rules: 0 }, cycles: [{ files: ["repo-api:src/data/save.repository.ts", "repo-api:src/domain/order.ts"] }] });
  const r = await run("architecture", "--check");
  expect([r.code, r.stdout]).toEqual([0, expect.stringContaining("the project declares no rules")]);
});

it("with rules, the check names who breaks each one and fails; a rule that cannot be read fails too", async () => {
  await w(".flowbrain/api/architecture.yaml", "cycles: forbid\nrules:\n  - { from: domain, not: data, why: no database }\n");
  const r = await run("architecture", "--check");
  expect(r.code).toBe(1);
  expect(r.stdout).toContain("domain must not depend on data (no database)\n  repo-api:src/domain/order.ts#L1 → repo-api:src/data/save.repository.ts\n");
  expect(r.stdout).toContain("rules: 1, violations: 1, forbidden cycles: 1");
  await run("brains", "viewer");
  expect(await readFile(join(reg, "flowbrain.html"), "utf8")).toContain('"w":"no database"');
  await w(".flowbrain/api/architecture.yaml", "rules:\n  - { from: domian, not: data }\n");
  const bad = await run("architecture", "--check");
  expect([bad.code, bad.stderr]).toEqual([1, expect.stringContaining("rule 1: domian is neither a layer")]);
});
