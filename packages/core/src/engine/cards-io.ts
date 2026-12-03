import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { stringifyCanonical, stringifyCompact } from "../canonical.js";
import { FEATURES_PATH, type Card, type Step, type CardScreen, type Walk } from "../features.js";
import { withoutLegacyBacklinks } from "../render.js";
import { QueryError } from "./tools.js";

/** A card compiled from a page that still had the old backlinks block (`inicio` / `fin`) carries it in its text: it is dropped on reading. */
const cleanBody = <T extends { body?: unknown }>(f: T): T => (typeof f.body === "string" && f.body.includes("brain:backlinks:inicio") ? { ...f, body: withoutLegacyBacklinks(f.body).trim() } : f);

/**
 * Format of `_build/features.json` (H10 of audit D). Up to format 1 each card stored the whole walk of each
 * endpoint, so a subtree shared by many endpoints was repeated on disk once per endpoint (500 endpoints
 * over a 10×10 subgraph were 154 MB, and anything bigger blew up `JSON.stringify`). From format 2 the file is a shared
 * DAG:
 * - `steps`: table of unique steps (each identical step, by its canonical JSON, once, in order of first appearance);
 * - `walks[].steps` and `screens[].walk.steps`: text with the indices into that table, in order, with consecutive
 *   runs as a range (`"12,0-9,15"`), so a shared subtree costs one range per endpoint and not its steps.
 * Every reader goes through `hydrateCards`/`readCards`, which return the usual shape (`Card.walks: Walk[]`).
 */
export const CARDS_FORMAT = 3;

/** Walk as it sits on disk since format 2: the steps are indices into the `steps` table. */
interface WalkInDisk {
  endpoint?: string;
  steps: string;
  truncated?: true;
}

/** Indices `[3, 0, 1, 2, 7]` → `"3,0-2,7"`. */
function compress(indexes: number[]): string {
  const parts: string[] = [];
  let i = 0;
  while (i < indexes.length) {
    let j = i;
    while (j + 1 < indexes.length && indexes[j + 1] === indexes[j]! + 1) j++;
    parts.push(j > i ? `${indexes[i]}-${indexes[j]}` : `${indexes[i]}`);
    i = j + 1;
  }
  return parts.join(",");
}

/** Inverse of `compress`; validates each index against the length of the table. */
function expand(text: string, table: Step[], where: string): Step[] {
  const out: Step[] = [];
  if (text === "") return out;
  for (const part of text.split(",")) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part);
    const from = m ? Number(m[1]) : NaN;
    const until = m ? (m[2] === undefined ? from : Number(m[2])) : NaN;
    if (!m || until < from || until >= table.length) {
      throw new QueryError("invalid_parameter", `${where} does not have the expected shape (step reference "${part}" is not in the step table): run \`flowbrain compile\``);
    }
    for (let k = from; k <= until; k++) out.push(table[k]!);
  }
  return out;
}

/** Text of `_build/features.json` in the current format: unique steps in a table and walks that reference them. */
export function serializeCards(features: Card[]): string {
  const table: Step[] = [];
  const index = new Map<string, number>();
  // Identity shortcut: hydrated cards (or already shared steps) do not recompute the JSON of each occurrence.
  const byObject = new Map<Step, number>();
  const toIndices = (steps: Step[]) =>
    compress(
      steps.map((p) => {
        let i = byObject.get(p);
        if (i !== undefined) return i;
        const key = stringifyCompact(p);
        i = index.get(key);
        if (i === undefined) {
          i = table.length;
          index.set(key, i);
          table.push(p);
        }
        byObject.set(p, i);
        return i;
      }),
    );
  const inDisk = features.map((f) => ({
    ...f,
    walks: f.walks.map((r): WalkInDisk => ({ ...r, steps: toIndices(r.steps) })),
    screens: f.screens.map((p) => ({ ...p, walk: { ...p.walk, steps: toIndices(p.walk.steps) } })),
  }));
  return stringifyCanonical({ features: inDisk, steps: table, version: CARDS_FORMAT });
}

/**
 * Cards with the usual shape from the already parsed JSON of `_build/features.json`, in any format this
 * FlowBrain understands. In format 2 each shared step is the same object in every walk that uses it (memory
 * is not multiplied either): whoever reads it must not modify it.
 */
export function hydrateCards(j: unknown, where = FEATURES_PATH): Card[] {
  const o = j as { version?: unknown; features?: unknown; steps?: unknown } | null;
  const version = o?.version;
  if (typeof version === "number" && version > CARDS_FORMAT) {
    throw new QueryError(
      "invalid_parameter",
      `${where} was compiled by a newer FlowBrain (features format ${version}; this one reads up to ${CARDS_FORMAT}): update FlowBrain (\`npx @nicocroce/flowbrain@latest\`) or run \`flowbrain compile\` with this one`,
    );
  }
  if (!o || typeof o !== "object" || !Array.isArray(o.features)) {
    throw new QueryError("invalid_parameter", `${where} does not have the expected shape (features: expected an array): run \`flowbrain compile\``);
  }
  // Format 1 (or no version): the walks already come whole.
  if (typeof version !== "number" || version < 2) return (o.features as Card[]).map(cleanBody);
  if (!Array.isArray(o.steps)) {
    throw new QueryError("invalid_parameter", `${where} does not have the expected shape (steps: expected the step table): run \`flowbrain compile\``);
  }
  const table = o.steps as Step[];
  return (o.features as Array<Omit<Card, "walks" | "screens"> & { walks?: WalkInDisk[]; screens?: Array<Omit<CardScreen, "walk"> & { walk: WalkInDisk }> }>).map(
    (f) =>
      ({
        ...cleanBody(f),
        walks: (f.walks ?? []).map((r): Walk => ({ ...r, endpoint: r.endpoint!, steps: expand(r.steps, table, where) })),
        screens: (f.screens ?? []).map((p): CardScreen => ({ ...p, walk: { ...p.walk, steps: expand(p.walk.steps, table, where) } })),
      }) as Card,
  );
}

/** Reads `_build/features.json` of a brain. Without the file (there is no `feat`), no cards. */
export async function readCards(root: string): Promise<Card[]> {
  let text: string;
  try {
    text = await readFile(join(root, FEATURES_PATH), "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch (e) {
    throw new QueryError("invalid_parameter", `${FEATURES_PATH} is not valid JSON (${(e as Error).message}): a compile was interrupted or the file was edited by hand; run \`flowbrain compile\``);
  }
  return hydrateCards(j);
}
