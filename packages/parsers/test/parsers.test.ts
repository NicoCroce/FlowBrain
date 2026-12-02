import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findNode, loadContext, compileDir, drift, impactOf, infra, stringifyCanonical } from "@flowbrain/core";
import { INDEX_VERSION } from "@flowbrain/core";
import { runExtractors, reachableEndpoints, schemaParser, emptyExtraction, writeIndex, infraParser, index, readRepo, openapiParser, phpParser, tsParser, type Extraction, type IndexResult } from "../src/index.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const F = (p: string) => join(ROOT, "fixtures", p);

interface Tags {
  repo: string;
  edges: Array<Record<string, unknown>>;
  endpoints: Array<Record<string, unknown> & { svc: string }>;
}

describe("ts-parser over fixtures/repos/shop (Express + Prisma)", () => {
  let r: IndexResult;
  let tags: Tags;
  beforeAll(async () => {
    r = await index(F("repos/shop"), F("checkout"));
    tags = JSON.parse(await readFile(F("repos/shop.labels.json"), "utf8")) as Tags;
  });

  it("recovers ≥ 90% of the hand-labeled edges and endpoints", () => {
    const keys = (xs: Array<Record<string, unknown>>) => new Set(xs.map((x) => stringifyCanonical(x)));
    const extracted = keys(r.edges as unknown as Array<Record<string, unknown>>);
    const endpoints = keys(r.contracts.flatMap((c) => c.endpoints.map((e) => ({ ...e, svc: c.svc }))));
    const hits =
      tags.edges.filter((a) => extracted.has(stringifyCanonical(a))).length +
      tags.endpoints.filter((e) => endpoints.has(stringifyCanonical(e))).length;
    const total = tags.edges.length + tags.endpoints.length;
    expect(hits / total).toBeGreaterThanOrEqual(0.9);
    // Today it is 100% and without false positives: if this changes, let it be on purpose.
    expect(hits).toBe(total);
    expect(r.edges).toHaveLength(tags.edges.length);
    expect(r.pending).toEqual([]);
  });

  it("the contracts and the file tree match byte for byte those of the checkout fixture", async () => {
    for (const c of r.contracts) {
      // What is written carries the index version (dec. 294).
      expect(stringifyCanonical({ ...c, version: INDEX_VERSION })).toBe(await readFile(F(`checkout/_build/contracts/${c.svc}.json`), "utf8"));
    }
    expect(r.contracts.map((c) => c.svc)).toEqual(["svc-bff", "svc-payments"]);
    // The fixture lives inside the FlowBrain repo: the commit (and whether there are uncommitted changes) are this
    // repo's.
    const { commit: _c, dirty: _s, ...files } = r.files as typeof r.files & { commit?: string; dirty?: number };
    expect(stringifyCanonical(files)).toBe(await readFile(F("checkout/_build/files/repo-shop.json"), "utf8"));
  });

  it("it is deterministic", async () => {
    const other = await index(F("repos/shop"), F("checkout"));
    expect(stringifyCanonical(other)).toBe(stringifyCanonical(r));
  });
});

describe("index → compile de punta a punta", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "brain-index-"));
    for (const d of ["product", "technology"]) await cp(F(`checkout/${d}`), join(dir, d), { recursive: true });
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("indexing the sample repo and compiling reproduces the hand-written graph.json", async () => {
    const r = await index(F("repos/shop"), dir);
    const written = await writeIndex(dir, r);
    expect(written).toContain("_build/contracts/svc-bff.json");
    await compileDir(dir);
    expect(await readFile(join(dir, "_build/graph.json"), "utf8")).toBe(await readFile(F("checkout/expected/graph.json"), "utf8"));
    expect(await writeIndex(dir, await index(F("repos/shop"), dir))).toEqual([]);
  });
});

describe("deriva compara campos (fixtures/repos/fields: axios tipado contra Express)", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "brain-fields-"));
    await cp(F("fields-brain/technology"), join(dir, "technology"), { recursive: true });
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("the ts-parser records what each call sends, passes through query and expects, by evidence", async () => {
    const r = await index(F("repos/fields"), dir);
    const L = (n: number) => `repo-fields:apps/web/src/api.ts#L${n}`;
    expect(r.fields[L(25)]).toEqual({
      sends: { type: "NewOrder", shape: { count: "number", coupon: "string", "note?": "string", productId: "string" } },
      expects: { type: "Order", shape: { estimatedDelivery: "string", status: "string", id: "string", total: "number" } },
    });
    expect(r.fields[L(30)]!.query).toEqual({ type: "FilterOrders", shape: { "order?": "string", page: "number" } });
    expect(Object.keys(r.fields[L(30)]!.expects!.shape!)).toEqual(["items", "total"]);
    // A FormData has no fields to compare: the type remains, without a shape.
    expect(r.fields[L(35)]).toEqual({ sends: { type: "FormData" } });
    // A direct call without a body is known to send nothing; a GET without `params`, no query.
    expect(r.fields[L(44)]).toEqual({ sends: { type: "no body", shape: {} } });
    expect(r.fields[L(39)]!.query).toEqual({ type: "no query", shape: {} });
    // `params` in a conditional config is optional; a query written in the URL also counts.
    expect(r.fields[L(48)]!.query!.shape).toEqual({ "order?": "string", q: "string", limit: "string" });
    // An `x-www-form-urlencoded` body built as text: its keys.
    expect(r.fields[L(53)]).toEqual({ sends: { type: "form", shape: { email: "string" } } });
    // The `<T>` of a wrapper that passes it through as is is the response; that of one that unwraps `Envelope<T>` is
    // not.
    expect(r.fields[L(70)]).toBeUndefined();
    expect(r.fields[L(71)]!.expects!.type).toBe("Order");
    expect(Object.keys(r.fields)).toHaveLength(8);
  });

  it("drift lists what is sent in excess, the required that is missing, the expected that does not arrive and what cannot be compared", async () => {
    await writeIndex(dir, await index(F("repos/fields"), dir));
    await compileDir(dir);
    const r = drift(await loadContext(dir), { budget_tokens: null }) as unknown as {
      fields: { joinedCalls: number; compared: number; noDifferences: number; withDifferences: number; notComparable: Array<{ side: string; reason: string; calls: number; types?: string[] }> };
      mismatchedFields: Array<Record<string, unknown>>;
      notices: string[];
    };
    // /buscar and /clave have no endpoint: they are not joined, they are not compared.
    expect(r.fields).toMatchObject({ joinedCalls: 7, compared: 5, noDifferences: 1, withDifferences: 4 });
    expect(r.mismatchedFields).toEqual([
      {
        call: "POST /orders",
        ev: "repo-fields:apps/web/src/api.ts#L25",
        endpoint: "svc-api:POST:/orders",
        evEndpoint: "repo-fields:apps/api/src/routes.ts#L29",
        body: { front: "NewOrder", back: "CreateOrder", sentButUndeclared: ["coupon"], requiredButNotSent: ["address"] },
        response: { front: "Order", back: "OrderCreated", expectedButMissing: ["estimatedDelivery"] },
      },
      {
        call: "POST /orders/{id}/confirm",
        ev: "repo-fields:apps/web/src/api.ts#L44",
        endpoint: "svc-api:POST:/orders/{id}/confirm",
        evEndpoint: "repo-fields:apps/api/src/routes.ts#L55",
        body: { front: "no body", back: "Confirmacion", requiredButNotSent: ["reason"] },
      },
      {
        call: "GET /orders/{id}",
        ev: "repo-fields:apps/web/src/api.ts#L39",
        endpoint: "svc-api:GET:/orders/{id}",
        evEndpoint: "repo-fields:apps/api/src/routes.ts#L41",
        response: { front: "Order", back: "OrderDetail", differentName: ["estimatedDelivery ↔ estimated_delivery"] },
      },
      {
        call: "GET /orders/{id}",
        ev: "repo-fields:apps/web/src/api.ts#L71",
        endpoint: "svc-api:GET:/orders/{id}",
        evEndpoint: "repo-fields:apps/api/src/routes.ts#L41",
        response: { front: "Order", back: "OrderDetail", differentName: ["estimatedDelivery ↔ estimated_delivery"] },
      },
    ]);
    // What is not compared is said with its reason, and does not count as a match.
    const reasons = r.fields.notComparable.map((n) => `${n.side}: ${n.reason}${n.types ? ` (${n.types.join(", ")})` : ""}`);
    expect(reasons).toEqual([
      "response: the call does not type the response",
      "body: the call sends a type with no fields to compare (FormData)",
      "query: the back end does not declare the query type",
    ]);
    expect(r.notices.some((a) => a.includes("top level"))).toBe(true);
  });
});

describe("openapi-parser", () => {
  it("the spec prevails over what is inferred from the code; endpoints only in the code are kept", async () => {
    const r = await index(F("repos/catalog"), F("catalog-brain"));
    expect(r.contracts).toHaveLength(1);
    const c = r.contracts[0]!;
    expect(c.source).toBe("openapi-parser");
    expect(c.endpoints).toEqual([
      { evidence: "repo-catalog:openapi.yaml#L15", method: "POST", request: "NewProduct", response: "Product", path: "/products" },
      { evidence: "repo-catalog:src/server.ts#L13", method: "DELETE", request: null, response: null, path: "/products/{id}" },
      { evidence: "repo-catalog:openapi.yaml#L7", method: "GET", request: null, response: "Product", path: "/products/{id}" },
    ]);
    expect(c.types).toEqual({
      NewProduct: { name: "string", price: "number" },
      Product: { status: "'active' | 'paused' | undefined", id: "string", name: "string", price: "number" },
    });
    expect(c.types.InferredProduct).toBeUndefined();
  });

  it("detect only with openapi.* / swagger.* files", () => {
    expect(openapiParser.detect(readRepo(F("repos/catalog")))).toBe(true);
    expect(openapiParser.detect(readRepo(F("repos/shop")))).toBe(false);
  });
});

describe("ts-parser: framework and HTTP client variants", () => {
  const x = tsParser.extract(readRepo(F("repos/variants"))) as Extraction;
  const ep = (file: string) => x.endpoints.filter((e) => e.file === file).map(({ method, path, request, response, line }) => ({ method, path, request, response, line }));

  it("Fastify with Body/Reply generics", () => {
    expect(ep("src/fastify.ts")).toEqual([{ method: "POST", path: "/login", request: "Login", response: "Session", line: 11 }]);
  });

  it("NestJS: @Controller + @Get/@Post, @Body and Promise<T>", () => {
    expect(ep("src/nest/orders.controller.ts")).toEqual([
      { method: "GET", path: "/orders/{id}", request: null, response: "Order", line: 12 },
      { method: "POST", path: "/orders", request: "CreateOrder", response: "Order", line: 17 },
    ]);
  });

  it("Next app router: route.ts, dynamic segments and groups", () => {
    expect(ep("src/app/api/orders/[id]/route.ts").map((e) => `${e.method} ${e.path}`)).toEqual(["GET /api/orders/{id}", "DELETE /api/orders/{id}"]);
    expect(ep("src/app/(admin)/api/health/route.ts").map((e) => `${e.method} ${e.path}`)).toEqual(["GET /api/health"]);
  });

  it("axios.create with a baseURL from env (another file), axios(config), relative fetch and dynamic host", () => {
    const ll = x.calls.filter((l) => l.file === "src/http/uses.ts").map((l) => ({ line: l.line, method: l.method, base: l.url.base, host: l.url.host, path: l.url.path, data: l.data }));
    expect(ll).toEqual([
      { line: 9, method: "GET", base: "dynamic", host: null, path: "/users/{param}", data: null },
      { line: 10, method: "POST", base: "dynamic", host: null, path: "/users", data: "Signup" },
      { line: 11, method: "POST", base: "literal", host: "hooks.slack.example", path: "/services/x", data: "Signup" },
      { line: 12, method: "GET", base: "relative", host: null, path: "/api/health", data: null },
      { line: 13, method: "GET", base: "dynamic", host: null, path: "/x", data: null },
    ]);
  });

  it("tsconfig paths alias, export default of an instance and URLs in const objects", () => {
    const l = x.calls.filter((y) => y.file === "src/alias-uses.ts");
    expect(l.map((y) => ({ line: y.line, method: y.method, base: y.url.base, host: y.url.host, path: y.url.path }))).toEqual([
      { line: 8, method: "GET", base: "literal", host: "users", path: "/profile" },
    ]);
  });

  it("Prisma with @@map and TypeORM @Entity", () => {
    expect(x.tables).toEqual([{ package: "", file: "src/repos.ts", line: 2, model: "Client", verb: "reads_from" }]);
    expect(x.models.map((m) => [m.name, m.table, m.file])).toEqual([
      ["Client", "clients", "prisma/schema.prisma"],
      ["Client", "clients", "src/entities.ts"],
    ]);
  });
});

