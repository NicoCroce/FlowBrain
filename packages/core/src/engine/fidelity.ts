import { profileNotices } from "./profile.js";
import { cmp } from "../canonical.js";
import { architectureOf, type Architecture } from "../architecture.js";
import { layerOf, NO_LAYER, type Layer } from "../layers.js";
import { lineSymbol, unresolvedDispatches, IS_TEST, READS_ERROR_PATH, READS_WRAPPER, METHODS_WITH_WRAPPER, type UnresolvedDispatch, type Card, type Step, type Walk } from "../features.js";
import type { Exclusion } from "../excluded.js";
import { IS_PRODUCT, isEndpointMark, type NotProductMark } from "../not-product.js";
import { isWithin, NO_CALLER, type Contract, type Graph } from "../schema.js";
import { adjustList, answeredCalls, createCodeIndex, screensWithoutCalls, usedBySymbol, type UsedBy } from "./code.js";
import { createContext, type Context } from "./context.js";
import { QueryError, normalize } from "./tools.js";

/**
 * Fidelity of the index, file by file: of what the index saw in a file, how much was understood. It is a
 * number from 0 to 100 per file, and says why it does not reach 100 (`gaps`, with their line): that is what has to be fixed
 * with an extractor, with `calls.yaml` or in the feature's page.
 *
 * Each signal is a proportion (`ok` out of `total`) and only counts where it applies: a file without HTTP calls does not lose
 * points for HTTP. The score is the average of the signals that apply, with their weight. A file where the index
 * found no relation to measure (no calls, no HTTP, no tables, no endpoints, no screens) has no
 * score: its fidelity is uncertain. It counts neither as 100 nor as 0, does not enter the average and is reported separately.
 */

export const SIGNALS = ["calls", "http", "data", "inputs", "contract", "screens", "effects", "errors", "wrapper", "readIssues"] as const;
export type Signal = (typeof SIGNALS)[number];
/** The names `--signal` had before the English rename: still accepted, so a saved command or an old guide keeps working. */
const LEGACY_SIGNALS: Record<string, Signal> = { llamadas: "calls", datos: "data", entradas: "inputs", contrato: "contract", pantallas: "screens", efectos: "effects", errores: "errors", envoltura: "wrapper", lectura: "readIssues" };

/**
 * Weight of each origin in the confidence (dec. 298): those of the graph's `CONFIDENCE`, plus `text` (wrappers read with
 * patterns over the text, without a tree), between the extractor and the inferred.
 */
export const CONFIDENCE_BY_ORIGIN: Record<string, number> = { curated: 1, parser: 0.9, profile: 0.8, extractor: 0.7, text: 0.6, inferred: 0.5 };
/** What each origin is, for the answers and the viewer. */
export const ORIGIN_MEANING: Record<string, string> = {
  curated: "reviewed by a person",
  parser: "read from the code by a FlowBrain parser (syntax tree, types where the language has them) or a built-in framework rule",
  profile: "joined by a rule of the project profile (declarative, checked against the syntax)",
  extractor: "declared by a project extractor (a program written by a model; the cited line is checked, not the logic)",
  text: "read with text patterns, without a syntax tree (wrappers: middleware, guards, validation)",
  inferred: "inferred (a learned access by name, a suffix match)",
};
/** Confidence 0–100 from a count by origin; `null` without relations. */
export function originConfidence(byOrigin: Record<string, number>): number | null {
  let sum = 0, n = 0;
  for (const [o, k] of Object.entries(byOrigin)) {
    sum += (CONFIDENCE_BY_ORIGIN[o] ?? 0.5) * k;
    n += k;
  }
  return n ? Math.round((100 * sum) / n) : null;
}

/** Weight of each signal in the score. Those that say where the data passes weigh double. */
export const WEIGHTS: Record<Signal, number> = { calls: 2, http: 2, data: 2, inputs: 2, contract: 1, screens: 1, effects: 1, errors: 1, wrapper: 1, readIssues: 1 };

/** What each signal measures, for whoever reads the report. */
export const WHAT_IT_MEASURES: Record<Signal, string> = {
  calls: "calls between methods that the index could attribute to their target",
  http: "HTTP calls linked to an endpoint or an external (with a single brain, having a path is enough)",
  data: "table accesses whose table has a page and that say which columns they touch",
  inputs: "endpoints served here whose flow reaches a table, a service or a queue, or that answer without needing one (they clear the cookie, end the session, or give an environment variable or a fixed value)",
  contract: "endpoints served here with a response type",
  screens: "screens rendered here from which an HTTP call is reached",
  effects: "calls to third-party dependencies (SDKs, libraries) classified as an external effect (mail, storage, payments…)",
  errors: "calls in a language whose error path (catch/except/rescue) FlowBrain cannot read, classified by an extractor (on_failure)",
  wrapper: "HTTP endpoints served in a language whose middleware, guards and interceptors FlowBrain cannot read, declared by an extractor (wraps)",
  readIssues: "what the parser could read of the file: imports of the repo that resolve, against syntax errors, imports that do not resolve and route paths or prefixes it could not evaluate",
};

export interface FileFidelity {
  file: string;
  /** 0 to 100: the coverage (how much of what the code does ended up connected). Same as `coverage`; kept for compatibility. */
  score: number;
  /** Coverage, 0 to 100: how much of what is seen in the file was read and connected (dec. 298). */
  coverage: number;
  /**
   * Confidence, 0 to 100: how sure what the graph asserts about this file is, by the origin of each relation (the
   * parser read it, a profile rule joined it, an extractor declared it, the text deduced it or it was inferred). `null` if the
   * file asserts no relation (dec. 298). One does not hide the other: 100 coverage with 70 confidence is "everything
   * connected, but with what a program written by a model declared".
   */
  confidence: number | null;
  /** How many of the file's relations come from each origin. */
  byOrigin: Record<string, number>;
  language: string;
  layer: string;
  features: string[];
  signals: Partial<Record<Signal, { ok: number; total: number }>>;
  /** Why it does not reach 100, with the line when it is known. */
  gaps: string[];
  /** The same, one per thing to resolve: what happens, what to do and who can do it. */
  tasks: Task[];
  /** Its calls to services outside the project (dec. 374): they are not a gap. `what`: what a person said it is. */
  external?: ExternalUse[];
  /** Its calls declared as a library's (dec. 376): they are not a gap. `library`: which one, if it was said. */
  library?: Array<GapPlace & { library?: string }>;
  /** What a person left out of the analysis (`excluded.yaml`, dec. 409): neither a gap nor counted as followed. */
  excluded?: Array<GapPlace & { kind: GapKind; why?: string }>;
  /** Belongs to no feature or library. It does not subtract score: it shows in `unassigned`. */
  unassigned?: true;
}

/** A call that leaves the project: where it is, to which base and what the service is. */
export interface ExternalUse extends GapPlace {
  base: string;
  what?: string;
}

/**
 * A file of uncertain fidelity: the index found no relation to measure in it, so it cannot be said
 * how much it understood. `none`: it saw not even symbols (configuration, data, a language without a parser). `no_relations`:
 * it saw code (classes, functions, types) but no call, access, endpoint or screen; it can be a file of
 * types or constants, or a parser gap.
 */
export interface UncertainFile {
  file: string;
  reason: "none" | "no_relations";
  language: string;
  layer: string;
  features: string[];
}

export const WHY_UNCERTAIN: Record<UncertainFile["reason"], string> = {
  none: "the index found nothing in the file: no symbols, no calls, no accesses (configuration, data, or a language no parser reads)",
  no_relations: "the index saw code, but no relation to measure: no calls, HTTP, tables, endpoints or screens (types or constants, or something the parser could not read)",
};

/**
 * A file that belongs to no feature or library. That a file has no feature says nothing about
 * how much the index understood it, so it does not enter the score: it goes apart, with the feature recommended for it.
 */
export interface UnassignedFile {
  file: string;
  language: string;
  layer: string;
  /** The feature with the most hints, why and with what confidence. Absent if there are no hints or if it is shared code. */
  recommended?: Recommendation & { confidence: Confidence };
  /** Others with similar hints (up to 2), in case the first is not it. */
  others: Recommendation[];
  /** Used by files of two or more features with none dominating: it does not belong to just one. */
  shared?: { features: number; /** Not directly: through the shared code that uses it, or that it re-exports. */ through?: true };
  /** No file in its folder (nor in the ones inside) has an owner: the whole folder can be assigned. */
  freeFolder: boolean;
  /** Who really uses it: files that name or call what it declares, or import it directly. Tests apart. Absent if nobody does. */
  usedBy?: { files: string[]; tests: number; features: Array<{ id: string; files: number }> };
  /**
   * What it is, when the code says so: `barrel` (it only re-exports others), `config` (a tool reads it), `start` (it starts the
   * app) or `unused` (nobody in the index uses it: the framework loads it, or it is left over).
   */
  role?: UnassignedRole;
  /** FlowBrain had taken it for architecture and a person put it back in the list (reason `product`). */
  relisted?: true;
}

/**
 * Configuration or start-up, recognized by itself (`architectureOf`): it is no part of the product, so it is not listed as
 * unassigned nor counted, and it is said apart with who reads it.
 */
export interface ArchitectureFile extends Architecture {
  file: string;
}

export type UnassignedRole = "barrel" | "config" | "start" | "unused";

export interface Recommendation {
  id: string;
  /** The reason in English, built from `signals`: the MCP reads it and it goes in the request for the agent. */
  reason: string;
  /** The same reason, structured: the viewer builds it in its language. The two strongest signals, from highest to lowest. */
  signals: RecommendationSignal[];
}

/**
 * A hint that the file belongs to the recommended feature (the one with the recommendation's `id`). `endpoints`:
 * it serves endpoints that it calls; `used_by`: files of its own import it; `uses`: it imports files of its own; `neighbors`:
 * files in its same folder are its own; `up`: files in the folder above (`folder`, without the repo) are its own.
 */
export interface RecommendationSignal {
  type: "endpoints" | "used_by" | "uses" | "neighbors" | "up";
  count: number;
  folder?: string;
}

/** How sure a recommendation is: see `confidenceOf`. */
export type Confidence = "high" | "medium" | "low";

/** Which gap it is, within its signal: with it each screen says it in its own words. */
export const GAP_KINDS = ["unresolved", "dispatch", "no_target", "no_path", "no_page", "no_columns", "unclassified", "error_path", "no_reach", "unfinished", "wrapping", "no_response", "syntax", "import", "route_path", "silent_screen"] as const;
export type GapKind = (typeof GAP_KINDS)[number];
/** Where a gap is: the line and the method that holds it, what is called there, and the piece it is about (a table, an endpoint, a screen). */
export interface GapPlace {
  line?: number;
  symbol?: string;
  call?: string;
  node?: string;
  /** What a person had already answered about that call, when it does not settle it. */
  said?: string;
}

