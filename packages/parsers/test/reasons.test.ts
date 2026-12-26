import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileDir, feature, FilesSchema, impactOf, loadContext, walk, whoCalls, type Context } from "@flowbrain/core";
import { index, writeIndex } from "../src/index.js";
import { commentsOf, reasonsIn } from "../src/reasons.js";

/** Why the code is like that, in the words of its comments (dec. 396). */
const why = (path: string, text: string) => reasonsIn(path, text).map((r) => r.text);

describe("which comments give a reason", () => {
  it("a mark, an explanation or a decision; not what only says what the code does", () => {
    const yes = ["NOTE: the bank answers in cents", "HACK the driver loses the time zone", "Ojo: no es el nombre del equipo", "Bug 1:1: la condición está invertida", "Se repite porque el proveedor corta a los 30 s", "Left empty on purpose", "Precio del plan (decisiones W3)", "See ADR-12"];
    const no = ["Returns the orders of a user", "Nota de crédito que quedó emitida", "Bug tracker client", "Entero positivo; si no, null", "TODO: translate", "eslint-disable-next-line no-console", "Copyright 2026 Acme, because lawyers", "return a; // because", "HTTP 404 in UTF-8"];
    for (const t of yes) expect(why("a.ts", `// ${t}`), t).toEqual([t]);
    for (const t of no) expect(why("a.ts", `// ${t}`), t).toEqual([]);
  });

  it("a whole paragraph, however long, without its neighbours; a list goes with the line that announces it", () => {
    const long = "word ".repeat(400).trim();
    expect(why("a.ts", `/**\n * Reads the order.\n *\n * It is slow because\n * ${long}.\n * @param id the order\n */`)).toEqual([`It is slow because ${long}.`]);
    expect(why("a.ts", "/**\n * Differences with the old one (decision 7):\n * - one\n * - two,\n *   and its end\n *\n * Other text.\n */")).toEqual(["Differences with the old one (decision 7): - one - two, and its end"]);
    expect(why("a.ts", "// It waits\n// because the queue is slow\nx();\n// Other")).toEqual(["It waits because the queue is slow"]);
  });

  it("in each language's comments, and not inside a string", () => {
    expect(why("a.py", 'x = "# because of this"\n# because of that\ndef f():\n    """Waits because the API is slow."""\n')).toEqual(["because of that", "Waits because the API is slow."]);
    expect(why("a.rb", 'puts "#{x} because"\n# because of that\n')).toEqual(["because of that"]);
    expect(why("a.php", "<?php\n#[Route('/because')]\n$a = 'x // because';\n# because of one\n/* because of two */\n")).toEqual(["because of one", "because of two"]);
    expect(why("a.go", "a := `// because`\n// because of that\n")).toEqual(["because of that"]);
    expect(why("a.tsx", "const u = 'https://x.y'; const r = /https?:\\/\\//;\nconst t = <p>Don't</p>;\n{/* because of that */}\nconst s = `\n// because ${1}\n`;\n")).toEqual(["because of that"]);
    expect(why("a.vue", "<!-- because of that -->")).toEqual(["because of that"]);
    expect(commentsOf("a.ts", "a();\n\n// one\n// two\nb(); // three\n").map((c) => [c.line, c.end, c.text])).toEqual([[3, 4, ["one", "two"]], [5, 5, ["three"]]]);
  });
});

describe("the answers carry it", () => {
  let dir: string, ctx: Context;
  const w = async (path: string, text: string) => {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), text);
  };
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "flowbrain-why-"));
    await w("repo/package.json", '{ "name": "api", "dependencies": { "express": "4" } }');
    await w("repo/docs/adr/0012-orders.md", "# Orders");
    await w("repo/src/main.ts", 'import { Router } from "express";\nimport { Orders } from "./orders";\nconst orders = new Orders();\n// Not paged on purpose.\nexport function listOrders(_q: unknown, res: { json(x: unknown): void }) { res.json(orders.list()); }\nexport const router = Router();\nrouter.get("/orders", listOrders);\n');
    await w("repo/src/orders.ts", "// NOTE: this file is shared with the kiosk\n\n/** Orders are never deleted (ADR-12). */\nexport class Orders {\n  // Newest first because the screen shows only one.\n  list() {\n    // HACK: key=AKIAIOSFODNN7EXAMPLE\n    return this.all();\n  }\n  all() {\n    return [];\n  }\n}\n");
    await w("repo/src/orders.test.ts", 'import { it } from "vitest";\n// because of the test\nit("x", () => {});\n');
    const page = (id: string, type: string, extra: string) => `---\nid: ${id}\ntype: ${type}\nname: ${id}\nsummary: ${id}.\n${extra}---\n# ${id}\n`;
    await w("brain/technology/repo-api.md", page("repo-api", "repo", ""));
    await w("brain/technology/svc-api.md", page("svc-api", "svc", "lives_in: [repo-api]\n"));
    await w("brain/product/feat-orders.md", page("feat-orders", "feat", "code:\n  - repo-api:src/\n"));
    const r = await index(join(dir, "repo"), join(dir, "brain"), { repo: "repo-api" } as never);
    FilesSchema.parse(JSON.parse(JSON.stringify(r.files)));
    expect(r.files.files.find((f) => f.path.endsWith(".test.ts"))?.reasons).toBeUndefined();
    await writeIndex(join(dir, "brain"), r);
    await compileDir(join(dir, "brain"));
    ctx = await loadContext(join(dir, "brain"));
  }, 60_000);
  afterAll(() => rm(dir, { recursive: true, force: true }));

  const list = { of: "Orders.list", why: "Newest first because the screen shows only one.", ev: "repo-api:src/orders.ts#L5" };
  const cls = { of: "Orders", why: "Orders are never deleted (ADR-12).", ev: "repo-api:src/orders.ts#L3", doc: "repo-api:docs/adr/0012-orders.md" };

  it("walk: each step its own, and the class only the first time", () => {
    const steps = (walk(ctx, { from: "GET /orders" }) as unknown as { steps: Array<{ symbol: string; why?: string[] }> }).steps;
    expect(steps.map((s) => [s.symbol, s.why])).toEqual([
      ["listOrders", ["L4: Not paged on purpose."]],
      ["Orders.list", ["L5: Newest first because the screen shows only one.", expect.stringMatching(/^L7: HACK: key=\[secreto oculto/), "L3 (Orders): Orders are never deleted (ADR-12). → repo-api:docs/adr/0012-orders.md"]],
      ["Orders.all", undefined],
    ]);
  });

  it("impact and who_calls: those of the method, its class and its file; impact of the endpoint, those of who serves it", () => {
    for (const r of [impactOf(ctx, { piece: "Orders.list" }), whoCalls(ctx, { symbol: "Orders.list" })] as Array<{ why?: unknown[] }>) {
      expect(r.why).toEqual([{ why: "NOTE: this file is shared with the kiosk", ev: "repo-api:src/orders.ts#L1" }, cls, list, expect.objectContaining({ of: "Orders.list", ev: "repo-api:src/orders.ts#L7" })]);
    }
    expect(impactOf(ctx, { piece: "GET /orders" })).toMatchObject({ why: [{ of: "listOrders", why: "Not paged on purpose." }] });
  });

  it("feature: everything its code explains", () => {
    expect((feature(ctx, { id: "feat-orders" }) as { why?: unknown[] }).why).toHaveLength(5);
  });
});
