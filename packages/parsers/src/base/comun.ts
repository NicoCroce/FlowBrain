import type { Node } from "web-tree-sitter";
import type { AnotacionBase, ValorBase } from "./tipos.js";

/** Ayudas de árbol compartidas por los lectores de cada lenguaje. */

export const hijos = (n: Node | null | undefined): Node[] => (n ? (n.namedChildren.filter(Boolean) as Node[]) : []);
export const campo = (n: Node | null | undefined, f: string): Node | null => n?.childForFieldName(f) ?? null;
export const linea = (n: Node) => n.startPosition.row + 1;
export const fin = (n: Node) => n.endPosition.row + 1;
/** Primer hijo con nombre de alguno de estos tipos. */
export const hijo = (n: Node | null | undefined, ...tipos: string[]): Node | null => hijos(n).find((c) => tipos.includes(c.type)) ?? null;
/** Descendientes de estos tipos (sin cortar en funciones anidadas). */
export const desc = (n: Node, ...tipos: string[]): Node[] => n.descendantsOfType(tipos).filter(Boolean) as Node[];
/** El texto de una llamada en una línea (sin recortar: la base no se guarda en el índice, solo la leen las reglas). */
export const corto = (s: string) => s.replace(/\s+/g, " ").trim();

/** Saca genéricos, punteros, nulabilidad y arreglos de un tipo escrito: `*Store` → `Store`, `List<User>` → `List`, `Optional[Repo]` → `Optional`. */
export const tipoBase = (t: string): string =>
  t
    .replace(/^[*&]+|\?$/g, "")
    .replace(/<.*$|\[.*$/s, "")
    .replace(/^(?:const|readonly|final|ref|out|in)\s+/, "")
    .trim()
    .split(/[.:]+/)
    .pop() ?? t;

/**
 * El tipo útil para resolver de un tipo escrito: el que está adentro de los envoltorios de nulabilidad o de inyección
 * (`Optional[Repo]`, `Annotated[Repo, Depends(...)]`, `Nullable<Repo>`), y si no, el tipo base.
 */
export function tipoUtil(t: string): string {
  const s = t.trim();
  const m = /^(?:typing\.)?(?:Optional|Annotated|Type|Nullable|Lazy|Provider|IOptions|Ref)\s*[[<]\s*([^,\]>]+)/.exec(s);
  return tipoBase(m ? m[1]! : s.replace(/\s*\|\s*None$/, ""));
}

/** Un valor construido a partir de partes: siempre `texto`, y `literal`/`nuevo`/`nombre` si se saben. */
export function valor(texto: string, extra: Omit<ValorBase, "texto"> = {}): ValorBase {
  return { texto: corto(texto), ...extra };
}

/** Une los argumentos de una anotación o una llamada que solo tienen texto: atajo para los lectores. */
export const anotacion = (nombre: string, n: Node, args: ValorBase[]): AnotacionBase => ({ nombre, linea: linea(n), args });

/** Cuenta las líneas con errores de sintaxis del árbol (`ERROR` y nodos faltantes), sin repetir. */
export function lineasConError(raiz: Node): number[] {
  if (!raiz.hasError) return [];
  const out = new Set<number>();
  const visitar = (n: Node) => {
    if (n.type === "ERROR" || n.isMissing) {
      out.add(linea(n));
      return;
    }
    if (!n.hasError) return;
    for (const c of n.children) if (c) visitar(c);
  };
  visitar(raiz);
  return [...out].sort((a, b) => a - b);
}
