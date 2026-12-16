import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { indexNotices, loadContext } from "@flowbrain/core";
import { cachedLoader } from "@flowbrain/mcp";
import { folderList, sync, stateText } from "../src/state.js";
import { setLocale } from "../src/locale.js";
import { execute } from "../src/main.js";

const F = (p: string) => resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures", p);

let dir: string, root: string, clone: string;
const head = async (c: string) => writeFile(join(clone, ".git/refs/heads/main"), `${c.repeat(40)}\n`);
const brain = (...args: string[]) => execute([...args, "--root", root], {}, dir);

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-estado-"));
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
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("flowbrain sync, status and doctor", () => {
  it("status: repo up to date, counts and gaps; sync does nothing if the clone did not advance", async () => {
    const e = await brain("status");
    expect(e.code).toBe(0);
    expect(e.stdout).toContain("repo-shop: up to date (indexed aaaaaaaaaaaa, clone aaaaaaaaaaaa)");
    expect(e.stdout).toContain("Nodes: ");
    expect(e.stdout).toContain("files outside every feature or library");
    const j = JSON.parse((await brain("status", "--json")).stdout) as { nodes: Record<string, number>; stale: boolean };
    expect(j.nodes["svc"]).toBe(3);
    expect(j.stale).toBe(false);
    const s = await brain("sync");
    expect(s.code).toBe(0);
    expect(s.stdout).toBe("repo-shop: up to date\nno changes: no need to compile\n");
  });

  it("the status text comes out in English or Spanish", () => {
    const e = { repos: [{ repo: "r", indexed: null, clone: null, current: null, status: "up to date" as const }], nodes: {}, edges: {}, gaps: [], unlinked: [], extractors: [], profiles: [], graph: null, stale: false };
    expect(stateText(e)).toContain("r: up to date");
    setLocale("es");
    try {
      expect(stateText(e)).toContain("Repos indexados:\n  r: al día (indexado —, clon —)");
      expect(stateText(e)).toContain("Huecos: ninguno");
      const old = { ...e, profiles: [{ repo: "r", profile: "profiles/r.yaml", active: false, coverage: "9/10", notices: ["r: the project profile is out of date"] }] };
      expect(stateText(old)).toContain("Perfiles del proyecto:\n  r: profiles/r.yaml — VIEJO, código cubierto 9/10");
    } finally {
      setLocale("en");
    }
  });

  it("an index from an earlier FlowBrain (without a version) is marked, the MCP warns and sync reindexes it even if the clone did not advance", async () => {
    const file = join(root, "_build/files/repo-shop.json");
    const j = JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>;
    delete j["version"];
    await writeFile(file, JSON.stringify(j, null, 2) + "\n");
    const e = await brain("status");
    expect(e.code).toBe(1);
    expect(e.stdout).toContain("repo-shop: indexed by an older FlowBrain (without external effects, the error path or the wrapping of endpoints): run flowbrain sync");
    expect(indexNotices((await loadContext(root)).code!).join("\n")).toContain("index made by an older FlowBrain: repo-shop does not show external effects");
    expect((await brain("sync")).stdout).toContain("repo-shop: reindexed");
    expect((await brain("status")).code).toBe(0);
    expect(indexNotices((await loadContext(root)).code!)).toEqual([]);
  });

  it("when the clone advances: status exits with 1 and sync reindexes and recompiles", async () => {
    await head("b");
    const e = await brain("status");
    expect(e.code).toBe(1);
    expect(e.stdout).toContain("repo-shop: outdated (indexed aaaaaaaaaaaa, clone bbbbbbbbbbbb)");
    const s = await brain("sync");
    expect(s.stdout).toContain("repo-shop: reindexed");
    expect(s.stdout).toContain("compiled: ");
    expect((await brain("status")).code).toBe(0);
  });

  it("if the clone moved, it is found by name in --repos; if it is not there, it says so", async () => {
    const other = join(dir, "clones");
    await mkdir(other);
    await cp(clone, join(other, "shop"), { recursive: true });
    await rm(clone, { recursive: true });
    expect((await brain("status")).stdout).toContain("repo-shop: no clone");
    expect((await brain("sync")).code).toBe(1);
    expect((await brain("status", "--repos", other)).stdout).toContain("repo-shop: up to date");
  });

  it("the MCP with synchronization reindexes only when the clone advanced, before answering", async () => {
    const clones = join(dir, "clones");
    let runs = 0;
    const load = cachedLoader(root, async () => {
      runs++;
      await sync(root, { folders: [clones] });
    });
    // The clone moved: it is relocated once so the index stores the new path.
    await brain("index", join(clones, "shop"));
    await brain("compile");
    expect(indexNotices((await load()).code!)).toEqual([]);
    expect(runs).toBe(0);
    await writeFile(join(clones, "shop/.git/refs/heads/main"), `${"c".repeat(40)}\n`);
    const ctx = await load();
    expect(runs).toBe(1);
    expect(indexNotices(ctx.code!)).toEqual([]);
    expect(ctx.code!.commits["repo-shop"]).toBe("c".repeat(40));
    await load();
    expect(runs).toBe(1);
  });

  it("doctor only reads: says what is left to register and exits with 1", async () => {
    const settings = join(dir, "settings.json");
    await writeFile(settings, "{}\n");
    const d = await brain("doctor", "--settings", settings, "--repos", join(dir, "clones"));
    expect(d.stdout).toMatch(/^ok\s+the graph loads/m);
    expect(d.stdout).toMatch(/^ok\s+clone of repo-shop/m);
    expect(d.stdout).toContain("Claude Code hooks");
    expect(d.stdout).not.toMatch(/^ok\s+Claude Code hooks/m);
    expect(d.code).toBe(1);
    await brain("init", root, "--claude-code", "--settings", settings);
    expect((await brain("doctor", "--settings", settings, "--repos", join(dir, "clones"))).stdout).toMatch(/^ok\s+Claude Code hooks/m);
  });
});

describe("folder lists (FLOWBRAIN_REPOS, --repos, PATH)", () => {
  it("are split with path.delimiter: on Windows `;`, and `C:\\` is not broken", () => {
    expect(folderList("C:\\a;D:\\b", ";")).toEqual(["C:\\a", "D:\\b"]);
    expect(folderList("/a:/b::", ":")).toEqual(["/a", "/b"]);
    expect(folderList(undefined)).toEqual([]);
    expect(folderList(["/x", "/y"].join(delimiter))).toEqual(["/x", "/y"]);
  });
});
