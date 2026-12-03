import { describe, expect, it } from "vitest";
import { unlinkedByType } from "../src/unlinked.js";

const node = (id: string, type: string) => ({ id, type });
const edge = (from: string, to: string) => ({ from, to });

describe("pieces no relation joins to another one", () => {
  it("a graph where everything is joined has none", () => {
    const graph = { nodes: [node("repo-shop", "repo"), node("svc-api", "svc"), node("svc-api:GET:/orders", "endpoint")], edges: [edge("svc-api", "repo-shop"), edge("svc-api", "svc-api:GET:/orders")] };
    expect(unlinkedByType(graph)).toEqual([]);
  });

  it("counts them by type, with every id, the type with most first", () => {
    const graph = {
      nodes: [node("svc-web", "svc"), node("svc-web:component:Zeta", "component"), node("svc-web:component:Alfa", "component"), node("table-orders", "table"), node("table-users", "table")],
      edges: [edge("svc-web", "table-users")],
    };
    expect(unlinkedByType(graph)).toEqual([
      { type: "component", total: 2, ids: ["svc-web:component:Alfa", "svc-web:component:Zeta"] },
      { type: "table", total: 2, ids: ["table-orders"] },
    ]);
  });

  it("a relation of a piece with itself does not join it to anything", () => {
    expect(unlinkedByType({ nodes: [node("feat-a", "feat")], edges: [edge("feat-a", "feat-a")] })).toEqual([{ type: "feat", total: 1, ids: ["feat-a"] }]);
  });
});
