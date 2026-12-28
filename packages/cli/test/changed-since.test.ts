import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMulti, createServer } from "@flowbrain/mcp";
import { execute } from "../src/main.js";
import { createProjectViewer } from "../src/viewer-server.js";

let dir: string, reg: string;
type Answer = Record<string, unknown> & { changedSinceIndex?: { files?: Array<{ file: string; state: string }>; elsewhere?: number }; notices?: string[] };
const w = async (path: string, text: string) => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), text);
};
const git = (repo: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: join(dir, "repos", repo), encoding: "utf8" });
const save = (repo: string) => (git(repo, "add", "-A"), git(repo, "commit", "-qm", "x", "--allow-empty"));
const SERVICE = "export class Orders {\n  list() {\n    return [];\n  }\n}\n";
const MAIN = 'import { Router } from "express";\nimport { Orders } from "./orders";\nconst orders = new Orders();\nexport function listOrders(_q: unknown, res: { json(x: unknown): void }) { res.json(orders.list()); }\nexport const router = Router();\nrouter.get("/orders", listOrders);\n';
const run = async (...args: string[]) => {
  const r = await execute([...args, "--root", reg], {}, join(dir, "repos/api"));
  expect(r.stderr).toBe("");
  return r.stdout;
};
let ask: (tool: string, args: Record<string, unknown>) => Promise<Answer>;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "flowbrain-dated-"));
  reg = join(dir, ".flowbrain");
  await w("repos/api/package.json", '{ "name": "api", "dependencies": { "express": "4" } }');
  await w("repos/api/src/main.ts", MAIN);
  await w("repos/api/src/orders.ts", SERVICE);
  await w("repos/web/package.json", '{ "name": "web", "dependencies": { "axios": "1" } }');
  await w("repos/web/src/api.ts", 'import axios from "axios";\nexport const orders = () => axios.get("/orders");\n');
  await w(".flowbrain/flowbrain.yaml", "version: 1\nbrains:\n  - name: api\n    repos: [{ path: ../repos/api }]\n  - name: web\n    repos: [{ path: ../repos/web }]\ncommunication:\n  - { between: [api, web], active: true }\n");
  for (const r of ["api", "web"]) (git(r, "init", "-q"), save(r));
  await run("brains", "apply");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer(() => Promise.reject(new Error("no brain")), createMulti(reg, { cwd: join(dir, "repos/api") })).connect(a);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(b);
  ask = async (name, args) => JSON.parse(((await client.callTool({ name, arguments: args })) as { content: Array<{ text: string }> }).content[0]!.text) as Answer;
}, 60_000);
afterAll(() => rm(dir, { recursive: true, force: true }));

