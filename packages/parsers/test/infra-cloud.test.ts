import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadContext, compileDir, infra, whoCalls, walk, type Context } from "@flowbrain/core";
import { writeIndex, index } from "../src/index.js";

/** One fixture per technology in `fixtures/infra/<technology>`; the brain is built in a temporary directory. */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FIXTURE = (t: string) => join(ROOT, "fixtures/infra", t);

type Item = { of: string; class: string; name: string; detail: string[]; ev: string; endpoints?: string[]; handler?: { symbol: string; evidence: string } };
const page = (id: string, type: string, extra: string[] = []) => ["---", `id: ${id}`, `type: ${type}`, `name: ${id}`, `summary: ${id}.`, ...extra, "---", `# ${id}`].join("\n") + "\n";

const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

/** Indexes the fixture against a brain with a repo, a service and the extra pages; returns the compiled context. */
async function mount(technology: string, svc: string, alias: string, extra: Record<string, string> = {}) {
  const brain = await mkdtemp(join(tmpdir(), `brain-infra-${technology}-`));
  dirs.push(brain);
  const repo = `repo-${technology}`;
  const pages = { [repo]: page(repo, "repo"), [svc]: page(svc, "svc", [`aliases: [${alias}]`, `lives_in: [${repo}]`]), ...extra };
  for (const [id, text] of Object.entries(pages)) {
    await mkdir(join(brain, "technology"), { recursive: true });
    await writeFile(join(brain, "technology", `${id}.md`), text);
  }
  const r = await index(FIXTURE(technology), brain);
  await writeIndex(brain, r);
  await compileDir(brain);
  const build = join(brain, "_build");
  const json = (await Promise.all((await readdir(join(build, "files"))).map((f) => readFile(join(build, "files", f), "utf8")))).join("\n");
  return { ctx: await loadContext(brain), r, json };
}

const items = (ctx: Context, p: Parameters<typeof infra>[1]) => (infra(ctx, p) as { items: Item[] }).items;
const line = (i: Item) => `${i.of} ${i.class} ${i.name}: ${i.detail.join(" | ")}`;

describe("infra: Kubernetes", () => {
  let ctx: Context, json: string;
  beforeAll(async () => ({ ctx, json } = await mount("kubernetes", "svc-api", "api")));

  it("Deployment and Service go to the service by their app label; of ConfigMap and Secret only the keys", () => {
    expect(items(ctx, { node: "svc-api", text: "Deployment" }).map(line)).toEqual([
      "svc-api kubernetes Deployment shop-api: namespace shop | replicas 3 | container api: image registry.example.com/shop/api:1.4.0 | port 3000 | command node dist/server.js | variable PORT | variable DB_URL (from Secret shop-secrets) | variables from ConfigMap shop-config",
    ]);
    expect(items(ctx, { text: "Secret shop-secrets" }).map((i) => `${i.name} ${i.ev}`)).toContain("Secret shop-secrets repo-kubernetes:k8s/config.yaml#L10");
    for (const secret of ["clave-del-secret", "argument-secret", "postgres://"]) expect(json).not.toContain(secret);
  });

  it("an Ingress route reaches the service's endpoints hanging off its prefix; one going to a service without a page does not join", () => {
    const ing = items(ctx, { text: "Ingress" });
    expect(ing.map((i) => `${i.of} ${i.name} ${i.ev} → ${(i.endpoints ?? []).join(", ")}`)).toEqual([
      "svc-api Ingress shop shop.example.com/api repo-kubernetes:k8s/ingress.yaml#L11 → svc-api:GET:/api/products, svc-api:POST:/api/orders",
      "svc-api Ingress shop shop.example.com/ repo-kubernetes:k8s/ingress.yaml#L18 → ",
    ]);
    // From the endpoint: what infrastructure reaches it.
    expect(items(ctx, { node: "svc-api:POST:/api/orders" }).map((i) => i.name)).toEqual(["Ingress shop shop.example.com/api"]);
    // The root forwards to `web`, which has no page: it stays in the manifest's repo (its only service) and says so.
    expect(items(ctx, { text: "web has no" }).map((i) => i.detail)).toEqual([["web has no page in the brain: its routes are not joined to endpoints"]]);
    expect((infra(ctx, { node: "svc-api:GET:/health", text: "/api" }) as { notices: string[] }).notices).toEqual(["no Ingress route, http event or route_key declared in the repos reaches this endpoint"]);
  });
});

