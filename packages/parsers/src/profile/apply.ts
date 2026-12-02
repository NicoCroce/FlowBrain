import { cmp, METHODS, normalizePath } from "@flowbrain/core";
import type { BaseAnnotation, FileBase, BaseCall, BaseSymbol, BaseValue } from "../base/types.js";
import { cronPath } from "../entrypoints.js";
import { packageOf, type RawFile, type RawEndpoint, type Extraction, type SourceRepo } from "../types.js";
import type { Profile, Rule, RuleOf, Selector } from "./format.js";
import { matches, matchesAny, evaluate, first } from "./template.js";

/**
 * Applies a profile (dec. 285) over the syntactic base and the index extraction. Nothing is executed: each rule looks
 * for matches in the base (annotations, calls, symbols), builds what it declares with its templates and adds it with
 * origin `profile` (or `parser`, if it is a rule of a framework FlowBrain brings). Each rule leaves in the report how
 * many matches it had, with what evidence, how much it contributed and what it could not do or contradicts in the base.
 */

export interface RuleReport {
  id: string;
  type: Rule["type"] | "layer";
  /** `profile`: from the project profile; `parser`: from a framework FlowBrain recognizes on its own. */
  origin: "profile" | "parser";
  /** Where it comes from: the profile file or the framework. */
  source: string;
  /** Places in the code where the rule matched. */
  matches: number;
  /** What it added to the index (endpoints, calls, accesses, wrappers, pieces with a layer). */
  contributions: number;
  /** Matches that say the same as the base or the parser (they do not add, they confirm). */
  confirms: number;
  /** Each match, `path#Ln`, complete. */
  evidence: string[];
  /** What it could not resolve or contradicts in the base, with its evidence. */
  problems: string[];
  status: "ok" | "no_matches" | "with_problems";
}

export interface ProfileSource {
  /** Name shown in the report (`profiles/repo-x.yaml`, `fastapi`). */
  source: string;
  origin: "profile" | "parser";
  profile: Profile;
}

interface Ctx {
  repo: SourceRepo;
  x: Extraction;
  bases: Map<string, FileBase>;
  files: Map<string, RawFile>;
  /** Index symbols by full name and by short name (last segment). */
  byName: Map<string, Array<{ file: string; name: string }>>;
  byShort: Map<string, Array<{ file: string; name: string }>>;
  /** Base classes by short name. */
  classes: Map<string, Array<{ base: FileBase; s: BaseSymbol }>>;
  /** Field or parameter → class, from the injection rules. */
  injected: Map<string, { class: string; rule: string }>;
}

const MET_HTTP = new Set<string>([...METHODS, "ALL", "ANY"]);
const ev = (path: string, line: number) => `${path}#L${line}`;
const short = (n: string) => n.split(".").pop()!;

/** The value of an argument as text: the literal, the created class, the name or the text. */
const textOf = (v: BaseValue | undefined): string | null => (v ? (v.literal ?? v.new ?? v.name ?? v.text) : null);

function argOf(args: BaseValue[], ref: string): BaseValue | undefined {
  const m = /^a(-?\d+)((?:\.[\w$-]+)*)$/.exec(ref);
  if (m) {
    const positional = args.filter((a) => a.key === undefined);
    const i = Number(m[1]);
    let v: BaseValue | undefined = i < 0 ? positional[positional.length + i] : positional[i];
    for (const k of m[2]!.split(".").filter(Boolean)) v = v?.fields?.[k];
    return v;
  }
  const k = /^a\.([\w$-]+)((?:\.[\w$-]+)*)$/.exec(ref);
  if (k) {
    let v = args.find((a) => a.key === k[1]);
    for (const c of k[2]!.split(".").filter(Boolean)) v = v?.fields?.[c];
    return v;
  }
  return undefined;
}

const nameCall = (l: BaseCall) => (l.receiver ? `${l.receiver}.${l.name}` : l.name);
/** Does the call match the wildcard? Without `.` in the wildcard, the name of what is called is enough. */
const matchesCall = (patterns: string | string[], l: BaseCall) =>
  (Array.isArray(patterns) ? patterns : [patterns]).some((p) => p.split("|").some((q) => matches(q, nameCall(l)) || (!q.includes(".") && matches(q, l.name))));
const matchesAnnotation = (patterns: string | string[], a: BaseAnnotation) =>
  (Array.isArray(patterns) ? patterns : [patterns]).some((p) => matches(p, a.name) || matches(p, short(a.name)));

