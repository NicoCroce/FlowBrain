import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DRAFT_FEATURE_QUESTIONS } from "@flowbrain/indexer";
import { execute } from "../src/main.js";
import { ANALYSIS_GUIDE, COORDINATOR_GUIDE, FEATURES_GUIDE, SPECS_GUIDE } from "../src/guide.js";
import type { Plan } from "../src/plan.js";
import { readQuestions, type OpenQuestion } from "../src/questions.js";
import { role } from "../src/subagents.js";

/**
 * The open questions of the analysis in one list (dec. 327): what each agent could not determine is read where it is
 * written (per repo, per page), an answer is written under its question, and the plan sends an answered one to the
 * subagent that applies it. And asking does not depend on a model (dec. 328): the connections no person confirmed are
 * questions by themselves, answering one declares it, and the terminal goes through them all with the person.
 */
let dir: string, reg: string;
const w = async (path: string, lines: string[]) => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), lines.join("\n") + "\n");
};
const flowbrain = (args: string[]) => execute([...args, "--root", reg], {}, dir);
/** The command with a person at the terminal who types `answers`, one per prompt; returns everything that was shown. */
const withPerson = async (args: string[], answers: string[]) => {
  const prompts: string[] = [];
  const r = await execute([...args, "--root", reg], {}, dir, async () => "", async (q) => { prompts.push(q); return answers.shift() ?? "q"; });
  return { ...r, shown: prompts.join("") + r.stdout };
};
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
    [
      "version: 1",
      "# the two brains of the shop",
      "brains:",
      "  - name: front",
      "    repos: [{ path: ../repos/shop-web }]",
      "  - name: back",
      "    repos: [{ path: ../repos/shop-api }]",
      "questions:",
      '  - "Should front and back be one brain?"',
      '  - "VITE_API_URL (1 call from front): which system serves it?"',
      "",
    ].join("\n"),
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
  const NOTE = "Should front and back be one brain?";

  it("with nothing written by an agent: the connection no person confirmed, computed, and the registry's own notes", async () => {
    const r = await json<Listing>(["questions", "--json"]);
    expect(r).toMatchObject({ open: 2, answered: 0 });
    // The note that names VITE_API_URL is what the candidate already asks: it is not listed twice.
    expect(r.questions.map((q) => [q.brain, q.source, q.about, q.file, q.line])).toEqual([
      [null, "connection", "connections", "flowbrain.yaml", 8],
      ["front", "connection", "front/svc-shop-web", "flowbrain.yaml", 8],
    ]);
    expect(r.questions[0]).toMatchObject({ question: NOTE, status: "open" });
    expect(r.questions[0]).not.toHaveProperty("connection");
    expect(r.questions[1]!.connection).toEqual({ from: "front/svc-shop-web", base: "${env:VITE_API_URL}", by: "VITE_API_URL", toward: "back/svc-shop-api", options: ["back/svc-shop-api"], calls: 1 });
    expect(r.questions[1]!.question).toMatch(/"VITE_API_URL" \(1 call from front\/svc-shop-web\) looks like it goes to back\/svc-shop-api/);
    expect((await json<Listing>(["questions", "--json", "--brain", "back"])).questions).toEqual([]);
    expect((await flowbrain(["questions", "--brain", "back"])).stdout).toMatch(/No open questions/);
  });

  it("gathers what each agent left: per repo and per page, of every brain, each with a stable id and where it is", async () => {
    api = (await json<Plan>(["plan", "--json"])).brains[1]!.repos[0]!.repo;
    await w(`registry/back/repos/${api}/questions.md`, ["- Is the `orders_old` table still written by something outside this repo?", "- Which queue does the export job publish to in production?"]);
    await w("registry/back/product/feat-orders.md", ["---", "id: feat-orders", "type: feat", "name: Orders", "---", "", "## What it is", "", "Lists the orders.", "", "## Open questions", "", "- Who can cancel an order after it ships?"]);
    await w("registry/front/_drafts/product/feat-cart.md", ["---", "id: feat-cart", "type: feat", "name: Cart", "---", "", "## Open questions", "", "- Is the cart kept between sessions?"]);
    // Left out: the pending calls the index writes in a service's page (the front has one), and the checklist every
    // feature draft is born with, in today's wording and in the ones older versions wrote.
    expect(await readFile(join(reg, "front/technology/svc-shop-web.md"), "utf8")).toContain("## Open questions");
    await w("registry/front/_drafts/product/feat-new.md", [
      "---", "id: feat-new", "type: feat", "name: New", "---", "", "## Open questions", "",
      ...DRAFT_FEATURE_QUESTIONS.map((q) => `- ${q}`),
      "- ¿Es el nombre que usa el negocio? Si no, cambiá `nombre` y dejá el nombre técnico en `aliases`.",
      "- ¿Qué equipo es responsable? Agregá `pertenece_a: [team-…]`.",
      "- Is it the same feature as another one with a different name (for example in another repo)? Merge their `codigo` paths into a single page and delete the other.",
    ]);
    const r = await json<Listing>(["questions", "--json"]);
    expect(r).toMatchObject({ open: 6, answered: 0 });
    expect(r.questions.map((q) => [q.brain, q.source, q.about, q.file, q.line])).toEqual([
      [null, "connection", "connections", "flowbrain.yaml", 8],
      ["front", "connection", "front/svc-shop-web", "flowbrain.yaml", 8],
      ["front", "page", "feat-cart", "front/_drafts/product/feat-cart.md", 9],
      ["back", "repo", api, `back/repos/${api}/questions.md`, 1],
      ["back", "repo", api, `back/repos/${api}/questions.md`, 2],
      ["back", "page", "feat-orders", "back/product/feat-orders.md", 13],
    ]);
    expect(new Set(r.questions.map((q) => q.id)).size).toBe(6);
    for (const q of r.questions) expect(q.id).toMatch(/^q-[0-9a-f]{8}$/);
    // The same ids on a second read, and only that brain's with --brain.
    expect((await json<Listing>(["questions", "--json"])).questions.map((q) => q.id)).toEqual(r.questions.map((q) => q.id));
    expect((await json<Listing>(["questions", "--json", "--brain", "back"])).questions.map((q) => q.about)).toEqual([api, api, "feat-orders"]);
    const text = (await flowbrain(["questions"])).stdout;
    for (const q of r.questions) expect(text).toContain(q.id);
    expect(text).toMatch(/6 waiting for an answer, 0 answered[\s\S]*flowbrain questions ask goes through them one by one/);
    // status counts them among the brain's gaps.
    const st = await json<{ gaps: Array<{ what: string; howMany: number }> }>(["status", "--json", "--brain", "back"]);
    expect(st.gaps.find((g) => g.what.startsWith("open questions for a person"))).toMatchObject({ howMany: 3 });
  });

  it("answer writes the answer under its question, replaces an earlier one, and the plan sends that repo to apply it", async () => {
    const before = await json<Listing>(["questions", "--json"]);
    const repoQ = before.questions.find((q) => q.source === "repo" && q.line === 1)!, pageQ = before.questions.find((q) => q.about === "feat-orders")!, note = before.questions.find((q) => q.brain === null)!;
    expect((await flowbrain(["questions", "answer", repoQ.id, "No:", "only", "this", "repo", "writes", "it."])).code).toBe(0);
    expect((await flowbrain(["questions", "answer", repoQ.id, "Yes: the billing service writes it too."])).stdout).toMatch(/Answer written in back\/repos\//);
    expect((await flowbrain(["questions", "answer", pageQ.id.slice(0, 6), "Only a supervisor."])).code).toBe(0);
    expect(await readFile(join(reg, `back/repos/${api}/questions.md`), "utf8")).toBe(
      ["- Is the `orders_old` table still written by something outside this repo?", "  - Answer: Yes: the billing service writes it too.", "- Which queue does the export job publish to in production?", ""].join("\n"),
    );
    expect(await readFile(join(reg, "back/product/feat-orders.md"), "utf8")).toMatch(/- Who can cancel an order after it ships\?\n {2}- Answer: Only a supervisor\.\n$/);
    const after = await json<Listing>(["questions", "--json"]);
    expect(after).toMatchObject({ open: 4, answered: 2 });
    // The id does not change when it is answered: the same question, now with its answer.
    expect(after.questions.find((q) => q.id === repoQ.id)).toMatchObject({ status: "answered", answer: "Yes: the billing service writes it too." });
    // A note of the registry is settled by editing that file; an unknown id and an empty answer are refused.
    const refused = await flowbrain(["questions", "answer", note.id, "yes, merge them"]);
    expect(refused.code).not.toBe(0);
    expect(refused.stdout + refused.stderr).toMatch(/is a note of flowbrain\.yaml/);
    expect((await flowbrain(["questions", "answer", "q-00000000", "x"])).code).not.toBe(0);
    expect((await flowbrain(["questions", "answer", repoQ.id])).code).not.toBe(0);
    expect((await flowbrain(["questions", "nada"])).code).not.toBe(0);
    // The plan counts what is written in the brains, says so, and the repo's study task carries the reason.
    const p = await json<Plan>(["plan", "--json"]);
    expect(p.questions).toEqual({ open: 2, answered: 2 });
    const repo = p.brains[1]!.repos[0]!;
    expect(repo.questions).toEqual({ open: 1, answered: 1 });
    expect(repo.study).toBe(true);
    expect(repo.reasons.join("\n")).toMatch(new RegExp(`1 answered question to apply and delete \\(repos/${api}/questions\\.md\\)`));
    expect(p.brains[0]!.repos[0]!.questions).toBeUndefined();
    expect(p.notices.join("\n")).toMatch(/2 answered questions to apply in this run[\s\S]*2 open questions wait for a person/);
    expect((await flowbrain(["plan"])).stdout).toMatch(/questions: 2 waiting for an answer, 2 answered and not applied yet/);
    // Stamping the analysis as finished says how many are left for a person, the connection and the note too.
    expect((await flowbrain(["plan", "--done"])).stdout).toMatch(/Analysis stamped as finished[\s\S]*4 open questions wait for a person: flowbrain questions lists them and flowbrain questions ask goes through them/);
  });

  it("a connection is answered by code: what a person says is kept, and yes or a brain/svc-id declares it with origin person", async () => {
    const registryFile = () => readFile(join(reg, "flowbrain.yaml"), "utf8");
    const conn = (await json<Listing>(["questions", "--json"])).questions.find((q) => q.connection)!;
    // A target in a brain that does not exist is refused and nothing is written.
    const untouched = await registryFile();
    const wrong = await flowbrain(["questions", "answer", conn.id, "nada/svc-x"]);
    expect(wrong.code).not.toBe(0);
    expect(wrong.stdout + wrong.stderr).toMatch(/brain does not exist: nada/);
    expect(await registryFile()).toBe(untouched);
    // Anything that is not a target is what the person said: kept under the base's key, and not asked again.
    expect((await flowbrain(["questions", "answer", conn.id, "it is the legacy gateway, not in this project"])).stdout).toMatch(/Kept in flowbrain\.yaml \(questions:\) as what a person said/);
    expect(await registryFile()).toContain('"front/svc-shop-web · ${env:VITE_API_URL} — a person said: it is the legacy gateway, not in this project"');
    const said = await json<Listing>(["questions", "--json"]);
    expect(said.questions.find((q) => q.id === conn.id)).toMatchObject({ status: "answered", answer: "it is the legacy gateway, not in this project" });
    expect(said.questions.filter((q) => q.brain === null).map((q) => q.question)).toEqual([NOTE]);
    // Yes: the suggested target is declared, with the evidence, and the two brains talk. The comment and the layout stay.
    expect((await flowbrain(["questions", "answer", conn.id, "yes"])).stdout).toMatch(/Connection declared in flowbrain\.yaml: front\/svc-shop-web → back\/svc-shop-api, by VITE_API_URL, confirmed by a person/);
    const text = await registryFile();
    expect(text).toMatch(/connections:\n {2}- from: front\/svc-shop-web\n {4}toward: back\/svc-shop-api\n {4}by: VITE_API_URL\n {4}origin: person\n {4}evidence:\n {6}- "confirmed by a person \(flowbrain questions, \d{4}-\d\d-\d\d\): yes, it goes to back\/svc-shop-api"\n/);
    expect(text).toMatch(/communication:\n {2}- between: \[front, back\]\n {4}active: true\n/);
    expect(text).toContain("# the two brains of the shop\n");
    expect(text).toContain("    repos: [{ path: ../repos/shop-web }]\n");
    // What was said before and the note that named that base are settled with it; the other note stays.
    expect(text).not.toContain("a person said");
    expect(text).not.toContain("VITE_API_URL (1 call from front)");
    expect(text).toContain(NOTE);
    // It is no longer a question, and the queries see the connection.
    const after = await json<Listing>(["questions", "--json"]);
    expect(after.questions.some((q) => q.connection)).toBe(false);
    expect(after.questions.filter((q) => q.brain === null).map((q) => q.question)).toEqual([NOTE]);
    const c = await json<Array<{ connections: Array<{ from: string; toward: string; origin: string; declared: boolean }> }> | { connections: Array<{ from: string; toward: string; origin: string; declared: boolean }> }>(["connections", "--brain", "front"]);
    expect((Array.isArray(c) ? c[0]! : c).connections).toMatchObject([{ from: "front/svc-shop-web", toward: "back/svc-shop-api", origin: "person", declared: true }]);
  });

  it("ask goes through them in the terminal without a model: pick a group or all, Enter skips, q stops, a refused answer is asked again", async () => {
    // Open now: the cart's (front), the queue's (back) and the registry's note, which only that file settles.
    const open = (await json<Listing>(["questions", "--json"])).questions.filter((q) => q.status === "open");
    expect(open.map((q) => q.about)).toEqual(["connections", "feat-cart", api]);
    // Without a terminal there is nobody to ask.
    const alone = await flowbrain(["questions", "ask"]);
    expect(alone.code).not.toBe(0);
    expect(alone.stdout + alone.stderr).toMatch(/needs a terminal/);
    // q at the groups: nothing is asked and nothing changes.
    const quit = await withPerson(["questions", "ask"], ["q"]);
    expect(quit.shown).toMatch(/2 open questions in 2 groups:\n {2}1\. front · feat-cart \(1\)\n {2}2\. back · \S+ \(1\)\n/);
    expect(quit.shown).not.toMatch(/\[1\//);
    // A group that does not exist is said and asked again; then group 2, skipped with Enter.
    const skipped = await withPerson(["questions", "ask"], ["9", "2", ""]);
    expect(skipped.shown).toMatch(/"9" is not one of the groups \(1 to 2\)/);
    expect(skipped.shown).toMatch(/\[1\/1\] back · \S+ {2}\(back\/repos\/\S+\/questions\.md:3\)\nWhich queue does the export job publish to in production\?/);
    expect(skipped.shown).toMatch(/0 answered, 3 still open[\s\S]*1 note in flowbrain\.yaml \(questions:\) is settled by editing that file/);
    // Enter at the groups takes all, in order: the first is answered, the second stops with q.
    const walked = await withPerson(["questions", "ask"], ["", "Yes, for 30 days.", "q"]);
    expect(walked.shown).toMatch(/\[1\/2\] front · feat-cart[\s\S]*Is the cart kept between sessions\?[\s\S]*Answer written in front\/_drafts\/product\/feat-cart\.md[\s\S]*\[2\/2\] back/);
    expect(walked.shown).toMatch(/1 answered, 2 still open/);
    expect(await readFile(join(reg, "front/_drafts/product/feat-cart.md"), "utf8")).toMatch(/- Is the cart kept between sessions\?\n {2}- Answer: Yes, for 30 days\.\n$/);
    // --about goes straight to that one (a single group: no menu).
    const one = await withPerson(["questions", "ask", "--about", api], ["sqs://exports"]);
    expect(one.shown).not.toMatch(/groups:/);
    expect(one.shown).toMatch(/1 answered, 0 still open/);
    expect(await json<Listing>(["questions", "--json"])).toMatchObject({ open: 1, answered: 4 });
    // Nothing left to go through: it says so, with the note that is not its to answer.
    expect((await withPerson(["questions", "ask"], [])).shown).toMatch(/No open questions to go through\.\n1 note in flowbrain\.yaml/);
  });

  it("the guides send every doubt to the list and the coordinator asks them at the close, by group when they are many", () => {
    for (const piece of ["flowbrain questions --json", "Ask what was left open, all together", 'flowbrain questions answer <id> "<answer>"', "asked again on the next run", "Never answer one yourself", "More than 20", "flowbrain questions ask", "flowbrain questions answer <id> yes", "flowbrain questions answer <id> <brain/svc-id>"]) expect(COORDINATOR_GUIDE + ANALYSIS_GUIDE).toContain(piece);
    expect(role("study")!.prompt).toContain("repos/<repo-id>/questions.md");
    expect(role("study")!.prompt).toContain("Answered questions come first");
    for (const r of ["features", "specs"]) expect(role(r)!.prompt).toContain("`## Open questions` (exactly that heading");
    for (const g of [FEATURES_GUIDE, SPECS_GUIDE]) expect(g).toMatch(/under the heading\s+`## Open questions`/);
    // No role leaves a doubt only in its return any more.
    for (const r of ["study", "features", "specs"]) expect(role(r)!.prompt).not.toMatch(/goes in your return as a doubt|and in your return\./);
  });
});
