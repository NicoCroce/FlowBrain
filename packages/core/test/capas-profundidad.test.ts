import { describe, expect, it } from "vitest";
import { capaDe, conProfundidad, crearRecorredor, fidelidad, impactoDe, origenDeCapa, quienLlama, recorrido, registrarFuenteDeCapas, trazabilidadDe, type Paso } from "../src/index.js";
import { backDePedidos } from "./fixture-capas.js";

const EP = "svc-a:POST:/pedidos";
const corto = (k: string) => k.slice(k.lastIndexOf("#") + 1);

describe("capa y profundidad, dos ejes distintos (fase 2, dec. 280-283)", () => {
  it("la profundidad no depende del orden en que están escritas las llamadas; la sangría del árbol sí (dec. 281)", () => {
    const porOrden = [true, false].map((servicioPrimero) => {
      const { graph, estructura, ctx } = backDePedidos(servicioPrimero);
      const accesos = [...ctx.codigo!.tocanTabla.entries()].flatMap(([t, qs]) => qs.map((q) => ({ dato: null, desde: "svc-a", endpoint: null, evidencia: q.evidencia, hasta: t, origen: "parser", verbo: q.verbo })));
      return crearRecorredor(graph, estructura, accesos as never).desdeEndpoint(EP).pasos;
    });
    const expandido = (ps: Paso[], s: string) => ps.find((p) => p.simbolo === s && !p.repite)!;
    // El repositorio de auditoría: lo llama el controlador directo y, más abajo, la función que arma el pedido.
    expect(porOrden.map((ps) => expandido(ps, "AuditoriaRepo.guardar").nivel)).toEqual([3, 1]);
    expect(porOrden.map((ps) => expandido(ps, "AuditoriaRepo.guardar").profundidad)).toEqual([2, 2]);
    // Todas las apariciones del mismo método llevan el mismo número.
    for (const ps of porOrden) expect(new Set(ps.filter((p) => p.simbolo === "AuditoriaRepo.guardar").map((p) => p.profundidad))).toEqual(new Set([2]));
    // Y los dos órdenes dan las mismas profundidades.
    const mapa = (ps: Paso[]) => Object.fromEntries(ps.map((p) => [p.simbolo, p.profundidad]));
    expect(mapa(porOrden[0]!)).toEqual(mapa(porOrden[1]!));
    expect(mapa(porOrden[0]!)).toEqual({ "PedidosController.crear": 1, "PedidosService.crear": 2, armarPedido: 3, "PedidosRepo.insertar": 3, "AuditoriaRepo.guardar": 2 });
  });

  it("conProfundidad: a lo ancho sobre el árbol, con base; un método repetido toma la menor", () => {
    const p = (simbolo: string, nivel: number): Paso => ({ simbolo, evidencia: `r:${simbolo}.ts#L1`, capa: "logica", nivel, desde: null, toca: [] });
    const ps = conProfundidad([p("H", 0), p("A", 1), p("B", 2), p("R", 3), p("R", 1)], 0);
    expect(ps.map((x) => `${x.simbolo}${x.profundidad}`)).toEqual(["H0", "A1", "B2", "R1", "R1"]);
    // Un ciclo no se recorre dos veces.
    const ciclo = conProfundidad([p("A", 0), p("B", 1), p("A", 2)], 5);
    expect(ciclo.map((x) => x.profundidad)).toEqual([5, 6, 5]);
  });

  it("recorrido, trazabilidad e impacto dan la misma profundidad para la misma pieza desde el mismo inicio", () => {
    const { ctx } = backDePedidos(true);
    const rec = recorrido(ctx, { desde: EP }) as unknown as { pasos: Array<{ simbolo: string; profundidad: number; capa: string }> };
    const desdeRec = Object.fromEntries(rec.pasos.map((p) => [p.simbolo, p.profundidad]));
    const t = trazabilidadDe(ctx, { nodo: EP });
    const desdeTraza = Object.fromEntries(t.cadena.filter((c) => "metodo" in c).map((c) => [(c as { metodo: string }).metodo, c.profundidad]));
    expect(desdeTraza).toEqual(desdeRec);
    // Las tablas, un salto más que el método que las toca.
    expect(t.cadena.find((c) => c.id === "tabla-auditoria")!.profundidad).toBe(3);
    // Cada paso y cada pieza de código lleva su capa; la función suelta queda sin capa.
    expect(Object.fromEntries(rec.pasos.map((p) => [p.simbolo, p.capa]))).toMatchObject({ "PedidosController.crear": "entrada", "PedidosService.crear": "logica", armarPedido: "sin_capa", "AuditoriaRepo.guardar": "datos" });
    expect(t.resumen.porCapa).toEqual({ entrada: 1, logica: 1, datos: 2, sin_capa: 1 });
    expect(t.resumen.porPieza).toMatchObject({ "service/method": 6, table: 2 });
  });

  it("quien_llama: cada llamador una vez, en su profundidad mínima, con su capa y el conteo por capa", () => {
    const { ctx } = backDePedidos(true);
    const r = quienLlama(ctx, { simbolo: "AuditoriaRepo.guardar" });
    expect(r.llamadas.map((l) => `${l.profundidad} ${corto(l.quien.split(" @ ")[0]!)} ${l.capa}`)).toEqual(["1 PedidosController.crear entrada", "1 armarPedido sin_capa", "2 PedidosService.crear logica", "3 PedidosController.crear entrada"]);
    // Las llamadas son de a una (el controlador llama al repo y al servicio); los llamadores se cuentan una vez.
    expect(r.resumen).toEqual({ llamadores: 3, porCapa: { entrada: 1, logica: 1, sin_capa: 1 }, porProfundidad: { "1": 2, "2": 1 } });
  });

  it("impacto de un símbolo: lo que lo llama o lo nombra y, por los endpoints y funcionalidades, el grafo, con profundidad", () => {
    const { ctx } = backDePedidos(true);
    const r = impactoDe(ctx, { pieza: "AuditoriaRepo.guardar" }) as unknown as { afectados: Array<{ profundidad: number; pieza: string; tipo: string; capa?: string; porque: string }>; endpoints: string[]; funcionalidades: string[]; resumen: { porCapa: Record<string, number> } };
    const linea = (a: (typeof r.afectados)[number]) => `${a.profundidad} ${a.pieza.split(" @ ")[0]} ${a.capa ?? "-"}`;
    expect(r.afectados.map(linea)).toEqual([
      "1 feat-pedidos -",
      "1 PedidosController.crear entrada",
      "1 armarPedido sin_capa",
      "2 PedidosService.crear logica",
      `2 ${EP} -`,
    ]);
    expect(r.endpoints).toEqual([EP]);
    expect(r.funcionalidades).toEqual(["feat-pedidos"]);
    expect(r.afectados.find((a) => a.pieza === EP)!.porque).toBe("is served by PedidosController.crear, which calls AuditoriaRepo.guardar");
  });

  it("las capas se pueden declarar por proyecto: una fuente registrada manda sobre la convención, y se puede quitar (dec. 280)", () => {
    expect(capaDe("repo-a:src/util/armar.ts", "armarPedido")).toBe("sin_capa");
    expect(origenDeCapa("repo-a:src/util/armar.ts")).toBe("convencion");
    const quitar = registrarFuenteDeCapas({ nombre: "perfil", capa: (p) => (p.repo === "repo-a" && p.ruta.startsWith("src/util/") ? "dominio" : undefined) });
    try {
      expect(capaDe("repo-a:src/util/armar.ts", "armarPedido")).toBe("dominio");
      expect(origenDeCapa("repo-a:src/util/armar.ts")).toBe("perfil");
      // Lo que la fuente no dice sigue saliendo de la convención.
      expect(capaDe("repo-a:src/pedidos.service.ts")).toBe("logica");
      // La fuente llega a las respuestas sin tocar el motor.
      const { ctx } = backDePedidos(true);
      expect(quienLlama(ctx, { simbolo: "AuditoriaRepo.guardar" }).resumen.porCapa).toEqual({ entrada: 1, logica: 1, dominio: 1 });
    } finally {
      quitar();
    }
    expect(capaDe("repo-a:src/util/armar.ts")).toBe("sin_capa");
    // Una fuente que dice null deja la pieza sin capa (no se cae a la convención).
    const quitar2 = registrarFuenteDeCapas({ nombre: "perfil", capa: () => null });
    try {
      expect(capaDe("repo-a:src/pedidos.service.ts")).toBe("sin_capa");
    } finally {
      quitar2();
    }
  });

  it("la fidelidad cuenta los archivos sin capa y lo dice", () => {
    const { ctx } = backDePedidos(true);
    const f = fidelidad(ctx) as unknown as { archivos: { sinCapa: number }; avisos: string[]; porCapa: Array<{ id: string }> };
    expect(f.archivos.sinCapa).toBe(1);
    expect(f.porCapa.map((c) => c.id)).toContain("sin_capa");
    expect(f.avisos.some((a) => a.startsWith("1 files have no architecture layer"))).toBe(true);
  });
});