function createCtx(repo: SourceRepo, x: Extraction, bases: FileBase[]): Ctx {
  const byName = new Map<string, Array<{ file: string; name: string }>>();
  const byShort = new Map<string, Array<{ file: string; name: string }>>();
  for (const a of x.files) {
    for (const s of a.symbols) {
      (byName.get(s.name) ?? byName.set(s.name, []).get(s.name)!).push({ file: a.path, name: s.name });
      (byShort.get(short(s.name)) ?? byShort.set(short(s.name), []).get(short(s.name))!).push({ file: a.path, name: s.name });
    }
  }
  const classes = new Map<string, Array<{ base: FileBase; s: BaseSymbol }>>();
  for (const b of bases) for (const s of b.symbols) if (s.type === "class" || s.type === "interface") (classes.get(s.name) ?? classes.set(s.name, []).get(s.name)!).push({ base: b, s });
  return { repo, x, bases: new Map(bases.map((b) => [b.path, b])), files: new Map(x.files.map((a) => [a.path, a])), byName, byShort, classes, injected: new Map() };
}

/** The index symbol that contains a line (the smallest that is not a class; if none, the class). */
function whoIn(ctx: Ctx, path: string, line: number): string | null {
  const a = ctx.files.get(path);
  const inside = (a?.symbols ?? []).filter((s) => s.line <= line && (s.end ?? s.line) >= line);
  const order = (s: { line: number; end?: number | undefined }) => (s.end ?? s.line) - s.line;
  const withoutClass = inside.filter((s) => s.type !== "class" && s.type !== "interface").sort((p, q) => order(p) - order(q));
  return (withoutClass[0] ?? inside.sort((p, q) => order(p) - order(q))[0])?.name ?? null;
}

/** The base class of a symbol (itself, if it is a class). */
function classOf(b: FileBase, s: BaseSymbol | null): BaseSymbol | null {
  if (!s) return null;
  if (s.type === "class" || s.type === "interface") return s;
  return s.class ? (b.symbols.find((c) => (c.type === "class" || c.type === "interface") && c.name === s.class) ?? null) : null;
}

/** Does the piece satisfy the selector? Without a symbol, only a `path` selector counts. */
export function satisfies(sel: Selector | undefined, b: FileBase, s: BaseSymbol | null): boolean {
  if (!sel) return true;
  if (!matchesAny(sel.path, b.path, true)) return false;
  const withSymbol = sel.symbol || sel.class || sel.annotation || sel.inherits || sel.type;
  if (!withSymbol) return true;
  if (!s) return false;
  const c = classOf(b, s);
  if (sel.type && s.type !== sel.type) return false;
  if (sel.symbol && !matchesAny(sel.symbol, s.name)) return false;
  if (sel.class && !(c && matchesAny(sel.class, c.name))) return false;
  if (sel.annotation && ![...s.annotations, ...(c && c !== s ? c.annotations : [])].some((a) => matchesAnnotation(sel.annotation!, a))) return false;
  if (sel.inherits && !(c?.bases ?? []).some((h) => matchesAny(sel.inherits, h))) return false;
  return true;
}

interface Match {
  base: FileBase;
  symbol: BaseSymbol | null;
  annot?: BaseAnnotation;
  call?: BaseCall;
  line: number;
  extra?: Record<string, string>;
}

