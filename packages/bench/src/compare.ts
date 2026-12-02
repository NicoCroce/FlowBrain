import { normalizeRelation, TYPES, type RelationType, type Truth } from "./truth.js";
import type { Asserted } from "./measure.js";

/** Hits, false positives and misses of a relation type in a stack. */
export interface Count {
  tp: number;
  fp: number;
  fn: number;
}
export interface TypeDetail extends Count {
  false: string[];
  missing: string[];
}
export interface StackResult {
  stack: string;
  /**
   * `base`: only what FlowBrain reads (parsers and frameworks included); `profile`: with the fixture's project profile.
   */
  mode: "base" | "profile";
  types: Record<RelationType, TypeDetail>;
  /** Relations from the `no` list (that do not exist) that FlowBrain asserted. */
  assertedNegatives: string[];
}

export function compare(v: Truth, asserted: Asserted, mode: "base" | "profile"): StackResult {
  const types = {} as Record<RelationType, TypeDetail>;
  for (const t of TYPES) {
    const expected = new Set(v[t].map((x) => normalizeRelation(t, x)));
    const said = asserted[t];
    const falsy = [...said].filter((x) => !expected.has(x)).sort();
    const missing = [...expected].filter((x) => !said.has(x)).sort();
    types[t] = { tp: expected.size - missing.length, fp: falsy.length, fn: missing.length, false: falsy, missing };
  }
  const assertedNegatives = v.no.filter((n) => {
    const i = n.indexOf(":");
    const t = n.slice(0, i) as RelationType;
    return asserted[t].has(normalizeRelation(t, n.slice(i + 1)));
  });
  return { stack: v.stack, mode, types, assertedNegatives };
}

/** Precision: of what was asserted, how much is true. `null` if nothing was asserted. */
export const precision = (c: Count) => (c.tp + c.fp === 0 ? null : c.tp / (c.tp + c.fp));
/** Recall: of what exists, how much was found. `null` if there is nothing to find. */
export const recall = (c: Count) => (c.tp + c.fn === 0 ? null : c.tp / (c.tp + c.fn));
export const add = (cs: Count[]): Count => cs.reduce((a, c) => ({ tp: a.tp + c.tp, fp: a.fp + c.fp, fn: a.fn + c.fn }), { tp: 0, fp: 0, fn: 0 });

/** Baseline saved in the repo: the counts per stack, mode and type. */
export interface Baseline {
  version: 1;
  results: Record<string, Record<RelationType, Count>>;
}
export const resultKey = (r: Pick<StackResult, "stack" | "mode">) => `${r.stack} · ${r.mode}`;

export function baselineOf(rs: StackResult[]): Baseline {
  const results: Baseline["results"] = {};
  for (const r of [...rs].sort((a, b) => resultKey(a).localeCompare(resultKey(b)))) {
    results[resultKey(r)] = Object.fromEntries(TYPES.map((t) => [t, { tp: r.types[t].tp, fp: r.types[t].fp, fn: r.types[t].fn }])) as Record<RelationType, Count>;
  }
  return { version: 1, results };
}

/**
 * What got worse against the baseline: precision or recall that drop (with 0.0005 tolerance for rounding), more false
 * positives with the same hits, or a stack that disappeared. What improves is not a regression, but it asks to update
 * the baseline (`pnpm bench --update`) so the next change cannot go back without being noticed.
 */
export function regressions(base: Baseline, rs: StackResult[]): string[] {
  const out: string[] = [];
  const now = baselineOf(rs).results;
  for (const [key, types] of Object.entries(base.results)) {
    const a = now[key];
    if (!a) {
      out.push(`${key}: missing from this run`);
      continue;
    }
    for (const t of TYPES) {
      const before = types[t];
      const today = a[t];
      if (!before || !today) continue;
      const pa = precision(before), ph = precision(today), ra = recall(before), rh = recall(today);
      if (pa !== null && (ph === null ? today.tp + before.tp > 0 && before.tp > 0 : ph < pa - 0.0005)) out.push(`${key} · ${t}: precision ${fmt(pa)} → ${fmt(ph)}`);
      if (ra !== null && rh !== null && rh < ra - 0.0005) out.push(`${key} · ${t}: recall ${fmt(ra)} → ${fmt(rh)}`);
      if (pa === null && today.fp > 0) out.push(`${key} · ${t}: ${today.fp} false positive(s) where there were none`);
    }
  }
  return out;
}

/** What improved: a reminder to update the baseline. */
export function improvements(base: Baseline, rs: StackResult[]): string[] {
  const out: string[] = [];
  const now = baselineOf(rs).results;
  for (const [key, types] of Object.entries(now)) {
    const b = base.results[key];
    if (!b) {
      out.push(`${key}: new`);
      continue;
    }
    for (const t of TYPES) {
      const before = b[t], today = types[t];
      if (!before) continue;
      if (before.tp !== today.tp || before.fp !== today.fp || before.fn !== today.fn) out.push(`${key} · ${t}: ${before.tp}/${before.fp}/${before.fn} → ${today.tp}/${today.fp}/${today.fn} (tp/fp/fn)`);
    }
  }
  return out;
}

export const fmt = (x: number | null) => (x === null ? "—" : x.toFixed(2));
