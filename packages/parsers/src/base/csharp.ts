import type { Node } from "web-tree-sitter";
import { field, short, end, child, children, line, linesWithError, baseType, utilType, value } from "./common.js";
import { emptyBase, type BaseAnnotation, type FileBase, type BaseField, type BaseParameter, type BaseSymbol, type BaseValue } from "./types.js";

/**
 * C# base: classes, records, structs and interfaces (with bases and attributes), methods with typed parameters, `using`
 * (whole namespace or alias), the file's namespace, fields (fields, properties, constructor parameters stored in a
 * field and primary constructors), typed locals, calls with receiver and arguments and the error path (`catch`).
 * Constructors are not symbols: what they call belongs to the class. A `new X()` is not a call.
 */

const CLASSES = new Set(["class_declaration", "record_declaration", "record_struct_declaration", "struct_declaration", "interface_declaration"]);

/** `a.b.c`, `this.x`, `base.x` as text, if it is a chain of names; otherwise null. */
function nameOf(n: Node | null): string | null {
  if (!n) return null;
  switch (n.type) {
    case "identifier":
      return n.text;
    case "this":
    case "base":
      return n.type;
    case "generic_name":
      return child(n, "identifier")?.text ?? null;
    case "qualified_name":
      return n.text.replace(/\s+/g, "");
    case "member_access_expression": {
      const o = nameOf(field(n, "expression"));
      const a = nameOf(field(n, "name"));
      return o && a ? `${o}.${a}` : null;
    }
  }
  return null;
}

/**
 * The text of a string without dynamic parts (normal, verbatim `@"…"`, raw `"""…"""` or `$"…"` without holes);
 * otherwise null.
 */
function text(n: Node | null): string | null {
  if (!n) return null;
  switch (n.type) {
    case "string_literal":
      return children(n)
        .filter((c) => c.type === "string_literal_content" || c.type === "escape_sequence")
        .map((c) => c.text)
        .join("");
    case "verbatim_string_literal":
      return n.text.replace(/^@"|"$/g, "").replace(/""/g, '"');
    case "raw_string_literal": {
      const c = child(n, "raw_string_content");
      return c ? c.text : n.text.replace(/^"{3,}|"{3,}$/g, "");
    }
    case "interpolated_string_expression":
      if (children(n).some((c) => c.type === "interpolation")) return null;
      return children(n)
        .filter((c) => c.type === "string_content" || c.type === "escape_sequence")
        .map((c) => c.text)
        .join("");
  }
  return null;
}

/** The class of a `new X(...)` (short name); `new()` does not say which. */
const created = (n: Node | null): string | null => (n?.type === "object_creation_expression" ? baseType(field(n, "type")?.text ?? "") || null : null);

function valueOf(n: Node): BaseValue {
  const lit = text(n);
  if (lit !== null) return value(n.text, { literal: lit });
  const fresh = created(n);
  if (fresh) return value(n.text, { new: fresh });
  const name = nameOf(n);
  if (name) return value(n.text, { name });
  return value(n.text);
}

/** An argument (`x`, `name: x`) or an attribute argument (`"x"`, `Roles = "Admin"`). */
function argument(a: Node): BaseValue {
  const nm = field(a, "name");
  const v = children(a).filter((c) => c.id !== nm?.id).pop();
  const base = v ? valueOf(v) : value(a.text);
  return nm ? { ...base, key: nm.text } : base;
}

const argsOf = (list: Node | null): BaseValue[] => children(list).filter((a) => a.type === "argument" || a.type === "attribute_argument").map(argument);

function attributes(n: Node): BaseAnnotation[] {
  const out: BaseAnnotation[] = [];
  for (const l of children(n).filter((c) => c.type === "attribute_list")) {
    for (const a of children(l).filter((c) => c.type === "attribute")) {
      out.push({ name: field(a, "name")?.text ?? short(a.text), line: line(a), args: argsOf(child(a, "attribute_argument_list")) });
    }
  }
  return out;
}

function params(n: Node | null): BaseParameter[] {
  return children(n)
    .filter((p) => p.type === "parameter")
    .map((p) => {
      const t = field(p, "type");
      return { name: field(p, "name")?.text ?? "", ...(t ? { type: t.text } : {}) };
    })
    .filter((p) => p.name);
}

