import { execFile } from "node:child_process";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import {
  architecture, cycleAllowed, IS_TEST, loadContext, parts as symbolParts, placesAfter, placesOfOther, QueryError, risk, scopeDiff, sharedOf, splitByPrefix, symbolsIn, toPosix, withoutPrefix, withPrefix,
  type ChangeReach, type Context, type Places, type Registry, type Shared,
} from "@flowbrain/core";
import { createMulti } from "@flowbrain/mcp";
import { listExtractors } from "@flowbrain/parsers";
import { VERSION } from "../init.js";
import { L } from "../locale.js";
import { indexedRepos } from "../state.js";
import { diffReader } from "./diff.js";
import { git, hideCredentials, mapLimit } from "./git.js";
import { conflictFiles, readOpenPrs, type OpenPr } from "./list.js";
import type { PrReader, RemoteRepo } from "./providers.js";
import type { ChangePart, ChangeTarget } from "./target.js";

/**
 * `flowbrain pr`: what the pull request of this checkout reaches, and which other open pull requests touch the same. It is
 * made for CI, so the only index is the one of the checkout: the others are read in its lines (`placesOfOther`).
 */

type Named = { id: string; name: string };
export interface PrOverlap extends Shared {
  number: number;
  title: string;
  url: string;
  author: string | null;
  draft: boolean;
  /** One of the two leaves from the other: they share its code on purpose. */
  stacked?: "on_this" | "under_this";
  /** Files git cannot merge if both go in. `null`: git could not tell. */
  conflicts: string[] | null;
  /** Files both change. */
  files: string[];
  /** `clash`: git cannot join them. `same`: the same function, or one uses what the other changes. `near`: only the same file, constant, type, endpoint or table. */
  level: "clash" | "same" | "near" | "none";
}
export interface PrReport {
  pr: { number: number; title: string; url: string } | null;
  /** The pull request comes from a fork: its token cannot comment. */
  fork: boolean;
  head: string;
  /** Branch it goes into. */
  into: string;
  files: number;
  level: ChangeReach["level"];
  features: Named[];
  screens: Named[];
  endpoints: Named[];
  tables: Array<Named & { writes: boolean }>;
  otherRepos: string[];
  /** Changed functions nobody is seen calling: what they reach is not known. */
  noKnownCaller: string[];
  /** Files in which it already clashes with the branch it goes into, as that branch is now. */
  clashes: string[];
  /** The open pull requests it was compared with, the ones that share nothing included. `null`: they could not be read. */
  others: PrOverlap[] | null;
  /** The ones that could not be compared, and why. */
  unread: Array<{ number: number; title: string; url: string; why: string }>;
  /** Imports this change writes that break a rule of the project, or that are part of an import cycle (dec. 408). Not the ones that were there. */
  architecture: { broken: Array<{ rule: string; why?: string; at: string; to: string }>; cycles: Array<{ files: number; at: string; to: string }> };
  /** What makes this answer incomplete as a whole: a person has to see it before trusting the rest. */
  missing: string[];
  /** What is not known of some files or functions. */
  notices: string[];
}

const LEVELS: ChangeReach["level"][] = ["low", "medium", "high"];
const real = (p: string) => realpath(p).catch(() => p);
const topOf = async (folder: string) => {
  const top = (await git(folder, ["rev-parse", "--show-toplevel"]).catch(() => "")).trim();
  return top ? real(top) : null;
};

/** The clone to look at (the one the terminal is in, or the only one there is) and what the brains index of it. */
async function cloneOf(registry: Registry, cwd: string): Promise<{ top: string; parts: ChangePart[] }> {
  const all: Array<{ top: string; brain: string; root: string; own: string }> = [];
  for (const b of registry.brains) for (const r of b.repos) {
    const top = await topOf(r.path);
    if (top) all.push({ top, brain: b.name, root: b.root, own: await real(r.path) });
  }
  const here = await topOf(cwd), tops = new Set(all.map((x) => x.top));
  const top = here && tops.has(here) ? here : tops.size === 1 ? [...tops][0]! : null;
  if (!top) throw new QueryError("invalid_parameter", L("run flowbrain pr inside the repository of the pull request: this folder is not one of the project's", "corré flowbrain pr dentro del repositorio del PR: esta carpeta no es uno de los del proyecto"));
  const parts: ChangePart[] = [];
  for (const x of all.filter((y) => y.top === top)) {
    const indexed = await Promise.all((await indexedRepos(x.root)).map(async (i) => ({ id: i.repo, clone: i.clone ? await real(i.clone) : null })));
    const prefix = toPosix(relative(top, x.own));
    if (!parts.some((p) => p.prefix === prefix)) parts.push({ brain: x.brain, repoId: indexed.find((i) => i.clone === x.own)?.id ?? null, prefix });
  }
  return { top, parts };
}

