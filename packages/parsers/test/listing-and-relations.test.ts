import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { repoWrappers, writeIndex, emptyExtraction, index, readRepo, tsParser, type RawEndpoint, type Extraction } from "../src/index.js";

/**
 * False relations (phase 0, item 6) and file listing with git (item 7). Each case builds its repo in a temporary
 * directory, with generic names; those that need git initialize it there.
 */
const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

async function temporal(prefix: string): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), `fb-${prefix}-`));
  dirs.push(d);
  return d;
}
async function write(root: string, files: Record<string, string>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=prueba", "-c", "user.email=prueba@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd, stdio: "ignore" });
async function repoGit(prefix: string, files: Record<string, string>): Promise<string> {
  const d = await temporal(prefix);
  await write(d, files);
  git(d, "init", "-q");
  git(d, "add", "-A");
  git(d, "commit", "-q", "-m", "inicio");
  return d;
}
const page = (id: string, type: string, extra: string[] = []) => ["---", `id: ${id}`, `type: ${type}`, `name: ${id}`, `summary: ${id}.`, ...extra, "---", `# ${id}`].join("\n") + "\n";

describe("literal host: the whole host identifies the service, never a loose label", () => {
  it("api.tercero.com does not join svc-api (stays pending with the candidate); http://api:3000 does, and a route without a literal does not pick an endpoint", async () => {
    const back = await temporal("back");
    await write(back, {
      "package.json": '{ "name": "back" }\n',
      "src/server.ts": ['import express from "express";', "const app = express();", 'app.get("/users/:id", (req, res) => res.json({}));', 'app.get("/health", (req, res) => res.json({}));', ""].join("\n"),
    });
    const web = await temporal("web");
    await write(web, {
      "package.json": '{ "name": "web" }\n',
      "src/api.ts": [
        'export const tercero = () => fetch("https://api.tercero.com/v1/users/1");',
        'export const propio = () => fetch("http://api:3000/users/1");',
        "export const generico = (recurso: string) => fetch(`http://api:3000/${recurso}`);",
        "",
      ].join("\n"),
    });
    const brain = await temporal("brain-hosts");
    await write(brain, {
      "technology/repo-back.md": page("repo-back", "repo"),
      "technology/repo-web.md": page("repo-web", "repo"),
      "technology/svc-api.md": page("svc-api", "svc", ["lives_in: [repo-back]", "entry_points:", "  arranque: src/server.ts"]),
      "technology/svc-web.md": page("svc-web", "svc", ["lives_in: [repo-web]", "entry_points:", "  arranque: src/api.ts"]),
    });
    await writeIndex(brain, await index(back, brain, { repo: "repo-back" }));
    const r = await index(web, brain, { repo: "repo-web" });
    const calls = r.edges.filter((a) => a.verb === "calls").map((a) => `${a.evidence.replace(/^[^:]+:/, "")} → ${a.to} ${a.endpoint ?? "(sin endpoint)"} ${a.origin}`);
    expect(calls.sort()).toEqual(["src/api.ts#L2 → svc-api svc-api:GET:/users/{id} parser", "src/api.ts#L3 → svc-api (sin endpoint) parser"]);
    const third = r.pending.find((p) => p.evidence.endsWith("#L1"))!;
    expect(third.candidates).toEqual([{ endpoint: null, to: "svc-api" }]);
    expect(third.reason).toMatch(/^host without a node: api\.tercero\.com .*loose label/);
  });
});

