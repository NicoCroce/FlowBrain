import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { compile, caseStatus, markCaseProblem, markManualTest, CompileError, QueryError, createContext, createCodeIndex, specs, featureCards, formatError, feature, readInputs, type Inputs, type Graph, type GraphNode } from "../src/index.js";

const FIXTURE = resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/checkout");
let entries: Inputs;
beforeAll(async () => {
  entries = await readInputs(FIXTURE);
});

const withSpecs = (path: string, yaml: string): Inputs => ({
  ...entries,
  pages: entries.pages.map((p) => (p.path === path ? { path: path, content: p.content.replace(/\n---\n/, `\n${yaml}\n---\n`) } : p)),
});
const errors = (e: Inputs): string[] => {
  try {
    compile(e);
  } catch (err) {
    if (err instanceof CompileError) return err.errors.map(formatError);
    throw err;
  }
  return [];
};

describe("specs in a feature's page", () => {
  it("they compile and stay in the card, proposed until someone confirms them", () => {
    const s = compile(
      withSpecs(
        "product/feat-checkout.md",
        [
          "specs:",
          "  - id: paga-con-tarjeta",
          "    text: El cliente paga el carrito con tarjeta.",
          "    type: product",
          "    files: [repo-shop:apps/bff/src/routes/checkout.ts#L18]",
          "  - id: payment-unique",
          "    text: Un carrito no se cobra dos veces.",
          "    type: business",
          "    status: confirmed",
        ].join("\n"),
      ),
    );
    expect(s.features[0]!.specs.map((e) => [e.id, e.type, e.status, e.files.length])).toEqual([
      ["paga-con-tarjeta", "product", "proposed", 1],
      ["payment-unique", "business", "confirmed", 0],
    ]);
  });

  it("a repeated id, a badly written reference or a repo that does not exist do not compile, and say where", () => {
    const e = errors(
      withSpecs(
        "product/feat-checkout.md",
        [
          "specs:",
          "  - { id: a, text: One, type: business, files: [\"src/loose.ts\"] }",
          "  - { id: a, text: Dos, type: business, tests: [\"repo-other:tests/x.test.ts::case\"] }",
        ].join("\n"),
      ),
    );
    expect(e.some((x) => x.includes("duplicate id: a"))).toBe(true);
    expect(e.some((x) => x.includes('specs.a.files with invalid format: "src/loose.ts"'))).toBe(true);
    expect(e.some((x) => x.includes("specs.a.tests: nonexistent repo: repo-other"))).toBe(true);
    expect(errors(withSpecs("technology/svc-bff.md", "specs: []")).join("\n")).toContain("specs only applies to feat");
    expect(errors(withSpecs("technology/svc-bff.md", "technical: []")).join("\n")).toContain("technical only applies to feat");
    expect(errors(withSpecs("product/feat-checkout.md", "specs:\n  - { id: a, text: One, type: tecnica }")).length).toBeGreaterThan(0);
  });
});

