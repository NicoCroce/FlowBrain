import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { cmp, commitOf, METHODS, readGraph, comparableRoute, compareRouteLists, profileNotices, profileSummary, PROFILE_REPORTS_DIR, readFrameworkRoutes, repoFolder, type BriefProfileReport, type Brain, type Registry, type RouteComparison } from "@flowbrain/core";
import { findRepoId, index, isTestFile, IS_CODE, readProfile, readRepo, slug } from "@flowbrain/parsers";
import { QUESTIONS_FILE, questionCounts, readBrainQuestions } from "./questions.js";

/**
 * The analysis plan (dec. 321): what a coordinator agent needs to split the full analysis into tasks for subagents. FlowBrain
 * does not launch or orchestrate anything: it says which repos need studying, how big each one is, how to group them in
 * waves that can run at the same time, and which features each specs task takes. The coordinator (the agent the person
 * opened) launches the subagents and reindexes each brain once per wave.
 */

export const DEFAULT_PARALLEL = 5;
export const DEFAULT_SPECS_BATCH = 6;

export type RepoStatus = "not_indexed" | "never_studied" | "profile_errors" | "stale" | "up_to_date" | "missing";

export interface PlanRepo {
  brain: string;
  repo: string;
  path: string;
  /** Code files (no tests, no `.d.ts`) and their lines. */
  files: number;
  lines: number;
  status: RepoStatus;
  /** Why it needs studying again (from the profile's validity), if it does. */
  reasons: string[];
  /** The commit the profile was studied at and today's HEAD; `moved` if they differ. */
  commit?: { studied: string | null; head: string | null; moved: boolean };
  /** Coverage of the last index (fraction of code files a parser or a rule covers), if it was indexed. */
  coverage?: number;
  /** What studying it left for a person (dec. 327): how many wait for an answer and how many have one to apply. Absent with none. */
  questions?: { open: number; answered: number };
  /** Whether this plan sends it to a study subagent. */
  study: boolean;
}

export interface Plan {
  parallel: number;
  brains: Array<{ name: string; root: string; indexed: boolean; repos: PlanRepo[]; features: string[] }>;
  /** Waves of study tasks: each wave runs at the same time; after each one, `brains apply` once for every brain in `apply`. */
  study: Array<{ wave: number; tasks: Array<{ brain: string; repo: string; path: string; files: number; lines: number; status: RepoStatus; reasons: string[] }>; apply: string[] }>;
  /**
   * One features task per brain. Wave 1: brains with screens (their feature ids are the ones the backs reuse); wave 2,
   * the rest. Without screens anywhere, all in wave 1.
   */
  features: Array<{ brain: string; root: string; wave: 1 | 2; screens: number }>;
  /** Specs tasks: a batch of features of one brain each. Run `flowbrain plan` again after the features step: this list is from the features that exist now. */
  specs: Array<{ brain: string; features: string[] }>;
  /** The open questions of the project (dec. 327), counted: `flowbrain questions --json` lists them. */
  questions: { open: number; answered: number };
  notices: string[];
}

/** The repos of a brain with their id: the registry's, the page's (as `index` finds it) or the one a first index would give. */
export async function brainRepos(b: Brain): Promise<Array<{ id: string; path: string; exists: boolean }>> {
  const out: Array<{ id: string; path: string; exists: boolean }> = [];
  for (const r of b.repos) {
    const id = r.id ?? (await findRepoId(r.path, b.root)) ?? `repo-${slug(basename(r.path))}`;
    out.push({ id, path: r.path, exists: existsSync(r.path) });
  }
  return out;
}

/** Code files of a repo (as the profile coverage counts them) and their lines. */
export async function repoSize(path: string): Promise<{ files: number; lines: number }> {
  const repo = readRepo(path);
  const code = repo.files.filter((a) => IS_CODE.test(a) && !a.endsWith(".d.ts") && !isTestFile(a));
  let lines = 0;
  for (const a of code) {
    const t = await readFile(join(repo.root, a), "utf8").catch(() => "");
    if (t) lines += t.split("\n").length - (t.endsWith("\n") ? 1 : 0);
  }
  return { files: code.length, lines };
}