describe("guards: only what rejects requests", () => {
  const chains = (x: Extraction) => x.endpoints.map((e) => `${e.method} ${e.path}: ${(e.wraps ?? []).map((w) => `${w.name}(${w.role},${w.scope})`).join(" → ")}`).sort();
  const withEndpoints = (root: string, eps: Array<[string, string, string, number]>) => {
    const x = emptyExtraction("test");
    x.endpoints = eps.map(([method, path, file, line]): RawEndpoint => ({ package: "", method, path, file, line, request: null, response: null }));
    repoWrappers(readRepo(root), x);
    return chains(x);
  };

  it("Express: passport.initialize/session record identity, authorLoader is not auth, loginLimiter is a limit; requireAuth is a guard", async () => {
    const d = await temporal("express");
    await write(d, {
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
    const repo = readRepo(d);
    const x = tsParser.extract(repo) as Extraction;
    repoWrappers(repo, x);
    expect(chains(x)).toEqual([
      "GET /catalog: passport.initialize(middleware,global) → passport.session(middleware,global) → authorLoader(middleware,global) → loginLimiter(limit,global)",
      "GET /me: passport.initialize(middleware,global) → passport.session(middleware,global) → authorLoader(middleware,global) → loginLimiter(limit,global) → requireAuth(guard,path)",
    ]);
  });

  it("Django: AuthenticationMiddleware requires nothing; login_required does", async () => {
    const d = await temporal("django");
    await write(d, {
      "app/settings.py": ["MIDDLEWARE = [", '    "django.contrib.sessions.middleware.SessionMiddleware",', '    "django.contrib.auth.middleware.AuthenticationMiddleware",', "]", ""].join("\n"),
      "app/views.py": ["from django.contrib.auth.decorators import login_required", "", "def catalogo(request):", "    return None", "", "@login_required", "def perfil(request):", "    return None", ""].join("\n"),
    });
    expect(withEndpoints(d, [["GET", "/catalog", "app/views.py", 3], ["GET", "/perfil", "app/views.py", 7]])).toEqual([
      "GET /catalog: SessionMiddleware(middleware,global) → AuthenticationMiddleware(middleware,global)",
      "GET /perfil: SessionMiddleware(middleware,global) → AuthenticationMiddleware(middleware,global) → login_required(guard,path)",
    ]);
  });

  it("ASP.NET: UseAuthentication/UseAuthorization without [Authorize] or a default policy are not guards; [Authorize] is", async () => {
    const d = await temporal("aspnet");
    await write(d, {
      "src/Program.cs": ["var app = WebApplication.CreateBuilder(args).Build();", "app.UseAuthentication();", "app.UseAuthorization();", 'app.MapGet("/publico", () => Results.Ok());', "app.Run();", ""].join("\n"),
      "src/CuentaController.cs": ["[ApiController]", "[Authorize]", "public class CuentaController : ControllerBase", "{", '    [HttpGet("/cuenta")]', "    public IActionResult Ver() => Ok();", "}", ""].join("\n"),
    });
    expect(withEndpoints(d, [["GET", "/publico", "src/Program.cs", 4], ["GET", "/cuenta", "src/CuentaController.cs", 5]])).toEqual([
      "GET /cuenta: Authentication(middleware,global) → Authorization(middleware,global) → Authorize(guard,class)",
      "GET /publico: Authentication(middleware,global) → Authorization(middleware,global)",
    ]);
  });

  it.each([
    ["el guard global lee la marca (`reflector.getAllAndOverride(IS_PUBLIC_KEY, …)`): @Public() lo saca", true],
    ["el guard global no la lee: @Public() no lo saca (Nest no apaga guards por su cuenta)", false],
  ])("Nest (dec. 279): %s; @UseGuards(AuthGuard) is a guard", async (_t, reads) => {
    const d = await temporal(`nest-${reads}`);
    await write(d, {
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
        reads ? "export class JwtAuthGuard { constructor(private reflector: any) {} canActivate(ctx: any) { return this.reflector.getAllAndOverride(IS_PUBLIC_KEY, [ctx.getHandler()]) || false; } }" : "export class JwtAuthGuard { canActivate() { return false; } }",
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
    const repo = readRepo(d);
    const x = tsParser.extract(repo) as Extraction;
    repoWrappers(repo, x);
    expect(chains(x)).toEqual(["GET /salud/admin: JwtAuthGuard(guard,global) → AuthGuard(guard,path)", "GET /salud/detalle: JwtAuthGuard(guard,global)", reads ? "GET /salud: " : "GET /salud: JwtAuthGuard(guard,global)"]);
  });

  it("Spring: permitAll() routes do not carry the SecurityFilterChain's guard; authenticated() ones do", async () => {
    const d = await temporal("spring");
    const C = "src/main/java/app/SeguridadConfig.java";
    await write(d, {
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
    expect(withEndpoints(d, [["GET", "/public/users", "src/main/java/app/UsuariosController.java", 4], ["GET", "/users", "src/main/java/app/UsuariosController.java", 6], ["GET", "/health", "src/main/java/app/UsuariosController.java", 6]])).toEqual([
      "GET /health: filterChain(middleware,global)",
      "GET /public/users: filterChain(middleware,global)",
      "GET /users: filterChain(guard,global)",
    ]);
  });
});

describe("file listing: git, no git, symlinks and files that are not parsed", () => {
  it("with git: a file ignored by .gitignore (with a token in a URL) does not reach the index; a new uncommitted one does", async () => {
    const d = await repoGit("ignorado", {
      ".gitignore": "src/local.ts\n",
      "package.json": '{ "name": "web" }\n',
      "src/api.ts": 'export const ok = () => fetch("/api/ok");\n',
      "src/local.ts": 'export const x = () => fetch("/api/x?token=abc123");\n',
    });
    await write(d, { "src/nuevo.ts": 'export const n = () => fetch("/api/nuevo");\n' });
    const repo = readRepo(d);
    expect(repo.files).toEqual([".gitignore", "package.json", "src/api.ts", "src/nuevo.ts"]);
    expect(repo.listing?.source).toBe("git");
    expect(repo.listing?.notices).toEqual([]);
    const brain = await temporal("brain-ignorado");
    const r = await index(d, brain, { allowNewRepo: true });
    expect(JSON.stringify(r)).not.toContain("token=abc123");
    expect(JSON.stringify(r)).not.toContain("src/local.ts");
    expect(r.listing).toBeUndefined();
  });

  it("with git in a subfolder of a monorepo: lists relative to the subfolder", async () => {
    const d = await repoGit("mono", { ".gitignore": "*.secreto.ts\n", "apps/web/package.json": '{ "name": "web" }\n', "apps/web/src/a.ts": "export const a = 1;\n", "apps/web/src/b.secreto.ts": "export const b = 1;\n", "apps/otra/x.ts": "" });
    expect(readRepo(join(d, "apps/web")).files).toEqual(["package.json", "src/a.ts"]);
  });

  it("without git: indexes by walking the disk, with the notice", async () => {
    const d = await temporal("sin-git");
    await write(d, { "package.json": '{ "name": "web" }\n', "src/api.ts": 'export const ok = () => fetch("/api/ok");\n' });
    const brain = await temporal("brain-sin-git");
    const r = await index(d, brain, { allowNewRepo: true });
    expect(r.files.files.map((a) => a.path)).toContain("src/api.ts");
    expect(r.listing?.source).toBe("disk");
    expect(r.listing?.notices[0]).toMatch(/^not a git repo: the disk was listed, including files \.gitignore would ignore$/);
    const written = await writeIndex(brain, r);
    expect(written).toContain(`_build/listing/${r.repo}.json`);
  });

  it("a looping symlink (with and without git) does not break the index and is reported", async () => {
    const d = await temporal("bucle");
    await write(d, { "package.json": '{ "name": "web" }\n', "src/api.ts": "export const a = 1;\n" });
    await symlink(".", join(d, "src/loop"));
    await symlink("../afuera-no-existe", join(d, "src/roto"));
    const repo = readRepo(d);
    expect(repo.files).toEqual(["package.json", "src/api.ts"]);
    expect(repo.listing?.omitted.symlinks).toEqual(["src/loop", "src/roto"]);
    const brain = await temporal("brain-bucle");
    await expect(index(d, brain, { allowNewRepo: true })).resolves.toBeTruthy();

    const g = await repoGit("bucle-git", { "package.json": '{ "name": "web" }\n', "src/api.ts": "export const a = 1;\n" });
    await symlink(".", join(g, "src/loop"));
    git(g, "add", "-A");
    git(g, "commit", "-q", "-m", "enlace");
    const rg = readRepo(g);
    expect(rg.files).toEqual(["package.json", "src/api.ts"]);
    expect(rg.listing?.omitted.symlinks).toEqual(["src/loop"]);
  });

  it("a large minified file and a bundled one are not parsed (notice with the list) and the rest of the repo is indexed; skipped generic folders are counted", async () => {
    const huge = 'fetch("/a");'.repeat(150_000); // ~1.8 MB on one line
    const minified = "var a=1;".repeat(5_000); // 40 KB on one line
    const d = await repoGit("minificado", {
      "package.json": '{ "name": "web" }\n',
      "src/api.ts": 'export const ok = () => fetch("/api/ok");\n',
      "src/vendor.js": huge,
      "src/lib.js": minified,
      "public/app.min.js": "var b=2;\n",
      // At the package root `build/` is build output; deeper (`src/build/`) it is code (E-B2).
      "build/gen.js": "export const g = 1;\n",
      "src/build/gen.ts": "export const g = 1;\n",
    });
    const repo = readRepo(d);
    expect(repo.files).toEqual(["package.json", "src/api.ts", "src/build/gen.ts"]);
    expect(repo.listing?.omitted).toMatchObject({ large: ["src/vendor.js"], minified: ["public/app.min.js", "src/lib.js"], folders: [{ folder: "build", files: 1 }] });
    const brain = await temporal("brain-minificado");
    const r = await index(d, brain, { allowNewRepo: true });
    expect(r.files.files.map((a) => a.path)).toContain("src/api.ts");
    expect(r.listing?.notices.join("\n")).toMatch(/1 files larger than the size cap .*src\/vendor\.js[^]*2 minified or bundled files were not parsed: public\/app\.min\.js, src\/lib\.js[^]*1 folders with generic build\/dependency names were skipped \(1 files\)/);
  });
});
