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
  how: "new" | "tests" | "rewritten" | "moved" | "removed";
  /** Tests it did not have. */
  tests: number;
}

export interface RuleShot {
  rules: Map<string, Omit<RuleChange, "how" | "tests"> & { tests: Set<string> }>;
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
      });
    }
  }
  return out;
}

export function ruleChanges(before: RuleShot, after: RuleShot): RuleChange[] {
  const out: RuleChange[] = [];
  const add = (r: Omit<RuleChange, "how" | "tests"> & { tests: Set<string> }, how: RuleChange["how"], tests: number) => out.push({ ...r, how, tests });
  for (const [k, now] of after.rules) {
    if (!before.read.has(now.brain)) continue;
    const old = before.rules.get(k), tests = [...now.tests].filter((t) => !old?.tests.has(t)).length;
    if (!old) add(now, "new", tests);
    else if (tests) add(now, "tests", tests);
    else if (old.text !== now.text) add(now, "rewritten", 0);
    else if (old.case?.id !== now.case?.id) add(now, "moved", 0);
  }
  for (const [k, old] of before.rules) if (after.read.has(old.brain) && !after.rules.has(k)) add(old, "removed", 0);
  const by = (r: RuleChange) => `${r.featureName}\u0000${r.case?.name ?? "\uffff"}\u0000${r.brain}\u0000${r.rule}`;
  return out.sort((a, b) => (by(a) < by(b) ? -1 : 1));
}
