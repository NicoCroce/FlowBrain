import { cmp } from "../canonical.js";
import { externalOf, type Connection, type External, type Internal } from "../registry.js";
import { extractionEdges, withDepth, createWalker, SCREEN_LIMITS, tablesWithoutPage, type ExtractionEdge, type FileStructure, type Step, type Touch } from "../features.js";
import { toPosix } from "../paths.js";
import type { Graph } from "../schema.js";
import { scopeByScreen, screenRoots } from "../screens.js";
import { filePackage, whoUses, type RepoPackage, type LoadedRepo } from "../components.js";
import { normalize, pathMatches } from "./tools.js";
import type { CrossDrift } from "./code.js";

/**
 * Between brains. Each brain is a separate brain; here is what is computed at query time when communication
 * between two is active: hints (something with the same name in another brain) and crossings (an HTTP call from a brain
 * that an endpoint of another serves). None of this is stored in the graphs: turning communication off does not require reindexing.
 */

/** What needs to be known about a brain to cross it with another: lightweight, without the code index. */
export interface LightBrain {
  name: string;
  /** Nameable nodes (without files), with their keys already normalized. */
  names: Array<{ id: string; type: string; keys: string[] }>;
  endpoints: Array<{ id: string; svc: string; method: string; path: string }>;
  /** HTTP calls the index could not join to an endpoint of the brain itself, with the screens that reach each one. */
  pending: Array<{
    from: string;
    evidence: string;
    method: string;
    path: string;
    base: string;
    screens: string[];
    /**
     * If no screen reaches it through code (the call leaves a back): the brain's screens that reach it through
     * an own endpoint (screen → HTTP → its back → this call).
     */
    screensByBackend?: string[];
  }>;
  /** Features each screen implements (`implements` screen → feat), with its name. */
  featuresOf?: Record<string, Array<{ id: string; name: string }>>;
  /** Packages the brain publishes (by its manifest) and the piece that owns each one. */
  publishes?: Array<{ package: string; owner: string }>;
  /** Components those packages export. */
  components?: Array<{ id: string; package: string; name: string }>;
  /** Components the brain takes from a package it does not publish, with who uses them. */
  externalUses?: Array<{ from: string; package: string; symbol: string; evidence: string; screens: string[] }>;
  /** Packages it declares it depends on (in a manifest) and does not publish. */
  externalDependencies?: Array<{ from: string; package: string; evidence: string }>;
  /** Its repos as they were indexed: enough to know what changed since (dec. 394). */
  indexed?: Array<{ repo: string; root: string; commit: string; uncommitted?: Record<string, string>; files: ReadonlySet<string> }>;
}

/** A repo of the brain as it sits in `_build/files`, with what is needed to join it by packages. */
interface RepoFiles {
  repo: string;
  files?: LoadedRepo["files"];
  packages?: RepoPackage[];
  root?: string;
  commit?: string;
  dirtyFiles?: Record<string, string>;
}

/**
 * What the brain publishes and what it takes from foreign packages. The owner of a use is the screen that reaches that line;
 * if none, the repo's service (if it has only one) or the repo.
 */
function byPackages(graph: Graph, files: string[]): Pick<LightBrain, "publishes" | "components" | "externalUses" | "externalDependencies" | "indexed"> {
  const repos: RepoFiles[] = [];
  for (const c of files) {
    try {
      repos.push(JSON.parse(c) as RepoFiles);
    } catch {
      /* unreadable: contributes nothing */
    }
  }
  const components = graph.nodes.filter((n) => n.type === "component").map((n) => ({ id: n.id, package: String(n.attributes["package"] ?? ""), name: n.name }));
  const svcsByRepo = new Map<string, string[]>();
  const svcs = new Set(graph.nodes.filter((n) => n.type === "svc").map((n) => n.id));
  for (const e of graph.edges) if (e.verb === "lives_in" && svcs.has(e.from)) svcsByRepo.set(e.to, [...(svcsByRepo.get(e.to) ?? []), e.from]);
  const repoOwner = (repo: string) => ((svcsByRepo.get(repo) ?? []).length === 1 ? svcsByRepo.get(repo)![0]! : repo);
  const own = new Set<string>();
  const publishes: NonNullable<LightBrain["publishes"]> = [];
  for (const r of repos) {
    for (const p of r.packages ?? []) {
      if (!p.name || own.has(p.name)) continue;
      own.add(p.name);
      const comp = components.find((c) => c.package === p.name);
      publishes.push({ package: p.name, owner: comp ? comp.id.slice(0, comp.id.indexOf(":component:")) : repoOwner(r.repo) });
    }
  }
  const externalsUses: NonNullable<LightBrain["externalUses"]> = [];
  const externalDependencies: NonNullable<LightBrain["externalDependencies"]> = [];
  const structure = new Map<string, FileStructure>();
  for (const r of repos) for (const a of (r.files ?? []) as Array<{ path: string } & Partial<FileStructure>>) structure.set(`${r.repo}:${a.path}`, { symbols: a.symbols ?? [], imports: a.imports ?? [], invokes: a.invokes ?? [] });
  const allScreens = graph.nodes.filter((n) => n.type === "screen");
  for (const r of repos) {
    const screens = allScreens.filter((n) => ((n.attributes["components"] as string[] | undefined) ?? []).some((c) => c.startsWith(`${r.repo}:`))) as unknown as Array<{ id: string; attributes: { components: string[] } }>;
    const read: LoadedRepo = { repo: r.repo, files: r.files ?? [], packages: r.packages ?? [], ownerOf: () => repoOwner(r.repo), scope: () => scopeByScreen(r.repo, screens, structure) };
    const cache = {};
    for (const a of r.files ?? []) {
      for (const u of a.usesPackages ?? []) {
        if (own.has(u.package)) continue;
        externalsUses.push({ from: repoOwner(r.repo), package: u.package, symbol: u.symbol, evidence: `${r.repo}:${a.path}#L${u.line}`, screens: whoUses(read, a.path, u.from, cache) });
      }
    }
    for (const p of r.packages ?? []) for (const d of p.dependsOn ?? []) if (!own.has(d.name) && p.manifest) externalDependencies.push({ from: repoOwner(r.repo), package: d.name, evidence: `${r.repo}:${p.manifest}#L${d.line}` });
  }
  return { publishes: publishes, components: components, externalUses: externalsUses, externalDependencies: externalDependencies, indexed: repos.flatMap((r) => (r.root && r.commit ? [{ repo: r.repo, root: toPosix(r.root), commit: r.commit, ...(r.dirtyFiles ? { uncommitted: r.dirtyFiles } : {}), files: new Set((r.files ?? []).map((a) => a.path)) }] : [])) };
}

