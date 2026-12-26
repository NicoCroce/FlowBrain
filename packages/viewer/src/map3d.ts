import type { Card, Graph } from "@flowbrain/core";

/** An edge of the map: from, to, verb, times and, if it crosses to another brain without a declared connection, `1` (probable). */
export type MapEdge = [string, string, string, number, 1?];

/**
 * Data of the viewer's "3D Map": aggregated edges (with how many times each relation appears in the code), each
 * node's usage and who is the "parent" of whom depending on how it is grouped (by feature or by service). Dragging or detaching
 * a node takes its children along. It combines the graph with the feature cards, which are the ones that join endpoints,
 * tables and files with their feature.
 */
export interface Map3D {
  /**
   * `[from, to, verb, times]`, sorted. `path` joins an endpoint with the files it goes through; `test`,
   * a test file with the feature it tests (times: its cases).
   */
  edges: MapEdge[];
  /** Appearances in the code: sum of the `times` of its edges, not counting `contains` or `lives_in`. */
  use: Record<string, number>;
  /** Parent of each node when grouping by feature (`feat`) or by service (`svc`). */
  parents: { feat: Record<string, string>; svc: Record<string, string> };
}

const STRUCTURAL = new Set(["contains", "lives_in"]);

export function graphMap3d(graph: Graph, cards: Card[] = []): Map3D {
  const kind = new Map(graph.nodes.map((n) => [n.id, n.type]));
  const added = new Map<string, [string, string, string, number]>();
  const add = (sinceValue: string, to: string, verb: string, times = 1) => {
    if (!kind.has(sinceValue) || !kind.has(to) || kind.get(sinceValue) === "contract" || kind.get(to) === "contract") return;
    const k = sinceValue + "\u0000" + to + "\u0000" + verb;
    const a = added.get(k);
    if (a) a[3] += times;
    else added.set(k, [sinceValue, to, verb, times]);
  };

  const repoOf: Record<string, string> = {};
  const dbOf: Record<string, string> = {};
  for (const e of graph.edges) {
    if (e.verb === "exposes") continue;
    // What leaves a feature (calls, tables, other features) is added by the cards, with their times.
    if (kind.get(e.from) === "feat") continue;
    if (e.verb === "calls" && e.endpoint && kind.get(e.endpoint) === "endpoint") add(e.from, e.endpoint, "calls");
    else add(e.from, e.to, e.verb);
    if (e.verb === "lives_in" && kind.get(e.to) === "repo" && !repoOf[e.from]) repoOf[e.from] = e.to;
    if (e.verb === "lives_in" && kind.get(e.to) === "db" && !dbOf[e.from]) dbOf[e.from] = e.to;
    if (e.verb === "contains" && kind.get(e.from) === "repo" && kind.get(e.to) === "file" && !repoOf[e.to]) repoOf[e.to] = e.from;
  }

  // An endpoint lives in the service of its id (`svc-x:GET:/path`).
  const svcOf: Record<string, string> = {};
  for (const n of graph.nodes) {
    if (n.type !== "endpoint") continue;
    const svc = n.id.split(":")[0]!;
    if (kind.get(svc) === "svc") {
      svcOf[n.id] = svc;
      if (!added.has(svc + "\u0000" + n.id + "\u0000contains")) add(svc, n.id, "contains");
    }
  }

  const featOfEndpoint: Record<string, string> = {};
  const endpointOfFile: Record<string, string> = {};
  const featOfFile: Record<string, string> = {};
  const ownerOfTable: Record<string, [string, number]> = {};
  const featOfScreen: Record<string, string> = {};
  const featOfTest: Record<string, string> = {};
  const files = graph.nodes.filter((n) => n.type === "file").map((n) => n.id);
  for (const f of cards) {
    for (const ep of f.exposes) {
      add(ep, f.id, "implements");
      if (!featOfEndpoint[ep] && kind.has(ep)) featOfEndpoint[ep] = f.id;
    }
    for (const d of f.data) {
      if (d.reads) add(f.id, d.table, "reads_from", d.reads);
      if (d.writes) add(f.id, d.table, "writes_to", d.writes);
      const weight = d.reads + d.writes;
      const actual = ownerOfTable[d.table];
      if (!actual || weight > actual[1]) ownerOfTable[d.table] = [f.id, weight];
    }
    for (const u of f.uses) add(f.id, u.endpoint && kind.has(u.endpoint) ? u.endpoint : u.to, "calls", u.times);
    for (const r of f.walks)
      for (const p of r.steps) {
        const file = p.evidence.split("#")[0]!;
        if (kind.get(file) !== "file") continue;
        add(r.endpoint, file, "walk");
        if (!endpointOfFile[file]) endpointOfFile[file] = r.endpoint;
      }
    for (const p of f.screens ?? []) {
      if (!featOfScreen[p.id]) featOfScreen[p.id] = f.id;
      for (const ep of p.endpoints) add(p.id, ep, "calls");
    }
    // A test hangs from the feature it tests, with its cases as weight.
    for (const t of f.tests ?? []) {
      if (kind.get(t.file) !== "file") continue;
      add(t.file, f.id, "test", t.cases.length);
      if (!featOfTest[t.file]) featOfTest[t.file] = f.id;
    }
    for (const c of f.code)
      for (const a of files) if (!featOfFile[a] && (a === c || a.startsWith(c + "/"))) featOfFile[a] = f.id;
  }

  const edgesItem = [...added.values()].sort((a, b) => (a[0] + "\u0000" + a[1] + "\u0000" + a[2] < b[0] + "\u0000" + b[1] + "\u0000" + b[2] ? -1 : 1));
  const usage: Record<string, number> = {};
  for (const n of graph.nodes) if (n.type !== "contract") usage[n.id] = 0;
  for (const [d, h, v, c] of edgesItem) {
    if (STRUCTURAL.has(v)) continue;
    usage[d]! += c;
    usage[h]! += c;
  }

  const parentsItem: Map3D["parents"] = { feat: {}, svc: {} };
  for (const n of graph.nodes) {
    const id = n.id;
    let feat: string | undefined, svc: string | undefined;
    if (n.type === "svc" || n.type === "lib") feat = svc = repoOf[id];
    else if (n.type === "endpoint") {
      feat = featOfEndpoint[id] ?? svcOf[id];
      svc = svcOf[id];
    } else if (n.type === "table") {
      feat = ownerOfTable[id]?.[0];
      svc = dbOf[id];
    } else if (n.type === "screen") {
      svc = n.id.slice(0, n.id.indexOf(":screen:"));
      feat = featOfScreen[id] ?? svc;
    } else if (n.type === "file") {
      feat = featOfTest[id] ?? endpointOfFile[id] ?? featOfFile[id] ?? repoOf[id];
      svc = endpointOfFile[id] ?? repoOf[id];
    }
    if (feat && feat !== id) parentsItem.feat[id] = feat;
    if (svc && svc !== id) parentsItem.svc[id] = svc;
  }
  return { edges: edgesItem, use: usage, parents: parentsItem };
}
