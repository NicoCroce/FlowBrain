import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Node } from "web-tree-sitter";
import { getParser } from "../php-parser.js";
import type { SourceRepo } from "../types.js";
import { field, short, end, children, line, linesWithError, utilType, value } from "./common.js";
import { emptyBase, type BaseAnnotation, type FileBase, type BaseField, type BaseParameter, type BaseSymbol, type BaseValue } from "./types.js";

/**
 * PHP base (dec. 284). It does not replace `php-parser.ts`, which keeps giving the index's symbols and invocations: it
 * is used by the project profile rules, which need the raw facts. Symbols carry the same names php-parser gives
 * (`Class.method`, `function`, `Class`). Reads classes, interfaces and traits (with bases, PHP 8 attributes and
 * docblock annotations), methods and functions with typed parameters, fields (typed properties, promoted constructor
 * parameters and `$this->x = new X()` / `$this->x = $param`), the namespace, the `use`s, calls with their normalized
 * receiver (`$this->repo` → `this.repo`, `self::`/`static::` → `self`), their arguments, the error path (`catch`) and
 * which name receives what they return.
 */

/** Last segment of a namespaced name: `\App\Models\User` → `User`. */
const last = (s: string) => s.replace(/^\\/, "").split("\\").pop() ?? s;
const withoutSlash = (s: string) => s.replace(/^\\/, "");

/** The text of a string without dynamic parts (`'x'`, `"x"` without `$`); if it is not one, null. */
function text(n: Node | null | undefined): string | null {
  if (!n || (n.type !== "string" && n.type !== "encapsed_string")) return null;
  if (children(n).some((c) => c.type !== "string_content" && c.type !== "escape_sequence")) return null;
  return children(n)
    .map((c) => c.text)
    .join("");
}

/**
 * `$this->a->b` → `this.a.b`, `$x` → `x`, `self::$y` → `self.y`, `Foo` → `Foo`; if it is not a chain of names, null.
 */
function nameOf(n: Node | null | undefined): string | null {
  if (!n) return null;
  switch (n.type) {
    case "variable_name":
      return n.text.replace(/^\$/, "");
    case "name":
      return n.text;
    case "qualified_name":
      return last(n.text);
    case "relative_scope":
      return n.text === "parent" ? "parent" : "self";
    case "member_access_expression":
    case "nullsafe_member_access_expression": {
      const o = nameOf(field(n, "object"));
      const a = field(n, "name");
      return o && a?.type === "name" ? `${o}.${a.text}` : null;
    }
    case "scoped_property_access_expression": {
      const o = nameOf(field(n, "scope"));
      const a = nameOf(field(n, "name"));
      return o && a ? `${o}.${a}` : null;
    }
    case "class_constant_access_expression": {
      const [c, k] = children(n);
      const o = nameOf(c);
      if (o && k?.text === "class") return o;
      return o && k ? `${o}.${k.text}` : null;
    }
    default:
      return null;
  }
}

/** The class of a `new X(...)` (short name); if it is not one, null. */
function created(n: Node | null | undefined): string | null {
  if (n?.type !== "object_creation_expression") return null;
  const c = children(n)[0];
  return c && (c.type === "name" || c.type === "qualified_name") ? last(c.text) : null;
}

/** An array element is `key => value` if it has the arrow among its children. */
const withKey = (e: Node) => e.children.some((c) => c?.type === "=>");

function valueOf(n: Node): BaseValue {
  if (n.type === "argument") {
    const nm = field(n, "name");
    const v = children(n).find((c) => c.id !== nm?.id);
    const base = v ? valueOf(v) : value(n.text);
    return nm ? { ...base, key: nm.text } : base;
  }
  const lit = text(n);
  if (lit !== null) return value(n.text, { literal: lit });
  const fresh = created(n);
  if (fresh) return value(n.text, { new: fresh });
  const name = nameOf(n);
  if (name) return value(n.text, { name });
  if (n.type === "array_creation_expression") {
    const elems = children(n).filter((c) => c.type === "array_element_initializer");
    // Only a literal associative array has fields; a list (`[Ctrl::class, 'show']`) keeps its text.
    if (elems.length && elems.every(withKey)) {
      const fields: Record<string, BaseValue> = {};
      for (const e of elems) {
        const [k, v] = children(e);
        const key = text(k) ?? k?.text;
        if (key && v) fields[key] = valueOf(v);
      }
      return value(n.text, { fields });
    }
  }
  return value(n.text);
}

