import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BUDGET_MCP, cargarContexto, compileDir, paginar, recorrido, stringifyCompact, trazabilidadDe, type Contexto } from "@flowbrain/core";
import { escribirIndex, indexar } from "@flowbrain/parsers";

/**
 * Escala (dec. 297): un repo sintético grande (Express + servicios + repositorios con SQL), con tiempo, memoria y tamaño
 * de respuesta medidos y límites que avisan. Los límites son holgados (la CI corre en máquinas más lentas): sirven para
 * ver un salto de orden de magnitud, no un 10 %. Los números de cada corrida se imprimen.
 *
 * Forma: `MODULOS` módulos de 5 archivos (ruta, controlador, servicio, repositorio, tipos), cada servicio llama a un
 * servicio compartido (un embudo que toca datos) y al del módulo anterior: cadenas largas y un nodo con fan-in alto.
 */
const MODULOS = 400;
const LIMITES = { indexarMs: 90_000, compilarMs: 60_000, memoriaMb: 3_000, tokensPorPagina: BUDGET_MCP };

let dir: string, brain: string, ctx: Contexto;
const medido: Record<string, number> = {};

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "fb-escala-"));
  const repo = join(dir, "repo");
  brain = join(dir, "brain");
  await mkdir(join(repo, "src/shared"), { recursive: true });
  await writeFile(join(repo, "package.json"), JSON.stringify({ name: "escala", dependencies: { express: "^4", pg: "^8" } }));
  await writeFile(join(repo, "src/shared/db.ts"), 'import { Pool } from "pg";\nexport const pool = new Pool();\n');
  await writeFile(
    join(repo, "src/shared/audit.ts"),
    'import { pool } from "./db";\nexport class Audit {\n  async log(what: string) {\n    await pool.query("INSERT INTO audit (what) VALUES ($1)", [what]);\n  }\n}\nexport const audit = new Audit();\n',
  );
  const app = ['import express from "express";', "const app = express();"];
  for (let i = 0; i < MODULOS; i++) {
    const m = `m${i}`;
    await mkdir(join(repo, `src/${m}`), { recursive: true });
    await writeFile(join(repo, `src/${m}/types.ts`), `export interface Item${i} { id: number; name: string }\n`);
    await writeFile(
      join(repo, `src/${m}/repository.ts`),
      `import { pool } from "../shared/db";\nimport type { Item${i} } from "./types";\nexport class Repo${i} {\n  async find(id: number): Promise<Item${i}> {\n    const r = await pool.query("SELECT id, name FROM t${i % 20} WHERE id = $1", [id]);\n    return r.rows[0];\n  }\n}\n`,
    );
    const previo = i > 0 ? `import { Service${i - 1} } from "../m${i - 1}/service";\n` : "";
    await writeFile(
      join(repo, `src/${m}/service.ts`),
      `import { audit } from "../shared/audit";\nimport { Repo${i} } from "./repository";\n${previo}export class Service${i} {\n  private repo = new Repo${i}();\n  ${i > 0 ? `private prev = new Service${i - 1}();\n  ` : ""}async get(id: number) {\n    await audit.log("get${i}");\n    ${i > 0 && i % 10 !== 0 ? "await this.prev.get(id);\n    " : ""}return this.repo.find(id);\n  }\n}\n`,
    );
    await writeFile(
      join(repo, `src/${m}/controller.ts`),
      `import type { Request, Response } from "express";\nimport { Service${i} } from "./service";\nconst svc = new Service${i}();\nexport async function get${i}(req: Request, res: Response) {\n  res.json(await svc.get(Number(req.params.id)));\n}\n`,
    );
    await writeFile(join(repo, `src/${m}/routes.ts`), `import { Router } from "express";\nimport { get${i} } from "./controller";\nexport const r${i} = Router();\nr${i}.get("/:id", get${i});\n`);
    app.push(`import { r${i} } from "./${m}/routes";`, `app.use("/api/${m}", r${i});`);
  }
  app.push("app.listen(3000);");
  await writeFile(join(repo, "src/app.ts"), app.join("\n") + "\n");

  await mkdir(join(brain, "technology"), { recursive: true });
  const pagina = (id: string, tipo: string, extra = "") => `---\nid: ${id}\ntipo: ${tipo}\nnombre: ${id}\nresumen: ${id}.\n${extra}---\n# ${id}\n`;
  await writeFile(join(brain, "technology/repo-escala.md"), pagina("repo-escala", "repo"));
  await writeFile(join(brain, "technology/svc-escala.md"), pagina("svc-escala", "svc", "vive_en: [repo-escala]\n"));
  await writeFile(join(brain, "technology/tabla-audit.md"), pagina("tabla-audit", "tabla"));
  for (let t = 0; t < 20; t++) await writeFile(join(brain, `technology/tabla-t${t}.md`), pagina(`tabla-t${t}`, "tabla"));

  const rss0 = process.memoryUsage().rss;
  let pico = rss0;
  const reloj = setInterval(() => (pico = Math.max(pico, process.memoryUsage().rss)), 20);
  try {
    let t = performance.now();
    await escribirIndex(brain, await indexar(repo, brain, { repo: "repo-escala" }));
    medido["indexarMs"] = Math.round(performance.now() - t);
    t = performance.now();
    await compileDir(brain);
    medido["compilarMs"] = Math.round(performance.now() - t);
    t = performance.now();
    ctx = await cargarContexto(brain);
    medido["cargarMs"] = Math.round(performance.now() - t);
  } finally {
    clearInterval(reloj);
  }
  medido["memoriaMb"] = Math.round(Math.max(pico, process.memoryUsage().rss) / 1e6);
  medido["archivos"] = MODULOS * 5 + 3;
}, 240_000);
afterAll(async () => {
  console.log(`escala: ${JSON.stringify(medido)}`);
  await rm(dir, { recursive: true, force: true });
});

