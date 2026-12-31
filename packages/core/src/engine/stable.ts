import type { Context } from "./context.js";
import { drift, index } from "./code.js";
import { filesFidelity } from "./fidelity.js";
import { architecture, cycleAllowed, STABLE_ASKS, type StableAsk } from "./structure.js";

/**
 * The path to a stable project, for the agent and the terminal (dec. 408): the same steps, in the same order, as Home (dec. 407,
 * `viewer-path`). First what got worse since the baseline; then understand it, define what is right, protect what will move, fix it.
 */
const STEP: Record<StableAsk, "understand" | "define" | "protect" | "fix"> = {
  fidelity: "understand", drafts: "understand", define: "define", layers: "define", words: "define", unassigned: "define", near: "protect", specs: "protect",
  rule: "fix", cycle: "fix", index: "fix", contracts: "fix", habit: "fix",
};
/** The order inside the last step is Home's too: a broken rule goes before an index that closes a cycle. */
const ORDER: StableAsk[] = ["fidelity", "drafts", "define", "layers", "words", "unassigned", "near", "specs", "rule", "cycle", "contracts", "index", "habit"];
const WHAT: Record<StableAsk | "worse", { what: string; how: string }> = {
  worse: { what: "broken rules or import cycles that were not there when the baseline was taken", how: "`architecture`: the ones with `new`. Undo them before anything else" },
  fidelity: { what: "files the index did not fully understand", how: "`fidelity` says what each one is missing. Everything else is measured with what was understood" },
  drafts: { what: "drafts a person has to review", how: "a person reviews them in FlowBrain's Drafts screen" },
  define: { what: "rules the code already keeps and nobody wrote", how: "`architecture`, `proposed`: show them to the person, who decides which one is a rule" },
  layers: { what: "files whose layer nobody decided", how: "`architecture`, `undecidedLayer`: propose a layer for each group and ask the person" },
  words: { what: "words of the project proposed and not confirmed", how: "`architecture`, `concepts` with `proposed`: ask the person" },
  unassigned: { what: "files with no feature", how: "`unassigned` recommends one for each" },
  near: { what: "product rules without a test in the files that fixing the architecture would touch", how: "write those tests before moving that code; `rules` lists them" },
  specs: { what: "other product rules without a test", how: "`specs` lists them by feature" },
  rule: { what: "imports that break a rule of the project", how: "`architecture`, `violations` without `accepted`" },
  cycle: { what: "import cycles", how: "`architecture`, `cycles`: `cut` is one way to undo each" },
  contracts: { what: "calls and endpoints that do not match", how: "`drift`" },
  index: { what: "import cycles only an index file closes", how: "`architecture`, `cycles` with `onlyThrough`: import the file itself, or the person accepts them" },
  habit: { what: "dependencies against the project's own habit", how: "`architecture`, `suggested`: ask whether each is on purpose" },
};

export interface StableParams {
  /** What crosses to other brains, as `drift` and `fidelity` take it. */
  drift?: Parameters<typeof drift>[1];
  fidelity?: Parameters<typeof filesFidelity>[1];
  drafts?: number;
}

/** The rules without a test whose own files are among those that fixing would touch, and the rest. */
export function untestedNear(ctx: Context, moves: Set<string>) {
  const near: Array<{ feature: string; id: string; text: string; files: string[] }> = [];
  let rest = 0;
  for (const c of index(ctx).cards.values()) for (const s of c.specs ?? []) {
    if (s.tests.length || s.manual) continue;
    if (s.files.some((f) => moves.has(f.replace(/#.*$/, "")))) near.push({ feature: c.id, id: s.id, text: s.text, files: s.files });
    else rest++;
  }
  return { near, rest };
}

export function stablePath(ctx: Context, p: StableParams = {}) {
  const a = architecture(ctx), f = filesFidelity(ctx, p.fidelity ?? {}), d = drift(ctx, { ...p.drift, budget_tokens: null });
  const open = a.violations.filter((v) => v.accepted === undefined), at = (ev: string) => ev.replace(/#L\d+$/, "");
  const cycles = a.cycles.filter((c) => !c.onlyTypes && c.accepted === undefined && !cycleAllowed(ctx.architectureRules ?? { noCycles: [] }, c)), real = cycles.filter((c) => !c.onlyThrough);
  const moves = new Set([...open.flatMap((v) => [at(v.ev), v.to]), ...real.flatMap((c) => c.cut.flatMap((e) => [at(e.ev), e.to]))]);
  const { near, rest } = untestedNear(ctx, moves);
  const n: Partial<Record<StableAsk, number>> = {
    fidelity: f.files.filter((x) => x.score < 100).length, ...(p.drafts === undefined ? {} : { drafts: p.drafts }),
    define: a.proposed.length, layers: a.summary.undecidedLayer, words: (a.concepts ?? []).filter((c) => c.proposed).length, unassigned: f.unassigned.length,
    near: near.length, specs: rest, rule: open.length, cycle: real.length, index: cycles.length - real.length,
    contracts: d.callsWithoutEndpoint.length + d.endpointsWithoutDetectedCalls.length + (d.disputedAcrossBrains?.length ?? 0) + (d.mismatchedFields?.length ?? 0),
    habit: a.suggested.filter((s) => s.ev.some((e) => e.accepted === undefined)).length,
  };
  const asks = { ...STABLE_ASKS, ...ctx.architectureRules?.stable };
  const worse = (a.summary.newViolations ?? 0) + (a.summary.newCycles ?? 0);
  const left = [...(worse ? [{ ask: "worse" as const, step: "keep" as const, count: worse, ...WHAT.worse }] : []), ...ORDER.filter((k) => asks[k] && n[k]).map((k) => ({ ask: k, step: STEP[k], count: n[k]!, ...WHAT[k] }))];
  return {
    stable: !left.length,
    /** The first thing left: each one makes the next safer. */
    next: left[0] ?? null,
    then: left.slice(1),
    canWait: ORDER.filter((k) => !asks[k] && n[k]).map((k) => ({ ask: k, count: n[k]!, ...WHAT[k] })),
    ...(near.length && asks.near ? { rules: near } : {}),
    baseline: a.baseline ?? null,
    notices: [
      ...(p.drafts === undefined && asks.drafts ? ["the drafts a person has to review are not counted here"] : []),
      ...(a.baseline ? [] : ["no baseline: nothing stops the architecture from getting worse meanwhile (`flowbrain architecture --baseline` takes it; a person decides)"]),
    ],
  };
}
export type StableAnswer = ReturnType<typeof stablePath>;
