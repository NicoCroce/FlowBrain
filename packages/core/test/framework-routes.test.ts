import { describe, expect, it } from "vitest";
import { compareRoutes, createContext, readFrameworkRoutes, comparableRoute, type Graph } from "../src/index.js";

/** `flowbrain check --routes` (dec. 289): the framework's list against the graph's endpoints. */
const list = (t: string) => readFrameworkRoutes(t).map((r) => `${r.method} ${r.path}`);

describe("reading the route list of each framework", () => {
  it("Symfony debug:router (text and JSON)", () => {
    const t = [" ---------------- -------- -------- ------ ---------------------- ", "  Name             Method   Scheme   Host   Path                   ", " ---------------- -------- -------- ------ ---------------------- ", "  _profiler        ANY      ANY      ANY    /_profiler/{token}     ", "  user_show        GET      ANY      ANY    /api/users/{id}        ", "  user_save        POST|PUT ANY      ANY    /api/users             "].join("\n");
    expect(list(t)).toEqual(["ANY /_profiler/{token}", "GET /api/users/{id}", "POST /api/users", "PUT /api/users"]);
    expect(list(JSON.stringify({ user_show: { path: "/api/users/{id}", method: "GET" }, home: { path: "/", method: "ANY" } }))).toEqual(["GET /api/users/{id}", "ANY /"]);
  });
  it("Laravel route:list (text and --json), Nest, rails routes and loose lines", () => {
    expect(list("  GET|HEAD   api/users/{id} ............ users.show › UserController@show\n  POST       api/users ................. users.store › UserController@store")).toEqual(["GET api/users/{id}", "POST api/users"]);
    expect(list(JSON.stringify([{ method: "GET|HEAD", uri: "api/users/{id}" }]))).toEqual(["GET api/users/{id}"]);
    expect(list("[Nest] 1  - LOG [RouterExplorer] Mapped {/users/:id, GET} route +2ms")).toEqual(["GET /users/:id"]);
    expect(list("  user GET    /users/:id(.:format)   users#show\n       POST   /users(.:format)       users#create")).toEqual(["GET /users/:id(.:format)", "POST /users(.:format)"]);
    expect(list("GET /a\npost /b/{x}\n# comentario")).toEqual(["GET /a", "POST /b/{x}"]);
  });
  it("routes are compared without parameter names or format", () => {
    expect(comparableRoute("/users/:id(.:format)")).toBe("/users/{}");
    expect(comparableRoute("api/users/{id?}")).toBe("/api/users/{}");
    expect(comparableRoute("/users/<int:id>/")).toBe("/users/{}");
  });
});

describe("comparison with the graph", () => {
  const ep = (id: string, method: string, path: string) => ({ id, type: "endpoint", name: `${method} ${path}`, attributes: { method: method, path: path }, origin: "parser" as const, confidence: 0.9, status: "active" as const, aliases: [], page: null });
  const graph = { nodes: [ep("svc-a:GET:/api/users/{id}", "GET", "/api/users/{id}"), ep("svc-a:POST:/api/users", "POST", "/api/users"), ep("svc-a:DELETE:/api/viejo", "DELETE", "/api/viejo"), ep("svc-a:GET:/orders", "GET", "/orders"), ep("svc-a:CRON:/tarea", "CRON", "/tarea")], edges: [] } as unknown as Graph;
  const ctx = createContext(graph, [], new Map());
  it("missing, extra, recall and precision; the framework's internal routes go apart", () => {
    const r = compareRoutes(ctx, readFrameworkRoutes("GET /api/users/:userId\nPOST /api/users\nPUT /api/users/{id}\nGET /v2/orders\nANY /_profiler/{token}"));
    expect(r).toMatchObject({ framework: 4, graph: 4, match: 2, recall: 50, precision: 50, missing: ["GET /v2/orders", "PUT /api/users/{id}"], extra: ["svc-a:DELETE:/api/viejo", "svc-a:GET:/orders"], fromFramework: ["ANY /_profiler/{token}"] });
    // `/v2/orders` matches `/orders` except for a prefix the index did not see.
    expect(r.byPrefix).toEqual([{ framework: "GET /v2/orders", graph: "svc-a:GET:/orders" }]);
  });
});
