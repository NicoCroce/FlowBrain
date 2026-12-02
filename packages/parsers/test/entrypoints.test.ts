import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadContext, lightBrain, compileDir, contractOf, crossingsFrom, drift, walk, type Context } from "@flowbrain/core";
import { writeIndex, index } from "../src/index.js";

/**
 * Non-HTTP entries (decision 197): scheduled jobs (`CRON`) and gRPC rpcs (`GRPC`), endpoints served by the method that
 * runs them. One fixture per case in `fixtures/entrypoints/<case>`.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FX = (c: string) => join(ROOT, "fixtures/entrypoints", c);
const page = (id: string, type: string, extra: string[] = []) => ["---", `id: ${id}`, `type: ${type}`, `name: ${id}`, `summary: ${id}.`, ...extra, "---", `# ${id}`].join("\n") + "\n";

const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

/** Indexes the fixture in a brain with those services (id → folder) and tables, and compiles it. */
async function mount(c: string, svcs: Record<string, string>, tables: string[], external: string[] = [], repo = `repo-${c}`) {
  const brain = await mkdtemp(join(tmpdir(), `brain-entries-${c}-`));
  dirs.push(brain);
  await mkdir(join(brain, "technology"), { recursive: true });
  await writeFile(join(brain, "technology", `${repo}.md`), page(repo, "repo"));
  for (const [id, folder] of Object.entries(svcs)) await writeFile(join(brain, "technology", `${id}.md`), page(id, "svc", [`lives_in: [${repo}]`, "entry_points:", `  startup: ${folder}`]));
  for (const t of tables) await writeFile(join(brain, "technology", `table-${t}.md`), page(`table-${t}`, "table"));
  for (const e of external) await writeFile(join(brain, "technology", `ext-${e}.md`), page(`ext-${e}`, "ext"));
  const r = await index(FX(c), brain);
  await writeIndex(brain, r);
  await compileDir(brain);
  return { brain, r, ctx: await loadContext(brain) };
}
const entries = (r: Awaited<ReturnType<typeof index>>, svc: string) =>
  r.contracts.find((x) => x.svc === svc)!.endpoints.map((e) => `${e.method} ${e.path} ${e.evidence.replace(/^[^:]+:/, "")}${e.schedule ? ` [${e.schedule}]` : ""}`);
type Rec = { handler: string | null; steps: Array<{ symbol: string; touches?: string[]; via?: string }>; notices: string[] };
const touches = (r: Rec) => [...new Set(r.steps.flatMap((p) => p.touches ?? []))].sort();

describe("tareas programadas en Node (fixtures/entrypoints/cron-node)", () => {
  let ctx: Context, r: Awaited<ReturnType<typeof index>>;
  beforeAll(async () => ({ ctx, r } = await mount("cron-node", { "svc-tasks": "src/tasks.ts" }, ["order", "summary"])));

  it("NestJS @Cron/@Interval/@Timeout, node-cron, node-schedule, cron, agenda, repeatable bull and a custom scheduler by job key", () => {
    expect(entries(r, "svc-tasks")).toEqual([
      "CRON /CONCILIAR src/jobs.ts#L43 [every INTERVAL_RECONCILIATION_MS ms (runtime value)]",
      "CRON /CleanupService.heartbeat src/cleanup.service.ts#L20 [every 60000 ms]",
      "CRON /CleanupService.summary src/cleanup.service.ts#L15 [CronExpression.EVERY_HOUR]",
      "CRON /OrdersRepo.count src/orders.repo.ts#L10 [*/5 * * * *]",
      "CRON /clean-orders src/cleanup.service.ts#L10 [0 3 * * *]",
      "CRON /purge src/orders.repo.ts#L6 [0 4 * * *]",
      "CRON /report-daily src/notices.ts#L1 [0 8 * * *]",
      "CRON /send-summary src/notices.ts#L5 [every 5 minutes]",
      "CRON /start src/tasks.ts#L13 [0 0 1 * *]",
      "CRON /warm src/cleanup.service.ts#L25 [once, 5000 ms after start]",
    ]);
  });

  it("a job's walk reaches its tables like an endpoint's", () => {
    const a = walk(ctx, { from: "CRON /clean-orders", budget_tokens: null }) as unknown as Rec;
    expect(a.handler).toBe("CleanupService.clean @ repo-cron-node:src/cleanup.service.ts#L10");
    expect(touches(a)).toEqual(["writes_to table-order"]);
    const b = walk(ctx, { from: "CRON /CONCILIAR", budget_tokens: null }) as unknown as Rec;
    expect(b.handler).toBe("Reconciliation.conciliar @ repo-cron-node:src/jobs.ts#L43");
    expect(touches(b)).toEqual(["reads_from table-order"]);
    // The node carries the schedule.
    expect(ctx.node.get("svc-tasks:CRON:/clean-orders")?.attributes["schedule"]).toBe("0 3 * * *");
  });

  it("drift does not count a scheduled job as an endpoint without calls, and says so", () => {
    const d = drift(ctx, { budget_tokens: null }) as unknown as { endpointsWithoutDetectedCalls: unknown[]; notices: string[] };
    expect(d.endpointsWithoutDetectedCalls).toEqual([]);
    expect(d.notices).toContain("10 entries triggered by a schedule, a queue, an event or the console (CRON, QUEUE, EVENT, COMMAND) are not counted among the uncalled endpoints: nobody calls them over HTTP");
  });
});

