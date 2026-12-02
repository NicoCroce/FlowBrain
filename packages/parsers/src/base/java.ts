import type { Node } from "web-tree-sitter";
import { field, short, end, child, children, line, linesWithError, baseType, utilType, value } from "./common.js";
import { emptyBase, type BaseAnnotation, type FileBase, type BaseField, type BaseCall, type BaseParameter, type BaseSymbol, type BaseValue } from "./types.js";

/**
 * Java base: classes, interfaces, enums and records (with extends/implements and annotations with their arguments),
 * methods with typed parameters, declared fields (and the components of a record), imports (`.*` and `import static`),
 * the package, calls (`method_invocation`) with receiver and arguments, locals (`var x = new X()`, `X x = ...`) and the
 * error path (the block of a `catch`).
 *
 * What is not a symbol: constructors (what they call belongs to the class), the methods of an anonymous class and
 * lambdas (what they call belongs to the method that contains them). `new X(...)` is not a call: it is a `new` value
 * and, if assigned, a local or a field. Method references (`Repo::find`) are not read as calls.
 */

/** The content of a string without dynamic parts; null if it is not a string or it is a template. */
function text(n: Node | null): string | null {
  if (!n || n.type !== "string_literal") return null;
  if (children(n).some((c) => c.type === "string_interpolation" || c.type === "template_expression")) return null;
  return children(n)
    .filter((c) => c.type === "string_fragment" || c.type === "multiline_string_fragment" || c.type === "escape_sequence")
    .map((c) => c.text)
    .join("");
}

/** `a.b.c`, `this.repo` as text, if it is a chain of identifiers; otherwise null. */
function nameOf(n: Node | null): string | null {
  if (!n) return null;
  if (n.type === "identifier" || n.type === "type_identifier") return n.text;
  if (n.type === "this") return "this";
  if (n.type === "super") return "super";
  if (n.type === "field_access") {
    const o = nameOf(field(n, "object"));
    const f = field(n, "field")?.text;
    return o && f ? `${o}.${f}` : null;
  }
  if (n.type === "scoped_identifier") {
    const s = nameOf(field(n, "scope"));
    const f = field(n, "name")?.text;
    return s && f ? `${s}.${f}` : null;
  }
  return null;
}

/** The class of a `new X(...)` (short name, without generics). */
const created = (n: Node | null): string | null => (n?.type === "object_creation_expression" ? baseType(field(n, "type")?.text ?? "") || null : null);

function valueOf(n: Node): BaseValue {
  if (n.type === "element_value_pair") {
    const v = field(n, "value");
    return { ...(v ? valueOf(v) : value(n.text)), key: field(n, "key")?.text ?? "" };
  }
  // `{"/users"}`: an array of a single string in an annotation is worth that value.
  const unique = n.type === "element_value_array_initializer" && children(n).length === 1 ? children(n)[0]! : n;
  const lit = text(unique);
  if (lit !== null) return value(n.text, { literal: lit });
  const fresh = created(unique);
  if (fresh) return value(n.text, { new: fresh });
  const name = nameOf(unique);
  if (name) return value(n.text, { name });
  return value(n.text);
}

const argsOf = (list: Node | null): BaseValue[] => children(list).filter((a) => a.type !== "line_comment" && a.type !== "block_comment").map(valueOf);

/** The annotations of a declaration (`@GetMapping("/{id}")`, `@RequestMapping(value = "/x", method = GET)`). */
function annotations(n: Node): BaseAnnotation[] {
  const mods = child(n, "modifiers");
  return children(mods)
    .filter((a) => a.type === "annotation" || a.type === "marker_annotation")
    .map((a) => ({ name: nameOf(field(a, "name")) ?? short(field(a, "name")?.text ?? ""), line: line(a), args: a.type === "annotation" ? argsOf(field(a, "arguments")) : [] }));
}

