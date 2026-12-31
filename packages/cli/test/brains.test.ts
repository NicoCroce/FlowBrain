import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { interpretRegistry, RegistryError } from "@flowbrain/core";
import { createMulti, createServer } from "@flowbrain/mcp";
import { findRepos } from "../src/brains.js";
import type { Evidence } from "../src/evidence.js";
import { execute } from "../src/main.js";
import { quotes } from "../src/init.js";

/**
 * Three synthetic repos: a front end that calls `${API_URL}/pedidos`, and two back ends that serve that same path (the
 * active one and an old one). Each in its own brain.
 */
let dir: string, reg: string;
const w = async (path: string, lines: string[]) => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), lines.join("\n") + "\n");
};
const brain = (args: string[], cwd = dir) => execute([...args, "--root", reg], {}, cwd);
const back = (name: string, extra: string[] = []) => [
  w(`repos/${name}/package.json`, [`{ "name": "${name}", "dependencies": { "express": "4" } }`]),
  w(`repos/${name}/src/main.ts`, [
    'import { Router, type Request, type Response } from "express";',
    "export async function listarPedidos(req: Request, res: Response) { res.json([]); }",
    "export async function crearPedido(req: Request, res: Response) { res.status(201).end(); }",
    "export const router = Router();",
    'router.get("/pedidos", listarPedidos);',
    'router.post("/pedidos", crearPedido);',
    ...extra,
  ]),
];
const registry = (extra: string[] = []) =>
  writeFile(
    join(reg, "flowbrain.yaml"),
    [
      "version: 1",
      "brains:",
      "  - name: front",
      "    repos: [{ path: ../repos/shop-web }]",
      "  - name: back",
      "    repos: [{ path: ../repos/shop-api }]",
      "  - name: legado",
      "    curated: false",
      "    repos: [{ path: ../repos/shop-vieja }]",
      ...extra,
      "",
    ].join("\n"),
  );
const CONNECTED = ["communication:", "  - { between: [front, back], active: true }"];

async function mcp(cwd: string) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer(() => Promise.reject(new Error("sin cerebro")), createMulti(reg, { cwd })).connect(a);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(b);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name: name, arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
    return JSON.parse(r.content[0]!.text) as Record<string, unknown>;
  };
  return { client: client, call: call };
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-cerebros-"));
  reg = join(dir, "registro");
  await mkdir(reg, { recursive: true });
  await Promise.all([
    ...back("shop-api"),
    ...back("shop-vieja"),
    w("repos/shop-web/package.json", ['{ "name": "shop-web", "dependencies": { "react": "19" } }']),
    w("repos/shop-web/src/api.ts", [
      "const API_URL = import.meta.env.VITE_API_URL;",
      "export async function listarPedidos(): Promise<unknown> {",
      "  const res = await fetch(`${API_URL}/pedidos`);",
      "  return res.json();",
      "}",
      "export async function crearPedido(p: unknown): Promise<void> {",
      '  await fetch(`${API_URL}/pedidos`, { method: "POST", body: JSON.stringify(p) });',
      "}",
    ]),
    // A loose function that does not call the back end itself: it gets there through another loose function.
    w("repos/shop-web/src/tablero.ts", ['import { listarPedidos } from "./api";', "export async function cargarTablero(): Promise<unknown> {", "  return listarPedidos();", "}"]),
  ]);
}, 60_000);
afterAll(() => rm(dir, { recursive: true, force: true }));