describe("php-parser over fixtures/repos/shipments (Laravel + Eloquent)", () => {
  let r: IndexResult;
  let tags: Tags;
  beforeAll(async () => {
    r = await index(F("repos/shipments"), F("shipments-brain"));
    tags = JSON.parse(await readFile(F("repos/shipments.labels.json"), "utf8")) as Tags;
  });

  it("recovers ≥ 80% of the hand-labeled edges and endpoints", () => {
    const keys = (xs: Array<Record<string, unknown>>) => new Set(xs.map((x) => stringifyCanonical(x)));
    const extracted = keys(r.edges as unknown as Array<Record<string, unknown>>);
    const endpoints = keys(r.contracts.flatMap((c) => c.endpoints.map((e) => ({ ...e, svc: c.svc }))));
    const hits =
      tags.edges.filter((a) => extracted.has(stringifyCanonical(a))).length +
      tags.endpoints.filter((e) => endpoints.has(stringifyCanonical(e))).length;
    const total = tags.edges.length + tags.endpoints.length;
    expect(hits / total).toBeGreaterThanOrEqual(0.8);
    expect(hits).toBe(total);
    expect(r.edges).toHaveLength(tags.edges.length);
  });

  it("the dynamic host without a known endpoint stays pending, it is not invented", () => {
    expect(r.pending.map((p) => [p.evidence, p.reference])).toEqual([["repo-shipments:app/Services/Email.php#L21", "GET ${env:TRACKING_URL}/track"]]);
  });

  it("contract with FormRequest and JsonResource shapes", () => {
    const c = r.contracts[0]!;
    expect(c.source).toBe("php-parser");
    expect(c.types).toEqual({
      CreateShipmentRequest: { target: "string", notes: "string | null | undefined", weight: "number", zone: "string" },
      ShipmentResource: { cost: "unknown", status: "unknown", id: "unknown" },
    });
  });

  it("file tree with PHP classes", () => {
    const a = r.files.files.find((x) => x.path === "app/Http/Controllers/ShipmentController.php");
    // The class and its methods with range; and whose each call is, by the type the constructor injects.
    expect(a?.symbols.map((s) => `${s.type} ${s.name} ${s.line}-${s.end ?? ""}`)).toEqual([
      "class ShipmentController 11-35",
      "method ShipmentController.__construct 13-15",
      "method ShipmentController.store 17-23",
      "method ShipmentController.show 25-28",
      "method ShipmentController.cancel 30-34",
    ]);
    expect(a?.invokes).toEqual([{ from: "ShipmentController.store", file: "app/Services/Email.php", symbol: "Email.dispatch", line: 21 }]);
    // The classes each method names (signature, `new`, `X::`), and the base class: what `risk` follows if they
    // change.
    expect(a?.references?.map((x) => `${x.from} → ${x.symbol} L${x.line}`)).toEqual([
      "ShipmentController → Controller L11",
      "ShipmentController.__construct → Email L13",
      "ShipmentController.store → CreateShipmentRequest L17",
      "ShipmentController.store → ShipmentResource L17",
      "ShipmentController.store → Rate L19",
      "ShipmentController.store → Shipment L20",
      "ShipmentController.show → Shipment L25",
      "ShipmentController.show → ShipmentResource L25",
      "ShipmentController.cancel → Shipment L30",
    ]);
  });

  it("it is deterministic", async () => {
    expect(stringifyCanonical(await index(F("repos/shipments"), F("shipments-brain")))).toBe(stringifyCanonical(r));
  });
});

describe("php-parser: Symfony (atributos, anotaciones, Doctrine)", () => {
  let x: Extraction;
  beforeAll(async () => {
    x = await phpParser.extract(readRepo(F("repos/symfony")));
  });

  it("#[Route] and @Route with class prefix; OPTIONS/HEAD are discarded; GET by default", () => {
    expect(x.endpoints.map((e) => [e.method, e.path, e.file, e.line])).toEqual([
      ["GET", "/invoices", "src/Controller/InvoiceController.php", 17],
      ["POST", "/invoices/{id}/emit", "src/Controller/InvoiceController.php", 24],
      ["GET", "/legacy/clients/{id}", "src/Controller/LegacyController.php", 16],
      ["GET", "/legacy/ping", "src/Controller/LegacyController.php", 25],
    ]);
  });

  it("HttpClient->request() with a literal URL and curl_init with getenv", () => {
    expect(x.calls.map((l) => [l.file, l.line, l.method, l.url.base, l.url.host, l.url.path])).toEqual([
      ["src/Controller/InvoiceController.php", 26, "POST", "literal", "fiscal.example", "/api/receipts"],
      ["src/Controller/LegacyController.php", 18, "GET", "dynamic", null, "/clients/{param}"],
    ]);
  });

  it("Doctrine entities (attribute and annotation), getRepository and persist", () => {
    expect(x.models.map((m) => [m.name, m.table])).toEqual([
      ["Client", "clients"],
      ["Invoice", "invoices_emitidas"],
    ]);
    expect(x.tables.map((t) => [t.file, t.line, t.model, t.verb])).toEqual([
      ["src/Controller/InvoiceController.php", 19, "Invoice", "reads_from"],
      ["src/Controller/InvoiceController.php", 28, "Invoice", "writes_to"],
      ["src/Controller/LegacyController.php", 19, "Client", "reads_from"],
    ]);
  });

  it("detect only with .php files", () => {
    expect(phpParser.detect(readRepo(F("repos/symfony")))).toBe(true);
    expect(phpParser.detect(readRepo(F("repos/shop")))).toBe(false);
  });
});

describe("call resolution with a dynamic base", () => {
  const eps = [
    { method: "GET", path: "/api/user/get/me" },
    { method: "GET", path: "/api/user/get/{id}" },
    { method: "GET", path: "/{token}" },
    { method: "PUT", path: "/api/user/switcher/club/{clubId}" },
    { method: "GET", path: "/v1/club/list" },
    { method: "GET", path: "/v2/club/list" },
  ];
  const r = (m: string, path: string) => reachableEndpoints(eps, m, path).map((e) => e.path);

  it("by suffix when the base includes a literal prefix (/api)", () => {
    expect(r("PUT", "/user/switcher/club/{param}")).toEqual(["/api/user/switcher/club/{clubId}"]);
  });
  it("prefers the most specific match", () => {
    expect(r("GET", "/user/get/me")).toEqual(["/api/user/get/me"]);
  });
  it("a route made only of parameters is not resolved (avoids wildcard routes)", () => {
    expect(r("GET", "/{param}")).toEqual([]);
  });
  it("different prefixes that tie stay ambiguous", () => {
    expect(r("GET", "/club/list")).toEqual(["/v1/club/list", "/v2/club/list"]);
  });
  it("the prefix never contains parameters", () => {
    expect(r("GET", "/get/me")).toEqual(["/api/user/get/me"]);
    expect(reachableEndpoints([{ method: "GET", path: "/{tenant}/club/list" }], "GET", "/club/list")).toEqual([]);
  });
});

describe("tie-break by prefix learned from the dynamic base", () => {
  it("if a base's unambiguous calls reveal /api, it is used to choose between /api/login and /api/ulite/login", async () => {
    const r = await index(F("repos/prefix"), F("prefix-brain"));
    expect(r.edges.map((a) => [a.evidence, a.endpoint, a.origin])).toEqual([
      ["repo-client:src/api.ts#L3", "svc-api:GET:/api/users/{id}", "inferred"],
      ["repo-client:src/api.ts#L4", "svc-api:POST:/api/login", "inferred"],
    ]);
    expect(r.pending).toEqual([]);
  });
});

describe("merge: tests and duplicates", () => {
  const ep = (file: string, line: number) => ({ package: ".", method: "GET", path: "/health/live", file, line, request: null, response: null });
  const base = { parser: "ts", files: [], calls: [], tables: [], models: [], shapes: {}, authoritative: [] };
  it("discards endpoints from test files and keeps one per route", async () => {
    const { merge, isTestFile } = await import("../src/indexing.js");
    expect(isTestFile("src/metrics/metrics.test.ts")).toBe(true);
    expect(isTestFile("tests/Feature/UserTest.php")).toBe(true);
    expect(isTestFile("src/http/health.controller.ts")).toBe(false);
    const x = merge([{ ...base, endpoints: [ep("src/b.ts", 3), ep("src/metrics.test.ts", 1), ep("src/a.ts", 9)] } as never]);
    expect(x.endpoints.map((e) => `${e.file}#${e.line}`)).toEqual(["src/a.ts#9"]);
  });
});

