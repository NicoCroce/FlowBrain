import { cmp } from "@flowbrain/core";
import { joinImported } from "../imported.js";
import type { ImportedFile, RawFile, Invocation, UnresolvedCall } from "../types.js";
import { utilType } from "./common.js";
import type { FileBase, BaseCall, BaseSymbol } from "./types.js";

/**
 * Name resolution of the base (dec. 284), without types: a call goes to a repo symbol only if the imports and what the
 * code itself declares say so (the written type of a parameter or a field, the class a variable is created with,
 * `self`/`this`, the receiver of a Go method, the Go or Java package, the C# namespace). What cannot be resolved and is
 * called like some repo method stays in `unresolved` with its candidates: a flagged gap, never a relation. A call to
 * something the repo does not declare (a library) is not a gap.
 */

interface Class {
  base: FileBase;
  s: BaseSymbol;
  methods: Map<string, BaseSymbol>;
}

export interface ResolverOptions {
  /** Go: the module of each `go.mod` of the repo (`folder` relative to the root, `""` for the root). */
  goModules?: Array<{ folder: string; module: string }>;
}

const dir = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
/** `app/repo.py` → `app.repo`; `app/__init__.py` → `app`. */
const pythonModule = (path: string) =>
  path
    .replace(/\.pyi?$/, "")
    .replace(/\/__init__$/, "")
    .split("/")
    .join(".");
const OWN_RECEIVER = new Set(["self", "this", "cls", "base", "super", "super()", "Me"]);

