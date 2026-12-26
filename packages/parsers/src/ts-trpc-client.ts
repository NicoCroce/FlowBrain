import ts from "typescript";
import { cmp } from "@flowbrain/core";
import type { Part } from "./url.js";
import type { CallFields, CallHook, CallSide, Shape } from "./types.js";

/**
 * The client side of tRPC (dec. 371). Nobody writes the URL of the call nor the type of its answer: both come out of the
 * router's type (`createTRPCReact<AppRouter>()`), so the chain `client.orders.create.useMutation()` is read instead. From
 * it come the route the server publishes, what the code sends (the hook's input, or what `mutate(…)` is given, in
 * whatever file calls it) and what the hook that wraps it gives to whoever uses it.
 */
export interface TrpcCall {
  method: "GET" | "POST";
  /** The URL, piece by piece: the link's `url` and the procedure. */
  url: Part[];
  fields: CallFields;
}

interface Deps {
  checker: ts.TypeChecker;
  /** The project's code, without its tests: a test that calls `mutate` is not what the product sends. */
  sources: ts.SourceFile[];
  declaration: (n: ts.Node) => ts.Declaration | undefined;
  evaluate: (e: ts.Expression) => Part[];
  sideOf: (e: ts.Expression) => CallSide;
  textOf: (t: ts.Type) => string;
  /** The mount to assume when no link says its URL. */
  mount: string;
}

const CREATORS = /^(?:createTRPC(?:React|ReactQuery|Next|ProxyClient|Client|OptionsProxy)|createTRPCQueryUtils|createReactQueryHooks)$/;
/** What gives the same routes from a client: `X.useUtils()`, `X.createClient(…)`. */
const SAME = /^(?:useUtils|useContext|useTRPC|createClient|createUtils)$/;
const LINKS = /^(?:unstable_)?http(?:Batch|BatchStream|Subscription)?Link$/;
const READS = /^(?:use(?:Suspense)?(?:Infinite)?Query|usePrefetch(?:Infinite)?Query|useSubscription|(?:infinite)?[qQ]ueryOptions|subscriptionOptions|fetch|prefetch|ensureData|fetchInfinite|prefetchInfinite|query|subscribe)$/;
const WRITES = /^(?:useMutation|mutationOptions|mutate)$/;
const SENDS = new Set(["mutate", "mutateAsync"]);
/** What React Query gives besides `data`, for when its types are not there. */
const STATUS: Record<string, string> = { error: "Error | null", status: "string", fetchStatus: "string", refetch: "function", reset: "function", fetchNextPage: "function", hasNextPage: "boolean" };

const bare = (e: ts.Expression): ts.Expression => {
  let x = e;
  while (ts.isParenthesizedExpression(x) || ts.isAsExpression(x) || ts.isNonNullExpression(x) || ts.isSatisfiesExpression(x) || ts.isAwaitExpression(x)) x = x.expression;
  return x;
};
const calledName = (c: ts.CallExpression) => (ts.isIdentifier(c.expression) ? c.expression.text : ts.isPropertyAccessExpression(c.expression) ? c.expression.name.text : "");
/** What a function gives back: the expression of a short arrow, or each of its own `return`. */
const returned = (f: ts.Node | undefined): ts.Expression[] => {
  if (!f || !ts.isFunctionLike(f) || !("body" in f) || !f.body) return [];
  const body = f.body as ts.Node;
  if (!ts.isBlock(body)) return [body as ts.Expression];
  const out: ts.Expression[] = [];
  const see = (n: ts.Node): void => {
    if (ts.isFunctionLike(n)) return;
    if (ts.isReturnStatement(n) && n.expression) out.push(n.expression);
    ts.forEachChild(n, see);
  };
  ts.forEachChild(body, see);
  return out;
};
const functionOf = (d: ts.Declaration | undefined): ts.Node | undefined => {
  if (d && ts.isVariableDeclaration(d) && d.initializer) {
    const i = bare(d.initializer);
    return ts.isArrowFunction(i) || ts.isFunctionExpression(i) ? i : undefined;
  }
  return d && ts.isFunctionLike(d) ? d : undefined;
};
const keyOf = (n: ts.PropertyName | undefined): string | null => (n && (ts.isIdentifier(n) || ts.isStringLiteralLike(n)) ? n.text : null);