/** A component of a brain that draws another: who uses it (screens, or the service) and which it is. */
export interface CrossUse {
  from: { brain: string; svc: string; evidence: string; screens: string[] };
  toward: { brain: string; component: string };
}

/** A repo of a brain that declares depending on a package that another brain publishes. */
export interface CrossDependency {
  from: { brain: string; svc: string; evidence: string };
  toward: { brain: string; node: string; package: string };
}

/**
 * What joins brains by packages: each component imported from a package that another brain publishes (with the
 * screens that draw it) and each declared dependency on one of those packages. An import names the package without
 * ambiguity, so it does not depend on communication between brains, which is for guessing where a URL goes.
 */
export function crossBrainUses(brains: LightBrain[]): { components: CrossUse[]; dependencies: CrossDependency[] } {
  const components: CrossUse[] = [];
  const dependencies: CrossDependency[] = [];
  const whoPublishes = (pkg: string, except: string) => brains.filter((c) => c.name !== except && c.publishes?.some((p) => p.package === pkg));
  for (const o of brains) {
    for (const u of o.externalUses ?? []) {
      const hits = brains.filter((c) => c.name !== o.name).flatMap((c) => (c.components ?? []).filter((x) => x.package === u.package && x.name === u.symbol).map((x) => ({ brain: c.name, component: x.id })));
      if (hits.length === 1) components.push({ from: { brain: o.name, svc: u.from, evidence: u.evidence, screens: u.screens }, toward: hits[0]! });
    }
    const views = new Set<string>();
    for (const d of [...(o.externalDependencies ?? []), ...(o.externalUses ?? []).map((u) => ({ from: u.from, package: u.package, evidence: u.evidence }))]) {
      const targets = whoPublishes(d.package, o.name);
      if (targets.length !== 1) continue;
      const node = targets[0]!.publishes!.find((p) => p.package === d.package)!.owner;
      const k = `${d.from}\u0000${targets[0]!.name}\u0000${node}`;
      if (views.has(k)) continue;
      views.add(k);
      dependencies.push({ from: { brain: o.name, svc: d.from, evidence: d.evidence }, toward: { brain: targets[0]!.name, node: node, package: d.package } });
    }
  }
  return { components: components, dependencies: dependencies };
}

/**
 * Screens that reach each pending call: the component tree of each screen is walked (components,
 * hooks, API clients) and the call belongs to the screen if it falls inside a symbol of the walk. Without `files`
 * (the structure of `_build/files`) it cannot be known, and the call is left in the service's name.
 *
 * With `byHttp` (the extraction's relations), the walk also follows each HTTP call to an endpoint of the brain
 * itself down to the method that serves it: so a screen reaches the call its back makes to another service.
 */
