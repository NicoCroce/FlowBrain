import { stat } from "node:fs/promises";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  actualizarHeads,
  avisosIndice,
  BUDGET_MCP,
  buscarNodo,
  cargarContexto,
  ConsultaError,
  contratoDe,
  deriva,
  especificaciones,
  fidelidad,
  sinAsociar,
  funcionalidad,
  impactoDe,
  infra,
  paginar,
  quienLlama,
  recorrido,
  pantalla,
  paridad,
  PROYECCIONES,
  recorrerGrafo,
  riesgo,
  SIGNALS,
  stringifyCompact,
  trazar,
  trazabilidadDe,
  VERBOS,
  type Contexto,
  type CrucesDeTraza,
} from "@flowbrain/core";
import { z } from "zod";

/** Versión del paquete, la inyecta el build de flowbrain; "dev" corriendo desde el repo. */
declare const __FLOWBRAIN_VERSION__: string | undefined;

/**
 * Versión del contrato del MCP (nombres de herramientas, parámetros y forma de las respuestas). Sube cuando un cambio
 * rompe a quien lo consume; el CHANGELOG lo marca «Incompatible». Va en las instrucciones del servidor.
 */
export const CONTRATO_MCP = 1;

/** Aviso mientras el reindexado automático sigue corriendo y la respuesta sale del grafo anterior. */
export const REINDEXANDO = "reindexing in background (serve --sync); answers come from the previous graph";

/** Cuánto espera una consulta al reindexado automático antes de responder con el grafo anterior (ms). */
function esperaDeSync(): number {
  const v = Number(process.env["FLOWBRAIN_SYNC_ESPERA_MS"]);
  return Number.isFinite(v) && v >= 0 ? v : 20000;
}

/**
 * Carga el contexto y lo recarga si `_build/graph.json` cambió (por mtime). Con `alDesfase`, si algún clon avanzó
 * desde que se indexó, lo llama (reindexar y recompilar) y recarga antes de responder: el agente consulta siempre
 * sobre el código actual. Se intenta una vez por cada estado de los clones; si falla, se responde con el aviso de siempre.
 * Un reindexado largo no bloquea la consulta: pasada la espera (`FLOWBRAIN_SYNC_ESPERA_MS`, 20 s por defecto) se
 * responde con el grafo anterior y el aviso `REINDEXANDO`; el reindexado sigue y, al terminar, invalida el caché.
 */
export function cargadorConCache(raiz: string, alDesfase?: () => Promise<unknown>): () => Promise<Contexto> {
  // `base`: el aviso de grafo viejo que trajo la carga, para no acumular los de fallo y reindexado en cada consulta.
  let cache: { clave: string; ctx: Contexto; base: string | undefined } | null = null;
  let intentado = "";
  let fallo: string | null = null;
  let enCurso: Promise<void> | null = null;
  // La clave no es solo el mtime de `graph.json` (auditoría C, M8): un reindexado que no cambia el grafo, o un compile
  // que falla, cambian el índice o las páginas. Las escrituras son atómicas (`rename`), así que el mtime de cada carpeta
  // cambia cuando cambia uno de sus archivos.
  const clave = async () =>
    (
      await Promise.all(
        ["_build/graph.json", "_build/files", "_build/contracts", "_build/extraction", "product", "technology"].map((r) => stat(join(raiz, r)).then((s) => s.mtimeMs, () => 0)),
      )
    ).join(":");
  const cargar = async () => {
    const k = await clave();
    if (!cache || cache.clave !== k) {
      const ctx = await cargarContexto(raiz);
      cache = { clave: k, ctx, base: ctx.codigo?.grafoViejo };
    }
    // El clon puede avanzar sin que cambie el brain: el HEAD se relee en cada consulta.
    else if (cache.ctx.codigo) await actualizarHeads(cache.ctx.codigo, raiz);
    // Si el reindexado automático falló, o sigue corriendo, se dice en cada respuesta (antes se respondía con el grafo
    // viejo sin aviso).
    const codigo = cache.ctx.codigo;
    if (codigo) {
      const viejo = [cache.base, fallo, enCurso ? REINDEXANDO : null].filter(Boolean).join("; ");
      if (viejo) codigo.grafoViejo = viejo;
      else delete codigo.grafoViejo;
    }
    return cache.ctx;
  };
  return async () => {
    const ctx = await cargar();
    const heads = ctx.codigo ? JSON.stringify(ctx.codigo.actuales) : "";
    // Con un reindexado en curso no se lanza otro: la respuesta ya trae el aviso `REINDEXANDO`.
    if (!alDesfase || !ctx.codigo || enCurso || !avisosIndice(ctx.codigo).length || heads === intentado) return ctx;
    intentado = heads;
    const tarea = (async () => {
      try {
        const r = (await alDesfase()) as { errorCompilacion?: string; repos?: Array<{ repo: string; error?: string }> } | undefined;
        const errores = [...(r?.repos ?? []).flatMap((x) => (x.error ? [`${x.repo}: ${x.error}`] : [])), ...(r?.errorCompilacion ? [`compile: ${r.errorCompilacion.split("\n")[0]}`] : [])];
        fallo = errores.length ? `the automatic reindex (serve --sync) failed, answers come from the previous graph: ${errores.join("; ")}` : null;
      } catch (e) {
        fallo = `the automatic reindex (serve --sync) failed, answers come from the previous graph: ${(e as Error).message.split("\n")[0]}`;
      }
      cache = null;
      enCurso = null;
    })();
    enCurso = tarea;
    let reloj: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([tarea, new Promise<void>((r) => (reloj = setTimeout(r, esperaDeSync())))]);
    clearTimeout(reloj);
    // Terminado, `cargar` relee el brain; si no terminó a tiempo, responde con el contexto anterior y `REINDEXANDO`.
    return cargar();
  };
}

