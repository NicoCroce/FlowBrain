import { cmpTuple, stringifyCompact } from "../canonical.js";
import { CONFIDENCE, type Status, type GraphEdge, type GraphNode, type Verb } from "../schema.js";
import { reachedTypes } from "../contract-types.js";
import type { Context } from "./context.js";

export const PROJECTIONS = ["summary", "relations", "contract", "full"] as const;
export type Projection = (typeof PROJECTIONS)[number];

/** Verbs that are not shown as relations of a node (they are seen through the `contract` projection). */
const HIDDEN_VERBS: readonly Verb[] = ["contains", "exposes"];

export interface ProjectedEdge {
  confidence: number;
  direction: "in" | "out";
  endpoint: string | null;
  status: Status;
  evidence: string | null;
  node: string;
  verb: Verb;
}

export interface ExpandedType {
  /** Its fields; `null` when it is not an object by itself (a list, a union, a scalar): the shapes it names are in `types`. */
  shape: Record<string, string> | null;
  name: string;
  /** The other shapes it reaches (the item of a list, a nested object), all the way down. */
  types?: Record<string, Record<string, string>>;
  /** Validations by shape and field, as the code says them (`min 1`, `email`, `default 10`). */
  rules?: Record<string, Record<string, string[]>>;
  /** Validations of the whole value (a body that is just an email). */
  validates?: string[];
  /** Where it is declared (`repo:path#Ln`): its schema. */
  declaredIn?: string;
}

export interface ProjectedEndpoint {
  evidence: string;
  id: string;
  called_by: string[];
  method: string;
  request: ExpandedType | null;
  response: ExpandedType | null;
  /** Query parameters, if the contract brings them. */
  query?: ExpandedType;
  /** Path parameters, if a schema declares them. */
  params?: ExpandedType;
  /** It is known to receive nothing. Without it, a `null` request is one that could not be read. */
  noInput?: true;
  path: string;
  /** `CRON`: when it runs. */
  schedule?: string;
  /** `GRPC`: where the rpc is declared in the `.proto`. */
  proto?: string;
}

export interface Item {
  status: Status;
  id: string;
  name: string;
  summary: string | null;
  type: string;
  edges?: ProjectedEdge[];
  endpoints?: ProjectedEndpoint[];
  prose?: string;
  [extra: string]: unknown;
}

export interface Omitted {
  edges: number;
  endpoints: number;
  nodes: number;
  prose: number;
  hops: number;
}

export const tokens = (value: unknown): number => Math.ceil(stringifyCompact(value).length / 4);

const nodeConf = (n: GraphNode) => CONFIDENCE[n.origin] ?? 0.5;
export { nodeConf };

function edgesOf(ctx: Context, id: string): ProjectedEdge[] {
  const out: ProjectedEdge[] = [];
  const push = (e: GraphEdge, direction: "in" | "out") => {
    if (HIDDEN_VERBS.includes(e.verb)) return;
    out.push({
      confidence: e.confidence,
      direction: direction,
      endpoint: e.endpoint,
      status: e.status,
      evidence: e.evidence,
      node: direction === "out" ? e.to : e.from,
      verb: e.verb,
    });
  };
  for (const e of ctx.outgoing.get(id) ?? []) push(e, "out");
  for (const e of ctx.incoming.get(id) ?? []) push(e, "in");
  return out.sort(
    (a, b) =>
      b.confidence - a.confidence ||
      cmpTuple([a.direction === "out" ? "0" : "1", a.verb, a.node, a.endpoint ?? ""], [b.direction === "out" ? "0" : "1", b.verb, b.node, b.endpoint ?? ""]),
  );
}

type Side = "request" | "query" | "params" | "response";
type SideData = { declared_in?: Partial<Record<Side, string>>; validates?: Partial<Record<Side, string[]>> };

function expand(ctx: Context, svc: string, name: string | null | undefined, side: Side, a: SideData): ExpandedType | null {
  if (!name) return null;
  const c = ctx.contracts.get(svc);
  const { types, rules } = c ? reachedTypes(name, c) : { types: {}, rules: {} };
  const { [name]: shape, ...others } = types;
  return {
    shape: shape ?? null,
    name: name,
    ...(Object.keys(others).length ? { types: others } : {}),
    ...(Object.keys(rules).length ? { rules } : {}),
    ...(a.validates?.[side] ? { validates: a.validates[side] } : {}),
    ...(a.declared_in?.[side] ? { declaredIn: a.declared_in[side] } : {}),
  };
}

