import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DRAFT_FEATURE_QUESTIONS } from "@flowbrain/indexer";
import { execute } from "../src/main.js";
import { COORDINATOR_GUIDE, FEATURES_GUIDE, SPECS_GUIDE } from "../src/guide.js";
import type { Plan } from "../src/plan.js";
import { readQuestions, type OpenQuestion } from "../src/questions.js";
import { role } from "../src/subagents.js";

/**
 * The open questions of the analysis in one list (dec. 327): what each agent could not determine is read where it is
 * written (per repo, per page, the registry's connections), an answer is written under its question, and the plan sends
 * an answered one to the subagent that applies it.
 */
let dir: string, reg: string;
const w = async (path: string, lines: string[]) => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), lines.join("\n") + "\n");
};
const flowbrain = (args: string[]) => execute([...args, "--root", reg], {}, dir);
const json = async <T>(args: string[]) => {
  const r = await flowbrain(args);
  expect(r.stderr).toBe("");
  return JSON.parse(r.stdout) as T;
};
type Listing = { open: number; answered: number; questions: OpenQuestion[] };

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-questions-"));
  reg = join(dir, "registry");
  await mkdir(reg, { recursive: true });
  await w("repos/shop-api/package.json", ['{ "name": "shop-api", "dependencies": { "express": "4" } }']);
  await w("repos/shop-api/src/main.ts", ['import { Router } from "express";', "export const router = Router();", 'router.get("/orders", (req, res) => res.json([]));']);
  await w("repos/shop-web/package.json", ['{ "name": "shop-web", "dependencies": { "react": "19" } }']);
  await w("repos/shop-web/src/api.ts", ["export const listOrders = () => fetch(`${import.meta.env.VITE_API_URL}/orders`);"]);
  await writeFile(
    join(reg, "flowbrain.yaml"),
    ["version: 1", "brains:", "  - name: front", "    repos: [{ path: ../repos/shop-web }]", "  - name: back", "    repos: [{ path: ../repos/shop-api }]", "questions:", '  - "VITE_API_URL (1 call from front): which system serves it?"', ""].join("\n"),
  );
  expect((await flowbrain(["brains", "apply"])).code).toBe(0);
}, 60_000);
afterAll(() => rm(dir, { recursive: true, force: true }));

describe("reading the questions a file holds", () => {
  it("a page: only the items under the open-questions heading, with their continuation lines and their answer", () => {
    const page = [
      "---",
      "id: feat-orders",
      "---",
      "## What it is",
      "",
      "- Not a question: it is outside the section.",
      "",
      "## Open questions",
      "",
      "- Is the nightly job that closes orders still running?",
      "  Its code is not in this repo (`repo-api:src/jobs/close.ts#L4`).",
      "  - Answer: no, it was switched off",
      "    in 2025.",
      "* Who can cancel an order after it ships?",
      "",
      "1. Does the discount apply before or after taxes?",
      "- None.",
      "",
      "```",
      "- inside a code block: not a question",
      "```",
      "",
      "## Use cases",
      "",
      "- Not a question either.",
    ].join("\n");
    expect(readQuestions(page, true).map((q) => [q.line, q.question, q.answer])).toEqual([
      [10, "Is the nightly job that closes orders still running? Its code is not in this repo (`repo-api:src/jobs/close.ts#L4`).", "no, it was switched off in 2025."],
      [14, "Who can cancel an order after it ships?", null],
      [16, "Does the discount apply before or after taxes?", null],
    ]);
    // The heading written before the rename to English is still read; a page without the section has none.
    expect(readQuestions("## Preguntas abiertas\n\n- ¿Quién aprueba un reintegro?\n  - Respuesta: el supervisor.\n", true)).toMatchObject([{ question: "¿Quién aprueba un reintegro?", answer: "el supervisor." }]);
    expect(readQuestions("## What it is\n\n- An item.\n", true)).toEqual([]);
  });

  it("a repo's questions.md: every top-level item, with or without a heading", () => {
    expect(readQuestions("# Questions\n\n- First?\n- Second?\n  - Answer: yes.\n", false).map((q) => [q.question, q.answer])).toEqual([["First?", null], ["Second?", "yes."]]);
    expect(readQuestions("- Only one?\n", false)).toHaveLength(1);
    expect(readQuestions("", false)).toEqual([]);
  });
});

