import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readRegistry, type ChangeAnalysis } from "@flowbrain/core";
import { applyBrain } from "../../src/brains.js";
import { readChanges } from "../../src/changes/list.js";
import { createChangesService, partsOfChange, type ChangesService } from "../../src/changes/service.js";
import { FAKE_VITEST, git } from "./project.js";

/**
 * One git repo with a front end and a back end in `packages/`, each one the repo of its own brain. The branch touches both,
 * and a file with the same path in the two packages.
 */
let dir: string, mono: string, registry: string, s: ChangesService;
const w = async (path: string, lines: string[] | string) => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), typeof lines === "string" ? lines : lines.join("\n") + "\n");
};
const commit = (text: string) => { git(mono, "add", "-A"); git(mono, "commit", "-q", "-m", text); };
const until = async (id: string, ok: (a: ChangeAnalysis) => boolean = () => true): Promise<ChangeAnalysis> => {
  for (let i = 0; i < 600; i++) {
    const a = await s.analysis(id);
    if (a.status === "failed") throw new Error(a.error);
    if (a.status === "done" && a.analysis.run.status !== "running" && ok(a.analysis)) return a.analysis;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("too long");
};
const ROUTER = (more: string[]) => ['import { Router, type Request, type Response } from "express";', 'import { total } from "./util";', "export async function listOrders(req: Request, res: Response) { res.json(total()); }", ...more.slice(0, 1), "export const router = Router();", 'router.get("/orders", listOrders);', ...more.slice(1)];
const branch = async (name: string) => (await s.list()).changes.find((c) => c.branch === name)!.id;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "fb-mono-"));
  mono = join(dir, "mono");
  registry = join(dir, ".flowbrain");
  await mkdir(mono, { recursive: true });
  git(mono, "init", "-q", "-b", "main");
  await w("mono/.gitignore", "node_modules\n");
  await w("mono/README.md", "Shop\n");
  for (const p of ["web", "api"]) {
    await w(`mono/packages/${p}/node_modules/.bin/vitest`, FAKE_VITEST);
    await chmod(join(mono, `packages/${p}/node_modules/.bin/vitest`), 0o755);
    await w(`mono/packages/${p}/node_modules/vitest/package.json`, '{ "name": "vitest", "version": "3.0.0" }');
    await w(`mono/packages/${p}/node_modules/@vitest/coverage-v8/package.json`, '{ "name": "@vitest/coverage-v8", "version": "3.0.0" }');
  }
  await w("mono/packages/web/package.json", '{ "name": "web", "dependencies": { "react": "19", "react-router-dom": "7" }, "devDependencies": { "vitest": "3" } }');
  await w("mono/packages/web/src/App.tsx", ['import { Route, Routes } from "react-router-dom";', 'import { Orders } from "./Orders";', "export function App() {", '  return <Routes><Route path="/orders" element={<Orders />} /></Routes>;', "}"]);
  await w("mono/packages/web/src/Orders.tsx", ['import { useOrders } from "./util";', "export function Orders() {", "  useOrders();", "  return <div>orders</div>;", "}"]);
  await w("mono/packages/web/src/util.ts", ["const API_URL = import.meta.env.VITE_API_URL;", "export async function useOrders() {", "  return fetch(`${API_URL}/orders`);", "}"]);
  await w("mono/packages/api/package.json", '{ "name": "api", "dependencies": { "express": "4", "pg": "8" }, "devDependencies": { "vitest": "3" } }');
  await w("mono/packages/api/src/router.ts", ROUTER([]));
  await w("mono/packages/api/src/util.ts", ['import { Pool } from "pg";', "const pool = new Pool();", "export function total() {", '    return pool.query("SELECT id FROM orders");', "}"]);
  commit("Orders");

  await w(".flowbrain/flowbrain.yaml", ["version: 1", "brains:", "  - name: web", "    repos: [{ path: ../mono/packages/web }]", "  - name: api", "    repos: [{ path: ../mono/packages/api }]", "communication:", "  - { between: [web, api], active: true }"]);
  const apply = async () => { for (const b of (await readRegistry(registry)).brains) { const r = await applyBrain(b); expect([...r.errors, ...r.repos.filter((x) => x.error)]).toEqual([]); } };
  await apply();
  await w(".flowbrain/api/product/feat-orders.md", ["---", "id: feat-orders", "type: feat", "name: Orders", "summary: Orders.", "code:", "  - repo-api:src", "cases:", "  - { id: total, name: See the total, specs: [adds-up] }", "specs:", "  - id: adds-up", '    text: "The total adds every order."', "    type: business", "    files:", '      - "repo-api:src/util.ts#L4"', "---", "", "Orders."]);
  await apply();

  git(mono, "checkout", "-q", "-b", "feat/both");
  await w("mono/packages/web/src/util.ts", ["const API_URL = import.meta.env.VITE_API_URL;", "export async function useOrders() {", "    const url = `${API_URL}/orders`;", "    return fetch(url);", "}"]);
  await w("mono/packages/web/test/util.test.ts", ['it("asks for the orders", () => {});']);
  await w("mono/packages/api/src/util.ts", ['import { Pool } from "pg";', "const pool = new Pool();", "export function total() {", "    const two = 2; // never", '    return pool.query("SELECT id, price FROM orders LIMIT $1", [two]);', "}"]);
  await w("mono/packages/api/test/util.test.ts", ['it("adds the orders", () => {});']);
  await w("mono/README.md", "Shop with orders\n");
  commit("Both packages");
  git(mono, "checkout", "-q", "main");
  git(mono, "checkout", "-q", "-b", "docs/readme");
  await w("mono/README.md", "Only text\n");
  commit("Text");
  git(mono, "checkout", "-q", "main");
  s = createChangesService(() => readRegistry(registry), { cacheDir: join(dir, "cache"), parts: { read: (r) => readChanges(r, { prs: { open: async () => [] } }) } });
}, 180_000);
afterAll(async () => { s?.close(); await rm(dir, { recursive: true, force: true }); });

