import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { declaredPackages, missingImport, nodeRange, projectNode } from "../../src/changes/runtime.js";

let dir: string, home: string;
const w = async (p: string, text: string) => { await mkdir(dirname(join(dir, p)), { recursive: true }); await writeFile(join(dir, p), text); };
const node = async (p: string) => { await w(p, "#!/bin/sh\n"); await chmod(join(dir, p), 0o755); };
const of = (folder: string, current: string, env: NodeJS.ProcessEnv = {}) => projectNode(join(dir, folder), join(dir, folder.split("/")[0]!), { home, env, current });

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "fb-runtime-"));
  home = join(dir, "home");
  for (const v of ["v20.1.0", "v22.4.0", "v22.12.0"]) await node(`home/.nvm/versions/node/${v}/bin/node`);
  await node("home/.volta/tools/image/node/18.2.0/bin/node");
  await node("other/v24.3.0/node.exe");
  await w("exact/.nvmrc", "v22.12.0\n"); await w("exact/packages/app/package.json", "{}");
  await w("major/.node-version", "22"); await w("alias/.nvmrc", "lts/*"); await w("none/package.json", "{}");
  await w("volta/package.json", '{"volta":{"node":"18.2.0"}}'); await w("tools/.tool-versions", "ruby 3.1.0\nnodejs 22.9.9\n"); await w("absent/.nvmrc", "16.1.0"); await w("win/.nvmrc", "24.3.0");
});
afterAll(() => rm(dir, { recursive: true, force: true }));

describe("the Node the tests of a project run with", () => {
  it("is the one the project asks for, if a version manager has it; the current one, if it already is", async () => {
    expect(await of("exact/packages/app", "26.1.0")).toMatchObject({ asked: "22.12.0", from: ".nvmrc", version: "22.12.0", found: true, bin: join(home, ".nvm/versions/node/v22.12.0/bin") });
    expect(await of("exact", "22.12.0")).toMatchObject({ version: "22.12.0", bin: null, found: true });
    expect(await of("major", "26.1.0")).toMatchObject({ version: "22.12.0" });
    expect(await of("major", "22.1.0")).toMatchObject({ version: "22.1.0", bin: null });
    expect(await of("volta", "26.1.0")).toMatchObject({ version: "18.2.0", from: "package.json (volta)" });
    expect(await of("win", "26.1.0", { NVM_HOME: join(dir, "other") })).toMatchObject({ bin: join(dir, "other/v24.3.0") });
  });
  it("if it is not installed, another of the same major; if there is none, the current one and it is said", async () => {
    expect(await of("tools", "26.1.0")).toMatchObject({ asked: "22.9.9", version: "22.12.0", found: true });
    expect(await of("tools", "22.1.0")).toMatchObject({ version: "22.1.0", bin: null, found: true });
    expect(await of("absent", "26.1.0")).toMatchObject({ asked: "16.1.0", version: "26.1.0", bin: null, found: false });
  });
  it("is found above the folder of the repo, up to the root of its git repository and no further", async () => {
    await w(".nvmrc", "20.1.0"); await w("mono2/.git/HEAD", ""); await w("mono2/.nvmrc", "22.12.0"); await w("mono2/packages/app/package.json", "{}");
    await w("bare/.git/HEAD", ""); await w("bare/packages/app/package.json", "{}");
    const at = (folder: string) => projectNode(join(dir, folder), join(dir, folder), { home, env: {}, current: "26.1.0" });
    expect(await at("mono2/packages/app")).toMatchObject({ asked: "22.12.0", version: "22.12.0" });
    expect(await at("bare/packages/app")).toBeNull();
  });
  it("is also said by a long-term name, by mise and by the range of the manifest, which goes last", async () => {
    await w("jod/.nvmrc", "lts/jod"); await w("mise/mise.toml", '[tools]\nnode = "20"\n');
    await w("range/package.json", '{"engines":{"node":"^22.5.0"}}'); await w("open/package.json", '{"engines":{"node":">=20"}}'); await w("old/package.json", '{"engines":{"node":"16.x"}}');
    await w("both/.nvmrc", "20.1.0"); await w("both/packages/app/package.json", '{"engines":{"node":"22"}}');
    expect(await of("jod", "26.1.0")).toMatchObject({ asked: "lts/jod", version: "22.12.0", found: true });
    expect(await of("mise", "26.1.0")).toMatchObject({ version: "20.1.0", from: "mise.toml" });
    expect(await of("range", "26.1.0")).toMatchObject({ asked: "^22.5.0", from: "package.json (engines)", version: "22.12.0" });
    expect(await of("open", "26.1.0")).toMatchObject({ version: "26.1.0", bin: null, found: true });
    expect(await of("old", "26.1.0")).toMatchObject({ version: "26.1.0", found: false });
    expect(await of("both/packages/app", "26.1.0")).toMatchObject({ version: "20.1.0", from: ".nvmrc" });
  });
  it("reads the ranges of a manifest, and says nothing of one it cannot read", () => {
    for (const [r, yes, no] of [[">=20 <23", "22.1.0", "23.0.0"], ["18 || >= 22.6", "22.6.0", "20.0.0"], ["~22.4.1", "22.4.9", "22.5.0"], ["^20.1", "20.9.0", "21.0.0"], ["18 - 20", "20.9.9", "21.0.0"], [">20", "21.0.0", "20.5.0"], ["<=20", "20.5.0", "21.0.0"], [">=v22.6.0", "26.0.0", "22.5.9"]] as const) {
      expect(nodeRange(r)!(yes), `${r} ${yes}`).toBe(true);
      expect(nodeRange(r)!(no), `${r} ${no}`).toBe(false);
    }
    expect(nodeRange("*")!("1.0.0")).toBe(true);
    expect(nodeRange("latest 22")).toBeNull();
  });
  it("an alias or no file asks for none", async () => {
    expect(await of("alias", "26.1.0")).toBeNull();
    expect(await of("none", "26.1.0")).toBeNull();
  });
});

describe("a package that is missing", () => {
  it("is told by what each runner says; a file of the project is not a package", () => {
    expect(missingImport('Failed to resolve import "@acme/design/ui/badge" from "src/a.tsx". Does the file exist?')).toBe("@acme/design");
    expect(missingImport("Cannot find module 'lodash/get' from 'src/a.ts'")).toBe("lodash");
    expect(missingImport("Cannot find package 'zod' imported from /x/a.mjs")).toBe("zod");
    for (const e of ['Failed to resolve import "./gone" from "a"', "Cannot find module '/abs/x.ts'", "Cannot find module 'node:nope'", "expected 1 to be 2"]) expect(missingImport(e), e).toBeNull();
  });
  it("only counts if the project declares it, in its folder or above", async () => {
    await w("mono/package.json", '{"devDependencies":{"up":"1"}}'); await w("mono/packages/a/package.json", '{"dependencies":{"@acme/design":"workspace:*"}}');
    expect([...(await declaredPackages(join(dir, "mono/packages/a"), join(dir, "mono")))].sort()).toEqual(["@acme/design", "up"]);
  });
});
