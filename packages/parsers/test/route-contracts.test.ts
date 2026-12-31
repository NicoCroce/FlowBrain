import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileDir, contractOf, loadContext, type Contract, type Context } from "@flowbrain/core";
import { index, writeIndex } from "../src/index.js";

/** What each endpoint receives and returns (dec. 370), read from its schemas and from what its handler sends. */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/route-contracts");
const page = (id: string, type: string, extra: string[] = []) => ["---", `id: ${id}`, `type: ${type}`, `name: ${id}`, `summary: ${id}.`, ...extra, "---", `# ${id}`].join("\n") + "\n";

describe("what an endpoint receives and returns (fixtures/route-contracts)", () => {
  let brain: string, contract: Contract, ctx: Context;
  beforeAll(async () => {
    brain = await mkdtemp(join(tmpdir(), "brain-route-contracts-"));
    await mkdir(join(brain, "technology"), { recursive: true });
    await writeFile(join(brain, "technology/repo-route-contracts.md"), page("repo-route-contracts", "repo"));
    await writeFile(join(brain, "technology/svc-orders.md"), page("svc-orders", "svc", ["lives_in: [repo-route-contracts]", "entry_points:", "  startup: ."]));
    const r = await index(ROOT, brain);
    await writeIndex(brain, r);
    await compileDir(brain);
    ctx = await loadContext(brain);
    contract = r.contracts.find((x) => x.svc === "svc-orders")!;
  });
  afterAll(() => rm(brain, { recursive: true, force: true }));
  const of = (method: string, path: string) => contract.endpoints.find((e) => e.method === method && e.path === path)!;

  it("the schema the handler parses is its input, with where it is declared", () => {
    expect(of("POST", "/orders")).toMatchObject({ request: "CreateOrderSchema", response: "Order", declared_in: { request: expect.stringMatching(/^repo-route-contracts:src\/.+#L\d+$/) } });
  });

  it("a schema given to a validator of the route is too, and a list says what it is of", () => {
    expect(of("POST", "/orders/checked")).toMatchObject({ request: "CreateOrderSchema", response: "Order[]" });
  });

  it("fields, optional ones, nested shapes and validations reach the contract", () => {
    expect(contract.types["CreateOrderSchema"]).toEqual({ email: "string", "note?": "string", "priority?": '"low" | "high"', lines: "LineSchema[]" });
    expect(contract.types["LineSchema"]).toEqual({ sku: "string", quantity: "number" });
    expect(contract.types["Order"]).toEqual({ id: "string", total: "number", paidAt: "Date | null" });
    expect(contract.rules!["CreateOrderSchema"]).toMatchObject({ email: ["email"], lines: ["min 1"] });
    expect(contract.rules!["LineSchema"]).toEqual({ sku: ["min 1"], quantity: ["int", "positive"] });
  });

  it("contract_of gives it whole: the shape, the ones it reaches and their validations", () => {
    const e = contractOf(ctx, { node: "svc-orders", endpoint: "POST /orders" }).nodes[0]!.endpoints![0]!;
    expect(e.request).toMatchObject({ name: "CreateOrderSchema", shape: { email: "string" }, types: { LineSchema: { sku: "string" } }, rules: { LineSchema: { quantity: ["int", "positive"] } } });
    const list = contractOf(ctx, { node: "svc-orders", endpoint: "POST /orders/checked" }).nodes[0]!.endpoints![0]!.response!;
    expect(list).toMatchObject({ name: "Order[]", shape: null, types: { Order: { id: "string" } } });
  });
});
