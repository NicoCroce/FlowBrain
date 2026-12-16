/**
 * The block of code that starts at a line (a test case, a function), read from the text so it works in any language: the
 * index knows where a test case starts, not where it ends.
 *
 * It goes by indentation: the block ends at the first line that is not deeper than the one it starts with, and that line
 * is its own if it only closes (`});`, `}`, `end`). One that closes and opens again (`) {`, `} catch {`, `):`) goes on.
 */

/** A line that closes what was open: a bracket or a closing word. */
const CLOSES = /^\s*(?:[)\]}]|end\b|fi\b|done\b)/;
/** It opens something that the next lines fill in. */
const OPENS = /(?:[{([]|=>|\bdo(?:\s*\|[^|]*\|)?|:)\s*(?:(?:\/\/|#).*)?$/;
/** Marks above a test (`@Test`, `#[Test]`, `[Fact]`): they are part of it. */
const MARK = /^\s*(?:@\w|#\[|\[\w[\w.]*(?:\(.*\))?\]\s*$)/;
const indentOf = (l: string) => /^\s*/.exec(l)![0].replace(/\t/g, "    ").length;
/** Brackets left open by a line, without those inside its texts and comments. */
const open = (l: string) => {
  const code = l.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, "").replace(/\/\/.*$|\/\*.*?\*\//g, "");
  return (code.match(/[([{]/g)?.length ?? 0) - (code.match(/[)\]}]/g)?.length ?? 0);
};

/** `line` and the answer count from 1. `null`: the file has no such line. */
export function blockAt(lines: string[], line: number): { from: number; to: number } | null {
  const first = lines[line - 1];
  if (first === undefined || !first.trim()) return null;
  let from = line;
  while (from > 1 && MARK.test(lines[from - 2]!)) from--;
  const base = indentOf(first);
  let depth = open(first), last = line, candidate = 0;
  for (let i = line; i < lines.length; i++) {
    const l = lines[i]!;
    if (!l.trim()) continue;
    depth += open(l);
    if (indentOf(l) > base) { last = i + 1; continue; }
    // One further out closes what is around, not this.
    const closes = CLOSES.test(l) && indentOf(l) === base;
    if (closes && OPENS.test(l)) { last = i + 1; continue; }
    // A text of several lines may start at the margin: while its brackets are open, the block is not over.
    if (depth > 0) { candidate ||= closes ? i + 1 : last; last = i + 1; continue; }
    return { from, to: closes ? i + 1 : last };
  }
  // Brackets that never balance (a lone one inside a text): where the indentation said.
  return { from, to: depth > 0 && candidate ? candidate : last };
}
