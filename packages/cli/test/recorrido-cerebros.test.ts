import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ejecutar } from "../src/main.js";

/**
 * Dos back sintéticos que se llaman entre sí, cada uno en su cerebro, con el código en funciones sueltas (dec. 319):
 * `api` le pide los clientes a `core` desde dos funciones distintas, y `core` le avisa a `api` por su `/estado`, que a
 * su vez vuelve a pedirle los clientes a `core`.
 */
let dir: string, reg: string;
const w = async (ruta: string, lineas: string[]) => {
  await mkdir(dirname(join(dir, ruta)), { recursive: true });
  await writeFile(join(dir, ruta), lineas.join("\n") + "\n");
};
const brain = (args: string[]) => ejecutar([...args, "--root", reg], {}, dir);

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-recorrido-cerebros-"));
  reg = join(dir, "registro");
  await mkdir(reg, { recursive: true });
  await Promise.all([
    w("repos/api/package.json", ['{ "name": "api", "dependencies": { "express": "4" } }']),
    w("repos/api/src/main.ts", [
      'import { Router, type Request, type Response } from "express";',
      "const CORE_URL = process.env.CORE_URL;",
      "async function leerDelCore(): Promise<unknown> {",
      "  return (await fetch(`${CORE_URL}/clientes`)).json();",
      "}",
      "async function leerOtraVez(): Promise<unknown> {",
      "  return (await fetch(`${CORE_URL}/clientes`)).json();",
      "}",
      "export async function listarPedidos(req: Request, res: Response) {",
      "  res.json([await leerDelCore(), await leerOtraVez()]);",
      "}",
      "export async function estado(req: Request, res: Response) {",
      "  res.json(await (await fetch(`${CORE_URL}/clientes`)).json());",
      "}",
      "export const router = Router();",
      'router.get("/pedidos", listarPedidos);',
      'router.get("/estado", estado);',
    ]),
    w("repos/core/package.json", ['{ "name": "core", "dependencies": { "express": "4" } }']),
    w("repos/core/src/main.ts", [
      'import { Router, type Request, type Response } from "express";',
      "const API_URL = process.env.API_URL;",
      "async function avisar(): Promise<void> {",
      "  await fetch(`${API_URL}/estado`);",
      "}",
      "export async function listarClientes(req: Request, res: Response) {",
      "  await avisar();",
      "  res.json([]);",
      "}",
      "export const router = Router();",
      'router.get("/clientes", listarClientes);',
    ]),
    writeFile(
      join(reg, "flowbrain.yaml"),
      ["version: 1", "cerebros:", "  - nombre: api", "    repos: [{ ruta: ../repos/api }]", "  - nombre: core", "    repos: [{ ruta: ../repos/core }]", "comunicacion:", "  - { entre: [api, core], activa: true }", ""].join("\n"),
    ),
  ]);
  expect((await brain(["brains", "apply"])).codigo).toBe(0);
}, 60_000);
afterAll(() => rm(dir, { recursive: true, force: true }));

type PasoX = { n: number; simbolo: string; toca?: string[]; cerebro?: string; via?: string; repite?: string; aviso?: string };
const flujo = async (desde: string, cerebro: string) => JSON.parse((await brain(["flow", desde, "--brain", cerebro])).stdout) as { pasos: PasoX[]; avisos: string[] };
const linea = (x: PasoX, propio: string) => `${x.n} ${x.cerebro ?? propio} ${x.simbolo}${x.toca?.length ? ` → ${x.toca.join(", ")}` : ""}${x.repite ? " (repite)" : ""}${x.aviso ? " (aviso)" : ""}`;

describe("recorrido entre cerebros que se llaman entre sí", () => {
  it("sigue la vuelta al cerebro de origen, no expande dos veces el mismo endpoint y avisa el que ya se está recorriendo", async () => {
    const r = await flujo("GET /pedidos", "api");
    expect(r.pasos.map((x) => linea(x, "api"))).toEqual([
      "0 api listarPedidos",
      "1 api leerDelCore → llama_a core/svc-core:GET:/clientes",
      "2 core listarClientes",
      "3 core avisar → llama_a api/svc-api:GET:/estado",
      // La vuelta al cerebro de origen también se sigue, rotulada con su cerebro. Ahí el ciclo se corta y lo dice.
      "4 api estado → llama_a core/svc-core:GET:/clientes (aviso)",
      "1 api leerOtraVez → llama_a core/svc-core:GET:/clientes",
      // El mismo endpoint del core, llamado desde otra función: un paso que resume lo que tocó, sin expandirlo de nuevo.
      "2 core listarClientes → llama_a api/svc-api:GET:/estado, llama_a core/svc-core:GET:/clientes (repite)",
    ]);
    expect(r.pasos[4]!.aviso).toBe("calls core/svc-core:GET:/clientes, which is already being walked above (services that call each other): not expanded again");
    expect(r.pasos[6]).toMatchObject({ via: "over HTTP: core/svc-core:GET:/clientes", repite: "already walked: toca summarizes what it touched (itself and what it calls)" });
    expect(r.avisos.join(" ")).toContain("a step labeled with this same brain is a call that came back to it");
  });

  it("el endpoint por el que se pregunta no se expande de nuevo cuando otro cerebro le devuelve la llamada", async () => {
    const r = await flujo("GET /clientes", "core");
    expect(r.pasos.map((x) => linea(x, "core"))).toEqual(["0 core listarClientes", "1 core avisar → llama_a api/svc-api:GET:/estado", "2 api estado → llama_a core/svc-core:GET:/clientes (aviso)"]);
    expect(r.pasos[2]!.aviso).toContain("already being walked above");
  });
});
