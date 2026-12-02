import { describe, expect, it } from "vitest";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { schemaParser, readRepo, type Extraction } from "../src/index.js";

async function schemaOf(files: Record<string, string>) {
  const root = await mkdtemp(join(tmpdir(), "brain-rename-"));
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  const x = schemaParser.extract(readRepo(root)) as Extraction;
  return x.schema ?? [];
}
const cols = (s: Awaited<ReturnType<typeof schemaOf>>, t: string) => s.find((x) => x.table === t)?.columns.map((c) => c.name);

const PRISMA_REBUILD = [
  "-- RedefineTables",
  "PRAGMA foreign_keys=OFF;",
  'CREATE TABLE "new_User" ("id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, "email" TEXT NOT NULL, "name" TEXT);',
  'INSERT INTO "new_User" ("id", "email") SELECT "id", "email" FROM "User";',
  'DROP TABLE "User";',
  'ALTER TABLE "new_User" RENAME TO "User";',
  "PRAGMA foreign_keys=ON;",
].join("\n");

describe("schema-parser: renames, drops and test files", () => {
  it("follows the Prisma SQLite rebuild: User with the new columns and no new_User", async () => {
    const s = await schemaOf({
      "prisma/migrations/001_init/migration.sql": 'CREATE TABLE "User" ("id" INTEGER NOT NULL PRIMARY KEY, "email" TEXT NOT NULL);\n',
      "prisma/migrations/002_name/migration.sql": PRISMA_REBUILD,
    });
    expect(s.map((t) => t.table)).toEqual(["User"]);
    expect(cols(s, "User")).toEqual(["id", "email", "name"]);
    // The evidence points to the CREATE that defines the final columns.
    expect(s[0]!.file).toBe("prisma/migrations/002_name/migration.sql");
    expect(s[0]!.line).toBe(3);
  });

  it("is CRLF-safe", async () => {
    const s = await schemaOf({ "migrations/001.sql": 'CREATE TABLE a (id INT);\r\nALTER TABLE a RENAME TO b;\r\n' });
    expect(s.map((t) => t.table)).toEqual(["b"]);
  });

  it("renames in quoted variants and with schema, and moves the foreign keys pointing to it", async () => {
    const s = await schemaOf({
      "migrations/001.sql": "CREATE TABLE a (id INT PRIMARY KEY);\nCREATE TABLE b (id INT, a_id INT, FOREIGN KEY (a_id) REFERENCES a (id));\nCREATE TABLE c (id INT);\nCREATE TABLE d (id INT);\nCREATE TABLE e (id INT);",
      "migrations/002.sql": [
        "ALTER TABLE IF EXISTS public.a RENAME TO a2;",
        "ALTER TABLE `c` RENAME TO `c2`;",
        "ALTER TABLE [d] RENAME TO [d2];",
        'ALTER TABLE "e" RENAME TO "e2";',
        "ALTER TABLE b RENAME COLUMN a_id TO a2_id;",
      ].join("\n"),
    });
    expect(s.map((t) => t.table)).toEqual(["a2", "b", "c2", "d2", "e2"]);
    expect(cols(s, "b")).toEqual(["id", "a2_id"]);
    expect(s.find((t) => t.table === "b")!.fks).toMatchObject([{ columns: ["a2_id"], table: "a2" }]);
  });

  it("DROP TABLE removes, with IF EXISTS and lists", async () => {
    const s = await schemaOf({
      "migrations/001.sql": "CREATE TABLE a (id INT);\nCREATE TABLE b (id INT);\nCREATE TABLE c (id INT);\nCREATE TABLE d (id INT);",
      "migrations/002.sql": 'DROP TABLE IF EXISTS "a", b;\nDROP TABLE c;',
    });
    expect(s.map((t) => t.table)).toEqual(["d"]);
  });

  it("does not take schema from test files, but does from real migrations", async () => {
    const ddl = "const sql = `CREATE TABLE scratch (id INT)`;\n";
    const s = await schemaOf({
      "src/db.test.ts": ddl,
      "src/db.spec.js": ddl,
      "test/setup.ts": ddl,
      "tests/helpers/db.ts": ddl,
      "packages/x/__tests__/db.ts": ddl,
      "e2e/seed.sql": "CREATE TABLE scratch (id INT);",
      "tests/test_db.py": "CREATE TABLE scratch (id INT)",
      "db/migrations/001.sql": "CREATE TABLE real_table (id INT);",
      "src/migrations/002.ts": "export const up = `CREATE TABLE other_real (id INT)`;",
    });
    expect(s.map((t) => t.table)).toEqual(["other_real", "real_table"]);
  });
});
