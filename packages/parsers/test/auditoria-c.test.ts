import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { leerLlamadasDeclaradas, normalizarRuta, type Contrato } from "@flowbrain/core";
import { completarAccesosAprendidos } from "../src/accesos-aprendidos.js";
import { RUTA_INFORME_EXTRACTORES } from "../src/extractores.js";
import { ENV_SIN_SANDBOX, escribirIndex, esArchivoDeTest, indexar, leerRepo, PARSERS } from "../src/index.js";
import { cambiosSinCommitear } from "../src/repo.js";
import { extraccionVacia, type Parser, type RepoFuente } from "../src/tipos.js";

/** Hallazgos de las auditorías C (indexador) y E (librería): un caso por punto. */

const pagina = (id: string, tipo: string, extra: string[] = []) => ["---", `id: ${id}`, `tipo: ${tipo}`, `nombre: ${id}`, `resumen: ${id}.`, ...extra, "---", `# ${id}`].join("\n") + "\n";
const svc = (id: string, repo: string, entradas: string[] = []) => pagina(id, "svc", [`vive_en: [${repo}]`, ...(entradas.length ? ["puntos_de_entrada:", ...entradas.map((e, i) => `  e${i}: ${e}`)] : [])]);

const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

/** Un brain con páginas (`technology/<id>.md`) y contratos ya conocidos, y un repo con sus archivos. */
async function montar(archivos: Record<string, string>, paginas: Record<string, string>, contratos: Contrato[] = [], extra: Record<string, string> = {}) {
  const dir = await mkdtemp(join(tmpdir(), "fb-auditoria-c-"));
  dirs.push(dir);
  const repo = join(dir, "repo"), brain = join(dir, "brain");
  for (const [ruta, texto] of Object.entries(archivos)) {
    await mkdir(dirname(join(repo, ruta)), { recursive: true });
    await writeFile(join(repo, ruta), texto);
  }
  await mkdir(join(brain, "technology"), { recursive: true });
  for (const [id, texto] of Object.entries(paginas)) await writeFile(join(brain, "technology", `${id}.md`), texto);
  await mkdir(join(brain, "_build/contracts"), { recursive: true });
  for (const c of contratos) await writeFile(join(brain, "_build/contracts", `${c.svc}.json`), JSON.stringify(c));
  for (const [ruta, texto] of Object.entries(extra)) {
    await mkdir(dirname(join(brain, ruta)), { recursive: true });
    await writeFile(join(brain, ruta), texto);
  }
  return { repo, brain };
}
const contrato = (svc: string, eps: Array<[string, string]>): Contrato => ({ svc, fuente: "ts-parser", eventos: [], tipos: {}, endpoints: eps.map(([metodo, ruta]) => ({ metodo, ruta, evidencia: `repo-back:src/app.ts#L1`, request: null, response: null })) }) as unknown as Contrato;

/** Corre `f` con un parser de prueba al frente de `PARSERS`. */
async function conParser<T>(p: Parser, f: () => Promise<T>): Promise<T> {
  PARSERS.unshift(p);
  try {
    return await f();
  } finally {
    PARSERS.splice(PARSERS.indexOf(p), 1);
  }
}

const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args], { cwd, stdio: "ignore" });

describe("C-B6: un `:` es parámetro solo al inicio de un segmento o después de - o .", () => {
  it("normalizarRuta", () => {
    expect(normalizarRuta("/v1/{name}:cancel")).toBe("/v1/{name}:cancel");
    expect(normalizarRuta("/at/10:30")).toBe("/at/10:30");
    expect(normalizarRuta("/users/:id")).toBe("/users/{id}");
    expect(normalizarRuta("/f/:from-:to")).toBe("/f/{from}-{to}");
    expect(normalizarRuta("/x/file.:ext")).toBe("/x/file.{ext}");
  });
});

