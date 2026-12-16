import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readRegistry, type ChangeCase, type ChangeMap, type Registry } from "@flowbrain/core";
import { execute } from "../../src/main.js";
import { changeMap, type MapInput } from "../../src/changes/map.js";

/**
 * Two brains that call each other: a front end (two screens, one hook each, one api module) and a back end (controller →
 * service → repository → table). The two reads (`/pedidos` and `/resumen`) share the repository method that reads the table.
 */
let dir: string, reg: string, registry: Registry;
const w = async (path: string, lines: string[]) => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), lines.join("\n") + "\n");
};

const API = "repo-shop-api";
const WEB = "repo-shop-web";
const REPO = `${API}:src/repository/pedido.repository.ts`;
const SERVICE = `${API}:src/service/pedido.service.ts`;
const CONTROLLER = `${API}:src/controller/pedido.controller.ts`;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-map-"));
  reg = join(dir, "registro");
  await mkdir(reg, { recursive: true });
  await Promise.all([
    w("repos/shop-api/package.json", ['{ "name": "shop-api", "dependencies": { "express": "4", "pg": "8" } }']),
    w("repos/shop-api/src/db.ts", ['import { Pool } from "pg";', "export const pool = new Pool();"]),
    w("repos/shop-api/src/repository/pedido.repository.ts", [
      'import { pool } from "../db";',
      "export class PedidoRepository {",
      "  async insertar(p: { total: number }) {",
      '    await pool.query("INSERT INTO pedido (total) VALUES ($1)", [p.total]);',
      "  }",
      "  async todos() {",
      '    return pool.query("SELECT id, total FROM pedido");',
      "  }",
      "}",
      "export const repo = new PedidoRepository();",
    ]),
    w("repos/shop-api/src/service/pedido.service.ts", [
      'import { repo } from "../repository/pedido.repository";',
      "export class PedidoService {",
      "  async crear(p: { total: number }) {",
      "    await repo.insertar(p);",
      "  }",
      "  async listar() {",
      "    return repo.todos();",
      "  }",
      "  async resumen() {",
      "    return repo.todos();",
      "  }",
      "}",
      "export const service = new PedidoService();",
      "export const LIMIT = 50;",
    ]),
    w("repos/shop-api/src/controller/pedido.controller.ts", [
      'import { Router, type Request, type Response } from "express";',
      'import { service } from "../service/pedido.service";',
      "export async function listarPedidos(req: Request, res: Response) { res.json(await service.listar()); }",
      "export async function crearPedido(req: Request, res: Response) { await service.crear(req.body); res.status(201).end(); }",
      "export async function resumenPedidos(req: Request, res: Response) { res.json(await service.resumen()); }",
      "export const router = Router();",
      'router.get("/pedidos", listarPedidos);',
      'router.post("/pedidos", crearPedido);',
      'router.get("/pedidos/resumen", resumenPedidos);',
    ]),
    w("repos/shop-web/package.json", ['{ "name": "shop-web", "dependencies": { "react": "19", "react-router-dom": "7" } }']),
    w("repos/shop-web/src/api.ts", [
      "const API_URL = import.meta.env.VITE_API_URL;",
      "export async function listarPedidos(): Promise<unknown> {",
      "  const res = await fetch(`${API_URL}/pedidos`);",
      "  return res.json();",
      "}",
      "export async function resumenPedidos(): Promise<unknown> {",
      "  const res = await fetch(`${API_URL}/pedidos/resumen`);",
      "  return res.json();",
      "}",
    ]),
    w("repos/shop-web/src/hooks/usePedidos.ts", ['import { listarPedidos } from "../api";', "export function usePedidos() {", "  return listarPedidos();", "}"]),
    w("repos/shop-web/src/hooks/useResumen.ts", ['import { resumenPedidos } from "../api";', "export function useResumen() {", "  return resumenPedidos();", "}"]),
    w("repos/shop-web/src/screens/Pedidos.tsx", ['import { usePedidos } from "../hooks/usePedidos";', "export function Pedidos() {", "  usePedidos();", "  return <div>pedidos</div>;", "}"]),
    w("repos/shop-web/src/screens/Resumen.tsx", ['import { useResumen } from "../hooks/useResumen";', "export function Resumen() {", "  useResumen();", "  return <div>resumen</div>;", "}"]),
    w("repos/shop-web/src/App.tsx", [
      'import { Route, Routes } from "react-router-dom";',
      'import { Pedidos } from "./screens/Pedidos";',
      'import { Resumen } from "./screens/Resumen";',
      "export function App() {",
      "  return (",
      "    <Routes>",
      '      <Route path="/pedidos" element={<Pedidos />} />',
      '      <Route path="/resumen" element={<Resumen />} />',
      "    </Routes>",
      "  );",
      "}",
    ]),
    writeFile(join(reg, "flowbrain.yaml"), ["version: 1", "brains:", "  - name: front", "    repos: [{ path: ../repos/shop-web }]", "  - name: back", "    repos: [{ path: ../repos/shop-api }]", "communication:", "  - { between: [front, back], active: true }", ""].join("\n")),
  ]);
  const r = await execute(["brains", "apply", "--root", reg], {}, dir);
  expect(r.code).toBe(0);
  registry = await readRegistry(reg);
}, 120_000);
afterAll(() => rm(dir, { recursive: true, force: true }));

