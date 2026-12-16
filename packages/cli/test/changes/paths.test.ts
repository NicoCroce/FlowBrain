import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readRegistry, type ChangeCase, type ChangeMap, type Registry } from "@flowbrain/core";
import { execute } from "../../src/main.js";
import { changeMap, type MapInput } from "../../src/changes/map.js";

/**
 * What mixed the use cases of a real project: every service goes through one generic executor, the routes of all the screens
 * live in one file, and what a page draws reaches no data.
 */
let dir: string, registry: Registry;
const w = async (path: string, lines: string[]) => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), lines.join("\n") + "\n");
};
const API = "repo-api", WEB = "repo-web";

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-paths-"));
  const useCase = (name: string, sql: string) => [
    'import { pool } from "../db";', 'import type { UseCase } from "../execute";',
    `export class ${name} implements UseCase {`, "  async execute(input: unknown) {", `    return pool.query("${sql}", [input]);`, "  }", "}",
  ];
  await Promise.all([
    w("repos/api/package.json", ['{ "name": "api", "dependencies": { "express": "4", "pg": "8" } }']),
    w("repos/api/src/db.ts", ['import { Pool } from "pg";', "export const pool = new Pool();"]),
    w("repos/api/src/execute.ts", ["export interface UseCase { execute(input: unknown): Promise<unknown>; }", "export async function run({ useCase, input }: { useCase: UseCase; input: unknown }) {", "  return useCase.execute(input);", "}"]),
    w("repos/api/src/usecases/approve.ts", useCase("Approve", "UPDATE licenses SET ok = $1")),
    w("repos/api/src/usecases/tag.ts", useCase("Tag", "INSERT INTO tags (name) VALUES ($1)")),
    w("repos/api/src/server.ts", [
      'import { Router, type Request, type Response } from "express";', 'import { run } from "./execute";', 'import { Approve } from "./usecases/approve";', 'import { Tag } from "./usecases/tag";',
      "export async function approve(req: Request, res: Response) { res.json(await run({ useCase: new Approve(), input: req.body })); }",
      "export async function tag(req: Request, res: Response) { res.json(await run({ useCase: new Tag(), input: req.body })); }",
      "export const router = Router();", 'router.post("/licenses/approve", approve);', 'router.post("/tags", tag);',
    ]),
    w("repos/web/package.json", ['{ "name": "web", "dependencies": { "react": "19", "react-router-dom": "7" } }']),
    w("repos/web/src/api.ts", ["const API_URL = import.meta.env.VITE_API_URL;", ...["approve:/licenses/approve", "tag:/tags"].map((x) => `export async function ${x.split(":")[0]}() { return fetch(\`\${API_URL}${x.split(":")[1]}\`, { method: "POST" }); }`)]),
    w("repos/web/src/Badge.tsx", ["export function Badge() {", "  return <b>ok</b>;", "}"]),
    w("repos/web/src/Plain.tsx", ["export function Plain() {", "  return <i>ok</i>;", "}"]),
    w("repos/web/src/Licenses.tsx", ['import { approve } from "./api";', 'import { Badge } from "./Badge";', 'import { Plain } from "./Plain";', "export function Licenses({ big }: { big: boolean }) {", "  approve();", "  const Mark = big ? Badge : Plain;", "  return <Mark />;", "}"]),
    w("repos/web/src/Tags.tsx", ['import { tag } from "./api";', "export function Tags() {", "  tag();", "  return <p>tags</p>;", "}"]),
    w("repos/web/src/App.tsx", [
      'import { Route, Routes } from "react-router-dom";', 'import { Licenses } from "./Licenses";', 'import { Tags } from "./Tags";',
      "export function App() {", "  return (", "    <Routes>", "      <Route", '        path="/licenses"', "        element={<Licenses big />}", "      />", "      <Route", '        path="/tags"', "        element={<Tags />}", "      />", "    </Routes>", "  );", "}",
    ]),
    w("reg/flowbrain.yaml", ["version: 1", "brains:", "  - name: web", "    repos: [{ path: ../repos/web }]", "  - name: api", "    repos: [{ path: ../repos/api }]", "communication:", "  - { between: [web, api], active: true }"]),
  ]);
  const r = await execute(["brains", "apply", "--root", join(dir, "reg")], {}, dir);
  expect(r.code, JSON.stringify(r)).toBe(0);
  registry = await readRegistry(join(dir, "reg"));
}, 120_000);
afterAll(() => rm(dir, { recursive: true, force: true }));

