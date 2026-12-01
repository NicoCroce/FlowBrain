import { describe, expect, it } from "vitest";
import { ConsultaError, crearContexto, enCaminosDe, recorridosDeTraza, redDeFlujo, redDelGrafo, trazabilidad, trazabilidadDe, vistaDeTraza, type EntradaRed, type Graph, type GraphNode, type Paso } from "../src/index.js";

const paso = (simbolo: string, evidencia: string, nivel: number, toca: Paso["toca"] = [], extra: Partial<Paso> = {}): Paso => ({ simbolo, evidencia, capa: "logica", nivel, desde: null, toca, ...extra });

/**
 * Dos cerebros: un front (`web`) con dos pantallas de la misma funcionalidad y un back (`api`) con dos endpoints que
 * comparten el repositorio. La pantalla de reservas llama al GET por HTTP (traza cruzada).
 */
const entrada = (): EntradaRed => ({
  multi: true,
  nodos: [
    { id: "web/feat-reservas", tipo: "feat", c: 0 },
    { id: "web/svc-web", tipo: "svc", c: 0 },
    { id: "web/svc-web:pantalla:/reservas", tipo: "pantalla", c: 0 },
    { id: "web/svc-web:pantalla:/perfil", tipo: "pantalla", c: 0 },
    { id: "web/svc-web:componente:Boton", tipo: "componente", c: 0, nombre: "Boton", archivo: "web/repo-web:ds/Boton.tsx" },
    { id: "web/repo-web:src/Reservas.tsx", tipo: "archivo", c: 0 },
    { id: "web/repo-web:src/useReservas.ts", tipo: "archivo", c: 0 },
    { id: "web/repo-web:ds/Boton.tsx", tipo: "archivo", c: 0 },
    { id: "api/feat-agenda", tipo: "feat", c: 1 },
    { id: "api/svc-api", tipo: "svc", c: 1 },
    { id: "api/svc-api:GET:/reservas", tipo: "endpoint", c: 1 },
    { id: "api/svc-api:POST:/reservas", tipo: "endpoint", c: 1 },
    { id: "api/svc-api:DELETE:/reservas", tipo: "endpoint", c: 1 },
    { id: "api/tabla-reservas", tipo: "tabla", c: 1 },
    { id: "api/tabla-auditoria", tipo: "tabla", c: 1 },
    { id: "api/queue-avisos", tipo: "queue", c: 1 },
    { id: "api/repo-api:src/reservas.repo.ts", tipo: "archivo", c: 1 },
    { id: "api/repo-api:src/reservas.service.ts", tipo: "archivo", c: 1 },
  ],
  aristas: [
    { s: "web/svc-web:pantalla:/reservas", h: "web/feat-reservas", v: "implementa", ev: "repo-web:src/rutas.tsx#L3" },
    { s: "web/svc-web:pantalla:/perfil", h: "web/feat-reservas", v: "implementa", ev: "repo-web:src/rutas.tsx#L4" },
    { s: "web/svc-web:pantalla:/reservas", h: "web/svc-web:componente:Boton", v: "usa", ev: "repo-web:src/Reservas.tsx#L9" },
    { s: "web/svc-web:pantalla:/perfil", h: "web/svc-web:componente:Boton", v: "usa", ev: "repo-web:src/Perfil.tsx#L9" },
    { s: "web/svc-web", h: "web/svc-web:pantalla:/reservas", v: "contiene" },
    { s: "api/svc-api:GET:/reservas", h: "api/feat-agenda", v: "implementa", ev: "repo-api:src/reservas.controller.ts#L5" },
    { s: "api/svc-api:POST:/reservas", h: "api/feat-agenda", v: "implementa", ev: "repo-api:src/reservas.controller.ts#L9" },
    { s: "api/svc-api:DELETE:/reservas", h: "api/feat-agenda", v: "implementa", ev: "repo-api:src/reservas.controller.ts#L14" },
    // Lo mismo que dicen los pasos, a nivel de pieza: no se duplica.
    { s: "api/svc-api:GET:/reservas", h: "api/tabla-reservas", v: "lee_de", ev: "repo-api:src/reservas.repo.ts#L4" },
    // Lo que el recorrido no alcanzó (se cortó): se completa desde el grafo.
    { s: "api/svc-api:POST:/reservas", h: "api/tabla-auditoria", v: "escribe_en", ev: "repo-api:src/auditoria.ts#L2" },
    { s: "web/svc-web:pantalla:/reservas", h: "api/svc-api", v: "llama_a", p: "api/svc-api:GET:/reservas", ev: "repo-web:src/useReservas.ts#L6" },
  ],
  fichas: [
    {
      id: "api/feat-agenda",
      recorridos: [
        {
          endpoint: "api/svc-api:GET:/reservas",
          pasos: [
            paso("ReservasController.listar", "repo-api:src/reservas.controller.ts#L5", 0),
            paso("ReservasService.listar", "repo-api:src/reservas.service.ts#L3", 1),
            paso("ReservasRepo.buscar", "repo-api:src/reservas.repo.ts#L4", 2, [{ verbo: "lee_de", hasta: "api/tabla-reservas", endpoint: null }]),
            paso("ReservasService.avisar", "repo-api:src/reservas.service.ts#L12", 1, [{ verbo: "publica_en", hasta: "api/queue-avisos", endpoint: null }]),
          ],
        },
        {
          endpoint: "api/svc-api:POST:/reservas",
          truncado: true,
          pasos: [
            paso("ReservasController.crear", "repo-api:src/reservas.controller.ts#L9", 0),
            paso("ReservasRepo.buscar", "repo-api:src/reservas.repo.ts#L4", 1, [{ verbo: "lee_de", hasta: "api/tabla-reservas", endpoint: null }], { repite: "antes" }),
            paso("ReservasRepo.legado", "repo-api:src/reservas.repo.ts#L20", 1, [{ verbo: "escribe_en", hasta: "reservas_viejas", endpoint: null, sinPagina: true }], { aviso: "acceso a tabla sin resolver" }),
          ],
        },
        { endpoint: "api/svc-api:DELETE:/reservas", pasos: [] },
      ],
    },
  ],
  cruzado: {
    pantallas: {
      "web/svc-web:pantalla:/reservas": {
        pasos: [
          paso("Reservas", "repo-web:src/Reservas.tsx#L2", 0, [], { capa: "interfaz" }),
          paso("useReservas", "repo-web:src/useReservas.ts#L1", 1, [{ verbo: "llama_a", hasta: "api/svc-api", endpoint: "api/svc-api:GET:/reservas" }]),
        ],
      },
    },
    backs: {},
  },
  huecos: [{ pref: "web/", ev: "repo-web:src/useReservas.ts#L8", texto: "GET ${base}/extra" }],
});