/** Endpoints of a svc (from its contract), with expanded types and who calls them. */
export function endpointsOf(ctx: Context, svc: string): ProjectedEndpoint[] {
  const out: ProjectedEndpoint[] = [];
  for (const e of ctx.outgoing.get(svc) ?? []) {
    if (e.verb !== "contains") continue;
    const n = ctx.node.get(e.to);
    if (n?.type !== "endpoint") continue;
    const a = n.attributes as { evidence: string; method: string; request: string | null; response: string | null; path: string; query?: string; params?: string; no_input?: true; schedule?: string; proto?: string } & SideData;
    const query = expand(ctx, svc, a.query, "query", a), params = expand(ctx, svc, a.params, "params", a);
    const calledBy = [...new Set((ctx.incoming.get(svc) ?? []).filter((x) => x.endpoint === n.id).map((x) => x.from))].sort();
    out.push({
      evidence: a.evidence,
      id: n.id,
      called_by: calledBy,
      method: a.method,
      request: expand(ctx, svc, a.request, "request", a),
      response: expand(ctx, svc, a.response, "response", a),
      ...(query ? { query } : {}),
      ...(params ? { params } : {}),
      ...(a.no_input ? { noInput: true as const } : {}),
      path: a.path,
      ...(a.schedule ? { schedule: a.schedule } : {}),
      ...(a.proto ? { proto: a.proto } : {}),
    });
  }
  return out;
}

/** Projects a node. `extra` is added as is (depth, via, match…). */
export function project(ctx: Context, n: GraphNode, p: Projection, extra: Record<string, unknown> = {}): Item {
  const it: Item = { status: n.status, id: n.id, name: n.name, summary: n.summary, type: n.type, ...extra };
  if (p === "summary") return it;
  it.edges = edgesOf(ctx, n.id);
  if (p === "relations") return it;
  if (n.type === "svc" && ctx.contracts.has(n.id)) it.endpoints = endpointsOf(ctx, n.id);
  if (p === "contract") return it;
  const prose = ctx.prose.get(n.id);
  if (prose !== undefined) it.prose = prose;
  return it;
}

export type WithBudget<R> = R & { omitted: Omitted; truncated: boolean };

/**
 * Trims `r` until it fits in `budget` tokens. Order: prose → endpoints → edges (lowest confidence
 * first; at equal confidence, in reverse of the canonical order) → nodes from the end → hops from the end.
 */
export function adjust<R extends { nodes: Item[]; hops?: unknown[] }>(entry: R, budget: number | null): WithBudget<R> {
  const r = structuredClone(entry);
  const om: Omitted = { edges: 0, endpoints: 0, nodes: 0, prose: 0, hops: 0 };
  const output = (): WithBudget<R> => ({ ...r, omitted: { ...om }, truncated: Object.values(om).some((v) => v > 0) });
  const enters = () => budget === null || tokens(output()) <= budget;
  if (enters()) return output();

  for (let i = r.nodes.length - 1; i >= 0; i--) {
    if (r.nodes[i]!.prose === undefined) continue;
    delete r.nodes[i]!.prose;
    om.prose++;
    if (enters()) return output();
  }
  for (let i = r.nodes.length - 1; i >= 0; i--) {
    const eps = r.nodes[i]!.endpoints;
    if (eps === undefined) continue;
    om.endpoints += eps.length;
    delete r.nodes[i]!.endpoints;
    if (enters()) return output();
  }

  // Edges: fixed removal order; binary search for the smallest amount that makes it fit.
  const pool: Array<{ i: number; j: number; c: number }> = [];
  r.nodes.forEach((n, i) => n.edges?.forEach((a, j) => pool.push({ i, j, c: a.confidence })));
  pool.sort((a, b) => a.c - b.c || b.i - a.i || b.j - a.j);
  const original = r.nodes.map((n) => n.edges);
  const remove = (k: number) => {
    const outside = new Set(pool.slice(0, k).map((x) => `${x.i}:${x.j}`));
    r.nodes.forEach((n, i) => {
      const o = original[i];
      if (o !== undefined) n.edges = o.filter((_, j) => !outside.has(`${i}:${j}`));
    });
    om.edges = k;
  };
  if (pool.length > 0) {
    remove(pool.length);
    if (enters()) {
      let lo = 1;
      let hi = pool.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        remove(mid);
        if (enters()) hi = mid;
        else lo = mid + 1;
      }
      remove(lo);
      return output();
    }
  }

  const trimList = (list: unknown[], key: "nodes" | "hops") => {
    while (list.length > 0 && !enters()) {
      list.pop();
      om[key]++;
    }
  };
  trimList(r.nodes, "nodes");
  if (r.hops) trimList(r.hops, "hops");
  return output();
}
