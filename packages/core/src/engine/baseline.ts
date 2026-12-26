import { cmp } from "../canonical.js";
import type { ArchitectureAnswer, Cycle, Violation } from "./structure.js";

/**
 * Where the project stood when someone decided it would not get worse (dec. 408): what was pending that day, in
 * `architecture-baseline.json`, next to the rules and committed with them. What is there is solved at the project's pace; what is
 * not there is new, and that is what `--check` stops. It is not a list of accepted things: all of it is still pending.
 */
export const BASELINE_FILE = "architecture-baseline.json";
export interface Baseline {
  version: 1;
  date: string;
  /** Rule, as FlowBrain words it → the imports that broke it (`from -> to`). */
  imports: Record<string, string[]>;
  /** `index`: an index file closed it; `cycle`: the code itself. */
  cycles: Array<{ kind: "cycle" | "index"; files: string[] }>;
}

/** Throws if it is not a baseline: read as empty, everything would look new. */
export function readBaseline(text: string): Baseline {
  const x = JSON.parse(text) as Partial<Baseline> | null, strings = (v: unknown) => Array.isArray(v) && v.every((s) => typeof s === "string");
  if (!x || x.version !== 1 || typeof x.date !== "string" || typeof x.imports !== "object" || !x.imports || !Object.values(x.imports).every(strings) || !Array.isArray(x.cycles) || !x.cycles.every((c) => (c?.kind === "cycle" || c?.kind === "index") && strings(c.files))) throw new Error("it is not a baseline of this FlowBrain");
  return x as Baseline;
}

const kindOf = (c: Pick<Cycle, "onlyThrough">) => (c.onlyThrough ? ("index" as const) : ("cycle" as const));
const keyOf = (v: Pick<Violation, "ev" | "to">) => `${v.ev.replace(/#L\d+$/, "")} -> ${v.to}`;

export const isNewImport = (b: Baseline, rule: string, v: Pick<Violation, "ev" | "to">) => !(Object.hasOwn(b.imports, rule) && b.imports[rule]!.includes(keyOf(v)));
/**
 * A circle of the code is new if it has a file the ones of that day did not have. One an index closes grows with every file the
 * index passes on, whoever adds it did nothing wrong: it is new only if it shares no file with one that was there.
 */
export function isNewCycle(b: Baseline, c: Pick<Cycle, "files" | "onlyThrough">): boolean {
  if (kindOf(c) === "index") return !b.cycles.some((x) => x.files.some((f) => c.files.includes(f)));
  return !b.cycles.some((x) => x.kind === "cycle" && c.files.every((f) => x.files.includes(f)));
}

/** How much of that day is no longer there. `seen`: only the repos that were looked at say it. */
export function solvedSince(b: Baseline, now: { imports: Set<string>; cycles: Array<Pick<Cycle, "files">> }, seen: (id: string) => boolean): number {
  let n = 0;
  for (const [rule, xs] of Object.entries(b.imports)) for (const x of xs) if (seen(x) && !now.imports.has(`${rule}\n${x}`)) n++;
  for (const c of b.cycles) if (c.files.every(seen) && !now.cycles.some((x) => x.files.some((f) => c.files.includes(f)))) n++;
  return n;
}

/**
 * Today's baseline. With an earlier one it only shrinks: what was solved leaves, so it cannot come back, and what is new does not
 * enter. `all` takes everything there is today, new included.
 */
export function takeBaseline(a: Pick<ArchitectureAnswer, "rules" | "violations" | "cycles" | "query">, previous: Baseline | null, date: string, all = false): Baseline {
  if (a.query.repo) throw new Error("the baseline is of the whole brain, not of one repo");
  const imports: Record<string, string[]> = {}, old = all ? null : previous;
  for (const v of a.violations) {
    const rule = a.rules[v.rule]!.says;
    if (v.accepted !== undefined || (old && isNewImport(old, rule, v))) continue;
    (imports[rule] ??= []).push(keyOf(v));
  }
  const cycles = a.cycles.filter((c) => !c.onlyTypes && c.accepted === undefined && !(old && isNewCycle(old, c))).map((c) => ({ kind: kindOf(c), files: [...c.files].sort(cmp) }));
  return { version: 1, date, imports: Object.fromEntries(Object.entries(imports).sort(([x], [y]) => cmp(x, y)).map(([k, xs]) => [k, [...new Set(xs)].sort(cmp)])), cycles };
}
export const baselineText = (b: Baseline) => `${JSON.stringify(b, null, 2)}\n`;