describe("C-A4: las rutas de extractores y de calls.yaml se normalizan como las del parser", () => {
  it("calls.yaml: `/x/:id/?q=1` queda `/x/{id}`", () => {
    const r = leerLlamadasDeclaradas("http:\n  - desde: 'repo-a:src/a.ts#f'\n    linea: 3\n    metodo: get\n    ruta: '/x/:id/?q=1'\n");
    expect(r.http.map((h) => `${h.metodo} ${h.ruta}`)).toEqual(["GET /x/{id}"]);
  });

  it("un extractor que declara `GET /pedidos/:id/` donde el parser ya tiene `/pedidos/{id}` deja un solo endpoint", async () => {
    const extractor = {
      endpoints: [{ metodo: "GET", ruta: "/pedidos/:id/", archivo: "src/app.ts", linea: 3 }],
    };
    const { repo, brain } = await montar(
      {
        "package.json": '{ "name": "api", "dependencies": { "express": "4" } }',
        "src/app.ts": 'import express from "express";\nconst app = express();\napp.get("/pedidos/:id", (req, res) => res.json({}));\n',
      },
      { "repo-api": pagina("repo-api", "repo"), "svc-api": svc("svc-api", "repo-api", ["src/app.ts"]) },
      [],
      { "extractors/repo-api/10-x.mjs": `console.log(JSON.stringify(${JSON.stringify(extractor)}));\n` },
    );
    const r = await indexar(repo, brain, { repo: "repo-api", extractores: { aprobar: true, env: { [ENV_SIN_SANDBOX]: "1" } } });
    expect(r.extractores[0]).toMatchObject({ rechazados: 0 });
    expect(r.contratos.find((c) => c.svc === "svc-api")!.endpoints.map((e) => `${e.metodo} ${e.ruta}`)).toEqual(["GET /pedidos/{id}"]);
  });
});

describe("C-B4: un parser que tira no tira el índice", () => {
  it("el error va a `avisos` y lo de los demás parsers se indexa", async () => {
    const { repo, brain } = await montar(
      { "package.json": '{ "name": "web" }', "src/api.ts": 'export const f = () => fetch("/api/pedidos");\n' },
      { "repo-web": pagina("repo-web", "repo"), "svc-web": svc("svc-web", "repo-web") },
    );
    const roto: Parser = { nombre: "roto", detect: () => true, extract: () => { throw new Error("boom\nstack"); } };
    const r = await conParser(roto, () => indexar(repo, brain, { repo: "repo-web" }));
    expect(r.avisos).toEqual(["parser roto failed: boom; its files were not read"]);
    expect(r.archivos.archivos.map((a) => a.ruta)).toContain("src/api.ts");
    expect(r.pendientes.map((p) => p.referencia)).toContain("GET /api/pedidos");
  });
});

describe("C-B3: lo que calls.yaml declara y no se puede usar se avisa", () => {
  it("http y llamadas rechazadas van a `avisos` con el prefijo `calls.yaml: `", async () => {
    const yaml = [
      "http:",
      "  - desde: 'repo-web:src/api.ts#noExiste'",
      "    linea: 1",
      "    metodo: GET",
      "    ruta: /x",
      "llamadas:",
      "  - desde: 'repo-web:src/api.ts#f'",
      "    linea: 1",
      "    hacia: 'repo-web:src/otro.ts#g'",
      "  - desde: 'repo-otro:src/a.ts#f'",
      "    linea: 1",
      "    hacia: 'repo-otro:src/a.ts#g'",
    ].join("\n");
    const { repo, brain } = await montar(
      { "package.json": '{ "name": "web" }', "src/api.ts": "export function f() {\n  return 1;\n}\n" },
      { "repo-web": pagina("repo-web", "repo"), "svc-web": svc("svc-web", "repo-web") },
      [],
      { "calls.yaml": yaml },
    );
    const r = await indexar(repo, brain, { repo: "repo-web" });
    expect(r.avisos).toEqual([
      "calls.yaml: repo-web:src/api.ts#noExiste: not in the index",
      "calls.yaml: repo-web:src/api.ts#f → repo-web:src/otro.ts#g: repo-web:src/otro.ts#g is not in the index",
    ]);
  });
});

