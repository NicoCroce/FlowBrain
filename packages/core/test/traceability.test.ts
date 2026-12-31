import { describe, expect, it } from "vitest";
import { QueryError, createContext, inPathsOf, traceWalks, flowNetwork, graphNetwork, traceability, traceabilityOf, traceView, type NetworkEntry, type Graph, type GraphNode, type Step } from "../src/index.js";

const step = (symbol: string, evidence: string, level: number, touches: Step["touches"] = [], extra: Partial<Step> = {}): Step => ({ symbol: symbol, evidence: evidence, layer: "logic", level: level, from: null, touches: touches, ...extra });

/**
 * Two brains: a front (`web`) with two screens of the same feature and a back (`api`) with two endpoints that
 * share the repository. The bookings screen calls the GET over HTTP (cross trace).
 */
const entry = (): NetworkEntry => ({
  multi: true,
  nodes: [
    { id: "web/feat-reservas", type: "feat", c: 0 },
    { id: "web/svc-web", type: "svc", c: 0 },
    { id: "web/svc-web:screen:/reservas", type: "screen", c: 0 },
    { id: "web/svc-web:screen:/perfil", type: "screen", c: 0 },
    { id: "web/svc-web:component:Boton", type: "component", c: 0, name: "Boton", file: "web/repo-web:ds/Boton.tsx" },
    { id: "web/repo-web:src/Reservas.tsx", type: "file", c: 0 },
    { id: "web/repo-web:src/useReservas.ts", type: "file", c: 0 },
    { id: "web/repo-web:ds/Boton.tsx", type: "file", c: 0 },
    { id: "api/feat-agenda", type: "feat", c: 1 },
    { id: "api/svc-api", type: "svc", c: 1 },
    { id: "api/svc-api:GET:/reservas", type: "endpoint", c: 1 },
    { id: "api/svc-api:POST:/reservas", type: "endpoint", c: 1 },
    { id: "api/svc-api:DELETE:/reservas", type: "endpoint", c: 1 },
    { id: "api/table-reservas", type: "table", c: 1 },
    { id: "api/table-auditoria", type: "table", c: 1 },
    { id: "api/queue-avisos", type: "queue", c: 1 },
    { id: "api/repo-api:src/reservas.repo.ts", type: "file", c: 1 },
    { id: "api/repo-api:src/reservas.service.ts", type: "file", c: 1 },
  ],
  edges: [
    { s: "web/svc-web:screen:/reservas", h: "web/feat-reservas", v: "implements", ev: "repo-web:src/rutas.tsx#L3" },
    { s: "web/svc-web:screen:/perfil", h: "web/feat-reservas", v: "implements", ev: "repo-web:src/rutas.tsx#L4" },
    { s: "web/svc-web:screen:/reservas", h: "web/svc-web:component:Boton", v: "uses", ev: "repo-web:src/Reservas.tsx#L9" },
    { s: "web/svc-web:screen:/perfil", h: "web/svc-web:component:Boton", v: "uses", ev: "repo-web:src/Perfil.tsx#L9" },
    { s: "web/svc-web", h: "web/svc-web:screen:/reservas", v: "contains" },
    { s: "api/svc-api:GET:/reservas", h: "api/feat-agenda", v: "implements", ev: "repo-api:src/reservas.controller.ts#L5" },
    { s: "api/svc-api:POST:/reservas", h: "api/feat-agenda", v: "implements", ev: "repo-api:src/reservas.controller.ts#L9" },
    { s: "api/svc-api:DELETE:/reservas", h: "api/feat-agenda", v: "implements", ev: "repo-api:src/reservas.controller.ts#L14" },
    // The same as the steps say, at piece level: it is not duplicated.
    { s: "api/svc-api:GET:/reservas", h: "api/table-reservas", v: "reads_from", ev: "repo-api:src/reservas.repo.ts#L4" },
    // What the walk did not reach (it was cut): it is completed from the graph.
    { s: "api/svc-api:POST:/reservas", h: "api/table-auditoria", v: "writes_to", ev: "repo-api:src/auditoria.ts#L2" },
    { s: "web/svc-web:screen:/reservas", h: "api/svc-api", v: "calls", p: "api/svc-api:GET:/reservas", ev: "repo-web:src/useReservas.ts#L6" },
  ],
  cards: [
    {
      id: "api/feat-agenda",
      walks: [
        {
          endpoint: "api/svc-api:GET:/reservas",
          steps: [
            step("ReservasController.listar", "repo-api:src/reservas.controller.ts#L5", 0),
            step("ReservasService.listar", "repo-api:src/reservas.service.ts#L3", 1),
            step("ReservasRepo.buscar", "repo-api:src/reservas.repo.ts#L4", 2, [{ verb: "reads_from", to: "api/table-reservas", endpoint: null }]),
            step("ReservasService.avisar", "repo-api:src/reservas.service.ts#L12", 1, [{ verb: "publishes_to", to: "api/queue-avisos", endpoint: null }]),
          ],
        },
        {
          endpoint: "api/svc-api:POST:/reservas",
          truncated: true,
          steps: [
            step("ReservasController.crear", "repo-api:src/reservas.controller.ts#L9", 0),
            step("ReservasRepo.buscar", "repo-api:src/reservas.repo.ts#L4", 1, [{ verb: "reads_from", to: "api/table-reservas", endpoint: null }], { repeats: "before" }),
            step("ReservasRepo.legado", "repo-api:src/reservas.repo.ts#L20", 1, [{ verb: "writes_to", to: "reservas_viejas", endpoint: null, noPage: true }], { notice: "unresolved table access" }),
          ],
        },
        { endpoint: "api/svc-api:DELETE:/reservas", steps: [] },
      ],
    },
  ],
  cross: {
    screens: {
      "web/svc-web:screen:/reservas": {
        steps: [
          step("Reservas", "repo-web:src/Reservas.tsx#L2", 0, [], { layer: "interface" }),
          step("useReservas", "repo-web:src/useReservas.ts#L1", 1, [{ verb: "calls", to: "api/svc-api", endpoint: "api/svc-api:GET:/reservas" }]),
        ],
      },
    },
    backs: {},
  },
  gaps: [{ pref: "web/", ev: "repo-web:src/useReservas.ts#L8", text: "GET ${base}/extra" }],
});

