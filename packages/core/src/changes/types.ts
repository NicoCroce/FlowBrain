/**
 * The contract of the "Changes" screens (`#/changes` and `#/change/<id>/<tab>`): what the local server answers and the
 * viewer draws. A change is a pull request, a branch with no pull request or a worktree; GitHub and Bitbucket give the
 * same shape, so no screen asks which host a repo lives in.
 */

import type { FailureCause } from "./failures.js";

export type ProviderId = "github" | "bitbucket";
export type ChangeKind = "pr" | "branch" | "worktree";
/** `none`: no pull request. `problems`: a known condition is not met. `review`: it only waits for someone's review. `ready`: all met. */
export type ChangeState = "none" | "review" | "problems" | "ready";

/** What an uncommitted file is. `product`, `technology`, `draft` and `flowbrain` (rules, profiles, settings) are FlowBrain's own pages: no code. */
export type ChangedKind = "code" | "test" | "product" | "technology" | "flowbrain" | "draft" | "other";

export interface ChangeWorktree {
  /** Absolute folder. */
  path: string;
  /** `null`: detached HEAD. */
  branch: string | null;
  head: string;
  /** Uncommitted files (modified, staged or new and not ignored). `null`: its folder could not be read (`error`). */
  dirty: number | null;
  /** How many of them are of each kind; missing with none. */
  files?: Partial<Record<ChangedKind, number>>;
  /** The clone's own folder, not an added worktree. */
  main: boolean;
  error?: string;
}

export interface ChangeRepo {
  /** Stable id: `<brain>/<repo-id>`. A clone shared by several brains appears once, under the first. */
  id: string;
  /** Folder name of the clone. */
  name: string;
  /** Brains of the registry that index this clone. */
  brains: string[];
  path: string;
  provider: ProviderId | null;
  /** `https://…` page of the repo, or `null` without a known provider. Never carries credentials. */
  url: string | null;
  branch: string | null;
  defaultBranch: string | null;
  dirty: number;
  /** Against its upstream, as of the last fetch. `null`: the branch has no upstream ("not published"). */
  sync: { ahead: number; behind: number } | null;
  worktrees: ChangeWorktree[];
  counts: { prs: number; branches: number; worktrees: number; merged: number };
  /** Branches of the clone that are over: merged, or with their pull request declined. */
  done?: Array<{ branch: string; state: "merged" | "declined"; number: number | null; url: string | null; title: string | null; when?: string }>;
  /** Why its pull requests could not be read (no session, no token, no network, no remote…). `null`: they were read. */
  prsError: { code: "no_remote" | "unknown_host" | "no_cli" | "no_credentials" | "denied" | "not_found" | "network" | "other"; message: string } | null;
  /** Why the clone itself could not be read. */
  error?: string;
}

export interface ChangeCi {
  state: "passed" | "failed" | "running" | "none";
  passed: number;
  total: number;
  /** The checks that failed or still run. */
  pending: Array<{ name: string; state: "failed" | "running"; url: string | null }>;
}

export interface ChangeReviewer {
  name: string;
  state: "approved" | "changes_requested" | "commented" | "pending";
}

/** One condition to approve. `unknown`: there is no data to say it yet; `why` says what is missing. */
export interface ChangeCheck {
  id: "ci" | "conflicts" | "existing" | "tests" | "rules" | "coverage";
  state: "met" | "unmet" | "unknown";
  /** Numbers of the condition, for the viewer to say it in its language. */
  data: Record<string, number | string | boolean | null>;
  why?: string;
}

export interface ChangeSummary {
  /** A branch with no open pull request that had one: declined, or merged and with commits after it. */
  past?: { number: number; state: "merged" | "declined"; url: string };
  /** `<repo id>~pr~<number>`, `<repo id>~branch~<name>` or `<repo id>~worktree~<folder name>`. The server resolves it against its own list: it never reads a path from it. */
  id: string;
  kind: ChangeKind;
  /** All the kinds it counts for in the filters: a pull request with its branch in an added worktree is `["pr", "worktree"]`. */
  kinds: ChangeKind[];
  repo: string;
  repoName: string;
  provider: ProviderId | null;
  number: number | null;
  title: string;
  description: string | null;
  url: string | null;
  draft: boolean;
  /** `null`: detached worktree. */
  branch: string | null;
  /** Branch it goes into. */
  base: string | null;
  head: string;
  author: string | null;
  /** ISO date of the last change (pull request update or last commit). */
  updated: string;
  commits: number | null;
  ci: ChangeCi;
  reviewers: ChangeReviewer[];
  state: ChangeState;
  checks: ChangeCheck[];
  /** Whether the head commit was already analyzed (its use cases, rules and map). */
  analysis: "none" | "queued" | "working" | "done" | "failed";
  worktree: ChangeWorktree | null;
  /** Commits its branch has that the base does not. */
  ahead: number | null;
  /** The branch exists only on this machine. */
  unpublished: boolean;
}

