import { readText } from "./read-text.js";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Language, Parser as TSParser, type Node } from "web-tree-sitter";
import { normalizePath } from "@flowbrain/core";
import { analyzeUrl, type Part } from "./url.js";
import { readCrontabs, cronPath } from "./entrypoints.js";
import { emptyExtraction, packageOf, type Extraction, type Shape, type Binding, type Parser, type SourceRepo, type Symbol } from "./types.js";

/**
 * php-parser: tree-sitter-php (WASM, no native binaries). Extracts:
 * - Laravel routes (`routes/*.php`, `Route::prefix()->group()`, `[Ctrl::class, 'm']` and `'Ctrl@m'`) and Symfony routes
 *   (`#[Route]` attributes and `@Route` annotations in docblocks, with class prefix);
 * - request types (FormRequest → shape from `rules()`) and response types (return type; JsonResource → keys of
 *   `toArray()`);
 * - HTTP calls: the `Http::` facade, Guzzle-like clients with an absolute URL, `->request('POST', url)` and
 *   `curl_init(url)`;
 * - Eloquent models (`$table` or name by convention) and Doctrine entities (`Entity`/`Table`), with their accesses;
 * - non-HTTP entries: `CRON` (Laravel's schedule, Symfony Scheduler, crontab), `COMMAND` (Symfony and Laravel console),
 *   `QUEUE` (Symfony Messenger, `ShouldQueue` jobs) and `EVENT` (Laravel listeners, `#[AsEventListener]`).
 */

const METHODS = ["get", "post", "put", "patch", "delete", "options"];
const WITHOUT_TYPE = new Set(["JsonResponse", "Response", "RedirectResponse", "mixed", "void", "array", "ResponseInterface", "Responsable", "View", "string", "int", "bool"]);
const ELOQUENT_READ = new Set(["where", "whereIn", "find", "findOrFail", "first", "firstWhere", "all", "get", "query", "paginate", "count", "pluck", "with", "latest", "oldest"]);
const ELOQUENT_WRITE = new Set(["create", "insert", "update", "updateOrCreate", "firstOrCreate", "upsert", "destroy", "forceCreate"]);
/** Methods that, at the end of an Eloquent chain starting with a filter, write. */
const WRITE_CHAIN = new Set(["increment", "decrement", "delete", "forceDelete", "restore", "touch", "updateQuietly", "incrementEach", "decrementEach"]);
const BASES_MODEL = new Set(["Model", "Authenticatable", "Pivot"]);

/**
 * The call `n` only happens on the error path of the `top` method (`on_failure`): inside the block of a `catch`, or of
 * the function passed to a promise's `->otherwise(…)` / `->catch(…)` (Guzzle, ReactPHP). The `try` and the `finally`
 * belong to the flow.
 */
function inErrorPath(n: Node, cap: Node): boolean {
  for (let h: Node = n, p = n.parent; p && h.id !== cap.id; h = p, p = p.parent) {
    if (p.type === "catch_clause" && p.childForFieldName("body")?.id === h.id) return true;
    if ((p.type === "member_call_expression" || p.type === "nullsafe_member_call_expression") && p.childForFieldName("arguments")?.id === h.id && /^(otherwise|catch)$/.test(p.childForFieldName("name")?.text ?? "")) return true;
  }
  return false;
}

let parserReady: Promise<TSParser> | null = null;
/** Initializes tree-sitter WASM only once per process. */
export function getParser(): Promise<TSParser> {
  parserReady ??= (async () => {
    const req = createRequire(import.meta.url);
    await TSParser.init();
    // The published package brings the grammar next to the bundle (dist/), so it does not install tree-sitter-php,
    // which compiles a native binary on install. In development it is taken from the package.
    const along = join(dirname(fileURLToPath(import.meta.url)), "tree-sitter-php.wasm");
    const php = await Language.load(existsSync(along) ? along : req.resolve("tree-sitter-php/tree-sitter-php.wasm"));
    const p = new TSParser();
    p.setLanguage(php);
    return p;
  })();
  return parserReady;
}

export const phpParser: Parser = {
  name: "php-parser",
  detect: (repo) => repo.files.some((a) => a.endsWith(".php")),
  extract: async (repo, progress) => extract(repo, await getParser(), progress),
};

// ---------- tree helpers ----------

const children = (n: Node | null | undefined): Node[] => (n ? (n.namedChildren.filter(Boolean) as Node[]) : []);
const field = (n: Node | null | undefined, f: string): Node | null => n?.childForFieldName(f) ?? null;
const last = (s: string) => s.replace(/^\\/, "").split("\\").pop() ?? s;
const line = (n: Node) => n.startPosition.row + 1;
const argsList = (call: Node): Node | null => field(call, "arguments") ?? field(call, "parameters");
const args = (call: Node): Node[] =>
  children(argsList(call)).map((a) => (a.type === "argument" ? (children(a).find((x) => x.type !== "name") ?? a) : a));
const namedArg = (call: Node, name: string): Node | null => {
  for (const a of children(argsList(call))) {
    const n = field(a, "name");
    if (a.type === "argument" && n?.text === name) return children(a).find((x) => x !== n && x.type !== "name") ?? null;
  }
  return null;
};

function stringText(n: Node | null | undefined): string | null {
  if (!n) return null;
  if (n.type === "string" || n.type === "encapsed_string") {
    if (children(n).some((c) => c.type !== "string_content" && c.type !== "escape_sequence")) return null;
    return children(n)
      .map((c) => c.text)
      .join("");
  }
  return null;
}

function evaluate(n: Node | null | undefined): Part[] {
  if (!n) return [];
  switch (n.type) {
    case "string":
      return [{ lit: stringText(n) ?? "" }];
    case "encapsed_string":
      return children(n).map((c) => (c.type === "string_content" ? { lit: c.text } : { din: c.text }));
    case "parenthesized_expression":
      return evaluate(children(n)[0]);
    case "binary_expression":
      if (field(n, "operator")?.text === ".") return [...evaluate(field(n, "left")), ...evaluate(field(n, "right"))];
      return [{ din: n.text }];
    case "function_call_expression": {
      const f = field(n, "function")?.text;
      const a = stringText(args(n)[0]);
      if ((f === "env" || f === "getenv") && a) return [{ din: `env:${a}` }];
      if (f === "config" && a) return [{ din: `config:${a}` }];
      return [{ din: n.text }];
    }
    default:
      return [{ din: n.text }];
  }
}

/** Root of a chain `A::x()->y()->z()`. */
function rootChain(n: Node): Node {
  let x = n;
  for (;;) {
    const o = x.type === "member_call_expression" ? field(x, "object") : null;
    if (!o) return x;
    x = o;
  }
}

interface Method {
  name: string;
  line: number;
  params: Array<string | null>;
  return: string | null;
  node: Node;
}
interface Class {
  name: string;
  extends: string | null;
  file: string;
  line: number;
  methods: Map<string, Method>;
  table: string | null;
  doc: string;
  node: Node;
}

