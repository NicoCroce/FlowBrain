import type { Node } from "web-tree-sitter";
import { field, short, end, child, children, line, linesWithError, baseType, utilType, value } from "./common.js";
import { emptyBase, type BaseAnnotation, type FileBase, type BaseField, type BaseCall, type BaseParameter, type BaseSymbol, type BaseValue } from "./types.js";

/**
 * Kotlin base (grammar `@tree-sitter-grammars/tree-sitter-kotlin` 1.1.0): classes, interfaces, `object`, enums and data
 * classes (with their supertypes and annotations with arguments), top-level functions, methods (those of the `companion
 * object` belong to the class), typed parameters, fields (properties with a type or created with `X()` and `val`/`var`
 * parameters of the primary constructor), imports (`.*` and `as`), the package, calls with receiver and arguments
 * (named), locals (`val x = X()`, `val x: X = ...`, `for (u: User in ...)`) and the error path (the block of a `catch`,
 * the lambda of `.onFailure { }` and that of `runCatching { }.getOrElse { }` / `.recover { }`).
 *
 * What is not a symbol: secondary constructors, `init` blocks, local functions, lambdas and the methods of an anonymous
 * `object : X { }` (what they call belongs to the symbol that contains them). `X(...)` with an initial capital is a
 * constructor: it is not registered as a call, it is a `new` value and, if assigned, a local or a field.
 *
 * The grammar is sensitive to line breaks: a class annotated with arguments and a body on a single line (`@A("x") class
 * B { ... }`) or a `companion object { ... }` on a single line may end up as `ERROR`; those lines stay in `errors`
 * (partial read). What tree-sitter does not know about Kotlin (inferred types, extensions, implicit receivers of
 * `with`/`apply`/`let`) is not deduced.
 */

const STRINGS = new Set(["string_literal", "multiline_string_literal"]);

/**
 * The content of a string without interpolation (`"$x"` or `"${x}"`); null if it is not a string or it has dynamic
 * parts.
 */