const ids = (t: ReturnType<typeof traceability>) => t!.nodes.map((n) => n.id);

describe("traceability of a node", () => {
  it("from a script no screen reaches: its functions, the call to the other brain and what runs there down to the table", () => {
    const e = entry();
    const file = "web/repo-web:scripts/carga.ts", lib = "web/repo-web:scripts/env.ts";
    e.nodes.push({ id: file, type: "file", c: 0 }, { id: lib, type: "file", c: 0 });
    const main = { file, symbol: "main", line: 3 }, read = { file: lib, symbol: "readEnv", line: 1 };
    e.code = [
      { from: main, to: read, line: 4 },
      // The code a screen already reaches keeps its walk: the index adds nothing to it.
      { from: { file: "web/repo-web:src/useReservas.ts", symbol: "useReservas", line: 1 }, to: read, line: 2 },
    ];
    e.fileCalls = [{ from: main, endpoint: "api/svc-api:GET:/reservas", ev: "repo-web:scripts/carga.ts#L5" }];
    const t = traceability(flowNetwork(e), file)!;
    expect(ids(t)).toEqual(expect.arrayContaining([`m:${file}#main`, `m:${lib}#readEnv`, "api/svc-api:GET:/reservas", "api/table-reservas", "api/queue-avisos"]));
    expect(ids(t).some((x) => x.includes("useReservas") || x.includes("screen"))).toBe(false);
    expect(t.edges.filter((a) => a.crosses).map((a) => [a.from, a.to, a.ev])).toEqual([[`m:${file}#main`, "api/svc-api:GET:/reservas", "repo-web:scripts/carga.ts#L5"]]);
    // Written outside any function, it leaves from the file.
    const loose = traceability(flowNetwork({ ...entry(), nodes: e.nodes, fileCalls: [{ from: { file, symbol: null, line: 5 }, endpoint: "api/svc-api:GET:/reservas", ev: "x" }] }), file)!;
    expect(loose.edges.find((a) => a.crosses)!.from).toBe(file);
    // The chain of a screen is the same with or without the index's calls.
    const screen = "web/svc-web:screen:/reservas";
    expect(traceability(flowNetwork({ ...entry(), code: e.code, nodes: e.nodes }), screen)).toEqual(traceability(flowNetwork({ ...entry(), nodes: e.nodes }), screen));
  });

  it("from a screen: climbs to its feature and descends through the hook and the HTTP to the other brain's table, without lateral neighbors", () => {
    const t = traceability(flowNetwork(entry()), "web/svc-web:screen:/reservas")!;
    expect(ids(t)).toEqual([
      "web/feat-reservas",
      "web/svc-web:screen:/reservas",
      "m:web/repo-web:src/Reservas.tsx#Reservas",
      "m:web/repo-web:src/useReservas.ts#useReservas",
      "api/svc-api:GET:/reservas",
      "web/svc-web",
      "m:api/repo-api:src/reservas.controller.ts#ReservasController.listar",
      "m:api/repo-api:src/reservas.service.ts#ReservasService.avisar",
      "m:api/repo-api:src/reservas.service.ts#ReservasService.listar",
      "m:api/repo-api:src/reservas.repo.ts#ReservasRepo.buscar",
      "api/queue-avisos",
      "api/table-reservas",
    ]);
    // Neither the feature's other screen, nor the component it draws, nor the POST that shares the repository.
    expect(ids(t)).not.toContain("web/svc-web:screen:/perfil");
    expect(ids(t)).not.toContain("api/svc-api:POST:/reservas");
    const hop = t.edges.filter((a) => a.crosses);
    expect(hop).toEqual([{ from: "m:web/repo-web:src/useReservas.ts#useReservas", to: "api/svc-api:GET:/reservas", verb: "calls", ev: "repo-web:src/useReservas.ts#L1", via: null, crosses: true }]);
    // The direct screen → endpoint edge is not added: the steps already reach that endpoint.
    expect(t.edges.some((a) => a.from === "web/svc-web:screen:/reservas" && a.to === "api/svc-api:GET:/reservas")).toBe(false);
    expect(t.gaps).toEqual([{ at: "m:web/repo-web:src/useReservas.ts#useReservas", text: "unresolved:GET ${base}/extra", ev: "repo-web:src/useReservas.ts#L8" }]);
    expect(t.truncated).toBeNull();
    expect(t.nodes.find((n) => n.id === "web/feat-reservas")!.side).toBe("up");
    expect(t.nodes.find((n) => n.id === "api/table-reservas")!.side).toBe("down");
  });

  it("from a table: climbs only through the methods that touch it, up to the screens and features of both brains", () => {
    const t = traceability(flowNetwork(entry()), "api/table-reservas")!;
    expect(ids(t)).toEqual(expect.arrayContaining(["web/feat-reservas", "web/svc-web:screen:/reservas", "api/feat-agenda", "api/svc-api:GET:/reservas", "api/svc-api:POST:/reservas", "m:api/repo-api:src/reservas.repo.ts#ReservasRepo.buscar"]));
    // The method that notifies through the queue does not touch the table: it is not in the chain.
    expect(ids(t)).not.toContain("m:api/repo-api:src/reservas.service.ts#ReservasService.avisar");
    expect(ids(t)).not.toContain("api/queue-avisos");
    expect(ids(t)).not.toContain("api/table-auditoria");
    expect(t.nodes.every((n) => n.side !== "down")).toBe(true);
  });

  it("from an endpoint with no known method or with a cut walk: the gaps are stated, not silenced", () => {
    const network = flowNetwork(entry());
    expect(traceability(network, "api/svc-api:DELETE:/reservas")!.gaps).toEqual([{ at: "api/svc-api:DELETE:/reservas", text: "no_method", ev: null }]);
    const post = traceability(network, "api/svc-api:POST:/reservas")!;
    expect(post.gaps.map((h) => h.text).sort()).toEqual(["no_page", "truncated", "unresolved table access"]);
    // The table without a page enters as its own table and the audit, which the walk did not reach, is completed from the graph.
    expect(ids(post)).toEqual(expect.arrayContaining(["t:api/reservas_viejas", "api/table-auditoria", "api/table-reservas"]));
  });

  it("from a file or a component: starts from the steps that live in it", () => {
    const network = flowNetwork(entry());
    const file = traceability(network, "api/repo-api:src/reservas.service.ts")!;
    expect(file.nodes.filter((n) => n.side === "origin").map((n) => n.id)).toEqual(["api/repo-api:src/reservas.service.ts", "m:api/repo-api:src/reservas.service.ts#ReservasService.avisar", "m:api/repo-api:src/reservas.service.ts#ReservasService.listar"]);
    expect(ids(file)).toEqual(expect.arrayContaining(["api/queue-avisos", "api/table-reservas", "web/svc-web:screen:/reservas"]));
    // A component climbs to the screens that draw it and to their features.
    const button = traceability(network, "web/svc-web:component:Boton")!;
    expect(ids(button).sort()).toEqual(["web/feat-reservas", "web/svc-web:component:Boton", "web/svc-web:screen:/perfil", "web/svc-web:screen:/reservas", "web/svc-web"].sort());
  });

  it("with a cap: keeps the closest and says how much was left out, by type", () => {
    const t = traceability(flowNetwork(entry()), "web/svc-web:screen:/reservas", 4)!;
    expect(t.nodes).toHaveLength(4);
    expect(t.truncated).toEqual({ total: 12, shown: 4, outside: { endpoint: 1, method: 5, queue: 1, table: 1 } });
    expect(t.edges.every((a) => ids(t).includes(a.from) && ids(t).includes(a.to))).toBe(true);
  });

  it("a reached service is not expanded; as an origin, it descends to what it contains", () => {
    const network = flowNetwork(entry());
    expect(traceability(network, "nada")).toBeNull();
    const svc = traceability(network, "web/svc-web")!;
    expect(ids(svc)).toContain("api/table-reservas");
    expect(ids(svc)).not.toContain("web/svc-web:screen:/perfil");
  });

  it("a back that calls another brain: its endpoint descends to the other's table and the calling repository is not left as an \"undetected table\"", () => {
    const WITHOUT_TABLE = "could not detect which table it accesses (possibly hand-built SQL or a dynamic table)";
    const network = flowNetwork({
      multi: true,
      nodes: [
        { id: "tienda/svc-bff", type: "svc", c: 0 },
        { id: "tienda/svc-bff:GET:/api/clientes", type: "endpoint", c: 0 },
        { id: "core/svc-core", type: "svc", c: 1 },
        { id: "core/svc-core:GET:/api/clientes.todos", type: "endpoint", c: 1 },
        { id: "core/table-clientes", type: "table", c: 1 },
      ],
      edges: [],
      // The shop's card, alone, does not know where the call goes: the repository is left with the notice.
      cards: [{ id: "tienda/feat-clientes", walks: [{ endpoint: "tienda/svc-bff:GET:/api/clientes", steps: [step("Ctrl.listar", "repo-shop:ctrl.ts#L2", 0), step("Repo.todos", "repo-shop:repo.ts#L2", 1, [], { notice: WITHOUT_TABLE })] }] }],
      // The traces between brains bring that same walk with the touch to the core's endpoint, and what the core executes.
      cross: {
        screens: {},
        backs: {
          "tienda/svc-bff:GET:/api/clientes": { steps: [step("Ctrl.listar", "repo-shop:ctrl.ts#L2", 0), step("Repo.todos", "repo-shop:repo.ts#L2", 1, [{ verb: "calls", to: "core/svc-core", endpoint: "core/svc-core:GET:/api/clientes.todos" }])] },
          "core/svc-core:GET:/api/clientes.todos": { steps: [step("Clientes.todos", "repo-core:clientes.ts#L5", 0, [{ verb: "reads_from", to: "core/table-clientes", endpoint: null }])] },
        },
      },
    });
    const t = traceability(network, "tienda/svc-bff:GET:/api/clientes")!;
    expect(t.nodes.filter((n) => n.side === "down").map((n) => n.id).sort()).toEqual([
      "core/svc-core:GET:/api/clientes.todos",
      "core/table-clientes",
      "m:core/repo-core:clientes.ts#Clientes.todos",
      "m:tienda/repo-shop:ctrl.ts#Ctrl.listar",
      "m:tienda/repo-shop:repo.ts#Repo.todos",
    ]);
    expect(t.gaps).toEqual([]);
    // And the other way around: the core's table climbs to the shop's endpoint.
    expect(traceability(network, "core/table-clientes")!.nodes.map((n) => n.id)).toContain("tienda/svc-bff:GET:/api/clientes");
  });

  it("a single brain, from the graph and the cards", () => {
    const n = (id: string, type: GraphNode["type"]): GraphNode => ({ updated: null, aliases: [], attributes: {}, status: "active", id, name: id, origin: "parser", page: null, summary: null, technology: [], type: type, verified: null });
    const e = (from: string, verb: string, until: string, evidence = "repo-a:x.ts#L1") => ({ from: from, verb: verb, to: until, evidence: evidence, confidence: 0.9, origin: "parser", status: "active", endpoint: null, data: null }) as unknown as Graph["edges"][number];
    const g: Graph = { version: 1, nodes: [n("feat-a", "feat"), n("svc-a", "svc"), n("svc-a:GET:/x", "endpoint"), n("table-x", "table")], edges: [e("svc-a:GET:/x", "implements", "feat-a"), e("svc-a:GET:/x", "reads_from", "table-x", "repo-a:x.ts#L7")] };
    const t = traceability(graphNetwork(g), "table-x")!;
    expect(ids(t)).toEqual(["feat-a", "svc-a:GET:/x", "svc-a", "table-x"]);
    expect(t.edges.find((a) => a.to === "table-x")!.ev).toBe("repo-a:x.ts#L7");
    expect(t.edges.every((a) => !a.crosses)).toBe(true);
    // The MCP tool: by name, with each step's layer and its evidence.
    const ctx = createContext(g, [], new Map());
    const r = traceabilityOf(ctx, { node: "table-x" });
    expect(r.chain.map((c) => `${c.piece} ${c.id} ${c.side} ${c.depth}`)).toEqual(["feature feat-a up 2", "endpoint svc-a:GET:/x up 1", "service/method svc-a up 2", "table table-x origin 0"]);
    expect(r.edges).toContainEqual({ from: "svc-a:GET:/x", verb: "reads_from", to: "table-x", ev: "repo-a:x.ts#L7" });
    expect(() => traceabilityOf(ctx, { node: "nada" })).toThrow(QueryError);
  });
  it("an executor shared by two endpoints does not open the other's walk (each edge remembers its owner)", () => {
    // `ejecutar` is a generic executor: each endpoint passes it through its use case. The steps of the two walks
    // share the node `m:…#ejecutar`, but going down from an endpoint only the edges of its walk are followed.
    const ev = (a: string, l: number) => `repo-api:src/${a}#L${l}`;
    const walk = (endpoint: string, ctrl: string, useCase: string, repo: string, table: string) => ({
      endpoint,
      steps: [
        step(ctrl, ev("pedidos.controller.ts", 3), 0),
        step("ejecutar", ev("ejecutor.ts", 1), 1),
        step("ErrorAdapter.adaptar", ev("errores.ts", 2), 2),
        step(`${useCase}.execute`, ev(`${useCase}.ts`, 4), 2),
        step(repo, ev("pedidos.repo.ts", 9), 3, [{ verb: "writes_to", to: table, endpoint: null }]),
      ],
    });
    const network = flowNetwork({
      nodes: [
        { id: "svc-api", type: "svc" },
        { id: "svc-api:POST:/pedidos", type: "endpoint" },
        { id: "svc-api:DELETE:/sesion", type: "endpoint" },
        { id: "table-pedidos", type: "table" },
        { id: "table-sesiones", type: "table" },
      ],
      edges: [],
      cards: [
        {
          id: "feat-api",
          walks: [
            walk("svc-api:POST:/pedidos", "PedidosController.crear", "CrearPedido", "PedidosRepo.insertar", "table-pedidos"),
            walk("svc-api:DELETE:/sesion", "SesionController.cerrar", "CerrarSesion", "SesionRepo.borrar", "table-sesiones"),
          ],
        },
      ],
    });
    const executor = "m:repo-api:src/ejecutor.ts#ejecutar";
    const post = traceability(network, "svc-api:POST:/pedidos")!;
    expect(ids(post)).toEqual(expect.arrayContaining([executor, "m:repo-api:src/CrearPedido.ts#CrearPedido.execute", "m:repo-api:src/errores.ts#ErrorAdapter.adaptar", "table-pedidos"]));
    expect(ids(post)).not.toContain("m:repo-api:src/CerrarSesion.ts#CerrarSesion.execute");
    expect(ids(post)).not.toContain("table-sesiones");
    // From the table, it climbs only through the endpoint that writes it, even though both call the executor.
    const tableTrace = traceability(network, "table-sesiones")!;
    expect(ids(tableTrace)).toContain("svc-api:DELETE:/sesion");
    expect(ids(tableTrace)).not.toContain("svc-api:POST:/pedidos");
    // From the executor itself, both paths are its own.
    expect(ids(traceability(network, executor)!)).toEqual(expect.arrayContaining(["table-pedidos", "table-sesiones", "svc-api:POST:/pedidos", "svc-api:DELETE:/sesion"]));
  });

  it("edges to a table carry the columns they read or write: those of the steps (summed) and the graph's direct ones", () => {
    const network = flowNetwork({
      nodes: [
        { id: "svc-api", type: "svc" },
        { id: "svc-api:POST:/clave", type: "endpoint" },
        { id: "svc-api:GET:/perfil", type: "endpoint" },
        { id: "table-usuarios", type: "table" },
        { id: "repo-api:src/job.ts", type: "file" },
      ],
      edges: [{ s: "repo-api:src/job.ts", h: "table-usuarios", v: "writes_to", ev: "repo-api:src/job.ts#L4", col: ["low"] }],
      cards: [
        {
          id: "feat-api",
          walks: [
            {
              endpoint: "svc-api:POST:/clave",
              steps: [
                step("UsuariosController.cambiarClave", "repo-api:src/usuarios.controller.ts#L3", 0),
                step("UsuariosRepo.cambiarClave", "repo-api:src/usuarios.repo.ts#L20", 1, [{ verb: "writes_to", to: "table-usuarios", endpoint: null, columns: ["clave", "renovar_clave"] }]),
                step("UsuariosRepo.validar", "repo-api:src/usuarios.repo.ts#L9", 1, [{ verb: "reads_from", to: "table-usuarios", endpoint: null }]),
              ],
            },
            {
              endpoint: "svc-api:GET:/perfil",
              steps: [
                step("UsuariosController.perfil", "repo-api:src/usuarios.controller.ts#L8", 0),
                step("UsuariosRepo.cambiarClave", "repo-api:src/usuarios.repo.ts#L20", 1, [{ verb: "writes_to", to: "table-usuarios", endpoint: null, columns: ["actualizado"] }]),
              ],
            },
          ],
        },
      ],
    });
    const t = traceability(network, "table-usuarios")!;
    const a = (from: string) => t.edges.find((x) => x.from === from && x.to === "table-usuarios")!;
    // The same access seen by two walks adds up their columns; one without columns invents none.
    expect(a("m:repo-api:src/usuarios.repo.ts#UsuariosRepo.cambiarClave").columns).toEqual(["actualizado", "clave", "renovar_clave"]);
    expect(a("m:repo-api:src/usuarios.repo.ts#UsuariosRepo.validar").columns).toBeUndefined();
    expect(a("repo-api:src/job.ts").columns).toEqual(["low"]);
  });

  it("reading the main path: shared executors and utilities as cross-cutting, shortcuts by caller and levels", () => {
    const ev = (a: string) => `repo-api:src/${a}#L1`;
    const cards = [{
      id: "feat-x",
      walks: [{
        endpoint: "svc-api:POST:/x",
        steps: [
          step("Ctrl.run", ev("ctrl.ts"), 0),
          step("Svc.run", ev("svc.ts"), 1),
          step("exec", ev("exec.ts"), 2),
          step("Err.adapt", ev("err.ts"), 3),
          step("CasoA.execute", ev("a.ts"), 3),
          step("RepoA.save", ev("repo-a.ts"), 4, [{ verb: "writes_to", to: "table-a", endpoint: null }]),
          step("exec", ev("exec.ts"), 4),
          step("CasoB.execute", ev("b.ts"), 5),
          step("Err.adapt", ev("err.ts"), 6),
          step("RepoB.get", ev("repo-b.ts"), 6, [{ verb: "reads_from", to: "table-b", endpoint: null }]),
        ],
      }],
    }];
    const network = flowNetwork({ nodes: [{ id: "svc-api", type: "svc" }, { id: "svc-api:POST:/x", type: "endpoint" }, { id: "table-a", type: "table" }, { id: "table-b", type: "table" }], edges: [], cards: cards });
    const t = traceability(network, "svc-api:POST:/x")!;
    const m = (a: string, s: string) => `m:repo-api:src/${a}#${s}`;
    const v = traceView(t, traceWalks(cards));
    expect(v.hidden).toEqual({ [m("exec.ts", "exec")]: "e", [m("err.ts", "Err.adapt")]: "u" });
    expect(v.edges.filter((a) => a.by).map((a) => [a.from, a.to, a.by]).sort()).toEqual([
      [m("a.ts", "CasoA.execute"), m("b.ts", "CasoB.execute"), ["exec"]],
      [m("svc.ts", "Svc.run"), m("a.ts", "CasoA.execute"), ["exec"]],
    ]);
    expect(v.chips[m("b.ts", "CasoB.execute")]).toEqual(["Err.adapt"]);
    expect(v.column[m("repo-b.ts", "RepoB.get")]!.order).toBe(4);
    // Without the walks it cannot be joined to anyone: the executor stays in sight (no path is invented).
    const without = traceView(t, []);
    expect(without.hidden[m("exec.ts", "exec")]).toBeUndefined();
    expect(without.edges.some((a) => a.by)).toBe(false);
  });
});

