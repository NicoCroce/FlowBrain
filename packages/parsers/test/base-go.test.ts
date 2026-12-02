import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { readRepo, type Extraction } from "../src/index.js";
import { baseParser, type FileBase } from "../src/base/index.js";

/** Go syntactic base over `fixtures/languages/go`: the "users" scenario (chi, service, repo, bus, worker). */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FX = join(ROOT, "fixtures/languages/go");

let x: Extraction;
const base = (path: string): FileBase => x.base!.find((b) => b.path === path)!;
const file = (path: string) => x.files.find((a) => a.path === path)!;
const invocations = () => x.files.flatMap((a) => (a.invokes ?? []).map((i) => `${a.path}#L${i.line} ${i.from} → ${i.file}#${i.symbol}${i.onFailure ? " (si failure)" : ""}`)).sort();
const rawCall = (path: string, name: string, l?: number) => base(path).calls.find((c) => c.name === name && (l === undefined || c.line === l))!;

beforeAll(async () => {
  x = await baseParser.extract(readRepo(FX));
});

describe("Go base: symbols", () => {
  it("functions, methods with receiver, structs with fields and embedded ones, interfaces with their methods", () => {
    const s = (path: string) => file(path).symbols.map((y) => `${y.name}:${y.type}@${y.line}-${y.end}`);
    expect(s("internal/application/user_service.go")).toEqual([
      "UserRepository:interface@10-14",
      "UserRepository.FindByID:method@11-11",
      "UserRepository.FindByEmail:method@12-12",
      "UserRepository.Save:method@13-13",
      "UserService:class@18-22",
      "NewUserService:function@24-26",
      "UserService.FindUser:method@28-32",
      "UserService.RegisterUser:method@34-43",
    ]);
    expect(s("internal/domain/notifier.go")).toEqual([
      "Notifier:interface@8-10",
      "Notifier.Notify:method@9-9",
      "EmailNotifier:class@12-14",
      "EmailNotifier.Notify:method@16-18",
      "Sender:class@20-22",
      "SmsNotifier:class@24-27",
      "SmsNotifier.Notify:method@29-31",
      "LocalCache:class@33-36",
      "NewLocalCache:function@38-40",
      "LocalCache.Invalidate:method@42-46",
    ]);
    expect(s("cmd/api/main.go")).toEqual(["main:function@14-28"]);

    const svc = base("internal/application/user_service.go");
    expect(svc.module).toBe("application");
    const us = svc.symbols.find((y) => y.name === "UserService")!;
    expect(us.fields!.map((c) => `${c.name}:${c.type}@${c.line}`)).toEqual(["repo:UserRepository@19", "notifier:Notifier@20", "bus:Bus@21"]);
    const reg = svc.symbols.find((y) => y.name === "UserService.RegisterUser")!;
    expect(reg).toMatchObject({ type: "method", class: "UserService", receiver: "s", params: [{ name: "ctx", type: "context.Context" }, { name: "email", type: "string" }] });
    expect(svc.symbols.find((y) => y.name === "UserRepository.Save")).toMatchObject({ class: "UserRepository", type: "method" });

    const sms = base("internal/domain/notifier.go").symbols.find((y) => y.name === "SmsNotifier")!;
    expect(sms.bases).toEqual(["Sender"]);
    expect(sms.fields!.map((c) => c.name)).toEqual(["Sender", "retries"]);
    // `ID, Email string`: two fields of one declaration.
    expect(base("internal/domain/models.go").symbols[0]!.fields!.map((c) => c.name)).toEqual(["ID", "Email"]);
    expect(x.base!.flatMap((b) => b.symbols.flatMap((y) => y.annotations))).toEqual([]);
  });

  it("imports: aliased, in a block and with a version suffix", () => {
    expect(base("cmd/api/main.go").imports.map((i) => `${i.module} as ${i.alias}@${i.line}`)).toEqual([
      "net/http as http@4",
      "github.com/go-chi/chi/v5 as chi@6",
      "example.com/users/internal/api as api@8",
      "example.com/users/internal/application as app@9",
      "example.com/users/internal/domain as domain@10",
      "example.com/users/internal/infrastructure as infrastructure@11",
    ]);
    expect(base("cmd/api/middleware.go").imports.map((i) => i.alias)).toEqual(["http"]);
  });

  it("locals: composite literal, written type and closure parameters", () => {
    expect(base("cmd/api/main.go").local.map((l) => `${l.from} ${l.name}:${l.type}@${l.line}`)).toEqual([
      "main repo:PgUserRepository@15",
      "main notifier:Notifier@16",
      "main h:UserHandler@18",
      "main r:Router@20",
      "main r:Router@22",
    ]);
    expect(base("internal/infrastructure/pg_user_repository.go").local.map((l) => `${l.name}:${l.type}@${l.line}`)).toEqual(["user:User@15", "user:User@25"]);
  });
});

