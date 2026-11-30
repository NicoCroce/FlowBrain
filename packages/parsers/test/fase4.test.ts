import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { indexar, type ResultadoIndex } from "../src/index.js";

/** Lo que destapó el banco de verdad conocida (dec. 295-296) y lo que la fase 3 había dejado afuera. */
const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));
const pagina = (id: string, tipo: string, extra: string[] = []) => ["---", `id: ${id}`, `tipo: ${tipo}`, `nombre: ${id}`, `resumen: ${id}.`, ...extra, "---", `# ${id}`].join("\n") + "\n";

async function indexarRepo(ruta: string): Promise<ResultadoIndex> {
  const brain = await mkdtemp(join(tmpdir(), "fb-fase4-"));
  dirs.push(brain);
  await mkdir(join(brain, "technology"), { recursive: true });
  await writeFile(join(brain, "technology", "repo-x.md"), pagina("repo-x", "repo"));
  await writeFile(join(brain, "technology", "svc-x.md"), pagina("svc-x", "svc", ["vive_en: [repo-x]"]));
  await writeFile(join(brain, "technology", "tabla-users.md"), pagina("tabla-users", "tabla"));
  return indexar(join(RAIZ, ruta), brain, { repo: "repo-x" });
}
const endpoints = (r: ResultadoIndex) => r.contratos.flatMap((c) => c.endpoints.map((e) => `${e.metodo} ${e.ruta} ${e.evidencia.replace("repo-x:", "")}`)).sort();
const envolturas = (r: ResultadoIndex, metodo: string, ruta: string) =>
  r.contratos.flatMap((c) => c.endpoints).find((e) => e.metodo === metodo && e.ruta === ruta)?.envuelve?.map((w) => `${w.nombre}:${w.rol}`) ?? [];
const llamadas = (r: ResultadoIndex, archivo: string) => (r.archivos.archivos.find((a) => a.ruta === archivo)?.invoca ?? []).map((i) => `${i.desde} → ${i.simbolo}`).sort();

describe("rutas que el parser ahora compone solo (dec. 296)", () => {
  it("Django: urls.py con include en cadena, path y re_path, vistas de clase por método y de función por decorador", async () => {
    const r = await indexarRepo("fixtures/fase4/django");
    expect(endpoints(r)).toEqual([
      "DELETE /api/posts/{pk} blog/views.py#L14",
      "GET /api/archive/{year} blog/views.py#L19",
      "GET /api/posts blog/views.py#L7",
      "GET /api/posts/{pk} blog/views.py#L14",
      "GET /health blog/views.py#L24",
      "POST /api/posts blog/views.py#L10",
    ]);
  });

  it("tRPC: routers anidados (por variable y en el lugar), query GET y mutation POST, con el montaje de Express y lo que llama cada procedimiento", async () => {
    const r = await indexarRepo("fixtures/fase4/trpc");
    expect(endpoints(r)).toEqual(["GET /api/trpc/admin.stats src/routers/app.ts#L7", "GET /api/trpc/notes.byId src/routers/notes.ts#L6", "POST /api/trpc/notes.create src/routers/notes.ts#L7"]);
    expect(llamadas(r, "src/routers/notes.ts")).toEqual(["GET /api/trpc/notes.byId → findNote", "POST /api/trpc/notes.create → saveNote"]);
  });

  it("FastAPI: el prefijo de include_router se suma al del APIRouter", async () => {
    const r = await indexarRepo("fixtures/banco/fastapi/repos/api");
    expect(endpoints(r).filter((e) => e.startsWith("POST") || e.startsWith("GET /api"))).toEqual(
      expect.arrayContaining([expect.stringMatching(/^POST \/api\/v1\/patients /), expect.stringMatching(/^GET \/api\/v1\/patients\/\{patient_id\}\/contact /), expect.stringMatching(/^POST \/api\/v1\/appointments /)]),
    );
    expect(endpoints(r).some((e) => / \/patients /.test(e))).toBe(false);
    // `svc = Depends(get_patient_service)` es un proveedor (no rechaza pedidos): no envuelve al endpoint.
    expect(envolturas(r, "POST", "/api/v1/patients")).toEqual(["CORSMiddleware:cors"]);
  });

  it("gin: grupos anidados en cadena y rutas vacías del grupo; net/http puro con su handler", async () => {
    const r = await indexarRepo("fixtures/banco/go/repos/api");
    const eps = endpoints(r).map((e) => e.split(" ").slice(0, 2).join(" "));
    expect(eps).toEqual(expect.arrayContaining(["GET /api/v1/users/{id}", "POST /api/v1/users", "POST /api/v1/loans", "POST /api/v1/loans/{id}/return", "GET /api/v1/loans/overdue", "GET /healthz"]));
    expect(endpoints(r).find((e) => e.startsWith("GET /api/v1/users/{id}"))).toContain("internal/web/user_handler.go");
    expect(endpoints(r).find((e) => e.startsWith("GET /healthz"))).toContain("cmd/api/health.go");
  });

  it("Kotlin: las cadenas de llamadas partidas en varias líneas (con comentarios, ?.let, lambdas) se resuelven", async () => {
    const r = await indexarRepo("fixtures/fase4/kotlin");
    expect(llamadas(r, "src/main/kotlin/app/Pedidos.kt")).toEqual(["PedidoService.confirmar → Notificador.avisar", "PedidoService.confirmar → PedidoRepo.buscar", "PedidoService.confirmar → PedidoRepo.guardar"]);
    expect(new Set(llamadas(r, "src/main/kotlin/app/Cadenas.kt"))).toEqual(new Set(["Cadenas.variantes → Notificador.avisar", "Cadenas.variantes → PedidoRepo.buscar", "Cadenas.variantes → PedidoRepo.guardar"]));
  });
});

