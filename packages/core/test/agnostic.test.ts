import { describe, expect, it } from "vitest";
import { compile, graphDependencies, dependsOn, impact, renderIndex, type Source } from "../src/index.js";

/** Minimal hand-written pages: a project with queues and its own node types. */
const page = (path: string, fm: string[]): Source => ({ path: path, content: ["---", ...fm, "---", "# x", ""].join("\n") });
const pages: Source[] = [
  page("technology/repo-a.md", ["id: repo-a", "type: repo", "name: a", "summary: Repo."]),
  page("technology/svc-pagos.md", ["id: svc-pagos", "type: svc", "name: pagos", "summary: Cobra.", "lives_in: [repo-a]", "relations:", "  - {verb: publishes_to, target: queue-pago-confirmado}"]),
  page("technology/svc-reservas.md", ["id: svc-reservas", "type: svc", "name: reservas", "summary: Reserva.", "lives_in: [repo-a]", "relations:", "  - {verb: consumes_from, target: queue-pago-confirmado}"]),
  page("technology/svc-auditoria.md", ["id: svc-auditoria", "type: svc", "name: auditoria", "summary: Audita.", "lives_in: [repo-a]", "relations:", "  - {verb: publishes_to, target: queue-pago-confirmado}"]),
  page("technology/queue-pago-confirmado.md", ["id: queue-pago-confirmado", "type: queue", "name: pago.confirmado", "summary: Evento."]),
  // A custom type: a scheduled job that writes to a table and calls a service.
  page("technology/job-cierre-diario.md", ["id: job-cierre-diario", "type: job", "name: Cierre diario", "summary: Cierra la caja.", "relations:", "  - {verb: writes_to, target: table-caja}", "  - {verb: calls, target: svc-pagos}"]),
  page("technology/table-caja.md", ["id: table-caja", "type: table", "name: caja", "summary: Caja."]),
];

describe("project with its own queues and types", () => {
  const s = compile({ pages: pages, contracts: [], files: [] });
  const deps = graphDependencies(s.graph, s.features ?? []);
  const ids = (nv: Array<Array<{ id: string }>>) => nv.map((n) => n.map((x) => x.id));

  it("compiles its own node type and lists it in the index", () => {
    expect(s.graph.nodes.find((n) => n.id === "job-cierre-diario")?.type).toBe("job");
    expect(renderIndex(s.graph)).toMatch(/## job\n\n.*job-cierre-diario/);
  });

  it("if a publisher changes, its consumers are affected, not the other publishers", () => {
    expect(ids(impact(deps, "svc-pagos"))).toEqual([["job-cierre-diario", "queue-pago-confirmado"], ["svc-reservas"]]);
    // If the queue changes, all: those that publish and those that consume.
    expect(ids(impact(deps, "queue-pago-confirmado"))[0]).toEqual(["svc-auditoria", "svc-pagos", "svc-reservas"]);
  });

  it("a consumer depends on its publishers; the custom type has impact and dependencies", () => {
    const type = (id: string) => s.graph.nodes.find((n) => n.id === id)?.type;
    expect(ids(dependsOn(deps, "svc-reservas", type))).toEqual([["queue-pago-confirmado"], ["svc-auditoria", "svc-pagos"]]);
    expect(ids(impact(deps, "table-caja"))).toEqual([["job-cierre-diario"]]);
    expect(ids(dependsOn(deps, "job-cierre-diario", type))).toEqual([["svc-pagos", "table-caja"]]);
  });
});
