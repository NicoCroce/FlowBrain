import { posix } from "node:path";
import type { Node } from "web-tree-sitter";
import { field, short, end, children, line, linesWithError, value } from "./common.js";
import { emptyBase, type FileBase, type BaseField, type BaseParameter, type BaseSymbol, type BaseValue } from "./types.js";

/**
 * Ruby base: classes and modules (with superclass and `include` as bases, and class-level DSL-style calls
 * —`before_action`, `has_many`, `queue_as`— as annotations), methods (`def x` → `Class.x`, `def self.x` → `Class.x`,
 * top-level → function), `require`/`require_relative`, fields created with `@x = X.new`, locals `x = X.new`, calls with
 * receiver (`@repo`, `User`, `self`) and arguments, calls without parentheses or arguments (a bare identifier that is
 * not a local variable) and the error path (`rescue` and the modifier `x rescue y`). File-level calls
 * (`config/routes.rb`) keep `from: null`, also inside `do … end` blocks.
 */

/** Class-level calls that bring in a module: they are also bases. */
const MIXINS = new Set(["include", "extend", "prepend"]);
/** Parents of an identifier that declare it (do not evaluate it). */
const DECLARE = new Set([
  "method_parameters",
  "lambda_parameters",
  "block_parameters",
  "optional_parameter",
  "keyword_parameter",
  "splat_parameter",
  "hash_splat_parameter",
  "block_parameter",
  "destructured_parameter",
  "exception_variable",
  "left_assignment_list",
  "destructured_left_assignment",
  "rest_assignment",
  "alias",
  "undef",
]);

/** The last segment of a constant (`ActiveRecord::Base` → `Base`). */
const shortName = (n: Node | null): string | null => (n ? (n.text.split("::").pop()?.trim() ?? null) : null);

/** The text of a string or a symbol without dynamic parts; otherwise null. */
function text(n: Node | null): string | null {
  if (!n) return null;
  if (n.type === "simple_symbol") return n.text.slice(1);
  if (n.type === "hash_key_symbol") return n.text;
  if (n.type === "string" || n.type === "delimited_symbol") {
    if (children(n).some((c) => c.type === "interpolation")) return null;
    return children(n)
      .filter((c) => c.type === "string_content" || c.type === "escape_sequence")
      .map((c) => c.text)
      .join("");
  }
  return null;
}

/**
 * `a.b.c`, `@x`, `User`, `Admin::User`, `self` as text, if it is a chain of names without arguments; otherwise null.
 */
function nameOf(n: Node | null): string | null {
  if (!n) return null;
  switch (n.type) {
    case "identifier":
    case "constant":
    case "instance_variable":
    case "class_variable":
    case "global_variable":
    case "self":
    case "scope_resolution":
      return n.text;
    case "call": {
      if (field(n, "arguments") || field(n, "block")) return null;
      const r = nameOf(field(n, "receiver"));
      const m = field(n, "method")?.text;
      return r && m ? `${r}.${m}` : null;
    }
  }
  return null;
}

/** The class of an `X.new(...)` (short name). */
function created(n: Node | null): string | null {
  if (n?.type !== "call" || field(n, "method")?.text !== "new") return null;
  const r = field(n, "receiver");
  return r && (r.type === "constant" || r.type === "scope_resolution") ? shortName(r) : null;
}

function valueOf(n: Node): BaseValue {
  if (n.type === "pair") {
    const k = field(n, "key");
    const v = field(n, "value");
    return { ...(v ? valueOf(v) : value(n.text)), key: text(k) ?? k?.text ?? "" };
  }
  const lit = text(n);
  if (lit !== null) return value(n.text, { literal: lit });
  const fresh = created(n);
  if (fresh) return value(n.text, { new: fresh });
  const name = nameOf(n);
  if (name) return value(n.text, { name });
  if (n.type === "hash") {
    const fields: Record<string, BaseValue> = {};
    for (const p of children(n).filter((c) => c.type === "pair")) {
      const k = field(p, "key");
      const v = field(p, "value");
      const kt = text(k) ?? k?.text;
      if (kt && v) fields[kt] = valueOf(v);
    }
    return value(n.text, { fields });
  }
  return value(n.text);
}

