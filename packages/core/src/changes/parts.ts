import { cmp } from "../canonical.js";
import type { ChangeAnalysis, ChangeCase, ChangeFile, ChangeReach } from "./types.js";

/**
 * A change of a monorepo: git speaks of paths from the root of the clone, and each brain indexes one of its folders with
 * paths of its own. The change is split by folder before the analysis, and what each part says is joined after it, with the
 * paths of git again. A repo indexed from its root is one part with no prefix, and nothing changes for it.
 */

/** Each path goes to the deepest folder that contains it; the ones outside every folder are left out of the map. */
export function splitByPrefix(paths: Iterable<string>, prefixes: string[]): Map<string, string[]> {
  const deepest = [...new Set(prefixes)].sort((a, b) => b.length - a.length);
  const out = new Map<string, string[]>();
  for (const p of paths) {
    const x = deepest.find((d) => d === "" || p.startsWith(`${d}/`));
    if (x !== undefined) (out.get(x) ?? out.set(x, []).get(x)!).push(p);
  }
  return out;
}

export const withoutPrefix = (path: string, prefix: string) => (prefix && path.startsWith(`${prefix}/`) ? path.slice(prefix.length + 1) : path);
export const withPrefix = (path: string, prefix: string) => (prefix ? `${prefix}/${path}` : path);

/** The files of one folder, with paths from it. */
export function scopeFiles(files: ChangeFile[], paths: Set<string>, prefix: string): ChangeFile[] {
  return files.filter((f) => paths.has(f.path)).map((f) => ({ ...f, path: withoutPrefix(f.path, prefix), from: f.from === null ? null : withoutPrefix(f.from, prefix) }));
}

/** The sections of a unified diff whose file is in `paths`, with paths from `prefix`. Only headers are rewritten: never a line of code. */
export function scopeDiff(raw: string, paths: Set<string>, prefix: string): string {
  const out: string[] = [];
  let header: string[] = [], body = false, keep = false;
  const pathOf = (l: string | undefined, side: "a" | "b") => {
    const m = l === undefined ? null : new RegExp(`^(?:---|\\+\\+\\+) ${side}/(.+?)\\s*$`).exec(l);
    return m ? m[1]! : null;
  };
  const flush = () => {
    if (body || !header.length) return;
    const path = pathOf(header.find((l) => l.startsWith("+++ ")), "b") ?? pathOf(header.find((l) => l.startsWith("--- ")), "a");
    keep = path !== null && paths.has(path);
    if (keep) out.push(...header.map((l) => l.replace(/^((?:---|\+\+\+) [ab]\/)(.*)$/, (_, side: string, p: string) => side + withoutPrefix(p, prefix))));
  };
  // In a hunk every line starts with "+", "-", " " or "\": "diff --git" at the start of a line is always a new file.
  for (const l of raw.split("\n")) {
    if (l.startsWith("diff --git ")) { flush(); header = [l]; body = false; keep = false; continue; }
    if (!body && l.startsWith("@@ ")) { flush(); body = true; }
    if (!body) header.push(l);
    else if (keep) out.push(l);
  }
  flush();
  const text = out.join("\n");
  return text && !text.endsWith("\n") ? `${text}\n` : text;
}

type Part = Pick<ChangeAnalysis, "reach" | "cases" | "sustained" | "withoutCase" | "testFiles" | "notices">;
const LEVELS: ChangeReach["level"][] = ["low", "medium", "high"];
/** A test of another repo keeps its `repo-y:path`: it is not a path of this clone. */
const OF_REPO = /^(?:[\w.-]+\/)?repo-[\w.-]+:/;
const uniqueBy = <T>(xs: T[], key: (x: T) => string): T[] => [...new Map(xs.map((x) => [key(x), x])).values()];

function joinCase(a: ChangeCase, b: ChangeCase): ChangeCase {
  const all = Math.max(a.rules.length + a.unaffected, b.rules.length + b.unaffected);
  const rules = new Map(a.rules.map((r) => [r.id, r]));
  for (const r of b.rules) {
    const old = rules.get(r.id);
    // Each part only knows the results of its own tests: the one that has them wins.
    rules.set(r.id, !old ? r : { ...old, code: old.code.map((x, i) => (x.path === null && r.code[i] ? r.code[i]! : x)), how: old.how === "changed" ? "changed" : r.how, tests: old.tests.map((t, i) => (t.result === "not_run" && r.tests[i] && (r.tests[i]!.result !== "not_run" || !OF_REPO.test(r.tests[i]!.file)) ? r.tests[i]! : t)) });
  }
  return {
    ...a, how: a.how === "changed" ? "changed" : b.how, rules: [...rules.values()], unaffected: all - rules.size,
    files: [...new Set([...a.files, ...b.files])].sort(cmp),
    coverage: a.coverage && b.coverage ? { covered: a.coverage.covered + b.coverage.covered, total: a.coverage.total + b.coverage.total } : (a.coverage ?? b.coverage),
  };
}

const brainOf = (id: string) => (id.includes("/") ? id.slice(0, id.indexOf("/")) : "");
/**
 * The same use case written in several brains (the front's and the back's page of one feature): one case, with the rules of
 * all. It is the same one if its feature, its id and its name are. Two different rules with one id are both kept.
 */
