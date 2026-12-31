import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isMap, isSeq, parseDocument, Scalar, YAMLSeq } from "yaml";
import { migrateLegacyYaml, parseLegacyYaml } from "./legacy-yaml.js";
import { normalizeEol } from "./paths.js";
import { eolOf, withEol } from "./platform.js";
import { CODE } from "./schema.js";

/**
 * What is not product code: tests, configuration, scripts, generated files. A person marks it from the viewer's
 * "Unassigned" screen ("Not product") so it stops appearing there and in `unassigned`: it belongs to no feature and need
 * not. It lives in `not-product.yaml`, at the brain root, like `calls.yaml`: it is a manual mark of the brain (not of a
 * page, because a file with no feature has no page) and survives reindexing and recompiling. It is undone by removing the
 * entry.
 *
 * The same mark applies to an endpoint nobody calls on purpose (dec. 232): a webhook, something an unindexed client uses,
 * something left alive deliberately. It is marked from the Contracts drift ("Unused on purpose"), with the endpoint id as
 * `entry` and the reason `unused` (only an endpoint carries that reason, and an endpoint carries only that), and `drift`
 * stops listing it among the endpoints with no calls.
 *
 * The reason `product` says the opposite: FlowBrain took the file for architecture (`architecture.ts`, dec. 386) and a person
 * says it is product, so it is listed again. It wins over a mark on a folder that contains it.
 *
 * ```yaml
 * not_product:
 *   - entry: "repo-x:scripts"        # a file or a folder, as in `code`
 *     reason: script                 # test | config | script | generated | other | product
 *     origin: person
 *   - entry: "svc-x:POST:/webhooks/payment"   # an endpoint (its id)
 *     reason: unused
 *     origin: person
 * ```
 */
export const NOT_PRODUCT_FILE = "not-product.yaml";

export const NOT_PRODUCT_REASONS = ["test", "config", "script", "generated", "other", "product", "unused"] as const;
export type NotProductReason = (typeof NOT_PRODUCT_REASONS)[number];
/** The reason of an endpoint with no calls on purpose: the only one an endpoint carries. */
export const UNUSED = "unused" satisfies NotProductReason;
/** The reason that puts back in the list a file FlowBrain took for architecture. */
export const IS_PRODUCT = "product" satisfies NotProductReason;
/** The id of a graph endpoint: `svc-x:METHOD:/path`. */
export const ENDPOINT_ID = /^svc-[a-z0-9-]+:[A-Z]+:\/\S*$/;
/** Is the mark of an endpoint (and not of a file or folder)? */
export const isEndpointMark = (m: Pick<NotProductMark, "entry">) => ENDPOINT_ID.test(m.entry);

/** Why an entry with its reason is not valid (null if it is valid). */
function invalid(entry: string, reason: string): string | null {
  if (ENDPOINT_ID.test(entry)) return reason === UNUSED ? null : `an endpoint only takes reason ${UNUSED}`;
  if (!CODE.test(entry)) return `invalid entry: ${entry} (format: repo-x:path/inside/the/repo, or an endpoint id svc-x:METHOD:/route)`;
  if (reason === UNUSED) return `reason ${UNUSED} is only for an endpoint`;
  return (NOT_PRODUCT_REASONS as readonly string[]).includes(reason) ? null : `unknown reason: ${reason} (expected ${NOT_PRODUCT_REASONS.join(", ")})`;
}

export interface NotProductMark {
  /** `repo:path` of a file or folder (everything inside), or the id of an endpoint (`svc-x:GET:/path`). */
  entry: string;
  reason: NotProductReason;
  origin?: string;
}

const HEADER = `# Files that are not product code (tests, configuration, scripts, generated), and endpoints nobody calls on purpose
# (reason: unused). FlowBrain's Unassigned screen and the unassigned tool stop listing those files; Contracts and the
# drift tool stop listing those endpoints. Reason product is the opposite: FlowBrain took the file for configuration or
# start-up, and it is product: list it. Remove an entry to list it again. Format: see NOT_PRODUCT_FILE in FlowBrain.
`;

