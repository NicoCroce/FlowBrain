import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { cargarContexto, cobertura, compileDir, fidelidad, impactoDe, LEE_ENVOLTURA, quienLlama, recorrido, trazabilidadDe, type Contrato } from "@flowbrain/core";
import { ecosistemaDeEnvoltura, envolturasDelRepo, escribirIndex, extraccionVacia, indexar, leerRepo, phpParser, rolDeEnvoltura, tsParser, type EndpointCrudo, type Extraccion } from "../src/index.js";

/** Un repo sintético por ecosistema en `fixtures/envuelve/<marco>`, con middleware, guardas y validación. */
const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FX = (l: string) => join(RAIZ, "fixtures/envuelve", l);
const pagina = (id: string, tipo: string, extra: string[] = []) => ["---", `id: ${id}`, `tipo: ${tipo}`, `nombre: ${id}`, `resumen: ${id}.`, ...extra, "---", `# ${id}`].join("\n") + "\n";
/** `METODO /ruta: nombre(rol, alcance) → …`, ordenado. */
const cadenas = (x: Extraccion) => x.endpoints.map((e) => `${e.metodo} ${e.ruta}: ${(e.envuelve ?? []).map((w) => `${w.nombre}(${w.rol},${w.alcance})`).join(" → ")}`).sort();

/** Endpoints como los declara un extractor (los lenguajes sin parser de rutas): la línea de la ruta o del handler. */
function conEndpoints(marco: string, eps: Array<[string, string, string, number]>): Extraccion {
  const x = extraccionVacia("prueba");
  x.endpoints = eps.map(([metodo, ruta, archivo, linea]): EndpointCrudo => ({ paquete: "", metodo, ruta, archivo, linea, request: null, response: null }));
  envolturasDelRepo(leerRepo(FX(marco)), x);
  return x;
}

const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

