import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { MARK } from "../../src/changes/pr.js";
import { git } from "./project.js";

/**
 * The steps of `action.yml` as a runner takes them, over a checkout like the one of `actions/checkout`: one commit deep and
 * already joined to its base. `gh` is a script that answers what GitHub would and keeps what it is sent.
 */
const ROOT = resolve(import.meta.dirname, "../../../..");
interface Step { name?: string; uses?: string; run?: string; env?: Record<string, string> }
let dir: string, work: string, steps: Step[], env: NodeJS.ProcessEnv;

const GH = `#!/usr/bin/env node
const fs = require("fs"), args = process.argv.slice(2), all = args.join(" "), dir = process.env.FAKE_GH;
if (!process.env.GH_TOKEN) { console.error("gh auth login"); process.exit(4); }
if (all.includes("mutation(")) {
  if (process.env.FAKE_DENY) { console.error("Resource not accessible by integration"); process.exit(1); }
  fs.copyFileSync(args.find((a) => a.startsWith("body=@")).slice(6), dir + "/comment.md"); fs.appendFileSync(dir + "/sent", all.includes("updateIssueComment") ? "update\\n" : "add\\n"); console.log("{}");
} else if (all.includes("comments(first")) {
  const old = fs.existsSync(dir + "/comment.md") ? [{ id: "C1", body: fs.readFileSync(dir + "/comment.md", "utf8") + "older", viewerDidAuthor: true }] : [];
  console.log(JSON.stringify({ data: { repository: { pullRequest: { id: "PR", comments: { pageInfo: { hasNextPage: false }, nodes: old } } } } }));
} else console.log(fs.readFileSync(dir + "/heads.json", "utf8"));
`;
const code = (a: string, b: string) => ["export function one() {", `  return ${a};`, "}", "", "export function two() {", `  return ${b};`, "}", ""].join("\n");

beforeAll(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "flowbrain-action-")));
  steps = (parse(await readFile(join(ROOT, "action.yml"), "utf8")) as { runs: { steps: Step[] } }).runs.steps;
  const src = join(dir, "src"), bare = join(dir, "remote.git"), bin = join(dir, "bin"), url = "https://github.com/shop/shop-api.git";
  await mkdir(join(src, ".flowbrain"), { recursive: true });
  await mkdir(join(src, "src"));
  await mkdir(bin);
  git(dir, "init", "-q", "--bare", "-b", "main", bare);
  git(src, "init", "-q", "-b", "main");
  const save = async (text: string, message: string) => { await writeFile(join(src, "src/code.ts"), text); git(src, "add", "-A"); git(src, "commit", "-q", "-m", message); return git(src, "rev-parse", "HEAD"); };
  await writeFile(join(src, ".flowbrain/flowbrain.yaml"), "version: 1\nbrains:\n  - name: api\n    repos: [{ path: .. }]\n");
  await writeFile(join(src, ".flowbrain/.gitignore"), "*/_build/\nflowbrain.html\n");
  await writeFile(join(src, "package.json"), '{ "name": "shop-api" }\n');
  await save(code("1", "1"), "start");
  git(src, "checkout", "-q", "-b", "a");
  const a = await save(code("2", "1"), "a");
  git(src, "checkout", "-q", "-b", "b", "main");
  const b = await save(code("3", "1"), "b");
  git(src, "checkout", "-q", "--detach", "main");
  git(src, "merge", "-q", "--no-ff", "-m", "Merge a into main", "a");
  git(src, "push", "-q", bare, "main", "a", "b", "HEAD:refs/pull/1/merge");

  work = join(dir, "work");
  await mkdir(work);
  git(work, "init", "-q", "-b", "main");
  git(work, "remote", "add", "origin", url);
  git(work, "config", `url.file://${bare}.insteadOf`, url);
  git(work, "fetch", "-q", "--depth=1", "origin", "+refs/pull/1/merge:refs/remotes/pull/1/merge");
  git(work, "checkout", "-q", "--detach", "refs/remotes/pull/1/merge");

  const node = (number: number, branch: string, oid: string) => ({ number, title: `PR ${branch}`, url: `https://github.com/shop/shop-api/pull/${number}`, isDraft: false, headRefName: branch, baseRefName: "main", headRefOid: oid, headRepository: { nameWithOwner: "shop/shop-api" }, author: { login: "ana" } });
  await writeFile(join(dir, "heads.json"), JSON.stringify({ data: { repository: { pullRequests: { pageInfo: { hasNextPage: false }, nodes: [node(1, "a", a), node(2, "b", b)] } } } }));
  await writeFile(join(dir, "event.json"), JSON.stringify({ pull_request: { number: 1 } }));
  await writeFile(join(bin, "gh"), GH);
  await writeFile(join(bin, "flowbrain"), `#!/bin/sh\nexec "${join(ROOT, "node_modules/.bin/tsx")}" "${join(ROOT, "packages/cli/src/main.ts")}" "$@"\n`);
  for (const f of ["gh", "flowbrain"]) await chmod(join(bin, f), 0o755);
  env = { PATH: `${bin}:${process.env["PATH"]}`, HOME: dir, GIT_CONFIG_GLOBAL: "/dev/null", FAKE_GH: dir, GITHUB_WORKSPACE: work, GITHUB_EVENT_PATH: join(dir, "event.json"), GITHUB_STEP_SUMMARY: join(dir, "summary.md") };
}, 60_000);
afterAll(() => rm(dir, { recursive: true, force: true }));

