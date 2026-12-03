import { cmp } from "./canonical.js";

/**
 * Pieces of the graph that no relation joins to another one, by type. In a healthy graph there are none: a service
 * lives in its repo, an endpoint hangs from its service, a file from its repo. So a piece left alone is either real
 * (something nobody uses yet) or a reading rule that produced it wrongly; and when it is every piece of a type, it is
 * almost always the rule. It is counted after every compile so that nobody has to find it by looking at the map.
 */
export interface UnlinkedType {
  type: string;
  /** Pieces of that type in the graph. */
  total: number;
  /** Ids of the ones with no relation at all, in order. Never cut here: whoever shows them says how many it leaves out. */
  ids: string[];
}

export function unlinkedByType(graph: { nodes: ReadonlyArray<{ id: string; type: string }>; edges: ReadonlyArray<{ from: string; to: string }> }): UnlinkedType[] {
  const linked = new Set<string>();
  // A relation of a piece with itself joins it to nothing.
  for (const e of graph.edges) if (e.from !== e.to) linked.add(e.from).add(e.to);
  const byType = new Map<string, UnlinkedType>();
  for (const n of graph.nodes) {
    const t = byType.get(n.type) ?? { type: n.type, total: 0, ids: [] };
    byType.set(n.type, t);
    t.total++;
    if (!linked.has(n.id)) t.ids.push(n.id);
  }
  return [...byType.values()]
    .filter((t) => t.ids.length > 0)
    .map((t) => ({ ...t, ids: t.ids.sort(cmp) }))
    .sort((a, b) => b.ids.length - a.ids.length || cmp(a.type, b.type));
}
