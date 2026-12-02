import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { loadContext, stringifyCanonical } from "@flowbrain/core";
import { createServer } from "@flowbrain/mcp";
import type { Measurement } from "./measure.js";

/**
 * End-to-end golden (dec. 297): over each bench stack, what the real MCP server answers (through an in-memory
 * transport, with its default pagination) to `walk` and `traceability` for each endpoint and entry, and `impact` for
 * each table. Any change in parsers, compiler, engine or the shape of the responses changes this file: if the change is
 * intended, `pnpm bench --golden` rewrites it and the diff stays in the commit.
 */
export const GOLDEN_FILE = "golden-mcp.json";

export async function mcpResponses(m: Measurement): Promise<Record<string, unknown>> {
  const ctx = await loadContext(m.brain);
  const server = createServer(async () => ctx);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const c = new Client({ name: "golden", version: "1" });
  await c.connect(b);
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = (await c.callTool({ name, arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
    // The fixtures live inside the FlowBrain repo: the index commit and the uncommitted changes are those of this repo
    // at run time, not of the stack. They are normalized so the golden does not change with every commit.
    const text = r.content
      .map((x) => x.text)
      .join("")
      .split(m.brain)
      .join("<brain>")
      .replace(/("repo-[\w-]+":\s*)"[0-9a-f]{12}"/g, '$1"<commit>"');
    let response: unknown = text;
    try {
      // The uncommitted-changes notice depends on the state of this repo at run time: it does not go in the golden.
      response = JSON.parse(text, (k, v) => (k === "notices" && Array.isArray(v) ? v.filter((a) => !(typeof a === "string" && / uncommitted changes on top of /.test(a))) : v));
    } catch {
      /* an MCP error comes as text */
    }
    return { error: !!r.isError, response };
  };
  const out: Record<string, unknown> = {};
  const endpoints = m.graph.nodes.filter((n) => n.type === "endpoint").map((n) => n.id).sort();
  const tables = m.graph.nodes.filter((n) => n.type === "table").map((n) => n.id).sort();
  for (const id of endpoints) {
    const [, method, path] = /^[^:]+:([A-Z]+):(.*)$/.exec(id)!;
    out[`walk ${method} ${path}`] = await call("walk", { from: `${method} ${path}` });
    out[`traceability ${id}`] = await call("traceability", { node: id });
  }
  for (const id of tables) out[`impact ${id}`] = await call("impact", { piece: id });
  await c.close();
  return out;
}

export const readGolden = (dirStack: string) => readFile(join(dirStack, GOLDEN_FILE), "utf8").then((t) => JSON.parse(t) as Record<string, unknown>, () => null);
export const writeGolden = (dirStack: string, r: Record<string, unknown>) => writeFile(join(dirStack, GOLDEN_FILE), stringifyCanonical(r));
