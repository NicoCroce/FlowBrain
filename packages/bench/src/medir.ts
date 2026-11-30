import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileDir, simboloDeLinea, type EstructuraArchivo, type Graph } from "@flowbrain/core";
import { escribirIndex, indexar, type ResultadoIndex } from "@flowbrain/parsers";
import { normalizarPieza, normalizarRelacion, normalizarRuta, TIPOS, type TipoRelacion, type Verdad } from "./verdad.js";

/** Lo que FlowBrain afirma de un stack del banco, por tipo de relación, en la misma forma que la verdad. */
export type Afirmado = Record<TipoRelacion, Set<string>>;

const HTTP = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "ALL"]);
/** Un handler escrito en el lugar es un símbolo sintético `GET /x` (dec. 270): en la verdad se escribe `(en línea:Ln)`. */
const SINTETICO = /^[A-Z]+ \//;
const pagina = (id: string, tipo: string, extra: string[] = [], nombre = id) =>
  ["---", `id: ${id}`, `tipo: ${tipo}`, `nombre: ${nombre}`, `resumen: ${nombre}.`, ...extra, "---", `# ${nombre}`].join("\n") + "\n";
/** Id de la página de una tabla: `audit_log` → `tabla-audit-log` (los ids son slugs); el nombre queda como en el código. */
export const idTabla = (t: string) => `tabla-${t.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;

/** Arma un cerebro temporal con las páginas mínimas (repos, servicios, tablas), como lo dejaría `flowbrain install`. */
async function armarCerebro(dirStack: string, v: Verdad, conPerfil: boolean): Promise<string> {
  const brain = await mkdtemp(join(tmpdir(), `fb-banco-${v.stack.replace(/\W+/g, "-").toLowerCase()}-`));
  await mkdir(join(brain, "technology"), { recursive: true });
  await mkdir(join(brain, "product"), { recursive: true });
  for (const r of v.repos) {
    await writeFile(join(brain, "technology", `repo-${r.id}.md`), pagina(`repo-${r.id}`, "repo"));
    await writeFile(join(brain, "technology", `svc-${r.svc}.md`), pagina(`svc-${r.svc}`, "svc", [`vive_en: [repo-${r.id}]`]));
  }
  for (const t of v.tablas) await writeFile(join(brain, "technology", `${idTabla(t)}.md`), pagina(idTabla(t), "tabla", [], t));
  if (conPerfil) {
    const perfiles = await readdir(join(dirStack, "perfiles")).catch(() => [] as string[]);
    if (perfiles.length) await mkdir(join(brain, "profiles"), { recursive: true });
    for (const p of perfiles) await cp(join(dirStack, "perfiles", p), join(brain, "profiles", `repo-${p}`));
  }
  return brain;
}

/** ¿El stack trae un perfil del proyecto (`perfiles/<repo>.yaml`)? Entonces se mide también con perfil. */
export const tienePerfil = async (dirStack: string) => (await readdir(join(dirStack, "perfiles")).catch(() => [] as string[])).some((p) => p.endsWith(".yaml"));

export interface Medicion {
  afirmado: Afirmado;
  /** Cerebro temporal compilado (para el golden de punta a punta); se borra con `limpiar`. */
  brain: string;
  resultados: ResultadoIndex[];
  graph: Graph;
  limpiar: () => Promise<void>;
}

/** Indexa cada repo del stack (en orden), compila y extrae lo afirmado. */
export async function medirStack(dirStack: string, v: Verdad, opciones: { conPerfil?: boolean; conservar?: boolean } = {}): Promise<Medicion> {
  const brain = await armarCerebro(dirStack, v, opciones.conPerfil === true);
  const resultados: ResultadoIndex[] = [];
  for (const r of v.repos) {
    const res = await indexar(join(dirStack, "repos", r.id), brain, { repo: `repo-${r.id}` });
    await escribirIndex(brain, res);
    resultados.push(res);
  }
  await compileDir(brain);
  const graph = JSON.parse(await readFile(join(brain, "_build/graph.json"), "utf8")) as Graph;
  const afirmado = extraer(v, resultados, graph);
  return { afirmado, brain, resultados, graph, limpiar: () => rm(brain, { recursive: true, force: true }) };
}

/** `svc-api:GET:/users/{id}` → `GET /users/{}`. */
function endpointDeId(id: string): string | null {
  const m = /^[^:]+:([A-Z]+):(\/.*)$/.exec(id);
  return m ? `${m[1]} ${normalizarRuta(m[2]!)}` : null;
}

export function extraer(v: Verdad, resultados: ResultadoIndex[], graph: Graph): Afirmado {
  const out = Object.fromEntries(TIPOS.map((t) => [t, new Set<string>()])) as Afirmado;
  const agregar = (t: TipoRelacion, x: string) => out[t].add(normalizarRelacion(t, x));
  const repoDe = (repoId: string) => repoId.replace(/^repo-/, "");
  const soloError = new Set<string>(), normal = new Set<string>();
  const tablaDeId = new Map(v.tablas.map((t) => [idTabla(t), t]));
  const tablaDe = (id: string) => tablaDeId.get(id) ?? id.slice("tabla-".length);

  for (const r of resultados) {
    const repo = repoDe(r.repo);
    const estructura = new Map<string, EstructuraArchivo>(r.archivos.archivos.map((a) => [a.ruta, a as unknown as EstructuraArchivo]));
    /**
     * Una función local con nombre dentro de otra (`const reload = useCallback(() => …)` en `useLoans`) es un símbolo
     * propio para FlowBrain (`useLoans.reload`); la convención del banco cuenta lo de adentro desde la función que la
     * contiene. Se pliega a la de afuera, y la llamada de la de afuera a la de adentro desaparece (es la misma).
     */
    const plegar = (archivo: string, nombre: string): string => {
      const e = estructura.get(archivo);
      for (let n = nombre; n.includes("."); ) {
        n = n.slice(0, n.lastIndexOf("."));
        if (e?.simbolos.some((x) => x.nombre === n && x.tipo === "funcion")) nombre = n;
      }
      return nombre;
    };
    const nombreSimbolo = (s: { nombre: string; linea: number }) => (SINTETICO.test(s.nombre) ? `(en línea:L${s.linea})` : s.nombre);
    /** `repo:archivo#Símbolo` del método que contiene una evidencia `repo-x:archivo#Ln`. */
    const simboloDeEvidencia = (ev: string): string | null => {
      const m = /^[^:]+:([^#]+)#L(\d+)/.exec(ev);
      if (!m) return null;
      const e = estructura.get(m[1]!);
      const s = e ? simboloDeLinea(e, Number(m[2])) : null;
      return s ? `${repo}:${m[1]}#${nombreSimbolo({ ...s, nombre: plegar(m[1]!, s.nombre) })}` : `${repo}:${m[1]}#?L${m[2]}`;
    };
    const estructuraDe = (archivo: string) => estructura.get(archivo);
    const ref = (archivo: string, simbolo: string) => {
      const s = estructura.get(archivo)?.simbolos.find((x) => x.nombre === simbolo);
      return `${repo}:${archivo}#${s ? nombreSimbolo({ ...s, nombre: plegar(archivo, s.nombre) }) : plegar(archivo, simbolo)}`;
    };

    for (const c of r.contratos) {
      for (const e of c.endpoints) {
        const clave = `${e.metodo} ${normalizarRuta(e.ruta)}`;
        agregar(HTTP.has(e.metodo) ? "endpoint" : "entrada", clave);
        const h = simboloDeEvidencia(e.evidencia);
        if (h) agregar("handler", `${clave} -> ${h}`);
        for (const w of e.envuelve ?? []) agregar("envoltura", `${clave} -> ${normalizarPieza(w.nombre)}:${w.rol}`);
      }
    }
    for (const a of r.archivos.archivos) {
      for (const i of a.invoca ?? []) {
        // Instanciar no es llamar a un método (convención del banco): ni `new X()` ni los constructores.
        if (/(^|\.)(constructor|__init__|__construct|initialize|new)$/.test(i.simbolo)) continue;
        if (/^(clase|class|interfaz|interface|struct|tipo|type|record|enum)$/.test(estructuraDe(i.archivo)?.simbolos.find((s) => s.nombre === i.simbolo)?.tipo ?? "")) continue;
        const desde = estructura.get(a.ruta)?.simbolos.find((s) => s.nombre === i.desde);
        const d = `${repo}:${a.ruta}#${desde ? nombreSimbolo({ ...desde, nombre: plegar(a.ruta, desde.nombre) }) : i.desde}`;
        const h = ref(i.archivo, i.simbolo);
        if (d === h) continue;
        agregar("llamada", `${d} -> ${h}`);
        // `si_falla` es la relación que solo ocurre en el camino de error: si también hay una llamada en el flujo normal
        // (`item.getSku()` en el catch y `saved.getSku()` después), la relación no es solo de error.
        (i.siFalla ? soloError : normal).add(`${d} -> ${h}`);
      }
    }
    for (const a of r.accesos) {
      if ((a.verbo === "lee_de" || a.verbo === "escribe_en") && a.hasta.startsWith("tabla-")) {
        const s = simboloDeEvidencia(a.evidencia);
        if (!s) continue;
        const verbo = a.verbo === "lee_de" ? "lee" : "escribe";
        const tabla = tablaDe(a.hasta);
        agregar("acceso", `${s} ${verbo} ${tabla}`);
        for (const col of a.columnas ?? []) agregar("columna", `${s} ${verbo} ${tabla}.${col}`);
      } else if (a.verbo === "llama_a" && a.endpoint) {
        const s = simboloDeEvidencia(a.evidencia);
        const e = endpointDeId(a.endpoint);
        if (s && e) agregar("http", `${s} -> ${e}`);
      }
    }
  }
  for (const k of soloError) if (!normal.has(k)) agregar("si_falla", k);
  for (const e of graph.edges) {
    if ((e.verbo !== "lee_de" && e.verbo !== "escribe_en") || !e.hasta.startsWith("tabla-")) continue;
    const ep = endpointDeId(e.desde);
    if (!ep || !graph.nodes.some((n) => n.id === e.desde && n.tipo === "endpoint")) continue;
    agregar("endpoint_tabla", `${ep} ${e.verbo === "lee_de" ? "lee" : "escribe"} ${tablaDe(e.hasta)}`);
  }
  void v;
  return out;
}