/**
 * Todas las herramientas aceptan `budget_tokens` y `pagina`: la respuesta se arma entera y al final, después de todo
 * lo que se le agrega (con varios cerebros, `anotar`), se reparte en páginas que entran en el presupuesto (dec. 262).
 */
const paginado = {
  budget_tokens: z
    .number()
    .int()
    .positive()
    .nullable()
    .optional()
    .describe(`token budget per response page (default ${BUDGET_MCP}). A larger response is never cut: it comes in pages, and \`_paginacion\` says how many pages there are, how many items each list has and how to ask for the next one. null returns everything at once (it can be very large)`),
  pagina: z.number().int().positive().optional().describe("which page of the response (default 1): see `_paginacion`"),
};
const comunes = {
  proyeccion: z.enum(PROYECCIONES).optional().describe("summary (resumen) | relations (relaciones) | contract (contrato) | full (completo)"),
  ...paginado,
};

type Texto = { content: Array<{ type: "text"; text: string }>; isError?: boolean };

/** Presupuesto y página que pidió el agente; se aplican al final, sobre la respuesta completa. */
interface Pagina {
  budget_tokens?: number | null | undefined;
  pagina?: number | undefined;
}

/**
 * Ejecuta una herramienta del motor, la reparte en páginas según el presupuesto y la serializa compacta: el
 * presupuesto se mide sobre ese mismo texto, así que lo que recibe el agente es lo que se presupuestó (la CLI
 * indenta, para leerla una persona).
 */
async function responder(fn: () => unknown, p: Pagina = {}): Promise<Texto> {
  try {
    return { content: [{ type: "text", text: stringifyCompact(paginar(fn(), p.budget_tokens, p.pagina ?? 1)) }] };
  } catch (e) {
    if (e instanceof ConsultaError) {
      return { content: [{ type: "text", text: stringifyCompact({ error: { codigo: e.codigo, mensaje: e.message } }) }], isError: true };
    }
    throw e;
  }
}

