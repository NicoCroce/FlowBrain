import { join } from "node:path";
import { IS_TEST } from "@flowbrain/core";
import { bare } from "./own-data.js";
import { readText } from "./read-text.js";
import type { Extraction, SourceRepo } from "./types.js";

/**
 * Methods nobody wrote yet: all they do is fail saying so (`throw new Error("Method not implemented.")`, `raise
 * NotImplementedError`, `TODO()`, a 501). A walk that gets there was not cut: it has nowhere to go on, and its last step is not
 * fine either (dec. 422).
 *
 * Only when it is the whole body. One that fails like that in one of its branches does something in the others.
 */
const LANGS: Array<[RegExp, Parameters<typeof bare>[1]]> = [[/\.(?:[cm]?[jt]sx?|vue|svelte)$/i, "js"], [/\.py$/i, "py"], [/\.php$/i, "php"], [/\.rb$/i, "rb"], [/\.go$/i, "go"], [/\.cs$/i, "cs"], [/\.(?:java|scala|groovy)$/i, "java"], [/\.kts?$/i, "kt"]];
const SAYS = /not[\s_-]*(?:yet[\s_-]*)?implemented|un-?implemented|\b501\b/i;
/** How a body fails or answers in one statement. `TODO()` says it by itself. */
const FAILS = /(?<![\w$.])(?:throw\b|raise\b|panic\s*\(|TODO\s*\(|return\b|(?:res|resp|response|reply|c|ctx|http|w)\s*\.\s*\w+\s*\()/;
const WORTH = /implemented|\b501\b|\bTODO\s*\(/i;

/** Where it says that it is not implemented, if that is all the lines from `line` to `end` do. */
export function notImplemented(path: string, text: string, line: number, end: number): number | null {
  const lang = LANGS.find(([re]) => re.test(path))?.[1];
  if (!lang) return null;
  const cut = (t: string) => t.split("\n").slice(line - 1, end).join("\n"), source = cut(text), code = cut(bare(text, lang));
  const m = FAILS.exec(code);
  if (!m) return null;
  // Before it, only its signature: nothing decided, kept or called.
  const before = code.slice(0, m.index).replace(/("""|''')[\s\S]*?\1/g, "").trimEnd();
  if (!(lang === "rb" ? /^\s*(?:\w+\s+)?def\b[^\n]*$/ : /(?:[{=:]|=>)$/).test(before)) return null;
  if (/;|(?<![\w$.])(?:if|unless|else|for|foreach|while|switch|case|when|try|catch|return|await|yield)(?![\w$])/.test(before)) return null;
  // The statement ends with the parentheses it opened, or with its line.
  let at = m.index, depth = 0;
  for (; at < code.length; at++) {
    const ch = code[at]!;
    if ("([{".includes(ch)) depth++;
    else if (")]}".includes(ch)) { if (!depth) break; depth--; }
    else if (!depth && (ch === ";" || (ch === "\n" && !/^\s*[.?]/.test(code.slice(at + 1))))) break;
  }
  if (!/^[\s;})]*(?:end)?[\s;})]*$/.test(code.slice(at))) return null;
  const said = source.slice(m.index, at);
  // A value that is returned may only talk about it: there the code has to say it, or be an error.
  const talks = /^return\b/.test(said) && !/\b(?:errors\.New|Errorf|reject|\w*(?:Error|Exception))\s*\(/.test(said) ? code.slice(m.index, at) : said;
  if (!SAYS.test(talks) && !(lang === "kt" && /^TODO/.test(said))) return null;
  return line + code.slice(0, m.index).split("\n").length - 1;
}

export function addUnfinished(repo: SourceRepo, x: Extraction): void {
  for (const f of x.files) {
    if (IS_TEST.test(f.path)) continue;
    let text: string;
    try {
      text = readText(join(repo.root, f.path)).replace(/\r\n/g, "\n");
    } catch {
      continue;
    }
    if (!WORTH.test(text)) continue;
    const found = f.symbols.flatMap((s) => {
      const line = s.type === "class" ? null : notImplemented(f.path, text, s.line, s.end ?? s.line);
      return line === null ? [] : [{ line, of: s.name }];
    });
    if (found.length) f.unfinished = found;
  }
}
