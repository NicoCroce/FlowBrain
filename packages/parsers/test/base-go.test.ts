import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { leerRepo, type Extraccion } from "../src/index.js";
import { baseParser, type BaseArchivo } from "../src/base/index.js";

/** Base sintáctica de Go sobre `fixtures/lenguajes/go`: el escenario «usuarios» (chi, servicio, repo, bus, worker). */
const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FX = join(RAIZ, "fixtures/lenguajes/go");

let x: Extraccion;
const base = (ruta: string): BaseArchivo => x.base!.find((b) => b.ruta === ruta)!;
const archivo = (ruta: string) => x.archivos.find((a) => a.ruta === ruta)!;
const invocaciones = () => x.archivos.flatMap((a) => (a.invoca ?? []).map((i) => `${a.ruta}#L${i.linea} ${i.desde} → ${i.archivo}#${i.simbolo}${i.siFalla ? " (si falla)" : ""}`)).sort();
const llamada = (ruta: string, nombre: string, l?: number) => base(ruta).llamadas.find((c) => c.nombre === nombre && (l === undefined || c.linea === l))!;

beforeAll(async () => {
  x = await baseParser.extract(leerRepo(FX));
});

describe("base Go: símbolos", () => {
  it("funciones, métodos con receptor, structs con campos y embebidos, interfaces con sus métodos", () => {
    const s = (ruta: string) => archivo(ruta).simbolos.map((y) => `${y.nombre}:${y.tipo}@${y.linea}-${y.fin}`);
    expect(s("internal/application/user_service.go")).toEqual([
      "UserRepository:interfaz@10-14",
      "UserRepository.FindByID:metodo@11-11",
      "UserRepository.FindByEmail:metodo@12-12",
      "UserRepository.Save:metodo@13-13",
      "UserService:clase@18-22",
      "NewUserService:funcion@24-26",
      "UserService.FindUser:metodo@28-32",
      "UserService.RegisterUser:metodo@34-43",
    ]);
    expect(s("internal/domain/notifier.go")).toEqual([
      "Notifier:interfaz@8-10",
      "Notifier.Notify:metodo@9-9",
      "EmailNotifier:clase@12-14",
      "EmailNotifier.Notify:metodo@16-18",
      "Sender:clase@20-22",
      "SmsNotifier:clase@24-27",
      "SmsNotifier.Notify:metodo@29-31",
      "LocalCache:clase@33-36",
      "NewLocalCache:funcion@38-40",
      "LocalCache.Invalidate:metodo@42-46",
    ]);
    expect(s("cmd/api/main.go")).toEqual(["main:funcion@14-28"]);

    const svc = base("internal/application/user_service.go");
    expect(svc.modulo).toBe("application");
    const us = svc.simbolos.find((y) => y.nombre === "UserService")!;
    expect(us.campos!.map((c) => `${c.nombre}:${c.tipo}@${c.linea}`)).toEqual(["repo:UserRepository@19", "notifier:Notifier@20", "bus:Bus@21"]);
    const reg = svc.simbolos.find((y) => y.nombre === "UserService.RegisterUser")!;
    expect(reg).toMatchObject({ tipo: "metodo", clase: "UserService", receptor: "s", params: [{ nombre: "ctx", tipo: "context.Context" }, { nombre: "email", tipo: "string" }] });
    expect(svc.simbolos.find((y) => y.nombre === "UserRepository.Save")).toMatchObject({ clase: "UserRepository", tipo: "metodo" });

    const sms = base("internal/domain/notifier.go").simbolos.find((y) => y.nombre === "SmsNotifier")!;
    expect(sms.bases).toEqual(["Sender"]);
    expect(sms.campos!.map((c) => c.nombre)).toEqual(["Sender", "retries"]);
    // `ID, Email string`: dos campos de una declaración.
    expect(base("internal/domain/models.go").simbolos[0]!.campos!.map((c) => c.nombre)).toEqual(["ID", "Email"]);
    expect(x.base!.flatMap((b) => b.simbolos.flatMap((y) => y.anotaciones))).toEqual([]);
  });

  it("imports: con alias, en bloque y con sufijo de versión", () => {
    expect(base("cmd/api/main.go").imports.map((i) => `${i.modulo} as ${i.alias}@${i.linea}`)).toEqual([
      "net/http as http@4",
      "github.com/go-chi/chi/v5 as chi@6",
      "example.com/usuarios/internal/api as api@8",
      "example.com/usuarios/internal/application as app@9",
      "example.com/usuarios/internal/domain as domain@10",
      "example.com/usuarios/internal/infrastructure as infrastructure@11",
    ]);
    expect(base("cmd/api/middleware.go").imports.map((i) => i.alias)).toEqual(["http"]);
  });

  it("locales: literal compuesto, tipo escrito y parámetros de un closure", () => {
    expect(base("cmd/api/main.go").locales.map((l) => `${l.desde} ${l.nombre}:${l.tipo}@${l.linea}`)).toEqual([
      "main repo:PgUserRepository@15",
      "main notifier:Notifier@16",
      "main h:UserHandler@18",
      "main r:Router@20",
      "main r:Router@22",
    ]);
    expect(base("internal/infrastructure/pg_user_repository.go").locales.map((l) => `${l.nombre}:${l.tipo}@${l.linea}`)).toEqual(["user:User@15", "user:User@25"]);
  });
});