/** The variables of a match, for the templates. */
function variables(ctx: Ctx, c: Match, argsClasses = false): (n: string) => string | null {
  const args = c.annot?.args ?? c.call?.args ?? [];
  const cls = classOf(c.base, c.symbol);
  const receiver = c.call ? c.call.receiver : c.annot && c.annot.name.includes(".") ? c.annot.name.slice(0, c.annot.name.lastIndexOf(".")) : null;
  const resolverArg = (v: BaseValue | undefined) => (argsClasses ? (valueClass(ctx, c, v) ?? textOf(v)) : textOf(v));
  return (n) => {
    if (c.extra && n in c.extra) return c.extra[n]!;
    if (/^a(-?\d+|\.)/.test(n)) return resolverArg(argOf(args, n)) ?? null;
    switch (n) {
      case "name":
        return c.annot ? short(c.annot.name) : (c.call?.name ?? null);
      case "annotation":
        return c.annot?.name ?? null;
      case "receiver":
        return receiver;
      case "assigned":
        return c.call?.assignedTo ?? null;
      case "symbol":
        return c.symbol?.name ?? null;
      case "method":
        return c.symbol && c.symbol.type !== "class" ? short(c.symbol.name) : null;
      case "class":
        return cls?.name ?? null;
      case "controller":
        return cls ? cls.name.replace(/Controller$/, "") : null;
      case "file":
        return c.base.path;
      // A reference to a method (`this.svc.get.bind(...)`, a callback `self.repo.find`): the class of the field it is
      // taken from (`{receiver_class}`) and the member (`{receiver_member}`).
      case "receiver_class":
      case "receiver_member": {
        const parts = (receiver ?? "").replace(/^(this|self)\.|^@|^\$this->/, "").split(".");
        if (parts.length < 2) return null;
        return n === "receiver_member" ? parts[1]! : valueClass(ctx, c, { text: parts[0]!, name: parts[0]! });
      }
    }
    // `origin.<arg>`: an argument of the call that created the receiver (`router = APIRouter(prefix="/x")`). In a chain
    // (dec. 295): `users := v1.Group("/users")`, `v1 := api.Group("/v1")`, `api := r.Group("/api")` give
    // `/api/v1/users`. Beyond the first, it only adds what looks like a path (starts with `/`).
    const o = /^origin\.(.+)$/.exec(n);
    if (o) {
      let root = receiver?.replace(/^(this|self)\./, "").split(".")[0];
      if (!root) return null;
      let lin = c.call?.line ?? c.line;
      const parts: string[] = [];
      const seen = new Set<string>();
      let firstName: string | null = null;
      for (let step = 0; root && !seen.has(root); step++) {
        seen.add(root);
        const creates = c.base.calls.filter((l) => l.assignedTo === root && (l.line < lin || l.from === null)).pop();
        if (!creates) break;
        const v = textOf(argOf(creates.args, o[1]!));
        const clean = v?.replace(/^["'`]|["'`]$/g, "") ?? null;
        if (step === 0) firstName = v;
        else if (!clean?.startsWith("/")) break;
        if (clean) parts.unshift(clean);
        root = creates.receiver?.replace(/^(this|self)\./, "").split(".")[0];
        lin = creates.line;
      }
      return parts.length > 1 ? parts.join("/").replace(/\/+/g, "/") : firstName;
    }
    // `class@Annotation.<arg>`: an argument of an annotation on the class.
    const k = /^class@([^.]+)\.(.+)$/.exec(n);
    if (k) {
      const a = cls?.annotations.find((x) => matchesAnnotation(k[1]!, x));
      return a ? textOf(argOf(a.args, k[2]!)) : null;
    }
    return null;
  };
}

/**
 * The class a value represents: that of `new X(...)`, the `X` of `X.class`/`X::class`, the declared type of a variable,
 * parameter or field, the one registered in the container for that name, or the name if it is already a class.
 */
function valueClass(ctx: Ctx, c: Match, v: BaseValue | undefined): string | null {
  if (!v) return null;
  if (v.new) return v.new;
  const n = v.name ?? v.text;
  const m = /^([A-Z]\w*)(?:\.class|::class)$/.exec(n);
  if (m) return m[1]!;
  const name = n.replace(/^(this|self)\.|^@|^\$this->/, "");
  if (!/^[\w$]+$/.test(name)) return null;
  const iny = ctx.injected.get(name);
  if (iny) return iny.class;
  const cls = classOf(c.base, c.symbol);
  const field = cls?.fields?.find((f) => f.name === name)?.type;
  if (field && ctx.classes.has(field)) return field;
  const param = c.symbol?.params?.find((p) => p.name === name)?.type;
  if (param) return param.replace(/<.*$|\[.*$|^\*/, "").split(".").pop()!;
  const local = c.base.local.filter((l) => l.name === name && l.from === (c.call?.from ?? null)).pop();
  if (local) return local.type;
  return ctx.classes.has(name) ? name : null;
}

/** The index symbol with this name (`Class.method` or `function`); `null` if there is none or several. */
function symbolUnique(ctx: Ctx, name: string, prefer?: string): { file: string; name: string } | null {
  const hits = ctx.byName.get(name) ?? [];
  if (hits.length === 1) return hits[0]!;
  const own = hits.filter((h) => h.file === prefer);
  return own.length === 1 ? own[0]! : null;
}

/** The handler an argument names (`h.GetUser`, `views.detail`, `UserController@show`): by full or short name. */
function handlerOf(ctx: Ctx, text: string, fromCommit: string): { file: string; name: string } | string {
  const t = text.replace(/^["']|["']$/g, "").replace(/::|@|#|->/g, ".");
  const parts = t.split(".").filter(Boolean);
  for (let i = Math.max(0, parts.length - 2); i < parts.length; i++) {
    const n = parts.slice(i).join(".");
    const s = symbolUnique(ctx, n, fromCommit);
    if (s) return s;
  }
  const last = parts[parts.length - 1] ?? t;
  const cands = ctx.byShort.get(last) ?? [];
  if (cands.length === 1) return cands[0]!;
  const own = cands.filter((cc) => cc.file === fromCommit);
  if (own.length === 1) return own[0]!;
  return cands.length ? `the handler "${text}" matches ${cands.length} symbols (${cands.map((cc) => cc.name).sort(cmp).join(", ")})` : `the handler "${text}" is not a symbol of the repo`;
}

function newReport(id: string, type: RuleReport["type"], f: ProfileSource): RuleReport {
  return { id, type, origin: f.origin, source: f.source, matches: 0, contributions: 0, confirms: 0, evidence: [], problems: [], status: "ok" };
}

/** The matches of an annotation or call rule, with the symbol where they occur. */
function findMatches(ctx: Ctx, r: { annotation?: string | string[] | undefined; call?: string | string[] | undefined; in?: Selector | undefined; when?: Record<string, string> | undefined }): Match[] {
  const out: Match[] = [];
  for (const b of ctx.bases.values()) {
    if (r.in?.path && !matchesAny(r.in.path, b.path, true)) continue;
    if (r.annotation) {
      for (const s of b.symbols) {
        if (!satisfies(r.in, b, s)) continue;
        for (const a of s.annotations) if (matchesAnnotation(r.annotation, a)) out.push({ base: b, symbol: s, annot: a, line: a.line });
      }
    }
    if (r.call) {
      for (const l of b.calls) {
        if (!matchesCall(r.call, l)) continue;
        const s = l.from ? (b.symbols.find((x) => x.name === l.from) ?? null) : null;
        if (r.in && !satisfies(r.in, b, s)) continue;
        out.push({ base: b, symbol: s, call: l, line: l.line });
      }
    }
  }
  if (!r.when) return out;
  return out.filter((c) => Object.entries(r.when!).every(([template, pattern]) => {
    const v = evaluate(template, variables(ctx, c));
    return v !== null && matches(pattern, v);
  }));
}

function joinPath(prefix: string, path: string): string {
  const p = prefix.replace(/^["']|["']$/g, "");
  const r = path.replace(/^["']|["']$/g, "");
  // Flask/Django parameters (`<int:id>`), ASP.NET (`{id:int}`) and Express/Rails (`:id`) → `{id}`.
  const joined = `${p}/${r}`.replace(/<(?:\w+:)?(\w+)>/g, "{$1}").replace(/\{(\w+):[^}]*\}/g, "{$1}").replace(/\{(\w+)\?\}/g, "{$1}");
  return normalizePath(joined);
}

/** Prefixes of the groups that contain the call (`r.Route("/users", func…)`), from the outside in. */
function groupsPrefix(ctx: Ctx, c: Match, group: string | string[] | undefined): string {
  if (!group || !c.call) return "";
  const l = c.call;
  const groups = c.base.calls
    .filter((g) => g !== l && g.end !== undefined && g.line <= l.line && g.end >= l.line && (g.line < l.line || g.end > l.line) && matchesCall(group, g))
    .sort((p, q) => p.line - q.line || (q.end ?? 0) - (p.end ?? 0));
  return groups.map((g) => textOf(argOf(g.args, "a0"))?.replace(/^["']|["']$/g, "") ?? "").filter(Boolean).join("/");
}

// ---------------------------------------------------------------- rules

function applyEndpoint(ctx: Ctx, r: RuleOf<"endpoint"> | RuleOf<"entry">, inf: RuleReport, f: ProfileSource): void {
  for (const c of findMatches(ctx, r)) {
    const vars = variables(ctx, c);
    const where = ev(c.base.path, c.line);
    inf.matches++;
    inf.evidence.push(where);
    let method: string;
    let path: string;
    let schedule: string | undefined;
    if (r.type === "endpoint") {
      const verb = evaluate(r.verb, vars)?.toUpperCase();
      const part = first(r.path, vars);
      if (!verb || !MET_HTTP.has(verb)) {
        inf.problems.push(`${where}: the verb "${verb ?? r.verb}" is not an HTTP method`);
        continue;
      }
      if (part === null) {
        inf.problems.push(`${where}: no path (none of the templates gave a value)`);
        continue;
      }
      method = verb;
      path = joinPath([groupsPrefix(ctx, c, r.group), first(r.prefix, vars) ?? ""].filter(Boolean).join("/"), part);
    } else {
      const name = first(r.name, vars)?.replace(/^["':]+|["']$/g, "");
      if (!name) {
        inf.problems.push(`${where}: no name for the ${r.entry.toLowerCase()} (none of the templates gave a value)`);
        continue;
      }
      method = r.entry;
      path = cronPath(name);
      schedule = r.schedule ? (first(r.schedule, vars) ?? undefined) : undefined;
    }
    // The handler: the annotated symbol or, in a call (or a class annotation), the one the template names.
    let handler: { file: string; line: number } | null = null;
    if (c.annot && c.symbol && c.symbol.type !== "class" && c.symbol.type !== "interface") handler = { file: c.base.path, line: c.symbol.line };
    else if (r.handler) {
      const t0 = first(r.handler, vars);
      // `userHandler.Get` with `userHandler := &web.UserHandler{…}` in the same function: the variable's type gives the
      // class (dec. 295; without this `Get` matched several symbols and the handler stayed on the registering
      // function).
      const m = t0 ? /^([A-Za-z_]\w*)\.(\w+)$/.exec(t0.replace(/^["']|["']$/g, "")) : null;
      const local = m ? c.base.local.find((x) => x.name === m[1] && x.from === (c.call?.from ?? null)) : undefined;
      const localType = local?.type.replace(/^[*&\[\]]+/, "").split(".").pop();
      const t = localType && m && ctx.byShort.has(m[2]!) && symbolUnique(ctx, `${localType}.${m[2]}`, c.base.path) ? `${localType}.${m[2]}` : t0;
      const h = t ? handlerOf(ctx, t, c.base.path) : "the handler template gave no value";
      if (typeof h === "string") inf.problems.push(`${where}: ${h}`);
      else {
        const s = ctx.files.get(h.file)?.symbols.find((x) => x.name === h.name);
        if (s) handler = { file: h.file, line: s.line };
      }
    }
    const pkg = packageOf(ctx.repo, c.base.path);
    const previous = ctx.x.endpoints.find((e) => e.package === pkg && e.method === method && e.path === path);
    if (previous) {
      if (handler && previous.file !== handler.file) inf.problems.push(`${where}: contradicts ${previous.origin ?? "the parser"}: ${method} ${path} is already served by ${ev(previous.file, previous.line)}`);
      else inf.confirms++;
      continue;
    }
    const e: RawEndpoint = {
      package: pkg,
      method,
      path,
      request: null,
      response: null,
      file: handler?.file ?? c.base.path,
      line: handler?.line ?? c.line,
      ...(handler && (handler.file !== c.base.path || handler.line !== c.line) ? { declared: { file: c.base.path, line: c.line } } : {}),
      ...(schedule ? { schedule } : {}),
      ...(f.origin === "profile" ? { origin: "profile" as const, rule: r.id } : {}),
    };
    ctx.x.endpoints.push(e);
    inf.contributions++;
  }
}

/** Adds a profile invocation and removes what the base left undecided on that line (gaps or candidates). */
function joinPaths(ctx: Ctx, inf: RuleReport, f: ProfileSource, path: string, line: number, target: { file: string; name: string }, ifFailure?: true): void {
  const fromCommit = whoIn(ctx, path, line);
  const where = ev(path, line);
  if (!fromCommit) {
    inf.problems.push(`${where}: the call is not inside a method or function`);
    return;
  }
  const a = ctx.files.get(path)!;
  const m = short(target.name);
  const inLine = (a.invokes ?? []).filter((i) => i.from === fromCommit && i.line === line);
  if (inLine.some((i) => i.file === target.file && i.symbol === target.name)) {
    inf.confirms++;
    return;
  }
  // The base or the parser already chose another concrete target with the same name: it is not overridden, it is
  // reported. An undecided dispatch or the method of an interface or base class of the chosen one are replaced: the
  // profile says which one it is.
  const other = inLine.find((i) => short(i.symbol) === m && !i.dispatch && !isAncestor(ctx, i.symbol.split(".")[0]!, target.name.split(".")[0]!));
  if (other) {
    inf.problems.push(`${where}: contradicts the base: the call already goes to ${other.symbol} (${other.file})`);
    return;
  }
  a.invokes = (a.invokes ?? []).filter((i) => !(i.from === fromCommit && i.line === line && short(i.symbol) === m));
  a.invokes.push({ from: fromCommit, file: target.file, symbol: target.name, line, ...(ifFailure ? { onFailure: ifFailure } : {}), ...(f.origin === "profile" ? { profile: inf.id } : {}) });
  a.invokes.sort((p, q) => p.line - q.line || cmp(p.symbol, q.symbol));
  if (a.unresolved) {
    a.unresolved = a.unresolved.filter((s) => !(s.line === line && s.call.endsWith(m)));
    if (!a.unresolved.length) delete a.unresolved;
  }
  inf.contributions++;
}

/**
 * If the call goes to a generic executor the parser already knows (a method with a dispatch open through a parameter:
 * `executeUseCase({ useCase })`), the rule completes that call's `binding` with the target's class, as an extractor
 * would: the executor stays in the walk and continues only through this caller's implementation.
 */
function link(ctx: Ctx, inf: RuleReport, path: string, line: number, target: { file: string; name: string }): boolean {
  const fromCommit = whoIn(ctx, path, line);
  const a = ctx.files.get(path);
  if (!fromCommit || !a) return false;
  const cls = target.name.includes(".") ? target.name.slice(0, target.name.lastIndexOf(".")) : null;
  if (!cls) return false;
  for (const i of a.invokes ?? []) {
    if (i.from !== fromCommit || i.line !== line) continue;
    const runner = ctx.files.get(i.file);
    const byKeys = new Set((runner?.invokes ?? []).filter((d) => d.from === i.symbol && d.dispatch && d.file === target.file && d.symbol === target.name).map((d) => d.dispatch!.by));
    if (byKeys.size !== 1) continue;
    const byKey = [...byKeys][0]!;
    const already = (i.binding ?? []).find((l) => l.by === byKey);
    if (already?.to?.some((chain) => chain[0] === `${target.file}#${cls}`)) {
      inf.confirms++;
      return true;
    }
    i.binding = [...(i.binding ?? []).filter((l) => l.by !== byKey), { by: byKey, to: [[`${target.file}#${cls}`]] }];
    i.profile = inf.id;
    inf.contributions++;
    return true;
  }
  return false;
}

/** Is `base` the class `child` or one of its bases (an interface or abstract class it implements)? */
function isAncestor(ctx: Ctx, base: string, child: string): boolean {
  const views = new Set<string>();
  const stack = [child];
  while (stack.length) {
    const c = stack.pop()!;
    if (c === base) return true;
    if (views.has(c)) continue;
    views.add(c);
    for (const x of ctx.classes.get(c) ?? []) stack.push(...(x.s.bases ?? []));
  }
  return false;
}

/** The method `m` of class `c` or of its repo bases, as an index symbol. */
function methodOf(ctx: Ctx, c: string, m: string): { file: string; name: string } | null {
  const views = new Set<string>();
  const stack = [c];
  while (stack.length) {
    const k = stack.shift()!;
    if (views.has(k)) continue;
    views.add(k);
    const s = symbolUnique(ctx, `${k}.${m}`);
    if (s) return s;
    for (const x of ctx.classes.get(k) ?? []) stack.push(...(x.s.bases ?? []));
  }
  return null;
}

function applyInjection(ctx: Ctx, r: RuleOf<"injection">, inf: RuleReport): void {
  for (const [k, cls] of Object.entries(r.map ?? {})) ctx.injected.set(k, { class: cls, rule: r.id });
  if (r.registry) {
    for (const c of findMatches(ctx, { call: r.registry })) {
      const vars = variables(ctx, c);
      const k = first(r.key ?? "{assigned}", vars);
      const cls = first(r.class ?? "{a0}", vars);
      inf.evidence.push(ev(c.base.path, c.line));
      if (!k || !cls) {
        inf.problems.push(`${ev(c.base.path, c.line)}: the registration gives no name or no class`);
        continue;
      }
      ctx.injected.set(k, { class: cls.split(".").pop()!, rule: r.id });
    }
  }
  for (const [k, { class: cls, rule }] of ctx.injected) {
    if (rule !== r.id) continue;
    if (!ctx.classes.has(cls)) inf.problems.push(`${k}: the class ${cls} is not in the repo`);
  }
}

/** Joins the calls on what is injected (`this._repo.save()`) with the method of the registered class. */
function applyInjectedCalls(ctx: Ctx, r: RuleOf<"injection">, inf: RuleReport, f: ProfileSource): void {
  for (const b of ctx.bases.values()) {
    for (const l of b.calls) {
      if (!l.receiver || !l.from) continue;
      const s0 = b.symbols.find((x) => x.name === l.from);
      // `this.x`, `self.x`, `@x` o, en Go, `<receiver>.x` (`s.repo` en `func (s *Service)`).
      const k = (s0?.receiver && l.receiver.startsWith(`${s0.receiver}.`) ? l.receiver.slice(s0.receiver.length + 1) : l.receiver).replace(/^(this|self)\.|^@|^\$this->/, "");
      if (!/^[\w$]+$/.test(k)) continue;
      const iny = ctx.injected.get(k);
      if (!iny || iny.rule !== r.id) continue;
      if (r.in && !satisfies(r.in, b, b.symbols.find((s) => s.name === l.from) ?? null)) continue;
      inf.matches++;
      const where = ev(b.path, l.line);
      const target = methodOf(ctx, iny.class, l.name);
      if (!target) {
        // A method inherited from a library (`save` of an ORM): it is not a profile gap.
        continue;
      }
      joinPaths(ctx, inf, f, b.path, l.line, target, l.onFailure);
      if (!inf.evidence.includes(where)) inf.evidence.push(where);
    }
  }
}

function applyDispatch(ctx: Ctx, r: RuleOf<"dispatch">, inf: RuleReport, f: ProfileSource): void {
  for (const c of findMatches(ctx, r)) {
    const where = ev(c.base.path, c.line);
    inf.matches++;
    inf.evidence.push(where);
    const message = first(r.message ?? "{a0}", variables(ctx, c, true));
    if (!message) {
      inf.problems.push(`${where}: the message gives no class`);
      continue;
    }
    const target = first(r.target, variables(ctx, { ...c, extra: { message } }));
    const s = target ? symbolUnique(ctx, target, c.base.path) : null;
    if (!s) {
      inf.problems.push(`${where}: the target ${target ?? "(no value)"} is not a single symbol of the repo`);
      continue;
    }
    if (link(ctx, inf, c.base.path, c.line, s)) continue;
    joinPaths(ctx, inf, f, c.base.path, c.line, s, c.call?.onFailure);
  }
}

const LOOKS_SQL = /^\s*(select|insert|update|delete|merge|replace|with)\b/i;
const WRITES_SQL = /^\s*(insert|update|delete|merge|replace)\b/i;
/** The main table of an SQL: that of `INSERT INTO`, `UPDATE`, `DELETE FROM` or the first `FROM`. */
export function sqlTable(sql: string): string | null {
  const m = /\b(?:insert\s+into|update|delete\s+from|from|join)\s+([`"[]?[\w.]+[`"\]]?)/i.exec(sql);
  return m ? m[1]!.replace(/[`"[\]]/g, "").split(".").pop()! : null;
}

function applyAccess(ctx: Ctx, r: RuleOf<"access">, inf: RuleReport, f: ProfileSource): void {
  for (const c of findMatches(ctx, r)) {
    const l = c.call!;
    const vars0 = variables(ctx, c, true);
    let sql: string | null = null;
    if (r.sql) {
      for (const p of Array.isArray(r.sql) ? r.sql : [r.sql]) {
        const v = evaluate(p, variables(ctx, c));
        if (v && LOOKS_SQL.test(v)) {
          sql = v;
          break;
        }
      }
      // A call without literal SQL (built elsewhere) is not counted as an access of this rule.
      if (!sql) continue;
    }
    const writes = sql ? WRITES_SQL.test(sql) : r.writes ? matchesAny(r.writes, l.name) : false;
    if (!sql && !writes && r.reads && !matchesAny(r.reads, l.name)) continue;
    const where = ev(c.base.path, c.line);
    inf.matches++;
    inf.evidence.push(where);
    const sqlTableName = sql ? sqlTable(sql) : null;
    const vars = (n: string) => (n === "sql_table" ? sqlTableName : vars0(n));
    const table = (r.table ? first(r.table, vars) : sqlTableName)?.replace(/^["']|["']$/g, "");
    if (!table) {
      inf.problems.push(`${where}: no table (none of the templates gave a value)`);
      continue;
    }
    const verb = writes ? "writes_to" : "reads_from";
    const previous = ctx.x.tables.filter((t) => t.file === c.base.path && t.line === c.line);
    if (previous.some((t) => t.model.toLowerCase() === table.toLowerCase())) {
      inf.confirms++;
      continue;
    }
    if (previous.length) {
      inf.problems.push(`${where}: contradicts the parser: this line already accesses ${previous.map((t) => t.model).join(", ")}`);
      continue;
    }
    ctx.x.tables.push({ package: packageOf(ctx.repo, c.base.path), file: c.base.path, line: c.line, model: table, verb, ...(f.origin === "profile" ? { profile: r.id } : {}) });
    inf.contributions++;
  }
}

/** Wrappers: after the index read those from the text. */
function applyWrapper(ctx: Ctx, r: RuleOf<"wrapper">, inf: RuleReport): void {
  /**
   * The method that serves the endpoint, for the `in` selector (dec. 295: `remove` ignored it and took the piece out of
   * all).
   */
  const symbolOf = (e: (typeof ctx.x.endpoints)[number]) => {
    const b = ctx.bases.get(e.file);
    const s = b?.symbols.filter((x) => (x.type === "method" || x.type === "function") && x.line <= e.line && x.end >= e.line).sort((p, q) => p.end - p.line - (q.end - q.line))[0] ?? null;
    return { b, s };
  };
  for (const e of ctx.x.endpoints) {
    const applies = () => {
      if (!r.in) return true;
      const { b, s } = symbolOf(e);
      return !!b && !!s && satisfies(r.in, b, s);
    };
    if (r.remove && e.wraps?.length && applies()) {
      const before = e.wraps.length;
      e.wraps = e.wraps.filter((w) => !matchesAny(r.remove, w.name));
      if (e.wraps.length < before) {
        inf.matches += before - e.wraps.length;
        inf.contributions += before - e.wraps.length;
        inf.evidence.push(ev(e.file, e.line));
      }
      if (!e.wraps.length) delete e.wraps;
    }
    if (!r.annotation || !r.role) continue;
    const b = ctx.bases.get(e.file);
    if (!b) continue;
    const s = b.symbols.filter((x) => (x.type === "method" || x.type === "function") && x.line <= e.line && x.end >= e.line).sort((p, q) => p.end - p.line - (q.end - q.line))[0] ?? null;
    if (!s || !satisfies(r.in, b, s)) continue;
    const c = classOf(b, s);
    const hits: Array<{ to: BaseAnnotation; scope: "path" | "class" }> = [
      ...s.annotations.filter((a) => matchesAnnotation(r.annotation!, a)).map((a) => ({ to: a, scope: "path" as const })),
      ...(c ? c.annotations.filter((a) => matchesAnnotation(r.annotation!, a)).map((a) => ({ to: a, scope: "class" as const })) : []),
    ];
    for (const { to: a, scope } of hits) {
      inf.matches++;
      inf.evidence.push(ev(b.path, a.line));
      const name = first(r.name ?? "{annotation}", variables(ctx, { base: b, symbol: s, annot: a, line: a.line })) ?? a.name;
      if ((e.wraps ?? []).some((w) => w.name === name && w.file === b.path && w.line === a.line)) {
        inf.confirms++;
        continue;
      }
      (e.wraps ??= []).push({ name, role: r.role, scope, file: b.path, line: a.line, origin: "profile" });
      inf.contributions++;
    }
  }
}

// ---------------------------------------------------------------- layers

export interface ProfileLayers {
  files: Record<string, string>;
  symbols: Record<string, string>;
}

function applyLayers(ctx: Ctx, f: ProfileSource, reports: RuleReport[]): ProfileLayers {
  const out: ProfileLayers = { files: {}, symbols: {} };
  const rules = f.profile.layers ?? [];
  const infs = rules.map((r, i) => {
    const inf = newReport(`layer-${i + 1}-${r.layer}`, "layer", f);
    reports.push(inf);
    return inf;
  });
  const onlyPath = (s: Selector) => !s.symbol && !s.class && !s.annotation && !s.inherits && !s.type;
  const code = new Set([...ctx.files.keys(), ...ctx.bases.keys()]);
  for (const path of [...code].sort(cmp)) {
    const b = ctx.bases.get(path) ?? { path, language: "typescript" as const, imports: [], symbols: [], calls: [], local: [], errors: [] };
    const i = rules.findIndex((r) => onlyPath(r.where) && satisfies(r.where, b, null));
    if (i >= 0) {
      out.files[path] = rules[i]!.layer;
      infs[i]!.matches++;
      infs[i]!.contributions++;
      infs[i]!.evidence.push(path);
    }
    for (const s of b.symbols) {
      const j = rules.findIndex((r) => !onlyPath(r.where) && satisfies(r.where, b, s));
      if (j < 0) continue;
      out.symbols[`${path}#${s.name}`] = rules[j]!.layer;
      infs[j]!.matches++;
      infs[j]!.contributions++;
      infs[j]!.evidence.push(ev(path, s.line));
    }
  }
  return out;
}

// ---------------------------------------------------------------- entry

export interface ProfileResult {
  rules: RuleReport[];
  layers: ProfileLayers;
  /** Applied after the index reads the wrapper from the text. */
  wrappers: () => void;
}

/**
 * Applies the sources in order (first the frameworks FlowBrain brings, then the project profile, which may correct
 * them). `bases` is the base of all the files the rules may look at.
 */
export function applyProfiles(repo: SourceRepo, x: Extraction, bases: FileBase[], sources: ProfileSource[]): ProfileResult {
  const ctx = createCtx(repo, x, bases);
  const reports: RuleReport[] = [];
  const layers: ProfileLayers = { files: {}, symbols: {} };
  const pendingWrapper: Array<() => void> = [];
  for (const f of sources) {
    const rules = f.profile.rules ?? [];
    const inf = new Map(rules.map((r) => [r.id, newReport(r.id, r.type, f)]));
    for (const r of rules) reports.push(inf.get(r.id)!);
    // The container first (dispatches use it to know a field's class), then the rest.
    for (const r of rules) if (r.type === "injection") applyInjection(ctx, r, inf.get(r.id)!);
    for (const r of rules) {
      const i = inf.get(r.id)!;
      if (r.type === "endpoint" || r.type === "entry") applyEndpoint(ctx, r, i, f);
      else if (r.type === "injection") applyInjectedCalls(ctx, r, i, f);
      else if (r.type === "dispatch") applyDispatch(ctx, r, i, f);
      else if (r.type === "access") applyAccess(ctx, r, i, f);
      else if (r.type === "wrapper") pendingWrapper.push(() => applyWrapper(ctx, r, i));
    }
    const c = applyLayers(ctx, f, reports);
    // What the project profile says overrides what a framework says.
    Object.assign(layers.files, c.files);
    Object.assign(layers.symbols, c.symbols);
  }
  const close = () => {
    for (const i of reports) i.status = i.matches === 0 ? "no_matches" : i.problems.length ? "with_problems" : "ok";
  };
  close();
  return {
    rules: reports,
    layers,
    wrappers: () => {
      for (const p of pendingWrapper) p();
      close();
    },
  };
}
