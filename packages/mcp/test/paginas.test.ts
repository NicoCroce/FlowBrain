import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { beforeAll, describe, expect, it } from "vitest";
import { BUDGET_MCP, compile, contextoDeSalidas, leerEntradas, type Contexto, type Contrato } from "@flowbrain/core";
import { crearServidor, type Multi } from "../src/server.js";

const FIXTURE = resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/checkout");

let ctx: Contexto;
beforeAll(async () => {
  const base = await leerEntradas(FIXTURE);
  const paginas = base.paginas.map((p) => (p.ruta === "product/feat-checkout.md" ? { ...p, contenido: p.contenido.replace("verificado: 2026-11-15\n", "verificado: 2026-11-15\ncodigo:\n  - repo-tienda:apps/bff/src\n") } : p));
  const contratos = base.contratos.map((c) => JSON.parse(c.contenido) as Contrato);
  ctx = contextoDeSalidas(compile({ ...base, paginas }), contratos, { archivos: base.archivos.map((a) => a.contenido), extracciones: [] });
});

async function cliente(multi?: Multi) {
  const server = crearServidor(async () => ctx, multi);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(b);
  return async (name: string, args: Record<string, unknown>) => {
    const r = (await c.callTool({ name, arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
    const texto = r.content.map((x) => x.text).join("");
    return { texto, json: JSON.parse(texto) as Record<string, unknown> & { _paginacion?: { pagina: number; paginas: number; listas: Record<string, { total: number }>; siguiente: string | null } }, error: !!r.isError };
  };
}

describe("MCP: budget_tokens y pagina en todas las herramientas, aplicados al final (dec. 262)", () => {
  it("trazabilidad acepta budget_tokens: la respuesta viene por páginas y entre todas está la cadena entera", async () => {
    const llamar = await cliente();
    const entera = (await llamar("trazabilidad", { nodo: "tabla-pagos", budget_tokens: null })).json as { cadena: unknown[] };
    const p1 = await llamar("trazabilidad", { nodo: "tabla-pagos", budget_tokens: 400 });
    expect(p1.json._paginacion).toBeDefined();
    expect(p1.texto.length / 4).toBeLessThanOrEqual(400);
    const { paginas, listas } = p1.json._paginacion!;
    expect(listas["cadena"]!.total).toBe(entera.cadena.length);
    const cadena: unknown[] = [];
    for (let i = 1; i <= paginas; i++) cadena.push(...((await llamar("trazabilidad", { nodo: "tabla-pagos", budget_tokens: 400, pagina: i })).json["cadena"] as unknown[]));
    expect(cadena).toEqual(entera.cadena);
    const fuera = await llamar("trazabilidad", { nodo: "tabla-pagos", budget_tokens: 400, pagina: paginas + 1 });
    expect(fuera.error).toBe(true);
  });

  it("con varios cerebros, lo que se agrega después (anotar) también entra en el presupuesto por defecto", async () => {
    // Un cerebro vecino que agrega una lista enorme: antes, el recorte se hacía antes de agregarla.
    const enorme = Array.from({ length: 20_000 }, (_, i) => ({ cerebro: "otro", endpoint: `svc-otro:GET:/x/${i}`, ev: `repo-otro:src/a.ts#L${i + 1}` }));
    const multi: Multi = {
      descripcion: "",
      resolver: async () => ({ ctx, nombre: "tienda", sinRevisar: false, anotar: async () => ({ llamadoDesdeOtrosCerebros: { total: enorme.length, llamadas: enorme } }) }),
      conexiones: async () => ({}),
      paridad: async () => ({}),
    };
    const llamar = await cliente(multi);
    const r = await llamar("impacto", { pieza: "tabla-pagos" });
    expect(r.texto.length / 4).toBeLessThanOrEqual(BUDGET_MCP);
    expect(r.json._paginacion!.listas["llamadoDesdeOtrosCerebros.llamadas"]!.total).toBe(20_000);
    expect(r.json._paginacion!.siguiente).toMatch(/pagina: 2/);
  });
});
