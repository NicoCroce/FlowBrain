import { normalizeEol } from "./paths.js";
import { isMap, isPair, isScalar, isSeq, LineCounter, parseDocument, type Document } from "yaml";

export interface CompilationError {
  file: string;
  line: number | null;
  message: string;
}

export class CompileError extends Error {
  constructor(public readonly errors: CompilationError[]) {
    super(errors.map(formatError).join("\n"));
    this.name = "CompileError";
  }
}

/**
 * Every error is in what FlowBrain generated (`_build/`), not in a page: the index names pages that are not there, as after
 * switching to a branch with fewer of them. Nobody has to fix a file; indexing again does.
 */
export const onlyInIndex = (e: unknown): e is CompileError => e instanceof CompileError && e.errors.length > 0 && e.errors.every((x) => x.file.startsWith("_build/"));

export function formatError(e: CompilationError): string {
  return `${e.file}${e.line !== null ? `:${e.line}` : ""}: ${e.message}`;
}

export interface ParsedPage {
  /** Raw YAML data (unvalidated). */
  data: unknown;
  /** Frontmatter text, without the delimiters. */
  frontmatter: string;
  /** Markdown body after the closing delimiter. */
  body: string;
  /** Returns the line (1-based, in the file) of the YAML node at `path`, or that of the nearest ancestor. */
  lineOf(path: ReadonlyArray<string | number>): number;
}

const OPENING = "---\n";

/**
 * Splits and parses the frontmatter with `yaml` (YAML 1.2 core): dates stay as strings and each node keeps its position
 * to report errors with a line.
 */
export function parsePage(file: string, content: string): ParsedPage {
  const text = normalizeEol(content.replace(/^\uFEFF/, ""));
  if (!text.startsWith(OPENING)) {
    throw new CompileError([{ file: file, line: 1, message: "missing frontmatter (the page must start with ---)" }]);
  }
  const rest = text.slice(OPENING.length);
  const m = /^---[ \t]*$/m.exec(rest);
  if (!m) throw new CompileError([{ file: file, line: 1, message: "frontmatter without closing delimiter ---" }]);
  const frontmatter = rest.slice(0, m.index);
  const after = rest.slice(m.index + m[0].length);
  const body = after.startsWith("\n") ? after.slice(1) : after;

  const lineCounter = new LineCounter();
  const doc = parseDocument(frontmatter, { lineCounter, version: "1.2", schema: "core", uniqueKeys: true });
  const offset = 1; // line 1 of the file is `---`
  if (doc.errors.length > 0) {
    throw new CompileError(
      doc.errors.map((err) => ({
        file: file,
        line: (err.linePos?.[0]?.line ?? 1) + offset,
        message: `invalid YAML: ${err.message.split("\n")[0]}`,
      })),
    );
  }

  migrateLegacyFrontmatter(doc);
  const lineOf = (path: ReadonlyArray<string | number>): number => {
    for (let n = path.length; n >= 0; n--) {
      const pos = position(doc, path.slice(0, n));
      if (pos !== null) return lineCounter.linePos(pos).line + offset;
    }
    return 1 + offset;
  };

  return { data: doc.toJS(), frontmatter, body: body, lineOf: lineOf };
}

/** Offset of the node at `path`. For a map key it returns the position of the key. */
function position(doc: Document, path: ReadonlyArray<string | number>): number | null {
  if (path.length === 0) {
    const r = doc.contents?.range;
    return r ? r[0] : null;
  }
  const parent = path.length === 1 ? doc.contents : doc.getIn(path.slice(0, -1), true);
  const last = path[path.length - 1];
  if (isMap(parent)) {
    for (const item of parent.items) {
      if (isPair(item) && isScalar(item.key) && item.key.value === last && item.key.range) {
        return item.key.range[0];
      }
    }
  }
  const node = doc.getIn(path, true) as { range?: [number, number, number] } | undefined;
  return node?.range ? node.range[0] : null;
}

