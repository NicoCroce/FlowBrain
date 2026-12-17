import { cmp } from "@flowbrain/core";
import { dependenciesByFolder } from "../effects.js";
import type { Extraction, SourceRepo } from "../types.js";
import type { ProfileLayers, RuleReport } from "./apply.js";
import type { Profile } from "./format.js";
import type { TestsReport } from "./tests.js";

/**
 * Did the profile go stale? (dec. 287). It is checked on every run, without a model, with what the profile says about
 * its study and with what happened when applying it: rules that stopped matching, code files neither the base nor any
 * rule covers, manifest dependencies the profile does not cover and a drop in coverage. The profile is never
 * regenerated on its own: it says which part has to be studied again.
 */

/** Code files, in any language (those someone would have to read to understand the system). */
export const IS_CODE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|vue|svelte|astro|py|go|java|kt|kts|scala|groovy|cs|fs|vb|rb|php|swift|dart|rs|ex|exs|erl|clj|c|cc|cpp|h|hpp|m|mm|lua|pl|r|jl|elm|hs|ml)$/i;

export interface ProfileCoverage {
  /** Code files of the repo (without tests). */
  files: number;
  /** Those read by a parser or the base, or named by a profile rule. */
  covered: number;
  fraction: number;
  /** Those nobody covers, in full. */
  uncovered: string[];
}

export interface Validity {
  active: boolean;
  /** Why not (phrases, in English like the rest of the notices). */
  reasons: string[];
  /** Which part of the repo has to be studied again and why. */
  restudy: Array<{ part: string; because: string }>;
  rulesWithoutMatches: string[];
  rulesThatDropped: Array<{ id: string; before: number; now: number }>;
  newDependencies: string[];
}

export function repoCoverage(repo: SourceRepo, x: Extraction, rules: RuleReport[], layers: ProfileLayers, isTest: (r: string) => boolean): ProfileCoverage {
  const code = repo.files.filter((a) => IS_CODE.test(a) && !a.endsWith(".d.ts") && !isTest(a));
  // A file that a parser or the base read is covered even if it declares no symbols (a file-level `main`).
  const read = new Set(x.files.map((a) => a.path));
  const named = new Set<string>([...Object.keys(layers.files), ...Object.keys(layers.symbols).map((k) => k.slice(0, k.indexOf("#")))]);
  for (const r of rules) for (const e of r.evidence) named.add(e.replace(/#L\d+$/, ""));
  const withoutCover = code.filter((a) => !read.has(a) && !named.has(a)).sort(cmp);
  return { files: code.length, covered: code.length - withoutCover.length, fraction: code.length ? Math.round(((code.length - withoutCover.length) / code.length) * 1000) / 1000 : 1, uncovered: withoutCover };
}

/** All dependencies of the repo's manifests, in lowercase. */
export const repoDependencies = (repo: SourceRepo) => [...new Set([...dependenciesByFolder(repo).values()].flatMap((s) => [...s]))].sort(cmp);

/** Groups files by folder (the two-level one), to say what to study without listing one by one in the reason. */
function folders(files: string[]): Array<[string, number]> {
  const m = new Map<string, number>();
  for (const a of files) {
    // The folder of up to two levels (`src/api`): it groups, it does not trim (each file counts).
    const d = a.split("/");
    const p = d.length > 2 ? `${d[0]}/${d[1]}` : d.length === 2 ? d[0]! : ".";
    m.set(p, (m.get(p) ?? 0) + 1);
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1] || cmp(a[0], b[0]));
}

export function profileValidity(profile: Profile, rules: RuleReport[], coverage: ProfileCoverage, deps: string[], prior: Array<{ id: string; matches: number }> | null, tests?: TestsReport): Validity {
  const own = rules.filter((r) => r.origin === "profile");
  const reasons: string[] = [];
  const restudy: Validity["restudy"] = [];
  const withoutMatches = own.filter((r) => r.status === "no_matches").map((r) => r.id);
  for (const id of withoutMatches) restudy.push({ part: `rule ${id}`, because: "it matches nothing in the code" });
  const previous = new Map((prior ?? []).map((r) => [r.id, r.matches]));
  const dropped = own.flatMap((r) => {
    const before = previous.get(r.id);
    // It dropped if it now matches less than half of the previous run (or nothing).
    return before !== undefined && before > 0 && r.matches < before / 2 ? [{ id: r.id, before, now: r.matches }] : [];
  });
  for (const c of dropped) if (!withoutMatches.includes(c.id)) restudy.push({ part: `rule ${c.id}`, because: `it matched ${c.before} places in the previous run and now ${c.now}` });
  if (withoutMatches.length) reasons.push(`${withoutMatches.length} profile rules match nothing: ${withoutMatches.join(", ")}`);
  if (dropped.length) reasons.push(`${dropped.length} profile rules match far less than in the previous run: ${dropped.map((c) => `${c.id} ${c.before}→${c.now}`).join(", ")}`);
  const known = profile.study?.dependencies?.map((d) => d.toLowerCase());
  const fresh = known ? deps.filter((d) => !known.includes(d)) : [];
  if (fresh.length) {
    reasons.push(`${fresh.length} dependencies in the manifests that the profile does not consider: ${fresh.join(", ")}`);
    restudy.push({ part: `dependencies ${fresh.join(", ")}`, because: "they are new since the profile was written: they may bring endpoints, queues, data access or guards the rules don't know" });
  }
  if (!known) reasons.push("the profile does not say which dependencies it considers (`study.dependencies`): new ones can't be detected");
  for (const e of tests?.engines ?? []) if (e.outdated) {
    reasons.push(`how its tests run (${e.id}) no longer matches the repo: ${e.outdated}`);
    restudy.push({ part: `tests ${e.id}`, because: e.outdated });
  }
  const before = profile.study?.coverage;
  if (before !== undefined && coverage.fraction < before - 0.05) {
    reasons.push(`coverage fell from ${Math.round(before * 100)}% to ${Math.round(coverage.fraction * 100)}% of the code files`);
  }
  if (coverage.uncovered.length && (before === undefined || coverage.fraction < before - 0.05 || (profile.study?.files !== undefined && coverage.files > profile.study.files))) {
    for (const [c, n] of folders(coverage.uncovered)) restudy.push({ part: `folder ${c}`, because: `${n} code files no parser and no rule covers` });
  }
  return { active: reasons.length === 0 || (reasons.length === 1 && !known), reasons, restudy, rulesWithoutMatches: withoutMatches, rulesThatDropped: dropped, newDependencies: fresh };
}