export function trpcClient(d: Deps): (n: ts.Node) => TrpcCall | null {
  if (!d.sources.some((sf) => /@trpc\/(?:client|react-query|next|tanstack-react-query)/.test(sf.text))) return () => null;

  /** The procedure path a chain has walked since the client (`[]` is the client itself), and the router it is typed with. */
  type Chain = { path: string[]; router: string | null };
  const chains = new Map<ts.Node, Chain | null>();
  const chainOf = (e0: ts.Expression): Chain | null => {
    const e = bare(e0);
    const had = chains.get(e);
    if (had !== undefined) return had;
    chains.set(e, null);
    let r: Chain | null = null;
    if (ts.isPropertyAccessExpression(e)) {
      const of = chainOf(e.expression);
      r = of && { ...of, path: [...of.path, e.name.text] };
    } else if (ts.isCallExpression(e)) {
      const name = calledName(e);
      if (CREATORS.test(name)) r = { path: [], router: e.typeArguments?.[0]?.getText().replace(/\s+/g, " ") ?? null };
      else if (SAME.test(name)) {
        // `useTRPC` comes out of `createTRPCContext<AppRouter>()`, taken apart.
        if (ts.isPropertyAccessExpression(e.expression)) r = chainOf(e.expression.expression);
        else {
          const b = d.declaration(e.expression);
          const v = b && ts.isBindingElement(b) ? b.parent.parent : undefined;
          const from = v && ts.isVariableDeclaration(v) && v.initializer ? bare(v.initializer) : undefined;
          if (from && ts.isCallExpression(from) && calledName(from) === "createTRPCContext") r = { path: [], router: from.typeArguments?.[0]?.getText() ?? null };
        }
        if (r && r.path.length) r = null;
      }
    } else if (ts.isIdentifier(e)) {
      const v = d.declaration(e);
      if (v && ts.isVariableDeclaration(v) && v.initializer) r = chainOf(v.initializer);
      else if (v && ts.isBindingElement(v) && ts.isVariableDeclaration(v.parent.parent) && v.parent.parent.initializer) {
        const of = chainOf(v.parent.parent.initializer), k = keyOf(v.propertyName ?? (ts.isIdentifier(v.name) ? v.name : undefined));
        r = of && k ? { ...of, path: [...of.path, k] } : null;
      }
    }
    chains.set(e, r);
    return r;
  };

  /**
   * `client.orders.create.useMutation(…)`: the procedure and what is done with it. A hook may also hand over the function
   * without calling it (`return client.orders.list.useQuery`): `call` is then `null` and `at` its place.
   */
  type Op = { at: ts.Node; call: ts.CallExpression | null; proc: string; op: string; router: string | null };
  const opOf = (n: ts.Node): Op | null => {
    const call = ts.isCallExpression(n) ? n : null, f = call ? call.expression : n;
    if (!ts.isPropertyAccessExpression(f) || (!READS.test(f.name.text) && !WRITES.test(f.name.text))) return null;
    if (!call && ((ts.isCallExpression(f.parent) && f.parent.expression === f) || !/^use/.test(f.name.text))) return null;
    const c = chainOf(f.expression);
    return c && c.path.length ? { at: n, call, proc: c.path.join("."), op: f.name.text, router: c.router } : null;
  };

  /** What a value is: a tRPC hook not called yet, its result, one of the result's parts, or an object that carries them. */
  type Val = { k: "hook" | "result"; at: ts.Node } | { k: "part"; at: ts.Node; name: string } | { k: "object"; node: ts.ObjectLiteralExpression } | null;
  // Followed as far as it goes; only what leads back to itself (`a = { ...a }`) is cut.
  const walking = new Map<ts.Node, Set<string>>();
  const once = <T>(n: ts.Node, what: string, f: () => T): T | null => {
    const on = walking.get(n) ?? new Set<string>();
    if (on.has(what)) return null;
    walking.set(n, on.add(what));
    try {
      return f();
    } finally {
      on.delete(what);
    }
  };
  const memberOf = (v: Val, name: string): Val => (v?.k === "object" ? once(v.node, `.${name}`, () => memberIn(v, name)) : memberIn(v, name));
  const memberIn = (v: Val, name: string): Val => {
    if (v?.k === "result") return { k: "part", at: v.at, name };
    if (v?.k !== "object") return null;
    for (const p of [...v.node.properties].reverse()) {
      if (ts.isSpreadAssignment(p)) {
        const r = memberOf(valueOf(p.expression), name);
        if (r) return r;
      } else if (keyOf(p.name) === name) return ts.isPropertyAssignment(p) ? valueOf(p.initializer) : ts.isShorthandPropertyAssignment(p) ? ofDeclaration(d.checker.getShorthandAssignmentValueSymbol(p)?.declarations?.[0]) : null;
    }
    return null;
  };
  const ofDeclaration = (v: ts.Declaration | undefined): Val => {
    if (v && ts.isVariableDeclaration(v) && v.initializer) return valueOf(v.initializer);
    if (v && ts.isBindingElement(v) && ts.isObjectBindingPattern(v.parent) && ts.isVariableDeclaration(v.parent.parent) && v.parent.parent.initializer) {
      const k = keyOf(v.propertyName ?? (ts.isIdentifier(v.name) ? v.name : undefined));
      return k && !v.dotDotDotToken ? memberOf(valueOf(v.parent.parent.initializer), k) : null;
    }
    return null;
  };
  const valueOf = (e: ts.Expression): Val => once(bare(e), "value", () => valueIn(bare(e)));
  const valueIn = (e: ts.Expression): Val => {
    if (ts.isObjectLiteralExpression(e)) return { k: "object", node: e };
    if (ts.isIdentifier(e)) return ofDeclaration(d.declaration(e));
    const own = opOf(e);
    if (own) return /^use/.test(own.op) ? { k: own.call ? "result" : "hook", at: e } : null;
    if (ts.isPropertyAccessExpression(e)) return memberOf(valueOf(e.expression), e.name.text);
    if (!ts.isCallExpression(e)) return null;
    const called = bare(e.expression), made = ts.isCallExpression(called) || ts.isIdentifier(called) ? valueOf(called) : null;
    if (made?.k === "hook") return { k: "result", at: made.at };
    // A hook of the project: what it gives back.
    for (const r of returned(functionOf(d.declaration(ts.isPropertyAccessExpression(e.expression) ? e.expression.name : e.expression)))) {
      const v = valueOf(r);
      if (v) return v;
    }
    return null;
  };

  const known = (s: CallSide | null): CallSide | null => (s && (s.shape || !/^(?:any|unknown|error|never|infer|z\.infer.*)$/.test(s.type)) ? s : null);
  const NOTHING: CallSide = { type: "no input", shape: {} };
  const inputOf = (a: ts.Expression | undefined): CallSide | null => {
    const x = a && bare(a);
    if (!x || (ts.isIdentifier(x) && x.text === "undefined")) return NOTHING;
    // `id as number` and `Number(id)` say the type on their own.
    const made = ts.isCallExpression(x) && ts.isIdentifier(x.expression) ? { Number: "number", parseInt: "number", parseFloat: "number", String: "string", Boolean: "boolean" }[x.expression.text] : undefined;
    if (made) return { type: made };
    const side = known(d.sideOf(a!)) ?? known(d.sideOf(x));
    if (side?.shape) return side;
    // Part of it has no type here (a spread of something from a library): the fields it names are still known.
    const lit = literalOf(x);
    return lit ? named(lit) : side;
  };
  /** The object written for a value: in place, in its variable, or on the side of `a && {…}`, `{…} || b`, `c ? {…} : d`. */
  const literalOf = (e: ts.Expression): ts.ObjectLiteralExpression | null => once(bare(e), "literal", () => literalIn(bare(e)));
  const literalIn = (e: ts.Expression): ts.ObjectLiteralExpression | null => {
    if (ts.isObjectLiteralExpression(e)) return e;
    if (ts.isBinaryExpression(e)) return literalOf(e.right) ?? literalOf(e.left);
    if (ts.isConditionalExpression(e)) return literalOf(e.whenTrue) ?? literalOf(e.whenFalse);
    const v = ts.isIdentifier(e) ? d.declaration(e) : undefined;
    return v && ts.isVariableDeclaration(v) && v.initializer ? literalOf(v.initializer) : null;
  };
  const named = (o: ts.ObjectLiteralExpression): CallSide => {
    const shape: Shape = {}, rest: string[] = [];
    const typed = (t: ts.Type) => { const text = d.textOf(t); return /\b(?:any|error)\b/.test(text) ? "unknown" : text; };
    for (const p of o.properties) {
      if (ts.isSpreadAssignment(p)) {
        // `...(x ? { x } : {})`: fields that may come.
        const inner = literalOf(p.expression), side = inner && once(inner, "named", () => named(inner));
        if (side) for (const [k, v] of Object.entries(side.shape!)) { if (k === "...") rest.push(v); else shape[k.endsWith("?") ? k : `${k}?`] = v; }
        else rest.push(bare(p.expression).getText().replace(/\s+/g, " "));
        continue;
      }
      const k = keyOf(p.name);
      if (k) shape[k] = ts.isPropertyAssignment(p) ? typed(d.checker.getTypeAtLocation(p.initializer)) : "unknown";
    }
    return { type: "object", shape: { ...shape, ...(rest.length ? { "...": rest.join(", ") } : {}) } };
  };
  /** Several places send it: a field some of them leave out may not come. */
  const together = (xs: CallSide[]): CallSide | null => {
    const shapes = xs.map((x) => x.shape);
    if (!xs.length || shapes.some((s) => !s)) return xs[0] ? { type: [...new Set(xs.map((x) => x.type))].join(" | ") } : null;
    const out: Shape = {}, seen = new Map<string, { type: string; n: number; opt: boolean }>();
    for (const s of shapes) for (const [k, v] of Object.entries(s!)) {
      const n = k.replace(/\?$/, ""), was = seen.get(n);
      seen.set(n, { type: was && was.type !== "unknown" ? was.type : v, n: (was?.n ?? 0) + 1, opt: (was?.opt ?? false) || n !== k });
    }
    for (const [k, v] of [...seen].sort(([a], [b]) => cmp(a, b))) out[k !== "..." && (v.opt || v.n < xs.length) ? `${k}?` : k] = v.type;
    return { type: [...new Set(xs.map((x) => x.type))].join(" | "), shape: out };
  };

  // Where each `useMutation` is fired: its result travels through hooks and destructuring, to any file.
  let fired: Map<ts.Node, Array<CallSide | null>> | null = null;
  const firedAt = (at: ts.Node) => {
    if (!fired) {
      fired = new Map();
      for (const sf of d.sources) {
        const see = (n: ts.Node): void => {
          if (ts.isCallExpression(n)) {
            const f = bare(n.expression), v = opOf(n) ? null : ts.isIdentifier(f) || ts.isPropertyAccessExpression(f) || ts.isCallExpression(f) ? valueOf(f) : null;
            // `mutate(input)`, or the hook another one handed over (`useOrders()(input)`).
            if (v && ((v.k === "part" && SENDS.has(v.name)) || v.k === "hook")) fired!.set(v.at, [...(fired!.get(v.at) ?? []), inputOf(n.arguments[0])]);
          }
          ts.forEachChild(n, see);
        };
        see(sf);
      }
    }
    return fired.get(at) ?? [];
  };

  /** What the hook of the project that holds the call gives to whoever uses it. */
  const hookOf = (at: ts.Node, op: string): CallHook | null => {
    let f: ts.Node | undefined = at.parent, name: string | null = null;
    for (; f && !ts.isSourceFile(f); f = f.parent) {
      if (!ts.isFunctionLike(f)) continue;
      const own = (f as ts.FunctionDeclaration).name ?? (ts.isVariableDeclaration(f.parent) ? f.parent.name : undefined);
      if (own && ts.isIdentifier(own) && /^use[A-Z]/.test(own.text)) {
        name = own.text;
        break;
      }
    }
    if (!name || !f) return null;
    // A request made along the way (`utils.x.fetch()` in an `onSuccess`) is not what the hook gives.
    if (!/^use/.test(op)) return { name };
    const declared = (f as ts.FunctionDeclaration).type;
    const part = (v: Val): string | null => {
      if (v?.k === "result" || v?.k === "hook") return v.at === at ? (v.k === "hook" ? "$hook" : "$result") : null;
      if (v?.k !== "part" || v.at !== at) return null;
      return v.name === "data" ? "$data" : SENDS.has(v.name) ? "$send" : /^is[A-Z]/.test(v.name) ? "boolean" : (STATUS[v.name] ?? "unknown");
    };
    const say = (e: ts.Expression): string => {
      const x = bare(e), direct = part(valueOf(x));
      if (direct && direct !== "unknown") return direct;
      // `data ?? []`: still the output.
      if (ts.isBinaryExpression(x) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(x.operatorToken.kind)) {
        const left = part(valueOf(x.left));
        if (left) return left;
      }
      const text = d.textOf(d.checker.getTypeAtLocation(x));
      return /\b(?:any|error)\b/.test(text) ? "unknown" : text;
    };
    let gives: CallHook["gives"] | null = null;
    for (const r of returned(f)) {
      const x = bare(r), v = part(valueOf(x));
      if (v === "$result" || v === "$hook") gives = v;
      else if (ts.isObjectLiteralExpression(x)) {
        const out: Shape = {};
        for (const p of x.properties) {
          if (ts.isSpreadAssignment(p)) {
            if (part(valueOf(p.expression)) === "$result") out["..."] = "$result";
            continue;
          }
          const k = keyOf(p.name);
          if (!k) continue;
          if (ts.isPropertyAssignment(p)) out[k] = say(p.initializer);
          else if (ts.isShorthandPropertyAssignment(p)) {
            const s = d.checker.getShorthandAssignmentValueSymbol(p), w = part(ofDeclaration(s?.declarations?.[0]));
            const text = s ? d.textOf(d.checker.getTypeOfSymbolAtLocation(s, p)) : "unknown";
            out[k] = w && w !== "unknown" ? w : /\b(?:any|error)\b/.test(text) ? "unknown" : text;
          } else out[k] = "function";
        }
        gives = out;
      } else if (v) gives = v;
      if (gives) break;
    }
    return { name, ...(gives ? { gives } : declared ? { gives: declared.getText().replace(/\s+/g, " ") } : {}) };
  };

  // One link per client; the first one found with its URL says where the server is.
  let base: Part[] | null = null;
  for (const sf of d.sources) {
    if (base || !/Link\s*\(/.test(sf.text)) continue;
    const see = (n: ts.Node): void => {
      if (base) return;
      if (ts.isCallExpression(n) && LINKS.test(calledName(n)) && n.arguments[0] && ts.isObjectLiteralExpression(n.arguments[0])) {
        const u = n.arguments[0].properties.find((p) => keyOf(p.name) === "url");
        if (u && ts.isPropertyAssignment(u)) base = d.evaluate(u.initializer);
      }
      ts.forEachChild(n, see);
    };
    see(sf);
  }
  const root: Part[] = base ?? [{ lit: d.mount }];

  return (n) => {
    const o = opOf(n);
    if (!o) return null;
    const write = WRITES.test(o.op);
    // `mutate(input)` on the client itself sends right there; `useMutation()` sends wherever its `mutate` is called.
    const sent = o.call && (!write || o.op === "mutate") ? [inputOf(o.call.arguments[0])] : firedAt(o.at);
    const all = sent.every((x) => x) ? together(sent as CallSide[]) : null;
    const hook = hookOf(o.at, o.op);
    return { method: write ? "POST" : "GET", url: [...root, { lit: `/${o.proc}` }], fields: { ...(all ? { sends: all } : {}), ...(o.router ? { router: o.router } : {}), ...(hook ? { hook } : {}) } };
  };
}
