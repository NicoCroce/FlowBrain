import { cleanUrl, normalizePath } from "@flowbrain/core";
import type { AnalyzedUrl } from "./types.js";

/** A statically evaluated piece of a URL: literal or dynamic (env, variable, call…). */
export type Part = { lit: string } | { din: string };

/** Rebuilds host and path from the parts. Shared by all parsers. */
export function analyzeUrl(parts: Part[]): AnalyzedUrl | null {
  const joined: Part[] = [];
  for (const p of parts) {
    const u = joined[joined.length - 1];
    if ("lit" in p && u && "lit" in u) u.lit += p.lit;
    else if (!("lit" in p && p.lit === "")) joined.push({ ...p });
  }
  if (joined.length === 0) return null;
  // What is stored carries no credentials or query string (`https://u:secret@host/x?token=…` → `https://host/x`).
  const text = cleanUrl(joined.map((p) => ("lit" in p ? p.lit : `\${${p.din}}`)).join(""));
  const toPath = (ps: Part[]): string | null => {
    // A query string glued to the path is not a segment: `/items${query}`, `/items${qs ? `?${qs}` : ""}`. It is cut at
    // the dynamic part that builds a `?`, or at the last one if it is glued to a word (after a slash it is a
    // parameter).
    const cut = ps.findIndex((p, i) => {
      if ("lit" in p) return false;
      if (/[`'"]\?/.test(p.din)) return true;
      const prev = ps[i - 1], rest = ps.slice(i + 1);
      const last = rest.every((q) => "lit" in q && (q.lit === "" || /^[?#]/.test(q.lit)));
      return last && !!prev && "lit" in prev && /[A-Za-z0-9]$/.test(prev.lit);
    });
    const t = (cut >= 0 ? ps.slice(0, cut) : ps)
      .map((p) => ("lit" in p ? p.lit : "{param}"))
      .join("")
      .replace(/[?#].*$/, "");
    return t.startsWith("/") ? normalizePath(t) : null;
  };
  const first = joined[0]!;
  if ("lit" in first) {
    const m = /^https?:\/\/([^/]*)(.*)$/.exec(first.lit);
    if (m) {
      const hostComplete = joined.length === 1 || m[2] !== "" || !("din" in (joined[1] ?? {}));
      if (!hostComplete || m[1] === "") return { base: "dynamic", host: null, path: toPath(joined.slice(2)), text };
      // `user:password@` is not part of the host (and is never stored).
      const host = m[1]!.replace(/^.*@/, "").replace(/:\d+$/, "").toLowerCase();
      return { base: "literal", host, path: toPath([{ lit: m[2] || "/" }, ...joined.slice(1)]), text };
    }
    if (first.lit.startsWith("/")) return { base: "relative", host: null, path: toPath(joined), text };
    return null;
  }
  return { base: "dynamic", host: null, path: toPath(joined.slice(1)), text };
}
