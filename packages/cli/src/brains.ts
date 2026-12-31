import { readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { keepSeen } from "./rules-review.js";
import { basename, dirname, join, relative, resolve } from "node:path";
import { type ArchitectureRules, loadArchitecture, loadExcluded, type Exclusion, type BriefExtractorReport, bringOldFormat, oldFormatNotices, readExtractorReports, readGraph, readCards, writeAtomic, secretsNotice, maskWithReport, maskSecrets,REGISTRY_FILE, warn, loadNotProduct, type Progress, lightBrain, leftOutTables, cmp, toPosix, sourcesContext, endpointContract, drift, crossDriftOf, filesFidelity, viewerCalls, viewerSymbols, CompileError, onlyInIndex, registryCrossings, answeredCalls, crossBrainUses, isRegistry, readRegistry, MAX_BRAINS, connectionsSummary, crossTraces, type Brain, type TraceSource, type LightBrain, type Contract, type Crossing, type NotProductMark, type Card, type Graph, type Registry } from "@flowbrain/core";
import { draftDir, PENDING_SUMMARY } from "@flowbrain/indexer";
import { writeIndex, merge, IGNORE, index, readRepo, PARSERS, slug, type ExtractorsOptions } from "@flowbrain/parsers";
import { compileDirWithViewer, viewerStructure, brainsViewer, brainsData, type ViewerBrain } from "@flowbrain/viewer";
import { init } from "./init.js";
import { L } from "./locale.js";
import { promotableDrafts, promote } from "./promote.js";
import { extractorNotices, unlinkedNotices } from "./state.js";

/**
 * Several brains: `propose` explores a folder and leaves a draft `flowbrain.yaml` with what it could detect and
 * the questions it cannot answer alone; `apply` creates and indexes each brain from the already reviewed file.
 */

const exists = (p: string) => stat(p).then(() => true, () => false);
/** Manifests that reveal a project in any language (to find repos without `.git`). */
const MANIFESTS = ["package.json", "composer.json", "go.mod", "pyproject.toml", "requirements.txt", "setup.py", "Pipfile", "pom.xml", "build.gradle", "build.gradle.kts", "Gemfile", "pubspec.yaml", "Package.swift", "Cargo.toml", "mix.exs"];
const manifestHas = async (dir: string) =>
  (await Promise.all(MANIFESTS.map((m) => exists(join(dir, m))))).some(Boolean) || (await readdir(dir).catch(() => [] as string[])).some((n) => /\.(csproj|sln)$/.test(n));

/**
 * Repos under a folder: directories with `.git`, or with a manifest if nothing above is a repo. It does not enter a
 * repo, except the starting folder when it has other repos (`.git`) inside.
 */
export async function findRepos(folder: string, depth = 3): Promise<string[]> {
  const out: string[] = [];
  const work = async (dir: string, level: number) => {
    if ((await exists(join(dir, ".git"))) || (level > 0 && (await manifestHas(dir)))) {
      out.push(dir);
      return;
    }
    if (level >= depth) return;
    for (const e of (await readdir(dir, { withFileTypes: true }).catch(() => [])).sort((a, b) => cmp(a.name, b.name))) {
      if (e.isDirectory() && !IGNORE.has(e.name) && !e.name.startsWith(".")) await work(join(dir, e.name), level + 1);
    }
  };
  const root = resolve(folder);
  // A folder that is a repo and also holds other repos inside (a repo that orchestrates clones): those inside count.
  if (await exists(join(root, ".git"))) {
    const nested: string[] = [];
    const find = async (dir: string, level: number) => {
      for (const e of (await readdir(dir, { withFileTypes: true }).catch(() => [])).sort((a, b) => cmp(a.name, b.name))) {
        if (!e.isDirectory() || IGNORE.has(e.name) || e.name.startsWith(".")) continue;
        const d = join(dir, e.name);
        if (await exists(join(d, ".git"))) nested.push(d);
        else if (level < depth) await find(d, level + 1);
      }
    };
    await find(root, 1);
    if (nested.length) return nested.sort(cmp);
  }
  await work(root, 0);
  return out.sort(cmp);
}

/** Code extensions (not configuration or documentation) that reveal there is a program. */
const CODE_EXTENSIONS = /\.(ts|tsx|js|jsx|mjs|cjs|vue|svelte|astro|php|py|go|rb|java|kt|kts|scala|groovy|cs|fs|vb|swift|m|mm|dart|rs|ex|exs|erl|clj|c|cc|cpp|h|hpp|lua|r|sql)$/i;

/** The code extensions of a folder, from the most used to the least (empty: there is no code). */
export function folderLanguages(path: string): string[] {
  const n = new Map<string, number>();
  for (const f of readRepo(path).files) {
    const m = CODE_EXTENSIONS.exec(f);
    if (m) n.set(m[1]!.toLowerCase(), (n.get(m[1]!.toLowerCase()) ?? 0) + 1);
  }
  return [...n.entries()].sort((a, b) => b[1] - a[1] || cmp(a[0], b[0])).map(([e]) => e);
}

/** What is derived is not versioned; pages, drafts and the registry are. */
export async function ensureGitignore(registryFolder: string): Promise<void> {
  if (!(await exists(join(registryFolder, ".gitignore")))) await writeAtomic(join(registryFolder, ".gitignore"), `*/_build/\n${VIEWER_FILE}\n`);
}

export interface DetectedRepo {
  path: string;
  name: string;
  languages: string[];
  /** Frameworks and libraries that reveal the stack, from the declared dependencies. */
  stack: string[];
  endpoints: number;
  screens: number;
  tables: number;
  /** Where the URLs of its HTTP calls come from: a variable (`${env.API}`) or a host, with how many calls. */
  bases: Array<{ base: string; calls: number }>;
}

const STACKS = ["@nestjs/core", "express", "fastify", "koa", "next", "react", "react-native", "vue", "@angular/core", "svelte", "prisma", "typeorm", "kysely", "sequelize", "laravel/framework", "symfony/framework-bundle", "doctrine/orm"];

export async function detectRepo(path: string): Promise<DetectedRepo> {
  const repo = readRepo(path);
  const x = merge(await Promise.all(PARSERS.filter((p) => p.detect(repo)).map((p) => p.extract(repo))));
  const deps = new Set<string>();
  for (const a of repo.files.filter((f) => /(^|\/)(package|composer)\.json$/.test(f) && f.split("/").length <= 4)) {
    try {
      const j = JSON.parse(await readFile(join(repo.root, a), "utf8")) as Record<string, Record<string, string> | undefined>;
      for (const k of ["dependencies", "devDependencies", "require"]) for (const d of Object.keys(j[k] ?? {})) deps.add(d);
    } catch {
      /* manifiesto ilegible: no aporta */
    }
  }
  const bases = new Map<string, number>();
  for (const l of x.calls) {
    const b = l.url.base === "literal" ? (l.url.host ?? "") : l.url.base === "dynamic" ? (/^\$\{[^}]*\}/.exec(l.url.text)?.[0] ?? "") : "";
    if (b) bases.set(b, (bases.get(b) ?? 0) + 1);
  }
  return {
    path: repo.root,
    name: basename(repo.root),
    languages: [...new Set(x.files.map((a) => a.language))].sort(cmp),
    stack: STACKS.filter((p) => deps.has(p)),
    endpoints: x.endpoints.length,
    screens: x.screens.length,
    tables: new Set([...x.models.map((m) => m.table ?? m.name), ...x.tables.map((t) => t.model), ...(x.schema ?? []).map((t) => t.table)].map((t) => t.toLowerCase())).size,
    bases: [...bases.entries()].map(([base, calls]) => ({ base, calls: calls })).sort((a, b) => b.calls - a.calls || cmp(a.base, b.base)),
  };
}

