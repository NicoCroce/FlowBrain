import { readText } from "./read-text.js";
import { dirname, join, resolve } from "node:path";
import ts from "typescript";
import { IS_TEST, cmp, cleanUrl, normalizePath, toPosix, normalizeEol } from "@flowbrain/core";
import { joinImported } from "./imported.js";
import { tsRoot } from "./ts-paths.js";
import { analyzeUrl, type Part } from "./url.js";
import { trpcClient } from "./ts-trpc-client.js";
import { everyMs, isCron, readProtos, rpcOf, cronPath, grpcPath, protoService, type ProtoService } from "./entrypoints.js";
import { libraryByAliasOf, librariesByAlias } from "./alias.js";
import { MINIMAL_LIB, MINIMAL_LIB_PATH } from "./minimal-lib.js";
import { readContracts } from "./ts-contracts.js";
import { routesFolders, endpointNuxt, layoutsOf, fileRoute, type RoutesFolder, type FileRoute } from "./file-routes.js";
import {
  type SymbolRef,
  emptyExtraction,
  packageName,
  packageOf,
  type TableAccess,
  type RawFile,
  type UnresolvedCall,
  type Reference,
  type RawEndpoint,
  type Extraction,
  type Shape,
  type RawCall,
  type RawModel,
  type Parser,
  type SourceRepo,
  type Symbol,
  type Binding,
  type Dispatch,
  type ImportedFile,
  type Invocation,
  type RawComponent,
  type PackageUse,
  type CallFields,
  type CallSide,
  type RawScreen,
} from "./types.js";

/**
 * ts-parser: TypeScript compiler API, no LLM. Extracts:
 * - endpoints of Express, Fastify, NestJS and Next's `app/**\/route.ts` routes;
 * - outgoing calls with `fetch`, `axios`, Angular `HttpClient`, `ky` and Nuxt's `$fetch`/`ofetch`/`useFetch` (including
 *   instances with a base: `axios.create({ baseURL })`, `ky.create({ prefixUrl })`, `ofetch.create`);
 * - Prisma models (schema.prisma) and TypeORM models (`@Entity`), and Prisma's `x.<model>.<op>()` accesses;
 * - symbols: functions, classes and their methods, interfaces, types and enums, with their line range;
 * - which repo files each file imports and which methods or functions of other files each method calls (calls to an
 *   interface or an abstract method are attributed to the classes that implement it). Module resolution only follows
 *   relative imports inside the repo: the result does not depend on node_modules.
 */

const EXT_TS = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const HTTP_METHODS = ["get", "post", "put", "patch", "delete", "head", "options"] as const;
const OPS_PRISMA_WRITE = new Set(["create", "createMany", "update", "updateMany", "upsert", "delete", "deleteMany"]);
/** Kysely: query builder method → verb on the table of the first argument. */
/**
 * Tables named in a hand-written SQL: INSERT/REPLACE INTO, UPDATE and DELETE FROM write; FROM and JOIN read. It ignores
 * CTEs (`WITH x AS`) and the `FROM` of functions (`EXTRACT(YEAR FROM date)`, `TRIM(x FROM y)`).
 */
/** CTE names (`WITH x AS (…), y AS (…)`) in lowercase. */
/** Properties and attributes that receive an error handler (`onError`, `onFailure`, `onRejected`, `errorHandler`). */
const ERROR_HANDLER = /^["']?(on(Error|Failure|Fail|Reject(ed)?|Exception)|(error|exception|failure)Handler|handle(Error|Exception|Failure))["']?$/;

export function sqlConsts(sql: string): Set<string> {
  return new Set([...sql.matchAll(/(?:\bwith(?:\s+recursive)?|,)\s+(\w+)\s+as\s*\(/gi)].map((m) => m[1]!.toLowerCase()));
}

export function sqlTables(sql: string): Array<{ table: string; verb: "reads_from" | "writes_to"; hops: number }> {
  const out: Array<{ table: string; verb: "reads_from" | "writes_to"; hops: number }> = [];
  // Name with optional quotes (`x`, "x", [x]) and optional schema: it keeps the table.
  const name = "[`\"\\[]?(?:\\w+[`\"\\]]?\\.[`\"\\[]?)?(\\w+)[`\"\\]]?";
  const consts = sqlConsts(sql);
  const jumps = (i: number) => (sql.slice(0, i).match(/\n/g) ?? []).length;
  const busy = new Set<number>();
  const add = (m: RegExpMatchArray, verb: "reads_from" | "writes_to") => {
    const table = m[1]!;
    if (consts.has(table.toLowerCase()) || /^(select|set|values|dual|lateral|unnest|json_table)$/i.test(table)) return;
    out.push({ table, verb, hops: jumps(m.index!) });
  };
  for (const m of sql.matchAll(new RegExp("\\b(?:insert\\s+(?:ignore\\s+)?into|replace\\s+into|(?<!\\bkey\\s+)update(?:\\s+ignore)?|delete\\s+from)\\s+" + name, "gi"))) {
    busy.add(m.index! + m[0].length);
    add(m, "writes_to");
  }
  for (const m of sql.matchAll(new RegExp("\\b(?:from|join)\\s+" + name, "gi"))) {
    if (busy.has(m.index! + m[0].length)) continue;
    const before = sql.slice(0, m.index!);
    const opens = before.lastIndexOf("(");
    if (opens >= 0 && !before.slice(opens).includes(")") && /\b(extract|trim|substring|position|overlay)\s*$/i.test(before.slice(0, opens))) continue;
    add(m, "reads_from");
  }
  return out;
}

const OPS_KYSELY: Record<string, "reads_from" | "writes_to"> = {
  selectFrom: "reads_from",
  innerJoin: "reads_from",
  leftJoin: "reads_from",
  rightJoin: "reads_from",
  fullJoin: "reads_from",
  insertInto: "writes_to",
  replaceInto: "writes_to",
  updateTable: "writes_to",
  deleteFrom: "writes_to",
  mergeInto: "writes_to",
};
const OPS_PRISMA_READ = new Set(["findMany", "findUnique", "findUniqueOrThrow", "findFirst", "findFirstOrThrow", "count", "aggregate", "groupBy"]);
const DECORATORS_NEST: Record<string, string> = { All: "ALL", Get: "GET", Post: "POST", Put: "PUT", Patch: "PATCH", Delete: "DELETE", Head: "HEAD", Options: "OPTIONS" };

const isSourceTs = (a: string) => (EXT_TS.test(a) && !a.endsWith(".d.ts")) || EXT_SFC.test(a);
/** Single-file components (Vue, Svelte, Astro): their `<script>` is analyzed, with the same lines. */
const EXT_SFC = /\.(vue|svelte|astro)$/;
/** Name the compiler sees a single-file component with (`X.vue` → `X.vue.ts`). */
const SUFFIX_SFC = ".ts";
/**
 * The code of a single-file component as TypeScript: the content of its `<script>` (and Astro's frontmatter) in place,
 * and everything else blank, keeping the line breaks so the evidence points right.
 */
export function sfcScript(text: string): string {
  const out = text.replace(/[^\n]/g, " ").split("");
  const copy = (fromCommit: number, hasta: number) => {
    for (let i = fromCommit; i < hasta; i++) out[i] = text[i]!;
  };
  for (const m of text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    const ini = m.index! + m[0].indexOf(">") + 1;
    copy(ini, ini + m[1]!.length);
  }
  const astro = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (astro) copy(4, 4 + astro[1]!.length);
  // Always a module (a `<script setup>` without imports would be a loose script and could not be imported), at the end
  // so as not to move lines.
  return out.join("") + "\nexport {};";
}
const languageOf = (a: string) => (EXT_SFC.test(a) ? a.slice(a.lastIndexOf(".") + 1) : /\.(ts|tsx|mts|cts)$/.test(a) ? "typescript" : "javascript");
/**
 * Component name of a `.vue`/`.svelte`/`.astro` file: the file's (`BookingsView`), or its folder's if the file is
 * `index` or `+page`.
 */
export function sfcName(file: string): string {
  const parts = file.split("/");
  let base = parts.pop()!.replace(EXT_SFC, "");
  if (/^(index|\+page|\+layout|\+error|page|layout)$/i.test(base)) base = (parts.pop() ?? "root").replace(/[[\]()+.]/g, "") + (base.replace("+", "").charAt(0).toUpperCase() + base.replace("+", "").slice(1));
  // A route parameter per file (`[id].vue`, `[...slug].vue`, Nuxt 2's `_id.vue`): the folder and the parameter
  // (`usersId`).
  const param = /^(?:\[+(?:\.\.\.)?([^\]=]+)[^\]]*\]+|_([a-z]\w*))$/.exec(base);
  if (param) {
    const p = (param[1] ?? param[2])!;
    base = (parts.pop() ?? "root").replace(/[[\]()+.]/g, "") + p.charAt(0).toUpperCase() + p.slice(1);
  }
  return base.replace(/[^\w$]/g, "_");
}
/** `X.vue.ts` (as the compiler sees it) → `X.vue` (the repo file). */
const sfcReal = (r: string) => (r.endsWith(SUFFIX_SFC) && EXT_SFC.test(r.slice(0, -SUFFIX_SFC.length)) ? r.slice(0, -SUFFIX_SFC.length) : r);

export const tsParser: Parser = {
  name: "ts-parser",
  detect: (repo) => repo.files.some(isSourceTs) || repo.files.some((a) => a.endsWith(".prisma")),
  extract: (repo, progress) => extract(repo, progress),
};

/**
 * Workspace packages by name (`@acme/shared` → its folder and its entry in the repo), to resolve imports between
 * packages of a monorepo without going through `node_modules` (dec. 272). The entry comes from `exports["."]`, `types`,
 * `module`, `main` or `source` of the `package.json`; if it points to compiled output (`dist/`, `build/`, `lib/`,
 * `out/`) or is not in the repo, it falls back to the source (`src/…` with the TypeScript extension) or to
 * `src/index.*`/`index.*`.
 */