function params(n: Node | null): BaseParameter[] {
  const out: BaseParameter[] = [];
  for (const p of children(n)) {
    if (p.type === "formal_parameter") {
      const name = field(p, "name")?.text;
      const t = field(p, "type")?.text;
      if (name) out.push({ name, ...(t ? { type: t } : {}) });
    } else if (p.type === "spread_parameter") {
      // `String... xs`: the type is the first type, the name is the declarator's.
      const t = children(p).find((c) => c.type !== "modifiers" && c.type !== "variable_declarator");
      const name = field(child(p, "variable_declarator"), "name")?.text;
      if (name) out.push({ name, ...(t ? { type: `${t.text}[]` } : {}) });
    }
  }
  return out;
}

/** Short names of the types of a list (`extends B<T>`, `implements C, D<E>`). */
const typesOf = (n: Node | null): string[] => {
  if (!n) return [];
  if (n.type === "type_identifier" || n.type === "generic_type" || n.type === "scoped_type_identifier") return [baseType(n.text)];
  return children(n).flatMap(typesOf);
};

/** Which name receives what the call returns: `var x = f()` / `X x = f()` → `x`, `this.x = f()` / `x = f()` → `x`. */
function assigned(n: Node): string | null {
  const p = n.parent;
  if (p?.type === "variable_declarator" && field(p, "value")?.id === n.id) return field(p, "name")?.text ?? null;
  if (p?.type === "assignment_expression" && field(p, "right")?.id === n.id) {
    const leftNode = nameOf(field(p, "left"));
    return leftNode ? leftNode.split(".").pop()! : null;
  }
  return null;
}

interface Scope {
  class: BaseSymbol | null;
  /** Symbol the calls belong to: the method, or the class in constructors, initializers and fields. */
  symbol: string | null;
  /** Inside an anonymous class: its methods are part of the one that contains it. */
  anonymous: boolean;
}