const y = (s: string) => JSON.stringify(s);

/** Proposed `flowbrain.yaml` text: a single brain with everything, what was detected and the open questions. */
export function proposalText(registryFolder: string, name: string, repos: DetectedRepo[], groups: Array<{ name: string; repos: DetectedRepo[] }> = [{ name: name, repos }]): string {
  // Relative if the repo is near the registry (so the file works on another machine); otherwise, absolute.
  const rel = (p: string) => {
    const r = toPosix(relative(resolve(registryFolder), p)) || ".";
    return r.split("/").filter((x) => x === "..").length > 2 ? toPosix(p) : r;
  };
  // Questions are only asked about bases that look like a configuration variable and concentrate calls; the rest stays in `detected`.
  const askable = (b: { base: string; calls: number }) => b.calls >= 3 && /^\$\{[\w.:$>-]+\}$/.test(b.base);
  const questions = [
    groups.length > 1
      ? `There is one brain per repo (${groups.length}). Should some be merged? A brain can hold several repos (up to ${MAX_BRAINS} brains).`
      : `How should these ${repos.length} repos be grouped into brains (up to ${MAX_BRAINS}), and what is each one called? Today they are all in "${name}".`,
    "Does any brain hold outdated information, or one you won't curate? Set `curated: false`: it is indexed without review and every answer warns about it.",
    ...repos.flatMap((r) => r.bases.filter(askable).map((b) => `${r.name} calls through ${b.base} (${b.calls} calls): which service does it point to? If it is in another brain, add a connection with \`by: ${b.base.replace(/^\$\{|\}$/g, "")}\`.`)),
    groups.length > 1 ? "Communication is active between all brains. Set `active: false` on the pairs that don't talk to each other." : "Between which brains should communication be active? Add a pair under `communication` for each one.",
  ];
  const pairs = groups.flatMap((a, i) => groups.slice(i + 1).map((b) => `  - { between: [${a.name}, ${b.name}], active: true }`));
  return [
    "# Brain registry. Written by `flowbrain brains propose`; review it and run `flowbrain brains apply`.",
    "# Paths are relative to this folder. Each brain lives in a subfolder named after it.",
    "version: 1",
    "brains:",
    ...groups.flatMap((g) => [`  - name: ${g.name}`, "    curated: true", "    repos:", ...g.repos.map((r) => `      - path: ${y(rel(r.path))}`)]),
    "",
    "# Communication between brains: without an active pair, a brain knows nothing about the others.",
    ...(pairs.length ? ["communication:", ...pairs] : ["# communication:", "#   - between: [one, other]", "#     active: true"]),
    "",
    "# Declared connections: which service of one brain calls which service of another, and how to tell it apart in the code.",
    "# connections:",
    "#   - from: one/svc-web",
    "#     toward: other/svc-api",
    "#     by: API_URL          # base URL variable or host; optional",
    "",
    "# Questions the tool can't answer on its own. Delete them as you answer them.",
    "questions:",
    ...questions.map((p) => `  - ${y(p)}`),
    "",
    "# What was detected in each repo. Informational: `brains apply` doesn't use it.",
    "detected:",
    ...repos.flatMap((r) => [
      `  - repo: ${y(rel(r.path))}`,
      `    languages: [${r.languages.join(", ")}]`,
      `    stack: [${r.stack.map(y).join(", ")}]`,
      `    endpoints: ${r.endpoints}`,
      `    screens: ${r.screens}`,
      `    tables: ${r.tables}`,
      ...(r.bases.length ? ["    calls_via:", ...r.bases.map((b) => `      - { base: ${y(b.base)}, calls: ${b.calls} }`)] : []),
    ]),
    "",
  ].join("\n");
}

