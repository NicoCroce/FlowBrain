import { BASE_CSS } from "./base-css.js";
import { STABLE_ASKS, vocabulary, architecture, cyclesOf, layerOf, type Context, unspecified, type Contract, extractorNotice, type BriefExtractorReport, DRIFT_CLOSING, PLAN_CLOSING, HOW_TO_RESOLVE, HOW_TO_RESOLVE_DRIFT, TESTS_GUIDE, DRIFT_RULES, graphDependencies, PLAN_RULES, type UncertainFile, type ViewerCalls, type ViewerCode, type ArchitectureFile, type UnassignedFile, type IgnoredUnassigned, type RecommendationSignal, type Card, type FileFidelity, type Graph } from "@flowbrain/core";
import { DRAFTS_JS } from "./viewer-drafts.js";
import { BLOCKS_JS } from "./viewer-blocks.js";
import { CHANGES_TEXTS_JS } from "./viewer-changes-texts.js";
import { CHANGES_JS } from "./viewer-changes.js";
import { CHANGES_MAP_JS } from "./viewer-changes-map.js";
import { CHANGES_CSS } from "./viewer-changes-css.js";
import { CONTRACTS_CSS, CONTRACTS_JS } from "./viewer-contracts.js";
import { SCHEMA_CSS, SCHEMA_JS } from "./viewer-schema.js";
import { SPECS_JS } from "./viewer-specs.js";
import { FIDELITY_CSS, FIDELITY_JS } from "./viewer-fidelity.js";
import { FILTERS_JS } from "./viewer-filters.js";
import { REQUEST_JS } from "./viewer-request.js";
import { SPOTLIGHT_CSS, SPOTLIGHT_JS } from "./viewer-spotlight.js";
import { graphMap3d } from "./map3d.js";
import { GRAPH3D_JS } from "./viewer-3d.js";
import { MAP_JS } from "./viewer-map.js";
import { SCREENS_JS } from "./viewer-screens.js";
import { PRODUCT_JS } from "./viewer-product.js";
import { UNASSIGNED_JS } from "./viewer-unassigned.js";
import { ARCHITECTURE_JS } from "./viewer-architecture.js";
import { attr, bilingual, LOCALE_JS, LOCALE_SWITCH } from "./locale.js";
import { CASE_CSS, CASE_JS } from "./viewer-case.js";
import { PIECES_CSS, PIECES_JS } from "./viewer-pieces.js";
import { BACK_CSS, BACK_HTML, BACK_JS } from "./viewer-back.js";
import { NEURON_CSS, NEURON_JS } from "./viewer-neuron.js";
import { PATH_CSS, PATH_JS } from "./viewer-path.js";
import { ELSEWHERE_CSS, ELSEWHERE_HTML, ELSEWHERE_JS } from "./viewer-elsewhere.js";
import { STALE_CSS, STALE_HTML, STALE_JS } from "./viewer-stale.js";
import { MENU_HTML, MENU_OPENER, SHELL_CSS, SHELL_JS } from "./viewer-shell.js";

/**
 * Static viewer (`_build/viewer.html`): a single HTML with the graph embedded, no server or network. Views:
 * features, 3D map of the whole graph (`viewer-3d.ts`), impact and fidelity (`viewer-fidelity.ts`).
 * Deterministic: it depends only on the graph and the features.
 */

/** Types visible on opening the 3D map (dec. 388): what the product does and who it talks to; the rest is switched on by hand. */
const TYPES_INITIAL = ["feat", "screen", "endpoint", "svc", "ext"];

const safeInScript = (s: string) => s.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
/**
 * JSON inside a `<script>`: every `<` as `\u003c`, which JSON.parse and JS read back as `<`. `safeInScript`'s `<\!--` is
 * valid JS but not JSON (`\!` is not a JSON escape): a page with an HTML comment broke the whole viewer.
 */
export const jsonInScript = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");

/** A brain's fidelity as the engine computes it (`filesFidelity`). */
export interface ViewerFidelity {
  files: FileFidelity[];
  /** Files with no relation to measure: they have no score. */
  uncertain: UncertainFile[];
  /** Files with no feature or library, with the recommended one. Absent in whoever builds the fidelity by hand. */
  unassigned?: UnassignedFile[];
  /** Configuration and start-up, which no feature needs to own, with who reads each one. */
  architecture?: ArchitectureFile[];
  /** The "Not product" marks with how many files each covers. */
  notProduct?: IgnoredUnassigned[];
  /** Cycles, layers, rules and most used files (`architecture`, dec. 398). */
  structure?: ViewerStructure;
  /** What the last indexing left about each project extractor (`readExtractorReports`). */
  extractors?: BriefExtractorReport[];
}

/**
 * The extractors that need a look, in short format. n: repo/name, k: what happened, e: the cause, v: 1 if its last good output
 * is in use, now and before: how much it returned.
 */
export function viewerExtractors(xs: BriefExtractorReport[] | undefined) {
  return (xs ?? []).filter((x) => extractorNotice(x) !== null).map((x) => ({
    n: `${x.repo}/${x.extractor}`, k: x.blocked ?? (x.error ? "failed" : "drop"), ...(x.error ? { e: x.error } : {}), ...(x.previous ? { v: 1 } : {}),
    now: Object.values(x.accepted).reduce((a, b) => a + b, 0), before: x.before ?? 0,
  }));
}

/**
 * How the code holds together, in short format, computed from the brain's context. rules: f, t: from and not, a: apart, i: allowed through an index, w: why, n: files it
 * applies to, fi: which ones, as positions in fs ([file, the line where its last import of the project ends, 0 if it has none]), v: breaks, s: how the engine words it; v: breaks (r: rule, t: only types, th: through which index, l: layers); an import is [file, line (0: not known), file it imports]; cy: cycles (k: cycle, index or
 * types, ban: the project forbids it, ok: the project accepts it, y: why, if a person accepted this one, nk: it may be of types only, the index does not say); l: [from, to, imports]; sg: against the usual direction (a: how many, ty: of types only, o: the other way round); ce: most used files (u: used by, r: reaches,
 * p: features, i: only passes on); pr: rules nobody wrote and the code keeps (as in rules; x: except, cy: no cycles, m: modules, o: imports that show it); dis: proposals discarded; un: files whose layer nobody
 * decided; co: concepts (n: name, m: what it means, al: other names, p: nobody confirmed it); vo: how features, folders and tables are called; st: what a stable project asks; bl: the baseline (date, solved since), w in v and cy: it was not there that day; none: files without a layer; blind: files whose imports are not read, by extension.
 */