describe("C-B1: el informe de extractores en disco no lleva `ms`", () => {
  it("dos escribirIndex seguidos con distinto `ms` no reescriben el informe", async () => {
    const { repo, brain } = await montar({ "package.json": '{ "name": "web" }', "src/a.ts": "export const a = 1;\n" }, { "repo-web": pagina("repo-web", "repo") });
    const r = await indexar(repo, brain, { repo: "repo-web", permitirRepoNuevo: true });
    r.extractores = [{ extractor: "10-x.mjs", ms: 5, aceptados: {} as never, rechazados: 0, motivos: [] }];
    expect(await escribirIndex(brain, r)).toContain(RUTA_INFORME_EXTRACTORES("repo-web"));
    const destino = join(brain, RUTA_INFORME_EXTRACTORES("repo-web"));
    const antes = await readFile(destino, "utf8");
    const mtime = (await stat(destino)).mtimeMs;
    expect(antes).not.toContain('"ms"');
    r.extractores[0]!.ms = 777;
    expect(await escribirIndex(brain, r)).toEqual([]);
    expect(await readFile(destino, "utf8")).toBe(antes);
    expect((await stat(destino)).mtimeMs).toBe(mtime);
  });
});

describe("C-B2: motivo según la base y rutas que coinciden solo sin mayúsculas", () => {
  it("`/Api/Users/5` contra `/api/users/{id}` queda pendiente con candidato; una relativa sin coincidencia dice que no hay endpoint", async () => {
    const { repo, brain } = await montar(
      {
        "package.json": '{ "name": "web" }',
        "src/api.ts": 'export const a = () => fetch("/Api/Users/5");\nexport const b = () => fetch("/nada/aqui");\n',
      },
      { "repo-web": pagina("repo-web", "repo"), "svc-web": svc("svc-web", "repo-web"), "svc-api": pagina("svc-api", "svc") },
      [contrato("svc-api", [["GET", "/api/users/{id}"]])],
    );
    const r = await indexar(repo, brain, { repo: "repo-web" });
    expect(r.aristas.filter((a) => a.hasta === "svc-api")).toEqual([]);
    const p = Object.fromEntries(r.pendientes.map((x) => [x.referencia, x]));
    expect(p["GET /Api/Users/5"]).toMatchObject({ motivo: "GET /Api/Users/5 matches only ignoring case", candidatos: [{ endpoint: "svc-api:GET:/api/users/{id}", hasta: "svc-api" }] });
    expect(p["GET /nada/aqui"]).toMatchObject({ motivo: "no known endpoint matches GET /nada/aqui", candidatos: [] });
  });
});

describe("C-B7a: paquetes sin servicio con el mismo nombre de carpeta", () => {
  it("`apps/web` y `packages/web` van a `svc-apps-web` y `svc-packages-web`; uno sin repetir, al id corto", async () => {
    const { repo, brain } = await montar(
      {
        "package.json": '{ "name": "mono", "workspaces": ["apps/*", "packages/*"] }',
        "apps/web/package.json": '{ "name": "a" }',
        "apps/web/src/a.ts": 'export const a = () => fetch("/x");\n',
        "packages/web/package.json": '{ "name": "b" }',
        "packages/web/src/b.ts": 'export const b = () => fetch("/y");\n',
        "apps/admin/package.json": '{ "name": "c" }',
        "apps/admin/src/c.ts": 'export const c = () => fetch("/z");\n',
      },
      { "repo-mono": pagina("repo-mono", "repo") },
    );
    const r = await indexar(repo, brain, { repo: "repo-mono" });
    expect(r.servicios.map((s) => `${s.paquete} ${s.svc}`)).toEqual(["apps/admin svc-admin", "apps/web svc-apps-web", "packages/web svc-packages-web"]);
  });
});

describe("C-M2a: el modelo del mismo paquete gana", () => {
  it("dos `User` en paquetes distintos: cada acceso va a la tabla del modelo de su paquete", async () => {
    const { repo, brain } = await montar(
      {
        "package.json": '{ "name": "mono", "workspaces": ["apps/*"] }',
        "apps/a/package.json": '{ "name": "a" }',
        "apps/a/src/m.ts": "export class User {}\n",
        "apps/b/package.json": '{ "name": "b" }',
        "apps/b/src/m.ts": "export class User {}\nexport const q = () => 1;\n",
      },
      {
        "repo-mono": pagina("repo-mono", "repo"),
        "svc-a": svc("svc-a", "repo-mono", ["apps/a/src/m.ts"]),
        "svc-b": svc("svc-b", "repo-mono", ["apps/b/src/m.ts"]),
        "tabla-users-a": pagina("tabla-users-a", "tabla", ["aliases: [users_a]"]),
        "tabla-users-b": pagina("tabla-users-b", "tabla", ["aliases: [users_b]"]),
      },
    );
    const falso: Parser = {
      nombre: "orm-falso",
      detect: () => true,
      extract: () => {
        const x = extraccionVacia("orm-falso");
        x.modelos.push({ paquete: "apps/a", nombre: "User", tabla: "users_a", archivo: "apps/a/src/m.ts", linea: 1 }, { paquete: "apps/b", nombre: "User", tabla: "users_b", archivo: "apps/b/src/m.ts", linea: 1 });
        x.tablas.push({ paquete: "apps/b", archivo: "apps/b/src/m.ts", linea: 2, modelo: "User", verbo: "lee_de" });
        return x;
      },
    };
    const r = await conParser(falso, () => indexar(repo, brain, { repo: "repo-mono" }));
    expect(r.aristas.filter((a) => a.verbo === "lee_de").map((a) => `${a.desde} ${a.hasta}`)).toEqual(["svc-b tabla-users-b"]);
  });
});

