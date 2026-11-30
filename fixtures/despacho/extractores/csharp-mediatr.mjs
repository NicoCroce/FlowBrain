// Extractor de csharp-mediatr: ASP.NET con MediatR. `_mediator.Send(new X(...))` va al `IRequestHandler<X>` del repo
// (el mediator es de la librería: el despacho es por el tipo del mensaje, no a todos los Handle).
import fs from "node:fs";
import path from "node:path";

const RAIZ = process.argv[2] || ".";
const archivos = fs.readdirSync(path.join(RAIZ, "src")).filter((f) => f.endsWith(".cs")).map((f) => `src/${f}`);
const out = { simbolos: [], endpoints: [], accesos: [], invocaciones: [] };
const metodos = [], manejador = {};

for (const f of archivos) {
  const l = fs.readFileSync(path.join(RAIZ, f), "utf8").split("\n");
  let clase = null;
  l.forEach((t, i) => {
    const c = /public class (\w+)(?:\s*:\s*IRequestHandler<(\w+)>)?/.exec(t);
    if (c) {
      clase = c[1];
      if (c[2]) manejador[c[2]] = { archivo: f, simbolo: `${clase}.Handle` };
    }
    const m = /^\s{4}public async Task(?:<\w+>)? (\w+)\(/.exec(t);
    if (!m || !clase) return;
    let fin = i, prof = 0, abrio = false;
    for (let j = i + 1; j < l.length; j++) {
      prof += (l[j].match(/\{/g) || []).length - (l[j].match(/\}/g) || []).length;
      if (/\{/.test(l[j])) abrio = true;
      if (abrio && prof === 0) { fin = j; break; }
    }
    const nombre = `${clase}.${m[1]}`;
    metodos.push({ archivo: f, nombre, linea: i + 1, cuerpo: l.slice(i, fin + 1) });
    out.simbolos.push({ archivo: f, nombre, tipo: "metodo", linea: i + 1, fin: fin + 1 });
    const ep = /\[Http(Post|Get|Put|Delete)\("([^"]+)"\)\]/.exec(l[i - 1] || "");
    if (ep) out.endpoints.push({ metodo: ep[1].toUpperCase(), ruta: `/${ep[2]}`, archivo: f, linea: i, handler: { archivo: f, simbolo: nombre } });
  });
}
for (const m of metodos) {
  m.cuerpo.forEach((t, k) => {
    const linea = m.linea + k;
    const sql = /"(INSERT INTO|DELETE FROM|UPDATE) (\w+)/.exec(t);
    if (sql) out.accesos.push({ archivo: m.archivo, linea, tabla: sql[2], verbo: "escribe" });
    const send = /_mediator\.Send\(new (\w+)\(/.exec(t);
    // La línea no nombra al handler sino al mensaje: `llamada` dice lo que está escrito (FlowBrain lo comprueba).
    if (send && manejador[send[1]]) out.invocaciones.push({ desde: { archivo: m.archivo, simbolo: m.nombre }, hacia: manejador[send[1]], linea, llamada: send[1] });
  });
}
process.stdout.write(JSON.stringify(out));
