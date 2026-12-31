import { testHelpers, testSupport } from "./test-support.js";
import { readText } from "./read-text.js";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { callKey, INDEX_VERSION, uncommittedContent, shapesIn, secretsNotice, type SecretFinding, maskWithReport, maskSecrets, writeAtomic, type Layer, type RepoPackage, warn, type Progress, IS_TEST, applyDeclaredCalls, applyDeclaredLibraries, CALLS_FILE, readBrainCalls, declaredHttpOf, relativePosix, normalizeEol, cmp, cmpTuple, commitOf, QueryError, FrontmatterSchema, parsePage, stringifyCanonical, endpointId, type Contract } from "@flowbrain/core";
import { completeLearnedAccesses } from "./learned-accesses.js";
import { runExtractors, EXTRACTORS_REPORT_PATH, type ExtractorReport, type ExtractorsOptions } from "./extractors.js";
import { uncommittedChanges, readRepo, prunePackages } from "./repo.js";
import { openapiParser } from "./openapi-parser.js";
import { tsParser } from "./ts-parser.js";
import { phpParser } from "./php-parser.js";
import { baseParser } from "./base/index.js";
import { httpClientCalls } from "./http-clients.js";
import { applyRepoProfile, PROFILE_REPORT_PATH, type ProfileReport } from "./profile/index.js";
import { schemaParser } from "./schema-parser.js";
import { infraParser } from "./infra-parser.js";
import type { RouteContract, Rules, CallFields, Extraction, Shape, RawInfra, RepoListing, RawCall, Parser, SourceRepo } from "./types.js";
import { packageOf } from "./types.js";
import { librariesByAlias } from "./alias.js";
import { IS_TEST_CODE, LOOKS_TEST, testCases } from "./test-cases.js";
import { variableCategory, repoEffects, isExternalHost, environmentVariables } from "./effects.js";
import { addImported } from "./imported.js";
import { addAnswers } from "./answers.js";
import { addOwnData } from "./own-data.js";
import { addUnfinished } from "./unfinished.js";
import { addReasons } from "./reasons.js";
import { markOnFailureByText } from "./on-failure.js";
import { applyExtractorWrappers, repoWrappers } from "./wrappers.js";
import type { EffectCategory, RawEffect } from "./types.js";

/** Parsers in priority order: later ones override shapes and, if authoritative, endpoints. */
export const PARSERS: Parser[] = [tsParser, phpParser, baseParser, openapiParser, schemaParser, infraParser];

export interface PageNode {
  id: string;
  type: string;
  name: string;
  aliases: string[];
  lives_in: string[];
  entry_points: Record<string, string>;
}

export interface ExtractedEdge {
  data: string | null;
  from: string;
  endpoint: string | null;
  evidence: string;
  to: string;
  /** `extractor`: the call, access, effect or event was declared by a project extractor (lower confidence). */
  origin: "parser" | "profile" | "extractor" | "inferred";
  verb: "calls" | "reads_from" | "writes_to" | "publishes_to" | "consumes_from";
  /** Columns read or written, in table accesses where they are known. */
  columns?: string[];
  /** Call to an external (SDK, library or third-party API), as written (`transporter.sendMail`). */
  call?: string;
  /** The external is a third-party dependency the catalog does not classify: a gap for the agent. */
  unclassified?: true;
}

/**
 * An external system the code uses (SDK, library that executes something, third-party API), with the node it goes to:
 * an `ext-` page that matches by package, service or host, or a generated one (`page: false`) that `compile` creates.
 */
export interface IndexExternal {
  id: string;
  name: string;
  category: EffectCategory;
  /** Manifest dependency or HTTP client. */
  dependency: string;
  host?: string;
  /** Environment variables that configure it (names). */
  env?: string[];
  /** `false`: unclassified third-party dependency (gap). */
  classified: boolean;
  /** There is a hand-written page for it. */
  page: boolean;
  /** Services that use it. */
  from: string[];
  /** Each call: evidence and what is called. */
  uses: Array<{ evidence: string; call: string }>;
}

export interface TableSchema {
  table: string;
  evidence: string;
  columns: Array<{ name: string; type: string; nullable: boolean; pk: boolean }>;
  fks: Array<{ columns: string[]; to: string; refColumns: string[]; evidence: string }>;
}

export interface NodeInfra {
  of: string;
  class: string;
  name: string;
  detail: string[];
  evidence: string;
  /** Nodes it depends on, when the compose names match brain pages. */
  dependsOn?: string[];
  /** Owner endpoints it reaches (Ingress path, http event, `route_key`), by id; up to `MAX_ENDPOINTS_INFRA`. */
  endpoints?: string[];
  /** How many endpoints it reaches in total, if more than those listed. */
  endpointsTotal?: number;
  /** Code function that serves it (serverless handler): symbol and evidence. */
  handler?: { symbol: string; evidence: string };
}

const MAX_ENDPOINTS_INFRA = 40;

export interface Pending {
  candidates: Array<{ endpoint: string | null; to: string }>;
  /**
   * Only in HTTP calls: method, analyzed path and where the base comes from (the host, or the `${…}` variable of the
   * URL).
   */
  call?: { method: string; path: string | null; base: string };
  from: string;
  evidence: string;
  reason: string;
  /**
   * What the brain is missing to resolve it: host (`host without node`), physical table (`model without table`) or
   * queue (`queue without node`).
   */
  goal: string | null;
  verb: "calls" | "reads_from" | "writes_to" | "publishes_to" | "consumes_from";
  /** Reconstructed URL, data model or event name. */
  reference: string;
  /** Comes from something a project extractor declared: what the draft proposes from it is not curated. */
  extractor?: true;
}

export interface IndexResult {
  /** What each project extractor did in this run. */
  extractors: ExtractorReport[];
  /** The project profile and the recognized frameworks: rules, matches, coverage and validity (dec. 285-287). */
  profile: ProfileReport;
  /**
   * How the repo was listed and what was not read (no git, large or minified files, skipped folders), if there is
   * something to notify.
   */
  listing?: RepoListing;
  /**
   * What this run could not do and has to be shown: a parser that failed (its files were not read, the rest were),
   * `calls.yaml` entries rejected (with the prefix `calls.yaml: `). Only if there is something. ¶
   */
  notices?: string[];
  repo: string;
  /** The repo has no page in the brain (only with `allowNewRepo`). */
  newRepo: boolean;
  services: Array<{ new: boolean; package: string; svc: string }>;
  /** One edge per (from, verb, to, endpoint): what the drafts propose. */
  edges: ExtractedEdge[];
  /** All resolved edges, one per evidence: the view by method and by feature needs each access. */
  accesses: ExtractedEdge[];
  pending: Pending[];
  /**
   * What each HTTP call sends and expects, field by field, by its evidence (`repo:path#Ln`), whether or not it is
   * joined to an endpoint: `drift` compares it with the type the back declares. Always present (empty if the parser
   * does not know). ¶
   */
  fields: Record<string, CallFields>;
  /** External systems used (SDKs, libraries, third-party APIs), with their node and each call. */
  externals?: IndexExternal[];
  /** Schema tables (DDL, migrations, ORM models, extractors) that do not have a page yet: the draft proposes them. */
  tablesWithoutPage?: Array<{ table: string; evidence: string }>;
  /**
   * Tables that are only in a description of the database and this code never reads or writes: they get no page. `id` is that
   * of the page an earlier index gave them, which `brains apply --prune` removes (dec. 383).
   */
  unusedTables?: Array<{ table: string; evidence: string; id?: string }>;
  /** Queries whose table could not be read: any of `unusedTables` may be used there (dec. 384). */
  unreadQueries?: string[];
  contracts: Contract[];
  files: {
    files: Extraction["files"];
    screens?: Extraction["screens"];
    navigations?: Extraction["navigations"];
    /** Schema of the tables that have a page: columns and foreign keys to other tables with a page. */
    schema?: TableSchema[];
    /** Infrastructure, attributed to the service of the package where the file is (or to the repo). */
    infra?: NodeInfra[];
    /** Name each package of the repo is published with (its manifest): other repos import it with it. */
    packages?: RepoPackage[];
    repo: string; commit?: string; /** Path of the clone relative to the brain, to compare its current HEAD with `commit`. */ root: string;
    /**
     * Files with uncommitted changes when indexing: the index is not exactly that of `commit`. Only if there is a
     * commit and some.
     */
    dirty?: number;
    /** Content of each of them when it was read (dec. 394). */
    dirtyFiles?: Record<string, string>;
    /**
     * Index version (`INDEX_VERSION`): an earlier one does not see everything this one sees, and reindexing is
     * requested.
     */
    version: number;
    /** Layers declared by the project profile, by file and by `file#Symbol`. */
    layers?: { files: Record<string, Layer>; symbols: Record<string, Layer> } };
}

