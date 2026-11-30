import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { FORMATO_GRAFO, type Graph } from "../schema.js";
import { ConsultaError } from "./herramientas.js";

/**
 * Lectura validada de `_build/graph.json` (dec. 294). Antes se leía con `as Graph`: un grafo a medio escribir tiraba un
 * `SyntaxError` crudo, y uno de otra versión se usaba en silencio aunque su forma no fuera la esperada.
 */
const GrafoSchema = z
  .object({
    version: z.number().int().positive(),
    entradas: z.string().optional(),
    nodes: z.array(z.object({ id: z.string().min(1), tipo: z.string().min(1), atributos: z.record(z.string(), z.unknown()) }).passthrough()),
    edges: z.array(z.object({ desde: z.string().min(1), hasta: z.string().min(1), verbo: z.string().min(1) }).passthrough()),
  })
  .passthrough();

/** Valida un grafo ya parseado: forma mínima y formato que esta versión entiende. */
export function validarGrafo(j: unknown, donde = "_build/graph.json"): Graph {
  const version = (j as { version?: unknown } | null)?.version;
  if (typeof version === "number" && version > FORMATO_GRAFO) {
    throw new ConsultaError(
      "parametro_invalido",
      `${donde} was compiled by a newer FlowBrain (graph format ${version}; this one reads up to ${FORMATO_GRAFO}): update FlowBrain (\`npx @nicocroce/flowbrain@latest\`) or run \`flowbrain compile\` with this one`,
    );
  }
  const r = GrafoSchema.safeParse(j);
  if (!r.success) {
    const i = r.error.issues[0]!;
    throw new ConsultaError("parametro_invalido", `${donde} does not have the expected shape (${i.path.join(".") || "(root)"}: ${i.message}): run \`flowbrain compile\``);
  }
  return r.data as unknown as Graph;
}

/** Lee y valida `_build/graph.json`, con errores que dicen qué hacer. */
export async function leerGrafo(raiz: string): Promise<Graph> {
  const ruta = join(raiz, "_build/graph.json");
  let texto: string;
  try {
    texto = await readFile(ruta, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") throw new ConsultaError("parametro_invalido", "there is no compiled graph (_build/graph.json): run `flowbrain compile`");
    throw e;
  }
  let j: unknown;
  try {
    j = JSON.parse(texto);
  } catch (e) {
    throw new ConsultaError("parametro_invalido", `_build/graph.json is not valid JSON (${(e as Error).message}): a compile was interrupted or the file was edited by hand; run \`flowbrain compile\``);
  }
  return validarGrafo(j);
}
