import { loadContext, type Registry } from "@flowbrain/core";

/**
 * What an agent run left different in the rules: compared before and after it worked, not taken from what the agent says.
 * It is what the panel shows when it ends, and what tells whether there are tests nobody has run yet.
 */
export interface RuleChange {
  brain: string;
  feature: string;
  featureName: string;
  rule: string;
  text: string;
  /** The use case it belongs to, if it is in one. */
  case?: { id: string; name: string };
  /** The most important thing that happened to it: it is new, it gained tests, it says something else, it changed use case. */
  how: "new" | "tests" | "rewritten" | "moved" | "removed" | "breaks";
  /** Tests it did not have. */
  tests: number;
  /** It had no test before: it is one less without. */
  first?: true;
  /** Ways to break it that it did not have, to check that its tests notice. */
  breaks?: number;
}

export interface RuleShot {
  rules: Map<string, Omit<RuleChange, "how" | "tests" | "breaks"> & { tests: Set<string>; breaks: Set<string> }>;
  /** The brains that could be read: one that cannot says nothing of its rules. */
  read: Set<string>;
}

/** The rules of these brains as their compiled pages have them now. */
export async function rulesNow(registry: Registry): Promise<RuleShot> {
  const out: RuleShot = { rules: new Map(), read: new Set() };
  for (const b of registry.brains) {
    const ctx = await loadContext(b.root).catch(() => null);
    if (!ctx?.code) continue;
    out.read.add(b.name);
    for (const f of ctx.code.cards.values()) for (const s of f.specs) {
      const c = f.cases?.find((x) => x.specs.includes(s.id));
      out.rules.set(`${b.name}/${f.id}|${s.id}`, {
        brain: b.name, feature: f.id, featureName: ctx.node.get(f.id)?.name ?? f.id, rule: s.id, text: s.text, ...(c ? { case: { id: c.id, name: c.name } } : {}),
        tests: new Set(s.tests.map((t) => `${t.file}::${t.case ?? ""}`)),
        breaks: new Set((s.breaks ?? []).map((b) => JSON.stringify([b.file, b.find, b.replace]))),
      });
    }
  }
  return out;
}

export function ruleChanges(before: RuleShot, after: RuleShot): RuleChange[] {
  const out: RuleChange[] = [];
  const add = ({ breaks: _, ...r }: Omit<RuleChange, "how" | "tests" | "breaks"> & { tests: Set<string>; breaks: Set<string> }, how: RuleChange["how"], tests: number, breaks = 0, first = false) => out.push({ ...r, how, tests, ...(first ? { first: true as const } : {}), ...(breaks ? { breaks } : {}) });
  for (const [k, now] of after.rules) {
    if (!before.read.has(now.brain)) continue;
    const old = before.rules.get(k), tests = [...now.tests].filter((t) => !old?.tests.has(t)).length, breaks = [...now.breaks].filter((b) => !old?.breaks.has(b)).length;
    if (!old) add(now, "new", tests, breaks);
    else if (tests) add(now, "tests", tests, breaks, !old.tests.size);
    else if (old.text !== now.text) add(now, "rewritten", 0, breaks);
    else if (old.case?.id !== now.case?.id) add(now, "moved", 0, breaks);
    else if (breaks) add(now, "breaks", 0, breaks);
  }
  for (const [k, old] of before.rules) if (after.read.has(old.brain) && !after.rules.has(k)) add(old, "removed", 0);
  const by = (r: RuleChange) => `${r.featureName}\u0000${r.case?.name ?? "\uffff"}\u0000${r.brain}\u0000${r.rule}`;
  return out.sort((a, b) => (by(a) < by(b) ? -1 : 1));
}
