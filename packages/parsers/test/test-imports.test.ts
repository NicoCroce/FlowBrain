import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testImports } from "../src/test-imports.js";

let root: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "flowbrain-test-imports-"));
  const w = async (path: string, text: string) => { await mkdir(dirname(join(root, path)), { recursive: true }); await writeFile(join(root, path), text); };
  await w("tsconfig.json", '{ "compilerOptions": { "paths": { "@app/*": ["./src/*"] } } }');
  await w("src/pay.ts", "export const pay = 1;");
  await w("src/db.ts", "export const db = 1;");
  await w("src/user.ts", "export const user = 1;");
  await w("src/specs/pay.spec.ts", "import { pay } from '../pay';\nimport { user } from '@app/user';\nimport { db } from '../db';\nimport { it } from 'vitest';\nvi.mock('../db');\n");
});
afterAll(() => rm(root, { recursive: true, force: true }));

describe("what a test file validates by its imports", () => {
  it("takes relative and alias imports, not what it mocks nor packages", () => {
    expect(testImports(root, "src/specs/pay.spec.ts")).toEqual(["src/pay.ts", "src/user.ts"]);
  });
  it("says nothing of a file it cannot read", () => {
    expect(testImports(root, "src/none.spec.ts")).toEqual([]);
  });
});
