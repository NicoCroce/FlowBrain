import { profileNotices, profileSummary } from "./profile.js";
import { parseLegacyYaml } from "../legacy-yaml.js";
import { cmp } from "../canonical.js";
import { unresolvedDispatches, READS_ERROR_PATH, READS_WRAPPER, METHODS_WITH_WRAPPER, errorHandlingRoles } from "../features.js";
import { screenCalls, unresolvedCalls, type UnresolvedParams } from "./code.js";
import type { Context } from "./context.js";
import { QueryError, normalize, pathMatches } from "./tools.js";
import { CONFIDENCE_BY_ORIGIN, originConfidence, filesFidelity, ORIGIN_MEANING } from "./fidelity.js";

/**
 * Coverage of a brain's index: how much of what is in the code ended up connected. It is the number that whoever completes
 * the index (a person, or a model that writes extractors) has to raise, and the one that warns when something
 * breaks. The controls (`checks.yaml`, at the root of the brain) are facts verified by hand that must keep coming out.
 *
 * ```yaml
 * controls:
 *   - { type: endpoint, method: POST, path: "/api/login" }
 *   - { type: screen, path: "/login" }
 *   - { type: call, file: "src/features/auth/api.ts", method: POST, path: "/login" }
 *   - { type: trace, endpoint: "POST /api/login", table: "user", note: "login updates the user's token" }
 *   - { type: reaches, screen: "/login", method: POST, path: "/login", note: "the trace of a front: screen → call" }
 * ```
 */
export const CHECKS_FILE = "checks.yaml";

export interface Control {
  type: "endpoint" | "screen" | "call" | "trace" | "reaches";
  screen?: string;
  method?: string;
  path?: string;
  file?: string;
  endpoint?: string;
  table?: string;
  note?: string;
}

