import type { CoverageRatio, CoverageState } from "./types.js";

/** Path as the report writes it (posix) → line → how many times it ran. Only lines that can run are in it. */
export type CoverageReport = Map<string, Map<number, number>>;

const posix = (p: string) => p.replace(/\\/g, "/");

function add(report: CoverageReport, file: string, line: number, hits: number): void {
  if (!file || !Number.isInteger(line) || line < 1 || !Number.isFinite(hits)) return;
  const f = posix(file);
  const lines = report.get(f) ?? report.set(f, new Map()).get(f)!;
  lines.set(line, (lines.get(line) ?? 0) + Math.max(0, hits));
}

// ------------------------------------------------------------------ formats

/** lcov (`.info`): `SF:` opens a file, `DA:line,hits` is a line, `end_of_record` closes it. */
function parseLcov(text: string): CoverageReport {
  const report: CoverageReport = new Map();
  let file: string | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim();
    if (l.startsWith("SF:")) { file = l.slice(3); if (!report.has(posix(file))) report.set(posix(file), new Map()); }
    else if (l === "end_of_record") file = null;
    else if (l.startsWith("DA:") && file) {
      const [n, h] = l.slice(3).split(",");
      add(report, file, Number(n), Number(h));
    }
  }
  return report;
}

/** Istanbul `coverage-final.json`: each statement runs `s[id]` times and starts at its line. A line counts the most its statements ran. */
function parseIstanbul(data: Record<string, unknown>): CoverageReport {
  const report: CoverageReport = new Map();
  for (const [name, v] of Object.entries(data)) {
    const e = v as { path?: unknown; statementMap?: Record<string, { start?: { line?: number } }>; s?: Record<string, number> };
    if (!e || typeof e !== "object" || !e.statementMap || !e.s) continue;
    const file = posix(typeof e.path === "string" ? e.path : name);
    const best = new Map<number, number>();
    for (const [id, st] of Object.entries(e.statementMap)) {
      const line = st?.start?.line, hits = e.s[id];
      if (typeof line !== "number" || typeof hits !== "number") continue;
      best.set(line, Math.max(best.get(line) ?? 0, hits));
    }
    for (const [line, hits] of best) add(report, file, line, hits);
    if (!report.has(file)) report.set(file, new Map());
  }
  return report;
}

/**
 * Go coverprofile: `file:startLine.col,endLine.col statements count` after a `mode:` line. Every line of the block counts as
 * many times as the block ran; a line shared by blocks adds them, so it is covered if any ran.
 */
function parseGo(text: string): CoverageReport {
  const report: CoverageReport = new Map();
  for (const raw of text.split(/\r?\n/)) {
    const m = /^(.+?):(\d+)\.\d+,(\d+)\.\d+ \d+ (\d+)\s*$/.exec(raw.trim());
    if (!m) continue;
    const a = Number(m[2]), b = Number(m[3]), hits = Number(m[4]);
    for (let l = a; l <= Math.min(b, a + 100000); l++) add(report, m[1]!, l, hits);
  }
  return report;
}

// ------------------------------------------------------------------ minimal XML reader

interface Tag { name: string; attrs: Record<string, string>; close: boolean; self: boolean }

