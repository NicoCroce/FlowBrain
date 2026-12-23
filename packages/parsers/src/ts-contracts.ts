/**
 * What each JS/TS route receives and returns, read from its code (dec. 370): the validation schemas (Zod, Yup, Joi,
 * TypeBox, JSON Schema), what a tRPC procedure declares, what a handler parses from `req.body` and what it answers with.
 *
 * It does not look for endpoints: it leaves a `RouteContract` per place (a procedure, a route registration, a handler)
 * with the lines it covers, and the index joins it to the endpoint whose evidence falls there. So it also serves the
 * endpoints a project extractor or a profile rule declares, which know the route but not its types.
 *
 * Nothing is invented: a type that cannot be determined is `unknown`, and a side with nothing to say stays out.
 */
import ts from "typescript";
import { cmp } from "@flowbrain/core";
import type { RouteContract, Rules, Shape } from "./types.js";

type Prim = { k: "prim"; t: string };
type Obj = { k: "obj"; fields: Map<string, Val>; open?: boolean; name?: string; node?: ts.Node };
type Node = Prim | Obj | { k: "arr"; of: Val } | { k: "union"; of: Val[] };
interface Val {
  n: Node;
  optional?: boolean;
  nullable?: boolean;
  rules: string[];
}

export interface ContractsInput {
  checker: ts.TypeChecker;
  sources: readonly ts.SourceFile[];
  rel(sf: ts.SourceFile): string;
  line(n: ts.Node): number;
  packageOf(file: string): string;
  ofRepo(sf: ts.SourceFile): boolean;
  /** Shapes by package and name: the new ones are added here. */
  shapes: Record<string, Record<string, Shape>>;
  /** Validations by package, shape and field. */
  rules: Record<string, Record<string, Rules>>;
}

const LIBS = new Map([
  ["zod", "zod"], ["zod/v3", "zod"], ["zod/v4", "zod"], ["zod/mini", "zod"], ["@hono/zod-openapi", "zod"], ["nestjs-zod/z", "zod"],
  ["yup", "yup"], ["joi", "joi"], ["@hapi/joi", "joi"], ["@sinclair/typebox", "typebox"], ["typebox", "typebox"], ["elysia", "typebox"],
]);
const CANDIDATE = /\b(?:query|mutation|subscription|parse|safeParse|parseAsync|safeParseAsync|validate|validateAsync|validateSync|json|send|body|get|post|put|patch|delete|all)\b/;
const PARSES = new Set(["parse", "safeParse", "parseAsync", "safeParseAsync", "validate", "validateAsync", "validateSync", "cast"]);
const VERBS = new Set(["get", "post", "put", "patch", "delete", "all"]);
const RESPONDER = /^(?:res|response|reply|c|ctx|context)$/;
const STRING_FORMATS = new Set(["email", "url", "uri", "uuid", "guid", "cuid", "cuid2", "ulid", "nanoid", "ip", "ipv4", "ipv6", "cidr", "base64", "jwt", "emoji", "datetime", "date", "time", "duration", "hostname", "e164", "isoDate", "alphanum", "hex", "creditCard"]);
const NO_ARGS = new Set(["int", "integer", "positive", "nonnegative", "negative", "nonpositive", "finite", "safe", "nonempty", "nonEmpty", "unique", "port"]);
const WITH_ARG = new Set(["min", "max", "length", "len", "size", "gt", "gte", "lt", "lte", "greater", "less", "moreThan", "lessThan", "multipleOf", "step", "regex", "matches", "pattern", "startsWith", "endsWith", "includes"]);