export function readJava(root: Node, path: string): FileBase {
  const out = emptyBase(path, "java");
  out.errors = linesWithError(root);

  const local = (fromCommit: string | null, name: string, type: string, n: Node) => out.local.push({ from: fromCommit, name, type: utilType(type), line: line(n) });

  const visit = (n: Node, scope: Scope, inError: boolean) => {
    switch (n.type) {
      case "package_declaration": {
        const id = children(n).find((c) => c.type === "scoped_identifier" || c.type === "identifier");
        if (id) out.module = id.text;
        return;
      }
      case "import_declaration": {
        const id = children(n).find((c) => c.type === "scoped_identifier" || c.type === "identifier");
        if (!id) return;
        const isWildcard = children(n).some((c) => c.type === "asterisk");
        const isStatic = n.children.some((c) => c?.type === "static");
        if (isStatic) {
          // `import static a.b.C.m;` and `import static a.b.C.*;` bring members of the class `a.b.C`: the import is of
          // the class.
          const parts = id.text.split(".");
          const cls = isWildcard ? id.text : parts.slice(0, -1).join(".");
          out.imports.push({ module: cls, names: isWildcard ? [] : [{ name: parts[parts.length - 1]!, alias: parts[parts.length - 1]! }], line: line(n) });
        } else out.imports.push({ module: id.text, names: [], ...(isWildcard ? { all: true as const } : {}), line: line(n) });
        return;
      }
      case "class_declaration":
      case "interface_declaration":
      case "enum_declaration":
      case "record_declaration":
      case "annotation_type_declaration": {
        const name = field(n, "name")?.text ?? "";
        const bases = [...typesOf(field(n, "superclass")), ...typesOf(field(n, "interfaces")), ...typesOf(child(n, "extends_interfaces"))];
        const cls: BaseSymbol = {
          name,
          type: n.type === "interface_declaration" || n.type === "annotation_type_declaration" ? "interface" : "class",
          line: line(n),
          end: end(n),
          ...(bases.length ? { bases } : {}),
          annotations: annotations(n),
          fields: [],
        };
        out.symbols.push(cls);
        // A record declares its fields in the header.
        if (n.type === "record_declaration") for (const p of params(field(n, "parameters"))) if (p.type) addField(cls, { name: p.name, type: utilType(p.type), line: line(n) });
        const body = field(n, "body");
        const scope2: Scope = { class: cls, symbol: name, anonymous: false };
        for (const c of children(body)) {
          // The declarations of an enum after its constants.
          if (c.type === "enum_body_declarations") for (const d of children(c)) visit(d, scope2, false);
          else visit(c, scope2, false);
        }
        return;
      }
      case "method_declaration": {
        if (scope.anonymous || !scope.class || scope.symbol !== scope.class.name) break;
        const name = `${scope.class.name}.${field(n, "name")?.text ?? ""}`;
        out.symbols.push({ name, type: "method", line: line(n), end: end(n), class: scope.class.name, annotations: annotations(n), params: params(field(n, "parameters")) });
        const body = field(n, "body");
        if (body) visit(body, { class: scope.class, symbol: name, anonymous: false }, false);
        return;
      }
      case "constructor_declaration":
      case "compact_constructor_declaration": {
        // It is not a symbol: what it calls belongs to the class, and its typed parameters are locals of it.
        for (const p of params(field(n, "parameters"))) if (p.type) local(scope.symbol, p.name, p.type, n);
        const body = field(n, "body");
        if (body) visit(body, scope, inError);
        return;
      }
      case "field_declaration": {
        const t = field(n, "type")?.text;
        for (const d of children(n).filter((c) => c.type === "variable_declarator")) {
          const name = field(d, "name")?.text;
          const type = created(field(d, "value")) ?? t;
          if (scope.class && name && type && scope.symbol === scope.class.name && !scope.anonymous) addField(scope.class, { name, type: utilType(type), line: line(n) });
        }
        break;
      }
      case "local_variable_declaration": {
        const t = field(n, "type")?.text;
        for (const d of children(n).filter((c) => c.type === "variable_declarator")) {
          const name = field(d, "name")?.text;
          // What is created is more exact than what is declared (`Notifier n = new EmailNotifier()`); `var` only says
          // something with `new`.
          const type = created(field(d, "value")) ?? (t && t !== "var" ? t : null);
          if (name && type) local(scope.symbol, name, type, n);
        }
        break;
      }
      case "enhanced_for_statement": {
        const t = field(n, "type")?.text;
        const name = field(n, "name")?.text;
        if (t && t !== "var" && name) local(scope.symbol, name, t, n);
        break;
      }
      case "catch_clause":
        for (const c of children(n)) visit(c, scope, true);
        return;
      case "object_creation_expression": {
        // `new X(...) { ... }`: the methods of the anonymous class are part of the symbol that creates it.
        for (const c of children(n)) visit(c, c.type === "class_body" ? { ...scope, anonymous: true } : scope, inError);
        return;
      }
      case "method_invocation": {
        const name = field(n, "name")?.text;
        const o = field(n, "object");
        const receiver = o ? (nameOf(o) ?? short(o.text)) : null;
        const assignedTo = assigned(n);
        if (name) {
          const l: BaseCall = { from: scope.symbol, line: line(n), end: end(n), receiver, name, args: argsOf(field(n, "arguments")), ...(inError ? { onFailure: true as const } : {}), text: short(n.text), ...(assignedTo ? { assignedTo } : {}) };
          out.calls.push(l);
        }
        break;
      }
    }
    for (const c of children(n)) visit(c, scope, inError);
  };
  for (const c of children(root)) visit(c, { class: null, symbol: null, anonymous: false }, false);
  return out;
}

function addField(cls: BaseSymbol, c: BaseField) {
  const fields = (cls.fields ??= []);
  if (!fields.some((x) => x.name === c.name)) fields.push(c);
}