describe("base Go: llamadas", () => {
  it("argumentos literales (rutas, cola, SQL interpretado y raw), nombres y literales compuestos", () => {
    const m = "cmd/api/main.go";
    expect(llamada(m, "Route").args[0]).toMatchObject({ literal: "/users" });
    expect(llamada(m, "Get").args.map((a) => a.literal ?? a.nombre)).toEqual(["/{id}", "h.GetUser"]);
    expect(llamada(m, "Post").args.map((a) => a.literal ?? a.nombre)).toEqual(["/", "h.CreateUser"]);
    expect(llamada(m, "Use").args).toMatchObject([{ nombre: "RequireAdmin" }]);
    expect(llamada(m, "NewUserService")).toMatchObject({ receptor: "app", asignadoA: "svc", args: [{ nombre: "repo" }, { nombre: "notifier" }, { nuevo: "Bus" }] });
    expect(llamada("internal/workers/emails.go", "Subscribe")).toMatchObject({ receptor: "consumer", args: [{ literal: "emails" }, { nombre: "w.SendWelcome" }] });
    const repo = "internal/infrastructure/pg_user_repository.go";
    expect(llamada(repo, "Query")).toMatchObject({ receptor: "r.db", asignadoA: "rows", args: [{ literal: "SELECT id, email FROM users WHERE email = $1" }, { nombre: "email" }] });
    expect(llamada(repo, "QueryRowContext").args[1]).toMatchObject({ literal: "SELECT id, email FROM users WHERE id = $1" });
    expect(llamada("internal/application/user_service.go", "Dispatch")).toMatchObject({
      receptor: "s.bus",
      texto: "s.bus.Dispatch(CreateUserCommand{Email: email})",
      args: [{ nuevo: "CreateUserCommand", campos: { Email: { nombre: "email" } } }],
    });
  });

  it("fin: las llamadas dentro de los closures de r.Route y r.Group caen en su rango", () => {
    const m = "cmd/api/main.go";
    expect(llamada(m, "Route")).toMatchObject({ linea: 20, fin: 26 });
    expect(llamada(m, "Group")).toMatchObject({ linea: 22, fin: 25 });
    expect(llamada(m, "Get")).toMatchObject({ linea: 21, fin: 21, desde: "main" });
    expect(llamada(m, "Post")).toMatchObject({ linea: 24, desde: "main" });
  });

  it("asignadoA: variable, primer resultado de varios, clave de un literal compuesto", () => {
    expect(llamada("internal/application/user_service.go", "FindByEmail").asignadoA).toBe("user");
    expect(llamada("internal/application/user_service.go", "Save").asignadoA).toBe("user");
    expect(llamada("internal/application/user_service.go", "NewLocalCache")).toMatchObject({ desde: null, asignadoA: "cache" });
    expect(llamada("internal/workers/emails.go", "string").asignadoA).toBe("Email");
    // `_, err := …`: el resultado se descarta.
    expect(llamada("internal/application/commands.go", "Save").asignadoA).toBeUndefined();
  });

  it("siFalla: el bloque de `if err != nil` y de `if err := f(); err != nil`; ni el inicializador ni el else", () => {
    const sf = (ruta: string) => base(ruta).llamadas.filter((c) => c.siFalla).map((c) => `L${c.linea} ${c.receptor}.${c.nombre}`);
    expect(sf("internal/application/user_service.go")).toEqual(["L37 s.repo.Save"]);
    expect(sf("internal/api/user_handler.go")).toEqual(["L20 h.writeError", "L29 h.writeError", "L33 h.writeError"]);
    expect(sf("internal/workers/emails.go")).toEqual(["L25 w.logFailure"]);
    expect(llamada("internal/api/user_handler.go", "WriteHeader").siFalla).toBeUndefined();
    expect(llamada("internal/workers/emails.go", "Notify").siFalla).toBeUndefined();
  });
});

