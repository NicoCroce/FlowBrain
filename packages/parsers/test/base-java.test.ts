import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { leerRepo, type Extraccion } from "../src/index.js";
import { baseParser, type BaseArchivo } from "../src/base/index.js";

/** Base sintáctica de Java sobre `fixtures/lenguajes/java`: el escenario «usuarios» (Spring Boot: controller, servicio, repo, bus, worker). */
const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FX = join(RAIZ, "fixtures/lenguajes/java");
const P = "src/main/java/com/example/users/";

let x: Extraccion;
const base = (ruta: string): BaseArchivo => x.base!.find((b) => b.ruta === P + ruta)!;
const archivo = (ruta: string) => x.archivos.find((a) => a.ruta === P + ruta)!;
const sinP = (s: string) => s.split(P).join("");
const invocaciones = () => x.archivos.flatMap((a) => (a.invoca ?? []).map((i) => sinP(`${a.ruta}#L${i.linea} ${i.desde} → ${i.archivo}#${i.simbolo}${i.siFalla ? " (si falla)" : ""}`))).sort();
const llamada = (ruta: string, nombre: string, l?: number) => base(ruta).llamadas.find((c) => c.nombre === nombre && (l === undefined || c.linea === l))!;
const simbolo = (ruta: string, nombre: string) => base(ruta).simbolos.find((s) => s.nombre === nombre)!;

beforeAll(async () => {
  x = await baseParser.extract(leerRepo(FX));
});

describe("base Java: símbolos", () => {
  it("clases, interfaces, records y métodos con líneas (anotaciones incluidas); los constructores no son símbolos", () => {
    const s = (ruta: string) => archivo(ruta).simbolos.map((y) => `${y.nombre}:${y.tipo}@${y.linea}-${y.fin}`);
    expect(s("api/UserController.java")).toEqual(["UserController:clase@8-32", "UserController.get:metodo@17-20", "UserController.create:metodo@22-26", "UserController.legacy:metodo@28-31"]);
    expect(s("domain/UserRepository.java")).toEqual(["UserRepository:interfaz@3-9", "UserRepository.findById:metodo@4-4", "UserRepository.findByEmail:metodo@6-6", "UserRepository.save:metodo@8-8"]);
    expect(s("application/UserService.java")).toEqual(["UserService:clase@10-40", "UserService.get:metodo@23-25", "UserService.create:metodo@27-39"]);
    expect(s("application/CreateUserCommand.java")).toEqual(["CreateUserCommand:clase@3-3"]);
    expect(s("infrastructure/adapters/ExecuteUseCase.java")).toEqual(["ExecuteUseCase:clase@5-9", "ExecuteUseCase.run:metodo@6-8"]);
    expect(s("domain/User.java")).toEqual(["User:clase@7-18"]);
  });

  it("paquete, imports (con .*), bases, campos y parámetros con tipo", () => {
    const ctl = base("api/UserController.java");
    expect(ctl.modulo).toBe("com.example.users.api");
    expect(ctl.imports.map((i) => `${i.modulo}${i.todo ? ".*" : ""}@${i.linea}`)).toEqual([
      "com.example.users.application.UserService@3",
      "com.example.users.domain.User@4",
      "org.springframework.security.access.prepost.PreAuthorize@5",
      "org.springframework.web.bind.annotation.*@6",
    ]);
    expect(simbolo("infrastructure/JdbcUserRepository.java", "JdbcUserRepository").bases).toEqual(["UserRepository"]);
    const svc = simbolo("application/UserService.java", "UserService");
    expect(svc.campos!.map((c) => `${c.nombre}:${c.tipo}@${c.linea}`)).toEqual(["repository:UserRepository@12", "notifier:Notifier@13", "commandBus:CommandBus@14", "factory:NotifierFactory@15"]);
    expect(simbolo("application/CreateUserCommand.java", "CreateUserCommand").campos!.map((c) => `${c.nombre}:${c.tipo}`)).toEqual(["email:String"]);
    expect(simbolo("api/UserController.java", "UserController.get").params).toEqual([{ nombre: "id", tipo: "Long" }]);
    // Los parámetros del constructor son locales de la clase.
    expect(base("api/UserController.java").locales).toContainEqual({ desde: "UserController", nombre: "service", tipo: "UserService", linea: 13 });
  });

  it("anotaciones con sus argumentos: literal, con clave y nombres", () => {
    const an = (ruta: string, s: string) => simbolo(ruta, s).anotaciones.map((a) => ({ nombre: a.nombre, linea: a.linea, args: a.args.map(({ texto: _, ...r }) => r) }));
    expect(an("api/UserController.java", "UserController")).toEqual([
      { nombre: "RestController", linea: 8, args: [] },
      { nombre: "RequestMapping", linea: 9, args: [{ literal: "/users" }] },
    ]);
    expect(an("api/UserController.java", "UserController.get")).toEqual([{ nombre: "GetMapping", linea: 17, args: [{ literal: "/{id}" }] }]);
    expect(an("api/UserController.java", "UserController.create")).toEqual([
      { nombre: "PostMapping", linea: 22, args: [] },
      { nombre: "PreAuthorize", linea: 23, args: [{ literal: "hasRole('ADMIN')" }] },
    ]);
    expect(an("api/UserController.java", "UserController.legacy")[0]!.args).toEqual([
      { literal: "/legacy", clave: "value" },
      { nombre: "RequestMethod.GET", clave: "method" },
    ]);
    expect(an("workers/WelcomeEmailWorker.java", "WelcomeEmailWorker.onMessage")).toEqual([{ nombre: "RabbitListener", linea: 10, args: [{ literal: "emails", clave: "queues" }] }]);
    expect(an("domain/User.java", "User")[1]).toEqual({ nombre: "Table", linea: 8, args: [{ literal: "users", clave: "name" }] });
  });
});

