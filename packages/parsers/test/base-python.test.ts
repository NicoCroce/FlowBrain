import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { baseParser, gramaticasCargadas, leerRepo, type Extraccion } from "../src/index.js";

/** Base sintáctica de Python (dec. 284) sobre `fixtures/lenguajes/python`, sin perfil ni extractores. */
const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
let x: Extraccion;
beforeAll(async () => {
  x = await baseParser.extract(leerRepo(join(RAIZ, "fixtures/lenguajes/python")));
});
const archivo = (r: string) => x.archivos.find((a) => a.ruta === r)!;

describe("base Python", () => {
  it("carga solo la gramática del lenguaje que tiene el repo", () => {
    expect(gramaticasCargadas()).toEqual(["python"]);
  });

  it("símbolos con rango: clases, métodos, funciones; una interfaz (Protocol)", () => {
    expect(archivo("app/domain/notifier.py").simbolos.map((s) => `${s.nombre}:${s.tipo}@${s.linea}-${s.fin}`)).toEqual([
      "Notifier:interfaz@4-5",
      "Notifier.notify:metodo@5-5",
      "EmailNotifier:clase@8-10",
      "EmailNotifier.notify:metodo@9-10",
      "SmsNotifier:clase@13-15",
      "SmsNotifier.notify:metodo@14-15",
      "LocalCache:clase@18-20",
      "LocalCache.invalidate:metodo@19-20",
    ]);
  });

  it("llamadas resueltas por imports y por lo que el código declara; el except es camino de error", () => {
    expect((archivo("app/application/user_service.py").invoca ?? []).map((i) => `L${i.linea} ${i.desde} → ${i.archivo}#${i.simbolo}${i.siFalla ? " (si falla)" : ""}`)).toEqual([
      "L18 UserService.build → app/application/user_service.py#UserService.__init__",
      "L21 UserService.get → app/infrastructure/user_repository.py#UserRepository.find",
      "L21 UserService.get → app/infrastructure/adapters/execute_use_case.py#execute_use_case",
      "L25 UserService.create → app/infrastructure/user_repository.py#UserRepository.find_by_email",
      "L27 UserService.create → app/infrastructure/user_repository.py#UserRepository.save (si falla)",
      "L29 UserService.create → app/application/bus.py#Bus.dispatch",
      "L29 UserService.create → app/application/commands.py#CreateUserCommand.__init__",
    ]);
    // Un parámetro de FastAPI con `Depends` y tipo: el tipo dice a dónde va.
    expect((archivo("app/api/users.py").invoca ?? []).map((i) => `${i.desde} → ${i.simbolo}`)).toEqual(["get_service → UserService.build", "get_user → UserService.get", "create_user → UserService.create"]);
  });

  it("lo que no se resuelve queda como hueco con candidatos, nunca como relación; una librería no es hueco", () => {
    expect(archivo("app/application/user_service.py").sinResolver).toEqual([
      { desde: "UserService.create", linea: 28, llamada: "self.notifier.notify", candidatos: ["EmailNotifier.notify", "SmsNotifier.notify"], motivo: "Notifier has 2 implementations of notify: the code does not say which one" },
      { desde: "UserService.create", linea: 30, llamada: "cache.invalidate", candidatos: ["LocalCache.invalidate"], motivo: "the receiver cache has no declared type" },
    ]);
    // `session.query(User).get(...)`: el resultado de otra llamada no se compara por nombre (sería un falso hueco).
    expect(archivo("app/infrastructure/user_repository.py").sinResolver).toBeUndefined();
  });

  it("la base guarda anotaciones con argumentos, campos con tipo y a qué se asigna una llamada", () => {
    const b = x.base!.find((y) => y.ruta === "app/api/users.py")!;
    expect(b.simbolos.find((s) => s.nombre === "create_user")!.anotaciones).toEqual([{ nombre: "router.post", linea: 17, args: [{ texto: '""', literal: "" }, { texto: "[Depends(require_admin)]", clave: "dependencies" }] }]);
    expect(b.llamadas.find((l) => l.nombre === "APIRouter")).toMatchObject({ asignadoA: "router", args: [{ clave: "prefix", literal: "/users" }] });
    const svc = x.base!.find((y) => y.ruta === "app/application/user_service.py")!;
    expect(svc.simbolos[0]!.campos).toEqual([
      { nombre: "repo", tipo: "UserRepository", linea: 9 },
      { nombre: "notifier", tipo: "Notifier", linea: 13 },
      { nombre: "bus", tipo: "Bus", linea: 14 },
    ]);
  });
});
