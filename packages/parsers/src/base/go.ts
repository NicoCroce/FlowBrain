import type { Node } from "web-tree-sitter";
import { field, short, end, children, line, linesWithError, value } from "./common.js";
import { emptyBase, type FileBase, type BaseField, type BaseParameter, type BaseSymbol, type BaseValue } from "./types.js";

/**
 * Go base: functions, methods (`func (s *Store) Get()` → `Store.Get`, with the receiver variable), structs (with their
 * fields and the embedded ones as bases), interfaces (with their methods as symbols), defined types, imports (with the
 * name each package ends up with), calls with receiver and arguments, locals with a written type or created with a
 * `T{}`/`&T{}` literal and the error path (`if err != nil { … }`). Anonymous functions are part of the one that
 * contains them. Go has no annotations. Which struct implements which interface is not written: it cannot be seen from
 * a single file.
 */

/**
 * The short name of a named type (`Store`, `pkg.Store`, `*Store`, `Store[T]`); `null` if it is a slice, map, func, etc.
 */
function nameType(n: Node | null): string | null {
  if (!n) return null;
  switch (n.type) {
    case "type_identifier":
      return n.text;
    case "qualified_type":
      return field(n, "name")?.text ?? null;
    case "pointer_type":
    case "parenthesized_type":
    case "type_elem":
      return nameType(children(n)[0] ?? null);
    case "generic_type":
      return nameType(field(n, "type"));
    default:
      return null;
  }
}

/** The text of a Go string literal (interpreted or raw), as written between the quotes; `null` if it is not one. */
function text(n: Node | null): string | null {
  if (!n) return null;
  if (n.type === "interpreted_string_literal")
    return children(n)
      .filter((c) => c.type === "interpreted_string_literal_content" || c.type === "escape_sequence")
      .map((c) => c.text)
      .join("");
  if (n.type === "raw_string_literal") return n.text.slice(1, -1);
  return null;
}

/** `a.b.c` as text, if it is a chain of identifiers; otherwise null. */
function nameOf(n: Node | null): string | null {
  if (!n) return null;
  if (n.type === "identifier") return n.text;
  if (n.type === "selector_expression") {
    const o = nameOf(field(n, "operand"));
    const f = field(n, "field")?.text;
    return o && f ? `${o}.${f}` : null;
  }
  return null;
}

/** The composite literal of `T{...}` or `&T{...}`. */
function literalComposite(n: Node | null): Node | null {
  if (n?.type === "composite_literal") return n;
  if (n?.type === "unary_expression" && n.text.startsWith("&")) return literalComposite(field(n, "operand"));
  if (n?.type === "parenthesized_expression") return literalComposite(children(n)[0] ?? null);
  return null;
}

/** The named type that a `T{...}` / `&T{...}` creates (`new`). */
const created = (n: Node | null): string | null => nameType(field(literalComposite(n), "type"));

/** What is inside a `literal_element` (or the node itself). */
const element = (n: Node | null): Node | null => (n?.type === "literal_element" ? (children(n)[0] ?? null) : n);

function valueOf(n: Node): BaseValue {
  const lit = text(n);
  if (lit !== null) return value(n.text, { literal: lit });
  const composite = literalComposite(n);
  if (composite) {
    const fresh = nameType(field(composite, "type"));
    const fields: Record<string, BaseValue> = {};
    for (const k of children(field(composite, "body")).filter((c) => c.type === "keyed_element")) {
      const key = element(field(k, "key"));
      const v = element(field(k, "value"));
      const name = key ? (text(key) ?? nameOf(key) ?? key.text) : null;
      if (name && v) fields[name] = valueOf(v);
    }
    return value(n.text, { ...(fresh ? { new: fresh } : {}), ...(Object.keys(fields).length ? { fields } : {}) });
  }
  const name = nameOf(n);
  if (name) return value(n.text, { name });
  return value(n.text);
}

const argsOf = (list: Node | null): BaseValue[] => children(list).filter((a) => a.type !== "comment").map(valueOf);

/** The parameters of a list (`a, b string`, `xs ...int`), with their type as written. */
function params(list: Node | null): BaseParameter[] {
  const out: BaseParameter[] = [];
  for (const p of children(list)) {
    if (p.type !== "parameter_declaration" && p.type !== "variadic_parameter_declaration") continue;
    const t = field(p, "type")?.text;
    for (const n of p.childrenForFieldName("name")) if (n) out.push({ name: n.text, ...(t ? { type: p.type === "variadic_parameter_declaration" ? `...${t}` : t } : {}) });
  }
  return out;
}

