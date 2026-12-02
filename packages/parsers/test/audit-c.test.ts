import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { readDeclaredCalls, normalizePath, type Contract } from "@flowbrain/core";
import { completeLearnedAccesses } from "../src/learned-accesses.js";
import { EXTRACTORS_REPORT_PATH } from "../src/extractors.js";
import { ENV_NO_SANDBOX, writeIndex, isTestFile, index, readRepo, PARSERS } from "../src/index.js";
import { uncommittedChanges } from "../src/repo.js";
import { emptyExtraction, type Parser, type SourceRepo } from "../src/types.js";

/** Findings from audits C (indexer) and E (library): one case per item. */

const page = (id: string, type: string, extra: string[] = []) => ["---", `id: ${id}`, `type: ${type}`, `name: ${id}`, `summary: ${id}.`, ...extra, "---", `# ${id}`].join("\n") + "\n";
const svc = (id: string, repo: string, entries: string[] = []) => page(id, "svc", [`lives_in: [${repo}]`, ...(entries.length ? ["entry_points:", ...entries.map((e, i) => `  e${i}: ${e}`)] : [])]);

const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

/** A brain with pages (`technology/<id>.md`) and already known contracts, and a repo with its files. */
async function mount(files: Record<string, string>, pages: Record<string, string>, contracts: Contract[] = [], extra: Record<string, string> = {}) {
  const dir = await mkdtemp(join(tmpdir(), "fb-auditoria-c-"));
  dirs.push(dir);
  const repo = join(dir, "repo"), brain = join(dir, "brain");
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(repo, path)), { recursive: true });
    await writeFile(join(repo, path), text);
  }
  await mkdir(join(brain, "technology"), { recursive: true });
  for (const [id, text] of Object.entries(pages)) await writeFile(join(brain, "technology", `${id}.md`), text);
  await mkdir(join(brain, "_build/contracts"), { recursive: true });
  for (const c of contracts) await writeFile(join(brain, "_build/contracts", `${c.svc}.json`), JSON.stringify(c));
  for (const [path, text] of Object.entries(extra)) {
    await mkdir(dirname(join(brain, path)), { recursive: true });
    await writeFile(join(brain, path), text);
  }
  return { repo, brain };
}
const contract = (svc: string, eps: Array<[string, string]>): Contract => ({ svc, source: "ts-parser", events: [], types: {}, endpoints: eps.map(([method, path]) => ({ method, path, evidence: `repo-back:src/app.ts#L1`, request: null, response: null })) }) as unknown as Contract;

/** Runs `f` with a test parser at the front of `PARSERS`. */
async function withParser<T>(p: Parser, f: () => Promise<T>): Promise<T> {
  PARSERS.unshift(p);
  try {
    return await f();
  } finally {
    PARSERS.splice(PARSERS.indexOf(p), 1);
  }
}

const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args], { cwd, stdio: "ignore" });

describe("C-B6: a `:` is a parameter only at the start of a segment or after - or .", () => {
  it("normalizarRuta", () => {
    expect(normalizePath("/v1/{name}:cancel")).toBe("/v1/{name}:cancel");
    expect(normalizePath("/at/10:30")).toBe("/at/10:30");
    expect(normalizePath("/users/:id")).toBe("/users/{id}");
    expect(normalizePath("/f/:from-:to")).toBe("/f/{from}-{to}");
    expect(normalizePath("/x/file.:ext")).toBe("/x/file.{ext}");
  });
});

