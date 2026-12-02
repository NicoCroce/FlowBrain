import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Extraction, SourceRepo } from "./types.js";

/**
 * Error path (`on_failure`): calls that only happen if something fails are not flow steps, they are what the caller
 * does when it fails (an error adapter, an error log, a rollback, a notification). TS/JS and PHP read it from their
 * tree (`catch` ancestor, `.catch(cb)`); the rest of the languages, by text, with the same rules:
 *
 * - Python: the block of an `except …:` (by indentation).
 * - Ruby: the block of a `rescue` (up to the next `rescue`/`else`/`ensure`/`end` with the same indentation or less).
 * - Go: the block of an `if err != nil { … }` (any `err…` variable, also `if x, err := f(); err != nil`).
 * - Java, Kotlin, Scala, Groovy, C#, Swift, Dart (and any language with braces): the block of a `catch (…) { … }` (with
 *   C#'s `when (…)`), and in Kotlin that of `.onFailure { … }`.
 *
 * Returns line ranges (1-based, inclusive) where a call belongs to the error path. The line that opens the block counts
 * only if the block closes on it and what is before it calls nothing (`} catch (e) { log(e) }`): in `if err := save();
 * err != nil { … }` the call to `save` is part of the flow.
 */
export type ErrorLanguage = "python" | "ruby" | "go" | "braces";

const BY_EXTENSION: Array<[RegExp, ErrorLanguage]> = [
  [/\.py$/, "python"],
  [/\.rb$/, "ruby"],
  [/\.go$/, "go"],
  [/\.(java|kt|kts|scala|groovy|cs|swift|dart)$/, "braces"],
];
/** The text reader that corresponds to a file, or `null` if a tree parser reads it (TS/JS, PHP) or it is unknown. */
export const errorLanguage = (path: string): ErrorLanguage | null => BY_EXTENSION.find(([r]) => r.test(path))?.[1] ?? null;

/** Deletes comments and the content of texts (keeps the quotes and the length), to count braces without tripping. */
function withoutTexts(src: string, language: ErrorLanguage): string {
  const out = src.split("");
  const hash = language === "python" || language === "ruby";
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
      // Text of a line (or of several with backtick in Go/Kotlin raw): it is emptied up to the closing quote.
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

const lineOf = (starts: number[], pos: number) => {
  let item = 0, hi = starts.length - 1;
  while (item < hi) {
    const m = (item + hi + 1) >> 1;
    if (starts[m]! <= pos) item = m;
    else hi = m - 1;
  }
  return item + 1;
};

/** `[from, to]` line ranges of a file's error path, by text. */
export function errorRanges(src: string, language: ErrorLanguage): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  if (language === "python" || language === "ruby") {
    const lines = withoutTexts(src, language).split("\n");
    const indent = (l: string) => /^[ \t]*/.exec(l)![0].replace(/\t/g, "    ").length;
    const opens = language === "python" ? /^[ \t]*except\b[^:]*:(.*)$/ : /^[ \t]*rescue\b(.*)$/;
    lines.forEach((l, i) => {
      const m = opens.exec(l);
      if (!m) return;
      const s = indent(l);
      // `except X: do()` on the same line (Python): that line belongs to the error path.
      const inLine = language === "python" && m[1]!.trim() !== "";
      let end = i;
      for (let j = i + 1; j < lines.length; j++) {
        const t = lines[j]!;
        if (!t.trim()) continue;
        // Ends at the first line with the same indentation or less (another `except`/`rescue`, `else`, `finally`,
        // `ensure`, `end`).
        if (indent(t) <= s) break;
        end = j;
      }
      if (inLine) out.push([i + 1, end + 1]);
      else if (end > i) out.push([i + 2, end + 1]);
    });
    return out;
  }
  const clean = withoutTexts(src, language);
  const starts = [0];
  for (let i = 0; i < clean.length; i++) if (clean[i] === "\n") starts.push(i + 1);
  const opens =
    language === "go"
      ? /\bif\b[^{};\n]*(?:;[^{\n]*)?\berr\w*\s*!=\s*nil\b[^{\n]*\{/g
      : /\bcatch\b\s*(?:\([^)]*\))?\s*(?:when\s*\([^{]*\))?\s*\{|\.onFailure\s*\{/g;
  for (let m = opens.exec(clean); m; m = opens.exec(clean)) {
    const brace = m.index + m[0].length - 1;
    let depth = 0, closing = -1;
    for (let k = brace; k < clean.length; k++) {
      if (clean[k] === "{") depth++;
      else if (clean[k] === "}" && --depth === 0) {
        closing = k;
        break;
      }
    }
    if (closing < 0) continue;
    const lOpen = lineOf(starts, brace), lClose = lineOf(starts, closing);
    const before = clean.slice(starts[lOpen - 1]!, m.index);
    // The opening line only counts if the block closes on it and what is before it is not a call.
    const fromCommit = lOpen === lClose && !/\w\s*\(/.test(before) && !(language === "go" && /\(/.test(m[0].slice(0, m[0].indexOf("err")))) ? lOpen : lOpen + 1;
    const hasta = lClose;
    if (hasta >= fromCommit) out.push([fromCommit, hasta]);
  }
  return out;
}

const BASE_WITH_TREE = new Set(["python", "go", "java", "csharp", "ruby", "kotlin"]);
const inside = (ranges: Array<[number, number]>, l: number) => ranges.some(([a, b]) => l >= a && l <= b);

/**
 * Marks `onFailure` on the invocations of files that have no tree parser (Python, Go, Java/Kotlin, C#, Ruby, …), those
 * an extractor added: one that already says `onFailure` (or `false`, which the extractor removed) is not touched. At
 * the end it deletes the `false`s: in the index only `onFailure: true` remains.
 */
export function markOnFailureByText(repo: SourceRepo, x: Extraction): void {
  for (const a of x.files) {
    // The syntactic base (dec. 284) already decided the error path of its calls by the tree: the text only looks at
    // what an extractor added.
    const byTree = BASE_WITH_TREE.has(a.language);
    const withoutDecide = (a.invokes ?? []).filter((i) => i.onFailure === undefined && (!byTree || i.extractor));
    const language = withoutDecide.length ? errorLanguage(a.path) : null;
    if (language) {
      let src: string | null = null;
      try {
        src = readFileSync(join(repo.root, a.path), "utf8");
      } catch {
        /* sin el archivo no se marca nada */
      }
      const ranges = src ? errorRanges(src, language) : [];
      if (ranges.length) for (const i of withoutDecide) if (inside(ranges, i.line)) i.onFailure = true;
    }
    for (const i of a.invokes ?? []) if (i.onFailure === false) delete i.onFailure;
  }
}