function screensByPending(graph: Graph, files: string[], evidence: string[], byHttp?: ExtractionEdge[]): string[][] {
  const out: string[][] = evidence.map(() => []);
  const structure = new Map<string, FileStructure>();
  for (const c of files) {
    try {
      const j = JSON.parse(c) as { repo: string; files?: Array<{ path: string } & Partial<FileStructure>> };
      for (const a of j.files ?? []) structure.set(`${j.repo}:${a.path}`, { symbols: a.symbols ?? [], imports: a.imports ?? [], invokes: a.invokes ?? [] });
    } catch {
      /* unreadable: contributes nothing */
    }
  }
  if (!structure.size || !evidence.length) return out;
  // Each pending call enters the walker as an own touch, with its index as the target.
  const MARK = "\u0000";
  const edges: ExtractionEdge[] = evidence.map((evidence, i) => ({ from: "", verb: "calls", to: `${MARK}${i}`, endpoint: null, evidence: evidence }));
  const rec = createWalker(graph, structure, byHttp ? [...byHttp, ...edges] : edges, [], byHttp ? { ...SCREEN_LIMITS, crossHttp: true } : SCREEN_LIMITS);
  for (const n of graph.nodes) {
    if (n.type !== "screen") continue;
    const views = new Set<number>();
    for (const c of screenRoots(n.attributes as { components?: string[] })) {
      const i = c.lastIndexOf("#");
      if (i < 0) continue;
      for (const p of rec.fromSymbol(c.slice(0, i), c.slice(i + 1)).steps) for (const t of p.touches) if (t.to.startsWith(MARK)) views.add(Number(t.to.slice(1)));
    }
    for (const i of views) out[i]!.push(n.id);
  }
  return out.map((ps) => ps.sort(cmp));
}

export function lightBrain(name: string, graph: Graph, extractions: string[], files: string[] = []): LightBrain {
  const names = graph.nodes
    .filter((n) => n.type !== "file" && n.type !== "contract")
    .map((n) => {
      const a = n.attributes as { method?: string; path?: string };
      const own = n.type === "endpoint" || n.type === "screen" ? [a.path ?? "", a.method ? `${a.method} ${a.path}` : ""] : [n.id.replace(/^[a-z]+-/, ""), n.name, ...n.aliases];
      return { id: n.id, type: n.type, keys: [...new Set([n.id, ...own].filter(Boolean).map(normalize))] };
    });
  const endpoints = graph.nodes
    .filter((n) => n.type === "endpoint")
    .map((n) => ({ id: n.id, svc: n.id.slice(0, n.id.indexOf(":")), method: String(n.attributes["method"]), path: String(n.attributes["path"]) }));
  const pending: LightBrain["pending"] = [];
  for (const c of extractions) {
    try {
      const j = JSON.parse(c) as { pending?: Array<{ verb: string; from: string; evidence: string; call?: { method: string; path: string | null; base: string } }> };
      for (const p of j.pending ?? []) if (p.verb === "calls" && p.call?.path) pending.push({ from: p.from, evidence: p.evidence, method: p.call.method, path: p.call.path, base: p.call.base, screens: [] });
    } catch {
      /* unreadable extraction: contributes nothing */
    }
  }
  pending.sort((a, b) => cmp(a.evidence, b.evidence));
  screensByPending(graph, files, pending.map((p) => p.evidence)).forEach((ps, i) => (pending[i]!.screens = ps));
  // Those that leave no screen (a back makes them): which screens reach them through an own endpoint.
  const backOnly = pending.filter((p) => !p.screens.length);
  if (backOnly.length) {
    screensByPending(graph, files, backOnly.map((p) => p.evidence), extractionEdges(extractions)).forEach((ps, i) => {
      if (ps.length) backOnly[i]!.screensByBackend = ps;
    });
  }
  const node = new Map(graph.nodes.map((n) => [n.id, n]));
  const featuresOf: Record<string, Array<{ id: string; name: string }>> = {};
  for (const e of graph.edges) {
    if (e.verb !== "implements" || node.get(e.from)?.type !== "screen" || node.get(e.to)?.type !== "feat") continue;
    (featuresOf[e.from] ??= []).push({ id: e.to, name: node.get(e.to)!.name });
  }
  return { name: name, names: names, endpoints, pending: pending, featuresOf: featuresOf, ...byPackages(graph, files) };
}

export interface Hint {
  brain: string;
  matches: number;
  /** Up to three ids, to query that brain. */
  nodes: string[];
}

/** Arguments of a query that name something: the terms to search in the other brains come from there. */
const TERM_FIELDS = ["text", "node", "piece", "from", "to", "id", "path", "symbol", "endpoint"];

/** Hints: which neighboring brains have something named exactly like what was queried. Without an exact match there is no hint. */
export function hints(args: Record<string, unknown>, neighbors: LightBrain[]): Hint[] {
  const terms = new Set<string>();
  for (const k of TERM_FIELDS) {
    const v = args[k];
    if (typeof v !== "string" || v.trim().length < 3) continue;
    const t = normalize(v);
    terms.add(t);
    // `table-user` in one brain can be `user` (alias) in another, and `screen /login` is the path `/login`.
    terms.add(t.replace(/^(screen|get|post|put|patch|delete)\s+/, ""));
  }
  const out: Hint[] = [];
  for (const v of neighbors) {
    const hits = v.names.filter((n) => n.keys.some((k) => terms.has(k))).map((n) => n.id).sort(cmp);
    if (hits.length) out.push({ brain: v.name, matches: hits.length, nodes: hits.slice(0, 3) });
  }
  return out;
}

