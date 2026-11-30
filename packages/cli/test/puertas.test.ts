import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cargadorConCache, crearServidor } from "@flowbrain/mcp";
import { stringifyCanonical } from "@flowbrain/core";
import { ejecutar } from "../src/main.js";

const FIXTURE = resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/checkout");
const CONSULTAS = join(FIXTURE, "expected/consultas");
const golden = (nombre: string) => readFile(join(CONSULTAS, `${nombre}.json`), "utf8");

let raiz: string;
let cliente: Client;

beforeAll(async () => {
  raiz = await mkdtemp(join(tmpdir(), "brain-puertas-"));
  for (const d of ["product", "technology", "_build"]) await cp(join(FIXTURE, d), join(raiz, d), { recursive: true });
  expect((await ejecutar(["compile", "--root", raiz])).codigo).toBe(0);
  await mkdir(join(raiz, "ws/tienda/.git"), { recursive: true });

  const [a, b] = InMemoryTransport.createLinkedPair();
  await crearServidor(cargadorConCache(raiz)).connect(a);
  cliente = new Client({ name: "test", version: "0" });
  await cliente.connect(b);
});
afterAll(async () => {
  await cliente?.close();
  await rm(raiz, { recursive: true, force: true });
});

async function mcp(nombre: string, args: Record<string, unknown>): Promise<{ texto: string; error: boolean }> {
  const r = (await cliente.callTool({ name: nombre, arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
  return { texto: r.content[0]!.text, error: r.isError === true };
}

/** El MCP responde compacto; para comparar con la CLI y los golden se re-serializa canónico. */
const legible = (texto: string) => stringifyCanonical(JSON.parse(texto));

async function hook(prompt: string, cwd = join(raiz, "ws/tienda")): Promise<string> {
  const r = await ejecutar(["hook", "claude-code", "--root", raiz], {}, raiz, async () => JSON.stringify({ prompt, cwd }));
  expect(r.codigo).toBe(0);
  if (r.stdout === "") return "";
  return (JSON.parse(r.stdout) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext;
}

/** Extrae el JSON de una sección `## <titulo>` del contexto del hook y lo re-serializa canónico. */
function seccion(texto: string, titulo: string): string {
  const lineas = texto.split("\n");
  const i = lineas.indexOf(`## ${titulo}`);
  expect(i, `falta la sección ${titulo}`).toBeGreaterThan(-1);
  return stringifyCanonical(JSON.parse(lineas[i + 1]!));
}

/**
 * Sin presupuesto, CLI y MCP dan el mismo JSON. Con un presupuesto, la CLI recorta (la lee una persona) y el MCP
 * reparte en páginas sin recortar nada (dec. 262): ese caso compara la CLI con su golden y el MCP aparte, abajo.
 */
const CASOS: Array<{ golden: string; cli: string[]; mcp: [string, Record<string, unknown>] | null }> = [
  { golden: "trazar-checkout", cli: ["trace", "--from", "/checkout"], mcp: ["trazar", { desde: "/checkout" }] },
  {
    golden: "recorrer-payments-depende-in",
    cli: ["traverse", "svc-payments", "--verbs", "depende_de", "--direction", "in"],
    mcp: ["recorrer_grafo", { nodo: "svc-payments", verbos: ["depende_de"], direccion: "in" }],
  },
  { golden: "buscar-pagos", cli: ["search", "pagos"], mcp: ["buscar_nodo", { texto: "pagos" }] },
  { golden: "contrato-bff", cli: ["contract", "svc-bff"], mcp: ["contrato_de", { nodo: "svc-bff" }] },
  {
    golden: "completo-payments-budget-300",
    cli: ["traverse", "svc-payments", "--projection", "completo", "--budget", "300"],
    mcp: null,
  },
];

describe("CLI, MCP y hook devuelven el mismo JSON", () => {
  for (const c of CASOS) {
    it(c.golden, async () => {
      const esperado = await golden(c.golden);
      const cli = await ejecutar([...c.cli, "--root", raiz]);
      expect(cli.stdout).toBe(esperado);
      if (!c.mcp) return;
      const m = await mcp(...c.mcp);
      expect(m.error).toBe(false);
      expect(legible(m.texto)).toBe(esperado);
      // Compacto: sin saltos de línea ni sangría, que el presupuesto no cuenta.
      expect(m.texto).toBe(JSON.stringify(JSON.parse(m.texto)));
    });
  }

  it("trazar --from /checkout: 5 saltos idénticos por CLI, MCP y hook", async () => {
    const esperado = await golden("trazar-checkout");
    const desdeHook = seccion(await hook("¿Qué se rompe si cambio /checkout?"), "trazar /checkout");
    expect(desdeHook).toBe(esperado);
    expect((JSON.parse(desdeHook) as { saltos: unknown[] }).saltos).toHaveLength(5);
    expect(legible((await mcp("trazar", { desde: "/checkout" })).texto)).toBe(esperado);
    expect((await ejecutar(["trace", "--from", "/checkout", "--root", raiz])).stdout).toBe(esperado);
  });

  it("recorrer_grafo por hook coincide con MCP para un nodo mencionado", async () => {
    const texto = await hook("revisá la pasarela");
    const viaMcp = await mcp("recorrer_grafo", { nodo: "ext-pasarela", direccion: "both" });
    expect(seccion(texto, "recorrer_grafo ext-pasarela")).toBe(legible(viaMcp.texto));
  });

  it("los errores de consulta son iguales por CLI y MCP", async () => {
    const cli = await ejecutar(["traverse", "svc-nada", "--root", raiz]);
    const m = await mcp("recorrer_grafo", { nodo: "svc-nada" });
    expect(m.error).toBe(true);
    expect(legible(m.texto)).toBe(cli.stdout);
  });

  it("lo que el MCP envía entra en el presupuesto pedido, por páginas, y entre todas está la respuesta entera (dec. 262)", async () => {
    const entera = JSON.parse((await mcp("recorrer_grafo", { nodo: "svc-payments", proyeccion: "completo", budget_tokens: null })).texto) as { nodos: unknown[] };
    for (const budget of [400, 600, 1000]) {
      const p1 = JSON.parse((await mcp("recorrer_grafo", { nodo: "svc-payments", proyeccion: "completo", budget_tokens: budget })).texto) as { _paginacion?: { paginas: number; excede?: string } };
      const paginas = p1._paginacion?.paginas ?? 1;
      const nodos: unknown[] = [];
      for (let i = 1; i <= paginas; i++) {
        const m = await mcp("recorrer_grafo", { nodo: "svc-payments", proyeccion: "completo", budget_tokens: budget, pagina: i });
        if (!p1._paginacion?.excede) expect(Math.ceil(m.texto.length / 4), `budget ${budget}, página ${i}`).toBeLessThanOrEqual(budget);
        nodos.push(...(JSON.parse(m.texto) as { nodos: unknown[] }).nodos);
      }
      expect(nodos, `budget ${budget}`).toEqual(entera.nodos);
    }
    const b = await mcp("buscar_nodo", { texto: "pago", budget_tokens: 400 });
    expect(Math.ceil(b.texto.length / 4)).toBeLessThanOrEqual(400);
  });

  it("el servidor le dice al agente qué herramienta usar para cada pregunta", () => {
    const guia = cliente.getInstructions() ?? "";
    for (const h of ["buscar_nodo", "funcionalidad", "pantalla", "recorrido", "contrato_de", "impacto", "quien_llama", "trazar", "recorrer_grafo"]) expect(guia).toContain(h);
  });
});

describe("hook de Claude Code", () => {
  it("reconoce el repo actual por el directorio git", async () => {
    expect(await hook("hola, revisá la pasarela")).toContain("Current repo: repo-tienda");
  });

  it("sin menciones ni repo conocido no inyecta nada", async () => {
    expect(await hook("hola", tmpdir())).toBe("");
  });

  it("respeta el presupuesto de 1500 tokens con margen del 5%", async () => {
    const prompts = [
      "trazá /checkout, POST /payments y /webhooks/pasarela; mirá svc-web, bff, payments, pasarela, tabla de pagos y checkout",
      "apps/bff/src/clients/payments.ts y /checkout",
      "pagos",
    ];
    for (const p of prompts) {
      const texto = await hook(p);
      expect(Math.ceil(texto.length / 4), p).toBeLessThanOrEqual(Math.floor(1500 * 1.05));
    }
  });

  it("un brain roto no bloquea el prompt: sale 0 sin salida", async () => {
    const r = await ejecutar(["hook", "claude-code", "--root", join(raiz, "no-existe")], {}, raiz, async () =>
      JSON.stringify({ prompt: "/checkout", cwd: raiz }),
    );
    expect(r).toMatchObject({ codigo: 0, stdout: "" });
    expect(r.stderr).toContain("flowbrain hook:");
  });
});