/** Something a file lacks to reach 100. */
export interface Task {
  signal: Signal;
  kind: GapKind;
  places: GapPlace[];
  /** What happens, in plain words. */
  what: string;
  /** What has to be done. */
  do: string;
  /**
   * `person`: it is resolved with a fact someone knows (which method it calls, which path); the
   * viewer asks for it right there. `agent`: code has to be read and brain files written; it goes to the plan for the model.
   */
  resolves: "person" | "agent";
  lines: number[];
}

export interface FidelityParams {
  /** One file (`repo:path` or `path`): returns only that one, with all its detail. */
  file?: string;
  /** Score range, both inclusive. */
  min?: number;
  max?: number;
  /** Only files of this feature (id, suffix or name); `none` for those that have none. */
  feature?: string;
  /** Only files of this language or extension (`php`, `ts`, `vue`). */
  type?: string;
  /** Only files that lack this signal. */
  signal?: string;
  /** How many files to list, from lowest to highest score (default 30; in a plan, 40). */
  limit?: number;
  /** Instead of the report, the files of uncertain fidelity (with no relation to measure) and why. */
  uncertain?: boolean;
  /** Instead of the report, a text plan so that a model takes the files that pass the filters to 100. */
  plan?: boolean;
  /**
   * With several brains: evidence of this brain's HTTP calls that another communicating brain serves or that the
   * registry declares internal. With this the score is the same the viewer shows: a call with a path that was joined
   * neither here nor there counts as a gap.
   */
  cross?: ReadonlySet<string>;
  /** What a person answered about this brain's calls (`answeredCalls`): the external ones are not gaps. */
  answered?: AnsweredCalls;
  budget_tokens?: number | null;
}

const EXT = /\.([A-Za-z0-9]+)$/;
const lines = (xs: number[]) => {
  const u = [...new Set(xs)].sort((a, b) => a - b);
  return u.length > 6 ? `L${u.slice(0, 6).join(", L")} and ${u.length - 6} more` : `L${u.join(", L")}`;
};
/** "1 call" / "3 calls". */
const howMany = (c: number, one: string, several: string) => `${c} ${c === 1 ? one : several}`;
const round = (n: number) => Math.round(n * 10) / 10;

/** What a person answered about the calls of a brain, by evidence: the ones to an external service and any other answer. */
export type AnsweredCalls = ReturnType<typeof answeredCalls>;

export interface FidelityOptions {
  answered?: AnsweredCalls | undefined;
  /**
   * With several brains: evidence (`repo:path#Ln`) of this brain's HTTP calls that were joined to an endpoint
   * of another. If given, a call with a path that was joined neither here nor there counts as a gap; if not given, it is taken as
   * understood (it is not known whether another brain serves it).
   */
  cross?: ReadonlySet<string>;
  /**
   * What a person marked as not product (`not-product.yaml`). Without it, the one in the context (`loadContext` reads
   * it); whoever builds the context from `_build` passes it here.
   */
  notProduct?: readonly NotProductMark[];
}

/** A "Not product" mark with how many unowned files it covers today (0: it no longer covers anything, it can be removed). */
export interface IgnoredUnassigned extends NotProductMark {
  files: number;
}

/** A context with a code index from the contents of `_build`, for whoever does not have one built (the viewer). */
export const sourcesContext = (graph: Graph, cards: Card[], files: string[], extractions: string[], contracts: Contract[] = []): Context => createContext(graph, contracts, new Map(), createCodeIndex(graph, cards, files, extractions));

/** The same as `filesFidelity`, from the contents of `_build` (for whoever has no context built). */
export function sourcesFidelity(graph: Graph, cards: Card[], files: string[], extractions: string[], options: FidelityOptions = {}) {
  return filesFidelity(sourcesContext(graph, cards, files, extractions), options);
}

