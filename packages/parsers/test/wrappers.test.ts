import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { loadContext, coverage, compileDir, fidelity, impactOf, READS_WRAPPER, whoCalls, walk, traceabilityOf, type Contract } from "@flowbrain/core";
import { wrapperEcosystem, repoWrappers, writeIndex, emptyExtraction, index, readRepo, phpParser, wrapperRole, tsParser, type RawEndpoint, type Extraction } from "../src/index.js";

/** One synthetic repo per ecosystem in `fixtures/wrappers/<framework>`, with middleware, guards and validation. */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FX = (l: string) => join(ROOT, "fixtures/wrappers", l);
const page = (id: string, type: string, extra: string[] = []) => ["---", `id: ${id}`, `type: ${type}`, `name: ${id}`, `summary: ${id}.`, ...extra, "---", `# ${id}`].join("\n") + "\n";
/** `METHOD /route: name(role, scope) → …`, sorted. */
const chains = (x: Extraction) => x.endpoints.map((e) => `${e.method} ${e.path}: ${(e.wraps ?? []).map((w) => `${w.name}(${w.role},${w.scope})`).join(" → ")}`).sort();

/** Endpoints as an extractor declares them (languages without a route parser): the route's or the handler's line. */
function withEndpoints(framework: string, eps: Array<[string, string, string, number]>): Extraction {
  const x = emptyExtraction("test");
  x.endpoints = eps.map(([method, path, file, line]): RawEndpoint => ({ package: "", method, path, file, line, request: null, response: null }));
  repoWrappers(readRepo(FX(framework)), x);
  return x;
}

const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