describe("ts-parser: route helpers and Kysely", () => {
  let dir: string;
  beforeAll(async () => {
    const { mkdir, writeFile } = await import("node:fs/promises");
    dir = await mkdtemp(join(tmpdir(), "brain-ts-"));
    const w = async (p: string, t: string) => {
      await mkdir(dirname(join(dir, p)), { recursive: true });
      await writeFile(join(dir, p), t);
    };
    await w("package.json", JSON.stringify({ name: "x", dependencies: { axios: "1", kysely: "0.29.7", "react-router": "7" } }));
    await w(
      "src/api.ts",
      [
        'import axios from "axios";',
        'import { generatePath } from "react-router";',
        "const buildPath = generatePath;",
        'const EP = { doc: "/files/descargar/:fileId", grupos: "/grupos/find" } as const;',
        "const withId = (endpoint: string, id: string) => `${endpoint}/${id}`;",
        "export const a = (fileId: string) => axios.get(`${import.meta.env.VITE_API}${buildPath(EP.doc, { fileId })}`);",
        "export const b = (id: string) => axios.get(`${import.meta.env.VITE_API}${withId(EP.grupos, id)}`);",
        "",
      ].join("\n"),
    );
    await w(
      "src/repo.ts",
      [
        'import { sql } from "kysely";',
        "declare const db: any;",
        "const DESDE = sql`FROM zone_test w JOIN category c ON c.id = w.category_id`;",
        "export const contar = () => sql`SELECT COUNT(*) ${DESDE}`.execute(db);",
        'export const leer = () => db.selectFrom("order_tiene_items as pti").innerJoin("item as i", "i.id", "pti.item_id").selectAll().execute();',
        'export const escribir = () => db.insertInto("user_token").values({}).execute();',
        'export const delete = () => db.deleteFrom("payment").execute();',
        "",
      ].join("\n"),
    );
    // CTE declared in one fragment and used in another: `vp` is not a table.
    await w(
      "src/cte.ts",
      [
        'import { sql } from "kysely";',
        "declare const db: any;",
        "const ctes = () => sql`WITH vp AS (SELECT * FROM votes)`;",
        "const FROM_VP = sql`FROM vp`;",
        "export const q = () => sql`${ctes()} SELECT * ${FROM_VP}`.execute(db);",
        "",
      ].join("\n"),
    );
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("resolves routes built with helper functions and library builders", async () => {
    const x = await tsParser.extract(readRepo(dir));
    expect(x.calls.map((l) => `${l.method} ${l.url.path}`).sort()).toEqual(["GET /files/descargar/{fileId}", "GET /grupos/find/{param}"]);
  });

  it("extrae accesos a tablas de Kysely", async () => {
    const x = await tsParser.extract(readRepo(dir));
    expect(x.tables.map((t) => `${t.verb} ${t.model}`).sort()).toEqual([
      "reads_from category",
      "reads_from category",
      "reads_from item",
      "reads_from order_tiene_items",
      "reads_from votes",
      "reads_from zone_test",
      "reads_from zone_test",
      "writes_to payment",
      "writes_to user_token",
    ]);
    // The fragment counts where it is declared and also on the line where it is interpolated.
    expect(x.tables.filter((t) => t.model === "zone_test").map((t) => t.line)).toEqual([3, 4]);
  });
});

describe("ts-parser: internal structure (symbols, imports and invocations)", () => {
  let dir: string;
  beforeAll(async () => {
    const { mkdir, writeFile } = await import("node:fs/promises");
    dir = await mkdtemp(join(tmpdir(), "brain-layers-"));
    const w = async (p: string, t: string[]) => {
      await mkdir(dirname(join(dir, p)), { recursive: true });
      await writeFile(join(dir, p), t.join("\n") + "\n");
    };
    await w("package.json", [JSON.stringify({ name: "x", dependencies: { "@nestjs/common": "10" } })]);
    await w("src/payments/domain/payment.ts", ["export interface Payment { id: string }", "export type Status = 'ok' | 'error';", "export enum Medio { Card }"]);
    await w("src/payments/domain/limites.ts", [
      'import { Medio, type Status } from "./payment";',
      "export const MAXIMO = 10;",
      "export type Resultado = { status: Status };",
      "export const api = {",
      "  medio: Medio.Card,",
      "  cap: () => MAXIMO * 2,",
      "};",
      "export function create(): Resultado { return { status: 'ok' }; }",
    ]);
    await w("src/payments/domain/payment.port.ts", ['import type { Payment } from "./payment";', "export abstract class PaymentPort {", "  abstract save(p: Payment): Promise<void>;", "}"]);
    await w("src/payments/infrastructure/payment.repository.ts", [
      'import { PaymentPort } from "../domain/payment.port";',
      'import type { Payment } from "../domain/payment";',
      "export class PaymentRepository extends PaymentPort {",
      "  async save(p: Payment) {}",
      "}",
    ]);
    await w("src/payments/application/payment.service.ts", [
      'import { PaymentPort } from "../domain/payment.port";',
      "export class PaymentService {",
      "  constructor(private readonly repo: PaymentPort) {}",
      "  create() {",
      "    return this.repo.save({ id: '1' });",
      "  }",
      "}",
    ]);
    await w("src/payments/http/payment.controller.ts", [
      'import { Controller, Post } from "@nestjs/common";',
      'import { PaymentService } from "../application/payment.service";',
      '@Controller("payments")',
      "export class PaymentController {",
      "  constructor(private readonly svc: PaymentService) {}",
      "  @Post()",
      "  create() {",
      "    return this.svc.create();",
      "  }",
      "}",
    ]);
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("stores methods (name line), interfaces, types and enums with their range", async () => {
    const x = await tsParser.extract(readRepo(dir));
    const source = (r: string) => x.files.find((a) => a.path === r)!;
    expect(source("src/payments/domain/payment.ts").symbols.map((s) => `${s.type} ${s.name} ${s.line}-${s.end}`)).toEqual(["interface Payment 1-1", "type Status 2-2", "enum Medio 3-3"]);
    expect(source("src/payments/http/payment.controller.ts").symbols.map((s) => `${s.type} ${s.name} ${s.line}`)).toEqual(["class PaymentController 3", "method PaymentController.create 7"]);
    expect(x.endpoints[0]).toMatchObject({ file: "src/payments/http/payment.controller.ts", line: 6 });
  });

  it("records who names a repo type, interface, enum, class or constant, and constants as symbols", async () => {
    const x = await tsParser.extract(readRepo(dir));
    const source = (r: string) => x.files.find((a) => a.path === r)!;
    const refs = (r: string) => (source(r).references ?? []).map((y) => `${y.from} → ${y.symbol} L${y.line}`);
    expect(source("src/payments/domain/limites.ts").symbols.map((s) => `${s.type} ${s.name}`)).toEqual(["constant MAXIMO", "type Resultado", "object api", "method api.cap", "function create"]);
    // A type inside another, an enum in an object, a constant in an object method and a type in a signature.
    expect(refs("src/payments/domain/limites.ts")).toEqual(["Resultado → Status L3", "api → Medio L5", "api.cap → MAXIMO L6", "create → Resultado L8"]);
    // In an abstract method's signature, in inheritance and in constructor injection (which belongs to the class).
    expect(refs("src/payments/domain/payment.port.ts")).toEqual(["PaymentPort.save → Payment L3"]);
    expect(refs("src/payments/infrastructure/payment.repository.ts")).toEqual(["PaymentRepository → PaymentPort L3", "PaymentRepository.save → Payment L4"]);
    expect(refs("src/payments/http/payment.controller.ts")).toEqual(["PaymentController → PaymentService L5"]);
  });

  it("records repo imports and calls between methods; an abstract method goes to its implementation", async () => {
    const x = await tsParser.extract(readRepo(dir));
    const source = (r: string) => x.files.find((a) => a.path === r)!;
    expect(source("src/payments/http/payment.controller.ts").imports).toEqual(["src/payments/application/payment.service.ts"]);
    expect(source("src/payments/http/payment.controller.ts").invokes).toEqual([{ from: "PaymentController.create", file: "src/payments/application/payment.service.ts", symbol: "PaymentService.create", line: 8 }]);
    expect(source("src/payments/application/payment.service.ts").invokes).toEqual([
      { from: "PaymentService.create", file: "src/payments/infrastructure/payment.repository.ts", symbol: "PaymentRepository.save", line: 5 },
    ]);
  });
});

describe("ts-parser: indirect (events, queues, token injection) and unresolved calls", () => {
  let dir: string;
  beforeAll(async () => {
    const { mkdir, writeFile } = await import("node:fs/promises");
    dir = await mkdtemp(join(tmpdir(), "brain-indirectas-"));
    const w = async (p: string, t: string[]) => {
      await mkdir(dirname(join(dir, p)), { recursive: true });
      await writeFile(join(dir, p), t.join("\n") + "\n");
    };
    await w("package.json", [JSON.stringify({ name: "x", dependencies: { "@nestjs/common": "10" } })]);
    await w("src/mail.port.ts", ['export const MAIL = Symbol("MAIL");', "export interface MailPort {", "  send(a: string): void;", "}", "export interface Orphan {", "  nadie(): void;", "}"]);
    await w("src/smtp.mail.ts", ["export class SmtpMail {", "  send(a: string) {}", "}"]);
    await w("src/app.module.ts", ['import { MAIL } from "./mail.port";', 'import { SmtpMail } from "./smtp.mail";', "export const providers = [{ provide: MAIL, useExisting: SmtpMail }];"]);
    await w("src/jobs.ts", ['export const NOTICE_JOB = { name: "notice" };', "export const names = new Set<string>();"]);
    await w("src/notice.service.ts", [
      'import { Inject } from "@nestjs/common";',
      'import { MAIL, type MailPort, type Orphan } from "./mail.port";',
      'import { NOTICE_JOB, names } from "./jobs";',
      "export class NoticeService {",
      "  constructor(@Inject(MAIL) private readonly mail: MailPort, private readonly queue: any, private readonly bus: any, private readonly h: Orphan) {}",
      "  onModuleInit(registry: { register(k: unknown, h: unknown): void }) {",
      '    registry.register(NOTICE_JOB, { handle: (p: { to: string }) => this.mandar(p.a), failureMessage: () => "x" });',
      "  }",
      "  request(a: string) {",
      "    this.queue.enqueue(NOTICE_JOB, { a });",
      '    this.bus.emit("user.created", { a });',
      "    names.add(a);",
      "  }",
      "  mandar(a: string) {",
      "    this.mail.send(a);",
      "    this.h.nadie();",
      "  }",
      "}",
    ]);
    await w("src/routes.ts", ['import { applyDecorators, HttpCode, Put } from "@nestjs/common";', "export const MiPut = (path?: string) => applyDecorators(Put(path), HttpCode(200));", 'export function Fixed() { return Put("fixed"); }']);
    await w("src/session.controller.ts", [
      'import { Controller } from "@nestjs/common";',
      'import { MiPut, Fixed } from "./routes";',
      '@Controller("api")',
      "export class SessionController {",
      '  @MiPut("login")',
      "  login() {}",
      "  @Fixed()",
      "  other() {}",
      "}",
    ]);
    await w("src/escucha.ts", ['import { OnEvent } from "@nestjs/event-emitter";', "export class Escucha {", '  @OnEvent("user.created")', "  alCreate() {}", "}"]);
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("a custom decorator that wraps a Nest route one counts as an endpoint", async () => {
    const x = await tsParser.extract(readRepo(dir));
    expect(x.endpoints.filter((e) => e.method === "PUT").map((e) => `${e.method} ${e.path} L${e.line}`).sort()).toEqual(["PUT /api/fixed L7", "PUT /api/login L5"]);
  });

  it("publishing with a key calls, deferred, whoever subscribes with the same one; @Inject(TOKEN) goes to the bound class", async () => {
    const x = await tsParser.extract(readRepo(dir));
    const source = (r: string) => x.files.find((a) => a.path === r)!;
    expect(source("src/notice.service.ts").invokes).toEqual([
      { from: "NoticeService.mandar", file: "src/mail.port.ts", symbol: "Orphan.nadie", line: 16 },
      { from: "NoticeService.mandar", file: "src/smtp.mail.ts", symbol: "SmtpMail.send", line: 15 },
      { from: "NoticeService.onModuleInit", file: "src/notice.service.ts", symbol: "NoticeService.mandar", line: 7 },
      { from: "NoticeService.request", file: "src/escucha.ts", symbol: "Escucha.alCreate", line: 11, via: '"user.created"' },
      { from: "NoticeService.request", file: "src/notice.service.ts", symbol: "NoticeService.mandar", line: 10, via: "NOTICE_JOB" },
    ]);
    // `any` and an interface without an implementation: they are recorded; `Set.add` (from the standard library) is
    // not.
    expect(source("src/notice.service.ts").unresolved).toEqual([
      { from: "NoticeService.request", line: 10, call: "this.queue.enqueue" },
      { from: "NoticeService.request", line: 11, call: "this.bus.emit" },
      { from: "NoticeService.mandar", line: 16, call: "this.h.nadie" },
    ]);
  });
});

describe("ts-parser: request and response types in Nest", () => {
  let dir: string;
  beforeAll(async () => {
    const { mkdir, writeFile } = await import("node:fs/promises");
    dir = await mkdtemp(join(tmpdir(), "brain-types-"));
    const w = async (p: string, t: string[]) => {
      await mkdir(dirname(join(dir, p)), { recursive: true });
      await writeFile(join(dir, p), t.join("\n") + "\n");
    };
    await w("package.json", [JSON.stringify({ name: "x", dependencies: { "@nestjs/common": "10" } })]);
    await w("src/appointment.ts", [
      "export interface Appointment { id: string; day: string }",
      "export class CreateAppointmentDto {",
      "  day: string;",
      "  note?: string;",
      "  private internal: number;",
      "}",
      "export declare const FormBody: () => ParameterDecorator;",
    ]);
    await w("src/appointment.service.ts", [
      'import type { Appointment } from "./appointment";',
      "export class AppointmentService {",
      "  async create(): Promise<Appointment> { return { id: '1', day: 'lunes' }; }",
      "  list(): Array<Appointment> { return []; }",
      "  map(): Promise<Record<string, unknown>> { return Promise.resolve({}); }",
      "  status(active: boolean) { return { ok: true, message: 'ready', active }; }",
      "  mixto(x: boolean) { if (x) return 1; return this.list(); }",
      "}",
    ]);
    await w("src/appointment.controller.ts", [
      'import { Body, Controller, Get, Post, Query } from "@nestjs/common";',
      'import { CreateAppointmentDto, FormBody } from "./appointment";',
      'import { AppointmentService } from "./appointment.service";',
      '@Controller("appointments")',
      "export class AppointmentController {",
      "  constructor(private readonly svc: AppointmentService) {}",
      "  @Post()",
      "  create(@Body() dto: CreateAppointmentDto) { return this.svc.create(); }",
      '  @Post("form")',
      "  porFormulario(@FormBody() dto: CreateAppointmentDto) { return this.svc.create(); }",
      "  @Get()",
      "  async list() { return await this.svc.list(); }",
      '  @Get("map")',
      "  map() { return this.svc.map(); }",
      '  @Get("status")',
      "  status() { return this.svc.status(true); }",
      '  @Get("health")',
      "  health() { return { ok: true, version: 2 }; }",
      '  @Get("ramas")',
      "  ramas(@Query(\"desde\") desde: string, @Query(\"limite\") limite?: number) { if (!desde) return { ok: false, reason: \"falta\" }; return { ok: true, total: 3 }; }",
      '  @Get("filtrar")',
      "  filtrar(@Query() filter: CreateAppointmentDto) { return this.svc.list(); }",
      '  @Get("mixto")',
      "  mixto() { return this.svc.mixto(true); }",
      "}",
    ]);
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("without an annotated return type it follows delegation; the body also arrives through a custom decorator", async () => {
    const x = await tsParser.extract(readRepo(dir));
    expect(x.endpoints.map((e) => `${e.method} ${e.path}: ${e.request} → ${e.response}${e.query ? ` ?${e.query}` : ""}`).sort()).toEqual([
      "GET /appointments/filtrar: null → Appointment[] ?CreateAppointmentDto",
      "GET /appointments/health: null → AppointmentController.health:response",
      "GET /appointments/map: null → Record<string, unknown>",
      "GET /appointments/mixto: null → null",
      "GET /appointments/ramas: null → AppointmentController.ramas:response ?AppointmentController.ramas:query",
      "GET /appointments/status: null → AppointmentService.status:response",
      "GET /appointments: null → Appointment[]",
      "POST /appointments/form: CreateAppointmentDto → Appointment",
      "POST /appointments: CreateAppointmentDto → Appointment",
    ]);
    const shapes = x.shapes[""]!;
    expect(shapes["CreateAppointmentDto"]).toEqual({ day: "string", note: "string | undefined" });
    expect(shapes["AppointmentController.health:response"]).toEqual({ ok: "boolean", version: "number" });
    // Two `return` statements with object literals: a single shape; what is not in both carries `?`.
    expect(shapes["AppointmentController.ramas:response"]).toEqual({ ok: "boolean", "reason?": "string", "total?": "number" });
    expect(shapes["AppointmentController.ramas:query"]).toEqual({ desde: "string", "limite?": "number" });
    expect(shapes["AppointmentService.status:response"]).toEqual({ active: "boolean", message: "string", ok: "boolean" });
  });
});

describe("sqlTables (Kysely sql`…`)", () => {
  it("writes, reads, quotes and schema; ignores CTEs and function FROMs", async () => {
    const { sqlTables } = await import("../src/ts-parser.js");
    const r = (s: string) => sqlTables(s).map((x) => `${x.verb} ${x.table} +${x.hops}`);
    expect(r("\n  UPDATE `user` SET api_token = NULL\n  WHERE id = ?")).toEqual(["writes_to user +1"]);
    expect(r("SELECT the_value FROM mockup m JOIN app.club c ON c.id = m.club_id")).toEqual(["reads_from mockup +0", "reads_from club +0"]);
    expect(r("DELETE FROM payment WHERE id = ?")).toEqual(["writes_to payment +0"]);
    expect(r("INSERT INTO invoice (a) SELECT a FROM payment")).toEqual(["writes_to invoice +0", "reads_from payment +0"]);
    expect(r("WITH ult AS (SELECT * FROM payment) SELECT EXTRACT(YEAR FROM date) FROM ult")).toEqual(["reads_from payment +0"]);
    expect(r("INSERT INTO top (a, b) VALUES (?, ?) ON DUPLICATE KEY UPDATE b = VALUES(b)")).toEqual(["writes_to top +0"]);
  });
});

describe("ts-parser: front-end screens and navigation", () => {
  let dir: string;
  beforeAll(async () => {
    const { mkdir, writeFile } = await import("node:fs/promises");
    dir = await mkdtemp(join(tmpdir(), "brain-front-"));
    const w = async (p: string, t: string[]) => {
      await mkdir(dirname(join(dir, p)), { recursive: true });
      await writeFile(join(dir, p), t.join("\n"));
    };
    await w("package.json", ['{ "name": "front", "dependencies": { "react-router": "7.0.0" } }']);
    await w("src/routes.ts", ['export const ROUTES = { login: "/login", home: "/", profile: "/profile/:id" } as const;']);
    await w("src/lib.tsx", [
      "export declare function Navigate(p: any): any;",
      "export declare function Link(p: any): any;",
      "export declare function useNavigate(): (to: string) => void;",
      "export declare function memo<T>(f: T): T;",
      "export const lazyScreen = (load: () => Promise<any>, pick: (m: any) => any) => async () => ({ Component: pick(await load()) });",
    ]);
    await w("src/api.ts", ["export const api = { login: (u: string) => fetch(`/api/login?u=${u}`) };"]);
    await w("src/Profile.tsx", ["export function Profile() { return null; }"]);
    await w("src/Login.tsx", [
      'import { memo, useNavigate, Link } from "./lib";',
      'import { ROUTES } from "./routes";',
      'import { api } from "./api";',
      "function Formulario(p: { onOk: () => void }) { api.login(\"x\"); p.onOk(); return null; }",
      "export const Login = memo(() => {",
      "  const navigate = useNavigate();",
      "  return <div><Formulario onOk={() => navigate(ROUTES.home)} /><Link to={`/profile/${7}`} /></div>;",
      "});",
    ]);
    await w("src/router.tsx", [
      'import { Navigate, lazyScreen } from "./lib";',
      'import { ROUTES } from "./routes";',
      'import { Login } from "./Login";',
      "function RequireAuth() { return <Navigate to={ROUTES.login} replace />; }",
      "function Shell() { return null; }",
      "const MENU = [{ path: ROUTES.profile, title: \"Profile\" }];",
      "export const routes = [",
      "  { element: <RequireAuth />, children: [",
      "    { path: ROUTES.home, element: <Shell />, children: [",
      '      { path: "profile/:id", lazy: lazyScreen(() => import("./Profile"), (m) => m.Profile) },',
      "    ] },",
      "  ] },",
      "  { path: ROUTES.login, element: <Login /> },",
      "];",
    ]);
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("routes with their component (direct, memo or lazy), nested paths and what wraps them", async () => {
    const x = await tsParser.extract(readRepo(dir));
    const p = x.screens.map((s) => `${s.path} ${s.component?.symbol} [${s.wrappedIn.map((e) => e.symbol).join(">")}] L${s.line}`).sort();
    expect(p).toEqual(["/login Login [] L13", "/profile/{id} Profile [RequireAuth>Shell] L10"]);
  });

  it("navigations: navigate, links, guard redirects and menu items", async () => {
    const x = await tsParser.extract(readRepo(dir));
    const n = x.navigations.map((v) => `${v.type} ${v.path} ${v.from} ${v.file}#L${v.line}`).sort();
    expect(n).toEqual([
      "link /profile/{id} null src/router.tsx#L6",
      "link /profile/{param} Login src/Login.tsx#L7",
      "navigate / Login src/Login.tsx#L7",
      "redirect /login RequireAuth src/router.tsx#L4",
    ]);
  });

  it("a component wrapped in memo is a symbol and drawing <X /> counts as calling it", async () => {
    const x = await tsParser.extract(readRepo(dir));
    const login = x.files.find((a) => a.path === "src/Login.tsx")!;
    expect(login.symbols.map((s) => s.name)).toContain("Login");
    expect(login.invokes?.filter((i) => i.from === "Login").map((i) => i.symbol)).toContain("Formulario");
  });
});

describe("ts-parser: Vue 3 with vue-router and single-file components", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "brain-vue-"));
    const w = async (p: string, t: string[]) => {
      await mkdir(dirname(join(dir, p)), { recursive: true });
      await writeFile(join(dir, p), t.join("\n"));
    };
    await w("package.json", ['{ "name": "web", "dependencies": { "vue": "3.4.0", "vue-router": "4.3.0", "axios": "1.6.0" } }']);
    await w("src/api/http.ts", ['import axios from "axios";', "export const http = axios.create({ baseURL: import.meta.env.VITE_API_URL });"]);
    await w("src/api/bookings.ts", ['import { http } from "./http";', "export const bookingsApi = {", "  list: () => http.get(`/bookings`),", "  create: (r: unknown) => http.post(`/bookings`, r),", "};"]);
    await w("src/router/index.ts", [
      'import { createRouter, createWebHistory } from "vue-router";',
      'import Home from "../views/Home.vue";',
      "export const router = createRouter({ history: createWebHistory(), routes: [",
      '  { path: "/", name: "home", component: Home },',
      '  { path: "/bookings", component: () => import("../views/BookingsView.vue"), children: [',
      '    { path: ":id", name: "detail", component: () => import("../views/bookings/index.vue") },',
      "  ] },",
      "] });",
    ]);
    await w("src/views/Home.vue", ["<template>", '  <router-link to="/bookings">Book</router-link>', '  <router-link :to="`/bookings/${r.id}`">Ver</router-link>', "  <router-link :to=\"{ name: 'detail', params: { id: 1 } }\">Detail</router-link>", "</template>", '<script setup lang="ts">', "const x = 1;", "</script>"]);
    await w("src/views/BookingsView.vue", [
      "<template>",
      '  <button @click="$router.push(\'/bookings/1\')">Ver</button>',
      "</template>",
      '<script setup lang="ts">',
      'import { onMounted } from "vue";',
      'import { bookingsApi } from "../api/bookings";',
      'import { useRouter } from "vue-router";',
      "const router = useRouter();",
      'const load = async () => { await bookingsApi.list(); router.push({ name: "home" }); };',
      "onMounted(() => load());",
      "</script>",
    ]);
    await w("src/views/bookings/index.vue", ["<script setup>", 'import { bookingsApi } from "../../api/bookings";', "bookingsApi.create({});", "</script>"]);
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("screens with their .vue component, template navigations and calls from the script", () => {
    const x = tsParser.extract(readRepo(dir)) as Extraction;
    expect(x.screens.find((p) => p.path === "/bookings/{id}")!.wrappedIn).toEqual([{ file: "src/views/BookingsView.vue", symbol: "BookingsView" }]);
    expect(x.screens.map((p) => `${p.path} ${p.component?.file}#${p.component?.symbol}`).sort()).toEqual([
      "/ src/views/Home.vue#Home",
      // `/reservas` has children: it is the layout that wraps them, not a screen.
      "/bookings/{id} src/views/bookings/index.vue#bookingsIndex",
    ]);
    expect(x.navigations.map((n) => `${n.file}#${n.line} ${n.from} ${n.path} ${n.type}`).sort()).toEqual([
      "src/views/BookingsView.vue#2 BookingsView /bookings/1 navigate",
      "src/views/BookingsView.vue#9 load / navigate",
      "src/views/Home.vue#2 Home /bookings link",
      "src/views/Home.vue#3 Home /bookings/{id} link",
      "src/views/Home.vue#4 Home /bookings/{id} link",
    ]);
    expect(x.calls.map((l) => `${l.file}#${l.line} ${l.method} ${l.url.text}`).sort()).toEqual(["src/api/bookings.ts#3 GET ${env:VITE_API_URL}/bookings", "src/api/bookings.ts#4 POST ${env:VITE_API_URL}/bookings"]);
    // The component reaches the function that calls the API.
    const view = x.files.find((a) => a.path === "src/views/BookingsView.vue")!;
    expect(view.language).toBe("vue");
    expect(view.invokes?.map((i) => `${i.from} → ${i.file}#${i.symbol}`).sort()).toEqual(["BookingsView → src/views/BookingsView.vue#load", "load → src/api/bookings.ts#bookingsApi.list"]);
    expect(x.files.find((a) => a.path === "src/views/bookings/index.vue")!.invokes?.map((i) => `${i.from} → ${i.symbol}`)).toEqual(["bookingsIndex → bookingsApi.create"]);
  });
});

describe("ts-parser: pantallas de React Router v5", () => {
  let dir: string;
  beforeAll(async () => {
    const { mkdir, writeFile } = await import("node:fs/promises");
    dir = await mkdtemp(join(tmpdir(), "brain-front-v5-"));
    const w = async (p: string, t: string[]) => {
      await mkdir(dirname(join(dir, p)), { recursive: true });
      await writeFile(join(dir, p), t.join("\n"));
    };
    await w("package.json", ['{ "name": "front", "dependencies": { "react-router-dom": "5.3.4" } }']);
    await w("src/lib.tsx", [
      "export declare function Route(p: any): any;",
      "export declare function Switch(p: any): any;",
      "export declare function Redirect(p: any): any;",
      "export declare function lazy<T>(f: () => Promise<{ default: T }>): T;",
    ]);
    await w("src/pages/Login.tsx", ["export default function Login() { return null; }"]);
    await w("src/pages/Club.tsx", ["export default function Club() { return null; }"]);
    await w("src/pages/Payment.tsx", ["export default function Payment() { return null; }"]);
    await w("src/pages/Panel.tsx", ["export function Panel() { return null; }"]);
    await w("src/pages/Users.tsx", ["export function Users() { return null; }"]);
    await w("src/LayoutRoute.tsx", [
      'import { Route } from "./lib";',
      "export default function LayoutRoute(p: any) { return <Route {...p} />; }",
    ]);
    await w("src/App.tsx", [
      'import { Route, Switch, Redirect, lazy } from "./lib";',
      'import LayoutRoute from "./LayoutRoute";',
      'import { Panel } from "./pages/Panel";',
      'import { Users } from "./pages/Users";',
      'const Login = lazy (() => import ("./pages/Login"));',
      'const Club = lazy(() => import("./pages/Club"));',
      'const Payment = lazy(() => import("./pages/Payment"));',
      "export function App() {",
      "  return <Switch>",
      '    <Route exact path="/" render={() => <Redirect to="/login" />} />',
      '    <LayoutRoute exact path="/login" component={Login} />',
      '    <Route exact path="/club/:id">',
      "      <Club />",
      "    </Route>",
      '    <Route path="/payment" render={() => <Payment />} />',
      '    <Route path="/admin">',
      "      <Panel>",
      '        <Route exact path="/admin/users" component={Users} />',
      "      </Panel>",
      "    </Route>",
      "  </Switch>;",
      "}",
    ]);
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("component as a child, by render or lazy-loaded; own wrappers; no redirects or layouts as screens", async () => {
    const x = await tsParser.extract(readRepo(dir));
    const p = x.screens.map((s) => `${s.path} ${s.component?.symbol} ${s.component?.file} [${s.wrappedIn.map((e) => e.symbol).join(">")}] L${s.line}`).sort();
    expect(p).toEqual([
      "/admin/users Users src/pages/Users.tsx [Panel] L18",
      "/club/{id} Club src/pages/Club.tsx [] L12",
      "/login Login src/pages/Login.tsx [LayoutRoute] L11",
      "/payment Payment src/pages/Payment.tsx [] L15",
    ]);
  });
});

describe("ts-parser: pantallas de React Navigation", () => {
  let dir: string;
  beforeAll(async () => {
    const { mkdir, writeFile } = await import("node:fs/promises");
    dir = await mkdtemp(join(tmpdir(), "brain-front-rn-"));
    const w = async (p: string, t: string[]) => {
      await mkdir(dirname(join(dir, p)), { recursive: true });
      await writeFile(join(dir, p), t.join("\n"));
    };
    await w("package.json", ['{ "name": "app", "dependencies": { "@react-navigation/native-stack": "7.0.0" } }']);
    await w("src/lib.tsx", [
      "export declare const Stack: { Navigator(p: any): any; Screen(p: any): any };",
      "export declare function useNavigation(): { navigate(n: any, p?: any): void; reset(s: any): void; push(n: string): void };",
    ]);
    await w("src/features/home/HomeScreen.tsx", [
      'import { useNavigation } from "../../lib";',
      "export function HomeScreen() {",
      "  const navigation = useNavigation();",
      '  navigation.navigate("profileScreen", { id: 1 });',
      '  navigation.navigate({ name: "settingsScreen" });',
      "  return null;",
      "}",
    ]);
    await w("src/features/home/index.ts", ['export { HomeScreen } from "./HomeScreen";']);
    await w("src/features/profile/ProfileScreen.tsx", [
      'import { useNavigation } from "../../lib";',
      "export default function ProfileScreen() {",
      "  const navigation = useNavigation();",
      '  navigation.reset({ index: 0, routes: [{ name: "homeScreen" }] });',
      "  return null;",
      "}",
    ]);
    await w("src/features/settings/Settings.tsx", ["export function Settings(p: any) { return null; }"]);
    await w("src/navigation/HomeStack.tsx", [
      'import { Stack } from "../lib";',
      'import { HomeScreen } from "../features/home";',
      'import ProfileScreen from "../features/profile/ProfileScreen";',
      'import { Settings } from "../features/settings/Settings";',
      "export function HomeStack() {",
      "  return <Stack.Navigator>",
      '    <Stack.Screen name="homeScreen" component={HomeScreen} />',
      '    <Stack.Screen name="profileScreen" component={ProfileScreen as any} />',
      '    <Stack.Screen name="settingsScreen">{(props) => <Settings {...props} />}</Stack.Screen>',
      "  </Stack.Navigator>;",
      "}",
    ]);
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("each Screen is a /<name> screen with its real component, even if it comes from a barrel or a child function", async () => {
    const x = await tsParser.extract(readRepo(dir));
    const p = x.screens.map((s) => `${s.path} ${s.component?.symbol} ${s.component?.file} L${s.line}`).sort();
    expect(p).toEqual([
      "/homeScreen HomeScreen src/features/home/HomeScreen.tsx L7",
      "/profileScreen ProfileScreen src/features/profile/ProfileScreen.tsx L8",
      "/settingsScreen Settings src/features/settings/Settings.tsx L9",
    ]);
  });

  it("navigations by name: navigate(name), navigate({ name }) and reset({ routes })", async () => {
    const x = await tsParser.extract(readRepo(dir));
    const n = x.navigations.map((v) => `${v.type} ${v.path} ${v.from} ${v.file}#L${v.line}`).sort();
    expect(n).toEqual([
      "navigate /profileScreen HomeScreen src/features/home/HomeScreen.tsx#L4",
      "navigate /settingsScreen HomeScreen src/features/home/HomeScreen.tsx#L5",
      "redirect /homeScreen ProfileScreen src/features/profile/ProfileScreen.tsx#L4",
    ]);
  });
});

describe("events and queues: from the code to the contract and the graph", () => {
  let dir: string, brain: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "brain-eventos-"));
    brain = join(dir, "brain");
    const repo = join(dir, "avisos");
    const w = async (base: string, path: string, lines: string[]) => {
      await mkdir(dirname(join(base, path)), { recursive: true });
      await writeFile(join(base, path), lines.join("\n") + "\n");
    };
    const page = (id: string, type: string, extra: string[] = []) => ["---", `id: ${id}`, `type: ${type}`, `name: ${id}`, `summary: ${id}.`, ...extra, "---", `# ${id}`];
    await w(brain, "technology/repo-avisos.md", page("repo-avisos", "repo"));
    await w(brain, "technology/svc-avisos.md", page("svc-avisos", "svc", ["lives_in: [repo-avisos]"]));
    await w(brain, "technology/queue-turno-creado.md", page("queue-turno-creado", "queue", ['aliases: ["turno.creado"]']));
    await w(repo, "package.json", ['{ "name": "avisos", "dependencies": { "@nestjs/common": "10" } }']);
    await w(repo, "src/turno.controller.ts", [
      'import { Controller, Post } from "@nestjs/common";',
      'import { TurnoService } from "./turno.service";',
      '@Controller("turnos")',
      "export class TurnoController {",
      "  constructor(private readonly turnos: TurnoService) {}",
      "  @Post()",
      "  crear() { return this.turnos.crear(); }",
      "}",
    ]);
    await w(repo, "src/turno.service.ts", [
      'import { RECORDATORIO } from "./claves";',
      "export class TurnoService {",
      "  constructor(private readonly bus: { emit(k: string, p: unknown): void; send(k: string): void }, private readonly vistos: Set<string>) {}",
      "  crear() {",
      '    this.bus.emit("turno.creado", { id: 1 });',
      "    this.bus.emit(RECORDATORIO, {});",
      '    this.bus.send("sin.suscriptor");',
      '    this.vistos.add("no.es.evento");',
      "    this.bus.emit(String(Date.now()), {});",
      "    const local = this.vistos.size > 0 ? 'to' : 'b';",
      "    this.bus.emit(local, {});",
      "    return true;",
      "  }",
      "}",
    ]);
    await w(repo, "src/claves.ts", ['export const RECORDATORIO = "turno.recordatorio";']);
    await w(repo, "src/escucha.ts", ['import { OnEvent } from "@nestjs/event-emitter";', "export class Escucha {", '  @OnEvent("turno.creado")', "  alCrear() {}", "}"]);
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("the contract lists what it publishes and consumes; with a queue page, the service and the endpoint stay joined to it", async () => {
    const r = await index(join(dir, "avisos"), brain);
    const contract = r.contracts.find((c) => c.svc === "svc-avisos")!;
    // `send` without a subscriber, `Set.add` and a key that is a loose variable are not events; the constant is
    // resolved to its value.
    expect(contract.events.map((e) => `${e.direction} ${e.name} → ${e.queue} @ ${e.evidence}`)).toEqual([
      "consumes turno.creado → queue-turno-creado @ repo-avisos:src/escucha.ts#L3",
      "publishes turno.creado → queue-turno-creado @ repo-avisos:src/turno.service.ts#L5",
      "publishes turno.recordatorio → null @ repo-avisos:src/turno.service.ts#L6",
    ]);
    expect(r.edges.filter((a) => a.to === "queue-turno-creado").map((a) => `${a.from} ${a.verb} ${a.evidence}`)).toEqual([
      "svc-avisos consumes_from repo-avisos:src/escucha.ts#L3",
      "svc-avisos publishes_to repo-avisos:src/turno.service.ts#L5",
    ]);
    await writeIndex(brain, r);
    await compileDir(brain);
    const g = JSON.parse(await readFile(join(brain, "_build/graph.json"), "utf8")) as { edges: Array<{ from: string; verb: string; to: string }> };
    expect(g.edges.filter((e) => e.to === "queue-turno-creado").map((e) => `${e.from} ${e.verb}`)).toEqual([
      "svc-avisos consumes_from",
      "svc-avisos publishes_to",
      "svc-avisos:POST:/turnos publishes_to",
    ]);
  });
});

describe("schema-parser: tables, columns and foreign keys from DDL in any file", () => {
  let dir: string, brain: string, repo: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "brain-esquema-"));
    brain = join(dir, "brain");
    repo = join(dir, "agenda");
    const w = async (base: string, path: string, lines: string[]) => {
      await mkdir(dirname(join(base, path)), { recursive: true });
      await writeFile(join(base, path), lines.join("\n") + "\n");
    };
    const page = (id: string, type: string, extra: string[] = []) => ["---", `id: ${id}`, `type: ${type}`, `name: ${id}`, `summary: ${id}.`, ...extra, "---", `# ${id}`];
    await w(brain, "technology/repo-agenda.md", page("repo-agenda", "repo"));
    await w(brain, "technology/table-appointment.md", page("table-appointment", "table", ["aliases: [appointment]"]));
    await w(brain, "technology/table-patient.md", page("table-patient", "table", ["aliases: [patient]"]));
    // The page uses the class name; the physical table, snake_case.
    await w(brain, "technology/table-salaespera.md", page("table-salaespera", "table", ["aliases: [RoomEspera]"]));
    await w(repo, "db/002_room.sql", ["CREATE TABLE room_espera (id INT PRIMARY KEY, capacidad INT);"]);
    await w(repo, "db/001_inicial.sql", [
      "CREATE TABLE patient (",
      "  id INT NOT NULL AUTO_INCREMENT,",
      "  name VARCHAR(120) NOT NULL,",
      "  apodo VARCHAR(40),",
      "  PRIMARY KEY (id)",
      ");",
      "CREATE TABLE IF NOT EXISTS `appointment` (",
      "  `id` BIGINT PRIMARY KEY,",
      "  `patient_id` INT NOT NULL,",
      "  `start` TIMESTAMP WITH TIME ZONE NOT NULL,",
      "  `importe` DECIMAL(10, 2),",
      "  CONSTRAINT fk_appointment_patient FOREIGN KEY (`patient_id`) REFERENCES `patient` (`id`)",
      ");",
      "CREATE TABLE borrador (id INT);",
      "CREATE TABLE copy AS SELECT * FROM appointment;",
    ]);
    // Migration in another language: the SQL goes inside strings.
    await w(repo, "migrations/Version002.php", [
      "<?php",
      "final class Version002 {",
      "  public function up($schema): void {",
      "    $this->addSql('ALTER TABLE patient ADD email VARCHAR(255) DEFAULT NULL, DROP apodo');",
      "    $this->addSql('ALTER TABLE appointment ADD room_id INT NOT NULL');",
      "    $this->addSql('DROP TABLE borrador');",
      "  }",
      "  // El rollback deshace lo de up(): no es el esquema vigente.",
      "  public function down($schema): void {",
      "    $this->addSql('ALTER TABLE patient DROP email, ADD apodo VARCHAR(40)');",
      "    $this->addSql('DROP TABLE appointment');",
      "  }",
      "}",
    ]);
    // The same with JavaScript migrations: `down` as a method or as a property.
    await w(repo, "migrations/Version003.js", [
      "module.exports = {",
      "  up: async (q) => { await q.sequelize.query('ALTER TABLE appointment ADD room_name VARCHAR(80)'); },",
      "  down: async (q) => { await q.sequelize.query('DROP TABLE patient'); },",
      "};",
    ]);
    await w(repo, "migrations/Version004.ts", [
      "export class Note {",
      "  async up(q: Runner): Promise<void> { await q.query(`ALTER TABLE appointment ADD note TEXT`); }",
      "  async down(q: Runner): Promise<void> {",
      "    await q.query(`ALTER TABLE appointment DROP note`);",
      "    await q.query(`DROP TABLE appointment`);",
      "  }",
      "}",
    ]);
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("applies CREATE, ALTER and DROP in order and leaves the final schema; rollbacks (down) do not count", () => {
    const x = schemaParser.extract(readRepo(repo)) as Extraction;
    const text = (x.schema ?? []).map((t) => `${t.table} @ ${t.file}#L${t.line}: ${t.columns.map((c) => `${c.name} ${c.type}${c.pk ? " pk" : ""}${c.nullable ? " null" : ""}`).join(" | ")}`);
    expect(text).toEqual([
      "appointment @ db/001_inicial.sql#L7: id bigint pk | patient_id int | start timestamp with time zone | importe decimal(10, 2) null | room_id int | room_name varchar(80) null | note text null",
      "patient @ db/001_inicial.sql#L1: id int pk | name varchar(120) | email varchar(255) null",
      "room_espera @ db/002_room.sql#L1: id int pk | capacidad int null",
    ]);
    expect(x.schema!.find((t) => t.table === "appointment")!.fks).toEqual([{ columns: ["patient_id"], table: "patient", refColumns: ["id"], file: "db/001_inicial.sql", line: 12 }]);
  });

  it("in the graph: columns in the table, the foreign key as a dependency, and lookup by column", async () => {
    await writeIndex(brain, await index(repo, brain));
    const { outputs } = await compileDir(brain);
    const g = outputs.graph;
    expect((g.nodes.find((n) => n.id === "table-appointment")!.attributes["columns"] as Array<{ name: string }>).map((c) => c.name)).toEqual(["id", "patient_id", "start", "importe", "room_id", "room_name", "note"]);
    expect((g.nodes.find((n) => n.id === "table-salaespera")!.attributes["columns"] as Array<{ name: string }>).map((c) => c.name)).toEqual(["id", "capacidad"]);
    expect(g.edges.filter((e) => e.from === "table-appointment").map((e) => `${e.verb} ${e.to} (${e.data}) ${e.evidence}`)).toEqual(["depends_on table-patient (patient_id → id) repo-agenda:db/001_inicial.sql#L12"]);
    const ctx = await loadContext(brain);
    expect(findNode(ctx, { text: "room_id" }).nodes.map((n) => `${n.id} ${n.match}`)).toEqual(["table-appointment column"]);
    // Changing the referenced table reaches the one that references it, and the impact brings the columns.
    const imp = impactOf(ctx, { piece: "table-patient" }) as { columns: string[]; technical: Array<{ id: string }> };
    expect(imp.columns).toEqual(["id int pk", "name varchar(120)", "email varchar(255) null"]);
    expect(imp.technical.map((t) => t.id)).toContain("table-appointment");
  });
});

describe("infra-parser: images, compose, pipelines, variables and proxy", () => {
  let dir: string, brain: string, repo: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "brain-infra-"));
    brain = join(dir, "brain");
    repo = join(dir, "agenda");
    const w = async (base: string, path: string, lines: string[]) => {
      await mkdir(dirname(join(base, path)), { recursive: true });
      await writeFile(join(base, path), lines.join("\n") + "\n");
    };
    const page = (id: string, type: string, extra: string[] = []) => ["---", `id: ${id}`, `type: ${type}`, `name: ${id}`, `summary: ${id}.`, ...extra, "---", `# ${id}`];
    await w(brain, "technology/repo-agenda.md", page("repo-agenda", "repo"));
    await w(brain, "technology/svc-agenda.md", page("svc-agenda", "svc", ["aliases: [api]", "lives_in: [repo-agenda]"]));
    await w(brain, "technology/db-agenda.md", page("db-agenda", "db", ["aliases: [db]"]));
    await w(repo, "package.json", ['{ "name": "agenda" }']);
    await w(repo, "Dockerfile", ["ARG BASE=node:22", "FROM ${BASE} AS build", "RUN npm ci", "FROM build AS pruebas", "FROM node:22-slim", "WORKDIR /app", "EXPOSE 3000", 'CMD ["node", "dist/main.js"]']);
    await w(repo, "docker-compose.yml", [
      "services:",
      "  api:",
      "    build: .",
      "    ports:",
      '      - "3000:3000"',
      "    depends_on: [db, cache]",
      "    environment:",
      "      DATABASE_URL: postgres://usuario:clave-de-compose@db/agenda",
      "  db:",
      "    image: postgres:16",
      "  cache:",
      "    image: redis:7",
    ]);
    await w(repo, ".env.example", ["# example", "DATABASE_URL=postgres://localhost/agenda", "export JWT_SECRET=change", "", "PORT=3000"]);
    await w(repo, ".env", ["JWT_SECRET=valor-real-que-no-debe-salir"]);
    await w(repo, "bitbucket-pipelines.yml", [
      "definitions:",
      "  steps:",
      "    - step: &check",
      "        name: Check",
      "        script:",
      "          - npm test",
      "pipelines:",
      "  branches:",
      "    main:",
      "      - step: *check",
      "      - step:",
      "          name: Publicar",
      "          deployment: production",
      "          script:",
      "            - ./deploy.sh",
    ]);
    await w(repo, ".github/workflows/ci.yml", ["name: CI", "on: [push, pull_request]", "jobs:", "  test:", "    runs-on: ubuntu-latest", "    steps:", "      - uses: actions/checkout@v4", "      - name: Tests", "        run: npm test"]);
    await w(repo, ".gitlab-ci.yml", ["stages: [deploy]", ".base:", "  script: [echo no]", "desplegar:", "  stage: deploy", "  environment: staging", "  script:", "    - ./deploy.sh staging"]);
    await w(repo, "ops/nginx.conf", ["server {", "  listen 80;", "  server_name agenda.test;", "  location /api/ {", "    proxy_pass http://api:3000/;", "  }", "  location / {", "    root /usr/share/nginx/html;", "  }", "}"]);
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("extracts each piece with its file and line; of the variables, only the names from the example files", () => {
    const x = infraParser.extract(readRepo(repo)) as Extraction;
    expect((x.infra ?? []).map((i) => `${i.file}#L${i.line} ${i.class} ${i.name}: ${i.detail.join(" | ")}`)).toEqual([
      ".env.example#L1 variables .env.example: DATABASE_URL | JWT_SECRET | PORT",
      ".github/workflows/ci.yml#L4 pipeline CI: test: when push, pull_request | uses actions/checkout@v4 | step Tests | runs npm test",
      ".gitlab-ci.yml#L4 pipeline desplegar: stage deploy | deploys to staging | runs ./deploy.sh staging",
      "Dockerfile#L5 image node:22-slim: stage build: node:22 | stage pruebas: node:22 | base node:22-slim | directory /app | port 3000 | command [\"node\", \"dist/main.js\"]",
      "bitbucket-pipelines.yml#L9 pipeline branches main: step Check | runs npm test | step Publicar | deploys to production | runs ./deploy.sh",
      "docker-compose.yml#L2 service api: builds . | port 3000:3000 | depends on cache | depends on db | variable DATABASE_URL",
      "docker-compose.yml#L9 service db: image postgres:16",
      "docker-compose.yml#L11 service cache: image redis:7",
      "ops/nginx.conf#L1 proxy server: listens on 80 | name agenda.test",
      "ops/nginx.conf#L4 proxy /api/: → http://api:3000/",
      "ops/nginx.conf#L7 proxy /: files of /usr/share/nginx/html",
    ]);
  });

  it("in the brain: the infrastructure stays in its node, compose contributes dependencies and the infra query filters by text", async () => {
    const r = await index(repo, brain);
    await writeIndex(brain, r);
    const json = await readFile(join(brain, "_build/files/repo-agenda.json"), "utf8");
    // Neither the real `.env` nor the compose or example values reach the brain.
    for (const secret of ["valor-real-que-no-debe-salir", "clave-de-compose", "change", "postgres://"]) expect(json).not.toContain(secret);
    await compileDir(brain);
    const ctx = await loadContext(brain);
    expect(ctx.graph.edges.filter((e) => e.verb === "depends_on").map((e) => `${e.from} → ${e.to} ${e.evidence}`)).toEqual(["svc-agenda → db-agenda repo-agenda:docker-compose.yml#L2"]);
    const source = (p: Parameters<typeof infra>[1]) => (infra(ctx, p) as { items: Array<{ of: string; class: string; name: string; detail: string[] }> }).items.map((i) => `${i.of} ${i.class} ${i.name}: ${i.detail.join(" | ")}`);
    // A single service in the repo: what is in the repo is its own; the compose service `db` goes to the database.
    expect(source({ node: "db-agenda" })).toEqual(["db-agenda service db: image postgres:16"]);
    expect(source({ text: "DATABASE_URL" })).toEqual(["svc-agenda variables .env.example: DATABASE_URL", "svc-agenda service api: variable DATABASE_URL"]);
    expect(source({ node: "svc-agenda", text: "deploys" })).toEqual([
      "svc-agenda pipeline desplegar: deploys to staging",
      "svc-agenda pipeline branches main: deploys to production",
    ]);
    expect((infra(ctx, { text: "kubernetes" }) as { notices: string[] }).notices).toEqual(["nothing matches: no infrastructure is declared for that in the indexed repos"]);
  });
});

describe("php-parser: calls the code does not declare", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "brain-php-sin-tipo-"));
    await mkdir(join(dir, "src"), { recursive: true });
    await writeFile(join(dir, "composer.json"), '{ "require": { "symfony/framework-bundle": "6" } }\n');
    await writeFile(
      join(dir, "src/OrderController.php"),
      ["<?php", "class OrderController {", "  public function create(Request $request) {", "    $svc = $this->container->get('facturador');", "    $svc->emit();", "    $svc->getId();", "    $request->get('id');", "    return $this->json([]);", "  }", "}", ""].join("\n"),
    );
    await writeFile(join(dir, "src/Facturador.php"), ["<?php", "class Facturador {", "  public function emit() { return strtoupper('f'); }", "  public function getId() { return 1; }", "}", ""].join("\n"));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("an untyped call to a method that exists in the repo is annotated with its candidates; framework ones are not", async () => {
    const x = await phpParser.extract(readRepo(dir));
    const a = x.files.find((f) => f.path === "src/OrderController.php");
    // `$svc` has no type: it is not guessed, but it is noted what it may go to. `$request->get` and `$this->json` are
    // the framework's, and `getId` calls nothing: none of the three can cut a walk.
    expect(a?.invokes).toBeUndefined();
    expect(a?.unresolved).toEqual([{ from: "OrderController.create", line: 5, call: "$svc->emit", candidates: ["Facturador.emit"] }]);
  });
});

describe("ts-parser: functions that wrap the HTTP call", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "brain-ts-wrapper-"));
    await mkdir(join(dir, "src"), { recursive: true });
    await writeFile(join(dir, "package.json"), '{ "name": "shop-web", "dependencies": { "axios": "1" } }\n');
    await writeFile(
      join(dir, "src/http.ts"),
      ['import axios from "axios";', "export const client = axios.create({ baseURL: process.env.API_URL });", "export const get = async <T>(url: string) => (await client.get<T>(url)).data;", "export const fetch = <T>(route: string) => get<T>(route);", ""].join("\n"),
    );
    await writeFile(
      join(dir, "src/premios.ts"),
      ['import { get, fetch } from "./http";', 'const ROUTES = { status: "/premios/status", clubes: "/premios/clubes" } as const;', "export const premiosApi = {", "  status: () => get(ROUTES.status),", "  clubes: () => fetch(ROUTES.clubes),", "};", ""].join("\n"),
    );
    // An object that gathers functions by reference, and whoever uses it.
    await writeFile(join(dir, "src/votos.ts"), ['import { get } from "./http";', 'const fetchVotos = () => get("/votos");', 'const count = () => get("/votos/total");', "export const votosApi = { fetchVotos, total: count };", ""].join("\n"));
    await writeFile(join(dir, "src/usesVotos.ts"), ['import { votosApi } from "./votos";', "export function useVotos() {", "  votosApi.fetchVotos();", "  return votosApi.total();", "}", ""].join("\n"));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("the call is that of whoever invokes the wrapper, with its route; the wrapper alone does not count", async () => {
    const x = await tsParser.extract(readRepo(dir));
    expect(x.calls.map((l) => `${l.file}#L${l.line} ${l.method} ${l.url.path}`).sort()).toEqual(["src/premios.ts#L4 GET /premios/status", "src/premios.ts#L5 GET /premios/clubes", "src/votos.ts#L2 GET /votos", "src/votos.ts#L3 GET /votos/total"]);
  });

  it("calling a property of an object that points to a function is calling that function", async () => {
    const x = await tsParser.extract(readRepo(dir));
    const a = x.files.find((f) => f.path === "src/usesVotos.ts");
    expect(a?.invokes?.map((i) => `${i.from} → ${i.symbol}@${i.line}`)).toEqual(["useVotos → count@4", "useVotos → fetchVotos@3"]);
  });
});

