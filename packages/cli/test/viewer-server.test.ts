import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadContext, fidelity, readRegistry, toPosix } from "@flowbrain/core";
import { createAgent } from "../src/agent.js";
import { pathInside } from "../src/editing.js";
import { execute } from "../src/main.js";
import { createViewerServer, type ViewerServer } from "../src/viewer-server.js";

/**
 * A minimal back end with three known gaps in `src/notices.ts`: it belongs to no feature, it has an unresolved
 * call (L4) and an HTTP call without a path (L5). The viewer server fixes all three and measures again.
 */
let dir: string, reg: string, s: ViewerServer;
const R = "repo-shop-api", NOTICES = `${R}:src/notices.ts`;
const w = async (path: string, lines: string[]) => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), lines.join("\n") + "\n");
};

interface Response { status: number; body: string; json: Record<string, unknown> }
function httpRequest(method: string, path: string, options: { body?: unknown; headers?: Record<string, string>; token?: string | null } = {}): Promise<Response> {
  const port = (s.server.address() as { port: number }).port;
  const data = options.body === undefined ? null : typeof options.body === "string" ? options.body : JSON.stringify(options.body);
  const token = options.token === undefined ? s.token : options.token;
  return new Promise((ok, wrong) => {
    const req = request({ host: "127.0.0.1", port: port, method: method, path: path, headers: { host: `127.0.0.1:${port}`, ...(data !== null ? { "content-type": "application/json" } : {}), ...(token ? { "x-flowbrain-token": token } : {}), ...options.headers } }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => (body += c));
      res.on("end", () => {
        let json: Record<string, unknown> = {};
        try { json = JSON.parse(body) as Record<string, unknown>; } catch { /* html */ }
        ok({ status: res.statusCode ?? 0, body: body, json });
      });
    });
    req.on("error", wrong);
    req.end(data ?? undefined);
  });
}
const edit = (body: Record<string, unknown>) => httpRequest("POST", "/api/edit", { body: { brain: "shop", file: NOTICES, ...body } });
const measure = async () => fidelity(await loadContext(join(reg, "shop")), { file: "src/notices.ts" }) as unknown as { score: number; gaps: string[]; features: string[] };

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-visor-"));
  reg = join(dir, "registro");
  await mkdir(reg, { recursive: true });
  await w("repos/shop-api/package.json", ['{ "name": "shop-api", "dependencies": { "express": "4" } }']);
  await w("repos/shop-api/src/main.ts", [
    'import { Router, type Request, type Response } from "express";',
    'import { avisar } from "./avisos";',
    "export async function crearPedido(req: Request, res: Response) {",
    "  await avisar(req.body);",
    "  res.status(201).end();",
    "}",
    "export const router = Router();",
    'router.post("/orders", crearPedido);',
  ]);
  await w("repos/shop-api/src/notices.ts", [
    "const destinos: Record<string, string> = {};",
    "export async function avisar(pedido: { canal: string }) {",
    "  const servicio: any = pedido;",
    "  servicio.registrar(pedido);",
    '  await fetch(destinos[pedido.canal]!, { method: "POST" });',
    "}",
    "export function registrar(pedido: unknown) {",
    "  return pedido;",
    "}",
  ]);
  await writeFile(join(reg, "flowbrain.yaml"), ["version: 1", "brains:", "  - name: shop", "    repos: [{ path: ../repos/shop-api }]", ""].join("\n"));
  expect((await execute(["brains", "apply", "--root", reg], {}, dir)).code).toBe(0);
  await writeFile(join(reg, "shop/product/feat-pedidos.md"), ["---", "id: feat-pedidos", "type: feat", 'name: "Pedidos"', 'summary: "Alta de pedidos." # lo que ve el cliente', "code:", `  - ${R}:src/main.ts`, "---", "# Pedidos", ""].join("\n"));
  expect((await execute(["brains", "apply", "--root", reg], {}, dir)).code).toBe(0);
  // Without a real Claude Code: the agent is tested in agent.test.ts.
  s = createViewerServer(reg, { agent: createAgent(() => readRegistry(reg), { command: join(dir, "sin-claude") }) });
  await new Promise<void>((ok) => s.server.listen(0, "127.0.0.1", ok));
}, 60_000);
afterAll(async () => {
  await new Promise((ok) => s.server.close(ok));
  await rm(dir, { recursive: true, force: true });
});