export interface Crossing {
  /**
   * Who calls: brain, service, line of the call and the screens that reach it (empty if it belongs to none).
   * `screensByBackend`: if the call leaves a back, the brain's screens that reach it through an own endpoint.
   */
  from: { brain: string; svc: string; evidence: string; screens: string[]; screensByBackend?: string[] };
  /** Which endpoint serves it, in the other brain. */
  toward: { brain: string; endpoint: string };
  /**
   * The connection between those two services is declared in the registry. If not, the crossing is only probable: that brain
   * is the only one indexed that serves that method and path, and nothing says the call goes there (dec. 382).
   */
  declared: boolean;
}

/** The mark of a crossing no declared connection confirms, for whoever answers with it. */
export const unconfirmedMark = (x: Pick<Crossing, "declared">): { unconfirmed?: true } => (x.declared ? {} : { unconfirmed: true });

/** A call that could be for more than one brain: it matches an endpoint in each and nothing says which one it goes to. */
export interface Disputed {
  brain: string;
  svc: string;
  evidence: string;
  method: string;
  path: string;
  base: string;
  /** `brain/endpoint` of each possible target. */
  candidates: string[];
}

export interface Crossings {
  crossings: Crossing[];
  /** Calls that match several endpoints of the same brain: they are not joined to any. */
  ambiguous: number;
  /** Calls that match an endpoint in more than one brain: they are not joined either, until a connection says which one they go to. */
  acrossBrains: Disputed[];
  /** Calls the registry declares internal to the service itself: they are not searched in any brain. */
  internal: Array<{ brain: string; svc: string; evidence: string }>;
}

/**
 * A static file of a site (`/version.json`, `/logo.svg`). A route parameter of the back (`/api/{token}`) does not
 * serve it: the front itself serves it. It only matches an endpoint that names it literally.
 */
const STATIC = /\.(?:m?js|css|map|png|jpe?g|gif|svg|ico|webp|avif|woff2?|ttf|eot|json|html?|txt|xml|webmanifest)$/i;
const staticCatches = (pathEndpoint: string, path: string) => {
  const s = segments(path), last = s[s.length - 1] ?? "", e = segments(pathEndpoint);
  return STATIC.test(last) && (e[e.length - 1] ?? "") !== last;
};

const segments = (r: string) => r.split("/").filter(Boolean);

/**
 * Endpoints of `target` that serve `method path`: those with an identical path; if none, those that end the same (the URL
 * base contributes the prefix). Like a router, the one that matches the most literal segments wins, and it must match at
 * least one: `GET /clubs` is not `GET /v1/payments/{id}` even though `{id}` accepts anything. `score` is used to
 * break ties between brains: an exact match is worth more than one by suffix, and more literals, more.
 */
function candidatesWithScore(target: LightBrain, method: string, path: string, svcs: Set<string> | null) {
  const eps = target.endpoints.filter((e) => e.method === method && (!svcs || svcs.has(e.svc)) && !staticCatches(e.path, path));
  const s = segments(path);
  const points = (e: { path: string }) => segments(e.path).slice(-s.length).filter((x, i) => x === s[i]).length;
  const best = <T extends { path: string }>(cs: T[]): T[] => {
    const max = Math.max(0, ...cs.map(points));
    return max === 0 ? [] : cs.filter((e) => points(e) === max);
  };
  const exact = best(eps.filter((e) => pathMatches(e.path, path)));
  if (exact.length) return { eps: exact, score: 1000 + points(exact[0]!) };
  const suffix = best(eps.filter((e) => {
    const t = segments(e.path);
    return t.length > s.length && pathMatches(`/${t.slice(t.length - s.length).join("/")}`, path);
  }));
  return { eps: suffix, score: suffix.length ? points(suffix[0]!) : 0 };
}
const candidates = (target: LightBrain, method: string, path: string, svcs: Set<string> | null) => candidatesWithScore(target, method, path, svcs).eps;

/**
 * Pending calls from `origin` that some endpoint of its `targets` serves (the brains it communicates with).
 *
 * - If the calling service has declared connections that apply to the call (without `by`, or with a `by` contained
 *   in the URL base), only the declared services are searched.
 * - If it has declared connections toward a brain but none applies to this call, it is not for that brain; but if that
 *   brain serves it as well as the others or better, it is not for the others either: it stays in `acrossBrains`.
 * - With nothing declared, all are searched. Method and path are not enough to know which server a call goes to: if it
 *   matches an endpoint in more than one brain, it is not joined to any and stays in `acrossBrains`.
 */
/** Endpoints of a brain that serve `method path`, for whoever needs the match without the communication rules. */
export const handlingEndpoints = candidates;