describe("changes of a monorepo", () => {
  it("is one repo of the list, with the folder each brain indexes", async () => {
    const r = await readChanges(await readRegistry(registry), { prs: { open: async () => [] } });
    expect(r.list.repos.map((x) => [x.name, x.brains])).toEqual([["mono", ["web", "api"]]]);
    expect(r.targets.get(await branch("feat/both"))!.parts).toEqual([{ brain: "web", repoId: "repo-web", prefix: "packages/web" }, { brain: "api", repoId: "repo-api", prefix: "packages/api" }]);
  });

  it("analyzes each package in its brain and joins them in one answer, with the paths of git", async () => {
    const before = git(mono, "status", "--porcelain") + git(mono, "rev-parse", "HEAD");
    const a = await until(await branch("feat/both"));
    expect(git(mono, "status", "--porcelain") + git(mono, "rev-parse", "HEAD")).toBe(before);
    expect(a.cases.map((c) => [c.name, c.files])).toEqual([["See the total", ["packages/api/src/util.ts"]]]);
    expect(a.withoutCase.map((x) => x.path)).toEqual(["packages/web/src/util.ts"]);
    expect(a.testFiles.map((x) => x.path)).toEqual(["packages/api/test/util.test.ts", "packages/web/test/util.test.ts"]);
    expect(a.map.brains).toEqual(["web", "api"]);
    expect([...new Set(a.map.nodes.filter((n) => n.state === "changed").map((n) => `${n.brain} ${n.file}`))].sort()).toEqual(["api packages/api/src/util.ts", "web packages/web/src/util.ts"]);
    expect(a.map.edges.some((e) => e.crosses)).toBe(true);
    // The screen is in a package of the same change: it is reached, and it is not "another repo".
    expect(a.reach.screens.map((x) => x.id.split("/")[0])).toContain("web");
    expect(a.reach.otherRepos).toEqual([]);
    expect(a.notices.filter((n) => n.startsWith("files outside every folder"))).toEqual([expect.stringContaining("README.md")]);
    expect(a.run.command).toContain("cd packages/api && ");
    expect(a.run.command).toContain("cd packages/web && ");
  }, 120_000);

  it.skipIf(process.platform === "win32")("runs the tests of every package and gives each file its own coverage", async () => {
    const id = await branch("feat/both");
    expect((await s.runTests(id)).status).toBe("running");
    const a = await until(id, (x) => x.run.status === "done" && x.coverage.changed !== null);
    expect(a.run).toMatchObject({ passed: 2, failed: 0 });
    // Both reports say `src/util.ts`.
    expect(a.coverage.files).toMatchObject({ "packages/api/src/util.ts": { covered: 1, total: 2 }, "packages/web/src/util.ts": { covered: 2, total: 2 } });
    expect(a.cases[0]!.coverage).toEqual({ covered: 1, total: 2 });
  }, 60_000);

  it("a change outside every package is told, not failed", async () => {
    const a = await until(await branch("docs/readme"));
    expect(a).toMatchObject({ cases: [], reach: { level: "low" } });
    expect(a.notices).toEqual(expect.arrayContaining([expect.stringMatching(/files outside every folder the brains index.*README\.md/)]));
    expect(a.notices.join("\n")).not.toContain("risk needs");
  }, 60_000);

  it("a package with no index is told; with none indexed it says what to run", () => {
    const t = { id: "x", brain: "web", brains: ["web"], repoId: null, name: "mono", clone: "/x", base: null, head: "", checkout: null, uncommitted: false };
    expect(() => partsOfChange({ ...t, parts: [{ brain: "web", repoId: null, prefix: "packages/web" }] }, [])).toThrow(/not indexed yet/);
    const r = partsOfChange({ ...t, parts: [{ brain: "web", repoId: null, prefix: "packages/web" }, { brain: "api", repoId: "repo-api", prefix: "packages/api" }] }, ["packages/web/a.ts", "packages/api/b.ts"]);
    expect(r.own.map((x) => x.part.prefix)).toEqual(["packages/api"]);
    expect(r.notices).toEqual([expect.stringContaining("packages/web is not indexed yet")]);
  });
});
