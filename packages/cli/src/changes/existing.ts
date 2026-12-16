import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { alteredTests, brokenToo, FILE_DID_NOT_RUN, failedTest, failureCauses, sameTest, withoutPrefix, writeAtomic, type ChangeAltered, type ChangeCase, type ChangeFailure, type ChangeFile, type FoundTest, type TestFileDiff } from "@flowbrain/core";
import { LOOKS_TEST, testCases } from "@flowbrain/parsers";
import { partsOf, type ChangeTarget, type DiffReader } from "./target.js";
import type { TestResultsMap } from "./tests-run.js";

/** The tests that were already there, for the Changes screens: which ones the change alters, and which ones a person has looked at. */

const LEVELS: Array<ChangeAltered["level"]> = ["broken", "checks", "setup"];

/** `results`: those of the last run of the change, if there was one. */
export async function testsAltered(t: ChangeTarget, files: ChangeFile[], cases: ChangeCase[], results: TestResultsMap | null, diff: DiffReader): Promise<{ altered: ChangeAltered[]; notices: string[] }> {
  const notices: string[] = [], read: TestFileDiff[] = [];
  for (const f of files) {
    if (f.binary || !(f.test || LOOKS_TEST.test(f.path) || /\.snap$/.test(f.path))) continue;
    const d = await diff.file(t, f.path, true).catch((e: Error) => { notices.push(`${f.path} could not be compared with how it was: ${e.message}`); return null; });
    // A test file that only moves, or changes its mode, has no lines: nothing in it changes.
    if (d?.lines.length) read.push({ path: f.path, status: f.status, lines: d.lines });
  }
  // By its name alone it may not be a test (a class called `WellnessTest`): it is one if it has cases.
  const { tests, isNew } = alteredTests(read.filter((f) => files.find((x) => x.path === f.path)!.test || /\.snap$/.test(f.path) || testCases(f.lines.filter((l) => l.k !== "@").map((l) => l.text).join("\n")).length > 0), testCases);
  const found: FoundTest[] = [...tests], added = new Set(files.filter((f) => f.status === "added").map((f) => f.path));
  for (const [path, list] of results ?? []) {
    const failed = added.has(path) ? [] : list.filter((r) => r.result === "failed");
    if (!failed.length) continue;
    const now = (await diff.code(t, path).catch(() => null))?.lines.filter((l) => l.n !== null).map((l) => l.text) ?? [], here = testCases(now.join("\n"));
    for (const r of failed) {
      const c = here.find((x) => sameTest(r.name, x.name));
      if (c && isNew(path, c.name)) continue;
      const i = found.findIndex((x) => x.file === path && x.name !== null && (c ? (x.by ?? x.name) === c.name : sameTest(r.name, x.by ?? x.name)));
      // One written in the place of another is new: that it fails is said by the run.
      if (i >= 0) { if (found[i]!.what !== "replaced") found[i] = brokenToo(found[i]!, r.error); }
      else found.push(failedTest(path, r.name, r.error, now, testCases));
    }
  }
  const parts = [...partsOf(t)].sort((a, b) => b.prefix.length - a.prefix.length);
  const altered = found.map((x): ChangeAltered => {
    const part = parts.find((p) => !p.prefix || x.file.startsWith(`${p.prefix}/`)), rules = new Map<string, ChangeAltered["rules"][number]>();
    for (const c of cases) for (const r of c.rules) {
      if (!r.tests.some((y) => y.file === x.file && (y.name === null || x.name === null || y.name === x.name || y.name === x.by))) continue;
      const feature = r.source ? { id: r.source.feature, name: c.feature.name } : c.feature, id = r.source?.id ?? r.id;
      if (!rules.has(`${feature.id}|${id}`)) rules.set(`${feature.id}|${id}`, { case: c.id, feature, id, text: r.text });
    }
    return { ...x, brain: part?.brain ?? t.brain, ref: part?.repoId ? `${part.repoId}:${withoutPrefix(x.file, part.prefix)}` : null, rules: [...rules.values()] };
  });
  const order = (x: ChangeAltered) => LEVELS.indexOf(x.level);
  return { altered: altered.map((x, i) => [x, i] as const).sort(([a, i], [b, j]) => order(a) - order(b) || i - j).map(([x]) => x), notices };
}

/** What fails in the last run, with where it is and the rules it verifies. */
export function failuresOf(t: ChangeTarget, cases: ChangeCase[], results: TestResultsMap | null): ChangeFailure[] {
  if (!results) return [];
  const parts = [...partsOf(t)].sort((a, b) => b.prefix.length - a.prefix.length);
  return failureCauses(results).map((x) => {
    const part = parts.find((p) => !p.prefix || x.tests[0]!.file.startsWith(`${p.prefix}/`)), rules = new Map<string, ChangeFailure["rules"][number]>();
    for (const c of cases) for (const r of c.rules) {
      if (!r.tests.some((y) => x.tests.some((z) => z.file === y.file && (y.name === null || z.name === FILE_DID_NOT_RUN || sameTest(z.name, y.name))))) continue;
      const feature = r.source?.feature ?? c.feature.id, id = r.source?.id ?? r.id;
      rules.set(`${feature}|${id}`, { feature, id, text: r.text });
    }
    return { ...x, brain: part?.brain ?? t.brain, repo: part?.repoId ?? null, rules: [...rules.values()] };
  });
}

/** In `_build/`, which git ignores: it is what this person has looked at, on this machine. */
const fileOf = (root: string) => join(root, "_build", "change-reviews.json");

/** When each thing was looked at, by its key. */
export async function reviewsOf(root: string | undefined): Promise<Record<string, string>> {
  if (!root) return {};
  try {
    const j = JSON.parse(await readFile(fileOf(root), "utf8")) as { reviewed?: Record<string, unknown> };
    return Object.fromEntries(Object.entries(j.reviewed ?? {}).filter((x): x is [string, string] => typeof x[1] === "string"));
  } catch {
    return {};
  }
}

export async function writeReviews(root: string, keys: string[], still: boolean): Promise<void> {
  const all = await reviewsOf(root), now = new Date().toISOString();
  for (const k of keys) if (still) all[k] = now; else delete all[k];
  await mkdir(join(root, "_build"), { recursive: true });
  await writeAtomic(fileOf(root), JSON.stringify({ version: 1, reviewed: all }, null, 2) + "\n");
}
