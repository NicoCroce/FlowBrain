import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { capaDe, cargarContexto, compileDir, recorrido } from "@flowbrain/core";
import { escribirIndex, indexar, validarPerfil, validarPerfilTexto, type ResultadoIndex } from "../src/index.js";
import { coincide, evaluar } from "../src/perfil/plantilla.js";
import { tablaDeSql } from "../src/perfil/aplicar.js";
import { vigenciaDelPerfil } from "../src/perfil/vigencia.js";

/** El perfil del proyecto (dec. 285-287): formato, plantillas, aplicación sobre los fixtures por lenguaje y vigencia. */
const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FX = (l: string) => join(RAIZ, "fixtures/lenguajes", l);
const PERFIL = (l: string) => join(RAIZ, "fixtures/lenguajes/perfiles", `${l}.yaml`);
const pagina = (id: string, tipo: string, extra: string[] = []) => ["---", `id: ${id}`, `tipo: ${tipo}`, `nombre: ${id}`, `resumen: ${id}.`, ...extra, "---", `# ${id}`].join("\n") + "\n";
const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

async function indexarFixture(l: string, conPerfil: boolean, perfil?: string): Promise<{ brain: string; r: ResultadoIndex }> {
  const brain = await mkdtemp(join(tmpdir(), `fb-perfil-${l}-`));
  dirs.push(brain);
  await mkdir(join(brain, "technology"), { recursive: true });
  await mkdir(join(brain, "product"), { recursive: true });
  await writeFile(join(brain, "technology", "repo-x.md"), pagina("repo-x", "repo"));
  await writeFile(join(brain, "technology", "svc-x.md"), pagina("svc-x", "svc", ["vive_en: [repo-x]"]));
  await writeFile(join(brain, "technology", "tabla-users.md"), pagina("tabla-users", "tabla"));
  if (conPerfil) {
    await mkdir(join(brain, "profiles"), { recursive: true });
    if (perfil !== undefined) await writeFile(join(brain, "profiles", "repo-x.yaml"), perfil);
    else await cp(PERFIL(l), join(brain, "profiles", "repo-x.yaml"));
  }
  const r = await indexar(FX(l), brain, { repo: "repo-x" });
  return { brain, r };
}
const endpoints = (r: ResultadoIndex) => r.contratos.flatMap((c) => c.endpoints.map((e) => `${e.metodo} ${e.ruta}${e.origen ? ` (${e.origen})` : ""}`)).sort();
const porPerfil = (r: ResultadoIndex) => r.archivos.archivos.flatMap((a) => (a.invoca ?? []).filter((i) => i.perfil).map((i) => `${a.ruta}#L${i.linea} ${i.desde} → ${i.simbolo} [${i.perfil}]`)).sort();
const accesos = (r: ResultadoIndex) => r.accesos.filter((a) => a.verbo !== "llama_a").map((a) => `${a.evidencia.replace("repo-x:", "")} ${a.verbo} ${a.hasta} (${a.origen})`).sort();

describe("plantillas y comodines", () => {
  it("comodines de ruta, de nombre y alternativas", () => {
    expect(coincide("src/**/controllers/**", "src/a/b/controllers/x.ts", true)).toBe(true);
    expect(coincide("src/*/x.ts", "src/a/b/x.ts", true)).toBe(false);
    expect(coincide("src/**/x.ts", "src/x.ts", true)).toBe(true);
    expect(coincide("*.dispatch|*.send", "this.bus.send")).toBe(true);
    expect(coincide("Get*", "GetMapping")).toBe(true);
  });
  it("variables y filtros; una variable que falta anula la plantilla salvo si_vacio", () => {
    const v = (n: string) => ({ nombre: "GetMapping", a0: "/users", receptor: "this._userRepository" } as Record<string, string>)[n] ?? null;
    expect(evaluar("{nombre|sin_sufijo:Mapping|mayusculas}", v)).toBe("GET");
    expect(evaluar("{receptor|ultimo|sin_prefijo:_|sin_sufijo:Repository|snake|plural}", v)).toBe("users");
    expect(evaluar("{a.methods|primero_de_lista|si_vacio:GET}", v)).toBe("GET");
    expect(evaluar("{a1}", v)).toBeNull();
    expect(evaluar("{clase}Handler", v)).toBeNull();
  });
  it("la tabla de un SQL", () => {
    expect(tablaDeSql("SELECT id FROM users WHERE id = $1")).toBe("users");
    expect(tablaDeSql("insert into public.orders (id) values (1)")).toBe("orders");
    expect(tablaDeSql("UPDATE `accounts` SET x = 1")).toBe("accounts");
  });
});

