import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readRegistry } from "@flowbrain/core";
import { applyBrain } from "../../src/brains.js";
import { MARK, plain, prComment, prMarkdown, prReport, publishComment, type PrReport } from "../../src/changes/pr.js";
import { createPrReader, type PrHead, type PrReader } from "../../src/changes/providers.js";
import { git } from "./project.js";

/**
 * A back end with several pull requests open at once. The one under review changes `OrderService.total`; each of the others
 * shares something different with it, and the code of all of them moved since: `main` has three lines more on top.
 */
let dir: string, repo: string, registry: string;
const heads: PrHead[] = [];
const reader: PrReader = { open: async () => { throw new Error("not this one"); }, heads: async () => heads };
const w = async (path: string, lines: string[]) => {
  await mkdir(dirname(join(repo, path)), { recursive: true });
  await writeFile(join(repo, path), lines.join("\n") + "\n");
};
const SERVICE = (o: { total?: string[]; cancel?: string; list?: string; more?: string[]; top?: string[] } = {}) => [
  ...(o.top ?? []),
  'import { repo } from "./order.repository";', "export class OrderService {",
  "  async total(id: string) {", ...(o.total ?? ["    const rows = await repo.lines(id);", "    return rows.length;"]), "  }", "",
  ...(o.more ?? []),
  "  async cancel(id: string) {", `    ${o.cancel ?? "return repo.close(id);"}`, "  }", "",
  "  async list() {", `    ${o.list ?? "return repo.all();"}`, "  }", "}", "export const orders = new OrderService();",
];
const REPOSITORY = (lines = "SELECT id FROM order_line WHERE order_id = $1") => [
  'import { pool } from "./db";', "export class OrderRepository {",
  "  async lines(id: string) {", `    return (await pool.query("${lines}", [id])).rows;`, "  }", "",
  "  async close(id: string) {", '    return pool.query("UPDATE orders SET closed = true WHERE id = $1", [id]);', "  }", "",
  "  async all() {", '    return (await pool.query("SELECT id FROM orders")).rows;', "  }", "}", "export const repo = new OrderRepository();",
];
const CONFIG = (entries: string[]) => ["export const config = {", ...entries.map((x) => `  ${x}`), "};"];
const commit = (text: string) => { git(repo, "add", "-A"); git(repo, "commit", "-q", "-m", text); return git(repo, "rev-parse", "HEAD"); };
async function pull(number: number, branch: string, change: () => Promise<unknown>, o: Partial<PrHead> & { from?: string } = {}) {
  const { from, ...rest } = o;
  git(repo, "checkout", "-q", "-b", branch, from ?? "main");
  await change();
  const headSha = commit(branch);
  git(repo, "push", "-q", "origin", branch);
  heads.push({ number, title: branch, url: `https://github.com/shop/shop-api/pull/${number}`, draft: false, branch, base: "main", headSha, headRepo: null, author: "ana", ...rest });
  git(repo, "checkout", "-q", "main");
}
const TOTAL = ["    const rows = await repo.lines(id);", "    return rows.length * 2;"];