const argsOf = (list: Node | null): BaseValue[] => children(list).filter((a) => a.type !== "comment").map(valueOf);

function params(n: Node | null): BaseParameter[] {
  const out: BaseParameter[] = [];
  for (const p of children(n)) {
    const name = p.type === "identifier" ? p.text : (field(p, "name")?.text ?? null);
    if (name) out.push({ name });
  }
  return out;
}

/** The name that receives the value of a call: `x = f`, `@x = f`, `self.x = f`, `x ||= f`, `{ k: f }`. */
function assigned(n0: Node): string | null {
  // `x = f rescue g` and `x = (f)`: `x` receives the value of `f` (or, if it fails, that of `g`).
  let n = n0;
  let p = n.parent;
  while (p && (p.type === "rescue_modifier" || p.type === "parenthesized_statements")) {
    n = p;
    p = p.parent;
  }
  if ((p?.type === "assignment" || p?.type === "operator_assignment") && field(p, "right")?.id === n.id) {
    const leftNode = field(p, "left");
    if (!leftNode) return null;
    if (leftNode.type === "call") return field(leftNode, "method")?.text ?? null;
    return leftNode.type === "identifier" || leftNode.type === "instance_variable" || leftNode.type === "class_variable" || leftNode.type === "constant" ? leftNode.text.replace(/^@+/, "") : null;
  }
  if (p?.type === "pair" && field(p, "value")?.id === n.id) {
    const k = field(p, "key");
    return text(k) ?? k?.text ?? null;
  }
  return null;
}

interface Scope {
  class: BaseSymbol | null;
  symbol: string | null;
  /**
   * Local variables and parameters seen so far (in reading order): a bare identifier that is not among them is a call.
   */
  local: Set<string>;
}

