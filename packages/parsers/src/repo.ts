import { execFileSync } from "node:child_process";
import { closeSync, existsSync, lstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync, type Stats } from "node:fs";
import { join, resolve, sep } from "node:path";
import { cmp } from "@flowbrain/core";
import type { ListadoRepo, RepoFuente } from "./tipos.js";

/** Carpetas que nunca son código del proyecto: dependencias, salidas de build, cachés. La usan el indexador y la detección de repos. */
export const IGNORAR = new Set(["node_modules", ".git", "dist", "build", ".next", ".nuxt", ".svelte-kit", ".dart_tool", ".gradle", "target", "bin", "obj", "Pods", "__pycache__", ".venv", "venv", ".mypy_cache", ".pytest_cache", "out", "coverage", "vendor", ".turbo", ".cache", "var", "tmp", ".flowbrain"]);
/**
 * De `IGNORAR`, los nombres genéricos que también pueden ser código del proyecto (`src/build/`, `internal/out/`, un
 * `bin/` con scripts). En un repo git se saltean solo en la raíz de un paquete (la carpeta de un manifiesto, o la raíz
 * del repo), donde las deja el build; más adentro (`src/build/x.ts`) son código. Sin git, en cualquier nivel. Lo
 * salteado se cuenta y se avisa (`coverage`).
 */
export const IGNORAR_GENERICAS = new Set(["build", "target", "bin", "obj", "out", "coverage", "vendor", "var", "tmp"]);

