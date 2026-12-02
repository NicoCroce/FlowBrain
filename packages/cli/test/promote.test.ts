import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execute } from "../src/main.js";

const F = (p: string) => resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures", p);
let root: string;
const brain = (...args: string[]) => execute([...args, "--root", root]);
const exists = (p: string) => stat(join(root, p)).then(() => true, () => false);
const page = (id: string, type: string, extra: string[] = []) => ["---", `id: ${id}`, `type: ${type}`, `name: ${id}`, `summary: ${id}.`, ...extra, "---", `# ${id}`, ""].join("\n");
const draft = async (path: string, content: string) => {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), content);
};

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "brain-promover-"));
  for (const d of ["product", "technology", "_build"]) await cp(F(`checkout/${d}`), join(root, d), { recursive: true });
  await draft("_drafts/repo-shop/technology/ext-email.md", page("ext-email", "ext"));
  await draft("_drafts/repo-shop/technology/svc-roto.md", page("svc-roto", "svc", ["lives_in: [repo-que-no-existe]"]));
  await draft("_drafts/repo-shop/technology/svc-bff.md", page("svc-bff", "svc", ["lives_in: [repo-shop]"]));
  await draft("_drafts/product/feat-avisos.md", page("feat-avisos", "feat"));
  await draft("_drafts/repo-shop/PROMPT.md", "no es una página\n");
  await draft("_drafts/notes/svc-bff.md", "una nota\n");
});
afterAll(() => rm(root, { recursive: true, force: true }));

describe("notes anchored to a node", () => {
  it("a note on a piece appears in its impact and in status, until someone reviews it", async () => {
    await brain("compile");
    expect((await brain("impact", "table-payments")).stdout).not.toContain('"notas"');
    await brain("note", "table-payments", "la columna estado ahora admite reembolsado");
    const imp = JSON.parse((await brain("impact", "table-payments")).stdout) as { notes: Array<{ of: string; note: string }> };
    expect(imp.notes).toEqual([{ of: "table-payments", note: "la columna estado ahora admite reembolsado (manual)" }]);
    expect((await brain("status")).stdout).toContain("nodes with unreviewed notes: 1 — table-payments");
  });
});

describe("flowbrain promote", () => {
  it("without --write it lists the drafts and their status, touching nothing", async () => {
    const r = await brain("promote");
    expect(r.stdout.split("\n").slice(0, 5)).toEqual([
      "drafts (4):",
      "  _drafts/product/feat-avisos.md → product/feat-avisos.md (new)",
      "  _drafts/repo-shop/technology/ext-email.md → technology/ext-email.md (new)",
      "  _drafts/repo-shop/technology/svc-bff.md → technology/svc-bff.md (different)",
      "  _drafts/repo-shop/technology/svc-roto.md → technology/svc-roto.md (new)",
    ]);
    expect(await exists("technology/ext-email.md")).toBe(false);
  });

  it("a draft that breaks the compilation is not promoted and everything is undone", async () => {
    const r = await brain("promote", "svc-roto", "ext-email", "--write");
    expect(r.code).toBe(1);
    expect(r.stdout).toContain("nothing was promoted; errors:");
    expect(r.stdout).toContain("repo-que-no-existe");
    expect(await exists("technology/ext-email.md")).toBe(false);
    expect(await exists("_drafts/repo-shop/technology/ext-email.md")).toBe(true);
  });

  it("promotes the chosen ones, compiles, and does not overwrite a different existing page", async () => {
    const before = await readFile(join(root, "technology/svc-bff.md"), "utf8");
    const r = await brain("promote", "ext-email", "feat-avisos", "svc-bff", "--write");
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("promoted 2:");
    expect(r.stdout).toContain("a different page already exists");
    expect(await exists("_drafts/repo-shop/technology/ext-email.md")).toBe(false);
    // It is no longer a draft: without the `flowbrain draft` notice.
    expect(await readFile(join(root, "technology/ext-email.md"), "utf8")).not.toContain("Draft generated");
    // The curated page is still there (compile only adds its backlinks).
    expect(await readFile(join(root, "technology/svc-bff.md"), "utf8")).toContain(before.slice(0, before.indexOf("\n---\n", 4)));
    expect((await brain("search", "ext-email")).stdout).toContain('"id": "ext-email"');
    expect((await brain("promote", "no-existe", "--write")).stdout).toContain("no draft with that id: no-existe");
  });
});
