import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, expect, it } from "vitest";
import { index } from "../src/index.js";

// Whoever describes a database is not its owner: only what the code uses, or the repo creates, is part of the brain (dec. 384).
const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

async function indexed(files: Record<string, string>, deps: Record<string, string> = {}) {
  const dir = await mkdtemp(join(tmpdir(), "brain-described-"));
  dirs.push(dir);
  for (const [f, t] of Object.entries({ "package.json": JSON.stringify({ name: "shop", dependencies: { express: "4", ...deps } }), ...files })) {
    await mkdir(dirname(join(dir, "shop", f)), { recursive: true });
    await writeFile(join(dir, "shop", f), t);
  }
  await mkdir(join(dir, "brain"), { recursive: true });
  const r = await index(join(dir, "shop"), join(dir, "brain"), { allowNewRepo: true });
  return { out: (r.unusedTables ?? []).map((t) => t.table), in: (r.tablesWithoutPage ?? []).map((t) => t.table), unread: (r.unreadQueries ?? []).map((e) => e.split(":")[1]), r };
}
const table = (n: string, extra = "") => `CREATE TABLE \`${n}\` (\n  id INT PRIMARY KEY${extra}\n);\n`;
const query = { "src/q.ts": 'export const q = (pool: any) => pool.query("SELECT id FROM orders");\n' };

it("a dump lists the whole database; a hand-written schema creates its tables", async () => {
  const ddl = table("orders") + table("failed");
  const dump = await indexed({ "db/dump.sql": `-- MySQL dump 10.13  Distrib 8.0\nDROP TABLE IF EXISTS \`failed\`;\n${ddl}`, ...query });
  expect(dump.out).toEqual(["failed"]);
  const own = await indexed({ "db/schema.sql": ddl, ...query });
  expect(own.out).toEqual([]);
  expect(own.in).toContain("failed");
});

it("a migration makes the table the repo's own, whatever the order", async () => {
  const dump = "-- PostgreSQL database dump\n" + table("orders") + table("failed") + table("other");
  for (const f of ["a/dump.sql", "z/dump.sql"]) expect((await indexed({ [f]: dump, "migrations/1.sql": table("failed"), ...query })).out).toEqual(["other"]);
});

it("Prisma without migrations: what is queried and its neighbors stay, the rest is left out", async () => {
  const schema = [
    "model Order {", "  id Int @id", "  customerId Int", "  customer Customer @relation(fields: [customerId], references: [id])", '  @@map("orders")', "}",
    "model Customer {", "  id Int @id", "  countryId Int", "  country Country @relation(fields: [countryId], references: [id])", "}",
    "model Country {", "  id Int @id", "}", "model Failed {", "  id Int @id", "}", "",
  ].join("\n");
  const code = { "src/q.ts": 'import { PrismaClient } from "@prisma/client";\nconst prisma = new PrismaClient();\nexport const q = () => prisma.order.findMany({ include: { customer: true } });\n' };
  expect((await indexed({ "prisma/schema.prisma": schema, ...code }, { "@prisma/client": "5" })).out).toEqual(["Country", "Failed"]);
  expect((await indexed({ "prisma/schema.prisma": schema, "prisma/migrations/1/migration.sql": table("Failed") + table("Country"), ...code }, { "@prisma/client": "5" })).out).toEqual([]);
});

it("Drizzle described and models a tool generated are descriptions; a model somebody wrote is not", async () => {
  const drizzle = 'import { mysqlTable, int } from "drizzle-orm/mysql-core";\nexport const failed = mysqlTable("failed", { id: int("id") });\n';
  expect((await indexed({ "src/schema.ts": drizzle, ...query })).out).toEqual(["failed"]);
  const django = 'from django.db import models\n\nclass Failed(models.Model):\n    name = models.CharField(max_length=5)\n\n    class Meta:\n        db_table = "failed"\n';
  expect((await indexed({ "app/models.py": "# This is an auto-generated Django model module.\n" + django, ...query })).out).toEqual(["failed"]);
  expect((await indexed({ "app/models.py": django, ...query })).out).toEqual([]);
});

it("if no access could be read, nothing is said to be unused", async () => {
  const x = await indexed({ "db/dump.sql": "-- MySQL dump 10.13\n" + table("orders") });
  expect(x.out).toEqual([]);
  expect(x.in).toEqual(["orders"]);
});

