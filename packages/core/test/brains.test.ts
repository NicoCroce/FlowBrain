import { describe, expect, it } from "vitest";
import { lightBrain, registryCrossings, crossingsBetween, crossDriftOf, crossImpact, connectionsSummary, crossTraces, type Graph, type GraphNode } from "../src/index.js";

const node = (id: string, type: GraphNode["type"], attributes: Record<string, unknown> = {}): GraphNode => ({ updated: null, aliases: [], attributes: attributes, status: "active", id, name: id, origin: "parser", page: null, summary: null, technology: [], type: type, verified: null });

/**
 * A front with two calls its brain could not join: one inside a hook that a screen uses and another in a
 * loose script. The back, in another brain, serves both.
 */
const front: Graph = {
  version: 1,
  nodes: [node("svc-web", "svc"), node("svc-web:/pedidos", "screen", { path: "/pedidos", components: ["repo-web:src/Pedidos.tsx#Pedidos"] })],
  edges: [],
};
const back: Graph = {
  version: 1,
  nodes: [node("svc-api", "svc"), node("svc-api:GET:/pedidos", "endpoint", { method: "GET", path: "/pedidos" }), node("svc-api:POST:/pedidos", "endpoint", { method: "POST", path: "/pedidos" })],
  edges: [],
};
const pending = (evidence: string, method: string) => ({ verb: "calls", from: "svc-web", evidence: evidence, call: { method: method, path: "/pedidos", base: "API_URL" } });
const extraction = JSON.stringify({ pending: [pending("repo-web:src/hooks/usePedidos.ts#L3", "GET"), pending("repo-web:scripts/carga.ts#L2", "POST")] });
const files = JSON.stringify({
  repo: "repo-web",
  files: [
    { path: "src/Pedidos.tsx", symbols: [{ name: "Pedidos", type: "function", line: 2, end: 6 }], invokes: [{ from: "Pedidos", file: "src/hooks/usePedidos.ts", symbol: "usePedidos", line: 3 }] },
    { path: "src/hooks/usePedidos.ts", symbols: [{ name: "usePedidos", type: "function", line: 1, end: 5 }] },
    { path: "scripts/carga.ts", symbols: [{ name: "cargar", type: "function", line: 1, end: 4 }] },
  ],
});

