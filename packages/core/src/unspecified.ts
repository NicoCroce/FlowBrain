import type { Card, CardSpec, Step } from "./features.js";
import { isWithin, TEST_REF, type Technical } from "./schema.js";

/**
 * What the product already does and no use case says: the tests that verify no rule, and the ways into the code
 * (endpoints a feature exposes, screens it draws) that no rule reaches. It only joins what the index read with what the
 * pages declare: it proposes nothing. Whoever reads it links each piece to a use case that exists, or says it is technical.
 *
 * It says something is missing only when it is certain: when in doubt (a rule that names the whole file, a line between
 * two methods, a handler that was not found) the piece is not reported as missing.
 */
export interface UnspecifiedTest {
  file: string;
  case: string;
  line: number;
  group?: string;
}
export interface UnspecifiedEntry {
  /** Id of the endpoint or of the screen. */
  id: string;
  kind: "endpoint" | "screen";
  evidence: string | null;
  /** Test files that import its code. `null`: compiled by a version that did not record what each test imports. */
  tests: string[] | null;
}
export interface Unspecified {
  /** Tests of the feature that no rule names, in any feature. */
  tests: UnspecifiedTest[];
  /** Tests of the feature that verify a rule of another one: they are linked, only not here. */
  elsewhere: Array<UnspecifiedTest & { feature: string; rule: string }>;
  /** Endpoints and screens of the feature that no rule reaches. */
  entries: UnspecifiedEntry[];
  /** Endpoints whose walk is unknown or was cut, and no rule names: it cannot be said whether a rule reaches them. */
  unread: string[];
  /** Screens that cannot be judged because the cards were compiled by an older version. */
  recompile: boolean;
  /** Said to be technical in the page, as declared. */
  technical: Technical[];
  /** Of those, the `ref` nothing in this feature answers to any more. */
  technicalLost: string[];
}