describe("flowbrain questions", () => {
  let api: string;

  it("with nothing written by an agent, only the registry's connection questions; the text says there is nothing else", async () => {
    const r = await json<Listing>(["questions", "--json"]);
    expect(r).toMatchObject({ open: 1, answered: 0 });
    expect(r.questions).toMatchObject([{ brain: null, source: "connection", about: "connections", file: "flowbrain.yaml", line: 7, status: "open" }]);
    expect((await json<Listing>(["questions", "--json", "--brain", "back"])).questions).toEqual([]);
    expect((await flowbrain(["questions", "--brain", "back"])).stdout).toMatch(/No open questions/);
  });

  it("gathers what each agent left: per repo and per page, of every brain, each with a stable id and where it is", async () => {
    api = (await json<Plan>(["plan", "--json"])).brains[1]!.repos[0]!.repo;
    await w(`registry/back/repos/${api}/questions.md`, ["- Is the `orders_old` table still written by something outside this repo?", "- Which queue does the export job publish to in production?"]);
    await w("registry/back/product/feat-orders.md", ["---", "id: feat-orders", "type: feat", "name: Orders", "---", "", "## What it is", "", "Lists the orders.", "", "## Open questions", "", "- Who can cancel an order after it ships?"]);
    await w("registry/front/_drafts/product/feat-cart.md", ["---", "id: feat-cart", "type: feat", "name: Cart", "---", "", "## Open questions", "", "- Is the cart kept between sessions?"]);
    // Left out: the pending calls the index writes in a service's page (the front has one), and the checklist every
    // feature draft is born with.
    expect(await readFile(join(reg, "front/technology/svc-shop-web.md"), "utf8")).toContain("## Open questions");
    await w("registry/front/_drafts/product/feat-new.md", ["---", "id: feat-new", "type: feat", "name: New", "---", "", "## Open questions", "", ...DRAFT_FEATURE_QUESTIONS.map((q) => `- ${q}`)]);
    const r = await json<Listing>(["questions", "--json"]);
    expect(r).toMatchObject({ open: 5, answered: 0 });
    expect(r.questions.map((q) => [q.brain, q.source, q.about, q.file, q.line])).toEqual([
      [null, "connection", "connections", "flowbrain.yaml", 7],
      ["front", "page", "feat-cart", "front/_drafts/product/feat-cart.md", 9],
      ["back", "repo", api, `back/repos/${api}/questions.md`, 1],
      ["back", "repo", api, `back/repos/${api}/questions.md`, 2],
      ["back", "page", "feat-orders", "back/product/feat-orders.md", 13],
    ]);
    expect(new Set(r.questions.map((q) => q.id)).size).toBe(5);
    for (const q of r.questions) expect(q.id).toMatch(/^q-[0-9a-f]{8}$/);
    // The same ids on a second read, and only that brain's with --brain.
    expect((await json<Listing>(["questions", "--json"])).questions.map((q) => q.id)).toEqual(r.questions.map((q) => q.id));
    expect((await json<Listing>(["questions", "--json", "--brain", "back"])).questions.map((q) => q.about)).toEqual([api, api, "feat-orders"]);
    const text = (await flowbrain(["questions"])).stdout;
    for (const q of r.questions) expect(text).toContain(q.id);
    expect(text).toMatch(/5 waiting for an answer, 0 answered/);
    // status counts them among the brain's gaps.
    const st = await json<{ gaps: Array<{ what: string; howMany: number }> }>(["status", "--json", "--brain", "back"]);
    expect(st.gaps.find((g) => g.what.startsWith("open questions for a person"))).toMatchObject({ howMany: 3 });
  });

  it("answer writes the answer under its question, replaces an earlier one, and the plan sends that repo to apply it", async () => {
    const before = await json<Listing>(["questions", "--json"]);
    const repoQ = before.questions.find((q) => q.source === "repo" && q.line === 1)!, pageQ = before.questions.find((q) => q.about === "feat-orders")!, conn = before.questions.find((q) => q.source === "connection")!;
    expect((await flowbrain(["questions", "answer", repoQ.id, "No:", "only", "this", "repo", "writes", "it."])).code).toBe(0);
    expect((await flowbrain(["questions", "answer", repoQ.id, "Yes: the billing service writes it too."])).stdout).toMatch(/Answer written in back\/repos\//);
    expect((await flowbrain(["questions", "answer", pageQ.id.slice(0, 6), "Only a supervisor."])).code).toBe(0);
    expect(await readFile(join(reg, `back/repos/${api}/questions.md`), "utf8")).toBe(
      ["- Is the `orders_old` table still written by something outside this repo?", "  - Answer: Yes: the billing service writes it too.", "- Which queue does the export job publish to in production?", ""].join("\n"),
    );
    expect(await readFile(join(reg, "back/product/feat-orders.md"), "utf8")).toMatch(/- Who can cancel an order after it ships\?\n {2}- Answer: Only a supervisor\.\n$/);
    const after = await json<Listing>(["questions", "--json"]);
    expect(after).toMatchObject({ open: 3, answered: 2 });
    // The id does not change when it is answered: the same question, now with its answer.
    expect(after.questions.find((q) => q.id === repoQ.id)).toMatchObject({ status: "answered", answer: "Yes: the billing service writes it too." });
    // A connection is settled by declaring it; an unknown id and an empty answer are refused, and nothing is written.
    const refused = await flowbrain(["questions", "answer", conn.id, "it is the back"]);
    expect(refused.code).not.toBe(0);
    expect(refused.stdout + refused.stderr).toMatch(/connection question/);
    expect((await flowbrain(["questions", "answer", "q-00000000", "x"])).code).not.toBe(0);
    expect((await flowbrain(["questions", "answer", repoQ.id])).code).not.toBe(0);
    expect((await flowbrain(["questions", "nada"])).code).not.toBe(0);
    // The plan counts them, says so, and the repo's study task carries the reason.
    const p = await json<Plan>(["plan", "--json"]);
    expect(p.questions).toEqual({ open: 2, answered: 2 });
    const repo = p.brains[1]!.repos[0]!;
    expect(repo.questions).toEqual({ open: 1, answered: 1 });
    expect(repo.study).toBe(true);
    expect(repo.reasons.join("\n")).toMatch(new RegExp(`1 answered question to apply and delete \\(repos/${api}/questions\\.md\\)`));
    expect(p.brains[0]!.repos[0]!.questions).toBeUndefined();
    expect(p.notices.join("\n")).toMatch(/2 answered questions to apply in this run[\s\S]*2 open questions wait for a person/);
    expect((await flowbrain(["plan"])).stdout).toMatch(/questions: 2 waiting for an answer, 2 answered and not applied yet/);
    // Stamping the analysis as finished says how many are left for a person (the connection's one too).
    expect((await flowbrain(["plan", "--done"])).stdout).toMatch(/Analysis stamped as finished[\s\S]*3 open questions wait for a person: flowbrain questions lists them/);
  });

  it("the guides send every doubt to the list and the coordinator asks them together at the close", () => {
    for (const piece of ["flowbrain questions --json", "Ask what was left open, all together", 'flowbrain questions answer <id> "<answer>"', "asked again on the next run", "Never answer one yourself"]) expect(COORDINATOR_GUIDE).toContain(piece);
    expect(role("study")!.prompt).toContain("repos/<repo-id>/questions.md");
    expect(role("study")!.prompt).toContain("Answered questions come first");
    for (const r of ["features", "specs"]) expect(role(r)!.prompt).toContain("`## Open questions` (exactly that heading");
    for (const g of [FEATURES_GUIDE, SPECS_GUIDE]) expect(g).toMatch(/under the heading\s+`## Open questions`/);
    // No role leaves a doubt only in its return any more.
    for (const r of ["study", "features", "specs"]) expect(role(r)!.prompt).not.toMatch(/goes in your return as a doubt|and in your return\./);
  });
});