/** Guía de uso que el cliente MCP le pasa al agente al conectarse. */
export const INSTRUCCIONES = [
  "Knowledge graph of the system: product (features, screens), code (endpoints, methods, tables) and how they connect across repos. Query it before exploring the code with grep.",
  `FlowBrain MCP contract version ${CONTRATO_MCP} (tool names, parameters and response shape; a change that breaks it raises this number).`,
  "Which tool to use:",
  "- I don't know the id of something, or I'm looking for a class, method or word: buscar_nodo.",
  "- What a product feature does: funcionalidad.",
  "- A front-end screen end to end: pantalla.",
  "- What an endpoint or a method executes, step by step: recorrido. What a step does only when something fails (an error adapter, an error log, a rollback, a lookup in a catch) comes listed in that step's `siFalla` and is still walked: its steps carry `soloSiFalla: true` and what they touch counts. What runs before the handler (middleware, guards, interceptors, validation) is not a step either: it is the endpoint's wrapping, in `envueltoPor`, in order.",
  "- What an endpoint receives and returns: contrato_de.",
  "- What breaks if I change a table, endpoint, service, feature, method or class: impacto (the same answer as the viewer's Impact). Just the calls to a method or class, line by line: quien_llama. For a middleware or a guard (by its name or its symbol), impacto reaches every endpoint it wraps and their features.",
  "- How risky a concrete change is (a diff or some files): riesgo.",
  "- Endpoints nobody calls or calls nobody serves: deriva.",
  "- What is left to migrate from one service to another: paridad.",
  "- Where a piece of data travels between services: trazar.",
  "- The full end-to-end chain through any node (feature → screen → hook → endpoint → method → table, both directions, flow relations only): trazabilidad.",
  "- How a service is built, deployed and configured (image, pipeline, environment variables, proxy, Kubernetes, Helm, Terraform, serverless): infra.",
  "- Neighbors of a node by relation type: recorrer_grafo.",
  "- What a feature must satisfy (business and product requirements), which file satisfies it and which test verifies it: especificaciones.",
  "- Which files belong to no feature and which one each should be assigned to: sin_asociar.",
  "- How reliable what the graph says about a file or a feature is, and what is missing: fidelidad (coverage: how much was read and linked; confidence: how sure the linked relations are, by origin; check both).",
  "Two different axes on every piece of code: `capa` is its architecture layer (entrada: controllers, routes; logica: services, use cases, handlers; dominio: entities, types; datos: repositories, clients, adapters; interfaz: UI components; sin_capa: could not be determined, never forced into one) and `profundidad` is how many hops it is from the piece you asked about, the fewest (the same number in recorrido, trazabilidad, quien_llama and impacto, whatever the order the calls are written in). Summaries (`resumen`) count by both.",
  "Every fact comes with evidence `repo:path#Ln`: open that file before claiming anything. `avisos` (notices) and `truncado` (truncated) mark known gaps: data is missing there, it does not mean nothing happens.",
  "Large responses come in pages (`budget_tokens`, default 20000 tokens per page): `_paginacion` says how many pages there are, how many items each list has in total and how to ask for the next page (same call with `pagina`). Nothing is dropped: the first page has the closest and most relevant items; ask for more pages when the task needs the rest.",
  "Origin of each fact: `parser` (read from the code by FlowBrain), `extractor` (declared by a project extractor written by a model: lower confidence, check the line), `inferido` (inferred), `curado` (reviewed by a person).",
  "While developing: the graph is as of the last index and only sees the files git lists (committed or new and not ignored), so for changes made since then read the code. After adding a feature or files, check sin_asociar and propose a draft page in `_drafts/product/` instead of editing `product/`, with its use cases and specifications (`flowbrain specs --guide`). When an existing feature changes, update its specifications with that guide.",
].join("\n");

/** Quita claves con valor undefined (el motor usa exactOptionalPropertyTypes). */
type SinUndefined<T> = { [K in keyof T as undefined extends T[K] ? never : K]: T[K] } & {
  [K in keyof T as undefined extends T[K] ? K : never]?: Exclude<T[K], undefined>;
};
function limpio<T extends Record<string, unknown>>(o: T): SinUndefined<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as SinUndefined<T>;
}

/** Un cerebro ya resuelto para una consulta: su contexto y lo que hay que agregarle a la respuesta. */
export interface CerebroResuelto {
  ctx: Contexto;
  nombre: string;
  /** El cerebro se indexó sin revisión humana (`curado: false`). */
  sinRevisar: boolean;
  /** Campos extra para la respuesta: pistas de otros cerebros y relaciones que cruzan. */
  anotar(herramienta: string, args: Record<string, unknown>, resultado: unknown): Promise<Record<string, unknown>>;
}

/** Varios cerebros detrás de un solo servidor. */
export interface Multi {
  /** Texto para las instrucciones: qué cerebros hay y cómo elegir. */
  descripcion: string;
  resolver(cerebro?: string): Promise<CerebroResuelto>;
  /** Resumen de las llamadas entre el cerebro y sus vecinos. */
  conexiones(cerebro?: string): Promise<unknown>;
  /** Paridad entre dos servicios que pueden estar en cerebros distintos (`cerebro/svc-x`). */
  paridad(args: { viejo: string; nuevo: string; budget_tokens?: number | null }, cerebro?: string): Promise<unknown>;
  /** Lo que cruza de cerebro visto desde uno: qué llamadas atiende otro cerebro. Para los huecos de `trazabilidad`. */
  cruzadas?(cerebro?: string): Promise<CrucesDeTraza>;
}

