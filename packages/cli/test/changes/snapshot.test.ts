import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readRegistry, writeAtomic, type Registry } from "@flowbrain/core";
import { applyBrain } from "../../src/brains.js";
import { pairedPages } from "../../src/changes/paired.js";
import { changeSnapshot, copyLive, pruneSnapshots } from "../../src/changes/snapshot.js";
import type { ChangeTarget } from "../../src/changes/target.js";
import { indexedRepos } from "../../src/state.js";

/** A repo with a back end, its brain indexed at `main`, and a branch `feat` that adds an endpoint. */

let dir: string, repo: string, reg: string, cache: string, registry: Registry, repoId: string, main: string, feat: string;
const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } }).trim();
const w = async (path: string, text: string) => {
  await mkdir(dirname(join(repo, path)), { recursive: true });
  await writeFile(join(repo, path), text);
};
const MAIN = [
  'import { Router, type Request, type Response } from "express";',
  "export async function listarPedidos(req: Request, res: Response) { res.json([]); }",
  "export const router = Router();",
  'router.get("/pedidos", listarPedidos);',
  "",
].join("\n");
const NEW = ["export async function crearEnvio(req: Request, res: Response) { res.status(201).end(); }", 'router.post("/envios", crearEnvio);', ""].join("\n");

/** Every file under a folder (a git folder included) with its content: the project is the same byte by byte. */
async function treeHash(folder: string, skip: (rel: string) => boolean = () => false): Promise<string> {
  const h = createHash("sha256");
  const walk = async (d: string, rel: string) => {
    for (const e of (await readdir(d, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (skip(r)) continue;
      if (e.isDirectory()) await walk(join(d, e.name), r);
      else if (e.isFile()) h.update(r).update(await readFile(join(d, e.name)));
      else h.update(r).update("link");
    }
  };
  await walk(folder, "");
  return h.digest("hex");
}
const observed = async () => ({
  tree: await treeHash(repo, (r) => r === ".git" || r.startsWith(".git/")),
  status: git("status", "--porcelain"),
  refs: git("for-each-ref"),
  worktrees: git("worktree", "list"),
  brain: await treeHash(join(reg, "back")),
});
const target = (over: Partial<ChangeTarget> = {}): ChangeTarget => ({ id: "x", brain: "back", brains: ["back"], repoId, name: "repo", clone: repo, base: main, head: feat, checkout: null, uncommitted: false, ...over });
const graph = async (root: string) => JSON.parse(await readFile(join(root, "_build/graph.json"), "utf8")) as { nodes: Array<{ id: string; name?: string }> };
const mentions = async (root: string, text: string) => JSON.stringify((await graph(root)).nodes).includes(text);

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "fb-snapshot-"));
  repo = join(dir, "repo");
  reg = join(dir, "reg");
  cache = join(dir, "cache");
  await mkdir(repo, { recursive: true });
  await mkdir(reg, { recursive: true });
  git("init", "-q", "-b", "main");
  await w("package.json", '{ "name": "repo", "dependencies": { "express": "4" } }');
  await w(".gitignore", "node_modules\n");
  await w("src/main.ts", MAIN);
  git("add", "-A");
  git("commit", "-q", "-m", "main");
  main = git("rev-parse", "HEAD");
  git("checkout", "-q", "-b", "feat");
  await w("src/main.ts", MAIN + NEW);
  git("commit", "-q", "-am", "feat");
  feat = git("rev-parse", "HEAD");
  git("checkout", "-q", "main");
  await writeFile(join(reg, "flowbrain.yaml"), ["version: 1", "brains:", "  - name: back", "    repos: [{ path: ../repo }]", ""].join("\n"));
  registry = await readRegistry(reg);
  const r = await applyBrain(registry.brain("back")!);
  expect(r.repos.every((x) => !x.error)).toBe(true);
  repoId = (await indexedRepos(reg + "/back"))[0]!.repo;
  // What `approve` left on this machine: it must reach the copy.
  await mkdir(join(reg, "back/_build"), { recursive: true });
  await writeFile(join(reg, "back/_build/approved-extractors.json"), JSON.stringify({ approved: { [`${repoId}/x.js`]: { sha256: "abc" } } }));
}, 120_000);
afterAll(() => rm(dir, { recursive: true, force: true }));