const argsOf = (list: Node | null): BaseValue[] => children(list).filter((a) => a.type !== "comment").map(valueOf);

/** PHP 8 attributes (`#[Route('/x', methods: ['GET'])]`) from the `attributes` field of a declaration. */
function attributes(n: Node): BaseAnnotation[] {
  const out: BaseAnnotation[] = [];
  for (const list of children(field(n, "attributes"))) {
    for (const a of list.descendantsOfType("attribute").filter(Boolean) as Node[]) {
      const nm = children(a).find((c) => c.type === "name" || c.type === "qualified_name");
      if (!nm) continue;
      out.push({ name: withoutSlash(nm.text), line: line(a), args: argsOf(field(a, "parameters")) });
    }
  }
  return out;
}

/** The balanced parentheses that start at `i` (`s[i] === "("`): their content, or null if they do not close. */
function insideParens(s: string, i: number): string | null {
  let depth = 0;
  let quote: string | null = null;
  for (let j = i; j < s.length; j++) {
    const c = s[j]!;
    if (quote) {
      if (c === "\\") j++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    else if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return s.slice(i + 1, j);
  }
  return null;
}

/**
 * Docblock annotations (`@Route("/x", methods={"GET"})`, `@ORM\Column(type="string")`): those that start with a capital
 * letter (Doctrine/Symfony ones; not `@param`, `@return`). The first unnamed string stays as a literal argument and
 * each `key="value"` or `key={...}` as a named argument; the rest is not decomposed.
 */
function annotationsDoc(n: Node): BaseAnnotation[] {
  const prev = n.previousNamedSibling;
  if (prev?.type !== "comment" || !prev.text.startsWith("/**")) return [];
  // The docblock has to stick to the declaration: between its end and the start, nothing but whitespace.
  if (prev.endPosition.row < n.startPosition.row - 1) return [];
  const out: BaseAnnotation[] = [];
  const s = prev.text;
  const re = /@([A-Z][\w\\]*)/g;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const name = m[1]!;
    const docLine = prev.startPosition.row + 1 + (s.slice(0, m.index).match(/\n/g)?.length ?? 0);
    const fromCommit = m.index + m[0].length;
    const inside = s[fromCommit] === "(" ? insideParens(s, fromCommit) : null;
    const args: BaseValue[] = [];
    if (inside !== null) {
      const clean = inside.replace(/\n\s*\*\s?/g, " ").trim();
      const firstName = /^\s*("([^"]*)"|'([^']*)')/.exec(clean);
      if (firstName) args.push(value(firstName[1]!, { literal: firstName[2] ?? firstName[3] ?? "" }));
      const reKey = /(\w+)\s*=\s*("([^"]*)"|'([^']*)'|\{[^}]*\}|[\w\\.:]+)/g;
      for (let k = reKey.exec(clean); k; k = reKey.exec(clean)) {
        const lit = k[3] ?? k[4];
        args.push(value(k[2]!, { key: k[1]!, ...(lit !== undefined ? { literal: lit } : {}) }));
      }
      if (!args.length && clean) args.push(value(clean));
      re.lastIndex = fromCommit + inside.length + 2;
    }
    out.push({ name, line: docLine, args });
  }
  return out;
}

/** A written type, cleaned for resolving: `?\App\Cache` → `Cache`, `null|Repo` → `Repo`. */
function phpType(t: string): string {
  const parts = t
    .replace(/^\?/, "")
    .split("|")
    .map((x) => x.trim())
    .filter((x) => x && x.toLowerCase() !== "null");
  return utilType(last(parts[0] ?? t));
}