/** Frontmatter keys and values from before the English rename, by the place they appear in. Read-only: pages are only ever written with the new ones. */
const LEGACY_TOP_KEYS: Record<string, string> = {
  tipo: "type", nombre: "name", resumen: "summary", estado: "status", origen: "origin", actualizado: "updated", verificado: "verified",
  tecnologia: "technology", vive_en: "lives_in", pertenece_a: "belongs_to", puntos_de_entrada: "entry_points", codigo: "code",
  relaciones: "relations", especificaciones: "specs", casos: "cases",
};
const LEGACY_RELATION_KEYS: Record<string, string> = { verbo: "verb", destino: "target", dato: "data", evidencia: "evidence", origen: "origin", estado: "status" };
const LEGACY_SPEC_KEYS: Record<string, string> = { texto: "text", tipo: "type", archivos: "files", estado: "status", hallazgo: "finding" };
const LEGACY_FINDING_KEYS: Record<string, string> = { resultado: "result", hoy: "today", cambio: "change" };
const LEGACY_CASE_KEYS: Record<string, string> = { nombre: "name", quien: "who", especificaciones: "specs", problema: "problem" };
const LEGACY_STATUS: Record<string, string> = { vigente: "active", dudoso: "dubious", deprecado: "deprecated" };
const LEGACY_ORIGIN: Record<string, string> = { curado: "curated", inferido: "inferred", perfil: "profile" };
const LEGACY_VERBS: Record<string, string> = {
  llama_a: "calls", publica_en: "publishes_to", consume_de: "consumes_from", lee_de: "reads_from", escribe_en: "writes_to",
  depende_de: "depends_on", implementa: "implements", decidido_por: "decided_by",
};

/** Renames the legacy (Spanish) keys of a map in place, keeping comments and order; a key whose new name already exists is left alone. */
function renameKeys(node: unknown, keys: Record<string, string>): ReturnType<typeof asMap> {
  const map = asMap(node);
  if (!map) return null;
  const present = new Set(map.items.map((i) => (isScalar(i.key) ? String(i.key.value) : "")));
  for (const item of map.items) {
    if (!isScalar(item.key)) continue;
    const old = String(item.key.value);
    const next = Object.hasOwn(keys, old) ? keys[old]! : undefined;
    if (next && !present.has(next)) {
      item.key.value = next;
      present.add(next);
    }
  }
  return map;
}
const asMap = (node: unknown) => (isMap(node) ? node : null);

/** Renames the value of a scalar entry (`type: tabla` → `table`) using a legacy table. */
function renameValue(map: ReturnType<typeof asMap>, key: string, values: Record<string, string>): void {
  if (!map) return;
  const v = map.get(key, true);
  if (isScalar(v) && typeof v.value === "string" && Object.hasOwn(values, v.value)) v.value = values[v.value]!;
}

function eachMap(seq: unknown, f: (m: NonNullable<ReturnType<typeof asMap>>) => void): void {
  if (!isSeq(seq)) return;
  for (const x of seq.items) if (isMap(x)) f(x);
}

/**
 * Brains written before the English rename have pages with Spanish keys and values (`codigo`, `relaciones[].verbo`,
 * `estado: vigente`…). They are still read: the document is renamed in memory to the current names, so everything
 * downstream only knows the English ones. Returns whether anything was renamed.
 */
export function migrateLegacyFrontmatter(doc: Document): boolean {
  const before = doc.toString();
  const top = renameKeys(doc.contents, LEGACY_TOP_KEYS);
  if (!top) return false;
  renameValue(top, "type", { tabla: "table" });
  renameValue(top, "status", LEGACY_STATUS);
  renameValue(top, "origin", LEGACY_ORIGIN);
  eachMap(top.get("relations", true), (r) => {
    renameKeys(r, LEGACY_RELATION_KEYS);
    renameValue(r, "verb", LEGACY_VERBS);
    renameValue(r, "status", LEGACY_STATUS);
    renameValue(r, "origin", LEGACY_ORIGIN);
  });
  eachMap(top.get("specs", true), (sp) => {
    renameKeys(sp, LEGACY_SPEC_KEYS);
    renameValue(sp, "type", { negocio: "business", producto: "product" });
    renameValue(sp, "status", { propuesta: "proposed", confirmada: "confirmed" });
    const finding = renameKeys(sp.get("finding", true), LEGACY_FINDING_KEYS);
    renameValue(finding, "result", { codigo_no_cumple: "code_does_not_comply", no_testeable: "not_testable" });
    renameValue(finding, "decision", { regla_mal: "rule_wrong", codigo_mal: "code_wrong" });
  });
  eachMap(top.get("cases", true), (c) => renameKeys(c, LEGACY_CASE_KEYS));
  return doc.toString() !== before;
}

/** Parses a page's frontmatter text for editing: legacy keys are already renamed, so edits write only the current names. */
export function parseFrontmatterDoc(frontmatter: string): ReturnType<typeof parseDocument> {
  const doc = parseDocument(frontmatter, { version: "1.2", schema: "core" });
  migrateLegacyFrontmatter(doc);
  return doc;
}
