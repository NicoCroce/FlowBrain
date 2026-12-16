import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { GRAPH_FORMAT, type Graph } from "../schema.js";
import { QueryError } from "./tools.js";

/**
 * Validated read of `_build/graph.json` (dec. 294). It used to be read with `as Graph`: a half-written graph threw a raw
 * `SyntaxError`, and one from another version was used silently even if its shape was not the expected one.
 */
const GraphSchema = z
  .object({
    version: z.number().int().positive(),
    inputs: z.string().optional(),
    nodes: z.array(z.object({ id: z.string().min(1), type: z.string().min(1), attributes: z.record(z.string(), z.unknown()) }).passthrough()),
    edges: z.array(z.object({ from: z.string().min(1), to: z.string().min(1), verb: z.string().min(1) }).passthrough()),
  })
  .passthrough();

/** Validates an already parsed graph: minimal shape and a format this version understands. */
export function validateGraph(j: unknown, where = "_build/graph.json"): Graph {
  const version = (j as { version?: unknown } | null)?.version;
  if (typeof version === "number" && version > GRAPH_FORMAT) {
    throw new QueryError(
      "invalid_parameter",
      `${where} was compiled by a newer FlowBrain (graph format ${version}; this one reads up to ${GRAPH_FORMAT}): update FlowBrain (\`npx @nicocroce/flowbrain@latest\`) or run \`flowbrain compile\` with this one`,
    );
  }
  const r = GraphSchema.safeParse(j);
  if (!r.success) {
    const i = r.error.issues[0]!;
    // An old graph is not a broken one: compiling alone cannot read its index either (DECISIONS 330).
    if (typeof version !== "number" || version < GRAPH_FORMAT) {
      throw new QueryError("invalid_parameter", `${where} was made by an earlier FlowBrain, in a format this one does not read: run \`flowbrain brains apply\` (or \`flowbrain sync\`, without a registry) to index again; your pages are kept`);
    }
    throw new QueryError("invalid_parameter", `${where} does not have the expected shape (${i.path.join(".") || "(root)"}: ${i.message}): run \`flowbrain compile\``);
  }
  return r.data as unknown as Graph;
}

/** Reads and validates `_build/graph.json`, with errors that say what to do. */
export async function readGraph(root: string): Promise<Graph> {
  const path = join(root, "_build/graph.json");
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") throw new QueryError("invalid_parameter", "there is no compiled graph (_build/graph.json): run `flowbrain compile`");
    throw e;
  }
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch (e) {
    throw new QueryError("invalid_parameter", `_build/graph.json is not valid JSON (${(e as Error).message}): a compile was interrupted or the file was edited by hand; run \`flowbrain compile\``);
  }
  return validateGraph(j);
}