describe("specs against the index", () => {
  const node = (id: string, type: GraphNode["type"]): GraphNode => ({ updated: null, aliases: [], attributes: {}, status: "active", id, name: id === "feat-payments" ? "Payments" : id, origin: "parser", page: null, summary: null, technology: [], type: type, verified: null });
  const graph: Graph = { version: 1, nodes: [node("feat-payments", "feat"), node("feat-shipments", "feat")], edges: [] };
  const arc = (imports: string[] = [], cases?: Array<{ name: string; line: number; group?: string }>) => ({ symbols: [], imports: imports, invokes: [], ...(cases ? { cases: cases } : {}) });
  const structure = new Map([
    ["repo-a:src/payments/charge.ts", arc()],
    ["repo-a:src/payments/charge.test.ts", arc(["src/payments/charge.ts"], [{ name: "Rechaza una tarjeta  vencida", line: 3 }, { name: "cobra", line: 9, group: "con saldo" }, { name: "avisa por mail", line: 15 }])],
    ["repo-a:src/payments/reembolso.test.ts", arc(["src/payments/charge.ts"], [{ name: "devuelve all", line: 2 }, { name: "devuelve una parte", line: 8 }])],
    ["repo-a:src/shipments/send.ts", arc()],
  ]);
  const feats = [
    {
      id: "feat-payments",
      code: ["repo-a:src/payments"],
      body: "",
      specs: [
        { id: "card-vencida", text: "No se puede pagar con una tarjeta vencida.", type: "business" as const, files: ["repo-a:src/payments/charge.ts#L4"], tests: ["repo-a:src/payments/charge.test.ts::rechaza una tarjeta vencida"], status: "confirmed" as const },
        { id: "cobra-con-saldo", text: "Con saldo, el pago se cobra.", type: "business" as const, tests: ["repo-a:src/payments/charge.test.ts::con saldo › cobra"] },
        { id: "reembolsos", text: "Se puede devolver un pago entero o una parte.", type: "product" as const, tests: ["repo-a:src/payments/reembolso.test.ts"] },
        { id: "limit-daily", text: "No se cobra más de un tope por día.", type: "business" as const, files: ["repo-a:src/payments/limit.ts", "repo-a:config/limits.yaml#L3"], tests: ["repo-a:src/payments/charge.test.ts::respects the cap", "repo-unindexed:tests/cap.test.ts::cap"] },
      ],
    },
    { id: "feat-shipments", code: ["repo-a:src/shipments"], body: "" },
  ];
  const cards = featureCards(graph, feats, [], structure);
  const files = JSON.stringify({ repo: "repo-a", files: [...structure].map(([k, e]) => ({ path: k.slice(7), language: "typescript", ...e })) });
  const ctx = createContext(graph, [], new Map(), createCodeIndex(graph, cards, [files], []));

  it("joins each case by its name, regardless of capitals or spaces, and also by group › name", () => {
    const payments = cards.find((f) => f.id === "feat-payments")!;
    expect(payments.specs.map((e) => [e.id, e.tests, e.broken])).toEqual([
      ["card-vencida", [{ file: "repo-a:src/payments/charge.test.ts", case: "Rechaza una tarjeta  vencida", line: 3 }], []],
      ["cobra-con-saldo", [{ file: "repo-a:src/payments/charge.test.ts", case: "cobra", line: 9 }], []],
      ["reembolsos", [{ file: "repo-a:src/payments/reembolso.test.ts", cases: 2 }], []],
      // The file and the case the index does not find are left broken; that of an unindexed repo, or a .yaml that repo-a's
      // index does not read, cannot be known.
      ["limit-daily", [{ file: "repo-unindexed:tests/cap.test.ts", case: "cap" }], ["repo-a:src/payments/limit.ts", "repo-a:src/payments/charge.test.ts::respects the cap"]],
    ]);
    expect(cards.find((f) => f.id === "feat-shipments")!.specs).toEqual([]);
  });

  it("a feature's query lists each requirement, what has no test and the loose cases", () => {
    const r = specs(ctx, { feature: "payments", budget_tokens: null }) as unknown as { total: number; confirmed: number; noTest: number; withBrokenReferences: number; specs: Array<{ id: string; tests: string[]; noTest?: true; broken?: string[] }>; casesWithoutSpec: { total: number; list: string[] } };
    expect([r.total, r.confirmed, r.noTest, r.withBrokenReferences]).toEqual([4, 1, 0, 1]);
    expect(r.specs[0]!.tests).toEqual(["repo-a:src/payments/charge.test.ts::Rechaza una tarjeta  vencida (L3)"]);
    expect(r.specs[2]!.tests).toEqual(["repo-a:src/payments/reembolso.test.ts (2 cases)"]);
    // The file named whole covers its two cases; of cobrar.test.ts the one nobody named is left loose.
    expect(r.casesWithoutSpec).toEqual({ total: 1, list: ["repo-a:src/payments/charge.test.ts::avisa por mail (L15)"] });
    expect((specs(ctx, { feature: "payments", status: "confirmed", budget_tokens: null }) as unknown as { specs: unknown[] }).specs).toHaveLength(1);
    expect((specs(ctx, { feature: "payments", type: "product", budget_tokens: null }) as unknown as { specs: Array<{ id: string }> }).specs.map((e) => e.id)).toEqual(["reembolsos"]);
    expect(() => specs(ctx, { status: "list" })).toThrow(QueryError);
  });

  it("without a feature, the summary: how many each has and how many test cases verify none", () => {
    const r = specs(ctx, { budget_tokens: null }) as unknown as { total: number; confirmed: number; proposed: number; featuresWithoutSpecs: number; features: Array<Record<string, unknown>> };
    expect([r.total, r.confirmed, r.proposed, r.featuresWithoutSpecs]).toEqual([4, 1, 3, 1]);
    expect(r.features).toEqual([
      { id: "feat-payments", name: "Payments", useCases: 0, metCases: 0, specsWithoutCase: 4, specs: 4, confirmed: 1, noTest: 0, testCases: 5, casesWithoutSpec: 1 },
      { id: "feat-shipments", name: "feat-shipments", useCases: 0, metCases: 0, specsWithoutCase: 0, specs: 0, confirmed: 0, noTest: 0, testCases: 0, casesWithoutSpec: 0 },
    ]);
    expect((feature(ctx, { id: "payments", budget_tokens: null }) as unknown as { specs: unknown }).specs).toEqual({ useCases: 0, metCases: 0, specsWithoutCase: 4, total: 4, confirmed: 1, noTest: 0, withBrokenReferences: 1 });
  });
});

