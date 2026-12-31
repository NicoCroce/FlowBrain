import { cmp } from "./canonical.js";

/** Categories of an external effect (the same ones the parser reads). */
export const EXTERNAL_CATEGORIES = ["mail", "storage", "payments", "messaging", "cache", "ai", "external_http", "library"] as const;

/** An external from the extraction (`externals` in `_build/extraction/<repo>.json`), merged across repos. */
export interface ExtractedExternal {
  id: string;
  name: string;
  category: string;
  dependency: string;
  host?: string;
  env?: string[];
  classified: boolean;
  page: boolean;
  from: Array<{ repo: string; svc: string }>;
  uses: Array<{ evidence: string; call: string }>;
}

/**
 * The externals the index detected in each repo (SDKs, libraries that execute something, third-party APIs), one per id:
 * the same provider used from two repos is a single node, with the calls and configuration of both.
 */
export function extractionExternals(contents: string[]): ExtractedExternal[] {
  const out = new Map<string, ExtractedExternal>();
  for (const c of contents) {
    let j: { repo?: string; externals?: Array<Omit<ExtractedExternal, "from"> & { from?: string[] }> };
    try {
      j = JSON.parse(c);
    } catch {
      continue;
    }
    for (const e of j.externals ?? []) {
      if (!e || typeof e.id !== "string" || !/^ext-[a-z0-9]+(-[a-z0-9]+)*$/.test(e.id)) continue;
      const x = out.get(e.id) ?? out.set(e.id, { id: e.id, name: e.name, category: e.category, dependency: e.dependency, ...(e.host ? { host: e.host } : {}), classified: e.classified !== false, page: !!e.page, from: [], uses: [] }).get(e.id)!;
      if (e.classified === false) x.classified = false;
      if (e.env?.length) x.env = [...new Set([...(x.env ?? []), ...e.env])].sort(cmp);
      for (const svc of e.from ?? []) if (!x.from.some((d) => d.svc === svc)) x.from.push({ repo: j.repo ?? "", svc });
      for (const u of e.uses ?? []) if (!x.uses.some((v) => v.evidence === u.evidence && v.call === u.call)) x.uses.push(u);
    }
  }
  for (const x of out.values()) {
    x.from.sort((a, b) => cmp(a.svc, b.svc));
    x.uses.sort((a, b) => cmp(a.evidence, b.evidence) || cmp(a.call, b.call));
  }
  return [...out.values()].sort((a, b) => cmp(a.id, b.id));
}