describe("an answer says which of its files changed after they were indexed (dec. 394)", () => {
  it("nothing changed: nothing said, and a commit without changes is not an outdated index", async () => {
    save("api");
    const r = await ask("walk", { from: "GET /orders" });
    expect(JSON.stringify(r)).toContain("repo-api:src/orders.ts");
    expect(r.changedSinceIndex).toBeUndefined();
    expect(r.notices ?? []).not.toContainEqual(expect.stringContaining("outdated index"));
  });

  it("an edit without committing shows in the answers that cite the file, in the MCP and in the terminal, on the next query", async () => {
    await w("repos/api/src/orders.ts", `// one more line\n${SERVICE}`);
    const edited = [{ file: "repo-api:src/orders.ts", state: "edited" }];
    expect((await ask("walk", { from: "GET /orders" })).changedSinceIndex).toMatchObject({ files: edited });
    expect((JSON.parse(await run("flow", "GET /orders")) as Answer).changedSinceIndex).toMatchObject({ files: edited });
    // One that does not cite it only counts it.
    const other = await ask("contract_of", { node: "svc-api:GET:/orders" });
    expect(JSON.stringify({ ...other, changedSinceIndex: null })).not.toContain("src/orders.ts");
    expect(other.changedSinceIndex).toMatchObject({ elsewhere: 1 });
    expect(other.changedSinceIndex!.files).toBeUndefined();
  });

  it("a file of another brain that the answer cites also counts", async () => {
    await w("repos/web/src/api.ts", '// moved\nimport axios from "axios";\nexport const orders = () => axios.get("/orders");\n');
    const r = await ask("contract_of", { node: "svc-api:GET:/orders" });
    expect(r["calledFromOtherBrains"]).toBeDefined();
    expect(r.changedSinceIndex!.files).toEqual([{ file: "repo-web:src/api.ts", state: "edited" }]);
  });

  it("indexing with uncommitted changes takes them in: they stop being news, also without restarting the server", async () => {
    await run("brains", "apply");
    const manifest = JSON.parse(await readFile(join(reg, "api/_build/files/repo-api.json"), "utf8")) as { dirtyFiles: Record<string, string> };
    expect(Object.keys(manifest.dirtyFiles)).toEqual(["src/orders.ts"]);
    expect((await ask("walk", { from: "GET /orders" })).changedSinceIndex).toBeUndefined();
    expect((await ask("contract_of", { node: "svc-api:GET:/orders" })).changedSinceIndex).toBeUndefined();
    // Discarding them is a change with respect to what was read.
    git("api", "checkout", "-q", "--", ".");
    expect((await ask("walk", { from: "GET /orders" })).changedSinceIndex!.files).toEqual([{ file: "repo-api:src/orders.ts", state: "edited" }]);
  });

  it("the hook of each message names them too", async () => {
    const hook = await execute(["hook", "claude-code", "--root", reg], {}, dir, async () => JSON.stringify({ prompt: "how does Orders.list work", cwd: join(dir, "repos/api"), hook_event_name: "UserPromptSubmit" }));
    expect(hook.stdout).toContain("changed after they were indexed, read them instead: repo-api:src/orders.ts)");
  });
});

describe("the viewer says in its header that the code changed, and reindexing clears it (dec. 412)", () => {
  it("names the changed files by brain; after applying there are none and the mark is another", async () => {
    const v = createProjectViewer(reg), url = (p: string) => new URL(p, "http://localhost");
    const get = async (p: string) => (await v.answer({ method: "GET", headers: { "x-flowbrain-token": v.token } } as never, url(p))) as { html?: string; json: { indexed: string; version: string; brains: Array<{ brain: string; files: Array<{ file: string; state: string }> }> } };
    try {
      await run("brains", "apply");
      const page = JSON.parse(/FLOWBRAIN_EDITING=(\{.*?\});<\/script>/.exec((await get("/")).html!)![1]!) as { indexed: string };
      expect((await get("/api/stale")).json).toMatchObject({ indexed: page.indexed, brains: [] });
      await w("repos/api/src/orders.ts", `// moved again\n${SERVICE}`);
      expect((await get("/api/stale")).json).toMatchObject({ indexed: page.indexed, brains: [{ brain: "api", files: [{ file: "repo-api:src/orders.ts", state: "edited" }] }] });
      // Someone may still be writing: it is indexed alone only after a minute without changes.
      const early = (await get("/api/stale")).json as unknown as { settled: boolean; mark: string; busy: boolean; auto: boolean };
      expect(early).toMatchObject({ settled: false, busy: false, auto: true });
      const before = new Date(Date.now() - 120_000);
      await utimes(join(dir, "repos/api/src/orders.ts"), before, before);
      const quiet = (await get("/api/stale")).json as unknown as { settled: boolean; mark: string };
      expect([quiet.settled, quiet.mark === early.mark]).toEqual([true, false]);
      await run("brains", "apply");
      const now = (await get("/api/stale")).json;
      expect(now.brains).toEqual([]);
      expect(now.indexed).not.toBe(page.indexed);
      await expect(v.answer({ method: "GET", headers: {} } as never, url("/api/stale"))).rejects.toThrow(/token/);
    } finally { v.close(); }
  }, 60_000);
});
