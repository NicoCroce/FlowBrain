import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { readRepo, type Extraction } from "../src/index.js";
import { baseParser, type FileBase } from "../src/base/index.js";

/**
 * Java syntactic base over `fixtures/languages/java`: the "users" scenario (Spring Boot: controller, service, repo,
 * bus, worker).
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FX = join(ROOT, "fixtures/languages/java");
const P = "src/main/java/com/example/users/";

let x: Extraction;
const base = (path: string): FileBase => x.base!.find((b) => b.path === P + path)!;
const file = (path: string) => x.files.find((a) => a.path === P + path)!;
const withoutP = (s: string) => s.split(P).join("");
const invocations = () => x.files.flatMap((a) => (a.invokes ?? []).map((i) => withoutP(`${a.path}#L${i.line} ${i.from} → ${i.file}#${i.symbol}${i.onFailure ? " (si failure)" : ""}`))).sort();
const rawCall = (path: string, name: string, l?: number) => base(path).calls.find((c) => c.name === name && (l === undefined || c.line === l))!;
const symbol = (path: string, name: string) => base(path).symbols.find((s) => s.name === name)!;

beforeAll(async () => {
  x = await baseParser.extract(readRepo(FX));
});

describe("Java base: symbols", () => {
  it("classes, interfaces, records and methods with lines (annotations included); constructors are not symbols", () => {
    const s = (path: string) => file(path).symbols.map((y) => `${y.name}:${y.type}@${y.line}-${y.end}`);
    expect(s("api/UserController.java")).toEqual(["UserController:class@8-32", "UserController.get:method@17-20", "UserController.create:method@22-26", "UserController.legacy:method@28-31"]);
    expect(s("domain/UserRepository.java")).toEqual(["UserRepository:interface@3-9", "UserRepository.findById:method@4-4", "UserRepository.findByEmail:method@6-6", "UserRepository.save:method@8-8"]);
    expect(s("application/UserService.java")).toEqual(["UserService:class@10-40", "UserService.get:method@23-25", "UserService.create:method@27-39"]);
    expect(s("application/CreateUserCommand.java")).toEqual(["CreateUserCommand:class@3-3"]);
    expect(s("infrastructure/adapters/ExecuteUseCase.java")).toEqual(["ExecuteUseCase:class@5-9", "ExecuteUseCase.run:method@6-8"]);
    expect(s("domain/User.java")).toEqual(["User:class@7-18"]);
  });

  it("package, imports (with .*), bases, fields and typed parameters", () => {
    const ctl = base("api/UserController.java");
    expect(ctl.module).toBe("com.example.users.api");
    expect(ctl.imports.map((i) => `${i.module}${i.all ? ".*" : ""}@${i.line}`)).toEqual([
      "com.example.users.application.UserService@3",
      "com.example.users.domain.User@4",
      "org.springframework.security.access.prepost.PreAuthorize@5",
      "org.springframework.web.bind.annotation.*@6",
    ]);
    expect(symbol("infrastructure/JdbcUserRepository.java", "JdbcUserRepository").bases).toEqual(["UserRepository"]);
    const svc = symbol("application/UserService.java", "UserService");
    expect(svc.fields!.map((c) => `${c.name}:${c.type}@${c.line}`)).toEqual(["repository:UserRepository@12", "notifier:Notifier@13", "commandBus:CommandBus@14", "factory:NotifierFactory@15"]);
    expect(symbol("application/CreateUserCommand.java", "CreateUserCommand").fields!.map((c) => `${c.name}:${c.type}`)).toEqual(["email:String"]);
    expect(symbol("api/UserController.java", "UserController.get").params).toEqual([{ name: "id", type: "Long" }]);
    // Constructor parameters are class locals.
    expect(base("api/UserController.java").local).toContainEqual({ from: "UserController", name: "service", type: "UserService", line: 13 });
  });

  it("annotations with their arguments: literal, keyed and names", () => {
    const an = (path: string, s: string) => symbol(path, s).annotations.map((a) => ({ name: a.name, line: a.line, args: a.args.map(({ text: _, ...r }) => r) }));
    expect(an("api/UserController.java", "UserController")).toEqual([
      { name: "RestController", line: 8, args: [] },
      { name: "RequestMapping", line: 9, args: [{ literal: "/users" }] },
    ]);
    expect(an("api/UserController.java", "UserController.get")).toEqual([{ name: "GetMapping", line: 17, args: [{ literal: "/{id}" }] }]);
    expect(an("api/UserController.java", "UserController.create")).toEqual([
      { name: "PostMapping", line: 22, args: [] },
      { name: "PreAuthorize", line: 23, args: [{ literal: "hasRole('ADMIN')" }] },
    ]);
    expect(an("api/UserController.java", "UserController.legacy")[0]!.args).toEqual([
      { literal: "/legacy", key: "value" },
      { name: "RequestMethod.GET", key: "method" },
    ]);
    expect(an("workers/WelcomeEmailWorker.java", "WelcomeEmailWorker.onMessage")).toEqual([{ name: "RabbitListener", line: 10, args: [{ literal: "emails", key: "queues" }] }]);
    expect(an("domain/User.java", "User")[1]).toEqual({ name: "Table", line: 8, args: [{ literal: "users", key: "name" }] });
  });
});

describe("base Java: llamadas", () => {
  it("receiver, arguments (literal, new, name), assignedTo, end and locals; new X() is not a call", () => {
    expect(rawCall("application/UserService.java", "findByEmail")).toMatchObject({ from: "UserService.create", line: 30, end: 30, receiver: "this.repository", assignedTo: "existing", text: "this.repository.findByEmail(email)" });
    expect(rawCall("application/UserService.java", "dispatch").args).toEqual([{ text: "new CreateUserCommand(email)", new: "CreateUserCommand" }]);
    expect(rawCall("application/UserService.java", "create")).toMatchObject({ receiver: "factory", assignedTo: "other" });
    const q = rawCall("infrastructure/JdbcUserRepository.java", "query");
    expect(q).toMatchObject({ receiver: "jdbcTemplate", line: 21, end: 21 });
    expect(q.args[0]).toEqual({ text: '"SELECT id, email FROM users WHERE id = ?"', literal: "SELECT id, email FROM users WHERE id = ?" });
    // The chain: `.orElse(null)` starts on line 21 and ends on 24.
    expect(rawCall("infrastructure/JdbcUserRepository.java", "orElse")).toMatchObject({ line: 21, end: 24 });
    expect(base("application/UserService.java").calls.some((c) => c.name === "User" || c.name === "CreateUserCommand")).toBe(false);
    expect(base("workers/WelcomeEmailWorker.java").local).toEqual([{ from: "WelcomeEmailWorker.onMessage", name: "notifier", type: "EmailNotifier", line: 12 }]);
    // What a lambda calls belongs to the method that contains it.
    expect(rawCall("application/UserService.java", "findById")).toMatchObject({ from: "UserService.get", receiver: "repository" });
  });

  it("onFailure: only the catch block", () => {
    expect(rawCall("application/UserService.java", "save").onFailure).toBe(true);
    expect(rawCall("application/UserService.java", "findByEmail").onFailure).toBeUndefined();
  });
});

describe("Java base: resolution", () => {
  it("invocations: field with a single-implementation interface → the implementation; statics; bus; worker", () => {
    expect(invocations()).toEqual([
      "api/UserController.java#L19 UserController.get → application/UserService.java#UserService.get",
      "api/UserController.java#L25 UserController.create → application/UserService.java#UserService.create",
      "api/UserController.java#L30 UserController.legacy → api/UserMapper.java#UserMapper.empty",
      "application/CommandBus.java#L7 CommandBus.dispatch → application/CreateUserHandler.java#CreateUserHandler.handle",
      "application/UserService.java#L24 UserService.get → infrastructure/JdbcUserRepository.java#JdbcUserRepository.findById",
      "application/UserService.java#L24 UserService.get → infrastructure/adapters/ExecuteUseCase.java#ExecuteUseCase.run",
      "application/UserService.java#L30 UserService.create → infrastructure/JdbcUserRepository.java#JdbcUserRepository.findByEmail",
      "application/UserService.java#L32 UserService.create → infrastructure/JdbcUserRepository.java#JdbcUserRepository.save (si failure)",
      "application/UserService.java#L35 UserService.create → application/CommandBus.java#CommandBus.dispatch",
      "application/UserService.java#L36 UserService.create → domain/NotifierFactory.java#NotifierFactory.create",
      "workers/WelcomeEmailWorker.java#L13 WelcomeEmailWorker.onMessage → infrastructure/EmailNotifier.java#EmailNotifier.notify",
    ]);
  });

  it("gaps: interface with two implementations and receiver without a declared type", () => {
    expect(file("application/UserService.java").unresolved).toEqual([
      { from: "UserService.create", line: 34, call: "notifier.notify", candidates: ["EmailNotifier.notify", "SmsNotifier.notify"], reason: "Notifier has 2 implementations of notify: the code does not say which one" },
      { from: "UserService.create", line: 37, call: "other.notify", candidates: ["EmailNotifier.notify", "Notifier.notify", "SmsNotifier.notify"], reason: "the receiver other has no declared type" },
    ]);
    expect(x.files.every((a) => !a.readIssues)).toBe(true);
  });
});