describe("C-A6b: lo aprendido solo de ejemplos de extractor sale como de extractor", () => {
  const raiz = mkdtempSync(join(tmpdir(), "fb-aprendidos-"));
  dirs.push(raiz);
  const archivos: Record<string, string> = {
    "src/r.ts": "UserModel.findOne({ a });\nUserModel.findOne({ b });\nUserModel.findOne<UserModel>({ c });\n",
  };
  for (const [ruta, txt] of Object.entries(archivos)) {
    mkdirSync(dirname(join(raiz, ruta)), { recursive: true });
    writeFileSync(join(raiz, ruta), txt);
  }
  const repo: RepoFuente = { raiz, archivos: Object.keys(archivos), paquetes: [""] };
  const con = (extractor: [boolean, boolean]) => {
    const x = extraccionVacia("t");
    x.tablas.push(
      { paquete: "", archivo: "src/r.ts", linea: 1, modelo: "Usuarios", verbo: "lee_de", ...(extractor[0] ? { extractor: true as const } : {}) },
      { paquete: "", archivo: "src/r.ts", linea: 2, modelo: "Usuarios", verbo: "lee_de", ...(extractor[1] ? { extractor: true as const } : {}) },
    );
    completarAccesosAprendidos(repo, x, [], esArchivoDeTest);
    return x.tablas.slice(2);
  };
  it("todos de extractor → `extractor: true`; alguno del parser → sin marca", () => {
    expect(con([true, true])).toEqual([{ paquete: "", archivo: "src/r.ts", linea: 3, modelo: "Usuarios", verbo: "lee_de", extractor: true }]);
    expect(con([true, false])).toEqual([{ paquete: "", archivo: "src/r.ts", linea: 3, modelo: "Usuarios", verbo: "lee_de" }]);
  });
});

describe("C-C1b: la base de un proveedor no se une por sufijo a un endpoint propio", () => {
  it("`${STRIPE_API_URL}/v1/customers` queda pendiente con candidato; `${PAYMENTS_URL}/charges` se une a svc-payments", async () => {
    const { repo, brain } = await montar(
      {
        "package.json": '{ "name": "web" }',
        "src/api.ts": [
          'export const a = () => fetch(`${process.env.STRIPE_API_URL}/v1/customers`, { method: "POST" });',
          'export const b = () => fetch(`${process.env.PAYMENTS_URL}/charges`, { method: "POST" });',
          "",
        ].join("\n"),
      },
      { "repo-web": pagina("repo-web", "repo"), "svc-web": svc("svc-web", "repo-web"), "svc-api": pagina("svc-api", "svc"), "svc-payments": pagina("svc-payments", "svc") },
      [contrato("svc-api", [["POST", "/api/v1/customers"]]), contrato("svc-payments", [["POST", "/api/charges"]])],
    );
    const r = await indexar(repo, brain, { repo: "repo-web" });
    expect(r.aristas.filter((a) => a.verbo === "llama_a").map((a) => `${a.hasta} ${a.endpoint}`)).toEqual(["svc-payments svc-payments:POST:/api/charges"]);
    const p = r.pendientes.find((x) => x.referencia.includes("STRIPE_API_URL"))!;
    expect(p.candidatos).toEqual([{ endpoint: "svc-api:POST:/api/v1/customers", hasta: "svc-api" }]);
    expect(p.motivo).toMatch(/provider variable STRIPE_API_URL, which does not name svc-api/);
  });
});

