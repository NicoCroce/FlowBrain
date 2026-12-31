import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { architecture, baselineText, circles, compileDir, decideArchitecture, defineArchitecture, editLimits, readBaseline, stablePath, takeBaseline, FilesSchema, findNode, proposeRules, vocabulary, loadContext, readArchitecture, type Context } from "@flowbrain/core";
import { index, writeIndex } from "../src/index.js";

/** How the code holds together: cycles, layers against the project's rules and central files (dec. 398). */
let dir: string;
const w = async (path: string, text: string) => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), text);
};
const imported = async (repo: string) => {
  const r = await index(join(dir, repo), join(dir, "brain"), { repo: "repo-api", allowNewRepo: true } as never);
  FilesSchema.parse(JSON.parse(JSON.stringify(r.files)));
  return { r, of: (path: string) => r.files.files.find((f) => f.path === path)?.imported };
};
beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "flowbrain-arch-")); });
afterAll(() => rm(dir, { recursive: true, force: true }));

describe("what each import brings", () => {
  it("TypeScript: its line, whether only types (said or not), and the file behind an index", async () => {
    await w("ts/package.json", '{ "name": "api" }');
    await w("ts/src/shared/index.ts", 'export * from "./money";\nexport type { Row } from "./row";\n');
    await w("ts/src/shared/money.ts", "export const cents = 100;\nexport interface Money { n: number }\n");
    await w("ts/src/shared/row.ts", "export type Row = { id: number };\n");
    await w("ts/src/a.ts", 'import { cents } from "./shared";\nimport { Money } from "./shared";\nimport type { Row } from "./shared/row";\nimport * as all from "./shared";\nimport "./b";\nexport const x: Money = { n: cents + Object.keys(all).length };\nexport type R = Row;\n');
    await w("ts/src/b.ts", 'import { Money } from "./shared";\nexport const y: Money = { n: 1 };\n');
    const { of } = await imported("ts");
    expect(of("src/a.ts")).toEqual([
      { file: "src/shared/index.ts", line: 1, whole: true },
      { file: "src/shared/money.ts", line: 1, through: "src/shared/index.ts" },
      { file: "src/shared/row.ts", line: 3, types: true },
      { file: "src/b.ts", line: 5, whole: true },
    ]);
    // Without the word `type`, but it is erased all the same.
    expect(of("src/b.ts")).toEqual([
      { file: "src/shared/index.ts", line: 1, types: true },
      { file: "src/shared/money.ts", line: 1, types: true, through: "src/shared/index.ts" },
    ]);
  });

  it("Python, Java, Kotlin and PHP: the file that the import names, with its line", async () => {
    await w("py/app/repo.py", "class Repo:\n    pass\n");
    await w("py/app/service.py", "import os\nfrom app.repo import Repo\n\nclass Service:\n    pass\n");
    expect((await imported("py")).of("app/service.py")).toEqual([{ file: "app/repo.py", line: 2 }]);
    await w("jvm/src/main/java/com/acme/orders/Order.java", "package com.acme.orders;\npublic class Order {}\n");
    await w("jvm/src/main/java/com/acme/api/OrderController.java", "package com.acme.api;\n\nimport java.util.List;\nimport com.acme.orders.Order;\n\npublic class OrderController { Order one() { return null; } }\n");
    await w("jvm/src/main/kotlin/com/acme/api/Mail.kt", "package com.acme.api\n\nimport com.acme.orders.Order as O\n\nclass Mail { fun send(o: O) {} }\n");
    const jvm = await imported("jvm");
    expect(jvm.of("src/main/java/com/acme/api/OrderController.java")).toEqual([{ file: "src/main/java/com/acme/orders/Order.java", line: 4 }]);
    expect(jvm.of("src/main/kotlin/com/acme/api/Mail.kt")).toEqual([{ file: "src/main/java/com/acme/orders/Order.java", line: 3 }]);
    await w("php/composer.json", '{ "name": "a/b", "require": { "laravel/framework": "11" }, "autoload": { "psr-4": { "App\\\\": "app/" } } }');
    await w("php/app/Http/Request.php", "<?php\nnamespace App\\Http;\nclass Request {}\n");
    await w("php/app/Models/User.php", "<?php\nnamespace App\\Models;\nclass User { public function a() {} }\n");
    await w("php/app/Models/Club.php", "<?php\nnamespace App\\Models;\nclass Club { public function a() {} }\n");
    await w("php/app/Services/Users.php", "<?php\nnamespace App\\Services;\n\nuse Illuminate\\Http\\Request;\nuse App\\Models\\{User, Club as C};\n\nclass Users { use SomeTrait; public function a() {} }\n");
    // The framework's `Http\Request` is not the project's.
    expect((await imported("php")).of("app/Services/Users.php")).toEqual([{ file: "app/Models/Club.php", line: 5 }, { file: "app/Models/User.php", line: 5 }]);
  });
});

