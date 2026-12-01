import { cmp, cmpTuple } from "./canonical.js";
import { capaDe, type Capa } from "./capas.js";
import { recorrerConPila } from "./pila.js";
import { MARCA_FIN, MARCA_INICIO } from "./render.js";
import { dentroDe, TEST_REF, type CasoDeUso, type Especificacion, type Graph, type Hallazgo } from "./schema.js";

/**
 * Vista de producto de cada funcionalidad (`feat`), derivada de las rutas de su campo `codigo`:
 * qué expone, qué usa, qué datos toca y con qué otras funcionalidades se relaciona. Sale de la extracción de los
 * parsers (`_build/extraction/*.json`), que conserva cada llamada y cada acceso con su evidencia; el grafo, en cambio,
 * deduplica por (desde, verbo, hasta, endpoint) y se queda con una sola evidencia por par.
 */

export const RUTA_FUNCIONALIDADES = "_build/features.json";

export interface AristaExtraccion {
  desde: string;
  verbo: string;
  hasta: string;
  endpoint: string | null;
  evidencia: string;
  /** Presentes en la extracción de `flowbrain index`; ausentes en índices viejos. */
  origen?: string;
  dato?: string | null;
  /** Columnas leídas o escritas, en los accesos a tablas donde se conocen. */
  columnas?: string[];
  /** Llamada a un externo (SDK, librería o API de terceros), como está escrita. */
  llamada?: string;
  /** El externo es una dependencia de terceros que el catálogo no clasifica: un hueco. */
  sinClasificar?: true;
}

export interface Uso {
  /** Servicio o sistema externo llamado. */
  hasta: string;
  endpoint: string | null;
  /** Primera evidencia (orden alfabético) y cantidad de llamadas. */
  evidencia: string;
  veces: number;
}

export interface Dato {
  tabla: string;
  lee: number;
  escribe: number;
  evidencia: string;
}

export interface Ficha {
  id: string;
  codigo: string[];
  /** Cuerpo Markdown de la página, sin los backlinks generados. */
  cuerpo: string;
  archivos: number;
  /** Servicios (o repos) que la implementan. */
  implementan: string[];
  expone: string[];
  usa: Uso[];
  datos: Dato[];
  /** Funcionalidades dueñas de los endpoints que esta llama, y las que llaman a los que esta expone. */
  usaFuncionalidades: string[];
  usadaPor: string[];
  /** Cómo está construida: recorrido de cada endpoint y elementos de dominio que usa. */
  recorridos: Recorrido[];
  dominio: ElementoDominio[];
  /** Pantallas del front cuyo componente está en `codigo`, con su navegación y su recorrido hasta las llamadas al back. */
  pantallas: PantallaFicha[];
  /** Archivos de test que la prueban, con sus casos. */
  tests: TestDeFicha[];
  /** Requisitos de negocio y de producto declarados en su página, con sus archivos y los casos que los verifican. */
  especificaciones: EspecificacionDeFicha[];
  /** Casos de uso declarados en su página: qué puede hacer alguien con ella, con las especificaciones que lo componen. */
  casos?: CasoDeFicha[];
}

export interface CasoDeFicha {
  id: string;
  nombre: string;
  quien?: string;
  /** ids de sus especificaciones (las que existen en la página). */
  especificaciones: string[];
  /** Lo que una persona marcó como mal: el agente lo corrige y lo borra. */
  problema?: string;
}

export interface EspecificacionDeFicha {
  id: string;
  texto: string;
  tipo: Especificacion["tipo"];
  estado: NonNullable<Especificacion["estado"]>;
  /** Archivos que la cumplen, como se declararon (`repo:ruta` o `repo:ruta#Ln`). */
  archivos: string[];
  /** Casos que la verifican: con `caso` y `linea`, uno; sin `caso`, el archivo entero y cuántos casos tiene. */
  tests: Array<{ archivo: string; caso?: string; linea?: number; casos?: number }>;
  /** Referencias que el índice ya no encuentra (archivo movido, caso renombrado): hay que corregirlas en la página. */
  rotos: string[];
  /** Por qué se prueba a mano y no necesita test (lo decidió una persona). */
  manual?: string;
  /** Lo que el agente encontró al testearla (el código no la cumple, o no se puede testear sin tocarlo). */
  hallazgo?: Hallazgo;
}

export interface PantallaFicha {
  id: string;
  ruta: string;
  /** Componente que la dibuja (`repo:archivo#Simbolo`), el de esta funcionalidad si hay varios. */
  componente: string | null;
  /** Layouts y guardas que la envuelven, de afuera hacia adentro. */
  envuelta: Array<{ componente: string; sale: Array<{ a: string | null; ruta: string; tipo: string; evidencia: string }> }>;
  /** Pantallas que llevan a esta (`desde` es un id de pantalla) o layouts/guardas (`desde` es su componente). */
  llegaDesde: Array<{ desde: string; evidencia: string; tipo?: string }>;
  vaA: Array<{ a: string | null; ruta: string; tipo: string; evidencia: string }>;
  /** Endpoints que llama, en el orden del recorrido. */
  endpoints: string[];
  recorrido: { pasos: Paso[]; truncado?: true };
}

/**
 * Una invocación de `_build/files`. `despacho` y `liga` (ver `Invocacion` en los parsers): una llamada sobre un
 * parámetro tipado con una interfaz con varias implementaciones se resuelve por sitio de llamada, con lo que pasa el
 * llamador; el recorrido no abre todas las candidatas.
 */
export interface InvocacionEstructura {
  desde: string;
  archivo: string;
  simbolo: string;
  linea: number;
  via?: string | undefined;
  despacho?: { por: string; abstracto: string; candidatos: number; llamada: string } | undefined;
  liga?: Array<{ por: string; a?: string[][] | undefined; de?: string | undefined }> | undefined;
  /** La llamada solo ocurre en el camino de error (`si_falla`): no es un paso, es lo que hace el que llama si falla. */
  siFalla?: true | undefined;
  /** La unió una regla del perfil del proyecto (dec. 285): el id de la regla. */
  perfil?: string | undefined;
  /** La declaró un extractor del proyecto. */
  extractor?: true | undefined;
}

/**
 * Lenguajes cuyo camino de error (`si_falla`) lee FlowBrain solo: TS/JS y PHP por su árbol; Python, Ruby, Go y los de
 * `catch` con llaves por texto (`packages/parsers/src/si-falla.ts`). En los demás, lo dice un extractor.
 */
export const LEE_CAMINO_DE_ERROR = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|vue|svelte|astro|php|py|rb|go|java|kt|kts|scala|groovy|cs|swift|dart)$/;

/**
 * Lenguajes cuya envoltura (`envuelve`: middleware, guardas, interceptores, validación) lee FlowBrain solo, por texto
 * (`packages/parsers/src/envuelve.ts`): JS/TS, PHP, Python, Java/Kotlin, C#, Go y Ruby. En los demás, un extractor.
 */