export function crossingsFrom(origin: LightBrain, targets: LightBrain[], connections: Connection[], internal: Internal[] = [], external: External[] = []): Crossings {
  const out: Crossing[] = [];
  const brainsBetween: Disputed[] = [];
  const internalCrossings: Crossings["internal"] = [];
  const internalOwn = internal.filter((i) => i.of.brain === origin.name);
  let ambiguous = 0;
  const names = new Set(targets.map((d) => d.name));
  const declared = connections.filter((c) => c.from.brain === origin.name && names.has(c.toward.brain));
  for (const p of origin.pending) {
    // Internal: the registry says this service asks its own server for it. It is not searched outside.
    if (internalOwn.some((i) => i.of.svc === p.from && (i.by === null ? p.base === "" : p.base.includes(i.by) || p.path.startsWith(i.by)))) {
      internalCrossings.push({ brain: origin.name, svc: p.from, evidence: p.evidence });
      continue;
    }
    // External: a person said it goes outside the project. Even if a brain serves that same path, it is not for it.
    if (externalOf(external, origin.name, p.from, p)) continue;
    const own = declared.filter((c) => c.from.svc === p.from);
    const applicable = own.filter((c) => c.by === null || p.base.includes(c.by));
    let unique: Array<{ target: string; endpoint: string; score: number }> = [];
    let several = false;
    // What a brain ruled out by its declared connections would serve: it does not take the call, but it does not give it away either.
    const ruledOut: typeof unique = [];
    for (const d of targets) {
      const here = applicable.filter((c) => c.toward.brain === d.name);
      // With something declared that applies, only those targets; if this brain has declared ones and none applies, it is not for here.
      if (applicable.length ? !here.length : own.some((c) => c.toward.brain === d.name)) {
        if (!applicable.length) {
          const { eps, score } = candidatesWithScore(d, p.method, p.path, null);
          if (eps.length) ruledOut.push({ target: d.name, endpoint: eps[0]!.id, score });
        }
        continue;
      }
      const { eps: cs, score: score } = candidatesWithScore(d, p.method, p.path, here.length ? new Set(here.map((c) => c.toward.svc)) : null);
      if (cs.length === 1) unique.push({ target: d.name, endpoint: cs[0]!.id, score: score });
      else if (cs.length > 1) several = true;
    }
    // Between brains the most specific match also wins; if they tie, it stays in dispute.
    const best = Math.max(0, ...unique.map((u) => u.score));
    unique = unique.filter((u) => u.score === best);
    // Ruling out the brain that serves it as well or better does not make the next one right: `POST /login` with an unknown
    // base was pinned on another back's `/api/auth/login`. It stays in dispute until a connection says which one (dec. 381).
    if (unique.length) unique.push(...ruledOut.filter((u) => u.score >= best));
    if (several) ambiguous++;
    else if (unique.length === 1) out.push({ from: { brain: origin.name, svc: p.from, evidence: p.evidence, screens: p.screens, ...(p.screensByBackend ? { screensByBackend: p.screensByBackend } : {}) }, toward: { brain: unique[0]!.target, endpoint: unique[0]!.endpoint }, declared: applicable.length > 0 });
    else if (unique.length > 1) brainsBetween.push({ brain: origin.name, svc: p.from, evidence: p.evidence, method: p.method, path: p.path, base: p.base, candidates: unique.map((u) => `${u.target}/${u.endpoint}`) });
  }
  return { crossings: out, ambiguous: ambiguous, acrossBrains: brainsBetween, internal: internalCrossings };
}

/** What a change that touches these endpoints reaches in another brain: its screens, its features and the services that call them without a screen. */
export interface CrossImpact {
  brain: string;
  features: Array<{ id: string; name: string; screens: number }>;
  screens: Array<{ id: string; endpoints: string[]; ev: string; unconfirmed?: true }>;
  /** Calls that leave no screen (a job, another back): affected, but their reach stays in that brain. */
  services: Array<{ svc: string; endpoint: string; ev: string; unconfirmed?: true }>;
}

/**
 * Impact crosses brains: if a change reaches endpoints of `brain`, each real call from another brain to those
 * endpoints is also affected, with the screens that reach it and the features of those screens. It is the
 * same rule the viewer uses; a single hop: whatever follows from a calling service is queried in its brain.
 */
