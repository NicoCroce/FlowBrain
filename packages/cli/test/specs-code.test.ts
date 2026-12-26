import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readRegistry } from "@flowbrain/core";
import { createAgent } from "../src/agent.js";
import { execute } from "../src/main.js";
import { specCode } from "../src/specs-code.js";
import { createViewerServer, type ViewerServer } from "../src/viewer-server.js";

const R = "repo-shop-api", SRC = `${R}:src/pay.ts`, TEST = `${R}:src/pay.test.ts`;
const PAY = ["export const LIMIT = 10;", "export function pay(total: number) {", "  if (total > LIMIT) throw new Error('limit');", "  return total;", "}", ""];
const SPEC = ['import { it, expect } from "vitest";', 'import { pay } from "./pay";', "it('pays', () => {", "  expect(pay(1)).toBe(1);", "});", "it('rejects over the limit', () => {", "  expect(() => pay(11)).toThrow();", "});", ""];
let dir: string, clone: string, reg: string, s: ViewerServer;
const git = (...a: string[]) => execFileSync("git", a, { cwd: clone, encoding: "utf8" }).trim();
const w = async (rel: string, lines: string[]) => { await mkdir(dirname(join(clone, rel)), { recursive: true }); await writeFile(join(clone, rel), lines.join("\n")); };
const ask = async (file: string, line: number | null, test: string | null = null) => specCode(await readRegistry(reg), "shop", file, line, test);

beforeAll(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "flowbrain-specs-code-")));
  clone = join(dir, "repos/shop-api"); reg = join(dir, "brains");
  await mkdir(reg, { recursive: true });
  await w("package.json", ['{ "name": "shop-api" }']);
  await w("src/pay.ts", PAY); await w("src/pay.test.ts", SPEC);
  git("init", "-q", "-b", "feat/pay"); git("config", "user.email", "t@example.com"); git("config", "user.name", "T"); git("add", "."); git("commit", "-qm", "one");
  await writeFile(join(reg, "flowbrain.yaml"), "version: 1\nbrains:\n  - name: shop\n    repos: [{ path: ../repos/shop-api }]\n");
  expect((await execute(["brains", "apply", "--root", reg], {}, dir)).code).toBe(0);
  s = createViewerServer(reg, { agent: createAgent(() => readRegistry(reg), { command: join(dir, "no-claude") }) });
  await new Promise<void>((ok) => s.server.listen(0, "127.0.0.1", ok));
}, 60_000);
afterAll(async () => { await new Promise((ok) => s.server.close(ok)); await rm(dir, { recursive: true, force: true }); });

const http = async (path: string, body?: object, token = s.token) => {
  const r = await fetch(`http://127.0.0.1:${(s.server.address() as AddressInfo).port}${path}`, { ...(body ? { method: "POST", body: JSON.stringify(body) } : {}), headers: { "content-type": "application/json", "x-flowbrain-token": token } });
  return { status: r.status, json: (await r.json()) as Record<string, unknown> };
};

describe("The code of a rule or a test outside a change", () => {
  it("gives the whole file, the function that holds the line or the test, and the branch of the folder", async () => {
    const f = await ask(SRC, 3);
    expect(f).toMatchObject({ path: "src/pay.ts", changed: false, line: 3, block: { from: 2, to: 5 }, editable: { ok: true, branch: "feat/pay" } });
    expect(f.lines).toHaveLength(5);
    expect(await ask(TEST, 6, "rejects over the limit")).toMatchObject({ line: 6, block: { from: 6, to: 8 } });
    expect(await ask(SRC, null)).toMatchObject({ line: null, block: null });
  });

  it("the block that starts on a line, and not the function around it, for the code of an endpoint (dec. 409)", async () => {
    const of = async (exact: string) => (await http(`/api/specs/code?brain=shop&file=${encodeURIComponent(SRC)}&line=3${exact}`)).json as { block: { from: number; to: number } };
    expect((await of("")).block).toEqual({ from: 2, to: 5 });
    expect((await of("&exact=1")).block.from).toBe(3);
  });

  it("finds them by name when the file changed since it was indexed, and says when it cannot", async () => {
    await w("src/pay.ts", ["// one", "// two", "// three", ...PAY]);
    await w("src/pay.test.ts", ["// one", "// two", ...SPEC.map((l) => l.replace("it('pays', ", "it(\n  'pays', "))]);
    expect(await ask(SRC, 3)).toMatchObject({ line: 6, block: { from: 5, to: 8 } });
    expect((await ask(TEST, 3, "pays")).block).toMatchObject({ from: 5 });
    expect((await ask(TEST, 6, "rejects over the limit")).block).toEqual({ from: 9, to: 11 });
    const lost = await ask(TEST, 6, "another name");
    expect(lost.moved).toBe(true);
    await rm(join(clone, "src/pay.test.ts"));
    expect(await ask(TEST, 6, "pays")).toMatchObject({ lines: [], reason: "it was moved or deleted since it was indexed" });
    git("checkout", "-q", "--", ".");
  });

  it("is only for files of the index, and with the token of the session", async () => {
    const q = `/api/specs/code?brain=shop&file=${encodeURIComponent(SRC)}&line=3`;
    expect(await http(q)).toMatchObject({ status: 200, json: { block: { from: 2, to: 5 } } });
    expect((await http(q, undefined, "no")).status).toBe(403);
    for (const bad of ["repo-shop-api:../../secret", "repo-shop-api:.git/config"]) expect((await http(`/api/specs/code?brain=shop&file=${encodeURIComponent(bad)}`)).status).toBe(404);
    expect((await http(`/api/specs/code?brain=no&file=${encodeURIComponent(SRC)}`)).status).toBe(404);
  });

  it("a change of those lines is only accepted for the active branch and a file of the index", async () => {
    const item = { id: "one", branch: "feat/pay", brain: "shop", file: SRC, path: "src/pay.ts", from: 2, to: 3, text: PAY[1], note: "Return 2" };
    const send = async (o: object) => (await http("/api/agent/run", { type: "code", items: [{ ...item, ...o }] }));
    const other = await send({ branch: "main" });
    expect(other.status).toBe(409);
    expect(String(other.json["error"])).toContain("the branch main has to be the active one, and feat/pay is");
    expect((await send({ file: `${R}:src/none.ts`, path: "src/none.ts" })).status).toBe(404);
    expect((await send({ path: "src/other.ts" })).status).toBe(400);
    // The rest is fine: what is missing here is an agent to send it to.
    const last = await send({});
    expect(last.status).toBe(409);
    expect(String(last.json["error"])).not.toContain("branch");
    expect(await readFile(join(clone, "src/pay.ts"), "utf8")).toBe(PAY.join("\n"));
  });
});
