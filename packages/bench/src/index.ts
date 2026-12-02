import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compare, fmt, baselineOf, precision, recall, add, type Baseline, type StackResult } from "./compare.js";
import { measureStack, hasProfile } from "./measure.js";
import { mcpResponses } from "./golden.js";
import { readTruth, WHAT_IS, TYPES, type RelationType } from "./truth.js";

export * from "./truth.js";
export * from "./measure.js";
export * from "./compare.js";
export * from "./golden.js";

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
export const BENCH_DIR = join(REPO_ROOT, "fixtures/bench");
export const BASELINE_FILE = join(BENCH_DIR, "baseline.json");

/** The bench stacks: each folder of `fixtures/bench` with a `truth.yaml`. */
export async function benchStacks(dir = BENCH_DIR): Promise<string[]> {
  const out: string[] = [];
  for (const n of (await readdir(dir)).sort()) {
    if ((await stat(join(dir, n, "truth.yaml")).catch(() => null))?.isFile()) out.push(n);
  }
  return out;
}

/** Runs the whole bench: each stack without a profile and, if it has one, also with the profile. */
export async function runBench(options: { only?: string[]; dir?: string } = {}): Promise<StackResult[]> {
  const dir = options.dir ?? BENCH_DIR;
  const out: StackResult[] = [];
  for (const s of await benchStacks(dir)) {
    if (options.only?.length && !options.only.includes(s)) continue;
    const d = join(dir, s);
    const v = await readTruth(d);
    for (const withProfile of (await hasProfile(d)) ? [false, true] : [false]) {
      const m = await measureStack(d, v, { withProfile });
      try {
        out.push(compare(v, m.asserted, withProfile ? "profile" : "base"));
      } finally {
        await m.clean();
      }
    }
  }
  return out;
}

/** The MCP responses of each stack (without a profile), for the end-to-end golden. */
export async function benchGolden(options: { only?: string[]; dir?: string } = {}): Promise<Array<{ stack: string; dir: string; responses: Record<string, unknown> }>> {
  const dir = options.dir ?? BENCH_DIR;
  const out: Array<{ stack: string; dir: string; responses: Record<string, unknown> }> = [];
  for (const s of await benchStacks(dir)) {
    if (options.only?.length && !options.only.includes(s)) continue;
    const d = join(dir, s);
    const m = await measureStack(d, await readTruth(d));
    try {
      out.push({ stack: s, dir: d, responses: await mcpResponses(m) });
    } finally {
      await m.clean();
    }
  }
  return out;
}

export async function readBaseline(file = BASELINE_FILE): Promise<Baseline | null> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as Baseline;
  } catch {
    return null;
  }
}
export const writeBaseline = (rs: StackResult[], file = BASELINE_FILE) => writeFile(file, JSON.stringify(baselineOf(rs), null, 2) + "\n");

const cell = (c: { tp: number; fp: number; fn: number }) => {
  if (c.tp + c.fp + c.fn === 0) return "·";
  return `${fmt(precision(c))} / ${fmt(recall(c))}`;
};

/**
 * The table that goes in the README: precision / recall per stack (rows) and relation type (columns), plus the total
 * per type (micro: sum of hits, false positives and misses of all stacks). `·`: the stack has no such relation and
 * FlowBrain asserted none. `—`: there is nothing to measure on that side (nothing asserted, or nothing to find).
 */
export function markdownTable(rs: StackResult[], mode: "base" | "profile"): string {
  const rows = rs.filter((r) => r.mode === mode);
  if (!rows.length) return "";
  const types = TYPES.filter((t) => rows.some((r) => r.types[t].tp + r.types[t].fp + r.types[t].fn > 0));
  const head = `| Stack | ${types.join(" | ")} |\n|---|${types.map(() => "---").join("|")}|`;
  const body = rows.map((r) => `| ${r.stack} | ${types.map((t) => cell(r.types[t])).join(" | ")} |`).join("\n");
  const total = `| **All** | ${types.map((t) => `**${cell(add(rows.map((r) => r.types[t])))}**`).join(" | ")} |`;
  return `${head}\n${body}\n${total}`;
}

/** Legend of the types, in English (the Spanish one lives in README.es). */
export const typesLegend = (types: readonly RelationType[] = TYPES) => types.map((t) => `- \`${t}\`: ${WHAT_IS[t]}`).join("\n");
