import { createHash } from "node:crypto";
import { INDEX_VERSION } from "./externals.js";
import { registerProfileLayers } from "./layers.js";
import type { ZodIssue } from "zod";
import { cmp, cmpTuple, stringifyCanonical } from "./canonical.js";
import { normalizeEol } from "./paths.js";
import { CompileError, parsePage, type CompilationError } from "./frontmatter.js";
import { applyBacklinks, END_MARK, START_MARK, withoutLegacyBacklinks, renderBacklinksJson, renderIndex, renderMermaid } from "./render.js";
import {
  GRAPH_FORMAT,
  FilesSchema,
  typeFolders,
  CONFIDENCE,
  ContractSchema,
  dubiousKey,
  VerificationSchema,
  ENDPOINT_REF,
  FrontmatterSchema,
  PAGE_ID,
  VERBS,
  RELATION_VERBS,
  endpointId,
  isValidEvidence,
  CODE,
  EVIDENCE,
  TEST_REF,
  normalizePath,
  verbAllows,
  type Status,
  type Frontmatter,
  type Graph,
  type GraphEdge,
  type GraphNode,
  type Origin,
  isWithin,
  type Verb,
} from "./schema.js";
import { extractionEdges, featureCards, tablesWithoutPage, unjoinedCalls, FEATURES_PATH, type FileStructure, type Card } from "./features.js";
import { fineEdges } from "./fine.js";
import { serializeCards } from "./engine/cards-io.js";
import { scopeByScreen, screensGraph } from "./screens.js";
import { brainComponents } from "./components.js";
import { extractionExternals } from "./externals.js";

/** An input file. `path` is relative to the brain root, with `/`. */
export interface Source {
  path: string;
  content: string;
}

export interface Inputs {
  pages: Source[];
  contracts: Source[];
  files: Source[];
  /** `_build/verification.json` from `flowbrain verify`: its edges come out with status `dubious`. */
  verification?: Source | null;
  /** `_build/extraction/*.json` from `flowbrain index`: they feed the feature cards and the fine relations of the graph. */
  extractions?: Source[];
}

export interface Outputs {
  graph: Graph;
  /** Generated files: relative path → content. */
  generated: Record<string, string>;
  /** All the pages with the backlinks section injected: relative path → content. */
  pages: Record<string, string>;
  /** Product view of each `feat` (also goes to `_build/features.json`). */
  features: Card[];
}

export const OUTPUT_PATHS = {
  graph: "_build/graph.json",
  backlinks: "_build/backlinks.json",
  map: "_build/map.mmd",
  index: "INDEX.md",
} as const;

interface ValidPage {
  path: string;
  fm: Frontmatter;
  frontmatter: string;
  body: string;
  lineOf: (path: ReadonlyArray<string | number>) => number;
}

/**
 * Pure compiler: same inputs → same outputs byte for byte, regardless of the order of the inputs. It gathers every
 * error it can and throws `CompileError` if there is any.
 */
/**
 * Fingerprint of what `compile` reads (pages, contracts, each repo's index, extractions and verification): it is saved in
 * `graph.json` (`inputs`), and `status` and the MCP compare it with the current one. If they differ, the graph does not
 * match the index: a `compile` that failed or was not run (dec. 292).
 */
