import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { indexNotices, compileDir } from "@flowbrain/core";
import { cachedLoader, MCP_CONTRACT, createServer, INSTRUCTIONS, REINDEXING } from "../src/server.js";

const FIXTURE = resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/checkout");

let dir: string, brain: string, clone: string;
const head = (c: string) => writeFile(join(clone, ".git/HEAD"), `${c.repeat(40)}\n`);

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-wait-"));
  brain = join(dir, "brain");
  clone = join(dir, "clone");
  for (const d of ["product", "technology", "_build"]) await cp(join(FIXTURE, d), join(brain, d), { recursive: true });
  // The index was built at commit "a"; the clone stays at "a" until a test moves it.
  const m = join(brain, "_build/files/repo-shop.json");
  const j = JSON.parse(await readFile(m, "utf8")) as Record<string, unknown>;
  await writeFile(m, JSON.stringify({ ...j, commit: "a".repeat(40), root: "../clone" }, null, 2));
  await mkdir(join(clone, ".git"), { recursive: true });
  await head("a");
  await compileDir(brain);
});
afterAll(() => rm(dir, { recursive: true, force: true }));
afterEach(() => {
  delete process.env["FLOWBRAIN_SYNC_WAIT_MS"];
  delete process.env["FLOWBRAIN_SYNC_ESPERA_MS"];
});

describe("serve --sync does not block the query (C-M7)", () => {
  it("a slow reindex: after the wait it answers with the previous graph and the notice; when done, it reloads", async () => {
    process.env["FLOWBRAIN_SYNC_WAIT_MS"] = "30";
    let calls = 0;
    let drop!: () => void;
    const load = cachedLoader(brain, async () => {
      calls++;
      await new Promise<void>((r) => (drop = r));
      await head("a");
      return {};
    });
    expect(indexNotices((await load()).code!)).toEqual([]);
    await head("b");
    const before = Date.now();
    const c1 = await load();
    expect(Date.now() - before).toBeLessThan(5000);
    expect(indexNotices(c1.code!)).toContain(REINDEXING);
    // While it runs, another one is not launched and every response keeps saying so (without repeating it).
    const c2 = await load();
    expect(indexNotices(c2.code!).filter((a) => a.includes(REINDEXING))).toEqual([REINDEXING]);
    expect(calls).toBe(1);
    drop();
    await new Promise((r) => setTimeout(r, 20));
    const c3 = await load();
    expect(indexNotices(c3.code!)).toEqual([]);
    expect(calls).toBe(1);
  });

  it("if the background reindex fails, the failure is reported as it is today", async () => {
    process.env["FLOWBRAIN_SYNC_WAIT_MS"] = "10";
    let drop!: () => void;
    const load = cachedLoader(brain, async () => {
      await new Promise<void>((r) => (drop = r));
      return { compilationError: "broken page\nmore detail" };
    });
    await head("c");
    try {
      expect(indexNotices((await load()).code!)).toContain(REINDEXING);
      drop();
      await new Promise((r) => setTimeout(r, 20));
      const notices = indexNotices((await load()).code!);
      expect(notices.join("\n")).toContain("the automatic reindex (serve --sync) failed, answers come from the previous graph: compile: broken page");
      expect(notices.join("\n")).not.toContain(REINDEXING);
    } finally {
      await head("a");
    }
  });

  it("the previous variable `FLOWBRAIN_SYNC_ESPERA_MS` still applies if the new one is unset, and the new one wins if both are set", async () => {
    const slow = () => async () => {
      await new Promise<void>(() => undefined);
      return {};
    };
    try {
      process.env["FLOWBRAIN_SYNC_ESPERA_MS"] = "10";
      await head("e");
      let before = Date.now();
      expect(indexNotices((await cachedLoader(brain, slow())()).code!)).toContain(REINDEXING);
      expect(Date.now() - before).toBeLessThan(5000);
      // With both set, the new name wins: a long wait would block, so use a short new value over a huge old one.
      process.env["FLOWBRAIN_SYNC_ESPERA_MS"] = "600000";
      process.env["FLOWBRAIN_SYNC_WAIT_MS"] = "10";
      await head("f");
      before = Date.now();
      expect(indexNotices((await cachedLoader(brain, slow())()).code!)).toContain(REINDEXING);
      expect(Date.now() - before).toBeLessThan(5000);
    } finally {
      await head("a");
    }
  });

  it("a reindex that finishes within the wait is waited for, as before", async () => {
    const load = cachedLoader(brain, async () => {
      await head("a");
      return {};
    });
    await head("d");
    expect(indexNotices((await load()).code!)).toEqual([]);
  });
});

describe("MCP contract (E-B3)", () => {
  it("the server instructions state the contract version", async () => {
    expect(MCP_CONTRACT).toBe(2);
    expect(INSTRUCTIONS).toContain(`contract version ${MCP_CONTRACT}`);
    const server = createServer(async () => {
      throw new Error("not queried");
    });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const c = new Client({ name: "test", version: "1" });
    await c.connect(b);
    expect(c.getInstructions()).toContain(`contract version ${MCP_CONTRACT}`);
  });
});
