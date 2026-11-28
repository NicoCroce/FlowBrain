// Extractor de go-interfaces: net/http con un ejecutor `usecase.Execute(h Handler, …)` que llama a `h.Handle()`
// (Handler es una interfaz que implementan varios tipos). Cada handler HTTP pasa un literal `usecase.Tipo{…}`.
import fs from "node:fs";
import path from "node:path";

const RAIZ = process.argv[2] || ".";
const archivos = ["server.go", "usecase/usecase.go"];
const out = { simbolos: [], endpoints: [], accesos: [], invocaciones: [] };
const fns = [], tipos = {};

for (const f of archivos) {
  const l = fs.readFileSync(path.join(RAIZ, f), "utf8").split("\n");
  l.forEach((t, i) => {
    const ty = /^type (\w+) struct/.exec(t);
    if (ty) tipos[ty[1]] = { archivo: f, implementa: false };
    const m = /^func (?:\(\w+ \*?(\w+)\) )?(\w+)\(/.exec(t);
    if (!m) return;
    let fin = i;
    for (let j = i + 1; j < l.length; j++) if (l[j] === "}") { fin = j; break; }
    const nombre = m[1] ? `${m[1]}.${m[2]}` : m[2];
    if (m[1] && m[2] === "Handle" && tipos[m[1]]) tipos[m[1]].implementa = true;
    fns.push({ archivo: f, nombre, linea: i + 1, cuerpo: l.slice(i, fin + 1) });
    out.simbolos.push({ archivo: f, nombre, tipo: m[1] ? "metodo" : "funcion", linea: i + 1, fin: fin + 1 });
  });
}
const exec = fns.find((x) => x.nombre === "Execute");
for (const x of fns) {
  x.cuerpo.forEach((t, k) => {
    const linea = x.linea + k;
    const sql = /"(INSERT INTO|DELETE FROM|UPDATE) (\w+)/.exec(t);
    if (sql) out.accesos.push({ archivo: x.archivo, linea, tabla: sql[2], verbo: "escribe" });
    const ruta = /mux\.HandleFunc\("(\w+) ([^"]+)", s\.(\w+)\)/.exec(t);
    if (ruta) out.endpoints.push({ metodo: ruta[1], ruta: ruta[2], archivo: x.archivo, linea, handler: { archivo: "server.go", simbolo: `Server.${ruta[3]}` } });
    if (x === exec && /h\.Handle\(/.test(t))
      for (const [n, ty] of Object.entries(tipos)) if (ty.implementa) out.invocaciones.push({ desde: { archivo: x.archivo, simbolo: "Execute" }, hacia: { archivo: ty.archivo, simbolo: `${n}.Handle` }, linea, despacho: { por: "0", llamada: "h.Handle", abstracto: "Handler.Handle" } });
    const e = /usecase\.Execute\(usecase\.(\w+)\{/.exec(t);
    if (e && tipos[e[1]]) out.invocaciones.push({ desde: { archivo: x.archivo, simbolo: x.nombre }, hacia: { archivo: exec.archivo, simbolo: "Execute" }, linea, liga: [{ por: "0", a: [`${tipos[e[1]].archivo}#${e[1]}`] }] });
  });
}
process.stdout.write(JSON.stringify(out));
