import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { beforeAll, describe, expect, it } from "vitest";
import { BUDGET_MCP, compile, outputsContext, readInputs, type Context, type Contract } from "@flowbrain/core";
import { createServer, type Multi } from "../src/server.js";

const FIXTURE = resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/checkout");

let ctx: Context;
beforeAll(async () => {
  const base = await readInputs(FIXTURE);
  const pages = base.pages.map((p) => (p.path === "product/feat-checkout.md" ? { ...p, content: p.content.replace("verified: 2026-11-15\n", "verified: 2026-11-15\ncode:\n  - repo-shop:apps/bff/src\n") } : p));
  const contracts = base.contracts.map((c) => JSON.parse(c.content) as Contract);
  ctx = outputsContext(compile({ ...base, pages: pages }), contracts, { files: base.files.map((a) => a.content), extractions: [] });
});

async function client(multi?: Multi) {
  const server = createServer(async () => ctx, multi);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(b);
  return async (name: string, args: Record<string, unknown>) => {
    const r = (await c.callTool({ name, arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
    const text = r.content.map((x) => x.text).join("");
    return { text: text, json: JSON.parse(text) as Record<string, unknown> & { _pagination?: { page: number; pages: number; lists: Record<string, { total: number }>; next: string | null } }, error: !!r.isError };
  };
}

describe("MCP: budget_tokens and page on every tool, applied at the end (dec. 262)", () => {
  it("traceability accepts budget_tokens: the response comes in pages and together they hold the whole chain", async () => {
    const call = await client();
    const whole = (await call("traceability", { node: "table-payments", budget_tokens: null })).json as { chain: unknown[] };
    const p1 = await call("traceability", { node: "table-payments", budget_tokens: 400 });
    expect(p1.json._pagination).toBeDefined();
    expect(p1.text.length / 4).toBeLessThanOrEqual(400);
    const { pages: pages, lists: lists } = p1.json._pagination!;
    expect(lists["chain"]!.total).toBe(whole.chain.length);
    const chain: unknown[] = [];
    for (let i = 1; i <= pages; i++) chain.push(...((await call("traceability", { node: "table-payments", budget_tokens: 400, page: i })).json["chain"] as unknown[]));
    expect(chain).toEqual(whole.chain);
    const outside = await call("traceability", { node: "table-payments", budget_tokens: 400, page: pages + 1 });
    expect(outside.error).toBe(true);
  });

  it("with several brains, what is added afterwards (annotate) also counts in the default budget", async () => {
    // A neighbor brain that adds a huge list: before, the cut was made before adding it.
    const huge = Array.from({ length: 20_000 }, (_, i) => ({ brain: "other", endpoint: `svc-otro:GET:/x/${i}`, ev: `repo-otro:src/a.ts#L${i + 1}` }));
    const multi: Multi = {
      description: "",
      scope: async () => ({ current: "shop", others: [] }),
      resolve: async () => ({ ctx, name: "shop", unreviewed: false, annotate: async () => ({ calledFromOtherBrains: { total: huge.length, calls: huge } }) }),
      connections: async () => ({}),
      parity: async () => ({}),
    };
    const call = await client(multi);
    const r = await call("impact", { piece: "table-payments" });
    expect(r.text.length / 4).toBeLessThanOrEqual(BUDGET_MCP);
    expect(r.json._pagination!.lists["calledFromOtherBrains.calls"]!.total).toBe(20_000);
    expect(r.json._pagination!.next).toMatch(/page: 2/);
  });
});