describe("base Go: llamadas", () => {
  it("literal arguments (routes, queue, interpreted and raw SQL), names and composite literals", () => {
    const m = "cmd/api/main.go";
    expect(rawCall(m, "Route").args[0]).toMatchObject({ literal: "/users" });
    expect(rawCall(m, "Get").args.map((a) => a.literal ?? a.name)).toEqual(["/{id}", "h.GetUser"]);
    expect(rawCall(m, "Post").args.map((a) => a.literal ?? a.name)).toEqual(["/", "h.CreateUser"]);
    expect(rawCall(m, "Use").args).toMatchObject([{ name: "RequireAdmin" }]);
    expect(rawCall(m, "NewUserService")).toMatchObject({ receiver: "app", assignedTo: "svc", args: [{ name: "repo" }, { name: "notifier" }, { new: "Bus" }] });
    expect(rawCall("internal/workers/emails.go", "Subscribe")).toMatchObject({ receiver: "consumer", args: [{ literal: "emails" }, { name: "w.SendWelcome" }] });
    const repo = "internal/infrastructure/pg_user_repository.go";
    expect(rawCall(repo, "Query")).toMatchObject({ receiver: "r.db", assignedTo: "rows", args: [{ literal: "SELECT id, email FROM users WHERE email = $1" }, { name: "email" }] });
    expect(rawCall(repo, "QueryRowContext").args[1]).toMatchObject({ literal: "SELECT id, email FROM users WHERE id = $1" });
    expect(rawCall("internal/application/user_service.go", "Dispatch")).toMatchObject({
      receiver: "s.bus",
      text: "s.bus.Dispatch(CreateUserCommand{Email: email})",
      args: [{ new: "CreateUserCommand", fields: { Email: { name: "email" } } }],
    });
  });

  it("end: calls inside the closures of r.Route and r.Group fall within their range", () => {
    const m = "cmd/api/main.go";
    expect(rawCall(m, "Route")).toMatchObject({ line: 20, end: 26 });
    expect(rawCall(m, "Group")).toMatchObject({ line: 22, end: 25 });
    expect(rawCall(m, "Get")).toMatchObject({ line: 21, end: 21, from: "main" });
    expect(rawCall(m, "Post")).toMatchObject({ line: 24, from: "main" });
  });

  it("assignedTo: variable, primer resultado de varios, clave de un literal compuesto", () => {
    expect(rawCall("internal/application/user_service.go", "FindByEmail").assignedTo).toBe("user");
    expect(rawCall("internal/application/user_service.go", "Save").assignedTo).toBe("user");
    expect(rawCall("internal/application/user_service.go", "NewLocalCache")).toMatchObject({ from: null, assignedTo: "cache" });
    expect(rawCall("internal/workers/emails.go", "string").assignedTo).toBe("Email");
    // `_, err := …`: the result is discarded.
    expect(rawCall("internal/application/commands.go", "Save").assignedTo).toBeUndefined();
  });

  it("onFailure: the block of `if err != nil` and of `if err := f(); err != nil`; neither the initializer nor the else", () => {
    const sf = (path: string) => base(path).calls.filter((c) => c.onFailure).map((c) => `L${c.line} ${c.receiver}.${c.name}`);
    expect(sf("internal/application/user_service.go")).toEqual(["L37 s.repo.Save"]);
    expect(sf("internal/api/user_handler.go")).toEqual(["L20 h.writeError", "L29 h.writeError", "L33 h.writeError"]);
    expect(sf("internal/workers/emails.go")).toEqual(["L25 w.logFailure"]);
    expect(rawCall("internal/api/user_handler.go", "WriteHeader").onFailure).toBeUndefined();
    expect(rawCall("internal/workers/emails.go", "Notify").onFailure).toBeUndefined();
  });
});