const sym = (file: string, symbol: string, path: string, lines: number[]) => [`${file}#${symbol}`, { path: path, lines: new Set(lines) }] as const;
const useCase = (id: string, files: string[]): ChangeCase => ({
  id: `back/feat-pedidos|${id}`,
  name: id,
  who: null,
  feature: { id: "back/feat-pedidos", name: "Orders" },
  how: "changed",
  rules: [{ id: `${id}-rule`, text: id, type: "business", how: "changed", files: files, code: [], tests: [], missing: true }],
  unaffected: 0,
  files: [],
  coverage: null,
});
const VER = useCase("ver", [`${CONTROLLER}#L3`]);
const RESUMEN = useCase("resumen", [`${CONTROLLER}#L5`]);
const CREAR = useCase("crear", [`${SERVICE}#L4`]);

type Own = MapInput["own"][number];
const base = ({ brain, repo, prefix, changed, changedPaths, ...extra }: Partial<MapInput> & Partial<Own> = {}): MapInput => ({
  registry: registry,
  own: [{
    brain: brain ?? "back",
    repo: repo ?? API,
    prefix: prefix ?? "",
    changed: changed ?? new Map([sym(REPO, "PedidoRepository.todos", "src/repository/pedido.repository.ts", [7])]),
    changedPaths: changedPaths ?? ["src/repository/pedido.repository.ts"],
  }],
  cases: [VER, RESUMEN, CREAR],
  coverage: {},
  related: [],
  ...extra,
});
const idOf = (m: ChangeMap, name: string, brain?: string) => {
  const hits = m.nodes.filter((n) => n.name === name && (!brain || n.brain === brain));
  expect(hits.length, `${name} in the map`).toBe(1);
  return hits[0]!;
};