describe("changeSnapshot", () => {
  it("uses the project's index as it is when it already is that commit and the clone is clean", async () => {
    const s = await changeSnapshot(registry, target({ head: main }), { cacheDir: cache });
    expect(s.live).toBe(true);
    expect(s.registry).toBe(registry);
    expect(s.brain).toBe(registry.brain("back"));
    expect(existsSync(cache)).toBe(false);
  });

  it("indexes the code of another commit in a copy and leaves the project byte for byte as it was", async () => {
    const before = await observed();
    const stages: string[] = [];
    const s = await changeSnapshot(registry, target(), { cacheDir: cache, onStage: (x) => stages.push(x) });
    expect(stages).toEqual(["copy", "index"]);
    expect(s.live).toBe(false);
    expect(s.code.startsWith(cache)).toBe(true);
    expect(s.brain.root.startsWith(cache)).toBe(true);
    expect(s.brain.curated).toBe(true);
    expect(s.registry.brain("back")).toBe(s.brain);
    expect(s.registry.fromDirectory(s.code)?.root).toBe(s.brain.root);
    // The new endpoint is in the copy's graph and not in the project's.
    expect(await mentions(s.brain.root, "/envios")).toBe(true);
    expect(await mentions(join(reg, "back"), "/envios")).toBe(false);
    // The repo keeps its id in the copy, the commit is recorded, and the approvals came along.
    expect((await indexedRepos(s.brain.root))[0]).toMatchObject({ repo: repoId, indexed: feat });
    expect(await readFile(join(s.brain.root, "_build/approved-extractors.json"), "utf8")).toContain(`${repoId}/x.js`);
    expect(await readFile(join(s.code, "src/main.ts"), "utf8")).toContain("crearEnvio");
    expect(await observed()).toEqual(before);
    expect(git("worktree", "list").split("\n")).toHaveLength(1);
  }, 120_000);

  it("the second request is the same copy, and two at once share one build", async () => {
    const stages: string[] = [];
    const [a, b] = await Promise.all([changeSnapshot(registry, target(), { cacheDir: cache, onStage: (x) => stages.push(x) }), changeSnapshot(registry, target(), { cacheDir: cache })]);
    expect(a.code).toBe(b.code);
    expect(stages).toEqual([]);
  }, 120_000);

  it("a half-built folder (no mark) is thrown away and built again", async () => {
    const c = join(dir, "cache3");
    const first = await changeSnapshot(registry, target(), { cacheDir: c });
    const folder = dirname(dirname(first.brain.root));
    await rm(join(folder, "ready.json"), { force: true });
    await writeFile(join(folder, "junk.txt"), "half");
    const again = await changeSnapshot(registry, target(), { cacheDir: c });
    expect(again.code).toBe(first.code);
    expect(existsSync(join(folder, "junk.txt"))).toBe(false);
    expect(existsSync(join(folder, "ready.json"))).toBe(true);
  }, 120_000);

  it("uncommitted work of a checkout is read in place, never written, and gets its own copy", async () => {
    await w("src/main.ts", MAIN + "export async function crearPago(req: Request, res: Response) { res.end(); }\nrouter.post(\"/pagos\", crearPago);\n");
    try {
      const before = await observed();
      const s = await changeSnapshot(registry, target({ head: main, checkout: repo, uncommitted: true }), { cacheDir: cache });
      expect(s.live).toBe(false);
      expect(s.code).toBe(repo);
      expect(await mentions(s.brain.root, "/pagos")).toBe(true);
      const after = await observed();
      expect(after).toEqual(before);
      // With no changes it is the plain commit again, and the live index applies.
    } finally {
      git("checkout", "--", "src/main.ts");
    }
    expect((await changeSnapshot(registry, target({ head: main, checkout: repo }), { cacheDir: cache })).live).toBe(true);
  }, 120_000);

  it("indexes the pages of the paired branch of a brain kept in another repo, without switching it", async () => {
    const hub = (...args: string[]) => execFileSync("git", args, { cwd: reg, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } }).trim();
    hub("init", "-q", "-b", "main");
    await writeFile(join(reg, ".gitignore"), "*/_build/\n");
    hub("add", "-A");
    hub("commit", "-q", "-m", "brain");
    hub("checkout", "-q", "-b", "feat");
    await writeFile(join(reg, "back/product/feat-shipping.md"), "---\nid: feat-shipping\ntype: feat\nname: Shipping by drone\nsummary: Parcels.\n---\n");
    hub("add", "-A");
    hub("commit", "-q", "-m", "feat");
    hub("checkout", "-q", "main");
    const { pages } = await pairedPages(repo, join(reg, "back"), "feat");
    const s = await changeSnapshot(registry, target(), { cacheDir: cache, pages: new Map([["back", pages!]]) });
    expect(await mentions(s.brain.root, "Shipping by drone")).toBe(true);
    expect(existsSync(join(reg, "back/product/feat-shipping.md"))).toBe(false);
    expect(hub("branch", "--show-current")).toBe("main");
    await rm(join(reg, ".git"), { recursive: true, force: true });
    await rm(join(reg, ".gitignore"));
  }, 120_000);

  it("fails with a clear error when the brain is not in the registry", async () => {
    await expect(changeSnapshot(registry, target({ brain: "nope" }), { cacheDir: cache })).rejects.toThrow(/no brain named nope/);
  });
});