const useCase = (id: string, files: string[]): ChangeCase => ({
  id: `api/feat-x|${id}`, name: id, who: null, feature: { id: "api/feat-x", name: "X" }, how: "changed", unaffected: 0, files: [], coverage: null,
  rules: [{ id: `${id}-rule`, text: id, type: "business", how: "changed", files, code: [], tests: [], missing: true }],
});
const map = (brain: "web" | "api", changed: Array<[path: string, symbol: string, lines: number[]]>, cases: ChangeCase[] = []) => {
  const repo = brain === "web" ? WEB : API;
  const own: MapInput["own"] = [{ brain, repo, prefix: "", changed: new Map(changed.map(([path, symbol, lines]) => [`${repo}:${path}#${symbol}`, { path, lines: new Set(lines) }])), changedPaths: [...new Set(changed.map((c) => c[0]))] }];
  return changeMap({ registry, own, cases, coverage: {}, related: [] });
};
const nameOf = (m: ChangeMap) => (id: string) => m.nodes.find((n) => n.id === id)!.name;

describe("the paths of a change", () => {
  it("a generic executor does not join a use case with what the others run", async () => {
    const m = await map("api", [["src/usecases/approve.ts", "Approve.execute", [5]]], [useCase("approve", [`${API}:src/usecases/approve.ts#L5`])]);
    const n = nameOf(m), p = m.cases[0]!.paths;
    expect(p).toHaveLength(1);
    expect([...p[0]!.entry, ...p[0]!.branches.flatMap((b) => b.steps)].map((s) => n(s.id))).toEqual(["POST /licenses/approve", "approve", "Approve.execute"]);
    expect(p[0]!.branches.flatMap((b) => b.data.map((d) => `${d.verbs} ${n(d.id)}`))).toEqual(["writes_to licenses"]);
    expect(p[0]!.from.map((x) => x.map((s) => n(s.id)))).toEqual([["/licenses", "Licenses", "approve"]]);
    expect(m.nodes.map((x) => x.name)).not.toContain("Tag.execute");
  });

  it("a new route does not mark as changed the screens that share its file", async () => {
    const m = await map("web", [["src/App.tsx", "App", [11, 12, 13, 14]]]);
    expect(m.nodes.filter((n) => n.type === "screen").map((n) => [n.name, n.state])).toEqual([["/tags", "changed"]]);
  });

  it("a component that only draws hangs from the page that draws it, also when a variable chooses it", async () => {
    const m = await map("web", [["src/Badge.tsx", "Badge", [2]]], [useCase("approve", [`web/${WEB}:src/Licenses.tsx#L5`])]);
    const n = nameOf(m);
    expect(m.cases[0]!.paths[0]!.from[0]!.map((s) => `${n(s.id)}${s.aside ? " (aside)" : ""}`)).toEqual(["/licenses", "Licenses", "Badge (aside)", "approve"]);
    expect(m.nodes.find((x) => x.name === "Badge")).toMatchObject({ state: "changed", file: "src/Badge.tsx", front: true });
    expect(m.unplaced).toEqual([]);
  });

  it("with no endpoint behind it, the path is of the screen alone", async () => {
    const m = await map("web", [["src/Badge.tsx", "Badge", [2]]], [useCase("badge", [`web/${WEB}:src/Badge.tsx#L2`])]);
    const n = nameOf(m);
    expect(m.cases[0]!.paths.map((p) => [p.endpoint, p.from[0]!.map((s) => n(s.id))])).toEqual([[null, ["/licenses", "Licenses", "Badge"]]]);
  });
});
