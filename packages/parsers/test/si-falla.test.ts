import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { cargarContexto, compileDir, cobertura, fidelidad, LEE_CAMINO_DE_ERROR, quienLlama, recorrido, trazabilidadDe, type Graph } from "@flowbrain/core";
import { escribirIndex, extraccionVacia, indexar, leerRepo, lenguajeDeError, marcarSiFallaPorTexto, phpParser, rangosDeError, tsParser, type Extraccion } from "../src/index.js";

/** Un repo sintético por lenguaje en `fixtures/si-falla/<lenguaje>`: llamadas del flujo y del camino de error. */
const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FX = (l: string) => join(RAIZ, "fixtures/si-falla", l);
const pagina = (id: string, tipo: string, extra: string[] = []) => ["---", `id: ${id}`, `tipo: ${tipo}`, `nombre: ${id}`, `resumen: ${id}.`, ...extra, "---", `# ${id}`].join("\n") + "\n";
const invocaciones = (x: Extraccion) => x.archivos.flatMap((a) => (a.invoca ?? []).map((i) => `${a.ruta}#L${i.linea} ${i.desde} → ${i.simbolo}${i.siFalla ? " (si falla)" : ""}`)).sort();
const rangos = (l: string, archivo: string) => rangosDeError(readFileSync(join(FX(l), archivo), "utf8"), lenguajeDeError(archivo)!);

const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

