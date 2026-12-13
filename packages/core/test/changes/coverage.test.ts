import { describe, expect, it } from "vitest";
import { changedCoverage, parseCoverage, relativeReport, totalCoverage, type CoverageReport } from "../../src/index.js";

const lines = (r: CoverageReport, f: string) => Object.fromEntries(r.get(f) ?? []);

describe("parseCoverage", () => {
  it("reads lcov", () => {
    const r = parseCoverage("TN:\nSF:src/a.ts\nDA:1,3\nDA:2,0\nDA:3,1,abc\nend_of_record\nSF:src/b.ts\nDA:5,0\nend_of_record\n", "lcov.info");
    expect(lines(r, "src/a.ts")).toEqual({ 1: 3, 2: 0, 3: 1 });
    expect(lines(r, "src/b.ts")).toEqual({ 5: 0 });
  });

  it("reads Istanbul coverage-final.json by the line each statement starts at", () => {
    const json = JSON.stringify({
      "/repo/src/a.ts": {
        path: "/repo/src/a.ts",
        statementMap: { 0: { start: { line: 2 }, end: { line: 2 } }, 1: { start: { line: 3 }, end: { line: 4 } }, 2: { start: { line: 3 }, end: { line: 3 } } },
        s: { 0: 1, 1: 0, 2: 5 },
      },
    });
    expect(lines(parseCoverage(json, "coverage-final.json"), "/repo/src/a.ts")).toEqual({ 2: 1, 3: 5 });
  });

  it("reads Clover, with its conditions", () => {
    const xml = `<?xml version="1.0"?><coverage generated="1"><project><package name="p"><file name="a.php" path="/r/src/a.php">
      <class name="A"/><line num="3" type="stmt" count="2"/><line num="4" type="cond" truecount="0" falsecount="0"/><line num="5" type="method" name="f" count="0"/></file></package></project></coverage>`;
    expect(lines(parseCoverage(xml, "clover.xml"), "/r/src/a.php")).toEqual({ 3: 2, 4: 0, 5: 0 });
  });

  it("reads Cobertura without counting the per-method repeat of the lines", () => {
    const xml = `<coverage line-rate="1"><packages><package name="x"><classes>
      <class name="A" filename="pkg/a.py"><methods><method name="f"><lines><line number="2" hits="1"/></lines></method></methods>
      <lines><line number="2" hits="1"/><line number="3" hits="0"/></lines></class></classes></package></packages></coverage>`;
    expect(lines(parseCoverage(xml, "cobertura.xml"), "pkg/a.py")).toEqual({ 2: 1, 3: 0 });
  });

  it("reads JaCoCo: only lines with instructions, under their package", () => {
    const xml = `<?xml version="1.0"?><!DOCTYPE report PUBLIC "-//JACOCO//DTD Report 1.1//EN" "report.dtd"><report name="x"><package name="com/acme">
      <class name="com/acme/A"><method name="f" desc="()V"/></class>
      <sourcefile name="A.java"><line nr="3" mi="0" ci="4" mb="0" cb="0"/><line nr="4" mi="2" ci="0" mb="0" cb="0"/><line nr="5" mi="0" ci="0" mb="1" cb="1"/></sourcefile></package></report>`;
    expect(lines(parseCoverage(xml, "jacoco.xml"), "com/acme/A.java")).toEqual({ 3: 4, 4: 0 });
  });

  it("reads a Go coverprofile, a line covered if any block on it ran", () => {
    const go = "mode: set\ngithub.com/o/r/pkg/f.go:3.10,5.2 2 1\ngithub.com/o/r/pkg/f.go:5.2,6.3 1 0\ngithub.com/o/r/pkg/f.go:8.1,8.9 1 0\n";
    expect(lines(parseCoverage(go, "cover.out"), "github.com/o/r/pkg/f.go")).toEqual({ 3: 1, 4: 1, 5: 1, 6: 0, 8: 0 });
  });

  it("detects by content, not by name", () => {
    expect(parseCoverage("SF:a.ts\nDA:1,1\nend_of_record", "report.txt").size).toBe(1);
  });

  it("does not resolve entities nor fetch anything", () => {
    const xml = `<?xml version="1.0"?><!DOCTYPE c [<!ENTITY x SYSTEM "file:///etc/passwd">]><coverage><packages><package><classes><class filename="&x;.py"><lines><line number="1" hits="1"/></lines></class></classes></package></packages></coverage>`;
    expect([...parseCoverage(xml, "c.xml").keys()]).toEqual(["&x;.py"]);
  });

  it("fails clearly on what it does not recognize", () => {
    expect(() => parseCoverage("hello", "x.txt")).toThrow(/unrecognized coverage report x\.txt/);
    expect(() => parseCoverage("", "empty.info")).toThrow(/empty/);
    expect(() => parseCoverage("<html></html>", "x.xml")).toThrow(/not Clover, Cobertura or JaCoCo/);
    expect(() => parseCoverage("{\"a\":1}", "x.json")).toThrow(/Istanbul/);
    expect(() => parseCoverage("{nope", "x.json")).toThrow(/does not parse/);
  });
});