describe("infra: Helm", () => {
  let ctx: Context, json: string;
  beforeAll(async () => ({ ctx, json } = await mount("helm", "svc-catalog", "catalog")));

  it("the chart goes to the service by name, with values, unrendered templates and the ingress route joined to the endpoints", () => {
    const [chart, ...rest] = items(ctx, { text: "chart catalog" });
    expect(rest).toEqual([]);
    expect(chart!.of).toBe("svc-catalog");
    expect(chart!.ev).toBe("repo-helm:charts/api/Chart.yaml#L2");
    expect(chart!.detail).toEqual([
      "version 0.3.1",
      "app 2.0.0",
      "depends on the chart redis 18.1.0 (https://charts.bitnami.com/bitnami)",
      "image registry.example.com/catalog:(appVersion 2.0.0)",
      "replicas 2",
      "service ClusterIP port 80 → 8080",
      "ingress catalog.example.com/catalog",
      "variable API_KEY",
      "variable REDIS_URL",
      "other values: values-prod.yaml",
      "template templates/deployment.yaml: Deployment",
      "template templates/service.yaml: Service, Ingress",
      "not rendered: names, conditions and includes ({{ }}) are not resolved; the values come from values.yaml",
    ]);
    expect(chart!.endpoints).toEqual(["svc-catalog:GET:/catalog/items", "svc-catalog:GET:/catalog/items/{id}"]);
    // Templates are not read as loose manifests, and values.yaml values do not reach the brain.
    expect(items(ctx, { text: "kubernetes" })).toEqual([]);
    expect(json).not.toContain("clave-de-values");
  });
});

describe("infra: Terraform", () => {
  let ctx: Context, json: string;
  beforeAll(async () => ({ ctx, json } = await mount("terraform", "svc-products", "products")));

  it("resources, modules, variables and outputs; the named resource goes to its service and a route_key joins the endpoint", () => {
    expect(items(ctx, {}).map((i) => `${i.of} ${i.name} ${i.ev}${i.endpoints ? ` → ${i.endpoints.join(", ")}` : ""}`)).toEqual([
      "svc-products aws_lambda_function.api repo-terraform:main.tf#L7",
      "svc-products aws_apigatewayv2_route.list repo-terraform:main.tf#L20 → svc-products:GET:/products",
      "svc-products aws_apigatewayv2_route.rest repo-terraform:main.tf#L26 → svc-products:DELETE:/products/{id}, svc-products:GET:/products",
      "svc-products module red repo-terraform:main.tf#L31",
      "svc-products aws_vpc.this repo-terraform:modules/network/main.tf#L1",
      "svc-products outputs of outputs.tf repo-terraform:outputs.tf#L1",
      "svc-products variables of variables.tf repo-terraform:variables.tf#L1",
    ]);
    expect(items(ctx, { text: "aws_lambda_function" })[0]!.detail).toEqual(["function_name products", "handler dist/lambda.handler", "runtime nodejs20.x", "memory_size 512", "variable KEY", "variable TABLE"]);
    // What is commented out does not count, and a variable never yields its default value.
    expect(json).not.toContain("comentado");
    expect(json).not.toContain("secreto-de-terraform");
  });
});

