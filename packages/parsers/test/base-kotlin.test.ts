import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { leerRepo, type Extraccion } from "../src/index.js";
import { baseParser, type BaseArchivo } from "../src/base/index.js";
import { parserDe } from "../src/base/gramaticas.js";
import { leerKotlin } from "../src/base/kotlin.js";

/** Base sintáctica de Kotlin sobre `fixtures/lenguajes/kotlin`: el escenario «usuarios» (Spring con Kotlin). */
const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FX = join(RAIZ, "fixtures/lenguajes/kotlin");
const P = "src/main/kotlin/com/example/users/";

let x: Extraccion;
const base = (ruta: string): BaseArchivo => x.base!.find((b) => b.ruta === P + ruta)!;
const archivo = (ruta: string) => x.archivos.find((a) => a.ruta === P + ruta)!;
const sinP = (s: string) => s.split(P).join("");
const invocaciones = () => x.archivos.flatMap((a) => (a.invoca ?? []).map((i) => sinP(`${a.ruta}#L${i.linea} ${i.desde} → ${i.archivo}#${i.simbolo}${i.siFalla ? " (si falla)" : ""}`))).sort();
const llamada = (ruta: string, nombre: string, l?: number) => base(ruta).llamadas.find((c) => c.nombre === nombre && (l === undefined || c.linea === l))!;
const simbolo = (ruta: string, nombre: string) => base(ruta).simbolos.find((s) => s.nombre === nombre)!;
const leer = async (src: string) => leerKotlin((await parserDe("kotlin")).parse(src)!.rootNode, "x.kt");

beforeAll(async () => {
  x = await baseParser.extract(leerRepo(FX));
});

describe("base Kotlin: símbolos", () => {
  it("clases, interfaces, object, data class y métodos con líneas (anotaciones incluidas)", () => {
    const s = (ruta: string) => archivo(ruta).simbolos.map((y) => `${y.nombre}:${y.tipo}@${y.linea}-${y.fin}`);
    expect(s("api/UserController.kt")).toEqual(["UserController:clase@8-23", "UserController.get:metodo@12-13", "UserController.create:metodo@15-19", "UserController.legacy:metodo@21-22"]);
    expect(s("api/UserMapper.kt")).toEqual(["UserMapper:clase@5-7", "UserMapper.empty:metodo@6-6"]);
    expect(s("domain/UserRepository.kt")).toEqual(["UserRepository:interfaz@3-9", "UserRepository.findById:metodo@4-4", "UserRepository.findByEmail:metodo@6-6", "UserRepository.save:metodo@8-8"]);
    expect(s("application/Commands.kt")).toEqual(["CreateUserCommand:clase@3-3", "CreateUserHandler:clase@5-9", "CreateUserHandler.handle:metodo@6-8"]);
    expect(s("application/UserService.kt")).toEqual(["UserService:clase@10-34", "UserService.get:metodo@19-19", "UserService.create:metodo@21-33"]);
  });

  it("paquete, imports, bases, campos (val/var del constructor y propiedades) y parámetros", () => {
    const svc = base("application/UserService.kt");
    expect(svc.modulo).toBe("com.example.users.application");
    expect(svc.imports[0]).toEqual({ modulo: "com.example.users.domain.Notifier", nombres: [], linea: 3 });
    expect(base("api/UserController.kt").imports[3]).toEqual({ modulo: "org.springframework.web.bind.annotation", nombres: [], todo: true, linea: 6 });
    expect(simbolo("application/UserService.kt", "UserService").campos!.map((c) => `${c.nombre}:${c.tipo}@${c.linea}`)).toEqual([
      "repository:UserRepository@12",
      "notifier:Notifier@13",
      "commandBus:CommandBus@14",
      "factory:NotifierFactory@16",
      "useCase:ExecuteUseCase@17",
    ]);
    expect(simbolo("infrastructure/JdbcUserRepository.kt", "JdbcUserRepository").bases).toEqual(["UserRepository"]);
    expect(simbolo("infrastructure/Notifiers.kt", "SmsNotifier").bases).toEqual(["Notifier"]);
    expect(simbolo("api/UserController.kt", "UserController.get").params).toEqual([{ nombre: "id", tipo: "Long" }]);
  });

  it("anotaciones con argumentos: literal, con clave y arreglos de un elemento", () => {
    const an = (ruta: string, s: string) => simbolo(ruta, s).anotaciones.map((a) => ({ nombre: a.nombre, linea: a.linea, args: a.args.map(({ texto: _, ...r }) => r) }));
    expect(an("api/UserController.kt", "UserController")).toEqual([
      { nombre: "RestController", linea: 8, args: [] },
      { nombre: "RequestMapping", linea: 9, args: [{ literal: "/users" }] },
    ]);
    expect(an("api/UserController.kt", "UserController.get")).toEqual([{ nombre: "GetMapping", linea: 12, args: [{ literal: "/{id}" }] }]);
    expect(an("api/UserController.kt", "UserController.create")[1]).toEqual({ nombre: "PreAuthorize", linea: 16, args: [{ literal: "hasRole('ADMIN')" }] });
    expect(an("api/UserController.kt", "UserController.legacy")[0]!.args).toEqual([
      { literal: "/legacy", clave: "value" },
      { nombre: "RequestMethod.GET", clave: "method" },
    ]);
    expect(an("workers/WelcomeEmailWorker.kt", "WelcomeEmailWorker.onMessage")).toEqual([{ nombre: "RabbitListener", linea: 10, args: [{ literal: "emails", clave: "queues" }] }]);
  });
});

