// Extractor de python-handlers: Flask con un ejecutor genérico `run(handler: Handler, payload)` que llama a
// `handler.handle()` (Handler es un Protocol que implementan varias clases). Cada ruta pasa `Clase()`.
import fs from "node:fs";
import path from "node:path";

const RAIZ = process.argv[2] || ".";
const archivos = fs.readdirSync(path.join(RAIZ, "app")).filter((f) => f.endsWith(".py")).map((f) => `app/${f}`);
const out = { simbolos: [], endpoints: [], accesos: [], invocaciones: [] };
const defs = [], clases = {};

for (const f of archivos) {
  const l = fs.readFileSync(path.join(RAIZ, f), "utf8").split("\n");
  let clase = null;
  l.forEach((t, i) => {
    const c = /^class (\w+)(\(Protocol\))?:/.exec(t);
    if (c) { clase = c[1]; clases[clase] = { archivo: f, protocolo: !!c[2] }; return; }
    const d = /^(\s*)def (\w+)\(/.exec(t);
    if (!d) return;
    if (!d[1]) clase = null;
    let fin = i;
    for (let j = i + 1; j < l.length; j++) {
      if (l[j].trim() && (l[j].match(/^\s*/)[0].length <= d[1].length)) break;
      if (l[j].trim()) fin = j;
    }
    const nombre = clase ? `${clase}.${d[2]}` : d[2];
    if (clase && clases[clase].protocolo) return;
    defs.push({ archivo: f, nombre, linea: i + 1, cuerpo: l.slice(i, fin + 1) });
    out.simbolos.push({ archivo: f, nombre, tipo: clase ? "metodo" : "funcion", linea: i + 1, fin: fin + 1 });
    const ep = /^@app\.(post|get|put|delete)\("([^"]+)"\)/.exec(l[i - 1] || "");
    if (ep) out.endpoints.push({ metodo: ep[1].toUpperCase(), ruta: ep[2].replace(/<(\w+)>/g, "{$1}"), archivo: f, linea: i, handler: { archivo: f, simbolo: nombre } });
  });
}
const run = defs.find((d) => d.nombre === "run");
for (const d of defs) {
  d.cuerpo.forEach((t, k) => {
    const linea = d.linea + k;
    const sql = /"(INSERT INTO|DELETE FROM|UPDATE) (\w+)/.exec(t);
    if (sql) out.accesos.push({ archivo: d.archivo, linea, tabla: sql[2], verbo: "escribe" });
    if (d === run && /handler\.handle\(/.test(t))
      for (const [c, x] of Object.entries(clases)) if (!x.protocolo) out.invocaciones.push({ desde: { archivo: d.archivo, simbolo: "run" }, hacia: { archivo: x.archivo, simbolo: `${c}.handle` }, linea, despacho: { por: "0", llamada: "handler.handle", abstracto: "Handler.handle" } });
    const r = /\brun\((\w+)\(\)/.exec(t);
    if (r && d !== run && clases[r[1]]) out.invocaciones.push({ desde: { archivo: d.archivo, simbolo: d.nombre }, hacia: { archivo: run.archivo, simbolo: "run" }, linea, liga: [{ por: "0", a: [`${clases[r[1]].archivo}#${r[1]}`] }] });
  });
}
process.stdout.write(JSON.stringify(out));
