import { appendFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { cargarContexto, cobertura, compileDir, CONFIANZA, type Contrato, type Graph } from "@flowbrain/core";
import { aprobarExtractores, ENV_SIN_SANDBOX, escribirIndex, indexar, listarExtractores, RUTA_APROBADOS } from "../src/index.js";

/**
 * Extractores del proyecto (fase 0, punto 5): lo que aportan sale con `origen: extractor` y confianza menor que la del
 * parser; cada cita tiene que decir lo que afirma (nunca una línea en blanco); solo corre un extractor cuyo contenido
 * está aprobado en esta máquina; fuera de macOS hace falta aceptar que corre sin sandbox; y un indexado automático
 * (`serve --sync`) nunca corre uno nuevo o cambiado. El fixture es un repo Python que ningún parser lee
 * (`fixtures/extractores/inventario`) y un extractor que calcula sus líneas leyendo el código.
 */
const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const pagina = (id: string, tipo: string, extra: string[] = []) => ["---", `id: ${id}`, `tipo: ${tipo}`, `nombre: ${id}`, `resumen: ${id}.`, ...extra, "---", `# ${id}`].join("\n") + "\n";
const REPO = "repo-inventario";
const EXTRACTOR = `extractors/${REPO}/10-inventario.mjs`;

const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

/** Un brain con el repo, su servicio y la tabla; el repo se copia afuera de git (como un clon cualquiera). */
async function montar(conExtractor = true) {
  const dir = await mkdtemp(join(tmpdir(), "brain-extractores-seg-"));
  dirs.push(dir);
  const repo = join(dir, "inventario"), brain = join(dir, "brain");
  await cp(join(RAIZ, "fixtures/extractores/inventario"), repo, { recursive: true });
  await mkdir(join(brain, "technology"), { recursive: true });
  await writeFile(join(brain, "technology", `${REPO}.md`), pagina(REPO, "repo"));
  await writeFile(join(brain, "technology", "svc-inventario.md"), pagina("svc-inventario", "svc", [`vive_en: [${REPO}]`, "puntos_de_entrada:", "  arranque: app/main.py"]));
  await writeFile(join(brain, "technology", "tabla-order-items.md"), pagina("tabla-order-items", "tabla", ["aliases: [order_items]"]));
  if (conExtractor) {
    await mkdir(join(brain, "extractors", REPO), { recursive: true });
    await cp(join(RAIZ, "fixtures/extractores/inventario.mjs"), join(brain, EXTRACTOR));
  }
  return { repo, brain };
}
const extractorEnLinea = (brain: string, salida: unknown) => writeFile(join(brain, EXTRACTOR), `console.log(JSON.stringify(${JSON.stringify(salida)}));\n`);

describe("lo que aporta un extractor sale con origen extractor", () => {
  it("el endpoint, la arista al servicio y la del endpoint a la tabla tienen confianza menor que la del parser; el contrato no dice ts-parser", async () => {
    const { repo, brain } = await montar();
    const r = await indexar(repo, brain, { repo: REPO, extractores: { aprobar: true } });
    expect(r.extractores[0]).toMatchObject({ rechazados: 0, aceptados: { simbolos: 2, endpoints: 1, invocaciones: 1, accesos: 1 } });
    expect(r.aristas.filter((a) => a.verbo === "escribe_en").map((a) => `${a.desde} ${a.hasta} ${a.origen}`)).toEqual(["svc-inventario tabla-order-items extractor"]);
    await escribirIndex(brain, r);
    await compileDir(brain);
    const c = JSON.parse(await readFile(join(brain, "_build/contracts/svc-inventario.json"), "utf8")) as Contrato;
    expect(c.fuente).toBe("extractor");
    expect(c.endpoints.map((e) => `${e.metodo} ${e.ruta} ${e.origen}`)).toEqual(["POST /items extractor"]);
    const g = JSON.parse(await readFile(join(brain, "_build/graph.json"), "utf8")) as Graph;
    expect(CONFIANZA.extractor).toBeLessThan(CONFIANZA.parser);
    expect(CONFIANZA.extractor).toBeGreaterThan(CONFIANZA.inferido);
    expect(g.nodes.find((n) => n.id === "svc-inventario:POST:/items")?.origen).toBe("extractor");
    const escribe = g.edges.filter((e) => e.verbo === "escribe_en" && e.hasta === "tabla-order-items");
    expect(escribe.map((e) => `${e.desde} ${e.origen} ${e.confianza}`).sort()).toEqual([`svc-inventario extractor ${CONFIANZA.extractor}`, `svc-inventario:POST:/items extractor ${CONFIANZA.extractor}`]);
    expect(g.edges.find((e) => e.verbo === "contiene" && e.hasta === "svc-inventario:POST:/items")?.origen).toBe("extractor");
  });
});

describe("la cita tiene que decir lo que afirma", () => {
  it("una línea en blanco o una que no nombra el símbolo, la ruta, lo que se llama, la tabla o la envoltura se rechaza con el motivo", async () => {
    const { repo, brain } = await montar();
    const main = "app/main.py", rp = "app/repo.py";
    await extractorEnLinea(brain, {
      simbolos: [
        { archivo: main, nombre: "crear_item", tipo: "funcion", linea: 8, fin: 10 },
        { archivo: rp, nombre: "guardar_item", tipo: "funcion", linea: 4, fin: 5 },
        // En blanco, y una línea que declara otra cosa.
        { archivo: main, nombre: "Fantasma.cobrar", tipo: "metodo", linea: 5 },
        { archivo: main, nombre: "borrar_item", tipo: "funcion", linea: 8 },
      ],
      endpoints: [
        { metodo: "POST", ruta: "/items", archivo: main, linea: 7 },
        // Inventado sobre un import, y en una línea en blanco (que heredaría el decorador de abajo).
        { metodo: "DELETE", ruta: "/everything", archivo: main, linea: 1 },
        { metodo: "DELETE", ruta: "/everything", archivo: main, linea: 6 },
      ],
      invocaciones: [
        { desde: { archivo: main, simbolo: "crear_item" }, hacia: { archivo: rp, simbolo: "guardar_item" }, linea: 9 },
        { desde: { archivo: main, simbolo: "crear_item" }, hacia: { archivo: rp, simbolo: "guardar_item" }, linea: 10 },
      ],
      accesos: [
        // `OrderItems` es la misma tabla escrita en otro estilo: vale.
        { archivo: rp, linea: 5, tabla: "OrderItems", verbo: "escribe" },
        { archivo: rp, linea: 5, tabla: "payments", verbo: "escribe" },
        { archivo: rp, linea: 2, tabla: "order_items", verbo: "lee" },
      ],
      envuelve: [{ nombre: "require_auth", rol: "guarda", archivo: main, linea: 7 }],
    });
    const r = await indexar(repo, brain, { repo: REPO, extractores: { aprobar: true } });
    const inf = r.extractores[0]!;
    expect(inf.aceptados).toMatchObject({ simbolos: 2, endpoints: 1, invocaciones: 1, accesos: 1, envuelve: 0 });
    expect(inf.rechazados).toBe(8);
    const motivos = inf.motivos.join("\n");
    expect(motivos).toMatch(/simbolos: la línea 5 está en blanco/);
    expect(motivos).toMatch(/simbolos: en la línea 8 no aparece el nombre del símbolo \(«borrar_item»\)/);
    expect(motivos).toMatch(/endpoints: en la línea 1 no aparece la ruta \/everything/);
    expect(motivos).toMatch(/endpoints: la línea 6 está en blanco/);
    expect(motivos).toMatch(/invocaciones: en la línea 10 no aparece lo que se llama \(«guardar_item»\)/);
    expect(motivos).toMatch(/accesos: en la línea 5 no aparece la tabla ni su modelo/);
    expect(motivos).toMatch(/accesos: la línea 2 está en blanco/);
    expect(motivos).toMatch(/envuelve: en la línea 7 no aparece la envoltura/);
    // Nada de lo rechazado llegó al índice.
    expect(r.contratos.flatMap((c) => c.endpoints.map((e) => `${e.metodo} ${e.ruta}`))).toEqual(["POST /items"]);
    expect(r.pendientes.some((p) => p.objetivo === "payments")).toBe(false);
  });

  it("un extractor viejo, con las líneas fijas, se delata cuando el código se corre", async () => {
    const { repo, brain } = await montar();
    await indexar(repo, brain, { repo: REPO, extractores: { aprobar: true } });
    // El extractor con las líneas de hoy, escritas a mano; después alguien agrega un comentario arriba.
    const salida = await import("node:child_process").then((cp) => JSON.parse(cp.execFileSync("node", [join(brain, EXTRACTOR), repo], { encoding: "utf8" })) as unknown);
    await extractorEnLinea(brain, salida);
    const main = join(repo, "app/main.py");
    await writeFile(main, "# comentario nuevo\n# y otro\n" + (await readFile(main, "utf8")));
    const r = await indexar(repo, brain, { repo: REPO, extractores: { aprobar: true } });
    expect(r.extractores[0]!.rechazados).toBeGreaterThan(0);
    expect(r.extractores[0]!.motivos.join("\n")).toMatch(/¿líneas corridas\?/);
  });
});

describe("aprobación por contenido", () => {
  let repo: string, brain: string;
  beforeEach(async () => ({ repo, brain } = await montar()));

  it("uno sin aprobar no corre y lo avisa (también en coverage); aprobado, corre", async () => {
    const r = await indexar(repo, brain, { repo: REPO });
    expect(r.extractores[0]).toMatchObject({ bloqueado: "sin_aprobar", aceptados: { endpoints: 0 } });
    expect(r.extractores[0]!.aviso).toMatch(/extractor new or changed without approval: extractors\/repo-inventario\/10-inventario\.mjs; approve it with `flowbrain extractors approve`/);
    expect(r.contratos).toEqual([]);
    expect(await listarExtractores(brain)).toMatchObject([{ ruta: EXTRACTOR, aprobado: false, cambiado: false }]);
    await escribirIndex(brain, r);
    await compileDir(brain);
    const cov = cobertura(await cargarContexto(brain), { extractores: r.extractores.map((e) => ({ ...e, repo: REPO })) }) as { avisos: string[]; extractores: Array<{ bloqueado?: string }> };
    expect(cov.avisos.join("\n")).toMatch(/without approval: extractors\/repo-inventario\/10-inventario\.mjs[\s\S]*nothing it declares is in the index/);
    expect(cov.extractores[0]!.bloqueado).toBe("sin_aprobar");

    const hechos = await aprobarExtractores(brain);
    expect(hechos.map((e) => e.ruta)).toEqual([EXTRACTOR]);
    const j = JSON.parse(await readFile(join(brain, RUTA_APROBADOS), "utf8")) as { aprobados: Record<string, { sha256: string }> };
    expect(j.aprobados[`${REPO}/10-inventario.mjs`]!.sha256).toMatch(/^[0-9a-f]{64}$/);
    const r2 = await indexar(repo, brain, { repo: REPO });
    expect(r2.extractores[0]!.bloqueado).toBeUndefined();
    expect(r2.contratos.flatMap((c) => c.endpoints.map((e) => e.ruta))).toEqual(["/items"]);
  });

  it("cambiar el contenido invalida la aprobación: no corre, y mientras tanto se usa la última salida aprobada", async () => {
    await indexar(repo, brain, { repo: REPO, extractores: { aprobar: true } });
    // El cambio: ahora además «lee» la tabla. No corre hasta aprobarlo.
    await appendFile(join(brain, EXTRACTOR), "\n// cambio\nprocess.stdout.write('');\n");
    expect(await listarExtractores(brain)).toMatchObject([{ aprobado: false, cambiado: true }]);
    const r = await indexar(repo, brain, { repo: REPO });
    expect(r.extractores[0]).toMatchObject({ bloqueado: "sin_aprobar", previa: true, aceptados: { endpoints: 1 } });
    expect(r.contratos.flatMap((c) => c.endpoints.map((e) => e.ruta))).toEqual(["/items"]);
    await aprobarExtractores(brain, { rutas: [EXTRACTOR] });
    expect((await indexar(repo, brain, { repo: REPO })).extractores[0]!.bloqueado).toBeUndefined();
  });

  it("en un indexado automático (serve --sync) nunca corre uno nuevo o cambiado, aunque se pida aprobar", async () => {
    const r = await indexar(repo, brain, { repo: REPO, extractores: { automatico: true, aprobar: true } });
    expect(r.extractores[0]).toMatchObject({ bloqueado: "sin_aprobar" });
    expect(r.extractores[0]!.aviso).toMatch(/automatic reindex \(sync, serve --sync\) never runs it/);
    await expect(readFile(join(brain, RUTA_APROBADOS), "utf8")).rejects.toThrow();
    // Uno ya aprobado sí corre en automático.
    await aprobarExtractores(brain);
    expect((await indexar(repo, brain, { repo: REPO, extractores: { automatico: true } })).extractores[0]!.bloqueado).toBeUndefined();
  });
});

describe("fuera de macOS no hay sandbox", () => {
  it("sin aceptarlo no corre aunque esté aprobado; con la variable o con la aprobación sin sandbox, corre", async () => {
    const { repo, brain } = await montar();
    await aprobarExtractores(brain);
    const linux = { plataforma: "linux" as const, env: {} };
    const r = await indexar(repo, brain, { repo: REPO, extractores: linux });
    expect(r.extractores[0]).toMatchObject({ bloqueado: "sin_sandbox", aceptados: { endpoints: 0 } });
    expect(r.extractores[0]!.aviso).toMatch(new RegExp(`no sandbox on this system[\\s\\S]*${ENV_SIN_SANDBOX}=1 or \`flowbrain extractors approve --without-sandbox\``));
    expect((await indexar(repo, brain, { repo: REPO, extractores: { ...linux, env: { [ENV_SIN_SANDBOX]: "1" } } })).extractores[0]!.bloqueado).toBeUndefined();
    await aprobarExtractores(brain, { sinSandbox: true });
    expect(await listarExtractores(brain)).toMatchObject([{ aprobado: true, sinSandbox: true }]);
    expect((await indexar(repo, brain, { repo: REPO, extractores: linux })).extractores[0]!.bloqueado).toBeUndefined();
  });
});
