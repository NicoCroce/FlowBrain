import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cachedLoader, createServer } from "@flowbrain/mcp";
import { stringifyCanonical } from "@flowbrain/core";
import { execute } from "../src/main.js";

const FIXTURE = resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/checkout");
const QUERIES = join(FIXTURE, "expected/queries");
const golden = (name: string) => readFile(join(QUERIES, `${name}.json`), "utf8");

let root: string;
let client: Client;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "brain-puertas-"));
  for (const d of ["product", "technology", "_build"]) await cp(join(FIXTURE, d), join(root, d), { recursive: true });
  expect((await execute(["compile", "--root", root])).code).toBe(0);
  await mkdir(join(root, "ws/shop/.git"), { recursive: true });

  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer(cachedLoader(root)).connect(a);
  client = new Client({ name: "test", version: "0" });
  await client.connect(b);
});
afterAll(async () => {
  await client?.close();
  await rm(root, { recursive: true, force: true });
});

async function mcp(name: string, args: Record<string, unknown>): Promise<{ text: string; error: boolean }> {
  const r = (await client.callTool({ name: name, arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
  return { text: r.content[0]!.text, error: r.isError === true };
}

/** The MCP answers compact; to compare with the CLI and the goldens it is re-serialized canonically. */
const readable = (text: string) => stringifyCanonical(JSON.parse(text));

async function hook(prompt: string, cwd = join(root, "ws/shop")): Promise<string> {
  const r = await execute(["hook", "claude-code", "--root", root], {}, root, async () => JSON.stringify({ prompt, cwd }));
  expect(r.code).toBe(0);
  if (r.stdout === "") return "";
  return (JSON.parse(r.stdout) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext;
}

/** Extracts the JSON of a `## <title>` section of the hook context and re-serializes it canonically. */
function section(text: string, title: string): string {
  const lines = text.split("\n");
  const i = lines.indexOf(`## ${title}`);
  expect(i, `falta la sección ${title}`).toBeGreaterThan(-1);
  return stringifyCanonical(JSON.parse(lines[i + 1]!));
}

/**
 * Without a budget, CLI and MCP give the same JSON. With a budget, the CLI trims (a person reads it) and the MCP
 * splits into pages without trimming anything (dec. 262): that case compares the CLI with its golden and the MCP separately, below.
 */
const CASES: Array<{ golden: string; cli: string[]; mcp: [string, Record<string, unknown>] | null }> = [
  { golden: "trace-checkout", cli: ["trace", "--from", "/checkout"], mcp: ["trace", { from: "/checkout" }] },
  {
    golden: "walk-payments-depends-in",
    cli: ["traverse", "svc-payments", "--verbs", "depends_on", "--direction", "in"],
    mcp: ["walk_graph", { node: "svc-payments", verbs: ["depends_on"], direction: "in" }],
  },
  { golden: "find-payments", cli: ["search", "payments"], mcp: ["find_node", { text: "payments" }] },
  { golden: "contract-bff", cli: ["contract", "svc-bff"], mcp: ["contract_of", { node: "svc-bff" }] },
  {
    golden: "full-payments-budget-300",
    cli: ["traverse", "svc-payments", "--projection", "full", "--budget", "300"],
    mcp: null,
  },
];

describe("CLI, MCP and hook return the same JSON", () => {
  for (const c of CASES) {
    it(c.golden, async () => {
      const expected = await golden(c.golden);
      const cli = await execute([...c.cli, "--root", root]);
      expect(cli.stdout).toBe(expected);
      if (!c.mcp) return;
      const m = await mcp(...c.mcp);
      expect(m.error).toBe(false);
      expect(readable(m.text)).toBe(expected);
      // Compact: no line breaks or indentation, which the budget does not count.
      expect(m.text).toBe(JSON.stringify(JSON.parse(m.text)));
    });
  }

  it("trace --from /checkout: 5 identical hops through CLI, MCP and hook", async () => {
    const expected = await golden("trace-checkout");
    const fromHook = section(await hook("¿Qué se rompe si cambio /checkout?"), "trace /checkout");
    expect(fromHook).toBe(expected);
    expect((JSON.parse(fromHook) as { hops: unknown[] }).hops).toHaveLength(5);
    expect(readable((await mcp("trace", { from: "/checkout" })).text)).toBe(expected);
    expect((await execute(["trace", "--from", "/checkout", "--root", root])).stdout).toBe(expected);
  });

  it("walk_graph through the hook matches the MCP for a mentioned node", async () => {
    const text = await hook("review the gateway");
    const viaMcp = await mcp("walk_graph", { node: "ext-gateway", direction: "both" });
    expect(section(text, "walk_graph ext-gateway")).toBe(readable(viaMcp.text));
  });

  it("query errors are the same through CLI and MCP", async () => {
    const cli = await execute(["traverse", "svc-nothing", "--root", root]);
    const m = await mcp("walk_graph", { node: "svc-nothing" });
    expect(m.error).toBe(true);
    expect(readable(m.text)).toBe(cli.stdout);
  });

  it("what the MCP sends fits the requested budget, in pages, and together they hold the whole response (dec. 262)", async () => {
    const whole = JSON.parse((await mcp("walk_graph", { node: "svc-payments", projection: "full", budget_tokens: null })).text) as { nodes: unknown[] };
    for (const budget of [400, 600, 1000]) {
      const p1 = JSON.parse((await mcp("walk_graph", { node: "svc-payments", projection: "full", budget_tokens: budget })).text) as { _pagination?: { pages: number; exceeds?: string } };
      const pages = p1._pagination?.pages ?? 1;
      const nodes: unknown[] = [];
      for (let i = 1; i <= pages; i++) {
        const m = await mcp("walk_graph", { node: "svc-payments", projection: "full", budget_tokens: budget, page: i });
        if (!p1._pagination?.exceeds) expect(Math.ceil(m.text.length / 4), `budget ${budget}, page ${i}`).toBeLessThanOrEqual(budget);
        nodes.push(...(JSON.parse(m.text) as { nodes: unknown[] }).nodes);
      }
      expect(nodes, `budget ${budget}`).toEqual(whole.nodes);
    }
    const b = await mcp("find_node", { text: "payment", budget_tokens: 400 });
    expect(Math.ceil(b.text.length / 4)).toBeLessThanOrEqual(400);
  });

  it("the server tells the agent which tool to use for each question", () => {
    const guide = client.getInstructions() ?? "";
    for (const h of ["find_node", "feature", "screen", "walk", "contract_of", "impact", "who_calls", "trace", "walk_graph"]) expect(guide).toContain(h);
  });
});

describe("Claude Code hook", () => {
  it("recognizes the current repo by the git directory", async () => {
    expect(await hook("hola, review the gateway")).toContain("Current repo: repo-shop");
  });

  it("without mentions or a known repo it injects nothing", async () => {
    expect(await hook("hello", tmpdir())).toBe("");
  });

  it("respects the 1500-token budget with a 5% margin", async () => {
    const prompts = [
      "trazá /checkout, POST /payments y /webhooks/pasarela; mirá svc-web, bff, payments, pasarela, tabla de pagos y checkout",
      "apps/bff/src/clients/payments.ts y /checkout",
      "payments",
    ];
    for (const p of prompts) {
      const text = await hook(p);
      expect(Math.ceil(text.length / 4), p).toBeLessThanOrEqual(Math.floor(1500 * 1.05));
    }
  });

  it("a broken brain does not block the prompt: exits 0 with no output", async () => {
    const r = await execute(["hook", "claude-code", "--root", join(root, "no-exists")], {}, root, async () =>
      JSON.stringify({ prompt: "/checkout", cwd: root }),
    );
    expect(r).toMatchObject({ code: 0, stdout: "" });
    expect(r.stderr).toContain("flowbrain hook:");
  });
});
