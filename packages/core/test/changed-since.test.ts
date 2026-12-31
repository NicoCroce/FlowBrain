import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { INDEX_VERSION, changedSinceIndex, changesSince, codeSinceIndex, inputsFingerprint, stringifyCanonical, uncommittedContent, withChanges, type IndexedRepo } from "../src/index.js";

let dir: string;
const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: dir, encoding: "utf8" }).trim();
const put = async (path: string, text: string) => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), text);
};
const commit = () => (git("add", "-A"), git("commit", "-qm", "x", "--allow-empty"), git("rev-parse", "HEAD"));
const since = async (c: string, before?: Record<string, string>, root = dir) => {
  const r = await changesSince(root, c, before);
  return r && Object.fromEntries([...r].sort());
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "flowbrain-changed-"));
  git("init", "-q");
  for (const f of ["app/a.ts", "app/b.ts", "app/c.ts", "other/x.ts"]) await put(f, `// ${f}\n`);
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe("what changed since the index (dec. 394)", () => {
  it("edited, deleted and new files count the same committed or not; a merge that brings nothing, not at all", async () => {
    const c = commit();
    expect(await since(c)).toEqual({});
    commit();
    expect(await since(c)).toEqual({});
    await put("app/a.ts", "// other\n");
    await rm(join(dir, "app/b.ts"));
    await put("app/new.ts", "//\n");
    const all = { "app/a.ts": "edited", "app/b.ts": "deleted", "app/new.ts": "added" };
    expect(await since(c)).toEqual(all);
    commit();
    expect(await since(c)).toEqual(all);
    // The indexed folder may be one of a monorepo: its paths are relative to it and the rest is not its business.
    await put("other/x.ts", "// other\n");
    expect(await since(c, {}, join(dir, "app"))).toEqual({ "a.ts": "edited", "b.ts": "deleted", "new.ts": "added" });
  });

  it("what was already uncommitted when it was indexed is not a change, until it is touched again", async () => {
    const c = commit();
    await put("app/a.ts", "// draft\n");
    await put("app/new.ts", "//\n");
    await put("app/huge name.ts", "//\n");
    await rm(join(dir, "app/b.ts"));
    const before = await uncommittedContent(dir, c, new Set(["app/a.ts", "app/new.ts", "app/c.ts"]));
    expect(before).toMatchObject({ "app/b.ts": "", "app/huge name.ts": "-" });
    expect(await since(c, before)).toEqual({});
    // Committing it as it was read changes nothing either.
    const next = commit();
    expect(await since(c, before)).toEqual({});
    await put("app/new.ts", "// more\n");
    git("checkout", "-q", c, "--", "app/a.ts", "app/b.ts");
    expect(await since(c, before)).toEqual({ "app/a.ts": "edited", "app/b.ts": "added", "app/new.ts": "edited" });
    expect(next).not.toBe(c);
  });

  it("the brain's own files and installed packages do not count, and it never locks the person's git", async () => {
    const c = commit();
    await put(".flowbrain/flowbrain.yaml", "x");
    await put("app/node_modules/lib/index.js", "x");
    const index = await stat(join(dir, ".git/index"));
    await writeFile(join(dir, ".git/index.lock"), "");
    expect(await since(c)).toEqual({});
    expect((await stat(join(dir, ".git/index"))).mtimeMs).toBe(index.mtimeMs);
  });

  it("without git, or with a commit that is gone, it does not know, and does not say that nothing changed", async () => {
    commit();
    expect(await since("a".repeat(40))).toBeNull();
    await rm(join(dir, ".git"), { recursive: true });
    expect(await since("a".repeat(40))).toBeNull();
  });
});