/**
 * The name an imported package gets without alias: the last segment, except a version suffix (`chi/v5` → `chi`,
 * `yaml.v3` → `yaml`).
 */
function packageName(path: string): string {
  const parts = path.split("/");
  let last = parts.pop() ?? path;
  if (/^v\d+$/.test(last) && parts.length) last = parts.pop()!;
  return last.replace(/\.v\d+$/, "").replace(/^go-/, "");
}

/**
 * `err != nil` (or `nil != err`) with an identifier that starts with `err`: the block is the error path. `==` says it
 * is the `else`.
 */
function errorCondition(c: Node | null): "!=" | "==" | null {
  if (c?.type !== "binary_expression") return null;
  const op = field(c, "operator")?.text;
  if (op !== "!=" && op !== "==") return null;
  const [a, b] = [field(c, "left"), field(c, "right")];
  const isErr = (x: Node | null) => x?.type === "identifier" && /^err/i.test(x.text);
  const isNil = (x: Node | null) => x?.type === "nil";
  return (isErr(a) && isNil(b)) || (isNil(a) && isErr(b)) ? op : null;
}

interface Scope {
  symbol: string | null;
}

export function readGo(root: Node, path: string): FileBase {
  const out = emptyBase(path, "go");
  out.errors = linesWithError(root);

  const local = (scope: Scope, name: Node, type: string | null) => {
    if (type && name.text !== "_") out.local.push({ from: scope.symbol, name: name.text, type, line: line(name) });
  };

  const typeDeclared = (spec: Node) => {
    const name = field(spec, "name")?.text ?? "";
    const t = field(spec, "type");
    if (!name || !t) return;
    if (t.type === "interface_type") {
      const bases = children(t)
        .filter((c) => c.type === "type_elem")
        .map((c) => nameType(c))
        .filter((x): x is string => !!x);
      out.symbols.push({ name, type: "interface", line: line(spec), end: end(spec), ...(bases.length ? { bases } : {}), annotations: [] });
      for (const m of children(t).filter((c) => c.type === "method_elem")) {
        const short0 = field(m, "name")?.text;
        if (short0) out.symbols.push({ name: `${name}.${short0}`, type: "method", line: line(m), end: end(m), class: name, annotations: [], params: params(field(m, "parameters")) });
      }
      return;
    }
    const cls: BaseSymbol = { name, type: "class", line: line(spec), end: end(spec), annotations: [] };
    if (t.type === "struct_type") {
      const fields: BaseField[] = [];
      const bases: string[] = [];
      for (const f of children(children(t).find((c) => c.type === "field_declaration_list"))) {
        if (f.type !== "field_declaration") continue;
        const tf = field(f, "type");
        const names = f.childrenForFieldName("name").filter(Boolean) as Node[];
        const type = nameType(tf) ?? tf?.text ?? "";
        if (!names.length) {
          // Embedded field: its methods and fields belong to the struct (promotion), and it is named by its type.
          const b = nameType(tf);
          if (b) {
            bases.push(b);
            fields.push({ name: b, type: b, line: line(f) });
          }
        } else for (const n of names) fields.push({ name: n.text, type, line: line(f) });
      }
      cls.fields = fields;
      if (bases.length) cls.bases = bases;
    }
    out.symbols.push(cls);
  };

  const visit = (n: Node, scope: Scope, inError: boolean) => {
    switch (n.type) {
      case "package_clause":
      {
        const m = children(n)[0]?.text;
        if (m) out.module = m;
        return;
      }
      case "import_spec": {
        const module = text(field(n, "path")) ?? "";
        const name = field(n, "name");
        if (name?.type === "dot") out.imports.push({ module, names: [], all: true, line: line(n) });
        else out.imports.push({ module, names: [], alias: name?.text ?? packageName(module), line: line(n) });
        return;
      }
      case "type_spec":
        typeDeclared(n);
        return;
      case "type_alias":
        return;
      case "function_declaration":
      case "method_declaration": {
        const short0 = field(n, "name")?.text ?? "";
        const ps = params(field(n, "parameters"));
        let name = short0;
        const s: BaseSymbol = { name, type: "function", line: line(n), end: end(n), annotations: [], params: ps };
        if (n.type === "method_declaration") {
          const r = children(field(n, "receiver")).find((c) => c.type === "parameter_declaration");
          const cls = nameType(field(r ?? null, "type"));
          if (cls) {
            name = `${cls}.${short0}`;
            Object.assign(s, { name, type: "method", class: cls });
            const v = field(r ?? null, "name")?.text;
            if (v && v !== "_") s.receiver = v;
          }
        }
        out.symbols.push(s);
        const body = field(n, "body");
        if (body) visit(body, { symbol: name }, false);
        return;
      }
      case "func_literal": {
        // An anonymous function is not a symbol: what it calls belongs to the one that contains it. Its typed
        // parameters are locals.
        for (const p of children(field(n, "parameters"))) {
          const t = nameType(field(p, "type"));
          for (const v of p.childrenForFieldName("name")) if (v) local(scope, v, t);
        }
        const body = field(n, "body");
        if (body) visit(body, scope, inError);
        return;
      }
      case "if_statement": {
        const cond = errorCondition(field(n, "condition"));
        const ini = field(n, "initializer");
        if (ini) visit(ini, scope, inError);
        const c = field(n, "condition");
        if (c) visit(c, scope, inError);
        const ifNode = field(n, "consequence");
        if (ifNode) visit(ifNode, scope, inError || cond === "!=");
        const no = field(n, "alternative");
        if (no) visit(no, scope, inError || cond === "==");
        return;
      }
      case "short_var_declaration": {
        // `x := &Store{}`, `x := Store{}`: the local is created with a literal of the type.
        const leftNodes = children(field(n, "left"));
        const rightNodes = children(field(n, "right"));
        if (leftNodes.length === rightNodes.length) leftNodes.forEach((v, i) => v.type === "identifier" && local(scope, v, created(rightNodes[i]!)));
        break;
      }
      case "var_spec": {
        // `var x Store`, `var x *Store = …` (the written type wins) or `var x = &Store{}`.
        const t = nameType(field(n, "type"));
        const names = n.childrenForFieldName("name").filter(Boolean) as Node[];
        const values = children(field(n, "value"));
        names.forEach((v, i) => local(scope, v, t ?? (values.length === names.length ? created(values[i]!) : null)));
        break;
      }
      case "call_expression": {
        const f = field(n, "function");
        let receiver: string | null = null;
        let name: string | null = null;
        if (f?.type === "identifier") name = f.text;
        else if (f?.type === "selector_expression") {
          name = field(f, "field")?.text ?? null;
          const o = field(f, "operand");
          receiver = o ? (nameOf(o) ?? short(o.text)) : null;
        }
        const assignedTo = assigned(n);
        if (name) out.calls.push({ from: scope.symbol, line: line(n), end: end(n), receiver, name, args: argsOf(field(n, "arguments")), ...(inError ? { onFailure: true as const } : {}), text: short(n.text), ...(assignedTo ? { assignedTo } : {}) });
        break;
      }
    }
    for (const c of children(n)) visit(c, scope, inError);
  };
  for (const c of children(root)) visit(c, { symbol: null }, false);
  return out;
}

