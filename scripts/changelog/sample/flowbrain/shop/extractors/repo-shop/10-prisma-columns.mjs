// Sample project extractor (what an agent would write after studying the repo): the Prisma calls of
// apps/payments say which columns they read and write. `data: { … }` are written, `where`/`select` are read.
import fs from "node:fs";
import path from "node:path";

const repo = process.argv[2] ?? process.env.FLOWBRAIN_REPO ?? ".";
const MODELS = { payment: "Payment", refund: "Refund" };
const WRITES = new Set(["create", "update", "upsert", "delete", "updateMany", "deleteMany"]);
// Top-level keys of an object literal, shorthand included (`{ orderId, status: "x" }` → orderId, status).
const keys = (txt) => {
  const parts = [];
  let depth = 0, current = "";
  for (const c of txt) {
    if ("{([".includes(c)) depth++;
    if ("})]".includes(c)) depth--;
    if (c === "," && depth === 0) { parts.push(current); current = ""; } else current += c;
  }
  parts.push(current);
  return parts.map((p) => /^\s*(\w+)/.exec(p)?.[1]).filter(Boolean);
};
const block = (line, name) => {
  const i = line.indexOf(`${name}: {`);
  if (i < 0) return "";
  let depth = 0;
  for (let j = i + name.length + 2; j < line.length; j++) {
    if (line[j] === "{") depth++;
    if (line[j] === "}" && --depth === 0) return line.slice(i + name.length + 3, j);
  }
  return "";
};

const accesses = [];
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (p.endsWith(".ts")) {
      fs.readFileSync(p, "utf8").split("\n").forEach((line, i) => {
        const m = /prisma\.(\w+)\.(\w+)\(/.exec(line);
        if (!m || !MODELS[m[1]]) return;
        const file = path.relative(repo, p);
        const reads = [...keys(block(line, "where")), ...keys(block(line, "select"))];
        const writes = keys(block(line, "data"));
        if (WRITES.has(m[2]) && writes.length) accesses.push({ file, line: i + 1, table: MODELS[m[1]], verb: "writes", columns: writes });
        if (reads.length) accesses.push({ file, line: i + 1, table: MODELS[m[1]], verb: "reads", columns: reads });
      });
    }
  }
};
const src = path.join(repo, "apps/payments/src");
if (fs.existsSync(src)) walk(src);
console.log(JSON.stringify({ accesses }));