describe("envuelve: lectura por ecosistema", () => {
  it("Express: global en orden, prefijo de app.use, router.use para las rutas de después, middleware y envoltorio de la ruta", async () => {
    const repo = leerRepo(FX("express"));
    const x = await tsParser.extract(repo);
    envolturasDelRepo(repo, x);
    expect(cadenas(x)).toEqual([
      "GET /admin/reportes: cors(cors,global) → helmet(seguridad,global) → express.json(parseo,global) → (anonymous)(middleware,global) → requireAuth(guarda,global)",
      "GET /api/pedidos/publicos: cors(cors,global) → helmet(seguridad,global) → express.json(parseo,global) → (anonymous)(middleware,global)",
      "GET /api/pedidos: cors(cors,global) → helmet(seguridad,global) → express.json(parseo,global) → (anonymous)(middleware,global) → requireAuth(guarda,grupo)",
      // Declarada antes de los `app.use`: no la envuelven.
      "GET /salud: ",
      "POST /api/pagos: cors(cors,global) → helmet(seguridad,global) → express.json(parseo,global) → (anonymous)(middleware,global) → requireAuth(guarda,ruta) → validateBody(validacion,ruta) → asyncHandler(middleware,ruta)",
    ]);
    // El código de cada pieza, si es del repo; una anónima va al símbolo que la contiene (ninguno acá: es de módulo).
    const pagos = x.endpoints.find((e) => e.ruta === "/api/pagos")!;
    expect(pagos.envuelve!.filter((w) => w.simbolo).map((w) => `${w.nombre} ${w.simbolo}`)).toEqual(["requireAuth src/auth.ts#requireAuth", "validateBody src/auth.ts#validateBody", "asyncHandler src/auth.ts#asyncHandler"]);
    expect(pagos.envuelve![0]).toMatchObject({ archivo: "src/app.ts", linea: 11 });
  });

  it("tRPC: procedimientos base encadenados (también un .use con una función con nombre), .input como validación y el envoltorio del handler", () => {
    const x = conEndpoints("trpc", [["GET", "/pedidos.listar", "src/pedidos.ts", 9], ["POST", "/pedidos.crear", "src/pedidos.ts", 11], ["POST", "/pedidos.borrar", "src/pedidos.ts", 13]]);
    expect(cadenas(x)).toEqual(["GET /pedidos.listar: ", "POST /pedidos.borrar: isAuthed(guarda,grupo) → isAdmin(guarda,grupo) → input(validacion,ruta)", "POST /pedidos.crear: isAuthed(guarda,grupo) → CrearPedido(validacion,ruta) → logged(log,ruta)"]);
    const crear = x.endpoints.find((e) => e.ruta === "/pedidos.crear")!.envuelve!;
    // Escrita en el lugar: su código es el del procedimiento que la registra.
    expect(crear[0]).toMatchObject({ archivo: "src/trpc.ts", linea: 8, simbolo: "src/trpc.ts#protectedProcedure" });
  });

  it("NestJS: globales (useGlobal*, APP_GUARD), de la clase y del método, cada decorador con su rol", async () => {
    const repo = leerRepo(FX("nest"));
    const x = await tsParser.extract(repo);
    envolturasDelRepo(repo, x);
    expect(cadenas(x)).toEqual([
      "GET /pedidos: RolesGuard(guarda,global) → LoggingInterceptor(log,global) → JwtAuthGuard(guarda,clase) → LoggingInterceptor(log,clase)",
      "POST /pedidos: RolesGuard(guarda,global) → LoggingInterceptor(log,global) → JwtAuthGuard(guarda,clase) → LoggingInterceptor(log,clase) → RolesGuard(guarda,ruta) → ValidationPipe(validacion,ruta) → HttpErrorFilter(manejo_errores,ruta)",
    ]);
  });

  it("Next.js: middleware.ts con su matcher", async () => {
    const repo = leerRepo(FX("next"));
    const x = await tsParser.extract(repo);
    envolturasDelRepo(repo, x);
    expect(cadenas(x)).toEqual(["GET /api/pedidos: middleware(guarda,global)"]);
  });

  it("Laravel: Kernel global y de grupo, Route::middleware()->group y ->middleware() de la ruta", async () => {
    const repo = leerRepo(FX("laravel"));
    const x = await phpParser.extract(repo);
    envolturasDelRepo(repo, x);
    expect(cadenas(x)).toEqual([
      "DELETE /api/pedidos/{id}: TrustProxies(seguridad,global) → HandleCors(cors,global) → SubstituteBindings(middleware,global) → auth:sanctum(guarda,ruta) → can:delete,pedido(guarda,ruta)",
      "GET /api/pedidos: TrustProxies(seguridad,global) → HandleCors(cors,global) → SubstituteBindings(middleware,global) → auth:sanctum(guarda,grupo) → verified(guarda,grupo)",
      "GET /api/salud: TrustProxies(seguridad,global) → HandleCors(cors,global) → SubstituteBindings(middleware,global)",
      "POST /api/pedidos: TrustProxies(seguridad,global) → HandleCors(cors,global) → SubstituteBindings(middleware,global) → auth:sanctum(guarda,grupo) → verified(guarda,grupo) → throttle:10,1(limite,ruta)",
    ]);
  });

  it("Laravel: middleware del controlador (constructor con only/except, y HasMiddleware de Laravel 11) envuelve las acciones que atiende, con alcance clase", async () => {
    const repo = leerRepo(FX("laravel-controlador"));
    const x = await phpParser.extract(repo);
    envolturasDelRepo(repo, x);
    expect(cadenas(x)).toEqual([
      "GET /api/posts/{id}: auth:sanctum(guarda,clase) → log(log,clase) → (anonymous)(middleware,clase) → throttle:60,1(limite,ruta)",
      "GET /api/posts: auth:sanctum(guarda,clase)",
      "GET /api/tags: auth(guarda,clase)",
      "POST /api/posts: auth:sanctum(guarda,clase) → can:admin(guarda,clase) → log(log,clase)",
      "POST /api/tags: auth(guarda,clase) → subscribed(middleware,clase) → EnsureAdmin(guarda,clase)",
    ]);
    // La evidencia es la línea del registro en el controlador; una función escrita ahí va al constructor.
    const show = x.endpoints.find((e) => e.ruta === "/api/posts/{id}")!.envuelve!;
    expect(show[0]).toMatchObject({ archivo: "app/Http/Controllers/PostController.php", linea: 9 });
    expect(show[2]).toMatchObject({ linea: 13, simbolo: "app/Http/Controllers/PostController.php#PostController.__construct" });
    // Declarados por un extractor (la línea de la ruta, sin handler): la acción sale de `[X::class, 'accion']`.
    expect(cadenas(conEndpoints("laravel-controlador", [["POST", "/posts", "routes/api.php", 8], ["GET", "/posts", "routes/api.php", 7]]))).toEqual([
      "GET /posts: auth:sanctum(guarda,clase)",
      "POST /posts: auth:sanctum(guarda,clase) → can:admin(guarda,clase) → log(log,clase)",
    ]);
  });

  it("Python: FastAPI (add_middleware, @app.middleware, dependencies del router y de la ruta, Depends), Django (MIDDLEWARE, decoradores, DRF) y Flask (before_request)", () => {
    expect(cadenas(conEndpoints("fastapi", [["GET", "/pedidos", "app/main.py", 18], ["DELETE", "/pedidos/{id}", "app/main.py", 22], ["GET", "/salud", "app/main.py", 27]]))).toEqual([
      "DELETE /pedidos/{id}: CORSMiddleware(cors,global) → log_requests(log,global) → verify_api_key(guarda,grupo) → require_admin(guarda,ruta)",
      "GET /pedidos: CORSMiddleware(cors,global) → log_requests(log,global) → verify_api_key(guarda,grupo) → get_current_user(guarda,ruta)",
      "GET /salud: CORSMiddleware(cors,global) → log_requests(log,global)",
    ]);
    // AuthenticationMiddleware adjunta request.user y deja pasar a todos: no es guarda (auditoría, fase 0).
    expect(cadenas(conEndpoints("django", [["GET", "/pedidos", "app/views.py", 6], ["POST", "/pagos", "app/views.py", 14]]))).toEqual([
      "GET /pedidos: SecurityMiddleware(seguridad,global) → SessionMiddleware(middleware,global) → CsrfViewMiddleware(seguridad,global) → AuthenticationMiddleware(middleware,global) → login_required(guarda,ruta)",
      "POST /pagos: SecurityMiddleware(seguridad,global) → SessionMiddleware(middleware,global) → CsrfViewMiddleware(seguridad,global) → AuthenticationMiddleware(middleware,global) → IsAuthenticated(guarda,clase)",
    ]);
    expect(cadenas(conEndpoints("flask", [["GET", "/pedidos", "app/routes.py", 19], ["GET", "/salud", "app/routes.py", 25]]))).toEqual([
      "GET /pedidos: abrir_sesion(middleware,global) → cargar_usuario(middleware,grupo) → login_required(guarda,ruta)",
      "GET /salud: abrir_sesion(middleware,global)",
    ]);
  });

  it("DRF: DEFAULT_PERMISSION_CLASSES es guarda global de las vistas de DRF (no de las de Django), salvo las que declaran la suya; AllowAny es público y la autenticación por defecto solo identifica", () => {
    const V = "app/views.py";
    const G = "SecurityMiddleware(seguridad,global) → AuthenticationMiddleware(middleware,global)";
    const A = "SessionAuthentication(middleware,global) → JWTAuthentication(middleware,global)";
    expect(
      cadenas(
        conEndpoints("drf", [["GET", "/salud", V, 10], ["GET", "/pedidos", V, 15], ["GET", "/catalogo", V, 22], ["POST", "/webhook", V, 30], ["GET", "/reportes", V, 35], ["GET", "/perfil", V, 42], ["POST", "/registro", V, 48], ["GET", "/auditoria", V, 53]]),
      ),
    ).toEqual([
      // Hereda de una clase del repo que hereda de GenericAPIView y declara sus permisos: reemplazan al default.
      `GET /auditoria: ${G} → ${A} → IsAdminUser(guarda,clase)`,
      // `permission_classes = [AllowAny]`: público, el default de permisos no aplica; la autenticación sí.
      `GET /catalogo: ${G} → ${A}`,
      `GET /pedidos: ${G} → ${A} → IsAuthenticated(guarda,global)`,
      `GET /perfil: ${G} → ${A} → IsAuthenticated(guarda,global)`,
      // Declarada después del método: igual reemplaza.
      `GET /reportes: ${G} → ${A} → IsAdminUser(guarda,clase)`,
      // Una vista de Django sin DRF: los defaults de DRF no la envuelven.
      `GET /salud: ${G}`,
      `POST /registro: ${G} → ${A}`,
      // Listas vacías: sin permisos ni autenticación de DRF.
      `POST /webhook: ${G}`,
    ]);
  });

  it("Spring: filtros y advice globales, @PreAuthorize de clase y de método, @Transactional y @Valid", () => {
    const J = "src/main/java/com/tienda/PedidosController.java";
    expect(cadenas(conEndpoints("spring", [["GET", "/pedidos", J, 13], ["POST", "/pedidos", J, 18]]))).toEqual([
      "GET /pedidos: AuditoriaFilter(log,global) → Errores(manejo_errores,global) → PreAuthorize(guarda,clase)",
      "POST /pedidos: AuditoriaFilter(log,global) → Errores(manejo_errores,global) → PreAuthorize(guarda,clase) → Transactional(transaccion,ruta) → PreAuthorize(guarda,ruta) → Valid(validacion,ruta)",
    ]);
  });

  // UseAuthentication solo identifica al usuario y UseAuthorization sin política por defecto no exige nada fuera de
  // [Authorize]/RequireAuthorization: ninguno es guarda (auditoría, fase 0).
  it("ASP.NET: app.Use… (sin los de infraestructura), MapGroup con RequireAuthorization, filtros de la ruta y atributos ([AllowAnonymous] saca la guarda de la clase)", () => {
    expect(
      cadenas(conEndpoints("aspnet", [["GET", "/api/pedidos", "src/Program.cs", 11], ["POST", "/pagos", "src/Program.cs", 12], ["GET", "/reportes", "src/ReportesController.cs", 9], ["POST", "/reportes", "src/ReportesController.cs", 13]])),
    ).toEqual([
      "GET /api/pedidos: Cors(cors,global) → Authentication(middleware,global) → Authorization(middleware,global) → AuditoriaMiddleware(log,global) → RequireAuthorization(guarda,grupo)",
      "GET /reportes: Cors(cors,global) → Authentication(middleware,global) → Authorization(middleware,global) → AuditoriaMiddleware(log,global)",
      "POST /pagos: Cors(cors,global) → Authentication(middleware,global) → Authorization(middleware,global) → AuditoriaMiddleware(log,global) → ValidarPago(validacion,ruta) → RequireRateLimiting(limite,ruta)",
      "POST /reportes: Cors(cors,global) → Authentication(middleware,global) → Authorization(middleware,global) → AuditoriaMiddleware(log,global) → Authorize(guarda,clase) → AuditoriaFilter(log,ruta)",
    ]);
  });

  it("Go (gin): gin.Default, r.Use del router raíz, grupo con middleware y .Use, middleware de la ruta", () => {
    expect(cadenas(conEndpoints("gin", [["GET", "/salud", "internal/rutas.go", 8], ["GET", "/api/pedidos", "internal/rutas.go", 11], ["POST", "/api/pedidos", "internal/rutas.go", 12]]))).toEqual([
      "GET /api/pedidos: gin.Logger(log,global) → gin.Recovery(manejo_errores,global) → CORS(cors,global) → RequireAuth(guarda,grupo) → RateLimit(limite,grupo)",
      // Declarada antes del grupo, pero después de r.Use: la envuelve lo global.
      "GET /salud: gin.Logger(log,global) → gin.Recovery(manejo_errores,global) → CORS(cors,global)",
      "POST /api/pedidos: gin.Logger(log,global) → gin.Recovery(manejo_errores,global) → CORS(cors,global) → RequireAuth(guarda,grupo) → RateLimit(limite,grupo) → ValidarPedido(validacion,ruta)",
    ]);
  });

  it("Go (chi): un r.Use dentro de la función de un Group/Route vale solo para las rutas de ese cuerpo (y de las anidadas), no para lo que sigue en el archivo; r.With(…).Group(…) también", () => {
    const M = "main.go";
    expect(
      cadenas(conEndpoints("chi", [["GET", "/users/{id}", M, 13], ["POST", "/users", M, 16], ["PUT", "/users/{id}/roles", M, 18], ["DELETE", "/users/{id}", M, 21], ["GET", "/search", M, 24], ["GET", "/public", M, 26]])),
    ).toEqual([
      "DELETE /users/{id}: Logger(log,global)",
      // Declarada en el cuerpo del Route, antes del Group: RequireAdmin no la envuelve.
      "GET /public: Logger(log,global)",
      "GET /search: Logger(log,global) → RateLimit(limite,grupo)",
      "GET /users/{id}: Logger(log,global)",
      "POST /users: Logger(log,global) → RequireAdmin(guarda,grupo)",
      // Un Route anidado adentro del Group hereda su middleware.
      "PUT /users/{id}/roles: Logger(log,global) → RequireAdmin(guarda,grupo)",
    ]);
  });

  it("Go (echo, gin): el middleware de un grupo por variable no se filtra a otras rutas del router ni a otra función con la misma variable", () => {
    expect(cadenas(conEndpoints("echo", [["GET", "/admin/stats", "rutas.go", 10], ["GET", "/public", "rutas.go", 11], ["GET", "/v2/items", "rutas.go", 18]]))).toEqual([
      "GET /admin/stats: middleware.Logger(log,global) → RequireAdmin(guarda,grupo) → AuditLog(log,grupo)",
      "GET /public: middleware.Logger(log,global) → CacheControl(cache,ruta)",
      "GET /v2/items: middleware.Logger(log,global)",
    ]);
    expect(cadenas(conEndpoints("gin-grupos", [["GET", "/admin/panel", "rutas.go", 10], ["GET", "/public", "rutas.go", 12]]))).toEqual(["GET /admin/panel: Auth(guarda,grupo)", "GET /public: "]);
  });

  it("Rails: before_action heredado, only/except por acción, skip_before_action y config.middleware", () => {
    expect(cadenas(conEndpoints("rails", [["GET", "/pedidos", "config/routes.rb", 2], ["GET", "/pedidos/{id}", "config/routes.rb", 2], ["POST", "/pedidos", "config/routes.rb", 2], ["GET", "/salud", "config/routes.rb", 3]]))).toEqual([
      "GET /pedidos/{id}: Attack(middleware,global) → authenticate_user!(guarda,clase) → set_pedido(middleware,clase) → con_auditoria(log,clase)",
      "GET /pedidos: Attack(middleware,global)",
      "GET /salud: Attack(middleware,global)",
      "POST /pedidos: Attack(middleware,global) → authenticate_user!(guarda,clase) → con_auditoria(log,clase)",
    ]);
  });

  it("roles por nombre, genéricos; el core y los parsers coinciden en qué lenguajes se leen", () => {
    expect(["isAuthed", "JwtAuthGuard", "login_required", "can:edit,post", "helmet", "rateLimiter", "ValidationPipe", "pinoHttp", "errorHandler", "bodyParser.json", "executeService"].map((n) => rolDeEnvoltura(n))).toEqual([
      "guarda",
      "guarda",
      "guarda",
      "guarda",
      "seguridad",
      "limite",
      "validacion",
      "log",
      "manejo_errores",
      "parseo",
      "middleware",
    ]);
    for (const f of ["a.ts", "a.tsx", "a.js", "a.mjs", "a.php", "a.py", "a.java", "a.kt", "a.cs", "a.go", "a.rb"]) {
      expect(LEE_ENVOLTURA.test(f)).toBe(true);
      expect(ecosistemaDeEnvoltura(f)).not.toBeNull();
    }
    for (const f of ["a.ex", "a.rs", "a.scala"]) {
      expect(LEE_ENVOLTURA.test(f)).toBe(false);
      expect(ecosistemaDeEnvoltura(f)).toBeNull();
    }
  });
});