export const LEE_ENVOLTURA = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|php|py|java|kt|kts|cs|go|rb)$/;
/** Métodos de entrada que pasan por middleware HTTP (un cron, un evento o un rpc, no). */
export const METODOS_CON_ENVOLTURA = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "ALL", "ANY"]);

/** Rol de una pieza de código que casi solo se usa cuando algo falla (un adaptador de errores, un log de error). */
export const ROL_MANEJO_ERRORES = "manejo_errores" as const;

/**
 * Las piezas (`repo:archivo#símbolo`) con rol `manejo_errores`: las que se llaman sobre todo desde el camino de error
 * (al menos la mitad de sus llamadas son `si_falla`), y las que solo llaman ellas (el `mapHttpStatus` que usa el
 * adaptador). Genérico: no mira nombres, solo dónde ocurren las llamadas.
 */
export function rolesDeManejoDeErrores(estructura: Map<string, EstructuraArchivo>): Set<string> {
  const llamadas = new Map<string, Array<{ desde: string; siFalla: boolean }>>();
  for (const [k, e] of estructura) {
    const repo = k.slice(0, k.indexOf(":"));
    for (const i of e.invoca) {
      const t = `${repo}:${i.archivo}#${i.simbolo}`, de = `${k}#${i.desde}`;
      if (t !== de) (llamadas.get(t) ?? llamadas.set(t, []).get(t)!).push({ desde: de, siFalla: !!i.siFalla });
    }
  }
  const rol = new Set<string>();
  for (const [t, ls] of llamadas) {
    const sf = ls.filter((l) => l.siFalla).length;
    if (sf && sf * 2 >= ls.length) rol.add(t);
  }
  if (!rol.size) return rol;
  // Hasta que no cambie nada (cada vuelta suma al menos una pieza, así que termina; sin tope de vueltas, dec. 264).
  for (let mas = true; mas; ) {
    mas = false;
    for (const [t, ls] of llamadas) {
      if (rol.has(t) || !ls.every((l) => l.siFalla || rol.has(l.desde))) continue;
      rol.add(t);
      mas = true;
    }
  }
  return rol;
}

/** Lo que guarda `_build/files/*.json` de cada archivo, por `repo:ruta`. */
export interface EstructuraArchivo {
  simbolos: Array<{ nombre: string; tipo: string; linea: number; fin?: number | undefined }>;
  importa: string[];
  invoca: InvocacionEstructura[];
  /** Tipos, interfaces, enums, clases y constantes del repo que nombra cada símbolo (de `_build/files`). */
  referencias?: Array<{ desde: string; archivo: string; simbolo: string; linea: number }> | undefined;
  /** Llamadas que el parser no pudo atribuir (tipo `any`, interfaz sin implementación conocida). */
  sinResolver?: Array<{ desde: string; linea: number; llamada: string; candidatos?: string[] | undefined; motivo?: string | undefined }> | undefined;
  /** Casos de prueba que define, si es un archivo de test. Vacío: es un test, pero no se le pudieron leer los casos. */
  casos?: CasoDeTest[] | undefined;
  /** Lo que el parser no pudo leer del archivo (dec. 278). */
  lectura?: Array<{ linea: number; tipo: "sintaxis" | "import" | "ruta" | "prefijo"; detalle: string }> | undefined;
}

export interface CasoDeTest {
  nombre: string;
  linea: number;
  /** Los `describe`/`context` que lo contienen, de afuera hacia adentro. */
  grupo?: string | undefined;
}

/** Un archivo de test de una funcionalidad. */
export interface TestDeFicha {
  archivo: string;
  casos: CasoDeTest[];
  /**
   * Por qué es de esta funcionalidad: `ubicacion`, está dentro de su `codigo`; `importa`, está en otro lado y de
   * ninguna otra funcionalidad importa más archivos que de esta.
   */
  por: "ubicacion" | "importa";
}

/** Lo que toca un paso: una tabla (`lee_de`/`escribe_en`), un servicio o externo (`llama_a`) o una cola (`publica_en`/`consume_de`). */
export interface Toque {
  verbo: string;
  hasta: string;
  endpoint: string | null;
  /** La tabla existe en el código pero no tiene página en el brain: `hasta` es su nombre físico. */
  sinPagina?: true;
  /** Columnas de la tabla que ese paso lee o escribe, si el índice las conoce. */
  columnas?: string[];
  /** Efecto externo: la primera llamada del paso a ese externo (`transporter.sendMail`) y su línea. */
  llamada?: string;
  linea?: number;
}

/** Accesos a tablas que el índice no pudo resolver porque la tabla no tiene página (`pendientes` de la extracción). */
export function tablasSinPagina(contenidos: string[]): Array<{ verbo: string; tabla: string; evidencia: string }> {
  const out: Array<{ verbo: string; tabla: string; evidencia: string }> = [];
  for (const c of contenidos) {
    try {
      const j = JSON.parse(c) as { pendientes?: Array<{ verbo: string; referencia: string; objetivo?: string; evidencia: string; candidatos?: unknown[] }> };
      for (const p of j.pendientes ?? []) {
        if ((p.verbo === "lee_de" || p.verbo === "escribe_en") && !p.candidatos?.length) out.push({ verbo: p.verbo, tabla: p.objetivo ?? p.referencia, evidencia: p.evidencia });
      }
    } catch {
      /* ignorado */
    }
  }
  return out;
}

export interface Paso {
  simbolo: string;
  evidencia: string;
  capa: Capa;
  /**
   * Posición en el árbol del recorrido (la sangría: 0 = el método de inicio) y quién lo llama (`desde`). Es la forma
   * del árbol, no una medida: un método llamado desde dos lugares se expande donde el recorrido llegó primero. Para
   * medir, `profundidad` (dec. 281).
   */
  nivel: number;
  /**
   * Distancia mínima, en llamadas, desde el inicio de la pregunta (el endpoint o la pantalla es 0, su método 1; desde
   * un método, ese método es 0), por los pasos del recorrido. Igual en todas las apariciones del método y no depende
   * del orden en que están escritas las llamadas (dec. 281). Ausente en índices anteriores a la versión 7.
   */
  profundidad?: number;
  desde: string | null;
  toca: Toque[];
  /** Hueco conocido: p. ej. un repositorio sin acceso a tabla detectado. Ausente si no hay nada que advertir. */
  aviso?: string;
  /**
   * El método ya apareció antes en este recorrido: no se expande de nuevo y `toca` resume lo que tocó esa vez
   * (él y lo que llama). `ciclo` si se llega a sí mismo mientras se recorre (recursión).
   */
  repite?: "antes" | "ciclo";
  /** Se llega en diferido, por un evento o una cola con esta clave; o por HTTP (`HTTP <endpoint>`) al cruzar de servicio. */
  via?: string;
  /**
   * Lo que el método llama solo si algo falla (`si_falla`: dentro de un `catch`, un `.catch(cb)`, un `if err != nil`):
   * no son pasos del recorrido, se informan aparte. `archivo` es el del método llamado (`repo:ruta`), `evidencia` la
   * línea de la llamada.
   */
  siFalla?: FalloDePaso[];
  /** `manejo_errores`: el paso es una pieza que casi solo se usa cuando algo falla (ver `rolesDeManejoDeErrores`). */
  rol?: typeof ROL_MANEJO_ERRORES;
  /**
   * El paso corre solo si algo falla: se llega a él por el camino de error de un paso de arriba (`siFalla`). Se recorre
   * igual, y lo que toca cuenta (un «buscar o crear» que inserta en el catch escribe de verdad), pero marcado (dec. 265).
   */
  soloSiFalla?: true;
  /** Se llega por una llamada que unió una regla del perfil del proyecto (origen `perfil`, dec. 285): el id de la regla. */
  perfil?: string;
}