/**
 * Version of what `flowbrain index` leaves (`version` in `_build/files/<repo>.json`). It goes up when the index learns to
 * see something an older index lacks, so `status`, `sync`, the menu and the analysis ask to reindex old brains of any
 * project instead of analyzing over an index that does not see it. Without `version` it is 1.
 * - 2: external effects (SDKs, libraries, third-party APIs) and the evidence of Express's imported handler (dec. 251).
 * - 3: error path (`onFailure` in the invocations: what is called only inside a catch/except/rescue, a `.catch(cb)` or an
 *   `if err != nil` stops being a flow step) (dec. 256).
 * - 4: endpoint wrapping (`wraps` in the contract: middleware, guards, interceptors, validation, in order, with their role
 *   and where they are registered) (dec. 257).
 * - 5: audit phase 0 (dec. 262-269): what an extractor declares comes out with origin `extractor` and is validated against
 *   the cited line, files come from `git ls-files` with a size limit that is reported, a URL's host is compared whole and
 *   a guard is only what rejects requests.
 * - 6: phase 1 (dec. 270-279): inline handlers, mount and Nest prefixes, workspace imports, minimal `Promise`/`Array`
 *   types, redefinitions and injected fields as dispatch, CommonJS, ORM accesses with columns, `QUEUE`/`EVENT`/`COMMAND`
 *   entries, read gaps per file (`read`) and guards confirmed by the code.
 * - 7: phase 2 (dec. 280-283): each step of a walk carries its `depth` (minimum distance from the start, independent of
 *   call order) and its `layer` comes from the single entry point (`no_layer` instead of `other`); a loose function on
 *   the way to something touched is shown even if that something was walked before.
 * - 8: phase 3 (dec. 284-290): syntactic base for Python, Go, Java, Kotlin, C# and Ruby (symbols and calls resolved by
 *   imports and types; what is unresolved is a gap), frameworks recognized on their own, the project profile
 *   (`profiles/<repo>.yaml`, origin `profile`, layers in `layers`, report in `_build/profile/<repo>.json`), Go guards by
 *   closure, Laravel controller middleware, DRF default permissions and PHP console and messaging entries.
 * - 9: phase 4 (dec. 291-300): each index JSON carries `version`; `graph.json` goes to format 2 with the fingerprint of its
 *   inputs; URLs are stored without credentials or query string; FastAPI, gin, Django, net/http and tRPC routes composed
 *   by the parser; and what the known-truth bench uncovered.
 * - 10: phase 5 (dec. 313-314): an import that leaves the repo (a tsconfig alias to another folder, a `../` that passes
 *   the root) is no longer a read gap; in Sequelize, `order` and `attributes` only name certain own columns and `include`
 *   reads the included model's table; in TypeORM, a key with an object is a relation.
 * - 11: the index in English (dec. 320).
 * - 12: a library's components are only what is drawn (declared where there is markup, or declared as a component),
 *   not every export with a capital: a back-end package published in its monorepo no longer leaves its classes as
 *   components (dec. 324).
 * - 13: a row in hand that writes itself (`order.update(…)`, `doc.save()`) is a write to its model's table, and a tag
 *   whose variable chooses between components draws each of them (dec. 334).
 * - 14: the test folders of .NET and Swift (`Shop.Tests/`, `Tests/`) and RSpec's `spec/` are tests, not product, and the
 *   report of each repo says how its tests run (dec. 343).
 * - 15: what each endpoint receives and returns, read from its validation schemas and its handler, with the nested
 *   objects and the validations of each field (dec. 370), and the calls of a tRPC client with what each hook sends and
 *   gives (dec. 371).
 * - 16: the code that only serves the tests (it imports a test runner, or a runner's configuration names it as its setup)
 *   no longer counts as the system's calls, wherever it lives (dec. 381).
 * - 17: why the code is like that, in the words of its comments (`reasons`, dec. 396), and each import with its
 *   line, whether it only brings types and which file it really reaches (`imported`, dec. 398).
 * - 18: the HTTP calls of Python, Go, Java, Kotlin, C# and Ruby whose URL does not name a host (its base comes from the
 *   environment): they were dropped without a notice (dec. 417).
 * - 19: where a method clears a cookie or ends the session (`answers`): a logout that does only that ends there (dec. 419).
 * - 20: the endpoints that answer with what the back end already has: an environment variable, a fixed value (dec. 421).
 * - 21: the methods nobody wrote yet, that only fail saying so (`unfinished`, dec. 422).
 * - 22: the test cases whose name is not on the line they start (a table before it, `it.each([…])(name)`, or a long name on
 *   the line below), which were missing (dec. 432).
 */
export const INDEX_VERSION = 22;
/** The version of an already-read `_build/files/<repo>.json`. */
export const indexVersion = (j: { version?: unknown } | null | undefined) => (typeof j?.version === "number" ? j.version : 1);

/**
 * Version of the full analysis (dec. 322): what the model writes in a brain (profiles, extractors, notes, checks,
 * connections, features and specifications). The coordinator stamps it in each brain's `analysis.json` when the analysis
 * finishes (`flowbrain plan --done`). A brain analyzed before the stamp existed counts as version 1.
 *
 * Raise it only when a FlowBrain version makes the existing analyses wrong or incomplete (a new kind of rule the study
 * must write, a layout the old profiles do not follow): every project analyzed with an earlier version is then asked,
 * right after the update and when the menu opens, to reindex and analyze the whole project again FROM SCRATCH. That
 * takes long, so never raise it for something a reindex or a partial analysis already fixes.
 *
 * - 1: the analysis as of 0.15 (coordinator and subagents, dec. 321).
 */
export const ANALYSIS_VERSION = 1;
/** The stamp of the last full analysis, in the brain's folder. */
export const ANALYSIS_FILE = "analysis.json";
/** The version of an already-read `analysis.json` (one without a number counts as 1). */
export const analysisVersion = (j: { version?: unknown } | null | undefined) => (typeof j?.version === "number" ? j.version : 1);
