import { resolve } from "node:path";
import { cmp } from "../canonical.js";
import { commitDe } from "../git.js";
import { VERSION_INDICE, versionDeIndice } from "../externos.js";
import {
  aristasDeExtracciones,
  AVISO_SIN_TABLA,
  conProfundidad,
  crearRecorredor,
  ES_TEST,
  LIMITES_AGENTE,
  simboloDeLinea,
  tablasSinPagina,
  type EstructuraArchivo,
  type Ficha,
  type Paso,
  type Recorredor,
  type ToquesExtra,
} from "../funcionalidades.js";
import { dependenciasDelGrafo, dependeDe as recorrerDependencias, impacto as recorrerImpacto, impactoDeCodigo, type Dependencia, type EntradaImpactoCodigo } from "../impacto.js";
import { dentroDe, ENDPOINT_REF, normalizarRuta, SIN_LLAMADOR, type EnvolturaEndpoint, type Graph, type GraphNode } from "../schema.js";
import { compactarEnvoltura } from "../trazabilidad.js";
import { capaDe, contarPorCapa, registrarCapasDelPerfil, type Capa } from "../capas.js";
import { claseDeClave, firmaSubida, subirPorLlamada, type LlamadaParaSubir, type RestriccionSubida } from "../subir.js";
import { notasDe, type Contexto } from "./contexto.js";
import { ConsultaError, normalizar, rutaCoincide } from "./herramientas.js";
import { pantallaDeRuta, raicesDePantalla } from "../pantallas.js";
import { esMarcaDeEndpoint, type MarcaNoProducto } from "../no-producto.js";
import { tokens } from "./proyeccion.js";

/**
 * Consultas sobre el código y el producto, pensadas para un agente: respuestas cortas, con `repo:ruta#Ln` en cada
 * dato, y explícitas sobre lo que no saben (`avisos`) y sobre de qué versión del código salieron (`indice`).
 * Se apoyan en `_build/features.json`, `_build/files/*.json` (símbolos, imports, invocaciones) y
 * `_build/extraction/*.json` (accesos a tablas y llamadas con su línea).
 */

export interface IndiceCodigo {
  /** El grafo no corresponde al índice ni a las páginas de hoy (un `compile` que falló o no se corrió): por qué (dec. 292). */
  grafoViejo?: string;
  fichas: Map<string, Ficha>;
  dependencias: Dependencia[];
  estructura: Map<string, EstructuraArchivo>;
  recorredor: Recorredor;
  /** repo → commit de HEAD al indexar. */
  commits: Record<string, string>;
  /** repo → cambios sin commitear que había en el clon al indexar (`sucio` del manifiesto); solo los que tenían alguno. */
  sucios: Record<string, number>;
  /** Repos indexados por un FlowBrain anterior (\`version\` menor que \`VERSION_INDICE\`): no ven todo lo que ve el actual. */
  indiceAnterior?: string[];
  /** repo → ruta del clon relativa al brain (de `_build/files`). */
  raices: Record<string, string>;
  /** repo → HEAD actual del clon, leído al consultar (`actualizarHeads`); ausente si no se pudo leer. */
  actuales: Record<string, string>;
  /** `repo:ruta#Simbolo` → quién lo llama, con la línea de la llamada. */
  /** `siFalla`: lo llama solo en su camino de error (dentro de un `catch`, un `.catch(cb)`, un `if err != nil`). */
  llamadores: Map<string, Array<{ clave: string; linea: number; via?: string | undefined; siFalla?: true | undefined } & LlamadaParaSubir>>;
  /** `repo:ruta#Tipo` (tipo, interfaz, enum, clase o constante) → símbolos que lo nombran, con la línea. */
  usan: Map<string, Array<{ clave: string; linea: number }>>;
  /** Repos cuyo índice no trae `referencias` (indexado antes de registrarlas, o un parser que no las sigue). */
  sinReferencias: Set<string>;
  /** Nombre de símbolo → claves `repo:ruta#Simbolo`. */
  porNombre: Map<string, string[]>;
  /** `repo:ruta#Simbolo` → endpoints que atiende. */
  atiende: Map<string, string[]>;
  /** Endpoint → su envoltura (middleware, guardas, validación…), en orden. */
  envolturas: Map<string, EnvolturaEndpoint[]>;
  /** Código de una envoltura (`repo:ruta#Simbolo`) → las piezas que registra y a qué endpoints envuelven. */
  envuelvePor: Map<string, Array<{ nombre: string; rol: string; evidencia: string; endpoints: string[] }>>;
  /** Endpoint → métodos que lo llaman por HTTP (de cualquier repo), con su evidencia. */
  llamanEndpoint: Map<string, Array<{ clave: string; evidencia: string }>>;
  /** Tabla → métodos que la leen o escriben, con su evidencia. */
  tocanTabla: Map<string, Array<{ clave: string; verbo: string; evidencia: string }>>;
  /** Accesos a tablas del índice, y cuántos dicen qué columnas leen o escriben. */
  accesos: { total: number; conColumnas: number };
  /** Llamadas HTTP que el índice no pudo unir a un endpoint (`pendientes` de la extracción). */
  llamadasPendientes: Array<{ desde: string; referencia: string; motivo: string; evidencia: string; candidatos: string[]; llamada?: { metodo: string; ruta: string | null; base: string } }>;
  /** Archivo (`repo:ruta`) → cuánto de lo que el índice vio ahí quedó unido: lo usa `fidelidad`. */
  porArchivo: Map<string, DatosArchivo>;
  /** Llamadas HTTP unidas a un endpoint de este brain, una por evidencia. */
  llamadasUnidas: Array<{ desde: string; endpoint: string; evidencia: string }>;
  /** Evidencia de una llamada → lo que manda y espera, campo por campo (`campos` de la extracción). */
  camposDeLlamada: Map<string, CamposDeLlamada>;
  /** Repos cuya extracción no trae `campos` (indexados antes de registrarlos). */
  sinCampos: Set<string>;
}

/** Un lado de una llamada: el tipo con que la nombra el código y sus campos de primer nivel, si es un objeto. */
export interface LadoDeLlamada {
  tipo: string;
  forma?: Record<string, string>;
}

/** Lo que una llamada manda (`envia`), pasa por query (`query`) y espera de la respuesta (`espera`). */
export interface CamposDeLlamada {
  envia?: LadoDeLlamada;
  query?: LadoDeLlamada;
  espera?: LadoDeLlamada;
}

/** Lo que sale de un archivo según la extracción: llamadas a otros servicios y accesos a tablas. */
export interface DatosArchivo {
  /** Llamadas unidas a un servicio, externo o endpoint. */
  llamadas: number;
  /** Accesos a tablas con página, y cuántos dicen qué columnas tocan. */
  accesos: number;
  conColumnas: number;
  /** Accesos a tablas que no tienen página en el brain, con su línea. */
  sinPagina: Array<{ tabla: string; linea: number }>;
  /** Llamadas a sistemas externos (SDKs, librerías, APIs de terceros), y las de una dependencia sin clasificar. */
  efectos: number;
  sinClasificar: Array<{ dependencia: string; linea: number }>;
  /** Cuántos accesos y llamadas de la extracción salen de cada origen (`parser`, `perfil`, `extractor`, `inferido`): la confianza (dec. 298). */
  origenes: Record<string, number>;
}

const clave = (archivo: string, simbolo: string) => `${archivo}#${simbolo}`;
const partes = (k: string) => {
  const i = k.lastIndexOf("#");
  return { archivo: k.slice(0, i), simbolo: k.slice(i + 1) };
};