describe("shared executor: traceability follows the walks' stacks (dec. 259)", () => {
  // generateManual: the controller runs GenerateDailyReport through executeUseCase, which in turn runs GetExpiringLicenses
  // and GetStatisticalSummary through the same executeUseCase; GetStatisticalSummary runs CountPending. A single
  // `executeUseCase` box with three callers.
  const ex = "repo:src/ExecuteUseCase.ts#L1";
  const network = () =>
    flowNetwork({
      nodes: [
        { id: "svc:POST:/generar", type: "endpoint" },
        { id: "table-licencias", type: "table" },
        { id: "table-pendientes", type: "table" },
        { id: "repo:src/Licencias.repo.ts", type: "file" },
      ],
      edges: [],
      cards: [
        {
          id: "feat-reporte",
          walks: [
            {
              endpoint: "svc:POST:/generar",
              steps: [
                step("Controller.generar", "repo:src/Controller.ts#L1", 0),
                step("executeUseCase", ex, 1),
                step("GenerateDailyReport.execute", "repo:src/Generate.ts#L1", 2),
                step("executeUseCase", ex, 3),
                step("GetExpiringLicenses.execute", "repo:src/Expiring.ts#L1", 4),
                step("LicenciasRepo.vencen", "repo:src/Licencias.repo.ts#L1", 5, [{ verb: "reads_from", to: "table-licencias", endpoint: null }]),
                step("executeUseCase", ex, 3, [], { repeats: "before" }),
                step("GetStatisticalSummary.execute", "repo:src/Summary.ts#L1", 4),
                step("executeUseCase", ex, 5, [], { repeats: "before" }),
                step("CountPending.execute", "repo:src/Count.ts#L1", 6, [{ verb: "reads_from", to: "table-pendientes", endpoint: null }]),
              ],
            },
          ],
        },
      ] as unknown as NonNullable<NetworkEntry["cards"]>,
    });
  const methods = (t: ReturnType<typeof traceability>) => t!.nodes.filter((n) => n.type === "method").map((n) => n.name).sort();

  it("from the repository it climbs only through GetExpiringLicenses and GenerateDailyReport, not through the executor's other callers", () => {
    const t = traceability(network(), "repo:src/Licencias.repo.ts")!;
    expect(methods(t)).toEqual(["Controller.generar", "GenerateDailyReport.execute", "GetExpiringLicenses.execute", "LicenciasRepo.vencen", "executeUseCase"]);
    expect(ids(t)).toContain("svc:POST:/generar");
    expect(ids(t)).not.toContain("table-pendientes");
  });

  it("from the endpoint, everything that runs (there is nothing to restrict there)", () => {
    const t = traceability(network(), "svc:POST:/generar")!;
    expect(methods(t)).toContain("CountPending.execute");
    expect(ids(t)).toEqual(expect.arrayContaining(["table-licencias", "table-pendientes"]));
  });

  it("hidden layers: the piece goes away, the relation does not (from the method to the view closest to the table), without crossing paths (dec. 260)", () => {
    const r = network();
    const t = traceability(r, "svc:POST:/generar")!;
    const cards = [{ id: "feat-reporte", walks: [{ endpoint: "svc:POST:/generar", steps: r.recs[0]!.mids.map((m, i) => ({ symbol: m.slice(m.lastIndexOf("#") + 1), evidence: m.slice(2, m.lastIndexOf("#")) + "#L1", layer: "logic", level: r.recs[0]!.lvl[i]!, from: null, touches: [] })) }] }] as unknown as NonNullable<NetworkEntry["cards"]>;
    const recs = traceWalks(cards);
    const v0 = traceView(t, recs, true);
    // The methods further down than GenerateDailyReport and GetStatisticalSummary are hidden (the child use cases and the repo).
    const hide = Object.keys(v0.column).filter((id) => /Expiring|Licencias|Count/.test(id));
    const v = traceView(t, recs, true, hide);
    const ids = v.nodes.map((n) => n.id);
    expect(ids).not.toContain("m:repo:src/Expiring.ts#GetExpiringLicenses.execute");
    expect(ids).toEqual(expect.arrayContaining(["table-licencias", "table-pendientes"]));
    const a = (h: string) => v.edges.filter((x) => x.to === h).map((x) => `${x.from.slice(x.from.lastIndexOf("#") + 1)} ${x.verb}${x.byLayer ? ` por ${x.by!.join(",")}` : ""}`);
    // The licenses table hangs from the executeUseCase that runs GetExpiringLicenses; the pending one, from GetStatisticalSummary's.
    expect(a("table-licencias")).toEqual(["executeUseCase reads_from por GetExpiringLicenses.execute,LicenciasRepo.vencen"]);
    expect(a("table-pendientes")).toEqual(["executeUseCase reads_from por CountPending.execute"]);
  });

  it("inPathsOf: the stack of each appearance and what hangs from it", () => {
    const r = network();
    const c = inPathsOf(r.recs, { "m:repo:src/Summary.ts#GetStatisticalSummary.execute": true })!;
    expect(Object.keys(c).sort()).toEqual(["m:repo:src/Controller.ts#Controller.generar", "m:repo:src/Count.ts#CountPending.execute", "m:repo:src/ExecuteUseCase.ts#executeUseCase", "m:repo:src/Generate.ts#GenerateDailyReport.execute", "m:repo:src/Summary.ts#GetStatisticalSummary.execute"]);
    expect(inPathsOf(r.recs, { "m:otro#x": true })).toBeNull();
  });
});