beforeAll(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "flowbrain-pr-")));
  repo = join(dir, "shop-api");
  registry = join(dir, ".flowbrain");
  await mkdir(repo);
  git(dir, "init", "-q", "--bare", "-b", "main", `${repo}.git`);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "remote", "add", "origin", "git@github.com:shop/shop-api.git");
  git(repo, "config", `url.${repo}.git.insteadOf`, "git@github.com:shop/shop-api.git");
  await w("package.json", ['{ "name": "shop-api", "dependencies": { "express": "4", "pg": "8" } }']);
  await w("src/db.ts", ['import { Pool } from "pg";', "export const pool = new Pool();"]);
  await w("src/order.repository.ts", REPOSITORY());
  await w("src/order.service.ts", SERVICE());
  await w("src/order.controller.ts", ['import { Router, type Request, type Response } from "express";', 'import { orders } from "./order.service";', "export async function total(req: Request, res: Response) { res.json(await orders.total(req.params.id!)); }", "export const router = Router();", 'router.get("/orders/:id/total", total);']);
  await w("README.md", ["one"]);
  await w("src/config.ts", CONFIG(["a: 1,", "b: 2,", "c: 3,", "d: 4,", "e: 5,", "f: 6,"]));
  commit("start");
  git(repo, "push", "-q", "-u", "origin", "main");

  await pull(2, "feat/same-function", () => w("src/order.service.ts", SERVICE({ total: ["    const rows = await repo.lines(id);", "    console.log(id);", "    return rows.length;"] })));
  await pull(3, "feat/what-it-uses", () => w("src/order.repository.ts", REPOSITORY("SELECT id, price FROM order_line WHERE order_id = $1")), { draft: true });
  await pull(4, "feat/other-method", () => w("src/order.service.ts", SERVICE({ list: "return (await repo.all()).reverse();" })));
  await pull(5, "docs/readme", () => w("README.md", ["one", "two"]));
  await pull(6, "feat/new-method", () => w("src/order.service.ts", SERVICE({ more: ["  async count() {", "    return 1;", "  }", ""] })));
  await pull(9, "feat/config-b", () => w("src/config.ts", CONFIG(["a: 1,", "b: 2,", "c: 3,", "d: 4,", "e: 5,", "f: 6,", "g: 7,"])));
  await pull(7, "feat/lost", async () => w("lost.txt", ["x"]), { headSha: "f".repeat(40), headRepo: "someone/shop-api" });
  heads.at(-1)!.headSha = "f".repeat(40);
  // The code moves in main after they left from it.
  await w("src/order.service.ts", SERVICE({ top: ["// one", "// two", "// three"] }));
  commit("Three lines on top");
  git(repo, "push", "-q", "origin", "main");
  await pull(1, "feat/total", async () => {
    await w("src/order.service.ts", SERVICE({ top: ["// one", "// two", "// three"], total: TOTAL }));
    await w("src/config.ts", CONFIG(["z: 0,", "a: 1,", "b: 2,", "c: 3,", "d: 4,", "e: 5,", "f: 6,"]));
  });
  await pull(8, "feat/total-next", () => w("src/order.service.ts", SERVICE({ top: ["// one", "// two", "// three"], total: [...TOTAL.slice(0, 1), "    return rows.length * 3;"] })), { from: "feat/total", base: "feat/total" });

  await mkdir(registry);
  await writeFile(join(registry, "flowbrain.yaml"), "version: 1\nbrains:\n  - name: api\n    repos: [{ path: ../shop-api }]\n");
  git(repo, "checkout", "-q", "feat/total");
  await index();
}, 120_000);
afterAll(() => rm(dir, { recursive: true, force: true }));

const index = async () => { const r = await applyBrain((await readRegistry(registry)).brains[0]!); if (r.errors.length || r.repos.some((x) => x.error)) throw new Error(JSON.stringify(r)); };
const read = async (o: { number?: number; env?: NodeJS.ProcessEnv; reader?: PrReader } = {}) => prReport(await readRegistry(registry), registry, { cwd: repo, env: {}, reader, ...o });