/** Ver `Paso.siFalla`. */
export interface FalloDePaso {
  simbolo: string;
  archivo: string;
  evidencia: string;
  rol?: typeof ROL_MANEJO_ERRORES;
}

export interface Recorrido {
  endpoint: string;
  /** Pasos en orden de llamada (recorrido en profundidad). Vacío si no se encontró el método que lo atiende. */
  pasos: Paso[];
  /** Presente si el recorrido se cortó por profundidad o cantidad de pasos. */
  truncado?: true;
}

export interface ElementoDominio {
  archivo: string;
  /** Clases, interfaces, tipos y enums del archivo; las funciones solo se cuentan. */
  elementos: string[];
  funciones: number;
  /** Funcionalidad dueña del archivo, si es otra. */
  de: string | null;
  /** Otras funcionalidades que también lo usan. */
  usadoPor: string[];
}

export interface PaginaFeat {
  id: string;
  codigo: string[];
  cuerpo: string;
  especificaciones?: Especificacion[];
  casos?: CasoDeUso[];
}

const llano = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Une cada especificación con el índice: el caso de test por su nombre (o `grupo › nombre`), no por su línea, que se
 * corre con cada cambio. Lo que no se encuentra queda en `rotos`; de un repo sin indexar no se puede saber, y no se marca.
 * Tampoco de un archivo de un tipo que el índice de ese repo no lee (un `.yaml` de configuración en un repo PHP): que no
 * esté no dice que se movió.
 */