/** `flowbrain brains propose <folder…>`: writes the registry draft. It does not overwrite an existing registry. */
export async function propose(registryFolder: string, folders: string[], asRepo = false): Promise<{ file: string; repos: DetectedRepo[] }> {
  // `asRepo`: each folder is a repo as is, without looking inside.
  const paths = asRepo ? folders.map((c) => resolve(c)) : [...new Set((await Promise.all(folders.map((c) => findRepos(c)))).flat())].sort(cmp);
  const repos: DetectedRepo[] = [];
  for (const r of paths) repos.push(await detectRepo(r));
  const name = slug(basename(resolve(folders[0] ?? registryFolder))) || "principal";
  const file = join(registryFolder, (await isRegistry(registryFolder)) ? "flowbrain.proposal.yaml" : REGISTRY_FILE);
  await writeAtomic(file, proposalText(registryFolder, name, repos));
  return { file: file, repos };
}

/**
 * New registry for `flowbrain install`: all repos in one brain, or one brain per repo with communication
 * active among all. Returns the names of the brains.
 */
/**
 * The applications a single repo holds (a workspace: `packages/app` and `packages/server`), to offer one brain for each.
 * Only if at least two of them are applications (endpoints or screens) and they all fit: a repo with dozens of small
 * libraries is better as one.
 */
