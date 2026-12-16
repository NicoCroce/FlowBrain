import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { diffReader } from "../../src/changes/diff.js";
import { pageRules, reviewsOf, writeReviews } from "../../src/changes/existing.js";
import type { ChangeTarget } from "../../src/changes/target.js";

/** The rules a branch edits in the project's pages come from git, not from the pages on disk. */
let dir: string, repo: string, outside: string;
const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { cwd: repo, encoding: "utf8" }).trim();
const page = (id: string, rules: Record<string, string>) => `---\nid: ${id}\ntype: feat\nname: ${id}\nspecs:\n${Object.entries(rules).map(([k, v]) => `  - id: ${k}\n    text: ${v}\n    type: business\n`).join("")}---\n`;
const w = async (p: string, text: string) => { const f = join(repo, p); await mkdir(dirname(f), { recursive: true }); await writeFile(f, text); };
const commit = () => { git("add", "-A"); git("commit", "-qm", "x"); return git("rev-parse", "HEAD"); };
const target = (o: Partial<ChangeTarget>): ChangeTarget => ({ id: "x", brain: "shop", brains: ["shop"], repoId: "repo-x", name: "x", clone: repo, base: null, head: "", checkout: null, uncommitted: false, ...o });
const read = async (t: ChangeTarget, root = join(repo, ".flowbrain/shop")) => { const r = await pageRules(t, root, await diffReader.files(t)); return r && { known: r.known, before: [...r.before], after: [...r.after] }; };
let empty: string, base: string, head: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-existing-"));
  repo = join(dir, "repo"); outside = join(dir, "elsewhere/shop");
  await mkdir(repo, { recursive: true }); await mkdir(outside, { recursive: true });
  git("init", "-q", "-b", "main");
  await w("a.ts", "1\n");
  empty = commit();
  await w(".flowbrain/shop/product/feat-pay.md", page("feat-pay", { limit: "The limit is 5.", once: "It is charged once." }));
  await w(".flowbrain/shop/product/feat-other.md", page("feat-other", { z: "Z." }));
  base = commit();
  await w(".flowbrain/shop/product/feat-pay.md", page("feat-pay", { limit: "The limit is 10." }));
  await w(".flowbrain/shop/technology/svc.md", "x\n");
  head = commit();
  git("switch", "-qc", "elsewhere", empty);
});
afterAll(() => rm(dir, { recursive: true, force: true }));

describe("rules the project's pages already had", () => {
  it("gives how each one was and how the change leaves it, only of the pages it touches, whatever is on disk", async () => {
    expect(await read(target({ base, head }))).toEqual({ known: true, before: [["feat-pay|limit", "The limit is 5."], ["feat-pay|once", "It is charged once."]], after: [["feat-pay|limit", "The limit is 10."]] });
  });
  it("in a brain with no rule written, the change is when they were written down: it does not know which are new", async () => {
    expect(await read(target({ base: empty, head: base }))).toMatchObject({ known: false, before: [], after: [["feat-other|z", "Z."], ["feat-pay|limit", "The limit is 5."], ["feat-pay|once", "It is charged once."]] });
  });
  it("a new page among others with rules says its rules are new", async () => {
    git("switch", "-q", "main");
    await w(".flowbrain/shop/product/feat-new.md", page("feat-new", { n: "New." }));
    const t = target({ base: head, head, checkout: repo, uncommitted: true });
    expect(await read(t)).toEqual({ known: true, before: [], after: [["feat-new|n", "New."]] });
  });
  it("a brain outside the repository, or a change with no base, says nothing", async () => {
    expect(await read(target({ base, head }), outside)).toBeNull();
    expect(await pageRules(target({ head }), join(repo, ".flowbrain/shop"), [])).toBeNull();
  });
  it("what a person looked at is kept, and can be taken back", async () => {
    expect(await reviewsOf(outside)).toEqual({});
    await writeReviews(outside, ["a", "b"], true);
    await writeReviews(outside, ["a"], false);
    expect(Object.keys(await reviewsOf(outside))).toEqual(["b"]);
  });
});
