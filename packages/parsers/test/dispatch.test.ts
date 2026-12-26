import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { DISPATCH_NOTICE, loadContext, coverage, compileDir, fidelity, pathBetween, whoCalls, walk, type Context } from "@flowbrain/core";
import { writeIndex, index } from "../src/index.js";

/**
 * Generic executors and dynamic dispatch: a call on a parameter typed with an interface with several implementations
 * (`useCase.execute()`, `handler.handle()`, a mediator) does not open the walk to all of them: each endpoint goes down
 * only through the one its caller passes. One synthetic fixture per variant in `fixtures/dispatch/<variant>`: the
 * parser reads TS and PHP; for Java/Spring, C#/MediatR, Python and Go, a project extractor
 * (`fixtures/dispatch/extractors/<variant>.mjs`) with `dispatch` and `binding`.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FX = (v: string) => join(ROOT, "fixtures/dispatch", v);
const page = (id: string, type: string, extra: string[] = []) => ["---", `id: ${id}`, `type: ${type}`, `name: ${id}`, `summary: ${id}.`, ...extra, "---", `# ${id}`].join("\n") + "\n";

const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

async function mount(v: string, brainTables: string[], extractor = false): Promise<Context> {
  const brain = await mkdtemp(join(tmpdir(), `brain-dispatch-${v}-`));
  dirs.push(brain);
  const repo = `repo-${v}`;
  await mkdir(join(brain, "technology"), { recursive: true });
  await writeFile(join(brain, "technology", `${repo}.md`), page(repo, "repo"));
  await writeFile(join(brain, "technology", "svc-api.md"), page("svc-api", "svc", [`lives_in: [${repo}]`]));
  for (const t of brainTables) await writeFile(join(brain, "technology", `table-${t.toLowerCase()}.md`), ["---", `id: table-${t.toLowerCase()}`, "type: table", `name: ${t}`, `summary: ${t}.`, "---", `# ${t}`].join("\n") + "\n");
  if (extractor) {
    await mkdir(join(brain, "extractors", repo), { recursive: true });
    await copyFile(join(ROOT, "fixtures/dispatch/extractors", `${v}.mjs`), join(brain, "extractors", repo, `${v}.mjs`));
  }
  await writeIndex(brain, await index(FX(v), brain, { extractors: { approve: true } }));
  await compileDir(brain);
  return loadContext(brain);
}

/** The steps of an endpoint as `level symbol [touches] (notice)`. */
function steps(ctx: Context, endpoint: string): string[] {
  const r = walk(ctx, { from: endpoint, budget_tokens: null }) as { steps: Array<{ n: number; symbol: string; touches?: string[]; notice?: string }> };
  return r.steps.map((p) => `${"  ".repeat(p.n)}${p.symbol}${p.touches ? ` [${p.touches.join(", ")}]` : ""}${p.notice ? " (notice)" : ""}`);
}
const tables = (ps: string[]) => [...new Set(ps.flatMap((p) => [...p.matchAll(/(?:reads_from|writes_to) ([\w-]+)/g)].map((m) => m[1]!)))].sort();