const readReport = (root: string, repo: string) =>
  readFile(join(root, PROFILE_REPORTS_DIR, `${repo}.json`), "utf8").then((t) => JSON.parse(t) as BriefProfileReport, () => null);

/** Whether a repo needs studying, from what the last index left (`_build/profile/<repo>.json`). */
export function repoStatus(report: BriefProfileReport | null, indexed: boolean): { status: RepoStatus; reasons: string[] } {
  if (!indexed || !report) return { status: "not_indexed", reasons: ["the brain has no index yet: run `flowbrain brains apply <brain>` before studying it"] };
  if (!report.file) return { status: "never_studied", reasons: ["the repo has no project profile"] };
  if (report.errors.length) return { status: "profile_errors", reasons: report.errors };
  if (report.validity && !report.validity.active) return { status: "stale", reasons: [...report.validity.reasons, ...report.validity.restudy.map((r) => `study again ${r.part}: ${r.because}`)] };
  return { status: "up_to_date", reasons: [] };
}

/** Groups tasks in waves of `size`, biggest first, so the longest ones start at once. */
export function waves<T extends { lines: number }>(tasks: T[], size: number): T[][] {
  const sorted = [...tasks].sort((a, b) => b.lines - a.lines);
  const out: T[][] = [];
  for (let i = 0; i < sorted.length; i += size) out.push(sorted.slice(i, i + size));
  return out;
}

/** The features of a brain (product pages and product drafts), by id. */
export async function brainFeatures(root: string): Promise<string[]> {
  const ids = new Set<string>();
  for (const dir of ["product", "_drafts/product"]) for (const n of await readdir(join(root, dir)).catch(() => [] as string[])) if (/^feat-.+\.md$/.test(n)) ids.add(n.slice(0, -3));
  return [...ids].sort(cmp);
}

/**
 * `flowbrain plan`: the brains, their repos with their size and state, the study waves, the features tasks and the specs
 * batches. `all` sends every repo to study (a full re-analysis), not only those that need it.
 */
