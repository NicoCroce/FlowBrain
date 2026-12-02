import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isMap, isPair, isScalar, LineCounter, parseDocument, type YAMLMap } from "yaml";
import { cmp, normalizePath } from "@flowbrain/core";
import { emptyExtraction, packageOf, type Extraction, type Shape, type Parser, type SourceRepo } from "./types.js";

/**
 * openapi-parser: any `openapi.*` / `swagger.*` (YAML or JSON). Its endpoints and types prevail over those inferred
 * from the code for the package that contains it (`authoritative`).
 */

const IS_SPEC = /(?:^|\/)(openapi|swagger)\.(ya?ml|json)$/i;
const METHODS = ["get", "post", "put", "patch", "delete", "head", "options"];

export const openapiParser: Parser = {
  name: "openapi-parser",
  detect: (repo) => repo.files.some((a) => IS_SPEC.test(a)),
  extract: (repo) => extract(repo),
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const refName = (v: unknown): string | null => {
  if (!isObj(v)) return null;
  if (typeof v.$ref === "string") return v.$ref.split("/").pop() ?? null;
  if (v.type === "array" && isObj(v.items) && typeof v.items.$ref === "string") return `${v.items.$ref.split("/").pop()}[]`;
  return null;
};

function typeText(s: unknown): string {
  if (!isObj(s)) return "unknown";
  const r = refName(s);
  if (r) return r;
  if (Array.isArray(s.enum)) return s.enum.map((x) => (typeof x === "string" ? `'${x}'` : String(x))).join(" | ");
  if (s.type === "array") return `${typeText(s.items)}[]`;
  if (s.type === "integer") return "number";
  if (typeof s.type === "string") return s.nullable === true ? `${s.type} | null` : s.type;
  return "unknown";
}

function extract(repo: SourceRepo): Extraction {
  const out = emptyExtraction("openapi-parser");
  for (const file of repo.files.filter((a) => IS_SPEC.test(a))) {
    const text = readFileSync(join(repo.root, file), "utf8");
    const lc = new LineCounter();
    const doc = parseDocument(text, { lineCounter: lc, version: "1.2", schema: "core" });
    if (doc.errors.length > 0) continue;
    const spec = doc.toJS() as Obj;
    if (!isObj(spec) || !(typeof spec.openapi === "string" || typeof spec.swagger === "string")) continue;
    const pkg = packageOf(repo, file);
    out.authoritative.push(pkg);
    out.files.push({ language: "openapi", path: file, symbols: [] });

    // Line of each operation: position of the method key inside `paths`.
    const pathsNode = doc.get("paths", true);
    const lineOf = (path: string, method: string): number => {
      if (!isMap(pathsNode)) return 1;
      const pr = (pathsNode as YAMLMap).items.find((it) => isPair(it) && isScalar(it.key) && it.key.value === path);
      const opMap = pr && isPair(pr) ? pr.value : null;
      if (isMap(opMap)) {
        const op = opMap.items.find((it) => isPair(it) && isScalar(it.key) && it.key.value === method);
        if (op && isPair(op) && isScalar(op.key) && op.key.range) return lc.linePos(op.key.range[0]).line;
      }
      if (pr && isPair(pr) && isScalar(pr.key) && pr.key.range) return lc.linePos(pr.key.range[0]).line;
      return 1;
    };

    const paths = isObj(spec.paths) ? spec.paths : {};
    for (const path of Object.keys(paths).sort(cmp)) {
      const ops = paths[path];
      if (!isObj(ops)) continue;
      for (const method of METHODS) {
        const op = ops[method];
        if (!isObj(op)) continue;
        const rb = isObj(op.requestBody) && isObj(op.requestBody.content) ? op.requestBody.content : {};
        const reqSchema = isObj(rb["application/json"]) ? rb["application/json"].schema : undefined;
        // OpenAPI 2: parameter `in: body`
        const body2 = Array.isArray(op.parameters) ? op.parameters.find((p) => isObj(p) && p.in === "body") : undefined;
        const request = refName(reqSchema) ?? (isObj(body2) ? refName(body2.schema) : null);
        let response: string | null = null;
        const resps = isObj(op.responses) ? op.responses : {};
        for (const code of Object.keys(resps).sort(cmp)) {
          if (!/^2\d\d$/.test(code)) continue;
          const r = resps[code];
          const c = isObj(r) && isObj(r.content) && isObj(r.content["application/json"]) ? r.content["application/json"].schema : isObj(r) ? r.schema : undefined;
          response = refName(c);
          break;
        }
        out.endpoints.push({ package: pkg, method: method.toUpperCase(), path: normalizePath(path), request, response, file, line: lineOf(path, method) });
      }
    }

    const schemas = isObj(spec.components) && isObj(spec.components.schemas) ? spec.components.schemas : isObj(spec.definitions) ? spec.definitions : {};
    const shapes = (out.shapes[pkg] ??= {});
    for (const name of Object.keys(schemas).sort(cmp)) {
      const s = schemas[name];
      if (!isObj(s) || !isObj(s.properties)) continue;
      const req = new Set(Array.isArray(s.required) ? s.required : []);
      const shape: Shape = {};
      for (const k of Object.keys(s.properties).sort(cmp)) {
        const t = typeText(s.properties[k]);
        shape[k] = req.has(k) || !Array.isArray(s.required) ? t : `${t} | undefined`;
      }
      shapes[name] = shape;
    }
  }
  return out;
}
