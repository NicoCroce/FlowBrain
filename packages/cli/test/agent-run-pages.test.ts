import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readRegistry } from "@flowbrain/core";
import { createAgent, pagesBatchRequest, requestPermissions, pageBatches, MAX_PAGES_BATCH, type PageItem } from "../src/agent.js";
import { execute } from "../src/main.js";
import { absoluteRule, claudeCode } from "../src/providers.js";
import { createViewerServer, type ViewerServer } from "../src/viewer-server.js";

/**
 * Batch Specifications requests (dec. 230): group, write and fix. Batches go one after another, with everything of the
 * same feature together (across all its brains); when each one finishes the server compiles and looks in the pages at
 * what got resolved. A fake agent "fixes" every page the request names: it uncomments the lines
 * `# <type>: ` and deletes those ending in ` # <type>-borra`, except the features called "deja".
 */
let dir: string, reg: string, s: ViewerServer;
const w = async (path: string, text: string) => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), text);
};
function httpRequest(method: string, path: string, body?: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  const port = (s.server.address() as { port: number }).port;
  const data = body === undefined ? null : JSON.stringify(body);
  return new Promise((ok, wrong) => {
    const req = request({ host: "127.0.0.1", port: port, method: method, path: path, headers: { host: `127.0.0.1:${port}`, "x-flowbrain-token": s.token, ...(data ? { "content-type": "application/json" } : {}) } }, (res) => {
      let t = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => (t += c));
      res.on("end", () => {
        let json: Record<string, unknown> = {};
        try { json = JSON.parse(t) as Record<string, unknown>; } catch { /* html */ }
        ok({ status: res.statusCode ?? 0, json });
      });
    });
    req.on("error", wrong);
    req.end(data ?? undefined);
  });
}
type Tr = Record<string, any>;
async function waitBatch(id: string): Promise<{ run: Tr; jobs: Tr[] }> {
  for (let i = 0; i < 600; i++) {
    const e = (await httpRequest("GET", "/api/agent")).json as { jobs: Tr[]; runs: Tr[] };
    const batch = e.runs.find((l) => l["id"] === id);
    if (batch?.["status"] === "finished") return { run: batch, jobs: e.jobs.filter((t) => t["run"] === id) };
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("el lote no terminó");
}
const rule = (id: string, extra: string[] = [], repo = "repo-api") => [`  - id: ${id}`, `    text: "La regla ${id}."`, "    type: business", `    files: [${repo}:src/main.ts]`, "    tests: []", "    status: proposed", ...extra];
const page = (id: string, name: string, lines: string[], repo = "repo-api") => ["---", `id: ${id}`, "type: feat", `name: "${name}"`, `summary: "${name}."`, "code:", `  - ${repo}:src/main.ts`, ...lines, "---", `# ${name}`, ""].join("\n");
const item = (brain: string, feature: string, extra: Partial<PageItem> = {}): PageItem => ({ brain: brain, feature: feature, ...extra, line: `- ${feature}${extra.case ? ` / ${extra.case}` : ""}, brain ${brain}${extra.rule ? `, rule ${extra.rule}` : ""}: what to do.` });

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-paginas-"));
  reg = join(dir, ".flowbrain");
  for (const folder of ["api", "admin"]) {
    await w(`repos/${folder}/package.json`, `{ "name": "${folder}" }\n`);
    await w(`repos/${folder}/src/main.ts`, "export const main = 1;\n");
    execFileSync("git", ["init", "-q"], { cwd: join(dir, "repos", folder) });
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "add", "."], { cwd: join(dir, "repos", folder) });
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "x"], { cwd: join(dir, "repos", folder) });
  }
  // A test of its own file, which no rule names: what "link" asks to join.
  await w("repos/api/src/pay.ts", "export const pay = 1;\n");
  await w("repos/api/src/pay.test.ts", 'import { it } from "vitest";\nimport { pay } from "./pay";\nit("charges once", () => { pay; });\n');
  execFileSync("git", ["add", "."], { cwd: join(dir, "repos", "api") });
  await mkdir(reg, { recursive: true });
  await writeFile(join(reg, "flowbrain.yaml"), "version: 1\nbrains:\n  - name: shop\n    repos: [{ path: ../repos/api, id: repo-api }]\n  - name: admin\n    repos: [{ path: ../repos/admin, id: repo-admin }]\n");
  expect((await execute(["brains", "apply", "--root", reg], {}, dir)).code).toBe(0);
  // group: feat-pedidos (in both brains) and feat-deja have rules without a case.
  await writeFile(join(reg, "shop/product/feat-pedidos.md"), page("feat-pedidos", "Pedidos", ["specs:", ...rule("high"), ...rule("low"), "# group: cases: [{ id: gestionar, name: Gestionar pedidos, specs: [high, low] }]"]));
  await writeFile(join(reg, "admin/product/feat-pedidos.md"), page("feat-pedidos", "Pedidos", ["specs:", ...rule("ver", [], "repo-admin"), "# group: cases: [{ id: gestionar, name: Gestionar pedidos, specs: [ver] }]"], "repo-admin"));
  await writeFile(join(reg, "shop/product/feat-deja.md"), page("feat-deja", "Deja", ["specs:", ...rule("suelta"), "# group: cases: [{ id: x, name: X, specs: [suelta] }]"]));
  // write: feat-envios, feat-stock and feat-dejado, with nothing written.
  await writeFile(join(reg, "shop/product/feat-dejado.md"), page("feat-dejado", "Dejado", []));
  await writeFile(join(reg, "shop/product/feat-envios.md"), page("feat-envios", "Envíos", ["# write: specs: [{ id: costo, text: El envío cuesta según la distancia., type: business, files: [repo-api:src/main.ts], tests: [], status: proposed }]"]));
  await writeFile(join(reg, "shop/product/feat-stock.md"), page("feat-stock", "Stock", ["# write: specs: [{ id: nunca-negativo, text: El stock nunca es negativo., type: business, files: [repo-api:src/main.ts], tests: [], status: proposed }]"]));
  // link: one is joined; in the other the agent invents a use case.
  const paid = (id: string, lines: string[]) => page(id, id, ["specs:", ...rule("total"), "cases: [{ id: cobrar, name: Cobrar, specs: [total] }]", ...lines]).replace("code:\n  - repo-api:src/main.ts", "code:\n  - repo-api:src/pay.ts\n  - repo-api:src/pay.test.ts");
  await writeFile(join(reg, "shop/product/feat-vincula.md"), paid("feat-vincula", ['# link: technical: [{ ref: "repo-api:src/pay.test.ts::charges once", why: No es un requisito. }]']));
  await writeFile(join(reg, "shop/product/feat-inventa.md"), paid("feat-inventa", []).replace("cases: [{", "# link: cases: [{ id: cobrar, name: Cobrar, specs: [total] }, { id: inventado, name: Inventado, specs: [] }] \ncases: # link-delete\n  [{").replace("  [{ id: cobrar, name: Cobrar, specs: [total] }]", "  - { id: cobrar, name: Cobrar, specs: [total] } # link-delete"));
  // fix: a case marked as wrong and a rule with the finding "the rule is wrong".
  await writeFile(join(reg, "shop/product/feat-pagos.md"), page("feat-pagos", "Pagos", [
    "specs:", ...rule("cobro", ["    finding: # fix-delete", "      result: code_does_not_comply # fix-delete", "      change: Cobrar una sola vez. # fix-delete", "      decision: rule_wrong # fix-delete"]),
    "cases:", "  - id: pagar", "    name: Pagar", "    specs: [cobro]", "    problem: falta el reintento # fix-delete",
  ]));
  expect((await execute(["brains", "apply", "--root", reg], {}, dir)).code).toBe(0);

  const fake = join(dir, "claude-falso.mjs");
  await writeFile(fake, [
    "#!/usr/bin/env node",
    'import { appendFileSync, readFileSync, writeFileSync } from "node:fs";',
    'import { join } from "node:path";',
    "const a = process.argv.slice(2);",
    'if (a[0] === "--version") { console.log("9.9.9 (Claude Code)"); process.exit(0); }',
    'if (a[0] === "auth") { console.log(JSON.stringify({ loggedIn: true })); process.exit(0); }',
    'const prompt = readFileSync(0, "utf8");',
    'const tipo = prompt.includes("Group into use cases the specifications that are not") ? "group" : prompt.includes("Write the use cases and specifications of") ? "write" : /Link what the?[is]/.test(prompt) ? "link" : "fix";',
    "const items = [...prompt.matchAll(/^- (feat-[a-z]+)\\b.*?brain ([a-z]+)/gm)].map((m) => ({ feat: m[1], brain: m[2] }));",
    'if (prompt.includes("changed after")) { const said = [...prompt.matchAll(/^- (feat-[a-z]+)\\b.*?rule ([a-z]+)/gm)].map((m) => ({ ref: m[1] + "/" + m[2], what: "It moved.", did: "It still holds." })).filter((x) => !x.ref.endsWith("/low")); console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "Done.\\n```flowbrain-pending\\n" + JSON.stringify([{ ref: "feat-pedidos/high", reason: "It looks like a mistake." }]) + "\\n```\\n```flowbrain-explained\\n" + JSON.stringify(said) + "\\n```", total_cost_usd: 0.01 })); process.exit(0); }',
    "const desde = Date.now();",
    "await new Promise((r) => setTimeout(r, 200));",
    `appendFileSync(${JSON.stringify(join(dir, "tandas.jsonl"))}, JSON.stringify({ type: tipo, items, from: desde, to: Date.now(), args: a, guide: prompt.includes("Everything comes from the code and the tests") }) + "\\n");`,
    "for (const x of items) {",
    '  if (x.feat.includes("deja")) continue;',
    '  const ruta = join(process.env.FLOWBRAIN_ROOT, x.brain, "product", x.feat + ".md");',
    '  const nueva = readFileSync(ruta, "utf8").split("\\n").filter((l) => !l.endsWith(" # " + tipo + "-delete")).map((l) => l.startsWith("# " + tipo + ": ") ? l.slice(tipo.length + 4) : l).join("\\n");',
    "  writeFileSync(ruta, nueva);",
    "}",
    'console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "Listo; dejé feat-deja.", total_cost_usd: 0.03 }));',
  ].join("\n"));
  await chmod(fake, 0o755);
  s = createViewerServer(reg, { agent: createAgent(() => readRegistry(reg), { providers: [claudeCode(process.execPath, [fake])], newTests: async (brains) => { withNewTests.push(brains); return { started: true }; } }) });
  await new Promise<void>((ok) => s.server.listen(0, "127.0.0.1", ok));
}, 120_000);
afterAll(async () => {
  await new Promise((ok) => s.server.close(ok));
  await rm(dir, { recursive: true, force: true });
});

