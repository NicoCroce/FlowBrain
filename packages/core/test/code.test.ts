import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { updateHeads, diffFiles, touchedSymbols, findNode, createContext, drift, parity, parityBetween, risk, type Graph, type GraphEdge, type GraphNode, commitOf, compile, walkGraph, viewerSymbols, QueryError, evaluate, readQuestions, outputsContext, feature, impactOf, readInputs, screen, whoCalls, walk, tokens, coverage, readChecks, type Context, type Contract } from "../src/index.js";

const FIXTURE = resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/checkout");

let ctx: Context;
let withoutIndex: Context;
let checkoutFiles: string[], checkoutExtraction: string, checkoutOutputs: ReturnType<typeof compile>, checkoutContracts: Contract[];
beforeAll(async () => {
  const base = await readInputs(FIXTURE);
  const pages = base.pages.map((p) =>
    p.path === "product/feat-checkout.md" ? { ...p, content: p.content.replace("verified: 2026-11-15\n", "verified: 2026-11-15\ncode:\n  - repo-shop:apps/bff/src\n") } : p,
  );
  pages.push({ path: "product/feat-cart.md", content: "---\nid: feat-cart\ntype: feat\nname: Carrito\nsummary: Arma el pedido.\ncode: [\"repo-shop:apps/web/src\"]\n---\n# Carrito\n" });
  const extraction = JSON.stringify({
    edges: [
      { data: null, from: "svc-web", endpoint: "svc-bff:POST:/checkout", evidence: "repo-shop:apps/web/src/api/checkout.ts#L8", to: "svc-bff", origin: "parser", verb: "calls" },
      { data: null, from: "svc-bff", endpoint: "svc-payments:POST:/payments", evidence: "repo-shop:apps/bff/src/clients/payments.ts#L11", to: "svc-payments", origin: "parser", verb: "calls" },
      { data: "Pago", from: "svc-bff", endpoint: null, evidence: "repo-shop:apps/bff/src/routes/checkout.ts#L16", to: "table-payments", origin: "parser", verb: "writes_to" },
    ],
    pending: [
      { candidates: [], from: "svc-web", evidence: "repo-shop:apps/web/src/api/checkout.ts#L30", reason: "dynamic base and no known endpoint matches GET /checkout", goal: null, reference: "GET ${base}/checkout", verb: "calls" },
      { candidates: [], from: "svc-web", evidence: "repo-shop:apps/web/src/api/checkout.ts#L40", reason: "URL without a recognizable path", goal: null, reference: "GET ${url}", verb: "calls" },
    ],
    repo: "repo-shop",
    services: [],
  });
  // A front screen (`/checkout`, drawn by `main`) that calls `confirmCheckout`.
  const files = base.files.map((a) => {
    const j = JSON.parse(a.content) as { files: Array<{ path: string; invokes?: unknown[] }>; screens?: unknown[] };
    const main = j.files.find((x) => x.path === "apps/web/src/main.tsx");
    if (!main) return a;
    main.invokes = [{ from: "main", file: "apps/web/src/api/checkout.ts", symbol: "confirmCheckout", line: 2 }];
    j.screens = [{ package: "apps/web", path: "/checkout", file: "apps/web/src/main.tsx", line: 1, component: { file: "apps/web/src/main.tsx", symbol: "main" }, wrappedIn: [] }];
    return { ...a, content: JSON.stringify(j) };
  });
  const entries = { ...base, pages: pages, files: files, extractions: [{ path: "_build/extraction/repo-shop.json", content: extraction }] };
  const contracts = base.contracts.map((c) => JSON.parse(c.content) as Contract);
  const outputs = compile(entries);
  ctx = outputsContext(outputs, contracts, { files: files.map((a) => a.content), extractions: [extraction] });
  [checkoutFiles, checkoutExtraction, checkoutOutputs, checkoutContracts] = [files.map((a) => a.content), extraction, outputs, contracts];
  withoutIndex = outputsContext(outputs, contracts);
});

const CLIENT_RISK = {
  notices: [],
  changes: ["createPayment @ repo-shop:apps/bff/src/clients/payments.ts#L10"],
  endpoints: ["svc-bff:POST:/checkout"],
  features: ["feat-cart", "feat-checkout"],
  index: {},
  callers: ["postCheckout @ repo-shop:apps/bff/src/routes/checkout.ts#L14"],
  reasons: ["reaches 1 endpoint", "reaches 1 screen", "reaches 2 features"],
  level: "medium",
  otherRepos: [],
  screens: ["svc-web:screen:/checkout"],
  tables: [],
  uses: [],
};

const CHECKOUT_SYMBOLS = [
  "CheckoutRequest repo-shop:apps/bff/src/routes/checkout.ts#L4 prefix",
  "CheckoutRequest repo-shop:apps/web/src/api/checkout.ts#L1 prefix",
  "CheckoutResponse repo-shop:apps/bff/src/routes/checkout.ts#L9 prefix",
  "confirmCheckout repo-shop:apps/web/src/api/checkout.ts#L8 contains",
  "postCheckout repo-shop:apps/bff/src/routes/checkout.ts#L14 contains",
];

const EXPECTED_FINE = [
  "feat-cart calls svc-bff:POST:/checkout · parser repo-shop:apps/web/src/api/checkout.ts#L8",
  "feat-cart depends_on feat-checkout · parser repo-shop:apps/web/src/api/checkout.ts#L8",
  "feat-checkout calls svc-payments:POST:/payments · parser repo-shop:apps/bff/src/clients/payments.ts#L11",
  "feat-checkout writes_to table-payments · parser repo-shop:apps/bff/src/routes/checkout.ts#L16",
  "svc-bff:POST:/checkout calls svc-payments:POST:/payments · parser repo-shop:apps/bff/src/clients/payments.ts#L11",
  "svc-bff:POST:/checkout implements feat-checkout · parser repo-shop:apps/bff/src/routes/checkout.ts#L14",
  "svc-bff:POST:/checkout writes_to table-payments · parser repo-shop:apps/bff/src/routes/checkout.ts#L16",
  "svc-web:screen:/checkout calls svc-bff:POST:/checkout · parser repo-shop:apps/web/src/api/checkout.ts#L8",
  "svc-web:screen:/checkout implements feat-cart · parser repo-shop:apps/web/src/main.tsx",
];

