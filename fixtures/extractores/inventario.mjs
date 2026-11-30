// Extractor de ejemplo para fixtures/extractores/inventario (Python, que FlowBrain no lee): calcula cada línea leyendo
// el código, nunca la deja fija, así que sigue citando bien aunque el archivo se corra.
import fs from "node:fs";
import path from "node:path";

const RAIZ = process.argv[2] || ".";
const leer = (f) => fs.readFileSync(path.join(RAIZ, f), "utf8").split("\n");
const linea = (f, re) => leer(f).findIndex((t) => re.test(t)) + 1;
const fin = (f, desde) => {
  const l = leer(f);
  let i = desde;
  while (i < l.length && (l[i].trim() === "" || /^\s/.test(l[i]))) i++;
  while (i > desde && l[i - 1].trim() === "") i--;
  return i;
};
const main = "app/main.py", repo = "app/repo.py";
const crear = linea(main, /^def crear_item\(/), guardar = linea(repo, /^def guardar_item\(/);
process.stdout.write(
  JSON.stringify({
    simbolos: [
      { archivo: main, nombre: "crear_item", tipo: "funcion", linea: crear, fin: fin(main, crear) },
      { archivo: repo, nombre: "guardar_item", tipo: "funcion", linea: guardar, fin: fin(repo, guardar) },
    ],
    endpoints: [{ metodo: "POST", ruta: "/items", archivo: main, linea: linea(main, /^@app\.post\("\/items"\)/), handler: { archivo: main, simbolo: "crear_item" } }],
    invocaciones: [{ desde: { archivo: main, simbolo: "crear_item" }, hacia: { archivo: repo, simbolo: "guardar_item" }, linea: linea(main, /^\s+guardar_item\(/) }],
    accesos: [{ archivo: repo, linea: linea(repo, /INSERT INTO order_items/), tabla: "order_items", verbo: "escribe", columnas: ["sku"] }],
  }),
);