const withNewTests: string[][] = [];
const readLog = async () => (await readFile(join(dir, "tandas.jsonl"), "utf8")).trim().split("\n").map((l) => JSON.parse(l) as { type: string; items: Array<{ feat: string; brain: string }>; from: number; to: number; args: string[]; guide: boolean });

describe("group, write and fix batches", () => {
  it("bring together everything of the same feature and do not exceed the maximum (except a feature that alone does)", () => {
    expect(MAX_PAGES_BATCH).toEqual({ group: 8, link: 4, write: 3, fix: 10, review: 10, feature: 5, draft: 8 });
    const xs = ["a", "b", "b", "c", "d", "d", "d", "d", "e"].map((f, i) => ({ feature: f, i }));
    expect(pageBatches(xs, 3).map((t) => t.map((x) => x.feature).join(""))).toEqual(["abb", "c", "dddd", "e"]);
  });
  it("a batch's request says what to do, carries its items and how to close, in English", () => {
    const p = pagesBatchRequest("group", [item("shop", "feat-a"), item("admin", "feat-a")], 2, 3);
    expect(p).toContain("batch 2 of 3");
    expect(p).toContain("Group into use cases the specifications that are not in any use case yet, in this FlowBrain feature");
    expect(p).toContain("- feat-a, brain admin: what to do.");
    expect(p).toContain("Do NOT modify the project's repositories");
    const c = pagesBatchRequest("fix", [item("shop", "feat-a", { case: "pagar" }), item("shop", "feat-a", { rule: "cobro" })], 1, 1);
    expect(c).toContain("Fix this FlowBrain use case that a person marked as wrong");
    expect(c).toContain("Fix the text of this FlowBrain rule");
    expect(c.indexOf("/ pagar")).toBeLessThan(c.indexOf("Fix the text"));
    expect(c).not.toContain("batch");
  });
  it("with limited permissions: only the product pages of their brains, and read and compile FlowBrain", () => {
    for (const t of ["group", "link", "write", "fix"] as const) {
      const p = requestPermissions(t, ["/x/.flowbrain/shop"]);
      expect(p.write).toEqual([posix.join("/x/.flowbrain/shop", "product", "feat-*.md"), posix.join("/x/.flowbrain/shop", "_drafts", "product", "feat-*.md")]);
      expect(p.commands).toContain("flowbrain specs");
      expect(p.commands).not.toContain("npx vitest");
    }
  });
});