/**
 * Which name receives what a call returns: `x := f()`, `x, err := f()` and `var x = f()` → `x`; `s.x = f()` → `x`;
 * `T{K: f()}` → `K`. With several values on the left and a single call on the right, the first (the result).
 */
function assigned(n: Node): string | null {
  const p = n.parent;
  if (p?.type === "literal_element") {
    const k = p.parent?.type === "keyed_element" && field(p.parent, "value")?.id === p.id ? element(field(p.parent, "key")) : null;
    return k ? (text(k) ?? nameOf(k)?.split(".").pop() ?? null) : null;
  }
  if (p?.type !== "expression_list") return null;
  const d = p.parent;
  const i = children(p).findIndex((c) => c.id === n.id);
  let leftNodes: Node[] = [];
  if ((d?.type === "short_var_declaration" || d?.type === "assignment_statement") && field(d, "right")?.id === p.id) leftNodes = children(field(d, "left"));
  else if (d?.type === "var_spec" && field(d, "value")?.id === p.id) leftNodes = d.childrenForFieldName("name").filter(Boolean) as Node[];
  const rightNodes = children(p).length;
  const v = rightNodes === 1 ? leftNodes[0] : leftNodes[i];
  const name = v ? nameOf(v)?.split(".").pop() : null;
  return name && name !== "_" ? name : null;
}
