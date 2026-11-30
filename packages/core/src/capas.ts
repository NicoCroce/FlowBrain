/**
 * La capa de arquitectura de una pieza de código (dec. 280): controlador o ruta (`entrada`), servicio o caso de uso
 * (`logica`), entidad o tipo (`dominio`), repositorio o adaptador (`datos`), componente de interfaz (`interfaz`). No es
 * la profundidad (cuántas llamadas hay desde el inicio de la pregunta): son dos ejes distintos con nombres distintos.
 *
 * Hay un solo punto de entrada, `capaDe(archivo, simbolo?)`. Primero pregunta a las fuentes del proyecto registradas
 * (`registrarFuenteDeCapas`: el perfil del proyecto de la fase 3, dec. 261, que declara las capas propias de cada
 * repo); si ninguna responde, sale de la convención de nombres (`capaPorConvencion`: sufijo del archivo y, si no, la
 * carpeta más profunda que coincida). Lo que no se puede determinar queda `sin_capa`, a la vista y contado en la
 * fidelidad: nunca se mete a la fuerza en una capa.
 */
export type Capa = "entrada" | "logica" | "dominio" | "datos" | "interfaz" | "sin_capa";
/** En el orden del flujo: de la interfaz y la entrada hacia los datos. `sin_capa` al final. */
export const CAPAS: readonly Capa[] = ["interfaz", "entrada", "logica", "dominio", "datos", "sin_capa"];
export const SIN_CAPA: Capa = "sin_capa";
/** Nombres en inglés para las respuestas del MCP y la CLI (las claves son las de `Capa`). */
export const CAPA_TXT: Record<Capa, string> = {
  interfaz: "interface (components, views)",
  entrada: "entry (controllers, routes, resolvers)",
  logica: "logic (services, use cases, handlers)",
  dominio: "domain (entities, models, types)",
  datos: "data (repositories, clients, adapters)",
  sin_capa: "no layer (could not be determined)",
};

const SUFIJOS: Array<[RegExp, Capa]> = [
  [/[.-](controller|resolver|routes?|router|gateway)\.[^.]+$|Controller\.php$|(^|\/)route\.[cm]?[jt]sx?$/i, "entrada"],
  [/[.-](service|use-?case|interactor|command|handler|saga|job|listener|action)\.[^.]+$|(Service|Action|Job|Listener)\.php$/i, "logica"],
  [/[.-](repository|repo|dao|sql|migration|client|adapter|api)\.[^.]+$|Repository\.php$/i, "datos"],
  [/[.-](entity|model|vo|value-object|aggregate|enum|types?)\.[^.]+$|(^|\/)(types?|models?|entities)\.[^./]+$/i, "dominio"],
  [/\.(tsx|jsx|vue|svelte|blade\.php|twig)$/i, "interfaz"],
];
const CARPETAS: Array<[RegExp, Capa]> = [
  [/^(controllers?|routes?|resolvers?|endpoints?)$/i, "entrada"],
  [/^(services?|application|use-?cases?|usecases|actions|commands|queries|hooks|store|stores|slices|state|jobs|listeners)$/i, "logica"],
  [/^(domain|domains|entities|entity|models?|value-?objects?|types|enums)$/i, "dominio"],
  [/^(repositor(y|ies)|persistence|infrastructure|infra|db|database|migrations|dao|api|clients?|adapters|integrations|external)$/i, "datos"],
  [/^(components?|pages?|views?|screens?|ui|layouts?|templates|resources)$/i, "interfaz"],
];

/** La capa por convención de nombres, de una ruta relativa al repo (sin `repo:`). */
export function capaPorConvencion(ruta: string): Capa {
  for (const [re, c] of SUFIJOS) if (re.test(ruta)) return c;
  const carpetas = ruta.split("/").slice(0, -1).reverse();
  for (const d of carpetas) for (const [re, c] of CARPETAS) if (re.test(d)) return c;
  return SIN_CAPA;
}

/** Una pieza de código por la que se pregunta la capa. `repo` es null si quien pregunta no lo sabe. */
export interface PiezaDeCodigo {
  repo: string | null;
  ruta: string;
  simbolo?: string | undefined;
}

/**
 * Una fuente de capas propia del proyecto. Responde la capa de una pieza, o `undefined` si no dice nada de ella (y
 * entonces se pregunta a la siguiente, y al final a la convención). `null` o `sin_capa` es una respuesta: «esta pieza
 * no tiene capa».
 */
