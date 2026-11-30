import { describe, expect, it } from "vitest";
import {
  comparar,
  correrBanco,
  DIR_BANCO,
  goldenDelBanco,
  leerGolden,
  leerLineaBase,
  leerVerdad,
  lineaBaseDe,
  normalizarRelacion,
  precision,
  recall,
  regresiones,
  stacksDelBanco,
  tablaMarkdown,
  TIPOS,
  type Afirmado,
  type Verdad,
} from "../src/index.js";
import { join } from "node:path";

/** El banco de verdad conocida (dec. 291) y el golden de punta a punta (dec. 297). */
describe("banco de verdad conocida", () => {
  it("cubre los stacks que pide la fase 4 y cada verdad es válida", async () => {
    const stacks = await stacksDelBanco();
    expect(stacks).toEqual(expect.arrayContaining(["express", "nestjs", "front-back", "laravel", "fastapi", "go", "spring", "aspnet", "rails"]));
    for (const s of stacks) {
      const v = await leerVerdad(join(DIR_BANCO, s));
      expect(v.no.length, `${s}: relaciones que no existen`).toBeGreaterThanOrEqual(5);
      expect(v.trampas.length, `${s}: trampas`).toBeGreaterThan(0);
    }
  });

  it("ningún número baja frente a la línea de base guardada en el repo", async () => {
    const base = await leerLineaBase();
    expect(base, "falta fixtures/banco/linea-base.json: pnpm bench --actualizar").not.toBeNull();
    const rs = await correrBanco();
    expect(regresiones(base!, rs)).toEqual([]);
    // La línea de base es exactamente esta corrida: si algo mejoró, hay que guardarla (así no puede volver atrás sin verse).
    expect(lineaBaseDe(rs)).toEqual(base);
  });

  it("golden de punta a punta: lo que responde el MCP sobre cada stack es lo guardado", async () => {
    for (const g of await goldenDelBanco()) {
      const guardado = await leerGolden(g.dir);
      expect(guardado, `${g.stack}: falta golden-mcp.json (pnpm bench --golden)`).not.toBeNull();
      expect(JSON.parse(JSON.stringify(g.respuestas)), `${g.stack}: cambió una respuesta del MCP; si es a propósito, pnpm bench --golden`).toEqual(guardado);
    }
  });
});

describe("cómo se mide", () => {
  const verdad = (x: Partial<Verdad>): Verdad => ({ stack: "x", descripcion: "x", repos: [{ id: "api", svc: "api" }], tablas: [], trampas: [], endpoint: [], entrada: [], handler: [], llamada: [], si_falla: [], acceso: [], columna: [], http: [], envoltura: [], endpoint_tabla: [], no: [], ...x });
  const afirmado = (x: Partial<Record<(typeof TIPOS)[number], string[]>>): Afirmado => Object.fromEntries(TIPOS.map((t) => [t, new Set((x[t] ?? []).map((y) => normalizarRelacion(t, y)))])) as Afirmado;

  it("precisión, recall y relaciones que no existen", () => {
    const v = verdad({ endpoint: ["GET /a/{id}", "POST /a"], no: ["endpoint: GET /{id}"] });
    const r = comparar(v, afirmado({ endpoint: ["GET /a/:x", "GET /{id}"] }), "base");
    expect(r.tipos.endpoint).toMatchObject({ tp: 1, fp: 1, fn: 1 });
    expect(precision(r.tipos.endpoint)).toBe(0.5);
    expect(recall(r.tipos.endpoint)).toBe(0.5);
    expect(r.negativasAfirmadas).toEqual(["endpoint: GET /{id}"]);
  });

  it("normaliza lo que cada framework escribe distinto, sin perder lo que importa", () => {
    expect(normalizarRelacion("endpoint", "GET /api/Bookings/{id}/")).toBe("GET /api/bookings/{}");
    expect(normalizarRelacion("entrada", "COLA /emails/SendEmail")).toBe("COLA /emails");
    expect(normalizarRelacion("envoltura", "POST /x -> auth:sanctum:guarda")).toBe("POST /x -> auth:guarda");
    expect(normalizarRelacion("envoltura", "GET /x -> passport.authenticate('jwt'):guarda")).toBe("GET /x -> passport.authenticate:guarda");
  });

  it("una regresión se detecta: baja la precisión, baja el recall o aparece un falso positivo donde no había", () => {
    const v = verdad({ llamada: ["a -> b", "a -> c"] });
    const antes = [comparar(v, afirmado({ llamada: ["a -> b", "a -> c"] }), "base")];
    const peor = [comparar(v, afirmado({ llamada: ["a -> b", "a -> z"] }), "base")];
    expect(regresiones(lineaBaseDe(antes), antes)).toEqual([]);
    expect(regresiones(lineaBaseDe(antes), peor)).toEqual(["x · base · llamada: precision 1.00 → 0.50", "x · base · llamada: recall 1.00 → 0.50"]);
    const vacio = [comparar(verdad({}), afirmado({}), "base")];
    expect(regresiones(lineaBaseDe(vacio), [comparar(verdad({}), afirmado({ http: ["a -> GET /x"] }), "base")])).toEqual(["x · base · http: 1 false positive(s) where there were none"]);
  });

  it("la tabla del README sale tal cual de la corrida", () => {
    const r = comparar(verdad({ endpoint: ["GET /a"] }), afirmado({ endpoint: ["GET /a"] }), "base");
    expect(tablaMarkdown([r], "base")).toBe("| Stack | endpoint |\n|---|---|\n| x | 1.00 / 1.00 |\n| **All** | **1.00 / 1.00** |");
  });
});
