import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cmp } from "@flowbrain/core";
import { paqueteDe, type AccesoTabla, type Extraccion, type RepoFuente } from "./tipos.js";

/**
 * Accesos a tablas aprendidos del propio índice (dec. 245). Un parser o un extractor que lee accesos con un patrón
 * (una expresión regular, una lista de operaciones) pierde las llamadas que se escriben un poco distinto: con un
 * argumento de tipo (`Modelo.findOne<Modelo>(`, `repo.FindAsync<Pedido>(`, `query<Fila>(`), partidas en varias líneas
 * o con un join anidado que el patrón tomó por el acceso principal. Eso no depende del ORM ni del lenguaje: es la misma
 * llamada que el índice ya reconoció en otros lugares.
 *
 * Por eso se aprende de lo que el índice ya registró: de cada acceso, el `receptor.operacion(` de su línea (si es la
 * única llamada ahí). Un receptor que siempre va a la misma tabla (visto al menos dos veces) y una operación que
 * siempre significa lo mismo (leer o escribir) bastan para reconocer las demás llamadas iguales del repo, con o sin
 * argumento de tipo y aunque se partan en líneas. Las que no tienen un acceso a esa tabla entre sus paréntesis (de la
 * línea donde empieza la llamada a la línea donde cierra) se suman sin columnas:
 * la fidelidad del archivo dice que faltan y cómo completarlas (un extractor `accesos` con `columnas`).
 *
 * No se suma nada en archivos de test, ni donde un extractor quitó un acceso (`quitados`), ni con un receptor ambiguo
 * (`this`, un cliente de base compartido por varias tablas).
 */

const LLAMADA = /([A-Za-z_$][\w$]*)\s*(?:\?\.|\.|->|::)\s*([A-Za-z_]\w*)\s*(?:<(?:[^<>()]|<[^<>()]*>)*>)?\s*\(/g;

/** Dónde cierra el paréntesis que abre en `abre` (o el final del texto). */
function cierre(texto: string, abre: number): number {
  let prof = 0;
  for (let i = abre; i < texto.length; i++) {
    const ch = texto[i];
    if (ch === "(" || ch === "{" || ch === "[") prof++;
    else if (ch === ")" || ch === "}" || ch === "]") {
      prof--;
      if (prof === 0) return i;
    }
  }
  return texto.length - 1;
}

export interface AccesosAprendidos {
  /** Accesos sumados. */
  sumados: number;
  /** `receptor` → tabla (modelo) aprendida. */
  receptores: Record<string, string>;
}

export function completarAccesosAprendidos(repo: RepoFuente, x: Extraccion, quitados: Array<{ archivo: string; linea: number }> = [], esTest: (ruta: string) => boolean = () => false): AccesosAprendidos {
  const leidos = new Map<string, string[] | null>();
  const lineas = (archivo: string) => {
    if (!leidos.has(archivo)) {
      try {
        leidos.set(archivo, readFileSync(join(repo.raiz, archivo), "utf8").split("\n"));
      } catch {
        leidos.set(archivo, null);
      }
    }
    return leidos.get(archivo)!;
  };
  // Aprender: receptor → tablas, operación → verbos.
  // Un mismo acceso puede venir nombrado por el modelo (parser) o por la tabla (extractor): se comparan por la tabla.
  const fisica = (modelo: string) => (x.modelos.find((m) => m.nombre === modelo)?.tabla ?? modelo).toLowerCase();
  const tablasDe = new Map<string, Map<string, number>>(), modeloDe = new Map<string, string>(), verbosDe = new Map<string, Set<string>>(), exts = new Set<string>();
  /** Receptores con algún ejemplo que no viene de un extractor: lo aprendido de ellos lo vio un parser o una regla. */
  const conEjemploPropio = new Set<string>();
  for (const t of x.tablas) {
    const ls = lineas(t.archivo), l = ls?.[t.linea - 1];
    if (!l || /^\s*(\/\/|\*|#)/.test(l)) continue;
    const calls = [...l.matchAll(LLAMADA)];
    if (calls.length !== 1) continue;
    const [, rec, op] = calls[0]!;
    const m = tablasDe.get(rec!) ?? tablasDe.set(rec!, new Map()).get(rec!)!;
    const k = fisica(t.modelo);
    m.set(k, (m.get(k) ?? 0) + 1);
    if (!t.extractor) conEjemploPropio.add(rec!);
    if (!modeloDe.has(k)) modeloDe.set(k, t.modelo);
    (verbosDe.get(op!) ?? verbosDe.set(op!, new Set()).get(op!)!).add(t.verbo);
    exts.add(t.archivo.slice(t.archivo.lastIndexOf(".")));
  }
  const receptores: Record<string, string> = {};
  for (const [rec, m] of tablasDe) {
    if (rec === "this" || rec === "self" || m.size !== 1) continue;
    const [k, n] = [...m][0]!;
    if (n >= 2) receptores[rec] = modeloDe.get(k)!;
  }
  const out: AccesosAprendidos = { sumados: 0, receptores };
  if (!Object.keys(receptores).length) return out;
  const verbo = (op: string) => {
    const v = verbosDe.get(op);
    return v && v.size === 1 ? ([...v][0] as AccesoTabla["verbo"]) : null;
  };
  const porArchivo = new Map<string, AccesoTabla[]>();
  for (const t of x.tablas) (porArchivo.get(t.archivo) ?? porArchivo.set(t.archivo, []).get(t.archivo)!).push(t);
  const nuevos: AccesoTabla[] = [];
  for (const archivo of repo.archivos) {
    if (esTest(archivo) || !exts.has(archivo.slice(archivo.lastIndexOf(".")))) continue;
    const ls = lineas(archivo);
    if (!ls) continue;
    const texto = ls.join("\n");
    if (!Object.keys(receptores).some((r) => texto.includes(r))) continue;
    // El comienzo de cada línea, para ubicar cada llamada.
    const inicios = [0];
    for (let i = 0; i < texto.length; i++) if (texto[i] === "\n") inicios.push(i + 1);
    const lineaDe = (pos: number) => {
      let a = 0, b = inicios.length - 1;
      while (a < b) {
        const m = (a + b + 1) >> 1;
        if (inicios[m]! <= pos) a = m;
        else b = m - 1;
      }
      return a + 1;
    };
    for (const c of texto.matchAll(LLAMADA)) {
      const modelo = receptores[c[1]!], v = verbo(c[2]!);
      if (!modelo || !v) continue;
      const linea = lineaDe(c.index!), l = ls[linea - 1] ?? "";
      if (/^\s*(\/\/|\*|#)/.test(l)) continue;
      const fin = lineaDe(cierre(texto, c.index! + c[0].length - 1));
      const cerca = (y: { archivo: string; linea: number }) => y.archivo === archivo && y.linea >= linea && y.linea <= fin;
      if ((porArchivo.get(archivo) ?? []).some((t) => fisica(t.modelo) === fisica(modelo) && cerca(t))) continue;
      if (quitados.some(cerca) || nuevos.some((t) => cerca(t) && t.modelo === modelo)) continue;
      // Aprendido solo de lo que declaró un extractor: sale con su confianza (origen extractor), no como del parser.
      nuevos.push({ paquete: paqueteDe(repo, archivo), archivo, linea, modelo, verbo: v, ...(conEjemploPropio.has(c[1]!) ? {} : { extractor: true as const }) });
    }
  }
  nuevos.sort((a, b) => cmp(a.archivo, b.archivo) || a.linea - b.linea);
  x.tablas.push(...nuevos);
  out.sumados = nuevos.length;
  return out;
}