describe("brain registry", () => {
  it("validates the file: brain cap, repeated names and references to brains that do not exist", () => {
    const withIt = (body: string) => interpretRegistry(`version: 1\nbrains:\n${body}`, "/tmp/x");
    const one = (n: string) => `  - { name: ${n}, repos: [] }\n`;
    expect(withIt(one("a") + one("b")).brains.map((c) => `${c.name} ${c.root} ${c.curated}`)).toEqual([`a ${resolve("/tmp/x", "a")} true`, `b ${resolve("/tmp/x", "b")} true`]);
    expect(() => withIt(["a", "b", "c", "d", "e", "f", "g", "h", "i"].map(one).join(""))).toThrow(/at most 8 brains/);
    expect(() => withIt(one("a") + one("a"))).toThrow(/duplicate brain: a/);
    expect(() => withIt(one("a") + "communication:\n  - { between: [a, z], active: true }\n")).toThrow(RegistryError);
    expect(() => withIt(one("a") + "connections:\n  - { from: a/svc-x, toward: z/svc-y }\n")).toThrow(/nonexistent brain: z/);
    const r = withIt(one("a") + one("b") + one("c") + "communication:\n  - { between: [b, a], active: true }\n  - { between: [a, c], active: false }\n");
    expect([r.connected("a", "b"), r.connected("b", "a"), r.connected("a", "c"), r.connected("b", "c")]).toEqual([true, true, false, false]);
    expect(r.neighbors("a").map((c) => c.name)).toEqual(["b"]);
  });

  it("propose explores the folder and leaves a draft with the repos, what was detected and the questions", async () => {
    const r = await brain(["brains", "propose", join(dir, "repos")]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("3 repos");
    const text = await readFile(join(reg, "flowbrain.yaml"), "utf8");
    expect(text).toContain('- path: "../repos/shop-web"');
    expect(text).toContain("How should these 3 repos be grouped into brains (up to 8)");
    expect(text).toContain("endpoints: 2");
    // What was proposed is a valid registry: one brain with everything.
    expect(interpretRegistry(text, reg).brains.map((c) => `${c.name} ${c.repos.length}`)).toEqual(["repos 3"]);
    // With a registry already written, it does not overwrite it.
    expect((await brain(["brains", "propose", join(dir, "repos")])).stdout).toContain("flowbrain.proposal.yaml");
  });

  it("apply creates and indexes each brain; commands pick the brain by name or by the repo you are in", async () => {
    await registry(CONNECTED);
    const r = await brain(["brains", "apply"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/^front: \d+ nodes/m);
    expect(r.stdout).toMatch(/^legado \(not curated\): \d+ nodes/m);
    expect((await brain(["brains"])).stdout).toContain("  talks to: back");
    const inBack = JSON.parse((await brain(["search", "/pedidos", "--brain", "back"])).stdout) as { nodes: Array<{ id: string }> };
    expect(inBack.nodes.map((n) => n.id)).toEqual(["svc-shop-api:GET:/pedidos", "svc-shop-api:POST:/pedidos"]);
    // Standing in the front end repo, without --brain: its own, where that path is not an endpoint.
    const inFront = JSON.parse((await brain(["search", "/pedidos"], join(dir, "repos/shop-web/src"))).stdout) as { nodes: Array<{ type: string }> };
    expect(inFront.nodes.filter((n) => n.type === "endpoint")).toEqual([]);
    // Outside any repo and with several brains, you have to choose.
    const withoutChoose = await brain(["search", "/pedidos"]);
    expect(withoutChoose.code).not.toBe(0);
    expect(withoutChoose.stdout + withoutChoose.stderr).toContain("pick one with --brain");
  }, 60_000);
});

describe("several brains through the MCP", () => {
  it("queries the current repo's brain, labels the response and warns about what is in the connected ones", async () => {
    const { client: client, call: call } = await mcp(join(dir, "repos/shop-web"));
    expect(client.getInstructions()).toContain("several brains");
    const r = await call("find_node", { text: "/pedidos" });
    expect(r["brain"]).toBe("front");
    expect((r["nodes"] as Array<{ type: string }>).filter((n) => n.type === "endpoint")).toEqual([]);
    // Hint: the back end is connected; the legacy one is not, so it does not appear.
    expect(r["otherBrains"]).toEqual([{ brain: "back", matches: 2, nodes: ["svc-shop-api:GET:/pedidos", "svc-shop-api:POST:/pedidos"] }]);
    // A hint costs little: under 40 tokens.
    expect(Math.ceil(JSON.stringify(r["otherBrains"]).length / 4)).toBeLessThan(40);
    // Without an exact match there is no hint.
    expect(await call("find_node", { text: "pedid" })).not.toHaveProperty("otherBrains");
    const legacy = await call("find_node", { text: "/pedidos", brain: "legado" });
    expect([legacy["brain"], legacy["unreviewed"], legacy["otherBrains"]]).toEqual(["legado", true, undefined]);
    expect((await call("find_node", { text: "x", brain: "nada" }))["error"]).toMatchObject({ code: "unknown_node" });
  });

  it("relations between brains: the front end's calls reach the back end's endpoints, only with communication active", async () => {
    const { call: call } = await mcp(join(dir, "repos/shop-web"));
    const c = (await call("connections")) as { connectedTo: string[]; connections: Array<Record<string, unknown>>; notices: string[] };
    expect(c.connectedTo).toEqual(["back"]);
    expect(c.connections.map((x) => `${x["from"]} → ${x["toward"]}: ${x["calls"]} llamadas, ${x["endpoints"]} endpoints, declarada ${x["declared"]}`)).toEqual(["front/svc-shop-web → back/svc-shop-api: 2 llamadas, 2 endpoints, declarada false"]);
    expect(c.notices).toEqual(["probable, not confirmed (calls detected without a declared connection): front/svc-shop-web → back/svc-shop-api (2); flowbrain evidence says what to check to confirm it", "communication disabled with: legado"]);
    // From the back end: the impact of its endpoint says who calls it from another brain.
    // The front end's call comes from no screen: it remains as an affected service, without features.
    const imp = (await call("impact", { piece: "GET /pedidos", brain: "back" })) as Record<string, unknown>;
    expect(imp["inOtherBrains"]).toEqual([{ hop: 1, brain: "front", features: [], screens: { total: 0, list: [] }, services: { total: 1, list: [{ svc: "svc-shop-web", endpoint: "svc-shop-api:GET:/pedidos", ev: "repo-shop-web:src/api.ts#L3", unconfirmed: true }] } }]);
    expect(imp).not.toHaveProperty("calledFromOtherBrains");

    // Drift crosses brains: what the front end calls the back end serves, so it is not drift; and the back end has someone calling it.
    type Drift = { callsWithoutEndpoint: unknown[]; handledInOtherBrains: Array<Record<string, unknown>>; connectedTo: string[]; indexedConsumers: Record<string, string[]>; endpointsWithoutDetectedCalls: unknown[]; notices: string[] };
    const df = (await call("drift")) as unknown as Drift;
    expect(df.callsWithoutEndpoint).toEqual([]);
    expect(df.handledInOtherBrains.map((x) => [x["brain"], x["calls"], x["endpoints"]])).toEqual([["back", 2, 2]]);
    const db = (await call("drift", { brain: "back" })) as unknown as Drift;
    expect(db.indexedConsumers).toEqual({ "svc-shop-api": ["front/svc-shop-web"] });
    expect(db.endpointsWithoutDetectedCalls).toEqual([]);
    expect(db.notices.join(" ")).not.toContain("has no indexed consumers");
    // From the console, the same.
    const cli = JSON.parse((await brain(["drift", "--brain", "front"])).stdout) as Drift;
    expect([cli.callsWithoutEndpoint.length, cli.connectedTo]).toEqual([0, ["back"]]);
    // Fidelity crosses with the viewer's rule: the calls the back end serves count as joined.
    type Fid = { score: number; gaps: string[]; brain: string };
    const fidApi = (await call("fidelity", { file: "src/api.ts" })) as unknown as Fid;
    expect([fidApi.score, fidApi.gaps, fidApi.brain]).toEqual([100, [], "front"]);

    // The console crosses just like the MCP: same answer, with the brain and what is in the others.
    const byConsole = async (args: string[]) => JSON.parse((await brain(args)).stdout) as Record<string, unknown>;
    const impCli = await byConsole(["impact", "GET /pedidos", "--brain", "back"]);
    expect([impCli["brain"], impCli["inOtherBrains"]]).toEqual(["back", imp["inOtherBrains"]]);
    const finds = await byConsole(["search", "/pedidos", "--brain", "front"]);
    expect([finds["brain"], finds["otherBrains"]]).toEqual(["front", [{ brain: "back", matches: 2, nodes: ["svc-shop-api:GET:/pedidos", "svc-shop-api:POST:/pedidos"] }]]);
    // The back end's endpoint says who calls it from another brain, also when asking for its walk.
    const flow = await byConsole(["flow", "GET /pedidos", "--brain", "back"]);
    expect((flow["calledFromOtherBrains"] as { total: number; calls: Array<Record<string, unknown>> }).calls[0]).toMatchObject({ endpoint: "svc-shop-api:GET:/pedidos", brain: "front", from: "svc-shop-web" });
    // And the walk crosses on its own (dec. 319): the front end function that calls says which back end endpoint it goes to, and the
    // steps of that endpoint in its brain follow, one level down and labeled. From the console and the MCP, the same.
    type StepX = { n: number; depth: number; symbol: string; touches?: string[]; brain?: string; via?: string; ev: string };
    const crosses = (await byConsole(["flow", "listarPedidos", "--brain", "front"])) as { steps: StepX[]; notices: string[] };
    // Nothing declares that connection: the step says it is only probable, and `evidence` lists it to be confirmed (dec. 382).
    expect((crosses.steps[0] as StepX & { notice?: string }).notice).toBe("back/svc-shop-api:GET:/pedidos is probable, not confirmed: no declared connection says this call goes there");
    expect((flow["calledFromOtherBrains"] as { calls: Array<Record<string, unknown>> }).calls[0]).toMatchObject({ unconfirmed: true });
    const { unconfirmed } = (await byConsole(["evidence", "--brain", "front"])) as { unconfirmed: Array<Record<string, unknown>> };
    expect(unconfirmed).toMatchObject([{ from: "front/svc-shop-web", toward: "back/svc-shop-api", calls: 2 }]);
    expect(crosses.steps.map((x) => [x.n, x.depth, x.brain ?? "front", x.symbol, x.touches ?? [], x.via ?? ""])).toEqual([
      [0, 0, "front", "listarPedidos", ["calls back/svc-shop-api:GET:/pedidos"], ""],
      [1, 1, "back", "listarPedidos", [], "over HTTP: back/svc-shop-api:GET:/pedidos"],
    ]);
    expect(crosses.steps[1]!.ev).toBe("repo-shop-api:src/main.ts#L2");
    expect(crosses.notices.join(" ")).toContain("steps with `brain` run in another brain");
    expect(((await call("walk", { from: "listarPedidos" })) as unknown as { steps: StepX[] }).steps).toEqual(crosses.steps);
    // The call to the back end is in a loose function reached from another one: it touches nothing of its brain, but
    // it crosses, so it shows and the walk continues in the back end (before, it was pruned for "touching nothing" and the crossing was lost).
    const loose = (await byConsole(["flow", "cargarTablero", "--brain", "front"])) as { steps: StepX[]; notices: string[] };
    expect(loose.steps.map((x) => [x.n, x.depth, x.brain ?? "front", x.symbol, x.touches ?? [], x.via ?? ""])).toEqual([
      [0, 0, "front", "cargarTablero", [], ""],
      [1, 1, "front", "listarPedidos", ["calls back/svc-shop-api:GET:/pedidos"], ""],
      [2, 2, "back", "listarPedidos", [], "over HTTP: back/svc-shop-api:GET:/pedidos"],
    ]);
    expect(loose.notices.join(" ")).toContain("steps with `brain` run in another brain");
    expect(((await call("walk", { from: "cargarTablero" })) as unknown as { steps: StepX[] }).steps).toEqual(loose.steps);
    // The legacy one was not reviewed: the console marks it too.
    expect((await byConsole(["search", "/pedidos", "--brain", "legado"]))["unreviewed"]).toBe(true);

    // Parity between brains: the old service in one brain and the new one in another. It does not depend on communication.
    type Parity = { old: string; new: string; brains: Record<string, string>; endpoints: { total: Record<string, number>; missing: string[] } };
    const pair = (await call("parity", { old: "legado/svc-shop-vieja", new: "back" })) as unknown as Parity;
    expect([pair.old, pair.new, pair.brains]).toEqual(["svc-shop-vieja", "svc-shop-api", { old: "legado", new: "back" }]);
    expect(pair.endpoints).toMatchObject({ total: { old: 2, new: 2, migrated: 2 }, missing: [] });
    expect((JSON.parse((await brain(["parity", "legado", "back/svc-shop-api"])).stdout) as Parity).endpoints.total).toEqual({ old: 2, new: 2, migrated: 2 });
    expect((await call("parity", { old: "legado/svc-no-existe", new: "back" }))["error"]).toMatchObject({ code: "unknown_node" });

    // Communication is turned off in the registry: without restarting or reindexing, hints and crossings disappear.
    await new Promise((r) => setTimeout(r, 20));
    await registry(["communication:", "  - { between: [front, back], active: false }"]);
    expect(await call("find_node", { text: "/pedidos" })).not.toHaveProperty("otherBrains");
    expect(await call("impact", { piece: "GET /pedidos", brain: "back" })).not.toHaveProperty("inOtherBrains");
    expect(((await call("walk", { from: "listarPedidos" })) as unknown as { steps: Array<{ symbol: string; touches?: string[] }> }).steps).toEqual([expect.objectContaining({ touches: [expect.stringMatching(/^calls GET .* \(leaves over HTTP: no indexed endpoint serves it\)$/)] })]);
    // And drift sees again the front end's two calls with nobody serving them, and says why.
    const off = (await call("drift")) as unknown as Drift;
    expect([off.callsWithoutEndpoint.length, off.connectedTo]).toEqual([2, []]);
    expect(off.notices.join(" ")).toContain("has no active communication with any other");
    // And fidelity, through MCP and console, counts them as missing, just like the viewer (before, the console gave 100).
    const fidOff = (await call("fidelity", { file: "src/api.ts" })) as unknown as Fid;
    expect(fidOff.score).toBeLessThan(100);
    expect(fidOff.gaps.join(" ")).toContain("2 HTTP calls not linked to any endpoint, in this brain or the connected ones (L3, L7)");
    const fidCli = JSON.parse((await brain(["fidelity", "src/api.ts", "--brain", "front"])).stdout) as Fid;
    expect([fidCli.score, fidCli.gaps]).toEqual([fidOff.score, fidOff.gaps]);
    expect((await brain(["fidelity", "--brain", "front", "--plan"])).stdout).toContain("src/api.ts");
    expect(await byConsole(["search", "/pedidos", "--brain", "front"])).not.toHaveProperty("otherBrains");
  });

  it("a connection declared with `by` decides which of two services with the same paths each call goes to", async () => {
    await new Promise((r) => setTimeout(r, 20));
    // Both back ends serve /pedidos. The front end declares that API_URL goes to the active one and LEGACY_URL to the old one.
    await registry([
      "communication:",
      "  - { between: [front, back], active: true }",
      "  - { between: [front, legado], active: true }",
      "connections:",
      "  - { from: front/svc-shop-web, toward: back/svc-shop-api, by: API_URL }",
      "  - { from: front/svc-shop-web, toward: legado/svc-shop-vieja, by: LEGACY_URL }",
    ]);
    const r = JSON.parse((await brain(["connections", "--brain", "front"])).stdout) as { connections: Array<Record<string, unknown>>; notices: string[] };
    expect(r.connections.map((x) => `${x["from"]} → ${x["toward"]}: ${x["calls"]} (declarada ${x["declared"]})`)).toEqual([
      "front/svc-shop-web → back/svc-shop-api: 2 (declarada true)",
      "front/svc-shop-web → legado/svc-shop-vieja: 0 (declarada true)",
    ]);
    expect(r.notices).toEqual(["declared connection with no calls backing it: front/svc-shop-web → legado/svc-shop-vieja"]);
  });
});

describe("hook with several brains", () => {
  const hook = async (cwd: string, prompt: string) => (await execute(["hook", "claude-code", "--root", reg], {}, dir, async () => JSON.stringify({ prompt, cwd }))).stdout;
  it("loads only the brain of the repo you are in; outside any known repo it injects nothing", async () => {
    expect(await hook(join(dir, "repos/shop-api"), "¿qué hace GET /pedidos?")).toContain("Current repo: repo-shop-api");
    expect(await hook(join(dir, "repos/shop-web"), "revisá el repo")).toContain("Current repo: repo-shop-web");
    expect(await hook(join(dir, "registro"), "¿qué hace GET /pedidos?")).toBe("");
  });

  it("in the folder that holds the repos it says which brains there are (dec. 392)", async () => {
    const text = (JSON.parse(await hook(join(dir, "repos"), "¿qué hace GET /pedidos?")) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext;
    expect(text).toContain("- front: shop-web\n- back: shop-api\n- legado: shop-vieja");
  });
});

describe("asking from a folder that holds several repos (dec. 392)", () => {
  type R = Record<string, any>;
  it("finds the piece wherever it is, and says where else there is one with that name", async () => {
    const { call, client } = await mcp(join(dir, "repos"));
    // Before, the first brain of the registry (front) answered that it did not exist.
    expect(await call("walk", { from: "GET /pedidos" })).toMatchObject({ brain: "back", alsoIn: ["legado"], searched: ["front", "back", "legado"] });
    expect(await call("traceability", { node: "GET /pedidos" })).toMatchObject({ brain: "back", alsoIn: ["legado"] });
    expect(await call("who_calls", { symbol: "listarPedidos", brain: "legado" })).toMatchObject({ brain: "legado", unreviewed: true });
    expect(client.getInstructions()).toContain("(front, back, legado)");
    const found = (await call("find_node", { text: "listarPedidos" })) as R;
    expect(found["symbols"].map((s: R) => s["brain"])).toEqual(["front", "back", "legado"]);
    expect(found).toMatchObject({ totalSymbols: 3, searched: ["front", "back", "legado"] });
  });

  it("inside a repo its brain rules, and what it does not have is looked up only in the connected ones", async () => {
    const before = await readFile(join(reg, "flowbrain.yaml"), "utf8");
    try {
      await registry(CONNECTED);
      const { call } = await mcp(join(dir, "repos/shop-web"));
      expect(await call("who_calls", { symbol: "listarPedidos" })).toMatchObject({ brain: "front" });
      const r = (await call("walk", { from: "GET /pedidos" })) as R;
      expect(r).toMatchObject({ brain: "back", searched: ["front", "back"] });
      expect(r["alsoIn"]).toBeUndefined();
    } finally {
      await writeFile(join(reg, "flowbrain.yaml"), before);
    }
  });

  it("a piece nobody has says where it was looked for; a question about no piece asks for the brain", async () => {
    const { call } = await mcp(join(dir, "repos"));
    expect(((await call("who_calls", { symbol: "noExiste" })) as R)["error"]).toMatchObject({ code: "unknown_node", message: expect.stringContaining("searched in the brains front, back, legado") });
    expect(((await call("who_calls", { symbol: "noExiste", brain: "back" })) as R)["error"].message).toContain("in brain back");
    for (const tool of ["drift", "connections", "unassigned"]) expect(((await call(tool)) as R)["error"]).toMatchObject({ code: "invalid_parameter", message: expect.stringContaining("(front, back, legado)") });
    expect(await call("drift", { brain: "back" })).toMatchObject({ brain: "back" });
    const nothing = (await call("find_node", { text: "zzqwx" })) as R;
    expect(nothing).toMatchObject({ total: 0, nodes: [], words: { unmatched: [{ word: "zzqwx" }] } });
  });
});

describe("register in Claude Code", () => {
  it("leaves the hooks pointing at the registry and prints the MCP line", async () => {
    const settings = join(dir, "settings.json");
    await writeFile(settings, '{ "hooks": { "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "otro-hook" }] }] } }\n');
    const r = await execute(["brains", "register", "--root", reg, "--settings", settings], { FLOWBRAIN_COMMAND: "flowbrain" }, dir);
    // The root goes through `quotes`: bare on POSIX temp paths, in double quotes on Windows.
    expect(r.stdout).toContain(`claude mcp add --scope user flowbrain -- flowbrain serve --sync --root ${quotes(reg)}`);
    const s = JSON.parse(await readFile(settings, "utf8")) as { hooks: Record<string, Array<{ hooks: Array<{ command: string }> }>> };
    expect(s.hooks["UserPromptSubmit"]!.flatMap((e) => e.hooks.map((h) => h.command))).toEqual(["otro-hook", `flowbrain hook claude-code --root ${quotes(reg)}`]);
    expect(s.hooks["SessionEnd"]!.flatMap((e) => e.hooks.map((h) => h.command))).toEqual([`flowbrain hook claude-code --root ${quotes(reg)}`]);
  });
});

describe("inside a project", () => {
  // Always with --settings and --bin: without that, install would touch the real installation of whoever runs the tests.
  const global = () => ["--settings", join(dir, "global/settings.json"), "--bin", join(dir, "global/bin")];
  const env = { FLOWBRAIN_COMMAND: "flowbrain" };

  it("install asks where the repos are and how to split them, creates .flowbrain and indexes; afterwards everything finds it by itself", async () => {
    const project = join(dir, "repos");
    const questions: string[] = [];
    const responder = async (q: string) => (questions.push(q), questions.length === 1 ? "" : "1");
    const r = await execute(["install", ...global()], { ...env, PATH: join(dir, "global/bin") }, project, undefined, responder);
    expect(questions[0]).toBe(`Which folder are the repositories in? (Enter: ${project}) `);
    expect(questions[1]).toContain("Found 3: shop-api, shop-vieja, shop-web.");
    expect(r.stdout).toContain(`registry created at ${join(project, ".flowbrain/flowbrain.yaml")}: 3 repos in 3 brains`);
    const yaml = await readFile(join(project, ".flowbrain/flowbrain.yaml"), "utf8");
    expect(yaml).toContain('  - name: shop-web\n    curated: true\n    repos:\n      - path: "../shop-web"');
    expect(yaml).toContain("communication:\n  - { between: [shop-api, shop-vieja], active: true }\n  - { between: [shop-api, shop-web], active: true }\n  - { between: [shop-vieja, shop-web], active: true }");
    expect(await readFile(join(project, ".flowbrain/.gitignore"), "utf8")).toBe("*/_build/\nflowbrain.html\n");
    // The machine part: command in the PATH, hooks without a fixed folder and the MCP line.
    // On Windows the command is a `.cmd` wrapper (wrapperScript); elsewhere an sh script.
    if (process.platform === "win32") expect(await readFile(join(dir, "global/bin/flowbrain.cmd"), "utf8")).toContain("flowbrain %*");
    else expect(await readFile(join(dir, "global/bin/flowbrain"), "utf8")).toContain('exec flowbrain "$@"');
    expect(JSON.parse(await readFile(join(dir, "global/settings.json"), "utf8")).hooks.UserPromptSubmit[0].hooks[0].command).toBe("flowbrain hook claude-code");
    expect(r.stdout).toContain("claude mcp add --scope user flowbrain -- flowbrain serve --sync\n");
    expect(r.stdout).not.toContain("is not in your PATH");
    // Without --root, standing inside a repo of the project.
    const b = JSON.parse((await execute(["search", "/pedidos", "--types", "endpoint"], {}, join(project, "shop-api/src"))).stdout) as { nodes: Array<{ id: string }> };
    expect(b.nodes.map((n) => n.id)).toContain("svc-shop-api:GET:/pedidos");
    // The hook carries no --root: it uses the session folder. Outside a project it says nothing and does not fail.
    const hook = (cwd: string) => execute(["hook", "claude-code"], {}, dir, async () => JSON.stringify({ hook_event_name: "UserPromptSubmit", prompt: "qué hace GET /pedidos en svc-shop-api", cwd }));
    expect((await hook(join(project, "shop-api"))).stdout).toContain("<flowbrain-context>");
    expect(await hook(dir)).toEqual({ code: 0, stdout: "", stderr: "" });
    // Every place an agent can be opened in has the rule of work: the project and each repo.
    for (const d of [project, join(project, "shop-api"), join(project, "shop-web")]) {
      expect(await readFile(join(d, "CLAUDE.md"), "utf8")).toContain(".flowbrain/_work/");
      expect(await readFile(join(d, "AGENTS.md"), "utf8")).toContain("has no rule stays pending");
    }
    // Running it again updates, without asking or overwriting the registry.
    expect((await execute(["install", ...global()], env, project, undefined, responder)).stdout).toContain("existing registry");
    expect(questions.length).toBe(2);
  }, 120_000);

  it("evidence gathers, per URL base, where it is defined and what it matches; a connection declared by the model resolves the disputed ones", async () => {
    const project = join(dir, "repos");
    await w("repos/shop-web/.env.example", ["VITE_API_URL=http://localhost:3000"]);
    await w("repos/shop-web/.env", ["VITE_API_URL=http://solo-en-el-env-real"]);
    const ev = async () => JSON.parse((await execute(["evidence"], {}, project)).stdout) as Evidence;
    const before = await ev();
    // Both APIs serve the same paths: method and path do not say which one the front end goes to, so it is not joined to either.
    expect(before.disputed).toEqual([{ base: "${env:VITE_API_URL}", from: "shop-web/svc-shop-web", between: ["shop-api", "shop-vieja"], calls: 2 }]);
    const base = before.bases[0]!;
    expect([base.from, base.base, base.calls, base.noTarget]).toEqual(["shop-web/svc-shop-web", "${env:VITE_API_URL}", 2, 0]);
    expect(base.matches).toEqual([{ target: "shop-api/svc-shop-api", calls: 2, onlyThere: 0 }, { target: "shop-vieja/svc-shop-vieja", calls: 2, onlyThere: 0 }]);
    // The definition comes from the example file; the real .env is not opened.
    expect(base.definitions).toEqual([{ file: "shop-web/.env.example#L1", name: "VITE_API_URL", text: "VITE_API_URL=http://localhost:3000" }]);
    // Before declaring anything, what must be asked: both APIs serve the same thing and the example value (the
    // port 3000) locates neither, so no target is suggested and the question offers both.
    const [cand] = before.candidates;
    expect(before.candidates.length).toBe(1);
    expect([cand!.from, cand!.base, cand!.calls, cand!.toward, cand!.firm, cand!.declared]).toEqual(["shop-web/svc-shop-web", "${env:VITE_API_URL}", 2, null, false, null]);
    expect(cand!.options).toEqual(["shop-api/svc-shop-api", "shop-vieja/svc-shop-vieja"]);
    expect(cand!.support).toContain("VITE_API_URL = http://localhost:3000 in shop-web/.env.example#L1");
    expect(cand!.missing.join(" | ")).toMatch(/whether the real value of VITE_API_URL is the one written in the project \(http:\/\/localhost:3000\).*\| which one serves these calls: shop-api\/svc-shop-api or shop-vieja\/svc-shop-vieja/);
    expect(cand!.question).toMatch(/^"VITE_API_URL" \(2 calls from shop-web\/svc-shop-web\) could go to shop-api\/svc-shop-api or shop-vieja\/svc-shop-vieja: which one\?/);
    // One of the two says it listens on that port: the value locates it and the candidate is firm (it can be declared without asking).
    await w("repos/shop-api/src/servidor.ts", ["export const PUERTO = process.env.PORT || 3000;"]);
    const [firm] = (await ev()).candidates;
    expect([firm!.toward, firm!.firm, firm!.missing]).toEqual(["shop-api/svc-shop-api", true, []]);
    expect(firm!.support).toContain("shop-api listens on port 3000: shop-api/src/servidor.ts#L1");
    expect(firm!.question).toBe('"VITE_API_URL" (2 calls from shop-web/svc-shop-web) looks like it goes to shop-api/svc-shop-api. Is that the relation you expect?');
    // If the caller also listens there, the port does not tell them apart: it stops being firm and says so.
    await w("repos/shop-web/vite.config.ts", ["export default { server: { port: 3000 } };"]);
    const [dubious] = (await ev()).candidates;
    expect([dubious!.toward, dubious!.firm]).toEqual(["shop-api/svc-shop-api", false]);
    expect(dubious!.missing).toEqual(["port 3000 is also where shop-web itself listens: the port alone does not tell them apart"]);
    await Promise.all([rm(join(project, "shop-api/src/servidor.ts")), rm(join(project, "shop-web/vite.config.ts"))]);
    // With a host instead of a port: the old back end names it because it forwards requests to the new one. Naming it does not say
    // that it is served there (a client also names it): no target is suggested, it is not firm and a question is asked.
    await w("repos/shop-web/.env.example", ["VITE_API_URL=https://api.shop.test"]);
    await w("repos/shop-vieja/src/reenvio.ts", ['export const API_NUEVA = "https://api.shop.test";']);
    const [named] = (await ev()).candidates;
    expect([named!.toward, named!.firm]).toEqual([null, false]);
    expect(named!.support).toContain("shop-vieja names api.shop.test: shop-vieja/src/reenvio.ts#L1");
    expect(named!.missing).toEqual([
      "whether api.shop.test is shop-vieja: it names that host, but so does a client of it, and nothing says it is served there",
      "which one serves these calls: shop-api/svc-shop-api or shop-vieja/svc-shop-vieja",
    ]);
    expect(named!.question).toMatch(/could go to shop-api\/svc-shop-api or shop-vieja\/svc-shop-vieja: which one\?/);
    // The new back end's proxy says it is served on that host: that does locate it, even if the old one still names it.
    await w("repos/shop-api/nginx.conf", ["server {", "  server_name api.shop.test;", "}"]);
    const [served] = (await ev()).candidates;
    expect([served!.toward, served!.firm, served!.missing]).toEqual(["shop-api/svc-shop-api", true, []]);
    expect(served!.support).toContain("shop-api is served at api.shop.test: shop-api/nginx.conf#L2");
    // If the caller is also served there (a proxy that splits by prefix), the host alone does not tell them apart.
    await w("repos/shop-web/nginx.conf", ["server_name api.shop.test;"]);
    const [sameHost] = (await ev()).candidates;
    expect([sameHost!.toward, sameHost!.firm]).toEqual(["shop-api/svc-shop-api", false]);
    expect(sameHost!.missing).toEqual(["api.shop.test is also where shop-web itself is served: the host alone does not tell them apart"]);
    await Promise.all([rm(join(project, "shop-vieja/src/reenvio.ts")), rm(join(project, "shop-api/nginx.conf")), rm(join(project, "shop-web/nginx.conf"))]);
    await w("repos/shop-web/.env.example", ["VITE_API_URL=http://localhost:3000"]);
    const conn = async () => JSON.parse((await execute(["connections", "--brain", "shop-web"], {}, project)).stdout) as { connections: Array<Record<string, unknown>>; notices: string[] };
    expect((await conn()).connections).toEqual([]);
    expect((await conn()).notices.join(" ")).toContain("2 calls match endpoints of more than one brain");
    // The model analyzes and writes down where that database goes, with its evidence.
    const file = join(project, ".flowbrain/flowbrain.yaml");
    await writeFile(file, (await readFile(file, "utf8")) + ["", "connections:", "  - from: shop-web/svc-shop-web", "    toward: shop-api/svc-shop-api", "    by: VITE_API_URL", "    origin: model", '    evidence: ["shop-web/.env.example#L1"]', '    note: "el puerto 3000 es el de shop-api"', ""].join("\n"));
    const after = await ev();
    expect(after.disputed).toEqual([]);
    expect(after.bases[0]!.declared).toEqual([{ toward: "shop-api/svc-shop-api", origin: "model", by: "VITE_API_URL" }]);
    expect((await conn()).connections.map((x) => [x["from"], x["toward"], x["calls"], x["declared"], x["origin"]])).toEqual([["shop-web/svc-shop-web", "shop-api/svc-shop-api", 2, true, "model"]]);
    // What a model declared remains a candidate: a person still has to confirm it. Once confirmed, it is not asked again.
    expect(after.candidates.map((c) => [c.toward, c.declared, c.firm])).toEqual([["shop-api/svc-shop-api", "shop-api/svc-shop-api", false]]);
    expect(after.candidates[0]!.question).toMatch(/^The registry says "VITE_API_URL" \(2 calls from shop-web\/svc-shop-web\) goes to shop-api\/svc-shop-api, decided by a model and not confirmed by a person\. Is that the relation you expect\?/);
    await writeFile(file, (await readFile(file, "utf8")).replace("origin: model", "origin: person"));
    expect((await ev()).candidates).toEqual([]);
    await writeFile(file, (await readFile(file, "utf8")).replace("origin: person", "origin: model"));
    // The instructions for the model: from the console and as a Claude Code command, which `install` leaves.
    const guide = (await execute(["evidence", "--guide"], {}, dir)).stdout;
    expect(guide).toContain("Never open real environment files");
    expect(guide).toContain("Ask the user about every candidate that is not `firm`");
    expect(await readFile(join(dir, "global/commands/flowbrain-index.md"), "utf8")).toBe(guide);
    const feats = (await execute(["feature", "--guide"], {}, dir)).stdout;
    expect(feats).toContain("Group loose screens");
    expect(await readFile(join(dir, "global/commands/flowbrain-features.md"), "utf8")).toBe(feats);
    const specs = (await execute(["specs", "--guide"], {}, dir)).stdout;
    expect(specs).toContain("One rule per specification");
    expect(await readFile(join(dir, "global/commands/flowbrain-specs.md"), "utf8")).toBe(specs);
    const tests = (await execute(["specs", "--guide-tests"], {}, dir)).stdout;
    expect(tests).toContain("Never modify the product code.");
    expect(await readFile(join(dir, "global/commands/flowbrain-tests.md"), "utf8")).toBe(tests);
  }, 120_000);

  it("install with nobody to ask: --repos picks the folder (a monorepo) and --single puts everything in one brain", async () => {
    const mono = join(dir, "mono");
    await mkdir(join(mono, ".git"), { recursive: true });
    for (const p of ["api", "web"]) await w(`mono/packages/${p}/package.json`, [`{ "name": "${p}" }`]);
    const r = await execute(["install", "--repos", "packages", "--single", ...global()], env, mono);
    expect(r.stdout).toContain("2 repos in one brain");
    const yaml = await readFile(join(mono, ".flowbrain/flowbrain.yaml"), "utf8");
    expect(yaml).toContain('  - name: mono\n    curated: true\n    repos:\n      - path: "../packages/api"\n      - path: "../packages/web"');
    // Without --single or --split and without a terminal: one brain per package.
    await rm(join(mono, ".flowbrain"), { recursive: true });
    await execute(["install", "--repos", "packages", ...global()], env, mono);
    expect(await readFile(join(mono, ".flowbrain/flowbrain.yaml"), "utf8")).toContain("  - { between: [api, web], active: true }");
  }, 120_000);

  it("a repo that holds other repos inside: those inside are indexed, not the whole folder as a single repo", async () => {
    const orq = join(dir, "orquestador");
    for (const d of [".git", "clones/uno/.git", "clones/dos/.git", "docs"]) await mkdir(join(orq, d), { recursive: true });
    expect(await findRepos(orq)).toEqual([join(orq, "clones/dos"), join(orq, "clones/uno")]);
    // Without repos inside, the repo is the folder itself.
    await mkdir(join(dir, "solo/.git"), { recursive: true });
    expect(await findRepos(join(dir, "solo"))).toEqual([join(dir, "solo")]);
  });
});


