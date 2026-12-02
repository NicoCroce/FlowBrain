import { normalizeEol } from "./paths.js";
import { isMap, isScalar, isSeq, parseDocument, type Document } from "yaml";

/**
 * Backward-compatible reading of the YAML files a brain's users and models write (`calls.yaml`, `not-product.yaml`,
 * `checks.yaml`, `flowbrain.yaml`). Their keys and enum values used to be Spanish; they are English now. An old file keeps
 * working: it is read through `migrateLegacyYaml`, which renames the Spanish names in place (comments are kept), and what
 * the brain writes back has only the new names. There is no migrate command: the first write migrates the file.
 */

/** Old Spanish key → current English key. The same table serves every file: the names do not clash. */
export const LEGACY_YAML_KEYS: Readonly<Record<string, string>> = {
  // calls.yaml
  llamadas: "calls", desde: "from", linea: "line", hacia: "toward", origen: "origin", nota: "note", metodo: "method", ruta: "path",
  // not-product.yaml
  no_producto: "not_product", entrada: "entry", motivo: "reason",
  // checks.yaml
  controles: "controls", tipo: "type", pantalla: "screen", archivo: "file", tabla: "table",
  // flowbrain.yaml
  cerebros: "brains", comunicacion: "communication", entre: "between", activa: "active", conexiones: "connections", por: "by",
  evidencia: "evidence", internas: "internal", de: "of", preguntas: "questions", detectado: "detected", nombre: "name",
  descripcion: "description", carpeta: "folder", curado: "curated",
};

/** Old Spanish value → current English value, by (new) key. */
export const LEGACY_YAML_VALUES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  origin: { persona: "person", modelo: "model" },
  reason: { generado: "generated", otro: "other", "sin-uso": "unused" },
  type: { pantalla: "screen", llamada: "call", traza: "trace", alcanza: "reaches" },
};

/** Keys whose content is free-form data, not part of the schema: nothing inside gets renamed. */
const OPAQUE = new Set(["detected", "detectado"]);

/** Renames in place the Spanish keys and values of a parsed document. Returns whether it changed anything. */
export function migrateLegacyYaml(doc: Document): boolean {
  let changed = false;
  const walk = (node: unknown): void => {
    if (isSeq(node)) {
      node.items.forEach(walk);
      return;
    }
    if (!isMap(node)) return;
    const present = new Set(node.items.map((p) => (isScalar(p.key) ? String(p.key.value) : "")));
    for (const p of node.items) {
      if (!isScalar(p.key) || typeof p.key.value !== "string") continue;
      const old = p.key.value;
      const now = Object.hasOwn(LEGACY_YAML_KEYS, old) ? LEGACY_YAML_KEYS[old]! : old;
      if (now !== old && !present.has(now)) {
        p.key.value = now;
        present.add(now);
        changed = true;
      }
      if (OPAQUE.has(old) || OPAQUE.has(now)) continue;
      const table = LEGACY_YAML_VALUES[now];
      if (table && isScalar(p.value) && typeof p.value.value === "string" && Object.hasOwn(table, p.value.value)) {
        p.value.value = table[p.value.value]!;
        changed = true;
      } else walk(p.value);
    }
  };
  walk(doc.contents);
  return changed;
}

/** Parses a brain YAML file with the Spanish names of older versions migrated (a YAML error throws, as `parse` does). */
export function parseLegacyYaml(text: string): unknown {
  // CRLF and a BOM (Windows editors) are normalized first: the lines and the first key read the same everywhere.
  const doc = parseDocument(normalizeEol(text.replace(/^\uFEFF/, "")), { version: "1.2", schema: "core" });
  if (doc.errors.length) throw doc.errors[0]!;
  migrateLegacyYaml(doc);
  return doc.toJS();
}