describe("TS: generic executor per call site (fixtures/dispatch/ts-executor)", async () => {
  const ctx = await mount("ts-executor", ["Order", "Session", "Audit"]);

  it("with the case inside an object (`execute({ case: this._create })`): goes down only to CreateOrder", () => {
    const ps = steps(ctx, "POST /orders");
    expect(ps.map((p) => p.trim().split(" ")[0])).toEqual(["createOrder", "OrdersService.create", "execute", "CreateOrder.execute"]);
    expect(tables(ps)).toEqual(["table-order"]);
  });

  it("path: through the executor, only to the case that was passed; and what uses two cases is not the executor alone (dec. 395)", () => {
    const ways = (from: string, to: string) => (pathBetween([{ name: null, ctx }], [], { from, to }) as unknown as { paths: Array<{ direction: string; reads: string; weakest: { confidence: number } }> }).paths;
    expect(ways("POST /orders", "table-order")).toMatchObject([{ direction: "from_to", reads: expect.stringContaining("OrdersService.create, which calls execute, which calls CreateOrder.execute, which writes to table-order") }]);
    expect(ways("POST /orders", "table-session").some((p) => /^(from_to|to_from)$/.test(p.direction))).toBe(false);
    // `POST /cases/{type}` can go to any of them: it gets there, with little certainty.
    expect(ways("POST /cases/{type}", "table-session")).toMatchObject([{ direction: "from_to", weakest: { confidence: 0.5 } }]);
  });

  it("going up through the executor (who_calls): only callers that pass it that case (dec. 259)", () => {
    const q = whoCalls(ctx, { symbol: "CreateOrder.execute", depth: 6 }) as unknown as { endpoints: string[]; calls: Array<{ who: string }> };
    // `POST /cases/{type}` dispatches through an unresolved variable (`?`): it may be CreateOrder, so it is followed.
    expect(q.endpoints).toEqual(["svc-api:POST:/cases/{type}", "svc-api:POST:/orders"]);
    expect(q.calls.some((l) => /cerrar|auditar/i.test(l.who))).toBe(false);
  });

  it("positional (`run(this._close, x)`): only CloseSession", () => {
    const ps = steps(ctx, "DELETE /sessions/{id}");
    expect(ps.some((p) => p.includes("CloseSession.execute"))).toBe(true);
    expect(ps.some((p) => p.includes("CreateOrder.execute") || p.includes("Audit.execute"))).toBe(false);
    expect(tables(ps)).toEqual(["table-session"]);
  });

  it("an executor that passes its parameter to another (`withLog(new Audit())` → `execute({ case })`): the binding is chained", () => {
    const ps = steps(ctx, "POST /audit");
    expect(ps.map((p) => p.trim().split(" ")[0])).toEqual(["audit", "OrdersService.audit", "Audit", "withLog", "execute", "Audit.execute"]);
    expect(tables(ps)).toEqual(["table-audit"]);
  });

  it("a command bus (`bus.execute(new ArchiveOrder())`): goes to the handler registered for that message", () => {
    const ps = steps(ctx, "POST /orders/{id}/archive");
    expect(ps.some((p) => p.includes("ArchiveOrderHandler.execute"))).toBe(true);
    expect(tables(ps)).toEqual(["table-order"]);
  });

  it("a local variable that cannot be resolved: a step with a notice and the candidates, without opening any", () => {
    const r = walk(ctx, { from: "POST /cases/{type}", budget_tokens: null }) as { steps: Array<{ symbol: string; notice?: string }> };
    const notice = r.steps.find((p) => p.notice?.startsWith(DISPATCH_NOTICE));
    expect(notice?.symbol).toBe("UseCase.execute");
    expect(notice?.notice).toContain("3 implementations (Audit.execute, CloseSession.execute, CreateOrder.execute)");
    expect(r.steps.some((p) => /^(CrearPedido|CerrarSesion|Auditar)\.execute$/.test(p.symbol))).toBe(false);
  });

  it("walk from the executor alone (without knowing who calls it): a notice instead of a fan-out", () => {
    const r = walk(ctx, { from: "execute", budget_tokens: null }) as { steps: Array<{ symbol: string; notice?: string }> };
    expect(r.steps.filter((p) => p.notice?.startsWith(DISPATCH_NOTICE)).map((p) => p.symbol)).toEqual(["UseCase.execute"]);
    expect(r.steps.some((p) => p.symbol === "CreateOrder.execute")).toBe(false);
  });

  it("the endpoint → table graph relations come from the resolved walk: no foreign tables", () => {
    const source = (ep: string) => ctx.graph.edges.filter((e) => e.from === `svc-api:${ep}` && (e.verb === "reads_from" || e.verb === "writes_to")).map((e) => e.to).sort();
    expect(source("POST:/orders")).toEqual(["table-order"]);
    expect(source("DELETE:/sessions/{id}")).toEqual(["table-session"]);
    expect(source("POST:/cases/{type}")).toEqual([]);
  });

  it("coverage and fidelity report unresolved dispatch as a gap (only the local variable's)", () => {
    const c = coverage(ctx);
    expect(c.dispatches.total).toBe(3);
    expect(c.dispatches.unresolved).toBe(1);
    expect(c.dispatches.examples[0]).toContain("OrdersService.byType: useCase.execute (3 implementations, unresolved variable)");
    expect(c.notices.some((a) => a.includes("dynamic dispatches unresolved"))).toBe(true);
    const f = fidelity(ctx, { file: "src/services.ts" }) as { files?: Array<{ gaps: string[]; tasks: Array<{ resolves: string; do: string }> }>; gaps?: string[]; tasks?: Array<{ resolves: string; do: string }> };
    const a = f.files?.[0] ?? (f as { gaps: string[]; tasks: Array<{ resolves: string; do: string }> });
    expect(a.gaps.some((x) => x.includes("unresolved dynamic dispatch"))).toBe(true);
    expect(a.tasks.find((t) => t.do.includes("binding"))?.resolves).toBe("agent");
    // The executor, bound in all its callers, is not a gap.
    const example = fidelity(ctx, { file: "src/executor.ts" }) as { gaps?: string[]; files?: Array<{ gaps: string[] }> };
    expect((example.files?.[0] ?? example).gaps ?? []).toEqual([]);
  });
});