const plain = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
const split = (ref: string): [string, number | null] => {
  const m = /^(.*?)(?:#L(\d+).*)?$/.exec(ref)!;
  return [m[1]!, m[2] ? Number(m[2]) : null];
};
/** A rule often points to the decorator or the route right above the method. */
const JUST_ABOVE = 3;

/**
 * For each card, by id. `evidenceOf`: where an endpoint is declared (`repo:path#Ln`), so a rule that names the route
 * and not its handler counts too.
 */
export function unspecified(cards: Card[], evidenceOf: (id: string) => string | null = () => null): Map<string, Unspecified> {
  // ---------- What the rules name, across every feature ----------
  const wholeTest = new Map<string, { feature: string; rule: string }>();
  const oneTest = new Map<string, { feature: string; rule: string }>();
  const named = new Map<string, Set<number | null>>();
  for (const f of cards)
    for (const e of f.specs ?? ([] as CardSpec[])) {
      const by = { feature: f.id, rule: e.id };
      for (const t of e.tests) {
        const [m, k] = t.line === undefined ? [wholeTest, t.file] as const : [oneTest, `${t.file}#${t.line}`] as const;
        // Its own feature first: a test that verifies a rule here is not "elsewhere".
        if (!m.has(k)) m.set(k, by);
      }
      for (const ref of e.files) {
        const [file, line] = split(ref);
        (named.get(file) ?? named.set(file, new Set()).get(file)!).add(line);
      }
    }
  const ownRules = (f: Card) => {
    const s = new Set<string>();
    for (const e of f.specs ?? []) for (const t of e.tests) s.add(t.line === undefined ? t.file : `${t.file}#${t.line}`);
    return s;
  };

  // ---------- Which method each named line falls in ----------
  const starts = new Map<string, Set<number>>();
  const eachStep = (steps: Step[]) => {
    for (const s of steps) {
      const [file, line] = split(s.evidence);
      if (line !== null) (starts.get(file) ?? starts.set(file, new Set()).get(file)!).add(line);
    }
  };
  for (const f of cards) {
    for (const w of f.walks) eachStep(w.steps);
    for (const s of f.screens) eachStep(s.walk.steps);
  }
  const reached = new Set<string>();
  for (const [file, lines] of named) {
    const at = [...(starts.get(file) ?? [])].sort((a, b) => a - b);
    const reach = (n: number | undefined) => { if (n !== undefined) reached.add(`${file}#${n}`); };
    let inAMethod = false, above = false;
    for (const line of lines) {
      const i = line === null ? -1 : at.filter((n) => n <= line).length - 1;
      if (i >= 0) {
        inAMethod = true;
        reach(at[i]);
      } else above = true;
      if (line !== null && at[i + 1] !== undefined && at[i + 1]! - line <= JUST_ABOVE) reach(at[i + 1]);
    }
    // The whole file, or something above every method (a constant, a schema), may be of any of them: they all count,
    // unless other rules of that file do point at a method, and then the ones nobody points at stand out.
    if (lines.has(null) || (above && !inAMethod)) at.forEach(reach);
  }
  const reaches = (steps: Step[]) => steps.some((s) => { const [file, line] = split(s.evidence); return line === null ? named.has(file) : reached.has(`${file}#${line}`); });
  const declared = (ev: string | null) => {
    if (!ev) return false;
    const [file, line] = split(ev), lines = named.get(file);
    return !!lines && (lines.has(null) || lines.has(line));
  };

  const out = new Map<string, Unspecified>();
  for (const f of cards) {
    const own = ownRules(f);
    const technical = f.technical ?? [];
    const lost = new Set(technical.map((t) => t.ref));
    const isTechnical = (match: (ref: string) => boolean) => {
      const hits = technical.filter((t) => match(t.ref));
      hits.forEach((t) => lost.delete(t.ref));
      return hits.length > 0;
    };

    const tests: UnspecifiedTest[] = [];
    const elsewhere: Unspecified["elsewhere"] = [];
    for (const t of f.tests ?? [])
      for (const c of t.cases) {
        const x: UnspecifiedTest = { file: t.file, case: c.name, line: c.line, ...(c.group ? { group: c.group } : {}) };
        const technicalOne = isTechnical((ref) => {
          const m = TEST_REF.exec(ref);
          return !!m && `${m[1]}:${m[2]}` === t.file && (!m[3] || [plain(c.name), plain(`${c.group ?? ""} › ${c.name}`)].includes(plain(m[3])));
        });
        const k = `${t.file}#${c.line}`;
        if (own.has(t.file) || own.has(k)) continue;
        const by = oneTest.get(k) ?? wholeTest.get(t.file);
        if (by) elsewhere.push({ ...x, ...by });
        else if (!technicalOne) tests.push(x);
      }

    const inCode = (file: string) => f.code.some((c) => isWithin(file, c));
    const recorded = (f.tests ?? []).every((t) => t.covers);
    const testsOf = (files: Set<string>) => (recorded ? (f.tests ?? []).filter((t) => t.covers!.some((x) => files.has(x))).map((t) => t.file) : null);
    const entries: UnspecifiedEntry[] = [];
    const unread: string[] = [];
    for (const w of f.walks) {
      const technicalOne = isTechnical((ref) => ref === w.endpoint);
      const evidence = evidenceOf(w.endpoint);
      if (technicalOne || declared(evidence) || reaches(w.steps)) continue;
      if (!w.steps.length || w.truncated) {
        unread.push(w.endpoint);
        continue;
      }
      // Only its own files: a step everybody goes through (an executor, a logger) is tested by others and says nothing of it.
      entries.push({ id: w.endpoint, kind: "endpoint", evidence: evidence ?? w.steps[0]!.evidence, tests: testsOf(new Set(w.steps.map((s) => split(s.evidence)[0]).filter(inCode))) });
    }
    let recompile = false;
    for (const s of f.screens) {
      const technicalOne = isTechnical((ref) => ref === s.id);
      if (!s.reaches) {
        recompile = true;
        continue;
      }
      if (technicalOne || reaches(s.walk.steps) || s.reaches.some((x) => named.has(x))) continue;
      entries.push({ id: s.id, kind: "screen", evidence: s.component ? s.component.slice(0, s.component.lastIndexOf("#")) : null, tests: testsOf(new Set(s.reaches)) });
    }
    out.set(f.id, { tests, elsewhere, entries, unread, recompile, technical, technicalLost: [...lost] });
  }
  return out;
}