/** Tope por archivo de código: uno más grande es generado o empaquetado; no se parsea y se avisa. */
export const MAX_BYTES_CODIGO = 1_000_000;
/** Tope por archivo de especificación o datos que lee un parser (OpenAPI, SQL, YAML de infraestructura…). */
export const MAX_BYTES_DATOS = 8_000_000;
/** Una línea más larga que esto es de código minificado o empaquetado. */
export const LINEA_MINIFICADA = 2_000;
const ES_CODIGO = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|php|py|rb|go|java|kts?|cs|scala|swift|dart|rs|exs?|erl|clj|groovy|c|h|cc|cpp|hpp|m|mm|lua|pl|css|scss|sass|less)$/i;
const ES_DATOS = /\.(?:json|ya?ml|xml|sql|graphql|gql|proto|prisma|tf|hcl|toml)$/i;
/** Donde se busca minificado: lo que se empaqueta (JavaScript y estilos). */
const SE_MINIFICA = /\.(?:[cm]?[jt]sx?|css)$/i;
/** Con nombre de empaquetado (`app.min.js`, `vendor.bundle.js`): minificado sin leerlo. */
const NOMBRE_MINIFICADO = /\.(?:min|bundle)\.(?:[cm]?js|css)$/i;
/** Desde este tamaño se mira si está minificado (uno chico no le cuesta nada al parser). */
const MIRAR_MINIFICADO_DESDE = 16_000;
/** Los lockfiles no los parsea nadie: no cuentan para el tope. */
const ES_LOCK = /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|composer\.lock|Cargo\.lock|poetry\.lock|Gemfile\.lock|go\.sum|Podfile\.lock|pubspec\.lock|mix\.lock|packages\.lock\.json|gradle\.lockfile)$/;
/** Nombres con espacios, `#` o `:` no se pueden citar como evidencia (`repo:ruta#Ln`): se omiten (y se avisa). */
const NO_CITABLE = /[\s#:]/;

/** Manifiestos de JavaScript y PHP: marcan una app aunque no tenga código reconocido (lo que siempre se hizo). */
const MANIFIESTO_JS_PHP = /(^|\/)(package|composer)\.json$/;
/**
 * Manifiestos de cualquier otro ecosistema: marcan una app candidata, que queda como servicio solo si el índice le
 * encuentra algo (endpoints, llamadas, pantallas, tablas o eventos). Así un `requirements.txt` de unos scripts no
 * inventa un servicio.
 */
export const MANIFIESTO_OTRO = /(^|\/)(go\.mod|pyproject\.toml|requirements\.txt|setup\.py|Pipfile|pom\.xml|build\.gradle(\.kts)?|Gemfile|[^/]+\.csproj|pubspec\.yaml|Package\.swift|Cargo\.toml|mix\.exs)$/;

/** Lo que omitió el listado, mientras se arma. */
interface Omitidos {
  carpetas: Map<string, number>;
  nombres: string[];
  symlinks: string[];
  grandes: string[];
  minificados: string[];
}

/**
 * Archivos del repo según git: lo versionado y lo nuevo que `.gitignore` no ignora (`git ls-files -co
 * --exclude-standard`), relativos a la carpeta (que puede ser una subcarpeta de un monorepo). `null` si no es un repo
 * git o git no está.
 */
function listarConGit(abs: string): string[] | null {
  try {
    const salida = execFileSync("git", ["ls-files", "-z", "-c", "-o", "--exclude-standard"], { cwd: abs, encoding: "utf8", maxBuffer: 1 << 30, stdio: ["ignore", "pipe", "ignore"] });
    return [...new Set(salida.split("\0").filter(Boolean))];
  } catch {
    return null;
  }
}

/**
 * Cuántos archivos de la carpeta tienen cambios sin commitear (modificados, nuevos sin ignorar, borrados), según
 * `git status --porcelain`. 0 si no es un repo git o git falla: no se sabe, y no se avisa de más.
 */
export function cambiosSinCommitear(abs: string): number {
  try {
    const salida = execFileSync("git", ["status", "--porcelain", "-z", "--", "."], { cwd: abs, encoding: "utf8", maxBuffer: 1 << 30, stdio: ["ignore", "pipe", "ignore"] });
    let n = 0;
    const partes = salida.split("\0");
    for (let i = 0; i < partes.length; i++) {
      const p = partes[i]!;
      if (!p) continue;
      n++;
      // Un renombre o una copia (`R  nuevo\0viejo`) trae la ruta de origen en la entrada siguiente: no es otro archivo.
      if (p[0] === "R" || p[0] === "C") i++;
    }
    return n;
  } catch {
    return 0;
  }
}

/** ¿`p` queda dentro de `raiz` (ya resueltas)? */
const adentro = (raiz: string, p: string) => p === raiz || p.startsWith(raiz.endsWith(sep) ? raiz : raiz + sep);

/** Clasifica una entrada que es un enlace simbólico: un archivo dentro del repo se lista; lo demás se omite y se avisa. */
function destinoDeSymlink(absReal: string, ruta: string): Stats | null {
  try {
    const real = realpathSync(ruta);
    const st = statSync(real);
    return st.isFile() && adentro(absReal, real) ? st : null;
  } catch {
    // Roto o en bucle (ELOOP): nunca tira el índice.
    return null;
  }
}

/**
 * Recorre el disco cuando la carpeta no es un repo git: con `lstat` (un enlace a una carpeta no se sigue, así que un
 * bucle no puede colgarlo ni salir del repo), salteando `IGNORAR` y los repos anidados.
 */
function recorrerDisco(abs: string, absReal: string, om: Omitidos): Array<[string, Stats]> {
  const out: Array<[string, Stats]> = [];
  const recorrer = (rel: string) => {
    let entradas: string[];
    try {
      entradas = readdirSync(join(abs, rel)).sort(cmp);
    } catch {
      return;
    }
    for (const n of entradas) {
      const r = rel ? `${rel}/${n}` : n;
      let st: Stats;
      try {
        st = lstatSync(join(abs, r));
      } catch {
        continue;
      }
      if (IGNORAR.has(n) && st.isDirectory()) {
        if (IGNORAR_GENERICAS.has(n)) om.carpetas.set(r, -1);
        continue;
      }
      if (IGNORAR.has(n)) continue;
      if (NO_CITABLE.test(n)) {
        om.nombres.push(r);
        continue;
      }
      if (st.isSymbolicLink()) {
        const destino = destinoDeSymlink(absReal, join(abs, r));
        if (destino) out.push([r, destino]);
        else om.symlinks.push(r);
        continue;
      }
      // Un repo dentro del repo (un clon, un submódulo) es otro repo: se indexa aparte, no dos veces.
      if (st.isDirectory()) {
        if (!existsSync(join(abs, r, ".git"))) recorrer(r);
      } else if (st.isFile()) out.push([r, st]);
    }
  };
  recorrer("");
  return out;
}

/** ¿El texto es de código minificado? La mitad o más de sus caracteres está en líneas de más de `LINEA_MINIFICADA`. */
function pareceMinificado(ruta: string, bytes: number): boolean {
  let fd: number | null = null;
  try {
    fd = openSync(ruta, "r");
    const buf = Buffer.alloc(bytes);
    readSync(fd, buf, 0, bytes, 0);
    const texto = buf.toString("utf8");
    let largas = 0;
    let inicio = 0;
    while (inicio <= texto.length) {
      let fin = texto.indexOf("\n", inicio);
      if (fin < 0) fin = texto.length;
      // Larga y con forma de código (`;`, llaves, paréntesis seguidos): un texto o una imagen en base64 dentro de un
      // archivo escrito a mano no lo vuelven minificado.
      if (fin - inicio > LINEA_MINIFICADA && (texto.slice(inicio, fin).match(/[;{}()]/g)?.length ?? 0) * 50 >= fin - inicio) largas += fin - inicio;
      inicio = fin + 1;
    }
    return largas * 2 >= texto.length;
  } catch {
    return false;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/** Avisos legibles del listado: qué no se leyó y por qué, con el total. */
function avisosDe(fuente: ListadoRepo["fuente"], om: ListadoRepo["omitidos"], motivoDisco: string | null): string[] {
  const ej = (xs: string[]) => xs.slice(0, 5).join(", ") + (xs.length > 5 ? `, … (${xs.length - 5} more)` : "");
  const out: string[] = [];
  if (fuente === "disco") out.push(`${motivoDisco ?? "not a git repo"}: the disk was listed, including files .gitignore would ignore`);
  if (om.grandes.length) out.push(`${om.grandes.length} files larger than the size cap (${MAX_BYTES_CODIGO / 1e6} MB code, ${MAX_BYTES_DATOS / 1e6} MB data) were not parsed: ${ej(om.grandes)}`);
  if (om.minificados.length) out.push(`${om.minificados.length} minified or bundled files were not parsed: ${ej(om.minificados)}`);
  if (om.carpetas.length) {
    const archivos = om.carpetas.reduce((s, c) => s + (c.archivos ?? 0), 0);
    out.push(`${om.carpetas.length} folders with generic build/dependency names were skipped${archivos ? ` (${archivos} files)` : ""}; if any is project code, index it with an extractor: ${ej(om.carpetas.map((c) => `${c.carpeta}/`))}`);
  }
  if (om.nombres.length) out.push(`${om.nombres.length} files or folders with spaces, # or : in the name were skipped (they cannot be cited as evidence): ${ej(om.nombres)}`);
  if (om.symlinks.length) out.push(`${om.symlinks.length} symbolic links were not followed (to a folder, out of the repo, broken or in a loop): ${ej(om.symlinks)}`);
  return out;
}

/**
 * Lista el repo de forma determinística (orden por code units, sin depender del filesystem). Con git, lo que git
 * conoce y no ignora; sin git, el disco (y se avisa). Omite dependencias y salidas de build (`IGNORAR`), archivos
 * demasiado grandes o minificados y enlaces que salen del repo: todo lo omitido queda en `listado`, con el total.
 */
export function leerRepo(raiz: string): RepoFuente {
  const abs = resolve(raiz);
  let absReal = abs;
  try {
    absReal = realpathSync(abs);
  } catch {
    // La carpeta no existe: el listado queda vacío.
  }
  const om: Omitidos = { carpetas: new Map(), nombres: [], symlinks: [], grandes: [], minificados: [] };
  let entradas: Array<[string, Stats]>;
  let fuente: ListadoRepo["fuente"] = "git";
  let motivoDisco: string | null = null;
  const deGit = existsSync(abs) ? listarConGit(abs) : null;
  if (deGit && deGit.length) {
    entradas = [];
    const repoAnidado = new Map<string, boolean>();
    // Raíces de paquete: la del repo y cada carpeta con un manifiesto. Ahí un `build/` o un `out/` es salida del build.
    const raicesDePaquete = new Set([""]);
    for (const r of deGit) if (MANIFIESTO_JS_PHP.test(r) || MANIFIESTO_OTRO.test(r)) raicesDePaquete.add(r.includes("/") ? r.slice(0, r.lastIndexOf("/")) : "");
    for (const r of deGit) {
      // Un repo anidado sin registrar sale como carpeta (`sub/`): es otro repo.
      if (r.endsWith("/")) continue;
      const partes = r.split("/");
      const ignorada = partes.slice(0, -1).findIndex((p, i) => IGNORAR.has(p) && (!IGNORAR_GENERICAS.has(p) || raicesDePaquete.has(partes.slice(0, i).join("/"))));
      if (ignorada >= 0) {
        const carpeta = partes.slice(0, ignorada + 1).join("/");
        if (IGNORAR_GENERICAS.has(partes[ignorada]!)) om.carpetas.set(carpeta, (om.carpetas.get(carpeta) ?? 0) + 1);
        continue;
      }
      if (IGNORAR.has(partes[partes.length - 1]!)) continue;
      const malNombre = partes.findIndex((p) => NO_CITABLE.test(p));
      if (malNombre >= 0) {
        const n = partes.slice(0, malNombre + 1).join("/");
        if (!om.nombres.includes(n)) om.nombres.push(n);
        continue;
      }
      // Un archivo dentro de un repo anidado registrado como submódulo no aparece; uno sin registrar con su `.git` tampoco.
      const dentroDeAnidado = partes.slice(0, -1).some((_, i) => {
        const c = partes.slice(0, i + 1).join("/");
        if (!repoAnidado.has(c)) repoAnidado.set(c, existsSync(join(abs, c, ".git")));
        return repoAnidado.get(c)!;
      });
      if (dentroDeAnidado) continue;
      let st: Stats;
      try {
        st = lstatSync(join(abs, r));
      } catch {
        continue; // Versionado pero borrado del disco.
      }
      if (st.isSymbolicLink()) {
        const destino = destinoDeSymlink(absReal, join(abs, r));
        if (destino) entradas.push([r, destino]);
        else om.symlinks.push(r);
      } else if (st.isFile()) entradas.push([r, st]);
    }
  } else {
    fuente = "disco";
    motivoDisco = deGit ? "git lists no files in this folder (ignored by the enclosing repo, or empty)" : null;
    entradas = recorrerDisco(abs, absReal, om);
  }

  const archivos: string[] = [];
  for (const [r, st] of entradas) {
    if (!ES_LOCK.test(r) && (ES_CODIGO.test(r) || ES_DATOS.test(r))) {
      if (st.size > (ES_CODIGO.test(r) ? MAX_BYTES_CODIGO : MAX_BYTES_DATOS)) {
        om.grandes.push(r);
        continue;
      }
      if (SE_MINIFICA.test(r) && (NOMBRE_MINIFICADO.test(r) || (st.size >= MIRAR_MINIFICADO_DESDE && pareceMinificado(join(abs, r), st.size)))) {
        om.minificados.push(r);
        continue;
      }
    }
    archivos.push(r);
  }
  archivos.sort(cmp);

  const omitidos: ListadoRepo["omitidos"] = {
    carpetas: [...om.carpetas].sort(([a], [b]) => cmp(a, b)).map(([carpeta, n]) => ({ carpeta, ...(n >= 0 ? { archivos: n } : {}) })),
    nombres: om.nombres.sort(cmp),
    symlinks: om.symlinks.sort(cmp),
    grandes: om.grandes.sort(cmp),
    minificados: om.minificados.sort(cmp),
  };
  const listado: ListadoRepo = { fuente, omitidos, avisos: avisosDe(fuente, omitidos, motivoDisco) };

  const carpeta = (a: string) => (a.includes("/") ? a.slice(0, a.lastIndexOf("/")) : "");
  const conManifiesto = archivos.filter((a) => MANIFIESTO_JS_PHP.test(a)).map(carpeta);
  const candidatos = [...new Set(archivos.filter((a) => MANIFIESTO_OTRO.test(a)).map(carpeta))].filter((c) => !conManifiesto.includes(c)).sort(cmp);
  const raizEsWorkspace =
    archivos.includes("pnpm-workspace.yaml") ||
    archivos.includes("lerna.json") ||
    (archivos.includes("package.json") && /"workspaces"\s*:/.test(readFileSync(join(abs, "package.json"), "utf8")));
  let paquetes = [...new Set(conManifiesto)].sort(cmp);
  if (raizEsWorkspace && paquetes.some((p) => p !== "")) paquetes = paquetes.filter((p) => p !== "");
  if (candidatos.length) paquetes = [...new Set([...paquetes, ...candidatos])].sort(cmp);
  if (paquetes.length === 0) paquetes = [""];
  return { raiz: abs, archivos, paquetes, ...(candidatos.length ? { candidatos } : {}), listado };
}

/**
 * Deja como paquetes los que importan: los de JavaScript y PHP siempre; los candidatos de otros ecosistemas y la raíz
 * del repo, solo si el índice les encontró algo. Así un back en Go en la raíz de un repo que también tiene `web/` con
 * su `package.json` no se pierde, y una carpeta de scripts no se vuelve un servicio.
 */
export function podarPaquetes(repo: RepoFuente, conDatos: Set<string>): RepoFuente {
  const candidatos = new Set(repo.candidatos ?? []);
  let paquetes = repo.paquetes.filter((p) => !candidatos.has(p) || conDatos.has(p));
  if (conDatos.has("") && !paquetes.includes("")) paquetes = ["", ...paquetes];
  if (!paquetes.length) paquetes = [""];
  return { ...repo, paquetes };
}