export async function workspaceParts(folder: string): Promise<Array<DetectedRepo & { extensions: string[] }>> {
  const found: string[] = [];
  const work = async (dir: string, level: number) => {
    for (const e of (await readdir(dir, { withFileTypes: true }).catch(() => [])).sort((a, b) => cmp(a.name, b.name))) {
      if (!e.isDirectory() || IGNORE.has(e.name) || e.name.startsWith(".")) continue;
      const d = join(dir, e.name);
      if (await manifestHas(d)) found.push(d);
      else if (level < 2) await work(d, level + 1);
    }
  };
  await work(resolve(folder), 1);
  if (found.length < 2 || found.length > MAX_BRAINS) return [];
  const out = [];
  for (const p of found) if (folderLanguages(p).length) out.push({ ...(await detectRepo(p)), extensions: folderLanguages(p) });
  return out.filter((r) => r.endpoints || r.screens).length > 1 ? out : [];
}

export async function createRegistry(registryFolder: string, project: string, paths: string[], split: boolean): Promise<{ file: string; repos: DetectedRepo[]; brains: string[] }> {
  const repos: DetectedRepo[] = [];
  for (const r of paths) repos.push(await detectRepo(r));
  const name = slug(basename(resolve(project))) || "principal";
  const used = new Set<string>();
  const unique = (base: string) => {
    let n = base || "repo";
    for (let i = 2; used.has(n); i++) n = `${base}-${i}`;
    used.add(n);
    return n;
  };
  const groups = split ? repos.map((r) => ({ name: unique(slug(r.name)), repos: [r] })) : [{ name: name, repos }];
  const file = join(registryFolder, REGISTRY_FILE);
  await writeAtomic(file, proposalText(registryFolder, name, repos, groups));
  return { file: file, repos, brains: groups.map((g) => g.name) };
}

export interface BrainResult {
  name: string;
  root: string;
  curated: boolean;
  repos: Array<{ path: string; repo: string | null; error?: string }>;
  nodes: number;
  relations: number;
  /** Pages that were created on their own from the drafts. */
  promoted: number;
  /** Drafts left for review (features of a curated brain, or those that did not compile). */
  drafts: number;
  errors: string[];
  /** Extractors that failed, did not run (not approved or without a sandbox) or returned much less than last time. */
  extractorsNotices?: string[];
  /** What was brought from an earlier FlowBrain's format, and where the copy is. */
  formatNotices?: string[];
  /** Secrets masked when writing the index (how many, of what kind and in which file; never the value). */
  secretsNotices?: string[];
  /** Pieces left with no relation after compiling, one line per type (dec. 325). */
  unlinkedNotices?: string[];
  /** Tables of the database types this code never queries: how many, and what happened with the pages an earlier index gave them. */
  unusedTables?: { total: number; unread: string[]; pending: string[]; removed: string[]; kept: string[] };
  /** How long it took, in milliseconds. */
  ms: number;
}

/**
 * Promotes new drafts without intervention: technical pages always (they come from the code), product ones only
 * in an uncurated brain. If one does not compile, it leaves it in drafts and retries with the rest.
 */
async function promoteOnly(root: string, curated: boolean): Promise<{ promoted: number; errors: string[] }> {
  const errors: string[] = [];
  let promoted = 0;
  const excluded = new Set<string>();
  for (let attempt = 0; attempt < 6; attempt++) {
    const ids = (await promotableDrafts(root)).filter((c) => c.status === "new" && !excluded.has(c.target) && (c.target.startsWith("technology/") || !curated)).map((c) => c.origin);
    if (!ids.length) break;
    const r = await promote(root, { ids, write: true });
    promoted += r.moved.length;
    if (!r.errors.length) break;
    // Each error starts with the file of the page that does not compile: those go back to being a draft.
    const bad = new Set(r.errors.map((e) => /^((?:technology|product)\/[^:]+\.md)/.exec(e)?.[1]).filter((x): x is string => !!x));
    if (!bad.size) {
      errors.push(...r.errors);
      break;
    }
    for (const m of bad) excluded.add(m);
    errors.push(...r.errors.filter((e) => [...bad].some((m) => e.startsWith(m))));
  }
  return { promoted: promoted, errors: errors };
}