export function crossImpact(brain: string, endpoints: Iterable<string>, crossings: Crossing[], brains: LightBrain[]): CrossImpact[] {
  const eps = new Set(endpoints);
  const by = new Map<string, { screens: Map<string, { endpoints: Set<string>; ev: string; sure: boolean }>; services: Map<string, { svc: string; endpoint: string; ev: string; unconfirmed?: true }> }>();
  for (const x of crossings) {
    if (x.toward.brain !== brain || !eps.has(x.toward.endpoint) || x.from.brain === brain) continue;
    const b = by.get(x.from.brain) ?? by.set(x.from.brain, { screens: new Map(), services: new Map() }).get(x.from.brain)!;
    if (!x.from.screens.length) {
      const k = `${x.from.svc}\u0000${x.toward.endpoint}`;
      if (!b.services.has(k)) b.services.set(k, { svc: x.from.svc, endpoint: x.toward.endpoint, ev: x.from.evidence, ...unconfirmedMark(x) });
      else if (x.declared) delete b.services.get(k)!.unconfirmed;
    }
    for (const p of x.from.screens) {
      const v = b.screens.get(p) ?? b.screens.set(p, { endpoints: new Set(), ev: x.from.evidence, sure: false }).get(p)!;
      v.endpoints.add(x.toward.endpoint);
      if (x.declared) v.sure = true;
    }
  }
  return [...by.entries()]
    .sort(([a], [b]) => cmp(a, b))
    .map(([name, b]) => {
      const featuresByScreen = brains.find((c) => c.name === name)?.featuresOf ?? {};
      const feats = new Map<string, { id: string; name: string; screens: number }>();
      for (const p of b.screens.keys()) for (const f of featuresByScreen[p] ?? []) (feats.get(f.id) ?? feats.set(f.id, { ...f, screens: 0 }).get(f.id)!).screens++;
      return {
        brain: name,
        features: [...feats.values()].sort((x, y) => y.screens - x.screens || cmp(x.id, y.id)),
        screens: [...b.screens.entries()].map(([id, v]) => ({ id, endpoints: [...v.endpoints].sort(cmp), ev: v.ev, ...unconfirmedMark({ declared: v.sure }) })).sort((x, y) => y.endpoints.length - x.endpoints.length || cmp(x.id, y.id)),
        services: [...b.services.values()].sort((x, y) => cmp(x.svc + x.endpoint, y.svc + y.endpoint)),
      };
    });
}

/** The same against a single brain. */
export const crossingsBetween = (origin: LightBrain, target: LightBrain, connections: Connection[], internal: Internal[] = []): Crossings => crossingsFrom(origin, [target], connections, internal);

/** All the crossings of a registry: each brain against those it has communicating. */
export function registryCrossings(brains: LightBrain[], connected: (a: string, b: string) => boolean, connections: Connection[], internal: Internal[] = [], external: External[] = []): Crossings {
  const total: Crossings = { crossings: [], ambiguous: 0, acrossBrains: [], internal: [] };
  for (const o of brains) {
    const r = crossingsFrom(o, brains.filter((d) => connected(o.name, d.name)), connections, internal, external);
    total.internal.push(...r.internal);
    total.crossings.push(...r.crossings);
    total.ambiguous += r.ambiguous;
    total.acrossBrains.push(...r.acrossBrains);
  }
  return total;
}

export interface ConnectionSummary {
  from: string;
  toward: string;
  declared: boolean;
  /** Who declared the connection: `person` or `model`; `null` if it is not declared. */
  origin: "person" | "model" | null;
  by: string | null;
  calls: number;
  endpoints: number;
  /** Distinct screens of the calling service from which any of those calls leaves. */
  screens: number;
  /**
   * When the caller is a back: screens of its brain that reach any of those calls through an own endpoint
   * (screen → its back → the other service). Absent if there is none.
   */
  screensByTheirBackend?: number;
  /** Some examples, with the line of the call. */
  examples: Array<{ evidence: string; endpoint: string }>;
}

/** Crossings grouped by pair of services, plus the declared connections that no call backs. */
export function connectionsSummary(crossings: Crossing[], connections: Connection[]): ConnectionSummary[] {
  const groups = new Map<string, Crossing[]>();
  const key = (a: string, b: string) => `${a}\u0000${b}`;
  for (const c of crossings) {
    const toward = `${c.toward.brain}/${c.toward.endpoint.slice(0, c.toward.endpoint.indexOf(":"))}`;
    const k = key(`${c.from.brain}/${c.from.svc}`, toward);
    groups.set(k, [...(groups.get(k) ?? []), c]);
  }
  const out: ConnectionSummary[] = [...groups.entries()].map(([k, cs]) => {
    const [from, toward] = k.split("\u0000") as [string, string];
    const decl = connections.find((x) => `${x.from.brain}/${x.from.svc}` === from && `${x.toward.brain}/${x.toward.svc}` === toward);
    return { from: from, toward: toward, declared: !!decl, origin: decl?.origin ?? null, by: decl?.by ?? null, calls: cs.length, endpoints: new Set(cs.map((c) => c.toward.endpoint)).size, screens: new Set(cs.flatMap((c) => c.from.screens)).size, ...(cs.some((c) => c.from.screensByBackend?.length) ? { screensByTheirBackend: new Set(cs.flatMap((c) => c.from.screensByBackend ?? [])).size } : {}), examples: cs.slice(0, 3).map((c) => ({ evidence: c.from.evidence, endpoint: c.toward.endpoint })) };
  });
  for (const x of connections) {
    const from = `${x.from.brain}/${x.from.svc}`, toward = `${x.toward.brain}/${x.toward.svc}`;
    if (!out.some((o) => o.from === from && o.toward === toward)) out.push({ from: from, toward: toward, declared: true, origin: x.origin, by: x.by, calls: 0, endpoints: 0, screens: 0, examples: [] });
  }
  return out.sort((a, b) => cmp(a.from, b.from) || cmp(a.toward, b.toward));
}