describe("code queries", () => {
  it("drift: calls no endpoint serves and endpoints without calls, with what could not be measured", () => {
    const r = drift(ctx, {}) as { callsWithoutEndpoint: unknown[]; endpointsWithoutDetectedCalls: Array<{ endpoint: string }>; indexedConsumers: Record<string, string[]>; notices: string[] };
    // The path exists, but with another method.
    expect(r.callsWithoutEndpoint).toEqual([{ from: "svc-web", call: "GET ${base}/checkout", ev: "repo-shop:apps/web/src/api/checkout.ts#L30", existsWithOtherMethod: ["svc-bff:POST:/checkout"] }]);
    expect(r.indexedConsumers).toEqual({ "svc-bff": ["svc-web"], "svc-payments": ["svc-bff"] });
    // All the fixture's endpoints have someone who calls them (the webhook, an external one from a curated page).
    expect(r.endpointsWithoutDetectedCalls.map((e) => e.endpoint)).toEqual([]);
    expect(r.notices[0]).toContain("1 calls with a URL built at runtime");
    expect(() => drift(ctx, { node: "table-payments" })).toThrow(QueryError);
  });

  it("drift: an endpoint marked as unused on purpose (not-product.yaml) is not drift and goes apart (dec. 232)", () => {
    const n = (id: string, type: GraphNode["type"], attributes: Record<string, unknown> = {}): GraphNode => ({ updated: null, aliases: [], attributes: attributes, status: "active", id, name: id, origin: "parser", page: null, summary: null, technology: [], type: type, verified: null });
    const e = (from: string, verb: GraphEdge["verb"], until: string, endpoint: string | null = null): GraphEdge => ({ confidence: 0.9, data: null, from: from, endpoint, status: "active", evidence: null, to: until, origin: "parser", verb: verb });
    const eps = ["GET:/x", "GET:/y", "POST:/hook"].map((k) => n(`svc-a:${k}`, "endpoint", { method: k.split(":")[0], path: k.split(":")[1], evidence: `repo-a:src/${k.split("/")[1]}.ts#L1` }));
    const g: Graph = { version: 1, nodes: [n("svc-a", "svc"), n("svc-b", "svc"), ...eps], edges: [...eps.map((x) => e("svc-a", "contains", x.id)), e("svc-b", "calls", "svc-a", "svc-a:GET:/x")] };
    // The fixture's code index: this small graph only needs there to be one.
    const c: Context = { ...createContext(g, [], new Map()), code: ctx.code! };
    type R = { endpointsWithoutDetectedCalls: Array<{ endpoint: string }>; intentionallyUnused?: Array<{ endpoint: string; ev: string; nobodyCallsIt: boolean }>; notices: string[] };
    const before = drift(c, { budget_tokens: null }) as unknown as R;
    expect(before.endpointsWithoutDetectedCalls.map((x) => x.endpoint)).toEqual(["svc-a:GET:/y", "svc-a:POST:/hook"]);
    expect(before).not.toHaveProperty("intentionallyUnused");
    // File marks do not count; endpoint ones do (also the context's, as the MCP reads them).
    const marks = [{ entry: "svc-a:POST:/hook", reason: "unused" as const }, { entry: "svc-a:GET:/x", reason: "unused" as const }, { entry: "repo-a:src", reason: "script" as const }];
    for (const r of [drift(c, { budget_tokens: null, notProduct: marks }), drift({ ...c, notProduct: marks }, { budget_tokens: null })] as unknown as R[]) {
      expect(r.endpointsWithoutDetectedCalls.map((x) => x.endpoint)).toEqual(["svc-a:GET:/y"]);
      expect(r.intentionallyUnused).toEqual([{ endpoint: "svc-a:GET:/x", ev: "repo-a:src/x.ts#L1", nobodyCallsIt: false }, { endpoint: "svc-a:POST:/hook", ev: "repo-a:src/hook.ts#L1", nobodyCallsIt: true }]);
      expect(r.notices.join(" ")).toContain("marked them as unused on purpose");
    }
  });

  it("drift: an ambiguous call lists the candidate endpoints, not how many there are", () => {
    const j = JSON.parse(checkoutExtraction) as { pending: unknown[] };
    j.pending.push({ candidates: [{ endpoint: "svc-bff:POST:/checkout", to: "svc-bff" }, { endpoint: "svc-bff:POST:/checkout/{id}", to: "svc-bff" }], from: "svc-web", evidence: "repo-shop:apps/web/src/api/checkout.ts#L50", reason: "several endpoints match", goal: null, reference: "POST ${base}/checkout/{id}", verb: "calls" });
    const c = outputsContext(checkoutOutputs, checkoutContracts, { files: checkoutFiles, extractions: [JSON.stringify(j)] });
    const r = drift(c, { budget_tokens: null }) as { ambiguousCalls: unknown[] };
    expect(r.ambiguousCalls).toEqual([{ from: "svc-web", call: "POST ${base}/checkout/{id}", ev: "repo-shop:apps/web/src/api/checkout.ts#L50", candidates: ["svc-bff:POST:/checkout", "svc-bff:POST:/checkout/{id}"] }]);
  });

  it("drift between brains: what another brain serves is not drift, and an endpoint that another brain calls has a consumer", () => {
    const L30 = "repo-shop:apps/web/src/api/checkout.ts#L30";
    type R = { callsWithoutEndpoint: unknown[]; handledInOtherBrains: unknown[]; disputedAcrossBrains?: unknown[]; connectedTo: string[]; indexedConsumers: Record<string, string[]>; endpointsWithoutDetectedCalls: Array<{ endpoint: string }>; notices: string[] };
    const empty = { neighbors: ["other"], outgoing: new Map(), incoming: new Map(), disputed: new Map() };
    // The call nobody here serves is served by an endpoint of another brain: it leaves "without endpoint".
    const r = drift(ctx, { cross: { ...empty, outgoing: new Map([[L30, { brain: "other", endpoint: "svc-x:GET:/checkout" }]]), incoming: new Map([["svc-payments:POST:/payments", new Set(["other/svc-app"])]]) } }) as unknown as R;
    expect(r.callsWithoutEndpoint).toEqual([]);
    expect(r.connectedTo).toEqual(["other"]);
    expect(r.handledInOtherBrains).toEqual([{ brain: "other", calls: 1, endpoints: 1, examples: [{ call: "GET ${base}/checkout", endpoint: "svc-x:GET:/checkout", ev: L30 }] }]);
    // Whoever calls from another brain counts as a consumer, with its brain in front.
    expect(r.indexedConsumers["svc-payments"]).toEqual(["other/svc-app", "svc-bff"]);
    // With nobody serving it in any brain, it is still drift, and it says where it was searched.
    const only = drift(ctx, { cross: empty }) as unknown as R;
    expect(only.callsWithoutEndpoint).toHaveLength(1);
    expect(only.handledInOtherBrains).toEqual([]);
    expect(only.notices.join(" ")).toContain("served neither by this brain nor by other");
    // It matches endpoints of two brains: it is neither drift nor joined; it goes apart, with the candidates.
    const disputedResult = drift(ctx, { cross: { ...empty, disputed: new Map([[L30, ["a/svc-a:GET:/checkout", "b/svc-b:GET:/checkout"]]]) } }) as unknown as R;
    expect(disputedResult.callsWithoutEndpoint).toEqual([]);
    expect(disputedResult.disputedAcrossBrains).toEqual([{ from: "svc-web", call: "GET ${base}/checkout", ev: L30, candidates: ["a/svc-a:GET:/checkout", "b/svc-b:GET:/checkout"] }]);
    // Without communication with anyone, it says why everything shows up as without endpoint.
    expect((drift(ctx, { cross: { ...empty, neighbors: [] } }) as unknown as R).notices.join(" ")).toContain("has no active communication with any other");
    // Without `cross` (a single brain) the answer does not change shape.
    expect(drift(ctx, {})).not.toHaveProperty("handledInOtherBrains");
  });

  it("walk between brains: a crossing that cannot be followed is flagged by the step that calls", () => {
    const outgoing = new Map([["repo-shop:apps/web/src/api/checkout.ts#L9", { brain: "other", endpoint: "svc-x:POST:/checkout" }]]);
    type R = { steps: Array<{ symbol: string; touches?: string[]; notice?: string; brain?: string }>; notices: string[] };
    const withIt = (notFollowed: "uncompiled" | "no_walk") => (walk(ctx, { from: "confirmCheckout", budget_tokens: null, cross: { outgoing: outgoing, follow: () => ({ notFollowed: notFollowed }) } }) as unknown as R).steps.find((x) => x.symbol === "confirmCheckout")!;
    // The brain that serves it is not compiled: the touch stays and the step says what is over there is unknown.
    const withoutCompile = withIt("uncompiled");
    expect(withoutCompile.touches).toContain("calls other/svc-x:POST:/checkout");
    expect(withoutCompile.notice).toBe("calls other/svc-x:POST:/checkout, but brain other could not be loaded (not compiled): what that endpoint executes there is unknown, not empty");
    expect(withIt("no_walk").notice).toContain("its flow could not be walked in brain other");
    // When it is followed, there is no notice and the steps of the other brain are labeled.
    const followed = walk(ctx, { from: "confirmCheckout", budget_tokens: null, cross: { outgoing: outgoing, follow: () => ({ steps: [{ n: 0, symbol: "charge", ev: "repo-x:src/main.ts#L1", layer: "no_layer", depth: 1 }] }) } }) as unknown as R;
    expect(followed.steps.find((x) => x.symbol === "confirmCheckout")).not.toHaveProperty("notice");
    expect(followed.steps.find((x) => x.symbol === "charge")).toMatchObject({ brain: "other" });
  });

  it("drift compares the fields of a call that another brain serves, with that brain's contract", () => {
    const L8 = "repo-shop:apps/web/src/api/checkout.ts#L8";
    const L30 = "repo-shop:apps/web/src/api/checkout.ts#L30";
    type R = { fields: { joinedCalls: number; compared: number; notComparable: Array<{ side: string; reason: string; calls: number }> }; mismatchedFields: Array<Record<string, unknown>>; notices: string[] };
    // The old index (without `fields`) does not compare: it says so and asks to reindex.
    const old = drift(ctx, { budget_tokens: null }) as unknown as R;
    expect(old.fields.compared).toBe(0);
    expect(old.notices.join(" ")).toContain("the index of repo-shop does not include call fields");
    const extraction = JSON.stringify({
      ...JSON.parse(checkoutExtraction),
      fields: {
        [L8]: { sends: { type: "CheckoutRequest", shape: { cartId: "string", paymentMethod: "string" } }, expects: { type: "Confirmation", shape: { orderId: "string", status: "string", receipt: "string" } } },
        [L30]: { query: { type: "Filter", shape: { from: "string" } }, expects: { type: "Summary", shape: { total: "number", "items?": "unknown[]" } } },
      },
    });
    const fresh = outputsContext(checkoutOutputs, checkoutContracts, { files: checkoutFiles, extractions: [extraction] });
    const empty = { neighbors: ["other"], incoming: new Map(), disputed: new Map() };
    const outgoing = new Map([[L30, { brain: "other", endpoint: "svc-x:GET:/checkout" }]]);
    const contract = { ev: "repo-other:src/checkout.ts#L5", request: null, response: "SummaryDto | Empty", query: "FilterDto", types: { SummaryDto: { total: "number" }, Empty: { ok: "boolean" }, FilterDto: { from: "string", to: "string" } } };
    const r = drift(fresh, { budget_tokens: null, cross: { ...empty, outgoing: outgoing, contractOf: (c, e) => (c === "other" && e === "svc-x:GET:/checkout" ? contract : null) } }) as unknown as R;
    // In this brain (L8, against the bff's contract) and in the other (L30, against the contract `contractOf` gives).
    expect(r.fields).toMatchObject({ joinedCalls: 3, compared: 2 });
    expect(r.mismatchedFields).toEqual([
      { call: "GET ${base}/checkout", ev: L30, endpoint: "svc-x:GET:/checkout", brain: "other", evEndpoint: contract.ev, query: { front: "Filter", back: "FilterDto", requiredButNotSent: ["to"] }, response: { front: "Summary", back: "SummaryDto | Empty", optionalButMissing: ["items"] } },
      { call: "POST /checkout", ev: L8, endpoint: "svc-bff:POST:/checkout", evEndpoint: "repo-shop:apps/bff/src/routes/checkout.ts#L14", response: { front: "Confirmation", back: "CheckoutResponse", expectedButMissing: ["receipt"] } },
    ]);
    // The bff's call to the payments service has no registered fields: it is not compared, and it says so.
    expect(r.fields.notComparable.find((n) => n.side === "body")).toMatchObject({ reason: "unknown body sent by the call", calls: 1 });
    // Without the other brain's contract, that call is not compared: it is not a match.
    const without = drift(fresh, { budget_tokens: null, cross: { ...empty, outgoing: outgoing } }) as unknown as R;
    expect(without.fields.compared).toBe(1);
    expect(without.fields.notComparable.map((n) => n.reason)).toContain("the endpoint contract in other was not loaded");
    expect(without.notices.join(" ")).not.toContain("does not include call fields");
  });

  it("risk: from a diff to the methods that change, who calls them and what ends up reached", () => {
    const diff = ["diff --git a/apps/bff/src/clients/payments.ts b/apps/bff/src/clients/payments.ts", "--- a/apps/bff/src/clients/payments.ts", "+++ b/apps/bff/src/clients/payments.ts", "@@ -11,2 +11,3 @@ export async function createPayment", "-  old", "+  new", "+  other"].join("\n");
    expect(diffFiles(diff)).toEqual([{ path: "apps/bff/src/clients/payments.ts", ranges: [[11, 13]] }]);
    expect(risk(ctx, { diff })).toEqual(CLIENT_RISK);
    // Touching the method that writes to a table raises the level; a file that is not in the index is reported.
    const r = risk(ctx, { files: ["apps/bff/src/routes/checkout.ts", "docs/LEEME.md"], repo: "repo-shop" }) as { level: string; reasons: string[]; tables: string[]; notices: string[] };
    expect(r.level).toBe("high");
    expect(r.reasons[0]).toBe("changes code that writes to table-payments");
    expect(r.tables).toEqual(["writes_to table-payments"]);
    expect(r.notices).toContain("files outside the index (their reach could not be measured): docs/LEEME.md");
    expect(() => risk(ctx, {})).toThrow(QueryError);
  });

  it("risk follows a changed type or constant to those who use them", () => {
    const diffOf = (path: string, from: number, n: number) => [`--- a/${path}`, `+++ b/${path}`, `@@ -${from},${n} +${from},${n} @@`, "+x"].join("\n");
    // The interface `PagoCreado` (L5-8) is used by `createPayment`, which calls `postCheckout`, which serves the checkout endpoint.
    const r = risk(ctx, { diff: diffOf("apps/bff/src/clients/payments.ts", 6, 1) }) as typeof CLIENT_RISK;
    expect(r.changes).toEqual(["PaymentCreated @ repo-shop:apps/bff/src/clients/payments.ts#L5"]);
    expect(r.uses).toEqual(["PaymentCreated ← createPayment @ repo-shop:apps/bff/src/clients/payments.ts#L10"]);
    expect(r.callers).toEqual(["createPayment @ repo-shop:apps/bff/src/clients/payments.ts#L10", "postCheckout @ repo-shop:apps/bff/src/routes/checkout.ts#L14"]);
    expect(r.endpoints).toEqual(["svc-bff:POST:/checkout"]);
    expect(r.screens).toEqual(["svc-web:screen:/checkout"]);
    expect(r.level).toBe("medium");
    expect(r.notices).toEqual([]);
    // A constant (`PAYMENT_SVC_URL`, L3) the same.
    const c = risk(ctx, { diff: diffOf("apps/bff/src/clients/payments.ts", 3, 1) }) as typeof CLIENT_RISK;
    expect(c.changes).toEqual(["PAYMENT_SVC_URL @ repo-shop:apps/bff/src/clients/payments.ts#L3"]);
    expect(c.endpoints).toEqual(["svc-bff:POST:/checkout"]);
    // A constant used only by loose code (`router.post(…)`) says so, instead of staying mute.
    const s = risk(ctx, { diff: diffOf("apps/bff/src/routes/checkout.ts", 19, 1) }) as typeof CLIENT_RISK;
    expect(s.changes).toEqual(["router @ repo-shop:apps/bff/src/routes/checkout.ts#L19"]);
    expect(s.notices).toEqual(["types or constants no indexed symbol names (if used, it is outside the analyzed code: another repo, templates, text or reflection): router"]);
    // An import falls in no symbol.
    expect((risk(ctx, { diff: diffOf("apps/bff/src/routes/checkout.ts", 2, 1) }) as typeof CLIENT_RISK).notices[0]).toMatch(/^changes outside any symbol/);
  });

  it("risk warns when the index does not record type uses (indexed with an earlier version)", () => {
    const old = checkoutFiles.map((c) => {
      const j = JSON.parse(c) as { files: Array<{ references?: unknown }> };
      for (const a of j.files) delete a.references;
      return JSON.stringify(j);
    });
    const v = outputsContext(checkoutOutputs, checkoutContracts, { files: old, extractions: [checkoutExtraction] });
    const r = risk(v, { diff: ["--- a/apps/bff/src/clients/payments.ts", "+++ b/apps/bff/src/clients/payments.ts", "@@ -6,1 +6,1 @@", "+x"].join("\n") }) as typeof CLIENT_RISK;
    expect(r.changes).toEqual(["PaymentCreated @ repo-shop:apps/bff/src/clients/payments.ts#L5"]);
    expect(r.endpoints).toEqual([]);
    expect(r.notices).toEqual(["the index of repo-shop does not record who uses types and constants (indexed before they were recorded, or its parser does not follow them): run `flowbrain index` and `flowbrain compile` to follow them"]);
  });

  it("touchedSymbols: a class counts only if the change falls outside its methods", () => {
    const symbols = [
      { name: "Service", type: "class", line: 1, end: 20 },
      { name: "Service.create", type: "method", line: 5, end: 10 },
      { name: "Status", type: "enum", line: 22, end: 25 },
      { name: "Payment", type: "model", line: 30 },
    ];
    expect(touchedSymbols(symbols, [[6, 7]]).map((s) => s.name)).toEqual(["Service.create"]);
    expect(touchedSymbols(symbols, [[3, 3]]).map((s) => s.name)).toEqual(["Service"]);
    expect(touchedSymbols(symbols, [[9, 12]]).map((s) => s.name)).toEqual(["Service", "Service.create"]);
    expect(touchedSymbols(symbols, [[23, 23]]).map((s) => s.name)).toEqual(["Status"]);
    expect(touchedSymbols(symbols, []).map((s) => s.name)).toEqual(["Service", "Service.create", "Status"]);
  });

  it("find_node finds code symbols, with file and line, and text inside names and pages", () => {
    const sim = (text: string, extra: Record<string, unknown> = {}) => (findNode(ctx, { text: text, ...extra }) as { symbols?: Array<{ symbol: string; ev: string; match: string }> }).symbols?.map((x) => `${x.symbol} ${x.ev} ${x.match}`);
    expect(sim("postCheckout")).toEqual(["postCheckout repo-shop:apps/bff/src/routes/checkout.ts#L14 exact"]);
    expect(sim("create")).toEqual([
      "CreatePaymentRequest repo-shop:apps/payments/src/routes/payments.ts#L28 prefix",
      "createPayment repo-shop:apps/bff/src/clients/payments.ts#L10 prefix",
      "PaymentCreated repo-shop:apps/bff/src/clients/payments.ts#L5 contains",
    ]);
    expect(sim("Checkout", { types: ["symbol"] })).toEqual(CHECKOUT_SYMBOLS);
    // Filtering by a node type leaves out the symbols; without a code index there is no field.
    expect(sim("postCheckout", { types: ["svc"] })).toBeUndefined();
    expect((findNode(withoutIndex, { text: "postCheckout" }) as { symbols?: unknown }).symbols).toBeUndefined();
    // With a small budget the symbols are trimmed and it says how many.
    const short = findNode(ctx, { text: "Checkout", types: ["symbol"], budget_tokens: 120 }) as { symbols: unknown[]; omittedSymbols?: number; truncated: boolean };
    expect(short.truncated).toBe(true);
    expect(short.symbols.length + short.omittedSymbols!).toBe(CHECKOUT_SYMBOLS.length);
    expect(tokens(short)).toBeLessThanOrEqual(120);
    // Summary text: "orquesta" is in no name.
    expect(findNode(ctx, { text: "orquesta" }).nodes.map((n) => `${n.id} ${n.match}`)).toEqual(["svc-bff text"]);
  });

  it("fine relations in the graph: endpoint, screen and feature with what they touch and call", () => {
    const FINE = new Set(["endpoint", "screen", "feat"]);
    const fine = ctx.graph.edges
      .filter((e) => FINE.has(ctx.node.get(e.from)!.type) && e.verb !== "navigates_to")
      .map((e) => `${e.from} ${e.verb} ${e.endpoint ?? e.to} · ${e.origin} ${e.evidence}`);
    expect(fine).toEqual(EXPECTED_FINE);
    // From the table backward you reach the endpoint that writes it, the screen that calls it and the features.
    const r = walkGraph(ctx, { node: "table-payments", verbs: ["depends_on"], direction: "in", depth: 3 });
    expect(r.nodes.map((n) => n.id)).toEqual(expect.arrayContaining(["svc-bff:POST:/checkout", "svc-web:screen:/checkout", "feat-checkout", "feat-cart"]));
  });

  it("walk from an endpoint: the method that serves it and what each step touches", () => {
    const r = walk(ctx, { from: "POST /checkout" }) as { handler: string; steps: Array<{ n: number; symbol: string; ev: string; touches?: string[] }> };
    expect(r.handler).toBe("postCheckout @ repo-shop:apps/bff/src/routes/checkout.ts#L14");
    expect(r.steps).toEqual([
      // From the endpoint: it is 0 and its method, 1 (dec. 281); `n` is the indentation of the tree.
      { n: 0, symbol: "postCheckout", ev: "repo-shop:apps/bff/src/routes/checkout.ts#L14", layer: "entry", depth: 1, touches: ["writes_to table-payments"] },
      { n: 1, symbol: "createPayment", ev: "repo-shop:apps/bff/src/clients/payments.ts#L10", layer: "data", depth: 2, touches: ["calls svc-payments:POST:/payments"] },
    ]);
  });

  it("end-to-end screen: component, feature, calls to the back and the walk that crosses over HTTP", () => {
    const r = screen(ctx, { path: "/checkout", budget_tokens: null });
    expect(r).toMatchObject({ id: "svc-web:screen:/checkout", component: "main @ repo-shop:apps/web/src/main.tsx#L1", features: ["feat-cart"], callsBackend: ["svc-bff:POST:/checkout"] });
    // The screen → feature relation stays in the graph and in the feature's query.
    expect(ctx.graph.edges.filter((e) => e.verb === "implements" && e.from === "svc-web:screen:/checkout").map((e) => `${e.to} ${e.evidence}`)).toEqual(["feat-cart repo-shop:apps/web/src/main.tsx"]);
    expect(feature(ctx, { id: "feat-cart", budget_tokens: null }).screens).toEqual([{ screen: "svc-web:screen:/checkout", path: "/checkout", component: "repo-shop:apps/web/src/main.tsx#main", callsBackend: ["svc-bff:POST:/checkout"] }]);
    expect(r.walk.map((p) => `${p.n} ${p.symbol}${p.via ? ` (${p.via})` : ""}`)).toEqual([
      "0 main",
      "1 confirmCheckout",
      "2 postCheckout (over HTTP: svc-bff:POST:/checkout)",
      "3 createPayment",
    ]);
    expect(r.notices[0]).toMatch(/no known screen leads here/);
    // `walk` accepts the screen, and a front path that is not an endpoint.
    expect(walk(ctx, { from: "screen /checkout", budget_tokens: null })).toMatchObject({ start: "svc-web:screen:/checkout" });
    expect(() => screen(ctx, { path: "/nothing" })).toThrow(QueryError);
  });

  it("control `reaches`: the screen still reaches the call that was verified by hand", () => {
    const { controls: controls } = readChecks(
      [
        "controls:",
        '  - { type: reaches, screen: "/checkout", method: POST, path: "/checkout" }',
        '  - { type: reaches, screen: "/checkout", method: DELETE, path: "/checkout" }',
        '  - { type: reaches, screen: "/nothing", method: POST, path: "/checkout" }',
      ].join("\n"),
    );
    expect(controls).toHaveLength(3);
    const r = coverage(ctx, { controls: controls });
    expect(r.controls.fail.map((c) => `${c.screen} ${c.method}`)).toEqual(["/checkout DELETE", "/nothing POST"]);
  });

  it("screen with spaces in the path (React Navigation names screens with spaces)", () => {
    expect(() => screen(ctx, { path: "/mi account" })).toThrow(/there is no screen with the route \/mi account$/);
  });

  it("who_calls climbs through the invocations and says which endpoints and features it reaches", () => {
    const r = whoCalls(ctx, { symbol: "createPayment" });
    expect(r.calls).toEqual([{ depth: 1, layer: "entry", who: "postCheckout @ repo-shop:apps/bff/src/routes/checkout.ts#L15", calls: "createPayment" }]);
    expect(r.endpoints).toEqual(["svc-bff:POST:/checkout"]);
    expect(r.features).toEqual(["feat-checkout"]);
    expect(r.consumersOfThoseEndpoints).toEqual(["feat-cart"]);
    expect(r.byHttp).toEqual([{ endpoint: "svc-bff:POST:/checkout", who: "confirmCheckout @ repo-shop:apps/web/src/api/checkout.ts#L8" }]);
  });

  it("symbols for the viewer: each with its type, who calls it and the endpoint it serves; a JS or TS useX is a hook", () => {
    const c = viewerSymbols(ctx)!;
    const sims = c.files.flatMap(([a, xs]) => xs.map(([n, t]) => ({ id: `${a}#${n}`, t })));
    const i = (id: string) => sims.findIndex((x) => x.id === id);
    const payment = i("repo-shop:apps/bff/src/clients/payments.ts#createPayment"), post = i("repo-shop:apps/bff/src/routes/checkout.ts#postCheckout");
    expect(c.call).toContainEqual([payment, post, 15]);
    expect(c.handler).toContainEqual([post, "svc-bff:POST:/checkout"]);
    expect(viewerSymbols(withoutIndex)).toBeNull();
    // Unresolved calls reach the viewer (its gaps in the chain, like traceability over MCP).
    const withGap = viewerSymbols(outputsContext(checkoutOutputs, checkoutContracts, {
      files: [JSON.stringify({ repo: "r", files: [{ path: "src/a.ts", symbols: [{ name: "a", type: "function", line: 1 }], unresolved: [{ from: "a", line: 3, call: "x.hacer", reason: "receptor sin tipo" }] }] })],
      extractions: [],
    }))!;
    expect(withGap.unresolved).toEqual([["r:src/a.ts", 3, "x.hacer", "receptor sin tipo"]]);
    const hooks = viewerSymbols(outputsContext(checkoutOutputs, checkoutContracts, {
      files: [JSON.stringify({ repo: "r", files: [
        { path: "src/useCart.ts", symbols: [{ name: "useCart", type: "function", line: 1 }, { name: "user", type: "function", line: 5 }] },
        { path: "app/Use.php", symbols: [{ name: "useCart", type: "function", line: 1 }] },
      ] })],
      extractions: [],
    }))!;
    expect(hooks.files.map(([a, xs]) => [a, xs.map((x) => x[1])])).toEqual([["r:app/Use.php", ["function"]], ["r:src/useCart.ts", ["hook", "function"]]]);
  });

  it("impact of a table: features by level with the why and which methods touch it", () => {
    const r = impactOf(ctx, { piece: "table-payments" }) as unknown as { features: Array<{ id: string; depth: number; because: string }>; touchedBy: Array<{ who: string; verb: string }> };
    expect(r.features.map((f) => `${f.depth} ${f.id}: ${f.because}`)).toEqual(["1 feat-checkout: writes to table-payments", "2 feat-cart: uses feat-checkout, which writes to table-payments"]);
    expect(r.touchedBy).toEqual([{ verb: "writes_to", who: "postCheckout @ repo-shop:apps/bff/src/routes/checkout.ts#L14", ev: "repo-shop:apps/bff/src/routes/checkout.ts#L16" }]);
    // A code symbol delegates to who_calls.
    expect(impactOf(ctx, { piece: "createPayment" })).toMatchObject({ endpoints: ["svc-bff:POST:/checkout"] });
  });

  it("feature by suffix or name, with the method that serves each endpoint", () => {
    const r = feature(ctx, { id: "checkout" }) as { id: string; exposes: unknown[]; usedBy: string[] };
    expect(r.id).toBe("feat-checkout");
    expect(r.exposes).toEqual([{ endpoint: "svc-bff:POST:/checkout", handler: "postCheckout @ repo-shop:apps/bff/src/routes/checkout.ts#L14" }]);
    expect(r.usedBy).toEqual(["feat-cart"]);
    expect(() => feature(ctx, { id: "chekout" })).toThrow(/no such feature/);
  });

  it("respects the budget and warns when it trims; without a code index, a clear error", () => {
    for (const r of [feature(ctx, { id: "checkout", budget_tokens: 120 }), whoCalls(ctx, { symbol: "createPayment", budget_tokens: 120 })]) {
      expect(tokens(r)).toBeLessThanOrEqual(Math.ceil(120 * 1.05) + 60);
    }
    expect(() => walk(withoutIndex, { from: "POST /checkout" })).toThrow(QueryError);
    expect(() => whoCalls(ctx, { symbol: "noExists" })).toThrow(/no such symbol/);
  });
  it("warns when the clone advanced since it was indexed (HEAD read from .git, even with packed-refs)", async () => {
    const brain = await mkdtemp(join(tmpdir(), "brain-head-"));
    const git = join(brain, "clon/.git");
    await mkdir(join(git, "refs/heads"), { recursive: true });
    await writeFile(join(git, "HEAD"), "ref: refs/heads/main\n");
    await writeFile(join(git, "packed-refs"), `# pack-refs\n${"a".repeat(40)} refs/heads/main\n`);
    expect(await commitOf(join(brain, "clon"))).toBe("a".repeat(40));
    const ix = { ...ctx.code!, commits: { "repo-shop": "a".repeat(40) }, roots: { "repo-shop": "clon" }, current: {} };
    const c = { ...ctx, code: ix };
    await updateHeads(ix, brain);
    expect(walk(c, { from: "POST /checkout" }).notices).toEqual([]);
    await writeFile(join(git, "refs/heads/main"), `${"b".repeat(40)}\n`);
    await updateHeads(ix, brain);
    expect(walk(c, { from: "POST /checkout" }).notices).toEqual([
      "outdated index: repo-shop was indexed at aaaaaaaaaaaa and the clone is at bbbbbbbbbbbb; lines may not match (run `flowbrain index` and `flowbrain compile`)",
    ]);
  });
  it("evaluate counts hits per tool: expected texts, forbidden ones and expected errors", () => {
    const questions = readQuestions(JSON.stringify({ questions: [
      { id: "a", question: "¿Qué ejecuta POST /checkout?", tool: "walk", args: { from: "POST /checkout" }, expects: ["postCheckout", "writes_to table-payments"] },
      { id: "b", tool: "who_calls", args: { symbol: "createPayment" }, expects: ["postCheckout @"], notExpected: ["feat-inexistente"] },
      { id: "c", tool: "walk", args: { from: "POST /checkout" }, expects: ["table-inexistente", "postCheckout"] },
      { id: "d", tool: "who_calls", args: { symbol: "NoExists.method" }, error: true },
    ] }));
    const r = evaluate(ctx, questions);
    expect(r).toMatchObject({ total: 4, hits: 3, percentage: 75, coverage: 80, byTool: { who_calls: { total: 2, hits: 2 }, walk: { total: 2, hits: 1 } } });
    // What the evaluation does not measure stays in plain sight.
    expect(r.noQuestions).toEqual(["architecture", "contract_of", "drift", "feature", "fidelity", "find_node", "impact", "infra", "parity", "path", "risk", "screen", "trace", "walk_graph"]);
    expect(r.failed).toEqual([{ id: "c", question: "c", tool: "walk", ok: false, missing: ["table-inexistente"], extra: [] }]);
    expect(() => readQuestions('[{"id":"x","tool":"other","args":{}}]')).toThrow(/unknown tool/);
  });
  it("walk from the front crosses over HTTP to the back method that serves the endpoint", () => {
    const r = walk(ctx, { from: "confirmCheckout" }) as { steps: Array<{ n: number; symbol: string; touches?: string[]; via?: string }> };
    expect(r.steps.map((p) => `${p.n} ${p.symbol}${p.via ? ` (${p.via})` : ""}`)).toEqual([
      "0 confirmCheckout",
      "1 postCheckout (over HTTP: svc-bff:POST:/checkout)",
      "2 createPayment",
    ]);
    expect(r.steps[0]!.touches).toEqual(["calls svc-bff:POST:/checkout"]);
  });
});

