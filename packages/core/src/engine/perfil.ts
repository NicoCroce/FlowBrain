import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { cmp } from "../canonical.js";

/**
 * Lo que deja el perfil de cada repo en `_build/profile/<repo>.json` (dec. 285-287), como lo lee el motor: reglas con
 * sus coincidencias, la cobertura del código y la vigencia. Lo escribe `packages/parsers/src/perfil`.
 */
export interface InformePerfilBreve {
  repo: string;
  archivo: string | null;
  errores: string[];
  frameworks: string[];
  reglas: Array<{ id: string; tipo: string; origen: "perfil" | "parser"; fuente: string; coincidencias: number; aportes: number; confirma: number; evidencia: string[]; problemas: string[]; estado: "ok" | "sin_coincidencias" | "con_problemas" }>;
  cobertura: { archivos: number; cubiertos: number; fraccion: number; sinCubrir: string[] };
  vigencia: { vigente: boolean; motivos: string[]; reestudiar: Array<{ parte: string; porque: string }>; reglasSinCoincidencias: string[]; reglasQueCayeron: Array<{ id: string; antes: number; ahora: number }>; dependenciasNuevas: string[] } | null;
}

export const DIR_INFORMES_PERFIL = "_build/profile";

/** Los informes del perfil de todos los repos del cerebro (vacío si no hay). */
export async function leerInformesDePerfil(raiz: string): Promise<InformePerfilBreve[]> {
  const dir = join(raiz, DIR_INFORMES_PERFIL);
  const nombres = (await readdir(dir).catch(() => [] as string[])).filter((n) => n.endsWith(".json")).sort(cmp);
  const out: InformePerfilBreve[] = [];
  for (const n of nombres) {
    try {
      out.push(JSON.parse(await readFile(join(dir, n), "utf8")) as InformePerfilBreve);
    } catch {
      /* ilegible: se reescribe al reindexar */
    }
  }
  return out;
}

const pct = (f: number) => Math.round(f * 1000) / 10;

/** Avisos del perfil para `coverage`, `status`, la fidelidad y el MCP: qué está viejo, qué falla, qué no cubre nadie. */
export function avisosDelPerfil(informes: InformePerfilBreve[]): string[] {
  const out: string[] = [];
  for (const i of informes) {
    if (i.errores.length) out.push(`${i.repo}: the project profile ${i.archivo} has format errors and was NOT applied: ${i.errores.join("; ")}`);
    if (i.vigencia && !i.vigencia.vigente) {
      out.push(`${i.repo}: the project profile is out of date (${i.vigencia.motivos.join("; ")}). Study again: ${i.vigencia.reestudiar.map((r) => `${r.parte} (${r.porque})`).join("; ")}. It is never regenerated on its own: run /flowbrain-study for these parts`);
    }
    const conProblemas = i.reglas.filter((r) => r.origen === "perfil" && r.problemas.length);
    if (conProblemas.length) out.push(`${i.repo}: ${conProblemas.length} profile rules could not resolve everything they matched or contradict the parser: ${conProblemas.map((r) => `${r.id} (${r.problemas.length})`).join(", ")}; see \`coverage\` → perfil`);
    if (!i.archivo && i.cobertura.sinCubrir.length) {
      out.push(`${i.repo}: ${i.cobertura.sinCubrir.length} of ${i.cobertura.archivos} code files are read by no parser and named by no rule (${pct(i.cobertura.fraccion)}% covered): the repo has no project profile; write one with /flowbrain-study`);
    } else if (i.archivo && i.cobertura.sinCubrir.length) {
      out.push(`${i.repo}: ${i.cobertura.sinCubrir.length} of ${i.cobertura.archivos} code files are read by no parser and named by no profile rule`);
    }
  }
  return out;
}

/** El resumen del perfil por repo, sin la evidencia de cada coincidencia (está en `_build/profile/<repo>.json`). */
export function resumenDelPerfil(informes: InformePerfilBreve[]) {
  return informes.map((i) => ({
    repo: i.repo,
    perfil: i.archivo,
    ...(i.errores.length ? { errores: i.errores } : {}),
    ...(i.frameworks.length ? { frameworks: i.frameworks } : {}),
    ...(i.vigencia ? { vigente: i.vigencia.vigente, ...(i.vigencia.reestudiar.length ? { reestudiar: i.vigencia.reestudiar } : {}) } : {}),
    cobertura: { archivos: i.cobertura.archivos, cubiertos: i.cobertura.cubiertos, pct: pct(i.cobertura.fraccion), sinCubrir: i.cobertura.sinCubrir },
    reglas: i.reglas.map((r) => ({ id: r.id, tipo: r.tipo, origen: r.origen, estado: r.estado, coincidencias: r.coincidencias, aportes: r.aportes, confirma: r.confirma, ...(r.problemas.length ? { problemas: r.problemas } : {}) })),
  }));
}