describe("tareas programadas en PHP (fixtures/entrypoints/cron-php)", () => {
  let ctx: Context, r: Awaited<ReturnType<typeof index>>;
  beforeAll(async () => ({ ctx, r } = await mount("cron-php", { "svc-app": "app/Console/Kernel.php" }, ["reminders"])));

  it("Laravel ($schedule in Kernel.php and Schedule:: in routes/console.php), Symfony Scheduler and the Dockerfile crontab, by command", () => {
    expect(entries(r, "svc-app")).toEqual([
      "CRON /GenerateReport src/Scheduler/Tasks.php#L35 [0 7 * * 1]",
      "QUEUE /GenerateReport src/Scheduler/Tasks.php#L35",
      "CRON /Heartbeat app/Jobs/Heartbeat.php#L9 [everyFiveMinutes]",
      "CRON /PurgeSessions src/Scheduler/Tasks.php#L14 [15 2 * * *]",
      "CRON /RefreshCache src/Scheduler/Tasks.php#L23 [every 1 hour]",
      "CRON /SendReminders app/Console/Commands/SendReminders.php#L12 [0 */6 * * *]",
      "COMMAND /app-expire-tokens src/Command/ExpireTokens.php#L11",
      "CRON /app-expire-tokens src/Command/ExpireTokens.php#L11 [0 2 * * *]",
      "COMMAND /app-sync-categories src/Command/SyncCategories.php#L12",
      "CRON /app-sync-categories src/Command/SyncCategories.php#L12 [5 0 * * *]",
      "CRON /call app/Console/Kernel.php#L17 [hourly]",
      "COMMAND /reminders-send app/Console/Commands/SendReminders.php#L12",
      "CRON /reminders-send app/Console/Commands/SendReminders.php#L12 [dailyAt(09:00)]",
      "CRON /reminders-send-2 app/Console/Commands/SendReminders.php#L12 [weeklyOn(1, 8:00)]",
    ]);
  });

  it("a scheduled command's walk reaches its table", () => {
    const a = walk(ctx, { from: "CRON /app-sync-categories", budget_tokens: null }) as unknown as Rec;
    expect(a.handler).toBe("SyncCategories.execute @ repo-cron-php:src/Command/SyncCategories.php#L12");
    expect(touches(a)).toEqual(["reads_from table-reminders"]);
  });
});