describe("C-A4: extractor and calls.yaml routes are normalized like the parser's", () => {
  it("calls.yaml: `/x/:id/?q=1` queda `/x/{id}`", () => {
    const r = readDeclaredCalls("http:\n  - from: 'repo-a:src/a.ts#f'\n    line: 3\n    method: get\n    path: '/x/:id/?q=1'\n");
    expect(r.http.map((h) => `${h.method} ${h.path}`)).toEqual(["GET /x/{id}"]);
  });

  it("an extractor that declares `GET /orders/:id/` where the parser already has `/orders/{id}` leaves a single endpoint", async () => {
    const extractor = {
      endpoints: [{ method: "GET", path: "/orders/:id/", file: "src/app.ts", line: 3 }],
    };
    const { repo, brain } = await mount(
      {
        "package.json": '{ "name": "api", "dependencies": { "express": "4" } }',
        "src/app.ts": 'import express from "express";\nconst app = express();\napp.get("/orders/:id", (req, res) => res.json({}));\n',
      },
      { "repo-api": page("repo-api", "repo"), "svc-api": svc("svc-api", "repo-api", ["src/app.ts"]) },
      [],
      { "extractors/repo-api/10-x.mjs": `console.log(JSON.stringify(${JSON.stringify(extractor)}));\n` },
    );
    const r = await index(repo, brain, { repo: "repo-api", extractors: { approve: true, env: { [ENV_NO_SANDBOX]: "1" } } });
    expect(r.extractors[0]).toMatchObject({ rejected: 0 });
    expect(r.contracts.find((c) => c.svc === "svc-api")!.endpoints.map((e) => `${e.method} ${e.path}`)).toEqual(["GET /orders/{id}"]);
  });
});

describe("C-B4: a parser that throws does not throw the index", () => {
  it("the error goes to `notices` and the other parsers' output is indexed", async () => {
    const { repo, brain } = await mount(
      { "package.json": '{ "name": "web" }', "src/api.ts": 'export const f = () => fetch("/api/orders");\n' },
      { "repo-web": page("repo-web", "repo"), "svc-web": svc("svc-web", "repo-web") },
    );
    const broken: Parser = { name: "roto", detect: () => true, extract: () => { throw new Error("boom\nstack"); } };
    const r = await withParser(broken, () => index(repo, brain, { repo: "repo-web" }));
    expect(r.notices).toEqual(["parser roto failed: boom; its files were not read"]);
    expect(r.files.files.map((a) => a.path)).toContain("src/api.ts");
    expect(r.pending.map((p) => p.reference)).toContain("GET /api/orders");
  });
});

describe("C-B3: what calls.yaml declares and cannot be used is reported", () => {
  it("http and rejected calls go to `notices` with the `calls.yaml: ` prefix", async () => {
    const yaml = [
      "http:",
      "  - from: 'repo-web:src/api.ts#noExiste'",
      "    line: 1",
      "    method: GET",
      "    path: /x",
      "calls:",
      "  - from: 'repo-web:src/api.ts#f'",
      "    line: 1",
      "    toward: 'repo-web:src/otro.ts#g'",
      "  - from: 'repo-otro:src/a.ts#f'",
      "    line: 1",
      "    toward: 'repo-otro:src/a.ts#g'",
    ].join("\n");
    const { repo, brain } = await mount(
      { "package.json": '{ "name": "web" }', "src/api.ts": "export function f() {\n  return 1;\n}\n" },
      { "repo-web": page("repo-web", "repo"), "svc-web": svc("svc-web", "repo-web") },
      [],
      { "calls.yaml": yaml },
    );
    const r = await index(repo, brain, { repo: "repo-web" });
    expect(r.notices).toEqual([
      "calls.yaml: repo-web:src/api.ts#noExiste: not in the index",
      "calls.yaml: repo-web:src/api.ts#f → repo-web:src/otro.ts#g: repo-web:src/otro.ts#g is not in the index",
    ]);
  });
});

