import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { stringifyCanonical, stringifyCompact } from "../canonical.js";
import { RUTA_FUNCIONALIDADES, type Ficha, type Paso, type PantallaFicha, type Recorrido } from "../funcionalidades.js";
import { ConsultaError } from "./herramientas.js";

/**
 * Formato de `_build/features.json` (H10 de la auditoría D). Hasta el 1 cada ficha guardaba el recorrido entero de cada
 * endpoint, así que un subárbol compartido por muchos endpoints se repetía en disco una vez por endpoint (500 endpoints
 * sobre un subgrafo de 10×10 eran 154 MB, y más grande `JSON.stringify` reventaba). Desde el 2 el archivo es un DAG
 * compartido:
 * - `pasos`: tabla de pasos únicos (cada paso idéntico, por su JSON canónico, una sola vez, en orden de primera aparición);
 * - `recorridos[].pasos` y `pantallas[].recorrido.pasos`: texto con los índices en esa tabla, en orden, con los tramos
 *   consecutivos como rango (`"12,0-9,15"`), así un subárbol compartido cuesta un rango por endpoint y no sus pasos.
 * Todo lector pasa por `hidratarFichas`/`leerFichas`, que devuelven la forma de siempre (`Ficha.recorridos: Recorrido[]`).
 */
export const FORMATO_FICHAS = 2;

/** Recorrido tal como queda en disco desde el formato 2: los pasos son índices en la tabla `pasos`. */
interface RecorridoEnDisco {
  endpoint?: string;
  pasos: string;
  truncado?: true;
}

/** Índices `[3, 0, 1, 2, 7]` → `"3,0-2,7"`. */
function comprimir(indices: number[]): string {
  const partes: string[] = [];
  let i = 0;
  while (i < indices.length) {
    let j = i;
    while (j + 1 < indices.length && indices[j + 1] === indices[j]! + 1) j++;
    partes.push(j > i ? `${indices[i]}-${indices[j]}` : `${indices[i]}`);
    i = j + 1;
  }
  return partes.join(",");
}

/** Inversa de `comprimir`; valida cada índice contra el largo de la tabla. */
function expandir(texto: string, tabla: Paso[], donde: string): Paso[] {
  const out: Paso[] = [];
  if (texto === "") return out;
  for (const parte of texto.split(",")) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(parte);
    const desde = m ? Number(m[1]) : NaN;
    const hasta = m ? (m[2] === undefined ? desde : Number(m[2])) : NaN;
    if (!m || hasta < desde || hasta >= tabla.length) {
      throw new ConsultaError("parametro_invalido", `${donde} does not have the expected shape (step reference "${parte}" is not in the step table): run \`flowbrain compile\``);
    }
    for (let k = desde; k <= hasta; k++) out.push(tabla[k]!);
  }
  return out;
}

/** Texto de `_build/features.json` en el formato actual: pasos únicos en una tabla y recorridos que los referencian. */
export function serializarFichas(funcionalidades: Ficha[]): string {
  const tabla: Paso[] = [];
  const indice = new Map<string, number>();
  // Atajo por identidad: fichas hidratadas (o pasos ya compartidos) no recalculan el JSON de cada aparición.
  const porObjeto = new Map<Paso, number>();
  const aIndices = (pasos: Paso[]) =>
    comprimir(
      pasos.map((p) => {
        let i = porObjeto.get(p);
        if (i !== undefined) return i;
        const clave = stringifyCompact(p);
        i = indice.get(clave);
        if (i === undefined) {
          i = tabla.length;
          indice.set(clave, i);
          tabla.push(p);
        }
        porObjeto.set(p, i);
        return i;
      }),
    );
  const enDisco = funcionalidades.map((f) => ({
    ...f,
    recorridos: f.recorridos.map((r): RecorridoEnDisco => ({ ...r, pasos: aIndices(r.pasos) })),
    pantallas: f.pantallas.map((p) => ({ ...p, recorrido: { ...p.recorrido, pasos: aIndices(p.recorrido.pasos) } })),
  }));
  return stringifyCanonical({ funcionalidades: enDisco, pasos: tabla, version: FORMATO_FICHAS });
}

/**
 * Fichas con la forma de siempre a partir del JSON ya parseado de `_build/features.json`, de cualquier formato que este
 * FlowBrain entiende. En el formato 2 cada paso compartido es el mismo objeto en todos los recorridos que lo usan (la
 * memoria tampoco se multiplica): quien lo lea no debe modificarlo.
 */
export function hidratarFichas(j: unknown, donde = RUTA_FUNCIONALIDADES): Ficha[] {
  const o = j as { version?: unknown; funcionalidades?: unknown; pasos?: unknown } | null;
  const version = o?.version;
  if (typeof version === "number" && version > FORMATO_FICHAS) {
    throw new ConsultaError(
      "parametro_invalido",
      `${donde} was compiled by a newer FlowBrain (features format ${version}; this one reads up to ${FORMATO_FICHAS}): update FlowBrain (\`npx @nicocroce/flowbrain@latest\`) or run \`flowbrain compile\` with this one`,
    );
  }
  if (!o || typeof o !== "object" || !Array.isArray(o.funcionalidades)) {
    throw new ConsultaError("parametro_invalido", `${donde} does not have the expected shape (funcionalidades: expected an array): run \`flowbrain compile\``);
  }
  // Formato 1 (o sin versión): los recorridos ya vienen enteros.
  if (typeof version !== "number" || version < 2) return o.funcionalidades as Ficha[];
  if (!Array.isArray(o.pasos)) {
    throw new ConsultaError("parametro_invalido", `${donde} does not have the expected shape (pasos: expected the step table): run \`flowbrain compile\``);
  }
  const tabla = o.pasos as Paso[];
  return (o.funcionalidades as Array<Omit<Ficha, "recorridos" | "pantallas"> & { recorridos?: RecorridoEnDisco[]; pantallas?: Array<Omit<PantallaFicha, "recorrido"> & { recorrido: RecorridoEnDisco }> }>).map(
    (f) =>
      ({
        ...f,
        recorridos: (f.recorridos ?? []).map((r): Recorrido => ({ ...r, endpoint: r.endpoint!, pasos: expandir(r.pasos, tabla, donde) })),
        pantallas: (f.pantallas ?? []).map((p): PantallaFicha => ({ ...p, recorrido: { ...p.recorrido, pasos: expandir(p.recorrido.pasos, tabla, donde) } })),
      }) as Ficha,
  );
}

/** Lee `_build/features.json` de un cerebro. Sin el archivo (no hay ninguna `feat`), ninguna ficha. */
export async function leerFichas(raiz: string): Promise<Ficha[]> {
  let texto: string;
  try {
    texto = await readFile(join(raiz, RUTA_FUNCIONALIDADES), "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
  let j: unknown;
  try {
    j = JSON.parse(texto);
  } catch (e) {
    throw new ConsultaError("parametro_invalido", `${RUTA_FUNCIONALIDADES} is not valid JSON (${(e as Error).message}): a compile was interrupted or the file was edited by hand; run \`flowbrain compile\``);
  }
  return hidratarFichas(j);
}