const val = (n: Node, extra: Partial<Val> = {}): Val => ({ n, rules: [], ...extra });
const prim = (t: string, extra: Partial<Val> = {}) => val({ k: "prim", t }, extra);
const strip = (e: ts.Expression): ts.Expression => {
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isNonNullExpression(e) || ts.isAwaitExpression(e)) e = e.expression;
  return e;
};
const keyOf = (n: ts.PropertyName | undefined): string | null => (n && (ts.isIdentifier(n) || ts.isStringLiteralLike(n) || ts.isNumericLiteral(n)) ? n.text : null);
const propOf = (o: ts.ObjectLiteralExpression, k: string): ts.Expression | undefined => {
  for (const p of o.properties) {
    if (ts.isPropertyAssignment(p) && keyOf(p.name) === k) return p.initializer;
    if (ts.isShorthandPropertyAssignment(p) && p.name.text === k) return p.name;
  }
  return undefined;
};
const short = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function readContracts(c: ContractsInput): RouteContract[] {
  const { checker, rel, line } = c;
  const out: RouteContract[] = [];

  const real = (s: ts.Symbol | undefined) => (s && s.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(s) : s);
  const declOf = (n: ts.Node): ts.Declaration | undefined => {
    const own = ts.isIdentifier(n) && ts.isShorthandPropertyAssignment(n.parent) ? checker.getShorthandAssignmentValueSymbol(n.parent) : checker.getSymbolAtLocation(n);
    return real(own)?.declarations?.[0];
  };
  const initOf = (n: ts.Node): ts.Expression | undefined => {
    const d = declOf(n);
    return d && (ts.isVariableDeclaration(d) || ts.isPropertyDeclaration(d) || ts.isPropertyAssignment(d)) ? d.initializer : d && ts.isExportAssignment(d) ? d.expression : undefined;
  };
  /** The validation library an identifier comes from (`import { z } from "zod"`), looking at its import. */
  const libOf = (id: ts.Identifier): string | null => {
    let d: ts.Node | undefined = checker.getSymbolAtLocation(id)?.declarations?.[0];
    if (d && ts.isVariableDeclaration(d) && d.initializer && ts.isCallExpression(d.initializer) && d.initializer.expression.getText() === "require") {
      const a = d.initializer.arguments[0];
      return a && ts.isStringLiteralLike(a) ? (LIBS.get(a.text) ?? null) : null;
    }
    while (d && !ts.isImportDeclaration(d)) d = d.parent;
    return d && ts.isStringLiteralLike(d.moduleSpecifier) ? (LIBS.get(d.moduleSpecifier.text) ?? null) : null;
  };

  // ---------- Shapes with a name ----------
  /** Which node each shape name belongs to: two `const params = z.object(…)` of different files do not share it. */
  const owners = new Map<string, unknown>();
  const reserve = (pkg: string, name: string, node: unknown, file: string): { name: string; fresh: boolean } => {
    const shapes = (c.shapes[pkg] ??= {});
    const base = file.split("/").pop()!.replace(/\.[cm]?[jt]sx?$/, "");
    for (let i = 0; ; i++) {
      const n = i === 0 ? name : i === 1 ? `${base}.${name}` : `${base}.${name}-${i}`;
      const k = `${pkg}\u0000${n}`;
      if (owners.get(k) === node) return { name: n, fresh: false };
      if (owners.has(k) || n in shapes) continue;
      owners.set(k, node);
      return { name: n, fresh: true };
    }
  };

  /** A schema's value as the type text of the contract; its objects are left as shapes. */
  const render = (v: Val, hint: string, pkg: string, file: string): string => {
    const n = v.n;
    let t: string;
    if (n.k === "prim") t = n.t;
    else if (n.k === "arr") {
      const e = render(n.of, hint, pkg, file);
      t = / \| /.test(e) ? `(${e})[]` : `${e}[]`;
    } else if (n.k === "union") t = [...new Set(n.of.flatMap((x, i) => render(x, n.of.filter((y) => y.n.k !== "prim").length > 1 ? `${hint}.${i + 1}` : hint, pkg, file).split(" | ")))].join(" | ");
    else if (n.open && !n.fields.size) t = "object";
    else {
      const r = reserve(pkg, n.name ?? hint, n.node ?? n, file);
      t = r.name;
      if (r.fresh) {
        const shape: Shape = (c.shapes[pkg]![r.name] = {});
        for (const [k, f] of n.fields) {
          shape[f.optional ? `${k}?` : k] = render(f, `${r.name}.${k}`, pkg, file);
          if (f.rules.length) ((c.rules[pkg] ??= {})[r.name] ??= {})[k] = [...new Set(f.rules)];
        }
      }
    }
    return v.nullable && !/(^| )null( |$)/.test(t) ? `${t} | null` : t;
  };

  // ---------- Schemas ----------
  const literal = (e: ts.Expression | undefined): string | null => {
    if (!e) return null;
    const x = strip(e);
    if (ts.isStringLiteralLike(x)) return JSON.stringify(x.text);
    if (ts.isNumericLiteral(x) || (ts.isPrefixUnaryExpression(x) && ts.isNumericLiteral(x.operand))) return x.getText();
    if (x.kind === ts.SyntaxKind.TrueKeyword || x.kind === ts.SyntaxKind.FalseKeyword || x.kind === ts.SyntaxKind.NullKeyword) return x.getText();
    return null;
  };
  /** The values of `["a", "b"]`, of a constant with them or of an enum. */
  const values = (e: ts.Expression | undefined, depth = 0): string[] | null => {
    if (!e || depth > 5) return null;
    const x = strip(e);
    if (ts.isArrayLiteralExpression(x)) {
      const vs = x.elements.flatMap((y) => (ts.isSpreadElement(y) ? (values(y.expression, depth + 1) ?? [null]) : [literal(y)]));
      return vs.every((v): v is string => v !== null) ? vs : null;
    }
    if (ts.isObjectLiteralExpression(x)) {
      const vs = x.properties.map((p) => (ts.isPropertyAssignment(p) ? literal(p.initializer) : null));
      return vs.every((v): v is string => v !== null) ? vs : null;
    }
    const d = declOf(x);
    if (d && ts.isEnumDeclaration(d)) return d.members.map((m) => { const v = checker.getConstantValue(m); return typeof v === "number" ? String(v) : JSON.stringify(v ?? m.name.getText()); });
    const i = initOf(x);
    return i ? values(i, depth + 1) : null;
  };
  const oneOf = (vs: string[] | null, otherwise = "string"): Val => (vs?.length ? val({ k: "union", of: vs.map((t) => prim(t)) }) : prim(otherwise));

  const objectOf = (e: ts.Expression | undefined, depth: number, optionalByDefault: boolean): Obj | null => {
    if (!e) return { k: "obj", fields: new Map(), open: true };
    let x = strip(e);
    if (!ts.isObjectLiteralExpression(x)) {
      const i = initOf(x);
      if (!i) return null;
      x = strip(i);
      if (!ts.isObjectLiteralExpression(x)) return null;
    }
    const fields = new Map<string, Val>();
    let open = false;
    for (const p of x.properties) {
      if (ts.isSpreadAssignment(p)) {
        // `...Base.shape` or a constant with fields.
        const s = strip(p.expression);
        const from = ts.isPropertyAccessExpression(s) && /^(shape|fields)$/.test(s.name.text) ? schema(s.expression, depth + 1)?.n : objectOf(s, depth + 1, optionalByDefault);
        if (from?.k === "obj") for (const [k, v] of from.fields) fields.set(k, v);
        else open = true;
        continue;
      }
      const k = keyOf(p.name);
      if (!k) { open = true; continue; }
      const v = ts.isPropertyAssignment(p) ? p.initializer : ts.isShorthandPropertyAssignment(p) ? p.name : undefined;
      fields.set(k, (v && schema(v, depth + 1)) || prim("unknown", { optional: optionalByDefault }));
    }
    return { k: "obj", fields, node: x, ...(open ? { open } : {}) };
  };
  const mergeObjects = (a: Obj, b: Obj, node: ts.Node): Obj => ({ k: "obj", fields: new Map([...a.fields, ...b.fields]), node });

  const constructor = (lib: string, name: string, args: readonly ts.Expression[], coerce: boolean, depth: number): Val | null => {
    // In Yup and Joi a field may be missing unless it says `required()`.
    const optional = lib === "yup" || lib === "joi" ? { optional: true } : {};
    const a = args[0];
    const n = name.toLowerCase();
    if (STRING_FORMATS.has(name) && n !== "date") return prim("string", { ...optional, rules: [name] });
    switch (n) {
      case "string": return prim("string", optional);
      case "number": case "integer": case "int": case "int32": case "float32": case "float64": return prim("number", { ...optional, ...(n.startsWith("int") ? { rules: ["int"] } : {}) });
      case "boolean": case "bool": case "stringbool": return prim("boolean", optional);
      case "bigint": return prim("bigint", optional);
      case "date": return prim("Date", { ...optional, ...(coerce ? { rules: ["coerced"] } : {}) });
      case "null": return prim("null", optional);
      case "undefined": case "void": return prim(n, { optional: true });
      case "any": case "unknown": case "mixed": case "custom": case "instanceof": {
        const t = n === "instanceof" && a ? a.getText() : "unknown";
        return prim(t, n === "custom" || n === "instanceof" ? optional : { optional: n !== "mixed" || lib !== "zod" });
      }
      case "file": case "binary": return prim("File", optional);
      case "literal": return oneOf(a && ts.isArrayLiteralExpression(strip(a)) ? values(a) : literal(a) !== null ? [literal(a)!] : null, "unknown");
      case "enum": case "nativeenum": return oneOf(values(a));
      case "object": case "strictobject": case "looseobject": case "interface": {
        const o = objectOf(a, depth, lib === "yup" || lib === "joi");
        return o ? val(o) : prim("object", optional);
      }
      case "array": case "set": {
        const of = (a && schema(a, depth + 1)) || prim("unknown");
        return val({ k: "arr", of }, optional);
      }
      case "tuple": {
        const xs = a && ts.isArrayLiteralExpression(strip(a)) ? (strip(a) as ts.ArrayLiteralExpression).elements.map((x) => schema(x, depth + 1) ?? prim("unknown")) : [];
        return val({ k: "arr", of: xs.length ? val({ k: "union", of: xs }) : prim("unknown") });
      }
      case "union": case "discriminatedunion": case "xor": {
        const l = n === "discriminatedunion" ? args[1] : a;
        const x = l && strip(l);
        const xs = x && ts.isArrayLiteralExpression(x) ? x.elements.map((y) => schema(y, depth + 1) ?? prim("unknown")) : null;
        return xs?.length ? val({ k: "union", of: xs }, { optional: xs.some((y) => y.optional) }) : prim("unknown");
      }
      case "intersection": case "intersect": case "composite": {
        const xs = (a && ts.isArrayLiteralExpression(strip(a)) ? [...(strip(a) as ts.ArrayLiteralExpression).elements] : [...args]).map((y) => schema(y, depth + 1));
        const os = xs.flatMap((y) => (y?.n.k === "obj" ? [y.n] : []));
        return os.length && os.length === xs.length ? val(os.reduce((x, y) => mergeObjects(x, y, args[0]!))) : prim("unknown");
      }
      case "record": case "map": case "partialrecord": {
        const v = args.length ? schema(args[args.length - 1]!, depth + 1) : null;
        return prim(v?.n.k === "prim" ? `Record<string, ${v.n.t}>` : "Record<string, unknown>");
      }
      case "lazy": {
        const f = a && strip(a);
        const b = f && ts.isArrowFunction(f) && !ts.isBlock(f.body) ? schema(f.body, depth + 1) : null;
        return b ?? prim("unknown");
      }
      case "preprocess": return args[1] ? schema(args[1], depth + 1) : null;
      case "optional": case "nullable": case "nullish": case "readonly": {
        const v = a && schema(a, depth + 1);
        return v ? { ...v, optional: v.optional || n === "optional" || n === "nullish", nullable: v.nullable || n === "nullable" || n === "nullish" } : null;
      }
      case "alternatives": case "alt": {
        const xs = args.map((y) => schema(y, depth + 1) ?? prim("unknown"));
        return xs.length ? val({ k: "union", of: xs }, optional) : prim("unknown", optional);
      }
      default: return null;
    }
  };

  const modifier = (v: Val, name: string, args: readonly ts.Expression[], node: ts.Node, depth: number): Val => {
    const a = args[0];
    const rule = (r: string): Val => ({ ...v, rules: [...v.rules, r] });
    const obj = v.n.k === "obj" ? v.n : null;
    const keys = (): string[] => {
      const x = a && strip(a);
      if (x && ts.isObjectLiteralExpression(x)) return x.properties.flatMap((p) => keyOf(p.name) ?? []);
      return (values(a) ?? args.map((y) => literal(y) ?? "")).map((y) => y.replace(/^"|"$/g, ""));
    };
    const withFields = (fields: Map<string, Val>): Val => ({ ...v, n: { k: "obj", fields, node } });
    if (STRING_FORMATS.has(name) || NO_ARGS.has(name)) return rule(name);
    if (WITH_ARG.has(name)) return a ? rule(`${name} ${short(a.getText().replace(/\s+/g, " "))}`) : rule(name);
    switch (name) {
      case "optional": case "notRequired": return { ...v, optional: true };
      case "exactOptional": return { ...v, optional: true };
      case "nullable": case "allowNull": return { ...v, nullable: true };
      case "nullish": return { ...v, optional: true, nullable: true };
      case "allow": {
        const vs = args.map(literal);
        return { ...v, nullable: v.nullable || vs.includes("null") };
      }
      case "default": case "catch": case "prefault": case "fallback": return { ...v, optional: true, rules: [...v.rules, ...(a && name !== "catch" ? [`default ${short(strip(a).getText().replace(/\s+/g, " "), 40)}`] : [])] };
      case "required": case "defined": case "nonoptional": case "exist":
        // Zod's `.required()` is of the object's fields; Yup's and Joi's, of the value itself.
        if (obj && name === "required" && !v.optional) return withFields(new Map([...obj.fields].map(([k, f]) => [k, { ...f, optional: false }])));
        return { ...v, optional: false };
      case "partial": case "deepPartial": {
        if (!obj) return v;
        const only = a ? new Set(keys()) : null;
        return withFields(new Map([...obj.fields].map(([k, f]) => [k, !only || only.has(k) ? { ...f, optional: true } : f])));
      }
      case "pick": case "omit": {
        if (!obj) return v;
        const ks = new Set(keys());
        return withFields(new Map([...obj.fields].filter(([k]) => ks.has(k) === (name === "pick"))));
      }
      case "extend": case "safeExtend": case "augment": case "keys": case "shape": case "merge": case "concat": case "and": {
        if (!a || !obj) return v;
        const x = strip(a);
        const other = ts.isObjectLiteralExpression(x) ? objectOf(x, depth + 1, name === "keys" || name === "shape") : (schema(x, depth + 1)?.n ?? objectOf(x, depth + 1, false));
        return other?.k === "obj" ? { ...v, n: mergeObjects(obj, other, node) } : v;
      }
      case "or": {
        const o = a && schema(a, depth + 1);
        return { n: { k: "union", of: [v, o || prim("unknown")] }, optional: v.optional || !!o?.optional, rules: v.rules };
      }
      case "array": return val({ k: "arr", of: v });
      case "of": case "items": {
        const xs = args.map((y) => schema(y, depth + 1) ?? prim("unknown"));
        return xs.length ? { ...v, n: { k: "arr", of: xs.length === 1 ? xs[0]! : val({ k: "union", of: xs }) } } : v;
      }
      case "valid": case "oneOf": case "equal": {
        const vs = a && ts.isArrayLiteralExpression(strip(a)) ? values(a) : args.map(literal);
        return vs?.length && vs.every((x): x is string => x !== null) ? { ...v, n: oneOf(vs).n } : v;
      }
      case "try": {
        const xs = args.map((y) => schema(y, depth + 1) ?? prim("unknown"));
        return xs.length ? { ...v, n: { k: "union", of: xs } } : v;
      }
      case "unwrap": return { ...v, optional: false, nullable: false };
      case "refine": case "superRefine": case "check": case "test": case "custom": return rule("custom check");
      default: return v;
    }
  };

  /** JSON Schema written as an object (`{ type: "object", properties: {…}, required: […] }`). */
  const jsonSchema = (o: ts.ObjectLiteralExpression, depth: number): Val | null => {
    if (depth > 8) return prim("unknown");
    const enums = propOf(o, "enum");
    if (enums) return oneOf(values(enums));
    const type = literal(propOf(o, "type"))?.replace(/"/g, "");
    const rules = ["format", "minLength", "maxLength", "minimum", "maximum", "pattern", "minItems", "maxItems"].flatMap((k) => { const v = literal(propOf(o, k)); return v === null ? [] : [k === "format" ? v.replace(/"/g, "") : `${k} ${v}`]; });
    const nested = (e: ts.Expression | undefined): Val => {
      const x = e && strip(e);
      const y = x && !ts.isObjectLiteralExpression(x) ? initOf(x) : x;
      return (y && ts.isObjectLiteralExpression(strip(y)) ? jsonSchema(strip(y) as ts.ObjectLiteralExpression, depth + 1) : null) ?? (x && schema(x, depth + 1)) ?? prim("unknown");
    };
    const properties = propOf(o, "properties");
    if (type === "object" || properties) {
      const ps = properties && strip(properties);
      if (!ps || !ts.isObjectLiteralExpression(ps)) return prim("object");
      const required = new Set((values(propOf(o, "required")) ?? []).map((x) => x.replace(/"/g, "")));
      const fields = new Map<string, Val>();
      for (const p of ps.properties) {
        const k = keyOf(p.name);
        if (k && ts.isPropertyAssignment(p)) fields.set(k, { ...nested(p.initializer), optional: !required.has(k) });
      }
      return val({ k: "obj", fields, node: o });
    }
    if (type === "array") return val({ k: "arr", of: nested(propOf(o, "items")) }, { rules });
    return type ? prim(type === "integer" ? "number" : type, { rules: type === "integer" ? ["int", ...rules] : rules }) : null;
  };

  /** A validation schema: `z.object({…}).optional()`, a constant with one, `Base.extend({…})`. `null` if it is not one. */
  const seenSchemas = new Map<ts.Node, Val | null>();
  function schema(e: ts.Expression, depth = 0): Val | null {
    const x = strip(e);
    if (depth > 14) return prim("unknown");
    if (seenSchemas.has(x)) return seenSchemas.get(x)!;
    // A recursive schema (`z.lazy(() => Tree)`) finds itself as `unknown` instead of looping.
    seenSchemas.set(x, prim("unknown"));
    const r = readSchema(x, depth);
    seenSchemas.set(x, r);
    return r;
  }
  function readSchema(x: ts.Expression, depth: number): Val | null {
    if (ts.isIdentifier(x) || (ts.isPropertyAccessExpression(x) && !ts.isCallExpression(x.expression))) {
      if (ts.isPropertyAccessExpression(x) && ts.isPropertyAccessExpression(x.expression) && x.expression.name.text === "shape") {
        const o = schema(x.expression.expression, depth + 1);
        return o?.n.k === "obj" ? (o.n.fields.get(x.name.text) ?? null) : null;
      }
      const i = initOf(x);
      if (!i || i === x) return null;
      const v = schema(i, depth + 1);
      return v && v.n.k === "obj" && !v.n.name ? { ...v, n: { ...v.n, name: ts.isIdentifier(x) ? x.text : x.name.text, node: i } } : v;
    }
    if (!ts.isCallExpression(x)) return null;
    const links: Array<{ name: string; args: readonly ts.Expression[]; node: ts.Node }> = [];
    let cur: ts.Expression = x;
    while (ts.isCallExpression(cur) && ts.isPropertyAccessExpression(cur.expression)) {
      links.unshift({ name: cur.expression.name.text, args: cur.arguments, node: cur });
      cur = strip(cur.expression.expression);
    }
    let v: Val | null = null;
    let coerce = false;
    if (ts.isPropertyAccessExpression(cur) && /^(coerce|iso)$/.test(cur.name.text) && ts.isIdentifier(cur.expression)) {
      coerce = cur.name.text === "coerce";
      cur = cur.expression;
    }
    const lib = ts.isIdentifier(cur) ? libOf(cur) : null;
    if (lib && links.length) {
      const first = links.shift()!;
      v = constructor(lib, first.name, first.args, coerce, depth);
    } else if (ts.isCallExpression(cur) && ts.isIdentifier(cur.expression)) {
      // `import { object, string } from "yup"`; or a function that returns a schema.
      const l = libOf(cur.expression);
      if (l) v = constructor(l, cur.expression.text, cur.arguments, false, depth);
      else {
        const d = declOf(cur.expression);
        const f = d && ts.isVariableDeclaration(d) ? d.initializer && strip(d.initializer) : d;
        const body = f && ts.isFunctionLike(f) ? (f as ts.FunctionLikeDeclaration).body : undefined;
        const ret = body && (ts.isBlock(body) ? body.statements.find(ts.isReturnStatement)?.expression : (body as ts.Expression));
        v = ret ? schema(ret, depth + 1) : null;
      }
    } else if (links.length && !ts.isCallExpression(cur)) v = schema(cur, depth + 1);
    if (!v) return null;
    for (const l of links) v = modifier(v, l.name, l.args, l.node, depth);
    return v;
  }

  // ---------- TypeScript types ----------
  const unwrapPromise = (t: ts.Type): ts.Type => {
    for (let i = 0; i < 4; i++) {
      const s = t.getSymbol()?.name;
      if (s !== "Promise" && s !== "PromiseLike" && s !== "Observable") break;
      const a = checker.getTypeArguments(t as ts.TypeReference)[0];
      if (!a) break;
      t = a;
    }
    return t;
  };
  const isLoose = (t: ts.Type) => !!(t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter));
  const saysNull = (n: ts.TypeNode | undefined) => !!n && ts.isUnionTypeNode(n) && n.types.some((x) => ts.isLiteralTypeNode(x) && x.literal.kind === ts.SyntaxKind.NullKeyword);

  /**
   * A written type the checker cannot resolve because it comes from a library that is not read (`z.infer<typeof S>`,
   * `Date`, `Buffer`): from its schema, or by its name.
   */
  const fromNode = (n: ts.TypeNode | undefined, hint: string, pkg: string, file: string, depth: number): string | null => {
    if (!n || depth > 8) return null;
    if (ts.isParenthesizedTypeNode(n)) return fromNode(n.type, hint, pkg, file, depth + 1);
    if (ts.isArrayTypeNode(n)) {
      const e = fromNode(n.elementType, hint, pkg, file, depth + 1);
      return e && (/ \| /.test(e) ? `(${e})[]` : `${e}[]`);
    }
    if (ts.isUnionTypeNode(n)) {
      const xs = n.types.map((x) => fromNode(x, hint, pkg, file, depth + 1)).filter((x) => x !== "undefined");
      return xs.every((x): x is string => x !== null) ? [...new Set(xs)].join(" | ") : null;
    }
    if (ts.isLiteralTypeNode(n)) return n.getText();
    if (ts.isTypeReferenceNode(n)) {
      const name = n.typeName.getText();
      const a = n.typeArguments?.[0];
      if (/(^|\.)(infer|input|output|InferType|Static|TypeOf)$/.test(name) && a && ts.isTypeQueryNode(a)) {
        const v = schema(a.exprName as ts.Expression, 0);
        return v ? render(v, hint, pkg, file) : null;
      }
      if (/^(Promise|Observable|Readonly|Required|CreationOptional|NonAttribute|ForeignKey)$/.test(name) && a) return fromNode(a, hint, pkg, file, depth + 1);
      if (/^(Array|ReadonlyArray|Set)$/.test(name) && a) {
        const e = fromNode(a, hint, pkg, file, depth + 1);
        return e && (/ \| /.test(e) ? `(${e})[]` : `${e}[]`);
      }
      const d = declOf(n.typeName);
      if (d && ts.isTypeAliasDeclaration(d)) return fromNode(d.type, d.name.text, pkg, file, depth + 1) ?? null;
      if (d && ts.isTypeParameterDeclaration(d)) return null;
      const t = checker.getTypeFromTypeNode(n);
      if (!isLoose(t)) return typeText(t, hint, pkg, file, depth + 1);
      return /^[A-Z][\w.]*$/.test(name) && !d ? name : null;
    }
    const t = checker.getTypeFromTypeNode(n);
    return isLoose(t) ? null : typeText(t, hint, pkg, file, depth + 1);
  };

  function typeText(t: ts.Type, hint: string, pkg: string, file: string, depth = 0): string {
    if (depth > 8 || isLoose(t)) return "unknown";
    if (t.flags & ts.TypeFlags.Boolean) return "boolean";
    if (t.isUnion()) {
      // An enum of the repo is a union of its members: by its name it would say nothing.
      const parts = t.types.filter((x) => !(x.flags & ts.TypeFlags.Undefined));
      const objects = parts.filter((x) => x.flags & ts.TypeFlags.Object).length;
      const xs = parts.map((x, i) => typeText(x, objects > 1 ? `${hint}.${i + 1}` : hint, pkg, file, depth + 1));
      const set = new Set(xs);
      if (set.has("true") && set.has("false")) {
        set.delete("true");
        set.delete("false");
        set.add("boolean");
      }
      return set.has("unknown") ? "unknown" : [...set].join(" | ") || "undefined";
    }
    if (t.flags & ts.TypeFlags.EnumLiteral) {
      const v = (t as ts.LiteralType).value;
      if (v !== undefined) return JSON.stringify(v);
    }
    if (!(t.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection))) return checker.typeToString(t);
    if (checker.isTupleType(t) || checker.isArrayType(t)) {
      const as = checker.getTypeArguments(t as ts.TypeReference);
      const e = [...new Set(as.map((a) => typeText(a, hint, pkg, file, depth + 1)))].join(" | ") || "unknown";
      return / \| /.test(e) ? `(${e})[]` : `${e}[]`;
    }
    const s = t.aliasSymbol ?? t.getSymbol();
    const d = s?.declarations?.[0];
    // Of a class with `toJSON`, what travels is what that returns.
    const toJson = checker.getPropertyOfType(t, "toJSON")?.declarations?.[0];
    if (toJson && ts.isFunctionLike(toJson) && c.ofRepo(toJson.getSourceFile())) {
      const sg = checker.getSignatureFromDeclaration(toJson as ts.SignatureDeclaration);
      const r = sg && checker.getReturnTypeOfSignature(sg);
      if (r && !isLoose(r) && r !== t) return typeText(r, s && !s.name.startsWith("__") ? s.name : hint, pkg, file, depth + 1);
    }
    if (d && !c.ofRepo(d.getSourceFile()) && s && !s.name.startsWith("__") && !["Partial", "Pick", "Omit", "Required", "Readonly"].includes(s.name)) return s.name;
    const index = checker.getIndexInfosOfType(t)[0];
    const props = checker.getPropertiesOfType(t);
    if (!props.length && index) return `Record<string, ${typeText(index.type, `${hint}.value`, pkg, file, depth + 1)}>`;
    if (!props.length) return t.getCallSignatures().length ? "unknown" : "object";
    const generic = !!t.aliasTypeArguments?.length || !!((t as ts.TypeReference).target && checker.getTypeArguments(t as ts.TypeReference).some((a) => !(a.flags & ts.TypeFlags.TypeParameter)));
    const named = s && !s.name.startsWith("__") && !generic && d && c.ofRepo(d.getSourceFile()) ? s.name : null;
    // A declared interface already has its shape, but with its text as written: here it is read again with what each
    // field resolves to, so its place is taken over.
    if (named && !owners.has(`${pkg}\u0000${named}`)) delete (c.shapes[pkg] ??= {})[named];
    const r = reserve(pkg, named ?? hint, t, file);
    if (!r.fresh) return r.name;
    const shape: Shape = (c.shapes[pkg]![r.name] = {});
    for (const p of props) {
      if (p.flags & ts.SymbolFlags.Method || p.name.startsWith("__")) continue;
      const pd = p.valueDeclaration ?? p.declarations?.[0];
      // A getter is of the prototype: it is not serialized.
      if (pd && ts.isGetAccessor(pd)) continue;
      const pt = pd ? checker.getTypeOfSymbolAtLocation(p, pd) : checker.getTypeOfSymbol(p);
      if (pt.getCallSignatures().length && !pt.getProperties().length) continue;
      const pn = pd && (ts.isPropertySignature(pd) || ts.isPropertyDeclaration(pd) || ts.isParameter(pd)) ? pd.type : undefined;
      const h = `${r.name}.${p.name}`;
      let text = typeText(pt, h, pkg, file, depth + 1);
      if (/\bunknown\b/.test(text)) text = fromNode(pn, h, pkg, file, 0) ?? (pd && ts.isPropertyAssignment(pd) ? fromExpr(pd.initializer, h, pkg, file) : null) ?? text;
      if (saysNull(pn ?? sourceType(pd)) && !/(^| )null( |$)/.test(text)) text += " | null";
      const optional = !!(p.flags & ts.SymbolFlags.Optional) || (pt.isUnion() && pt.types.some((y) => y.flags & ts.TypeFlags.Undefined));
      shape[optional ? `${p.name}?` : p.name] = text;
    }
    return r.name;
  }
  /** The written type behind `{ id: this.id }`: without strict nulls, the checker drops its `| null`. */
  const sourceType = (d: ts.Declaration | undefined): ts.TypeNode | undefined => {
    const e = d && ts.isPropertyAssignment(d) ? strip(d.initializer) : d && ts.isShorthandPropertyAssignment(d) ? d.name : undefined;
    const o = e && (ts.isIdentifier(e) || ts.isPropertyAccessExpression(e)) ? declOf(e) : undefined;
    return o && (ts.isPropertySignature(o) || ts.isPropertyDeclaration(o) || ts.isParameter(o) || ts.isVariableDeclaration(o)) ? o.type : undefined;
  };
  /** What an expression of unknown type is, by the type written where it was declared. */
  const fromExpr = (e: ts.Expression, hint: string, pkg: string, file: string): string | null => {
    const x = strip(e);
    if (!ts.isIdentifier(x) && !ts.isPropertyAccessExpression(x)) return null;
    const o = declOf(x);
    return o && (ts.isPropertySignature(o) || ts.isPropertyDeclaration(o) || ts.isParameter(o) || ts.isVariableDeclaration(o)) ? fromNode(o.type, hint, pkg, file, 0) : null;
  };

  /** What a function returns, without its promise; `null` if it cannot be told. */
  const returned = (sg: ts.Signature | undefined, hint: string, pkg: string, file: string): string | null => {
    if (!sg) return null;
    const t = unwrapPromise(checker.getReturnTypeOfSignature(sg));
    if (t.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined | ts.TypeFlags.Never)) return "void";
    if (!isLoose(t)) {
      const s = typeText(t, hint, pkg, file);
      if (s !== "unknown" && s !== "unknown[]") return s;
    }
    const d = sg.declaration;
    return d && "type" in d ? fromNode(d.type as ts.TypeNode | undefined, hint, pkg, file, 0) : null;
  };
  /** The return of a procedure's handler: the function written there, or the one that is passed to an adapter. */
  const handlerReturn = (e: ts.Expression, hint: string, pkg: string, file: string, depth = 0): string | null => {
    let x = strip(e);
    if (ts.isCallExpression(x) && ts.isPropertyAccessExpression(x.expression) && x.expression.name.text === "bind") x = strip(x.expression.expression);
    const r = returned(checker.getSignaturesOfType(checker.getTypeAtLocation(x), ts.SignatureKind.Call)[0], hint, pkg, file);
    if (r || depth > 2 || !ts.isCallExpression(x)) return r;
    for (const a of x.arguments) {
      const s = handlerReturn(a, hint, pkg, file, depth + 1);
      if (s) return s;
    }
    return null;
  };

  // ---------- Where they are used ----------
  const at = (n: ts.Node) => ({ file: rel(n.getSourceFile()), line: line(n) });
  /** Where a schema is declared, to open its code. */
  const place = (e: ts.Expression) => {
    const x = strip(e);
    const i = ts.isIdentifier(x) || ts.isPropertyAccessExpression(x) ? initOf(x) : undefined;
    return at(i && c.ofRepo(i.getSourceFile()) ? i.parent : x);
  };
  type Side = "request" | "query" | "params" | "response";
  const SIDE: Record<string, Side> = { body: "request", json: "request", form: "request", querystring: "query", query: "query", params: "params", param: "params", response: "response" };
  const add = (r: RouteContract, side: Side, text: string | null, where?: { file: string; line: number }) => {
    if (!text) return;
    if (r[side]) {
      if (side === "response" && !r[side]!.split(" | ").includes(text)) r[side] += ` | ${text}`;
      return;
    }
    r[side] = text;
    if (where) (r.at ??= {})[side] = where;
  };
  const addSchema = (r: RouteContract, side: Side, e: ts.Expression, hint: string, pkg: string, file: string): boolean => {
    const v = schema(e);
    if (!v) return false;
    // `validate(z.object({ body: …, query: … }))`: each key is a side of the request.
    if (side !== "response" && v.n.k === "obj" && v.n.fields.size && [...v.n.fields.keys()].every((k) => ["body", "query", "params", "headers", "cookies"].includes(k))) {
      for (const [k, f] of v.n.fields) if (SIDE[k]) add(r, SIDE[k]!, render(f, `${v.n.name ?? hint}.${k}`, pkg, file), place(e));
      return true;
    }
    if (v.rules.length && !r[side]) (r.validates ??= {})[side] = [...new Set(v.rules)];
    add(r, side, render(v, `${hint}:${side}`, pkg, file) + (v.optional ? " | undefined" : ""), place(e));
    return true;
  };
  /** `{ body, query, params, response }` of a route's options (Fastify, Elysia, celebrate). */
  const addOptions = (r: RouteContract, o: ts.ObjectLiteralExpression, hint: string, pkg: string, file: string) => {
    for (const [k, side] of Object.entries(SIDE)) {
      const e = propOf(o, k);
      if (!e) continue;
      const read = (x: ts.Expression) => {
        const y = strip(x);
        const lit = ts.isObjectLiteralExpression(y) ? y : (() => { const i = !ts.isCallExpression(y) && initOf(y); return i && ts.isObjectLiteralExpression(strip(i)) ? (strip(i) as ts.ObjectLiteralExpression) : null; })();
        const js = lit && jsonSchema(lit, 0);
        if (js) add(r, side, render(js, `${hint}:${side}`, pkg, file), place(x));
        else addSchema(r, side, x, hint, pkg, file);
      };
      const x = strip(e);
      if (side === "response" && ts.isObjectLiteralExpression(x) && x.properties.some((p) => /^2/.test(keyOf(p.name) ?? ""))) {
        for (const p of x.properties) if (ts.isPropertyAssignment(p) && /^2/.test(keyOf(p.name) ?? "")) read(p.initializer);
      } else read(e);
    }
  };

  const nameOfFn = (f: ts.Node): string => {
    if ((ts.isMethodDeclaration(f) || ts.isPropertyDeclaration(f)) && ts.isClassLike(f.parent)) return `${f.parent.name?.text ?? "class"}.${f.name.getText()}`;
    if (ts.isFunctionDeclaration(f) && f.name) return f.name.text;
    const p = f.parent;
    if (p && (ts.isVariableDeclaration(p) || ts.isPropertyAssignment(p))) return p.name.getText();
    if (p && ts.isPropertyDeclaration(p)) return nameOfFn(p);
    return "handler";
  };
  const scope = (f: ts.Node): ts.Node => (f.parent && (ts.isVariableDeclaration(f.parent) || ts.isPropertyDeclaration(f.parent) || ts.isPropertyAssignment(f.parent)) ? f.parent : f);
  /** The function of a request: the one that receives the `req`/`res`/`c` the expression starts from. */
  const requestFn = (e: ts.Node, from: ts.Node): ts.Node | null => {
    let root: ts.Node = e;
    while (ts.isPropertyAccessExpression(root) || ts.isCallExpression(root) || ts.isAwaitExpression(root) || ts.isParenthesizedExpression(root) || ts.isNonNullExpression(root) || ts.isAsExpression(root) || ts.isElementAccessExpression(root)) root = root.expression;
    if (ts.isIdentifier(root)) {
      const d = checker.getSymbolAtLocation(root)?.declarations?.[0];
      let p: ts.Node | undefined = d;
      while (p && !ts.isParameter(p) && !ts.isFunctionLike(p) && !ts.isSourceFile(p)) p = p.parent;
      if (p && ts.isParameter(p)) return p.parent;
    }
    let f: ts.Node | undefined = from.parent;
    while (f && !ts.isFunctionLike(f)) f = f.parent;
    return f ?? null;
  };
  /** Which side of the request an expression reads (`req.body`, `await req.json()`, `c.req.query()`). */
  const sideOf = (e: ts.Expression, depth = 0): { side: Side; root: ts.Expression } | null => {
    const x = strip(e);
    if (ts.isIdentifier(x) && depth < 3) {
      const i = initOf(x);
      return i ? sideOf(i, depth + 1) : null;
    }
    const t = x.getText();
    if (t.length > 200) return null;
    const side = /\.body\b|\.json\(\)|\.formData\(\)|\breadBody\(|\.parseBody\(/.test(t) ? "request" : /\.query\b|searchParams|\bgetQuery\(/.test(t) ? "query" : /\.params?\b/.test(t) ? "params" : null;
    return side ? { side, root: x } : null;
  };

  for (const sf of c.sources) {
    const file = rel(sf);
    if (!CANDIDATE.test(sf.text)) continue;
    const pkg = c.packageOf(file);
    const span = (n: ts.Node, from = n) => ({ package: pkg, file, line: line(from), end: sf.getLineAndCharacterOfPosition(n.getEnd()).line + 1 });
    const byFn = new Map<ts.Node, RouteContract>();
    const contractFn = (f: ts.Node): RouteContract => {
      const s = scope(f);
      let r = byFn.get(s);
      if (!r) byFn.set(s, (r = span(s)));
      return r;
    };

    const trpc = (call: ts.CallExpression, name: string): boolean => {
      if (!/^(query|mutation|subscription)$/.test(name) || !call.arguments[0]) return false;
      const inputs: ts.Expression[] = [];
      let output: ts.Expression | undefined;
      let procedure = false;
      const climb = (e: ts.Expression, depth: number) => {
        let cur = strip(e);
        const own: ts.Expression[] = [];
        while (ts.isCallExpression(cur) && ts.isPropertyAccessExpression(cur.expression)) {
          const n = cur.expression.name.text;
          if (n === "input" && cur.arguments[0]) own.unshift(cur.arguments[0]);
          if (n === "output" && cur.arguments[0]) output ??= cur.arguments[0];
          if (n === "input" || n === "output") procedure = true;
          cur = strip(cur.expression.expression);
        }
        inputs.unshift(...own);
        if (/proc(?:edure)?$/i.test(ts.isPropertyAccessExpression(cur) ? cur.name.text : cur.getText())) procedure = true;
        const i = depth < 5 && (ts.isIdentifier(cur) || ts.isPropertyAccessExpression(cur)) ? initOf(cur) : undefined;
        if (i) climb(i, depth + 1);
      };
      climb((call.expression as ts.PropertyAccessExpression).expression, 0);
      if (!procedure) return false;
      let decl: ts.Node = call;
      // Also a procedure a function returns: `login = () => procedure.input(…).mutation(…)`.
      while (decl.parent && (ts.isParenthesizedExpression(decl.parent) || ts.isAsExpression(decl.parent) || ts.isReturnStatement(decl.parent) || (ts.isBlock(decl.parent) && decl.parent.statements.length === 1) || ts.isArrowFunction(decl.parent))) decl = decl.parent;
      if (decl.parent && (ts.isPropertyAssignment(decl.parent) || ts.isPropertyDeclaration(decl.parent) || ts.isVariableDeclaration(decl.parent))) decl = decl.parent;
      const hint = ts.isPropertyDeclaration(decl) ? nameOfFn(decl) : ts.isPropertyAssignment(decl) || ts.isVariableDeclaration(decl) ? decl.name.getText() : "procedure";
      const r: RouteContract = { ...span(decl, ts.isPropertyDeclaration(decl) ? decl.name : decl), method: name === "mutation" ? "POST" : "GET" };
      if (!inputs.length) r.noInput = true;
      else {
        const vs = inputs.map((x) => schema(x));
        const os = vs.flatMap((v) => (v?.n.k === "obj" ? [v.n] : []));
        if (vs.length > 1 && os.length === vs.length) add(r, "request", render(val(os.reduce((a, b) => mergeObjects(a, b, call))), `${hint}:request`, pkg, file), place(inputs[inputs.length - 1]!));
        else if (!addSchema(r, "request", inputs[inputs.length - 1]!, hint, pkg, file)) (r.at ??= {}).request = place(inputs[inputs.length - 1]!);
      }
      if (!output || !addSchema(r, "response", output, hint, pkg, file)) add(r, "response", handlerReturn(call.arguments[0]!, `${hint}:response`, pkg, file));
      out.push(r);
      return true;
    };

    const route = (call: ts.CallExpression, name: string) => {
      if (!VERBS.has(name) && name !== "route") return;
      const callee = call.expression as ts.PropertyAccessExpression;
      const first = call.arguments[0];
      const withPath = !!first && ts.isStringLiteralLike(strip(first)) && /^\/|^$/.test((strip(first) as ts.StringLiteral).text);
      const chained = ts.isCallExpression(callee.expression) && ts.isPropertyAccessExpression(callee.expression.expression) && callee.expression.expression.name.text === "route";
      if (!withPath && !chained && name !== "route") return;
      const r: RouteContract = { ...span(call, callee.name), ...(VERBS.has(name) && name !== "all" ? { method: name.toUpperCase() } : {}) };
      const hint = withPath ? `${name.toUpperCase()} ${(strip(first!) as ts.StringLiteral).text}` : name;
      const options = (o: ts.ObjectLiteralExpression) => {
        const s = propOf(o, "schema");
        const so = s && strip(s);
        const lit = so && (ts.isObjectLiteralExpression(so) ? so : (() => { const i = initOf(so); return i && ts.isObjectLiteralExpression(strip(i)) ? (strip(i) as ts.ObjectLiteralExpression) : undefined; })());
        addOptions(r, lit ?? o, hint, pkg, file);
      };
      for (const a of call.arguments.slice(withPath ? 1 : 0)) {
        const x = strip(a);
        if (ts.isObjectLiteralExpression(x)) options(x);
        // `validate(Schema)`, `validateQuery(Schema)`, `zValidator("json", Schema)`, `validate({ body: Schema })`.
        else if (ts.isCallExpression(x) && !schema(x)) {
          const fn = x.expression.getText().split(".").pop()!;
          const target = x.arguments.map((y) => (ts.isStringLiteralLike(strip(y)) ? SIDE[(strip(y) as ts.StringLiteral).text] : undefined)).find(Boolean);
          const side: Side = target ?? (/quer/i.test(fn) ? "query" : /param/i.test(fn) ? "params" : name === "get" || name === "delete" ? "query" : "request");
          for (const y of x.arguments) {
            const z = strip(y);
            if (ts.isObjectLiteralExpression(z)) addOptions(r, z, hint, pkg, file);
            else if (!ts.isStringLiteralLike(z) && !ts.isFunctionLike(z)) addSchema(r, side, y, hint, pkg, file);
          }
        }
      }
      if (r.request || r.query || r.params || r.response) out.push(r);
    };

    const failing = (call: ts.CallExpression): boolean => {
      const status = (e: ts.Expression | undefined): boolean => {
        const x = e && strip(e);
        if (!x) return false;
        if (ts.isObjectLiteralExpression(x)) return status(propOf(x, "status"));
        return (ts.isNumericLiteral(x) && Number(x.text) >= 400) || /\.(?:BAD_REQUEST|UNAUTHORIZED|FORBIDDEN|NOT_FOUND|CONFLICT|INTERNAL_SERVER_ERROR|UNPROCESSABLE_ENTITY)$/.test(x.getText());
      };
      if (status(call.arguments[1])) return true;
      let cur: ts.Expression = (call.expression as ts.PropertyAccessExpression).expression;
      while (ts.isCallExpression(cur) && ts.isPropertyAccessExpression(cur.expression)) {
        if (/^(status|code)$/.test(cur.expression.name.text) && status(cur.arguments[0])) return true;
        cur = cur.expression.expression;
      }
      // Inside a `catch` it is the error, not the answer.
      for (let p: ts.Node | undefined = call.parent; p && !ts.isFunctionLike(p); p = p.parent) if (ts.isCatchClause(p)) return true;
      return false;
    };

    const visit = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
        const name = n.expression.name.text;
        const on = n.expression.expression;
        if (!trpc(n, name)) route(n, name);
        const a = n.arguments[0];
        if (PARSES.has(name) && a) {
          const s = sideOf(a);
          const f = s && schema(on) ? requestFn(s.root, n) : null;
          if (s && f) addSchema(contractFn(f), s.side, on, nameOfFn(f), pkg, file);
        }
        if ((name === "json" || name === "send") && a && !failing(n)) {
          let root: ts.Expression = on;
          while (ts.isCallExpression(root) || ts.isPropertyAccessExpression(root)) root = root.expression;
          const web = ts.isIdentifier(root) && /^(NextResponse|Response)$/.test(root.text);
          const f = ts.isIdentifier(root) && (web || RESPONDER.test(root.text)) ? requestFn(web ? n : on, n) : null;
          if (f) {
            const hint = `${nameOfFn(f)}:response`;
            const t = checker.getBaseTypeOfLiteralType(unwrapPromise(checker.getTypeAtLocation(a)));
            const text = isLoose(t) ? fromExpr(a, hint, pkg, file) : typeText(t, hint, pkg, file);
            if (text && text !== "unknown" && !(name === "send" && text === "string")) add(contractFn(f), "response", text);
          }
        }
      }
      // `req.body as CreateOrder`, `const body: CreateOrder = await req.json()`.
      const typed = ts.isAsExpression(n) ? { e: n.expression, t: n.type } : ts.isVariableDeclaration(n) && n.type && n.initializer ? { e: n.initializer, t: n.type } : null;
      if (typed && !(ts.isTypeReferenceNode(typed.t) && typed.t.typeName.getText() === "const")) {
        const x = strip(typed.e);
        const s = /^(?:\w+\.)*(?:body|query|params|json\(\))$/.test(x.getText()) ? sideOf(typed.e) : null;
        const f = s && requestFn(s.root, n);
        if (s && f) {
          const text = fromNode(typed.t, `${nameOfFn(f)}:${s.side}`, pkg, file, 0);
          if (text && text !== "unknown") add(contractFn(f), s.side, text, at(typed.t));
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
    for (const r of byFn.values()) out.push(r);
  }

  classValidators(c);
  return out.sort((a, b) => cmp(a.file, b.file) || a.line - b.line || a.end - b.end);
}

/** The validations of a DTO class (`@IsEmail() @MinLength(8) password: string`), by class and field. */
function classValidators(c: ContractsInput): void {
  for (const sf of c.sources) {
    if (!/class-validator/.test(sf.text)) continue;
    const pkg = c.packageOf(c.rel(sf));
    for (const st of sf.statements) {
      if (!ts.isClassDeclaration(st) || !st.name) continue;
      for (const m of st.members) {
        if (!ts.isPropertyDeclaration(m)) continue;
        const k = keyOf(m.name);
        const rules = (ts.getDecorators(m) ?? []).flatMap((d) => {
          const e = d.expression;
          const n = ts.isCallExpression(e) ? e.expression.getText() : e.getText();
          if (!/^(Is|Min|Max|Length|Matches|Array|Contains|Equals|Not)/.test(n) || n === "IsOptional") return [];
          const a = ts.isCallExpression(e) && e.arguments[0] && !ts.isObjectLiteralExpression(e.arguments[0]) ? ` ${short(e.arguments[0].getText().replace(/\s+/g, " "), 40)}` : "";
          return [n.replace(/^Is(?=[A-Z])/, "").replace(/^./, (x) => x.toLowerCase()) + a];
        });
        if (k && rules.length) ((c.rules[pkg] ??= {})[st.name.text] ??= {})[k] ??= rules;
      }
    }
  }
}
