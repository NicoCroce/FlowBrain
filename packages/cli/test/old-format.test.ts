import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { execute } from "../src/main.js";
import { syncFromMcp } from "../src/state.js";

/**
 * A brain of a FlowBrain before the English rename: its `_build/` has other field names and its table pages are `tabla-…`
 * (DECISIONS 331). Updating has to open it, without losing a page and with a copy of what it touches.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

async function old(root = "../../inventory") {
  const dir = await mkdtemp(join(tmpdir(), "brain-old-format-"));
  dirs.push(dir);
  const folder = join(dir, "fb"), brain = join(folder, "inv");
  await cp(join(ROOT, "fixtures/extractors/inventory"), join(dir, "inventory"), { recursive: true });
  for (const d of ["technology", "product", "_build/files", "_build/extraction", "extractors/repo-inventory"]) await mkdir(join(brain, d), { recursive: true });
  await writeFile(join(folder, "flowbrain.yaml"), "version: 1\ncerebros:\n  - nombre: inv\n    repos:\n      - ruta: ../inventory\n        id: repo-inventory\n");
  await writeFile(join(brain, "technology/repo-inventory.md"), "---\nid: repo-inventory\ntipo: repo\nnombre: Inventory\nresumen: El repo.\n---\n# Inventory\n");
  await writeFile(join(brain, "technology/svc-inventory.md"), "---\nid: svc-inventory\ntipo: svc\nnombre: Inventory\nresumen: El servicio.\nvive_en: [repo-inventory]\npuntos_de_entrada:\n  arranque: app/main.py\nrelaciones:\n  - verbo: escribe_en\n    destino: tabla-order-items\n---\n# Inventory\n\nEscribe en [[tabla-order-items]], no en tabla-order ni en mi-tabla-order-items.\n");
  await writeFile(join(brain, "technology/tabla-order-items.md"), "---\nid: tabla-order-items\ntipo: tabla\nnombre: order_items\nresumen: Los ítems, escritos a mano.\naliases: [order_items]\n---\n# order_items\n\nTexto de una persona.\n");
  await writeFile(join(brain, "_build/files/repo-inventory.json"), JSON.stringify({ archivos: [{ ruta: "app/main.py" }], raiz: root, repo: "repo-inventory", version: 6 }));
  await writeFile(join(brain, "_build/extraction/repo-inventory.json"), JSON.stringify({ accesos: [], repo: "repo-inventory", version: 6 }));
  await writeFile(join(brain, "_build/graph.json"), JSON.stringify({ nodos: [{ id: "repo-inventory", tipo: "repo" }], aristas: [] }));
  return { dir, folder, brain, run: (...a: string[]) => execute([...a, "--root", folder], {}, dir), text: (p: string) => readFile(join(brain, p), "utf8") };
}
const backupOf = (out: string) => /copy in (_build\/backup-[\d-]+)\)/.exec(out)![1]!;

describe("a brain of an earlier FlowBrain", () => {
  it("status says it is old and what to run, and that command opens it", async () => {
    const m = await old();
    const before = await m.run("status", "--brain", "inv");
    expect(before.code).not.toBe(0);
    expect(before.stdout + before.stderr).toMatch(/made by an earlier FlowBrain[\s\S]*flowbrain brains apply/);

    const original = await m.text("technology/tabla-order-items.md");
    const a = await m.run("brains", "apply");
    expect(a.code).toBe(0);
    expect(a.stdout).toContain("the index was in an earlier FlowBrain's format: 3 files were set aside");
    expect(a.stdout).toContain("1 table pages had an id of an earlier FlowBrain");

    const page = await m.text("technology/table-order-items.md");
    expect(page).toContain("id: table-order-items");
    expect(page).toContain("Texto de una persona.");
    expect(existsSync(join(m.brain, "technology/tabla-order-items.md"))).toBe(false);
    const svc = await m.text("technology/svc-inventory.md");
    expect(svc).toContain("destino: table-order-items");
    // Only the exact id: another one that looks alike is not a reference to this page.
    expect(svc).toContain("[[table-order-items]], no en tabla-order ni en mi-tabla-order-items.");

    const copy = backupOf(a.stdout);
    expect(await m.text(`${copy}/technology/tabla-order-items.md`)).toBe(original);
    expect(JSON.parse(await m.text(`${copy}/_build/files/repo-inventory.json`))).toMatchObject({ raiz: "../../inventory" });

    expect((await m.run("status", "--brain", "inv")).stdout).toContain("Graph: matches the index");
    // And it is done once.
    expect((await m.run("brains", "apply")).stdout).not.toContain("earlier FlowBrain");
  });

  it("sync opens it too; the MCP's, which nobody watches, does not rename pages", async () => {
    const m = await old();
    const s = await syncFromMcp(m.brain, {});
    expect(existsSync(join(m.brain, "technology/tabla-order-items.md"))).toBe(true);
    expect(s.compilationError).toMatch(/id "tabla-order-items" is from an earlier FlowBrain: `flowbrain brains apply`/);
    const r = await m.run("sync", "--brain", "inv");
    expect(r.code).toBe(0);
    expect(existsSync(join(m.brain, "technology/table-order-items.md"))).toBe(true);
  });

  it("sync without the clone touches nothing and says it", async () => {
    const m = await old("../../gone");
    const r = await m.run("sync", "--brain", "inv");
    expect(r.code).toBe(1);
    expect(r.stdout).toMatch(/repo-inventory: the index is in an earlier FlowBrain's format and the clone was not found[\s\S]*nothing was touched/);
    expect(existsSync(join(m.brain, "_build/files/repo-inventory.json"))).toBe(true);
    expect(existsSync(join(m.brain, "technology/tabla-order-items.md"))).toBe(true);
  });

  it("if a page with the new id already exists, neither is touched and it is said", async () => {
    const m = await old();
    await writeFile(join(m.brain, "technology/table-order-items.md"), "---\nid: table-order-items\ntype: table\nname: order_items\nsummary: Another.\n---\n# x\n");
    const r = await m.run("brains", "apply");
    expect(r.code).toBe(1);
    expect(r.stdout + r.stderr).toMatch(/tabla-order-items\.md:\d+: id "tabla-order-items" is from an earlier FlowBrain, and "table-order-items" already exists: keep one of the two pages/);
    expect(await m.text("technology/tabla-order-items.md")).toContain("Texto de una persona.");
    expect(await m.text("technology/table-order-items.md")).toContain("Another.");
  });
});

describe("an extractor that fails, from the command line", () => {
  it("brains apply, status and extractors say it, and the graph keeps what it had", async () => {
    const m = await old();
    const file = join(m.brain, "extractors/repo-inventory/10-x.mjs");
    await cp(join(ROOT, "fixtures/extractors/inventory.mjs"), file);
    await m.run("brains", "apply", "--approve-extractors");
    const edges = async () => (JSON.parse(await m.text("_build/graph.json")) as { edges: unknown[] }).edges.length;
    const before = await edges();
    await writeFile(file, 'throw new Error("boom");\n');
    const said = "extractor repo-inventory/10-x.mjs failed: Error: boom; meanwhile its last good output is used";
    expect((await m.run("brains", "apply", "--approve-extractors")).stdout).toContain(said);
    expect(await edges()).toBe(before);
    expect((await m.run("status", "--brain", "inv")).stdout).toContain(said);
    const x = await m.run("extractors", "--brain", "inv");
    expect(x.code).toBe(1);
    expect(x.stdout).toContain("approved; FAILED in the last indexing: Error: boom");
    // Down to nothing: `brains apply` indexes in several passes and used to compare against itself.
    await writeFile(file, "console.log('{}');\n");
    expect((await m.run("brains", "apply", "--approve-extractors")).stdout).toContain("returned much less than last time (0 now, 5 before)");
  });
});
