import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Registro } from "@flowbrain/core";
import { crearAgente, plazoDelAgenteMs, topeDeLoteUsd, type ReglaDePedido, type Trabajo } from "../src/agente.js";
import type { AdaptadorDeAgente } from "../src/proveedores.js";

/**
 * Plazo por corrida y tope de gasto por lote (auditoría E-M1), con un adaptador falso: corre `node -e` y contesta una
 * línea JSON con el costo; si el pedido dice LENTO, espera sin contestar.
 */
let dir: string;
const guardado = { plazo: process.env["FLOWBRAIN_AGENTE_TIMEOUT_MS"], tope: process.env["FLOWBRAIN_AGENTE_TOPE_USD"] };

const falso: AdaptadorDeAgente = {
  id: "falso",
  nombre: "Falso",
  detectar: () => ({ instalado: true, version: "1" }),
  modelos: () => [{ id: "m", nombre: "M", porDefecto: true, costoPorReglaUsd: 0, costoPorArchivoUsd: 0, costoPorPaginaUsd: { agrupar: 0, escribir: 0, corregir: 0, funcionalidad: 0, proponer: 0, borrador: 0 }, costoPorFidelidadUsd: 0, costoPorDerivaUsd: 0 }],
  armar: (o) => ({
    comando: process.execPath,
    args: ["-e", o.prompt.includes("LENTO") ? "setTimeout(() => {}, 20000)" : 'console.log(JSON.stringify({ result: "[]", cost: 0.6 }))'],
  }),
  leerLinea(linea) {
    try {
      const ev = JSON.parse(linea) as { result: string; cost: number };
      return { pasos: [], resultado: ev.result, costoUsd: ev.cost };
    } catch {
      return null;
    }
  },
};

const registro = async (): Promise<Registro> => {
  const cerebro = { nombre: "b", raiz: join(dir, ".flowbrain", "b"), repos: [{ id: "r1", ruta: join(dir, "r1") }] };
  return { carpeta: join(dir, ".flowbrain"), lang: null, cerebros: [cerebro], conexiones: [], internas: [], cerebro: (n: string) => (n === "b" ? cerebro : null) } as unknown as Registro;
};

async function esperar(cond: () => boolean) {
  for (let i = 0; i < 200; i++) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("no terminó");
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-topes-"));
  await mkdir(join(dir, "r1"), { recursive: true });
  await mkdir(join(dir, ".flowbrain", "b"), { recursive: true });
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});
afterEach(() => {
  for (const [k, v] of [["FLOWBRAIN_AGENTE_TIMEOUT_MS", guardado.plazo], ["FLOWBRAIN_AGENTE_TOPE_USD", guardado.tope]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe("topes del agente", () => {
  it("lee el plazo y el tope de las variables, con 30 minutos y sin tope por defecto", () => {
    expect(plazoDelAgenteMs({})).toBe(30 * 60_000);
    expect(plazoDelAgenteMs({ FLOWBRAIN_AGENTE_TIMEOUT_MS: "1500" })).toBe(1500);
    expect(plazoDelAgenteMs({ FLOWBRAIN_AGENTE_TIMEOUT_MS: "nada" })).toBe(30 * 60_000);
    expect(topeDeLoteUsd({})).toBeNull();
    expect(topeDeLoteUsd({ FLOWBRAIN_AGENTE_TOPE_USD: "2.5" })).toBe(2.5);
    expect(topeDeLoteUsd({ FLOWBRAIN_AGENTE_TOPE_USD: "x" })).toBeNull();
  });

  it("un agente que pasa el plazo se termina y queda con error «timeout»", async () => {
    process.env["FLOWBRAIN_AGENTE_TIMEOUT_MS"] = "300";
    const agente = crearAgente(registro, { proveedores: [falso] });
    const t = agente.encolar({ tipo: "test", pedido: "LENTO", etiqueta: "x", cerebros: [] });
    const antes = Date.now();
    await esperar(() => t.estado !== "en_cola" && t.estado !== "corriendo");
    expect(Date.now() - antes).toBeLessThan(10_000);
    expect(t).toMatchObject({ estado: "fallo", error: "timeout" });
  }, 20_000);

  it("un lote que pasa el tope de gasto cancela las tandas siguientes", async () => {
    process.env["FLOWBRAIN_AGENTE_TOPE_USD"] = "0.5";
    const agente = crearAgente(registro, { proveedores: [falso], reindexar: async () => {} });
    // 30 reglas del mismo repo: 2 tandas de 15, una detrás de otra.
    const reglas: ReglaDePedido[] = Array.from({ length: 30 }, (_, i) => ({ cerebro: "b", funcionalidad: "feat-x", regla: `r${i}`, repo: "r1", linea: `regla ${i}` }));
    const { lote, trabajos } = agente.encolarLote({ reglas });
    expect(trabajos).toHaveLength(2);
    await esperar(() => lote.estado === "terminado");
    const [primera, segunda] = trabajos as [Trabajo, Trabajo];
    expect(primera.costoUsd).toBe(0.6);
    expect(segunda).toMatchObject({ estado: "cancelado", error: "batch budget reached (0.5 USD)" });
    expect(segunda.costoUsd).toBeUndefined();
  }, 20_000);

  it("sin tope, el lote corre todas sus tandas", async () => {
    delete process.env["FLOWBRAIN_AGENTE_TOPE_USD"];
    const agente = crearAgente(registro, { proveedores: [falso], reindexar: async () => {} });
    const reglas: ReglaDePedido[] = Array.from({ length: 30 }, (_, i) => ({ cerebro: "b", funcionalidad: "feat-x", regla: `r${i}`, repo: "r1", linea: `regla ${i}` }));
    const { lote, trabajos } = agente.encolarLote({ reglas });
    await esperar(() => lote.estado === "terminado");
    expect(trabajos.every((t) => t.costoUsd === 0.6 && t.estado !== "cancelado")).toBe(true);
  }, 20_000);
});
