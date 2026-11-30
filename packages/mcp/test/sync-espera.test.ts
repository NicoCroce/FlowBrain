import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { avisosIndice, compileDir } from "@flowbrain/core";
import { cargadorConCache, CONTRATO_MCP, crearServidor, INSTRUCCIONES, REINDEXANDO } from "../src/server.js";

const FIXTURE = resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/checkout");

let dir: string, brain: string, clon: string;
const head = (c: string) => writeFile(join(clon, ".git/HEAD"), `${c.repeat(40)}\n`);

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-espera-"));
  brain = join(dir, "brain");
  clon = join(dir, "clon");
  for (const d of ["product", "technology", "_build"]) await cp(join(FIXTURE, d), join(brain, d), { recursive: true });
  // El índice se hizo en el commit «a»; el clon está en «a» hasta que una prueba lo mueva.
  const m = join(brain, "_build/files/repo-tienda.json");
  const j = JSON.parse(await readFile(m, "utf8")) as Record<string, unknown>;
  await writeFile(m, JSON.stringify({ ...j, commit: "a".repeat(40), raiz: "../clon" }, null, 2));
  await mkdir(join(clon, ".git"), { recursive: true });
  await head("a");
  await compileDir(brain);
});
afterAll(() => rm(dir, { recursive: true, force: true }));
afterEach(() => {
  delete process.env["FLOWBRAIN_SYNC_ESPERA_MS"];
});

describe("serve --sync no bloquea la consulta (C-M7)", () => {
  it("un reindexado lento: pasada la espera responde con el grafo anterior y el aviso; al terminar, recarga", async () => {
    process.env["FLOWBRAIN_SYNC_ESPERA_MS"] = "30";
    let llamadas = 0;
    let soltar!: () => void;
    const cargar = cargadorConCache(brain, async () => {
      llamadas++;
      await new Promise<void>((r) => (soltar = r));
      await head("a");
      return {};
    });
    expect(avisosIndice((await cargar()).codigo!)).toEqual([]);
    await head("b");
    const antes = Date.now();
    const c1 = await cargar();
    expect(Date.now() - antes).toBeLessThan(5000);
    expect(avisosIndice(c1.codigo!)).toContain(REINDEXANDO);
    // Mientras corre, no se lanza otro y cada respuesta lo sigue diciendo (sin repetirlo).
    const c2 = await cargar();
    expect(avisosIndice(c2.codigo!).filter((a) => a.includes(REINDEXANDO))).toEqual([REINDEXANDO]);
    expect(llamadas).toBe(1);
    soltar();
    await new Promise((r) => setTimeout(r, 20));
    const c3 = await cargar();
    expect(avisosIndice(c3.codigo!)).toEqual([]);
    expect(llamadas).toBe(1);
  });

  it("si el reindexado en segundo plano falla, el fallo se dice como hoy", async () => {
    process.env["FLOWBRAIN_SYNC_ESPERA_MS"] = "10";
    let soltar!: () => void;
    const cargar = cargadorConCache(brain, async () => {
      await new Promise<void>((r) => (soltar = r));
      return { errorCompilacion: "página rota\nmás detalle" };
    });
    await head("c");
    try {
      expect(avisosIndice((await cargar()).codigo!)).toContain(REINDEXANDO);
      soltar();
      await new Promise((r) => setTimeout(r, 20));
      const avisos = avisosIndice((await cargar()).codigo!);
      expect(avisos.join("\n")).toContain("the automatic reindex (serve --sync) failed, answers come from the previous graph: compile: página rota");
      expect(avisos.join("\n")).not.toContain(REINDEXANDO);
    } finally {
      await head("a");
    }
  });

  it("un reindexado que termina dentro de la espera se espera, como antes", async () => {
    const cargar = cargadorConCache(brain, async () => {
      await head("a");
      return {};
    });
    await head("d");
    expect(avisosIndice((await cargar()).codigo!)).toEqual([]);
  });
});

describe("contrato del MCP (E-B3)", () => {
  it("las instrucciones del servidor dicen la versión del contrato", async () => {
    expect(CONTRATO_MCP).toBe(1);
    expect(INSTRUCCIONES).toContain(`contract version ${CONTRATO_MCP}`);
    const server = crearServidor(async () => {
      throw new Error("no se consulta");
    });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const c = new Client({ name: "test", version: "1" });
    await c.connect(b);
    expect(c.getInstructions()).toContain(`contract version ${CONTRATO_MCP}`);
  });
});
