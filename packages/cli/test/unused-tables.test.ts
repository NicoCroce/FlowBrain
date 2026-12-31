import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { execute } from "../src/main.js";

// Kysely's generated types describe the whole shared database: only the tables this code queries are part of its brain (dec. 383).
let dir = "";
const w = async (path: string, text: string) => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), text);
};
const page = (name: string) => join(dir, `.flowbrain/shop/technology/table-${name}.md`);
const old = (name: string, summary = "Draft: write the summary.") =>
  `---\nid: table-${name}\ntype: table\nname: ${name}\nsummary: "${summary}"\naliases: [${name}]\n---\n# ${name}\n\nDeclared in \`repo-shop:src/db.d.ts#L3\`; no access detected yet.\n\n## Open questions\n\n- Which database does it live in? Add \`lives_in: [db-…]\` (and the database page if it does not exist).\n`;
const apply = (...args: string[]) => execute(["brains", "apply", ...args, "--root", join(dir, ".flowbrain"), "--lang", "en"], {}, dir);

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-unused-"));
  await w("shop/package.json", JSON.stringify({ name: "shop", dependencies: { express: "4", kysely: "0.27" } }));
  const tables = ["orders", "club", "country", "failed", "noted", "own"];
  await w("shop/src/db.d.ts", ['import type { ColumnType } from "kysely";', ...tables.map((t) => `export interface T${t} {\n  id: number;\n}`), "export interface DB {", ...tables.map((t) => `  ${t}: T${t};`), "}", ""].join("\n"));
  await w("shop/migrations/1.sql", "CREATE TABLE own (id INT PRIMARY KEY);\n");
  await w("shop/src/app.ts", [
    'import express from "express";',
    'import { Kysely } from "kysely";',
    "const app = express();",
    "const db = new Kysely<any>({} as any);",
    'const exists = (table: "club" | "country", id: number) => db.selectFrom(table).select("id").where("id", "=", id).execute();',
    'app.get("/orders", async (_q, res) => { await exists("club", 1); res.json(await db.selectFrom("orders").select("id").execute()); });',
    "",
  ].join("\n"));
  await w(".flowbrain/flowbrain.yaml", "version: 1\nbrains:\n  - name: shop\n    curated: true\n    repos:\n      - path: \"../shop\"\n");
}, 60_000);
afterAll(() => rm(dir, { recursive: true, force: true }));

it("a table that is only in the database types gets no page", async () => {
  const r = await apply();
  expect(r.stderr + r.stdout).toContain("2 tables of the database description are not queried by this code");
  for (const t of ["orders", "club", "country", "own"]) expect(existsSync(page(t)), t).toBe(true);
  for (const t of ["failed", "noted"]) expect(existsSync(page(t)), t).toBe(false);
}, 60_000);

it("the page of an earlier index goes only with --prune, and one somebody completed stays", async () => {
  await writeFile(page("failed"), old("failed"));
  await writeFile(page("noted"), old("noted", "Notes of the back office."));
  const before = await apply();
  expect(before.stdout).toContain("1 still have the page an earlier index gave them; to remove them: flowbrain brains apply shop --prune");
  expect(existsSync(page("failed"))).toBe(true);
  const after = await apply("shop", "--prune");
  expect(after.stdout).toContain("removed the pages of 1 of them");
  expect(after.stdout).toContain("another page names them: table-noted");
  expect(existsSync(page("failed"))).toBe(false);
  expect(existsSync(page("noted"))).toBe(true);
  expect(await readFile(join(dir, ".flowbrain/shop/_build/graph.json"), "utf8")).not.toContain("table-failed");
}, 60_000);
