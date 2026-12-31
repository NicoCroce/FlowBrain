import { describe, expect, it } from "vitest";
import { addCodeToPage, isEndpointMark, readNotProduct, markNotProduct, addDeclaration, changeSpecStatus, readDeclaredCalls, annotateResults, removeBreak, parsePage, SpecSchema } from "../src/index.js";

const PAGE = `---
id: feat-pedidos
type: feat
name: "Pedidos" # el nombre de negocio
aliases: ["orders"]
code:
  - repo-shop:apps/web/src/pedidos
---
# Pedidos

Texto que no se toca.
`;

describe("adding code to a feature", () => {
  it("adds the entry and leaves the rest of the page the same, with its comments", () => {
    const r = addCodeToPage("product/feat-pedidos.md", PAGE, "repo-shop:apps/web/src/api/pedidos.ts");
    expect(r.change).toBe(true);
    expect(r.content).toBe(PAGE.replace("  - repo-shop:apps/web/src/pedidos\n", "  - repo-shop:apps/web/src/pedidos\n  - repo-shop:apps/web/src/api/pedidos.ts\n"));
  });

  it("does not repeat what the page already covers, and creates `code` if it was not there", () => {
    expect(addCodeToPage("p.md", PAGE, "repo-shop:apps/web/src/pedidos/Lista.tsx")).toEqual({ content: PAGE, change: false });
    const without = PAGE.replace("code:\n  - repo-shop:apps/web/src/pedidos\n", "");
    expect(addCodeToPage("p.md", without, "repo-shop:apps/api").content).toContain('aliases: ["orders"]\ncode:\n  - repo-shop:apps/api\n---\n# Pedidos');
    expect(() => addCodeToPage("p.md", PAGE, "../fuera")).toThrow(/invalid code entry/);
  });
});

describe("declaring in calls.yaml", () => {
  const call = { from: "repo-x:src/A.php#A.crear", line: 42, toward: "repo-x:src/B.php#B.emitir", origin: "person" };
  const http = { from: "repo-x:src/api.ts#traer", line: 14, method: "GET", path: "/pedidos/{id}", origin: "person" };

  it("creates the file, adds to each section and what it writes is read back the same", () => {
    const a = addDeclaration(null, "calls", call);
    const b = addDeclaration(a.content, "http", http);
    expect(b.content.startsWith("# Calls the code does not declare")).toBe(true);
    expect(readDeclaredCalls(b.content)).toEqual({ calls: [call], http: [http], libraries: [], rejected: [] });
  });

  it("keeps what was there and does not repeat the same line of the same method", () => {
    const previous = '# resueltas a mano\ncalls:\n  - from: "repo-x:src/A.php#A.crear"\n    line: 42\n    toward: "repo-x:src/B.php#B.emitir"\n    note: "ver services.yaml#L12"\n';
    expect(addDeclaration(previous, "calls", call)).toEqual({ content: previous, change: false });
    const r = addDeclaration(previous, "calls", { ...call, line: 50 });
    expect(r.content.startsWith(previous)).toBe(true);
    expect(readDeclaredCalls(r.content).calls.map((x) => x.line)).toEqual([42, 50]);
    expect(() => addDeclaration("calls: [", "http", http)).toThrow(/invalid YAML/);
  });
});

describe("confirming a spec", () => {
  const WITH = PAGE.replace("---\n# Pedidos", ["specs:", "  - id: sin-stock # la más pedida", "    text: No se puede pedir algo sin stock.", "    type: business", "  - { id: orden, text: Los más nuevos van primero., type: product, status: confirmed }", "---", "# Pedidos"].join("\n"));

  it("changes only the status of that spec and leaves the rest the same", () => {
    const r = changeSpecStatus("product/feat-pedidos.md", WITH, "sin-stock", "confirmed");
    expect(r.change).toBe(true);
    expect(r.content).toContain("  - id: sin-stock # la más pedida\n    text: No se puede pedir algo sin stock.\n    type: business\n    status: confirmed\n");
    expect(r.content).toContain('name: "Pedidos" # el nombre de negocio');
    expect(r.content.endsWith("---\n# Pedidos\n\nTexto que no se toca.\n")).toBe(true);
    const returned = changeSpecStatus("p.md", WITH, "orden", "proposed");
    expect(returned.content).toContain("status: proposed");
    expect(returned.content).not.toContain("status: confirmed");
  });

  it("does not write what is already said, nor a spec or a status that do not exist", () => {
    expect(changeSpecStatus("p.md", WITH, "orden", "confirmed")).toEqual({ content: WITH, change: false });
    expect(changeSpecStatus("p.md", WITH, "sin-stock", "proposed")).toEqual({ content: WITH, change: false });
    expect(() => changeSpecStatus("p.md", WITH, "otra", "confirmed")).toThrow(/has no specification with id otra/);
    expect(() => changeSpecStatus("p.md", PAGE, "sin-stock", "confirmed")).toThrow(/has no specification/);
    expect(() => changeSpecStatus("p.md", WITH, "sin-stock", "lista")).toThrow(/unknown estado/);
  });
});