/** A table page as `flowbrain draft` leaves it, with nothing anybody wrote: no summary, no relations, no text of its own. */
function untouchedTablePage(text: string): boolean {
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (!m || !/^type: table$/m.test(m[1]!) || !m[1]!.includes(`summary: "${PENDING_SUMMARY}"`)) return false;
  if (m[1]!.split("\n").some((l) => !/^(?:id|type|name|summary|aliases): /.test(l))) return false;
  const body = m[2]!.replace(/<!-- brain:backlinks:start -->[\s\S]*?<!-- brain:backlinks:end -->/, "").trim();
  return /^# [^\n]+\n+Declared in `[^`\n]+`; no access detected yet\.\n+## Open questions\n+- Which database does it live in\?[^\n]*$/.test(body);
}

/**
 * Removes the pages of tables this code never queries (`remove`), or says which ones would go. A page somebody completed, or that
 * another page names, stays: `kept`.
 */
async function pruneTables(root: string, ids: string[], remove: boolean): Promise<{ pending: string[]; removed: string[]; kept: string[] }> {
  const out = { pending: [] as string[], removed: [] as string[], kept: [] as string[] };
  if (!ids.length) return out;
  const pages: Array<[string, string]> = [];
  for (const d of await readdir(root, { withFileTypes: true })) {
    if (!d.isDirectory() || d.name === "_build") continue;
    for (const f of await readdir(join(root, d.name), { recursive: true })) if (/\.(?:md|ya?ml)$/.test(f)) pages.push([join(d.name, f), await readFile(join(root, d.name, f), "utf8")]);
  }
  const text = new Map(pages);
  // Which ids each page names, besides its own.
  const wanted = new Set(ids), named = new Set<string>();
  for (const [path, t] of pages) for (const m of t.replace(/<!-- brain:backlinks:start -->[\s\S]*?<!-- brain:backlinks:end -->/, "").matchAll(/\btable-[a-z0-9]+(?:-[a-z0-9]+)*/g)) if (wanted.has(m[0]) && basename(path) !== `${m[0]}.md`) named.add(m[0]);
  for (const id of ids) {
    const path = join("technology", `${id}.md`), t = text.get(path);
    if (t === undefined || named.has(id) || !untouchedTablePage(t)) out.kept.push(id);
    else if (!remove) out.pending.push(id);
    else {
      // Its draft too: the next run would turn it into a page again.
      for (const [p] of pages) if (basename(p) === `${id}.md`) await rm(join(root, p));
      out.removed.push(id);
    }
  }
  return out;
}

