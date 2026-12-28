import { cmp, cmpTuple } from "./canonical.js";
import { filledIn } from "./changes/altered.js";
import { layerOf, type Layer } from "./layers.js";
import { walkWithStack } from "./stack.js";
import { END_MARK, START_MARK, withoutLegacyBacklinks } from "./render.js";
import { isWithin, TEST_REF, type UseCase, type Spec, type Break, type Graph, type Finding, type Technical } from "./schema.js";

/**
 * Product view of each feature (`feat`), derived from the paths of its `code` field: what it exposes, what it uses,
 * which data it touches and which other features it relates to. It comes from the parsers' extraction
 * (`_build/extraction/*.json`), which keeps every call and every access with its evidence; the graph, by contrast,
 * deduplicates by (from, verb, to, endpoint) and keeps a single evidence per pair.
 */

export const FEATURES_PATH = "_build/features.json";

export interface ExtractionEdge {
  from: string;
  verb: string;
  to: string;
  endpoint: string | null;
  evidence: string;
  /** Present in the extraction of `flowbrain index`; absent in old indexes. */
  origin?: string;
  data?: string | null;
  /** Columns read or written, on table accesses where they are known. */
  columns?: string[];
  /** Call to an external (SDK, library or third-party API), as written. */
  call?: string;
  /** The external is a third-party dependency the catalog does not classify: a gap. */
  unclassified?: true;
}

export interface Use {
  /** External service or system called. */
  to: string;
  endpoint: string | null;
  /** First evidence (alphabetical order) and number of calls. */
  evidence: string;
  times: number;
}

export interface Data {
  table: string;
  reads: number;
  writes: number;
  evidence: string;
}

export interface Card {
  id: string;
  code: string[];
  /** Markdown body of the page, without the generated backlinks. */
  body: string;
  files: number;
  /** Services (or repos) that implement it. */
  implement: string[];
  exposes: string[];
  uses: Use[];
  data: Data[];
  /** Features that own the endpoints this one calls, and those that call the ones this one exposes. */
  usesFeatures: string[];
  usedBy: string[];
  /** How it is built: walk of each endpoint and domain elements it uses. */
  walks: Walk[];
  domain: DomainElement[];
  /** Front-end screens whose component is in `code`, with their navigation and their walk down to the calls to the back end. */
  screens: CardScreen[];
  /** Test files that cover it, with their cases. */
  tests: CardTest[];
  /** Business and product requirements declared in its page, with their files and the cases that verify them. */
  specs: CardSpec[];
  /** Use cases declared in its page: what someone can do with it, with the specifications that make it up. */
  cases?: CardCase[];
  /** What its page says is not a requirement (see `unspecified`). */
  technical?: Technical[];
}

export interface CardCase {
  id: string;
  name: string;
  who?: string;
  /** ids of its specifications (the ones that exist in the page). */
  specs: string[];
  /** What a person marked as wrong: the agent fixes it and deletes it. */
  problem?: string;
}

export interface CardSpec {
  id: string;
  text: string;
  type: Spec["type"];
  status: NonNullable<Spec["status"]>;
  /** Files that satisfy it, as declared (`repo:path` or `repo:path#Ln`). */
  files: string[];
  /** Cases that verify it: with `case` and `line`, one; without `case`, the whole file and how many cases it has. */
  tests: Array<{ file: string; case?: string; line?: number; cases?: number }>;
  /** References the index no longer finds (moved file, renamed case): they must be fixed in the page. */
  broken: string[];
  /** Why it is tested by hand and needs no test (decided by a person). */
  manual?: string;
  /** What the agent found when testing it (the code does not satisfy it, or it cannot be tested without touching the code). */
  finding?: Finding;
  /** What a person says is wrong with it; the agent fixes it and deletes it. */
  problem?: string;
  /** Ways to break it, to check that its tests notice. */
  breaks?: Break[];
}

export interface CardScreen {
  id: string;
  path: string;
  /** Component that renders it (`repo:file#Symbol`), the one of this feature if there are several. */
  component: string | null;
  /** Layouts and guards that wrap it, from the outside in. */
  wrappedIn: Array<{ component: string; leaves: Array<{ to: string | null; path: string; type: string; evidence: string }> }>;
  /** Screens that lead to this one (`from` is a screen id) or layouts/guards (`from` is their component). */
  arrivesFrom: Array<{ from: string; evidence: string; type?: string }>;
  goesTo: Array<{ to: string | null; path: string; type: string; evidence: string }>;
  /** Endpoints it calls, in walk order. */
  endpoints: string[];
  walk: { steps: Step[]; truncated?: true };
  /** Files of the feature its component is made of: its own and the ones it imports, directly or not. Absent in older cards. */
  reaches?: string[];
}

/**
 * An invocation from `_build/files`. `dispatch` and `binding` (see `Invocation` in the parsers): a call on a parameter
 * typed with an interface with several implementations is resolved per call site, with what the caller passes; the walk
 * does not open all the candidates.
 */
export interface StructureInvocation {
  from: string;
  file: string;
  symbol: string;
  line: number;
  via?: string | undefined;
  dispatch?: { by: string; abstract: string; candidates: number; call: string } | undefined;
  binding?: Array<{ by: string; to?: string[][] | undefined; of?: string | undefined }> | undefined;
  /** The call only happens on the error path (`onFailure`): it is not a step, it is what the caller does if it fails. */
  onFailure?: true | undefined;
  /** Joined by a rule of the project profile (dec. 285): the id of the rule. */
  profile?: string | undefined;
  /** Declared by a project extractor. */
  extractor?: true | undefined;
}

/**
 * Languages whose error path (`onFailure`) FlowBrain reads on its own: TS/JS and PHP from their tree; Python, Ruby, Go and
 * the brace-`catch` ones by text (`packages/parsers/src/on-failure.ts`). For the others, an extractor says it.
 */
export const READS_ERROR_PATH = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|vue|svelte|astro|php|py|rb|go|java|kt|kts|scala|groovy|cs|swift|dart)$/;

/**
 * Languages whose wrapping (`wraps`: middleware, guards, interceptors, validation) FlowBrain reads on its own, by text
 * (`packages/parsers/src/wrappers.ts`): JS/TS, PHP, Python, Java/Kotlin, C#, Go and Ruby. For the others, an extractor.
 */
export const READS_WRAPPER = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|php|py|java|kt|kts|cs|go|rb)$/;
/** What is asked to be read: only there an answer with no table or service behind is taken for complete (dec. 421). */
export const READ_METHODS = new Set(["GET", "HEAD", "QUERY"]);
/** Entry methods that go through HTTP middleware (a cron, an event or an rpc do not). */
export const METHODS_WITH_WRAPPER = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "ALL", "ANY"]);

/** Role of a piece of code that is used almost only when something fails (an error adapter, an error log). */
export const ERROR_HANDLING_ROLE = "error_handling" as const;

/**
 * The pieces (`repo:file#symbol`) with role `error_handling`: those called mostly from the error path (at least half of
 * their calls are `onFailure`), and those only they call (the `mapHttpStatus` the adapter uses). Generic: it does not look
 * at names, only at where the calls happen.
 */