describe("falsos positivos que destapó el banco (dec. 295)", () => {
  it("Express: un middleware.ts que no es de Next no es global; una pieza que responde 401 es guarda aunque su nombre no lo diga", async () => {
    const r = await indexarRepo("fixtures/banco/front-back/repos/api");
    expect(envolturas(r, "GET", "/api/books")).toEqual(["cors:cors", "express.json:parseo"]);
    expect(envolturas(r, "POST", "/api/loans")).toEqual(["cors:cors", "express.json:parseo", "requireMember:guarda"]);
  });

  it("`this.service.get(Number(id))` en el cuerpo de un handler no es un registro de ruta ni `Number` un middleware", async () => {
    const r = await indexarRepo("fixtures/banco/express/repos/api");
    expect(envolturas(r, "GET", "/api/users/{id}")).toEqual(["express.json:parseo", "requestLog:log"]);
  });

  it("una interfaz inyectada por constructor se resuelve con lo que pasa la raíz de composición escrita a mano", async () => {
    const r = await indexarRepo("fixtures/banco/express/repos/api");
    expect(llamadas(r, "src/services/user-service.ts").filter((x) => x.includes("notify"))).toEqual(["UserService.register → EmailNotifier.notify"]);
  });

  it("las columnas de una escritura son las que asigna, no las del WHERE", async () => {
    const r = await indexarRepo("fixtures/banco/express/repos/api");
    const save = r.accesos.find((a) => a.verbo === "escribe_en" && a.evidencia.endsWith("user-repository.ts#L29"));
    expect(save?.columnas).toEqual(["email"]);
  });

  it("Laravel: dos controladores con el mismo nombre en namespaces distintos se resuelven por el `use` del archivo de rutas", async () => {
    const r = await indexarRepo("fixtures/banco/laravel/repos/api");
    expect(endpoints(r).filter((e) => e.includes("/books"))).toEqual(
      expect.arrayContaining([expect.stringMatching(/^GET \/api\/v1\/books app\/Http\/Controllers\/Api\/BookController\.php/), expect.stringMatching(/^GET \/api\/v1\/admin\/books app\/Http\/Controllers\/Admin\/BookController\.php/)]),
    );
  });
});