export async function plan(registry: Registry, options: { parallel?: number; specsBatch?: number; all?: boolean; brain?: string } = {}): Promise<Plan> {
  const parallel = Math.max(1, options.parallel ?? DEFAULT_PARALLEL);
  const batch = Math.max(1, options.specsBatch ?? DEFAULT_SPECS_BATCH);
  const out: Plan = { parallel, brains: [], study: [], features: [], specs: [], questions: { open: 0, answered: 0 }, notices: [] };
  for (const b of registry.brains.filter((x) => !options.brain || x.name === options.brain)) {
    const indexed = existsSync(join(b.root, "_build/graph.json"));
    const asked = await readBrainQuestions(b.root);
    const all = questionCounts(asked);
    out.questions.open += all.open;
    out.questions.answered += all.answered;
    const repos: PlanRepo[] = [];
    for (const r of await brainRepos(b)) {
      if (!r.exists) {
        repos.push({ brain: b.name, repo: r.id, path: r.path, files: 0, lines: 0, status: "missing", reasons: ["the folder does not exist"], study: false });
        continue;
      }
      const report = await readReport(b.root, r.id);
      const status = repoStatus(report, indexed);
      const st = { status: status.status, reasons: [...status.reasons] };
      const profile = (await readProfile(b.root, r.id))?.profile;
      // A profile of before the tests were studied: only that part is missing.
      const tests = st.status === "up_to_date" && !!profile && profile.tests === undefined && (report?.tests?.files ?? 0) > 0;
      if (tests) st.reasons.push(`the profile does not say how its ${report!.tests!.files} test files run: study only that (\`tests\` of the profile)`);
      const size = await repoSize(r.path);
      const studied = st.status === "not_indexed" || st.status === "never_studied" ? null : (profile?.study?.commit ?? null);
      const head = await commitOf(r.path);
      const own = questionCounts(asked.filter((q) => q.source === "repo" && q.about === r.id));
      // An answer nobody applied is work for the study of that repo, even with its profile up to date.
      const apply = own.answered > 0 && st.status !== "not_indexed";
      if (apply) st.reasons.push(`${own.answered} answered ${own.answered === 1 ? "question" : "questions"} to apply and delete (${repoFolder(r.id)}/${QUESTIONS_FILE})`);
      repos.push({
        brain: b.name,
        repo: r.id,
        path: r.path,
        ...size,
        ...st,
        ...(st.status !== "not_indexed" && st.status !== "never_studied" ? { commit: { studied, head, moved: !!studied && !!head && !head.startsWith(studied) && !studied.startsWith(head) } } : {}),
        ...(report ? { coverage: report.coverage.fraction } : {}),
        ...(own.open + own.answered > 0 ? { questions: own } : {}),
        study: options.all === true || st.status !== "up_to_date" || apply || tests,
      });
    }
    const features = await brainFeatures(b.root);
    out.brains.push({ name: b.name, root: b.root, indexed, repos, features });
    if (!indexed) out.notices.push(`${b.name}: not indexed yet; run \`flowbrain brains apply ${b.name}\` first (the study needs the index)`);
    const screens = indexed ? await readGraph(b.root).then((g) => g.nodes.filter((n) => n.type === "screen").length, () => 0) : 0;
    out.features.push({ brain: b.name, root: b.root, wave: 1, screens });
    for (let i = 0; i < features.length; i += batch) out.specs.push({ brain: b.name, features: features.slice(i, i + batch) });
    for (const r of repos.filter((x) => x.status === "missing")) out.notices.push(`${b.name}/${r.repo}: ${r.path} does not exist; it is left out`);
  }
  if (out.features.some((f) => f.screens > 0)) for (const f of out.features) f.wave = f.screens > 0 ? 1 : 2;
  const tasks = out.brains.flatMap((b) => b.repos.filter((r) => r.study)).map((r) => ({ brain: r.brain, repo: r.repo, path: r.path, files: r.files, lines: r.lines, status: r.status, reasons: r.reasons }));
  out.study = waves(tasks, parallel).map((ts, i) => ({ wave: i + 1, tasks: ts, apply: [...new Set(ts.map((t) => t.brain))].sort(cmp) }));
  if (!tasks.length) out.notices.push("every repo's profile is up to date: no study task (use --all for a full re-analysis)");
  if (out.questions.answered) out.notices.push(`${out.questions.answered} answered ${out.questions.answered === 1 ? "question" : "questions"} to apply in this run: \`flowbrain questions --json\` says where each one is; give it to the subagent that owns that file`);
  if (out.questions.open) out.notices.push(`${out.questions.open} open ${out.questions.open === 1 ? "question waits" : "questions wait"} for a person: ask them together at the close (\`flowbrain questions\`)`);
  if (!out.specs.length) out.notices.push("no feature pages yet: run `flowbrain plan --json` again after the features step to get the specs batches");
  return out;
}

/** The plan for a person: one line per brain and per wave. */
export function planText(p: Plan): string {
  const k = (n: number) => (n >= 1000 ? `${Math.round(n / 100) / 10}k` : String(n));
  const lines: string[] = [];
  for (const b of p.brains) {
    lines.push(`${b.name}${b.indexed ? "" : " (not indexed)"}: ${b.repos.length} repos, ${b.features.length} features`);
    for (const r of b.repos) lines.push(`  ${r.repo}: ${r.files} files, ${k(r.lines)} lines, ${r.status}${r.study ? " → study" : ""}${r.reasons.length ? ` (${r.reasons.join("; ")})` : ""}`);
  }
  for (const w of p.study) lines.push(`wave ${w.wave}: ${w.tasks.map((t) => `${t.brain}/${t.repo}`).join(", ")}; then brains apply ${w.apply.join(", ")}`);
  lines.push(`features: ${p.features.map((f) => `${f.brain} (wave ${f.wave})`).join(", ")}`);
  lines.push(`specs: ${p.specs.length} batches of up to ${Math.max(0, ...p.specs.map((s) => s.features.length))} features`);
  lines.push(`questions: ${p.questions.open} waiting for an answer, ${p.questions.answered} answered and not applied yet`);
  lines.push(...p.notices.map((n) => `notice: ${n}`));
  return lines.join("\n") + "\n";
}