/** Score of each file of the index that can be measured, and which could not be measured. No filters or trimming. */
export function filesFidelity(ctx: Context, options: FidelityOptions = {}): { files: FileFidelity[]; uncertain: UncertainFile[]; unassigned: UnassignedFile[]; architecture: ArchitectureFile[]; notProduct: IgnoredUnassigned[] } {
  const ix = ctx.code;
  if (!ix) throw new QueryError("invalid_parameter", "there is no code index: run `flowbrain index <repo>` and `flowbrain compile`");
  const fileOf = (k: string) => k.slice(0, k.lastIndexOf("#"));

  // What each feature or library declares as its own.
  const owners = [
    ...[...ix.cards.values()].flatMap((f) => f.code.map((c) => ({ id: f.id, code: c, feat: true }))),
    ...ctx.graph.nodes.filter((n) => n.type === "lib").flatMap((n) => ((n.attributes["code"] as string[] | undefined) ?? []).map((c) => ({ id: n.id, code: c, feat: false }))),
  ];
  const hasFeatures = ix.cards.size > 0;
  // What is marked as not product is not listed as unassigned: it need not belong to a feature.
  // Only those of files and folders: those of endpoints ("Unused on purpose") belong to drift.
  const said = (options.notProduct ?? ctx.notProduct ?? []).filter((m) => !isEndpointMark(m));
  const marks = said.filter((m) => m.reason !== IS_PRODUCT);
  const isProduct = (file: string) => said.some((m) => m.reason === IS_PRODUCT && isWithin(file, m.entry));
  const masked = new Map(marks.map((m) => [m.entry, 0]));
  const markOf = (file: string) => (isProduct(file) ? undefined : marks.find((m) => isWithin(file, m.entry)));

  const left = new Map<string, Exclusion[]>();
  for (const x of ctx.excluded ?? []) (left.get(x.file) ?? left.set(x.file, []).get(x.file)!).push(x);

  // HTTP calls that were not joined to anything, by file.
  /** What each call says (`GET /path`), by its evidence. */
  const callText = new Map<string, string>();
  const pending = new Map<string, { withPath: number; noTarget: number[]; noPath: number[] }>();
  const external = new Map<string, ExternalUse[]>();
  for (const l of ix.pendingCalls) {
    const m = l.call ? /^(.*)#L(\d+)$/.exec(l.evidence) : null;
    if (!m) continue;
    callText.set(l.evidence, l.reference);
    const p = pending.get(m[1]!) ?? pending.set(m[1]!, { withPath: 0, noTarget: [], noPath: [] }).get(m[1]!)!;
    const outside = options.answered?.external.get(l.evidence);
    if (outside) {
      p.withPath++;
      (external.get(m[1]!) ?? external.set(m[1]!, []).get(m[1]!)!).push({ line: Number(m[2]), call: l.reference, base: outside.by, ...(outside.note ? { what: outside.note } : {}) });
    } else if (l.call!.path === null) p.noPath.push(Number(m[2]));
    else if (options.cross && !options.cross.has(l.evidence)) p.noTarget.push(Number(m[2]));
    else p.withPath++;
  }

  // Endpoints served in each file.
  const refOf = (ep: string) => { const n = ctx.node.get(ep); return n ? `${String(n.attributes["method"])} ${String(n.attributes["path"])}` : ep; };
  const entries = new Map<string, { total: number; noTarget: string[]; noResponse: string[]; noTargetIds: string[]; noResponseIds: string[]; scheduled: number; http: number; withWrapper: number; unfinished: Map<string, string> }>();
  for (const [k, eps] of ix.handler) {
    const e = entries.get(fileOf(k)) ?? entries.set(fileOf(k), { total: 0, noTarget: [], noResponse: [], noTargetIds: [], noResponseIds: [], scheduled: 0, http: 0, withWrapper: 0, unfinished: new Map() }).get(fileOf(k))!;
    for (const ep of eps) {
      const n = ctx.node.get(ep);
      const ref = refOf(ep);
      e.total++;
      if (METHODS_WITH_WRAPPER.has(String(n?.attributes["method"] ?? "").toUpperCase())) {
        e.http++;
        if (ix.wrappers.has(ep)) e.withWrapper++;
      }
      const w = ix.walker.fromEndpoint(ep);
      // Answering with what it already has, or clearing the cookie, is an end too (dec. 419, 421), if nothing on the way was left unknown.
      if (!w.steps.some((x) => x.touches.length) && !(w.steps.some((x) => x.answers) && followedWhole(ix, w))) e.noTarget.push(ref), e.noTargetIds.push(ep);
      // It was not cut: whoever has to go on is not written (dec. 422).
      const blank = w.steps.find((x) => x.unfinished && !x.onlyOnFailure);
      if (blank) e.unfinished.set(ep, `${blank.symbol}, ${blank.evidence.replace(/#L\d+$/, "")}#L${blank.unfinished}`);
      // A scheduled task returns nothing to anyone: it does not count for the contract.
      if (NO_CALLER.has(String(n?.attributes["method"] ?? ""))) e.scheduled++;
      else if (n?.attributes["response"] == null) e.noResponse.push(ref), e.noResponseIds.push(ep);
    }
  }

  // Screens drawn by a component of each file.
  const silent = new Set(ctx.graph.nodes.some((n) => n.type === "screen") ? screensWithoutCalls(ctx) : []);
  const screens = new Map<string, { total: number; silent: string[]; ids: string[] }>();
  for (const n of ctx.graph.nodes) {
    if (n.type !== "screen") continue;
    const comp = ((n.attributes as { components?: string[] }).components ?? [])[0];
    if (!comp) continue;
    const p = screens.get(fileOf(comp)) ?? screens.set(fileOf(comp), { total: 0, silent: [], ids: [] }).get(fileOf(comp))!;
    p.total++;
    if (silent.has(n.id)) p.silent.push(String(n.attributes["path"] ?? n.id)), p.ids.push(n.id);
  }

  const dispatches = new Map<string, UnresolvedDispatch[]>();
  for (const d of unresolvedDispatches(ix.structure)) (dispatches.get(d.file) ?? dispatches.set(d.file, []).get(d.file)!).push(d);
  const files: FileFidelity[] = [], uncertain: UncertainFile[] = [];
  /** Features that own each file (those of a library are left with an empty list) and those that have no owner. */
  const featsOf = new Map<string, string[]>();
  const loose: Array<{ file: string; language: string; layer: string }> = [];
  for (const [file, e] of [...ix.structure.entries()].sort((a, b) => cmp(a[0], b[0]))) {
    const path = file.slice(file.indexOf(":") + 1);
    if (IS_TEST.test(path)) continue;
    const theirs = owners.filter((x) => isWithin(file, x.code));
    const language = (ctx.node.get(file)?.attributes["language"] as string | undefined) ?? EXT.exec(path)?.[1]?.toLowerCase() ?? "other";
    const mark = theirs.length || !hasFeatures ? undefined : markOf(file);
    if (mark) masked.set(mark.entry, masked.get(mark.entry)! + 1);
    if (theirs.length) featsOf.set(file, [...new Set(theirs.filter((x) => x.feat).map((x) => x.id))].sort(cmp));
    else if (hasFeatures && !mark) loose.push({ file: file, language: language, layer: layerOf(file) });
    const signals: FileFidelity["signals"] = {};
    const gaps: string[] = [];
    const tasks: Task[] = [];
    const task = (signal: Signal, kind: GapKind, resolves: Task["resolves"], what: string, doIt: string, places: GapPlace[] = []) => {
      const at = places.map((x) => {
        const s = x.line !== undefined && !x.symbol ? lineSymbol(e, x.line)?.name : undefined;
        return s ? { ...x, symbol: s } : x;
      }).sort((a, b) => (a.line ?? 0) - (b.line ?? 0) || cmp(a.node ?? "", b.node ?? ""));
      tasks.push({ signal, kind, what: what, do: doIt, resolves: resolves, lines: [...new Set(at.flatMap((x) => (x.line === undefined ? [] : [x.line])))], places: at });
    };
    const httpAt = (ls: number[]): GapPlace[] => ls.map((line) => {
      const ev = `${file}#L${line}`, call = callText.get(ev), said = options.answered?.said.get(ev);
      return { line, ...(call ? { call } : {}), ...(said ? { said } : {}) };
    });

    // What a person left out: it goes neither to the gaps nor to the total. By its method and what it is about, not by its line.
    const mine = left.get(file) ?? [], excluded: NonNullable<FileFidelity["excluded"]> = [];
    const keep = <T,>(kind: GapKind, xs: T[], at: (x: T) => GapPlace): T[] => !mine.length ? xs : xs.filter((x) => {
      const p = at(x), symbol = p.symbol ?? (p.line === undefined ? undefined : lineSymbol(e, p.line)?.name), about = p.call ?? p.node;
      const hit = mine.find((y) => (y.endpoint ? y.endpoint === p.node : y.gap === kind && (y.in ?? "") === (symbol ?? "") && (y.about ?? "") === (about ?? "")));
      if (hit) excluded.push({ kind, ...p, ...(symbol ? { symbol } : {}), ...(hit.why ? { why: hit.why } : {}) });
      return !hit;
    });

    const withoutResolve = keep("unresolved", e.unresolved ?? [], (s) => ({ line: s.line, call: s.call }));
    // A dynamic dispatch is a call, even if it has one invocation per candidate.
    const groups = new Set(e.invokes.filter((i) => i.dispatch).map((i) => `${i.from}\u0000${i.line}\u0000${i.dispatch!.by}`));
    const calls = e.invokes.filter((i) => !i.dispatch).length + groups.size;
    const everyDispatch = dispatches.get(file) ?? [], dispatchList = keep("dispatch", everyDispatch, (s) => ({ line: s.line, call: s.call }));
    const ofLibrary = e.library?.length ?? 0, callsTotal = calls - (everyDispatch.length - dispatchList.length) + ofLibrary + withoutResolve.length;
    if (callsTotal > 0) {
      signals.calls = { ok: Math.max(0, calls - everyDispatch.length) + ofLibrary, total: callsTotal };
      if (withoutResolve.length) gaps.push(`${howMany(withoutResolve.length, "unresolved call", "unresolved calls")} (${lines(withoutResolve.map((s) => s.line))}): declare them in calls.yaml or with an extractor`);
      if (withoutResolve.length) task("calls", "unresolved", "person", `${howMany(withoutResolve.length, "call", "calls")} whose target method is unknown: the code does not say it with types`, "Say which method each one goes to. It is saved in calls.yaml and enters the index on reindex.", withoutResolve.map((s) => ({ line: s.line, call: s.call })));
      if (dispatchList.length) {
        gaps.push(`${howMany(dispatchList.length, "unresolved dynamic dispatch", "unresolved dynamic dispatches")} (${lines(dispatchList.map((s) => s.line))}): ${dispatchList.slice(0, 3).map((x) => `\`${x.call}\` (${x.candidates} implementations)`).join(", ")}; the flow stops there with a notice instead of opening every implementation`);
        task(
          "calls",
          "dispatch",
          "agent",
          `${howMany(dispatchList.length, "call", "calls")} through an interface, abstract class or callable with several implementations (a generic executor, handler, strategy, bus or mediator) whose concrete target depends on the caller and the index could not tell`,
          HOW_TO_RESOLVE_DISPATCH,
          dispatchList.map((s) => ({ line: s.line, call: s.call })),
        );
      }
    }

    const d = ix.byFile.get(file), before = pending.get(file), httpPlace = (line: number) => httpAt([line])[0]!;
    const pendingEntry = before && { ...before, noTarget: keep("no_target", before.noTarget, httpPlace), noPath: keep("no_path", before.noPath, httpPlace) };
    const http = (d?.calls ?? 0) + (pendingEntry?.withPath ?? 0) + (pendingEntry?.noTarget.length ?? 0) + (pendingEntry?.noPath.length ?? 0);
    if (http) {
      signals.http = { ok: (d?.calls ?? 0) + (pendingEntry?.withPath ?? 0), total: http };
      if (pendingEntry?.noTarget.length) gaps.push(`${howMany(pendingEntry.noTarget.length, "HTTP call not linked", "HTTP calls not linked")} to any endpoint, in this brain or the connected ones (${lines(pendingEntry.noTarget)}): check the path or declare it in the http section of calls.yaml`);
      if (pendingEntry?.noTarget.length) task("http", "no_target", "agent", `${howMany(pendingEntry.noTarget.length, "HTTP call with a path no endpoint serves", "HTTP calls with a path no endpoint serves")}, in this brain or the connected ones`, "Check whether the path was read correctly or whether the service that serves it is not indexed.", httpAt(pendingEntry.noTarget));
      if (pendingEntry?.noPath.length) gaps.push(`${howMany(pendingEntry.noPath.length, "HTTP call", "HTTP calls")} without a path (${lines(pendingEntry.noPath)}): the http section of calls.yaml or an extractor`);
      if (pendingEntry?.noPath.length) task("http", "no_path", "person", `${howMany(pendingEntry.noPath.length, "HTTP call whose path could not be read", "HTTP calls whose path could not be read")}: it is built while the program runs`, "Write the path each one calls, for example /orders/{id}. It is saved in calls.yaml.", httpAt(pendingEntry.noPath));
    }

    const noPage = keep("no_page", d?.noPage ?? [], (s) => ({ line: s.line, call: s.table })), noColumns = keep("no_columns", d?.noColumns ?? [], (s) => ({ line: s.line, node: s.table }));
    const columnsOut = (d?.noColumns.length ?? 0) - noColumns.length, blindAccesses = (d?.accesses ?? 0) - (d?.withColumns ?? 0) - columnsOut;
    const accesses = (d?.accesses ?? 0) - columnsOut + noPage.length;
    if (accesses) {
      signals.data = { ok: d!.withColumns, total: accesses };
      if (noPage.length) gaps.push(`${howMany(noPage.length, "access", "accesses")} to tables without a page (${[...new Set(noPage.map((s) => s.table))].sort(cmp).slice(0, 5).join(", ")}; ${lines(noPage.map((s) => s.line))})`);
      if (blindAccesses > 0) gaps.push(`${howMany(blindAccesses, "access", "accesses")} to tables without columns (${lines(noColumns.map((s) => s.line))})`);
      if (noPage.length) task("data", "no_page", "agent", `Touches ${howMany(new Set(noPage.map((s) => s.table)).size, "table the brain does not know", "tables the brain does not know")} (${[...new Set(noPage.map((s) => s.table))].sort(cmp).slice(0, 5).join(", ")})`, "Create the page of each table in the brain.", noPage.map((s) => ({ line: s.line, call: s.table })));
      if (blindAccesses > 0) task("data", "no_columns", "agent", `${howMany(blindAccesses, "table access", "table accesses")} without knowing which columns ${blindAccesses === 1 ? "it touches" : "they touch"}`, "Teach the index to read the columns, with an extractor.", noColumns.map((s) => ({ line: s.line, node: s.table })));
    }

    const unclassified = keep("unclassified", d?.unclassified ?? [], (s) => ({ line: s.line, call: s.dependency })), effectsTotal = d ? d.effects - (d.unclassified.length - unclassified.length) : 0;
    if (d && effectsTotal > 0) {
      signals.effects = { ok: d.effects - d.unclassified.length, total: effectsTotal };
      if (unclassified.length) {
        const deps = [...new Set(unclassified.map((s) => s.dependency))].sort(cmp).slice(0, 4).join(", ");
        gaps.push(`${howMany(unclassified.length, "call", "calls")} to an unclassified third-party dependency (${deps}; ${lines(unclassified.map((s) => s.line))})`);
        task("effects", "unclassified", "agent", `${howMany(unclassified.length, "call", "calls")} to a third-party dependency the index doesn't classify (${deps})`, "Read what it does: if it sends something out of the process (mail, files, payments, messages, cache, AI, an API), classify it with an extractor (effects); if it doesn't, remove it (remove, type effect).", unclassified.map((s) => ({ line: s.line, call: s.dependency })));
      }
    }

    // Error path: in a language FlowBrain does not read (neither by tree nor by text), what is called only if something
    // fails appears as a step of the flow until an extractor marks it (`on_failure`).
    if (e.invokes.length && !READS_ERROR_PATH.test(path) && keep("error_path", [0], () => ({})).length) {
      const marked = e.invokes.some((i) => i.onFailure);
      signals.errors = { ok: marked ? e.invokes.length : 0, total: e.invokes.length };
      if (!marked) {
        gaps.push(`FlowBrain cannot read the error path (catch/except/rescue) of this language: what is called only when something fails shows as a flow step`);
        task("errors", "error_path", "agent", `${howMany(e.invokes.length, "call", "calls")} in a language whose error path the index cannot read`, HOW_TO_RESOLVE.errors);
      }
    }

    const fileEntry = entries.get(file);
    if (fileEntry) {
      const node = (x: string) => ({ node: x }), reachesNone = keep("no_reach", fileEntry.noTargetIds, node), unwritten = keep("unfinished", reachesNone.filter((ep) => fileEntry.unfinished.has(ep)), node), noTargetIds = reachesNone.filter((ep) => !fileEntry.unfinished.has(ep)), noResponseIds = keep("no_response", fileEntry.noResponseIds, node);
      const noTarget = noTargetIds.map(refOf), noResponse = noResponseIds.map(refOf), answers = fileEntry.total - fileEntry.scheduled;
      const inputsTotal = fileEntry.total - (fileEntry.noTargetIds.length - noTargetIds.length - unwritten.length), contractTotal = answers - (fileEntry.noResponseIds.length - noResponseIds.length);
      if (inputsTotal > 0) signals.inputs = { ok: fileEntry.total - fileEntry.noTargetIds.length, total: inputsTotal };
      if (contractTotal > 0) signals.contract = { ok: answers - fileEntry.noResponseIds.length, total: contractTotal };
      const refs = (xs: string[]) => `${xs.slice(0, 4).join(", ")}${xs.length > 4 ? "…" : ""}`;
      if (noTarget.length) gaps.push(`${howMany(noTarget.length, "endpoint", "endpoints")} whose flow reaches nothing (${noTarget.sort(cmp).slice(0, 4).join(", ")}${noTarget.length > 4 ? "…" : ""})`);
      if (unwritten.length) gaps.push(`${howMany(unwritten.length, "endpoint", "endpoints")} ending in a method that is not implemented (${refs(unwritten.map((ep) => fileEntry.unfinished.get(ep)!).sort(cmp))})`);
      if (noResponse.length) gaps.push(`${howMany(noResponse.length, "endpoint", "endpoints")} without a response type`);
      if (noTarget.length) task("inputs", "no_reach", "agent", `${howMany(noTarget.length, "endpoint whose flow stops", "endpoints whose flow stops")} before reaching a table, a service or a queue (${refs(noTarget)})`, "Follow the flow in the code and declare the call where it stops.", noTargetIds.map((node) => ({ node })));
      if (unwritten.length) task("inputs", "unfinished", "person", `${howMany(unwritten.length, "endpoint ends", "endpoints end")} in a method that is not implemented (${refs(unwritten.map((ep) => `${refOf(ep)} → ${fileEntry.unfinished.get(ep)!}`).sort(cmp))})`, "There is nothing to declare: write the method, or take the endpoint away if nobody needs it.", unwritten.map((node) => ({ node })));
      // Wrapping: in a language FlowBrain does not read, the middleware and guards of these endpoints are not seen until
      // an extractor declares them (`wraps`). If it declared any, the file counts as read.
      if (fileEntry.http && !READS_WRAPPER.test(path) && keep("wrapping", [0], () => ({})).length) {
        signals.wrapper = { ok: fileEntry.withWrapper ? fileEntry.http : 0, total: fileEntry.http };
        if (!fileEntry.withWrapper) {
          gaps.push(`FlowBrain cannot read the middleware, guards and interceptors of this language: what wraps these endpoints (auth, validation, logging) is not known`);
          task("wrapper", "wrapping", "agent", `${howMany(fileEntry.http, "HTTP endpoint", "HTTP endpoints")} in a language whose wrapping (middleware, guards, interceptors) the index cannot read`, HOW_TO_RESOLVE.wrapper);
        }
      }
      if (noResponse.length) task("contract", "no_response", "agent", `${howMany(noResponse.length, "endpoint", "endpoints")} with an unknown return type (${refs([...noResponse].sort(cmp))})`, "Teach the index what they return, with an extractor (`endpoints` with `response`, and `request` if it is missing too).", noResponseIds.map((node) => ({ node })));
    }

    // Reading (dec. 278): only applies if the parser left gaps in the file; counts the repo's imports that did resolve.
    const readIssueList = (e.readIssues ?? []).filter((h) => keep(h.type === "syntax" ? "syntax" : h.type === "import" ? "import" : "route_path", [h], () => ({ line: h.line, ...(h.type === "syntax" ? {} : { call: h.detail }) })).length > 0);
    if (readIssueList.length) {
      signals.readIssues = { ok: e.imports.length, total: e.imports.length + readIssueList.length };
      const ofType = (t: string) => readIssueList.filter((h) => h.type === t);
      const syntaxIssues = ofType("syntax"), imp = ofType("import"), paths = [...ofType("path"), ...ofType("prefix")];
      if (syntaxIssues.length) {
        gaps.push(`${howMany(syntaxIssues.length, "syntax error", "syntax errors")} (${lines(syntaxIssues.map((h) => h.line))}): the file was read only in part, what comes after may be missing`);
        task("readIssues", "syntax", "person", `${howMany(syntaxIssues.length, "syntax error", "syntax errors")}: the parser read the file only in part`, "Fix the code (or check it is not a template or another dialect): until then what the file does is only partly in the graph.", syntaxIssues.map((h) => ({ line: h.line })));
      }
      if (imp.length) {
        gaps.push(`${howMany(imp.length, "import of the repo", "imports of the repo")} that ${imp.length === 1 ? "does" : "do"} not resolve (${lines(imp.map((h) => h.line))}): ${imp.map((h) => h.detail.replace(/^.*: /, "")).join(", ")}`);
        task("readIssues", "import", "agent", `${howMany(imp.length, "import", "imports")} that should go to a file of the repo and do not resolve: what they bring is not linked`, HOW_TO_RESOLVE.readIssues, imp.map((h) => ({ line: h.line, call: h.detail })));
      }
      if (paths.length) {
        gaps.push(`${howMany(paths.length, "route path or prefix", "route paths or prefixes")} that could not be read (${lines(paths.map((h) => h.line))})`);
        task("readIssues", "route_path", "agent", `${howMany(paths.length, "route path or mount prefix", "route paths or mount prefixes")} the parser could not evaluate: ${paths.map((h) => h.detail).join("; ")}`, "Read how the path is built and declare the endpoint with an extractor (`flowbrain coverage --guide`), with the full path.", paths.map((h) => ({ line: h.line, call: h.detail })));
      }
    }

    const pa = screens.get(file);
    if (pa) {
      const ids = keep("silent_screen", pa.ids, (x) => ({ node: x })), silent = ids.map((x) => String(ctx.node.get(x)?.attributes["path"] ?? x)), screensTotal = pa.total - (pa.ids.length - ids.length);
      if (screensTotal > 0) signals.screens = { ok: pa.total - pa.ids.length, total: screensTotal };
      if (silent.length) gaps.push(`${howMany(silent.length, "screen", "screens")} without detected HTTP calls (${silent.sort(cmp).slice(0, 4).join(", ")}${silent.length > 4 ? "…" : ""})`);
      if (silent.length) task("screens", "silent_screen", "agent", `${howMany(silent.length, "screen", "screens")} with no visible call to the back end (${silent.slice(0, 4).join(", ")}${silent.length > 4 ? "…" : ""})`, "Find how it requests its data (a store, a hook, its own client) and teach it to the index.", ids.map((node) => ({ node })));
    }

    // Without any relation to measure, fidelity is uncertain: there is nothing to say how much was understood.
    if (!Object.keys(signals).length && !excluded.length) {
      uncertain.push({ file: file, reason: e.symbols.length ? "no_relations" : "none", language: language, layer: layerOf(file), features: featsOf.get(file) ?? [] });
      continue;
    }

    let sum = 0, weight = 0;
    for (const s of SIGNALS) {
      const v = signals[s];
      if (!v) continue;
      sum += WEIGHTS[s] * (v.ok / v.total);
      weight += WEIGHTS[s];
    }
    // Confidence: where each relation the file asserts comes from. An unresolved dispatch asserts nothing (it is a gap).
    const byOrigin: Record<string, number> = { ...(d?.origins ?? {}) };
    const add = (o: string, k = 1) => (byOrigin[o] = (byOrigin[o] ?? 0) + k);
    for (const i of e.invokes) if (!i.dispatch || i.dispatch.by !== "?") add(i.profile ? "profile" : i.extractor ? "extractor" : "parser");
    for (const [k, eps] of ix.handler) {
      if (fileOf(k) !== file) continue;
      for (const ep of eps) {
        add(String(ctx.node.get(ep)?.origin ?? "parser"));
        for (const w of ix.wrappers.get(ep) ?? []) add(w.origin === "profile" ? "profile" : "text");
      }
    }
    // With everything it had left out, nothing is missing.
    const coverage = weight ? Math.round((100 * sum) / weight) : 100;
    files.push({ file: file, score: coverage, coverage: coverage, confidence: originConfidence(byOrigin), byOrigin: byOrigin, language: language, layer: layerOf(file), features: featsOf.get(file) ?? [], signals, gaps: gaps, tasks: tasks, ...(external.has(file) ? { external: external.get(file)!.map((x) => { const s = lineSymbol(e, x.line!)?.name; return s ? { ...x, symbol: s } : x; }) } : {}), ...(e.library?.length ? { library: e.library.map((x) => ({ line: x.line, symbol: x.from, call: x.call, ...(x.library ? { library: x.library } : {}) })) } : {}), ...(excluded.length ? { excluded } : {}), ...(!theirs.length && hasFeatures && !mark ? { unassigned: true as const } : {}) });
  }

  const notProduct = marks.map((m) => ({ ...m, files: masked.get(m.entry) ?? 0 })).sort((a, b) => cmp(a.entry, b.entry));
  // The configuration and the start-up are nobody's by definition: they are not asked for an owner.
  const usage = usersOf(ctx);
  const draws = new Set(screens.keys());
  // The `GET /health` a server answers from its start-up says it is alive: it is not product. If it reads data, it is.
  const serves = (file: string) => {
    const e = entries.get(file);
    return !!e && (e.total > e.noTarget.length || e.noTarget.some((x) => !ALIVE.test(x)));
  };
  const architecture = architectureFiles(ctx, loose.filter((x) => !isProduct(x.file)), usage, (file) => serves(file) || draws.has(file), (file) => pending.has(file));
  const apart = new Set(architecture.map((x) => x.file));
  for (const f of files) if (f.unassigned && apart.has(f.file)) delete f.unassigned;
  const unassigned = recommend(ctx, loose.filter((x) => !apart.has(x.file)), featsOf, usage).map((x) => (isProduct(x.file) ? { ...x, relisted: true as const } : x));
  return { files: files, uncertain: uncertain, unassigned: unassigned, architecture: architecture, notProduct: notProduct };
}

