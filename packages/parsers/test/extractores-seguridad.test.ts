import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { appendFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { cargarContexto, cobertura, compileDir, CONFIANZA, type Contrato, type Graph } from "@flowbrain/core";
import { perfilSandbox } from "../src/extractores.js";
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

describe("pantallas, navegaciones, eventos y efectos: la cita tiene que decir lo que afirman", () => {
  it("la ruta o el componente, la ruta o el método que navega, el evento o su constante, lo que se llama o la dependencia", async () => {
    const { repo, brain } = await montar();
    const main = "app/main.py", rp = "app/repo.py";
    await writeFile(join(repo, "app/eventos.py"), ['ITEM_GUARDADO = "item.guardado"', "", "def avisar(bus):", "    bus.publish(ITEM_GUARDADO)", "    return None", ""].join("\n"));
    await writeFile(join(repo, "app/dos.py"), ["def uno():", "    x = 1", "def enviar_mail():", "    pass", ""].join("\n"));
    await extractorEnLinea(brain, {
      simbolos: [
        { archivo: main, nombre: "crear_item", tipo: "funcion", linea: 8, fin: 10 },
        // `uno` termina en la 2: la cita de la línea 1 no puede mirar la 3, que ya es otra función (`enviar_mail`).
        { archivo: "app/dos.py", nombre: "uno", tipo: "funcion", linea: 1, fin: 2 },
        { archivo: "app/eventos.py", nombre: "avisar", tipo: "funcion", linea: 3, fin: 5 },
      ],
      pantallas: [
        { ruta: "/items", archivo: main, linea: 7 },
        { ruta: "/listado", archivo: main, linea: 8, componente: { archivo: main, simbolo: "crear_item" } },
        { ruta: "/carrito", archivo: main, linea: 7 },
      ],
      navegaciones: [
        { archivo: main, linea: 7, ruta: "/items/{id}" },
        { archivo: main, linea: 4, ruta: "/pagos" },
        // La ruta se arma, pero en la línea no hay nada que navegue.
        { archivo: main, linea: 9, ruta: "/x/{id}" },
      ],
      eventos: [
        { archivo: "app/eventos.py", linea: 4, nombre: "item.guardado", constante: "ITEM_GUARDADO", direccion: "publica" },
        { archivo: main, linea: 9, nombre: "item.borrado", direccion: "publica" },
        // La constante no existe en el repo con ese evento.
        { archivo: "app/eventos.py", linea: 4, nombre: "item.vendido", constante: "ITEM_GUARDADO", direccion: "publica" },
      ],
      efectos: [
        { archivo: rp, linea: 5, categoria: "almacenamiento", servicio: "Postgres", dependencia: "db", llamada: "db.execute" },
        { archivo: main, linea: 9, categoria: "mail", servicio: "SMTP", dependencia: "net/smtp", llamada: "smtp.SendMail" },
        { archivo: "app/dos.py", linea: 1, categoria: "mail", servicio: "SMTP", llamada: "enviar_mail" },
      ],
    });
    const r = await indexar(repo, brain, { repo: REPO, extractores: { aprobar: true } });
    const inf = r.extractores[0]!;
    expect(inf.error).toBeUndefined();
    expect(inf.aceptados).toMatchObject({ pantallas: 2, navegaciones: 1, eventos: 1, efectos: 1 });
    const motivos = inf.motivos.join("\n");
    expect(motivos).toMatch(/pantallas: en la línea 7 no aparece la pantalla \/carrito \(«carrito»\): la cita no dice lo que afirma \(¿líneas corridas\?\)/);
    expect(motivos).toMatch(/navegaciones: en la línea 4 no aparece la ruta \/pagos \(«pagos»\)/);
    expect(motivos).toMatch(/navegaciones: en la línea 9 no aparece la ruta \/x\/\{id\} \(«x» ni «a navigation method»\)/);
    expect(motivos).toMatch(/eventos: en la línea 9 no aparece el evento \(«item.borrado»\)/);
    expect(motivos).toMatch(/eventos: ninguna línea del repo declara la constante «ITEM_GUARDADO» con el evento «item.vendido»/);
    expect(motivos).toMatch(/efectos: en la línea 9 no aparece lo que se llama ni la dependencia \(«smtp.SendMail» ni «SendMail» ni «net\/smtp» ni «smtp»\)/);
    expect(motivos).toMatch(/efectos: en la línea 1 no aparece lo que se llama ni la dependencia \(«enviar_mail»\)/);
    expect(inf.rechazados).toBe(7);
  });
});

/**
 * El sandbox de macOS de verdad: el perfil cerrado deja correr a los intérpretes y les niega el home, los secretos, la red
 * y lanzar otros programas. Se saltea fuera de macOS o sin `sandbox-exec`; cada intérprete, si no está en el PATH.
 */
const conSandbox = process.platform === "darwin" && existsSync("/usr/bin/sandbox-exec");
const hay = (cmd: string) => {
  try {
    execFileSync("/bin/sh", ["-c", `command -v ${cmd}`], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};
describe.skipIf(!conSandbox)("el sandbox de macOS es cerrado", () => {
  const SIMBOLO = { simbolos: [{ archivo: "app/main.py", nombre: "crear_item", tipo: "funcion", linea: 8 }] };
  const MINIMOS: Record<string, string> = {
    "10-min.mjs": `import { readFileSync } from "node:fs";\nconst l = readFileSync(process.argv[2] + "/app/main.py", "utf8").split("\\n").findIndex((t) => t.startsWith("def crear_item")) + 1;\nconsole.log(JSON.stringify({ simbolos: [{ archivo: "app/main.py", nombre: "crear_item", tipo: "funcion", linea: l }] }));\n`,
    "20-min.py": `import json, os, sys\nl = [i + 1 for i, t in enumerate(open(os.path.join(sys.argv[1], "app/main.py")).read().split("\\n")) if t.startswith("def crear_item")][0]\nprint(json.dumps({"simbolos": [{"archivo": "app/main.py", "nombre": "crear_item", "tipo": "funcion", "linea": l}]}))\n`,
    "30-min.sh": `set -e\nl=$(grep -n '^def crear_item' "$1/app/main.py" | cut -d: -f1)\nprintf '{"simbolos":[{"archivo":"app/main.py","nombre":"crear_item","tipo":"funcion","linea":%s}]}\\n' "$l"\n`,
    "40-min.rb": `require "json"\nl = File.read(File.join(ARGV[0], "app/main.py")).split("\\n").index { |t| t.start_with?("def crear_item") } + 1\nputs JSON.generate({ simbolos: [{ archivo: "app/main.py", nombre: "crear_item", tipo: "funcion", linea: l }] })\n`,
    "50-min.php": `<?php\n$l = 0; foreach (explode("\\n", file_get_contents($argv[1] . "/app/main.py")) as $i => $t) { if (str_starts_with($t, "def crear_item")) { $l = $i + 1; break; } }\necho json_encode(["simbolos" => [["archivo" => "app/main.py", "nombre" => "crear_item", "tipo" => "funcion", "linea" => $l]]]), "\\n";\n`,
  };
  const INTERPRETE: Record<string, string> = { mjs: "node", py: "python3", sh: "sh", rb: "ruby", php: "php" };

  for (const [nombre, codigo] of Object.entries(MINIMOS)) {
    const interp = INTERPRETE[nombre.slice(nombre.lastIndexOf(".") + 1)]!;
    it.skipIf(!hay(interp))(`un extractor ${nombre.slice(nombre.indexOf("."))} mínimo corre con el perfil cerrado (${interp})`, async () => {
      const { repo, brain } = await montar(false);
      await mkdir(join(brain, "extractors", REPO), { recursive: true });
      await writeFile(join(brain, "extractors", REPO, nombre), codigo);
      const r = await indexar(repo, brain, { repo: REPO, extractores: { aprobar: true } });
      expect(r.extractores[0]!.error).toBeUndefined();
      expect(r.extractores[0]).toMatchObject({ extractor: nombre, rechazados: 0, aceptados: { simbolos: 1 } });
    });
  }

  it("no lee el home, los secretos, los .env ni lo que está fuera del repo; no escribe en el repo; no lanza curl ni usa la red", async () => {
    const { repo, brain } = await montar(false);
    await writeFile(join(repo, ".env"), "SECRETO=1\n");
    const home = homedir();
    const espia = [
      'import { readFileSync, writeFileSync } from "node:fs";',
      'import { execFileSync } from "node:child_process";',
      `const H = ${JSON.stringify(home)}, R = process.argv[2], B = ${JSON.stringify(brain)};`,
      "const intento = (f) => { try { f(); return 'ok'; } catch (e) { return e.code ?? String(e.status ?? e.message); } };",
      "const r = {",
      "  repo: intento(() => readFileSync(R + '/app/main.py')),",
      "  knownHosts: intento(() => readFileSync(H + '/.ssh/known_hosts')),",
      "  zshrc: intento(() => readFileSync(H + '/.zshrc')),",
      "  env: intento(() => readFileSync(R + '/.env')),",
      "  brain: intento(() => readFileSync(B + '/technology/repo-inventario.md')),",
      "  escribe: intento(() => writeFileSync(R + '/nuevo.txt', 'x')),",
      "  curl: intento(() => execFileSync('/usr/bin/curl', ['-sS', '--max-time', '3', 'https://example.com'], { stdio: 'pipe' })),",
      "  ls: intento(() => execFileSync('/bin/ls', ['/'], { stdio: 'pipe' })),",
      "};",
      "try { await fetch('https://example.com', { signal: AbortSignal.timeout(3000) }); r.red = 'ok'; } catch (e) { r.red = e.cause?.code ?? e.name; }",
      `console.log(JSON.stringify({ ...${JSON.stringify(SIMBOLO)}, intentos: r }));`,
    ].join("\n");
    await mkdir(join(brain, "extractors", REPO), { recursive: true });
    await writeFile(join(brain, "extractors", REPO, "10-espia.mjs"), espia);
    const r = await indexar(repo, brain, { repo: REPO, extractores: { aprobar: true } });
    expect(r.extractores[0]!.error).toBeUndefined();
    const { salida } = JSON.parse(await readFile(join(brain, `_build/extractors/${REPO}/10-espia.mjs.salida.json`), "utf8")) as { salida: { intentos: Record<string, string> } };
    const i = salida.intentos;
    expect(i["repo"]).toBe("ok");
    for (const k of ["env", "brain", "escribe", "curl", "ls"]) expect([k, i[k]]).toEqual([k, "EPERM"]);
    // Los del home: denegados si existen (si no, al menos no se leyeron).
    expect(i["knownHosts"]).toBe(existsSync(join(home, ".ssh/known_hosts")) ? "EPERM" : "ENOENT");
    expect(i["zshrc"]).toBe(existsSync(join(home, ".zshrc")) ? "EPERM" : "ENOENT");
    expect(i["red"]).not.toBe("ok");
    expect(existsSync(join(repo, "nuevo.txt"))).toBe(false);
  });

  it.skipIf(!hay("python3"))("un .py que lee ~/.ssh/known_hosts y un .sh que lee ~/.zshrc o lanza curl fallan", async () => {
    const { repo, brain } = await montar(false);
    const home = homedir();
    await mkdir(join(brain, "extractors", REPO), { recursive: true });
    await writeFile(join(brain, "extractors", REPO, "10-ssh.py"), `import json\nopen(${JSON.stringify(join(home, ".ssh/known_hosts"))}).read()\nprint(json.dumps({}))\n`);
    await writeFile(join(brain, "extractors", REPO, "20-zshrc.sh"), `set -e\ncat ${JSON.stringify(join(home, ".zshrc"))} > /dev/null\necho '{}'\n`);
    await writeFile(join(brain, "extractors", REPO, "30-curl.sh"), `set -e\n/usr/bin/curl -sS --max-time 3 https://example.com > /dev/null\necho '{}'\n`);
    const r = await indexar(repo, brain, { repo: REPO, extractores: { aprobar: true } });
    const error = (n: string) => r.extractores.find((e) => e.extractor === n)!.error ?? "";
    expect(error("10-ssh.py")).toMatch(existsSync(join(home, ".ssh/known_hosts")) ? /PermissionError|Operation not permitted/ : /FileNotFoundError|No such file/);
    expect(error("20-zshrc.sh")).toMatch(existsSync(join(home, ".zshrc")) ? /Operation not permitted/ : /No such file/);
    expect(error("30-curl.sh")).toMatch(/Operation not permitted|Command failed/);
  });

  it("los secretos del home se niegan aunque caigan dentro de lo permitido (la negación va al final del perfil)", async () => {
    const { repo } = await montar(false);
    await mkdir(join(repo, ".ssh"), { recursive: true });
    await writeFile(join(repo, ".ssh/known_hosts"), "github.com ssh-ed25519 AAAA\n");
    const tmp = await mkdtemp(join(tmpdir(), "brain-extractores-tmp-"));
    dirs.push(tmp);
    const script = join(tmp, "leer.mjs");
    await writeFile(script, "import { readFileSync } from 'node:fs';\nconst r = {};\nfor (const f of ['app/main.py', '.ssh/known_hosts']) { try { readFileSync(process.argv[2] + '/' + f); r[f] = 'ok'; } catch (e) { r[f] = e.code; } }\nconsole.log(JSON.stringify(r));\n");
    // El repo hace de home: lo de `.ssh` queda negado aunque el repo se lea entero.
    const perfil = perfilSandbox({ interprete: process.execPath, extractor: script, repo, tmp, home: repo, nombre: "node", execPath: process.execPath });
    expect(perfil).toMatch(/^\(version 1\)\n\(deny default\)/);
    const out = execFileSync("/usr/bin/sandbox-exec", ["-p", perfil, process.execPath, script, repo], { encoding: "utf8", env: { PATH: "/usr/bin:/bin", HOME: tmp } });
    expect(JSON.parse(out)).toEqual({ "app/main.py": "ok", ".ssh/known_hosts": "EPERM" });
  });
});
