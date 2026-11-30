import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Extraccion, RepoFuente } from "./tipos.js";

/**
 * Camino de error (`si_falla`): las llamadas que solo ocurren si algo falla no son pasos del flujo, son lo que hace el
 * que llama cuando falla (un adaptador de errores, un log de error, un rollback, una notificación). TS/JS y PHP lo
 * leen de su árbol (ancestro `catch`, `.catch(cb)`); el resto de los lenguajes, por texto, con las mismas reglas:
 *
 * - Python: el bloque de un `except …:` (por sangría).
 * - Ruby: el bloque de un `rescue` (hasta el próximo `rescue`/`else`/`ensure`/`end` con la misma sangría o menos).
 * - Go: el bloque de un `if err != nil { … }` (cualquier variable `err…`, también `if x, err := f(); err != nil`).
 * - Java, Kotlin, Scala, Groovy, C#, Swift, Dart (y cualquier lenguaje con llaves): el bloque de un `catch (…) { … }`
 *   (con `when (…)` de C#), y en Kotlin el de `.onFailure { … }`.
 *
 * Devuelve rangos de líneas (1-based, inclusivos) donde una llamada es del camino de error. La línea que abre el bloque
 * cuenta solo si el bloque cierra en ella y lo de antes no llama a nada (`} catch (e) { log(e) }`): en
 * `if err := guardar(); err != nil { … }` la llamada a `guardar` es del flujo.
 */
export type LenguajeError = "python" | "ruby" | "go" | "llaves";

const POR_EXTENSION: Array<[RegExp, LenguajeError]> = [
  [/\.py$/, "python"],
  [/\.rb$/, "ruby"],
  [/\.go$/, "go"],
  [/\.(java|kt|kts|scala|groovy|cs|swift|dart)$/, "llaves"],
];
/** El lector por texto que corresponde a un archivo, o `null` si lo lee un parser con árbol (TS/JS, PHP) o no se sabe. */
export const lenguajeDeError = (ruta: string): LenguajeError | null => POR_EXTENSION.find(([r]) => r.test(ruta))?.[1] ?? null;

/** Borra comentarios y el contenido de los textos (deja las comillas y el largo), para contar llaves sin tropezar. */
function sinTextos(src: string, lenguaje: LenguajeError): string {
  const out = src.split("");
  const hash = lenguaje === "python" || lenguaje === "ruby";
  for (let i = 0; i < out.length; i++) {
    const c = src[i]!;
    if (!hash && c === "/" && src[i + 1] === "/") {
      while (i < out.length && src[i] !== "\n") out[i++] = " ";
      i--;
    } else if (!hash && c === "/" && src[i + 1] === "*") {
      while (i < out.length && !(src[i] === "*" && src[i + 1] === "/")) {
        if (src[i] !== "\n") out[i] = " ";
        i++;
      }
      if (i < out.length) out[i] = out[i + 1] = " ";
      i++;
    } else if (hash && c === "#") {
      while (i < out.length && src[i] !== "\n") out[i++] = " ";
      i--;
    } else if (c === '"' || c === "'" || c === "`") {
      // Texto de una línea (o de varias con backtick en Go/Kotlin raw): se vacía hasta la comilla que cierra.
      let j = i + 1;
      while (j < out.length && src[j] !== c && (c === "`" || src[j] !== "\n")) {
        if (src[j] === "\\" && c !== "`") {
          if (src[j + 1] !== "\n") out[j + 1] = " ";
          out[j] = " ";
          j += 2;
          continue;
        }
        if (src[j] !== "\n") out[j] = " ";
        j++;
      }
      i = j;
    }
  }
  return out.join("");
}

const lineaDe = (inicios: number[], pos: number) => {
  let lo = 0, hi = inicios.length - 1;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (inicios[m]! <= pos) lo = m;
    else hi = m - 1;
  }
  return lo + 1;
};