/** Only the five predefined entities and character references: nothing is ever fetched or defined by the document. */
function decode(v: string): string {
  return v
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(Math.min(parseInt(h, 16), 0x10ffff)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Math.min(Number(d), 0x10ffff)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}

/** Tags in order. Comments, CDATA, processing instructions and the DOCTYPE (with its entity declarations) are dropped unread. */
function* tags(xml: string): Generator<Tag> {
  const clean = xml
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, "")
    .replace(/<\?[\s\S]*?\?>/g, "")
    .replace(/<!DOCTYPE(?:[^>[]|\[[\s\S]*?\])*>/gi, "");
  const tag = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  const attr = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (let m = tag.exec(clean); m; m = tag.exec(clean)) {
    const attrs: Record<string, string> = {};
    for (let a = attr.exec(m[3]!); a; a = attr.exec(m[3]!)) attrs[a[1]!] = decode(a[2] ?? a[3] ?? "");
    yield { name: m[2]!, attrs, close: m[1] === "/", self: m[4] === "/" };
  }
}

/** Clover: `<file path>` holds `<line num count type>`; a `cond` line ran as many times as its branches were taken. */
function parseClover(xml: string): CoverageReport {
  const report: CoverageReport = new Map();
  let file: string | null = null;
  for (const t of tags(xml)) {
    if (t.name === "file") {
      if (t.close) file = null;
      else if (!t.self) { file = t.attrs.path ?? t.attrs.name ?? null; if (file) report.set(posix(file), report.get(posix(file)) ?? new Map()); }
    } else if (t.name === "line" && file && !t.close) {
      const hits = t.attrs.type === "cond" ? Number(t.attrs.truecount ?? 0) + Number(t.attrs.falsecount ?? 0) : Number(t.attrs.count ?? 0);
      add(report, file, Number(t.attrs.num), hits);
    }
  }
  return report;
}

/** Cobertura: `<class filename>` holds `<line number hits>`; the per-method `<methods>` repeat those lines and are skipped. */
function parseCobertura(xml: string): CoverageReport {
  const report: CoverageReport = new Map();
  let file: string | null = null, methods = 0;
  for (const t of tags(xml)) {
    if (t.name === "class") {
      if (t.close) file = null;
      else if (t.attrs.filename) { file = t.attrs.filename; if (!report.has(posix(file))) report.set(posix(file), new Map()); }
    } else if (t.name === "methods") methods += t.close ? -1 : t.self ? 0 : 1;
    else if (t.name === "line" && file && !methods && !t.close) add(report, file, Number(t.attrs.number), Number(t.attrs.hits ?? 0));
  }
  return report;
}

/** JaCoCo: `<package name="a/b"><sourcefile name="C.java"><line nr mi ci>`; a line can run if it has instructions (missed or covered). */
function parseJacoco(xml: string): CoverageReport {
  const report: CoverageReport = new Map();
  let pkg = "", file: string | null = null;
  for (const t of tags(xml)) {
    if (t.name === "package" && !t.close) pkg = t.attrs.name ?? "";
    else if (t.name === "sourcefile") {
      if (t.close) file = null;
      else if (t.attrs.name) { file = pkg ? `${pkg}/${t.attrs.name}` : t.attrs.name; if (!report.has(posix(file))) report.set(posix(file), new Map()); }
    } else if (t.name === "line" && file && !t.close) {
      if (Number(t.attrs.mi ?? 0) + Number(t.attrs.ci ?? 0) > 0) add(report, file, Number(t.attrs.nr), Number(t.attrs.ci ?? 0));
    }
  }
  return report;
}

/**
 * Reads a coverage report. The format comes from the content (the name only helps the message): lcov, Istanbul JSON, Clover,
 * Cobertura, JaCoCo and Go coverprofile. A text that is none of them fails with the reason, never an empty report.
 */
export function parseCoverage(text: string, fileName: string): CoverageReport {
  const t = text.replace(/^﻿/, "");
  const head = t.trimStart();
  const fail = (why: string) => new Error(`unrecognized coverage report ${fileName}: ${why}. Supported: lcov, Istanbul coverage-final.json, Clover, Cobertura, JaCoCo and Go coverprofile`);
  if (!head) throw fail("it is empty");
  if (head.startsWith("mode:")) return parseGo(t);
  if (/^SF:/m.test(t)) return parseLcov(t);
  if (head.startsWith("{")) {
    let data: unknown;
    try { data = JSON.parse(t); } catch { throw fail("it looks like JSON but does not parse"); }
    if (data && typeof data === "object" && Object.values(data as object).some((v) => v && typeof v === "object" && "statementMap" in v)) return parseIstanbul(data as Record<string, unknown>);
    throw fail("the JSON has no Istanbul statementMap");
  }
  if (head.startsWith("<")) {
    if (/<sourcefile[\s>]/.test(t) && /<report[\s>]/.test(t)) return parseJacoco(t);
    if (/<class[\s>][^>]*\bfilename\s*=/.test(t)) return parseCobertura(t);
    if (/<project[\s>]/.test(t) && /<file[\s>]/.test(t)) return parseClover(t);
    throw fail("the XML is not Clover, Cobertura or JaCoCo");
  }
  throw fail("the content matches no known format");
}

// ------------------------------------------------------------------ paths

const isAbsolute = (p: string) => p.startsWith("/") || /^[A-Za-z]:\//.test(p);

/**
 * Report paths → paths relative to the repo. Absolute under a root: what is left after the root. Relative: as they are if
 * the repo has the file; otherwise by suffix. A longer report path (a Go import path, a CI folder) takes the longest repo
 * path that ends it; a shorter one (JaCoCo's `com/x/A.java`) needs exactly one repo path ending in it, because in a monorepo
 * the same tail can exist in two packages. `base` is the folder of the repo the runner ran in: its relative paths go from
 * there. What stays ambiguous or unknown is left out: a wrong attribution is worse than none.
 */
export function relativeReport(report: CoverageReport, roots: string[], paths: Iterable<string>, base = ""): CoverageReport {
  const known = new Set([...paths].map(posix));
  const list = [...known];
  const rs = roots.map((r) => posix(r).replace(/\/+$/, "")).filter(Boolean).sort((a, b) => b.length - a.length);
  const out: CoverageReport = new Map();
  for (const [raw, lines] of report) {
    let p = posix(raw);
    let resolved: string | null = null;
    if (isAbsolute(p)) {
      const root = rs.find((r) => p.startsWith(`${r}/`));
      if (root) resolved = p.slice(root.length + 1);
    } else p = p.replace(/^(\.\/)+/, "");
    if (resolved === null) {
      if (base && known.has(`${base}/${p}`)) resolved = `${base}/${p}`;
      else if (known.has(p)) resolved = p;
      else {
        const longer = list.filter((k) => p.endsWith(`/${k}`));
        const max = Math.max(0, ...longer.map((k) => k.length));
        const best = longer.filter((k) => k.length === max);
        if (best.length === 1) resolved = best[0]!;
        else if (!best.length) {
          const shorter = list.filter((k) => k.endsWith(`/${p}`));
          if (shorter.length === 1) resolved = shorter[0]!;
        }
      }
    }
    if (resolved === null) continue;
    const into = out.get(resolved) ?? out.set(resolved, new Map()).get(resolved)!;
    for (const [l, h] of lines) into.set(l, (into.get(l) ?? 0) + h);
  }
  return out;
}

// ------------------------------------------------------------------ ratios

/** Changed lines (by path) that the report says can run, and whether they ran. A file the report does not have adds nothing. */
export function changedCoverage(changed: Map<string, Set<number>>, report: CoverageReport): Pick<CoverageState, "changed" | "lines" | "files"> {
  const lines: CoverageState["lines"] = {};
  const files: CoverageState["files"] = {};
  const total: CoverageRatio = { covered: 0, total: 0 };
  for (const [path, set] of changed) {
    const r = report.get(path);
    if (!r) continue;
    const mine: Record<number, "covered" | "uncovered"> = {};
    const ratio: CoverageRatio = { covered: 0, total: 0 };
    for (const l of [...set].sort((a, b) => a - b)) {
      const hits = r.get(l);
      if (hits === undefined) continue;
      mine[l] = hits > 0 ? "covered" : "uncovered";
      ratio.total++;
      if (hits > 0) ratio.covered++;
    }
    if (!ratio.total) continue;
    lines[path] = mine;
    files[path] = ratio;
    total.covered += ratio.covered;
    total.total += ratio.total;
  }
  return { changed: total, lines, files };
}

/** Lines of the whole report that can run and that ran. */
export function totalCoverage(report: CoverageReport): CoverageRatio {
  const out: CoverageRatio = { covered: 0, total: 0 };
  for (const lines of report.values()) for (const hits of lines.values()) { out.total++; if (hits > 0) out.covered++; }
  return out;
}
