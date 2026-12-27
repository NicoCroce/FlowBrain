import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { EXCLUDED_FILE, markExcluded, type Exclusion, GAP_KINDS, BASELINE_FILE, baselineText, readBaseline, takeBaseline, ARCHITECTURE_FILE, architecture, brainFileParts, CYCLES_RULE, decideArchitecture, defineArchitecture, importKey, isStableAsk, type ArchitectureDecision, writeAtomic, addCodeToPage, NOT_PRODUCT_FILE, IS_PRODUCT, ENDPOINT_ID, markNotProduct, addDeclaration, annotateResults, changeSpecsStatus, unconfirmCase, decideFinding, type RuleResult, markCaseProblem, markManualTest, removeBreak, markSpecProblem, CALLS_FILE, loadContext, cmp, QueryError, isWithin, isInside, toPosix, REGISTRY_FILE, interpretRegistry, externalOf, externalCalls, markExternal, removeLibrary, type Brain, type Context, type Registry } from "@flowbrain/core";
import { compileDirWithViewer } from "@flowbrain/viewer";
import { saidKey } from "./questions.js";

/**
 * What can be corrected from the viewer's Fidelity screen (`flowbrain viewer --serve`). Each edit writes a
 * brain file, never the source code: a feature's page or `calls.yaml`. Everything that arrives is
 * checked against the index before writing (the file exists, the line is an unresolved call, the target
 * is a symbol of the same repo), and the write target must end up inside the brain's folder.
 */

export type Edit =
  /** Add the file (or a folder that contains it) to the `code` of a feature or a library (`lib-*`). */
  | { type: "feature"; brain: string; file: string; feature: string; entry?: string }
  /**
   * Mark the file (or a folder that contains it, in `entry`) as not product, with the reason, in
   * `not-product.yaml` (reason `product`: FlowBrain took it for architecture and it is product, list it); with a null `reason` the mark on `entry` is removed (undo: `file` is not needed there).
   */
  | { type: "not_product"; brain: string; entry: string; reason: string | null; file?: string }
  /**
   * Leave as it is something the Architecture screen asks to solve, with the reason, in `architecture.yaml`: imports that break
   * `rule` (without it, against the usual direction) or a `cycle`. A null `why` takes it back.
   */
  | { type: "architecture"; brain: string; imports?: string[]; rule?: string; cycle?: string[]; why: string | null }
  /**
   * What a person decides about something proposed, in `architecture.yaml` (dec. 406): `rule` (as FlowBrain words it, of what it
   * proposes or of what goes against the usual direction) becomes one, with its `why`, or is not one (`undo`: propose it again);
   * a `concept` the agent proposed is right, or goes.
   */
  | { type: "define"; brain: string; rule?: string; repo?: string; concept?: string; decision: "yes" | "no" | "undo"; why?: string }
  /** Whether a stable project asks for this or it can wait (`STABLE_ASKS`), in `architecture.yaml` (dec. 407). */
  | { type: "stable"; brain: string; ask: string; asked: boolean }
  /** Leave gaps of a file out of the analysis, in `excluded.yaml` (dec. 409), or bring them back (`undo`). */
  | { type: "exclude"; brain: string; file: string; items: Array<{ endpoint?: string; gap?: string; in?: string; about?: string }>; why?: string; undo?: boolean }
  /** Take the baseline: what is pending today is not new (dec. 408). With one already there it only drops what was solved, unless `all`. */
  | { type: "baseline"; brain: string; all?: boolean }
  /** Declare the path of an HTTP call that the index saw but could not route. */
  | { type: "http"; brain: string; file: string; line: number; method: string; path: string }
  /** Declare which method a call goes to that the index could not attribute. */
  | { type: "call"; brain: string; file: string; line: number; toward: string }
  /** Say that an unresolved call goes to a library (`library`: which one, `null` if not said), or take it back (`undo`). */
  | { type: "library"; brain: string; file: string; line: number; call: string; library: string | null; undo?: boolean }
  /** Say that an HTTP call goes to a service outside the project, with what it is (`null`: not said), or take it back (`undo`). */
  | { type: "external"; brain: string; file: string; line: number; what: string | null; undo?: boolean }
  /** Confirm a feature's specification (or turn it back into a proposal); with `ids`, several in one write. */
  | { type: "spec"; brain: string; feature: string; id?: string; ids?: string[]; status: string }
  /** Mark a use case as wrong, with what is wrong (or remove the mark with an empty `problem`). */
  | { type: "case"; brain: string; feature: string; id: string; problem: string | null }
  /** Mark one specification as wrong, with what should change (or remove the mark with an empty `problem`). */
  | { type: "rule"; brain: string; feature: string; id: string; problem: string | null }
  /** Decide that a specification is tested by hand, with the reason (or ask for a test again with an empty `reason`); with `ids`, several. */
  | { type: "manual"; brain: string; feature: string; id?: string; ids?: string[]; reason: string | null }
  /** Note what an agent resolved of several rules of a feature: tests that verify them or findings. */
  | { type: "results"; brain: string; feature: string; items: RuleResult[] }
  /** Say that a way to break a rule does not break it (or no longer applies): it is deleted. */
  | { type: "break"; brain: string; feature: string; id: string; file: string; find: string; replace: string }
  /** Decide what to do with a rule's finding: `rule_wrong`, `code_wrong` or `null` (remove the decision). */
  | { type: "decision"; brain: string; feature: string; id: string; decision: string | null };