function params(n: Node | null): BaseParameter[] {
  const out: BaseParameter[] = [];
  for (const p of children(n)) {
    if (!/_parameter$/.test(p.type)) continue;
    const nm = field(p, "name")?.text.replace(/^\$/, "");
    const t = field(p, "type");
    if (nm) out.push({ name: nm, ...(t ? { type: withoutSlash(t.text) } : {}) });
  }
  return out;
}

function addField(cls: BaseSymbol, c: BaseField) {
  const fields = (cls.fields ??= []);
  if (!fields.some((x) => x.name === c.name)) fields.push(c);
}

/** The name that receives the value of a call: `$x = f()`, `$this->x = f()`, `['k' => f()]`. */
function assigned(n: Node): string | null {
  const p = n.parent;
  if (p?.type === "assignment_expression" && field(p, "right")?.id === n.id) {
    const leftNode = nameOf(field(p, "left"));
    return leftNode ? leftNode.split(".").pop()! : null;
  }
  if (p?.type === "array_element_initializer" && withKey(p)) {
    const [k, v] = children(p);
    if (v?.id === n.id) return text(k) ?? k?.text ?? null;
  }
  return null;
}

const CALLS = new Set(["member_call_expression", "nullsafe_member_call_expression", "scoped_call_expression", "function_call_expression"]);

interface Scope {
  class: BaseSymbol | null;
  symbol: string | null;
  params: Map<string, string>;
}