describe("group, write and fix run", () => {
  it("group: one batch with those of both brains, compiles and measures what is left without loose rules", async () => {
    const items = [item("shop", "feat-pedidos"), item("admin", "feat-pedidos"), item("shop", "feat-deja")];
    const r = await httpRequest("POST", "/api/agent/run", { type: "group", items, provider: "claude-code", model: "sonnet" });
    expect(r.status).toBe(200);
    expect((r.json["run"] as Tr)["type"]).toBe("group");
    const { run: batch, jobs: jobs } = await waitBatch((r.json["run"] as Tr)["id"]);
    expect(batch["error"]).toBeUndefined();
    expect(jobs).toHaveLength(1);
    const t = jobs[0]!;
    expect(t).toMatchObject({ type: "group", status: "finished", model: "sonnet", batch: { n: 1, of: 1 }, label: "2 features" });
    expect(t["brains"].sort()).toEqual(["admin", "shop"]);
    expect(t["resolved"]).toEqual([{ brain: "shop", feature: "feat-pedidos" }, { brain: "admin", feature: "feat-pedidos" }]);
    expect(t["remain"]).toEqual([{ brain: "shop", feature: "feat-deja" }]);
    expect(await readFile(join(reg, "admin/product/feat-pedidos.md"), "utf8")).toContain("cases: [{ id: gestionar");
    // With the specifications guide and permissions limited to the pages of the batch's brains.
    const log = (await readLog()).filter((x) => x.type === "group");
    expect(log).toHaveLength(1);
    expect(log[0]!.guide).toBe(true);
    const permissions = log[0]!.args.join(" ");
    expect(permissions).toContain(absoluteRule(join(reg, "shop", "product", "feat-*.md")));
    expect(permissions).toContain(absoluteRule(join(reg, "admin", "product", "feat-*.md")));
    expect(permissions).not.toContain("npx vitest");
  }, 60_000);

  it("link: measures what is still in no use case, and says so if the agent wrote a new one", async () => {
    const r = await httpRequest("POST", "/api/agent/run", { type: "link", items: [item("shop", "feat-vincula"), item("shop", "feat-inventa")], provider: "claude-code", model: "sonnet" });
    expect(r.status).toBe(200);
    const { jobs } = await waitBatch((r.json["run"] as Tr)["id"]);
    expect(jobs[0]!["resolved"]).toEqual([{ brain: "shop", feature: "feat-vincula" }]);
    expect(jobs[0]!["remain"]).toEqual([{ brain: "shop", feature: "feat-inventa" }]);
    expect(jobs[0]!["error"]).toContain("use cases that did not exist");
    expect(jobs[0]!["error"]).toContain("feat-inventa/inventado");
    expect(jobs[0]!["error"]).not.toContain("cobrar");
  }, 60_000);

  it("review: only what the agent says it checked stops being to review; the rest stays, with its reason", async () => {
    const toReview = async () => ((await httpRequest("GET", "/api/specs/review")).json["rules"] as Tr[]).filter((x) => x["brain"] === "shop").map((x) => `${x["feature"]}/${x["rule"]}`);
    expect(await toReview()).toEqual([]);
    const code = await readFile(join(dir, "repos/api/src/main.ts"), "utf8");
    await w("repos/api/src/main.ts", "export const main = 2;\n");
    const all = await toReview();
    expect(all).toEqual(expect.arrayContaining(["feat-pedidos/high", "feat-pedidos/low", "feat-deja/suelta"]));
    const r = await httpRequest("POST", "/api/agent/run", { type: "review", items: [item("shop", "feat-pedidos", { rule: "high" }), item("shop", "feat-pedidos", { rule: "low" }), item("shop", "feat-deja", { rule: "suelta" })], provider: "claude-code", model: "sonnet" });
    expect(r.status).toBe(200);
    const { jobs } = await waitBatch((r.json["run"] as Tr)["id"]);
    expect(jobs[0]!["label"]).toBe("3 rules");
    expect(jobs[0]!["resolved"]).toEqual([{ brain: "shop", feature: "feat-deja", rule: "suelta" }]);
    expect((jobs[0]!["outcomes"] as Tr[]).find((x) => x["item"].rule === "high")!["reason"]["agent"]).toBe("It looks like a mistake.");
    expect((jobs[0]!["outcomes"] as Tr[]).find((x) => x["item"].rule === "suelta")!["explained"]["did"]).toBe("It still holds.");
    expect((await toReview()).sort()).toEqual(all.filter((x) => x !== "feat-deja/suelta").sort());
    // A person says that one holds; an item without its rule is not a request.
    await httpRequest("POST", "/api/specs/review", { rules: [{ brain: "shop", feature: "feat-pedidos", rule: "low" }] });
    expect(await toReview()).not.toContain("feat-pedidos/low");
    expect((await httpRequest("POST", "/api/agent/run", { type: "review", items: [item("shop", "feat-pedidos")] })).status).toBe(400);
    await w("repos/api/src/main.ts", code);
  }, 60_000);

  it("write: 3 features per batch, one after another", async () => {
    const items = ["feat-envios", "feat-stock", "feat-dejado", "feat-pedidos"].map((f) => item("shop", f));
    const r = await httpRequest("POST", "/api/agent/run", { type: "write", items, parallel: 1 });
    expect(r.status).toBe(200);
    const { run: wrote, jobs: jobs } = await waitBatch((r.json["run"] as Tr)["id"]);
    // What it left is measured in the pages. Without tests in it, there is nothing to run.
    expect((wrote["changed"] as Tr[]).map((x) => [x["feature"], x["featureName"], x["rule"], x["how"], x["tests"]])).toEqual([["feat-envios", "Envíos", "costo", "new", 0], ["feat-stock", "Stock", "nunca-negativo", "new", 0]]);
    expect(wrote["tests"]).toBeUndefined();
    expect(withNewTests).toEqual([]);
    expect(jobs.map((t) => `${t["batch"].n}/${t["batch"].of} ${t["items"].length}`).sort()).toEqual(["1/2 3", "2/2 1"]);
    const res = jobs.flatMap((t) => t["resolved"] ?? []).map((x: Tr) => x["feature"]).sort();
    // feat-pedidos already had rules: it counts as resolved; feat-dejado was not written.
    expect(res).toEqual(["feat-envios", "feat-pedidos", "feat-stock"]);
    const log = (await readLog()).filter((x) => x.type === "write").sort((a, b) => a.from - b.from);
    expect(log).toHaveLength(2);
    expect(log[1]!.from).toBeGreaterThanOrEqual(log[0]!.to - 50);
  }, 60_000);

  it("batches of different features work at the same time; another request about the same feature waits", async () => {
    const old = (await readLog()).length, ask = (features: string[]) => httpRequest("POST", "/api/agent/run", { type: "write", items: features.map((f) => item("shop", f)) });
    const one = await ask(["feat-envios", "feat-stock", "feat-dejado", "feat-pedidos"]), two = await ask(["feat-envios"]);
    for (const r of [one, two]) await waitBatch((r.json["run"] as Tr)["id"]);
    const [a, b, c] = (await readLog()).slice(old).sort((x, y) => x.from - y.from);
    expect(b!.from).toBeLessThan(a!.to);
    const first = [a!, b!].find((x) => JSON.stringify(x.items).includes("feat-envios"))!;
    expect(JSON.stringify(c!.items)).toContain("feat-envios");
    expect(c!.from).toBeGreaterThanOrEqual(first.to);
  }, 60_000);

  it("fix: the marked case and the rule with a finding, in the same batch; they are resolved once the mark is removed", async () => {
    const items = [item("shop", "feat-pagos", { case: "pagar" }), item("shop", "feat-pagos", { rule: "cobro" })];
    const r = await httpRequest("POST", "/api/agent/run", { type: "fix", items });
    expect(r.status).toBe(200);
    const { jobs: jobs } = await waitBatch((r.json["run"] as Tr)["id"]);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!["label"]).toBe("2 use cases and rules");
    expect(jobs[0]!["resolved"]).toEqual([{ brain: "shop", feature: "feat-pagos", case: "pagar" }, { brain: "shop", feature: "feat-pagos", rule: "cobro" }]);
    const p = await readFile(join(reg, "shop/product/feat-pagos.md"), "utf8");
    expect(p).not.toContain("problem:");
    expect(p).not.toContain("finding:");
  }, 60_000);

  it("the rules that gained a test are run again by themselves", async () => {
    const path = join(reg, "shop/product/feat-stock.md"), page = await readFile(path, "utf8");
    expect(page).toContain("tests: []");
    await writeFile(path, page.replace(/^(specs: .*)tests: \[\](.*)$/m, (_, a: string, b: string) => `# fix: ${a}tests: ["repo-api:src/pay.test.ts::charges once"]${b}\n${a}tests: []${b} # fix-delete`));
    const r = await httpRequest("POST", "/api/agent/run", { type: "fix", items: [item("shop", "feat-stock", { rule: "nunca-negativo" })] });
    const { run } = await waitBatch((r.json["run"] as Tr)["id"]);
    expect((run["changed"] as Tr[]).map((x) => [x["rule"], x["how"], x["tests"]])).toEqual([["nunca-negativo", "tests", 1]]);
    expect(run["tests"]).toEqual({ started: true });
    expect(withNewTests).toEqual([["shop"]]);
  }, 60_000);

  it("rejects invalid runs with the same limits as the others", async () => {
    const one = item("shop", "feat-pedidos");
    expect((await httpRequest("POST", "/api/agent/run", { type: "group", items: [] })).status).toBe(400);
    expect((await httpRequest("POST", "/api/agent/run", { type: "group", rules: [one] })).status).toBe(400);
    expect((await httpRequest("POST", "/api/agent/run", { type: "group", items: [{ ...one, brain: "other" }] })).status).toBe(400);
    expect((await httpRequest("POST", "/api/agent/run", { type: "group", items: [{ ...one, feature: "con espacio" }] })).status).toBe(400);
    expect((await httpRequest("POST", "/api/agent/run", { type: "group", items: [{ ...one, line: " " }] })).status).toBe(400);
    expect((await httpRequest("POST", "/api/agent/run", { type: "group", items: [one, one] })).status).toBe(400);
    // group and write: a single feature; fix: a case or a rule, either one.
    expect((await httpRequest("POST", "/api/agent/run", { type: "write", items: [{ ...one, case: "x" }] })).status).toBe(400);
    expect((await httpRequest("POST", "/api/agent/run", { type: "fix", items: [one] })).status).toBe(400);
    expect((await httpRequest("POST", "/api/agent/run", { type: "fix", items: [{ ...one, case: "x", rule: "y" }] })).status).toBe(400);
    const many = Array.from({ length: 3001 }, (_, i) => item("shop", `feat-${i}`));
    const r = await httpRequest("POST", "/api/agent/run", { type: "write", items: many });
    expect(r.status).toBe(400);
    expect(String(r.json["error"])).toContain("1 to 3000 items");
    expect((await httpRequest("POST", "/api/agent/run", { type: "group", items: [one], model: "gpt-7" })).status).toBe(400);
  });
});