describe("flowbrain pr", () => {
  it("says what the pull request of this branch reaches and what each other one shares with it", async () => {
    const { report: r } = await read();
    expect(r.pr).toMatchObject({ number: 1 });
    expect(r.into).toBe("main");
    expect(r.endpoints.map((x) => x.name)).toEqual(["GET /orders/{id}/total"]);
    const of = (n: number) => r.others!.find((x) => x.number === n)!;
    const TOTAL_KEY = "repo-shop-api:src/order.service.ts#OrderService.total";

    // Its lines were others when it left from main: it is still the same function.
    expect(of(2)).toMatchObject({ level: "clash", same: [TOTAL_KEY], conflicts: ["src/order.service.ts"] });
    expect(of(3)).toMatchObject({ level: "same", same: [], conflicts: [], draft: true, uses: [{ changes: "other", what: "repo-shop-api:src/order.repository.ts#OrderRepository.lines", by: TOTAL_KEY }] });
    // Another method of the class, or a new one next to it, is only the same file.
    expect(of(4)).toMatchObject({ level: "near", same: [], uses: [], conflicts: [], files: ["src/order.service.ts"] });
    expect(of(6)).toMatchObject({ level: "near", same: [], uses: [], files: ["src/order.service.ts"] });
    expect(of(5)).toMatchObject({ level: "none", files: [] });
    // Each one adds an entry of its own to the same object.
    expect(of(9)).toMatchObject({ level: "near", same: ["repo-shop-api:src/config.ts#config"], conflicts: [] });
    expect(of(8)).toMatchObject({ stacked: "on_this" });
    // One whose commits cannot be brought is said, not left out.
    expect(r.unread.map((x) => x.number)).toEqual([7]);
    expect(r.others!.map((x) => x.number).sort()).toEqual([2, 3, 4, 5, 6, 8, 9]);
  });

  it("writes it for a person, with the stacked ones apart", async () => {
    const text = prMarkdown((await read()).report);
    expect(text.startsWith(MARK)).toBe(true);
    expect(text).toContain("2 open pull requests touch the same");
    expect(text).toContain("**Both change:** `OrderService.total` (`src/order.service.ts`)");
    expect(text).toContain("**#3 changes what this one uses:** `OrderRepository.lines` (`src/order.repository.ts`) ← `OrderService.total`");
    // An entry each in one object: told, but not as a warning.
    expect(text.indexOf("Constants, types and classes both change: `config`")).toBeGreaterThan(text.indexOf("get close"));
    expect(text).toMatch(/Stacked with this one[^\n]*#8/);
    expect(text).toContain("1 pull request could not be compared");
  });

  it("works on the checkout a CI makes, already joined to its base, and takes the number from the event", async () => {
    git(repo, "checkout", "-q", "--detach", "main");
    git(repo, "merge", "-q", "--no-ff", "-m", "merge", "feat/total");
    try {
      await index();
      const event = join(dir, "event.json");
      await writeFile(event, JSON.stringify({ pull_request: { number: 1 } }));
      const { report: r } = await read({ env: { GITHUB_EVENT_PATH: event } });
      expect(r.pr?.number).toBe(1);
      expect(r.files).toBe(2);
      expect(r.others!.find((x) => x.number === 2)?.level).toBe("clash");
      expect(r.others!.find((x) => x.number === 8)?.stacked).toBe("on_this");
    } finally {
      git(repo, "checkout", "-q", "feat/total");
      await index();
    }
  });

  it("a clash with the main branch is said once, and not blamed on each pull request that is ahead", async () => {
    git(repo, "checkout", "-q", "-b", "feat/behind", "main~1");
    await w("src/order.service.ts", SERVICE({ top: ["// zero"] }));
    commit("behind");
    try {
      await index();
      const { report: r } = await read();
      expect(r.pr).toBeNull();
      expect(r.clashes).toEqual(["src/order.service.ts"]);
      expect(r.others!.find((x) => x.number === 1)).toMatchObject({ level: "near", conflicts: [] });
      expect(prMarkdown(r)).toContain("It clashes with main");
    } finally {
      git(repo, "checkout", "-q", "feat/total");
      await index();
    }
  });

  it("does not answer with the index or the checkout of another commit", async () => {
    await expect(read({ number: 2 })).rejects.toThrow("does not have the code of pull request 2");
    await expect(read({ number: 99 })).rejects.toThrow("99 is not open");
    git(repo, "commit", "-q", "--allow-empty", "-m", "more");
    try {
      await expect(read()).rejects.toThrow("is not of this commit");
    } finally {
      git(repo, "reset", "-q", "--hard", "HEAD~1");
    }
  });

  it("without the list of pull requests it still says the reach, and that the rest is not known", async () => {
    const { report: r } = await read({ reader: { open: async () => { throw new Error("HTTP 403"); } } });
    expect(r.others).toBeNull();
    expect(r.endpoints).toHaveLength(1);
    const text = prMarkdown(r);
    expect(text).toContain("it is not known whether another one touches the same");
    expect(text).not.toContain("no other open pull requests");
  });
});

const REPORT: PrReport = { pr: { number: 1, title: "x", url: "u" }, fork: false, head: "a".repeat(40), into: "main", files: 1, level: "low", features: [], screens: [], endpoints: [], tables: [], otherRepos: [], noKnownCaller: [], clashes: [], others: [], unread: [], missing: [], architecture: { broken: [], cycles: [] }, notices: [] };
const HOST = { provider: "github" as const, host: "github.com", owner: "o", repo: "r", url: "" };

describe("the comment", () => {
  it("does not let the title of a pull request write in it", () => {
    const t = plain("Fix @team <img src=x> [here](https://evil.example) `a`\n# big");
    expect(t).not.toMatch(/@team|<img|\n|https:\/\//);
    expect(t).toContain("\\[here\\]");
  });

  it("a report that does not fit is counted, and says where the whole one is", () => {
    const names = Array.from({ length: 4000 }, (_, i) => ({ id: `e${i}`, name: `GET /a/rather/long/path/${i}` }));
    const text = prComment({ ...REPORT, endpoints: names });
    expect(text.length).toBeLessThan(65_536);
    expect(text).toContain("**Endpoints (4000)**");
    expect(text).toContain("summary of the run");
  });

  it("creates one comment, replaces its own on the next run and never touches another person's", async () => {
    const calls: string[][] = [];
    let sent = "";
    const gh = (nodes: Array<{ id: string; body: string; viewerDidAuthor: boolean }>) => async (args: string[]) => {
      calls.push(args);
      const file = args.find((a) => a.startsWith("body=@"));
      if (file) { sent = await readFile(file.slice(6), "utf8"); return "{}"; }
      return JSON.stringify({ data: { repository: { pullRequest: { id: "PR", comments: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } } } } });
    };
    const body = prComment(REPORT);
    expect(await publishComment(HOST, 1, body, gh([{ id: "C0", body: `${MARK} copied`, viewerDidAuthor: false }]))).toBe("created");
    expect(calls.at(-1)).toContain("id=PR");
    expect(sent).toBe(body);
    expect(await publishComment(HOST, 1, body, gh([{ id: "C1", body: `${MARK} old`, viewerDidAuthor: true }]))).toBe("updated");
    expect(calls.at(-1)).toContain("id=C1");
    expect(await publishComment(HOST, 1, body, gh([{ id: "C1", body, viewerDidAuthor: true }]))).toBe("unchanged");
    await expect(publishComment({ ...HOST, provider: "bitbucket" }, 1, body, gh([]))).rejects.toThrow("only comments on GitHub");
  });
});

describe("reading the open pull requests with the token of a CI", () => {
  it("asks for nothing that token may not read, to the last page", async () => {
    const asked: string[] = [];
    const node = (n: number) => ({ number: n, title: `t${n}`, url: `u${n}`, isDraft: false, headRefName: `b${n}`, baseRefName: "main", headRefOid: "a".repeat(40), headRepository: { nameWithOwner: n === 2 ? "fork/r" : "o/r" }, author: { login: "ana" } });
    const run = async (_: string, args: string[]) => {
      asked.push(args.join(" "));
      const last = args.includes("cursor=c1");
      return JSON.stringify({ data: { repository: { pullRequests: { pageInfo: { hasNextPage: !last, endCursor: "c1" }, nodes: [node(last ? 2 : 1)] } } } });
    };
    const prs = await createPrReader({ run }).heads!(HOST);
    expect(prs.map((p) => [p.number, p.headRepo])).toEqual([[1, null], [2, "fork/r"]]);
    expect(asked.join(" ")).not.toMatch(/statusCheckRollup|latestReviews/);
  });

  it("says what it does to the architecture, only by the lines it writes (dec. 408)", async () => {
    git(repo, "checkout", "-q", "-b", "feat/house", "main");
    try {
      await writeFile(join(registry, "api/architecture.yaml"), "rules:\n  - { from: 'src/*.repository.ts', not: 'src/*.service.ts', why: \"data knows | no service\" }\n  - { from: 'src/*.controller.ts', not: 'src/*.service.ts' }\n");
      await w("src/order.repository.ts", ['import { orders } from "./order.service";', ...REPOSITORY(), "export const back = () => orders;"]);
      commit("house");
      await index();
      const { report: r } = await read();
      // The controller already broke its rule: that is not this change's.
      expect(r.architecture).toEqual({ broken: [{ rule: "src/*.repository.ts must not depend on src/*.service.ts", why: "data knows | no service", at: "src/order.repository.ts:1", to: "src/order.service.ts" }], cycles: [{ files: 2, at: "src/order.repository.ts:1", to: "src/order.service.ts" }] });
      const text = prMarkdown(r);
      expect(text).toContain("It makes the architecture worse");
      expect(text).toContain("`src/order.repository.ts:1` → `src/order.service.ts`");
      expect(text).toContain("data knows \\| no service");
    } finally {
      await rm(join(registry, "api/architecture.yaml"), { force: true });
      git(repo, "checkout", "-q", "-f", "feat/total");
      await index();
    }
    const calm = (await read()).report;
    expect(calm.architecture).toEqual({ broken: [], cycles: [] });
    expect(prMarkdown(calm)).not.toContain("architecture worse");
  }, 60_000);
});
