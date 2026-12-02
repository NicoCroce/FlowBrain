// Extractor de go-interfaces: net/http con un ejecutor `usecase.Execute(h Handler, …)` que llama a `h.Handle()`
// (Handler es una interfaz que implementan varios tipos). Cada handler HTTP pasa un literal `usecase.Tipo{…}`.
import fs from "node:fs";
import path from "node:path";

const ROOT = process.argv[2] || ".";
const files = ["server.go", "usecase/usecase.go"];
const out = { symbols: [], endpoints: [], accesses: [], invocations: [] };
const fns = [], types = {};

for (const f of files) {
  const l = fs.readFileSync(path.join(ROOT, f), "utf8").split("\n");
  l.forEach((t, i) => {
    const ty = /^type (\w+) struct/.exec(t);
    if (ty) types[ty[1]] = { file: f, implements: false };
    const m = /^func (?:\(\w+ \*?(\w+)\) )?(\w+)\(/.exec(t);
    if (!m) return;
    let fin = i;
    for (let j = i + 1; j < l.length; j++) if (l[j] === "}") { fin = j; break; }
    const name = m[1] ? `${m[1]}.${m[2]}` : m[2];
    if (m[1] && m[2] === "Handle" && types[m[1]]) types[m[1]].implements = true;
    fns.push({ file: f, name, line: i + 1, body: l.slice(i, fin + 1) });
    out.symbols.push({ file: f, name, type: m[1] ? "method" : "function", line: i + 1, fin: fin + 1 });
  });
}
const exec = fns.find((x) => x.name === "Execute");
for (const x of fns) {
  x.body.forEach((t, k) => {
    const line = x.line + k;
    const sql = /"(INSERT INTO|DELETE FROM|UPDATE) (\w+)/.exec(t);
    if (sql) out.accesses.push({ file: x.file, line, table: sql[2], verb: "writes" });
    const route = /mux\.HandleFunc\("(\w+) ([^"]+)", s\.(\w+)\)/.exec(t);
    if (route) out.endpoints.push({ method: route[1], path: route[2], file: x.file, line, handler: { file: "server.go", symbol: `Server.${route[3]}` } });
    if (x === exec && /h\.Handle\(/.test(t))
      for (const [n, ty] of Object.entries(types)) if (ty.implements) out.invocations.push({ from: { file: x.file, symbol: "Execute" }, toward: { file: ty.file, symbol: `${n}.Handle` }, line, dispatch: { by: "0", call: "h.Handle", abstract: "Handler.Handle" } });
    const e = /usecase\.Execute\(usecase\.(\w+)\{/.exec(t);
    if (e && types[e[1]]) out.invocations.push({ from: { file: x.file, symbol: x.name }, toward: { file: exec.file, symbol: "Execute" }, line, binding: [{ by: "0", to: [`${types[e[1]].file}#${e[1]}`] }] });
  });
}
process.stdout.write(JSON.stringify(out));