describe("project extractors", () => {
  let dir: string, repo: string, brain: string;
  const extractor = (name: string, output: unknown) => writeFile(join(brain, "extractors/repo-orders", name), `console.log(JSON.stringify(${JSON.stringify(output)}));\n`);
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "brain-extractors-"));
    repo = join(dir, "orders");
    brain = join(dir, "brain");
    // A back end in a language FlowBrain does not know: the parsers see nothing.
    await mkdir(join(repo, "src"), { recursive: true });
    await writeFile(join(repo, "src/routes.go"), ["package main", "", 'r.POST("/api/orders", h.Create)', ""].join("\n"));
    await writeFile(join(repo, "src/handler.go"), ["package main", "", "func (h *OrdersHandler) Create(c *gin.Context) {", "  h.repo.Save(p)", "}", ""].join("\n"));
    await writeFile(join(repo, "src/repo.go"), ["package main", "", "func (r *OrdersRepo) Save(p Order) {", '  r.db.Exec("UPDATE orders SET status = ?, total = ? WHERE id = ?")', "}", ""].join("\n"));
    await writeFile(join(repo, "src/order.go"), ["package main", "", "type Order struct {", "  Status string", "}", ""].join("\n"));
    await mkdir(join(brain, "extractors/repo-orders"), { recursive: true });
    await mkdir(join(brain, "technology"), { recursive: true });
    await mkdir(join(brain, "product"), { recursive: true });
    await extractor("10-layers.mjs", {
      symbols: [
        { file: "src/handler.go", name: "OrdersHandler.Create", type: "method", line: 3, end: 5 },
        { file: "src/repo.go", name: "OrdersRepo.Save", type: "method", line: 3, end: 5 },
        { file: "src/order.go", name: "Order", type: "type", line: 3, end: 5 },
        { file: "src/no-exists.go", name: "Fantasma", type: "method", line: 1 },
      ],
      references: [
        { from: { file: "src/repo.go", symbol: "OrdersRepo.Save" }, toward: { file: "src/order.go", symbol: "Order" }, line: 3 },
        { from: { file: "src/repo.go", symbol: "OrdersRepo.Save" }, toward: { file: "src/order.go", symbol: "Fantasma" }, line: 3 },
      ],
      invocations: [
        { from: { file: "src/handler.go", symbol: "OrdersHandler.Create" }, toward: { file: "src/repo.go", symbol: "OrdersRepo.Save" }, line: 4 },
        { from: { file: "src/handler.go", symbol: "OrdersHandler.Create" }, toward: { file: "src/repo.go", symbol: "OrdersRepo.Save" }, line: 40 },
      ],
      endpoints: [{ method: "post", path: "/api/orders", file: "src/handler.go", line: 3 }],
      accesses: [
        { file: "src/repo.go", line: 4, table: "orders", verb: "writes", columns: ["total", "status"] },
        { file: "src/repo.go", line: 400, table: "orders", verb: "writes" },
        // It only wants to complete columns of an access that already exists (a read on that line): since it does not
        // exist, it does not create it.
        { file: "src/repo.go", line: 4, table: "orders", verb: "reads", columns: ["x"], onlyColumns: true },
      ],
    });
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("what cites real file and line enters the index; the rest is rejected with the reason", async () => {
    const r = await index(repo, brain, { allowNewRepo: true, repo: "repo-orders", extractors: { approve: true } });
    expect(r.extractors).toHaveLength(1);
    const inf = r.extractors[0]!;
    expect(inf.error).toBeUndefined();
    expect(inf.accepted).toMatchObject({ symbols: 3, invocations: 1, references: 1, endpoints: 1, accesses: 1 });
    expect(inf.rejected).toBe(4);
    expect(inf.omitted).toBe(1);
    expect(r.pending.some((p) => p.verb === "reads_from")).toBe(false);
    expect(inf.reasons.join("\n")).toMatch(/the file does not exist in the repo[\s\S]*the line is not inside the calling symbol[\s\S]*the line does not exist in that file/);
    const handler = r.files.files.find((a) => a.path === "src/handler.go");
    expect(handler?.symbols).toEqual([{ line: 3, name: "OrdersHandler.Create", type: "method", end: 5 }]);
    expect(handler?.invokes).toEqual([{ from: "OrdersHandler.Create", file: "src/repo.go", symbol: "OrdersRepo.Save", line: 4, extractor: true }]);
    // A reference joins a symbol with a type it names; one that points to a symbol that does not exist is rejected.
    expect(r.files.files.find((a) => a.path === "src/repo.go")?.references).toEqual([{ from: "OrdersRepo.Save", file: "src/order.go", symbol: "Order", line: 3 }]);
    expect(inf.reasons.join("\n")).toMatch(/references: the symbol `toward` does not exist/);
    // The access exists even if the table has no page yet: it stays pending, under the name `pedidos`.
    expect(r.pending.filter((p) => p.verb === "writes_to").map((p) => `${p.evidence} ${p.goal}`)).toEqual(["repo-orders:src/repo.go#L4 orders"]);
  });

  it("an extractor contributes the schema of a table no parser understands; what does not appear in the file is rejected", async () => {
    await writeFile(join(repo, "src/model.go"), ["package main", "", "type Order struct {", "  ID int", "  Status string", "}", ""].join("\n"));
    await writeFile(join(brain, "technology/table-orders.md"), ["---", "id: table-orders", "type: table", "name: orders", "summary: Orders.", "aliases: [orders]", "---", "# Orders", ""].join("\n"));
    await extractor("40-esquema.mjs", {
      schema: [
        { table: "orders", file: "src/model.go", line: 3, columns: [{ name: "id", type: "int", pk: true }, { name: "status", type: "text", nullable: true }] },
        { table: "invoices", file: "src/model.go", line: 3, columns: [{ name: "cae", type: "text" }] },
        { table: "vacia", file: "src/model.go", line: 3, columns: [] },
      ],
    });
    const r = await index(repo, brain, { allowNewRepo: true, repo: "repo-orders", extractors: { approve: true } });
    const inf = r.extractors.find((e) => e.extractor === "40-esquema.mjs")!;
    expect([inf.accepted.schema, inf.rejected]).toEqual([1, 2]);
    expect(inf.reasons.join("\n")).toMatch(/neither the table nor its columns appear in that file[\s\S]*`columns` with `name` are missing/);
    expect(r.files.schema).toEqual([{ table: "table-orders", evidence: "repo-orders:src/model.go#L3", columns: [{ name: "id", type: "int", nullable: false, pk: true }, { name: "status", type: "text", nullable: true, pk: false }], fks: [] }]);
    await rm(join(brain, "extractors/repo-orders/40-esquema.mjs"));
    await rm(join(brain, "technology/table-orders.md"));
  });

  it("handler, host, events, imports, navigation from a screen and removing what the parser invented", async () => {
    await writeFile(join(repo, "src/app.dart"), ["import 'orders.dart';", "class OrdersPage {", "  void open() {", "    context.go('/orders/1');", "  }", "}", ""].join("\n"));
    await writeFile(join(repo, "src/orders.dart"), ["// api", "Future<void> charge() => http.post(Uri.parse('https://api.stripe.com/v1/charges'));", ""].join("\n"));
    await writeFile(join(repo, "src/events.dart"), ["const orderNew = 'order.created';", "", "void notify() => bus.publish(orderNew);", ""].join("\n"));
    await extractor("50-mas.mjs", {
      symbols: [
        { file: "src/handler.go", name: "OrdersHandler.Create", type: "method", line: 3, end: 5 },
        { file: "src/app.dart", name: "OrdersPage", type: "class", line: 2, end: 6 },
      ],
      endpoints: [
        { method: "POST", path: "/api/orders", file: "src/routes.go", line: 3, handler: { file: "src/handler.go", symbol: "OrdersHandler.Create" } },
        { method: "GET", path: "/x", file: "src/routes.go", line: 3, handler: { file: "src/handler.go", symbol: "NoExists" } },
      ],
      calls: [{ file: "src/orders.dart", line: 2, method: "post", path: "/v1/charges", host: "https://api.stripe.com/v1" }],
      screens: [{ path: "/orders", file: "src/app.dart", line: 2, component: { file: "src/app.dart", symbol: "OrdersPage" } }],
      navigations: [{ file: "src/app.dart", line: 4, from: "/orders", path: "/orders/{id}" }],
      events: [
        // The line publishes through the constant that names the event.
        { file: "src/events.dart", line: 3, name: "order.created", constant: "orderNew", direction: "publishes" },
        { file: "src/repo.go", line: 4, name: "x", direction: "manda" },
        // Line 4 of repo.go is an UPDATE: it publishes no event.
        { file: "src/repo.go", line: 4, name: "order.created", direction: "publishes" },
      ],
      imports: [{ file: "src/app.dart", imports: ["src/orders.dart"] }],
    });
    const x = emptyExtraction("test");
    // What "a parser read": an invented endpoint and access, which the extractor removes.
    x.endpoints.push({ package: "", method: "GET", path: "/debug", request: null, response: null, file: "src/routes.go", line: 1 });
    x.tables.push({ package: "", file: "src/repo.go", line: 4, model: "status", verb: "reads_from" });
    await extractor("60-quitar.mjs", { remove: [{ type: "endpoint", path: "/debug" }, { type: "access", table: "status" }, { type: "endpoint", path: "/nothing" }] });
    const inf = await runExtractors(brain, "repo-orders", readRepo(repo), x, { approve: true });
    const more = inf.find((i) => i.extractor === "50-mas.mjs")!;
    expect(more.accepted).toMatchObject({ endpoints: 1, calls: 1, events: 1, imports: 1, navigations: 1 });
    expect(more.reasons.join("\n")).toMatch(/the `handler` symbol does not exist[\s\S]*`direction`[\s\S]*events: line 4 does not contain the event \(«order.created»\)/);
    // The endpoint stays where it is served: the walk and the trace start from there.
    expect(x.endpoints.map((e) => `${e.method} ${e.path} ${e.file}#${e.line}`)).toEqual(["POST /api/orders src/handler.go#3"]);
    expect(x.calls[0]!.url).toEqual({ base: "literal", host: "api.stripe.com", path: "/v1/charges", text: "https://api.stripe.com/v1/charges" });
    expect(x.events).toEqual([{ package: "", file: "src/events.dart", line: 3, name: "order.created", direction: "publishes", extractor: true }]);
    expect(x.navigations[0]!.from).toBe("OrdersPage");
    expect(x.files.find((a) => a.path === "src/app.dart")!.imports).toEqual(["src/orders.dart"]);
    expect(x.tables.map((t) => t.model)).toEqual(["orders"]);
    expect(inf.find((i) => i.extractor === "60-quitar.mjs")).toMatchObject({ accepted: { remove: 2 }, rejected: 1 });
    for (const n of ["50-mas.mjs", "60-quitar.mjs"]) await rm(join(brain, "extractors/repo-orders", n));
    for (const n of ["src/app.dart", "src/orders.dart", "src/events.dart"]) await rm(join(repo, n));
  });

  it("an extractor that corrects a call keeps the parser's fields and may declare its own", async () => {
    await extractor("70-fields.mjs", {
      calls: [
        { file: "src/repo.go", line: 4, method: "POST", path: "/orders", base: "API" },
        { file: "src/repo.go", line: 3, method: "GET", path: "/orders", base: "API", expects: { items: "Order[]", "total?": "number" }, expectsType: "Listing", sends: ["no", "vale"] },
      ],
    });
    const x = emptyExtraction("test");
    // What "a parser read" on line 4: with the body, but without the route.
    x.calls.push({ package: "", file: "src/repo.go", line: 4, method: "POST", url: { base: "dynamic", host: null, path: null, text: "${u}" }, data: "Order", fields: { sends: { type: "Order", shape: { status: "string" } } } });
    await runExtractors(brain, "repo-orders", readRepo(repo), x, { approve: true });
    const byValue = (l: number) => x.calls.find((y) => y.line === l)!;
    expect(byValue(4)).toMatchObject({ url: { path: "/orders" }, fields: { sends: { type: "Order", shape: { status: "string" } } } });
    // An `sends` that is not an object of strings is ignored; `expects` keeps the declared type.
    expect(byValue(3).fields).toEqual({ expects: { type: "Listing", shape: { items: "Order[]", "total?": "number" } } });
    await rm(join(brain, "extractors/repo-orders/70-fields.mjs"));
  });

  it("an extractor that fails does not break indexing: it is noted", async () => {
    await writeFile(join(brain, "extractors/repo-orders/20-broken.mjs"), "process.exit(3);\n");
    const r = await index(repo, brain, { allowNewRepo: true, repo: "repo-orders", extractors: { approve: true } });
    expect(r.extractors.map((e) => `${e.extractor} ${e.error ? "error" : "ok"}`)).toEqual(["10-layers.mjs ok", "20-broken.mjs error"]);
    await rm(join(brain, "extractors/repo-orders/20-broken.mjs"));
  });

  it("no network and no writing to disk (macOS)", async () => {
    if (process.platform !== "darwin") return;
    await writeFile(join(brain, "extractors/repo-orders/30-travieso.mjs"), ['import { writeFileSync } from "node:fs";', "let escribio = true;", 'try { writeFileSync(process.argv[2] + "/pisado.txt", "x"); } catch { escribio = false; }', "console.log(JSON.stringify({ endpoints: escribio ? [{ method: 'GET', path: '/escribio', file: 'src/routes.go', line: 1 }] : [] }));", ""].join("\n"));
    const r = await index(repo, brain, { allowNewRepo: true, repo: "repo-orders", extractors: { approve: true } });
    expect(r.extractors.find((e) => e.extractor === "30-travieso.mjs")).toMatchObject({ accepted: { endpoints: 0 } });
    await rm(join(brain, "extractors/repo-orders/30-travieso.mjs"));
  });
});

