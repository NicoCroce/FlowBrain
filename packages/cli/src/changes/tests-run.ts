import { spawnSync, type ChildProcess } from "node:child_process";
import { createWriteStream, realpathSync, rmSync } from "node:fs";
import { mkdir, readFile, readdir, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { delimiter, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { FILE_DID_NOT_RUN, killChild, maskSecrets, spawnCommand, splitWords, toPosix, type ReviewSettings, type TestEngineRef, type TestRunState } from "@flowbrain/core";
import { engineWords, matches, targetOf } from "@flowbrain/parsers";
import { outdatedIn, runsFile, type LoadedEngine } from "./engines.js";
import { declaredPackages, missingImport, projectNode, type ProjectNode } from "./runtime.js";

/**
 * Runs the tests of a change, only when the person asks. `planTests` says what would run (to show it before), `runTests` runs it
 * without a shell and reads what the runner left: the results of each test and, if there is one, a coverage report.
 */

type Kind = "vitest" | "jest" | "phpunit" | "pest" | "pytest" | "go" | "custom";

export interface TestPlan {
  /** Readable, to show before running. */
  command: string;
  /** Where it runs: the repo, or the package of a monorepo that owns the tests. */
  folder: string;
  program: string;
  args: string[];
  /** Where the runner leaves its results (absolute). */
  results: {
    file: string;
    format: "jest" | "junit" | "go" | "trx" | "rspec" | "none";
    /** The runner writes them to its standard output: they are kept in `file`. */
    stdout?: boolean;
    /** Several files (one per class): those that match it under `file`, a folder, written by this run. */
    pattern?: string;
  } | null;
  /** Report file the runner leaves (absolute). */
  coverage: string | null;
  kind: Kind;
  notices: string[];
  /** Root of the repo: the paths of the results are relative to it. */
  root: string;
  /** The test files that run, relative to `root`, posix. */
  tests: string[];
  /** Tests of the change that belong to another package or runner: `planAll` plans them apart. */
  leftOut?: string[];
  /** Why the run measures no coverage. */
  noCoverage?: string;
  /** The engine of the project profile it comes from: it runs only if it is approved. */
  engine?: TestEngineRef;
  /** The Node the project asks for (only for what runs with Node). */
  node?: ProjectNode;
  /** Go: name of each test function → the file that defines it. */
  goTests?: Record<string, string>;
}

/** `blocked`: it could not run, because that package is not installed. */
export type TestResultsMap = Map<string, Array<{ name: string; result: "passed" | "failed" | "skipped" | "blocked"; error?: string; blocked?: string }>>;

export interface TestRunResult {
  state: TestRunState;
  results: TestResultsMap | null;
  coverageFile: string | null;
  coverageWhy?: string;
}

const exists = (p: string) => stat(p).then(() => true, () => false);
const isFile = (p: string) => stat(p).then((s) => s.isFile(), () => false);
const readText = (p: string) => readFile(p, "utf8").catch(() => null);
const WIN = process.platform === "win32";
const JS_FILE = /\.(?:[cm]?[jt]sx?)$/;
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*\u0007/g;
const stripAnsi = (s: string) => s.replace(ANSI, "");
const quote = (s: string) => (/^[\w@%+=:,./\\-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
const rel = (from: string, to: string) => toPosix(relative(from, to)) || ".";

// ---------------------------------------------------------------------------------------------------------------------
// Plan

interface Package {
  json: { dependencies?: Record<string, string>; devDependencies?: Record<string, string>; scripts?: Record<string, string>; jest?: unknown } | null;
  files: Set<string>;
}

async function readDir(dir: string): Promise<Package> {
  const names = new Set((await readdir(dir).catch(() => [] as string[])));
  const text = names.has("package.json") ? await readText(join(dir, "package.json")) : null;
  let json: Package["json"] = null;
  try {
    json = text ? (JSON.parse(text) as Package["json"]) : null;
  } catch {
    json = null;
  }
  return { json: json, files: names };
}

const hasFile = (p: Package, re: RegExp) => [...p.files].some((f) => re.test(f));

/**
 * What runner a folder declares for a test file, or `null` when it declares none. `strong`: the folder holds the runner's
 * configuration (which files it runs, how), not only a dependency on it: a monorepo package that merely lists `vitest` in its
 * scripts is run from the folder whose configuration includes it.
 */
async function runnerAt(dir: string, p: Package, file: string): Promise<{ kind: Kind; strong: boolean } | null> {
  const weak = (kind: Kind) => ({ kind: kind, strong: false });
  const strong = (kind: Kind) => ({ kind: kind, strong: true });
  if (JS_FILE.test(file)) {
    const deps = { ...p.json?.dependencies, ...p.json?.devDependencies };
    const scripts = Object.values(p.json?.scripts ?? {}).join("\n");
    if (hasFile(p, /^vitest\.(config|workspace)\./)) return strong("vitest");
    for (const f of p.files) if (/^vite\.config\./.test(f) && /\btest\s*:/.test((await readText(join(dir, f))) ?? "")) return strong("vitest");
    if (hasFile(p, /^jest\.config\./) || p.json?.jest !== undefined) return strong("jest");
    if ("vitest" in deps || /\bvitest\b/.test(scripts)) return weak("vitest");
    if ("jest" in deps || /\bjest\b/.test(scripts)) return weak("jest");
    return null;
  }
  if (file.endsWith(".php")) {
    const composer = p.files.has("composer.json") ? (await readText(join(dir, "composer.json"))) ?? "" : "";
    if (/pestphp\/pest/.test(composer) || (await exists(join(dir, "tests/Pest.php")))) return weak("pest");
    if (/phpunit\/phpunit/.test(composer) || hasFile(p, /^phpunit\.xml(\.dist)?$/)) return weak("phpunit");
    return null;
  }
  if (file.endsWith(".py")) {
    if (hasFile(p, /^(pytest\.ini|conftest\.py)$/)) return weak("pytest");
    for (const f of ["pyproject.toml", "tox.ini", "setup.cfg", "requirements.txt", "requirements-dev.txt", "Pipfile"]) {
      if (p.files.has(f) && /pytest/.test((await readText(join(dir, f))) ?? "")) return weak("pytest");
    }
    return null;
  }
  if (file.endsWith(".go")) return p.files.has("go.mod") ? weak("go") : null;
  return null;
}

/** Binary of a runner, looked up from the folder to the repo root (a monorepo hoists them). Never downloaded. */
async function localBin(dir: string, root: string, folder: "node_modules/.bin" | "vendor/bin", name: string): Promise<string | null> {
  const names = WIN ? [`${name}.cmd`, `${name}.bat`, `${name}.exe`, name] : [name];
  for (let d = resolve(dir); ; d = dirname(d)) {
    for (const n of names) if (await isFile(join(d, folder, n))) return join(d, folder, n);
    if (d === resolve(root) || dirname(d) === d) return null;
  }
}

function resolvesFrom(dir: string, id: string): string | null {
  try {
    return createRequire(join(dir, "package.json")).resolve(id);
  } catch {
    return null;
  }
}

const versionOf = async (dir: string, pkg: string): Promise<string | null> => {
  const file = resolvesFrom(dir, `${pkg}/package.json`);
  if (!file) return null;
  try {
    return (JSON.parse((await readText(file)) ?? "{}") as { version?: string }).version ?? null;
  } catch {
    return null;
  }
};

const probe = (program: string, args: string[], cwd: string): { ok: boolean; out: string } => {
  try {
    const r = spawnSync(program, args, { cwd, encoding: "utf8", timeout: 20_000 });
    return { ok: r.status === 0, out: String(r.stdout ?? "") };
  } catch {
    return { ok: false, out: "" };
  }
};

async function pythonFor(dir: string, root: string): Promise<{ program: string; cov: boolean } | null> {
  const venv = WIN ? ["Scripts/python.exe"] : ["bin/python"];
  const candidates: string[] = [];
  for (const base of [dir, root]) for (const v of [".venv", "venv"]) for (const b of venv) candidates.push(join(base, v, b));
  candidates.push(...(WIN ? ["python", "py"] : ["python3", "python"]));
  for (const c of candidates) {
    if (isAbsolute(c) && !(await exists(c))) continue;
    if (!probe(c, ["-c", "import pytest"], dir).ok) continue;
    return { program: c, cov: probe(c, ["-c", "import pytest_cov"], dir).ok };
  }
  return null;
}

interface Group {
  dir: string;
  kind: Kind;
  files: string[];
  engine?: LoadedEngine;
}

/** One test file's runner: the nearest folder upward (up to the root) that holds its configuration, else the nearest that declares it. */
async function groupOf(root: string, file: string): Promise<{ dir: string; kind: Kind } | null> {
  let nearest: { dir: string; kind: Kind } | null = null;
  for (let d = dirname(join(root, file)); ; d = dirname(d)) {
    const found = await runnerAt(d, await readDir(d), file);
    if (found?.strong) return { dir: d, kind: found.kind };
    if (found && !nearest) nearest = { dir: d, kind: found.kind };
    if (resolve(d) === resolve(root) || dirname(d) === d) break;
  }
  if (nearest) return nearest;
  // No folder declares it: the file's own language still says which runner could run it.
  if (file.endsWith(".py")) return { dir: root, kind: "pytest" };
  if (file.endsWith(".php") && (await localBin(root, root, "vendor/bin", "phpunit"))) return { dir: root, kind: "phpunit" };
  return null;
}

/** The Go test functions of a file. */
const goFuncs = async (file: string): Promise<string[]> => [...((await readText(file)) ?? "").matchAll(/^func\s+(Test\w*)\s*\(/gm)].map((m) => m[1]!);

/** Programs that run the tests of another language: the Node of the project changes nothing for them. */
const NOT_NODE = /^(?:php|composer|phpunit|pest|python[\d.]*|pytest|uv|poetry|tox|go|java|mvnw?|gradlew?|dotnet|cargo|ruby|bundle|rspec|rake|mix|swift|dart|flutter|sbt)$/i;

/**
 * Gives each plan the Node its project asks for, whoever wrote its command: FlowBrain, the project profile or the registry.
 * Asked again right before running: it may have been installed since it was shown.
 */
export async function withNode<P extends TestPlan>(plans: P[]): Promise<P[]> {
  for (const p of plans) {
    delete p.node;
    const program = p.program.split(/[\\/]/).pop()!.replace(/\.(?:cmd|bat|exe|sh)$/i, "");
    if (!["vitest", "jest", "custom"].includes(p.kind) || (p.kind === "custom" && NOT_NODE.test(program))) continue;
    const node = await projectNode(p.folder, p.root);
    if (node) p.node = node;
  }
  return plans;
}

export async function planTests(...args: Parameters<typeof planRun>): Promise<TestPlan | { why: string }> {
  const p = await planRun(...args);
  if (!("why" in p)) await withNode([p]);
  return p;
}

async function planRun(folder: string, tests: string[], options: { out: string; custom?: ReviewSettings["commands"][string]; engines?: LoadedEngine[] }): Promise<TestPlan | { why: string }> {
  const root = resolve(folder);
  const files = [...new Set(tests.map(toPosix))].sort();
  if (!files.length) return { why: "the change has no test files to run" };
  const out = resolve(options.out);
  await mkdir(out, { recursive: true, mode: 0o700 }).catch(() => undefined);

  if (options.custom) {
    const words = splitWords(options.custom.run);
    if (!words.length) return { why: "the command configured for this repo is empty" };
    const args = words.slice(1).flatMap((w) => (w === "{files}" ? files : [w]));
    const program = words[0]!;
    return {
      command: [program, ...args].map(quote).join(" "),
      folder: root,
      program,
      args,
      results: options.custom.results ? { file: resolve(root, options.custom.results), format: "junit" } : null,
      coverage: options.custom.coverage ? resolve(root, options.custom.coverage) : null,
      kind: "custom",
      notices: ["Runs the command configured for this repo in the registry (`review.commands`)."],
      root,
      tests: files,
      ...(options.custom.coverage ? {} : { noCoverage: "the configured command names no coverage report" }),
    };
  }

  const groups = new Map<string, Group>();
  const unknown: string[] = [];
  // The engines of the profile that still describe this code: another branch may run its tests with something else.
  const engines: LoadedEngine[] = [], gone: string[] = [];
  for (const x of options.engines ?? []) {
    if (!files.some((f) => runsFile(x, f))) continue;
    const why = await outdatedIn(x, root);
    if (why) gone.push(`The profile of ${x.ref.repo} says how these tests run (${x.ref.name}), but it does not describe this code: ${why}. It was not used: study its tests again.`);
    else engines.push(x);
  }
  const engineFor = (f: string) => engines.find((x) => x.ref.approved && runsFile(x, f)) ?? engines.find((x) => runsFile(x, f));
  for (const f of files) {
    const x = engineFor(f);
    // An approved one goes first; what FlowBrain recognizes by itself needs no approval; and then the one to approve.
    const own = x && { dir: resolve(root, x.prefix, x.engine.folder ?? "."), kind: "custom" as const, engine: x };
    const g: Omit<Group, "files"> | null = own && x.ref.approved ? own : ((await groupOf(root, f)) ?? own ?? null);
    if (!g) {
      unknown.push(f);
      continue;
    }
    const key = `${g.dir}\0${g.kind}\0${g.engine ? `${g.engine.ref.repo}/${g.engine.ref.id}` : ""}`;
    const cur = groups.get(key) ?? { ...g, files: [] };
    cur.files.push(f);
    groups.set(key, cur);
  }
  if (!groups.size) return { why: gone[0] ?? `no test runner was recognized for ${unknown.join(", ")}` };

  // The runner with the most files runs; the rest are said by name. Prefer one that can actually start.
  const ranked = [...groups.values()].sort((a, b) => b.files.length - a.files.length || (a.dir < b.dir ? -1 : 1));
  let chosen: Group | null = null;
  let plan: TestPlan | { why: string } | null = null;
  let firstWhy: { why: string } | null = null;
  for (const g of ranked) {
    let p = await planGroup(root, out, g);
    // Recognized, but it cannot start here: the one the profile declares may.
    if ("why" in p && !g.engine) {
      const x = engineFor(g.files[0]!);
      if (x && g.files.every((f) => runsFile(x, f))) p = await planEngine(root, out, x, g.files);
    }
    if ("why" in p) {
      firstWhy ??= p;
      continue;
    }
    chosen = g;
    plan = p;
    break;
  }
  if (!chosen || !plan || "why" in plan) return firstWhy ?? { why: "no test runner could be started" };
  for (const g of ranked) {
    if (g === chosen) continue;
    (plan.leftOut ??= []).push(...g.files);
    plan.notices.push(`${LEFT_OUT} to another ${g.kind} package or runner (${rel(root, g.dir)}): ${g.files.join(", ")}.`);
  }
  plan.notices.push(...gone);
  if (unknown.length) plan.notices.push(`Left out, no test runner was recognized for them: ${unknown.join(", ")}.`);
  return plan;
}

const LEFT_OUT = "Left out, they belong";

/** Every run the tests of a change need: one for each package and runner (a monorepo has several). */
export async function planAll(folder: string, tests: string[], options: Parameters<typeof planTests>[2]): Promise<{ plans: TestPlan[]; notices: string[] } | { why: string }> {
  const plans: TestPlan[] = [];
  const notices: string[] = [];
  for (let left = tests; left.length; ) {
    const p = await planTests(folder, left, { ...options, out: join(options.out, String(plans.length)) });
    if ("why" in p) {
      if (!plans.length) return p;
      notices.push(`These tests do not run: ${left.join(", ")} (${p.why}).`);
      break;
    }
    plans.push(p);
    // What it leaves out is planned in the next round: it is not left out of the run.
    notices.push(...p.notices.filter((n) => !n.startsWith(LEFT_OUT)));
    left = p.leftOut ?? [];
  }
  return plans.length ? { plans, notices: [...new Set(notices)] } : { why: "the change has no test files to run" };
}

/** What will run, as it is shown before: each command with its folder when there are several. */
export function describePlans(plans: TestPlan[]): { command: string; folder: string; node?: NonNullable<TestRunState["node"]>; engines?: TestEngineRef[] } {
  const engines = plans.flatMap((p) => (p.engine ? [p.engine] : []));
  // One that is missing goes first: it is what the person has to know.
  const n = (plans.find((p) => p.node && !p.node.found) ?? plans.find((p) => p.node))?.node, node = { ...(n ? { node: { asked: n.asked, from: n.from, version: n.version, found: n.found } } : {}), ...(engines.length ? { engines } : {}) };
  if (plans.length === 1) return { command: plans[0]!.command, folder: plans[0]!.folder, ...node };
  return { ...node, command: plans.map((p) => `cd ${quote(rel(p.root, p.folder))} && ${p.command}`).join("; "), folder: plans[0]!.root };
}

export interface AllTestsResult {
  state: TestRunState;
  results: TestResultsMap | null;
  /** The report of each run, with the folder of the repo it ran in: its relative paths go from there. */
  coverage: Array<{ file: string; base: string }>;
  coverageWhy?: string;
}

/** Runs them one after the other and joins what they say. A run that fails does not stop the next one; cancelling stops them all. */
export function runAll(plans: TestPlan[], options: { run?: typeof runTests; onOutput?: (tail: string) => void } = {}): { done: Promise<AllTestsResult>; cancel(): void } {
  const start = options.run ?? runTests;
  let current: { cancel(): void } | null = null;
  let cancelled = false;
  const done = (async () => {
    const all: TestRunResult[] = [];
    const coverage: AllTestsResult["coverage"] = [];
    for (const p of plans) {
      if (cancelled) break;
      const r = start(p, options.onOutput ? { onOutput: options.onOutput } : {});
      current = r;
      const res = await r.done;
      all.push(res);
      const base = rel(p.root, p.folder);
      if (res.coverageFile) coverage.push({ file: res.coverageFile, base: base === "." ? "" : base });
    }
    const sum = (k: "passed" | "failed" | "skipped") => all.reduce((n, r) => n + r.state[k], 0);
    const results: TestResultsMap = new Map();
    for (const r of all) for (const [f, xs] of r.results ?? []) results.set(f, [...(results.get(f) ?? []), ...xs]);
    const output = all.flatMap((r) => (r.state.output ? [r.state.output] : [])).join("\n");
    const why = [...new Set(all.flatMap((r) => (r.coverageWhy ? [r.coverageWhy] : [])))].join("; ");
    const out = all.flatMap((r) => (r.state.blocked ? [r.state.blocked] : []));
    const blocked = out.length ? { blocked: { files: out.reduce((n, b) => n + b.files, 0), packages: [...new Set(out.flatMap((b) => b.packages))].sort() } } : {};
    const first = all[0]!.state, last = all.at(-1)!.state;
    const state: TestRunState = {
      ...first, ...describePlans(plans), ...(last.finished ? { finished: last.finished } : {}),
      status: all.some((r) => r.state.status === "failed") ? "failed" : first.status,
      passed: sum("passed"), failed: sum("failed"), skipped: sum("skipped"), ...blocked, ...(output ? { output } : {}),
    };
    return { state, results: all.some((r) => r.results) ? results : null, coverage, ...(why ? { coverageWhy: why } : {}) };
  })();
  return { done, cancel: () => { cancelled = true; current?.cancel(); } };
}

/** The run an engine of the project profile declares, for these files. */
async function planEngine(root: string, out: string, x: LoadedEngine, files: string[]): Promise<TestPlan> {
  const e = x.engine, folder = resolve(root, x.prefix, e.folder ?? ".");
  const targets = await Promise.all(files.map(async (f) => targetOf(e, rel(folder, join(root, f)), (await readText(join(root, f))) ?? "")));
  const words = engineWords(e, targets, out), at = (p: string) => (p.startsWith("{out}/") ? join(out, p.slice(6)) : join(folder, p));
  let program = words[0]!;
  // A script of the repo (`./mvnw`), by its whole path: what it means does not depend on where the process starts.
  if (/[\\/]/.test(program) && !isAbsolute(program)) {
    program = join(folder, program);
    if (WIN) for (const end of [".cmd", ".bat", ".exe"]) if (await isFile(program + end)) { program += end; break; }
  }
  const notices: string[] = [];
  if (!e.some) notices.push(`${e.engine} cannot run only some tests, as its profile says: it runs them all.`);
  const { format, path } = e.results;
  let results: TestPlan["results"];
  if (format === "none") results = { file: "", format };
  else if (!path) results = { file: join(out, "stdout.txt"), format, stdout: true };
  else if (/[*?|]/.test(path)) {
    // The folder before the first wildcard is where they are looked for.
    const parts = path.split("/"), first = parts.findIndex((p) => /[*?|]/.test(p));
    results = { file: at(parts.slice(0, first).join("/") || "."), format, pattern: parts.slice(first).join("/") };
    if (path.startsWith("{out}/") && first === 1) results.file = out;
  } else results = { file: at(path), format };
  const goTests: Record<string, string> = {};
  if (format === "go") for (const f of files) for (const fn of await goFuncs(join(root, f))) goTests[fn] = f;
  return {
    command: words.map(quote).join(" "), folder, program, args: words.slice(1), results, coverage: e.coverage ? at(e.coverage) : null, kind: "custom", notices, root, tests: files, engine: x.ref,
    ...(e.coverage ? {} : { noCoverage: "its profile names no coverage report" }), ...(format === "go" ? { goTests } : {}),
  };
}

async function planGroup(root: string, out: string, g: Group): Promise<TestPlan | { why: string }> {
  if (g.engine) return planEngine(root, out, g.engine, g.files);
  const dir = g.dir;
  const own = g.files.map((f) => rel(dir, join(root, f)));
  const notices: string[] = [];
  const at = rel(root, dir);
  const base = { folder: dir, root, tests: g.files, kind: g.kind, notices };
  const show = (program: string, args: string[]) => [WIN ? program : (isAbsolute(program) && program.startsWith(root) ? rel(dir, program) : program), ...args].map(quote).join(" ");

  if (g.kind === "vitest" || g.kind === "jest") {
    const bin = await localBin(dir, root, "node_modules/.bin", g.kind);
    if (!bin) return { why: `${g.kind} is declared by ${at === "." ? "the repo" : at} but its binary is not in node_modules/.bin: install the dependencies (FlowBrain never downloads a runner)` };
    const resultsFile = join(out, "results.json");
    const coverageDir = join(out, "coverage");
    let args: string[];
    let noCoverage: string | undefined;
    if (g.kind === "vitest") {
      args = ["run", ...own, "--reporter=json", `--outputFile=${resultsFile}`];
      const provider = ["@vitest/coverage-v8", "@vitest/coverage-istanbul"].find((p) => resolvesFrom(dir, `${p}/package.json`));
      if (provider) args.push("--coverage.enabled", "--coverage.reporter=lcov", `--coverage.reportsDirectory=${coverageDir}`, "--coverage.reportOnFailure");
      else {
        const major = ((await versionOf(dir, "vitest")) ?? "").split(".")[0];
        const need = `@vitest/coverage-v8${major ? `@${major}` : ""}`;
        noCoverage = `vitest has no coverage provider installed: add ${need} as a dev dependency to measure coverage`;
        notices.push(`No coverage: ${noCoverage}.`);
      }
    } else {
      args = ["--json", `--outputFile=${resultsFile}`, "--coverage", "--coverageReporters=lcov", `--coverageDirectory=${coverageDir}`, "--runTestsByPath", ...own];
    }
    return { ...base, command: show(bin, args), program: bin, args, results: { file: resultsFile, format: "jest" }, coverage: noCoverage ? null : join(coverageDir, "lcov.info"), ...(noCoverage ? { noCoverage } : {}) };
  }

  if (g.kind === "phpunit" || g.kind === "pest") {
    const bin = await localBin(dir, root, "vendor/bin", g.kind);
    if (!bin) return { why: `${g.kind} is declared by ${at === "." ? "the repo" : at} but vendor/bin/${g.kind} is missing: run composer install` };
    if (!probe("php", ["-v"], dir).ok) return { why: "php was not found in the PATH" };
    const junit = join(out, "junit.xml");
    const clover = join(out, "clover.xml");
    const args = ["--log-junit", junit];
    let noCoverage: string | undefined;
    if (/xdebug|pcov/i.test(probe("php", ["-m"], dir).out)) args.push("--coverage-clover", clover);
    else {
      noCoverage = "php has neither xdebug nor pcov: no code coverage driver";
      notices.push(`No coverage: ${noCoverage}.`);
    }
    if (own.length === 1) args.push(own[0]!);
    else {
      const names = own.map((f) => (f.split("/").pop() ?? f).replace(/\.php$/, "").replace(/[^\w]/g, "\\$&"));
      args.push("--filter", `/\\\\(${names.join("|")})::|^(${names.join("|")})::/`);
      notices.push(`${g.kind} takes one file at a time, so the run is filtered by class name (${names.join(", ")}): a class with the same name in another file would run too.`);
    }
    return { ...base, command: show(bin, args), program: bin, args, results: { file: junit, format: "junit" }, coverage: noCoverage ? null : clover, ...(noCoverage ? { noCoverage } : {}) };
  }

  if (g.kind === "pytest") {
    const py = await pythonFor(dir, root);
    if (!py) return { why: "pytest is not installed for the python of this project (looked for .venv, venv and the python in the PATH)" };
    const junit = join(out, "junit.xml");
    const cov = join(out, "coverage.xml");
    const args = ["-m", "pytest", ...own, `--junitxml=${junit}`];
    let noCoverage: string | undefined;
    if (py.cov) args.push("--cov", `--cov-report=xml:${cov}`);
    else {
      noCoverage = "pytest-cov is not installed: add it to measure coverage";
      notices.push(`No coverage: ${noCoverage}.`);
    }
    return { ...base, command: show(py.program, args), program: py.program, args, results: { file: junit, format: "junit" }, coverage: noCoverage ? null : cov, ...(noCoverage ? { noCoverage } : {}) };
  }

  // go
  if (!probe("go", ["version"], dir).ok) return { why: "go was not found in the PATH" };
  const profile = join(out, "coverage.out");
  const pkgs = [...new Set(own.map((f) => (dirname(f) === "." ? "." : `./${dirname(f)}`)))].sort();
  const goTests: Record<string, string> = {};
  for (const f of g.files) for (const fn of await goFuncs(join(root, f))) goTests[fn] = f;
  const names = Object.keys(goTests);
  const args = ["test", "-json", "-count=1", `-coverprofile=${profile}`, ...(names.length ? ["-run", `^(${names.join("|")})$`] : []), ...pkgs];
  return { ...base, command: show("go", args), program: "go", args, results: { file: join(out, "go-test.json"), format: "go", stdout: true }, coverage: profile, goTests };
}

// ---------------------------------------------------------------------------------------------------------------------
// Results

/** A path from a runner, relative to the repo root (posix). */
function fromRoot(plan: Pick<TestPlan, "root" | "folder">, p: string): string {
  const abs = isAbsolute(p) ? p : resolve(plan.folder, p);
  const direct = toPosix(relative(plan.root, abs));
  if (!direct.startsWith("..")) return direct;
  // The runner reports real paths: a root reached through a link (a temporary folder on macOS) still has to match.
  try {
    const inReal = toPosix(relative(realpathSync(plan.root), abs));
    return inReal.startsWith("..") ? direct : inReal;
  } catch {
    return direct;
  }
}

/** Without the folder where it ran: a temporary copy means nothing to whoever reads the error. */
function local(s: string, plan: Pick<TestPlan, "root">): string {
  let real = plan.root;
  try { real = realpathSync(plan.root); } catch { /* as it was given */ }
  for (const r of [...new Set([real, plan.root, toPosix(real), toPosix(plan.root)])].sort((a, b) => b.length - a.length)) s = s.split(`file://${r}/`).join("").split(`${r}/`).join("").split(`${r}\\`).join("");
  return s;
}
const clean = (s: string) => maskSecrets(stripAnsi(s)).trim().slice(0, 4000);
type Entry = { name: string; result: "passed" | "failed" | "skipped" | "blocked"; error?: string; blocked?: string };
const add = (map: TestResultsMap, file: string, e: Entry) => {
  const list = map.get(file) ?? [];
  list.push(e);
  map.set(file, list);
};

function readJest(text: string, plan: TestPlan): TestResultsMap | null {
  let j: { testResults?: Array<{ name?: string; status?: string; message?: string; assertionResults?: Array<{ fullName?: string; title?: string; status?: string; failureMessages?: string[] }> }> };
  try {
    j = JSON.parse(text) as typeof j;
  } catch {
    return null;
  }
  if (!Array.isArray(j.testResults)) return null;
  const map: TestResultsMap = new Map();
  for (const f of j.testResults) {
    const file = fromRoot(plan, f.name ?? "");
    const list = f.assertionResults ?? [];
    for (const a of list) {
      const result = a.status === "passed" ? "passed" : a.status === "failed" ? "failed" : "skipped";
      const error = a.failureMessages?.length ? clean(local(a.failureMessages.join("\n"), plan)) : "";
      add(map, file, { name: a.fullName || a.title || "(unnamed)", result: result, ...(error ? { error } : {}) });
    }
    // A suite that could not even start (syntax error, missing import) has no assertions: it is one failure.
    if (!list.length && f.status === "failed") add(map, file, { name: FILE_DID_NOT_RUN, result: "failed", error: clean(local(f.message ?? "the test file failed before running its tests", plan)) });
  }
  return map;
}

const entities = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
const attrsOf = (s: string) => Object.fromEntries([...s.matchAll(/([\w:.-]+)\s*=\s*"([^"]*)"|([\w:.-]+)\s*=\s*'([^']*)'/g)].map((m) => [m[1] ?? m[3]!, entities(m[2] ?? m[4] ?? "")]));

/** The pytest `classname` (`tests.test_x.TestY`) as one of the test files that run. */
function fileOfClass(cls: string, tests: string[]): string | null {
  // `shop.PayTest$Nested` and `Shop.Tests.PayTests+Nested` are in the file of their outer class.
  const parts = cls.replace(/[$+].*$/, "").split(".");
  for (const end of [parts.join("/"), parts.at(-1)!]) {
    const hits = tests.filter((t) => !t.endsWith(".py") && (`/${t}`).replace(/\.[^./]+$/, "").endsWith(`/${end}`));
    if (hits.length === 1) return hits[0]!;
  }
  for (let k = parts.length; k >= 1; k--) {
    const p = `${parts.slice(0, k).join("/")}.py`;
    const hit = tests.find((t) => t === p || t.endsWith(`/${p}`));
    if (hit) return hit;
  }
  return null;
}

/** A minimal JUnit XML reader: the `testcase` elements, their outcome and the file they say they come from. */
function readJunit(xml: string, plan: TestPlan): TestResultsMap | null {
  if (!/<testsuites?\b/.test(xml)) return null;
  const suites = [...xml.matchAll(/<testsuite\b([^>]*)>/g)].map((m) => ({ at: m.index ?? 0, file: attrsOf(m[1]!)["file"] }));
  const map: TestResultsMap = new Map();
  for (const m of xml.matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const a = attrsOf(m[1]!);
    const body = m[2] ?? "";
    const suiteFile = [...suites].reverse().find((s) => s.at < (m.index ?? 0))?.file;
    const raw = a["file"] ?? suiteFile;
    const file = raw ? fromRoot(plan, raw) : ((a["classname"] ? fileOfClass(a["classname"], plan.tests) : null) ?? a["classname"] ?? "(unknown)");
    const bad = /<(failure|error)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/.exec(body);
    const skipped = /<skipped\b/.test(body);
    // Gradle writes `pays()`.
    const name = (a["name"] || a["classname"] || "(unnamed)").replace(/\(\)$/, "");
    if (bad) {
      const info = attrsOf(bad[2] ?? "");
      const error = clean(local([info["message"], entities(bad[3] ?? "")].filter(Boolean).join("\n"), plan));
      add(map, file, { name: name, result: "failed", ...(error ? { error } : {}) });
    } else add(map, file, { name: name, result: skipped ? "skipped" : "passed" });
  }
  return map;
}

/** The results `dotnet test --logger trx` leaves: each test with its class, which says its file. */
function readTrx(xml: string, plan: TestPlan): TestResultsMap | null {
  if (!/<TestRun\b/.test(xml)) return null;
  const classes = new Map<string, string>();
  for (const m of xml.matchAll(/<UnitTest\b([^>]*)>([\s\S]*?)<\/UnitTest>/g)) {
    const at = /<TestMethod\b([^>]*)>/.exec(m[2]!);
    if (at) classes.set(attrsOf(m[1]!)["id"] ?? "", attrsOf(at[1]!)["className"]?.split(",")[0] ?? "");
  }
  const map: TestResultsMap = new Map();
  for (const m of xml.matchAll(/<UnitTestResult\b([^>]*?)(?:\/>|>([\s\S]*?)<\/UnitTestResult>)/g)) {
    const a = attrsOf(m[1]!), cls = classes.get(a["testId"] ?? "") ?? "", full = a["testName"] ?? "(unnamed)";
    const name = cls && full.startsWith(`${cls}.`) ? full.slice(cls.length + 1) : full;
    const file = (cls ? fileOfClass(cls, plan.tests) : null) ?? (cls || "(unknown)");
    const error = a["outcome"] === "Failed" ? clean(local(entities(/<Message>([\s\S]*?)<\/Message>/.exec(m[2] ?? "")?.[1] ?? ""), plan)) : "";
    add(map, file, { name, result: a["outcome"] === "Passed" ? "passed" : a["outcome"] === "Failed" ? "failed" : "skipped", ...(error ? { error } : {}) });
  }
  return map;
}

/** The JSON of RSpec (`--format json`), also with something printed before it. */
function readRspec(text: string, plan: TestPlan): TestResultsMap | null {
  let j: { examples?: Array<{ file_path?: string; description?: string; full_description?: string; status?: string; exception?: { message?: string } }> };
  try {
    j = JSON.parse(text.slice(Math.max(0, text.indexOf('{"version"')), text.lastIndexOf("}") + 1)) as typeof j;
  } catch {
    return null;
  }
  if (!Array.isArray(j.examples)) return null;
  const map: TestResultsMap = new Map();
  for (const x of j.examples) {
    const error = x.exception?.message ? clean(local(x.exception.message, plan)) : "";
    add(map, fromRoot(plan, x.file_path ?? ""), { name: x.full_description || x.description || "(unnamed)", result: x.status === "passed" ? "passed" : x.status === "failed" ? "failed" : "skipped", ...(error ? { error } : {}) });
  }
  return map;
}

function readGo(text: string, plan: TestPlan): TestResultsMap | null {
  const tests = new Map<string, { result: Entry["result"] | null; out: string[] }>();
  let seen = false;
  for (const line of text.split("\n")) {
    if (!line.trim().startsWith("{")) continue;
    let e: { Action?: string; Package?: string; Test?: string; Output?: string };
    try {
      e = JSON.parse(line) as typeof e;
    } catch {
      continue;
    }
    seen = true;
    if (!e.Test) continue;
    const key = `${e.Package ?? ""}\0${e.Test}`;
    const cur = tests.get(key) ?? { result: null, out: [] };
    if (e.Action === "output" && e.Output) cur.out.push(e.Output);
    else if (e.Action === "pass") cur.result = "passed";
    else if (e.Action === "fail") cur.result = "failed";
    else if (e.Action === "skip") cur.result = "skipped";
    tests.set(key, cur);
  }
  if (!seen) return null;
  const map: TestResultsMap = new Map();
  for (const [key, t] of tests) {
    const name = key.split("\0")[1]!;
    const file = plan.goTests?.[name.split("/")[0]!];
    if (!file || !t.result) continue;
    const error = t.result === "failed" ? clean(local(t.out.join(""), plan)) : "";
    add(map, file, { name: name, result: t.result, ...(error ? { error } : {}) });
  }
  return map;
}

async function readResults(plan: TestPlan, since: number): Promise<TestResultsMap | null> {
  if (!plan.results) return null;
  const { file, format, pattern } = plan.results;
  const read = { jest: readJest, go: readGo, trx: readTrx, rspec: readRspec, junit: readJunit, none: () => null }[format];
  // A file of an earlier run must not pass for one of this: those of the repo are not deleted, they are told by their date.
  const fresh = async (p: string) => (await stat(p).then((s) => s.mtimeMs >= since - 2000, () => false)) ? readText(p) : null;
  if (pattern === undefined) {
    const text = await fresh(file);
    return text === null ? null : read(text, plan);
  }
  const all: TestResultsMap = new Map();
  let some = false;
  const names = (await readdir(file, { recursive: true }).catch(() => [] as string[])).map(toPosix).filter((n) => matches(pattern, n, true)).sort();
  for (const n of names) {
    const text = await fresh(join(file, n)), one = text === null ? null : read(text, plan);
    if (!one) continue;
    some = true;
    for (const [f, xs] of one) all.set(f, [...(all.get(f) ?? []), ...xs]);
  }
  return some ? all : null;
}

/**
 * Tells what fails from what could not run. A file that falls on an import of a package the project declares is not wrong:
 * the package is not installed (the branch needs another one than the active branch). With one missing, a file that falls
 * with no reason of its own and uses it fell for the same.
 */
async function setBlocked(plan: TestPlan, results: TestResultsMap): Promise<{ files: number; packages: string[] } | null> {
  if (plan.kind !== "vitest" && plan.kind !== "jest") return null;
  const declared = await declaredPackages(plan.folder, plan.root), packages = new Set<string>(), files = new Set<string>();
  const block = (file: string, t: Entry, p: string) => { t.result = "blocked"; t.blocked = p; packages.add(p); files.add(file); };
  for (const [file, list] of results) for (const t of list) {
    const p = t.result === "failed" && t.error ? missingImport(t.error) : null;
    if (p && declared.has(p)) block(file, t, p);
  }
  if (packages.size) for (const [file, list] of results) {
    const t = list[0];
    if (list.length !== 1 || t!.result !== "failed" || t!.name !== FILE_DID_NOT_RUN) continue;
    const body = await readText(join(plan.root, file)), p = [...packages].find((x) => body?.includes(`"${x}`) || body?.includes(`'${x}`));
    if (p) block(file, t!, p);
  }
  return files.size ? { files: files.size, packages: [...packages].sort() } : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Run

export const NEVER_INSTALL = { pnpm_config_verify_deps_before_run: "false", npm_config_verify_deps_before_run: "false", UV_NO_SYNC: "1" };
const TAIL = 8 * 1024;
const DEFAULT_TIMEOUT = 20 * 60_000;

export function runTests(plan: TestPlan, options: { timeoutMs?: number; onOutput?: (tail: string) => void } = {}): { done: Promise<TestRunResult>; cancel(): void } {
  const started = new Date();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT;
  let raw = "";
  let cancelled = false;
  let timedOut = false;
  let child: ChildProcess | null = null;
  let timer: NodeJS.Timeout | null = null;
  let settle!: (r: TestRunResult) => void;
  const done = new Promise<TestRunResult>((ok) => (settle = ok));

  const tail = () => maskSecrets(stripAnsi(raw)).slice(-TAIL);
  const feed = (text: string) => {
    raw = (raw + text).slice(-TAIL * 4);
    try {
      options.onOutput?.(tail());
    } catch {
      /* a listener never stops the run */
    }
  };
  const failed = (why: string): TestRunResult => ({
    state: { status: "failed", command: plan.command, folder: plan.folder, why, started: started.toISOString(), finished: new Date().toISOString(), passed: 0, failed: 0, skipped: 0, ...(raw ? { output: tail() } : {}) },
    results: null,
    coverageFile: null,
    coverageWhy: why,
  });

  // A report or a result left by an earlier run must never pass for this one.
  if (!plan.engine) for (const f of [plan.results?.file, plan.coverage]) if (f) try { rmSync(f, { force: true }); } catch { /* not there */ }

  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^VITEST/i.test(k)) env[k] = v;
  Object.assign(env, { CI: "1", FORCE_COLOR: "0", NO_COLOR: "1" });
  // Running the tests never installs. `pnpm exec` and `uv run` do it by themselves when the folder is not the one that was
  // installed, and in a copy, whose dependencies are links, they would write over the person's.
  Object.assign(env, NEVER_INSTALL);
  if (plan.node?.bin) {
    // On Windows the variable may be written `Path`: two of them would leave the old one in charge.
    const key = Object.keys(env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
    env[key] = plan.node.bin + delimiter + (env[key] ?? "");
  }

  const stop = () => {
    if (!child) return;
    const pid = child.pid;
    if (!WIN && pid) {
      try {
        process.kill(-pid, "SIGTERM");
        setTimeout(() => {
          try {
            process.kill(-pid, "SIGKILL");
          } catch {
            /* already gone */
          }
        }, 3000).unref();
        return;
      } catch {
        /* no group: the child alone */
      }
    }
    killChild(child);
  };

  let stdout: ReturnType<typeof createWriteStream> | null = null;
  let lines = "";
  try {
    child = spawnCommand(plan.program, plan.args, { cwd: plan.folder, env, stdio: ["ignore", "pipe", "pipe"], detached: !WIN });
    const events = plan.results?.format === "go";
    if (plan.results && (plan.results.stdout || (events && plan.results.pattern === undefined && !plan.engine))) stdout = createWriteStream(plan.results.file);
    child.stdout?.on("data", (b: Buffer) => {
      if (stdout) {
        stdout.write(b);
        if (!events) return feed(b.toString());
        // `go test -json` is one event per line: the tail shows what the tests printed, not the JSON.
        lines += b.toString();
        const parts = lines.split("\n");
        lines = parts.pop() ?? "";
        for (const l of parts) {
          try {
            const e = JSON.parse(l) as { Action?: string; Output?: string };
            if (e.Action === "output" && e.Output) feed(e.Output);
          } catch {
            feed(l + "\n");
          }
        }
      } else feed(b.toString());
    });
    child.stderr?.on("data", (b: Buffer) => feed(b.toString()));
    timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeoutMs);
    timer.unref();
    child.on("error", (e) => {
      if (timer) clearTimeout(timer);
      settle(failed(`could not start ${plan.program}: ${e.message}`));
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      void (async () => {
        try {
          if (stdout) await new Promise<void>((ok) => stdout!.end(ok));
          if (cancelled) return settle(failed("the run was cancelled"));
          if (timedOut) return settle(failed(`the tests did not finish within ${timeoutMs >= 60_000 ? `${Math.round(timeoutMs / 60_000)} min` : `${Math.round(timeoutMs / 1000)} s`} and were stopped`));
          if (plan.results?.format === "none") {
            // It leaves nothing to read: whether it passed is all there is, and it is said like that.
            if (code !== 0) return settle(failed(`the tests did not pass (exit code ${code ?? "none"}), and this engine does not say which ones`));
            const why = "the tests passed, but this engine leaves no result of each one";
            return settle({ state: { status: "done", command: plan.command, folder: plan.folder, why, started: started.toISOString(), finished: new Date().toISOString(), passed: 0, failed: 0, skipped: 0 }, results: null, coverageFile: null, coverageWhy: why });
          }
          const results = await readResults(plan, started.getTime());
          if (!results) return settle(failed(`the runner ended (exit code ${code ?? "none"}) without leaving results${plan.results ? "" : ": no results file is configured for it"}`));
          const blocked = await setBlocked(plan, results);
          let passed = 0, bad = 0, skipped = 0;
          for (const list of results.values()) for (const t of list) if (t.result !== "blocked") t.result === "passed" ? passed++ : t.result === "failed" ? bad++ : skipped++;
          if (passed + bad + skipped === 0 && !blocked) return settle(failed(`the runner ran no tests (exit code ${code ?? "none"}): none of the requested files was picked up by its configuration`));
          let coverageFile: string | null = null;
          let coverageWhy: string | undefined;
          if (plan.coverage) {
            const s = await stat(plan.coverage).catch(() => null);
            if (s && s.mtimeMs >= started.getTime() - 2000) coverageFile = plan.coverage;
            else coverageWhy = "the runner left no coverage report (it may have stopped before writing it)";
          } else coverageWhy = plan.noCoverage ?? "this run measures no coverage";
          // The exit code is not read: a coverage threshold of the project makes it non-zero with every test green.
          settle({
            state: { status: "done", command: plan.command, folder: plan.folder, started: started.toISOString(), finished: new Date().toISOString(), passed: passed, failed: bad, skipped: skipped, ...(blocked ? { blocked } : {}), ...(bad && raw ? { output: tail() } : {}) },
            results: results,
            coverageFile: coverageFile,
            ...(coverageWhy ? { coverageWhy } : {}),
          });
        } catch (e) {
          settle(failed((e as Error).message));
        }
      })();
    });
  } catch (e) {
    settle(failed(`could not start ${plan.program}: ${(e as Error).message}`));
  }

  return {
    done: done,
    cancel: () => {
      if (cancelled) return;
      cancelled = true;
      stop();
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Coverage reports left in the clone

const REPORTS = ["coverage/lcov.info", "coverage/coverage-final.json", "clover.xml", "cobertura.xml", "coverage.xml", "build/logs/clover.xml", "target/site/jacoco/jacoco.xml", "coverage.out"];
const NOT_PACKAGES = new Set(["node_modules", "vendor", ".git", "coverage", "build", "dist", "target", "out", ".venv", "venv", "__pycache__"]);

/**
 * The newest coverage report a clone has, in the root or in a package of the first or second level (a monorepo), and whether it
 * is older than `notBefore` (made before the change's last commit, so it may not describe it).
 */
export async function findCoverageFile(folder: string, notBefore: Date): Promise<{ path: string; date: Date; stale: boolean } | null> {
  const root = resolve(folder);
  const dirs = [root];
  const level = async (dir: string, depth: number) => {
    for (const e of (await readdir(dir, { withFileTypes: true }).catch(() => [])).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (!e.isDirectory() || e.name.startsWith(".") || NOT_PACKAGES.has(e.name)) continue;
      dirs.push(join(dir, e.name));
      if (depth < 2) await level(join(dir, e.name), depth + 1);
    }
  };
  await level(root, 1);
  let best: { path: string; date: Date } | null = null;
  for (const d of dirs) {
    for (const r of REPORTS) {
      const p = join(d, r);
      const s = await stat(p).catch(() => null);
      if (s?.isFile() && (!best || s.mtime > best.date)) best = { path: p, date: s.mtime };
    }
  }
  return best ? { ...best, stale: best.date < notBefore } : null;
}