describe("base Kotlin: llamadas", () => {
  it("receptor, argumentos (con nombre, nuevo, literal), asignadoA, fin y locales; X(...) no es una llamada", () => {
    expect(llamada("api/UserController.kt", "create").args).toEqual([{ texto: "email", nombre: "email", clave: "email" }]);
    expect(llamada("application/UserService.kt", "dispatch").args).toEqual([{ texto: "CreateUserCommand(email)", nuevo: "CreateUserCommand" }]);
    expect(llamada("application/UserService.kt", "create")).toMatchObject({ receptor: "factory", asignadoA: "other", linea: 29, fin: 29 });
    expect(llamada("infrastructure/JdbcUserRepository.kt", "query").args[0]).toEqual({ texto: '"SELECT id, email FROM users WHERE id = ?"', literal: "SELECT id, email FROM users WHERE id = ?" });
    expect(llamada("infrastructure/JdbcUserRepository.kt", "setParameter")).toMatchObject({ linea: 20, fin: 21 });
    expect(base("application/UserService.kt").llamadas.some((c) => /^[A-Z]/.test(c.nombre))).toBe(false);
    expect(base("workers/WelcomeEmailWorker.kt").locales).toEqual([{ desde: "WelcomeEmailWorker.onMessage", nombre: "notifier", tipo: "EmailNotifier", linea: 12 }]);
    // Lo de una lambda es de la función que la contiene.
    expect(llamada("application/UserService.kt", "findById", 19)).toMatchObject({ desde: "UserService.get", receptor: "repository" });
  });

  it("siFalla: el catch y la lambda de onFailure; el try y runCatching son del flujo", () => {
    const svc = base("application/UserService.kt");
    const err = svc.llamadas.filter((c) => c.siFalla).map((c) => `${c.linea} ${c.receptor}.${c.nombre}`);
    expect(err).toEqual(["25 this.repository.save", "31 repository.save"]);
  });

  it("strings con interpolación no son literales; this.x = f() da asignadoA; getOrElse de runCatching es camino de error", async () => {
    const b = await leer(["class A {", "    fun f(id: Long) {", '        svc.get("a$id", "b${id}", "c")', "        this.x = make()", "        val r = runCatching { svc.x() }.getOrElse { repo.y() }", "    }", "}"].join("\n"));
    expect(b.llamadas.find((c) => c.nombre === "get")!.args.map((a) => a.literal)).toEqual([undefined, undefined, "c"]);
    expect(b.llamadas.find((c) => c.nombre === "make")).toMatchObject({ asignadoA: "x", receptor: null });
    expect(b.llamadas.find((c) => c.nombre === "getOrElse")).toMatchObject({ asignadoA: "r" });
    expect(b.llamadas.filter((c) => c.siFalla).map((c) => c.nombre)).toEqual(["y"]);
  });
});

describe("base Kotlin: resolución", () => {
  it("invocaciones: campo con interfaz de una sola implementación → la implementación; object; bus; worker", () => {
    expect(invocaciones()).toEqual([
      "api/UserController.kt#L13 UserController.get → application/UserService.kt#UserService.get",
      "api/UserController.kt#L18 UserController.create → application/UserService.kt#UserService.create",
      "api/UserController.kt#L22 UserController.legacy → api/UserMapper.kt#UserMapper.empty",
      "application/CommandBus.kt#L6 CommandBus.dispatch → application/Commands.kt#CreateUserHandler.handle",
      "application/UserService.kt#L19 UserService.get → infrastructure/JdbcUserRepository.kt#JdbcUserRepository.findById",
      "application/UserService.kt#L19 UserService.get → infrastructure/adapters/ExecuteUseCase.kt#ExecuteUseCase.run",
      "application/UserService.kt#L23 UserService.create → infrastructure/JdbcUserRepository.kt#JdbcUserRepository.findByEmail",
      "application/UserService.kt#L25 UserService.create → infrastructure/JdbcUserRepository.kt#JdbcUserRepository.save (si falla)",
      "application/UserService.kt#L28 UserService.create → application/CommandBus.kt#CommandBus.dispatch",
      "application/UserService.kt#L29 UserService.create → domain/Notifier.kt#NotifierFactory.create",
      "application/UserService.kt#L31 UserService.create → infrastructure/JdbcUserRepository.kt#JdbcUserRepository.findById",
      "application/UserService.kt#L31 UserService.create → infrastructure/JdbcUserRepository.kt#JdbcUserRepository.save (si falla)",
      "workers/WelcomeEmailWorker.kt#L13 WelcomeEmailWorker.onMessage → infrastructure/Notifiers.kt#EmailNotifier.notify",
    ]);
  });

  it("huecos: interfaz con dos implementaciones y receptor sin tipo declarado", () => {
    expect(archivo("application/UserService.kt").sinResolver).toEqual([
      { desde: "UserService.create", linea: 27, llamada: "notifier.notify", candidatos: ["EmailNotifier.notify", "SmsNotifier.notify"], motivo: "Notifier has 2 implementations of notify: the code does not say which one" },
      { desde: "UserService.create", linea: 30, llamada: "other.notify", candidatos: ["EmailNotifier.notify", "Notifier.notify", "SmsNotifier.notify"], motivo: "the receiver other has no declared type" },
    ]);
    expect(x.archivos.every((a) => !a.lectura)).toBe(true);
  });

  it("lo que la gramática no lee: un companion object en una sola línea queda como error de sintaxis", async () => {
    const b = await leer("class A { companion object { fun make() = A() } }\n");
    expect(b.errores).toEqual([1]);
  });
});