export interface EditResult {
  /** File written, relative to the registry folder. */
  written: string;
  /** `false` if it was already stated: nothing was written. */
  change: boolean;
  /** `calls.yaml` declarations enter the index when the brain is reindexed; added code, when recompiling (already done). */
  missingReindex: boolean;
  /** `external`: how many calls of that service share the base, and so changed with this one. */
  calls?: number;
  message: string;
  /** `results`: the page before and after, for the history of the request. It never leaves the server. */
  was?: { path: string; before: string; after: string };
}

const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
const invalid = (m: string) => new QueryError("invalid_parameter", m);

/** Absolute path of `rel` inside `base`, or an error if it escapes (through `..`, an absolute path or a symbolic link). */
export async function pathInside(base: string, rel: string): Promise<string> {
  const root = await realpath(base);
  const target = resolve(root, rel);
  if (!isInside(target, root, { orEqual: true })) throw invalid(`the path leaves the brain folder: ${rel}`);
  // The folder where it will write, already resolved: a symbolic link cannot take it out of the brain.
  const folder = await realpath(dirname(target)).catch(() => dirname(target));
  if (!isInside(folder, root, { orEqual: true })) throw invalid(`the path leaves the brain folder: ${rel}`);
  return target;
}

function brainOf(registry: Registry, name: unknown): Brain {
  const c = typeof name === "string" ? registry.brain(name) : null;
  if (!c) throw new QueryError("unknown_node", `no such brain: ${String(name)}`);
  return c;
}

function structureOf(ctx: Context, file: unknown) {
  const e = typeof file === "string" ? ctx.code?.structure.get(file) : undefined;
  if (!e || typeof file !== "string") throw new QueryError("unknown_node", `no indexed file with that id: ${String(file)}`);
  return { e, file: file, repo: file.slice(0, file.indexOf(":")), path: file.slice(file.indexOf(":") + 1) };
}

/** Symbol that contains the line, with range: the innermost. A declaration only counts inside one. */
function symbolIn(e: { symbols: Array<{ name: string; line: number; end?: number | undefined }> }, line: number): string | null {
  const inside = e.symbols.filter((s) => s.end !== undefined && s.line <= line && line <= s.end);
  return inside.length ? inside.reduce((a, b) => (b.line >= a.line ? b : a)).name : null;
}