describe("C-B1: the extractor report on disk carries no `ms`", () => {
  it("two consecutive writeIndex calls with different `ms` do not rewrite the report", async () => {
    const { repo, brain } = await mount({ "package.json": '{ "name": "web" }', "src/a.ts": "export const a = 1;\n" }, { "repo-web": page("repo-web", "repo") });
    const r = await index(repo, brain, { repo: "repo-web", allowNewRepo: true });
    r.extractors = [{ extractor: "10-x.mjs", ms: 5, accepted: {} as never, rejected: 0, reasons: [] }];
    expect(await writeIndex(brain, r)).toContain(EXTRACTORS_REPORT_PATH("repo-web"));
    const target = join(brain, EXTRACTORS_REPORT_PATH("repo-web"));
    const before = await readFile(target, "utf8");
    const mtime = (await stat(target)).mtimeMs;
    expect(before).not.toContain('"ms"');
    r.extractors[0]!.ms = 777;
    expect(await writeIndex(brain, r)).toEqual([]);
    expect(await readFile(target, "utf8")).toBe(before);
    expect((await stat(target)).mtimeMs).toBe(mtime);
  });
});

describe("C-B2: reason according to the base, and routes that match only ignoring case", () => {
  it("`/Api/Users/5` against `/api/users/{id}` stays pending with a candidate; a relative one without a match says there is no endpoint", async () => {
    const { repo, brain } = await mount(
      {
        "package.json": '{ "name": "web" }',
        "src/api.ts": 'export const a = () => fetch("/Api/Users/5");\nexport const b = () => fetch("/nada/aqui");\n',
      },
      { "repo-web": page("repo-web", "repo"), "svc-web": svc("svc-web", "repo-web"), "svc-api": page("svc-api", "svc") },
      [contract("svc-api", [["GET", "/api/users/{id}"]])],
    );
    const r = await index(repo, brain, { repo: "repo-web" });
    expect(r.edges.filter((a) => a.to === "svc-api")).toEqual([]);
    const p = Object.fromEntries(r.pending.map((x) => [x.reference, x]));
    expect(p["GET /Api/Users/5"]).toMatchObject({ reason: "GET /Api/Users/5 matches only ignoring case", candidates: [{ endpoint: "svc-api:GET:/api/users/{id}", to: "svc-api" }] });
    expect(p["GET /nada/aqui"]).toMatchObject({ reason: "no known endpoint matches GET /nada/aqui", candidates: [] });
  });
});

describe("C-B7a: packages without a service with the same folder name", () => {
  it("`apps/web` and `packages/web` go to `svc-apps-web` and `svc-packages-web`; a non-repeated one, to the short id", async () => {
    const { repo, brain } = await mount(
      {
        "package.json": '{ "name": "mono", "workspaces": ["apps/*", "packages/*"] }',
        "apps/web/package.json": '{ "name": "a" }',
        "apps/web/src/a.ts": 'export const a = () => fetch("/x");\n',
        "packages/web/package.json": '{ "name": "b" }',
        "packages/web/src/b.ts": 'export const b = () => fetch("/y");\n',
        "apps/admin/package.json": '{ "name": "c" }',
        "apps/admin/src/c.ts": 'export const c = () => fetch("/z");\n',
      },
      { "repo-mono": page("repo-mono", "repo") },
    );
    const r = await index(repo, brain, { repo: "repo-mono" });
    expect(r.services.map((s) => `${s.package} ${s.svc}`)).toEqual(["apps/admin svc-admin", "apps/web svc-apps-web", "packages/web svc-packages-web"]);
  });
});

describe("C-M2a: the model from the same package wins", () => {
  it("two `User` in different packages: each access goes to the table of its package's model", async () => {
    const { repo, brain } = await mount(
      {
        "package.json": '{ "name": "mono", "workspaces": ["apps/*"] }',
        "apps/a/package.json": '{ "name": "a" }',
        "apps/a/src/m.ts": "export class User {}\n",
        "apps/b/package.json": '{ "name": "b" }',
        "apps/b/src/m.ts": "export class User {}\nexport const q = () => 1;\n",
      },
      {
        "repo-mono": page("repo-mono", "repo"),
        "svc-a": svc("svc-a", "repo-mono", ["apps/a/src/m.ts"]),
        "svc-b": svc("svc-b", "repo-mono", ["apps/b/src/m.ts"]),
        "table-users-a": page("table-users-a", "table", ["aliases: [users_a]"]),
        "table-users-b": page("table-users-b", "table", ["aliases: [users_b]"]),
      },
    );
    const falsy: Parser = {
      name: "orm-falso",
      detect: () => true,
      extract: () => {
        const x = emptyExtraction("orm-falso");
        x.models.push({ package: "apps/a", name: "User", table: "users_a", file: "apps/a/src/m.ts", line: 1 }, { package: "apps/b", name: "User", table: "users_b", file: "apps/b/src/m.ts", line: 1 });
        x.tables.push({ package: "apps/b", file: "apps/b/src/m.ts", line: 2, model: "User", verb: "reads_from" });
        return x;
      },
    };
    const r = await withParser(falsy, () => index(repo, brain, { repo: "repo-mono" }));
    expect(r.edges.filter((a) => a.verb === "reads_from").map((a) => `${a.from} ${a.to}`)).toEqual(["svc-b table-users-b"]);
  });
});

