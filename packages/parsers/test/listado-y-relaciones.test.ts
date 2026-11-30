import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { envolturasDelRepo, escribirIndex, extraccionVacia, indexar, leerRepo, tsParser, type EndpointCrudo, type Extraccion } from "../src/index.js";

/**
 * Relaciones falsas (fase 0, punto 6) y listado de archivos con git (punto 7). Cada caso arma su repo en un temporal,
 * con nombres genéricos; los que necesitan git lo inician ahí.
 */
const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

async function temporal(prefijo: string): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), `fb-${prefijo}-`));
  dirs.push(d);
  return d;
}
async function escribir(raiz: string, archivos: Record<string, string>): Promise<void> {
  for (const [ruta, texto] of Object.entries(archivos)) {
    await mkdir(dirname(join(raiz, ruta)), { recursive: true });
    await writeFile(join(raiz, ruta), texto);
  }
}
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=prueba", "-c", "user.email=prueba@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd, stdio: "ignore" });
async function repoGit(prefijo: string, archivos: Record<string, string>): Promise<string> {
  const d = await temporal(prefijo);
  await escribir(d, archivos);
  git(d, "init", "-q");
  git(d, "add", "-A");
  git(d, "commit", "-q", "-m", "inicio");
  return d;
}
const pagina = (id: string, tipo: string, extra: string[] = []) => ["---", `id: ${id}`, `tipo: ${tipo}`, `nombre: ${id}`, `resumen: ${id}.`, ...extra, "---", `# ${id}`].join("\n") + "\n";

describe("host literal: el host entero identifica al servicio, nunca una etiqueta suelta", () => {
  it("api.tercero.com no se une a svc-api (queda pendiente con el candidato); http://api:3000 sí, y una ruta sin literal no elige endpoint", async () => {
    const back = await temporal("back");
    await escribir(back, {
      "package.json": '{ "name": "back" }\n',
      "src/server.ts": ['import express from "express";', "const app = express();", 'app.get("/users/:id", (req, res) => res.json({}));', 'app.get("/health", (req, res) => res.json({}));', ""].join("\n"),
    });
    const web = await temporal("web");
    await escribir(web, {
      "package.json": '{ "name": "web" }\n',
      "src/api.ts": [
        'export const tercero = () => fetch("https://api.tercero.com/v1/users/1");',
        'export const propio = () => fetch("http://api:3000/users/1");',
        "export const generico = (recurso: string) => fetch(`http://api:3000/${recurso}`);",
        "",
      ].join("\n"),
    });
    const brain = await temporal("brain-hosts");
    await escribir(brain, {
      "technology/repo-back.md": pagina("repo-back", "repo"),
      "technology/repo-web.md": pagina("repo-web", "repo"),
      "technology/svc-api.md": pagina("svc-api", "svc", ["vive_en: [repo-back]", "puntos_de_entrada:", "  arranque: src/server.ts"]),
      "technology/svc-web.md": pagina("svc-web", "svc", ["vive_en: [repo-web]", "puntos_de_entrada:", "  arranque: src/api.ts"]),
    });
    await escribirIndex(brain, await indexar(back, brain, { repo: "repo-back" }));
    const r = await indexar(web, brain, { repo: "repo-web" });
    const llamadas = r.aristas.filter((a) => a.verbo === "llama_a").map((a) => `${a.evidencia.replace(/^[^:]+:/, "")} → ${a.hasta} ${a.endpoint ?? "(sin endpoint)"} ${a.origen}`);
    expect(llamadas.sort()).toEqual(["src/api.ts#L2 → svc-api svc-api:GET:/users/{id} parser", "src/api.ts#L3 → svc-api (sin endpoint) parser"]);
    const tercero = r.pendientes.find((p) => p.evidencia.endsWith("#L1"))!;
    expect(tercero.candidatos).toEqual([{ endpoint: null, hasta: "svc-api" }]);
    expect(tercero.motivo).toMatch(/^host sin nodo: api\.tercero\.com .*etiqueta suelta/);
  });
});