describe("formato del perfil", () => {
  it("valida cada regla con el esquema de su tipo y explica qué falta", () => {
    const { perfil, errores } = validarPerfil({
      version: 1,
      reglas: [
        { id: "a", tipo: "endpoint", verbo: "GET", ruta: "{a0}" },
        { id: "a", tipo: "despacho", llamada: "x", destino: "{nada}.y" },
        { id: "c", tipo: "acceso", llamada: "x", tabla: "{a0|desconocido}" },
        { id: "d", tipo: "otro" },
        { id: "e", tipo: "envoltura" },
      ],
    });
    expect(perfil).toBeNull();
    expect(errores).toEqual(
      expect.arrayContaining([
        "reglas[3] (d): tipo must be one of endpoint, entrada, despacho, inyeccion, acceso, envoltura",
        "reglas[4] (e).envoltura: envoltura needs `anotacion` and `rol`, or `quitar`",
        "reglas.a: duplicated id",
        "reglas.a: unknown variable {nada}",
        'reglas.c: unknown filter "desconocido" in {a0|…}',
        "reglas.a: needs `anotacion` or `llamada`",
      ]),
    );
  });
  it("los perfiles de los fixtures son válidos; un YAML roto se informa", () => {
    expect(validarPerfilTexto("version: 1\ncapas: [{ capa: logica, donde: { ruta: 'a/**' } }]\n").errores).toEqual([]);
    expect(validarPerfilTexto("version: 1\nreglas: [").errores[0]).toMatch(/^invalid YAML/);
    expect(validarPerfilTexto("version: 2").errores[0]).toMatch(/^version/);
  });
});