const ALIVE = /^(GET|HEAD) (\/|\/(?:[\w-]+\/)*(health|healthz|healthcheck|health-check|ping|live|livez|liveness|ready|readyz|readiness|status|version))\/?$/i;

/** Does the file itself read data or call a service? */
const reachesOut = (ctx: Context, file: string) => {
  const d = ctx.code!.byFile.get(file);
  return !!d && d.calls + d.accesses + d.noPage.length > 0;
};

/**
 * Among the files without an owner, the architecture. The name proposes and the index decides: one that the product uses, that
 * serves an endpoint or that draws a screen is product, whatever its name; and what starts the app stays listed if it also reads
 * data or calls a service. A configuration that only other architecture uses (`vitest.config.ts` imports `vite.config.ts`) is one too.
 */
function architectureFiles(ctx: Context, loose: Array<{ file: string; layer: string }>, { users, barrels }: Usage, product: (file: string) => boolean, calls: (file: string) => boolean): ArchitectureFile[] {
  const structure = ctx.code!.structure;
  const out = new Map<string, ArchitectureFile>();
  for (const { file, layer } of loose) {
    const i = file.indexOf(":"), repo = file.slice(0, i);
    const is = architectureOf(file.slice(i + 1), { symbols: structure.get(file)?.symbols ?? [], layer: layer as Layer, exists: (path) => structure.has(`${repo}:${path}`) });
    if (!is || product(file)) continue;
    // An `index.tsx` that only imports starts a React app; an `index.ts` that only imports is a barrel.
    if (is.role === "start" && ((barrels.has(file) && !/\.[jt]sx$/.test(file)) || calls(file) || reachesOut(ctx, file))) continue;
    out.set(file, { file, ...is });
  }
  for (let changed = true; changed; ) {
    changed = false;
    for (const [file, x] of out) {
      const using = [...(users.get(file) ?? [])].filter((k) => !IS_TEST.test(k.slice(k.indexOf(":") + 1)));
      if (x.role === "start" ? using.length : using.some((k) => !out.has(k))) changed = out.delete(file);
    }
  }
  return [...out.values()].sort((a, b) => cmp(a.file, b.file));
}

