import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { readRepo, type Extraction } from "../src/index.js";
import { baseParser, type FileBase } from "../src/base/index.js";
import { parserOf } from "../src/base/grammars.js";
import { readKotlin } from "../src/base/kotlin.js";

/** Kotlin syntactic base over `fixtures/languages/kotlin`: the "users" scenario (Spring with Kotlin). */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FX = join(ROOT, "fixtures/languages/kotlin");
const P = "src/main/kotlin/com/example/users/";

let x: Extraction;
const base = (path: string): FileBase => x.base!.find((b) => b.path === P + path)!;
const file = (path: string) => x.files.find((a) => a.path === P + path)!;
const withoutP = (s: string) => s.split(P).join("");
const invocations = () => x.files.flatMap((a) => (a.invokes ?? []).map((i) => withoutP(`${a.path}#L${i.line} ${i.from} → ${i.file}#${i.symbol}${i.onFailure ? " (si failure)" : ""}`))).sort();
const rawCall = (path: string, name: string, l?: number) => base(path).calls.find((c) => c.name === name && (l === undefined || c.line === l))!;
const symbol = (path: string, name: string) => base(path).symbols.find((s) => s.name === name)!;
const read = async (src: string) => readKotlin((await parserOf("kotlin")).parse(src)!.rootNode, "x.kt");

beforeAll(async () => {
  x = await baseParser.extract(readRepo(FX));
});

describe("Kotlin base: symbols", () => {
  it("classes, interfaces, object, data class and methods with lines (annotations included)", () => {
    const s = (path: string) => file(path).symbols.map((y) => `${y.name}:${y.type}@${y.line}-${y.end}`);
    expect(s("api/UserController.kt")).toEqual(["UserController:class@8-23", "UserController.get:method@12-13", "UserController.create:method@15-19", "UserController.legacy:method@21-22"]);
    expect(s("api/UserMapper.kt")).toEqual(["UserMapper:class@5-7", "UserMapper.empty:method@6-6"]);
    expect(s("domain/UserRepository.kt")).toEqual(["UserRepository:interface@3-9", "UserRepository.findById:method@4-4", "UserRepository.findByEmail:method@6-6", "UserRepository.save:method@8-8"]);
    expect(s("application/Commands.kt")).toEqual(["CreateUserCommand:class@3-3", "CreateUserHandler:class@5-9", "CreateUserHandler.handle:method@6-8"]);
    expect(s("application/UserService.kt")).toEqual(["UserService:class@10-34", "UserService.get:method@19-19", "UserService.create:method@21-33"]);
  });

  it("package, imports, bases, fields (constructor val/var and properties) and parameters", () => {
    const svc = base("application/UserService.kt");
    expect(svc.module).toBe("com.example.users.application");
    expect(svc.imports[0]).toEqual({ module: "com.example.users.domain.Notifier", names: [], line: 3 });
    expect(base("api/UserController.kt").imports[3]).toEqual({ module: "org.springframework.web.bind.annotation", names: [], all: true, line: 6 });
    expect(symbol("application/UserService.kt", "UserService").fields!.map((c) => `${c.name}:${c.type}@${c.line}`)).toEqual([
      "repository:UserRepository@12",
      "notifier:Notifier@13",
      "commandBus:CommandBus@14",
      "factory:NotifierFactory@16",
      "useCase:ExecuteUseCase@17",
    ]);
    expect(symbol("infrastructure/JdbcUserRepository.kt", "JdbcUserRepository").bases).toEqual(["UserRepository"]);
    expect(symbol("infrastructure/Notifiers.kt", "SmsNotifier").bases).toEqual(["Notifier"]);
    expect(symbol("api/UserController.kt", "UserController.get").params).toEqual([{ name: "id", type: "Long" }]);
  });

  it("annotations with arguments: literal, keyed and one-element arrays", () => {
    const an = (path: string, s: string) => symbol(path, s).annotations.map((a) => ({ name: a.name, line: a.line, args: a.args.map(({ text: _, ...r }) => r) }));
    expect(an("api/UserController.kt", "UserController")).toEqual([
      { name: "RestController", line: 8, args: [] },
      { name: "RequestMapping", line: 9, args: [{ literal: "/users" }] },
    ]);
    expect(an("api/UserController.kt", "UserController.get")).toEqual([{ name: "GetMapping", line: 12, args: [{ literal: "/{id}" }] }]);
    expect(an("api/UserController.kt", "UserController.create")[1]).toEqual({ name: "PreAuthorize", line: 16, args: [{ literal: "hasRole('ADMIN')" }] });
    expect(an("api/UserController.kt", "UserController.legacy")[0]!.args).toEqual([
      { literal: "/legacy", key: "value" },
      { name: "RequestMethod.GET", key: "method" },
    ]);
    expect(an("workers/WelcomeEmailWorker.kt", "WelcomeEmailWorker.onMessage")).toEqual([{ name: "RabbitListener", line: 10, args: [{ literal: "emails", key: "queues" }] }]);
  });
});

