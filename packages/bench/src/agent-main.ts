#!/usr/bin/env node
/**
 * `pnpm bench:agent <suite.yaml>`: the same agent with and without FlowBrain (dec. 391). Without `--spend` it only says what
 * it would run: nothing is spent by accident.
 *
 *   --spend 5             run it, and start nothing more once that many dollars could be passed
 *   --arms without,full   which arms (also `tools`: the MCP server and hooks, without the rules block)
 *   --rounds 2            how many times each question; --only id,id  just those questions
 *   --model sonnet        --max-run 0.6  the most one run may cost   --out file.json  every run, with its answer
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { ARMS, prepare, readSuite, runOne, summary, UNFINISHED, type Arm, type Run } from "./agent.js";

const { values: v, positionals } = parseArgs({
  allowPositionals: true,
  options: { spend: { type: "string" }, arms: { type: "string", default: "without,full" }, rounds: { type: "string", default: "1" }, only: { type: "string" }, model: { type: "string", default: "sonnet" }, "max-run": { type: "string", default: "0.6" }, out: { type: "string" } },
});
const stop = (m: string): never => {
  console.error(m);
  process.exit(2);
};
const file = resolve(positionals[0] ?? stop("usage: pnpm bench:agent <suite.yaml> [--spend <dollars>]"));
if (process.env["CI"]) stop("the agent bench spends money: it does not run in CI");
const suite = await readSuite(file);
const arms = v.arms.split(",").map((a) => ((ARMS as readonly string[]).includes(a) ? (a as Arm) : stop(`unknown arm: ${a}`)));
const only = v.only?.split(",");
for (const id of only ?? []) if (!suite.questions.some((q) => q.id === id)) stop(`unknown question: ${id}`);
const questions = suite.questions.filter((q) => !only || only.includes(q.id));
const number = (name: string, s: string) => (Number(s) > 0 ? Number(s) : stop(`${name} must be a number above 0`));
const rounds = Math.ceil(number("--rounds", v.rounds)), maxUsd = number("--max-run", v["max-run"]);
// The order turns with each question, so no arm always goes first.
const jobs = Array.from({ length: rounds }, (_, r) => questions.flatMap((q, i) => arms.map((_a, k) => ({ q, arm: arms[(k + i + r) % arms.length]!, round: r + 1 })))).flat();
console.log(`${suite.name}: ${questions.length} questions × ${arms.length} arms (${arms.join(", ")}) × ${rounds} = ${jobs.length} runs with ${v.model}; at most $${(jobs.length * maxUsd).toFixed(2)}`);
if (v.spend === undefined) {
  console.log("nothing was run: add --spend <dollars> to run it with that cap");
  process.exit(0);
}
const cap = number("--spend", v.spend);
const p = await prepare(suite, file);
const runs: Run[] = [];
let spent = 0, left = 0;
try {
  for (const j of jobs) {
    // What a run may still cost counts before it starts: the cap is not passed, not even by the last one.
    if (spent + maxUsd > cap) {
      left++;
      continue;
    }
    const r = await runOne(j.q, j.arm, j.round, p, { model: v.model, maxUsd, command: process.env["FLOWBRAIN_AGENT"] ?? "claude" });
    runs.push(r);
    // One cut short does not say what it cost: it counts as the most it could have.
    spent += r.error === UNFINISHED ? maxUsd : r.costUsd;
    console.log(`${j.q.id} · ${j.arm}: ${r.error ? `BROKEN ${r.error.slice(0, 120)}` : `found ${r.found.length}/${r.found.length + r.missing.length}, wrong ${r.wrong.length}, graph ${r.graphCalls}, notices ${r.notices}, $${r.costUsd.toFixed(3)}, ${r.seconds.toFixed(0)} s`}`);
    if (v.out) {
      await mkdir(dirname(resolve(v.out)), { recursive: true });
      await writeFile(resolve(v.out), JSON.stringify({ suite: suite.name, model: r.model, runs }, null, 2) + "\n");
    }
  }
} finally {
  await p.clean();
}
console.log(`\n${summary(runs)}\n\nspent $${spent.toFixed(2)} (list price)${left ? `; ${left} runs NOT done: the cap of $${cap} was reached` : ""}`);
