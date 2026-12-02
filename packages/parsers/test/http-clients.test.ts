import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { loadContext, compileDir, drift } from "@flowbrain/core";
import { writeIndex, index, readRepo, tsParser, type Extraction } from "../src/index.js";

/** One fixture per client in `fixtures/http-clients/<client>`: a web app that calls and an Express API that serves. */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FX = (c: string) => join(ROOT, "fixtures/http-clients", c);
const page = (id: string, type: string, extra: string[] = []) => ["---", `id: ${id}`, `type: ${type}`, `name: ${id}`, `summary: ${id}.`, ...extra, "---", `# ${id}`].join("\n") + "\n";

const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

const calls = (c: string) =>
  (tsParser.extract(readRepo(FX(c))) as Extraction).calls.map((l) => `${l.line} ${l.method} ${l.url.base}${l.url.host ? `:${l.url.host}` : ""} ${l.url.path ?? "(sin ruta)"}`);
const fields = (c: string) => Object.fromEntries((tsParser.extract(readRepo(FX(c))) as Extraction).calls.map((l) => [l.line, l.fields ?? null]));

/** Indexes the fixture against a brain with `svc-api` and `svc-web` and returns the drift. */
async function derivesFrom(c: string) {
  const brain = await mkdtemp(join(tmpdir(), `brain-http-${c}-`));
  dirs.push(brain);
  const repo = `repo-${c}`;
  await mkdir(join(brain, "technology"), { recursive: true });
  await writeFile(join(brain, "technology", `${repo}.md`), page(repo, "repo"));
  await writeFile(join(brain, "technology", "svc-api.md"), page("svc-api", "svc", [`lives_in: [${repo}]`, "entry_points:", "  arranque: apps/api/src/routes.ts"]));
  await writeFile(join(brain, "technology", "svc-web.md"), page("svc-web", "svc", [`lives_in: [${repo}]`, "entry_points:", "  arranque: apps/web/src/api.ts"]));
  await writeIndex(brain, await index(FX(c), brain));
  await compileDir(brain);
  return drift(await loadContext(brain), { budget_tokens: null }) as unknown as {
    callsWithoutEndpoint: Array<{ call?: string; method?: string; path?: string }>;
    fields: { joinedCalls: number; compared: number };
    notices: string[];
  };
}

const requested = { type: "Order", shape: { status: "string", id: "string", total: "number" } };
const fresh = { type: "NewOrder", shape: { count: "number", productId: "string" } };

describe("Angular HttpClient (fixtures/http-clients/angular)", () => {
  it("injected by constructor or with inject(HttpClient): get/post/delete<T>, request(method) and the URL built at runtime without a path", () => {
    expect(calls("angular")).toEqual([
      "26 GET dynamic /orders",
      "29 GET dynamic /orders/{param}",
      "32 POST dynamic /orders",
      "35 DELETE dynamic /orders/{param}",
      "38 PUT dynamic /orders/{param}",
      "48 GET relative /api/health",
      "51 GET dynamic (sin ruta)",
    ]);
  });
  it("the <T> is what it expects, the body what it sends and { params } the query", () => {
    const c = fields("angular");
    expect(c[26]).toEqual({ query: { type: "Filter", shape: { page: "number" } }, expects: { type: "Order[]" } });
    expect(c[29]!.expects).toEqual(requested);
    expect(c[32]).toEqual({ sends: fresh, expects: requested });
    expect(c[38]).toEqual({ sends: { type: "{ status: string; }", shape: { status: "string" } } });
  });
});

describe("ky (fixtures/http-clients/ky)", () => {
  it("ky.create({ prefixUrl }) and .extend inherit the base; ky(url, { method }); absolute URL; the one built at runtime without a path", () => {
    expect(calls("ky")).toEqual([
      "17 GET dynamic /orders",
      "18 GET dynamic /orders/{param}",
      "19 POST dynamic /orders",
      "20 PUT dynamic /orders/{param}",
      "21 DELETE literal:orders.example.com /orders/{param}",
      "22 GET dynamic (sin ruta)",
    ]);
  });
  it("json: is the body, searchParams the query and .json<T>() or get<T> what it expects", () => {
    const c = fields("ky");
    expect(c[17]).toEqual({ query: { type: "{ page: number; }", shape: { page: "number" } }, expects: { type: "Order[]" } });
    expect(c[18]!.expects).toEqual(requested);
    expect(c[19]).toEqual({ sends: fresh, expects: requested });
    expect(c[20]).toEqual({ sends: { type: "{ status: string; }", shape: { status: "string" } } });
  });
});

describe("$fetch / ofetch and Nuxt's useFetch (fixtures/http-clients/ofetch)", () => {
  it("global $fetch, ofetch.create({ baseURL }), useFetch with a function URL, useAsyncData through the $fetch it wraps, useLazyFetch", () => {
    expect(calls("ofetch")).toEqual([
      "16 GET dynamic /orders",
      "17 POST dynamic /orders",
      "18 DELETE dynamic /orders/{param}",
      "19 GET dynamic /orders/{param}",
      "20 GET dynamic /orders",
      "21 PUT dynamic /orders/{param}",
      "22 GET dynamic (sin ruta)",
    ]);
  });
  it("body is the body, query the query and the <T> what it expects", () => {
    const c = fields("ofetch");
    expect(c[16]).toEqual({ query: { type: "{ page: number; }", shape: { page: "number" } }, expects: { type: "Order[]" } });
    expect(c[17]).toEqual({ sends: fresh, expects: requested });
    expect(c[19]!.expects).toEqual(requested);
  });
});

describe("the calls of the three clients join their endpoints", () => {
  it.each([
    ["angular", 5, ["GET /api/health"]],
    ["ky", 4, []],
    ["ofetch", 6, []],
  ] as const)("%s: drift joins them and compares with the contract; the URL built at runtime stays in notices", async (c, joined, withoutEndpoint) => {
    const r = await derivesFrom(c);
    expect(r.fields).toMatchObject({ joinedCalls: joined, compared: 2 });
    expect(r.callsWithoutEndpoint.map((l) => l.call)).toEqual(withoutEndpoint);
    expect(r.notices[0]).toMatch(/^1 calls with a URL built at runtime/);
  });
});