export function readChecks(text: string): { controls: Control[]; malformed: string[] } {
  const controls: Control[] = [], malformed: string[] = [];
  let doc: unknown;
  try {
    doc = parseLegacyYaml(text);
  } catch (e) {
    return { controls: controls, malformed: [`${CHECKS_FILE}: invalid YAML (${(e as Error).message.split("\n")[0]})`] };
  }
  const t = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  const list = (doc as { controls?: unknown } | null)?.controls;
  (Array.isArray(list) ? list : []).forEach((x: Record<string, unknown>, i) => {
    const c = { type: t(x?.["type"]), screen: t(x?.["screen"]), method: t(x?.["method"])?.toUpperCase(), path: t(x?.["path"]), file: t(x?.["file"]), endpoint: t(x?.["endpoint"]), table: t(x?.["table"]), note: t(x?.["note"]) };
    const ok =
      (c.type === "endpoint" && c.method && c.path) || (c.type === "screen" && c.path) || (c.type === "call" && c.file && c.method && c.path) || (c.type === "trace" && c.endpoint && /^[A-Za-z]+ \//.test(c.endpoint) && c.table) || (c.type === "reaches" && c.screen && c.method && c.path?.startsWith("/"));
    if (ok) controls.push(Object.fromEntries(Object.entries(c).filter(([, v]) => v !== undefined)) as unknown as Control);
    else malformed.push(`control ${i + 1}: unknown type or missing fields (${JSON.stringify(x).slice(0, 120)})`);
  });
  return { controls: controls, malformed: malformed };
}

export interface BriefExtractorReport {
  repo: string;
  extractor: string;
  error?: string;
  accepted: Record<string, number>;
  rejected: number;
  reasons: string[];
  before?: number;
  drop?: true;
  /** Not run: new or changed without approval, or without sandbox and not accepted. `notice` says how to unblock it. */
  blocked?: "unapproved" | "no_sandbox";
  notice?: string;
  /** Did not run, but the last output of an approved version was used. */
  previous?: true;
}

/** What a repo's listing did not read (`_build/listing/<repo>.json`): no git, large or minified files, skipped folders. */
export interface BriefListing {
  repo: string;
  source: "git" | "disk";
  omitted: { folders: Array<{ folder: string; files?: number }>; names: string[]; symlinks: string[]; large: string[]; minified: string[] };
  notices: string[];
}

export interface CoverageParams extends UnresolvedParams {
  controls?: Control[];
  extractors?: BriefExtractorReport[];
  listings?: BriefListing[];
}

const pct = (n: number, total: number) => (total ? Math.round((1000 * n) / total) / 10 : null);

export function coverage(ctx: Context, p: CoverageParams = {}) {
  const ix = ctx.code;
  if (!ix) throw new QueryError("invalid_parameter", "there is no code index: run `flowbrain index <repo>` and `flowbrain compile`");
  const r = unresolvedCalls(ctx, { limit: 0, ...(p.declared ? { declared: p.declared } : {}) });
  const side = (r as { callerSide?: { screens?: number; screensWithoutCalls?: number; featuresWithoutCalls?: unknown[]; httpWithoutPath: { total: number } } }).callerSide;
  const pending = ix.pendingCalls.filter((l) => l.call);
  let joined = 0;
  for (const xs of ix.endpointCall.values()) joined += xs.length;
  const http = joined + pending.length, withoutPath = side?.httpWithoutPath.total ?? 0;
  const withMethod = r.endpoints - r.noMethod.total;

  // ---------- Controls: facts verified by hand that must keep coming out ----------
  const endpoints = ctx.graph.nodes.filter((n) => n.type === "endpoint");
  const epOf = (method: string, path: string) => endpoints.find((n) => String(n.attributes["method"]).toUpperCase() === method && pathMatches(String(n.attributes["path"]), path) && String(n.attributes["path"]).split("/").length === path.split("/").length);
  // A control's path can be the front's (`/login`) or the full one (`/api/login`): it is enough that one ends with
  // the other, segment by segment.
  const equal = (a: string, b: string) => {
    const x = a.split("/").filter(Boolean), y = b.split("/").filter(Boolean), k = Math.min(x.length, y.length);
    return k > 0 && (pathMatches(x.slice(-k).join("/"), y.slice(-k).join("/")) || pathMatches(y.slice(-k).join("/"), x.slice(-k).join("/")));
  };
  const satisfies = (c: Control): boolean => {
    if (c.type === "endpoint") return !!epOf(c.method!, c.path!);
    if (c.type === "screen") return ctx.graph.nodes.some((n) => n.type === "screen" && n.attributes["path"] === c.path);
    if (c.type === "call") {
      const inFile = (ev: string) => ev.replace(/#L\d+$/, "").endsWith(c.file!);
      if (pending.some((l) => inFile(l.evidence) && l.call!.method === c.method && !!l.call!.path && equal(l.call!.path, c.path!))) return true;
      for (const [ep, xs] of ix.endpointCall) {
        const n = ctx.node.get(ep);
        if (n && String(n.attributes["method"]).toUpperCase() === c.method && equal(String(n.attributes["path"]), c.path!) && xs.some((x) => inFile(x.evidence))) return true;
      }
      return false;
    }
    if (c.type === "reaches") {
      return ctx.graph.nodes.filter((n) => n.type === "screen" && n.attributes["path"] === c.screen).some((n) => screenCalls(ctx, n.id).some((l) => l.method === c.method && equal(l.path, c.path!)));
    }
    const [method, ...rest] = c.endpoint!.split(" ");
    const ep = epOf(method!.toUpperCase(), rest.join(" "));
    const table = normalize(c.table!);
    return !!ep && ix.walker.fromEndpoint(ep.id).steps.some((x) => x.touches.some((t) => (t.verb === "reads_from" || t.verb === "writes_to") && [t.to, t.to.replace(/^table-/, ""), ctx.node.get(t.to)?.name ?? ""].some((k) => normalize(k) === table)));
  };
  const fail = (p.controls ?? []).filter((c) => !satisfies(c));
  const tables = ctx.graph.nodes.filter((n) => n.type === "table");
  const withoutColumns = tables.filter((n) => !(n.attributes["columns"] as unknown[] | undefined)?.length).sort((a, b) => (a.name < b.name ? -1 : 1));
  const extractors = p.extractors ?? [];
  // Dynamic dispatches (generic executors, handlers, strategies, buses): how many there are and how many were left
  // unresolved. Unresolved, the walk is cut there with a notice instead of opening every implementation.
  let dispatchesTotal = 0;
  for (const e of ix.structure.values()) dispatchesTotal += new Set(e.invokes.filter((i) => i.dispatch).map((i) => `${i.from}\u0000${i.line}\u0000${i.dispatch!.by}`)).size;
  const unresolvedDispatchList = unresolvedDispatches(ix.structure);
  const notices = [
    ...(unresolvedDispatchList.length ? [`${unresolvedDispatchList.length} dynamic dispatches unresolved (a call through an interface or callable with several implementations whose target depends on the caller): teach them with an extractor (dispatch/binding) or calls.yaml; see fidelity`] : []),
    ...extractors.filter((e) => e.blocked).map((e) => `${e.notice ?? `extractor ${e.repo}/${e.extractor} did not run (${e.blocked})`}${e.previous ? "; meanwhile its last approved output is used" : "; nothing it declares is in the index"}`),
    ...extractors.filter((e) => e.error).map((e) => `extractor ${e.repo}/${e.extractor} did not run: ${e.error}`),
    ...extractors.filter((e) => e.drop).map((e) => `extractor ${e.repo}/${e.extractor} returned much less than last time (${e.before} before): the code changed and it may be outdated`),
    ...extractors.filter((e) => e.rejected).map((e) => `extractor ${e.repo}/${e.extractor} had ${e.rejected} rejected items: ${e.reasons[0] ?? ""}`),
    ...(fail.length ? [`${fail.length} of ${(p.controls ?? []).length} checks no longer pass: something that was verified stopped showing up`] : []),
    ...profileNotices(ctx.profiles ?? []),
  ];
  // External effects (SDKs, libraries, third-party APIs): those the index could not classify are the analysis's job.
  const effects = { total: 0, unclassified: [] as string[] };
  for (const [file, d] of ix.byFile) {
    effects.total += d.effects ?? 0;
    for (const s of d.unclassified ?? []) effects.unclassified.push(`${file}#L${s.line} ${s.dependency}`);
  }
  // Failure path (`on_failure`): how many calls are failure-only, how many pieces are error handling and in which
  // files it cannot be read (a language without a reader: an extractor says so).
  const roles = errorHandlingRoles(ix.structure);
  const error = { calls: 0, onFailure: 0, noReader: [] as string[] };
  for (const [file, e] of ix.structure) {
    error.calls += e.invokes.length;
    error.onFailure += e.invokes.filter((i) => i.onFailure).length;
    if (e.invokes.length && !READS_ERROR_PATH.test(file) && !e.invokes.some((i) => i.onFailure)) error.noReader.push(file);
  }
  // Wrapping (`wraps`): how many HTTP endpoints have middleware/guards in sight, how many endpoints each piece wraps
  // and in which files it cannot be read (a language without a reader: an extractor declares it).
  const env = { endpoints: 0, withWrapper: 0, noReader: [] as string[] };
  const pieces = new Map<string, { name: string; role: string; ev: string; endpoints: number }>();
  for (const n of ctx.graph.nodes) {
    if (n.type !== "endpoint" || !METHODS_WITH_WRAPPER.has(String(n.attributes["method"] ?? "").toUpperCase())) continue;
    env.endpoints++;
    const ws = ix.wrappers.get(n.id);
    if (ws) env.withWrapper++;
    for (const w of ws ?? []) {
      const k = `${w.name}\u0000${w.evidence}`;
      const x = pieces.get(k) ?? pieces.set(k, { name: w.name, role: w.role, ev: w.evidence, endpoints: 0 }).get(k)!;
      x.endpoints++;
    }
    const file = String(n.attributes["evidence"] ?? "").replace(/#L\d+$/, "");
    if (!ws && file && !READS_WRAPPER.test(file) && !env.noReader.includes(file)) env.noReader.push(file);
  }
  if (env.noReader.length) notices.push(`${env.noReader.length} files serve HTTP endpoints in a language whose middleware, guards and interceptors FlowBrain cannot read: declare what wraps them with an extractor (wraps); see \`flowbrain fidelity --signal wrapper\``);
  if (error.noReader.length) notices.push(`${error.noReader.length} files in a language whose error path (catch/except/rescue) FlowBrain cannot read: what they call only on failure shows as flow steps; mark it with an extractor (on_failure); see \`flowbrain fidelity --signal errors\``);
  if (effects.unclassified.length) notices.push(`${effects.unclassified.length} calls to third-party dependencies the index could not classify as an external effect: classify them with an extractor (effects) or remove them (remove); see \`flowbrain fidelity --signal effects\``);
  // What each repo's listing did not read: no git (what .gitignore would ignore gets in), large or minified files,
  // skipped folders with a generic name. Never a silent cap.
  const listings = p.listings ?? [];
  for (const l of listings) for (const a of l.notices) notices.push(`${l.repo}: ${a}`);
  // What the parser could not read of each file (dec. 278): broken syntax, unresolved imports of the repo, paths or
  // prefixes that cannot be evaluated. Each file with its line, not trimmed.
  const reading: Record<"syntax" | "import" | "path" | "prefix", string[]> = { syntax: [], import: [], path: [], prefix: [] };
  for (const [file, e] of [...ix.structure.entries()].sort((a, b) => cmp(a[0], b[0]))) for (const h of e.readIssues ?? []) reading[h.type].push(`${file}#L${h.line}: ${h.detail}`);
  const READ_ISSUE_LABELS = { syntax: "syntax errors (the file was read only in part)", import: "imports of the repo that do not resolve (what they bring is not linked)", path: "route paths that could not be read (no endpoint for them)", prefix: "mount prefixes that could not be read or routers never mounted (their routes may lack a prefix)" };
  for (const [t, xs] of Object.entries(reading) as Array<[keyof typeof reading, string[]]>) {
    const n = new Set(xs.map((x) => x.slice(0, x.indexOf("#L")))).size;
    if (xs.length) notices.push(`${n} ${n === 1 ? "file has" : "files have"} ${xs.length} ${READ_ISSUE_LABELS[t]}; see \`readIssues.${t}\` and \`flowbrain fidelity --signal readIssues\``);
  }
  // Confidence (dec. 298): where each relation the graph asserts comes from. Kept apart from the percentages above, which
  // say how much was read and connected: 100% connected by extractors is not the same as 100% read by the parser.
  const byOrigin: Record<string, number> = {};
  for (const a of filesFidelity(ctx).files) for (const [o, n] of Object.entries(a.byOrigin)) byOrigin[o] = (byOrigin[o] ?? 0) + n;
  const confidence = {
    value: originConfidence(byOrigin),
    byOrigin: Object.fromEntries(Object.entries(byOrigin).sort((a, b) => b[1] - a[1] || cmp(a[0], b[0])).map(([o, n]) => [o, { relations: n, weight: CONFIDENCE_BY_ORIGIN[o] ?? 0.5, what: ORIGIN_MEANING[o] ?? o }])),
    note: "coverage (the percentages above) says how much was read and linked; confidence says how sure the linked relations are, by origin. Read both",
  };
  return {
    tool: "coverage",
    confidence: confidence,
    // On the calling side (a front, or a service that consumes another).
    screens: side?.screens !== undefined ? { total: side.screens, withCalls: side.screens - (side.screensWithoutCalls ?? 0), pct: pct(side.screens - (side.screensWithoutCalls ?? 0), side.screens) } : null,
    featuresWithoutCalls: side?.featuresWithoutCalls?.length ?? 0,
    httpCalls: { total: http, withPath: http - withoutPath, pct: pct(http - withoutPath, http) },
    // On the serving side.
    endpoints: { total: r.endpoints, withMethod: withMethod, pctWithMethod: pct(withMethod, r.endpoints), reachTable: withMethod - r.notReachingTable, pctReachTable: pct(withMethod - r.notReachingTable, r.endpoints) },
    endpointsWithUnresolvedCalls: r.withUnresolvedCalls,
    unresolvedCalls: r.unresolvedTotal,
    dispatches: {
      total: dispatchesTotal,
      unresolved: unresolvedDispatchList.length,
      examples: unresolvedDispatchList.slice(0, 10).map((d) => `${d.file}#L${d.line} ${d.from}: ${d.call} (${d.candidates} implementations${d.reason === "variable" ? ", unresolved variable" : ", caller does not say what it passes"})`),
    },
    externalEffects: { total: effects.total, classified: effects.total - effects.unclassified.length, pct: pct(effects.total - effects.unclassified.length, effects.total), unclassified: effects.unclassified.slice(0, 20) },
    wrapper: {
      endpoints: env.endpoints,
      withWrapper: env.withWrapper,
      pct: pct(env.withWrapper, env.endpoints),
      pieces: [...pieces.values()].sort((a, b) => b.endpoints - a.endpoints || cmp(a.ev, b.ev)).map((w) => `${w.name} (${w.role}) ${w.ev}: ${w.endpoints} endpoints`),
      noReader: env.noReader.sort(cmp),
    },
    errorPath: { calls: error.calls, onFailure: error.onFailure, handlers: [...roles].sort(cmp).slice(0, 20), totalHandlers: roles.size, noReader: error.noReader.sort(cmp) },
    tableAccesses: { total: ix.accesses.total, withColumns: ix.accesses.withColumns, pct: pct(ix.accesses.withColumns, ix.accesses.total) },
    // Tables with their definition (columns): the missing ones are an ORM or a convention that must be taught with an extractor.
    tables: { total: tables.length, withColumns: tables.length - withoutColumns.length, pct: pct(tables.length - withoutColumns.length, tables.length), noColumns: withoutColumns.slice(0, 30).map((n) => n.name) },
    extractors: extractors.map((e) => ({ extractor: `${e.repo}/${e.extractor}`, accepted: Object.fromEntries(Object.entries(e.accepted).filter(([, n]) => n)), rejected: e.rejected, ...(e.error ? { error: e.error } : {}), ...(e.drop ? { drop: true } : {}), ...(e.blocked ? { blocked: e.blocked } : {}), ...(e.previous ? { previous: true } : {}) })),
    controls: { total: (p.controls ?? []).length, fail: fail },
    // The profile of each repo and the recognized frameworks: rules with their matches, coverage and validity (dec. 285-287).
    ...(ctx.profiles?.length ? { profile: profileSummary(ctx.profiles) } : {}),
    ...(Object.values(reading).some((x) => x.length) ? { readIssues: Object.fromEntries(Object.entries(reading).filter(([, x]) => x.length)) } : {}),
    ...(listings.length
      ? {
          unreadFiles: listings.map((l) => ({
            repo: l.repo,
            listing: l.source,
            large: l.omitted.large,
            minified: l.omitted.minified,
            skippedFolders: l.omitted.folders.map((c) => (c.files !== undefined ? `${c.folder}/ (${c.files} files)` : `${c.folder}/`)),
            uncitableNames: l.omitted.names,
            unfollowedSymlinks: l.omitted.symlinks,
          })),
        }
      : {}),
    notices: notices,
  };
}