describe("flowbrain viewer --serve", () => {
  it("serves the viewer with the edit token inside, and nothing from outside", async () => {
    const r = await httpRequest("GET", "/", { token: null });
    expect(r.status).toBe(200);
    expect(r.body).toMatch(new RegExp(`window\\.FLOWBRAIN_EDITING=\\{"token":"${s.token}","version":"[0-9a-f]+","indexed":"[^"]+","unapplied":\\[\\],"agent":\\{"unavailable":`));
    expect(r.body).not.toMatch(/<script[^>]+src=|<link[^>]+href="(?!data:)/);
    // The file on disk stays read-only: the token is never written.
    expect(await readFile(join(reg, "flowbrain.html"), "utf8")).not.toContain("FLOWBRAIN_EDITING=");
    // Where each repo is from the root of the project, never with this machine's path (dec. 411).
    expect(r.body).toContain(`"roots":{"${R}":"../repos/shop-api"}`);
  });

  it("answers the old Spanish routes as aliases of the English ones, and the agent status has its documented shape", async () => {
    const agent = await httpRequest("GET", "/api/agent");
    const old = await httpRequest("GET", "/api/agente");
    expect(agent.status).toBe(200);
    expect(old.status).toBe(200);
    expect(Object.keys(agent.json).sort()).toEqual(["folders", "jobs", "notes", "providers", "runs", "unavailable"]);
    expect(old.json).toEqual(agent.json);
    expect((await httpRequest("GET", "/api/drafts")).status).toBe(200);
    const oldDrafts = await httpRequest("GET", "/api/borradores");
    expect(oldDrafts.status).toBe(200);
    expect(Object.keys(oldDrafts.json)).toEqual(["drafts"]);
    expect((await httpRequest("GET", "/api/archivo?brain=shop&file=" + encodeURIComponent(NOTICES))).status).toBe(200);
    expect((await httpRequest("GET", "/api/agente", { token: null })).status).toBe(403);
  });

  it("does not serve another host, another origin or whoever lacks the token", async () => {
    const port = (s.server.address() as { port: number }).port;
    expect((await httpRequest("GET", "/", { headers: { host: "otro.example" } })).status).toBe(403);
    expect((await httpRequest("GET", "/", { headers: { host: `other.example:${port}` } })).status).toBe(403);
    expect((await edit({ type: "feature", feature: "feat-pedidos" }).then(() => httpRequest("POST", "/api/edit", { body: {}, headers: { origin: "http://otro.example" } }))).status).toBe(403);
    expect((await httpRequest("GET", `/api/file?brain=shop&file=${encodeURIComponent(NOTICES)}`, { token: null })).status).toBe(403);
    expect((await httpRequest("POST", "/api/edit", { body: {}, token: "x".repeat(64) })).status).toBe(403);
    expect((await httpRequest("POST", "/api/edit", { body: "no es json" })).status).toBe(400);
    expect((await httpRequest("GET", "/flowbrain.yaml")).status).toBe(404);
  });

  it("adding a file to a feature writes its page and recompiles: it stops being unassigned", async () => {
    // The request above already added it: the page ended up with the entry and its comment.
    const page = await readFile(join(reg, "shop/product/feat-pedidos.md"), "utf8");
    expect(page).toContain(`  - ${R}:src/main.ts\n  - ${NOTICES}\n---\n# Pedidos`);
    expect(page).toContain("# lo que ve el cliente");
    const m = await measure();
    expect(m.features).toEqual(["feat-pedidos"]);
    // Having a feature does not change the score: its two calls are still missing.
    expect(m.score).toBe(0);
    expect((await execute(["unassigned", "--root", join(reg, "shop")], {}, dir)).stdout).not.toContain("src/notices.ts");
    // Repeating it writes nothing.
    expect((await edit({ type: "feature", feature: "feat-pedidos" })).json).toMatchObject({ change: false, missingReindex: false });
  });

  it("says what can be corrected in a file", async () => {
    const r = await httpRequest("GET", `/api/file?brain=shop&file=${encodeURIComponent(NOTICES)}`);
    expect(r.json).toMatchObject({
      brain: "shop",
      inputs: [NOTICES, `${R}:src`],
      features: [{ id: "feat-pedidos", name: "Pedidos" }],
      owners: ["feat-pedidos"],
      http: [{ line: 5, method: "POST", from: "avisar" }],
      calls: [{ line: 4, from: "avisar", call: "servicio.registrar" }],
    });
    expect((await httpRequest("GET", "/api/file?brain=shop&file=repo-x:no/existe.ts")).status).toBe(404);
  });

  it("with content=1 returns the file's code, read from the indexed clone ('View code' of Unassigned)", async () => {
    const r = await httpRequest("GET", `/api/file?brain=shop&file=${encodeURIComponent(`${R}:src/main.ts`)}&content=1`);
    expect(r.json).toMatchObject({ brain: "shop", file: `${R}:src/main.ts`, repo: R, path: "src/main.ts" });
    expect((r.json["lines"] as string[])[0]).toBe('import { Router, type Request, type Response } from "express";');
    expect(r.json["lines"]).toHaveLength(8);
    expect(r.json["trimmed"]).toBeUndefined();
    // Only files of the index, and with the session token.
    expect((await httpRequest("GET", "/api/file?brain=shop&file=repo-x:no/existe.ts&content=1")).status).toBe(404);
    expect((await httpRequest("GET", `/api/file?brain=shop&file=${encodeURIComponent(`${R}:src/main.ts`)}&content=1`, { token: null })).status).toBe(403);
  });

  it("leaves gaps out of the analysis: they count neither as followed nor as missing, and can be brought back (dec. 409)", async () => {
    type M = { score: number; tasks: Array<{ kind: string; places: Array<{ symbol?: string; call?: string; node?: string }> }>; excluded?: Array<{ kind: string; why?: string }>; signals: Record<string, { ok: number; total: number }> };
    const of = async (file: string) => fidelity(await loadContext(join(reg, "shop")), { file }) as unknown as M, before = await of("src/notices.ts");
    const leave = (items: object[], more: object = {}) => edit({ type: "exclude", items, ...more });
    for (const bad of [{ items: [] }, { items: [{}] }, { items: [{ gap: "nothing" }] }, { items: [{ endpoint: "svc-x:GET:/no" }] }, { items: [{ gap: "no_path", endpoint: "x" }] }]) expect((await edit({ type: "exclude", ...bad })).status).toBe(400);
    const items = before.tasks.flatMap((t) => t.places.map((p) => ({ gap: t.kind, in: p.symbol, about: p.call ?? p.node })));
    expect(items.length).toBeGreaterThan(1);
    expect((await leave(items.slice(0, 1), { why: "not worth\nfollowing" })).json).toMatchObject({ change: true, written: "shop/excluded.yaml", missingReindex: false });
    const one = await of("src/notices.ts");
    expect(one.tasks.flatMap((t) => t.places)).toHaveLength(items.length - 1);
    expect(one.excluded).toEqual([expect.objectContaining({ kind: items[0]!.gap, why: "not worth following" })]);
    await leave(items.slice(1));
    // With everything left out nothing is missing, and it is not taken for a file with nothing to measure.
    expect(await of("src/notices.ts")).toMatchObject({ score: 100, tasks: [] });
    expect((await httpRequest("GET", "/")).body).toContain('"w":"not worth following"');
    // It holds on reindex.
    expect((await execute(["brains", "apply", "--root", reg], {}, dir)).code).toBe(0);
    expect((await of("src/notices.ts")).score).toBe(100);
    // An endpoint leaves with all its gaps.
    const main = await of("src/main.ts"), ep = main.tasks.flatMap((t) => t.places).find((p) => p.node?.startsWith("svc-"))!.node!, about = (m: M) => m.tasks.filter((t) => t.places.some((p) => p.node === ep)).length;
    expect(about(main)).toBeGreaterThan(0);
    expect((await edit({ type: "exclude", file: `${R}:src/main.ts`, items: [{ endpoint: ep }] })).status).toBe(200);
    expect(about(await of("src/main.ts"))).toBe(0);
    await edit({ type: "exclude", file: `${R}:src/main.ts`, items: [{ endpoint: ep }], undo: true });
    expect(await of("src/main.ts")).toEqual(main);
    expect((await leave(items, { undo: true })).json).toMatchObject({ change: true });
    expect((await leave(items, { undo: true })).json).toMatchObject({ change: false });
    expect((await of("src/notices.ts")).score).toBe(before.score);
  }, 60_000);

  it("declaring the calls writes calls.yaml; they enter the index on reindex and the file reaches 100", async () => {
    const http = await edit({ type: "http", line: 5, method: "post", path: "/avisos" });
    expect(http.json).toMatchObject({ written: "shop/calls.yaml", change: true, missingReindex: true, unapplied: ["shop"] });
    expect((await edit({ type: "call", line: 4, toward: `${NOTICES}#registrar` })).json).toMatchObject({ change: true });
    const calls = await readFile(join(reg, "shop/calls.yaml"), "utf8");
    expect(calls).toContain(`from: "${NOTICES}#avisar"`);
    expect(calls).toContain('path: "/avisos"');
    expect(calls).toContain(`toward: "${NOTICES}#registrar"`);
    // Saved, but not measured yet: the page says so on reload.
    expect((await httpRequest("GET", "/")).body).toContain('"unapplied":["shop"]');
    expect((await measure()).score).toBe(0);
    const ap = await httpRequest("POST", "/api/apply", { body: { brain: "shop" } });
    expect(ap.json).toMatchObject({ brain: "shop", errors: [], unapplied: [] });
    expect(await measure()).toMatchObject({ score: 100, gaps: [] });
  }, 60_000);

  it("rejects what it cannot check against the index", async () => {
    const wrong = async (body: Record<string, unknown>) => (await edit(body)).status;
    expect(await wrong({ type: "http", line: 8, method: "GET", path: "/x" })).toBe(400); // there is no HTTP call without a path there
    expect(await wrong({ type: "http", line: 5, method: "BORRAR", path: "/x" })).toBe(400);
    expect(await wrong({ type: "http", line: 5, method: "GET", path: "sin-barra" })).toBe(400);
    expect(await wrong({ type: "call", line: 4, toward: "repo-otro:src/x.ts#f" })).toBe(400);
    expect(await wrong({ type: "feature", feature: "feat-pedidos", entry: `${R}:src/otra-carpeta` })).toBe(400);
    expect(await wrong({ type: "feature", feature: "feat-no-existe" })).toBe(404);
    expect(await wrong({ type: "borrar-todo" })).toBe(400);
    expect((await httpRequest("POST", "/api/edit", { body: { brain: "no-existe", file: NOTICES, type: "http" } })).status).toBe(404);
  });

  it("confirms a specification: the status changes in the page and the brain is recompiled", async () => {
    const path = join(reg, "shop/product/feat-pedidos.md");
    const previous = await readFile(path, "utf8");
    await writeFile(path, previous.replace("\n---\n# Pedidos", "\nspecs:\n  - id: alta\n    text: Se puede dar de alta un pedido.\n    type: product\n    files: [" + R + ":src/main.ts]\n---\n# Pedidos"));
    expect((await execute(["brains", "apply", "--root", reg], {}, dir)).code).toBe(0);
    const status = async () => ((await execute(["specs", "pedidos", "--root", join(reg, "shop")], {}, dir)).stdout.match(/"status": "(\w+)"/) ?? [])[1];
    expect(await status()).toBe("proposed");
    const confirm = (body: Record<string, unknown>) => httpRequest("POST", "/api/edit", { body: { brain: "shop", type: "spec", feature: "feat-pedidos", id: "alta", status: "confirmed", ...body } });
    const r = await confirm({});
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ written: "shop/product/feat-pedidos.md", change: true, missingReindex: false });
    expect(await readFile(path, "utf8")).toContain("    type: product\n    files: [" + R + ":src/main.ts]\n    status: confirmed\n");
    expect(await status()).toBe("confirmed");
    expect((await confirm({})).json).toMatchObject({ change: false });
    expect((await confirm({ id: "no-existe" })).status).toBe(404);
    expect((await confirm({ status: "lista" })).status).toBe(400);
    expect((await confirm({ feature: "feat-no-existe" })).status).toBe(404);
    expect((await confirm({ status: "proposed" })).json).toMatchObject({ change: true });
    // Several in one write; with one that does not exist, none is written.
    expect((await confirm({ id: undefined, ids: ["alta", "no-existe"] })).status).toBe(404);
    expect(await status()).toBe("proposed");
    expect((await confirm({ id: undefined, ids: [] })).status).toBe(400);
    expect((await confirm({ id: undefined, ids: ["alta"] })).json).toMatchObject({ change: true });
    expect(await status()).toBe("confirmed");
  }, 60_000);

  it("marks a use case as wrong: writes the problem in the page, the agent sees it and an empty one removes it", async () => {
    const path = join(reg, "shop/product/feat-pedidos.md");
    const previous = await readFile(path, "utf8");
    if (!previous.includes("cases:")) await writeFile(path, previous.replace("\n---\n# Pedidos", "\ncases:\n  - id: dar-de-alta\n    name: Dar de alta un pedido\n    specs: [alta]\n---\n# Pedidos"));
    expect((await execute(["brains", "apply", "--root", reg], {}, dir)).code).toBe(0);
    const mark = (body: Record<string, unknown>) => httpRequest("POST", "/api/edit", { body: { brain: "shop", type: "case", feature: "feat-pedidos", id: "dar-de-alta", problem: "falta pedir el domicilio", ...body } });
    const r = await mark({});
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ written: "shop/product/feat-pedidos.md", change: true });
    expect(await readFile(path, "utf8")).toContain('    problem: "falta pedir el domicilio"\n');
    // What was approved of the case is no longer so: the agent is going to change it.
    expect(await readFile(path, "utf8")).not.toContain("status: confirmed");
    const specs = (await execute(["specs", "pedidos", "--problems", "--root", join(reg, "shop")], {}, dir)).stdout;
    expect(specs).toContain('"problem": "falta pedir el domicilio"');
    expect((await mark({ id: "no-existe" })).status).toBe(404);
    expect((await mark({ problem: 3 })).status).toBe(400);
    expect((await mark({ problem: null })).json).toMatchObject({ change: true });
    expect(await readFile(path, "utf8")).not.toContain("problema");
  }, 60_000);

  it("marks one rule as wrong: the agent sees it with its case, and it stops being approved", async () => {
    const path = join(reg, "shop/product/feat-pedidos.md"), page = () => readFile(path, "utf8");
    const say = (body: Record<string, unknown>) => httpRequest("POST", "/api/edit", { body: { brain: "shop", feature: "feat-pedidos", id: "alta", ...body } });
    await say({ type: "spec", status: "confirmed" });
    expect((await say({ type: "rule", problem: "también vale para los borradores" })).json).toMatchObject({ change: true });
    expect(await page()).toContain('    problem: "también vale para los borradores"\n');
    expect(await page()).not.toContain("status: confirmed");
    const specs = (await execute(["specs", "pedidos", "--problems", "--root", join(reg, "shop")], {}, dir)).stdout;
    expect(specs).toContain('"specsWithProblem": 1');
    expect(specs).toContain("dar-de-alta");
    expect((await say({ type: "rule", id: "no-existe", problem: "x" })).status).toBe(404);
    expect((await say({ type: "rule", problem: 3 })).status).toBe(400);
    expect((await say({ type: "rule", problem: null })).json).toMatchObject({ change: true });
    expect(await page()).not.toContain("problem:");
    // Several rules with one reason, in one write.
    expect((await say({ type: "manual", id: undefined, ids: ["alta"], reason: "se mira a mano" })).json).toMatchObject({ change: true });
    expect((await say({ type: "manual", id: undefined, ids: ["alta", "no-existe"], reason: "otra" })).status).toBe(404);
    expect(await page()).toContain('manual: "se mira a mano"');
    expect((await say({ type: "manual", id: undefined, ids: ["alta"], reason: null })).json).toMatchObject({ change: true });
  }, 60_000);

  it("'Needs no test' stores the reason in the specification and it stops counting as untested", async () => {
    const path = join(reg, "shop/product/feat-pedidos.md");
    const put = (reason: unknown) => httpRequest("POST", "/api/edit", { body: { brain: "shop", type: "manual", feature: "feat-pedidos", id: "alta", reason: reason } });
    const r = await put("se prueba a mano");
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ change: true });
    expect(await readFile(path, "utf8")).toContain('    manual: "se prueba a mano"\n');
    const specs = (await execute(["specs", "pedidos", "--root", join(reg, "shop")], {}, dir)).stdout;
    expect(specs).toContain('"manual": "se prueba a mano"');
    expect((await put(3)).status).toBe(400);
    expect((await put(null)).json).toMatchObject({ change: true });
    expect(await readFile(path, "utf8")).not.toContain("manual:");
  }, 60_000);

  it("'Not product': writes not-product.yaml, recompiles (the viewer and unassigned count it) and can be undone", async () => {
    const path = join(reg, "shop/not-product.yaml");
    const mark = (body: Record<string, unknown>) => httpRequest("POST", "/api/edit", { body: { brain: "shop", type: "not_product", file: NOTICES, ...body } });
    // Only the file or a folder that contains it, with a known reason.
    expect((await mark({ entry: `${R}:otra`, reason: "script" })).status).toBe(400);
    expect((await mark({ entry: `${R}:src`, reason: "porque sí" })).status).toBe(400);
    expect((await mark({ entry: `${R}:src`, reason: 3 })).status).toBe(400);
    expect((await mark({ file: `${R}:no-existe.ts`, entry: `${R}:no-existe.ts`, reason: "other" })).status).toBe(404);
    const r = await mark({ entry: `${R}:src`, reason: "config" });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ change: true, written: "shop/not-product.yaml", missingReindex: false });
    expect(await readFile(path, "utf8")).toContain(`  - entry: "${R}:src"\n    reason: config\n    origin: person\n`);
    // The disk context and the recompiled viewer carry the mark (src/ already has an owner: it covers no unassigned file).
    const q = JSON.parse((await execute(["unassigned", "--root", join(reg, "shop")], {}, dir)).stdout) as { ignored: number; notProduct: unknown[] };
    expect(q.notProduct).toEqual([{ entry: `${R}:src`, reason: "config", files: 0 }]);
    expect(q.ignored).toBe(0);
    expect(await readFile(join(reg, "shop/_build/viewer.html"), "utf8")).toContain(`"notProduct":[{"e":"${R}:src","m":"config","n":0}]`);
    expect((await mark({ entry: `${R}:src`, reason: "config" })).json).toMatchObject({ change: false });
    // Undo: with a null reason, without a file.
    const d = await httpRequest("POST", "/api/edit", { body: { brain: "shop", type: "not_product", entry: `${R}:src`, reason: null } });
    expect(d.json).toMatchObject({ change: true });
    expect(await readFile(path, "utf8")).not.toContain("entry:");
    expect(await readFile(join(reg, "shop/_build/viewer.html"), "utf8")).toContain('"notProduct":[]');
  }, 60_000);

  it("assigns shared code to a library: writes the code of its lib page", async () => {
    const { compileDirWithViewer } = await import("@flowbrain/viewer");
    const path = join(reg, "shop/technology/lib-comun.md");
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, ["---", "id: lib-comun", "type: lib", 'name: "Común"', 'summary: "Código que usan varias funcionalidades."', "---", "# Común", ""].join("\n"));
    await compileDirWithViewer(join(reg, "shop"));
    const r = await httpRequest("POST", "/api/edit", { body: { brain: "shop", type: "feature", file: NOTICES, feature: "lib-comun" } });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ change: true, written: "shop/technology/lib-comun.md" });
    expect(await readFile(path, "utf8")).toContain(`code:\n  - ${NOTICES}\n---`);
    // Another page type does not: only features and libraries declare code.
    expect((await httpRequest("POST", "/api/edit", { body: { brain: "shop", type: "feature", file: NOTICES, feature: R } })).status).toBe(404);
  }, 60_000);

  it("never writes outside the brain folder", async () => {
    const base = join(reg, "shop");
    await expect(pathInside(base, "../flowbrain.yaml")).rejects.toThrow(/leaves the brain folder/);
    await expect(pathInside(base, "/etc/hosts")).rejects.toThrow(/leaves the brain folder/);
    // A brain folder that is actually a link pointing outside does not pass either.
    await symlink(dir, join(base, "afuera"));
    await expect(pathInside(base, "afuera/nota.md")).rejects.toThrow(/leaves the brain folder/);
    // A native path (with `\` on Windows): the file it writes.
    expect(toPosix(await pathInside(base, "calls.yaml"))).toMatch(/shop\/calls\.yaml$/);
  });

  it("an HTTP call is said to go outside the project, and taken back (dec. 374)", async () => {
    await w("repos/shop-api/src/pay.ts", ['export async function pay() {', '  await fetch(`${process.env.PAY_URL}/pay`, { method: "POST" });', "}"]);
    expect((await execute(["brains", "apply", "--root", reg], {}, dir)).code).toBe(0);
    const file = `${R}:src/pay.ts`, yaml = () => readFile(join(reg, "flowbrain.yaml"), "utf8"), before = await yaml();
    const r = await edit({ type: "external", file, line: 2, what: "the payment provider" });
    expect([r.status, r.json["error"], r.json["calls"]]).toEqual([200, undefined, 1]);
    expect(await yaml()).toContain("the payment provider");
    expect((await readRegistry(reg)).external).toMatchObject([{ of: { brain: "shop" }, note: "the payment provider", origin: "person" }]);
    const m = JSON.parse((await execute(["fidelity", "src/pay.ts", "--root", reg, "--json"], {}, dir)).stdout) as { external: unknown[]; tasks: unknown[] };
    expect(m.external).toMatchObject([{ line: 2, what: "the payment provider" }]);
    expect(m.tasks).toEqual([]);
    expect((await edit({ type: "external", file, line: 1, what: null })).status).toBe(400);
    expect((await edit({ type: "external", file, line: 2, what: null, undo: true })).status).toBe(200);
    expect(await yaml()).toBe(before);
  });

  it("a call is said to be a library's: it stops being a gap on reindex, and is taken back (dec. 376)", async () => {
    await w("repos/shop-api/src/cookie.ts", ["export interface Res { cookie(name: string): unknown }", "export function setCookie(res: Res) {", '  res.cookie("a");', '  res.cookie("b");', "}"]);
    const apply = async () => expect((await execute(["brains", "apply", "--root", reg], {}, dir)).code).toBe(0);
    const measured = async () => JSON.parse((await execute(["fidelity", "src/cookie.ts", "--root", reg, "--json"], {}, dir)).stdout) as { score: number; library?: unknown[]; tasks: Array<{ signal: string; places: unknown[] }> };
    await apply();
    expect((await measured()).tasks).toMatchObject([{ signal: "calls", places: [{ call: "res.cookie" }, { call: "res.cookie" }] }]);
    const file = `${R}:src/cookie.ts`, calls = join(reg, "shop", "calls.yaml"), before = await readFile(calls, "utf8").catch(() => null);
    const body = { type: "library", file, line: 3, call: "res.cookie", library: "express" };
    expect((await edit({ ...body, line: 1 })).status).toBe(400);
    expect((await edit(body)).json).toMatchObject({ change: true, missingReindex: true });
    expect((await edit(body)).json).toMatchObject({ change: false });
    await apply();
    // Both of the same method, with one declaration.
    expect(await measured()).toMatchObject({ score: 100, tasks: [], library: [{ line: 3, symbol: "setCookie", call: "res.cookie", library: "express" }, { line: 4 }] });
    expect((await edit({ ...body, library: null, undo: true })).json).toMatchObject({ change: true });
    if (before !== null) expect(await readFile(calls, "utf8")).toBe(before);
    await apply();
    expect((await measured()).tasks).toHaveLength(1);
  });

  it("says whether the brains changed since the page was built, whoever changed them (dec. 377)", async () => {
    const version = async () => (JSON.parse((await httpRequest("GET", "/api/version")).body) as { version: string }).version;
    const served = /"version":"([0-9a-f]+)"/.exec((await httpRequest("GET", "/")).body)![1];
    expect(await version()).toBe(served);
    const file = join(reg, "shop", "written-by-an-llm.md");
    await writeFile(file, "x\n");
    expect(await version()).not.toBe(served);
    await rm(file);
    expect(await version()).toBe(served);
  });

  it("leaves as it is an import that breaks a rule, with the reason, and CI respects it (dec. 405)", async () => {
    await w("repos/shop-api/src/domain/price.ts", ['import { rate } from "../store/rate";', "export const price = () => rate;"]);
    await w("repos/shop-api/src/store/rate.ts", ["export const rate = 1;"]);
    const own = join(reg, "shop/repos", R, "architecture.yaml"), brain = join(reg, "shop/architecture.yaml");
    await mkdir(dirname(own), { recursive: true });
    await writeFile(own, "rules:\n  - { from: 'src/domain/**', not: 'src/store/**' }\n");
    expect((await execute(["brains", "apply", "--root", reg], {}, dir)).code).toBe(0);
    const check = () => execute(["architecture", "--check", "--root", join(reg, "shop")], {}, dir);
    expect((await check()).code).toBe(1);
    const rule = "src/domain/** must not depend on src/store/**", pair = `${R}:src/domain/price.ts -> ${R}:src/store/rate.ts`;
    const decide = (body: Record<string, unknown>) => httpRequest("POST", "/api/edit", { body: { type: "architecture", brain: "shop", imports: [pair], rule, ...body } });
    // Without a reason, of another rule, of something the index does not see, or without saying what: nothing is written.
    for (const bad of [{ why: "  " }, { why: 3 }, { why: "x", rule: "other" }, { why: "x", rule: undefined }, { why: "x", imports: [`${R}:a.ts -> ${R}:b.ts`] }, { why: "x", imports: [] }, { why: "x", imports: undefined, rule: undefined, cycle: [`${R}:src/main.ts`] }]) expect((await decide(bad)).status).toBe(400);
    await expect(readFile(brain, "utf8")).rejects.toThrow();
    expect((await decide({ why: "the store\nmoves in March" })).json).toMatchObject({ change: true, written: "shop/architecture.yaml", missingReindex: false });
    expect(await readFile(brain, "utf8")).toContain("why: the store moves in March");
    const ok = await check();
    expect([ok.code, ok.stdout]).toEqual([0, expect.stringMatching(/violations: 0.*accepted by the project: 1/)]);
    // The page that is served next already has it.
    expect((await httpRequest("GET", "/")).body).toContain('"y":"the store moves in March"');
    // Written by hand in the repo's file, it can be taken back too.
    await writeFile(own, (await readFile(own, "utf8")) + `accepted:\n  - { imports: ["${pair}"], rule: "${rule}", why: by hand }\n`);
    expect((await decide({ why: null })).json).toMatchObject({ change: true });
    expect(await readFile(own, "utf8")).not.toContain("by hand");
    expect((await decide({ why: null })).json).toMatchObject({ change: false });
    expect((await check()).code).toBe(1);

    // What is proposed: made a rule or not, and the words the agent proposed (dec. 406).
    await rm(own);
    for (let i = 0; i < 10; i++) await w(`repos/shop-api/src/services/s${i}.service.ts`, [`import { price } from "../domain/price";`, `export const s${i} = () => price;`]);
    for (const x of ["tax", "cost", "price"]) await w(`repos/shop-api/src/domain/${x}.ts`, [`export const ${x} = 1;`]);
    expect((await execute(["brains", "apply", "--root", reg], {}, dir)).code).toBe(0);
    const proposed = async () => (JSON.parse((await execute(["architecture", "--root", join(reg, "shop")], {}, dir)).stdout) as { proposed: Array<{ says: string }> }).proposed.map((x) => x.says);
    const define = (body: Record<string, unknown>) => httpRequest("POST", "/api/edit", { body: { type: "define", brain: "shop", ...body } }), layered = "domain must not depend on logic";
    expect(await proposed()).toContain(layered);
    for (const bad of [{ decision: "yes" }, { rule: "data must not depend on domain", decision: "yes" }, { rule: layered, decision: "maybe" }, { concept: "Nope", decision: "yes" }]) expect((await define(bad)).status).toBe(400);
    expect((await define({ rule: layered, decision: "no" })).json).toMatchObject({ change: true, written: "shop/architecture.yaml" });
    expect(await proposed()).not.toContain(layered);
    expect((await define({ rule: layered, decision: "undo" })).json).toMatchObject({ change: true });
    expect((await define({ rule: layered, decision: "yes", why: "on purpose" })).json).toMatchObject({ change: true });
    expect(await readFile(brain, "utf8")).toContain("why: on purpose");
    expect(await proposed()).not.toContain(layered);
    expect((await check()).code).toBe(0);
    // The baseline: from then on, only what is new fails (dec. 408).
    const base = (body: Record<string, unknown> = {}) => httpRequest("POST", "/api/edit", { body: { type: "baseline", brain: "shop", ...body } }), cli = (...a: string[]) => execute([...a, "--root", join(reg, "shop")], {}, dir);
    const back = (n: number) => w("repos/shop-api/src/domain/price.ts", [...["s0", "s1"].slice(0, n).map((x) => `import { ${x} } from "../services/${x}.service";`), `export const price = () => [${["s0", "s1"].slice(0, n).join(", ")}];`]);
    const reindex = async () => expect((await execute(["brains", "apply", "--root", reg], {}, dir)).code).toBe(0);
    await back(1);
    await reindex();
    expect((await check()).code).toBe(1);
    expect((await base()).json).toMatchObject({ change: true, written: "shop/architecture-baseline.json" });
    expect((await base()).json).toMatchObject({ change: false });
    expect(await check()).toMatchObject({ code: 0, stdout: expect.stringContaining("new since the baseline") });
    expect((await cli("architecture", "--check", "--all")).code).toBe(1);
    await back(2);
    await reindex();
    const worse = await check();
    expect(worse.code).toBe(1);
    expect(worse.stdout).toContain("services/s1.service.ts");
    expect(worse.stdout.split("cycle of")[0]).not.toMatch(/price\.ts#L1 → [^\n]*s0/);
    expect((await cli("next")).stdout).toMatch(/^Next: \d+ new problems? since the baseline/);
    expect((await cli("next", "--json")).stdout).toContain('"ask": "worse"');
    expect((await cli("architecture", "--baseline")).stdout).toContain("new since then did not go in");
    expect((await check()).code).toBe(1);
    expect((await cli("architecture", "--baseline", "--all")).code).toBe(0);
    expect((await check()).code).toBe(0);
    await back(0);
    await reindex();
    expect((await cli("architecture")).stdout).toContain("so it cannot come back");
    expect((await cli("architecture", "--baseline")).code).toBe(0);
    await back(1);
    await reindex();
    expect((await check()).code).toBe(1); // What was solved cannot come back.
    await back(0);
    await reindex();

    // What a stable project asks (dec. 407).
    const stable = (body: Record<string, unknown>) => httpRequest("POST", "/api/edit", { body: { type: "stable", brain: "shop", ...body } });
    for (const bad of [{ ask: "nothing", asked: true }, { ask: "toString", asked: true }, { ask: "index" }]) expect((await stable(bad)).status).toBe(400);
    expect((await stable({ ask: "index", asked: false })).json).toMatchObject({ change: true, written: "shop/architecture.yaml" });
    expect((await stable({ ask: "index", asked: false })).json).toMatchObject({ change: false });
    expect((await httpRequest("GET", "/")).body).toContain('"index":false');
    await writeFile(own, "concepts:\n  - { name: Precio, means: what it costs, also: [price], status: proposed }\n");
    expect((await define({ concept: "Precio", decision: "yes" })).json).toMatchObject({ change: true });
    expect((await execute(["search", "price", "--root", join(reg, "shop")], {}, dir)).stdout).toContain("what it costs");
  }, 60_000);
});
