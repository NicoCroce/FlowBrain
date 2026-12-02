// Extractor de csharp-mediatr: ASP.NET con MediatR. `_mediator.Send(new X(...))` va al `IRequestHandler<X>` del repo
// (el mediator es de la librería: el despacho es por el tipo del mensaje, no a todos los Handle).
import fs from "node:fs";
import path from "node:path";

const ROOT = process.argv[2] || ".";
const files = fs.readdirSync(path.join(ROOT, "src")).filter((f) => f.endsWith(".cs")).map((f) => `src/${f}`);
const out = { symbols: [], endpoints: [], accesses: [], invocations: [] };
const methods = [], handler = {};

for (const f of files) {
  const l = fs.readFileSync(path.join(ROOT, f), "utf8").split("\n");
  let cls = null;
  l.forEach((t, i) => {
    const c = /public class (\w+)(?:\s*:\s*IRequestHandler<(\w+)>)?/.exec(t);
    if (c) {
      cls = c[1];
      if (c[2]) handler[c[2]] = { file: f, symbol: `${cls}.Handle` };
    }
    const m = /^\s{4}public async Task(?:<\w+>)? (\w+)\(/.exec(t);
    if (!m || !cls) return;
    let end = i, prof = 0, opened = false;
    for (let j = i + 1; j < l.length; j++) {
      prof += (l[j].match(/\{/g) || []).length - (l[j].match(/\}/g) || []).length;
      if (/\{/.test(l[j])) opened = true;
      if (opened && prof === 0) { end = j; break; }
    }
    const name = `${cls}.${m[1]}`;
    methods.push({ file: f, name, line: i + 1, body: l.slice(i, end + 1) });
    out.symbols.push({ file: f, name, type: "method", line: i + 1, end: end + 1 });
    const ep = /\[Http(Post|Get|Put|Delete)\("([^"]+)"\)\]/.exec(l[i - 1] || "");
    if (ep) out.endpoints.push({ method: ep[1].toUpperCase(), path: `/${ep[2]}`, file: f, line: i, handler: { file: f, symbol: name } });
  });
}
for (const m of methods) {
  m.body.forEach((t, k) => {
    const line = m.line + k;
    const sql = /"(INSERT INTO|DELETE FROM|UPDATE) (\w+)/.exec(t);
    if (sql) out.accesses.push({ file: m.file, line, table: sql[2], verb: "writes" });
    const send = /_mediator\.Send\(new (\w+)\(/.exec(t);
    // La línea no nombra al handler sino al mensaje: `llamada` dice lo que está escrito (FlowBrain lo comprueba).
    if (send && handler[send[1]]) out.invocations.push({ from: { file: m.file, symbol: m.name }, toward: handler[send[1]], line, call: send[1] });
  });
}
process.stdout.write(JSON.stringify(out));
