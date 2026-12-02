import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadContext, compileDir, type Context } from "@flowbrain/core";
import { writeRules, mergeBlock, generateRules, RULES_END_MARK, RULES_START_MARK, repoOf } from "../src/index.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
let dir: string;
let ctx: Context;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-reglas-"));
  for (const d of ["product", "technology", "_build"]) await cp(join(ROOT, "fixtures/checkout", d), join(dir, "brain", d), { recursive: true });
  await compileDir(join(dir, "brain"));
  ctx = await loadContext(join(dir, "brain"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("flowbrain gen", () => {
  it("points to the repo node, its services and its dependencies", () => {
    const r = generateRules("claude", ctx, repoOf(ctx, "shop"));
    expect(r.path).toBe("CLAUDE.md");
    expect(r.content.startsWith(`${RULES_START_MARK}\n## FlowBrain\n\nThis repo is \`repo-shop\``)).toBe(true);
    expect(r.content).toContain("- `svc-payments` — Cobra pedidos a través de la pasarela y registra cada pago. Depends on: `ext-gateway`, `table-payments`. Used by: `ext-gateway`, `svc-bff`.");
    expect(r.content.endsWith(`${RULES_END_MARK}\n`)).toBe(true);
  });

  it("cursor and windsurf carry their frontmatter and the same block", () => {
    const repo = repoOf(ctx, "repo-shop");
    const c = generateRules("cursor", ctx, repo);
    const w = generateRules("windsurf", ctx, repo);
    expect(c.path).toBe(".cursor/rules/flowbrain.mdc");
    expect(c.content).toMatch(/^---\ndescription: .+\nalwaysApply: true\n---\n\n## FlowBrain\n/);
    expect(w.path).toBe(".windsurf/rules/flowbrain.md");
    expect(w.content).toMatch(/^---\ntrigger: always_on\n---\n\n## FlowBrain\n/);
    expect(c.content.split("---\n\n")[1]).toBe(w.content.split("---\n\n")[1]);
  });

  it("without a repo node it generates the generic block", () => {
    const r = generateRules("agents", ctx, repoOf(ctx, "otro-repo"));
    expect(r.repo).toBeNull();
    expect(r.content).not.toContain("This repo is");
    expect(r.content).toContain("`find_node`");
  });

  it("merges between markers without touching the rest, and is idempotent", async () => {
    const r = generateRules("claude", ctx, repoOf(ctx, "shop"));
    const repo = join(dir, "repo");
    await cp(join(ROOT, "fixtures/repos/shop"), repo, { recursive: true });
    await writeFile(join(repo, "CLAUDE.md"), "# Own rules\n\nDo not touch.\n");
    expect(await writeRules(repo, r)).toBe(true);
    const afterFirst = await readFile(join(repo, "CLAUDE.md"), "utf8");
    expect(afterFirst).toBe(`# Own rules\n\nDo not touch.\n\n${r.content}`);
    expect(await writeRules(repo, r)).toBe(false);
    await writeFile(join(repo, "CLAUDE.md"), `${afterFirst}\n## After\n`);
    const other = generateRules("claude", ctx, null);
    await writeRules(repo, other);
    expect(await readFile(join(repo, "CLAUDE.md"), "utf8")).toBe(`# Own rules\n\nDo not touch.\n\n${other.content}\n## After\n`);
    expect(mergeBlock(null, r.content)).toBe(r.content);
  });

  it("replaces a block written with the markers from before the rename, without duplicating it", () => {
    const old = "# Project\n\n<!-- brain:reglas:inicio -->\nold rules\n<!-- brain:reglas:fin -->\n\nRest\n";
    const fresh = mergeBlock(old, `${RULES_START_MARK}\nnew rules\n${RULES_END_MARK}\n`);
    expect(fresh).toBe(`# Project\n\n${RULES_START_MARK}\nnew rules\n${RULES_END_MARK}\n\nRest\n`);
  });

  it("replaces a block written with the Spanish markers `flowbrain:reglas:*` and writes only the new ones", () => {
    const old = "# Project\n\n<!-- flowbrain:reglas:inicio -->\nold rules\n<!-- flowbrain:reglas:fin -->\n\nRest\n";
    const fresh = mergeBlock(old, `${RULES_START_MARK}\nnew rules\n${RULES_END_MARK}\n`);
    expect(fresh).toBe(`# Project\n\n${RULES_START_MARK}\nnew rules\n${RULES_END_MARK}\n\nRest\n`);
    expect(fresh).not.toContain("reglas:");
    expect(RULES_START_MARK).toBe("<!-- flowbrain:rules:start -->");
    expect(RULES_END_MARK).toBe("<!-- flowbrain:rules:end -->");
  });
});
