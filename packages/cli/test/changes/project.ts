import { execFileSync } from "node:child_process";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { readRegistry, type ChangeReviewer } from "@flowbrain/core";
import { applyBrain } from "../../src/brains.js";
import type { PrReader, RemotePr } from "../../src/changes/providers.js";

/**
 * A project with two repos and two hosts: a front end in Bitbucket and a back end in GitHub. Both have a pull request from
 * the same branch, `feat/pause-subscription`: the back end's adds "pause" and "resume" and changes the monthly renewal,
 * which reuses its repository. Its tests run with a fake `vitest` that leaves the JSON and the lcov a real one would.
 */
export const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_AUTHOR_NAME: "Ana", GIT_AUTHOR_EMAIL: "a@a", GIT_COMMITTER_NAME: "Ana", GIT_COMMITTER_EMAIL: "a@a" } }).trim();

export const FAKE_VITEST = `#!/usr/bin/env node
const fs = require("fs"), path = require("path"), args = process.argv.slice(2);
const arg = (p) => (args.find((a) => a.startsWith(p)) || "").slice(p.length);
const files = args.filter((a) => !a.startsWith("-") && a !== "run");
const testResults = files.map((f) => ({ name: path.resolve(f), status: "passed", assertionResults: [...fs.readFileSync(f, "utf8").matchAll(/it\\("([^"]+)"/g)].map((m) => ({ fullName: m[1], title: m[1], status: "passed", failureMessages: [] })) }));
fs.writeFileSync(arg("--outputFile="), JSON.stringify({ testResults }));
const dir = arg("--coverage.reportsDirectory=");
fs.mkdirSync(dir, { recursive: true });
// Every statement line counts; the ones marked in the code as not covered never ran.
const lcov = fs.readdirSync("src").map((f) => "SF:src/" + f + "\\n" + fs.readFileSync("src/" + f, "utf8").split("\\n").flatMap((l, i) => (/^    \\S/.test(l) && !/^    }/.test(l) ? ["DA:" + (i + 1) + "," + (/never/.test(l) ? 0 : 1)] : [])).join("\\n") + "\\nend_of_record").join("\\n");
fs.writeFileSync(path.join(dir, "lcov.info"), lcov);
`;

const CONTROLLER = (more: string[]) => [
  'import { Router, type Request, type Response } from "express";',
  'import { subscriptions } from "./subscription.service";',
  "export async function renew(req: Request, res: Response) { res.json(await subscriptions.renew()); }",
  ...more.filter((x) => x.startsWith("export")),
  "export const router = Router();",
  'router.post("/subscriptions/renew", renew);',
  ...more.filter((x) => x.startsWith("router")),
];
const SERVICE = (more: string[]) => ['import { repo } from "./subscription.repository";', "export class SubscriptionService {", "  async renew() {", "    const due = await repo.findRenewable();", "    return due;", "  }", ...more, "}", "export const subscriptions = new SubscriptionService();"];
const REPOSITORY = (filter: string[], more: string[]) => [
  'import { pool } from "./db";', "export class SubscriptionRepository {", "  async findRenewable() {", '    const r = await pool.query("SELECT id, status FROM subscription");', ...filter, "  }", ...more, "}", "export const repo = new SubscriptionRepository();",
];
const FEATURE = (cases: string[], specs: string[]) => [
  "---", "id: feat-subscriptions", "type: feat", "name: Subscriptions", "summary: Subscriptions of a client.", "code:", "  - repo-shop-api:src", "cases:", ...cases, "specs:", ...specs, "---", "", "Subscriptions.",
];

export interface Project { dir: string; registry: string; api: string; web: string; prs: PrReader; head: string }