function baseOf(b: Node): string | null {
  if (b.type === "primary_constructor_base_type") {
    const t = field(b, "type") ?? children(b)[0];
    return t ? baseOf(t) : null;
  }
  if (b.type === "argument_list") return null;
  return baseType(b.text) || null;
}

/** The name that receives the value of a call: `var x = f()`, `x = f()`, `this.x = f()`, `{ K = f() }`. */
function assigned(n: Node): string | null {
  let h = n;
  let p = n.parent;
  while (p && (p.type === "await_expression" || p.type === "parenthesized_expression" || p.type === "equals_value_clause")) {
    h = p;
    p = p.parent;
  }
  if (p?.type === "variable_declarator") return field(p, "name")?.text ?? null;
  if (p?.type === "assignment_expression" && field(p, "right")?.id === h.id) {
    const leftExpr = nameOf(field(p, "left"));
    return leftExpr ? leftExpr.split(".").pop()! : null;
  }
  return null;
}

interface Scope {
  class: BaseSymbol | null;
  symbol: string | null;
  /** Typed parameters of the method or constructor. */
  params: Map<string, string>;
  /** In a constructor: `_x = x` stores a parameter in a field. */
  ctor: boolean;
}

export function readCsharp(root: Node, path: string): FileBase {
  const out = emptyBase(path, "csharp");
  out.errors = linesWithError(root);

  const visitAll = (ns: Node[], scope: Scope, inError: boolean) => {
    for (const c of ns) visit(c, scope, inError);
  };

  const visit = (n: Node, scope: Scope, inError: boolean): void => {
    if (CLASSES.has(n.type)) {
      const name = field(n, "name")?.text ?? "";
      const bases = children(child(n, "base_list"))
        .map(baseOf)
        .filter((b): b is string => !!b);
      // Primary constructor (C# 12) or positional record: its parameters are fields of the class.
      const ps = params(child(n, "parameter_list"));
      const cls: BaseSymbol = { name, type: n.type === "interface_declaration" ? "interface" : "class", line: line(n), end: end(n), ...(bases.length ? { bases } : {}), annotations: attributes(n), fields: [] };
      for (const p of ps) if (p.type) addField(cls, { name: p.name, type: utilType(p.type), line: line(n) });
      out.symbols.push(cls);
      visitAll(children(field(n, "body") ?? child(n, "declaration_list")), { class: cls, symbol: name, params: new Map(), ctor: false }, inError);
      return;
    }
    switch (n.type) {
      case "using_directive": {
        const alias = field(n, "name");
        const m = children(n).find((c) => c.id !== alias?.id && (c.type === "qualified_name" || c.type === "identifier" || c.type === "generic_name"));
        if (!m) return;
        const module = m.text.replace(/\s+/g, "");
        out.imports.push(alias ? { module, names: [], alias: alias.text, line: line(n) } : { module, names: [], all: true, line: line(n) });
        return;
      }
      case "file_scoped_namespace_declaration":
      case "namespace_declaration": {
        const ns = field(n, "name")?.text.replace(/\s+/g, "");
        if (ns && out.module === undefined) out.module = ns;
        visitAll(children(field(n, "body")), scope, inError);
        return;
      }
      case "method_declaration": {
        const short0 = field(n, "name")?.text ?? "";
        const name = scope.class ? `${scope.class.name}.${short0}` : short0;
        const ps = params(field(n, "parameters"));
        out.symbols.push({ name, type: scope.class ? "method" : "function", line: line(n), end: end(n), ...(scope.class ? { class: scope.class.name } : {}), annotations: attributes(n), params: ps });
        const map = new Map(ps.filter((p) => p.type).map((p) => [p.name, p.type!] as [string, string]));
        visitAll(children(n).filter((c) => c.type !== "attribute_list"), { class: scope.class, symbol: name, params: map, ctor: false }, inError);
        return;
      }
      case "constructor_declaration": {
        // It is not a symbol: what it calls belongs to the class, and its parameters stored in a field give the type of
        // the field.
        const ps = params(field(n, "parameters"));
        const map = new Map(ps.filter((p) => p.type).map((p) => [p.name, p.type!] as [string, string]));
        visitAll(children(n).filter((c) => c.type !== "attribute_list"), { class: scope.class, symbol: scope.class?.name ?? scope.symbol, params: map, ctor: true }, inError);
        return;
      }
      case "field_declaration": {
        const vd = child(n, "variable_declaration");
        const t = field(vd, "type")?.text;
        for (const d of children(vd).filter((c) => c.type === "variable_declarator")) {
          const name = field(d, "name");
          const v = children(d).filter((c) => c.id !== name?.id);
          const type = t && t !== "var" ? t : created(v[v.length - 1] ?? null);
          if (scope.class && name && type) addField(scope.class, { name: name.text, type: utilType(type), line: line(n) });
          visitAll(v, scope, inError);
        }
        return;
      }
      case "property_declaration": {
        const name = field(n, "name")?.text;
        const t = field(n, "type")?.text;
        if (scope.class && name && t) addField(scope.class, { name, type: utilType(t), line: line(n) });
        visitAll(children(n).filter((c) => c.type !== "attribute_list" && c.id !== field(n, "type")?.id), scope, inError);
        return;
      }
      case "variable_declaration": {
        // Local with a written type (`X x = …`) or created (`var x = new X()`).
        const t = field(n, "type");
        for (const d of children(n).filter((c) => c.type === "variable_declarator")) {
          const name = field(d, "name")?.text;
          const v = children(d).filter((c) => c.type !== "identifier" || c.id !== field(d, "name")?.id);
          const type = t && t.type !== "implicit_type" && t.text !== "var" ? utilType(t.text) : created(v[v.length - 1] ?? null);
          if (name && type) out.local.push({ from: scope.symbol, name, type, line: line(d) });
        }
        break;
      }
      case "assignment_expression": {
        // In a constructor: `_repo = repo`, `this._repo = repo ?? throw …`, `_x = new X()`; anywhere else, `this.x =
        // new X()`.
        const leftExpr = field(n, "left");
        const leftName = nameOf(leftExpr);
        const parts = leftName?.split(".") ?? [];
        const isField = parts.length === 1 ? scope.ctor : parts.length === 2 && parts[0] === "this";
        if (scope.class && isField) {
          let rightNode = field(n, "right");
          if (rightNode?.type === "binary_expression") rightNode = field(rightNode, "left");
          const type = created(rightNode) ?? (rightNode?.type === "identifier" ? scope.params.get(rightNode.text) : undefined);
          if (type) addField(scope.class, { name: parts[parts.length - 1]!, type: utilType(type), line: line(n) });
        }
        break;
      }
      case "catch_clause":
        visitAll(children(n), scope, true);
        return;
      case "invocation_expression": {
        const f = field(n, "function");
        let receiver: string | null = null;
        let name: string | null = null;
        if (f?.type === "identifier" || f?.type === "generic_name") name = nameOf(f);
        else if (f?.type === "member_access_expression") {
          name = nameOf(field(f, "name"));
          const o = field(f, "expression");
          receiver = o ? (nameOf(o) ?? short(o.text)) : null;
        } else if (f?.type === "member_binding_expression") {
          // `a?.B()`: the receiver is the condition of the conditional access.
          name = nameOf(field(f, "name"));
          let p = n.parent;
          while (p && p.type !== "conditional_access_expression") p = p.parent;
          const c = p ? (field(p, "condition") ?? children(p)[0] ?? null) : null;
          receiver = c ? (nameOf(c) ?? short(c.text)) : null;
        }
        const assignedTo = assigned(n);
        if (name)
          out.calls.push({ from: scope.symbol, line: line(n), end: end(n), receiver, name, args: argsOf(field(n, "arguments")), ...(inError ? { onFailure: true as const } : {}), text: short(n.text), ...(assignedTo ? { assignedTo } : {}) });
        break;
      }
    }
    visitAll(children(n), scope, inError);
  };
  visitAll(children(root), { class: null, symbol: null, params: new Map(), ctor: false }, false);
  return out;
}

function addField(cls: BaseSymbol, c: BaseField) {
  const fields = (cls.fields ??= []);
  if (!fields.some((x) => x.name === c.name)) fields.push(c);
}
