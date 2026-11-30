import { describe, expect, it } from "vitest";
import { compararRutas, crearContexto, leerRutasDelFramework, rutaComparable, type Graph } from "../src/index.js";

/** `flowbrain check --routes` (dec. 289): la lista del framework contra los endpoints del grafo. */
const lista = (t: string) => leerRutasDelFramework(t).map((r) => `${r.metodo} ${r.ruta}`);

describe("lectura de la lista de rutas de cada framework", () => {
  it("Symfony debug:router (texto y JSON)", () => {
    const t = [" ---------------- -------- -------- ------ ---------------------- ", "  Name             Method   Scheme   Host   Path                   ", " ---------------- -------- -------- ------ ---------------------- ", "  _profiler        ANY      ANY      ANY    /_profiler/{token}     ", "  user_show        GET      ANY      ANY    /api/users/{id}        ", "  user_save        POST|PUT ANY      ANY    /api/users             "].join("\n");
    expect(lista(t)).toEqual(["ANY /_profiler/{token}", "GET /api/users/{id}", "POST /api/users", "PUT /api/users"]);
    expect(lista(JSON.stringify({ user_show: { path: "/api/users/{id}", method: "GET" }, home: { path: "/", method: "ANY" } }))).toEqual(["GET /api/users/{id}", "ANY /"]);
  });
  it("Laravel route:list (texto y --json), Nest, rails routes y líneas sueltas", () => {
    expect(lista("  GET|HEAD   api/users/{id} ............ users.show › UserController@show\n  POST       api/users ................. users.store › UserController@store")).toEqual(["GET api/users/{id}", "POST api/users"]);
    expect(lista(JSON.stringify([{ method: "GET|HEAD", uri: "api/users/{id}" }]))).toEqual(["GET api/users/{id}"]);
    expect(lista("[Nest] 1  - LOG [RouterExplorer] Mapped {/users/:id, GET} route +2ms")).toEqual(["GET /users/:id"]);
    expect(lista("  user GET    /users/:id(.:format)   users#show\n       POST   /users(.:format)       users#create")).toEqual(["GET /users/:id(.:format)", "POST /users(.:format)"]);
    expect(lista("GET /a\npost /b/{x}\n# comentario")).toEqual(["GET /a", "POST /b/{x}"]);
  });
  it("las rutas se comparan sin el nombre de los parámetros ni el formato", () => {
    expect(rutaComparable("/users/:id(.:format)")).toBe("/users/{}");
    expect(rutaComparable("api/users/{id?}")).toBe("/api/users/{}");
    expect(rutaComparable("/users/<int:id>/")).toBe("/users/{}");
  });
});

describe("comparación con el grafo", () => {
  const ep = (id: string, metodo: string, ruta: string) => ({ id, tipo: "endpoint", nombre: `${metodo} ${ruta}`, atributos: { metodo, ruta }, origen: "parser" as const, confianza: 0.9, estado: "vigente" as const, aliases: [], pagina: null });
  const graph = { nodes: [ep("svc-a:GET:/api/users/{id}", "GET", "/api/users/{id}"), ep("svc-a:POST:/api/users", "POST", "/api/users"), ep("svc-a:DELETE:/api/viejo", "DELETE", "/api/viejo"), ep("svc-a:GET:/orders", "GET", "/orders"), ep("svc-a:CRON:/tarea", "CRON", "/tarea")], edges: [] } as unknown as Graph;
  const ctx = crearContexto(graph, [], new Map());
  it("faltan, sobran, recall y precisión; las rutas internas del framework van aparte", () => {
    const r = compararRutas(ctx, leerRutasDelFramework("GET /api/users/:userId\nPOST /api/users\nPUT /api/users/{id}\nGET /v2/orders\nANY /_profiler/{token}"));
    expect(r).toMatchObject({ framework: 4, grafo: 4, coinciden: 2, recall: 50, precision: 50, faltan: ["GET /v2/orders", "PUT /api/users/{id}"], sobran: ["svc-a:DELETE:/api/viejo", "svc-a:GET:/orders"], delFramework: ["ANY /_profiler/{token}"] });
    // `/v2/orders` coincide con `/orders` salvo por un prefijo que el índice no vio.
    expect(r.porPrefijo).toEqual([{ framework: "GET /v2/orders", grafo: "svc-a:GET:/orders" }]);
  });
});
