// Extractor de ejemplo para fixtures/extractors/inventory (Python, que FlowBrain no lee): calcula cada línea leyendo
// el código, nunca la deja fija, así que sigue citando bien aunque el archivo se corra.
import fs from "node:fs";
import path from "node:path";

const ROOT = process.argv[2] || ".";
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8").split("\n");
const line = (f, re) => read(f).findIndex((t) => re.test(t)) + 1;
const endOf = (f, from) => {
  const l = read(f);
  let i = from;
  while (i < l.length && (l[i].trim() === "" || /^\s/.test(l[i]))) i++;
  while (i > from && l[i - 1].trim() === "") i--;
  return i;
};
const main = "app/main.py", repo = "app/repo.py";
const create = line(main, /^def create_item\(/), save = line(repo, /^def save_item\(/);
process.stdout.write(
  JSON.stringify({
    symbols: [
      { file: main, name: "create_item", type: "function", line: create, end: endOf(main, create) },
      { file: repo, name: "save_item", type: "function", line: save, end: endOf(repo, save) },
    ],
    endpoints: [{ method: "POST", path: "/items", file: main, line: line(main, /^@app\.post\("\/items"\)/), handler: { file: main, symbol: "create_item" } }],
    invocations: [{ from: { file: main, symbol: "create_item" }, toward: { file: repo, symbol: "save_item" }, line: line(main, /^\s+save_item\(/) }],
    accesses: [{ file: repo, line: line(repo, /INSERT INTO order_items/), table: "order_items", verb: "writes", columns: ["sku"] }],
  }),
);