describe("C-A6b: what is learned only from extractor examples comes out as extractor's", () => {
  const root = mkdtempSync(join(tmpdir(), "fb-aprendidos-"));
  dirs.push(root);
  const files: Record<string, string> = {
    "src/r.ts": "UserModel.findOne({ a });\nUserModel.findOne({ b });\nUserModel.findOne<UserModel>({ c });\n",
  };
  for (const [path, txt] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), txt);
  }
  const repo: SourceRepo = { root, files: Object.keys(files), packages: [""] };
  const withValue = (extractor: [boolean, boolean]) => {
    const x = emptyExtraction("t");
    x.tables.push(
      { package: "", file: "src/r.ts", line: 1, model: "Usuarios", verb: "reads_from", ...(extractor[0] ? { extractor: true as const } : {}) },
      { package: "", file: "src/r.ts", line: 2, model: "Usuarios", verb: "reads_from", ...(extractor[1] ? { extractor: true as const } : {}) },
    );
    completeLearnedAccesses(repo, x, [], isTestFile);
    return x.tables.slice(2);
  };
  it("all from an extractor → `extractor: true`; any from the parser → unmarked", () => {
    expect(withValue([true, true])).toEqual([{ package: "", file: "src/r.ts", line: 3, model: "Usuarios", verb: "reads_from", extractor: true }]);
    expect(withValue([true, false])).toEqual([{ package: "", file: "src/r.ts", line: 3, model: "Usuarios", verb: "reads_from" }]);
  });
});

describe("C-C1b: a provider's base is not joined by suffix to an own endpoint", () => {
  it("`${STRIPE_API_URL}/v1/customers` stays pending with a candidate; `${PAYMENTS_URL}/charges` joins svc-payments", async () => {
    const { repo, brain } = await mount(
      {
        "package.json": '{ "name": "web" }',
        "src/api.ts": [
          'export const a = () => fetch(`${process.env.STRIPE_API_URL}/v1/customers`, { method: "POST" });',
          'export const b = () => fetch(`${process.env.PAYMENTS_URL}/charges`, { method: "POST" });',
          "",
        ].join("\n"),
      },
      { "repo-web": page("repo-web", "repo"), "svc-web": svc("svc-web", "repo-web"), "svc-api": page("svc-api", "svc"), "svc-payments": page("svc-payments", "svc") },
      [contract("svc-api", [["POST", "/api/v1/customers"]]), contract("svc-payments", [["POST", "/api/charges"]])],
    );
    const r = await index(repo, brain, { repo: "repo-web" });
    expect(r.edges.filter((a) => a.verb === "calls").map((a) => `${a.to} ${a.endpoint}`)).toEqual(["svc-payments svc-payments:POST:/api/charges"]);
    const p = r.pending.find((x) => x.reference.includes("STRIPE_API_URL"))!;
    expect(p.candidates).toEqual([{ endpoint: "svc-api:POST:/api/v1/customers", to: "svc-api" }]);
    expect(p.reason).toMatch(/provider variable STRIPE_API_URL, which does not name svc-api/);
  });
});

