import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { index, type IndexResult } from "../src/index.js";

/** What the known-truth bench exposed (dec. 295-296) and what phase 3 had left out. */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));
const page = (id: string, type: string, extra: string[] = []) => ["---", `id: ${id}`, `type: ${type}`, `name: ${id}`, `summary: ${id}.`, ...extra, "---", `# ${id}`].join("\n") + "\n";

async function indexRepo(path: string): Promise<IndexResult> {
  const brain = await mkdtemp(join(tmpdir(), "fb-fase4-"));
  dirs.push(brain);
  await mkdir(join(brain, "technology"), { recursive: true });
  await writeFile(join(brain, "technology", "repo-x.md"), page("repo-x", "repo"));
  await writeFile(join(brain, "technology", "svc-x.md"), page("svc-x", "svc", ["lives_in: [repo-x]"]));
  await writeFile(join(brain, "technology", "table-users.md"), page("table-users", "table"));
  return index(join(ROOT, path), brain, { repo: "repo-x" });
}
const endpoints = (r: IndexResult) => r.contracts.flatMap((c) => c.endpoints.map((e) => `${e.method} ${e.path} ${e.evidence.replace("repo-x:", "")}`)).sort();
const wrappers = (r: IndexResult, method: string, path: string) =>
  r.contracts.flatMap((c) => c.endpoints).find((e) => e.method === method && e.path === path)?.wraps?.map((w) => `${w.name}:${w.role}`) ?? [];
const calls = (r: IndexResult, file: string) => (r.files.files.find((a) => a.path === file)?.invokes ?? []).map((i) => `${i.from} → ${i.symbol}`).sort();

describe("routes the parser now composes on its own (dec. 296)", () => {
  it("Django: urls.py with chained include, path and re_path, class-based views per method and function views by decorator", async () => {
    const r = await indexRepo("fixtures/phase4/django");
    expect(endpoints(r)).toEqual([
      "DELETE /api/posts/{pk} blog/views.py#L14",
      "GET /api/archive/{year} blog/views.py#L19",
      "GET /api/posts blog/views.py#L7",
      "GET /api/posts/{pk} blog/views.py#L14",
      "GET /health blog/views.py#L24",
      "POST /api/posts blog/views.py#L10",
    ]);
  });

  it("tRPC: nested routers (by variable and in place), GET query and POST mutation, with the Express mount and what each procedure calls", async () => {
    const r = await indexRepo("fixtures/phase4/trpc");
    expect(endpoints(r)).toEqual(["GET /api/trpc/admin.stats src/routers/app.ts#L7", "GET /api/trpc/notes.byId src/routers/notes.ts#L6", "POST /api/trpc/notes.create src/routers/notes.ts#L7"]);
    expect(calls(r, "src/routers/notes.ts")).toEqual(["GET /api/trpc/notes.byId → findNote", "POST /api/trpc/notes.create → saveNote"]);
  });

  it("FastAPI: the include_router prefix is added to the APIRouter's", async () => {
    const r = await indexRepo("fixtures/bench/fastapi/repos/api");
    expect(endpoints(r).filter((e) => e.startsWith("POST") || e.startsWith("GET /api"))).toEqual(
      expect.arrayContaining([expect.stringMatching(/^POST \/api\/v1\/patients /), expect.stringMatching(/^GET \/api\/v1\/patients\/\{patient_id\}\/contact /), expect.stringMatching(/^POST \/api\/v1\/appointments /)]),
    );
    expect(endpoints(r).some((e) => / \/patients /.test(e))).toBe(false);
    // `svc = Depends(get_patient_service)` is a provider (it does not reject requests): it does not wrap the endpoint.
    expect(wrappers(r, "POST", "/api/v1/patients")).toEqual(["CORSMiddleware:cors"]);
  });

  it("gin: chained nested groups and empty group routes; plain net/http with its handler", async () => {
    const r = await indexRepo("fixtures/bench/go/repos/api");
    const eps = endpoints(r).map((e) => e.split(" ").slice(0, 2).join(" "));
    expect(eps).toEqual(expect.arrayContaining(["GET /api/v1/users/{id}", "POST /api/v1/users", "POST /api/v1/loans", "POST /api/v1/loans/{id}/return", "GET /api/v1/loans/overdue", "GET /healthz"]));
    expect(endpoints(r).find((e) => e.startsWith("GET /api/v1/users/{id}"))).toContain("internal/web/user_handler.go");
    expect(endpoints(r).find((e) => e.startsWith("GET /healthz"))).toContain("cmd/api/health.go");
  });

  it("Kotlin: call chains split across several lines (with comments, ?.let, lambdas) are resolved", async () => {
    const r = await indexRepo("fixtures/phase4/kotlin");
    expect(calls(r, "src/main/kotlin/app/Orders.kt")).toEqual(["OrderService.confirm → Notifier.notify", "OrderService.confirm → OrderRepo.find", "OrderService.confirm → OrderRepo.save"]);
    expect(new Set(calls(r, "src/main/kotlin/app/Chains.kt"))).toEqual(new Set(["Chains.variants → Notifier.notify", "Chains.variants → OrderRepo.find", "Chains.variants → OrderRepo.save"]));
  });
});

describe("false positives the bench exposed (dec. 295)", () => {
  it("Express: a middleware.ts that is not Next's is not global; a piece that answers 401 is a guard even if its name does not say so", async () => {
    const r = await indexRepo("fixtures/bench/front-back/repos/api");
    expect(wrappers(r, "GET", "/api/books")).toEqual(["cors:cors", "express.json:parsing"]);
    expect(wrappers(r, "POST", "/api/loans")).toEqual(["cors:cors", "express.json:parsing", "requireMember:guard"]);
  });

  it("`this.service.get(Number(id))` in a handler body is not a route registration nor `Number` a middleware", async () => {
    const r = await indexRepo("fixtures/bench/express/repos/api");
    expect(wrappers(r, "GET", "/api/users/{id}")).toEqual(["express.json:parsing", "requestLog:log"]);
  });

  it("an interface injected by constructor is resolved with what the hand-written composition root passes", async () => {
    const r = await indexRepo("fixtures/bench/express/repos/api");
    expect(calls(r, "src/services/user-service.ts").filter((x) => x.includes("notify"))).toEqual(["UserService.register → EmailNotifier.notify"]);
  });

  it("the columns of a write are the ones it assigns, not those of the WHERE", async () => {
    const r = await indexRepo("fixtures/bench/express/repos/api");
    const save = r.accesses.find((a) => a.verb === "writes_to" && a.evidence.endsWith("user-repository.ts#L29"));
    expect(save?.columns).toEqual(["email"]);
  });

  it("Laravel: two controllers with the same name in different namespaces are resolved by the routes file's `use`", async () => {
    const r = await indexRepo("fixtures/bench/laravel/repos/api");
    expect(endpoints(r).filter((e) => e.includes("/books"))).toEqual(
      expect.arrayContaining([expect.stringMatching(/^GET \/api\/v1\/books app\/Http\/Controllers\/Api\/BookController\.php/), expect.stringMatching(/^GET \/api\/v1\/admin\/books app\/Http\/Controllers\/Admin\/BookController\.php/)]),
    );
  });
});