export async function createProject(dir: string): Promise<Project> {
  const api = join(dir, "repos/shop-api"), web = join(dir, "repos/shop-web"), registry = join(dir, ".flowbrain");
  const w = async (root: string, path: string, lines: string[] | string) => {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), typeof lines === "string" ? lines : lines.join("\n") + "\n");
  };
  const commit = (root: string, text: string) => { git(root, "add", "-A"); git(root, "commit", "-q", "-m", text); return git(root, "rev-parse", "HEAD"); };

  // The remotes are bare folders on this machine behind the hosts' addresses.
  for (const [root, url] of [[api, "git@github.com:shop/shop-api.git"], [web, "git@bitbucket.org:shop/shop-web.git"]] as const) {
    await mkdir(root, { recursive: true });
    const bare = `${root}.git`;
    git(dir, "init", "-q", "--bare", "-b", "main", bare);
    git(root, "init", "-q", "-b", "main");
    git(root, "remote", "add", "origin", url);
    git(root, "config", `url.${bare}.insteadOf`, url);
    await w(root, ".gitignore", "node_modules\n");
  }
  await w(api, "package.json", '{ "name": "shop-api", "dependencies": { "express": "4", "pg": "8" }, "devDependencies": { "vitest": "3" } }');
  await w(api, "node_modules/.bin/vitest", FAKE_VITEST);
  await chmod(join(api, "node_modules/.bin/vitest"), 0o755);
  await w(api, "node_modules/vitest/package.json", '{ "name": "vitest", "version": "3.0.0" }');
  await w(api, "node_modules/@vitest/coverage-v8/package.json", '{ "name": "@vitest/coverage-v8", "version": "3.0.0" }');
  await w(api, "src/db.ts", ['import { Pool } from "pg";', "export const pool = new Pool();"]);
  await w(api, "src/subscription.controller.ts", CONTROLLER([]));
  await w(api, "src/subscription.service.ts", SERVICE([]));
  await w(api, "src/subscription.repository.ts", REPOSITORY(["    return r.rows;"], []));
  await w(api, "test/renew.test.ts", ['import { subscriptions } from "../src/subscription.service";', 'it("charges the ones that renew today", () => subscriptions.renew());']);
  commit(api, "Monthly renewal");
  git(api, "push", "-q", "-u", "origin", "main");

  await w(web, "package.json", '{ "name": "shop-web", "dependencies": { "react": "19", "react-router-dom": "7" } }');
  await w(web, "src/App.tsx", ['import { Route, Routes } from "react-router-dom";', 'import { Subscription } from "./Subscription";', "export function App() {", '  return <Routes><Route path="/subscription" element={<Subscription />} /></Routes>;', "}"]);
  await w(web, "src/Subscription.tsx", ['import { usePause, useResume } from "./hooks";', "export function Subscription() {", "  usePause();", "  useResume();", "  return <div>subscription</div>;", "}"]);
  const HOOKS = ["const API_URL = import.meta.env.VITE_API_URL;", "export async function usePause() {", '  return fetch(`${API_URL}/subscriptions/pause`, { method: "POST" });', "}", "export async function useResume() {", '  return fetch(`${API_URL}/subscriptions/resume`, { method: "POST" });', "}"];
  await w(web, "src/hooks.ts", HOOKS);
  commit(web, "Subscription screen");
  git(web, "push", "-q", "-u", "origin", "main");

  // The same branch in the two repos.
  git(web, "checkout", "-q", "-b", "feat/pause-subscription");
  await w(web, "src/hooks.ts", ["// Pause and resume from the client's screen.", ...HOOKS]);
  const webHead = commit(web, "Pause from the screen");
  git(web, "push", "-q", "origin", "feat/pause-subscription");
  git(web, "checkout", "-q", "main");

  git(api, "checkout", "-q", "-b", "feat/pause-subscription");
  await w(api, "src/subscription.controller.ts", CONTROLLER([
    "export async function pause(req: Request, res: Response) { res.json(await subscriptions.pause(req.body.id)); }",
    "export async function resume(req: Request, res: Response) { res.json(await subscriptions.resume(req.body.id)); }",
    'router.post("/subscriptions/pause", pause);', 'router.post("/subscriptions/resume", resume);',
  ]));
  await w(api, "src/subscription.service.ts", SERVICE(["  async pause(id: string) {", "    if (!id) throw new Error(\"no id\");", "    return repo.pause(id);", "  }", "  async resume(id: string) {", "    if (!id) throw new Error(\"no id\");", "    const price = 10; // never tested", "    return repo.resume(id, price); // never tested", "  }"]));
  await w(api, "src/subscription.repository.ts", REPOSITORY(['    const active = r.rows.filter((s: { status: string }) => s.status !== "paused");', "    return active;"], [
    "  async pause(id: string) {", "    return pool.query(\"UPDATE subscription SET status = 'paused' WHERE id = $1\", [id]);", "  }",
    "  async resume(id: string, price: number) {", "    return pool.query(\"UPDATE subscription SET status = 'active', price = $2 WHERE id = $1\", [id, price]); // never tested", "  }",
  ]));
  await w(api, "test/pause.test.ts", ['import { subscriptions } from "../src/subscription.service";', 'it("pauses a subscription", () => subscriptions.pause("1"));', 'it("rejects without a subscription", () => subscriptions.resume(""));']);
  const head = commit(api, "Pause and resume a subscription");
  git(api, "push", "-q", "origin", "feat/pause-subscription");
  git(api, "checkout", "-q", "main");

  // A branch with no pull request, open in an added worktree with a file to commit, and one that exists only here.
  git(api, "worktree", "add", "-q", "-b", "fix/retry", join(dir, "wt/retry"));
  await w(join(dir, "wt/retry"), "src/retry.ts", ["export const RETRIES = 3;"]);
  commit(join(dir, "wt/retry"), "Retry");
  await w(join(dir, "wt/retry"), "src/extra.ts", ["export const EXTRA = 1;"]);
  git(web, "branch", "feat/price-filter", "feat/pause-subscription");

  await w(registry, "flowbrain.yaml", ["version: 1", "brains:", "  - name: web", "    repos: [{ path: ../repos/shop-web }]", "  - name: api", "    repos: [{ path: ../repos/shop-api }]", "communication:", "  - { between: [web, api], active: true }"]);
  const S = "repo-shop-api:src/subscription.service.ts", R = "repo-shop-api:src/subscription.repository.ts";
  const spec = (id: string, text: string, file: string, tests: string[]) => [`  - id: ${id}`, `    text: "${text}"`, "    type: business", "    files:", `      - "${file}"`, ...(tests.length ? ["    tests:", ...tests.map((t) => `      - "repo-shop-api:test/${t}"`)] : [])];
  // A page names repos the index already knows: first the index, then the page.
  const apply = async () => {
    const r = await readRegistry(registry);
    for (const b of r.brains) {
      const x = await applyBrain(b);
      const errors = [...x.errors, ...x.repos.filter((y) => y.error).map((y) => y.error!)];
      if (errors.length) throw new Error(errors.join("\n"));
    }
  };
  await apply();
  await w(registry, "api/product/feat-subscriptions.md", FEATURE(
    ["  - { id: pause, name: Pause a subscription, specs: [stops-charging] }", "  - { id: resume, name: Resume a subscription, specs: [only-paused, keeps-price] }", "  - { id: renew, name: Charge the monthly renewal, specs: [charges-today, skips-paused] }"],
    [
      ...spec("stops-charging", "The client pauses and is not charged.", `${S}#L8`, ["pause.test.ts::pauses a subscription"]),
      ...spec("only-paused", "Only an existing subscription can be resumed.", `${S}#L12`, ["pause.test.ts::rejects without a subscription"]),
      ...spec("keeps-price", "On resuming it keeps its price.", `${S}#L13`, []),
      ...spec("charges-today", "It is charged the day it renews.", `${S}#L4`, ["renew.test.ts::charges the ones that renew today"]),
      ...spec("skips-paused", "A paused subscription is not charged.", `${R}#L5`, []),
    ],
  ));
  await apply();

  const reviewer = (name: string, state: ChangeReviewer["state"]): ChangeReviewer => ({ name, state });
  const pr = (o: Partial<RemotePr>): RemotePr => ({
    number: 1, title: "", description: "", url: "", draft: false, branch: "feat/pause-subscription", base: "main", headSha: "", headRepo: null, author: "Ana Ruiz", updated: new Date().toISOString(), commits: 1,
    ci: { state: "passed", passed: 5, total: 5, pending: [] }, reviewers: [], conflicts: false, ...o,
  });
  const prs: PrReader = {
    open: async (x) => x.provider === "github"
      ? [pr({ number: 84, title: "Pause and resume a subscription", description: "The client can pause between 1 and 90 days.\n\nIt is not charged meanwhile.", url: "https://github.com/shop/shop-api/pull/84", headSha: head, reviewers: [reviewer("Leo Paz", "approved"), reviewer("Mora Gil", "pending")] })]
      : [pr({ number: 211, title: "Screen to pause the subscription", url: "https://bitbucket.org/shop/shop-web/pull-requests/211", headSha: webHead, reviewers: [reviewer("Leo Paz", "pending")] })],
  };
  return { dir, registry, api, web, prs, head };
}