/** What the screen needs to offer the edits of a file. */
export async function fileDetail(registry: Registry, brainName: unknown, idFile: unknown) {
  const c = brainOf(registry, brainName);
  const ctx = await loadContext(c.root);
  const { e, file: file, repo, path: path } = structureOf(ctx, idFile);
  const ix = ctx.code!;
  // The file and the folders that contain it, from the nearest to the most general (without the repo root).
  const parts = path.split("/");
  const entries = parts.map((_, i) => `${repo}:${parts.slice(0, parts.length - i).join("/")}`).slice(0, 6);
  const http = ix.pendingCalls
    .filter((l) => l.call && l.call.path === null && l.evidence.replace(/#L\d+$/, "") === file)
    .map((l) => {
      const line = Number(/#L(\d+)$/.exec(l.evidence)?.[1]);
      return { line: line, method: l.call!.method, base: l.call!.base, from: symbolIn(e, line) };
    });
  const calls = (e.unresolved ?? []).map((s) => ({
    line: s.line,
    from: s.from,
    call: s.call,
    candidates: [...new Set((s.candidates ?? []).flatMap((n) => ix.byName.get(n) ?? []).filter((k) => k.startsWith(`${repo}:`)))].sort(cmp).slice(0, 30),
  }));
  const features = ctx.graph.nodes.filter((n) => n.type === "feat" && n.page).map((n) => ({ id: n.id, name: n.name })).sort((a, b) => cmp(a.name, b.name));
  const owners = [...ix.cards.values()].filter((f) => f.code.some((k) => isWithin(file, k))).map((f) => f.id);
  return { brain: c.name, file: file, inputs: entries, features: features, owners: owners, http, calls: calls };
}

/** Up to how many lines and bytes "View code" returns: what exceeds it is trimmed, and the answer says how much was left out. */
export const CODE_LINES_CAP = 2000, CODE_BYTES_CAP = 512 * 1024;

/**
 * The source code of an indexed file, for "View code" (`/api/file?...&content=1`). It only reads files that
 * are in the brain's index, from the clone that was indexed (`roots` of `_build/files`), and never outside it: a
 * symbolic link does not take it out of the repo. If the clone is no longer there or the file was deleted, it says so in `error`, it does not fail.
 */
export async function fileCode(registry: Registry, brainName: unknown, idFile: unknown) {
  const c = brainOf(registry, brainName);
  const ctx = await loadContext(c.root);
  const { file: file, repo, path: path } = structureOf(ctx, idFile);
  const base = { brain: c.name, file: file, repo, path: path };
  const root = ctx.code!.roots[repo];
  if (!root) return { ...base, error: `the index does not say where the clone of ${repo} is: run flowbrain brains apply ${c.name}` };
  let rootRepo: string, target: string;
  try {
    rootRepo = await realpath(resolve(c.root, root));
    target = await realpath(resolve(rootRepo, path));
  } catch {
    return { ...base, error: `the file is not in the clone (${join(root, path)}): it was moved or deleted since it was indexed` };
  }
  if (!isInside(target, rootRepo)) throw invalid(`the path leaves the repo: ${path}`);
  const buf = await readFile(target);
  if (buf.subarray(0, 8000).includes(0)) return { ...base, error: "it is a binary file: there is no text to show" };
  const all = buf.subarray(0, CODE_BYTES_CAP).toString("utf8").split(/\r?\n/);
  if (all.length > 1 && all[all.length - 1] === "") all.pop();
  const lines = all.slice(0, CODE_LINES_CAP);
  const total = buf.length > CODE_BYTES_CAP ? null : all.length;
  return { ...base, lines: lines, ...(total === null || total > lines.length ? { trimmed: { shown: lines.length, total, bytes: buf.length } } : {}) };
}

/** Validates an edit against the brain's index and writes it. When adding code, it also recompiles. */
/** Writes `architecture-baseline.json`. `left`: how many new things it did not take in. The date is the one of the last time something changed. */
export async function saveBaseline(root: string, ctx: Context, all: boolean): Promise<{ path: string; change: boolean; taken: number; left: number }> {
  const path = await pathInside(root, BASELINE_FILE), text = await readFile(path, "utf8").catch(() => null);
  if (!ctx.code) throw invalid("there is no code index: nothing to take a baseline of");
  let previous: ReturnType<typeof readBaseline> | null = null;
  try {
    previous = text === null ? null : readBaseline(text);
  } catch (e) {
    // Broken, it says nothing of what was there: only taking it all again fixes it, and that is asked for.
    if (!all) throw invalid(`${BASELINE_FILE}: ${(e as Error).message}; take it again whole`);
  }
  const now = architecture(ctx), next = takeBaseline(now, previous, new Date().toISOString().slice(0, 10), all);
  const count = (b: typeof next) => Object.values(b.imports).reduce((n, x) => n + x.length, 0) + b.cycles.length;
  const change = !previous || JSON.stringify([previous.imports, previous.cycles]) !== JSON.stringify([next.imports, next.cycles]);
  if (change) await writeAtomic(path, baselineText(next));
  return { path, change, taken: count(next), left: all ? 0 : (now.summary.newViolations ?? 0) + (now.summary.newCycles ?? 0) };
}

export async function edit(registry: Registry, ed: Edit): Promise<EditResult> {
  const c = brainOf(registry, ed?.brain);
  const ctx = await loadContext(c.root);
  // `pathInside` returns already-resolved paths; the registry folder is resolved the same way to report a short path.
  const folder = await realpath(registry.folder).catch(() => registry.folder);
  const rel = (abs: string) => toPosix(relative(folder, abs));

  if (ed.type === "spec") {
    const n = typeof ed.feature === "string" ? ctx.node.get(ed.feature) : undefined;
    if (!n || n.type !== "feat" || !n.page || !/\.md$/.test(n.page)) throw new QueryError("unknown_node", `no such feature (or it has no page): ${String(ed.feature)}`);
    const ids = Array.isArray(ed.ids) ? ed.ids : [ed.id];
    if (!ids.length || ids.some((x) => typeof x !== "string") || (ed.status !== "confirmed" && ed.status !== "proposed")) throw invalid("the specification id is missing, or the state is neither confirmed nor proposed");
    const target = await pathInside(c.root, n.page);
    let r: { content: string; change: boolean };
    try {
      r = changeSpecsStatus(n.page, await readFile(target, "utf8"), ids as string[], ed.status);
    } catch (err) {
      throw new QueryError("unknown_node", (err as Error).message);
    }
    if (r.change) {
      await writeAtomic(target, r.content);
      await compileDirWithViewer(c.root);
    }
    return { written: rel(target), change: r.change, missingReindex: false, message: r.change ? `Specification ${ids.join(", ")} of ${n.name} is now ${ed.status === "confirmed" ? "confirmed" : "proposed"}.` : `Specification ${ids.join(", ")} was already ${ed.status === "confirmed" ? "confirmed" : "proposed"}: nothing was written.` };
  }

  if (ed.type === "case" || ed.type === "rule") {
    const n = typeof ed.feature === "string" ? ctx.node.get(ed.feature) : undefined;
    if (!n || n.type !== "feat" || !n.page || !/\.md$/.test(n.page)) throw new QueryError("unknown_node", `no such feature (or it has no page): ${String(ed.feature)}`);
    if (typeof ed.id !== "string" || (ed.problem !== null && typeof ed.problem !== "string")) throw invalid("the id of the use case or the specification is missing, or the comment is not text");
    const target = await pathInside(c.root, n.page);
    let r: { content: string; change: boolean };
    try {
      r = (ed.type === "rule" ? markSpecProblem : markCaseProblem)(n.page, await readFile(target, "utf8"), ed.id, ed.problem);
      if (ed.type === "case" && ed.problem?.trim()) {
        const u = unconfirmCase(n.page, r.content, ed.id);
        r = { content: u.content, change: r.change || u.change };
      }
    } catch (err) {
      throw new QueryError("unknown_node", (err as Error).message);
    }
    if (r.change) {
      await writeAtomic(target, r.content);
      await compileDirWithViewer(c.root);
    }
    const mark = !!(ed.problem ?? "").trim();
    return {
      written: rel(target),
      change: r.change,
      missingReindex: false,
      message: !r.change ? "Nothing changed: it was already like that." : mark ? `Marked as wrong in ${c.name}: the agent sees it with /flowbrain-specs and fixes it.` : `Mark removed in ${c.name}.`,
    };
  }

  if (ed.type === "results" || ed.type === "decision" || ed.type === "break") {
    const n = typeof ed.feature === "string" ? ctx.node.get(ed.feature) : undefined;
    if (!n || n.type !== "feat" || !n.page || !/\.md$/.test(n.page)) throw new QueryError("unknown_node", `no such feature (or it has no page): ${String(ed.feature)}`);
    if (ed.type === "results" && (!Array.isArray(ed.items) || !ed.items.length || ed.items.some((i) => typeof i?.id !== "string"))) throw invalid("the resolved rules are missing: each one with its id");
    if (ed.type === "decision" && (typeof ed.id !== "string" || (ed.decision !== null && typeof ed.decision !== "string"))) throw invalid("the rule id is missing, or the decision is not text");
    if (ed.type === "break" && [ed.id, ed.file, ed.find, ed.replace].some((x) => typeof x !== "string")) throw invalid("the rule id is missing, or what it changes");
    const target = await pathInside(c.root, n.page);
    let r: { content: string; change: boolean }, previous = "";
    try {
      previous = await readFile(target, "utf8");
      r = ed.type === "break" ? removeBreak(n.page, previous, ed.id, ed) : ed.type === "results" ? annotateResults(n.page, previous, ed.items) : decideFinding(n.page, previous, ed.id, ed.decision);
    } catch (err) {
      throw new QueryError("invalid_parameter", (err as Error).message);
    }
    if (r.change) {
      await writeAtomic(target, r.content);
      await compileDirWithViewer(c.root);
    }
    return { ...(ed.type === "results" && r.change ? { was: { path: target, before: previous, after: r.content } } : {}), written: rel(target), change: r.change, missingReindex: false, message: !r.change ? "Nothing changed: it was already like that." : ed.type === "results" ? `Results recorded in ${c.name}.` : ed.type === "break" ? `Removed in ${c.name}: the tests are no longer checked with it.` : `Decision saved in ${c.name}.` };
  }

  if (ed.type === "manual") {
    const n = typeof ed.feature === "string" ? ctx.node.get(ed.feature) : undefined;
    if (!n || n.type !== "feat" || !n.page || !/\.md$/.test(n.page)) throw new QueryError("unknown_node", `no such feature (or it has no page): ${String(ed.feature)}`);
    const ids = Array.isArray(ed.ids) ? ed.ids : [ed.id];
    if (!ids.length || ids.some((x) => typeof x !== "string") || (ed.reason !== null && typeof ed.reason !== "string")) throw invalid("the specification id is missing, or the reason is not text");
    const target = await pathInside(c.root, n.page);
    let r: { content: string; change: boolean };
    try {
      r = { content: await readFile(target, "utf8"), change: false };
      for (const id of ids as string[]) {
        const x = markManualTest(n.page, r.content, id, ed.reason);
        r = { content: x.content, change: r.change || x.change };
      }
    } catch (err) {
      throw new QueryError("unknown_node", (err as Error).message);
    }
    if (r.change) {
      await writeAtomic(target, r.content);
      await compileDirWithViewer(c.root);
    }
    const manual = !!(ed.reason ?? "").trim();
    return {
      written: rel(target),
      change: r.change,
      missingReindex: false,
      message: !r.change ? "Nothing changed: it was already like that." : manual ? `Marked as tested by hand in ${c.name}: it no longer counts as untested.` : `Counts as untested again in ${c.name}.`,
    };
  }

  if (ed.type === "not_product") {
    if (typeof ed.entry !== "string" || (ed.reason !== null && typeof ed.reason !== "string")) throw invalid("the entry is missing, or the reason is not text");
    const forEndpoint = ENDPOINT_ID.test(ed.entry);
    // An endpoint ("Unused on purpose", from drift): only one that the brain's graph knows.
    if (ed.reason !== null && forEndpoint) {
      if (ctx.node.get(ed.entry)?.type !== "endpoint") throw invalid(`${ed.entry} is not an endpoint of ${c.name}`);
    } else if (ed.reason !== null) {
      // Mark: only a file of the index or a folder that contains it, as when assigning.
      const { file: file } = structureOf(ctx, ed.file);
      if (!isWithin(file, ed.entry)) throw invalid(`${ed.entry} is neither ${file} nor a folder that contains it`);
    }
    const target = await pathInside(c.root, NOT_PRODUCT_FILE);
    let r: { content: string; change: boolean };
    try {
      r = markNotProduct(await readFile(target, "utf8").catch(() => null), ed.entry, ed.reason);
    } catch (err) {
      throw invalid((err as Error).message);
    }
    if (r.change) {
      await writeAtomic(target, r.content);
      await compileDirWithViewer(c.root);
    }
    return {
      written: rel(target),
      change: r.change,
      missingReindex: false,
      message: !r.change ? "Nothing changed: it was already like that." : forEndpoint ? (ed.reason !== null ? `${ed.entry} is marked as unused on purpose: Contracts no longer lists it as drift. Brain ${c.name} was recompiled.` : `${ed.entry} is no longer marked: Contracts lists it again if nobody calls it. Brain ${c.name} was recompiled.`) : ed.reason === IS_PRODUCT ? `${ed.entry} is product: Unassigned lists it again. Brain ${c.name} was recompiled.` : ed.reason !== null ? `${ed.entry} is marked as not product code: Unassigned no longer lists it. Brain ${c.name} was recompiled.` : `${ed.entry} is no longer marked: Unassigned lists it again. Brain ${c.name} was recompiled.`,
    };
  }

  if (ed.type === "architecture") {
    const texts = (v: unknown): v is string[] => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "string");
    const why = ed.why === null ? null : typeof ed.why === "string" ? ed.why.replace(/\s+/g, " ").trim() : "";
    if (why === "" || (why?.length ?? 0) > 1000) throw invalid("say why it stays as it is (up to 1000 characters)");
    if (texts(ed.imports) === texts(ed.cycle) || (ed.rule !== undefined && typeof ed.rule !== "string")) throw invalid("either imports (with the rule they break) or a cycle is needed");
    const d: ArchitectureDecision = texts(ed.cycle) ? { cycle: ed.cycle, why } : { imports: ed.imports!, ...(ed.rule ? { rule: ed.rule } : {}), why };
    if (why !== null) {
      // Only what the index sees today: a decision about something else would hide nothing, or something unseen.
      const now = architecture(ctx);
      if ("cycle" in d) {
        if (!now.cycles.some((x) => !x.onlyTypes && x.files.length === d.cycle.length && x.files.every((f) => d.cycle.includes(f)))) throw invalid("that cycle is not in the index");
      } else {
        const seen = new Set((d.rule ? now.violations.filter((v) => now.rules[v.rule]!.says === d.rule) : now.suggested.flatMap((s) => s.ev)).map((v) => importKey(v.ev, v.to)));
        const other = d.imports.find((i) => !seen.has(i));
        if (other) throw invalid(`${other} is not among what the index sees ${d.rule ? "breaking that rule" : "against the usual direction"}`);
      }
    }
    // A decision may also be written by hand in a repo's file: it is taken out of wherever it is. New ones go to the brain's,
    // which no analysis rewrites.
    let change = false;
    const files = (await brainFileParts(c.root, ARCHITECTURE_FILE)).map((x) => x.path).filter((x) => x !== ARCHITECTURE_FILE);
    const target = await pathInside(c.root, ARCHITECTURE_FILE), next: Array<[string, string]> = [];
    try {
      for (const f of files) {
        const at = await pathInside(c.root, f), r = decideArchitecture(await readFile(at, "utf8"), { ...d, why: null });
        if (r.change) next.push([at, r.content]);
      }
      const r = decideArchitecture(await readFile(target, "utf8").catch(() => null), d);
      if (r.change) next.push([target, r.content]);
    } catch (err) {
      throw invalid((err as Error).message);
    }
    for (const [at, content] of next) {
      await writeAtomic(at, content);
      change = true;
    }
    if (change) await compileDirWithViewer(c.root);
    return { written: rel(next[0]?.[0] ?? target), change, missingReindex: false, message: !change ? "Nothing changed: it was already like that." : why === null ? `It is pending again. Brain ${c.name} was recompiled.` : `It stays as it is, and the reason is written down. Brain ${c.name} was recompiled.` };
  }

  if (ed.type === "baseline") {
    const r = await saveBaseline(c.root, ctx, ed.all === true);
    if (r.change) await compileDirWithViewer(c.root);
    return { written: rel(r.path), change: r.change, missingReindex: false, message: r.change ? `Baseline of ${c.name} saved.` : "Nothing changed: it was already like that." };
  }

  if (ed.type === "stable") {
    if (!isStableAsk(ed.ask) || typeof ed.asked !== "boolean") throw invalid("what a stable project asks is not one of those known, or it is neither yes nor no");
    const target = await pathInside(c.root, ARCHITECTURE_FILE);
    let r: { content: string; change: boolean };
    try {
      r = defineArchitecture(await readFile(target, "utf8").catch(() => null), { stable: ed.ask, asked: ed.asked });
    } catch (err) {
      throw invalid((err as Error).message);
    }
    if (r.change) {
      await writeAtomic(target, r.content);
      await compileDirWithViewer(c.root);
    }
    return { written: rel(target), change: r.change, missingReindex: false, message: r.change ? `Saved in ${c.name}.` : "Nothing changed: it was already like that." };
  }

  if (ed.type === "define") {
    const text = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
    const why = text(ed.why), rule = text(ed.rule), concept = text(ed.concept);
    if (!rule === !concept || !["yes", "no", "undo"].includes(ed.decision) || (ed.repo !== undefined && typeof ed.repo !== "string")) throw invalid("either a rule or a concept is needed, and what was decided about it");
    if (why.length > 1000) throw invalid("the reason goes up to 1000 characters");
    const target = await pathInside(c.root, ARCHITECTURE_FILE), current = await readFile(target, "utf8").catch(() => null);
    let r: { content: string; change: boolean };
    try {
      if (concept) {
        // The agent may have written it in a repo's file: there it is decided.
        const file = (await brainFileParts(c.root, ARCHITECTURE_FILE)).find((x) => defineArchitecture(x.text, { concept, confirm: false }).change)?.path;
        if (!file) throw new Error(`no such concept: ${concept}`);
        const at = await pathInside(c.root, file);
        r = defineArchitecture(await readFile(at, "utf8"), { concept, confirm: ed.decision === "yes" });
        if (r.change) {
          await writeAtomic(at, r.content);
          await compileDirWithViewer(c.root);
        }
        return { written: rel(at), change: r.change, missingReindex: false, message: r.change ? `Saved in ${c.name}.` : "Nothing changed: it was already like that." };
      }
      if (ed.decision !== "undo") {
        const now = architecture(ctx), manyRepos = ctx.graph.nodes.filter((n) => n.type === "repo").length > 1;
        const known = now.proposed.find((x) => x.says === rule && (!("repo" in x) || ed.repo === undefined || x.repo === ed.repo));
        const habit = now.suggested.find((x) => `${x.from} must not depend on ${x.not}` === rule);
        if (!known && !habit) throw new Error(`FlowBrain is not proposing that rule: ${rule}`);
        const only = known && "repo" in known && manyRepos ? { repo: known.repo } : {};
        r = ed.decision === "no" ? defineArchitecture(current, { discard: { rule, ...only } })
          : rule === CYCLES_RULE ? defineArchitecture(current, { cycles: "forbid" })
          : defineArchitecture(current, { rule: { ...(known && "repo" in known ? { ...(known.apart ? { apart: known.apart } : { from: known.from!, not: known.not! }), ...(known.index ? { index: true } : {}), ...(known.except ? { except: known.except } : {}) } : { from: [habit!.from], not: [habit!.not] }), ...only, ...(why ? { why } : {}) } });
      } else r = defineArchitecture(current, { discard: { rule, ...(ed.repo ? { repo: ed.repo } : {}) }, undo: true });
    } catch (err) {
      throw invalid((err as Error).message);
    }
    if (r.change) {
      await writeAtomic(target, r.content);
      await compileDirWithViewer(c.root);
    }
    return { written: rel(target), change: r.change, missingReindex: false, message: r.change ? `Saved in ${c.name}.` : "Nothing changed: it was already like that." };
  }

  const { e, file: sourceFile, repo } = structureOf(ctx, ed.file);

  if (ed.type === "exclude") {
    const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined), why = text(ed.why)?.replace(/\s+/g, " ");
    if (!Array.isArray(ed.items) || !ed.items.length || (why?.length ?? 0) > 1000) throw invalid("say what is left out, with a reason of up to 1000 characters");
    const items = ed.items.map((x): Exclusion => {
      const endpoint = text(x?.endpoint), gap = text(x?.gap), inside = text(x?.in), about = text(x?.about);
      if (!endpoint === !gap) throw invalid("each one is an endpoint or a kind of gap");
      if (!ed.undo && endpoint && ctx.node.get(endpoint)?.type !== "endpoint") throw invalid(`${endpoint} is not an endpoint of ${c.name}`);
      if (gap && !(GAP_KINDS as readonly string[]).includes(gap)) throw invalid(`unknown kind of gap: ${gap}`);
      return { file: sourceFile, ...(endpoint ? { endpoint } : { gap: gap!, ...(inside ? { in: inside } : {}), ...(about ? { about } : {}) }), ...(why ? { why } : {}) };
    });
    const target = await pathInside(c.root, EXCLUDED_FILE);
    let r: { content: string; change: boolean };
    try {
      r = markExcluded(await readFile(target, "utf8").catch(() => null), items, ed.undo === true);
    } catch (err) {
      throw invalid((err as Error).message);
    }
    if (r.change) {
      await writeAtomic(target, r.content);
      await compileDirWithViewer(c.root);
    }
    return { written: rel(target), change: r.change, missingReindex: false, message: r.change ? `Saved in ${c.name}.` : "Nothing changed: it was already like that." };
  }

  if (ed.type === "feature") {
    const n = typeof ed.feature === "string" ? ctx.node.get(ed.feature) : undefined;
    // A feature, or a library for shared code: both declare their own in `code`.
    if (!n || (n.type !== "feat" && n.type !== "lib") || !n.page) throw new QueryError("unknown_node", `no such feature or library (or it has no page): ${String(ed.feature)}`);
    const entry = ed.entry ?? sourceFile;
    // Only the file or a folder that contains it: nothing unrelated to what is being corrected.
    if (typeof entry !== "string" || !isWithin(sourceFile, entry)) throw invalid(`${String(entry)} is neither ${sourceFile} nor a folder that contains it`);
    if (!/\.md$/.test(n.page)) throw invalid(`the page of ${n.id} is not Markdown: ${n.page}`);
    const target = await pathInside(c.root, n.page);
    const r = addCodeToPage(n.page, await readFile(target, "utf8"), entry);
    if (r.change) {
      await writeAtomic(target, r.content);
      await compileDirWithViewer(c.root);
    }
    return { written: rel(target), change: r.change, missingReindex: false, message: r.change ? `${entry} is now part of ${n.name}. Brain ${c.name} was recompiled.` : `${n.name} already covered ${entry}: nothing was written.` };
  }

  if (!Number.isInteger(ed.line) || ed.line < 1) throw invalid("the line must be an integer greater than zero");

  if (ed.type === "external") {
    if (ed.what !== null && (typeof ed.what !== "string" || ed.what.length > 600)) throw invalid("what the service is must be a text of up to 600 characters");
    const calls = ctx.code!.pendingCalls.filter((l) => l.call && l.evidence === `${sourceFile}#L${ed.line}`);
    if (!calls.length) throw invalid(`there is no unlinked HTTP call at ${sourceFile}#L${ed.line}`);
    const file = join(registry.folder, REGISTRY_FILE), before = await readFile(file, "utf8");
    let after = before;
    for (const l of calls) {
      const declared = externalOf(registry.external, c.name, l.from, l.call!);
      // A URL without a base (relative) is told apart by its path.
      const by = ed.undo && declared ? declared.by : l.call!.base || l.call!.path;
      if (!by) throw invalid(`the call at ${sourceFile}#L${ed.line} has neither a base nor a path to tell it apart: declare it by hand in ${REGISTRY_FILE} (external:)`);
      const of = `${c.name}/${l.from}`;
      after = markExternal(after, { of, by, note: ed.undo ? undefined : ed.what?.replace(/\s+/g, " ").trim() || null, saidKey: saidKey(of, by) });
    }
    const change = after !== before;
    let same = calls.length;
    if (change) {
      let next: Registry;
      try { next = interpretRegistry(after, registry.folder); } catch (err) { throw invalid(`that would leave ${REGISTRY_FILE} invalid, nothing was written: ${(err as Error).message}`); }
      same = [...externalCalls(ctx, c.name, (ed.undo ? registry : next).external).values()].filter((x) => calls.some((l) => externalOf([x], c.name, l.from, l.call!))).length;
      await writeAtomic(file, after);
    }
    const n = `${same} ${same === 1 ? "call" : "calls"}`;
    return { written: REGISTRY_FILE, change, missingReindex: false, calls: same, message: !change ? "Nothing changed: it was already like that." : ed.undo ? `No longer external: ${n} to that service count again as not linked.` : `External service: ${n} to it no longer count as a gap.` };
  }
  const callsFile = await pathInside(c.root, CALLS_FILE);
  const previous = await readFile(callsFile, "utf8").catch(() => null);
  let r: { content: string; change: boolean };

  if (ed.type === "http") {
    const method = typeof ed.method === "string" ? ed.method.toUpperCase() : "";
    if (!METHODS.has(method)) throw invalid(`unknown HTTP method: ${String(ed.method)}`);
    if (typeof ed.path !== "string" || !/^\/[^\s"'`<>\\]{0,300}$/.test(ed.path)) throw invalid("the path must start with / and contain no spaces or quotes (parameters go as {id})");
    const pending = ctx.code!.pendingCalls.some((l) => l.call?.path === null && l.evidence === `${sourceFile}#L${ed.line}`);
    if (!pending) throw invalid(`there is no HTTP call without a path at ${sourceFile}#L${ed.line}`);
    const symbol = symbolIn(e, ed.line);
    if (!symbol) throw invalid(`line ${ed.line} is not inside any function or method with a range: teach that call with an extractor (flowbrain coverage --guide)`);
    r = addDeclaration(previous, "http", { from: `${sourceFile}#${symbol}`, line: ed.line, method: method, path: ed.path, origin: "person" });
  } else if (ed.type === "call") {
    const s = (e.unresolved ?? []).find((x) => x.line === ed.line);
    if (!s) throw invalid(`there is no unresolved call at ${sourceFile}#L${ed.line}`);
    const m = typeof ed.toward === "string" ? /^([^#]+)#([^#]+)$/.exec(ed.toward) : null;
    if (!m || !m[1]!.startsWith(`${repo}:`)) throw invalid(`the target goes as ${repo}:path#Symbol, in the same repo as the call`);
    if (!ctx.code!.structure.get(m[1]!)?.symbols.some((x) => x.name === m[2])) throw new QueryError("unknown_node", `${ed.toward} does not exist in the index`);
    r = addDeclaration(previous, "calls", { from: `${sourceFile}#${s.from}`, line: ed.line, toward: ed.toward, origin: "person" });
  } else if (ed.type === "library") {
    if (ed.library !== null && (typeof ed.library !== "string" || ed.library.length > 200)) throw invalid("the library must be a text of up to 200 characters");
    const s = ((ed.undo ? e.library : e.unresolved) ?? []).find((x) => x.line === ed.line && x.call === ed.call);
    if (!s) throw invalid(`there is no ${ed.undo ? "library" : "unresolved"} call to ${String(ed.call)} at ${sourceFile}#L${ed.line}`);
    const item = { from: `${sourceFile}#${s.from}`, call: s.call }, library = ed.library?.replace(/\s+/g, " ").trim();
    if (ed.undo) {
      // It may be in the file of its repo (`repos/<repo>/calls.yaml`), if a model wrote it there.
      r = previous === null ? { content: "", change: false } : removeLibrary(previous, item);
      if (!r.change) throw invalid(`${item.from} → ${item.call} is not declared in ${rel(callsFile)}: take it out by hand from the calls.yaml of its repo`);
    } else r = addDeclaration(previous, "libraries", { ...item, ...(library ? { library } : {}), origin: "person" });
  } else {
    throw invalid(`unknown edit type: ${String((ed as { type?: unknown }).type)}`);
  }

  if (r.change) {
    await mkdir(dirname(callsFile), { recursive: true });
    await writeAtomic(callsFile, r.content);
  }
  return {
    written: rel(callsFile),
    change: r.change,
    missingReindex: r.change,
    message: r.change ? `Declared in ${join(c.name, CALLS_FILE)}. It enters the index when brain ${c.name} is reindexed.` : `That line was already declared in ${CALLS_FILE}: nothing was written.`,
  };
}