describe("guardas: solo lo que rechaza pedidos", () => {
  const cadenas = (x: Extraccion) => x.endpoints.map((e) => `${e.metodo} ${e.ruta}: ${(e.envuelve ?? []).map((w) => `${w.nombre}(${w.rol},${w.alcance})`).join(" → ")}`).sort();
  const conEndpoints = (raiz: string, eps: Array<[string, string, string, number]>) => {
    const x = extraccionVacia("prueba");
    x.endpoints = eps.map(([metodo, ruta, archivo, linea]): EndpointCrudo => ({ paquete: "", metodo, ruta, archivo, linea, request: null, response: null }));
    envolturasDelRepo(leerRepo(raiz), x);
    return cadenas(x);
  };

  it("Express: passport.initialize/session registran identidad, authorLoader no es auth, loginLimiter es límite; requireAuth sí es guarda", async () => {
    const d = await temporal("express");
    await escribir(d, {
      "package.json": '{ "name": "app", "dependencies": { "express": "4", "passport": "0.7" } }\n',
      "src/app.ts": [
        'import express from "express";',
        'import passport from "passport";',
        'import { authorLoader, loginLimiter, requireAuth } from "./piezas";',
        "const app = express();",
        "app.use(passport.initialize());",
        "app.use(passport.session());",
        "app.use(authorLoader);",
        "app.use(loginLimiter);",
        'app.get("/catalog", (req, res) => res.json([]));',
        'app.get("/me", requireAuth, (req, res) => res.json(req.user));',
        "export default app;",
        "",
      ].join("\n"),
      "src/piezas.ts": ["export function authorLoader(req: any, res: any, next: any) { next(); }", "export function loginLimiter(req: any, res: any, next: any) { next(); }", "export function requireAuth(req: any, res: any, next: any) { next(); }", ""].join("\n"),
    });
    const repo = leerRepo(d);
    const x = tsParser.extract(repo) as Extraccion;
    envolturasDelRepo(repo, x);
    expect(cadenas(x)).toEqual([
      "GET /catalog: passport.initialize(middleware,global) → passport.session(middleware,global) → authorLoader(middleware,global) → loginLimiter(limite,global)",
      "GET /me: passport.initialize(middleware,global) → passport.session(middleware,global) → authorLoader(middleware,global) → loginLimiter(limite,global) → requireAuth(guarda,ruta)",
    ]);
  });

  it("Django: AuthenticationMiddleware no exige nada; login_required sí", async () => {
    const d = await temporal("django");
    await escribir(d, {
      "app/settings.py": ["MIDDLEWARE = [", '    "django.contrib.sessions.middleware.SessionMiddleware",', '    "django.contrib.auth.middleware.AuthenticationMiddleware",', "]", ""].join("\n"),
      "app/views.py": ["from django.contrib.auth.decorators import login_required", "", "def catalogo(request):", "    return None", "", "@login_required", "def perfil(request):", "    return None", ""].join("\n"),
    });
    expect(conEndpoints(d, [["GET", "/catalogo", "app/views.py", 3], ["GET", "/perfil", "app/views.py", 7]])).toEqual([
      "GET /catalogo: SessionMiddleware(middleware,global) → AuthenticationMiddleware(middleware,global)",
      "GET /perfil: SessionMiddleware(middleware,global) → AuthenticationMiddleware(middleware,global) → login_required(guarda,ruta)",
    ]);
  });

  it("ASP.NET: UseAuthentication/UseAuthorization sin [Authorize] ni política por defecto no son guarda; [Authorize] sí", async () => {
    const d = await temporal("aspnet");
    await escribir(d, {
      "src/Program.cs": ["var app = WebApplication.CreateBuilder(args).Build();", "app.UseAuthentication();", "app.UseAuthorization();", 'app.MapGet("/publico", () => Results.Ok());', "app.Run();", ""].join("\n"),
      "src/CuentaController.cs": ["[ApiController]", "[Authorize]", "public class CuentaController : ControllerBase", "{", '    [HttpGet("/cuenta")]', "    public IActionResult Ver() => Ok();", "}", ""].join("\n"),
    });
    expect(conEndpoints(d, [["GET", "/publico", "src/Program.cs", 4], ["GET", "/cuenta", "src/CuentaController.cs", 5]])).toEqual([
      "GET /cuenta: Authentication(middleware,global) → Authorization(middleware,global) → Authorize(guarda,clase)",
      "GET /publico: Authentication(middleware,global) → Authorization(middleware,global)",
    ]);
  });

  it.each([
    ["el guard global lee la marca (`reflector.getAllAndOverride(IS_PUBLIC_KEY, …)`): @Public() lo saca", true],
    ["el guard global no la lee: @Public() no lo saca (Nest no apaga guards por su cuenta)", false],
  ])("Nest (dec. 279): %s; @UseGuards(AuthGuard) es guarda", async (_t, lee) => {
    const d = await temporal(`nest-${lee}`);
    await escribir(d, {
      "package.json": '{ "name": "api", "dependencies": { "@nestjs/core": "10", "@nestjs/common": "10" } }\n',
      "src/app.module.ts": [
        'import { Module } from "@nestjs/common";',
        'import { APP_GUARD } from "@nestjs/core";',
        'import { JwtAuthGuard, AuthGuard } from "./guards";',
        'import { SaludController } from "./salud.controller";',
        "@Module({ controllers: [SaludController], providers: [{ provide: APP_GUARD, useClass: JwtAuthGuard }] })",
        "export class AppModule {}",
        "",
      ].join("\n"),
      "src/guards.ts": [
        'import { SetMetadata } from "@nestjs/common";',
        'export const IS_PUBLIC_KEY = "isPublic";',
        "export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);",
        lee ? "export class JwtAuthGuard { constructor(private reflector: any) {} canActivate(ctx: any) { return this.reflector.getAllAndOverride(IS_PUBLIC_KEY, [ctx.getHandler()]) || false; } }" : "export class JwtAuthGuard { canActivate() { return false; } }",
        "export class AuthGuard { canActivate() { return true; } }",
        "",
      ].join("\n"),
      "src/salud.controller.ts": [
        'import { Controller, Get, UseGuards } from "@nestjs/common";',
        'import { AuthGuard, Public } from "./guards";',
        '@Controller("salud")',
        "export class SaludController {",
        "  @Public()",
        "  @Get()",
        "  ver() { return { ok: true }; }",
        "",
        '  @Get("detalle")',
        "  detalle() { return {}; }",
        "",
        "  @UseGuards(AuthGuard)",
        '  @Get("admin")',
        "  admin() { return {}; }",
        "}",
        "",
      ].join("\n"),
    });
    const repo = leerRepo(d);
    const x = tsParser.extract(repo) as Extraccion;
    envolturasDelRepo(repo, x);
    expect(cadenas(x)).toEqual(["GET /salud/admin: JwtAuthGuard(guarda,global) → AuthGuard(guarda,ruta)", "GET /salud/detalle: JwtAuthGuard(guarda,global)", lee ? "GET /salud: " : "GET /salud: JwtAuthGuard(guarda,global)"]);
  });

  it("Spring: las rutas de permitAll() no llevan la guarda del SecurityFilterChain; las de authenticated() sí", async () => {
    const d = await temporal("spring");
    const C = "src/main/java/app/SeguridadConfig.java";
    await escribir(d, {
      [C]: [
        "package app;",
        "@Configuration",
        "public class SeguridadConfig {",
        "  @Bean",
        "  SecurityFilterChain filterChain(HttpSecurity http) throws Exception {",
        '    http.authorizeHttpRequests(a -> a.requestMatchers("/public/**", "/health").permitAll()',
        "        .anyRequest().authenticated());",
        "    return http.build();",
        "  }",
        "}",
        "",
      ].join("\n"),
      "src/main/java/app/UsuariosController.java": ["package app;", "@RestController", "public class UsuariosController {", '  @GetMapping("/public/users")', "  public String publicos() { return \"\"; }", '  @GetMapping("/users")', "  public String todos() { return \"\"; }", "}", ""].join("\n"),
    });
    expect(conEndpoints(d, [["GET", "/public/users", "src/main/java/app/UsuariosController.java", 4], ["GET", "/users", "src/main/java/app/UsuariosController.java", 6], ["GET", "/health", "src/main/java/app/UsuariosController.java", 6]])).toEqual([
      "GET /health: filterChain(middleware,global)",
      "GET /public/users: filterChain(middleware,global)",
      "GET /users: filterChain(guarda,global)",
    ]);
  });
});

