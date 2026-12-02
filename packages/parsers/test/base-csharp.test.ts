import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { readRepo } from "../src/repo.js";
import { baseParser, type FileBase } from "../src/base/index.js";
import type { Extraction } from "../src/types.js";

/** ASP.NET Core fixture in `fixtures/languages/csharp`: controller, service, EF repository, command bus and worker. */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FX = join(ROOT, "fixtures/languages/csharp");

let x: Extraction;
let base: FileBase[];
beforeAll(async () => {
  x = await baseParser.extract(readRepo(FX));
  base = x.base as FileBase[];
});
const file = (path: string) => base.find((b) => b.path === path)!;
const symbol = (path: string, name: string) => file(path).symbols.find((s) => s.name === name)!;
const withoutText = <T extends { text: string }>(vs: T[]) => vs.map(({ text: _t, ...r }) => r);

describe("base C#", () => {
  it("symbols: classes, records and interfaces with lines (attributes included); methods Class.Method; no constructors", () => {
    const s = x.files.flatMap((a) => a.symbols.map((s) => `${a.path}#L${s.line}-${s.end} ${s.type} ${s.name}`));
    expect(s).toEqual(
      expect.arrayContaining([
        "Api/UsersController.cs#L7-30 class UsersController",
        "Api/UsersController.cs#L18-22 method UsersController.Get",
        "Api/UsersController.cs#L24-29 method UsersController.Create",
        "Api/UsersController.cs#L32-32 class CreateUserRequest",
        "Application/Commands.cs#L13-19 class CommandBus",
        "Domain/Notifier.cs#L3-6 interface INotifier",
        "Domain/Notifier.cs#L5-5 method INotifier.Notify",
        "Infrastructure/UserRepository.cs#L22-22 method UserRepository.FindById",
        "Workers/EmailWorker.cs#L21-34 class EmailWorker",
      ]),
    );
    expect(s.some((l) => / User\.User$| UsersController\.UsersController$/.test(l))).toBe(false);
  });

  it("namespace (file-scoped and block), using with everything and with alias", () => {
    expect(file("Api/UsersController.cs").module).toBe("Sample.Api");
    expect(file("Application/UserService.cs").module).toBe("Sample.Application");
    const imps = file("Workers/EmailWorker.cs").imports;
    expect(imps.find((i) => i.module === "Sample.Domain")).toMatchObject({ all: true });
    expect(imps.find((i) => i.alias === "Clock")).toMatchObject({ module: "System.DateTime" });
  });

  it("class and method attributes with arguments", () => {
    const c = symbol("Api/UsersController.cs", "UsersController");
    expect(c.annotations.map((a) => [a.name, a.line, withoutText(a.args)])).toEqual([
      ["ApiController", 7, []],
      ["Route", 8, [{ literal: "users" }]],
    ]);
    expect(symbol("Api/UsersController.cs", "UsersController.Get").annotations.map((a) => [a.name, withoutText(a.args)])).toEqual([["HttpGet", [{ literal: "{id}" }]]]);
    expect(symbol("Api/UsersController.cs", "UsersController.Create").annotations.map((a) => [a.name, withoutText(a.args)])).toEqual([
      ["HttpPost", []],
      ["Authorize", [{ literal: "Admin", key: "Roles" }]],
    ]);
    expect(symbol("Workers/EmailWorker.cs", "EmailWorker").annotations.map((a) => [a.name, withoutText(a.args)])).toEqual([["QueueListener", [{ literal: "emails" }]]]);
  });

  it("bases, fields (fields, properties, primary constructors) and typed parameters", () => {
    expect(symbol("Workers/EmailWorker.cs", "EmailWorker").bases).toEqual(["BackgroundService"]);
    expect(symbol("Infrastructure/UserRepository.cs", "UserRepository").bases).toEqual(["IUserRepository"]);
    expect(symbol("Application/UserService.cs", "UserService").fields!.map((c) => `${c.name}:${c.type}`)).toEqual(["_repo:IUserRepository", "_notifier:INotifier", "_bus:CommandBus", "_factory:NotifierFactory"]);
    expect(symbol("Application/Commands.cs", "CommandBus").fields!.map((c) => `${c.name}:${c.type}`)).toEqual(["handler:CreateUserHandler"]);
    expect(symbol("Infrastructure/AppDbContext.cs", "AppDbContext").fields!.map((c) => `${c.name}:${c.type}`)).toEqual(["Users:DbSet"]);
    expect(symbol("Api/UsersController.cs", "UsersController.Create").params).toEqual([{ name: "request", type: "CreateUserRequest" }]);
  });

  it("calls: receiver, arguments (literal, verbatim, new, name), onFailure, end and assignedTo; locals", () => {
    const ll = file("Application/UserService.cs").calls;
    const save = ll.find((l) => l.name === "Save")!;
    expect(save).toMatchObject({ from: "UserService.Create", receiver: "this._repo", onFailure: true, assignedTo: "user", line: 37, end: 37 });
    expect(withoutText(save.args)).toEqual([{ new: "User" }]);
    expect(ll.find((l) => l.name === "FindById")).toMatchObject({ from: "UserService.Get", receiver: "_repo" });
    expect(ll.find((l) => l.name === "FindByEmail")!.onFailure).toBeUndefined();
    expect(ll.find((l) => l.name === "Create")).toMatchObject({ receiver: "_factory", assignedTo: "notifier" });
    expect(file("Infrastructure/UserRepository.cs").calls.find((l) => l.name === "FirstOrDefault")).toMatchObject({ receiver: "_db.Users" });
    const w = file("Workers/EmailWorker.cs");
    expect(withoutText(w.calls.find((l) => l.name === "WriteLine")!.args)).toEqual([{ literal: 'worker "emails" started' }]);
    expect(w.calls.some((l) => l.name === "SmsNotifier" || l.name === "User")).toBe(false);
    expect(w.local).toEqual([{ from: "EmailWorker.ExecuteAsync", name: "sms", type: "SmsNotifier", line: 29 }]);
  });

  it("invocations resolved by fields, parameters, primary constructors, locals and classes", () => {
    const inv = x.files.flatMap((a) => (a.invokes ?? []).map((i) => `${a.path}#L${i.line} ${i.from} → ${i.symbol}${i.onFailure ? " (si failure)" : ""}`)).sort();
    expect(inv).toEqual([
      "Api/UsersController.cs#L21 UsersController.Get → UserService.Get",
      "Api/UsersController.cs#L28 UsersController.Create → UserService.Create",
      "Application/Commands.cs#L17 CommandBus.Dispatch → CreateUserHandler.Handle",
      "Application/UserService.cs#L25 UserService.Get → ExecuteUseCase.Run",
      "Application/UserService.cs#L25 UserService.Get → UserRepository.FindById",
      "Application/UserService.cs#L33 UserService.Create → UserRepository.FindByEmail",
      "Application/UserService.cs#L37 UserService.Create → UserRepository.Save (si failure)",
      "Application/UserService.cs#L40 UserService.Create → CommandBus.Dispatch",
      "Application/UserService.cs#L41 UserService.Create → NotifierFactory.Create",
      "Workers/EmailWorker.cs#L30 EmailWorker.ExecuteAsync → SmsNotifier.Notify",
      "Workers/EmailWorker.cs#L31 EmailWorker.ExecuteAsync → EmailNotifier.Notify",
    ]);
  });

  it("gaps: interface with two implementations and receiver without a declared type", () => {
    const h = x.files.find((a) => a.path === "Application/UserService.cs")!.unresolved!;
    expect(h.map((s) => [s.line, s.call, s.candidates])).toEqual([
      [39, "_notifier.Notify", ["EmailNotifier.Notify", "SmsNotifier.Notify"]],
      [42, "notifier.Notify", ["EmailNotifier.Notify", "INotifier.Notify", "SmsNotifier.Notify"]],
    ]);
    expect(x.files.filter((a) => a.unresolved?.length).map((a) => a.path)).toEqual(["Application/UserService.cs"]);
  });
});
