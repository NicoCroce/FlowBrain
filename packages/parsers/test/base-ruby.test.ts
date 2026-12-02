import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { readRepo } from "../src/repo.js";
import { baseParser, type FileBase } from "../src/base/index.js";
import type { Extraction } from "../src/types.js";

/** Rails fixture in `fixtures/languages/ruby`: routes, controller with before_action, service, repository, bus, job. */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FX = join(ROOT, "fixtures/languages/ruby");

let x: Extraction;
let base: FileBase[];
beforeAll(async () => {
  x = await baseParser.extract(readRepo(FX));
  base = x.base as FileBase[];
});
const file = (path: string) => base.find((b) => b.path === path)!;
const symbol = (path: string, name: string) => file(path).symbols.find((s) => s.name === name)!;
const withoutText = <T extends { text: string }>(vs: T[]) => vs.map(({ text: _t, ...r }) => r);

describe("base Ruby", () => {
  it("symbols: classes, modules and methods Class.method with lines", () => {
    const s = x.files.flatMap((a) => a.symbols.map((s) => `${a.path}#L${s.line}-${s.end} ${s.type} ${s.name}`));
    expect(s).toEqual(
      expect.arrayContaining([
        "app/controllers/users_controller.rb#L1-14 class UsersController",
        "app/controllers/users_controller.rb#L4-7 method UsersController.show",
        "app/services/auditable.rb#L1-5 class Auditable",
        "app/services/auditable.rb#L2-4 method Auditable.audit",
        "app/services/user_service.rb#L4-42 class UserService",
        "app/services/user_service.rb#L29-33 method UserService.notify_all",
        "app/jobs/send_welcome_job.rb#L4-8 method SendWelcomeJob.perform",
      ]),
    );
  });

  it("bases (superclass and include), fields with @x = X.new and require_relative as a repo path", () => {
    expect(symbol("app/models/user.rb", "User").bases).toEqual(["ApplicationRecord"]);
    expect(symbol("app/services/user_service.rb", "UserService").bases).toEqual(["Auditable"]);
    expect(symbol("app/services/user_service.rb", "UserService").fields!.map((c) => `${c.name}:${c.type}`)).toEqual(["repo:UserRepository", "bus:CommandBus"]);
    expect(symbol("app/commands/create_user.rb", "CreateUserCommand").fields).toEqual([]);
    expect(file("app/services/user_service.rb").imports.map((i) => i.module)).toEqual(["app/repositories/user_repository", "app/services/auditable"]);
    expect(x.files.find((a) => a.path === "app/services/user_service.rb")!.imports).toEqual(["app/repositories/user_repository.rb", "app/services/auditable.rb"]);
  });

  it("class-level DSL as annotations with their arguments; self.x = is not", () => {
    const an = (r: string, c: string) => symbol(r, c).annotations.map((a) => [a.name, a.line, withoutText(a.args)]);
    expect(an("app/controllers/users_controller.rb", "UsersController")).toEqual([["before_action", 2, [{ literal: "authenticate_user!" }, { key: "only" }]]]);
    expect(symbol("app/controllers/users_controller.rb", "UsersController").annotations[0]!.args[1]!.text).toBe("[:create]");
    expect(an("app/jobs/send_welcome_job.rb", "SendWelcomeJob")).toEqual([["queue_as", 2, [{ literal: "emails" }]]]);
    expect(an("app/models/user.rb", "User")).toEqual([
      ["has_many", 3, [{ literal: "posts" }]],
      ["validates", 4, [{ literal: "email" }, { key: "presence" }]],
    ]);
  });

  it("calls: receiver, args, onFailure (begin/rescue, method rescue and modifier), assignedTo, without parentheses", () => {
    const ll = file("app/services/user_service.rb").calls;
    const source = (n: string) => ll.find((l) => l.name === n)!;
    expect(source("save")).toMatchObject({ from: "UserService.register", receiver: "@repo", onFailure: true, assignedTo: "user" });
    expect(source("find_by_email").onFailure).toBeUndefined();
    expect(withoutText(source("dispatch").args)).toEqual([{ new: "CreateUserCommand" }]);
    expect(source("default_user")).toMatchObject({ receiver: null, onFailure: true, line: 13 });
    expect(source("find")).toMatchObject({ receiver: "@repo", assignedTo: "user" });
    expect(source("find").onFailure).toBeUndefined();
    expect(source("log_failure")).toMatchObject({ onFailure: true });
    expect(withoutText(source("audit").args)).toEqual([{ literal: "found" }]);
    // Locals and parameters are not calls; neither is `X.new`.
    expect(ll.some((l) => ["user", "notifier", "email", "new"].includes(l.name) && l.receiver === null)).toBe(false);
    expect(ll.some((l) => l.name === "new")).toBe(false);
    expect(withoutText(file("app/repositories/user_repository.rb").calls.find((l) => l.name === "find_by")!.args)).toEqual([{ name: "email", key: "email" }]);
    expect(file("app/jobs/send_welcome_job.rb").local).toEqual([{ from: "SendWelcomeJob.perform", name: "notifier", type: "EmailNotifier", line: 6 }]);
  });

  it("config/routes.rb: file-level calls with args, also inside do…end blocks", () => {
    const r = file("config/routes.rb").calls.filter((l) => l.receiver === null).map((l) => [l.from, l.line, l.end, l.name, withoutText(l.args)]);
    expect(r).toEqual([
      [null, 2, 2, "resources", [{ literal: "users" }, { key: "only" }]],
      [null, 4, 6, "namespace", [{ literal: "admin" }]],
      [null, 5, 5, "get", [{ literal: "/stats" }, { literal: "users#show", key: "to" }]],
    ]);
  });

  it("invocations resolved by fields, locals, mixins and own methods", () => {
    const inv = x.files.flatMap((a) => (a.invokes ?? []).map((i) => `${a.path}#L${i.line} ${i.from} → ${i.symbol}${i.onFailure ? " (si failure)" : ""}`)).sort();
    expect(inv).toEqual([
      "app/commands/create_user.rb#L21 CommandBus.dispatch → CreateUserHandler.handle",
      "app/controllers/users_controller.rb#L11 UsersController.create → UserService.register",
      "app/controllers/users_controller.rb#L6 UsersController.show → UserService.find",
      "app/jobs/send_welcome_job.rb#L7 SendWelcomeJob.perform → EmailNotifier.notify",
      "app/services/user_service.rb#L13 UserService.find → UserRepository.find",
      "app/services/user_service.rb#L13 UserService.find → UserService.default_user (si failure)",
      "app/services/user_service.rb#L14 UserService.find → Auditable.audit",
      "app/services/user_service.rb#L20 UserService.register → UserRepository.find_by_email",
      "app/services/user_service.rb#L22 UserService.register → UserRepository.save (si failure)",
      "app/services/user_service.rb#L24 UserService.register → CommandBus.dispatch",
      "app/services/user_service.rb#L32 UserService.notify_all → UserService.log_failure (si failure)",
    ]);
  });

  it("gap: untyped receiver with candidates from two classes", () => {
    const h = x.files.filter((a) => a.unresolved?.length).flatMap((a) => a.unresolved!.map((s) => [a.path, s.line, s.call, s.candidates]));
    expect(h).toEqual([["app/services/user_service.rb", 30, "notifier.notify", ["EmailNotifier.notify", "SmsNotifier.notify"]]]);
  });
});