/** Indexa el fixture de Express contra un brain con `svc-api` y una funcionalidad, y compila. */
async function brainExpress(extractor?: string) {
  const brain = await mkdtemp(join(tmpdir(), "brain-envuelve-"));
  dirs.push(brain);
  await mkdir(join(brain, "technology"), { recursive: true });
  await mkdir(join(brain, "product"), { recursive: true });
  await writeFile(join(brain, "technology", "repo-tienda.md"), pagina("repo-tienda", "repo"));
  await writeFile(join(brain, "technology", "svc-api.md"), pagina("svc-api", "svc", ["vive_en: [repo-tienda]", "puntos_de_entrada:", "  arranque: src/app.ts"]));
  await writeFile(join(brain, "product", "feat-pedidos.md"), pagina("feat-pedidos", "feat", ["codigo: [repo-tienda:src]"]));
  if (extractor) {
    await mkdir(join(brain, "extractors", "repo-tienda"), { recursive: true });
    await writeFile(join(brain, "extractors", "repo-tienda", "envuelve.mjs"), extractor);
  }
  const r = await indexar(FX("express"), brain, { repo: "repo-tienda", extractores: { aprobar: true } });
  await escribirIndex(brain, r);
  await compileDir(brain);
  return { brain, r, ctx: await cargarContexto(brain) };
}

