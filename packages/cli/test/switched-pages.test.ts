import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { afterAll, describe, expect, it } from "vitest";
import { readProfileReports } from "@flowbrain/core";
import { execute } from "../src/main.js";

/**
 * `_build/` is not versioned and the pages are: after switching to a branch with fewer pages, the index names some that are
 * not there (DECISIONS 333). Nothing a person wrote is wrong, so indexing again has to be enough.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

async function switched() {
  const dir = await mkdtemp(join(tmpdir(), "brain-switched-"));
  dirs.push(dir);
  const folder = join(dir, "fb"), brain = join(folder, "inv"), repo = join(dir, "inventory");
  await cp(join(ROOT, "fixtures/extractors/inventory"), repo, { recursive: true });
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@t", ...a], { cwd: repo, stdio: "ignore" });
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "one");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "flowbrain.yaml"), "version: 1\nbrains:\n  - name: inv\n    repos:\n      - path: ../inventory\n        id: repo-inventory\n");
  const run = (...a: string[]) => execute([...a, "--root", folder], {}, dir);
  expect((await run("brains", "apply")).code).toBe(0);
  // A table of the index whose page the other branch does not have.
  const files = join(brain, "_build/files/repo-inventory.json");
  const index = JSON.parse(await readFile(files, "utf8")) as { schema?: unknown[] };
  await writeFile(files, JSON.stringify({ ...index, schema: [...(index.schema ?? []), { table: "table-only-there", evidence: "repo-inventory:app/main.py#L1", columns: [], fks: [] }] }));
  const graph = join(brain, "_build/graph.json");
  const g = JSON.parse(await readFile(graph, "utf8")) as { nodes: Array<Record<string, unknown>> };
  g.nodes.push({ ...g.nodes.find((n) => n["page"])!, id: "table-only-there", type: "table", name: "only_there", page: "technology/table-only-there.md" });
  await writeFile(graph, JSON.stringify(g));
  return { brain, run };
}

describe("an index of another branch of the brain", () => {
  it("status reads what there is and says the graph is out of date", async () => {
    const { run } = await switched();
    const s = await run("status", "--brain", "inv");
    expect(s.stderr).not.toContain("ENOENT");
    expect(s.stdout).toContain("OUT OF DATE");
    expect(s.stdout).toContain("flowbrain sync");
  });

  it.each([["brains", "apply"], ["sync", "--brain", "inv"]])("%s %s indexes it again, with no file to fix by hand", async (...command) => {
    const { brain, run } = await switched();
    expect((await run("compile", "--brain", "inv")).stderr).toContain("table-only-there");
    const r = await run(...command.filter((x): x is string => !!x));
    expect(r.stdout + r.stderr).not.toContain("nonexistent");
    expect(r.code).toBe(0);
    expect(await readFile(join(brain, "_build/graph.json"), "utf8")).not.toContain("only-there");
    expect((await run("status", "--brain", "inv")).stdout).toContain("Graph: matches the index");
  });

  it("an error in a page is still an error", async () => {
    const { brain, run } = await switched();
    const page = (await readdir(join(brain, "technology"))).find((n) => n.startsWith("svc-"))!;
    await writeFile(join(brain, "technology", page), "---\nid: svc-other\n---\n");
    const r = await run("sync", "--brain", "inv");
    expect(r.code).toBe(1);
    expect(r.stdout + r.stderr).toContain(page);
  });
});

describe("a profile report of an earlier FlowBrain", () => {
  it("is skipped, and status answers for a repo that cannot be indexed again", async () => {
    const { brain, run } = await switched();
    await mkdir(join(brain, "_build/profile"), { recursive: true });
    await writeFile(join(brain, "_build/profile/repo-gone.json"), JSON.stringify({ repo: "repo-gone", errores: [], reglas: [], cobertura: { archivos: 3 } }));
    expect((await readProfileReports(brain)).map((r) => r.repo)).not.toContain("repo-gone");
    const s = await run("status", "--brain", "inv");
    expect(s.stdout).toContain("Indexed repos:");
  });
});
