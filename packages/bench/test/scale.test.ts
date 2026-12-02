import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BUDGET_MCP, loadContext, compileDir, paginate, walk, stringifyCompact, traceabilityOf, type Context } from "@flowbrain/core";
import { writeIndex, index } from "@flowbrain/parsers";

/**
 * Scale (dec. 297): a large synthetic repo (Express + services + repositories with SQL), with time, memory and response
 * size measured and limits that warn. The limits are loose (CI runs on slower machines): they serve to see an
 * order-of-magnitude jump, not 10%. The numbers of each run are printed.
 *
 * Shape: `MODULES` modules of 5 files (route, controller, service, repository, types), each service calls a shared
 * service (a funnel that touches data) and the one of the previous module: long chains and a node with high fan-in.
 */
const MODULES = 400;
const LIMITS = { indexMs: 90_000, compileMs: 60_000, memoryMb: 3_000, tokensByPage: BUDGET_MCP };

let dir: string, brain: string, ctx: Context;
const measured: Record<string, number> = {};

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
  for (let i = 0; i < MODULES; i++) {
    const m = `m${i}`;
    await mkdir(join(repo, `src/${m}`), { recursive: true });
    await writeFile(join(repo, `src/${m}/types.ts`), `export interface Item${i} { id: number; name: string }\n`);
    await writeFile(
      join(repo, `src/${m}/repository.ts`),
      `import { pool } from "../shared/db";\nimport type { Item${i} } from "./types";\nexport class Repo${i} {\n  async find(id: number): Promise<Item${i}> {\n    const r = await pool.query("SELECT id, name FROM t${i % 20} WHERE id = $1", [id]);\n    return r.rows[0];\n  }\n}\n`,
    );
    const previous = i > 0 ? `import { Service${i - 1} } from "../m${i - 1}/service";\n` : "";
    await writeFile(
      join(repo, `src/${m}/service.ts`),
      `import { audit } from "../shared/audit";\nimport { Repo${i} } from "./repository";\n${previous}export class Service${i} {\n  private repo = new Repo${i}();\n  ${i > 0 ? `private prev = new Service${i - 1}();\n  ` : ""}async get(id: number) {\n    await audit.log("get${i}");\n    ${i > 0 && i % 10 !== 0 ? "await this.prev.get(id);\n    " : ""}return this.repo.find(id);\n  }\n}\n`,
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
  const page = (id: string, type: string, extra = "") => `---\nid: ${id}\ntype: ${type}\nname: ${id}\nsummary: ${id}.\n${extra}---\n# ${id}\n`;
  await writeFile(join(brain, "technology/repo-escala.md"), page("repo-escala", "repo"));
  await writeFile(join(brain, "technology/svc-escala.md"), page("svc-escala", "svc", "lives_in: [repo-escala]\n"));
  await writeFile(join(brain, "technology/table-audit.md"), page("table-audit", "table"));
  for (let t = 0; t < 20; t++) await writeFile(join(brain, `technology/table-t${t}.md`), page(`table-t${t}`, "table"));

  const rss0 = process.memoryUsage().rss;
  let peak = rss0;
  const clock = setInterval(() => (peak = Math.max(peak, process.memoryUsage().rss)), 20);
  try {
    let t = performance.now();
    await writeIndex(brain, await index(repo, brain, { repo: "repo-escala" }));
    measured["indexMs"] = Math.round(performance.now() - t);
    t = performance.now();
    await compileDir(brain);
    measured["compileMs"] = Math.round(performance.now() - t);
    t = performance.now();
    ctx = await loadContext(brain);
    measured["cargarMs"] = Math.round(performance.now() - t);
  } finally {
    clearInterval(clock);
  }
  measured["memoryMb"] = Math.round(Math.max(peak, process.memoryUsage().rss) / 1e6);
  measured["files"] = MODULES * 5 + 3;
}, 240_000);
afterAll(async () => {
  console.log(`escala: ${JSON.stringify(measured)}`);
  await rm(dir, { recursive: true, force: true });
});

describe(`escala: ${MODULES * 5 + 3} archivos sintéticos`, () => {
  it("indexes and compiles within the limits, without losing endpoints or relations with tables", () => {
    expect(measured["indexMs"], `indexar tardó ${measured["indexMs"]} ms`).toBeLessThan(LIMITS.indexMs);
    expect(measured["compileMs"], `compilar tardó ${measured["compileMs"]} ms`).toBeLessThan(LIMITS.compileMs);
    expect(measured["memoryMb"], `pico de memoria ${measured["memoryMb"]} MB`).toBeLessThan(LIMITS.memoryMb);
    const eps = ctx.graph.nodes.filter((n) => n.type === "endpoint");
    expect(eps).toHaveLength(MODULES);
    // Each endpoint reaches its table and the funnel's (audit), even if the chain has up to 10 services.
    const withTable = new Set(ctx.graph.edges.filter((e) => e.verb === "reads_from" && e.to.startsWith("table-t")).map((e) => e.from));
    const withAudit = new Set(ctx.graph.edges.filter((e) => e.verb === "writes_to" && e.to === "table-audit").map((e) => e.from));
    expect(eps.filter((e) => !withTable.has(e.id))).toEqual([]);
    expect(eps.filter((e) => !withAudit.has(e.id))).toEqual([]);
  });

  it("the largest responses arrive in pages that fit the budget, with the total up front", () => {
    const t0 = performance.now();
    const trace = traceabilityOf(ctx, { node: "table-audit" });
    measured["trazabilidadMs"] = Math.round(performance.now() - t0);
    const whole = Math.ceil(stringifyCompact(trace).length / 4);
    measured["trazabilidadTokens"] = whole;
    // The funnel (H5, dec. 302): `Audit.log` is called by all services and is the only path from the 400 endpoints to
    // the table.
    const funnels = (trace as { funnels?: Array<{ method: string; onlyHere: number; endpoints: number }> }).funnels ?? [];
    expect(funnels[0]).toMatchObject({ method: "Audit.log", onlyHere: MODULES, endpoints: MODULES });
    const p1 = paginate(trace, undefined) as { _pagination?: { pages: number } };
    expect(Math.ceil(stringifyCompact(p1).length / 4)).toBeLessThanOrEqual(LIMITS.tokensByPage);
    if (whole > LIMITS.tokensByPage) expect(p1._pagination?.pages).toBeGreaterThan(1);
    const t1 = performance.now();
    const rec = walk(ctx, { from: `GET /api/m${MODULES - 1}/{id}` });
    measured["recorridoMs"] = Math.round(performance.now() - t1);
    expect(Math.ceil(stringifyCompact(paginate(rec, undefined)).length / 4)).toBeLessThanOrEqual(LIMITS.tokensByPage);
  });
});
