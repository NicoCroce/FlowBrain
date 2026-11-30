import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { avisosIndice, bloquearCerebro, cargarContexto, escribirAtomico, FORMATO_GRAFO, grafoDesactualizado, leerGrafo, validarGrafo, VERSION_INDICE } from "@flowbrain/core";
import { cargadorConCache } from "@flowbrain/mcp";
import { sync } from "../src/estado.js";
import { ejecutar } from "../src/main.js";

/** Estado de frescura fiable (dec. 292-294): huella del grafo, escrituras atómicas, bloqueo y versiones mezcladas. */
const F = (p: string) => resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures", p);

let dir: string, raiz: string, clon: string;
const brain = (...args: string[]) => ejecutar([...args, "--root", raiz], {}, dir);
const head = async (c: string) => writeFile(join(clon, ".git/refs/heads/main"), `${c.repeat(40)}\n`);
const PAGINA_ROTA = "---\nid: svc-roto\ntipo: svc\nnombre: roto\nresumen: roto.\nrelaciones: [{ verbo: llama_a, destino: svc-que-no-existe }]\n---\n# roto\n";

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-frescura-"));
  raiz = join(dir, "brain");
  clon = join(dir, "tienda");
  for (const d of ["product", "technology"]) await cp(F(`checkout/${d}`), join(raiz, d), { recursive: true });
  await cp(F("repos/tienda"), clon, { recursive: true });
  await mkdir(join(clon, ".git/refs/heads"), { recursive: true });
  await writeFile(join(clon, ".git/HEAD"), "ref: refs/heads/main\n");
  await head("a");
  expect((await brain("index", clon)).codigo).toBe(0);
  expect((await brain("compile")).codigo).toBe(0);
});
afterAll(() => rm(dir, { recursive: true, force: true }));

describe("status dice la verdad después de un compile fallido (dec. 292)", () => {
  it("el grafo guarda la huella de sus entradas y status lo da por al día", async () => {
    const g = await leerGrafo(raiz);
    expect(g.version).toBe(FORMATO_GRAFO);
    expect(g.entradas).toMatch(/^[0-9a-f]{16}$/);
    expect(await grafoDesactualizado(raiz, g)).toBeNull();
    const s = await brain("status");
    expect(s.stdout).toContain("Graph: matches the index");
    expect(s.codigo).toBe(0);
  });

  it("si compile falla, status lo marca desactualizado (antes decía «up to date») y el MCP lo avisa en cada respuesta", async () => {
    await writeFile(join(raiz, "technology/svc-roto.md"), PAGINA_ROTA);
    expect((await brain("compile")).codigo).not.toBe(0);
    const s = await brain("status");
    expect(s.codigo).toBe(1);
    expect(s.stdout).toContain("Graph: OUT OF DATE");
    expect(s.stdout).toContain("repo-tienda: up to date");
    const ctx = await cargarContexto(raiz);
    expect(avisosIndice(ctx.codigo!)[0]).toMatch(/the last `flowbrain compile` failed or was not run/);
  });

  it("sync con un compile que falla sale con 1 y dice qué falló; arreglado, sync recompila aunque ningún clon haya avanzado", async () => {
    const s = await brain("sync");
    expect(s.codigo).toBe(1);
    expect(s.stdout).toContain("COMPILE FAILED, the graph was not updated");
    expect(s.stdout).toContain("svc-que-no-existe");
    // Se arregla la página (sigue existiendo): el grafo no la tiene, así que sync compila sin que ningún clon avance.
    await writeFile(join(raiz, "technology/svc-roto.md"), PAGINA_ROTA.replace(/relaciones: .*\n/, ""));
    const t = await brain("sync");
    expect(t.codigo).toBe(0);
    expect(t.stdout).toMatch(/compiled: \d+ files changed/);
    expect((await brain("status")).stdout).toContain("Graph: matches the index");
    await rm(join(raiz, "technology/svc-roto.md"));
    await brain("compile");
  });

  it("un manifiesto ilegible no hace desaparecer al repo: queda «ilegible» y sync sale con 1", async () => {
    const m = join(raiz, "_build/files/repo-tienda.json");
    const bien = await readFile(m, "utf8");
    await writeFile(m, bien.slice(0, 200));
    try {
      const s = await brain("sync");
      expect(s.stdout).toContain("repo-tienda: unreadable manifest");
      expect(s.codigo).toBe(1);
    } finally {
      await writeFile(m, bien);
      await brain("compile");
    }
  });
});

