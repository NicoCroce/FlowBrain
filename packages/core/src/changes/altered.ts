import { createHash } from "node:crypto";
import { blockAt } from "./block.js";
import type { ChangeAltered, ChangeFile, DiffLine } from "./types.js";

/**
 * The tests that were already there and a change alters: the ones it edits, replaces or deletes, and the ones that now
 * fail. A test that was already written is what was agreed about how the product behaves; the product's code can change
 * as much as it needs while those still say the same. Each one comes with its own lines before and after.
 *
 * It compares the two versions of each test file, test by test, from the text: it works for any language whose test cases
 * are recognized. What it says is where to look: whether the new version is right is for a person to say.
 */

/** Consecutive lines a diff adds and deletes. */
export interface Run {
  /** New number of its first line; of the line that follows, if it only deletes. */
  at: number;
  added: string[];
  removed: string[];
}
/** The run is in those lines. One that only deletes is in them if it was between two of them. */
const runIn = (r: Run, from: number, to: number) => (r.added.length ? r.at <= to && r.at + r.added.length - 1 >= from : r.at > from && r.at <= to);
const CASE_START = /^\s*(?:(?:it|test|specify|scenario|example)(?:\.\w+)*\s*[(.'"`]|(?:async\s+)?def\s+test|func\s+Test|(?:public\s+)?(?:async\s+)?(?:function|void)\s+\w*test|@Test\b|#\[test\])/i;
/**
 * The runs inside a test case that starts at `line`, when the next one starts at `next`. Git tells a new test as lines after
 * the one before it: those, and a deleted test that was between the two, say nothing about this one.
 */
export function runsOfCase(runs: Run[], line: number, next: number): Run[] {
  return runs.filter((r) => {
    if (!runIn(r, line, Math.max(line, next - 1))) return false;
    if (!r.removed.length) return next > r.at + r.added.length - 1;
    if (!r.added.length) return !r.removed.some((l) => CASE_START.test(l));
    return true;
  });
}

const ASSERT = /\b(?:expect|assert\w*|should\w*|verify\w*|must\w*|require\.\w+|is_expected|toBe\w*|toEqual|toThrow\w*|toHave\w*|raises|t\.(?:Error|Fatal)f?)\b/i;
/** A line that only prepares: a declaration, an assignment, a whole call, a closing or a comment. */
const SETUP = /^(?:$|\/\/|#|\*|\/\*|import\b|from\b|(?:const|let|var|val|final|auto)\b|[$@\w.[\]>-]+\s*:?=(?!=)|(?:await\s+)?(?:new\s+)?[$\w.]+(?:<[^>]*>)?\(.*\);?$|[)}\]]+[;,]?$)/;
/** Whether what changes in a test may be what it checks. What is not clearly preparation counts as a check. */
export const changesChecks = (lines: string[]) => lines.some((l) => ASSERT.test(l) || CASE_START.test(l) || !SETUP.test(l.trim()));

export interface TestCaseAt {
  name: string;
  line: number;
  group?: string;
}
/** A test file of the change: whole, with the lines of both versions. */
export interface TestFileDiff {
  path: string;
  status: ChangeFile["status"];
  lines: DiffLine[];
}
export type FoundTest = Omit<ChangeAltered, "brain" | "ref" | "rules" | "reviewed">;

const SNAPSHOT = /\.snap$|(^|\/)__snapshots__\//;
/** The same test written in other lines, or with other spaces, is the same test. */
const compact = (lines: string[]) => lines.join("").replace(/\s+/g, "").replace(/,(?=[)\]}])/g, "");
const sha = (xs: string[]) => createHash("sha256").update(xs.join("\u0000")).digest("hex");
const keyOf = (path: string, name: string | null, lines: DiffLine[], more = "") => sha([path, name ?? "", more, ...lines.filter((l) => l.k === "+" || l.k === "-").map((l) => l.k + l.text)]);

interface Side { c: TestCaseAt; from: number; to: number; body: string[] }
/** One version of the file: its tests, each with the lines it takes. */
function sideOf(texts: string[], casesOf: (text: string) => TestCaseAt[]): Side[] {
  return casesOf(texts.join("\n")).map((c) => {
    const b = blockAt(texts, c.line) ?? { from: c.line, to: c.line };
    return { c, ...b, body: texts.slice(b.from - 1, b.to) };
  });
}
/**
 * The lines of a test before and after, compared on their own: in the diff of the whole file, a test written next to it can
 * take its closing line. It is the longest run of lines in common, as any diff.
 */
function linesOf(was: Side, is: Side): DiffLine[] {
  // What both start and end with needs no comparing: a long test that changes in one line costs nothing.
  let head = 0, tail = 0;
  while (head < was.body.length && head < is.body.length && was.body[head] === is.body[head]) head++;
  while (tail < was.body.length - head && tail < is.body.length - head && was.body.at(-1 - tail) === is.body.at(-1 - tail)) tail++;
  const same = (i: number, j: number, n: number) => Array.from({ length: n }, (_, x): DiffLine => ({ k: " ", o: was.from + i + x, n: is.from + j + x, text: is.body[j + x]! }));
  const a = was.body.slice(head, was.body.length - tail), b = is.body.slice(head, is.body.length - tail), w = b.length + 1, common = new Uint32Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) common[i * w + j] = a[i] === b[j] ? common[(i + 1) * w + j + 1]! + 1 : Math.max(common[(i + 1) * w + j]!, common[i * w + j + 1]!);
  const out = same(0, 0, head), from = was.from + head, to = is.from + head;
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) out.push({ k: " ", o: from + i, n: to + j, text: b[j]! }), i++, j++;
    else if (i < a.length && (j >= b.length || common[(i + 1) * w + j]! >= common[i * w + j + 1]!)) out.push({ k: "-", o: from + i, n: null, text: a[i]! }), i++;
    else out.push({ k: "+", o: null, n: to + j, text: b[j]! }), j++;
  }
  return [...out, ...same(was.body.length - tail, is.body.length - tail, tail)];
}
const without = (was: Side): DiffLine[] => was.body.map((text, i) => ({ k: "-", o: was.from + i, n: null, text }));