export function inputsFingerprint(e: Inputs): string {
  const h = createHash("sha256");
  // A verification with no dubious edges does not change the graph; the clone's path (`root`) depends on where the brain
  // lives, and the commit and the uncommitted changes (`commit`, `dirty`, `dirtyFiles`) belong to the repo, not to what was read: with the
  // same files, the graph is the same even if the repo moved to another commit.
  const verification = e.verification && !/"dubious":\s*\[\s*\]/.test(e.verification.content) ? [e.verification] : [];
  const sources = [...e.pages, ...e.contracts, ...e.files.map((f) => ({ ...f, content: f.content.replace(/^[ \t]*"(?:root|commit)": "[^"\n]*",?\r?\n/gm, "").replace(/^[ \t]*"dirty": \d+,?\r?\n/gm, "").replace(/^([ \t]*)"dirtyFiles": \{\r?\n[\s\S]*?^\1\},?\r?\n/gm, "") })), ...(e.extractions ?? []), ...verification].sort((a, b) => cmp(a.path, b.path));
  // Backlinks do not count among the pages: compile itself writes them, and if they counted the graph would never be up to date.
  const withoutBacklinks = (tIn: string) => {
    const t = withoutLegacyBacklinks(tIn);
    const i = t.indexOf(START_MARK), f = t.indexOf(END_MARK);
    return (i !== -1 && f > i ? t.slice(0, i) + t.slice(f + END_MARK.length) : t).trimEnd();
  };
  const pages = new Set(e.pages.map((p) => p.path));
  for (const f of sources) h.update(f.path).update("\0").update(normalizeEol(pages.has(f.path) ? withoutBacklinks(f.content) : f.content)).update("\0");
  return h.digest("hex").slice(0, 16);
}

export function compile(entries: Inputs): Outputs {
  const errors: CompilationError[] = [];
  const byPath = (a: Source, b: Source) => cmp(a.path, b.path);
  const pagesIn = [...entries.pages].sort(byPath);
  const contractsIn = [...entries.contracts].sort(byPath);
  const filesIn = [...entries.files].sort(byPath);

  const nodeById = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];

  const oldTableId = (id: string) => {
    const now = `table-${id.slice("tabla-".length)}`;
    return pagesIn.some((p) => p.path === `technology/${now}.md`)
      ? `id "${id}" is from an earlier FlowBrain, and "${now}" already exists: keep one of the two pages`
      : `id "${id}" is from an earlier FlowBrain: \`flowbrain brains apply\` (or \`flowbrain sync\`) renames it to "${now}", with whoever names it`;
  };
  const addNode = (n: GraphNode, file: string, line: number | null) => {
    if (nodeById.has(n.id)) errors.push({ file: file, line: line, message: `duplicate id: ${n.id}` });
    else nodeById.set(n.id, n);
  };

  // ---------- 1. Pages: parsing and shape validation ----------
  const pages: ValidPage[] = [];
  // Ids of pages that failed validation: references to them do not produce cascading errors.
  const broken = new Set<string>();
  const idLikely = (path: string, data: unknown): string => {
    const id = (data as { id?: unknown } | null)?.id;
    return typeof id === "string" ? id : (path.split("/").pop() ?? "").replace(/\.md$/, "");
  };
  for (const f of pagesIn) {
    let parsed;
    try {
      parsed = parsePage(f.path, f.content);
    } catch (e) {
      if (e instanceof CompileError) {
        errors.push(...e.errors);
        broken.add(idLikely(f.path, null));
        continue;
      }
      throw e;
    }
    const res = FrontmatterSchema.safeParse(parsed.data);
    if (!res.success) {
      for (const issue of res.error.issues) {
        for (const { path, message: message } of zodMessages(issue)) {
          errors.push({ file: f.path, line: parsed.lineOf(path), message: message });
        }
      }
      broken.add(idLikely(f.path, parsed.data));
      continue;
    }
    const fm = res.data;
    const L = parsed.lineOf;
    const [folder, fileName, ...extra] = f.path.split("/");
    if (!PAGE_ID.test(fm.id)) errors.push({ file: f.path, line: L(["id"]), message: `invalid id: "${fm.id}"` });
    if (extra.length > 0 || fileName !== `${fm.id}.md`) {
      errors.push({ file: f.path, line: L(["id"]), message: `id "${fm.id}" does not match the file name` });
    }
    if (!fm.id.startsWith(`${fm.type}-`)) {
      errors.push({ file: f.path, line: L(["type"]), message: fm.type === "table" && fm.id.startsWith("tabla-") ? oldTableId(fm.id) : `id "${fm.id}" must start with "${fm.type}-"` });
    }
    if (!typeFolders(fm.type).includes(folder as "product")) {
      errors.push({ file: f.path, line: L(["type"]), message: `a page of type ${fm.type} goes in ${typeFolders(fm.type).join("/ or ")}/` });
    }
    if (fm.entry_points && fm.type !== "svc") {
      errors.push({ file: f.path, line: L(["entry_points"]), message: "entry_points only applies to svc" });
    }
    if (fm.code && fm.type !== "feat" && fm.type !== "lib") {
      errors.push({ file: f.path, line: L(["code"]), message: "code only applies to feat and lib" });
    }
    if (fm.specs && fm.type !== "feat") {
      errors.push({ file: f.path, line: L(["specs"]), message: "specs only applies to feat" });
    }
    if (fm.cases && fm.type !== "feat") {
      errors.push({ file: f.path, line: L(["cases"]), message: "cases only applies to feat" });
    }
    if (fm.technical && fm.type !== "feat") {
      errors.push({ file: f.path, line: L(["technical"]), message: "technical only applies to feat" });
    }
    if (fm.entry_points && (fm.lives_in?.length ?? 0) !== 1) {
      errors.push({
        file: f.path,
        line: L(["entry_points"]),
        message: "with entry_points, lives_in must have exactly one repo",
      });
    }
    pages.push({ path: f.path, fm, frontmatter: parsed.frontmatter, body: parsed.body, lineOf: L });
    addNode(
      {
        updated: fm.updated ?? null,
        aliases: fm.aliases ?? [],
        attributes: fm.entry_points ? { entry_points: fm.entry_points } : fm.type === "lib" && fm.code?.length ? { code: [...fm.code].sort(cmp) } : {},
        status: fm.status ?? "active",
        id: fm.id,
        name: fm.name,
        origin: fm.origin ?? "curated",
        page: f.path,
        summary: fm.summary,
        technology: fm.technology ?? [],
        type: fm.type,
        verified: fm.verified ?? null,
      },
      f.path,
      L(["id"]),
    );
  }

  const isRepo = (id: string) => nodeById.get(id)?.type === "repo";
  const checkEvidence = (ev: string, file: string, line: number | null, where: string) => {
    if (!isValidEvidence(ev)) {
      errors.push({ file: file, line: line, message: `${where}: evidence with invalid format: "${ev}"` });
      return;
    }
    const repo = ev.slice(0, ev.indexOf(":"));
    if (!isRepo(repo) && !broken.has(repo)) errors.push({ file: file, line: line, message: `${where}: the evidence cites a nonexistent repo: ${repo}` });
  };

  // ---------- 2. Contracts ----------
  for (const f of contractsIn) {
    const data = parseJson(f, errors);
    if (data === undefined) continue;
    if (newestIndex(f, data, errors)) continue;
    const res = ContractSchema.safeParse(data);
    if (!res.success) {
      for (const issue of res.error.issues) for (const { message: message } of zodMessages(issue)) errors.push({ file: f.path, line: null, message: message });
      continue;
    }
    const c = res.data;
    if (f.path !== `_build/contracts/${c.svc}.json`) {
      errors.push({ file: f.path, line: null, message: `the file must be named _build/contracts/${c.svc}.json` });
    }
    if (nodeById.get(c.svc)?.type !== "svc") {
      if (!broken.has(c.svc)) errors.push({ file: f.path, line: null, message: `nonexistent svc: ${c.svc}` });
      continue;
    }
    const contractId = `${c.svc}:contract`;
    addNode(generatedNode(contractId, "contract", `contrato ${c.svc}`, { source: c.source, svc: c.svc }), f.path, null);
    edges.push(edge(c.svc, "exposes", contractId, "parser"));
    c.endpoints.forEach((ep, i) => {
      const path = normalizePath(ep.path);
      const id = endpointId(c.svc, ep.method, path);
      checkEvidence(ep.evidence, f.path, null, `endpoints[${i}]`);
      ep.wraps?.forEach((w, j) => checkEvidence(w.evidence, f.path, null, `endpoints[${i}].wraps[${j}]`));
      // An endpoint declared by a project extractor comes out with its origin (and its confidence), not as the parser's.
      const originEp: Origin = ep.origin ?? "parser";
      addNode(
        generatedNode(id, "endpoint", `${ep.method} ${path}`, {
          evidence: ep.evidence,
          method: ep.method,
          request: ep.request,
          response: ep.response,
          path: path,
          ...(ep.query ? { query: ep.query } : {}),
          ...(ep.params ? { params: ep.params } : {}),
          ...(ep.no_input ? { no_input: true } : {}),
          ...(ep.declared_in ? { declared_in: ep.declared_in } : {}),
          ...(ep.validates ? { validates: ep.validates } : {}),
          ...(ep.schedule ? { schedule: ep.schedule } : {}),
          ...(ep.proto ? { proto: ep.proto } : {}),
          ...(ep.wraps?.length ? { wraps: ep.wraps } : {}),
        }, originEp),
        f.path,
        null,
      );
      edges.push(edge(c.svc, "contains", id, originEp, { evidence: ep.evidence }));
    });
    c.events.forEach((ev, i) => {
      checkEvidence(ev.evidence, f.path, null, `events[${i}]`);
      if (ev.queue !== null && nodeById.get(ev.queue)?.type !== "queue") {
        errors.push({ file: f.path, line: null, message: `events[${i}]: nonexistent queue: ${ev.queue}` });
      }
    });
  }

  // ---------- 3. File trees ----------
  /** Symbols, imports and invocations per `repo:path`: they feed the feature cards and the fine relations of the graph. */
  const structure = new Map<string, FileStructure>();
  /** Per repo: what is needed to join components across packages once all of them have been read. */
  const read: Parameters<typeof brainComponents>[0] = [];
  /** Repos with a file index: in them, a `code` that covers no indexed file implements nothing. */
  const reposIndexed = new Set<string>();
  for (const f of filesIn) {
    const data = parseJson(f, errors);
    if (data === undefined) continue;
    if (newestIndex(f, data, errors)) continue;
    const res = FilesSchema.safeParse(data);
    if (!res.success) {
      for (const issue of res.error.issues) for (const { message: message } of zodMessages(issue)) errors.push({ file: f.path, line: null, message: message });
      continue;
    }
    const a = res.data;
    if (f.path !== `_build/files/${a.repo}.json`) {
      errors.push({ file: f.path, line: null, message: `the file must be named _build/files/${a.repo}.json` });
    }
    if (!isRepo(a.repo)) {
      if (!broken.has(a.repo)) errors.push({ file: f.path, line: null, message: `nonexistent repo: ${a.repo}` });
      continue;
    }
    registerProfileLayers(a.repo, a.layers);
    reposIndexed.add(a.repo);
    a.files.forEach((arc, i) => {
      if (!isValidEvidence(`${a.repo}:${arc.path}`)) {
        errors.push({ file: f.path, line: null, message: `files[${i}]: invalid path: "${arc.path}"` });
        return;
      }
      const id = `${a.repo}:${arc.path}`;
      structure.set(id, { symbols: arc.symbols, imports: arc.imports ?? [], invokes: arc.invokes ?? [], unresolved: arc.unresolved, ...(arc.library ? { library: arc.library } : {}), ...(arc.references ? { references: arc.references } : {}), ...(arc.cases ? { cases: arc.cases } : {}), ...(arc.readIssues ? { readIssues: arc.readIssues } : {}), ...(arc.answers ? { answers: arc.answers } : {}), ...(arc.unfinished ? { unfinished: arc.unfinished } : {}) });
      addNode(generatedNode(id, "file", arc.path, { language: arc.language, repo: a.repo, path: arc.path }), f.path, null);
      edges.push(edge(a.repo, "contains", id, "parser"));
    });
    // Schema: columns stay on the table node; each foreign key is a dependency between tables.
    for (const [i, t] of (a.schema ?? []).entries()) {
      const n = nodeById.get(t.table);
      if (n?.type !== "table") {
        if (!broken.has(t.table)) errors.push({ file: f.path, line: null, message: `schema[${i}]: nonexistent table: ${t.table}` });
        continue;
      }
      checkEvidence(t.evidence, f.path, null, `schema[${i}]`);
      n.attributes = { ...n.attributes, columns: t.columns, schema: t.evidence };
      for (const fk of t.fks) {
        if (nodeById.get(fk.to)?.type !== "table" || fk.to === t.table) continue;
        edges.push(edge(t.table, "depends_on", fk.to, "parser", { data: `${fk.columns.join(", ")} → ${fk.refColumns.join(", ")}`, evidence: fk.evidence }));
      }
    }
    // Infrastructure: it stays on the owner node; compose's `depends_on` is a dependency between nodes.
    for (const [i, it] of (a.infra ?? []).entries()) {
      const n = nodeById.get(it.of);
      if (!n) {
        if (!broken.has(it.of)) errors.push({ file: f.path, line: null, message: `infra[${i}]: nonexistent node: ${it.of}` });
        continue;
      }
      checkEvidence(it.evidence, f.path, null, `infra[${i}]`);
      const previous = (n.attributes["infra"] as unknown[] | undefined) ?? [];
      if (it.handler) checkEvidence(it.handler.evidence, f.path, null, `infra[${i}].handler`);
      // An endpoint that no longer exists (reindexed without the route) is not carried over.
      const eps = (it.endpoints ?? []).filter((e) => nodeById.get(e)?.type === "endpoint");
      n.attributes = {
        ...n.attributes,
        infra: [...previous, { class: it.class, name: it.name, detail: it.detail, evidence: it.evidence, ...(eps.length ? { endpoints: eps } : {}), ...(it.endpointsTotal ? { endpointsTotal: it.endpointsTotal } : {}), ...(it.handler ? { handler: it.handler } : {}) }],
      };
      for (const d of it.dependsOn ?? []) {
        const h = nodeById.get(d);
        if (h && verbAllows("depends_on", n.type, h.type)) edges.push(edge(it.of, "depends_on", d, "parser", { evidence: it.evidence }));
      }
    }
    // Front-end screens: each belongs to the service whose root contains its component (or to the repo, if it has none).
    const svcs = pages.filter((q) => q.fm.type === "svc" && (q.fm.lives_in ?? []).includes(a.repo));
    const isFolder = (path: string) => a.files.some((x) => x.path.startsWith(`${path}/`));
    const roots = svcs.map((q) => ({ id: q.fm.id, root: serviceRoot(q.fm.entry_points, isFolder) }));
    const ownerOf = (file: string) => {
      const precise = roots.filter(({ root: r }) => r !== null && (r === "" || file === r || file.startsWith(`${r}/`)));
      // Of the services whose root contains the file, the most specific one: `packages/server` before the whole repo.
      const deepest = Math.max(...precise.map((x) => x.root!.length));
      const chosen = (precise.length ? precise.filter((x) => x.root!.length === deepest) : roots).map((x) => x.id).sort(cmp)[0];
      return chosen ?? a.repo;
    };
    let repoScreens: Array<{ id: string; attributes: { components: string[] } }> = [];
    if (a.screens?.length) {
      const pg = screensGraph(a.repo, a.screens, a.navigations ?? [], structure, ownerOf);
      for (const n of pg.nodes) {
        addNode({ ...generatedNode(n.id, "screen", n.name, n.attributes as unknown as Record<string, unknown>), aliases: n.aliases }, f.path, null);
        edges.push(edge(n.id.slice(0, n.id.indexOf(":screen:")), "contains", n.id, "parser", { evidence: n.attributes.evidence }));
      }
      for (const e of pg.edges) edges.push(edge(e.from, "navigates_to", e.to, "parser", { evidence: e.evidence }));
      repoScreens = pg.nodes;
    }
    read.push({ repo: a.repo, files: a.files, packages: a.packages ?? [], ownerOf: ownerOf, scope: () => scopeByScreen(a.repo, repoScreens, structure) });
  }

  // ---------- 3b. Components and dependencies between packages of the brain ----------
  // A design system (or any library) in one repo and whoever imports it in another: each component it exports is a node,
  // and each screen that renders it `uses` it. What is imported from a package of another brain is joined at query time.
  const comps = brainComponents(read);
  for (const n of comps.nodes) addNode({ ...generatedNode(n.id, "component", n.name, n.attributes), aliases: n.aliases }, "_build/files", null);
  for (const e of comps.edges) if (nodeById.has(e.from) && nodeById.has(e.to) && verbAllows(e.verb, nodeById.get(e.from)!.type, nodeById.get(e.to)!.type)) edges.push(edge(e.from, e.verb, e.to, "parser", { evidence: e.evidence, ...(e.data ? { data: e.data } : {}) }));

  // ---------- 3c. Externals detected by the index (SDKs, libraries, third-party APIs) ----------
  // One with no page is a generated `ext` node; with a page, the index already resolved it to that page and adds what it
  // saw (category, configuration, calls). Each service that uses it `calls` it, with the first call as evidence.
  // An extraction that is not JSON (truncated, half written) is an error with its path: reading it halfway would give a
  // graph with fewer edges without anyone noticing.
  for (const f of [...(entries.extractions ?? [])].sort(byPath)) parseJson(f, errors);
  for (const e of extractionExternals([...(entries.extractions ?? [])].sort(byPath).map((f) => f.content))) {
    const previous = nodeById.get(e.id);
    const effect = { category: e.category, dependency: e.dependency, ...(e.host ? { host: e.host } : {}), ...(e.env?.length ? { env: e.env } : {}), classified: e.classified, uses: e.uses };
    if (!previous) addNode(generatedNode(e.id, "ext", e.name, { effect: effect }), "_build/extraction", null);
    else if (previous.type === "ext") previous.attributes = { ...previous.attributes, effect: effect };
    else continue;
    for (const d of e.from) {
      const ev = e.uses.find((u) => u.evidence.startsWith(`${d.repo}:`))?.evidence ?? e.uses[0]?.evidence ?? null;
      if (nodeById.get(d.svc)?.type === "svc") edges.push(edge(d.svc, "calls", e.id, "parser", { evidence: ev }));
    }
  }

  // ---------- 4. Page edges ----------
  for (const p of pages) {
    const { fm, path: path, lineOf: L } = p;
    const field = (verb: "lives_in" | "belongs_to", targets: string[] | undefined) => {
      (targets ?? []).forEach((d, i) => {
        const target = nodeById.get(d);
        if (!target) {
          if (!broken.has(d)) errors.push({ file: path, line: L([verb, i]), message: `${verb}: nonexistent target: ${d}` });
        } else if (!verbAllows(verb, fm.type, target.type)) {
          errors.push({ file: path, line: L([verb, i]), message: `${verb} does not allow ${fm.type} → ${target.type}` });
        } else {
          edges.push(edge(fm.id, verb, d, "curated"));
        }
      });
    };
    field("lives_in", fm.lives_in);
    field("belongs_to", fm.belongs_to);

    // specifications of a feat: unique ids and well-formed references to repos that exist. That the file or the case is still
    // in the index is not a compile error (the index may be old): it is flagged on the card.
    const idsSpec = new Set<string>();
    (fm.type === "feat" ? (fm.specs ?? []) : []).forEach((e, i) => {
      if (idsSpec.has(e.id)) errors.push({ file: path, line: L(["specs", i, "id"]), message: `specs: duplicate id: ${e.id}` });
      idsSpec.add(e.id);
      const ref = (field: "files" | "tests", re: RegExp, shape: string) =>
        (e[field] ?? []).forEach((r, j) => {
          const m = re.exec(r);
          if (!m) return void errors.push({ file: path, line: L(["specs", i, field, j]), message: `specs.${e.id}.${field} with invalid format: "${r}" (expected ${shape})` });
          if (!isRepo(m[1]!) && !broken.has(m[1]!)) errors.push({ file: path, line: L(["specs", i, field, j]), message: `specs.${e.id}.${field}: nonexistent repo: ${m[1]}` });
        });
      ref("files", EVIDENCE, '"repo-x:path/to/file" or with "#L12"');
      ref("tests", TEST_REF, '"repo-x:path/to/test" or "repo-x:path/to/test::test case name"');
    });
    // use cases: unique ids, and each specification they name exists in the page and is in a single case.
    const idsCase = new Set<string>();
    const inCase = new Map<string, string>();
    (fm.type === "feat" ? (fm.cases ?? []) : []).forEach((c, i) => {
      if (idsCase.has(c.id)) errors.push({ file: path, line: L(["cases", i, "id"]), message: `cases: duplicate id: ${c.id}` });
      idsCase.add(c.id);
      (c.specs ?? []).forEach((e, j) => {
        if (!idsSpec.has(e)) errors.push({ file: path, line: L(["cases", i, "specs", j]), message: `cases.${c.id}: there is no specification with id ${e} in this page` });
        else if (inCase.has(e) && inCase.get(e) !== c.id) errors.push({ file: path, line: L(["cases", i, "specs", j]), message: `cases.${c.id}: specification ${e} is already in use case ${inCase.get(e)}` });
        else inCase.set(e, c.id);
      });
    });

    // code of a feat: each service that lives in that repo implements it (or the repo, if it has no services).
    (fm.type === "feat" || fm.type === "lib" ? (fm.code ?? []) : []).forEach((c, i) => {
      const m = CODE.exec(c);
      if (!m) return void errors.push({ file: path, line: L(["code", i]), message: `code with invalid format: "${c}" (expected "repo-x:path/to/folder")` });
      const repo = m[1]!;
      if (!isRepo(repo)) return broken.has(repo) ? undefined : void errors.push({ file: path, line: L(["code", i]), message: `code: nonexistent repo: ${repo}` });
      // The `code` of a library only delimits which files are its own: nobody "implements" it.
      if (fm.type === "lib") return;
      const inRepo = pages.filter((q) => q.fm.type === "svc" && (q.fm.lives_in ?? []).includes(repo));
      // In a monorepo, only the services whose root (by entry_points) contains the path or is inside it.
      const precise = inRepo.filter((q) => {
        const r = serviceRoot(q.fm.entry_points, (path) => [...structure.keys()].some((k) => k.startsWith(`${repo}:${path}/`)));
        return r !== null && (r === "" || m[2] === r || m[2]!.startsWith(`${r}/`) || r.startsWith(`${m[2]}/`));
      });
      // A folder where the repo's index sees no file (misspelled, moved or deleted) implements nothing.
      if (reposIndexed.has(repo) && ![...structure.keys()].some((k) => k === `${repo}:${m[2]}` || k.startsWith(`${repo}:${m[2]}/`))) return;
      const svcs = (precise.length ? precise : inRepo).map((q) => q.fm.id);
      for (const d of svcs.length ? svcs : [repo]) edges.push(edge(d, "implements", fm.id, "parser", { evidence: `${repo}:${m[2]}` }));
    });

    (fm.relations ?? []).forEach((r, i) => {
      const at = (k?: string) => L(k ? ["relations", i, k] : ["relations", i]);
      const err = (k: string | undefined, message: string) => errors.push({ file: path, line: at(k), message: message });
      if (!(VERBS as readonly string[]).includes(r.verb)) return err("verb", `unknown verb: "${r.verb}"`);
      const verb = r.verb as Verb;
      if (!(RELATION_VERBS as readonly string[]).includes(verb)) {
        return err(
          "verb",
          verb === "lives_in" || verb === "belongs_to"
            ? `${verb} is written as a top-level field, not in relations`
            : `${verb} is generated by the compiler; it is not written in pages`,
        );
      }
      const target = nodeById.get(r.target);
      if (!target) return broken.has(r.target) ? undefined : err("target", `nonexistent target: ${r.target}`);
      if (!verbAllows(verb, fm.type, target.type)) return err("verb", `${verb} does not allow ${fm.type} → ${target.type}`);
      const origin: Origin = r.origin ?? "curated";
      if (origin !== "curated" && r.evidence === undefined) err("origin", `an edge with origin ${origin} requires evidence`);
      if (r.evidence !== undefined) checkEvidence(r.evidence, path, at("evidence"), `relations[${i}]`);
      let endpoint: string | null = null;
      if (r.endpoint !== undefined) {
        const m = ENDPOINT_REF.exec(r.endpoint);
        if (verb !== "calls" || target.type !== "svc") return err("endpoint", "endpoint only applies to calls towards a svc");
        if (!m) return err("endpoint", `endpoint with invalid format: "${r.endpoint}" (expected "METHOD /path")`);
        endpoint = endpointId(r.target, m[1]!, m[2]!);
        if (nodeById.get(endpoint)?.type !== "endpoint") return err("endpoint", `endpoint not in the contract of ${r.target}: ${r.endpoint}`);
      }
      edges.push(
        edge(fm.id, verb, r.target, origin, {
          data: r.data ?? null,
          endpoint,
          status: r.status ?? "active",
          evidence: r.evidence ?? null,
        }),
      );
    });
  }

  // ---------- 4a. Screens → feature: the one that has the screen's component in its `code` ----------
  const feats = pages.filter((p) => p.fm.type === "feat");
  for (const n of nodeById.values()) {
    if (n.type !== "screen") continue;
    const comps = ((n.attributes as { components?: string[] }).components ?? []).map((c) => c.slice(0, c.lastIndexOf("#")));
    for (const q of feats) {
      const c = comps.find((x) => (q.fm.code ?? []).some((k) => isWithin(x, k)));
      if (c) edges.push(edge(n.id, "implements", q.fm.id, "parser", { evidence: c }));
    }
  }

  // ---------- 4b. Verification: edges whose evidence is gone → dubious (deprecated wins) ----------
  const dubious = new Set<string>();
  if (entries.verification) {
    const v = VerificationSchema.safeParse(parseJson(entries.verification, errors));
    if (v.success) for (const d of v.data.dubious) dubious.add(dubiousKey(d));
    else if (entries.verification.content.trim() !== "") errors.push({ file: entries.verification.path, line: null, message: "verification with invalid format; delete it and run flowbrain verify" });
  }

  if (errors.length > 0) throw new CompileError(sortErrors(errors));

  // ---------- 5. Fine relations, dedupe and order ----------
  const pageFeats = pages.filter((p) => p.fm.type === "feat").map((p) => ({ id: p.fm.id, code: p.fm.code ?? [], body: p.body, specs: p.fm.specs ?? [], cases: p.fm.cases ?? [], technical: p.fm.technical ?? [] }));
  const extractions = [...(entries.extractions ?? [])].sort(byPath).map((f) => f.content);
  const accesses = extractionEdges(extractions);
  const withoutPage = tablesWithoutPage(extractions);
  const nodes = [...nodeById.values()].sort((a, b) => cmp(a.id, b.id));
  const base = dedupe(edges);
  // If a page already declares the same relation, the curated one wins (dedupe by confidence).
  const pageLibs = pages.filter((p) => p.fm.type === "lib" && p.fm.code?.length).map((p) => ({ id: p.fm.id, code: p.fm.code ?? [] }));
  const fine = fineEdges({ edges: base, nodes, version: 1 }, pageFeats, accesses, structure, withoutPage, pageLibs);
  const graph: Graph = {
    edges: dedupe([...base, ...fine])
      .map((e) => (e.status === "active" && e.evidence !== null && dubious.has(dubiousKey({ ...e, evidence: e.evidence })) ? { ...e, status: "dubious" as const } : e))
      .sort((a, b) => cmpTuple(edgeKey(a), edgeKey(b))),
    nodes,
    version: GRAPH_FORMAT,
    inputs: inputsFingerprint(entries),
  };

  // ---------- 6. Outputs ----------
  const generated: Record<string, string> = {
    [OUTPUT_PATHS.graph]: stringifyCanonical(graph),
    [OUTPUT_PATHS.backlinks]: renderBacklinksJson(graph),
    [OUTPUT_PATHS.map]: renderMermaid(graph),
    [OUTPUT_PATHS.index]: renderIndex(graph),
  };
  const features = featureCards(graph, pageFeats, accesses, structure, withoutPage, unjoinedCalls(extractions));
  if (features.length > 0) generated[FEATURES_PATH] = serializeCards(features);
  const pagesOutput: Record<string, string> = {};
  for (const p of pages) {
    pagesOutput[p.path] = `---\n${p.frontmatter}---\n${applyBacklinks(p.body, p.fm.id, graph, p.path)}`;
  }
  return { graph, generated: generated, pages: pagesOutput, features: features };
}

// ---------- helpers ----------

/** Keys of `entry_points` whose value is the service's folder, not a file in it (`raiz` is the name from before the English rename). */
const ROOT_KEYS = new Set(["root", "raiz"]);

/**
 * Folder common to the entry points of a service (`""` = the whole repo; `null` = not declared). An entry is a file
 * and counts by its folder, unless it is a folder itself: the `root` key (what a draft writes: the package's folder),
 * a path that ends in `/`, or one `isFolder` knows as a folder of the repo (it has indexed files under it).
 */
export function serviceRoot(points: Record<string, string> | undefined, isFolder?: (path: string) => boolean): string | null {
  const dirs = Object.entries(points ?? {}).map(([k, v]) => {
    const t = v.replace(/^\.\/?/, "");
    const clean = t.replace(/\/+$/, "");
    const folder = t.endsWith("/") || ROOT_KEYS.has(k) || (clean !== "" && !!isFolder?.(clean));
    return (folder ? clean : t.includes("/") ? t.slice(0, t.lastIndexOf("/")) : "").split("/").filter(Boolean);
  });
  if (dirs.length === 0) return null;
  const common: string[] = [];
  for (let i = 0; dirs.every((d) => i < d.length && d[i] === dirs[0]![i]); i++) common.push(dirs[0]![i]!);
  return common.join("/");
}

function generatedNode(id: string, type: GraphNode["type"], name: string, attributes: Record<string, unknown>, origin: Origin = "parser"): GraphNode {
  return {
    updated: null,
    aliases: [],
    attributes: attributes,
    status: "active",
    id,
    name: name,
    origin: origin,
    page: null,
    summary: null,
    technology: [],
    type: type,
    verified: null,
  };
}

function edge(
  from: string,
  verb: Verb,
  until: string,
  origin: Origin,
  opts: { data?: string | null; endpoint?: string | null; status?: Status; evidence?: string | null } = {},
): GraphEdge {
  return {
    confidence: CONFIDENCE[origin],
    data: opts.data ?? null,
    from: from,
    endpoint: opts.endpoint ?? null,
    status: opts.status ?? "active",
    evidence: opts.evidence ?? null,
    to: until,
    origin: origin,
    verb: verb,
  };
}

export const edgeKey = (e: GraphEdge): string[] => [e.from, e.verb, e.to, e.endpoint ?? ""];

/** Same (from, verb, to, endpoint) → higher confidence wins; it inherits evidence if it lacks it. */
function dedupe(edges: GraphEdge[]): GraphEdge[] {
  const byKey = new Map<string, GraphEdge>();
  const best = (a: GraphEdge, b: GraphEdge): GraphEdge => {
    if (a.confidence !== b.confidence) return a.confidence > b.confidence ? a : b;
    if ((a.evidence === null) !== (b.evidence === null)) return a.evidence !== null ? a : b;
    return cmp(a.evidence ?? "", b.evidence ?? "") <= 0 ? a : b;
  };
  for (const e of edges) {
    const k = edgeKey(e).join("\u0000");
    const prev = byKey.get(k);
    if (!prev) {
      byKey.set(k, e);
      continue;
    }
    const wins = best(prev, e);
    const loses = wins === prev ? e : prev;
    byKey.set(k, wins.evidence === null && loses.evidence !== null ? { ...wins, evidence: loses.evidence } : wins);
  }
  return [...byKey.values()];
}

/**
 * An index JSON written by a newer FlowBrain (`version` greater than `INDEX_VERSION`) is not read halfway: its shape may
 * have fields this version does not know. It says what to do instead of an "unknown field" (dec. 294).
 */
function newestIndex(f: Source, data: unknown, errors: CompilationError[]): boolean {
  const v = (data as { version?: unknown } | null)?.version;
  if (typeof v !== "number" || v <= INDEX_VERSION) return false;
  errors.push({ file: f.path, line: null, message: `indexed by a newer FlowBrain (index version ${v}; this one reads up to ${INDEX_VERSION}): update FlowBrain (\`npx @nicocroce/flowbrain@latest\`) or reindex with this one (\`flowbrain sync --force\`)` });
  return true;
}

function parseJson(f: Source, errors: CompilationError[]): unknown {
  try {
    return JSON.parse(f.content);
  } catch (e) {
    errors.push({ file: f.path, line: null, message: `invalid JSON: ${(e as Error).message}` });
    return undefined;
  }
}

function pathText(path: ReadonlyArray<string | number>): string {
  return path.map((p, i) => (typeof p === "number" ? `[${p}]` : i === 0 ? p : `.${p}`)).join("") || "(root)";
}

/** Translates a zod issue into messages with its path. */
function zodMessages(issue: ZodIssue): Array<{ path: Array<string | number>; message: string }> {
  const field = pathText(issue.path);
  switch (issue.code) {
    case "unrecognized_keys":
      return issue.keys.map((k) => ({ path: [...issue.path, k], message: `unknown field: ${pathText([...issue.path, k])}` }));
    case "invalid_enum_value":
      return [
        {
          path: issue.path,
          message: `${field}: invalid value "${String(issue.received)}"; expected one of: ${issue.options.join(", ")}`,
        },
      ];
    case "invalid_type":
      return [
        {
          path: issue.path,
          message: issue.received === "undefined" ? `${field}: required` : `${field}: expected ${issue.expected}, got ${issue.received}`,
        },
      ];
    default:
      return [{ path: issue.path, message: `${field}: ${issue.message}` }];
  }
}

function sortErrors(errors: CompilationError[]): CompilationError[] {
  return [...errors].sort(
    (a, b) => cmp(a.file, b.file) || (a.line ?? 0) - (b.line ?? 0) || cmp(a.message, b.message),
  );
}
