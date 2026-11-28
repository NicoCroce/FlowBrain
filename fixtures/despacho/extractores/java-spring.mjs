// Extractor de java-spring: Spring con un ejecutor genérico (`UseCaseExecutor.run(UseCase useCase, I input)`).
// Los casos de uso se inyectan por constructor con su clase concreta; el controlador los pasa al ejecutor.
import fs from "node:fs";
import path from "node:path";

const RAIZ = process.argv[2] || ".";
const BASE = "src/main/java/com/ejemplo";
const leer = (f) => fs.readFileSync(path.join(RAIZ, f), "utf8").split("\n");
const archivos = fs.readdirSync(path.join(RAIZ, BASE)).filter((f) => f.endsWith(".java")).map((f) => `${BASE}/${f}`);
const out = { simbolos: [], endpoints: [], accesos: [], invocaciones: [] };
const clases = {}, metodos = {};

for (const f of archivos) {
  const l = leer(f);
  const clase = /(?:class|interface)\s+(\w+)/.exec(l.join("\n"))[1];
  clases[clase] = { archivo: f, impl: /implements\s+UseCase\b/.test(l.join("\n")), campos: {} };
  l.forEach((t, i) => {
    const c = /private final (\w+) (\w+);/.exec(t);
    if (c) clases[clase].campos[c[2]] = c[1];
    const m = /^\s{4}public [\w<>, ]+? (\w+)\(.*\)\s*\{/.exec(t);
    if (!m || m[1] === clase) return;
    let fin = i, prof = 0;
    for (let j = i; j < l.length; j++) {
      prof += (l[j].match(/\{/g) || []).length - (l[j].match(/\}/g) || []).length;
      if (prof === 0) { fin = j; break; }
    }
    const nombre = `${clase}.${m[1]}`;
    metodos[nombre] = { archivo: f, clase, linea: i + 1, fin: fin + 1, cuerpo: l.slice(i, fin + 1) };
    out.simbolos.push({ archivo: f, nombre, tipo: "metodo", linea: i + 1, fin: fin + 1 });
    const ep = /@(Post|Get|Put|Delete)Mapping\("([^"]+)"\)/.exec(l[i - 1] || "");
    if (ep) out.endpoints.push({ metodo: ep[1].toUpperCase(), ruta: ep[2].replace(/\{(\w+)\}/g, "{$1}"), archivo: f, linea: i, handler: { archivo: f, simbolo: nombre } });
  });
}
for (const [nombre, m] of Object.entries(metodos)) {
  m.cuerpo.forEach((t, k) => {
    const linea = m.linea + k;
    const sql = /"(INSERT INTO|DELETE FROM|UPDATE|SELECT .* FROM) (\w+)/.exec(t);
    if (sql) out.accesos.push({ archivo: m.archivo, linea, tabla: sql[2], verbo: sql[1] === "SELECT" ? "lee" : "escribe" });
    // El ejecutor despacha por su primer parámetro (`useCase.execute`): una invocación por cada implementación.
    if (/useCase\.execute\(/.test(t))
      for (const [c, x] of Object.entries(clases)) if (x.impl) out.invocaciones.push({ desde: { archivo: m.archivo, simbolo: nombre }, hacia: { archivo: x.archivo, simbolo: `${c}.execute` }, linea, despacho: { por: "0", llamada: "useCase.execute", abstracto: "UseCase.execute" } });
    // `executor.run(campo, …)`: va al ejecutor, ligado a la clase del campo que se pasa.
    const run = /(\w+)\.run\((\w+),/.exec(t);
    const tipo = run && clases[m.clase].campos[run[2]];
    if (run && tipo && clases[tipo]) out.invocaciones.push({ desde: { archivo: m.archivo, simbolo: nombre }, hacia: { archivo: clases.UseCaseExecutor.archivo, simbolo: "UseCaseExecutor.run" }, linea, liga: [{ por: "0", a: [`${clases[tipo].archivo}#${tipo}`] }] });
  });
}
process.stdout.write(JSON.stringify(out));
