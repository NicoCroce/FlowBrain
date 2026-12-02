import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { layerOf, loadContext, compileDir, walk } from "@flowbrain/core";
import { writeIndex, index, validateProfile, validateProfileText, type IndexResult } from "../src/index.js";
import { matches, evaluate } from "../src/profile/template.js";
import { sqlTable } from "../src/profile/apply.js";
import { profileValidity } from "../src/profile/validity.js";

/** The project profile (dec. 285-287): format, templates, application over the per-language fixtures and validity. */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FX = (l: string) => join(ROOT, "fixtures/languages", l);
const PROFILE = (l: string) => join(ROOT, "fixtures/languages/profiles", `${l}.yaml`);
const page = (id: string, type: string, extra: string[] = []) => ["---", `id: ${id}`, `type: ${type}`, `name: ${id}`, `summary: ${id}.`, ...extra, "---", `# ${id}`].join("\n") + "\n";
const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

async function indexFixture(l: string, withProfile: boolean, profile?: string): Promise<{ brain: string; r: IndexResult }> {
  const brain = await mkdtemp(join(tmpdir(), `fb-perfil-${l}-`));
  dirs.push(brain);
  await mkdir(join(brain, "technology"), { recursive: true });
  await mkdir(join(brain, "product"), { recursive: true });
  await writeFile(join(brain, "technology", "repo-x.md"), page("repo-x", "repo"));
  await writeFile(join(brain, "technology", "svc-x.md"), page("svc-x", "svc", ["lives_in: [repo-x]"]));
  await writeFile(join(brain, "technology", "table-users.md"), page("table-users", "table"));
  if (withProfile) {
    await mkdir(join(brain, "profiles"), { recursive: true });
    if (profile !== undefined) await writeFile(join(brain, "profiles", "repo-x.yaml"), profile);
    else await cp(PROFILE(l), join(brain, "profiles", "repo-x.yaml"));
  }
  const r = await index(FX(l), brain, { repo: "repo-x" });
  return { brain, r };
}
const endpoints = (r: IndexResult) => r.contracts.flatMap((c) => c.endpoints.map((e) => `${e.method} ${e.path}${e.origin ? ` (${e.origin})` : ""}`)).sort();
const byProfile = (r: IndexResult) => r.files.files.flatMap((a) => (a.invokes ?? []).filter((i) => i.profile).map((i) => `${a.path}#L${i.line} ${i.from} → ${i.symbol} [${i.profile}]`)).sort();
const accesses = (r: IndexResult) => r.accesses.filter((a) => a.verb !== "calls").map((a) => `${a.evidence.replace("repo-x:", "")} ${a.verb} ${a.to} (${a.origin})`).sort();

describe("templates and wildcards", () => {
  it("route and name wildcards and alternatives", () => {
    expect(matches("src/**/controllers/**", "src/a/b/controllers/x.ts", true)).toBe(true);
    expect(matches("src/*/x.ts", "src/a/b/x.ts", true)).toBe(false);
    expect(matches("src/**/x.ts", "src/x.ts", true)).toBe(true);
    expect(matches("*.dispatch|*.send", "this.bus.send")).toBe(true);
    expect(matches("Get*", "GetMapping")).toBe(true);
  });
  it("variables and filters; a missing variable voids the template unless if_empty", () => {
    const v = (n: string) => ({ name: "GetMapping", a0: "/users", receiver: "this._userRepository" } as Record<string, string>)[n] ?? null;
    expect(evaluate("{name|no_suffix:Mapping|uppercase}", v)).toBe("GET");
    expect(evaluate("{receiver|last|no_prefix:_|no_suffix:Repository|snake|plural}", v)).toBe("users");
    expect(evaluate("{a.methods|first_in_list|if_empty:GET}", v)).toBe("GET");
    expect(evaluate("{a1}", v)).toBeNull();
    expect(evaluate("{clase}Handler", v)).toBeNull();
  });
  it("the table of a SQL", () => {
    expect(sqlTable("SELECT id FROM users WHERE id = $1")).toBe("users");
    expect(sqlTable("insert into public.orders (id) values (1)")).toBe("orders");
    expect(sqlTable("UPDATE `accounts` SET x = 1")).toBe("accounts");
  });
});