const USED_BY_WEIGHT = 3, USES_WEIGHT = 2, ENDPOINT_WEIGHT = 4, NEIGHBOR_WEIGHT = 1, UP_NEIGHBOR_WEIGHT = 0.5, NEIGHBORS_CAP = 5;
/** The second candidate gathers at most this part of the first's points: the first wins clearly. */
const CLEAR_MARGIN = 0.5;
/** A start file is at the root or right below it (`src/main.ts`): deeper, an `app.ts` is any other piece. */
const START_DEPTH = 2;
/** The second gathers this part or more: they are almost tied, the margin is small. */
const SMALL_MARGIN = 0.8;

/**
 * The confidence of a recommendation, according to where its votes come from and how much it leads the second:
 * - `high`: it has direct votes (it serves endpoints the feature calls, or there are imports one way or the other:
 *   ENDPOINT_WEIGHT, USED_BY_WEIGHT, USES_WEIGHT), those votes alone beat everything the second gathers, and the second
 *   does not go beyond CLEAR_MARGIN of its points (or there is no second). It is the one that can be accepted in batch.
 * - `low`: it is voted only by folder neighbors (NEIGHBOR_WEIGHT or UP_NEIGHBOR_WEIGHT), who say where the
 *   file is and not what it does; or the second gathers SMALL_MARGIN of its points or more (almost a tie).
 * - `medium`: the rest, such as direct votes with a second that is not far behind, or direct ones that alone are not enough.
 *   Also when nobody of the feature uses it and it is only known that it uses the feature (`onlyUses`): a screen that shows
 *   the user's name uses the account, and is not the account's.
 */
export function confidenceOf(first: { direct: number; points: number; onlyUses?: boolean }, second: { points: number } | undefined): Confidence {
  const other = second?.points ?? 0;
  if (!first.direct || other >= SMALL_MARGIN * first.points) return "low";
  if (!first.onlyUses && first.direct > other && other <= CLEAR_MARGIN * first.points) return "high";
  return "medium";
}

/** The English text of a signal, the usual one for the MCP and the request for the agent. */
function reasonInEnglish(s: RecommendationSignal, feat: string): string {
  switch (s.type) {
    case "endpoints": return `serves ${howMany(s.count, "endpoint", "endpoints")} called by ${feat}`;
    case "used_by": return `used by ${howMany(s.count, "file", "files")} of ${feat}`;
    case "uses": return `imports ${howMany(s.count, "file", "files")} of ${feat}`;
    case "neighbors": return `${howMany(s.count, "folder neighbor belongs", "folder neighbors belong")} to ${feat}`;
    case "up": return `${howMany(s.count, "file", "files")} in ${s.folder}/ ${s.count === 1 ? "belongs" : "belong"} to ${feat}`;
  }
}

/**
 * To each file without an owner, the feature with the most hints. From strongest to weakest: it serves an endpoint that a
 * feature calls; files of a feature use it (`usersOf`); it imports files of a feature; its folder neighbors
 * (or those of the folder above) belong to a feature. If two or more features use it and none
 * gathers 60% of the uses, none is recommended: it is shared code. Each recommended one carries its confidence
 * (`confidenceOf`) and its reason in two forms: the English text and the signals, so the viewer says it in its language.
 */
/** A file that only gathers and re-exports others: `index.ts`, `__init__.py`, `mod.rs`, or any one with imports and nothing of its own. */
const BARREL_NAME = /^(index|__init__|mod|lib|public[-_]api|exports?)\.[^.]+$/i;
const CONFIG_NAME = /(\.config\.[^.]+$|^\.[\w-]+rc(\.[^.]+)?$|\.(json|ya?ml|toml|ini|cfg|properties)$)/i;
const START_NAME = /^(main|index|app|server|bootstrap|program|startup|manage|wsgi|asgi|application|cmd|cli)\.[^.]+$/i;

interface Usage {
  users: Map<string, Set<string>>;
  barrels: Set<string>;
}

/**
 * Who really uses each file. Importing a barrel says nothing about which of the files behind it is used (one that everybody
 * imports would make all of them everybody's, and one that nobody else imports, nobody's): there, what counts is who names or
 * calls what the file declares. A direct import counts by itself.
 */
function usersOf(ctx: Context): Usage {
  const structure = ctx.code!.structure, users = new Map<string, Set<string>>(), barrels = new Set<string>();
  const imported = new Set([...structure].flatMap(([k, e]) => e.imports.map((i) => `${k.slice(0, k.indexOf(":"))}:${i}`)));
  for (const [k, e] of structure) {
    if (e.symbols.length || e.invokes.length || e.references?.length || !e.imports.length) continue;
    if (BARREL_NAME.test(k.slice(Math.max(k.lastIndexOf("/"), k.indexOf(":")) + 1)) || imported.has(k)) barrels.add(k);
  }
  const add = (target: string, from: string) => {
    if (target !== from) (users.get(target) ?? users.set(target, new Set()).get(target)!).add(from);
  };
  for (const [k, e] of structure) {
    if (barrels.has(k)) continue;
    const repo = k.slice(0, k.indexOf(":"));
    for (const i of e.imports) add(`${repo}:${i}`, k);
    for (const i of e.invokes) add(`${repo}:${i.file}`, k);
    for (const i of e.references ?? []) add(`${repo}:${i.file}`, k);
  }
  return { users, barrels };
}

function recommend(ctx: Context, loose: Array<{ file: string; language: string; layer: string }>, featsOf: Map<string, string[]>, { users: usersByFile, barrels }: Usage): UnassignedFile[] {
  const ix = ctx.code!;
  const name = (id: string) => ctx.node.get(id)?.name ?? id;
  const foldersOf = (file: string) => {
    const out: string[] = [];
    for (let i = file.lastIndexOf("/"); i > file.indexOf(":"); i = file.lastIndexOf("/", i - 1)) out.push(file.slice(0, i));
    return out;
  };
  // Who uses whom, and which folders have some owned file inside.
  const byFolder = new Map<string, Map<string, number>>();
  const withOwner = new Set<string>();
  for (const [k, feats] of featsOf) {
    const cs = foldersOf(k);
    for (const c of cs) withOwner.add(c);
    if (cs[0]) {
      const m = byFolder.get(cs[0]) ?? byFolder.set(cs[0], new Map()).get(cs[0])!;
      for (const f of feats) m.set(f, (m.get(f) ?? 0) + 1);
    }
  }
  // Endpoints served in each file and which features call them (from their screens or their code).
  const endpointsOf = new Map<string, string[]>();
  for (const [k, eps] of ix.handler) {
    const a = k.slice(0, k.lastIndexOf("#"));
    endpointsOf.set(a, [...(endpointsOf.get(a) ?? []), ...eps]);
  }
  const call = new Map<string, Set<string>>();
  for (const f of ix.cards.values()) {
    for (const ep of [...f.uses.flatMap((u) => (u.endpoint ? [u.endpoint] : [])), ...f.screens.flatMap((x) => x.endpoints)]) (call.get(ep) ?? call.set(ep, new Set()).get(ep)!).add(f.id);
  }

  /** The features that use each shared file, and the ones whose recommendation nobody's use backs (it can turn out to be shared). */
  const sharedBy = new Map<string, Set<string>>(), weak = new Set<string>();
  const out = loose.map(({ file: file, language: language, layer: layer }): UnassignedFile => {
    const repo = file.slice(0, file.indexOf(":"));
    const count = new Map<string, { usedBy: number; uses: number; endpoints: number; neighbors: number; up: number; folder: string }>();
    const countOf = (id: string) => count.get(id) ?? count.set(id, { usedBy: 0, uses: 0, endpoints: 0, neighbors: 0, up: 0, folder: "" }).get(id)!;
    const everyone = [...(usersByFile.get(file) ?? [])].sort(cmp), isTest = (k: string) => IS_TEST.test(k.slice(k.indexOf(":") + 1));
    const using = everyone.filter((k) => !isTest(k)), tests = everyone.length - using.length;
    for (const k of using) for (const f of featsOf.get(k) ?? []) countOf(f).usedBy++;
    const base = file.slice(Math.max(file.lastIndexOf("/"), file.indexOf(":")) + 1), depth = file.split("/").length;
    const role: UnassignedRole | undefined = barrels.has(file) ? "barrel" : using.length ? undefined : CONFIG_NAME.test(base) ? "config" : START_NAME.test(base) && depth <= START_DEPTH ? "start" : "unused";
    for (const i of ix.structure.get(file)?.imports ?? []) for (const f of featsOf.get(`${repo}:${i}`) ?? []) countOf(f).uses++;
    for (const ep of new Set(endpointsOf.get(file) ?? [])) for (const f of call.get(ep) ?? []) countOf(f).endpoints++;
    const [own, up] = foldersOf(file);
    for (const [f, n] of byFolder.get(own ?? "") ?? []) Object.assign(countOf(f), { neighbors: n, folder: own });
    for (const [f, n] of byFolder.get(up ?? "") ?? []) Object.assign(countOf(f), { up: n, folder: countOf(f).folder || up });
    const short = (c: string) => c.slice(c.indexOf(":") + 1);
    const candidates = [...count.entries()]
      .map(([id, c]) => {
        const signals: RecommendationSignal[] = [
          ...(c.endpoints ? [{ type: "endpoints" as const, count: c.endpoints }] : []),
          ...(c.usedBy ? [{ type: "used_by" as const, count: c.usedBy }] : []),
          ...(c.uses ? [{ type: "uses" as const, count: c.uses }] : []),
          ...(c.neighbors ? [{ type: "neighbors" as const, count: c.neighbors }] : c.up ? [{ type: "up" as const, count: c.up, folder: short(up!) }] : []),
        ].slice(0, 2);
        return {
          id,
          onlyUses: !c.endpoints && !c.usedBy,
          direct: ENDPOINT_WEIGHT * c.endpoints + USED_BY_WEIGHT * c.usedBy + USES_WEIGHT * c.uses,
          points: ENDPOINT_WEIGHT * c.endpoints + USED_BY_WEIGHT * c.usedBy + USES_WEIGHT * c.uses + NEIGHBOR_WEIGHT * Math.min(c.neighbors, NEIGHBORS_CAP) + UP_NEIGHBOR_WEIGHT * Math.min(c.up, NEIGHBORS_CAP),
          reason: signals.map((s) => reasonInEnglish(s, name(id))).join("; "),
          signals: signals,
        };
      })
      .sort((a, b) => b.points - a.points || cmp(a.id, b.id));
    // What starts or configures the app belongs to no feature, whatever it imports or has next to it.
    const none = (role === "config" || (role === "start" && !reachesOut(ctx, file))) && !endpointsOf.has(file);
    const uses = [...count.values()].reduce((n, c) => n + c.usedBy, 0);
    const users = [...count.entries()].filter(([, c]) => c.usedBy);
    const shared = users.length >= 2 && Math.max(...users.map(([, c]) => c.usedBy)) < 0.6 * uses;
    const [first, ...rest] = candidates;
    if (shared) sharedBy.set(file, new Set(users.map(([id]) => id)));
    else if (!none && (!first || first.onlyUses || role === "barrel")) weak.add(file);
    return {
      file: file,
      language: language,
      layer: layer,
      ...(first && !shared && !none ? { recommended: { id: first.id, reason: first.reason, signals: first.signals, confidence: confidenceOf(first, rest[0]) } } : {}),
      others: (none ? [] : shared ? candidates : rest).filter((c) => !first || c.points >= 0.4 * first.points).slice(0, 2).map((c) => ({ id: c.id, reason: c.reason, signals: c.signals })),
      ...(shared ? { shared: { features: users.length } } : {}),
      freeFolder: !!own && !withOwner.has(own),
      ...(everyone.length ? { usedBy: { files: using, tests, features: users.map(([id, c]) => ({ id, files: c.usedBy })).sort((a, b) => b.files - a.files || cmp(a.id, b.id)) } } : {}),
      ...(role ? { role } : {}),
    };
  });
  // What only shared code uses is shared too, and so is what gathers it: until nothing changes.
  const byFile = new Map(out.map((x) => [x.file, x]));
  for (let changed = true; changed; ) {
    changed = false;
    for (const file of weak) {
      const x = byFile.get(file)!, repo = file.slice(0, file.indexOf(":"));
      const around = x.role === "barrel" ? ix.structure.get(file)!.imports.map((i) => `${repo}:${i}`).filter((i) => sharedBy.has(i)) : (x.usedBy?.files ?? []);
      if (!around.length || !around.every((i) => sharedBy.has(i))) continue;
      const feats = new Set(around.flatMap((i) => [...sharedBy.get(i)!]));
      sharedBy.set(file, feats);
      weak.delete(file);
      delete x.recommended;
      x.others = [];
      x.shared = { features: feats.size, through: true };
      changed = true;
    }
  }
  return out;
}