describe("relativeReport", () => {
  const rep = (...paths: string[]): CoverageReport => new Map(paths.map((p) => [p, new Map([[1, 1]])]));
  const keys = (r: CoverageReport) => [...r.keys()].sort();

  it("takes absolute paths under a root, relative ones as they are, and drops absolute ones outside every root", () => {
    const r = relativeReport(rep("/work/repo/src/a.ts", "src/b.ts", "./src/c.ts", "/elsewhere/zzz.ts", "C:\\work\\repo\\src\\d.ts"), ["/work/repo", "C:/work/repo"], ["src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts"]);
    expect(keys(r)).toEqual(["src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts"]);
  });

  it("resolves by a unique suffix (monorepos), the longest repo path for a longer report path", () => {
    const paths = ["packages/api/src/a.ts", "packages/web/src/a.ts", "pkg/f.go", "f.go", "src/main/java/com/x/A.java"];
    const r = relativeReport(rep("github.com/o/r/pkg/f.go", "com/x/A.java", "api/src/a.ts"), [], paths);
    expect(keys(r)).toEqual(["packages/api/src/a.ts", "pkg/f.go", "src/main/java/com/x/A.java"]);
  });

  it("leaves out the ambiguous", () => {
    const r = relativeReport(rep("src/a.ts"), [], ["packages/api/src/a.ts", "packages/web/src/a.ts"]);
    expect(r.size).toBe(0);
  });

  it("adds up two report paths that are the same file", () => {
    const r = relativeReport(rep("/w/src/a.ts", "src/a.ts"), ["/w"], ["src/a.ts"]);
    expect(lines(r, "src/a.ts")).toEqual({ 1: 2 });
  });
});

describe("changedCoverage and totalCoverage", () => {
  const report: CoverageReport = new Map([["src/a.ts", new Map([[1, 1], [2, 0], [3, 4]])]]);

  it("counts only the changed lines that can run, per file, and invents nothing for files outside the report", () => {
    const c = changedCoverage(new Map([["src/a.ts", new Set([1, 2, 9])], ["src/new.ts", new Set([1, 2])]]), report);
    expect(c.changed).toEqual({ covered: 1, total: 2 });
    expect(c.lines).toEqual({ "src/a.ts": { 1: "covered", 2: "uncovered" } });
    expect(c.files).toEqual({ "src/a.ts": { covered: 1, total: 2 } });
  });

  it("says zero when no changed line can run", () => {
    const c = changedCoverage(new Map([["README.md", new Set([1])]]), report);
    expect(c.changed).toEqual({ covered: 0, total: 0 });
    expect(c.lines).toEqual({});
  });

  it("totals the report", () => {
    expect(totalCoverage(report)).toEqual({ covered: 2, total: 3 });
  });
});
