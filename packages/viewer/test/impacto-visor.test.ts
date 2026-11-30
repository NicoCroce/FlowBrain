import { describe, expect, it } from "vitest";
import { entradaImpactoCodigo, IMPACTO_CODIGO_JS, impactoDe, simbolosDelVisor, SUBIR_JS } from "@flowbrain/core";
import { IMPACTO_VISOR_JS } from "../src/impacto-visor.js";
import { backDePedidos } from "../../core/test/fixture-capas.js";

type Nivel = Array<{ id: string; via: string; verbo: string; profundidad: number }>;
const visor = new Function(`${SUBIR_JS}\n${IMPACTO_CODIGO_JS}\n${IMPACTO_VISOR_JS}; return { indiceDelVisor: indiceDelVisor, impactoDelVisor: impactoDelVisor };`)() as {
  indiceDelVisor(cod: unknown): unknown;
  impactoDelVisor(id: string, x: unknown, g: unknown): Nivel[];
};

describe("Impacto del visor = impacto del MCP (dec. 283)", () => {
  it("el mismo símbolo da las mismas piezas, a la misma profundidad y por el mismo camino", () => {
    const { ctx } = backDePedidos(true);
    const ix = ctx.codigo!;
    // El visor, con sus datos (los que embebe la página): el índice corto, los nodos, las fichas y las dependencias.
    const nodes = ctx.graph.nodes.map((n) => ({ id: n.id, t: n.tipo, n: n.nombre, ...(Object.keys(n.atributos).length ? { at: n.atributos } : {}) }));
    const porId = Object.fromEntries(nodes.map((n) => [n.id, n]));
    const X = visor.indiceDelVisor(simbolosDelVisor(ctx));
    const id = "repo-a:src/auditoria.repository.ts#AuditoriaRepo.guardar";
    const delVisor = visor.impactoDelVisor(id, X, { nodes, fichas: [...ix.fichas.values()], deps: ix.dependencias, porId }).flat();
    // El MCP.
    const mcp = (impactoDe(ctx, { pieza: "AuditoriaRepo.guardar" }) as unknown as { afectados: Array<{ profundidad: number; pieza: string }> }).afectados;
    const desdeMcp = mcp.map((a) => `${a.profundidad} ${a.pieza.includes(" @ ") ? `${a.pieza.split(" @ ")[1]!.replace(/#L\d+$/, "")}#${a.pieza.split(" @ ")[0]}` : a.pieza}`);
    expect(delVisor.map((x) => `${x.profundidad} ${x.id}`)).toEqual(desdeMcp);
    expect(delVisor.length).toBeGreaterThan(3);
    // El camino (por quién se llegó a cada una) también coincide: la entrada del core y la del visor dan lo mismo.
    const { impactoDeCodigo } = new Function(`${SUBIR_JS}\n${IMPACTO_CODIGO_JS}; return { impactoDeCodigo: impactoDeCodigo };`)() as { impactoDeCodigo: (o: string[], e: unknown) => Nivel[] };
    const delCore = impactoDeCodigo([id], entradaImpactoCodigo(ctx, ix)).flat();
    expect(delVisor.map((x) => [x.id, x.via, x.verbo, x.profundidad])).toEqual(delCore.map((x) => [x.id, x.via, x.verbo, x.profundidad]));
  });

  it("una funcionalidad dueña por carpeta también es puente (antes el visor solo veía la que nombraba el archivo exacto)", () => {
    const { ctx } = backDePedidos(true);
    const nodes = ctx.graph.nodes.map((n) => ({ id: n.id, t: n.tipo }));
    const X = visor.indiceDelVisor(simbolosDelVisor(ctx));
    const r = visor.impactoDelVisor("repo-a:src/pedidos.repository.ts#PedidosRepo.insertar", X, { nodes, fichas: [...ctx.codigo!.fichas.values()], deps: ctx.codigo!.dependencias, porId: Object.fromEntries(nodes.map((n) => [n.id, n])) }).flat();
    expect(r.find((x) => x.id === "feat-pedidos")).toMatchObject({ verbo: "tiene_codigo", profundidad: 1 });
  });

  it("con varios cerebros (ids con «cerebro/»), la funcionalidad dueña y el endpoint se encuentran igual", () => {
    const { ctx } = backDePedidos(true);
    const cod = simbolosDelVisor(ctx)!;
    // Como lo arma el visor de varios cerebros: archivos, nodos y fichas con el prefijo; el código de la ficha, sin él.
    const conPre = { ...cod, archivos: cod.archivos.map(([a, ss]) => [`api/${a}`, ss] as typeof cod.archivos[number]), atiende: cod.atiende.map(([i, ep]) => [i, `api/${ep}`] as [number, string]) };
    const nodes = ctx.graph.nodes.map((n) => ({ id: `api/${n.id}`, t: n.tipo }));
    const fichas = [...ctx.codigo!.fichas.values()].map((f) => ({ ...f, id: `api/${f.id}` }));
    const deps = ctx.codigo!.dependencias.map((d) => [`api/${d[0]}`, `api/${d[1]}`, d[2], d[3]]);
    const r = visor.impactoDelVisor("api/repo-a:src/auditoria.repository.ts#AuditoriaRepo.guardar", visor.indiceDelVisor(conPre), { nodes, fichas, deps, porId: Object.fromEntries(nodes.map((n) => [n.id, n])) }).flat();
    expect(r.map((x) => `${x.profundidad} ${x.id}`)).toEqual([
      "1 api/feat-pedidos",
      "1 api/repo-a:src/pedidos.controller.ts#PedidosController.crear",
      "1 api/repo-a:src/util/armar.ts#armarPedido",
      "2 api/repo-a:src/pedidos.service.ts#PedidosService.crear",
      "2 api/svc-a:POST:/pedidos",
    ]);
  });
});
