import { join, posix } from "node:path";
import { cmp } from "@flowbrain/core";
import { readText } from "./read-text.js";
import type { Extraction, ImportedFile, SourceRepo } from "./types.js";

/** One entry per file and way of reaching it, on its first line; it is of types only if all its imports are. */
export function joinImported(xs: ImportedFile[]): ImportedFile[] {
  const out = new Map<string, ImportedFile>();
  for (const x of xs) {
    const k = `${x.file}\0${x.through ?? ""}`, had = out.get(k);
    if (!had) out.set(k, { ...x });
    else {
      had.line = Math.min(had.line, x.line);
      if (!x.types) delete had.types;
      if (x.whole) had.whole = true;
    }
  }
  return [...out.values()].sort((a, b) => a.line - b.line || cmp(a.file, b.file));
}

// The paths of a repo always go with `/`, also on Windows; only what is read from the disk uses the system's `join`.
/** The `psr-4` folders of each `composer.json` of the repo: namespace → folder. */
function psr4(repo: SourceRepo): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const f of repo.files.filter((x) => /(^|\/)composer\.json$/.test(x))) {
    try {
      const j = JSON.parse(readText(join(repo.root, f))) as Record<string, { "psr-4"?: Record<string, string | string[]> } | undefined>;
      for (const part of ["autoload", "autoload-dev"]) {
        for (const [ns, dirs] of Object.entries(j[part]?.["psr-4"] ?? {})) for (const d of [dirs].flat()) out.push([ns.replace(/\\+$/, ""), posix.join(posix.dirname(f), d).replace(/\/+$/, "").replace(/^\.$/, "")]);
      }
    } catch {
      // A broken manifest: its namespaces are not known.
    }
  }
  return out.sort((a, b) => b[0].length - a[0].length);
}

/**
 * The files that Java, Kotlin and PHP import by name (dec. 398). The parsers of those languages join calls by class and do
 * not say which file is imported or where; here only what the `import` or the `use` names exactly is taken, never a guess.
 * A class of the same package or namespace is used without importing it, so it is not seen.
 */
export function addImported(repo: SourceRepo, x: Extraction): void {
  const pending = x.files.filter((f) => !f.imported && /\.(java|kts?|php)$/i.test(f.path));
  if (!pending.length) return;
  const known = new Set(x.files.map((f) => f.path));
  const jvm = new Map<string, string[]>();
  for (const f of x.files) if (/\.(java|kts?)$/i.test(f.path)) for (const s of f.symbols) if (s.type !== "method" && !s.name.includes(".")) jvm.set(s.name, [...(jvm.get(s.name) ?? []), f.path]);
  const roots = pending.some((f) => /\.php$/i.test(f.path)) ? psr4(repo) : [];
  const jvmFile = (name: string): string | undefined => {
    const parts = name.split("."), pkg = parts.slice(0, -1).join("/");
    const hits = [...new Set(jvm.get(parts[parts.length - 1]!) ?? [])].filter((p) => `/${posix.dirname(p)}`.endsWith(`/${pkg}`));
    return hits.length === 1 ? hits[0] : undefined;
  };
  const phpFile = (name: string): string | undefined => {
    for (const [ns, dir] of roots) {
      if (!name.startsWith(`${ns}\\`)) continue;
      const p = posix.join(dir, `${name.slice(ns.length + 1).replace(/\\/g, "/")}.php`);
      if (known.has(p)) return p;
    }
    return undefined;
  };
  for (const f of pending) {
    let text: string;
    try {
      text = readText(join(repo.root, f.path));
    } catch {
      continue;
    }
    const found: ImportedFile[] = [];
    const php = /\.php$/i.test(f.path);
    const add = (file: string | undefined, at: number) => {
      if (file && file !== f.path) found.push({ file, line: text.slice(0, at).split("\n").length });
    };
    if (php) {
      for (const m of text.matchAll(/^use\s+(?:function\s+|const\s+)?\\?([\w\\]+?)(?:\\\{([^}]*)\}|\s+as\s+\w+)?\s*;/gm)) {
        if (m[2] === undefined) add(phpFile(m[1]!), m.index);
        else for (const n of m[2].split(",")) if (n.trim()) add(phpFile(`${m[1]}\\${n.trim().split(/\s+as\s+/)[0]!}`), m.index);
      }
    } else {
      for (const m of text.matchAll(/^import\s+(static\s+)?([\w.]+)(?:\s+as\s+\w+)?\s*;?[ \t]*$/gm)) add(jvmFile(m[1] ? m[2]!.replace(/\.\w+$/, "") : m[2]!), m.index);
    }
    if (found.length) f.imported = joinImported(found);
  }
}
