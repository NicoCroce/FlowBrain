import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { loadContext, compileDir, walk, type Context } from "@flowbrain/core";
import { writeIndex, index, readRepo, tsParser, type Extraction } from "../src/index.js";

/**
 * Audit phase 1 (dec. 270 to 279): accuracy of the TS/JS parser. A minimal fixture per item in
 * `fixtures/phase1/<case>`.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FX = (c: string) => join(ROOT, "fixtures/phase1", c);
const extract = (c: string) => tsParser.extract(readRepo(FX(c))) as Extraction;
/** `from -> file#symbol` of all the file's invocations. */
const invokes = (x: Extraction, file: string) => (x.files.find((a) => a.path === file)?.invokes ?? []).map((i) => `${i.from} -> ${i.file}#${i.symbol}`);
const endpoints = (x: Extraction) => x.endpoints.map((e) => `${e.method} ${e.path} ${e.file}:${e.line}`).sort();

const page = (id: string, type: string, extra: string[] = []) => ["---", `id: ${id}`, `type: ${type}`, `name: ${id}`, `summary: ${id}.`, ...extra, "---", `# ${id}`].join("\n") + "\n";
const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

/** Indexes the fixture in a brain with a service and those tables, and compiles it. */
async function mount(c: string, tables: string[] = [], startup?: string): Promise<{ ctx: Context; r: Awaited<ReturnType<typeof index>> }> {
  const brain = await mkdtemp(join(tmpdir(), `brain-fase1-${c}-`));
  dirs.push(brain);
  const repo = `repo-${c}`;
  await mkdir(join(brain, "technology"), { recursive: true });
  await writeFile(join(brain, "technology", `${repo}.md`), page(repo, "repo"));
  await writeFile(join(brain, "technology", "svc-api.md"), page("svc-api", "svc", [`lives_in: [${repo}]`, ...(startup ? ["entry_points:", `  startup: ${startup}`] : [])]));
  for (const t of tables) await writeFile(join(brain, "technology", `table-${t}.md`), page(`table-${t}`, "table"));
  const r = await index(FX(c), brain);
  await writeIndex(brain, r);
  await compileDir(brain);
  return { ctx: await loadContext(brain), r };
}
type Rec = { handler: string | null; steps: Array<{ symbol: string; touches?: string[] }>; notices: string[] };
const rec = (ctx: Context, fromCommit: string) => walk(ctx, { from: fromCommit, budget_tokens: null }) as unknown as Rec;

describe("item 3 · monorepo: workspace imports and tsconfig paths from above (fixtures/phase1/monorepo)", () => {
  const x = extract("monorepo");
  const inv = invokes(x, "apps/api/src/users/users.controller.ts");

  it("a workspace package (`@acme/shared`, with `main` in dist/) goes to its source", () => {
    expect(inv).toContain("UsersController.ver -> packages/shared/src/index.ts#helperShared");
  });
  it("a package subpath (`@acme/shared/fechas`) too", () => {
    expect(inv).toContain("UsersController.ver -> packages/shared/src/dates.ts#hoy");
  });
  it("a `paths` alias declared only in the root tsconfig reaches the package that has no tsconfig", () => {
    expect(inv).toContain("UsersController.ver -> apps/api/src/users/users.service.ts#UsersService.find");
    expect(x.files.find((a) => a.path === "apps/api/src/users/users.controller.ts")?.imports).toEqual(
      expect.arrayContaining(["apps/api/src/users/users.service.ts", "packages/shared/src/dates.ts", "packages/shared/src/index.ts"]),
    );
  });
});

describe("item 4 · minimal Promise, Array and Map types (fixtures/phase1/nolib)", () => {
  const inv = invokes(extract("nolib"), "src/uses.ts");
  it.each([
    ["withAwait", "User.save"],
    ["withMap", "User.audit"],
    ["withPromiseAll", "User.save"],
    ["withThen", "User.audit"],
    ["withForOf", "User.save"],
    ["withMapGet", "User.audit"],
  ])("%s llega a %s", (fromCommit, toward) => {
    expect(inv).toContain(`Use.${fromCommit} -> src/models.ts#${toward}`);
  });
});