/** How the agent resolves an unresolved dynamic dispatch (in any language). */
export const HOW_TO_RESOLVE_DISPATCH =
  "Open the call: it goes through a parameter or variable typed with an interface, abstract class or callable that several classes implement (a generic use-case executor, a handler, a strategy, a command bus or mediator, a middleware). Find what each caller passes (constructor or DI injection with its concrete class, `new X()`, a direct import, a callback). Teach it with a project extractor (`flowbrain coverage --guide`): `dispatch: { by: \"0\" | \"0.field\" }` on the executor's invocation to each implementation and `binding: [{ by, to: [\"path#Class\"] }]` on each call to the executor. For a local variable resolved in one place, declare the target in `calls.yaml` (section `calls`). Never link the executor to every implementation.";

/** How the agent resolves each type of gap. Used by the CLI and MCP plan, and the one the viewer builds. */
export const HOW_TO_RESOLVE: Record<Signal, string> = {
  calls: "Open the file at the given line, identify which concrete method the call goes to and declare it in the brain's `calls.yaml`, section `calls`: `{ from: \"repo:path#Symbol\", line: N, toward: \"repo:path#Class.method\", origin: \"model\" }`. `flowbrain calls` lists the calls with their candidates. If it is a method of a library or of the language's runtime (there is no code of the project behind it), declare it in the section `libraries` instead: `{ from: \"repo:path#Symbol\", call: \"res.cookie\", library: \"express\", origin: \"model\" }`, with `call` exactly as the gap gives it.",
  http: "Open the file at the given line and rebuild the path by reading where the URL comes from. Declare it in `calls.yaml`, section `http`: `{ from: \"repo:path#Symbol\", line: N, method: \"GET\", path: \"/path/{id}\", origin: \"model\" }`. If the path was already read and nobody serves it, check with `flowbrain drift` whether the endpoint exists in another form or belongs to an unindexed service. If it goes to a service outside the project (a provider, another team's system), do not declare a path for it: say which service it is and what tells you so in your answer, and a person confirms it (`external:` in `flowbrain.yaml`, or «It is an external service» in the viewer).",
  data: "For a table without a page, create its page in the brain (use an existing table page as a model). For accesses without columns, the index cannot read how this code names the columns: follow `flowbrain coverage --guide` and write or adjust an extractor.",
  inputs: "Run `flowbrain flow \"METHOD /path\"` to see where the flow stops. It is almost always an unresolved call along the way: declare it in `calls.yaml` (section `calls`). If you followed it to its last line and it really ends there (it only clears a cookie, answers a fixed text, reads the session), nothing is missing: say so in `ends`, in the closing block, with the line that shows it. Do not use `ends` for an endpoint that is not implemented or that nobody uses: that one is for a person to decide.",
  contract: "The index could not read what the endpoint returns. Follow `flowbrain coverage --guide` to teach it to read this framework's response type with an extractor.",
  screens: "Run `flowbrain screen <path>` and look in the code for how the screen requests its data (a store, a hook, its own client). If it calls through a path the index does not follow, declare it in `calls.yaml` or teach it with an extractor (`flowbrain coverage --guide`). If the screen really does not call the back end, note it.",
  errors: "Open the file and find the calls that only happen when something fails (inside a catch/except/rescue block, an error callback, an `Err`/`Left` branch, a registered error handler). Mark them with a project extractor (`flowbrain coverage --guide`): the invocation with `\"on_failure\": true` (`invocations: [{ from, toward, line, on_failure: true }]`). They stop being flow steps and show as what the method does if it fails. If the file has no error path, note it and move on.",
  wrapper: "Open where the app registers its middleware, guards, interceptors, validation pipes and filters (the app setup, the router, the route itself, decorators or attributes of the handler and its class, a `plug`/`pipe_through`, a `before_action`). Declare them with a project extractor (`flowbrain coverage --guide`): `wraps: [{ name, role: \"guard\" | \"validation\" | \"log\" | \"error_handling\" | \"cors\" | \"parsing\" | \"limit\" | \"security\" | \"cache\" | \"transaction\" | \"middleware\", file, line, symbol?, method?, path? }]` (`path` with `*` at the end is a prefix; without `path`, every endpoint of the package). They show apart from the flow steps, in order, and `impact` on them reaches the endpoints they wrap. If these endpoints have nothing around them, note it and move on.",
  readIssues: "Open the import at the given line: if it goes to a file of the repo, check the `paths`/`baseUrl` of the tsconfig (of the package or of the root), the `name` and `exports`/`main` of the workspace package it names, or whether the file was moved or deleted. If it points to generated code (not committed), note it. Do not edit project code.",
  effects: "Open the call at the given line and read what the dependency does. If it sends something out of the process (mail, files, payments, messages, cache, an AI model, a third-party API), classify it with a project extractor (`flowbrain coverage --guide`): `effects: [{ file, line, category: \"mail\" | \"storage\" | \"payments\" | \"messaging\" | \"cache\" | \"ai\" | \"external_http\", service: \"SMTP\", dependency, call, env: [\"SMTP_HOST\"] }]`. If it is not an effect (a pure utility, logging, validation), remove it: `remove: [{ type: \"effect\", file, line }]`. Also add the effects the index missed (an SDK through a wrapper or a client injected by a container).",
};

/** Plan rules: they apply to any gap. */
export const PLAN_RULES = [
  "Edit only brain files (pages, `calls.yaml`, extractors). Never the project code.",
  "Before declaring anything, open the file at the given line. Do not declare anything you have not seen in the code.",
  "If you cannot determine a fact, don't make it up: note it as pending and move on to the next one.",
  "Check off each task when you finish it.",
];

/** What to run at the end, so the declarations enter the index and the new score is seen. */
export const PLAN_CLOSING = [
  "Reindex each brain you touched: `flowbrain brains apply <brain>`.",
  "Check the score: `flowbrain fidelity --max 99` (with `--brain <brain>` if there are several) lists what is still below 100.",
  "Report what reached 100, what didn't and why.",
];

export interface PlanOptions {
  /** Only these types of gap (default, all). */
  signals?: readonly Signal[];
  /** How many files go into the plan, from lowest to highest score (default 40). */
  limit?: number;
  /** Paragraphs that go after the goal (a round of a viewer batch says which brain it is for and which one it is). */
  context?: readonly string[];
}

/** What the plan reads of each file: its id, its score and its gaps (what the viewer sends is enough). */
export interface PlanFile {
  file: string;
  score: number;
  tasks: ReadonlyArray<Pick<Task, "signal" | "what" | "lines">>;
}

/**
 * Plan to hand to a model: the files that do not reach 100, what each one lacks with its line, and how
 * each type of gap is resolved. It is text: the model that receives it has the code and the MCP to do the rest. Used by
 * `flowbrain fidelity --plan`, the MCP and each round of a "fidelity" batch in the viewer (dec. 231).
 */