describe("PHP: the executor receives the interface by parameter (fixtures/dispatch/php-executor)", async () => {
  const ctx = await mount("php-executor", ["orders", "sessions"]);

  it("each endpoint goes down only through the case its controller passes", () => {
    const create = steps(ctx, "POST /orders");
    expect(create.map((p) => p.trim().split(" ")[0])).toEqual(["OrdersController.create", "Executor.run", "CreateOrder.execute"]);
    expect(tables(create)).toEqual(["table-orders"]);
    const close = steps(ctx, "DELETE /sessions/{id}");
    expect(close.some((p) => p.includes("CreateOrder.execute"))).toBe(false);
    expect(tables(close)).toEqual(["table-sessions"]);
    expect((whoCalls(ctx, { symbol: "CreateOrder.execute", depth: 6 }) as unknown as { endpoints: string[] }).endpoints).toEqual(["svc-api:POST:/orders"]);
  });
});

/** Languages the engine reads through a project extractor: the extractor declares the dispatch and the bindings. */
const BY_EXTRACTOR: Array<{ v: string; title: string; one: [string, string, string]; other: [string, string, string] }> = [
  { v: "java-spring", title: "Java/Spring: UseCaseExecutor.run(UseCase useCase, …)", one: ["POST /orders", "CreateOrder.execute", "table-orders"], other: ["DELETE /sessions/{id}", "CloseSession.execute", "table-sessions"] },
  { v: "csharp-mediatr", title: "C#/MediatR: _mediator.Send(new CreateOrderCommand()) va a su IRequestHandler", one: ["POST /orders", "CreateOrderHandler.Handle", "table-orders"], other: ["DELETE /sessions/{id}", "CloseSessionHandler.Handle", "table-sessions"] },
  { v: "python-handlers", title: "Python: run(handler: Handler, …) con handler.handle()", one: ["POST /orders", "CreateOrder.handle", "table-orders"], other: ["DELETE /sessions/{id}", "CloseSession.handle", "table-sessions"] },
  { v: "go-interfaces", title: "Go: Execute(h Handler, …) con una interfaz implementada por varios tipos", one: ["POST /orders", "CreateOrder.Handle", "table-orders"], other: ["DELETE /sessions/{id}", "CloseSession.Handle", "table-sessions"] },
];
for (const x of BY_EXTRACTOR) {
  describe(`${x.title} (fixtures/dispatch/${x.v}, por extractor)`, async () => {
    const ctx = await mount(x.v, ["orders", "sessions"], true);
    it("each endpoint goes down only through its implementation and touches only its table", () => {
      for (const [ep, impl, table] of [x.one, x.other]) {
        const other = (impl === x.one[1] ? x.other : x.one)[1];
        const ps = steps(ctx, ep);
        expect(ps.some((p) => p.trim().startsWith(impl))).toBe(true);
        expect(ps.some((p) => p.trim().startsWith(other))).toBe(false);
        expect(tables(ps)).toEqual([table]);
        // Going up through the executor, only the endpoint that passes it that implementation (dec. 259).
        expect((whoCalls(ctx, { symbol: impl, depth: 6 }) as unknown as { endpoints: string[] }).endpoints.map((e) => e.replace(/^svc-api:/, "").replace(":", " "))).toEqual([ep]);
      }
    });
  });
}