it("a table named by a constant is read; one known only when it runs is said, with its line", async () => {
  const x = await indexed({
    "db/dump.sql": "-- MySQL dump 10.13\n" + table("orders") + table("club") + table("failed"),
    "src/q.ts": [
      'const T = "club";',
      "export const a = (pool: any) => pool.query(`SELECT id FROM ${T}`);",
      "export const b = (pool: any, table: string) => pool.query(`SELECT id FROM ${table} WHERE id = 1`);",
      "export const c = (pool: any, id: number) => pool.query(`SELECT id FROM orders WHERE id = ${id}`);",
      "export const d = (name: string) => console.log(`Update ${name} failed`);",
      "",
    ].join("\n"),
  });
  expect(x.out).toEqual(["failed"]);
  expect(x.unread).toEqual(["src/q.ts#L3"]);
  expect(x.r.notices?.join("\n")).toContain("src/q.ts#L3");
});

it("the pieces of a query are not names; aliases of types and dictionaries of tables are read", async () => {
  const x = await indexed({
    "db/dump.sql": "-- MySQL dump 10.13\n" + ["orders", "club", "country", "team", "failed"].map((t) => table(t)).join(""),
    "src/types.ts": 'export type Named = "club" | "country";\n',
    "src/q.ts": [
      'import { sql } from "./sql";',
      'import type { Named } from "./types";',
      'const TABLES = { a: "orders", b: "team" } as const;',
      "const sub = () => sql`(SELECT id FROM orders)`;",
      "export const a = (part: any) => sql`SELECT x.id FROM ${sub()} x JOIN ${part} y ON y.id = x.id`;",
      "export const b = (t: Named) => sql`SELECT id FROM ${sql.table(t)}`;",
      'export const c = (k: "a" | "b") => sql`DELETE FROM ${sql.table(TABLES[k])}`;',
      "export const d = (t: string) => sql`INSERT INTO ${sql.table(t)} VALUES (1)`;",
      "",
    ].join("\n"),
  });
  expect(x.out).toEqual(["failed"]);
  expect(x.unread).toEqual(["src/q.ts#L8"]);
});

it("a private helper that gets the table: the access is that of whoever calls it", async () => {
  const x = await indexed({
    "db/dump.sql": "-- MySQL dump 10.13\n" + ["orders", "club", "failed"].map((t) => table(t)).join(""),
    "src/q.ts": [
      "export class Repo {",
      "  constructor(private db: any) {}",
      '  add() { return this.insert("orders"); }',
      '  addClub() { return this.insert("club"); }',
      "  private insert(table: string) { return this.db.query(`INSERT INTO ${table} VALUES (1)`); }",
      "  wipe(table: string) { return this.db.query(`DELETE FROM ${table}`); }",
      "}",
      "",
    ].join("\n"),
  });
  expect(x.out).toEqual(["failed"]);
  expect(x.unread).toEqual(["src/q.ts#L6"]);
  expect(x.r.pending.map((p) => `${p.goal} ${p.evidence.split("#")[1]}`).sort()).toEqual(["club L4", "orders L3"]);
});

it("Kysely: constants and ternaries are read, subqueries are not names", async () => {
  const x = await indexed({
    "src/db.d.ts": ['import type { ColumnType } from "kysely";', ...["orders", "club", "country", "failed"].map((t) => `export interface T${t} {\n  id: number;\n}`), "export interface DB {", "  orders: Torders;", "  club: Tclub;", "  country: Tcountry;", "  failed: Tfailed;", "}", ""].join("\n"),
    "src/q.ts": [
      'import { Kysely } from "kysely";',
      "const db = new Kysely<any>({} as any);",
      'const T = "orders";',
      'export const a = (x: boolean) => db.selectFrom(x ? "club" : "country").selectAll().execute();',
      "export const b = () => db.selectFrom(T).selectAll().execute();",
      'export const c = () => { const sub = db.selectFrom("orders").as("s"); return db.selectFrom(sub).selectAll().execute(); };',
      "export const d = (t: any) => db.deleteFrom(t).execute();",
      "",
    ].join("\n"),
  }, { kysely: "0.27" });
  expect(x.out).toEqual(["failed"]);
  expect(x.unread).toEqual(["src/q.ts#L7"]);
});