export interface FuenteDeCapas {
  /** Quién la declara (`perfil`, el nombre de un archivo…): sale en `origenDeCapa`. */
  nombre: string;
  capa(pieza: PiezaDeCodigo): Capa | null | undefined;
}

const fuentes: FuenteDeCapas[] = [];

/** Registra una fuente de capas del proyecto (va antes que las ya registradas). Devuelve cómo quitarla. */
export function registrarFuenteDeCapas(f: FuenteDeCapas): () => void {
  fuentes.unshift(f);
  return () => {
    const i = fuentes.indexOf(f);
    if (i >= 0) fuentes.splice(i, 1);
  };
}

function pieza(archivo: string, simbolo?: string): PiezaDeCodigo {
  // `repo:ruta` o solo `ruta`: un repo no lleva `/` y una ruta relativa no lleva `:` antes de la primera `/`.
  const i = archivo.indexOf(":"), b = archivo.indexOf("/");
  const conRepo = i > 0 && (b < 0 || i < b);
  return { repo: conRepo ? archivo.slice(0, i) : null, ruta: conRepo ? archivo.slice(i + 1) : archivo, ...(simbolo ? { simbolo } : {}) };
}

/** De dónde sale la capa de una pieza: el nombre de la fuente del proyecto que respondió, o `convencion`. */
export function origenDeCapa(archivo: string, simbolo?: string): string {
  const p = pieza(archivo, simbolo);
  for (const f of fuentes) if (f.capa(p) !== undefined) return f.nombre;
  return "convencion";
}

/**
 * El punto de entrada único: la capa de un archivo (`repo:ruta` o `ruta`) o de un símbolo suyo. Primero las fuentes
 * del proyecto; si ninguna responde, la convención de nombres; si tampoco, `sin_capa`.
 */
export function capaDe(archivo: string, simbolo?: string): Capa {
  const p = pieza(archivo, simbolo);
  for (const f of fuentes) {
    const c = f.capa(p);
    if (c === undefined) continue;
    return c === null || !CAPAS.includes(c) ? SIN_CAPA : c;
  }
  return capaPorConvencion(p.ruta);
}

/** Cuenta por capa, en el orden de `CAPAS` y solo las que aparecen. */
export function contarPorCapa(capas: Iterable<Capa>): Partial<Record<Capa, number>> {
  const m = new Map<Capa, number>();
  for (const c of capas) m.set(c, (m.get(c) ?? 0) + 1);
  const out: Partial<Record<Capa, number>> = {};
  for (const c of CAPAS) if (m.has(c)) out[c] = m.get(c)!;
  return out;
}

/** Capas que declara el perfil de cada repo (dec. 285), tal como quedaron en `_build/files/<repo>.json` (`capas`). */
const capasDelPerfil = new Map<string, { archivos: Record<string, Capa>; simbolos: Record<string, Capa> }>();
let quitarFuenteDelPerfil: (() => void) | null = null;

/**
 * Registra (o, con `undefined`, olvida) las capas que el perfil del proyecto declara para un repo. Las lee una sola
 * fuente, `perfil`, que va antes que la convención: una pieza que el perfil no nombra sigue por convención.
 */
export function registrarCapasDelPerfil(repo: string, capas: { archivos: Record<string, Capa>; simbolos: Record<string, Capa> } | undefined): void {
  if (capas && (Object.keys(capas.archivos).length || Object.keys(capas.simbolos).length)) capasDelPerfil.set(repo, capas);
  else capasDelPerfil.delete(repo);
  if (capasDelPerfil.size && !quitarFuenteDelPerfil) {
    quitarFuenteDelPerfil = registrarFuenteDeCapas({
      nombre: "perfil",
      capa: (p) => {
        const repos = p.repo ? [p.repo] : [...capasDelPerfil.keys()];
        for (const r of repos) {
          const c = capasDelPerfil.get(r);
          if (!c) continue;
          const s = p.simbolo ? c.simbolos[`${p.ruta}#${p.simbolo}`] : undefined;
          if (s) return s;
          if (c.archivos[p.ruta]) return c.archivos[p.ruta];
        }
        return undefined;
      },
    });
  } else if (!capasDelPerfil.size && quitarFuenteDelPerfil) {
    quitarFuenteDelPerfil();
    quitarFuenteDelPerfil = null;
  }
}
