import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { interpretarRegistro, RegistroError } from "@flowbrain/core";
import { crearMulti, crearServidor } from "@flowbrain/mcp";
import { encontrarRepos } from "../src/cerebros.js";
import type { Evidencia } from "../src/evidencia.js";
import { ejecutar } from "../src/main.js";

/**
 * Tres repos sintéticos: un front que llama a `${API_URL}/pedidos`, y dos back que atienden esa misma ruta (el
 * vigente y uno viejo). Cada uno en su cerebro.
 */
let dir: string, reg: string;
const w = async (ruta: string, lineas: string[]) => {
  await mkdir(dirname(join(dir, ruta)), { recursive: true });
  await writeFile(join(dir, ruta), lineas.join("\n") + "\n");
};
const brain = (args: string[], cwd = dir) => ejecutar([...args, "--root", reg], {}, cwd);
const back = (nombre: string, extra: string[] = []) => [
  w(`repos/${nombre}/package.json`, [`{ "name": "${nombre}", "dependencies": { "express": "4" } }`]),
  w(`repos/${nombre}/src/main.ts`, [
    'import { Router, type Request, type Response } from "express";',
    "export async function listarPedidos(req: Request, res: Response) { res.json([]); }",
    "export async function crearPedido(req: Request, res: Response) { res.status(201).end(); }",
    "export const router = Router();",
    'router.get("/pedidos", listarPedidos);',
    'router.post("/pedidos", crearPedido);',
    ...extra,
  ]),
];
const registro = (extra: string[] = []) =>
  writeFile(
    join(reg, "flowbrain.yaml"),
    [
      "version: 1",
      "cerebros:",
      "  - nombre: front",
      "    repos: [{ ruta: ../repos/tienda-web }]",
      "  - nombre: back",
      "    repos: [{ ruta: ../repos/tienda-api }]",
      "  - nombre: legado",
      "    curado: false",
      "    repos: [{ ruta: ../repos/tienda-vieja }]",
      ...extra,
      "",
    ].join("\n"),
  );
const COMUNICADOS = ["comunicacion:", "  - { entre: [front, back], activa: true }"];

