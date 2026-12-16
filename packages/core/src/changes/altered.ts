import { createHash } from "node:crypto";
import { parsePage } from "../frontmatter.js";
import type { ChangeAltered, ChangeRule } from "./types.js";

/**
 * Which rules that already stood a change alters, and how much care each one asks for. It says where to look, never that a
 * rule is broken: only a test or a person says that. Two things tell that a rule already stood: the project's pages had it
 * before the change (if they are in the same repository), or the code or the tests that hold it were already there.
 */

/** Consecutive lines a diff adds and deletes: with both, the first ones it adds replace the ones it deletes. */
export interface Run {
  /** New number of its first line; of the line that follows, if it only deletes. */
  at: number;
  added: string[];
  removed: string[];
}

const endOf = (r: Run) => r.at + r.added.length - 1;
const holds = (r: Run, line: number) => r.added.length > 0 && r.at <= line && line <= endOf(r);
/** The run is in those lines. One that only deletes is in them if it was between two of them. */
export const runIn = (r: Run, from: number, to: number) => (r.added.length ? r.at <= to && endOf(r) >= from : r.at > from && r.at <= to);

const CASE_START = /^\s*(?:(?:it|test|specify|scenario|example)(?:\.\w+)*\s*[(.'"`]|(?:async\s+)?def\s+test|func\s+Test|(?:public\s+)?(?:async\s+)?(?:function|void)\s+\w*test|@Test\b|#\[test\])/i;
/**
 * The runs inside a test case that starts at `line`, when the next one starts at `next`. Git tells a new test as lines after
 * the one before it: those, and a deleted test that was between the two, say nothing about this one.
 */
export function runsOfCase(runs: Run[], line: number, next: number): Run[] {
  return runs.filter((r) => {
    if (!runIn(r, line, Math.max(line, next - 1))) return false;
    if (!r.removed.length) return !(next <= endOf(r));
    if (!r.added.length) return !r.removed.some((l) => CASE_START.test(l));
    return true;
  });
}

const ASSERT = /\b(?:expect|assert\w*|should\w*|verify\w*|must\w*|require\.\w+|is_expected|toBe\w*|toEqual|toThrow\w*|toHave\w*|raises|t\.(?:Error|Fatal)f?)\b/i;
/** A line that only prepares: a declaration, an assignment, a whole call, a closing or a comment. */
const SETUP = /^(?:$|\/\/|#|\*|\/\*|import\b|from\b|(?:const|let|var|val|final|auto)\b|[$@\w.[\]>-]+\s*:?=(?!=)|(?:await\s+)?(?:new\s+)?[$\w.]+(?:<[^>]*>)?\(.*\);?$|[)}\]]+[;,]?$)/;
/** Whether what changes in a test may be what it checks. What is not clearly preparation counts as a check. */
export const changesChecks = (runs: Run[]) => runs.some((r) => [...r.added, ...r.removed].some((l) => ASSERT.test(l) || !SETUP.test(l.trim())));

/** The rules the project's pages had before the change and have with it, by `<feature id>|<rule id>`. */
export interface PageRules {
  /** The brain already had rules written before the change: without them, its pages say nothing about which ones are new. */
  known: boolean;
  before: Map<string, string>;
  after: Map<string, string>;
}

/** Adds the rules of a page to `into`. A page that cannot be read adds none: the compiler is who says why. */
export function rulesOfPage(path: string, content: string, into: Map<string, string>): void {
  try {
    const fm = parsePage(path, content).data as { id?: unknown; specs?: unknown };
    if (typeof fm.id !== "string" || !Array.isArray(fm.specs)) return;
    for (const s of fm.specs as Array<{ id?: unknown; text?: unknown }>) if (typeof s?.id === "string" && typeof s.text === "string") into.set(`${fm.id}|${s.id}`, s.text);
  } catch { /* it is not a readable page */ }
}

const plain = (s: string) => s.replace(/\s+/g, " ").trim();
const sha = (xs: string[]) => createHash("sha256").update(xs.join("\u0000")).digest("hex");

/** The rules the change takes out of the pages. One with the same text elsewhere was only moved. */
export function goneRules(p: PageRules): Array<{ feature: string; id: string; text: string; key: string }> {
  const still = new Set([...p.after.values()].map(plain));
  return [...p.before].filter(([k, text]) => !p.after.has(k) && !still.has(plain(text))).map(([k, text]) => {
    const i = k.indexOf("|");
    return { feature: k.slice(0, i), id: k.slice(i + 1), text, key: sha([k, text, "gone"]) };
  });
}

/** One place that fulfills the rule, with what the change does to its file. */
export interface AlteredCite {
  /** `elsewhere`: it is of another repo, and this diff says nothing about it. */
  state: "same" | "added" | "modified" | "deleted" | "elsewhere";
  line: number | null;
  from: number | null;
  to: number | null;
  runs: Run[];
}
export interface AlteredTest {
  change: ChangeRule["tests"][number]["change"];
  result: ChangeRule["tests"][number]["result"];
  /** The change deletes it. */
  deleted: boolean;
  /** It is of another repo: it guards the rule, but this diff cannot tell whether it was already there. */
  elsewhere: boolean;
  runs: Run[];
}

/** `null`: the rule is new, or the change does not alter what holds it. */
export function alteredRule(rule: { key: string; text: string }, cites: AlteredCite[], tests: AlteredTest[], pages: PageRules | null): ChangeAltered | null {
  const before = pages?.before.get(rule.key), after = pages?.after.get(rule.key);
  if (before === undefined && after !== undefined && pages!.known) return null;
  const old = tests.filter((t) => t.change !== "added");
  let stood = before !== undefined || old.some((t) => !t.elsewhere);
  const sure = stood;
  const why = new Set<ChangeAltered["why"][number]>(), seen: string[] = [];
  const saw = (w: ChangeAltered["why"][number], runs: Run[]) => { why.add(w); for (const r of runs) seen.push(r.removed.join("\n"), r.added.join("\n")); };

  for (const c of cites) {
    if (c.state === "deleted") { stood = true; saw("code_deleted", c.runs); continue; }
    if (c.state === "elsewhere") continue;
    if (c.state === "same") { stood = true; continue; }
    const whole = c.line === null && c.from === null;
    const at = c.line === null ? undefined : c.runs.find((r) => holds(r, c.line!));
    const start = c.from === null ? undefined : c.runs.find((r) => holds(r, c.from!));
    // Written by the change, with nothing in its place before.
    const fresh = c.state === "added" || (at && !at.removed.length) || (start && !start.removed.length);
    if (fresh) { if (sure) saw("line", c.state === "added" ? [] : at ? [at] : [start!]); continue; }
    stood = true;
    if (at && c.line! - at.at < at.removed.length) { saw("line", [at]); continue; }
    const from = c.from ?? c.line, to = c.to ?? c.line;
    const inside = whole ? c.runs : c.runs.filter((r) => runIn(r, from!, to!));
    if (inside.length) saw("block", inside);
  }
  if (!stood) return null;
  if (before !== undefined && after !== undefined && plain(before) !== plain(after)) why.add("text");
  for (const t of old) {
    if (t.deleted) saw("test_deleted", t.runs);
    else if (t.change === "edited") saw(changesChecks(t.runs) ? "test_checks" : "test_setup", t.runs);
    if (t.result === "failed") why.add("test_failed");
  }
  if (!why.size) return null;
  const has = (...xs: Array<ChangeAltered["why"][number]>) => xs.some((x) => why.has(x));
  const level = has("test_failed") ? "broken" : has("text", "test_checks", "test_deleted", "code_deleted") ? "agreed" : old.some((t) => !t.deleted) ? "guarded" : "unguarded";
  return { level, why: [...why].sort(), ...(why.has("text") ? { before: before! } : {}), key: sha([rule.key, plain(rule.text), ...[...why].sort(), ...seen]) };
}

const LEVELS: Array<ChangeAltered["level"]> = ["broken", "agreed", "unguarded", "guarded"];
/** What two parts of a change say of the same rule: the most serious of both, with the reasons of the two. */
export function joinAltered(a: ChangeAltered | undefined, b: ChangeAltered | undefined): ChangeAltered | undefined {
  if (!a || !b) return a ?? b;
  return { ...a, ...b, ...(a.before ?? b.before ? { before: a.before ?? b.before! } : {}), level: LEVELS[Math.min(LEVELS.indexOf(a.level), LEVELS.indexOf(b.level))]!, why: [...new Set([...a.why, ...b.why])].sort(), key: a.key === b.key ? a.key : sha([a.key, b.key].sort()) };
}