const ids = (t: ReturnType<typeof trazabilidad>) => t!.nodos.map((n) => n.id);

describe("trazabilidad de un nodo", () => {
  it("desde una pantalla: sube a su funcionalidad y baja por el hook y el HTTP hasta la tabla del otro cerebro, sin vecinos laterales", () => {
    const t = trazabilidad(redDeFlujo(entrada()), "web/svc-web:pantalla:/reservas")!;
    expect(ids(t)).toEqual([
      "web/feat-reservas",
      "web/svc-web:pantalla:/reservas",
      "m:web/repo-web:src/Reservas.tsx#Reservas",
      "m:web/repo-web:src/useReservas.ts#useReservas",
      "api/svc-api:GET:/reservas",
      "web/svc-web",
      "m:api/repo-api:src/reservas.controller.ts#ReservasController.listar",
      "m:api/repo-api:src/reservas.service.ts#ReservasService.avisar",
      "m:api/repo-api:src/reservas.service.ts#ReservasService.listar",
      "m:api/repo-api:src/reservas.repo.ts#ReservasRepo.buscar",
      "api/queue-avisos",
      "api/tabla-reservas",
    ]);
    // Ni la otra pantalla de la funcionalidad, ni el componente que dibuja, ni el POST que comparte el repositorio.
    expect(ids(t)).not.toContain("web/svc-web:pantalla:/perfil");
    expect(ids(t)).not.toContain("api/svc-api:POST:/reservas");
    const salto = t.aristas.filter((a) => a.cruza);
    expect(salto).toEqual([{ desde: "m:web/repo-web:src/useReservas.ts#useReservas", hasta: "api/svc-api:GET:/reservas", verbo: "llama_a", ev: "repo-web:src/useReservas.ts#L1", via: null, cruza: true }]);
    // La arista directa pantalla → endpoint no se suma: los pasos ya llegan a ese endpoint.
    expect(t.aristas.some((a) => a.desde === "web/svc-web:pantalla:/reservas" && a.hasta === "api/svc-api:GET:/reservas")).toBe(false);
    expect(t.huecos).toEqual([{ en: "m:web/repo-web:src/useReservas.ts#useReservas", texto: "sin_resolver:GET ${base}/extra", ev: "repo-web:src/useReservas.ts#L8" }]);
    expect(t.truncado).toBeNull();
    expect(t.nodos.find((n) => n.id === "web/feat-reservas")!.lado).toBe("arriba");
    expect(t.nodos.find((n) => n.id === "api/tabla-reservas")!.lado).toBe("abajo");
  });

  it("desde una tabla: sube solo por los métodos que la tocan, hasta las pantallas y funcionalidades de los dos cerebros", () => {
    const t = trazabilidad(redDeFlujo(entrada()), "api/tabla-reservas")!;
    expect(ids(t)).toEqual(expect.arrayContaining(["web/feat-reservas", "web/svc-web:pantalla:/reservas", "api/feat-agenda", "api/svc-api:GET:/reservas", "api/svc-api:POST:/reservas", "m:api/repo-api:src/reservas.repo.ts#ReservasRepo.buscar"]));
    // El método que avisa por la cola no toca la tabla: no está en la cadena.
    expect(ids(t)).not.toContain("m:api/repo-api:src/reservas.service.ts#ReservasService.avisar");
    expect(ids(t)).not.toContain("api/queue-avisos");
    expect(ids(t)).not.toContain("api/tabla-auditoria");
    expect(t.nodos.every((n) => n.lado !== "abajo")).toBe(true);
  });

  it("desde un endpoint sin método conocido o con el recorrido cortado: los huecos se dicen, no se callan", () => {
    const red = redDeFlujo(entrada());
    expect(trazabilidad(red, "api/svc-api:DELETE:/reservas")!.huecos).toEqual([{ en: "api/svc-api:DELETE:/reservas", texto: "sin_metodo", ev: null }]);
    const post = trazabilidad(red, "api/svc-api:POST:/reservas")!;
    expect(post.huecos.map((h) => h.texto).sort()).toEqual(["acceso a tabla sin resolver", "sin_pagina", "truncado"]);
    // La tabla sin página entra como tabla propia y la auditoría, que el recorrido no alcanzó, se completa desde el grafo.
    expect(ids(post)).toEqual(expect.arrayContaining(["t:api/reservas_viejas", "api/tabla-auditoria", "api/tabla-reservas"]));
  });

  it("desde un archivo o un componente: arranca por los pasos que viven en él", () => {
    const red = redDeFlujo(entrada());
    const archivo = trazabilidad(red, "api/repo-api:src/reservas.service.ts")!;
    expect(archivo.nodos.filter((n) => n.lado === "origen").map((n) => n.id)).toEqual(["api/repo-api:src/reservas.service.ts", "m:api/repo-api:src/reservas.service.ts#ReservasService.avisar", "m:api/repo-api:src/reservas.service.ts#ReservasService.listar"]);
    expect(ids(archivo)).toEqual(expect.arrayContaining(["api/queue-avisos", "api/tabla-reservas", "web/svc-web:pantalla:/reservas"]));
    // Un componente sube a las pantallas que lo dibujan y a sus funcionalidades.
    const boton = trazabilidad(red, "web/svc-web:componente:Boton")!;
    expect(ids(boton).sort()).toEqual(["web/feat-reservas", "web/svc-web:componente:Boton", "web/svc-web:pantalla:/perfil", "web/svc-web:pantalla:/reservas", "web/svc-web"].sort());
  });

  it("con un tope: se queda con lo más cercano y dice cuánto quedó afuera, por tipo", () => {
    const t = trazabilidad(redDeFlujo(entrada()), "web/svc-web:pantalla:/reservas", 4)!;
    expect(t.nodos).toHaveLength(4);
    expect(t.truncado).toEqual({ total: 12, mostrados: 4, fuera: { endpoint: 1, metodo: 5, queue: 1, tabla: 1 } });
    expect(t.aristas.every((a) => ids(t).includes(a.desde) && ids(t).includes(a.hasta))).toBe(true);
  });

  it("un servicio alcanzado no se expande; como origen, baja a lo que contiene", () => {
    const red = redDeFlujo(entrada());
    expect(trazabilidad(red, "nada")).toBeNull();
    const svc = trazabilidad(red, "web/svc-web")!;
    expect(ids(svc)).toContain("api/tabla-reservas");
    expect(ids(svc)).not.toContain("web/svc-web:pantalla:/perfil");
  });

  it("un back que llama a otro cerebro: su endpoint baja hasta la tabla del otro y el repositorio que llama no queda como «tabla sin detectar»", () => {
    const SIN_TABLA = "could not detect which table it accesses (possibly hand-built SQL or a dynamic table)";
    const red = redDeFlujo({
      multi: true,
      nodos: [
        { id: "tienda/svc-bff", tipo: "svc", c: 0 },
        { id: "tienda/svc-bff:GET:/api/clientes", tipo: "endpoint", c: 0 },
        { id: "core/svc-core", tipo: "svc", c: 1 },
        { id: "core/svc-core:GET:/api/clientes.todos", tipo: "endpoint", c: 1 },
        { id: "core/tabla-clientes", tipo: "tabla", c: 1 },
      ],
      aristas: [],
      // La ficha de la tienda, sola, no sabe a dónde va la llamada: el repositorio queda con el aviso.
      fichas: [{ id: "tienda/feat-clientes", recorridos: [{ endpoint: "tienda/svc-bff:GET:/api/clientes", pasos: [paso("Ctrl.listar", "repo-tienda:ctrl.ts#L2", 0), paso("Repo.todos", "repo-tienda:repo.ts#L2", 1, [], { aviso: SIN_TABLA })] }] }],
      // Las trazas entre cerebros traen ese mismo recorrido con el toque al endpoint del core, y lo que ejecuta el core.
      cruzado: {
        pantallas: {},
        backs: {
          "tienda/svc-bff:GET:/api/clientes": { pasos: [paso("Ctrl.listar", "repo-tienda:ctrl.ts#L2", 0), paso("Repo.todos", "repo-tienda:repo.ts#L2", 1, [{ verbo: "llama_a", hasta: "core/svc-core", endpoint: "core/svc-core:GET:/api/clientes.todos" }])] },
          "core/svc-core:GET:/api/clientes.todos": { pasos: [paso("Clientes.todos", "repo-core:clientes.ts#L5", 0, [{ verbo: "lee_de", hasta: "core/tabla-clientes", endpoint: null }])] },
        },
      },
    });
    const t = trazabilidad(red, "tienda/svc-bff:GET:/api/clientes")!;
    expect(t.nodos.filter((n) => n.lado === "abajo").map((n) => n.id).sort()).toEqual([
      "core/svc-core:GET:/api/clientes.todos",
      "core/tabla-clientes",
      "m:core/repo-core:clientes.ts#Clientes.todos",
      "m:tienda/repo-tienda:ctrl.ts#Ctrl.listar",
      "m:tienda/repo-tienda:repo.ts#Repo.todos",
    ]);
    expect(t.huecos).toEqual([]);
    // Y al revés: la tabla del core sube hasta el endpoint de la tienda.
    expect(trazabilidad(red, "core/tabla-clientes")!.nodos.map((n) => n.id)).toContain("tienda/svc-bff:GET:/api/clientes");
  });

  it("un brain solo, desde el grafo y las fichas", () => {
    const n = (id: string, tipo: GraphNode["tipo"]): GraphNode => ({ actualizado: null, aliases: [], atributos: {}, estado: "vigente", id, nombre: id, origen: "parser", pagina: null, resumen: null, tecnologia: [], tipo, verificado: null });
    const e = (desde: string, verbo: string, hasta: string, evidencia = "repo-a:x.ts#L1") => ({ desde, verbo, hasta, evidencia, confianza: 0.9, origen: "parser", estado: "vigente", endpoint: null, dato: null }) as unknown as Graph["edges"][number];
    const g: Graph = { version: 1, nodes: [n("feat-a", "feat"), n("svc-a", "svc"), n("svc-a:GET:/x", "endpoint"), n("tabla-x", "tabla")], edges: [e("svc-a:GET:/x", "implementa", "feat-a"), e("svc-a:GET:/x", "lee_de", "tabla-x", "repo-a:x.ts#L7")] };
    const t = trazabilidad(redDelGrafo(g), "tabla-x")!;
    expect(ids(t)).toEqual(["feat-a", "svc-a:GET:/x", "svc-a", "tabla-x"]);
    expect(t.aristas.find((a) => a.hasta === "tabla-x")!.ev).toBe("repo-a:x.ts#L7");
    expect(t.aristas.every((a) => !a.cruza)).toBe(true);
    // La herramienta del MCP: por nombre, con la capa de cada paso y su evidencia.
    const ctx = crearContexto(g, [], new Map());
    const r = trazabilidadDe(ctx, { nodo: "tabla-x" });
    expect(r.cadena.map((c) => `${c.pieza} ${c.id} ${c.lado} ${c.profundidad}`)).toEqual(["feature feat-a arriba 2", "endpoint svc-a:GET:/x arriba 1", "service/method svc-a arriba 2", "table tabla-x origen 0"]);
    expect(r.aristas).toContainEqual({ desde: "svc-a:GET:/x", verbo: "lee_de", hasta: "tabla-x", ev: "repo-a:x.ts#L7" });
    expect(() => trazabilidadDe(ctx, { nodo: "nada" })).toThrow(ConsultaError);
  });
  it("un ejecutor compartido por dos endpoints no abre el recorrido del otro (cada arista recuerda a su dueño)", () => {
    // `ejecutar` es un ejecutor genérico: cada endpoint lo pasa por su caso de uso. Los pasos de los dos recorridos
    // comparten el nodo `m:…#ejecutar`, pero bajando desde un endpoint solo se siguen las aristas de su recorrido.
    const ev = (a: string, l: number) => `repo-api:src/${a}#L${l}`;
    const recorrido = (endpoint: string, ctrl: string, caso: string, repo: string, tabla: string) => ({
      endpoint,
      pasos: [
        paso(ctrl, ev("pedidos.controller.ts", 3), 0),
        paso("ejecutar", ev("ejecutor.ts", 1), 1),
        paso("ErrorAdapter.adaptar", ev("errores.ts", 2), 2),
        paso(`${caso}.execute`, ev(`${caso}.ts`, 4), 2),
        paso(repo, ev("pedidos.repo.ts", 9), 3, [{ verbo: "escribe_en", hasta: tabla, endpoint: null }]),
      ],
    });
    const red = redDeFlujo({
      nodos: [
        { id: "svc-api", tipo: "svc" },
        { id: "svc-api:POST:/pedidos", tipo: "endpoint" },
        { id: "svc-api:DELETE:/sesion", tipo: "endpoint" },
        { id: "tabla-pedidos", tipo: "tabla" },
        { id: "tabla-sesiones", tipo: "tabla" },
      ],
      aristas: [],
      fichas: [
        {
          id: "feat-api",
          recorridos: [
            recorrido("svc-api:POST:/pedidos", "PedidosController.crear", "CrearPedido", "PedidosRepo.insertar", "tabla-pedidos"),
            recorrido("svc-api:DELETE:/sesion", "SesionController.cerrar", "CerrarSesion", "SesionRepo.borrar", "tabla-sesiones"),
          ],
        },
      ],
    });
    const ejecutor = "m:repo-api:src/ejecutor.ts#ejecutar";
    const post = trazabilidad(red, "svc-api:POST:/pedidos")!;
    expect(ids(post)).toEqual(expect.arrayContaining([ejecutor, "m:repo-api:src/CrearPedido.ts#CrearPedido.execute", "m:repo-api:src/errores.ts#ErrorAdapter.adaptar", "tabla-pedidos"]));
    expect(ids(post)).not.toContain("m:repo-api:src/CerrarSesion.ts#CerrarSesion.execute");
    expect(ids(post)).not.toContain("tabla-sesiones");
    // Desde la tabla, sube solo por el endpoint que la escribe, aunque el ejecutor lo llamen los dos.
    const tabla = trazabilidad(red, "tabla-sesiones")!;
    expect(ids(tabla)).toContain("svc-api:DELETE:/sesion");
    expect(ids(tabla)).not.toContain("svc-api:POST:/pedidos");
    // Desde el ejecutor mismo, los dos caminos son suyos.
    expect(ids(trazabilidad(red, ejecutor)!)).toEqual(expect.arrayContaining(["tabla-pedidos", "tabla-sesiones", "svc-api:POST:/pedidos", "svc-api:DELETE:/sesion"]));
  });

  it("las aristas a una tabla llevan las columnas que leen o escriben: las de los pasos (sumadas) y las directas del grafo", () => {
    const red = redDeFlujo({
      nodos: [
        { id: "svc-api", tipo: "svc" },
        { id: "svc-api:POST:/clave", tipo: "endpoint" },
        { id: "svc-api:GET:/perfil", tipo: "endpoint" },
        { id: "tabla-usuarios", tipo: "tabla" },
        { id: "repo-api:src/job.ts", tipo: "archivo" },
      ],
      aristas: [{ s: "repo-api:src/job.ts", h: "tabla-usuarios", v: "escribe_en", ev: "repo-api:src/job.ts#L4", col: ["baja"] }],
      fichas: [
        {
          id: "feat-api",
          recorridos: [
            {
              endpoint: "svc-api:POST:/clave",
              pasos: [
                paso("UsuariosController.cambiarClave", "repo-api:src/usuarios.controller.ts#L3", 0),
                paso("UsuariosRepo.cambiarClave", "repo-api:src/usuarios.repo.ts#L20", 1, [{ verbo: "escribe_en", hasta: "tabla-usuarios", endpoint: null, columnas: ["clave", "renovar_clave"] }]),
                paso("UsuariosRepo.validar", "repo-api:src/usuarios.repo.ts#L9", 1, [{ verbo: "lee_de", hasta: "tabla-usuarios", endpoint: null }]),
              ],
            },
            {
              endpoint: "svc-api:GET:/perfil",
              pasos: [
                paso("UsuariosController.perfil", "repo-api:src/usuarios.controller.ts#L8", 0),
                paso("UsuariosRepo.cambiarClave", "repo-api:src/usuarios.repo.ts#L20", 1, [{ verbo: "escribe_en", hasta: "tabla-usuarios", endpoint: null, columnas: ["actualizado"] }]),
              ],
            },
          ],
        },
      ],
    });
    const t = trazabilidad(red, "tabla-usuarios")!;
    const a = (desde: string) => t.aristas.find((x) => x.desde === desde && x.hasta === "tabla-usuarios")!;
    // El mismo acceso visto por dos recorridos suma sus columnas; uno sin columnas no inventa ninguna.
    expect(a("m:repo-api:src/usuarios.repo.ts#UsuariosRepo.cambiarClave").columnas).toEqual(["actualizado", "clave", "renovar_clave"]);
    expect(a("m:repo-api:src/usuarios.repo.ts#UsuariosRepo.validar").columnas).toBeUndefined();
    expect(a("repo-api:src/job.ts").columnas).toEqual(["baja"]);
  });

  it("la lectura del camino principal: ejecutores compartidos y utilidades como transversales, atajos por llamador y niveles", () => {
    const ev = (a: string) => `repo-api:src/${a}#L1`;
    const fichas = [{
      id: "feat-x",
      recorridos: [{
        endpoint: "svc-api:POST:/x",
        pasos: [
          paso("Ctrl.run", ev("ctrl.ts"), 0),
          paso("Svc.run", ev("svc.ts"), 1),
          paso("exec", ev("exec.ts"), 2),
          paso("Err.adapt", ev("err.ts"), 3),
          paso("CasoA.execute", ev("a.ts"), 3),
          paso("RepoA.save", ev("repo-a.ts"), 4, [{ verbo: "escribe_en", hasta: "tabla-a", endpoint: null }]),
          paso("exec", ev("exec.ts"), 4),
          paso("CasoB.execute", ev("b.ts"), 5),
          paso("Err.adapt", ev("err.ts"), 6),
          paso("RepoB.get", ev("repo-b.ts"), 6, [{ verbo: "lee_de", hasta: "tabla-b", endpoint: null }]),
        ],
      }],
    }];
    const red = redDeFlujo({ nodos: [{ id: "svc-api", tipo: "svc" }, { id: "svc-api:POST:/x", tipo: "endpoint" }, { id: "tabla-a", tipo: "tabla" }, { id: "tabla-b", tipo: "tabla" }], aristas: [], fichas });
    const t = trazabilidad(red, "svc-api:POST:/x")!;
    const m = (a: string, s: string) => `m:repo-api:src/${a}#${s}`;
    const v = vistaDeTraza(t, recorridosDeTraza(fichas));
    expect(v.oculto).toEqual({ [m("exec.ts", "exec")]: "e", [m("err.ts", "Err.adapt")]: "u" });
    expect(v.aristas.filter((a) => a.por).map((a) => [a.desde, a.hasta, a.por]).sort()).toEqual([
      [m("a.ts", "CasoA.execute"), m("b.ts", "CasoB.execute"), ["exec"]],
      [m("svc.ts", "Svc.run"), m("a.ts", "CasoA.execute"), ["exec"]],
    ]);
    expect(v.chips[m("b.ts", "CasoB.execute")]).toEqual(["Err.adapt"]);
    expect(v.columna[m("repo-b.ts", "RepoB.get")]!.orden).toBe(4);
    // Sin los recorridos no se puede unir a nadie: el ejecutor queda a la vista (no se inventa un camino).
    const sin = vistaDeTraza(t, []);
    expect(sin.oculto[m("exec.ts", "exec")]).toBeUndefined();
    expect(sin.aristas.some((a) => a.por)).toBe(false);
  });
});

