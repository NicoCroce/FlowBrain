import { plainName } from "@flowbrain/core";
import type { TestCase } from "./types.js";

export { plainName };

/**
 * Test cases of a test file, read from the text: it works for any language, without its parser. It recognizes the three
 * ways frameworks name a case:
 * - a call with the name as text: `it("…")`, `test('…')`, `it "…" do` (Jest, Vitest, Mocha, Pest, RSpec, ExUnit, Dart,
 *   Deno), with their `describe`/`context`/`group` as the group;
 * - a mark before the function: `@Test`, `#[Test]`, `#[test]`, `[Fact]`, `@test` (JUnit, PHPUnit, Rust, xUnit, NUnit);
 * - a function called `test…`: `testSomething`, `test_something`, `TestSomething` (PHPUnit, pytest, Go, XCTest). It
 *   executes nothing and does not understand the test body: it only says which cases there are, what they are called
 *   and on which line.
 */

/** Code extensions: a `.snap`, a `.json` or an image inside `tests/` have no cases. */
export const IS_TEST_CODE = /\.(?:[cm]?[jt]sx?|vue|svelte|php|py|rb|go|java|kt|kts|cs|rs|swift|dart|exs?|scala|groovy)$/i;

const CALL = /^(\s*)(it|test|specify|scenario|example|describe|context|suite|group|feature)(?:\.(?:only|skip|todo|concurrent|sequential|fails|each\s*\([^)]*\)|each))*\s*\(?\s*(["'`])((?:\\.|(?!\3).)+)\3/;
/** `it(name, …)`: the name is a variable; the cases are built at run time (a table of scenarios). */
const DYNAMIC = /^(\s*)(?:it|test)(?:\.(?:only|skip|concurrent|each))*\s*\(\s*([A-Za-z_$][\w$.]*)\s*,/;
/** A case or a group whose name is not in the line where it starts: a table before it (`it.each([` …), or the name below. */
const OPENS = /^(\s*)(it|test|specify|scenario|example|describe|context|suite|group|feature)((?:\.\w+)*)\s*(?=[(<`])/;
/** Modifiers that take something in parentheses before the call that has the name. */
const TAKES_FIRST = /\.(?:each|for|skipIf|runIf|todoIf|if)$/;
const IS_GROUP = new Set(["describe", "context", "suite", "group", "feature"]);
const MARK = /(?:^|\s|\*)@(?:Test|ParameterizedTest|RepeatedTest|test)\b|#\[(?:Test|test|tokio::test|DataProvider)\b|#\[[\w:]*::test\b|\[(?:Fact|Theory|Test|TestMethod|TestCase)\b/;
const FUNCTION = /\b(?:function|fun|fn|def|func)\s+(`[^`]+`|[A-Za-z_$][\w$]*)\s*[(<]|\b(?:void|Task|Unit)\s+([A-Za-z_$][\w$]*)\s*\(/;
const BY_NAME = /\b(?:function|def|func|fun)\s+(?:\([^)]*\)\s*)?(test[A-Z_0-9]\w*|Test[A-Z_0-9]\w*)\s*[(<]/;

/** A test by its name (`XTest.php`, `test_x.py`), wherever it is: only if there are cases inside. */
export const LOOKS_TEST = /[a-z0-9](Test|Tests|Spec)\.(php|java|kt|cs|scala|swift|groovy)$|(^|\/)test_[^/]+\.py$/;

/** Where the string, comment or bracket that starts at `i` ends (just after it), or -1 if it does not close. */
function past(text: string, i: number): number {
  const c = text[i]!;
  if (c === "/") {
    const close = text[i + 1] === "/" ? "\n" : "*/", k = text.indexOf(close, i + 2);
    return k < 0 ? -1 : k + close.length;
  }
  if (c === "'" || c === '"' || c === "`") {
    for (let j = i + 1; j < text.length; j++) {
      if (text[j] === "\\") j++;
      else if (text[j] === c) return j + 1;
      else if (text[j] === "\n" && c !== "`") return -1;
    }
    return -1;
  }
  // Brackets of any kind are counted together: what is well written closes them in order.
  let open = 0;
  for (let j = i; j < text.length; ) {
    const d = text[j]!;
    if ("'\"`".includes(d) || (d === "/" && (text[j + 1] === "/" || text[j + 1] === "*"))) {
      const k = past(text, j);
      // An apostrophe in loose text (JSX) opens nothing.
      j = k < 0 ? j + 1 : k;
      continue;
    }
    if ("([{".includes(d)) open++;
    else if (")]}".includes(d) && --open === 0) return j + 1;
    j++;
  }
  return -1;
}

/** The name of a case that starts at `at` (just after its word and modifiers), when it is further down. */
function nameBelow(text: string, at: number, modifiers: string): { name: string } | { variable: string } | null {
  let i = at, first = TAKES_FIRST.test(modifiers);
  const from = (r: RegExp, k: number) => ((r.lastIndex = k), r.exec(text));
  const skip = () => {
    for (;;) {
      while (/\s/.test(text[i] ?? "")) i++;
      if (text[i] !== "/" || !/[/*]/.test(text[i + 1] ?? "")) return;
      const k = past(text, i);
      if (k < 0) return;
      i = k;
    }
  };
  // `it.each<Case>(…)`: the types say nothing of the name.
  if (text[i] === "<") {
    let open = 0;
    for (; i < text.length; i++) {
      if (text[i] === "<") open++;
      else if (text[i] === ">" && text[i - 1] !== "=" && --open === 0) break;
    }
    i++;
    skip();
  }
  if (first) {
    if (text[i] !== "(" && text[i] !== "`") return null;
    i = past(text, i);
    if (i < 0) return null;
    // `it.skipIf(ci).each(table)(name)`
    for (let m; (m = from(/\s*\.\w+/y, i)); ) {
      i += m[0].length;
      first = TAKES_FIRST.test(m[0]);
      skip();
      if (first) i = past(text, i);
      if (i < 0) return null;
    }
    skip();
  }
  if (text[i] !== "(") return null;
  i++;
  skip();
  const q = text[i];
  if (q === "'" || q === '"' || q === "`") {
    const end = past(text, i);
    return end > i + 2 ? { name: text.slice(i + 1, end - 1) } : null;
  }
  const v = from(/([A-Za-z_$][\w$.]*)\s*,/y, i);
  return v ? { variable: v[1]! } : null;
}

export function testCases(text: string): TestCase[] {
  const cases: TestCase[] = [];
  const seen = new Set<number>();
  // Open groups, by indentation: a case belongs to the `describe`s that are less indented than it.
  const groups: Array<{ indent: number; name: string }> = [];
  let mark = 0;
  const add = (name: string, line: number, indent: number) => {
    if (seen.has(line)) return;
    seen.add(line);
    const group = groups.filter((g) => g.indent < indent).map((g) => g.name).join(" › ");
    cases.push({ name: name.replace(/\s+/g, " ").trim().slice(0, 200), line, ...(group ? { group: group.slice(0, 200) } : {}) });
  };
  const lines = text.split("\n");
  for (let i = 0, start = 0; i < lines.length; start += lines[i]!.length + 1, i++) {
    const l = lines[i]!;
    if (l.length > 2000) continue;
    const m = CALL.exec(l);
    if (m) {
      const indent = m[1]!.length;
      while (groups.length && groups[groups.length - 1]!.indent >= indent) groups.pop();
      if (IS_GROUP.has(m[2]!)) groups.push({ indent, name: m[4]! });
      else add(m[4]!, i + 1, indent);
      continue;
    }
    const indent = l.length - l.trimStart().length;
    const d = DYNAMIC.exec(l);
    if (d) {
      add(`(several cases built at run time, by \`${d[2]}\`)`, i + 1, d[1]!.length);
      continue;
    }
    const o = OPENS.exec(l), below = o ? nameBelow(text, start + o[0].length, o[3]!) : null;
    if (o && below) {
      while (groups.length && groups[groups.length - 1]!.indent >= indent) groups.pop();
      if ("variable" in below) { if (!IS_GROUP.has(o[2]!)) add(`(several cases built at run time, by \`${below.variable}\`)`, i + 1, indent); }
      else if (IS_GROUP.has(o[2]!)) groups.push({ indent, name: below.name });
      else add(below.name, i + 1, indent);
      continue;
    }
    const f = FUNCTION.exec(l);
    if (mark > 0 && f) {
      add(plainName(f[1] ?? f[2]!), i + 1, indent);
      mark = 0;
      continue;
    }
    const n = BY_NAME.exec(l);
    if (n) add(plainName(n[1]!), i + 1, indent);
    // The mark applies to the function that comes in the next lines (there may be other annotations in between).
    if (MARK.test(l)) mark = 6;
    else if (mark > 0 && l.trim()) mark--;
  }
  return cases;
}