export function fidelityPlan(files: readonly PlanFile[], options: PlanOptions = {}): string {
  const wants = new Set<Signal>(options.signals?.length ? options.signals : SIGNALS);
  const limit = options.limit ?? 40;
  const withTasks = files
    .map((a) => ({ to: a, tasks: a.tasks.filter((t) => wants.has(t.signal)) }))
    .filter((x) => x.tasks.length)
    .sort((x, y) => x.to.score - y.to.score || cmp(x.to.file, y.to.file));
  if (!withTasks.length) return "# Fidelity plan\n\nNothing to do: no file in the selection has gaps of that kind.\n";
  const chosen = withTasks.slice(0, limit);
  const used = SIGNALS.filter((s) => chosen.some((x) => x.tasks.some((t) => t.signal === s)));
  const out = [
    "# Fidelity plan",
    "",
    `Goal: bring the fidelity score of ${howMany(chosen.length, "file", "files")} in the FlowBrain index to 100 (today they average ${average(chosen.map((x) => x.to))}). The score measures how much of what is in each file ended up linked in the graph.`,
    ...(withTasks.length > chosen.length ? ["", `This plan includes the ${chosen.length} lowest-scoring files; ${withTasks.length - chosen.length} more are left for another batch.`] : []),
    ...(options.context ?? []).flatMap((c) => ["", c]),
    "",
    "## Rules",
    "",
    ...PLAN_RULES.map((r) => `- ${r}`),
    "",
    "## How to resolve each thing",
    "",
    ...used.map((s) => `- **${s}**: ${HOW_TO_RESOLVE[s]}`),
    "",
    "## Files",
    ...chosen.flatMap(({ to: a, tasks: tasks }) => [
      "",
      `### ${a.file} (${a.score}/100)`,
      ...tasks.map((t) => `- [ ] ${t.signal}: ${t.what}${t.lines.length ? ` (${lines(t.lines)})` : ""}.`),
    ]),
    "",
    "## When done",
    "",
    ...PLAN_CLOSING.map((c, i) => `${i + 1}. ${c}`),
    "",
  ];
  return out.join("\n");
}

const SEGMENTS: Array<[string, number, number]> = [["0-19", 0, 19], ["20-39", 20, 39], ["40-59", 40, 59], ["60-79", 60, 79], ["80-99", 80, 99], ["100", 100, 100]];
const average = (xs: ReadonlyArray<{ score: number }>) => (xs.length ? round(xs.reduce((a, x) => a + x.score, 0) / xs.length) : null);

function group(xs: FileFidelity[], keys: (x: FileFidelity) => string[]) {
  const m = new Map<string, FileFidelity[]>();
  for (const x of xs) for (const k of keys(x)) (m.get(k) ?? m.set(k, []).get(k)!).push(x);
  return [...m.entries()].map(([id, v]) => ({ id, files: v.length, score: average(v)! })).sort((a, b) => a.score - b.score || cmp(a.id, b.id));
}

/**
 * Fidelity report of a brain: the overall score, how the files are distributed, which signal fails most, the score
 * by feature, layer and language, and the files with the lowest score with what they lack. The filters trim the
 * list of files; the summary on top is always that of the whole brain.
 */
/** How many calls between methods of the index come from each origin (`parser`, `profile`, `extractor`). */
function callsOrigin(ctx: Context): Record<string, number> {
  const out: Record<string, number> = { parser: 0, profile: 0, extractor: 0 };
  for (const e of ctx.code?.structure.values() ?? []) for (const i of e.invokes) out[i.profile ? "profile" : i.extractor ? "extractor" : "parser"]!++;
  return out;
}

