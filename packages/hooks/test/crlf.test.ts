import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { annotate, extractNotes, mergeBlock, transcriptNotes, writeRules, RULES_END_MARK, RULES_START_MARK } from "../src/index.js";

const crlf = (s: string) => s.replace(/\n/g, "\r\n");
const BLOCK = `${RULES_START_MARK}\n## FlowBrain\n\nnew\n${RULES_END_MARK}\n`;

describe("hooks and rules with Windows line endings", () => {
  it("replaces the block between markers in a CRLF CLAUDE.md and keeps CRLF", () => {
    const previous = crlf(`# Mine\n\n${RULES_START_MARK}\n## FlowBrain\n\nold\n${RULES_END_MARK}\n\nafter\n`);
    const merged = mergeBlock(previous, BLOCK);
    expect(merged).toBe(crlf(`# Mine\n\n${BLOCK}\nafter\n`));
    expect(merged.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    expect(merged.match(new RegExp(RULES_START_MARK, "g"))).toHaveLength(1);
  });

  it("appends the block to a CRLF file with no markers, and an LF file stays LF", () => {
    expect(mergeBlock(crlf("# Mine\n"), BLOCK)).toBe(crlf(`# Mine\n\n${BLOCK}`));
    expect(mergeBlock("# Mine\n", BLOCK)).toBe(`# Mine\n\n${BLOCK}`);
  });

  it("writeRules is idempotent on a CRLF file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "flowbrain-hooks-"));
    try {
      await writeFile(join(dir, "CLAUDE.md"), crlf("# Mine\n"));
      const rules = { path: "CLAUDE.md", mode: "block" as const, content: BLOCK };
      expect(await writeRules(dir, rules as never)).toBe(true);
      expect(await writeRules(dir, rules as never)).toBe(false);
      expect(await readFile(join(dir, "CLAUDE.md"), "utf8")).toBe(crlf(`# Mine\n\n${BLOCK}`));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("finds notes in CRLF text and in a CRLF transcript", () => {
    expect(extractNotes("hola\r\nflowbrain-note svc-a: cambió\r\n")).toEqual([{ id: "svc-a", text: "cambió" }]);
    const jsonl = ['{"type":"assistant","message":{"content":"flowbrain-note svc-b: otra"}}', ""].join("\r\n");
    expect(transcriptNotes(jsonl)).toEqual([{ id: "svc-b", text: "otra" }]);
  });

  it("does not duplicate a note in a CRLF notes file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "flowbrain-notes-"));
    try {
      await mkdir(join(dir, "_drafts/notes"), { recursive: true });
      await writeFile(join(dir, "_drafts/notes/svc-a.md"), crlf("# Notes on `svc-a`\n\n- cambió (manual)\n"));
      expect(await annotate(dir, [{ id: "svc-a", text: "cambió" }], "manual")).toEqual([]);
      await annotate(dir, [{ id: "svc-a", text: "otra" }], "manual");
      expect(await readFile(join(dir, "_drafts/notes/svc-a.md"), "utf8")).toBe(crlf("# Notes on `svc-a`\n\n- cambió (manual)\n- otra (manual)\n"));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
