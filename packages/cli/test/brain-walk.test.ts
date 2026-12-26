import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execute } from "../src/main.js";

/**
 * Two synthetic back ends that call each other, each in its own brain, with the code in loose functions (dec. 319):
 * `api` asks `core` for the clients from two different functions, and `core` notifies `api` through its `/estado`, which in
 * turn asks `core` for the clients again.
 */
let dir: string, reg: string;
const w = async (path: string, lines: string[]) => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), lines.join("\n") + "\n");
};
const brain = (args: string[]) => execute([...args, "--root", reg], {}, dir);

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
      'router.get("/orders", listarPedidos);',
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
      ["version: 1", "brains:", "  - name: api", "    repos: [{ path: ../repos/api }]", "  - name: core", "    repos: [{ path: ../repos/core }]", "communication:", "  - { between: [api, core], active: true }", "connections:", "  - { from: api/svc-api, toward: core/svc-core }", "  - { from: core/svc-core, toward: api/svc-api }", ""].join("\n"),
    ),
  ]);
  expect((await brain(["brains", "apply"])).code).toBe(0);
}, 60_000);
afterAll(() => rm(dir, { recursive: true, force: true }));

type StepX = { n: number; symbol: string; touches?: string[]; brain?: string; via?: string; repeats?: string; notice?: string };
const flow = async (from: string, brainName: string) => JSON.parse((await brain(["flow", from, "--brain", brainName])).stdout) as { steps: StepX[]; notices: string[] };
const line = (x: StepX, own: string) => `${x.n} ${x.brain ?? own} ${x.symbol}${x.touches?.length ? ` → ${x.touches.join(", ")}` : ""}${x.repeats ? " (repite)" : ""}${x.notice ? " (aviso)" : ""}`;

describe("walk between brains that call each other", () => {
  it("follows the return to the origin brain, does not expand the same endpoint twice and reports the one already being walked", async () => {
    const r = await flow("GET /orders", "api");
    expect(r.steps.map((x) => line(x, "api"))).toEqual([
      "0 api listarPedidos",
      "1 api leerDelCore → calls core/svc-core:GET:/clientes",
      "2 core listarClientes",
      "3 core avisar → calls api/svc-api:GET:/estado",
      // The return to the origin brain is also followed, labeled with its brain. There the cycle is cut and says so.
      "4 api estado → calls core/svc-core:GET:/clientes (aviso)",
      "1 api leerOtraVez → calls core/svc-core:GET:/clientes",
      // The same core endpoint, called from another function: a step that summarizes what it touched, without expanding it again.
      "2 core listarClientes → calls api/svc-api:GET:/estado, calls core/svc-core:GET:/clientes (repite)",
    ]);
    expect(r.steps[4]!.notice).toBe("calls core/svc-core:GET:/clientes, which is already being walked above (services that call each other): not expanded again");
    expect(r.steps[6]).toMatchObject({ via: "over HTTP: core/svc-core:GET:/clientes", repeats: "already walked: touches summarizes what it touched (itself and what it calls)" });
    expect(r.notices.join(" ")).toContain("a step labeled with this same brain is a call that came back to it");
  });

  it("the endpoint being asked about is not expanded again when another brain calls it back", async () => {
    const r = await flow("GET /clientes", "core");
    expect(r.steps.map((x) => line(x, "core"))).toEqual(["0 core listarClientes", "1 core avisar → calls api/svc-api:GET:/estado", "2 api estado → calls core/svc-core:GET:/clientes (aviso)"]);
    expect(r.steps[2]!.notice).toContain("already being walked above");
  });
});
