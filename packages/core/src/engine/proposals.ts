import { cmp } from "../canonical.js";
import { layerByConvention, LAYERS, NO_LAYER, type Layer } from "../layers.js";

/**
 * What the code already does and nobody wrote down (dec. 406): rules a project could declare because its code keeps them today,
 * with how much shows it. They are proposals: only a person turns one into a rule, or says it is not one. The ones broken a few
 * times are not here but in `suggested`, since something has to be decided about those imports too.
 */
export interface ProposedRule {
  from?: Layer[];
  not?: Layer[];
  apart?: string;
  index?: true;
  except?: string[];
  /** The repo it is about: its code is what shows it. */
  repo: string;
  /** What shows it. `files` of the repo it would apply to; `others`: imports the other way round, or between modules. */
  shows: { files: number; others?: number; modules?: number };
}

export interface ProposalFacts {
  repo: string;
  /** Files of the repo (`repo:path`), without tests. */
  files: string[];
  layer: (file: string) => Layer;
  /** What each file really depends on; `through`: it came by an index. */
  deps: Array<{ from: string; to: string; through?: string; types?: true }>;
  isIndex: (file: string) => boolean;
  /** Does a rule the project declares already forbid going from this file to that one? `apart`: one that keeps modules apart; if not, one of `from` and `not`. */
  covered: (from: string, to: string, apart: boolean) => boolean;
}

/** Enough imports the other way round for a zero to mean something. */
const ENOUGH = 10;
/** A rule already says it if it covers most of what the proposal would forbid. */
const MOSTLY = 0.5;

/**
 * Only what would be a sensible rule: a layer not knowing those that use it (LAYERS goes from the screen to the data), or the
 * domain and the logic not knowing where data is kept. That today no route calls a service is chance, not a rule.
 */
const sensible = (from: Layer, to: Layer) => LAYERS.indexOf(to) < LAYERS.indexOf(from) || (to === "data" && (from === "domain" || from === "logic"));

const spread = <T>(xs: T[], n: number): T[] => (xs.length <= n ? xs : Array.from({ length: n }, (_, i) => xs[Math.floor((i * xs.length) / n)]!));

export function proposeRules(f: ProposalFacts): ProposedRule[] {
  const out: ProposedRule[] = [], path = (x: string) => x.slice(x.indexOf(":") + 1);
  // By a sample of both sides: the answer is a proportion, not a count shown to anyone.
  const said = (from: string[], to: string[]) => {
    const a = spread(from, 40), b = spread(to, 40);
    let yes = 0;
    for (const x of a) for (const y of b) if (f.covered(x, y, false)) yes++;
    return !a.length || !b.length || yes > a.length * b.length * MOSTLY;
  };

  // ---------- a layer that never leans on another that does lean on it ----------
  const inLayer = new Map<Layer, string[]>(), between = new Map<string, number>();
  for (const x of f.files) if (!f.isIndex(x)) (inLayer.get(f.layer(x)) ?? inLayer.set(f.layer(x), []).get(f.layer(x))!).push(x);
  for (const d of f.deps) if (!f.isIndex(d.from)) between.set(`${f.layer(d.from)} ${f.layer(d.to)}`, (between.get(`${f.layer(d.from)} ${f.layer(d.to)}`) ?? 0) + 1);
  for (const from of LAYERS) {
    if (from === NO_LAYER || (inLayer.get(from)?.length ?? 0) < 3) continue;
    const not = LAYERS.filter((to) => to !== NO_LAYER && to !== from && sensible(from, to) && !between.get(`${from} ${to}`) && (between.get(`${to} ${from}`) ?? 0) >= ENOUGH && !said(inLayer.get(from)!, inLayer.get(to) ?? []));
    if (not.length) out.push({ from: [from], not, repo: f.repo, shows: { files: f.files.filter((x) => f.layer(x) === from).length, others: not.reduce((n, to) => n + between.get(`${to} ${from}`)!, 0) } });
  }

  // ---------- sibling folders that only use each other through their index ----------
  const parents = new Map<string, Map<string, number>>();
  for (const x of f.files) {
    const parts = path(x).split("/");
    for (let i = 0; i < parts.length - 1; i++) {
      const p = parts.slice(0, i).join("/"), m = parents.get(p) ?? parents.set(p, new Map()).get(p)!;
      m.set(parts[i]!, (m.get(parts[i]!) ?? 0) + 1);
    }
  }
  const found: string[] = [];
  for (const [parent, all] of [...parents].sort(([a], [b]) => a.length - b.length || cmp(a, b))) {
    const names = [...all].filter(([, n]) => n >= 3).map(([n]) => n);
    // Inside modules already proposed, the same rule again would only be noise. If one folder has almost everything, the modules are deeper.
    if (names.length < 3 || Math.max(...all.values()) > 0.6 * [...all.values()].reduce((a, b) => a + b, 0) || found.some((p) => p === "" || parent.startsWith(`${p}/`))) continue;
    // Components, hooks and pages are parts of a module, not modules.
    if (names.filter((n) => layerByConvention(`${n}/x`) !== NO_LAYER).length * 2 >= names.length) continue;
    const inside = parent ? `${parent}/` : "", moduleOf = (x: string) => {
      const p = path(x);
      if (!p.startsWith(inside)) return null;
      const rest = p.slice(inside.length), i = rest.indexOf("/");
      return i > 0 ? rest.slice(0, i) : null;
    };
    const crossing = f.deps.filter((d) => { const a = moduleOf(d.from), b = moduleOf(d.to); return a !== null && b !== null && a !== b; });
    if (crossing.length < ENOUGH) continue;
    const direct = crossing.filter((d) => !d.through && !f.isIndex(d.to));
    // What everybody uses directly is shared on purpose: it stays out of the rule.
    const users = new Map<string, Set<string>>();
    for (const d of direct) (users.get(moduleOf(d.to)!) ?? users.set(moduleOf(d.to)!, new Set()).get(moduleOf(d.to)!)!).add(moduleOf(d.from)!);
    const shared = [...users].filter(([, by]) => by.size >= 3 && by.size * 2 >= names.length).map(([m]) => m).sort(cmp);
    const left = crossing.filter((d) => !shared.includes(moduleOf(d.from)!) && !shared.includes(moduleOf(d.to)!));
    if (left.length < ENOUGH || left.some((d) => direct.includes(d)) || names.filter((n) => !shared.includes(n)).length < 3) continue;
    const mine = f.files.filter((x) => { const m = moduleOf(x); return m !== null && !shared.includes(m); });
    const sample = spread(left, 40);
    if (sample.filter((d) => f.covered(d.from, `${f.repo}:${inside}${moduleOf(d.to)}/x`, true)).length > sample.length * MOSTLY) continue;
    found.push(parent);
    out.push({ apart: `${inside}{name}/**`, index: true, ...(shared.length ? { except: shared.map((m) => `${inside}${m}/**`) } : {}), repo: f.repo, shows: { files: mine.length, others: left.length, modules: new Set(mine.map(moduleOf)).size } });
  }

  return out;
}