export interface ChangesList {
  /** ISO date when git and the hosts were read. */
  read: string;
  repos: ChangeRepo[];
  /** Newest first. */
  changes: ChangeSummary[];
  /** Changes whose analysis is waiting or running. */
  analyzing: number;
}

export interface ChangeFile {
  path: string;
  /** Previous path, if it was renamed. */
  from: string | null;
  status: "added" | "modified" | "deleted" | "renamed";
  additions: number;
  deletions: number;
  binary: boolean;
  test: boolean;
  /** What it is for: `product`, the code of the product; `test`; `other`, configuration, documents, dependencies and generated files. */
  kind: "product" | "test" | "other";
}

export interface DiffLine {
  /** `+` added, `-` deleted, ` ` context, `@` start of a hunk (`text` is its heading). */
  k: "+" | "-" | " " | "@";
  /** Line number before and after; `null` where it does not exist. */
  o: number | null;
  n: number | null;
  text: string;
}

export interface FileDiff {
  path: string;
  lines: DiffLine[];
  /** With `full`, the whole file is in `lines`, not only the hunks. */
  full: boolean;
  /** Why there are no lines (binary, only a mode change…). */
  reason?: string;
}

/** The code of one file as the change leaves it, with what it adds and deletes, and the block that starts at a line. */
export interface FileCode {
  path: string;
  /** The whole file: the lines that do not change, too. */
  lines: DiffLine[];
  /** New line numbers of the block asked for. `null`: no line was asked for, or the file no longer has it. */
  block: { from: number; to: number } | null;
  /** The change touches this file. */
  changed: boolean;
  reason?: string;
}

/** Fast part of the detail: git and the host, with no analysis. */
export interface ChangeDetail {
  change: ChangeSummary;
  files: ChangeFile[];
  additions: number;
  deletions: number;
  /** Pull requests of other repos with the same branch name. */
  related: Array<{ id: string; title: string; number: number | null; repoName: string; provider: ProviderId | null }>;
  /** Against the branch it goes into, as it is now: commits it lacks and files that conflict. `null`: it is not known. */
  into: { behind: number | null; conflicts: string[] | null };
  /** The worktree's uncommitted files are part of the diff. */
  includesUncommitted: boolean;
  /** Whether the agent can be asked to change its code: only in the project's own folder, with this branch active. */
  editable: ChangeEditable;
}

export interface ChangeEditable {
  ok: boolean;
  /** Branch of the change. `null`: it has none (a commit in a worktree). */
  branch: string | null;
  /** Branch active now in the clone. `null`: none (a detached HEAD). */
  current: string | null;
  /** Why not: another branch is active, or it is the same one but at a commit that does not have what is being reviewed. */
  why?: "other_branch" | "behind";
}

export type LineCoverage = "covered" | "uncovered";

export interface CoverageRatio {
  covered: number;
  total: number;
}

/**
 * A test that was already there and the change alters. `broken`: it fails. `checks`: what it checks changes, or it is no
 * longer there. `setup`: only how it prepares, or its name.
 */
export interface ChangeAltered {
  /** Names what there is to review: it is another one if the change goes on editing it. */
  key: string;
  level: "broken" | "checks" | "setup";
  /**
   * `same`: the change does not edit it, it only fails. `replaced`: another one, `by`, is written in its place. `shared`: a
   * check that several tests of the file use. `snapshot`, `support`: a file with no tests that others check or need.
   */
  what: "edited" | "replaced" | "renamed" | "deleted" | "same" | "shared" | "snapshot" | "support";
  /** Path in the diff, and as the index names it (`repo-x:path`); `null` if no brain indexes it. */
  file: string;
  ref: string | null;
  brain: string;
  /** As it was called before the change. `null`: it is about the file. */
  name: string | null;
  group?: string;
  by?: string;
  /** Where it starts now. `null`: it is no longer there. */
  line: number | null;
  /** Its lines, before and after. Empty for a file with no tests: its diff is in Code. */
  lines: DiffLine[];
  error?: string;
  /** The rules it verifies (or the one written in its place). */
  rules: Array<{ case: string; feature: { id: string; name: string }; id: string; text: string }>;
  /** ISO date when a person said it is right as the change leaves it. */
  reviewed?: string;
}

export interface ChangeFailure extends FailureCause {
  brain: string;
  /** Repo of its tests in the index (`repo-x`); `null` if no brain indexes it. */
  repo: string | null;
  /** The rules those tests verify. */
  rules: Array<{ feature: string; id: string; text: string }>;
}