export function errorHandlingRoles(structure: Map<string, FileStructure>): Set<string> {
  const calls = new Map<string, Array<{ from: string; onFailure: boolean }>>();
  for (const [k, e] of structure) {
    const repo = k.slice(0, k.indexOf(":"));
    for (const i of e.invokes) {
      const t = `${repo}:${i.file}#${i.symbol}`, de = `${k}#${i.from}`;
      if (t !== de) (calls.get(t) ?? calls.set(t, []).get(t)!).push({ from: de, onFailure: !!i.onFailure });
    }
  }
  const role = new Set<string>();
  for (const [t, ls] of calls) {
    const sf = ls.filter((l) => l.onFailure).length;
    if (sf && sf * 2 >= ls.length) role.add(t);
  }
  if (!role.size) return role;
  // Until nothing changes (each round adds at least one piece, so it ends; no round limit, dec. 264).
  for (let more = true; more; ) {
    more = false;
    for (const [t, ls] of calls) {
      if (role.has(t) || !ls.every((l) => l.onFailure || role.has(l.from))) continue;
      role.add(t);
      more = true;
    }
  }
  return role;
}

/** What `_build/files/*.json` keeps for each file, by `repo:path`. */
export interface FileStructure {
  symbols: Array<{ name: string; type: string; line: number; end?: number | undefined }>;
  imports: string[];
  /** Each import with its line (dec. 398). `types`: it only brings types; `through`: the file it names, which passes on what `file` declares; `whole`: not by names. */
  imported?: Array<{ file: string; line: number; types?: true | undefined; through?: string | undefined; whole?: true | undefined }> | undefined;
  invokes: StructureInvocation[];
  /** Types, interfaces, enums, classes and constants of the repo that each symbol names (from `_build/files`). */
  references?: Array<{ from: string; file: string; symbol: string; line: number }> | undefined;
  /** Calls the parser could not attribute (`any` type, interface with no known implementation). */
  unresolved?: Array<{ from: string; line: number; call: string; candidates?: string[] | undefined; reason?: string | undefined }> | undefined;
  /** Calls someone declared as a library's (`libraries:` in `calls.yaml`). */
  library?: Array<{ from: string; line: number; call: string; library?: string | undefined }> | undefined;
  /** Test cases it defines, if it is a test file. Empty: it is a test, but its cases could not be read. */
  cases?: TestCase[] | undefined;
  /** Why the code is like that, in the words of its comments (dec. 396). `of`: the symbol it is about; without it, the file. */
  reasons?: Array<{ line: number; text: string; of?: string | undefined; cites?: string[] | undefined; doc?: string | undefined }> | undefined;
  /** Where it clears a cookie or ends the session of whoever called (dec. 419). */
  answers?: StepAnswer[] | undefined;
  /** Methods nobody wrote yet: all `of` does is fail saying so, on `line` (dec. 422). */
  unfinished?: Array<{ line: number; of: string }> | undefined;
  /** What the parser could not read from the file (dec. 278). */
  readIssues?: Array<{ line: number; type: "syntax" | "import" | "path" | "prefix"; detail: string }> | undefined;
}

export interface TestCase {
  name: string;
  line: number;
  /** The `describe`/`context` blocks that contain it, from the outside in. */
  group?: string | undefined;
}

/** A test file of a feature. */
export interface CardTest {
  file: string;
  cases: TestCase[];
  /** Files of the product it imports. Absent in cards of an older version. */
  covers?: string[];
  /**
   * Why it belongs to this feature: `location`, it is inside its `code`; `imports`, it is elsewhere and no other feature
   * imports more files from it than this one.
   */
  by: "location" | "imports";
}

/** What a step touches: a table (`reads_from`/`writes_to`), a service or external (`calls`) or a queue (`publishes_to`/`consumes_from`). */
export interface Touch {
  verb: string;
  to: string;
  endpoint: string | null;
  /** The table exists in the code but has no page in the brain: `to` is its physical name. */
  noPage?: true;
  /** Columns of the table that step reads or writes, if the index knows them. */
  columns?: string[];
  /** External effect: the step's first call to that external (`transporter.sendMail`) and its line. */
  call?: string;
  line?: number;
  /**
   * An HTTP call that was joined to no endpoint: a service outside the project, or one that is not indexed. `to` is what the
   * call says (`POST ${env:PORTAL_URL}/reset`), not a node: the walk leaves the code there, it does not end (dec. 417).
   */
  unjoined?: true;
}

/** Table accesses the index could not resolve because the table has no page (`pending` in the extraction). */
export function tablesWithoutPage(contents: string[]): Array<{ verb: string; table: string; evidence: string }> {
  const out: Array<{ verb: string; table: string; evidence: string }> = [];
  for (const c of contents) {
    try {
      const j = JSON.parse(c) as { pending?: Array<{ verb: string; reference: string; goal?: string; evidence: string; candidates?: unknown[] }> };
      for (const p of j.pending ?? []) {
        if ((p.verb === "reads_from" || p.verb === "writes_to") && !p.candidates?.length) out.push({ verb: p.verb, table: p.goal ?? p.reference, evidence: p.evidence });
      }
    } catch {
      /* ignorado */
    }
  }
  return out;
}

/** HTTP calls the index joined to no endpoint (`pending` in the extraction), as they are written. */
export function unjoinedCalls(contents: string[]): Array<{ reference: string; evidence: string }> {
  return contents.flatMap((c) => {
    try {
      const j = JSON.parse(c) as { pending?: Array<{ verb: string; reference: string; evidence: string; call?: unknown }> };
      return (j.pending ?? []).filter((p) => p.verb === "calls" && p.call).map((p) => ({ reference: p.reference, evidence: p.evidence }));
    } catch {
      return [];
    }
  });
}

/** What each index left out (dec. 384): tables only a database description lists, and queries whose table could not be read. */
export function leftOutTables(contents: string[]): { tables: Array<{ table: string; evidence: string }>; unread: string[] } {
  const out: { tables: Array<{ table: string; evidence: string }>; unread: string[] } = { tables: [], unread: [] };
  for (const c of contents) {
    try {
      const j = JSON.parse(c) as { unusedTables?: Array<{ table: string; evidence: string }>; unreadQueries?: string[] };
      out.tables.push(...(j.unusedTables ?? []));
      out.unread.push(...(j.unreadQueries ?? []));
    } catch {
      /* `compile` reports the unreadable ones */
    }
  }
  return out;
}

/**
 * What a step answers whoever called with: it clears a cookie or ends the session, or gives data the back end already has: an
 * environment variable, a fixed value, or one held in memory, in the configuration or in the request (dec. 421). In
 * `_build/files`, `of` marks a method explained whole and `passes` one that only passes on what another answers.
 */
export interface StepAnswer {
  line: number;
  what: "clears_cookie" | "ends_session" | "reads_env" | "fixed" | "held" | "passes";
  name?: string | undefined;
  of?: string | undefined;
}

/** An answer in words, for the model. */
export const answerText = (a: StepAnswer) => ({ clears_cookie: `clears the cookie${a.name ? ` ${a.name}` : ""}`, ends_session: "ends the session", reads_env: `gives the environment variable ${a.name ?? ""}`.trimEnd(), fixed: "gives a fixed value", held: "gives a value it already has (configuration, memory or the request)", passes: "passes on the answer" })[a.what];