describe("what the parser misread: layouts, query string, method", () => {
  let dir: string, brain: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "brain-ts-correcciones-"));
    brain = join(dir, "brain");
    const repo = join(dir, "web");
    await mkdir(join(repo, "src"), { recursive: true });
    await writeFile(join(repo, "package.json"), '{ "name": "panel-web", "dependencies": { "axios": "1", "react-router-dom": "5" } }\n');
    await writeFile(join(repo, "tsconfig.json"), '{ "compilerOptions": { "jsx": "react-jsx", "allowJs": true } }\n');
    await writeFile(
      join(repo, "src/api.ts"),
      [
        'import axios from "axios";',
        "const B = process.env.API_URL;",
        "export const list = (qs: string) => axios.get(`${B}/users${qs ? `?${qs}` : \"\"}`);",
        "export const options = (query: string) => axios.get(`${B}/options${query}`);",
        "export const delete = (id: string) => fetch(`${B}/users/${id}`, { method: \"DELETE\" } as any);",
        "export const editar = (id: string) => { const fd = new FormData(); fd.append(\"_method\", \"PUT\"); return axios.post(`${B}/users/${id}`, fd); };",
        "export const mal = (x: string) => axios.get(`${B}/mal/${x}`);",
        "",
      ].join("\n"),
    );
    await writeFile(join(repo, "src/Frame.tsx"), ["export function Frame(p: { title: string; children: unknown }) {", "  return <section>{p.children as never}</section>;", "}", ""].join("\n"));
    await writeFile(join(repo, "src/Users.tsx"), ['import { list } from "./api";', "export function Users() {", '  list("");', "  return <div />;", "}", ""].join("\n"));
    await writeFile(join(repo, "src/Old.tsx"), ["export function Old() {", "  return <div />;", "}", ""].join("\n"));
    await writeFile(
      join(repo, "src/App.tsx"),
      [
        'import { Route, Switch } from "react-router-dom";',
        'import { Frame } from "./Frame";',
        'import { Users } from "./Users";',
        'import { Old } from "./Old";',
        "export function App() {",
        "  return (",
        "    <Switch>",
        '      <Route path="/admin/users"><Frame title="Users"><Users /></Frame></Route>',
        '      <Route path="/old"><Old /></Route>',
        '      <Route path="/{path}/config"><Old /></Route>',
        "    </Switch>",
        "  );",
        "}",
        "",
      ].join("\n"),
    );
    await mkdir(join(brain, "extractors/repo-web"), { recursive: true });
    await mkdir(join(brain, "technology"), { recursive: true });
    await mkdir(join(brain, "product"), { recursive: true });
    await writeFile(
      join(brain, "extractors/repo-web/10-correcciones.mjs"),
      `console.log(JSON.stringify(${JSON.stringify({
        // Line 7 calls `/bien/{x}`: it replaces what the parser read, with or without a route.
        calls: [{ file: "src/api.ts", line: 7, method: "GET", path: "/bien/{x}", base: "API_URL" }],
        // `/viejo` en realidad dibuja `Usuarios`.
        screens: [{ path: "/old", file: "src/App.tsx", line: 9, component: { file: "src/Users.tsx", symbol: "Users" } }],
        remove: [
          { type: "screen", path: "/{path}/config" },
          { type: "call", file: "src/api.ts", line: 1 },
        ],
      })}));\n`,
    );
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("the inner page is the screen and the layout stays as a wrapper", async () => {
    const x = await tsParser.extract(readRepo(join(dir, "web")));
    const p = x.screens.find((y) => y.path === "/admin/users");
    expect(p?.component?.symbol).toBe("Users");
    expect(p?.wrappedIn.map((e) => e.symbol)).toEqual(["Frame"]);
  });

  it("the query string is not a segment; the method comes from the options or from `_method`", async () => {
    const x = await tsParser.extract(readRepo(join(dir, "web")));
    expect(x.calls.map((l) => `L${l.line} ${l.method} ${l.url.path}`).sort()).toEqual(["L3 GET /users", "L4 GET /options", "L5 DELETE /users/{param}", "L6 PUT /users/{param}", "L7 GET /mal/{param}"]);
  });

  it("an extractor corrects the call, a screen's component, and removes what the parser invented", async () => {
    const r = await index(join(dir, "web"), brain, { allowNewRepo: true, repo: "repo-web", extractors: { approve: true } });
    const inf = r.extractors[0]!;
    expect(inf.accepted).toMatchObject({ calls: 1, screens: 1, remove: 1 });
    // The second `remove` entry matches nothing read by a parser: it is rejected, not blindly deleted.
    expect(inf.rejected).toBe(1);
    expect(inf.reasons[0]).toMatch(/it matches nothing/);
    const ix = r.files as unknown as { screens: Array<{ path: string; component: { symbol: string } | null }>; calls?: unknown };
    expect(ix.screens.map((p) => `${p.path} ${p.component?.symbol}`).sort()).toEqual(["/admin/users Users", "/old Users"]);
    const allItems = JSON.stringify(r);
    expect(allItems).not.toContain("/mal/");
    expect(allItems).toContain("/bien/{x}");
  });
});
