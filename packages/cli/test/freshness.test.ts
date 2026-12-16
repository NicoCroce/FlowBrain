import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { indexNotices, lockBrain, loadContext, writeAtomic, GRAPH_FORMAT, staleGraph, readGraph, validateGraph, INDEX_VERSION } from "@flowbrain/core";
import { cachedLoader } from "@flowbrain/mcp";
import { sync } from "../src/state.js";
import { execute } from "../src/main.js";

/** Reliable freshness status (dec. 292-294): graph fingerprint, atomic writes, locking and mixed versions. */
const F = (p: string) => resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures", p);

let dir: string, root: string, clone: string;
const brain = (...args: string[]) => execute([...args, "--root", root], {}, dir);
const head = async (c: string) => writeFile(join(clone, ".git/refs/heads/main"), `${c.repeat(40)}\n`);
const BROKEN_PAGE = "---\nid: svc-roto\ntype: svc\nname: roto\nsummary: roto.\nrelations: [{ verb: calls, target: svc-que-no-existe }]\n---\n# roto\n";

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-frescura-"));
  root = join(dir, "brain");
  clone = join(dir, "shop");
  for (const d of ["product", "technology"]) await cp(F(`checkout/${d}`), join(root, d), { recursive: true });
  await cp(F("repos/shop"), clone, { recursive: true });
  await mkdir(join(clone, ".git/refs/heads"), { recursive: true });
  await writeFile(join(clone, ".git/HEAD"), "ref: refs/heads/main\n");
  await head("a");
  expect((await brain("index", clone)).code).toBe(0);
  expect((await brain("compile")).code).toBe(0);
});
afterAll(() => rm(dir, { recursive: true, force: true }));

describe("status tells the truth after a failed compile (dec. 292)", () => {
  it("the graph stores the fingerprint of its inputs and status reports it as up to date", async () => {
    const g = await readGraph(root);
    expect(g.version).toBe(GRAPH_FORMAT);
    expect(g.inputs).toMatch(/^[0-9a-f]{16}$/);
    expect(await staleGraph(root, g)).toBeNull();
    const s = await brain("status");
    expect(s.stdout).toContain("Graph: matches the index");
    expect(s.code).toBe(0);
  });

  it("if compile fails, status marks it outdated (before it said 'up to date') and the MCP warns on every response", async () => {
    await writeFile(join(root, "technology/svc-roto.md"), BROKEN_PAGE);
    expect((await brain("compile")).code).not.toBe(0);
    const s = await brain("status");
    expect(s.code).toBe(1);
    expect(s.stdout).toContain("Graph: OUT OF DATE");
    expect(s.stdout).toContain("repo-shop: up to date");
    const ctx = await loadContext(root);
    expect(indexNotices(ctx.code!)[0]).toMatch(/the last `flowbrain compile` failed or was not run/);
  });

  it("sync with a compile that fails exits with 1 and says what failed; once fixed, sync recompiles even if no clone advanced", async () => {
    const s = await brain("sync");
    expect(s.code).toBe(1);
    expect(s.stdout).toContain("COMPILE FAILED, the graph was not updated");
    expect(s.stdout).toContain("svc-que-no-existe");
    // The page is fixed (it still exists): the graph does not have it, so sync compiles without any clone advancing.
    await writeFile(join(root, "technology/svc-roto.md"), BROKEN_PAGE.replace(/relations: .*\n/, ""));
    const t = await brain("sync");
    expect(t.code).toBe(0);
    expect(t.stdout).toMatch(/compiled: \d+ files changed/);
    expect((await brain("status")).stdout).toContain("Graph: matches the index");
    await rm(join(root, "technology/svc-roto.md"));
    await brain("compile");
  });

  it("an unreadable manifest does not make the repo disappear: it stays 'unreadable' and sync exits with 1", async () => {
    const m = join(root, "_build/files/repo-shop.json");
    const well = await readFile(m, "utf8");
    await writeFile(m, well.slice(0, 200));
    try {
      const s = await brain("sync");
      expect(s.stdout).toContain("repo-shop: unreadable manifest");
      expect(s.code).toBe(1);
    } finally {
      await writeFile(m, well);
      await brain("compile");
    }
  });
});