export function joinTwins(cases: ChangeCase[]): ChangeCase[] {
  const groups = new Map<string, ChangeCase[]>();
  for (const c of cases) {
    const k = `${c.id.slice(c.id.indexOf("/") + 1)}\u0000${c.name ?? ""}`;
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(c);
  }
  return [...groups.values()].flatMap((g) => {
    if (g.length === 1 || new Set(g.map((c) => brainOf(c.id))).size !== g.length) return g;
    const [first, ...rest] = [...g].sort((a, b) => (a.how === b.how ? 0 : a.how === "changed" ? -1 : 1) || cmp(a.id, b.id)) as [ChangeCase, ...ChangeCase[]];
    // The files of a rule say the repo, not the brain: once joined, each one has to say it.
    const own = (c: ChangeCase) => c.rules.map((r) => ({ ...r, files: r.files.map((f) => (brainOf(c.id) ? `${brainOf(c.id)}/${f}` : f)) }));
    return [rest.reduce<ChangeCase>((a, b) => {
      const used = new Set(a.rules.map((r) => r.id));
      const more = own(b).map((r) => ({ ...r, id: used.has(r.id) ? `${brainOf(b.id)}/${r.id}` : r.id, source: { feature: b.feature.id, id: r.id } }));
      return {
        ...a, who: a.who ?? b.who, rules: [...a.rules, ...more], unaffected: a.unaffected + b.unaffected,
        files: [...new Set([...a.files, ...b.files])].sort(cmp),
        coverage: a.coverage && b.coverage ? { covered: a.coverage.covered + b.coverage.covered, total: a.coverage.total + b.coverage.total } : (a.coverage ?? b.coverage),
        twins: [...(a.twins ?? []), b.feature.id],
      };
    }, { ...first, rules: own(first) })];
  });
}

/** What each part of a change said, as one answer with the paths of the clone. */
export function joinParts(parts: Array<{ prefix: string; analysis: Part }>): Part {
  const own = parts.map(({ prefix, analysis: a }) => ({
    ...a,
    cases: a.cases.map((c) => ({ ...c, files: c.files.map((f) => withPrefix(f, prefix)), rules: c.rules.map((r) => ({ ...r, code: r.code.map((x) => (x.path === null ? x : { ...x, path: withPrefix(x.path, prefix) })), tests: r.tests.map((t) => (OF_REPO.test(t.file) ? t : { ...t, file: withPrefix(t.file, prefix) })) })) })),
    sustained: (a.sustained ?? []).map((c) => ({ ...c, files: c.files.map((f) => withPrefix(f, prefix)), rules: c.rules.map((r) => ({ ...r, code: r.code.map((x) => (x.path === null ? x : { ...x, path: withPrefix(x.path, prefix) })), tests: r.tests.map((t) => (OF_REPO.test(t.file) ? t : { ...t, file: withPrefix(t.file, prefix) })) })) })),
    withoutCase: a.withoutCase.map((x) => ({ ...x, path: withPrefix(x.path, prefix) })),
    testFiles: a.testFiles.map((x) => ({ ...x, path: withPrefix(x.path, prefix), covers: x.covers.map((c) => ({ ...c, path: withPrefix(c.path, prefix) })) })),
    notices: a.notices.map((n) => (prefix ? `${prefix}: ${n}` : n)),
  }));
  if (own.length === 1) return own[0]!;
  const cases = new Map<string, ChangeCase>();
  for (const c of own.flatMap((x) => x.cases)) cases.set(c.id, cases.has(c.id) ? joinCase(cases.get(c.id)!, c) : c);
  const missing = (c: ChangeCase) => c.rules.filter((r) => r.missing).length;
  const reaches = own.map((x) => x.reach);
  const list = <K extends "features" | "screens" | "endpoints">(k: K) => uniqueBy(reaches.flatMap((r) => r[k]), (x) => x.id);
  const tables = new Map<string, ChangeReach["tables"][number]>();
  for (const t of reaches.flatMap((r) => r.tables)) tables.set(t.id, { ...t, writes: t.writes || !!tables.get(t.id)?.writes });
  return {
    reach: {
      level: LEVELS[Math.max(0, ...reaches.map((r) => LEVELS.indexOf(r.level)))]!,
      reasons: [...new Set(reaches.flatMap((r) => r.reasons))],
      features: list("features"), screens: list("screens"), endpoints: list("endpoints"), tables: [...tables.values()],
      otherRepos: [...new Set(reaches.flatMap((r) => r.otherRepos))].sort(cmp),
    },
    // The same order as each part: what the change touches first, then what has more rules without a test.
    cases: joinTwins([...cases.values()]).sort((a, b) => (a.how === b.how ? 0 : a.how === "changed" ? -1 : 1) || missing(b) - missing(a) || cmp(a.name ?? "", b.name ?? "") || cmp(a.feature.name, b.feature.name) || cmp(a.id, b.id)),
    sustained: own.flatMap((x) => x.sustained ?? []),
    withoutCase: own.flatMap((x) => x.withoutCase).sort((a, b) => cmp(a.path, b.path)),
    testFiles: own.flatMap((x) => x.testFiles).sort((a, b) => cmp(a.path, b.path)),
    notices: [...new Set(own.flatMap((x) => x.notices))],
  };
}