describe("base sola y con perfil, por lenguaje", () => {
  it("Python: la base y los frameworks dan endpoints, cola y guardas; el perfil suma despacho, accesos, capas y quita un falso middleware", async () => {
    const base = await indexarFixture("python", false);
    expect(endpoints(base.r)).toEqual(["COLA /emails", "GET /users/{user_id}", "POST /users"]);
    expect(base.r.contratos[0]!.endpoints.find((e) => e.metodo === "POST")!.envuelve?.map((w) => w.nombre)).not.toContain("get_service");
    expect(base.r.perfil.frameworks).toEqual(["fastapi", "celery"]);
    expect(porPerfil(base.r)).toEqual([]);
    const con = await indexarFixture("python", true);
    expect(porPerfil(con.r)).toEqual([
      "app/application/user_service.py#L28 UserService.create → EmailNotifier.notify [notificador]",
      "app/application/user_service.py#L29 UserService.create → CreateUserHandler.handle [bus-comandos]",
    ]);
    expect(accesos(con.r)).toEqual([
      "app/infrastructure/user_repository.py#L10 lee_de tabla-users (perfil)",
      "app/infrastructure/user_repository.py#L14 escribe_en tabla-users (perfil)",
      "app/infrastructure/user_repository.py#L7 lee_de tabla-users (perfil)",
    ]);
    // `get_service` es un proveedor de FastAPI, no un middleware: desde la dec. 295 lo reconoce el parser (no rechaza
    // pedidos), así que el perfil ya no necesita una regla `quitar`.
    const post = con.r.contratos[0]!.endpoints.find((e) => e.metodo === "POST")!;
    expect(post.envuelve?.map((w) => `${w.nombre}:${w.rol}`)).toEqual(["require_admin:guarda"]);
    expect(con.r.archivos.capas?.simbolos["app/infrastructure/adapters/execute_use_case.py#execute_use_case"]).toBe("logica");
    expect(con.r.archivos.capas?.archivos["app/api/users.py"]).toBe("entrada");
    expect(con.r.perfil.vigencia?.vigente).toBe(true);
    expect(con.r.perfil.cobertura).toMatchObject({ archivos: 12, cubiertos: 12 });
  });

  it("Go: chi con grupos de rutas; el perfil suma la cola, el despacho, el contenedor y los accesos por SQL", async () => {
    const base = await indexarFixture("go", false);
    expect(endpoints(base.r)).toEqual(["GET /users/{id}", "POST /users"]);
    const con = await indexarFixture("go", true);
    expect(endpoints(con.r)).toEqual(["COLA /emails (perfil)", "GET /users/{id}", "POST /users"]);
    expect(porPerfil(con.r)).toEqual(expect.arrayContaining([expect.stringMatching(/UserService\.RegisterUser → CreateUserHandler\.Handle \[bus-comandos\]$/), expect.stringMatching(/→ EmailNotifier\.Notify \[notificador\]$/)]));
    expect(accesos(con.r).filter((a) => a.includes("(perfil)")).length).toBe(3);
  });

  it("Java y Kotlin (Spring), C# (ASP.NET) y Ruby (Rails): endpoints solos; el perfil suma despacho y accesos", async () => {
    for (const [l, eps, nPerfil, nAccesos] of [
      ["java", ["COLA /emails", "GET /users/legacy", "GET /users/{id}", "POST /users"], 2, 2],
      ["kotlin", ["COLA /emails", "GET /users/legacy", "GET /users/{id}", "POST /users"], 2, 2],
      ["csharp", ["GET /users/{id}", "POST /users"], 2, 3],
      ["ruby", ["COLA /emails", "GET /admin/stats", "GET /users/{id}", "POST /users"], 1, 3],
    ] as const) {
      const base = await indexarFixture(l, false);
      expect(endpoints(base.r), l).toEqual(eps);
      const con = await indexarFixture(l, true);
      expect(porPerfil(con.r).length, l).toBe(nPerfil);
      expect(accesos(con.r).filter((a) => a.includes("(perfil)")).length, l).toBe(nAccesos);
      expect(con.r.perfil.vigencia?.vigente, l).toBe(true);
      expect(con.r.perfil.reglas.filter((r) => r.origen === "perfil" && r.estado !== "ok").map((r) => r.id), l).toEqual([]);
    }
    const cs = await indexarFixture("csharp", true);
    expect(endpoints(cs.r)).toContain("COLA /emails (perfil)");
  });

  it("una regla que contradice a la base se informa y no pisa lo que leyó el parser", async () => {
    // El worker crea un EmailNotifier y le llama `notify`: el parser ya lo resolvió; la regla dice SmsNotifier.
    const { r } = await indexarFixture("python", true, "version: 1\nreglas:\n  - id: mal\n    tipo: despacho\n    llamada: 'notifier.notify'\n    mensaje: SmsNotifier\n    destino: '{mensaje}.notify'\n");
    const regla = r.perfil.reglas.find((x) => x.id === "mal")!;
    expect(regla.estado).toBe("con_problemas");
    expect(regla.problemas[0]).toMatch(/emails\.py#L8: contradicts the base: the call already goes to EmailNotifier\.notify/);
    expect(porPerfil(r)).toEqual([]);
  });

  it("un perfil con errores de formato no se aplica y lo dice el informe", async () => {
    const { r } = await indexarFixture("python", true, "version: 1\nreglas:\n  - id: x\n    tipo: acceso\n");
    expect(r.perfil.errores.length).toBeGreaterThan(0);
    expect(r.perfil.reglas.every((x) => x.origen === "parser")).toBe(true);
  });
});

describe("las capas del perfil y el origen `perfil` llegan al motor", () => {
  it("capaDe responde con el perfil y el paso del recorrido dice que lo unió una regla", async () => {
    const { brain, r } = await indexarFixture("python", true);
    await writeFile(join(brain, "technology", "svc-x.md"), pagina("svc-x", "svc", ["vive_en: [repo-x]"]));
    await escribirIndex(brain, r);
    await compileDir(brain);
    const ctx = await cargarContexto(brain);
    expect(capaDe("repo-x:app/infrastructure/adapters/execute_use_case.py", "execute_use_case")).toBe("logica");
    expect(capaDe("repo-x:app/infrastructure/user_repository.py")).toBe("datos");
    const rec = recorrido(ctx, { desde: "POST /users", budget_tokens: null }) as unknown as { pasos: Array<{ simbolo: string; origen?: string }> };
    expect(rec.pasos.find((p) => p.simbolo === "CreateUserHandler.handle")?.origen).toBe("perfil:bus-comandos");
    expect(ctx.perfiles?.[0]?.archivo).toBe("profiles/repo-x.yaml");
  });
});

describe("vigencia del perfil (sin modelo)", () => {
  const regla = (id: string, coincidencias: number) => ({ id, tipo: "acceso" as const, origen: "perfil" as const, fuente: "p", coincidencias, aportes: coincidencias, confirma: 0, evidencia: [], problemas: [], estado: coincidencias ? ("ok" as const) : ("sin_coincidencias" as const) });
  const cobertura = (fraccion: number, sinCubrir: string[] = []) => ({ archivos: 100, cubiertos: Math.round(fraccion * 100), fraccion, sinCubrir });
  it("vigente cuando todo coincide y no hay dependencias nuevas", () => {
    const v = vigenciaDelPerfil({ version: 1, estudio: { dependencias: ["fastapi"], cobertura: 1 } }, [regla("a", 3)], cobertura(1), ["fastapi"], null);
    expect(v).toMatchObject({ vigente: true, motivos: [] });
  });
  it("viejo: una regla dejó de coincidir, otra cayó a menos de la mitad, hay dependencias nuevas y bajó la cobertura", () => {
    const v = vigenciaDelPerfil({ version: 1, estudio: { dependencias: ["fastapi"], cobertura: 1, archivos: 90 } }, [regla("a", 0), regla("b", 2)], cobertura(0.9, ["app/nuevo/a.py", "app/nuevo/b.py"]), ["celery", "fastapi"], [{ id: "a", coincidencias: 4 }, { id: "b", coincidencias: 10 }]);
    expect(v.vigente).toBe(false);
    expect(v.reglasSinCoincidencias).toEqual(["a"]);
    expect(v.reglasQueCayeron).toEqual([{ id: "a", antes: 4, ahora: 0 }, { id: "b", antes: 10, ahora: 2 }]);
    expect(v.dependenciasNuevas).toEqual(["celery"]);
    expect(v.reestudiar.map((r) => r.parte)).toEqual(["rule a", "rule b", "dependencies celery", "folder app/nuevo"]);
  });
  it("sin `estudio.dependencias` lo dice, pero no lo da por viejo solo por eso", () => {
    const v = vigenciaDelPerfil({ version: 1 }, [regla("a", 1)], cobertura(1), ["x"], null);
    expect(v.vigente).toBe(true);
    expect(v.motivos[0]).toMatch(/does not say which dependencies/);
  });
});
