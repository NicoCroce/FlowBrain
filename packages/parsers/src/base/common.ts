import type { Node } from "web-tree-sitter";
import type { BaseAnnotation, BaseValue } from "./types.js";

/** Tree helpers shared by the readers of each language. */

export const children = (n: Node | null | undefined): Node[] => (n ? (n.namedChildren.filter(Boolean) as Node[]) : []);
export const field = (n: Node | null | undefined, f: string): Node | null => n?.childForFieldName(f) ?? null;
export const line = (n: Node) => n.startPosition.row + 1;
export const end = (n: Node) => n.endPosition.row + 1;
/** First named child of one of these types. */
export const child = (n: Node | null | undefined, ...types: string[]): Node | null => children(n).find((c) => types.includes(c.type)) ?? null;
/** Descendants of these types (without cutting at nested functions). */
export const desc = (n: Node, ...types: string[]): Node[] => n.descendantsOfType(types).filter(Boolean) as Node[];
/** The text of a call on one line (not truncated: the base is not stored in the index, only the rules read it). */
export const short = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * Strips generics, pointers, nullability and arrays from a written type: `*Store` → `Store`, `List<User>` → `List`,
 * `Optional[Repo]` → `Optional`.
 */
export const baseType = (t: string): string =>
  t
    .replace(/^[*&]+|\?$/g, "")
    .replace(/<.*$|\[.*$/s, "")
    .replace(/^(?:const|readonly|final|ref|out|in)\s+/, "")
    .trim()
    .split(/[.:]+/)
    .pop() ?? t;

/**
 * The type useful for resolving from a written type: the one inside nullability or injection wrappers
 * (`Optional[Repo]`, `Annotated[Repo, Depends(...)]`, `Nullable<Repo>`), and otherwise the base type.
 */
export function utilType(t: string): string {
  const s = t.trim();
  const m = /^(?:typing\.)?(?:Optional|Annotated|Type|Nullable|Lazy|Provider|IOptions|Ref)\s*[[<]\s*([^,\]>]+)/.exec(s);
  return baseType(m ? m[1]! : s.replace(/\s*\|\s*None$/, ""));
}

/** A value built from parts: always `text`, and `literal`/`new`/`name` if known. */
export function value(text: string, extra: Omit<BaseValue, "text"> = {}): BaseValue {
  return { text: short(text), ...extra };
}

/** Joins the arguments of an annotation or a call that only have text: a shortcut for the readers. */
export const annotation = (name: string, n: Node, args: BaseValue[]): BaseAnnotation => ({ name, line: line(n), args });

/** Counts the lines with syntax errors in the tree (`ERROR` and missing nodes), without repeating. */
export function linesWithError(root: Node): number[] {
  if (!root.hasError) return [];
  const out = new Set<number>();
  const visit = (n: Node) => {
    if (n.type === "ERROR" || n.isMissing) {
      out.add(line(n));
      return;
    }
    if (!n.hasError) return;
    for (const c of n.children) if (c) visit(c);
  };
  visit(root);
  return [...out].sort((a, b) => a - b);
}