export interface RepoTest {
  brain: string;
  repo: string;
  /** Nothing was written: not the index, not the approvals, not the extractors' output. */
  written: false;
  /** The last index (before these rules), to compare. */
  before: { coverage: number | null; rules: Record<string, number> } | null;
  profile: ReturnType<typeof profileSummary>[number];
  extractors: Array<{ extractor: string; accepted: Record<string, number>; rejected: number; reasons: string[]; error?: string; blocked?: string; notice?: string }>;
  counts: { endpoints: number; edges: number; accesses: number; pending: number; externals: number };
  routes?: RouteComparison;
  notices: string[];
}

/**
 * `flowbrain profile test --repo <id>`: indexes one repo in memory with its profile and its extractors, and says what each
 * rule matched, the coverage and what each extractor added, without writing anything in the brain. A study subagent
 * measures its rules with this while other subagents study other repos; only the coordinator reindexes (dec. 321).
 * With `approve`, new or changed extractors run without being approved (the coordinator's apply approves them).
 */
export async function testRepo(b: Brain, repoId: string, options: { approve?: boolean; routes?: string } = {}): Promise<RepoTest> {
  const r = (await brainRepos(b)).find((x) => x.id === repoId || basename(x.path) === repoId);
  if (!r) throw new Error(`brain ${b.name} has no repo ${repoId} (it has: ${(await brainRepos(b)).map((x) => x.id).join(", ")})`);
  if (!r.exists) throw new Error(`the repo folder does not exist: ${r.path}`);
  const previous = await readReport(b.root, r.id);
  const ix = await index(resolve(r.path), b.root, { repo: r.id, extractors: { ...(options.approve ? { approve: true } : {}), dryRun: true } });
  const report = ix.profile as unknown as BriefProfileReport;
  const http = new Set<string>(METHODS);
  const eps = ix.contracts.flatMap((c) => c.endpoints.filter((e) => http.has(e.method.toUpperCase())).map((e) => ({ id: `${c.svc}:${e.method} ${e.path}`, method: e.method.toUpperCase(), path: comparableRoute(e.path) })));
  return {
    brain: b.name,
    repo: r.id,
    written: false,
    before: previous ? { coverage: previous.coverage.fraction, rules: Object.fromEntries(previous.rules.filter((x) => x.origin === "profile").map((x) => [x.id, x.matches])) } : null,
    profile: profileSummary([report])[0]!,
    extractors: ix.extractors.map((e) => ({ extractor: e.extractor, accepted: Object.fromEntries(Object.entries(e.accepted).filter(([, n]) => n > 0)), rejected: e.rejected, reasons: e.reasons, ...(e.error ? { error: e.error } : {}), ...(e.blocked ? { blocked: e.blocked } : {}), ...(e.notice ? { notice: e.notice } : {}) })),
    counts: { endpoints: ix.contracts.reduce((n, c) => n + c.endpoints.length, 0), edges: ix.edges.length, accesses: ix.accesses.length, pending: ix.pending.length, externals: ix.externals?.length ?? 0 },
    ...(options.routes !== undefined ? { routes: compareRouteLists(eps, readFrameworkRoutes(options.routes)) } : {}),
    notices: [...(ix.notices ?? []), ...profileNotices([report]), `nothing was written; write notes and checks in ${repoFolder(r.id)}/, and the coordinator indexes with \`flowbrain brains apply ${b.name} --approve-extractors\``],
  };
}
