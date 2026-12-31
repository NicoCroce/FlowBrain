import { fieldsOfCall } from "@flowbrain/core";
import type { ViewerCalls, ViewerCode, Crossing, CrossDependency, Card, Graph, ConnectionSummary, CrossTraces, CrossUse } from "@flowbrain/core";
import type { MapEdge } from "./map3d.js";
import { viewerData, viewerPage, type ViewerContract, type ViewerData, type ViewerDrift, type ViewerFidelity } from "./viewer.js";

/**
 * Multi-brain viewer: joins the data of each brain into a single page. Each id carries the name of its brain
 * (`brain/id`), because two brains can have different `repo-x` or `table-user`, and each node says which
 * brain it belongs to. The relations between brains are the crossings computed from the active communication.
 */

export interface ViewerBrain {
  name: string;
  unreviewed: boolean;
  graph: Graph;
  features: Card[];
  /** Fidelity of its files, with the calls that cross to other brains already counted as linked. */
  fidelity?: ViewerFidelity;
  /** Its drift, already crossed with the communicating brains. */
  drift?: ViewerDrift;
  /** What its services receive and return. */
  contracts?: ViewerContract[];
  /** Its code symbols (`viewerSymbols`); absent without a code index. */
  code?: ViewerCode | null;
  /** Its calls, and the repos an older FlowBrain indexed (`viewerCalls`). */
  calls?: ViewerCalls;
  /** Repo → its folder from the root of the project, for a path that can be pasted to an agent working there (dec. 411). */
  roots?: Record<string, string>;
  /** Tables of a database description its code never queries, and the queries whose table could not be read (dec. 384). */
  leftOut?: { tables: Array<{ table: string; evidence: string }>; unread: string[] };
}

/** Replaces, at any depth, the texts that are ids of the brain's nodes with their prefixed version. */
function withPrefix<T>(value: T, ids: Set<string>, pre: (id: string) => string): T {
  if (typeof value === "string") return (ids.has(value) ? pre(value) : value) as T;
  if (Array.isArray(value)) return value.map((v) => withPrefix(v, ids, pre)) as T;
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[ids.has(k) ? pre(k) : k] = withPrefix(v, ids, pre);
    return out as T;
  }
  return value;
}

/** What joins the brains by packages: components another brain draws and declared dependencies. */
export interface ByPackage {
  components: CrossUse[];
  dependencies: CrossDependency[];
}

