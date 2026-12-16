import { cmp } from "../canonical.js";
import { ascendFrom, risk, touchedSymbols, type CodeIndex } from "../engine/code.js";
import type { Context } from "../engine/context.js";
import { QueryError } from "../engine/tools.js";
import { IS_TEST, lineSymbol, type CardSpec } from "../features.js";
import { isWithin } from "../schema.js";
import { alteredRule, goneRules, runsOfCase, type PageRules, type Run } from "./altered.js";
import type { ChangeAnalysis, ChangeCase, ChangeFile, ChangeReach, ChangeRule, CoverageState } from "./types.js";

/** What a test runner said, by file (path relative to the repo). */
export interface TestResults {
  byFile: Map<string, Array<{ name: string; result: "passed" | "failed" | "skipped"; error?: string }>>;
}

// ------------------------------------------------------------------ diff

interface ParsedDiff {
  /** New (right side) numbers of the lines the change adds or modifies. */
  added: Map<string, Set<number>>;
  /** Where blocks that only delete were: the line before the deletion. */
  points: Map<string, number[]>;
  /** Text of the deleted lines: what is also there was moved or touched up, not written now. */
  removed: Map<string, string[]>;
  /** The same lines, joined as the diff brings them. */
  runs: Map<string, Run[]>;
}

/**
 * Reads a unified diff by hunk counts, not by the first characters of a line: an added line whose text starts with `++ `
 * looks like a `+++` header, and only the counts of the `@@` header tell them apart.
 */
function parseDiff(raw: string): ParsedDiff {
  const added = new Map<string, Set<number>>(), points = new Map<string, number[]>(), removed = new Map<string, string[]>(), runs = new Map<string, Run[]>();
  let path: string | null = null, oldLeft = 0, newLeft = 0, line = 0, run: Run | null = null;
  const inRun = (p: string): Run => {
    if (!run) (runs.get(p) ?? runs.set(p, []).get(p)!).push((run = { at: line, added: [], removed: [] }));
    return run;
  };
  for (const l of raw.split("\n")) {
    if (oldLeft > 0 || newLeft > 0) {
      const c = l[0];
      if (c === "+") {
        if (path) { (added.get(path) ?? added.set(path, new Set()).get(path)!).add(line); inRun(path).added.push(l.slice(1)); }
        line++; newLeft--;
        continue;
      }
      if (c === "-") {
        if (path) {
          (points.get(path) ?? points.set(path, []).get(path)!).push(Math.max(1, line - 1));
          (removed.get(path) ?? removed.set(path, []).get(path)!).push(l.slice(1));
          inRun(path).removed.push(l.slice(1));
        }
        oldLeft--;
        continue;
      }
      if (c === " " || l === "") { run = null; line++; newLeft--; oldLeft--; continue; }
      if (c === "\\") continue;
      oldLeft = newLeft = 0; // the hunk ended earlier than its header said: read the line as a header
    }
    const h = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(l);
    if (h) {
      oldLeft = h[1] === undefined ? 1 : Number(h[1]);
      line = Number(h[2]);
      newLeft = h[3] === undefined ? 1 : Number(h[3]);
      run = null;
      // With nothing on the new side, the number is the line before: the hunk is after it.
      if (newLeft === 0) line++;
      continue;
    }
    const b = /^\+\+\+ (?:b\/)?(.+?)\s*$/.exec(l);
    if (b) path = b[1] === "/dev/null" ? null : b[1]!;
  }
  return { added, points, removed, runs };
}

/** New or modified lines (new side) by path. A block that only deletes adds none. */
export function changedLines(rawDiff: string): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>();
  for (const [p, s] of parseDiff(rawDiff).added) if (s.size) out.set(p, s);
  return out;
}

const span = (s: { line: number; end?: number | undefined }) => (s.end ?? s.line) - s.line;