async function mcp(cwd: string) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await crearServidor(() => Promise.reject(new Error("sin cerebro")), crearMulti(reg, { cwd })).connect(a);
  const cliente = new Client({ name: "test", version: "0" });
  await cliente.connect(b);
  const llamar = async (nombre: string, args: Record<string, unknown> = {}) => {
    const r = (await cliente.callTool({ name: nombre, arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
    return JSON.parse(r.content[0]!.text) as Record<string, unknown>;
  };
  return { cliente, llamar };
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-cerebros-"));
  reg = join(dir, "registro");
  await mkdir(reg, { recursive: true });
  await Promise.all([
    ...back("tienda-api"),
    ...back("tienda-vieja"),
    w("repos/tienda-web/package.json", ['{ "name": "tienda-web", "dependencies": { "react": "19" } }']),
    w("repos/tienda-web/src/api.ts", [
      "const API_URL = import.meta.env.VITE_API_URL;",
      "export async function listarPedidos(): Promise<unknown> {",
      "  const res = await fetch(`${API_URL}/pedidos`);",
      "  return res.json();",
      "}",
      "export async function crearPedido(p: unknown): Promise<void> {",
      '  await fetch(`${API_URL}/pedidos`, { method: "POST", body: JSON.stringify(p) });',
      "}",
    ]),
    // Una función suelta que no llama al back ella misma: llega por otra función suelta.
    w("repos/tienda-web/src/tablero.ts", ['import { listarPedidos } from "./api";', "export async function cargarTablero(): Promise<unknown> {", "  return listarPedidos();", "}"]),
  ]);
}, 60_000);
afterAll(() => rm(dir, { recursive: true, force: true }));

describe("registro de cerebros", () => {
  it("valida el archivo: tope de cerebros, nombres repetidos y referencias a cerebros que no existen", () => {
    const con = (cuerpo: string) => interpretarRegistro(`version: 1\ncerebros:\n${cuerpo}`, "/tmp/x");
    const uno = (n: string) => `  - { nombre: ${n}, repos: [] }\n`;
    expect(con(uno("a") + uno("b")).cerebros.map((c) => `${c.nombre} ${c.raiz} ${c.curado}`)).toEqual(["a /tmp/x/a true", "b /tmp/x/b true"]);
    expect(() => con(["a", "b", "c", "d", "e", "f", "g", "h", "i"].map(uno).join(""))).toThrow(/at most 8 brains/);
    expect(() => con(uno("a") + uno("a"))).toThrow(/duplicate brain: a/);
    expect(() => con(uno("a") + "comunicacion:\n  - { entre: [a, z], activa: true }\n")).toThrow(RegistroError);
    expect(() => con(uno("a") + "conexiones:\n  - { desde: a/svc-x, hacia: z/svc-y }\n")).toThrow(/nonexistent brain: z/);
    const r = con(uno("a") + uno("b") + uno("c") + "comunicacion:\n  - { entre: [b, a], activa: true }\n  - { entre: [a, c], activa: false }\n");
    expect([r.comunicados("a", "b"), r.comunicados("b", "a"), r.comunicados("a", "c"), r.comunicados("b", "c")]).toEqual([true, true, false, false]);
    expect(r.vecinos("a").map((c) => c.nombre)).toEqual(["b"]);
  });

  it("proponer explora la carpeta y deja un borrador con los repos, lo detectado y las preguntas", async () => {
    const r = await brain(["brains", "propose", join(dir, "repos")]);
    expect(r.codigo).toBe(0);
    expect(r.stdout).toContain("3 repos");
    const texto = await readFile(join(reg, "flowbrain.yaml"), "utf8");
    expect(texto).toContain('- ruta: "../repos/tienda-web"');
    expect(texto).toContain("How should these 3 repos be grouped into brains (up to 8)");
    expect(texto).toContain("endpoints: 2");
    // Lo propuesto es un registro válido: un cerebro con todo.
    expect(interpretarRegistro(texto, reg).cerebros.map((c) => `${c.nombre} ${c.repos.length}`)).toEqual(["repos 3"]);
    // Con un registro ya escrito, no lo pisa.
    expect((await brain(["brains", "propose", join(dir, "repos")])).stdout).toContain("flowbrain.proposal.yaml");
  });

  it("aplicar crea e indexa cada cerebro; los comandos eligen el cerebro por nombre o por el repo donde se está", async () => {
    await registro(COMUNICADOS);
    const r = await brain(["brains", "apply"]);
    expect(r.codigo).toBe(0);
    expect(r.stdout).toMatch(/^front: \d+ nodes/m);
    expect(r.stdout).toMatch(/^legado \(not curated\): \d+ nodes/m);
    expect((await brain(["brains"])).stdout).toContain("  talks to: back");
    const enBack = JSON.parse((await brain(["search", "/pedidos", "--brain", "back"])).stdout) as { nodos: Array<{ id: string }> };
    expect(enBack.nodos.map((n) => n.id)).toEqual(["svc-tienda-api:GET:/pedidos", "svc-tienda-api:POST:/pedidos"]);
    // Parado en el repo del front, sin --brain: el suyo, donde esa ruta no es un endpoint.
    const enFront = JSON.parse((await brain(["search", "/pedidos"], join(dir, "repos/tienda-web/src"))).stdout) as { nodos: Array<{ tipo: string }> };
    expect(enFront.nodos.filter((n) => n.tipo === "endpoint")).toEqual([]);
    // Fuera de todo repo y con varios cerebros, hay que elegir.
    const sinElegir = await brain(["search", "/pedidos"]);
    expect(sinElegir.codigo).not.toBe(0);
    expect(sinElegir.stdout + sinElegir.stderr).toContain("pick one with --brain");
  }, 60_000);
});

describe("varios cerebros por MCP", () => {
  it("consulta el cerebro del repo actual, rotula la respuesta y avisa lo que hay en los comunicados", async () => {
    const { cliente, llamar } = await mcp(join(dir, "repos/tienda-web"));
    expect(cliente.getInstructions()).toContain("several brains");
    const r = await llamar("buscar_nodo", { texto: "/pedidos" });
    expect(r["cerebro"]).toBe("front");
    expect((r["nodos"] as Array<{ tipo: string }>).filter((n) => n.tipo === "endpoint")).toEqual([]);
    // Pista: el back está comunicado; el legado no, así que no aparece.
    expect(r["otrosCerebros"]).toEqual([{ cerebro: "back", coincidencias: 2, nodos: ["svc-tienda-api:GET:/pedidos", "svc-tienda-api:POST:/pedidos"] }]);
    // Una pista cuesta poco: menos de 40 tokens.
    expect(Math.ceil(JSON.stringify(r["otrosCerebros"]).length / 4)).toBeLessThan(40);
    // Sin coincidencia exacta no hay pista.
    expect(await llamar("buscar_nodo", { texto: "pedid" })).not.toHaveProperty("otrosCerebros");
    const legado = await llamar("buscar_nodo", { texto: "/pedidos", cerebro: "legado" });
    expect([legado["cerebro"], legado["sinRevisar"], legado["otrosCerebros"]]).toEqual(["legado", true, undefined]);
    expect((await llamar("buscar_nodo", { texto: "x", cerebro: "nada" }))["error"]).toMatchObject({ codigo: "nodo_inexistente" });
  });

  it("relaciones entre cerebros: las llamadas del front llegan a los endpoints del back, solo con la comunicación activa", async () => {
    const { llamar } = await mcp(join(dir, "repos/tienda-web"));
    const c = (await llamar("conexiones")) as { comunicadoCon: string[]; conexiones: Array<Record<string, unknown>>; avisos: string[] };
    expect(c.comunicadoCon).toEqual(["back"]);
    expect(c.conexiones.map((x) => `${x["desde"]} → ${x["hacia"]}: ${x["llamadas"]} llamadas, ${x["endpoints"]} endpoints, declarada ${x["declarada"]}`)).toEqual(["front/svc-tienda-web → back/svc-tienda-api: 2 llamadas, 2 endpoints, declarada false"]);
    expect(c.avisos).toEqual(["calls detected without a declared connection: front/svc-tienda-web → back/svc-tienda-api (2)", "communication disabled with: legado"]);
    // Desde el back: el impacto de su endpoint dice quién lo llama desde otro cerebro.
    // La llamada del front no sale de ninguna pantalla: queda como servicio afectado, sin funcionalidades.
    const imp = (await llamar("impacto", { pieza: "GET /pedidos", cerebro: "back" })) as Record<string, unknown>;
    expect(imp["enOtrosCerebros"]).toEqual([{ salto: 1, cerebro: "front", funcionalidades: [], pantallas: { total: 0, lista: [] }, servicios: { total: 1, lista: [{ svc: "svc-tienda-web", endpoint: "svc-tienda-api:GET:/pedidos", ev: "repo-tienda-web:src/api.ts#L3" }] } }]);
    expect(imp).not.toHaveProperty("llamadoDesdeOtrosCerebros");

    // La deriva cruza: lo que el front llama lo atiende el back, así que no es deriva; y el back tiene quién lo llame.
    type Deriva = { llamadasSinEndpoint: unknown[]; atendidasEnOtrosCerebros: Array<Record<string, unknown>>; comunicadoCon: string[]; consumidoresIndexados: Record<string, string[]>; endpointsSinLlamadasDetectadas: unknown[]; avisos: string[] };
    const df = (await llamar("deriva")) as unknown as Deriva;
    expect(df.llamadasSinEndpoint).toEqual([]);
    expect(df.atendidasEnOtrosCerebros.map((x) => [x["cerebro"], x["llamadas"], x["endpoints"]])).toEqual([["back", 2, 2]]);
    const db = (await llamar("deriva", { cerebro: "back" })) as unknown as Deriva;
    expect(db.consumidoresIndexados).toEqual({ "svc-tienda-api": ["front/svc-tienda-web"] });
    expect(db.endpointsSinLlamadasDetectadas).toEqual([]);
    expect(db.avisos.join(" ")).not.toContain("has no indexed consumers");
    // Por consola, lo mismo.
    const cli = JSON.parse((await brain(["drift", "--brain", "front"])).stdout) as Deriva;
    expect([cli.llamadasSinEndpoint.length, cli.comunicadoCon]).toEqual([0, ["back"]]);
    // La fidelidad cruza con la regla del visor: las llamadas que atiende el back cuentan como unidas.
    type Fid = { puntaje: number; faltas: string[]; cerebro: string };
    const fidApi = (await llamar("fidelidad", { archivo: "src/api.ts" })) as unknown as Fid;
    expect([fidApi.puntaje, fidApi.faltas, fidApi.cerebro]).toEqual([100, [], "front"]);

    // La consola cruza igual que el MCP: misma respuesta, con el cerebro y lo que hay en los otros.
    const porConsola = async (args: string[]) => JSON.parse((await brain(args)).stdout) as Record<string, unknown>;
    const impCli = await porConsola(["impact", "GET /pedidos", "--brain", "back"]);
    expect([impCli["cerebro"], impCli["enOtrosCerebros"]]).toEqual(["back", imp["enOtrosCerebros"]]);
    const busca = await porConsola(["search", "/pedidos", "--brain", "front"]);
    expect([busca["cerebro"], busca["otrosCerebros"]]).toEqual(["front", [{ cerebro: "back", coincidencias: 2, nodos: ["svc-tienda-api:GET:/pedidos", "svc-tienda-api:POST:/pedidos"] }]]);
    // El endpoint del back dice quién lo llama desde otro cerebro, también al pedir su recorrido.
    const flujo = await porConsola(["flow", "GET /pedidos", "--brain", "back"]);
    expect((flujo["llamadoDesdeOtrosCerebros"] as { total: number; llamadas: Array<Record<string, unknown>> }).llamadas[0]).toMatchObject({ endpoint: "svc-tienda-api:GET:/pedidos", cerebro: "front", desde: "svc-tienda-web" });
    // Y el recorrido cruza solo (dec. 319): la función del front que llama dice a qué endpoint del back va, y siguen
    // los pasos de ese endpoint en su cerebro, un nivel más abajo y rotulados. Por consola y por MCP, lo mismo.
    type PasoX = { n: number; profundidad: number; simbolo: string; toca?: string[]; cerebro?: string; via?: string; ev: string };
    const cruza = (await porConsola(["flow", "listarPedidos", "--brain", "front"])) as { pasos: PasoX[]; avisos: string[] };
    expect(cruza.pasos.map((x) => [x.n, x.profundidad, x.cerebro ?? "front", x.simbolo, x.toca ?? [], x.via ?? ""])).toEqual([
      [0, 0, "front", "listarPedidos", ["llama_a back/svc-tienda-api:GET:/pedidos"], ""],
      [1, 1, "back", "listarPedidos", [], "over HTTP: back/svc-tienda-api:GET:/pedidos"],
    ]);
    expect(cruza.pasos[1]!.ev).toBe("repo-tienda-api:src/main.ts#L2");
    expect(cruza.avisos.join(" ")).toContain("steps with `cerebro` run in another brain");
    expect(((await llamar("recorrido", { desde: "listarPedidos" })) as unknown as { pasos: PasoX[] }).pasos).toEqual(cruza.pasos);
    // La llamada al back está en una función suelta a la que se llega desde otra: no toca nada de su cerebro, pero
    // cruza, así que se ve y el recorrido sigue en el back (antes se podaba por «no tocar nada» y el cruce se perdía).
    const suelta = (await porConsola(["flow", "cargarTablero", "--brain", "front"])) as { pasos: PasoX[]; avisos: string[] };
    expect(suelta.pasos.map((x) => [x.n, x.profundidad, x.cerebro ?? "front", x.simbolo, x.toca ?? [], x.via ?? ""])).toEqual([
      [0, 0, "front", "cargarTablero", [], ""],
      [1, 1, "front", "listarPedidos", ["llama_a back/svc-tienda-api:GET:/pedidos"], ""],
      [2, 2, "back", "listarPedidos", [], "over HTTP: back/svc-tienda-api:GET:/pedidos"],
    ]);
    expect(suelta.avisos.join(" ")).toContain("steps with `cerebro` run in another brain");
    expect(((await llamar("recorrido", { desde: "cargarTablero" })) as unknown as { pasos: PasoX[] }).pasos).toEqual(suelta.pasos);
    // El legado no se revisó: la consola también lo marca.
    expect((await porConsola(["search", "/pedidos", "--brain", "legado"]))["sinRevisar"]).toBe(true);

    // Paridad entre cerebros: el servicio viejo en un cerebro y el nuevo en otro. No depende de la comunicación.
    type Paridad = { viejo: string; nuevo: string; cerebros: Record<string, string>; endpoints: { total: Record<string, number>; faltan: string[] } };
    const par = (await llamar("paridad", { viejo: "legado/svc-tienda-vieja", nuevo: "back" })) as unknown as Paridad;
    expect([par.viejo, par.nuevo, par.cerebros]).toEqual(["svc-tienda-vieja", "svc-tienda-api", { viejo: "legado", nuevo: "back" }]);
    expect(par.endpoints).toMatchObject({ total: { viejo: 2, nuevo: 2, migrados: 2 }, faltan: [] });
    expect((JSON.parse((await brain(["parity", "legado", "back/svc-tienda-api"])).stdout) as Paridad).endpoints.total).toEqual({ viejo: 2, nuevo: 2, migrados: 2 });
    expect((await llamar("paridad", { viejo: "legado/svc-no-existe", nuevo: "back" }))["error"]).toMatchObject({ codigo: "nodo_inexistente" });

    // Se apaga la comunicación en el registro: sin reiniciar ni reindexar, deja de haber pistas y cruces.
    await new Promise((r) => setTimeout(r, 20));
    await registro(["comunicacion:", "  - { entre: [front, back], activa: false }"]);
    expect(await llamar("buscar_nodo", { texto: "/pedidos" })).not.toHaveProperty("otrosCerebros");
    expect(await llamar("impacto", { pieza: "GET /pedidos", cerebro: "back" })).not.toHaveProperty("enOtrosCerebros");
    expect(((await llamar("recorrido", { desde: "listarPedidos" })) as unknown as { pasos: Array<{ simbolo: string; toca?: string[] }> }).pasos).toEqual([expect.not.objectContaining({ toca: expect.anything() })]);
    // Y la deriva vuelve a ver las dos llamadas del front sin quien las atienda, y dice por qué.
    const apagada = (await llamar("deriva")) as unknown as Deriva;
    expect([apagada.llamadasSinEndpoint.length, apagada.comunicadoCon]).toEqual([2, []]);
    expect(apagada.avisos.join(" ")).toContain("has no active communication with any other");
    // Y la fidelidad, por MCP y por consola, las cuenta como falta, igual que el visor (antes la consola daba 100).
    const fidApagada = (await llamar("fidelidad", { archivo: "src/api.ts" })) as unknown as Fid;
    expect(fidApagada.puntaje).toBeLessThan(100);
    expect(fidApagada.faltas.join(" ")).toContain("2 HTTP calls not linked to any endpoint, in this brain or the connected ones (L3, L7)");
    const fidCli = JSON.parse((await brain(["fidelity", "src/api.ts", "--brain", "front"])).stdout) as Fid;
    expect([fidCli.puntaje, fidCli.faltas]).toEqual([fidApagada.puntaje, fidApagada.faltas]);
    expect((await brain(["fidelity", "--brain", "front", "--plan"])).stdout).toContain("src/api.ts");
    expect(await porConsola(["search", "/pedidos", "--brain", "front"])).not.toHaveProperty("otrosCerebros");
  });

  it("una conexión declarada con `por` decide a cuál de dos servicios con las mismas rutas va cada llamada", async () => {
    await new Promise((r) => setTimeout(r, 20));
    // Los dos back atienden /pedidos. El front declara que por API_URL va al vigente y por LEGACY_URL al viejo.
    await registro([
      "comunicacion:",
      "  - { entre: [front, back], activa: true }",
      "  - { entre: [front, legado], activa: true }",
      "conexiones:",
      "  - { desde: front/svc-tienda-web, hacia: back/svc-tienda-api, por: API_URL }",
      "  - { desde: front/svc-tienda-web, hacia: legado/svc-tienda-vieja, por: LEGACY_URL }",
    ]);
    const r = JSON.parse((await brain(["connections", "--brain", "front"])).stdout) as { conexiones: Array<Record<string, unknown>>; avisos: string[] };
    expect(r.conexiones.map((x) => `${x["desde"]} → ${x["hacia"]}: ${x["llamadas"]} (declarada ${x["declarada"]})`)).toEqual([
      "front/svc-tienda-web → back/svc-tienda-api: 2 (declarada true)",
      "front/svc-tienda-web → legado/svc-tienda-vieja: 0 (declarada true)",
    ]);
    expect(r.avisos).toEqual(["declared connection with no calls backing it: front/svc-tienda-web → legado/svc-tienda-vieja"]);
  });
});

describe("hook con varios cerebros", () => {
  const hook = async (cwd: string, prompt: string) => (await ejecutar(["hook", "claude-code", "--root", reg], {}, dir, async () => JSON.stringify({ prompt, cwd }))).stdout;
  it("carga solo el cerebro del repo donde se está; fuera de todo repo conocido no inyecta nada", async () => {
    expect(await hook(join(dir, "repos/tienda-api"), "¿qué hace GET /pedidos?")).toContain("Current repo: repo-tienda-api");
    expect(await hook(join(dir, "repos/tienda-web"), "revisá el repo")).toContain("Current repo: repo-tienda-web");
    expect(await hook(dir, "¿qué hace GET /pedidos?")).toBe("");
    expect(await hook(tmpdir(), "tienda-api")).toBe("");
  });
});

describe("registrar en Claude Code", () => {
  it("deja los hooks apuntando al registro e imprime la línea del MCP", async () => {
    const settings = join(dir, "settings.json");
    await writeFile(settings, '{ "hooks": { "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "otro-hook" }] }] } }\n');
    const r = await ejecutar(["brains", "register", "--root", reg, "--settings", settings], { FLOWBRAIN_COMANDO: "flowbrain" }, dir);
    expect(r.stdout).toContain(`claude mcp add --scope user flowbrain -- flowbrain serve --sync --root ${reg}`);
    const s = JSON.parse(await readFile(settings, "utf8")) as { hooks: Record<string, Array<{ hooks: Array<{ command: string }> }>> };
    expect(s.hooks["UserPromptSubmit"]!.flatMap((e) => e.hooks.map((h) => h.command))).toEqual(["otro-hook", `flowbrain hook claude-code --root ${reg}`]);
    expect(s.hooks["SessionEnd"]!.flatMap((e) => e.hooks.map((h) => h.command))).toEqual([`flowbrain hook claude-code --root ${reg}`]);
  });
});

describe("dentro de un proyecto", () => {
  // Siempre con --settings y --bin: sin eso, install tocaría la instalación real de quien corre los tests.
  const global = () => ["--settings", join(dir, "global/settings.json"), "--bin", join(dir, "global/bin")];
  const env = { FLOWBRAIN_COMANDO: "flowbrain" };

  it("install pregunta dónde están los repos y cómo dividirlos, crea .flowbrain e indexa; después todo lo encuentra solo", async () => {
    const proyecto = join(dir, "repos");
    const preguntas: string[] = [];
    const responder = async (q: string) => (preguntas.push(q), preguntas.length === 1 ? "" : "1");
    const r = await ejecutar(["install", ...global()], { ...env, PATH: join(dir, "global/bin") }, proyecto, undefined, responder);
    expect(preguntas[0]).toBe(`Which folder are the repositories in? (Enter: ${proyecto}) `);
    expect(preguntas[1]).toContain("Found 3: tienda-api, tienda-vieja, tienda-web.");
    expect(r.stdout).toContain(`registry created at ${join(proyecto, ".flowbrain/flowbrain.yaml")}: 3 repos in 3 brains`);
    const yaml = await readFile(join(proyecto, ".flowbrain/flowbrain.yaml"), "utf8");
    expect(yaml).toContain('  - nombre: tienda-web\n    curado: true\n    repos:\n      - ruta: "../tienda-web"');
    expect(yaml).toContain("comunicacion:\n  - { entre: [tienda-api, tienda-vieja], activa: true }\n  - { entre: [tienda-api, tienda-web], activa: true }\n  - { entre: [tienda-vieja, tienda-web], activa: true }");
    expect(await readFile(join(proyecto, ".flowbrain/.gitignore"), "utf8")).toBe("*/_build/\nflowbrain.html\n");
    // La parte de la máquina: comando en el PATH, hooks sin carpeta fija y la línea del MCP.
    expect(await readFile(join(dir, "global/bin/flowbrain"), "utf8")).toContain('exec flowbrain "$@"');
    expect(JSON.parse(await readFile(join(dir, "global/settings.json"), "utf8")).hooks.UserPromptSubmit[0].hooks[0].command).toBe("flowbrain hook claude-code");
    expect(r.stdout).toContain("claude mcp add --scope user flowbrain -- flowbrain serve --sync\n");
    expect(r.stdout).not.toContain("is not in your PATH");
    // Sin --root, parado adentro de un repo del proyecto.
    const b = JSON.parse((await ejecutar(["search", "/pedidos", "--types", "endpoint"], {}, join(proyecto, "tienda-api/src"))).stdout) as { nodos: Array<{ id: string }> };
    expect(b.nodos.map((n) => n.id)).toContain("svc-tienda-api:GET:/pedidos");
    // El hook no lleva --root: usa la carpeta de la sesión. Fuera de un proyecto no dice nada y no falla.
    const hook = (cwd: string) => ejecutar(["hook", "claude-code"], {}, dir, async () => JSON.stringify({ hook_event_name: "UserPromptSubmit", prompt: "qué hace GET /pedidos en svc-tienda-api", cwd }));
    expect((await hook(join(proyecto, "tienda-api"))).stdout).toContain("<flowbrain-context>");
    expect(await hook(dir)).toEqual({ codigo: 0, stdout: "", stderr: "" });
    // Volver a correrlo actualiza, sin preguntar ni pisar el registro.
    expect((await ejecutar(["install", ...global()], env, proyecto, undefined, responder)).stdout).toContain("existing registry");
    expect(preguntas.length).toBe(2);
  }, 120_000);

  it("evidence junta por base de URL dónde se define y con qué coincide; una conexión declarada por el modelo resuelve las disputadas", async () => {
    const proyecto = join(dir, "repos");
    await w("repos/tienda-web/.env.example", ["VITE_API_URL=http://localhost:3000"]);
    await w("repos/tienda-web/.env", ["VITE_API_URL=http://solo-en-el-env-real"]);
    const ev = async () => JSON.parse((await ejecutar(["evidence"], {}, proyecto)).stdout) as Evidencia;
    const antes = await ev();
    // Las dos APIs atienden las mismas rutas: método y ruta no dicen a cuál va el front, así que no se une a ninguna.
    expect(antes.disputadas).toEqual([{ base: "${env:VITE_API_URL}", desde: "tienda-web/svc-tienda-web", entre: ["tienda-api", "tienda-vieja"], llamadas: 2 }]);
    const base = antes.bases[0]!;
    expect([base.desde, base.base, base.llamadas, base.sinDestino]).toEqual(["tienda-web/svc-tienda-web", "${env:VITE_API_URL}", 2, 0]);
    expect(base.coincide).toEqual([{ destino: "tienda-api/svc-tienda-api", llamadas: 2, soloAhi: 0 }, { destino: "tienda-vieja/svc-tienda-vieja", llamadas: 2, soloAhi: 0 }]);
    // La definición sale del archivo de ejemplo; el .env real no se abre.
    expect(base.definiciones).toEqual([{ archivo: "tienda-web/.env.example#L1", nombre: "VITE_API_URL", texto: "VITE_API_URL=http://localhost:3000" }]);
    // Antes de declarar nada, lo que hay que preguntar: las dos APIs atienden lo mismo y el valor del ejemplo (el
    // puerto 3000) no ubica a ninguna, así que no se sugiere destino y la pregunta ofrece las dos.
    const [cand] = antes.candidatas;
    expect(antes.candidatas.length).toBe(1);
    expect([cand!.desde, cand!.base, cand!.llamadas, cand!.hacia, cand!.firme, cand!.declarada]).toEqual(["tienda-web/svc-tienda-web", "${env:VITE_API_URL}", 2, null, false, null]);
    expect(cand!.opciones).toEqual(["tienda-api/svc-tienda-api", "tienda-vieja/svc-tienda-vieja"]);
    expect(cand!.apoyo).toContain("VITE_API_URL = http://localhost:3000 in tienda-web/.env.example#L1");
    expect(cand!.falta.join(" | ")).toMatch(/whether the real value of VITE_API_URL is the one written in the project \(http:\/\/localhost:3000\).*\| which one serves these calls: tienda-api\/svc-tienda-api or tienda-vieja\/svc-tienda-vieja/);
    expect(cand!.pregunta).toMatch(/^"VITE_API_URL" \(2 calls from tienda-web\/svc-tienda-web\) could go to tienda-api\/svc-tienda-api or tienda-vieja\/svc-tienda-vieja: which one\?/);
    // Una de las dos dice que escucha en ese puerto: el valor la ubica y la candidata es firme (se puede declarar sin preguntar).
    await w("repos/tienda-api/src/servidor.ts", ["export const PUERTO = process.env.PORT || 3000;"]);
    const [firme] = (await ev()).candidatas;
    expect([firme!.hacia, firme!.firme, firme!.falta]).toEqual(["tienda-api/svc-tienda-api", true, []]);
    expect(firme!.apoyo).toContain("tienda-api listens on port 3000: tienda-api/src/servidor.ts#L1");
    expect(firme!.pregunta).toBe('"VITE_API_URL" (2 calls from tienda-web/svc-tienda-web) looks like it goes to tienda-api/svc-tienda-api. Is that the relation you expect?');
    // Si el que llama también escucha ahí, el puerto no los distingue: deja de ser firme y lo dice.
    await w("repos/tienda-web/vite.config.ts", ["export default { server: { port: 3000 } };"]);
    const [dudosa] = (await ev()).candidatas;
    expect([dudosa!.hacia, dudosa!.firme]).toEqual(["tienda-api/svc-tienda-api", false]);
    expect(dudosa!.falta).toEqual(["port 3000 is also where tienda-web itself listens: the port alone does not tell them apart"]);
    await Promise.all([rm(join(proyecto, "tienda-api/src/servidor.ts")), rm(join(proyecto, "tienda-web/vite.config.ts"))]);
    // Con un host en vez de un puerto: el back viejo lo nombra porque le reenvía pedidos al nuevo. Nombrarlo no dice
    // que se lo sirva ahí (un cliente también lo nombra): no se sugiere destino, no es firme y se pregunta.
    await w("repos/tienda-web/.env.example", ["VITE_API_URL=https://api.tienda.test"]);
    await w("repos/tienda-vieja/src/reenvio.ts", ['export const API_NUEVA = "https://api.tienda.test";']);
    const [nombrada] = (await ev()).candidatas;
    expect([nombrada!.hacia, nombrada!.firme]).toEqual([null, false]);
    expect(nombrada!.apoyo).toContain("tienda-vieja names api.tienda.test: tienda-vieja/src/reenvio.ts#L1");
    expect(nombrada!.falta).toEqual([
      "whether api.tienda.test is tienda-vieja: it names that host, but so does a client of it, and nothing says it is served there",
      "which one serves these calls: tienda-api/svc-tienda-api or tienda-vieja/svc-tienda-vieja",
    ]);
    expect(nombrada!.pregunta).toMatch(/could go to tienda-api\/svc-tienda-api or tienda-vieja\/svc-tienda-vieja: which one\?/);
    // El proxy del back nuevo dice que a él se lo sirve en ese host: eso sí lo ubica, aunque el viejo lo siga nombrando.
    await w("repos/tienda-api/nginx.conf", ["server {", "  server_name api.tienda.test;", "}"]);
    const [servida] = (await ev()).candidatas;
    expect([servida!.hacia, servida!.firme, servida!.falta]).toEqual(["tienda-api/svc-tienda-api", true, []]);
    expect(servida!.apoyo).toContain("tienda-api is served at api.tienda.test: tienda-api/nginx.conf#L2");
    // Si al que llama también se lo sirve ahí (un proxy que reparte por prefijo), el host solo no los distingue.
    await w("repos/tienda-web/nginx.conf", ["server_name api.tienda.test;"]);
    const [mismoHost] = (await ev()).candidatas;
    expect([mismoHost!.hacia, mismoHost!.firme]).toEqual(["tienda-api/svc-tienda-api", false]);
    expect(mismoHost!.falta).toEqual(["api.tienda.test is also where tienda-web itself is served: the host alone does not tell them apart"]);
    await Promise.all([rm(join(proyecto, "tienda-vieja/src/reenvio.ts")), rm(join(proyecto, "tienda-api/nginx.conf")), rm(join(proyecto, "tienda-web/nginx.conf"))]);
    await w("repos/tienda-web/.env.example", ["VITE_API_URL=http://localhost:3000"]);
    const conn = async () => JSON.parse((await ejecutar(["connections", "--brain", "tienda-web"], {}, proyecto)).stdout) as { conexiones: Array<Record<string, unknown>>; avisos: string[] };
    expect((await conn()).conexiones).toEqual([]);
    expect((await conn()).avisos.join(" ")).toContain("2 calls match endpoints of more than one brain");
    // El modelo analiza y deja escrito a dónde va esa base, con su evidencia.
    const archivo = join(proyecto, ".flowbrain/flowbrain.yaml");
    await writeFile(archivo, (await readFile(archivo, "utf8")) + ["", "conexiones:", "  - desde: tienda-web/svc-tienda-web", "    hacia: tienda-api/svc-tienda-api", "    por: VITE_API_URL", "    origen: modelo", '    evidencia: ["tienda-web/.env.example#L1"]', '    nota: "el puerto 3000 es el de tienda-api"', ""].join("\n"));
    const despues = await ev();
    expect(despues.disputadas).toEqual([]);
    expect(despues.bases[0]!.declaradas).toEqual([{ hacia: "tienda-api/svc-tienda-api", origen: "modelo", por: "VITE_API_URL" }]);
    expect((await conn()).conexiones.map((x) => [x["desde"], x["hacia"], x["llamadas"], x["declarada"], x["origen"]])).toEqual([["tienda-web/svc-tienda-web", "tienda-api/svc-tienda-api", 2, true, "modelo"]]);
    // Lo que declaró un modelo sigue siendo candidata: falta que una persona lo confirme. Confirmado, no se pregunta más.
    expect(despues.candidatas.map((c) => [c.hacia, c.declarada, c.firme])).toEqual([["tienda-api/svc-tienda-api", "tienda-api/svc-tienda-api", false]]);
    expect(despues.candidatas[0]!.pregunta).toMatch(/^The registry says "VITE_API_URL" \(2 calls from tienda-web\/svc-tienda-web\) goes to tienda-api\/svc-tienda-api, decided by a model and not confirmed by a person\. Is that the relation you expect\?/);
    await writeFile(archivo, (await readFile(archivo, "utf8")).replace("origen: modelo", "origen: persona"));
    expect((await ev()).candidatas).toEqual([]);
    await writeFile(archivo, (await readFile(archivo, "utf8")).replace("origen: persona", "origen: modelo"));
    // Las instrucciones para el modelo: por consola y como comando de Claude Code, que deja `install`.
    const guia = (await ejecutar(["evidence", "--guide"], {}, dir)).stdout;
    expect(guia).toContain("Never open real environment files");
    expect(guia).toContain("Ask the user about every candidate that is not `firme`");
    expect(await readFile(join(dir, "global/commands/flowbrain-index.md"), "utf8")).toBe(guia);
    const feats = (await ejecutar(["feature", "--guide"], {}, dir)).stdout;
    expect(feats).toContain("Group loose screens");
    expect(await readFile(join(dir, "global/commands/flowbrain-features.md"), "utf8")).toBe(feats);
    const specs = (await ejecutar(["specs", "--guide"], {}, dir)).stdout;
    expect(specs).toContain("One rule per specification");
    expect(await readFile(join(dir, "global/commands/flowbrain-specs.md"), "utf8")).toBe(specs);
    const tests = (await ejecutar(["specs", "--guide-tests"], {}, dir)).stdout;
    expect(tests).toContain("Never modify the product code.");
    expect(await readFile(join(dir, "global/commands/flowbrain-tests.md"), "utf8")).toBe(tests);
  }, 120_000);

  it("install sin nadie a quién preguntar: --repos elige la carpeta (un monorepo) y --single junta todo en un cerebro", async () => {
    const mono = join(dir, "mono");
    await mkdir(join(mono, ".git"), { recursive: true });
    for (const p of ["api", "web"]) await w(`mono/packages/${p}/package.json`, [`{ "name": "${p}" }`]);
    const r = await ejecutar(["install", "--repos", "packages", "--single", ...global()], env, mono);
    expect(r.stdout).toContain("2 repos in one brain");
    const yaml = await readFile(join(mono, ".flowbrain/flowbrain.yaml"), "utf8");
    expect(yaml).toContain('  - nombre: mono\n    curado: true\n    repos:\n      - ruta: "../packages/api"\n      - ruta: "../packages/web"');
    // Sin --single ni --split y sin terminal: un cerebro por paquete.
    await rm(join(mono, ".flowbrain"), { recursive: true });
    await ejecutar(["install", "--repos", "packages", ...global()], env, mono);
    expect(await readFile(join(mono, ".flowbrain/flowbrain.yaml"), "utf8")).toContain("  - { entre: [api, web], activa: true }");
  }, 120_000);

  it("un repo que guarda otros repos adentro: se indexan los de adentro, no la carpeta entera como un solo repo", async () => {
    const orq = join(dir, "orquestador");
    for (const d of [".git", "clones/uno/.git", "clones/dos/.git", "docs"]) await mkdir(join(orq, d), { recursive: true });
    expect(await encontrarRepos(orq)).toEqual([join(orq, "clones/dos"), join(orq, "clones/uno")]);
    // Sin repos adentro, el repo es la carpeta misma.
    await mkdir(join(dir, "solo/.git"), { recursive: true });
    expect(await encontrarRepos(join(dir, "solo"))).toEqual([join(dir, "solo")]);
  });
});