describe("wraps: reading per ecosystem", () => {
  it("Express: global in order, app.use prefix, router.use for later routes, middleware and the route's wrapper", async () => {
    const repo = readRepo(FX("express"));
    const x = await tsParser.extract(repo);
    repoWrappers(repo, x);
    expect(chains(x)).toEqual([
      "GET /admin/reports: cors(cors,global) → helmet(security,global) → express.json(parsing,global) → (anonymous)(middleware,global) → requireAuth(guard,global)",
      "GET /api/orders/public: cors(cors,global) → helmet(security,global) → express.json(parsing,global) → (anonymous)(middleware,global)",
      "GET /api/orders: cors(cors,global) → helmet(security,global) → express.json(parsing,global) → (anonymous)(middleware,global) → requireAuth(guard,group)",
      // Declared before the `app.use` calls: they do not wrap it.
      "GET /health: ",
      "POST /api/payments: cors(cors,global) → helmet(security,global) → express.json(parsing,global) → (anonymous)(middleware,global) → requireAuth(guard,path) → validateBody(validation,path) → asyncHandler(middleware,path)",
    ]);
    // The code of each piece, if it is the repo's; an anonymous one goes to the symbol that contains it (none here: it
    // is module-level).
    const payments = x.endpoints.find((e) => e.path === "/api/payments")!;
    expect(payments.wraps!.filter((w) => w.symbol).map((w) => `${w.name} ${w.symbol}`)).toEqual(["requireAuth src/auth.ts#requireAuth", "validateBody src/auth.ts#validateBody", "asyncHandler src/auth.ts#asyncHandler"]);
    expect(payments.wraps![0]).toMatchObject({ file: "src/app.ts", line: 11 });
  });

  it("tRPC: chained base procedures (also a .use with a named function), .input as validation and the handler's wrapper", () => {
    const x = withEndpoints("trpc", [["GET", "/orders.list", "src/orders.ts", 9], ["POST", "/orders.create", "src/orders.ts", 11], ["POST", "/orders.delete", "src/orders.ts", 13]]);
    expect(chains(x)).toEqual(["GET /orders.list: ", "POST /orders.create: isAuthed(guard,group) → CreateOrder(validation,path) → logged(log,path)", "POST /orders.delete: isAuthed(guard,group) → isAdmin(guard,group) → input(validation,path)"]);
    const create = x.endpoints.find((e) => e.path === "/orders.create")!.wraps!;
    // Written in place: its code is that of the procedure that registers it.
    expect(create[0]).toMatchObject({ file: "src/trpc.ts", line: 8, symbol: "src/trpc.ts#protectedProcedure" });
  });

  it("NestJS: globals (useGlobal*, APP_GUARD), class and method ones, each decorator with its role", async () => {
    const repo = readRepo(FX("nest"));
    const x = await tsParser.extract(repo);
    repoWrappers(repo, x);
    expect(chains(x)).toEqual([
      "GET /orders: RolesGuard(guard,global) → LoggingInterceptor(log,global) → JwtAuthGuard(guard,class) → LoggingInterceptor(log,class)",
      "POST /orders: RolesGuard(guard,global) → LoggingInterceptor(log,global) → JwtAuthGuard(guard,class) → LoggingInterceptor(log,class) → RolesGuard(guard,path) → ValidationPipe(validation,path) → HttpErrorFilter(error_handling,path)",
    ]);
  });

  it("Next.js: middleware.ts with its matcher", async () => {
    const repo = readRepo(FX("next"));
    const x = await tsParser.extract(repo);
    repoWrappers(repo, x);
    expect(chains(x)).toEqual(["GET /api/orders: middleware(guard,global)"]);
  });

  it("Laravel: global and group Kernel, Route::middleware()->group and the route's ->middleware()", async () => {
    const repo = readRepo(FX("laravel"));
    const x = await phpParser.extract(repo);
    repoWrappers(repo, x);
    expect(chains(x)).toEqual([
      "DELETE /api/orders/{id}: TrustProxies(security,global) → HandleCors(cors,global) → SubstituteBindings(middleware,global) → auth:sanctum(guard,path) → can:delete,order(guard,path)",
      "GET /api/health: TrustProxies(security,global) → HandleCors(cors,global) → SubstituteBindings(middleware,global)",
      "GET /api/orders: TrustProxies(security,global) → HandleCors(cors,global) → SubstituteBindings(middleware,global) → auth:sanctum(guard,group) → verified(guard,group)",
      "POST /api/orders: TrustProxies(security,global) → HandleCors(cors,global) → SubstituteBindings(middleware,global) → auth:sanctum(guard,group) → verified(guard,group) → throttle:10,1(limit,path)",
    ]);
  });

  it("Laravel: controller middleware (constructor with only/except, and Laravel 11's HasMiddleware) wraps the actions it serves, with class scope", async () => {
    const repo = readRepo(FX("laravel-controller"));
    const x = await phpParser.extract(repo);
    repoWrappers(repo, x);
    expect(chains(x)).toEqual([
      "GET /api/posts/{id}: auth:sanctum(guard,class) → log(log,class) → (anonymous)(middleware,class) → throttle:60,1(limit,path)",
      "GET /api/posts: auth:sanctum(guard,class)",
      "GET /api/tags: auth(guard,class)",
      "POST /api/posts: auth:sanctum(guard,class) → can:admin(guard,class) → log(log,class)",
      "POST /api/tags: auth(guard,class) → subscribed(middleware,class) → EnsureAdmin(guard,class)",
    ]);
    // The evidence is the registration line in the controller; a function written there goes to the constructor.
    const show = x.endpoints.find((e) => e.path === "/api/posts/{id}")!.wraps!;
    expect(show[0]).toMatchObject({ file: "app/Http/Controllers/PostController.php", line: 9 });
    expect(show[2]).toMatchObject({ line: 13, symbol: "app/Http/Controllers/PostController.php#PostController.__construct" });
    // Declared by an extractor (the route's line, without a handler): the action comes from `[X::class, 'action']`.
    expect(chains(withEndpoints("laravel-controller", [["POST", "/posts", "routes/api.php", 8], ["GET", "/posts", "routes/api.php", 7]]))).toEqual([
      "GET /posts: auth:sanctum(guard,class)",
      "POST /posts: auth:sanctum(guard,class) → can:admin(guard,class) → log(log,class)",
    ]);
  });

  it("Python: FastAPI (add_middleware, @app.middleware, router and route dependencies, Depends), Django (MIDDLEWARE, decorators, DRF) and Flask (before_request)", () => {
    expect(chains(withEndpoints("fastapi", [["GET", "/orders", "app/main.py", 18], ["DELETE", "/orders/{id}", "app/main.py", 22], ["GET", "/health", "app/main.py", 27]]))).toEqual([
      "DELETE /orders/{id}: CORSMiddleware(cors,global) → log_requests(log,global) → verify_api_key(guard,group) → require_admin(guard,path)",
      "GET /health: CORSMiddleware(cors,global) → log_requests(log,global)",
      "GET /orders: CORSMiddleware(cors,global) → log_requests(log,global) → verify_api_key(guard,group) → get_current_user(guard,path)",
    ]);
    // AuthenticationMiddleware attaches request.user and lets everyone through: it is not a guard (audit, phase 0).
    expect(chains(withEndpoints("django", [["GET", "/orders", "app/views.py", 6], ["POST", "/payments", "app/views.py", 14]]))).toEqual([
      "GET /orders: SecurityMiddleware(security,global) → SessionMiddleware(middleware,global) → CsrfViewMiddleware(security,global) → AuthenticationMiddleware(middleware,global) → login_required(guard,path)",
      "POST /payments: SecurityMiddleware(security,global) → SessionMiddleware(middleware,global) → CsrfViewMiddleware(security,global) → AuthenticationMiddleware(middleware,global) → IsAuthenticated(guard,class)",
    ]);
    expect(chains(withEndpoints("flask", [["GET", "/orders", "app/routes.py", 19], ["GET", "/health", "app/routes.py", 25]]))).toEqual([
      "GET /health: open_session(middleware,global)",
      "GET /orders: open_session(middleware,global) → load_user(middleware,group) → login_required(guard,path)",
    ]);
  });

  it("DRF: DEFAULT_PERMISSION_CLASSES is a global guard for DRF views (not Django ones), except those that declare their own; AllowAny is public and default authentication only identifies", () => {
    const V = "app/views.py";
    const G = "SecurityMiddleware(security,global) → AuthenticationMiddleware(middleware,global)";
    const A = "SessionAuthentication(middleware,global) → JWTAuthentication(middleware,global)";
    expect(
      chains(
        withEndpoints("drf", [["GET", "/health", V, 10], ["GET", "/orders", V, 15], ["GET", "/catalog", V, 22], ["POST", "/webhook", V, 30], ["GET", "/reports", V, 35], ["GET", "/profile", V, 42], ["POST", "/registry", V, 48], ["GET", "/audit", V, 53]]),
      ),
    ).toEqual([
      "GET /audit: SecurityMiddleware(security,global) → AuthenticationMiddleware(middleware,global) → SessionAuthentication(middleware,global) → JWTAuthentication(middleware,global) → IsAdminUser(guard,class)",
      "GET /catalog: SecurityMiddleware(security,global) → AuthenticationMiddleware(middleware,global) → SessionAuthentication(middleware,global) → JWTAuthentication(middleware,global)",
      "GET /health: SecurityMiddleware(security,global) → AuthenticationMiddleware(middleware,global)",
      "GET /orders: SecurityMiddleware(security,global) → AuthenticationMiddleware(middleware,global) → SessionAuthentication(middleware,global) → JWTAuthentication(middleware,global) → IsAuthenticated(guard,global)",
      "GET /profile: SecurityMiddleware(security,global) → AuthenticationMiddleware(middleware,global) → SessionAuthentication(middleware,global) → JWTAuthentication(middleware,global) → IsAuthenticated(guard,global)",
      "GET /reports: SecurityMiddleware(security,global) → AuthenticationMiddleware(middleware,global) → SessionAuthentication(middleware,global) → JWTAuthentication(middleware,global) → IsAdminUser(guard,class)",
      "POST /registry: SecurityMiddleware(security,global) → AuthenticationMiddleware(middleware,global) → SessionAuthentication(middleware,global) → JWTAuthentication(middleware,global)",
      "POST /webhook: SecurityMiddleware(security,global) → AuthenticationMiddleware(middleware,global)",
    ]);
  });

  it("Spring: global filters and advice, class and method @PreAuthorize, @Transactional and @Valid", () => {
    const J = "src/main/java/com/shop/OrdersController.java";
    expect(chains(withEndpoints("spring", [["GET", "/orders", J, 13], ["POST", "/orders", J, 18]]))).toEqual([
      "GET /orders: AuditFilter(log,global) → Errors(error_handling,global) → PreAuthorize(guard,class)",
      "POST /orders: AuditFilter(log,global) → Errors(error_handling,global) → PreAuthorize(guard,class) → Transactional(transaction,path) → PreAuthorize(guard,path) → Valid(validation,path)",
    ]);
  });

  // UseAuthentication only identifies the user and UseAuthorization without a default policy requires nothing outside
  // [Authorize]/RequireAuthorization: neither is a guard (audit, phase 0).
  it("ASP.NET: app.Use… (without infrastructure ones), MapGroup with RequireAuthorization, route filters and attributes ([AllowAnonymous] removes the class's guard)", () => {
    expect(
      chains(withEndpoints("aspnet", [["GET", "/api/orders", "src/Program.cs", 11], ["POST", "/payments", "src/Program.cs", 12], ["GET", "/reports", "src/ReportsController.cs", 9], ["POST", "/reports", "src/ReportsController.cs", 13]])),
    ).toEqual([
      "GET /api/orders: Cors(cors,global) → Authentication(middleware,global) → Authorization(middleware,global) → AuditMiddleware(log,global) → RequireAuthorization(guard,group)",
      "GET /reports: Cors(cors,global) → Authentication(middleware,global) → Authorization(middleware,global) → AuditMiddleware(log,global)",
      "POST /payments: Cors(cors,global) → Authentication(middleware,global) → Authorization(middleware,global) → AuditMiddleware(log,global) → ValidatePayment(validation,path) → RequireRateLimiting(limit,path)",
      "POST /reports: Cors(cors,global) → Authentication(middleware,global) → Authorization(middleware,global) → AuditMiddleware(log,global) → Authorize(guard,class) → AuditFilter(log,path)",
    ]);
  });

  it("Go (gin): gin.Default, root router r.Use, group with middleware and .Use, route middleware", () => {
    expect(chains(withEndpoints("gin", [["GET", "/health", "internal/routes.go", 8], ["GET", "/api/orders", "internal/routes.go", 11], ["POST", "/api/orders", "internal/routes.go", 12]]))).toEqual([
      "GET /api/orders: gin.Logger(log,global) → gin.Recovery(error_handling,global) → CORS(cors,global) → RequireAuth(guard,group) → RateLimit(limit,group)",
      // Declared before the group, but after r.Use: the global one wraps it.
      "GET /health: gin.Logger(log,global) → gin.Recovery(error_handling,global) → CORS(cors,global)",
      "POST /api/orders: gin.Logger(log,global) → gin.Recovery(error_handling,global) → CORS(cors,global) → RequireAuth(guard,group) → RateLimit(limit,group) → ValidateOrder(validation,path)",
    ]);
  });

  it("Go (chi): an r.Use inside a Group/Route function applies only to the routes of that body (and nested ones), not to what follows in the file; r.With(…).Group(…) too", () => {
    const M = "main.go";
    expect(
      chains(withEndpoints("chi", [["GET", "/users/{id}", M, 13], ["POST", "/users", M, 16], ["PUT", "/users/{id}/roles", M, 18], ["DELETE", "/users/{id}", M, 21], ["GET", "/search", M, 24], ["GET", "/public", M, 26]])),
    ).toEqual([
      "DELETE /users/{id}: Logger(log,global)",
      // Declared in the Route's body, before the Group: RequireAdmin does not wrap it.
      "GET /public: Logger(log,global)",
      "GET /search: Logger(log,global) → RateLimit(limit,group)",
      "GET /users/{id}: Logger(log,global)",
      "POST /users: Logger(log,global) → RequireAdmin(guard,group)",
      // A Route nested inside the Group inherits its middleware.
      "PUT /users/{id}/roles: Logger(log,global) → RequireAdmin(guard,group)",
    ]);
  });

  it("Go (echo, gin): a group's middleware by variable does not leak to other routes of the router or to another function with the same variable", () => {
    expect(chains(withEndpoints("echo", [["GET", "/admin/stats", "routes.go", 10], ["GET", "/public", "routes.go", 11], ["GET", "/v2/items", "routes.go", 18]]))).toEqual([
      "GET /admin/stats: middleware.Logger(log,global) → RequireAdmin(guard,group) → AuditLog(log,group)",
      "GET /public: middleware.Logger(log,global) → CacheControl(cache,path)",
      "GET /v2/items: middleware.Logger(log,global)",
    ]);
    expect(chains(withEndpoints("gin-groups", [["GET", "/admin/panel", "routes.go", 10], ["GET", "/public", "routes.go", 12]]))).toEqual(["GET /admin/panel: Auth(guard,group)", "GET /public: "]);
  });

  it("Rails: inherited before_action, only/except per action, skip_before_action and config.middleware", () => {
    expect(chains(withEndpoints("rails", [["GET", "/orders", "config/routes.rb", 2], ["GET", "/orders/{id}", "config/routes.rb", 2], ["POST", "/orders", "config/routes.rb", 2], ["GET", "/health", "config/routes.rb", 3]]))).toEqual([
      "GET /health: Attack(middleware,global)",
      "GET /orders/{id}: Attack(middleware,global) → authenticate_user!(guard,class) → set_order(middleware,class) → con_audit(log,class)",
      "GET /orders: Attack(middleware,global)",
      "POST /orders: Attack(middleware,global) → authenticate_user!(guard,class) → con_audit(log,class)",
    ]);
  });

  it("roles by name, generic; core and parsers agree on which languages are read", () => {
    expect(["isAuthed", "JwtAuthGuard", "login_required", "can:edit,post", "helmet", "rateLimiter", "ValidationPipe", "pinoHttp", "errorHandler", "bodyParser.json", "executeService"].map((n) => wrapperRole(n))).toEqual([
      "guard",
      "guard",
      "guard",
      "guard",
      "security",
      "limit",
      "validation",
      "log",
      "error_handling",
      "parsing",
      "middleware",
    ]);
    for (const f of ["a.ts", "a.tsx", "a.js", "a.mjs", "a.php", "a.py", "a.java", "a.kt", "a.cs", "a.go", "a.rb"]) {
      expect(READS_WRAPPER.test(f)).toBe(true);
      expect(wrapperEcosystem(f)).not.toBeNull();
    }
    for (const f of ["a.ex", "a.rs", "a.scala"]) {
      expect(READS_WRAPPER.test(f)).toBe(false);
      expect(wrapperEcosystem(f)).toBeNull();
    }
  });
});

