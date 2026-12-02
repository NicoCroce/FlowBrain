// Extractor de java-spring: Spring con un ejecutor genérico (`UseCaseExecutor.run(UseCase useCase, I input)`).
// Los casos de uso se inyectan por constructor con su clase concreta; el controlador los pasa al ejecutor.
import fs from "node:fs";
import path from "node:path";

const ROOT = process.argv[2] || ".";
const BASE = "src/main/java/com/example";
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8").split("\n");
const files = fs.readdirSync(path.join(ROOT, BASE)).filter((f) => f.endsWith(".java")).map((f) => `${BASE}/${f}`);
const out = { symbols: [], endpoints: [], accesses: [], invocations: [] };
const classes = {}, methods = {};

for (const f of files) {
  const l = read(f);
  const cls = /(?:class|interface)\s+(\w+)/.exec(l.join("\n"))[1];
  classes[cls] = { file: f, impl: /implements\s+UseCase\b/.test(l.join("\n")), fields: {} };
  l.forEach((t, i) => {
    const c = /private final (\w+) (\w+);/.exec(t);
    if (c) classes[cls].fields[c[2]] = c[1];
    const m = /^\s{4}public [\w<>, ]+? (\w+)\(.*\)\s*\{/.exec(t);
    if (!m || m[1] === cls) return;
    let end = i, prof = 0;
    for (let j = i; j < l.length; j++) {
      prof += (l[j].match(/\{/g) || []).length - (l[j].match(/\}/g) || []).length;
      if (prof === 0) { end = j; break; }
    }
    const name = `${cls}.${m[1]}`;
    methods[name] = { file: f, class: cls, line: i + 1, end: end + 1, body: l.slice(i, end + 1) };
    out.symbols.push({ file: f, name, type: "method", line: i + 1, end: end + 1 });
    const ep = /@(Post|Get|Put|Delete)Mapping\("([^"]+)"\)/.exec(l[i - 1] || "");
    if (ep) out.endpoints.push({ method: ep[1].toUpperCase(), path: ep[2].replace(/\{(\w+)\}/g, "{$1}"), file: f, line: i, handler: { file: f, symbol: name } });
  });
}
for (const [name, m] of Object.entries(methods)) {
  m.body.forEach((t, k) => {
    const line = m.line + k;
    const sql = /"(INSERT INTO|DELETE FROM|UPDATE|SELECT .* FROM) (\w+)/.exec(t);
    if (sql) out.accesses.push({ file: m.file, line, table: sql[2], verb: sql[1] === "SELECT" ? "reads" : "writes" });
    // El ejecutor despacha por su primer parámetro (`useCase.execute`): una invocación por cada implementación.
    if (/useCase\.execute\(/.test(t))
      for (const [c, x] of Object.entries(classes)) if (x.impl) out.invocations.push({ from: { file: m.file, symbol: name }, toward: { file: x.file, symbol: `${c}.execute` }, line, dispatch: { by: "0", call: "useCase.execute", abstract: "UseCase.execute" } });
    // `executor.run(campo, …)`: va al ejecutor, ligado a la clase del campo que se pasa.
    const run = /(\w+)\.run\((\w+),/.exec(t);
    const type = run && classes[m.class].fields[run[2]];
    if (run && type && classes[type]) out.invocations.push({ from: { file: m.file, symbol: name }, toward: { file: classes.UseCaseExecutor.file, symbol: "UseCaseExecutor.run" }, line, binding: [{ by: "0", to: [`${classes[type].file}#${type}`] }] });
  });
}
process.stdout.write(JSON.stringify(out));