/** What the change does to the tests that were there. A new file is only read to know which tests were moved to it. */
export function alteredTests(files: TestFileDiff[], casesOf: (text: string) => TestCaseAt[]): { tests: FoundTest[]; isNew: (path: string, name: string) => boolean } {
  const out: FoundTest[] = [], gone: Array<{ path: string; was: Side }> = [], fresh: Array<{ path: string; is: Side; taken: boolean }> = [];
  for (const f of files) {
    const all = f.lines.filter((l) => l.k !== "@");
    const before = all.filter((l) => l.o !== null), after = all.filter((l) => l.n !== null);
    const was = f.status === "added" ? [] : sideOf(before.map((l) => l.text), casesOf), is = sideOf(after.map((l) => l.text), casesOf);
    if (f.status === "added") { fresh.push(...is.map((x) => ({ path: f.path, is: x, taken: false }))); continue; }
    if (!was.length) {
      // With no test of its own it holds what others check (a snapshot) or what they are prepared with (a fixture, a helper).
      const lines = all.filter((l) => l.k !== " ");
      if (lines.length) out.push({ key: keyOf(f.path, null, lines), file: f.path, name: null, line: null, what: f.status === "deleted" ? "deleted" : SNAPSHOT.test(f.path) ? "snapshot" : "support", level: SNAPSHOT.test(f.path) ? "checks" : "setup", lines: [] });
      fresh.push(...is.map((x) => ({ path: f.path, is: x, taken: false })));
      continue;
    }
    // Each test with its other version: by its name in its group or, if the group was renamed, by its name alone.
    const left = [...is], pairs: Array<[Side, Side | null]> = [];
    const take = (p: (x: Side) => boolean) => { const i = left.findIndex(p); return i < 0 ? null : left.splice(i, 1)[0]!; };
    const first = was.map((w) => [w, take((x) => x.c.name === w.c.name && x.c.group === w.c.group)] as [Side, Side | null]);
    for (const [w, x] of first) pairs.push([w, x ?? take((y) => y.c.name === w.c.name)]);
    // One whose name is in no test any more was replaced by the new one written in its place, or deleted.
    const blockOf = new Map<DiffLine, number>();
    let n = 0;
    for (const l of all) { if (l.k === " ") n++; else blockOf.set(l, n); }
    const at = (side: "o" | "n", line: number) => { const l = all.find((x) => x[side] === line); return l && blockOf.get(l); };
    for (const [w, same] of pairs) {
      if (same) {
        if (compact(w.body) === compact(same.body)) continue;
        const lines = linesOf(w, same), changed = lines.filter((l) => l.k !== " ").map((l) => l.text);
        out.push({ key: keyOf(f.path, w.c.name, lines), file: f.path, name: w.c.name, ...(w.c.group ? { group: w.c.group } : {}), line: same.c.line, what: "edited", level: changesChecks(changed) ? "checks" : "setup", lines });
        continue;
      }
      const place = at("o", w.c.line), i = left.findIndex((x) => (place !== undefined && at("n", x.c.line) === place) || compact(x.body.slice(1)) === compact(w.body.slice(1)));
      if (i < 0) { gone.push({ path: f.path, was: w }); continue; }
      const by = left.splice(i, 1)[0]!, lines = linesOf(w, by), renamed = compact(by.body.slice(1)) === compact(w.body.slice(1));
      out.push({ key: keyOf(f.path, w.c.name, lines), file: f.path, name: w.c.name, ...(w.c.group ? { group: w.c.group } : {}), line: by.c.line, by: by.c.name, what: renamed ? "renamed" : "replaced", level: renamed ? "setup" : "checks", lines });
    }
    fresh.push(...left.map((x) => ({ path: f.path, is: x, taken: false })));
    // A check the tests of the file share, outside of all of them.
    const inTest = (l: DiffLine) => (l.o !== null && was.some((w) => l.o! >= w.from && l.o! <= w.to)) || (l.n !== null && is.some((x) => l.n! >= x.from && l.n! <= x.to));
    const shared = all.filter((l) => l.k !== " " && !inTest(l));
    if (shared.some((l) => l.k === "-" && ASSERT.test(l.text) && !/^\s*(?:import|from|const \{|use |using |require)\b/.test(l.text))) out.push({ key: keyOf(f.path, null, shared), file: f.path, name: null, line: null, what: "shared", level: "checks", lines: shared });
  }
  for (const g of gone) {
    const to = fresh.find((x) => !x.taken && x.path !== g.path && x.is.c.name === g.was.c.name);
    if (to) {
      to.taken = true;
      if (compact(to.is.body) === compact(g.was.body)) continue;
    }
    const lines = to ? linesOf(g.was, to.is) : without(g.was);
    out.push({ key: keyOf(g.path, g.was.c.name, lines), file: to?.path ?? g.path, name: g.was.c.name, ...(g.was.c.group ? { group: g.was.c.group } : {}), line: to?.is.c.line ?? null, what: to ? "edited" : "deleted", level: !to || changesChecks(lines.filter((l) => l.k !== " ").map((l) => l.text)) ? "checks" : "setup", lines });
  }
  const isNew = new Set(fresh.filter((x) => !x.taken).map((x) => `${x.path}\u0000${x.is.c.name}`));
  return { tests: out, isNew: (path, name) => isNew.has(`${path}\u0000${name}`) };
}

const norm = (s: string) => s.replace(/›/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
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

/** What a table of cases fills in when it runs: `%s`, `$name`, `${name}`. */
const FILLED = /%[sdifjoOpc#$]|\$\{[^}]*\}|\$[a-z_][\w.]*/gi;
/** Whether `given` is `name` with its blanks filled in: `goes to %s` is `goes to /home`. A name that is only blanks is nobody's. */
export function filledIn(given: string, name: string): boolean {
  const n = norm(name), parts = n.split(FILLED);
  if (parts.length < 2 || !/[\p{L}\p{N}]/u.test(parts.join(""))) return false;
  return new RegExp(`(?:^| )${parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`, "s").test(norm(given));
}

/**
 * Whether the name a runner gives is that of a test: `describe name`, or, where a test is a function, its name as the code
 * writes it (`addsTwoPrices`, `test_adds_two_prices[1]`, `TestAdds/with_discount`), which the index keeps in words.
 */
export const sameTest = (given: string, name: string) => {
  const g = norm(given), n = norm(name);
  if (g === n || g.endsWith(` ${n}`)) return true;
  const bare = given.replace(/[([/].*$/s, "");
  return (/^\w+$/.test(bare) && norm(plainName(bare)) === n) || filledIn(given, name);
};
/** The test a runner speaks of: the one with that very name before one whose blanks could give it. */
export const caseNamed = <T extends { name: string }>(cases: T[], given: string): T | undefined => cases.find((x) => sameTest(given, x.name) && !filledIn(given, x.name)) ?? cases.find((x) => sameTest(given, x.name));

/** A test that was already there fails: the most serious, whether the change edits it or not. `now`: its file as it is. */
export function failedTest(path: string, given: string, error: string | undefined, now: string[], casesOf: (text: string) => TestCaseAt[]): FoundTest {
  const c = caseNamed(casesOf(now.join("\n")), given), b = c ? blockAt(now, c.line) : null;
  const lines = b ? now.slice(b.from - 1, b.to).map((text, i): DiffLine => ({ k: " ", o: b.from + i, n: b.from + i, text })) : [];
  return { key: sha([path, given, "failed"]), file: path, name: c?.name ?? given, ...(c?.group ? { group: c.group } : {}), line: c?.line ?? null, what: "same", level: "broken", lines, ...(error ? { error } : {}) };
}
/** The same one, if the change also edits it: what was looked at before it failed is to be looked at again. */
export const brokenToo = (t: FoundTest, error: string | undefined): FoundTest => ({ ...t, key: sha([t.key, "failed"]), level: "broken", ...(error ? { error } : {}) });
