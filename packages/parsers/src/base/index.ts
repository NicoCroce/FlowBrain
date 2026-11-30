import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Node } from "web-tree-sitter";
import { extraccionVacia, type Parser, type RepoFuente } from "../tipos.js";
import { lenguajeDeArchivo, parserDe, type LenguajeConGramatica } from "./gramaticas.js";
import { leerPython } from "./python.js";
import { leerGo } from "./go.js";
import { leerJava } from "./java.js";
import { leerCsharp } from "./csharp.js";
import { leerRuby } from "./ruby.js";
import { leerKotlin } from "./kotlin.js";
import { resolverBase, type OpcionesResolver } from "./resolver.js";
import type { BaseArchivo } from "./tipos.js";

export type { BaseArchivo } from "./tipos.js";
export { lenguajeDeArchivo, gramaticasCargadas, GRAMATICAS } from "./gramaticas.js";
export { resolverBase } from "./resolver.js";

/** El lector de cada lenguaje con gramática: del árbol de tree-sitter a la base común. */
export const LECTORES: Record<LenguajeConGramatica, (raiz: Node, ruta: string) => BaseArchivo> = {
  python: leerPython,
  go: leerGo,
  java: leerJava,
  csharp: leerCsharp,
  ruby: leerRuby,
  kotlin: leerKotlin,
};

/** Lee la base de los archivos de un repo que tienen gramática (o de los que pasan `filtro`). Carga solo las gramáticas que hacen falta. */
export async function leerBase(repo: RepoFuente, filtro: (ruta: string) => boolean = () => true, avance?: (fraccion: number) => void): Promise<BaseArchivo[]> {
  const archivos = repo.archivos.filter((a) => lenguajeDeArchivo(a) && filtro(a));
  const out: BaseArchivo[] = [];
  let hechos = 0;
  for (const ruta of archivos) {
    avance?.(hechos++ / Math.max(1, archivos.length));
    const l = lenguajeDeArchivo(ruta)!;
    let src: string;
    try {
      src = readFileSync(join(repo.raiz, ruta), "utf8");
    } catch {
      continue;
    }
    const arbol = (await parserDe(l)).parse(src);
    if (!arbol) continue;
    out.push(LECTORES[l](arbol.rootNode, ruta));
    arbol.delete();
  }
  return out;
}

/** Los módulos de Go del repo (`go.mod`), para resolver sus imports. */
export function modulosGo(repo: RepoFuente): NonNullable<OpcionesResolver["modulosGo"]> {
  const out: NonNullable<OpcionesResolver["modulosGo"]> = [];
  for (const ruta of repo.archivos.filter((a) => a === "go.mod" || a.endsWith("/go.mod"))) {
    try {
      const m = /^module\s+(\S+)/m.exec(readFileSync(join(repo.raiz, ruta), "utf8"))?.[1];
      if (m) out.push({ carpeta: ruta.includes("/") ? ruta.slice(0, ruta.lastIndexOf("/")) : "", modulo: m });
    } catch {
      /* go.mod ilegible: sus imports quedan sin resolver */
    }
  }
  // El módulo más largo primero: un submódulo gana sobre el de la raíz.
  return out.sort((a, b) => b.modulo.length - a.modulo.length);
}

/**
 * La base sintáctica como parser del índice: en Python, Go, Java, C#, Ruby y Kotlin entrega símbolos, llamadas entre
 * métodos resueltas por imports y declaraciones, el camino de error y los huecos (lo que no resolvió). Guarda la base
 * entera en la extracción: sobre ella se aplican las reglas de los frameworks y el perfil del proyecto.
 */
export const baseParser: Parser = {
  nombre: "base-sintactica",
  detect: (repo) => repo.archivos.some((a) => lenguajeDeArchivo(a) !== null),
  extract: async (repo, avance) => {
    const base = await leerBase(repo, () => true, avance && ((f) => avance(0.9 * f)));
    const x = extraccionVacia("base-sintactica");
    x.archivos = resolverBase(base, { modulosGo: modulosGo(repo) });
    x.base = base;
    return x;
  },
};