/** Creates and indexes a brain: drafts → pages → each repo's index → second pass → compile. */
export async function applyBrain(c: Brain, progress?: Progress, requested?: ExtractorsOptions, prune = false): Promise<BrainResult> {
  const start = Date.now();
  const res: BrainResult = { name: c.name, root: c.root, curated: c.curated, repos: [], nodes: 0, relations: 0, promoted: 0, drafts: 0, errors: [], ms: 0 };
  await keepSeen(c.root);
  // How much each extractor returned before this run: the passes below overwrite the report.
  const extractors: ExtractorsOptions = { ...requested, baseline: await readExtractorReports(c.root) };
  // A brain of an earlier FlowBrain is brought to this format first: `init` compiles, and compile cannot read it. Nobody
  // watches an automatic indexing, so that one does not touch the pages.
  res.formatNotices = oldFormatNotices(await bringOldFormat(c.root, { pages: extractors.automatic !== true }));
  try {
    await init(c.root);
  } catch (e) {
    // The index of before does not match the pages of now: it is replaced below, and compiled again at the end.
    if (!onlyInIndex(e)) throw e;
  }
  const indexable: Array<{ path: string; repo: string }> = [];
  // Three rounds per repo: drafts and two index passes.
  const returned = (repo: string, n: number, pass: number) => warn(progress, { stage: "repo", repo, n, of: c.repos.length, pass: pass, passes: 3 });
  for (const [i, r] of c.repos.entries()) {
    returned(r.id ?? basename(r.path), i + 1, 1);
    if (!(await exists(r.path))) {
      res.repos.push({ path: r.path, repo: null, error: L("the folder does not exist", "la carpeta no existe") });
      continue;
    }
    try {
      const d = await draftDir(r.path, c.root, { ...(r.id ? { repo: r.id } : {}), ...(progress ? { progress: progress } : {}), extractors });
      warn(progress, { stage: "pages" });
      const p = await promoteOnly(c.root, c.curated);
      res.promoted += p.promoted;
      res.errors.push(...p.errors);
      indexable.push({ path: r.path, repo: d.repo });
      res.repos.push({ path: r.path, repo: d.repo });
    } catch (e) {
      res.repos.push({ path: r.path, repo: null, error: (e as Error).message });
    }
  }
  // Two passes: in the first each repo leaves its contracts; in the second calls are joined to endpoints of
  // any repo of the brain, regardless of the order in which they were indexed.
  const unused = new Map<string, string | null>(), used = new Set<string>(), unread: string[] = [];
  for (let pass = 0; pass < 2; pass++) {
    for (const [i, r] of indexable.entries()) {
      returned(r.repo, i + 1, pass + 2);
      try {
        const ix = await index(r.path, c.root, { repo: r.repo, ...(progress ? { progress: progress } : {}), extractors });
        if (pass === 0) {
          for (const t of ix.unusedTables ?? []) unused.set(t.table, t.id ?? null);
          unread.push(...(ix.unreadQueries ?? []));
          for (const e of [...ix.edges, ...ix.accesses]) used.add(e.to);
          for (const t of ix.files.schema ?? []) if (!ix.unusedTables?.some((u) => u.id === t.table)) used.add(t.table);
        }
        if (pass === 1) res.extractorsNotices = [...(res.extractorsNotices ?? []), ...extractorNotices(ix)];
        await writeIndex(c.root, ix, pass === 1 ? { onMask: (a) => (res.secretsNotices ??= []).push(a) } : {});
      } catch (e) {
        // A repo that could not be read may be the one that uses the tables: nothing is removed.
        if (pass === 0) prune = false;
        if (pass === 1) res.repos.find((x) => x.path === r.path)!.error = (e as Error).message;
      }
    }
    // Between the two passes: the second one already indexes without the pages that go.
    if (pass === 0 && unused.size) {
      const ids = [...unused.values()].filter((id): id is string => id !== null && !used.has(id)).sort(cmp);
      const p = await pruneTables(c.root, ids, prune);
      res.unusedTables = { total: unused.size, unread, ...p };
    }
  }
  try {
    const { outputs: outputs } = await compileDirWithViewer(c.root, progress);
    res.nodes = outputs.graph.nodes.length;
    res.relations = outputs.graph.edges.length;
    const loose = unlinkedNotices(outputs.graph);
    if (loose.length) res.unlinkedNotices = loose;
  } catch (e) {
    if (!(e instanceof CompileError)) throw e;
    res.errors.push(e.message);
  }
  res.drafts = (await promotableDrafts(c.root)).filter((b) => b.status !== "equal").length;
  res.ms = Date.now() - start;
  return res;
}

/**
 * `flowbrain brains apply [name]`. A repo that fails is noted in its result and the rest go on.
 * `onFinish` receives each brain as soon as it finishes (to show its summary without waiting for the rest).
 */
export async function apply(registry: Registry, only?: string, options: { progress?: Progress; onFinish?: (r: BrainResult) => void; extractors?: ExtractorsOptions; prune?: boolean } = {}): Promise<BrainResult[]> {
  const out: BrainResult[] = [];
  const chosen = registry.brains.filter((c) => !only || c.name === only);
  for (const [i, c] of chosen.entries()) {
    warn(options.progress, { stage: "brain", brain: c.name, n: i + 1, of: chosen.length });
    const r = await applyBrain(c, options.progress, options.extractors, options.prune);
    out.push(r);
    warn(options.progress, { stage: "brain_ready", brain: c.name, n: i + 1, of: chosen.length, ms: r.ms, failed: r.repos.filter((x) => x.error).length });
    options.onFinish?.(r);
  }
  return out;
}

/** `flowbrain brains`: what is in the registry and what state each brain is in. */
export async function list(folder: string): Promise<string> {
  const r = await readRegistry(folder);
  const lines: string[] = [];
  for (const c of r.brains) {
    let graph = L("not indexed (run flowbrain brains apply)", "sin indexar (corré flowbrain brains apply)");
    try {
      const g = (await readGraph(c.root));
      graph = L(`${g.nodes.length} nodes, ${g.edges.length} relations`, `${g.nodes.length} nodos, ${g.edges.length} relaciones`);
    } catch {
      /* not compiled */
    }
    const neighbors = r.neighbors(c.name).map((v) => v.name);
    lines.push(`${c.name}${c.curated ? "" : L(" (not curated)", " (sin curar)")}: ${graph}`, `  ${L("folder", "carpeta")}: ${c.root}`, ...c.repos.map((x) => `  repo: ${x.path}`), `  ${L("talks to", "comunicado con")}: ${neighbors.length ? neighbors.join(", ") : L("none", "ninguno")}`);
  }
  if (r.connections.length) lines.push(L("declared connections:", "conexiones declaradas:"), ...r.connections.map((x) => `  ${x.from.brain}/${x.from.svc} → ${x.toward.brain}/${x.toward.svc}${x.by ? L(` (through ${x.by})`, ` (por ${x.by})`) : ""}`));
  return lines.join("\n") + "\n";
}