export interface ChangeRule {
  id: string;
  text: string;
  type: string;
  /** `changed`: the change touches the code that fulfills it. `reached`: that code uses something the change touches. */
  how: "changed" | "reached";
  /** The change writes this rule in the project's pages, or rewrites what it says. */
  page?: "added" | "modified";
  /** `repo-x:path#Ln` of the code that fulfills it, with the brain (`web/repo-x:…`) if its case is in several. */
  files: string[];
  /**
   * Where each of those files is, to show its code: `path` in the diff (`null`: it is of another repo), the cited `line` and
   * the function or type that holds it. With no line, the whole file.
   */
  code: Array<{ file: string; path: string | null; line: number | null; from: number | null; to: number | null }>;
  tests: Array<{
    file: string;
    /** The same file as the index names it, `repo-x:path`: what the agent reads. */
    ref: string;
    /** Line where the test starts, if the index knows it. `null`: the whole file. */
    line: number | null;
    name: string | null;
    result: "passed" | "failed" | "skipped" | "not_run";
    /** It could not run: this package is not installed. */
    blocked?: string;
    /** What the change does to this test, not to its file: it writes it, or it edits its lines. `null`: it was already so. */
    change: "added" | "edited" | null;
    error?: string;
  }>;
  /** Why it is tested by hand (decided by a person): it does not count as missing. */
  manual?: string;
  /** Neither a test nor the mark of tested by hand. */
  missing: boolean;
  /** It is missing here, but the project's pages name tests that verify it: they are written in the active branch and this change does not have them. */
  elsewhere?: Array<{ file: string; name: string | null }>;
  /** Where it is written, if its case was joined with the one of another brain: that feature, and its id there. */
  source?: { feature: string; id: string };
}

export interface ChangeCase {
  /** `<feature id>|<case id>`, with the brain prefix in the feature (`web/feat-x|case`). Rules in no case go in `<feature id>|`. */
  id: string;
  name: string | null;
  who: string | null;
  feature: { id: string; name: string };
  /** The same case is also written in these features, of other brains: their rules are here too. */
  twins?: string[];
  how: "changed" | "reached";
  /** Only the rules this change affects. */
  rules: ChangeRule[];
  /** Other rules of the case that the change does not affect. */
  unaffected: number;
  /** Changed paths that belong to the case. */
  files: string[];
  /** Coverage of its changed lines. `null`: no report, or it has no changed lines of its own. */
  coverage: CoverageRatio | null;
}

export interface ChangeMapNode {
  id: string;
  /** Node type of the trace: `screen`, `method`, `endpoint`, `table`, `queue`, `file`, `component`, `ext`… */
  type: string;
  /** Architecture layer of a method (`interface`, `entry`, `logic`, `domain`, `data`, `no_layer`). */
  layer: string | null;
  /** It is a front-end step (a hook or a function of a screen). */
  front: boolean;
  name: string;
  brain: string;
  /** `changed`: this change touches it. `related`: the related pull request touches it. `affected`: it does not change. */
  state: "changed" | "related" | "affected";
  cases: string[];
  /** Coverage of its changed lines. */
  coverage: CoverageRatio | null;
  /** Evidence `path#Ln` and file, if known. */
  ev: string | null;
  /** Path in the diff, to open its code. */
  file: string | null;
}

export interface ChangeStep {
  /** The node of the map. */
  id: string;
  /** Ids of the case's rules whose code is this step. */
  rules: string[];
  /** It hangs from the step before it (a component it draws, a function it runs): it does not lead to the next one. */
  aside?: true;
}

/** One way from who uses the product to the data, through one endpoint. Nothing crosses: what two branches share is in both. */
export interface ChangePath {
  /** `null`: the path is of the screen alone, it calls no endpoint. */
  endpoint: string | null;
  /** The ways to get to the endpoint, each from its start (a screen, a job); the one with more of the change goes first. */
  from: ChangeStep[][];
  /** From the endpoint to where the path forks. */
  entry: ChangeStep[];
  /** From the fork to the data: what each one reads, writes, publishes or calls outside. */
  branches: Array<{ steps: ChangeStep[]; data: Array<{ id: string; verbs: string[] }> }>;
}

export interface ChangeMapCase {
  /** `ChangeCase.id`; `""` for what changes and is in no case. */
  id: string;
  paths: ChangePath[];
  /** Other endpoints the same screens call for something else. */
  others: string[];
  /** Rules whose code is not a step of any path (a schema, a type): id of the rule. */
  loose: string[];
}