export function readPhp(root: Node, path: string): FileBase {
  const out = emptyBase(path, "php");
  out.errors = linesWithError(root);

  const visit = (n: Node, scope: Scope, inError: boolean) => {
    switch (n.type) {
      case "namespace_definition": {
        const nm = field(n, "name")?.text;
        if (nm && out.module === undefined) out.module = withoutSlash(nm);
        break;
      }
      case "namespace_use_declaration": {
        // `use A\B\C;`, `use A\B\C as D;`, `use A\B\{C, D as E};` (and `use function`/`use const`).
        const group = field(n, "body");
        const prefix = group ? children(n).find((c) => c.type === "namespace_name")?.text : undefined;
        const clauses = group ? children(group) : children(n);
        for (const c of clauses.filter((x) => x.type === "namespace_use_clause")) {
          const seqNode = field(c, "alias");
          const nm = children(c).find((x) => x.id !== seqNode?.id && (x.type === "qualified_name" || x.type === "name" || x.type === "namespace_name"));
          if (!nm) continue;
          const module = withoutSlash(prefix ? `${prefix}\\${nm.text}` : nm.text);
          out.imports.push({ module, names: [], alias: seqNode?.text ?? last(module), line: line(c) });
        }
        return;
      }
      case "class_declaration":
      case "interface_declaration":
      case "trait_declaration":
      case "enum_declaration": {
        const name = field(n, "name")?.text ?? "";
        const extendsName = children(n).filter((c) => c.type === "base_clause" || c.type === "class_interface_clause");
        const bases = extendsName.flatMap((c) => children(c).filter((x) => x.type === "name" || x.type === "qualified_name").map((x) => last(x.text)));
        const cls: BaseSymbol = {
          name,
          type: n.type === "interface_declaration" ? "interface" : "class",
          line: line(n),
          end: end(n),
          ...(bases.length ? { bases } : {}),
          annotations: [...attributes(n), ...annotationsDoc(n)],
          fields: [],
        };
        out.symbols.push(cls);
        for (const c of children(field(n, "body"))) visit(c, { class: cls, symbol: name, params: new Map() }, inError);
        return;
      }
      case "property_declaration": {
        const t = field(n, "type");
        if (scope.class && t) {
          for (const e of children(n).filter((c) => c.type === "property_element")) {
            const nm = field(e, "name")?.text.replace(/^\$/, "");
            if (nm) addField(scope.class, { name: nm, type: phpType(t.text), line: line(e) });
          }
        }
        break;
      }
      case "method_declaration":
      case "function_definition": {
        const short0 = field(n, "name")?.text ?? "";
        const inClass = n.type === "method_declaration" && scope.class !== null;
        const name = inClass ? `${scope.class!.name}.${short0}` : short0;
        const paramsNode = field(n, "parameters");
        const ps = params(paramsNode);
        out.symbols.push({
          name,
          type: inClass ? "method" : "function",
          line: line(n),
          end: end(n),
          ...(inClass ? { class: scope.class!.name } : {}),
          annotations: [...attributes(n), ...annotationsDoc(n)],
          params: ps,
        });
        // Promoted constructor parameters (`private UserRepository $repo`): fields of the class.
        if (inClass && short0 === "__construct") {
          for (const p of children(paramsNode).filter((x) => x.type === "property_promotion_parameter")) {
            const nm = field(p, "name")?.text.replace(/^\$/, "");
            const t = field(p, "type");
            if (nm && t) addField(scope.class!, { name: nm, type: phpType(t.text), line: line(p) });
          }
        }
        const map = new Map<string, string>();
        for (const p of ps) if (p.type) map.set(p.name, p.type);
        const body: Scope = { class: inClass ? scope.class : null, symbol: name, params: map };
        for (const c of children(field(n, "body"))) visit(c, body, inError);
        return;
      }
      case "catch_clause": {
        const body = field(n, "body");
        for (const c of children(n)) visit(c, scope, inError || c.id === body?.id);
        return;
      }
      case "assignment_expression": {
        const leftNode = field(n, "left");
        const rightNode = field(n, "right");
        const fresh = created(rightNode);
        const leftName = nameOf(leftNode);
        // `$this->repo = new Repo()` or `$this->repo = $repo` (typed parameter) → field of the class.
        if (scope.class && leftName?.startsWith("this.") && leftName.split(".").length === 2) {
          const type = fresh ?? (rightNode?.type === "variable_name" ? scope.params.get(rightNode.text.replace(/^\$/, "")) : undefined);
          if (type) addField(scope.class, { name: leftName.slice(5), type: phpType(type), line: line(n) });
        } else if (leftNode?.type === "variable_name" && fresh) {
          out.local.push({ from: scope.symbol, name: leftNode.text.replace(/^\$/, ""), type: fresh, line: line(n) });
        }
        break;
      }
    }
    if (CALLS.has(n.type)) {
      let receiver: string | null = null;
      let name: string | null = null;
      if (n.type === "function_call_expression") {
        const f = field(n, "function");
        name = f ? (nameOf(f) ?? null) : null;
      } else {
        const nm = field(n, "name");
        name = nm ? nm.text.replace(/^\$/, "") : null;
        const o = n.type === "scoped_call_expression" ? field(n, "scope") : field(n, "object");
        receiver = o ? (nameOf(o) ?? short(o.text)) : null;
      }
      const assignedTo = assigned(n);
      if (name) {
        out.calls.push({
          from: scope.symbol,
          line: line(n),
          end: end(n),
          receiver,
          name,
          args: argsOf(field(n, "arguments")),
          ...(inError ? { onFailure: true as const } : {}),
          text: short(n.text),
          ...(assignedTo ? { assignedTo } : {}),
        });
      }
    }
    for (const c of children(n)) visit(c, scope, inError);
  };
  for (const c of children(root)) visit(c, { class: null, symbol: null, params: new Map() }, false);
  return out;
}

/** Reads the base of the `.php` files of a repo (or of those that pass `filter`), with the grammar php-parser loads. */
export async function readBasePhp(repo: SourceRepo, filter: (path: string) => boolean = () => true): Promise<FileBase[]> {
  const files = repo.files.filter((a) => a.endsWith(".php") && filter(a));
  if (!files.length) return [];
  const parser = await getParser();
  const out: FileBase[] = [];
  for (const path of files) {
    let src: string;
    try {
      src = readFileSync(join(repo.root, path), "utf8");
    } catch {
      continue;
    }
    const tree = parser.parse(src);
    if (!tree) continue;
    out.push(readPhp(tree.rootNode, path));
    tree.delete();
  }
  return out;
}