describe("items 1, 2 and 6 · servers: inline handlers, mount prefixes and CommonJS (fixtures/phase1/servers)", async () => {
  const x = extract("servers");
  it("each route carries the prefix of each chained mount (Express, Fastify, Koa, Hono), and the route is evaluated (constants, `.route().get().post()`)", () => {
    expect(x.endpoints.map((e) => `${e.method} ${e.path}`).sort()).toEqual([
      "GET /admin/reports/daily",
      "GET /api/health",
      "GET /api/users/{id}",
      "GET /api/users/{id}/orders",
      "GET /b/x",
      "GET /hono/books",
      "GET /internal/ping",
      "GET /koa/things",
      "GET /legacy/items",
      "GET /unmounted",
      "GET /v2/items",
      "GET /v2/items/{id}",
      "HEAD /v2/items/{id}",
      "POST /api/users",
      "POST /api/users/{id}/orders",
      "POST /legacy/remote",
    ]);
  });
  it("a router nobody mounts stays as a read gap of its file, not as a certain route without a notice", () => {
    expect(x.files.find((a) => a.path === "src/express/loose.ts")?.readIssues?.map((l) => `${l.type} L${l.line}`)).toEqual(["prefix L4"]);
  });
  it("the handler written in place is a symbol with what its body calls", () => {
    expect(invokes(x, "src/express/users.ts")).toEqual(expect.arrayContaining(["GET /:id -> src/service.ts#Service.ver", "POST / -> src/service.ts#Service.create"]));
    expect(invokes(x, "src/koa/server.ts")).toContain("GET /things -> src/service.ts#Service.items");
    expect(invokes(x, "src/hono/app.ts")).toContain("GET /books -> src/service.ts#Service.items");
  });
  it("CommonJS: express and axios `require`, `exports.x = function` and `module.exports.x` are symbols", () => {
    expect(invokes(x, "src/cjs/legacy.js")).toEqual(["GET /legacy/items -> src/cjs/svc.js#list", "POST /legacy/remote -> src/cjs/svc.js#remote"]);
    expect(invokes(x, "src/cjs/svc.js")).toEqual(["list -> src/cjs/svc.js#other"]);
    expect(x.calls.map((l) => `${l.file}:${l.line} ${l.method} ${l.url.path}`)).toEqual(["src/cjs/svc.js:6 GET /external/v1/things"]);
    expect(x.files.find((a) => a.path === "src/cjs/legacy.js")?.imports).toEqual(["src/cjs/svc.js"]);
  });
  it("end to end: the walk of the endpoint with an inline handler reaches the table", async () => {
    const { ctx } = await mount("servers", ["user", "order", "item"]);
    const r = rec(ctx, "GET /api/users/{id}");
    expect(r.handler).toBe("GET /:id @ repo-servers:src/express/users.ts#L8");
    expect(r.steps.flatMap((p) => p.touches ?? [])).toContain("reads_from table-user");
    const o = rec(ctx, "POST /api/users/{id}/orders");
    expect(o.steps.flatMap((p) => p.touches ?? [])).toContain("writes_to table-order");
  });
});

describe("item 2 · NestJS: global prefix with exclusions, URI version, RouterModule, constants, arrays and @All (fixtures/phase1/nest)", () => {
  it("each endpoint with the route Nest builds", () => {
    expect(extract("nest").endpoints.map((e) => `${e.method} ${e.path}`).sort()).toEqual([
      "DELETE /api/v1/orders/all",
      "GET /api/neutral",
      "GET /api/v1/admin/reports/daily",
      "GET /api/v1/admin/users",
      "GET /api/v1/orders/a",
      "GET /api/v1/orders/all",
      "GET /api/v1/orders/b",
      "GET /api/v1/orders/{id}",
      "GET /api/v3/orders/{id}",
      "GET /v1/health",
      "PATCH /api/v1/orders/all",
      "POST /api/v1/orders/all",
      "POST /api/v2/orders",
      "PUT /api/v1/orders/all",
    ]);
  });
});

describe("item 5 · overridden methods and interface injected into a field (fixtures/phase1/inheritance)", async () => {
  const x = extract("inheritance");
  const inv = (a: string) => (x.files.find((f) => f.path === a)?.invokes ?? []).map((i) => `${i.from} -> ${i.symbol}${i.dispatch ? ` [dispatch ${i.dispatch.by}]` : ""}`);
  it("a field typed with the base, when a subclass overrides the method, is an unresolved dispatch (not the base as certain)", () => {
    expect(inv("src/orders.service.ts").filter((l) => l.startsWith("OrdersService.saveVirtual"))).toEqual([
      "OrdersService.saveVirtual -> BaseRepository.save [dispatch ?]",
      "OrdersService.saveVirtual -> OrdersRepository.save [dispatch ?]",
    ]);
  });
  it("what is constructed (`new OrdersRepository()` even if the variable is of the base) goes to the override", () => {
    expect(inv("src/orders.service.ts")).toContain("OrdersService.saveNew -> OrdersRepository.save");
    expect(inv("src/orders.service.ts")).not.toContain("OrdersService.saveNew -> BaseRepository.save");
  });
  it("interface in a field: with two implementations, dispatch with a notice; with a token bound by `useFactory`, the one it builds", () => {
    expect(inv("src/payments.ts")).toEqual([
      "PaymentsConToken.pay -> StripeGateway.charge",
      "PaymentsService.pay -> MpGateway.charge [dispatch ?]",
      "PaymentsService.pay -> StripeGateway.charge [dispatch ?]",
    ]);
  });
  it("a single production implementation (the test one does not count) resolves to that one", () => {
    expect(inv("src/notify.ts")).toEqual(["Notices.send -> EmailNotifier.notify"]);
  });
  it("end to end: the unresolved dispatch leaves a notice and does not mark the base's table as certain", async () => {
    const { ctx } = await mount("inheritance", ["user", "order", "payment", "mail"]);
    const r = rec(ctx, "OrdersService.saveVirtual");
    expect(r.steps.flatMap((p) => p.touches ?? [])).not.toContain("writes_to table-user");
    expect(r.steps.some((p) => (p as { notice?: string }).notice)).toBe(true);
  });
});