describe("C-A2: cambios sin commitear al indexar", () => {
  it("cambiosSinCommitear cuenta lo modificado y lo nuevo; el manifiesto guarda `sucio`", async () => {
    const { repo, brain } = await montar({ "package.json": '{ "name": "web" }', "src/a.ts": "export const a = 1;\n" }, { "repo-web": pagina("repo-web", "repo") });
    expect(cambiosSinCommitear(repo)).toBe(0); // todavía no es un repo git
    git(repo, "init", "-q");
    git(repo, "add", ".");
    git(repo, "commit", "-q", "-m", "x");
    expect(cambiosSinCommitear(repo)).toBe(0);
    expect((await indexar(repo, brain, { repo: "repo-web" })).archivos.sucio).toBeUndefined();
    await writeFile(join(repo, "src/a.ts"), "export const a = 2;\n");
    await writeFile(join(repo, "src/b.ts"), "export const b = 1;\n");
    expect(cambiosSinCommitear(repo)).toBe(2);
    expect((await indexar(repo, brain, { repo: "repo-web" })).archivos.sucio).toBe(2);
  });
});

describe("E-B1: los errores de identificar el repo, en inglés", () => {
  it("repo sin página y repo inexistente", async () => {
    const { repo, brain } = await montar({ "src/a.ts": "export const a = 1;\n" }, {});
    await expect(indexar(repo, brain)).rejects.toThrow('could not identify repo "repo" in the brain; use --repo <repo-id>');
    await expect(indexar(repo, brain, { repo: "repo-x" })).rejects.toThrow("no such repo in the brain: repo-x");
  });
});

describe("E-B2: las carpetas genéricas se saltean solo en la raíz de un paquete", () => {
  it("`src/build/x.ts` se indexa; `build/y.js` y `apps/a/out/z.js` se saltean y se cuentan", async () => {
    const { repo } = await montar(
      {
        "package.json": '{ "name": "r" }',
        "src/build/x.ts": "export const x = 1;\n",
        "build/y.js": "var y = 1;\n",
        "apps/a/package.json": '{ "name": "a" }',
        "apps/a/out/z.js": "var z = 1;\n",
        "apps/a/src/out/w.ts": "export const w = 1;\n",
      },
      {},
    );
    git(repo, "init", "-q");
    const r = leerRepo(repo);
    expect(r.archivos).toContain("src/build/x.ts");
    expect(r.archivos).toContain("apps/a/src/out/w.ts");
    expect(r.archivos).not.toContain("build/y.js");
    expect(r.archivos).not.toContain("apps/a/out/z.js");
    expect(r.listado!.omitidos.carpetas).toEqual([{ carpeta: "apps/a/out", archivos: 1 }, { carpeta: "build", archivos: 1 }]);
  });
});

describe("C-A5: dos paquetes de un servicio no se pisan", () => {
  it("la raíz no se queda con un servicio de otro paquete y los contratos del mismo servicio se fusionan", async () => {
    const { repo, brain } = await montar(
      {
        "package.json": '{ "name": "raiz" }',
        "apps/api/package.json": '{ "name": "api", "dependencies": { "express": "4" } }',
        "apps/api/src/app.ts": 'import express from "express";\nconst app = express();\napp.get("/pedidos", (req, res) => res.json([]));\napp.get("/salud", (req, res) => res.json({}));\n',
        "apps/worker/package.json": '{ "name": "worker", "dependencies": { "express": "4" } }',
        "apps/worker/src/app.ts": 'import express from "express";\nconst app = express();\napp.get("/salud", (req, res) => res.json({}));\napp.post("/trabajos", (req, res) => res.json({}));\n',
      },
      { "repo-mono": pagina("repo-mono", "repo"), "svc-api": svc("svc-api", "repo-mono", ["apps/api/src/app.ts", "apps/worker/src/app.ts"]) },
    );
    const r = await indexar(repo, brain, { repo: "repo-mono" });
    expect(r.servicios.filter((s) => s.svc === "svc-api").map((s) => s.paquete)).toEqual(["apps/api", "apps/worker"]);
    expect(r.contratos.map((c) => c.svc)).toEqual(["svc-api"]);
    expect(r.contratos[0]!.endpoints.map((e) => `${e.metodo} ${e.ruta}`)).toEqual(["GET /pedidos", "GET /salud", "POST /trabajos"]);
  });
});