describe("parity of a migration", () => {
  const node = (id: string, type: GraphNode["type"], attributes: Record<string, unknown> = {}): GraphNode => ({ updated: null, aliases: [], attributes: attributes, status: "active", id, name: id, origin: "parser", page: null, summary: null, technology: [], type: type, verified: null });
  const edge = (from: string, verb: GraphEdge["verb"], until: string): GraphEdge => ({ confidence: 0.9, data: null, from: from, endpoint: null, status: "active", evidence: null, to: until, origin: "parser", verb: verb });
  const ep = (svc: string, method: string, path: string) => node(`${svc}:${method}:${path}`, "endpoint", { method: method, path: path });
  const eps = [ep("svc-viejo", "GET", "/turnos"), ep("svc-viejo", "GET", "/turnos/{id}"), ep("svc-viejo", "POST", "/turnos"), ep("svc-viejo", "DELETE", "/turnos/{id}"), ep("svc-nuevo", "GET", "/api/turnos"), ep("svc-nuevo", "GET", "/api/turnos/{turnoId}"), ep("svc-nuevo", "POST", "/api/turnos"), ep("svc-nuevo", "GET", "/api/health")];
  const graph: Graph = {
    version: 1,
    nodes: [node("svc-viejo", "svc"), node("svc-nuevo", "svc"), node("table-turno", "table"), node("table-auditoria", "table"), ...eps],
    edges: [
      ...eps.map((e) => edge(e.id.slice(0, e.id.indexOf(":")), "contains", e.id)),
      edge("svc-viejo:POST:/turnos", "writes_to", "table-turno"),
      edge("svc-viejo:POST:/turnos", "writes_to", "table-auditoria"),
      edge("svc-nuevo:POST:/api/turnos", "writes_to", "table-turno"),
    ],
  };
  const ctx2 = createContext(graph, [], new Map());

  it("pairs by method and path, discounts the fixed prefix and says what is missing and where the tables differ", () => {
    const r = parity(ctx2, { old: "svc-viejo", new: "svc-nuevo" });
    expect(r.endpoints).toEqual({
      total: { old: 4, new: 4, migrated: 3 },
      missing: ["svc-viejo:DELETE:/turnos/{id}"],
      onlyInNew: ["svc-nuevo:GET:/api/health"],
      differInTables: [{ old: "svc-viejo:POST:/turnos", new: "svc-nuevo:POST:/api/turnos", onlyOld: ["writes_to table-auditoria"], onlyNew: [] }],
    });
    expect(r.unmigratedTables).toEqual(["table-auditoria"]);
    expect(() => parity(ctx2, { old: "svc-viejo", new: "table-turno" })).toThrow(QueryError);
  });

  it("with each service in its own brain it gives the same, and says which brain each side is from", () => {
    const only = (svc: string) => {
      const ids = new Set([svc, "table-turno", "table-auditoria", ...eps.filter((e) => e.id.startsWith(`${svc}:`)).map((e) => e.id)]);
      return createContext({ version: 1, nodes: graph.nodes.filter((n) => ids.has(n.id)), edges: graph.edges.filter((e) => ids.has(e.from) && ids.has(e.to)) }, [], new Map());
    };
    const r = parityBetween({ ctx: only("svc-viejo"), svc: "svc-viejo", brain: "legado" }, { ctx: only("svc-nuevo"), svc: "svc-nuevo", brain: "back" });
    const together = parity(ctx2, { old: "svc-viejo", new: "svc-nuevo" });
    expect(r.endpoints).toEqual(together.endpoints);
    expect(r.unmigratedTables).toEqual(["table-auditoria"]);
    expect(r).toMatchObject({ brains: { old: "legado", new: "back" } });
    expect(r.notices.join(" ")).toContain("tables are compared by name, ignoring hyphens and case");
    // The same table with another page id in each brain is not a difference.
    const withOtherId = (g: Graph): Graph => JSON.parse(JSON.stringify(g).replaceAll("table-turno", "table-Tur_no").replaceAll("table-auditoria", "table-audi-toria")) as Graph;
    const renamedNew = createContext(withOtherId({ version: 1, nodes: graph.nodes.filter((n) => !n.id.startsWith("svc-viejo")), edges: graph.edges.filter((e) => !e.from.startsWith("svc-viejo")) }), [], new Map());
    const rr = parityBetween({ ctx: only("svc-viejo"), svc: "svc-viejo", brain: "legado" }, { ctx: renamedNew, svc: "svc-nuevo", brain: "back" });
    expect(rr.endpoints.differInTables).toEqual([{ old: "svc-viejo:POST:/turnos", new: "svc-nuevo:POST:/api/turnos", onlyOld: ["writes_to table-auditoria"], onlyNew: [] }]);
    expect(rr.unmigratedTables).toEqual(["table-auditoria"]);
    expect(together).not.toHaveProperty("brains");
    expect(() => parityBetween({ ctx: only("svc-viejo"), svc: "svc-nuevo", brain: "legado" }, { ctx: only("svc-nuevo"), svc: "svc-nuevo", brain: "back" })).toThrow(/no such service: svc-nuevo in brain legado/);
  });
});