/** Rangos `[desde, hasta]` de líneas del camino de error de un archivo, por texto. */
export function rangosDeError(src: string, lenguaje: LenguajeError): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  if (lenguaje === "python" || lenguaje === "ruby") {
    const lineas = sinTextos(src, lenguaje).split("\n");
    const sangria = (l: string) => /^[ \t]*/.exec(l)![0].replace(/\t/g, "    ").length;
    const abre = lenguaje === "python" ? /^[ \t]*except\b[^:]*:(.*)$/ : /^[ \t]*rescue\b(.*)$/;
    lineas.forEach((l, i) => {
      const m = abre.exec(l);
      if (!m) return;
      const s = sangria(l);
      // `except X: hacer()` en la misma línea (Python): esa línea es del camino de error.
      const enLinea = lenguaje === "python" && m[1]!.trim() !== "";
      let fin = i;
      for (let j = i + 1; j < lineas.length; j++) {
        const t = lineas[j]!;
        if (!t.trim()) continue;
        // Termina en la primera línea con la misma sangría o menos (otro `except`/`rescue`, `else`, `finally`, `ensure`, `end`).
        if (sangria(t) <= s) break;
        fin = j;
      }
      if (enLinea) out.push([i + 1, fin + 1]);
      else if (fin > i) out.push([i + 2, fin + 1]);
    });
    return out;
  }
  const limpio = sinTextos(src, lenguaje);
  const inicios = [0];
  for (let i = 0; i < limpio.length; i++) if (limpio[i] === "\n") inicios.push(i + 1);
  const abre =
    lenguaje === "go"
      ? /\bif\b[^{};\n]*(?:;[^{\n]*)?\berr\w*\s*!=\s*nil\b[^{\n]*\{/g
      : /\bcatch\b\s*(?:\([^)]*\))?\s*(?:when\s*\([^{]*\))?\s*\{|\.onFailure\s*\{/g;
  for (let m = abre.exec(limpio); m; m = abre.exec(limpio)) {
    const llave = m.index + m[0].length - 1;
    let prof = 0, cierre = -1;
    for (let k = llave; k < limpio.length; k++) {
      if (limpio[k] === "{") prof++;
      else if (limpio[k] === "}" && --prof === 0) {
        cierre = k;
        break;
      }
    }
    if (cierre < 0) continue;
    const lAbre = lineaDe(inicios, llave), lCierra = lineaDe(inicios, cierre);
    const antes = limpio.slice(inicios[lAbre - 1]!, m.index);
    // La línea que abre solo cuenta si el bloque cierra en ella y lo de antes no es una llamada.
    const desde = lAbre === lCierra && !/\w\s*\(/.test(antes) && !(lenguaje === "go" && /\(/.test(m[0].slice(0, m[0].indexOf("err")))) ? lAbre : lAbre + 1;
    const hasta = lCierra;
    if (hasta >= desde) out.push([desde, hasta]);
  }
  return out;
}

const BASE_CON_ARBOL = new Set(["python", "go", "java", "csharp", "ruby", "kotlin"]);
const dentro = (rangos: Array<[number, number]>, l: number) => rangos.some(([a, b]) => l >= a && l <= b);

/**
 * Marca `siFalla` en las invocaciones de los archivos que no tienen parser con árbol (Python, Go, Java/Kotlin, C#,
 * Ruby, …), las que sumó un extractor: la que ya dice `siFalla` (o `false`, que el extractor lo quitó) no se toca.
 * Al final borra los `false`: en el índice solo queda `siFalla: true`.
 */
export function marcarSiFallaPorTexto(repo: RepoFuente, x: Extraccion): void {
  for (const a of x.archivos) {
    // La base sintáctica (dec. 284) ya decidió el camino de error de sus llamadas por el árbol: el texto solo mira lo
    // que sumó un extractor.
    const porArbol = BASE_CON_ARBOL.has(a.lenguaje);
    const sinDecidir = (a.invoca ?? []).filter((i) => i.siFalla === undefined && (!porArbol || i.extractor));
    const lenguaje = sinDecidir.length ? lenguajeDeError(a.ruta) : null;
    if (lenguaje) {
      let src: string | null = null;
      try {
        src = readFileSync(join(repo.raiz, a.ruta), "utf8");
      } catch {
        /* sin el archivo no se marca nada */
      }
      const rangos = src ? rangosDeError(src, lenguaje) : [];
      if (rangos.length) for (const i of sinDecidir) if (dentro(rangos, i.linea)) i.siFalla = true;
    }
    for (const i of a.invoca ?? []) if (i.siFalla === false) delete i.siFalla;
  }
}