export const VIEWER_FILE = "flowbrain.html";

/**
 * Viewer of the whole registry: one brain drawn for each compiled brain, and between them the calls that cross
 * (only among those with communication active). Returns the path written, or `null` if nothing is compiled.
 */
export async function writeViewer(registry: Registry, progress?: Progress, maskTo?: (notice: string) => void): Promise<string | null> {
  warn(progress, { stage: "viewer", all: true });
  const raw = await viewerHtmlRaw(registry);
  if (raw === null) return null;
  // A secret that reached the graph (from a page, from an old index) is not written in the clear: it is masked and reported.
  const { text: html, findings: findings } = maskWithReport(raw);
  if (findings.length) maskTo?.(secretsNotice(findings, VIEWER_FILE));
  const file = join(registry.folder, VIEWER_FILE);
  await writeAtomic(file, html);
  return file;
}

/**
 * Everything the viewer computes for each compiled brain of the registry, with the crossings between them: their fidelity, their
 * symbols and their drift (with the same rule for all: what another connected brain serves or calls is not drift).
 * It is used by the viewer page and, to measure what a drift request fixed, by the agent (`brainDrift`).
 */
async function analyzeRegistry(registry: Registry) {
  const visibleBrains: ViewerBrain[] = [];
  const sources: TraceSource[] = [];
  const light = new Map<string, LightBrain>();
  const withIndex: Array<{ visible: ViewerBrain; features: Card[]; extractions: string[]; files: string[]; contracts: Contract[]; notProduct: NotProductMark[]; extractors: BriefExtractorReport[]; excluded: Exclusion[]; rules: ArchitectureRules | null }> = [];
  for (const c of registry.brains) {
    let graph: Graph;
    try {
      graph = (await readGraph(c.root));
    } catch {
      continue;
    }
    const features = await readCards(c.root);
    const dir = join(c.root, "_build/extraction");
    const extractions = await Promise.all((await readdir(dir).catch(() => [] as string[])).filter((n) => n.endsWith(".json")).sort(cmp).map((n) => readFile(join(dir, n), "utf8")));
    const visible: ViewerBrain = { name: c.name, unreviewed: !c.curated, graph, features: features, leftOut: leftOutTables(extractions) };
    visibleBrains.push(visible);
    const dirA = join(c.root, "_build/files");
    const files = await Promise.all((await readdir(dirA).catch(() => [] as string[])).filter((n) => n.endsWith(".json")).sort(cmp).map((n) => readFile(join(dirA, n), "utf8")));
    light.set(c.name, lightBrain(c.name, graph, extractions, files));
    sources.push({ name: c.name, graph, extractions: extractions, files: files });
    const dirC = join(c.root, "_build/contracts");
    const contracts = await Promise.all((await readdir(dirC).catch(() => [] as string[])).filter((n) => n.endsWith(".json")).sort(cmp).map(async (n) => JSON.parse(await readFile(join(dirC, n), "utf8")) as Contract));
    visible.contracts = contracts;
    if (files.length) withIndex.push({ visible, features: features, extractions: extractions, files: files, contracts: contracts, notProduct: await loadNotProduct(c.root), extractors: await readExtractorReports(c.root), rules: await loadArchitecture(c.root), excluded: await loadExcluded(c.root) });
  }
  if (!visibleBrains.length) return null;
  const all = registryCrossings([...light.values()], registry.connected, registry.connections, registry.internal, registry.external);
  const crossings: Crossing[] = all.crossings;
  // Fidelity of each brain: a call that crosses to another brain counts as joined; one that reaches none, as missing.
  const contexts = new Map(withIndex.map((x) => [x.visible.name, { ...sourcesContext(x.visible.graph, x.features, x.files, x.extractions, x.contracts), ...(x.rules ? { architectureRules: x.rules } : {}), excluded: x.excluded }]));
  // The fields of a call that another brain serves are compared with the endpoint's contract in that brain.
  const contractOf = (brain: string, endpoint: string) => (contexts.has(brain) ? endpointContract(contexts.get(brain)!, endpoint) : null);
  for (const x of withIndex) {
    // Joined counts the one that crosses to another brain and the one the registry declares internal to the service itself.
    const cross = new Set([...crossings.filter((k) => k.from.brain === x.visible.name).map((k) => k.from.evidence), ...all.internal.filter((k) => k.brain === x.visible.name).map((k) => k.evidence)]);
    const ctx = contexts.get(x.visible.name)!;
    const answered = answeredCalls(ctx, x.visible.name, registry);
    x.visible.fidelity = { ...filesFidelity(ctx, { cross: cross, answered, notProduct: x.notProduct }), extractors: x.extractors, structure: viewerStructure(ctx) };
    x.visible.code = viewerSymbols(ctx);
    // From the folder that holds `.flowbrain`, where the person's agent works; a repo beside it goes with `../`.
    const project = basename(registry.folder) === ".flowbrain" ? dirname(registry.folder) : registry.folder, own = registry.brain(x.visible.name)?.root;
    if (own && ctx.code) x.visible.roots = Object.fromEntries(Object.entries(ctx.code.roots).map(([repo, root]) => [repo, toPosix(relative(project, resolve(own, root)))]));
    x.visible.calls = viewerCalls(ctx);
    // And its drift, with the same rule: what another connected brain serves or calls is not drift.
    const neighbors = visibleBrains.map((v) => v.name).filter((n) => n !== x.visible.name && registry.connected(x.visible.name, n));
    x.visible.drift = drift(ctx, { budget_tokens: null, notProduct: x.notProduct, external: answered.external, ...(visibleBrains.length > 1 ? { cross: { ...crossDriftOf(x.visible.name, all, neighbors), contractOf: contractOf } } : {}) }) as unknown as NonNullable<ViewerBrain["drift"]>;
  }
  return { visible: visibleBrains, crossings: crossings, light: light, sources: sources };
}