/** What is needed from a brain to build traces: the graph and the `_build` JSONs (file structure and extraction). */
export interface TraceSource {
  name: string;
  graph: Graph;
  extractions: string[];
  files: string[];
}

export interface CrossTraces {
  /**
   * By screen (`brain/id`) with some call that crosses: its walk in the front, where each call that another brain serves
   * appears as a touch toward that endpoint, and the endpoints it calls, in order.
   */
  screens: Record<string, { steps: Step[]; endpoints: string[] }>;
  /**
   * By crossed endpoint (`brain/endpoint`): what the back that serves it executes, down to the tables. Also the
   * endpoints of a brain from which a call to another leaves without going through a screen (a back that calls another).
   */
  backs: Record<string, { steps: Step[]; truncated?: true }>;
}

function structureOf(files: string[]): Map<string, FileStructure> {
  const structure = new Map<string, FileStructure>();
  for (const c of files) {
    try {
      const j = JSON.parse(c) as { repo: string; files?: Array<{ path: string } & Partial<FileStructure>> };
      for (const a of j.files ?? []) structure.set(`${j.repo}:${a.path}`, { symbols: a.symbols ?? [], imports: a.imports ?? [], invokes: a.invokes ?? [], ...(a.answers ? { answers: a.answers } : {}), ...(a.unfinished ? { unfinished: a.unfinished } : {}) });
    } catch {
      /* unreadable: contributes nothing */
    }
  }
  return structure;
}

/** Walk of a back endpoint for a trace: enough to reach the tables without becoming unreadable. */
const BACK_LIMITS = { steps: Infinity, level: Infinity };

/**
 * End-to-end traces between brains: screen → components and hooks → HTTP call → endpoint of another brain →
 * what that back executes → tables. Each brain separately only sees its half; here they are joined by the crossings. All the
 * ids come out with their brain's prefix. It is not stored: it is computed with the communication and the active connections.
 */
