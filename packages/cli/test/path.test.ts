import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, expect, describe, it } from "vitest";
import { createMulti, createServer } from "@flowbrain/mcp";
import { execute } from "../src/main.js";

let dir: string, reg: string;
const w = async (path: string, text: string) => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), text);
};
const run = (...args: string[]) => execute([...args, "--root", reg], {}, join(dir, "repos/api"));
let ask: (args: Record<string, unknown>) => Promise<Record<string, unknown>>;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "flowbrain-path-"));
  reg = join(dir, ".flowbrain");
  await w("repos/api/package.json", '{ "name": "api", "dependencies": { "express": "4" } }');
  await w("repos/api/src/main.ts", 'import { Router } from "express";\nimport { Orders } from "./orders";\nconst orders = new Orders();\nexport function listOrders(_q: unknown, res: { json(x: unknown): void }) { res.json(orders.list()); }\nexport const router = Router();\nrouter.get("/orders", listOrders);\n');
  await w("repos/api/src/orders.ts", "export class Orders {\n  list() {\n    return [];\n  }\n}\n");
  await w("repos/web/package.json", '{ "name": "web", "dependencies": { "axios": "1" } }');
  await w("repos/web/src/api.ts", 'import axios from "axios";\nexport const fetchOrders = () => axios.get("/orders");\nexport function load() { return fetchOrders(); }\n');
  const REGISTRY = "version: 1\nbrains:\n  - name: api\n    repos: [{ path: ../repos/api }]\n  - name: web\n    repos: [{ path: ../repos/web }]\ncommunication:\n  - { between: [api, web], active: true }\nconnections:\n  - { from: web/svc-web, toward: api/svc-api }\n";
  await w(".flowbrain/flowbrain.yaml", REGISTRY);
  await run("brains", "apply");
  // A brain that is declared but not indexed yet.
  await w(".flowbrain/flowbrain.yaml", REGISTRY.replace("communication:", "  - name: later\n    repos: [{ path: ../repos/later }]\ncommunication:"));
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer(() => Promise.reject(new Error("no brain")), createMulti(reg, { cwd: join(dir, "repos/api") })).connect(a);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(b);
  ask = async (args) => JSON.parse(((await client.callTool({ name: "path", arguments: args })) as { content: Array<{ text: string }> }).content[0]!.text) as Record<string, unknown>;
}, 60_000);
afterAll(() => rm(dir, { recursive: true, force: true }));

describe("path across brains (dec. 395)", () => {
  it("from a function of the front to a method of the back, through the call another brain serves", async () => {
    const r = await ask({ from: "load", to: "Orders.list" });
    expect(r["paths"]).toMatchObject([{ direction: "from_to", reads: "load calls fetchOrders, which calls api/svc-api:GET:/orders, which is served by listOrders, which calls Orders.list" }]);
    expect((r["paths"] as Array<{ hops: Array<{ brain: string }> }>)[0]!.hops.map((h) => h.brain)).toEqual(["web", "web", "api", "api"]);
    expect(r["notIndexed"]).toEqual(["later"]);
  });

  it("the terminal gives the same answer, and says how it is used", async () => {
    const t = await run("path", "load", "Orders.list");
    expect(JSON.parse(t.stdout)).toEqual(await ask({ from: "load", to: "Orders.list" }));
    expect((await run("path", "load")).stdout).toContain("flowbrain path <from> <to>");
  });

  it("`brain/` names the side", async () => {
    expect(await ask({ from: "web/load", to: "api/GET /orders" })).toMatchObject({ connected: true, from: { matched: [expect.stringContaining("load @ repo-web:src/api.ts")] } });
    expect(await ask({ from: "api/load", to: "Orders.list" })).toMatchObject({ error: { code: "unknown_node" } });
  });
});