describe("the map of a change", () => {
  it("draws the whole chain between brains from a changed repository method, with the brains in the direction of the calls", async () => {
    const m = await changeMap(base());
    expect(m.brains).toEqual(["front", "back"]);
    const names = (b: string) => m.nodes.filter((n) => n.brain === b).map((n) => `${n.type}:${n.name}`).sort();
    expect(names("front")).toEqual(["method:Pedidos", "method:Resumen", "method:listarPedidos", "method:resumenPedidos", "method:useResumen", "method:usePedidos", "screen:/pedidos", "screen:/resumen"].sort());
    expect(names("back")).toEqual(
      ["endpoint:GET /pedidos", "endpoint:GET /pedidos/resumen", "method:PedidoRepository.todos", "method:PedidoService.listar", "method:PedidoService.resumen", "method:listarPedidos", "method:resumenPedidos", "table:pedido"].sort(),
    );
    // The jump between brains is one edge that says it crosses; the rest do not.
    const name = (id: string) => m.nodes.find((n) => n.id === id)!.name;
    expect(m.edges.filter((e) => e.crosses).map((e) => `${name(e.from)} -> ${name(e.to)}`).sort()).toEqual(["listarPedidos -> GET /pedidos", "resumenPedidos -> GET /pedidos/resumen"]);
    expect(m.nodes.find((n) => n.type === "feat")).toBeUndefined();
    expect(m.notices).toEqual([]);
  });

  it("marks what the change touches, what the related pull request touches and the rest as affected", async () => {
    const m = await changeMap(base({ related: [{ brain: "front", repo: WEB, paths: ["src/api.ts"] }] }));
    expect(idOf(m, "PedidoRepository.todos").state).toBe("changed");
    expect(idOf(m, "PedidoService.listar").state).toBe("affected");
    expect(idOf(m, "pedido").state).toBe("affected");
    // The related repo's file holds both api functions; the rest of the front end does not change.
    expect(idOf(m, "listarPedidos", "front").state).toBe("related");
    expect(idOf(m, "resumenPedidos", "front").state).toBe("related");
    expect(idOf(m, "usePedidos").state).toBe("affected");
    // Only what lives in the change's file is `file`: the path, to open its code.
    expect(idOf(m, "PedidoRepository.todos").file).toBe("src/repository/pedido.repository.ts");
    expect(idOf(m, "PedidoService.listar").file).toBeNull();
    expect(idOf(m, "PedidoRepository.todos").ev).toBe(`${REPO}#L6`);
    expect(idOf(m, "PedidoRepository.todos").layer).toBe("data");
    expect(idOf(m, "usePedidos").front).toBe(true);
    expect(idOf(m, "PedidoService.listar").front).toBe(false);
  });

  it("an endpoint is changed when its line of definition changed or its handler did", async () => {
    const byHandler = await changeMap(base({ cases: [], changed: new Map([sym(CONTROLLER, "listarPedidos", "src/controller/pedido.controller.ts", [3])]), changedPaths: ["src/controller/pedido.controller.ts"] }));
    expect(idOf(byHandler, "GET /pedidos").state).toBe("changed");
    expect(byHandler.nodes.some((n) => n.name === "GET /pedidos/resumen")).toBe(false);
    const byLine = await changeMap(base({ cases: [], changed: new Map([sym(CONTROLLER, "router", "src/controller/pedido.controller.ts", [5])]), changedPaths: ["src/controller/pedido.controller.ts"] }));
    expect(idOf(byLine, "GET /pedidos/resumen").state).toBe("changed");
    expect(byLine.nodes.some((n) => n.name === "GET /pedidos")).toBe(false);
  });

  it("filters by use case: a case brings its own screen and not the other's, and the shared repository belongs to both", async () => {
    const m = await changeMap(base());
    const of = (name: string, brain?: string) => idOf(m, name, brain).cases;
    expect(of("/pedidos")).toEqual([VER.id]);
    expect(of("/resumen")).toEqual([RESUMEN.id]);
    expect(of("GET /pedidos")).toEqual([VER.id]);
    expect(of("PedidoService.resumen")).toEqual([RESUMEN.id]);
    expect(of("PedidoRepository.todos")).toEqual([RESUMEN.id, VER.id].sort());
    expect(of("pedido")).toEqual([RESUMEN.id, VER.id].sort());
    // Climbing and then descending would bring the other screen: it does not.
    expect(of("usePedidos")).not.toContain(RESUMEN.id);
    expect(of("useResumen")).not.toContain(VER.id);
    // An endpoint no feature has and nobody calls has no walk: its case says which rules were left with no path.
    expect(m.cases.find((c) => c.id === CREAR.id)).toEqual({ id: CREAR.id, paths: [], others: [], loose: ["crear-rule"] });
  });

  it("a piece in no use case carries an empty list, so the screen always shows it", async () => {
    const m = await changeMap(base({ cases: [VER] }));
    expect(idOf(m, "/pedidos").cases).toEqual([VER.id]);
    expect(idOf(m, "/resumen").cases).toEqual([]);
    expect(idOf(m, "PedidoService.resumen").cases).toEqual([]);
    expect(idOf(m, "PedidoRepository.todos").cases).toEqual([VER.id]);
  });

  it("a rule with no line takes every piece of its file that the map has", async () => {
    const wholeFile = useCase("todo-el-servicio", [SERVICE]);
    const m = await changeMap(base({ cases: [wholeFile] }));
    const inCase = m.nodes.filter((n) => n.cases.length).map((n) => n.name);
    expect(inCase).toContain("PedidoService.listar");
    expect(inCase).toContain("PedidoService.resumen");
    expect(inCase).toContain("/pedidos");
    expect(inCase).toContain("/resumen");
  });

  it("adds the coverage of the changed lines each piece holds", async () => {
    const m = await changeMap(base({ coverage: { "src/repository/pedido.repository.ts": { 7: "covered", 4: "uncovered", 5: "covered" } } }));
    // `todos` spans lines 6-8; `insertar`, 3-5.
    expect(idOf(m, "PedidoRepository.todos").coverage).toEqual({ covered: 1, total: 1 });
    expect(idOf(m, "PedidoService.listar").coverage).toBeNull();
    const none = await changeMap(base());
    expect(idOf(none, "PedidoRepository.todos").coverage).toBeNull();
  });

  it("says which changed symbols are no step of a path, by file", async () => {
    const m = await changeMap(
      base({
        changed: new Map([sym(REPO, "PedidoRepository.todos", "src/repository/pedido.repository.ts", [7]), sym(SERVICE, "LIMIT", "src/service/pedido.service.ts", [14]), sym(SERVICE, "service", "src/service/pedido.service.ts", [13])]),
        changedPaths: ["src/repository/pedido.repository.ts", "src/service/pedido.service.ts"],
      }),
    );
    expect(m.unplaced).toEqual([{ path: "src/service/pedido.service.ts", symbols: ["LIMIT", "service"] }]);
    expect(m.notices).toEqual([]);
    // The changed files without a chain of their own do not take away those that have one.
    expect(idOf(m, "PedidoRepository.todos").state).toBe("changed");
  });

  it("test files are not an origin", async () => {
    const m = await changeMap(base({ cases: [], changed: new Map([sym(REPO, "PedidoRepository.todos", "src/repository/pedido.repository.test.ts", [7])]), changedPaths: ["src/repository/pedido.repository.test.ts"] }));
    expect(m.nodes).toEqual([]);
    expect(m.notices.join(" ")).toContain("empty");
  });

  it("reads each case as paths: the way there, the entry and a branch per place it goes to", async () => {
    const m = await changeMap(base());
    const name = (id: string) => m.nodes.find((n) => n.id === id)!.name;
    const read = (id: string) => m.cases.find((c) => c.id === id)!.paths.map((p) => ({ from: p.from.map((w) => w.map((s) => name(s.id))), entry: p.entry.map((s) => name(s.id)), branches: p.branches.map((b) => [b.steps.map((s) => name(s.id)), b.data.map((d) => `${d.verbs} ${name(d.id)}`)]) }));
    expect(m.cases.map((c) => c.id)).toEqual([VER.id, RESUMEN.id, CREAR.id]);
    expect(read(VER.id)).toEqual([{
      from: [["/pedidos", "Pedidos", "usePedidos", "listarPedidos"]], entry: ["GET /pedidos", "listarPedidos"],
      branches: [[["PedidoService.listar", "PedidoRepository.todos"], ["reads_from pedido"]]],
    }]);
    // The step that holds the code of a rule says which one.
    const rules = m.cases[0]!.paths[0]!.entry.filter((s) => s.rules.length).map((s) => [name(s.id), s.rules]);
    expect(rules).toEqual([["listarPedidos", ["ver-rule"]]]);
  });

  it("what changes in no case has its own paths, last and with no id", async () => {
    const m = await changeMap(base({ cases: [CREAR] }));
    expect(m.cases.map((c) => c.id)).toEqual([CREAR.id, ""]);
    expect(m.cases[1]!.paths.map((p) => p.endpoint)).toHaveLength(2);
  });

  it("gives the same map every time, with nodes and edges in a fixed order", async () => {
    const a = await changeMap(base({ cases: [RESUMEN, VER, CREAR] }));
    const b = await changeMap(base({ cases: [CREAR, VER, RESUMEN] }));
    const sorted = (m: ChangeMap) => JSON.stringify({ ...m, cases: [...m.cases].sort((x, y) => (x.id < y.id ? -1 : 1)) });
    expect(sorted(a)).toBe(sorted(b));
    expect(a.cases.map((c) => c.id)).toEqual([RESUMEN.id, VER.id, CREAR.id]);
    const keys = a.edges.map((e) => `${e.from}\u0000${e.to}\u0000${e.verb}`);
    expect(keys).toEqual([...keys].sort());
  });

  it("a brain that is not in the registry or a registry with no index gives an empty map that says why", async () => {
    const m = await changeMap(base({ brain: "nowhere" }));
    expect(m.nodes).toEqual([]);
    expect(m.notices.join(" ")).toContain("nowhere");
  });
});