export function readRuby(root: Node, path: string): FileBase {
  const out = emptyBase(path, "ruby");
  out.errors = linesWithError(root);

  const visitAll = (ns: Array<Node | null>, scope: Scope, inError: boolean) => {
    for (const c of ns) if (c) visit(c, scope, inError);
  };
  /** The identifiers declared by a parameter or multiple-assignment pattern. */
  const declare = (n: Node | null, scope: Scope) => {
    if (!n) return;
    if (n.type === "identifier") scope.local.add(n.text);
    else for (const c of children(n)) if (c.type !== "pair") declare(c.type === "optional_parameter" || c.type === "keyword_parameter" ? field(c, "name") : c, scope);
  };
  const rawCall = (n: Node, scope: Scope, inError: boolean, receiver: string | null, name: string, args: BaseValue[]) => {
    const assignedTo = assigned(n);
    out.calls.push({ from: scope.symbol, line: line(n), end: end(n), receiver, name, args, ...(inError ? { onFailure: true as const } : {}), text: short(n.text), ...(assignedTo ? { assignedTo } : {}) });
  };

  const visit = (n: Node, scope: Scope, inError: boolean): void => {
    switch (n.type) {
      case "class":
      case "module": {
        const name = shortName(field(n, "name")) ?? "";
        const sup = field(n, "superclass");
        const bases: string[] = [];
        const s = sup ? shortName(children(sup)[0] ?? null) : null;
        if (s) bases.push(s);
        const cls: BaseSymbol = { name, type: "class", line: line(n), end: end(n), annotations: [], fields: [] };
        const body = children(field(n, "body"));
        for (const c of body) {
          // Class-level calls without receiver (DSL): `before_action :x, only: [:create]`, `has_many :posts`, `include
          // M`.
          if (c.type !== "call" || field(c, "receiver")) continue;
          const m = field(c, "method")?.text;
          if (!m) continue;
          const args = argsOf(field(c, "arguments"));
          cls.annotations.push({ name: m, line: line(c), args });
          if (MIXINS.has(m)) for (const a of children(field(c, "arguments"))) if (a.type === "constant" || a.type === "scope_resolution") bases.push(shortName(a)!);
        }
        if (bases.length) cls.bases = bases;
        out.symbols.push(cls);
        visitAll(body, { class: cls, symbol: name, local: new Set() }, inError);
        return;
      }
      case "method":
      case "singleton_method": {
        const short0 = field(n, "name")?.text ?? "";
        // `def x` inside another method is part of it; `def self.x` and `def x` in a class or module are `Class.x`.
        const nested = scope.symbol !== null && scope.symbol !== scope.class?.name;
        const name = nested ? scope.symbol! : scope.class ? `${scope.class.name}.${short0}` : short0;
        const ps = params(field(n, "parameters"));
        if (!nested) out.symbols.push({ name, type: scope.class ? "method" : "function", line: line(n), end: end(n), ...(scope.class ? { class: scope.class.name } : {}), annotations: [], params: ps });
        const locals = new Set([...(nested ? scope.local : []), ...ps.map((p) => p.name)]);
        const body: Scope = { class: scope.class, symbol: name, local: locals };
        // The default values of parameters are also evaluated.
        for (const p of children(field(n, "parameters"))) visitAll([field(p, "value")], body, inError);
        visitAll(children(field(n, "body")), body, inError);
        return;
      }
      case "rescue":
        visitAll(children(n), scope, true);
        return;
      case "rescue_modifier":
        visitAll([field(n, "body")], scope, inError);
        visitAll([field(n, "handler")], scope, true);
        return;
      case "block":
      case "do_block":
      case "lambda": {
        declare(field(n, "parameters"), scope);
        visitAll(children(n).filter((c) => c.id !== field(n, "parameters")?.id), scope, inError);
        return;
      }
      case "exception_variable":
        declare(n, scope);
        return;
      case "for": {
        declare(field(n, "pattern"), scope);
        visitAll([field(n, "value"), field(n, "body")], scope, inError);
        return;
      }
      case "assignment":
      case "operator_assignment": {
        const leftNode = field(n, "left");
        const rightNode = field(n, "right");
        visitAll([rightNode], scope, inError);
        const fresh = created(rightNode);
        if (leftNode?.type === "instance_variable") {
          if (fresh && scope.class) addField(scope.class, { name: leftNode.text.slice(1), type: fresh, line: line(n) });
        } else if (leftNode?.type === "identifier") {
          scope.local.add(leftNode.text);
          if (fresh) out.local.push({ from: scope.symbol, name: leftNode.text, type: fresh, line: line(n) });
        } else if (leftNode?.type === "left_assignment_list") declare(leftNode, scope);
        else if (leftNode?.type === "call") {
          // `self.table_name = "x"`, `user.name = x`: a setter, not a call; its receiver is evaluated.
          const r = field(leftNode, "receiver");
          if (r && r.type !== "self") visitAll([r], scope, inError);
        } else visitAll([leftNode], scope, inError);
        return;
      }
      case "call": {
        const r = field(n, "receiver");
        const m = field(n, "method");
        const list = field(n, "arguments");
        const name = m?.text;
        if (!r && (name === "require" || name === "require_relative")) {
          const arg = text(children(list)[0] ?? null);
          if (arg !== null) {
            const module = name === "require_relative" ? posix.normalize(posix.join(posix.dirname(path), arg)).replace(/\.rb$/, "") : arg;
            out.imports.push({ module, names: [], line: line(n) });
            return;
          }
        }
        // `X.new(...)` is not a call (like `new X()` in C#): it stays as `new` in an argument or a local.
        if (name && !created(n)) rawCall(n, scope, inError, r ? (nameOf(r) ?? short(r.text)) : null, name, argsOf(list));
        visitAll([r, list, field(n, "block")], scope, inError);
        return;
      }
      case "identifier": {
        // A bare identifier that is not a local variable is a call to an own method without parentheses.
        const p = n.parent;
        if (p && DECLARE.has(p.type)) return;
        if (!scope.local.has(n.text)) rawCall(n, scope, inError, null, n.text, []);
        return;
      }
    }
    visitAll(children(n), scope, inError);
  };
  visitAll(children(root), { class: null, symbol: null, local: new Set() }, false);
  return out;
}

function addField(cls: BaseSymbol, c: BaseField) {
  const fields = (cls.fields ??= []);
  if (!fields.some((x) => x.name === c.name)) fields.push(c);
}