describe("use cases of a feature", () => {
  const SPECS = [
    "specs:",
    "  - { id: paga, text: El cliente paga con tarjeta., type: product, files: [repo-shop:apps/bff/src/routes/checkout.ts#L18] }",
    "  - { id: unique, text: Un carrito no se cobra dos veces., type: business }",
    "  - { id: suelta, text: Sin caso., type: business }",
  ].join("\n");

  it("they compile in the card with their specs, and what is marked as wrong travels with the case", () => {
    const s = compile(withSpecs("product/feat-checkout.md", SPECS + '\ncases:\n  - { id: pay, name: Pagar el carrito, who: Client, specs: [paga, unique], problem: "falta el reintento" }'));
    expect(s.features[0]!.cases).toEqual([{ id: "pay", name: "Pagar el carrito", who: "Client", specs: ["paga", "unique"], problem: "falta el reintento" }]);
  });

  it("a case that names a spec that does not exist, or one that is already in another case, does not compile", () => {
    const e = errors(withSpecs("product/feat-checkout.md", SPECS + "\ncases:\n  - { id: a, name: A, specs: [paga, nothing] }\n  - { id: b, name: B, specs: [paga] }\n  - { id: a, name: C }"));
    expect(e.some((x) => x.includes("cases.a: there is no specification with id nothing"))).toBe(true);
    expect(e.some((x) => x.includes("cases: duplicate id: a"))).toBe(true);
    expect(e.some((x) => x.includes("specification paga is already in use case a"))).toBe(true);
    expect(errors(withSpecs("technology/svc-bff.md", "cases: []")).join("\n")).toContain("cases only applies to feat");
  });

  it("a case's status is that of its weakest rule: no code, no test, met", () => {
    const r = (files: string[], tests: unknown[]) => ({ files: files, tests });
    expect(caseStatus([])).toBe("no_rules");
    expect(caseStatus([r(["a"], [1]), r([], [1])])).toBe("no_code");
    expect(caseStatus([r(["a"], [1]), r(["b"], [])])).toBe("untested");
    // A rule a person decided to test by hand counts as verified.
    expect(caseStatus([r(["a"], [1]), { ...r(["b"], []), manual: "se prueba en el celular" }])).toBe("met");
    expect(caseStatus([r(["a"], [1])])).toBe("met");
  });

  it("the query gives each case with its status, the specs without a case and filters what is marked as wrong", () => {
    const graph: Graph = { version: 1, nodes: [{ updated: null, aliases: [], attributes: {}, status: "active", id: "feat-payments", name: "Payments", origin: "parser", page: null, summary: null, technology: [], type: "feat", verified: null }], edges: [] };
    const structure = new Map([["repo-a:src/charge.test.ts", { symbols: [], imports: [], invokes: [], cases: [{ name: "cobra", line: 2 }] }]]);
    const feats = [
      {
        id: "feat-payments",
        code: ["repo-a:src"],
        body: "",
        specs: [
          { id: "cobra", text: "Cobra.", type: "business" as const, files: ["repo-a:src/charge.ts"], tests: ["repo-a:src/charge.test.ts::cobra"] },
          { id: "tope", text: "Tope daily.", type: "business" as const, files: ["repo-a:src/charge.ts"] },
          { id: "loose", text: "Loose.", type: "product" as const },
        ],
        cases: [
          { id: "pay", name: "Pay", specs: ["cobra"] },
          { id: "limitar", name: "Limitar lo que se cobra", specs: ["tope"], problem: "el tope es por semana" },
        ],
      },
    ];
    const cards = featureCards(graph, feats, [], structure);
    const ctx = createContext(graph, [], new Map(), createCodeIndex(graph, cards, [], []));
    const d = specs(ctx, { feature: "payments", budget_tokens: null }) as unknown as { cases: Array<{ id: string; status: string; problem?: string }>; specsWithoutCase: string[]; specs: Array<{ id: string; case?: string }>; notices: string[] };
    expect(d.cases.map((c) => [c.id, c.status, c.problem ?? null])).toEqual([["pay", "met", null], ["limitar", "untested", "el tope es por semana"]]);
    expect(d.specsWithoutCase).toEqual(["loose"]);
    expect(d.specs.map((e) => e.case ?? null)).toEqual(["pay", "limitar", null]);
    expect(d.notices.some((a) => a.includes("group them in `cases`"))).toBe(true);
    expect(d.notices.some((a) => a.includes("delete `problem`"))).toBe(true);
    const only = specs(ctx, { feature: "payments", with_problem: true, budget_tokens: null }) as unknown as { cases: Array<{ id: string }> };
    expect(only.cases.map((c) => c.id)).toEqual(["limitar"]);
    const r = specs(ctx, { budget_tokens: null }) as unknown as Record<string, unknown>;
    expect([r["useCases"], r["metCases"], r["casesWithoutTest"], r["casesWithProblem"], r["specsWithoutCase"]]).toEqual([2, 1, 1, 1, 1]);
  });

  it("marking a case as wrong writes problem in the page without touching the rest, and empty removes it", () => {
    const page = ["---", "id: feat-x", "type: feat", "# un comentario", "cases:", "  - id: pay", "    name: Pay", "---", "Body"].join("\n");
    const a = markCaseProblem("feat-x.md", page, "pay", "  falta  el reintento ");
    expect(a.change).toBe(true);
    expect(a.content).toContain('problem: "falta el reintento"');
    expect(a.content).toContain("# un comentario");
    expect(a.content.endsWith("---\nBody")).toBe(true);
    expect(markCaseProblem("feat-x.md", a.content, "pay", "falta el reintento").change).toBe(false);
    const b = markCaseProblem("feat-x.md", a.content, "pay", null);
    expect(b.content).not.toContain("problema");
    expect(() => markCaseProblem("feat-x.md", page, "other", "x")).toThrow("has no use case with id other");
  });

  it("No test needed writes manual in the spec, and empty removes it", () => {
    const page = ["---", "id: feat-x", "type: feat", "specs:", "  - id: mobile", "    text: Abre la app.", "    type: product", "    status: proposed", "---", "Body"].join("\n");
    const a = markManualTest("feat-x.md", page, "mobile", "se prueba en el celular");
    expect(a.content).toContain('    manual: "se prueba en el celular"\n');
    expect(markManualTest("feat-x.md", a.content, "mobile", null).content).not.toContain("manual");
    expect(() => markManualTest("feat-x.md", page, "mobile", "x".repeat(301))).toThrow("cannot exceed 300");
    expect(() => markManualTest("feat-x.md", page, "other", "x")).toThrow("has no specification with id other");
  });
});
