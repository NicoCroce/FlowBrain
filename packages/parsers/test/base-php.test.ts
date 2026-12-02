import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { readBasePhp } from "../src/base/php.js";
import type { FileBase } from "../src/base/types.js";

const root = fileURLToPath(new URL("../../../fixtures/languages/php/", import.meta.url));
let base: FileBase[] = [];
const file = (r: string) => base.find((b) => b.path === r)!;
const symbol = (r: string, n: string) => file(r).symbols.find((s) => s.name === n)!;
const rawCall = (r: string, name: string, receiver?: string | null) =>
  file(r).calls.find((l) => l.name === name && (receiver === undefined || l.receiver === receiver))!;

const CTRL = "app/Http/Controllers/UserController.php";
const SERV = "app/Services/UserService.php";
const SYM = "src/Controller/OrderController.php";
const PATHS = "routes/api.php";

beforeAll(async () => {
  // Repo files are git paths (always `/`); readdir gives `\` on Windows.
  const files = readdirSync(root, { recursive: true })
    .map((a) => String(a).replace(/\\/g, "/"))
    .filter((a) => a.endsWith(".php"))
    .sort();
  base = await readBasePhp({ root, files, packages: [""] });
});

describe("PHP syntactic base", () => {
  it("reads each file without errors, with its namespace", () => {
    expect(base.map((b) => b.path).sort()).toEqual([CTRL, SERV, PATHS, SYM].sort());
    for (const b of base) {
      expect(b.language).toBe("php");
      expect(b.errors).toEqual([]);
    }
    expect(file(CTRL).module).toBe("App\\Http\\Controllers");
    expect(file(PATHS).module).toBeUndefined();
  });

  it("symbols with php-parser's names: classes, interfaces, traits, methods and loose functions", () => {
    const types = Object.fromEntries(base.flatMap((b) => b.symbols.map((s) => [s.name, s.type])));
    expect(types).toMatchObject({
      UserController: "class",
      "UserController.show": "method",
      "UserController.store": "method",
      helper_format: "function",
      UserServiceContract: "interface",
      LogsActivity: "class",
      "LogsActivity.log": "method",
      UserService: "class",
      "UserService.find": "method",
    });
    const show = symbol(CTRL, "UserController.show");
    expect([show.line, show.end, show.class]).toEqual([15, 19, "UserController"]);
    expect(show.params).toEqual([{ name: "id", type: "int" }]);
    expect(symbol(CTRL, "helper_format").class).toBeUndefined();
  });

  it("bases: extends and implements, short name", () => {
    expect(symbol(SYM, "OrderController").bases).toEqual(["AbstractController", "LoggerAware", "Countable"]);
    expect(symbol(SERV, "UserService").bases).toEqual(["UserServiceContract"]);
    expect(symbol(CTRL, "UserController").bases).toEqual(["Controller"]);
  });

  it("PHP 8 attributes with literal and named arguments; the line includes the attribute", () => {
    const cls = symbol(SYM, "OrderController");
    expect(cls.line).toBe(7);
    expect(cls.annotations).toEqual([{ name: "Route", line: 7, args: [{ text: "'/orders'", literal: "/orders" }] }]);
    const show = symbol(SYM, "OrderController.show");
    expect(show.line).toBe(10);
    const [path] = show.annotations;
    expect(path!.name).toBe("Route");
    expect(path!.args[0]).toEqual({ text: "'/{id}'", literal: "/{id}" });
    expect(path!.args[1]).toMatchObject({ key: "name", literal: "order_show" });
    expect(path!.args[2]).toMatchObject({ key: "methods", text: "['GET']" });
  });

  it("docblock annotations: name, first string literal and keys; the docblock is not part of the line", () => {
    const index = symbol(SYM, "OrderController.index");
    expect(index.line).toBe(23);
    expect(index.annotations.map((a) => a.name)).toEqual(["Route", "IsGranted"]);
    const [path, permission] = index.annotations;
    expect(path!.line).toBe(20);
    expect(path!.args[0]).toEqual({ text: '"/"', literal: "/" });
    expect(path!.args[1]).toMatchObject({ key: "methods", text: '{"GET"}' });
    expect(permission!.args).toEqual([{ text: '"ROLE_USER"', literal: "ROLE_USER" }]);
  });

  it("fields: typed properties, promoted parameters and constructor assignments", () => {
    const fields = (r: string, c: string) => Object.fromEntries((symbol(r, c).fields ?? []).map((x) => [x.name, x.type]));
    expect(fields(CTRL, "UserController")).toEqual({ users: "UserService", notifier: "Notifier" });
    expect(fields(SERV, "UserService")).toEqual({ repo: "Repo", cache: "Cache", client: "HttpClient" });
  });

  it("imports: simple, aliased and grouped", () => {
    const imps = file(CTRL).imports.map((i) => [i.module, i.alias]);
    expect(imps).toEqual([
      ["App\\Services\\UserService", "UserService"],
      ["App\\Services\\AuditLog", "AuditLog"],
      ["App\\Services\\Mailer", "Notifier"],
      ["Illuminate\\Http\\Request", "Request"],
    ]);
    expect(file(SERV).imports.find((i) => i.alias === "Repo")?.module).toBe("App\\Repositories\\UserRepositoryInterface");
  });

  it("calls with the normalized receiver", () => {
    expect(rawCall(SERV, "save")).toMatchObject({ from: "UserService.create", receiver: "this.repo", text: "$this->repo->save($payload, User::class)" });
    expect(rawCall(SERV, "save").args[0]).toEqual({ text: "$payload", name: "payload" });
    expect(rawCall(SERV, "write").receiver).toBe("self");
    expect(rawCall(SERV, "touch").receiver).toBe("self"); // static::
    expect(rawCall(CTRL, "record").receiver).toBe("AuditLog");
    expect(rawCall(CTRL, "all").receiver).toBe("request");
    expect(rawCall(CTRL, "strtoupper")).toMatchObject({ receiver: null, from: "helper_format" });
    // `new X()` is not a call.
    expect(file(CTRL).calls.some((l) => l.name === "WelcomeMail")).toBe(false);
  });

  it("arguments: new, fields of an associative array and X::class as a name", () => {
    const send = rawCall(CTRL, "send", "this.notifier");
    expect(send.args[0]).toEqual({ text: "new WelcomeMail($user)", new: "WelcomeMail" });
    expect(send.args[1]!.fields).toEqual({ channel: { text: "'email'", literal: "email" } });
    const trim = rawCall(SERV, "trim");
    expect(trim.assignedTo).toBe("name");
  });

  it("assignedTo: variable, clave de array", () => {
    expect(rawCall(CTRL, "find", "this.users").assignedTo).toBe("user");
    expect(rawCall(SERV, "findById").assignedTo).toBe("found");
    expect(rawCall(SYM, "ttl_for").assignedTo).toBe("ttl");
    expect(rawCall(SERV, "save").assignedTo).toBeUndefined();
  });

  it("onFailure only in the body of a catch", () => {
    expect(rawCall(CTRL, "record").onFailure).toBe(true);
    expect(rawCall(CTRL, "getMessage").onFailure).toBe(true);
    expect(rawCall(CTRL, "create").onFailure).toBeUndefined();
    expect(rawCall(CTRL, "send").onFailure).toBeUndefined();
  });

  it("locals created with new", () => {
    expect(file(SYM).local).toEqual([{ from: "OrderController.index", name: "cache", type: "OrderCache", line: 25 }]);
    expect(rawCall(SYM, "warm").receiver).toBe("cache");
  });

  it("Laravel routes: file-level calls with a Route receiver, args and end for groups", () => {
    const get = rawCall(PATHS, "get");
    expect(get).toMatchObject({ from: null, receiver: "Route", line: 6 });
    expect(get.args).toEqual([{ text: "'/users/{id}'", literal: "/users/{id}" }, { text: "[UserController::class, 'show']" }]);
    const group = rawCall(PATHS, "group");
    const post = rawCall(PATHS, "post");
    expect(post).toMatchObject({ from: null, receiver: "Route" });
    expect(post.line).toBeGreaterThan(group.line);
    expect(post.line).toBeLessThanOrEqual(group.end!);
    expect(rawCall(PATHS, "prefix").args[0]!.literal).toBe("admin");
  });

  it("X::class in an argument is a name", () => {
    expect(rawCall(SERV, "save").args[1]).toEqual({ text: "User::class", name: "User" });
  });
});
