import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { index } from "../src/index.js";

let dir: string;
const w = async (path: string, text: string) => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), text);
};
beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "flowbrain-joined-")); });
afterAll(() => rm(dir, { recursive: true, force: true }));

/** The table of an `include` is named far below the line of its access (dec. 403). */
it("an extractor adds columns to a joined table the parser already read; one nobody read still has to be named there", async () => {
  const filler = Array.from({ length: 12 }, (_, i) => `        c${i}: ${i},`).join("\n");
  await w("repo/package.json", '{ "name": "api", "dependencies": { "sequelize": "6" } }');
  await w("repo/src/models.ts", `import { Model, DataTypes } from "sequelize";
export class Order extends Model {}
Order.init({ id: DataTypes.INTEGER }, { sequelize, tableName: "orders" });
export class Kind extends Model {}
Kind.init({ id: DataTypes.INTEGER, label: DataTypes.STRING }, { sequelize, tableName: "kinds" });
export class Other extends Model {}
Other.init({ id: DataTypes.INTEGER }, { sequelize, tableName: "others" });
`);
  await w("repo/src/orders.repository.ts", `import { Kind, Order } from "./models";
export class OrdersRepository {
  async all() {
    return Order.findAll({
      where: {
${filler}
      },
      include: [{ model: Kind }],
    });
  }
}
`);
  await w("brain/technology/table-kinds.md", "---\nid: table-kinds\ntype: table\nname: kinds\nsummary: Kinds.\nstatus: active\n---\nx\n");
  const access = (table: string) => ({ file: "src/orders.repository.ts", line: 4, table, verb: "reads", columns: ["label"], onlyColumns: true });
  await w("brain/extractors/repo-api/10-columns.mjs", `process.stdout.write(${JSON.stringify(JSON.stringify({ accesses: [access("kinds"), access("others")] }))});\n`);
  const r = await index(join(dir, "repo"), join(dir, "brain"), { repo: "repo-api", allowNewRepo: true, extractors: { approve: true } });
  const inf = r.extractors[0]!;
  expect(inf.reasons).toEqual([expect.stringContaining("others")]);
  expect([inf.accepted.accesses, inf.rejected]).toEqual([1, 1]);
  expect(r.accesses.filter((a) => a.to === "table-kinds").map((a) => a.columns)).toEqual([["label"]]);
});
