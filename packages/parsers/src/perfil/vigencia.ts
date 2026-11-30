import { cmp } from "@flowbrain/core";
import { dependenciasPorCarpeta } from "../efectos.js";
import type { Extraccion, RepoFuente } from "../tipos.js";
import type { CapasDelPerfil, InformeRegla } from "./aplicar.js";
import type { Perfil } from "./formato.js";

/**
 * ¿El perfil quedó viejo? (dec. 287). Se comprueba en cada corrida, sin modelo, con lo que el perfil dice de su
 * estudio y con lo que pasó al aplicarlo: reglas que dejaron de coincidir, archivos de código que ni la base ni
 * ninguna regla cubren, dependencias del manifiesto que el perfil no contempla y caída de la cobertura. El perfil
 * nunca se regenera solo: se dice qué parte hay que volver a estudiar.
 */

/** Archivos de código, en cualquier lenguaje (los que alguien tendría que leer para entender el sistema). */
export const ES_CODIGO = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|vue|svelte|astro|py|go|java|kt|kts|scala|groovy|cs|fs|vb|rb|php|swift|dart|rs|ex|exs|erl|clj|c|cc|cpp|h|hpp|m|mm|lua|pl|r|jl|elm|hs|ml)$/i;

export interface CoberturaPerfil {
  /** Archivos de código del repo (sin tests). */
  archivos: number;
  /** Los que lee un parser o la base, o nombra una regla del perfil. */
  cubiertos: number;
  fraccion: number;
  /** Los que nadie cubre, completos. */
  sinCubrir: string[];
}

export interface Vigencia {
  vigente: boolean;
  /** Por qué no (frases, en inglés como el resto de los avisos). */
  motivos: string[];
  /** Qué parte del repo hay que volver a estudiar y por qué. */
  reestudiar: Array<{ parte: string; porque: string }>;
  reglasSinCoincidencias: string[];
  reglasQueCayeron: Array<{ id: string; antes: number; ahora: number }>;
  dependenciasNuevas: string[];
}

export function coberturaDelRepo(repo: RepoFuente, x: Extraccion, reglas: InformeRegla[], capas: CapasDelPerfil, esTest: (r: string) => boolean): CoberturaPerfil {
  const codigo = repo.archivos.filter((a) => ES_CODIGO.test(a) && !a.endsWith(".d.ts") && !esTest(a));
  // Un archivo que un parser o la base leyó está cubierto aunque no declare símbolos (un `main` de nivel de archivo).
  const leidos = new Set(x.archivos.map((a) => a.ruta));
  const nombrados = new Set<string>([...Object.keys(capas.archivos), ...Object.keys(capas.simbolos).map((k) => k.slice(0, k.indexOf("#")))]);
  for (const r of reglas) for (const e of r.evidencia) nombrados.add(e.replace(/#L\d+$/, ""));
  const sinCubrir = codigo.filter((a) => !leidos.has(a) && !nombrados.has(a)).sort(cmp);
  return { archivos: codigo.length, cubiertos: codigo.length - sinCubrir.length, fraccion: codigo.length ? Math.round(((codigo.length - sinCubrir.length) / codigo.length) * 1000) / 1000 : 1, sinCubrir };
}

/** Todas las dependencias de los manifiestos del repo, en minúsculas. */
export const dependenciasDelRepo = (repo: RepoFuente) => [...new Set([...dependenciasPorCarpeta(repo).values()].flatMap((s) => [...s]))].sort(cmp);

/** Agrupa archivos por carpeta (la de dos niveles), para decir qué estudiar sin listar uno por uno en el motivo. */
function carpetas(archivos: string[]): Array<[string, number]> {
  const m = new Map<string, number>();
  for (const a of archivos) {
    // La carpeta de hasta dos niveles (`src/api`): agrupa, no recorta (cada archivo cuenta).
    const d = a.split("/");
    const p = d.length > 2 ? `${d[0]}/${d[1]}` : d.length === 2 ? d[0]! : ".";
    m.set(p, (m.get(p) ?? 0) + 1);
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1] || cmp(a[0], b[0]));
}

export function vigenciaDelPerfil(perfil: Perfil, reglas: InformeRegla[], cobertura: CoberturaPerfil, deps: string[], anterior: Array<{ id: string; coincidencias: number }> | null): Vigencia {
  const propias = reglas.filter((r) => r.origen === "perfil");
  const motivos: string[] = [];
  const reestudiar: Vigencia["reestudiar"] = [];
  const sinCoincidencias = propias.filter((r) => r.estado === "sin_coincidencias").map((r) => r.id);
  for (const id of sinCoincidencias) reestudiar.push({ parte: `rule ${id}`, porque: "it matches nothing in the code" });
  const previas = new Map((anterior ?? []).map((r) => [r.id, r.coincidencias]));
  const cayeron = propias.flatMap((r) => {
    const antes = previas.get(r.id);
    // Cayó si ahora coincide con menos de la mitad que en la corrida anterior (o con nada).
    return antes !== undefined && antes > 0 && r.coincidencias < antes / 2 ? [{ id: r.id, antes, ahora: r.coincidencias }] : [];
  });
  for (const c of cayeron) if (!sinCoincidencias.includes(c.id)) reestudiar.push({ parte: `rule ${c.id}`, porque: `it matched ${c.antes} places in the previous run and now ${c.ahora}` });
  if (sinCoincidencias.length) motivos.push(`${sinCoincidencias.length} profile rules match nothing: ${sinCoincidencias.join(", ")}`);
  if (cayeron.length) motivos.push(`${cayeron.length} profile rules match far less than in the previous run: ${cayeron.map((c) => `${c.id} ${c.antes}→${c.ahora}`).join(", ")}`);
  const conocidas = perfil.estudio?.dependencias?.map((d) => d.toLowerCase());
  const nuevas = conocidas ? deps.filter((d) => !conocidas.includes(d)) : [];
  if (nuevas.length) {
    motivos.push(`${nuevas.length} dependencies in the manifests that the profile does not consider: ${nuevas.join(", ")}`);
    reestudiar.push({ parte: `dependencies ${nuevas.join(", ")}`, porque: "they are new since the profile was written: they may bring endpoints, queues, data access or guards the rules don't know" });
  }
  if (!conocidas) motivos.push("the profile does not say which dependencies it considers (`estudio.dependencias`): new ones can't be detected");
  const antes = perfil.estudio?.cobertura;
  if (antes !== undefined && cobertura.fraccion < antes - 0.05) {
    motivos.push(`coverage fell from ${Math.round(antes * 100)}% to ${Math.round(cobertura.fraccion * 100)}% of the code files`);
  }
  if (cobertura.sinCubrir.length && (antes === undefined || cobertura.fraccion < antes - 0.05 || (perfil.estudio?.archivos !== undefined && cobertura.archivos > perfil.estudio.archivos))) {
    for (const [c, n] of carpetas(cobertura.sinCubrir)) reestudiar.push({ parte: `folder ${c}`, porque: `${n} code files no parser and no rule covers` });
  }
  return { vigente: motivos.length === 0 || (motivos.length === 1 && !conocidas), motivos, reestudiar, reglasSinCoincidencias: sinCoincidencias, reglasQueCayeron: cayeron, dependenciasNuevas: nuevas };
}