describe("base Kotlin: llamadas", () => {
  it("receiver, arguments (named, new, literal), assignedTo, end and locals; X(...) is not a call", () => {
    expect(rawCall("api/UserController.kt", "create").args).toEqual([{ text: "email", name: "email", key: "email" }]);
    expect(rawCall("application/UserService.kt", "dispatch").args).toEqual([{ text: "CreateUserCommand(email)", new: "CreateUserCommand" }]);
    expect(rawCall("application/UserService.kt", "create")).toMatchObject({ receiver: "factory", assignedTo: "other", line: 29, end: 29 });
    expect(rawCall("infrastructure/JdbcUserRepository.kt", "query").args[0]).toEqual({ text: '"SELECT id, email FROM users WHERE id = ?"', literal: "SELECT id, email FROM users WHERE id = ?" });
    expect(rawCall("infrastructure/JdbcUserRepository.kt", "setParameter")).toMatchObject({ line: 20, end: 21 });
    expect(base("application/UserService.kt").calls.some((c) => /^[A-Z]/.test(c.name))).toBe(false);
    expect(base("workers/WelcomeEmailWorker.kt").local).toEqual([{ from: "WelcomeEmailWorker.onMessage", name: "notifier", type: "EmailNotifier", line: 12 }]);
    // What is in a lambda belongs to the function that contains it.
    expect(rawCall("application/UserService.kt", "findById", 19)).toMatchObject({ from: "UserService.get", receiver: "repository" });
  });

  it("onFailure: the catch and the onFailure lambda; try and runCatching are part of the flow", () => {
    const svc = base("application/UserService.kt");
    const err = svc.calls.filter((c) => c.onFailure).map((c) => `${c.line} ${c.receiver}.${c.name}`);
    expect(err).toEqual(["25 this.repository.save", "31 repository.save"]);
  });

  it("interpolated strings are not literals; this.x = f() gives assignedTo; runCatching's getOrElse is an error path", async () => {
    const b = await read(["class A {", "    fun f(id: Long) {", '        svc.get("a$id", "b${id}", "c")', "        this.x = make()", "        val r = runCatching { svc.x() }.getOrElse { repo.y() }", "    }", "}"].join("\n"));
    expect(b.calls.find((c) => c.name === "get")!.args.map((a) => a.literal)).toEqual([undefined, undefined, "c"]);
    expect(b.calls.find((c) => c.name === "make")).toMatchObject({ assignedTo: "x", receiver: null });
    expect(b.calls.find((c) => c.name === "getOrElse")).toMatchObject({ assignedTo: "r" });
    expect(b.calls.filter((c) => c.onFailure).map((c) => c.name)).toEqual(["y"]);
  });
});

describe("Kotlin base: resolution", () => {
  it("invocations: field with a single-implementation interface → the implementation; object; bus; worker", () => {
    expect(invocations()).toEqual([
      "api/UserController.kt#L13 UserController.get → application/UserService.kt#UserService.get",
      "api/UserController.kt#L18 UserController.create → application/UserService.kt#UserService.create",
      "api/UserController.kt#L22 UserController.legacy → api/UserMapper.kt#UserMapper.empty",
      "application/CommandBus.kt#L6 CommandBus.dispatch → application/Commands.kt#CreateUserHandler.handle",
      "application/UserService.kt#L19 UserService.get → infrastructure/JdbcUserRepository.kt#JdbcUserRepository.findById",
      "application/UserService.kt#L19 UserService.get → infrastructure/adapters/ExecuteUseCase.kt#ExecuteUseCase.run",
      "application/UserService.kt#L23 UserService.create → infrastructure/JdbcUserRepository.kt#JdbcUserRepository.findByEmail",
      "application/UserService.kt#L25 UserService.create → infrastructure/JdbcUserRepository.kt#JdbcUserRepository.save (si failure)",
      "application/UserService.kt#L28 UserService.create → application/CommandBus.kt#CommandBus.dispatch",
      "application/UserService.kt#L29 UserService.create → domain/Notifier.kt#NotifierFactory.create",
      "application/UserService.kt#L31 UserService.create → infrastructure/JdbcUserRepository.kt#JdbcUserRepository.findById",
      "application/UserService.kt#L31 UserService.create → infrastructure/JdbcUserRepository.kt#JdbcUserRepository.save (si failure)",
      "workers/WelcomeEmailWorker.kt#L13 WelcomeEmailWorker.onMessage → infrastructure/Notifiers.kt#EmailNotifier.notify",
    ]);
  });

  it("gaps: interface with two implementations and receiver without a declared type", () => {
    expect(file("application/UserService.kt").unresolved).toEqual([
      { from: "UserService.create", line: 27, call: "notifier.notify", candidates: ["EmailNotifier.notify", "SmsNotifier.notify"], reason: "Notifier has 2 implementations of notify: the code does not say which one" },
      { from: "UserService.create", line: 30, call: "other.notify", candidates: ["EmailNotifier.notify", "Notifier.notify", "SmsNotifier.notify"], reason: "the receiver other has no declared type" },
    ]);
    expect(x.files.every((a) => !a.readIssues)).toBe(true);
  });

  it("what the grammar does not read: a single-line companion object stays as a syntax error", async () => {
    const b = await read("class A { companion object { fun make() = A() } }\n");
    expect(b.errors).toEqual([1]);
  });
});