describe("infra: Serverless Framework", () => {
  let ctx: Context, json: string, r: Awaited<ReturnType<typeof index>>;
  beforeAll(async () => ({ ctx, json, r } = await mount("serverless", "svc-users", "users", { "queue-orders": page("queue-orders", "queue", ["aliases: [queue-orders]"]) })));

  it("each http event is an endpoint served by the handler function; the queue is a consumed event", () => {
    const c = r.contracts.find((x) => x.svc === "svc-users")!;
    expect(c.source).toBe("infra-parser");
    expect(c.endpoints.map((e) => `${e.method} ${e.path} ${e.evidence}`)).toEqual([
      "CRON /clean repo-serverless:src/tasks.py#L1",
      "GET /users repo-serverless:src/handlers/users.ts#L3",
      "POST /users repo-serverless:src/handlers/users.ts#L9",
      "GET /users/{id} repo-serverless:src/handlers/users.ts#L5",
    ]);
    expect(c.events.map((e) => `${e.direction} ${e.name} ${e.queue} ${e.evidence}`)).toEqual(["consumes queue-orders queue-orders repo-serverless:src/handlers/orders.ts#L1"]);
    // The endpoint is served by the handler function, and whoever changes the code that function calls reaches the
    // endpoint.
    expect((walk(ctx, { from: "GET /users" }) as { handler: string }).handler).toBe("list @ repo-serverless:src/handlers/users.ts#L3");
    expect(JSON.stringify(whoCalls(ctx, { symbol: "find" }))).toContain("svc-users:GET:/users");
  });

  it("in infra, each function with its handler, events and variables; a handler without a parser stays with its name", () => {
    const fs = items(ctx, { node: "svc-users", text: "handler" });
    expect(fs.map((i) => `${i.name} → ${i.handler?.symbol} ${i.handler?.evidence}${i.endpoints ? ` [${i.endpoints.join(", ")}]` : ""}`)).toEqual([
      "list → list repo-serverless:src/handlers/users.ts#L3 [svc-users:GET:/users]",
      "get → get repo-serverless:src/handlers/users.ts#L5 [svc-users:GET:/users/{id}]",
      "create → create repo-serverless:src/handlers/users.ts#L9 [svc-users:POST:/users]",
      "all → all repo-serverless:src/handlers/users.ts#L11 [svc-users:GET:/users, svc-users:GET:/users/{id}, svc-users:POST:/users]",
      "clean → clean repo-serverless:src/tasks.py#L1",
      "process → process repo-serverless:src/handlers/orders.ts#L1",
    ]);
    expect(items(ctx, { text: "serverless users" }).map(line)).toEqual(["svc-users function serverless users: provider aws | runtime nodejs20.x | 6 functions | variable TABLE_USERS | variable TOKEN_SECRET"]);
    expect(items(ctx, { text: "scheduled" }).map(line)).toEqual(["svc-users function clean: scheduled rate(1 day)"]);
    expect(json).not.toContain("valor-de-serverless");
  });
});

describe("infra: AWS SAM", () => {
  let ctx: Context, json: string, r: Awaited<ReturnType<typeof index>>;
  beforeAll(async () => ({ ctx, json, r } = await mount("sam", "svc-orders", "orders", { "queue-sam": page("queue-sam", "queue", ["aliases: [queue-sam]"]) })));

  it("functions with Globals' CodeUri, Api/HttpApi events as endpoints and the !GetAtt queue by its QueueName", () => {
    const c = r.contracts.find((x) => x.svc === "svc-orders")!;
    expect(c.endpoints.map((e) => `${e.method} ${e.path} ${e.evidence}`)).toEqual(["CRON /ConsumeFn repo-sam:src/app.js#L5", "GET /orders repo-sam:src/app.js#L1", "POST /orders repo-sam:src/app.js#L3"]);
    // The scheduled event is an entry served by the handler, with its schedule.
    expect(c.endpoints.find((e) => e.method === "CRON")?.schedule).toBe("cron(0 3 * * ? *)");
    expect(c.events.map((e) => `${e.name} ${e.queue}`)).toEqual(["queue-sam queue-sam"]);
    expect(items(ctx, { node: "svc-orders" }).map(line)).toEqual([
      "svc-orders function ListFn: handler app.list → src/app.js#L1 | runtime nodejs20.x | http GET /orders | variable TABLE",
      "svc-orders function CreateFn: handler app.create → src/app.js#L3 | runtime nodejs20.x | http POST /orders | variable KEY_PAYMENTS | variable TABLE",
      "svc-orders function ConsumeFn: handler app.consume → src/app.js#L5 | runtime nodejs20.x | queue queue-sam | scheduled cron(0 3 * * ? *) | variable TABLE",
    ]);
    expect(json).not.toContain("clave-de-sam");
  });
});