describe("profile format", () => {
  it("validates each rule against its type's schema and explains what is missing", () => {
    const { profile, errors } = validateProfile({
      version: 1,
      rules: [
        { id: "a", type: "endpoint", verb: "GET", path: "{a0}" },
        { id: "a", type: "dispatch", call: "x", target: "{nothing}.y" },
        { id: "c", type: "access", call: "x", table: "{a0|desconocido}" },
        { id: "d", type: "other" },
        { id: "e", type: "wrapper" },
      ],
    });
    expect(profile).toBeNull();
    expect(errors).toEqual(
      expect.arrayContaining([
        "rules[3] (d): type must be one of endpoint, entry, dispatch, injection, access, wrapper",
        "rules[4] (e).wrapper: wrapper needs `annotation` and `role`, or `remove`",
        "rules.a: duplicated id",
        "rules.a: unknown variable {nothing}",
        'rules.c: unknown filter "desconocido" in {a0|…}',
        "rules.a: needs `annotation` or `call`",
      ]),
    );
  });
  it("the rule scope selector is `in`; the old Spanish key `en` is still read", () => {
    const rule = { id: "a", type: "endpoint", call: "x.get", verb: "GET", path: "{a0}" };
    const withIn = validateProfile({ version: 1, rules: [{ ...rule, in: { path: "src/**" } }] });
    expect(withIn.errors).toEqual([]);
    expect((withIn.profile!.rules![0] as { in?: unknown }).in).toEqual({ path: "src/**" });
    const legacy = validateProfile({ version: 1, rules: [{ ...rule, en: { path: "src/**" } }] });
    expect(legacy.errors).toEqual([]);
    const migrated = legacy.profile!.rules![0] as { in?: unknown; en?: unknown };
    expect(migrated.in).toEqual({ path: "src/**" });
    expect(migrated.en).toBeUndefined();
    // if both are present, `in` wins
    const both = validateProfile({ version: 1, rules: [{ ...rule, in: { path: "a/**" }, en: { path: "b/**" } }] });
    expect((both.profile!.rules![0] as { in?: unknown }).in).toEqual({ path: "a/**" });
    expect(validateProfileText("version: 1\nrules:\n  - { id: a, type: endpoint, call: x.get, verb: GET, path: '{a0}', en: { path: 'src/**' } }\n").errors).toEqual([]);
  });
  it("the fixtures' profiles are valid; a broken YAML is reported", () => {
    expect(validateProfileText("version: 1\nlayers: [{ layer: logic, where: { path: 'a/**' } }]\n").errors).toEqual([]);
    expect(validateProfileText("version: 1\nrules: [").errors[0]).toMatch(/^invalid YAML/);
    expect(validateProfileText("version: 2").errors[0]).toMatch(/^version/);
  });
});

