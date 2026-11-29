// Sample project extractor (what an agent would write after studying the repo): the Prisma calls of
// apps/payments say which columns they read and write. `data: { … }` are written, `where`/`select` are read.
import fs from "node:fs";
import path from "node:path";

const repo = process.argv[2] ?? process.env.FLOWBRAIN_REPO ?? ".";
const MODELOS = { pago: "Pago", reembolso: "Reembolso" };
const ESCRIBE = new Set(["create", "update", "upsert", "delete", "updateMany", "deleteMany"]);
// Top-level keys of an object literal, shorthand included (`{ pedidoId, estado: "x" }` → pedidoId, estado).
const claves = (txt) => {
  const partes = [];
  let prof = 0, actual = "";
  for (const c of txt) {
    if ("{([".includes(c)) prof++;
    if ("})]".includes(c)) prof--;
    if (c === "," && prof === 0) { partes.push(actual); actual = ""; } else actual += c;
  }
  partes.push(actual);
  return partes.map((p) => /^\s*(\w+)/.exec(p)?.[1]).filter(Boolean);
};
const bloque = (linea, nombre) => {
  const i = linea.indexOf(`${nombre}: {`);
  if (i < 0) return "";
  let prof = 0;
  for (let j = i + nombre.length + 2; j < linea.length; j++) {
    if (linea[j] === "{") prof++;
    if (linea[j] === "}" && --prof === 0) return linea.slice(i + nombre.length + 3, j);
  }
  return "";
};

const accesos = [];
const recorrer = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) recorrer(p);
    else if (p.endsWith(".ts")) {
      fs.readFileSync(p, "utf8").split("\n").forEach((linea, i) => {
        const m = /prisma\.(\w+)\.(\w+)\(/.exec(linea);
        if (!m || !MODELOS[m[1]]) return;
        const archivo = path.relative(repo, p);
        const lee = [...claves(bloque(linea, "where")), ...claves(bloque(linea, "select"))];
        const escribe = claves(bloque(linea, "data"));
        if (ESCRIBE.has(m[2]) && escribe.length) accesos.push({ archivo, linea: i + 1, tabla: MODELOS[m[1]], verbo: "escribe", columnas: escribe });
        if (lee.length) accesos.push({ archivo, linea: i + 1, tabla: MODELOS[m[1]], verbo: "lee", columnas: lee });
      });
    }
  }
};
const src = path.join(repo, "apps/payments/src");
if (fs.existsSync(src)) recorrer(src);
console.log(JSON.stringify({ accesos }));
