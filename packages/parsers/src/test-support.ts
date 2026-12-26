import { join, posix } from "node:path";
import { readText } from "./read-text.js";
import type { SourceRepo } from "./types.js";

/** An import of a test runner or its helpers, in the languages the index reads. */
const RUNNER = new RegExp(
  [
    // JavaScript and TypeScript. `vitest/config` is the build's configuration, not a test.
    String.raw`(?:from\s+|import\s+|import\(\s*|require\(\s*)["'](?:vitest(?!\/config)|@vitest\/|@jest\/|jest-|@playwright\/test|cypress|mocha|jasmine|node:test|@testing-library\/|supertest|msw\/node)`,
    // Python, Java and Kotlin, C#, PHP, Go, Ruby.
    String.raw`^\s*(?:import|from)\s+(?:pytest|unittest)\b`,
    String.raw`^\s*import\s+(?:static\s+)?(?:org\.junit|org\.testng|org\.mockito|io\.mockk|io\.kotest)\b`,
    String.raw`^\s*using\s+(?:static\s+)?(?:Xunit|NUnit|Moq|Microsoft\.VisualStudio\.TestTools)\b`,
    String.raw`^\s*use\s+(?:PHPUnit|Mockery|Pest)\b`,
    String.raw`^\s*(?:import\s+)?"testing"\s*$`,
    String.raw`^\s*require\s+["'](?:rspec|minitest)`,
  ].join("|"),
  "m",
);
const CONFIG = /(^|\/)(?:[\w.-]*(?:vitest|jest|playwright|vite)[\w.-]*\.config\.[cm]?[jt]s|vitest\.workspace\.[cm]?[jt]s|jest\.config\.json)$/;
/** A suite written with the runner's globals (`describe`, `it`), without importing them. */
const CASES = /^\s*(?:describe|it|test)(?:\.\w+)*\(\s*["'`]/m;
/** What a runner's configuration runs before the tests: `globalSetup`, `setupFiles`, `setupFilesAfterEnv`, `globalTeardown`. */
const SETUP = /\b(?:globalSetup|globalTeardown|setupFiles|setupFilesAfterEnv)["']?\s*:\s*(\[[^\]]*\]|[^,\n}]+)/g;

/**
 * Among `candidates`, the files that only serve the tests although neither their name nor their folder says so: they import a
 * test runner, or a runner's configuration names them as its setup. Their calls do not describe the real system: a contract
 * suite that logs in with `fetch` is not the front end talking to that back end.
 */
export function testSupport(repo: SourceRepo, candidates: Iterable<string>): Set<string> {
  const out = runnerSetup(repo);
  const files = new Set(repo.files);
  for (const path of new Set(candidates)) if (!out.has(path) && files.has(path) && RUNNER.test(textOf(repo, path))) out.add(path);
  return out;
}

const textOf = (repo: SourceRepo, path: string) => {
  try {
    return readText(join(repo.root, path));
  } catch {
    return "";
  }
};

/** The files a runner's configuration names as its setup. */
function runnerSetup(repo: SourceRepo): Set<string> {
  const files = new Set(repo.files);
  const out = new Set<string>();
  for (const config of repo.files) {
    if (!CONFIG.test(config)) continue;
    for (const m of textOf(repo, config).matchAll(SETUP)) {
      for (const s of m[1]!.matchAll(/["'`]([^"'`]+)["'`]/g)) {
        const named = s[1]!.replace(/^<rootDir>\//, "");
        // The runner resolves it from its root, which may be a folder above the configuration.
        for (let dir = posix.dirname(config); ; dir = posix.dirname(dir)) {
          const path = posix.normalize(posix.join(dir, named));
          const hit = [path, ...["ts", "js", "mts", "mjs", "cjs", "tsx"].map((e) => `${path}.${e}`)].find((x) => files.has(x));
          if (hit) out.add(hit);
          if (hit || dir === ".") break;
        }
      }
    }
  }
  return out;
}

/** The name of a file without what says it is a test: `worker.test.ts`, `test_worker.py` and `WorkerTests.cs` are `worker`. */
const subject = (path: string) =>
  posix.basename(path).replace(/\.\w+$/, "").replace(/[._-]?(?:test|spec|contract|check|e2e)s?$/i, "").replace(/^(?:test|spec)s?[._-]/i, "").toLowerCase();

/**
 * The helpers of a suite: files without a trace of the runner that only test code imports (the `session.ts` a `globalSetup` logs
 * in with). Being imported only by tests is not enough: a job is run by a cron and imported by its own test, and a screen loaded with
 * a dynamic import seems to be used only by the test next to it. So the file must also live in the folder of a suite: one that has
 * the runner's configuration or its setup, and where every code file is test code or another helper. A file of `product` (it serves an endpoint or draws a screen), one that nobody imports and one a test is named
 * after are the system's, and make their folder not a test one.
 */
export function testHelpers(repo: SourceRepo, files: Array<{ path: string; imports?: string[] }>, support: Set<string>, isTestPath: (path: string) => boolean, product: Set<string>): Set<string> {
  const above = (path: string) => {
    const out: string[] = [];
    for (let d = posix.dirname(path); d !== "."; d = posix.dirname(d)) out.push(d);
    return out;
  };
  const folders = new Set([...repo.files.filter((f) => CONFIG.test(f)), ...runnerSetup(repo)].map((f) => posix.dirname(f)).filter((d) => d !== "."));
  if (!folders.size) return new Set();
  const inFolders = files.filter((f) => !f.path.endsWith(".d.ts") && above(f.path).some((d) => folders.has(d)));
  const tests = new Set(support);
  const isTest = (path: string) => tests.has(path) || isTestPath(path);
  for (const f of inFolders) {
    if (isTest(f.path)) continue;
    const text = textOf(repo, f.path);
    if (CONFIG.test(f.path) || RUNNER.test(text) || CASES.test(text)) tests.add(f.path);
  }
  const importers = new Map<string, string[]>();
  for (const f of files) for (const i of f.imports ?? []) importers.set(i, [...(importers.get(i) ?? []), f.path]);
  const subjects = new Set(files.filter((f) => isTest(f.path)).map((f) => subject(f.path)));
  let helpers = new Set(inFolders.map((f) => f.path).filter((p) => !isTest(p) && !product.has(p) && importers.has(p) && !subjects.has(subject(p))));
  // Each one that falls can make its folder or the ones it imports fall: until nothing changes.
  for (;;) {
    const ours = (p: string) => isTest(p) || helpers.has(p);
    const mixed = new Set(inFolders.filter((f) => !ours(f.path)).flatMap((f) => above(f.path)));
    const next = new Set([...helpers].filter((p) => importers.get(p)!.every(ours) && above(p).some((d) => folders.has(d) && !mixed.has(d))));
    if (next.size === helpers.size) return next;
    helpers = next;
  }
}