describe("base Go: resolución", () => {
  /** Despacho por un campo de tipo interfaz: hasta que el resolutor sepa implementaciones estructurales, va al método de la interfaz. */
  const PORINTERFAZ = /#(UserRepository|Notifier)\.\w+/;

  it("invocaciones: paquete importado, campo del receptor, método propio, función del paquete, camino de error", () => {
    expect(invocaciones().filter((i) => !PORINTERFAZ.test(i))).toEqual([
      "cmd/api/main.go#L17 main → internal/application/user_service.go#NewUserService",
      "internal/api/user_handler.go#L18 UserHandler.GetUser → internal/application/user_service.go#UserService.FindUser",
      "internal/api/user_handler.go#L20 UserHandler.GetUser → internal/api/user_handler.go#UserHandler.writeError (si falla)",
      "internal/api/user_handler.go#L27 UserHandler.CreateUser → internal/application/user_service.go#UserService.RegisterUser",
      "internal/api/user_handler.go#L29 UserHandler.CreateUser → internal/api/user_handler.go#UserHandler.writeError (si falla)",
      "internal/api/user_handler.go#L33 UserHandler.CreateUser → internal/api/user_handler.go#UserHandler.writeError (si falla)",
      "internal/application/commands.go#L14 CreateUserHandler.Handle → internal/infrastructure/pg_user_repository.go#PgUserRepository.Save",
      "internal/application/user_service.go#L29 UserService.FindUser → internal/infrastructure/adapters/execute_use_case.go#ExecuteUseCase",
      "internal/application/user_service.go#L30 UserService.FindUser → internal/infrastructure/pg_user_repository.go#PgUserRepository.FindByID",
      "internal/application/user_service.go#L35 UserService.RegisterUser → internal/infrastructure/pg_user_repository.go#PgUserRepository.FindByEmail",
      "internal/application/user_service.go#L37 UserService.RegisterUser → internal/infrastructure/pg_user_repository.go#PgUserRepository.Save (si falla)",
      "internal/application/user_service.go#L40 UserService.RegisterUser → internal/application/bus.go#Bus.Dispatch",
      "internal/workers/emails.go#L19 WelcomeWorker.Register → internal/workers/emails.go#Consumer.Subscribe",
      "internal/workers/emails.go#L25 WelcomeWorker.SendWelcome → internal/workers/emails.go#WelcomeWorker.logFailure (si falla)",
    ]);
  });

  it("huecos: receptor sin tipo declarado que se llama como un método del repo", () => {
    expect(archivo("internal/application/user_service.go").sinResolver).toContainEqual(
      { desde: "UserService.RegisterUser", linea: 41, llamada: "cache.Invalidate", candidatos: ["LocalCache.Invalidate"], motivo: "the receiver cache has no declared type" },
    );
    // Las llamadas a librerías (chi, net/http, database/sql) no son huecos: solo quedan el receptor sin tipo y la interfaz con dos implementaciones.
    expect(x.archivos.flatMap((a) => (a.sinResolver ?? []).map((s) => s.llamada)).sort()).toEqual(["cache.Invalidate", ...x.archivos.flatMap((a) => (a.sinResolver ?? []).filter((s) => s.llamada.endsWith("notifier.Notify")).map((s) => s.llamada))].sort());
  });

  it("despacho estructural: una struct con todos los métodos de la interfaz la implementa", () => {
    const porInterfaz = invocaciones().filter((i) => /PgUserRepository|CreateUserHandler/.test(i));
    expect(porInterfaz.some((i) => i.includes("#PgUserRepository.Save"))).toBe(true);
    expect(invocaciones().filter((i) => /#(UserRepository|Notifier)\./.test(i))).toEqual([]);
    const notif = x.archivos.flatMap((a) => a.sinResolver ?? []).filter((s) => s.llamada.endsWith("notifier.Notify"));
    expect(notif.length).toBeGreaterThan(0);
    for (const s of notif) expect(s.candidatos).toEqual(["EmailNotifier.Notify", "SmsNotifier.Notify"]);
  });
});
