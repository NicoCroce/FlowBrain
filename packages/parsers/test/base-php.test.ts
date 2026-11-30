import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { leerBasePhp } from "../src/base/php.js";
import type { BaseArchivo } from "../src/base/tipos.js";

const raiz = fileURLToPath(new URL("../../../fixtures/lenguajes/php/", import.meta.url));
let base: BaseArchivo[] = [];
const archivo = (r: string) => base.find((b) => b.ruta === r)!;
const simbolo = (r: string, n: string) => archivo(r).simbolos.find((s) => s.nombre === n)!;
const llamada = (r: string, nombre: string, receptor?: string | null) =>
  archivo(r).llamadas.find((l) => l.nombre === nombre && (receptor === undefined || l.receptor === receptor))!;

const CTRL = "app/Http/Controllers/UserController.php";
const SERV = "app/Services/UserService.php";
const SYM = "src/Controller/OrderController.php";
const RUTAS = "routes/api.php";

beforeAll(async () => {
  const archivos = readdirSync(raiz, { recursive: true }).map(String).filter((a) => a.endsWith(".php")).sort();
  base = await leerBasePhp({ raiz, archivos, paquetes: [""] });
});

describe("base sintáctica de PHP", () => {
  it("lee cada archivo sin errores, con su namespace", () => {
    expect(base.map((b) => b.ruta).sort()).toEqual([CTRL, SERV, RUTAS, SYM].sort());
    for (const b of base) {
      expect(b.lenguaje).toBe("php");
      expect(b.errores).toEqual([]);
    }
    expect(archivo(CTRL).modulo).toBe("App\\Http\\Controllers");
    expect(archivo(RUTAS).modulo).toBeUndefined();
  });

  it("símbolos con los nombres de php-parser: clases, interfaces, traits, métodos y funciones sueltas", () => {
    const tipos = Object.fromEntries(base.flatMap((b) => b.simbolos.map((s) => [s.nombre, s.tipo])));
    expect(tipos).toMatchObject({
      UserController: "clase",
      "UserController.show": "metodo",
      "UserController.store": "metodo",
      helper_format: "funcion",
      UserServiceContract: "interfaz",
      LogsActivity: "clase",
      "LogsActivity.log": "metodo",
      UserService: "clase",
      "UserService.find": "metodo",
    });
    const show = simbolo(CTRL, "UserController.show");
    expect([show.linea, show.fin, show.clase]).toEqual([15, 19, "UserController"]);
    expect(show.params).toEqual([{ nombre: "id", tipo: "int" }]);
    expect(simbolo(CTRL, "helper_format").clase).toBeUndefined();
  });

  it("bases: extends e implements, nombre corto", () => {
    expect(simbolo(SYM, "OrderController").bases).toEqual(["AbstractController", "LoggerAware", "Countable"]);
    expect(simbolo(SERV, "UserService").bases).toEqual(["UserServiceContract"]);
    expect(simbolo(CTRL, "UserController").bases).toEqual(["Controller"]);
  });

  it("atributos PHP 8 con argumentos literales y con nombre; la línea incluye el atributo", () => {
    const clase = simbolo(SYM, "OrderController");
    expect(clase.linea).toBe(7);
    expect(clase.anotaciones).toEqual([{ nombre: "Route", linea: 7, args: [{ texto: "'/orders'", literal: "/orders" }] }]);
    const show = simbolo(SYM, "OrderController.show");
    expect(show.linea).toBe(10);
    const [ruta] = show.anotaciones;
    expect(ruta!.nombre).toBe("Route");
    expect(ruta!.args[0]).toEqual({ texto: "'/{id}'", literal: "/{id}" });
    expect(ruta!.args[1]).toMatchObject({ clave: "name", literal: "order_show" });
    expect(ruta!.args[2]).toMatchObject({ clave: "methods", texto: "['GET']" });
  });

  it("anotaciones de docblock: nombre, primer string literal y claves; el docblock no entra en la línea", () => {
    const index = simbolo(SYM, "OrderController.index");
    expect(index.linea).toBe(23);
    expect(index.anotaciones.map((a) => a.nombre)).toEqual(["Route", "IsGranted"]);
    const [ruta, permiso] = index.anotaciones;
    expect(ruta!.linea).toBe(20);
    expect(ruta!.args[0]).toEqual({ texto: '"/"', literal: "/" });
    expect(ruta!.args[1]).toMatchObject({ clave: "methods", texto: '{"GET"}' });
    expect(permiso!.args).toEqual([{ texto: '"ROLE_USER"', literal: "ROLE_USER" }]);
  });

  it("campos: propiedades tipadas, parámetros promovidos y asignaciones en el constructor", () => {
    const campos = (r: string, c: string) => Object.fromEntries((simbolo(r, c).campos ?? []).map((x) => [x.nombre, x.tipo]));
    expect(campos(CTRL, "UserController")).toEqual({ users: "UserService", notifier: "Notifier" });
    expect(campos(SERV, "UserService")).toEqual({ repo: "Repo", cache: "Cache", client: "HttpClient" });
  });

  it("imports: simples, con alias y agrupados", () => {
    const imps = archivo(CTRL).imports.map((i) => [i.modulo, i.alias]);
    expect(imps).toEqual([
      ["App\\Services\\UserService", "UserService"],
      ["App\\Services\\AuditLog", "AuditLog"],
      ["App\\Services\\Mailer", "Notifier"],
      ["Illuminate\\Http\\Request", "Request"],
    ]);
    expect(archivo(SERV).imports.find((i) => i.alias === "Repo")?.modulo).toBe("App\\Repositories\\UserRepositoryInterface");
  });

  it("llamadas con el receptor normalizado", () => {
    expect(llamada(SERV, "save")).toMatchObject({ desde: "UserService.create", receptor: "this.repo", texto: "$this->repo->save($payload, User::class)" });
    expect(llamada(SERV, "save").args[0]).toEqual({ texto: "$payload", nombre: "payload" });
    expect(llamada(SERV, "write").receptor).toBe("self");
    expect(llamada(SERV, "touch").receptor).toBe("self"); // static::
    expect(llamada(CTRL, "record").receptor).toBe("AuditLog");
    expect(llamada(CTRL, "all").receptor).toBe("request");
    expect(llamada(CTRL, "strtoupper")).toMatchObject({ receptor: null, desde: "helper_format" });
    // `new X()` no es una llamada.
    expect(archivo(CTRL).llamadas.some((l) => l.nombre === "WelcomeMail")).toBe(false);
  });

  it("argumentos: nuevo, campos de un array asociativo y X::class como nombre", () => {
    const send = llamada(CTRL, "send", "this.notifier");
    expect(send.args[0]).toEqual({ texto: "new WelcomeMail($user)", nuevo: "WelcomeMail" });
    expect(send.args[1]!.campos).toEqual({ channel: { texto: "'email'", literal: "email" } });
    const trim = llamada(SERV, "trim");
    expect(trim.asignadoA).toBe("name");
  });

  it("asignadoA: variable, clave de array", () => {
    expect(llamada(CTRL, "find", "this.users").asignadoA).toBe("user");
    expect(llamada(SERV, "findById").asignadoA).toBe("found");
    expect(llamada(SYM, "ttl_for").asignadoA).toBe("ttl");
    expect(llamada(SERV, "save").asignadoA).toBeUndefined();
  });

  it("siFalla solo en el cuerpo de un catch", () => {
    expect(llamada(CTRL, "record").siFalla).toBe(true);
    expect(llamada(CTRL, "getMessage").siFalla).toBe(true);
    expect(llamada(CTRL, "create").siFalla).toBeUndefined();
    expect(llamada(CTRL, "send").siFalla).toBeUndefined();
  });

  it("locales creadas con new", () => {
    expect(archivo(SYM).locales).toEqual([{ desde: "OrderController.index", nombre: "cache", tipo: "OrderCache", linea: 25 }]);
    expect(llamada(SYM, "warm").receptor).toBe("cache");
  });

  it("rutas de Laravel: llamadas de archivo con receptor Route, args y fin para los grupos", () => {
    const get = llamada(RUTAS, "get");
    expect(get).toMatchObject({ desde: null, receptor: "Route", linea: 6 });
    expect(get.args).toEqual([{ texto: "'/users/{id}'", literal: "/users/{id}" }, { texto: "[UserController::class, 'show']" }]);
    const grupo = llamada(RUTAS, "group");
    const post = llamada(RUTAS, "post");
    expect(post).toMatchObject({ desde: null, receptor: "Route" });
    expect(post.linea).toBeGreaterThan(grupo.linea);
    expect(post.linea).toBeLessThanOrEqual(grupo.fin!);
    expect(llamada(RUTAS, "prefix").args[0]!.literal).toBe("admin");
  });

  it("X::class en un argumento es un nombre", () => {
    expect(llamada(SERV, "save").args[1]).toEqual({ texto: "User::class", nombre: "User" });
  });
});
