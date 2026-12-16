import type { TestCase } from "./types.js";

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
const IS_GROUP = new Set(["describe", "context", "suite", "group", "feature"]);
const MARK = /(?:^|\s|\*)@(?:Test|ParameterizedTest|RepeatedTest|test)\b|#\[(?:Test|test|tokio::test|DataProvider)\b|#\[[\w:]*::test\b|\[(?:Fact|Theory|Test|TestMethod|TestCase)\b/;
const FUNCTION = /\b(?:function|fun|fn|def|func)\s+(`[^`]+`|[A-Za-z_$][\w$]*)\s*[(<]|\b(?:void|Task|Unit)\s+([A-Za-z_$][\w$]*)\s*\(/;
const BY_NAME = /\b(?:function|def|func|fun)\s+(?:\([^)]*\)\s*)?(test[A-Z_0-9]\w*|Test[A-Z_0-9]\w*)\s*[(<]/;

/** `testUserCanLogin`, `test_user_can_login` → "user can login". A name that is already a phrase stays as is. */
export function plainName(name: string): string {
  const n = name.replace(/^`|`$/g, "");
  if (/\s/.test(n)) return n.trim();
  const withoutPrefix = n.replace(/^(?:test|Test)_*/, "") || n;
  return withoutPrefix
    .replace(/_+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .trim()
    .toLowerCase();
}

/** A test by its name (`XTest.php`, `test_x.py`), wherever it is: only if there are cases inside. */
export const LOOKS_TEST = /[a-z0-9](Test|Tests|Spec)\.(php|java|kt|cs|scala|swift|groovy)$|(^|\/)test_[^/]+\.py$/;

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
  for (let i = 0; i < lines.length; i++) {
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
