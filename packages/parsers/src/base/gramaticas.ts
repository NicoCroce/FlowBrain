import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Language, Parser as TSParser } from "web-tree-sitter";
import type { LenguajeBase } from "./tipos.js";

/**
 * Gramáticas de tree-sitter en WASM (sin binarios nativos). Cada una se carga la primera vez que un repo tiene un
 * archivo de ese lenguaje: un repo de Python no paga Ruby ni C#. El paquete publicado trae los `.wasm` junto al
 * bundle (`dist/`, los copia `scripts/build.mjs`); en desarrollo se toman de los paquetes de cada gramática.
 */
export const GRAMATICAS: Record<Exclude<LenguajeBase, "typescript" | "php">, { paquete: string; wasm: string; extensiones: RegExp }> = {
  python: { paquete: "tree-sitter-python", wasm: "tree-sitter-python.wasm", extensiones: /\.pyi?$/ },
  go: { paquete: "tree-sitter-go", wasm: "tree-sitter-go.wasm", extensiones: /\.go$/ },
  java: { paquete: "tree-sitter-java", wasm: "tree-sitter-java.wasm", extensiones: /\.java$/ },
  csharp: { paquete: "tree-sitter-c-sharp", wasm: "tree-sitter-c_sharp.wasm", extensiones: /\.cs$/ },
  ruby: { paquete: "tree-sitter-ruby", wasm: "tree-sitter-ruby.wasm", extensiones: /\.(rb|rake)$/ },
  kotlin: { paquete: "@tree-sitter-grammars/tree-sitter-kotlin", wasm: "tree-sitter-kotlin.wasm", extensiones: /\.kts?$/ },
};
export type LenguajeConGramatica = keyof typeof GRAMATICAS;

/** El lenguaje con gramática propia de un archivo, por su extensión (`null` si no tiene). */
export function lenguajeDeArchivo(ruta: string): LenguajeConGramatica | null {
  for (const [l, g] of Object.entries(GRAMATICAS) as Array<[LenguajeConGramatica, (typeof GRAMATICAS)[LenguajeConGramatica]]>) if (g.extensiones.test(ruta)) return l;
  return null;
}

let iniciado: Promise<void> | null = null;
const cargados = new Map<LenguajeConGramatica, Promise<TSParser>>();

/** Dónde está el `.wasm` de una gramática: junto al bundle publicado o en su paquete. */
export function rutaDeGramatica(l: LenguajeConGramatica): string {
  const g = GRAMATICAS[l];
  const junto = join(dirname(fileURLToPath(import.meta.url)), g.wasm);
  if (existsSync(junto)) return junto;
  return createRequire(import.meta.url).resolve(`${g.paquete}/${g.wasm}`);
}

/** El parser de un lenguaje, cargado una sola vez por proceso. */
export function parserDe(l: LenguajeConGramatica): Promise<TSParser> {
  let p = cargados.get(l);
  if (!p) {
    p = (async () => {
      iniciado ??= TSParser.init();
      await iniciado;
      const parser = new TSParser();
      parser.setLanguage(await Language.load(rutaDeGramatica(l)));
      return parser;
    })();
    cargados.set(l, p);
  }
  return p;
}

/** Lenguajes cuya gramática ya se cargó en este proceso (para medir y para los tests de carga perezosa). */
export const gramaticasCargadas = (): LenguajeConGramatica[] => [...cargados.keys()].sort();