export function resolverEspecificaciones(especificaciones: Especificacion[], estructura: Map<string, EstructuraArchivo>): EspecificacionDeFicha[] {
  const extension = (ruta: string) => /\.([^./]+)$/.exec(ruta)?.[1]?.toLowerCase() ?? "";
  // Las extensiones que el índice lee en cada repo.
  const leidas = new Map<string, Set<string>>();
  for (const k of estructura.keys()) {
    const repo = k.slice(0, k.indexOf(":"));
    (leidas.get(repo) ?? leidas.set(repo, new Set()).get(repo)!).add(extension(k));
  }
  const indexados = new Set(leidas.keys());
  return especificaciones.map((e) => {
    const rotos: string[] = [];
    for (const a of e.archivos ?? []) {
      const k = a.replace(/#.*$/, "");
      const repo = k.slice(0, k.indexOf(":"));
      if (leidas.get(repo)?.has(extension(k)) && !estructura.has(k)) rotos.push(a);
    }
    const tests: EspecificacionDeFicha["tests"] = [];
    for (const t of e.tests ?? []) {
      const m = TEST_REF.exec(t);
      if (!m) continue;
      const archivo = `${m[1]}:${m[2]}`;
      const casos = estructura.get(archivo)?.casos;
      if (!casos) {
        if (indexados.has(m[1]!)) rotos.push(t);
        else tests.push({ archivo, ...(m[3] ? { caso: m[3].trim() } : {}) });
        continue;
      }
      if (!m[3]) {
        tests.push({ archivo, casos: casos.length });
        continue;
      }
      const q = llano(m[3]);
      const c = casos.find((x) => llano(x.nombre) === q) ?? casos.find((x) => llano(`${x.grupo ?? ""} › ${x.nombre}`) === q);
      if (c) tests.push({ archivo, caso: c.nombre, linea: c.linea });
      else rotos.push(t);
    }
    return { id: e.id, texto: e.texto, tipo: e.tipo, estado: e.estado ?? "propuesta", archivos: [...(e.archivos ?? [])], tests, rotos, ...(e.manual ? { manual: e.manual } : {}), ...(e.hallazgo ? { hallazgo: e.hallazgo } : {}) };
  });
}

const sinBacklinks = (cuerpo: string) => {
  const i = cuerpo.indexOf(MARCA_INICIO);
  if (i < 0) return cuerpo.trim();
  const f = cuerpo.indexOf(MARCA_FIN, i);
  return (cuerpo.slice(0, i) + (f >= 0 ? cuerpo.slice(f + MARCA_FIN.length) : "")).trim();
};

/** Aristas de todos los JSON de extracción; los que no se pueden leer se ignoran (los reporta `index`). */
export function aristasDeExtracciones(contenidos: string[]): AristaExtraccion[] {
  const out: AristaExtraccion[] = [];
  for (const c of contenidos) {
    try {
      // `accesos` trae cada acceso con su evidencia; `aristas` (índices viejos) solo uno por par.
      const j = JSON.parse(c) as { aristas?: AristaExtraccion[]; accesos?: AristaExtraccion[] };
      for (const a of j.accesos ?? j.aristas ?? []) if (a && typeof a.evidencia === "string") out.push(a);
    } catch {
      /* ignorado */
    }
  }
  return out;
}

const TIPOS_DOMINIO = new Set(["clase", "interfaz", "tipo", "enum"]);
export const ES_TEST = /[._-](test|spec)\.[^./]+$|(^|\/)(__tests__|__mocks__|tests?|e2e|cypress|fixtures)\//;

/**
 * Deja los pasos que importan: métodos de clases y lo que toca datos o servicios. Las funciones sueltas que no tocan
 * nada (formatear, validar, escapar) se omiten y sus hijos cuelgan del paso visible más cercano.
 */
export function podar(pasos: Paso[]): Paso[] {
  // Las funciones en el camino hacia algo que toca datos o servicios también se ven: en el front son los
  // componentes y hooks entre la pantalla y la llamada a la API.
  const camino = new Set<Paso>();
  // Un paso repetido que resume lo que tocó también cuenta: si no, una función suelta se ve o no según qué llamada
  // está escrita primero (la que expandió al método la primera vez), y el recorrido dependería del orden (dec. 281).
  pasos.forEach((p, i) => {
    if (!p.toca.length) return;
    let nivel = p.nivel;
    for (let j = i - 1; j >= 0 && nivel > 0; j--) {
      if (pasos[j]!.nivel < nivel) {
        camino.add(pasos[j]!);
        nivel = pasos[j]!.nivel;
      }
    }
  });
  const visible = (p: Paso) => p.nivel === 0 || p.simbolo.includes(".") || p.toca.length > 0 || !!p.aviso || !!p.siFalla?.length || camino.has(p);
  const out: Paso[] = [];
  const pila: Array<{ nivel: number; visible: Paso | null }> = [];
  for (const p of pasos) {
    while (pila.length && pila[pila.length - 1]!.nivel >= p.nivel) pila.pop();
    const padre = [...pila].reverse().find((x) => x.visible)?.visible ?? null;
    if (visible(p)) {
      const q = { ...p, nivel: padre ? padre.nivel + 1 : 0, desde: padre ? padre.simbolo : null };
      out.push(q);
      pila.push({ nivel: p.nivel, visible: q });
    } else pila.push({ nivel: p.nivel, visible: null });
  }
  return out;
}
/**
 * La profundidad de cada paso (dec. 281): la distancia mínima en llamadas desde el inicio, por las aristas del árbol
 * (cada paso cuelga del de arriba en su sangría), con un recorrido a lo ancho. Un método es el mismo en todas sus
 * apariciones (la primera que se expandió y las `repite`), así que todas llevan el mismo número, y no depende del orden
 * en que están escritas las llamadas. `base`: la profundidad de los pasos de sangría 0.
 */
export function conProfundidad(pasos: Paso[], base = 0): Paso[] {
  const clave = (p: Paso) => `${p.evidencia.slice(0, p.evidencia.indexOf("#") < 0 ? undefined : p.evidencia.indexOf("#"))}#${p.simbolo}`;
  const hijos = new Map<string, string[]>();
  const raices: string[] = [];
  const pila: string[] = [];
  for (const p of pasos) {
    const k = clave(p);
    pila.length = p.nivel;
    const padre = p.nivel > 0 ? pila[p.nivel - 1] : undefined;
    if (padre === undefined) raices.push(k);
    else if (padre !== k) (hijos.get(padre) ?? hijos.set(padre, []).get(padre)!).push(k);
    pila[p.nivel] = k;
  }
  const prof = new Map<string, number>();
  const cola: string[] = [];
  for (const k of raices) if (!prof.has(k)) { prof.set(k, base); cola.push(k); }
  for (let i = 0; i < cola.length; i++) {
    const k = cola[i]!, d = prof.get(k)!;
    for (const h of hijos.get(k) ?? []) if (!prof.has(h)) { prof.set(h, d + 1); cola.push(h); }
  }
  for (const p of pasos) p.profundidad = prof.get(clave(p)) ?? base + p.nivel;
  return pasos;
}
/** Solo la raíz, lo que toca datos o servicios y los pasos en el camino hacia eso (para recorridos de pantallas). */
export function soloCamino(pasos: Paso[]): Paso[] {
  const quedan = new Set<number>();
  pasos.forEach((p, i) => {
    if (p.nivel === 0) quedan.add(i);
    if (!p.toca.length && !p.aviso) return;
    quedan.add(i);
    let nivel = p.nivel;
    for (let j = i - 1; j >= 0 && nivel > 0; j--) if (pasos[j]!.nivel < nivel) { quedan.add(j); nivel = pasos[j]!.nivel; }
  });
  return pasos.filter((_, i) => quedan.has(i));
}
/** Límites del recorrido: pasos visibles (los que quedan después de `podar`) y profundidad. */
export interface LimitesRecorrido {
  pasos: number;
  nivel: number;
  /** Seguir una llamada HTTP a un endpoint conocido hasta el método que lo atiende (front → back, servicio → servicio). */
  cruzarHttp?: boolean;
}
/** Para la ficha del visor: lo que una persona lee. */
export const LIMITES_FICHA: LimitesRecorrido = { pasos: Infinity, nivel: Infinity };
/** Para las pantallas de la ficha: el árbol de componentes es ancho; se recorre hondo y después queda solo el camino a la API. */
export const LIMITES_PANTALLA: LimitesRecorrido = { pasos: Infinity, nivel: Infinity };
/** Para las consultas de un agente: completo; el presupuesto de tokens recorta después. */
export const LIMITES_AGENTE: LimitesRecorrido = { pasos: Infinity, nivel: Infinity, cruzarHttp: true };
const EV = /^([^:]+:[^#]+)(?:#L(\d+))?/;
const elementos = (e: EstructuraArchivo | undefined) => (e?.simbolos ?? []).filter((s) => s.tipo !== "metodo" && s.tipo !== "constante").map((s) => s.nombre);

/** Método o función que atiende la línea de un endpoint: el que la contiene, o el siguiente método si la línea es su decorador. */
export function simboloDeLinea(e: EstructuraArchivo, linea: number): EstructuraArchivo["simbolos"][number] | null {
  const fn = e.simbolos.filter((s) => s.tipo === "metodo" || s.tipo === "funcion");
  const dentro = fn.filter((s) => s.linea <= linea && linea <= (s.fin ?? s.linea));
  if (dentro.length) return dentro.reduce((a, b) => (b.linea > a.linea ? b : a));
  const despues = fn.filter((s) => s.tipo === "metodo" && s.linea > linea && s.linea - linea <= 40);
  return despues.length ? despues.reduce((a, b) => (b.linea < a.linea ? b : a)) : null;
}

const PARECE_REPOSITORIO = /repositor|[/.-]dao[/.]|[.-]sql\.|Repository\.php$/i;
export const AVISO_SIN_TABLA = "could not detect which table it accesses (possibly hand-built SQL or a dynamic table)";

/** Marca los pasos de repositorio que no tocan ninguna tabla, ni ellos ni lo que llaman: el silencio no es "no toca nada". */
function marcarHuecos(pasos: Paso[]): Paso[] {
  return pasos.map((p, i) => {
    if (p.aviso || p.toca.length || p.repite === "ciclo" || !PARECE_REPOSITORIO.test(p.evidencia)) return p;
    for (let j = i + 1; j < pasos.length && pasos[j]!.nivel > p.nivel; j++) if (pasos[j]!.toca.length) return p;
    return { ...p, aviso: AVISO_SIN_TABLA };
  });
}

/** Lo que un método puede tocar: tablas, servicios y colas. */
const VERBOS_TOQUE = new Set(["lee_de", "escribe_en", "llama_a", "publica_en", "consume_de"]);
const mismoToque = (a: Toque, b: Toque) => a.verbo === b.verbo && a.hasta === b.hasta && a.endpoint === b.endpoint;
const ordenToque = (a: Toque, b: Toque) => cmpTuple([a.verbo, a.hasta, a.endpoint ?? ""], [b.verbo, b.hasta, b.endpoint ?? ""]);

/** Aviso de un paso de despacho dinámico sin resolver (un ejecutor genérico recorrido sin saber quién lo llama). */
export const AVISO_DESPACHO = "unresolved dynamic dispatch";

/** Un despacho dinámico que el índice no pudo resolver: dónde está la llamada y por qué. */
export interface DespachoSinResolver {
  /** `repo:ruta` del archivo donde está la llamada (el ejecutor, o quien lo llama sin ligarlo). */
  archivo: string;
  desde: string;
  linea: number;
  /** `variable`: el receptor es una variable que no se sabe resolver. `sin_liga`: se llama a un ejecutor genérico sin
   * que se sepa qué se le pasa en el parámetro por el que despacha (`llamada` es el ejecutor). */
  motivo: "variable" | "sin_liga";
  llamada: string;
  candidatos: number;
}

/**
 * Los despachos dinámicos sin resolver de un índice: llamadas sobre una variable tipada con una interfaz con varias
 * implementaciones, y llamadas a un ejecutor genérico que no dicen qué le pasan. En los dos casos el recorrido deja un
 * aviso en vez de abrir todas las candidatas; se completan con un extractor (`despacho`/`liga`) o en `calls.yaml`.
 */
export function despachosSinResolver(estructura: Map<string, EstructuraArchivo>): DespachoSinResolver[] {
  const out: DespachoSinResolver[] = [];
  // Ejecutores: `repo:ruta#símbolo` → parámetros por los que despacha, con la llamada y cuántas candidatas tiene.
  const ejecutores = new Map<string, Map<string, { llamada: string; candidatos: number }>>();
  for (const [k, e] of estructura) {
    const vistos = new Set<string>();
    for (const i of e.invoca) {
      if (!i.despacho || vistos.has(`${i.desde}\u0000${i.linea}\u0000${i.despacho.por}`)) continue;
      vistos.add(`${i.desde}\u0000${i.linea}\u0000${i.despacho.por}`);
      if (i.despacho.por === "?") out.push({ archivo: k, desde: i.desde, linea: i.linea, motivo: "variable", llamada: i.despacho.llamada, candidatos: i.despacho.candidatos });
      else {
        const x = ejecutores.get(`${k}#${i.desde}`) ?? ejecutores.set(`${k}#${i.desde}`, new Map()).get(`${k}#${i.desde}`)!;
        x.set(i.despacho.por, { llamada: i.despacho.llamada, candidatos: i.despacho.candidatos });
      }
    }
  }
  // Un ejecutor que pasa su parámetro a otro (`liga.de`) también despacha por él.
  for (const [k, e] of estructura) {
    const repo = k.slice(0, k.indexOf(":"));
    for (const i of e.invoca) {
      const destino = ejecutores.get(`${repo}:${i.archivo}#${i.simbolo}`);
      if (!destino) continue;
      for (const l of i.liga ?? []) {
        if (l.de === undefined || !destino.has(l.por)) continue;
        const x = ejecutores.get(`${k}#${i.desde}`) ?? ejecutores.set(`${k}#${i.desde}`, new Map()).get(`${k}#${i.desde}`)!;
        if (!x.has(l.de)) x.set(l.de, destino.get(l.por)!);
      }
    }
  }
  for (const [k, e] of estructura) {
    const repo = k.slice(0, k.indexOf(":"));
    // Un test no define flujos: lo que llama a un ejecutor (o lee su mock) no deja un despacho por resolver.
    if (ES_TEST.test(k.slice(repo.length + 1))) continue;
    for (const i of e.invoca) {
      const destino = ejecutores.get(`${repo}:${i.archivo}#${i.simbolo}`);
      if (!destino || i.despacho) continue;
      for (const [por, d] of destino) {
        const l = i.liga?.find((x) => x.por === por);
        // Lo que le pasan es un parámetro del llamador: lo resuelve quien lo llama a él (se cuenta allá).
        if (l?.a?.length || (l?.de !== undefined && ejecutores.get(`${k}#${i.desde}`)?.has(l.de))) continue;
        out.push({ archivo: k, desde: i.desde, linea: i.linea, motivo: "sin_liga", llamada: `${i.simbolo} → ${d.llamada}`, candidatos: d.candidatos });
      }
    }
  }
  return out.sort((a, b) => cmp(a.archivo, b.archivo) || a.linea - b.linea || cmp(a.llamada, b.llamada));
}

/** Lo que se pasó en cada parámetro por el que despacha un ejecutor genérico: cadenas de clases (`archivo#Clase`). */
type Ligas = Map<string, string[][]>;
const firmaLigas = (l: Ligas) => [...l].sort((a, b) => cmp(a[0], b[0])).map(([k, v]) => `${k}=${v.map((c) => c[0]).join("+")}`).join(";");
/** Las ligaduras con las que se entra a la llamada `i`: las clases que pasa, o lo que le pasaron al llamador en ese parámetro. */
function hijasLigas(i: InvocacionEstructura, ligas: Ligas | undefined): Ligas | undefined {
  if (!i.liga?.length) return undefined;
  const out: Ligas = new Map();
  for (const l of i.liga) {
    if (l.a?.length) out.set(l.por, l.a);
    else if (l.de !== undefined) {
      const v = ligas?.get(l.de);
      if (v) out.set(l.por, v);
    }
  }
  return out.size ? out : undefined;
}

/**
 * Toques que no están en la extracción y valen para un recorrido, por archivo (`repo:ruta`) y línea: las llamadas que
 * atiende otro cerebro (dec. 319). Entran antes de podar, como los de la extracción: una función suelta que solo llama
 * a otro cerebro toca algo, y se ve.
 */
export type ToquesExtra = Map<string, Array<{ linea: number; toque: Toque }>>;

export interface Recorredor {
  /** Método o función que atiende un endpoint (por la evidencia del endpoint). */
  atiende(endpoint: string): { archivo: string; simbolo: string } | null;
  desdeEndpoint(endpoint: string, extra?: ToquesExtra): Recorrido;
  /** `base`: la profundidad del método de inicio (0 si se pregunta por él; 1 si se llegó desde un endpoint o pantalla). */
  desdeSimbolo(archivo: string, simbolo: string, base?: number, extra?: ToquesExtra): { pasos: Paso[]; truncado: boolean };
}

/** Recorridos sobre las invocaciones de `_build/files`, con los accesos y llamadas de la extracción atribuidos a cada método. */
export function crearRecorredor(
  graph: Graph,
  estructura: Map<string, EstructuraArchivo>,
  aristas: AristaExtraccion[],
  sinPagina: Array<{ verbo: string; tabla: string; evidencia: string }> = [],
  limites: LimitesRecorrido = LIMITES_FICHA,
): Recorredor {
  const nodo = new Map(graph.nodes.map((n) => [n.id, n]));
  const roles = rolesDeManejoDeErrores(estructura);
  const toques = new Map<string, Array<{ linea: number; toque: Toque }>>();
  for (const a of aristas) {
    if (!VERBOS_TOQUE.has(a.verbo)) continue;
    const m = EV.exec(a.evidencia);
    if (!m?.[2]) continue;
    toques.set(m[1]!, [...(toques.get(m[1]!) ?? []), { linea: Number(m[2]), toque: { verbo: a.verbo, hasta: a.hasta, endpoint: a.endpoint, ...(a.columnas?.length ? { columnas: a.columnas } : {}), ...(a.llamada ? { llamada: a.llamada, linea: Number(m[2]) } : {}) } }]);
  }
  for (const p of sinPagina) {
    const m = EV.exec(p.evidencia);
    if (!m?.[2]) continue;
    toques.set(m[1]!, [...(toques.get(m[1]!) ?? []), { linea: Number(m[2]), toque: { verbo: p.verbo, hasta: p.tabla, endpoint: null, sinPagina: true } }]);
  }
  const atiende = (ep: string) => {
    const ev = nodo.get(ep)?.atributos["evidencia"];
    const m = typeof ev === "string" ? EV.exec(ev) : null;
    const e = m?.[2] ? estructura.get(m[1]!) : undefined;
    const h = e ? simboloDeLinea(e, Number(m![2])) : null;
    return h ? { archivo: m![1]!, simbolo: h.nombre } : null;
  };
  const desdeSimbolo = (inicio: string, simboloInicio: string, base = 0, extra?: ToquesExtra) => {
    const pasos: Paso[] = [];
    let truncado = false;
    // Lo que tocó cada método visitado, sumando lo que llama; `null` mientras se está recorriendo (recursión).
    const resumen = new Map<string, Toque[] | null>();
    let visibles = 0;
    // Generador con pila explícita (H11, dec. 300): cada `yield` es la visita a un hijo; una cadena de miles de métodos
    // no desborda la pila.
    type Visita = [archivo: string, simbolo: string, nivel: number, desde: string | null, via?: string | undefined, ligas?: Ligas | undefined, enFalla?: boolean, porPerfil?: string | undefined];
    const visitar = function* (archivo: string, simbolo: string, nivel: number, desde: string | null, via?: string, ligas?: Ligas, enFalla = false, porPerfil?: string): Generator<Visita, void, void> {
      // Un ejecutor genérico es otro según lo que le pasan: su resumen va por ligadura.
      const k = `${archivo}#${simbolo}${ligas?.size ? `|${firmaLigas(ligas)}` : ""}`;
      // Solo cuentan los pasos que se ven; las funciones sueltas que no tocan nada se podan después.
      if (visibles >= limites.pasos || pasos.length >= limites.pasos * 5 || nivel > limites.nivel) {
        truncado = true;
        return;
      }
      const est = estructura.get(archivo);
      const s = est?.simbolos.find((x) => x.nombre === simbolo);
      const desdeL = s?.linea ?? 1, hastaL = s?.fin ?? desdeL;
      const base = { simbolo, evidencia: `${archivo}#L${desdeL}`, capa: capaDe(archivo, simbolo), nivel, desde, ...(via ? { via } : {}), ...(roles.has(`${archivo}#${simbolo}`) ? { rol: ROL_MANEJO_ERRORES } : {}), ...(enFalla ? { soloSiFalla: true as const } : {}), ...(porPerfil ? { perfil: porPerfil } : {}) };
      if (resumen.has(k)) {
        const r = resumen.get(k);
        pasos.push({ ...base, toca: r ? [...r] : [], repite: r ? "antes" : "ciclo" });
        if (simbolo.includes(".") || r?.length) visibles++;
        return;
      }
      resumen.set(k, null);
      const toca: Toque[] = [];
      const deExtra = extra?.get(archivo);
      for (const t of deExtra ? [...(toques.get(archivo) ?? []), ...deExtra] : (toques.get(archivo) ?? [])) {
        if (t.linea < desdeL || t.linea > hastaL) continue;
        const ya = toca.find((x) => mismoToque(x, t.toque));
        // Dos accesos a la misma tabla en el mismo método: un toque, con las columnas de los dos.
        if (!ya) toca.push({ ...t.toque });
        else if (t.toque.columnas?.length) ya.columnas = [...new Set([...(ya.columnas ?? []), ...t.toque.columnas])].sort();
      }
      toca.sort(ordenToque);
      const desdeI = pasos.length;
      pasos.push({ ...base, toca });
      if (nivel === 0 || simbolo.includes(".") || toca.length) visibles++;
      const repo = archivo.slice(0, archivo.indexOf(":"));
      const hijos = new Set<string>();
      const sinLigar = new Map<string, InvocacionEstructura[]>();
      // El camino de error se anota en el paso (una vez por método llamado, la primera línea) y se recorre después del
      // flujo, con sus pasos marcados `soloSiFalla`: lo que toca también cuenta (dec. 265). Antes se excluía, y un
      // «buscar o crear» que inserta en el catch dejaba la escritura afuera del flujo y de `impacto`.
      const fallos = new Map<string, FalloDePaso>();
      const deFalla: InvocacionEstructura[] = [];
      const delFlujo = new Set<string>();
      for (const i of est?.invoca ?? []) {
        if (i.desde !== simbolo) continue;
        const destino = `${repo}:${i.archivo}#${i.despacho && i.siFalla ? i.despacho.abstracto : i.simbolo}`;
        if (i.siFalla) {
          if (!fallos.has(destino)) {
            fallos.set(destino, { simbolo: i.despacho ? i.despacho.abstracto : i.simbolo, archivo: `${repo}:${i.archivo}`, evidencia: `${archivo}#L${i.linea}`, ...(roles.has(destino) ? { rol: ROL_MANEJO_ERRORES } : {}) });
            deFalla.push(i);
          }
          continue;
        }
        delFlujo.add(destino);
        if (i.despacho) {
          // Despacho dinámico: solo la candidata que le pasó quien llama; si no se sabe, un paso con aviso.
          const a = i.despacho.por === "?" ? undefined : ligas?.get(i.despacho.por);
          if (!a) {
            const g = `${i.linea}\u0000${i.despacho.por}\u0000${i.despacho.abstracto}`;
            sinLigar.set(g, [...(sinLigar.get(g) ?? []), i]);
            continue;
          }
          const clase = `${i.archivo}#${i.simbolo.slice(0, i.simbolo.lastIndexOf("."))}`;
          const todas = (est?.invoca ?? []).filter((x) => x.desde === simbolo && x.linea === i.linea && x.despacho?.por === i.despacho!.por);
          // La candidata de cada clase pasada es la primera de su cadena (ella o una base) que implementa el miembro.
          const elegida = a.some((cad) => cad.find((c) => todas.some((x) => `${x.archivo}#${x.simbolo.slice(0, x.simbolo.lastIndexOf("."))}` === c)) === clase);
          if (!elegida) continue;
        }
        const hl = hijasLigas(i, ligas);
        const h = `${i.archivo}#${i.simbolo}\u0000${i.via ?? ""}\u0000${hl ? firmaLigas(hl) : ""}`;
        if (hijos.has(h)) continue;
        hijos.add(h);
        yield [`${repo}:${i.archivo}`, i.simbolo, nivel + 1, simbolo, i.via, hl, enFalla, i.perfil];
      }
      // Lo que también se llama en el flujo ya es un paso: no se repite como camino de error.
      const soloSiFalla = [...fallos].filter(([k]) => !delFlujo.has(k)).map(([, f]) => f);
      for (const i of deFalla) {
        const destino = `${repo}:${i.archivo}#${i.despacho ? i.despacho.abstracto : i.simbolo}`;
        if (delFlujo.has(destino)) continue;
        // Un despacho dinámico en el camino de error queda anotado en `siFalla`, sin elegir una implementación.
        if (i.despacho) continue;
        const hl = hijasLigas(i, ligas);
        const h = `${i.archivo}#${i.simbolo}\u0000${i.via ?? ""}\u0000${hl ? firmaLigas(hl) : ""}`;
        if (hijos.has(h)) continue;
        hijos.add(h);
        yield [`${repo}:${i.archivo}`, i.simbolo, nivel + 1, simbolo, i.via, hl, true, i.perfil];
      }
      if (soloSiFalla.length) pasos[desdeI]!.siFalla = soloSiFalla.sort((a, b) => cmp(a.evidencia, b.evidencia) || cmp(a.simbolo, b.simbolo));
      for (const grupo of sinLigar.values()) {
        const d = grupo[0]!.despacho!;
        const nombres = [...new Set(grupo.map((x) => x.simbolo))].sort(cmp);
        const lista = nombres.slice(0, 6).join(", ") + (nombres.length > 6 ? ", …" : "");
        pasos.push({
          simbolo: d.abstracto,
          evidencia: `${archivo}#L${grupo[0]!.linea}`,
          capa: base.capa,
          nivel: nivel + 1,
          desde: simbolo,
          toca: [],
          aviso: `${AVISO_DESPACHO}: \`${d.llamada}\` can go to ${d.candidatos} implementations (${lista}); which one depends on the caller`,
        });
      }
      if (limites.cruzarHttp) {
        for (const t of toca) {
          const h = t.verbo === "llama_a" && t.endpoint ? atiende(t.endpoint) : null;
          if (h) yield [h.archivo, h.simbolo, nivel + 1, simbolo, `HTTP ${t.endpoint}`, undefined, enFalla];
        }
      }
      const total: Toque[] = [];
      for (const p of pasos.slice(desdeI)) for (const t of p.toca) if (!total.some((x) => mismoToque(x, t))) total.push(t);
      resumen.set(k, total.sort(ordenToque));
    };
    recorrerConPila(visitar, inicio, simboloInicio, 0, null);
    return { pasos: conProfundidad(marcarHuecos(podar(pasos)), base), truncado };
  };
  return {
    atiende,
    desdeSimbolo,
    desdeEndpoint: (ep, extra) => {
      const h = atiende(ep);
      if (!h) return { endpoint: ep, pasos: [] };
      const r = desdeSimbolo(h.archivo, h.simbolo, 1, extra);
      return r.truncado ? { endpoint: ep, pasos: r.pasos, truncado: true } : { endpoint: ep, pasos: r.pasos };
    },
  };
}

export function fichasDeFuncionalidades(
  graph: Graph,
  feats: PaginaFeat[],
  aristas: AristaExtraccion[],
  estructura: Map<string, EstructuraArchivo> = new Map(),
  sinPagina: Array<{ verbo: string; tabla: string; evidencia: string }> = [],
): Ficha[] {
  const nodo = new Map(graph.nodes.map((n) => [n.id, n]));
  const enCodigo = (ev: string | null | undefined, codigo: string[]) => !!ev && codigo.some((c) => dentroDe(ev, c));
  const dueñas = (ev: string | null | undefined, salvo: string) => (ev ? feats.filter((f) => f.id !== salvo && enCodigo(ev, f.codigo)).map((f) => f.id) : []);
  const evidenciaEndpoint = (id: string) => {
    const ev = nodo.get(id)?.atributos["evidencia"];
    return typeof ev === "string" ? ev : null;
  };

  const rec = crearRecorredor(graph, estructura, aristas, sinPagina);
  const recPantalla = crearRecorredor(graph, estructura, aristas, sinPagina, LIMITES_PANTALLA);
  const entrantes = new Map<string, Array<{ desde: string; evidencia: string }>>();
  for (const e of graph.edges) if (e.verbo === "navega_a") entrantes.set(e.hasta, [...(entrantes.get(e.hasta) ?? []), { desde: e.desde, evidencia: e.evidencia ?? "" }]);
  const pantallasDe = (codigo: string[]): PantallaFicha[] =>
    graph.nodes
      .filter((n) => n.tipo === "pantalla")
      .flatMap((n): PantallaFicha[] => {
        const a = n.atributos as { ruta: string; componentes: string[]; envuelta: PantallaFicha["envuelta"]; sale: PantallaFicha["vaA"]; desdeEnvolturas?: Array<{ componente: string; tipo: string; evidencia: string }> };
        const propio = a.componentes.find((c) => enCodigo(c.slice(0, c.lastIndexOf("#")), codigo));
        if (!propio) return [];
        // Lo que la envuelve (layouts y guardas) primero: sus llamadas también son de la pantalla.
        const crudos = [...a.envuelta.map((e) => e.componente).filter((c) => c !== propio), propio]
          .map((c) => ({ c, r: recPantalla.desdeSimbolo(c.slice(0, c.lastIndexOf("#")), c.slice(c.lastIndexOf("#") + 1)) }))
          .filter((x) => x.c === propio || x.r.pasos.some((p) => p.toca.length))
          .map((x) => x.r);
        // La pantalla es 0 y lo que dibuja, 1; después de quedarse con el camino a la API, la profundidad se vuelve a medir.
        const r = { pasos: conProfundidad(soloCamino(crudos.flatMap((c) => c.pasos)), 1), truncado: crudos.some((c) => c.truncado) };
        const endpoints = [...new Set(r.pasos.flatMap((p) => p.toca.flatMap((t) => (t.verbo === "llama_a" && t.endpoint ? [t.endpoint] : []))))];
        return [
          {
            id: n.id,
            ruta: a.ruta,
            componente: propio,
            envuelta: a.envuelta,
            llegaDesde: [...(entrantes.get(n.id) ?? []), ...(a.desdeEnvolturas ?? []).map((d) => ({ desde: d.componente, evidencia: d.evidencia, tipo: d.tipo }))],
            vaA: a.sale,
            endpoints,
            recorrido: { pasos: r.pasos, ...(r.truncado ? { truncado: true as const } : {}) },
          },
        ];
      })
      .sort((x, y) => cmp(x.ruta, y.ruta));
  const recorrido = rec.desdeEndpoint;
  const dominiosDe = new Map<string, Set<string>>();

  // Tests de cada funcionalidad. Un test que vive en el código de una funcionalidad es de esa. Uno que vive afuera
  // (una carpeta `tests/` aparte) es de la funcionalidad de la que más archivos importa; si empatan, de todas ellas.
  const testsDe = new Map<string, TestDeFicha[]>();
  for (const [k, e] of estructura) {
    // Es un test si el índice le leyó casos (`casos` viene, aunque vacío, en todo archivo de test).
    if (!e.casos) continue;
    const agregar = (id: string, por: TestDeFicha["por"]) => (testsDe.get(id) ?? testsDe.set(id, []).get(id)!).push({ archivo: k, casos: e.casos!, por });
    const dueñasDelTest = feats.filter((f) => enCodigo(k, f.codigo));
    if (dueñasDelTest.length) {
      for (const f of dueñasDelTest) agregar(f.id, "ubicacion");
      continue;
    }
    const repo = k.slice(0, k.indexOf(":"));
    const cuenta = new Map<string, number>();
    for (const i of e.importa) {
      if (ES_TEST.test(i)) continue;
      for (const f of feats) if (enCodigo(`${repo}:${i}`, f.codigo)) cuenta.set(f.id, (cuenta.get(f.id) ?? 0) + 1);
    }
    const max = Math.max(0, ...cuenta.values());
    for (const [id, n] of cuenta) if (n === max) agregar(id, "importa");
  }

  const tipoDe = new Map(graph.nodes.map((n) => [n.id, n.tipo]));
  const fichas = feats.map((f): Ficha => {
    const usa = new Map<string, Uso>();
    const datos = new Map<string, Dato>();
    const usaFeats = new Set<string>();
    for (const a of aristas) {
      if (!enCodigo(a.evidencia, f.codigo)) continue;
      if (a.verbo === "llama_a") {
        const k = `${a.hasta}\u0000${a.endpoint ?? ""}`;
        const u = usa.get(k);
        if (!u) usa.set(k, { hasta: a.hasta, endpoint: a.endpoint, evidencia: a.evidencia, veces: 1 });
        else {
          u.veces++;
          if (cmp(a.evidencia, u.evidencia) < 0) u.evidencia = a.evidencia;
        }
        if (a.endpoint) for (const d of dueñas(evidenciaEndpoint(a.endpoint), f.id)) usaFeats.add(d);
      } else if (a.verbo === "lee_de" || a.verbo === "escribe_en") {
        const d = datos.get(a.hasta) ?? { tabla: a.hasta, lee: 0, escribe: 0, evidencia: a.evidencia };
        if (a.verbo === "lee_de") d.lee++;
        else d.escribe++;
        if (cmp(a.evidencia, d.evidencia) < 0) d.evidencia = a.evidencia;
        datos.set(a.hasta, d);
      }
    }
    const propios = [...estructura.keys()].filter((k) => enCodigo(k, f.codigo) && !ES_TEST.test(k)).sort(cmp);
    const expone = graph.nodes.filter((n) => n.tipo === "endpoint" && enCodigo(evidenciaEndpoint(n.id), f.codigo)).map((n) => n.id);
    const recorridos = expone.map((ep) => recorrido(ep));
    // Un externo que alcanza lo que expone (un mail que manda una utilidad compartida, fuera de su código) también lo
    // usa: si cambia el proveedor, la funcionalidad se rompe.
    for (const r of recorridos)
      for (const p of r.pasos)
        for (const t of p.toca) {
          if (t.verbo !== "llama_a" || tipoDe.get(t.hasta) !== "ext" || usa.has(`${t.hasta}\u0000`)) continue;
          usa.set(`${t.hasta}\u0000`, { hasta: t.hasta, endpoint: null, evidencia: t.linea ? `${p.evidencia.replace(/#L\d+$/, "")}#L${t.linea}` : p.evidencia, veces: 1 });
        }
    const dominio = new Set<string>();
    const agregarDominio = (k: string) => {
      const e = estructura.get(k);
      if (!e) return;
      if (capaDe(k) === "dominio") dominio.add(k);
      const repo = k.slice(0, k.indexOf(":"));
      for (const i of e.importa) if (capaDe(`${repo}:${i}`) === "dominio" && !ES_TEST.test(i)) dominio.add(`${repo}:${i}`);
    };
    propios.forEach(agregarDominio);
    for (const r of recorridos) for (const p of r.pasos) agregarDominio(EV.exec(p.evidencia)![1]!);
    dominiosDe.set(f.id, dominio);
    const tests = (testsDe.get(f.id) ?? []).sort((a, b) => cmp(a.archivo, b.archivo));
    return {
      tests,
      especificaciones: resolverEspecificaciones(f.especificaciones ?? [], estructura),
      casos: (f.casos ?? []).map((c) => ({ id: c.id, nombre: c.nombre, ...(c.quien ? { quien: c.quien } : {}), especificaciones: [...(c.especificaciones ?? [])], ...(c.problema ? { problema: c.problema } : {}) })),
      recorridos,
      dominio: [],
      id: f.id,
      codigo: [...f.codigo].sort(cmp),
      cuerpo: sinBacklinks(f.cuerpo),
      archivos: graph.nodes.filter((n) => n.tipo === "archivo" && enCodigo(n.id, f.codigo)).length,
      implementan: [...new Set(graph.edges.filter((e) => e.verbo === "implementa" && e.hasta === f.id).map((e) => e.desde))].sort(cmp),
      expone,
      usa: [...usa.values()].sort((a, b) => cmpTuple([a.hasta, a.endpoint ?? ""], [b.hasta, b.endpoint ?? ""])),
      datos: [...datos.values()].sort((a, b) => cmp(a.tabla, b.tabla)),
      usaFuncionalidades: [...usaFeats].sort(cmp),
      usadaPor: [],
      pantallas: pantallasDe(f.codigo),
    };
  });
  const porId = new Map(fichas.map((f) => [f.id, f]));
  for (const f of fichas) for (const u of f.usaFuncionalidades) porId.get(u)?.usadaPor.push(f.id);
  for (const f of fichas) f.usadaPor.sort(cmp);
  const dueña = (k: string) => feats.find((f) => enCodigo(k, f.codigo))?.id ?? null;
  for (const f of fichas) {
    f.dominio = [...(dominiosDe.get(f.id) ?? [])].sort(cmp).map((k) => {
      const de = dueña(k);
      return {
        archivo: k,
        elementos: (estructura.get(k)?.simbolos ?? []).filter((s) => TIPOS_DOMINIO.has(s.tipo)).map((s) => s.nombre),
        funciones: (estructura.get(k)?.simbolos ?? []).filter((s) => s.tipo === "funcion").length,
        de: de === f.id ? null : de,
        usadoPor: fichas.filter((g) => g.id !== f.id && dominiosDe.get(g.id)?.has(k)).map((g) => g.id),
      };
    });
  }
  return fichas.sort((a, b) => cmp(a.id, b.id));
}