export interface Step {
  symbol: string;
  evidence: string;
  layer: Layer;
  /**
   * Position in the walk tree (the indentation: 0 = the starting method) and who calls it (`from`). It is the shape of the
   * tree, not a measure: a method called from two places is expanded where the walk reached it first. To measure, use
   * `depth` (dec. 281).
   */
  level: number;
  /**
   * Minimum distance, in calls, from the start of the question (the endpoint or screen is 0, its method 1; from a method,
   * that method is 0), through the walk steps. Same in every appearance of the method and independent of the order in which
   * the calls are written (dec. 281). Absent in indexes older than version 7.
   */
  depth?: number;
  from: string | null;
  touches: Touch[];
  /** It answers whoever called with something done: a walk may end here with no table or service behind (dec. 419). */
  answers?: StepAnswer[];
  /** Nobody wrote it yet: all it does is fail saying so, on this line. The walk was not cut there: it has nowhere to go on (dec. 422). */
  unfinished?: number;
  /** Known gap: e.g. a repository with no table access detected. Absent if there is nothing to warn about. */
  notice?: string;
  /**
   * The method already appeared earlier in this walk: it is not expanded again and `touches` summarizes what it touched that
   * time (itself and what it calls). `cycle` if it reaches itself while being walked (recursion).
   */
  repeats?: "before" | "cycle";
  /** Reached deferred, by an event or a queue with this key; or by HTTP (`HTTP <endpoint>`) when crossing a service. */
  via?: string;
  /**
   * What the method calls only if something fails (`onFailure`: inside a `catch`, a `.catch(cb)`, an `if err != nil`):
   * they are not walk steps, they are reported apart. `file` is the one of the called method (`repo:path`), `evidence` the
   * line of the call.
   */
  onFailure?: StepFailure[];
  /** `error_handling`: the step is a piece used almost only when something fails (see `errorHandlingRoles`). */
  role?: typeof ERROR_HANDLING_ROLE;
  /**
   * The step runs only if something fails: it is reached through the error path of a step above (`onFailure`). It is walked
   * anyway, and what it touches counts (a "find or create" that inserts in the catch really writes), but marked (dec. 265).
   */
  onlyOnFailure?: true;
  /** Reached through a call joined by a rule of the project profile (origin `profile`, dec. 285): the id of the rule. */
  profile?: string;
}

/** See `Step.onFailure`. */
export interface StepFailure {
  symbol: string;
  file: string;
  evidence: string;
  role?: typeof ERROR_HANDLING_ROLE;
}

export interface Walk {
  endpoint: string;
  /** Steps in call order (depth-first walk). Empty if the method that serves it was not found. */
  steps: Step[];
  /** Present if the walk was cut by depth or number of steps. */
  truncated?: true;
}

export interface DomainElement {
  file: string;
  /** Classes, interfaces, types and enums of the file; functions are only counted. */
  elements: string[];
  functions: number;
  /** Feature that owns the file, if it is another one. */
  of: string | null;
  /** Other features that also use it. */
  usedBy: string[];
}

export interface FeatPage {
  id: string;
  code: string[];
  body: string;
  specs?: Spec[];
  cases?: UseCase[];
  technical?: Technical[];
}

const plain = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** How the index calls the cases whose name is only known when they run. */
const AT_RUN_TIME = "(several cases built at run time";
/**
 * The case of a test file a page cites: by its name (or `group › name`), by a name its table of cases gives when it runs,
 * or, if the file builds names while running, the place where it does: the cited one can come from there.
 */
export function citedCase<T extends { name: string; group?: string | undefined }>(cases: T[], cited: string): T | undefined {
  const q = plain(cited), full = (x: T) => `${x.group ?? ""} › ${x.name}`;
  return cases.find((x) => plain(x.name) === q) ?? cases.find((x) => plain(full(x)) === q) ?? cases.find((x) => filledIn(cited, x.name)) ?? cases.find((x) => x.name.startsWith(AT_RUN_TIME));
}

/**
 * Joins each specification with the index: the test case by its name (or `group › name`), not by its line, which moves
 * with every change. What is not found stays in `broken`; for an unindexed repo it cannot be known, and it is not marked.
 * Nor for a file of a type the index of that repo does not read (a configuration `.yaml` in a PHP repo): its absence does
 * not say it was moved.
 */