/** The number of the pull request a CI is running for: GitHub Actions leaves it in the event, Bitbucket Pipelines in a variable. */
export async function prOfCi(env: NodeJS.ProcessEnv): Promise<number | null> {
  if (env["GITHUB_EVENT_PATH"]) {
    const event = await readFile(env["GITHUB_EVENT_PATH"], "utf8").then((t) => JSON.parse(t) as { pull_request?: { number?: unknown } }, () => null);
    if (typeof event?.pull_request?.number === "number") return event.pull_request.number;
  }
  return Number(env["BITBUCKET_PR_ID"]) || null;
}

/** The branch the clone's remote points to by default. */
async function defaultBase(top: string): Promise<{ name: string; sha: string } | null> {
  const head = (await git(top, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"], { ok: [1] }).catch(() => "")).trim();
  for (const ref of [head, "origin/main", "origin/master", "main", "master"].filter(Boolean)) {
    const sha = (await git(top, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { ok: [1] }).catch(() => "")).trim();
    if (sha) return { name: ref.replace(/^origin\//, ""), sha };
  }
  return null;
}

const change = (clone: string, base: string, head: string): ChangeTarget => ({ id: "", brain: "", brains: [], repoId: null, name: "", clone, base, head, checkout: null, uncommitted: false });
const isAncestor = (top: string, a: string, b: string) => git(top, ["merge-base", "--is-ancestor", a, b]).then(() => true, () => false);

/** The places of one part of the repo, with their paths as its brain knows them. */
const scopedPlaces = (places: Map<string, Places>, prefix: string, all: string[]) => {
  const inside = splitByPrefix(places.keys(), all).get(prefix) ?? [];
  return new Map(inside.map((p) => [withoutPrefix(p, prefix), places.get(p)!]));
};

export interface PrOptions { number?: number | undefined; cwd: string; env: NodeJS.ProcessEnv; reader?: PrReader; fetch?: boolean }

export async function prReport(registry: Registry, folder: string, options: PrOptions): Promise<{ report: PrReport; host: RemoteRepo | null }> {
  const { top, parts } = await cloneOf(registry, options.cwd);
  if ((await git(top, ["rev-parse", "--is-shallow-repository"])).trim() === "true") throw new QueryError("invalid_parameter", L("this clone has only its last commits, so two pull requests cannot be compared: bring its whole history (git fetch --unshallow, or fetch-depth: 0 in actions/checkout)", "este clon tiene solo los últimos commits y así no se pueden comparar dos PRs: traé toda su historia (git fetch --unshallow, o fetch-depth: 0 en actions/checkout)"));
  const head = (await git(top, ["rev-parse", "HEAD"])).trim();
  const open = await readOpenPrs(top, options.reader, options.fetch !== false);

  // Which one is this: the number given, the one the CI runs for, or the one of the active branch.
  const branch = (await git(top, ["symbolic-ref", "--quiet", "--short", "HEAD"], { ok: [1] }).catch(() => "")).trim();
  const asked = options.number ?? (await prOfCi(options.env)), notices: string[] = [], missing: string[] = [];
  const own = open.prs.find((x) => (asked ? x.pr.number === asked : !!branch && x.pr.headRepo === null && x.pr.branch === branch)) ?? null;
  if (asked && !own && !open.error) throw new QueryError("unknown_node", L(`pull request ${asked} is not open in this repository`, `el PR ${asked} no está abierto en este repositorio`));
  if (own?.why) throw new QueryError("invalid_parameter", L(`pull request ${own.pr.number} could not be read: ${own.why}`, `no se pudo leer el PR ${own.pr.number}: ${own.why}`));
  // A CI checks out the pull request already joined to its base: that contains its commits too.
  if (own && !(await isAncestor(top, own.pr.headSha, head))) throw new QueryError("invalid_parameter", L(`the checkout does not have the code of pull request ${own.pr.number}: check out its branch, index it and run this again`, `el checkout no tiene el código del PR ${own.pr.number}: pasate a su rama, indexala y volvé a correr esto`));

  const fallback = own ? null : await defaultBase(top);
  if (!own && !fallback) throw new QueryError("invalid_parameter", L("there is no pull request for this branch and no main branch to compare it with", "esta rama no tiene PR ni hay una rama principal con la cual compararla"));
  const into = own ? own.pr.base : fallback!.name;
  const tip = own ? ((await git(top, ["rev-parse", "--verify", "--quiet", `refs/flowbrain/base/${into}^{commit}`], { ok: [1, 128] }).catch(() => "")).trim() || own.base!) : fallback!.sha;
  const base = (await git(top, ["merge-base", tip, head], { ok: [1] })).trim();
  if (!base) throw new QueryError("invalid_parameter", L(`this code shares no commit with ${into}`, `este código no comparte ningún commit con ${into}`));

  const mine = change(top, base, head);
  const [files, raw] = await Promise.all([diffReader.files(mine), diffReader.raw(mine)]);
  const paths = files.map((f) => f.path), split = splitByPrefix(paths, parts.map((p) => p.prefix));
  const touched = parts.filter((p) => split.has(p.prefix));
  for (const p of touched) if (!p.repoId) throw new QueryError("invalid_parameter", L(`${p.prefix || top} is not indexed: run flowbrain brains apply`, `${p.prefix || top} no está indexado: corré flowbrain brains apply`));
  // A document or a lock file reaches no function: only code that no brain reads leaves something unknown.
  const outside = files.filter((f) => f.kind === "product" && ![...split.values()].some((x) => x.includes(f.path))).map((f) => f.path);
  if (outside.length) notices.push(L(`files outside every folder the brains index, so what they reach is not known: ${outside.join(", ")}`, `archivos fuera de las carpetas que indexan los cerebros, así que no se sabe qué alcanzan: ${outside.join(", ")}`));

  const report: PrReport = {
    pr: own ? { number: own.pr.number, title: own.pr.title, url: own.pr.url } : null, fork: own ? own.pr.headRepo !== null : false, head, into, files: files.length,
    level: "low", features: [], screens: [], endpoints: [], tables: [], otherRepos: [], noKnownCaller: [], clashes: (await conflictFiles(top, tip, head)) ?? [], others: null, unread: [], architecture: { broken: [], cycles: [] }, missing, notices,
  };

  // ---- what it reaches
  const multi = createMulti(folder, { cwd: top });
  const contexts = new Map<string, Context>();
  for (const p of parts) if (p.repoId && !contexts.has(p.brain)) contexts.set(p.brain, await loadContext(registry.brain(p.brain)!.root));
  const add = <T extends Named>(into: T[], x: T) => { if (!into.some((y) => y.id === x.id)) into.push(x); };
  for (const p of touched) {
    const ctx = contexts.get(p.brain)!, ix = ctx.code;
    if (!ix) throw new QueryError("invalid_parameter", L(`${p.brain} has no code index: run flowbrain brains apply`, `${p.brain} no tiene índice de código: corré flowbrain brains apply`));
    // Every line below is a line of the indexed code: with another commit they would name other functions.
    if (ix.commits[p.repoId!] !== head) throw new QueryError("invalid_parameter", L(`the index of ${p.brain} is not of this commit: run flowbrain sync`, `el índice de ${p.brain} no es de este commit: corré flowbrain sync`));
    // What a test reaches is not what the change reaches, and a helper of a test has no caller to look for.
    const diff = scopeDiff(raw, new Set(split.get(p.prefix)!.filter((f) => !IS_TEST.test(f))), p.prefix);
    if (!diff) continue;
    const edited = Object.keys(ix.dirtyFiles?.[p.repoId!] ?? {}).filter((f) => split.get(p.prefix)!.includes(withPrefix(f, p.prefix)));
    if (edited.length) missing.push(L(`these files had uncommitted changes when they were indexed, so what is said about them may be off: ${edited.join(", ")}`, `estos archivos tenían cambios sin commitear al indexar, así que lo que se dice de ellos puede no ser exacto: ${edited.join(", ")}`));
    // ---- what it does to the architecture: only by the lines it writes, so what was already there is not put on it
    const mineToo = scopedPlaces(placesAfter(raw), p.prefix, parts.map((x) => x.prefix)), house = architecture(ctx, { repo: p.repoId! });
    const writes = (ev: string) => {
      const m = /^[^:]+:(.+)#L(\d+)$/.exec(ev), at = m && mineToo.get(m[1]!), line = Number(m?.[2]);
      return !!at && [...at.ranges, ...at.added].some(([a, b]) => line >= a && line <= b);
    };
    const shown = (id: string) => withPrefix(id.slice(id.indexOf(":") + 1), p.prefix);
    for (const v of house.violations) if (v.accepted === undefined && writes(v.ev)) { const r = house.rules[v.rule]!; report.architecture.broken.push({ rule: r.says, ...(r.why ? { why: r.why } : {}), at: shown(v.ev.replace("#L", ":")), to: shown(v.to) }); }
    for (const c of house.cycles) {
      // One an index closes is not the change's doing: any file the index passes on joins it.
      if (c.onlyTypes || c.onlyThrough || c.accepted !== undefined || cycleAllowed(ctx.architectureRules ?? { noCycles: [] }, c)) continue;
      const own = [...c.cut, ...c.example].find((e) => writes(e.ev));
      if (own) report.architecture.cycles.push({ files: c.files.length, at: shown(own.ev.replace("#L", ":")), to: shown(own.to) });
    }
    const args = { diff, repo: p.repoId!, budget_tokens: null };
    const r = risk(ctx, args);
    const cross = (await (await multi.resolve(p.brain)).annotate("risk", args, r)) as { calledFromOtherBrains?: { calls: Array<{ brain: string; screens?: string[] }> } };
    const named = (id: string, brain = p.brain, at: Context | undefined = ctx): Named => ({ id: `${brain}/${id}`, name: at?.node.get(id)?.name ?? id });
    for (const x of r.features) add(report.features, named(x));
    for (const x of r.screens) add(report.screens, named(x));
    for (const x of r.endpoints) add(report.endpoints, named(x));
    for (const x of r.tables) { const id = x.slice(x.lastIndexOf(" ") + 1); add(report.tables, { ...named(id), writes: x.includes("writes_to") }); }
    const calls = cross.calledFromOtherBrains?.calls ?? [];
    for (const c of calls) {
      const root = registry.brain(c.brain)?.root;
      if (root && !contexts.has(c.brain)) contexts.set(c.brain, await loadContext(root));
      for (const s of c.screens ?? []) add(report.screens, { ...named(s, c.brain, contexts.get(c.brain)) });
    }
    report.otherRepos.push(...r.otherRepos.map((x) => `${p.brain}/${x}`), ...calls.map((c) => c.brain));
    report.noKnownCaller.push(...(r.noKnownCaller ?? []));
    notices.push(...r.notices.filter((x) => !x.startsWith("no known caller")).map((x) => (p.prefix ? `${p.prefix}: ${x}` : x)));
    const level = calls.length ? "high" : (r.level as ChangeReach["level"]);
    if (LEVELS.indexOf(level) > LEVELS.indexOf(report.level)) report.level = level;
  }
  report.otherRepos = [...new Set(report.otherRepos)].sort();

  // ---- what makes this answer incomplete
  const brains = new Set(touched.map((p) => p.brain)), absent = new Set<string>();
  for (const b of brains) {
    const off = (await listExtractors(registry.brain(b)!.root)).filter((e) => !e.approved);
    if (off.length) missing.push(L(`${off.length} extractors of ${b} did not run, because they are not approved here: what they add to the graph is missing, or is from an earlier run`, `${off.length} extractores de ${b} no corrieron, porque no están aprobados acá: lo que suman al grafo falta, o es de una corrida anterior`));
    for (const n of registry.neighbors(b)) if (!(await loadContext(n.root).then((c) => !!c.code, () => false))) absent.add(n.name);
  }
  if (absent.size) missing.push(L(`these brains are not indexed here, so what they use of this code is not counted: ${[...absent].sort().join(", ")}`, `estos cerebros no están indexados acá, así que no se cuenta lo que usan de este código: ${[...absent].sort().join(", ")}`));

  // ---- the other open pull requests
  if (open.error) {
    missing.push(L(`the open pull requests could not be read, so it is not known whether another one touches the same: ${open.error}`, `no se pudieron leer los PRs abiertos, así que no se sabe si otro toca lo mismo: ${open.error}`));
    return { report, host: open.host };
  }
  const scope = scopedPlaces;
  const prefixes = parts.map((p) => p.prefix), after = placesAfter(raw);
  const symbolsOf = new Map(touched.map((p) => [p.prefix, symbolsIn(contexts.get(p.brain)!.code!, p.repoId!, scope(after, p.prefix, prefixes))]));
  const changed = new Set(files.flatMap((f) => (f.from ? [f.path, f.from] : [f.path])));
  const since = new Map<string, Promise<string>>();
  const sinceOf = (from: string) => since.get(from) ?? since.set(from, from === head ? Promise.resolve("") : diffReader.raw(change(top, from, head))).get(from)!;

  const compare = async (x: OpenPr): Promise<PrOverlap> => {
    const { pr } = x, theirs = change(top, x.base!, pr.headSha);
    const places = placesOfOther(await diffReader.raw(theirs), await sinceOf(x.base!));
    const shared: Shared = { same: [], uses: [], data: [], endpoints: [], tables: [] };
    for (const p of touched) {
      const got = sharedOf(contexts.get(p.brain)!.code!, symbolsOf.get(p.prefix)!, symbolsIn(contexts.get(p.brain)!.code!, p.repoId!, scope(places, p.prefix, prefixes)));
      shared.same.push(...got.same);
      shared.uses.push(...got.uses);
      shared.data.push(...got.data);
      const name = (id: string) => contexts.get(p.brain)!.node.get(id)?.name ?? id;
      shared.endpoints.push(...got.endpoints.map(name));
      shared.tables.push(...got.tables.map(name));
    }
    const inTheirs = own && (pr.base === own.pr.branch || (await isAncestor(top, own.pr.headSha, pr.headSha)));
    const stacked = inTheirs ? "on_this" : (own && own.pr.base === pr.branch && pr.headRepo === null) || (await isAncestor(top, pr.headSha, head)) ? "under_this" : undefined;
    // Joining the two also joins what each one has of the main branch: a clash is theirs only if both changed that file, and
    // if neither clashes there with the branch it goes into, which has to be solved whatever the other one does.
    const [both, alone, names] = await Promise.all([conflictFiles(top, head, pr.headSha), conflictFiles(top, tip, pr.headSha), git(top, ["diff", "--name-only", "--no-renames", "-z", x.base!, pr.headSha])]);
    const theirFiles = new Set([...places.keys(), ...names.split("\0").filter(Boolean)]);
    const conflicts = both?.filter((f) => changed.has(f) && theirFiles.has(f) && !alone?.includes(f) && !report.clashes.includes(f)) ?? null;
    const sameFiles = [...theirFiles].filter((f) => changed.has(f)).sort();
    const runs = [...shared.same, ...shared.uses.map((u) => u.what)].some((k) => !shared.data.includes(k));
    const level = conflicts?.length ? "clash" : runs ? "same" : shared.same.length || shared.uses.length || sameFiles.length || shared.endpoints.length || shared.tables.length ? "near" : "none";
    return { number: pr.number, title: pr.title, url: pr.url, author: pr.author, draft: pr.draft, ...(stacked ? { stacked } : {}), conflicts, files: sameFiles, ...shared, level };
  };
  const rest = open.prs.filter((x) => x !== own), order = ["clash", "same", "near", "none"];
  report.unread = rest.filter((x) => !x.base).map((x) => ({ number: x.pr.number, title: x.pr.title, url: x.pr.url, why: x.why! }));
  report.others = (await mapLimit(rest.filter((x) => x.base), 4, compare)).sort((a, b) => order.indexOf(a.level) - order.indexOf(b.level) || b.number - a.number);
  return { report, host: open.host };
}

// ------------------------------------------------------------------ the comment

/** The comment of an earlier run is found by this line and replaced. */
export const MARK = "<!-- flowbrain-pr -->";
/** GitHub rejects a longer comment. */
const MAX_COMMENT = 65_000;

/** A title is written by anyone: it must not become a link, a mention, an image or HTML in a comment signed by the project. */
const html = (s: string) => s.replace(/\s+/g, " ").trim().replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export const plain = (s: string) => html(s).replace(/[\\`*_[\]()#|~!]/g, "\\$&").replace(/@/g, "@\u200b").replace(/:\/\//g, ":\u200b//");
const code = (s: string) => `\`${s.replace(/[`\r\n]/g, "'")}\``;
const symbol = (k: string) => { const x = symbolParts(k); return `${code(x.symbol)} (${code(x.file.slice(x.file.indexOf(":") + 1))})`; };
const n = (x: number, one: string, many: string) => `${x} ${x === 1 ? one : many}`;

/** The report as the Markdown of a comment. `brief`: long lists only as numbers, when the whole does not fit in one. */
export function prMarkdown(r: PrReport, brief = false): string {
  const level = { low: L("low", "bajo"), medium: L("medium", "medio"), high: L("high", "alto") }[r.level];
  const out = [MARK, `## FlowBrain · ${L("Reach", "Alcance")}: ${level}`, ""];
  const counts = [
    r.features.length && n(r.features.length, L("feature", "funcionalidad"), L("features", "funcionalidades")), r.screens.length && n(r.screens.length, L("screen", "pantalla"), L("screens", "pantallas")),
    r.endpoints.length && n(r.endpoints.length, "endpoint", "endpoints"), r.tables.length && n(r.tables.length, L("table", "tabla"), L("tables", "tablas")),
    r.otherRepos.length && L(`used from ${r.otherRepos.join(", ")}`, `lo usan desde ${r.otherRepos.join(", ")}`),
  ].filter(Boolean);
  out.push(`${L(`${n(r.files, "file", "files")} changed against`, `${n(r.files, "archivo cambiado", "archivos cambiados")} contra`)} ${code(r.into)}. ${counts.length ? `${L("Reaches", "Alcanza")}: ${counts.join(", ")}.` : L("No feature, screen, endpoint or table is seen depending on it.", "No se ve ninguna funcionalidad, pantalla, endpoint o tabla que dependa de esto.")}`, "");

  if (r.clashes.length) out.push(`**${L(`It clashes with ${r.into}, which moved since`, `Choca con ${r.into}, que avanzó desde entonces`)}:** ${r.clashes.map(code).join(", ")}`, "");
  if (r.missing.length) out.push(`**${L("This answer is incomplete", "Esta respuesta está incompleta")}:**`, ...r.missing.map((x) => `- ${plain(x)}`), "");
  const { broken, cycles } = r.architecture;
  if (broken.length || cycles.length) {
    out.push(`### ⚠️ ${L("It makes the architecture worse", "Empeora la arquitectura")}`, "");
    for (const rule of [...new Set(broken.map((x) => x.rule))]) {
      const xs = broken.filter((x) => x.rule === rule), why = xs[0]!.why;
      out.push(`- **${L("Breaks a rule", "Rompe una regla")}:** ${code(rule)}${why ? ` (${plain(why)})` : ""}: ${brief && xs.length > 5 ? n(xs.length, "import", "imports") : xs.map((x) => `${code(x.at)} → ${code(x.to)}`).join(", ")}`);
    }
    for (const c of cycles) out.push(`- **${L("Closes an import cycle", "Cierra un ciclo de imports")}** ${L(`of ${c.files} files`, `de ${c.files} archivos`)}: ${code(c.at)} → ${code(c.to)}`);
    out.push("", L("Only by the lines this change writes: what was already there does not count.", "Solo por las líneas que escribe este cambio: lo que ya estaba no cuenta."), "");
  }
  const others = r.others ?? [], stacked = others.filter((x) => x.stacked), free = others.filter((x) => !x.stacked);
  const strong = free.filter((x) => x.level === "clash" || x.level === "same"), near = free.filter((x) => x.level === "near");
  const link = (x: { number: number; url: string; title: string }) => `[#${x.number}](${x.url}) ${plain(x.title)}`;
  const row = (x: PrOverlap) => {
    const join = (xs: string[]) => (brief && xs.length > 5 ? L(`${xs.length} in all`, `${xs.length} en total`) : xs.join(", "));
    // What only comes close goes folded when it is long, or it hides the next pull request.
    const more = (title: string, xs: string[]) => (xs.length ? [xs.length > 5 && !brief ? `  - <details><summary>${title} (${xs.length})</summary>${xs.map((v) => `<code>${html(v)}</code>`).join(", ")}</details>` : `  - ${title}: ${join(xs.map(code))}`] : []);
    const data = new Set(x.data), isData = (k: string) => data.has(k), name = (k: string) => symbolParts(k).symbol;
    /** Each changed function once, with all the code of the other that uses it. */
    const uses = (who: "this" | "other", of: (k: string) => boolean) => {
      const by = new Map<string, string[]>();
      for (const u of x.uses) if (u.changes === who && of(u.what)) (by.get(u.what) ?? by.set(u.what, []).get(u.what)!).push(u.by);
      return [...by].map(([what, users]) => [what, users.map(name)] as const);
    };
    const said = (xs: ReturnType<typeof uses>) => join(xs.map(([what, users]) => `${symbol(what)} ← ${users.map(code).join(", ")}`));
    const [a, b] = [uses("this", (k) => !isData(k)), uses("other", (k) => !isData(k))], both = x.same.filter((k) => !isData(k));
    return [
      `- ${link(x)}${x.author ? ` · ${plain(x.author)}` : ""}${x.draft ? ` · ${L("draft", "borrador")}` : ""}`,
      ...(x.conflicts?.length ? [`  - **${L("Git cannot merge both", "Git no puede unir los dos")}:** ${join(x.conflicts.map(code))}`] : []),
      ...(x.conflicts === null ? [`  - ${L("Git could not say whether they clash.", "Git no pudo decir si chocan.")}`] : []),
      ...(both.length ? [`  - **${L("Both change", "Los dos cambian")}:** ${join(both.map(symbol))}`] : []),
      ...(a.length ? [`  - **${L(`This one changes what #${x.number} uses`, `Este cambia algo que #${x.number} usa`)}:** ${said(a)}`] : []),
      ...(b.length ? [`  - **${L(`#${x.number} changes what this one uses`, `#${x.number} cambia algo que este usa`)}:** ${said(b)}`] : []),
      ...more(L("Constants, types and classes both change", "Constantes, tipos y clases que los dos cambian"), x.same.filter(isData).map(name)),
      ...more(L("Constants, types and classes one changes and the other uses", "Constantes, tipos y clases que uno cambia y el otro usa"), [...new Set([...uses("this", isData), ...uses("other", isData)].map(([what, users]) => `${name(what)} ← ${users.join(", ")}`))]),
      ...more(L("Same files", "Mismos archivos"), x.files), ...more(L("Both reach", "Los dos llegan a"), x.endpoints), ...more(L("Same tables, and one of them writes", "Mismas tablas, y alguno escribe"), x.tables),
    ];
  };
  const fold = (title: string, lines: string[]) => (lines.length ? ["<details>", `<summary>${title}</summary>`, "", ...lines, "", "</details>", ""] : []);
  if (strong.length) out.push(`### ⚠️ ${n(strong.length, L("open pull request touches the same", "PR abierto toca lo mismo"), L("open pull requests touch the same", "PRs abiertos tocan lo mismo"))}`, "", ...strong.flatMap(row), "");
  else if (r.others) out.push(others.length ? L(`None of the other ${others.length} open pull requests that were compared changes the same functions.`, `Ninguno de los otros ${others.length} PRs abiertos que se compararon cambia las mismas funciones.`) : r.unread.length ? "" : L("There are no other open pull requests.", "No hay otros PRs abiertos."), "");
  if (r.unread.length) out.push(`**${n(r.unread.length, L("pull request could not be compared", "PR no se pudo comparar"), L("pull requests could not be compared", "PRs no se pudieron comparar"))}:**`, ...r.unread.map((x) => `- ${link(x)}: ${plain(x.why)}`), "");
  if (stacked.length) out.push(`${L("Stacked with this one, so they share code on purpose", "Encadenados con este, así que comparten código a propósito")}: ${stacked.map(link).join(", ")}.`, "");
  out.push(...fold(`${n(near.length, L("more gets close", "más pasa cerca"), L("more get close", "más pasan cerca"))}: ${L("same file, constant, type, endpoint or table", "mismo archivo, constante, tipo, endpoint o tabla")}`, near.flatMap(row)));

  const list = (title: string, xs: string[]) => (xs.length ? [`**${title} (${xs.length})**${brief && xs.length > 20 ? "" : `: ${xs.join(", ")}`}`, ""] : []);
  out.push(...fold(L("What it reaches", "Qué alcanza"), [
    ...list(L("Features", "Funcionalidades"), r.features.map((x) => plain(x.name))), ...list(L("Screens", "Pantallas"), r.screens.map((x) => code(x.name))), ...list("Endpoints", r.endpoints.map((x) => code(x.name))),
    ...list(L("Tables", "Tablas"), r.tables.map((x) => `${code(x.name)}${x.writes ? L(" (writes)", " (escribe)") : ""}`)),
    ...list(L("Nobody is seen calling them, so what they reach is not known", "No se ve quién las llama, así que no se sabe qué alcanzan"), r.noKnownCaller.map(code)),
  ]));
  out.push(...fold(L("What is not known of some files", "Lo que no se sabe de algunos archivos"), r.notices.map((x) => `- ${plain(x)}`)));
  if (brief) out.push(L("The long lists are only counted: the whole report does not fit in a comment. It is in the summary of the run.", "Las listas largas van solo contadas: el informe entero no entra en un comentario. Está en el resumen de la corrida."), "");
  out.push(`<sub>${L(`Commit ${r.head.slice(0, 7)}, FlowBrain ${VERSION}. Reach is how far a change gets, not whether it is right. Compared with the pull requests open when it ran.`, `Commit ${r.head.slice(0, 7)}, FlowBrain ${VERSION}. El alcance es hasta dónde llega un cambio, no si está bien. Comparado con los PRs abiertos al correr.`)}</sub>`);
  return `${out.join("\n")}\n`;
}

/** The comment that fits: the whole report, or the brief one. */
export function prComment(r: PrReport): string {
  const whole = prMarkdown(r);
  return whole.length <= MAX_COMMENT ? whole : prMarkdown(r, true);
}

// ------------------------------------------------------------------ publishing

export type Gh = (args: string[]) => Promise<string>;
const defaultGh: Gh = (args) =>
  new Promise((ok, wrong) => {
    execFile("gh", args, { maxBuffer: 1 << 30, encoding: "utf8", timeout: 120_000, windowsHide: true, env: { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } }, (e, out, err) => (e ? wrong(new Error(hideCredentials((err || e.message).trim()))) : ok(out)));
  });

const COMMENTS = `query($owner: String!, $name: String!, $number: Int!, $cursor: String) { repository(owner: $owner, name: $name) { pullRequest(number: $number) { id comments(first: 100, after: $cursor) { pageInfo { hasNextPage endCursor } nodes { id body viewerDidAuthor } } } } }`;

/** Leaves one comment in the pull request: the one of an earlier run is replaced, and only if it was written by this same account. */
export async function publishComment(host: RemoteRepo | null, number: number, body: string, gh: Gh = defaultGh): Promise<"created" | "updated" | "unchanged"> {
  if (host?.provider !== "github") throw new QueryError("invalid_parameter", L("--publish only comments on GitHub: without it the report goes to the output, to be published by another means", "--publish solo comenta en GitHub: sin eso, el informe sale por la salida y se publica por otro medio"));
  const api = ["api", "graphql", "--hostname", host.host];
  let subject = "", mine: { id: string; body: string } | null = null, cursor: string | null = null;
  for (;;) {
    const j = JSON.parse(await gh([...api, "-f", `query=${COMMENTS}`, "-f", `owner=${host.owner}`, "-f", `name=${host.repo}`, "-F", `number=${number}`, ...(cursor ? ["-f", `cursor=${cursor}`] : [])])) as { data?: { repository?: { pullRequest?: { id: string; comments: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: Array<{ id: string; body: string; viewerDidAuthor: boolean }> } } | null } | null } };
    const pr = j.data?.repository?.pullRequest;
    if (!pr) throw new Error(L(`pull request ${number} was not found`, `no se encontró el PR ${number}`));
    subject = pr.id;
    mine = pr.comments.nodes.find((c) => c.viewerDidAuthor && c.body.startsWith(MARK)) ?? null;
    if (mine || !pr.comments.pageInfo.hasNextPage) break;
    cursor = pr.comments.pageInfo.endCursor;
  }
  if (mine && mine.body.trim() === body.trim()) return "unchanged";
  // The body goes in a file: a long one does not fit in the arguments of a command on every system.
  const dir = await mkdtemp(join(tmpdir(), "flowbrain-pr-"));
  try {
    const file = join(dir, "body.md");
    await writeFile(file, body);
    const query = mine
      ? "mutation($id: ID!, $body: String!) { updateIssueComment(input: { id: $id, body: $body }) { clientMutationId } }"
      : "mutation($id: ID!, $body: String!) { addComment(input: { subjectId: $id, body: $body }) { clientMutationId } }";
    await gh([...api, "-f", `query=${query}`, "-f", `id=${mine?.id ?? subject}`, "-F", `body=@${file}`]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  return mine ? "updated" : "created";
}