describe("Go base: resolution", () => {
  /**
   * Dispatch through an interface-typed field: until the resolver knows structural implementations, it goes to the
   * interface method.
   */
  const PORINTERFAZ = /#(UserRepository|Notifier)\.\w+/;

  it("invocations: imported package, receiver field, own method, package function, error path", () => {
    expect(invocations().filter((i) => !PORINTERFAZ.test(i))).toEqual([
      "cmd/api/main.go#L17 main → internal/application/user_service.go#NewUserService",
      "internal/api/user_handler.go#L18 UserHandler.GetUser → internal/application/user_service.go#UserService.FindUser",
      "internal/api/user_handler.go#L20 UserHandler.GetUser → internal/api/user_handler.go#UserHandler.writeError (si failure)",
      "internal/api/user_handler.go#L27 UserHandler.CreateUser → internal/application/user_service.go#UserService.RegisterUser",
      "internal/api/user_handler.go#L29 UserHandler.CreateUser → internal/api/user_handler.go#UserHandler.writeError (si failure)",
      "internal/api/user_handler.go#L33 UserHandler.CreateUser → internal/api/user_handler.go#UserHandler.writeError (si failure)",
      "internal/application/commands.go#L14 CreateUserHandler.Handle → internal/infrastructure/pg_user_repository.go#PgUserRepository.Save",
      "internal/application/user_service.go#L29 UserService.FindUser → internal/infrastructure/adapters/execute_use_case.go#ExecuteUseCase",
      "internal/application/user_service.go#L30 UserService.FindUser → internal/infrastructure/pg_user_repository.go#PgUserRepository.FindByID",
      "internal/application/user_service.go#L35 UserService.RegisterUser → internal/infrastructure/pg_user_repository.go#PgUserRepository.FindByEmail",
      "internal/application/user_service.go#L37 UserService.RegisterUser → internal/infrastructure/pg_user_repository.go#PgUserRepository.Save (si failure)",
      "internal/application/user_service.go#L40 UserService.RegisterUser → internal/application/bus.go#Bus.Dispatch",
      "internal/workers/emails.go#L19 WelcomeWorker.Register → internal/workers/emails.go#Consumer.Subscribe",
      "internal/workers/emails.go#L25 WelcomeWorker.SendWelcome → internal/workers/emails.go#WelcomeWorker.logFailure (si failure)",
    ]);
  });

  it("gaps: receiver without a declared type that is called like a repo method", () => {
    expect(file("internal/application/user_service.go").unresolved).toContainEqual(
      { from: "UserService.RegisterUser", line: 41, call: "cache.Invalidate", candidates: ["LocalCache.Invalidate"], reason: "the receiver cache has no declared type" },
    );
    // Calls to libraries (chi, net/http, database/sql) are not gaps: only the untyped receiver and the interface with
    // two implementations remain.
    expect(x.files.flatMap((a) => (a.unresolved ?? []).map((s) => s.call)).sort()).toEqual(["cache.Invalidate", ...x.files.flatMap((a) => (a.unresolved ?? []).filter((s) => s.call.endsWith("notifier.Notify")).map((s) => s.call))].sort());
  });

  it("structural dispatch: a struct with all the interface's methods implements it", () => {
    const byInterface = invocations().filter((i) => /PgUserRepository|CreateUserHandler/.test(i));
    expect(byInterface.some((i) => i.includes("#PgUserRepository.Save"))).toBe(true);
    expect(invocations().filter((i) => /#(UserRepository|Notifier)\./.test(i))).toEqual([]);
    const notif = x.files.flatMap((a) => a.unresolved ?? []).filter((s) => s.call.endsWith("notifier.Notify"));
    expect(notif.length).toBeGreaterThan(0);
    for (const s of notif) expect(s.candidates).toEqual(["EmailNotifier.Notify", "SmsNotifier.Notify"]);
  });
});
