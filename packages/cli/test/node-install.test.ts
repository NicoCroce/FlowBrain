import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { projectNode } from "../src/changes/runtime.js";
import { planTests, withNode } from "../src/changes/tests-run.js";
import { buildOf, installMissing, installNode } from "../src/node-install.js";

/** A nodejs.org of its own: a `node` that only says its version, packed and with its sum. Nothing is downloaded. */
let dir: string, home: string, bytes: Buffer, asked: string[] = [], sum: string;
const V = "v22.12.0", NAME = `node-${V}-linux-x64.tar.gz`, POSIX = process.platform !== "win32";
const w = async (p: string, text: string) => { await mkdir(dirname(join(dir, p)), { recursive: true }); await writeFile(join(dir, p), text); };
const serve = (async (url: string) => {
  asked.push(String(url).replace("https://nodejs.org/dist/", ""));
  if (url.endsWith("index.json")) return Response.json([{ version: "v26.1.0", files: ["linux-x64"] }, { version: "v22.13.0", files: ["win-x64-zip"] }, { version: V, files: ["linux-x64"] }]);
  if (url.endsWith("SHASUMS256.txt")) return new Response(`${sum}  ${NAME}\n`);
  return url.endsWith(NAME) ? new Response(new Uint8Array(bytes)) : new Response("", { status: 404 });
}) as unknown as typeof fetch;
const options = () => ({ env: {}, home, fetch: serve, platform: "linux" as const, arch: "x64" });
const major = (n: string) => (v: string) => v.startsWith(`${n}.`);

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "fb-node-"));
  await w(`pack/node-${V}/bin/node`, `#!/bin/sh\necho ${V}\n`);
  await chmod(join(dir, `pack/node-${V}/bin/node`), 0o755);
  if (POSIX) { execFileSync("tar", ["-czf", join(dir, NAME), "-C", join(dir, "pack"), `node-${V}`]); bytes = await readFile(join(dir, NAME)); }
  await w("app/.nvmrc", "22.12.0"); await w("app/src/a.test.ts", ""); await w("app/run.mjs", "");
});
beforeEach(async () => { home = await mkdtemp(join(dir, "home-")); asked = []; sum = bytes ? createHash("sha256").update(bytes).digest("hex") : ""; });
afterAll(() => rm(dir, { recursive: true, force: true }));

describe.skipIf(!POSIX)("installing the Node a project asks for", () => {
  it("brings the newest that fits and has a build for this machine, and from then on the project runs with it", async () => {
    const at = join(dir, "app"), of = () => projectNode(at, at, { env: {}, home, current: "26.1.0" });
    expect(await of()).toMatchObject({ found: false });
    expect(await Promise.all([installNode("22", major("22"), options()), installNode("22", major("22"), options())])).toEqual(["22.12.0", "22.12.0"]);
    expect(asked.filter((x) => x.endsWith(NAME))).toHaveLength(1);
    expect(await readdir(join(home, ".config/flowbrain/node"))).toEqual([V]);
    expect(await of()).toMatchObject({ found: true, version: "22.12.0", bin: join(home, ".config/flowbrain/node", V, "bin") });
  });
  it("installs nothing that does not match its published sum, and leaves nothing behind", async () => {
    sum = "0".repeat(64);
    await expect(installNode("22", major("22"), options())).rejects.toThrow("does not match its published sum");
    expect(await readdir(join(home, ".config/flowbrain/node"))).toEqual([]);
  });
  it("says why it cannot: no such version, no build for this machine, no network", async () => {
    await expect(installNode("99", major("99"), options())).rejects.toThrow("no published version");
    await expect(installNode("22", major("22"), { ...options(), arch: "arm64" })).rejects.toThrow("no build for this machine");
    await expect(installNode("22", major("22"), { ...options(), fetch: (() => Promise.reject(new Error("offline"))) as typeof fetch })).rejects.toThrow("could not reach https://nodejs.org/dist: offline");
  });
  it("only what is missing", async () => {
    const plan = (found: boolean) => ({ folder: join(dir, "app"), root: join(dir, "app"), node: { asked: "22.12.0", from: ".nvmrc", version: "26.1.0", bin: null, found } }) as never;
    await installMissing([plan(true)], options());
    expect(asked).toEqual([]);
  });
});

describe("the Node of a command nobody at FlowBrain wrote", () => {
  it("is also the project's: that of a profile or of the registry; not for another language", async () => {
    const at = join(dir, "app"), plan = async (run: string) => { const p = await planTests(at, ["src/a.test.ts"], { out: join(dir, "out"), custom: { run } }); if ("why" in p) throw new Error(p.why); return p; };
    for (const run of ["pnpm exec vitest run {files}", "node run.mjs", "make test"]) expect((await plan(run)).node, run).toMatchObject({ asked: "22.12.0", from: ".nvmrc" });
    for (const run of ["php artisan test", "./gradlew test", "python3 -m pytest"]) expect((await plan(run)).node, run).toBeUndefined();
    const p = await plan("node run.mjs");
    await writeFile(join(at, ".nvmrc"), process.versions.node);
    // Asked again before running.
    expect((await withNode([p]))[0]!.node).toMatchObject({ version: process.versions.node, bin: null, found: true });
  });
  it("each system has its file", () => {
    expect(buildOf("darwin", "arm64")).toEqual({ listed: "osx-arm64-tar", suffix: "darwin-arm64.tar.gz" });
    expect(buildOf("win32", "x64")).toEqual({ listed: "win-x64-zip", suffix: "win-x64.zip" });
    expect(buildOf("aix", "ppc64")).toBeNull();
  });
});