export function fidelity(ctx: Context, params: FidelityParams = {}) {
  const p: FidelityParams = params.signal && LEGACY_SIGNALS[params.signal] ? { ...params, signal: LEGACY_SIGNALS[params.signal]! } : params;
  const { files: files, uncertain: uncertain, unassigned: loose } = filesFidelity(ctx, { ...(p.cross ? { cross: p.cross } : {}), ...(p.answered ? { answered: p.answered } : {}) });

  // What each gap's method is used for, for the files shown: who calls it and which endpoints and screens get there.
  const uses = new Map<string, UsedBy>();
  const use = (file: string, x: GapPlace) => {
    if (!x.symbol) return {};
    const k = `${file}#${x.symbol}`;
    return { usedBy: uses.get(k) ?? uses.set(k, usedBySymbol(ctx, k)).get(k)! };
  };
  if (p.file) {
    const q = p.file.replace(/#.*$/, "");
    const hits = files.filter((a) => a.file === q || a.file.endsWith(`:${q}`) || a.file.endsWith(`/${q}`));
    if (hits.length === 1) return {
      tool: "fidelity", ...hits[0]!,
      tasks: hits[0]!.tasks.map((t) => ({ ...t, places: t.places.map((x) => ({ ...x, ...use(hits[0]!.file, x) })) })),
      ...(hits[0]!.external ? { external: hits[0]!.external.map((x) => ({ ...x, ...use(hits[0]!.file, x) })) } : {}),
      ...(hits[0]!.library ? { library: hits[0]!.library.map((x) => ({ ...x, ...use(hits[0]!.file, x) })) } : {}),
      whatItMeasures: Object.fromEntries(Object.keys(hits[0]!.signals).map((s) => [s, WHAT_IT_MEASURES[s as Signal]])) };
    const inc = uncertain.filter((a) => a.file === q || a.file.endsWith(`:${q}`) || a.file.endsWith(`/${q}`));
    if (inc.length === 1) return { tool: "fidelity", file: inc[0]!.file, score: null, uncertain: true, reason: `uncertain fidelity: ${WHY_UNCERTAIN[inc[0]!.reason]}`, ...(inc[0]!.features.length ? { features: inc[0]!.features } : {}) };
    throw new QueryError(hits.length ? "invalid_parameter" : "unknown_node", hits.length ? `several files match ${p.file}: ${hits.slice(0, 6).map((a) => a.file).join(", ")}` : `no indexed file matches ${p.file}`);
  }

  if (p.uncertain) {
    const limit = p.limit ?? 30;
    const r = {
      tool: "fidelity",
      uncertain: uncertain.length,
      measured: files.length,
      byReason: {
        no_relations: { files: uncertain.filter((a) => a.reason === "no_relations").length, what: WHY_UNCERTAIN.no_relations },
        none: { files: uncertain.filter((a) => a.reason === "none").length, what: WHY_UNCERTAIN.none },
      },
      list: uncertain.slice(0, limit).map((a) => ({ file: a.file, reason: a.reason, ...(a.features.length ? { features: a.features } : {}) })),
      ...(uncertain.length > limit ? { omittedList: uncertain.length - limit } : {}),
      notices: ["if an uncertain file has code the index should have read, teach it with an extractor: `flowbrain coverage --guide`"],
    };
    return adjustList(r, "list", p.budget_tokens);
  }

  const min = p.min ?? 0, max = p.max ?? 100;
  if (min < 0 || max > 100 || min > max) throw new QueryError("invalid_parameter", "the score range goes from 0 to 100, with min ≤ max");
  if (p.signal && !(SIGNALS as readonly string[]).includes(p.signal)) throw new QueryError("invalid_parameter", `unknown signal: ${p.signal}. Available: ${SIGNALS.join(", ")}`);
  let feat: string | null = null;
  if (p.feature && normalize(p.feature) !== "none") {
    const q = normalize(p.feature);
    const ids = [...ctx.code!.cards.keys()].filter((id) => normalize(id) === q || normalize(id) === `feat-${q}` || normalize(ctx.node.get(id)?.name ?? "") === q);
    if (ids.length !== 1) throw new QueryError("unknown_node", `could not resolve the feature: ${p.feature}`);
    feat = ids[0]!;
  }
  const type = p.type ? normalize(p.type.replace(/^\./, "")) : null;
  const filtered = files
    .filter((a) => a.score >= min && a.score <= max)
    .filter((a) => !p.feature || (feat ? a.features.includes(feat) : !!a.unassigned))
    .filter((a) => !type || normalize(a.language) === type || EXT.exec(a.file)?.[1]?.toLowerCase() === type)
    .filter((a) => {
      const v = p.signal ? a.signals[p.signal as Signal] : undefined;
      return !p.signal || (!!v && v.ok < v.total);
    })
    .sort((a, b) => a.score - b.score || b.gaps.length - a.gaps.length || cmp(a.file, b.file));

  if (p.plan) return { tool: "fidelity", files: filtered.filter((a) => a.tasks.length).length, plan: fidelityPlan(filtered, { ...(p.signal ? { signals: [p.signal as Signal] } : {}), ...(p.limit ? { limit: p.limit } : {}) }) };

  const bySignal = Object.fromEntries(
    SIGNALS.flatMap((s) => {
      let ok = 0, total = 0, withMissing = 0;
      for (const a of files) {
        const v = a.signals[s];
        if (!v) continue;
        ok += v.ok;
        total += v.total;
        if (v.ok < v.total) withMissing++;
      }
      return total ? [[s, { ok, total, pct: round((100 * ok) / total), filesWithGaps: withMissing, measures: WHAT_IT_MEASURES[s] }]] : [];
    }),
  );
  const byOriginTotal: Record<string, number> = {};
  for (const a of files) for (const [o, n] of Object.entries(a.byOrigin)) byOriginTotal[o] = (byOriginTotal[o] ?? 0) + n;
  const limit = p.limit ?? 30;
  const hasFilter = min > 0 || max < 100 || !!p.feature || !!type || !!p.signal;
  const withoutLayer = files.filter((a) => a.layer === NO_LAYER).length + uncertain.filter((a) => a.layer === NO_LAYER).length;
  const r = {
    tool: "fidelity",
    score: average(files),
    // Two axes that do not hide each other (dec. 298): how much was read and connected, and how sure what is asserted is.
    coverage: average(files),
    confidence: originConfidence(byOriginTotal),
    byOrigin: Object.fromEntries(Object.entries(byOriginTotal).sort((a, b) => b[1] - a[1]).map(([o, n]) => [o, { relations: n, weight: CONFIDENCE_BY_ORIGIN[o] ?? 0.5, what: ORIGIN_MEANING[o] ?? o }])),
    // No layer: neither the project nor the naming convention says which layer it is; it is counted in plain sight (dec. 280).
    files: { measured: files.length, uncertain: uncertain.length, full: files.filter((a) => a.score === 100).length, unassigned: loose.length, noLayer: withoutLayer },
    distribution: Object.fromEntries(SEGMENTS.map(([k, a, b]) => [k, files.filter((x) => x.score >= a && x.score <= b).length])),
    bySignal: bySignal,
    // Calls that leave the project: a person said where to, so they are not gaps (dec. 374).
    ...(files.some((a) => a.external) ? { externalServices: files.flatMap((a) => (a.external ?? []).map(({ line, ...x }) => ({ ev: `${a.file}#L${line}`, ...x }))) } : {}),
    ...(files.some((a) => a.library) ? { libraryCalls: files.flatMap((a) => (a.library ?? []).map(({ line, ...x }) => ({ ev: `${a.file}#L${line}`, ...x }))) } : {}),
    // What a person left out of the analysis: it is no gap, do not try to close it (dec. 409).
    ...(files.some((a) => a.excluded) ? { excluded: files.flatMap((a) => (a.excluded ?? []).map((x) => ({ file: a.file, ...x }))) } : {}),
    byFeature: group(files, (a) => (a.features.length ? a.features : ["none"])),
    byLayer: group(files, (a) => [a.layer]),
    byLanguage: group(files, (a) => [a.language]),
    ...(hasFilter ? { filter: { match: filtered.length, score: average(filtered) } } : {}),
    list: filtered.slice(0, limit).map((a) => ({
      file: a.file, score: a.score, confidence: a.confidence, ...(a.features.length ? { features: a.features } : {}), gaps: a.gaps,
      // Where each gap is: the line and its method, what is called there, and the table, endpoint or screen it is about (dec. 372).
      ...(a.tasks.some((t) => t.places.length) ? { where: a.tasks.filter((t) => t.places.length).map((t) => ({ signal: t.signal, kind: t.kind, places: t.places.map((x) => ({ ...x, ...use(a.file, x) })) })) } : {}),
    })),
    ...(filtered.length > limit ? { omittedList: filtered.length - limit } : {}),
    notices: [
      ...(uncertain.length ? [`${uncertain.length} files with uncertain fidelity: the index found no relation to measure in them. They have no score and do not enter the average. \`inciertos: true\` lists them`] : []),
      ...(withoutLayer ? [`${withoutLayer} files have no architecture layer (\`no_layer\` in \`byLayer\`): neither the project nor the naming convention says whether they are a controller, a service, a repository…; they are shown as they are, not forced into one`] : []),
      ...(loose.length ? [`${loose.length} files belong to no feature or library. They do not lower the score: \`unassigned\` lists them by folder with the recommended feature`] : []),
      "an HTTP call with a path not linked to an endpoint of this brain counts as understood: it may go to another brain (see `connections`)",
      "`coverage` (= `score`) says how much of what the code does was read and linked; `confidence` says how sure what is linked is, by where each relation comes from (`byOrigin`). One does not hide the other: check both",
      ...profileNotices(ctx.profiles ?? []),
    ],
    // Where the calls between methods come from: a parser read it, a profile rule joined it or an extractor declared it.
    callsOrigin: callsOrigin(ctx),
  };
  return adjustList(r, ["list", "byFeature", "byLanguage"], p.budget_tokens);
}

export interface UnassignedParams {
  /** Only the files of this folder or those inside it (`repo:path` or `path`). */
  folder?: string;
  /** Only those that have this feature recommended (id, suffix or name); `none` for those with no hint. */
  feature?: string;
  /** How many folders to list, from the one with the most files to the one with the fewest (default 30). */
  limit?: number;
  budget_tokens?: number | null;
}

/** Where the "Not product" marks live (`NOT_PRODUCT_FILE`), said for the model. */
const NOT_PRODUCT_FILE_TEXT = "the brain's not-product.yaml";

export const HOW_TO_ASSIGN =
  "To assign: add `repo:path` (the file, or the folder if `freeFolder`) to the `code` list in the frontmatter of the feature page and compile. The recommendation is a hint: open the file before deciding. `shared` (shared) code does not go to a feature: it goes to the `code` of a `lib` page (common code) or stays unassigned. If no feature covers it, propose a new one with `flowbrain feature --guide`. `role`: `barrel` only re-exports others (it goes where they go); `unused` means the index sees nobody using it: search for its names before saying it is left over (a call outside any function or a dynamic import may not be seen), and report it, do not delete it; `config` and `start` are named like configuration or start-up but were not recognized as such (no known tool reads it, or it also reads data or calls a service): open the file to decide. What was recognized comes in `architecture`: it is no part of the product and needs no feature. If it is not product code (tests, configuration, scripts, generated), add it to the `not_product` list of the brain's `not-product.yaml` (`entry: repo:path`, `reason: test | config | script | generated | other`) so it stops being listed; if a file of `architecture` is product, assign it to its feature like any other.";

const byReader = (xs: ArchitectureFile[]) => {
  const out: Record<string, string[]> = {};
  for (const x of xs) (out[x.role === "start" ? "start-up" : x.by] ??= []).push(x.file);
  return out;
};

/**
 * Files that belong to no feature or library, grouped by folder, with the feature recommended
 * for each group and why. It is the work list to complete the feature catalog.
 */
export function unassigned(ctx: Context, p: UnassignedParams = {}) {
  const { unassigned: all, notProduct: notProduct, architecture } = filesFidelity(ctx);
  const ignored = notProduct.reduce((n, m) => n + m.files, 0);
  if (!ctx.code!.cards.size) return { tool: "unassigned", total: 0, folders: [], notices: ["the brain has no features: there is nothing to assign to. First run `flowbrain feature --guide`"] };
  const q = p.folder?.replace(/\/+$/, "");
  let feat: string | null = null;
  const withoutHint = !!p.feature && normalize(p.feature) === "none";
  if (p.feature && !withoutHint) {
    const n = normalize(p.feature);
    const ids = [...ctx.code!.cards.keys()].filter((id) => normalize(id) === n || normalize(id) === `feat-${n}` || normalize(ctx.node.get(id)?.name ?? "") === n);
    if (ids.length !== 1) throw new QueryError("unknown_node", `could not resolve the feature: ${p.feature}`);
    feat = ids[0]!;
  }
  const folderOf = (a: string) => (a.lastIndexOf("/") > a.indexOf(":") ? a.slice(0, a.lastIndexOf("/")) : a.slice(0, a.indexOf(":") + 1));
  const filtered = all
    .filter((a) => !q || folderOf(a.file) === q || folderOf(a.file).startsWith(`${q}/`) || folderOf(a.file).endsWith(`:${q}`) || a.file.includes(`:${q}/`))
    .filter((a) => (withoutHint ? !a.recommended : !feat || a.recommended?.id === feat));
  const groups = new Map<string, UnassignedFile[]>();
  for (const a of filtered) (groups.get(folderOf(a.file)) ?? groups.set(folderOf(a.file), []).get(folderOf(a.file))!).push(a);
  const folders = [...groups.entries()]
    .map(([folder, xs]) => {
      // The folder's recommended one: the one most of its files have recommended.
      const votes = new Map<string, number>();
      for (const x of xs) if (x.recommended) votes.set(x.recommended.id, (votes.get(x.recommended.id) ?? 0) + 1);
      const [id, n] = [...votes.entries()].sort((a, b) => b[1] - a[1] || cmp(a[0], b[0]))[0] ?? [];
      return {
        folder: folder,
        files: xs.length,
        // Only if more than half of its files recommend it: with fewer, the folder does not belong to just one.
        ...(id && 2 * n! > xs.length ? { recommended: { id, name: ctx.node.get(id)?.name ?? id, files: n! } } : {}),
        freeFolder: xs[0]!.freeFolder,
        ...(xs.some((x) => x.shared) ? { shared: xs.filter((x) => x.shared).length } : {}),
        list: xs.slice(0, 8).map((x) => ({ file: x.file, ...(x.recommended ? { recommended: x.recommended.id, reason: x.recommended.reason, confidence: x.recommended.confidence } : {}), ...(x.others.length ? { others: x.others.map((o) => o.id) } : {}), ...(x.shared ? { shared: x.shared.through ? `reaches ${x.shared.features} features through other shared code` : `used by ${x.shared.features} features` } : {}), ...(x.usedBy?.files.length ? { usedByFiles: x.usedBy.files.length } : {}), ...(x.role ? { role: x.role } : {}) })),
        ...(xs.length > 8 ? { moreFiles: xs.length - 8 } : {}),
      };
    })
    .sort((a, b) => b.files - a.files || cmp(a.folder, b.folder));
  const limit = p.limit ?? 30;
  const r = {
    tool: "unassigned",
    total: all.length,
    withRecommendation: all.filter((a) => a.recommended).length,
    shared: all.filter((a) => a.shared).length,
    noHint: all.filter((a) => !a.recommended && !a.shared).length,
    // What each one is, when the code says so: `unused` may be left over; `config` and `start` are not product.
    ...(all.some((a) => a.role) ? { byRole: Object.fromEntries((["unused", "start", "config", "barrel"] as const).map((k) => [k, all.filter((a) => a.role === k).length])) } : {}),
    ...(q || p.feature ? { filter: { match: filtered.length } } : {}),
    folders: folders.slice(0, limit),
    ...(folders.length > limit ? { omittedFolders: folders.length - limit } : {}),
    // What is marked as not product (`not-product.yaml`): it is not listed, but how much it is is stated and it can be undone.
    ignored: ignored,
    ...(notProduct.length ? { notProduct: notProduct.map((m) => ({ entry: m.entry, reason: m.reason, files: m.files })) } : {}),
    // Configuration and start-up, recognized by themselves: by who reads each one.
    ...(architecture.length ? { architecture: { files: architecture.length, by: byReader(architecture) } } : {}),
    notices: [
      ...(architecture.length ? [`${howMany(architecture.length, "file is", "files are")} not listed because ${architecture.length === 1 ? "it is" : "they are"} configuration or start-up, not product: see \`architecture\``] : []),
      ...(all.length ? [HOW_TO_ASSIGN] : [ignored || architecture.length ? "every other file in the index belongs to some feature or library" : "every file in the index belongs to some feature or library"]),
      ...(notProduct.length ? [`${ignored} ${ignored === 1 ? "file is" : "files are"} not listed because ${notProduct.length === 1 ? "an entry" : `${notProduct.length} entries`} of ${NOT_PRODUCT_FILE_TEXT} ${notProduct.length === 1 ? "marks it" : "mark them"} as not product code (tests, configuration, scripts, generated); see \`notProduct\`. To list them again, remove the entry (or use «Undo» in the viewer)`] : []),
    ],
  };
  return adjustList(r, "folders", p.budget_tokens);
}

/** Nothing on the way of an endpoint was left unknown: no call without a target, no notice in any step, no cut. */
function followedWhole(ix: NonNullable<Context["code"]>, w: Walk): boolean {
  const unknown = (s: Step) => (ix.structure.get(s.evidence.replace(/#L\d+$/, ""))?.unresolved ?? []).some((u) => u.from === s.symbol);
  return w.steps.length > 0 && !w.truncated && !w.steps.some((s) => s.notice || unknown(s));
}

/**
 * The endpoint of a file that the index followed whole and that reaches nothing: no method to be written, no call without a target on the way, no notice in
 * any step. `ref`: its id or `POST /path`. `null` if it is another file's, if it reaches something or if part of it is unknown.
 */
export function endpointThatEnds(ctx: Context, file: string, ref: string): string | null {
  const ix = ctx.code;
  if (!ix) return null;
  const wanted = ref.trim().toUpperCase();
  for (const [k, eps] of ix.handler) {
    if (k.slice(0, k.lastIndexOf("#")) !== file) continue;
    for (const ep of eps) {
      const n = ctx.node.get(ep);
      if (ep !== ref && `${String(n?.attributes["method"])} ${String(n?.attributes["path"])}`.toUpperCase() !== wanted) continue;
      const w = ix.walker.fromEndpoint(ep);
      return !w.steps.some((s) => s.touches.length || (s.unfinished && !s.onlyOnFailure)) && followedWhole(ix, w) ? ep : null;
    }
  }
  return null;
}