describe("cycles, layers and central files", () => {
  let ctx: Context;
  const at = (x: string) => `repo-api:src/${x}`;
  const page = (id: string, type: string, extra: string) => `---\nid: ${id}\ntype: ${type}\nname: ${id}\nsummary: ${id}.\n${extra}---\n# ${id}\n`;
  const load = async (rules: string | null, own?: string) => {
    await rm(join(dir, "brain/architecture.yaml"), { force: true });
    await rm(join(dir, "brain/repos"), { recursive: true, force: true });
    if (rules) await w("brain/architecture.yaml", rules);
    if (own) await w("brain/repos/repo-api/architecture.yaml", own);
    return architecture(await loadContext(join(dir, "brain")));
  };
  beforeAll(async () => {
    await w("app/package.json", '{ "name": "api" }');
    // A real circle of three, with a fourth file that hangs from it.
    await w("app/src/ring/a.ts", 'import { b } from "./b";\nexport const a = () => b;\n');
    await w("app/src/ring/b.ts", 'import { c } from "./c";\nexport const b = () => c;\n');
    await w("app/src/ring/c.ts", 'import { a } from "./a";\nimport { d } from "./d";\nexport const c = () => [a, d];\n');
    await w("app/src/ring/d.ts", "export const d = 1;\n");
    // Only types go around.
    await w("app/src/soft/one.ts", 'import type { Two } from "./two";\nexport interface One { two: Two }\nexport const one = 1;\n');
    await w("app/src/soft/two.ts", 'import { one } from "./one";\nexport interface Two { n: number }\nexport const two = one;\n');
    // An index closes it: `list` only needs `item`.
    await w("app/src/kit/index.ts", 'export { item } from "./item";\nexport { list } from "./list";\n');
    await w("app/src/kit/item.ts", "export const item = 1;\n");
    await w("app/src/kit/list.ts", 'import { item } from "./index";\nexport const list = [item];\n');
    // What it takes from the index comes from a package that is not even installed: it depends on nothing here.
    await w("app/src/ui/index.ts", 'export * from "@acme/ui";\nexport { layout } from "./layout";\n');
    await w("app/src/ui/layout.ts", 'import { Button } from "./index";\nexport const layout = () => Button;\n');
    // Taken whole, it is not known what is used of the index: it is not said to be harmless.
    await w("app/src/whole/index.ts", 'export * from "./x";\n');
    await w("app/src/whole/x.ts", 'import * as all from "./index";\nexport const x = () => all;\n');
    await w("app/src/domain/order.ts", 'import { save } from "../data/save.repository";\nexport const order = () => save;\n');
    await w("app/src/domain/total.ts", "export const total = 1;\n");
    await w("app/src/data/save.repository.ts", "export const save = 1;\n");
    for (let i = 0; i < 12; i++) await w(`app/src/data/r${i}.repository.ts`, `import { total } from "../domain/total";\nexport const r${i} = total;\n`);
    await w("app/src/domain/total.test.ts", 'import { total } from "./total";\nit("x", () => total);\n');
    await w("app/src/features/cart/index.ts", 'export { cart } from "./cart";\n');
    await w("app/src/features/cart/cart.ts", "export const cart = 1;\n");
    await w("app/src/features/pay/by-index.ts", 'import { cart } from "../cart";\nexport const p = cart;\n');
    await w("app/src/features/pay/direct.ts", 'import { cart } from "../cart/cart";\nexport const q = cart;\n');
    await w("brain/technology/repo-api.md", page("repo-api", "repo", ""));
    await w("brain/product/feat-totals.md", page("feat-totals", "feat", "code:\n  - repo-api:src/data/\n"));
    const { r } = await imported("app");
    await writeIndex(join(dir, "brain"), r);
    await compileDir(join(dir, "brain"));
    ctx = await loadContext(join(dir, "brain"));
  }, 60_000);

  it("tells a circle that runs from one an index closes and one of types", () => {
    const { cycles, summary } = architecture(ctx);
    expect(cycles.map((c) => [c.files.map((f) => f.slice("repo-api:src/".length)), c.onlyThrough?.length ?? 0, !!c.onlyTypes])).toEqual([
      [["ring/a.ts", "ring/b.ts", "ring/c.ts"], 0, false],
      [["whole/index.ts", "whole/x.ts"], 0, false],
      [["kit/index.ts", "kit/list.ts"], 1, false],
      [["ui/index.ts", "ui/layout.ts"], 1, false],
      [["soft/one.ts", "soft/two.ts"], 0, true],
    ]);
    expect(cycles[0]!.example).toEqual([{ from: at("ring/a.ts"), to: at("ring/b.ts"), ev: `${at("ring/a.ts")}#L1` }, { from: at("ring/b.ts"), to: at("ring/c.ts"), ev: `${at("ring/b.ts")}#L1` }, { from: at("ring/c.ts"), to: at("ring/a.ts"), ev: `${at("ring/c.ts")}#L1` }]);
    expect(cycles[0]!.cut).toHaveLength(1);
    expect(summary).toMatchObject({ cycles: 4, typeCycles: 1, filesInCycles: 9, rules: 0, violations: 0 });
  });

  it("central: used by many, without the tests, with how far a change reaches", () => {
    expect(architecture(ctx).central).toEqual([{ file: at("domain/total.ts"), layer: "domain", usedBy: 12, reaches: 12, features: 1 }]);
  });

  it("without rules nothing is wrong: what goes against the habit is only suggested", () => {
    const r = architecture(ctx);
    expect(r.violations).toEqual([]);
    expect(r.suggested).toEqual([{ from: "domain", not: "data", against: 1, otherWay: 12, ev: [{ ev: `${at("domain/order.ts")}#L1`, to: at("data/save.repository.ts") }] }]);
  });

  it("the project's rules: by layer, by path, modules apart, exceptions, and forbidden cycles", async () => {
    const r = await load("version: 1\ncycles: forbid\nrules:\n  - { from: domain, not: data, why: no database }\n  - { from: src/ring/**, not: 'src/ring/d.ts' }\n  - { apart: 'src/features/{name}/**' }\n");
    // Which files, only for who asks: an agent gets how many.
    expect(r.rules.every((x) => !("speaksOf" in x))).toBe(true);
    expect(r.rules.map((x) => [x.says, x.files, x.violations])).toEqual([["domain must not depend on data", 2, 1], ["src/ring/** must not depend on src/ring/d.ts", 4, 1], ["src/features/{name}/**: apart from each other", 4, 2]]);
    expect(r.violations[0]).toEqual({ rule: 0, ev: `${at("domain/order.ts")}#L1`, to: at("data/save.repository.ts") });
    expect(r.summary.forbiddenCycles).toBe(4);
    expect(r.suggested).toEqual([]);
    // Through its index it is allowed; the exception leaves the other out.
    expect((await load("rules:\n  - { apart: 'src/features/{name}/**', index: true }\n")).violations.map((v) => v.ev)).toEqual([`${at("features/pay/direct.ts")}#L1`]);
    expect((await load("rules:\n  - { from: domain, not: data, except: [src/domain/order.ts] }\n")).violations).toEqual([]);
    expect((await load(null, "rules:\n  - { from: domain, not: data }\n")).violations).toHaveLength(1);
  });

  it("the project may accept its cycles: all of them or only those an index closes, and what a repo says wins", async () => {
    const all = await load("cycles: allow\n"), index = await load("cycles: allow-index\n");
    expect([all.summary.cycles, all.summary.acceptedCycles, all.summary.forbiddenCycles]).toEqual([4, 4, 0]);
    expect(index.summary.acceptedCycles).toBe(index.cycles.filter((c) => c.onlyThrough).length);
    expect(index.summary.acceptedCycles).toBeGreaterThan(0);
    expect(index.summary.acceptedCycles).toBeLessThan(4);
    const mixed = await load("cycles: forbid\n", "cycles: allow\n");
    expect([mixed.summary.acceptedCycles, mixed.summary.forbiddenCycles]).toEqual([4, 0]);
    expect((await load("cycles: allow\n", "cycles: forbid\n")).summary).toMatchObject({ acceptedCycles: 0, forbiddenCycles: 4 });
    expect((await load(null)).summary).not.toHaveProperty("acceptedCycles");
  });

  it("what a person leaves as it is stops being pending, only that and only for that rule", async () => {
    const rule = "rules:\n  - { apart: 'src/features/{name}/**' }\n  - { from: domain, not: data }\n", says = "src/features/{name}/**: apart from each other";
    const pair = `${at("features/pay/direct.ts")} -> ${at("features/cart/cart.ts")}`;
    const r = await load(decideArchitecture(rule, { imports: [pair], rule: says, why: "goes with the new cart" }).content);
    expect(r.rules.map((x) => [x.violations, x.accepted])).toEqual([[1, 1], [1, undefined]]);
    expect(r.summary).toMatchObject({ violations: 2, acceptedViolations: 1 });
    expect(r.violations.find((v) => v.accepted)).toMatchObject({ ev: `${at("features/pay/direct.ts")}#L1`, accepted: "goes with the new cart" });
    expect(r).not.toHaveProperty("staleAccepted");
    // For another rule it is not worth, and it is said that it finds nothing.
    const other = await load(decideArchitecture(rule, { imports: [pair], rule: "domain must not depend on data", why: "x" }).content);
    expect(other.summary.violations).toBe(3);
    expect(other.staleAccepted).toEqual([pair]);
    expect(other.notices.join()).toContain("1 accepted in architecture.yaml that no longer apply");
    // Against the usual direction, without a rule.
    const habit = await load(decideArchitecture(null, { imports: [`${at("domain/order.ts")} -> ${at("data/save.repository.ts")}`], why: "on purpose" }).content);
    expect(habit.suggested[0]!.ev[0]!.accepted).toBe("on purpose");
  });

  it("an accepted cycle is pending again if another file joins it, and it is allowed even where cycles are forbidden", async () => {
    const ring = ["a", "b", "c"].map((x) => at(`ring/${x}.ts`));
    const r = await load(decideArchitecture("cycles: forbid\n", { cycle: ring, why: "legacy" }).content);
    expect([r.summary.forbiddenCycles, r.summary.acceptedCycles, r.cycles[0]!.accepted]).toEqual([3, 1, "legacy"]);
    const less = await load(decideArchitecture("cycles: forbid\n", { cycle: ring.slice(1), why: "legacy" }).content);
    expect([less.summary.forbiddenCycles, less.staleAccepted?.length]).toEqual([4, 1]);
  });

  it("deciding keeps the comments, replaces the reason and can be taken back", () => {
    const text = "# ours\r\nversion: 1\r\nrules:\r\n  - { from: domain, not: data } # why\r\n", d = { imports: ["r:a -> r:b", "r:a -> r:c"], rule: "x" };
    const one = decideArchitecture(text, { ...d, why: "first: \"yes\"" }).content, two = decideArchitecture(one, { ...d, why: "second" }).content;
    expect(one).toContain("# ours\r\n");
    expect(one).toContain("# why\r\n");
    expect(readArchitecture([{ path: "architecture.yaml", text: one }]).accepted).toEqual([{ ...d, why: 'first: "yes"' }]);
    expect(readArchitecture([{ path: "architecture.yaml", text: two }]).accepted).toEqual([{ ...d, why: "second" }]);
    const part = decideArchitecture(two, { imports: ["r:a -> r:b"], rule: "x", why: null });
    expect(readArchitecture([{ path: "architecture.yaml", text: part.content }]).accepted).toEqual([{ imports: ["r:a -> r:c"], rule: "x", why: "second" }]);
    expect(decideArchitecture(part.content, { imports: ["r:a -> r:c"], rule: "x", why: null }).content).not.toContain("accepted");
    expect(decideArchitecture(text, { ...d, why: null })).toEqual({ content: text, change: false });
    expect(() => decideArchitecture("rules: [", { ...d, why: "x" })).toThrow("invalid YAML");
    const bad = readArchitecture([{ path: "architecture.yaml", text: "accepted:\n  - { imports: ['r:a -> r:b'] }\n  - { why: x }\n  - { imports: [a], why: x }\n" }]);
    expect(bad.accepted).toBeUndefined();
    expect(bad.malformed).toEqual([expect.stringContaining("it needs why"), expect.stringContaining("imports or cycle"), expect.stringContaining("each import is written")]);
  });

  it("proposes what the code keeps and nobody wrote, until it is a rule or a person says it is not", async () => {
    const facts = (over: Partial<Parameters<typeof proposeRules>[0]>) => ({ repo: "r", files: [], deps: [], layer: () => "no_layer" as const, isIndex: (f: string) => f.endsWith("index.ts"), covered: () => false, ...over });
    // Modules: always through the index, except what everybody shares.
    const mods = ["cart", "pay", "user", "shared"], files = mods.flatMap((m) => ["index.ts", "a.ts", "b.ts", "c.ts"].map((f) => `r:src/mods/${m}/${f}`));
    const by = ["cart", "pay", "user"].flatMap((a) => ["cart", "pay", "user"].filter((b) => b !== a).flatMap((b) => ["a", "b"].map((f) => ({ from: `r:src/mods/${a}/${f}.ts`, to: `r:src/mods/${b}/c.ts`, through: `r:src/mods/${b}/index.ts` }))));
    const shared = ["cart", "pay", "user"].map((a) => ({ from: `r:src/mods/${a}/a.ts`, to: "r:src/mods/shared/b.ts" }));
    expect(proposeRules(facts({ files, deps: [...by, ...shared] }))).toEqual([{ apart: "src/mods/{name}/**", index: true, except: ["src/mods/shared/**"], repo: "r", shows: { files: 12, others: 12, modules: 3 } }]);
    expect(proposeRules(facts({ files, deps: [...by, ...shared, { from: "r:src/mods/cart/a.ts", to: "r:src/mods/pay/b.ts" }] }))).toEqual([]);
    expect(proposeRules(facts({ files, deps: [...by, ...shared], covered: () => true }))).toEqual([]);
    // A layer: the other way round has to be used enough for a zero to mean something.
    const layered = (n: number) => facts({ files: [1, 2, 3].flatMap((i) => [`r:d${i}`, `r:s${i}`]), layer: ((f: string) => (f[2] === "d" ? "domain" : "logic")) as never, deps: Array.from({ length: n }, () => ({ from: "r:s1", to: "r:d1" })) });
    expect(proposeRules(layered(10))).toEqual([{ from: ["domain"], not: ["logic"], repo: "r", shows: { files: 3, others: 10 } }]);
    expect(proposeRules(layered(9))).toEqual([]);
    // That the logic uses nothing of the domain, or a screen nothing of a service, is chance.
    expect(proposeRules({ ...layered(10), deps: Array.from({ length: 10 }, () => ({ from: "r:d1", to: "r:s1" })) })).toEqual([]);
    // In a project: the domain is used by the data and depends on it once, so that goes in `suggested`, not here.
    const r = await load(null);
    expect(r.proposed.map((x) => x.says)).toEqual([]);
    // Neither an index nor a tool's file is a layer to decide.
    await w("app/vite.config.ts", "export default {};\n");
    expect(r.undecidedLayer).toContain(at("ring/a.ts"));
    expect(r.undecidedLayer!.filter((f) => f.endsWith("/index.ts"))).toEqual([]);
    expect(r.summary.undecidedLayer).toBeLessThan(r.summary.withoutLayer);
  });

  it("a rule of only one repo, what is not a rule and the project's words are read and written", () => {
    const read = (text: string) => readArchitecture([{ path: "architecture.yaml", text }]);
    const one = defineArchitecture("# ours\nrules: []\n", { rule: { from: ["domain"], not: ["data"], repo: "repo-x", why: "decided" } }).content;
    expect(one).toContain("# ours");
    expect(read(one).rules).toEqual([{ from: ["domain"], not: ["data"], repo: "repo-x", why: "decided" }]);
    expect(read(defineArchitecture(null, { rule: { apart: "src/{name}/**", index: true, except: ["src/shared/**"] } }).content).rules).toEqual([{ apart: "src/{name}/**", index: true, except: ["src/shared/**"] }]);
    expect(read(defineArchitecture(null, { cycles: "forbid" }).content).noCycles).toEqual(["*"]);
    const no = defineArchitecture(one, { discard: { rule: "x", repo: "repo-x" } });
    expect(read(no.content).discarded).toEqual([{ rule: "x", repo: "repo-x" }]);
    expect(defineArchitecture(no.content, { discard: { rule: "x", repo: "repo-x" } }).change).toBe(false);
    expect(defineArchitecture(no.content, { discard: { rule: "x", repo: "repo-x" }, undo: true }).content).not.toContain("discarded");
    const words = "concepts:\n  - { name: Licencia, means: a leave, also: [Certificate], status: proposed }\n  - { name: X }\n  - { name: Y, means: y, status: maybe }\n";
    expect(read(words).concepts).toEqual([{ name: "Licencia", means: "a leave", also: ["Certificate"], proposed: true }]);
    expect(read(words).malformed).toEqual([expect.stringContaining("it needs name and means"), expect.stringContaining("proposed or confirmed")]);
    expect(read(defineArchitecture(words, { concept: "Licencia", confirm: true }).content).concepts![0]).not.toHaveProperty("proposed");
    expect(read(defineArchitecture(words, { concept: "Licencia", confirm: false }).content).concepts).toBeUndefined();
    expect(defineArchitecture(words, { concept: "Other", confirm: true }).change).toBe(false);
  });

  it("with a baseline, what was there is pending and what was not is new; it only shrinks", async () => {
    const RULES = "cycles: forbid\nrules:\n  - { apart: 'src/features/{name}/**' }\n  - { from: domain, not: data }\n", clean = () => rm(join(dir, "brain/architecture-baseline.json"), { force: true });
    try {
      const before = await load(RULES), taken = takeBaseline(before, null, "2026-12-01");
      expect(before.summary).not.toHaveProperty("newViolations");
      expect([Object.values(taken.imports).flat().length, taken.cycles.map((c) => c.kind)]).toEqual([3, ["cycle", "cycle", "index", "index"]]);
      await w("brain/architecture-baseline.json", baselineText(taken));
      expect((await load(RULES)).summary).toMatchObject({ violations: 3, newViolations: 0, newCycles: 0 });
      // As if that day there had been one import less, one that is gone, and a ring of two files.
      const day = structuredClone(taken), says = "domain must not depend on data";
      day.imports[says] = [`${at("domain/gone.ts")} -> ${at("data/r1.repository.ts")}`];
      day.cycles = [{ kind: "cycle", files: [at("ring/a.ts"), at("ring/b.ts")] }, { kind: "index", files: [at("kit/index.ts")] }, { kind: "cycle", files: [at("whole/index.ts"), at("whole/x.ts")] }, { kind: "index", files: [at("ui/index.ts"), at("ui/layout.ts")] }];
      await w("brain/architecture-baseline.json", baselineText(day));
      const now = await load(RULES);
      expect(now.violations.filter((v) => v.new).map((v) => v.ev)).toEqual([`${at("domain/order.ts")}#L1`]);
      // The code's ring grew, so it is new; an index's circle that grew is not.
      expect(now.cycles.filter((c) => c.new).map((c) => c.files[0])).toEqual([at("ring/a.ts")]);
      expect(now.baseline).toEqual({ date: "2026-12-01", solved: 1 });
      const less = takeBaseline(now, day, "2026-12-02");
      expect(less.imports[says]).toBeUndefined();
      expect(less.cycles).toHaveLength(3);
      expect(takeBaseline(now, day, "2026-12-02", true)).toEqual({ ...taken, date: "2026-12-02" });
      // An accepted one is neither new nor of the baseline.
      const ok = await load(decideArchitecture(RULES, { imports: [`${at("domain/order.ts")} -> ${at("data/save.repository.ts")}`], rule: says, why: "x" }).content);
      expect(ok.summary.newViolations).toBe(0);
      const next = stablePath(await loadContext(join(dir, "brain")));
      expect(next.next).toMatchObject({ ask: "worse", count: 1 });
      expect(next.then.map((x) => x.ask)).toEqual(expect.arrayContaining(["rule", "cycle", "index"]));
      await w("brain/architecture-baseline.json", "{}");
      const bad = await load(RULES);
      expect(bad.notices.join()).toContain("architecture-baseline.json: it is not a baseline");
      expect(bad).not.toHaveProperty("baseline");
      expect(() => readBaseline("[")).toThrow();
    } finally { await clean(); }
    expect(stablePath(await loadContext(join(dir, "brain"))).notices.join()).toContain("no baseline");
  });

  it("each file knows its rules, by folder where they agree, for the notice before an edit", async () => {
    await load("rules:\n  - { from: domain, not: data, why: no database }\n  - { from: 'src/ring/a.ts', not: 'src/ring/d.ts' }\n");
    const l = editLimits(await loadContext(join(dir, "brain")))!, r = l.repos["repo-api"]!, of = (s: number | undefined) => l.sets[s!];
    expect(l.rules[0]).toEqual({ says: "domain must not depend on data", why: "no database" });
    expect([of(r.folders["src/domain"]), of(r.folders["src/data"]), of(r.files["src/ring/a.ts"])]).toEqual([[0], [], [1]]);
    expect(r.files).not.toHaveProperty("src/domain/order.ts");
    await load(null);
    expect(editLimits(await loadContext(join(dir, "brain")))).toBeNull();
  });

  it("what a stable project asks: only what differs from the default is written", () => {
    const read = (text: string) => readArchitecture([{ path: "architecture.yaml", text }]);
    const one = defineArchitecture("# ours\nrules: []\n", { stable: "index", asked: false }).content, two = defineArchitecture(one, { stable: "specs", asked: true }).content;
    expect(two).toContain("# ours");
    expect(read(two).stable).toEqual({ index: false, specs: true });
    expect(defineArchitecture(two, { stable: "specs", asked: true }).change).toBe(false);
    const back = defineArchitecture(two, { stable: "index", asked: true }).content;
    expect(read(back).stable).toEqual({ specs: true });
    expect(defineArchitecture(back, { stable: "specs", asked: false }).content).not.toContain("stable");
    expect(defineArchitecture(null, { stable: "rule", asked: true }).change).toBe(false);
    expect(read("stable: { rules: true, index: maybe }\n").malformed).toEqual([expect.stringContaining("rules: it is none of"), expect.stringContaining("index: it must be true or false")]);
  });

  it("a confirmed word comes with any search that uses one of its names", async () => {
    await load("concepts:\n  - { name: Pedido, means: what a customer buys, also: [order, compra] }\n  - { name: Total, means: x, status: proposed }\n");
    const c = await loadContext(join(dir, "brain")), of = (text: string) => (findNode(c, { text }) as { concepts?: Array<{ name: string }> }).concepts?.map((x) => x.name);
    expect([of("orders by customer"), of("compras"), of("Pedido"), of("total"), of("border")]).toEqual([["Pedido"], ["Pedido"], ["Pedido"], undefined, undefined]);
    expect(vocabulary(c).features).toEqual([{ name: "feat-totals", folders: ["repo-api:src/data/"], tables: [] }]);
  });

  it("a rule that cannot be read or applies to nothing says so", async () => {
    const r = await load("cycles: never\nrules:\n  - { from: dominio, not: data }\n  - { from: domain }\n  - { apart: src/x/** }\n  - { from: domain, not: data, tipes: false }\n  - { from: 'nowhere/**', not: data }\n");
    expect(r.rules).toHaveLength(1);
    expect(r.notices.filter((n) => n.startsWith("rule not applied"))).toEqual([
      expect.stringContaining("cycles must be forbid, allow or allow-index"), expect.stringContaining("dominio is neither a layer"), expect.stringContaining("it needs from and not"), expect.stringContaining("apart needs a {name}"), expect.stringContaining("unknown field tipes"),
    ]);
    expect(r.notices).toContain("a rule that applies to no file: nowhere/** must not depend on data");
    expect(readArchitecture([{ path: "architecture.yaml", text: "rules: [" }]).malformed[0]).toContain("invalid YAML");
  });

  it("a very long chain does not overflow, and every circle is found once", () => {
    const n = 50_000, next = (x: string) => [String((Number(x) + 1) % n)];
    expect(circles(Array.from({ length: n }, (_, i) => String(i)), next).map((c) => c.length)).toEqual([n]);
    expect(circles(["a", "b", "c"], (x) => (x === "a" ? ["b", "c"] : x === "b" ? ["c"] : []))).toEqual([]);
  });
});
