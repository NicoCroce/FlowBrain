import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { baseParser, loadedGrammars, readRepo, type Extraction } from "../src/index.js";

/** Python syntactic base (dec. 284) over `fixtures/languages/python`, without a profile or extractors. */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
let x: Extraction;
beforeAll(async () => {
  x = await baseParser.extract(readRepo(join(ROOT, "fixtures/languages/python")));
});
const file = (r: string) => x.files.find((a) => a.path === r)!;

describe("base Python", () => {
  it("loads only the grammar of the language the repo has", () => {
    expect(loadedGrammars()).toEqual(["python"]);
  });

  it("symbols with range: classes, methods, functions; an interface (Protocol)", () => {
    expect(file("app/domain/notifier.py").symbols.map((s) => `${s.name}:${s.type}@${s.line}-${s.end}`)).toEqual([
      "Notifier:interface@4-5",
      "Notifier.notify:method@5-5",
      "EmailNotifier:class@8-10",
      "EmailNotifier.notify:method@9-10",
      "SmsNotifier:class@13-15",
      "SmsNotifier.notify:method@14-15",
      "LocalCache:class@18-20",
      "LocalCache.invalidate:method@19-20",
    ]);
  });

  it("calls resolved by imports and by what the code declares; the except is an error path", () => {
    expect((file("app/application/user_service.py").invokes ?? []).map((i) => `L${i.line} ${i.from} → ${i.file}#${i.symbol}${i.onFailure ? " (si failure)" : ""}`)).toEqual([
      "L18 UserService.build → app/application/user_service.py#UserService.__init__",
      "L21 UserService.get → app/infrastructure/user_repository.py#UserRepository.find",
      "L21 UserService.get → app/infrastructure/adapters/execute_use_case.py#execute_use_case",
      "L25 UserService.create → app/infrastructure/user_repository.py#UserRepository.find_by_email",
      "L27 UserService.create → app/infrastructure/user_repository.py#UserRepository.save (si failure)",
      "L29 UserService.create → app/application/bus.py#Bus.dispatch",
      "L29 UserService.create → app/application/commands.py#CreateUserCommand.__init__",
    ]);
    // A FastAPI parameter with `Depends` and a type: the type says where it goes.
    expect((file("app/api/users.py").invokes ?? []).map((i) => `${i.from} → ${i.symbol}`)).toEqual(["get_service → UserService.build", "get_user → UserService.get", "create_user → UserService.create"]);
  });

  it("what is not resolved stays as a gap with candidates, never as a relation; a library is not a gap", () => {
    expect(file("app/application/user_service.py").unresolved).toEqual([
      { from: "UserService.create", line: 28, call: "self.notifier.notify", candidates: ["EmailNotifier.notify", "SmsNotifier.notify"], reason: "Notifier has 2 implementations of notify: the code does not say which one" },
      { from: "UserService.create", line: 30, call: "cache.invalidate", candidates: ["LocalCache.invalidate"], reason: "the receiver cache has no declared type" },
    ]);
    // `session.query(User).get(...)`: the result of another call is not compared by name (it would be a false gap).
    expect(file("app/infrastructure/user_repository.py").unresolved).toBeUndefined();
  });

  it("the base stores annotations with arguments, typed fields and what a call is assigned to", () => {
    const b = x.base!.find((y) => y.path === "app/api/users.py")!;
    expect(b.symbols.find((s) => s.name === "create_user")!.annotations).toEqual([{ name: "router.post", line: 17, args: [{ text: '""', literal: "" }, { text: "[Depends(require_admin)]", key: "dependencies" }] }]);
    expect(b.calls.find((l) => l.name === "APIRouter")).toMatchObject({ assignedTo: "router", args: [{ key: "prefix", literal: "/users" }] });
    const svc = x.base!.find((y) => y.path === "app/application/user_service.py")!;
    expect(svc.symbols[0]!.fields).toEqual([
      { name: "repo", type: "UserRepository", line: 9 },
      { name: "notifier", type: "Notifier", line: 13 },
      { name: "bus", type: "Bus", line: 14 },
    ]);
  });
});