const typeOf = (n: Node | null): string | null => (n ? last(n.text.replace(/^\?/, "")) : null);
const docblock = (n: Node): string => {
  const prev = n.previousNamedSibling;
  return prev?.type === "comment" ? prev.text : "";
};
const attributes = (n: Node): Node[] => children(field(n, "attributes")).flatMap((l) => l.descendantsOfType("attribute").filter(Boolean) as Node[]);
const attribute = (n: Node, name: string): Node | null => attributes(n).find((a) => last(children(a)[0]?.text ?? "") === name) ?? null;
/** Class instantiated by a direct `new X()` or assigned to the variable inside the function that contains `from`. */
function createdClass(fromCommit: Node, arg: Node | undefined): string | null {
  if (!arg) return null;
  const fresh = (n: Node | null | undefined) => (n?.type === "object_creation_expression" ? last(children(n)[0]?.text ?? "") : null);
  if (arg.type === "object_creation_expression") return fresh(arg);
  if (arg.type !== "variable_name") return null;
  let f: Node | null = fromCommit.parent;
  while (f && !["method_declaration", "function_definition", "anonymous_function", "arrow_function"].includes(f.type)) f = f.parent;
  let cls: string | null = null;
  for (const a of (f ?? fromCommit).descendantsOfType("assignment_expression").filter(Boolean) as Node[]) {
    if (a.startIndex > fromCommit.startIndex) break;
    if (field(a, "left")?.text === arg.text) cls = fresh(field(a, "right")) ?? cls;
  }
  return cls;
}
const snakePlural =(s: string) => s.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase() + "s";