export function crearServidor(obtener: () => Promise<Contexto>, multi?: Multi): McpServer {
  const server = new McpServer({ name: "flowbrain", version: typeof __FLOWBRAIN_VERSION__ === "string" ? __FLOWBRAIN_VERSION__ : "dev" }, { instructions: multi ? `${INSTRUCCIONES}\n${multi.descripcion}` : INSTRUCCIONES });
  // Siempre declarado; con un solo brain no cambia nada.
  const deCerebro = { cerebro: z.string().min(1).optional().describe("with several brains, which one to query; by default, the one of the current repo") };

  /** Corre una herramienta sobre el cerebro que corresponde y, con varios cerebros, rotula la respuesta. */
  async function correr<A extends Record<string, unknown>>(herramienta: string, a: A, fn: (ctx: Contexto, args: SinUndefined<A>) => unknown): Promise<Texto> {
    // El presupuesto no llega al motor: el motor responde entero y el reparto en páginas se hace al final.
    const { cerebro, budget_tokens, pagina, ...resto } = a as A & { cerebro?: string } & Pagina;
    const pag: Pagina = { budget_tokens, pagina };
    const args = limpio(resto) as unknown as SinUndefined<A>;
    if (!multi) {
      const ctx = await obtener();
      return responder(() => fn(ctx, args), pag);
    }
    try {
      const c = await multi.resolver(cerebro);
      const r = fn(c.ctx, args);
      const extra = await c.anotar(herramienta, args as Record<string, unknown>, r);
      return responder(() => (typeof r === "object" && r !== null && !Array.isArray(r) ? { ...r, cerebro: c.nombre, ...(c.sinRevisar ? { sinRevisar: true } : {}), ...extra } : r), pag);
    } catch (e) {
      return responder(() => {
        throw e;
      });
    }
  }

  server.registerTool(
    "buscar_nodo",
    {
      description:
        "Searches graph nodes (services, repos, tables, features, endpoints, screens) by id, name or alias, and also inside the name and in the text of their page. It also returns `simbolos`: classes, methods and functions in the code with that name, with their `repo:path#Ln`. Exact > prefix > contains > fuzzy > text.",
      inputSchema: {
        texto: z.string().min(1),
        tipos: z.array(z.string()).optional().describe("filter by node type, e.g. [\"svc\", \"endpoint\"]; \"simbolo\" for code symbols only"),
        limite: z.number().int().positive().optional(),
        ...comunes,
        ...deCerebro,
      },
    },
    async (a) => correr("buscar_nodo", a, (ctx, args) => buscarNodo(ctx, args)),
  );

  server.registerTool(
    "recorrer_grafo",
    {
      description:
        "Walks the graph from a node, hop by hop (each node carries its `profundidad`: the fewest hops from the start). With verbos=[\"depende_de\"] and direccion=\"in\" it answers what breaks if the node changes. Every edge comes with evidence.",
      inputSchema: {
        nodo: z.string().min(1),
        verbos: z.array(z.enum(VERBOS)).optional(),
        direccion: z.enum(["out", "in", "both"]).optional(),
        profundidad: z.number().int().min(1).optional(),
        ...comunes,
        ...deCerebro,
      },
    },
    async (a) => correr("recorrer_grafo", a, (ctx, args) => recorrerGrafo(ctx, args)),
  );

  server.registerTool(
    "contrato_de",
    {
      description: "Endpoints and events of a service, with request/response types expanded and who calls each endpoint.",
      inputSchema: {
        nodo: z.string().min(1).describe("id of a svc or an endpoint"),
        endpoint: z.string().optional().describe("filter one endpoint: \"METHOD /path\""),
        ...comunes,
        ...deCerebro,
      },
    },
    async (a) => correr("contrato_de", a, (ctx, args) => contratoDe(ctx, args)),
  );

  server.registerTool(
    "trazar",
    {
      description:
        "Traces the data flow from a node, URL/HTTP path or file: ordered hops with verb, evidence, data type, confidence and `profundidad` (how many hops from the start, the fewest).",
      inputSchema: {
        desde: z.string().min(1).describe("node id, path (/checkout), \"METHOD /path\", URL or file"),
        hasta: z.string().optional().describe("target node id: returns only the shortest paths"),
        ...comunes,
        ...deCerebro,
      },
    },
    async (a) => correr("trazar", a, (ctx, args) => trazar(ctx, args)),
  );

  const presupuesto = paginado;

  server.registerTool(
    "trazabilidad",
    {
      description:
        "Full end-to-end traceability of any node (feature, screen, component, file, endpoint, service, table, queue): the chain that passes through it in both directions, following only flow relations. Upwards, who reaches it (feature → screen → hook → method); downwards, where it goes (endpoint → method that serves it → methods it calls → table, queue or external). No lateral neighbors. A method shared by several flows (a generic executor, an adapter) only continues along the flows that pass through the path being followed, not those of other endpoints. Every step with repo:path#Ln; an access to a table (`lee_de`/`escribe_en`) carries `columnas` with the columns it reads or writes, when they were detected (none means not detected, not none touched); Pieces many others in the chain call are marked `transversal`: `shared_executor` (a generic executor, mediator or bus that reaches data; `atajos` joins each caller to what that executor ran for it, so read the main path through them) or `utility` (a formatter or logger that reaches no data, not classified otherwise: skip it when explaining the flow). Calls made only when something fails (inside a catch/except/rescue, a `.catch(cb)`, an `if err != nil`) are followed too, and the pieces reached only that way carry `siFalla: true` (a lookup or an insert in a catch is real flow: its tables count); `siFalla` lists those calls (`en`: the piece of the chain, `llama`: what it calls if it fails, `ev`: the line), and `usadoSiFalla`, when the node is an error handler, who calls it on failure. A piece called mostly that way carries `rol: \"manejo_errores\"`. What runs before or around each endpoint's handler (middleware, guards, interceptors, validation pipes, filters) is not part of the chain either: `envueltoPor` lists it apart, grouping endpoints with the same wrapping (`endpoints`, `cadena` in execution order: global → group → class → route, each piece as `name (rol, alcance) @ where it is registered · code Symbol`, rol being guarda, validacion, log, manejo_errores, cors, parseo, limite, seguridad, cache, transaccion or middleware); when the node is a middleware (its name or symbol also works), `envuelveA` lists the endpoints it wraps. Every piece carries `pieza` (its kind: feature, screen, endpoint, service/method, table…), `profundidad` (the fewest hops from the node you asked about, upwards for `lado: arriba`, downwards for `abajo`: the same number `recorrido` gives) and, when it is code, `capa` (its architecture layer). `resumen` counts the pieces by kind (`porPieza`), by layer (`porCapa`), by depth (`porProfundidad`, negative upwards) and the gaps by type. `huecos` lists known gaps where the chain may continue but the index could not follow it: `sin_resolver:` an unresolved call (a method call or an HTTP call with no matching endpoint), `otro_cerebro:` an HTTP call served by another brain (query that brain to continue), `sin_metodo` (endpoint without a serving method), `truncado` (walk cut), `sin_pagina`; `truncado` at the top level is what `tope` left out. From a table, `embudos` names the funnels: methods many endpoints reach the data only through (`soloPorAca`), like a permission check or a generic save; the chain stays complete, read it grouped by them.",
      inputSchema: {
        nodo: z.string().min(1).describe("node id, name or alias"),
        tope: z.number().int().min(1).optional().describe("optional max nodes in the chain (by default the whole chain, split in pages); the closest ones are kept and `truncado` counts the rest"),
        ...presupuesto,
        ...deCerebro,
      },
    },
    async (a) => {
      // Con varios cerebros, las llamadas que atiende otro cerebro son huecos `otro_cerebro:` (por dónde sigue la cadena).
      const cruces = multi?.cruzadas ? await multi.cruzadas(a.cerebro).catch(() => undefined) : undefined;
      return correr("trazabilidad", a, (ctx, args) => trazabilidadDe(ctx, args, cruces));
    },
  );

  server.registerTool(
    "funcionalidad",
    {
      description:
        "Card of a product feature (feat) by id or name: which endpoints it exposes and which method serves each one, what it consumes and from which feature, which tables it touches, which features it relates to and which domain it shares. Every fact with repo:path#Ln.",
      inputSchema: { id: z.string().min(1).describe("id (feat-billing), suffix (billing) or name"), ...presupuesto, ...deCerebro },
    },
    async (a) => correr("funcionalidad", a, (ctx, args) => funcionalidad(ctx, args)),
  );

  server.registerTool(
    "recorrido",
    {
      description:
        "What the code executes from an endpoint, a method, a front-end hook/function or a screen (`pantalla /path`): steps in call order (front → endpoint → controller → service → repository, and on into another brain when the HTTP call is served there: those steps carry \`cerebro\`) with repo:path#Ln and what each step touches (lee_de/escribe_en table, llama_a endpoint, llama_a ext-…: an external effect —SDK, library or third-party API: mail, storage, payments, messaging, cache, AI— with \`llamada\` and \`linea\` of the call). Each step carries `capa` (its architecture layer, `sin_capa` if it could not be determined) and `profundidad` (the fewest calls from what you asked about: from an endpoint or a screen, its method is 1; from a method, that method is 0; the same in every appearance of the method and not dependent on the order the calls are written in); `n` is only the indentation of this tree (where the walk first expanded a method), not a depth. `via` marks hops over HTTP, events or queues; `repite`, a method already walked; `aviso`, a known gap. A generic executor (a call through an interface parameter with several implementations: use-case executor, handler, bus, strategy) goes only to the implementation each caller passes; `aviso: unresolved dynamic dispatch` lists the candidates when it cannot tell (open the caller, do not assume all of them). What a step calls only when something fails (inside a catch/except/rescue, a `.catch(cb)`, an `if err != nil`) comes under that step's `siFalla` (`llama`, `ev`) and is walked below it as steps with `soloSiFalla: true` (what they touch counts: a find-or-create that inserts in the catch writes for real); a piece used mostly that way carries `rol: \"manejo_errores\"` (an error adapter or logger). What runs before the handler of an endpoint (middleware, guards, interceptors, validation, a handler wrapper) is not a step: `envueltoPor` lists it in execution order (global → group → class → route), each piece as `name (rol, alcance) @ where it is registered · code Symbol`; from a middleware's symbol, `envuelveA` lists the endpoints it wraps.",
      inputSchema: { desde: z.string().min(1).describe("endpoint (\"METHOD /path\", /path or id) or symbol (Class.method, function, path#Class.method) or screen (\"pantalla /login\")"), ...presupuesto, ...deCerebro },
    },
    async (a) => correr("recorrido", a, (ctx, args) => recorrido(ctx, args)),
  );

  server.registerTool(
    "pantalla",
    {
      description:
        "A front-end screen end to end: its component and feature, what wraps it (layouts, guards and where they redirect), which screens or menus lead to it, which ones it leads to, which back-end endpoints it calls and the full flow (screen → components → hooks → API → endpoint → controller → service → table) with repo:path#Ln.",
      inputSchema: { ruta: z.string().min(1).describe("front-end route (/login, /orders/{id}), screen id or the name of its component (LoginScreen)"), ...presupuesto, ...deCerebro },
    },
    async (a) => correr("pantalla", a, (ctx, args) => pantalla(ctx, args)),
  );

  server.registerTool(
    "quien_llama",
    {
      description:
        "Who calls a method, function or class, upwards, with the line of each call, its `profundidad` (1 = calls it directly; each call once, at its fewest hops) and the caller's `capa` (`resumen` counts callers by layer and by depth) (also through events and queues, with `via`; `siFalla` when the call happens only on the caller's error path, e.g. who uses an error adapter; above a generic executor it only follows the callers that pass that implementation); for a middleware or guard nobody calls in code, `envuelve` lists the endpoints it wraps (with its `rol` and where it is registered); which endpoints and features are reached and who calls those endpoints over HTTP from other repos (`porHttp`). `avisos` lists unresolved calls with the same name. `sinLlamadorConocido: true`: nothing in the indexed code calls it and it serves no endpoint: the framework invokes it (listener, subscriber, handler, command, hook) or it is dead code; empty is not safe. Use it before changing a signature or a behavior.",
      inputSchema: {
        simbolo: z.string().min(1).describe("Class.method, function, Class or path#Symbol"),
        profundidad: z.number().int().min(1).optional().describe("optional maximum depth upwards (by default all of it, to the top)"),
        ...presupuesto,
        ...deCerebro,
      },
    },
    async (a) => correr("quien_llama", a, (ctx, args) => quienLlama(ctx, args)),
  );

  server.registerTool(
    "impacto",
    {
      description:
        "If a piece changes (table, endpoint, service, external —a provider such as ext-smtp-nodemailer: what breaks if it changes—, feature or code symbol), what is affected: features and technical pieces with their `profundidad` (the fewest hops from the piece) and the reason, and `capa` when a piece is code; `resumen` counts them by kind, layer and depth; for a table, also which methods read or write it. For a code symbol: who calls it or names it (types, constants) and, from the endpoints it serves or wraps and the features that own its files, the graph impact (`afectados`): the same answer and the same implementation as the viewer's Impact. For an error handler (an adapter called only on failure), it reaches who uses it, with `siFalla` on those calls. For a middleware, guard, interceptor or validation pipe (by its symbol or just its name, e.g. `cors`, `isAuthed`, `auth:sanctum`), it reaches every endpoint it wraps (`envuelve`, `endpoints`) and the features that expose or consume them.",
      inputSchema: { pieza: z.string().min(1).describe("node id, name, \"METHOD /path\" or symbol"), ...presupuesto, ...deCerebro },
    },
    async (a) => correr("impacto", a, (ctx, args) => impactoDe(ctx, args)),
  );

  server.registerTool(
    "infra",
    {
      description:
        "Infrastructure declared in the repos: image of each service (base, ports, command), compose services and what they depend on, CI pipelines with their steps, expected environment variables (names only), proxy routes, Kubernetes manifests (Deployment, Service, Ingress, ConfigMap and Secret with keys only), Helm charts (Chart.yaml, values and templates, not rendered), Terraform (resources, modules, variables and outputs) and serverless functions (serverless.yml, SAM: handler, http, scheduled and queue events). Every fact with repo:path#Ln. An Ingress route, an http event or a route_key comes with `endpoints` (the service endpoints it reaches); a function, with `atiende` (the code function of the handler). With `texto` it answers where a variable, a port or an image is used; with an endpoint as `nodo`, which infrastructure reaches it.",
      inputSchema: {
        nodo: z.string().min(1).optional().describe("id of a service, repo, database, queue, external or endpoint; without nodo, the whole brain"),
        texto: z.string().min(1).optional().describe("filter: variable name, port, image, step (DATABASE_URL, 5432, deploy)"),
        ...presupuesto,
        ...deCerebro,
      },
    },
    async (a) => correr("infra", a, (ctx, args) => infra(ctx, args)),
  );

  server.registerTool(
    "riesgo",
    {
      description:
        "Risk of a change before making or merging it: with a diff (`git diff`) or a list of files, it says which methods, types and constants change, who calls or uses them and what is reached (features, endpoints, screens, tables, other repos that consume it over HTTP, teams and decisions), with a reach `nivel` (bajo, medio, alto = low, medium, high) and its `motivos` (reasons). Changed functions with no known caller (`sinLlamadorConocido`: framework-invoked or dead code) never leave it at bajo. `avisos` lists what could not be measured.",
      inputSchema: {
        diff: z.string().min(1).optional().describe("unified diff, as git diff prints it"),
        archivos: z.array(z.string().min(1)).optional().describe("touched files (path or repo:path), if there is no diff"),
        repo: z.string().min(1).optional().describe("id of the repo the paths belong to"),
        profundidad: z.number().int().min(1).optional().describe("optional maximum depth of callers upwards (by default all of it)"),
        ...presupuesto,
        ...deCerebro,
      },
    },
    async (a) => correr("riesgo", a, (ctx, args) => riesgo(ctx, args)),
  );

  server.registerTool(
    "deriva",
    {
      description:
        "Contract drift between services: calls to paths no endpoint serves (and whether they exist with another method), calls that match several endpoints, and endpoints no indexed consumer calls. With several brains it cross-references: what another connected brain serves or calls does not count as drift. It compares the fields of each matched call against the endpoint contract (also in another brain): what is sent and the back end does not declare, what is required and not sent, and what is expected from the response and does not come (`camposQueNoCoinciden`, with evidence from both sides); what cannot be compared goes in `campos.noComparables` with its reason. Endpoints a person marked as unused on purpose (motivo sin-uso in the brain's not-product.yaml: a webhook, an external client) are not listed as uncalled: `sinUsoAProposito` says which. Useful before deleting an endpoint or to find broken integrations.",
      inputSchema: { nodo: z.string().min(1).optional().describe("id of a service; without it, all of them"), ...presupuesto, ...deCerebro },
    },
    async (a) => correr("deriva", a, (ctx, args) => deriva(ctx, args)),
  );

  server.registerTool(
    "paridad",
    {
      description:
        "Parity of a migration between two services (the one being replaced and its replacement): which endpoints or screens are already on the other side, which are missing, which are new, in which the touched tables differ, and which tables of the old one the new one does not use yet.",
      inputSchema: { viejo: z.string().min(1).describe("id of the source service; with several brains, `brain/svc-x` or just `brain` if it has a single service"), nuevo: z.string().min(1).describe("id of the replacing service; same format as `viejo`"), ...presupuesto, ...deCerebro },
    },
    async (a) => {
      if (!multi) return correr("paridad", a, (ctx, args) => paridad(ctx, args));
      // Con varios cerebros, cada lado puede estar en el suyo.
      const { cerebro, budget_tokens, pagina, ...resto } = a;
      try {
        const r = await multi.paridad(limpio(resto), cerebro);
        return responder(() => r, { budget_tokens, pagina });
      } catch (e) {
        return responder(() => {
          throw e;
        });
      }
    },
  );

  server.registerTool(
    "especificaciones",
    {
      description:
        "Use cases and business and product requirements of a feature, in plain language: what someone can do with it (each case with its state: cumplido = satisfied, sin_test = untested, sin_codigo = no code; and `problema` if a person marked it as wrong), what must hold, which files satisfy it and which test cases verify it, with its state (propuesta = proposed by a model, confirmada = confirmed by a person). Without arguments: how many each feature has and how many test cases verify none. With `funcionalidad`: each requirement, the untested ones (`manual`: a person decided to test it by hand, counts as verified) and loose test cases. Every rule that was requested to be tested ends in one of four outcomes: verified with a new test, already covered by an existing test, or with a `hallazgo` (finding: `codigo_no_cumple` = the code does not satisfy it; `no_testeable` = it cannot be tested without touching the code; with the report of what the code does today, what would have to change and the test that proves it, and `decision` if a person settled whether the rule or the code is wrong). The agent that writes tests never modifies the product code. With `con_hallazgo` you see only those rules. To write the missing tests: `flowbrain specs --guide-tests`. Use it before changing a feature, to know what must not break and what is untested.",
      inputSchema: {
        funcionalidad: z.string().min(1).optional().describe("id (feat-billing), suffix (billing) or name"),
        estado: z.enum(["propuesta", "confirmada"]).optional().describe("only those in that state"),
        tipo: z.enum(["negocio", "producto"]).optional().describe("only those of that type (negocio = business, producto = product)"),
        sin_test: z.boolean().optional().describe("only those no test case verifies (and not tested by hand)"),
        con_problema: z.boolean().optional().describe("only the use cases a person marked as wrong"),
        con_hallazgo: z.boolean().optional().describe("only rules with a finding: the code does not satisfy them or they cannot be tested without touching the code"),
        ...presupuesto,
        ...deCerebro,
      },
    },
    async (a) => correr("especificaciones", a, (ctx, args) => especificaciones(ctx, args)),
  );

  server.registerTool(
    "fidelidad",
    {
      description:
        "How well the index understood each file, from 0 to 100, and what is missing with its line (unresolved calls, HTTP without a path, table accesses without columns or without a page, endpoints without a flow or without a response type, screens without calls). Without arguments: overall score, distribution by bands, by signal, by feature, layer and language, the files with no architecture layer (`archivos.sinCapa`), and the lowest-scoring files. With `archivo`: its detail. Files with no relation to measure have uncertain fidelity: they get no score and do not enter the average (`inciertos: true` lists them). With `plan: true`: the tasks to bring those files to 100 and how each one is solved. Two axes that do not hide each other: `cobertura` (= `puntaje`, how much of the code was read and linked) and `confianza` (0 to 100, how sure the linked relations are, by origin: parser, perfil, extractor, texto, inferido; `porOrigen` counts them). Use it to know where to distrust the graph and what to complete first.",
      inputSchema: {
        archivo: z.string().min(1).optional().describe("repo:path or path of a file: returns only that one"),
        min: z.number().int().min(0).max(100).optional().describe("minimum score (0 to 100)"),
        max: z.number().int().min(0).max(100).optional().describe("maximum score (0 to 100)"),
        funcionalidad: z.string().min(1).optional().describe("id or name of a feature; \"ninguna\" for files without a feature"),
        tipo: z.string().min(1).optional().describe("language or extension: php, ts, vue"),
        signal: z.enum(SIGNALS).optional().describe("only files missing this signal"),
        limite: z.number().int().positive().optional().describe("how many files to list (default 30; in a plan, 40)"),
        inciertos: z.boolean().optional().describe("instead of the report, the files with uncertain fidelity (no relation to measure, no score) and why"),
        plan: z.boolean().optional().describe("instead of the report, a text plan with the tasks of the files that pass the filters and how each one is solved"),
        ...presupuesto,
        ...deCerebro,
      },
    },
    async (a) => correr("fidelidad", a, (ctx, args) => fidelidad(ctx, args)),
  );

  server.registerTool(
    "sin_asociar",
    {
      description:
        "Index files that belong to no feature or library, grouped by folder, with the recommended feature for each one and the reason (it serves an endpoint that feature calls, it is imported by or imports files of it, or its folder neighbors belong to it). It marks shared code (used by several features) and folders that can be assigned as a whole. Files a person marked as not product code (tests, configuration, scripts, generated; the brain's not-product.yaml) are not listed: `ignorados` says how many and `noProducto` which entries. Use it to complete the feature catalog.",
      inputSchema: {
        carpeta: z.string().min(1).optional().describe("only those in this folder or its subfolders (repo:path or path)"),
        funcionalidad: z.string().min(1).optional().describe("only those with this feature recommended; \"ninguna\" for those without a hint"),
        limite: z.number().int().positive().optional().describe("how many folders to list (default 30)"),
        ...presupuesto,
        ...deCerebro,
      },
    },
    async (a) => correr("sin_asociar", a, (ctx, args) => sinAsociar(ctx, args)),
  );

  if (multi) {
    server.registerTool(
      "conexiones",
      {
        description:
          "What travels between brains: for each pair of services (one in this brain, another in a connected brain), how many HTTP calls there are, to how many endpoints, whether the connection is declared in the registry and examples with their line. `avisos` lists declared connections without backing and undeclared calls.",
        inputSchema: { ...presupuesto, ...deCerebro },
      },
      async (a) => {
        try {
          const r = await multi.conexiones(a.cerebro);
          return responder(() => r, { budget_tokens: a.budget_tokens, pagina: a.pagina });
        } catch (e) {
          return responder(() => {
            throw e;
          });
        }
      },
    );
  }

  return server;
}