function symbolsOf(ix: CodeIndex, repo: string, d: ParsedDiff): Map<string, { path: string; lines: Set<number> }> {
  const out = new Map<string, { path: string; lines: Set<number> }>();
  for (const path of [...new Set([...d.added.keys(), ...d.points.keys()])].sort(cmp)) {
    const file = ix.structure.get(`${repo}:${path}`);
    if (!file) continue;
    const added = [...(d.added.get(path) ?? [])].sort((a, b) => a - b);
    // Exact lines, not the hunk with its context: a neighbour the change does not touch is not touched.
    const ranges: Array<[number, number]> = [];
    for (const n of added) {
      const last = ranges[ranges.length - 1];
      if (last && last[1] + 1 === n) last[1] = n;
      else ranges.push([n, n]);
    }
    for (const p of d.points.get(path) ?? []) ranges.push([p, p]);
    const touched = touchedSymbols(file.symbols, ranges);
    const mine = new Map(touched.map((s) => [s, new Set<number>()]));
    for (const n of added) {
      // A line belongs to the smallest touched symbol that contains it (a method, not its class).
      const inside = touched.filter((s) => s.line <= n && n <= (s.end ?? s.line));
      if (!inside.length) continue;
      const best = inside.reduce((a, b) => (span(b) < span(a) || (span(b) === span(a) && b.line > a.line) ? b : a));
      mine.get(best)!.add(n);
    }
    for (const [s, lines] of mine) out.set(`${repo}:${path}#${s.name}`, { path, lines });
  }
  return out;
}

/** Symbols the diff touches, by `repo:path#Symbol`, with the changed lines that fall in each one. */
export function changedSymbols(ctx: Context, repo: string, rawDiff: string): Map<string, { path: string; lines: Set<number> }> {
  return ctx.code ? symbolsOf(ctx.code, repo, parseDiff(rawDiff)) : new Map();
}

// ------------------------------------------------------------------ analysis