interface WorkspacePackage {
  dir: string;
  entry: string | null;
  exports: Record<string, unknown> | null;
}
function workspacePackages(repo: SourceRepo): Map<string, WorkspacePackage> {
  const hay = new Set(repo.files);
  const out = new Map<string, WorkspacePackage>();
  const EXTS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
  const fileOf = (dir: string, rel: string): string | null => {
    const clean = join(dir, rel).split("\\").join("/").replace(/^\.\//, "");
    const withoutExt = clean.replace(/\.d\.[cm]?ts$/, "").replace(/\.[cm]?[jt]sx?$/, "");
    const source = withoutExt.replace(new RegExp(`^(${dir ? dir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "/" : ""})(?:dist|build|lib|out)/`), "$1src/");
    for (const base of [clean, withoutExt, source, `${withoutExt}/index`, `${source}/index`]) {
      if (hay.has(base) && isSourceTs(base)) return base;
      for (const e of EXTS) if (hay.has(base + e)) return base + e;
    }
    return null;
  };
  const exportTarget = (v: unknown): string | null => {
    if (typeof v === "string") return v;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      for (const k of ["types", "source", "import", "module", "default", "require", "node"]) {
        const r = exportTarget((v as Record<string, unknown>)[k]);
        if (r) return r;
      }
    }
    return null;
  };
  for (const a of repo.files) {
    if (a !== "package.json" && !a.endsWith("/package.json")) continue;
    let pj: Record<string, unknown>;
    try {
      pj = JSON.parse(readText(join(repo.root, a))) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (typeof pj["name"] !== "string") continue;
    const dir = a.includes("/") ? a.slice(0, a.lastIndexOf("/")) : "";
    const exp = pj["exports"];
    const exports = exp && typeof exp === "object" && !Array.isArray(exp) && Object.keys(exp).some((k) => k.startsWith(".")) ? (exp as Record<string, unknown>) : null;
    const candidates = [exportTarget(exports ? exports["."] : exp), ...["types", "typings", "source", "module", "main"].map((k) => (typeof pj[k] === "string" ? (pj[k] as string) : null)), "src/index", "index"];
    let entry: string | null = null;
    for (const c of candidates) if (c && !entry) entry = fileOf(dir, c);
    out.set(pj["name"], { dir, entry, exports });
  }
  return out;
}

function createProgram(repo: SourceRepo, onRead?: () => void): { program: ts.Program; isOwn: (lit: string, relContainer: string) => boolean } {
  const options: ts.CompilerOptions = {
    noLib: true,
    noEmit: true,
    allowJs: true,
    checkJs: false,
    jsx: ts.JsxEmit.Preserve,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    types: [],
    skipLibCheck: true,
    experimentalDecorators: true,
  };
  const host = ts.createCompilerHost(options, true);
  // `paths` aliases (e.g. `@infra/*`) and `baseUrl` of each package's tsconfig, besides relative imports. The tsconfig
  // is the package's or, if it has none, the nearest one going up to the root (like `tsc`); `extends` is
  // followed by TypeScript itself (dec. 272).
  const hay = new Set(repo.files);
  const optionsByPackage = new Map<string, ts.CompilerOptions>();
  for (const pkg of repo.packages) {
    let tsconfigs = repo.files.filter((a) => {
      const dir = a.includes("/") ? a.slice(0, a.lastIndexOf("/")) : "";
      return dir === pkg && /(^|\/)[tj]sconfig[^/]*\.json$/.test(a);
    });
    // Without one of its own, the nearest one going up (`jsconfig.json` in a JavaScript project).
    for (let dir = pkg; !tsconfigs.length && dir; ) {
      dir = dir.includes("/") ? dir.slice(0, dir.lastIndexOf("/")) : "";
      tsconfigs = ["tsconfig.json", "jsconfig.json"].map((n) => (dir ? `${dir}/${n}` : n)).filter((t) => hay.has(t));
    }
    const o: ts.CompilerOptions = { ...options };
    for (const t of tsconfigs) {
      const abs = join(repo.root, t);
      const read = ts.readConfigFile(abs, ts.sys.readFile);
      if (read.error) continue;
      const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, join(abs, ".."), undefined, abs);
      if ((parsed.options.paths || parsed.options.baseUrl) && !o.paths && !o.baseUrl) {
        if (parsed.options.paths) o.paths = parsed.options.paths;
        o.baseUrl = parsed.options.baseUrl ?? join(abs, "..");
        if (parsed.options.pathsBasePath) o.pathsBasePath = parsed.options.pathsBasePath;
      }
    }
    optionsByPackage.set(pkg, o);
  }
  const workspace = workspacePackages(repo);
  // TypeScript reports every path with `/`, while `repo.root` is native (`\` on Windows): compare through `within`.
  const { within, withinOrEqual, relative: relToRoot } = tsRoot(repo.root);
  /** `@acme/shared` or `@acme/shared/sub`: the repo file it goes to, if it is a workspace package. */
  const ofWorkspace = (lit: string): string | null => {
    const name = packageName(lit);
    const p = workspace.get(name);
    if (!p) return null;
    const sub = lit.slice(name.length).replace(/^\//, "");
    if (!sub) return p.entry;
    const exp = p.exports?.[`./${sub}`];
    const target = typeof exp === "string" ? exp : exp && typeof exp === "object" ? ((exp as Record<string, unknown>)["types"] ?? (exp as Record<string, unknown>)["import"] ?? (exp as Record<string, unknown>)["default"]) : null;
    const EXTS = [".ts", ".tsx", ".mts", ".js", ".jsx", ".mjs"];
    const bases = [typeof target === "string" ? target : null, `src/${sub}`, sub].filter((x): x is string => !!x);
    for (const b of bases) {
      const clean = (p.dir ? `${p.dir}/` : "") + b.replace(/^\.\//, "").replace(/\.d\.[cm]?ts$/, "").replace(/\.[cm]?[jt]sx?$/, "");
      for (const c of [clean, `${clean}/index`]) for (const e of EXTS) if (hay.has(c + e)) return c + e;
    }
    return null;
  };
  // Only resolutions inside the repo: deterministic and independent of node_modules.
  host.resolveModuleNameLiterals = (literals, container, _redir, opts) => {
    const relContainer = within(container) ? relToRoot(container) : "";
    const o = optionsByPackage.get(packageOf(repo, relContainer)) ?? opts;
    return literals.map((lit) => {
      const ws = lit.text.startsWith(".") ? null : ofWorkspace(lit.text);
      if (ws) {
        const ext = /\.[cm]?tsx?$/.test(ws) ? (ws.endsWith(".tsx") ? ts.Extension.Tsx : ts.Extension.Ts) : ws.endsWith(".jsx") ? ts.Extension.Jsx : ts.Extension.Js;
        return { resolvedModule: { resolvedFileName: toPosix(join(repo.root, ws)), extension: ext, isExternalLibraryImport: false } };
      }
      const r = ts.resolveModuleName(lit.text, container, lit.text.startsWith(".") ? opts : o, host);
      const m = r.resolvedModule;
      if (!m || m.isExternalLibraryImport || !within(m.resolvedFileName) || m.resolvedFileName.includes("/node_modules/")) {
        return { resolvedModule: undefined };
      }
      return r;
    });
  };
  /**
   * An import that should go to a repo file: relative, from a workspace package, or matching a `paths` alias of the
   * package. If it was not resolved, it is a gap (`reading`), not an outside library. ¶
   */
  const isOwn = (lit: string, relContainer: string): boolean => {
    // Styles, images, data and other resources the bundler brings are not code: it is not a gap if they do not resolve.
    const ext = /\.([A-Za-z0-9]+)(?:\?.*)?$/.exec(lit.split("/").pop() ?? "")?.[1]?.toLowerCase();
    if (ext && !/^([cm]?[jt]sx?|vue|svelte|astro)$/.test(ext)) return false;
    // An import that leaves the repo (a `../../` that goes past the root, or an alias whose target is another folder,
    // like the neighboring package in a monorepo indexed as another brain) is not a file of the repo: it is not a gap
    // of this one.
    const inside = withinOrEqual;
    if (lit.startsWith(".")) return inside(resolve(repo.root, dirname(relContainer), lit));
    if (lit.startsWith("/")) return true;
    if (workspace.has(packageName(lit))) return true;
    const o = optionsByPackage.get(packageOf(repo, relContainer));
    const paths = o?.paths;
    if (!paths) return false;
    const base = o.pathsBasePath ?? o.baseUrl ?? repo.root;
    return Object.keys(paths).some((k) => {
      const matches = k.endsWith("*") ? lit.startsWith(k.slice(0, -1)) : lit === k;
      if (!matches) return false;
      const rest = k.endsWith("*") ? lit.slice(k.length - 1) : "";
      return (paths[k] ?? []).some((t) => inside(resolve(String(base), t.replace("*", rest))));
    });
  };
  // Single-file components enter as `X.vue.ts` with only their `<script>`; the imports of `./X.vue` go there. The
  // minimal types (`Promise`, `Array`, `Map`…) enter as a virtual file outside the repo.
  const original = host.getSourceFile.bind(host);
  host.getSourceFile = (name, language, onError, create) => {
    if (name === MINIMAL_LIB_PATH) return ts.createSourceFile(name, MINIMAL_LIB, language, true, ts.ScriptKind.TS);
    if (onRead && within(name)) onRead();
    if (name.endsWith(SUFFIX_SFC) && EXT_SFC.test(name.slice(0, -SUFFIX_SFC.length))) {
      const text = ts.sys.readFile(name.slice(0, -SUFFIX_SFC.length));
      return text === undefined ? undefined : ts.createSourceFile(name, sfcScript(normalizeEol(text)), language, true, ts.ScriptKind.TS);
    }
    return original(name, language, onError, create);
  };
  const exists = host.fileExists.bind(host);
  host.fileExists = (f) => (f === MINIMAL_LIB_PATH ? true : f.endsWith(SUFFIX_SFC) && EXT_SFC.test(f.slice(0, -SUFFIX_SFC.length)) ? exists(f.slice(0, -SUFFIX_SFC.length)) : exists(f));
  const resolverWithAlias = host.resolveModuleNameLiterals;
  host.resolveModuleNameLiterals = (literals, container, redir, opts, ...rest) => {
    const base = resolverWithAlias!(literals, container, redir, opts, ...rest);
    return literals.map((lit, i) => {
      if (!EXT_SFC.test(lit.text) || base[i]?.resolvedModule) return base[i]!;
      // Relative `./X.vue`, or with an alias (`@/components/X.vue`): the real file is looked up and pointed to its
      // `.ts` version.
      const relContainer = within(container) ? relToRoot(container) : "";
      const o = lit.text.startsWith(".") ? opts : (optionsByPackage.get(packageOf(repo, relContainer)) ?? opts);
      const r = ts.resolveModuleName(lit.text + SUFFIX_SFC, container, { ...o, allowImportingTsExtensions: true }, host).resolvedModule;
      return r && within(r.resolvedFileName) ? { resolvedModule: { resolvedFileName: r.resolvedFileName, extension: ts.Extension.Ts, isExternalLibraryImport: false } } : base[i]!;
    });
  };
  const files = repo.files.filter(isSourceTs).map((a) => join(repo.root, a) + (EXT_SFC.test(a) ? SUFFIX_SFC : ""));
  return { program: ts.createProgram([MINIMAL_LIB_PATH, ...files], options, host), isOwn };
}

function extract(repo: SourceRepo, progress?: (fraction: number) => void): Extraction {
  const out = emptyExtraction("ts-parser");
  // Approximate progress (measured on real repos): building the program (reading and parsing each file) is ~40% of the
  // time and the final per-file walk ~35%; the rest is spread across the intermediate passes.
  const tsSources = Math.max(1, repo.files.filter(isSourceTs).length);
  let read = 0;
  // CTEs may be declared in one fragment and used in another (`${ctes(…)} … ${FROM}`): they are filtered with those of
  // the whole repo.
  const repoConsts = new Set<string>();
  const ofSql = new Set<object>();
  const { program, isOwn } = createProgram(repo, progress && (() => progress(0.4 * Math.min(1, ++read / tsSources))));
  progress?.(0.4);
  const checker = program.getTypeChecker();
  const { within: inRepo, relative: relToRoot } = tsRoot(repo.root);
  const rel = (sf: ts.SourceFile) => sfcReal(relToRoot(sf.fileName));
  const line = (n: ts.Node) => n.getSourceFile().getLineAndCharacterOfPosition(n.getStart()).line + 1;

  // ---------- Prisma ----------
  for (const a of repo.files.filter((x) => x.endsWith(".prisma"))) {
    const text = readText(join(repo.root, a));
    const symbols: Symbol[] = [];
    const lines = text.split("\n");
    lines.forEach((l, i) => {
      const m = /^\s*model\s+(\w+)\s*\{/.exec(l);
      if (!m) return;
      symbols.push({ line: i + 1, name: m[1]!, type: "model" });
      let table: string | null = null;
      for (let j = i + 1; j < lines.length && !/^\s*}/.test(lines[j]!); j++) {
        const map = /@@map\(\s*"([^"]+)"\s*\)/.exec(lines[j]!);
        if (map) table = map[1]!;
      }
      out.models.push({ package: packageOf(repo, a), name: m[1]!, table, file: a, line: i + 1 });
    });
    out.files.push({ language: "prisma", path: a, symbols });
  }
  const prismaModels = new Map(out.models.map((m) => [m.name.charAt(0).toLowerCase() + m.name.slice(1), m.name]));

  // ---------- Resolution helpers ----------
  const resolver = (n: ts.Node): ts.Symbol | undefined => {
    let s = checker.getSymbolAtLocation(n);
    if (s && s.flags & ts.SymbolFlags.Alias) {
      try {
        const t = checker.getAliasedSymbol(s);
        if (t.declarations?.length) s = t;
      } catch {
        /* alias sin resolver: se usa el local */
      }
    }
    return s;
  };

  /**
   * Origin module of an imported identifier: `import x from "axios"`, `import x = require("axios")` and, in CommonJS,
   * `const x = require("axios")`, `const { Router } = require("express")` or `const r = require("express").Router`
   * (dec. 275). ¶
   */
  const moduleOf = (id: ts.Node): string | null => {
    const s = checker.getSymbolAtLocation(id);
    for (const d of s?.declarations ?? []) {
      let n: ts.Node | undefined = d;
      while (n && !ts.isImportDeclaration(n) && !ts.isImportEqualsDeclaration(n) && !ts.isVariableDeclaration(n) && !ts.isSourceFile(n)) n = n.parent;
      if (n && ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) return n.moduleSpecifier.text;
      if (n && ts.isImportEqualsDeclaration(n) && ts.isExternalModuleReference(n.moduleReference) && ts.isStringLiteral(n.moduleReference.expression)) return n.moduleReference.expression.text;
      if (n && ts.isVariableDeclaration(n) && n.initializer) {
        const m = requireModule(n.initializer);
        if (m) return m;
      }
    }
    return null;
  };
  /** `require("m")`, `require("m").x` or `require("m").x.y`: the module. */
  const requireModule = (e: ts.Expression): string | null => {
    let x = e;
    while (ts.isPropertyAccessExpression(x) || ts.isParenthesizedExpression(x) || ts.isAwaitExpression(x)) x = x.expression;
    if (!ts.isCallExpression(x) || !((ts.isIdentifier(x.expression) && x.expression.text === "require") || x.expression.kind === ts.SyntaxKind.ImportKeyword)) return null;
    const a = x.arguments[0];
    return a && ts.isStringLiteralLike(a) ? a.text : null;
  };
  /** `require("./x")` or `import("./x")` (with or without `await`): the repo file it loads, as a module symbol. */
  const moduleLoaded = (e: ts.Expression | undefined): ts.Symbol | undefined => {
    let x = e;
    while (x && (ts.isParenthesizedExpression(x) || ts.isAwaitExpression(x))) x = x.expression;
    const isLoad = !!x && ts.isCallExpression(x) && ((ts.isIdentifier(x.expression) && x.expression.text === "require") || x.expression.kind === ts.SyntaxKind.ImportKeyword);
    return isLoad && (x as ts.CallExpression).arguments[0] ? checker.getSymbolAtLocation((x as ts.CallExpression).arguments[0]!) : undefined;
  };
  /** The module of an expression: an imported identifier or an in-place `require("m")`. */
  const exprModule = (e: ts.Expression): string | null => (ts.isIdentifier(e) ? moduleOf(e) : requireModule(e));

  const declaration = (n: ts.Node, depth = 0): ts.Declaration | undefined => {
    const d = resolver(n)?.declarations?.[0];
    if (d && ts.isExportAssignment(d) && depth < 3) return declaration(d.expression, depth + 1);
    return d;
  };
  const initializer = (n: ts.Node): ts.Expression | undefined => {
    const d = declaration(n);
    return d && ts.isVariableDeclaration(d) ? d.initializer : undefined;
  };

  /**
   * Is the expression a known HTTP client or an instance of one? It returns which one and its base, if it has one:
   * - axios and `axios.create({ baseURL })`;
   * - Angular: a property, parameter or variable of type `HttpClient` (`@angular/common/http`), injected by constructor
   *   or with `inject(HttpClient)`;
   * - ky and `ky.create`/`.extend({ prefixUrl })` (the instance inherits the base of the one it extends; `separate`: ky
   *   puts a slash between the base and the URL);
   * - `$fetch` (Nuxt global or imported from `ofetch`), `ofetch` and `$fetch.create`/`ofetch.create({ baseURL })`. ¶
   */
  type Client = { type: "axios" | "angular" | "ky" | "ofetch"; baseURL: ts.Expression | null; split?: boolean };
  const NUXT_MODULES = new Set(["ofetch", "#app", "#imports", "nuxt/app"]);
  /** Global `$fetch`/`useFetch`/… (auto-imported by Nuxt, without declaration) or imported from `ofetch` or Nuxt. */
  const globalNuxt = (e: ts.Identifier) => !resolver(e)?.declarations?.length || NUXT_MODULES.has(moduleOf(e) ?? "");
  const isHttpClient = (t: ts.TypeNode | undefined) => !!t && ts.isTypeReferenceNode(t) && ts.isIdentifier(t.typeName) && t.typeName.text === "HttpClient" && moduleOf(t.typeName) === "@angular/common/http";
  const clientOf = (e: ts.Expression, depth = 0): Client | null => {
    while (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e)) e = e.expression;
    if (depth > 4) return null;
    if (ts.isIdentifier(e)) {
      const mod = moduleOf(e);
      if (mod === "axios") return { type: "axios", baseURL: null };
      if (mod === "ky") return { type: "ky", baseURL: null, split: true };
      if ((e.text === "$fetch" || e.text === "ofetch") && globalNuxt(e)) return { type: "ofetch", baseURL: null };
    }
    // Angular: `this.http`, `http` or `this.api.http` whose declaration is of type `HttpClient` or is worth
    // `inject(HttpClient)`.
    const name = ts.isIdentifier(e) ? e : ts.isPropertyAccessExpression(e) ? e.name : null;
    const d = name ? resolver(name)?.declarations?.[0] : undefined;
    if (d && (ts.isParameter(d) || ts.isPropertyDeclaration(d) || ts.isVariableDeclaration(d))) {
      if (isHttpClient(d.type)) return { type: "angular", baseURL: null };
      const ini = d.initializer;
      if (ini && ts.isCallExpression(ini) && ts.isIdentifier(ini.expression) && ini.expression.text === "inject") {
        const a = ini.arguments[0];
        if (a && ts.isIdentifier(a) && a.text === "HttpClient" && moduleOf(a) === "@angular/common/http") return { type: "angular", baseURL: null };
      }
    }
    // Instancias: `axios.create(cfg)`, `ky.create(cfg)`, `api.extend(cfg)`, `$fetch.create(cfg)`.
    const ini = ts.isIdentifier(e) ? initializer(e) : undefined;
    if (ini && ts.isCallExpression(ini) && ts.isPropertyAccessExpression(ini.expression) && /^(create|extend)$/.test(ini.expression.name.text)) {
      const parent = clientOf(ini.expression.expression, depth + 1);
      if (!parent || parent.type === "angular" || (parent.type !== "ky" && ini.expression.name.text === "extend")) return null;
      const cfg = ini.arguments[0];
      const key = parent.type === "ky" ? "prefixUrl" : "baseURL";
      const base = cfg && ts.isObjectLiteralExpression(cfg) ? (property(cfg, key) ?? (parent.type === "ky" ? property(cfg, "prefix") : undefined)) : undefined;
      return { ...parent, baseURL: base ?? parent.baseURL };
    }
    return null;
  };

  /** Name of an annotated type: without `Promise`/`Observable`, `Array<T>` as `T[]` and generics with their text. */
  const nameType = (t: ts.TypeNode | undefined): string | null => {
    if (!t) return null;
    if (ts.isParenthesizedTypeNode(t)) return nameType(t.type);
    if (ts.isArrayTypeNode(t)) {
      const e = nameType(t.elementType);
      return e ? `${e}[]` : null;
    }
    if (ts.isTypeReferenceNode(t)) {
      const n = t.typeName.getText();
      const [a] = t.typeArguments ?? [];
      if ((n === "Promise" || n === "Observable") && a) return nameType(a);
      if ((n === "Array" || n === "ReadonlyArray") && a) {
        const e = nameType(a);
        return e ? `${e}[]` : null;
      }
      return a ? cleanUp(t.getText()) : n;
    }
    return null;
  };

  const exprNameType = (e: ts.Expression): string | null => {
    let x = e;
    if (ts.isCallExpression(x) && x.expression.getText() === "JSON.stringify" && x.arguments[0]) x = x.arguments[0];
    const t = checker.getTypeAtLocation(x);
    const s = t.aliasSymbol ?? t.getSymbol();
    if (!s || s.name.startsWith("__")) return null;
    return s.name;
  };

  const nameDecorator = (d: ts.Decorator): string => {
    const e = ts.isCallExpression(d.expression) ? d.expression.expression : d.expression;
    return ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : "";
  };

  /** `Class.method` or `function` of a declaration, to name the shape of what it returns. */
  const functionName = (fn: ts.Node): string | null => {
    if (ts.isMethodDeclaration(fn) && ts.isIdentifier(fn.name)) return ts.isClassDeclaration(fn.parent) && fn.parent.name ? `${fn.parent.name.text}.${fn.name.text}` : fn.name.text;
    if (ts.isFunctionDeclaration(fn) && fn.name) return fn.name.text;
    if ((ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) && ts.isVariableDeclaration(fn.parent) && ts.isIdentifier(fn.parent.name)) return fn.parent.name.text;
    return null;
  };

  /** Type of a literal object's value, without inventing: what is not known is `unknown`. */
  const valueType = (x: ts.Expression): string => {
    if (ts.isStringLiteralLike(x) || ts.isTemplateExpression(x)) return "string";
    if (ts.isNumericLiteral(x)) return "number";
    if (x.kind === ts.SyntaxKind.TrueKeyword || x.kind === ts.SyntaxKind.FalseKeyword) return "boolean";
    if (x.kind === ts.SyntaxKind.NullKeyword) return "null";
    if (ts.isArrayLiteralExpression(x)) return "unknown[]";
    if (ts.isObjectLiteralExpression(x)) return "object";
    const t = cleanUp(checker.typeToString(checker.getTypeAtLocation(x)));
    return /\bany\b/.test(t) || t.length > 80 ? "unknown" : t;
  };

  /**
   * What a handler without an annotated return type returns: it follows each `return` to an annotation (that of the
   * service method it delegates to, up to 4 levels) or a literal object, whose shape is saved as
   * `<Class.method>:response`. ¶
   */
  const returnType = (fn: ts.SignatureDeclaration, shapes: Record<string, Shape>, depth = 0): string | null => {
    if (fn.type) return nameType(fn.type);
    const body = (fn as ts.FunctionLikeDeclaration).body;
    if (!body || depth >= 4) return null;
    const returns: ts.Expression[] = [];
    if (!ts.isBlock(body)) returns.push(body);
    else {
      const ver = (n: ts.Node): void => {
        if (ts.isFunctionLike(n)) return;
        if (ts.isReturnStatement(n) && n.expression) returns.push(n.expression);
        ts.forEachChild(n, ver);
      };
      ts.forEachChild(body, ver);
    }
    const names = new Set<string>();
    const literals: Shape[] = [];
    for (let e of returns) {
      while (ts.isAwaitExpression(e) || ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) || (ts.isAsExpression(e) && e.type.getText() === "const")) e = e.expression;
      let n: string | null = null;
      if (ts.isAsExpression(e) || ts.isSatisfiesExpression(e)) n = nameType(e.type);
      else if (ts.isCallExpression(e)) {
        const c = e.expression;
        const id = ts.isPropertyAccessExpression(c) ? c.name : ts.isIdentifier(c) ? c : null;
        let d: ts.Node | undefined = id ? real(checker.getSymbolAtLocation(id))?.declarations?.[0] : undefined;
        if (d && ts.isVariableDeclaration(d) && d.initializer) d = d.initializer;
        if (d && ts.isPropertyDeclaration(d) && d.initializer) d = d.initializer;
        if (d && ts.isFunctionLike(d) && ofRepo(d.getSourceFile())) n = returnType(d, shapes, depth + 1);
      } else if (ts.isObjectLiteralExpression(e)) {
        const owner = functionName(fn);
        if (owner) {
          const shape: Shape = {};
          for (const p of e.properties) {
            if (ts.isPropertyAssignment(p)) shape[p.name.getText().replace(/["']/g, "")] = valueType(p.initializer);
            else if (ts.isShorthandPropertyAssignment(p)) shape[p.name.text] = valueType(p.name);
            else shape["…"] = "unknown";
          }
          literals.push(shape);
          n = `${owner}:response`;
        }
      } else n = exprNameType(e);
      if (n === null) return null;
      names.add(n);
    }
    // Several `return`s with literal objects give a single shape: the union of their keys; one missing in some carries
    // `?`, and if the type differs all are listed.
    if (literals.length) {
      const n = `${functionName(fn)}:response`;
      if (!(n in shapes)) {
        const shape: Shape = {};
        for (const k of [...new Set(literals.flatMap((l) => Object.keys(l)))]) {
          const types = [...new Set(literals.flatMap((l) => (k in l ? [l[k]!] : [])))].sort(cmp);
          shape[literals.every((l) => k in l) || k === "…" ? k : `${k}?`] = types.join(" | ");
        }
        shapes[n] = shape;
      }
    }
    return names.size ? [...names].sort(cmp).join(" | ") : null;
  };

  /** A handler's query parameters: `@Query() q: Dto` → the type; `@Query("a") a: string` → a shape with each one. */
  const queryType = (m: ts.MethodDeclaration, shapes: Record<string, Shape>): string | null => {
    const loose: Shape = {};
    let whole: string | null = null;
    for (const p of m.parameters) {
      const d = (ts.getDecorators(p) ?? []).find((x) => /^Query/.test(nameDecorator(x)));
      if (!d) continue;
      const arg = ts.isCallExpression(d.expression) ? d.expression.arguments[0] : undefined;
      if (arg && ts.isStringLiteralLike(arg)) loose[`${arg.text}${p.questionToken ? "?" : ""}`] = p.type ? cleanUp(p.type.getText()) : "unknown";
      else whole ??= nameType(p.type);
    }
    if (whole) return whole;
    const owner = functionName(m);
    if (!Object.keys(loose).length || !owner) return null;
    shapes[`${owner}:query`] ??= loose;
    return `${owner}:query`;
  };

  // ---------- Static evaluation of URLs ----------
  type Bindings = Map<ts.Node, Part[]>;
  /** Evaluable body of a helper function: an arrow with an expression or a block with a single `return`. */
  const bodyOf = (callee: ts.Expression): { params: readonly ts.ParameterDeclaration[]; body: ts.Expression } | null => {
    let f: ts.Node | undefined = ts.isIdentifier(callee) || ts.isPropertyAccessExpression(callee) ? declaration(callee) : undefined;
    if (f && ts.isVariableDeclaration(f)) f = f.initializer;
    if (f && ts.isPropertyAssignment(f)) f = f.initializer;
    if (!f || !(ts.isArrowFunction(f) || ts.isFunctionExpression(f) || ts.isFunctionDeclaration(f)) || !f.body) return null;
    if (!ts.isBlock(f.body)) return { params: f.parameters, body: f.body };
    const [uniqueOne] = f.body.statements;
    if (f.body.statements.length === 1 && uniqueOne && ts.isReturnStatement(uniqueOne) && uniqueOne.expression) return { params: f.parameters, body: uniqueOne.expression };
    return null;
  };
  const startsWithPath = (p: Part[]) => {
    const a = p[0];
    return !!a && "lit" in a && a.lit.startsWith("/");
  };
  const evaluate = (e: ts.Expression | undefined, depth = 0, lig: Bindings = new Map()): Part[] => {
    if (!e) return [];
    if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return [{ lit: e.text }];
    if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e)) return evaluate(e.expression, depth, lig);
    if (ts.isTemplateExpression(e)) {
      const p: Part[] = [{ lit: e.head.text }];
      for (const s of e.templateSpans) p.push(...evaluate(s.expression, depth, lig), { lit: s.literal.text });
      return p;
    }
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) return [...evaluate(e.left, depth, lig), ...evaluate(e.right, depth, lig)];
    if (ts.isPropertyAccessExpression(e)) {
      const t = e.getText();
      const env = /^(?:process\.env|import\.meta\.env)\.(\w+)$/.exec(t);
      if (env) return [{ din: `env:${env[1]}` }];
      // `ENDPOINTS.x` where ENDPOINTS is a literal object: the property is evaluated.
      const d = depth < 4 ? checker.getSymbolAtLocation(e)?.declarations?.[0] : undefined;
      if (d && ts.isPropertyAssignment(d)) return evaluate(d.initializer, depth + 1);
      return [{ din: t }];
    }
    if (ts.isIdentifier(e)) {
      const d = declaration(e);
      if (d && lig.has(d)) return lig.get(d)!;
      if (depth < 4 && d && ts.isVariableDeclaration(d) && d.initializer && ts.isVariableDeclarationList(d.parent) && d.parent.flags & ts.NodeFlags.Const) {
        return evaluate(d.initializer, depth + 1);
      }
    }
    if (ts.isCallExpression(e) && depth < 4) {
      // Repo helper (`withId = (ep, id) => \`${ep}/${id}\``): its body is evaluated with the arguments bound.
      const f = bodyOf(e.expression);
      if (f) {
        const fresh: Bindings = new Map();
        f.params.forEach((p, i) => fresh.set(p, e.arguments[i] ? evaluate(e.arguments[i], depth + 1, lig) : [{ din: p.name.getText() }]));
        return evaluate(f.body, depth + 1, fresh);
      }
      // Library path builder (`generatePath("/x/:id", {id})`): the template is the first argument.
      const firstName = evaluate(e.arguments[0], depth + 1, lig);
      if (e.arguments.length <= 2 && startsWithPath(firstName) && (!e.arguments[1] || ts.isObjectLiteralExpression(e.arguments[1]))) return firstName;
    }
    return [{ din: e.getText() }];
  };

  // Kysely only if some package declares it as a dependency (avoids confusing other libraries' `.leftJoin("x")`).
  const usesKysely = repo.files
    .filter((a) => a === "package.json" || a.endsWith("/package.json"))
    .some((a) => /"kysely"\s*:/.test(readText(join(repo.root, a))));

  // Front router: only if some package declares one (avoids reading any object with `path` as a screen).
  const usesRouter = repo.files
    .filter((a) => a === "package.json" || a.endsWith("/package.json"))
    .some((a) => /"(react-router|react-router-dom|@remix-run\/react|@tanstack\/react-router|vue-router|@angular\/router)"\s*:/.test(readText(join(repo.root, a))));
  // React Navigation (React Native apps): screens are `<Stack.Screen name component>` and navigation is by name,
  // without a URL; the screen's path is `/<name>`.
  const usesNavigationNative = repo.files
    .filter((a) => a === "package.json" || a.endsWith("/package.json"))
    .some((a) => /"@react-navigation\/[\w-]+"\s*:/.test(readText(join(repo.root, a))));

  // ---------- Components across packages (a design system and whoever uses it) ---------- A library is published for
  // another to import: its package.json says where to enter (`main`, `exports`…).
  // An app does not say so. Only a library's components are graph pieces; an app's are already its screens. A library
  // is not always of interface (a server with `main` is one too): which of its exports are components is decided by
  // `componentsExported`.
  const libraries = new Map<string, string | null>();
  /** Name of the library that the package is, or `null` if it is not. */
  const library = (pkg: string): string | null => {
    if (!libraries.has(pkg)) {
      let pj: Record<string, unknown> = {};
      try {
        pj = JSON.parse(readText(join(repo.root, pkg, "package.json"))) as Record<string, unknown>;
      } catch {
        /* no package.json: not a JavaScript library */
      }
      libraries.set(pkg, typeof pj["name"] === "string" && ["main", "module", "exports", "types", "typings", "svelte"].some((k) => pj[k] !== undefined) ? pj["name"] : null);
    }
    return libraries.get(pkg)!;
  };
  // A folder imported with an exact tsconfig alias (`@ds`) is also a library, with the alias as its name.
  const byAlias = librariesByAlias(repo);
  /** Library a file belongs to: the most specific alias one, or the package if it is a library. */
  const fileLibrary = (file: string): string | null => libraryByAliasOf(byAlias, file)?.name ?? library(packageOf(repo, file));
  // Stories, tests and the library's sample pages (`Button.page.tsx`, `Button.demo.tsx`, `examples/`).
  const NOT_SOURCE = /\.(stories|story|test|spec|page|demo|example|examples|docs)\.[^.]+$|(^|\/)(__tests__|__mocks__|stories|demos?|examples?)\//;
  // With an initial capital and some lowercase: `COLORS` or `API_URL` are constants, not components.
  const isComponent = (n: string) => /^[A-Z][A-Za-z0-9]*$/.test(n) && /[a-z]/.test(n);
  /** Whether the file has markup: a JSX file (by its extension, or a `.js` with JSX inside) or a single-file component. */
  const hasMarkup = (sf: ts.SourceFile, file: string): boolean => {
    if (/\.[jt]sx$/.test(file) || EXT_SFC.test(file)) return true;
    const jsx = (n: ts.Node): boolean => ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isJsxFragment(n) || !!ts.forEachChild(n, jsx);
    return jsx(sf);
  };
  /** A class that declares itself a component: `@Component` (Angular, Stencil, Vue class components), `@customElement` (Lit). */
  const declaredComponent = (st: ts.ClassDeclaration) =>
    (ts.getDecorators(st) ?? []).some((d) => {
      const e = ts.isCallExpression(d.expression) ? d.expression.expression : d.expression;
      return ts.isIdentifier(e) && (e.text === "Component" || e.text === "customElement");
    });
  /**
   * Components a library file exports. A component is what is drawn, so a name with a capital is not enough: a library
   * of a back end (a server published in the monorepo for its types) exports controllers, services and repositories
   * with the same kind of name, and nobody draws those. It counts when it is declared where there is markup (a function
   * or a constant; a class only if it extends another, as a class component does) or it says so itself without markup:
   * a class decorated as a component, or a constant made by an element factory (`styled.button\`…\``,
   * `styled(Base)\`…\``: a template tagged by a member or a call, not `gql\`…\``). The rest are already pieces of the
   * code index (classes and methods).
   */
  const componentsExported = (sf: ts.SourceFile, file: string): RawComponent[] => {
    if (NOT_SOURCE.test(file)) return [];
    const out = new Map<string, number>();
    const exported = (st: ts.Statement) => ts.canHaveModifiers(st) && !!ts.getModifiers(st)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    const markup = hasMarkup(sf, file);
    const locals = new Map<string, number>();
    for (const st of sf.statements) {
      const names: string[] = [];
      if (ts.isFunctionDeclaration(st) && st.name && markup) names.push(st.name.text);
      if (ts.isClassDeclaration(st) && st.name && (declaredComponent(st) || (markup && !!st.heritageClauses?.some((h) => h.token === ts.SyntaxKind.ExtendsKeyword)))) names.push(st.name.text);
      if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) {
          if (!ts.isIdentifier(d.name) || !d.initializer) continue;
          if (markup || (ts.isTaggedTemplateExpression(d.initializer) && !ts.isIdentifier(d.initializer.tag))) names.push(d.name.text);
        }
      }
      for (const n of names) {
        locals.set(n, line(st));
        if (exported(st) && isComponent(n)) out.set(n, line(st));
      }
    }
    // `export { Button, Card }` and `export default Button` over declarations of the same file.
    for (const st of sf.statements) {
      if (ts.isExportDeclaration(st) && !st.moduleSpecifier && st.exportClause && ts.isNamedExports(st.exportClause)) {
        for (const element of st.exportClause.elements) {
          const local = (element.propertyName ?? element.name).text;
          if (isComponent(element.name.text) && locals.has(local)) out.set(element.name.text, locals.get(local)!);
        }
      }
      if (ts.isExportAssignment(st) && ts.isIdentifier(st.expression) && isComponent(st.expression.text) && locals.has(st.expression.text)) out.set(st.expression.text, locals.get(st.expression.text)!);
    }
    // A single-file component (`Button.vue`) is the whole file.
    if (EXT_SFC.test(file) && isComponent(sfcName(file))) out.set(sfcName(file), 1);
    return [...out.entries()].map(([name, l]) => ({ name, line: l })).sort((a, b) => a.line - b.line || cmp(a.name, b.name));
  };
  /**
   * Components imported from a package that is not the repo's (`import { Button } from "@acme/ui"`), with the symbol of
   * the file that uses them. In a single-file component what the `<script>` does not use is used by the template. ¶
   */
  const packagesUses = (sf: ts.SourceFile, symbols: Symbol[], sfc: string | null, ownFile: string): PackageUse[] => {
    const own = fileLibrary(ownFile);
    const imported = new Map<string, { package: string; symbol: string; line: number }>();
    for (const st of sf.statements) {
      if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier) || !st.importClause || st.importClause.isTypeOnly) continue;
      const mod = st.moduleSpecifier.text;
      if (mod.startsWith("node:")) continue;
      const relativeOne = mod.startsWith(".") || mod.startsWith("/");
      // An alias of the repo itself (`@/components/x`) resolves to a repo file: that is already `imports`. Unless it is
      // another library of the same monorepo (`@acme/ui` in `packages/ui`) or a folder with its own alias (`@ds`):
      // there it also counts as a use of that library.
      const d = checker.getSymbolAtLocation(st.moduleSpecifier)?.declarations?.[0];
      let pkg = packageName(mod);
      if (d && ts.isSourceFile(d) && ofRepo(d)) {
        const name = fileLibrary(rel(d));
        if (!name || name === own) continue;
        pkg = name;
      } else if (relativeOne) continue;
      const ic = st.importClause;
      if (ic.name && isComponent(ic.name.text)) imported.set(ic.name.text, { package: pkg, symbol: ic.name.text, line: line(st) });
      if (ic.namedBindings && ts.isNamedImports(ic.namedBindings)) {
        for (const element of ic.namedBindings.elements) {
          const exported = (element.propertyName ?? element.name).text;
          if (!element.isTypeOnly && isComponent(exported)) imported.set(element.name.text, { package: pkg, symbol: exported, line: line(st) });
        }
      }
    }
    if (!imported.size) return [];
    // The smallest symbol that contains the line: the one that appears as `from` in `invokes`.
    const owner = (l: number) => {
      let best: Symbol | null = null;
      for (const s of symbols) if ((s.type === "function" || s.type === "method") && s.line <= l && l <= (s.end ?? s.line) && (!best || (s.end ?? s.line) - s.line < (best.end ?? best.line) - best.line)) best = s;
      return best?.name ?? null;
    };
    const out = new Map<string, PackageUse>();
    const used = new Set<string>();
    // A component is drawn: `<Button />` in JSX. A class or a decorator with a capital (`Router`, `Injectable`) is not.
    const ver = (n: ts.Node): void => {
      if (ts.isImportDeclaration(n)) return;
      const tag = ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n) ? n.tagName : null;
      const id = tag && ts.isIdentifier(tag) ? tag : null;
      if (id) used.add(id.text);
      if (id && imported.has(id.text)) {
        const i = imported.get(id.text)!;
        const l = line(id);
        const fromCommit = owner(l);
        const k = `${fromCommit}\u0000${i.package}\u0000${i.symbol}`;
        if (!out.has(k)) out.set(k, { from: fromCommit, package: i.package, symbol: i.symbol, line: l });
      }
      ts.forEachChild(n, ver);
    };
    ts.forEachChild(sf, ver);
    // In a single-file component it is drawn by the template, which is not TypeScript: it counts what is imported with
    // a component name that the `<script>` does not use as a value (if it uses it, it is a class or a function, not
    // something that is drawn).
    if (sfc) {
      const inScript = new Set<string>();
      const values = (n: ts.Node): void => {
        if (ts.isImportDeclaration(n)) return;
        if (ts.isIdentifier(n) && imported.has(n.text) && !(ts.isPropertyAssignment(n.parent) || ts.isShorthandPropertyAssignment(n.parent))) inScript.add(n.text);
        ts.forEachChild(n, values);
      };
      ts.forEachChild(sf, values);
      for (const [local, i] of imported) if (!inScript.has(local) && !used.has(local)) out.set(`${sfc}\u0000${i.package}\u0000${i.symbol}`, { from: sfc, package: i.package, symbol: i.symbol, line: i.line });
    }
    return [...out.values()].sort((a, b) => a.line - b.line || cmp(a.package + a.symbol, b.package + b.symbol) || cmp(a.from ?? "", b.from ?? ""));
  };

  // ---------- Walk ----------
  const sources = program
    .getSourceFiles()
    .filter((sf) => inRepo(sf.fileName) && !sf.isDeclarationFile)
    .sort((a, b) => cmp(a.fileName, b.fileName));

  // ---------- Internal structure: symbols with range, imports and invocations ----------
  /**
   * What an import statement brings (dec. 398): the file it names and, for each name that one only passes on, the file that
   * declares it. An import whose names are all types disappears when compiling, says `type` or not.
   */
  const importedBy = (st: ts.Statement, target: ts.SourceFile, spec: ts.Expression): ImportedFile[] => {
    const file = rel(target), at = line(spec);
    const clause = ts.isImportDeclaration(st) ? st.importClause : undefined;
    const exported = ts.isExportDeclaration(st) ? st.exportClause : undefined;
    const typesOnly = !!clause?.isTypeOnly || (ts.isExportDeclaration(st) && st.isTypeOnly);
    const bindings = clause?.namedBindings ?? exported;
    const specifiers = bindings && (ts.isNamedImports(bindings) || ts.isNamedExports(bindings)) ? [...bindings.elements] : [];
    const names: Array<{ node: ts.Node; type: boolean }> = [...(clause?.name ? [{ node: clause.name as ts.Node, type: typesOnly }] : []), ...specifiers.map((e) => ({ node: e.name as ts.Node, type: typesOnly || e.isTypeOnly }))];
    const out: ImportedFile[] = [];
    let types = typesOnly || names.length > 0;
    for (const n of names) {
      const s = checker.getSymbolAtLocation(n.node);
      const real = s && s.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(s) : s;
      const type = n.type || (!!real?.declarations?.length && !(real.flags & ts.SymbolFlags.Value));
      if (!type) types = false;
      const home = real?.declarations?.[0]?.getSourceFile();
      if (home && home !== target && ofRepo(home) && home !== st.getSourceFile()) out.push({ file: rel(home), line: at, through: file, ...(type ? { types: true as const } : {}) });
    }
    // `import * as x`: the names it uses are not listed.
    if (bindings && !specifiers.length) types = typesOnly;
    return [{ file, line: at, ...(types ? { types: true as const } : {}), ...(names.length && !(clause && bindings && !specifiers.length) ? {} : { whole: true as const }) }, ...out];
  };
  const ofRepo = (sf: ts.SourceFile | undefined): sf is ts.SourceFile =>
    !!sf && inRepo(sf.fileName) && !sf.isDeclarationFile && !sf.fileName.includes("/node_modules/");
  const endOf = (n: ts.Node) => n.getSourceFile().getLineAndCharacterOfPosition(n.getEnd()).line + 1;
  const nameMember = (m: ts.ClassElement | ts.TypeElement): string | null =>
    m.name && (ts.isIdentifier(m.name) || ts.isPrivateIdentifier(m.name) || ts.isStringLiteral(m.name)) ? m.name.text : null;
  const isFunctionMember = (m: ts.ClassElement) =>
    ts.isMethodDeclaration(m) || (ts.isPropertyDeclaration(m) && !!m.initializer && (ts.isArrowFunction(m.initializer) || ts.isFunctionExpression(m.initializer)));
  const container = (d: ts.Node): (ts.ClassLikeDeclaration | ts.InterfaceDeclaration) | null =>
    d.parent && (ts.isClassLike(d.parent) || ts.isInterfaceDeclaration(d.parent)) ? d.parent : null;
  const real = (sym: ts.Symbol | undefined) => (sym && sym.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(sym) : sym);
  // Implementations: interface or abstract class → classes that implement or extend it.
  const implement = new Map<ts.Node, ts.ClassLikeDeclaration[]>();
  for (const sf of sources) {
    const ver = (n: ts.Node): void => {
      if (ts.isClassLike(n)) {
        for (const h of n.heritageClauses ?? []) {
          for (const t of h.types) {
            const d = real(checker.getSymbolAtLocation(t.expression))?.declarations?.[0];
            if (d && (ts.isInterfaceDeclaration(d) || ts.isClassLike(d)) && ofRepo(d.getSourceFile())) implement.set(d, [...(implement.get(d) ?? []), n]);
          }
        }
      }
      ts.forEachChild(n, ver);
    };
    ver(sf);
  }
  // Explicit injection bindings: `{ provide: TOKEN, useClass | useExisting: Class }` (Nest and similar) and
  // `bind(TOKEN).to(Class)` (Inversify). What is injected with `@Inject(TOKEN)` and typed with an interface or abstract
  // class
  // is attributed to that class even if it does not declare `implements`.
  const declOf = (e: ts.Expression | undefined): ts.Declaration | undefined => {
    if (!e) return undefined;
    const n = ts.isPropertyAccessExpression(e) ? e.name : ts.isIdentifier(e) ? e : null;
    return n ? real(checker.getSymbolAtLocation(n))?.declarations?.[0] : undefined;
  };
  const linked = new Map<ts.Node, ts.ClassLikeDeclaration[]>();
  /** Each `new X(…)` of the repo by class: with what it is built (hand-written composition root, dec. 295). */
  const constructs = new Map<ts.Node, ts.NewExpression[]>();
  const link = (token: ts.Declaration | undefined, cls: ts.Declaration | undefined) => {
    if (!token || !cls || !ts.isClassLike(cls) || !ofRepo(cls.getSourceFile())) return;
    const l = linked.get(token) ?? [];
    if (!l.includes(cls)) linked.set(token, [...l, cls]);
  };
  const addImpl = (type: ts.Node, cls: ts.ClassLikeDeclaration) => {
    if (type === cls) return;
    const l = implement.get(type) ?? [];
    if (!l.includes(cls)) implement.set(type, [...l, cls]);
  };
  for (const sf of sources) {
    const ver = (n: ts.Node): void => {
      if (ts.isObjectLiteralExpression(n)) {
        const provide = property(n, "provide");
        const cls = property(n, "useClass") ?? property(n, "useExisting");
        if (provide && cls) link(declOf(provide), declOf(cls));
        // `useFactory: () => new X(…)` and `useValue: new X(…)`: the class being built (dec. 274). (This pass runs
        // before the function helpers exist: they are read by hand.)
        const fab = provide ? property(n, "useFactory") : undefined;
        const value = provide ? property(n, "useValue") : undefined;
        const returned: ts.Expression[] = value ? [value] : [];
        if (fab && (ts.isArrowFunction(fab) || ts.isFunctionExpression(fab))) {
          if (!ts.isBlock(fab.body)) returned.push(fab.body);
          else for (const st of fab.body.statements) if (ts.isReturnStatement(st) && st.expression) returned.push(st.expression);
        }
        for (let x of returned) {
          while (ts.isParenthesizedExpression(x) || ts.isAsExpression(x)) x = x.expression;
          if (ts.isNewExpression(x)) link(declOf(provide), declOf(x.expression));
        }
      }
      if (ts.isNewExpression(n)) {
        const c = declOf(n.expression);
        if (c && ts.isClassLike(c) && ofRepo(c.getSourceFile())) constructs.set(c, [...(constructs.get(c) ?? []), n]);
      }
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "to") {
        const b = n.expression.expression;
        if (ts.isCallExpression(b) && ts.isPropertyAccessExpression(b.expression) && b.expression.name.text === "bind") link(declOf(b.arguments[0]), declOf(n.arguments[0]));
      }
      ts.forEachChild(n, ver);
    };
    ver(sf);
  }
  for (const [token, classes] of linked) {
    // A token that is the abstract class or interface itself.
    if (ts.isClassLike(token) || ts.isInterfaceDeclaration(token)) for (const c of classes) addImpl(token, c);
  }
  for (const sf of sources) {
    const ver = (n: ts.Node): void => {
      if ((ts.isParameter(n) || ts.isPropertyDeclaration(n)) && n.type) {
        const d = decorator(n, "Inject") ?? decorator(n, "inject");
        const token = d && ts.isCallExpression(d) ? declOf(d.arguments[0]) : undefined;
        const classes = token ? linked.get(token) : undefined;
        if (classes && ts.isTypeReferenceNode(n.type)) {
          const type = real(checker.getSymbolAtLocation(n.type.typeName))?.declarations?.[0];
          if (type && (ts.isInterfaceDeclaration(type) || ts.isClassLike(type)) && ofRepo(type.getSourceFile())) for (const c of classes) addImpl(type, c);
        }
      }
      ts.forEachChild(n, ver);
    };
    ver(sf);
  }

  /** `const api = { m: () => … }` at the top level: the object's name (its functions are `api.m` symbols). */
  const nameObject = (o: ts.ObjectLiteralExpression): string | null => {
    let p: ts.Node = o.parent;
    while (ts.isAsExpression(p) || ts.isSatisfiesExpression(p) || ts.isParenthesizedExpression(p)) p = p.parent;
    return ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && ts.isVariableStatement(p.parent.parent) && ts.isSourceFile(p.parent.parent.parent) ? p.name.text : null;
  };
  /** Literal function, also wrapped in a component HOC (`memo(() => …)`, `forwardRef(function …)`). */
  const HOC = new Set(["memo", "forwardRef", "observer"]);
  const literalFunction = (e: ts.Expression | undefined): ts.ArrowFunction | ts.FunctionExpression | null => {
    if (!e) return null;
    if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return e;
    if (ts.isCallExpression(e) && e.arguments.length >= 1) {
      const c = e.expression;
      const n = ts.isIdentifier(c) ? c.text : ts.isPropertyAccessExpression(c) ? c.name.text : "";
      if (HOC.has(n)) return literalFunction(e.arguments[0]);
    }
    return null;
  };
  /** Functions of a top-level literal object: `[name, node, body]`. */
  const objectFunctions = (o: ts.ObjectLiteralExpression): Array<[string, ts.Node, ts.Node]> => {
    const out: Array<[string, ts.Node, ts.Node]> = [];
    for (const p of o.properties) {
      if (!p.name || !(ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) continue;
      const f = ts.isPropertyAssignment(p) ? literalFunction(p.initializer) : null;
      if (f) out.push([p.name.text, p, f.body]);
      else if (ts.isMethodDeclaration(p) && p.body) out.push([p.name.text, p, p.body]);
    }
    return out;
  };

  /** `exports.x` or `module.exports.x` → `x`; `module.exports` → `""`; anything else → `null`. */
  const exportCjs = (e: ts.Expression): string | null => {
    if (!ts.isPropertyAccessExpression(e)) return null;
    if (ts.isIdentifier(e.expression) && e.expression.text === "module" && e.name.text === "exports") return "";
    if (ts.isIdentifier(e.expression) && e.expression.text === "exports") return e.name.text;
    return ts.isPropertyAccessExpression(e.expression) && exportCjs(e.expression) === "" ? e.name.text : null;
  };
  /** Literal object assigned to `module.exports`: its functions are named by their key. */
  const isObjectCjs = (o: ts.ObjectLiteralExpression) => ts.isBinaryExpression(o.parent) && o.parent.right === o && o.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && exportCjs(o.parent.left) === "";
  /** Functions exported by a top-level CommonJS statement: `[name, function, node for the line]`. */
  const cjsFunctions = (st: ts.Statement): Array<[string, ts.Node, ts.Node]> => {
    if (!ts.isExpressionStatement(st) || !ts.isBinaryExpression(st.expression) || st.expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return [];
    const { left, right } = st.expression;
    const n = exportCjs(left);
    if (n === null) return [];
    const f = literalFunction(right);
    if (f) return [[n || (ts.isFunctionExpression(f) && f.name ? f.name.text : "module.exports"), f, st]];
    const o = withoutWrapper(right);
    return n === "" && ts.isObjectLiteralExpression(o) ? objectFunctions(o).map(([k, node, body]) => [k, body, node] as [string, ts.Node, ts.Node]) : [];
  };
  /** Target symbol of a declaration: `Class.method` or `function`, with its file. Several if it is an interface. */
  const targets = (d: ts.Declaration): Array<{ file: string; symbol: string }> => {
    const sf = d.getSourceFile();
    if (!ofRepo(sf)) return [];
    const internalOne = internalOf(d);
    if (internalOne) return [{ file: internalOne.file, symbol: internalOne.name }];
    if (ts.isFunctionDeclaration(d) && d.name) return [{ file: rel(sf), symbol: d.name.text }];
    if ((ts.isPropertyAssignment(d) || ts.isMethodDeclaration(d)) && ts.isObjectLiteralExpression(d.parent)) {
      const o = nameObject(d.parent);
      const isMatch = ts.isMethodDeclaration(d) || !!literalFunction(d.initializer);
      if (isMatch && d.name && (ts.isIdentifier(d.name) || ts.isStringLiteral(d.name)) && !o && isObjectCjs(d.parent) && ts.isExpressionStatement(d.parent.parent.parent) && ts.isSourceFile(d.parent.parent.parent.parent)) return [{ file: rel(sf), symbol: d.name.text }];
      return o && isMatch && d.name && (ts.isIdentifier(d.name) || ts.isStringLiteral(d.name)) ? [{ file: rel(sf), symbol: `${o}.${d.name.text}` }] : [];
    }
    // CommonJS: `exports.x = function…` (the declaration is `exports.x`) and `module.exports = function f…`.
    if (ts.isPropertyAccessExpression(d) && ts.isBinaryExpression(d.parent) && d.parent.left === d && literalFunction(d.parent.right) && ts.isExpressionStatement(d.parent.parent) && ts.isSourceFile(d.parent.parent.parent)) {
      const n = exportCjs(d);
      if (n) return [{ file: rel(sf), symbol: n }];
    }
    if (ts.isBinaryExpression(d) && exportCjs(d.left) === "" && ts.isExpressionStatement(d.parent) && ts.isSourceFile(d.parent.parent)) {
      const f = literalFunction(d.right);
      if (f) return [{ file: rel(sf), symbol: ts.isFunctionExpression(f) && f.name ? f.name.text : "module.exports" }];
    }
    if (ts.isVariableDeclaration(d) && ts.isIdentifier(d.name) && literalFunction(d.initializer)) {
      return [{ file: rel(sf), symbol: d.name.text }];
    }
    if (ts.isClassDeclaration(d) && d.name) return [{ file: rel(sf), symbol: d.name.text }];
    if (ts.isMethodDeclaration(d) || ts.isMethodSignature(d) || ts.isPropertyDeclaration(d) || ts.isPropertySignature(d)) {
      const c = container(d), m = nameMember(d);
      if (!c?.name || !m) return [];
      const abstract = ts.isMethodSignature(d) || ts.isPropertySignature(d) || !!ts.getModifiers(d as ts.HasModifiers)?.some((x) => x.kind === ts.SyntaxKind.AbstractKeyword);
      const impls = abstract ? (implement.get(c) ?? []).filter((k) => k.name && k.members.some((x) => nameMember(x) === m)) : [];
      if (impls.length) return impls.map((k) => ({ file: rel(k.getSourceFile()), symbol: k.name!.text + "." + m }));
      return [{ file: rel(sf), symbol: c.name.text + "." + m }];
    }
    return [];
  };
  /**
   * The receiver is explicitly typed as `any` (`private readonly queue: any`, `(x: any) => x.y()`): the call exists but
   * it is not known where it goes. What is inferred or from libraries does not count (without lib, all of that is
   * unknown). ¶
   */
  const anyReceiver = (e: ts.PropertyAccessExpression): boolean => {
    const r = e.expression;
    const n = ts.isPropertyAccessExpression(r) ? r.name : ts.isIdentifier(r) ? r : null;
    const d = n ? checker.getSymbolAtLocation(n)?.declarations?.[0] : undefined;
    const type = d && (ts.isParameter(d) || ts.isPropertyDeclaration(d) || ts.isVariableDeclaration(d) || ts.isPropertySignature(d)) ? d.type : undefined;
    return type?.kind === ts.SyntaxKind.AnyKeyword;
  };
  /**
   * The components a tag can draw: its own declaration, or the ones its variable chooses between
   * (`const List = isMobile ? Cards : Table`, `const Icon = icon ?? Default`). Each of them may be the one drawn.
   */
  const drawnBy = (d: ts.Declaration, seen = new Set<ts.Node>()): ts.Declaration[] => {
    if (seen.has(d)) return [];
    seen.add(d);
    if (isFunction(d) || ts.isClassDeclaration(d)) return [d];
    if (!ts.isVariableDeclaration(d) || !d.initializer) return [];
    const of = (e: ts.Expression): ts.Declaration[] => {
      const x = withoutWrapper(e);
      if (ts.isConditionalExpression(x)) return [...of(x.whenTrue), ...of(x.whenFalse)];
      if (ts.isBinaryExpression(x) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(x.operatorToken.kind)) return [...of(x.left), ...of(x.right)];
      const t = ts.isIdentifier(x) || ts.isPropertyAccessExpression(x) ? declOf(x) : undefined;
      return t ? drawnBy(t, seen) : [];
    };
    return [...new Set(of(d.initializer))];
  };
  /**
   * The expression is a value being handed over (argument, object property, JSX attribute or return), not something
   * that is called nor a receiver.
   */
  const asValue = (n: ts.Expression): boolean => {
    const p = n.parent;
    if (ts.isPropertyAccessExpression(p) && p.name === n) return false;
    if (ts.isIdentifier(n) && ts.isPropertyAccessExpression(p)) return false;
    return (
      ((ts.isCallExpression(p) || ts.isNewExpression(p)) && p.expression !== n && !!p.arguments?.includes(n)) ||
      (ts.isPropertyAssignment(p) && p.initializer === n) ||
      ts.isShorthandPropertyAssignment(p) ||
      ts.isJsxExpression(p) ||
      (ts.isArrowFunction(p) && p.body === n)
    );
  };
  // ---------- Generic executors: dispatch by parameter ---------- `executeUseCase({ useCase })` calls
  // `useCase.execute()` on a parameter typed with an interface: statically
  // it may go to any implementation, but in each call it goes to the one passed to it. The call inside the executor is
  // marked with `dispatch` (by which parameter) and each call to the executor, with `binding` (which class it passes in
  // that
  // parameter). The walk joins the two and does not open all candidates.
  const ABSTRACT = (d: ts.Node) => ts.isMethodSignature(d) || ts.isPropertySignature(d) || ((ts.isMethodDeclaration(d) || ts.isPropertyDeclaration(d)) && !!ts.getModifiers(d)?.some((x) => x.kind === ts.SyntaxKind.AbstractKeyword));
  /** The function whose parameters are those of the symbol being read. */
  const bodyFn = (body: ts.Node): ts.SignatureDeclaration | null => (ts.isFunctionLike(body) ? body : body.parent && ts.isFunctionLike(body.parent) ? body.parent : null);
  const declFn = (d: ts.Declaration): ts.SignatureDeclaration | null => {
    if ((ts.isFunctionDeclaration(d) || ts.isMethodDeclaration(d)) && d.body) return d;
    if (ts.isVariableDeclaration(d) || ts.isPropertyAssignment(d) || ts.isPropertyDeclaration(d)) return literalFunction(d.initializer);
    return null;
  };
  /** The symbol of an identifier, also the value of a shorthand property (`{ useCase }`). */
  const declById = (id: ts.Identifier): ts.Declaration | undefined => {
    const s = ts.isShorthandPropertyAssignment(id.parent) && id.parent.name === id ? checker.getShorthandAssignmentValueSymbol(id.parent) : checker.getSymbolAtLocation(id);
    const r = real(s);
    return r?.valueDeclaration ?? r?.declarations?.[0];
  };
  /** A parameter of `fn` (also a destructured field of it): its path, `0` or `0.useCase`. */
  const declPath = (d: ts.Node, fn: ts.SignatureDeclaration): string | null => {
    const props: string[] = [];
    let x: ts.Node = d;
    while (ts.isBindingElement(x)) {
      const n = x.propertyName ?? x.name;
      if (!ts.isObjectBindingPattern(x.parent) || !(ts.isIdentifier(n) || ts.isStringLiteral(n))) return null;
      props.unshift(n.text);
      x = x.parent.parent;
    }
    return ts.isParameter(x) && x.parent === fn ? [String(fn.parameters.indexOf(x)), ...props].join(".") : null;
  };
  /** `useCase`, `args.useCase` or a destructured `{ useCase }`: by which parameter of `fn` the expression arrives. */
  const paramPath = (e: ts.Expression, fn: ts.SignatureDeclaration): string | null => {
    e = withoutWrapper(e);
    if (ts.isPropertyAccessExpression(e)) {
      const r = paramPath(e.expression, fn);
      return r === null ? null : `${r}.${e.name.text}`;
    }
    const d = ts.isIdentifier(e) ? declById(e) : undefined;
    return d ? declPath(d, fn) : null;
  };
  /** The argument that enters through a parameter path in a call (`0.useCase` → `{ useCase: this._x }` → `this._x`). */
  const argOf = (n: ts.CallExpression | ts.NewExpression, path: string): ts.Expression | null => {
    const [i, ...props] = path.split(".");
    let e: ts.Expression | undefined = n.arguments?.[Number(i)];
    for (const p of props) {
      if (!e) return null;
      e = withoutWrapper(e);
      if (!ts.isObjectLiteralExpression(e)) return null;
      const prop = e.properties.find((x) => x.name && (ts.isIdentifier(x.name) || ts.isStringLiteral(x.name)) && x.name.text === p);
      e = prop && ts.isPropertyAssignment(prop) ? prop.initializer : prop && ts.isShorthandPropertyAssignment(prop) ? prop.name : undefined;
    }
    return e ?? null;
  };
  const isConcrete = (d: ts.Node | undefined): d is ts.ClassLikeDeclaration =>
    !!d && ts.isClassLike(d) && !!d.name && ofRepo(d.getSourceFile()) && !ts.getModifiers(d)?.some((x) => x.kind === ts.SyntaxKind.AbstractKeyword);
  /** The class and its repo bases, from the most concrete to the most general (`file#Class`). */
  const chainOf = (c: ts.ClassLikeDeclaration): string[] => {
    const out: string[] = [];
    for (let k: ts.ClassLikeDeclaration | undefined = c, i = 0; k && i < 8; i++) {
      if (k.name && ofRepo(k.getSourceFile())) out.push(`${rel(k.getSourceFile())}#${k.name.text}`);
      const ext: ts.ExpressionWithTypeArguments | undefined = k.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0];
      const b: ts.Declaration | undefined = ext ? real(checker.getSymbolAtLocation(ext.expression))?.declarations?.[0] : undefined;
      k = b && ts.isClassLike(b) ? b : undefined;
    }
    return out;
  };
  /**
   * The concrete classes a value can be: `new X()`, the class itself, what is injected with a bound token
   * (`@Inject(TOKEN)`), a variable with its initializer or the declared type (`private readonly _x: RemoveUser`). ¶
   */
  const classesOf = (e0: ts.Expression, depth = 0): ts.ClassLikeDeclaration[] => {
    const r = known(e0, depth);
    if (r.length) return r;
    const td = checker.getTypeAtLocation(withoutWrapper(e0)).getSymbol()?.declarations?.[0];
    return isConcrete(td) ? [td] : [];
  };
  /**
   * The classes a value is by how it is built or injected, without looking at the declared type: `new X()`, a variable
   * or a field with its initializer, what is injected with a bound token (`@Inject(TOKEN)`), or the type used as a
   * token (`constructor(private gateway: Gateway)` with `{ provide: Gateway, useClass: Stripe }`). Empty if unknown. ¶
   */
  const known = (e0: ts.Expression, depth = 0): ts.ClassLikeDeclaration[] => {
    const e = withoutWrapper(e0);
    if (depth > 3) return [];
    if (ts.isNewExpression(e)) {
      const d = declOf(e.expression);
      return isConcrete(d) ? [d] : [];
    }
    const id = ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.name) ? e.name : ts.isIdentifier(e) ? e : null;
    const d = id ? declById(id) : undefined;
    if (isConcrete(d)) return [d];
    if (d && (ts.isParameter(d) || ts.isPropertyDeclaration(d))) {
      const inj = decorator(d, "Inject") ?? decorator(d, "inject");
      const type = d.type && ts.isTypeReferenceNode(d.type) ? real(checker.getSymbolAtLocation(d.type.typeName))?.declarations?.[0] : undefined;
      const token = inj && ts.isCallExpression(inj) ? declOf(inj.arguments[0]) : type;
      const linkedOne = token ? linked.get(token) : undefined;
      if (linkedOne?.length) return linkedOne;
      // A constructor parameter (`constructor(private notifier: Notifier)`) without a container: what is passed to it
      // in each `new Class(…)` of the repo. Only if all constructions say which class goes there; if one is unknown,
      // it stays as an unresolved dispatch (dec. 295: uncovered by the bench with a hand-written composition root).
      if (ts.isParameter(d) && ts.isConstructorDeclaration(d.parent) && !d.dotDotDotToken) {
        const sites = constructs.get(d.parent.parent) ?? [];
        const i = d.parent.parameters.indexOf(d);
        const out: ts.ClassLikeDeclaration[] = [];
        let isAll = sites.length > 0;
        for (const site of sites) {
          const arg = site.arguments?.[i];
          const r = arg ? known(arg, depth + 1) : [];
          if (!r.length) {
            isAll = false;
            break;
          }
          for (const c of r) if (!out.includes(c)) out.push(c);
        }
        if (isAll) return out;
      }
    }
    if (d && (ts.isVariableDeclaration(d) || ts.isPropertyDeclaration(d)) && d.initializer) {
      const r = known(d.initializer, depth + 1);
      if (r.length) return r;
    }
    return [];
  };
  /** Classes that extend or implement `c`, at any distance. */
  const descendants = (c: ts.Node): ts.ClassLikeDeclaration[] => {
    const out: ts.ClassLikeDeclaration[] = [];
    const pending = [...(implement.get(c) ?? [])];
    while (pending.length) {
      const k = pending.shift()!;
      if (out.includes(k)) continue;
      out.push(k);
      pending.push(...(implement.get(k) ?? []));
    }
    return out;
  };
  /** A test file: its classes (doubles, fakes) are not candidates for a call from production code. */
  const OF_TEST = /[._-](test|spec)\.[^./]+$|(^|\/)(__tests__|__mocks__|tests?|e2e)\//;
  /**
   * The candidates of a call: for an abstract member, its implementations; for a concrete method some subclass
   * redefines, the class's and each redefinition (dec. 274). Two or more is a dynamic dispatch. ¶
   */
  const candidates = (d: ts.Declaration, fromFile?: string): Array<{ file: string; symbol: string }> => {
    const c = container(d);
    if (!c?.name) return [];
    const prod = !fromFile || !OF_TEST.test(fromFile);
    const util = (xs: Array<{ file: string; symbol: string }>) => (prod ? xs.filter((x) => !OF_TEST.test(x.file)) : xs);
    if (ABSTRACT(d)) return util(targets(d));
    const m = nameMember(d as ts.ClassElement);
    if (!ts.isMethodDeclaration(d) || !m || !ts.isClassLike(c)) return [];
    const redefine = descendants(c).filter((k) => k.name && k.members.some((x) => nameMember(x) === m && isFunctionMember(x)));
    if (!redefine.length) return [];
    return util([{ file: rel(c.getSourceFile()), symbol: `${c.name.text}.${m}` }, ...redefine.map((k) => ({ file: rel(k.getSourceFile()), symbol: `${k.name!.text}.${m}` }))]);
  };
  /** By which parameters of `fn` it dispatches (also those it passes to another generic executor). */
  const memoPaths = new Map<ts.Node, Set<string>>();
  const genericPaths = (fn: ts.SignatureDeclaration): Set<string> => {
    const already = memoPaths.get(fn);
    if (already) return already;
    const out = new Set<string>();
    memoPaths.set(fn, out);
    const body = (fn as ts.FunctionLikeDeclaration).body;
    const ver = (n: ts.Node): void => {
      if (ts.isCallExpression(n)) {
        const e = n.expression;
        const d = ts.isPropertyAccessExpression(e) ? declOf(e) : undefined;
        if (d && ts.isPropertyAccessExpression(e) && candidates(d).length >= 2) {
          const r = paramPath(e.expression, fn);
          if (r !== null) out.add(r);
        }
        const called = ts.isPropertyAccessExpression(e) || ts.isIdentifier(e) ? declOf(e) : undefined;
        const f2 = called ? declFn(called) : null;
        if (f2 && f2 !== fn) {
          for (const r2 of genericPaths(f2)) {
            const a = argOf(n, r2);
            const r = a ? paramPath(a, fn) : null;
            if (r !== null) out.add(r);
          }
        }
      }
      ts.forEachChild(n, ver);
    };
    if (body) ver(body);
    return out;
  };
  /** What the caller passes in each parameter the executor `d` dispatches through. */
  const linkOf = (n: ts.CallExpression | ts.NewExpression, d: ts.Declaration, ownFn: ts.SignatureDeclaration | null): Binding[] | null => {
    const f = declFn(d);
    const paths = f ? [...genericPaths(f)].sort(cmp) : [];
    const out: Binding[] = [];
    for (const binding of paths) {
      const a = argOf(n, binding);
      if (!a) continue;
      const cs = classesOf(a);
      if (cs.length) out.push({ by: binding, to: cs.map(chainOf) });
      else {
        const source = ownFn ? paramPath(a, ownFn) : null;
        if (source !== null) out.push({ by: binding, of: source });
      }
    }
    return out.length ? out : null;
  };
  // Mediator / command bus: `bus.execute(new CreateOrder(…))` goes to the handler registered for that message
  // (`@CommandHandler(CreateOrder)`, `@QueryHandler`, `@EventsHandler(A, B)`), not to all classes with `execute`.
  const handlers = new Map<ts.Node, Array<{ file: string; symbol: string }>>();
  for (const sf of sources) {
    const ver = (n: ts.Node): void => {
      if (ts.isClassDeclaration(n) && n.name) {
        for (const dec of ["CommandHandler", "QueryHandler", "EventsHandler", "EventHandler", "RequestHandler", "Handles"]) {
          const x = decorator(n, dec);
          if (!x || !ts.isCallExpression(x)) continue;
          const m = n.members.map((k) => nameMember(k)).find((k) => k === "execute" || k === "handle");
          if (!m) continue;
          for (const arg of x.arguments) {
            const msg = declOf(arg);
            if (msg && ts.isClassLike(msg)) handlers.set(msg, [...(handlers.get(msg) ?? []), { file: rel(sf), symbol: `${n.name.text}.${m}` }]);
          }
        }
      }
      ts.forEachChild(n, ver);
    };
    ver(sf);
  }

  const isFunction = (d: ts.Declaration): boolean =>
    ts.isFunctionDeclaration(d) ||
    ts.isMethodDeclaration(d) ||
    (ts.isPropertyAssignment(d) && !!literalFunction(d.initializer)) ||
    (ts.isVariableDeclaration(d) && !!literalFunction(d.initializer)) ||
    (ts.isPropertyAccessExpression(d) && ts.isBinaryExpression(d.parent) && d.parent.left === d && !!literalFunction(d.parent.right)) ||
    (ts.isBinaryExpression(d) && !!literalFunction(d.right));
  /**
   * The call `n` only happens on the error path of the `top` body (`on_failure`): inside the block of a `catch`, of the
   * function passed to `.catch(…)` (or as the second argument of `.then(ok, error)`), or of an error handler by name
   * (`onError: (e) => …`, `onError={…}`, `onFailure() {…}`). The `try` and the `finally` belong to the flow. ¶
   */
  const inErrorPath = (n: ts.Node, cap: ts.Node): boolean => {
    for (let h: ts.Node = n, p = n.parent; p && h !== cap; h = p, p = p.parent) {
      if (ts.isCatchClause(p) && h === p.block) return true;
      if (ts.isCallExpression(p) && h !== p.expression && ts.isPropertyAccessExpression(p.expression)) {
        const i = p.arguments.indexOf(h as ts.Expression), m = p.expression.name.text;
        if ((m === "catch" && i === 0) || (m === "then" && i === 1)) return true;
      }
      const name = (ts.isPropertyAssignment(p) && h === p.initializer) || (ts.isMethodDeclaration(p) && h === p.body) ? p.name.getText() : ts.isJsxAttribute(p) ? p.name.getText() : null;
      if (name && ERROR_HANDLER.test(name)) return true;
    }
    return false;
  };
  const invocationsOf = (
    body: ts.Node,
    fromCommit: string,
    file: string,
    out: Map<string, Invocation>,
    withoutResolver?: UnresolvedCall[],
  ) => {
    const ownFn = bodyFn(body);
    const add = (d: ts.Declaration, n: ts.Node, extra?: { dispatch?: Dispatch; binding?: Binding[] | null; only?: Set<string>; goals?: Array<{ file: string; symbol: string }> }) => {
      const sf = inErrorPath(n, body);
      for (const t of extra?.goals ?? targets(d)) {
        if (t.file === file && t.symbol === fromCommit) continue;
        if (extra?.only && !extra.only.has(`${t.file}#${t.symbol}`)) continue;
        // Each call with its line: `who_calls` cites them all; the walk follows one step per target.
        const l = line(n), k = `${fromCommit}\u0000${t.file}\u0000${t.symbol}\u0000${l}`;
        if (!out.has(k)) out.set(k, { from: fromCommit, file: t.file, symbol: t.symbol, line: l, ...(extra?.dispatch ? { dispatch: extra.dispatch } : {}), ...(extra?.binding ? { binding: extra.binding } : {}), ...(sf ? { onFailure: true } : {}) });
      }
    };
    /**
     * A call to an abstract member with several implementations: if the receiver is a parameter, it dispatches through
     * it (resolved by the caller); if it is a local variable, its initializer is tried and otherwise it stays
     * unresolved. Returns `null` if it is not a dynamic dispatch (it is added as usual). ¶
     */
    const dispatch = (d: ts.Declaration, e: ts.PropertyAccessExpression, n: ts.Node): boolean => {
      const cands = candidates(d, file);
      // A single implementation in production code (those in tests do not count): it goes to that one.
      if (cands.length === 1 && ABSTRACT(d)) {
        add(d, n, { goals: cands });
        return true;
      }
      if (cands.length < 2) return false;
      const r = withoutWrapper(e.expression);
      // What is known about the receiver by how it is built or injected (`new X()`, `@Inject(TOKEN)`, `useClass`): it
      // goes to that class's implementation (the first in its chain that defines it).
      const cs = known(r);
      if (cs.length) {
        const chosen = new Map<string, { file: string; symbol: string }>();
        for (const str of cs.map(chainOf)) {
          const t = str.map((c) => cands.find((x) => `${x.file}#${x.symbol.slice(0, x.symbol.lastIndexOf("."))}` === c)).find(Boolean);
          if (t) chosen.set(`${t.file}#${t.symbol}`, t);
        }
        if (chosen.size) {
          add(d, n, { goals: [...chosen.values()] });
          return true;
        }
      }
      // `this.method()` inside the class: the class's (a subclass that redefines it is seen from its own walk).
      if (r.kind === ts.SyntaxKind.ThisKeyword || r.kind === ts.SyntaxKind.SuperKeyword) return false;
      // By a parameter it is resolved by the caller (`binding`); a field (`this.gateway`) or a variable that cannot be
      // resolved stays as an unresolved dispatch, with a notice, instead of opening to all candidates (dec. 274).
      const binding = (ownFn ? paramPath(r, ownFn) : null) ?? "?";
      const c = container(d)!;
      add(d, n, { goals: cands, dispatch: { by: binding, abstract: `${c.name!.text}.${nameMember(d as ts.ClassElement)}`, candidates: cands.length, call: e.getText().replace(/\s+/g, " ").slice(0, 80) } });
      return true;
    };
    // `export const api = { create, list: fetchOrders }`: the property is another name for that function.
    const follow = (d: ts.Declaration | undefined): ts.Declaration | undefined => {
      for (let i = 0; d && i < 3; i++) {
        const s = ts.isShorthandPropertyAssignment(d) ? checker.getShorthandAssignmentValueSymbol(d) : ts.isPropertyAssignment(d) && ts.isIdentifier(d.initializer) ? checker.getSymbolAtLocation(d.initializer) : undefined;
        const t = s ? real(s)?.declarations?.[0] : undefined;
        if (!t) break;
        d = t;
      }
      return d;
    };
    const addTarget = (t: { file: string; symbol: string }, n: ts.Node) => {
      if (t.file === file && t.symbol === fromCommit) return;
      const l = line(n), k = `${fromCommit}\u0000${t.file}\u0000${t.symbol}\u0000${l}`;
      if (!out.has(k)) out.set(k, { from: fromCommit, file: t.file, symbol: t.symbol, line: l, ...(inErrorPath(n, body) ? { onFailure: true } : {}) });
    };
    const ver = (n: ts.Node): void => {
      // A function taken from the object a hook returns or a context publishes (`const { save } = useX()`,
      // `ctx.close`): it goes to the function inside the hook or the Provider, not to wherever the type says.
      const used = ts.isCallExpression(n) ? n.expression : (ts.isPropertyAccessExpression(n) || ts.isIdentifier(n)) && asValue(n) ? n : null;
      const x = used && (ts.isIdentifier(used) || ts.isPropertyAccessExpression(used) || (ts.isNonNullExpression(used) && ts.isPropertyAccessExpression(used.expression))) ? exposed(ts.isNonNullExpression(used) ? used.expression : used) : null;
      if (x) {
        for (const t of x.targets) addTarget(t, n);
        // Only a call is surely a function: a value with no target may be data (`session.user`).
        if (!x.targets.length && x.reason && withoutResolver && ts.isCallExpression(n)) withoutResolver.push({ from: fromCommit, line: line(n), call: n.expression.getText().replace(/\s+/g, " ").slice(0, 80), reason: x.reason });
        ts.forEachChild(n, ver);
        return;
      }
      // Reading a context is depending on what its Provider loads and publishes as data (`data: rows` ← `useReport()`).
      if (ts.isCallExpression(n) && (nameCalled(n) === "useContext" || nameCalled(n) === "use")) {
        const ctx = contextOf(n.arguments[0]);
        for (const t of ctx ? (contextExposure(ctx).data ?? []) : []) addTarget(t, n);
      }
      if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
        const e = n.expression;
        const name = ts.isPropertyAccessExpression(e) ? e.name : ts.isIdentifier(e) ? e : null;
        const d = follow(name ? real(checker.getSymbolAtLocation(name))?.declarations?.[0] : undefined);
        if (withoutResolver && ts.isPropertyAccessExpression(e)) {
          // A method of an `any` object, or of a repo interface no known class implements.
          const c = d ? container(d) : null;
          const orphan = !!d && ofRepo(d.getSourceFile()) && (ts.isMethodSignature(d) || ts.isPropertySignature(d)) && !!c && !(implement.get(c)?.length);
          if ((!d && anyReceiver(e)) || orphan) withoutResolver.push({ from: fromCommit, line: line(n), call: e.getText().replace(/\s+/g, " ").slice(0, 80) });
        }
        if (d && ts.isPropertyAccessExpression(e) && dispatch(d, e, n)) {
          // Ya agregada, por sitio de llamada.
        } else if (d) add(d, n, { binding: linkOf(n, d, ownFn) });
        // A message for a bus or a mediator (`bus.execute(new CreateOrder())`): it goes to its handler.
        for (const a of n.arguments ?? []) {
          const x = withoutWrapper(a);
          const msg = ts.isNewExpression(x) ? declOf(x.expression) : undefined;
          for (const t of msg ? (handlers.get(msg) ?? []) : []) addTarget(t, n);
        }
      } else if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && /^[A-Z]/.test(n.tagName.getText().split(".").pop()!)) {
        // `<Form />` draws (calls) the component.
        const t = n.tagName;
        const d = ts.isIdentifier(t) || ts.isPropertyAccessExpression(t) ? declOf(t) : undefined;
        for (const x of d ? drawnBy(d) : []) add(x, n);
      } else if ((ts.isPropertyAccessExpression(n) || ts.isIdentifier(n)) && asValue(n)) {
        // A function passed as a value (`mutationFn: api.remove`, `onClick={save}`, `.then(process)`) is going to be
        // called.
        const d = real(checker.getSymbolAtLocation(ts.isPropertyAccessExpression(n) ? n.name : n))?.declarations?.[0];
        if (d && (isFunction(d) || internalOf(d))) add(d, n);
      }
      ts.forEachChild(n, ver);
    };
    ver(body);
  };

  // ---------- Objects that expose a hook or a context ---------- A screen does not always call the function: it takes
  // it from the object a hook gives it (`const { save } = useOrders()`,
  // `otp.open()`) or a context (`useContext(SessionContext).close`), and the function lives inside the hook or the
  // component that provides the context (`<SessionContext.Provider value={{ enter, close: leave }}>`). Those inner
  // functions
  // become `Owner.function` symbols, with their range, and the use goes to them.
  type Target = { file: string; symbol: string };
  interface Owner {
    name: string;
    fn: ts.Node;
  }
  interface Internal {
    file: string;
    name: string;
    owner: string;
    decl: ts.Node;
    body: ts.Node;
  }
  interface Exposure {
    /** How it is named in a reason: `useOrders` or `SessionContext`. */
    name: string;
    keys: Map<string, Target[]>;
    noProvider?: boolean;
    /**
     * Something it exposes could not be read (`...useQuery()`, a `return query`): a missing key may come from there.
     */
    open?: boolean;
    /** Of a context: what its Provider calls to build the values that are not functions (the data it publishes). */
    data?: Target[];
  }
  /** Functions inside a hook or a Provider that are exposed: by the function's node. */
  const internal = new Map<ts.Node, Internal>();
  const internalsOf = new Map<string, Internal[]>();
  const withoutWrapper = (e: ts.Expression): ts.Expression => {
    while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
    return e;
  };
  const nameCalled = (c: ts.CallExpression) => (ts.isIdentifier(c.expression) ? c.expression.text : ts.isPropertyAccessExpression(c.expression) ? c.expression.name.text : "");
  /** `() => …`, `function …` or `useCallback(() => …, [])`: the function. */
  const innerFunction = (e: ts.Expression | undefined): ts.ArrowFunction | ts.FunctionExpression | null => {
    if (!e) return null;
    const x = withoutWrapper(e);
    if (ts.isCallExpression(x) && nameCalled(x) === "useCallback") return literalFunction(x.arguments[0]);
    return literalFunction(x);
  };
  /** Nearest function that contains `n`. */
  const functionOf = (n: ts.Node): ts.Node | null => {
    for (let p = n.parent; p; p = p.parent) if (ts.isFunctionLike(p)) return p;
    return null;
  };
  /** Top-level symbol (function) that contains `n`, with its function node. */
  const ownerOf = (n: ts.Node): Owner | null => {
    for (let p: ts.Node | undefined = n; p; p = p.parent) {
      if (ts.isFunctionDeclaration(p) && p.name && ts.isSourceFile(p.parent)) return { name: p.name.text, fn: p };
      if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && ts.isVariableStatement(p.parent.parent) && ts.isSourceFile(p.parent.parent.parent)) {
        const f = literalFunction(p.initializer);
        return f ? { name: p.name.text, fn: f } : null;
      }
    }
    return null;
  };
  /**
   * The registered inner function that declares `d` (`const f = () => …`, `useCallback`, `function f`), if there is
   * one.
   */
  const internalOf = (d: ts.Node): Internal | undefined => {
    const f = ts.isVariableDeclaration(d) ? innerFunction(d.initializer) : ts.isFunctionDeclaration(d) ? d : null;
    return f ? internal.get(f) : undefined;
  };
  /** All functions declared in the owner's body: also those not exposed, to follow the inner chains. */
  const registerAll = (owner: Owner) => {
    const body = (owner.fn as ts.FunctionLikeDeclaration).body;
    if (!body || !ts.isBlock(body)) return;
    for (const st of body.statements) {
      if (ts.isFunctionDeclaration(st) && st.name && st.body) register(owner, st.name.text, st, st);
      if (!ts.isVariableStatement(st)) continue;
      for (const d of st.declarationList.declarations) {
        const f = ts.isIdentifier(d.name) ? innerFunction(d.initializer) : null;
        if (f) register(owner, d.name.getText(), d, f);
      }
    }
  };
  /** What the owner calls to build some values: following its variables (`data: filtered` ← `rows` ← `useReport()`). */
  const dataOf = (values: ts.Expression[], owner: Owner): Target[] => {
    const out = new Map<string, Target>();
    const views = new Set<ts.Node>();
    const ver = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && (ts.isIdentifier(n.expression) || ts.isPropertyAccessExpression(n.expression))) {
        const d = declOf(n.expression);
        if (d && ofRepo(d.getSourceFile()) && (isFunction(d) || internalOf(d))) for (const t of targets(d)) out.set(`${t.file}#${t.symbol}`, t);
      }
      if (ts.isIdentifier(n)) {
        const sym = ts.isShorthandPropertyAssignment(n.parent) && n.parent.name === n ? checker.getShorthandAssignmentValueSymbol(n.parent) : checker.getSymbolAtLocation(n);
        const d = real(sym)?.declarations?.[0];
        let v: ts.Node | undefined = d;
        while (v && ts.isBindingElement(v)) v = v.parent.parent;
        if (v && ts.isVariableDeclaration(v) && v.initializer && functionOf(v) === owner.fn && !views.has(v) && !innerFunction(v.initializer)) {
          views.add(v);
          ver(v.initializer);
        }
      }
      ts.forEachChild(n, ver);
    };
    values.forEach(ver);
    return [...out.values()].sort((a, b) => cmp(a.file, b.file) || cmp(a.symbol, b.symbol));
  };
  const register = (owner: Owner, name: string, decl: ts.Node, fn: ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration): Target => {
    const already = internal.get(fn);
    if (already) return { file: already.file, symbol: already.name };
    const file = rel(fn.getSourceFile());
    const i: Internal = { file, name: `${owner.name}.${name}`, owner: owner.name, decl, body: fn.body ?? fn };
    internal.set(fn, i);
    internalsOf.set(file, [...(internalsOf.get(file) ?? []), i]);
    return { file, symbol: i.name };
  };
  /**
   * What `e` is worth inside `owner`, if it is a function: inner (registered), from the repo, or taken from another
   * object.
   */
  const valueOf = (e: ts.Expression, owner: Owner, key: string, prop: ts.Node, sym?: ts.Symbol): Target[] => {
    const x = withoutWrapper(e);
    const f = innerFunction(x);
    if (f) return [register(owner, key, prop, f)];
    if (ts.isPropertyAccessExpression(x) || (ts.isIdentifier(x) && !sym)) {
      const r = exposed(x);
      if (r) return r.targets;
    }
    if (!ts.isIdentifier(x)) return [];
    const d = real(sym ?? checker.getSymbolAtLocation(x))?.declarations?.[0];
    if (!d || !ofRepo(d.getSourceFile())) return [];
    if (ts.isVariableDeclaration(d) && ts.isIdentifier(d.name) && functionOf(d) === owner.fn) {
      const fi = innerFunction(d.initializer);
      return fi ? [register(owner, d.name.text, d, fi)] : [];
    }
    if (ts.isFunctionDeclaration(d) && d.name && functionOf(d) === owner.fn) return [register(owner, d.name.text, d, d)];
    if (ts.isBindingElement(d)) return exposed(x)?.targets ?? [];
    return isFunction(d) ? targets(d) : [];
  };
  /** Keys of a literal object (or of the one a `useMemo` builds, or a variable holding one of those) inside `owner`. */
  type ObjectShape = Map<string, Target[]> & { open?: boolean; data?: ts.Expression[] };
  const objectOf = (e: ts.Expression | undefined, owner: Owner, depth = 0): ObjectShape | null => {
    if (!e || depth > 4) return null;
    const x = withoutWrapper(e);
    if (ts.isObjectLiteralExpression(x)) {
      const keys: ObjectShape = new Map<string, Target[]>();
      keys.data = [];
      for (const p of x.properties) {
        if (ts.isSpreadAssignment(p)) {
          const o = objectOf(p.expression, owner, depth + 1);
          const ex = o ? null : valueExposure(p.expression);
          for (const [k, v] of o ?? ex?.keys ?? []) keys.set(k, v);
          if ((!o && !ex) || o?.open || ex?.open) keys.open = true;
          keys.data.push(...(o?.data ?? []));
          continue;
        }
        if (!p.name || !(ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) continue;
        const k = p.name.text;
        if (ts.isShorthandPropertyAssignment(p)) keys.set(k, valueOf(p.name, owner, k, p, checker.getShorthandAssignmentValueSymbol(p)));
        else if (ts.isPropertyAssignment(p)) keys.set(k, valueOf(p.initializer, owner, k, p));
        if (!keys.get(k)?.length && (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p))) keys.data.push(ts.isPropertyAssignment(p) ? p.initializer : p.name);
        else if (ts.isMethodDeclaration(p) && p.body) keys.set(k, [register(owner, k, p, p as unknown as ts.FunctionExpression)]);
      }
      return keys;
    }
    // `useMemo(() => ({ … }), [])` o `useMemo(() => { return { … } }, [])`.
    if (ts.isCallExpression(x) && nameCalled(x) === "useMemo") {
      const f = literalFunction(x.arguments[0]);
      if (!f) return null;
      if (!ts.isBlock(f.body)) return objectOf(f.body, owner, depth + 1);
      for (const r of returns(f)) {
        const o = objectOf(r, owner, depth + 1);
        if (o) return o;
      }
      return null;
    }
    if (ts.isIdentifier(x)) {
      const d = real(checker.getSymbolAtLocation(x))?.declarations?.[0];
      if (d && ts.isVariableDeclaration(d) && functionOf(d) === owner.fn) return objectOf(d.initializer, owner, depth + 1);
    }
    return null;
  };
  /** What a function returns: its `return`s (not those of inner functions) or the body of an arrow. */
  const returns = (f: ts.Node): ts.Expression[] => {
    const body = (f as ts.FunctionLikeDeclaration).body;
    if (!body) return [];
    if (!ts.isBlock(body)) return [body];
    const out: ts.Expression[] = [];
    const ver = (n: ts.Node): void => {
      if (ts.isFunctionLike(n)) return;
      if (ts.isReturnStatement(n) && n.expression) out.push(n.expression);
      ts.forEachChild(n, ver);
    };
    ts.forEachChild(body, ver);
    return out;
  };
  /** The variable `C` of `const C = createContext(…)`, if `e` names it. */
  const contextOf = (e: ts.Expression | undefined): ts.VariableDeclaration | null => {
    const d = e && (ts.isIdentifier(e) || ts.isPropertyAccessExpression(e)) ? declOf(e) : undefined;
    if (!d || !ts.isVariableDeclaration(d) || !d.initializer || !ofRepo(d.getSourceFile())) return null;
    const i = withoutWrapper(d.initializer);
    return ts.isCallExpression(i) && nameCalled(i) === "createContext" ? d : null;
  };
  /**
   * Who provides each context: `<C.Provider value={…}>` or `<C value={…}>` (React 19), with the component that draws
   * it.
   */
  const providers = new Map<ts.VariableDeclaration, Array<{ owner: Owner; value: ts.Expression }>>();
  for (const sf of sources) {
    if (!/\.[jt]sx$/.test(sf.fileName) && !sf.text.includes("Provider")) continue;
    const ver = (n: ts.Node): void => {
      if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
        const t = n.tagName;
        const ctx = ts.isPropertyAccessExpression(t) && t.name.text === "Provider" ? contextOf(t.expression) : ts.isIdentifier(t) ? contextOf(t) : null;
        const attr = ctx && n.attributes.properties.find((a): a is ts.JsxAttribute => ts.isJsxAttribute(a) && a.name.getText() === "value");
        const value = attr?.initializer && ts.isJsxExpression(attr.initializer) ? attr.initializer.expression : undefined;
        const owner = value ? ownerOf(n) : null;
        if (ctx && value && owner) providers.set(ctx, [...(providers.get(ctx) ?? []), { owner, value }]);
      }
      ts.forEachChild(n, ver);
    };
    ver(sf);
  }
  const exposures = new Map<ts.Node, Exposure | null>();
  const contextExposure = (ctx: ts.VariableDeclaration): Exposure => {
    if (exposures.has(ctx)) return exposures.get(ctx) ?? { name: ctx.name.getText(), keys: new Map() };
    exposures.set(ctx, null);
    const ps = providers.get(ctx) ?? [];
    const keys = new Map<string, Target[]>();
    let open = false;
    const data: Target[] = [];
    for (const p of ps) {
      const o = objectOf(p.value, p.owner);
      if (!o || o.open) open = true;
      registerAll(p.owner);
      for (const t of dataOf(o?.data ?? [], p.owner)) if (!data.some((y) => y.file === t.file && y.symbol === t.symbol)) data.push(t);
      for (const [k, v] of o ?? []) keys.set(k, [...(keys.get(k) ?? []), ...v.filter((d) => !(keys.get(k) ?? []).some((y) => y.file === d.file && y.symbol === d.symbol))]);
    }
    const r: Exposure = { name: ctx.name.getText(), keys, ...(ps.length ? {} : { noProvider: true }), ...(open ? { open: true } : {}), ...(data.length ? { data } : {}) };
    exposures.set(ctx, r);
    return r;
  };
  /** Repo hook (`useSomething`) and what its returned object exposes (or the context it returns). */
  const hookExposure = (fn: ts.Node, name: string): Exposure | null => {
    if (exposures.has(fn)) return exposures.get(fn)!;
    exposures.set(fn, null);
    const owner: Owner = { name, fn };
    let r: Exposure | null = null;
    let open = false;
    for (const e of returns(fn)) {
      const o = objectOf(e, owner);
      const c = o ? null : valueExposure(e);
      if (!o && !c) {
        // `return null` stops early; anything else (an array, `useQuery()`) it is not known what it exposes.
        const x = withoutWrapper(e);
        if (x.kind !== ts.SyntaxKind.NullKeyword && !(ts.isIdentifier(x) && x.text === "undefined")) open = true;
        continue;
      }
      r ??= { name, keys: new Map() };
      for (const [k, v] of o ?? c!.keys) r.keys.set(k, v);
      if (o?.open || c?.open) open = true;
      if (c?.noProvider) r.noProvider = true;
      if (c) r.name = `${name} (${c.name})`;
    }
    if (r && open) r.open = true;
    if (r) registerAll(owner);
    exposures.set(fn, r);
    return r;
  };
  /** What a value exposes: `useContext(C)`, the call to a repo hook, or a variable holding one of the two. */
  const valueExposure = (e: ts.Expression | undefined, depth = 0): Exposure | null => {
    if (!e || depth > 4) return null;
    const x = withoutWrapper(e);
    if (ts.isCallExpression(x)) {
      const n = nameCalled(x);
      if (n === "useContext" || n === "use") {
        const ctx = contextOf(x.arguments[0]);
        return ctx ? contextExposure(ctx) : null;
      }
      if (!/^use[A-Z]/.test(n)) return null;
      const d = declOf(x.expression);
      if (!d || !ofRepo(d.getSourceFile())) return null;
      if (ts.isFunctionDeclaration(d) && d.name && ts.isSourceFile(d.parent)) return hookExposure(d, d.name.text);
      const f = ts.isVariableDeclaration(d) && ts.isIdentifier(d.name) ? literalFunction(d.initializer) : null;
      return f ? hookExposure(f, (d as ts.VariableDeclaration).name.getText()) : null;
    }
    if (ts.isIdentifier(x)) {
      const d = real(checker.getSymbolAtLocation(x))?.declarations?.[0];
      if (d && ts.isVariableDeclaration(d) && ts.isIdentifier(d.name) && d.initializer) return valueExposure(d.initializer, depth + 1);
    }
    return null;
  };
  /**
   * A use of a function taken from an exposed object: `v.m` with `const v = useX()` or `useContext(C)`, or `m` with
   * `const { m } = …`. `null` if it comes from neither; if it comes but is not resolved, without targets and with the
   * reason. ¶
   */
  const exposed = (n: ts.Expression): { targets: Target[]; reason?: string } | null => {
    let source: Exposure | null = null;
    let key: string | null = null;
    if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(withoutWrapper(n.expression))) {
      const d = real(checker.getSymbolAtLocation(withoutWrapper(n.expression)))?.declarations?.[0];
      if (d && ts.isVariableDeclaration(d) && ts.isIdentifier(d.name)) source = valueExposure(d.initializer);
      key = n.name.text;
    } else if (ts.isIdentifier(n)) {
      // `f({ save })`: the shorthand name is the property; the value is the variable.
      const sym = ts.isShorthandPropertyAssignment(n.parent) && n.parent.name === n ? checker.getShorthandAssignmentValueSymbol(n.parent) : checker.getSymbolAtLocation(n);
      const d = real(sym)?.declarations?.[0];
      if (d && ts.isBindingElement(d) && ts.isObjectBindingPattern(d.parent) && ts.isVariableDeclaration(d.parent.parent) && !d.dotDotDotToken) {
        source = valueExposure(d.parent.parent.initializer);
        const pn = d.propertyName;
        key = pn && (ts.isIdentifier(pn) || ts.isStringLiteral(pn)) ? pn.text : ts.isIdentifier(d.name) ? d.name.text : null;
      }
    }
    if (!source || key === null) return null;
    // A key that exists but is not a repo function (a `useState` `setX`, a query's `refetch`): there is nowhere to go
    // and nothing is missing. One that does not exist on an object that was not read entirely: it may come from what
    // was not read.
    if (source.keys.has(key)) return { targets: source.keys.get(key)! };
    if (source.noProvider) return { targets: [], reason: `${source.name}: no repo component provides it (\`<…Provider value={…}>\`)` };
    return source.open ? null : { targets: [], reason: `${source.name} does not expose \`${key}\`` };
  };

  /**
   * Top-level symbol that is not invoked and that names an identifier: type, interface, enum, class or constant (a
   * `const` that is not a function) of the repo. Functions are already in `invokes`. ¶
   */
  const referred = (id: ts.Identifier): { file: string; symbol: string } | null => {
    const p = id.parent;
    // `a.b`: `b` is a member, never a top-level symbol.
    if ((ts.isPropertyAccessExpression(p) || ts.isQualifiedName(p)) && (p as ts.PropertyAccessExpression).name === id) return null;
    const d = resolver(id)?.declarations?.[0];
    if (!d) return null;
    const sf = d.getSourceFile();
    if (!ofRepo(sf)) return null;
    if ((ts.isInterfaceDeclaration(d) || ts.isTypeAliasDeclaration(d) || ts.isEnumDeclaration(d) || ts.isClassDeclaration(d)) && d.name && ts.isSourceFile(d.parent)) return { file: rel(sf), symbol: d.name.text };
    if (ts.isVariableDeclaration(d) && ts.isIdentifier(d.name) && !literalFunction(d.initializer) && d.parent.flags & ts.NodeFlags.Const && ts.isVariableStatement(d.parent.parent) && ts.isSourceFile(d.parent.parent.parent)) {
      return { file: rel(sf), symbol: d.name.text };
    }
    return null;
  };
  /** References from `node` (attributed to `from`) to types, interfaces, enums, classes and constants of the repo. */
  const referencesOf = (node: ts.Node, fromCommit: string, file: string, out: Map<string, Reference>) => {
    const ver = (n: ts.Node): void => {
      if (ts.isIdentifier(n)) {
        const r = referred(n);
        if (r && !(r.file === file && r.symbol === fromCommit)) {
          const k = `${fromCommit}\u0000${r.file}\u0000${r.symbol}`;
          if (!out.has(k)) out.set(k, { from: fromCommit, file: r.file, symbol: r.symbol, line: line(n) });
        }
        return;
      }
      ts.forEachChild(n, ver);
    };
    ver(node);
  };
  /** Each part of a top-level statement with the symbol it belongs to (the same name as in `symbols`). */
  const partsOf = (st: ts.Statement): Array<[ts.Node, string]> => {
    if (ts.isFunctionDeclaration(st) && st.name) return [[st, st.name.text]];
    if ((ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st) || ts.isEnumDeclaration(st)) && st.name) return [[st, st.name.text]];
    if (ts.isClassDeclaration(st) && st.name) {
      const c = st.name.text;
      // A class's decorators stay out: they are registration (`@Module({ providers: [X] })`), not use; a change in a
      // service does not reach the module that declares it. Those of a method do count (a guard, a pipe, a DTO).
      const out: Array<[ts.Node, string]> = [...(st.heritageClauses ?? []), ...(st.typeParameters ?? [])].map((n) => [n, c] as [ts.Node, string]);
      for (const m of st.members) {
        const nm = nameMember(m);
        out.push([m, nm && isFunctionMember(m) ? `${c}.${nm}` : c]);
      }
      return out;
    }
    if (!ts.isVariableStatement(st)) return [];
    const out: Array<[ts.Node, string]> = [];
    const constant = !!(st.declarationList.flags & ts.NodeFlags.Const);
    for (const d of st.declarationList.declarations) {
      if (!ts.isIdentifier(d.name) || !d.initializer) continue;
      const name = d.name.text;
      if (literalFunction(d.initializer)) {
        out.push([d, name]);
        continue;
      }
      let o: ts.Expression = d.initializer;
      while (ts.isAsExpression(o) || ts.isSatisfiesExpression(o) || ts.isParenthesizedExpression(o)) o = o.expression;
      const fns = ts.isObjectLiteralExpression(o) ? objectFunctions(o) : [];
      if (fns.length) {
        const own = new Map(fns.map(([m, node]) => [node, `${name}.${m}`]));
        if (d.type) out.push([d.type, name]);
        for (const p of (o as ts.ObjectLiteralExpression).properties) out.push([p, own.get(p) ?? name]);
        if (ts.isAsExpression(d.initializer) || ts.isSatisfiesExpression(d.initializer)) out.push([d.initializer.type, name]);
      } else if (constant) out.push([d, name]);
    }
    return out;
  };

  // ---------- Events and queues ---------- Whoever publishes with a key (`emit("x")`, `enqueue(JOB)`) calls, deferred,
  // whoever subscribes with the same
  // key (`@OnEvent("x")`, `on("x", h)`, `register(JOB, { handle })`). The key is a literal or a repo constant (the same
  // declaration on both sides), so a `Set.add(x)` is not confused with a queue.
  const byPath = new Map<string, RawFile>();
  const publications: Array<{ key: string; text: string; file: string; from: string; line: number }> = [];
  const subscriptions = new Map<string, Array<{ file: string; symbol: string }>>();
  /**
   * Each publication and subscription seen, for the events contract. `strong`: the form leaves no doubt that it is a
   * message.
   */
  const seenMessages: Array<{ key: string; name: string; file: string; line: number; direction: "publishes" | "consumes"; strong: boolean }> = [];
  const nameMessage = (k: { key: string; text: string }) => (k.key.startsWith("s:") ? k.key.slice(2) : k.text);
  /** Verbs used only to publish; `add`, `send`, `trigger` and `fire` also name other things. */
  const PUBLIC_STRONG = new Set(["emit", "emitAsync", "publish", "enqueue", "produce", "dispatch"]);
  const keyMessage = (e: ts.Expression | undefined): { key: string; text: string } | null => {
    if (!e) return null;
    if (ts.isStringLiteralLike(e)) return e.text ? { key: `s:${e.text}`, text: `"${e.text}"` } : null;
    if (!ts.isIdentifier(e) && !ts.isPropertyAccessExpression(e)) return null;
    const d = declOf(e);
    if (!d || !ofRepo(d.getSourceFile())) return null;
    const ini = ts.isVariableDeclaration(d) || ts.isPropertyAssignment(d) || ts.isEnumMember(d) ? d.initializer : undefined;
    if (ini && ts.isStringLiteralLike(ini)) return { key: `s:${ini.text}`, text: e.getText() };
    return { key: `d:${rel(d.getSourceFile())}:${d.pos}`, text: e.getText() };
  };
  const symbolContainer = (n: ts.Node): string | null => {
    for (let p = n.parent; p; p = p.parent) {
      const i = internal.get(p);
      if (i) return i.name;
      if (ts.isClassElement(p) && p.parent && ts.isClassDeclaration(p.parent) && p.parent.name && ts.isSourceFile(p.parent.parent)) {
        const m = nameMember(p);
        return m && isFunctionMember(p) ? `${p.parent.name.text}.${m}` : null;
      }
      if (ts.isFunctionDeclaration(p) && p.name && ts.isSourceFile(p.parent)) return p.name.text;
      if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && literalFunction(p.initializer)) {
        if (ts.isVariableStatement(p.parent.parent) && ts.isSourceFile(p.parent.parent.parent)) return p.name.text;
      }
    }
    return null;
  };
  const HANDLER = ["handle", "handler", "process", "run", "execute", "perform", "consumes"];
  const handlerTargets = (e: ts.Expression, file: string): Array<{ file: string; symbol: string }> => {
    if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) {
      const tmp = new Map<string, { from: string; file: string; symbol: string; line: number }>();
      invocationsOf(e.body, "\u0000", file, tmp);
      return [...tmp.values()].map(({ file: a, symbol }) => ({ file: a, symbol }));
    }
    if (ts.isObjectLiteralExpression(e)) {
      const p = HANDLER.map((h) => property(e, h)).find(Boolean);
      if (p) return handlerTargets(p, file);
      const m = e.properties.find((x) => ts.isMethodDeclaration(x) && x.name && HANDLER.includes(x.name.getText()));
      if (m && ts.isMethodDeclaration(m) && m.body) {
        const tmp = new Map<string, { from: string; file: string; symbol: string; line: number }>();
        invocationsOf(m.body, "\u0000", file, tmp);
        return [...tmp.values()].map(({ file: a, symbol }) => ({ file: a, symbol }));
      }
      return [];
    }
    if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression) && e.expression.name.text === "bind") return handlerTargets(e.expression.expression, file);
    const d = declOf(e);
    return d ? targets(d) : [];
  };
  const PUBLIC = new Set(["emit", "emitAsync", "publish", "enqueue", "add", "send", "dispatch", "trigger", "produce", "fire"]);
  const SUBSCRIBE = new Set(["on", "once", "addListener", "subscribe", "register", "registerHandler", "handle", "process", "consumes", "listen"]);
  const DECORATORS = ["OnEvent", "Process", "EventPattern", "MessagePattern", "Subscribe", "SqsMessageHandler", "OnQueueEvent"];
  const subscribe = (key: string, t: Array<{ file: string; symbol: string }>) => subscriptions.set(key, [...(subscriptions.get(key) ?? []), ...t]);
  const messages = (n: ts.Node, file: string) => {
    if (ts.isMethodDeclaration(n) && ts.isClassDeclaration(n.parent) && n.parent.name) {
      for (const nd of DECORATORS) {
        const d = decorator(n, nd);
        const k = d && ts.isCallExpression(d) ? keyMessage(d.arguments[0]) : null;
        const m = nameMember(n);
        if (k && m) {
          subscribe(k.key, [{ file, symbol: `${n.parent.name.text}.${m}` }]);
          seenMessages.push({ key: k.key, name: nameMessage(k), file, line: line(n), direction: "consumes", strong: true });
        }
      }
    }
    if (!ts.isCallExpression(n) || !ts.isPropertyAccessExpression(n.expression) || !n.arguments.length) return;
    const method = n.expression.name.text;
    if (PUBLIC.has(method)) {
      const k = keyMessage(n.arguments[0]);
      const fromCommit = k ? symbolContainer(n) : null;
      if (k && fromCommit) {
        publications.push({ ...k, file, from: fromCommit, line: line(n) });
        seenMessages.push({ key: k.key, name: nameMessage(k), file, line: line(n), direction: "publishes", strong: PUBLIC_STRONG.has(method) });
      }
    }
    if (SUBSCRIBE.has(method) && n.arguments.length >= 2) {
      const k = keyMessage(n.arguments[0]);
      if (k) {
        subscribe(k.key, handlerTargets(n.arguments[1]!, file));
        seenMessages.push({ key: k.key, name: nameMessage(k), file, line: line(n), direction: "consumes", strong: false });
      }
    }
  };

  // ---------- Non-HTTP entries: scheduled tasks and gRPC (decision 197) ---------- Each one is a `CRON` or `GRPC`
  // endpoint whose evidence is the method that runs it (resolved at the end, when
  // the symbols of all files exist). Without a single clear method, it stays on the line that declares it.
  const protos = readProtos(repo);
  interface PendingEntry {
    method: "CRON" | "GRPC" | "QUEUE" | "EVENT" | "COMMAND";
    file: string;
    line: number;
    targets: Array<{ file: string; symbol: string }>;
    /** Name of the entry (CRON); without it, that of the method that runs it. */
    name?: string;
    path?: string;
    schedule?: string;
    request?: string | null;
    response?: string | null;
    proto?: { file: string; line: number };
  }
  const entriesPending: PendingEntry[] = [];
  /**
   * A task scheduled by a message key (`scheduler.schedule(JOB, …, { everyMs })`, `agenda.every("5 minutes", "x")`,
   * `queue.add("x", d, { repeat })`): it is run by whoever subscribes to that key.
   */
  const scheduled: Array<{ keys: Array<{ key: string; text: string }>; schedule: string; file: string; line: number }> = [];
  /** Jobs defined by name (`agenda.define("x", fn)`): they are not events, only their schedule runs them. */
  const defined = new Map<string, Array<{ file: string; symbol: string }>>();
  const textOf = (e: ts.Expression): string => {
    const x = withoutWrapper(e);
    if (ts.isStringLiteralLike(x) || ts.isNumericLiteral(x)) return x.text;
    // `{ everyMs }` destructured from the configuration: the key's name says where it comes from.
    if (ts.isIdentifier(x)) {
      const d = ts.isShorthandPropertyAssignment(x.parent) ? real(checker.getShorthandAssignmentValueSymbol(x.parent))?.declarations?.[0] : declOf(x);
      if (d && ts.isBindingElement(d) && d.propertyName) return d.propertyName.getText();
    }
    return x.getText().replace(/\s+/g, " ").slice(0, 60);
  };
  const literal = (e: ts.Expression | undefined) => (e && (ts.isStringLiteralLike(withoutWrapper(e)) || ts.isNumericLiteral(withoutWrapper(e))) ? (withoutWrapper(e) as ts.LiteralExpression).text : null);
  const KEYS_SCHEDULE: Record<string, (v: string, lit: boolean) => string> = {
    cron: (v) => v,
    pattern: (v) => v,
    cronTime: (v) => v,
    every: (v, lit) => (lit && !/^\d+$/.test(v) ? `every ${v}` : `${everyMs(v)}${lit ? "" : " (runtime value)"}`),
    everyMs: (v, lit) => `${everyMs(v)}${lit ? "" : " (runtime value)"}`,
    interval: (v, lit) => `${everyMs(v)}${lit ? "" : " (runtime value)"}`,
  };
  /** Schedule of an options object: `{ cron }`, `{ every }`, `{ repeat: { pattern } }`, `{ everyMs }`. */
  const objectSchedule = (o: ts.ObjectLiteralExpression, depth = 0): string | null => {
    for (const [k, f] of Object.entries(KEYS_SCHEDULE)) {
      const v = property(o, k);
      if (v) return f(textOf(v), literal(v) !== null);
    }
    const r = property(o, "repeat");
    return r && depth < 2 && ts.isObjectLiteralExpression(withoutWrapper(r)) ? objectSchedule(withoutWrapper(r) as ts.ObjectLiteralExpression, depth + 1) : null;
  };
  /** The method a handler runs: the declared one, or the only one an inline function calls. */
  const handlerTargetsOf = (e: ts.Expression | undefined, file: string) => {
    if (!e) return [];
    const ds = handlerTargets(withoutWrapper(e), file);
    return [...new Map(ds.map((d) => [`${d.file}#${d.symbol}`, d])).values()];
  };
  /**
   * gRPC services each variable or property uses, per file: `this.orders = client.getService("Orders")`, `new
   * proto.Greeter(addr, cred)`.
   */
  const grpcClients = (sf: ts.SourceFile): Map<string, ProtoService[] | string> => {
    const out = new Map<string, ProtoService[] | string>();
    const nameTarget = (n: ts.Node): string | null => {
      const p = n.parent;
      if (ts.isVariableDeclaration(p) && p.initializer === n && ts.isIdentifier(p.name)) return p.name.text;
      if (ts.isPropertyDeclaration(p) && p.initializer === n) return nameMember(p);
      if (ts.isBinaryExpression(p) && p.right === n && p.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        const l = p.left;
        return ts.isPropertyAccessExpression(l) ? l.name.text : ts.isIdentifier(l) ? l.text : null;
      }
      return null;
    };
    const ver = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "getService") {
        const svc = literal(n.arguments[0]);
        const dest = svc ? nameTarget(n) : null;
        if (svc && dest) {
          const s = protoService(protos, svc);
          out.set(dest, s.length ? s : svc);
        }
      }
      if (ts.isNewExpression(n) && (n.arguments?.length ?? 0) >= 1 && (ts.isIdentifier(n.expression) || ts.isPropertyAccessExpression(n.expression))) {
        const s = protoService(protos, n.expression.getText());
        const dest = s.length ? nameTarget(n) : null;
        if (dest) out.set(dest, s);
      }
      ts.forEachChild(n, ver);
    };
    if (protos.services.length || /getService\s*[<(]/.test(sf.text)) ver(sf);
    return out;
  };
  /** Path of a non-HTTP entry: `/queue/job`, `/event`, `/command`, with each part without spaces. */
  const entryPath = (...parts: Array<string | null | undefined>) => "/" + parts.filter((x): x is string => !!x).map((x) => x.replace(/[^A-Za-z0-9._~@:-]+/g, "-").replace(/^-+|-+$/g, "")).filter(Boolean).join("/");
  /**
   * What an entry runs: if it is a function written in place (`new Worker("q", async (job) => …)`), a synthetic symbol
   * with what its body calls, so the walk has somewhere to start; otherwise, its targets. ¶
   */
  const entryHandler = (e: ts.Expression | undefined, file: string, name: string): Array<{ file: string; symbol: string }> => {
    if (!e) return [];
    const fn = literalFunction(withoutWrapper(e));
    const arc = byPath.get(file);
    if (!fn || !arc) return handlerTargetsOf(e, file);
    let sim = name;
    if (arc.symbols.some((x) => x.name === sim)) sim = `${name} (L${line(fn)})`;
    arc.symbols.push({ line: line(fn), name: sim, type: "function", end: endOf(fn) });
    const tmp = new Map<string, Invocation>();
    const sr: UnresolvedCall[] = [];
    invocationsOf(fn, sim, file, tmp, sr);
    if (tmp.size) arc.invokes = [...(arc.invokes ?? []), ...tmp.values()];
    if (sr.length) arc.unresolved = [...(arc.unresolved ?? []), ...sr];
    return [{ file, symbol: sim }];
  };
  /** Methods of a TypeORM entity subscriber (`@EventSubscriber()`). */
  const EVENTS_ENTITY = /^(after|before)(Insert|Update|Remove|SoftRemove|Recover|Load|TransactionStart|TransactionCommit|TransactionRollback)$/;
  /**
   * Entries triggered by a queue, a broker, a socket or the console (dec. 277): queue consumers (Bull and BullMQ,
   * `@Processor`/`@Process`, `new Worker`, `queue.process`), SQS, RabbitMQ and Kafka; events and messages
   * (`@EventPattern`, `@MessagePattern`, `@OnEvent`, `@SubscribeMessage`, TypeORM subscribers); console commands
   * (nest-commander, nestjs-console, commander, yargs). They are `QUEUE`, `EVENT` and `COMMAND` endpoints: the start of
   * a walk just like an HTTP one, even if nobody in the repo publishes the message. ¶
   */
  /** The name of a queue, event or command: the value of a repo constant if it has one, or the written text. */
  const entityName = (e: ts.Expression): string => {
    const t = textPath(e);
    return t && !t.includes("{") ? t : textOf(e);
  };
  const frameworkEntries = (n: ts.Node, file: string) => {
    if (ts.isMethodDeclaration(n) && ts.isClassDeclaration(n.parent) && n.parent.name) {
      const c = n.parent, cls = c.name!.text, m = nameMember(n);
      if (!m) return;
      const own = [{ file, symbol: `${cls}.${m}` }];
      const lin = line(n);
      const arg0 = (d: ts.CallExpression | ts.Identifier | null) => (d && ts.isCallExpression(d) ? d.arguments[0] : undefined);
      const nameOf = (e: ts.Expression | undefined, ...keys: string[]): string | null => {
        if (!e) return null;
        const x = withoutWrapper(e);
        if (ts.isObjectLiteralExpression(x)) {
          for (const k of keys) {
            const v = property(x, k);
            if (v) return entityName(v);
          }
          return null;
        }
        return entityName(x);
      };
      const proc = decorator(c, "Processor");
      const queue = nameOf(arg0(proc), "name", "queue");
      const process = decorator(n, "Process");
      if (proc && process) entriesPending.push({ method: "QUEUE", file, line: lin, targets: own, path: entryPath(queue, nameOf(arg0(process), "name")) });
      // BullMQ: `@Processor("q") class X extends WorkerHost { process(job) }`.
      else if (proc && m === "process" && !c.members.some((x) => decorator(x, "Process"))) entriesPending.push({ method: "QUEUE", file, line: lin, targets: own, path: entryPath(queue) });
      for (const [dec, method, keys] of [["SqsMessageHandler", "QUEUE", ["name"]], ["RabbitSubscribe", "QUEUE", ["queue", "routingKey"]], ["EventPattern", "EVENT", ["cmd", "pattern"]], ["MessagePattern", "EVENT", ["cmd", "pattern"]], ["OnEvent", "EVENT", []]] as const) {
        const d = decorator(n, dec);
        if (d) entriesPending.push({ method, file, line: lin, targets: own, path: entryPath(nameOf(arg0(d), ...keys) ?? m) });
      }
      const ws = decorator(n, "SubscribeMessage");
      if (ws) entriesPending.push({ method: "EVENT", file, line: lin, targets: own, path: entryPath("ws", nameOf(arg0(ws)) ?? m) });
      // TypeORM entity subscriber: `listenTo() { return User }` says which one.
      if (decorator(c, "EventSubscriber") && EVENTS_ENTITY.test(m)) {
        const lt = c.members.find((x) => nameMember(x) === "listenTo");
        const ret = lt && ts.isMethodDeclaration(lt) ? returns(lt)[0] : undefined;
        entriesPending.push({ method: "EVENT", file, line: lin, targets: own, path: entryPath(ret ? ret.getText() : cls, m) });
      }
      // nestjs-console: `@Command({ command: "x" })` on the method.
      const cmdMethod = decorator(n, "Command");
      if (cmdMethod) entriesPending.push({ method: "COMMAND", file, line: lin, targets: own, path: entryPath(nameOf(arg0(cmdMethod), "command", "name") ?? m) });
      // nest-commander: `@Command({ name: "x" }) class X extends CommandRunner { run() }`.
      const cmdClass = decorator(c, "Command") ?? decorator(c, "SubCommand");
      if (cmdClass && m === "run") entriesPending.push({ method: "COMMAND", file, line: lin, targets: own, path: entryPath((nameOf(arg0(cmdClass), "name", "command") ?? cls).split(/\s+/)[0]) });
      return;
    }
    // BullMQ: `new Worker("q", procesar)`.
    if (ts.isNewExpression(n) && n.arguments && n.arguments.length >= 2 && ts.isIdentifier(n.expression) && n.expression.text === "Worker" && moduleOf(n.expression) === "bullmq") {
      const q = entityName(n.arguments[0]!);
      entriesPending.push({ method: "QUEUE", file, line: line(n), targets: entryHandler(n.arguments[1], file, `QUEUE ${q}`), path: entryPath(q) });
      return;
    }
    if (!ts.isCallExpression(n) || !ts.isPropertyAccessExpression(n.expression)) return;
    const method = n.expression.name.text;
    const as = n.arguments;
    const recv = n.expression.expression;
    // Bull: `queue.process("job", fn)` or `queue.process(fn)` on `new Queue("q")`/`new Bull("q")`.
    if (method === "process" && as.length >= 1) {
      const d = ts.isIdentifier(recv) || ts.isPropertyAccessExpression(recv) ? declOf(recv) : undefined;
      const ini = d && ts.isVariableDeclaration(d) && d.initializer ? withoutWrapper(d.initializer) : undefined;
      const ctor = ini && (ts.isNewExpression(ini) || ts.isCallExpression(ini)) && ts.isIdentifier(ini.expression) ? ini.expression : null;
      if (ctor && /^bull$/.test(moduleOf(ctor) ?? "") && ini && (ini as ts.NewExpression).arguments?.[0]) {
        const q = entityName((ini as ts.NewExpression).arguments![0]!);
        const work = as.length >= 2 && literal(as[0]) ? literal(as[0]) : null;
        entriesPending.push({ method: "QUEUE", file, line: line(n), targets: entryHandler(as[as.length - 1], file, `QUEUE ${q}${work ? `/${work}` : ""}`), path: entryPath(q, work) });
        return;
      }
    }
    // sqs-consumer: `Consumer.create({ queueUrl, handleMessage })`.
    if (method === "create" && ts.isIdentifier(recv) && recv.text === "Consumer" && moduleOf(recv) === "sqs-consumer" && as[0] && ts.isObjectLiteralExpression(as[0])) {
      const url = property(as[0], "queueUrl");
      const q = url ? (literal(url)?.split("/").pop() ?? entityName(url)) : "sqs";
      entriesPending.push({ method: "QUEUE", file, line: line(n), targets: entryHandler(property(as[0], "handleMessage") ?? property(as[0], "handleMessageBatch"), file, `QUEUE ${q}`), path: entryPath(q) });
      return;
    }
    // KafkaJS: `consumer.run({ eachMessage })` of the consumer that did `consumer.subscribe({ topic | topics })`.
    if (method === "run" && as[0] && ts.isObjectLiteralExpression(as[0]) && (property(as[0], "eachMessage") || property(as[0], "eachBatch"))) {
      const d = ts.isIdentifier(recv) || ts.isPropertyAccessExpression(recv) ? declOf(recv) : undefined;
      const topics: string[] = [];
      const ver = (x: ts.Node): void => {
        if (ts.isCallExpression(x) && ts.isPropertyAccessExpression(x.expression) && x.expression.name.text === "subscribe" && declOf(x.expression.expression) === d && x.arguments[0] && ts.isObjectLiteralExpression(x.arguments[0])) {
          const t = property(x.arguments[0], "topic") ?? property(x.arguments[0], "topics");
          if (t && ts.isArrayLiteralExpression(t)) topics.push(...t.elements.map((y) => entityName(y)));
          else if (t) topics.push(entityName(t));
        }
        ts.forEachChild(x, ver);
      };
      if (d) ver(n.getSourceFile());
      const h = entryHandler(property(as[0], "eachMessage") ?? property(as[0], "eachBatch"), file, `QUEUE ${topics.join(",") || "kafka"}`);
      for (const t of topics.length ? topics : ["kafka"]) entriesPending.push({ method: "QUEUE", file, line: line(n), targets: h, path: entryPath(t) });
      return;
    }
    // commander: `program.command("enviar <id>").action(fn)`; yargs: `.command("enviar", "desc", builder, handler)`.
    if (method === "action" && as[0]) {
      const cmd = previous(n).find((x) => x.name === "command");
      const name = cmd && literal(cmd.args[0]);
      if (name) {
        const c = name.split(/\s+/)[0]!;
        entriesPending.push({ method: "COMMAND", file, line: line(n), targets: entryHandler(as[0], file, `COMMAND ${c}`), path: entryPath(c) });
        return;
      }
    }
    if (method === "command" && as.length >= 4 && literal(as[0]) && literalFunction(withoutWrapper(as[as.length - 1]!)) && yargsSources.has(file)) {
      const c = literal(as[0])!.split(/\s+/)[0]!;
      entriesPending.push({ method: "COMMAND", file, line: line(n), targets: entryHandler(as[as.length - 1], file, `COMMAND ${c}`), path: entryPath(c) });
    }
  };
  const yargsSources = new Set(sources.filter((sf) => /["']yargs(?:\/[\w/]+)?["']/.test(sf.text)).map((sf) => rel(sf)));
  const entries = (n: ts.Node, file: string, pkg: string, clients: Map<string, ProtoService[] | string>) => {
    frameworkEntries(n, file);
    // NestJS: @Cron, @Interval, @Timeout and @GrpcMethod on a class method.
    if (ts.isMethodDeclaration(n) && ts.isClassDeclaration(n.parent) && n.parent.name) {
      const cls = n.parent.name.text, m = nameMember(n);
      if (!m) return;
      const own = [{ file, symbol: `${cls}.${m}` }];
      const cron = decorator(n, "Cron");
      if (cron && ts.isCallExpression(cron) && cron.arguments[0]) {
        const op = cron.arguments[1] && ts.isObjectLiteralExpression(cron.arguments[1]) ? literal(property(cron.arguments[1], "name")) : null;
        entriesPending.push({ method: "CRON", file, line: line(n), targets: own, schedule: textOf(cron.arguments[0]), ...(op ? { name: op } : {}) });
      }
      for (const [d, one] of [["Interval", false], ["Timeout", true]] as const) {
        const x = decorator(n, d);
        if (!x || !ts.isCallExpression(x) || !x.arguments.length) continue;
        const [a, b] = x.arguments;
        const name = b ? literal(a) : null;
        const ms = textOf((b ?? a)!);
        entriesPending.push({ method: "CRON", file, line: line(n), targets: own, schedule: one ? `once, ${ms} ms after start` : everyMs(ms), ...(name ? { name } : {}) });
      }
      for (const d of ["GrpcMethod", "GrpcStreamMethod", "GrpcStreamCall"]) {
        const x = decorator(n, d);
        if (!x) continue;
        const call = ts.isCallExpression(x) ? x : null;
        const svc = (call && literal(call.arguments[0])) ?? cls;
        const rpc = (call && literal(call.arguments[1])) ?? m.charAt(0).toUpperCase() + m.slice(1);
        grpcServer(svc, rpc, own, file, line(n));
      }
      return;
    }
    if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "CronJob" && n.arguments?.length) {
      // `cron`: new CronJob("0 * * * *", onTick).
      const h = literal(n.arguments[0]);
      if (h && isCron(h)) entriesPending.push({ method: "CRON", file, line: line(n), targets: handlerTargetsOf(n.arguments[1], file), schedule: h });
      return;
    }
    if (!ts.isCallExpression(n) || !ts.isPropertyAccessExpression(n.expression)) return;
    const method = n.expression.name.text;
    const as = n.arguments;
    // `cron.schedule("0 * * * *", fn)` (node-cron), `schedule.scheduleJob(["name",] "0 * * * *", fn)` (node-schedule),
    // `CronJob.from({ cronTime, onTick })` (cron).
    const withCron = as.findIndex((a) => isCron(literal(a) ?? ""));
    if ((method === "schedule" || method === "scheduleJob") && withCron >= 0 && as.length > withCron + 1) {
      const name = withCron > 0 ? literal(as[0]) : null;
      entriesPending.push({ method: "CRON", file, line: line(n), targets: handlerTargetsOf(as[as.length - 1], file), schedule: literal(as[withCron])!, ...(name ? { name } : {}) });
      return;
    }
    if (method === "from" && ts.isIdentifier(n.expression.expression) && n.expression.expression.text === "CronJob" && as[0] && ts.isObjectLiteralExpression(as[0])) {
      const h = property(as[0], "cronTime");
      if (h) entriesPending.push({ method: "CRON", file, line: line(n), targets: handlerTargetsOf(property(as[0], "onTick"), file), schedule: textOf(h) });
      return;
    }
    if (method === "define" && as.length >= 2 && literal(as[0])) defined.set(`s:${literal(as[0])}`, handlerTargetsOf(as[as.length - 1], file));
    // A repeatable job, by the key of the message that runs it.
    if (["schedule", "every", "add", "upsertJobScheduler", "repeatEvery"].includes(method) && as.length >= 2) {
      let schedule = as.map((a) => withoutWrapper(a)).filter(ts.isObjectLiteralExpression).map((o) => objectSchedule(o)).find(Boolean) ?? null;
      // agenda: every("5 minutes", "name").
      if (!schedule && method === "every" && literal(as[0])) schedule = KEYS_SCHEDULE["every"]!(literal(as[0])!, true);
      if (schedule) {
        const keys = as.filter((a) => !ts.isObjectLiteralExpression(withoutWrapper(a)) && a !== (method === "every" ? as[0] : undefined)).flatMap((a) => keyMessage(a) ?? []);
        if (keys.length) scheduled.push({ keys, schedule, file, line: line(n) });
      }
    }
    // gRPC with @grpc/grpc-js: server.addService(proto.pkg.Service.service, { method: impl }).
    if (method === "addService" && as.length >= 2) {
      const svc = as[0]!.getText().replace(/\.service$/, "");
      for (const [key, d] of implementation(as[1]!, file)) grpcServer(svc, key, d.targets, file, d.line);
      return;
    }
    // gRPC client: a variable or property with a known service, and one of its rpcs.
    const recv = n.expression.expression;
    const recvName = ts.isPropertyAccessExpression(recv) ? recv.name.text : ts.isIdentifier(recv) ? recv.text : null;
    const svcs = recvName ? clients.get(recvName) : undefined;
    if (svcs) {
      const hits = typeof svcs === "string" ? [] : svcs.flatMap((s) => (rpcOf(s, method) ? [{ s, r: rpcOf(s, method)! }] : []));
      // Without a `.proto` in the repo, the path carries the name the code gives the service (without package).
      const path = hits.length === 1 ? grpcPath(hits[0]!.s, hits[0]!.r.name) : typeof svcs === "string" ? `/${svcs}/${method.charAt(0).toUpperCase()}${method.slice(1)}` : null;
      if (path) out.calls.push({ package: pkg, file, line: line(n), method: "GRPC", url: { base: "relative", host: null, path, text: path }, data: hits.length === 1 ? hits[0]!.r.request.replace(/^stream /, "") : null });
    }
  };
  /** An rpc implemented by `targets`: with its `.proto` if the repo has it, or by name only. */
  const grpcServer = (svc: string, rpc: string, targets: Array<{ file: string; symbol: string }>, file: string, lin: number) => {
    const hits = protoService(protos, svc).flatMap((s) => (rpcOf(s, rpc) ? [{ s, r: rpcOf(s, rpc)! }] : []));
    if (hits.length === 1) {
      const { s, r } = hits[0]!;
      entriesPending.push({ method: "GRPC", file, line: lin, targets, path: grpcPath(s, r.name), request: r.request, response: r.response, proto: { file: s.file, line: r.line } });
    } else entriesPending.push({ method: "GRPC", file, line: lin, targets, path: `/${svc.split(".").pop()!.replace(/Service$/, "")}/${rpc.charAt(0).toUpperCase()}${rpc.slice(1)}`, request: null, response: null });
  };
  /** The functions of a grpc-js implementation object: a literal, a variable holding one, or `new Class()`. */
  const implementation = (e: ts.Expression, file: string, depth = 0): Array<[string, { targets: Array<{ file: string; symbol: string }>; line: number }]> => {
    const x = withoutWrapper(e);
    if (ts.isObjectLiteralExpression(x)) {
      return x.properties.flatMap((p): Array<[string, { targets: Array<{ file: string; symbol: string }>; line: number }]> => {
        const k = p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : null;
        if (!k) return [];
        const decl = ts.isShorthandPropertyAssignment(p) ? real(checker.getShorthandAssignmentValueSymbol(p))?.declarations?.[0] : p;
        const d = decl ? targets(decl as ts.Declaration) : [];
        if (d.length) return [[k, { targets: d, line: line(p) }]];
        const value = ts.isPropertyAssignment(p) ? p.initializer : ts.isShorthandPropertyAssignment(p) ? p.name : null;
        return [[k, { targets: value ? handlerTargetsOf(value, file) : [], line: line(p) }]];
      });
    }
    if (depth > 2) return [];
    if (ts.isNewExpression(x)) {
      const c = declOf(x.expression);
      if (c && ts.isClassDeclaration(c) && c.name && ofRepo(c.getSourceFile())) {
        return c.members.filter((m) => isFunctionMember(m) && nameMember(m)).map((m) => [nameMember(m)!, { targets: [{ file: rel(c.getSourceFile()), symbol: `${c.name!.text}.${nameMember(m)}` }], line: line(m) }]);
      }
    }
    if (ts.isIdentifier(x)) {
      const d = declOf(x);
      if (d && ts.isVariableDeclaration(d) && d.initializer) return implementation(d.initializer, file, depth + 1);
    }
    return [];
  };

  // ---------- Data accesses: ORMs, query builders and hand-written SQL (dec. 276) ---------- Each gives a table, a
  // verb and, when the code names them, columns. Only with the module imported in some file.
  const importsModule = (re: RegExp) => sources.some((sf) => re.test(sf.text));
  const usesTypeorm = importsModule(/["'](?:typeorm|@nestjs\/typeorm)["']/);
  const usesSequelize = importsModule(/["']sequelize(?:-typescript)?["']/);
  const usesMongoose = importsModule(/["'](?:mongoose|@nestjs\/mongoose)["']/);
  const usesMongo = importsModule(/["']mongodb["']/);
  const usesDrizzle = importsModule(/["']drizzle-orm(?:\/[\w-]+)?["']/);
  const usesKnex = importsModule(/["'](?:knex|nestjs-knex)["']/);
  /** Keys of a literal object that name columns (without operators `$and`, `AND`, `OR`, `NOT`, `_count`). */
  const objectColumns = (e: ts.Expression | undefined, deep = false): string[] => {
    const x = e && withoutWrapper(e);
    if (!x) return [];
    if (ts.isArrayLiteralExpression(x)) return x.elements.flatMap((y) => (ts.isStringLiteralLike(y) ? [y.text.split(".").pop()!.split(/\s+as\s+/i)[0]!.trim()] : objectColumns(y, deep)));
    if (!ts.isObjectLiteralExpression(x)) return [];
    const out: string[] = [];
    for (const p of x.properties) {
      const k = p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : null;
      if (!k) continue;
      if (/^(\$|_)|^(AND|OR|NOT)$/.test(k)) {
        if (deep && ts.isPropertyAssignment(p)) out.push(...objectColumns(p.initializer, deep));
        continue;
      }
      out.push(k);
    }
    return out;
  };
  // Sequelize (dec. 314): `order` and `attributes` are not column objects. In `order`, `[col, 'ASC']` is a column and
  // its direction; `[{ model, as }, col, 'ASC']` or `[Association, col]` order by a column of ANOTHER table, and an
  // expression (`fn`, `literal`) names no columns: what cannot be attributed with certainty to this model is not
  // asserted.
  const DIRECTION = /^(ASC|DESC)\b|NULLS/i;
  const simpleColumn = (y: ts.Expression | undefined): string | null => {
    const z = y && withoutWrapper(y);
    return z && ts.isStringLiteralLike(z) && /^[A-Za-z_]\w*$/.test(z.text) && !DIRECTION.test(z.text) ? z.text : null;
  };
  const sequelizeOrder = (e: ts.Expression | undefined): string[] => {
    const x = e && withoutWrapper(e);
    if (!x) return [];
    if (ts.isStringLiteralLike(x)) return simpleColumn(x) ? [x.text] : [];
    if (!ts.isArrayLiteralExpression(x)) return [];
    // `order: ['col', 'DESC']` (a single unwrapped criterion) or `order: [['a', 'ASC'], 'b']`.
    const criterion = (els: readonly ts.Expression[]): string[] => {
      const [c, d, ...rest] = els;
      if (rest.length || !c) return [];
      if (d && !DIRECTION.test((ts.isStringLiteralLike(withoutWrapper(d)) ? (withoutWrapper(d) as ts.StringLiteralLike).text : "-"))) return [];
      const col = simpleColumn(c);
      return col ? [col] : [];
    };
    if (x.elements.length === 2 && ts.isStringLiteralLike(withoutWrapper(x.elements[1]!)) && DIRECTION.test((withoutWrapper(x.elements[1]!) as ts.StringLiteralLike).text)) return criterion(x.elements);
    return x.elements.flatMap((y) => {
      const z = withoutWrapper(y);
      if (ts.isArrayLiteralExpression(z)) return criterion(z.elements);
      const col = simpleColumn(z);
      return col ? [col] : [];
    });
  };
  const sequelizeAttributes = (e: ts.Expression | undefined): string[] => {
    const x = e && withoutWrapper(e);
    if (!x) return [];
    // `{ include: [...] }` adds to all columns (which are not known) and `{ exclude }` says which are NOT read.
    if (ts.isObjectLiteralExpression(x)) return sequelizeAttributes(property(x, "include"));
    if (!ts.isArrayLiteralExpression(x)) return [];
    return x.elements.flatMap((y) => {
      const z = withoutWrapper(y);
      // `['col', 'alias']`: the column; `[fn(...), 'alias']`: a computation, the alias is not a column.
      if (ts.isArrayLiteralExpression(z)) { const col = z.elements[0] ? simpleColumn(z.elements[0]) : null; return col ? [col] : []; }
      const col = simpleColumn(z);
      return col ? [col] : [];
    });
  };
  // TypeORM: in `where`, `select` and `order` a key whose value is another object is a relation (`{ user: { id: 1 }
  // }`): that column belongs to another table, not this one (dec. 314). An array in `where` is an OR of objects.
  const ownColumns = (e: ts.Expression | undefined): string[] => {
    const x = e && withoutWrapper(e);
    if (!x) return [];
    if (ts.isArrayLiteralExpression(x)) return x.elements.flatMap((y) => (ts.isStringLiteralLike(withoutWrapper(y)) ? objectColumns(ts.factory.createArrayLiteralExpression([y])) : ownColumns(y)));
    if (!ts.isObjectLiteralExpression(x)) return [];
    return x.properties.flatMap((p) => {
      const k = p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : null;
      if (!k) return [];
      if (ts.isPropertyAssignment(p) && ts.isObjectLiteralExpression(withoutWrapper(p.initializer))) return [];
      return objectColumns(ts.factory.createObjectLiteralExpression([p]), true);
    });
  };
  const unique = (xs: string[]) => [...new Set(xs.filter((c) => /^[A-Za-z_][\w]*$/.test(c)))].sort(cmp);
  /** The links that follow a call in a chain (`q.where(…).set(…)`): name and arguments. */
  const links = (call: ts.CallExpression): Array<{ name: string; args: readonly ts.Expression[]; call: ts.CallExpression }> => {
    const out: Array<{ name: string; args: readonly ts.Expression[]; call: ts.CallExpression }> = [];
    let n: ts.Node = call;
    while (ts.isPropertyAccessExpression(n.parent) && n.parent.expression === n && ts.isCallExpression(n.parent.parent) && n.parent.parent.expression === n.parent) {
      out.push({ name: n.parent.name.text, args: n.parent.parent.arguments, call: n.parent.parent });
      n = n.parent.parent;
    }
    return out;
  };
  /** The links before it in the chain (`db.select(…).from(t)` → `select`), from the closest to the first. */
  const previous = (call: ts.CallExpression): Array<{ name: string; args: readonly ts.Expression[] }> => {
    const out: Array<{ name: string; args: readonly ts.Expression[] }> = [];
    let e = call.expression;
    while (ts.isPropertyAccessExpression(e) && ts.isCallExpression(e.expression) && ts.isPropertyAccessExpression(e.expression.expression)) {
      out.push({ name: e.expression.expression.name.text, args: e.expression.arguments });
      e = e.expression.expression;
    }
    return out;
  };
  /** The class of an entity or model (`User`) if the expression names it. */
  const classOf = (e: ts.Expression | undefined): ts.ClassDeclaration | null => {
    if (!e) return null;
    let x = withoutWrapper(e);
    // `User.name` (Mongoose with Nest: `@InjectModel(User.name)`).
    if (ts.isPropertyAccessExpression(x) && x.name.text === "name") x = x.expression;
    const d = ts.isIdentifier(x) || ts.isPropertyAccessExpression(x) ? declOf(x) : undefined;
    return d && ts.isClassDeclaration(d) && d.name && ofRepo(d.getSourceFile()) ? d : null;
  };
  const isEntity = (c: ts.ClassDeclaration | null): c is ts.ClassDeclaration => !!c && !!(decorator(c, "Entity") || decorator(c, "ViewEntity"));
  /**
   * First type argument of an annotation (`Repository<User>`, `Model<UserDocument>`) if the type is from that module.
   */
  const typeArg = (t: ts.TypeNode | undefined, names: RegExp, modules: RegExp): ts.TypeNode | null => {
    if (!t || !ts.isTypeReferenceNode(t) || !t.typeArguments?.length) return null;
    const n = t.typeName;
    const leftNode = ts.isQualifiedName(n) ? n.left : n;
    const name = ts.isQualifiedName(n) ? n.right.text : n.text;
    return names.test(name) && ts.isIdentifier(leftNode) && modules.test(moduleOf(leftNode) ?? "") ? t.typeArguments[0]! : null;
  };
  const typeClass = (t: ts.TypeNode | null): ts.ClassDeclaration | null => {
    if (!t || !ts.isTypeReferenceNode(t)) return null;
    const d = real(checker.getSymbolAtLocation(t.typeName))?.declarations?.[0];
    return d && ts.isClassDeclaration(d) && d.name ? d : null;
  };
  /** The declaration of a receiver (`this.repo`, `repo`, `userModel`). */
  const declReceiver = (e: ts.Expression): ts.Declaration | undefined => {
    const x = withoutWrapper(e);
    return ts.isIdentifier(x) || ts.isPropertyAccessExpression(x) ? declOf(x) : undefined;
  };
  const OPS_TYPEORM_READS = new Set(["find", "findOne", "findBy", "findOneBy", "findOneOrFail", "findOneByOrFail", "findAndCount", "findAndCountBy", "count", "countBy", "exist", "exists", "existsBy", "sum", "average", "minimum", "maximum", "createQueryBuilder", "preload"]);
  const OPS_TYPEORM_WRITES = new Set(["save", "insert", "update", "upsert", "delete", "remove", "softDelete", "softRemove", "restore", "recover", "increment", "decrement", "clear"]);
  /**
   * TypeORM: the entity of a receiver `Repository<User>`, `@InjectRepository(User)`, `getRepository(User)` or a class
   * that extends `Repository<User>`.
   */
  const typeormEntity = (recv: ts.Expression): ts.ClassDeclaration | null => {
    const x = withoutWrapper(recv);
    if (ts.isCallExpression(x) && ts.isPropertyAccessExpression(x.expression) ? x.expression.name.text === "getRepository" : ts.isCallExpression(x) && ts.isIdentifier(x.expression) && x.expression.text === "getRepository") {
      const c = classOf((x as ts.CallExpression).arguments[0]);
      return isEntity(c) ? c : null;
    }
    if (x.kind === ts.SyntaxKind.ThisKeyword) {
      let c: ts.Node | undefined = x.parent;
      while (c && !ts.isClassDeclaration(c)) c = c.parent;
      const ext = c && ts.isClassDeclaration(c) ? c.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0] : undefined;
      const arg = ext?.typeArguments?.[0];
      const base = ext && ts.isIdentifier(ext.expression) ? ext.expression : null;
      return arg && base && /Repository$/.test(base.text) && /typeorm/.test(moduleOf(base) ?? "") ? typeClass(arg) : null;
    }
    const d = declReceiver(x);
    if (!d) return null;
    if (ts.isParameter(d) || ts.isPropertyDeclaration(d)) {
      const inj = decorator(d, "InjectRepository");
      if (inj && ts.isCallExpression(inj)) {
        const c = classOf(inj.arguments[0]);
        if (c) return c;
      }
    }
    if (ts.isParameter(d) || ts.isPropertyDeclaration(d) || ts.isVariableDeclaration(d)) {
      const c = typeClass(typeArg(d.type, /^(Repository|TreeRepository|MongoRepository)$/, /typeorm/));
      if (c) return c;
      if (d.initializer) return typeormEntity(d.initializer);
    }
    return null;
  };
  const OPS_SEQ_READS = new Set(["findAll", "findOne", "findByPk", "findAndCountAll", "count", "max", "min", "sum", "aggregate"]);
  const OPS_SEQ_WRITES = new Set(["create", "bulkCreate", "update", "destroy", "upsert", "increment", "decrement", "truncate", "restore", "findOrCreate", "findCreateFind"]);
  /** Sequelize: the model of a receiver (class that extends `Model`, or `sequelize.define("x", …)`) and its table. */
  const sequelizeModel = (recv: ts.Expression): { name: string; table: string | null } | null => {
    const x = withoutWrapper(recv);
    const d = declReceiver(x);
    if (d && ts.isClassDeclaration(d) && d.name) {
      const ext = d.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0];
      const base = ext && ts.isIdentifier(ext.expression) ? ext.expression : null;
      if (!base || base.text !== "Model" || !/^sequelize(-typescript)?$/.test(moduleOf(base) ?? "")) return null;
      const t = decorator(d, "Table");
      const o = t && ts.isCallExpression(t) && t.arguments[0] && ts.isObjectLiteralExpression(t.arguments[0]) ? t.arguments[0] : null;
      return { name: d.name.text, table: o ? (literal(property(o, "tableName")) ?? null) : initTable.get(d) ?? null };
    }
    if (d && ts.isVariableDeclaration(d) && d.initializer) {
      const i = withoutWrapper(d.initializer);
      if (ts.isCallExpression(i) && ts.isPropertyAccessExpression(i.expression) && i.expression.name.text === "define" && i.arguments[0] && literal(i.arguments[0])) {
        const o = i.arguments[2] && ts.isObjectLiteralExpression(i.arguments[2]) ? i.arguments[2] : null;
        return { name: literal(i.arguments[0])!, table: (o ? literal(property(o, "tableName")) : null) ?? null };
      }
    }
    return null;
  };
  const INSTANCE_SEQ = new Set(["save", "update", "destroy", "increment", "decrement", "restore"]);
  const INSTANCE_MONGO = new Set(["save", "updateOne", "replaceOne", "deleteOne", "remove"]);
  /**
   * The model of a row or document already in hand, which writes itself (`const order = await Order.findByPk(id);
   * await order.update({ status })`, `user.save()`): from the query or the constructor its variable comes from, the list a
   * loop goes over, or the declared type of the parameter.
   */
  const instanceModel = (recv: ts.Expression, model: (e: ts.Expression) => { name: string; table: string | null } | null): { name: string; table: string | null } | null => {
    const from = (e: ts.Expression | undefined, seen: Set<ts.Node>): { name: string; table: string | null } | null => {
      if (!e) return null;
      let x = withoutWrapper(e);
      while (ts.isAwaitExpression(x)) x = withoutWrapper(x.expression);
      if (ts.isConditionalExpression(x)) return from(x.whenTrue, seen) ?? from(x.whenFalse, seen);
      if (ts.isBinaryExpression(x) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(x.operatorToken.kind)) return from(x.left, seen) ?? from(x.right, seen);
      if (ts.isNewExpression(x)) return model(x.expression);
      if (ts.isCallExpression(x) && ts.isPropertyAccessExpression(x.expression)) {
        // A query may carry on (`Order.findById(id).populate("user")`): the model is where the chain starts.
        if (/^(find|create|build|bulkCreate|upsert|insertMany)/.test(x.expression.name.text)) { const m = model(x.expression.expression); if (m) return m; }
        return from(x.expression.expression, seen);
      }
      if (!ts.isIdentifier(x)) return null;
      const d = declOf(x);
      if (!d || seen.has(d)) return null;
      seen.add(d);
      // `const [order] = await Order.findOrCreate(…)`: the first one is the row.
      if (ts.isBindingElement(d) && ts.isArrayBindingPattern(d.parent) && d.parent.elements[0] === d && ts.isVariableDeclaration(d.parent.parent)) return from(d.parent.parent.initializer, seen);
      if (!ts.isVariableDeclaration(d) && !ts.isParameter(d)) return null;
      const loop = ts.isVariableDeclaration(d) && ts.isForOfStatement(d.parent.parent) ? d.parent.parent.expression : null;
      if (loop) return from(loop, seen);
      if (d.initializer) return from(d.initializer, seen);
      return d.type && ts.isTypeReferenceNode(d.type) && ts.isIdentifier(d.type.typeName) ? model(d.type.typeName) : null;
    };
    const x = withoutWrapper(recv);
    // Only a variable: `Order.update(…)` and `Order.findOne(…).update(…)` are not a row in hand.
    return ts.isIdentifier(x) ? from(x, new Set()) : null;
  };
  /** `User.init({…}, { tableName: "users" })`: the table of a Sequelize model that does not say it in a decorator. */
  const initTable = new Map<ts.Node, string>();
  if (usesSequelize) {
    for (const sf of sources) {
      const ver = (n: ts.Node): void => {
        if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "init" && n.arguments[1] && ts.isObjectLiteralExpression(n.arguments[1])) {
          const c = declOf(n.expression.expression);
          const t = property(n.arguments[1], "tableName");
          if (c && t && ts.isStringLiteralLike(t)) initTable.set(c, t.text);
        }
        ts.forEachChild(n, ver);
      };
      ver(sf);
    }
  }
  const OPS_MONGO_READS = new Set(["find", "findOne", "findById", "countDocuments", "estimatedDocumentCount", "aggregate", "distinct", "exists", "where"]);
  const OPS_MONGO_WRITES = new Set(["create", "insertMany", "updateOne", "updateMany", "findByIdAndUpdate", "findOneAndUpdate", "replaceOne", "deleteOne", "deleteMany", "findByIdAndDelete", "findOneAndDelete", "findOneAndRemove", "findByIdAndRemove", "findOneAndReplace", "bulkWrite", "insertOne"]);
  /** Mongoose: the model of a receiver (`model("User", schema)`, `@InjectModel(User.name)`, `Model<User>`). */
  const mongooseModel = (recv: ts.Expression): { name: string; table: string | null } | null => {
    const d = declReceiver(withoutWrapper(recv));
    if (!d) return null;
    if (ts.isParameter(d) || ts.isPropertyDeclaration(d)) {
      const inj = decorator(d, "InjectModel");
      const a = inj && ts.isCallExpression(inj) ? inj.arguments[0] : undefined;
      if (a) {
        const lit = literal(a);
        const c = classOf(a);
        if (lit || c) return { name: lit ?? c!.name!.text, table: null };
      }
      const c = typeClass(typeArg(d.type, /^Model$/, /mongoose/));
      if (c?.name) return { name: c.name.text.replace(/Document$/, ""), table: null };
    }
    if (ts.isVariableDeclaration(d) && d.initializer) {
      const i = withoutWrapper(d.initializer);
      const c = ts.isCallExpression(i) ? i.expression : null;
      const name = c && (ts.isIdentifier(c) ? c.text : ts.isPropertyAccessExpression(c) ? c.name.text : "");
      const base = c && (ts.isIdentifier(c) ? c : ts.isPropertyAccessExpression(c) && ts.isIdentifier(c.expression) ? c.expression : null);
      if (name === "model" && base && /mongoose/.test(moduleOf(base) ?? "") && ts.isCallExpression(i) && literal(i.arguments[0])) return { name: literal(i.arguments[0])!, table: literal(i.arguments[2]) };
    }
    return null;
  };
  /** Native MongoDB driver: the collection of `db.collection("x")`, direct or stored in a variable. */
  const mongoCollection = (recv: ts.Expression): string | null => {
    let x = withoutWrapper(recv);
    if (ts.isIdentifier(x)) {
      const d = declReceiver(x);
      if (!d || !ts.isVariableDeclaration(d) || !d.initializer) return null;
      x = withoutWrapper(d.initializer);
    }
    return ts.isCallExpression(x) && ts.isPropertyAccessExpression(x.expression) && x.expression.name.text === "collection" ? literal(x.arguments[0]) : null;
  };
  /** Drizzle: tables declared with `pgTable("users", …)` (or `mysqlTable`, `sqliteTable`…), by their variable. */
  const drizzleTable = (e: ts.Expression | undefined): string | null => {
    const d = e ? declReceiver(e) : undefined;
    const i = d && ts.isVariableDeclaration(d) && d.initializer ? withoutWrapper(d.initializer) : null;
    if (!i || !ts.isCallExpression(i) || !ts.isIdentifier(i.expression) || !/Table$/.test(i.expression.text) || !/drizzle-orm/.test(moduleOf(i.expression) ?? "")) return null;
    return literal(i.arguments[0]);
  };
  /** `table.col` columns named by a Drizzle chain (`eq(users.email, x)`, `select({ id: users.id })`). */
  const drizzleColumns = (root: ts.Node, varTable: ts.Expression): string[] => {
    const decl = declReceiver(varTable);
    const out: string[] = [];
    const ver = (n: ts.Node): void => {
      if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && declOf(n.expression) === decl) out.push(n.name.text);
      ts.forEachChild(n, ver);
    };
    ver(root);
    return out;
  };
  /** Knex: an instance (`knex(config)`, `require("knex")(…)`, a parameter or field of type `Knex`). */
  const isKnex = (e: ts.Expression): boolean => {
    const d = declReceiver(e);
    if (!d) return false;
    if ((ts.isParameter(d) || ts.isPropertyDeclaration(d) || ts.isVariableDeclaration(d)) && d.type && ts.isTypeReferenceNode(d.type)) {
      const n = d.type.typeName;
      const leftNode = ts.isQualifiedName(n) ? n.left : n;
      if (ts.isIdentifier(leftNode) && /knex/.test(moduleOf(leftNode) ?? "")) return true;
    }
    if (ts.isVariableDeclaration(d) && d.initializer) {
      const i = withoutWrapper(d.initializer);
      if (ts.isCallExpression(i)) return /^knex$/.test(exprModule(i.expression) ?? "");
    }
    return false;
  };
  const WRITES_KNEX = new Set(["insert", "update", "del", "delete", "truncate", "upsert", "increment", "decrement", "merge", "onConflict"]);
  /**
   * Columns of the hand-written SQL for a table: `INSERT INTO t (a, b)`, `UPDATE t SET a = …`, `SELECT x.a, b FROM t`,
   * `WHERE c = …`.
   */
  const sqlColumns = (sql: string, table: string, verb?: "reads_from" | "writes_to"): string[] => {
    const out: string[] = [];
    const t = table.toLowerCase();
    const ins = new RegExp(`insert\\s+(?:ignore\\s+)?into\\s+[\`"\\[]?(?:\\w+[\`"\\]]?\\.[\`"\\[]?)?${table}[\`"\\]]?\\s*\\(([^)]*)\\)`, "i").exec(sql);
    if (ins) out.push(...ins[1]!.split(",").map((c) => c.trim().replace(/[`"[\]]/g, "")));
    const upd = new RegExp(`update\\s+[\`"\\[]?(?:\\w+[\`"\\]]?\\.[\`"\\[]?)?${table}[\`"\\]]?(?:\\s+\\w+)?\\s+set\\s+([\\s\\S]*?)(?:\\bwhere\\b|$)`, "i").exec(sql);
    if (upd) for (const m of upd[1]!.matchAll(/(?:^|,)\s*(?:\w+\.)?[`"]?(\w+)[`"]?\s*=/g)) out.push(m[1]!);
    // What a write writes is its inserted or assigned columns: the `WHERE` of an `UPDATE`/`DELETE` filters, it does not
    // write (the bench flagged it as a false positive, dec. 295).
    if (verb === "writes_to") return unique(out);
    // Alias of each table named in FROM/JOIN/UPDATE/DELETE: `x.col` goes to the table of `x`.
    const alias = new Map<string, string>();
    const named = new Set<string>();
    for (const m of sql.matchAll(/\b(?:from|join|update|into)\s+[`"[]?(?:\w+[`"\]]?\.[`"[]?)?(\w+)[`"\]]?(?:\s+(?:as\s+)?(?!where|set|on|inner|left|right|join|group|order|limit|values|using|natural|cross|full)(\w+))?/gi)) {
      named.add(m[1]!.toLowerCase());
      alias.set((m[2] ?? m[1]!).toLowerCase(), m[1]!.toLowerCase());
      alias.set(m[1]!.toLowerCase(), m[1]!.toLowerCase());
    }
    const sola = named.size === 1 && named.has(t);
    const ofThis = (q: string | undefined) => (q ? alias.get(q.toLowerCase()) === t : sola);
    const sel = /\bselect\s+(?:distinct\s+)?([\s\S]*?)\bfrom\b/i.exec(sql);
    if (sel) for (const item of sel[1]!.split(",")) {
      const m = /^\s*(?:(\w+)\.)?[`"]?(\w+)[`"]?(?:\s+(?:as\s+)?\w+)?\s*$/i.exec(item);
      if (m && m[2] !== "*" && ofThis(m[1])) out.push(m[2]!);
    }
    const where = /\bwhere\b([\s\S]*)/i.exec(sql);
    if (where) for (const m of where[1]!.matchAll(/(?:(\w+)\.)?[`"]?(\w+)[`"]?\s*(?:=|<>|!=|<=|>=|<|>|\bin\b|\blike\b|\bis\b|\bbetween\b)/gi)) if (ofThis(m[1]) && !/^(and|or|not|null)$/i.test(m[2]!)) out.push(m[2]!);
    return unique(out);
  };
  /** Text of an SQL passed as an argument (literal, template or constant); dynamic parts as `?`. */
  const sqlText = (e: ts.Expression | undefined): string | null => {
    if (!e) return null;
    const parts = evaluate(e);
    const t = parts.map((p) => ("lit" in p ? p.lit : " ? ")).join("");
    return /^\s*\(?\s*(select|insert|update|delete|with|replace|merge)\b/i.test(t) ? t : null;
  };
  const SQL_METHODS = new Set(["query", "execute", "raw", "run", "all", "get", "exec", "$queryRawUnsafe", "$executeRawUnsafe", "many", "one", "oneOrNone", "any", "none", "manyOrNone"]);
  /** Data accesses of a call (without Prisma or Kysely, which are read separately). */
  const accessesOf = (call: ts.CallExpression): Array<{ model: string; verb: "reads_from" | "writes_to"; columns?: string[]; table?: string | null }> => {
    const c = call.expression;
    const out: Array<{ model: string; verb: "reads_from" | "writes_to"; columns?: string[]; table?: string | null }> = [];
    const cols = (xs: string[]) => {
      const u = unique(xs);
      return u.length ? { columns: u } : {};
    };
    if (ts.isPropertyAccessExpression(c)) {
      const op = c.name.text;
      const recv = c.expression;
      const a = call.arguments;
      // Hand-written SQL: `pool.query("SELECT …")`, `db.execute(sql)`, `knex.raw(…)`, `$queryRawUnsafe(…)`.
      if (SQL_METHODS.has(op)) {
        const sql = sqlText(a[0]);
        if (sql) {
          for (const t of sqlTables(sql)) out.push({ model: t.table, verb: t.verb, ...cols(sqlColumns(sql, t.table, t.verb)) });
          return out;
        }
      }
      if (usesTypeorm && (OPS_TYPEORM_READS.has(op) || OPS_TYPEORM_WRITES.has(op))) {
        // `manager.find(User, opts)`, `manager.save(User, x)`: the entity is the first argument.
        const first = classOf(a[0]);
        const entity = isEntity(first) ? first : typeormEntity(recv);
        if (entity?.name) {
          const rest = isEntity(first) ? a.slice(1) : a;
          const verb = OPS_TYPEORM_WRITES.has(op) ? "writes_to" : "reads_from";
          let xs: string[] = [];
          if (/By$|^(update|delete|softDelete|restore|increment|decrement|exist)$/.test(op) || /ByOrFail$/.test(op)) xs.push(...objectColumns(rest[0], true));
          if (op === "update") xs.push(...objectColumns(rest[1]));
          if (/^(save|insert|upsert|create|preload)$/.test(op)) xs.push(...objectColumns(rest[0]));
          if (/^(increment|decrement)$/.test(op) && literal(rest[1])) xs.push(literal(rest[1])!);
          const o = rest[0] && ts.isObjectLiteralExpression(withoutWrapper(rest[0])) ? (withoutWrapper(rest[0]) as ts.ObjectLiteralExpression) : null;
          if (o && /^find|^count|^exist/.test(op)) for (const k of ["where", "select", "order"]) xs.push(...ownColumns(property(o, k)));
          if (op === "createQueryBuilder") {
            const verbs = links(call).map((x) => x.name);
            const writes = verbs.some((v) => /^(update|insert|delete|softDelete|restore)$/.test(v));
            for (const x of links(call)) if (/^(set|values)$/.test(x.name)) xs.push(...objectColumns(x.args[0]));
            out.push({ model: entity.name.text, verb: writes ? "writes_to" : "reads_from", ...cols(xs) });
            return out;
          }
          xs = xs.filter(Boolean);
          out.push({ model: entity.name.text, verb, ...cols(xs) });
          return out;
        }
      }
      if (usesSequelize && (OPS_SEQ_READS.has(op) || OPS_SEQ_WRITES.has(op))) {
        const m = sequelizeModel(recv);
        if (m) {
          const xs: string[] = [];
          const o = a[0] && ts.isObjectLiteralExpression(withoutWrapper(a[0])) ? (withoutWrapper(a[0]) as ts.ObjectLiteralExpression) : null;
          if (/^(create|bulkCreate|upsert)$/.test(op)) xs.push(...objectColumns(a[0]));
          if (op === "update") {
            xs.push(...objectColumns(a[0]));
            const w = a[1] && ts.isObjectLiteralExpression(withoutWrapper(a[1])) ? (withoutWrapper(a[1]) as ts.ObjectLiteralExpression) : null;
            if (w) xs.push(...objectColumns(property(w, "where"), true));
          } else if (o) xs.push(...objectColumns(property(o, "where"), true), ...sequelizeAttributes(property(o, "attributes")), ...sequelizeOrder(property(o, "order")));
          out.push({ model: m.name, table: m.table, verb: OPS_SEQ_WRITES.has(op) ? "writes_to" : "reads_from", ...cols(xs) });
          // `include: [{ model: Other, attributes, where }]` is a JOIN: it also reads the included model's table, with
          // its columns (those of its `attributes` and its `where`), nested or not (dec. 314).
          const included = (e: ts.Expression | undefined): void => {
            const x = e && withoutWrapper(e);
            if (!x || !ts.isArrayLiteralExpression(x)) return;
            for (const y of x.elements) {
              const z = withoutWrapper(y);
              const io = ts.isObjectLiteralExpression(z) ? z : null;
              const mod = io ? property(io, "model") : ts.isIdentifier(z) ? z : undefined;
              const mi = mod ? sequelizeModel(mod) : null;
              if (mi) out.push({ model: mi.name, table: mi.table, verb: "reads_from", ...cols(io ? [...objectColumns(property(io, "where"), true), ...sequelizeAttributes(property(io, "attributes"))] : []) });
              if (io) included(property(io, "include"));
            }
          };
          if (o && OPS_SEQ_READS.has(op)) included(property(o, "include"));
          return out;
        }
      }
      const row = (usesSequelize && INSTANCE_SEQ.has(op) ? instanceModel(recv, sequelizeModel) : null) ?? (usesMongoose && INSTANCE_MONGO.has(op) ? instanceModel(recv, mongooseModel) : null);
      if (row) {
        out.push({ model: row.name, table: row.table, verb: "writes_to", ...cols(/^(update|updateOne|replaceOne)$/.test(op) ? objectColumns(a[0]) : /^(increment|decrement)$/.test(op) && literal(a[0]) ? [literal(a[0])!] : []) });
        return out;
      }
      if ((usesMongoose || usesMongo) && (OPS_MONGO_READS.has(op) || OPS_MONGO_WRITES.has(op))) {
        const col = usesMongo ? mongoCollection(recv) : null;
        const m = col ? { name: col, table: col } : usesMongoose ? mongooseModel(recv) : null;
        if (m) {
          const xs = [...objectColumns(a[0], true)];
          if (/update|Update|replace|Replace/.test(op) && a[1]) {
            const u = withoutWrapper(a[1]);
            xs.push(...objectColumns(u));
            if (ts.isObjectLiteralExpression(u)) for (const k of ["$set", "$inc", "$push", "$pull", "$unset", "$addToSet"]) xs.push(...objectColumns(property(u, k)));
          }
          out.push({ model: m.name, table: m.table, verb: OPS_MONGO_WRITES.has(op) ? "writes_to" : "reads_from", ...cols(xs) });
          return out;
        }
      }
      if (usesDrizzle && /^(from|insert|update|delete|innerJoin|leftJoin|rightJoin|fullJoin)$/.test(op) && a[0]) {
        const table = drizzleTable(a[0]);
        if (table) {
          const chain = links(call);
          const root = chain.length ? chain[chain.length - 1]!.call : call;
          const xs = drizzleColumns(root, a[0]);
          for (const x of chain) if (/^(set|values)$/.test(x.name)) xs.push(...objectColumns(x.args[0]));
          // `db.select({ id: users.id }).from(users)`: what comes before in the chain also names columns.
          for (const x of previous(call)) for (const y of x.args) xs.push(...drizzleColumns(y, a[0]));
          out.push({ model: table, verb: /^(insert|update|delete)$/.test(op) ? "writes_to" : "reads_from", ...cols(xs) });
          return out;
        }
      }
      // Drizzle, relational queries: `db.query.users.findMany(…)`.
      if (usesDrizzle && /^(findMany|findFirst)$/.test(op) && ts.isPropertyAccessExpression(recv) && ts.isPropertyAccessExpression(recv.expression) && recv.expression.name.text === "query") {
        const o = a[0] && ts.isObjectLiteralExpression(withoutWrapper(a[0])) ? (withoutWrapper(a[0]) as ts.ObjectLiteralExpression) : null;
        out.push({ model: recv.name.text, verb: "reads_from", ...cols(o ? objectColumns(property(o, "columns")) : []) });
        return out;
      }
      // Knex: `db.table("x")`, `db.from("x")`, `db.into("x")`.
      if (usesKnex && /^(table|from|into)$/.test(op) && literal(a[0]) && isKnex(recv)) return [accessKnex(call, literal(a[0])!)];
    }
    // Knex: `db("users").where(…)`.
    if (usesKnex && ts.isIdentifier(c) || (usesKnex && ts.isPropertyAccessExpression(c) && c.expression.kind === ts.SyntaxKind.ThisKeyword)) {
      const t = literal(call.arguments[0]);
      if (t && isKnex(c)) return [accessKnex(call, t.split(/\s+as\s+/i)[0]!.trim())];
    }
    return out;
  };
  const accessKnex = (call: ts.CallExpression, table: string) => {
    const chain = links(call);
    const writes = chain.some((x) => WRITES_KNEX.has(x.name));
    const xs: string[] = [];
    // A write names what it inserts or assigns; the filter (`where`) and what it returns (`returning`) are not written
    // (dec. 295).
    const names = writes ? /^(insert|update|increment|decrement|upsert|merge)$/ : /^(where|andWhere|orWhere|whereNot|whereIn|whereNotIn|whereNull|whereNotNull|first|select|pluck|orderBy)$/;
    for (const x of chain) {
      if (names.test(x.name)) {
        for (const y of x.args) {
          const l = literal(y);
          if (l) xs.push(l.split(".").pop()!.split(/\s+as\s+/i)[0]!.trim());
          else xs.push(...objectColumns(y));
        }
      }
    }
    return { model: table, verb: (writes ? "writes_to" : "reads_from") as "reads_from" | "writes_to", ...(unique(xs).length ? { columns: unique(xs) } : {}) };
  };

  // ---------- Per-file reading gaps (dec. 278) ---------- What the parser could not read from a file: syntax errors,
  // repo imports that do not resolve, paths or
  // prefixes that cannot be evaluated. It reaches `coverage` and the file's fidelity.
  const reading = new Map<string, Array<{ line: number; type: "syntax" | "import" | "path" | "prefix"; detail: string }>>();
  const annotate = (file: string, line: number, type: "syntax" | "import" | "path" | "prefix", detail: string) => {
    const l = reading.get(file) ?? reading.set(file, []).get(file)!;
    if (!l.some((x) => x.line === line && x.type === type && x.detail === detail)) l.push({ line, type, detail });
  };

  // ---------- HTTP servers: Express, Fastify, Koa and Hono (dec. 270 and 271) ---------- Each route registration
  // (`router.get("/x", h)`, `app.route("/x").post(h)`, `fastify.route({ method, url, handler })`)
  // is an endpoint of the instance that receives it. Instances are recognized by how they are created (`express()`,
  // `Router()`, `fastify()`, `new Koa()`, Koa's `new Router({ prefix })`, `new Hono()`), by the annotated type
  // (`r: Router`, `app: FastifyInstance`) or because they are passed along (`register(app)`,
  // `fastify.register(plugin)`). Each mount (`app.use("/api", router)`, `router.use("/x", other)`,
  // `app.use(router.routes())`, `app.route("/x", sub)`,
  // `fastify.register(plugin, { prefix })`, `basePath`) adds its prefix, in a chain, to the mounted one's routes.
  type Framework = "express" | "fastify" | "koa" | "hono";
  const MODULES_FRAMEWORK: Record<string, Framework> = { express: "express", fastify: "fastify", koa: "koa", "@koa/router": "koa", "koa-router": "koa", hono: "hono" };
  const TYPES_FRAMEWORK = new Set(["Router", "IRouter", "Express", "Application", "FastifyInstance", "Hono", "Koa"]);
  const PLUGIN_TYPES = new Set(["FastifyPluginAsync", "FastifyPluginCallback"]);
  const METHODS_PATH = new Set<string>([...HTTP_METHODS, "all", "del"]);
  // Only if some file imports one of those modules (the package.json is not enough: in a monorepo it is usually in
  // another).
  const usesServer = sources.some((sf) => /["'](?:express|fastify|koa|@koa\/router|koa-router|hono)["']/.test(sf.text));
  const frameworks = new Map<ts.Node, Framework>();
  const ownPrefix = new Map<ts.Node, string>();
  /** Routers created to be mounted (`Router()`, Koa's `new Router()`): where, to warn if nobody mounts them. */
  const forMount = new Map<ts.Node, { file: string; line: number }>();
  interface Mount {
    parent: ts.Node;
    child: ts.Node;
    prefix: string;
  }
  const mounts: Mount[] = [];
  const mounted = (parent: ts.Node, child: ts.Node, prefix: string) => {
    if (parent !== child && !mounts.some((m) => m.parent === parent && m.child === child && m.prefix === prefix)) mounts.push({ parent, child, prefix });
  };
  /** A path written in the code (`"/x"`, `ROUTES.create`, `` `/v${n}` ``): what is unknown goes as `{param}`. */
  const textPath = (e: ts.Expression | undefined): string | null => {
    if (!e) return null;
    const parts = evaluate(e);
    if (!parts.length) return null;
    return parts.map((p) => ("lit" in p ? p.lit : `{${p.din.split(/\W+/).filter(Boolean).pop() ?? "param"}}`)).join("");
  };
  const frameworkType = (t: ts.TypeNode | undefined): Framework | null => {
    if (!t || !ts.isTypeReferenceNode(t)) return null;
    const n = t.typeName;
    const leftNode = ts.isQualifiedName(n) ? n.left : n;
    const name = ts.isQualifiedName(n) ? n.right.text : n.text;
    const mod = ts.isIdentifier(leftNode) ? moduleOf(leftNode) : null;
    const m = mod ? MODULES_FRAMEWORK[mod] : undefined;
    if (m && TYPES_FRAMEWORK.has(name)) return m;
    if (m === "fastify" && PLUGIN_TYPES.has(name)) return m;
    return null;
  };
  /**
   * How an instance is created: `express()`, `Router()`, `fastify()`, `new Koa()`, `new Router({ prefix })`, `new
   * Hono()`, `x.basePath("/p")`.
   */
  const creation = (e: ts.Expression): { framework: Framework; root: boolean; prefix?: string; drift?: ts.Expression } | null => {
    let x = withoutWrapper(e);
    if (ts.isAwaitExpression(x)) x = withoutWrapper(x.expression);
    if (!ts.isCallExpression(x) && !ts.isNewExpression(x)) return null;
    const c = x.expression;
    if (ts.isCallExpression(x) && ts.isPropertyAccessExpression(c) && c.name.text === "basePath") return { framework: "hono", root: false, prefix: textPath(x.arguments[0]) ?? "", drift: c.expression };
    const mod = exprModule(ts.isPropertyAccessExpression(c) ? c.expression : c);
    const framework = mod ? MODULES_FRAMEWORK[mod] : undefined;
    if (!framework || !mod) return null;
    const name = ts.isPropertyAccessExpression(c) ? c.name.text : ts.isIdentifier(c) ? c.text : "";
    if (framework === "express") return { framework, root: !/Router$/.test(name) };
    if (framework === "koa" && mod !== "koa") {
      const o = x.arguments?.[0];
      const pre = o && ts.isObjectLiteralExpression(o) ? textPath(property(o, "prefix")) : null;
      return { framework, root: false, ...(pre ? { prefix: pre } : {}) };
    }
    return { framework, root: true };
  };
  const inProgress = new Set<ts.Node>();
  /** The instance (its declaration) an expression refers to, or `null`. */
  const instanceOf = (e: ts.Expression | undefined): ts.Node | null => {
    if (!e) return null;
    let x = withoutWrapper(e);
    if (ts.isAwaitExpression(x)) x = withoutWrapper(x.expression);
    if (ts.isCallExpression(x)) {
      const c = x.expression;
      // Koa: `router.routes()`/`router.middleware()`; chained: `router.get(…).post(…)` returns the same router.
      if (ts.isPropertyAccessExpression(c) && (/^(routes|middleware)$/.test(c.name.text) || METHODS_PATH.has(c.name.text) || c.name.text === "use")) return instanceOf(c.expression);
      // `require("./users")`: what that file exports.
      const m = moduleLoaded(x);
      if (m) {
        const exp = checker.getExportsOfModule(m).find((s) => s.name === "export=" || s.name === "default");
        const d = real(exp)?.declarations?.[0];
        return d ? declInstance(d) : null;
      }
      // A repo function that returns an instance (`createRouter()`).
      const d = ts.isIdentifier(c) || ts.isPropertyAccessExpression(c) ? declOf(c) : undefined;
      const f = d ? declFn(d) : null;
      if (!f || !ofRepo(f.getSourceFile()) || inProgress.has(f)) return null;
      inProgress.add(f);
      try {
        for (const r of returns(f)) {
          const i = instanceOf(r);
          if (i) return i;
        }
      } finally {
        inProgress.delete(f);
      }
      return null;
    }
    if (ts.isIdentifier(x) || ts.isPropertyAccessExpression(x)) {
      const d = ts.isIdentifier(x) ? declaration(x) : declOf(x);
      return d ? declInstance(d) : null;
    }
    return null;
  };
  const declInstance = (d: ts.Node): ts.Node | null => {
    if (frameworks.has(d)) return d;
    if (inProgress.has(d)) return null;
    inProgress.add(d);
    try {
      if (ts.isVariableDeclaration(d) || ts.isPropertyDeclaration(d)) {
        if (d.initializer) {
          const c = creation(d.initializer);
          if (c) {
            frameworks.set(d, c.framework);
            const parent = c.drift ? instanceOf(c.drift) : null;
            if (parent) mounted(parent, d, c.prefix ?? "");
            else if (c.prefix) ownPrefix.set(d, c.prefix);
            if (!c.root && !c.drift) forMount.set(d, { file: rel(d.getSourceFile()), line: line(d) });
            return d;
          }
          const i = instanceOf(d.initializer);
          if (i) return i;
        }
        const m = frameworkType(d.type);
        if (m) {
          frameworks.set(d, m);
          return d;
        }
        return null;
      }
      if (ts.isParameter(d)) {
        let m = frameworkType(d.type);
        // `const plugin: FastifyPluginAsync = async (app) => …`: the first parameter is the instance.
        const fn = d.parent;
        if (!m && fn.parameters[0] === d && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) && ts.isVariableDeclaration(fn.parent)) m = frameworkType(fn.parent.type);
        // `export default fp(async (app) => …)` (fastify-plugin).
        if (!m && fn.parameters[0] === d && ts.isCallExpression(fn.parent) && ts.isIdentifier(fn.parent.expression) && moduleOf(fn.parent.expression) === "fastify-plugin") m = "fastify";
        if (m) frameworks.set(d, m);
        return m ? d : null;
      }
      if (ts.isExportAssignment(d)) return instanceOf(d.expression);
      // `const { router } = await import("./routes")` or `= require("./routes")`: what that file exports with that
      // name.
      if (ts.isBindingElement(d) && ts.isObjectBindingPattern(d.parent) && ts.isVariableDeclaration(d.parent.parent)) {
        const m = moduleLoaded(d.parent.parent.initializer);
        const name = (d.propertyName ?? d.name).getText();
        const exp = m ? checker.getExportsOfModule(m).find((s) => s.name === name) : undefined;
        const x = real(exp)?.declarations?.[0];
        return x ? declInstance(x) : null;
      }
      // `module.exports = router`.
      if (ts.isBinaryExpression(d)) return instanceOf(d.right);
      if (ts.isPropertyAccessExpression(d) && ts.isBinaryExpression(d.parent) && d.parent.left === d) return instanceOf(d.parent.right);
      return null;
    } finally {
      inProgress.delete(d);
    }
  };
  /** The function that receives an instance: a literal, a declared one, or the one wrapped in `fp(…)`. */
  const passedFunction = (e: ts.Expression | undefined): ts.SignatureDeclaration | null => {
    if (!e) return null;
    const x = withoutWrapper(e);
    const lit = literalFunction(x);
    if (lit) return lit;
    if (ts.isCallExpression(x)) return x.arguments.map((a) => passedFunction(a)).find(Boolean) ?? null;
    const d = ts.isIdentifier(x) || ts.isPropertyAccessExpression(x) ? declaration(x) : undefined;
    if (d && ts.isExportAssignment(d)) return passedFunction(d.expression);
    return d ? declFn(d) : null;
  };
  interface ServerPath {
    call: ts.CallExpression;
    file: string;
    inst: ts.Node;
    framework: Framework;
    methods: string[];
    /** The paths as they were written (without prefix). */
    paths: string[];
    handler: ts.Expression | undefined;
    /** Synthetic symbol of the handler written in place (created when its file is read). */
    synthetic?: { name: string; line: number };
  }
  const serverPaths = new Map<string, ServerPath[]>();
  const pathRegistrations = new Set<ts.Node>();
  /** A route registration: `x.get("/p", …h)`, `x.route("/p").get(h)`, `fastify.route({ method, url, handler })`. */
  const pathRegistry = (call: ts.CallExpression, file: string): ServerPath | null => {
    if (!ts.isPropertyAccessExpression(call.expression)) return null;
    const m = call.expression.name.text;
    let recv = call.expression.expression;
    let exprPath: ts.Expression | undefined;
    let args: readonly ts.Expression[] = call.arguments;
    let methods: string[];
    if (METHODS_PATH.has(m)) {
      let r = recv;
      while (ts.isCallExpression(r) && ts.isPropertyAccessExpression(r.expression) && METHODS_PATH.has(r.expression.name.text)) r = r.expression.expression;
      if (ts.isCallExpression(r) && ts.isPropertyAccessExpression(r.expression) && r.expression.name.text === "route" && r.arguments.length === 1) {
        exprPath = r.arguments[0];
        recv = r.expression.expression;
      } else {
        if (args.length < 2) return null;
        exprPath = args[0];
        args = args.slice(1);
      }
      methods = m === "all" ? ["GET", "POST", "PUT", "PATCH", "DELETE"] : [m === "del" ? "DELETE" : m.toUpperCase()];
    } else if (m === "route" && call.arguments.length === 1 && ts.isObjectLiteralExpression(call.arguments[0]!)) {
      const o = call.arguments[0];
      const met = property(o, "method");
      const list = met && ts.isArrayLiteralExpression(met) ? met.elements : met ? [met] : [];
      methods = list.flatMap((x) => (ts.isStringLiteralLike(x) ? [x.text.toUpperCase()] : []));
      exprPath = property(o, "url") ?? property(o, "path");
      args = [property(o, "handler")].filter((x): x is ts.Expression => !!x);
      if (!methods.length || !args.length) return null;
    } else return null;
    const inst = instanceOf(recv);
    const framework = inst ? frameworks.get(inst) : undefined;
    if (!inst || !framework || (m === "route" && framework !== "fastify")) return null;
    const exprs = exprPath && ts.isArrayLiteralExpression(exprPath) ? [...exprPath.elements] : exprPath ? [exprPath] : [];
    const paths: string[] = [];
    for (const x of exprs) {
      const t = textPath(x);
      if (t !== null && (t === "" || t.startsWith("/"))) paths.push(t);
      else annotate(file, line(call), "path", `route path that could not be read: \`${x.getText().replace(/\s+/g, " ")}\``);
    }
    if (!paths.length) return null;
    // The handler is the last argument (the previous ones are middleware); Fastify accepts `{ handler }` as options.
    let h: ts.Expression | undefined = args[args.length - 1];
    if (h && framework === "fastify" && ts.isObjectLiteralExpression(h)) h = property(h, "handler");
    // `asyncHandler(async (req, res) => …)`, `wrap(ctrl.list)`: the handler is the function passed.
    while (h && ts.isCallExpression(withoutWrapper(h))) {
      const c = withoutWrapper(h) as ts.CallExpression;
      const f = [...c.arguments].reverse().find((a) => literalFunction(withoutWrapper(a)) || ((ts.isIdentifier(a) || ts.isPropertyAccessExpression(a)) && !!declOf(a) && isFunction(declOf(a)!)));
      if (!f) break;
      h = f;
    }
    return { call, file, inst, framework, methods, paths: [...new Set(paths)], handler: h };
  };
  if (usesServer) {
    // Instances passed to a repo function (`register(app)`, `fastify.register(plugin, { prefix })`): its parameter is
    // that instance, mounted with that prefix. Passes repeat until no new one appears.
    const callsWithArgs: Array<{ call: ts.CallExpression; f: ts.SignatureDeclaration | null }> = [];
    for (const sf of sources) {
      const ver = (n: ts.Node): void => {
        if (ts.isCallExpression(n) && n.arguments.length) {
          const c = n.expression;
          const d = ts.isIdentifier(c) || ts.isPropertyAccessExpression(c) ? declOf(c) : undefined;
          const f = d && ofRepo(d.getSourceFile()) ? declFn(d) : null;
          if (f || (ts.isPropertyAccessExpression(c) && c.name.text === "register")) callsWithArgs.push({ call: n, f });
        }
        ts.forEachChild(n, ver);
      };
      ver(sf);
    }
    for (let change = true; change; ) {
      change = false;
      for (const { call, f } of callsWithArgs) {
        const c = call.expression;
        if (!f && ts.isPropertyAccessExpression(c) && c.name.text === "register") {
          const parent = instanceOf(c.expression);
          const plugin = parent && frameworks.get(parent) === "fastify" ? passedFunction(call.arguments[0]) : null;
          const p = plugin?.parameters[0];
          if (!parent || !p || frameworks.has(p)) continue;
          frameworks.set(p, "fastify");
          const o = call.arguments[1];
          mounted(parent, p, (o && ts.isObjectLiteralExpression(o) ? textPath(property(o, "prefix")) : null) ?? "");
          change = true;
          continue;
        }
        call.arguments.forEach((a, i) => {
          const p = f?.parameters[i];
          if (!p || frameworks.has(p)) return;
          const inst = ts.isIdentifier(a) || ts.isPropertyAccessExpression(a) ? instanceOf(a) : null;
          if (!inst) return;
          frameworks.set(p, frameworks.get(inst)!);
          mounted(inst, p, "");
          change = true;
        });
      }
    }
    // Route registrations and mounts.
    for (const sf of sources) {
      const file = rel(sf);
      const ver = (n: ts.Node): void => {
        if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
          const r = pathRegistry(n, file);
          if (r) {
            (serverPaths.get(file) ?? serverPaths.set(file, []).get(file)!).push(r);
            pathRegistrations.add(n);
          }
          const name = n.expression.name.text;
          if (!r && (name === "use" || name === "route")) {
            const parent = instanceOf(n.expression.expression);
            const framework = parent ? frameworks.get(parent) : undefined;
            if (parent && framework && (name === "use" ? framework !== "hono" && framework !== "fastify" : framework === "hono")) {
              const [a0, ...rest] = n.arguments;
              const pre = a0 && !instanceOf(a0) && !literalFunction(withoutWrapper(a0)) ? textPath(a0) : null;
              const withPrefix = pre !== null && (pre === "" || pre.startsWith("/"));
              if (a0 && pre !== null && !withPrefix && !ts.isIdentifier(a0) && !ts.isCallExpression(a0)) annotate(file, line(n), "prefix", `mount prefix that could not be read: \`${a0.getText().replace(/\s+/g, " ")}\``);
              for (const a of withPrefix ? rest : n.arguments) {
                const child = instanceOf(a);
                if (child && child !== parent) mounted(parent, child, withPrefix ? pre! : "");
              }
            }
          }
        }
        ts.forEachChild(n, ver);
      };
      ver(sf);
    }
  }
  /** The prefixes an instance is served with: those of each chain of mounts up to a root, plus its own. */
  const prefixesOf = (node: ts.Node, path: Set<ts.Node> = new Set()): string[] => {
    const own = ownPrefix.get(node) ?? "";
    const up = mounts.filter((m) => m.child === node && !path.has(m.parent));
    if (!up.length) return [own];
    const sig = new Set(path).add(node);
    return [...new Set(up.flatMap((m) => prefixesOf(m.parent, sig).map((p) => p + m.prefix + own)))];
  };

  // ---------- NestJS: global prefix, version and RouterModule (dec. 271) ----------
  /** Paths of a `@Controller`/`@Get` argument: literal, constant, template or array; empty if none. */
  const nestPaths = (e: ts.Expression | undefined, file: string, lin: number): string[] => {
    if (!e) return [""];
    const x = withoutWrapper(e);
    const xs = ts.isArrayLiteralExpression(x) ? [...x.elements] : [x];
    const out: string[] = [];
    for (const y of xs) {
      const t = textPath(y);
      if (t === null) annotate(file, lin, "path", `route path that could not be read: \`${y.getText().replace(/\s+/g, " ")}\``);
      else out.push(t);
    }
    return out.length ? out : [""];
  };
  /** Versions from `version: "1"`, `["1", "2"]` or `VERSION_NEUTRAL` (`[]`: no version in the path). */
  const nestVersions = (e: ts.Expression | undefined): string[] | null => {
    if (!e) return null;
    const x = withoutWrapper(e);
    const xs = ts.isArrayLiteralExpression(x) ? [...x.elements] : [x];
    return xs.flatMap((y) => (/VERSION_NEUTRAL$/.test(y.getText()) ? [] : [textPath(y) ?? `{version}`]));
  };
  interface PendingNest {
    package: string;
    method: string;
    path: string;
    versions: string[] | null;
    class: ts.ClassDeclaration;
    request: string | null;
    response: string | null;
    query: string | null;
    file: string;
    line: number;
  }
  const nestPending: PendingNest[] = [];
  const globalNest = new Map<string, { prefix: string; exclude: Array<{ path: string; method: string | null }>; file: string; line: number }>();
  const versionedNest = new Map<string, { uri: boolean; prefix: string; default: string[] | null }>();
  /** Nest module → the path `RouterModule.register([...])` mounts it with. */
  const modulePath = new Map<ts.Node, string>();
  /** Controller → the modules that declare it in `@Module({ controllers })`. */
  const controllerModule = new Map<ts.Node, ts.Node[]>();
  const configNest = (n: ts.Node, file: string, pkg: string) => {
    if (ts.isClassDeclaration(n)) {
      const mod = decorator(n, "Module");
      const o = mod && ts.isCallExpression(mod) && mod.arguments[0] && ts.isObjectLiteralExpression(mod.arguments[0]) ? mod.arguments[0] : null;
      const ctrls = o ? property(o, "controllers") : undefined;
      if (ctrls && ts.isArrayLiteralExpression(ctrls)) for (const c of ctrls.elements) {
        const d = declOf(c);
        if (d) controllerModule.set(d, [...(controllerModule.get(d) ?? []), n]);
      }
    }
    if (!ts.isCallExpression(n) || !ts.isPropertyAccessExpression(n.expression)) return;
    const m = n.expression.name.text;
    if (m === "setGlobalPrefix" && n.arguments[0]) {
      const prefix = textPath(n.arguments[0]);
      if (prefix === null) {
        annotate(file, line(n), "prefix", `global prefix that could not be read: \`${n.arguments[0].getText()}\``);
        return;
      }
      const opts = n.arguments[1] && ts.isObjectLiteralExpression(n.arguments[1]) ? n.arguments[1] : null;
      const ex = opts ? property(opts, "exclude") : undefined;
      const exclude = ex && ts.isArrayLiteralExpression(ex)
        ? ex.elements.flatMap((x) => {
            if (ts.isObjectLiteralExpression(x)) {
              const r = textPath(property(x, "path"));
              const met = property(x, "method")?.getText().split(".").pop() ?? null;
              return r === null ? [] : [{ path: r, method: met && met !== "ALL" ? met : null }];
            }
            const r = textPath(x);
            return r === null ? [] : [{ path: r, method: null }];
          })
        : [];
      const previousOne = globalNest.get(pkg);
      if (previousOne && previousOne.prefix !== prefix) annotate(file, line(n), "prefix", `another global prefix for the same package (${previousOne.prefix} in ${previousOne.file}:${previousOne.line}): only the first is applied`);
      else globalNest.set(pkg, { prefix, exclude, file, line: line(n) });
    }
    if (m === "enableVersioning") {
      const o = n.arguments[0] && ts.isObjectLiteralExpression(n.arguments[0]) ? n.arguments[0] : null;
      const type = o ? property(o, "type")?.getText() : undefined;
      const pre = o ? property(o, "prefix") : undefined;
      versionedNest.set(pkg, {
        uri: !type || /URI$/.test(type),
        prefix: pre?.kind === ts.SyntaxKind.FalseKeyword ? "" : (pre ? textPath(pre) : null) ?? "v",
        default: o ? nestVersions(property(o, "defaultVersion")) : null,
      });
    }
    // `RouterModule.register([{ path, module, children }])` (also `forRoutes`).
    if ((m === "register" || m === "forRoutes") && ts.isIdentifier(n.expression.expression) && n.expression.expression.text === "RouterModule" && n.arguments[0] && ts.isArrayLiteralExpression(n.arguments[0])) {
      const walk = (arr: ts.ArrayLiteralExpression, base: string) => {
        for (const x of arr.elements) {
          if (!ts.isObjectLiteralExpression(x)) continue;
          const path = `${base}/${textPath(property(x, "path")) ?? ""}`;
          const mod = declOf(property(x, "module"));
          if (mod) modulePath.set(mod, path);
          const children = property(x, "children");
          if (children && ts.isArrayLiteralExpression(children)) walk(children, path);
        }
      };
      walk(n.arguments[0], "");
    }
  };

  // ---------- Front screens and navigation ----------
  /** Navigation path evaluated statically (`ROUTES.x`, `buildPath(ROUTES.y, {id})`, "/a/" + id). */
  /** Possible paths of an expression: both branches of `a ?? b`, `a || b` and `c ? a : b`. */
  const frontPaths = (e: ts.Expression | undefined): string[] => {
    if (!e) return [];
    let x = e;
    while (ts.isParenthesizedExpression(x) || ts.isAsExpression(x)) x = x.expression;
    if (ts.isConditionalExpression(x)) return [...frontPaths(x.whenTrue), ...frontPaths(x.whenFalse)];
    if (ts.isBinaryExpression(x) && (x.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || x.operatorToken.kind === ts.SyntaxKind.BarBarToken)) {
      return [...frontPaths(x.left), ...frontPaths(x.right)];
    }
    const r = frontPath(x);
    return r ? [r] : [];
  };
  const frontPath = (e: ts.Expression | undefined): string | null => {
    if (!e) return null;
    const parts = evaluate(e);
    if (!parts.length || !("lit" in parts[0]!)) return null;
    const t = parts.map((p) => ("lit" in p ? p.lit : `{${/^[A-Za-z_]\w*$/.test(p.din.split(/\W+/).filter(Boolean).pop() ?? "") ? p.din.split(/\W+/).filter(Boolean).pop() : "param"}}`)).join("");
    // Empty (`path: ""`, the default child) or relative with a parameter (`path: ":id"`): they count as a child path.
    if (t === "") return "";
    return /^[/\w{:]/.test(t) && !/^https?:/.test(t) && !/\s/.test(t) ? t.split(/[?#]/)[0]! : null;
  };
  const MARKS_SCREEN = ["element", "Component", "component", "lazy", "loadComponent"];
  const isObjectPath = (o: ts.ObjectLiteralExpression) => !!property(o, "path") || property(o, "index")?.kind === ts.SyntaxKind.TrueKeyword;
  /** Component (repo function or class) of an expression: `<X />`, `X`, `lazy(() => import("./x"), m => m.X)`. */
  /** If the module is a single-file component of the repo, its synthetic function. */
  const componentSfc = (module: ts.Symbol): SymbolRef | null => {
    const sf = module.valueDeclaration ?? module.declarations?.[0];
    if (!sf || !ts.isSourceFile(sf) || !ofRepo(sf)) return null;
    const file = rel(sf);
    return EXT_SFC.test(file) ? { file, symbol: sfcName(file) } : null;
  };
  const componentOf = (e: ts.Expression | undefined): SymbolRef | null => {
    if (!e) return null;
    let x: ts.Expression = e;
    while (ts.isParenthesizedExpression(x) || ts.isAsExpression(x) || ts.isNonNullExpression(x) || ts.isSatisfiesExpression(x)) x = x.expression;
    // `render={() => <X />}` (React Router v5): the component is what the function draws.
    if ((ts.isArrowFunction(x) || ts.isFunctionExpression(x)) && !ts.isBlock(x.body)) {
      const body = x.body;
      if (ts.isJsxSelfClosingElement(body) || ts.isJsxElement(body) || ts.isParenthesizedExpression(body)) return componentOf(body);
    }
    if (ts.isJsxSelfClosingElement(x) || ts.isJsxElement(x)) {
      const tag = ts.isJsxElement(x) ? x.openingElement.tagName : x.tagName;
      // Through the same route as an identifier: so `const X = lazy(() => import("./X"))` reaches the real component.
      return ts.isIdentifier(tag) || ts.isPropertyAccessExpression(tag) ? componentOf(tag) : null;
    }
    if (ts.isIdentifier(x) || ts.isPropertyAccessExpression(x)) {
      // `import BookingsView from "./BookingsView.vue"`: the component is the file.
      const imp = checker.getSymbolAtLocation(ts.isIdentifier(x) ? x : x.name)?.declarations?.[0];
      const decl = imp && (ts.isImportClause(imp) ? imp.parent : ts.isImportSpecifier(imp) ? imp.parent.parent.parent : null);
      if (decl && ts.isImportDeclaration(decl)) {
        const m = checker.getSymbolAtLocation(decl.moduleSpecifier);
        const c = m ? componentSfc(m) : null;
        if (c) return c;
      }
      const d = declOf(x);
      if (d && (isFunction(d) || ts.isClassDeclaration(d))) return targets(d)[0] ?? null;
      // `lazy: zoneScreen` with `const zoneScreen = lazyScreen(…)`: its value is looked at.
      return d && ts.isVariableDeclaration(d) && d.initializer && d.getSourceFile() === x.getSourceFile() ? componentOf(d.initializer) : null;
    }
    // Lazy loading: the module of the `import("…")` and the name picked (`m => m.X`, `.then(m => m.X)`), or the
    // default.
    let module: ts.Symbol | undefined;
    let chosen: string | null = null;
    const ver = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword && n.arguments[0] && !module) module = checker.getSymbolAtLocation(n.arguments[0]);
      if ((ts.isArrowFunction(n) || ts.isFunctionExpression(n)) && n.parameters.length === 1 && !ts.isBlock(n.body)) {
        const b = n.body;
        const p = n.parameters[0]!.name;
        if (ts.isPropertyAccessExpression(b) && ts.isIdentifier(b.expression) && ts.isIdentifier(p) && b.expression.text === p.text) chosen ??= b.name.text;
      }
      ts.forEachChild(n, ver);
    };
    ver(x);
    if (!module) return null;
    const sfcOf = componentSfc(module);
    if (sfcOf) return sfcOf;
    const exp = checker.getExportsOfModule(module).find((s) => s.name === (chosen ?? "default"));
    const d = real(exp)?.declarations?.[0];
    if (!d) return null;
    const dd = ts.isExportAssignment(d) && ts.isIdentifier(d.expression) ? declOf(d.expression) : d;
    return dd ? (targets(dd)[0] ?? null) : null;
  };
  /** `<Route>` and own wrappers ending in `Route` (`<LayoutRoute>`, `<PrivateRoute>`), not `<Routes>`/`<Router>`. */
  const isTagPath = (t: string) => /^[\w.]*Route$/.test(t);
  const tagJsx = (x: ts.JsxElement | ts.JsxSelfClosingElement) => (ts.isJsxElement(x) ? x.openingElement : x).tagName.getText();
  /** Is there any route inside this element? Then it is a layout wrapping routes, not a screen. */
  const containsPaths = (element: ts.Node): boolean => {
    let hay = false;
    const ver = (x: ts.Node): void => {
      if (hay) return;
      if ((ts.isJsxElement(x) || ts.isJsxSelfClosingElement(x)) && x !== element && isTagPath(tagJsx(x))) hay = true;
      else ts.forEachChild(x, ver);
    };
    ts.forEachChild(element, ver);
    return hay;
  };
  /**
   * First child drawn: `<Route path="/x"><X /></Route>` (v5) or `<Stack.Screen name="x">{(p) => <X {...p}
   * />}</Stack.Screen>`.
   */
  const drawnChild = (element: ts.JsxElement): ts.Expression | undefined => {
    for (const c of element.children) {
      if (ts.isJsxElement(c) || ts.isJsxSelfClosingElement(c)) return c;
      if (ts.isJsxExpression(c) && c.expression) return c.expression;
    }
    return undefined;
  };
  /**
   * What a route draws, without the frames that wrap it: `<Frame title="x"><Page /></Frame>` or `{() => <Provider><Page
   * /></Provider>}`. The screen is the page inside; the frame and the provider are wrappers. It only descends while
   * there is a single drawn child: with several, it is unknown which is the page. ¶
   */
  const layers = (e: ts.Expression | undefined): { comp: SymbolRef | null; frameworks: SymbolRef[] } => {
    const open = (x: ts.Expression): ts.Expression => {
      while (ts.isParenthesizedExpression(x) || ((ts.isArrowFunction(x) || ts.isFunctionExpression(x)) && !ts.isBlock(x.body))) x = ts.isParenthesizedExpression(x) ? x.expression : (x.body as ts.Expression);
      return x;
    };
    if (!e) return { comp: null, frameworks: [] };
    let x = open(e);
    const frameworks: SymbolRef[] = [];
    while (ts.isJsxElement(x)) {
      const children = x.children.filter((c) => ts.isJsxElement(c) || ts.isJsxSelfClosingElement(c) || (ts.isJsxExpression(c) && !!c.expression) || ts.isJsxFragment(c));
      if (children.length !== 1) break;
      const h = children[0]!;
      const inside = ts.isJsxExpression(h) ? open(h.expression!) : (h as ts.Expression);
      if (!ts.isJsxElement(inside) && !ts.isJsxSelfClosingElement(inside)) break;
      const framework = componentOf(x.openingElement.tagName as ts.Expression);
      if (framework) frameworks.push(framework);
      x = inside;
    }
    const comp = componentOf(x);
    // If inside there is no repo component (`<div>`), the screen is the last frame.
    if (!comp) return { comp: frameworks.pop() ?? componentOf(e), frameworks };
    return { comp, frameworks };
  };
  /** `<Redirect>`/`<Navigate>` (or a function that returns them): it is not a screen. */
  const isRedirect = (e: ts.Expression): boolean => {
    let x: ts.Node = e;
    while (ts.isParenthesizedExpression(x) || ((ts.isArrowFunction(x) || ts.isFunctionExpression(x)) && !ts.isBlock(x.body))) x = ts.isParenthesizedExpression(x) ? x.expression : x.body;
    return (ts.isJsxElement(x) || ts.isJsxSelfClosingElement(x)) && /^(Navigate|Redirect)$/.test(tagJsx(x));
  };
  /**
   * Router routes: objects `{ path, element | Component | lazy | … }`, `<Route path element>` (v6) or `<Route path
   * component | render>` and `<Route path><X /></Route>` (v5), and React Navigation's `<X.Screen name component>`, with
   * the path of their parents.
   */
  const screens = (n: ts.Node, file: string, pkg: string) => {
    let path: string | null = null;
    let comp: SymbolRef | null = null;
    let mark = false;
    let wrapperOwn: SymbolRef | null = null;
    let frameworks: SymbolRef[] = [];
    const take = (v: ts.Expression | undefined) => {
      if (comp) return;
      const c = layers(v);
      comp = c.comp;
      if (comp) frameworks = c.frameworks;
    };
    // A route with children is a layout (`AppShell`): it wraps its screens, it is not one.
    if (ts.isObjectLiteralExpression(n) && isObjectPath(n) && !property(n, "children")) {
      const pe = property(n, "path");
      path = pe ? frontPath(pe) : "";
      for (const m of MARKS_SCREEN) {
        const v = property(n, m);
        if (v) {
          mark = true;
          take(v);
        }
      }
    } else if (ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) {
      const tag = n.tagName.getText();
      const attr = (k: string) => n.attributes.properties.find((a): a is ts.JsxAttribute => ts.isJsxAttribute(a) && a.name.getText() === k);
      const value = (a: ts.JsxAttribute | undefined) => (a?.initializer && ts.isJsxExpression(a.initializer) ? a.initializer.expression : a?.initializer && ts.isStringLiteral(a.initializer) ? a.initializer : undefined);
      const child = ts.isJsxOpeningElement(n) ? drawnChild(n.parent) : undefined;
      if (usesRouter && isTagPath(tag) && !(ts.isJsxOpeningElement(n) && containsPaths(n.parent))) {
        const pa = attr("path");
        if (!pa && !attr("index")) return;
        path = pa ? frontPath(value(pa)) : "";
        for (const v of [...["element", "Component", "component", "render"].map((m) => value(attr(m))), child]) {
          if (!v || isRedirect(v)) continue;
          mark = true;
          take(v);
        }
        // `<LayoutRoute component={X}>`: the own wrapper draws the screen inside its layout or guard.
        if (tag !== "Route") wrapperOwn = componentOf(n.tagName as ts.Expression);
      } else if (usesNavigationNative && /\.Screen$/.test(tag)) {
        const name = frontPath(value(attr("name")));
        if (!name) return;
        path = "/" + name.replace(/^\//, "");
        mark = true;
        for (const v of [value(attr("component")), value(attr("getComponent")), child]) take(v);
      } else return;
    } else return;
    if (path === null || !mark) return;
    // Parents: objects with `children` (or nested `<Route>`s). Without a path: guards or layouts that wrap the screen.
    const wrapped: SymbolRef[] = [];
    let complete = path;
    const jumps = new Set<ts.Node>();
    let anchor: ts.Node = n;
    for (let p: ts.Node | undefined = n.parent; p && !ts.isSourceFile(p); p = p.parent) {
      // Routes in a separate constant (`const appRoutes = [...]` and then `children: appRoutes`): followed from where
      // it is used.
      if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && !jumps.has(p)) {
        jumps.add(p);
        const varName = p.name;
        const sym = checker.getSymbolAtLocation(varName);
        let use: ts.Node | undefined;
        const search = (x: ts.Node): void => {
          if (use) return;
          if (ts.isIdentifier(x) && x !== varName && checker.getSymbolAtLocation(x) === sym) use = x;
          else ts.forEachChild(x, search);
        };
        if (sym) search(p.getSourceFile());
        if (use) p = anchor = use;
        continue;
      }
      let parent: { path: string | null; element: ts.Expression | undefined } | null = null;
      if (ts.isObjectLiteralExpression(p) && p !== n) {
        const children = property(p, "children");
        if (children && children.pos <= anchor.pos && anchor.end <= children.end) {
          const pe = property(p, "path");
          parent = { path: pe ? frontPath(pe) : null, element: property(p, "element") ?? property(p, "Component") ?? property(p, "component") };
        }
      } else if (ts.isJsxElement(p) && p.openingElement !== n && isTagPath(p.openingElement.tagName.getText())) {
        const at = (k: string) => p.openingElement.attributes.properties.find((a): a is ts.JsxAttribute => ts.isJsxAttribute(a) && a.name.getText() === k);
        const v = (a: ts.JsxAttribute | undefined) => (a?.initializer && ts.isJsxExpression(a.initializer) ? a.initializer.expression : a?.initializer && ts.isStringLiteral(a.initializer) ? a.initializer : undefined);
        parent = { path: at("path") ? frontPath(v(at("path"))) : null, element: v(at("element")) ?? v(at("component")) ?? drawnChild(p) };
      }
      if (!parent) continue;
      const c = componentOf(parent.element);
      if (c) wrapped.unshift(c);
      if (parent.path !== null && !complete.startsWith("/")) complete = `${parent.path.replace(/\/$/, "")}/${complete}`;
    }
    if (wrapperOwn) wrapped.push(wrapperOwn);
    wrapped.push(...frameworks);
    out.screens.push({ package: pkg, path: normalizePath(complete || "/"), file, line: line(n), component: comp, wrappedIn: wrapped });
    // Relative route inside a component (React Router 6 descendant routes, `${path}/x` from `useRouteMatch` in 5): it
    // hangs from the route that mounts that component. Built at the end, with all the routes seen.
    const ofMatch = /^\{(path|url)\}(?:\/(.*))?$/.exec(complete);
    const container = ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n) ? ownerOf(n) : null;
    if (container && (ofMatch || !complete.startsWith("/"))) relative.push({ screen: out.screens[out.screens.length - 1]!, container: { file, symbol: container.name }, rest: ofMatch ? (ofMatch[2] ?? "") : complete, fromMatch: !!ofMatch });
    // Named route (`{ path, name: "book", component }`): it is navigated to by name.
    const nm = ts.isObjectLiteralExpression(n) ? property(n, "name") : undefined;
    if (nm && ts.isStringLiteralLike(nm)) pathsWithName.set(`${pkg}\u0000${nm.text}`, normalizePath(complete || "/"));
  };
  const relative: Array<{ screen: RawScreen; container: SymbolRef; rest: string; fromMatch: boolean }> = [];
  /** Route name → path, per package; navigations by name are resolved at the end, with all the routes seen. */
  const pathsWithName = new Map<string, string>();
  const BY_NAME = "\u0000nombre:";
  const NAVIGATES = new Set(["navigate", "push", "replace", "redirect", "navigateByUrl", "navigateTo", "goto"]);
  const navigations = (n: ts.Node, file: string, pkg: string) => {
    const add = (targets: string[], type: "navigate" | "link" | "redirect") => {
      for (let target of new Set(targets)) {
        // React Navigation navigates by screen name (`navigate("homeScreen")`): its path is `/homeScreen`.
        if (usesNavigationNative && /^[A-Za-z_][\w-]*$/.test(target)) target = "/" + target;
        const byName = target.startsWith(BY_NAME);
        if (!target.startsWith("/") && !byName) continue;
        out.navigations.push({ package: pkg, file, line: line(n), from: symbolContainer(n), path: byName ? target : normalizePath(target), type });
      }
    };
    if (ts.isCallExpression(n) && n.arguments.length) {
      const e = n.expression;
      const name = ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : null;
      if (name && NAVIGATES.has(name)) add(frontPaths(n.arguments[0]), name === "redirect" ? "redirect" : "navigate");
      if (usesNavigationNative && name && (NAVIGATES.has(name) || name === "reset") && ts.isObjectLiteralExpression(n.arguments[0]!)) {
        // `navigate({ name: "x", params })` and `reset({ index, routes: [{ name: "x" }] })`: the last named screen.
        const names: string[] = [];
        const ver = (x: ts.Node): void => {
          if (ts.isPropertyAssignment(x) && x.name.getText() === "name") names.push(...frontPaths(x.initializer));
          ts.forEachChild(x, ver);
        };
        ver(n.arguments[0]!);
        if (names.length) add([names[names.length - 1]!], name === "navigate" || name === "push" ? "navigate" : "redirect");
      } else if (name && NAVIGATES.has(name) && ts.isObjectLiteralExpression(n.arguments[0]!)) {
        // `router.push({ name: "book", params })` (vue-router and other routers with named routes).
        const nm = property(n.arguments[0], "name");
        const pa = property(n.arguments[0], "path");
        if (nm && ts.isStringLiteralLike(nm)) add([BY_NAME + nm.text], "navigate");
        else if (pa) add(frontPaths(pa), "navigate");
      }
    } else if (ts.isJsxAttribute(n) && (n.name.getText() === "to" || n.name.getText() === "href") && n.initializer) {
      const v = ts.isJsxExpression(n.initializer) ? n.initializer.expression : n.initializer;
      const tag = n.parent.parent.tagName.getText();
      if (tag !== "Route") add(frontPaths(v), /^(Navigate|Redirect)$/.test(tag) ? "redirect" : "link");
    } else if (ts.isPropertyAssignment(n) && /^(path|to|href|route)$/.test(n.name.getText()) && ts.isObjectLiteralExpression(n.parent)) {
      // Menu items declared as data (`{ path: ROUTES.home, title }`), except the route definitions themselves.
      const o = n.parent;
      if (!MARKS_SCREEN.some((m) => property(o, m)) && !property(o, "children")) add(frontPaths(n.initializer), "link");
    }
  };

  progress?.(0.5);
  // ---------- Outgoing HTTP calls: the call's shape and the functions that wrap it ----------
  const outgoingShape = (call: ts.CallExpression): OutgoingShape | null => {
    const c = call.expression;
    let url: ts.Expression | undefined;
    let base: ts.Expression | null = null;
    let method = "GET";
    let body: ts.Expression | undefined;
    let config: ts.Expression | undefined;
    // It is known what it carries: the config is written in the call (or there is none), not built elsewhere.
    let direct = true;
    let separate = false;
    let keys: string[] | undefined;
    let response: ts.TypeNode | undefined;
    // Global `fetch`, or the one the framework passes to the function (SvelteKit's `load({ fetch })`, Remix loaders).
    const fetchInjected = (d: ts.Declaration | undefined) => !!d && (ts.isBindingElement(d) || ts.isParameter(d));
    if (ts.isIdentifier(c) && c.text === "fetch" && (!resolver(c)?.declarations?.length || fetchInjected(resolver(c)?.declarations?.[0]))) {
      url = call.arguments[0];
      let init = call.arguments[1];
      // `fetch(url, { method: "POST", body } as any)`: the options also come wrapped in a cast.
      while (init && (ts.isAsExpression(init) || ts.isParenthesizedExpression(init) || ts.isSatisfiesExpression(init) || ts.isTypeAssertionExpression(init))) init = init.expression;
      direct = !init || ts.isObjectLiteralExpression(init);
      if (init && ts.isObjectLiteralExpression(init)) {
        const m = property(init, "method");
        if (m && ts.isStringLiteralLike(m)) method = m.text.toUpperCase();
        body = property(init, "body");
      }
    } else if (ts.isPropertyAccessExpression(c) && ((HTTP_METHODS as readonly string[]).includes(c.name.text) || c.name.text === "request")) {
      const cl = clientOf(c.expression);
      if (!cl || cl.type === "ofetch") return null;
      base = cl.baseURL;
      separate = !!cl.split;
      direct = !call.arguments.some((a) => ts.isSpreadElement(a));
      if (c.name.text === "request") {
        // Angular `http.request("POST", url, { body, params })`.
        if (cl.type !== "angular") return null;
        const m = call.arguments[0];
        if (!m || !ts.isStringLiteralLike(m)) return null;
        method = m.text.toUpperCase();
        url = call.arguments[1];
        config = call.arguments[2];
        body = config && ts.isObjectLiteralExpression(config) ? property(config, "body") : undefined;
      } else if (cl.type === "ky") {
        // ky: `ky.post(url, { json, searchParams })`; the body is `json` (or `body`).
        method = c.name.text.toUpperCase();
        url = call.arguments[0];
        config = call.arguments[1];
        if (config && ts.isObjectLiteralExpression(config)) body = property(config, "json") ?? property(config, "body");
        else direct = direct && !config;
        keys = ["searchParams"];
      } else {
        // axios and Angular: `m(url, body, config)` with a body, `m(url, config)` without.
        method = c.name.text.toUpperCase();
        url = call.arguments[0];
        const withBody = ["post", "put", "patch"].includes(c.name.text);
        if (withBody) body = call.arguments[1];
        config = call.arguments[withBody ? 2 : 1];
        // Angular `delete(url, { body })`.
        if (!withBody && cl.type === "angular" && config && ts.isObjectLiteralExpression(config)) body = property(config, "body");
      }
    } else if (ts.isIdentifier(c) && /^use(Lazy)?Fetch$/.test(c.text) && globalNuxt(c)) {
      // Nuxt `useFetch(url, { method, body, query, baseURL })`; the URL may come as a function (`() => \`/x/${id}\``).
      let u = call.arguments[0];
      if (u && (ts.isArrowFunction(u) || ts.isFunctionExpression(u))) u = ts.isArrowFunction(u) && !ts.isBlock(u.body) ? u.body : undefined;
      if (!u) return null;
      ({ url, method, body, config, base, direct } = fetchOptions(u, call.arguments[1], null));
      keys = ["query", "params"];
    } else if (ts.isIdentifier(c) && clientOf(c)) {
      const cl = clientOf(c)!;
      if (cl.type === "angular") return null;
      if (cl.type === "axios") {
        const cfg = call.arguments[0];
        if (!cfg || !ts.isObjectLiteralExpression(cfg)) return null;
        url = property(cfg, "url");
        const m = property(cfg, "method");
        if (m && ts.isStringLiteralLike(m)) method = m.text.toUpperCase();
        body = property(cfg, "data");
        config = cfg;
        base = cl.baseURL;
      } else {
        // `ky(url, { method, json })`, `$fetch(url, { method, body, query, baseURL })`.
        if (!call.arguments[0]) return null;
        ({ url, method, body, config, base, direct } = fetchOptions(call.arguments[0], call.arguments[1], cl.baseURL));
        if (cl.type === "ky") {
          separate = true;
          body = config && ts.isObjectLiteralExpression(config) ? (property(config, "json") ?? property(config, "body")) : undefined;
          keys = ["searchParams"];
        } else keys = ["query", "params"];
      }
    } else return null;
    // ky: `ky.get(url).json<T>()` — the generic of `.json<T>()` is the response type.
    const pj = call.parent;
    if (ts.isPropertyAccessExpression(pj) && pj.expression === call && pj.name.text === "json" && ts.isCallExpression(pj.parent) && pj.parent.typeArguments?.[0]) response = pj.parent.typeArguments[0];
    // `_method` in a POST body (Symfony, Laravel, Rails): the back serves it as that method.
    if (method === "POST" && body) method = methodOverridden(body, call) ?? method;
    return url ? { url, base, method, body, config, direct, ...(separate ? { split: separate } : {}), ...(keys ? { keys } : {}), ...(response ? { response } : {}) } : null;
  };
  /** `fetch`-style options (`$fetch`, `useFetch`, `ky(url, init)`): method, body and `baseURL` of the call. */
  const fetchOptions = (url: ts.Expression, opts: ts.Expression | undefined, base: ts.Expression | null) => {
    let init = opts;
    while (init && (ts.isAsExpression(init) || ts.isParenthesizedExpression(init) || ts.isSatisfiesExpression(init))) init = init.expression;
    let method = "GET";
    let body: ts.Expression | undefined;
    if (init && ts.isObjectLiteralExpression(init)) {
      const m = property(init, "method");
      if (m && ts.isStringLiteralLike(m)) method = m.text.toUpperCase();
      body = property(init, "body");
      base = property(init, "baseURL") ?? base;
    }
    return { url, method, body, config: init, base, direct: !init || ts.isObjectLiteralExpression(init) };
  };
  /** `{ _method: "PUT" }`, or a `FormData` the same function does `.append("_method", "PUT")` on. */
  /**
   * Side of a call from a type: its name and, if it is an object with known fields, its first-level fields. What has no
   * fields to compare stays without `shape`: `any`/`unknown`, primitives, arrays, library types (`FormData`, `Blob`,
   * `URLSearchParams`) and free-key objects (`Record<string, …>`). ¶
   */
  const typeSide = (t: ts.Type, atNode: ts.Node, name: string): CallSide => {
    const type = name.length > 80 ? `${name.slice(0, 77)}...` : name;
    const parts = (t.isUnion() ? t.types : [t]).filter((x) => !(x.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void)));
    const withoutFields = (x: ts.Type) => {
      if (x.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never | ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike | ts.TypeFlags.BooleanLike | ts.TypeFlags.BigIntLike | ts.TypeFlags.ESSymbolLike | ts.TypeFlags.TypeParameter)) return true;
      if (!(x.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection)) || checker.isArrayType(x) || checker.isTupleType(x) || checker.getIndexInfosOfType(x).length) return true;
      const s = x.aliasSymbol ?? x.getSymbol();
      const d = s?.declarations?.[0];
      // A named type declared outside the repo belongs to a library; an anonymous literal (`{ a: string }`) counts.
      return !!d && !ofRepo(d.getSourceFile()) && !s!.name.startsWith("__");
    };
    if (!parts.length || parts.some(withoutFields)) return { type };
    const shape: Shape = {};
    const optional = new Set<string>();
    const seen = new Map<string, number>();
    for (const x of parts) {
      for (const p of checker.getPropertiesOfType(x)) {
        if (p.flags & ts.SymbolFlags.Method || p.name.startsWith("__")) continue;
        const pt = checker.getTypeOfSymbolAtLocation(p, atNode);
        const text = cleanUp(checker.typeToString(pt));
        seen.set(p.name, (seen.get(p.name) ?? 0) + 1);
        if (p.flags & ts.SymbolFlags.Optional || (pt.isUnion() && pt.types.some((y) => y.flags & ts.TypeFlags.Undefined))) optional.add(p.name);
        shape[p.name] ??= /\bany\b/.test(text) || text.length > 80 ? "unknown" : text;
      }
    }
    // A field that is not in all the variants of a union may be missing.
    for (const [k, n] of seen) if (n < parts.length) optional.add(k);
    const out: Shape = {};
    for (const k of Object.keys(shape).sort(cmp).slice(0, 60)) out[optional.has(k) ? `${k}?` : k] = shape[k]!;
    return { type, shape: out };
  };
  const exprSide = (e: ts.Expression): CallSide => {
    let x = e;
    if (ts.isCallExpression(x) && x.expression.getText() === "JSON.stringify" && x.arguments[0]) x = x.arguments[0];
    const t = checker.getTypeAtLocation(x);
    return typeSide(t, x, exprNameType(x) ?? cleanUp(checker.typeToString(t)));
  };
  /** Keys of a text `a=1&b=${x}` (an `x-www-form-urlencoded` body or a URL's query), if it is one. */
  const formKeys = (text: string): Shape | null => {
    if (!/^[\w.[\]-]+=/.test(text)) return null;
    const shape: Shape = {};
    for (const m of text.matchAll(/(?:^|&)([\w.[\]-]+)=/g)) shape[m[1]!] = "string";
    return shape;
  };
  const withoutEmpty = (t: ts.Type) => (t.isUnion() ? t.types.filter((x) => !(x.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void))) : [t]);
  /**
   * What a call sends (body), passes by query (config `params`, or the URL's query) and expects (the response's generic
   * `<T>`). In a direct call (not a wrapper) without a body or `params`, it is known to send nothing: it stays with an
   * empty shape. ¶
   */
  const callFields = (call: ts.CallExpression, f: OutgoingShape): CallFields | null => {
    const c: CallFields = {};
    const withBody = ["POST", "PUT", "PATCH"].includes(f.method);
    if (f.body) {
      const t = checker.getTypeAtLocation(f.body);
      const text = ts.isStringLiteralLike(f.body) ? f.body.text : ts.isTemplateExpression(f.body) ? f.body.getText().slice(1, -1) : null;
      const form = text !== null ? formKeys(text) : null;
      if (form) c.sends = { type: "form", shape: form };
      else if (!withoutEmpty(t).length) {
        if (withBody && f.direct) c.sends = { type: "no body", shape: {} };
      } else c.sends = exprSide(f.body);
    } else if (withBody && f.direct) c.sends = { type: "no body", shape: {} };
    // `params` of the config: by its type, so a variable or a `cond ? { params } : undefined` also counts.
    const inUrl = /\?(.*)$/.exec(f.url.getText().replace(/^[`'"]|[`'"]$/g, ""))?.[1];
    const ofUrl = inUrl ? formKeys(inUrl) : null;
    let query: CallSide | null = null;
    if (f.config) {
      const tc = checker.getTypeAtLocation(f.config);
      const parts = withoutEmpty(tc);
      const keys = f.keys ?? ["params"];
      const withParams = parts.map((x) => keys.map((k) => x.getProperty(k)).find(Boolean)).filter((x): x is ts.Symbol => !!x);
      if (withParams.length) {
        const sides = withParams.map((x) => {
          const t = checker.getTypeOfSymbolAtLocation(x, f.config!);
          return typeSide(t, f.config!, cleanUp(checker.typeToString(t)));
        });
        const params = ts.isObjectLiteralExpression(f.config) ? keys.map((k) => property(f.config as ts.ObjectLiteralExpression, k)).find(Boolean) : undefined;
        const type = (params ? exprNameType(params) : null) ?? sides[0]!.type;
        if (sides.some((l) => !l.shape)) query = { type };
        else {
          const shape: Shape = {};
          for (const l of sides) for (const [k, v] of Object.entries(l.shape!)) shape[k] ??= v;
          // If some variant of the config carries no `params` (`cond ? { params } : undefined`), no field is safe.
          // (without `strictNullChecks` the `undefined` does not stay in the type: the expression's shape is also
          // looked at).
          let e: ts.Expression = f.config;
          while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e)) e = e.expression;
          const conditional = ts.isConditionalExpression(e) || (ts.isBinaryExpression(e) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(e.operatorToken.kind));
          const optional = conditional || withParams.length < (tc.isUnion() ? tc.types.length : 1);
          query = { type, shape: optional ? Object.fromEntries(Object.entries(shape).map(([k, v]) => [k.endsWith("?") ? k : `${k}?`, v])) : shape };
        }
      } else if (parts.every((x) => !(x.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)))) query = { type: "no query", shape: {} };
    } else if (f.direct) query = { type: "no query", shape: {} };
    if (ofUrl) query = { type: query?.shape && Object.keys(query.shape).length ? query.type : "query from the URL", shape: { ...(query?.shape ?? {}), ...ofUrl } };
    if (query && (query.type !== "no query" || f.method === "GET")) c.query = query;
    // The `<T>` of a wrapper that transforms it (`Envelope<T>` → `data.data`) is not the HTTP response: it is not used.
    const gen = f.direct || f.generic ? (call.typeArguments?.[0] ?? f.response) : undefined;
    if (gen) c.expects = typeSide(checker.getTypeFromTypeNode(gen), gen, cleanUp(gen.getText()));
    return c.sends || c.query || c.expects ? c : null;
  };
  const methodOverridden = (body: ts.Expression, call: ts.Node): string | null => {
    let c: ts.Expression = body;
    while (ts.isAsExpression(c) || ts.isParenthesizedExpression(c)) c = c.expression;
    const lit = (e: ts.Expression | undefined) => (e && ts.isStringLiteralLike(e) && /^(put|patch|delete)$/i.test(e.text) ? e.text.toUpperCase() : null);
    if (ts.isObjectLiteralExpression(c)) return lit(property(c, "_method"));
    if (!ts.isIdentifier(c)) return null;
    let f: ts.Node | undefined = call.parent;
    while (f && !ts.isFunctionLike(f) && !ts.isSourceFile(f)) f = f.parent;
    let m: string | null = null;
    const ver = (n: ts.Node): void => {
      if (m) return;
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && /^(append|set)$/.test(n.expression.name.text) && ts.isIdentifier(n.expression.expression) && n.expression.expression.text === (c as ts.Identifier).text) {
        const [k, v] = n.arguments;
        if (k && ts.isStringLiteralLike(k) && k.text === "_method") m = lit(v);
      }
      ts.forEachChild(n, ver);
    };
    if (f) ver(f);
    return m;
  };
  /**
   * If the expression is a parameter of a named function, that function (its declaration) and the parameter's position.
   */
  const paramOf = (e: ts.Expression): { fn: ts.Node; idx: number } | null => {
    if (!ts.isIdentifier(e)) return null;
    const d = resolver(e)?.declarations?.[0];
    if (!d || !ts.isParameter(d)) return null;
    const f = d.parent;
    const idx = f.parameters.indexOf(d);
    if (idx < 0) return null;
    const named = ts.isFunctionDeclaration(f) || ts.isMethodDeclaration(f) ? f : (ts.isArrowFunction(f) || ts.isFunctionExpression(f)) && (ts.isVariableDeclaration(f.parent) || ts.isPropertyAssignment(f.parent)) ? f.parent : null;
    return named ? { fn: named, idx } : null;
  };
  /**
   * Repo functions that wrap an HTTP call passing it the URL they receive as a parameter (`const get = (url) =>
   * client.get(url)`): the real call, with its path, is in whoever invokes them. ¶
   */
  /**
   * A repo wrapper: which argument is the URL, with what method and base. `generic`: its `<T>` reaches the HTTP client
   * as is (`get<T>(url) { return axios.get<T>(url) }`), so it is the response type; if it wraps it
   * (`axios.get<Envelope<T>>` and returns `data.data`), it is not. ¶
   */
  type Wrapper = { idx: number; method: string; base: ts.Expression | null; generic: boolean; split?: boolean | undefined };
  const wrappers = new Map<ts.Node, Wrapper>();
  const genericOwn = (call: ts.CallExpression) => {
    const g = call.typeArguments?.[0];
    const d = g && ts.isTypeReferenceNode(g) ? checker.getSymbolAtLocation(g.typeName)?.declarations?.[0] : undefined;
    return !!d && ts.isTypeParameterDeclaration(d);
  };
  const wrapperOf = (call: ts.CallExpression): Wrapper | null => {
    if (!wrappers.size) return null;
    const c = call.expression;
    const name = ts.isIdentifier(c) ? c : ts.isPropertyAccessExpression(c) ? c.name : null;
    const d = name ? resolver(name)?.declarations?.[0] : undefined;
    return d ? (wrappers.get(d) ?? null) : null;
  };
  // Passes repeat until no new wrapper appears: wrappers of wrappers (`apiGet` that calls `get`), at any depth. It ends
  // because each function is registered once. With 3 fixed passes, a call through
  // more wrappers vanished without notice (dec. 264).
  for (let turn = 0; ; turn++) {
    let fresh = 0;
    let seen = 0;
    for (const sf of sources) {
      progress?.(Math.min(0.64, 0.5 + 0.05 * Math.min(turn, 2) + (0.05 * seen++) / Math.max(1, sources.length)));
      const ver = (n: ts.Node): void => {
        if (ts.isCallExpression(n)) {
          const f = outgoingShape(n);
          const e = f ? null : wrapperOf(n);
          const url = f ? f.url : e ? n.arguments[e.idx] : undefined;
          const p = url ? paramOf(url) : null;
          if (p && !wrappers.has(p.fn)) {
            wrappers.set(p.fn, { idx: p.idx, method: f ? f.method : e!.method, base: f ? f.base : e!.base, generic: genericOwn(n) && (f ? true : e!.generic), split: f ? f.split : e!.split });
            fresh++;
          }
        }
        ts.forEachChild(n, ver);
      };
      ts.forEachChild(sf, ver);
    }
    if (!fresh) break;
  }

  progress?.(0.65);
  // ---------- File-based routes (Next, Nuxt, SvelteKit, Expo Router) ---------- The path comes from the file path:
  // each route file is a screen, a layout or an endpoint (see file-routes.ts).
  const foldersPath = routesFolders(repo);
  const exists = new Set(repo.files);
  const hay = (a: string) => exists.has(a);
  const byFilePath = new Map<string, { folder: RoutesFolder | null; r: FileRoute }>();
  for (const a of repo.files) {
    for (const c of foldersPath) {
      const r = fileRoute(c, a, hay);
      if (r) byFilePath.set(a, { folder: c, r });
    }
    if (foldersPath.some((c) => c.framework === "nuxt" && c.package === packageOf(repo, a))) {
      const r = endpointNuxt(packageOf(repo, a), a);
      if (r) byFilePath.set(a, { folder: null, r });
    }
  }
  const packagesWithPaths = new Set(foldersPath.map((c) => c.package));
  /**
   * The unnamed `export default` of a route file (`export default function () {}`, `defineEventHandler(…)`): its body.
   */
  const anonymousDefault = (st: ts.Statement): ts.Node | null => {
    if (ts.isFunctionDeclaration(st) && !st.name && st.body && ts.getModifiers(st)?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)) return st.body;
    if (!ts.isExportAssignment(st) || st.isExportEquals) return null;
    let e: ts.Expression = st.expression;
    while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
    if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return e.body;
    // `defineEventHandler(async (event) => …)`, `memo(() => …)`: the function passed.
    if (ts.isCallExpression(e)) return e.arguments.map((a) => literalFunction(a)).find(Boolean)?.body ?? null;
    return null;
  };

  // All inner functions that hooks and Providers expose, before walking: a file may use that of another already walked.
  for (const sf of sources) {
    for (const st of sf.statements) {
      if (ts.isFunctionDeclaration(st) && st.name && /^use[A-Z]/.test(st.name.text)) hookExposure(st, st.name.text);
      if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) {
          const f = ts.isIdentifier(d.name) && /^use[A-Z]/.test(d.name.text) ? literalFunction(d.initializer) : null;
          if (f) hookExposure(f, d.name.getText());
        }
      }
    }
  }
  for (const ctx of providers.keys()) contextExposure(ctx);

  // ---------- tRPC: nested routers (dec. 296) ---------- `router({ users: usersRouter, posts: router({ list:
  // publicProcedure.query(…) }) })`: each procedure is an endpoint
  // `GET` (query, subscription) or `POST` (mutation) at `<mount>/<dotted.path>`. The mount comes from
  // `createExpressMiddleware`/`createHTTPHandler` mounted with `app.use("/x", …)`, from `fetchRequestHandler({ endpoint
  // })`
  // or from the Next file (`pages/api/trpc/[trpc].ts` → `/api/trpc`); if not seen, `/trpc` (the documentation's).
  // Before there was nothing native: an extractor modeled it (dec. 286 left it out).
  interface ProcTrpc { file: string; path: string; method: "GET" | "POST"; fn: ts.ArrowFunction | ts.FunctionExpression | null; call: ts.CallExpression; name?: string }
  const procsTrpc: ProcTrpc[] = [];
  {
    const usesTrpc = sources.some((sf) => /@trpc\/server/.test(sf.text));
    const isRouter = (n: ts.Node): n is ts.CallExpression => {
      if (!ts.isCallExpression(n) || !n.arguments[0] || !ts.isObjectLiteralExpression(n.arguments[0])) return false;
      const e = n.expression;
      const name = ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : "";
      return /^(?:router|createTRPCRouter|createRouter|mergeRouters)$/.test(name) || (/Router$/.test(name) && /^create/.test(name));
    };
    const routers: ts.CallExpression[] = [];
    const nested = new Set<ts.Node>();
    if (usesTrpc) {
      for (const sf of sources) {
        const ver = (n: ts.Node): void => {
          if (isRouter(n)) routers.push(n);
          ts.forEachChild(n, ver);
        };
        ver(sf);
      }
      /** The router a value leads to: one written in place or a variable initialized with one. */
      const routerOf = (e: ts.Expression): ts.CallExpression | null => {
        const x = withoutWrapper(e);
        if (isRouter(x)) return x;
        const d = ts.isIdentifier(x) || ts.isPropertyAccessExpression(x) ? declOf(x) : undefined;
        const ini = d && ts.isVariableDeclaration(d) ? d.initializer : undefined;
        return ini && isRouter(withoutWrapper(ini)) ? (withoutWrapper(ini) as ts.CallExpression) : null;
      };
      for (const r of routers) for (const p of (r.arguments[0] as ts.ObjectLiteralExpression).properties) {
        const v = ts.isPropertyAssignment(p) ? p.initializer : ts.isShorthandPropertyAssignment(p) ? p.name : null;
        const h = v ? routerOf(v) : null;
        if (h) nested.add(h);
      }
      /** What kind of procedure an `x.input(…).query(fn)` chain is: the last link. */
      const procOf = (e: ts.Expression): { method: "GET" | "POST"; call: ts.CallExpression } | null => {
        const x = withoutWrapper(e);
        if (!ts.isCallExpression(x) || !ts.isPropertyAccessExpression(x.expression)) return null;
        const m = x.expression.name.text;
        return m === "mutation" ? { method: "POST", call: x } : m === "query" || m === "subscription" ? { method: "GET", call: x } : null;
      };
      const walk = (r: ts.CallExpression, prefix: string, seen: Set<ts.Node>) => {
        if (seen.has(r)) return;
        seen.add(r);
        for (const p of (r.arguments[0] as ts.ObjectLiteralExpression).properties) {
          const key = p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : null;
          const v = ts.isPropertyAssignment(p) ? p.initializer : ts.isShorthandPropertyAssignment(p) ? p.name : null;
          if (!key || !v) continue;
          const path = prefix ? `${prefix}.${key}` : key;
          const h = routerOf(v);
          if (h) {
            walk(h, path, new Set(seen));
            continue;
          }
          const pr = procOf(v);
          if (pr) procsTrpc.push({ file: rel(pr.call.getSourceFile()), path, method: pr.method, fn: literalFunction(withoutWrapper(pr.call.arguments[0]!)), call: pr.call });
        }
      };
      for (const r of routers) if (!nested.has(r)) walk(r, "", new Set());
    }
  }
  /** Where the tRPC router is mounted (a single mount per repo, the first one seen). */
  const mountTrpc = (() => {
    if (!procsTrpc.length) return "/trpc";
    for (const sf of sources) {
      const a = rel(sf);
      const next = /(?:^|\/)pages\/(api\/(?:[^/]+\/)*)\[[^\]]+\]\.[jt]sx?$/.exec(a) ?? /(?:^|\/)app\/(api\/(?:[^/]+\/)*)\[[^\]]+\]\/route\.[jt]sx?$/.exec(a);
      if (next && /@trpc\/server/.test(sf.text)) return `/${next[1]!.replace(/\/$/, "")}`;
      const ep = /\bendpoint\s*:\s*["'`](\/[^"'`]*)["'`]/.exec(sf.text);
      if (ep && /fetchRequestHandler/.test(sf.text)) return ep[1]!;
      const use = /\.use\(\s*["'`](\/[^"'`]*)["'`]\s*,\s*[\w.]*create(?:Express|HTTP)\w*\(/.exec(sf.text);
      if (use) return use[1]!;
    }
    return "/trpc";
  })();

  const trpcCall = trpcClient({
    checker, sources: sources.filter((sf) => !IS_TEST.test(rel(sf))), declaration, evaluate, sideOf: exprSide, textOf: (t) => cleanUp(checker.typeToString(t)),
    mount: repo.files.some((a) => /(?:^|\/)(?:pages|app)\/api\/trpc\//.test(a)) ? "/api/trpc" : mountTrpc,
  });

  let walks = 0;
  for (const sf of sources) {
    progress?.(0.65 + (0.33 * walks++) / Math.max(1, sources.length));
    const file = rel(sf);
    const pkg = packageOf(repo, file);
    const symbols: Symbol[] = [];
    const shapes = (out.shapes[pkg] ??= {});

    // Symbols, type shapes, imports and invocations.
    const invokes = new Map<string, Invocation>();
    const references = new Map<string, Reference>();
    const withoutResolver: UnresolvedCall[] = [];
    const imports = new Set<string>();
    const imported: ImportedFile[] = [];
    for (const st of sf.statements) {
      if (ts.isFunctionDeclaration(st) && st.name) {
        symbols.push({ line: line(st), name: st.name.text, type: "function", end: endOf(st) });
        if (st.body) invocationsOf(st.body, st.name.text, file, invokes, withoutResolver);
      } else if (ts.isClassDeclaration(st) && st.name) {
        symbols.push({ line: line(st), name: st.name.text, type: "class", end: endOf(st) });
        for (const m of st.members) {
          const nm = nameMember(m);
          if (!nm || !isFunctionMember(m)) continue;
          const sim = st.name.text + "." + nm;
          // The name's line, not the first decorator's: it is the one that contains the method name.
          symbols.push({ line: line(m.name!), name: sim, type: "method", end: endOf(m) });
          // Only the body: the method's decorators (`@UseGuards(...)`) are not calls of the method.
          const body = ts.isMethodDeclaration(m) ? m.body : (m as ts.PropertyDeclaration).initializer;
          if (body) invocationsOf(body, sim, file, invokes, withoutResolver);
        }
      } else if (ts.isInterfaceDeclaration(st)) symbols.push({ line: line(st), name: st.name.text, type: "interface", end: endOf(st) });
      else if (ts.isTypeAliasDeclaration(st)) symbols.push({ line: line(st), name: st.name.text, type: "type", end: endOf(st) });
      else if (ts.isEnumDeclaration(st)) symbols.push({ line: line(st), name: st.name.text, type: "enum", end: endOf(st) });
      else if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) {
          const fl = ts.isIdentifier(d.name) ? literalFunction(d.initializer) : null;
          if (fl && ts.isIdentifier(d.name)) {
            symbols.push({ line: line(st), name: d.name.text, type: "function", end: endOf(st) });
            invocationsOf(fl, d.name.text, file, invokes, withoutResolver);
          } else if (ts.isIdentifier(d.name) && d.initializer) {
            // `const api = { remove: (id) => http.delete(…) }`: each function of the object is a symbol `api.remove`.
            let o: ts.Expression = d.initializer;
            while (ts.isAsExpression(o) || ts.isSatisfiesExpression(o) || ts.isParenthesizedExpression(o)) o = o.expression;
            const fns = ts.isObjectLiteralExpression(o) ? objectFunctions(o) : [];
            // A top-level constant (`const LIMIT = 10`, `const STATES = {…}`): its uses go in `references`.
            if (!fns.length && st.declarationList.flags & ts.NodeFlags.Const) symbols.push({ line: line(st), name: d.name.text, type: "constant", end: endOf(st) });
            if (fns.length) symbols.push({ line: line(st), name: d.name.text, type: "object", end: endOf(st) });
            for (const [m, node, body] of fns) {
              const sim = `${d.name.text}.${m}`;
              symbols.push({ line: line((node as ts.PropertyAssignment).name), name: sim, type: "method", end: endOf(node) });
              invocationsOf(body, sim, file, invokes, withoutResolver);
            }
          }
        }
      }
      // CommonJS: `exports.x = function…`, `module.exports.x = (…) => …`, `module.exports = function f() {…}` and
      // `module.exports = { a() {…}, b: () => … }` are symbols with the exported name (dec. 275).
      for (const [name, fn, node] of cjsFunctions(st)) {
        symbols.push({ line: line(node), name, type: "function", end: endOf(node) });
        invocationsOf(fn, name, file, invokes, withoutResolver);
      }
      // Imports: `import … from`, `export … from`, `import x = require()`, and the literal CommonJS `require("…")`.
      const specifiers: ts.Expression[] = [];
      if ((ts.isImportDeclaration(st) || ts.isExportDeclaration(st)) && st.moduleSpecifier) specifiers.push(st.moduleSpecifier);
      if (ts.isImportEqualsDeclaration(st) && ts.isExternalModuleReference(st.moduleReference)) specifiers.push(st.moduleReference.expression);
      if (ts.isVariableStatement(st) || ts.isExpressionStatement(st)) {
        const req = (n: ts.Node): void => {
          if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "require" && n.arguments[0] && ts.isStringLiteralLike(n.arguments[0])) specifiers.push(n.arguments[0]);
          if (!ts.isFunctionLike(n)) ts.forEachChild(n, req);
        };
        req(st);
      }
      for (const spec of specifiers) {
        const d = checker.getSymbolAtLocation(spec)?.declarations?.[0];
        if (d && ts.isSourceFile(d) && ofRepo(d) && d !== sf) {
          imports.add(rel(d));
          imported.push(...importedBy(st, d, spec));
        }
        else if (!d && ts.isStringLiteralLike(spec) && isOwn(spec.text, file)) annotate(file, line(spec), "import", `import of the repo that does not resolve: \`${spec.text}\``);
      }
      const shape = shapeOf(st);
      if (shape && !(shape.name in shapes)) shapes[shape.name] = shape.shape;
    }
    // A route file with an unnamed `export default`: the symbol `default`, with what its body does.
    if (byFilePath.has(file) && !EXT_SFC.test(file)) {
      for (const st of sf.statements) {
        const body = anonymousDefault(st);
        if (!body) continue;
        symbols.push({ line: line(st), name: "default", type: "function", end: endOf(st) });
        invocationsOf(body, "default", file, invokes, withoutResolver);
      }
    }
    // Handlers written in place (`router.get("/x", async (req, res) => …)`): a symbol `GET /x` with its range and what
    // its body calls, so the endpoint has something that serves it (dec. 270).
    for (const r of serverPaths.get(file) ?? []) {
      const fn = r.handler ? literalFunction(withoutWrapper(r.handler)) : null;
      if (!fn) continue;
      let name = `${r.methods.length > 1 ? "ALL" : r.methods[0]} ${r.paths[0] || "/"}`;
      if (symbols.some((s) => s.name === name)) name = `${name} (L${line(fn)})`;
      symbols.push({ line: line(fn), name, type: "function", end: endOf(fn) });
      invocationsOf(fn, name, file, invokes, withoutResolver);
      r.synthetic = { name, line: line(fn) };
    }
    // tRPC procedures written in place: a symbol `TRPC path` with what its body calls (like dec. 270).
    for (const pr of procsTrpc) {
      if (pr.file !== file || !pr.fn) continue;
      pr.name = `${pr.method} ${mountTrpc}/${pr.path}`;
      symbols.push({ line: line(pr.fn), name: pr.name, type: "function", end: endOf(pr.fn) });
      invocationsOf(pr.fn, pr.name, file, invokes, withoutResolver);
    }
    // Syntax errors: the file was read halfway.
    for (const d of program.getSyntacticDiagnostics(sf)) {
      const l = d.start !== undefined ? sf.getLineAndCharacterOfPosition(d.start).line + 1 : 1;
      annotate(file, l, "syntax", ts.flattenDiagnosticMessageText(d.messageText, " "));
    }
    // Inner functions of a hook or a Provider that are exposed: a symbol of their own, with what they call, and the
    // owner has them.
    for (const i of internalsOf.get(file) ?? []) {
      symbols.push({ line: line(i.decl), name: i.name, type: "function", end: endOf(i.decl) });
      invocationsOf(i.body, i.name, file, invokes);
      invokes.set(`${i.owner}\u0000${file}\u0000${i.name}`, { from: i.owner, file, symbol: i.name, line: line(i.decl) });
    }
    for (const st of sf.statements) for (const [n, fromCommit] of partsOf(st)) referencesOf(n, fromCommit, file, references);
    // A single-file component is a function named after the file, spanning the whole file: it has the functions of its
    // `<script>` and does what its loose code does (`onMounted(() => load())`). So a screen
    // that draws it reaches its calls and navigations.
    if (EXT_SFC.test(file)) {
      const comp = sfcName(file);
      symbols.push({ line: 1, name: comp, type: "function", end: sf.getLineAndCharacterOfPosition(sf.getEnd()).line });
      for (const st of sf.statements) {
        const own = (ts.isFunctionDeclaration(st) && st.name) || (ts.isVariableStatement(st) && st.declarationList.declarations.some((d) => literalFunction(d.initializer)));
        if (!own && !ts.isImportDeclaration(st)) invocationsOf(st, comp, file, invokes, withoutResolver);
        if (!partsOf(st).length && !ts.isImportDeclaration(st)) referencesOf(st, comp, file, references);
      }
      // The `<script>` functions the loose code does not call are used by the template (`@click="save"`): they are also
      // its own.
      const calls = new Set([...invokes.values()].filter((i) => i.from === comp && i.file === file).map((i) => i.symbol));
      for (const f of symbols) if (f.name !== comp && !calls.has(f.name) && (f.type === "function" || f.type === "object")) invokes.set(`${comp}\u0000${file}\u0000${f.name}`, { from: comp, file, symbol: f.name, line: f.line });
      // Template navigations (outside the `<script>`): links and router calls in events.
      const original = readText(join(repo.root, file)).split("\n");
      const script = sfcScript(original.join("\n")).split("\n");
      original.forEach((l, i) => {
        if (script[i]!.trim()) return;
        const linkEntry = (path: string) => out.navigations.push({ package: pkg, file, line: i + 1, from: comp, path, type: "link" });
        for (const m of l.matchAll(/(?:^|\s)(:?to|href)\s*=\s*"\s*'?(\/[^"'\s{]*)/g)) linkEntry(normalizePath(m[2]!));
        // `:to="\`/clubs/\${c.id}\`"`: each `\${…}` is a parameter named after the last thing it uses.
        for (const m of l.matchAll(/(?:^|\s):(?:to|href)\s*=\s*"\s*`(\/[^`"]*)`/g)) linkEntry(normalizePath(m[1]!.replace(/\$\{([^}]*)\}/g, (_, e: string) => `{${e.split(/\W+/).filter(Boolean).pop() ?? "param"}}`)));
        // `:to="{ name: 'booking-payment', params }"`: by the route name.
        for (const m of l.matchAll(/(?:^|\s):(?:to|href)\s*=\s*"\s*\{[^"]*?\bname\s*:\s*'([^']+)'/g)) linkEntry(BY_NAME + m[1]!);
        for (const m of l.matchAll(/\b(?:\$?router\.(?:push|replace)|navigateTo|goto)\(\s*['"`](\/[^'"`$]*)['"`]/g)) out.navigations.push({ package: pkg, file, line: i + 1, from: comp, path: normalizePath(m[1]!), type: "navigate" });
      });
    }
    const usesPackages = packagesUses(sf, symbols, EXT_SFC.test(file) ? sfcName(file) : null, file);
    const components = fileLibrary(file) ? componentsExported(sf, file) : [];
    symbols.sort((a, b) => a.line - b.line || cmp(a.name, b.name));
    const arc: RawFile = { language: languageOf(file), path: file, symbols };
    if (components.length) arc.components = components;
    if (usesPackages.length) arc.usesPackages = usesPackages;
    if (imports.size) arc.imports = [...imports].sort(cmp);
    if (imported.length) arc.imported = joinImported(imported);
    if (invokes.size) arc.invokes = [...invokes.values()];
    const called = new Set([...invokes.values()].map((i) => `${i.from}\u0000${i.file}\u0000${i.symbol}`));
    const refs = [...references.entries()].filter(([k]) => !called.has(k)).map(([, r]) => r);
    if (refs.length) arc.references = refs.sort((a, b) => a.line - b.line || cmp(a.from, b.from) || cmp(a.file, b.file) || cmp(a.symbol, b.symbol));
    if (withoutResolver.length) arc.unresolved = withoutResolver.sort((a, b) => a.line - b.line || cmp(a.call, b.call));
    out.files.push(arc);
    byPath.set(file, arc);

    // Next.js app router: app/**/route.ts with GET/POST/… exports; the same for SvelteKit `+server.ts` and Expo Router
    // `x+api.ts`.
    const next = /(?:^|\/)app\/((?:[^/]+\/)*)route\.[cm]?[jt]sx?$/.exec(file.slice(pkg ? pkg.length + 1 : 0));
    const api = byFilePath.get(file)?.r;
    if (api?.class === "api" && (api.framework === "next-pages" || api.framework === "nuxt")) {
      // A default handler (`export default function handler(req, res)`, `defineEventHandler`): the method is set by the
      // file name (Nuxt `x.get.ts`) or compared in the code (`req.method === "POST"`, `isMethod(event, "PUT")`).
      // Without any it serves any method: GET and POST are registered, the ones a front uses.
      const text = sf.getFullText();
      const seen = new Set<string>();
      for (const m of text.matchAll(/\.method\s*[!=]==?\s*['"`](\w+)['"`]|\bisMethod\(\s*\w+\s*,\s*['"`](\w+)['"`]|\bcase\s+['"`](GET|POST|PUT|PATCH|DELETE)['"`]\s*:/gi)) seen.add((m[1] ?? m[2] ?? m[3])!.toUpperCase());
      const methods = api.method ? [api.method] : seen.size ? [...seen].filter((x) => (HTTP_METHODS as readonly string[]).includes(x.toLowerCase())) : ["GET", "POST"];
      const def = sf.statements.find((st) => ts.isExportAssignment(st) || (ts.isFunctionDeclaration(st) && !!ts.getModifiers(st)?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)));
      const decl = def && ts.isExportAssignment(def) && ts.isIdentifier(def.expression) ? declOf(def.expression) : undefined;
      const lin = decl && decl.getSourceFile() === sf ? line(decl) : def ? line(def) : 1;
      for (const method of methods) out.endpoints.push({ package: pkg, method, path: api.path, request: null, response: null, file, line: lin });
    }
    if (next || (api?.class === "api" && (api.framework === "sveltekit" || api.framework === "expo-router"))) {
      const segs = next ? next[1]!.split("/").filter((s) => s && !/^\(.*\)$/.test(s) && !s.startsWith("@")) : [];
      const path = next ? normalizePath("/" + segs.map((s) => s.replace(/^\[\[?(?:\.\.\.)?([^\]]+)\]?\]$/, "{$1}")).join("/")) : api!.path;
      for (const st of sf.statements) {
        const exported = ts.canHaveModifiers(st) && ts.getModifiers(st)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
        if (!exported) continue;
        const names: Array<[string, ts.Node]> = [];
        if (ts.isFunctionDeclaration(st) && st.name) names.push([st.name.text, st]);
        if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) names.push([d.name.text, st]);
        for (const [n, node] of names) {
          if ((HTTP_METHODS as readonly string[]).includes(n.toLowerCase()) && n === n.toUpperCase()) {
            out.endpoints.push({ package: pkg, method: n, path, request: null, response: null, file, line: line(node) });
          }
        }
      }
    }

    const clients = grpcClients(sf);
    const visit = (n: ts.Node): void => {
      if (ts.isClassDeclaration(n)) nest(n);
      configNest(n, file, pkg);
      messages(n, file);
      entries(n, file, pkg, clients);
      if (ts.isTemplateExpression(n)) sqlUnread(n);
      if (ts.isTaggedTemplateExpression(n)) {
        if (usesKysely && ts.isIdentifier(n.tag) && n.tag.text === "sql" && moduleOf(n.tag) === "kysely") sqlRaw(n);
        else sqlTagged(n);
      }
      if ((usesRouter || usesNavigationNative) && (/\.[cm]?[jt]sx?$/.test(file) || EXT_SFC.test(file))) {
        screens(n, file, pkg);
        navigations(n, file, pkg);
      } else if (packagesWithPaths.has(pkg) && (/\.[cm]?[jt]sx?$/.test(file) || EXT_SFC.test(file))) navigations(n, file, pkg);
      if (ts.isCallExpression(n)) {
        if (!pathRegistrations.has(n)) outgoing(n) || prisma(n) || (usesKysely && kysely(n)) || data(n);
      } else if (ts.isPropertyAccessExpression(n)) trpcOutgoing(n);
      ts.forEachChild(n, visit);
    };

    // A repo decorator that, inside, applies a Nest route one. The path comes from the literal or the argument it
    // receives.
    const pathWrapped = (d: ts.Decorator): { method: string; path: string | null } | null => {
      const call = ts.isCallExpression(d.expression) ? d.expression : null;
      const id = call ? call.expression : d.expression;
      if (!ts.isIdentifier(id) || Object.hasOwn(DECORATORS_NEST, id.text)) return null;
      const decl = declOf(id);
      if (!decl || !ofRepo(decl.getSourceFile())) return null;
      const fn = ts.isFunctionDeclaration(decl) ? decl : ts.isVariableDeclaration(decl) ? literalFunction(decl.initializer) : null;
      if (!fn?.body) return null;
      let r: { method: string; path: string | null } | null = null;
      const ver = (n: ts.Node): void => {
        if (r) return;
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && Object.hasOwn(DECORATORS_NEST, n.expression.text)) {
          const a = n.arguments[0];
          let path: string | null = null;
          if (a && ts.isStringLiteralLike(a)) path = a.text;
          else if (a && ts.isIdentifier(a) && call) {
            const i = fn.parameters.findIndex((p) => ts.isIdentifier(p.name) && p.name.text === a.text);
            const arg = i >= 0 ? call.arguments[i] : undefined;
            if (arg && ts.isStringLiteralLike(arg)) path = arg.text;
          }
          r = { method: DECORATORS_NEST[n.expression.text]!, path };
          return;
        }
        ts.forEachChild(n, ver);
      };
      ver(fn.body);
      return r;
    };

    // NestJS: @Controller("x") + @Get("y"). The final path (global prefix, version, RouterModule) is built at the end,
    // once `setGlobalPrefix`, `enableVersioning` and the modules of all files have been read (dec. 271).
    const nest = (c: ts.ClassDeclaration) => {
      const ctrl = decorator(c, "Controller");
      if (!ctrl) return;
      const a0 = ts.isCallExpression(ctrl) ? ctrl.arguments[0] : undefined;
      const options = a0 && ts.isObjectLiteralExpression(withoutWrapper(a0)) ? (withoutWrapper(a0) as ts.ObjectLiteralExpression) : null;
      const prefixes = nestPaths(options ? property(options, "path") : a0, file, line(c));
      const versionCtrl = options ? nestVersions(property(options, "version")) : null;
      for (const m of c.members) {
        if (!ts.isMethodDeclaration(m)) continue;
        const paths: Array<{ method: string; paths: string[] }> = [];
        for (const [name, method] of Object.entries(DECORATORS_NEST)) {
          const d = decorator(m, name);
          if (d) paths.push({ method, paths: nestPaths(ts.isCallExpression(d) ? d.arguments[0] : undefined, file, line(m)) });
        }
        // Own decorators that wrap a Nest one: `MyPost = (p) => applyDecorators(Post(p), HttpCode(200))`.
        for (const d of ts.getDecorators(m) ?? []) {
          const r = pathWrapped(d);
          if (r) paths.push({ method: r.method, paths: [r.path ?? ""] });
        }
        const v = decorator(m, "Version");
        const versions = (v && ts.isCallExpression(v) ? nestVersions(v.arguments[0]) : null) ?? versionCtrl;
        // The body arrives through `@Body()` or an own decorator that wraps it (`@FormBody()`, `@JsonBody()`).
        const body = m.parameters.find((p) => (ts.getDecorators(p) ?? []).some((d) => /Body$/.test(nameDecorator(d))));
        const request = paths.length ? nameType(body?.type) : null;
        const response = paths.length ? returnType(m, shapes) : null;
        const query = paths.length ? queryType(m, shapes) : null;
        for (const r of paths) {
          for (const method of r.method === "ALL" ? ["GET", "POST", "PUT", "PATCH", "DELETE"] : [r.method]) {
            for (const pre of prefixes) for (const path of r.paths) nestPending.push({ package: pkg, method, path: `/${pre}/${path}`, versions, class: c, request, response, query, file, line: line(m) });
          }
        }
      }
    };

    // Outgoing: fetch(url, init), axios.m(url, body), axios(config), instance.m(url, body), and the repo functions that
    // wrap any of those passing it the URL they receive.
    const emit = (call: ts.CallExpression, f: OutgoingShape): boolean => {
      let parts = evaluate(f.url);
      const first = parts[0];
      const absolute = first && "lit" in first && /^https?:\/\//.test(first.lit);
      // ky puts a slash between `prefixUrl` and the URL; double slashes are normalized.
      if (f.base && !absolute) parts = [...evaluate(f.base), ...(f.split ? [{ lit: "/" }] : []), ...parts];
      // A URL that cannot be analyzed is still an HTTP call: it stays without a path, so it is visible that something
      // is missing.
      const u = analyzeUrl(parts) ?? { base: "dynamic" as const, host: null, path: null, text: cleanUrl(f.url.getText().replace(/\s+/g, " ")).slice(0, 80) };
      const fields = callFields(call, f);
      const rawCall: RawCall = { package: pkg, file, line: line(call), method: f.method, url: u, data: f.body ? exprNameType(f.body) : null, ...(fields ? { fields } : {}) };
      out.calls.push(rawCall);
      return true;
    };
    const trpcOutgoing = (n: ts.Node): boolean => {
      const t = trpcCall(n), u = t && analyzeUrl(t.url);
      if (!t || !u) return false;
      out.calls.push({ package: pkg, file, line: line(n), method: t.method, url: u, data: null, fields: t.fields });
      return true;
    };
    const outgoing = (call: ts.CallExpression): boolean => {
      if (trpcOutgoing(call)) return true;
      const f = outgoingShape(call);
      if (f) {
        // The URL is a parameter of the function that contains the call: the real call is the invoker's.
        if (paramOf(f.url)) return true;
        return emit(call, f);
      }
      const e = wrapperOf(call);
      if (!e) return false;
      const url = call.arguments[e.idx];
      if (!url || paramOf(url)) return !!url;
      return emit(call, { url, base: e.base, method: e.method, generic: e.generic, split: e.split });
    };

    // Prisma: x.<model>.<op>(…)
    const prisma = (call: ts.CallExpression): boolean => {
      const c = call.expression;
      if (!ts.isPropertyAccessExpression(c) || !ts.isPropertyAccessExpression(c.expression)) return false;
      const op = c.name.text;
      const model = prismaModels.get(c.expression.name.text);
      if (!model) return false;
      const verb: TableAccess["verb"] | null = OPS_PRISMA_WRITE.has(op) ? "writes_to" : OPS_PRISMA_READ.has(op) ? "reads_from" : null;
      if (!verb) return false;
      // Columns: the keys of `where`, `data`, `select`, `orderBy`, `create`/`update` of the argument (dec. 276).
      const o = call.arguments[0] && ts.isObjectLiteralExpression(withoutWrapper(call.arguments[0])) ? (withoutWrapper(call.arguments[0]) as ts.ObjectLiteralExpression) : null;
      const xs = o ? ["where", "data", "select", "orderBy", "create", "update", "by", "_sum", "_avg", "_min", "_max"].flatMap((k) => objectColumns(property(o, k), true)) : [];
      const cs = unique(xs);
      out.tables.push({ package: pkg, file, line: line(call), model, verb, ...(cs.length ? { columns: cs } : {}) });
      return true;
    };

    // The other accesses: TypeORM, Sequelize, Mongoose, Drizzle, Knex and hand-written SQL (dec. 276).
    const data = (call: ts.CallExpression): boolean => {
      const xs = accessesOf(call);
      for (const a of xs) {
        out.tables.push({ package: pkg, file, line: line(call), model: a.model, verb: a.verb, ...(a.columns ? { columns: a.columns } : {}) });
        if (a.table && !out.models.some((m) => m.package === pkg && m.name === a.model)) out.models.push({ package: pkg, name: a.model, table: a.table, file, line: line(call) });
      }
      return xs.length > 0;
    };
    // SQL in a tagged template that is not Kysely's (`sql\`…\``, `prisma.$queryRaw\`…\``, `db.query\`…\``): only if the
    // text is an SQL statement.
    const sqlTagged = (t: ts.TaggedTemplateExpression) => {
      const name = ts.isIdentifier(t.tag) ? t.tag.text : ts.isPropertyAccessExpression(t.tag) ? t.tag.name.text : "";
      if (!/^(sql|SQL|\$queryRaw|\$executeRaw|query|execute|unsafe)$/.test(name)) return;
      const tpl = t.template;
      const text = ts.isNoSubstitutionTemplateLiteral(tpl) ? tpl.text : [tpl.head.text, ...tpl.templateSpans.map((x) => x.literal.text)].join(" ? ");
      if (!/^\s*\(?\s*(select|insert|update|delete|with|replace|merge)\b/i.test(text)) return;
      const base = line(tpl);
      for (const c of sqlConsts(text)) repoConsts.add(c);
      for (const a of sqlTables(text)) {
        const cs = sqlColumns(text, a.table, a.verb);
        ofSql.add(out.tables[out.tables.push({ package: pkg, file, line: base + a.hops, model: a.table, verb: a.verb, ...(cs.length ? { columns: cs } : {}) }) - 1]!);
      }
    };

    /**
     * Columns of a Kysely query for its table (`"table as t"`): `.select(["t.a", "b"])`, `.where("c", "=", x)`, `.set({
     * … })`, `.values({ … })`, `.orderBy("d")`. A column qualified with another alias belongs to another table; an
     * unqualified one counts only if the query has a single table (dec. 276). ¶
     */
    const kyselyColumns = (call: ts.CallExpression, text: string): { columns?: string[] } => {
      const [table, alias] = text.trim().split(/\s+as\s+/i).map((x) => x.trim());
      const own = new Set([table!.split(".").pop()!, ...(alias ? [alias] : [])]);
      const chain = [...links(call), ...previous(call)];
      const withJoin = chain.some((x) => /Join$/.test(x.name)) || /Join$/.test((call.expression as ts.PropertyAccessExpression).name.text);
      const xs: string[] = [];
      const ref = (t: string) => {
        const clean = t.split(/\s+as\s+/i)[0]!.trim();
        const [q, col] = clean.includes(".") ? [clean.slice(0, clean.lastIndexOf(".")), clean.slice(clean.lastIndexOf(".") + 1)] : [null, clean];
        if (col !== "*" && (q ? own.has(q) : !withJoin)) xs.push(col!);
      };
      for (const x of chain) {
        if (/^(select|where|orWhere|whereRef|orderBy|groupBy|returning|having)$/.test(x.name)) {
          for (const y of x.args) {
            const v = withoutWrapper(y);
            if (ts.isStringLiteralLike(v)) ref(v.text);
            else if (ts.isArrayLiteralExpression(v)) for (const z of v.elements) if (ts.isStringLiteralLike(z)) ref(z.text);
            if (x.name !== "select") break;
          }
        }
        if (/^(set|values)$/.test(x.name)) xs.push(...objectColumns(x.args[0]));
      }
      const u = unique(xs);
      return u.length ? { columns: u } : {};
    };
    /** The names a parameter can take when its type lists them: `(table: "club" | "country") => db.selectFrom(table)`. */
    const listedNames = (id: ts.Identifier): string[] => {
      for (let f: ts.Node | undefined = id.parent; f; f = f.parent) {
        if (!ts.isFunctionLike(f)) continue;
        const p = f.parameters.find((x) => ts.isIdentifier(x.name) && x.name.text === id.text);
        if (!p) continue;
        return (p.type && literalsOf(p.type)) ?? [];
      }
      return [];
    };
    /** The literals of a type (`"club" | "country"`, or an alias of that); `null` if it has anything else, such as `string` or `keyof DB`. */
    const literalsOf = (t: ts.TypeNode, depth = 0): string[] | null => {
      if (ts.isParenthesizedTypeNode(t)) return literalsOf(t.type, depth);
      if (ts.isLiteralTypeNode(t)) return ts.isStringLiteral(t.literal) ? [t.literal.text] : null;
      if (ts.isUnionTypeNode(t)) {
        const xs = t.types.map((x) => literalsOf(x, depth));
        return xs.every((x) => x !== null) ? (xs as string[][]).flat() : null;
      }
      const d = ts.isTypeReferenceNode(t) && ts.isIdentifier(t.typeName) && depth < 3 ? declOf(t.typeName) : undefined;
      return d && ts.isTypeAliasDeclaration(d) ? literalsOf(d.type, depth + 1) : null;
    };
    /**
     * The tables an expression names: a literal, a constant that holds one, a parameter whose type lists them or a ternary of
     * those. `null` if it is only known when it runs; empty if it is not a name (a subquery, a callback).
     */
    const namesOf = (e: ts.Expression, depth = 0): string[] | null => {
      const l = withoutWrapper(e);
      if (ts.isStringLiteralLike(l)) return [l.text];
      if (ts.isConditionalExpression(l)) {
        const a = namesOf(l.whenTrue, depth), b = namesOf(l.whenFalse, depth);
        return a && b ? [...a, ...b] : null;
      }
      if (ts.isTemplateExpression(l)) return null;
      // `TABLES[kind]`: every table the constant holds.
      if (ts.isElementAccessExpression(l)) {
        const d = declOf(l.expression), ini = d && ts.isVariableDeclaration(d) && d.initializer ? withoutWrapper(d.initializer) : undefined;
        const xs = ini && ts.isObjectLiteralExpression(ini) ? ini.properties.map((p) => (ts.isPropertyAssignment(p) ? namesOf(p.initializer, depth + 1) : null)) : [null];
        return xs.every((x) => x !== null) ? (xs as string[][]).flat() : null;
      }
      if (!ts.isIdentifier(l) && !ts.isPropertyAccessExpression(l)) return [];
      const d = declOf(l);
      const ini = d && (ts.isVariableDeclaration(d) || ts.isPropertyAssignment(d) || ts.isPropertyDeclaration(d)) ? d.initializer : undefined;
      if (ini && depth < 3) return namesOf(ini, depth + 1);
      const listed = ts.isIdentifier(l) ? listedNames(l) : [];
      return listed.length ? listed : null;
    };
    /**
     * `private insert(table: string, …)`: who calls it says the table, so the access is that of the line that calls. True if that
     * says it all: nobody outside the file can call it and every call names its table.
     */
    const fromCallers = (e: ts.Expression, verb: "reads_from" | "writes_to"): boolean => {
      const id = withoutWrapper(e), p = ts.isIdentifier(id) ? declOf(id) : undefined;
      if (!p || !ts.isParameter(p) || p.dotDotDotToken || !ts.isFunctionLike(p.parent)) return false;
      const fn = p.parent, at = fn.parameters.indexOf(p);
      const owner: ts.Node = ts.isArrowFunction(fn) || ts.isFunctionExpression(fn) ? fn.parent : fn;
      const name = (ts.isMethodDeclaration(owner) || ts.isFunctionDeclaration(owner) || ts.isVariableDeclaration(owner) || ts.isPropertyDeclaration(owner)) && owner.name && (ts.isIdentifier(owner.name) || ts.isPrivateIdentifier(owner.name)) ? owner.name : null;
      if (!name) return false;
      const has = (n: ts.Node, k: ts.SyntaxKind) => ts.canHaveModifiers(n) && !!ts.getModifiers(n)?.some((m) => m.kind === k);
      const statement = ts.isVariableDeclaration(owner) ? owner.parent.parent : owner;
      let all = ts.isMethodDeclaration(owner) || ts.isPropertyDeclaration(owner) ? ts.isPrivateIdentifier(name) || has(owner, ts.SyntaxKind.PrivateKeyword) : !has(statement, ts.SyntaxKind.ExportKeyword);
      let calls = 0;
      const look = (n: ts.Node): void => {
        if (ts.isCallExpression(n) && declOf(n.expression) === owner) {
          calls++;
          const names = n.arguments[at] ? namesOf(n.arguments[at]!) : null;
          if (!names?.length) all = false;
          for (const m of names ?? []) if (/^\w+$/.test(m)) out.tables.push({ package: pkg, file, line: line(n), model: m, verb });
        }
        ts.forEachChild(n, look);
      };
      look(sf);
      return all && calls > 0;
    };
    const unread = (n: ts.Node, e: ts.Expression, verb: "reads_from" | "writes_to") => {
      if (fromCallers(e, verb)) return;
      const at = line(n), xs = (out.unreadTables ??= []);
      if (!xs.some((u) => u.file === file && u.line === at)) xs.push({ package: pkg, file, line: at });
    };
    /** SQL whose table is a `${…}`: `` `SELECT … FROM ${table}` ``. A fragment with its own SQL is not a name. */
    const sqlUnread = (t: ts.TemplateExpression) => {
      let before = t.head.text;
      for (const s of t.templateSpans) {
        if (/^\s*\(?\s*(?:(?:select|with)\b[\s\S]*\b(?:from|join)|insert\s+into|replace\s+into|delete\s+from|(?:insert|update|delete|merge)\b[\s\S]*\b(?:from|join|into)|update)\s+[`"[]?$/i.test(before) && (!/^\s*\(?\s*update\s+[`"[]?$/i.test(before) || /^[`"\]]?\s+(?:\w+\s+)?set\b/i.test(s.literal.text))) {
          // `sql.table(name)`, `sql.raw(name)`, `Prisma.raw(name)`: the name is the argument.
          // In a tagged template it is the only way to write one: anything else is another piece of SQL or a value.
          const tag = ts.isTaggedTemplateExpression(t.parent) ? t.parent.tag.getText(sf) : null;
          const call = ts.isCallExpression(s.expression) ? s.expression : null, callee = call?.expression.getText(sf) ?? "";
          const wrapped = call?.arguments.length === 1 && (/(?:^|\.)(?:table|ref|raw|id|identifier|unsafe)$/.test(callee) || callee === tag);
          if (!wrapped && (tag !== null || call)) {
            before += " ? " + s.literal.text;
            continue;
          }
          const e = wrapped ? call!.arguments[0]! : s.expression;
          const names = namesOf(e) ?? [];
          const verb = /\b(?:into|update|delete\s+from)\s+[`"[]?$/i.test(before) ? "writes_to" : "reads_from";
          for (const n of names.map((x) => x.split(".").pop()!)) if (/^\w+$/.test(n) && !out.tables.some((t) => t.file === file && t.model === n && t.verb === verb)) out.tables.push({ package: pkg, file, line: line(s.expression), model: n, verb });
          const d = declOf(s.expression), ini = d && ts.isVariableDeclaration(d) ? d.initializer : undefined;
          const fragment = ts.isTaggedTemplateExpression(s.expression) || (!!ini && (ts.isTaggedTemplateExpression(ini) || ts.isTemplateExpression(ini)));
          if (!fragment && !names.length) unread(s.expression, e, verb);
        }
        before += " ? " + s.literal.text;
      }
    };
    // Kysely: db.selectFrom("table as t"), .insertInto("table"), .innerJoin("other as o", …), with what `namesOf` reads.
    const kysely = (call: ts.CallExpression): boolean => {
      const c = call.expression;
      if (!ts.isPropertyAccessExpression(c) || !Object.hasOwn(OPS_KYSELY, c.name.text)) return false;
      const arg = call.arguments[0];
      const literals = arg && ts.isArrayLiteralExpression(arg) ? arg.elements : arg ? [arg] : [];
      let some = false;
      for (const text of literals.flatMap((l) => namesOf(l) ?? (unread(l, l, OPS_KYSELY[c.name.text]!), []))) {
        const table = text.trim().split(/\s+as\s+/i)[0]!.split(".").pop()!;
        if (!/^\w+$/.test(table)) continue;
        out.tables.push({ package: pkg, file, line: line(call), model: table, verb: OPS_KYSELY[c.name.text]!, ...kyselyColumns(call, text) });
        some = true;
      }
      return some;
    };

    // Kysely: sql`UPDATE user SET …` → tables by the SQL text (`${…}` substitutions contribute no names).
    const sqlRaw = (t: ts.TaggedTemplateExpression) => {
      if (!ts.isIdentifier(t.tag) || t.tag.text !== "sql" || moduleOf(t.tag) !== "kysely") return;
      const tpl = t.template;
      const text = ts.isNoSubstitutionTemplateLiteral(tpl) ? tpl.text : [tpl.head.text, ...tpl.templateSpans.map((x) => x.literal.text)].join(" ? ");
      const base = line(tpl);
      for (const c of sqlConsts(text)) repoConsts.add(c);
      for (const a of sqlTables(text)) {
        const cs = sqlColumns(text, a.table, a.verb);
        ofSql.add(out.tables[out.tables.push({ package: pkg, file, line: base + a.hops, model: a.table, verb: a.verb, ...(cs.length ? { columns: cs } : {}) }) - 1]!);
      }
      // Shared fragments: `${BASE_FROM}` → the constant is another sql`…`; its tables go to the line where it is used.
      const fragments = (tp: ts.TemplateLiteral, l: number | null, depth: number) => {
        if (ts.isNoSubstitutionTemplateLiteral(tp) || depth > 3) return;
        for (const sp of tp.templateSpans) {
          const d = declOf(sp.expression);
          const ini = d && (ts.isVariableDeclaration(d) || ts.isPropertyAssignment(d)) ? d.initializer : undefined;
          if (!ini || !ts.isTaggedTemplateExpression(ini) || !ts.isIdentifier(ini.tag) || ini.tag.text !== "sql") continue;
          const t2 = ini.template;
          const txt = ts.isNoSubstitutionTemplateLiteral(t2) ? t2.text : [t2.head.text, ...t2.templateSpans.map((x) => x.literal.text)].join(" ? ");
          const where = l ?? line(sp.expression);
          for (const c of sqlConsts(txt)) repoConsts.add(c);
          for (const a of sqlTables(txt)) {
            const cs = sqlColumns(txt, a.table, a.verb);
            ofSql.add(out.tables[out.tables.push({ package: pkg, file, line: where, model: a.table, verb: a.verb, ...(cs.length ? { columns: cs } : {}) }) - 1]!);
          }
          fragments(t2, where, depth + 1);
        }
      };
      fragments(tpl, null, 0);
    };

    // TypeORM: @Entity("tabla") class X
    for (const st of sf.statements) {
      if (!ts.isClassDeclaration(st) || !st.name) continue;
      const entity = decorator(st, "Entity");
      if (!entity) continue;
      // Columns with another physical name: accesses name the property, the table has the column (dec. 295).
      const columns: Record<string, string> = {};
      for (const m of st.members) {
        if (!ts.isPropertyDeclaration(m) || !m.name || !ts.isIdentifier(m.name)) continue;
        for (const d of ["Column", "PrimaryColumn", "PrimaryGeneratedColumn", "CreateDateColumn", "UpdateDateColumn", "DeleteDateColumn", "JoinColumn"]) {
          const c = decorator(m, d);
          const op = c && ts.isCallExpression(c) ? c.arguments.find(ts.isObjectLiteralExpression) : undefined;
          const nom = op?.properties.find((p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === "name");
          if (nom && ts.isStringLiteralLike(nom.initializer)) columns[m.name.text] = nom.initializer.text;
        }
      }
      out.models.push({ package: pkg, name: st.name.text, table: argText(entity), file, line: line(st), ...(Object.keys(columns).length ? { columns } : {}) });
    }

    ts.forEachChild(sf, visit);
  }

  // NestJS endpoints: `/<global prefix>/<version>/<RouterModule path>/<controller>/<method>`, as Nest builds them.
  for (const e of nestPending) {
    const g = globalNest.get(e.package);
    const v = versionedNest.get(e.package);
    const modules = controllerModule.get(e.class) ?? [];
    const pathsModule = [...new Set(modules.map((m) => modulePath.get(m) ?? ""))];
    const versions = v?.uri ? (e.versions ?? v.default ?? []) : [];
    for (const rm of pathsModule.length ? pathsModule : [""]) {
      const local = normalizePath(`${rm}/${e.path}`);
      const excluded = !!g?.exclude.some((x) => (x.method === null || x.method === e.method) && (normalizePath(x.path) === local || (/\(\.\*\)$|\*$/.test(x.path) && local.startsWith(normalizePath(x.path.replace(/\/?(\(\.\*\)|\*)$/, ""))))));
      const global = g && !excluded ? g.prefix : "";
      for (const ver of versions.length ? versions : [null]) {
        const path = normalizePath(`/${global}/${ver === null ? "" : `${v!.prefix}${ver}`}/${local}`);
        out.endpoints.push({ package: e.package, method: e.method, path, request: e.request, response: e.response, query: e.query, file: e.file, line: e.line });
      }
    }
  }
  for (const pr of procsTrpc) {
    const path = normalizePath(`${mountTrpc}/${pr.path}`);
    if (out.endpoints.some((e) => e.method === pr.method && e.path === path)) continue;
    out.endpoints.push({ package: packageOf(repo, pr.file), method: pr.method, path, request: null, response: null, file: pr.file, line: pr.fn ? line(pr.fn) : line(pr.call) });
  }
  // Express, Fastify, Koa and Hono endpoints: each route with each prefix its instance is mounted with. The evidence is
  // the handler: the synthetic symbol of the one written in place, or the declared one (with `declared` in the
  // registration).
  for (const [file, rs] of serverPaths) {
    const pkg = packageOf(repo, file);
    for (const r of rs) {
      let evFile = file;
      let evLine = line(r.call);
      let fn: ts.SignatureDeclaration | null = null;
      if (r.synthetic) {
        evLine = r.synthetic.line;
        fn = literalFunction(withoutWrapper(r.handler!));
      } else if (r.handler && (ts.isIdentifier(r.handler) || ts.isPropertyAccessExpression(r.handler))) {
        const d = declOf(r.handler);
        const ds = d ? targets(d) : [];
        const sim = ds.length === 1 ? byPath.get(ds[0]!.file)?.symbols.find((x) => x.name === ds[0]!.symbol) : undefined;
        if (sim) {
          evFile = ds[0]!.file;
          evLine = sim.line;
        }
        fn = d ? declFn(d) : null;
      }
      let request: string | null = null;
      let response: string | null = null;
      if (r.framework === "fastify") {
        const gen = r.call.typeArguments?.[0];
        if (gen && ts.isTypeLiteralNode(gen)) {
          for (const mem of gen.members) {
            if (!ts.isPropertySignature(mem) || !mem.name) continue;
            const k = mem.name.getText();
            if (k === "Body") request = nameType(mem.type);
            if (k === "Reply") response = nameType(mem.type);
          }
        }
      } else if (r.framework === "express" && fn) {
        const [req, res] = fn.parameters;
        const reqT = req?.type && ts.isTypeReferenceNode(req.type) ? req.type.typeArguments : undefined;
        const resT = res?.type && ts.isTypeReferenceNode(res.type) ? res.type.typeArguments : undefined;
        request = nameType(reqT?.[2]);
        response = nameType(resT?.[0]) ?? nameType(reqT?.[1]);
      }
      const declared = evFile !== file || evLine !== line(r.call) ? { declared: { file, line: line(r.call) } } : {};
      const views = new Set<string>();
      for (const pre of prefixesOf(r.inst)) {
        for (const path of r.paths) {
          const complete = normalizePath(`${pre}/${path}`);
          for (const method of r.methods) {
            if (views.has(`${method} ${complete}`)) continue;
            views.add(`${method} ${complete}`);
            out.endpoints.push({ package: pkg, method, path: complete, request, response, file: evFile, line: evLine, ...declared });
          }
        }
      }
    }
  }
  // A router created to be mounted that nobody in the repo mounts: its routes come out without the prefix it receives
  // outside.
  for (const [inst, where] of forMount) {
    const withPaths = [...serverPaths.values()].some((rs) => rs.some((r) => r.inst === inst));
    if (withPaths && !mounts.some((m) => m.child === inst)) annotate(where.file, where.line, "prefix", "router never mounted in the repo: its routes are published without the prefix it gets where it is mounted");
  }

  for (const p of publications) {
    const arc = byPath.get(p.file);
    for (const t of subscriptions.get(p.key) ?? []) {
      if (!arc || (t.file === p.file && t.symbol === p.from)) continue;
      const inv = (arc.invokes ??= []);
      if (!inv.some((i) => i.via && i.from === p.from && i.file === t.file && i.symbol === t.symbol)) inv.push({ from: p.from, file: t.file, symbol: t.symbol, line: p.line, via: p.text });
    }
  }
  // Entries: a repeatable job belongs to whoever subscribes to its key; each entry stays on the line of the method that
  // runs it (with a single one) or on the one that declares it.
  for (const p of scheduled) {
    const k = p.keys.find((c) => subscriptions.has(c.key) || defined.has(c.key));
    if (!k) continue;
    const ds = [...new Map((subscriptions.get(k.key) ?? defined.get(k.key)!).map((d) => [`${d.file}#${d.symbol}`, d])).values()];
    entriesPending.push({ method: "CRON", file: p.file, line: p.line, targets: ds, schedule: p.schedule, name: nameMessage(k) });
  }
  const cronPaths = new Set<string>();
  for (const e of entriesPending.sort((a, b) => cmp(a.file, b.file) || a.line - b.line)) {
    const one = e.targets.length === 1 ? e.targets[0]! : undefined;
    const sim = one ? byPath.get(one.file)?.symbols.find((x) => x.name === one.symbol) : undefined;
    const [file, lin] = one && sim ? [one.file, sim.line] : [e.file, e.line];
    const pkg = packageOf(repo, file);
    let path = e.path;
    if (!path) {
      const contains = byPath.get(e.file)?.symbols.filter((x) => x.type !== "class" && x.line <= e.line && (x.end ?? x.line) >= e.line).pop()?.name;
      const base = cronPath(e.name ?? sim?.name ?? contains ?? e.file.split("/").pop()!.replace(/\.[^.]+$/, ""));
      path = base;
      for (let i = 2; cronPaths.has(`${pkg}\u0000${path}`); i++) path = `${base}-${i}`;
      cronPaths.add(`${pkg}\u0000${path}`);
    }
    out.endpoints.push({ package: pkg, method: e.method, path, request: e.request ?? null, response: e.response ?? null, file, line: lin, ...(e.schedule ? { schedule: e.schedule } : {}), ...(e.proto ? { proto: e.proto } : {}) });
    // The rpc's messages, as shapes: `contract_of` shows them.
    for (const t of [e.request, e.response]) {
      const n = t?.replace(/^stream /, "");
      if (n && protos.messages[n]) (out.shapes[pkg] ??= {})[n] ??= protos.messages[n]!;
    }
  }
  // What each route receives and returns (dec. 370), once the shapes of every file are in.
  out.rules = {};
  out.routeContracts = readContracts({ checker, sources: sources.filter((sf) => !IS_TEST.test(rel(sf))), rel, line, packageOf: (f) => packageOf(repo, f), ofRepo, shapes: out.shapes, rules: out.rules });
  // Contract events: those of unambiguous form, and doubtful ones only if the same key is published and consumed in the
  // repo.
  const publishedVersions = new Set(seenMessages.filter((m) => m.direction === "publishes").map((m) => m.key));
  const consumed = new Set(seenMessages.filter((m) => m.direction === "consumes").map((m) => m.key));
  out.events = seenMessages
    // A key that is not a string (a variable, a symbol) only counts if it is seen on both sides: alone, it could be any argument.
    .filter((m) => (m.strong && m.key.startsWith("s:")) || (publishedVersions.has(m.key) && consumed.has(m.key)))
    .map((m) => ({ package: packageOf(repo, m.file), file: m.file, line: m.line, name: m.name, direction: m.direction }));
  // File-based screens: their component is the file's `export default` (or the file, if `.vue`/`.svelte`), and they are
  // wrapped by the layouts of their folder and those above.
  const sfOf = new Map(sources.map((sf) => [rel(sf), sf]));
  const fileComponent = (file: string): { ref: SymbolRef; line: number } | null => {
    if (EXT_SFC.test(file)) return byPath.has(file) ? { ref: { file, symbol: sfcName(file) }, line: 1 } : null;
    const sf = sfOf.get(file);
    const mod = sf && checker.getSymbolAtLocation(sf);
    const exp = mod && checker.getExportsOfModule(mod).find((x) => x.name === "default");
    const d = real(exp)?.declarations?.[0];
    if (!sf || !d) return null;
    if (byPath.get(file)?.symbols.some((x) => x.name === "default") && (ts.isExportAssignment(d) ? !ts.isIdentifier(d.expression) : ts.isFunctionDeclaration(d) && !d.name)) {
      return { ref: { file, symbol: "default" }, line: line(d) };
    }
    const dd = ts.isExportAssignment(d) && ts.isIdentifier(d.expression) ? declOf(d.expression) : d;
    const ref = dd ? targets(dd)[0] : undefined;
    return ref ? { ref, line: dd!.getSourceFile() === sf ? line(dd!) : line(d) } : null;
  };
  const alreadyDeclared = new Set(out.screens.map((p) => `${p.package}\u0000${p.path}`));
  const layoutsByFolder = new Map<RoutesFolder, string[]>();
  for (const [a, { folder, r }] of byFilePath) if (folder && r.class === "layout") layoutsByFolder.set(folder, [...(layoutsByFolder.get(folder) ?? []), a]);
  const invokesSynthetic = (file: string, fromCommit: string, target: string, symbol: string) => {
    const arc = byPath.get(file), dest = byPath.get(target);
    if (!arc || !dest?.symbols.some((x) => x.name === symbol)) return;
    (arc.invokes ??= []).push({ from: fromCommit, file: target, symbol, line: dest.symbols.find((x) => x.name === symbol)!.line });
  };
  for (const [file, { folder, r }] of byFilePath) {
    if (!folder || r.class === "api") continue;
    const comp = fileComponent(file);
    // Server-side data loading is part of the screen: SvelteKit `+page.ts`/`+page.server.ts` (`load`) and Next `pages/`
    // (`getServerSideProps`, `getStaticProps`). It is seen as a call of the component.
    if (comp && folder.framework === "sveltekit") {
      const dir = file.slice(0, file.lastIndexOf("/") + 1) + (r.class === "screen" ? "+page" : "+layout");
      for (const ext of [".ts", ".js", ".server.ts", ".server.js"]) invokesSynthetic(file, comp.ref.symbol, dir + ext, "load");
    }
    if (comp && folder.framework === "next-pages") for (const f of ["getServerSideProps", "getStaticProps", "getInitialProps"]) invokesSynthetic(file, comp.ref.symbol, file, f);
    if (r.class !== "screen") continue;
    const pkg = packageOf(repo, file);
    if (alreadyDeclared.has(`${pkg}\u0000${r.path}`)) continue;
    const wrappers = layoutsOf(folder, file, layoutsByFolder.get(folder) ?? [], hay);
    // Next `pages/_app` wraps all screens.
    if (folder.framework === "next-pages") wrappers.unshift(...repo.files.filter((a) => a.startsWith(folder.dir + "/_app.")));
    const wrapped = wrappers.map((l) => fileComponent(l)?.ref).filter((x): x is SymbolRef => !!x);
    for (const path of [r.path, ...(r.noOptional && !alreadyDeclared.has(`${pkg}\u0000${r.noOptional}`) ? [r.noOptional] : [])]) {
      out.screens.push({ package: pkg, path, file, line: comp?.line ?? 1, component: comp?.ref ?? null, wrappedIn: wrapped });
    }
  }

  // Relative routes: one per route that mounts the component declaring them (without the mounted one's `/*`), wrapped
  // by that one's layouts and by the component. Passes repeat while any resolves, for descendants of
  // descendants at any depth (no pass cap, dec. 264: it ends when a pass resolves nothing).
  while (relative.length) {
    const kept: typeof relative = [];
    for (const r of relative) {
      const same = (c: SymbolRef | null) => !!c && c.file === r.container.file && c.symbol === r.container.symbol;
      const mount = out.screens.filter((p) => same(p.component) && !relative.some((x) => x.screen === p));
      if (!mount.length) {
        // Nobody mounts it yet: a relative one resolved in this pass may mount it.
        if (out.screens.some((p) => same(p.component))) kept.push(r);
        else if (r.fromMatch) r.screen.pending = `route built with the \`path\` of the route that mounts ${r.container.symbol}, and no route in the repo mounts it`;
        continue;
      }
      const i = out.screens.indexOf(r.screen);
      const fresh = mount.map((m) => ({
        ...r.screen,
        path: normalizePath(`${m.path.replace(/\/(\*|\{\*\}|\{[^}]*\.\.\.[^}]*\})$/, "").replace(/\/$/, "")}/${r.rest}`.replace(/\/$/, "") || "/"),
        wrappedIn: [...m.wrappedIn, m.component!, ...r.screen.wrappedIn],
      }));
      out.screens.splice(i, 1, ...fresh);
    }
    if (kept.length === relative.length) break;
    relative.splice(0, relative.length, ...kept);
  }

  for (const arc of byPath.values()) arc.invokes?.sort((a, b) => cmp(a.from, b.from) || cmp(a.file, b.file) || cmp(a.symbol, b.symbol) || a.line - b.line || cmp(a.via ?? "", b.via ?? ""));

  out.tables = out.tables.filter((t) => !ofSql.has(t) || !repoConsts.has(t.model.toLowerCase()));
  // Navigations by route name: to the route with that name in the same package; without one, they are discarded.
  out.navigations = out.navigations.flatMap((v) => {
    if (!v.path.startsWith(BY_NAME)) return [v];
    const path = pathsWithName.get(`${v.package}\u0000${v.path.slice(BY_NAME.length)}`);
    return path ? [{ ...v, path }] : [];
  });
  for (const [a, l] of reading) {
    const arc = byPath.get(a);
    if (arc) arc.readIssues = l.sort((x, y) => x.line - y.line || cmp(x.type, y.type) || cmp(x.detail, y.detail));
  }
  sort(out);
  return out;
}

/** A recognized outgoing HTTP call: URL, base, method, and the body and config (axios) if it has them. */
interface OutgoingShape {
  url: ts.Expression;
  base: ts.Expression | null;
  method: string;
  body?: ts.Expression | undefined;
  config?: ts.Expression | undefined;
  /** Direct call to the HTTP client (not a repo wrapper): what it does not carry, it is known not to send. */
  direct?: boolean;
  /** Wrapper whose `<T>` reaches the client as is: it is the response type. */
  generic?: boolean;
  /** ky: the URL goes after the base with a slash in between. */
  split?: boolean | undefined;
  /** Config keys that carry the query (`params` in axios and Angular, `searchParams` in ky, `query` in ofetch). */
  keys?: string[];
  /** Response type that is not in the call itself (`ky.get(url).json<T>()`). */
  response?: ts.TypeNode;
}

function property(o: ts.ObjectLiteralExpression, name: string): ts.Expression | undefined {
  for (const p of o.properties) {
    if (ts.isPropertyAssignment(p) && p.name.getText().replace(/["']/g, "") === name) return p.initializer;
    if (ts.isShorthandPropertyAssignment(p) && p.name.text === name) return p.name;
  }
  return undefined;
}

function decorator(n: ts.Node, name: string): ts.CallExpression | ts.Identifier | null {
  if (!ts.canHaveDecorators(n)) return null;
  for (const d of ts.getDecorators(n) ?? []) {
    const e = d.expression;
    if (ts.isCallExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === name) return e;
    if (ts.isIdentifier(e) && e.text === name) return e;
  }
  return null;
}

function argText(d: ts.CallExpression | ts.Identifier): string | null {
  if (!ts.isCallExpression(d)) return null;
  const a = d.arguments[0];
  return a && ts.isStringLiteralLike(a) ? a.text : null;
}

const cleanUp = (s: string) => s.replace(/\s+/g, " ").replace(/"/g, "'").trim();

function shapeOf(st: ts.Statement): { name: string; shape: Shape } | null {
  let name: string;
  let members: ts.NodeArray<ts.TypeElement>;
  if (ts.isInterfaceDeclaration(st)) {
    name = st.name.text;
    members = st.members;
  } else if (ts.isTypeAliasDeclaration(st) && ts.isTypeLiteralNode(st.type)) {
    name = st.name.text;
    members = st.type.members;
  } else if (ts.isClassDeclaration(st) && st.name) {
    // Data classes (DTO): their typed public properties. Classes with none have no shape.
    const hidden = (m: ts.PropertyDeclaration) =>
      (ts.getModifiers(m) ?? []).some((x) => [ts.SyntaxKind.StaticKeyword, ts.SyntaxKind.PrivateKeyword, ts.SyntaxKind.ProtectedKeyword].includes(x.kind));
    const shape: Shape = {};
    for (const m of st.members) {
      if (!ts.isPropertyDeclaration(m) || !m.type || !ts.isIdentifier(m.name) || hidden(m)) continue;
      const t = cleanUp(m.type.getText());
      shape[m.name.text] = m.questionToken ? `${t} | undefined` : t;
    }
    return Object.keys(shape).length ? { name: st.name.text, shape } : null;
  } else return null;
  const shape: Shape = {};
  for (const m of members) {
    if (!ts.isPropertySignature(m) || !m.name) continue;
    const k = m.name.getText().replace(/["']/g, "");
    const t = m.type ? cleanUp(m.type.getText()) : "unknown";
    shape[k] = m.questionToken ? `${t} | undefined` : t;
  }
  return { name, shape };
}

function sort(x: Extraction) {
  const byPos = (a: { file: string; line: number }, b: { file: string; line: number }) => cmp(a.file, b.file) || a.line - b.line;
  x.files.sort((a: RawFile, b: RawFile) => cmp(a.path, b.path));
  for (const a of x.files) a.symbols.sort((p, q) => p.line - q.line || cmp(p.name, q.name));
  x.endpoints.sort((a: RawEndpoint, b: RawEndpoint) => byPos(a, b) || cmp(a.method, b.method));
  x.calls.sort((a: RawCall, b: RawCall) => byPos(a, b));
  x.tables.sort((a: TableAccess, b: TableAccess) => byPos(a, b));
  x.models.sort((a: RawModel, b: RawModel) => byPos(a, b));
  x.events?.sort((a, b) => byPos(a, b) || cmp(a.name, b.name) || cmp(a.direction, b.direction));
}