export const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
export const slug = (s: string) => normalize(s).replace(/^@[^/]+\//, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const withoutPrefix = (id: string) => id.slice(id.indexOf("-") + 1);
const keysOf = (n: PageNode) => new Set([n.id, withoutPrefix(n.id), n.name, ...n.aliases].map(normalize));

/** Page nodes read tolerantly (invalid pages are ignored; `compile` reports them). */
export async function readPageNodes(brainRoot: string): Promise<PageNode[]> {
  const out: PageNode[] = [];
  for (const dir of ["product", "technology"]) {
    let names: string[] = [];
    try {
      names = (await readdir(join(brainRoot, dir))).filter((n) => n.endsWith(".md")).sort(cmp);
    } catch {
      continue;
    }
    for (const n of names) {
      try {
        const p = parsePage(`${dir}/${n}`, normalizeEol(await readFile(join(brainRoot, dir, n), "utf8")));
        const r = FrontmatterSchema.safeParse(p.data);
        if (!r.success) continue;
        const fm = r.data;
        out.push({
          id: fm.id,
          type: fm.type,
          name: fm.name,
          aliases: fm.aliases ?? [],
          lives_in: fm.lives_in ?? [],
          entry_points: fm.entry_points ?? {},
        });
      } catch {
        /* unreadable page: compile reports it */
      }
    }
  }
  return out.sort((a, b) => cmp(a.id, b.id));
}

async function readContracts(brainRoot: string): Promise<Contract[]> {
  const dir = join(brainRoot, "_build/contracts");
  let names: string[] = [];
  try {
    names = (await readdir(dir)).filter((n) => n.endsWith(".json")).sort(cmp);
  } catch {
    return [];
  }
  return Promise.all(names.map(async (n) => JSON.parse(await readFile(join(dir, n), "utf8")) as Contract));
}

/** Test files and mocks: their paths and calls do not describe the real system. */
export const isTestFile = (path: string) =>
  /(^|\/)(__tests__|__mocks__|tests?|e2e|cypress|fixtures)\//.test(path) || /\.(test|spec|e2e-spec|cy)\.[cm]?[jt]sx?$/.test(path) || /Test\.php$/.test(path);

/**
 * Reads the cases of each test file of the repo, in any language (by text, without its parser). A test in a language no
 * parser reads still enters the index, without symbols: what matters about it is its cases.
 */
export function addTestCases(repo: SourceRepo, x: Extraction): void {
  const byPath = new Map(x.files.map((a) => [a.path, a]));
  let fresh = false;
  for (const path of repo.files) {
    // By location or name (`x.test.ts`, `tests/`) it is a sure test; by suffix (`XTest.php`, `test_x.py`) only if there
    // are cases inside: an entity called `WellnessTest` is not a test.
    const safe = IS_TEST.test(path);
    if ((!safe && !LOOKS_TEST.test(path)) || !IS_TEST_CODE.test(path) || /(^|\/)(__mocks__|fixtures)\//.test(path)) continue;
    let text: string;
    try {
      text = readText(join(repo.root, path));
    } catch {
      continue;
    }
    if (text.length > 1_000_000) continue;
    const cases = testCases(text);
    if (!cases.length && !safe) continue;
    const a = byPath.get(path);
    if (a) a.cases = cases;
    else if (cases.length) {
      x.files.push({ path, language: path.slice(path.lastIndexOf(".") + 1).toLowerCase(), symbols: [], cases });
      fresh = true;
    }
  }
  if (fresh) x.files.sort((a, b) => cmp(a.path, b.path));
}

/** Appends `xs` to the end of `a` without spread (which overflows the stack with huge arrays). */
function sum<T>(a: T[], xs: readonly T[]): void {
  for (const x of xs) a.push(x);
}

/**
 * Merges extractions: files by path (the first wins), authoritative endpoints by package, shapes overridden in order.
 * Discards endpoints, calls and table accesses from test files, and leaves a single endpoint per (package, method,
 * path): the one with the lowest (file, line).
 */
export function merge(xs: Extraction[]): Extraction {
  const authoritative = new Set(xs.flatMap((x) => x.authoritative));
  const files = new Map<string, Extraction["files"][number]>();
  const shapes: Record<string, Record<string, Shape>> = {};
  const out: Extraction = { parser: xs.map((x) => x.parser).join("+"), files: [], endpoints: [], calls: [], tables: [], models: [], screens: [], navigations: [], shapes, authoritative: [...authoritative].sort(cmp) };
  // An endpoint declared by an authoritative spec overrides the one inferred from the code with the same (package,
  // method, path); those that exist only in the code are kept.
  const key = (e: { package: string; method: string; path: string }) => `${e.package}\u0000${e.method}\u0000${e.path}`;
  const declared = new Set(xs.flatMap((x) => x.endpoints.filter((e) => x.authoritative.includes(e.package)).map(key)));
  for (const x of xs) {
    for (const a of x.files) if (!files.has(a.path)) files.set(a.path, a);
    for (const e of x.endpoints) {
      if (isTestFile(e.file)) continue;
      if (x.authoritative.includes(e.package) || !declared.has(key(e))) out.endpoints.push(e);
    }
    // With a loop and not `push(...xs)`: a spread of hundreds of thousands of elements overflows the stack.
    sum(out.calls, x.calls.filter((l) => !isTestFile(l.file)));
    sum(out.tables, x.tables.filter((t) => !isTestFile(t.file)));
    sum(out.models, x.models);
    sum((out.schema ??= []), x.schema ?? []);
    if (x.unreadTables) sum((out.unreadTables ??= []), x.unreadTables.filter((t) => !isTestFile(t.file)));
    sum((out.infra ??= []), (x.infra ?? []).filter((i) => !isTestFile(i.file)));
    sum((out.events ??= []), (x.events ?? []).filter((e) => !isTestFile(e.file)));
    sum(out.screens, (x.screens ?? []).filter((p) => !isTestFile(p.file)));
    sum(out.navigations, (x.navigations ?? []).filter((n) => !isTestFile(n.file)));
    if (x.base) sum((out.base ??= []), x.base);
    for (const [p, fs] of Object.entries(x.shapes)) Object.assign((shapes[p] ??= {}), fs);
    for (const [p, fs] of Object.entries(x.rules ?? {})) Object.assign(((out.rules ??= {})[p] ??= {}), fs);
    if (x.routeContracts) sum((out.routeContracts ??= []), x.routeContracts);
  }
  out.files = [...files.values()].sort((a, b) => cmp(a.path, b.path));
  const unique = new Map<string, Extraction["endpoints"][number]>();
  for (const e of [...out.endpoints].sort((a, b) => cmpTuple([a.file, String(a.line).padStart(9, "0")], [b.file, String(b.line).padStart(9, "0")]))) {
    if (!unique.has(key(e))) unique.set(key(e), e);
  }
  out.endpoints = out.endpoints.filter((e) => unique.get(key(e)) === e);
  return out;
}

/**
 * Joins what the code says each route receives and returns (`routeContracts`) to its endpoint, by where it is served and
 * where it is registered. It only fills what is missing: what the parser, a spec or an extractor already said wins, and
 * the innermost place wins over the one that contains it.
 */
export function joinRouteContracts(x: Extraction): void {
  const byFile = new Map<string, RouteContract[]>();
  for (const r of x.routeContracts ?? []) byFile.set(r.file, [...(byFile.get(r.file) ?? []), r]);
  for (const e of x.endpoints) {
    const places = [{ file: e.file, line: e.line }, ...(e.declared ? [e.declared] : [])];
    for (const p of places) {
      const rs = (byFile.get(p.file) ?? []).filter((r) => r.line <= p.line && p.line <= r.end && (!r.method || r.method === e.method)).sort((a, b) => a.end - a.line - (b.end - b.line) || b.line - a.line);
      for (const r of rs) {
        for (const k of ["request", "query", "params", "response"] as const) {
          if (e[k]) continue;
          if (r[k]) e[k] = r[k];
          if (r.validates?.[k]) e.validates = { ...e.validates, [k]: r.validates[k] };
          if (r.at?.[k] && !e.at?.[k]) e.at = { ...e.at, [k]: r.at[k] };
        }
        if (r.noInput && !e.request && !e.query) e.noInput = true;
      }
    }
  }
}

const isParam = (s: string) => s.startsWith("{") && s.endsWith("}");

/** Path match with `{param}` as a wildcard on either side. */
function matchingPaths(a: string, b: string): boolean {
  const x = a.split("/");
  const y = b.split("/");
  return x.length === y.length && x.every((s, i) => s === y[i] || isParam(s) || isParam(y[i]!));
}

/** Equal literal segments on both sides: measures how specific a match is. */
const literalsEqual = (a: string, b: string) => {
  const y = b.split("/");
  return a.split("/").filter((s, i) => s !== "" && !isParam(s) && s === y[i]).length;
};

/**
 * Endpoints a full path reaches when the service is already known (resolved literal host): exact match with `{param}`
 * as a wildcard, the most specific ones, with at least one equal literal segment (a parameter alone is not enough).
 */
export function pathEndpoints<E extends { path: string; method: string }>(eps: E[], method: string, path: string): E[] {
  const hits = eps.filter((e) => e.method === method && matchingPaths(e.path, path));
  const max = Math.max(0, ...hits.map((e) => literalsEqual(e.path, path)));
  return max === 0 ? [] : hits.filter((e) => literalsEqual(e.path, path) === max);
}

/**
 * Endpoints a call with a dynamic or relative base can reach. First exact match; if there is none, by suffix (the base
 * usually includes a fixed prefix like `/api` or `/v1`: the endpoint is `<literal prefix> + path`). Among several, it
 * keeps the most specific (more equal literal segments); it requires at least one.
 */
export function reachableEndpoints<E extends { path: string; method: string }>(eps: E[], method: string, path: string): E[] {
  if (!path.split("/").some((s) => s !== "" && !isParam(s))) return [];
  // A static file of the site (`/version.json`) is not served by a route parameter (`/api/{token}`): only an endpoint
  // that names it.
  const last = path.split("/").filter(Boolean).pop() ?? "";
  const isStatic = /\.(?:m?js|css|map|png|jpe?g|gif|svg|ico|webp|avif|woff2?|ttf|eot|json|html?|txt|xml|webmanifest)$/i.test(last);
  const ofMethod = eps.filter((e) => e.method === method && (!isStatic || e.path.split("/").filter(Boolean).pop() === last));
  const segs = path.split("/").filter(Boolean);
  /** Tail of the endpoint with the same number of segments as the call. */
  const queue = (e: E) => "/" + e.path.split("/").filter(Boolean).slice(-segs.length).join("/");
  const score = (e: E) => literalsEqual(queue(e), "/" + segs.join("/"));
  let hits = ofMethod.filter((e) => matchingPaths(e.path, path));
  if (!hits.some((e) => score(e) > 0)) {
    hits = ofMethod.filter((e) => {
      const allSegments = e.path.split("/").filter(Boolean);
      const prefix = allSegments.slice(0, allSegments.length - segs.length);
      return prefix.length > 0 && prefix.every((x) => !isParam(x)) && matchingPaths(queue(e), "/" + segs.join("/"));
    });
  }
  // At least one literal segment must match: a parameter alone is not enough to assert the edge.
  const max = Math.max(0, ...hits.map(score));
  return max === 0 ? [] : hits.filter((e) => score(e) === max);
}

/**
 * `flowbrain index <repo>`: runs the parsers, resolves against the brain's pages and returns contracts, file tree and
 * extracted edges (plus the pending ones, for the step 7 indexer). Pure except for reads.
 */
/**
 * The id of the repo at `pathRepo` in the brain, found the way `index` finds it (its folder name among the repo pages);
 * `null` when no page or several match (the brain was not indexed yet, or the registry should give the id).
 */
export async function findRepoId(pathRepo: string, brainRoot: string): Promise<string | null> {
  const q = normalize(basename(resolve(pathRepo)));
  const hits = (await readPageNodes(brainRoot)).filter((n) => n.type === "repo" && keysOf(n).has(q));
  return hits.length === 1 ? hits[0]!.id : null;
}

export async function index(
  pathRepo: string,
  brainRoot: string,
  /**
   * `extractors`: whether new or changed ones are approved, or whether it is an automatic indexing (see
   * `ExtractorsOptions`).
   */
  options: { repo?: string; allowNewRepo?: boolean; progress?: Progress; extractors?: ExtractorsOptions } = {},
): Promise<IndexResult> {
  const repo = readRepo(pathRepo);
  const commit = await commitOf(repo.root);
  const dirty = commit ? uncommittedChanges(repo.root) : 0;
  // Before reading the files: one edited meanwhile counts as changed, never as read.
  const dirtyFiles = commit && dirty ? await uncommittedContent(repo.root, commit, new Set(repo.files)) : {};
  const location = relativePosix(resolve(brainRoot), repo.root) || ".";
  const nodes = await readPageNodes(brainRoot);
  const byId = new Map(nodes.map((n) => [n.id, n]));

  const repoId =
    options.repo ??
    (() => {
      const q = normalize(basename(repo.root));
      const hits = nodes.filter((n) => n.type === "repo" && keysOf(n).has(q));
      if (hits.length === 0 && options.allowNewRepo) return `repo-${slug(basename(repo.root))}`;
      if (hits.length !== 1) throw new QueryError("invalid_parameter", `could not identify repo "${basename(repo.root)}" in the brain; use --repo <repo-id>`);
      return hits[0]!.id;
    })();
  const repoNew = !byId.has(repoId) && options.allowNewRepo === true;
  if (!repoNew && byId.get(repoId)?.type !== "repo") throw new QueryError("unknown_node", `no such repo in the brain: ${repoId}`);

  const { progress } = options;
  // Parsers run one after another (they are synchronous except for loading tree-sitter); each one reports its fraction.
  const extraction = async (p: Parser) => {
    const notice = (fraction: number) => warn(progress, { stage: "parse", repo: repoId, parser: p.name, files: repo.files.length, fraction });
    notice(0);
    const r = await p.extract(repo, progress && notice);
    notice(1);
    return r;
  };
  const extractions: Extraction[] = [];
  const notices: string[] = [];
  // A parser that throws (a file that breaks it, tree-sitter that does not load) does not throw the index: its files
  // stay unread and it is reported; what the other parsers produce is indexed anyway.
  for (const p of PARSERS.filter((p) => p.detect(repo))) {
    try {
      extractions.push(await extraction(p));
    } catch (e) {
      notices.push(`parser ${p.name} failed: ${((e as Error)?.message ?? String(e)).split("\n")[0]}; its files were not read`);
    }
  }
  const x = merge(extractions);
  // Test code whose path does not say so (the setup of a contract suite): what it calls is not the system's (dec. 381).
  const support = testSupport(repo, [...x.calls, ...x.tables, ...x.endpoints, ...x.screens, ...x.navigations, ...(x.events ?? [])].map((d) => d.file));
  const helpers = testHelpers(repo, x.files, support, isTestFile, new Set([...x.endpoints, ...x.screens].map((d) => d.file)));
  const dropped = [...new Set(x.calls.map((d) => d.file).filter((f) => helpers.has(f)))].sort();
  if (dropped.length) notices.push(`calls not counted because only tests import the file that makes them: ${dropped.join(", ")}`);
  for (const f of helpers) support.add(f);
  const isTest = (path: string) => isTestFile(path) || support.has(path);
  if (support.size) {
    x.calls = x.calls.filter((d) => !support.has(d.file));
    x.tables = x.tables.filter((d) => !support.has(d.file));
    x.endpoints = x.endpoints.filter((d) => !support.has(d.file));
    x.screens = x.screens.filter((d) => !support.has(d.file));
    x.navigations = x.navigations.filter((d) => !support.has(d.file));
    if (x.events) x.events = x.events.filter((d) => !support.has(d.file));
  }
  // External effects (SDKs, libraries, third-party APIs), in any language: before the extractors, which correct them.
  x.effects = repoEffects(repo, { isTest, own: publishedPackages(repo).flatMap((p) => (p.name ? [p.name] : [])) });
  // HTTP calls of the languages with a syntactic base (dec. 417): before the extractors too, which correct them by line.
  x.calls.push(...httpClientCalls(repo, x.base ?? [], x.effects, isTest).filter((c) => !x.calls.some((y) => y.file === c.file && y.line === c.line)));
  // Extractors written for this repo (`extractors/<repo>/`): they complete what the parsers do not understand (old
  // path).
  warn(progress, { stage: "extractors", repo: repoId });
  const extractors = await runExtractors(brainRoot, repoId, repo, x, options.extractors);
  // Recognized frameworks and project profile (`profiles/<repo>.yaml`): declarative rules over the syntactic base. They
  // go after the extractors: so they see all the symbols (those an extractor declares too) and confirm or
  // contradict what those say, instead of an old extractor overriding a rule.
  const profile = await applyRepoProfile(brainRoot, repoId, repo, x);
  // Error path (`on_failure`) in languages without a tree parser, over what the extractors brought.
  markOnFailureByText(repo, x);
  // Wrapper of each endpoint (middleware, guards, validation…), in any language, and what the extractors correct.
  repoWrappers(repo, x);
  joinRouteContracts(x);
  profile.wrappers();
  applyExtractorWrappers(repo, x);
  // Calls equal to already recognized accesses that the parser or the extractor did not see (dec. 245).
  completeLearnedAccesses(repo, x, x.removedAccesses, isTest);
  addTestCases(repo, x);
  addReasons(repo, x);
  addAnswers(repo, x);
  addUnfinished(repo, x);
  addImported(repo, x);
  warn(progress, { stage: "calls", repo: repoId });
  const ev = (file: string, line: number) => `${repoId}:${file}#L${line}`;
  // What someone resolved by reading the code and left in `calls.yaml`: HTTP calls the parser did not see or could not
  // route (here, before joining them to endpoints) and calls between methods (further down). It survives reindexing.
  // `calls.yaml` and each repo's `repos/<repo>/calls.yaml` (dec. 321).
  const declared = await readBrainCalls(brainRoot);
  const fixed = new Set<string>();
  // What `calls.yaml` declares and could not be used (malformed, a symbol that does not exist, a line outside it) is
  // reported, with the file it comes from.
  if (declared) notices.push(...declared.rejected);
  const httpDeclared = declared ? declaredHttpOf(x.files, repoId, declared.http) : { valid: [], rejected: [] };
  for (const r of httpDeclared.rejected) notices.push(`${CALLS_FILE}: ${r}`);
  for (const h of httpDeclared.valid) {
    // Replaces those on that line, with or without a path: whoever declared it read it better. Two declared on the same
    // line (a URL with two branches) coexist.
    if (!fixed.has(`${h.file}#${h.line}`)) {
      fixed.add(`${h.file}#${h.line}`);
      x.calls = x.calls.filter((l) => !(l.file === h.file && l.line === h.line));
    }
    if (x.calls.some((l) => l.file === h.file && l.line === h.line && l.method === h.method && l.url.path === h.path)) continue;
    x.calls.push({ package: packageOf(repo, h.file), file: h.file, line: h.line, method: h.method, url: { base: h.base ? "dynamic" : "relative", host: null, path: h.path, text: h.base ? `\${${h.base}}${h.path}` : h.path }, data: null });
  }

  // ---------- Packages → services ----------
  const repoSvcs = nodes.filter((n) => n.type === "svc" && n.lives_in.includes(repoId));
  const services: IndexResult["services"] = [];
  const svcsOf = new Map<string, string[]>();
  // Packages of other ecosystems (and the root) count if the index found something in them.
  const withData = new Set([...x.endpoints, ...x.calls, ...x.screens, ...x.tables, ...(x.events ?? [])].map((d) => d.package));
  const packagesWithService = prunePackages(repo, withData).packages;
  const under = (r: string, pkg: string) => r === pkg || r.startsWith(pkg + "/");
  const packageSvcs = (pkg: string) =>
    repoSvcs
      .filter((s) => {
        // An entry is a file or a folder (`root: packages/server`, `./packages/server/`): either way, a path of the repo.
        const paths = Object.values(s.entry_points).map((v) => v.replace(/^\.\/?/, "").replace(/\/+$/, ""));
        // The root does not keep a service whose entries all fall under another package of the repo: that is its
        // package.
        if (pkg === "") return !paths.length || !paths.every((r) => packagesWithService.some((p) => p !== "" && under(r, p)));
        return paths.some((r) => under(r, pkg));
      })
      .map((s) => s.id)
      .sort(cmp);
  // Two packages without a service with the same folder name (`apps/web`, `packages/web`) do not share an id: they get
  // the whole path (`svc-apps-web`). Only when the name repeats; otherwise the usual short id.
  const basenames = new Map<string, number>();
  for (const p of packagesWithService) if (p !== "" && !packageSvcs(p).length) basenames.set(basename(p), (basenames.get(basename(p)) ?? 0) + 1);
  for (const pkg of packagesWithService) {
    const ids = packageSvcs(pkg);
    // A root without data of its own whose services all belong to other packages does not invent a new service.
    if (ids.length === 0 && pkg === "" && repoSvcs.length && packagesWithService.length > 1 && !withData.has("")) continue;
    if (ids.length === 0) {
      const id = `svc-${slug(pkg === "" ? basename(repo.root) : (basenames.get(basename(pkg)) ?? 0) > 1 ? pkg : basename(pkg))}`;
      services.push({ new: true, package: pkg, svc: id });
      svcsOf.set(pkg, [id]);
    } else {
      for (const id of ids) services.push({ new: false, package: pkg, svc: id });
      svcsOf.set(pkg, ids);
    }
  }
  const isNew = new Set(services.filter((s) => s.new).map((s) => s.svc));

  // ---------- Contracts ----------
  const contracts: Contract[] = [];
  const eventsBySvc = new Map<string, Contract["events"]>();
  const callsBySvc = new Map<string, RawCall[]>();
  for (const l of x.calls) for (const s of svcsOf.get(l.package) ?? []) callsBySvc.set(s, [...(callsBySvc.get(s) ?? []), l]);
  for (const { package: pkg, svc } of services) {
    if (isNew.has(svc)) continue;
    const eps = x.endpoints.filter((e) => e.package === pkg);
    // One event per (name, direction): the first evidence. The queue is the `queue` page with that name or alias, if
    // there is only one.
    const events = new Map<string, Contract["events"][number]>();
    for (const e of (x.events ?? []).filter((e) => e.package === pkg)) {
      const k = `${e.name}\u0000${e.direction}`;
      if (events.has(k)) continue;
      const queues = nodes.filter((n) => n.type === "queue" && keysOf(n).has(normalize(e.name)));
      events.set(k, { queue: queues.length === 1 ? queues[0]!.id : null, direction: e.direction, evidence: ev(e.file, e.line), name: e.name, payload: null });
    }
    if (eps.length === 0 && events.size === 0) continue;
    // Two packages of the same service add up their events (the first wins on the same name and direction).
    for (const e of eventsBySvc.get(svc) ?? []) events.set(`${e.name}\u0000${e.direction}`, e);
    eventsBySvc.set(svc, [...events.values()].sort((a, b) => cmpTuple([a.name, a.direction], [b.name, b.direction])));
    // What an extractor declared was read by no parser: if all endpoints come from extractors, that is the source.
    const read = eps.filter((e) => e.origin !== "extractor" && e.origin !== "profile");
    const ofCode = read.filter((e) => e.origin !== "infra-parser");
    const source = x.authoritative.includes(pkg)
      ? "openapi-parser"
      : eps.length && !read.length
        ? eps.some((e) => e.origin === "profile") ? "profile" : "extractor"
        : read.length && !ofCode.length
          ? "infra-parser"
          : ofCode.some((e) => e.file.endsWith(".php"))
            ? "php-parser"
            : ofCode.every((e) => /\.(py|go|java|kt|kts|cs|rb|rake)$/.test(e.file))
              ? "base-sintactica"
              : "ts-parser";
    const packageEndpoints = eps
        .map((e) => ({ evidence: ev(e.file, e.line), method: e.method as Contract["endpoints"][number]["method"], request: e.request, response: e.response, path: e.path, ...(e.origin === "extractor" || e.origin === "profile" ? { origin: e.origin } : {}), ...(e.query ? { query: e.query } : {}), ...(e.params ? { params: e.params } : {}), ...(e.noInput ? { no_input: true as const } : {}), ...(e.validates ? { validates: e.validates } : {}), ...(e.at ? { declared_in: Object.fromEntries(Object.entries(e.at).map(([k, p]) => [k, ev(p.file, p.line)])) } : {}), ...(e.schedule ? { schedule: e.schedule } : {}), ...(e.proto ? { proto: ev(e.proto.file, e.proto.line) } : {}), ...(e.wraps?.length ? { wraps: e.wraps.map((w) => ({ name: w.name, role: w.role, scope: w.scope, evidence: ev(w.file, w.line), ...(w.symbol ? { symbol: `${repoId}:${w.symbol}` } : {}), ...(w.origin ? { origin: w.origin } : {}) })) } : {}) }))
        .sort((a, b) => cmpTuple([a.path, a.method], [b.path, b.method]));
    // A service with two packages (its entries in two folders) has a single contract: the endpoints are added, without
    // repeating method and path (the first package's wins).
    const previous = contracts.find((c) => c.svc === svc);
    if (previous) {
      const already = new Set(previous.endpoints.map((e) => `${e.method} ${e.path}`));
      previous.endpoints = [...previous.endpoints, ...packageEndpoints.filter((e) => !already.has(`${e.method} ${e.path}`))].sort((a, b) => cmpTuple([a.path, a.method], [b.path, b.method]));
      previous.events = eventsBySvc.get(svc)!;
      continue;
    }
    contracts.push({ endpoints: packageEndpoints, events: eventsBySvc.get(svc)!, source, svc, types: {} });
  }
  const known = new Map<string, Contract>((await readContracts(brainRoot)).map((c) => [c.svc, c]));
  for (const c of contracts) known.set(c.svc, c);
  const endpointsKnown = [...known.values()].flatMap((c) => c.endpoints.map((e) => ({ svc: c.svc, method: e.method, path: e.path })));

  // ---------- Calls ----------
  const edges: ExtractedEdge[] = [];
  const externalAccesses: ExtractedEdge[] = [];
  const pending: Pending[] = [];
  const targetsByKey = (key: string, types: string[]) => nodes.filter((n) => types.includes(n.type) && keysOf(n).has(key));
  // Hosts the repo declares for a service: the `host` of an Ingress rule that routes to it.
  const infraHosts = new Map<string, Set<string>>();
  for (const i of x.infra ?? []) {
    const h = i.target ? i.detail.find((d) => d.startsWith("host "))?.slice(5).trim().toLowerCase() : undefined;
    if (h && i.target) (infraHosts.get(h) ?? infraHosts.set(h, new Set()).get(h)!).add(normalize(i.target));
  }
  // A literal host goes to the service that identifies it entirely: its id, name or alias (a compose host like `api`, a
  // domain declared as an alias), the name of a Kubernetes Service (`api.ns.svc.cluster.local`) or a host of the
  // repo's Ingress. An external page (`ext-`, which describes a third party) also by a host label that is not the
  // top-level one (`api.stripe.com` → `ext-stripe`), as before.
  const hostTargets = (host: string): string[] => {
    const h = normalize(host);
    const keys = new Set([h, ...(infraHosts.get(h) ?? [])]);
    const k8s = /^([a-z0-9-]+)(?:\.[a-z0-9-]+)?\.svc(?:\.cluster\.local)?$/.exec(h);
    if (k8s) keys.add(k8s[1]!);
    const svcs = [...keys].flatMap((k) => targetsByKey(k, ["svc", "ext"]).map((n) => n.id));
    const exts = h.split(".").slice(0, -1).flatMap((e) => targetsByKey(e, ["ext"]).map((n) => n.id));
    return [...new Set([...svcs, ...exts])].sort(cmp);
  };
  // Services that match only a host label: candidates of a pending item, never an edge.
  const candidatesByTag = (host: string): string[] =>
    [...new Set(normalize(host).split(".").flatMap((e) => targetsByKey(e, ["svc"]).map((n) => n.id)))].sort(cmp);
  // Prefix each dynamic base contributes (`${env.apiBaseUrl}` → `/api`), learned from the calls that resolve without
  // ambiguity. If it is unique, it breaks ties among those matching several endpoints.
  const baseOf = (l: RawCall) => (l.url.base === "dynamic" ? (/^\$\{[^}]*\}/.exec(l.url.text)?.[0] ?? "") : "");
  const prefix = (path: string, ofCall: string) => {
    const s = path.split("/").filter(Boolean);
    return "/" + s.slice(0, s.length - ofCall.split("/").filter(Boolean).length).join("/");
  };
  const prefixesByBase = new Map<string, Set<string>>();
  for (const l of x.calls) {
    if (l.url.base === "literal" || !l.url.path) continue;
    const c = reachableEndpoints(endpointsKnown, l.method, l.url.path);
    if (c.length === 1) prefixesByBase.set(baseOf(l), (prefixesByBase.get(baseOf(l)) ?? new Set()).add(prefix(c[0]!.path, l.url.path)));
  }

  /** The environment variable the dynamic base comes from (`${process.env.STRIPE_API_URL}` → `STRIPE_API_URL`). */
  const baseVariable = (l: RawCall): string | undefined =>
    environmentVariables(l.url.text)[0] ?? /^\$\{(?:env:|(?:[\w$]+\.)*)([A-Z_][A-Z0-9_]*)!?\}/.exec(l.url.text)?.[1];
  // Does the variable name the service? `PAYMENTS_URL` names `svc-payments`; `STRIPE_API_URL` does not name `svc-api`
  // (generic URL words do not count).
  const GENERIC = new Set(["api", "url", "uri", "host", "base", "endpoint", "server", "service", "svc", "app", "http", "https", "v1", "v2", "v3"]);
  const namesService = (variable: string, svc: string): boolean => {
    const v = variable.toLowerCase().replace(/[^a-z0-9]/g, "");
    const n = byId.get(svc);
    const keys = n ? [...keysOf(n)] : [withoutPrefix(svc)];
    return keys.some((k) => {
      const util = k.split(/[^a-z0-9]+/).filter((w) => w && !GENERIC.has(w)).join("");
      return util.length >= 3 && v.includes(util);
    });
  };
  // An HTTP call to an internet host that belongs to no node, or to a URL that comes entirely from a provider's
  // variable (`EMAIL_HOST`), is an external effect: it goes to an external node (a page or a generated one), it does
  // not stay pending.
  const effectHttp = (l: RawCall): RawEffect | null => {
    const rawCall = `${l.method} ${l.url.text}`.slice(0, 120);
    if (l.url.base === "literal" && l.url.host && isExternalHost(l.url.host)) return { package: l.package, file: l.file, line: l.line, category: "external_http", service: l.url.host, dependency: "http", call: rawCall, host: l.url.host, classified: true, ...(l.extractor ? { extractor: true as const } : {}) };
    if (l.url.base !== "dynamic") return null;
    const v = baseVariable(l);
    const category = v ? variableCategory(v) : null;
    return v && category ? { package: l.package, file: l.file, line: l.line, category, service: v, dependency: "http", call: rawCall, env: [v], classified: true, ...(l.extractor ? { extractor: true as const } : {}) } : null;
  };
  const effectsHttp = new Set<RawCall>();
  for (const l of x.calls) {
    for (const fromCommit of svcsOf.get(l.package) ?? []) {
      const evidence = ev(l.file, l.line);
      const externalItem = () => {
        const e = effectHttp(l);
        if (!e) return false;
        if (!effectsHttp.has(l)) (x.effects ??= []).push(e);
        effectsHttp.add(l);
        return true;
      };
      const pendingItem = (reason: string, candidates: Pending["candidates"], target: string | null = null) =>
        pending.push({ candidates, from: fromCommit, evidence, reason, goal: target, reference: `${l.method} ${l.url.text}`, verb: "calls", call: { method: l.method, path: l.url.path, base: l.url.base === "literal" ? (l.url.host ?? "") : baseOf(l) }, ...(l.extractor ? { extractor: true as const } : {}) });
      if (l.url.base === "literal" && l.url.host) {
        // The whole host identifies the service (`http://api:3000` from compose, a host declared as an alias of its
        // page or in its Ingress); a loose label does not (`api.thirdparty.com` is not `svc-api`).
        const hits = hostTargets(l.url.host);
        if (hits.length === 0) {
          const byTag = candidatesByTag(l.url.host);
          if (byTag.length) {
            pendingItem(`host without a node: ${l.url.host} (only part of the host matches ${byTag.join(", ")}: it is not joined by a loose label; if it is that service, declare the host as its alias)`, byTag.map((h) => ({ endpoint: null, to: h })), l.url.host);
            continue;
          }
          if (externalItem()) continue;
        }
        if (hits.length !== 1) {
          pendingItem(hits.length === 0 ? `host without a node: ${l.url.host}` : "ambiguous host", hits.map((h) => ({ endpoint: null, to: h })), l.url.host);
          continue;
        }
        const hasta = hits[0]!;
        // With the host resolved, the endpoint needs at least one equal literal segment (as with a dynamic base):
        // `/${resource}` does not pick the first one-segment endpoint. If not even one is left, the edge goes to the
        // service.
        const eps = l.url.path ? pathEndpoints(endpointsKnown.filter((e) => e.svc === hasta), l.method, l.url.path) : [];
        const ep = eps.length === 1 ? eps[0] : undefined;
        edges.push({ data: ep ? null : l.data, from: fromCommit, endpoint: ep ? endpointId(ep.svc, ep.method, ep.path) : null, evidence, to: hasta, origin: l.extractor ? "extractor" : "parser", verb: "calls" });
        continue;
      }
      if (!l.url.path) {
        if (externalItem()) continue;
        pendingItem("URL without a recognizable path", []);
        continue;
      }
      const cands = reachableEndpoints(endpointsKnown, l.method, l.url.path);
      const knownItem = prefixesByBase.get(baseOf(l));
      const tiebreak = cands.length > 1 && knownItem?.size === 1 ? cands.filter((c) => knownItem.has(prefix(c.path, l.url.path!))) : [];
      const asCandidates = (cs: typeof cands) => cs.map((c) => ({ endpoint: endpointId(c.svc, c.method, c.path), to: c.svc })).sort((a, b) => cmp(a.endpoint, b.endpoint));
      if (cands.length === 1 || tiebreak.length === 1) {
        const c = (tiebreak[0] ?? cands[0])!;
        // A base that comes from a provider's variable (`STRIPE_API_URL`) and only matches by the tail of the path with
        // an own endpoint is not that endpoint: if the variable does not name the service, it stays pending with the
        // candidate.
        const variable = l.url.base === "dynamic" ? baseVariable(l) : undefined;
        const bySuffix = !matchingPaths(c.path, l.url.path);
        if (bySuffix && variable && variableCategory(variable) && !namesService(variable, c.svc)) {
          pendingItem(`base from provider variable ${variable}, which does not name ${c.svc}: it matches ${c.method} ${c.path} only by path suffix`, asCandidates([c]));
          continue;
        }
        edges.push({ data: null, from: fromCommit, endpoint: endpointId(c.svc, c.method, c.path), evidence, to: c.svc, origin: "inferred", verb: "calls" });
      } else if (cands.length > 1) pendingItem("several endpoints match", asCandidates(cands));
      else {
        if (externalItem()) continue;
        // Without exact candidates: a path that only matches ignoring case (`/Api/Users/5` and `/api/users/{id}`) is
        // reported with its candidate, never joined (the router may tell them apart).
        const withoutUppercase = reachableEndpoints(
          endpointsKnown.map((e) => ({ ...e, path: e.path.toLowerCase(), original: e })),
          l.method,
          l.url.path.toLowerCase(),
        ).map((e) => e.original);
        if (withoutUppercase.length) pendingItem(`${l.method} ${l.url.path} matches only ignoring case`, asCandidates(withoutUppercase));
        else pendingItem(l.url.base === "dynamic" ? `dynamic base and no known endpoint matches ${l.method} ${l.url.path}` : `no known endpoint matches ${l.method} ${l.url.path}`, []);
      }
    }
  }

  // ---------- Tables ----------
  for (const t of x.tables) {
    // The model of the same package, if any (two `User`s in different packages are two models); otherwise the first
    // with that name.
    const model = x.models.find((m) => m.name === t.model && m.package === t.package) ?? x.models.find((m) => m.name === t.model);
    const keys = [t.model, model?.table].filter((k): k is string => !!k).map(normalize);
    const hits = [...new Set(keys.flatMap((k) => targetsByKey(k, ["table"]).map((n) => n.id)))].sort(cmp);
    for (const fromCommit of svcsOf.get(t.package) ?? []) {
      const evidence = ev(t.file, t.line);
      const columns = t.columns?.map((c) => model?.columns?.[c] ?? c);
      if (hits.length === 1) edges.push({ data: t.model, from: fromCommit, endpoint: null, evidence, to: hits[0]!, origin: t.extractor ? "extractor" : t.profile ? "profile" : "parser", verb: t.verb, ...(columns?.length ? { columns: [...new Set(columns)] } : {}) });
      else
        pending.push({
          candidates: hits.map((h) => ({ endpoint: null, to: h })),
          from: fromCommit,
          evidence,
          reason: hits.length === 0 ? `model without a table in the brain: ${t.model}` : "ambiguous model",
          goal: model?.table ?? t.model,
          reference: t.model,
          verb: t.verb,
          ...(t.extractor ? { extractor: true as const } : {}),
        });
    }
  }

  // ---------- External effects: each call goes to the matching external page node, or to a generated one ----------
  // They do not enter `edges` (what the drafts propose: a generated node has no page to point to);
  // `compile` creates the generated ones and each service's relation with them.
  const external = new Map<string, IndexExternal>();
  const tag = (host: string) => host.split(".").slice(0, -1).pop() ?? host;
  for (const e of x.effects ?? []) {
    const keys = [e.dependency, e.service, ...(e.host ? [e.host, tag(e.host)] : [])].filter((k) => k && k !== "http").map(normalize);
    const hits = [...new Set(keys.flatMap((k) => targetsByKey(k, ["ext"]).map((n) => n.id)))].sort(cmp);
    const generic = /^(smtp|http|aws|redis|memcached)$/i.test(e.service) && e.dependency !== "http";
    const base = e.host ? tag(e.host) : e.service === e.dependency || e.dependency === "http" ? e.service : generic ? `${e.service}-${e.dependency}` : e.service;
    const id = hits.length === 1 ? hits[0]! : `ext-${slug(base.replace(/^@/, "").replace(/\//g, "-")) || "externo"}`;
    const name = e.host ? e.host : e.dependency === "http" ? `${e.service} · HTTP` : e.service === e.dependency ? e.service : `${e.service} · ${e.dependency}`;
    const evidence = ev(e.file, e.line);
    const x0 = external.get(id) ?? external.set(id, { id, name: hits.length === 1 ? (nodes.find((n) => n.id === id)?.name ?? name) : name, category: e.category, dependency: e.dependency, ...(e.host ? { host: e.host } : {}), classified: e.classified, page: hits.length === 1, from: [], uses: [] }).get(id)!;
    if (e.env?.length) x0.env = [...new Set([...(x0.env ?? []), ...e.env])].sort(cmp);
    if (!x0.uses.some((u) => u.evidence === evidence && u.call === e.call)) x0.uses.push({ evidence, call: e.call });
    for (const fromCommit of svcsOf.get(e.package) ?? []) {
      if (!x0.from.includes(fromCommit)) x0.from.push(fromCommit);
      // An external's page is already the target of proposed edges; a generated one lives only in the accesses.
      const a: ExtractedEdge = { data: null, from: fromCommit, endpoint: null, evidence, to: id, origin: e.extractor ? "extractor" : "parser", verb: "calls", call: e.call, ...(e.classified ? {} : { unclassified: true as const }) };
      if (x0.page) edges.push(a);
      else externalAccesses.push(a);
    }
  }
  for (const e of external.values()) {
    e.from.sort(cmp);
    e.uses.sort((a, b) => cmp(a.evidence, b.evidence) || cmp(a.call, b.call));
  }

  // ---------- Events with a known queue: the service publishes to it or consumes from it ----------
  const extractorEvents = new Set((x.events ?? []).filter((e) => e.extractor).map((e) => ev(e.file, e.line)));
  for (const [svc, events] of eventsBySvc) {
    for (const e of events) {
      const verb = e.direction === "publishes" ? "publishes_to" : "consumes_from";
      const ofExtractor = extractorEvents.has(e.evidence);
      if (e.queue) edges.push({ data: null, from: svc, endpoint: null, evidence: e.evidence, to: e.queue, origin: ofExtractor ? "extractor" : "parser", verb });
      // No page for the queue: it stays pending and the draft proposes it (so publisher and consumer meet).
      else pending.push({ candidates: [], from: svc, evidence: e.evidence, reason: `queue without a node: ${e.name}`, goal: e.name, reference: e.name, verb, ...(ofExtractor ? { extractor: true as const } : {}) });
    }
  }

  // ---------- Dedupe (the first evidence in file/line order wins) and order ----------
  const unique = new Map<string, ExtractedEdge>();
  for (const a of edges) {
    const k = [a.from, a.verb, a.to, a.endpoint ?? ""].join("\u0000");
    if (!unique.has(k)) unique.set(k, a);
  }
  const allAccesses = new Map<string, ExtractedEdge>();
  for (const a of [...edges, ...externalAccesses]) allAccesses.set([a.evidence, a.verb, a.to, a.endpoint ?? "", a.from].join("\u0000"), a);
  const accesses = [...allAccesses.values()].sort((a, b) => cmpTuple([a.evidence, a.verb, a.to, a.endpoint ?? "", a.from], [b.evidence, b.verb, b.to, b.endpoint ?? "", b.from]));
  const finalEdges = [...unique.values()].sort((a, b) => cmpTuple([a.from, a.verb, a.to, a.endpoint ?? ""], [b.from, b.verb, b.to, b.endpoint ?? ""]));
  pending.sort((a, b) => cmpTuple([a.from, a.evidence, a.reference], [b.from, b.evidence, b.reference]));

  // ---------- Types of each contract: those named by endpoints and by the svc's outgoing data ----------
  for (const c of contracts) {
    // The shapes of all the service's packages (the first wins on the same name).
    const shapes: Record<string, Shape> = {};
    for (const s of [...services].reverse()) if (s.svc === c.svc) Object.assign(shapes, x.shapes[s.package] ?? {});
    const names = new Set<string>();
    for (const e of c.endpoints) for (const n of [e.request, e.response, e.query, e.params]) for (const part of shapesIn(n ?? "", shapes)) names.add(part);
    for (const a of finalEdges) if (a.from === c.svc && a.data) names.add(a.data);
    // And those the fields of each one name, all the way down: a nested object is also part of the contract.
    for (const n of names) for (const t of Object.values(shapes[n] ?? {})) for (const m of shapesIn(t, shapes)) names.add(m);
    const rules: Record<string, Rules> = {};
    for (const s of [...services].reverse()) if (s.svc === c.svc) Object.assign(rules, x.rules?.[s.package] ?? {});
    for (const n of [...names].sort(cmp)) {
      if (!shapes[n]) continue;
      c.types[n] = shapes[n]!;
      if (rules[n]) (c.rules ??= {})[n] = rules[n]!;
    }
  }

  // ---------- Schema: only tables with a page; a foreign key stays if its target also has one ---------- The physical
  // name (`action_has_subtag`) and the page's (`ActionHasSubtag`) usually differ only in convention:
  // without an exact match, they are compared without `_` or `-`, and it only counts if a single candidate remains.
  const compact = (k: string) => k.replace(/[_-]/g, "");
  const tableOf = (name: string) => {
    let hits = targetsByKey(normalize(name), ["table"]);
    if (!hits.length) hits = nodes.filter((n) => n.type === "table" && [...keysOf(n)].some((k) => compact(k) === compact(normalize(name))));
    return hits.length === 1 ? hits[0]!.id : null;
  };
  const schema: TableSchema[] = [];
  const tablesWithoutPage = new Map<string, { table: string; evidence: string }>();
  const nameKey = (name: string) => compact(normalize(name));
  const inUse = new Set([
    ...x.tables.flatMap((t) => [t.model, ...x.models.filter((m) => m.name === t.model).map((m) => m.table)]),
  ].filter((n): n is string => !!n).map(nameKey));
  // The repo's own tables and what they point to; and the neighbors of a table in use, which an ORM brings along without naming
  // them (Prisma's `include`). One step only: an imported schema is joined from end to end.
  const direct = new Set(inUse);
  for (const t of x.schema ?? []) {
    const own = !t.mirror, used = direct.has(nameKey(t.table));
    if (own || t.fks.some((f) => direct.has(nameKey(f.table)))) inUse.add(nameKey(t.table));
    if (own || used) for (const f of t.fks) inUse.add(nameKey(f.table));
  }
  // Without a single access read (a language or a client the index does not read), "nobody queries it" cannot be said.
  const readsData = x.tables.length > 0;
  const unreadQueries = [...new Set((x.unreadTables ?? []).filter((t) => !support.has(t.file) && !x.tables.some((a) => a.extractor && a.file === t.file && a.line === t.line)).map((t) => ev(t.file, t.line)))].sort(cmp);
  const unusedTables = new Map<string, { table: string; evidence: string; id?: string }>();
  for (const t of x.schema ?? []) {
    const id = tableOf(t.table);
    if (readsData && t.mirror && !inUse.has(nameKey(t.table))) {
      unusedTables.set(nameKey(t.table), { table: t.table, evidence: ev(t.file, t.line), ...(id ? { id } : {}) });
      if (!id) continue;
    }
    if (!id && !tablesWithoutPage.has(normalize(t.table))) tablesWithoutPage.set(normalize(t.table), { table: t.table, evidence: ev(t.file, t.line) });
    if (!id || schema.some((e) => e.table === id)) continue;
    schema.push({
      table: id,
      evidence: ev(t.file, t.line),
      columns: t.columns,
      fks: t.fks.flatMap((f) => {
        const hasta = tableOf(f.table);
        return hasta ? [{ columns: f.columns, to: hasta, refColumns: f.refColumns, evidence: ev(f.file, f.line) }] : [];
      }),
    });
  }
  schema.sort((a, b) => cmp(a.table, b.table));
  if (unusedTables.size) {
    const from = [...new Set([...unusedTables.values()].map((t) => t.evidence.split("#")[0]))].join(", ");
    notices.push(`${unusedTables.size} tables of the database description (${from}) are not part of the brain because this code never queries them`);
    if (unreadQueries.length) notices.push(`${unreadQueries.length} queries get the name of their table when they run, so it could not be read; one of the tables left out may be used there: ${unreadQueries.join(", ")}`);
  }

  // ---------- Infrastructure: of the package's service (or the repo's); a compose service, of the node with its name
  // ----------
  const composeNode = (name: string) => {
    const hits = targetsByKey(normalize(name), ["svc", "db", "queue", "ext"]);
    return hits.length === 1 ? hits[0]!.id : null;
  };
  // A path (from Ingress, an http event, a `route_key`) reaches the owner's endpoints: exact with method, or all those
  // hanging from the prefix. Only if the owner is a service with a known contract.
  const pathsEndpoints = (source: string, paths: NonNullable<RawInfra["paths"]>) => {
    const eps = known.get(source)?.endpoints ?? [];
    const ids = new Set<string>();
    for (const r of paths) {
      const pre = r.path.replace(/\/+$/, "");
      for (const e of eps) {
        // An HTTP path does not reach a scheduled task or an rpc.
        if ((r.method && e.method !== r.method) || ["CRON", "GRPC", "QUEUE", "EVENT", "COMMAND"].includes(e.method)) continue;
        const ok = r.prefix ? pre === "" || e.path === pre || e.path.startsWith(pre + "/") || matchingPaths(e.path.split("/").slice(0, pre.split("/").length).join("/"), pre) : matchingPaths(e.path, r.path);
        if (ok) ids.add(endpointId(source, e.method, e.path));
      }
    }
    return [...ids].sort(cmp);
  };
  const symbolIn = (file: string, line: number) => x.files.find((a) => a.path === file)?.symbols.find((s) => s.line === line || (s.line <= line && (s.end ?? s.line) >= line && s.type !== "class"))?.name;
  const infra: NodeInfra[] = [];
  for (const i of x.infra ?? []) {
    // Compose, Kubernetes, a chart or a named Terraform resource: goes to the node with that name, if there is only
    // one.
    const name = i.target ?? i.service ?? (i.class === "service" ? i.name : undefined);
    const own = name !== undefined ? composeNode(name) : null;
    // A path that routes to a service without a page is not joined to the endpoints of another.
    const withoutTarget = i.target !== undefined && !own;
    const owners = own ? [own] : (svcsOf.get(i.package) ?? []).filter((s) => !isNew.has(s));
    const deps = [...new Set((i.dependsOn ?? []).flatMap((d) => composeNode(d) ?? []))].sort(cmp);
    const serves = i.handler ? { symbol: symbolIn(i.handler.file, i.handler.line) ?? i.handler.name, evidence: ev(i.handler.file, i.handler.line) } : null;
    for (const source of owners.length && (own || i.package !== "" || services.length === 1) ? owners : [repoId]) {
      const eps = i.paths?.length && !withoutTarget ? pathsEndpoints(source, i.paths) : [];
      infra.push({
        of: source,
        class: i.class,
        name: i.name,
        detail: withoutTarget ? [...i.detail, `${i.target} has no page in the brain: its routes are not joined to endpoints`] : i.detail,
        evidence: ev(i.file, i.line),
        ...(own && deps.length ? { dependsOn: deps.filter((d) => d !== source) } : {}),
        ...(eps.length ? { endpoints: eps.slice(0, MAX_ENDPOINTS_INFRA), ...(eps.length > MAX_ENDPOINTS_INFRA ? { endpointsTotal: eps.length } : {}) } : {}),
        ...(serves ? { handler: serves } : {}),
      });
    }
  }
  // By owner, file and line (numeric: L9 before L15).
  const place = (e: string) => [e.replace(/#L\d+$/, ""), (/#L(\d+)$/.exec(e)?.[1] ?? "0").padStart(9, "0")] as const;
  infra.sort((a, b) => cmpTuple([a.of, ...place(a.evidence), a.name], [b.of, ...place(b.evidence), b.name]));

  // What the code does not say with types and was resolved in `calls.yaml`: added here so it survives reindexing.
  if (declared) for (const r of [...applyDeclaredCalls(x.files, repoId, declared.calls).rejected, ...applyDeclaredLibraries(x.files, repoId, declared.libraries).rejected]) notices.push(`${CALLS_FILE}: ${r}`);
  addOwnData(repo, x);
  const published = publishedPackages(repo);
  const reportProfile = await profile.report(x, isTest);
  const layersProfile = profile.layers as NonNullable<IndexResult["files"]["layers"]>;
  const hasLayers = Object.keys(layersProfile.files).length + Object.keys(layersProfile.symbols).length > 0;

  // Several calls on one line: each keeps its own fields.
  const onLine = new Map<string, Set<string>>();
  for (const l of x.calls) onLine.set(ev(l.file, l.line), (onLine.get(ev(l.file, l.line)) ?? new Set()).add(`${l.method} ${l.url.path}`));
  const fieldsKey = (l: RawCall) => (onLine.get(ev(l.file, l.line))!.size > 1 ? callKey(ev(l.file, l.line), l.method, l.url.path ?? "") : ev(l.file, l.line));
  return {
    extractors,
    profile: reportProfile,
    ...(repo.listing?.notices.length ? { listing: repo.listing } : {}),
    ...(notices.length ? { notices } : {}),
    repo: repoId,
    newRepo: repoNew,
    services,
    edges: finalEdges,
    accesses,
    pending,
    fields: Object.fromEntries(x.calls.filter((l) => l.fields).map((l) => [fieldsKey(l), l.fields!] as const).sort(([a], [b]) => cmp(a, b))),
    ...(external.size ? { externals: [...external.values()].sort((a, b) => cmp(a.id, b.id)) } : {}),
    ...(unusedTables.size ? { unusedTables: [...unusedTables.values()].sort((a, b) => cmp(a.table, b.table)) } : {}),
    ...(unreadQueries.length ? { unreadQueries } : {}),
    ...(tablesWithoutPage.size ? { tablesWithoutPage: [...tablesWithoutPage.values()].sort((a, b) => cmp(a.table, b.table)) } : {}),
    contracts: contracts.sort((a, b) => cmp(a.svc, b.svc)),
    files: {
      files: x.files,
      ...(x.screens.length ? { screens: x.screens } : {}),
      ...(x.navigations.length ? { navigations: x.navigations } : {}),
      ...(schema.length ? { schema } : {}),
      ...(infra.length ? { infra } : {}),
      ...(published.length ? { packages: published } : {}),
      root: location, repo: repoId, ...(commit ? { commit } : {}), ...(dirty > 0 ? { dirty } : {}), ...(Object.keys(dirtyFiles).length ? { dirtyFiles } : {}), version: INDEX_VERSION, ...(hasLayers ? { layers: layersProfile } : {}) },
  };
}

export { commitOf };

/**
 * Each package of the repo according to its manifest: the name it is published with (`@acme/ui`,
 * `github.com/acme/payments`, `acme_ui`), which is the name another repo imports it by, and which packages it declares
 * it depends on. With that a repo is joined to another project repo that uses it, in any language: a front with its
 * design system, a back with its shared library.
 */
export function publishedPackages(repo: SourceRepo): RepoPackage[] {
  const lineOf = (t: string, i: number) => t.slice(0, i).split("\n").length;
  const json = (t: string) => {
    try {
      return JSON.parse(t) as Record<string, unknown>;
    } catch {
      return null;
    }
  };
  // The keys of a JSON block (`"dependencies": { … }`), with their line.
  const blockKeys = (t: string, blocks: string[]) => {
    const out: Array<{ name: string; line: number }> = [];
    for (const b of blocks) {
      const m = new RegExp(`"${b}"\\s*:\\s*\\{`).exec(t);
      if (!m) continue;
      const end = t.indexOf("}", m.index);
      const body = t.slice(m.index + m[0].length, end < 0 ? undefined : end);
      for (const k of body.matchAll(/"([^"]+)"\s*:/g)) out.push({ name: k[1]!, line: lineOf(t, m.index + m[0].length + k.index!) });
    }
    return out;
  };
  const MANIFESTS: Array<[string, (t: string) => { name: string | null; dependsOn: Array<{ name: string; line: number }> }]> = [
    ["package.json", (t) => ({ name: typeof json(t)?.["name"] === "string" ? (json(t)!["name"] as string) : null, dependsOn: blockKeys(t, ["dependencies", "devDependencies", "peerDependencies"]) })],
    ["composer.json", (t) => ({ name: typeof json(t)?.["name"] === "string" ? (json(t)!["name"] as string) : null, dependsOn: blockKeys(t, ["require", "require-dev"]) })],
    [
      "pubspec.yaml",
      (t) => {
        const dependsOn: Array<{ name: string; line: number }> = [];
        for (const b of t.matchAll(/^(?:dev_)?dependencies:\s*\n((?:[ \t]+.*\n?|\s*\n)*)/gm)) {
          for (const k of b[1]!.matchAll(/^[ ]{2}([a-z0-9_]+):/gm)) dependsOn.push({ name: k[1]!, line: lineOf(t, b.index! + b[0].indexOf(b[1]!) + k.index!) });
        }
        return { name: /^name:\s*([\w-]+)\s*$/m.exec(t)?.[1] ?? null, dependsOn };
      },
    ],
    [
      "go.mod",
      (t) => ({
        name: /^module\s+(\S+)/m.exec(t)?.[1] ?? null,
        dependsOn: [...t.matchAll(/^(?:require\s+|\t)([\w.-]+\.[\w./-]+)\s+v\S+/gm)].map((m) => ({ name: m[1]!, line: lineOf(t, m.index!) })),
      }),
    ],
    ["pyproject.toml", (t) => ({ name: /^\[(?:project|tool\.poetry)\][^[]*?^name\s*=\s*"([^"]+)"/ms.exec(t)?.[1] ?? null, dependsOn: [] })],
    ["Cargo.toml", (t) => ({ name: /^\[package\][^[]*?^name\s*=\s*"([^"]+)"/ms.exec(t)?.[1] ?? null, dependsOn: [] })],
  ];
  const out: RepoPackage[] = [];
  for (const folder of [...new Set(["", ...repo.packages])].sort(cmp)) {
    for (const [file, read] of MANIFESTS) {
      const path = folder ? `${folder}/${file}` : file;
      if (!repo.files.includes(path)) continue;
      let text = "";
      try {
        text = readText(join(repo.root, path));
      } catch {
        continue;
      }
      const { name, dependsOn } = read(text);
      if (!name && !dependsOn.length) continue;
      out.push({ folder, manifest: path, ...(name ? { name } : {}), ...(dependsOn.length ? { dependsOn } : {}) });
    }
  }
  // A folder with an exact tsconfig alias (`"@ds": ["./design-system/src"]`) is imported like a package: its name is
  // the alias and its manifest, the tsconfig that declares it.
  for (const l of librariesByAlias(repo)) out.push({ folder: l.folder, manifest: l.manifest, name: l.name });
  return out;
}

export const indexPaths = (repo: string) => ({
  files: `_build/files/${repo}.json`,
  extraction: `_build/extraction/${repo}.json`,
  contract: (svc: string) => `_build/contracts/${svc}.json`,
  /** What the repo listing did not read (and why): `coverage` reads it. Exists only if there is something to notify. */
  listing: `_build/listing/${repo}.json`,
});

/**
 * Writes the index JSONs into the brain. Only touches files whose content changed.
 *
 * Before writing, each JSON goes through `maskSecrets`: a secret the code left in a literal (a key, a token,
 * credentials in a URL) is never left in the clear. If any was masked, the repo listing (`_build/listing`, which
 * `index` and `coverage` read) carries the notice with how many and of what kind, and `r.listing` keeps that notice;
 * `onMask` receives the same line (the CLI sends it to stderr).
 */
export async function writeIndex(brainRoot: string, r: IndexResult, options: { onMask?: (notice: string) => void } = {}): Promise<string[]> {
  const paths = indexPaths(r.repo);
  const outputs: Record<string, string> = {
    [paths.files]: stringifyCanonical(r.files),
    [paths.extraction]: stringifyCanonical({ accesses: r.accesses, edges: r.edges, fields: r.fields, ...(r.externals?.length ? { externals: r.externals } : {}), pending: r.pending, repo: r.repo, services: r.services, ...(r.unusedTables?.length ? { unusedTables: r.unusedTables.map(({ table, evidence }) => ({ table, evidence })) } : {}), ...(r.unreadQueries?.length ? { unreadQueries: r.unreadQueries } : {}), version: INDEX_VERSION }),
  };
  // Each index JSON carries the version that wrote it (dec. 294): another FlowBrain version knows whether it can read
  // it.
  for (const c of r.contracts) outputs[paths.contract(c.svc)] = stringifyCanonical({ ...c, version: INDEX_VERSION });
  // Without `ms`: how long it takes changes on every run and would rewrite the report even if the extractors say the
  // same.
  if (r.extractors.length) outputs[EXTRACTORS_REPORT_PATH(r.repo)] = stringifyCanonical({ extractors: r.extractors.map(({ ms: _ms, ...e }) => e), repo: r.repo, version: INDEX_VERSION });
  outputs[PROFILE_REPORT_PATH(r.repo)] = stringifyCanonical({ ...r.profile, version: INDEX_VERSION });
  const shadowed: SecretFinding[] = [];
  const withSecrets: string[] = [];
  for (const path of Object.keys(outputs).sort(cmp)) {
    const t = maskWithReport(outputs[path]!);
    if (!t.findings.length) continue;
    outputs[path] = t.text;
    shadowed.push(...t.findings);
    withSecrets.push(path);
  }
  if (shadowed.length) {
    const notice = secretsNotice(shadowed, withSecrets.join(", "));
    // Without a listing the repo is git and omitted nothing (without git there is always a notice, and with it a
    // listing).
    const base = r.listing ?? { source: "git" as const, omitted: { folders: [], names: [], symlinks: [], large: [], minified: [] }, notices: [] };
    r.listing = { ...base, notices: [...base.notices.filter((a) => a !== notice), notice] };
    options.onMask?.(notice);
  }
  if (r.listing) outputs[paths.listing] = maskSecrets(stringifyCanonical({ ...r.listing, repo: r.repo, version: INDEX_VERSION }));
  const written: string[] = [];
  // If there is nothing left to notify, the old notice is deleted.
  if (!r.listing && (await rm(join(brainRoot, paths.listing)).then(() => true, () => false))) written.push(paths.listing);
  for (const path of Object.keys(outputs).sort(cmp)) {
    const target = join(brainRoot, path);
    let previous: string | null = null;
    try {
      previous = await readFile(target, "utf8");
    } catch {
      previous = null;
    }
    if (previous === outputs[path]) continue;
    await writeAtomic(target, outputs[path]!);
    written.push(path);
  }
  return written;
}