describe("listado de archivos: git, sin git, symlinks y archivos que no se parsean", () => {
  it("con git: un archivo ignorado por .gitignore (con un token en una URL) no llega al índice; uno nuevo sin commitear sí", async () => {
    const d = await repoGit("ignorado", {
      ".gitignore": "src/local.ts\n",
      "package.json": '{ "name": "web" }\n',
      "src/api.ts": 'export const ok = () => fetch("/api/ok");\n',
      "src/local.ts": 'export const x = () => fetch("/api/x?token=abc123");\n',
    });
    await escribir(d, { "src/nuevo.ts": 'export const n = () => fetch("/api/nuevo");\n' });
    const repo = leerRepo(d);
    expect(repo.archivos).toEqual([".gitignore", "package.json", "src/api.ts", "src/nuevo.ts"]);
    expect(repo.listado?.fuente).toBe("git");
    expect(repo.listado?.avisos).toEqual([]);
    const brain = await temporal("brain-ignorado");
    const r = await indexar(d, brain, { permitirRepoNuevo: true });
    expect(JSON.stringify(r)).not.toContain("token=abc123");
    expect(JSON.stringify(r)).not.toContain("src/local.ts");
    expect(r.listado).toBeUndefined();
  });

  it("con git en una subcarpeta de un monorepo: lista relativo a la subcarpeta", async () => {
    const d = await repoGit("mono", { ".gitignore": "*.secreto.ts\n", "apps/web/package.json": '{ "name": "web" }\n', "apps/web/src/a.ts": "export const a = 1;\n", "apps/web/src/b.secreto.ts": "export const b = 1;\n", "apps/otra/x.ts": "" });
    expect(leerRepo(join(d, "apps/web")).archivos).toEqual(["package.json", "src/a.ts"]);
  });

  it("sin git: indexa recorriendo el disco, con el aviso", async () => {
    const d = await temporal("sin-git");
    await escribir(d, { "package.json": '{ "name": "web" }\n', "src/api.ts": 'export const ok = () => fetch("/api/ok");\n' });
    const brain = await temporal("brain-sin-git");
    const r = await indexar(d, brain, { permitirRepoNuevo: true });
    expect(r.archivos.archivos.map((a) => a.ruta)).toContain("src/api.ts");
    expect(r.listado?.fuente).toBe("disco");
    expect(r.listado?.avisos[0]).toMatch(/^not a git repo: the disk was listed, including files \.gitignore would ignore$/);
    const escritos = await escribirIndex(brain, r);
    expect(escritos).toContain(`_build/listing/${r.repo}.json`);
  });

  it("un symlink en bucle (con y sin git) no tira el índice y se avisa", async () => {
    const d = await temporal("bucle");
    await escribir(d, { "package.json": '{ "name": "web" }\n', "src/api.ts": "export const a = 1;\n" });
    await symlink(".", join(d, "src/loop"));
    await symlink("../afuera-no-existe", join(d, "src/roto"));
    const repo = leerRepo(d);
    expect(repo.archivos).toEqual(["package.json", "src/api.ts"]);
    expect(repo.listado?.omitidos.symlinks).toEqual(["src/loop", "src/roto"]);
    const brain = await temporal("brain-bucle");
    await expect(indexar(d, brain, { permitirRepoNuevo: true })).resolves.toBeTruthy();

    const g = await repoGit("bucle-git", { "package.json": '{ "name": "web" }\n', "src/api.ts": "export const a = 1;\n" });
    await symlink(".", join(g, "src/loop"));
    git(g, "add", "-A");
    git(g, "commit", "-q", "-m", "enlace");
    const rg = leerRepo(g);
    expect(rg.archivos).toEqual(["package.json", "src/api.ts"]);
    expect(rg.listado?.omitidos.symlinks).toEqual(["src/loop"]);
  });

  it("un archivo minificado grande y uno empaquetado no se parsean (aviso con la lista) y el resto del repo se indexa; las carpetas genéricas salteadas se cuentan", async () => {
    const enorme = 'fetch("/a");'.repeat(150_000); // ~1,8 MB en una línea
    const minificado = "var a=1;".repeat(5_000); // 40 KB en una línea
    const d = await repoGit("minificado", {
      "package.json": '{ "name": "web" }\n',
      "src/api.ts": 'export const ok = () => fetch("/api/ok");\n',
      "src/vendor.js": enorme,
      "src/lib.js": minificado,
      "public/app.min.js": "var b=2;\n",
      // En la raíz del paquete `build/` es salida del build; más adentro (`src/build/`) es código (E-B2).
      "build/gen.js": "export const g = 1;\n",
      "src/build/gen.ts": "export const g = 1;\n",
    });
    const repo = leerRepo(d);
    expect(repo.archivos).toEqual(["package.json", "src/api.ts", "src/build/gen.ts"]);
    expect(repo.listado?.omitidos).toMatchObject({ grandes: ["src/vendor.js"], minificados: ["public/app.min.js", "src/lib.js"], carpetas: [{ carpeta: "build", archivos: 1 }] });
    const brain = await temporal("brain-minificado");
    const r = await indexar(d, brain, { permitirRepoNuevo: true });
    expect(r.archivos.archivos.map((a) => a.ruta)).toContain("src/api.ts");
    expect(r.listado?.avisos.join("\n")).toMatch(/1 files larger than the size cap .*src\/vendor\.js[^]*2 minified or bundled files were not parsed: public\/app\.min\.js, src\/lib\.js[^]*1 folders with generic build\/dependency names were skipped \(1 files\)/);
  });
});