describe(`escala: ${MODULOS * 5 + 3} archivos sintéticos`, () => {
  it("indexa y compila dentro de los límites, sin perder endpoints ni relaciones con tablas", () => {
    expect(medido["indexarMs"], `indexar tardó ${medido["indexarMs"]} ms`).toBeLessThan(LIMITES.indexarMs);
    expect(medido["compilarMs"], `compilar tardó ${medido["compilarMs"]} ms`).toBeLessThan(LIMITES.compilarMs);
    expect(medido["memoriaMb"], `pico de memoria ${medido["memoriaMb"]} MB`).toBeLessThan(LIMITES.memoriaMb);
    const eps = ctx.graph.nodes.filter((n) => n.tipo === "endpoint");
    expect(eps).toHaveLength(MODULOS);
    // Cada endpoint llega a su tabla y a la del embudo (audit), aunque la cadena tenga hasta 10 servicios.
    const conTabla = new Set(ctx.graph.edges.filter((e) => e.verbo === "lee_de" && e.hasta.startsWith("tabla-t")).map((e) => e.desde));
    const conAudit = new Set(ctx.graph.edges.filter((e) => e.verbo === "escribe_en" && e.hasta === "tabla-audit").map((e) => e.desde));
    expect(eps.filter((e) => !conTabla.has(e.id))).toEqual([]);
    expect(eps.filter((e) => !conAudit.has(e.id))).toEqual([]);
  });

  it("las respuestas más grandes llegan por páginas que entran en el presupuesto, con el total al frente", () => {
    const t0 = performance.now();
    const traza = trazabilidadDe(ctx, { nodo: "tabla-audit" });
    medido["trazabilidadMs"] = Math.round(performance.now() - t0);
    const entera = Math.ceil(stringifyCompact(traza).length / 4);
    medido["trazabilidadTokens"] = entera;
    // El embudo (H5, dec. 302): `Audit.log` lo llaman todos los servicios y es el único camino de los 400 endpoints a la tabla.
    const embudos = (traza as { embudos?: Array<{ metodo: string; soloPorAca: number; endpoints: number }> }).embudos ?? [];
    expect(embudos[0]).toMatchObject({ metodo: "Audit.log", soloPorAca: MODULOS, endpoints: MODULOS });
    const p1 = paginar(traza, undefined) as { _paginacion?: { paginas: number } };
    expect(Math.ceil(stringifyCompact(p1).length / 4)).toBeLessThanOrEqual(LIMITES.tokensPorPagina);
    if (entera > LIMITES.tokensPorPagina) expect(p1._paginacion?.paginas).toBeGreaterThan(1);
    const t1 = performance.now();
    const rec = recorrido(ctx, { desde: `GET /api/m${MODULOS - 1}/{id}` });
    medido["recorridoMs"] = Math.round(performance.now() - t1);
    expect(Math.ceil(stringifyCompact(paginar(rec, undefined)).length / 4)).toBeLessThanOrEqual(LIMITES.tokensPorPagina);
  });
});