describe("copyLive", () => {
  it("copies a brain while its pages are being written, whole and without the temporary files", async () => {
    const from = join(dir, "live"), to = join(dir, "live-copy");
    for (let i = 0; i < 20; i++) await writeAtomic(join(from, "product", `feat-${i}.md`), "page");
    let on = true;
    const writers = [0, 1, 2].map(async (n) => {
      while (on) {
        await writeAtomic(join(from, "product", `feat-${n}.md`), "page");
        // One that comes and goes under a name of its own: a draft that is discarded.
        await writeFile(join(from, "product", `gone-${n}.md`), "page");
        await rm(join(from, "product", `gone-${n}.md`));
      }
    });
    try {
      for (let i = 0; i < 40; i++) {
        await rm(to, { recursive: true, force: true });
        await copyLive(from, to);
        const names = await readdir(join(to, "product"));
        expect(names.filter((x) => x.startsWith("feat-") && !x.endsWith(".tmp"))).toHaveLength(20);
        expect(names.filter((x) => x.endsWith(".tmp"))).toEqual([]);
      }
    } finally {
      on = false;
      await Promise.all(writers);
    }
  }, 30_000);
  it("a folder that is not there is still an error", async () => {
    await expect(copyLive(join(dir, "nowhere"), join(dir, "x"))).rejects.toThrow(/ENOENT/);
  });
});

describe("pruneSnapshots", () => {
  it("keeps the newest, drops the old ones and the surplus, and touches only folders with a mark", async () => {
    const c = join(dir, "prune");
    const make = async (name: string, ageDays: number, mark = true) => {
      await mkdir(join(c, name, "code"), { recursive: true });
      await writeFile(join(c, name, "code/file.txt"), "x");
      if (mark) await writeFile(join(c, name, "ready.json"), JSON.stringify({ version: 1, links: [] }));
      const at = new Date(Date.now() - ageDays * 86_400_000);
      if (mark) await utimes(join(c, name, "ready.json"), at, at);
    };
    for (let i = 0; i < 5; i++) await make(`n${i}`, i);
    await make("old", 30);
    await make("nomark", 40, false);
    await pruneSnapshots({ cacheDir: c, keep: 3 });
    const left = (await readdir(c)).sort();
    expect(left).toEqual(["n0", "n1", "n2", "nomark"]);
    expect((await stat(join(c, "nomark/code/file.txt"))).isFile()).toBe(true);
    await pruneSnapshots({ cacheDir: join(dir, "does-not-exist") });
  });
});
