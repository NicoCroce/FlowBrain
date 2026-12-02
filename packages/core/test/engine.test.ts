import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import {
  findNode,
  compile,
  QueryError,
  outputsContext,
  contractOf,
  readInputs,
  walkGraph,
  stringifyCanonical,
  tokens,
  trace,
  type Context,
  type Contract,
  type Projection,
} from "../src/index.js";

const FIXTURE = resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/checkout");
const QUERIES = join(FIXTURE, "expected/queries");
const UPDATE = process.env.UPDATE_GOLDEN === "1";

let ctx: Context;
beforeAll(async () => {
  const entries = await readInputs(FIXTURE);
  const contracts = entries.contracts.map((c) => JSON.parse(c.content) as Contract);
  ctx = outputsContext(compile(entries), contracts);
});

async function golden(name: string, value: unknown) {
  const path = join(QUERIES, `${name}.json`);
  const current = stringifyCanonical(value);
  if (UPDATE) {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, current, "utf8");
  }
  expect(current).toBe(await readFile(path, "utf8"));
}

/** Golden cases: name → query. The same catalog is used by the tests of the other doors. */
export const CASES: Record<string, (c: Context) => unknown> = {
  "find-payments": (c) => findNode(c, { text: "payments" }),
  "find-fuzzy-pasarla": (c) => findNode(c, { text: "pasarla" }),
  "find-type-endpoint": (c) => findNode(c, { text: "POST", types: ["endpoint"] }),
  "walk-payments-depends-in": (c) => walkGraph(c, { node: "svc-payments", verbs: ["depends_on"], direction: "in" }),
  "walk-payments-depends-in-p2": (c) =>
    walkGraph(c, { node: "svc-payments", verbs: ["depends_on"], direction: "in", depth: 2 }),
  "walk-bff-relations": (c) => walkGraph(c, { node: "svc-bff", direction: "both", projection: "relations" }),
  "contract-bff": (c) => contractOf(c, { node: "svc-bff" }),
  "contract-payments-webhook": (c) => contractOf(c, { node: "svc-payments", endpoint: "POST /webhooks/gateway" }),
  "trace-checkout": (c) => trace(c, { from: "/checkout" }),
  "trace-checkout-to-table": (c) => trace(c, { from: "/checkout", to: "table-payments" }),
  "trace-file-client-payments": (c) => trace(c, { from: "apps/bff/src/clients/payments.ts" }),
  "full-payments-budget-300": (c) => walkGraph(c, { node: "svc-payments", projection: "full", budget_tokens: 300 }),
};

describe("golden of the four tools", () => {
  for (const [name, query] of Object.entries(CASES)) {
    it(name, async () => golden(name, query(ctx)));
  }
});

describe("acceptance criteria", () => {
  it("trace --from /checkout returns the 5 expected hops, with evidence and types", () => {
    const r = trace(ctx, { from: "/checkout" });
    expect(r.hops.map((s) => [s.depth, s.from, s.to, s.verb, s.data, s.confidence, s.evidence])).toEqual([
      [1, "svc-web", "svc-bff", "calls", "CheckoutRequest → CheckoutResponse", 0.5, "repo-shop:apps/web/src/api/checkout.ts#L9"],
      [2, "svc-bff", "svc-payments", "calls", "CreatePaymentRequest → Payment", 0.9, "repo-shop:apps/bff/src/clients/payments.ts#L11"],
      [3, "svc-payments", "ext-gateway", "calls", "ChargeGateway", 0.9, "repo-shop:apps/payments/src/clients/gateway.ts#L8"],
      [3, "svc-payments", "table-payments", "writes_to", "Payment", 0.9, "repo-shop:apps/payments/src/routes/payments.ts#L21"],
      [4, "ext-gateway", "svc-payments", "calls", "EventGateway → null", 1, "repo-shop:apps/payments/src/routes/webhooks.ts#L7"],
    ]);
    expect(r.truncated).toBe(false);
  });

  it("walk_graph svc-payments depends_on in: same sorted set in 10 runs", () => {
    const run = () => walkGraph(ctx, { node: "svc-payments", verbs: ["depends_on"], direction: "in" });
    const base = stringifyCanonical(run());
    expect(run().nodes.map((n) => n.id)).toEqual(["svc-payments", "ext-gateway", "svc-bff", "svc-bff:POST:/checkout"]);
    for (let i = 0; i < 10; i++) expect(stringifyCanonical(run())).toBe(base);
  });

  it("every tool respects budget_tokens with a 5% margin", () => {
    const projections: Projection[] = ["summary", "relations", "contract", "full"];
    const queries = (p: Projection, b: number) => [
      findNode(ctx, { text: "s", projection: p, budget_tokens: b }),
      walkGraph(ctx, { node: "svc-payments", direction: "both", depth: 3, projection: p, budget_tokens: b }),
      contractOf(ctx, { node: "svc-payments", projection: p, budget_tokens: b }),
      trace(ctx, { from: "/checkout", projection: p, budget_tokens: b }),
    ];
    for (const b of [200, 300, 500, 800, 1500, 3000]) {
      for (const p of projections) {
        for (const r of queries(p, b)) {
          expect(tokens(r), `${r.tool} ${p} budget=${b}`).toBeLessThanOrEqual(Math.floor(b * 1.05));
        }
      }
    }
  });

  it("trimming follows the order prose → endpoints → edges", () => {
    const full = walkGraph(ctx, { node: "svc-payments", projection: "full", budget_tokens: null });
    const t = tokens(full);
    const withoutProse = walkGraph(ctx, { node: "svc-payments", projection: "full", budget_tokens: t - 5 });
    expect(withoutProse.omitted).toEqual({ edges: 0, endpoints: 0, nodes: 0, prose: 1, hops: 0 });
    expect(withoutProse.nodes[0]!.endpoints).toBeDefined();
  });
});

describe("query errors", () => {
  it("nonexistent node and invalid parameters", () => {
    expect(() => walkGraph(ctx, { node: "svc-nothing" })).toThrow(QueryError);
    expect(() => walkGraph(ctx, { node: "svc-bff", depth: 0 })).toThrow(/depth/);
    expect(() => walkGraph(ctx, { node: "svc-bff", verbs: ["invoca_a"] })).toThrow(/unknown verb/);
    expect(() => contractOf(ctx, { node: "table-payments" })).toThrow(/requires a svc/);
    expect(() => trace(ctx, { from: "/no-exists" })).toThrow(/no endpoint matches/);
  });
});
