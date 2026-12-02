import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { addCodeToPage, addDeclaration, changeSpecStatus, interpretRegistry, markNotProduct, parseLegacyYaml, parsePage, readDeclaredCalls, readNotProduct, extractProse, writeOutputs, readFrameworkRoutes, type Outputs } from "../src/index.js";

const crlf = (s: string) => s.replace(/\n/g, "\r\n");

const PAGE = `---
id: feat-pedidos
type: feat
name: "Pedidos" # el nombre de negocio
code:
  - repo-shop:apps/web/src/pedidos
specs:
  - id: orden
    text: Los más nuevos van primero.
    type: product
---
# Pedidos

Texto que no se toca.
`;

describe("files with Windows line endings (CRLF)", () => {
  it("reads a page's frontmatter and body", () => {
    const p = parsePage("p.md", crlf(PAGE));
    expect((p.data as { id: string }).id).toBe("feat-pedidos");
    expect(p.body).toBe("# Pedidos\n\nTexto que no se toca.\n");
    expect(extractProse(crlf(PAGE))).toBe("# Pedidos\n\nTexto que no se toca.");
  });

  it("reads a page that starts with a BOM", () => {
    expect((parsePage("p.md", `\uFEFF${crlf(PAGE)}`).data as { id: string }).id).toBe("feat-pedidos");
  });

  it("reads calls.yaml, not-product.yaml and a registry", () => {
    const calls = crlf('# a mano\ncalls:\n  - from: "repo-x:src/A.php#A.crear"\n    line: 42\n    toward: "repo-x:src/B.php#B.emitir"\n');
    expect(readDeclaredCalls(calls).calls).toHaveLength(1);
    expect(readNotProduct(crlf('not_product:\n  - entry: "repo-x:src/a.ts"\n    reason: test\n')).marks).toEqual([{ entry: "repo-x:src/a.ts", reason: "test" }]);
    const r = interpretRegistry(crlf("version: 1\nbrains:\n  - name: shop\n    repos:\n      - path: ../shop\n"), "/p/.flowbrain");
    expect(r.brains.map((b) => b.name)).toEqual(["shop"]);
    expect(parseLegacyYaml("\uFEFFa: 1\r\n")).toEqual({ a: 1 });
  });

  it("an edit keeps the file's CRLF instead of flipping it to LF", () => {
    const code = addCodeToPage("p.md", crlf(PAGE), "repo-shop:apps/api");
    expect(code.change).toBe(true);
    expect(code.content).toBe(crlf(PAGE.replace("  - repo-shop:apps/web/src/pedidos\n", "  - repo-shop:apps/web/src/pedidos\n  - repo-shop:apps/api\n")));
    expect(code.content.replace(/\r\n/g, "")).not.toContain("\n");
    const spec = changeSpecStatus("p.md", crlf(PAGE), "orden", "confirmed");
    expect(spec.content).toContain("status: confirmed");
    expect(spec.content.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    // The same edit on an LF file stays LF.
    expect(changeSpecStatus("p.md", PAGE, "orden", "confirmed").content).not.toContain("\r");
  });

  it("calls.yaml and not-product.yaml edits keep CRLF and read back the same", () => {
    const previous = crlf('# resueltas a mano\ncalls:\n  - from: "repo-x:src/A.php#A.crear"\n    line: 42\n    toward: "repo-x:src/B.php#B.emitir"\n');
    const a = addDeclaration(previous, "calls", { from: "repo-x:src/A.php#A.crear", line: 50, toward: "repo-x:src/B.php#B.emitir", origin: "person" });
    expect(a.content.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    expect(readDeclaredCalls(a.content).calls.map((c) => c.line)).toEqual([42, 50]);
    const m = markNotProduct(crlf('not_product:\n  - entry: "repo-x:src/a.ts"\n    reason: test\n'), "repo-x:src/b.ts", "config");
    expect(m.content.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    expect(readNotProduct(m.content).marks.map((x) => x.entry)).toEqual(["repo-x:src/a.ts", "repo-x:src/b.ts"]);
  });

  it("reads framework route lists", () => {
    expect(readFrameworkRoutes("[RouterExplorer] Mapped {/users/:id, GET} route\r\n[RouterExplorer] Mapped {/users, POST} route\r\n")).toHaveLength(2);
  });

  it("writeOutputs does not rewrite a file that git turned into CRLF", async () => {
    const dir = await mkdtemp(join(tmpdir(), "flowbrain-crlf-"));
    try {
      const out = { generated: { "INDEX.md": "# INDEX\n\nx\n" }, pages: { "product/a.md": "---\nid: a\n---\n# A\n" } } as unknown as Outputs;
      await writeFile(join(dir, "INDEX.md"), crlf("# INDEX\n\nx\n"));
      expect(await writeOutputs(dir, out)).toEqual(["product/a.md"]);
      expect(await readFile(join(dir, "INDEX.md"), "utf8")).toBe(crlf("# INDEX\n\nx\n"));
      // A real change in a CRLF file is written with CRLF.
      await writeFile(join(dir, "product/a.md"), crlf("---\nid: a\n---\n# Old\n"));
      const changed = { generated: {}, pages: { "product/a.md": "---\nid: a\n---\n# New\n" } } as unknown as Outputs;
      expect(await writeOutputs(dir, changed)).toEqual(["product/a.md"]);
      expect(await readFile(join(dir, "product/a.md"), "utf8")).toBe(crlf("---\nid: a\n---\n# New\n"));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