describe("item 7 · data accesses with table and columns: TypeORM, Sequelize, Mongoose, MongoDB driver, Drizzle, Knex, raw SQL and Kysely (fixtures/phase1/data)", async () => {
  const x = extract("data");
  it("each access with its verb and the columns the code names", () => {
    expect(x.tables.map((t) => `${t.file}:${t.line} ${t.verb} ${t.model} ${(t.columns ?? []).join(",")}`)).toEqual([
      "src/drizzle.ts:8 reads_from clients id,name",
      "src/drizzle.ts:11 writes_to clients name",
      "src/knex.ts:6 reads_from invoices client,total",
      "src/knex.ts:9 writes_to invoices status",
      "src/kysely.ts:6 reads_from orders id,status,total",
      "src/kysely.ts:9 writes_to orders id,status",
      "src/mongo.ts:7 writes_to log date,event",
      "src/mongo.ts:11 reads_from log event",
      "src/mongoose.ts:7 reads_from Note title",
      "src/mongoose.ts:10 writes_to Note read",
      "src/raw.ts:6 reads_from stock count,deposit,product",
      "src/raw.ts:9 writes_to stock count",
      "src/raw.ts:12 writes_to movements count,product",
      "src/sequelize.ts:8 reads_from Product name,price",
      "src/sequelize.ts:11 writes_to Product name,price",
      "src/typeorm.ts:16 reads_from User email,id",
      "src/typeorm.ts:19 writes_to User email",
      "src/typeorm.ts:22 writes_to User email,id",
    ]);
  });
  it("end to end: each model reaches the page of its physical table", async () => {
    const { r } = await mount("data", ["log", "users", "products", "notes", "clients", "invoices", "stock", "movements", "orders"]);
    const tables = [...new Set(r.edges.filter((a) => a.verb === "reads_from" || a.verb === "writes_to").map((a) => a.to))].sort();
    expect(tables).toEqual(["table-clients", "table-invoices", "table-log", "table-movements", "table-notes", "table-orders", "table-products", "table-stock", "table-users"]);
    expect(r.edges.filter((a) => a.verb === "reads_from" || a.verb === "writes_to").every((a) => a.columns?.length)).toBe(true);
  });
});

describe("a row in hand writes itself, and a tag may choose its component (dec. 334, fixtures/phase1/instances)", () => {
  const x = extract("instances");
  it("`order.update()`, `save()`, `destroy()`… of a row that came from its model is a write to its table", () => {
    const of = (file: string) => x.tables.filter((t) => t.file === file).map((t) => `${t.line} ${t.verb} ${t.model} ${(t.columns ?? []).join(",")}`.trim());
    expect(of("src/sequelize.ts")).toEqual([
      "7 reads_from Order",
      "9 writes_to Order status",
      "14 writes_to Order",
      "17 reads_from Order status",
      "17 writes_to Order",
      "20 writes_to Order views",
      "23 writes_to Order code",
      "24 writes_to Order",
    ]);
    expect(of("src/mongoose.ts")).toEqual(["6 reads_from Note", "8 writes_to Note"]);
  });
  it("`const View = mobile ? Cards : Table` then `<View />` draws both", () => {
    expect(invokes(x, "src/List.tsx").sort()).toEqual(["List -> src/Cards.tsx#Cards", "List -> src/Empty.tsx#Empty", "List -> src/Table.tsx#Table"]);
  });
});