/** A brain's drift as the viewer sees it, crossed with the others (`null` if it is not compiled or has no index). */
export async function brainDrift(registry: Registry, name: string): Promise<NonNullable<ViewerBrain["drift"]> | null> {
  return (await analyzeRegistry(registry))?.visible.find((v) => v.name === name)?.drift ?? null;
}

/** A brain's fidelity as the viewer sees it: with what other brains serve and what a person answered (`null` like `brainDrift`). */
export async function brainFidelity(registry: Registry, name: string): Promise<NonNullable<ViewerBrain["fidelity"]> | null> {
  return (await analyzeRegistry(registry))?.visible.find((v) => v.name === name)?.fidelity ?? null;
}

/** The page of the whole-registry viewer, without writing it (`null` if no brain is compiled). */
export async function viewerHtml(registry: Registry): Promise<string | null> {
  const html = await viewerHtmlRaw(registry);
  return html === null ? null : maskSecrets(html);
}

/**
 * What the viewer page carries, as data: the same the page is made of (ids with their brain's prefix, the cards, the symbols,
 * the drift and the traces between brains). `null` if no brain is compiled. The Changes screens compute on it in the server.
 */
export async function registryViewerData(registry: Registry): Promise<ReturnType<typeof brainsData> | null> {
  const a = await analyzeRegistry(registry);
  if (!a) return null;
  return brainsData(...viewerArgs(registry, a));
}

function viewerArgs(registry: Registry, a: NonNullable<Awaited<ReturnType<typeof analyzeRegistry>>>): Parameters<typeof brainsData> {
  const { visible: visible, crossings: crossings, light: light, sources: sources } = a;
  const connections = connectionsSummary(crossings, registry.connections.filter((x) => registry.connected(x.from.brain, x.toward.brain)));
  return [visible, crossings, connections, crossTraces(sources, crossings), crossBrainUses([...light.values()])];
}

/** The page as it comes out of the viewer, before masking secrets: it is never written or served like this. */
async function viewerHtmlRaw(registry: Registry): Promise<string | null> {
  const a = await analyzeRegistry(registry);
  if (!a) return null;
  return brainsViewer(...viewerArgs(registry, a));
}
