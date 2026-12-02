#!/usr/bin/env node
/**
 * `pnpm bench`: runs the known-truth bench, prints precision and recall per stack and relation type, and fails (code 1)
 * if any number dropped against `fixtures/bench/baseline.json`.
 *
 *   pnpm bench                 compares with the baseline
 *   pnpm bench --update        rewrites the baseline with this run (after improving, or when labeling more)
 *   pnpm bench --detail        lists each false positive and each miss
 *   pnpm bench --stack express only those stacks (comma-separated)
 *   pnpm bench --markdown      only the tables, to paste into the README
 *   pnpm bench --golden        rewrites the end-to-end golden (`fixtures/bench/<stack>/golden-mcp.json`)
 */
import { runBench, writeGolden, writeBaseline, benchGolden, readBaseline, typesLegend, markdownTable } from "./index.js";
import { improvements, regressions } from "./compare.js";
import { TYPES } from "./truth.js";

const args = process.argv.slice(2);
const has = (f: string) => args.includes(f);
const value = (f: string) => {
  const i = args.indexOf(f);
  return i >= 0 ? args[i + 1] : undefined;
};

const solo = value("--stack")?.split(",").filter(Boolean);
if (has("--golden")) {
  for (const g of await benchGolden(solo ? { only: solo } : {})) {
    await writeGolden(g.dir, g.responses);
    console.log(`golden: fixtures/bench/${g.stack}/golden-mcp.json (${Object.keys(g.responses).length} responses)`);
  }
  process.exit(0);
}
const rs = await runBench(solo ? { only: solo } : {});

if (has("--markdown")) {
  console.log("Without a project profile (what FlowBrain reads on its own):\n");
  console.log(markdownTable(rs, "base"));
  const withProfile = markdownTable(rs, "profile");
  if (withProfile) console.log(`\nWith the fixture's project profile:\n\n${withProfile}`);
  console.log(`\nPrecision / recall. Relation types:\n${typesLegend()}`);
  process.exit(0);
}

console.log(markdownTable(rs, "base"));
const withProfile = markdownTable(rs, "profile");
if (withProfile) console.log(`\nwith profile:\n${withProfile}`);

if (has("--detail")) {
  for (const r of rs) {
    for (const t of TYPES) {
      const d = r.types[t];
      if (!d.false.length && !d.missing.length) continue;
      console.log(`\n## ${r.stack} · ${r.mode} · ${t}`);
      for (const x of d.false) console.log(`  + ${x}   (false positive)`);
      for (const x of d.missing) console.log(`  - ${x}   (missing)`);
    }
    if (r.assertedNegatives.length) console.log(`\n## ${r.stack} · ${r.mode} · claimed relations that do not exist:\n${r.assertedNegatives.map((n) => `  ! ${n}`).join("\n")}`);
  }
}

if (has("--update")) {
  if (solo) {
    console.error("\n--update needs the whole bench (without --stack).");
    process.exit(2);
  }
  await writeBaseline(rs);
  console.log("\nbaseline updated: fixtures/bench/baseline.json");
  process.exit(0);
}

const base = await readBaseline();
if (!base) {
  console.error("\nno baseline yet: run `pnpm bench --update`.");
  process.exit(1);
}
const run = new Set(rs.map((r) => r.stack));
const filtered = solo ? { ...base, results: Object.fromEntries(Object.entries(base.results).filter(([k]) => run.has(k.slice(0, k.lastIndexOf(" · "))))) } : base;
const bad = regressions(filtered, rs);
const negatives = rs.flatMap((r) => r.assertedNegatives.map((n) => `${r.stack} · ${r.mode}: ${n}`));
if (negatives.length) console.log(`\nclaimed ${negatives.length} relation(s) the bench says do not exist (counted as false positives):\n${negatives.map((n) => `  ! ${n}`).join("\n")}`);
const best = improvements(filtered, rs);
if (bad.length) {
  console.error(`\nREGRESSION against the baseline:\n${bad.map((m) => `  ✗ ${m}`).join("\n")}`);
  process.exit(1);
}
if (best.length) console.log(`\nchanged against the baseline (run \`pnpm bench --update\` to keep it):\n${best.map((m) => `  ↑ ${m}`).join("\n")}`);
console.log("\nno regressions.");
