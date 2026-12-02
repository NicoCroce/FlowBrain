import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cmp } from "@flowbrain/core";
import { packageOf, type TableAccess, type Extraction, type SourceRepo } from "./types.js";

/**
 * Table accesses learned from the index itself (dec. 245). A parser or an extractor that reads accesses with a pattern
 * (a regular expression, a list of operations) loses the calls written a little differently: with a type argument
 * (`Model.findOne<Model>(`, `repo.FindAsync<Order>(`, `query<Row>(`), split over several lines or with a nested join
 * the pattern took for the main access. That does not depend on the ORM or the language: it is the same call the index
 * already recognized elsewhere.
 *
 * So it learns from what the index already recorded: from each access, the `receiver.operation(` of its line (if it is
 * the only call there). A receiver that always goes to the same table (seen at least twice) and an operation that
 * always means the same (read or write) are enough to recognize the other equal calls of the repo, with or without a
 * type argument and even if split across lines. Those without an access to that table between their parentheses (from
 * the line where the call starts to the line where it closes) are added without columns: the file's fidelity says they
 * are missing and how to complete them (an `accesses` extractor with `columns`).
 *
 * Nothing is added in test files, nor where an extractor removed an access (`removed`), nor with an ambiguous receiver
 * (`this`, a database client shared by several tables).
 */

const CALL = /([A-Za-z_$][\w$]*)\s*(?:\?\.|\.|->|::)\s*([A-Za-z_]\w*)\s*(?:<(?:[^<>()]|<[^<>()]*>)*>)?\s*\(/g;

/** Where the parenthesis opened at `open` closes (or the end of the text). */
function closing(text: string, opens: number): number {
  let depth = 0;
  for (let i = opens; i < text.length; i++) {
    const ch = text[i];
    if (ch === "(" || ch === "{" || ch === "[") depth++;
    else if (ch === ")" || ch === "}" || ch === "]") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return text.length - 1;
}

export interface LearnedAccesses {
  /** Added accesses. */
  added: number;
  /** `receiver` → learned table (model). */
  receivers: Record<string, string>;
}

export function completeLearnedAccesses(repo: SourceRepo, x: Extraction, removed: Array<{ file: string; line: number }> = [], isTest: (path: string) => boolean = () => false): LearnedAccesses {
  const read = new Map<string, string[] | null>();
  const lines = (file: string) => {
    if (!read.has(file)) {
      try {
        read.set(file, readFileSync(join(repo.root, file), "utf8").split("\n"));
      } catch {
        read.set(file, null);
      }
    }
    return read.get(file)!;
  };
  // Learn: receiver → tables, operation → verbs. The same access may come named by the model (parser) or by the table
  // (extractor): they are compared by table.
  const physical = (model: string) => (x.models.find((m) => m.name === model)?.table ?? model).toLowerCase();
  const tablesOf = new Map<string, Map<string, number>>(), modelOf = new Map<string, string>(), verbsOf = new Map<string, Set<string>>(), exts = new Set<string>();
  /**
   * Receivers with some example that does not come from an extractor: what is learned from them was seen by a parser or
   * a rule.
   */
  const withExampleOwn = new Set<string>();
  for (const t of x.tables) {
    const ls = lines(t.file), l = ls?.[t.line - 1];
    if (!l || /^\s*(\/\/|\*|#)/.test(l)) continue;
    const calls = [...l.matchAll(CALL)];
    if (calls.length !== 1) continue;
    const [, rec, op] = calls[0]!;
    const m = tablesOf.get(rec!) ?? tablesOf.set(rec!, new Map()).get(rec!)!;
    const k = physical(t.model);
    m.set(k, (m.get(k) ?? 0) + 1);
    if (!t.extractor) withExampleOwn.add(rec!);
    if (!modelOf.has(k)) modelOf.set(k, t.model);
    (verbsOf.get(op!) ?? verbsOf.set(op!, new Set()).get(op!)!).add(t.verb);
    exts.add(t.file.slice(t.file.lastIndexOf(".")));
  }
  const receivers: Record<string, string> = {};
  for (const [rec, m] of tablesOf) {
    if (rec === "this" || rec === "self" || m.size !== 1) continue;
    const [k, n] = [...m][0]!;
    if (n >= 2) receivers[rec] = modelOf.get(k)!;
  }
  const out: LearnedAccesses = { added: 0, receivers };
  if (!Object.keys(receivers).length) return out;
  const verb = (op: string) => {
    const v = verbsOf.get(op);
    return v && v.size === 1 ? ([...v][0] as TableAccess["verb"]) : null;
  };
  const byFile = new Map<string, TableAccess[]>();
  for (const t of x.tables) (byFile.get(t.file) ?? byFile.set(t.file, []).get(t.file)!).push(t);
  const fresh: TableAccess[] = [];
  for (const file of repo.files) {
    if (isTest(file) || !exts.has(file.slice(file.lastIndexOf(".")))) continue;
    const ls = lines(file);
    if (!ls) continue;
    const text = ls.join("\n");
    if (!Object.keys(receivers).some((r) => text.includes(r))) continue;
    // The start of each line, to locate each call.
    const starts = [0];
    for (let i = 0; i < text.length; i++) if (text[i] === "\n") starts.push(i + 1);
    const lineOf = (pos: number) => {
      let a = 0, b = starts.length - 1;
      while (a < b) {
        const m = (a + b + 1) >> 1;
        if (starts[m]! <= pos) a = m;
        else b = m - 1;
      }
      return a + 1;
    };
    for (const c of text.matchAll(CALL)) {
      const model = receivers[c[1]!], v = verb(c[2]!);
      if (!model || !v) continue;
      const line = lineOf(c.index!), l = ls[line - 1] ?? "";
      if (/^\s*(\/\/|\*|#)/.test(l)) continue;
      const end = lineOf(closing(text, c.index! + c[0].length - 1));
      const near = (y: { file: string; line: number }) => y.file === file && y.line >= line && y.line <= end;
      if ((byFile.get(file) ?? []).some((t) => physical(t.model) === physical(model) && near(t))) continue;
      if (removed.some(near) || fresh.some((t) => near(t) && t.model === model)) continue;
      // Learned only from what an extractor declared: it comes out with its confidence (extractor origin), not as the
      // parser's.
      fresh.push({ package: packageOf(repo, file), file, line, model, verb: v, ...(withExampleOwn.has(c[1]!) ? {} : { extractor: true as const }) });
    }
  }
  fresh.sort((a, b) => cmp(a.file, b.file) || a.line - b.line);
  x.tables.push(...fresh);
  out.added = fresh.length;
  return out;
}