describe("item 8 · framework entries: queues, workers, events, sockets, subscribers and commands (fixtures/phase1/entrypoints)", async () => {
  it("each one is a QUEUE, EVENT or COMMAND endpoint", () => {
    expect(endpoints(extract("entrypoints"))).toEqual([
      "COMMAND /clean src/nest.ts:33",
      "COMMAND /import src/workers.ts:19",
      "EVENT /User/afterInsert src/nest.ts:45",
      "EVENT /order.created src/nest.ts:18",
      "EVENT /ws/message src/nest.ts:26",
      "QUEUE /audit src/workers.ts:7",
      "QUEUE /emails/bienvenida src/nest.ts:11",
      "QUEUE /images/thumbnail src/workers.ts:12",
      "QUEUE /payments src/workers.ts:16",
    ]);
  });
  it("it starts a walk like an HTTP endpoint, also with the handler written in place", async () => {
    const { ctx } = await mount("entrypoints");
    for (const e of ["QUEUE /audit", "QUEUE /payments", "COMMAND /import", "EVENT /order.created", "COMMAND /clean"]) {
      expect(rec(ctx, e).steps.map((p) => p.symbol), e).toContain("Service.audit");
    }
  });
});

describe("item 9 · per-file reading gaps: broken syntax and unresolved repo imports (fixtures/phase1/reading)", async () => {
  const x = extract("reading");
  const lect = (a: string) => (x.files.find((f) => f.path === a)?.readIssues ?? []).map((l) => `${l.type} L${l.line}`);
  it("a syntax error stays on the file, with its line", () => {
    expect(lect("src/broken.ts")[0]).toMatch(/^syntax L[45]$/);
  });
  it("a relative import or one from a tsconfig alias that does not resolve is a gap; an outside library or a resource (styles, images) is not", () => {
    expect(lect("src/uses.ts")).toEqual(["import L2", "import L3"]);
  });
  it("an import that leaves the repo (a tsconfig alias to the neighboring package, a ../ that goes past the root) is not a gap; one that points inside and is missing is (dec. 313)", () => {
    const y = tsParser.extract(readRepo(join(ROOT, "fixtures/phase5/outside-repo/web"))) as Extraction;
    const l = (a: string) => (y.files.find((f) => f.path === a)?.readIssues ?? []).map((h) => `${h.type} L${h.line}: ${h.detail}`);
    expect(l("src/client.ts")).toEqual(["import L3: import of the repo that does not resolve: `@/missing`"]);
    expect(l("eslint.config.js")).toEqual([]);
    expect(y.files.find((f) => f.path === "src/client.ts")?.imports).toEqual(["src/help.ts"]);
  });
  it("reaches `coverage` (notices and detail) and the file's fidelity", async () => {
    const { ctx } = await mount("reading");
    const { coverage, fidelity } = await import("@flowbrain/core");
    const c = coverage(ctx, {}) as { readIssues?: Record<string, string[]>; notices: string[] };
    expect(c.readIssues?.["import"]).toEqual(["repo-reading:src/uses.ts#L2: import of the repo that does not resolve: `./missing`", "repo-reading:src/uses.ts#L3: import of the repo that does not resolve: `@/moved/other`"]);
    expect(c.readIssues?.["syntax"]?.length).toBeGreaterThan(0);
    expect(c.notices.some((a) => a.includes("imports of the repo that do not resolve"))).toBe(true);
    const f = fidelity(ctx, { file: "src/uses.ts" }) as { signals: Record<string, { ok: number; total: number }>; gaps: string[] };
    expect(f.signals["readIssues"]).toEqual({ ok: 1, total: 3 });
    expect(f.gaps.some((t) => t.includes("./missing"))).toBe(true);
  });
});

describe("item 10 · guards: express-jwt's `.unless()` and `currentUser` by what its code does (fixtures/phase1/guards)", async () => {
  const { repoWrappers } = await import("../src/index.js");
  const repo = readRepo(FX("guards"));
  const x = tsParser.extract(repo) as Extraction;
  repoWrappers(repo, x);
  const str = Object.fromEntries(x.endpoints.map((e) => [`${e.method} ${e.path}`, (e.wraps ?? []).map((w) => `${w.name}(${w.role})`).join(" → ")]));
  it("the routes `.unless({ path })` leaves out (text, regular expression, url with methods) do not carry that guard", () => {
    expect(str["POST /login"]).toBe("currentUser(middleware)");
    expect(str["GET /public/prices"]).toBe("currentUser(middleware)");
    expect(str["GET /health"]).toBe("currentUser(middleware)");
    expect(str["POST /health"]).toBe("currentUser(middleware) → expressjwt(guard)");
  });
  it("a `currentUser` that only attaches is middleware; one that answers 401 is a guard", () => {
    expect(str["GET /profile"]).toBe("currentUser(middleware) → expressjwt(guard) → requireCurrentUser(guard)");
  });
});
