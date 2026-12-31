import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { annotate, rulesBlock, severalBrainsContext, UNDERSTOOD_REMINDER, extractNotes, hookSessionEnd, transcriptNotes } from "../src/index.js";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "flowbrain-notes-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("extractNotes", () => {
  it("recognizes the mark with page and generated ids, bullets and backticks", () => {
    const t = [
      "Done, I changed the client.",
      "flowbrain-note svc-payments: no longer calls the gateway directly, it uses a queue",
      "- `flowbrain-note svc-bff:POST:/checkout: now returns 202`",
      "> flowbrain-note ext-gateway: the host changed to api2",
      "text with flowbrain-note in the middle: does not count",
    ].join("\n");
    expect(extractNotes(t)).toEqual([
      { id: "svc-payments", text: "no longer calls the gateway directly, it uses a queue" },
      { id: "svc-bff:POST:/checkout", text: "now returns 202" },
      { id: "ext-gateway", text: "the host changed to api2" },
    ]);
  });
});

describe("extractNotes with the previous mark", () => {
  it("still recognizes `flowbrain-nota` (CLAUDE.md files written before the rename)", () => {
    const t = ["flowbrain-nota svc-payments: uses a queue", "- `flowbrain-nota svc-bff:POST:/checkout: now returns 202`", "flowbrain-note ext-gateway: new mark"].join("\n");
    expect(extractNotes(t)).toEqual([
      { id: "svc-payments", text: "uses a queue" },
      { id: "svc-bff:POST:/checkout", text: "now returns 202" },
      { id: "ext-gateway", text: "new mark" },
    ]);
  });
});

describe("hook SessionEnd", () => {
  const transcript = [
    { type: "user", message: { content: "flowbrain-note svc-x: this was written by the user, it does not count" } },
    { type: "assistant", message: { content: [{ type: "text", text: "flowbrain-note svc-payments: uses a queue" }, { type: "tool_use", name: "Bash" }] } },
    { type: "assistant", message: { content: [{ type: "text", text: "flowbrain-note svc-payments: uses a queue" }] } },
    "broken line {",
    { type: "assistant", message: { content: [{ type: "text", text: "flowbrain-note table-payments: has a new column `currency`" }] } },
  ]
    .map((x) => (typeof x === "string" ? x : JSON.stringify(x)))
    .join("\n");

  it("only takes the assistant's notes, ignores broken lines and does not duplicate", () => {
    expect(transcriptNotes(transcript)).toEqual([
      { id: "svc-payments", text: "uses a queue" },
      { id: "svc-payments", text: "uses a queue" },
      { id: "table-payments", text: "has a new column `currency`" },
    ]);
  });

  it("writes _drafts/notes/<id>.md and is idempotent", async () => {
    const t = join(dir, "t.jsonl");
    await writeFile(t, transcript);
    const brain = join(dir, "brain");
    expect(await hookSessionEnd({ session_id: "abc", transcript_path: t }, brain)).toEqual(["_drafts/notes/svc-payments.md", "_drafts/notes/table-payments.md"]);
    expect(await readFile(join(brain, "_drafts/notes/svc-payments.md"), "utf8")).toBe("# Notes on `svc-payments`\n\n- uses a queue (session abc)\n");
    expect(await hookSessionEnd({ session_id: "abc", transcript_path: t }, brain)).toEqual([]);
    await annotate(brain, [{ id: "svc-payments", text: "something else" }], "manual");
    expect(await readFile(join(brain, "_drafts/notes/svc-payments.md"), "utf8")).toBe("# Notes on `svc-payments`\n\n- uses a queue (session abc)\n- something else (manual)\n");
  });

  it("generated ids are saved with a safe file name", async () => {
    expect(await annotate(dir, [{ id: "svc-bff:POST:/checkout", text: "x" }], "manual")).toEqual(["_drafts/notes/svc-bff_POST_checkout.md"]);
  });

  it("the rules block teaches the mark", () => {
    expect(rulesBlock()).toContain("flowbrain-note <node-id>: <what changed>");
  });

  it("the rules block asks to say what was understood before the first edit, and when to wait", () => {
    const b = rulesBlock();
    expect(b.indexOf("Before the first edit of a change (not for a question)")).toBeGreaterThan(0);
    expect(b.indexOf("Before the first edit of a change")).toBeLessThan(b.indexOf("While you develop:"));
    for (const t of ["**What they want:**", "**What it touches:**", "**Which rules it meets:**", "**What is not clear:**", "Then go on without waiting, unless", "contradicts a `confirmed` rule"]) expect(b).toContain(t);
  });

  it("each message reminds it, inside a repo and in a folder with several", async () => {
    const several = JSON.parse(severalBrainsContext([{ name: "a", repos: ["x"] }])).hookSpecificOutput.additionalContext as string;
    expect(several).toContain(UNDERSTOOD_REMINDER);
    expect(several.trimEnd().endsWith("</flowbrain-context>")).toBe(true);
  });

  it("the rules block teaches keeping the graph up to date while developing", () => {
    const b = rulesBlock();
    expect(b).toContain("The graph only sees committed code");
    expect(b).toContain("`unassigned` (`flowbrain unassigned`)");
    expect(b).toContain("_drafts/product/feat-<id>.md");
    expect(b).toContain("`flowbrain promote`");
    // A new feature carries its specifications in the draft; one that changes updates them.
    expect(b).toMatch(/_drafts\/product\/feat-<id>\.md[^\n]*specifications[^\n]*specs --guide/);
    expect(b).toMatch(/existing feature[^\n]*\/flowbrain-specs/);
  });
});
