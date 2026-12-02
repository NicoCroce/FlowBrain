import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { brainFileParts, readBrainCalls, readBrainChecks, repoFolder } from "../src/index.js";

/**
 * Per-repo brain files (dec. 321): study subagents running at the same time each write their repo's checks and calls in
 * `repos/<repo>/`, and FlowBrain reads them together with the brain-level files (the earlier layout, still valid).
 */
const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));
async function brain(files: Record<string, string>) {
  const root = await mkdtemp(join(tmpdir(), "brain-repo-files-"));
  dirs.push(root);
  for (const [p, t] of Object.entries(files)) {
    await mkdir(dirname(join(root, p)), { recursive: true });
    await writeFile(join(root, p), t);
  }
  return root;
}

describe("per-repo brain files", () => {
  it("the brain-level file comes first, then each repo's in name order; a folder without the file is skipped", async () => {
    const root = await brain({ "checks.yaml": "controls: []\n", "repos/repo-b/checks.yaml": "controls: []\n", "repos/repo-a/checks.yaml": "controls: []\n", "repos/repo-c/notes.md": "# c\n" });
    expect((await brainFileParts(root, "checks.yaml")).map((p) => p.path)).toEqual(["checks.yaml", "repos/repo-a/checks.yaml", "repos/repo-b/checks.yaml"]);
    expect(repoFolder("repo-a")).toBe("repos/repo-a");
  });

  it("checks: the brain's and each repo's are merged; a malformed one says which file it comes from", async () => {
    const root = await brain({
      "checks.yaml": 'controls:\n  - { type: endpoint, method: GET, path: "/a" }\n',
      "repos/repo-api/checks.yaml": 'controls:\n  - { type: screen, path: "/b" }\n  - { type: nada }\n',
      "repos/repo-web/checks.yaml": "controls: [\n",
    });
    const r = await readBrainChecks(root);
    expect(r!.controls).toEqual([{ type: "endpoint", method: "GET", path: "/a" }, { type: "screen", path: "/b" }]);
    expect(r!.malformed).toHaveLength(2);
    expect(r!.malformed[0]).toMatch(/^repos\/repo-api\/checks\.yaml: control 2/);
    expect(r!.malformed[1]).toMatch(/^repos\/repo-web\/checks\.yaml: invalid YAML/);
    expect(await readBrainChecks(await brain({}))).toBeNull();
  });

  it("calls: only per-repo files (no brain-level one) are read too, with their rejections", async () => {
    const root = await brain({
      "repos/repo-web/calls.yaml": ["http:", '  - { from: "repo-web:src/api.ts#load", line: 3, method: get, path: "/orders?x=1" }', "  - { from: nada }", "calls:", '  - { from: "repo-web:src/a.ts#A.run", toward: "repo-web:src/b.ts#B.go", line: 4 }', ""].join("\n"),
    });
    const r = await readBrainCalls(root);
    expect(r!.http).toEqual([{ from: "repo-web:src/api.ts#load", line: 3, method: "GET", path: "/orders" }]);
    expect(r!.calls).toHaveLength(1);
    expect(r!.rejected).toEqual([expect.stringMatching(/^repos\/repo-web\/calls\.yaml: http 2: missing/)]);
  });
});
