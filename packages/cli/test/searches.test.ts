import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { aliasFor, SearchLog, searchesFile } from "@flowbrain/core";
import { createMulti, createServer } from "@flowbrain/mcp";
import { execute } from "../src/main.js";

/** The log of empty searches and the aliases it suggests (dec. 397). */
let dir: string, reg: string, env: NodeJS.ProcessEnv, now: number, file: string;
let ask: (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
const w = async (path: string, text: string) => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), text);
};
const run = (...args: string[]) => execute([...args, "--root", reg, "--lang", "en"], env, dir);
const page = (id: string, name: string, code: string) => `---\nid: ${id}\ntype: feat\nname: ${name}\nsummary: ${name}.\ncode:\n  - ${code} # keep me\n---\n# ${name}\n`;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "flowbrain-searches-"));
  reg = join(dir, ".flowbrain");
  env = { XDG_CONFIG_HOME: join(dir, "config") };
  now = 0;
  await w("repos/api/package.json", '{ "name": "api", "dependencies": { "express": "4" } }');
  await w("repos/api/src/refunds/main.ts", 'import { Router } from "express";\nexport function createRefund(_q: unknown, res: { json(x: unknown): void }) { res.json(1); }\nexport const router = Router();\nrouter.post("/refunds", createRefund);\n');
  await w("repos/api/src/health.ts", "export function health() { return 1; }\n");
  await w("repos/web/package.json", '{ "name": "web" }');
  await w("repos/web/src/cart.ts", "export function openCart() { return 1; }\n");
  await w(".flowbrain/flowbrain.yaml", "version: 1\nbrains:\n  - name: api\n    repos: [{ path: ../repos/api }]\n  - name: web\n    repos: [{ path: ../repos/web }]\ncommunication:\n  - { between: [api, web], active: true }\n");
  await run("brains", "apply");
  await w(".flowbrain/api/product/feat-refunds.md", page("feat-refunds", "Refunds", "repo-api:src/refunds/"));
  await w(".flowbrain/web/product/feat-cart.md", page("feat-cart", "Cart", "repo-web:src/cart.ts"));
  await run("compile", "--brain", "api");
  await run("compile", "--brain", "web");
  file = searchesFile(reg, env)!;
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer(() => Promise.reject(new Error("no brain")), createMulti(reg, { cwd: join(dir, "repos/api") }), new SearchLog(file, () => now)).connect(a);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(b);
  ask = async (name, args) => JSON.parse(((await client.callTool({ name, arguments: args })) as { content: Array<{ text: string }> }).content[0]!.text) as Record<string, unknown>;
}, 60_000);
afterEach(() => rm(dir, { recursive: true, force: true }));

const list = async () => (JSON.parse((await run("searches", "--json")).stdout) as { searches: Array<{ text: string; times: number; why?: string; proposal?: { brain: string; id: string; alias: string; opened: string[] } }> }).searches;

describe("empty searches", () => {
  it("off by default: nothing is written and status says nothing", async () => {
    await ask("find_node", { text: "reembolso" });
    await ask("feature", { id: "feat-refunds" });
    expect(existsSync(file)).toBe(false);
    expect((await run("searches")).stdout).toContain("flowbrain searches on");
    expect((await run("status")).stdout).not.toContain("found nothing");
  });

  it("from the empty search to the alias a person accepts; then it finds it and it is no longer proposed", async () => {
    await run("searches", "on");
    expect(file.startsWith(join(dir, "config"))).toBe(true);
    expect(await ask("find_node", { text: "reembolso" })).toMatchObject({ total: 0 });
    // The search that did find something is not what it was looking for yet: the piece it opens is.
    await ask("find_node", { text: "refund" });
    await ask("walk", { from: "POST /refunds" });
    await ask("walk", { from: "openCart" });
    expect(await list()).toMatchObject([{ text: "reembolso", times: 1, proposal: { brain: "api", id: "feat-refunds", alias: "reembolso", opened: ["POST /refunds"] } }]);
    const status = (await run("status")).stdout;
    expect(status).toContain("1× «reembolso» → api/feat-refunds (Refunds), opened afterwards: POST /refunds");
    expect(status).toContain("flowbrain searches accept 'reembolso'");
    expect((await run("status", "--brain", "web")).stdout).toContain("api/feat-refunds");

    expect((await run("searches", "accept", "Reembolso")).stdout).toContain("«reembolso» is now an alias of api/feat-refunds");
    const text = await readFile(join(reg, "api/product/feat-refunds.md"), "utf8");
    expect(text).toContain("aliases:\n  - reembolso\n");
    expect(text).toContain("# keep me");
    expect(await ask("find_node", { text: "reembolso" })).toMatchObject({ nodes: [{ id: "feat-refunds", match: "exact" }] });
    expect(await list()).toEqual([]);
  });

  it("a feature asked by a name it does not have counts too, in the brain where it was found", async () => {
    await run("searches", "on");
    await ask("feature", { id: "carrito" });
    await ask("feature", { id: "feat-nothing" });
    await ask("feature", { id: "carrito" });
    await ask("feature", { id: "feat-cart" });
    expect(await list()).toMatchObject([{ text: "carrito", times: 2, proposal: { brain: "web", id: "feat-cart", opened: ["feat-cart"] } }]);
  });

  it("does not propose what it cannot tell: nothing opened, too late, no page, a whole question", async () => {
    await run("searches", "on");
    await ask("find_node", { text: "tardanza" });
    now = 11 * 60_000;
    await ask("feature", { id: "feat-cart" });
    await ask("find_node", { text: "latido" });
    await ask("who_calls", { symbol: "health" });
    await ask("find_node", { text: "cómo se otorgan devoluciones parciales vencidas" });
    await ask("feature", { id: "feat-refunds" });
    expect((await list()).map((x) => [x.text, x.why, x.proposal])).toEqual([
      ["cómo se otorgan devoluciones parciales vencidas", "question", undefined],
      ["latido", "no_page:health", undefined],
      ["tardanza", "nothing_opened", undefined],
    ]);
    expect((await run("status")).stdout).toContain("3 without a proposal");
    expect((await run("searches")).stdout).toContain("you can say which piece it names: flowbrain searches accept <text> <piece>");
    expect((await run("searches", "accept", "latido")).stdout).toContain("say which piece");
    await run("searches", "accept", "latido", "web/feat-cart");
    expect((await list()).map((x) => x.text)).not.toContain("latido");
  });

  it("a search by type or in one brain is not an empty one; a secret is not kept; dismiss and off", async () => {
    await run("searches", "on");
    await ask("find_node", { text: "reembolso", types: ["table"] });
    await ask("find_node", { text: "reembolso", brain: "web" });
    expect(await readFile(file, "utf8")).toBe("");
    await ask("find_node", { text: "AKIAIOSFODNN7EXAMPLE" });
    expect(await readFile(file, "utf8")).not.toContain("AKIA");
    await ask("find_node", { text: "zapato" });
    await run("searches", "dismiss", "Zapato");
    expect((await list()).map((x) => x.text)).not.toContain("zapato");
    await run("searches", "off");
    expect(existsSync(file)).toBe(false);
  });

  it("the alias is the name, without the words that only ask", () => {
    expect(["Nota de crédito", "alta  usuario", "¿qué es una seña?", "de la"].map(aliasFor)).toEqual(["Nota de crédito", "alta usuario", "seña", null]);
  });
});