export interface ChangeMap {
  /** In the direction of the calls. */
  brains: string[];
  nodes: ChangeMapNode[];
  edges: Array<{ from: string; to: string; verb: string; crosses: boolean }>;
  /** The map read by use case, in the order of the cases. */
  cases: ChangeMapCase[];
  /** Changed code that is no step of any path (types, constants, wiring), by file (path in the diff). */
  unplaced: Array<{ path: string; symbols: string[] }>;
  notices: string[];
}

export interface ChangeReach {
  level: "low" | "medium" | "high";
  reasons: string[];
  features: Array<{ id: string; name: string }>;
  screens: Array<{ id: string; name: string }>;
  endpoints: Array<{ id: string; name: string }>;
  tables: Array<{ id: string; name: string; writes: boolean }>;
  otherRepos: string[];
}

/** How a repo runs its tests, as its profile declares it (dec. 343), and what this machine knows of it. */
export interface TestEngineRef {
  brain: string;
  repo: string;
  id: string;
  /** Its name for people. */
  name: string;
  /** What is approved: the command and where its results are read from. */
  hash: string;
  /** A person approved it on this machine, as it is now. Without it, it does not run. */
  approved: boolean;
  /** The last time it ran here and its results could be read. */
  tried: { date: string; passed: number; failed: number } | null;
  /** What has to be there before. */
  needs: string[];
}

export interface TestRunState {
  status: "never" | "running" | "done" | "failed";
  /** The exact command and folder, shown before running. `null`: no runner was recognized (`why`). */
  command: string | null;
  folder: string | null;
  why?: string;
  started?: string;
  finished?: string;
  passed: number;
  failed: number;
  skipped: number;
  /** Tail of the output when it failed before giving results. */
  output?: string;
  /** The tests finished and their results are being crossed with the rules: it is still running for whoever waits. */
  reading?: boolean;
  /** The Node it runs with, when the project asks for one. */
  node?: { asked: string; from: string; version: string; found: boolean };
  /** Test files that could not run because packages the project declares are not installed: they say nothing of the code. */
  blocked?: { files: number; packages: string[] };
  /** The engines of the profile that run them. Absent: FlowBrain recognized the runner, or the registry gives the command. */
  engines?: TestEngineRef[];
  /** There are tests to run and nothing says how: an agent can find it out from the repo (`engine` request). */
  unknown?: boolean;
}

export interface CoverageState {
  /** Of the lines the change adds or modifies. `null`: no usable report (`why`). */
  changed: CoverageRatio | null;
  /** Of the whole repo; only when the report covers it all. */
  repo: CoverageRatio | null;
  minimum: number;
  /** `path` → new line number → state. Only changed lines that can run. */
  lines: Record<string, Record<number, LineCoverage>>;
  files: Record<string, CoverageRatio>;
  /** Where the report comes from: run from here, or a file found in the clone. */
  source: { kind: "run" | "file"; path: string; date: string } | null;
  why?: string;
}

/** The slow part of the detail: it needs the index of the change's code. */
/** A code file a test file validates: a rule it verifies names it, or the test imports it. */
export interface ChangeCovered {
  path: string;
  line: number | null;
  by: "rule" | "import";
}

/** Where the rules of a change are read from, for a brain kept in another repository than the code. */
export interface ChangeRulesFrom {
  brain: string;
  branch: string | null;
  by: "chosen" | "work" | "name" | "code" | null;
  /** The branches of that repository a person can choose. */
  branches: string[];
}

export interface ChangeAnalysis {
  /** Absent when every brain travels with the code. */
  rulesFrom?: ChangeRulesFrom[];
  id: string;
  head: string;
  reach: ChangeReach;
  cases: ChangeCase[];
  /** Rules the change does not affect, verified by a test file it touches. */
  sustained: ChangeCase[];
  /** The tests that were already there and the change alters, the most serious first. */
  altered: ChangeAltered[];
  /** What fails in the last run, by its cause: the one that breaks more tests first. */
  failures: ChangeFailure[];
  /** Changed code in no use case: source files with touched symbols that no rule cites or reaches. */
  withoutCase: Array<{ path: string; symbols: string[]; feature: { id: string; name: string } | null }>;
  /** Test files the change adds, modifies or deletes. */
  testFiles: Array<{ path: string; status: ChangeFile["status"]; cases: string[]; tests: Array<{ name: string; line: number; result?: "passed" | "failed" | "skipped" | "not_run"; error?: string }>; covers: ChangeCovered[] }>;
  coverage: CoverageState;
  run: TestRunState;
  checks: ChangeCheck[];
  state: ChangeState;
  map: ChangeMap;
  /** What could not be measured, said as it is. */
  notices: string[];
}

export type AnalysisAnswer =
  | { status: "queued" | "working"; stage: "copy" | "index" | "analyze" | "wait" }
  | { status: "failed"; error: string }
  | { status: "done"; analysis: ChangeAnalysis };