describe("mixed FlowBrain versions (dec. 294)", () => {
  it("a graph of a newer format is not read halfway: an error that says what to do", () => {
    expect(() => validateGraph({ version: GRAPH_FORMAT + 1, nodes: [], edges: [] })).toThrow(/compiled by a newer FlowBrain \(graph format \d+; this one reads up to \d+\)/);
  });
  it("a broken graph or one with another shape says it must be recompiled, without a raw SyntaxError", async () => {
    expect(() => validateGraph({ version: GRAPH_FORMAT, nodes: [{ id: "x" }], edges: [] })).toThrow(/does not have the expected shape \(nodes\.0\.type/);
    // An old one is not broken: compiling alone would not read its index either.
    expect(() => validateGraph({ version: GRAPH_FORMAT - 1, nodes: [{ id: "x" }], edges: [] })).toThrow(/made by an earlier FlowBrain[\s\S]*flowbrain brains apply/);
    const g = join(root, "_build/graph.json");
    const well = await readFile(g, "utf8");
    await writeFile(g, well.slice(0, 100));
    try {
      await expect(readGraph(root)).rejects.toThrow(/not valid JSON .*run `flowbrain compile`/);
    } finally {
      await writeFile(g, well);
    }
  });
  it("an index written by a newer version: compile says so and sync does not overwrite it without --force", async () => {
    const m = join(root, "_build/files/repo-shop.json");
    const well = await readFile(m, "utf8");
    await writeFile(m, well.replace(`"version": ${INDEX_VERSION}`, `"version": ${INDEX_VERSION + 1}`));
    try {
      const c = await brain("compile");
      expect(c.code).not.toBe(0);
      expect(c.stderr + c.stdout).toContain("indexed by a newer FlowBrain");
      const s = await sync(root, { folders: [] });
      expect(s.repos[0]!.status).toBe("later version");
      expect(s.repos[0]!.reindexed).toBe(false);
      expect(s.notices?.join("\n")).toMatch(/indexed by a newer FlowBrain; this one does not overwrite it/);
    } finally {
      await writeFile(m, well);
      await brain("compile");
    }
  });
  it("each index JSON carries the version that wrote it", async () => {
    for (const r of ["_build/files/repo-shop.json", "_build/extraction/repo-shop.json", "_build/contracts/svc-bff.json"]) {
      expect((JSON.parse(await readFile(join(root, r), "utf8")) as { version: number }).version).toBe(INDEX_VERSION);
    }
  });
});

describe("atomic writes and locking (dec. 293)", () => {
  it("a concurrent reader never sees a half-written JSON", async () => {
    const file = join(dir, "concurrente.json");
    const large = (n: number) => JSON.stringify({ n, data: Array.from({ length: 20_000 }, (_, i) => ({ i, text: `x${i}`.repeat(5) })) });
    await writeAtomic(file, large(0));
    let broken = 0, reads = 0, writing = true;
    const writer = (async () => {
      try {
        for (let i = 1; i <= 25; i++) await writeAtomic(file, large(i));
      } finally {
        writing = false; // a failed write ends the loop and is reported below, not as a timeout
      }
    })();
    while (writing) {
      reads++;
      try {
        JSON.parse(await readFile(file, "utf8"));
      } catch {
        broken++;
      }
      // On Windows a rename cannot replace a file that is open; a reader with no pause at all would keep it open forever.
      if (process.platform === "win32") await new Promise((r) => setTimeout(r, 1));
    }
    await writer;
    expect(reads).toBeGreaterThan(0);
    expect(broken).toBe(0);
  });

  it("two processes with the same brain wait for each other; a lock left by a dead process is taken over", async () => {
    const drop = await lockBrain(root);
    await expect(lockBrain(root, 300)).resolves.toBeTypeOf("function"); // the same process: re-entrancy
    await drop();
    // A PID that does not exist: the lock was left by a process that died.
    const dead = await new Promise<number>((ok) => {
      const p = spawn(process.execPath, ["-e", "0"]);
      p.on("exit", () => ok(p.pid!));
    });
    await writeFile(join(root, "_build/.lock"), String(dead));
    const s2 = await lockBrain(root, 300);
    await s2();
    // A live one that does not release it: it waits and then says who holds it.
    const live = spawn(process.execPath, ["-e", "setTimeout(() => {}, 5000)"]);
    try {
      await writeFile(join(root, "_build/.lock"), String(live.pid));
      await expect(lockBrain(root, 300)).rejects.toThrow(new RegExp(`another FlowBrain process \\(pid ${live.pid}\\)`));
    } finally {
      live.kill();
      await rm(join(root, "_build/.lock"), { force: true });
    }
  });

  it("the MCP reloads when the index changes even if graph.json does not, and warns if the automatic reindex failed", async () => {
    let fail = true;
    await head("b");
    const load = cachedLoader(root, async () => {
      if (fail) throw new Error("boom del extractor");
      return sync(root, { folders: [] });
    });
    const ctx = await load();
    expect(indexNotices(ctx.code!).join("\n")).toMatch(/automatic reindex \(serve --sync\) failed.*boom del extractor/);
    fail = false;
    await head("a");
    await writeFile(join(root, "technology/svc-roto.md"), BROKEN_PAGE);
    try {
      // A page changed (not the graph): the cache key sees it and the stale-graph notice appears.
      const ctx2 = await load();
      expect(indexNotices(ctx2.code!).join("\n")).toMatch(/does not match the index or the pages/);
    } finally {
      await rm(join(root, "technology/svc-roto.md"));
      await brain("compile");
    }
  });
});

describe("index migration (dec. 294)", () => {
  it("an index and a graph of an earlier version are detected, the MCP warns and sync reindexes and recompiles them instead of reading them halfway", async () => {
    const m = join(root, "_build/files/repo-shop.json");
    const g = join(root, "_build/graph.json");
    const old = JSON.parse(await readFile(m, "utf8")) as Record<string, unknown>;
    old["version"] = INDEX_VERSION - 1;
    await writeFile(m, JSON.stringify(old, null, 2) + "\n");
    const graph = JSON.parse(await readFile(g, "utf8")) as Record<string, unknown>;
    delete graph["inputs"];
    graph["version"] = 1;
    await writeFile(g, JSON.stringify(graph, null, 2) + "\n");
    const s = await brain("status");
    expect(s.code).toBe(1);
    expect(s.stdout).toContain("repo-shop: indexed by an older FlowBrain");
    expect(s.stdout).toContain("Graph: OUT OF DATE");
    const ctx = await loadContext(root);
    expect(indexNotices(ctx.code!).join("\n")).toMatch(/compiled by an older FlowBrain[\s\S]*index made by an older FlowBrain: repo-shop/);
    const r = await sync(root, { folders: [] });
    expect(r.repos[0]).toMatchObject({ repo: "repo-shop", status: "previous version", reindexed: true });
    expect(r.compiled).not.toBeNull();
    expect((JSON.parse(await readFile(m, "utf8")) as { version: number }).version).toBe(INDEX_VERSION);
    const fresh = await readGraph(root);
    expect(fresh.version).toBe(GRAPH_FORMAT);
    expect(await staleGraph(root, fresh)).toBeNull();
  });
});