describe("si_falla: detección por lenguaje", () => {
  it("TypeScript: catch, .catch(cb), .then(ok, error) y onError; el try y el finally son del flujo", async () => {
    const x = await tsParser.extract(leerRepo(FX("ts")));
    expect(invocaciones(x).filter((s) => s.startsWith("src/pagos.ts"))).toEqual([
      "src/pagos.ts#L10 ServicioDePagos.cobrar → Auditoria.registrar",
      "src/pagos.ts#L12 ServicioDePagos.cobrar → RepositorioDePagos.guardar",
      "src/pagos.ts#L14 ServicioDePagos.cobrar → RepositorioDePagos.revertir (si falla)",
      "src/pagos.ts#L15 ServicioDePagos.cobrar → AdaptadorDeErrores.adaptar (si falla)",
      "src/pagos.ts#L17 ServicioDePagos.cobrar → Auditoria.registrar",
      "src/pagos.ts#L22 ServicioDePagos.avisar → Auditoria.registrarFalla (si falla)",
      "src/pagos.ts#L22 ServicioDePagos.avisar → RepositorioDePagos.guardar",
      "src/pagos.ts#L23 ServicioDePagos.avisar → Auditoria.registrar",
      "src/pagos.ts#L23 ServicioDePagos.avisar → Auditoria.registrarFalla (si falla)",
      "src/pagos.ts#L23 ServicioDePagos.avisar → RepositorioDePagos.guardar",
      "src/pagos.ts#L24 ServicioDePagos.avisar → Auditoria.registrarFalla (si falla)",
      "src/pagos.ts#L24 ServicioDePagos.avisar → escuchar",
      "src/pagos.ts#L33 cobrar → ServicioDePagos.cobrar",
    ]);
  });

  it("PHP: el bloque del catch, por el árbol", async () => {
    expect(invocaciones(await phpParser.extract(leerRepo(FX("php"))))).toEqual([
      "src/Pagos.php#L39 Pagos.cobrar → Repositorio.guardar",
      "src/Pagos.php#L41 Pagos.cobrar → Repositorio.revertir (si falla)",
      "src/Pagos.php#L42 Pagos.cobrar → AdaptadorDeErrores.adaptar (si falla)",
    ]);
  });

  it("por texto: except (también en la misma línea), rescue, if err != nil, catch con llaves (when de C#) y onFailure", () => {
    // Python: el `finally` y el `try` no; `except Exception as e: registrar_falla(e)` en una línea, sí.
    expect(rangos("python", "app/pagos.py")).toEqual([[9, 10], [11, 11]]);
    // Ruby: hasta el `ensure`.
    expect(rangos("ruby", "app/pagos.rb")).toEqual([[5, 6]]);
    // Go: `if err := Guardar(…); err != nil {` — Guardar es del flujo; el texto "if err != nil {" de un string no cuenta.
    expect(rangos("go", "internal/pagos.go")).toEqual([[5, 7], [10, 11]]);
    expect(rangos("java", "src/main/java/com/tienda/Pagos.java")).toEqual([[16, 18], [18, 18]]);
    expect(rangos("kotlin", "src/Pagos.kt")).toEqual([[6, 8], [13, 14]]);
    // C#: `when (e.Message != "}")` no corta el bloque.
    expect(rangos("csharp", "src/Pagos.cs")).toEqual([[14, 16]]);
    // TS/JS y PHP los lee su parser; un lenguaje sin lector queda para un extractor.
    expect([lenguajeDeError("a.ts"), lenguajeDeError("a.php"), lenguajeDeError("a.ex")]).toEqual([null, null, null]);
  });

  it("el core y los parsers coinciden en qué lenguajes se leen", () => {
    for (const f of ["a.py", "a.rb", "a.go", "a.java", "a.kt", "a.cs", "a.swift", "a.dart", "a.ts", "a.tsx", "a.js", "a.php"]) expect(LEE_CAMINO_DE_ERROR.test(f)).toBe(true);
    for (const f of ["a.ex", "a.rs", "a.lua"]) expect(LEE_CAMINO_DE_ERROR.test(f)).toBe(false);
  });

  it("marca las invocaciones que trajo un extractor; lo que el extractor decidió no se toca", () => {
    const x = extraccionVacia("prueba");
    const inv = (linea: number, siFalla?: boolean) => ({ desde: "cobrar", archivo: "app/repositorio.py", simbolo: `f${linea}`, linea, extractor: true as const, ...(siFalla !== undefined ? { siFalla } : {}) });
    x.archivos.push({ lenguaje: "python", ruta: "app/pagos.py", simbolos: [], invoca: [inv(7), inv(9), inv(10, false), inv(11)] });
    marcarSiFallaPorTexto(leerRepo(FX("python")), x);
    expect(x.archivos[0]!.invoca!.map((i) => `${i.linea}${i.siFalla ? " si falla" : ""}${"siFalla" in i ? "" : " ·"}`)).toEqual(["7 ·", "9 si falla", "10 ·", "11 si falla"]);
  });

  it("lo que leyó la base sintáctica por el árbol no lo pisa el texto (dec. 284)", () => {
    const x = extraccionVacia("prueba");
    x.archivos.push({ lenguaje: "python", ruta: "app/pagos.py", simbolos: [], invoca: [{ desde: "cobrar", archivo: "app/repositorio.py", simbolo: "f9", linea: 9 }] });
    marcarSiFallaPorTexto(leerRepo(FX("python")), x);
    expect(x.archivos[0]!.invoca![0]!.siFalla).toBeUndefined();
  });
});

/** Indexa el fixture TS contra un brain con `svc-api` y compila. */
async function brainTs(extractor?: string) {
  const brain = await mkdtemp(join(tmpdir(), "brain-si-falla-"));
  dirs.push(brain);
  await mkdir(join(brain, "technology"), { recursive: true });
  await mkdir(join(brain, "product"), { recursive: true });
  await writeFile(join(brain, "technology", "repo-pagos.md"), pagina("repo-pagos", "repo"));
  await writeFile(join(brain, "technology", "svc-api.md"), pagina("svc-api", "svc", ["vive_en: [repo-pagos]", "puntos_de_entrada:", "  arranque: src/app.ts"]));
  await writeFile(join(brain, "product", "feat-pagos.md"), pagina("feat-pagos", "feat", ["codigo: [repo-pagos:src]"]));
  if (extractor) {
    await mkdir(join(brain, "extractors", "repo-pagos"), { recursive: true });
    await writeFile(join(brain, "extractors", "repo-pagos", "errores.mjs"), extractor);
  }
  const r = await indexar(FX("ts"), brain, { repo: "repo-pagos", extractores: { aprobar: true } });
  await escribirIndex(brain, r);
  await compileDir(brain);
  return { brain, r, ctx: await cargarContexto(brain) };
}

