import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { leerRepo } from "../src/repo.js";
import { baseParser, type BaseArchivo } from "../src/base/index.js";
import type { Extraccion } from "../src/tipos.js";

/** Fixture Rails en `fixtures/lenguajes/ruby`: rutas, controller con before_action, servicio, repositorio, bus, job. */
const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FX = join(RAIZ, "fixtures/lenguajes/ruby");

let x: Extraccion;
let base: BaseArchivo[];
beforeAll(async () => {
  x = await baseParser.extract(leerRepo(FX));
  base = x.base as BaseArchivo[];
});
const archivo = (ruta: string) => base.find((b) => b.ruta === ruta)!;
const simbolo = (ruta: string, nombre: string) => archivo(ruta).simbolos.find((s) => s.nombre === nombre)!;
const sinTexto = <T extends { texto: string }>(vs: T[]) => vs.map(({ texto: _t, ...r }) => r);

describe("base Ruby", () => {
  it("símbolos: clases, módulos y métodos Clase.metodo con líneas", () => {
    const s = x.archivos.flatMap((a) => a.simbolos.map((s) => `${a.ruta}#L${s.linea}-${s.fin} ${s.tipo} ${s.nombre}`));
    expect(s).toEqual(
      expect.arrayContaining([
        "app/controllers/users_controller.rb#L1-14 clase UsersController",
        "app/controllers/users_controller.rb#L4-7 metodo UsersController.show",
        "app/services/auditable.rb#L1-5 clase Auditable",
        "app/services/auditable.rb#L2-4 metodo Auditable.audit",
        "app/services/user_service.rb#L4-42 clase UserService",
        "app/services/user_service.rb#L29-33 metodo UserService.notify_all",
        "app/jobs/send_welcome_job.rb#L4-8 metodo SendWelcomeJob.perform",
      ]),
    );
  });

  it("bases (superclase e include), campos con @x = X.new y require_relative como ruta del repo", () => {
    expect(simbolo("app/models/user.rb", "User").bases).toEqual(["ApplicationRecord"]);
    expect(simbolo("app/services/user_service.rb", "UserService").bases).toEqual(["Auditable"]);
    expect(simbolo("app/services/user_service.rb", "UserService").campos!.map((c) => `${c.nombre}:${c.tipo}`)).toEqual(["repo:UserRepository", "bus:CommandBus"]);
    expect(simbolo("app/commands/create_user.rb", "CreateUserCommand").campos).toEqual([]);
    expect(archivo("app/services/user_service.rb").imports.map((i) => i.modulo)).toEqual(["app/repositories/user_repository", "app/services/auditable"]);
    expect(x.archivos.find((a) => a.ruta === "app/services/user_service.rb")!.importa).toEqual(["app/repositories/user_repository.rb", "app/services/auditable.rb"]);
  });

  it("DSL de nivel de clase como anotaciones con sus argumentos; self.x = no", () => {
    const an = (r: string, c: string) => simbolo(r, c).anotaciones.map((a) => [a.nombre, a.linea, sinTexto(a.args)]);
    expect(an("app/controllers/users_controller.rb", "UsersController")).toEqual([["before_action", 2, [{ literal: "authenticate_user!" }, { clave: "only" }]]]);
    expect(simbolo("app/controllers/users_controller.rb", "UsersController").anotaciones[0]!.args[1]!.texto).toBe("[:create]");
    expect(an("app/jobs/send_welcome_job.rb", "SendWelcomeJob")).toEqual([["queue_as", 2, [{ literal: "emails" }]]]);
    expect(an("app/models/user.rb", "User")).toEqual([
      ["has_many", 3, [{ literal: "posts" }]],
      ["validates", 4, [{ literal: "email" }, { clave: "presence" }]],
    ]);
  });

  it("llamadas: receptor, args, siFalla (begin/rescue, rescue de método y modificador), asignadoA, sin paréntesis", () => {
    const ll = archivo("app/services/user_service.rb").llamadas;
    const de = (n: string) => ll.find((l) => l.nombre === n)!;
    expect(de("save")).toMatchObject({ desde: "UserService.register", receptor: "@repo", siFalla: true, asignadoA: "user" });
    expect(de("find_by_email").siFalla).toBeUndefined();
    expect(sinTexto(de("dispatch").args)).toEqual([{ nuevo: "CreateUserCommand" }]);
    expect(de("default_user")).toMatchObject({ receptor: null, siFalla: true, linea: 13 });
    expect(de("find")).toMatchObject({ receptor: "@repo", asignadoA: "user" });
    expect(de("find").siFalla).toBeUndefined();
    expect(de("log_failure")).toMatchObject({ siFalla: true });
    expect(sinTexto(de("audit").args)).toEqual([{ literal: "found" }]);
    // Locales y parámetros no son llamadas; `X.new` tampoco.
    expect(ll.some((l) => ["user", "notifier", "email", "new"].includes(l.nombre) && l.receptor === null)).toBe(false);
    expect(ll.some((l) => l.nombre === "new")).toBe(false);
    expect(sinTexto(archivo("app/repositories/user_repository.rb").llamadas.find((l) => l.nombre === "find_by")!.args)).toEqual([{ nombre: "email", clave: "email" }]);
    expect(archivo("app/jobs/send_welcome_job.rb").locales).toEqual([{ desde: "SendWelcomeJob.perform", nombre: "notifier", tipo: "EmailNotifier", linea: 6 }]);
  });

  it("config/routes.rb: llamadas de nivel de archivo con args, también dentro de bloques do…end", () => {
    const r = archivo("config/routes.rb").llamadas.filter((l) => l.receptor === null).map((l) => [l.desde, l.linea, l.fin, l.nombre, sinTexto(l.args)]);
    expect(r).toEqual([
      [null, 2, 2, "resources", [{ literal: "users" }, { clave: "only" }]],
      [null, 4, 6, "namespace", [{ literal: "admin" }]],
      [null, 5, 5, "get", [{ literal: "/stats" }, { literal: "users#show", clave: "to" }]],
    ]);
  });

  it("invocaciones resueltas por campos, locales, mixins y métodos propios", () => {
    const inv = x.archivos.flatMap((a) => (a.invoca ?? []).map((i) => `${a.ruta}#L${i.linea} ${i.desde} → ${i.simbolo}${i.siFalla ? " (si falla)" : ""}`)).sort();
    expect(inv).toEqual([
      "app/commands/create_user.rb#L21 CommandBus.dispatch → CreateUserHandler.handle",
      "app/controllers/users_controller.rb#L11 UsersController.create → UserService.register",
      "app/controllers/users_controller.rb#L6 UsersController.show → UserService.find",
      "app/jobs/send_welcome_job.rb#L7 SendWelcomeJob.perform → EmailNotifier.notify",
      "app/services/user_service.rb#L13 UserService.find → UserRepository.find",
      "app/services/user_service.rb#L13 UserService.find → UserService.default_user (si falla)",
      "app/services/user_service.rb#L14 UserService.find → Auditable.audit",
      "app/services/user_service.rb#L20 UserService.register → UserRepository.find_by_email",
      "app/services/user_service.rb#L22 UserService.register → UserRepository.save (si falla)",
      "app/services/user_service.rb#L24 UserService.register → CommandBus.dispatch",
      "app/services/user_service.rb#L32 UserService.notify_all → UserService.log_failure (si falla)",
    ]);
  });

  it("hueco: receptor sin tipo con candidatos de dos clases", () => {
    const h = x.archivos.filter((a) => a.sinResolver?.length).flatMap((a) => a.sinResolver!.map((s) => [a.ruta, s.linea, s.llamada, s.candidatos]));
    expect(h).toEqual([["app/services/user_service.rb", 30, "notifier.notify", ["EmailNotifier.notify", "SmsNotifier.notify"]]]);
  });
});