describe("ejecutor compartido: la trazabilidad sigue las pilas de los recorridos (dec. 259)", () => {
  // generateManual: el controlador corre GenerateDailyReport por executeUseCase, que a su vez corre GetExpiringLicenses
  // y GetStatisticalSummary por el mismo executeUseCase; GetStatisticalSummary corre CountPending. Una sola caja
  // `executeUseCase` con tres llamadores.
  const ex = "repo:src/ExecuteUseCase.ts#L1";
  const red = () =>
    redDeFlujo({
      nodos: [
        { id: "svc:POST:/generar", tipo: "endpoint" },
        { id: "tabla-licencias", tipo: "tabla" },
        { id: "tabla-pendientes", tipo: "tabla" },
        { id: "repo:src/Licencias.repo.ts", tipo: "archivo" },
      ],
      aristas: [],
      fichas: [
        {
          id: "feat-reporte",
          recorridos: [
            {
              endpoint: "svc:POST:/generar",
              pasos: [
                paso("Controller.generar", "repo:src/Controller.ts#L1", 0),
                paso("executeUseCase", ex, 1),
                paso("GenerateDailyReport.execute", "repo:src/Generate.ts#L1", 2),
                paso("executeUseCase", ex, 3),
                paso("GetExpiringLicenses.execute", "repo:src/Expiring.ts#L1", 4),
                paso("LicenciasRepo.vencen", "repo:src/Licencias.repo.ts#L1", 5, [{ verbo: "lee_de", hasta: "tabla-licencias", endpoint: null }]),
                paso("executeUseCase", ex, 3, [], { repite: "antes" }),
                paso("GetStatisticalSummary.execute", "repo:src/Summary.ts#L1", 4),
                paso("executeUseCase", ex, 5, [], { repite: "antes" }),
                paso("CountPending.execute", "repo:src/Count.ts#L1", 6, [{ verbo: "lee_de", hasta: "tabla-pendientes", endpoint: null }]),
              ],
            },
          ],
        },
      ] as unknown as NonNullable<EntradaRed["fichas"]>,
    });
  const metodos = (t: ReturnType<typeof trazabilidad>) => t!.nodos.filter((n) => n.tipo === "metodo").map((n) => n.nombre).sort();

  it("desde el repositorio sube solo por GetExpiringLicenses y GenerateDailyReport, no por los otros llamadores del ejecutor", () => {
    const t = trazabilidad(red(), "repo:src/Licencias.repo.ts")!;
    expect(metodos(t)).toEqual(["Controller.generar", "GenerateDailyReport.execute", "GetExpiringLicenses.execute", "LicenciasRepo.vencen", "executeUseCase"]);
    expect(ids(t)).toContain("svc:POST:/generar");
    expect(ids(t)).not.toContain("tabla-pendientes");
  });

  it("desde el endpoint, todo lo que corre (ahí no hay nada que restringir)", () => {
    const t = trazabilidad(red(), "svc:POST:/generar")!;
    expect(metodos(t)).toContain("CountPending.execute");
    expect(ids(t)).toEqual(expect.arrayContaining(["tabla-licencias", "tabla-pendientes"]));
  });

  it("capas ocultas: la pieza se va, la relación no (del método a la vista más cercano a la tabla), sin cruzar caminos (dec. 260)", () => {
    const r = red();
    const t = trazabilidad(r, "svc:POST:/generar")!;
    const fichas = [{ id: "feat-reporte", recorridos: [{ endpoint: "svc:POST:/generar", pasos: r.recs[0]!.mids.map((m, i) => ({ simbolo: m.slice(m.lastIndexOf("#") + 1), evidencia: m.slice(2, m.lastIndexOf("#")) + "#L1", capa: "logica", nivel: r.recs[0]!.niv[i]!, desde: null, toca: [] })) }] }] as unknown as NonNullable<EntradaRed["fichas"]>;
    const recs = recorridosDeTraza(fichas);
    const v0 = vistaDeTraza(t, recs, true);
    // Se ocultan los métodos de más abajo que GenerateDailyReport y GetStatisticalSummary (los casos de uso hijos y el repo).
    const ocultar = Object.keys(v0.columna).filter((id) => /Expiring|Licencias|Count/.test(id));
    const v = vistaDeTraza(t, recs, true, ocultar);
    const ids = v.nodos.map((n) => n.id);
    expect(ids).not.toContain("m:repo:src/Expiring.ts#GetExpiringLicenses.execute");
    expect(ids).toEqual(expect.arrayContaining(["tabla-licencias", "tabla-pendientes"]));
    const a = (h: string) => v.aristas.filter((x) => x.hasta === h).map((x) => `${x.desde.slice(x.desde.lastIndexOf("#") + 1)} ${x.verbo}${x.porCapa ? ` por ${x.por!.join(",")}` : ""}`);
    // La tabla de licencias cuelga del executeUseCase que corre GetExpiringLicenses; la de pendientes, del de GetStatisticalSummary.
    expect(a("tabla-licencias")).toEqual(["executeUseCase lee_de por GetExpiringLicenses.execute,LicenciasRepo.vencen"]);
    expect(a("tabla-pendientes")).toEqual(["executeUseCase lee_de por CountPending.execute"]);
  });

  it("enCaminosDe: la pila de cada aparición y lo que cuelga de ella", () => {
    const r = red();
    const c = enCaminosDe(r.recs, { "m:repo:src/Summary.ts#GetStatisticalSummary.execute": true })!;
    expect(Object.keys(c).sort()).toEqual(["m:repo:src/Controller.ts#Controller.generar", "m:repo:src/Count.ts#CountPending.execute", "m:repo:src/ExecuteUseCase.ts#executeUseCase", "m:repo:src/Generate.ts#GenerateDailyReport.execute", "m:repo:src/Summary.ts#GetStatisticalSummary.execute"]);
    expect(enCaminosDe(r.recs, { "m:otro#x": true })).toBeNull();
  });
});