/** Resolution of the calls of a repo: one `RawFile` per base file, with symbols, invocations and gaps. */
export function resolveBase(bases: FileBase[], options: ResolverOptions = {}): RawFile[] {
  // ---------- indexes ----------
  const classes = new Map<string, Class[]>();
  const classOf = new Map<string, Class>();
  const functions = new Map<string, Map<string, BaseSymbol>>();
  const methodsByName = new Map<string, Set<string>>();
  const byFile = new Map(bases.map((b) => [b.path, b]));
  for (const b of bases) {
    const fs = new Map<string, BaseSymbol>();
    functions.set(b.path, fs);
    for (const s of b.symbols) {
      if (s.type === "class" || s.type === "interface") {
        const c: Class = { base: b, s, methods: new Map() };
        (classes.get(s.name) ?? classes.set(s.name, []).get(s.name)!).push(c);
        classOf.set(`${b.path}#${s.name}`, c);
      } else if (s.type === "function") fs.set(s.name, s);
    }
    for (const s of b.symbols) {
      if (s.type !== "method" || !s.class) continue;
      const c = classOf.get(`${b.path}#${s.class}`);
      const short = s.name.slice(s.class.length + 1);
      // Go declares methods outside the struct and sometimes in another file of the package.
      const target = c ?? (b.language === "go" ? [...(classes.get(s.class) ?? [])].find((x) => dir(x.base.path) === dir(b.path)) : undefined);
      if (target && !target.methods.has(short)) target.methods.set(short, s);
      (methodsByName.get(short) ?? methodsByName.set(short, new Set()).get(short)!).add(s.class ? `${s.class}.${short}` : short);
    }
  }
  // Go: a struct without methods in its file, with methods in another file of the same package.
  for (const b of bases.filter((x) => x.language === "go")) {
    for (const s of b.symbols) {
      if (s.type !== "method" || !s.class || classOf.has(`${b.path}#${s.class}`)) continue;
      const c = (classes.get(s.class) ?? []).find((x) => dir(x.base.path) === dir(b.path));
      if (c && !c.methods.has(s.name.slice(s.class.length + 1))) c.methods.set(s.name.slice(s.class.length + 1), s);
    }
  }
  // Implementations: who inherits from whom (by short name, within the repo).
  const children = new Map<string, Class[]>();
  for (const cs of classes.values()) for (const c of cs) for (const b of c.s.bases ?? []) (children.get(b) ?? children.set(b, []).get(b)!).push(c);
  // Go: a struct implements an interface without declaring it: if it has all its methods (by name), it is an
  // implementation.
  const allGo = [...classes.values()].flat().filter((c) => c.base.language === "go");
  for (const i of allGo.filter((c) => c.s.type === "interface" && c.methods.size)) {
    for (const c of allGo) {
      if (c.s.type !== "class" || (c.s.bases ?? []).includes(i.s.name)) continue;
      if ([...i.methods.keys()].every((m) => c.methods.has(m))) (children.get(i.s.name) ?? children.set(i.s.name, []).get(i.s.name)!).push(c);
    }
  }

  // Python: module → file.
  const modPy = new Map<string, string[]>();
  for (const b of bases.filter((x) => x.language === "python")) {
    const m = pythonModule(b.path).split(".");
    // `src/app/repo.py` is imported as `app.repo` or `src.app.repo`: all suffixes are registered.
    for (let i = 0; i < m.length; i++) {
      const k = m.slice(i).join(".");
      (modPy.get(k) ?? modPy.set(k, []).get(k)!).push(b.path);
    }
  }
  const pythonFile = (fromCommit: FileBase, module: string): string | null => {
    let m = module;
    if (m.startsWith(".")) {
      const points = /^\.+/.exec(m)![0].length;
      let d = dir(fromCommit.path).split("/").filter(Boolean);
      d = d.slice(0, d.length - (points - 1));
      m = [...d, ...m.slice(points).split(".").filter(Boolean)].join(".");
      const exact = bases.find((b) => b.language === "python" && pythonModule(b.path) === m);
      return exact?.path ?? null;
    }
    const hits = modPy.get(m) ?? [];
    return hits.length === 1 ? hits[0]! : null;
  };
  // Go: import path → repo folder.
  const goFolder = (path: string): string | null => {
    for (const { folder, module } of options.goModules ?? []) {
      if (path === module) return folder;
      if (path.startsWith(module + "/")) return [folder, path.slice(module.length + 1)].filter(Boolean).join("/");
    }
    return null;
  };
  const folderFiles = (d: string) => bases.filter((b) => dir(b.path) === d);

  // ---------- per-file resolution ----------
  const out: RawFile[] = [];
  for (const b of bases) {
    const invokes: Invocation[] = [];
    const withoutResolver: UnresolvedCall[] = [];
    const imports = new Set<string>();
    const imported: ImportedFile[] = [];
    const symbols = new Map(b.symbols.map((s) => [s.name, s]));

    // What each import brings: local name → (file, name) or folder/module.
    const namesImported = new Map<string, { file: string; name: string }>();
    const modulesImported = new Map<string, string[]>();
    const visible = new Set<string>([b.module ?? ""]);
    const fqn = new Map<string, string>();
    for (const i of b.imports) {
      const had = new Set(imports);
      if (b.language === "python") {
        const a = pythonFile(b, i.module);
        if (i.names.length) {
          for (const n of i.names) {
            // `from package import module` brings a module, not a name.
            const sub = pythonFile(b, i.module.endsWith(".") ? `${i.module}${n.name}` : `${i.module}.${n.name}`);
            if (sub) {
              modulesImported.set(n.alias, [sub]);
              imports.add(sub);
            } else if (a) {
              namesImported.set(n.alias, { file: a, name: n.name });
              imports.add(a);
            }
          }
        } else if (a) {
          modulesImported.set(i.alias ?? i.module, [a]);
          imports.add(a);
        }
        if (i.all && a) for (const s of byFile.get(a)?.symbols ?? []) if (s.type !== "method") namesImported.set(s.name, { file: a, name: s.name });
      } else if (b.language === "go") {
        const c = goFolder(i.module);
        if (c !== null) {
          const fs = folderFiles(c).map((x) => x.path);
          modulesImported.set(i.alias ?? i.module.split("/").pop()!, fs);
          for (const f of fs) imports.add(f);
        }
      } else if (b.language === "java" || b.language === "kotlin" || b.language === "csharp") {
        if (i.all) visible.add(i.module);
        else {
          const parts = i.module.split(".");
          const short = i.alias ?? parts[parts.length - 1]!;
          fqn.set(short, i.module);
          visible.add(parts.slice(0, -1).join("."));
          if (b.language === "csharp") visible.add(i.module);
        }
      } else if (b.language === "ruby") {
        const a = i.module.replace(/^\.\//, "");
        const hit = bases.find((x) => x.path === a || x.path === `${a}.rb` || x.path.endsWith(`/${a}.rb`));
        if (hit) imports.add(hit.path);
      }
      for (const f of imports) if (!had.has(f) && f !== b.path) imported.push({ file: f, line: i.line });
    }

    /**
     * The repo class with this short name that this file sees (by import, package, namespace or, if unique, by name).
     */
    const cls = (name: string): Class[] => {
      const short = utilType(name);
      const imp = namesImported.get(short);
      if (imp) {
        const c = classOf.get(`${imp.file}#${imp.name}`);
        return c ? [c] : [];
      }
      const allMatches = classes.get(short) ?? [];
      if (allMatches.length <= 1) return allMatches;
      const own = allMatches.filter((c) => c.base.path === b.path);
      if (own.length) return own;
      const f = fqn.get(short);
      if (f) {
        const hit = allMatches.filter((c) => `${c.base.module ?? ""}.${c.s.name}` === f);
        if (hit.length) return hit;
      }
      if (b.language === "go") {
        const same = allMatches.filter((c) => dir(c.base.path) === dir(b.path));
        if (same.length) return same;
      }
      const vis = allMatches.filter((c) => visible.has(c.base.module ?? ""));
      return vis.length ? vis : allMatches;
    };

    /** The method `m` of a class or of its repo bases; if it is abstract (interface), its implementations. */
    const methodIn = (c: Class, m: string, views = new Set<Class>()): Array<{ c: Class; s: BaseSymbol }> => {
      if (views.has(c)) return [];
      views.add(c);
      const own = c.methods.get(m);
      if (own && c.s.type !== "interface") return [{ c, s: own }];
      // An interface (or a method not defined here): its implementations in the repo.
      if (c.s.type === "interface" || !own) {
        for (const base of c.s.bases ?? []) {
          for (const cb of cls(base)) {
            const r = methodIn(cb, m, views);
            if (r.length) return r;
          }
        }
      }
      if (c.s.type === "interface" || own) {
        const impls: Array<{ c: Class; s: BaseSymbol }> = [];
        const stack = [...(children.get(c.s.name) ?? [])];
        const hViews = new Set<Class>();
        while (stack.length) {
          const h = stack.pop()!;
          if (hViews.has(h)) continue;
          hViews.add(h);
          const s = h.methods.get(m);
          if (s && h.s.type !== "interface") impls.push({ c: h, s });
          else stack.push(...(children.get(h.s.name) ?? []));
        }
        if (impls.length) return impls;
        if (own) return [{ c, s: own }];
      }
      return [];
    };

    const localType = (l: BaseCall, name: string): string | null => {
      const ls = b.local.filter((x) => x.from === l.from && x.name === name && x.line <= l.line);
      // One of the file, that every function sees (`service = AuthService()` in a FastAPI module): unless a function has its own.
      const all = ls.length || l.from === null ? ls : b.local.filter((x) => x.from === null && x.name === name);
      return all.length ? all[all.length - 1]!.type : null;
    };

    /** The type (short name) of a call's receiver, by what the code declares; `null` if unknown. */
    const receiverType = (l: BaseCall, s: BaseSymbol | undefined, own: Class | null): string | null => {
      const r = l.receiver!.replace(/^@/, "self.").replace(/^\$this->/, "this.");
      const parts = r.split(".");
      // Ruby: `X.new.method(...)` → an instance of X.
      if (b.language === "ruby" && parts.length === 2 && parts[1] === "new" && cls(parts[0]!).length) return parts[0]!;
      const fieldOf = (c: Class | null, n: string) => c?.s.fields?.find((x) => x.name === n)?.type ?? null;
      if (OWN_RECEIVER.has(r) || (s?.receiver && r === s.receiver)) return own?.s.name ?? null;
      if (parts.length === 2 && (OWN_RECEIVER.has(parts[0]!) || (s?.receiver && parts[0] === s.receiver))) {
        // The field may be inherited from a repo base (it terminates because it does not repeat classes).
        const views = new Set<Class>();
        for (let c: Class | null = own; c && !views.has(c); c = (c.s.bases ?? []).flatMap((x) => cls(x))[0] ?? null) {
          views.add(c);
          const t = fieldOf(c, parts[1]!);
          if (t) return t;
        }
        return null;
      }
      // `new X(...).m()` (Java, C#) or `X(...).m()` (Kotlin): the receiver is an instance of X.
      const created = /^new\s+([\w.]+)\s*(?:<[^>]*>)?\s*\(/.exec(r)?.[1] ?? (b.language === "kotlin" ? /^([A-Z]\w*)\s*\(/.exec(r)?.[1] : undefined);
      if (created && cls(created).length) return utilType(created);
      if (parts.length === 1) {
        const p = s?.params?.find((x) => x.name === r)?.type;
        if (p) return utilType(p);
        const local = localType(l, r);
        if (local) return local;
        // Java, C# and Kotlin name their fields without `this.`.
        if (b.language !== "python" && b.language !== "go") {
          const t = fieldOf(own, r);
          if (t) return t;
        }
        if (cls(r).length) return r;
      }
      return null;
    };

    for (const l of b.calls) {
      if (!l.from) continue;
      const s = symbols.get(l.from);
      const own = s?.class ? (classOf.get(`${b.path}#${s.class}`) ?? cls(s.class)[0] ?? null) : s?.type === "class" ? (classOf.get(`${b.path}#${s.name}`) ?? null) : null;
      const targets: Array<{ file: string; symbol: string }> = [];
      let reason: string | null = null;
      let candidates: string[] | null = null;
      const toMethods = (cs: Class[], m: string) => {
        const hits = cs.flatMap((c) => methodIn(c, m));
        const unique = [...new Map(hits.map((h) => [`${h.c.base.path}#${h.s.name}`, h])).values()];
        if (unique.length === 1) targets.push({ file: unique[0]!.c.base.path, symbol: unique[0]!.s.name });
        else if (unique.length > 1) {
          reason = `${cs[0]!.s.name} has ${unique.length} implementations of ${m}: the code does not say which one`;
          candidates = unique.map((h) => h.s.name).sort(cmp);
        }
      };
      if (l.receiver === null) {
        // Bare call: function of the file, of the package (Go), imported, own method (Java, C#, Ruby, Kotlin) or
        // constructor.
        const imp = namesImported.get(l.name);
        const local = functions.get(b.path)?.get(l.name);
        if (local) targets.push({ file: b.path, symbol: local.name });
        else if (imp) {
          const f = functions.get(imp.file)?.get(imp.name);
          const c = classOf.get(`${imp.file}#${imp.name}`);
          if (f) targets.push({ file: imp.file, symbol: f.name });
          else if (c) toMethods([c], "__init__");
        } else if (b.language === "go" || b.language === "kotlin") {
          const same = folderFiles(dir(b.path)).flatMap((x) => {
            const f = functions.get(x.path)?.get(l.name);
            return f && (b.language === "go" || x.module === b.module) ? [{ file: x.path, symbol: f.name }] : [];
          });
          if (same.length === 1) targets.push(same[0]!);
          else if (own) toMethods([own], l.name);
        } else if (own && b.language !== "python") toMethods([own], l.name);
        else if (b.language === "python" && cls(l.name).length) toMethods(cls(l.name), "__init__");
      } else {
        const t = receiverType(l, s, own);
        if (t) {
          const cs = cls(t);
          if (cs.length) toMethods(cs, l.name);
        } else {
          // An imported module or package (`repo.find()`, `store.NewStore()`).
          const fs = modulesImported.get(l.receiver);
          if (fs) {
            const hits = fs.flatMap((f) => {
              const fn = functions.get(f)?.get(l.name);
              if (fn) return [{ file: f, symbol: fn.name }];
              const c = classOf.get(`${f}#${l.name}`);
              return c && c.methods.has("__init__") ? [{ file: f, symbol: `${l.name}.__init__` }] : [];
            });
            if (hits.length === 1) targets.push(hits[0]!);
          }
        }
        if (!targets.length && !candidates && !t) {
          const cands = methodsByName.get(l.name);
          // Neither the receiver nor its type is written, and the repo has methods with that name: flagged gap. The
          // result of another call (`session.query(User).get`) is not counted: without types you never know what it
          // returns, and
          // comparing it by name with the repo's methods would fill the coverage with false gaps.
          if (cands?.size && !modulesImported.has(l.receiver) && !l.receiver.includes("(")) {
            reason = `the receiver ${l.receiver} has no declared type`;
            candidates = [...cands].sort(cmp);
          }
        }
      }
      for (const d of targets) {
        if (d.file === b.path && d.symbol === l.from) continue;
        if (invokes.some((i) => i.line === l.line && i.file === d.file && i.symbol === d.symbol && i.from === l.from)) continue;
        invokes.push({ from: l.from, file: d.file, symbol: d.symbol, line: l.line, ...(l.onFailure ? { onFailure: true as const } : {}) });
      }
      if (!targets.length && candidates) {
        const rawCall = `${l.receiver ? `${l.receiver}.` : ""}${l.name}`;
        if (!withoutResolver.some((x) => x.line === l.line && x.call === rawCall)) withoutResolver.push({ from: l.from, line: l.line, call: rawCall, candidates, ...(reason ? { reason } : {}) });
      }
    }

    imports.delete(b.path);
    const a: RawFile = {
      language: b.language,
      path: b.path,
      symbols: b.symbols.map((s) => ({ line: s.line, name: s.name, type: s.type, end: s.end })).sort((x, y) => x.line - y.line || cmp(x.name, y.name)),
    };
    if (imports.size) a.imports = [...imports].sort(cmp);
    if (imported.length) a.imported = joinImported(imported);
    if (invokes.length) a.invokes = invokes.sort((x, y) => x.line - y.line || cmp(x.symbol, y.symbol));
    if (withoutResolver.length) a.unresolved = withoutResolver;
    if (b.errors.length) a.readIssues = b.errors.map((n) => ({ line: n, type: "syntax" as const, detail: "syntax error: the file was read partially (tree-sitter)" }));
    out.push(a);
  }
  return out.sort((x, y) => cmp(x.path, y.path));
}
