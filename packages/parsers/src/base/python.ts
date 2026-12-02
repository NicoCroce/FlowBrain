import type { Node } from "web-tree-sitter";
import { field, short, end, children, line, linesWithError, utilType, value } from "./common.js";
import { emptyBase, type BaseAnnotation, type FileBase, type BaseField, type BaseParameter, type BaseSymbol, type BaseValue } from "./types.js";

/**
 * Python base: classes (with bases and decorators), functions and methods (with typed parameters), imports, calls with
 * their receiver and arguments, class fields (annotated, received in `__init__` or created with `X()`), locals created
 * with `X()` and the error path (`except`).
 */

function text(n: Node | null): string | null {
  if (!n || n.type !== "string") return null;
  if (children(n).some((c) => c.type === "interpolation")) return null;
  return children(n)
    .filter((c) => c.type === "string_content" || c.type === "escape_sequence")
    .map((c) => c.text)
    .join("");
}

/** `a.b.c` as text, if it is a chain of identifiers; otherwise null. */
function nameOf(n: Node | null): string | null {
  if (!n) return null;
  if (n.type === "identifier") return n.text;
  if (n.type === "attribute") {
    const o = nameOf(field(n, "object"));
    const a = field(n, "attribute")?.text;
    return o && a ? `${o}.${a}` : null;
  }
  return null;
}

/** The class that an expression `X(...)` or `mod.X(...)` creates, if its name starts with a capital letter. */
function created(n: Node | null): string | null {
  if (n?.type !== "call") return null;
  const f = nameOf(field(n, "function"));
  const last = f?.split(".").pop();
  return last && /^[A-Z]/.test(last) ? last : null;
}

function valueOf(n: Node): BaseValue {
  if (n.type === "keyword_argument") {
    const v = field(n, "value");
    return { ...(v ? valueOf(v) : value(n.text)), key: field(n, "name")?.text ?? "" };
  }
  const lit = text(n);
  if (lit !== null) return value(n.text, { literal: lit });
  const fresh = created(n);
  if (fresh) return value(n.text, { new: fresh });
  const name = nameOf(n);
  if (name) return value(n.text, { name });
  if (n.type === "dictionary") {
    const fields: Record<string, BaseValue> = {};
    for (const p of children(n).filter((c) => c.type === "pair")) {
      const k = text(field(p, "key")) ?? field(p, "key")?.text;
      const v = field(p, "value");
      if (k && v) fields[k] = valueOf(v);
    }
    return value(n.text, { fields });
  }
  return value(n.text);
}

const argsOf = (list: Node | null): BaseValue[] => children(list).filter((a) => a.type !== "comment").map(valueOf);

function decorators(n: Node): BaseAnnotation[] {
  if (n.parent?.type !== "decorated_definition") return [];
  return children(n.parent)
    .filter((d) => d.type === "decorator")
    .map((d) => {
      const e = children(d)[0];
      if (e?.type === "call") return { name: nameOf(field(e, "function")) ?? short(field(e, "function")?.text ?? e.text), line: line(d), args: argsOf(field(e, "arguments")) };
      return { name: nameOf(e ?? null) ?? short(e?.text ?? ""), line: line(d), args: [] };
    });
}

function params(n: Node | null): BaseParameter[] {
  const out: BaseParameter[] = [];
  for (const p of children(n)) {
    if (p.type === "identifier") out.push({ name: p.text });
    else if (p.type === "typed_parameter") {
      const id = children(p).find((c) => c.type === "identifier");
      const t = field(p, "type");
      if (id) out.push({ name: id.text, ...(t ? { type: t.text } : {}) });
    } else if (p.type === "default_parameter" || p.type === "typed_default_parameter") {
      const name = field(p, "name")?.text;
      const t = field(p, "type");
      // `repo: Repo = Depends(get_repo)`: the type says what it is; without a type, what is created by default.
      const v = field(p, "value");
      const type = t?.text ?? created(v) ?? undefined;
      if (name) out.push({ name, ...(type ? { type } : {}) });
    }
  }
  return out;
}

interface Scope {
  class: BaseSymbol | null;
  symbol: string | null;
  params: Map<string, string>;
}

