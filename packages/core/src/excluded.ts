import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isMap, isSeq, parseDocument, YAMLSeq } from "yaml";
import { normalizeEol } from "./paths.js";
import { eolOf, withEol } from "./platform.js";

/**
 * What a person left out of the fidelity analysis (dec. 409): an endpoint that really touches no data, a call that is not worth
 * following. It stops being a gap and leaves the measure altogether: it counts neither as followed nor as missing. It is listed apart,
 * with its reason, and can be brought back. It lives in `excluded.yaml`, at the brain root, and survives reindexing.
 *
 * ```yaml
 * excluded:
 *   - file: "repo-x:src/index.ts"
 *     endpoint: "svc-x:GET:/"          # every gap of that endpoint
 *     why: health check
 *   - file: "repo-x:src/jobs.ts"
 *     gap: unresolved                  # only this kind of gap
 *     in: runSafely                    # the method that holds it, and what is called or touched: the line may move
 *     about: job.run
 * ```
 */
export const EXCLUDED_FILE = "excluded.yaml";
export interface Exclusion {
  file: string;
  endpoint?: string;
  gap?: string;
  in?: string;
  about?: string;
  why?: string;
}

const HEADER = `# Left out of the fidelity analysis by a person: neither a gap nor counted as followed. Remove an entry to analyze it again.
`;
const FIELDS = ["file", "endpoint", "gap", "in", "about"] as const;
const same = (a: Exclusion, b: Exclusion) => FIELDS.every((k) => (a[k] ?? "") === (b[k] ?? ""));

/** Malformed entries are left aside: they exclude nothing. */
export function readExcluded(text: string | null): Exclusion[] {
  if (!text) return [];
  let list: unknown;
  try {
    const doc = parseDocument(normalizeEol(text), { version: "1.2", schema: "core" });
    list = doc.errors.length ? null : (doc.toJS() as { excluded?: unknown } | null)?.excluded;
  } catch {
    return [];
  }
  return (Array.isArray(list) ? (list as Array<Record<string, unknown> | null>) : []).flatMap((x) => {
    const of = (k: string) => (typeof x?.[k] === "string" && (x[k] as string).trim() ? { [k]: (x[k] as string).trim() } : {});
    const e = { ...of("file"), ...of("endpoint"), ...of("gap"), ...of("in"), ...of("about"), ...of("why") } as Partial<Exclusion>;
    return e.file && (e.endpoint || e.gap) ? [e as Exclusion] : [];
  });
}
export const loadExcluded = async (root: string): Promise<Exclusion[]> => readExcluded(await readFile(join(root, EXCLUDED_FILE), "utf8").catch(() => null));

/** Leaves these out, or brings them back (`undo`). Text to text: it keeps the comments; one already there takes the new reason. */
export function markExcluded(text: string | null, items: Exclusion[], undo = false): { content: string; change: boolean } {
  const eol = eolOf(text ?? ""), previous = normalizeEol(text ?? HEADER);
  const doc = parseDocument(previous, { version: "1.2", schema: "core" });
  if (doc.errors.length) throw new Error(`${EXCLUDED_FILE}: invalid YAML (${doc.errors[0]!.message.split("\n")[0]}); fix it first`);
  let seq: unknown = doc.get("excluded", true), change = false;
  if (!isSeq(seq)) {
    if (undo) return { content: text ?? previous, change };
    seq = new YAMLSeq();
    doc.set("excluded", seq);
  }
  const list = seq as YAMLSeq;
  for (const it of items) {
    const i = list.items.findIndex((x) => isMap(x) && same(x.toJSON() as Exclusion, it)), at = list.items[i];
    if (undo ? i < 0 : isMap(at) && (at.get("why") ?? undefined) === it.why) continue;
    change = true;
    if (i >= 0) list.items.splice(i, 1);
    if (!undo) list.items.push(doc.createNode(it));
  }
  return change ? { content: withEol(doc.toString({ lineWidth: 0 }), eol), change } : { content: text ?? previous, change };
}