describe("C-A2: uncommitted changes when indexing", () => {
  it("uncommittedChanges counts modified and new files; the manifest stores `dirty`", async () => {
    const { repo, brain } = await mount({ "package.json": '{ "name": "web" }', "src/a.ts": "export const a = 1;\n" }, { "repo-web": page("repo-web", "repo") });
    expect(uncommittedChanges(repo)).toBe(0); // not a git repo yet
    git(repo, "init", "-q");
    git(repo, "add", ".");
    git(repo, "commit", "-q", "-m", "x");
    expect(uncommittedChanges(repo)).toBe(0);
    expect((await index(repo, brain, { repo: "repo-web" })).files.dirty).toBeUndefined();
    await writeFile(join(repo, "src/a.ts"), "export const a = 2;\n");
    await writeFile(join(repo, "src/b.ts"), "export const b = 1;\n");
    expect(uncommittedChanges(repo)).toBe(2);
    expect((await index(repo, brain, { repo: "repo-web" })).files.dirty).toBe(2);
  });
});

describe("E-B1: errors identifying the repo, in English", () => {
  it("repo without a page and nonexistent repo", async () => {
    const { repo, brain } = await mount({ "src/a.ts": "export const a = 1;\n" }, {});
    await expect(index(repo, brain)).rejects.toThrow('could not identify repo "repo" in the brain; use --repo <repo-id>');
    await expect(index(repo, brain, { repo: "repo-x" })).rejects.toThrow("no such repo in the brain: repo-x");
  });
});

describe("E-B2: generic folders are skipped only at a package root", () => {
  it("`src/build/x.ts` is indexed; `build/y.js` and `apps/a/out/z.js` are skipped and counted", async () => {
    const { repo } = await mount(
      {
        "package.json": '{ "name": "r" }',
        "src/build/x.ts": "export const x = 1;\n",
        "build/y.js": "var y = 1;\n",
        "apps/a/package.json": '{ "name": "a" }',
        "apps/a/out/z.js": "var z = 1;\n",
        "apps/a/src/out/w.ts": "export const w = 1;\n",
      },
      {},
    );
    git(repo, "init", "-q");
    const r = readRepo(repo);
    expect(r.files).toContain("src/build/x.ts");
    expect(r.files).toContain("apps/a/src/out/w.ts");
    expect(r.files).not.toContain("build/y.js");
    expect(r.files).not.toContain("apps/a/out/z.js");
    expect(r.listing!.omitted.folders).toEqual([{ folder: "apps/a/out", files: 1 }, { folder: "build", files: 1 }]);
  });
});

describe("C-A5: two packages of one service do not overwrite each other", () => {
  it("the root does not keep a service from another package and the same service's contracts are merged", async () => {
    const { repo, brain } = await mount(
      {
        "package.json": '{ "name": "raiz" }',
        "apps/api/package.json": '{ "name": "api", "dependencies": { "express": "4" } }',
        "apps/api/src/app.ts": 'import express from "express";\nconst app = express();\napp.get("/orders", (req, res) => res.json([]));\napp.get("/health", (req, res) => res.json({}));\n',
        "apps/worker/package.json": '{ "name": "worker", "dependencies": { "express": "4" } }',
        "apps/worker/src/app.ts": 'import express from "express";\nconst app = express();\napp.get("/health", (req, res) => res.json({}));\napp.post("/trabajos", (req, res) => res.json({}));\n',
      },
      { "repo-mono": page("repo-mono", "repo"), "svc-api": svc("svc-api", "repo-mono", ["apps/api/src/app.ts", "apps/worker/src/app.ts"]) },
    );
    const r = await index(repo, brain, { repo: "repo-mono" });
    expect(r.services.filter((s) => s.svc === "svc-api").map((s) => s.package)).toEqual(["apps/api", "apps/worker"]);
    expect(r.contracts.map((c) => c.svc)).toEqual(["svc-api"]);
    expect(r.contracts[0]!.endpoints.map((e) => `${e.method} ${e.path}`)).toEqual(["GET /health", "GET /orders", "POST /trabajos"]);
  });
});
