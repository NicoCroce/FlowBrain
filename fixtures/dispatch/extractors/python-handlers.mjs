// Extractor de python-handlers: Flask con un ejecutor genérico `run(handler: Handler, payload)` que llama a
// `handler.handle()` (Handler es un Protocol que implementan varias clases). Cada ruta pasa `Clase()`.
import fs from "node:fs";
import path from "node:path";

const ROOT = process.argv[2] || ".";
const files = fs.readdirSync(path.join(ROOT, "app")).filter((f) => f.endsWith(".py")).map((f) => `app/${f}`);
const out = { symbols: [], endpoints: [], accesses: [], invocations: [] };
const defs = [], classes = {};

for (const f of files) {
  const l = fs.readFileSync(path.join(ROOT, f), "utf8").split("\n");
  let cls = null;
  l.forEach((t, i) => {
    const c = /^class (\w+)(\(Protocol\))?:/.exec(t);
    if (c) { cls = c[1]; classes[cls] = { file: f, protocol: !!c[2] }; return; }
    const d = /^(\s*)def (\w+)\(/.exec(t);
    if (!d) return;
    if (!d[1]) cls = null;
    let end = i;
    for (let j = i + 1; j < l.length; j++) {
      if (l[j].trim() && (l[j].match(/^\s*/)[0].length <= d[1].length)) break;
      if (l[j].trim()) end = j;
    }
    const name = cls ? `${cls}.${d[2]}` : d[2];
    if (cls && classes[cls].protocol) return;
    defs.push({ file: f, name, line: i + 1, body: l.slice(i, end + 1) });
    out.symbols.push({ file: f, name, type: cls ? "method" : "function", line: i + 1, end: end + 1 });
    const ep = /^@app\.(post|get|put|delete)\("([^"]+)"\)/.exec(l[i - 1] || "");
    if (ep) out.endpoints.push({ method: ep[1].toUpperCase(), path: ep[2].replace(/<(\w+)>/g, "{$1}"), file: f, line: i, handler: { file: f, symbol: name } });
  });
}
const run = defs.find((d) => d.name === "run");
for (const d of defs) {
  d.body.forEach((t, k) => {
    const line = d.line + k;
    const sql = /"(INSERT INTO|DELETE FROM|UPDATE) (\w+)/.exec(t);
    if (sql) out.accesses.push({ file: d.file, line, table: sql[2], verb: "writes" });
    if (d === run && /handler\.handle\(/.test(t))
      for (const [c, x] of Object.entries(classes)) if (!x.protocol) out.invocations.push({ from: { file: d.file, symbol: "run" }, toward: { file: x.file, symbol: `${c}.handle` }, line, dispatch: { by: "0", call: "handler.handle", abstract: "Handler.handle" } });
    const r = /\brun\((\w+)\(\)/.exec(t);
    if (r && d !== run && classes[r[1]]) out.invocations.push({ from: { file: d.file, symbol: d.name }, toward: { file: run.file, symbol: "run" }, line, binding: [{ by: "0", to: [`${classes[r[1]].file}#${r[1]}`] }] });
  });
}
process.stdout.write(JSON.stringify(out));
