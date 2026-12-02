import { createWalker, IS_TEST, SCREEN_LIMITS, type ExtractionEdge, type FileStructure, type FeatPage, type Step, type Touch } from "./features.js";
import { CONFIDENCE, isWithin, ORIGINS, verbAllows, type Graph, type GraphEdge, type Origin, type Verb } from "./schema.js";

/**
 * Fine relations: what the service-level graph does not say. They come from the extraction and the walks, with the line
 * of the access or call as evidence:
 * - endpoint → table (`reads_from`/`writes_to`) and endpoint → service or external (`calls`, with `endpoint` if known):
 *   what the method that serves it touches and what it calls, without crossing HTTP.
 * - screen → service (`calls`, with `endpoint`): the calls to the back end in its component tree.
 * - endpoint → feature (`implements`): the handler is in the feature's `code`.
 * - feature → table, service, external or queue: accesses, calls and messages inside its `code`.
 * - endpoint → queue (`publishes_to`/`consumes_from`): the messages its walk publishes or consumes.
 * - feature → feature (`depends_on`): it calls an endpoint the other implements.
 * - feature → library (`depends_on`): a file of its imports or calls one in the library's `code`.
 * Each edge inherits the origin and data of the access or call of the extraction it comes from: an inferred call gives an
 * inferred relation.
 */

