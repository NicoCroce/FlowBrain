import { describe, expect, it } from "vitest";
import { contextForPrompt, createContext, findNode, tokens, type CodeIndex, type Graph, type GraphNode, type SearchedWords } from "../src/index.js";
import { nameWords, queryWords } from "../src/engine/words.js";

const node = (id: string, type: string, name: string, extra: Partial<GraphNode> = {}) => ({ id, type, name, aliases: [], summary: null, page: null, attributes: {}, tags: [], ...extra }) as unknown as GraphNode;
const file = (path: string) => node(`repo-shop:${path}`, "file", path);

const nodes = [
  node("repo-shop", "repo", "shop"),
  node("svc-api:POST:/orders/{id}/refund", "endpoint", "POST /orders/{id}/refund"),
  node("svc-api:screen:/change-password", "screen", "ChangePasswordScreen"),
  node("feat-booking", "feat", "Reservas", { summary: "El socio cancela un turno desde la agenda." }),
  node("table-draft", "table", "misc", { summary: "Draft: write the summary." }),
  file("src/billing/refund.service.ts"),
  file("src/billing/refund.service.test.ts"),
  file("src/billing/ticket-order.ts"),
  file("src/users/register-user.ts"),
  ...Array.from({ length: 30 }, (_, i) => file(`src/misc/thing${i}.service.ts`)),
];
const symbols = [["src/billing/refund.service.ts", "RefundService.createOrder", 12], ["src/users/register-user.ts", "registerUser", 3]] as const;
const code = {
  byName: new Map(symbols.map(([f, n]) => [n, [`repo-shop:${f}#${n}`]])),
  structure: new Map(symbols.map(([f, n, line]) => [`repo-shop:${f}`, { symbols: [{ name: n, type: "method", line }] }])),
} as unknown as CodeIndex;
const prose = new Map([["table-draft", "Which database does it live in?"]]);
const ctx = createContext({ nodes, edges: [] } as unknown as Graph, [], prose, code);

type Found = { nodes: Array<{ id: string; match: string; words?: string[] }>; symbols?: Array<{ symbol: string; ev: string; match: string; words?: string[] }>; words?: SearchedWords; total: number };
const find = (text: string, extra = {}) => findNode(ctx, { text, ...extra }) as unknown as Found;
const ids = (r: Found) => r.nodes.map((n) => n.id);

describe("search by words (dec. 389)", () => {
  it("splits names and drops the words that name nothing", () => {
    expect(nameWords("HTTPServer.createOrder")).toEqual(["http", "server", "create", "order"]);
    expect(nameWords("mp-endpoints/refund_service.ts")).toEqual(["mp", "endpoints", "refund", "service", "ts"]);
    expect(queryWords("¿Cómo se cancela una Reservación?")).toEqual(["cancela", "reservacion"]);
    expect(queryWords("how does the login work")).toEqual(["login"]);
  });

  it("finds a phrase nothing is named after, in any order, and says what matched", () => {
    for (const q of ["refund service", "service refund", "the refund's service"]) {
      const r = find(q);
      expect(r.nodes[0], q).toMatchObject({ id: "repo-shop:src/billing/refund.service.ts", match: "words", words: expect.arrayContaining(["refund", "service"]) });
      // The test goes after the code it tests.
      expect(ids(r).indexOf("repo-shop:src/billing/refund.service.test.ts"), q).toBeGreaterThan(0);
    }
    expect(find("refund order").nodes[0]!.id).toBe("svc-api:POST:/orders/{id}/refund");
    expect(find("refund order").symbols).toEqual([{ symbol: "RefundService.createOrder", type: "method", ev: "repo-shop:src/billing/refund.service.ts#L12", match: "words", words: ["refund", "order"] }]);
    expect(find("change password screen").nodes[0]!.id).toBe("svc-api:screen:/change-password");
  });

  it("a common word does not drag along everything that has it", () => {
    expect(ids(find("refund service")).filter((i) => i.includes("thing"))).toEqual([]);
    // Nor does a word of the repo's name, which is in the id of all its files.
    expect(ids(find("shop daily"))).toEqual(["repo-shop"]);
    expect(ids(find("the shop's refund")).some((i) => i.includes("thing"))).toBe(false);
  });

  it("reads summaries in Spanish, with or without accents; the text of an unwritten draft finds nothing", () => {
    expect(ids(find("cómo cancelar un turno"))).toEqual(["feat-booking"]);
    expect(ids(find("database live"))).toEqual([]);
  });

  it("what matches the whole text stays as it was, without mixing in words", () => {
    const r = find("refund");
    expect(r.nodes.every((n) => n.match !== "words")).toBe(true);
    expect(r).not.toHaveProperty("words");
    expect(find("registerUser").symbols).toMatchObject([{ match: "exact" }]);
  });

  it("without results, it says which words appear nowhere and which similar ones do", () => {
    const r = find("cómo se registra un usuario");
    expect([r.total, r.symbols]).toEqual([0, undefined]);
    expect(r.words).toMatchObject({ searched: ["registra", "usuario"], unmatched: [{ word: "registra", similar: ["register"] }, { word: "usuario", similar: [] }], hint: expect.any(String) });
  });

  it("respects the type filter and the budget", () => {
    expect(ids(find("refund service", { types: ["endpoint"] }))).toEqual(["svc-api:POST:/orders/{id}/refund"]);
    expect(find("refund order", { types: ["endpoint"] }).symbols).toBeUndefined();
    expect(tokens(findNode(ctx, { text: "refund service", budget_tokens: 200 }))).toBeLessThanOrEqual(200);
  });
});

describe("the hook proposes candidates when nothing is mentioned by its name", () => {
  const hook = (prompt: string, repoDir: string | null = "shop") => contextForPrompt(ctx, { prompt, repoDir, budget_tokens: 1500 });

  it("names them as not confirmed, within the budget", () => {
    const r = hook("how does the refund service work?");
    expect(r.text).toContain("not confirmed");
    expect(r.text).toContain("repo-shop:src/billing/refund.service.ts");
    expect(tokens(r.text)).toBeLessThanOrEqual(1500);
  });

  it("stays quiet with a weak match, outside a known repo, and when something was mentioned exactly", () => {
    expect(hook("write a poem about the weather and the service of the sea").sections).toEqual([]);
    expect(hook("how does the refund service work?", null).text).toBe("");
    expect(hook("the refund service of feat-booking").sections.map((s) => s.title)).toEqual(["walk_graph feat-booking"]);
  });
});