export function crossTraces(sources: TraceSource[], crossings: Crossing[]): CrossTraces {
  const out: CrossTraces = { screens: {}, backs: {} };
  const source = new Map(sources.map((f) => [f.name, f]));
  const MARK = "\u0000";
  for (const f of sources) {
    const leave = crossings.filter((c) => c.from.brain === f.name && c.from.screens.length && source.has(c.toward.brain));
    if (!leave.length) continue;
    const ids = new Set(f.graph.nodes.map((n) => n.id));
    const own = (id: string) => (ids.has(id) ? `${f.name}/${id}` : id);
    // The crossing calls enter the walker as marked touches, together with what the brain already resolved on its own.
    const marks: ExtractionEdge[] = leave.map((c, i) => ({ from: c.from.svc, verb: "calls", to: `${MARK}${i}`, endpoint: null, evidence: c.from.evidence }));
    const rec = createWalker(f.graph, structureOf(f.files), [...extractionEdges(f.extractions), ...marks], [], SCREEN_LIMITS);
    const withCrossing = new Set(leave.flatMap((c) => c.from.screens));
    for (const n of f.graph.nodes) {
      if (n.type !== "screen" || !withCrossing.has(n.id)) continue;
      const steps: Step[] = [];
      const endpoints: string[] = [];
      for (const comp of screenRoots(n.attributes as { components?: string[] })) {
        const i = comp.lastIndexOf("#");
        if (i < 0) continue;
        for (const p of rec.fromSymbol(comp.slice(0, i), comp.slice(i + 1)).steps) {
          const touches: Touch[] = p.touches.map((t) => {
            if (!t.to.startsWith(MARK)) return { ...t, to: t.noPage ? t.to : own(t.to), endpoint: t.endpoint ? own(t.endpoint) : null };
            const c = leave[Number(t.to.slice(1))]!;
            const ep = `${c.toward.brain}/${c.toward.endpoint}`;
            return { verb: "calls", to: `${c.toward.brain}/${c.toward.endpoint.slice(0, c.toward.endpoint.indexOf(":"))}`, endpoint: ep };
          });
          for (const t of touches) if (t.endpoint && !p.repeats && !endpoints.includes(t.endpoint)) endpoints.push(t.endpoint);
          steps.push({ ...p, touches: touches });
        }
      }
      // Several start components (the screen and what wraps it): the screen is 0 and each one, 1 (dec. 281).
      if (endpoints.length) out.screens[`${f.name}/${n.id}`] = { steps: withDepth(steps, 1), endpoints };
    }
  }
  // The other side of the HTTP: what each crossed endpoint executes, once. If that back in turn calls another brain
  // (an API that charges through the payments service), the call is a touch toward that endpoint, which is also walked.
  const walkers = new Map<string, { rec: ReturnType<typeof createWalker>; own: (id: string) => string; leave: Crossing[] }>();
  const walkerOf = (name: string) => {
    if (walkers.has(name)) return walkers.get(name)!;
    const f = source.get(name)!;
    const ids = new Set(f.graph.nodes.map((n) => n.id));
    const leave = crossings.filter((c) => c.from.brain === name && source.has(c.toward.brain));
    const marks: ExtractionEdge[] = leave.map((c, i) => ({ from: c.from.svc, verb: "calls", to: `${MARK}${i}`, endpoint: null, evidence: c.from.evidence }));
    const r = { rec: createWalker(f.graph, structureOf(f.files), [...extractionEdges(f.extractions), ...marks], tablesWithoutPage(f.extractions), BACK_LIMITS), own: (id: string) => (ids.has(id) ? `${name}/${id}` : id), leave: leave };
    walkers.set(name, r);
    return r;
  };
  const queue: string[] = [];
  // Also those of a call no screen reaches (a script, a job): its trace starts at the file and goes on there (dec. 381).
  for (const c of crossings) if (source.has(c.toward.brain)) queue.push(`${c.toward.brain}/${c.toward.endpoint}`);
  // A call that crosses from a back without a screen reaching it through code (a BFF: its front calls it over HTTP
  // and it asks another service for the data) is also part of the trace: the endpoints of that brain
  // that reach the calling line are walked, and through there the other's endpoint (dec. 319). Before, the chain ended at the method
  // that calls, and what the other brain executes was left loose.
  const alreadyWalks = new Map<string, ReturnType<ReturnType<typeof createWalker>["fromEndpoint"]>>();
  for (const f of sources) {
    if (!crossings.some((c) => c.from.brain === f.name && !c.from.screens.length && source.has(c.toward.brain))) continue;
    const { rec, leave: leave } = walkerOf(f.name);
    for (const n of f.graph.nodes) {
      if (n.type !== "endpoint") continue;
      const r = rec.fromEndpoint(n.id);
      if (!r.steps.some((p) => !p.repeats && p.touches.some((t) => t.to.startsWith(MARK) && !leave[Number(t.to.slice(1))]!.from.screens.length))) continue;
      alreadyWalks.set(`${f.name}/${n.id}`, r);
      queue.push(`${f.name}/${n.id}`);
    }
  }
  const seen = new Set<string>();
  for (let i = 0; i < queue.length; i++) {
    const k = queue[i]!;
    if (seen.has(k)) continue;
    seen.add(k);
    const name = k.slice(0, k.indexOf("/")), ep = k.slice(k.indexOf("/") + 1);
    const { rec, own: own, leave: leave } = walkerOf(name);
    const r = alreadyWalks.get(k) ?? rec.fromEndpoint(ep);
    const steps = r.steps.map((p) => ({
      ...p,
      touches: p.touches.map((t) => {
        if (!t.to.startsWith(MARK)) return { ...t, to: t.noPage ? t.to : own(t.to), endpoint: t.endpoint ? own(t.endpoint) : null };
        const c = leave[Number(t.to.slice(1))]!;
        const target = `${c.toward.brain}/${c.toward.endpoint}`;
        if (!seen.has(target)) queue.push(target);
        return { verb: "calls", to: `${c.toward.brain}/${c.toward.endpoint.slice(0, c.toward.endpoint.indexOf(":"))}`, endpoint: target };
      }),
    }));
    out.backs[k] = r.truncated ? { steps: steps, truncated: true } : { steps: steps };
  }
  // The keys in order, so the result does not depend on the order in which they were discovered.
  out.backs = Object.fromEntries(Object.entries(out.backs).sort(([a], [b]) => cmp(a, b)));
  return out;
}

/** The crossings of a registry seen from a brain: what `drift` needs to avoid confusing "another brain serves it" with "nobody serves it". */
export function crossDriftOf(name: string, crossings: Crossings, neighbors: string[]): CrossDrift {
  const outgoing: CrossDrift["outgoing"] = new Map();
  const incoming = new Map<string, Set<string>>();
  const disputed = new Map<string, string[]>();
  for (const x of crossings.crossings) {
    if (x.from.brain === name) outgoing.set(x.from.evidence, { brain: x.toward.brain, endpoint: x.toward.endpoint, ...unconfirmedMark(x) });
    if (x.toward.brain === name) (incoming.get(x.toward.endpoint) ?? incoming.set(x.toward.endpoint, new Set()).get(x.toward.endpoint)!).add(`${x.from.brain}/${x.from.svc}`);
  }
  for (const d of crossings.acrossBrains) if (d.brain === name) disputed.set(d.evidence, d.candidates);
  return { neighbors: [...neighbors].sort(cmp), outgoing: outgoing, incoming: incoming, disputed: disputed, internal: new Set(crossings.internal.filter((i) => i.brain === name).map((i) => i.evidence)) };
}