describe("code index against a graph that changed", () => {
  it("a call joined to an endpoint that is no longer in the contract stays pending and `drift` lists it as unserved (C-A3a)", () => {
    const j = JSON.parse(checkoutExtraction) as { edges: unknown[] };
    j.edges.push({ data: null, from: "svc-bff", endpoint: "svc-payments:POST:/pagos-viejo", evidence: "repo-shop:apps/bff/src/clients/payments.ts#L20", to: "svc-payments", origin: "parser", verb: "calls" });
    const c = outputsContext(checkoutOutputs, checkoutContracts, { files: checkoutFiles, extractions: [JSON.stringify(j)] });
    const ev = "repo-shop:apps/bff/src/clients/payments.ts#L20";
    expect(c.code!.joinedCalls.some((u) => u.evidence === ev)).toBe(false);
    expect(c.code!.pendingCalls.find((l) => l.evidence === ev)).toEqual({
      from: "svc-bff",
      reference: "POST /pagos-viejo",
      reason: "endpoint no longer in the contract of svc-payments: svc-payments:POST:/pagos-viejo; the caller was indexed against an older contract (run flowbrain sync --force)",
      evidence: ev,
      candidates: [],
      call: { method: "POST", path: "/pagos-viejo", base: "" },
    });
    const r = drift(c, { budget_tokens: null }) as { callsWithoutEndpoint: Array<{ ev: string; from: string; call: string }> };
    expect(r.callsWithoutEndpoint).toContainEqual({ from: "svc-bff", call: "POST /pagos-viejo", ev });
    // The one that stays in the contract stays joined.
    expect(c.code!.joinedCalls.map((u) => u.endpoint)).toContain("svc-payments:POST:/payments");
  });

  it("commitOf climbs folders until it finds `.git`, folder or file, like git (C-A1)", async () => {
    const root = await mkdtemp(join(tmpdir(), "brain-sube-"));
    await mkdir(join(root, "mono/.git/refs/heads"), { recursive: true });
    await mkdir(join(root, "mono/apps/web/src"), { recursive: true });
    await writeFile(join(root, "mono/.git/HEAD"), "ref: refs/heads/main\n");
    await writeFile(join(root, "mono/.git/refs/heads/main"), `${"c".repeat(40)}\n`);
    expect(await commitOf(join(root, "mono/apps/web/src"))).toBe("c".repeat(40));
    // A worktree: `.git` is a file with `gitdir:`, also above the requested folder.
    await mkdir(join(root, "wt/paquete"), { recursive: true });
    await mkdir(join(root, "gitdir-wt"), { recursive: true });
    await writeFile(join(root, "gitdir-wt/HEAD"), `${"d".repeat(40)}\n`);
    await writeFile(join(root, "wt/.git"), `gitdir: ${join(root, "gitdir-wt")}\n`);
    expect(await commitOf(join(root, "wt/paquete"))).toBe("d".repeat(40));
    // A folder that does not exist does not inherit the commit of the repo that would contain it.
    expect(await commitOf(join(root, "mono/apps/borrada"))).toBeNull();
  });

  it("an index made with uncommitted changes says so in the notices (C-A2)", () => {
    const files = checkoutFiles.map((a) => {
      const j = JSON.parse(a) as { repo: string; commit?: string };
      return j.repo === "repo-shop" ? JSON.stringify({ ...j, commit: "b".repeat(40), dirty: 3 }) : a;
    });
    const c = outputsContext(checkoutOutputs, checkoutContracts, { files: files, extractions: [checkoutExtraction] });
    expect(c.code!.dirty).toEqual({ "repo-shop": 3 });
    const r = drift(c, {}) as { notices: string[] };
    expect(r.notices).toContain(`index of repo-shop includes 3 uncommitted changes on top of ${"b".repeat(12)}`);
    // Without the field (or at 0), nothing.
    expect(ctx.code!.dirty).toEqual({});
  });
});