const norm = (s: string) => s.replace(/›/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
const fileOf = (k: string) => k.slice(0, k.lastIndexOf("#"));

interface Cite {
  file: string;
  line: number | null;
  key: string | null;
}

type Result = "passed" | "failed" | "skipped" | "not_run";

export function analyzeChange(input: {
  ctx: Context;
  repo: string;
  brain: string;
  rawDiff: string;
  files: ChangeFile[];
  coverage: Pick<CoverageState, "lines" | "files"> | null;
  results: TestResults | null;
  /** The rules of this brain's pages before the change and with it. `null`: its pages are not in the repository. */
  pages?: PageRules | null;
}): Pick<ChangeAnalysis, "reach" | "cases" | "gone" | "withoutCase" | "testFiles" | "notices"> {
  const { ctx, repo, brain, rawDiff, files, coverage, results } = input, pages = input.pages ?? null;
  const pre = (id: string) => `${brain}/${id}`;
  const name = (id: string) => ctx.node.get(id)?.name ?? id;
  const notices: string[] = [];
  const note = (m: string) => { if (!notices.includes(m)) notices.push(m); };
  const isTest = (f: ChangeFile) => f.test || IS_TEST.test(f.path);
  const testFiles = files.filter(isTest).map((f) => ({ path: f.path, status: f.status, cases: [...(ctx.code?.structure.get(`${repo}:${f.path}`)?.cases ?? []).map((c) => c.name)] }));
  const ix = ctx.code;
  let reach: ChangeReach = { level: "low", reasons: [], features: [], screens: [], endpoints: [], tables: [], otherRepos: [] };
  if (!ix) {
    note("there is no code index (run `flowbrain index` and `flowbrain compile`): the use cases, rules and reach of this change could not be measured");
    return { reach, cases: [], withoutCase: [], testFiles, notices };
  }

  // ---- reach (the same answer as `risk`)
  try {
    const r = risk(ctx, { diff: rawDiff, repo, budget_tokens: null });
    reach = {
      level: r.level as ChangeReach["level"],
      reasons: [...r.reasons],
      features: r.features.map((id) => ({ id: pre(id), name: name(id) })),
      screens: r.screens.map((id) => ({ id: pre(id), name: name(id) })),
      endpoints: r.endpoints.map((id) => ({ id: pre(id), name: name(id) })),
      // `risk` words each table as `<verbs> <table id>`: the id is what follows the last space.
      tables: r.tables.map((t) => {
        const i = t.lastIndexOf(" "), id = t.slice(i + 1);
        return { id: pre(id), name: name(id), writes: t.slice(0, i).split(" y ").includes("writes_to") };
      }),
      otherRepos: r.otherRepos.map(pre),
    };
    for (const n of r.notices) note(n);
  } catch (e) {
    if (!(e instanceof QueryError)) throw e;
    note(`the reach of the change could not be measured: ${e.message}`);
  }

  // ---- touched symbols and what they reach
  const parsed = parseDiff(rawDiff);
  const testPaths = new Set(files.filter(isTest).map((f) => f.path));
  const changedPaths = new Set(files.map((f) => f.path));
  const newPaths = new Set(files.filter((f) => f.status === "added").map((f) => f.path));
  const deleted = new Set(files.filter((f) => f.status === "deleted").map((f) => f.path));
  const touched = new Map([...symbolsOf(ix, repo, parsed)].filter(([, s]) => !testPaths.has(s.path) && !IS_TEST.test(s.path)));
  const own = `${repo}:`;
  const reachOf = new Map<string, Set<string>>();
  const reachedAll = new Set<string>();
  for (const k of touched.keys()) {
    const { seen } = ascendFrom(ix, [k]);
    reachOf.set(k, seen);
    for (const s of seen) reachedAll.add(s);
  }
  const reachedFiles = new Set([...reachedAll].map(fileOf));
  const reachFilesOf = new Map([...reachOf].map(([k, s]) => [k, new Set([...s].map(fileOf))]));

  // ---- rules affected
  const citesOf = (spec: CardSpec): Cite[] =>
    spec.files.map((ref) => {
      const i = ref.indexOf("#");
      const file = i < 0 ? ref : ref.slice(0, i), frag = i < 0 ? "" : ref.slice(i + 1);
      const m = /^L?(\d+)$/.exec(frag);
      const line = m ? Number(m[1]) : null;
      const s = ix.structure.get(file);
      let key: string | null = null;
      if (s && line !== null) { const sym = lineSymbol(s, line); if (sym) key = `${file}#${sym.name}`; }
      else if (s && frag && s.symbols.some((x) => x.name === frag)) key = `${file}#${frag}`;
      return { file, line, key };
    });
  const relOf = (file: string) => (file.startsWith(own) ? file.slice(own.length) : null);

  const caseOf = (t: CardSpec["tests"][number]) => (t.case === undefined ? undefined : ix.structure.get(t.file)?.cases?.find((x) => x.name === t.case && (t.line === undefined || x.line === t.line)));
  /** What the change does inside a test; in its whole file, if the rule cites it whole or the index does not know where it is. */
  const testRuns = (t: CardSpec["tests"][number]): Run[] => {
    const runs = parsed.runs.get(relOf(t.file) ?? "") ?? [], c = caseOf(t);
    if (!c) return runs;
    return runsOfCase(runs, c.line, Math.min(...(ix.structure.get(t.file)?.cases ?? []).filter((x) => x.line > c.line).map((x) => x.line)));
  };

  /**
   * The change edits this test: the lines of its case, up to where the next one starts. Another case of the same file says
   * nothing about the rule. The whole file, if the rule cites it whole or the index does not know where the case is.
   */
  const testChange = (t: CardSpec["tests"][number]): "added" | "edited" | null => {
    const rel = relOf(t.file);
    if (rel === null || !changedPaths.has(rel) || deleted.has(rel)) return null;
    const c = caseOf(t);
    if (!c) return newPaths.has(rel) ? "added" : "edited";
    // Its name is in a line the change adds and in none it deletes: it did not exist.
    if (parsed.added.get(rel)?.has(c.line) && !parsed.removed.get(rel)?.some((l) => l.includes(c.name))) return "added";
    return testRuns(t).length ? "edited" : null;
  };
  /** The change deletes this test: its file, or its name is only in lines it takes out. */
  const testDeleted = (t: CardSpec["tests"][number]): boolean => {
    const rel = relOf(t.file);
    if (rel === null) return false;
    return deleted.has(rel) || (t.case !== undefined && !caseOf(t) && !!parsed.removed.get(rel)?.some((l) => l.includes(t.case!)));
  };
  const affect = (card: string, spec: CardSpec, cites: Cite[]): "changed" | "reached" | null => {
    let how: "changed" | "reached" | null = null;
    // Its words change, or what holds it goes away.
    const was = pages?.before.get(`${card}|${spec.id}`), is = pages?.after.get(`${card}|${spec.id}`);
    if (was !== undefined && is !== undefined && was.replace(/\s+/g, " ").trim() !== is.replace(/\s+/g, " ").trim()) return "changed";
    if (cites.some((c) => deleted.has(relOf(c.file) ?? "")) || spec.tests.some(testDeleted)) return "changed";
    for (const c of cites) {
      const rel = relOf(c.file);
      if (
        (c.key && touched.has(c.key)) ||
        (c.line !== null && rel !== null && parsed.added.get(rel)?.has(c.line)) ||
        (c.line === null && !c.key && rel !== null && changedPaths.has(rel))
      ) return "changed";
      if ((c.key && reachedAll.has(c.key)) || (c.line === null && !c.key && reachedFiles.has(c.file))) how = "reached";
    }
    // The test that verifies it is edited by the change: the rule is changing, wherever its code is.
    if (spec.tests.some((t) => testChange(t) !== null)) return "changed";
    return how;
  };

  // ---- tests of a rule
  let withoutResult = 0;
  const lookup = (rel: string | null, caseName: string, group: string | undefined): { result: Result; error?: string } => {
    const list = rel === null ? undefined : results?.byFile.get(rel);
    if (!list) return { result: "not_run" };
    // Runners give the full name (`describe name`) and the page may cite the bare case name or `group › name`.
    const wanted = [norm(caseName), ...(group ? [norm(`${group} ${caseName}`)] : [])];
    const exact = list.find((r) => wanted.includes(norm(r.name)));
    const found = exact ?? list.find((r) => wanted.some((w) => norm(r.name).endsWith(` ${w}`)));
    if (!found) { withoutResult++; return { result: "not_run" }; }
    return { result: found.result, ...(found.error ? { error: found.error } : {}) };
  };
  const codeOf = (cites: Cite[]): ChangeRule["code"] =>
    cites.map((c) => {
      const symbols = ix.structure.get(c.file)?.symbols ?? [];
      const named = c.key ? symbols.filter((s) => `${c.file}#${s.name}` === c.key) : [];
      // A schema or a constant is no function: the smallest thing that holds the line.
      const holds = named.length ? named : symbols.filter((s) => c.line !== null && s.line <= c.line && c.line <= (s.end ?? s.line));
      const s = holds.length ? holds.reduce((a, b) => (span(b) < span(a) ? b : a)) : null;
      return { file: c.file, path: relOf(c.file), line: c.line ?? s?.line ?? null, from: s?.line ?? null, to: s?.end ?? null };
    });
  const testRows = (spec: CardSpec): ChangeRule["tests"] => {
    const rows: ChangeRule["tests"] = [];
    const whole = new Set<string>();
    for (const t of spec.tests) {
      const rel = relOf(t.file);
      const shown = rel ?? t.file;
      const change = testChange(t);
      if (t.case !== undefined) {
        const at = ix.structure.get(t.file)?.cases?.find((c) => c.name === t.case && (t.line === undefined || c.line === t.line));
        rows.push({ file: shown, ref: t.file, line: at?.line ?? null, name: t.case, ...lookup(rel, t.case, at?.group), change });
      } else if (!whole.has(t.file)) {
        whole.add(t.file);
        const list = (rel !== null && results?.byFile.get(rel)) || [];
        const failed = list.find((r) => r.result === "failed");
        const result: Result = !list.length ? "not_run" : failed ? "failed" : list.every((r) => r.result === "skipped") ? "skipped" : "passed";
        rows.push({ file: shown, ref: t.file, line: null, name: null, result, change, ...(failed?.error ? { error: failed.error } : {}) });
      }
    }
    return rows;
  };

  // ---- cases
  interface Built { rule: ChangeRule; cites: Cite[] }
  const cases: Array<ChangeCase & { _symbols: Set<string>; _paths: Set<string> }> = [];
  const broken: string[] = [];
  const toCase = (id: string, caseName: string | null, who: string | null, card: { id: string }, built: Built[], unaffected: number) => {
    // Which touched symbols belong to the case: the ones its rules cite and the ones that reach what they cite.
    const keys = new Set(built.flatMap((b) => b.cites.flatMap((c) => (c.key ? [c.key] : []))));
    const wholeFiles = new Set(built.flatMap((b) => b.cites.filter((c) => c.line === null && !c.key).map((c) => c.file)));
    const symbols = new Set<string>(), paths = new Set<string>();
    for (const [k, s] of touched) {
      const r = reachOf.get(k)!, rf = reachFilesOf.get(k)!;
      if (keys.has(k) || wholeFiles.has(fileOf(k)) || [...keys].some((x) => r.has(x)) || [...wholeFiles].some((f) => rf.has(f))) { symbols.add(k); paths.add(s.path); }
    }
    for (const b of built) for (const c of b.cites) {
      const rel = relOf(c.file);
      if (rel !== null && changedPaths.has(rel) && !isTestPath(rel) && (c.line === null || parsed.added.get(rel)?.has(c.line))) paths.add(rel);
    }
    let cov: ChangeCase["coverage"] = null;
    if (coverage) {
      const sum = { covered: 0, total: 0 };
      for (const k of symbols) {
        const s = touched.get(k)!;
        for (const l of s.lines) {
          const v = coverage.lines[s.path]?.[l];
          if (v === undefined) continue;
          sum.total++;
          if (v === "covered") sum.covered++;
        }
      }
      if (sum.total) cov = sum;
    }
    const rules = built.map((b) => b.rule);
    cases.push({
      id: pre(id), name: caseName, who, feature: { id: pre(card.id), name: name(card.id) },
      how: rules.some((r) => r.how === "changed") ? "changed" : "reached",
      rules, unaffected, files: [...paths].sort(cmp), coverage: cov, _symbols: symbols, _paths: paths,
    });
  };
  const isTestPath = (p: string) => testPaths.has(p) || IS_TEST.test(p);

  for (const card of ix.cards.values()) {
    if (!card.specs.length) continue;
    const built = new Map<string, Built>();
    for (const spec of card.specs) {
      const cites = citesOf(spec);
      const how = affect(card.id, spec, cites);
      if (!how) continue;
      if (spec.broken.length) broken.push(`${card.id}/${spec.id}`);
      const code = codeOf(cites), tests = testRows(spec);
      const altered = alteredRule({ key: `${card.id}|${spec.id}`, text: spec.text },
        code.map((c) => {
          const state = c.path === null ? "elsewhere" : !changedPaths.has(c.path) ? "same" : newPaths.has(c.path) ? "added" : deleted.has(c.path) ? "deleted" : "modified";
          return { state, line: c.line, from: c.from, to: c.to, runs: (c.path !== null && parsed.runs.get(c.path)) || [] };
        }),
        spec.tests.map((t) => {
          const gone = testDeleted(t), change = testChange(t);
          const row = tests.find((x) => x.ref === t.file && (t.case === undefined ? x.name === null : x.name === t.case));
          return { change, result: row?.result ?? "not_run", deleted: gone, elsewhere: relOf(t.file) === null, runs: change === "edited" || gone ? testRuns(t) : [] };
        }), pages);
      built.set(spec.id, {
        cites,
        rule: {
          id: spec.id, text: spec.text, type: spec.type, how, files: [...spec.files], code, tests,
          ...(spec.manual ? { manual: spec.manual } : {}),
          missing: !spec.manual && !spec.tests.length,
          ...(altered ? { altered } : {}),
        },
      });
    }
    if (!built.size) continue;
    const inCase = new Set<string>();
    for (const c of card.cases ?? []) {
      const ids = [...new Set(c.specs.filter((s) => card.specs.some((x) => x.id === s)))];
      for (const s of ids) inCase.add(s);
      const mine = ids.filter((s) => built.has(s)).map((s) => built.get(s)!);
      if (mine.length) toCase(`${card.id}|${c.id}`, c.name, c.who ?? null, card, mine, ids.length - mine.length);
    }
    const rest = card.specs.filter((s) => !inCase.has(s.id));
    const mine = rest.filter((s) => built.has(s.id)).map((s) => built.get(s.id)!);
    if (mine.length) toCase(`${card.id}|`, null, null, card, mine, rest.length - mine.length);
  }
  const missingOf = (c: ChangeCase) => c.rules.filter((r) => r.missing).length;
  cases.sort((a, b) => (a.how === b.how ? 0 : a.how === "changed" ? -1 : 1) || missingOf(b) - missingOf(a) || cmp(a.name ?? "", b.name ?? "") || cmp(a.feature.name, b.feature.name) || cmp(a.id, b.id));

  // ---- changed code that no case cites or reaches
  const inCases = new Set(cases.flatMap((c) => [...c._symbols]));
  const byFile = new Map<string, string[]>();
  for (const [k, s] of touched) {
    if (inCases.has(k) || deleted.has(s.path)) continue;
    (byFile.get(s.path) ?? byFile.set(s.path, []).get(s.path)!).push(k.slice(k.lastIndexOf("#") + 1));
  }
  const withoutCase = [...byFile].sort((a, b) => cmp(a[0], b[0])).map(([path, symbols]) => {
    const owner = [...ix.cards.values()].filter((f) => f.code.some((c) => isWithin(`${repo}:${path}`, c))).sort((a, b) => cmp(a.id, b.id))[0];
    return { path, symbols: symbols.sort(cmp), feature: owner ? { id: pre(owner.id), name: name(owner.id) } : null };
  });

  if (broken.length) note(`rules of this change with references the index no longer finds (a moved file or a renamed test): ${broken.sort(cmp).join(", ")}`);
  if (results && withoutResult) note(`${withoutResult} declared test case${withoutResult > 1 ? "s have" : " has"} no result in the run (renamed, skipped by the runner or outside it): shown as not run`);
  const outside = files.filter((f) => !isTest(f) && !f.binary && f.status !== "deleted" && !ix.structure.has(`${repo}:${f.path}`)).map((f) => f.path);
  if (outside.length && !notices.some((n) => n.startsWith("files outside the index"))) note(`files outside the index (their use cases and reach could not be measured): ${outside.sort(cmp).join(", ")}`);

  const gone = pages ? goneRules(pages).map((g) => ({ ...g, feature: { id: pre(g.feature), name: name(g.feature) } })) : [];
  return {
    reach,
    cases: cases.map(({ _symbols, _paths, ...c }) => c),
    ...(gone.length ? { gone } : {}),
    withoutCase,
    testFiles,
    notices,
  };
}