/** A step with its expressions replaced by the values of the inputs, run like `shell: bash` runs it. */
const step = (name: string, inputs: Record<string, string> = {}, more: NodeJS.ProcessEnv = {}) => {
  const s = steps.find((x) => x.name === name)!, values: Record<string, string> = { path: ".", root: "", lang: "en", "run-extractors": "false", comment: "true", token: "t0", ...inputs };
  const own = Object.fromEntries(Object.entries(s.env ?? {}).map(([k, v]) => [k, v.replace(/\$\{\{ inputs\.([\w-]+) \}\}/g, (_, x: string) => values[x]!)]));
  return execFileSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", s.run!], { cwd: work, encoding: "utf8", env: { ...env, ...own, ...more }, stdio: ["ignore", "pipe", "pipe"] });
};

describe("action.yml", () => {
  it("never puts an expression inside a script, and gives the token only to the step that reads GitHub", () => {
    for (const s of steps) expect(s.run ?? "").not.toContain("${{");
    expect(steps.filter((s) => JSON.stringify(s.env ?? {}).includes("inputs.token")).map((s) => s.name)).toEqual(["Report"]);
  });

  it.skipIf(process.platform === "win32")("indexes the checkout of a pull request and leaves one comment, that the next run replaces", async () => {
    step("Bring the whole history");
    expect(git(work, "rev-parse", "--is-shallow-repository")).toBe("false");
    step("Index the code");
    step("Report");
    const comment = await readFile(join(dir, "comment.md"), "utf8");
    expect(comment.startsWith(MARK)).toBe(true);
    expect(comment).toContain("1 open pull request touches the same");
    expect(comment).toContain("**Git cannot merge both:** `src/code.ts`");
    expect(comment).toContain("**Both change:** `one`");
    expect(await readFile(join(dir, "summary.md"), "utf8")).toBe(comment);

    step("Report", { lang: "es" });
    expect(await readFile(join(dir, "sent"), "utf8")).toBe("add\nupdate\n");
    expect(await readFile(join(dir, "comment.md"), "utf8")).toContain("Los dos cambian");

    // A token that cannot write is a mistake in the workflow, and it has to be seen.
    expect(() => step("Report", {}, { FAKE_DENY: "1" })).toThrow(/not accessible/);
    // Without comment, only the summary.
    await writeFile(join(dir, "summary.md"), "");
    step("Report", { comment: "false" });
    expect(await readFile(join(dir, "summary.md"), "utf8")).toContain("Reach");
    expect((await readFile(join(dir, "sent"), "utf8")).split("\n")).toHaveLength(3);
  }, 120_000);
});
