import { cmp } from "./canonical.js";

/** Categorías de un efecto externo (las mismas que lee el parser). */
export const CATEGORIAS_EXTERNO = ["mail", "almacenamiento", "pagos", "mensajeria", "cache", "ia", "http_externo", "libreria"] as const;

/** Un externo de la extracción (`externos` de `_build/extraction/<repo>.json`), juntado entre repos. */
export interface ExternoExtraido {
  id: string;
  nombre: string;
  categoria: string;
  dependencia: string;
  host?: string;
  env?: string[];
  clasificado: boolean;
  pagina: boolean;
  desde: Array<{ repo: string; svc: string }>;
  usos: Array<{ evidencia: string; llamada: string }>;
}

/**
 * Los externos que detectó el índice en cada repo (SDKs, librerías que ejecutan algo, APIs de terceros), uno por id:
 * el mismo proveedor usado desde dos repos es un solo nodo, con las llamadas y la configuración de los dos.
 */
export function externosDeExtracciones(contenidos: string[]): ExternoExtraido[] {
  const out = new Map<string, ExternoExtraido>();
  for (const c of contenidos) {
    let j: { repo?: string; externos?: Array<Omit<ExternoExtraido, "desde"> & { desde?: string[] }> };
    try {
      j = JSON.parse(c);
    } catch {
      continue;
    }
    for (const e of j.externos ?? []) {
      if (!e || typeof e.id !== "string" || !/^ext-[a-z0-9]+(-[a-z0-9]+)*$/.test(e.id)) continue;
      const x = out.get(e.id) ?? out.set(e.id, { id: e.id, nombre: e.nombre, categoria: e.categoria, dependencia: e.dependencia, ...(e.host ? { host: e.host } : {}), clasificado: e.clasificado !== false, pagina: !!e.pagina, desde: [], usos: [] }).get(e.id)!;
      if (e.clasificado === false) x.clasificado = false;
      if (e.env?.length) x.env = [...new Set([...(x.env ?? []), ...e.env])].sort(cmp);
      for (const svc of e.desde ?? []) if (!x.desde.some((d) => d.svc === svc)) x.desde.push({ repo: j.repo ?? "", svc });
      for (const u of e.usos ?? []) if (!x.usos.some((v) => v.evidencia === u.evidencia && v.llamada === u.llamada)) x.usos.push(u);
    }
  }
  for (const x of out.values()) {
    x.desde.sort((a, b) => cmp(a.svc, b.svc));
    x.usos.sort((a, b) => cmp(a.evidencia, b.evidencia) || cmp(a.llamada, b.llamada));
  }
  return [...out.values()].sort((a, b) => cmp(a.id, b.id));
}

/**
 * Versión de lo que deja `flowbrain index` (`version` en `_build/files/<repo>.json`). Sube cuando el índice aprende a
 * ver algo que un índice anterior no tiene, así `status`, `sync`, el menú y el análisis piden reindexar los cerebros
 * viejos de cualquier proyecto en vez de analizar sobre un índice que no lo ve. Sin `version` es la 1.
 * - 2: efectos externos (SDKs, librerías, APIs de terceros) y la evidencia del handler importado de Express (dec. 251).
 * - 3: camino de error (`siFalla` en las invocaciones: lo que se llama solo dentro de un catch/except/rescue, un
 *   `.catch(cb)` o un `if err != nil` deja de ser un paso del flujo) (dec. 256).
 * - 4: envoltura de los endpoints (`envuelve` en el contrato: middleware, guardas, interceptores, validación, en
 *   orden, con su rol y dónde se registran) (dec. 257).
 * - 5: fase 0 de la auditoría (dec. 262-269): lo que declara un extractor sale con origen `extractor` y se valida
 *   contra la línea citada, los archivos salen de `git ls-files` con tope de tamaño avisado, el host de una URL se
 *   compara entero y una guarda es solo lo que rechaza pedidos.
 * - 6: fase 1 (dec. 270-279): handlers en línea, prefijos de montaje y de Nest, imports de workspace, tipos mínimos de
 *   `Promise`/`Array`, redefiniciones y campos inyectados como despacho, CommonJS, accesos de los ORMs con columnas,
 *   entradas `COLA`/`EVENTO`/`COMANDO`, huecos de lectura por archivo (`lectura`) y guardas confirmadas por el código.
 * - 7: fase 2 (dec. 280-283): cada paso de un recorrido lleva su `profundidad` (distancia mínima desde el inicio, que
 *   no depende del orden de las llamadas) y su `capa` sale del punto de entrada único (`sin_capa` en vez de `otros`);
 *   una función suelta en el camino a algo que se tocó se ve aunque ese algo se haya recorrido antes.
 * - 8: fase 3 (dec. 284-290): base sintáctica de Python, Go, Java, Kotlin, C# y Ruby (símbolos y llamadas resueltas
 *   por imports y tipos; lo no resuelto es un hueco), frameworks reconocidos solos, el perfil del proyecto
 *   (`profiles/<repo>.yaml`, origen `perfil`, capas en `capas`, informe en `_build/profile/<repo>.json`), guardas de
 *   Go por closure, middleware de controlador de Laravel, permisos por defecto de DRF y entradas de consola y
 *   mensajería de PHP.
 * - 9: fase 4 (dec. 291-300): cada JSON del índice lleva `version`; `graph.json` pasa a formato 2 con la huella de
 *   sus entradas; las URLs se guardan sin credenciales ni query string; rutas de FastAPI, gin, Django, net/http y tRPC
 *   compuestas por el parser; y lo que destapó el banco de verdad conocida.
 * - 10: fase 5 (dec. 313-314): un import que sale del repo (alias del tsconfig hacia otra carpeta, `../` que pasa la
 *   raíz) ya no es un hueco de lectura; en Sequelize, el `order` y los `attributes` solo nombran columnas propias
 *   ciertas y `include` lee la tabla del modelo incluido; en TypeORM, una clave con un objeto es una relación.
 */
export const VERSION_INDICE = 10;
/** La versión de un `_build/files/<repo>.json` ya leído. */
export const versionDeIndice = (j: { version?: unknown } | null | undefined) => (typeof j?.version === "number" ? j.version : 1);