const EV = /^([^:]+:[^#]+)(?:#L(\d+))?/;
const IS_SERVICE_VERB = new Set(["calls", "reads_from", "writes_to", "publishes_to", "consumes_from"]);
/**
 * Walk of an endpoint inside its service: complete, without jumping to others over HTTP. No limit (dec. 264): with 200
 * steps and 12 levels, endpoints with long walks lost relations with tables on compile, without notice.
 */
const LIMITS_ENDPOINT = { steps: Infinity, level: Infinity };

export function fineEdges(
  graph: Graph,
  feats: FeatPage[],
  edges: ExtractionEdge[],
  structure: Map<string, FileStructure>,
  withoutPage: Array<{ verb: string; table: string; evidence: string }>,
  libs: Array<{ id: string; code: string[] }> = [],
): GraphEdge[] {
  const node = new Map(graph.nodes.map((n) => [n.id, n]));
  const out: GraphEdge[] = [];
  type Cites = { evidence: string; origin?: string | undefined; data?: string | null | undefined };
  const add = (from: string, verb: Verb, until: string, c: Cites, endpoint: string | null = null) => {
    const d = node.get(from), h = node.get(until);
    if (!d || !h || from === until || !verbAllows(verb, d.type, h.type)) return;
    if (endpoint !== null && node.get(endpoint)?.type !== "endpoint") endpoint = null;
    const origin: Origin = (ORIGINS as readonly string[]).includes(c.origin ?? "") && c.origin !== "curated" ? (c.origin as Origin) : "parser";
    out.push({ confidence: CONFIDENCE[origin], data: c.data ?? null, from: from, endpoint, status: "active", evidence: c.evidence, to: until, origin: origin, verb: verb });
  };

  // Accesses and calls per file, to cite the exact line of what a step touches.
  const byFile = new Map<string, Array<{ line: number; to: ExtractionEdge }>>();
  for (const a of edges) {
    const m = EV.exec(a.evidence);
    if (!m?.[2]) continue;
    (byFile.get(m[1]!) ?? byFile.set(m[1]!, []).get(m[1]!)!).push({ line: Number(m[2]), to: a });
  }
  const citesOf = (p: Step, t: Touch): Cites => {
    const m = EV.exec(p.evidence);
    if (!m?.[2]) return { evidence: p.evidence };
    const startLine = Number(m[2]);
    const s = structure.get(m[1]!)?.symbols.find((x) => x.name === p.symbol && x.line === startLine);
    const endLine = s?.end ?? startLine;
    const first = (byFile.get(m[1]!) ?? [])
      .filter((x) => x.line >= startLine && x.line <= endLine && x.to.verb === t.verb && x.to.to === t.to && x.to.endpoint === t.endpoint)
      .sort((x, y) => x.line - y.line)[0];
    return first ? first.to : { evidence: p.evidence };
  };
  /** What each step of its own in a walk touches (repeated ones only summarize what was already seen). */
  const touches = (steps: Step[]) => steps.filter((p) => !p.repeats).flatMap((p) => p.touches.filter((t) => !t.noPage).map((t) => ({ p, t })));

  const rec = createWalker(graph, structure, edges, withoutPage, LIMITS_ENDPOINT);
  const screenWalker = createWalker(graph, structure, edges, withoutPage, SCREEN_LIMITS);
  const inCode = (ev: string, code: string[]) => code.some((c) => isWithin(ev, c));
  const ownersOf = new Map<string, string[]>();

  for (const n of graph.nodes) {
    if (n.type === "endpoint") {
      const ev = n.attributes["evidence"];
      const owners = typeof ev === "string" ? feats.filter((f) => inCode(ev, f.code)).map((f) => f.id) : [];
      ownersOf.set(n.id, owners);
      for (const f of owners) add(n.id, "implements", f, { evidence: ev as string });
      for (const { p, t } of touches(rec.fromEndpoint(n.id).steps)) {
        if (t.verb === "reads_from" || t.verb === "writes_to") add(n.id, t.verb, t.to, citesOf(p, t));
        else if (t.verb === "calls") add(n.id, "calls", t.to, citesOf(p, t), t.endpoint);
        else if (t.verb === "publishes_to" || t.verb === "consumes_from") add(n.id, t.verb, t.to, citesOf(p, t));
      }
    } else if (n.type === "screen") {
      for (const c of (n.attributes as { components?: string[] }).components ?? []) {
        const i = c.lastIndexOf("#");
        if (i < 0) continue;
        for (const { p, t } of touches(screenWalker.fromSymbol(c.slice(0, i), c.slice(i + 1)).steps)) {
          if (t.verb === "calls") add(n.id, "calls", t.to, citesOf(p, t), t.endpoint);
        }
      }
    }
  }

  // Between services: what the index resolved holds even if the service's page does not declare it. If the page declares
  // it, the curated one wins; this way a freshly indexed brain already has its relations without editing pages by hand.
  for (const a of edges) {
    if (!IS_SERVICE_VERB.has(a.verb) || node.get(a.from)?.type !== "svc" || IS_TEST.test(a.evidence.replace(/#L.*$/, ""))) continue;
    add(a.from, a.verb as Verb, a.to, a, a.endpoint);
  }

  for (const f of feats) {
    for (const a of edges) {
      if (!inCode(a.evidence, f.code) || IS_TEST.test(a.evidence.replace(/#L.*$/, ""))) continue;
      if (a.verb === "reads_from" || a.verb === "writes_to" || a.verb === "publishes_to" || a.verb === "consumes_from") add(f.id, a.verb, a.to, a);
      else if (a.verb === "calls") {
        add(f.id, "calls", a.to, a, a.endpoint);
        for (const other of a.endpoint ? (ownersOf.get(a.endpoint) ?? []) : []) add(f.id, "depends_on", other, { evidence: a.evidence, origin: a.origin });
      }
    }
  }
  // Shared code: a feature (or another library) depends on a library if one of its files imports or calls one in the
  // library. The evidence is the importing file, the first in order.
  if (libs.length) {
    const use = new Map<string, string>();
    for (const [file, e] of [...structure.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      if (IS_TEST.test(file.slice(file.indexOf(":") + 1))) continue;
      const repo = file.slice(0, file.indexOf(":"));
      const targets = new Set([...e.imports, ...e.invokes.map((i) => i.file)].map((r) => `${repo}:${r}`));
      const owners = [...feats, ...libs].filter((d) => inCode(file, d.code));
      for (const target of targets) {
        for (const lib of libs) {
          if (!inCode(target, lib.code)) continue;
          for (const d of owners) {
            const k = `${d.id}\u0000${lib.id}`;
            if (d.id !== lib.id && !inCode(target, d.code) && !use.has(k)) use.set(k, file);
          }
        }
      }
    }
    for (const [k, file] of use) add(k.slice(0, k.indexOf("\u0000")), "depends_on", k.slice(k.indexOf("\u0000") + 1), { evidence: file });
  }
  return out;
}