describe("what an answer says about it", () => {
  const repo = (changes: Array<[string, "edited" | "deleted" | "added"]>, name = "repo-x"): IndexedRepo => ({ repo: name, changes: new Map(changes), files: new Set(["src/a.ts", "src/b.ts"]) });

  it("names the files it cites, by the whole path, and counts the rest of the code", () => {
    const answer = { steps: [{ ev: "repo-x:src/a.ts#L3" }], [`repo-x:src/b.ts`]: 1 };
    expect(changedSinceIndex(answer, [repo([["src/a.ts", "edited"], ["src/b.ts", "deleted"], ["src/new.ts", "added"], ["README.md", "edited"], ["old.ts", "deleted"]])])).toMatchObject({
      files: [{ file: "repo-x:src/a.ts", state: "edited" }, { file: "repo-x:src/b.ts", state: "deleted" }],
      elsewhere: 1,
    });
    for (const near of ["repo-x:src/a.tsx#L1", "repo-x:src/a.ts.snap", "my-repo-x:src/a.ts#L1"]) expect(changedSinceIndex({ ev: near }, [repo([["src/a.ts", "edited"]])])).toEqual({ elsewhere: 1, note: expect.stringContaining("no file of this answer changed") });
    expect(changedSinceIndex({ ev: "Look at repo-x:src/a.ts." }, [repo([["src/a.ts", "edited"]])])!.files).toHaveLength(1);
  });

  it("says nothing if nothing changed, and another brain counts only if it is cited", () => {
    const answer = { ev: "repo-x:src/a.ts#L3" };
    expect(withChanges(answer, [])).toBe(answer);
    expect(withChanges(answer, [repo([["README.md", "edited"]])])).toBe(answer);
    expect(withChanges(answer, [], [repo([["src/a.ts", "edited"]], "repo-y")])).toBe(answer);
    expect(withChanges({ ...answer, other: "repo-y:src/a.ts#L1" }, [], [repo([["src/a.ts", "edited"]], "repo-y")])).toHaveProperty("changedSinceIndex.files");
  });

  it("the content of what was uncommitted does not make the graph look old", () => {
    const manifest = (extra: object) => ({ pages: [], contracts: [], files: [{ path: "_build/files/repo-x.json", content: stringifyCanonical({ repo: "repo-x", version: 1, root: "x", files: [{ path: "a.ts" }], ...extra }) }] }) as unknown as Parameters<typeof inputsFingerprint>[0];
    const plain = inputsFingerprint(manifest({}));
    expect(inputsFingerprint(manifest({ commit: "a", dirty: 2, dirtyFiles: { "a.ts": "x", "{b}.ts": "" } }))).toBe(plain);
    expect(inputsFingerprint(manifest({ files: [{ path: "b.ts" }] }))).not.toBe(plain);
  });
});

describe("whether the code moved since it was indexed, for the header (dec. 412)", () => {
  it("counts the files the index read and new ones of their kind, and its mark only moves when it is indexed again", async () => {
    const c = commit(), brain = join(dir, "app/.flowbrain/shop");
    const indexed = (commit: string) => put("app/.flowbrain/shop/_build/files/repo-app.json", JSON.stringify({ version: INDEX_VERSION, repo: "repo-app", root: "../..", commit, files: ["a.ts", "b.ts", "c.ts"].map((path) => ({ path })) }));
    await indexed(c);
    const before = await codeSinceIndex(brain);
    expect(before.files).toEqual([]);
    await put("app/a.ts", "// other\n"); await rm(join(dir, "app/b.ts")); await put("app/new.ts", "//\n");
    await put("app/README.md", "notes\n"); await put("other/x.ts", "// not of this repo\n");
    const after = await codeSinceIndex(brain);
    expect(after).toEqual({ indexed: before.indexed, last: expect.any(Number), old: false, files: [{ file: "repo-app:a.ts", state: "edited" }, { file: "repo-app:b.ts", state: "deleted" }, { file: "repo-app:new.ts", state: "added" }] });
    await new Promise((r) => setTimeout(r, 10));
    await indexed(commit());
    const again = await codeSinceIndex(brain);
    expect(again.files).toEqual([]);
    expect(again.indexed).not.toBe(before.indexed);
  });

  it("without an index or without git there is nothing to say", async () => {
    expect(await codeSinceIndex(join(dir, "nothing"))).toEqual({ indexed: "", files: [], last: 0, old: false });
    await put("b/_build/files/r.json", JSON.stringify({ repo: "r", root: "..", files: [{ path: "a.ts" }] }));
    // With nothing to compare, that an earlier FlowBrain made it is known all the same (dec. 418).
    expect(await codeSinceIndex(join(dir, "b"))).toMatchObject({ files: [], old: true });
  });
});