describe("si_falla: del índice al MCP", () => {
  it("el recorrido anota el camino de error en el paso y lo sigue después del flujo, con sus pasos marcados (dec. 265)", async () => {
    const { ctx } = await brainTs();
    const pasos = ctx.codigo!.recorredor.desdeEndpoint("svc-api:POST:/pagos").pasos;
    // Primero el flujo; después, lo que corre solo si algo falla, marcado `soloSiFalla` (lo que toca también cuenta).
    expect(pasos.map((p) => `${p.nivel} ${p.simbolo}${p.soloSiFalla ? " (si falla)" : ""}`)).toEqual([
      "0 cobrar",
      "1 ServicioDePagos.cobrar",
      "2 Auditoria.registrar",
      "2 RepositorioDePagos.guardar",
      "2 AdaptadorDeErrores.adaptar (si falla)",
      "3 AdaptadorDeErrores.codigo (si falla)",
      "2 RepositorioDePagos.revertir (si falla)",
    ]);
    expect(pasos[1]!.siFalla).toEqual([
      { simbolo: "RepositorioDePagos.revertir", archivo: "repo-pagos:src/repositorio.ts", evidencia: "repo-pagos:src/pagos.ts#L14", rol: "manejo_errores" },
      { simbolo: "AdaptadorDeErrores.adaptar", archivo: "repo-pagos:src/errores.ts", evidencia: "repo-pagos:src/pagos.ts#L15", rol: "manejo_errores" },
    ]);
    // La herramienta `recorrido` del MCP lo lista en el paso y lo recorre con `soloSiFalla`.
    const r = recorrido(ctx, { desde: "POST /pagos" }) as unknown as { pasos: Array<{ simbolo: string; soloSiFalla?: true; siFalla?: Array<{ llama: string; ev: string; rol?: string }> }> };
    expect(r.pasos.find((p) => p.simbolo === "ServicioDePagos.cobrar")!.siFalla).toEqual([
      { llama: "RepositorioDePagos.revertir", ev: "repo-pagos:src/pagos.ts#L14", rol: "manejo_errores" },
      { llama: "AdaptadorDeErrores.adaptar", ev: "repo-pagos:src/pagos.ts#L15", rol: "manejo_errores" },
    ]);
    expect(r.pasos.filter((p) => p.soloSiFalla).map((p) => p.simbolo).sort()).toEqual(["AdaptadorDeErrores.adaptar", "AdaptadorDeErrores.codigo", "RepositorioDePagos.revertir"]);
    expect(r.pasos.filter((p) => !p.soloSiFalla).map((p) => p.simbolo).join(" ")).not.toMatch(/adaptar|revertir|codigo/);
  });

  it("trazabilidad: la cadena sigue el camino de error marcado `siFalla`; `siFalla` lista las llamadas y `usadoSiFalla` dice quién usa al manejador", async () => {
    const { ctx } = await brainTs();
    type T = { cadena: Array<{ id: string; metodo?: string; siFalla?: true }>; aristas: Array<{ desde: string; hasta: string }>; siFalla?: Array<{ en: string; llama: string; ev: string; rol?: string }>; usadoSiFalla?: Array<{ manejador: string; desde: string; ev: string }> };
    const t = trazabilidadDe(ctx, { nodo: "svc-api:POST:/pagos" }) as unknown as T;
    expect(t.cadena.filter((c) => c.siFalla).map((c) => c.metodo).sort()).toEqual(["AdaptadorDeErrores.adaptar", "AdaptadorDeErrores.codigo", "RepositorioDePagos.revertir"]);
    expect(t.cadena.find((c) => c.metodo === "RepositorioDePagos.guardar")!.siFalla).toBeUndefined();
    expect(t.aristas.some((a) => /revertir/.test(a.hasta))).toBe(true);
    expect(t.siFalla).toEqual([
      { en: "m:repo-pagos:src/pagos.ts#ServicioDePagos.cobrar", llama: "RepositorioDePagos.revertir", ev: "repo-pagos:src/pagos.ts#L14", rol: "manejo_errores" },
      { en: "m:repo-pagos:src/pagos.ts#ServicioDePagos.cobrar", llama: "AdaptadorDeErrores.adaptar", ev: "repo-pagos:src/pagos.ts#L15", rol: "manejo_errores" },
    ]);
    const e = trazabilidadDe(ctx, { nodo: "repo-pagos:src/errores.ts" }) as unknown as T;
    expect(e.usadoSiFalla).toEqual([{ manejador: "AdaptadorDeErrores.adaptar", desde: "m:repo-pagos:src/pagos.ts#ServicioDePagos.cobrar", ev: "repo-pagos:src/pagos.ts#L15" }]);
  });

  it("impacto sobre el manejador llega a quienes lo usan (quien_llama marca la llamada `siFalla`)", async () => {
    const { ctx } = await brainTs();
    const q = quienLlama(ctx, { simbolo: "AdaptadorDeErrores.adaptar" }) as unknown as { endpoints: string[]; llamadas: Array<{ quien: string; siFalla?: true }> };
    expect(q.llamadas[0]).toMatchObject({ quien: expect.stringContaining("ServicioDePagos.cobrar"), siFalla: true });
    expect(q.endpoints).toEqual(["svc-api:POST:/pagos"]);
  });

  it("coverage cuenta el camino de error y las piezas de manejo de errores", async () => {
    const { ctx } = await brainTs();
    const c = cobertura(ctx, {}) as unknown as { caminoDeError: { llamadas: number; siFalla: number; manejadores: string[]; sinLector: string[] } };
    expect(c.caminoDeError.siFalla).toBe(5);
    // `codigo` solo lo llama el adaptador: también es de manejo de errores.
    expect(c.caminoDeError.manejadores).toEqual([
      "repo-pagos:src/errores.ts#AdaptadorDeErrores.adaptar",
      "repo-pagos:src/errores.ts#AdaptadorDeErrores.codigo",
      "repo-pagos:src/errores.ts#Auditoria.registrarFalla",
      "repo-pagos:src/repositorio.ts#RepositorioDePagos.revertir",
    ]);
    expect(c.caminoDeError.sinLector).toEqual([]);
  });

  it("un extractor marca lo que el parser no ve y devuelve al flujo lo que marcó de más", async () => {
    const extractor = `console.log(JSON.stringify({
      invocaciones: [{ desde: { archivo: "src/pagos.ts", simbolo: "ServicioDePagos.cobrar" }, hacia: { archivo: "src/errores.ts", simbolo: "Auditoria.registrar" }, linea: 10, si_falla: true }],
      quitar: [{ tipo: "si_falla", archivo: "src/pagos.ts", desde: "ServicioDePagos.cobrar", linea: 14 }],
    }));`;
    const { r, ctx, brain } = await brainTs(extractor);
    expect(r.extractores[0]!.aceptados).toMatchObject({ invocaciones: 1, quitar: 1 });
    const pasos = ctx.codigo!.recorredor.desdeEndpoint("svc-api:POST:/pagos").pasos;
    expect(pasos.map((p) => p.simbolo)).toContain("RepositorioDePagos.revertir");
    // L10 registrar es ahora camino de error, pero L17 (finally) sigue llamándolo en el flujo: queda como paso.
    expect(pasos.map((p) => p.simbolo)).toContain("Auditoria.registrar");
    expect(pasos[1]!.siFalla!.map((f) => f.simbolo)).toEqual(["AdaptadorDeErrores.adaptar"]);
    const files = JSON.parse(await readFile(join(brain, "_build/files/repo-pagos.json"), "utf8")) as { archivos: Array<{ ruta: string; invoca?: Array<{ linea: number; siFalla?: unknown }> }> };
    const inv = files.archivos.find((a) => a.ruta === "src/pagos.ts")!.invoca!;
    // En el índice solo queda `siFalla: true`: el `false` del extractor no se guarda.
    expect(inv.filter((i) => i.linea === 14).map((i) => i.siFalla)).toEqual([undefined]);
    expect(inv.filter((i) => i.linea === 10).map((i) => i.siFalla)).toEqual([true]);
  });

  it("un lenguaje sin lector es un hueco de fidelidad con tarea hasta que un extractor marca su camino de error", async () => {
    const repo = await mkdtemp(join(tmpdir(), "repo-ex-"));
    dirs.push(repo);
    await mkdir(join(repo, "lib"), { recursive: true });
    await writeFile(join(repo, "lib", "pagos.ex"), ["defmodule Pagos do", "  def cobrar(m) do", "    case Repo.guardar(m) do", "      {:error, e} -> Errores.adaptar(e)", "      ok -> ok", "    end", "  end", "end", ""].join("\n"));
    await writeFile(join(repo, "lib", "repo.ex"), ["defmodule Repo do", "  def guardar(m), do: m", "end", "defmodule Errores do", "  def adaptar(e), do: e", "end", ""].join("\n"));
    const brain = await mkdtemp(join(tmpdir(), "brain-ex-"));
    dirs.push(brain);
    await mkdir(join(brain, "technology"), { recursive: true });
    await writeFile(join(brain, "technology", "repo-ex.md"), pagina("repo-ex", "repo"));
    const extractor = (siFalla: string) => `console.log(JSON.stringify({
      simbolos: [{ archivo: "lib/pagos.ex", nombre: "Pagos.cobrar", tipo: "metodo", linea: 2, fin: 7 }, { archivo: "lib/repo.ex", nombre: "Repo.guardar", tipo: "metodo", linea: 2, fin: 2 }, { archivo: "lib/repo.ex", nombre: "Errores.adaptar", tipo: "metodo", linea: 5, fin: 5 }],
      invocaciones: [{ desde: { archivo: "lib/pagos.ex", simbolo: "Pagos.cobrar" }, hacia: { archivo: "lib/repo.ex", simbolo: "Repo.guardar" }, linea: 3 },
                     { desde: { archivo: "lib/pagos.ex", simbolo: "Pagos.cobrar" }, hacia: { archivo: "lib/repo.ex", simbolo: "Errores.adaptar" }, linea: 4${siFalla} }],
    }));`;
    await mkdir(join(brain, "extractors", "repo-ex"), { recursive: true });
    const correr = async (siFalla: string) => {
      await writeFile(join(brain, "extractors", "repo-ex", "x.mjs"), extractor(siFalla));
      await escribirIndex(brain, await indexar(repo, brain, { repo: "repo-ex", extractores: { aprobar: true } }));
      await compileDir(brain);
      return fidelidad(await cargarContexto(brain), { archivo: "lib/pagos.ex" }) as unknown as { signals: Record<string, { ok: number; total: number }>; tareas: Array<{ signal: string; resuelve: string }> };
    };
    const sin = await correr("");
    expect(sin.signals["errores"]).toEqual({ ok: 0, total: 2 });
    expect(sin.tareas.find((t) => t.signal === "errores")).toMatchObject({ resuelve: "agente" });
    const con = await correr(", si_falla: true");
    expect(con.signals["errores"]).toEqual({ ok: 2, total: 2 });
    expect(con.tareas.some((t) => t.signal === "errores")).toBe(false);
    const g = JSON.parse(await readFile(join(brain, "_build/graph.json"), "utf8")) as Graph;
    expect(g.nodes.length).toBeGreaterThan(0);
  });
});
