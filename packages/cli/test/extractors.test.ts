import { appendFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APPROVED_PATH } from "@flowbrain/parsers";
import { syncFromMcp } from "../src/state.js";
import { execute } from "../src/main.js";

/**
 * The project's extractors from the CLI: `flowbrain extractors` says which are approved on this machine,
 * `extractors approve` approves them, `--approve-extractors` approves when indexing by hand, and the MCP's `sync`
 * (`serve --sync`) never runs a new or changed one.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const page = (id: string, type: string, extra: string[] = []) => ["---", `id: ${id}`, `type: ${type}`, `name: ${id}`, `summary: ${id}.`, ...extra, "---", `# ${id}`].join("\n") + "\n";
const EXTRACTOR = "extractors/repo-inventario/10-inventario.mjs";

let dir: string, root: string, repo: string;
const brain = (...args: string[]) => execute([...args, "--root", root], {}, dir);
const approved = async () => JSON.parse(await readFile(join(root, APPROVED_PATH), "utf8")) as { approved: Record<string, { sha256: string }> };

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-cli-extractores-"));
  root = join(dir, "brain");
  repo = join(dir, "inventario");
  await cp(join(ROOT, "fixtures/extractors/inventory"), repo, { recursive: true });
  await mkdir(join(root, "technology"), { recursive: true });
  await writeFile(join(root, "technology", "repo-inventario.md"), page("repo-inventario", "repo"));
  await writeFile(join(root, "technology", "svc-inventario.md"), page("svc-inventario", "svc", ["lives_in: [repo-inventario]", "entry_points:", "  arranque: app/main.py"]));
  await mkdir(join(root, "extractors/repo-inventario"), { recursive: true });
  await cp(join(ROOT, "fixtures/extractors/inventory.mjs"), join(root, EXTRACTOR));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

describe("flowbrain extractors", () => {
  it("unapproved: index does not run it and says how to approve it; extractors lists it as new", async () => {
    const r = await brain("index", repo, "--repo", "repo-inventario");
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("warning: extractor new or changed without approval: extractors/repo-inventario/10-inventario.mjs; approve it with `flowbrain extractors approve`");
    const l = await brain("extractors");
    expect(l.code).toBe(1);
    expect(l.stdout).toMatch(/extractors\/repo-inventario\/10-inventario\.mjs [0-9a-f]{12}: NEW, not approved: it does not run/);
    expect(l.stdout).toContain("1 without approval: read them and approve them with flowbrain extractors approve");
  });

  it("extractors approve stores the hash and from then on it runs", async () => {
    const a = await brain("extractors", "approve");
    expect(a.code).toBe(0);
    expect(a.stdout).toMatch(/approved 1 extractor\(s\):\n {2}extractors\/repo-inventario\/10-inventario\.mjs [0-9a-f]{12}/);
    expect((await brain("extractors")).stdout).toMatch(/: approved\n/);
    const r = await brain("index", repo, "--repo", "repo-inventario");
    expect(r.stdout).not.toContain("without approval");
    const c = JSON.parse(await readFile(join(root, "_build/contracts/svc-inventario.json"), "utf8")) as { source: string };
    expect(c.source).toBe("extractor");
    // The table that only the extractor knows is proposed as a page, but not curated.
    expect((await brain("draft", repo, "--repo", "repo-inventario")).code).toBe(0);
    const t = await readFile(join(root, "_drafts/repo-inventario/technology/table-order-items.md"), "utf8");
    expect(t).toMatch(/^origin: extractor$/m);
  });

  it("the MCP's sync (serve --sync) never runs a changed one; a manual sync with --approve-extractors does approve it", async () => {
    const before = (await approved()).approved["repo-inventario/10-inventario.mjs"]!.sha256;
    await appendFile(join(root, EXTRACTOR), "\n// cambió con un git pull\n");
    const s = await syncFromMcp(root, {});
    expect(s.repos.map((x) => x.reindexed)).toEqual([true]);
    expect(s.notices?.join("\n")).toMatch(/without approval: extractors\/repo-inventario\/10-inventario\.mjs; an automatic reindex \(sync, serve --sync\) never runs it/);
    expect((await approved()).approved["repo-inventario/10-inventario.mjs"]!.sha256).toBe(before);
    // Meanwhile, what was already there (the approved output) stays in the index.
    const c = JSON.parse(await readFile(join(root, "_build/contracts/svc-inventario.json"), "utf8")) as { endpoints: Array<{ path: string }> };
    expect(c.endpoints.map((e) => e.path)).toEqual(["/items"]);

    const m = await brain("sync", "--approve-extractors");
    expect(m.stdout).not.toContain("without approval");
    expect((await approved()).approved["repo-inventario/10-inventario.mjs"]!.sha256).not.toBe(before);
  });

  it("with several brains, the suggested command says which one, and works as written (dec. 378)", async () => {
    await mkdir(join(dir, "other"), { recursive: true });
    await writeFile(join(dir, "flowbrain.yaml"), ["version: 1", "brains:", "  - name: brain", "    repos: [{ path: ./inventario, id: repo-inventario }]", "  - name: other", "    repos: [{ path: ./other }]"].join("\n") + "\n");
    await appendFile(join(root, EXTRACTOR), "\n// changed again\n");
    const run = (...args: string[]) => execute([...args, "--root", dir], {}, dir);
    expect((await brain("index", repo, "--repo", "repo-inventario")).stdout).toContain("approve it with `flowbrain extractors approve --brain brain`");
    expect((await run("extractors", "--brain", "brain")).stdout).toContain("approve them with flowbrain extractors approve --brain brain");
    expect((await run("extractors", "approve")).code).not.toBe(0);
    expect((await run("extractors", "approve", "--brain", "brain")).code).toBe(0);
    await rm(join(dir, "flowbrain.yaml"));
  });
});