export function viewerStructure(ctx: Context) {
  const a = architecture(ctx, { ruleFiles: true }), at = (ev: string) => ev.replace(/#L\d+$/, "");
  const pair = (e: { ev: string; to: string }): [string, number, string] => [at(e.ev), Number(/#L(\d+)$/.exec(e.ev)?.[1] ?? 0), e.to];
  const layersOf = (...files: string[]) => [...new Set(files.map((f) => layerOf(at(f))))];
  const said = (repo: string) => cyclesOf({ noCycles: a.noCycles ?? [], ...(a.okCycles ? { okCycles: a.okCycles } : {}) }, repo);
  const accepted = (c: (typeof a.cycles)[number]) => c.accepted !== undefined || !c.onlyTypes && (said(c.repo) === "all" || (said(c.repo) === "index" && !!c.onlyThrough));
  // A file can be under many rules: each one is written once.
  const seen = new Map<string, number>(), files: Array<[string, number]> = [];
  const place = (f: string) => {
    if (!seen.has(f)) seen.set(f, files.push([f, Math.max(0, ...(ctx.code?.structure.get(f)?.imported ?? []).map((x) => x.line))]) - 1);
    return seen.get(f)!;
  };
  return {
    rules: a.rules.map((r) => ({ fi: (r.speaksOf ?? []).map(place), ...(r.apart ? { a: r.apart } : { f: r.from, t: r.not }), ...(r.index ? { i: 1 } : {}), n: r.files, v: r.violations, s: r.says, ...(r.why ? { w: r.why } : {}) })),
    fs: files,
    bad: ctx.architectureRules?.malformed ?? [],
    ...(a.noCycles ? { ban: 1 } : {}),
    ...(a.okCycles ? { ok: a.okCycles.map((x) => ({ r: x.repo, o: x.only === "all" ? "allow" : "allow-index" })) } : {}),
    v: a.violations.map((v) => ({ r: v.rule, e: pair(v), l: [layerOf(at(v.ev)), layerOf(v.to)], ...(v.types ? { t: 1 } : {}), ...(v.through ? { th: v.through } : {}), ...(v.accepted !== undefined ? { y: v.accepted } : {}), ...(v.new ? { w: 1 } : {}) })),
    cy: a.cycles.map((c) => ({
      k: c.onlyTypes ? "types" : c.onlyThrough ? "index" : "cycle", f: c.files, l: layersOf(...c.files), ex: c.example.map(pair), cut: c.cut.map(pair),
      ...(c.onlyThrough ? { th: c.onlyThrough } : {}), ...(c.kindUnknown ? { nk: 1 } : {}), ...(!c.onlyTypes && said(c.repo) === "forbid" ? { ban: 1 } : {}), ...(accepted(c) ? { ok: 1 } : {}), ...(c.accepted !== undefined ? { y: c.accepted } : {}), ...(c.new ? { w: 1 } : {}),
    })),
    l: a.layers.map((x) => [x.from, x.to, x.imports] as [string, string, number]),
    sg: a.suggested.map((x) => ({ f: x.from, n: x.not, a: x.against, ty: a.layers.find((l) => l.from === x.from && l.to === x.not)?.types ?? 0, o: x.otherWay, ev: x.ev.map(pair), ...(x.ev.every((e) => e.accepted !== undefined) ? { y: x.ev[0]!.accepted! } : {}) })),
    ce: a.central.map((x) => ({ f: x.file, l: x.layer, u: x.usedBy, r: x.reaches, p: x.features, ...(x.passesOn ? { i: 1 } : {}) })),
    pr: a.proposed.map((x) => ({
      s: x.says, n: x.shows.files, o: x.shows.others ?? 0, ...(x.shows.modules ? { m: x.shows.modules } : {}),
      ...("cycles" in x ? { cy: 1 } : { p: x.repo, ...(x.apart ? { a: x.apart } : { f: x.from, t: x.not }), ...(x.index ? { i: 1 } : {}), ...(x.except ? { x: x.except } : {}) }),
    })),
    dis: ctx.architectureRules?.discarded ?? [],
    un: a.undecidedLayer ?? [],
    co: (a.concepts ?? []).map((x) => ({ n: x.name, m: x.means, ...(x.also ? { al: x.also } : {}), ...(x.proposed ? { p: 1 } : {}) })),
    vo: vocabulary(ctx),
    ...(a.baseline ? { bl: a.baseline } : {}),
    st: { ...STABLE_ASKS, ...ctx.architectureRules?.stable },
    repos: ctx.graph.nodes.filter((n) => n.type === "repo").length,
    none: a.summary.withoutLayer,
    blind: a.unreadImports ?? {},
    ...(a.notices.some((n) => n.startsWith("Java, Kotlin")) ? { same: 1 } : {}),
    ...(a.notices.some((n) => n.startsWith("indexed by an older")) ? { old: 1 } : {}),
  };
}
export type ViewerStructure = ReturnType<typeof viewerStructure>;

/** The "Not product" marks in short format: e: entry, m: reason, n: ownerless files it covers today. */
export function viewerNotProduct(f: ViewerFidelity | undefined) {
  if (!f?.unassigned) return null;
  return (f.notProduct ?? []).map((x) => ({ e: x.entry, m: x.reason, n: x.files }));
}

/** The architecture in short format: to: file, r: `config` or `start`, b: who reads it. */
export function viewerArchitecture(f: ViewerFidelity | undefined) {
  if (!f?.unassigned) return null;
  return (f.architecture ?? []).map((x) => ({ to: x.file, r: x.role, b: x.by }));
}

/**
 * The unassigned files in short format: a: file, l: language, k: layer, g: recommended [id, reason in English,
 * confidence, signals], o: others [id, reason, signals], m: features that share it (mt: only through
 * other shared code), cl: free folder, w: the files that use it, wf: how many of each feature [id, files], wt: tests that use it, r: what it is (its role), p: 1 if a person put it back in the list. Each
 * signal is [type, count] or [type, count, folder]: with them the viewer says the reason in its language.
 */
const signalsShort = (xs: RecommendationSignal[]) => xs.map((s) => (s.folder ? [s.type, s.count, s.folder] : [s.type, s.count]));
export function viewerUnassigned(f: ViewerFidelity | undefined) {
  if (!f?.unassigned) return null;
  return f.unassigned.map((x) => ({
    to: x.file, l: x.language, k: x.layer,
    ...(x.recommended ? { g: [x.recommended.id, x.recommended.reason, x.recommended.confidence, signalsShort(x.recommended.signals)] } : {}),
    ...(x.others.length ? { o: x.others.map((o) => [o.id, o.reason, signalsShort(o.signals)]) } : {}),
    ...(x.shared ? { m: x.shared.features } : {}),
    ...(x.shared?.through ? { mt: 1 } : {}),
    ...(x.freeFolder ? { cl: 1 } : {}),
    ...(x.usedBy?.files.length ? { w: x.usedBy.files } : {}),
    ...(x.usedBy?.features.length ? { wf: x.usedBy.features.map((u) => [u.id, u.files]) } : {}),
    ...(x.usedBy?.tests ? { wt: x.usedBy.tests } : {}),
    ...(x.role ? { r: x.role } : {}),
    ...(x.relisted ? { p: 1 } : {}),
  }));
}

/** Fidelity in the short format the viewer embeds: one row per measured file. */
export function viewerFidelity(f: ViewerFidelity | undefined) {
  if (!f) return null;
  return {
    // a: archivo, p: puntaje, l: lenguaje, k: capa, f: funcionalidades, s: signal → [ok, total],
    // t: tasks [signal, 1 if a person resolves it, what happens, what to do, lines, which gap it is, its places (l: line, s: method,
    // c: what is called, n: the piece it is about, w: what a person had answered)], x: its calls to services outside the project (b: base, w: what it is), u: 1 if it belongs to no feature or library,
    // cf: confidence 0–100 (null with no relations), o: relations by origin (dec. 298: coverage and confidence, side by side).
    files: f.files.map((x) => ({
      to: x.file, p: x.score, cf: x.confidence, o: x.byOrigin, l: x.language, k: x.layer, f: x.features,
      s: Object.fromEntries(Object.entries(x.signals).map(([k, v]) => [k, [v.ok, v.total]])),
      t: x.tasks.map((t) => [t.signal, t.resolves === "person" ? 1 : 0, t.what, t.do, t.lines, t.kind, t.places.map((p) => ({ ...(p.line !== undefined ? { l: p.line } : {}), ...(p.symbol ? { s: p.symbol } : {}), ...(p.call ? { c: p.call } : {}), ...(p.said ? { w: p.said } : {}), ...(p.node ? { n: p.node } : {}) }))]),
      ...(x.external ? { x: x.external.map((p) => ({ l: p.line, b: p.base, ...(p.symbol ? { s: p.symbol } : {}), ...(p.call ? { c: p.call } : {}), ...(p.what ? { w: p.what } : {}) })) } : {}),
      // y: its calls to libraries (w: which one).
      ...(x.library ? { y: x.library.map((p) => ({ l: p.line, s: p.symbol, c: p.call, ...(p.library ? { w: p.library } : {}) })) } : {}),
      // z: what a person left out of the analysis (k: kind of gap, w: why).
      ...(x.excluded ? { z: x.excluded.map((p) => ({ k: p.kind, ...(p.line !== undefined ? { l: p.line } : {}), ...(p.symbol ? { s: p.symbol } : {}), ...(p.call ? { c: p.call } : {}), ...(p.node ? { n: p.node } : {}), ...(p.why ? { w: p.why } : {}) })) } : {}),
      ...(x.unassigned ? { u: 1 } : {}),
    })),
    // The plan texts for the model: the same ones the CLI and the MCP use.
    plan: { rules: PLAN_RULES, as: HOW_TO_RESOLVE, closing: PLAN_CLOSING },
    extractors: viewerExtractors(f.extractors),
    // Uncertain fidelity: a: file, m: 1 if the index saw code but no relation (0: it saw nothing), l, k, f.
    uncertain: f.uncertain.map((x) => ({ to: x.file, m: x.reason === "no_relations" ? 1 : 0, l: x.language, k: x.layer, f: x.features })),
  };
}

/** A brain's drift as the engine returns it (`drift`, uncapped). */
export interface ViewerDrift {
  callsWithoutEndpoint: Array<{ from: string; call: string; ev: string; existsWithOtherMethod?: string[] }>;
  ambiguousCalls: Array<{ from: string; call: string; ev: string; candidates: string[] }>;
  endpointsWithoutDetectedCalls: Array<{ endpoint: string; ev: string }>;
  /** Endpoints a person marked as unused on purpose (`not-product.yaml`, dec. 232): they do not count as drift. */
  intentionallyUnused?: Array<{ endpoint: string; ev: string; nobodyCallsIt: boolean }>;
  indexedConsumers: Record<string, string[]>;
  connectedTo?: string[];
  handledInOtherBrains?: Array<{ brain: string; calls: number; endpoints: number }>;
  disputedAcrossBrains?: Array<{ from: string; call: string; ev: string; candidates: string[] }>;
  /** Calls to the server itself that the registry declares internal (`internal` in flowbrain.yaml): they are not drift. */
  serviceInternal?: number;
  /** Field comparison (absent in a drift computed before it existed). */
  fields?: { reposWithoutFields?: string[]; joinedCalls: number; sameRouter?: number; compared: number; noDifferences: number; withDifferences: number; notComparable: Array<{ side: string; reason: string; calls: number; types?: string[] }> };
  mismatchedFields?: Array<{ call: string; ev: string; endpoint: string; brain?: string; evEndpoint: string } & Partial<Record<"body" | "query" | "response", Record<string, unknown>>>>;
  notices: string[];
}

/** The drift in short format. d: from, l: call, ev, o: exists with another method, k: candidates; e: endpoint. */
export function viewerDrift(d: ViewerDrift | undefined) {
  if (!d) return null;
  return {
    noEndpoint: d.callsWithoutEndpoint.map((x) => ({ d: x.from, l: x.call, ev: x.ev, ...(x.existsWithOtherMethod ? { o: x.existsWithOtherMethod } : {}) })),
    ambiguous: d.ambiguousCalls.map((x) => ({ d: x.from, l: x.call, ev: x.ev, k: x.candidates })),
    disputed: (d.disputedAcrossBrains ?? []).map((x) => ({ d: x.from, l: x.call, ev: x.ev, k: x.candidates })),
    handled: (d.handledInOtherBrains ?? []).map((x) => ({ brain: x.brain, calls: x.calls, endpoints: x.endpoints })),
    noCalls: d.endpointsWithoutDetectedCalls.map((x) => ({ e: x.endpoint, ev: x.ev })),
    // n: without the mark, nobody would call it (on undoing it, it returns to "Endpoints nobody calls").
    unused: (d.intentionallyUnused ?? []).map((x) => ({ e: x.endpoint, ev: x.ev, n: x.nobodyCallsIt })),
    consumers: d.indexedConsumers,
    // Fields: `null` if the drift does not carry them. l: call, ev, e: endpoint, c: brain, eb: the endpoint's evidence.
    fields: d.fields ?? null,
    differ: (d.mismatchedFields ?? []).map((x) => ({ l: x.call, ev: x.ev, e: x.endpoint, ...(x.brain ? { c: x.brain } : {}), eb: x.evEndpoint, ...(x.body ? { body: x.body } : {}), ...(x.query ? { query: x.query } : {}), ...(x.response ? { response: x.response } : {}) })),
    // `null`: not crossed with other brains (a single brain). Empty: crossed and has communication with none.
    connectedTo: d.connectedTo ?? null,
    internal: d.serviceInternal ?? 0,
    notices: d.notices,
  };
}

/** What the viewer needs of a service's contract: its types and the validations of their fields. */
export type ViewerContract = Pick<Contract, "svc" | "types" | "rules">;

export const DRIFT_PLAN = { rules: DRIFT_RULES, as: HOW_TO_RESOLVE_DRIFT, closing: DRIFT_CLOSING };

/** What the viewer embeds of a brain. */
export function viewerData(graph: Graph, features: Card[] = [], fidelity?: ViewerFidelity, drift?: ViewerDrift, code?: ViewerCode | null, contracts?: ViewerContract[], calls?: ViewerCalls) {
  // The test files of some feature are drawn as their own type (`test`), to switch them on and off separately.
  const tests = new Set(features.flatMap((f) => (f.tests ?? []).map((t) => t.file)));
  // What no use case names, per feature: worked out here, with the same rule as `flowbrain specs`.
  const evidence = new Map(graph.nodes.map((n) => [n.id, n.attributes["evidence"]]));
  const loose = unspecified(features, (id) => { const ev = evidence.get(id); return typeof ev === "string" ? ev : null; });
  return {
    fidelity: viewerFidelity(fidelity),
    unassigned: viewerUnassigned(fidelity),
    notProduct: viewerNotProduct(fidelity),
    architecture: viewerArchitecture(fidelity),
    // How the code holds together, one entry per brain; `null` without a code index.
    structure: fidelity?.structure ? [{ ...fidelity.structure, c: 0 }] : null,
    // One entry per brain; `null` if there is no code index (without it it is not known what is called).
    drift: drift ? [viewerDrift(drift)!] : null,
    // How the drift is fixed, for the agent request's .md: the same text the server uses (dec. 232).
    driftPlan: drift ? DRIFT_PLAN : null,
    // The types of what each service receives and returns, for Contracts: its endpoints name them in their attributes.
    contracts: (contracts ?? []).filter((c) => Object.keys(c.types).length).map((c) => ({ svc: c.svc, types: c.types, ...(c.rules ? { rules: c.rules } : {}) })),
    // The calls that reach an endpoint, with what each one sends and what its hook gives.
    calls: (calls?.calls ?? []).filter((x) => x.e),
    // Repos an older FlowBrain indexed: what this one reads is not in their index yet.
    outdated: calls?.outdated.length ? [{ repos: calls.outdated }] : [],
    dependencies: graphDependencies(graph, features),
    // Symbols of the code index (classes, methods, functions, hooks…) with who calls and uses them, for Impact;
    // `null` without a code index.
    code: code ?? null,
    features: features.map(({ technical: _, ...f }) => ({ ...f, tests: f.tests?.map(({ covers: __, ...t }) => t), screens: f.screens?.map(({ reaches: ___, ...x }) => x), loose: loose.get(f.id)! })),
    // Front-end screens with their wrapper and where they lead; each one's walk comes in its feature.
    screens: graph.nodes.filter((n) => n.type === "screen").map((n) => ({ id: n.id, ...n.attributes })),
    map3d: graphMap3d(graph, features),
    edges: graph.edges.map((e) => ({
      c: e.confidence,
      d: e.data,
      e: e.status,
      ev: e.evidence,
      h: e.to,
      o: e.origin,
      p: e.endpoint,
      s: e.from,
      v: e.verb,
    })),
    nodes: graph.nodes.map((n) => ({
      to: n.aliases,
      act: n.updated,
      e: n.status,
      id: n.id,
      n: n.name,
      o: n.origin,
      p: n.page,
      r: n.summary,
      t: n.type === "file" && tests.has(n.id) ? "test" : n.type,
      view: n.verified,
      // Attributes for the technical card (a table's columns, an endpoint's method and route, a service's
      // infrastructure). Files have no card and the screens already come in `screens`.
      ...(n.type !== "file" && n.type !== "screen" && Object.keys(n.attributes).length ? { at: n.attributes } : {}),
    })),
    initialTypes: TYPES_INITIAL,
  };
}

export type ViewerData = ReturnType<typeof viewerData>;

export function renderViewer(graph: Graph, features: Card[] = [], fidelity?: ViewerFidelity, drift?: ViewerDrift, code?: ViewerCode | null, contracts?: ViewerContract[], calls?: ViewerCalls): string {
  return viewerPage(viewerData(graph, features, fidelity, drift, code, contracts, calls));
}

/** The self-contained page, from the data (of one brain, or of several already joined brains). */
export function viewerPage(data: unknown): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>FlowBrain · viewer</title>
<link rel="icon" type="image/svg+xml" href="data:image/svg+xml;base64,PHN2ZyB4bWxucz0naHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmcnIHZpZXdCb3g9JzAgMCAyNCAyNCc+PHJlY3Qgd2lkdGg9JzI0JyBoZWlnaHQ9JzI0JyByeD0nNicgZmlsbD0nIzBBMEMxMScvPjxnIGZpbGw9J25vbmUnIHN0cm9rZT0nIzlEQjRGRicgc3Ryb2tlLXdpZHRoPScxLjgnIHN0cm9rZS1saW5lY2FwPSdyb3VuZCc+PGNpcmNsZSBjeD0nNicgY3k9JzcnIHI9JzIuMicvPjxjaXJjbGUgY3g9JzE4JyBjeT0nNicgcj0nMS42Jy8+PGNpcmNsZSBjeD0nMTInIGN5PScxNycgcj0nMycvPjxwYXRoIGQ9J003LjggOC40bDIuNiA2TTE2LjggNy4ybC0zLjQgNy40TTguMiA3bDguMi0uOCcvPjwvZz48L3N2Zz4=">
<style>
${BASE_CSS}.group-screen { margin-bottom: 14px; padding: 6px 16px; border: 1px solid var(--border); border-radius: 12px; background: var(--card); }
.group-screen h3 { margin: 10px 0 4px; font-size: 15px; } .group-screen h3 a { color: var(--text); text-decoration: none; } .group-screen h3 small { color: var(--soft); font-weight: 500; }
.walk h4 { margin: 14px 0 4px; font-size: 13px; color: var(--light); }
.tile { display: block; padding: 16px; border: 1px solid var(--border); border-radius: 12px; background: var(--card); color: var(--text); text-decoration: none; transition: border-color .15s; }
.tile:hover { border-color: var(--primary); color: var(--text); }
.tile h3 { margin: 0 0 6px; font-size: 16px; }
.tile h3 a { color: inherit; text-decoration: none; }
.tile h3 a:hover { color: var(--primary); }
.tile .brains { margin-top: 8px; }
.tile p { margin: 0 0 12px; color: var(--mid); font-size: 13px; }
.ft-feat { margin: 0 0 14px; padding: 18px 20px; } .ft-feat:hover { border-color: var(--border); } .ft-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; } .ft-feat .ft-top h3 { flex: 1 1 auto; margin: 0 0 2px; font: 600 20px/1.3 var(--display); } .ft-cases { margin-top: 12px; } .ft-cases summary { padding: 4px 0 8px; cursor: pointer; color: var(--mid); font-size: 13px; } .ft-cases .ty-list > li { align-items: center; } .ft-cases .ty-list p { margin: 0; } .ft-n { color: var(--mid); font-size: 13px; white-space: nowrap; }
.columns { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr)); gap: 28px; margin-top: 16px; }
.columns section { padding: 16px; border: 1px solid var(--border); border-radius: 12px; background: var(--card); }
.summary-impact { margin: 4px 0 14px; }
.summary-impact .chip { font-size: 13px; color: var(--text); }
.groups-impact { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr)); gap: 20px; margin-top: 16px; }
.groups-impact.single { grid-template-columns: 1fr; }
.im-two { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); gap: 14px; align-items: start; } @media (max-width: 900px) { .im-two { grid-template-columns: 1fr; } }
.im-card { min-width: 0; margin: 0 0 14px; padding: 18px 20px; border: 1px solid var(--border); border-radius: 12px; background: var(--card); scroll-margin-top: 84px; } .page .im-card h2 { margin: 0 0 8px; overflow-wrap: anywhere; } .im-card .ty-list li.on { margin: 0 -10px; padding-left: 10px; padding-right: 10px; border-radius: 8px; background: var(--sel-bg); }
.im-what { color: var(--mid); font-size: 13px; overflow-wrap: anywhere; } .im-btns { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 14px 0; } .pc-bar p { flex: 1 1 320px; margin: 0; color: var(--mid); } .im-side { margin-top: 22px; scroll-margin-top: 84px; } .im-side h3 { margin: 0 0 8px; font-size: 16px; } .im-side h3 small { color: var(--mid); font-weight: 400; }
.im-filter > summary { cursor: pointer; color: var(--mid); } .im-kind[hidden] { display: none; } .im-kind h3 { margin: 14px 0 4px; font-size: 14px; } .im-kind h3 small { color: var(--soft); font-weight: 400; } .ty-list p.pc-rule { color: var(--text); font-size: 15px; } .pc-tabs { margin: 18px 0; }
.tabs { display: flex; gap: 4px; overflow-x: auto; overflow-y: hidden; scrollbar-width: thin; margin: 6px 0 16px; border-bottom: 1px solid var(--border); }
.tab { padding: 11px 14px; border-bottom: 2px solid transparent; color: var(--mid); text-decoration: none; font: 500 14px/1.35 var(--sans); }
.tab b { color: var(--soft); font-weight: 600; margin-left: 4px; }
button.tab { border-top: 0; border-left: 0; border-right: 0; background: none; cursor: pointer; }
.tab:hover { color: #FFFFFF; } .tab.on { color: #FFFFFF; border-bottom-color: var(--primary); } .tab.on b { color: var(--accent); }
.explain { color: var(--mid); margin: 0 0 8px; }
.group-impact { padding: 16px; border: 1px solid var(--border); border-radius: 12px; background: var(--card); min-width: 0; }
.group-impact[hidden], .group-impact li[hidden], .group-impact .empty[hidden] { display: none; }
.group-impact h2 { display: flex; align-items: center; gap: 8px; }
.group-impact .count { color: var(--soft); font-weight: 500; }
.group-impact .find-group { margin: 4px 0 12px; }
.groups-impact:not(.single) .group-impact .list { max-height: 420px; overflow-y: auto; }
.card-technical { display: grid; gap: 16px; max-width: 980px; }
.card-technical section { padding: 16px; border: 1px solid var(--border); border-radius: 12px; background: var(--card); overflow-x: auto; }
.card-technical h2 { margin: 0 0 10px; } .title-rel { margin: 28px 0 10px; font-size: 15px; }
.kv, .data { border-collapse: collapse; width: 100%; font-size: 13px; }
.kv th { width: 150px; text-align: left; vertical-align: top; color: var(--soft); font-weight: 500; padding: 4px 12px 4px 0; }
.kv td, .data td { padding: 4px 12px 4px 0; vertical-align: top; word-break: break-word; }
.data th { text-align: left; color: var(--soft); font-weight: 500; padding: 4px 12px 6px 0; border-bottom: 1px solid var(--border); }
.data tr + tr td { border-top: 1px solid var(--border); }
.kv pre { margin: 0; white-space: pre-wrap; font-size: 12px; }
.summary { max-width: 820px; color: var(--light); }
.steps li { border-left: 2px solid var(--border2); margin-bottom: 6px; }
/* The side goes below when there is no room for both, as with the agent's panel open. */
.card { display: flex; flex-wrap: wrap; gap: 20px 32px; } .card > .text { flex: 999 1 380px; min-width: 0; } .card > :not(.text) { flex: 1 1 320px; min-width: 0; }
.card .text { line-height: 1.6; }
.card .text blockquote { margin: 0; padding: 8px 14px; border-radius: 10px; background: var(--card); color: var(--mid); }
.card section { margin-bottom: 18px; padding: 16px; border: 1px solid var(--border); border-radius: 12px; background: var(--card); }
.card section h2 { margin-top: 0; }
.list { list-style: none; margin: 0; padding: 0; }
.list li { overflow-wrap: anywhere; padding: 8px 0; border-bottom: 1px solid var(--border); }
.list li:last-child { border-bottom: 0; }
.list small { color: var(--soft); }
.layer { display: inline-block; padding: 1px 7px; border-radius: 6px; font-size: 11px; font-weight: 600; color: #0A0C11; background: var(--file); }
.layer-entry { background: var(--svc); color: #FFFFFF; } .layer-logic { background: var(--repo); } .layer-domain { background: var(--feat); }
.layer-data { background: var(--table); } .layer-interface { background: var(--endpoint); } .layer-others, .layer-no_layer { background: var(--file); }
.walk { border: 1px solid var(--border); border-radius: 12px; padding: 10px 14px; margin: 0 0 8px; background: var(--card); }
.walk summary { cursor: pointer; }
.trace { margin: 8px 0 4px; border: 1px solid var(--border); border-radius: 10px; overflow: hidden; background: var(--bg); }
.tz-row { display: grid; grid-template-columns: minmax(min(320px, 50%), 42%) minmax(0, 1fr); align-items: center; min-height: 28px; border-bottom: 1px solid #141925; }
.tz-row:last-child { border-bottom: 0; } .tz-row:hover { background: var(--hover); }
.tz-name { display: flex; align-items: center; gap: 7px; min-width: 0; padding: 3px 10px; font-size: 12.5px; white-space: nowrap; overflow: hidden; }
.tz-name strong { font-weight: 600; color: var(--light); overflow: hidden; text-overflow: ellipsis; flex: 0 1 auto; }
.tz-name small { color: var(--soft); overflow: hidden; text-overflow: ellipsis; flex: 1 1 0; min-width: 0; }
.tz-pt { flex: none; width: 8px; height: 8px; border-radius: 2px; background: var(--tz); }
.tz-hint { position: relative; height: 28px; border-left: 1px solid #1A1F2B; background: repeating-linear-gradient(90deg, transparent 0, transparent calc(10% - 1px), #141925 calc(10% - 1px), #141925 10%); }
.tz-bar { position: absolute; top: 8px; height: 12px; border-radius: 3px; background: var(--tz); opacity: .9; }
/* The same colors as the graph: the front end is the screen's, the call goes to an endpoint, the back end is the service. */
.tz-front { --tz: var(--screen); } .tz-http { --tz: var(--endpoint); } .tz-back { --tz: var(--svc); } .tz-table { --tz: var(--table); } .tz-ext { --tz: var(--ext); } .tz-queue { --tz: var(--queue); }
.tz-http .tz-name strong, .tz-table .tz-name strong { color: var(--tz); }
.tz-summary { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; margin: 8px 0 0; font-size: 12px; color: var(--mid); }
.tz-legend { display: inline-flex; align-items: center; gap: 5px; min-height: 26px; padding: 0 9px; border: 1px solid var(--border2); border-radius: 999px; background: #121620; color: var(--soft); font: 500 12px var(--sans); cursor: pointer; }
.tz-legend b { color: var(--mid); font-weight: 600; } .tz-legend:hover { color: #FFFFFF; border-color: var(--border-hover); }
.tz-legend.on { background: var(--sel-bg); border-color: var(--tz); color: #FFFFFF; } .tz-legend:first-of-type { margin-left: auto; }
.tz-block.filtered .tz-legend:not(.on) { opacity: .55; }
.steps { list-style: none; margin: 10px 0 2px; padding: 0; }
.steps li { padding: 4px 0; }
.steps .arrow { color: var(--soft); }
.touches { margin: 4px 0 0 0; }

/* Fidelidad */
.fd-figures { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin: 0 0 20px; }
.fd-figure { padding: 14px 16px; border: 1px solid var(--border); border-radius: 12px; background: var(--card); } .fd-figure[data-group]:hover { border-color: var(--border-hover); } .fd-figure[aria-pressed=true] { background: var(--sel-bg); border-color: var(--primary); }
.fd-figure b { display: block; font: 600 26px/1.2 var(--display); font-variant-numeric: tabular-nums; }
.fd-figure span { font-size: 13px; color: var(--mid); }
.fd-charts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr)); gap: 16px; margin: 0 0 20px; }
.fd-charts section { padding: 16px; border: 1px solid var(--border); border-radius: 12px; background: var(--card); min-width: 0; }
.page .fd-charts h2 { margin: 0 0 2px; font: 600 14px/1.4 var(--sans); letter-spacing: 0; }
.fd-bars { display: flex; flex-direction: column; gap: 2px; }
.fd-bar { display: grid; grid-template-columns: minmax(64px, 34%) minmax(0, 1fr) minmax(120px, auto); align-items: center; gap: 10px; width: 100%; min-height: 32px; padding: 4px 8px; border: 1px solid transparent; border-radius: 8px; background: transparent; color: var(--light); font: 500 13px var(--sans); text-align: left; cursor: pointer; }
.fd-bar:hover { background: var(--hover); color: #FFFFFF; } .fd-bar.on { background: var(--sel-bg); border-color: var(--primary); color: #FFFFFF; }
.fd-et { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fd-hint { height: 8px; border-radius: 999px; background: #0E1118; border: 1px solid var(--border); overflow: hidden; }
.fd-fill { display: block; height: 100%; border-radius: 999px; }
.fd-val { font-size: 12px; color: var(--soft); text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.fd-none { margin: 4px 8px; font-size: 12px; color: var(--soft); }
.fd-over { margin: 0 0 8px; font-size: 13px; color: var(--mid); }
.fd-filters { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 170px), 1fr)); gap: 12px; margin: 0 0 20px; }
.fd-field { flex-direction: column; align-items: stretch; gap: 4px; cursor: default; }
.fd-field input[type=number] { width: 100%; height: 38px; padding: 0 12px; border: 1px solid var(--field-border); border-radius: 10px; background: var(--field-bg); color: var(--text); font: 400 13px var(--sans); outline: none; }
.fd-field input[type=number]:focus { border-color: var(--primary); }
.fd-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 8px; }
.fd-head .subtitle { margin: 0; } .fd-action { display: flex; gap: 8px; }
.fd-groups { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 12px; }
.fd-group { height: 38px; padding: 0 14px; border: 1px solid var(--border); border-radius: 10px; background: var(--card); color: var(--light); font: 500 13px var(--sans); cursor: pointer; }
.fd-group small { margin-left: 6px; color: var(--soft); font-variant-numeric: tabular-nums; }
.fd-group:hover { background: var(--hover); color: #FFFFFF; } .fd-group.on { background: var(--sel-bg); border-color: var(--primary); color: #FFFFFF; }
.fd-tools { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 16px; } .fd-tools input[type=search] { flex: 1 1 260px; min-width: 0; }
.fd-plan { display: flex; flex-direction: column; gap: 12px; margin: 0 0 20px; padding: 16px; border: 1px solid var(--primary); border-radius: 12px; background: var(--card); }
.fd-plan h2 { margin: 0; }
.fd-text { width: 100%; box-sizing: border-box; padding: 12px; border: 1px solid var(--field-border); border-radius: 10px; background: var(--field-bg); color: var(--light); font: 400 12px/1.5 var(--mono); resize: vertical; }
.fd-chain { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.fd-sep { color: var(--soft); font-size: 13px; }
.fd-task { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; padding-top: 8px; border-top: 1px solid var(--border); }
.fd-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.fd-who { padding: 2px 9px; border: 1px solid var(--border); border-radius: 8px; font-size: 12px; color: var(--soft); white-space: nowrap; } .fd-who.you { color: var(--feat); }
.fd-question { display: flex; flex-direction: column; gap: 6px; } .fd-options { display: flex; flex-wrap: wrap; gap: 8px; } .fd-options small { color: var(--soft); margin-left: 4px; }
.tf { margin: 0; padding: 6px 0; border-top: 1px solid var(--border); } .tf summary { cursor: pointer; overflow-wrap: anywhere; } .tf summary code { font-size: 12px; } .tf .list { margin-top: 6px; }
.fd-ok { margin: 0; font-size: 13px; color: var(--good); }
.fd-edit { margin-top: 4px; padding: 12px 14px; border: 1px solid var(--border2); border-radius: 10px; background: var(--bg); display: flex; flex-direction: column; gap: 12px; }
.fd-line { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; align-items: center; }
.fd-where { margin: 0; font-size: 13px; color: var(--light); overflow-wrap: anywhere; }
.fd-note { margin: 0; font-size: 12px; color: var(--soft); }
.fd-msg { margin: 0; padding: 8px 10px; border-radius: 8px; background: var(--good-bg); color: var(--good); font-size: 13px; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.fd-msg.error { background: var(--bad-bg); color: var(--bad); }
#fd-notice .button { margin-left: 6px; }
.fd-more { display: flex; align-items: center; gap: 12px; margin-top: 16px; color: var(--soft); }

/* Especificaciones */
.sp-feat { scroll-margin-top: 84px; margin: 0 0 14px; padding: 18px 20px; border: 1px solid var(--border); border-radius: 12px; background: var(--card); }
.sp-feat.open { padding-bottom: 16px; }
.sp-toggle { display: flex; align-items: center; gap: 10px; width: 100%; padding: 4px 0; border: 0; background: none; color: var(--text); text-align: left; cursor: pointer; font: inherit; }
.sp-toggle h3 { margin: 0; font-size: 20px; line-height: 1.3; } .sp-toggle:hover h3 { color: var(--accent); } .sp-arrow { width: 14px; color: var(--soft); }
.sp-case.here { border-color: var(--primary) !important; } .sp-name a { color: inherit; text-decoration: none; } .sp-name a:hover { color: var(--accent); } .sp-eyebrow { display: block; color: var(--feat); font-size: 13px; } .sp-kind { color: var(--mid) !important; font-size: 13px; } .sp-line { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 6px 12px; } .sp-line .sp-text { flex: 1 1 320px; }
.sp-feat > .chips { margin: 6px 0 0 24px; }
.sp-body { margin: 12px 0 0; } .sp-summary { margin: 0 0 8px; color: var(--mid); font-size: 13px; }
.sp-heading { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; margin-bottom: 8px; }
.sp-heading h3, .sp-heading h4, .sp-heading p { margin: 0; }
.ft-request { margin: 0 0 16px; } .ft-request > p { flex: 1 1 320px; } .ft-propose { margin: 0 0 16px; } .ft-propose .sp-heading { margin: 0 0 8px; }
.sp-case { display: flex; flex-direction: column; gap: 10px; margin-top: 16px; padding: 16px !important; border: 1px solid var(--border2) !important; border-radius: 10px; background: var(--panel); scroll-margin-top: 84px; } .sp-case .sp-rules .list { padding-left: 16px; border-left: 2px solid var(--border2); }
.sp-run { margin: 0 0 16px; padding: 12px 16px; border: 1px solid var(--border); border-radius: 12px; background: var(--card); }
.sp-run .sp-heading { margin: 0; }
.sp-where { margin: 6px 0; padding: 0; list-style: none; color: var(--soft); font-size: 13px; }
.sp-out { max-height: 260px; overflow: auto; white-space: pre-wrap; word-break: break-word; font-size: 12px; }

.sp-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.sp-head small { color: var(--soft); }
.sp-name { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; margin: 0; font-size: 15px; font-weight: 600; color: var(--text); overflow-wrap: anywhere; } .sp-name > :not(a, h2) { font-weight: 400; } .sp-name > h2 { margin: 0; } .sp-case-do { margin: 10px 0 4px; gap: 8px; }
.sp-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.sp-legs { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: 13px; }
.sp-legs th, .sp-legs td { padding: 6px 10px 6px 0; border-top: 1px solid var(--border); text-align: left; vertical-align: top; overflow-wrap: anywhere; }
.sp-legs thead th { border-top: 0; font: 600 11px var(--sans); letter-spacing: .08em; text-transform: uppercase; color: var(--soft); overflow-wrap: normal; }
/* The widths are of the header: whatever a cell holds, it never squeezes the other columns. */
.sp-legs thead th:first-child { width: 120px; } .sp-legs thead th:last-child { width: 38%; }
.sp-legs tbody th { font-weight: 500; color: var(--light); } .sp-legs .fd-state { display: inline-block; white-space: normal; }
.sp-wrong { color: var(--bad); } .sp-untested { color: var(--attention); } .sp-well { color: var(--good); }
.sp-problem { padding: 10px 12px; border: 1px solid var(--bad-border); border-radius: 8px; background: var(--bad-bg); color: var(--light); font-size: 13px; }
.sp-problem b { color: var(--bad); } .sp-problem p { margin: 4px 0; } .sp-problem .button { margin-top: 8px; }
.sp-form { display: flex; flex-direction: column; gap: 6px; } .sp-form label { font-size: 13px; color: var(--light); } .sp-form textarea { width: 100%; box-sizing: border-box; padding: 8px 12px; border: 1px solid var(--field-border); border-radius: 10px; background: var(--field-bg); color: var(--text); font: 400 13px var(--sans); } .sp-form textarea:focus { border-color: var(--primary); outline: none; }
.sp-form small { color: var(--soft); }
.sp-rules summary { font-size: 13px; color: var(--mid); }
.sp-rule { display: flex; flex-direction: column; gap: 6px; padding: 10px 0 !important; }
.sp-text { margin: 0; font-size: 14px; color: var(--text); overflow-wrap: anywhere; } .sp-text .chip { margin-left: 4px; font-size: 11px; padding: 1px 8px; }
.sp-ref { display: grid; grid-template-columns: 96px minmax(0, 1fr); gap: 10px; align-items: baseline; font-size: 13px; color: var(--light); }
.sp-ref code { font-size: 12px; overflow-wrap: anywhere; } .sp-ref small { color: var(--soft); }
.sp-broken { display: block; } .sp-broken code { overflow-wrap: anywhere; }
.sp-loose { margin-top: 12px; padding: 12px; border: 1px dashed var(--border2); border-radius: 10px; }
.sp-group { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; } .sp-group p { margin: 0; flex: 1 1 360px; } .sp-group .fd-plan { flex: 1 1 100%; }
#specs .fd-tools select { flex: 0 0 auto; width: auto; }
.sp-brains { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 0 0 16px; }
.sp-brains .lbl { margin-right: 4px; } .sp-brains small { flex-basis: 100%; color: var(--soft); }
.sp-brain-btn { height: 30px; padding: 0 12px; border: 1px solid var(--border); border-radius: 999px; background: var(--card); color: var(--light); font: 500 12px var(--sans); cursor: pointer; }
.sp-brain-btn:hover { background: var(--hover); color: #FFFFFF; } .sp-brain-btn.on { background: var(--sel-bg); border-color: var(--primary); color: #FFFFFF; }
.chip.sp-brain.outside { opacity: .45; text-decoration: line-through; }
.sp-hidden { margin: 0 0 4px; color: var(--soft); }
.sp-todo { margin: 0 0 16px; padding: 14px 16px; border: 1px solid var(--border); border-radius: 12px; background: var(--card); }
.sp-todo summary { cursor: pointer; } .sp-todo summary h2 { display: inline; } .sp-todo summary small { margin-left: 6px; color: var(--mid); } .sp-todo[open] summary { margin-bottom: 12px; }
.sp-todo ol { margin: 0; padding: 0; list-style: none; display: grid; gap: 10px; }
.sp-todo li { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.sp-todo li > div { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.sp-todo li small { color: var(--soft); } .sp-todo li.done b { color: var(--good); font-weight: 500; }
.sp-todo li .button { flex: 0 0 auto; }
.sp-manual { color: var(--soft); font-style: italic; }
.sp-rule .fd-action { margin-top: 8px; }
.sp-says { display: inline-flex; gap: 4px 12px; margin-left: 10px; vertical-align: baseline; } .sp-q { padding: 4px 0; border: 0; background: none; color: var(--soft); font: 500 12px var(--sans); cursor: pointer; } .sp-q:hover { color: var(--text); text-decoration: underline; } .sp-q[disabled] { opacity: .5; cursor: default; }
.button.sp-request { background: var(--request); border-color: var(--request); color: #FFFFFF; } .button.sp-request:hover { background: var(--request-hover); border-color: var(--request-hover); }
.sp-verifies { display: flex; align-items: center; gap: 4px 12px; flex-wrap: wrap; }
.sp-job { display: grid; gap: 6px; }
.sp-job .sp-heading { display: flex; justify-content: space-between; gap: 8px; align-items: center; }
.sp-steps { margin: 0; padding-left: 18px; font-size: 12px; color: var(--soft); } .sp-steps li { overflow-wrap: anywhere; }
.sp-result { white-space: pre-wrap; overflow-wrap: anywhere; font-size: 13px; } .sp-run .fd-msg { overflow-wrap: anywhere; } .sp-changes ul { margin: 4px 0 0; padding-left: 18px; font-size: 12px; } .button.small { height: 26px; padding: 0 10px; font-size: 12px; }
.sp-missing { color: var(--bad); border-color: var(--bad-border); } .sp-ok { color: var(--good); border-color: var(--good-border); } .sp-notice { color: var(--attention); border-color: var(--attention-border); } .sp-brain { color: var(--mid); }
.sp-title { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; } .sp-title h1 { margin: 0; }
/* Asking the agent for something is a link with its icon, and what goes next to it is a gray link: the page is to be read, not a row of buttons. */
.button.sp-request[data-action="request"], .button.quiet { min-height: 26px; padding: 2px 0; border: 0; background: none; font-size: 13px; text-align: left; }
.button.sp-request[data-action="request"] { gap: 5px; color: var(--request-hover); } .button.sp-request[data-action="request"]:hover { color: var(--text); text-decoration: underline; }
.button.sp-request[data-action="request"]:not(.in-list)::before, .fd-top .button.sp-request::before { content: ""; flex: none; width: 14px; height: 14px; background: currentColor; -webkit-mask: url("data:image/svg+xml,%3Csvg xmlns='http:%2F%2Fwww.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z'/%3E%3Cpath d='M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z'/%3E%3C/svg%3E") center / contain no-repeat; mask: url("data:image/svg+xml,%3Csvg xmlns='http:%2F%2Fwww.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z'/%3E%3Cpath d='M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z'/%3E%3C/svg%3E") center / contain no-repeat; }
.button.sp-request.in-list { color: var(--mid); }
.button.quiet { color: var(--mid); } .button.quiet:hover { background: none; color: var(--text); text-decoration: underline; } .button.quiet:not(:first-child)::before { content: "·"; color: var(--line); } @media (max-width: 640px) { .button.quiet:not(:first-child)::before { content: none; } }
.ask-tip { position: fixed; z-index: 60; max-width: min(280px, calc(100vw - 16px)); padding: 8px 10px; border: 1px solid var(--border2); border-radius: 8px; background: #151A25; color: var(--text); font: 400 12px/1.45 var(--sans); box-shadow: 0 8px 24px rgba(0, 0, 0, .45); pointer-events: none; } .ask-tip[hidden] { display: none; }
.sp-panel { display: none; position: fixed; top: var(--header-height, 56px); right: 0; bottom: 0; width: min(var(--agent-width, 440px), 100vw); overflow-y: auto; padding: 16px; background: var(--panel); border-left: 1px solid var(--border2, var(--border)); box-shadow: -8px 0 24px rgba(0, 0, 0, .35); z-index: 30; }
.sp-panel.open { display: block; } .sp-panel > * + * { margin-top: 12px; }
.sp-panel-heading { display: flex; align-items: center; justify-content: space-between; } .sp-panel-heading h2 { margin: 0; font-size: 16px; }
@media (min-width: 1100px) { body.with-request .page { padding-right: calc(var(--agent-width, 440px) + 20px); } }
/* The left edge of the agent's panel is dragged to make it wider or narrower; the width is kept in this browser. */
.sp-resize { display: none; position: fixed; top: var(--header-height, 56px); bottom: 0; right: calc(min(var(--agent-width, 440px), 100vw) - 4px); width: 8px; cursor: col-resize; z-index: 31; touch-action: none; }
.sp-resize::after { content: ""; position: absolute; top: 0; bottom: 0; left: 3px; width: 2px; background: transparent; transition: background .15s; }
.sp-resize:hover::after, .sp-resize:focus-visible::after, .sp-resize.dragging::after { background: var(--primary); } .sp-resize:focus-visible { outline: none; }
body.with-request .sp-resize { display: block; } body.resizing-agent { cursor: col-resize; user-select: none; }
@media (max-width: 640px) { body.with-request .sp-resize { display: none; } }
.dr-item { display: grid; gap: 8px; } .dr-item .fd-action { flex-wrap: wrap; } .dr-detail { display: grid; gap: 8px; }
.dr-diff { margin: 0; padding: 8px 0; border: 1px solid var(--border); border-radius: 8px; background: #0D1016; font: 12px/1.5 var(--mono); overflow-x: auto; white-space: pre; }
.dr-l { display: block; padding: 0 10px; } .dr-more { background: var(--good-bg); color: var(--good); } .dr-minus { background: var(--bad-bg); color: var(--bad); } .dr-equal { color: var(--mid); } .dr-cut { color: var(--soft); font-style: italic; }
.dr-change h4 { margin: 4px 0 6px; font-size: 13px; font-weight: 500; } .dr-request { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 8px; } .dr-request .fd-field { flex: 1 1 320px; } .dr-request textarea { width: 100%; box-sizing: border-box; }
.dr-when { display: block; color: var(--soft); } .dr-day h3 { margin: 6px 0 0; font-size: 14px; display: flex; align-items: center; gap: 8px; } .dr-list .dr-day { border: 0; padding: 6px 0 0; background: none; } .dr-tabs { justify-self: start; } .dr-tabs .sb { white-space: nowrap; padding: 6px 14px; } .dr-list .dr-page li { padding: 0; border: 0; margin: 2px 0; }
.dr-page { max-width: none; font-size: 13px; padding: 12px 14px; border: 1px solid var(--border); border-radius: 10px; background: var(--field-bg); } .dr-page section { margin-top: 14px; } .dr-page section > h3 { margin-top: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; } .dr-page .dr-new { padding-left: 12px; border-left: 3px solid var(--attention); } .bp-list .dr-page { max-height: 60vh; overflow: auto; }
.dr-fields { margin: 0; display: grid; grid-template-columns: minmax(90px, max-content) minmax(0, 1fr); gap: 6px 14px; } .dr-fields dt { color: var(--mid); } .dr-fields dd { margin: 0; min-width: 0; overflow-wrap: anywhere; } .dr-fields ul { margin: 0; padding-left: 18px; } .dr-none { color: var(--soft); font-style: italic; } .dr-gone { margin: 14px 0 0; color: var(--bad); }
.rq-day { margin: 14px 0 6px; font-size: 14px; } .rq-entry { margin-top: 8px; border: 1px solid var(--border); border-radius: 10px; background: var(--card); } .rq-entry > summary { display: grid; gap: 2px; padding: 10px 12px; cursor: pointer; list-style: none; } .rq-entry > summary::-webkit-details-marker { display: none; } .rq-entry > summary:hover { background: var(--hover); border-radius: 10px; } .rq-entry-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; } .rq-entry-what { overflow-wrap: anywhere; color: var(--light); font-size: 13px; } .rq-entry > summary small { color: var(--soft); } .rq-entry-body { padding: 0 12px 12px; }
.rq-file { margin: 0; font-size: 13px; overflow-wrap: anywhere; } .rq-commits { margin: 0; padding-left: 18px; } .rq-talk .dr-diff { max-height: 50vh; overflow: auto; } .dr-by { display: inline; padding: 0; color: var(--accent); text-decoration: underline; } .dr-same { margin-top: 14px; } .dr-same > summary { cursor: pointer; }
.rq-ctx, .dr-request textarea { display: block; width: 100%; box-sizing: border-box; margin-top: 6px; padding: 8px 12px; border: 1px solid var(--field-border); border-radius: 10px; background: var(--field-bg); color: var(--text); font: 400 13px var(--sans); resize: vertical; } .rq-ctx:focus, .dr-request textarea:focus { border-color: var(--primary); outline: none; } .rq-added { margin: 6px 0 0; font-size: 13px; overflow-wrap: anywhere; } .rq-when { color: var(--soft); }
.dr-errors { margin: 4px 0 0; padding-left: 18px; flex-basis: 100%; } .dr-terminal li small { display: block; }
.request-tray { display: inline-flex; } .request-tray:empty { display: none; } .request-tray .button { height: 30px; min-height: 30px; padding: 0 12px; font-size: 12px; white-space: nowrap; }
.rq-group h3 { margin: 4px 0 8px; font-size: 14px; display: flex; align-items: center; gap: 6px; } .sp-totals small { text-transform: none; } .rq-total { border-color: var(--request-in-list); }
.rq-after { display: grid; gap: 12px; }
/* How each item ended (dec. 235): the same mark next to "Request" on all screens and the same state in the panel. */
.rq-mark { display: inline-block; margin-left: 6px; padding: 2px 8px; border: 1px solid; border-radius: 12px; font-size: 12px; max-width: 100%; box-sizing: border-box; overflow-wrap: anywhere; vertical-align: middle; }
.rq-mark.ask { color: var(--attention); border-color: var(--attention-border); } .rq-mark.ok { color: var(--good); border-color: var(--good-border); background: var(--good-bg); } .rq-mark.no { color: var(--bad); border-color: var(--bad-border); background: var(--bad-bg); }
.rq-mark a, .rq-status a { color: inherit; text-decoration: underline; }
.rq-status { margin: 6px 0 0; font-size: 12px; } .rq-status.ok { color: var(--good); } .rq-status.no { color: var(--bad); } .rq-status.na { color: var(--soft); }
.rq-talk { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; margin-top: 6px; font-size: 13px; } .rq-talk section { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; padding: 10px 12px; border-radius: 10px; } .rq-you { background: var(--sel-bg); } .rq-answer { border: 1px solid var(--border); background: var(--card); } .rq-talk h5 { margin: 0; font-size: 13px; color: var(--text); } .rq-talk .tf { border-top: 0; padding: 2px 0; }
.rq-asked { margin: 0; padding: 0; list-style: none; display: grid; gap: 8px; } .rq-asked .sp-text { margin: 0 0 4px; } .rq-asked .sp-text code, .rq-steps code { color: var(--light); } .rq-md { font-size: 13px; margin-top: 4px; } .rq-md h3 { font-size: 15px; } .rq-md .md-table { font-size: 12px; } .rq-steps { margin: 6px 0 0; padding-left: 26px; display: grid; gap: 4px; font-size: 12px; color: var(--mid); } .rq-steps li { overflow-wrap: anywhere; } .rq-steps b { font-weight: 600; color: var(--text); } .rq-thought { color: var(--text); } .rq-thought p { margin: 0; }
.rq-results { display: grid; gap: 8px; margin-top: 10px; } .rq-results h4 { margin: 0; font-size: 13px; display: flex; align-items: center; gap: 6px; }
.rq-res.ok { border-color: var(--good-border); } .rq-res.no { border-color: var(--bad-border); } .rq-res.ask { border-color: var(--attention-border); } .rq-status.ask { color: var(--attention); }
.rq-notice { margin-left: 4px; padding: 0 6px; border-radius: 999px; background: #FFFFFF; color: var(--request); font-size: 11px; font-weight: 600; }
/* The "Agent" button and its three stages (dec. 236): a single number, that of what waits for the person. */
.request-tray .rq-agent { display: inline-flex; align-items: center; gap: 6px; }
.rq-count { min-width: 18px; padding: 0 6px; border-radius: 999px; background: #FFFFFF; color: var(--request); font-size: 11px; font-weight: 700; line-height: 18px; text-align: center; }
.rq-live { font-size: 11px; opacity: .85; }
.rq-stages.seg { flex-wrap: wrap; } .rq-stages.seg .sb { padding: 8px 4px; } .rq-stages .sb { display: inline-flex; align-items: center; justify-content: center; gap: 6px; white-space: nowrap; }
.rq-num { min-width: 18px; padding: 0 5px; border-radius: 999px; background: #1A2030; color: var(--mid); font-size: 11px; line-height: 18px; } .rq-stages .sb.on .rq-num { background: var(--request); color: #FFFFFF; }
.rq-stage > * + * { margin-top: 12px; } .rq-stage > .rq-review + .rq-review { margin-top: 28px; } .rq-review { display: grid; gap: 10px; } .rq-review h3 { margin: 0; font-size: 14px; display: flex; align-items: center; gap: 6px; }
.bp-action { align-items: center; flex-wrap: wrap; } .bp-action a.button { text-decoration: none; display: inline-flex; align-items: center; } .bp-action span { color: var(--soft); font-size: 13px; margin-right: auto; } .bp-list { gap: 8px; } .bp-list { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; } .bp-list > .dr-item { padding: 16px; border: 1px solid var(--border2); border-radius: 10px; background: var(--card); } .bp-list .sp-row strong { overflow-wrap: anywhere; } .bp-list .dr-diff { max-height: 320px; overflow: auto; }
/* In the panel (440px) neither the diff nor what the agent said stretches the column: the grids use minmax(0, 1fr), the <pre> scrolls inside and a long path is cut (dec. 241). */
.rq-review, .dr-item, .dr-detail, .rq-after, .rq-results, .sp-requests, .sp-run, .sp-repo ul, .sp-batch, .sp-end, .sp-res, .sp-finding, .sp-check { grid-template-columns: minmax(0, 1fr); } .rq-review > *, .dr-item > *, .dr-detail > * { min-width: 0; } .bp-list .sp-row { flex-wrap: wrap; } .bp-list .sp-row code { overflow-wrap: anywhere; }
.sp-agent-select { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; } .sp-agent-select label { display: grid; gap: 4px; font-size: 12px; color: var(--soft); } .sp-agent-select select { width: 100%; }
.sp-totals { display: grid; gap: 2px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 10px; background: var(--card); font-size: 13px; } .sp-totals b { font-size: 15px; } .sp-totals span { color: var(--soft); } .sp-totals small { color: var(--soft); }
.sp-requests { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.sp-request-item { display: flex; gap: 10px; align-items: flex-start; justify-content: space-between; padding: 10px 12px; border: 1px solid var(--border); border-radius: 10px; background: var(--card); } .sp-request-item > div { min-width: 0; } .sp-request-item > .button { flex: none; } .button.rq-again { display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; padding: 0; } @media (pointer: coarse) { .button.rq-again { width: 44px; height: 44px; } } .sp-request-item .sp-text { margin: 0 0 6px; font-size: 13px; } .rq-go { display: inline; padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; overflow-wrap: anywhere; } .rq-go:hover { color: var(--accent); text-decoration: underline; } .rq-go:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 4px; }
.sp-file { display: block; margin-top: 6px; color: var(--soft); overflow-wrap: anywhere; } .chip.sp-business { color: #7DD3FC; border-color: var(--request-in-list); }
.sp-run { padding: 12px; border: 1px solid var(--primary); border-radius: 12px; background: var(--card); display: grid; gap: 8px; } .sp-run .sp-heading { display: flex; justify-content: space-between; align-items: center; gap: 8px; } .sp-run h3 { margin: 0; font-size: 14px; }
.sp-run progress { width: 100%; height: 8px; accent-color: var(--primary); } .sp-repo h4 { margin: 4px 0; font-size: 13px; } .sp-repo ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
.sp-batch { padding: 8px 10px; border: 1px solid var(--border); border-radius: 8px; font-size: 12px; display: grid; gap: 4px; } .sp-batch .sp-heading { display: flex; justify-content: space-between; gap: 8px; }
.rq-decide { margin-top: 12px; padding: 12px; border: 1px solid var(--border2); border-radius: 10px; } .rq-decide p { margin: 0 0 8px; } .rq-commit { display: grid; gap: 4px; min-width: 0; } .rq-commit code { overflow-wrap: anywhere; } .rq-decide .fd-msg { white-space: pre-wrap; overflow-wrap: anywhere; }
.sp-proofs { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--border); } .sp-proofs small { color: var(--soft); } .sp-proof { margin-top: 6px; font-size: 13px; }
.sm { container-type: inline-size; } .sm [hidden] { display: none !important; } .sm p { margin: 0; } .sm small, .sm .lbl { color: var(--mid); } .sm-title { font: 600 16px/1.3 var(--display); color: var(--text); }
.sm-head { display: flex; flex-wrap: wrap; align-items: center; gap: 0 4px; } .sm-head > :first-child { max-width: calc(100% - 40px); } .sm-fold { padding: 6px 0; border: 0; background: none; font: 500 13px/1.4 var(--sans); text-align: left; cursor: pointer; } .sm-see { margin-left: 6px; color: var(--mid); font-weight: 400; text-decoration: underline; text-underline-offset: 3px; } .sm-fold:hover .sm-see { color: var(--text); }
.sm-ask { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px; padding: 0; border: 0; background: none; cursor: pointer; } .sm-ask span { display: flex; align-items: center; justify-content: center; width: 20px; height: 20px; border: 1px solid var(--border-hover); border-radius: 50%; color: var(--light); font: 600 12px/1 var(--sans); } .sm-ask:hover span { border-color: var(--accent); } .sm-ask[aria-expanded=true] span { background: var(--sel-bg); border-color: var(--accent); color: #FFFFFF; }
.sm-help { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 6fr); gap: 14px 28px; margin: 6px 0 12px; padding: 16px 18px; border: 1px solid var(--border2); border-radius: 12px; background: var(--card); color: var(--light); font-size: 13px; line-height: 1.5; } .sm-help > div { display: grid; align-content: start; gap: 9px; } .sm-help b { color: #FFFFFF; font-weight: 600; }
.sm-help ul { list-style: none; margin: 0; padding: 0; display: grid; align-content: start; gap: 2px; } .sm .sm-help li { display: grid; grid-template-columns: 16px minmax(0, 1fr); gap: 10px; padding: 8px 12px; border: 0; border-radius: 8px; } .sm .sm-help li.on { background: var(--sel-bg); }
.sm-ways { display: grid; grid-template-columns: minmax(0, 1fr); gap: 18px; margin: 8px 0 6px; } .sm-way { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; } .sm-way + .sm-way { padding-top: 16px; border-top: 1px solid var(--border); } .sm-ways .fd-action { flex-wrap: wrap; margin-top: 0; } .sm-ways .fd-action > * { flex: none; }
.sm-steps { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; } .sm-steps > div { display: grid; align-content: start; gap: 6px; min-width: 0; overflow-wrap: anywhere; } .sm-steps pre { margin: 0; padding: 9px 12px; border: 1px solid var(--border2); border-radius: 8px; background: var(--panel); color: var(--light); font: 12px/1.6 var(--mono); white-space: pre-wrap; overflow-wrap: anywhere; max-height: 360px; overflow: auto; } .sm-steps pre.copy { border-style: dashed; border-color: var(--border-hover); background: none; } .sm-steps mark { padding: 1px 3px; border-radius: 3px; background: var(--attention-border); color: #FFFFFF; }
.sm-did { display: grid; gap: 2px; padding: 9px 12px; border: 1px solid var(--border2); border-radius: 8px; } .sm-did span { color: var(--text); } .sm-did.sp-well { background: var(--good-bg); border-color: var(--good-border); } .sm-did.sp-wrong { background: var(--bad-bg); border-color: var(--bad-border); } .sm-did.sp-untested { border-color: var(--attention-border); }
.sm-nums { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 20px; color: var(--light); } .sm-nums b { font: 600 18px/1.3 var(--display); }
@container (max-width: 620px) { .sm-help, .sm-steps { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 640px) { .sp-ref { grid-template-columns: minmax(0, 1fr); gap: 2px; } }
.sp-again { display: flex; align-items: center; gap: 8px; margin-top: 8px; font-size: 13px; color: var(--mid); cursor: pointer; } .sp-again input { accent-color: var(--primary); }
.rq-changed { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; padding-bottom: 10px; border-bottom: 1px solid var(--border); font-size: 13px; overflow-wrap: anywhere; } .rq-changed h3, .rq-changed h4, .rq-changed p { margin: 0; } .rq-changed h3 { font-size: 14px; } .rq-changed h4 { font-size: 13px; } .rq-changed ul { margin: 0; padding: 0; list-style: none; display: grid; gap: 6px; } .rq-changed small { color: var(--soft); }
.sp-end { display: grid; gap: 2px; font-size: 13px; } .sp-end span { color: var(--soft); }
.sp-res { display: grid; gap: 8px; padding-top: 12px; border-top: 1px solid var(--border); } .sp-res .sp-heading { display: flex; justify-content: space-between; align-items: center; gap: 8px; } .sp-res h3 { margin: 0; font-size: 14px; } .sp-res small { color: var(--soft); }
.sp-res > .list { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; }
.sp-res > .list > .sp-finding, .sp-res > .list > .sp-check { display: grid; gap: 12px; padding: 16px; border: 1px solid var(--border2); border-radius: 10px; background: var(--card); } .sp-res > .list > .sp-check { gap: 6px; padding: 12px 16px; }
.sp-finding .sp-text { font-size: 15px; font-weight: 600; line-height: 1.4; } .sp-check .sp-text { font-size: 13px; }
.sp-where { margin: 0 0 -8px; color: var(--soft); font-size: 12px; overflow-wrap: anywhere; }
.sp-said { display: grid; gap: 4px; min-width: 0; } .sp-said .lbl { font-size: 12px; } .sp-said p { margin: 0; font-size: 13px; line-height: 1.55; color: var(--light); overflow-wrap: anywhere; } .sp-said code { color: var(--mid); }
.sp-finding .tf { padding: 12px 0 0; font-size: 13px; } .sp-finding .tf summary { color: var(--mid); } .sp-finding .tf summary:hover { color: var(--text); } .sp-finding .fd-action { flex-wrap: wrap; }
.sp-check small { overflow-wrap: anywhere; } .sp-check code { overflow-wrap: anywhere; } .sp-panel h2 { text-transform: none; letter-spacing: 0; color: var(--text); font-size: 16px; }
.sp-test { margin: 6px 0 0; padding: 8px; background: #0B0F17; border-radius: 6px; font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
.sp-goto { cursor: pointer; } .sp-goto:hover { border-color: var(--border2); }
@media (max-width: 640px) { .sp-body, .sp-feat > .chips { margin-left: 0; } .sp-legs thead th:first-child { width: 24%; } .sp-legs thead th:last-child { width: 40%; } .sp-legs thead th { letter-spacing: .02em; } }
.sp-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; } .sp-row .fd-plan { flex: 1 1 100%; margin: 4px 0 0; }
.un-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; }
.un-what { flex: 1 1 320px; min-width: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; font-size: 13px; } .un-what > div { flex: 1 1 100%; color: var(--light); } .un-what small { color: var(--soft); }
.un-arch-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; } .un-arch-row code { overflow-wrap: anywhere; } .un-arch-row small { flex: 1 1 200px; color: var(--soft); }
.un-rec a { color: var(--feat); text-decoration: none; font-weight: 500; } .un-rec a:hover { text-decoration: underline; }
.un-use { display: block; margin-top: 4px; line-height: 1.6; } .un-use a { color: var(--text); } .un-use summary { cursor: pointer; }
.un-cover { display: grid; gap: 8px; margin: 12px 0 0; padding: 0; list-style: none; font-size: 13px; } .un-cover li { display: grid; grid-template-columns: minmax(80px, 140px) minmax(0, 1fr) auto; align-items: center; gap: 12px; } .un-cover small { color: var(--mid); font-variant-numeric: tabular-nums; }
.un-cover + .fd-note { margin: 14px 0; }
.un-bar { height: 8px; border-radius: 4px; background: var(--border2); overflow: hidden; } .un-bar i { display: block; height: 100%; background: var(--good); } .fd-how p + p { margin-top: 8px; } .un-ways td:last-child { text-align: right; } .un-ways .button { white-space: nowrap; } @media (max-width: 720px) { .un-ways, .un-ways tbody, .un-ways tr, .un-ways td { display: block; } .un-ways thead { display: none; } .un-ways tr { padding: 10px 0; border-bottom: 1px solid var(--border); } .io-t.un-ways td { padding: 2px 0; border: 0; } .un-ways td:first-child { font-weight: 600; } .un-ways td:nth-child(3) { color: var(--mid); } .un-ways td:nth-child(3)::after { content: " " attr(data-u); } .io-t.un-ways td:last-child { padding-top: 6px; text-align: left; } } @media (max-width: 560px) { .un-cover li { grid-template-columns: minmax(0, 1fr) auto; } .un-cover .un-bar { grid-column: 1 / -1; grid-row: 2; } }
.un-other { flex: 1 1 100%; max-width: 520px; } .un-action { margin-bottom: 8px; } #un-list { scroll-margin-top: 84px; } .un-ask { flex: 1 1 100%; min-width: 0; margin-top: 6px; } .un-ask .fd-msg { margin: 0 0 8px; }
.un-conf { font-size: 11px; padding: 1px 8px; } .un-run { margin: 0 0 12px; align-items: center; } .un-run small { color: var(--soft); }
.un-code { flex: 1 1 100%; min-width: 0; gap: 8px; } .un-code-head { font-size: 12px; color: var(--light); } .un-code-head small { color: var(--soft); }
.un-pre { margin: 0; max-height: 460px; overflow: auto; padding: 10px 0; border: 1px solid var(--border); border-radius: 8px; background: var(--field-bg); color: var(--light); font: 400 12px/1.5 var(--mono); white-space: pre; tab-size: 2; }
.un-ln { display: inline-block; width: 4.5em; padding-right: 12px; margin-right: 8px; text-align: right; color: var(--soft); border-right: 1px solid var(--border); user-select: none; }
.ar-scroll { overflow-x: auto; }
#architecture .im-card { margin: 0 0 16px; } #architecture .im-card > :last-child { margin-bottom: 0; } #architecture .tabs { margin-bottom: 20px; }
.ar-home { display: flex; flex-wrap: wrap; gap: 16px; margin: 0 0 16px; } #architecture .ar-home > .im-card { flex: 1 1 260px; margin: 0; } #architecture .ar-home > .ar-start { flex: 2 1 460px; } .page .ar-verdict { margin: 0 0 6px; font-size: 18px; font-weight: 600; }
.ar-find { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin: 0 0 16px; } .ar-find input { flex: 1 1 260px; min-width: 0; } .ar-words-list { margin: 0; } #architecture .im-card > .im-what:first-child { margin-top: 0; } .ar-found { display: flex; flex-direction: column; } .ar-found > * { flex: none; } .ar-found > #ar-charts { order: 1; margin-top: 16px; }
.ar-word { display: grid; grid-template-columns: minmax(0, 200px) minmax(0, 1fr) auto; gap: 4px 24px; padding: 16px 0; border-top: 1px solid var(--border); } .ar-word:first-child { border-top: 0; } .ar-word:last-child { padding-bottom: 0; } .ar-word dt { font-size: 15px; font-weight: 600; overflow-wrap: anywhere; } .ar-word dt small { display: block; margin-top: 2px; color: var(--soft); font-size: 12px; font-weight: 400; }
.ar-word dd { min-width: 0; margin: 0; } .page .ar-word dd > p:last-child { margin-bottom: 0; } .ar-take .ar-quiet { padding: 0; } .page .ar-word dd p { max-width: 80ch; margin: 0 0 6px; } .page .ar-word .ar-names { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 8px 0 0; color: var(--mid); font-size: 13px; } .ar-names code { padding: 1px 7px; border: 1px solid var(--border); border-radius: 6px; font-size: 12px; overflow-wrap: anywhere; } .page .ar-word .ar-differ { color: var(--attention); }
.ar-quiet { padding: 4px 0; border: 0; background: none; color: var(--mid); font: inherit; font-size: 13px; cursor: pointer; } .ar-quiet:hover { color: var(--text); text-decoration: underline; } .ar-calm { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; } #architecture .ar-list + .ar-calm { margin-top: 16px; } .ar-calm > div { flex: 1 1 260px; min-width: 0; } .page .ar-calm p { margin: 4px 0 0; } .ar-rules { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; margin: 14px 0 0; padding: 0; list-style: none; }
.ar-rule { min-width: 0; padding: 16px 18px; border: 1px solid var(--border); border-radius: 10px; background: var(--panel); overflow-wrap: anywhere; } .ar-rule.bad { border-color: var(--bad); } .ar-rule-top { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 6px 12px; } .page .ar-rule h3 { flex: 1 1 260px; min-width: 0; margin: 0; font-size: 15px; line-height: 1.4; } .ar-rule-top small { color: var(--soft); line-height: 1.6; } .page .ar-rule .ar-from { margin: 4px 0 0; color: var(--mid); font-size: 13px; }
.ar-sides { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 6px 14px; margin: 12px 0 0; font-size: 13px; } .ar-sides dt { color: var(--soft); line-height: 22px; } .ar-sides dd { display: flex; flex-wrap: wrap; gap: 6px; margin: 0; } .ar-sides dd > * { padding: 1px 8px; border: 1px solid var(--border); border-radius: 6px; font-size: 12px; line-height: 18px; } .ar-toggle[aria-expanded="true"] { border-color: var(--primary); }
.ar-files { margin: 14px 0 0; padding: 14px 0 0; border-top: 1px solid var(--border); } .page .ar-files > .im-what { margin: 0 0 12px; } .ar-files > input { width: 100%; margin: 0 0 12px; } .page .ar-files h4 { margin: 14px 0 4px; color: var(--mid); font: 500 12px/1.5 var(--mono); } .page .ar-files h4:first-child { margin-top: 0; } .ar-files ul { margin: 0; padding: 0; list-style: none; } .ar-files li { padding: 3px 0; } .ar-files li small { color: var(--soft); } .ar-files .fd-more { margin: 14px 0 0; }
@media (max-width: 640px) { .ar-word { grid-template-columns: minmax(0, 1fr); } .ar-take { margin-top: 4px !important; } .ar-word dt small { display: inline; margin-left: 8px; } }
.ar-layers table { min-width: 420px; } .ar-layers td, .ar-layers thead th + th { text-align: right; font-variant-numeric: tabular-nums; } .ar-layers td.own { color: var(--soft); } .ar-broken { color: var(--bad); font-weight: 600; white-space: nowrap; }
.page .list > .ar-row { padding: 14px 0; overflow-wrap: anywhere; } .ar-row p { margin: 8px 0 2px; color: var(--mid); font-size: 13px; } .ar-kind { font-weight: 600; } .ar-chain { margin: 4px 0; padding-left: 22px; } .ar-chain li { margin: 2px 0; }
#architecture > .fd-note { margin: 0 0 16px; } .ar-layers th small { display: block; color: var(--soft); font-weight: 400; } .ar-layers .fd-note, .ar-start .fd-note { margin-top: 12px; } .page .ar-layers .ar-words { min-width: 220px; padding-left: 18px; text-align: left; font-size: 13px; } .ar-rare { padding: 0; border: 0; background: none; color: var(--attention); font: inherit; font-weight: 600; white-space: nowrap; cursor: pointer; } .ar-rare:hover { text-decoration: underline; }
.ar-start ul { margin: 0; padding: 0; list-style: none; } .ar-start li { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; padding: 12px 0; border-top: 1px solid var(--border); } .ar-start li:first-child { border-top: 0; } .ar-start li > div { flex: 1 1 240px; min-width: 0; } .ar-start li small { display: block; color: var(--mid); } .ar-start .button { flex: none; } .ar-dot { flex: none; width: 9px; height: 9px; border-radius: 50%; }
.ar-new { border-color: var(--bad); color: var(--bad); } .ar-define h3 { margin: 20px 0 4px; font-size: 15px; } .ar-define > p { margin: 0 0 8px; } .ar-means { margin: 0 0 12px; padding-left: 20px; } .ar-means li { padding: 2px 0; } .ar-means { color: var(--mid); } .ar-means b { color: var(--text); } .ar-props { display: grid; gap: 14px; margin: 16px 0 0; }
.list > .ar-prop { padding: 18px 20px; border: 1px solid var(--border2) !important; border-radius: 10px; background: var(--panel); } .ar-prop-top { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; } .page .ar-prop h4 { margin: 0; font-size: 16px; } .ar-prop-top .fd-state { margin-left: auto; } .page .ar-is { max-width: 80ch; margin: 8px 0 0; }
.ar-facts { display: grid; grid-template-columns: max-content minmax(0, 80ch); gap: 6px 16px; margin: 14px 0 0; font-size: 13px; } .ar-facts dt { color: var(--soft); } .ar-facts dd { margin: 0; color: var(--mid); }
.ar-opts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(260px, 100%), 1fr)); gap: 12px; margin: 16px 0 0; } .ar-opt { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; padding: 14px 16px; border: 1px solid var(--border); border-radius: 8px; background: var(--card); } .ar-opt.ok { border-color: var(--good-border); } .page .ar-opt p { margin: 0 0 10px; color: var(--mid); } .ar-opt .button { margin-top: auto; }
@media (max-width: 640px) { .ar-prop-top .fd-state { margin-left: 0; } .ar-facts { grid-template-columns: minmax(0, 1fr); gap: 2px; } .ar-facts dd + dt { margin-top: 8px; } } .un-hit { padding-left: 12px !important; border-left: 3px solid var(--primary); background: rgba(110,140,255,.08); } .fd-path { display: inline-flex; align-items: center; gap: 5px; margin-left: 8px; padding: 2px 4px; border: 0; border-radius: 6px; background: none; color: var(--mid); font: inherit; font-size: 13px; vertical-align: middle; cursor: pointer; } .fd-path:hover, .fd-path:focus-visible { color: var(--text); background: rgba(128,140,170,.14); } .fd-each { margin: 0 0 8px; padding-left: 18px; font-size: 13px; color: var(--mid); } .fd-each li { margin: 6px 0; } .fd-each b { color: var(--text); font-weight: 600; } .fd-pick { display: flex; gap: 8px; align-items: flex-start; } .fd-pick input { flex: none; margin-top: 3px; } .fd-route .ch-bb, .fd-gap p .ch-bb, .fd-open .list .ch-bb { margin-left: 8px; }
.ar-do { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 10px 0 0; } .ar-do + .tf, .fd-msg + .tf { margin-top: 12px; } .tf > .ar-do:last-child { margin-bottom: 6px; } .ar-form { margin: 10px 0 0; } @media (max-width: 640px) { .ar-start li > div { flex-basis: calc(100% - 24px); } } .ar-start li.ar-said { display: block; padding-top: 0; border-top: 0; } .page .ar-row .ar-why { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.ar-help { margin: 0 0 8px; padding: 12px 16px; border: 1px solid var(--border); border-radius: 10px; background: var(--card); } .ar-help p { margin: 0 0 4px; } #ar-list, #ar-rules, #ar-define, #ar-baseline { scroll-margin-top: 84px; outline: none; } .ar-yaml { margin: 8px 0 0; padding: 12px; overflow-x: auto; border: 1px solid var(--border); border-radius: 8px; font-size: 12.5px; }
#unassigned .fd-tools select { flex: 0 0 auto; width: auto; max-width: 280px; } #unassigned .sp-heading h3 code { font-size: 14px; }
.ct-sec > summary { cursor: pointer; list-style-position: outside; } .ct-sec > summary h3 { display: inline; margin: 0; font-size: 15px; } .ct-sec > summary small { margin-left: 6px; color: var(--soft); font-weight: 400; font-variant-numeric: tabular-nums; }
.ct-sec[open] > summary { margin-bottom: 10px; } .ct-sec li code { overflow-wrap: anywhere; } .ct-sec h4 small { color: var(--soft); font-weight: 400; }
#contracts h2 { margin-top: 24px; }
${SCHEMA_CSS}${CONTRACTS_CSS}${FIDELITY_CSS}
a.nb { text-decoration: none; }

/* Mapa 3D */
/* Clipped at the sides: the folded panel slides out to the left, and it must not pass over the side menu. */
#app { position: relative; overflow-x: clip; display: grid; grid-template-columns: 280px minmax(0, 1fr) max(260px, min(var(--right, clamp(360px, 36%, 540px)), 100% - 520px)); height: calc(100vh - var(--header-height, 59px) - 57px); min-height: 640px; }
/* Collapsible left panel: fixed (as always), folded (the canvas takes everything) or peeking over the canvas on hovering or focus. */
#m3-left-btn { position: absolute; top: 14px; left: 294px; z-index: 22; width: 36px; padding: 0; justify-content: center; }
#m3-left-btn svg { display: block; }
#m3-border { display: none; position: absolute; top: 0; left: 0; bottom: 0; width: 12px; z-index: 19; }
#app.left-folded { grid-template-columns: minmax(0, 1fr) max(260px, min(var(--right, clamp(360px, 36%, 540px)), 100% - 240px)); }
#app.left-folded #m3-border { display: block; }
#app.left-folded #m3-left-btn { left: 14px; }
#app.left-folded .m3-left { position: absolute; top: 0; left: 0; bottom: 0; width: 280px; z-index: 20; visibility: hidden; transform: translateX(-100%); padding-top: 62px; border-right: 1px solid var(--border); box-shadow: 12px 0 32px rgba(0,0,0,.45); transition: transform .18s ease, visibility 0s linear .18s; }
#app.left-folded.left-peek .m3-left { visibility: visible; transform: none; transition: transform .18s ease, visibility 0s; }
#app.left-folded .m3-bar { left: 60px; }
.m3-bar { padding-left: 46px; }
#app.left-folded .m3-bar { padding-left: 0; }
@media (prefers-reduced-motion: reduce) { #app.left-folded .m3-left, #app.left-folded.left-peek .m3-left { transition: none; } }
.m3-panel { background: var(--panel); overflow-y: auto; padding: 18px 14px; display: flex; flex-direction: column; gap: 22px; min-width: 0; }
.m3-left { border-right: 1px solid #1A1F2B; }
.m3-right { border-left: 1px solid #1A1F2B; padding: 18px 16px; }
.m3-panel section { display: flex; flex-direction: column; gap: 8px; }
.m3-title { display: flex; align-items: baseline; justify-content: space-between; padding: 0 4px 2px; }
.m3-title span { font-size: 12px; color: var(--soft); }
.m3-lbl { padding: 0 4px 2px; }
.m3-help { margin: 0; padding: 0 4px; font-size: 12px; line-height: 1.5; color: var(--soft); }
.m3-finds { position: relative; }
.m3-finds svg { position: absolute; left: 11px; top: 11px; }
.m3-finds input { padding-left: 34px; }
#m3-res { margin-top: 6px; padding: 4px; border: 1px solid #232838; border-radius: 10px; background: var(--card); max-height: 60vh; overflow-y: auto; }
#m3-res .m3-res-count { margin: 2px 6px 4px; font-size: 11px; color: var(--soft); }
#m3-res .empty { margin: 6px; }
#m3-res .btn { margin: 6px 4px 2px; }
.tg { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 36px; padding: 6px 10px; border: 1px solid transparent; border-radius: 8px; background: transparent; color: var(--text); font: 500 13px var(--sans); cursor: pointer; text-align: left; }
.tg:hover { background: var(--hover); }
.tg.off { color: #6B7489; } .tg.off .sw { opacity: .25; }
.ct { margin-left: auto; font: 500 12px var(--sans); color: var(--soft); font-variant-numeric: tabular-nums; }
#m3-types, #m3-brains { display: flex; flex-direction: column; gap: 2px; }
#m3-brains:not(:empty) { padding-bottom: 8px; margin-bottom: 6px; border-bottom: 1px solid var(--border); }
#m3-all { display: flex; gap: 6px; padding: 0 4px 6px; }
.m3-brain { border: 1px solid var(--border); border-radius: 10px; padding: 10px; margin-top: 8px; }
.m3-brain h3 { margin: 0 0 4px; font: 600 14px var(--display); color: var(--text); }
.m3-brain p { margin: 2px 0 8px; font-size: 12px; color: var(--soft); }
.m3-brain .m3-actions { margin-top: 8px; }
#m3-verbs { display: flex; flex-wrap: wrap; gap: 6px; }
.seg { display: flex; padding: 3px; background: #0E1118; border: 1px solid #232838; border-radius: 10px; gap: 2px; }
.sb { flex: 1; min-height: 32px; border: 0; border-radius: 7px; background: transparent; color: var(--mid); font: 500 12px var(--sans); cursor: pointer; padding: 0 6px; }
.sb:hover { color: var(--text); } .sb.on { background: #232A3B; color: #FFFFFF; }
.m3-scale { display: flex; justify-content: space-between; font-size: 12px; color: var(--mid); padding: 0 4px; }
.m3-scale span { color: var(--text); font-variant-numeric: tabular-nums; }
.m3-center { position: relative; min-width: 0; overflow: hidden; background: var(--bg); }
#m3-canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; touch-action: none; cursor: grab; }
.m3-bar { position: absolute; top: 14px; left: 14px; right: 14px; display: flex; gap: 8px; flex-wrap: wrap; pointer-events: none; }
.m3-bar > div { display: flex; gap: 8px; flex-wrap: wrap; pointer-events: auto; }
.m3-bar > div:last-child { margin-left: auto; }
.ov { display: inline-flex; align-items: center; gap: 7px; min-height: 36px; padding: 0 12px; border: 1px solid #262C3A; border-radius: 10px; background: rgba(14,17,24,.86); color: var(--light); font: 500 12px var(--sans); cursor: pointer; backdrop-filter: blur(6px); }
.ov:hover { border-color: var(--border-hover); color: #FFFFFF; } .ov.on { border-color: var(--primary); color: var(--sel-text); }
.m3-guide { position: absolute; left: 14px; bottom: 14px; max-width: calc(100% - 28px); display: flex; gap: 14px; flex-wrap: wrap; padding: 8px 12px; border: 1px solid var(--border); border-radius: 10px; background: rgba(14,17,24,.82); font-size: 12px; color: var(--mid); pointer-events: none; }
.m3-guide b { color: var(--text); font-weight: 500; }
.nb { display: flex; align-items: center; gap: 9px; width: 100%; min-height: 34px; padding: 4px 8px; border: 0; border-radius: 8px; background: transparent; color: var(--light); font: 400 13px var(--sans); cursor: pointer; text-align: left; }
.nb:hover { background: var(--hover); color: #FFFFFF; }
.short { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vb { margin-left: auto; font: 500 11px var(--sans); color: var(--soft); white-space: nowrap; }
#m3-detail { display: flex; flex-direction: column; gap: 18px; }
.m3-empty { display: flex; flex-direction: column; gap: 14px; padding: 6px 4px; }
.m3-empty p { margin: 0; font-size: 14px; line-height: 1.55; color: #C9CFDB; }
.m3-brain-count { cursor: default; min-height: 28px; } .m3-brain-count .vb { white-space: normal; text-align: right; }
.m3-sub { margin-top: 8px; }
.m3-box { display: flex; flex-direction: column; gap: 6px; padding: 14px; border: 1px solid var(--border); border-radius: 12px; background: var(--card); }
/* Pieces no relation joins to another: said up front, with the attention border of a known gap. */
.m3-loose { border-color: var(--attention-border); } .m3-loose p { margin: 0; font-size: 13px; }
.m3-loose .lbl, .m3-out .lbl { display: flex; align-items: center; gap: 8px; } .m3-out p { margin: 0; font-size: 13px; } .m3-out code { overflow-wrap: anywhere; } .m3-out .nb { display: flex; flex-direction: column; align-items: flex-start; gap: 0; } .m3-out .nb .short, .m3-out .nb .vb { max-width: 100%; margin: 0; white-space: normal; overflow: visible; overflow-wrap: anywhere; text-align: left; } .m3-loose .lbl .ct, .m3-out .lbl .ct { text-transform: none; letter-spacing: 0; }
.m3-loose-type { display: flex; flex-direction: column; gap: 4px; margin-top: 6px; }
.m3-head { display: flex; flex-direction: column; gap: 8px; padding: 0 4px; }
.m3-type { display: flex; align-items: center; gap: 8px; } .m3-type .lbl { color: var(--mid); }
.m3-pinned { margin-left: auto; font-size: 11px; color: var(--sel-text); border: 1px solid #36457A; border-radius: 999px; padding: 2px 8px; }
.m3-name { margin: 0; font-size: 22px; font-weight: 600; line-height: 1.2; word-break: break-word; color: var(--text); text-transform: none; letter-spacing: -0.01em; }
.m3-summary { margin: 0; font-size: 13px; color: var(--mid); }
.m3-stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.m3-stats div { padding: 10px; border: 1px solid var(--border); border-radius: 10px; background: var(--card); }
.m3-stats b { display: block; font: 600 22px var(--display); }
.m3-stats span { font-size: 11px; color: var(--soft); }
.m3-actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.m3-actions .wide { grid-column: 1 / -1; }
.m3-links { display: flex; flex-direction: column; gap: 6px; padding: 0 4px; font-size: 13px; }
#m3-detail h3.lbl { padding: 0 4px 6px; display: flex; align-items: center; gap: 7px; }
#m3-detail h3.lbl .ct { margin-left: auto; font: 500 11px var(--sans); color: var(--soft); text-transform: none; letter-spacing: 0; }
#m3-detail .m3-tabs { display: flex; flex-wrap: wrap; gap: 6px; padding: 0 4px 10px; }
.m3-tab { display: flex; align-items: center; gap: 6px; min-height: 30px; padding: 4px 10px; border: 1px solid var(--border); border-radius: 999px; background: transparent; color: var(--mid); font: 500 12px var(--sans); cursor: pointer; }
.m3-tab:hover { background: var(--hover); color: #FFFFFF; }
.m3-tab.on { background: var(--card); color: var(--text); }
.m3-tab .ct { font-size: 11px; color: var(--soft); }
.m3-group { display: flex; flex-direction: column; border-left: 2px solid transparent; padding-left: 4px; }
.m3-group .btn { margin: 6px 4px 0; }
.pc { flex: none; width: 9px; height: 9px; border-radius: 3px; display: inline-block; }
.m3-brain h3 .pc { margin-right: 7px; }
.mc { flex: none; max-width: 90px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-left: 6px; padding: 1px 7px; border: 1px solid; border-radius: 999px; font: 600 10px var(--sans); }
.nb .vb { flex: none; }
#m3-handle { position: absolute; top: 0; right: 0; bottom: 0; width: 8px; z-index: 5; cursor: col-resize; touch-action: none; }
#m3-handle::after { content: ""; position: absolute; top: 0; bottom: 0; right: 0; width: 2px; background: transparent; }
#m3-handle:hover::after, #m3-handle.on::after { background: var(--svc); }

${CHANGES_CSS}
${SPOTLIGHT_CSS}
@media (max-width: 900px) {
  .card > .text { flex-basis: 100%; }
  #app { grid-template-columns: 1fr; grid-template-rows: auto 70vh auto; height: auto; }
  #m3-handle, #m3-left-btn, #m3-border, #app.left-folded #m3-border { display: none; }
  #app.left-folded { grid-template-columns: 1fr; }
  #app.left-folded .m3-left { position: static; width: auto; padding-top: 18px; visibility: visible; transform: none; box-shadow: none; }
  .m3-bar, #app.left-folded .m3-bar { padding-left: 0; left: 14px; }
  .m3-left, .m3-right, .right { border: 0; border-bottom: 1px solid #1A1F2B; }
  .header-tools { margin-left: 0; justify-content: flex-start; }
}
${PIECES_CSS}${CASE_CSS}${SHELL_CSS}${PATH_CSS}${NEURON_CSS}${BACK_CSS}${STALE_CSS}${ELSEWHERE_CSS}
</style>
</head>
<body>
<header id="header">
  ${MENU_OPENER}
  <a class="mark" id="mark" href="#/"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#9DB4FF" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="6" cy="7" r="2.2"></circle><circle cx="18" cy="6" r="1.6"></circle><circle cx="12" cy="17" r="3"></circle><path d="M7.8 8.4l2.6 6M16.8 7.2l-3.4 7.4M8.2 7l8.2-.8"></path></svg>FlowBrain</a>
  <select id="shell-project" class="hidden" ${attr("aria-label", "Project", "Proyecto")}></select>
  ${BACK_HTML}
  <button type="button" id="find-btn" class="btn"><span ${bilingual("Search a piece, rule, file or change", "Buscar una pieza, regla, archivo o cambio")}</span><kbd>Ctrl K</kbd></button>
  <select id="shell-brain" class="hidden" ${attr("aria-label", "Brain", "Cerebro")}></select>
  <div class="header-tools">
    ${STALE_HTML}
    ${ELSEWHERE_HTML}
    ${LOCALE_SWITCH}
    <span id="request-tray" class="request-tray"></span>
  </div>
</header>
<aside id="request-panel" class="sp-panel" ${attr("aria-label", "Agent", "Agente")}></aside>
<div id="agent-resize" class="sp-resize" role="separator" aria-orientation="vertical" tabindex="0" ${attr("aria-label", "Width of the agent panel: drag it or use the arrows", "Ancho del panel del agente: arrastralo o usá las flechas")}></div>
${MENU_HTML}
<div id="home" class="page hidden"></div>
<div id="product" class="page hidden"></div>
<div id="impact" class="page hidden"></div>
<div id="fidelity" class="page hidden"></div>
<div id="specs" class="page hidden"></div>
<div id="unassigned" class="page hidden"></div>
<div id="architecture" class="page hidden"></div>
<div id="contracts" class="page hidden"></div>
<div id="drafts" class="page hidden"></div>
<div id="changes" class="page hidden"></div>
<div id="map-bar" class="hidden"><div id="map-from"></div><div id="presets" class="hidden"></div></div>
<div id="app" class="hidden">
  <button type="button" id="m3-left-btn" class="ov" aria-controls="m3-left" aria-expanded="true" aria-keyshortcuts="Control+B Meta+B"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"></rect><path d="M9.5 4v16"></path></svg></button>
  <div id="m3-border" aria-hidden="true"></div>
  <aside id="m3-left" class="m3-panel m3-left" ${attr("aria-label", "Search and filters", "Búsqueda y filtros")}>
    <div class="m3-finds">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#8A93A6" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="M20 20l-3.5-3.5"></path></svg>
      <input id="m3-find" type="search" ${attr("placeholder", "Search table, endpoint, feature…", "Buscar tabla, endpoint, funcionalidad…")} ${attr("aria-label", "Search node", "Buscar nodo")} autocomplete="off">
      <div id="m3-res" class="hidden"></div>
    </div>
    <section>
      <div class="m3-title"><h2 class="lbl" ${bilingual("What is shown", "Qué se ve")}</h2><span id="m3-vis"></span></div>
      <div id="m3-brains"></div>
      <div id="m3-all"></div>
      <div id="m3-types"></div>
      <div id="m3-hidden"></div>
    </section>
    <section>
      <h2 class="lbl m3-lbl" ${bilingual("Relations", "Relaciones")}</h2>
      <div id="m3-verbs"></div>
    </section>
    <section>
      <h2 class="lbl m3-lbl" ${bilingual("Dot size by", "Tamaño del punto según")}</h2>
      <div id="m3-size" class="seg" role="group" ${attr("aria-label", "Size by", "Tamaño según")}></div>
      <label for="m3-scale" class="m3-scale"><span ${bilingual("Scale", "Escala")}</span> <span id="m3-scale-txt">0.6×</span></label>
      <input id="m3-scale" type="range" min="0.4" max="2.4" step="0.1" value="0.6">
    </section>
    <section>
      <h2 class="lbl m3-lbl" ${bilingual("Pulses", "Impulsos")}</h2>
      <label for="m3-int" class="m3-scale"><span ${bilingual("Intensity", "Intensidad")}</span> <span id="m3-int-txt">40%</span></label>
      <input id="m3-int" type="range" min="0" max="100" step="5" value="40">
    </section>
    <section id="m3-lines-sec">
      <h2 class="lbl m3-lbl" ${bilingual("Lines between brains", "Líneas entre cerebros")}</h2>
      <label for="m3-lines" class="m3-scale"><span ${bilingual("Opacity", "Opacidad")}</span> <span id="m3-lines-txt">60%</span></label>
      <input id="m3-lines" type="range" min="0" max="100" step="5" value="60">
    </section>
    <section>
      <h2 class="lbl m3-lbl" ${bilingual("Group by", "Agrupar por")}</h2>
      <div id="m3-group" class="seg" role="group" ${attr("aria-label", "Group by", "Agrupar por")}></div>
      <p class="m3-help" ${bilingual("Defines which nodes are “children” of which. Dragging or separating a node takes all its children along.", "Define qué nodos son “hijos” de cuál. Al arrastrar o separar un nodo, se lleva a todos sus hijos.")}</p>
    </section>
    <section>
      <h2 class="lbl m3-lbl" ${bilingual("Labels", "Etiquetas")}</h2>
      <div id="m3-label" class="seg" role="group" ${attr("aria-label", "Labels", "Etiquetas")}></div>
    </section>
  </aside>
  <main class="m3-center">
    <canvas id="m3-canvas" role="img" ${attr("aria-label", "3D map of the brains: drag to rotate, scroll to zoom, drag a node to move it with its children", "Mapa 3D de los cerebros: arrastrá para rotar, rueda para acercar, arrastrá un nodo para moverlo con sus hijos")}></canvas>
    <div class="m3-bar">
      <div>
        <button type="button" class="ov" data-action="explode"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 3v5M12 16v5M3 12h5M16 12h5M5.6 5.6l3 3M15.4 15.4l3 3M5.6 18.4l3-3M15.4 8.6l3-3"></path></svg><span ${bilingual("Separate groups", "Separar grupos")}</span></button>
        <button type="button" class="ov" data-action="relayout"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"></path></svg><span ${bilingual("Rearrange", "Reorganizar")}</span></button>
        <button type="button" class="ov" data-action="recenter"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="3"></circle><path d="M12 2v4M12 18v4M2 12h4M18 12h4"></path></svg><span ${bilingual("Center", "Centrar")}</span></button>
      </div>
      <div>
        <button type="button" class="ov on" id="m3-drag" aria-pressed="true" data-action="drag"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="7" cy="7" r="3"></circle><circle cx="17" cy="15" r="2"></circle><circle cx="10" cy="18" r="1.6"></circle><path d="M9 9.5l6.5 4M8 10l1.6 6.2"></path></svg><span ${bilingual("Drag with children", "Arrastrar con hijos")}</span></button>
        <button type="button" class="ov on" id="m3-rot" aria-pressed="true" data-action="rot"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><ellipse cx="12" cy="12" rx="9" ry="4"></ellipse><path d="M17 6.5l2.5 1.5-1.2 2.6"></path></svg><span ${bilingual("Spin", "Girar")}</span></button>
        <button type="button" class="ov on" id="m3-imp" aria-pressed="true" data-action="imp"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 2L4 14h7l-1 8 9-12h-7z"></path></svg><span ${bilingual("Pulses", "Impulsos")}</span></button>
      </div>
    </div>
    <div class="m3-guide"><span><b ${bilingual("Drag background", "Arrastrar fondo")}</b> <span ${bilingual("rotates", "rota")}</span></span><span><b ${bilingual("Wheel", "Rueda")}</b> <span ${bilingual("zooms", "acerca")}</span></span><span><b ${bilingual("Drag node", "Arrastrar nodo")}</b> <span ${bilingual("moves it with its children", "lo mueve con sus hijos")}</span></span><span class="solo-multi"><b ${bilingual("Drag the name", "Arrastrar el nombre")}</b> <span ${bilingual("moves the whole brain", "mueve el cerebro entero")}</span></span><span><b>Shift</b> <span ${bilingual("moves only the node", "mueve solo el nodo")}</span></span><span><b ${bilingual("Double click", "Doble clic")}</b> <span ${bilingual("focuses", "enfoca")}</span></span></div>
    <div id="m3-handle" role="separator" aria-orientation="vertical" tabindex="0" ${attr("title", "Drag to change the width of the detail (double click: original width; with the keyboard, arrows)", "Arrastrá para cambiar el ancho del detalle (doble clic: ancho original; con el teclado, las flechas)")} ${attr("aria-label", "Width of the detail", "Ancho del detalle")}></div>
  </main>
  <aside class="m3-panel m3-right"><div id="m3-detail"></div></aside>
</div>
<script type="application/json" id="data">${jsonInScript(data)}</script>
<script>${safeInScript(LOCALE_JS)}</script>
<script>${safeInScript(GRAPH3D_JS)}</script>
<script>${safeInScript(FILTERS_JS)}</script>
<script>${safeInScript(SPOTLIGHT_JS)}</script>
<script>${safeInScript(REQUEST_JS)}</script>
<script>${safeInScript(BLOCKS_JS)}</script>
<script>${safeInScript(PRODUCT_JS)}</script>
<script>${safeInScript(SCREENS_JS)}</script>
<script>${safeInScript(FIDELITY_JS)}</script>
<script>window.FLOWBRAIN_TESTS_GUIDE=${jsonInScript(TESTS_GUIDE)};
${safeInScript(SPECS_JS)}</script>
<script>${safeInScript(UNASSIGNED_JS)}</script>
<script>${safeInScript(ARCHITECTURE_JS)}</script>
<script>${safeInScript(SCHEMA_JS)}</script>
<script>${safeInScript(CONTRACTS_JS)}</script>
<script>${safeInScript(DRAFTS_JS)}</script>
<script>${safeInScript(CHANGES_TEXTS_JS)}</script>
<script>${safeInScript(CHANGES_MAP_JS)}</script>
<script>${safeInScript(CHANGES_JS)}</script>
<script>${safeInScript(PIECES_JS)}</script>
<script>${safeInScript(CASE_JS)}</script>
<script>${safeInScript(PATH_JS)}</script>
<script>${safeInScript(NEURON_JS)}</script>
<script>${safeInScript(SHELL_JS)}</script>
<script>${safeInScript(BACK_JS)}</script>
<script>${safeInScript(STALE_JS)}</script>
<script>${safeInScript(ELSEWHERE_JS)}</script>
<script>${safeInScript(MAP_JS)}</script>
</body>
</html>
`;
}
