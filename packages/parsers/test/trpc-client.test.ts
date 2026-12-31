import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { callKey } from "@flowbrain/core";
import { index, writeIndex, type CallFields } from "../src/index.js";

/** The client side of tRPC (dec. 371): the route, what the code sends and what each hook gives, read from the chain. */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/trpc-client");
const page = (id: string, type: string, extra: string[] = []) => ["---", `id: ${id}`, `type: ${type}`, `name: ${id}`, `summary: ${id}.`, ...extra, "---", `# ${id}`].join("\n") + "\n";

describe("a tRPC client (fixtures/trpc-client)", () => {
  let brain: string;
  let by: Record<string, CallFields>;
  beforeAll(async () => {
    brain = await mkdtemp(join(tmpdir(), "brain-trpc-client-"));
    await mkdir(join(brain, "technology"), { recursive: true });
    await writeFile(join(brain, "technology/repo-trpc-client.md"), page("repo-trpc-client", "repo"));
    await writeFile(join(brain, "technology/svc-web.md"), page("svc-web", "svc", ["lives_in: [repo-trpc-client]", "entry_points:", "  startup: ."]));
    await writeIndex(brain, await index(ROOT, brain));
    const x = JSON.parse(await readFile(join(brain, "_build/extraction/repo-trpc-client.json"), "utf8")) as { fields: Record<string, CallFields>; pending: Array<{ evidence: string; reference: string }> };
    by = Object.fromEntries(x.pending.map((p) => [p.reference.replace(/\$\{[^}]*\}/, ""), x.fields[p.evidence] ?? x.fields[callKey(p.evidence, p.reference.split(" ")[0]!, p.reference)]!]));
  });
  afterAll(() => rm(brain, { recursive: true, force: true }));

  it("each procedure is a call to the route the server publishes, with the URL of its link", () => {
    expect(Object.keys(by).sort()).toEqual(["GET /api/health.ping", "GET /api/orders.count", "GET /api/orders.detail", "GET /api/orders.list", "GET /api/orders.search", "POST /api/orders.cancel", "POST /api/orders.create"]);
    for (const f of Object.values(by)) expect(f.router).toBe("AppRouter");
  });

  it("a query sends what its hook is given", () => {
    expect(by["GET /api/orders.list"]).toMatchObject({ sends: { shape: { search: "string", page: "number" } }, hook: { name: "useOrders", gives: "$result" } });
    expect(by["GET /api/orders.detail"]!.sends).toEqual({ type: "number" });
    expect(by["GET /api/health.ping"]!.sends!.shape).toEqual({});
  });

  it("two calls on one line keep each its own fields", () => {
    expect(by["GET /api/orders.count"]!.sends!.shape).toEqual({});
    expect(by["POST /api/orders.cancel"]!.hook).toEqual({ name: "useCancelOrder", gives: "$result" });
  });

  it("a mutation sends what `mutate` is given, in any file: what only some places send is optional", () => {
    expect(by["POST /api/orders.cancel"]!.sends!.shape).toEqual({ id: "number", "reason?": "string" });
  });

  it("it is followed through a renamed part of the hook's object, and a spread that has no type is named", () => {
    expect(by["POST /api/orders.create"]!.sends!.shape).toEqual({ "...": "rest", sku: "string", "quantity?": "number" });
  });

  it("the hook says what it gives: the output, the function that sends, or its own", () => {
    expect(by["POST /api/orders.create"]!.hook).toEqual({ name: "useCreateOrder", gives: { create: "$send", isPending: "boolean", total: "number" } });
    expect(by["GET /api/orders.detail"]!.hook).toEqual({ name: "useOrderDetail", gives: { order: "$data" } });
    // A request made along the way is not what the hook gives.
    expect(by["GET /api/orders.count"]!.hook).toEqual({ name: "useCancelOrder" });
  });

  it("a hook handed over without calling it is a call too, with what the screen gives it", () => {
    expect(by["GET /api/orders.search"]).toMatchObject({ sends: { shape: { text: "string" } }, hook: { name: "useSearch", gives: "$hook" } });
  });
});