/** Reads `not-product.yaml`. Malformed entries are discarded with the reason. */
export function readNotProduct(text: string | null): { marks: NotProductMark[]; rejected: string[] } {
  const marks: NotProductMark[] = [], rejected: string[] = [];
  if (!text) return { marks: marks, rejected: rejected };
  let doc: unknown;
  try {
    doc = parseLegacyYaml(text);
  } catch (e) {
    return { marks: marks, rejected: [`${NOT_PRODUCT_FILE}: invalid YAML (${(e as Error).message.split("\n")[0]})`] };
  }
  const list = (doc as { not_product?: unknown } | null)?.not_product;
  (Array.isArray(list) ? list : []).forEach((x: Record<string, unknown>, i) => {
    const entry = typeof x?.["entry"] === "string" ? x["entry"].trim() : "";
    const reason = typeof x?.["reason"] === "string" ? x["reason"].trim() : "other";
    const no = invalid(entry, reason);
    if (no) rejected.push(`not_product ${i + 1}: ${no}`);
    else if (!marks.some((m) => m.entry === entry)) marks.push({ entry: entry, reason: reason as NotProductReason, ...(typeof x["origin"] === "string" ? { origin: x["origin"] } : {}) });
  });
  return { marks: marks, rejected: rejected };
}

/** A brain's marks on disk; without a file, none. */
export async function loadNotProduct(root: string): Promise<NotProductMark[]> {
  const text = await readFile(join(root, NOT_PRODUCT_FILE), "utf8").catch(() => null);
  return readNotProduct(text).marks;
}

/**
 * Marks `entry` as not product with its `reason`, or removes the mark (`reason` null). Text to text: it keeps the comments
 * and writes nothing that is already said. Changing the reason of an already marked entry replaces it. An endpoint is
 * marked the same way, with the reason `unused`.
 */
export function markNotProduct(text: string | null, entry: string, reason: string | null): { content: string; change: boolean } {
  if (!CODE.test(entry) && !ENDPOINT_ID.test(entry)) throw new Error(`invalid entry: ${entry} (format: repo-x:path/inside/the/repo, or an endpoint id svc-x:METHOD:/route)`);
  const no = reason === null ? null : invalid(entry, reason);
  if (no) throw new Error(no);
  const eol = eolOf(text ?? "");
  const previous = normalizeEol(text ?? HEADER);
  const doc = parseDocument(previous, { version: "1.2", schema: "core" });
  if (doc.errors.length) throw new Error(`${NOT_PRODUCT_FILE}: invalid YAML (${doc.errors[0]!.message.split("\n")[0]}); fix it before marking`);
  migrateLegacyYaml(doc);
  let seq = doc.get("not_product", true);
  const items = isSeq(seq) ? seq.items : [];
  const i = items.findIndex((x) => isMap(x) && x.get("entry") === entry);
  if (reason === null) {
    if (i < 0) return { content: text ?? previous, change: false };
    (seq as YAMLSeq).items.splice(i, 1);
    return { content: withEol(doc.toString({ lineWidth: 0 }), eol), change: true };
  }
  const m = i >= 0 ? items[i] : undefined;
  if (isMap(m)) {
    if (m.get("reason") === reason) return { content: text ?? previous, change: false };
    m.set("reason", reason);
    return { content: withEol(doc.toString({ lineWidth: 0 }), eol), change: true };
  }
  if (!isSeq(seq)) {
    seq = new YAMLSeq();
    doc.set("not_product", seq);
  }
  const node = doc.createNode({ entry: entry, reason: reason, origin: "person" });
  for (const it of (node as { items: Array<{ value: unknown }> }).items) if (it.value instanceof Scalar && typeof it.value.value === "string" && it.value.value === entry) it.value.type = Scalar.QUOTE_DOUBLE;
  (seq as YAMLSeq).items.push(node);
  return { content: withEol(doc.toString({ lineWidth: 0 }), eol), change: true };
}
