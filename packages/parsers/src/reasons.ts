import { join } from "node:path";
import { cmp, IS_TEST } from "@flowbrain/core";
import { readText } from "./read-text.js";
import type { Extraction, RawFile, RawReason, SourceRepo } from "./types.js";

/**
 * Why the code is the way it is, as whoever wrote it left it in a comment (dec. 396): a mark (`NOTE:`, `WHY:`, `HACK:`,
 * `Ojo:`), an explanation (`porque…`, `because…`, `a propósito`, `workaround`) or a decision it cites (`ADR-12`,
 * `decisión 24`). A comment that only says what the code does is not kept: that is already read from the code.
 *
 * It works on the text, in any language with a parser or a syntactic base. Each reason is a whole paragraph, never cut.
 */
export interface Comment {
  /** First and last line, from 1. */
  line: number;
  end: number;
  /** One entry per line, without the comment signs. */
  text: string[];
  /** Nothing but the comment on its lines. */
  alone: boolean;
  /** Of the kind that ends with the line: several in a row are a single text. */
  single: boolean;
}

const HASH = /\.(py|rb|php|sh|ya?ml|toml|tf|exs?|pl|r|jl)$/i;
const PYTHON = /\.py$/i;
const DASHES = /\.(sql|lua|hs)$/i;
const NO_SLASHES = /\.(py|rb|sh|ya?ml|toml|exs?|pl|r|jl|lua|hs)$/i;
const MARKUP = /\.(vue|svelte|html?|astro|php)$/i;
const BACKTICK = /\.([cm]?[jt]sx?|vue|svelte|astro|go)$/i;
const SIGNS = /^\s*(?:\*(?!\*)|\/{1,2}!?|#+|--)?\s?/;

/** The comments of a file, without mistaking for one what is inside a string. */
export function commentsOf(path: string, text: string): Comment[] {
  const hash = HASH.test(path), slashes = !NO_SLASHES.test(path), dashes = DASHES.test(path), markup = MARKUP.test(path), tick = BACKTICK.test(path), python = PYTHON.test(path);
  const out: Comment[] = [];
  let i = 0, line = 1, lineStart = 0;
  const go = (end: number) => {
    for (; i < end; i++) if (text[i] === "\n") { line++; lineStart = i + 1; }
  };
  const past = (mark: string, from: number) => {
    const k = text.indexOf(mark, from);
    return k < 0 ? text.length : k + mark.length;
  };
  const eol = (from: number) => {
    const k = text.indexOf("\n", from);
    return k < 0 ? text.length : k;
  };
  const add = (open: number, end: number, single: boolean) => {
    const first = line, before = text.slice(lineStart, i), body = text.slice(i + open, end);
    go(end);
    const alone = !/[^\s{]/.test(before) && !/[^\s}]/.test(text.slice(end, eol(end)));
    const lines = body.replace(/\s*(?:\*+\/|-->|"""|''')$/, "").split("\n").map((l) => l.replace(SIGNS, "").trimEnd());
    const last = out[out.length - 1];
    if (single && alone && last?.single && last.alone && last.end + 1 === first) {
      last.text.push(...lines);
      last.end = line;
    } else out.push({ line: first, end: line, text: lines, alone, single });
  };
  while (i < text.length) {
    const c = text[i]!, two = text.slice(i, i + 2), three = text.slice(i, i + 3);
    if (three === '"""' || three === "'''") {
      // A string alone at the start of a statement is Python's documentation.
      if (python && !text.slice(lineStart, i).trim()) add(3, past(three, i + 3), false);
      else go(past(three, i + 3));
    } else if (slashes && two === "/*") add(2, past("*/", i + 2), false);
    else if (slashes && two === "//" && text[i - 1] !== ":" && text[i - 1] !== "\\") add(2, eol(i), true);
    else if (hash && c === "#" && text[i + 1] !== "[" && (i === lineStart || /\s/.test(text[i - 1]!))) add(1, eol(i), true);
    else if (dashes && two === "--") add(2, eol(i), true);
    else if (markup && text.startsWith("<!--", i)) add(4, past("-->", i + 4), false);
    else if (c === '"' || c === "'" || (c === "`" && tick)) {
      let k = i + 1;
      while (k < text.length && text[k] !== c && (c === "`" || text[k] !== "\n")) k += text[k] === "\\" ? 2 : 1;
      // A quote that does not close on its line is not a string: an apostrophe in a text, a regular expression.
      go(text[k] === c ? k + 1 : i + 1);
    } else go(i + 1);
  }
  return out;
}

const L = "(?<![\\p{L}\\p{N}_])", R = "(?![\\p{L}\\p{N}_])";
const MARKS = "NOTE|NB|WHY|HACK|IMPORTANT|WARNING|CAUTION|CAVEAT|WORKAROUND|RATIONALE|REASON|SAFETY|NOTA|OJO|IMPORTANTE|ATENCI[OÓ]N|CUIDADO|POR ?QU[EÉ]|MOTIVO|BUG";
/** At the start of the paragraph: in capitals or, if not, with a colon. `Nota de crédito` and `Bug tracker` are not marks. */
const MARK = new RegExp(`^[*_]{0,2}@?(?:${MARKS})${R}`, "u");
const MARK_WITH_COLON = new RegExp(`^[*_]{0,2}@?(?:${MARKS})(?: \\S+?){0,2}\\s*:(?!\\S)`, "iu");
const EXPLAINS = new RegExp(
  `${L}(?:porque|ya que|a prop[oó]sito|adrede|intencional(?:mente)?|deliberad[oa](?:mente)?|para (?:que )?no|para evitar|as[ií] no|evita(?:ndo|mos)?|debido a|de lo contrario|por eso|because|on purpose|intentional(?:ly)?|deliberate(?:ly)?|so (?:that|as not to)|to (?:avoid|prevent)|avoids|prevents|otherwise|due to|work ?around|hack)${R}`,
  "iu",
);
const DECISION = /(?<![\p{L}\p{N}_])(?:(ADR)[- ]?#?(\d+)|(?:decisi[oó]n(?:es)?|decisions?|dec\.)\s*#?((?:[A-Z]{1,4}-?)?\d+(?:[.-]\d+)*))/giu;
/** A comment for a tool or a licence, and code left in a comment, explain nothing. */
const NOT_PROSE = /^\s*(?:@ts-|eslint-disable[^-]*$|prettier-ignore|istanbul|c8 ignore|v8 ignore|biome-ignore[^:]*$|noqa|type:\s*ignore|pragma)|copyright|licen[cs]ed under|spdx-license|all rights reserved/i;
const LOOKS_CODE = /[;{]\s*$|=>\s*[\w{(]|:\s*\{\s|^\s*(?:const|let|var|return|import|export|if|for|while)\b.*[({=;]/;

/** The paragraphs of a comment: separated by a blank line, a documentation tag or a list item. A list goes with the line that announces it (`Differences:`). */
function paragraphs(c: Comment): Array<{ line: number; text: string }> {
  const out: Array<{ line: number; text: string }> = [];
  let open = false, listing = false;
  c.text.forEach((l, n) => {
    const t = l.trim();
    if (!t) { open = false; return; }
    const item = /^(?:[-*•]\s|\d+[.)]\s)/.test(t), last = out[out.length - 1];
    if (item) listing = !!last && (listing || last.text.endsWith(":"));
    else if (!open || t.startsWith("@")) listing = false;
    if (last && ((item && listing) || (open && !item && !t.startsWith("@")))) last.text += ` ${t}`;
    else out.push({ line: c.line + n, text: t });
    open = true;
  });
  return out;
}

/** The reasons written in a file, without saying yet what code they are about. */
export function reasonsIn(path: string, text: string): Array<RawReason & { from: number; until: number }> {
  return commentsOf(path, text).flatMap((c) => {
    if (NOT_PROSE.test(c.text.join("\n"))) return [];
    return paragraphs(c).flatMap((p) => {
      if (LOOKS_CODE.test(p.text)) return [];
      const cites = [...new Set([...p.text.matchAll(DECISION)].map((m) => (m[1] ? `ADR-${m[2]}` : m[0].replace(/\s+/g, " "))))];
      if (!cites.length && !MARK.test(p.text) && !MARK_WITH_COLON.test(p.text) && !EXPLAINS.test(p.text)) return [];
      return [{ line: p.line, text: p.text, ...(cites.length ? { cites } : {}), from: c.line, until: c.end }];
    });
  });
}

/** What the reason is about: the function, method or type that contains it, or the one right below it. */
function about(symbols: RawFile["symbols"], lines: string[], c: { from: number; until: number }): string | null {
  const inside = symbols.filter((s) => s.line <= c.from && c.until <= (s.end ?? s.line)).sort((a, b) => b.line - a.line || (a.end ?? a.line) - (b.end ?? b.line))[0];
  // Between a comment and its function there may be decorators, annotations and other comments, but neither code nor a
  // blank line: that is how a comment about the whole file is told apart.
  let n = c.until + 1, depth = 0;
  for (; n <= lines.length; n++) {
    const l = lines[n - 1]!.trim();
    if (symbols.some((s) => s.line === n)) break;
    if (!depth && !/^(?:@|#\[|\[|\/\/|\/?\*|#|<!--)/.test(l)) break;
    if (/^(?:\/\/|\/?\*)/.test(l)) continue;
    for (const ch of l) depth += "([{".includes(ch) ? 1 : ")]}".includes(ch) ? -1 : 0;
  }
  const below = symbols.filter((s) => s.line === n && (!inside || (s.end ?? s.line) <= (inside.end ?? inside.line))).sort((a, b) => (b.end ?? b.line) - (a.end ?? a.line))[0];
  return (below ?? inside)?.name ?? null;
}

/** The document of the repo that holds each numbered decision (`docs/adr/0012-queues.md`). */
function decisionDocs(files: string[]): Map<number, string> {
  const out = new Map<number, string>();
  const twice = new Set<number>();
  for (const f of files) {
    const m = /(?:^|\/)(?:adrs?|decisions?|decisiones)\/(?:adr[-_ ]?)?0*(\d+)[^/]*\.(?:mdx?|adoc|rst|txt)$/i.exec(f) ?? /(?:^|\/)adr[-_ ]?0*(\d+)[^/]*\.(?:mdx?|adoc|rst|txt)$/i.exec(f);
    if (!m) continue;
    if (out.has(Number(m[1]))) twice.add(Number(m[1]));
    out.set(Number(m[1]), f);
  }
  // Two folders with their own numbering: it is not known which one is cited.
  for (const n of twice) out.delete(n);
  return out;
}

/** Adds to each file of the index the reasons its comments give. Those of the tests are about the tests. */
export function addReasons(repo: SourceRepo, x: Extraction): void {
  const docs = decisionDocs(repo.files);
  for (const f of x.files) {
    if (IS_TEST.test(f.path)) continue;
    let text: string;
    try {
      text = readText(join(repo.root, f.path));
    } catch {
      continue;
    }
    const found = reasonsIn(f.path, text);
    if (!found.length) continue;
    const lines = text.split("\n");
    f.reasons = found
      .map(({ from, until, ...r }) => {
        const of = about(f.symbols, lines, { from, until });
        const doc = r.cites?.map((c) => /^(?:ADR|dec)/i.test(c) && docs.get(Number(/(\d+)$/.exec(c)?.[1]))).find(Boolean);
        return { ...r, ...(of ? { of } : {}), ...(doc ? { doc } : {}) };
      })
      .sort((a, b) => a.line - b.line || cmp(a.text, b.text));
  }
}