/** Indexes the Express fixture against a brain with `svc-api` and a feature, and compiles. */
async function brainExpress(extractor?: string) {
  const brain = await mkdtemp(join(tmpdir(), "brain-envuelve-"));
  dirs.push(brain);
  await mkdir(join(brain, "technology"), { recursive: true });
  await mkdir(join(brain, "product"), { recursive: true });
  await writeFile(join(brain, "technology", "repo-shop.md"), page("repo-shop", "repo"));
  await writeFile(join(brain, "technology", "svc-api.md"), page("svc-api", "svc", ["lives_in: [repo-shop]", "entry_points:", "  startup: src/app.ts"]));
  await writeFile(join(brain, "product", "feat-orders.md"), page("feat-orders", "feat", ["code: [repo-shop:src]"]));
  if (extractor) {
    await mkdir(join(brain, "extractors", "repo-shop"), { recursive: true });
    await writeFile(join(brain, "extractors", "repo-shop", "envuelve.mjs"), extractor);
  }
  const r = await index(FX("express"), brain, { repo: "repo-shop", extractors: { approve: true } });
  await writeIndex(brain, r);
  await compileDir(brain);
  return { brain, r, ctx: await loadContext(brain) };
}

describe("wraps: from the index to the MCP", () => {
  it("Go (chi) indexed end to end: the syntactic base yields the routes and RequireAdmin wraps only the group's POST, with its code", async () => {
    const brain = await mkdtemp(join(tmpdir(), "brain-envuelve-go-"));
    dirs.push(brain);
    await mkdir(join(brain, "technology"), { recursive: true });
    await writeFile(join(brain, "technology", "repo-users.md"), page("repo-users", "repo"));
    await writeFile(join(brain, "technology", "svc-users.md"), page("svc-users", "svc", ["lives_in: [repo-users]", "entry_points:", "  startup: cmd/api/main.go"]));
    const r = await index(join(ROOT, "fixtures/languages/go"), brain, { repo: "repo-users" });
    const eps = r.contracts.flatMap((c) => c.endpoints).map((e) => `${e.method} ${e.path}: ${(e.wraps ?? []).map((w) => `${w.name}(${w.role},${w.scope}) ${w.evidence} ${w.symbol ?? "-"}`).join(" → ")}`);
    expect(eps.sort()).toEqual(["GET /users/{id}: ", "POST /users: RequireAdmin(guard,group) repo-users:cmd/api/main.go#L23 repo-users:cmd/api/middleware.go#RequireAdmin"]);
  });


  it("the contract and the endpoint node store the wrapper with its evidence; the walk gives it apart from the steps", async () => {
    const { brain, ctx } = await brainExpress();
    const c = JSON.parse(await readFile(join(brain, "_build/contracts/svc-api.json"), "utf8")) as Contract;
    expect(c.endpoints.find((e) => e.path === "/api/payments")!.wraps!.slice(-3)).toEqual([
      { name: "requireAuth", role: "guard", scope: "path", evidence: "repo-shop:src/app.ts#L21", symbol: "repo-shop:src/auth.ts#requireAuth" },
      { name: "validateBody", role: "validation", scope: "path", evidence: "repo-shop:src/app.ts#L21", symbol: "repo-shop:src/auth.ts#validateBody" },
      { name: "asyncHandler", role: "middleware", scope: "path", evidence: "repo-shop:src/app.ts#L21", symbol: "repo-shop:src/auth.ts#asyncHandler" },
    ]);
    expect(ctx.node.get("svc-api:POST:/api/payments")!.attributes["wraps"]).toHaveLength(7);
    const r = walk(ctx, { from: "POST /api/payments" }) as unknown as { wrappedBy: string[]; steps: Array<{ symbol: string }> };
    expect(r.wrappedBy).toEqual([
      "cors (cors, global) @ repo-shop:src/app.ts#L11",
      "helmet (security, global) @ repo-shop:src/app.ts#L12",
      "express.json (parsing, global) @ repo-shop:src/app.ts#L13",
      "(anonymous) (middleware, global) @ repo-shop:src/app.ts#L14",
      "requireAuth (guard, path) @ repo-shop:src/app.ts#L21 · code requireAuth @ repo-shop:src/auth.ts",
      "validateBody (validation, path) @ repo-shop:src/app.ts#L21 · code validateBody @ repo-shop:src/auth.ts",
      "asyncHandler (middleware, path) @ repo-shop:src/app.ts#L21 · code asyncHandler @ repo-shop:src/auth.ts",
    ]);
    expect(JSON.stringify(r.steps)).not.toMatch(/requireAuth|validateBody/);
  });

  it("traceability: the wrapper goes apart from the chain (grouped by chain all the same); from the middleware, which endpoints it wraps", async () => {
    const { ctx } = await brainExpress();
    type T = { chain: Array<{ id: string }>; edges: Array<{ to: string }>; wrappedBy?: Array<{ endpoints: string[]; chain: string[] }>; wrapsTarget?: Array<{ wrapper: string; role: string; total: number; endpoints: string[] }> };
    const t = traceabilityOf(ctx, { node: "svc-api:POST:/api/payments" }) as unknown as T;
    expect(t.wrappedBy).toEqual([{ endpoints: ["svc-api:POST:/api/payments"], chain: expect.arrayContaining([expect.stringMatching(/^requireAuth \(guard, path\) @ /)]) }]);
    expect(t.edges.some((a) => /requireAuth/.test(a.to))).toBe(false);
    // From a service: endpoints with the same wrapper go together.
    const s = traceabilityOf(ctx, { node: "svc-api" }) as unknown as T;
    expect(s.wrappedBy!.map((g) => g.endpoints.length).sort()).toEqual([1, 1, 1, 1]);
    const m = traceabilityOf(ctx, { node: "requireAuth" }) as unknown as T;
    expect(m.wrapsTarget!.map((w) => `${w.wrapper} ${w.role} ${w.total}`)).toEqual(["requireAuth guard 1", "requireAuth guard 1", "requireAuth guard 1"]);
  });

  it("impact and who_calls on a middleware reach the endpoints it wraps and their features; by name, also without a symbol", async () => {
    const { ctx } = await brainExpress();
    const q = whoCalls(ctx, { symbol: "requireAuth" }) as unknown as { endpoints: string[]; features: string[]; wraps: Array<{ wrapper: string; ev: string; endpoints: string[] }> };
    expect(q.endpoints).toEqual(["svc-api:GET:/admin/reports", "svc-api:GET:/api/orders", "svc-api:POST:/api/payments"]);
    expect(q.features).toEqual(["feat-orders"]);
    expect(q.wraps.map((w) => w.ev)).toEqual(["repo-shop:src/app.ts#L18", "repo-shop:src/app.ts#L21", "repo-shop:src/orders.ts#L8"]);
    const i = impactOf(ctx, { piece: "requireAuth" }) as unknown as { endpoints: string[] };
    expect(i.endpoints).toHaveLength(3);
    // `cors` is a library: there is no repo symbol, it is reached by the wrapper's name.
    const c = impactOf(ctx, { piece: "cors" }) as unknown as { type: string; endpoints: string[]; features: string[] };
    expect(c.type).toBe("wrapper");
    expect(c.endpoints).toEqual(["svc-api:GET:/admin/reports", "svc-api:GET:/api/orders", "svc-api:GET:/api/orders/public", "svc-api:POST:/api/payments"]);
    expect(c.features).toEqual(["feat-orders"]);
  });

  it("coverage counts endpoints with a wrapper and how many each piece wraps", async () => {
    const { ctx } = await brainExpress();
    const c = coverage(ctx, {}) as unknown as { wrapper: { endpoints: number; withWrapper: number; pieces: string[]; noReader: string[] } };
    expect(c.wrapper).toMatchObject({ endpoints: 5, withWrapper: 4, noReader: [] });
    expect(c.wrapper.pieces[0]).toBe("cors (cors) repo-shop:src/app.ts#L11: 4 endpoints");
  });

  it("an extractor declares what the text does not see (with a route prefix) and removes what it over-read", async () => {
    const extractor = `console.log(JSON.stringify({
      wraps: [{ name: "limitarOrders", role: "limit", file: "src/orders.ts", line: 12, path: "/api/orders*" }],
      remove: [{ type: "wraps", name: "helmet" }],
    }));`;
    const { r, ctx } = await brainExpress(extractor);
    expect(r.extractors[0]!.accepted).toMatchObject({ wraps: 1, remove: 1 });
    const orders = walk(ctx, { from: "GET /api/orders" }) as unknown as { wrappedBy: string[] };
    expect(orders.wrappedBy.map((w) => w.replace(/\) @ .*$/, ")"))).toEqual(["cors (cors, global)", "express.json (parsing, global)", "(anonymous) (middleware, global)", "requireAuth (guard, group)", "limitarOrders (limit, group)"]);
    const payments = walk(ctx, { from: "POST /api/payments" }) as unknown as { wrappedBy: string[] };
    expect(payments.wrappedBy.join()).not.toContain("limitarOrders");
  });

  it("a language without a reader is a fidelity gap with a task until an extractor declares its wrapper", async () => {
    const repo = await mkdtemp(join(tmpdir(), "repo-ex-"));
    dirs.push(repo);
    await mkdir(join(repo, "lib"), { recursive: true });
    await writeFile(join(repo, "lib", "router.ex"), ["defmodule Router do", "  pipeline :api do", "    plug :require_auth", "  end", "  get \"/orders\", Orders, :index", "end", ""].join("\n"));
    await writeFile(join(repo, "lib", "orders.ex"), ["defmodule Orders do", "  def index(conn), do: conn", "end", ""].join("\n"));
    const brain = await mkdtemp(join(tmpdir(), "brain-ex-"));
    dirs.push(brain);
    await mkdir(join(brain, "technology"), { recursive: true });
    await writeFile(join(brain, "technology", "repo-ex.md"), page("repo-ex", "repo"));
    await writeFile(join(brain, "technology", "svc-ex.md"), page("svc-ex", "svc", ["lives_in: [repo-ex]", "entry_points:", "  startup: lib/router.ex"]));
    const extractor = (wraps: string) => `console.log(JSON.stringify({
      symbols: [{ file: "lib/orders.ex", name: "Orders.index", type: "method", line: 2, end: 2 }],
      endpoints: [{ method: "GET", path: "/orders", file: "lib/router.ex", line: 5, handler: { file: "lib/orders.ex", symbol: "Orders.index" } }],
      ${wraps}
    }));`;
    await mkdir(join(brain, "extractors", "repo-ex"), { recursive: true });
    const run = async (wraps: string) => {
      await writeFile(join(brain, "extractors", "repo-ex", "x.mjs"), extractor(wraps));
      await writeIndex(brain, await index(repo, brain, { repo: "repo-ex", extractors: { approve: true } }));
      await compileDir(brain);
      return fidelity(await loadContext(brain), { file: "lib/orders.ex" }) as unknown as { signals: Record<string, { ok: number; total: number }>; tasks: Array<{ signal: string; resolves: string }> };
    };
    const without = await run("");
    expect(without.signals["wrapper"]).toEqual({ ok: 0, total: 1 });
    expect(without.tasks.find((t) => t.signal === "wrapper")).toMatchObject({ resolves: "agent" });
    const withValue = await run(`wraps: [{ name: "require_auth", role: "guard", file: "lib/router.ex", line: 3 }],`);
    expect(withValue.signals["wrapper"]).toEqual({ ok: 1, total: 1 });
    expect(withValue.tasks.some((t) => t.signal === "wrapper")).toBe(false);
  });
});
