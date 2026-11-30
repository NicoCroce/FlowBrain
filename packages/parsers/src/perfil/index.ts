import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { leerBasePhp } from "../base/php.js";
import type { BaseArchivo } from "../base/tipos.js";
import { leerBaseTypescript } from "../base/typescript.js";
import type { Extraccion, RepoFuente } from "../tipos.js";
import { aplicarPerfiles, type CapasDelPerfil, type FuentePerfil, type InformeRegla } from "./aplicar.js";
import { leerPerfil, RUTA_INFORME_PERFIL } from "./formato.js";
import { frameworksDelRepo, montajesPython, rutasDjango, rutasRails } from "./incluidos.js";
import { coberturaDelRepo, dependenciasDelRepo, vigenciaDelPerfil, type CoberturaPerfil, type Vigencia } from "./vigencia.js";

export * from "./formato.js";
export { aplicarPerfiles, cumple, type InformeRegla, type FuentePerfil, type CapasDelPerfil } from "./aplicar.js";
export { FRAMEWORKS, frameworksDelRepo, montajesPython, rutasDjango, rutasRails } from "./incluidos.js";
export { coincide, evaluar } from "./plantilla.js";
export { coberturaDelRepo, vigenciaDelPerfil, ES_CODIGO, type Vigencia, type CoberturaPerfil } from "./vigencia.js";

/** Lo que deja el perfil de un repo en cada corrida (`_build/profile/<repo>.json`): lo leen `status`, `coverage`, la fidelidad y el MCP. */
export interface InformePerfil {
  repo: string;
  /** El perfil del proyecto (`profiles/<repo>.yaml`), o `null` si el repo no tiene. */
  archivo: string | null;
  /** Errores de formato: con errores, el perfil no se aplica. */
  errores: string[];
  /** Frameworks que FlowBrain reconoció solo (sus reglas salen con origen `parser`). */
  frameworks: string[];
  reglas: InformeRegla[];
  cobertura: CoberturaPerfil;
  /** `null` sin perfil del proyecto. */
  vigencia: Vigencia | null;
}

export interface PerfilEnCurso {
  capas: CapasDelPerfil;
  /** Aplica las reglas de envoltura (después de que el índice lee la del texto). */
  envolturas(): void;
  /** Cierra el informe con la extracción final (cobertura y vigencia). */
  informe(x: Extraccion, esTest: (r: string) => boolean): Promise<InformePerfil>;
}

/**
 * Aplica los frameworks reconocidos y el perfil del proyecto sobre la extracción (dec. 285-287). Va después de los
 * parsers y antes de los extractores (que pueden corregir lo que el perfil diga).
 */
export async function aplicarPerfilDelRepo(raizBrain: string, repoId: string, repo: RepoFuente, x: Extraccion): Promise<PerfilEnCurso> {
  const leido = await leerPerfil(raizBrain, repoId);
  const frameworks = frameworksDelRepo(repo);
  const fuentes: FuentePerfil[] = frameworks.map((f) => ({ fuente: f.nombre, origen: "parser" as const, perfil: f.perfil }));
  if (leido?.perfil) fuentes.push({ fuente: leido.ruta, origen: "perfil", perfil: leido.perfil });
  // La base de TS/JS y PHP solo hace falta si hay un perfil del proyecto (los frameworks incluidos son de otros lenguajes).
  const bases: BaseArchivo[] = [...(x.base ?? [])];
  if (leido?.perfil) {
    bases.push(...leerBaseTypescript(repo));
    if (repo.archivos.some((a) => a.endsWith(".php"))) bases.push(...(await leerBasePhp(repo)));
  }
  const r = aplicarPerfiles(repo, x, bases, fuentes);
  const rails = frameworks.some((f) => f.nombre === "rails-jobs") ? rutasRails(repo, x, bases) : null;
  if (rails) r.reglas.unshift(rails);
  const montajes = frameworks.some((f) => f.nombre === "fastapi" || f.nombre === "flask") ? montajesPython(repo, x, bases) : null;
  if (montajes) r.reglas.unshift(montajes);
  const django = frameworks.some((f) => f.nombre === "django") ? rutasDjango(repo, x, bases) : null;
  if (django) r.reglas.unshift(django);
  return {
    capas: r.capas,
    envolturas: r.envolturas,
    informe: async (xf, esTest) => {
      const cobertura = coberturaDelRepo(repo, xf, r.reglas, r.capas, esTest);
      let anterior: InformePerfil | null = null;
      try {
        anterior = JSON.parse(await readFile(join(raizBrain, RUTA_INFORME_PERFIL(repoId)), "utf8")) as InformePerfil;
      } catch {
        anterior = null;
      }
      return {
        repo: repoId,
        archivo: leido?.ruta ?? null,
        errores: leido?.errores ?? [],
        frameworks: frameworks.map((f) => f.nombre),
        reglas: r.reglas,
        cobertura,
        vigencia: leido?.perfil ? vigenciaDelPerfil(leido.perfil, r.reglas, cobertura, dependenciasDelRepo(repo), anterior?.reglas ?? null) : null,
      };
    },
  };
}