describe("base alone and with a profile, per language", () => {
  it("Python: the base and the frameworks give endpoints, queue and guards; the profile adds dispatch, accesses, layers and removes a false middleware", async () => {
    const base = await indexFixture("python", false);
    expect(endpoints(base.r)).toEqual(["GET /users/{user_id}", "POST /users", "QUEUE /emails"]);
    expect(base.r.contracts[0]!.endpoints.find((e) => e.method === "POST")!.wraps?.map((w) => w.name)).not.toContain("get_service");
    expect(base.r.profile.frameworks).toEqual(["fastapi", "celery"]);
    expect(byProfile(base.r)).toEqual([]);
    const withValue = await indexFixture("python", true);
    expect(byProfile(withValue.r)).toEqual([
      "app/application/user_service.py#L28 UserService.create → EmailNotifier.notify [notifier]",
      "app/application/user_service.py#L29 UserService.create → CreateUserHandler.handle [bus-commands]",
    ]);
    expect(accesses(withValue.r)).toEqual([
      "app/infrastructure/user_repository.py#L10 reads_from table-users (profile)",
      "app/infrastructure/user_repository.py#L14 writes_to table-users (profile)",
      "app/infrastructure/user_repository.py#L7 reads_from table-users (profile)",
    ]);
    // `get_service` is a FastAPI provider, not a middleware: since dec. 295 the parser recognizes it (it does not
    // reject requests), so the profile no longer needs a `remove` rule.
    const post = withValue.r.contracts[0]!.endpoints.find((e) => e.method === "POST")!;
    expect(post.wraps?.map((w) => `${w.name}:${w.role}`)).toEqual(["require_admin:guard"]);
    expect(withValue.r.files.layers?.symbols["app/infrastructure/adapters/execute_use_case.py#execute_use_case"]).toBe("logic");
    expect(withValue.r.files.layers?.files["app/api/users.py"]).toBe("entry");
    expect(withValue.r.profile.validity?.active).toBe(true);
    expect(withValue.r.profile.coverage).toMatchObject({ files: 12, covered: 12 });
  });

  it("Go: chi with route groups; the profile adds the queue, the dispatch, the container and the SQL accesses", async () => {
    const base = await indexFixture("go", false);
    expect(endpoints(base.r)).toEqual(["GET /users/{id}", "POST /users"]);
    const withValue = await indexFixture("go", true);
    expect(endpoints(withValue.r)).toEqual(["GET /users/{id}", "POST /users", "QUEUE /emails (profile)"]);
    expect(byProfile(withValue.r)).toEqual(expect.arrayContaining([expect.stringMatching(/UserService\.RegisterUser → CreateUserHandler\.Handle \[bus-commands\]$/), expect.stringMatching(/→ EmailNotifier\.Notify \[notifier\]$/)]));
    expect(accesses(withValue.r).filter((a) => a.includes("(profile)")).length).toBe(3);
  });

  it("Java and Kotlin (Spring), C# (ASP.NET) and Ruby (Rails): endpoints alone; the profile adds dispatch and accesses", async () => {
    for (const [l, eps, nProfile, nAccesses] of [
      ["java", ["GET /users/legacy", "GET /users/{id}", "POST /users", "QUEUE /emails"], 2, 2],
      ["kotlin", ["GET /users/legacy", "GET /users/{id}", "POST /users", "QUEUE /emails"], 2, 2],
      ["csharp", ["GET /users/{id}", "POST /users"], 2, 3],
      ["ruby", ["GET /admin/stats", "GET /users/{id}", "POST /users", "QUEUE /emails"], 1, 3],
    ] as const) {
      const base = await indexFixture(l, false);
      expect(endpoints(base.r), l).toEqual(eps);
      const withValue = await indexFixture(l, true);
      expect(byProfile(withValue.r).length, l).toBe(nProfile);
      expect(accesses(withValue.r).filter((a) => a.includes("(profile)")).length, l).toBe(nAccesses);
      expect(withValue.r.profile.validity?.active, l).toBe(true);
      expect(withValue.r.profile.rules.filter((r) => r.origin === "profile" && r.status !== "ok").map((r) => r.id), l).toEqual([]);
    }
    const cs = await indexFixture("csharp", true);
    expect(endpoints(cs.r)).toContain("QUEUE /emails (profile)");
  });

  it("a rule that contradicts the base is reported and does not overwrite what the parser read", async () => {
    // The worker creates an EmailNotifier and calls `notify` on it: the parser already resolved it; the rule says
    // SmsNotifier.
    const { r } = await indexFixture("python", true, "version: 1\nrules:\n  - id: mal\n    type: dispatch\n    call: 'notifier.notify'\n    message: SmsNotifier\n    target: '{message}.notify'\n");
    const rule = r.profile.rules.find((x) => x.id === "mal")!;
    expect(rule.status).toBe("with_problems");
    expect(rule.problems[0]).toMatch(/emails\.py#L8: contradicts the base: the call already goes to EmailNotifier\.notify/);
    expect(byProfile(r)).toEqual([]);
  });

  it("a profile with format errors is not applied and the report says so", async () => {
    const { r } = await indexFixture("python", true, "version: 1\nrules:\n  - id: x\n    type: access\n");
    expect(r.profile.errors.length).toBeGreaterThan(0);
    expect(r.profile.rules.every((x) => x.origin === "parser")).toBe(true);
  });
});

describe("the profile's layers and the `profile` origin reach the engine", () => {
  it("layerOf answers with the profile and the walk step says a rule joined it", async () => {
    const { brain, r } = await indexFixture("python", true);
    await writeFile(join(brain, "technology", "svc-x.md"), page("svc-x", "svc", ["lives_in: [repo-x]"]));
    await writeIndex(brain, r);
    await compileDir(brain);
    const ctx = await loadContext(brain);
    expect(layerOf("repo-x:app/infrastructure/adapters/execute_use_case.py", "execute_use_case")).toBe("logic");
    expect(layerOf("repo-x:app/infrastructure/user_repository.py")).toBe("data");
    const rec = walk(ctx, { from: "POST /users", budget_tokens: null }) as unknown as { steps: Array<{ symbol: string; origin?: string }> };
    expect(rec.steps.find((p) => p.symbol === "CreateUserHandler.handle")?.origin).toBe("profile:bus-commands");
    expect(ctx.profiles?.[0]?.file).toBe("profiles/repo-x.yaml");
  });
});

describe("profile validity (without a model)", () => {
  const rule = (id: string, matchCount: number) => ({ id, type: "access" as const, origin: "profile" as const, source: "p", matches: matchCount, contributions: matchCount, confirms: 0, evidence: [], problems: [], status: matchCount ? ("ok" as const) : ("no_matches" as const) });
  const coverage = (fraction: number, withoutCover: string[] = []) => ({ files: 100, covered: Math.round(fraction * 100), fraction, uncovered: withoutCover });
  it("valid when everything matches and there are no new dependencies", () => {
    const v = profileValidity({ version: 1, study: { dependencies: ["fastapi"], coverage: 1 } }, [rule("a", 3)], coverage(1), ["fastapi"], null);
    expect(v).toMatchObject({ active: true, reasons: [] });
  });
  it("stale: a rule stopped matching, another dropped below half, there are new dependencies and coverage dropped", () => {
    const v = profileValidity({ version: 1, study: { dependencies: ["fastapi"], coverage: 1, files: 90 } }, [rule("a", 0), rule("b", 2)], coverage(0.9, ["app/nuevo/a.py", "app/nuevo/b.py"]), ["celery", "fastapi"], [{ id: "a", matches: 4 }, { id: "b", matches: 10 }]);
    expect(v.active).toBe(false);
    expect(v.rulesWithoutMatches).toEqual(["a"]);
    expect(v.rulesThatDropped).toEqual([{ id: "a", before: 4, now: 0 }, { id: "b", before: 10, now: 2 }]);
    expect(v.newDependencies).toEqual(["celery"]);
    expect(v.restudy.map((r) => r.part)).toEqual(["rule a", "rule b", "dependencies celery", "folder app/nuevo"]);
  });
  it("without `study.dependencies` it says so, but does not consider it stale for that alone", () => {
    const v = profileValidity({ version: 1 }, [rule("a", 1)], coverage(1), ["x"], null);
    expect(v.active).toBe(true);
    expect(v.reasons[0]).toMatch(/does not say which dependencies/);
  });
});