describe("the ways to break a rule", () => {
  const page = '---\nid: feat-a\ntype: feat\nname: A\nspecs:\n  - id: r1\n    text: "Only yours"\n    type: business\n---\n\nBody.\n';
  const b = { file: "repo-x:src/a.ts", find: '  where: { a: "1",\n\n\t  b },  ', replace: "", what: "It shows everybody's" };
  const rule = (text: string) => SpecSchema.parse((parsePage("p.md", text).data as { specs: unknown[] }).specs[0]);
  it("keep the code to the letter, are added without repeating and only go when a person says so", () => {
    const one = annotateResults("p.md", page, [{ id: "r1", tests: ["repo-x:a.test.ts::t"], breaks: [b, b] }]);
    expect(rule(one.content).breaks).toEqual([b]);
    const other = { ...b, replace: "b" }, two = annotateResults("p.md", one.content, [{ id: "r1", breaks: [other] }]);
    expect(rule(two.content).breaks).toEqual([b, other]);
    expect(annotateResults("p.md", two.content, [{ id: "r1", breaks: [b] }]).change).toBe(false);
    const left = removeBreak("p.md", removeBreak("p.md", two.content, "r1", b).content, "r1", other).content;
    expect(rule(left).breaks).toBeUndefined();
    expect(left).toContain("Body.");
    expect(() => annotateResults("p.md", page, [{ id: "r1", breaks: [{ ...b, file: "../x" }] }])).toThrow();
  });
});

describe("marking as not product (not-product.yaml)", () => {
  it("adds, changes the reason and removes the mark without touching the comments; with no changes it does not write", () => {
    const a = markNotProduct(null, "repo-x:scripts", "script");
    expect(a.change).toBe(true);
    expect(a.content).toContain("# Files that are not product code");
    expect(readNotProduct(a.content).marks).toEqual([{ entry: "repo-x:scripts", reason: "script", origin: "person" }]);
    expect(a.content).toContain('entry: "repo-x:scripts"');
    expect(markNotProduct(a.content, "repo-x:scripts", "script")).toEqual({ content: a.content, change: false });
    const b = markNotProduct(a.content, "repo-x:src/gen/api.ts", "generated");
    const c = markNotProduct(b.content, "repo-x:scripts", "config");
    expect(readNotProduct(c.content).marks.map((m) => [m.entry, m.reason])).toEqual([["repo-x:scripts", "config"], ["repo-x:src/gen/api.ts", "generated"]]);
    const d = markNotProduct(c.content, "repo-x:scripts", null);
    expect(d.change).toBe(true);
    expect(d.content).toContain("# Files that are not product code");
    expect(readNotProduct(d.content).marks.map((m) => m.entry)).toEqual(["repo-x:src/gen/api.ts"]);
    expect(markNotProduct(d.content, "repo-x:scripts", null).change).toBe(false);
    expect(() => markNotProduct(null, "../fuera", "other")).toThrow(/invalid entry/);
    expect(() => markNotProduct(null, "repo-x:a", "porque sí")).toThrow(/unknown reason/);
  });

  it("an endpoint is marked as unused on purpose with the same file and only with the reason unused (dec. 232)", () => {
    const a = markNotProduct(null, "svc-x:POST:/webhooks/pago", "unused");
    expect(a.content).toContain("endpoints nobody calls on purpose");
    expect(a.content).toContain('entry: "svc-x:POST:/webhooks/pago"');
    const b = markNotProduct(a.content, "repo-x:scripts", "script");
    expect(readNotProduct(b.content).marks.map((m) => [m.entry, m.reason])).toEqual([["svc-x:POST:/webhooks/pago", "unused"], ["repo-x:scripts", "script"]]);
    expect(isEndpointMark({ entry: "svc-x:POST:/webhooks/pago" })).toBe(true);
    expect(isEndpointMark({ entry: "repo-x:scripts" })).toBe(false);
    // It is undone the same as a file one.
    expect(readNotProduct(markNotProduct(b.content, "svc-x:POST:/webhooks/pago", null).content).marks.map((m) => m.entry)).toEqual(["repo-x:scripts"]);
    expect(() => markNotProduct(null, "svc-x:GET:/a", "script")).toThrow(/only takes reason unused/);
    expect(() => markNotProduct(null, "repo-x:a", "unused")).toThrow(/only for an endpoint/);
    expect(readNotProduct("not_product:\n  - entry: svc-x:GET:/a\n    reason: test\n  - entry: repo-x:b\n    reason: unused\n").rejected).toHaveLength(2);
  });

  it("when reading it discards what is malformed and says why", () => {
    const r = readNotProduct("not_product:\n  - entry: repo-x:a\n  - entry: nada\n  - entry: repo-x:b\n    reason: raro\n  - entry: repo-x:a\n    reason: test\n");
    expect(r.marks).toEqual([{ entry: "repo-x:a", reason: "other" }]);
    expect(r.rejected).toHaveLength(2);
    expect(readNotProduct("not_product: [").rejected[0]).toMatch(/invalid YAML/);
  });
});
