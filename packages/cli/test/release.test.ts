import { describe, expect, it } from "vitest";
// @ts-expect-error: Node script without types
import { NEW_CHANNEL, englishNotes, changelogTo, compareVersions, readArguments, notesOf, orderProblem, promotionProblem, releaseBranch, nextVersion, ciVerdict, changelogVersions } from "../../../scripts/release.mjs";

const md = [
  "# Cambios",
  "",
  "## 0.3.0 · 2026-11-27",
  "",
  "- Tres.",
  "",
  "## 0.2.0 · 2026-11-27",
  "",
  "- Dos.",
  "",
  "## 0.1.10 · 2026-11-25",
  "",
  "- Diez.",
  "",
  "## 0.1.1 · 2026-11-25",
  "",
  "- README.",
  "",
].join("\n");

describe("pnpm release", () => {
  it("what goes to GitHub is in English, as Markdown, and a version with no entry has none", () => {
    const entry = { v: "9.9.9", summary: { en: "Two <code>a &lt;b&gt;</code>.", es: "Dos." }, note: { en: "<b>To update:</b> install it.", es: "x" }, features: [{ title: { en: "A thing", es: "Una cosa" }, body: { en: "<p><strong>What it does.</strong> One.</p>\n<p>Two.</p>", es: "x" } }] };
    expect(englishNotes("9.9.9", [entry])).toBe("Two `a <b>`.\n\n> **To update:** install it.\n\n## A thing\n\n**What it does.** One.\n\nTwo.\n\nWith screenshots: https://nicocroce.github.io/FlowBrain/changelog/#v9-9-9");
    expect(englishNotes("9.9.8", [entry])).toBeNull();
    for (const v of ["0.16.0", "0.15.0", "0.1.1"]) expect(englishNotes(v), v).not.toMatch(/<\/?(?:p|code|strong|b)>|&\w+;|Qué hace|Para qué sirve|decisión/);
  });

  it("computes the next version", () => {
    expect(nextVersion("0.1.1", undefined)).toBe("0.1.1");
    expect(nextVersion("0.1.1", "patch")).toBe("0.1.2");
    expect(nextVersion("0.1.1", "minor")).toBe("0.2.0");
    expect(nextVersion("0.1.1", "major")).toBe("1.0.0");
    expect(nextVersion("0.1.1", "0.3.0")).toBe("0.3.0");
    expect(() => nextVersion("0.1.1", "otra")).toThrow(/patch, minor, major/);
  });
  it("takes the version's notes from the CHANGELOG", () => {
    const short = "# Cambios\n\n## 0.1.1 · 2026-11-25\n\n- README.\n\n## 0.1.0 · 2026-11-24\n\n- Primera.\n";
    expect(notesOf(short, "0.1.1")).toBe("- README.");
    expect(notesOf(short, "0.1.0")).toBe("- Primera.");
    expect(notesOf(short, "0.1.10")).toBeNull();
    expect(notesOf(short, "0.2.0")).toBeNull();
    expect(notesOf(md, "0.2.0")).toBe("- Dos.");
  });
  it("compares versions by number, not as text", () => {
    expect(compareVersions("0.1.10", "0.1.9")).toBeGreaterThan(0);
    expect(compareVersions("0.2.0", "0.10.0")).toBeLessThan(0);
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
  });
  it("lists the CHANGELOG versions", () => {
    expect(changelogVersions(md)).toEqual(["0.3.0", "0.2.0", "0.1.10", "0.1.1"]);
  });
  it("cuts the CHANGELOG at a version: removes the later ones and leaves the rest the same", () => {
    expect(changelogTo(md, "0.3.0")).toBe(md);
    const upTo02 = changelogTo(md, "0.2.0");
    expect(upTo02.startsWith("# Cambios\n\n## 0.2.0 · 2026-11-27\n\n- Dos.\n\n## 0.1.10")).toBe(true);
    expect(upTo02).not.toContain("Tres");
    expect(upTo02.endsWith("- README.\n")).toBe(true);
    expect(changelogTo(md, "0.1.9")).toBe("# Cambios\n\n## 0.1.1 · 2026-11-25\n\n- README.\n");
  });
  it("publishes in order: nothing lower than npm's latest nor skipping one from the CHANGELOG", () => {
    const npm = ["0.0.0-stage", "0.1.0", "0.1.1"];
    const cl = ["0.5.0", "0.4.0", "0.3.0", "0.2.0", "0.1.1", "0.1.0"];
    expect(orderProblem("0.2.0", npm, cl)).toBeNull();
    expect(orderProblem("0.4.0", npm, cl)).toMatch(/antes hay que publicar 0\.2\.0, 0\.3\.0/);
    expect(orderProblem("0.3.0", [...npm, "0.2.0"], cl)).toBeNull();
    expect(orderProblem("0.1.5", [...npm, "0.2.0"], cl)).toMatch(/menor que la última publicada en npm \(0\.2\.0\)/);
    // Already published: it can be run again to finish the tag.
    expect(orderProblem("0.2.0", [...npm, "0.2.0", "0.3.0"], cl)).toBeNull();
    // A pre-release does not count as the latest.
    expect(orderProblem("0.1.2", ["0.1.1", "0.2.0-beta.1"], [])).toBeNull();
    expect(orderProblem("0.1.0", [], [])).toBeNull();
  });
  it("reads the --from mode arguments", () => {
    expect(readArguments(["minor", "--dry-run"])).toEqual({ request: "minor", from: null, dry: true, prepare: false, promote: false, noCi: false });
    expect(readArguments(["0.3.0", "--from", "a4486a8"])).toEqual({ request: "0.3.0", from: "a4486a8", dry: false, prepare: false, promote: false, noCi: false });
    expect(readArguments(["--from=a4486a8", "0.3.0", "--prepare"])).toEqual({ request: "0.3.0", from: "a4486a8", dry: false, prepare: true, promote: false, noCi: false });
    expect(readArguments(["0.3.0", "--from", "a4486a8", "--dry-run"])).toEqual({ request: "0.3.0", from: "a4486a8", dry: true, prepare: false, promote: false, noCi: false });
    expect(() => readArguments(["0.3.0", "--from"])).toThrow(/necesita un commit/);
    expect(() => readArguments(["minor", "--from", "a4486a8"])).toThrow(/versión va explícita/);
    expect(() => readArguments(["0.3.0", "--prepare"])).toThrow(/--prepare es para --from/);
    // --no-ci (dec. 316): only for cutting a release, never for publishing from main.
    expect(readArguments(["0.3.0", "--from", "a4486a8", "--no-ci"])).toEqual({ request: "0.3.0", from: "a4486a8", dry: false, prepare: false, promote: false, noCi: true });
    expect(() => readArguments(["0.3.0", "--no-ci"])).toThrow(/--no-ci es para --from/);
    expect(releaseBranch("0.3.0")).toBe("release/v0.3.0");
  });

  it("--promote goes alone and with the explicit version (dec. 299)", () => {
    expect(readArguments(["0.3.0", "--promote", "--dry-run"])).toEqual({ request: "0.3.0", from: null, dry: true, prepare: false, promote: true, noCi: false });
    expect(() => readArguments(["minor", "--promote"])).toThrow(/versión va explícita/);
    expect(() => readArguments(["0.3.0", "--promote", "--from", "a4486a8"])).toThrow(/--promote va solo/);
  });

  it("a new version goes to the next channel; promoting to latest requires it to be published and does not downgrade anyone", () => {
    expect(NEW_CHANNEL).toBe("next");
    expect(promotionProblem("0.3.0", ["0.2.0"], { latest: "0.2.0" })?.reason).toMatch(/no está publicada/);
    expect(promotionProblem("0.3.0", ["0.2.0", "0.3.0"], { latest: "0.2.0", next: "0.3.0" })).toBeNull();
    expect(promotionProblem("0.3.0", ["0.3.0"], { latest: "0.3.0" })).toEqual({ reason: "0.3.0 ya es latest", already: true });
    expect(promotionProblem("0.2.0", ["0.2.0", "0.3.0"], { latest: "0.3.0" })?.reason).toMatch(/menor que la latest/);
  });

  it("publishing requires green CI for the commit: the last run of that commit rules", () => {
    const sha = "abc1234def";
    expect(ciVerdict([], sha).status).toBe("no_run");
    expect(ciVerdict([{ headSha: "other", status: "completed", conclusion: "success", databaseId: 1 }], sha).status).toBe("no_run");
    expect(ciVerdict([{ headSha: sha, status: "in_progress", conclusion: "", databaseId: 2 }], sha).status).toBe("running");
    expect(ciVerdict([{ headSha: sha, status: "completed", conclusion: "failure", databaseId: 3 }], sha)).toMatchObject({ status: "roja", detail: expect.stringContaining("failure") });
    // A green retry after a red one: the latest one counts.
    expect(ciVerdict([{ headSha: sha, status: "completed", conclusion: "failure", databaseId: 3 }, { headSha: sha, status: "completed", conclusion: "success", databaseId: 4 }], sha).status).toBe("green");
  });
});