describe("crossings between brains", () => {
  it("each call says from which screens it is reached; the one that belongs to none is left under the service's name", () => {
    const { crossings: crossings } = crossingsBetween(lightBrain("front", front, [extraction], [files]), lightBrain("back", back, []), []);
    expect(crossings.map((c) => `${c.from.evidence} [${c.from.screens.join(",")}] → ${c.toward.endpoint}`)).toEqual([
      "repo-web:scripts/carga.ts#L2 [] → svc-api:POST:/pedidos",
      "repo-web:src/hooks/usePedidos.ts#L3 [svc-web:/pedidos] → svc-api:GET:/pedidos",
    ]);
    expect(connectionsSummary(crossings, []).map((r) => [r.calls, r.endpoints, r.screens])).toEqual([[2, 2, 1]]);
  });

  it("impact crosses brains: the screens that call a reached endpoint and their features; the call without a screen is left as a service", () => {
    const withFeat: Graph = { ...front, nodes: [...front.nodes, { ...node("feat-pedidos", "feat"), name: "Pedidos" }], edges: [{ from: "svc-web:/pedidos", verb: "implements", to: "feat-pedidos" } as Graph["edges"][number]] };
    const f = lightBrain("front", withFeat, [extraction], [files]), b = lightBrain("back", back, []);
    const { crossings: crossings } = crossingsBetween(f, b, []);
    expect(crossImpact("back", ["svc-api:GET:/pedidos", "svc-api:POST:/pedidos"], crossings, [f, b])).toEqual([
      {
        brain: "front",
        features: [{ id: "feat-pedidos", name: "Pedidos", screens: 1 }],
        screens: [{ id: "svc-web:/pedidos", endpoints: ["svc-api:GET:/pedidos"], ev: "repo-web:src/hooks/usePedidos.ts#L3", unconfirmed: true }],
        services: [{ svc: "svc-web", endpoint: "svc-api:POST:/pedidos", ev: "repo-web:scripts/carga.ts#L2", unconfirmed: true }],
      },
    ]);
    // An endpoint nobody from outside calls reaches nothing; crossings toward another brain do not count either.
    expect(crossImpact("back", ["svc-api:DELETE:/pedidos"], crossings, [f, b])).toEqual([]);
    expect(crossImpact("other", ["svc-api:GET:/pedidos"], crossings, [f, b])).toEqual([]);
  });

  it("without the file structure, screens are not invented", () => {
    const { crossings: crossings } = crossingsBetween(lightBrain("front", front, [extraction]), lightBrain("back", back, []), []);
    expect(crossings.map((c) => c.from.screens)).toEqual([[], []]);
  });

  it("an internal call of the service itself crosses to no brain, and a wildcard does not catch static files", () => {
    const call = (evidence: string, path: string, base: string) => ({ verb: "calls", from: "svc-web", evidence: evidence, call: { method: "GET", path: path, base } });
    const ext = JSON.stringify({ pending: [call("repo-web:src/i18n.ts#L4", "/locales/es", ""), call("repo-web:src/api.ts#L9", "/pedidos", "API_URL"), call("repo-web:src/version.ts#L2", "/api/version.json", "API_URL"), call("repo-web:src/corto.ts#L2", "/api/abc123", "API_URL")] });
    const api: Graph = { version: 1, nodes: [node("svc-api", "svc"), ...["/pedidos", "/locales/{idioma}", "/api/{token}"].map((r) => node(`svc-api:GET:${r}`, "endpoint", { method: "GET", path: r }))], edges: [] };
    const f = lightBrain("front", front, [ext]), b = lightBrain("back", api, []);
    const a = (r: { crossings: Array<{ from: { evidence: string }; toward: { endpoint: string } }> }) => r.crossings.map((c) => `${c.from.evidence} → ${c.toward.endpoint}`).sort();
    // Without declaring anything, /locales/es joins the back. The static file does not: `{token}` does not serve a `.json`.
    expect(a(crossingsBetween(f, b, []))).toEqual(["repo-web:src/api.ts#L9 → svc-api:GET:/pedidos", "repo-web:src/corto.ts#L2 → svc-api:GET:/api/{token}", "repo-web:src/i18n.ts#L4 → svc-api:GET:/locales/{idioma}"]);
    // Declared internal those with a relative URL: they leave the crossings and are annotated.
    const internal = { of: { brain: "front", svc: "svc-web" }, by: null };
    const r = crossingsBetween(f, b, [], [internal]);
    expect(a(r)).toEqual(["repo-web:src/api.ts#L9 → svc-api:GET:/pedidos", "repo-web:src/corto.ts#L2 → svc-api:GET:/api/{token}"]);
    expect(r.internal).toEqual([{ brain: "front", svc: "svc-web", evidence: "repo-web:src/i18n.ts#L4" }]);
    // With `by`, those that carry it in the base or at the start of the path; those of another service or another brain do not.
    expect(crossingsBetween(f, b, [], [{ ...internal, by: "/api/" }]).internal.map((i) => i.evidence)).toEqual(["repo-web:src/corto.ts#L2", "repo-web:src/version.ts#L2"]);
    expect(crossingsBetween(f, b, [], [{ of: { brain: "front", svc: "svc-otro" }, by: null }]).internal).toEqual([]);
    expect(crossDriftOf("front", registryCrossings([f, b], () => true, [], [internal]), ["back"]).internal).toEqual(new Set(["repo-web:src/i18n.ts#L4"]));
  });

  it("a call that matches an endpoint in two brains is joined to neither until a connection says which one it goes to", () => {
    const old: Graph = { version: 1, nodes: [node("svc-vieja", "svc"), node("svc-vieja:GET:/pedidos", "endpoint", { method: "GET", path: "/pedidos" })], edges: [] };
    const f = lightBrain("front", front, [extraction], [files]), b = lightBrain("back", back, []), v = lightBrain("viejo", old, []);
    const all = () => true;
    const r = registryCrossings([f, b, v], all, []);
    // GET /pedidos is in both; POST /pedidos only in the back.
    expect(r.crossings.map((c) => c.toward.endpoint)).toEqual(["svc-api:POST:/pedidos"]);
    expect(r.acrossBrains).toEqual([{ base: "API_URL", candidates: ["back/svc-api:GET:/pedidos", "viejo/svc-vieja:GET:/pedidos"], brain: "front", evidence: "repo-web:src/hooks/usePedidos.ts#L3", method: "GET", path: "/pedidos", svc: "svc-web" }]);
    const connection = { from: { brain: "front", svc: "svc-web" }, toward: { brain: "viejo", svc: "svc-vieja" }, by: "API_URL", origin: "model" as const, evidence: [], note: null };
    const d = registryCrossings([f, b, v], all, [connection]);
    // Declared: everything that goes through that base is for the old one; what the old one does not serve is not pinned on the other.
    expect(d.crossings.map((c) => `${c.toward.brain}/${c.toward.endpoint} ${c.declared}`)).toEqual(["viejo/svc-vieja:GET:/pedidos true"]);
    expect(d.acrossBrains).toEqual([]);
    expect(connectionsSummary(d.crossings, [connection]).map((x) => [x.toward, x.origin, x.calls])).toEqual([["viejo/svc-vieja", "model", 1]]);
  });

  it("a call the declared brain serves as well is not given to another one because its base is unknown", () => {
    const login = (svc: string, path: string): Graph => ({ version: 1, nodes: [node(svc, "svc"), node(`${svc}:POST:${path}`, "endpoint", { method: "POST", path })], edges: [] });
    const call = (base: string) => JSON.stringify({ pending: [{ verb: "calls", from: "svc-web", evidence: "repo-web:scripts/carga.ts#L2", call: { method: "POST", path: "/login", base } }] });
    const connection = { from: { brain: "front", svc: "svc-web" }, toward: { brain: "nest", svc: "svc-nest" }, by: "apiBaseUrl", origin: "person" as const, evidence: [], note: null };
    const nest = lightBrain("nest", login("svc-nest", "/api/login"), []), office = lightBrain("office", login("svc-office", "/api/auth/login"), []);
    const run = (base: string, brains = [nest, office]) => registryCrossings([lightBrain("front", front, [call(base)]), ...brains], () => true, [connection]);
    expect(run("${apiUrl}").crossings).toEqual([]);
    expect(run("${apiUrl}").acrossBrains.map((x) => x.candidates)).toEqual([["office/svc-office:POST:/api/auth/login", "nest/svc-nest:POST:/api/login"]]);
    // With the declared base it goes where the connection says; and what the declared brain does not serve can still be another's.
    expect(run("${env.apiBaseUrl}").crossings.map((c) => c.toward.brain)).toEqual(["nest"]);
    const other = lightBrain("nest", login("svc-nest", "/api/orders"), []);
    const probable = run("${apiUrl}", [other, office]);
    expect(probable.crossings.map((c) => [c.toward.brain, c.declared])).toEqual([["office", false]]);
    // But only as probable: whoever asks reads that nothing confirms it (dec. 382).
    expect([...crossDriftOf("front", probable, ["nest", "office"]).outgoing.values()]).toEqual([{ brain: "office", endpoint: "svc-office:POST:/api/auth/login", unconfirmed: true }]);
    expect([...crossDriftOf("front", run("${env.apiBaseUrl}"), ["nest", "office"]).outgoing.values()]).toEqual([{ brain: "nest", endpoint: "svc-nest:POST:/api/login" }]);
  });

  it("end-to-end trace: a brain's screen reaches the other's table, with each id labeled with its brain", () => {
    const api: Graph = {
      version: 1,
      nodes: [...back.nodes.map((n) => (n.id === "svc-api:GET:/pedidos" ? { ...n, attributes: { ...n.attributes, evidence: "repo-api:src/pedidos.controller.ts#L3" } } : n)), node("table-pedidos", "table")],
      edges: [],
    };
    const apiFiles = JSON.stringify({
      repo: "repo-api",
      files: [
        { path: "src/pedidos.controller.ts", symbols: [{ name: "PedidosController.listar", type: "method", line: 3, end: 5 }], invokes: [{ from: "PedidosController.listar", file: "src/pedidos.repository.ts", symbol: "PedidosRepository.todos", line: 4 }] },
        { path: "src/pedidos.repository.ts", symbols: [{ name: "PedidosRepository.todos", type: "method", line: 2, end: 4 }] },
      ],
    });
    const apiExtraction = JSON.stringify({ accesses: [{ from: "svc-api", verb: "reads_from", to: "table-pedidos", endpoint: null, evidence: "repo-api:src/pedidos.repository.ts#L3" }] });
    const sources = [{ name: "front", graph: front, extractions: [extraction], files: [files] }, { name: "back", graph: api, extractions: [apiExtraction], files: [apiFiles] }];
    const { crossings: crossings } = crossingsBetween(lightBrain("front", front, [extraction], [files]), lightBrain("back", api, [apiExtraction], [apiFiles]), []);
    const t = crossTraces(sources, crossings);
    const line = (p: { level: number; symbol: string; touches: Array<{ verb: string; to: string; endpoint: string | null }> }) => `${p.level} ${p.symbol}${p.touches.map((x) => ` → ${x.verb} ${x.endpoint ?? x.to}`).join("")}`;
    expect(Object.keys(t.screens)).toEqual(["front/svc-web:/pedidos"]);
    expect(t.screens["front/svc-web:/pedidos"]!.steps.map(line)).toEqual(["0 Pedidos", "1 usePedidos → calls back/svc-api:GET:/pedidos"]);
    expect(t.screens["front/svc-web:/pedidos"]!.endpoints).toEqual(["back/svc-api:GET:/pedidos"]);
    // The loose script belongs to no screen, but its trace starts at its file: what its endpoint runs is walked too (dec. 381).
    expect(Object.keys(t.backs)).toEqual(["back/svc-api:GET:/pedidos", "back/svc-api:POST:/pedidos"]);
    expect(t.backs["back/svc-api:GET:/pedidos"]!.steps.map(line)).toEqual(["0 PedidosController.listar", "1 PedidosRepository.todos → reads_from back/table-pedidos"]);
    // Without crossings (communication off) there are no traces.
    expect(crossTraces(sources, [])).toEqual({ screens: {}, backs: {} });
  });

  it("the trace follows from one back to another: the API that charges through the payments service reaches the payments table", () => {
    const api: Graph = { version: 1, nodes: [node("svc-api", "svc"), node("svc-api:GET:/pedidos", "endpoint", { method: "GET", path: "/pedidos", evidence: "repo-api:src/pedidos.py#L3" })], edges: [] };
    const apiFiles = JSON.stringify({ repo: "repo-api", files: [{ path: "src/pedidos.py", symbols: [{ name: "listar", type: "function", line: 3, end: 6 }] }] });
    const apiExtraction = JSON.stringify({ pending: [{ verb: "calls", from: "svc-api", evidence: "repo-api:src/pedidos.py#L5", call: { method: "POST", path: "/v1/cobros", base: "PAGOS_URL" } }] });
    const payments: Graph = { version: 1, nodes: [node("svc-payments", "svc"), node("svc-payments:POST:/v1/cobros", "endpoint", { method: "POST", path: "/v1/cobros", evidence: "repo-payments:handlers.go#L10" }), node("svc-payments:GET:/v1/payments/{id}", "endpoint", { method: "GET", path: "/v1/payments/{id}" }), node("table-payments", "table")], edges: [] };
    const paymentsFiles = JSON.stringify({ repo: "repo-payments", files: [{ path: "handlers.go", symbols: [{ name: "Cobrar", type: "function", line: 10, end: 14 }] }] });
    const paymentsExtraction = JSON.stringify({ accesses: [{ from: "svc-payments", verb: "writes_to", to: "table-payments", endpoint: null, evidence: "repo-payments:handlers.go#L12" }] });
    const frontApi = JSON.stringify({ pending: [pending("repo-web:src/hooks/usePedidos.ts#L3", "GET"), { verb: "calls", from: "svc-web", evidence: "repo-web:src/hooks/usePedidos.ts#L4", call: { method: "GET", path: "/clubes", base: "API_URL" } }] });
    const light = [lightBrain("front", front, [frontApi], [files]), lightBrain("api", api, [apiExtraction], [apiFiles]), lightBrain("payments", payments, [paymentsExtraction], [paymentsFiles])];
    const { crossings: crossings, acrossBrains: brainsBetween } = registryCrossings(light, () => true, []);
    // `GET /clubes` is not `GET /v1/pagos/{id}`: a parameter alone is not enough to join a call.
    expect(crossings.map((c) => `${c.from.brain} → ${c.toward.brain}/${c.toward.endpoint}`).sort()).toEqual(["api → payments/svc-payments:POST:/v1/cobros", "front → api/svc-api:GET:/pedidos"]);
    expect(brainsBetween).toEqual([]);
    const t = crossTraces(
      [
        { name: "front", graph: front, extractions: [frontApi], files: [files] },
        { name: "api", graph: api, extractions: [apiExtraction], files: [apiFiles] },
        { name: "payments", graph: payments, extractions: [paymentsExtraction], files: [paymentsFiles] },
      ],
      crossings,
    );
    const line = (p: { level: number; symbol: string; touches: Array<{ verb: string; to: string; endpoint: string | null }> }) => `${p.level} ${p.symbol}${p.touches.map((x) => ` → ${x.verb} ${x.endpoint ?? x.to}`).join("")}`;
    expect(Object.keys(t.backs)).toEqual(["api/svc-api:GET:/pedidos", "payments/svc-payments:POST:/v1/cobros"]);
    expect(t.backs["api/svc-api:GET:/pedidos"]!.steps.map(line)).toEqual(["0 listar → calls payments/svc-payments:POST:/v1/cobros"]);
    expect(t.backs["payments/svc-payments:POST:/v1/cobros"]!.steps.map(line)).toEqual(["0 Cobrar → writes_to payments/table-payments"]);
  });

  it("a back that asks another brain for data (BFF): its endpoint's trace continues in the other, and the connection says which screens reach it", () => {
    // The shop: its screen calls its own back over HTTP (already joined in its brain) and that back asks the core for the customers.
    const shop: Graph = {
      version: 1,
      nodes: [
        node("svc-app", "svc"),
        node("svc-bff", "svc"),
        node("svc-app:/clientes", "screen", { path: "/clientes", components: ["repo-shop:app/Clientes.tsx#Clientes"] }),
        node("svc-bff:GET:/api/clientes", "endpoint", { method: "GET", path: "/api/clientes", evidence: "repo-shop:server/clientes.controller.ts#L2" }),
        node("svc-bff:GET:/api/salud", "endpoint", { method: "GET", path: "/api/salud", evidence: "repo-shop:server/salud.ts#L1" }),
      ],
      edges: [],
    };
    const shopFiles = JSON.stringify({
      repo: "repo-shop",
      files: [
        { path: "app/Clientes.tsx", symbols: [{ name: "Clientes", type: "function", line: 1, end: 5 }] },
        { path: "server/clientes.controller.ts", symbols: [{ name: "ClientesController.listar", type: "method", line: 2, end: 4 }], invokes: [{ from: "ClientesController.listar", file: "server/clientes.repository.ts", symbol: "ClientesRepository.todos", line: 3 }] },
        { path: "server/clientes.repository.ts", symbols: [{ name: "ClientesRepository.todos", type: "method", line: 2, end: 6 }] },
        { path: "server/salud.ts", symbols: [{ name: "salud", type: "function", line: 1, end: 2 }] },
      ],
    });
    const shopExtraction = JSON.stringify({
      edges: [{ from: "svc-app", verb: "calls", to: "svc-bff", endpoint: "svc-bff:GET:/api/clientes", evidence: "repo-shop:app/Clientes.tsx#L3" }],
      pending: [{ verb: "calls", from: "svc-bff", evidence: "repo-shop:server/clientes.repository.ts#L4", call: { method: "GET", path: "/api/clientes.todos", base: "core_url" } }],
    });
    const core: Graph = { version: 1, nodes: [node("svc-core", "svc"), node("svc-core:GET:/api/clientes.todos", "endpoint", { method: "GET", path: "/api/clientes.todos", evidence: "repo-core:clientes.ts#L5" }), node("table-clientes", "table")], edges: [] };
    const coreFiles = JSON.stringify({ repo: "repo-core", files: [{ path: "clientes.ts", symbols: [{ name: "Clientes.todos", type: "method", line: 5, end: 9 }] }] });
    const coreExtraction = JSON.stringify({ accesses: [{ from: "svc-core", verb: "reads_from", to: "table-clientes", endpoint: null, evidence: "repo-core:clientes.ts#L7" }] });
    const lt = lightBrain("tienda", shop, [shopExtraction], [shopFiles]);
    // No screen reaches the back's call through code; through its own endpoint, yes.
    expect(lt.pending.map((p) => [p.evidence, p.screens, p.screensByBackend])).toEqual([["repo-shop:server/clientes.repository.ts#L4", [], ["svc-app:/clientes"]]]);
    const { crossings: crossings } = registryCrossings([lt, lightBrain("core", core, [coreExtraction], [coreFiles])], () => true, []);
    expect(crossings.map((c) => [c.from.screens, c.from.screensByBackend, `${c.toward.brain}/${c.toward.endpoint}`])).toEqual([[[], ["svc-app:/clientes"], "core/svc-core:GET:/api/clientes.todos"]]);
    expect(connectionsSummary(crossings, []).map((x) => [x.from, x.toward, x.calls, x.screens, x.screensByTheirBackend])).toEqual([["tienda/svc-bff", "core/svc-core", 1, 0, 1]]);
    const t = crossTraces(
      [
        { name: "tienda", graph: shop, extractions: [shopExtraction], files: [shopFiles] },
        { name: "core", graph: core, extractions: [coreExtraction], files: [coreFiles] },
      ],
      crossings,
    );
    const line = (p: { level: number; symbol: string; touches: Array<{ verb: string; to: string; endpoint: string | null }> }) => `${p.level} ${p.symbol}${p.touches.map((x) => ` → ${x.verb} ${x.endpoint ?? x.to}`).join("")}`;
    // The shop's endpoint that reaches the call enters (the health one does not) and, through it, the core's down to its table.
    expect(Object.keys(t.backs)).toEqual(["core/svc-core:GET:/api/clientes.todos", "tienda/svc-bff:GET:/api/clientes"]);
    expect(t.backs["tienda/svc-bff:GET:/api/clientes"]!.steps.map(line)).toEqual(["0 ClientesController.listar", "1 ClientesRepository.todos → calls core/svc-core:GET:/api/clientes.todos"]);
    expect(t.backs["core/svc-core:GET:/api/clientes.todos"]!.steps.map(line)).toEqual(["0 Clientes.todos → reads_from core/table-clientes"]);
    expect(t.screens).toEqual({});
  });

  it("between two matching paths the more literal one wins, like in a router", () => {
    const g: Graph = { version: 1, nodes: [node("svc-api", "svc"), node("svc-api:POST:/api/login", "endpoint", { method: "POST", path: "/api/login" }), node("svc-api:POST:/api/imagen/{id}", "endpoint", { method: "POST", path: "/api/imagen/{id}" })], edges: [] };
    const calls = (path: string) => JSON.stringify({ pending: [{ verb: "calls", from: "svc-web", evidence: "repo-web:src/api.ts#L1", call: { method: "POST", path: path, base: "API" } }] });
    const crosses = (path: string) => crossingsBetween(lightBrain("front", front, [calls(path)]), lightBrain("back", g, []), []);
    expect(crosses("/login").crossings.map((c) => c.toward.endpoint)).toEqual(["svc-api:POST:/api/login"]);
    // A single candidate with a parameter still holds.
    expect(crosses("/imagen/7").crossings.map((c) => c.toward.endpoint)).toEqual(["svc-api:POST:/api/imagen/{id}"]);
  });
});
