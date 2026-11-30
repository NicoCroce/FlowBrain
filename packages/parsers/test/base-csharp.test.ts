import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { leerRepo } from "../src/repo.js";
import { baseParser, type BaseArchivo } from "../src/base/index.js";
import type { Extraccion } from "../src/tipos.js";

/** Fixture ASP.NET Core en `fixtures/lenguajes/csharp`: controller, servicio, repositorio con EF, bus de comandos y worker. */
const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FX = join(RAIZ, "fixtures/lenguajes/csharp");

let x: Extraccion;
let base: BaseArchivo[];
beforeAll(async () => {
  x = await baseParser.extract(leerRepo(FX));
  base = x.base as BaseArchivo[];
});
const archivo = (ruta: string) => base.find((b) => b.ruta === ruta)!;
const simbolo = (ruta: string, nombre: string) => archivo(ruta).simbolos.find((s) => s.nombre === nombre)!;
const sinTexto = <T extends { texto: string }>(vs: T[]) => vs.map(({ texto: _t, ...r }) => r);

describe("base C#", () => {
  it("símbolos: clases, records e interfaces con líneas (atributos incluidos); métodos Clase.Metodo; sin constructores", () => {
    const s = x.archivos.flatMap((a) => a.simbolos.map((s) => `${a.ruta}#L${s.linea}-${s.fin} ${s.tipo} ${s.nombre}`));
    expect(s).toEqual(
      expect.arrayContaining([
        "Api/UsersController.cs#L7-30 clase UsersController",
        "Api/UsersController.cs#L18-22 metodo UsersController.Get",
        "Api/UsersController.cs#L24-29 metodo UsersController.Create",
        "Api/UsersController.cs#L32-32 clase CreateUserRequest",
        "Application/Commands.cs#L13-19 clase CommandBus",
        "Domain/Notifier.cs#L3-6 interfaz INotifier",
        "Domain/Notifier.cs#L5-5 metodo INotifier.Notify",
        "Infrastructure/UserRepository.cs#L22-22 metodo UserRepository.FindById",
        "Workers/EmailWorker.cs#L21-34 clase EmailWorker",
      ]),
    );
    expect(s.some((l) => / User\.User$| UsersController\.UsersController$/.test(l))).toBe(false);
  });

  it("namespace (file-scoped y de bloque), using con todo y con alias", () => {
    expect(archivo("Api/UsersController.cs").modulo).toBe("Sample.Api");
    expect(archivo("Application/UserService.cs").modulo).toBe("Sample.Application");
    const imps = archivo("Workers/EmailWorker.cs").imports;
    expect(imps.find((i) => i.modulo === "Sample.Domain")).toMatchObject({ todo: true });
    expect(imps.find((i) => i.alias === "Clock")).toMatchObject({ modulo: "System.DateTime" });
  });

  it("atributos de clase y de método con argumentos", () => {
    const c = simbolo("Api/UsersController.cs", "UsersController");
    expect(c.anotaciones.map((a) => [a.nombre, a.linea, sinTexto(a.args)])).toEqual([
      ["ApiController", 7, []],
      ["Route", 8, [{ literal: "users" }]],
    ]);
    expect(simbolo("Api/UsersController.cs", "UsersController.Get").anotaciones.map((a) => [a.nombre, sinTexto(a.args)])).toEqual([["HttpGet", [{ literal: "{id}" }]]]);
    expect(simbolo("Api/UsersController.cs", "UsersController.Create").anotaciones.map((a) => [a.nombre, sinTexto(a.args)])).toEqual([
      ["HttpPost", []],
      ["Authorize", [{ literal: "Admin", clave: "Roles" }]],
    ]);
    expect(simbolo("Workers/EmailWorker.cs", "EmailWorker").anotaciones.map((a) => [a.nombre, sinTexto(a.args)])).toEqual([["QueueListener", [{ literal: "emails" }]]]);
  });

  it("bases, campos (fields, propiedades, primary constructors) y parámetros con tipo", () => {
    expect(simbolo("Workers/EmailWorker.cs", "EmailWorker").bases).toEqual(["BackgroundService"]);
    expect(simbolo("Infrastructure/UserRepository.cs", "UserRepository").bases).toEqual(["IUserRepository"]);
    expect(simbolo("Application/UserService.cs", "UserService").campos!.map((c) => `${c.nombre}:${c.tipo}`)).toEqual(["_repo:IUserRepository", "_notifier:INotifier", "_bus:CommandBus", "_factory:NotifierFactory"]);
    expect(simbolo("Application/Commands.cs", "CommandBus").campos!.map((c) => `${c.nombre}:${c.tipo}`)).toEqual(["handler:CreateUserHandler"]);
    expect(simbolo("Infrastructure/AppDbContext.cs", "AppDbContext").campos!.map((c) => `${c.nombre}:${c.tipo}`)).toEqual(["Users:DbSet"]);
    expect(simbolo("Api/UsersController.cs", "UsersController.Create").params).toEqual([{ nombre: "request", tipo: "CreateUserRequest" }]);
  });

  it("llamadas: receptor, argumentos (literal, verbatim, nuevo, nombre), siFalla, fin y asignadoA; locales", () => {
    const ll = archivo("Application/UserService.cs").llamadas;
    const save = ll.find((l) => l.nombre === "Save")!;
    expect(save).toMatchObject({ desde: "UserService.Create", receptor: "this._repo", siFalla: true, asignadoA: "user", linea: 37, fin: 37 });
    expect(sinTexto(save.args)).toEqual([{ nuevo: "User" }]);
    expect(ll.find((l) => l.nombre === "FindById")).toMatchObject({ desde: "UserService.Get", receptor: "_repo" });
    expect(ll.find((l) => l.nombre === "FindByEmail")!.siFalla).toBeUndefined();
    expect(ll.find((l) => l.nombre === "Create")).toMatchObject({ receptor: "_factory", asignadoA: "notifier" });
    expect(archivo("Infrastructure/UserRepository.cs").llamadas.find((l) => l.nombre === "FirstOrDefault")).toMatchObject({ receptor: "_db.Users" });
    const w = archivo("Workers/EmailWorker.cs");
    expect(sinTexto(w.llamadas.find((l) => l.nombre === "WriteLine")!.args)).toEqual([{ literal: 'worker "emails" started' }]);
    expect(w.llamadas.some((l) => l.nombre === "SmsNotifier" || l.nombre === "User")).toBe(false);
    expect(w.locales).toEqual([{ desde: "EmailWorker.ExecuteAsync", nombre: "sms", tipo: "SmsNotifier", linea: 29 }]);
  });

  it("invocaciones resueltas por campos, parámetros, primary constructors, locales y clases", () => {
    const inv = x.archivos.flatMap((a) => (a.invoca ?? []).map((i) => `${a.ruta}#L${i.linea} ${i.desde} → ${i.simbolo}${i.siFalla ? " (si falla)" : ""}`)).sort();
    expect(inv).toEqual([
      "Api/UsersController.cs#L21 UsersController.Get → UserService.Get",
      "Api/UsersController.cs#L28 UsersController.Create → UserService.Create",
      "Application/Commands.cs#L17 CommandBus.Dispatch → CreateUserHandler.Handle",
      "Application/UserService.cs#L25 UserService.Get → ExecuteUseCase.Run",
      "Application/UserService.cs#L25 UserService.Get → UserRepository.FindById",
      "Application/UserService.cs#L33 UserService.Create → UserRepository.FindByEmail",
      "Application/UserService.cs#L37 UserService.Create → UserRepository.Save (si falla)",
      "Application/UserService.cs#L40 UserService.Create → CommandBus.Dispatch",
      "Application/UserService.cs#L41 UserService.Create → NotifierFactory.Create",
      "Workers/EmailWorker.cs#L30 EmailWorker.ExecuteAsync → SmsNotifier.Notify",
      "Workers/EmailWorker.cs#L31 EmailWorker.ExecuteAsync → EmailNotifier.Notify",
    ]);
  });

  it("huecos: interfaz con dos implementaciones y receptor sin tipo declarado", () => {
    const h = x.archivos.find((a) => a.ruta === "Application/UserService.cs")!.sinResolver!;
    expect(h.map((s) => [s.linea, s.llamada, s.candidatos])).toEqual([
      [39, "_notifier.Notify", ["EmailNotifier.Notify", "SmsNotifier.Notify"]],
      [42, "notifier.Notify", ["EmailNotifier.Notify", "INotifier.Notify", "SmsNotifier.Notify"]],
    ]);
    expect(x.archivos.filter((a) => a.sinResolver?.length).map((a) => a.ruta)).toEqual(["Application/UserService.cs"]);
  });
});