export function brainsData(brains: ViewerBrain[], crossings: Crossing[], connections: ConnectionSummary[], traces: CrossTraces = { screens: {}, backs: {} }, packages: ByPackage = { components: [], dependencies: [] }) {
  const parts = brains.map((c, i) => {
    const ids = new Set(c.graph.nodes.map((n) => n.id));
    const d = withPrefix(viewerData(c.graph, c.features, c.fidelity, c.drift, c.code, c.contracts, c.calls), ids, (id) => `${c.name}/${id}`) as ViewerData;
    return { ...d, nodes: d.nodes.map((n) => ({ ...n, c: i })) };
  });
  const svcOf = (ep: string) => ep.slice(0, ep.indexOf(":"));
  // What each call sends is in the brain that makes it.
  const sent = new Map(brains.flatMap((b) => (b.calls?.calls ?? []).filter((x) => !x.e).map((x) => [`${b.name} ${x.ev}`, x] as const)));
  // What travels between brains: one edge per (caller, endpoint it serves), with how many calls. The caller
  // is each screen that reaches the call; if it is from no screen (a job, a back end), the service.
  const travel = new Map<string, { to: string; b: string; ev: string; times: number; noScreen: boolean }>();
  for (const x of crossings) {
    const b = `${x.toward.brain}/${x.toward.endpoint}`;
    for (const origin of x.from.screens.length ? x.from.screens : [x.from.svc]) {
      const a = `${x.from.brain}/${origin}`;
      const v = travel.get(`${a}\u0000${b}`);
      if (v) v.times++;
      else travel.set(`${a}\u0000${b}`, { to: a, b, ev: x.from.evidence, times: 1, noScreen: !x.from.screens.length });
    }
  }
  const cross = [...travel.values()].sort((x, y) => (x.to + x.b < y.to + y.b ? -1 : 1));
  // On the map the line leaves from the file where the call is written, front or back alike: it is what the code says,
  // whatever the project calls that file (a hook, a repository, a client). The screens that reach the call are joined
  // to that file, so the chain reads screen → file → the other brain's endpoint. Only when the file is not a piece of
  // the graph (a brain without a code index, a file left out of it) the line falls back to who was known to make the
  // call: each screen, else the service; the map says so on that piece.
  const typeOf = new Map(parts.flatMap((p) => p.nodes.map((n) => [n.id, n.t] as [string, string])));
  const drawn = new Set(parts.flatMap((p) => p.map3d.edges.map((a) => `${a[0]}\u0000${a[1]}\u0000${a[2]}`)));
  const lines = new Map<string, MapEdge>();
  // A line is probable (fifth value) only if every call it stands for is: one confirmed call confirms it.
  const line = (a: string, b: string, verb: string, sure: boolean) => {
    const k = `${a}\u0000${b}\u0000${verb}`;
    if (drawn.has(k)) return;
    const v = lines.get(k);
    if (!v) lines.set(k, sure ? [a, b, verb, 1] : [a, b, verb, 1, 1]);
    else {
      v[3]++;
      if (sure) v.length = 4;
    }
  };
  const noFile = new Set<string>();
  for (const x of crossings) {
    const b = `${x.toward.brain}/${x.toward.endpoint}`;
    const file = `${x.from.brain}/${x.from.evidence.split("#")[0]}`;
    if (typeOf.get(file) === "file") {
      line(file, b, "calls", x.declared);
      for (const s of x.from.screens) line(`${x.from.brain}/${s}`, file, "walk", true);
    } else {
      for (const origin of x.from.screens.length ? x.from.screens : [x.from.svc]) {
        line(`${x.from.brain}/${origin}`, b, "calls", x.declared);
        noFile.add(`${x.from.brain}/${origin}`);
      }
    }
  }
  const usedTables = brains.map((b) => {
    const joined = new Set(b.graph.edges.flatMap((e) => [e.from, e.to]));
    return new Set(b.graph.nodes.filter((n) => n.type === "table" && joined.has(n.id)).map((n) => n.name.toLowerCase()));
  });
  // The same calls for full traceability, from the function that writes them: with the walks alone, a call no screen reaches
  // was only the service's, and the trace of its file was the file alone (dec. 381).
  const symbolsOf = new Map<string, ViewerCode["files"][number][1]>(brains.flatMap((b) => (b.code?.files ?? []).map(([f, ss]) => [`${b.name}/${f}`, ss] as const)));
  const served = new Set(crossings.map((x) => x.from.evidence));
  const fileCalls = crossings.flatMap((x) => {
    const file = `${x.from.brain}/${x.from.evidence.split("#")[0]}`, at = Number(/#L(\d+)/.exec(x.from.evidence)?.[1] ?? 0);
    if (typeOf.get(file) !== "file") return [];
    const s = (symbolsOf.get(file) ?? []).filter((s) => ["function", "method", "hook", "constant", "component"].includes(s[1]) && s[2] <= at).sort((a, b) => b[2] - a[2])[0];
    return [{ from: { file, symbol: s?.[0] ?? null, line: s?.[2] ?? at }, endpoint: `${x.toward.brain}/${x.toward.endpoint}`, ev: x.from.evidence }];
  });
  // For the jumps of full traceability: the callers (file, and brain for the jumps that leave from no file) none of whose
  // calls to that endpoint is confirmed by a declared connection (dec. 382).
  const callers = (x: Crossing) => [`${x.from.brain}/${x.from.evidence.split("#")[0]}`, x.from.brain].map((o) => `${o}\u0000${x.toward.brain}/${x.toward.endpoint}`);
  const sure = new Set(crossings.filter((x) => x.declared).flatMap(callers));
  const unconfirmed = [...new Set(crossings.filter((x) => !x.declared).flatMap(callers))].filter((k) => !sure.has(k)).sort();
  const mapLines = [...lines.values()].sort((x, y) => (x[0] + x[1] + x[2] < y[0] + y[1] + y[2] ? -1 : 1));
  // Impact and the relations between features also cross brains: a front end's screen calls a
  // back end's endpoint, and that screen's feature uses the one that implements the endpoint. Without this, changing a
  // back-end table never reached the screens that show it.
  const implementedBy = new Map<string, string[]>();
  for (const d of parts.flatMap((p) => p.dependencies)) if (d[2] === "implements") (implementedBy.get(d[1]) ?? implementedBy.set(d[1], []).get(d[1])!).push(d[0]);
  // Only the ones that start from a screen: a call in the name of the whole service, through it, would reach all the
  // front end's features, and that says nothing.
  const fromScreens = cross.filter((x) => !x.noScreen);
  const usesBetween = new Map<string, { to: string; b: string; endpoints: Set<string> }>();
  for (const x of fromScreens) {
    for (const fa of implementedBy.get(x.to) ?? []) {
      for (const fb of implementedBy.get(x.b) ?? []) {
        if (fa === fb) continue;
        const k = `${fa}\u0000${fb}`;
        (usesBetween.get(k) ?? usesBetween.set(k, { to: fa, b: fb, endpoints: new Set() }).get(k)!).endpoints.add(x.b);
      }
    }
  }
  // By packages: each screen (or the service, if it does not start from one) uses the other brain's component, and its
  // feature does too, so changing the component reaches it in the impact.
  const use = new Map<string, { to: string; b: string; ev: string; v: string }>();
  for (const u of packages.components) {
    const b = `${u.toward.brain}/${u.toward.component}`;
    for (const o of u.from.screens.length ? u.from.screens : [u.from.svc]) {
      const a = `${u.from.brain}/${o}`;
      if (!use.has(`${a}\u0000${b}`)) use.set(`${a}\u0000${b}`, { to: a, b, ev: u.from.evidence, v: "uses" });
      for (const f of implementedBy.get(a) ?? []) if (!use.has(`${f}\u0000${b}`)) use.set(`${f}\u0000${b}`, { to: f, b, ev: u.from.evidence, v: "uses" });
    }
  }
  for (const d of packages.dependencies) {
    const a = `${d.from.brain}/${d.from.svc}`, b = `${d.toward.brain}/${d.toward.node}`;
    if (!use.has(`${a}\u0000${b}`)) use.set(`${a}\u0000${b}`, { to: a, b, ev: d.from.evidence, v: "depends_on" });
  }
  const byPackage = [...use.values()].sort((x, y) => (x.to + x.b < y.to + y.b ? -1 : 1));
  const depsCross: Array<[string, string, string, number]> = [
    ...byPackage.map((x) => [x.to, x.b, x.v, 1] as [string, string, string, number]),
    ...fromScreens.map((x) => [x.to, x.b, "calls", x.times] as [string, string, string, number]),
    ...[...usesBetween.values()].sort((x, y) => (x.to + x.b < y.to + y.b ? -1 : 1)).map((u) => [u.to, u.b, "uses", u.endpoints.size] as [string, string, string, number]),
  ];
  return {
    brains: brains.map((c, i) => ({ name: c.name, unreviewed: c.unreviewed, nodes: parts[i]!.nodes.length, ...(c.roots ? { roots: c.roots } : {}) })),
    // Each row says which brain it is from (`c`); the ones without a code index contribute no rows.
    fidelity: parts.some((p) => p.fidelity)
      ? {
          files: parts.flatMap((p, i) => (p.fidelity?.files ?? []).map((a) => ({ ...a, c: i }))),
          uncertain: parts.flatMap((p, i) => (p.fidelity?.uncertain ?? []).map((a) => ({ ...a, c: i }))),
          extractors: parts.flatMap((p, i) => (p.fidelity?.extractors ?? []).map((a) => ({ ...a, c: i }))),
          plan: parts.find((p) => p.fidelity)!.fidelity!.plan,
        }
      : null,
    // The drift of each brain that has a code index, with its own (`c`).
    drift: parts.some((p) => p.drift) ? parts.flatMap((p, i) => (p.drift ?? []).map((d) => ({ ...d, c: i }))) : null,
    driftPlan: parts.find((p) => p.driftPlan)?.driftPlan ?? null,
    // Unassigned of all the brains, each with its own (`c`); `null` if none has a code index.
    unassigned: parts.some((p) => p.unassigned) ? parts.flatMap((p, i) => (p.unassigned ?? []).map((a) => ({ ...a, c: i }))) : null,
    // The "Not product" marks of each brain, with its own (`c`).
    notProduct: parts.some((p) => p.notProduct) ? parts.flatMap((p, i) => (p.notProduct ?? []).map((a) => ({ ...a, c: i }))) : null,
    // The configuration and start-up of each brain, with its own (`c`).
    architecture: parts.some((p) => p.architecture) ? parts.flatMap((p, i) => (p.architecture ?? []).map((a) => ({ ...a, c: i }))) : null,
    structure: parts.some((p) => p.structure) ? parts.flatMap((p, i) => (p.structure ?? []).map((a) => ({ ...a, c: i }))) : null,
    // The symbols of all the brains in one list: each one's indexes are shifted by those of the previous ones.
    code: parts.some((p) => p.code) ? joinCode(parts.map((p) => p.code)) : null,
    contracts: parts.flatMap((p) => p.contracts),
    calls: [
      ...parts.flatMap((p) => p.calls),
      ...crossings.map((x) => ({ ...fieldsOfCall(sent, x.from.evidence, x.toward.endpoint, `${x.from.brain} `), ev: x.from.evidence, e: `${x.toward.brain}/${x.toward.endpoint}` })),
    ],
    outdated: parts.flatMap((p, i) => p.outdated.map((o) => ({ ...o, c: i, brain: brains[i]!.name }))),
    connections: connections,
    // End-to-end traces that cross from one brain to another; they already come with prefixed ids.
    cross: traces,
    fileCalls,
    unconfirmed,
    // What was left out of each brain (`c`), with the brains where a table of that name is in use: the same name does not prove
    // it is the same table, and the page says so.
    leftOut: brains.flatMap((b, i) => (b.leftOut && (b.leftOut.tables.length || b.leftOut.unread.length)
      ? [{ c: i, unread: b.leftOut.unread, tables: b.leftOut.tables.map((t) => [t.table, t.evidence, brains.flatMap((o, j) => (j !== i && usedTables[j]!.has(t.table.toLowerCase()) ? [j] : []))] as [string, string, number[]]) }]
      : [])),
    dependencies: [...parts.flatMap((p) => p.dependencies), ...depsCross],
    // A call another brain serves is not one that leaves the project: its crossing already says where it goes.
    features: parts.flatMap((p) => p.features.map((f) => ({ ...f, walks: f.walks.map((w) => ({ ...w, steps: w.steps.map((s) => (s.touches.some((t) => t.unjoined) ? { ...s, touches: s.touches.filter((t) => !t.unjoined || !served.has(`${s.evidence.replace(/#L\d+$/, "")}#L${t.line}`)) } : s)) })) }))),
    screens: parts.flatMap((p) => p.screens),
    map3d: {
      edges: [
        ...parts.flatMap((p) => p.map3d.edges),
        ...mapLines,
        ...byPackage.filter((x) => !x.to.includes("/feat-")).map((x) => [x.to, x.b, x.v, 1] as MapEdge),
      ],
      // Pieces a line to another brain leaves from only because the file where the call is written is not in the graph.
      noFile: [...noFile].sort(),
      use: Object.assign({}, ...parts.map((p) => p.map3d.use)) as Record<string, number>,
      parents: { feat: Object.assign({}, ...parts.map((p) => p.map3d.parents.feat)) as Record<string, string>, svc: Object.assign({}, ...parts.map((p) => p.map3d.parents.svc)) as Record<string, string> },
    },
    edges: [
      ...parts.flatMap((p) => p.edges),
      ...cross.map((x) => ({ c: 0.9, d: null, e: "active", ev: x.ev, h: `${x.b.slice(0, x.b.indexOf("/"))}/${svcOf(x.b.slice(x.b.indexOf("/") + 1))}`, o: "parser", p: x.b, s: x.to, v: "calls" })),
      ...byPackage.filter((x) => !x.to.includes("/feat-")).map((x) => ({ c: 0.9, d: null, e: "active", ev: x.ev, h: x.b, o: "parser", p: null, s: x.to, v: x.v })),
    ],
    nodes: parts.flatMap((p) => p.nodes),
    initialTypes: parts[0]?.initialTypes ?? [],
  };
}

function joinCode(xs: Array<ViewerCode | null>): ViewerCode {
  const out: ViewerCode = { files: [], call: [], use: [], handler: [] };
  let base = 0;
  for (const x of xs) {
    if (!x) continue;
    const b = base;
    out.files.push(...x.files);
    out.call.push(...x.call.map((t) => [t[0] + b, t[1] + b, ...t.slice(2)] as ViewerCode["call"][number]));
    out.use.push(...x.use.map((t) => [t[0] + b, t[1] + b, ...t.slice(2)] as ViewerCode["use"][number]));
    out.handler.push(...x.handler.map(([s, e]) => [s + b, e] as [number, string]));
    if (x.unresolved?.length) (out.unresolved ??= []).push(...x.unresolved);
    base += x.files.reduce((n, a) => n + a[1].length, 0);
  }
  return out;
}

export function renderBrainsViewer(brains: ViewerBrain[], crossings: Crossing[], connections: ConnectionSummary[], traces?: CrossTraces, packages?: ByPackage): string {
  return viewerPage(brainsData(brains, crossings, connections, traces, packages));
}
