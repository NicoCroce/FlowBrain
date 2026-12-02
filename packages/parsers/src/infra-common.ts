/** Utilities shared by the infrastructure readers (`infra-parser` and `infra-cloud`). */

export type Dict = Record<string, unknown>;
export const base = (a: string) => a.slice(a.lastIndexOf("/") + 1);
export const dir = (a: string) => (a.includes("/") ? a.slice(0, a.lastIndexOf("/")) : "");
export const isMap = (v: unknown): v is Dict => typeof v === "object" && v !== null && !Array.isArray(v);
export const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);
export const short = (s: string) => (s.length > 120 ? `${s.slice(0, 117)}…` : s).replace(/\s+/g, " ").trim();
export const text = (v: unknown): string | null => (typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : null);

/** Line (from 1) of the first appearance of a text from `from` on; that of `from` if it is not there. */
export const lineOf = (t: string, needle: string | RegExp, fromCommit = 0) => {
  const rest = t.slice(fromCommit);
  const i = typeof needle === "string" ? rest.indexOf(needle) : rest.search(needle);
  return t.slice(0, fromCommit + Math.max(i, 0)).split("\n").length;
};
export const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const keyLine = (t: string, key: string, fromCommit = 0) => lineOf(t, new RegExp(`^[ \\t]*['"]?${escape(key)}['"]?\\s*:`, "m"), fromCommit);