describe("envuelve: del índice al MCP", () => {
  it("Go (chi) indexado de punta a punta: la base sintáctica saca las rutas y RequireAdmin envuelve solo el POST del grupo, con su código", async () => {
    const brain = await mkdtemp(join(tmpdir(), "brain-envuelve-go-"));
    dirs.push(brain);
    await mkdir(join(brain, "technology"), { recursive: true });
    await writeFile(join(brain, "technology", "repo-usuarios.md"), pagina("repo-usuarios", "repo"));
    await writeFile(join(brain, "technology", "svc-usuarios.md"), pagina("svc-usuarios", "svc", ["vive_en: [repo-usuarios]", "puntos_de_entrada:", "  arranque: cmd/api/main.go"]));
    const r = await indexar(join(RAIZ, "fixtures/lenguajes/go"), brain, { repo: "repo-usuarios" });
    const eps = r.contratos.flatMap((c) => c.endpoints).map((e) => `${e.metodo} ${e.ruta}: ${(e.envuelve ?? []).map((w) => `${w.nombre}(${w.rol},${w.alcance}) ${w.evidencia} ${w.simbolo ?? "-"}`).join(" → ")}`);
    expect(eps.sort()).toEqual(["GET /users/{id}: ", "POST /users: RequireAdmin(guarda,grupo) repo-usuarios:cmd/api/main.go#L23 repo-usuarios:cmd/api/middleware.go#RequireAdmin"]);
  });


  it("el contrato y el nodo del endpoint guardan la envoltura con su evidencia; recorrido la da aparte de los pasos", async () => {
    const { brain, ctx } = await brainExpress();
    const c = JSON.parse(await readFile(join(brain, "_build/contracts/svc-api.json"), "utf8")) as Contrato;
    expect(c.endpoints.find((e) => e.ruta === "/api/pagos")!.envuelve!.slice(-3)).toEqual([
      { nombre: "requireAuth", rol: "guarda", alcance: "ruta", evidencia: "repo-tienda:src/app.ts#L21", simbolo: "repo-tienda:src/auth.ts#requireAuth" },
      { nombre: "validateBody", rol: "validacion", alcance: "ruta", evidencia: "repo-tienda:src/app.ts#L21", simbolo: "repo-tienda:src/auth.ts#validateBody" },
      { nombre: "asyncHandler", rol: "middleware", alcance: "ruta", evidencia: "repo-tienda:src/app.ts#L21", simbolo: "repo-tienda:src/auth.ts#asyncHandler" },
    ]);
    expect(ctx.nodo.get("svc-api:POST:/api/pagos")!.atributos["envuelve"]).toHaveLength(7);
    const r = recorrido(ctx, { desde: "POST /api/pagos" }) as unknown as { envueltoPor: string[]; pasos: Array<{ simbolo: string }> };
    expect(r.envueltoPor).toEqual([
      "cors (cors, global) @ repo-tienda:src/app.ts#L11",
      "helmet (seguridad, global) @ repo-tienda:src/app.ts#L12",
      "express.json (parseo, global) @ repo-tienda:src/app.ts#L13",
      "(anonymous) (middleware, global) @ repo-tienda:src/app.ts#L14",
      "requireAuth (guarda, ruta) @ repo-tienda:src/app.ts#L21 · code requireAuth @ repo-tienda:src/auth.ts",
      "validateBody (validacion, ruta) @ repo-tienda:src/app.ts#L21 · code validateBody @ repo-tienda:src/auth.ts",
      "asyncHandler (middleware, ruta) @ repo-tienda:src/app.ts#L21 · code asyncHandler @ repo-tienda:src/auth.ts",
    ]);
    expect(JSON.stringify(r.pasos)).not.toMatch(/requireAuth|validateBody/);
  });

  it("trazabilidad: la envoltura va aparte de la cadena (agrupada por cadena igual); desde el middleware, a qué endpoints envuelve", async () => {
    const { ctx } = await brainExpress();
    type T = { cadena: Array<{ id: string }>; aristas: Array<{ hasta: string }>; envueltoPor?: Array<{ endpoints: string[]; cadena: string[] }>; envuelveA?: Array<{ envoltura: string; rol: string; total: number; endpoints: string[] }> };
    const t = trazabilidadDe(ctx, { nodo: "svc-api:POST:/api/pagos" }) as unknown as T;
    expect(t.envueltoPor).toEqual([{ endpoints: ["svc-api:POST:/api/pagos"], cadena: expect.arrayContaining([expect.stringMatching(/^requireAuth \(guarda, ruta\) @ /)]) }]);
    expect(t.aristas.some((a) => /requireAuth/.test(a.hasta))).toBe(false);
    // Desde un servicio: los endpoints con la misma envoltura van juntos.
    const s = trazabilidadDe(ctx, { nodo: "svc-api" }) as unknown as T;
    expect(s.envueltoPor!.map((g) => g.endpoints.length).sort()).toEqual([1, 1, 1, 1]);
    const m = trazabilidadDe(ctx, { nodo: "requireAuth" }) as unknown as T;
    expect(m.envuelveA!.map((w) => `${w.envoltura} ${w.rol} ${w.total}`)).toEqual(["requireAuth guarda 1", "requireAuth guarda 1", "requireAuth guarda 1"]);
  });

  it("impacto y quien_llama sobre un middleware llegan a los endpoints que envuelve y a sus funcionalidades; por nombre, también sin símbolo", async () => {
    const { ctx } = await brainExpress();
    const q = quienLlama(ctx, { simbolo: "requireAuth" }) as unknown as { endpoints: string[]; funcionalidades: string[]; envuelve: Array<{ envoltura: string; ev: string; endpoints: string[] }> };
    expect(q.endpoints).toEqual(["svc-api:GET:/admin/reportes", "svc-api:GET:/api/pedidos", "svc-api:POST:/api/pagos"]);
    expect(q.funcionalidades).toEqual(["feat-pedidos"]);
    expect(q.envuelve.map((w) => w.ev)).toEqual(["repo-tienda:src/app.ts#L18", "repo-tienda:src/app.ts#L21", "repo-tienda:src/pedidos.ts#L8"]);
    const i = impactoDe(ctx, { pieza: "requireAuth" }) as unknown as { endpoints: string[] };
    expect(i.endpoints).toHaveLength(3);
    // `cors` es una librería: no hay símbolo del repo, se llega por el nombre de la envoltura.
    const c = impactoDe(ctx, { pieza: "cors" }) as unknown as { tipo: string; endpoints: string[]; funcionalidades: string[] };
    expect(c.tipo).toBe("envoltura");
    expect(c.endpoints).toEqual(["svc-api:GET:/admin/reportes", "svc-api:GET:/api/pedidos", "svc-api:GET:/api/pedidos/publicos", "svc-api:POST:/api/pagos"]);
    expect(c.funcionalidades).toEqual(["feat-pedidos"]);
  });

  it("coverage cuenta endpoints con envoltura y cuántos envuelve cada pieza", async () => {
    const { ctx } = await brainExpress();
    const c = cobertura(ctx, {}) as unknown as { envoltura: { endpoints: number; conEnvoltura: number; piezas: string[]; sinLector: string[] } };
    expect(c.envoltura).toMatchObject({ endpoints: 5, conEnvoltura: 4, sinLector: [] });
    expect(c.envoltura.piezas[0]).toBe("cors (cors) repo-tienda:src/app.ts#L11: 4 endpoints");
  });

  it("un extractor declara lo que el texto no ve (con prefijo de ruta) y quita lo que leyó de más", async () => {
    const extractor = `console.log(JSON.stringify({
      envuelve: [{ nombre: "limitarPedidos", rol: "limite", archivo: "src/pedidos.ts", linea: 12, ruta: "/api/pedidos*" }],
      quitar: [{ tipo: "envuelve", nombre: "helmet" }],
    }));`;
    const { r, ctx } = await brainExpress(extractor);
    expect(r.extractores[0]!.aceptados).toMatchObject({ envuelve: 1, quitar: 1 });
    const pedidos = recorrido(ctx, { desde: "GET /api/pedidos" }) as unknown as { envueltoPor: string[] };
    expect(pedidos.envueltoPor.map((w) => w.replace(/\) @ .*$/, ")"))).toEqual(["cors (cors, global)", "express.json (parseo, global)", "(anonymous) (middleware, global)", "requireAuth (guarda, grupo)", "limitarPedidos (limite, grupo)"]);
    const pagos = recorrido(ctx, { desde: "POST /api/pagos" }) as unknown as { envueltoPor: string[] };
    expect(pagos.envueltoPor.join()).not.toContain("limitarPedidos");
  });

  it("un lenguaje sin lector es un hueco de fidelidad con tarea hasta que un extractor declara su envoltura", async () => {
    const repo = await mkdtemp(join(tmpdir(), "repo-ex-"));
    dirs.push(repo);
    await mkdir(join(repo, "lib"), { recursive: true });
    await writeFile(join(repo, "lib", "router.ex"), ["defmodule Router do", "  pipeline :api do", "    plug :require_auth", "  end", "  get \"/pedidos\", Pedidos, :index", "end", ""].join("\n"));
    await writeFile(join(repo, "lib", "pedidos.ex"), ["defmodule Pedidos do", "  def index(conn), do: conn", "end", ""].join("\n"));
    const brain = await mkdtemp(join(tmpdir(), "brain-ex-"));
    dirs.push(brain);
    await mkdir(join(brain, "technology"), { recursive: true });
    await writeFile(join(brain, "technology", "repo-ex.md"), pagina("repo-ex", "repo"));
    await writeFile(join(brain, "technology", "svc-ex.md"), pagina("svc-ex", "svc", ["vive_en: [repo-ex]", "puntos_de_entrada:", "  arranque: lib/router.ex"]));
    const extractor = (envuelve: string) => `console.log(JSON.stringify({
      simbolos: [{ archivo: "lib/pedidos.ex", nombre: "Pedidos.index", tipo: "metodo", linea: 2, fin: 2 }],
      endpoints: [{ metodo: "GET", ruta: "/pedidos", archivo: "lib/router.ex", linea: 5, handler: { archivo: "lib/pedidos.ex", simbolo: "Pedidos.index" } }],
      ${envuelve}
    }));`;
    await mkdir(join(brain, "extractors", "repo-ex"), { recursive: true });
    const correr = async (envuelve: string) => {
      await writeFile(join(brain, "extractors", "repo-ex", "x.mjs"), extractor(envuelve));
      await escribirIndex(brain, await indexar(repo, brain, { repo: "repo-ex", extractores: { aprobar: true } }));
      await compileDir(brain);
      return fidelidad(await cargarContexto(brain), { archivo: "lib/pedidos.ex" }) as unknown as { signals: Record<string, { ok: number; total: number }>; tareas: Array<{ signal: string; resuelve: string }> };
    };
    const sin = await correr("");
    expect(sin.signals["envoltura"]).toEqual({ ok: 0, total: 1 });
    expect(sin.tareas.find((t) => t.signal === "envoltura")).toMatchObject({ resuelve: "agente" });
    const con = await correr(`envuelve: [{ nombre: "require_auth", rol: "guarda", archivo: "lib/router.ex", linea: 3 }],`);
    expect(con.signals["envoltura"]).toEqual({ ok: 1, total: 1 });
    expect(con.tareas.some((t) => t.signal === "envoltura")).toBe(false);
  });
});