describe("gRPC (fixtures/entrypoints/grpc)", () => {
  const svcs = { "svc-api": "apps/api/src/orders.controller.ts", "svc-stock": "apps/stock/src/server.ts", "svc-web": "apps/web/src/orders.client.ts" };
  let ctx: Context, r: Awaited<ReturnType<typeof index>>;
  beforeAll(async () => ({ ctx, r } = await mount("grpc", svcs, ["order"], ["inventory"])));

  it("the .proto rpcs that NestJS (@GrpcMethod) or grpc-js (addService) implement, on the method, with the .proto line and the messages", () => {
    expect(entries(r, "svc-api")).toEqual(["GRPC /orders.v1.Orders/Create apps/api/src/orders.controller.ts#L10", "GRPC /orders.v1.Orders/List apps/api/src/orders.controller.ts#L15"]);
    expect(entries(r, "svc-stock")).toEqual(["GRPC /orders.v1.Stock/Book apps/stock/src/server.ts#L8"]);
    const c = contractOf(ctx, { node: "svc-api:GRPC:/orders.v1.Orders/Create", projection: "full", budget_tokens: null } as never) as unknown as { nodes: Array<{ endpoints: Array<Record<string, unknown>> }> };
    expect(c.nodes[0]!.endpoints[0]).toMatchObject({ request: { name: "NewOrder" }, response: { name: "Order" }, proto: "repo-grpc:proto/orders.proto#L7" });
    expect(r.contracts.find((x) => x.svc === "svc-api")!.types).toEqual({
      Filter: { page: "number" },
      NewOrder: { count: "number", product_id: "string" },
      Order: { quantities: "Record<string, number>", id: "string", items: "string[]", note: "string | undefined" },
    });
  });

  it("clients (NestJS getService, grpc-js new Service(addr)) join the rpc; one nobody implements stays without an endpoint", () => {
    const joined = r.edges.filter((a) => a.from === "svc-web").map((a) => `${a.to} ${a.endpoint}`);
    expect(joined).toEqual(["svc-api svc-api:GRPC:/orders.v1.Orders/Create", "svc-api svc-api:GRPC:/orders.v1.Orders/List", "svc-stock svc-stock:GRPC:/orders.v1.Stock/Book"]);
    const d = drift(ctx, { budget_tokens: null }) as unknown as { callsWithoutEndpoint: Array<{ call: string }>; endpointsWithoutDetectedCalls: unknown[]; notices: string[] };
    expect(d.callsWithoutEndpoint.map((l) => l.call)).toEqual(["GRPC /orders.v1.Orders/Cancel"]);
    expect(d.endpointsWithoutDetectedCalls).toEqual([]);
    expect(d.notices).toContain("3 linked gRPC calls are not compared by fields: messages live in the `.proto` and the index does not read what the client builds");
  });

  it("the walk crosses from the client to the server through the rpc, as over HTTP", () => {
    const a = walk(ctx, { from: "OrdersClient.create", budget_tokens: null }) as unknown as Rec;
    expect(a.steps.map((p) => `${p.symbol}${p.via ? ` (${p.via})` : ""}`)).toEqual([
      "OrdersClient.create",
      // The interface the client types the service with.
      "OrdersGrpc.create",
      "OrdersController.create (over HTTP: svc-api:GRPC:/orders.v1.Orders/Create)",
    ]);
    expect(touches(a)).toContain("writes_to table-order");
    const b = walk(ctx, { from: "GRPC /orders.v1.Stock/Book", budget_tokens: null }) as unknown as Rec;
    expect(b.handler).toBe("book @ repo-grpc:apps/stock/src/server.ts#L8");
    expect(b.steps.map((p) => p.symbol)).toEqual(["book", "deduct"]);
    expect(touches(b)).toEqual(["calls ext-inventory"]);
  });

  it("across brains: a call from a separately indexed client joins the rpc of the brain that implements it", async () => {
    const server = await mount("grpc", { "svc-api": svcs["svc-api"], "svc-stock": svcs["svc-stock"] }, ["order"]);
    const client = await mount("grpc", { "svc-web": svcs["svc-web"] }, []);
    const light = async (b: { brain: string; ctx: Context }, name: string) => {
      const dir = join(b.brain, "_build/extraction");
      const ex = await Promise.all((await readdir(dir)).map((n) => readFile(join(dir, n), "utf8")));
      return lightBrain(name, b.ctx.graph, ex);
    };
    const x = crossingsFrom(await light(client, "client"), [await light(server, "server")], []);
    expect(x.crossings.map((c) => c.toward.endpoint).sort()).toEqual(["svc-api:GRPC:/orders.v1.Orders/Create", "svc-api:GRPC:/orders.v1.Orders/List", "svc-stock:GRPC:/orders.v1.Stock/Book"]);
  });
});