export function resolveSpecs(specs: Spec[], structure: Map<string, FileStructure>): CardSpec[] {
  const extension = (path: string) => /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";
  // The extensions the index reads in each repo.
  const read = new Map<string, Set<string>>();
  for (const k of structure.keys()) {
    const repo = k.slice(0, k.indexOf(":"));
    (read.get(repo) ?? read.set(repo, new Set()).get(repo)!).add(extension(k));
  }
  const indexed = new Set(read.keys());
  return specs.map((e) => {
    const broken: string[] = [];
    for (const a of e.files ?? []) {
      const k = a.replace(/#.*$/, "");
      const repo = k.slice(0, k.indexOf(":"));
      if (read.get(repo)?.has(extension(k)) && !structure.has(k)) broken.push(a);
    }
    const tests: CardSpec["tests"] = [];
    for (const t of e.tests ?? []) {
      const m = TEST_REF.exec(t);
      if (!m) continue;
      const file = `${m[1]}:${m[2]}`;
      const cases = structure.get(file)?.cases;
      if (!cases) {
        if (indexed.has(m[1]!)) broken.push(t);
        else tests.push({ file: file, ...(m[3] ? { case: m[3].trim() } : {}) });
        continue;
      }
      if (!m[3]) {
        tests.push({ file: file, cases: cases.length });
        continue;
      }
      const c = citedCase(cases, m[3]);
      if (c) tests.push({ file: file, case: c.name.startsWith(AT_RUN_TIME) ? m[3].trim() : c.name, line: c.line });
      else broken.push(t);
    }
    return { id: e.id, text: e.text, type: e.type, status: e.status ?? "proposed", files: [...(e.files ?? [])], tests, broken: broken, ...(e.manual ? { manual: e.manual } : {}), ...(e.finding ? { finding: e.finding } : {}), ...(e.problem ? { problem: e.problem } : {}), ...(e.breaks?.length ? { breaks: e.breaks } : {}) };
  });
}

const withoutBacklinks = (bodyIn: string) => {
  const body = withoutLegacyBacklinks(bodyIn);
  const i = body.indexOf(START_MARK);
  if (i < 0) return body.trim();
  const f = body.indexOf(END_MARK, i);
  return (body.slice(0, i) + (f >= 0 ? body.slice(f + END_MARK.length) : "")).trim();
};

/** Edges from all the extraction JSONs; the unreadable ones are ignored (`index` reports them). */
export function extractionEdges(contents: string[]): ExtractionEdge[] {
  const out: ExtractionEdge[] = [];
  for (const c of contents) {
    try {
      // `accesses` carries each access with its evidence; `edges` (old indexes) only one per pair.
      const j = JSON.parse(c) as { edges?: ExtractionEdge[]; accesses?: ExtractionEdge[] };
      for (const a of j.accesses ?? j.edges ?? []) if (a && typeof a.evidence === "string") out.push(a);
    } catch {
      /* ignorado */
    }
  }
  return out;
}

const DOMAIN_TYPES = new Set(["class", "interface", "type", "enum"]);
/**
 * A test by its path alone, where there is no doubt: `x.test.ts`, `x_test.go`, `x_spec.rb`, and the folders of tests (`tests/`,
 * `Shop.Tests/`, RSpec's `spec/`). `XTest.java` is not enough: an entity may be called that (`LOOKS_TEST` asks for cases inside,
 * and the project profile says which files its engine runs).
 */
export const IS_TEST = /[._-](test|spec)\.[^./]+$|(^|\/)(__tests__|__mocks__|tests?|e2e|cypress|fixtures)\/|(^|\/)(?:[\w.-]+\.)?(?:Unit|Integration)?Tests\/|(^|\/)spec\/.*\.rb$/;

/**
 * Keeps the steps that matter: methods of classes and what touches data or services. Loose functions that touch nothing
 * (format, validate, escape) are omitted and their children hang from the nearest visible step.
 */
export function prune(steps: Step[]): Step[] {
  // Functions on the way to something that touches data or services are also shown: on the front end they are the
  // components and hooks between the screen and the API call.
  const path = new Set<Step>();
  // A repeated step that summarizes what it touched also counts: otherwise a loose function would show or not depending on
  // which call is written first (the one that expanded the method the first time), and the walk would depend on order (dec. 281).
  steps.forEach((p, i) => {
    if (!p.touches.length) return;
    let level = p.level;
    for (let j = i - 1; j >= 0 && level > 0; j--) {
      if (steps[j]!.level < level) {
        path.add(steps[j]!);
        level = steps[j]!.level;
      }
    }
  });
  const visible = (p: Step) => p.level === 0 || p.symbol.includes(".") || p.touches.length > 0 || !!p.answers || !!p.unfinished || !!p.notice || !!p.onFailure?.length || path.has(p);
  const out: Step[] = [];
  const stack: Array<{ level: number; visible: Step | null }> = [];
  for (const p of steps) {
    while (stack.length && stack[stack.length - 1]!.level >= p.level) stack.pop();
    const parent = [...stack].reverse().find((x) => x.visible)?.visible ?? null;
    if (visible(p)) {
      const q = { ...p, level: parent ? parent.level + 1 : 0, from: parent ? parent.symbol : null };
      out.push(q);
      stack.push({ level: p.level, visible: q });
    } else stack.push({ level: p.level, visible: null });
  }
  return out;
}
/**
 * The depth of each step (dec. 281): the minimum distance in calls from the start, through the edges of the tree (each
 * step hangs from the one above in its indentation), with a breadth-first walk. A method is the same in all its
 * appearances (the first that was expanded and the `repeats`), so all of them carry the same number, and it does not depend
 * on the order in which the calls are written. `base`: the depth of the indentation-0 steps.
 */
export function withDepth(steps: Step[], base = 0): Step[] {
  const key = (p: Step) => `${p.evidence.slice(0, p.evidence.indexOf("#") < 0 ? undefined : p.evidence.indexOf("#"))}#${p.symbol}`;
  const children = new Map<string, string[]>();
  const roots: string[] = [];
  const stack: string[] = [];
  for (const p of steps) {
    const k = key(p);
    stack.length = p.level;
    const parent = p.level > 0 ? stack[p.level - 1] : undefined;
    if (parent === undefined) roots.push(k);
    else if (parent !== k) (children.get(parent) ?? children.set(parent, []).get(parent)!).push(k);
    stack[p.level] = k;
  }
  const depth = new Map<string, number>();
  const queue: string[] = [];
  for (const k of roots) if (!depth.has(k)) { depth.set(k, base); queue.push(k); }
  for (let i = 0; i < queue.length; i++) {
    const k = queue[i]!, d = depth.get(k)!;
    for (const h of children.get(k) ?? []) if (!depth.has(h)) { depth.set(h, d + 1); queue.push(h); }
  }
  for (const p of steps) p.depth = depth.get(key(p)) ?? base + p.level;
  return steps;
}
/** Only the root, what touches data or services and the steps on the way to that (for screen walks). */
export function pathOnly(steps: Step[]): Step[] {
  const remain = new Set<number>();
  steps.forEach((p, i) => {
    if (p.level === 0) remain.add(i);
    if (!p.touches.length && !p.notice) return;
    remain.add(i);
    let level = p.level;
    for (let j = i - 1; j >= 0 && level > 0; j--) if (steps[j]!.level < level) { remain.add(j); level = steps[j]!.level; }
  });
  return steps.filter((_, i) => remain.has(i));
}
/** Walk limits: visible steps (those left after `prune`) and depth. */
export interface WalkLimits {
  steps: number;
  level: number;
  /** Follow an HTTP call to a known endpoint down to the method that serves it (front → back, service → service). */
  crossHttp?: boolean;
}
/** For the viewer card: what a person reads. */
export const CARD_LIMITS: WalkLimits = { steps: Infinity, level: Infinity };
/** For the card's screens: the component tree is wide; it is walked deep and then only the path to the API remains. */
export const SCREEN_LIMITS: WalkLimits = { steps: Infinity, level: Infinity };
/** For an agent's queries: complete; the token budget cuts afterwards. */
export const AGENT_LIMITS: WalkLimits = { steps: Infinity, level: Infinity, crossHttp: true };
const EV = /^([^:]+:[^#]+)(?:#L(\d+))?/;
const elements = (e: FileStructure | undefined) => (e?.symbols ?? []).filter((s) => s.type !== "method" && s.type !== "constant").map((s) => s.name);

/** Method or function that serves the line of an endpoint: the one that contains it, or the next method if the line is its decorator. */
export function lineSymbol(e: FileStructure, line: number): FileStructure["symbols"][number] | null {
  const fn = e.symbols.filter((s) => s.type === "method" || s.type === "function");
  const inside = fn.filter((s) => s.line <= line && line <= (s.end ?? s.line));
  if (inside.length) return inside.reduce((a, b) => (b.line > a.line ? b : a));
  const after = fn.filter((s) => s.type === "method" && s.line > line && s.line - line <= 40);
  return after.length ? after.reduce((a, b) => (b.line < a.line ? b : a)) : null;
}

const REPOSITORY_LOOKS = /repositor|[/.-]dao[/.]|[.-]sql\.|Repository\.php$/i;
export const NO_TABLE_NOTICE = "could not detect which table it accesses (possibly hand-built SQL or a dynamic table)";

/** Marks the repository steps that touch no table, neither themselves nor what they call: silence is not "touches nothing". */
function markGaps(steps: Step[]): Step[] {
  return steps.map((p, i) => {
    if (p.notice || p.unfinished || p.touches.length || p.repeats === "cycle" || !REPOSITORY_LOOKS.test(p.evidence)) return p;
    for (let j = i + 1; j < steps.length && steps[j]!.level > p.level; j++) if (steps[j]!.touches.length) return p;
    return { ...p, notice: NO_TABLE_NOTICE };
  });
}

/** What a method can touch: tables, services and queues. */
const TOUCH_VERBS = new Set(["reads_from", "writes_to", "calls", "publishes_to", "consumes_from"]);
const sameTouch = (a: Touch, b: Touch) => a.verb === b.verb && a.to === b.to && a.endpoint === b.endpoint;
const touchOrder = (a: Touch, b: Touch) => cmpTuple([a.verb, a.to, a.endpoint ?? ""], [b.verb, b.to, b.endpoint ?? ""]);

/** Notice of an unresolved dynamic dispatch step (a generic executor walked without knowing who calls it). */
export const DISPATCH_NOTICE = "unresolved dynamic dispatch";

/** A dynamic dispatch the index could not resolve: where the call is and why. */
export interface UnresolvedDispatch {
  /** `repo:path` of the file where the call is (the executor, or whoever calls it without binding it). */
  file: string;
  from: string;
  line: number;
  /**
   * `variable`: the receiver is a variable that cannot be resolved. `no_binding`: a generic executor is called without
   * knowing what is passed in the parameter it dispatches on (`call` is the executor).
   */
  reason: "variable" | "no_binding";
  call: string;
  candidates: number;
}

/**
 * The unresolved dynamic dispatches of an index: calls on a variable typed with an interface with several implementations,
 * and calls to a generic executor that do not say what they pass it. In both cases the walk leaves a notice instead of
 * opening all the candidates; they are completed with an extractor (`dispatch`/`binding`) or in `calls.yaml`.
 */
export function unresolvedDispatches(structure: Map<string, FileStructure>): UnresolvedDispatch[] {
  const out: UnresolvedDispatch[] = [];
  // Executors: `repo:path#symbol` → parameters they dispatch on, with the call and how many candidates it has.
  const executors = new Map<string, Map<string, { call: string; candidates: number }>>();
  for (const [k, e] of structure) {
    const seen = new Set<string>();
    for (const i of e.invokes) {
      if (!i.dispatch || seen.has(`${i.from}\u0000${i.line}\u0000${i.dispatch.by}`)) continue;
      seen.add(`${i.from}\u0000${i.line}\u0000${i.dispatch.by}`);
      if (i.dispatch.by === "?") out.push({ file: k, from: i.from, line: i.line, reason: "variable", call: i.dispatch.call, candidates: i.dispatch.candidates });
      else {
        const x = executors.get(`${k}#${i.from}`) ?? executors.set(`${k}#${i.from}`, new Map()).get(`${k}#${i.from}`)!;
        x.set(i.dispatch.by, { call: i.dispatch.call, candidates: i.dispatch.candidates });
      }
    }
  }
  // An executor that passes its parameter to another (`binding.of`) also dispatches on it.
  for (const [k, e] of structure) {
    const repo = k.slice(0, k.indexOf(":"));
    for (const i of e.invokes) {
      const target = executors.get(`${repo}:${i.file}#${i.symbol}`);
      if (!target) continue;
      for (const l of i.binding ?? []) {
        if (l.of === undefined || !target.has(l.by)) continue;
        const x = executors.get(`${k}#${i.from}`) ?? executors.set(`${k}#${i.from}`, new Map()).get(`${k}#${i.from}`)!;
        if (!x.has(l.of)) x.set(l.of, target.get(l.by)!);
      }
    }
  }
  for (const [k, e] of structure) {
    const repo = k.slice(0, k.indexOf(":"));
    // A test defines no flows: what calls an executor (or reads its mock) leaves no dispatch to resolve.
    if (IS_TEST.test(k.slice(repo.length + 1))) continue;
    for (const i of e.invokes) {
      const target = executors.get(`${repo}:${i.file}#${i.symbol}`);
      if (!target || i.dispatch) continue;
      for (const [by, d] of target) {
        const l = i.binding?.find((x) => x.by === by);
        // What is passed is a parameter of the caller: whoever calls it resolves it (it is counted there).
        if (l?.to?.length || (l?.of !== undefined && executors.get(`${k}#${i.from}`)?.has(l.of))) continue;
        out.push({ file: k, from: i.from, line: i.line, reason: "no_binding", call: `${i.symbol} → ${d.call}`, candidates: d.candidates });
      }
    }
  }
  return out.sort((a, b) => cmp(a.file, b.file) || a.line - b.line || cmp(a.call, b.call));
}

/** What was passed in each parameter a generic executor dispatches on: class chains (`file#Class`). */
type Bindings = Map<string, string[][]>;
const bindingsSignature = (l: Bindings) => [...l].sort((a, b) => cmp(a[0], b[0])).map(([k, v]) => `${k}=${v.map((c) => c[0]).join("+")}`).join(";");
/** The bindings the call `i` enters with: the classes it passes, or what the caller was given in that parameter. */
function bindingsChildren(i: StructureInvocation, bindings: Bindings | undefined): Bindings | undefined {
  if (!i.binding?.length) return undefined;
  const out: Bindings = new Map();
  for (const l of i.binding) {
    if (l.to?.length) out.set(l.by, l.to);
    else if (l.of !== undefined) {
      const v = bindings?.get(l.of);
      if (v) out.set(l.by, v);
    }
  }
  return out.size ? out : undefined;
}

/**
 * Touches that are not in the extraction and apply to a walk, by file (`repo:path`) and line: the calls served by
 * another brain (dec. 319). They enter before pruning, like those of the extraction: a loose function that only calls
 * another brain touches something, and is shown.
 */
export type ExtraTouches = Map<string, Array<{ line: number; touch: Touch }>>;

export interface Walker {
  /** Method or function that serves an endpoint (by the endpoint's evidence). */
  handler(endpoint: string): { file: string; symbol: string } | null;
  fromEndpoint(endpoint: string, extra?: ExtraTouches): Walk;
  /** `base`: the depth of the start method (0 if it is asked for directly; 1 if reached from an endpoint or screen). */
  fromSymbol(file: string, symbol: string, base?: number, extra?: ExtraTouches): { steps: Step[]; truncated: boolean };
}

/** Walks over the invocations of `_build/files`, with the accesses and calls of the extraction attributed to each method. */
export function createWalker(
  graph: Graph,
  structure: Map<string, FileStructure>,
  edges: ExtractionEdge[],
  withoutPage: Array<{ verb: string; table: string; evidence: string }> = [],
  limits: WalkLimits = CARD_LIMITS,
  /** HTTP calls joined to no endpoint; asked for on the first walk, when they are all known. */
  unjoined?: () => Array<{ reference: string; evidence: string }>,
): Walker {
  const node = new Map(graph.nodes.map((n) => [n.id, n]));
  const roles = errorHandlingRoles(structure);
  const touches = new Map<string, Array<{ line: number; touch: Touch }>>();
  for (const a of edges) {
    if (!TOUCH_VERBS.has(a.verb)) continue;
    const m = EV.exec(a.evidence);
    if (!m?.[2]) continue;
    touches.set(m[1]!, [...(touches.get(m[1]!) ?? []), { line: Number(m[2]), touch: { verb: a.verb, to: a.to, endpoint: a.endpoint, ...(a.columns?.length ? { columns: a.columns } : {}), ...(a.call ? { call: a.call, line: Number(m[2]) } : {}) } }]);
  }
  for (const p of withoutPage) {
    const m = EV.exec(p.evidence);
    if (!m?.[2]) continue;
    touches.set(m[1]!, [...(touches.get(m[1]!) ?? []), { line: Number(m[2]), touch: { verb: p.verb, to: p.table, endpoint: null, noPage: true } }]);
  }
  let waiting = unjoined;
  const joinWaiting = () => {
    for (const p of waiting?.() ?? []) {
      const m = EV.exec(p.evidence);
      if (m?.[2]) touches.set(m[1]!, [...(touches.get(m[1]!) ?? []), { line: Number(m[2]), touch: { verb: "calls", to: p.reference, endpoint: null, line: Number(m[2]), unjoined: true } }]);
    }
    waiting = undefined;
  };
  const handler = (ep: string) => {
    const ev = node.get(ep)?.attributes["evidence"];
    const m = typeof ev === "string" ? EV.exec(ev) : null;
    const e = m?.[2] ? structure.get(m[1]!) : undefined;
    const h = e ? lineSymbol(e, Number(m![2])) : null;
    return h ? { file: m![1]!, symbol: h.name } : null;
  };
  const fromSymbol = (start: string, startSymbol: string, base = 0, extra?: ExtraTouches) => {
    joinWaiting();
    const steps: Step[] = [];
    let truncated = false;
    // What each visited method touched, adding what it calls; `null` while it is being walked (recursion).
    const summary = new Map<string, Touch[] | null>();
    let visible = 0;
    // Generator with an explicit stack (H11, dec. 300): each `yield` is the visit to a child; a chain of thousands of methods
    // does not overflow the stack.
    type Visit = [file: string, symbol: string, level: number, from: string | null, via?: string | undefined, bindings?: Bindings | undefined, inFailure?: boolean, byProfile?: string | undefined];
    const visit = function* (file: string, symbol: string, level: number, from: string | null, via?: string, bindings?: Bindings, inFailure = false, byProfile?: string): Generator<Visit, void, void> {
      // A generic executor is a different one depending on what it is passed: its summary is keyed by binding.
      const k = `${file}#${symbol}${bindings?.size ? `|${bindingsSignature(bindings)}` : ""}`;
      // Only the visible steps count; loose functions that touch nothing are pruned afterwards.
      if (visible >= limits.steps || steps.length >= limits.steps * 5 || level > limits.level) {
        truncated = true;
        return;
      }
      const fileStructure = structure.get(file);
      const s = fileStructure?.symbols.find((x) => x.name === symbol);
      const startLine = s?.line ?? 1, endLine = s?.end ?? startLine;
      const base = { symbol: symbol, evidence: `${file}#L${startLine}`, layer: layerOf(file, symbol), level: level, from: from, ...(via ? { via } : {}), ...(roles.has(`${file}#${symbol}`) ? { role: ERROR_HANDLING_ROLE } : {}), ...(inFailure ? { onlyOnFailure: true as const } : {}), ...(byProfile ? { profile: byProfile } : {}) };
      if (summary.has(k)) {
        const r = summary.get(k);
        steps.push({ ...base, touches: r ? [...r] : [], repeats: r ? "before" : "cycle" });
        if (symbol.includes(".") || r?.length) visible++;
        return;
      }
      summary.set(k, null);
      const stepTouches: Touch[] = [];
      const deExtra = extra?.get(file);
      for (const t of deExtra ? [...(touches.get(file) ?? []), ...deExtra] : (touches.get(file) ?? [])) {
        if (t.line < startLine || t.line > endLine) continue;
        // Another brain serves it: it is not a call to nowhere.
        if (t.touch.unjoined && deExtra?.some((x) => x.line === t.line)) continue;
        const existing = stepTouches.find((x) => sameTouch(x, t.touch));
        // Two accesses to the same table in the same method: one touch, with the columns of both.
        if (!existing) stepTouches.push({ ...t.touch });
        else if (t.touch.columns?.length) existing.columns = [...new Set([...(existing.columns ?? []), ...t.touch.columns])].sort();
      }
      stepTouches.sort(touchOrder);
      const stepsStart = steps.length;
      const answers = fileStructure?.answers?.filter((a) => !a.of && a.line >= startLine && a.line <= endLine);
      const unfinished = fileStructure?.unfinished?.find((u) => u.of === symbol);
      steps.push({ ...base, touches: stepTouches, ...(answers?.length ? { answers } : {}), ...(unfinished ? { unfinished: unfinished.line } : {}) });
      if (level === 0 || symbol.includes(".") || stepTouches.length) visible++;
      const repo = file.slice(0, file.indexOf(":"));
      const children = new Set<string>();
      const withoutBind = new Map<string, StructureInvocation[]>();
      // The error path is annotated on the step (once per called method, the first line) and walked after the normal flow, with
      // its steps marked `onlyOnFailure`: what it touches also counts (dec. 265). It used to be excluded, and a "find or create"
      // that inserts in the catch left the write outside the flow and outside `impact`.
      const failures = new Map<string, StepFailure>();
      const failureInvokes: StructureInvocation[] = [];
      const flow = new Set<string>();
      for (const i of fileStructure?.invokes ?? []) {
        if (i.from !== symbol) continue;
        const target = `${repo}:${i.file}#${i.dispatch && i.onFailure ? i.dispatch.abstract : i.symbol}`;
        if (i.onFailure) {
          if (!failures.has(target)) {
            failures.set(target, { symbol: i.dispatch ? i.dispatch.abstract : i.symbol, file: `${repo}:${i.file}`, evidence: `${file}#L${i.line}`, ...(roles.has(target) ? { role: ERROR_HANDLING_ROLE } : {}) });
            failureInvokes.push(i);
          }
          continue;
        }
        flow.add(target);
        if (i.dispatch) {
          // Dynamic dispatch: only the candidate the caller passed; if unknown, a step with a notice.
          const a = i.dispatch.by === "?" ? undefined : bindings?.get(i.dispatch.by);
          if (!a) {
            const g = `${i.line}\u0000${i.dispatch.by}\u0000${i.dispatch.abstract}`;
            withoutBind.set(g, [...(withoutBind.get(g) ?? []), i]);
            continue;
          }
          const cls = `${i.file}#${i.symbol.slice(0, i.symbol.lastIndexOf("."))}`;
          const all = (fileStructure?.invokes ?? []).filter((x) => x.from === symbol && x.line === i.line && x.dispatch?.by === i.dispatch!.by);
          // The candidate of each passed class is the first in its chain (itself or a base) that implements the member.
          const chosen = a.some((cad) => cad.find((c) => all.some((x) => `${x.file}#${x.symbol.slice(0, x.symbol.lastIndexOf("."))}` === c)) === cls);
          if (!chosen) continue;
        }
        const hl = bindingsChildren(i, bindings);
        const h = `${i.file}#${i.symbol}\u0000${i.via ?? ""}\u0000${hl ? bindingsSignature(hl) : ""}`;
        if (children.has(h)) continue;
        children.add(h);
        yield [`${repo}:${i.file}`, i.symbol, level + 1, symbol, i.via, hl, inFailure, i.profile];
      }
      // What is also called in the normal flow is already a step: it is not repeated as an error path.
      const onlyOnFailure = [...failures].filter(([k]) => !flow.has(k)).map(([, f]) => f);
      for (const i of failureInvokes) {
        const target = `${repo}:${i.file}#${i.dispatch ? i.dispatch.abstract : i.symbol}`;
        if (flow.has(target)) continue;
        // A dynamic dispatch on the error path stays annotated in `onFailure`, without choosing an implementation.
        if (i.dispatch) continue;
        const hl = bindingsChildren(i, bindings);
        const h = `${i.file}#${i.symbol}\u0000${i.via ?? ""}\u0000${hl ? bindingsSignature(hl) : ""}`;
        if (children.has(h)) continue;
        children.add(h);
        yield [`${repo}:${i.file}`, i.symbol, level + 1, symbol, i.via, hl, true, i.profile];
      }
      if (onlyOnFailure.length) steps[stepsStart]!.onFailure = onlyOnFailure.sort((a, b) => cmp(a.evidence, b.evidence) || cmp(a.symbol, b.symbol));
      for (const group of withoutBind.values()) {
        const d = group[0]!.dispatch!;
        const names = [...new Set(group.map((x) => x.symbol))].sort(cmp);
        const list = names.slice(0, 6).join(", ") + (names.length > 6 ? ", …" : "");
        steps.push({
          symbol: d.abstract,
          evidence: `${file}#L${group[0]!.line}`,
          layer: base.layer,
          level: level + 1,
          from: symbol,
          touches: [],
          notice: `${DISPATCH_NOTICE}: \`${d.call}\` can go to ${d.candidates} implementations (${list}); which one depends on the caller`,
        });
      }
      if (limits.crossHttp) {
        for (const t of stepTouches) {
          const h = t.verb === "calls" && t.endpoint ? handler(t.endpoint) : null;
          if (h) yield [h.file, h.symbol, level + 1, symbol, `HTTP ${t.endpoint}`, undefined, inFailure];
        }
      }
      const total: Touch[] = [];
      for (const p of steps.slice(stepsStart)) for (const t of p.touches) if (!total.some((x) => sameTouch(x, t))) total.push(t);
      summary.set(k, total.sort(touchOrder));
    };
    walkWithStack(visit, start, startSymbol, 0, null);
    return { steps: withDepth(markGaps(prune(steps)), base), truncated: truncated };
  };
  return {
    handler: handler,
    fromSymbol: fromSymbol,
    fromEndpoint: (ep, extra) => {
      const h = handler(ep);
      if (!h) return { endpoint: ep, steps: [] };
      const r = fromSymbol(h.file, h.symbol, 1, extra);
      // It answers with what the back end already has, only if every method of the walk is explained and none goes anywhere.
      const own = (p: Step) => structure.get(p.evidence.slice(0, p.evidence.lastIndexOf("#")))?.answers?.filter((a) => a.of === p.symbol) ?? [];
      const asked = READ_METHODS.has(String(node.get(ep)?.attributes["method"] ?? "").toUpperCase());
      if (asked && !r.truncated && !r.steps.some((p) => p.touches.length || p.answers || p.notice || (!p.onlyOnFailure && !own(p).length))) {
        // What a log or the error path gives is not the answer. With a variable, what goes along with it does not matter.
        const gives = r.steps.filter((p) => !p.repeats && !p.onlyOnFailure && !/log/i.test(p.symbol)).map((p) => ({ p, own: own(p).filter((a) => a.what !== "passes") }));
        const env = gives.some((g) => g.own.some((a) => a.what === "reads_env"));
        for (const g of gives) {
          const xs = g.own.filter((a) => !env || a.what === "reads_env").map(({ of: _of, ...a }) => a);
          if (xs.length) g.p.answers = xs;
        }
      }
      return r.truncated ? { endpoint: ep, steps: r.steps, truncated: true } : { endpoint: ep, steps: r.steps };
    },
  };
}

export function featureCards(
  graph: Graph,
  feats: FeatPage[],
  edges: ExtractionEdge[],
  structure: Map<string, FileStructure> = new Map(),
  withoutPage: Array<{ verb: string; table: string; evidence: string }> = [],
  unjoined: Array<{ reference: string; evidence: string }> = [],
): Card[] {
  const node = new Map(graph.nodes.map((n) => [n.id, n]));
  const inCode = (ev: string | null | undefined, code: string[]) => !!ev && code.some((c) => isWithin(ev, c));
  const owners = (ev: string | null | undefined, except: string) => (ev ? feats.filter((f) => f.id !== except && inCode(ev, f.code)).map((f) => f.id) : []);
  const evidenceEndpoint = (id: string) => {
    const ev = node.get(id)?.attributes["evidence"];
    return typeof ev === "string" ? ev : null;
  };

  const rec = createWalker(graph, structure, edges, withoutPage, CARD_LIMITS, () => unjoined);
  const screenWalker = createWalker(graph, structure, edges, withoutPage, SCREEN_LIMITS);
  const incoming = new Map<string, Array<{ from: string; evidence: string }>>();
  for (const e of graph.edges) if (e.verb === "navigates_to") incoming.set(e.to, [...(incoming.get(e.to) ?? []), { from: e.from, evidence: e.evidence ?? "" }]);
  // What a screen is made of inside its feature: following imports, without leaving the feature's code.
  const madeOf = (component: string, code: string[]): string[] => {
    const file = component.slice(0, component.lastIndexOf("#")), seen = new Set([file]), todo = [file];
    for (let k = todo.pop(); k !== undefined; k = todo.pop())
      for (const i of structure.get(k)?.imports ?? []) {
        const to = `${k.slice(0, k.indexOf(":"))}:${i}`;
        if (seen.has(to) || IS_TEST.test(i) || !inCode(to, code)) continue;
        seen.add(to);
        todo.push(to);
      }
    return [...seen].sort(cmp);
  };
  const screensOf = (code: string[]): CardScreen[] =>
    graph.nodes
      .filter((n) => n.type === "screen")
      .flatMap((n): CardScreen[] => {
        const a = n.attributes as { path: string; components: string[]; wrappedIn: CardScreen["wrappedIn"]; leaves: CardScreen["goesTo"]; fromWrappers?: Array<{ component: string; type: string; evidence: string }> };
        const own = a.components.find((c) => inCode(c.slice(0, c.lastIndexOf("#")), code));
        if (!own) return [];
        // What wraps it (layouts and guards) first: their calls are also the screen's.
        const raw = [...a.wrappedIn.map((e) => e.component).filter((c) => c !== own), own]
          .map((c) => ({ c, r: screenWalker.fromSymbol(c.slice(0, c.lastIndexOf("#")), c.slice(c.lastIndexOf("#") + 1)) }))
          .filter((x) => x.c === own || x.r.steps.some((p) => p.touches.length))
          .map((x) => x.r);
        // The screen is 0 and what it renders, 1; after keeping the path to the API, the depth is measured again.
        const r = { steps: withDepth(pathOnly(raw.flatMap((c) => c.steps)), 1), truncated: raw.some((c) => c.truncated) };
        const endpoints = [...new Set(r.steps.flatMap((p) => p.touches.flatMap((t) => (t.verb === "calls" && t.endpoint ? [t.endpoint] : []))))];
        return [
          {
            id: n.id,
            path: a.path,
            component: own,
            wrappedIn: a.wrappedIn,
            arrivesFrom: [...(incoming.get(n.id) ?? []), ...(a.fromWrappers ?? []).map((d) => ({ from: d.component, evidence: d.evidence, type: d.type }))],
            goesTo: a.leaves,
            endpoints,
            reaches: madeOf(own, code),
            walk: { steps: r.steps, ...(r.truncated ? { truncated: true as const } : {}) },
          },
        ];
      })
      .sort((x, y) => cmp(x.path, y.path));
  const walk = rec.fromEndpoint;
  const domainsOf = new Map<string, Set<string>>();

  // Tests of each feature. A test that lives in a feature's code belongs to that feature. One that lives outside (a separate
  // `tests/` folder) belongs to the feature it imports most files from; on a tie, to all of them.
  const testsOf = new Map<string, CardTest[]>();
  for (const [k, e] of structure) {
    // It is a test if the index read cases from it (`cases` comes, even empty, in every test file).
    if (!e.cases) continue;
    const covers = [...new Set(e.imports.filter((i) => !IS_TEST.test(i)).map((i) => `${k.slice(0, k.indexOf(":"))}:${i}`))].sort(cmp);
    const add = (id: string, by: CardTest["by"]) => (testsOf.get(id) ?? testsOf.set(id, []).get(id)!).push({ file: k, cases: e.cases!, by: by, covers });
    const testOwners = feats.filter((f) => inCode(k, f.code));
    if (testOwners.length) {
      for (const f of testOwners) add(f.id, "location");
      continue;
    }
    const repo = k.slice(0, k.indexOf(":"));
    const count = new Map<string, number>();
    for (const i of e.imports) {
      if (IS_TEST.test(i)) continue;
      for (const f of feats) if (inCode(`${repo}:${i}`, f.code)) count.set(f.id, (count.get(f.id) ?? 0) + 1);
    }
    const max = Math.max(0, ...count.values());
    for (const [id, n] of count) if (n === max) add(id, "imports");
  }

  const typeOf = new Map(graph.nodes.map((n) => [n.id, n.type]));
  const cards = feats.map((f): Card => {
    const uses = new Map<string, Use>();
    const data = new Map<string, Data>();
    const featsUses = new Set<string>();
    for (const a of edges) {
      if (!inCode(a.evidence, f.code)) continue;
      if (a.verb === "calls") {
        const k = `${a.to}\u0000${a.endpoint ?? ""}`;
        const u = uses.get(k);
        if (!u) uses.set(k, { to: a.to, endpoint: a.endpoint, evidence: a.evidence, times: 1 });
        else {
          u.times++;
          if (cmp(a.evidence, u.evidence) < 0) u.evidence = a.evidence;
        }
        if (a.endpoint) for (const d of owners(evidenceEndpoint(a.endpoint), f.id)) featsUses.add(d);
      } else if (a.verb === "reads_from" || a.verb === "writes_to") {
        const d = data.get(a.to) ?? { table: a.to, reads: 0, writes: 0, evidence: a.evidence };
        if (a.verb === "reads_from") d.reads++;
        else d.writes++;
        if (cmp(a.evidence, d.evidence) < 0) d.evidence = a.evidence;
        data.set(a.to, d);
      }
    }
    const own = [...structure.keys()].filter((k) => inCode(k, f.code) && !IS_TEST.test(k)).sort(cmp);
    const exposes = graph.nodes.filter((n) => n.type === "endpoint" && inCode(evidenceEndpoint(n.id), f.code)).map((n) => n.id);
    const walks = exposes.map((ep) => walk(ep));
    // An external reached by what it exposes (a mail sent by a shared utility, outside its code) is also used by it: if the
    // provider changes, the feature breaks.
    for (const r of walks)
      for (const p of r.steps)
        for (const t of p.touches) {
          if (t.verb !== "calls" || typeOf.get(t.to) !== "ext" || uses.has(`${t.to}\u0000`)) continue;
          uses.set(`${t.to}\u0000`, { to: t.to, endpoint: null, evidence: t.line ? `${p.evidence.replace(/#L\d+$/, "")}#L${t.line}` : p.evidence, times: 1 });
        }
    const domain = new Set<string>();
    const addDomain = (k: string) => {
      const e = structure.get(k);
      if (!e) return;
      if (layerOf(k) === "domain") domain.add(k);
      const repo = k.slice(0, k.indexOf(":"));
      for (const i of e.imports) if (layerOf(`${repo}:${i}`) === "domain" && !IS_TEST.test(i)) domain.add(`${repo}:${i}`);
    };
    own.forEach(addDomain);
    for (const r of walks) for (const p of r.steps) addDomain(EV.exec(p.evidence)![1]!);
    domainsOf.set(f.id, domain);
    const tests = (testsOf.get(f.id) ?? []).sort((a, b) => cmp(a.file, b.file));
    return {
      tests,
      specs: resolveSpecs(f.specs ?? [], structure),
      cases: (f.cases ?? []).map((c) => ({ id: c.id, name: c.name, ...(c.who ? { who: c.who } : {}), specs: [...(c.specs ?? [])], ...(c.problem ? { problem: c.problem } : {}) })),
      ...(f.technical?.length ? { technical: f.technical } : {}),
      walks: walks,
      domain: [],
      id: f.id,
      code: [...f.code].sort(cmp),
      body: withoutBacklinks(f.body),
      files: graph.nodes.filter((n) => n.type === "file" && inCode(n.id, f.code)).length,
      implement: [...new Set(graph.edges.filter((e) => e.verb === "implements" && e.to === f.id).map((e) => e.from))].sort(cmp),
      exposes: exposes,
      uses: [...uses.values()].sort((a, b) => cmpTuple([a.to, a.endpoint ?? ""], [b.to, b.endpoint ?? ""])),
      data: [...data.values()].sort((a, b) => cmp(a.table, b.table)),
      usesFeatures: [...featsUses].sort(cmp),
      usedBy: [],
      screens: screensOf(f.code),
    };
  });
  const byId = new Map(cards.map((f) => [f.id, f]));
  for (const f of cards) for (const u of f.usesFeatures) byId.get(u)?.usedBy.push(f.id);
  for (const f of cards) f.usedBy.sort(cmp);
  const owner = (k: string) => feats.find((f) => inCode(k, f.code))?.id ?? null;
  for (const f of cards) {
    f.domain = [...(domainsOf.get(f.id) ?? [])].sort(cmp).map((k) => {
      const de = owner(k);
      return {
        file: k,
        elements: (structure.get(k)?.symbols ?? []).filter((s) => DOMAIN_TYPES.has(s.type)).map((s) => s.name),
        functions: (structure.get(k)?.symbols ?? []).filter((s) => s.type === "function").length,
        of: de === f.id ? null : de,
        usedBy: cards.filter((g) => g.id !== f.id && domainsOf.get(g.id)?.has(k)).map((g) => g.id),
      };
    });
  }
  return cards.sort((a, b) => cmp(a.id, b.id));
}