export function readPython(root: Node, path: string): FileBase {
  const out = emptyBase(path, "python");
  out.errors = linesWithError(root);

  const visit = (n: Node, scope: Scope, inError: boolean) => {
    switch (n.type) {
      case "import_statement": {
        for (const c of children(n)) {
          if (c.type === "dotted_name") out.imports.push({ module: c.text, names: [], alias: c.text, line: line(n) });
          else if (c.type === "aliased_import") out.imports.push({ module: field(c, "name")?.text ?? "", names: [], alias: field(c, "alias")?.text ?? "", line: line(n) });
        }
        return;
      }
      case "import_from_statement": {
        const module = field(n, "module_name")?.text ?? "";
        const names: Array<{ name: string; alias: string }> = [];
        let whole = false;
        for (const c of children(n)) {
          if (c === field(n, "module_name")) continue;
          if (c.type === "dotted_name") names.push({ name: c.text, alias: c.text });
          else if (c.type === "aliased_import") names.push({ name: field(c, "name")?.text ?? "", alias: field(c, "alias")?.text ?? "" });
          else if (c.type === "wildcard_import") whole = true;
        }
        out.imports.push({ module, names, ...(whole ? { all: true as const } : {}), line: line(n) });
        return;
      }
      case "class_definition": {
        const name = field(n, "name")?.text ?? "";
        const bases = children(field(n, "superclasses"))
          .filter((b) => b.type !== "keyword_argument")
          .map((b) => (nameOf(b) ?? b.text).split(".").pop()!)
          .filter(Boolean);
        const start = n.parent?.type === "decorated_definition" ? n.parent : n;
        const cls: BaseSymbol = { name, type: /^(Protocol|ABC|Interface)$/.test(bases[0] ?? "") && bases.length === 1 ? "interface" : "class", line: line(start), end: end(n), ...(bases.length ? { bases } : {}), annotations: decorators(n), fields: [] };
        out.symbols.push(cls);
        for (const c of children(field(n, "body"))) visit(c, { class: cls, symbol: name, params: new Map() }, inError);
        return;
      }
      case "function_definition": {
        const short0 = field(n, "name")?.text ?? "";
        // In a class body it is a method; in the file, a function; inside another function, it is part of it.
        const inClass = scope.class !== null && scope.symbol === scope.class.name;
        const nested = !inClass && scope.symbol !== null;
        const name = inClass ? `${scope.class!.name}.${short0}` : nested ? scope.symbol! : short0;
        const ps = params(field(n, "parameters"));
        const start = n.parent?.type === "decorated_definition" ? n.parent : n;
        // A nested function is not a symbol of its own: what it calls belongs to the one that contains it.
        if (!nested) {
          out.symbols.push({ name, type: inClass ? "method" : "function", line: line(start), end: end(n), ...(inClass ? { class: scope.class!.name } : {}), annotations: decorators(n), params: ps });
        }
        const map = new Map(nested ? scope.params : []);
        for (const p of ps) if (p.type) map.set(p.name, p.type);
        const body: Scope = { class: scope.class, symbol: name, params: map };
        for (const c of children(field(n, "body"))) visit(c, body, inError);
        return;
      }
      case "except_clause":
      case "except_group_clause":
        for (const c of children(n)) visit(c, scope, true);
        return;
      case "assignment": {
        const leftNode = field(n, "left");
        const rightNode = field(n, "right");
        const declType = field(n, "type")?.text;
        const fresh = created(rightNode);
        const leftName = nameOf(leftNode);
        // `self.repo = UserRepo()`, `self.repo: Repo = repo`, `self.repo = repo` (typed parameter) → field of the
        // class.
        if (scope.class && leftName?.startsWith("self.") && leftName.split(".").length === 2) {
          const type = declType ?? fresh ?? (rightNode?.type === "identifier" ? scope.params.get(rightNode.text) : undefined);
          if (type) addField(scope.class, { name: leftName.slice(5), type: utilType(type), line: line(n) });
        } else if (scope.class && scope.symbol === scope.class.name && leftNode?.type === "identifier" && (declType || fresh)) {
          // Annotated class attribute (`repo: UserRepo`) or created one (`repo = UserRepo()`).
          addField(scope.class, { name: leftNode.text, type: utilType(declType ?? fresh!), line: line(n) });
        } else if (leftNode?.type === "identifier" && (declType || fresh)) {
          out.local.push({ from: scope.symbol, name: leftNode.text, type: utilType(declType ?? fresh!), line: line(n) });
        }
        break;
      }
      case "call": {
        const f = field(n, "function");
        let receiver: string | null = null;
        let name: string | null = null;
        if (f?.type === "identifier") name = f.text;
        else if (f?.type === "attribute") {
          name = field(f, "attribute")?.text ?? null;
          const o = field(f, "object");
          receiver = o ? (nameOf(o) ?? short(o.text)) : null;
        }
        const assignedTo = assigned(n);
        if (name) out.calls.push({ from: scope.symbol, line: line(n), end: end(n), receiver, name, args: argsOf(field(n, "arguments")), ...(inError ? { onFailure: true as const } : {}), text: short(n.text), ...(assignedTo ? { assignedTo } : {}) });
        break;
      }
    }
    for (const c of children(n)) visit(c, scope, inError);
  };
  for (const c of children(root)) visit(c, { class: null, symbol: null, params: new Map() }, false);
  return out;
}

/** The name that receives the value of a call: `x = f()`, `self.x = f()`, `{"x": f()}`, not `f(x=g())`. */
function assigned(n: Node): string | null {
  const p = n.parent;
  if (p?.type === "assignment" && field(p, "right")?.id === n.id) {
    const leftNode = nameOf(field(p, "left"));
    return leftNode ? leftNode.split(".").pop()! : null;
  }
  if (p?.type === "pair" && field(p, "value")?.id === n.id) {
    const k = field(p, "key");
    return text(k) ?? k?.text ?? null;
  }
  return null;
}

function addField(cls: BaseSymbol, c: BaseField) {
  const fields = (cls.fields ??= []);
  if (!fields.some((x) => x.name === c.name)) fields.push(c);
}