describe("versiones mezcladas de FlowBrain (dec. 294)", () => {
  it("un grafo de formato más nuevo no se lee a medias: error que dice qué hacer", () => {
    expect(() => validarGrafo({ version: FORMATO_GRAFO + 1, nodes: [], edges: [] })).toThrow(/compiled by a newer FlowBrain \(graph format \d+; this one reads up to \d+\)/);
  });
  it("un grafo roto o con otra forma dice que hay que recompilar, sin un SyntaxError crudo", async () => {
    expect(() => validarGrafo({ version: 2, nodes: [{ id: "x" }], edges: [] })).toThrow(/does not have the expected shape \(nodes\.0\.tipo/);
    const g = join(raiz, "_build/graph.json");
    const bien = await readFile(g, "utf8");
    await writeFile(g, bien.slice(0, 100));
    try {
      await expect(leerGrafo(raiz)).rejects.toThrow(/not valid JSON .*run `flowbrain compile`/);
    } finally {
      await writeFile(g, bien);
    }
  });
  it("un índice escrito por una versión más nueva: compile lo dice y sync no lo pisa sin --force", async () => {
    const m = join(raiz, "_build/files/repo-tienda.json");
    const bien = await readFile(m, "utf8");
    await writeFile(m, bien.replace(`"version": ${VERSION_INDICE}`, `"version": ${VERSION_INDICE + 1}`));
    try {
      const c = await brain("compile");
      expect(c.codigo).not.toBe(0);
      expect(c.stderr + c.stdout).toContain("indexed by a newer FlowBrain");
      const s = await sync(raiz, { carpetas: [] });
      expect(s.repos[0]!.estado).toBe("version posterior");
      expect(s.repos[0]!.reindexado).toBe(false);
      expect(s.avisos?.join("\n")).toMatch(/indexed by a newer FlowBrain; this one does not overwrite it/);
    } finally {
      await writeFile(m, bien);
      await brain("compile");
    }
  });
  it("cada JSON del índice lleva la versión que lo escribió", async () => {
    for (const r of ["_build/files/repo-tienda.json", "_build/extraction/repo-tienda.json", "_build/contracts/svc-bff.json"]) {
      expect((JSON.parse(await readFile(join(raiz, r), "utf8")) as { version: number }).version).toBe(VERSION_INDICE);
    }
  });
});

describe("escrituras atómicas y bloqueo (dec. 293)", () => {
  it("un lector concurrente nunca ve un JSON a medio escribir", async () => {
    const archivo = join(dir, "concurrente.json");
    const grande = (n: number) => JSON.stringify({ n, datos: Array.from({ length: 20_000 }, (_, i) => ({ i, texto: `x${i}`.repeat(5) })) });
    await escribirAtomico(archivo, grande(0));
    let rotas = 0, lecturas = 0, escribiendo = true;
    const escritor = (async () => {
      for (let i = 1; i <= 25; i++) await escribirAtomico(archivo, grande(i));
      escribiendo = false;
    })();
    while (escribiendo) {
      lecturas++;
      try {
        JSON.parse(await readFile(archivo, "utf8"));
      } catch {
        rotas++;
      }
    }
    await escritor;
    expect(lecturas).toBeGreaterThan(0);
    expect(rotas).toBe(0);
  });

  it("dos procesos con el mismo cerebro se esperan; un bloqueo de un proceso muerto se toma", async () => {
    const soltar = await bloquearCerebro(raiz);
    await expect(bloquearCerebro(raiz, 300)).resolves.toBeTypeOf("function"); // el mismo proceso: reentrada
    await soltar();
    // Un PID que no existe: el bloqueo quedó de un proceso que murió.
    const muerto = await new Promise<number>((ok) => {
      const p = spawn(process.execPath, ["-e", "0"]);
      p.on("exit", () => ok(p.pid!));
    });
    await writeFile(join(raiz, "_build/.lock"), String(muerto));
    const s2 = await bloquearCerebro(raiz, 300);
    await s2();
    // Uno vivo que no lo suelta: se espera y después se dice quién lo tiene.
    const vivo = spawn(process.execPath, ["-e", "setTimeout(() => {}, 5000)"]);
    try {
      await writeFile(join(raiz, "_build/.lock"), String(vivo.pid));
      await expect(bloquearCerebro(raiz, 300)).rejects.toThrow(new RegExp(`another FlowBrain process \\(pid ${vivo.pid}\\)`));
    } finally {
      vivo.kill();
      await rm(join(raiz, "_build/.lock"), { force: true });
    }
  });

  it("el MCP recarga cuando cambia el índice aunque graph.json no cambie, y avisa si el reindexado automático falló", async () => {
    let fallar = true;
    await head("b");
    const cargar = cargadorConCache(raiz, async () => {
      if (fallar) throw new Error("boom del extractor");
      return sync(raiz, { carpetas: [] });
    });
    const ctx = await cargar();
    expect(avisosIndice(ctx.codigo!).join("\n")).toMatch(/automatic reindex \(serve --sync\) failed.*boom del extractor/);
    fallar = false;
    await head("a");
    await writeFile(join(raiz, "technology/svc-roto.md"), PAGINA_ROTA);
    try {
      // Cambió una página (no el grafo): la clave del caché la ve y el aviso de grafo viejo aparece.
      const ctx2 = await cargar();
      expect(avisosIndice(ctx2.codigo!).join("\n")).toMatch(/does not match the index or the pages/);
    } finally {
      await rm(join(raiz, "technology/svc-roto.md"));
      await brain("compile");
    }
  });
});

describe("migración de índice (dec. 294)", () => {
  it("un índice y un grafo de una versión anterior se detectan, el MCP lo avisa y sync los reindexa y recompila en vez de leerlos a medias", async () => {
    const m = join(raiz, "_build/files/repo-tienda.json");
    const g = join(raiz, "_build/graph.json");
    const viejo = JSON.parse(await readFile(m, "utf8")) as Record<string, unknown>;
    viejo["version"] = VERSION_INDICE - 1;
    await writeFile(m, JSON.stringify(viejo, null, 2) + "\n");
    const grafo = JSON.parse(await readFile(g, "utf8")) as Record<string, unknown>;
    delete grafo["entradas"];
    grafo["version"] = 1;
    await writeFile(g, JSON.stringify(grafo, null, 2) + "\n");
    const s = await brain("status");
    expect(s.codigo).toBe(1);
    expect(s.stdout).toContain("repo-tienda: indexed by an older FlowBrain");
    expect(s.stdout).toContain("Graph: OUT OF DATE");
    const ctx = await cargarContexto(raiz);
    expect(avisosIndice(ctx.codigo!).join("\n")).toMatch(/compiled by an older FlowBrain[\s\S]*index made by an older FlowBrain: repo-tienda/);
    const r = await sync(raiz, { carpetas: [] });
    expect(r.repos[0]).toMatchObject({ repo: "repo-tienda", estado: "version anterior", reindexado: true });
    expect(r.compilados).not.toBeNull();
    expect((JSON.parse(await readFile(m, "utf8")) as { version: number }).version).toBe(VERSION_INDICE);
    const nuevo = await leerGrafo(raiz);
    expect(nuevo.version).toBe(FORMATO_GRAFO);
    expect(await grafoDesactualizado(raiz, nuevo)).toBeNull();
  });
});