/** Arma el índice desde los contenidos de los JSON de `_build` (los que no se pueden leer se ignoran). */
export function crearIndiceCodigo(graph: Graph, fichas: Ficha[], archivos: string[], extracciones: string[]): IndiceCodigo {
  const estructura = new Map<string, EstructuraArchivo>();
  const commits: Record<string, string> = {};
  const sucios: Record<string, number> = {};
  const indiceAnterior: string[] = [];
  const raices: Record<string, string> = {};
  const sinReferencias = new Set<string>();
  for (const c of archivos) {
    try {
      const j = JSON.parse(c) as { repo: string; commit?: string; raiz?: string; version?: number; capas?: { archivos: Record<string, Capa>; simbolos: Record<string, Capa> }; archivos: Array<{ ruta: string } & Partial<EstructuraArchivo>> };
      registrarCapasDelPerfil(j.repo, j.capas);
      if (j.commit) commits[j.repo] = j.commit;
      // Lectura defensiva: el campo es opcional y los índices viejos no lo traen.
      const sucio = (j as { sucio?: unknown }).sucio;
      if (typeof sucio === "number" && sucio > 0) sucios[j.repo] = sucio;
      if (versionDeIndice(j) < VERSION_INDICE) indiceAnterior.push(j.repo);
      if (j.raiz) raices[j.repo] = j.raiz;
      for (const a of j.archivos ?? []) estructura.set(`${j.repo}:${a.ruta}`, { simbolos: a.simbolos ?? [], importa: a.importa ?? [], invoca: a.invoca ?? [], sinResolver: a.sinResolver, ...(a.referencias ? { referencias: a.referencias } : {}), ...(a.casos ? { casos: a.casos } : {}), ...(a.lectura ? { lectura: a.lectura } : {}) });
      if (!(j.archivos ?? []).some((a) => a.referencias)) sinReferencias.add(j.repo);
    } catch {
      /* ignorado */
    }
  }
  const aristas = aristasDeExtracciones(extracciones);
  const sinPagina = tablasSinPagina(extracciones);
  const recorredor = crearRecorredor(graph, estructura, aristas, sinPagina, LIMITES_AGENTE);
  const llamadores: IndiceCodigo["llamadores"] = new Map();
  const porNombre = new Map<string, string[]>();
  const usan = new Map<string, Array<{ clave: string; linea: number }>>();
  for (const [archivo, e] of [...estructura.entries()].sort((a, b) => cmp(a[0], b[0]))) {
    const repo = archivo.slice(0, archivo.indexOf(":"));
    for (const s of e.simbolos) porNombre.set(s.nombre, [...(porNombre.get(s.nombre) ?? []), clave(archivo, s.nombre)]);
    for (const i of e.invoca) {
      const destino = clave(`${repo}:${i.archivo}`, i.simbolo);
      llamadores.set(destino, [...(llamadores.get(destino) ?? []), { clave: clave(archivo, i.desde), linea: i.linea, ...(i.via ? { via: i.via } : {}), ...(i.siFalla ? { siFalla: true as const } : {}), ...(i.despacho ? { despacho: i.despacho.por } : {}), ...(i.liga?.length ? { liga: i.liga } : {}) }]);
    }
    for (const r of e.referencias ?? []) {
      const destino = clave(`${repo}:${r.archivo}`, r.simbolo);
      usan.set(destino, [...(usan.get(destino) ?? []), { clave: clave(archivo, r.desde), linea: r.linea }]);
    }
  }
  const atiende = new Map<string, string[]>();
  for (const n of graph.nodes) {
    if (n.tipo !== "endpoint") continue;
    const h = recorredor.atiende(n.id);
    if (h) atiende.set(clave(h.archivo, h.simbolo), [...(atiende.get(clave(h.archivo, h.simbolo)) ?? []), n.id]);
  }
  const envolturas = new Map<string, EnvolturaEndpoint[]>();
  const envuelvePor = new Map<string, Array<{ nombre: string; rol: string; evidencia: string; endpoints: string[] }>>();
  for (const n of graph.nodes) {
    const ws = n.tipo === "endpoint" ? (n.atributos["envuelve"] as EnvolturaEndpoint[] | undefined) : undefined;
    if (!ws?.length) continue;
    envolturas.set(n.id, ws);
    for (const w of ws) {
      if (!w.simbolo) continue;
      const l = envuelvePor.get(w.simbolo) ?? envuelvePor.set(w.simbolo, []).get(w.simbolo)!;
      const x = l.find((y) => y.nombre === w.nombre && y.evidencia === w.evidencia) ?? (l.push({ nombre: w.nombre, rol: w.rol, evidencia: w.evidencia, endpoints: [] }), l[l.length - 1]!);
      if (!x.endpoints.includes(n.id)) x.endpoints.push(n.id);
    }
  }
  const llamanEndpoint = new Map<string, Array<{ clave: string; evidencia: string }>>();
  const tocanTabla = new Map<string, Array<{ clave: string; verbo: string; evidencia: string }>>();
  const yaLlama = new Set<string>(), yaToca = new Set<string>();
  const accesos = { total: 0, conColumnas: 0 };
  const porArchivo = new Map<string, DatosArchivo>();
  const delArchivo = (evidencia: string) => {
    const m = /^([^#]+)#L(\d+)/.exec(evidencia);
    if (!m) return null;
    const d = porArchivo.get(m[1]!) ?? porArchivo.set(m[1]!, { llamadas: 0, accesos: 0, conColumnas: 0, sinPagina: [], efectos: 0, sinClasificar: [], origenes: {} }).get(m[1]!)!;
    return { d, linea: Number(m[2]) };
  };
  for (const s of sinPagina) delArchivo(s.evidencia)?.d.sinPagina.push({ tabla: s.tabla, linea: delArchivo(s.evidencia)!.linea });
  for (const a of aristas) {
    const da = delArchivo(a.evidencia)?.d;
    if (da && (a.verbo === "lee_de" || a.verbo === "escribe_en" || a.verbo === "llama_a")) da.origenes[a.origen ?? "parser"] = (da.origenes[a.origen ?? "parser"] ?? 0) + 1;
    if (a.verbo === "lee_de" || a.verbo === "escribe_en") {
      accesos.total++;
      if (a.columnas?.length) accesos.conColumnas++;
      if (da) {
        da.accesos++;
        if (a.columnas?.length) da.conColumnas++;
      }
    } else if (a.verbo === "llama_a" && da) da.llamadas++;
    if (a.llamada && da) {
      da.efectos++;
      if (a.sinClasificar) da.sinClasificar.push({ dependencia: a.hasta.replace(/^ext-/, ""), linea: delArchivo(a.evidencia)!.linea });
    }
    if (a.verbo === "llama_a" && a.endpoint) {
      const m = /^([^#]+)#L(\d+)/.exec(a.evidencia);
      const e = m ? estructura.get(m[1]!) : undefined;
      const s = e ? simboloDeLinea(e, Number(m![2])) : null;
      const k = s ? clave(m![1]!, s.nombre) : a.evidencia;
      const lista = llamanEndpoint.get(a.endpoint) ?? [];
      // Dedup con un Set (H9, dec. 303): antes una búsqueda lineal por arista, cuadrática en un endpoint muy llamado.
      if (!yaLlama.has(`${a.endpoint}\u0000${k}`)) {
        yaLlama.add(`${a.endpoint}\u0000${k}`);
        lista.push({ clave: k, evidencia: a.evidencia });
      }
      llamanEndpoint.set(a.endpoint, lista);
    }
    if (a.verbo !== "lee_de" && a.verbo !== "escribe_en") continue;
    const m = /^([^#]+)#L(\d+)/.exec(a.evidencia);
    const e = m ? estructura.get(m[1]!) : undefined;
    const s = e ? simboloDeLinea(e, Number(m![2])) : null;
    const k = s ? clave(m![1]!, s.nombre) : a.evidencia;
    const lista = tocanTabla.get(a.hasta) ?? [];
    if (!yaToca.has(`${a.hasta}\u0000${k}\u0000${a.verbo}`)) {
      yaToca.add(`${a.hasta}\u0000${k}\u0000${a.verbo}`);
      lista.push({ clave: k, verbo: a.verbo, evidencia: a.evidencia });
    }
    tocanTabla.set(a.hasta, lista);
  }
  const llamadasPendientes: IndiceCodigo["llamadasPendientes"] = [];
  const camposDeLlamada = new Map<string, CamposDeLlamada>();
  const sinCampos = new Set<string>();
  for (const c of extracciones) {
    try {
      const j = JSON.parse(c) as { repo?: string; campos?: Record<string, CamposDeLlamada>; pendientes?: Array<{ verbo: string; desde: string; referencia: string; motivo: string; evidencia: string; candidatos?: Array<{ endpoint?: string } | string>; llamada?: { metodo: string; ruta: string | null; base: string } }> };
      for (const p of j.pendientes ?? []) if (p.verbo === "llama_a") llamadasPendientes.push({ desde: p.desde, referencia: p.referencia, motivo: p.motivo, evidencia: p.evidencia, candidatos: (p.candidatos ?? []).map((k) => (typeof k === "string" ? k : k.endpoint ?? "")).filter(Boolean).sort(cmp), ...(p.llamada ? { llamada: p.llamada } : {}) });
      if (j.campos) for (const [ev, k] of Object.entries(j.campos)) camposDeLlamada.set(ev, k);
      else if (j.repo) sinCampos.add(j.repo);
    } catch {
      /* ignorado */
    }
  }
  const unidas = new Map<string, { desde: string; endpoint: string; evidencia: string }>();
  // Una llamada unida a un endpoint que el grafo ya no tiene: el que llama se indexó contra un contrato viejo. No está
  // unida a nada: queda pendiente, con el motivo, para que `deriva` la muestre como sin atender.
  const endpointsDelGrafo = new Set(graph.nodes.filter((n) => n.tipo === "endpoint").map((n) => n.id));
  const yaPendiente = new Set(llamadasPendientes.map((l) => l.evidencia));
  for (const a of aristas) {
    if (a.verbo !== "llama_a" || !a.endpoint || unidas.has(a.evidencia)) continue;
    if (endpointsDelGrafo.has(a.endpoint)) {
      unidas.set(a.evidencia, { desde: a.desde, endpoint: a.endpoint, evidencia: a.evidencia });
      continue;
    }
    if (yaPendiente.has(a.evidencia)) continue;
    yaPendiente.add(a.evidencia);
    const [svc, metodo, ...ruta] = a.endpoint.split(":");
    llamadasPendientes.push({
      desde: a.desde,
      referencia: `${metodo ?? ""} ${ruta.join(":")}`.trim(),
      motivo: `endpoint no longer in the contract of ${svc}: ${a.endpoint}; the caller was indexed against an older contract (run flowbrain sync --force)`,
      evidencia: a.evidencia,
      candidatos: [],
      llamada: { metodo: metodo ?? "", ruta: ruta.length ? ruta.join(":") : null, base: "" },
    });
  }
  const llamadasUnidas = [...unidas.values()].sort((a, b) => cmp(a.evidencia, b.evidencia));
  llamadasPendientes.sort((a, b) => cmp(a.evidencia, b.evidencia) || cmp(a.referencia, b.referencia));
  return { ...(indiceAnterior.length ? { indiceAnterior: indiceAnterior.sort(cmp) } : {}), fichas: new Map(fichas.map((f) => [f.id, f])), dependencias: dependenciasDelGrafo(graph, fichas), estructura, recorredor, commits, sucios, raices, actuales: {}, llamadores, usan, sinReferencias, porNombre, atiende, envolturas, envuelvePor, accesos, llamanEndpoint, tocanTabla, llamadasPendientes, porArchivo, llamadasUnidas, camposDeLlamada, sinCampos };
}

/** Lee el HEAD actual de cada clon indexado, para avisar si el índice quedó atrás. Barato: unas lecturas de `.git`. */
export async function actualizarHeads(ix: IndiceCodigo, raizBrain: string): Promise<void> {
  const actuales: Record<string, string> = {};
  for (const [repo, r] of Object.entries(ix.raices)) {
    const c = await commitDe(resolve(raizBrain, r));
    if (c) actuales[repo] = c;
  }
  ix.actuales = actuales;
}

/** Avisos de índice viejo: el clon avanzó (o cambió de rama) desde que se indexó. */
export function avisosIndice(ix: IndiceCodigo): string[] {
  return (ix.grafoViejo ? [ix.grafoViejo] : []).concat(Object.keys(ix.commits)
    .sort(cmp)
    .filter((r) => ix.actuales[r] && ix.actuales[r] !== ix.commits[r])
    .map((r) => `outdated index: ${r} was indexed at ${corto(ix.commits[r]!)} and the clone is at ${corto(ix.actuales[r]!)}; lines may not match (run \`flowbrain index\` and \`flowbrain compile\`)`)
    .concat(Object.keys(ix.sucios ?? {}).sort(cmp).map((r) => `index of ${r} includes ${ix.sucios[r]} uncommitted changes on top of ${ix.commits[r] ? corto(ix.commits[r]!) : "an unknown commit"}`))
    .concat((ix.indiceAnterior ?? []).map((r) => `index made by an older FlowBrain: ${r} does not show external effects (SDKs, libraries, third-party APIs), the error path (calls made only when something fails show as flow steps) nor the wrapping of endpoints (middleware, guards, validation) and may miss what newer parsers read; run \`flowbrain sync\` (or \`flowbrain brains apply\`) before analyzing`)));
}

// ------------------------------------------------------------------ utilidades

function indice(ctx: Contexto): IndiceCodigo {
  if (!ctx.codigo) throw new ConsultaError("parametro_invalido", "there is no code index: run `flowbrain index <repo>` and `flowbrain compile`");
  return ctx.codigo;
}
const corto = (c: string) => c.slice(0, 12);
const versiones = (ix: IndiceCodigo) => Object.fromEntries(Object.entries(ix.commits).map(([r, c]) => [r, corto(c)]));
const nombre = (ctx: Contexto, id: string) => ctx.nodo.get(id)?.nombre ?? id;
/** `repo:ruta#Clase.metodo` + línea → como lo cita una evidencia: `Clase.metodo @ repo:ruta#Ln`. */
const cita = (ix: IndiceCodigo, k: string, linea?: number) => {
  const { archivo, simbolo } = partes(k);
  const l = linea ?? ix.estructura.get(archivo)?.simbolos.find((s) => s.nombre === simbolo)?.linea;
  return `${simbolo} @ ${archivo}${l ? `#L${l}` : ""}`;
};
const dueñas = (ix: IndiceCodigo, archivo: string) => [...ix.fichas.values()].filter((f) => f.codigo.some((c) => dentroDe(archivo, c))).map((f) => f.id);

/** Recorta listas desde el final, en el orden dado, hasta entrar en el presupuesto. Informa cuántos ítems quitó. */
export function ajustarLista<T extends Record<string, unknown>>(r: T, campos: (keyof T & string) | Array<keyof T & string>, budget: number | null | undefined): T & { truncado?: true; omitidos?: number } {
  // Sin presupuesto, la respuesta va entera: el agente ve todo lo que se entiende del proyecto (dec. 260).
  const b = budget === undefined ? null : budget;
  if (b === null || tokens(r) <= b) return r;
  const copia: Record<string, unknown> = { ...r };
  let omitidos = 0;
  const mide = () => tokens({ ...copia, truncado: true, omitidos });
  for (const c of Array.isArray(campos) ? campos : [campos]) {
    if (!Array.isArray(copia[c])) continue;
    const lista = [...(copia[c] as unknown[])];
    copia[c] = lista;
    while (lista.length > 0 && mide() > b) {
      lista.pop();
      omitidos++;
    }
    if (mide() <= b) break;
  }
  return (omitidos ? { ...copia, truncado: true, omitidos } : copia) as T & { truncado?: true; omitidos?: number };
}

function resolverEndpoints(ctx: Contexto, ref: string): string[] {
  if (ctx.nodo.get(ref)?.tipo === "endpoint") return [ref];
  const m = ENDPOINT_REF.exec(ref);
  const metodo = m ? m[1]! : null;
  const ruta = m ? m[2]! : ref.startsWith("/") ? ref : null;
  if (ruta === null) return [];
  const r = normalizarRuta(ruta);
  return ctx.graph.nodes
    .filter((n) => n.tipo === "endpoint")
    .filter((n) => {
      const a = n.atributos as { metodo: string; ruta: string };
      return (metodo === null || a.metodo === metodo) && rutaCoincide(a.ruta, r);
    })
    .map((n) => n.id)
    .sort(cmp);
}

/** Símbolo por `repo:ruta#Simbolo`, `ruta#Simbolo` o nombre (`Clase.metodo`, `funcion`, `Clase` → todos sus métodos). */
function resolverSimbolo(ix: IndiceCodigo, ref: string): string[] {
  const conArchivo = /^(.+)#([^#]+)$/.exec(ref);
  let claves: string[];
  if (conArchivo) {
    const [, a, s] = conArchivo;
    claves = (ix.porNombre.get(s!) ?? []).filter((k) => {
      const p = partes(k).archivo;
      return p === a || p.endsWith(`:${a}`);
    });
  } else claves = ix.porNombre.get(ref) ?? [];
  // Una clase incluye sus métodos (y la clase misma, por `new Clase()`).
  const out = new Set<string>();
  for (const k of claves) {
    out.add(k);
    const { archivo, simbolo } = partes(k);
    for (const s of ix.estructura.get(archivo)?.simbolos ?? []) if (s.nombre.startsWith(`${simbolo}.`)) out.add(clave(archivo, s.nombre));
  }
  return [...out].sort(cmp);
}

/**
 * Lo que envuelve el código de una envoltura (por su símbolo o, sin símbolo, por su nombre): cada pieza con su rol,
 * dónde se registra y a qué endpoints. Los endpoints, como mucho 30 por pieza (`total` dice cuántos son).
 */
function envuelveA(ix: IndiceCodigo, claves: string[], nombre?: string) {
  const out: Array<{ envoltura: string; rol: string; ev: string; total: number; endpoints: string[] }> = [];
  const ver = (w: { nombre: string; rol: string; evidencia: string; endpoints: string[] }) => {
    if (out.some((x) => x.envoltura === w.nombre && x.ev === w.evidencia)) return;
    const eps = [...w.endpoints].sort(cmp);
    out.push({ envoltura: w.nombre, rol: w.rol, ev: w.evidencia, total: eps.length, endpoints: eps });
  };
  for (const k of claves) for (const w of ix.envuelvePor.get(k) ?? []) ver(w);
  if (nombre && !out.length) {
    const q = normalizar(nombre);
    const porNombre = new Map<string, { nombre: string; rol: string; evidencia: string; endpoints: string[] }>();
    for (const [ep, ws] of ix.envolturas)
      for (const w of ws) {
        if (normalizar(w.nombre) !== q) continue;
        const x = porNombre.get(w.evidencia) ?? porNombre.set(w.evidencia, { nombre: w.nombre, rol: w.rol, evidencia: w.evidencia, endpoints: [] }).get(w.evidencia)!;
        x.endpoints.push(ep);
      }
    for (const w of porNombre.values()) ver(w);
  }
  return out.sort((a, b) => cmp(a.ev, b.ev));
}

/** Todos los endpoints que envuelven las piezas de `envuelveA` (sin el tope de 30). */
function endpointsEnvueltos(ix: IndiceCodigo, ea: ReturnType<typeof envuelveA>): string[] {
  const evs = new Set(ea.map((w) => `${w.envoltura}\u0000${w.ev}`));
  return [...ix.envolturas].filter(([, ws]) => ws.some((w) => evs.has(`${w.nombre}\u0000${w.evidencia}`))).map(([ep]) => ep).sort(cmp);
}

function sugerencias(ix: IndiceCodigo, ref: string): string[] {
  const q = normalizar(ref.replace(/^.*#/, ""));
  return [...ix.porNombre.keys()].filter((n) => normalizar(n).includes(q)).sort(cmp).slice(0, 8);
}

const REPITE_ANTES = "already walked: toca summarizes what it touched (itself and what it calls)";
const toque = (t: { verbo: string; hasta: string; endpoint: string | null; sinPagina?: true }) => `${t.verbo} ${t.endpoint ?? t.hasta}${t.sinPagina ? " (table without a page in the brain)" : ""}`;
const paso = (ix: IndiceCodigo, p: Paso) => ({
  // `n`: la sangría del árbol (quién expandió primero); `profundidad`: la distancia mínima desde el inicio (dec. 281).
  n: p.nivel,
  simbolo: p.simbolo,
  ev: p.evidencia,
  capa: p.capa,
  profundidad: p.profundidad ?? p.nivel,
  ...(p.toca.length ? { toca: p.toca.map(toque) } : {}),
  ...(p.aviso ? { aviso: p.aviso } : {}),
  ...(p.via ? { via: p.via.startsWith("HTTP ") ? `over HTTP: ${p.via.slice(5)}` : `deferred, through event or queue ${p.via}` } : {}),
  ...(p.repite ? { repite: p.repite === "ciclo" ? "recursive call: not expanded" : REPITE_ANTES } : {}),
  ...(p.rol ? { rol: p.rol } : {}),
  // El paso corre solo si algo falla (se llegó por el camino de error de uno de arriba): se recorre igual (dec. 265).
  ...(p.soloSiFalla ? { soloSiFalla: true } : {}),
  // La llamada que lleva a este paso la unió una regla del perfil del proyecto (origen `perfil`, confianza 0,8).
  ...(p.perfil ? { origen: `perfil:${p.perfil}` } : {}),
  // Lo que hace este método solo si algo falla: se recorre abajo, en pasos con `soloSiFalla`.
  ...(p.siFalla?.length ? { siFalla: p.siFalla.map((f) => ({ llama: f.simbolo, ev: f.evidencia, ...(f.rol ? { rol: f.rol } : {}) })) } : {}),
});

/** Llamadas sin resolver dentro de los pasos de un recorrido: ahí el recorrido puede seguir y no lo sabemos. */
function sinResolverEnPasos(ix: IndiceCodigo, pasos: Array<{ simbolo: string; ev: string }>): string[] {
  const out: string[] = [];
  const vistos = new Set<string>();
  for (const p of pasos) {
    const archivo = p.ev.replace(/#L\d+$/, "");
    const k = `${archivo}#${p.simbolo}`;
    if (vistos.has(k)) continue;
    vistos.add(k);
    for (const s of ix.estructura.get(archivo)?.sinResolver ?? []) if (s.desde === p.simbolo) out.push(`unresolved call in ${p.simbolo}: ${s.llamada} (${archivo}#L${s.linea})${s.motivo ? `: ${s.motivo}` : "; the flow may continue there"}`);
  }
  return out;
}

/** Llamadas sin resolver en todo el código indexado cuyo método se llama igual que el buscado: posibles llamadores que no se ven. */
function sinResolverConNombre(ix: IndiceCodigo, claves: string[]): string[] {
  const nombres = new Set(claves.map((k) => partes(k).simbolo.split(".").pop()!));
  const out: string[] = [];
  for (const [archivo, e] of ix.estructura) {
    if (ES_TEST.test(archivo)) continue;
    for (const s of e.sinResolver ?? []) {
      const m = s.llamada.split(".").pop()!;
      if (nombres.has(m)) out.push(`possible unresolved caller: ${s.desde} @ ${archivo}#L${s.linea} calls ${s.llamada} (unresolved type)`);
    }
  }
  out.sort(cmp);
  return out;
}

// ------------------------------------------------------------------ funcionalidad

export interface FuncionalidadParams {
  id: string;
  budget_tokens?: number | null;
}

function resolverFeat(ctx: Contexto, ix: IndiceCodigo, ref: string): Ficha {
  const directa = ix.fichas.get(ref) ?? ix.fichas.get(`feat-${ref}`);
  if (directa) return directa;
  const q = normalizar(ref);
  const feats = [...ix.fichas.keys()].filter((id) => {
    const n = ctx.nodo.get(id);
    return n && [n.nombre, ...n.aliases, id].some((k) => normalizar(k) === q);
  });
  if (feats.length === 1) return ix.fichas.get(feats[0]!)!;
  const parecidas = [...ix.fichas.keys()].filter((id) => normalizar(`${id} ${nombre(ctx, id)}`).includes(q)).sort(cmp);
  throw new ConsultaError("nodo_inexistente", `no such feature: ${ref}${parecidas.length ? ` (${parecidas.slice(0, 6).join(", ")}?)` : ""}`);
}

export function funcionalidad(ctx: Contexto, p: FuncionalidadParams) {
  const ix = indice(ctx);
  const f = resolverFeat(ctx, ix, p.id);
  const n = ctx.nodo.get(f.id);
  const datos = f.datos.map((d) => ({ tabla: d.tabla, lee: d.lee, escribe: d.escribe, ev: d.evidencia }));
  const via = f.usaFuncionalidades.flatMap((u) =>
    (ix.fichas.get(u)?.datos ?? []).filter((d) => !f.datos.some((x) => x.tabla === d.tabla)).map((d) => ({ tabla: d.tabla, via: u })),
  );
  const res = {
    id: f.id,
    nombre: n?.nombre ?? f.id,
    resumen: n?.resumen ?? null,
    ...(notasDe(ctx, f.id).length ? { notas: notasDe(ctx, f.id) } : {}),
    codigo: f.codigo,
    implementan: f.implementan,
    usa: f.usaFuncionalidades,
    usadaPor: f.usadaPor,
    // Cuánto está probada: archivos de test y casos, con los primeros nombres de cada uno. Un build viejo no los trae.
    tests: {
      archivos: (f.tests ?? []).length,
      casos: (f.tests ?? []).reduce((n, t) => n + t.casos.length, 0),
      lista: [...(f.tests ?? [])].sort((a, b) => b.casos.length - a.casos.length || cmp(a.archivo, b.archivo)).map((t) => ({ archivo: t.archivo, casos: t.casos.length, por: t.por, ejemplos: t.casos.slice(0, 5).map((c) => `${c.nombre} (L${c.linea})`) })),
    },
    // Requisitos declarados en su página: `especificaciones(funcionalidad)` da el detalle.
    especificaciones: resumenDeEspecificaciones(f),
    expone: f.expone.map((ep) => {
      const h = ix.recorredor.atiende(ep);
      return { endpoint: ep, atiende: h ? cita(ix, clave(h.archivo, h.simbolo)) : null };
    }),
    consume: f.usa.map((u) => ({
      a: u.endpoint ?? u.hasta,
      ...(u.endpoint ? { de: [...ix.fichas.values()].filter((g) => g.id !== f.id && g.expone.includes(u.endpoint!)).map((g) => g.id) } : {}),
      ev: u.evidencia,
      veces: u.veces,
    })),
    // Pantallas del front que dibuja (componente en su codigo) y qué endpoints llaman: `pantalla(ruta)` da el recorrido.
    pantallas: f.pantallas.map((x) => ({ pantalla: x.id, ruta: x.ruta, componente: x.componente, llamaAlBack: x.endpoints })),
    datos,
    datosVia: via,
    dominioCompartido: f.dominio.filter((d) => d.de || d.usadoPor.length).map((d) => ({ archivo: d.archivo, elementos: d.elementos, de: d.de, usadoPor: d.usadoPor })),
    avisos: [
      ...(f.recorridos.some((r) => r.pasos.some((x) => x.aviso)) ? [`there are repository steps without a detected table: see recorrido(endpoint)`] : []),
      ...(f.expone.length === 0 && f.usa.length === 0 ? ["no endpoints exposed or consumed within codigo"] : []),
      ...avisosIndice(ix),
    ],
    indice: versiones(ix),
  };
  return ajustarLista(res, ["dominioCompartido", "datosVia", "consume", "pantallas", "expone", "datos"], p.budget_tokens);
}

// ------------------------------------------------------------------ especificaciones

export interface EspecificacionesParams {
  /** id, sufijo o nombre de una funcionalidad. Sin ella: el resumen de todas. */
  funcionalidad?: string;
  estado?: string;
  tipo?: string;
  /** Solo las que no tienen ningún caso de test que las verifique. */
  sin_test?: boolean;
  /** Solo los casos de uso que una persona marcó como mal (`problema`). */
  con_problema?: boolean;
  /** Solo las reglas con hallazgo: el código no las cumple o no se pueden testear sin tocarlo. */
  con_hallazgo?: boolean;
  budget_tokens?: number | null;
}

/**
 * Estado de un caso de uso según sus especificaciones: `cumplido` si todas tienen un archivo que las cumple y algún
 * caso de test que las verifica (o una persona decidió probarla a mano: `manual`); `sin_test` si alguna no tiene test; `sin_codigo` si alguna no declara archivo;
 * `sin_reglas` si el caso no tiene ninguna especificación.
 */
export type EstadoDeCaso = "cumplido" | "sin_test" | "sin_codigo" | "sin_reglas";
/** Sin test que la verifique y sin que nadie haya decidido probarla a mano. */
const sinVerificar = (e: { tests: unknown[]; manual?: string }) => !e.tests.length && !e.manual;
export function estadoDeCaso(es: Array<{ archivos: string[]; tests: unknown[]; manual?: string }>): EstadoDeCaso {
  if (!es.length) return "sin_reglas";
  if (es.some((e) => !e.archivos.length)) return "sin_codigo";
  if (es.some(sinVerificar)) return "sin_test";
  return "cumplido";
}

/** Casos de uso de una ficha con su estado, y las especificaciones que no están en ningún caso. */
function casosDeFicha(f: Ficha) {
  const es = f.especificaciones ?? [];
  const porId = new Map(es.map((e) => [e.id, e]));
  const usadas = new Set<string>();
  const casos = (f.casos ?? []).map((c) => {
    const suyas = c.especificaciones.map((id) => porId.get(id)).filter((e): e is NonNullable<typeof e> => !!e);
    suyas.forEach((e) => usadas.add(e.id));
    return { ...c, estado: estadoDeCaso(suyas), suyas };
  });
  return { casos, sinCaso: es.filter((e) => !usadas.has(e.id)) };
}

/** Casos de test de la funcionalidad que ninguna especificación nombra (ni por caso ni por archivo entero). */
function casosSinEspecificacion(f: Ficha) {
  const enteros = new Set<string>();
  const nombrados = new Set<string>();
  for (const e of f.especificaciones ?? []) for (const t of e.tests) t.linea === undefined ? enteros.add(t.archivo) : nombrados.add(`${t.archivo}#${t.linea}`);
  return (f.tests ?? []).flatMap((t) => (enteros.has(t.archivo) ? [] : t.casos.filter((c) => !nombrados.has(`${t.archivo}#${c.linea}`)).map((c) => ({ archivo: t.archivo, caso: c.nombre, linea: c.linea }))));
}

/**
 * Reglas que un agente no pudo cerrar con un test, separadas como las ve la pantalla: `paraDecidir` (el código no la
 * cumple y una persona todavía no dijo si está mal la regla o el código), `reglaAcorregir` (la regla está mal: la
 * corrige el agente) y `paraDesarrollo` (el código está mal, o no se puede testear sin tocarlo).
 */
export function hallazgosDe(es: Array<{ id: string; hallazgo?: { resultado: string; decision?: string | undefined } | undefined }>) {
  const con = es.filter((e) => e.hallazgo);
  if (!con.length) return {};
  return {
    reglasConHallazgo: con.length,
    paraDecidir: con.filter((e) => e.hallazgo!.resultado === "codigo_no_cumple" && !e.hallazgo!.decision).length,
    reglaAcorregir: con.filter((e) => e.hallazgo!.decision === "regla_mal").length,
    paraDesarrollo: con.filter((e) => e.hallazgo!.decision === "codigo_mal" || e.hallazgo!.resultado === "no_testeable").length,
  };
}

function resumenDeEspecificaciones(f: Ficha) {
  const es = f.especificaciones ?? [];
  const { casos, sinCaso } = casosDeFicha(f);
  return {
    casosDeUso: casos.length,
    casosCumplidos: casos.filter((c) => c.estado === "cumplido").length,
    ...(casos.some((c) => c.problema) ? { casosConProblema: casos.filter((c) => c.problema).length } : {}),
    ...(sinCaso.length ? { especificacionesSinCaso: sinCaso.length } : {}),
    total: es.length,
    confirmadas: es.filter((e) => e.estado === "confirmada").length,
    sinTest: es.filter((e) => sinVerificar(e)).length,
    ...(es.some((e) => e.rotos.length) ? { conReferenciasRotas: es.filter((e) => e.rotos.length).length } : {}),
  };
}

const COMO_COMPLETAR = "Specifications are written in `especificaciones` of the feature page (product/feat-*.md). The guide to deduce them from the code and the tests: `flowbrain specs --guide`.";
const COMO_AGRUPAR = "Some specifications are in no use case: group them in `casos` of the page (name of what someone does, who, and the ids of its specifications). The guide: `flowbrain specs --guide`.";
const COMO_HALLAZGOS = "Some rules have a `hallazgo` (finding): the agent that tried to test them found that the code does not satisfy them (`codigo_no_cumple`) or that they cannot be tested without touching the code (`no_testeable`). Without `decision`, a person decides; with `regla_mal`, fix the rule text (or delete it) with /flowbrain-specs and delete the finding; with `codigo_mal`, it is development work: don't fix it here. The product code is never changed from a test request.";
const COMO_CORREGIR = "A person marked use cases as wrong (`problema`): fix the case or its specifications according to what it says and delete `problema` from the page.";

/**
 * Requisitos de negocio y de producto de cada funcionalidad: qué tiene que cumplirse, qué archivos lo cumplen y qué
 * casos de test lo verifican. Los declara la página de la funcionalidad; acá se cruzan con el índice.
 */
export function especificaciones(ctx: Contexto, p: EspecificacionesParams = {}) {
  const ix = indice(ctx);
  if (p.estado && p.estado !== "propuesta" && p.estado !== "confirmada") throw new ConsultaError("parametro_invalido", `unknown state: ${p.estado}. Available: propuesta, confirmada`);
  if (p.tipo && p.tipo !== "negocio" && p.tipo !== "producto") throw new ConsultaError("parametro_invalido", `unknown type: ${p.tipo}. Available: negocio, producto`);
  const pasa = (e: NonNullable<Ficha["especificaciones"]>[number]) => (!p.estado || e.estado === p.estado) && (!p.tipo || e.tipo === p.tipo) && (!p.sin_test || sinVerificar(e)) && (!p.con_hallazgo || !!e.hallazgo);

  if (!p.funcionalidad) {
    const fichas = [...ix.fichas.values()];
    const filas = fichas
      .map((f) => {
        const es = (f.especificaciones ?? []).filter(pasa);
        const casos = (f.tests ?? []).reduce((n, t) => n + t.casos.length, 0);
        const cu = casosDeFicha(f);
        return { id: f.id, nombre: nombre(ctx, f.id), casosDeUso: cu.casos.length, casosCumplidos: cu.casos.filter((c) => c.estado === "cumplido").length, ...(cu.casos.some((c) => c.problema) ? { casosConProblema: cu.casos.filter((c) => c.problema).length } : {}), especificacionesSinCaso: cu.sinCaso.length, especificaciones: es.length, confirmadas: es.filter((e) => e.estado === "confirmada").length, sinTest: es.filter((e) => sinVerificar(e)).length, casosDeTest: casos, casosSinEspecificacion: casosSinEspecificacion(f).length };
      })
      .filter((x) => !p.con_problema || x.casosConProblema)
      .sort((a, b) => b.especificaciones - a.especificaciones || b.casosDeTest - a.casosDeTest || cmp(a.id, b.id));
    const todas = fichas.flatMap((f) => (f.especificaciones ?? []).filter(pasa));
    const todosCasos = fichas.flatMap((f) => casosDeFicha(f).casos);
    const sinCaso = fichas.reduce((n, f) => n + casosDeFicha(f).sinCaso.length, 0);
    const res = {
      herramienta: "especificaciones",
      casosDeUso: todosCasos.length,
      casosCumplidos: todosCasos.filter((c) => c.estado === "cumplido").length,
      casosSinTest: todosCasos.filter((c) => c.estado === "sin_test").length,
      casosConProblema: todosCasos.filter((c) => c.problema).length,
      ...hallazgosDe(fichas.flatMap((f) => f.especificaciones ?? [])),
      especificacionesSinCaso: sinCaso,
      total: todas.length,
      confirmadas: todas.filter((e) => e.estado === "confirmada").length,
      propuestas: todas.filter((e) => e.estado === "propuesta").length,
      sinTest: todas.filter((e) => sinVerificar(e)).length,
      conReferenciasRotas: todas.filter((e) => e.rotos.length).length,
      funcionalidadesSinEspecificaciones: fichas.filter((f) => !(f.especificaciones ?? []).length).length,
      funcionalidades: filas,
      avisos: [
        ...(fichas.length === 0 ? ["there are no features: first run `flowbrain feature --guide`"] : []),
        ...(todas.length === 0 && fichas.length ? [COMO_COMPLETAR] : []),
        ...(sinCaso ? [COMO_AGRUPAR] : []),
        ...(todosCasos.some((c) => c.problema) ? [COMO_CORREGIR] : []),
        ...(fichas.some((f) => (f.especificaciones ?? []).some((e) => e.hallazgo)) ? [COMO_HALLAZGOS] : []),
        ...avisosIndice(ix),
      ],
    };
    return ajustarLista(res, "funcionalidades", p.budget_tokens);
  }

  const f = resolverFeat(ctx, ix, p.funcionalidad);
  const sueltos = casosSinEspecificacion(f);
  const cu = casosDeFicha(f);
  const casoDe = new Map<string, string>();
  cu.casos.forEach((c) => c.suyas.forEach((e) => casoDe.set(e.id, c.id)));
  const lista = (f.especificaciones ?? []).filter(pasa).map((e) => ({
    id: e.id,
    texto: e.texto,
    tipo: e.tipo,
    estado: e.estado,
    ...(casoDe.has(e.id) ? { caso: casoDe.get(e.id)! } : {}),
    archivos: e.archivos,
    tests: e.tests.map((t) => (t.caso ? `${t.archivo}::${t.caso}${t.linea ? ` (L${t.linea})` : ""}` : `${t.archivo} (${t.casos ?? "?"} casos)`)),
    ...(sinVerificar(e) ? { sinTest: true as const } : {}),
    ...(e.manual ? { manual: e.manual } : {}),
    ...(e.hallazgo ? { hallazgo: e.hallazgo } : {}),
    ...(e.rotos.length ? { rotos: e.rotos } : {}),
  }));
  const res = {
    herramienta: "especificaciones",
    funcionalidad: f.id,
    nombre: nombre(ctx, f.id),
    ...resumenDeEspecificaciones(f),
    ...hallazgosDe(f.especificaciones ?? []),
    // Qué puede hacer alguien con la funcionalidad. El mismo `id` en otro cerebro es el mismo caso, del otro lado.
    casos: cu.casos
      .filter((c) => !p.con_problema || c.problema)
      .map((c) => ({ id: c.id, nombre: c.nombre, ...(c.quien ? { quien: c.quien } : {}), estado: c.estado, especificaciones: c.suyas.map((e) => e.id), ...(c.problema ? { problema: c.problema } : {}) })),
    ...(cu.sinCaso.length ? { especificacionesSinCaso: cu.sinCaso.map((e) => e.id) } : {}),
    especificaciones: lista,
    // Casos de test que no verifican ninguna especificación declarada: o falta escribirla, o falta unirlos.
    casosSinEspecificacion: { total: sueltos.length, lista: sueltos.slice(0, 40).map((c) => `${c.archivo}::${c.caso} (L${c.linea})`) },
    avisos: [
      ...((f.especificaciones ?? []).length === 0 ? [COMO_COMPLETAR] : []),
      ...(cu.sinCaso.length ? [COMO_AGRUPAR] : []),
      ...(cu.casos.some((c) => c.problema) ? [COMO_CORREGIR] : []),
      ...((f.especificaciones ?? []).some((e) => e.hallazgo) ? [COMO_HALLAZGOS] : []),
      ...((f.especificaciones ?? []).some((e) => e.rotos.length) ? ["there are references the index no longer finds (`rotos`): a moved file or a renamed test case; fix them in the page"] : []),
      ...avisosIndice(ix),
    ],
    indice: versiones(ix),
  };
  return ajustarLista(res, "especificaciones", p.budget_tokens);
}

// ------------------------------------------------------------------ recorrido

export interface RecorridoParams {
  desde: string;
  budget_tokens?: number | null;
  /** Con varios cerebros: las llamadas que atiende otro cerebro y cómo seguir el recorrido ahí (dec. 319). */
  cruzadas?: CrucesDeRecorrido;
}

export type PasoDeRecorrido = ReturnType<typeof paso> & {
  /** El paso corre en otro cerebro: es lo que ejecuta ahí el endpoint al que se llamó por HTTP. */
  cerebro?: string;
  /** En el primer paso de otro cerebro: la envoltura del endpoint al que se llegó (guardas, validación). */
  envueltoPor?: string[];
};

/**
 * Lo que un recorrido necesita para cruzar de cerebro. Una llamada HTTP que atiende otro cerebro no es una relación
 * del cerebro que llama (queda pendiente en su extracción, la unen los cruces del registro): sin esto, el recorrido
 * terminaba en el método que llama, sin decir a dónde iba.
 */
export interface CrucesDeRecorrido {
  /** Llamadas de este cerebro que atiende un endpoint de otro, por su evidencia (`repo:ruta#Ln`). */
  salientes: Map<string, { cerebro: string; endpoint: string }>;
  /** Lo que ejecuta ese endpoint en su cerebro, ya como pasos de `recorrido`; o por qué no se puede seguir. */
  seguir(cerebro: string, endpoint: string): { pasos: PasoDeRecorrido[]; envueltoPor?: string[] } | { noSeguido: CruceNoSeguido };
  /**
   * Marca que el recorrido de un endpoint de este cerebro está en curso y devuelve cómo cerrarlo: si otro cerebro le
   * devuelve la llamada, no se expande de nuevo el endpoint por el que se preguntó.
   */
  abrir?(endpoint: string): () => void;
}
/**
 * Por qué un cruce queda sin sus pasos: el cerebro que lo atiende no está compilado; el endpoint ya se está
 * recorriendo más arriba (dos servicios que se llaman entre sí); o su recorrido no salió (no se encontró quién lo atiende).
 */
export type CruceNoSeguido = "sin_compilar" | "en_curso" | "sin_recorrido";
const avisoNoSeguido = (destino: string, cerebro: string, motivo: CruceNoSeguido) =>
  motivo === "sin_compilar"
    ? `calls ${destino}, but brain ${cerebro} could not be loaded (not compiled): what that endpoint executes there is unknown, not empty`
    : motivo === "en_curso"
      ? `calls ${destino}, which is already being walked above (services that call each other): not expanded again`
      : `calls ${destino}, but its flow could not be walked in brain ${cerebro} (the method serving it was not found): what it executes there is unknown, not empty`;

/**
 * Los pasos con lo que cruza de cerebro: el método que contiene una llamada atendida por otro cerebro la suma a su
 * `toca` (`llama_a cerebro/endpoint`) y, después de lo que él llama en su cerebro, siguen los pasos de ese endpoint
 * en el otro, marcados con `cerebro`, un nivel más abajo. Un endpoint que ya se expandió en este recorrido no se
 * expande de nuevo: queda su primer paso con `repite` y el resumen de lo que tocó, como un método repetido dentro de
 * un cerebro. Un cruce que no se puede seguir lo avisa el paso que llama: el silencio no es «no hace nada».
 */
/**
 * Los cruces como toques del recorredor, para que entren antes de podar: una función suelta cuyo único efecto es
 * llamar a otro cerebro se omitía por «no tocar nada», y con ella el cruce (pasa en Go, Python y TS sin clases).
 * El toque se escribe igual que el que suma `conCruces` (`llama_a cerebro/endpoint`); sin `endpoint`, no se intenta
 * seguirlo dentro de este cerebro.
 */
function toquesDeCruces(x: CrucesDeRecorrido | undefined): ToquesExtra | undefined {
  if (!x?.salientes.size) return undefined;
  const out: ToquesExtra = new Map();
  for (const [ev, d] of x.salientes) {
    const m = /^([^#]+)#L(\d+)/.exec(ev);
    if (m) out.set(m[1]!, [...(out.get(m[1]!) ?? []), { linea: Number(m[2]), toque: { verbo: "llama_a", hasta: `${d.cerebro}/${d.endpoint}`, endpoint: null } }]);
  }
  return out;
}

function conCruces(ix: IndiceCodigo, pasos: PasoDeRecorrido[], x: CrucesDeRecorrido | undefined): PasoDeRecorrido[] {
  if (!x?.salientes.size) return pasos;
  const porArchivo = new Map<string, Array<{ linea: number; destino: string }>>();
  for (const [ev, d] of x.salientes) {
    const m = /^([^#]+)#L(\d+)/.exec(ev);
    if (m) porArchivo.set(m[1]!, [...(porArchivo.get(m[1]!) ?? []), { linea: Number(m[2]), destino: `${d.cerebro}/${d.endpoint}` }]);
  }
  const out: PasoDeRecorrido[] = [];
  // Los endpoints de otros cerebros ya expandidos en este recorrido: su primer paso y lo que tocó todo su recorrido.
  const hechos = new Map<string, { primero: PasoDeRecorrido; toca: string[] }>();
  // Lo del otro cerebro va al cerrar el subárbol del paso que llama: como el salto por HTTP dentro de un cerebro.
  const abiertos: Array<{ n: number; extra: PasoDeRecorrido[] }> = [];
  const cerrar = (n: number) => {
    while (abiertos.length && abiertos[abiertos.length - 1]!.n >= n) out.push(...abiertos.pop()!.extra);
  };
  for (const p of pasos) {
    cerrar(p.n);
    // Un paso que ya viene de otro cerebro trae sus cruces resueltos.
    const archivo = p.cerebro ? "" : p.ev.slice(0, p.ev.indexOf("#"));
    const lineas = porArchivo.get(archivo);
    if (!lineas) {
      out.push(p);
      continue;
    }
    const desdeL = Number(/#L(\d+)/.exec(p.ev)?.[1] ?? 0);
    const simbolos = ix.estructura.get(archivo)?.simbolos ?? [];
    const s = simbolos.find((y) => y.nombre === p.simbolo && y.linea === desdeL) ?? simbolos.find((y) => y.nombre === p.simbolo);
    const hastaL = s?.fin ?? desdeL;
    const destinos = [...new Set(lineas.filter((c) => c.linea >= desdeL && c.linea <= hastaL).map((c) => c.destino))].sort(cmp);
    if (!destinos.length) {
      out.push(p);
      continue;
    }
    const { aviso, ...resto } = p;
    const toca = [...new Set([...(p.toca ?? []), ...destinos.map((d) => `llama_a ${d}`)])];
    // «No se detectó a qué tabla accede» deja de valer: lo que hace este repositorio es pedírselo a otro servicio.
    const propio = aviso && aviso !== AVISO_SIN_TABLA ? [aviso] : [];
    const extra: PasoDeRecorrido[] = [];
    const noSeguidos: string[] = [];
    // Un paso repetido no se expande: su `toca` ya resume lo que tocó la primera vez.
    for (const d of p.repite ? [] : destinos) {
      const cerebro = d.slice(0, d.indexOf("/")), endpoint = d.slice(d.indexOf("/") + 1);
      const via = `over HTTP: ${d}`;
      const ya = hechos.get(d);
      if (ya) {
        const { n: _n, simbolo, ev, capa, profundidad } = ya.primero;
        extra.push({ n: p.n + 1, simbolo, ev, capa, profundidad: p.profundidad + profundidad, ...(ya.toca.length ? { toca: ya.toca } : {}), via, repite: REPITE_ANTES, cerebro: ya.primero.cerebro ?? cerebro });
        continue;
      }
      const r = x.seguir(cerebro, endpoint);
      if ("noSeguido" in r) {
        noSeguidos.push(avisoNoSeguido(d, cerebro, r.noSeguido));
        continue;
      }
      hechos.set(d, { primero: r.pasos[0]!, toca: [...new Set(r.pasos.flatMap((h) => h.toca ?? []))] });
      r.pasos.forEach((h, i) => extra.push({ ...h, n: p.n + 1 + h.n, profundidad: p.profundidad + h.profundidad, cerebro: h.cerebro ?? cerebro, ...(i === 0 ? { via, ...(r.envueltoPor?.length ? { envueltoPor: r.envueltoPor } : {}) } : {}) }));
    }
    // «No se detectó a qué tabla accede» ya se quitó; lo que no se pudo seguir se suma al aviso del paso.
    const avisos = [...propio, ...noSeguidos];
    out.push({ ...resto, toca, ...(avisos.length ? { aviso: avisos.join("; ") } : {}) });
    if (extra.length) abiertos.push({ n: p.n, extra });
  }
  cerrar(-1);
  return out;
}
/** El aviso de un recorrido que cruzó de cerebro. */
const AVISO_CRUCE = "steps with `cerebro` run in another brain: they are what the endpoint called over HTTP executes there (the brains are joined by the registry's connections); a step labeled with this same brain is a call that came back to it";

export function recorrido(ctx: Contexto, p: RecorridoParams) {
  const ix = indice(ctx);
  const pant = resolverPantalla(ctx, p.desde);
  const extra = toquesDeCruces(p.cruzadas);
  if (pant) {
    const r = recorridoPantalla(ctx, ix, pant, extra);
    const pasos = conCruces(ix, r.pasos, p.cruzadas);
    return ajustarLista({ inicio: pant.id, atiende: r.componente, pasos, ...(r.truncado ? { truncado: true as const } : {}), avisos: [...r.avisos, ...(pasos.some((x) => x.cerebro) ? [AVISO_CRUCE] : [])], indice: versiones(ix) }, "pasos", p.budget_tokens);
  }
  const eps = resolverEndpoints(ctx, p.desde);
  let recorridos: Array<{ inicio: string; atiende: string | null; envueltoPor?: string[]; envuelveA?: ReturnType<typeof envuelveA>; pasos: PasoDeRecorrido[]; truncado?: true }>;
  if (eps.length) {
    recorridos = eps.map((ep) => {
      const h = ix.recorredor.atiende(ep);
      const r = ix.recorredor.desdeEndpoint(ep, extra);
      // La envoltura (middleware, guardas, validación) corre antes del handler: va aparte de los pasos.
      const env = ix.envolturas.get(ep);
      return { inicio: ep, atiende: h ? cita(ix, clave(h.archivo, h.simbolo)) : null, ...(env ? { envueltoPor: env.map(compactarEnvoltura) } : {}), pasos: r.pasos.map((x) => paso(ix, x)), ...(r.truncado ? { truncado: true as const } : {}) };
    });
  } else {
    const claves = resolverSimbolo(ix, p.desde).filter((k) => ix.estructura.get(partes(k).archivo)?.simbolos.some((s) => s.nombre === partes(k).simbolo && s.tipo !== "clase"));
    if (!claves.length) {
      const s = sugerencias(ix, p.desde);
      throw new ConsultaError("nodo_inexistente", `neither an endpoint nor a symbol: ${p.desde}${s.length ? ` (${s.join(", ")}?)` : ""}`);
    }
    recorridos = claves.map((k) => {
      const { archivo, simbolo } = partes(k);
      const r = ix.recorredor.desdeSimbolo(archivo, simbolo, 0, extra);
      const ea = envuelveA(ix, [k]);
      return { inicio: k, atiende: cita(ix, k), ...(ea.length ? { envuelveA: ea } : {}), pasos: r.pasos.map((x) => paso(ix, x)), ...(r.truncado ? { truncado: true as const } : {}) };
    });
  }
  // Las llamadas sin resolver se buscan en los pasos de este cerebro; después entra lo que cruza a otro.
  const sinResolver = sinResolverEnPasos(ix, recorridos.flatMap((r) => r.pasos));
  if (p.cruzadas) {
    recorridos = recorridos.map((r) => {
      // El endpoint por el que se pregunta está en curso mientras se siguen sus cruces.
      const cerrar = eps.length ? p.cruzadas!.abrir?.(r.inicio) : undefined;
      try {
        return { ...r, pasos: conCruces(ix, r.pasos, p.cruzadas) };
      } finally {
        cerrar?.();
      }
    });
  }
  const avisos = [
    ...(recorridos.some((r) => !r.atiende) ? ["the method serving some endpoint was not found at its evidence line (a handler built at run time, or a language or framework the parser does not read): the flow of that endpoint is unknown, not empty"] : []),
    ...(recorridos.some((r) => r.truncado) ? ["flow cut: the walk did not finish"] : []),
    ...(recorridos.some((r) => r.pasos.some((x) => x.cerebro)) ? [AVISO_CRUCE] : []),
    ...sinResolver,
    ...avisosIndice(ix),
  ];
  const res = { recorridos, avisos, indice: versiones(ix) };
  if (recorridos.length === 1) return ajustarLista({ ...recorridos[0]!, avisos, indice: versiones(ix) }, "pasos", p.budget_tokens);
  return ajustarLista(res, "recorridos", p.budget_tokens);
}

// ------------------------------------------------------------------ pantalla

type AtrPantalla = {
  ruta: string;
  componentes: string[];
  evidencia: string;
  envuelta: Array<{ componente: string; sale: Array<{ a: string | null; ruta: string; tipo: string; evidencia: string }> }>;
  sale: Array<{ a: string | null; ruta: string; tipo: string; evidencia: string }>;
  desdeEnvolturas?: Array<{ componente: string; tipo: string; evidencia: string }>;
  pendiente?: string;
};

/**
 * Pantalla por id, por `pantalla /ruta`, por una ruta del front que coincide con una pantalla (y con ningún endpoint),
 * o por el nombre de su componente. `null` si la referencia no parece una pantalla.
 */
function resolverPantalla(ctx: Contexto, ref: string): GraphNode | null {
  const n = ctx.nodo.get(ref);
  if (n) return n.tipo === "pantalla" ? n : null;
  const pantallas = ctx.graph.nodes.filter((x) => x.tipo === "pantalla");
  if (!pantallas.length) return null;
  const explicita = /^pantalla\s+(\/.*)$/i.exec(ref.trim());
  const ruta = explicita ? normalizarRuta(explicita[1]!) : ref.startsWith("/") && !ENDPOINT_REF.test(ref) ? normalizarRuta(ref) : null;
  if (ruta) {
    if (!explicita && resolverEndpoints(ctx, ruta).length) return null;
    const conRuta = pantallas.map((x) => ({ ruta: (x.atributos as AtrPantalla).ruta, n: x }));
    const hit = pantallaDeRuta(ruta, conRuta);
    if (hit) return hit.n;
    if (explicita) throw new ConsultaError("nodo_inexistente", `there is no screen with the route ${ruta}`);
    return null;
  }
  const porComponente = pantallas.filter((x) => x.aliases.includes(ref));
  return porComponente.length === 1 ? porComponente[0]! : null;
}

/** Recorrido de punta a punta desde el componente de una pantalla: cruza al back por HTTP. */
function recorridoPantalla(ctx: Contexto, ix: IndiceCodigo, n: GraphNode, extra?: ToquesExtra) {
  const a = n.atributos as AtrPantalla;
  const componente = a.componentes[a.componentes.length - 1] ?? null;
  const crudos: Paso[] = [];
  let truncado = false;
  // Con varios componentes (la misma ruta declarada dos veces) se recorren todos, y también lo que la envuelve: lo que
  // hace un layout al abrirse lo hace cada pantalla de adentro.
  // Una envoltura que no toca nada (un marco de diseño) no suma pasos.
  const envolturas: string[] = [];
  for (const c of [...raicesDePantalla(a).filter((c) => !a.componentes.includes(c)), ...a.componentes]) {
    const { archivo, simbolo } = partes(c);
    const r = ix.recorredor.desdeSimbolo(archivo, simbolo, 0, extra);
    const propio = a.componentes.includes(c);
    if (!propio && !r.pasos.some((x) => x.toca.length)) continue;
    if (!propio) envolturas.push(c);
    crudos.push(...r.pasos);
    truncado ||= r.truncado;
  }
  // La pantalla es 0 y cada componente de inicio (ella y lo que la envuelve), 1 (dec. 281).
  const pasos = conProfundidad(crudos, 1).map((x) => paso(ix, x));
  const avisos = [
    ...(a.componentes.length > 1 ? [`route ${a.ruta} is declared ${a.componentes.length} times: all its components are walked`] : []),
    ...(a.componentes.length === 0 ? ["the screen component was not found"] : []),
    ...(envolturas.length ? [`the flow includes what its layouts and guards do (${envolturas.map((c) => partes(c).simbolo).join(", ")}): their calls belong to the screen`] : []),
    ...(a.pendiente ? [`unresolved route: ${a.pendiente}`] : []),
    ...(truncado ? ["flow cut: the walk did not finish"] : []),
    ...sinResolverEnPasos(ix, pasos),
  ];
  return { componente: componente ? cita(ix, componente) : null, pasos, truncado, avisos };
}

export interface PantallaParams {
  ruta: string;
  budget_tokens?: number | null;
}

/** Una pantalla del front de punta a punta: de dónde se llega, a dónde lleva, qué la envuelve y qué llama del back. */
export function pantalla(ctx: Contexto, p: PantallaParams) {
  const ix = indice(ctx);
  const n = resolverPantalla(ctx, p.ruta.startsWith("/") && !ctx.nodo.has(p.ruta) ? `pantalla ${p.ruta}` : p.ruta);
  if (!n) {
    const q = normalizar(p.ruta);
    const parecidas = ctx.graph.nodes.filter((x) => x.tipo === "pantalla" && normalizar(`${x.nombre} ${x.aliases.join(" ")}`).includes(q)).map((x) => x.nombre);
    throw new ConsultaError("nodo_inexistente", `no such screen: ${p.ruta}${parecidas.length ? ` (${parecidas.slice(0, 6).join(", ")}?)` : ""}`);
  }
  const a = n.atributos as AtrPantalla;
  const r = recorridoPantalla(ctx, ix, n);
  // Solo lo que llama el front mismo: se descarta lo que cuelga de un salto por HTTP (eso ya es el back).
  let back: number | null = null;
  const delFront = r.pasos.filter((x) => {
    if (back !== null && x.n > back) return false;
    back = x.via?.startsWith("over HTTP") ? x.n : null;
    return back === null;
  });
  const llama = [...new Set(delFront.flatMap((x) => (x.toca ?? []).filter((t) => t.startsWith("llama_a ")).map((t) => t.slice(8))))];
  const salida = (s: AtrPantalla["sale"][number]) => ({ a: s.a ? nombre(ctx, s.a) : `${s.ruta} (no known screen)`, tipo: s.tipo, ev: s.evidencia });
  const entran = ctx.graph.edges.filter((e) => e.verbo === "navega_a" && e.hasta === n.id);
  const res = {
    id: n.id,
    ruta: a.ruta,
    componente: r.componente,
    funcionalidades: [...new Set(a.componentes.flatMap((c) => dueñas(ix, partes(c).archivo)))].sort(cmp),
    declarada: a.evidencia,
    envuelta: a.envuelta.map((e) => ({ componente: cita(ix, e.componente), lleva: e.sale.map(salida) })),
    llegaDesde: [
      ...entran.map((e) => ({ desde: nombre(ctx, e.desde), ev: e.evidencia })),
      ...(a.desdeEnvolturas ?? []).map((d) => ({ desde: `${partes(d.componente).simbolo} (layout or guard, ${d.tipo})`, ev: d.evidencia })),
    ],
    vaA: a.sale.map(salida),
    llamaAlBack: llama,
    // Componentes de una librería del cerebro (un sistema de diseño) que dibuja.
    ...(() => {
      const usa = ctx.graph.edges.filter((e) => e.verbo === "usa" && e.desde === n.id && ctx.nodo.get(e.hasta)?.tipo === "componente");
      return usa.length ? { usaComponentes: usa.map((e) => ({ componente: e.hasta, paquete: String(ctx.nodo.get(e.hasta)!.atributos["paquete"] ?? ""), ev: e.evidencia })) } : {};
    })(),
    recorrido: r.pasos,
    avisos: [
      ...(entran.length === 0 && !(a.desdeEnvolturas ?? []).length ? ["no known screen leads here: it is entered from outside (link, email, callback) or with a route built at runtime"] : []),
      ...r.avisos,
      ...avisosIndice(ix),
    ],
    indice: versiones(ix),
  };
  return ajustarLista(res, ["recorrido", "llegaDesde", "vaA"], p.budget_tokens);
}

// ------------------------------------------------------------------ quien_llama

/** Cuántas piezas hay a cada profundidad (`"1"`, `"2"`…). */
function porProfundidad(xs: Array<{ profundidad: number }>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const x of [...xs].sort((a, b) => a.profundidad - b.profundidad)) out[String(x.profundidad)] = (out[String(x.profundidad)] ?? 0) + 1;
  return out;
}

export interface QuienLlamaParams {
  simbolo: string;
  profundidad?: number;
  budget_tokens?: number | null;
}

export function quienLlama(ctx: Contexto, p: QuienLlamaParams) {
  const ix = indice(ctx);
  // Sin profundidad, hasta el final: todos los que llegan a él, por más arriba que estén (dec. 260).
  const prof = p.profundidad ?? Infinity;
  if (prof !== Infinity && (!Number.isInteger(prof) || prof < 1)) throw new ConsultaError("parametro_invalido", "profundidad must be a positive integer");
  const inicio = resolverSimbolo(ix, p.simbolo);
  if (!inicio.length) {
    const s = sugerencias(ix, p.simbolo);
    throw new ConsultaError("nodo_inexistente", `no such symbol: ${p.simbolo}${s.length ? ` (${s.join(", ")}?)` : ""}`);
  }
  const vistos = new Set(inicio);
  // `profundidad`: a cuántas llamadas del símbolo está quien llama (1 = lo llama directo), la mínima: la primera vez
  // que se lo encuentra a lo ancho (dec. 281). `capa`: la de quien llama (dec. 280).
  const llamadas: Array<{ profundidad: number; capa: Capa; quien: string; llama_a: string; via?: string; siFalla?: true }> = [];
  const yaCitada = new Set<string>();
  const capaDeQuien = new Map<string, Capa>();
  const profDeQuien: Array<{ profundidad: number }> = [];
  // Por encima de un ejecutor genérico solo se sigue a los llamadores que le pasan la clase por la que se llegó (dec. 259).
  let frente: Array<{ k: string; r: RestriccionSubida | null }> = inicio.map((k) => ({ k, r: null }));
  const expandidos = new Set(inicio.map((k) => `${k}|`));
  for (let profundidad = 1; profundidad <= prof && frente.length; profundidad++) {
    const siguiente: typeof frente = [];
    for (const { k, r } of frente) {
      for (const l of [...(ix.llamadores.get(k) ?? [])].sort((a, b) => cmp(a.clave, b.clave))) {
        const s = subirPorLlamada(r, l, claseDeClave(k));
        if (!s.sigue) continue;
        const quien = cita(ix, l.clave, l.linea), llama_a = partes(k).simbolo;
        // Una llamada se cita una vez, en la profundidad mínima (antes, una vez por nivel y con una búsqueda lineal).
        if (!yaCitada.has(`${quien}\u0000${llama_a}`)) {
          yaCitada.add(`${quien}\u0000${llama_a}`);
          const c = capaDe(partes(l.clave).archivo, partes(l.clave).simbolo);
          if (!capaDeQuien.has(l.clave)) { capaDeQuien.set(l.clave, c); profDeQuien.push({ profundidad }); }
          llamadas.push({ profundidad, capa: c, quien, llama_a, ...(l.via ? { via: `event or queue ${l.via}` } : {}), ...(l.siFalla ? { siFalla: true as const } : {}) });
        }
        vistos.add(l.clave);
        const e = `${l.clave}|${firmaSubida(s.r)}`;
        if (!expandidos.has(e)) {
          expandidos.add(e);
          siguiente.push({ k: l.clave, r: s.r });
        }
      }
    }
    frente = siguiente;
  }
  const alcanzados = [...vistos];
  // El código de una envoltura (middleware, guarda) no lo llama nadie del repo: corre antes de los endpoints que envuelve.
  const ea = envuelveA(ix, alcanzados);
  const envueltos = endpointsEnvueltos(ix, ea);
  const endpoints = [...new Set([...alcanzados.flatMap((k) => ix.atiende.get(k) ?? []), ...envueltos])].sort(cmp);
  const feats = new Set<string>();
  for (const k of alcanzados) for (const f of dueñas(ix, partes(k).archivo)) feats.add(f);
  // Las funcionalidades que exponen los endpoints envueltos.
  for (const f of ix.fichas.values()) if (envueltos.some((ep) => f.expone.includes(ep))) feats.add(f.id);
  const consumidoras = [...ix.fichas.values()].filter((f) => f.usa.some((u) => u.endpoint && endpoints.includes(u.endpoint))).map((f) => f.id);
  const sinLlamadorInicio = !llamadas.length && !endpoints.length && !ea.length ? sinLlamadorConocido(ix, inicio) : [];
  const res = {
    simbolo: inicio.map((k) => cita(ix, k)),
    endpoints,
    funcionalidades: [...feats].sort(cmp),
    consumenEsosEndpoints: consumidoras.filter((f) => !feats.has(f)).sort(cmp),
    ...(ea.length ? { envuelve: ea } : {}),
    porHttp: endpoints.flatMap((ep) =>
      (ix.llamanEndpoint.get(ep) ?? []).map((l) => ({ endpoint: ep, quien: l.clave.includes("#L") ? l.clave : cita(ix, l.clave, Number(/#L(\d+)$/.exec(l.evidencia)?.[1])) })),
    ),
    // Conteos al frente (aunque `llamadas` venga en páginas): quiénes llaman, por capa y por profundidad.
    resumen: { llamadores: capaDeQuien.size, porCapa: contarPorCapa(capaDeQuien.values()), porProfundidad: porProfundidad(profDeQuien) },
    llamadas,
    // Nadie lo llama y no es entrada ni envoltura: el framework lo invoca o es código muerto (H3, dec. 301). Vacío no es «seguro».
    ...(sinLlamadorInicio.length ? { sinLlamadorConocido: true } : {}),
    avisos: [
      ...(frente.length ? [`there are more callers above depth ${prof}`] : []),
      ...(sinLlamadorInicio.length ? [avisoSinLlamador(sinLlamadorInicio.map((k) => partes(k).simbolo))] : []),
      ...sinResolverConNombre(ix, inicio),
      ...avisosIndice(ix),
    ],
    indice: versiones(ix),
  };
  return ajustarLista(res, ["llamadas", "porHttp", "consumenEsosEndpoints", "endpoints"], p.budget_tokens);
}

/** Impacto de una envoltura que no es un símbolo del repo (`cors`, `isAuthed` escrito en el lugar, `auth:sanctum`). */
function impactoDeEnvoltura(ctx: Contexto, ix: IndiceCodigo, ea: ReturnType<typeof envuelveA>, budget: number | null | undefined) {
  const endpoints = endpointsEnvueltos(ix, ea);
  const feats = new Set<string>();
  for (const f of ix.fichas.values()) if (endpoints.some((ep) => f.expone.includes(ep))) feats.add(f.id);
  const consumidoras = [...ix.fichas.values()].filter((f) => !feats.has(f.id) && f.usa.some((u) => u.endpoint && endpoints.includes(u.endpoint))).map((f) => f.id);
  const res = {
    pieza: ea.map((w) => w.envoltura).filter((n, i, a) => a.indexOf(n) === i).join(", "),
    tipo: "envoltura",
    envuelve: ea,
    endpoints,
    funcionalidades: [...feats].sort(cmp),
    consumenEsosEndpoints: consumidoras.sort(cmp),
    avisos: [...avisosIndice(ix)],
    indice: versiones(ix),
  };
  void ctx;
  return ajustarLista(res, ["consumenEsosEndpoints", "endpoints", "funcionalidades"], budget);
}

// ------------------------------------------------------------------ impacto

export interface ImpactoParams {
  pieza: string;
  budget_tokens?: number | null;
}

const VERBO: Record<string, string> = { usa: "uses", escribe_en: "writes to", lee_de: "reads", llama_a: "calls", implementa: "is implemented by", vive_en: "lives in", publica_en: "publishes to", consume_de: "consumes from", depende_de: "depends on", alimenta: "receives messages from" };

export interface InfraParams {
  /** Servicio, repo, base, cola, externo o endpoint. Sin nodo: toda la infraestructura del brain. */
  nodo?: string;
  /** Filtra por texto: una variable de entorno, un puerto, una imagen, un paso de pipeline, una ruta. */
  texto?: string;
  budget_tokens?: number | null;
}

/**
 * Infraestructura declarada en los repos: imágenes, servicios de compose, pipelines de CI, variables de entorno
 * (solo nombres), rutas de proxy, manifiestos de Kubernetes, charts de Helm, Terraform y funciones serverless, cada
 * una con su archivo. Para un servicio suma lo del repo donde vive; para un repo, lo de sus servicios; para un
 * endpoint, lo que llega a él (una ruta de Ingress, un evento http, un `route_key`). No necesita índice de código.
 */
export function infra(ctx: Contexto, p: InfraParams) {
  type Item = { clase: string; nombre: string; detalle: string[]; evidencia: string; endpoints?: string[]; endpointsTotal?: number; atiende?: { simbolo: string; evidencia: string } };
  let ids: string[];
  const esEndpoint = p.nodo !== undefined && ctx.nodo.get(p.nodo)?.tipo === "endpoint";
  if (p.nodo !== undefined) {
    if (!ctx.nodo.has(p.nodo)) throw new ConsultaError("nodo_inexistente", `no such node: ${p.nodo}`);
    const vive = (verboDesde: "salientes" | "entrantes") => (ctx[verboDesde].get(p.nodo!) ?? []).filter((e) => e.verbo === "vive_en").map((e) => (verboDesde === "salientes" ? e.hasta : e.desde));
    ids = esEndpoint ? ctx.graph.nodes.map((n) => n.id) : [p.nodo, ...vive("salientes"), ...vive("entrantes")];
  } else ids = ctx.graph.nodes.map((n) => n.id);
  const q = p.texto ? normalizar(p.texto) : "";
  const items = [...new Set(ids)].sort(cmp).flatMap((id) =>
    ((ctx.nodo.get(id)?.atributos["infra"] as Item[] | undefined) ?? [])
      .filter((it) => !esEndpoint || (it.endpoints ?? []).includes(p.nodo!))
      .filter((it) => !q || [it.clase, it.nombre, ...it.detalle, ...(it.endpoints ?? []), it.atiende?.simbolo ?? ""].some((t) => normalizar(t).includes(q)))
      .map((it) => ({
        de: id,
        clase: it.clase,
        nombre: it.nombre,
        detalle: q ? it.detalle.filter((t) => normalizar(t).includes(q) || normalizar(it.nombre).includes(q) || it.clase === q) : it.detalle,
        ev: it.evidencia,
        ...(it.endpoints ? { endpoints: it.endpoints } : {}),
        ...(it.endpointsTotal ? { endpointsTotal: it.endpointsTotal } : {}),
        ...(it.atiende ? { atiende: it.atiende } : {}),
      })),
  );
  const res = {
    ...(p.nodo !== undefined ? { nodo: p.nodo } : {}),
    ...(p.texto ? { texto: p.texto } : {}),
    total: items.length,
    items,
    avisos: items.length
      ? []
      : [
          esEndpoint
            ? "no Ingress route, http event or route_key declared in the repos reaches this endpoint"
            : ctx.graph.nodes.some((n) => n.atributos["infra"])
              ? "nothing matches: no infrastructure is declared for that in the indexed repos"
              : "the brain has no indexed infrastructure (run flowbrain index and flowbrain compile)",
        ],
  };
  return ajustarLista(res, "items", p.budget_tokens);
}

/** Lo que la gente dejó escrito sobre una pieza: decisiones que la explican y equipos dueños de ella y de lo afectado. */
function contextoHumano(ctx: Contexto, id: string, afectados: string[]) {
  const hacia = (desde: string, verbo: string) => (ctx.salientes.get(desde) ?? []).filter((e) => e.verbo === verbo && e.estado !== "deprecado").map((e) => e.hasta);
  const decisiones = hacia(id, "decidido_por").sort(cmp).map((d) => ({ id: d, nombre: ctx.nodo.get(d)?.nombre ?? d, resumen: ctx.nodo.get(d)?.resumen ?? null }));
  const porEquipo = new Map<string, string[]>();
  for (const x of [...(id ? [id] : []), ...new Set(afectados)]) for (const t of hacia(x, "pertenece_a")) porEquipo.set(t, [...(porEquipo.get(t) ?? []), x]);
  const equipos = [...porEquipo.entries()].sort((a, b) => cmp(a[0], b[0])).map(([equipo, por]) => ({ equipo, nombre: ctx.nodo.get(equipo)?.nombre ?? equipo, por: por.sort(cmp) }));
  // Notas sin revisar sobre la pieza o lo afectado: alguien vio que el código no coincide con el brain.
  // Todas: si son muchas, la respuesta del MCP se reparte en páginas (dec. 262); antes se cortaban a 20 sin aviso.
  const notas = [...(id ? [id] : []), ...new Set(afectados)].flatMap((x) => notasDe(ctx, x).map((nota) => ({ de: x, nota })));
  return { ...(decisiones.length ? { decisiones } : {}), ...(equipos.length ? { equipos } : {}), ...(notas.length ? { notas } : {}) };
}

/** Columnas de una tabla como texto: `nombre tipo`, con `pk` y `null` cuando aplica. */
function columnasDe(ctx: Contexto, id: string): string[] | null {
  const cols = ctx.nodo.get(id)?.atributos["columnas"] as Array<{ nombre: string; tipo: string; nulo: boolean; pk: boolean }> | undefined;
  return cols?.length ? cols.map((c) => `${c.nombre} ${c.tipo}${c.pk ? " pk" : ""}${c.nulo ? " null" : ""}`) : null;
}

/** La entrada del impacto de código (`impactoDeCodigo`) sobre el índice: la misma que arma el visor con sus datos. */
export function entradaImpactoCodigo(ctx: Contexto, ix: IndiceCodigo): EntradaImpactoCodigo {
  return {
    sube: (k) => [
      ...(ix.llamadores.get(k) ?? []).map((l) => ({ o: l.clave, v: "llama_a", x: { ...(l.despacho ? { despacho: l.despacho } : {}), ...(l.liga?.length ? { liga: l.liga } : {}) } })),
      ...(ix.usan.get(k) ?? []).map((u) => ({ o: u.clave, v: "usa" })),
    ].filter((r) => r.o !== k),
    clase: claseDeClave,
    puentes: (k) => [
      ...(ix.atiende.get(k) ?? []).map((ep) => ({ id: ep, verbo: "se_atiende_con" })),
      ...(ix.envuelvePor.get(k) ?? []).flatMap((w) => w.endpoints.map((ep) => ({ id: ep, verbo: "envuelve" }))),
      ...dueñas(ix, partes(k).archivo).map((f) => ({ id: f, verbo: "tiene_codigo" })),
    ],
    deps: ix.dependencias,
    esPieza: (id) => ctx.nodo.has(id),
  };
}

const VERBO_CODIGO: Record<string, string> = { llama_a: "calls", usa: "uses", se_atiende_con: "is served by", envuelve: "is wrapped by", tiene_codigo: "holds the code of" };

/** `impacto` de un símbolo de código (dec. 283): `impactoDeCodigo`, la misma función que usa el Impacto del visor. */
function impactoDeSimbolo(ctx: Contexto, ix: IndiceCodigo, claves: string[], budget: number | null | undefined) {
  const niveles = impactoDeCodigo(claves, entradaImpactoCodigo(ctx, ix));
  const info = new Map<string, { via: string; verbo: string }>();
  for (const nv of niveles) for (const x of nv) info.set(x.id, x);
  const esCodigo = (k: string) => !ctx.nodo.has(k) && k.includes("#");
  const nombre = (k: string) => (esCodigo(k) ? cita(ix, k) : k);
  // El porqué, del afectado hacia el símbolo: «calls X, which calls Y».
  const porque = (x: string) => {
    const out: string[] = [];
    for (let c = info.get(x); c; c = info.get(c.via)) out.push(`${VERBO_CODIGO[c.verbo] ?? VERBO[c.verbo] ?? c.verbo} ${esCodigo(c.via) ? partes(c.via).simbolo : c.via}`);
    return out.join(", which ");
  };
  const tipoDe = (k: string) => (esCodigo(k) ? (ix.estructura.get(partes(k).archivo)?.simbolos.find((s) => s.nombre === partes(k).simbolo)?.tipo ?? "simbolo") : (ctx.nodo.get(k)?.tipo ?? ""));
  const afectados = niveles.flat().map((x) => ({
    profundidad: x.profundidad,
    pieza: nombre(x.id),
    tipo: tipoDe(x.id),
    ...(esCodigo(x.id) ? { capa: capaDe(partes(x.id).archivo, partes(x.id).simbolo) } : capaDeNodo(ctx, x.id)),
    porque: porque(x.id),
  }));
  const ids = niveles.flat().map((x) => x.id);
  const ea = envuelveA(ix, claves);
  const res = {
    simbolo: claves.map((k) => cita(ix, k)),
    resumen: resumenDePiezas(afectados),
    endpoints: ids.filter((k) => ctx.nodo.get(k)?.tipo === "endpoint").sort(cmp),
    funcionalidades: ids.filter((k) => ctx.nodo.get(k)?.tipo === "feat").sort(cmp),
    ...(ea.length ? { envuelve: ea } : {}),
    afectados,
    avisos: [
      ...(afectados.length ? [] : ["nothing in the index calls or names it: if the framework invokes it (a handler, a subscriber, a command), that caller is not visible here"]),
      ...sinResolverConNombre(ix, claves),
      ...avisosIndice(ix),
    ],
    indice: versiones(ix),
    nota: "it is a code symbol: impact = who calls it or names it (types, constants) and, from the endpoints, wrapped endpoints and features reached, the graph impact; `quien_llama` lists only the calls, line by line",
  };
  return ajustarLista(res, ["afectados", "endpoints", "funcionalidades"], budget);
}

/** La capa de un nodo del grafo que es código (un archivo, un componente, un test), por su ruta; nada si no lo es. */
function capaDeNodo(ctx: Contexto, id: string): { capa?: Capa } {
  const n = ctx.nodo.get(id);
  if (!n) return {};
  const archivo = n.tipo === "archivo" || n.tipo === "test" ? id : n.tipo === "componente" ? (n.atributos["archivo"] as string | undefined) : undefined;
  return archivo ? { capa: capaDe(archivo, n.tipo === "componente" ? n.nombre : undefined) } : {};
}

/** Cuántas piezas por tipo, por capa (solo las que son código) y por profundidad. */
function resumenDePiezas(xs: Array<{ tipo: string; capa?: Capa; profundidad: number }>) {
  const porTipo: Record<string, number> = {};
  for (const x of xs) porTipo[x.tipo] = (porTipo[x.tipo] ?? 0) + 1;
  const capas = xs.flatMap((x) => (x.capa ? [x.capa] : []));
  return { piezas: xs.length, porTipo: Object.fromEntries(Object.entries(porTipo).sort(([a], [b]) => cmp(a, b))), ...(capas.length ? { porCapa: contarPorCapa(capas) } : {}), porProfundidad: porProfundidad(xs) };
}

const VERBO_IDA: Record<string, string> = { usa: "uses", escribe_en: "writes to", lee_de: "reads", llama_a: "calls", implementa: "relies on", vive_en: "lives in", publica_en: "publishes to", consume_de: "consumes from", depende_de: "depends on", alimenta: "receives messages from" };

export function impactoDe(ctx: Contexto, p: ImpactoParams) {
  const ix = indice(ctx);
  let id = ctx.nodo.has(p.pieza) ? p.pieza : null;
  if (!id) {
    const eps = resolverEndpoints(ctx, p.pieza);
    if (eps.length === 1) id = eps[0]!;
  }
  if (!id) {
    const q = normalizar(p.pieza);
    const nodos = ctx.graph.nodes.filter((n) => n.tipo !== "archivo" && [n.nombre, ...n.aliases].some((k) => normalizar(k) === q));
    if (nodos.length === 1) id = nodos[0]!.id;
  }
  // El nombre de una envoltura sin símbolo del repo (una librería, una función escrita en el lugar): los endpoints que envuelve.
  if (!id && !resolverSimbolo(ix, p.pieza).length) {
    const ea = envuelveA(ix, [], p.pieza);
    if (ea.length) return { ...impactoDeEnvoltura(ctx, ix, ea, p.budget_tokens), nota: "it wraps endpoints (middleware, guard, validation…): impact = the endpoints it wraps and their features" };
  }
  // Un símbolo de código: quién lo llama o lo nombra y, desde los endpoints y funcionalidades alcanzados, el impacto
  // del grafo; lo mismo que el Impacto del visor, con la misma implementación (dec. 283).
  if (!id && resolverSimbolo(ix, p.pieza).length) return impactoDeSimbolo(ctx, ix, resolverSimbolo(ix, p.pieza), p.budget_tokens);
  if (!id) throw new ConsultaError("nodo_inexistente", `could not resolve the piece: ${p.pieza}`);

  const niveles = recorrerImpacto(ix.dependencias, id);
  const info = new Map<string, { via: string; verbo: string }>();
  for (const nv of niveles) for (const x of nv) info.set(x.id, x);
  const porque = (x: string) => {
    const out: string[] = [];
    for (let c = info.get(x); c; c = info.get(c.via)) out.push(`${VERBO[c.verbo] ?? c.verbo} ${c.via}`);
    return out.join(", which ");
  };
  // `profundidad`: a cuántos saltos de la pieza está cada afectada, el camino más corto (dec. 281); `capa`, si es código.
  const afectados = niveles.flatMap((nv, i) => nv.map((x) => ({ profundidad: i + 1, id: x.id, tipo: ctx.nodo.get(x.id)?.tipo ?? "", ...capaDeNodo(ctx, x.id), porque: porque(x.id) })));
  // La otra dirección: de qué depende la pieza (si cambia algo de esto, la afecta a ella).
  const ida = recorrerDependencias(ix.dependencias, id, (n) => ctx.nodo.get(n)?.tipo);
  const infoIda = new Map<string, { via: string; verbo: string }>();
  for (const nv of ida) for (const x of nv) infoIda.set(x.id, x);
  const porqueIda = (x: string) => {
    const out: string[] = [];
    for (let c = infoIda.get(x); c; c = infoIda.get(c.via)) out.unshift(`${c.via} ${VERBO_IDA[c.verbo] ?? c.verbo}`);
    return out.join(", which ") + ` ${x}`;
  };
  const dependeDe = ida.flatMap((nv, i) => nv.map((x) => ({ profundidad: i + 1, id: x.id, tipo: ctx.nodo.get(x.id)?.tipo ?? "", ...capaDeNodo(ctx, x.id), porque: porqueIda(x.id) })));
  const res = {
    pieza: id,
    tipo: ctx.nodo.get(id)?.tipo ?? "",
    ...capaDeNodo(ctx, id),
    // Conteos al frente, aunque las listas vengan en páginas: por tipo de pieza, por capa (las de código) y por profundidad.
    resumen: resumenDePiezas(afectados),
    funcionalidades: afectados.filter((a) => a.tipo === "feat"),
    ...(columnasDe(ctx, id) ? { columnas: columnasDe(ctx, id) } : {}),
    ...contextoHumano(ctx, id, afectados.map((a) => a.id)),
    ...(ix.tocanTabla.has(id) ? { tocadaPor: ix.tocanTabla.get(id)!.map((t) => ({ verbo: t.verbo, quien: t.clave.includes("#") && !/#L\d/.test(t.clave) ? cita(ix, t.clave) : t.clave, ev: t.evidencia })) } : {}),
    tecnicas: afectados.filter((a) => a.tipo !== "feat"),
    dependeDe,
    avisos: [...(afectados.length ? [] : [`nothing depends on this piece in the graph${dependeDe.length ? "; `dependeDe` lists what affects it if it changes" : ""}`]), ...avisosIndice(ix)],
    indice: versiones(ix),
  };
  return ajustarLista(res, ["dependeDe", "tecnicas", "tocadaPor", "columnas", "funcionalidades"], p.budget_tokens);
}

// ------------------------------------------------------------------ riesgo de un cambio

export interface RiesgoParams {
  /** Diff unificado (`git diff`): de ahí salen los archivos y las líneas tocadas. */
  diff?: string;
  /** Archivos tocados, sin diff: `ruta` o `repo:ruta` (cuenta el archivo entero). */
  archivos?: string[];
  /** Repo al que pertenecen las rutas del diff; sin esto se busca la ruta en todos los repos indexados. */
  repo?: string;
  profundidad?: number;
  budget_tokens?: number | null;
}

/** Archivos y rangos de líneas nuevas de un diff unificado. Un archivo borrado cuenta entero (rango vacío = todo). */
export function archivosDeDiff(diff: string): Array<{ ruta: string; rangos: Array<[number, number]> }> {
  const out: Array<{ ruta: string; rangos: Array<[number, number]> }> = [];
  let actual: { ruta: string; rangos: Array<[number, number]> } | null = null;
  let vieja: string | null = null;
  for (const l of diff.split("\n")) {
    const a = /^--- (?:a\/)?(.+?)\s*$/.exec(l);
    if (a) {
      vieja = a[1] === "/dev/null" ? null : a[1]!;
      continue;
    }
    const b = /^\+\+\+ (?:b\/)?(.+?)\s*$/.exec(l);
    if (b) {
      const ruta = b[1] === "/dev/null" ? vieja : b[1]!;
      actual = ruta ? { ruta, rangos: [] } : null;
      if (actual) out.push(actual);
      continue;
    }
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(l);
    if (h && actual) {
      const desde = Number(h[1]), n = h[2] === undefined ? 1 : Number(h[2]);
      // Un bloque que solo borra (n = 0) toca el punto donde estaba.
      actual.rangos.push([Math.max(1, desde), Math.max(1, desde + Math.max(n, 1) - 1)]);
    }
  }
  return out;
}

/**
 * Riesgo de un cambio: de las líneas tocadas a los símbolos, de ahí hacia arriba a quién los llama, y de ahí a los
 * endpoints, pantallas, funcionalidades, tablas, otros repos y equipos alcanzados. `nivel` mide alcance (cuánto se
 * ve afectado y cuán lejos), no la probabilidad de que el cambio esté mal; `motivos` dice de dónde sale.
 */
export function riesgo(ctx: Contexto, p: RiesgoParams) {
  const ix = indice(ctx);
  const prof = p.profundidad ?? Infinity;
  if (prof !== Infinity && (!Number.isInteger(prof) || prof < 1)) throw new ConsultaError("parametro_invalido", "profundidad must be a positive integer");
  const entradas = [...(p.diff ? archivosDeDiff(p.diff) : []), ...(p.archivos ?? []).map((ruta) => ({ ruta, rangos: [] as Array<[number, number]> }))];
  if (!entradas.length) throw new ConsultaError("parametro_invalido", "riesgo needs a diff or a list of files");
  if (p.repo !== undefined && ctx.nodo.get(p.repo)?.tipo !== "repo") throw new ConsultaError("nodo_inexistente", `no such repo: ${p.repo}`);

  const todos = [...ix.estructura.keys()];
  const fuera: string[] = [], ambiguos: string[] = [];
  const tocados = new Set<string>(), nombrados = new Set<string>(), archivos = new Set<string>(), sinSimbolo: string[] = [], invocablesTocados: string[] = [];
  for (const e of entradas) {
    const exacto = ix.estructura.has(e.ruta) ? [e.ruta] : p.repo ? (ix.estructura.has(`${p.repo}:${e.ruta}`) ? [`${p.repo}:${e.ruta}`] : []) : todos.filter((k) => k.endsWith(`:${e.ruta}`));
    if (!exacto.length) { fuera.push(e.ruta); continue; }
    if (exacto.length > 1) ambiguos.push(e.ruta);
    for (const archivo of exacto) {
      archivos.add(archivo);
      const dentro = simbolosTocados(ix.estructura.get(archivo)!.simbolos, e.rangos);
      if (!dentro.length) sinSimbolo.push(archivo);
      for (const s of dentro) {
        tocados.add(clave(archivo, s.nombre));
        if (!INVOCABLES.has(s.tipo)) nombrados.add(clave(archivo, s.nombre));
        else invocablesTocados.push(clave(archivo, s.nombre));
      }
    }
  }

  // Hacia arriba: quién llama a lo tocado y quién nombra un tipo o una constante tocados.
  const vistos = new Set(tocados);
  // Por encima de un ejecutor genérico, solo los llamadores que le pasan la clase por la que se llegó (dec. 259).
  let frente: Array<{ k: string; r: RestriccionSubida | null }> = [...tocados].map((k) => ({ k, r: null })), cortado = false;
  const expandidos = new Set([...tocados].map((k) => `${k}|`));
  for (let nivel = 1; frente.length; nivel++) {
    if (nivel > prof) { cortado = true; break; }
    const sig: typeof frente = [];
    for (const { k, r } of frente) {
      for (const l of [...(ix.llamadores.get(k) ?? []), ...(ix.usan.get(k) ?? [])]) {
        const s = subirPorLlamada(r, l as LlamadaParaSubir, claseDeClave(k));
        if (!s.sigue) continue;
        vistos.add(l.clave);
        const e = `${l.clave}|${firmaSubida(s.r)}`;
        if (!expandidos.has(e)) { expandidos.add(e); sig.push({ k: l.clave, r: s.r }); }
      }
    }
    frente = sig;
  }
  // Usos directos de cada tipo o constante tocados; los que nadie nombra dicen por qué.
  const usos: string[] = [], sinUsos: string[] = [], sinRegistro = new Set<string>();
  for (const k of [...nombrados].sort(cmp)) {
    const us = ix.usan.get(k) ?? [];
    for (const u of [...us].sort((a, b) => cmp(a.clave, b.clave))) usos.push(`${partes(k).simbolo} ← ${cita(ix, u.clave, u.linea)}`);
    if (us.length) continue;
    const repo = k.slice(0, k.indexOf(":"));
    if (ix.sinReferencias.has(repo)) sinRegistro.add(repo);
    else sinUsos.push(partes(k).simbolo);
  }
  const alcanzados = [...vistos].sort(cmp);
  const endpoints = [...new Set(alcanzados.flatMap((k) => ix.atiende.get(k) ?? []))].sort(cmp);
  // Pantallas: las que dibujan un componente alcanzado y las que llaman a un endpoint alcanzado.
  const pantallas = new Set<string>();
  for (const n of ctx.graph.nodes) {
    if (n.tipo !== "pantalla") continue;
    if (raicesDePantalla(n.atributos as { componentes?: string[] }).some((c) => vistos.has(c))) pantallas.add(n.id);
  }
  for (const e of ctx.graph.edges) if (e.verbo === "llama_a" && e.endpoint && endpoints.includes(e.endpoint) && ctx.nodo.get(e.desde)?.tipo === "pantalla") pantallas.add(e.desde);
  const feats = new Set<string>();
  for (const a of archivos) for (const f of dueñas(ix, a)) feats.add(f);
  for (const k of alcanzados) for (const f of dueñas(ix, partes(k).archivo)) feats.add(f);
  for (const e of ctx.graph.edges) if (e.verbo === "implementa" && (endpoints.includes(e.desde) || pantallas.has(e.desde)) && ctx.nodo.get(e.hasta)?.tipo === "feat") feats.add(e.hasta);
  // Tablas: las que tocan directamente los símbolos cambiados.
  const tablas = new Map<string, Set<string>>();
  for (const [tabla, quienes] of ix.tocanTabla) for (const q of quienes) if (tocados.has(q.clave)) tablas.set(tabla, (tablas.get(tabla) ?? new Set()).add(q.verbo));
  const repoDe = (k: string) => k.slice(0, k.indexOf(":"));
  const propios = new Set([...archivos].map(repoDe));
  const otrosRepos = [...new Set(endpoints.flatMap((ep) => (ix.llamanEndpoint.get(ep) ?? []).map((l) => repoDe(l.clave))))].filter((r) => !propios.has(r)).sort(cmp);
  const humano = contextoHumano(ctx, "", [...feats, ...endpoints, ...tablas.keys(), ...[...feats].flatMap((f) => (ctx.entrantes.get(f) ?? []).filter((e) => e.verbo === "implementa" && ctx.nodo.get(e.desde)?.tipo === "svc").map((e) => e.desde))]);

  const escribe = [...tablas.entries()].filter(([, v]) => v.has("escribe_en")).map(([t]) => t).sort(cmp);
  const motivos = [
    ...(otrosRepos.length ? [`consumed over HTTP by other repos: ${otrosRepos.join(", ")}`] : []),
    ...(feats.size >= 3 ? [`reaches ${feats.size} features`] : []),
    ...(escribe.length ? [`changes code that writes to ${escribe.join(", ")}`] : []),
    ...(endpoints.length ? [`reaches ${endpoints.length} endpoint${endpoints.length > 1 ? "s" : ""}`] : []),
    ...(pantallas.size ? [`reaches ${pantallas.size} screen${pantallas.size > 1 ? "s" : ""}`] : []),
    ...(feats.size > 0 && feats.size < 3 ? [`reaches ${feats.size} feature${feats.size > 1 ? "s" : ""}`] : []),
  ];
  // Lo que nadie del código indexado llama (H3, dec. 301): lo invoca el framework o es código muerto, y desde acá no se
  // sabe cuál. Su alcance es desconocido, así que el riesgo nunca es «bajo» por no ver a nadie arriba.
  const sinLlamador = sinLlamadorConocido(ix, invocablesTocados);
  if (sinLlamador.length) motivos.push(`${sinLlamador.length} changed ${sinLlamador.length === 1 ? "function has" : "functions have"} no known caller (code the framework invokes, or dead code): its reach is unknown`);
  const nivelVisto = otrosRepos.length || feats.size >= 3 || escribe.length ? "alto" : endpoints.length || pantallas.size || feats.size === 2 ? "medio" : "bajo";
  const nivel = nivelVisto === "bajo" && sinLlamador.length ? "medio" : nivelVisto;
  const res = {
    nivel,
    motivos,
    ...(sinLlamador.length ? { sinLlamadorConocido: sinLlamador.map((k) => cita(ix, k)) } : {}),
    cambia: [...tocados].sort(cmp).map((k) => cita(ix, k)),
    funcionalidades: [...feats].sort(cmp),
    endpoints,
    pantallas: [...pantallas].sort(cmp),
    tablas: [...tablas.entries()].sort((a, b) => cmp(a[0], b[0])).map(([t, v]) => `${[...v].sort(cmp).join(" y ")} ${t}`),
    otrosRepos,
    ...humano,
    usos,
    llamadores: alcanzados.filter((k) => !tocados.has(k)).map((k) => cita(ix, k)),
    avisos: [
      ...(fuera.length ? [`files outside the index (their reach could not be measured): ${fuera.join(", ")}`] : []),
      ...(ambiguos.length ? [`path in several repos, all were taken (pass repo): ${ambiguos.join(", ")}`] : []),
      ...(sinSimbolo.length ? [`changes outside any symbol (imports, loose top-level code, configuration): ${[...new Set(sinSimbolo)].sort(cmp).join(", ")}`] : []),
      ...(sinUsos.length ? [`types or constants no indexed symbol names (if used, it is outside the analyzed code: another repo, templates, text or reflection): ${sinUsos.join(", ")}`] : []),
      ...(sinRegistro.size ? [`the index of ${[...sinRegistro].sort(cmp).join(", ")} does not record who uses types and constants (indexed before they were recorded, or its parser does not follow them): run \`flowbrain index\` and \`flowbrain compile\` to follow them`] : []),
      ...(cortado ? [`there are more callers above depth ${prof}`] : []),
      ...(sinLlamador.length ? [avisoSinLlamador(sinLlamador.map((k) => partes(k).simbolo))] : []),
      ...sinResolverConNombre(ix, [...tocados]),
      ...avisosIndice(ix),
    ],
    indice: versiones(ix),
  };
  return ajustarLista(res, ["llamadores", "usos", "cambia", "pantallas", "endpoints"], p.budget_tokens);
}

const INVOCABLES = new Set(["metodo", "funcion"]);

/**
 * Funciones o métodos sin llamador conocido (H3, dec. 301): nadie del código indexado los llama, no atienden un endpoint
 * ni una entrada (cola, cron, evento, comando) y no envuelven a ningún endpoint. Los invoca el framework (un listener o
 * subscriber, un handler de mensajes, un comando de consola, un hook del ciclo de vida, un método de una interfaz del
 * framework) o son código muerto: el índice no puede decir cuál.
 */
function sinLlamadorConocido(ix: IndiceCodigo, claves: string[]): string[] {
  return [...new Set(claves)]
    .filter((k) => !(ix.llamadores.get(k)?.length) && !(ix.atiende.get(k)?.length) && !envuelveA(ix, [k]).length)
    .sort(cmp);
}
const avisoSinLlamador = (simbolos: string[]) =>
  `no known caller for ${simbolos.join(", ")}: nothing in the indexed code calls it and it serves no endpoint or entry. If the framework invokes it (an event listener or subscriber, a message or command handler, a console command, a lifecycle hook, a method of a framework interface), what it affects is not visible here: check how it is registered (configuration, attributes or decorators, the container) before assuming a change is safe. If nothing registers it, it is dead code`;

/** Símbolos que se siguen por sus usos (`referencias`), no por sus llamadas. */
const NOMBRABLES = new Set(["tipo", "interfaz", "enum", "constante", "clase", "objeto"]);
/** Clases y objetos contienen métodos: cuentan solo si el cambio cae en una línea suya que no es de un método. */
const CONTENEDORES = new Set(["clase", "objeto"]);

/**
 * Símbolos que tocan los rangos (vacío = el archivo entero): funciones y métodos; tipos, interfaces, enums y
 * constantes; y una clase o un objeto si el cambio cae fuera de sus métodos (una propiedad, un decorador, la firma).
 */
export function simbolosTocados<S extends { nombre: string; tipo: string; linea: number; fin?: number | undefined }>(simbolos: S[], rangos: Array<[number, number]>): S[] {
  const seguidos = simbolos.filter((s) => INVOCABLES.has(s.tipo) || NOMBRABLES.has(s.tipo));
  if (!rangos.length) return seguidos;
  const cruza = (s: S, a: number, b: number) => s.linea <= b && a <= (s.fin ?? s.linea);
  return seguidos.filter((s) =>
    rangos.some(([a, b]) => {
      if (!cruza(s, a, b)) return false;
      if (!CONTENEDORES.has(s.tipo)) return true;
      const metodos = simbolos.filter((m) => INVOCABLES.has(m.tipo) && m.nombre.startsWith(`${s.nombre}.`));
      for (let l = Math.max(a, s.linea); l <= Math.min(b, s.fin ?? s.linea); l++) if (!metodos.some((m) => m.linea <= l && l <= (m.fin ?? m.linea))) return true;
      return false;
    }),
  );
}

// ------------------------------------------------------------------ deriva de contratos

/**
 * Cómo se arregla la deriva, dicho para el modelo (dec. 232): lo usan la guía del pedido «deriva» del servidor y el
 * .md que baja el visor, para que digan lo mismo. Nunca un cambio destructivo: lo que se podría borrar va a una nota.
 */
export const REGLAS_DE_DERIVA = [
  "**Never make a destructive change.** Do not delete endpoints, routes, handlers, files or tests, and do not remove fields from a contract. When something looks removable, propose it in the note and leave it as it is.",
  "Open the code at the evidence (`repo:path#Ln`) before deciding, and only change what the code confirms. What you cannot determine stays as it is: say why.",
  "Declarations go in the brain's `calls.yaml`; proposals go in the brain's `_drafts/drift-notes.md`, one section per item (the call or endpoint, what you checked, your proposal). Keep what is already there.",
  "Do not open real environment files (`.env` and similar).",
];
export const COMO_RESOLVER_DERIVA: Readonly<Record<"sinEndpoint" | "disputada" | "sinLlamadas" | "campos", string>> = {
  sinEndpoint: "Open the call. If its path or method is wrong, fix the call so it reaches the endpoint that exists (the problem names one with another method when there is one). If the call is right and the index could not link it (a URL built at runtime, a base that goes to another service), declare its real destination in the brain's `calls.yaml`, section `http`: `{ desde: \"repo:path#Symbol\", linea: N, metodo: \"GET\", ruta: \"/path/{id}\", base: \"<url base>\", origen: \"modelo\" }`. If it goes to an external service or to one that is not indexed, change nothing: say so.",
  disputada: "It matches more than one endpoint and was linked to none. Open the call, find which service its base URL goes to, and declare it in the brain's `calls.yaml` (section `http`, with its `base`), or fix the call if it is ambiguous by mistake.",
  sinLlamadas: "Look for who uses it (`flowbrain search`, `flowbrain flow`, a search in the repos): another client, a job, a webhook, an external consumer. If a call in an indexed repo uses it and the index missed it, declare that call in `calls.yaml` (section `http`). If it is used from outside (a webhook, a partner, an app that is not indexed), change nothing and write it in the note, so the person marks it «Unused on purpose» in the viewer. If nothing uses it, propose deleting it in the note with what you checked. Never delete it.",
  campos: "Align the side that is wrong. Usually it is the client: send the required fields, stop sending what the back end does not declare, read the response fields that exist. If the contract is the stale side, add to the declared type what the code already sends or returns (never remove a field); if it is in a repo you cannot change, propose the change in the note.",
};
export const CIERRE_DE_DERIVA = [
  "Run `flowbrain brains apply <brain>` so the index sees what you changed, and `flowbrain drift` to check that the problems are gone.",
  "Report briefly what you fixed and where, what you declared, what went to the note, and what you left and why.",
];

export interface DerivaParams {
  /** Servicio a revisar; sin esto, todos. */
  nodo?: string;
  /** Con varios cerebros: lo que este cerebro llama en otros y lo que otros le llaman. Sin esto, la deriva mira solo este cerebro. */
  cruzadas?: DerivaCruzada;
  /**
   * Las marcas del brain (`not-product.yaml`): un endpoint marcado `sin-uso` (nadie lo llama a propósito, dec. 232) no
   * figura entre los que nadie llama; va aparte, en `sinUsoAProposito`. Sin esto, las del contexto.
   */
  noProducto?: readonly MarcaNoProducto[];
  budget_tokens?: number | null;
}

/** Lo que cruza de cerebro, visto desde uno: sale de los cruces del registro (la misma regla que `impacto` y `conexiones`). */
export interface DerivaCruzada {
  /** Cerebros con la comunicación activa con este. */
  vecinos: string[];
  /** Llamadas de este cerebro que atiende un endpoint de otro, por su evidencia. */
  salientes: Map<string, { cerebro: string; endpoint: string }>;
  /** Endpoints de este cerebro que llama otro: quiénes (`cerebro/servicio`). */
  entrantes: Map<string, Set<string>>;
  /** Llamadas que coinciden con endpoints de más de un cerebro y no se unieron a ninguno, por su evidencia. */
  disputadas: Map<string, string[]>;
  /** Llamadas que el registro declara internas del propio servicio, por su evidencia: no son deriva. */
  internas?: Set<string>;
  /** Contrato de un endpoint de otro cerebro (el que atiende una llamada saliente): para comparar campos. */
  contratoDe?: (cerebro: string, endpoint: string) => ContratoEndpoint | null;
}

/** Lo que declara un endpoint: los tipos de cuerpo, query y respuesta, y las formas que conoce su contrato. */
export interface ContratoEndpoint {
  ev: string;
  request: string | null;
  response: string | null;
  query: string | null;
  tipos: Record<string, Record<string, string>>;
}

/** El contrato de un endpoint de este brain (`null` si no existe). */
export function contratoDeEndpoint(ctx: Contexto, endpoint: string): ContratoEndpoint | null {
  const n = ctx.nodo.get(endpoint);
  if (n?.tipo !== "endpoint") return null;
  const a = n.atributos as { evidencia?: string; request?: string | null; response?: string | null; query?: string | null };
  return { ev: String(a.evidencia ?? ""), request: a.request ?? null, response: a.response ?? null, query: a.query ?? null, tipos: ctx.contratos.get(endpoint.slice(0, endpoint.indexOf(":")))?.tipos ?? {} };
}

type Campos = Map<string, { opcional: boolean; tipo: string }>;

/** Campos de una forma: la clave con `?` o el tipo con `undefined` marcan un campo opcional. */
function camposDeForma(f: Record<string, string>): Campos {
  const out: Campos = new Map();
  for (const [k, t] of Object.entries(f)) {
    const nombre = k.endsWith("?") ? k.slice(0, -1) : k;
    out.set(nombre, { opcional: k.endsWith("?") || /(^|\|)\s*undefined\s*(\||$)/.test(t), tipo: t });
  }
  return out;
}

/**
 * Los campos de un tipo declarado por el back, con las formas de su contrato. Una unión (`A | B`) junta los campos de
 * todas sus partes (opcional el que falta en alguna). Sin forma para alguna parte, o si es un arreglo, no se compara.
 */
function camposDelBack(nombre: string, tipos: Record<string, Record<string, string>>): Campos | { motivo: string } {
  const partes = nombre.split(" | ").map((x) => x.trim()).filter((x) => x && x !== "null" && x !== "undefined");
  if (!partes.length) return { motivo: `the back end declares \`${nombre}\`, without fields` };
  if (partes.some((x) => x.endsWith("[]"))) return { motivo: `the back end declares an array (\`${nombre}\`): only objects are compared` };
  const sin = partes.filter((x) => !tipos[x]);
  if (sin.length) return { motivo: `the back end declares \`${sin.join(" | ")}\` and the contract does not have its shape` };
  // Una forma vacía es un tipo de claves libres (`Record<string, …>`, un arreglo asociativo): acepta cualquier campo.
  if (partes.every((x) => !Object.keys(tipos[x]!).length)) return { motivo: `the back end declares \`${nombre}\`, with no declared fields (accepts any)` };
  const out: Campos = new Map();
  const vistos = new Map<string, number>();
  for (const x of partes)
    for (const [k, v] of camposDeForma(tipos[x]!)) {
      vistos.set(k, (vistos.get(k) ?? 0) + 1);
      const ya = out.get(k);
      out.set(k, { opcional: (ya?.opcional ?? false) || v.opcional, tipo: ya?.tipo ?? v.tipo });
    }
  for (const [k, n] of vistos) if (n < partes.length) out.get(k)!.opcional = true;
  return out;
}

/** Nombre sin separadores ni mayúsculas: `player_id` y `playerId` se parecen. */
const compactar = (k: string) => k.replace(/[_-]/g, "").toLowerCase();

/** Lo que una llamada manda (o pasa por query) contra lo que el back declara recibir. */
function compararEntrada(front: Campos, back: Campos) {
  const sobran = [...front.keys()].filter((k) => !back.has(k));
  const faltan = [...back.entries()].filter(([k, v]) => !v.opcional && !front.has(k)).map(([k]) => k);
  const parecidos: string[] = [];
  for (const k of [...sobran]) {
    const b = [...back.keys()].find((x) => !front.has(x) && compactar(x) === compactar(k));
    if (!b) continue;
    parecidos.push(`${k} ↔ ${b}`);
    sobran.splice(sobran.indexOf(k), 1);
    if (faltan.includes(b)) faltan.splice(faltan.indexOf(b), 1);
  }
  // Mandado como opcional y requerido por el back: puede faltar.
  const puedeFaltar = [...back.entries()].filter(([k, v]) => !v.opcional && front.get(k)?.opcional).map(([k]) => k);
  return { sobran: sobran.sort(cmp), faltan: faltan.sort(cmp), puedeFaltar: puedeFaltar.sort(cmp), parecidos: parecidos.sort(cmp) };
}

/** Lo que una llamada espera de la respuesta contra lo que el back declara devolver. */
function compararRespuesta(front: Campos, back: Campos) {
  const faltantes = [...front.keys()].filter((k) => !back.has(k));
  const parecidos: string[] = [];
  const quedan = faltantes.filter((k) => {
    const b = [...back.keys()].find((x) => !front.has(x) && compactar(x) === compactar(k));
    if (b) parecidos.push(`${k} ↔ ${b}`);
    return !b;
  });
  return {
    noVienen: quedan.filter((k) => !front.get(k)!.opcional).sort(cmp),
    opcionalesQueNoVienen: quedan.filter((k) => front.get(k)!.opcional).sort(cmp),
    parecidos: parecidos.sort(cmp),
  };
}

type LadoComparado = "cuerpo" | "query" | "respuesta";

/**
 * Compara, campo por campo, una llamada unida a un endpoint con lo que el endpoint declara. Cada lado (cuerpo, query,
 * respuesta) es comparable solo si los dos tienen forma: si no, se dice por qué, sin contarlo como coincidencia.
 */
function compararLlamada(k: CamposDeLlamada | undefined, c: ContratoEndpoint, metodo: string) {
  const diferencias: Record<string, unknown> = {};
  const noComparables: Array<{ lado: LadoComparado; motivo: string; tipo?: string }> = [];
  let comparados = 0;
  const conCuerpo = !["GET", "DELETE", "HEAD", "OPTIONS"].includes(metodo);
  const entrada = (lado: "cuerpo" | "query", front: LadoDeLlamada | undefined, back: string | null) => {
    if (!front && !back) return;
    if (lado === "cuerpo" && !front && !conCuerpo) return;
    // No manda nada y el back no declara nada: no hay qué comparar.
    if (!back && front?.forma && !Object.keys(front.forma).length) return;
    if (!front) return void noComparables.push({ lado, motivo: lado === "cuerpo" ? "unknown body sent by the call" : "unknown query sent by the call" });
    if (!front.forma) return void noComparables.push({ lado, motivo: "the call sends a type with no fields to compare", tipo: front.tipo });
    if (!back) return void noComparables.push({ lado, motivo: lado === "cuerpo" ? "the back end does not declare the body type" : "the back end does not declare the query type" });
    const b = camposDelBack(back, c.tipos);
    if ("motivo" in b) return void noComparables.push({ lado, motivo: b.motivo.replace(/`[^`]*`/, "un tipo"), tipo: back });
    comparados++;
    const r = compararEntrada(camposDeForma(front.forma), b);
    if (r.sobran.length || r.faltan.length || r.puedeFaltar.length || r.parecidos.length)
      diferencias[lado] = {
        front: front.tipo,
        back,
        ...(r.sobran.length ? { mandaYElBackNoDeclara: r.sobran } : {}),
        ...(r.faltan.length ? { requeridosQueNoManda: r.faltan } : {}),
        ...(r.puedeFaltar.length ? { opcionalesQueElBackRequiere: r.puedeFaltar } : {}),
        ...(r.parecidos.length ? { distintoNombre: r.parecidos } : {}),
      };
  };
  entrada("cuerpo", k?.envia, conCuerpo || k?.envia ? c.request : null);
  entrada("query", k?.query, c.query);
  const f = k?.espera;
  if (!f) noComparables.push({ lado: "respuesta", motivo: "the call does not type the response" });
  else if (!f.forma) noComparables.push({ lado: "respuesta", motivo: "the call expects a type with no fields to compare", tipo: f.tipo });
  else if (!c.response) noComparables.push({ lado: "respuesta", motivo: "the back end does not declare the response type" });
  else {
    const b = camposDelBack(c.response, c.tipos);
    if ("motivo" in b) noComparables.push({ lado: "respuesta", motivo: b.motivo.replace(/`[^`]*`/, "un tipo"), tipo: c.response });
    else {
      comparados++;
      const r = compararRespuesta(camposDeForma(f.forma), b);
      if (r.noVienen.length || r.opcionalesQueNoVienen.length || r.parecidos.length)
        diferencias["respuesta"] = {
          front: f.tipo,
          back: c.response,
          ...(r.noVienen.length ? { esperaYNoViene: r.noVienen } : {}),
          ...(r.opcionalesQueNoVienen.length ? { opcionalesQueNoVienen: r.opcionalesQueNoVienen } : {}),
          ...(r.parecidos.length ? { distintoNombre: r.parecidos } : {}),
        };
    }
  }
  return { diferencias, noComparables, comparados };
}

/**
 * Deriva entre lo que se llama y lo que se atiende: llamadas a rutas que ningún endpoint conocido atiende (o que
 * existen con otro método), llamadas que coinciden con varios endpoints, y endpoints que nadie llama. Lo último solo
 * dice algo si los consumidores del servicio están indexados: por eso se informa cuántos tiene cada servicio.
 *
 * Con un cerebro por repo, casi todo cruza: las llamadas de un front las atiende otro cerebro, y a los endpoints de un
 * back los llama otro. Con `cruzadas`, una llamada atendida en otro cerebro deja de figurar como "sin endpoint" (queda
 * solo la que no atiende nadie), y un endpoint que llama otro cerebro deja de figurar como "sin llamadas".
 */
export function deriva(ctx: Contexto, p: DerivaParams) {
  const ix = indice(ctx);
  if (p.nodo !== undefined && ctx.nodo.get(p.nodo)?.tipo !== "svc") throw new ConsultaError("nodo_inexistente", `no such service: ${p.nodo}`);
  const endpoints = ctx.graph.nodes.filter((n) => n.tipo === "endpoint");
  const svcDe = (ep: string) => ep.slice(0, ep.indexOf(":"));
  const x = p.cruzadas;
  const llamados = new Set([...ctx.graph.edges.filter((e) => e.verbo === "llama_a" && e.endpoint && e.estado !== "deprecado").map((e) => e.endpoint!), ...(x?.entrantes.keys() ?? [])]);
  // Consumidores de cada servicio: otros servicios o pantallas que le llaman algún endpoint.
  const consumidores = new Map<string, Set<string>>();
  for (const e of ctx.graph.edges) {
    if (e.verbo !== "llama_a" || !e.endpoint || e.desde === e.hasta) continue;
    const quien = ctx.nodo.get(e.desde);
    if (quien?.tipo === "svc") consumidores.set(e.hasta, (consumidores.get(e.hasta) ?? new Set()).add(e.desde));
  }
  for (const [ep, quienes] of x?.entrantes ?? []) for (const q of quienes) consumidores.set(svcDe(ep), (consumidores.get(svcDe(ep)) ?? new Set()).add(q));
  const svcs = (p.nodo ? [p.nodo] : [...new Set(endpoints.map((n) => svcDe(n.id)))]).sort(cmp);
  // Una tarea programada no la llama nadie: la dispara su horario.
  const programadas = endpoints.filter((n) => svcs.includes(svcDe(n.id)) && SIN_LLAMADOR.has(String(n.atributos["metodo"]))).length;
  // Lo que una persona marcó como sin uso a propósito: sale de la lista y se dice aparte, con su evidencia.
  const aProposito = new Set((p.noProducto ?? ctx.noProducto ?? []).filter((m) => esMarcaDeEndpoint(m)).map((m) => m.entrada));
  // nadieLoLlama: sin la marca figuraría entre los que nadie llama (al sacar la marca, vuelve a la lista).
  const sinUso = endpoints
    .filter((n) => svcs.includes(svcDe(n.id)) && aProposito.has(n.id))
    .map((n) => ({ endpoint: n.id, ev: String(n.atributos["evidencia"] ?? ""), nadieLoLlama: !SIN_LLAMADOR.has(String(n.atributos["metodo"])) && !llamados.has(n.id) && (consumidores.get(svcDe(n.id))?.size ?? 0) > 0 }));
  const sinLlamadas = endpoints
    .filter((n) => svcs.includes(svcDe(n.id)) && !SIN_LLAMADOR.has(String(n.atributos["metodo"])) && !llamados.has(n.id) && !aProposito.has(n.id) && (consumidores.get(svcDe(n.id))?.size ?? 0) > 0)
    .map((n) => ({ endpoint: n.id, ev: String(n.atributos["evidencia"] ?? "") }));
  const rutaDe = (ref: string) => /^(\w+) (?:\$\{[^}]*\})?(\/\S*)$/.exec(ref);
  const pend = ix.llamadasPendientes.filter((l) => !p.nodo || l.desde === p.nodo || endpoints.some((n) => svcDe(n.id) === p.nodo && l.motivo.includes(String(n.atributos["ruta"]))));
  // Las que atiende otro cerebro, por cerebro, con un ejemplo de cada una.
  const afuera = new Map<string, { llamadas: number; endpoints: Set<string>; ejemplos: Array<{ llamada: string; endpoint: string; ev: string }> }>();
  for (const l of pend) {
    const d = x?.salientes.get(l.evidencia);
    if (!d) continue;
    const v = afuera.get(d.cerebro) ?? afuera.set(d.cerebro, { llamadas: 0, endpoints: new Set(), ejemplos: [] }).get(d.cerebro)!;
    v.llamadas++;
    if (!v.endpoints.has(d.endpoint) && v.ejemplos.length < 5) v.ejemplos.push({ llamada: l.referencia, endpoint: d.endpoint, ev: l.evidencia });
    v.endpoints.add(d.endpoint);
  }
  const disputadas = pend.filter((l) => x?.disputadas.has(l.evidencia)).map((l) => ({ desde: l.desde, llamada: l.referencia, ev: l.evidencia, candidatos: x!.disputadas.get(l.evidencia)! }));
  const sinEndpoint = pend
    .filter((l) => (l.motivo.startsWith("base dinámica y ningún endpoint") || l.motivo.startsWith("no known endpoint matches") || l.motivo.endsWith("matches only ignoring case") || l.motivo.startsWith("endpoint no longer in the contract")) && !x?.salientes.has(l.evidencia) && !x?.disputadas.has(l.evidencia) && !x?.internas?.has(l.evidencia))
    .map((l) => {
      const m = rutaDe(l.referencia);
      const otros = m ? endpoints.filter((n) => rutaCoincide(String(n.atributos["ruta"]), normalizarRuta(m[2]!)) && n.atributos["metodo"] !== m[1]).map((n) => n.id).sort(cmp) : [];
      return { desde: l.desde, llamada: l.referencia, ev: l.evidencia, ...(otros.length ? { existeConOtroMetodo: otros } : {}) };
    });
  const ambiguas = pend.filter((l) => l.motivo === "varios endpoints coinciden").map((l) => ({ desde: l.desde, llamada: l.referencia, ev: l.evidencia, candidatos: l.candidatos }));
  const sinAnalizar = pend.filter((l) => l.motivo === "URL sin ruta reconocible").length;
  const campos = compararCampos(ctx, ix, p.nodo, pend, x);
  const res = {
    ...(p.nodo ? { nodo: p.nodo } : {}),
    llamadasSinEndpoint: sinEndpoint,
    ...(x
      ? {
          comunicadoCon: x.vecinos,
          atendidasEnOtrosCerebros: [...afuera.entries()].sort(([a], [b]) => cmp(a, b)).map(([cerebro, v]) => ({ cerebro, llamadas: v.llamadas, endpoints: v.endpoints.size, ejemplos: v.ejemplos })),
          ...(disputadas.length ? { disputadasEntreCerebros: disputadas } : {}),
          ...(x.internas?.size ? { internasDelServicio: pend.filter((l) => x.internas!.has(l.evidencia)).length } : {}),
        }
      : {}),
    llamadasAmbiguas: ambiguas,
    endpointsSinLlamadasDetectadas: sinLlamadas,
    ...(sinUso.length ? { sinUsoAProposito: sinUso } : {}),
    campos: campos.resumen,
    camposQueNoCoinciden: campos.difieren,
    consumidoresIndexados: Object.fromEntries(svcs.map((s) => [s, [...(consumidores.get(s) ?? [])].sort(cmp)])),
    avisos: [
      ...svcs.filter((s) => !(consumidores.get(s)?.size ?? 0)).map((s) => `${s} has no indexed consumers${x?.vecinos.length ? ` (neither here nor in ${x.vecinos.join(", ")})` : ""}: it is not possible to say which of its endpoints are unused`),
      ...(x && !x.vecinos.length ? ["this brain has no active communication with any other: what it calls outside shows up as without endpoint (flowbrain brains shows it)"] : []),
      ...(x && sinEndpoint.length ? [`calls without endpoint are served neither by this brain nor by ${x.vecinos.join(", ") || "any other"}: either the path no longer exists, or the service that serves it is not indexed or not connected`] : []),
      ...(disputadas.length ? [`${disputadas.length} calls match endpoints of more than one brain: declare which service each URL base goes to (flowbrain evidence lists them)`] : []),
      ...(sinUso.length ? [`${sinUso.length} ${sinUso.length === 1 ? "endpoint is" : "endpoints are"} not counted among the uncalled endpoints because a person marked ${sinUso.length === 1 ? "it" : "them"} as unused on purpose (motivo sin-uso in the brain's not-product.yaml); see \`sinUsoAProposito\`. Remove the entry (or use «Undo» in the viewer) to list ${sinUso.length === 1 ? "it" : "them"} again`] : []),
      ...(programadas ? [`${programadas} ${programadas === 1 ? "entry triggered by a schedule, a queue, an event or the console (CRON, COLA, EVENTO, COMANDO) is" : "entries triggered by a schedule, a queue, an event or the console (CRON, COLA, EVENTO, COMANDO) are"} not counted among the uncalled endpoints: nobody calls them over HTTP`] : []),
      ...(sinAnalizar ? [`${sinAnalizar} calls with a URL built at runtime could not be analyzed: one of them may be the caller of an endpoint listed as uncalled`] : []),
      ...campos.avisos,
      ...avisosIndice(ix),
    ],
    indice: versiones(ix),
  };
  return ajustarLista(res, ["camposQueNoCoinciden", "endpointsSinLlamadasDetectadas", "llamadasAmbiguas", ...(disputadas.length ? (["disputadasEntreCerebros"] as never[]) : []), "llamadasSinEndpoint"], p.budget_tokens);
}

/**
 * Campos de cada llamada unida a un endpoint (en este brain, o en otro con `cruzadas.contratoDe`) contra lo que el
 * endpoint declara: lo que se manda de más, lo requerido que no se manda y lo que se espera de la respuesta y no viene.
 * Lo que no se puede comparar (un lado sin tipo o sin forma) se cuenta por motivo, nunca como coincidencia.
 */
function compararCampos(ctx: Contexto, ix: IndiceCodigo, nodo: string | undefined, pend: IndiceCodigo["llamadasPendientes"], x: DerivaCruzada | undefined) {
  const svcDe = (ep: string) => ep.slice(0, ep.indexOf(":"));
  const unidas: Array<{ llamada: string; ev: string; endpoint: string; cerebro?: string; contrato: ContratoEndpoint | null }> = [];
  for (const u of ix.llamadasUnidas) {
    if (nodo && u.desde !== nodo && svcDe(u.endpoint) !== nodo) continue;
    const a = ctx.nodo.get(u.endpoint)?.atributos as { metodo?: string; ruta?: string } | undefined;
    unidas.push({ llamada: `${a?.metodo ?? ""} ${a?.ruta ?? ""}`.trim(), ev: u.evidencia, endpoint: u.endpoint, contrato: contratoDeEndpoint(ctx, u.endpoint) });
  }
  for (const l of pend) {
    const d = x?.salientes.get(l.evidencia);
    if (d) unidas.push({ llamada: l.referencia, ev: l.evidencia, endpoint: d.endpoint, cerebro: d.cerebro, contrato: x?.contratoDe?.(d.cerebro, d.endpoint) ?? null });
  }
  const difieren: Array<Record<string, unknown>> = [];
  const motivos = new Map<string, { lado: LadoComparado; motivo: string; llamadas: number; tipos: Set<string>; ejemplos: Array<{ llamada: string; ev: string }> }>();
  let comparadas = 0;
  let iguales = 0;
  let grpc = 0;
  const anotar = (lado: LadoComparado, motivo: string, tipo: string | undefined, u: (typeof unidas)[number]) => {
    const k = `${lado}\u0000${motivo}`;
    const v = motivos.get(k) ?? motivos.set(k, { lado, motivo, llamadas: 0, tipos: new Set(), ejemplos: [] }).get(k)!;
    v.llamadas++;
    if (tipo) v.tipos.add(tipo);
    if (v.ejemplos.length < 3) v.ejemplos.push({ llamada: u.llamada, ev: u.ev });
  };
  for (const u of unidas) {
    if (!u.contrato) {
      anotar("respuesta", u.cerebro ? `the endpoint contract in ${u.cerebro} was not loaded` : "the endpoint has no contract", undefined, u);
      continue;
    }
    const metodo = /^(\w+)/.exec(u.endpoint.slice(u.endpoint.indexOf(":") + 1))?.[1] ?? "";
    // Un rpc manda y recibe mensajes del `.proto`: el índice no lee los campos de la llamada del cliente.
    if (metodo === "GRPC") {
      grpc++;
      continue;
    }
    const r = compararLlamada(ix.camposDeLlamada.get(u.ev), u.contrato, metodo);
    for (const n of r.noComparables) anotar(n.lado, n.motivo, n.tipo, u);
    if (!r.comparados) continue;
    comparadas++;
    if (!Object.keys(r.diferencias).length) iguales++;
    else difieren.push({ llamada: u.llamada, ev: u.ev, endpoint: u.endpoint, ...(u.cerebro ? { cerebro: u.cerebro } : {}), evEndpoint: u.contrato.ev, ...r.diferencias });
  }
  // Primero lo que rompe: requeridos que no se mandan y campos esperados que no vienen.
  const grave = (d: Record<string, unknown>) =>
    (((d["cuerpo"] as { requeridosQueNoManda?: string[] } | undefined)?.requeridosQueNoManda?.length ?? 0) +
      ((d["query"] as { requeridosQueNoManda?: string[] } | undefined)?.requeridosQueNoManda?.length ?? 0) +
      ((d["respuesta"] as { esperaYNoViene?: string[] } | undefined)?.esperaYNoViene?.length ?? 0));
  difieren.sort((a, b) => grave(b) - grave(a) || cmp(String(a["ev"]), String(b["ev"])));
  // Los repos cuyo índice es de antes de que se guardaran los campos de las llamadas, como dato: el visor lo dice en su
  // idioma sin tener que reconocer el texto del aviso (dec. 315).
  const reposSinCampos = [...ix.sinCampos].sort(cmp);
  const resumen = {
    ...(reposSinCampos.length ? { reposSinCampos } : {}),
    llamadasUnidas: unidas.length,
    comparadas,
    sinDiferencias: iguales,
    conDiferencias: difieren.length,
    noComparables: [...motivos.values()]
      .sort((a, b) => b.llamadas - a.llamadas || cmp(a.lado, b.lado) || cmp(a.motivo, b.motivo))
      .map((v) => ({ lado: v.lado, motivo: v.motivo, llamadas: v.llamadas, ...(v.tipos.size ? { tipos: [...v.tipos].sort(cmp) } : {}), ejemplos: v.ejemplos })),
  };
  const sinCampos = [...ix.sinCampos].sort(cmp);
  const entrantes = nodo ? [...(x?.entrantes.keys() ?? [])].some((e) => svcDe(e) === nodo) : (x?.entrantes.size ?? 0) > 0;
  const avisos = [
    ...(sinCampos.length ? [`the index of ${sinCampos.join(", ")} does not include call fields (indexed before they were recorded): run \`flowbrain index\` so \`deriva\` compares them`] : []),
    ...(unidas.length ? ["fields are compared at the top level of the object (not inside `data`), by name; a side without a type or shape shows up in `campos.noComparables`, not as a match"] : []),
    ...(grpc ? [`${grpc} linked gRPC ${grpc === 1 ? "call is" : "calls are"} not compared by fields: messages live in the \`.proto\` and the index does not read what the client builds`] : []),
    ...(entrantes ? ["the fields of calls coming from other brains are compared in the drift of the calling brain"] : []),
  ];
  return { resumen, difieren, avisos };
}

// ------------------------------------------------------------------ paridad entre dos servicios

export interface ParidadParams {
  /** Servicio de origen (el que se reemplaza) y de destino (el que lo reemplaza). */
  viejo: string;
  nuevo: string;
  budget_tokens?: number | null;
}

/**
 * Paridad de una migración: compara dos servicios por lo que exponen (endpoints o pantallas) y por las tablas que
 * toca cada pieza. Empareja por método y ruta sin importar el nombre de los parámetros; si un lado lleva un prefijo
 * fijo que el otro no (`/api`), lo descuenta. No compara comportamiento: dice qué falta y dónde difieren los datos.
 */
export function paridad(ctx: Contexto, p: ParidadParams) {
  return paridadEntre({ ctx, svc: p.viejo }, { ctx, svc: p.nuevo }, p.budget_tokens);
}

/** Un lado de la comparación: un servicio de un brain. Con `cerebro`, el servicio vive en otro cerebro que el otro lado. */
export interface LadoParidad {
  ctx: Contexto;
  svc: string;
  cerebro?: string;
}

/**
 * La misma paridad, con cada servicio en su propio brain: el caso de una migración con el sistema viejo y el nuevo en
 * cerebros distintos. Las tablas se comparan por nombre sin separadores, porque cada cerebro le puso su id a la página.
 */
export function paridadEntre(viejo: LadoParidad, nuevo: LadoParidad, budget_tokens?: number | null) {
  const p = { viejo: viejo.svc, nuevo: nuevo.svc, budget_tokens };
  for (const l of [viejo, nuevo]) if (l.ctx.nodo.get(l.svc)?.tipo !== "svc") throw new ConsultaError("nodo_inexistente", `no such service: ${l.svc}${l.cerebro ? ` in brain ${l.cerebro}` : ""}`);
  const entreCerebros = viejo.ctx !== nuevo.ctx;
  // Entre cerebros, la misma tabla puede tener la página con otro id (`tabla-club-has-users` y `tabla-clubhasusers`):
  // se compara el nombre sin separadores ni mayúsculas. En un mismo brain, el id.
  const tabla = (id: string) => (entreCerebros ? id.replace(/^(tabla|db)-/, "").replace(/[^a-z0-9]/gi, "").toLowerCase() : id);
  const sinPar = (xs: string[], otros: string[], clave: (x: string) => string) => {
    const o = new Set(otros.map(clave));
    return xs.filter((x) => !o.has(clave(x))).sort(cmp);
  };
  const claveAcceso = (a: string) => `${a.slice(0, a.indexOf(" "))} ${tabla(a.slice(a.indexOf(" ") + 1))}`;
  const forma = (ruta: string) => ruta.replace(/\{[^}]*\}/g, "{}").toLowerCase();
  const piezas = (l: LadoParidad, tipo: "endpoint" | "pantalla") =>
    (l.ctx.salientes.get(l.svc) ?? [])
      .filter((e) => e.verbo === "contiene" && l.ctx.nodo.get(e.hasta)?.tipo === tipo)
      .map((e) => {
        const a = l.ctx.nodo.get(e.hasta)!.atributos as { metodo?: string; ruta: string };
        return { id: e.hasta, metodo: a.metodo ?? "", ruta: forma(a.ruta) };
      });
  const tablasDe = (l: LadoParidad, id: string) => (l.ctx.salientes.get(id) ?? []).filter((e) => e.verbo === "lee_de" || e.verbo === "escribe_en").map((e) => `${e.verbo} ${e.hasta}`);
  const comparar = (tipo: "endpoint" | "pantalla") => {
    const v = piezas(viejo, tipo), n = piezas(nuevo, tipo);
    // Prefijo fijo de un lado (`/api`): el primer segmento que comparten todas sus rutas. Se descuenta solo si así
    // coinciden más piezas que sin descontar nada.
    const comun = (xs: typeof v) => {
      const primero = new Set(xs.map((x) => x.ruta.split("/")[1] ?? ""));
      const unico = primero.size === 1 ? [...primero][0]! : "";
      return unico && !unico.startsWith("{") ? `/${unico}` : "";
    };
    const clave = (x: (typeof v)[number], pre: string) => `${x.metodo} ${pre && (x.ruta === pre || x.ruta.startsWith(`${pre}/`)) ? x.ruta.slice(pre.length) || "/" : x.ruta}`;
    const coinciden = (a: string, b: string) => {
      const claves = new Set(n.map((x) => clave(x, b)));
      return v.filter((x) => claves.has(clave(x, a))).length;
    };
    const [pv, pn] = ([["", ""], ["", comun(n)], [comun(v), ""]] as Array<[string, string]>).reduce((mejor, c) => (coinciden(...c) > coinciden(...mejor) ? c : mejor));
    const enNuevo = new Map(n.map((x) => [clave(x, pn), x.id]));
    const enViejo = new Map(v.map((x) => [clave(x, pv), x.id]));
    const iguales = v.filter((x) => enNuevo.has(clave(x, pv))).map((x) => ({ viejo: x.id, nuevo: enNuevo.get(clave(x, pv))! }));
    const difieren = iguales.flatMap((par) => {
      const a = [...new Set(tablasDe(viejo, par.viejo))], b = [...new Set(tablasDe(nuevo, par.nuevo))];
      const soloViejo = sinPar(a, b, claveAcceso), soloNuevo = sinPar(b, a, claveAcceso);
      return soloViejo.length || soloNuevo.length ? [{ ...par, soloViejo, soloNuevo }] : [];
    });
    return {
      total: { viejo: v.length, nuevo: n.length, migrados: iguales.length },
      faltan: v.filter((x) => !enNuevo.has(clave(x, pv))).map((x) => x.id).sort(cmp),
      soloEnNuevo: n.filter((x) => !enViejo.has(clave(x, pn))).map((x) => x.id).sort(cmp),
      difierenEnTablas: difieren,
    };
  };
  const tablasSvc = (l: LadoParidad) => new Set([l.svc, ...piezas(l, "endpoint").map((x) => x.id)].flatMap((id) => (l.ctx.salientes.get(id) ?? []).filter((e) => e.verbo === "lee_de" || e.verbo === "escribe_en").map((e) => e.hasta)));
  const tv = tablasSvc(viejo), tn = tablasSvc(nuevo);
  const endpoints = comparar("endpoint"), pantallas = comparar("pantalla");
  const res = {
    viejo: p.viejo,
    nuevo: p.nuevo,
    ...(entreCerebros ? { cerebros: { viejo: viejo.cerebro ?? null, nuevo: nuevo.cerebro ?? null } } : {}),
    endpoints,
    pantallas,
    tablasSinMigrar: sinPar([...tv], [...tn], tabla),
    avisos: [
      ...(endpoints.total.viejo + pantallas.total.viejo === 0 ? [`${p.viejo} has no indexed endpoints or screens`] : []),
      ...(endpoints.total.nuevo + pantallas.total.nuevo === 0 ? [`${p.nuevo} has no indexed endpoints or screens`] : []),
      "matched by method and path: a renamed piece shows up as missing on one side and new on the other",
      ...(entreCerebros ? ["each service is in its own brain: tables are compared by name, ignoring hyphens and case (`tabla-club-has-users` and `tabla-clubhasusers` are the same); a renamed table shows up as a difference"] : []),
    ],
  };
  // Recorte por presupuesto: primero lo nuevo, después las diferencias, al final lo que falta (lo que más importa).
  const b = p.budget_tokens === undefined ? null : p.budget_tokens;
  let omitidos = 0;
  const listas: unknown[][] = [pantallas.soloEnNuevo, endpoints.soloEnNuevo, pantallas.difierenEnTablas, endpoints.difierenEnTablas, res.tablasSinMigrar, pantallas.faltan, endpoints.faltan];
  for (const l of listas) while (b !== null && l.length && tokens({ ...res, truncado: true, omitidos: omitidos + 1 }) > b) { l.pop(); omitidos++; }
  return omitidos ? { ...res, truncado: true as const, omitidos } : res;
}

export interface PorResolverParams {
  limite?: number;
  /** Lo que dice `calls.yaml`, para informar cuáles ya entraron al índice. */
  declaradas?: Array<{ desde: string; hacia: string; linea: number }>;
}

/**
 * Dónde se cortan los recorridos: endpoints cuyo recorrido no llega a ninguna tabla y que tienen, en el camino,
 * llamadas que el parser no pudo atribuir (receptor sin tipo declarado). Cada una trae sus candidatos, para que quien
 * lea el código (una persona o un modelo) declare a cuál va en `calls.yaml`.
 */
/**
 * Llamadas HTTP (con ruta) a las que se llega desde el árbol de componentes de una pantalla: las unidas a un endpoint y
 * las pendientes de otro cerebro. Sirve para comprobar que una pantalla sigue llegando a lo que se verificó a mano.
 */
export function llamadasDePantalla(ctx: Contexto, pantalla: string): Array<{ metodo: string; ruta: string }> {
  const ix = ctx.codigo;
  const n = ctx.nodo.get(pantalla);
  if (!ix || !n) return [];
  const vistos = new Set<string>(raicesDePantalla(n.atributos as { componentes?: string[] }));
  const cola = [...vistos];
  // Sin tope: el recorrido termina porque no repite símbolos; con un tope, un árbol grande perdía llamadas (dec. 264).
  while (cola.length) {
    const k = cola.pop()!;
    const { archivo, simbolo } = partes(k);
    const repo = archivo.slice(0, archivo.indexOf(":"));
    for (const i of ix.estructura.get(archivo)?.invoca ?? []) {
      const sig = `${repo}:${i.archivo}#${i.simbolo}`;
      if (i.desde === simbolo && !vistos.has(sig)) {
        vistos.add(sig);
        cola.push(sig);
      }
    }
  }
  const simboloEn = (archivo: string, linea: number) => {
    const dentro = (ix.estructura.get(archivo)?.simbolos ?? []).filter((s) => s.fin !== undefined && s.linea <= linea && linea <= s.fin);
    return dentro.length ? dentro.reduce((a, b) => (b.linea >= a.linea ? b : a)).nombre : null;
  };
  const out: Array<{ metodo: string; ruta: string }> = [];
  for (const [ep, xs] of ix.llamanEndpoint) {
    const e = ctx.nodo.get(ep);
    if (e && xs.some((x) => vistos.has(x.clave))) out.push({ metodo: String(e.atributos["metodo"]).toUpperCase(), ruta: String(e.atributos["ruta"]) });
  }
  for (const l of ix.llamadasPendientes) {
    const m = l.llamada?.ruta ? /^(.*)#L(\d+)$/.exec(l.evidencia) : null;
    const s = m ? simboloEn(m[1]!, Number(m[2])) : null;
    if (m && s && vistos.has(`${m[1]}#${s}`)) out.push({ metodo: l.llamada!.metodo, ruta: l.llamada!.ruta! });
  }
  return out;
}

/** `repo:ruta#Simbolo` del símbolo que contiene la línea de una evidencia (el más interno con rango). */
function claveDeEvidencia(ix: IndiceCodigo, evidencia: string): string | null {
  const m = /^(.*)#L(\d+)$/.exec(evidencia);
  if (!m) return null;
  const linea = Number(m[2]);
  const dentro = (ix.estructura.get(m[1]!)?.simbolos ?? []).filter((s) => s.fin !== undefined && s.linea <= linea && linea <= s.fin);
  return dentro.length ? `${m[1]}#${dentro.reduce((a, b) => (b.linea >= a.linea ? b : a)).nombre}` : null;
}

/**
 * Pantallas desde cuyo árbol de componentes no se llega a ninguna llamada HTTP con ruta (unida a un endpoint o pendiente
 * de otro cerebro). Una funcionalidad con todas sus pantallas así es sospechosa: o no habla con el back, o lo hace de
 * una forma que el parser no entiende.
 */
export function pantallasSinLlamadas(ctx: Contexto): string[] {
  const ix = indice(ctx);
  const llaman = new Set<string>();
  for (const xs of ix.llamanEndpoint.values()) for (const x of xs) llaman.add(x.clave);
  for (const l of ix.llamadasPendientes) {
    const k = l.llamada?.ruta ? claveDeEvidencia(ix, l.evidencia) : null;
    if (k) llaman.add(k);
  }
  const alcanza = (inicio: string): boolean => {
    const vistos = new Set<string>([inicio]);
    const cola = [inicio];
    // Sin tope: con 3.000 símbolos un árbol grande se declaraba «pantalla sin llamadas» sin serlo (dec. 264).
    while (cola.length) {
      const k = cola.pop()!;
      if (llaman.has(k)) return true;
      const { archivo, simbolo } = partes(k);
      const repo = archivo.slice(0, archivo.indexOf(":"));
      for (const i of ix.estructura.get(archivo)?.invoca ?? []) {
        const sig = `${repo}:${i.archivo}#${i.simbolo}`;
        if (i.desde === simbolo && !vistos.has(sig)) {
          vistos.add(sig);
          cola.push(sig);
        }
      }
    }
    return false;
  };
  return ctx.graph.nodes.filter((n) => n.tipo === "pantalla" && !raicesDePantalla(n.atributos as { componentes?: string[] }).some(alcanza)).map((n) => n.id);
}

export function llamadasPorResolver(ctx: Contexto, p: PorResolverParams = {}) {
  const ix = indice(ctx);
  let total = 0;
  for (const [archivo, e] of ix.estructura) if (!ES_TEST.test(archivo)) total += e.sinResolver?.length ?? 0;
  const endpoints = ctx.graph.nodes.filter((n) => n.tipo === "endpoint").map((n) => n.id).sort(cmp);
  const sinMetodo: string[] = [];
  const grupos: Array<{ endpoint: string; llamadas: Array<{ desde: string; linea: number; llamada: string; candidatos: string[] }>; mas?: number }> = [];
  let sinTabla = 0;
  for (const ep of endpoints) {
    const r = ix.recorredor.desdeEndpoint(ep);
    if (!r.pasos.length) {
      sinMetodo.push(ep);
      continue;
    }
    if (r.pasos.some((x) => x.toca.some((t) => t.verbo === "lee_de" || t.verbo === "escribe_en"))) continue;
    sinTabla++;
    const llamadas: Array<{ desde: string; linea: number; llamada: string; candidatos: string[] }> = [];
    const vistos = new Set<string>();
    for (const paso of r.pasos) {
      const archivo = paso.evidencia.replace(/#L\d+$/, "");
      const k = `${archivo}#${paso.simbolo}`;
      if (vistos.has(k)) continue;
      vistos.add(k);
      for (const s of ix.estructura.get(archivo)?.sinResolver ?? []) {
        if (s.desde !== paso.simbolo) continue;
        llamadas.push({ desde: k, linea: s.linea, llamada: s.llamada, candidatos: (s.candidatos ?? []).flatMap((c) => ix.porNombre.get(c) ?? []).sort(cmp) });
      }
    }
    if (llamadas.length) grupos.push({ endpoint: ep, llamadas: llamadas.slice(0, 8), ...(llamadas.length > 8 ? { mas: llamadas.length - 8 } : {}) });
  }
  // ---------- Del lado del que llama: lo que el parser no vio ----------
  const claveDe = (evidencia: string) => claveDeEvidencia(ix, evidencia);
  // Llamadas HTTP que el parser vio pero sin poder determinar la ruta: no se unen a ningún endpoint.
  const sinRuta = ix.llamadasPendientes.filter((l) => l.llamada && l.llamada.ruta === null && !ES_TEST.test(l.evidencia.replace(/#L.*$/, "")));
  const httpSinRuta = sinRuta.map((l) => ({ evidencia: l.evidencia, desde: claveDe(l.evidencia), metodo: l.llamada!.metodo, base: l.llamada!.base }));
  const pantallas = ctx.graph.nodes.filter((n) => n.tipo === "pantalla");
  const mudas = pantallasSinLlamadas(ctx);
  const mudasSet = new Set(mudas);
  const porFeat = new Map<string, { total: number; mudas: string[] }>();
  for (const e of ctx.graph.edges) {
    if (e.verbo !== "implementa" || ctx.nodo.get(e.desde)?.tipo !== "pantalla" || ctx.nodo.get(e.hasta)?.tipo !== "feat") continue;
    const f = porFeat.get(e.hasta) ?? porFeat.set(e.hasta, { total: 0, mudas: [] }).get(e.hasta)!;
    f.total++;
    if (mudasSet.has(e.desde)) f.mudas.push(e.desde);
  }
  const funcionalidadesSinLlamadas = [...porFeat.entries()]
    .filter(([, v]) => v.total > 0 && v.mudas.length === v.total)
    .map(([id, v]) => ({ funcionalidad: id, codigo: ix.fichas.get(id)?.codigo ?? [], pantallas: v.mudas.sort(cmp) }))
    .sort((a, b) => cmp(a.funcionalidad, b.funcionalidad));

  const limite = p.limite ?? 20;
  // Una misma llamada corta muchos recorridos (un helper de autenticación, un serializador): resolver esas primero.
  const repetidas = new Map<string, { desde: string; linea: number; llamada: string; candidatos: string[]; endpoints: number }>();
  for (const g of grupos) {
    for (const l of g.llamadas) {
      const k = `${l.desde}#L${l.linea}`;
      const r = repetidas.get(k);
      if (r) r.endpoints++;
      else repetidas.set(k, { ...l, endpoints: 1 });
    }
  }
  const masRepetidas = [...repetidas.values()].filter((r) => r.endpoints > 1).sort((a, b) => b.endpoints - a.endpoints || cmp(a.desde, b.desde) || a.linea - b.linea);
  const declaradas = (p.declaradas ?? []).map((d) => {
    const de = partes(d.desde), a = partes(d.hacia);
    const repo = d.hacia.slice(0, d.hacia.indexOf(":"));
    const ok = (ix.estructura.get(de.archivo)?.invoca ?? []).some((i) => i.desde === de.simbolo && i.simbolo === a.simbolo && `${repo}:${i.archivo}` === a.archivo);
    return { ...d, enElIndice: ok };
  });
  return {
    herramienta: "llamadas_por_resolver",
    endpoints: endpoints.length,
    /** Endpoints sin método que los atienda: ahí el hueco es del parser de rutas, no de una llamada. */
    sinMetodo: { total: sinMetodo.length, ejemplos: sinMetodo.slice(0, 5) },
    sinLlegarATabla: sinTabla,
    conLlamadasPorResolver: grupos.length,
    sinResolverEnTotal: total,
    ...(masRepetidas.length ? { masRepetidas } : {}),
    grupos: grupos.slice(0, limite),
    ...(grupos.length > limite ? { gruposOmitidos: grupos.length - limite } : {}),
    ...(pantallas.length
      ? {
          delLadoQueLlama: {
            pantallas: pantallas.length,
            pantallasSinLlamadas: mudas.length,
            /** Funcionalidades con pantallas y ninguna llamada HTTP en ninguna: revisar su código. */
            funcionalidadesSinLlamadas,
            httpSinRuta: { total: httpSinRuta.length, ejemplos: httpSinRuta.slice(0, limite) },
          },
        }
      : httpSinRuta.length
        ? { delLadoQueLlama: { httpSinRuta: { total: httpSinRuta.length, ejemplos: httpSinRuta.slice(0, limite) } } }
        : {}),
    ...(declaradas.length ? { declaradas: { total: declaradas.length, enElIndice: declaradas.filter((d) => d.enElIndice).length, faltan: declaradas.filter((d) => !d.enElIndice).slice(0, 10).map((d) => `${d.desde} → ${d.hacia}`) } } : {}),
  };
}

// ------------------------------------------------------------------ símbolos para el visor

/** Las funciones y constantes que empiezan con `use` y una mayúscula, en JavaScript o TypeScript: hooks (React, Vue). */
const ES_HOOK = /^use[A-Z0-9]/;
const JS_O_TS = /\.(?:[cm]?[jt]sx?|vue|svelte)$/;

/**
 * Los símbolos del índice de código en el formato corto que embebe el visor, para que Impacto muestre también clases,
 * métodos, funciones, hooks, interfaces, tipos y constantes, con quién los llama y quién los usa: la misma información
 * que `quien_llama`. `archivos`: `[archivo, [[nombre, tipo, línea], …]]`; el índice de un símbolo es su posición
 * contando en ese orden. `llaman` y `usan`: `[destino, desde, línea]` (llamadas y referencias a tipos y constantes).
 * `atiende`: `[símbolo, endpoint]`. Un hook es una función o constante `useX` de JavaScript o TypeScript.
 * `null` sin índice de código.
 */
export function simbolosDelVisor(ctx: Contexto): CodigoVisor | null {
  const ix = ctx.codigo;
  if (!ix) return null;
  const pos = new Map<string, number>();
  const archivos: CodigoVisor["archivos"] = [];
  let k = 0;
  for (const [archivo, e] of [...ix.estructura.entries()].sort((a, b) => cmp(a[0], b[0]))) {
    if (!e.simbolos.length) continue;
    const hook = JS_O_TS.test(archivo);
    archivos.push([archivo, e.simbolos.map((s) => {
      pos.set(clave(archivo, s.nombre), k++);
      return [s.nombre, hook && (s.tipo === "funcion" || s.tipo === "constante") && ES_HOOK.test(s.nombre) ? "hook" : s.tipo, s.linea] as [string, string, number];
    })]);
  }
  const aristas = (m: Map<string, Array<{ clave: string; linea: number } & LlamadaParaSubir>>) => {
    const out: CodigoVisor["llaman"] = [];
    for (const [destino, ls] of m) {
      const d = pos.get(destino);
      if (d === undefined) continue;
      for (const l of ls) {
        const o = pos.get(l.clave);
        // Despacho dinámico y ligaduras: el visor sube por un ejecutor genérico como `quien_llama` (dec. 259).
        const extra = { ...(l.despacho ? { despacho: l.despacho } : {}), ...(l.liga?.length ? { liga: l.liga } : {}) };
        if (o !== undefined && o !== d) out.push(Object.keys(extra).length ? [d, o, l.linea, extra] : [d, o, l.linea]);
      }
    }
    return out.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  };
  const atiende: Array<[number, string]> = [];
  for (const [s, eps] of ix.atiende) {
    const i = pos.get(s);
    if (i !== undefined) for (const ep of eps) atiende.push([i, ep]);
  }
  atiende.sort((a, b) => a[0] - b[0] || cmp(a[1], b[1]));
  // Las llamadas que el parser no resolvió, por archivo: el visor las cuenta como huecos de la cadena, igual que
  // `trazabilidad` por MCP (`huecosDelIndice`). Sin ellas, la traza del visor solo mostraba los huecos HTTP.
  const sinResolver: NonNullable<CodigoVisor["sinResolver"]> = [];
  for (const [archivo, e] of [...ix.estructura.entries()].sort((a, b) => cmp(a[0], b[0]))) {
    for (const x of e.sinResolver ?? []) sinResolver.push([archivo, x.linea, x.llamada, x.motivo ?? ""]);
  }
  return { archivos, llaman: aristas(ix.llamadores), usan: aristas(ix.usan), atiende, ...(sinResolver.length ? { sinResolver } : {}) };
}

export interface CodigoVisor {
  archivos: Array<[string, Array<[string, string, number]>]>;
  /** `[destino, desde, línea]`, y un cuarto con `despacho`/`liga` si la llamada pasa por un ejecutor genérico. */
  llaman: Array<[number, number, number] | [number, number, number, LlamadaParaSubir]>;
  usan: Array<[number, number, number] | [number, number, number, LlamadaParaSubir]>;
  atiende: Array<[number, string]>;
  /** `[archivo, línea, llamada, motivo]` de cada llamada sin resolver del índice (motivo vacío si no hay). */
  sinResolver?: Array<[string, number, string, string]>;
}
