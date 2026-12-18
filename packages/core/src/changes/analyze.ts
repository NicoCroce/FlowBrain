import { cmp } from "../canonical.js";
import { ascendFrom, risk, touchedSymbols, type CodeIndex } from "../engine/code.js";
import type { Context } from "../engine/context.js";
import { QueryError } from "../engine/tools.js";
import { IS_TEST, lineSymbol, type CardSpec } from "../features.js";
import { isWithin } from "../schema.js";
import { runsOfCase, sameTest, type Run } from "./altered.js";
import type { ChangeAnalysis, ChangeCase, ChangeFile, ChangeReach, ChangeRule, CoverageState } from "./types.js";

/** What a test runner said, by file (path relative to the repo). */
export interface TestResults {
  byFile: Map<string, Array<{ name: string; result: "passed" | "failed" | "skipped" | "blocked"; error?: string; blocked?: string }>>;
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

/** How a test file that could not even start is named in the results. */
export const FILE_DID_NOT_RUN = "(the file did not run)";

type Result = "passed" | "failed" | "skipped" | "not_run";

/** What the results of a test file say about one of its cases, or nothing if none of them is it. */
export function caseResult(list: NonNullable<ReturnType<TestResults["byFile"]["get"]>>, caseName: string, group?: string): { result: Result; error?: string } | null {
  // The file fell before its first test: each one of them failed.
  if (list.length === 1 && list[0]!.name === FILE_DID_NOT_RUN) return { result: "failed", ...(list[0]!.error ? { error: list[0]!.error } : {}) };
  // Runners give the full name (`describe name`) and the page may cite the bare case name or `group › name`.
  const wanted = [norm(caseName), ...(group ? [norm(`${group} ${caseName}`)] : [])];
  const exact = list.find((r) => wanted.includes(norm(r.name)));
  // One with parameters gives several results: if one fails, it fails.
  const same = exact ? [exact] : list.filter((r) => wanted.some((w) => sameTest(r.name, w))), found = same.find((r) => r.result === "failed") ?? same[0];
  return found ? { result: found.result as Result, ...(found.error ? { error: found.error } : {}) } : null;
}

export function analyzeChange(input: {
  ctx: Context;
  repo: string;
  brain: string;
  rawDiff: string;
  files: ChangeFile[];
  coverage: Pick<CoverageState, "lines" | "files"> | null;
  results: TestResults | null;
  /** The rules the change writes in its pages, by `feature|rule`. */
  written?: Map<string, "added" | "modified">;
}): Pick<ChangeAnalysis, "reach" | "cases" | "sustained" | "withoutCase" | "testFiles" | "notices"> {
  const { ctx, repo, brain, rawDiff, files, coverage, results, written } = input;
  const pre = (id: string) => `${brain}/${id}`;
  const name = (id: string) => ctx.node.get(id)?.name ?? id;
  const notices: string[] = [];
  const note = (m: string) => { if (!notices.includes(m)) notices.push(m); };
  const isTest = (f: ChangeFile) => f.test || IS_TEST.test(f.path);
  const ix = ctx.code;
  // Each test file with its tests and the code the rules it verifies name.
  const testFiles = files.filter(isTest).map((f) => {
    const found = ix?.structure.get(`${repo}:${f.path}`)?.cases ?? [];
    const covers = new Map<string, { path: string; line: number | null; by: "rule" }>();
    for (const card of ix?.cards.values() ?? []) for (const s of card.specs) {
      if (!s.tests.some((t) => t.file === `${repo}:${f.path}`)) continue;
      for (const ref of s.files) {
        const m = /^([^:]+):([^#]+)(?:#L(\d+))?$/.exec(ref);
        if (m && m[1] === repo && !covers.has(m[2]!)) covers.set(m[2]!, { path: m[2]!, line: m[3] ? Number(m[3]) : null, by: "rule" });
      }
    }
    return { path: f.path, status: f.status, cases: found.map((c) => c.name), tests: found.map((c) => ({ name: c.name, line: c.line })), covers: [...covers.values()] };
  });
  let reach: ChangeReach = { level: "low", reasons: [], features: [], screens: [], endpoints: [], tables: [], otherRepos: [] };
  if (!ix) {
    note("there is no code index (run `flowbrain index` and `flowbrain compile`): the use cases, rules and reach of this change could not be measured");
    return { reach, cases: [], sustained: [], withoutCase: [], testFiles, notices };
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

  /**
   * The change edits this test: the lines of its case, up to where the next one starts. Another case of the same file says
   * nothing about the rule. The whole file, if the rule cites it whole or the index does not know where the case is.
   */
  const testChange = (t: CardSpec["tests"][number]): "added" | "edited" | null => {
    const rel = relOf(t.file);
    if (rel === null || !changedPaths.has(rel) || deleted.has(rel)) return null;
    const all = ix.structure.get(t.file)?.cases ?? [];
    const c = t.case === undefined ? undefined : all.find((x) => x.name === t.case && (t.line === undefined || x.line === t.line));
    if (!c) return newPaths.has(rel) ? "added" : "edited";
    // Its name is in a line the change adds and in none it deletes: it did not exist.
    if (parsed.added.get(rel)?.has(c.line) && !parsed.removed.get(rel)?.some((l) => l.includes(c.name))) return "added";
    const next = Math.min(...all.filter((x) => x.line > c.line).map((x) => x.line));
    return runsOfCase(parsed.runs.get(rel) ?? [], c.line, next).length ? "edited" : null;
  };
  /** The change deletes this test: its file, or its name is only in lines it takes out. */
  const testDeleted = (t: CardSpec["tests"][number]): boolean => {
    const rel = relOf(t.file);
    if (rel === null) return false;
    return deleted.has(rel) || (t.case !== undefined && !ix.structure.get(t.file)?.cases?.some((x) => x.name === t.case) && !!parsed.removed.get(rel)?.some((l) => l.includes(t.case!)));
  };
  const affect = (spec: CardSpec, cites: Cite[]): "changed" | "reached" | null => {
    let how: "changed" | "reached" | null = null;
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
    if (spec.tests.some((t) => testChange(t) !== null || testDeleted(t))) return "changed";
    return how;
  };

  // ---- tests of a rule
  let withoutResult = 0;
  const lookup = (rel: string | null, caseName: string, group: string | undefined): { result: Result; error?: string; blocked?: string } => {
    const list = rel === null ? undefined : results?.byFile.get(rel);
    if (!list) return { result: "not_run" };
    const out = list.find((r) => r.result === "blocked");
    if (out) return { result: "not_run", ...(out.blocked ? { blocked: out.blocked } : {}) };
    const found = caseResult(list, caseName, group);
    if (!found) { withoutResult++; return { result: "not_run" }; }
    return found;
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
        const failed = list.find((r) => r.result === "failed"), out = list.find((r) => r.result === "blocked");
        const result: Result = !list.length || out ? "not_run" : failed ? "failed" : list.every((r) => r.result === "skipped") ? "skipped" : "passed";
        rows.push({ file: shown, ref: t.file, line: null, name: null, result, change, ...(out?.blocked ? { blocked: out.blocked } : {}), ...(failed?.error ? { error: failed.error } : {}) });
      }
    }
    return rows;
  };

  // ---- cases
  interface Built { rule: ChangeRule; cites: Cite[] }
  const cases: Array<ChangeCase & { _symbols: Set<string>; _paths: Set<string> }> = [];
  const broken: string[] = [];
  const toCase = (into: typeof cases, id: string, caseName: string | null, who: string | null, card: { id: string }, built: Built[], unaffected: number) => {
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
    into.push({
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
      const page = written?.get(`${card.id}|${spec.id}`);
      const how = page ? "changed" : affect(spec, cites);
      if (!how) continue;
      if (spec.broken.length) broken.push(`${card.id}/${spec.id}`);
      built.set(spec.id, {
        cites,
        rule: {
          id: spec.id, text: spec.text, type: spec.type, how, ...(page ? { page } : {}), files: [...spec.files], code: codeOf(cites), tests: testRows(spec),
          ...(spec.manual ? { manual: spec.manual } : {}),
          missing: !spec.manual && !spec.tests.length,
        },
      });
    }
    if (!built.size) continue;
    const inCase = new Set<string>();
    for (const c of card.cases ?? []) {
      const ids = [...new Set(c.specs.filter((s) => card.specs.some((x) => x.id === s)))];
      for (const s of ids) inCase.add(s);
      const mine = ids.filter((s) => built.has(s)).map((s) => built.get(s)!);
      if (mine.length) toCase(cases, `${card.id}|${c.id}`, c.name, c.who ?? null, card, mine, ids.length - mine.length);
    }
    const rest = card.specs.filter((s) => !inCase.has(s.id));
    const mine = rest.filter((s) => built.has(s.id)).map((s) => built.get(s.id)!);
    if (mine.length) toCase(cases, `${card.id}|`, null, null, card, mine, rest.length - mine.length);
  }
  // ---- rules the change does not affect, that a test file it touches verifies
  const held: typeof cases = [];
  const touchedTests = new Set(files.filter((f) => isTest(f) && f.status !== "deleted").map((f) => `${repo}:${f.path}`));
  for (const card of ix.cards.values()) {
    const built = new Map<string, Built>();
    for (const spec of card.specs) {
      const cites = citesOf(spec);
      if (!spec.tests.some((t) => touchedTests.has(t.file)) || written?.has(`${card.id}|${spec.id}`) || affect(spec, cites)) continue;
      built.set(spec.id, { cites, rule: { id: spec.id, text: spec.text, type: spec.type, how: "reached", files: [...spec.files], code: codeOf(cites), tests: testRows(spec), missing: false } });
    }
    if (!built.size) continue;
    const inCase = new Set<string>();
    for (const c of card.cases ?? []) {
      const mine = c.specs.filter((s) => built.has(s)).map((s) => built.get(s)!);
      for (const s of c.specs) inCase.add(s);
      if (mine.length) toCase(held, `${card.id}|${c.id}`, c.name, c.who ?? null, card, mine, 0);
    }
    const mine = [...built.keys()].filter((s) => !inCase.has(s)).map((s) => built.get(s)!);
    if (mine.length) toCase(held, `${card.id}|`, null, null, card, mine, 0);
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

  // What the last run says of each test of the change, whether a rule names it or not.
  for (const f of testFiles) {
    const list = results?.byFile.get(f.path);
    if (list && !list.some((r) => r.result === "blocked")) f.tests = f.tests.map((t) => ({ ...t, ...(caseResult(list, t.name) ?? { result: "not_run" as const }) }));
  }

  if (broken.length) note(`rules of this change with references the index no longer finds (a moved file or a renamed test): ${broken.sort(cmp).join(", ")}`);
  if (results && withoutResult) note(`${withoutResult} declared test case${withoutResult > 1 ? "s have" : " has"} no result in the run (renamed, skipped by the runner or outside it): shown as not run`);
  const outside = files.filter((f) => !isTest(f) && !f.binary && f.status !== "deleted" && !ix.structure.has(`${repo}:${f.path}`)).map((f) => f.path);
  if (outside.length && !notices.some((n) => n.startsWith("files outside the index"))) note(`files outside the index (their use cases and reach could not be measured): ${outside.sort(cmp).join(", ")}`);

  return {
    reach,
    cases: cases.map(({ _symbols, _paths, ...c }) => c),
    sustained: held.map(({ _symbols, _paths, ...c }) => c),
    withoutCase,
    testFiles,
    notices,
  };
}