describe("base Java: llamadas", () => {
  it("receptor, argumentos (literal, nuevo, nombre), asignadoA, fin y locales; new X() no es una llamada", () => {
    expect(llamada("application/UserService.java", "findByEmail")).toMatchObject({ desde: "UserService.create", linea: 30, fin: 30, receptor: "this.repository", asignadoA: "existing", texto: "this.repository.findByEmail(email)" });
    expect(llamada("application/UserService.java", "dispatch").args).toEqual([{ texto: "new CreateUserCommand(email)", nuevo: "CreateUserCommand" }]);
    expect(llamada("application/UserService.java", "create")).toMatchObject({ receptor: "factory", asignadoA: "other" });
    const q = llamada("infrastructure/JdbcUserRepository.java", "query");
    expect(q).toMatchObject({ receptor: "jdbcTemplate", linea: 21, fin: 21 });
    expect(q.args[0]).toEqual({ texto: '"SELECT id, email FROM users WHERE id = ?"', literal: "SELECT id, email FROM users WHERE id = ?" });
    // La cadena: `.orElse(null)` empieza en la línea 21 y termina en la 24.
    expect(llamada("infrastructure/JdbcUserRepository.java", "orElse")).toMatchObject({ linea: 21, fin: 24 });
    expect(base("application/UserService.java").llamadas.some((c) => c.nombre === "User" || c.nombre === "CreateUserCommand")).toBe(false);
    expect(base("workers/WelcomeEmailWorker.java").locales).toEqual([{ desde: "WelcomeEmailWorker.onMessage", nombre: "notifier", tipo: "EmailNotifier", linea: 12 }]);
    // Lo que llama una lambda es del método que la contiene.
    expect(llamada("application/UserService.java", "findById")).toMatchObject({ desde: "UserService.get", receptor: "repository" });
  });

  it("siFalla: solo el bloque del catch", () => {
    expect(llamada("application/UserService.java", "save").siFalla).toBe(true);
    expect(llamada("application/UserService.java", "findByEmail").siFalla).toBeUndefined();
  });
});

describe("base Java: resolución", () => {
  it("invocaciones: campo con interfaz de una sola implementación → la implementación; estáticas; bus; worker", () => {
    expect(invocaciones()).toEqual([
      "api/UserController.java#L19 UserController.get → application/UserService.java#UserService.get",
      "api/UserController.java#L25 UserController.create → application/UserService.java#UserService.create",
      "api/UserController.java#L30 UserController.legacy → api/UserMapper.java#UserMapper.empty",
      "application/CommandBus.java#L7 CommandBus.dispatch → application/CreateUserHandler.java#CreateUserHandler.handle",
      "application/UserService.java#L24 UserService.get → infrastructure/JdbcUserRepository.java#JdbcUserRepository.findById",
      "application/UserService.java#L24 UserService.get → infrastructure/adapters/ExecuteUseCase.java#ExecuteUseCase.run",
      "application/UserService.java#L30 UserService.create → infrastructure/JdbcUserRepository.java#JdbcUserRepository.findByEmail",
      "application/UserService.java#L32 UserService.create → infrastructure/JdbcUserRepository.java#JdbcUserRepository.save (si falla)",
      "application/UserService.java#L35 UserService.create → application/CommandBus.java#CommandBus.dispatch",
      "application/UserService.java#L36 UserService.create → domain/NotifierFactory.java#NotifierFactory.create",
      "workers/WelcomeEmailWorker.java#L13 WelcomeEmailWorker.onMessage → infrastructure/EmailNotifier.java#EmailNotifier.notify",
    ]);
  });

  it("huecos: interfaz con dos implementaciones y receptor sin tipo declarado", () => {
    expect(archivo("application/UserService.java").sinResolver).toEqual([
      { desde: "UserService.create", linea: 34, llamada: "notifier.notify", candidatos: ["EmailNotifier.notify", "SmsNotifier.notify"], motivo: "Notifier has 2 implementations of notify: the code does not say which one" },
      { desde: "UserService.create", linea: 37, llamada: "other.notify", candidatos: ["EmailNotifier.notify", "Notifier.notify", "SmsNotifier.notify"], motivo: "the receiver other has no declared type" },
    ]);
    expect(x.archivos.every((a) => !a.lectura)).toBe(true);
  });
});