function extract(repo: SourceRepo, parser: TSParser, progress?: (fraction: number) => void): Extraction {
  const out = emptyExtraction("php-parser");
  const trees: Array<{ file: string; root: Node }> = [];
  const php = repo.files.filter((a) => a.endsWith(".php"));
  // Parsing each file is the part that grows with the repo: it counts as half of the progress.
  let parsed = 0;
  for (const file of php) {
    progress?.((0.5 * parsed++) / php.length);
    const tree = parser.parse(readText(join(repo.root, file)));
    if (tree) trees.push({ file, root: tree.rootNode });
  }

  progress?.(0.5);
  // ---------- 1. Classes and symbols ----------
  const classes = new Map<string, Class>();
  const byFqn = new Map<string, Class>();
  for (const { file, root } of trees) {
    const symbols: Symbol[] = [];
    for (const c of root.descendantsOfType("class_declaration").filter(Boolean) as Node[]) {
      const name = field(c, "name")?.text;
      if (!name) continue;
      const lineClass = line(field(c, "name")!);
      symbols.push({ line: lineClass, name, type: "class", end: c.endPosition.row + 1 });
      const base = children(c).find((x) => x.type === "base_clause");
      const methods = new Map<string, Method>();
      let table: string | null = null;
      for (const m of children(field(c, "body"))) {
        if (m.type === "method_declaration") {
          const nm = field(m, "name")?.text ?? "";
          const params = children(field(m, "parameters")).map((p) => typeOf(field(p, "type")));
          methods.set(nm, { name: nm, line: line(field(m, "name") ?? m), params, return: typeOf(field(m, "return_type")), node: m });
          // With range, to attribute each access or call to the method that contains it and to find the one that serves
          // an endpoint.
          if (nm) symbols.push({ line: line(field(m, "name") ?? m), name: `${name}.${nm}`, type: "method", end: m.endPosition.row + 1 });
        }
        if (m.type === "property_declaration" && /\$table\b/.test(m.text)) table = stringText(m.descendantsOfType("string")[0]);
      }
      const info: Class = {
        name,
        extends: base ? last(children(base)[0]?.text ?? "") : null,
        file,
        line: lineClass,
        methods,
        table,
        doc: docblock(c),
        node: c,
      };
      if (!classes.has(name)) classes.set(name, info);
      // By qualified name: two classes with the same name in different namespaces (`Api\BookController` and
      // `Admin\BookController`) no longer override each other when resolving a route (audit 1.8, dec. 295).
      const ns = /^\s*namespace\s+([\w\\]+)\s*;/m.exec(root.text)?.[1];
      byFqn.set(ns ? `${ns}\\${name}` : name, info);
    }
    // Interfaces, enums and traits: they have no methods to walk, but their uses are followed (`references`).
    for (const d of root.descendantsOfType(["interface_declaration", "enum_declaration", "trait_declaration"]).filter(Boolean) as Node[]) {
      const name = field(d, "name")?.text;
      if (name) symbols.push({ line: line(field(d, "name")!), name, type: d.type === "enum_declaration" ? "enum" : d.type === "trait_declaration" ? "class" : "interface", end: d.endPosition.row + 1 });
    }
    for (const f of root.descendantsOfType("function_definition").filter(Boolean) as Node[]) {
      const name = field(f, "name")?.text;
      if (name) symbols.push({ line: line(f), name, type: "function" });
    }
    symbols.sort((a, b) => a.line - b.line);
    out.files.push({ language: "php", path: file, symbols });
  }
  // ---------- 1b. Calls between methods: whose each `->method()` is ---------- The receiver's type comes from what the
  // code declares: `$this`, typed properties or ones injected by the constructor,
  // typed method parameters (injection in the action), `new`, static calls and `getRepository(X::class)`. Without a
  // declared type, nothing is guessed.
  const implement = new Map<string, string[]>();
  for (const c of classes.values()) {
    for (const i of children(children(c.node).find((x) => x.type === "class_interface_clause"))) implement.set(last(i.text), [...(implement.get(last(i.text)) ?? []), c.name]);
  }
  // What Laravel's container binds: `$this->app->bind(Notifier::class, MailNotifier::class)` (also `singleton`,
  // `scoped`): an interface with several implementations goes to the bound one (dec. 295, uncovered by the bench).
  const linked = new Map<string, string>();
  for (const { root } of trees) {
    for (const m of root.text.matchAll(/->\s*(?:bind|singleton|scoped|bindIf|singletonIf)\s*\(\s*\\?([\w\\]+)::class\s*,\s*\\?([\w\\]+)::class/g)) linked.set(last(m[1]!), last(m[2]!));
  }
  /** The repo class for a type: itself, the one the container binds, or the only one implementing that interface. */
  const concrete = (t: string | null | undefined): string | null => (!t ? null : classes.has(t) ? t : linked.has(t) && classes.has(linked.get(t)!) ? linked.get(t)! : implement.get(t)?.length === 1 ? implement.get(t)![0]! : null);
  const methodOf = (cls: string | null, name: string): { class: Class; m: Method } | null => {
    for (let i = 0, n = cls; n && i < 8; i++) {
      const c = classes.get(n);
      const m = c?.methods.get(name);
      if (c && m) return { class: c, m };
      n = c?.extends ?? null;
    }
    return null;
  };
  const withoutWeights = (t: string | undefined) => (t ?? "").replace(/^\$/, "");
  // Which repo classes define each method name: an untyped call to that name may go to any of them.
  const define = new Map<string, string[]>();
  // Only methods that do something count: a getter or setter that calls nothing leads to no table.
  const CALLS = ["member_call_expression", "nullsafe_member_call_expression", "scoped_call_expression", "function_call_expression", "object_creation_expression"];
  for (const c of classes.values()) {
    for (const [m, info] of c.methods) if (m && !m.startsWith("__") && info.node.descendantsOfType(CALLS).length) define.set(m, [...(define.get(m) ?? []), c.name]);
  }
  const byPath = new Map(out.files.map((a) => [a.path, a]));
  // Generic executors: a method that calls a member of a parameter typed with an interface (or abstract class) that
  // several classes implement (`$case->execute()` with `UseCase $case`) dispatches through that parameter;
  // which one it goes to is said by each caller with what it passes (`binding`), it does not open to all.
  const implOf = (t: string | null | undefined): string[] => {
    if (!t) return [];
    // What the container binds for that type is what arrives (a parameter typed with the interface is resolved by
    // Laravel).
    if (linked.has(t) && classes.has(linked.get(t)!)) return [linked.get(t)!];
    const out2 = new Set<string>();
    const ver = (x: string, depth: number) => {
      for (const k of implement.get(x) ?? []) out2.add(k);
      // Those that extend an implementation are one too.
      if (depth < 4) for (const c2 of classes.values()) if (c2.extends && (c2.extends === x || out2.has(c2.extends)) && !out2.has(c2.name)) { out2.add(c2.name); ver(c2.name, depth + 1); }
    };
    ver(t, 0);
    return [...out2].filter((k) => !isAbstract(k)).sort();
  };
  const isAbstract = (k: string) => {
    const n = classes.get(k)?.node;
    return !!n && (children(n).some((x) => x.type === "abstract_modifier") || /^\s*abstract\b/.test(n.text));
  };
  const paramsOf = (m: Method) => children(field(m.node, "parameters")).map((p) => ({ name: withoutWeights(field(p, "name")?.text), type: typeOf(field(p, "type")) }));
  /** By which parameters (index) each `Class.method` dispatches. */
  const dispatchesBy = new Map<string, Set<number>>();
  for (const c of classes.values()) {
    for (const m of c.methods.values()) {
      const ps = paramsOf(m);
      for (const n of m.node.descendantsOfType(["member_call_expression", "nullsafe_member_call_expression"]).filter(Boolean) as Node[]) {
        const o = field(n, "object");
        const i = o?.type === "variable_name" ? ps.findIndex((p) => p.name === withoutWeights(o.text)) : -1;
        if (i >= 0 && implOf(ps[i]!.type).length >= 2) (dispatchesBy.get(`${c.name}.${m.name}`) ?? dispatchesBy.set(`${c.name}.${m.name}`, new Set()).get(`${c.name}.${m.name}`)!).add(i);
      }
    }
  }
  const phpChain = (k: string): string[] => {
    const out2: string[] = [];
    for (let i = 0, n: string | null | undefined = k; n && i < 8; i++) {
      const c2 = classes.get(n);
      if (!c2) break;
      out2.push(`${c2.file}#${c2.name}`);
      n = c2.extends;
    }
    return out2;
  };
  for (const c of classes.values()) {
    const arch = byPath.get(c.file);
    if (!arch) continue;
    const props = new Map<string, string>();
    for (const m of children(field(c.node, "body"))) {
      if (m.type !== "property_declaration") continue;
      const t = typeOf(field(m, "type"));
      if (t) for (const v of m.descendantsOfType("variable_name").filter(Boolean) as Node[]) props.set(withoutWeights(v.text), t);
    }
    const ctor = c.methods.get("__construct");
    if (ctor) {
      const types = new Map<string, string>();
      for (const p of children(field(ctor.node, "parameters"))) {
        const t = typeOf(field(p, "type")), nm = withoutWeights(field(p, "name")?.text);
        if (!t || !nm) continue;
        types.set(nm, t);
        if (p.type === "property_promotion_parameter") props.set(nm, t);
      }
      for (const a of ctor.node.descendantsOfType("assignment_expression").filter(Boolean) as Node[]) {
        const l = field(a, "left"), r = field(a, "right");
        if (l?.type === "member_access_expression" && field(l, "object")?.text === "$this" && r?.type === "variable_name") {
          const t = types.get(withoutWeights(r.text)), nm = field(l, "name")?.text;
          if (t && nm) props.set(nm, t);
        }
      }
    }
    for (const m of c.methods.values()) {
      const fromCommit = `${c.name}.${m.name}`;
      const locals = new Map<string, string>();
      for (const p of children(field(m.node, "parameters"))) {
        const t = typeOf(field(p, "type")), nm = withoutWeights(field(p, "name")?.text);
        if (t && nm) locals.set(nm, t);
      }
      for (const a of m.node.descendantsOfType("assignment_expression").filter(Boolean) as Node[]) {
        const l = field(a, "left"), r = field(a, "right");
        if (l?.type === "variable_name" && r?.type === "object_creation_expression") locals.set(withoutWeights(l.text), last(children(r)[0]?.text ?? ""));
      }
      const seen = new Set<string>();
      for (const n of m.node.descendantsOfType(["member_call_expression", "nullsafe_member_call_expression", "scoped_call_expression"]).filter(Boolean) as Node[]) {
        const name = field(n, "name")?.text;
        if (!name) continue;
        let cls: string | null | undefined = null;
        if (n.type === "scoped_call_expression") {
          const sc = last(field(n, "scope")?.text ?? "");
          cls = sc === "self" || sc === "static" ? c.name : sc === "parent" ? c.extends : sc;
        } else {
          const o = field(n, "object");
          if (o?.type === "variable_name") cls = o.text === "$this" ? c.name : locals.get(withoutWeights(o.text));
          else if (o?.type === "member_access_expression" && field(o, "object")?.text === "$this") cls = props.get(field(o, "name")?.text ?? "");
          else if (o?.type === "member_call_expression" && field(o, "name")?.text === "getRepository") {
            // Doctrine: an entity's repository is, by convention, `<Entity>Repository`.
            const entity = last((args(o)[0]?.text ?? "").replace(/::class$/, ""));
            cls = entity ? `${entity}Repository` : null;
          }
        }
        // Dynamic dispatch through a method parameter: one invocation per candidate, marked.
        const oD = n.type === "scoped_call_expression" ? null : field(n, "object");
        const ps = paramsOf(m);
        const iP = oD?.type === "variable_name" ? ps.findIndex((p) => p.name === withoutWeights(oD.text)) : -1;
        const cands = iP >= 0 ? implOf(ps[iP]!.type).flatMap((k) => { const x2 = methodOf(k, name); return x2 ? [x2] : []; }) : [];
        const unique = [...new Map(cands.map((x2) => [`${x2.class.name}.${x2.m.name}`, x2])).values()];
        if (unique.length >= 2) {
          const dispatch = { by: String(iP), abstract: `${ps[iP]!.type}.${name}`, candidates: unique.length, call: `${oD!.text}->${name}` };
          for (const x2 of unique) (arch.invokes ??= []).push({ from: fromCommit, file: x2.class.file, symbol: `${x2.class.name}.${x2.m.name}`, line: line(n), dispatch, ...(inErrorPath(n, m.node) ? { onFailure: true } : {}) });
          continue;
        }
        const r = methodOf(concrete(cls), name);
        if (!r) {
          // Without a declared type for the receiver and with some repo method called like that: it is annotated, with
          // its candidates, so someone (a person or a model) says which one it goes to. A declared type that is not
          // from the
          // repo belongs to the framework: it is not annotated.
          const cand = define.get(name);
          const receiver = n.type === "scoped_call_expression" ? field(n, "scope") : field(n, "object");
          // The variable the chain starts from (`$request->request->all()` → `$request`): if it has a declared type
          // that is not from the repo, everything hanging from it belongs to the framework.
          let base: Node | null = receiver;
          while (base && base.type !== "variable_name") base = field(base, "object");
          const baseType = base && base.text !== "$this" ? locals.get(withoutWeights(base.text)) : undefined;
          const foreign = !!baseType && !concrete(baseType);
          if (!cls && cand && receiver && receiver.text !== "$this" && !foreign) {
            const rawCall = `${receiver.text.replace(/\s+/g, " ").slice(0, 60)}->${name}`;
            if (!(arch.unresolved ?? []).some((x) => x.line === line(n) && x.call === rawCall)) {
              (arch.unresolved ??= []).push({ from: fromCommit, line: line(n), call: rawCall, candidates: cand.slice(0, 6).map((k) => `${k}.${name}`).sort() });
            }
          }
          continue;
        }
        const symbol = `${r.class.name}.${r.m.name}`;
        // The call to a generic executor: which class it passes in each parameter it dispatches through.
        const link: Binding[] = [];
        for (const i of [...(dispatchesBy.get(symbol) ?? [])].sort()) {
          const a = args(n)[i];
          const v = a && a.type === "argument" ? (children(a)[0] ?? null) : a;
          if (!v) continue;
          let k: string | null = null;
          if (v.type === "object_creation_expression") k = last(children(v)[0]?.text ?? "");
          else if (v.type === "member_access_expression" && field(v, "object")?.text === "$this") k = props.get(field(v, "name")?.text ?? "") ?? null;
          else if (v.type === "variable_name") {
            const j = ps.findIndex((p) => p.name === withoutWeights(v.text));
            if (j >= 0 && dispatchesBy.get(fromCommit)?.has(j)) {
              link.push({ by: String(i), of: String(j) });
              continue;
            }
            k = locals.get(withoutWeights(v.text)) ?? null;
          }
          const concreteName = k && classes.has(k) && !isAbstract(k) ? k : null;
          if (concreteName) link.push({ by: String(i), to: [phpChain(concreteName)] });
        }
        // A call on the error path (`on_failure`) and one in the flow to the same method are two different things.
        const sf = inErrorPath(n, m.node), seenItem = `${symbol}${sf ? "\u0000!" : ""}`;
        if (symbol === fromCommit || (seen.has(seenItem) && !link.length)) continue;
        seen.add(seenItem);
        (arch.invokes ??= []).push({ from: fromCommit, file: r.class.file, symbol, line: line(n), ...(link.length ? { binding: link } : {}), ...(sf ? { onFailure: true } : {}) });
      }
    }
  }

  const inherits = (name: string | null, bases: Set<string>): boolean => {
    for (let i = 0, n = name; n && i < 8; i++) {
      if (bases.has(n)) return true;
      n = classes.get(n)?.extends ?? null;
    }
    return false;
  };
  const isModel = (n: string) => inherits(classes.get(n)?.extends ?? null, BASES_MODEL);
  const isEntity = (c: Class) => !!attribute(c.node, "Entity") || /@(ORM\\)?Entity\b/.test(c.doc);

  // ---------- 1c. References: who names a repo class, interface, enum or trait ---------- In a signature, a typed
  // property, `new X`, `X::method()`, `X::CONSTANT`, `instanceof`, `catch`, an attribute or
  // `extends`/`implements`. A name declared by two files is not guessed.
  const declared = new Map<string, { file: string; name: string } | null>();
  const PHP_TYPES = ["class_declaration", "interface_declaration", "enum_declaration", "trait_declaration"];
  for (const { file, root } of trees) {
    for (const d of root.descendantsOfType(PHP_TYPES).filter(Boolean) as Node[]) {
      const name = field(d, "name")?.text;
      if (name) declared.set(name, declared.has(name) ? null : { file, name });
    }
  }
  const NAMES = new Set(["named_type", "base_clause", "class_interface_clause", "object_creation_expression", "binary_expression", "attribute", "qualified_name"]);
  const namesType = (n: Node): boolean => {
    const p = n.parent;
    if (!p) return false;
    if (NAMES.has(p.type)) return true;
    if (p.type === "scoped_call_expression" || p.type === "scoped_property_access_expression") return field(p, "name")?.id !== n.id;
    if (p.type === "class_constant_access_expression") return children(p)[0]?.id === n.id;
    return false;
  };
  for (const { file, root } of trees) {
    const arch = byPath.get(file);
    if (!arch) continue;
    const refs = new Map<string, { from: string; file: string; symbol: string; line: number }>();
    const called = new Set((arch.invokes ?? []).map((i) => `${i.from}\u0000${i.file}\u0000${i.symbol}`));
    const annotate = (part: Node, fromCommit: string) => {
      for (const n of part.descendantsOfType("name").filter(Boolean) as Node[]) {
        if (!namesType(n)) continue;
        const t = declared.get(n.text);
        if (!t || (t.file === file && t.name === fromCommit)) continue;
        const k = `${fromCommit}\u0000${t.file}\u0000${t.name}`;
        if (!refs.has(k) && !called.has(k)) refs.set(k, { from: fromCommit, file: t.file, symbol: t.name, line: line(n) });
      }
    };
    for (const d of root.descendantsOfType(PHP_TYPES).filter(Boolean) as Node[]) {
      const name = field(d, "name")?.text;
      if (!name) continue;
      for (const h of children(d)) {
        // The class's attributes are registration (base path, entity), not use: they stay out, as in ts-parser.
        if (h.type === "attribute_list") continue;
        if (h.type !== "declaration_list" && h.type !== "enum_declaration_list") {
          annotate(h, name);
          continue;
        }
        for (const m of children(h)) annotate(m, d.type === "class_declaration" && m.type === "method_declaration" && field(m, "name") ? `${name}.${field(m, "name")!.text}` : name);
      }
    }
    for (const f of root.descendantsOfType("function_definition").filter(Boolean) as Node[]) {
      const name = field(f, "name")?.text;
      if (name) annotate(f, name);
    }
    if (refs.size) arch.references = [...refs.values()].sort((a, b) => a.line - b.line || (a.from < b.from ? -1 : a.from > b.from ? 1 : 0) || (a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0));
  }

  // ---------- 2. Shapes: FormRequest and JsonResource ----------
  const arrayShape = (method: Method | undefined, value: (v: Node | null) => string): Shape | null => {
    const ret = method?.node.descendantsOfType("return_statement")[0];
    const arr = ret?.descendantsOfType("array_creation_expression")[0];
    if (!arr) return null;
    const shape: Shape = {};
    for (const element of children(arr)) {
      const [k, v] = children(element);
      const key = stringText(k);
      if (key && v) shape[key] = value(v);
    }
    return shape;
  };
  const ruleType = (v: Node | null): string => {
    const rules = (v?.type === "array_creation_expression" ? children(v).map((e) => stringText(children(e)[0]) ?? "") : (stringText(v) ?? "").split("|")).filter(Boolean);
    let t = rules.some((r) => /^(integer|numeric|decimal)/.test(r)) ? "number" : rules.includes("boolean") ? "boolean" : rules.includes("array") ? "unknown[]" : "string";
    if (rules.includes("nullable")) t += " | null";
    if (!rules.includes("required")) t += " | undefined";
    return t;
  };
  for (const c of classes.values()) {
    const p = packageOf(repo, c.file);
    let shape: Shape | null = null;
    if (inherits(c.extends, new Set(["FormRequest"]))) shape = arrayShape(c.methods.get("rules"), ruleType);
    else if (inherits(c.extends, new Set(["JsonResource", "Resource"]))) shape = arrayShape(c.methods.get("toArray"), () => "unknown");
    if (shape) (out.shapes[p] ??= {})[c.name] = shape;
  }
  const requestType = (m: Method): string | null =>
    m.params.find((t) => t !== null && t !== "Request" && (inherits(t, new Set(["FormRequest", "Request"])) || /Request$/.test(t))) ?? null;
  const responseType = (m: Method): string | null => (m.return && !WITHOUT_TYPE.has(m.return) ? m.return : null);

  /** `use App\\X\\Y as Z;` of a file: alias (or last segment) → qualified name. */
  const texts = new Map(trees.map((a) => [a.file, a.root.text] as const));
  const usesOf = (file: string): Map<string, string> => {
    const out = new Map<string, string>();
    for (const m of (texts.get(file) ?? "").matchAll(/^\s*use\s+\\?([\w\\]+)(?:\s+as\s+(\w+))?\s*;/gm)) out.set(m[2] ?? last(m[1]!), m[1]!);
    return out;
  };
  // ---------- 3. Laravel routes ----------
  const addPath = (pkg: string, method: string, path: string, handler: Node | undefined, call: Node, file: string) => {
    let ctrl: string | null = null;
    let action: string | null = null;
    if (handler?.type === "array_creation_expression") {
      const [c, a] = children(handler).map((e) => children(e)[0]);
      if (c?.type === "class_constant_access_expression") ctrl = children(c)[0]?.text ?? null;
      action = stringText(a);
    } else {
      const s = stringText(handler);
      if (s?.includes("@")) [ctrl, action] = [s.split("@")[0]!, s.split("@")[1]!];
    }
    // The name as PHP resolves it in the routes file: its `use` (with alias) or the qualified namespace.
    const uses = usesOf(file);
    const fqn = ctrl ? (ctrl.startsWith("\\") ? ctrl.slice(1) : (uses.get(ctrl.split("\\")[0]!) ? uses.get(ctrl.split("\\")[0]!)! + ctrl.slice(ctrl.split("\\")[0]!.length) : ctrl)) : null;
    const cls = fqn ? (byFqn.get(fqn) ?? (uses.size && ctrl && !ctrl.includes("\\") && uses.has(ctrl) ? undefined : classes.get(last(fqn)))) : undefined;
    const m = cls && action ? cls.methods.get(action) : undefined;
    out.endpoints.push({
      package: pkg,
      method,
      path: normalizePath(path),
      request: m ? requestType(m) : null,
      response: m ? responseType(m) : null,
      file: m && cls ? cls.file : file,
      line: m ? m.line : line(call),
      // The evidence goes to the controller method; the route (with its `->middleware()` and its group) is declared
      // here.
      ...(m && cls ? { declared: { file, line: line(call) } } : {}),
    });
  };
  const joinPaths = (...ps: string[]) => "/" + ps.map((p) => p.replace(/^\/+|\/+$/g, "")).filter(Boolean).join("/");

  for (const { file, root } of trees) {
    const m = /(?:^|\/)routes\/([^/]+)\.php$/.exec(file);
    if (!m) continue;
    const pkg = packageOf(repo, file);
    const base = m[1] === "api" ? "api" : "";
    const visit = (n: Node, prefix: string): void => {
      // ...->group(closure) with prefix() in the chain, or Route::group(['prefix' => 'x'], closure)
      const isGroup = (n.type === "member_call_expression" || n.type === "scoped_call_expression") && field(n, "name")?.text === "group";
      if (isGroup) {
        let p = "";
        for (let x: Node | null = n; x; x = x.type === "member_call_expression" ? field(x, "object") : null) {
          if (field(x, "name")?.text === "prefix") p = stringText(args(x)[0]) ?? p;
        }
        const as = args(n);
        const cfg = as.find((a) => a.type === "array_creation_expression");
        for (const element of children(cfg)) {
          const [k, v] = children(element);
          if (stringText(k) === "prefix") p = stringText(v) ?? p;
        }
        const closing = as.find((a) => a.type === "anonymous_function" || a.type === "anonymous_function_creation_expression" || a.type === "arrow_function");
        if (closing) {
          visit(closing, joinPaths(prefix, p));
          return;
        }
      }
      const name = field(n, "name")?.text ?? "";
      if ((n.type === "scoped_call_expression" || n.type === "member_call_expression") && METHODS.includes(name)) {
        const r = rootChain(n);
        const isRoute = (r.type === "scoped_call_expression" && last(field(r, "scope")?.text ?? "") === "Route") || last(field(n, "scope")?.text ?? "") === "Route";
        const [path, handler] = args(n);
        const t = stringText(path);
        if (isRoute && t !== null) {
          addPath(pkg, name.toUpperCase(), joinPaths(base, prefix, t), handler, n, file);
          return;
        }
      }
      for (const h of children(n)) visit(h, prefix);
    };
    visit(root, "");
  }

  // ---------- 4. Symfony routes ----------
  const symfonyPath = (n: Node): { path: string; methods: string[] } | null => {
    const a = attribute(n, "Route");
    if (a) {
      const path = stringText(namedArg(a, "path")) ?? stringText(args(a)[0]) ?? "";
      const ms = namedArg(a, "methods");
      const methods = ms ? (ms.type === "array_creation_expression" ? children(ms).map((e) => stringText(children(e)[0]) ?? "") : [stringText(ms) ?? ""]) : [];
      return { path, methods: methods.filter(Boolean) };
    }
    const d = /@Route\(\s*"([^"]*)"([^)]*)\)/.exec(docblock(n));
    if (d) {
      const ms = /methods\s*=\s*\{([^}]*)\}/.exec(d[2]!);
      return { path: d[1]!, methods: ms ? [...ms[1]!.matchAll(/"([A-Za-z]+)"/g)].map((x) => x[1]!) : [] };
    }
    return null;
  };
  for (const c of classes.values()) {
    const prefix = symfonyPath(c.node)?.path ?? "";
    for (const m of c.methods.values()) {
      const r = symfonyPath(m.node);
      if (!r) continue;
      let ms = r.methods.map((x) => x.toUpperCase()).filter((x) => x !== "OPTIONS" && x !== "HEAD");
      if (ms.length === 0) ms = ["GET"];
      for (const method of [...new Set(ms)]) {
        out.endpoints.push({
          package: packageOf(repo, c.file),
          method,
          path: normalizePath(joinPaths(prefix, r.path)),
          request: requestType(m),
          response: responseType(m),
          file: c.file,
          line: m.line,
        });
      }
    }
  }

  // ---------- 5. HTTP calls and data accesses ----------
  for (const c of classes.values()) {
    if (isModel(c.name)) out.models.push({ package: packageOf(repo, c.file), name: c.name, table: c.table ?? snakePlural(c.name), file: c.file, line: c.line });
    else if (isEntity(c)) {
      const t = attribute(c.node, "Table");
      const table = (t && stringText(namedArg(t, "name"))) ?? /@(?:ORM\\)?Table\(\s*name\s*=\s*"([^"]+)"/.exec(c.doc)?.[1] ?? null;
      out.models.push({ package: packageOf(repo, c.file), name: c.name, table, file: c.file, line: c.line });
    }
  }
  const entities = new Set(out.models.map((m) => m.name));

  for (const { file, root } of trees) {
    const pkg = packageOf(repo, file);
    const rawCall = (n: Node, method: string, url: Node | undefined) => {
      const u = analyzeUrl(evaluate(url));
      if (u) out.calls.push({ package: pkg, file, line: line(n), method, url: u, data: null });
    };
    for (const n of root.descendantsOfType(["member_call_expression", "scoped_call_expression", "function_call_expression"]).filter(Boolean) as Node[]) {
      const name = field(n, n.type === "function_call_expression" ? "function" : "name")?.text ?? "";
      const as = args(n);
      if (n.type === "function_call_expression") {
        if (name === "curl_init" && as[0]) rawCall(n, "GET", as[0]);
        continue;
      }
      if (n.type === "scoped_call_expression") {
        const scope = last(field(n, "scope")?.text ?? "");
        if (scope === "Http" && METHODS.includes(name)) rawCall(n, name.toUpperCase(), as[0]);
        else if (entities.has(scope) && isModel(scope)) {
          // The whole chain decides: `Book::where('id', $id)->update([...])` or `->increment('x')` write even if they
          // start with a `where` (dec. 295, uncovered by the bench).
          const chain: string[] = [];
          const same = (a: Node | null | undefined, b: Node) => !!a && a.startIndex === b.startIndex && a.endIndex === b.endIndex;
          for (let current: Node = n, p = n.parent; p && p.type === "member_call_expression" && same(field(p, "object"), current); current = p, p = p.parent) chain.push(field(p, "name")?.text ?? "");
          const writes = [name, ...chain].some((x) => ELOQUENT_WRITE.has(x) || WRITE_CHAIN.has(x));
          const verb = writes ? "writes_to" : ELOQUENT_READ.has(name) ? "reads_from" : null;
          if (verb) out.tables.push({ package: pkg, file, line: line(n), model: scope, verb });
        }
        continue;
      }
      // member_call_expression
      if (METHODS.includes(name)) {
        const r = rootChain(n);
        const viaHttp = r !== n && r.type === "scoped_call_expression" && last(field(r, "scope")?.text ?? "") === "Http";
        const first = evaluate(as[0])[0];
        const absolute = !!first && "lit" in first && /^https?:\/\//.test(first.lit);
        if (viaHttp || absolute) rawCall(n, name.toUpperCase(), as[0]);
      } else if (name === "request") {
        const m = stringText(as[0])?.toUpperCase();
        if (m && METHODS.includes(m.toLowerCase()) && as[1]) rawCall(n, m, as[1]);
      } else if (name === "persist" || name === "remove") {
        // Doctrine: `$em->persist($x)` with `$x = new Entity(...)` in the same function, or `persist(new Entity())`.
        const cls = createdClass(n, as[0]);
        if (cls && entities.has(cls)) out.tables.push({ package: pkg, file, line: line(n), model: cls, verb: "writes_to" });
      } else if (name === "getRepository") {
        const a = as[0];
        const cls = a?.type === "class_constant_access_expression" ? last(children(a)[0]?.text ?? "") : null;
        if (cls && entities.has(cls)) out.tables.push({ package: pkg, file, line: line(n), model: cls, verb: "reads_from" });
      }
    }
  }
  // ---------- 6. Scheduled tasks (decision 197) ---------- A console command (Symfony
  // `#[AsCommand]`/`$defaultName`/`setName`, Laravel `$signature`/`$name`) that runs on a
  // schedule: `$schedule->command(…)` in `Kernel.php`, `Schedule::command(…)` in `routes/console.php`, a crontab line
  // of the repo, or a Symfony Scheduler task. Each one is a `CRON` entry on the method that runs it.
  const commands = new Map<string, { class: Class; m: Method }>();
  const runner = (c: Class) => c.methods.get("execute") ?? c.methods.get("handle") ?? c.methods.get("__invoke") ?? null;
  for (const c of classes.values()) {
    const m = runner(c);
    if (!m) continue;
    const a = attribute(c.node, "AsCommand");
    const props = children(field(c.node, "body")).filter((x) => x.type === "property_declaration");
    const prop = (name: string) => stringText(props.find((p) => p.descendantsOfType("variable_name").some((v) => v?.text === `$${name}`))?.descendantsOfType("string")[0]);
    const setName = c.methods.get("configure")?.node.descendantsOfType("member_call_expression").find((x) => field(x, "name")?.text === "setName");
    const name = (a && (stringText(namedArg(a, "name")) ?? stringText(args(a)[0]))) ?? prop("defaultName") ?? prop("signature")?.split(/\s/)[0] ?? (setName ? stringText(args(setName)[0]) : null) ?? (c.methods.has("handle") ? prop("name") : null);
    if (name) commands.set(name, { class: c, m });
  }
  const used = new Set<string>();
  /**
   * A non-HTTP entry (`CRON`, `COMMAND`, `QUEUE`, `EVENT`) on the method that serves it, or on the line that declares
   * it if that method is not in the repo. `parts` are the path segments (`QUEUE /queue/Job`). Two entries of the same
   * type with the same path in a package are numbered (`-2`), like scheduled tasks. ¶
   */
  const addEntry = (method: "CRON" | "COMMAND" | "QUEUE" | "EVENT", parts: string[], target: { class: Class; m: Method } | null, file: string, lin: number, schedule?: string) => {
    const where = target ? { file: target.class.file, line: target.m.line } : { file, line: lin };
    const pkg = packageOf(repo, where.file);
    const base = parts.map(cronPath).filter((p) => p !== "/").join("");
    let path = base;
    for (let i = 2; used.has(`${pkg}\u0000${method}\u0000${path}`); i++) path = `${base}-${i}`;
    used.add(`${pkg}\u0000${method}\u0000${path}`);
    out.endpoints.push({ package: pkg, method, path, request: null, response: null, ...where, ...(schedule !== undefined ? { schedule } : {}) });
  };
  const entry = (name: string, schedule: string, target: { class: Class; m: Method } | null, file: string, lin: number) => addEntry("CRON", [name], target, file, lin, schedule);
  const classOf = (n: Node | undefined): Class | null => {
    if (!n || (n.type !== "class_constant_access_expression" && n.type !== "object_creation_expression")) return null;
    return classes.get(last(children(n)[0]?.text ?? "")) ?? null;
  };
  const FREQUENCY = /^(cron|every\w*|daily\w*|hourly\w*|weekly\w*|monthly\w*|quarterly\w*|yearly\w*|twice\w*|lastDayOfMonth|weekdays|weekends|sundays|mondays|tuesdays|wednesdays|thursdays|fridays|saturdays|days|at|between|unlessBetween)$/;
  for (const { file, root } of trees) {
    if (!/(^|\/)(Kernel\.php|routes\/console\.php)$/.test(file)) continue;
    for (const n of root.descendantsOfType(["member_call_expression", "scoped_call_expression"]).filter(Boolean) as Node[]) {
      const kind = field(n, "name")?.text ?? "";
      const receiver = n.type === "member_call_expression" ? field(n, "object")?.text : last(field(n, "scope")?.text ?? "");
      const artisan = n.type === "scoped_call_expression" && receiver === "Artisan" && kind === "command";
      if (!artisan && !(["command", "job", "call", "exec"].includes(kind) && (receiver === "$schedule" || receiver === "Schedule"))) continue;
      // The frequency is the chain that follows: `->daily()`, `->cron('0 3 * * *')`, `->dailyAt('13:00')`.
      const parts: string[] = [];
      for (let x: Node = n; x.parent?.type === "member_call_expression" && field(x.parent, "object")?.id === x.id; x = x.parent) {
        const nm = field(x.parent, "name")?.text ?? "";
        if (FREQUENCY.test(nm)) parts.push(nm === "cron" ? (stringText(args(x.parent)[0]) ?? "cron") : `${nm}(${args(x.parent).map((a) => stringText(a) ?? a.text).join(", ")})`.replace(/\(\)$/, ""));
      }
      if (!parts.length) continue;
      const a0 = args(n)[0];
      let name = kind;
      let target: { class: Class; m: Method } | null = null;
      if (kind === "command" || artisan) {
        const t = stringText(a0)?.split(/\s/)[0];
        const c = classOf(a0);
        if (t) [name, target] = [t, artisan ? null : (commands.get(t) ?? null)];
        else if (c && runner(c)) [name, target] = [c.name, { class: c, m: runner(c)! }];
      } else if (kind === "job") {
        const c = classOf(a0);
        if (c) [name, target] = [c.name, runner(c) ? { class: c, m: runner(c)! } : null];
      }
      entry(name, parts.join(" "), target, file, line(n));
    }
  }
  // Symfony Scheduler: `#[AsCronTask('0 3 * * *')]`, `#[AsPeriodicTask(frequency: '1 hour')]`, and
  // `RecurringMessage::cron|every(…, new Message())` served by that message's `#[AsMessageHandler]`.
  const handlers = new Map<string, { class: Class; m: Method }>();
  for (const c of classes.values()) {
    const a = attribute(c.node, "AsMessageHandler");
    const m = c.methods.get("__invoke");
    if (a && m?.params[0]) handlers.set(m.params[0], { class: c, m });
    for (const [attr, key] of [["AsCronTask", "expression"], ["AsPeriodicTask", "frequency"]] as const) {
      const t = attribute(c.node, attr);
      if (!t) continue;
      const h = stringText(namedArg(t, key)) ?? stringText(args(t)[0]);
      const method = c.methods.get(stringText(namedArg(t, "method")) ?? "__invoke") ?? runner(c);
      if (h) entry(c.name, attr === "AsPeriodicTask" ? `every ${h}` : h, method ? { class: c, m: method } : null, c.file, c.line);
    }
  }
  for (const { file, root } of trees) {
    for (const n of root.descendantsOfType("scoped_call_expression").filter(Boolean) as Node[]) {
      if (last(field(n, "scope")?.text ?? "") !== "RecurringMessage") continue;
      const kind = field(n, "name")?.text ?? "";
      const [h, msg] = args(n);
      const t = stringText(h);
      const c = classOf(msg);
      if (!t || !c || !["cron", "every"].includes(kind)) continue;
      entry(c.name, kind === "every" ? `every ${t}` : t, handlers.get(c.name) ?? null, file, line(n));
    }
  }
  // Crontab lines of the repo that run a command of its own (`0 3 * * * php bin/console app:x`).
  for (const l of readCrontabs(repo)) {
    const d = commands.get(l.command);
    if (d) entry(l.command, l.schedule, d, l.file, l.line);
  }

  // ---------- 7. Console commands, message handlers and event listeners (dec. 277) ---------- `COMMAND /name`: Symfony
  // (`#[AsCommand]`, `$defaultName`, `setName` in `configure`) and Laravel (`$signature`,
  // `$name`) in a class extending `Command`, served by `execute`/`__invoke` or `handle`. `QUEUE /Message`: Symfony
  // Messenger (`#[AsMessageHandler]` on the class or on a method, `MessageHandlerInterface`), by the message's class.
  // `QUEUE [/queue]/Job`: a Laravel job (`implements ShouldQueue` with `handle`), with the queue it declares. `EVENT
  // /Event`: Laravel listeners (`app/Listeners`, or a provider's `$listen`) and Symfony's `#[AsEventListener]`.
  // Only what the code declares: a class called `XCommand` that does not extend `Command` is not a command.
  const propOf = (c: Class, name: string): string | null =>
    stringText(
      children(field(c.node, "body"))
        .filter((x) => x.type === "property_declaration")
        .find((p) => p.descendantsOfType("variable_name").some((v) => v?.text === `$${name}`))
        ?.descendantsOfType("string")[0],
    );
  const interfacesOf = (c: Class): string[] => children(children(c.node).find((x) => x.type === "class_interface_clause")).map((i) => last(i.text));
  /** The class (or one of those it extends within the repo) implements an interface that satisfies `is`. */
  const implementsNames = (c: Class, isMatch: (i: string) => boolean): boolean => {
    const views = new Set<string>();
    for (let x: Class | undefined = c; x && !views.has(x.name); x = x.extends ? classes.get(x.extends) : undefined) {
      views.add(x.name);
      if (interfacesOf(x).some(isMatch)) return true;
    }
    return false;
  };
  /** Class named by `X::class` or by a string `'App\\X'`. */
  const nameClass = (n: Node | null | undefined): string | null => {
    if (!n) return null;
    if (n.type === "class_constant_access_expression" && children(n)[1]?.text === "class") return last(children(n)[0]?.text ?? "") || null;
    const s = stringText(n);
    return s ? last(s.replace(/\\\\/g, "\\")) || null : null;
  };
  /** Classes of a method's first parameter (`A|B` are two); language types do not count. */
  const typesFirstParam = (m: Method): string[] => {
    const t = field(children(field(m.node, "parameters"))[0], "type")?.text ?? "";
    return t
      .replace(/^\?/, "")
      .split("|")
      .map((x) => last(x.trim()))
      .filter((x) => /^[A-Z]/.test(x) && !WITHOUT_TYPE.has(x));
  };
  /** The first of those methods the class has, its own or inherited from another repo class. */
  const own = (c: Class, ...names: string[]): { class: Class; m: Method } | null => {
    for (const n of names) {
      const r = methodOf(c.name, n);
      if (r) return r;
    }
    return null;
  };

  // Console commands.
  for (const c of classes.values()) {
    if (isAbstract(c.name)) continue;
    const a = attribute(c.node, "AsCommand");
    const ofConsole = inherits(c.extends, new Set(["Command"]));
    if (!a && !ofConsole) continue;
    const setName = c.methods.get("configure")?.node.descendantsOfType("member_call_expression").find((x) => field(x, "name")?.text === "setName");
    const symfony = (a && (stringText(namedArg(a, "name")) ?? stringText(args(a)[0]))) ?? (ofConsole ? (propOf(c, "defaultName") ?? (setName ? stringText(args(setName)[0]) : null)) : null);
    const laravel = ofConsole && !symfony ? (propOf(c, "signature")?.trim().split(/\s/)[0] ?? propOf(c, "name")) : null;
    const name = symfony ?? laravel;
    if (!name) continue;
    const target = symfony ? own(c, "execute", "__invoke") : own(c, "handle", "__invoke");
    addEntry("COMMAND", [name], target, c.file, c.line);
  }

  // Symfony Messenger.
  for (const c of classes.values()) {
    if (isAbstract(c.name)) continue;
    const facts = new Set<string>();
    const handler = (m: Method | undefined, attr: Node | null) => {
      if (!m || facts.has(m.name)) return;
      const handles = attr ? nameClass(namedArg(attr, "handles")) : null;
      const messages = handles ? [handles] : typesFirstParam(m);
      if (!messages.length) return;
      facts.add(m.name);
      for (const msg of messages) addEntry("QUEUE", [msg], { class: c, m }, c.file, m.line);
    };
    for (const m of c.methods.values()) {
      const am = attribute(m.node, "AsMessageHandler");
      if (am) handler(m, am);
    }
    const a = attribute(c.node, "AsMessageHandler");
    if (a) handler(c.methods.get(stringText(namedArg(a, "method")) ?? "__invoke"), a);
    else if (implementsNames(c, (i) => i === "MessageHandlerInterface")) handler(c.methods.get("__invoke"), null);
  }

  // Event listeners: Symfony `#[AsEventListener]` and Laravel.
  const listen = new Map<string, Array<{ event: string; method: string | null; file: string; line: number }>>();
  for (const c of classes.values()) {
    for (const p of children(field(c.node, "body"))) {
      if (p.type !== "property_declaration" || !p.descendantsOfType("variable_name").some((v) => v?.text === "$listen")) continue;
      const map = p.descendantsOfType("array_creation_expression")[0];
      for (const element of children(map)) {
        const [k, v] = children(element);
        const event = nameClass(k);
        if (!event || v?.type !== "array_creation_expression") continue;
        for (const l of children(v).map((e) => children(e)[0])) {
          // `L::class`, `'App\\L@method'` o `[L::class, 'method']`.
          let cls: string | null = null, method: string | null = null;
          if (l?.type === "array_creation_expression") [cls, method] = [nameClass(children(children(l)[0])[0]), stringText(children(children(l)[1])[0])];
          else {
            const s = stringText(l);
            if (s?.includes("@")) [cls, method] = [last(s.split("@")[0]!.replace(/\\\\/g, "\\")), s.split("@")[1]!];
            else cls = nameClass(l);
          }
          if (cls) listen.set(cls, [...(listen.get(cls) ?? []), { event, method, file: c.file, line: line(l!) }]);
        }
      }
    }
  }
  const listeners = new Set<string>();
  for (const c of classes.values()) {
    if (isAbstract(c.name)) continue;
    // Symfony: on the class (repeatable) or on a method.
    for (const a of attributes(c.node).filter((x) => last(children(x)[0]?.text ?? "") === "AsEventListener")) {
      const m = c.methods.get(stringText(namedArg(a, "method")) ?? "__invoke");
      const ev = nameClass(namedArg(a, "event")) ?? stringText(args(a)[0]) ?? (m ? typesFirstParam(m)[0] : null);
      if (ev) addEntry("EVENT", [ev], m ? { class: c, m } : null, c.file, c.line);
    }
    for (const m of c.methods.values()) {
      const a = attribute(m.node, "AsEventListener");
      const ev = a ? (nameClass(namedArg(a, "event")) ?? stringText(args(a)[0]) ?? typesFirstParam(m)[0]) : null;
      if (ev) addEntry("EVENT", [ev], { class: c, m }, c.file, m.line);
    }
    // Laravel: registered in a `$listen`, or in `Listeners/` with `handle(Event $e)` (event discovery).
    const facts = new Set<string>();
    for (const r of listen.get(c.name) ?? []) {
      const target = r.method ? own(c, r.method) : own(c, "handle", "__invoke");
      if (facts.has(`${r.event}\u0000${target?.m.name ?? ""}`)) continue;
      facts.add(`${r.event}\u0000${target?.m.name ?? ""}`);
      addEntry("EVENT", [r.event], target, r.file, r.line);
      listeners.add(c.name);
    }
    if (/(^|\/)Listeners\//.test(c.file)) {
      const target = own(c, "handle", "__invoke");
      for (const ev of target ? typesFirstParam(target.m) : []) {
        if (facts.has(`${ev}\u0000${target!.m.name}`)) continue;
        facts.add(`${ev}\u0000${target!.m.name}`);
        addEntry("EVENT", [ev], target, c.file, c.line);
        listeners.add(c.name);
      }
    }
  }

  // Laravel jobs: `implements ShouldQueue` with `handle`; a queued listener is still a listener.
  for (const c of classes.values()) {
    if (isAbstract(c.name) || listeners.has(c.name) || !implementsNames(c, (i) => /^ShouldQueue/.test(i))) continue;
    const target = own(c, "handle");
    if (!target) continue;
    // The queue: `public $queue = 'x'`, or `$this->onQueue('x')` / `$this->queue = 'x'` in the constructor.
    let queue = propOf(c, "queue");
    const ctor = c.methods.get("__construct")?.node;
    for (const n of ctor ? (ctor.descendantsOfType(["member_call_expression", "assignment_expression"]).filter(Boolean) as Node[]) : []) {
      if (n.type === "member_call_expression" && field(n, "object")?.text === "$this" && field(n, "name")?.text === "onQueue") queue = stringText(args(n)[0]) ?? queue;
      if (n.type === "assignment_expression" && field(n, "left")?.text.replace(/\s+/g, "") === "$this->queue") queue = stringText(field(n, "right")) ?? queue;
    }
    addEntry("QUEUE", queue ? [queue, c.name] : [c.name], target, c.file, c.line);
  }
  return out;
}