function text(n: Node | null): string | null {
  if (!n || !STRINGS.has(n.type)) return null;
  const parts = children(n);
  if (parts.some((c) => c.type === "interpolation")) return null;
  const s = parts
    .filter((c) => c.type === "string_content" || c.type === "escape_sequence" || c.type === "character_escape_seq")
    .map((c) => c.text)
    .join("");
  // `$id` arrives as loose content (`$` + `id`).
  return /\$[A-Za-z_{]/.test(s) ? null : s;
}

/** `a.b.c`, `this.repo` as text, if it is a chain of identifiers; otherwise null. */
function nameOf(n: Node | null): string | null {
  if (!n) return null;
  if (n.type === "identifier" || n.type === "simple_identifier" || n.type === "type_identifier") return n.text;
  if (n.type === "this_expression") return "this";
  if (n.type === "super_expression") return "super";
  if (n.type === "navigation_expression") {
    const [o, a] = [children(n)[0] ?? null, lastId(n)];
    const on = nameOf(o);
    return on && a ? `${on}.${a}` : null;
  }
  if (n.type === "qualified_identifier" || n.type === "user_type") return children(n).every((c) => c.type === "identifier") ? n.text.replace(/\s+/g, "") : null;
  return null;
}

/** The identifier on the right of a navigation (`a.b` → `b`). */
function lastId(n: Node): string | null {
  const hs = children(n);
  const u = hs[hs.length - 1];
  if (!u || hs.length < 2) return null;
  if (u.type === "identifier" || u.type === "simple_identifier") return u.text;
  if (u.type === "navigation_suffix") return children(u).find((c) => c.type === "identifier" || c.type === "simple_identifier")?.text ?? null;
  return null;
}

/** What is called in a `call_expression`: receiver and name. */
function called(n: Node): { receiver: string | null; name: string } | null {
  const f = children(n)[0];
  if (!f) return null;
  if (f.type === "identifier" || f.type === "simple_identifier") return { receiver: null, name: f.text };
  if (f.type === "navigation_expression") {
    const name = lastId(f);
    const o = children(f)[0];
    if (!name || !o) return null;
    return { receiver: nameOf(o) ?? short(o.text), name };
  }
  return null;
}

/** The class that `X(...)` or `pkg.X(...)` creates (initial capital). */
function created(n: Node | null): string | null {
  if (n?.type !== "call_expression") return null;
  const l = called(n);
  return l && /^[A-Z]/.test(l.name) ? l.name : null;
}

function valueOf(n: Node): BaseValue {
  if (n.type === "value_argument") {
    const hs = children(n);
    const withName = n.children.some((c) => c?.type === "=") && hs.length >= 2;
    const v = hs[hs.length - 1];
    const base = v ? valueOf(v) : value(n.text);
    return withName ? { ...base, key: hs[0]!.text } : base;
  }
  // `["/users"]`: an array of a single string (what Kotlin requires in the `value = [...]` of an annotation) is worth
  // that value.
  const unique = n.type === "collection_literal" && children(n).length === 1 ? children(n)[0]! : n;
  const lit = text(unique);
  if (lit !== null) return value(n.text, { literal: lit });
  const fresh = created(unique);
  if (fresh) return value(n.text, { new: fresh });
  const name = nameOf(unique);
  if (name) return value(n.text, { name });
  return value(n.text);
}

const argsOf = (list: Node | null): BaseValue[] => children(list).filter((a) => a.type === "value_argument").map(valueOf);

function annotations(n: Node): BaseAnnotation[] {
  return children(child(n, "modifiers"))
    .filter((a) => a.type === "annotation")
    .map((a) => {
      const inv = child(a, "constructor_invocation");
      const type = inv ? child(inv, "user_type") : child(a, "user_type");
      return { name: type ? (nameOf(type) ?? baseType(type.text)) : short(a.text.replace(/^@/, "")), line: line(a), args: inv ? argsOf(child(inv, "value_arguments")) : [] };
    });
}

const TYPES = new Set(["user_type", "nullable_type", "function_type", "parenthesized_type", "type_identifier"]);
const typeOf = (n: Node | null): Node | null => children(n).find((c) => TYPES.has(c.type)) ?? null;

function params(n: Node | null): BaseParameter[] {
  const out: BaseParameter[] = [];
  for (const p of children(n).filter((c) => c.type === "parameter" || c.type === "class_parameter")) {
    const name = child(p, "identifier", "simple_identifier")?.text;
    const t = typeOf(p)?.text;
    if (name) out.push({ name, ...(t ? { type: t } : {}) });
  }
  return out;
}

/** Supertypes of a class (`: B(), C, D<E>`), short name without generics. */
function bases(n: Node): string[] {
  const out: string[] = [];
  for (const d of children(child(n, "delegation_specifiers"))) {
    const t = d.type === "delegation_specifier" ? children(d)[0] : d;
    const u = t?.type === "constructor_invocation" || t?.type === "explicit_delegation" ? child(t, "user_type") : t;
    if (u && TYPES.has(u.type)) out.push(baseType(u.text));
  }
  return out;
}

/** Which name receives what is returned: `val x = f()` → `x`, `this.x = f()` / `x = f()` → `x`. */
function assigned(n: Node): string | null {
  const p = n.parent;
  if (p?.type === "property_declaration" && children(p).some((c) => c.id === n.id)) return child(child(p, "variable_declaration"), "identifier", "simple_identifier")?.text ?? null;
  if (p?.type === "assignment" && field(p, "right")?.id === n.id) {
    const leftNode = nameOf(field(p, "left"));
    return leftNode ? leftNode.split(".").pop()! : null;
  }
  return null;
}

/** A call whose lambdas run only if the previous one fails: `.onFailure { }`, `runCatching { }.getOrElse { }`. */
function handlesError(n: Node, l: { receiver: string | null; name: string } | null): boolean {
  if (!l || l.receiver === null) return false;
  if (l.name === "onFailure" || l.name === "onErrorResume" || l.name === "onErrorReturn") return true;
  if (/^(getOrElse|recover|recoverCatching)$/.test(l.name)) return /\brunCatching\b|\bResult\b/.test(children(n)[0]?.text ?? "");
  return false;
}

interface Scope {
  class: BaseSymbol | null;
  /** Symbol the calls belong to: the function, or the class in `init`, constructors and properties. */
  symbol: string | null;
  /** Inside a function or an anonymous `object`: the inner functions are part of the symbol. */
  inside: boolean;
}

export function readKotlin(root: Node, path: string): FileBase {
  const out = emptyBase(path, "kotlin");
  out.errors = linesWithError(root);

  const local = (fromCommit: string | null, name: string, type: string, n: Node) => out.local.push({ from: fromCommit, name, type: utilType(type), line: line(n) });

  const visit = (n: Node, scope: Scope, inError: boolean) => {
    switch (n.type) {
      case "package_header": {
        const id = child(n, "qualified_identifier", "identifier");
        if (id) out.module = id.text.replace(/\s+/g, "");
        return;
      }
      case "import_header":
      case "import": {
        const id = child(n, "qualified_identifier", "identifier");
        if (!id) return;
        const isWildcard = n.children.some((c) => c?.type === "*" || c?.type === "wildcard_import");
        const alias = n.children.some((c) => c?.type === "as") ? children(n).filter((c) => c.id !== id.id).find((c) => c.type === "identifier" || c.type === "import_alias")?.text.replace(/^as\s+/, "") : undefined;
        out.imports.push({ module: id.text.replace(/\s+/g, ""), names: [], ...(alias ? { alias } : {}), ...(isWildcard ? { all: true as const } : {}), line: line(n) });
        return;
      }
      case "class_declaration":
      case "object_declaration": {
        const name = field(n, "name")?.text ?? child(n, "identifier", "type_identifier")?.text ?? "";
        const bs = bases(n);
        const iface = n.children.some((c) => c?.type === "interface");
        const cls: BaseSymbol = { name, type: iface ? "interface" : "class", line: line(n), end: end(n), ...(bs.length ? { bases: bs } : {}), annotations: annotations(n), fields: [] };
        out.symbols.push(cls);
        const scope2: Scope = { class: cls, symbol: name, inside: false };
        // Primary constructor: `val`/`var` are fields; the other parameters are locals of the class (used by `init`).
        for (const p of children(child(child(n, "primary_constructor"), "class_parameters")).filter((c) => c.type === "class_parameter")) {
          const id = child(p, "identifier", "simple_identifier")?.text;
          const t = typeOf(p)?.text;
          if (!id || !t) continue;
          if (p.children.some((c) => c?.type === "val" || c?.type === "var")) addField(cls, { name: id, type: utilType(t), line: line(p) });
          else local(name, id, t, p);
        }
        for (const c of children(n)) if (c.type === "class_body" || c.type === "enum_class_body") for (const m of children(c)) visit(m, scope2, false);
        return;
      }
      case "companion_object": {
        // What belongs to a companion belongs to the class: `A.make()` resolves against `A`.
        for (const c of children(child(n, "class_body"))) visit(c, scope, inError);
        return;
      }
      case "object_literal": {
        // `object : Runnable { override fun run() { … } }`: its functions belong to the symbol that creates it.
        for (const c of children(n)) visit(c, { ...scope, inside: true }, inError);
        return;
      }
      case "function_declaration": {
        const short0 = field(n, "name")?.text ?? child(n, "identifier", "simple_identifier")?.text ?? "";
        if (scope.inside) break;
        const inClass = scope.class !== null && scope.symbol === scope.class.name;
        const name = inClass ? `${scope.class!.name}.${short0}` : short0;
        const ps = params(child(n, "function_value_parameters"));
        out.symbols.push({ name, type: inClass ? "method" : "function", line: line(n), end: end(n), ...(inClass ? { class: scope.class!.name } : {}), annotations: annotations(n), params: ps });
        const body = child(n, "function_body");
        if (body) visit(body, { class: scope.class, symbol: name, inside: true }, false);
        return;
      }
      case "secondary_constructor": {
        for (const p of params(child(n, "function_value_parameters"))) if (p.type) local(scope.symbol, p.name, p.type, n);
        break;
      }
      case "property_declaration": {
        const v = child(n, "variable_declaration");
        const id = child(v, "identifier", "simple_identifier")?.text;
        const t = typeOf(v)?.text;
        const valueN = children(n).find((c) => c.type === "call_expression") ?? null;
        // What is created is more exact than what is declared (`val n: Notifier = EmailNotifier()`).
        const type = created(valueN) ?? t;
        if (id && type) {
          if (scope.class && scope.symbol === scope.class.name && !scope.inside) addField(scope.class, { name: id, type: utilType(type), line: line(n) });
          else local(scope.symbol, id, type, n);
        }
        break;
      }
      case "for_statement": {
        const v = child(n, "variable_declaration");
        const id = child(v, "identifier", "simple_identifier")?.text;
        const t = typeOf(v)?.text;
        if (id && t) local(scope.symbol, id, t, n);
        break;
      }
      case "catch_block":
        for (const c of children(n)) visit(c, scope, true);
        return;
      case "call_expression": {
        const l = called(n);
        if (l && !/^[A-Z]/.test(l.name)) {
          const assignedTo = assigned(n);
          const ll: BaseCall = { from: scope.symbol, line: line(n), end: end(n), receiver: l.receiver, name: l.name, args: argsOf(child(n, "value_arguments")), ...(inError ? { onFailure: true as const } : {}), text: short(n.text), ...(assignedTo ? { assignedTo } : {}) };
          out.calls.push(ll);
        }
        const error = handlesError(n, l);
        for (const c of children(n)) visit(c, scope, inError || (error && c.type === "annotated_lambda"));
        return;
      }
    }
    for (const c of children(n)) visit(c, scope, inError);
  };
  for (const c of children(root)) visit(c, { class: null, symbol: null, inside: false }, false);
  return out;
}

function addField(cls: BaseSymbol, c: BaseField) {
  const fields = (cls.fields ??= []);
  if (!fields.some((x) => x.name === c.name)) fields.push(c);
}
