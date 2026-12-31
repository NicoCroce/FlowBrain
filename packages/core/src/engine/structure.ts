import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isMap, isSeq, parseDocument, YAMLSeq } from "yaml";
import { architectureOf } from "../architecture.js";
import { cmp } from "../canonical.js";
import { IS_TEST } from "../features.js";
import { LAYERS, layerOf, layerOrigin, NO_LAYER, type Layer } from "../layers.js";
import { parseLegacyYaml } from "../legacy-yaml.js";
import { normalizeEol } from "../paths.js";
import { eolOf, withEol } from "../platform.js";
import { brainFileParts } from "../repo-files.js";
import { isWithin } from "../schema.js";
import { BASELINE_FILE, isNewCycle, isNewImport, readBaseline, solvedSince, type Baseline } from "./baseline.js";
import { index } from "./code.js";
import type { Context } from "./context.js";
import { proposeRules, type ProposedRule } from "./proposals.js";
import { QueryError } from "./tools.js";

/**
 * How the code holds together (dec. 398): files that import each other in a circle, the ones most of the code leans on, and
 * which layer depends on which, against the rules the project declares in `architecture.yaml`. It reads imports, not calls:
 * a use case that receives a repository through an interface depends on the interface, not on the class behind it.
 */

/** The project's rules: `architecture.yaml` in the brain and `repos/<repo>/architecture.yaml`. */
export const ARCHITECTURE_FILE = "architecture.yaml";

export interface ArchitectureRule {
  /** Layers (`domain`) or paths (`src/domain/**`, `repo-x:src/**`) that must not depend on… */
  from?: string[];
  not?: string[];
  /** A path with `{name}`: two files whose `{name}` differs must not depend on each other (`src/features/{name}/**`). */
  apart?: string;
  /** Paths the rule leaves out, on either side. */
  except?: string[];
  /** `true`: what an index file passes on may be used; reaching the file behind it, not. */
  index?: boolean;
  /** `false`: importing only types is allowed. */
  types?: boolean;
  why?: string;
  /** Only for the files of this repo: the rule is written in its folder, or says it. */
  repo?: string;
}
export interface ArchitectureRules {
  rules: ArchitectureRule[];
  /** Repos (`*`: all) where an import cycle breaks the rules. */
  noCycles: string[];
  /** Repos (`*`: all) whose import cycles the project accepts: every one, or only those an index file closes. */
  okCycles?: Array<{ repo: string; only: "all" | "index" }>;
  /** What a person decided to leave as it is, with the reason (dec. 405). */
  accepted?: Accepted[];
  /** Proposals a person said are not rules: they are not proposed again (dec. 406). */
  discarded?: Discarded[];
  /** The project's words: what each one means and how else it is called (dec. 406). */
  concepts?: Concept[];
  /** What the project asks before calling itself stable, where it differs from STABLE_ASKS (dec. 407). */
  stable?: Partial<Record<StableAsk, boolean>>;
  /** What was pending when someone decided it would not get worse (dec. 408). */
  baseline?: Baseline;
  malformed: string[];
}

/**
 * What a stable project asks by default, in the order it is worth doing: understand it, define what is right, protect what will
 * move and fix it (dec. 407). What is `false` can wait: it is told apart and does not hold anything back.
 */
export const STABLE_ASKS = {
  fidelity: true, drafts: true,
  define: true, layers: true, words: true, unassigned: false,
  near: true, specs: false,
  rule: true, cycle: true, index: true, contracts: true, habit: false,
} as const satisfies Record<string, boolean>;
export type StableAsk = keyof typeof STABLE_ASKS;
export const isStableAsk = (k: unknown): k is StableAsk => typeof k === "string" && Object.hasOwn(STABLE_ASKS, k);

/** `rule` as FlowBrain words it (or `cycles: forbid`); `repo`: only there. */
export interface Discarded {
  rule: string;
  repo?: string;
}
/**
 * A word of the business: what it means here and the other names the code, the tables or the screens give it. `proposed`: the
 * agent wrote it and nobody confirmed it yet, so no answer uses it.
 */
export interface Concept {
  name: string;
  means: string;
  also?: string[];
  proposed?: true;
}

/**
 * Something a person looked at and left as it is: it stays listed, but nobody is asked to solve it. It says exactly what, so
 * anything new counts as pending: `imports` (`from -> to`, without the line, which moves) that break `rule` (as FlowBrain words
 * it; without it, imports against the usual direction), or a `cycle` (its files; if another joins the circle, it is pending again).
 */
export interface Accepted {
  imports?: string[];
  rule?: string;
  cycle?: string[];
  why: string;
}
/** How an accepted import is written. */
export const importKey = (from: string, to: string) => `${from.replace(/#L\d+$/, "")} -> ${to}`;

/** What the project decided about a repo's cycles. What is written for the repo wins over what is written for all. */
export function cyclesOf(d: Pick<ArchitectureRules, "noCycles" | "okCycles">, repo: string): "forbid" | "all" | "index" | null {
  for (const r of [repo, "*"]) {
    if (d.noCycles.includes(r)) return "forbid";
    const ok = d.okCycles?.find((x) => x.repo === r);
    if (ok) return ok.only;
  }
  return null;
}

/** Does the project's cycles setting accept this one? */
export const cycleAllowed = (d: Pick<ArchitectureRules, "noCycles" | "okCycles">, c: Pick<Cycle, "repo" | "onlyTypes" | "onlyThrough">): boolean => {
  const said = c.onlyTypes ? null : cyclesOf(d, c.repo);
  return said === "all" || (said === "index" && !!c.onlyThrough);
};

export async function loadArchitecture(root: string): Promise<ArchitectureRules | null> {
  const parts = await brainFileParts(root, ARCHITECTURE_FILE), taken = await readFile(join(root, BASELINE_FILE), "utf8").catch(() => null);
  if (!parts.length && taken === null) return null;
  const out = readArchitecture(parts);
  if (taken !== null) {
    try {
      out.baseline = readBaseline(taken);
    } catch (e) {
      out.malformed.push(`${BASELINE_FILE}: ${(e as Error).message.split("\n")[0]}`);
    }
  }
  return out;
}

const isLayer = (x: string): x is Layer => (LAYERS as readonly string[]).includes(x) && x !== NO_LAYER;

export function readArchitecture(parts: Array<{ path: string; text: string }>): ArchitectureRules {
  const out: ArchitectureRules = { rules: [], noCycles: [], malformed: [] };
  for (const { path, text } of parts) {
    const repo = /^repos\/([^/]+)\//.exec(path)?.[1];
    let doc: { rules?: unknown; cycles?: unknown; accepted?: unknown; discarded?: unknown; concepts?: unknown; stable?: unknown } | null;
    try {
      doc = parseLegacyYaml(text) as typeof doc;
    } catch (e) {
      out.malformed.push(`${path}: invalid YAML (${(e as Error).message.split("\n")[0]})`);
      continue;
    }
    if (doc?.cycles === "forbid") out.noCycles.push(repo ?? "*");
    else if (doc?.cycles === "allow" || doc?.cycles === "allow-index") (out.okCycles ??= []).push({ repo: repo ?? "*", only: doc.cycles === "allow" ? "all" : "index" });
    else if (doc?.cycles !== undefined) out.malformed.push(`${path}: cycles must be forbid, allow or allow-index`);
    if (doc?.rules !== undefined && !Array.isArray(doc.rules)) out.malformed.push(`${path}: rules must be a list`);
    (Array.isArray(doc?.rules) ? (doc.rules as Array<Record<string, unknown> | null>) : []).forEach((r, i) => {
      const list = (v: unknown) => [v].flat().filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim());
      const from = list(r?.["from"]), not = list(r?.["not"]), apart = list(r?.["apart"])[0], except = list(r?.["except"]);
      const unknown = Object.keys(r ?? {}).filter((k) => !["from", "not", "apart", "except", "index", "types", "why", "repo"].includes(k));
      const word = [...from, ...not].find((x) => !isLayer(x) && !/[/*:]/.test(x));
      const problem =
        unknown.length ? `unknown field ${unknown.join(", ")}`
        : apart ? (from.length || not.length ? "apart goes without from and not" : /\{\w+\}/.test(apart) ? null : "apart needs a {name} in its path")
        : !from.length || !not.length ? "it needs from and not, or apart"
        : word ? `${word} is neither a layer (${LAYERS.filter((l) => l !== NO_LAYER).join(", ")}) nor a path`
        : null;
      if (problem) out.malformed.push(`${path}: rule ${i + 1}: ${problem}`);
      else
        out.rules.push({
          ...(apart ? { apart } : { from, not }),
          ...(except.length ? { except } : {}),
          ...(r?.["index"] === true ? { index: true } : {}),
          ...(r?.["types"] === false ? { types: false } : {}),
          ...(typeof r?.["why"] === "string" ? { why: r["why"].trim() } : {}),
          ...(repo ?? list(r?.["repo"])[0] ? { repo: repo ?? list(r?.["repo"])[0]! } : {}),
        });
    });
    if (doc?.accepted !== undefined && !Array.isArray(doc.accepted)) out.malformed.push(`${path}: accepted must be a list`);
    (Array.isArray(doc?.accepted) ? (doc.accepted as Array<Record<string, unknown> | null>) : []).forEach((x, i) => {
      const list = (v: unknown) => [v].flat().filter((s): s is string => typeof s === "string" && !!s.trim()).map((s) => s.trim());
      const imports = list(x?.["imports"]), cycle = list(x?.["cycle"]), rule = list(x?.["rule"])[0], why = list(x?.["why"])[0];
      const problem =
        !why ? "it needs why: the reason it stays as it is"
        : !imports.length === !cycle.length ? "it needs imports or cycle"
        : imports.some((s) => !/^\S.*:.* -> \S.*:/.test(s)) ? 'each import is written "repo-x:path -> repo-x:path"'
        : null;
      if (problem) out.malformed.push(`${path}: accepted ${i + 1}: ${problem}`);
      else (out.accepted ??= []).push({ ...(imports.length ? { imports, ...(rule ? { rule } : {}) } : { cycle }), why: why! });
    });
    const some = (k: "discarded" | "concepts") => {
      if (doc?.[k] !== undefined && doc[k] !== null && !Array.isArray(doc[k])) out.malformed.push(`${path}: ${k} must be a list`);
      return Array.isArray(doc?.[k]) ? (doc[k] as Array<Record<string, unknown> | null>) : [];
    };
    const word = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v).trim() : "");
    for (const x of some("discarded")) if (word(x?.["rule"])) (out.discarded ??= []).push({ rule: word(x!["rule"]), ...(word(x!["repo"]) ? { repo: word(x!["repo"]) } : {}) });
    if (doc?.stable !== undefined && doc.stable !== null) {
      if (typeof doc.stable !== "object" || Array.isArray(doc.stable)) out.malformed.push(`${path}: stable must say yes or no to each thing (${Object.keys(STABLE_ASKS).join(", ")})`);
      else for (const [k, v] of Object.entries(doc.stable)) {
        if (isStableAsk(k) && typeof v === "boolean") (out.stable ??= {})[k] = v;
        else out.malformed.push(`${path}: stable: ${k}: ${isStableAsk(k) ? "it must be true or false" : `it is none of ${Object.keys(STABLE_ASKS).join(", ")}`}`);
      }
    }
    some("concepts").forEach((x, i) => {
      const name = word(x?.["name"]), means = word(x?.["means"]), also = [x?.["also"]].flat().map(word).filter(Boolean), status = x?.["status"];
      if (!name || !means) out.malformed.push(`${path}: concept ${i + 1}: it needs name and means`);
      else if (status !== undefined && status !== "proposed" && status !== "confirmed") out.malformed.push(`${path}: concept ${name}: status is proposed or confirmed`);
      else (out.concepts ??= []).push({ name, means, ...(also.length ? { also } : {}), ...(status === "proposed" ? { proposed: true as const } : {}) });
    });
  }
  return out;
}

const ACCEPTED_NOTE = " What a person decided to leave as it is, with the reason. Remove an entry and it is pending again.";
export type ArchitectureDecision = { imports: string[]; rule?: string; why: string | null } | { cycle: string[]; why: string | null };

/**
 * Writes down that something stays as it is, or takes it back (`why` null). Text to text, keeping the comments. What was already
 * accepted takes the new reason. `null` as text: there is no file yet.
 */
export function decideArchitecture(text: string | null, d: ArchitectureDecision): { content: string; change: boolean } {
  const eol = eolOf(text ?? ""), previous = normalizeEol(text ?? "version: 1\n");
  const doc = parseDocument(previous, { version: "1.2", schema: "core" });
  if (doc.errors.length) throw new Error(`${ARCHITECTURE_FILE}: invalid YAML (${doc.errors[0]!.message.split("\n")[0]}); fix it before deciding`);
  let seq: unknown = doc.get("accepted", true);
  if (seq !== undefined && seq !== null && !isSeq(seq) && (seq as { value?: unknown }).value !== null) throw new Error(`${ARCHITECTURE_FILE}: accepted must be a list; fix it before deciding`);
  const strings = (v: unknown) => (isSeq(v) ? v.items.map((x) => String((x as { value?: unknown }).value ?? x)) : typeof v === "string" ? [v] : []);
  let change = false;
  if (isSeq(seq)) {
    seq.items = seq.items.filter((x) => {
      if (!isMap(x)) return true;
      if ("cycle" in d) {
        const had = strings(x.get("cycle"));
        if (!had.length || !d.cycle.every((f) => had.includes(f))) return true;
        change = true;
        return false;
      }
      const had = strings(x.get("imports"));
      if (!had.length || (x.get("rule") ?? undefined) !== d.rule) return true;
      const left = had.filter((i) => !d.imports.includes(i));
      if (left.length === had.length) return true;
      change = true;
      if (left.length) x.set("imports", doc.createNode(left));
      return left.length > 0;
    });
    if (!seq.items.length) doc.delete("accepted");
  }
  if (d.why === null) return change ? { content: withEol(doc.toString({ lineWidth: 0 }), eol), change } : { content: text ?? previous, change };
  seq = doc.get("accepted", true);
  const list = isSeq(seq) ? seq : new YAMLSeq();
  if (list !== seq) {
    list.commentBefore = ACCEPTED_NOTE;
    doc.set("accepted", list);
  }
  list.items.push(doc.createNode("cycle" in d ? { cycle: d.cycle, why: d.why } : { imports: d.imports, ...(d.rule ? { rule: d.rule } : {}), why: d.why }));
  return { content: withEol(doc.toString({ lineWidth: 0 }), eol), change: true };
}

export type RuleToWrite = Pick<ArchitectureRule, "from" | "not" | "apart" | "index" | "except" | "why" | "repo">;
/**
 * Writes what a person decided about something FlowBrain or the agent proposed: a rule (or `cycles: forbid`) to declare, a
 * proposal that is not a rule (`undo`: propose it again), or a concept to confirm or take out. Text to text, keeping the comments.
 */
export function defineArchitecture(text: string | null, d: { rule: RuleToWrite } | { cycles: "forbid" } | { discard: Discarded; undo?: boolean } | { concept: string; confirm: boolean } | { stable: StableAsk; asked: boolean }): { content: string; change: boolean } {
  const eol = eolOf(text ?? ""), previous = normalizeEol(text ?? "version: 1\n");
  const doc = parseDocument(previous, { version: "1.2", schema: "core" });
  if (doc.errors.length) throw new Error(`${ARCHITECTURE_FILE}: invalid YAML (${doc.errors[0]!.message.split("\n")[0]}); fix it before deciding`);
  const listOf = (k: string): YAMLSeq => {
    const had: unknown = doc.get(k, true);
    if (isSeq(had)) return had;
    if (had !== undefined && had !== null && (had as { value?: unknown }).value !== null) throw new Error(`${ARCHITECTURE_FILE}: ${k} must be a list; fix it before deciding`);
    const seq = new YAMLSeq();
    doc.set(k, seq);
    return seq;
  };
  const done = () => ({ content: withEol(doc.toString({ lineWidth: 0 }), eol), change: true }), same = { content: text ?? previous, change: false };
  if ("cycles" in d) {
    if (doc.get("cycles") === d.cycles) return same;
    doc.set("cycles", d.cycles);
    return done();
  }
  if ("stable" in d) {
    // Only what differs from the default is written: the file says what the project decided, not everything there is.
    const had: unknown = doc.getIn(["stable", d.stable]), usual = STABLE_ASKS[d.stable] === d.asked;
    if (usual ? had === undefined : had === d.asked) return same;
    if (!usual) doc.setIn(["stable", d.stable], d.asked);
    else {
      doc.deleteIn(["stable", d.stable]);
      const left: unknown = doc.get("stable", true);
      if (isMap(left) && !left.items.length) doc.delete("stable");
    }
    return done();
  }
  if ("rule" in d) {
    const { from, not, apart, index: byIndex, except, repo, why } = d.rule;
    const seq = listOf("rules");
    seq.flow = false;
    seq.items.push(doc.createNode({ ...(apart ? { apart } : { from, not }), ...(byIndex ? { index: true } : {}), ...(except?.length ? { except } : {}), ...(repo ? { repo } : {}), ...(why ? { why } : {}) }));
    return done();
  }
  const key = "concept" in d ? "concepts" : "discarded", seq: unknown = doc.get(key, true);
  const at = isSeq(seq) ? seq.items.findIndex((x) => isMap(x) && ("concept" in d ? String(x.get("name")).trim() === d.concept : x.get("rule") === d.discard.rule && (x.get("repo") ?? undefined) === d.discard.repo)) : -1;
  if ("concept" in d && d.confirm) {
    const x = at < 0 ? null : (seq as YAMLSeq).items[at];
    if (!isMap(x) || x.get("status") !== "proposed") return same;
    x.delete("status");
    return done();
  }
  if ("concept" in d || d.undo) {
    if (at < 0) return same;
    (seq as YAMLSeq).items.splice(at, 1);
    if (!(seq as YAMLSeq).items.length) doc.delete(key);
    return done();
  }
  if (at >= 0) return same;
  listOf(key).items.push(doc.createNode(d.discard));
  return done();
}

/** A path with `*` and `**` over `repo:path` (or over the path of any repo, if it names none). `{name}` is one folder or file, captured. */
function pathMatcher(glob: string): (file: string) => string[] | null {
  const withRepo = /^[^/*{]+:/.test(glob);
  const re = new RegExp(
    `^${glob
      .split(/(\*\*\/?|\*|\{\w+\})/)
      .map((t) => (t === "**/" ? "(?:.*/)?" : t === "**" ? ".*" : t === "*" ? "[^/]*" : /^\{\w+\}$/.test(t) ? "([^/]+)" : t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
      .join("")}$`,
  );
  return (file) => {
    const m = re.exec(withRepo ? file : file.slice(file.indexOf(":") + 1));
    return m ? m.slice(1) : null;
  };
}

interface Dep {
  from: string;
  to: string;
  /** Absent: a project extractor declared it without a line. */
  line?: number;
  types?: true;
  through?: string;
  /** It is not known which of its names are used. */
  whole?: true;
}
/** The languages whose reader says which names each import brings and where they are declared. */
const BY_NAMES = /\.([cm]?[jt]sx?|vue|svelte|astro)$/;
const evOf = (d: Dep) => (d.line === undefined ? d.from : `${d.from}#L${d.line}`);

/** The files in circles: each group where every file reaches every other (Tarjan, without recursion: a chain can be long). */
export function circles(nodes: Iterable<string>, next: (n: string) => Iterable<string>): string[][] {
  const order = new Map<string, number>(), low = new Map<string, number>(), stack: string[] = [], open = new Set<string>(), out: string[][] = [];
  for (const start of nodes) {
    if (order.has(start)) continue;
    const work: Array<{ n: string; it: Iterator<string> }> = [];
    const enter = (n: string) => {
      order.set(n, order.size);
      low.set(n, order.get(n)!);
      stack.push(n);
      open.add(n);
      work.push({ n, it: next(n)[Symbol.iterator]() });
    };
    enter(start);
    while (work.length) {
      const { n, it } = work[work.length - 1]!, r = it.next();
      if (!r.done) {
        if (!order.has(r.value)) enter(r.value);
        else if (open.has(r.value)) low.set(n, Math.min(low.get(n)!, order.get(r.value)!));
        continue;
      }
      work.pop();
      const up = work[work.length - 1];
      if (up) low.set(up.n, Math.min(low.get(up.n)!, low.get(n)!));
      if (low.get(n) !== order.get(n)) continue;
      const group = stack.splice(stack.lastIndexOf(n));
      for (const x of group) open.delete(x);
      if (group.length > 1) out.push(group.sort(cmp));
    }
  }
  return out;
}

/** The shortest circle inside a group, starting from its first file in alphabetical order. */
function shortestCircle(group: string[], next: Map<string, Dep[]>): Dep[] {
  let best: Dep[] = [];
  for (const start of group) {
    const came = new Map<string, Dep>();
    let level = [start], depth = 0, closed: Dep | null = null;
    while (level.length && !closed && (!best.length || depth + 1 < best.length)) {
      depth++;
      const following: string[] = [];
      for (const n of level) {
        for (const d of next.get(n) ?? []) {
          if (d.to === start) { closed ??= d; continue; }
          if (came.has(d.to)) continue;
          came.set(d.to, d);
          following.push(d.to);
        }
      }
      level = following;
    }
    if (!closed) continue;
    const path = [closed];
    while (path[0]!.from !== start) path.unshift(came.get(path[0]!.from)!);
    best = path;
    if (best.length === 2) break;
  }
  return best;
}

/**
 * Imports that, taken out, leave no circle in the group (Eades, Lin and Smyth: orders the files so that few imports go
 * backwards). It is one way to break it, short but not always the shortest.
 */
function toCut(group: string[], next: Map<string, Dep[]>): Dep[] {
  const left = new Set(group), out = new Map<string, number>(), into = new Map<string, number>(), before = new Map<string, string[]>();
  for (const n of group) {
    out.set(n, (next.get(n) ?? []).length);
    for (const d of next.get(n) ?? []) {
      into.set(d.to, (into.get(d.to) ?? 0) + 1);
      (before.get(d.to) ?? before.set(d.to, []).get(d.to)!).push(n);
    }
  }
  const head: string[] = [], tail: string[] = [];
  const take = (n: string, where: string[]) => {
    left.delete(n);
    where.push(n);
    for (const d of next.get(n) ?? []) into.set(d.to, into.get(d.to)! - 1);
    for (const p of before.get(n) ?? []) out.set(p, out.get(p)! - 1);
  };
  while (left.size) {
    let pick: string | null = null, where = head, most = -Infinity;
    for (const n of left) {
      const o = out.get(n)!, i = into.get(n) ?? 0;
      if (!o || !i) {
        pick = n;
        where = o ? head : tail;
        break;
      }
      if (o - i > most) [pick, most] = [n, o - i];
    }
    take(pick!, where);
  }
  const at = new Map([...head, ...tail.reverse()].map((n, i) => [n, i]));
  return group.flatMap((n) => (next.get(n) ?? []).filter((d) => at.get(d.to)! < at.get(n)!));
}

export interface Cycle {
  repo: string;
  files: string[];
  /** One short circle of the group, import by import. */
  example: Array<{ from: string; to: string; ev: string }>;
  /** Imports that, taken out, leave the group without circles. */
  cut: Array<{ ev: string; to: string }>;
  /** Only types go around: nothing breaks when it runs. */
  onlyTypes?: true;
  /** The index does not say whether its imports only bring types (made by an older FlowBrain, or declared by an extractor). */
  kindUnknown?: true;
  /** The code does not depend in a circle: these files, which only pass on others, close it. Importing the file itself, not them, undoes it. */
  onlyThrough?: string[];
  /** A person left this one as it is: why. */
  accepted?: string;
  /** It was not there when the baseline was taken. */
  new?: true;
}
export interface CentralFile {
  file: string;
  layer: Layer;
  /** Files that import it, counting those that reach it through an `index`. */
  usedBy: number;
  /** Files that depend on it, directly or not. */
  reaches: number;
  features: number;
  /** It declares nothing: it only passes on other files. */
  passesOn?: true;
}
export interface Violation {
  /** Position of the rule in `rules`. */
  rule: number;
  ev: string;
  to: string;
  types?: true;
  through?: string;
  /** A person left it as it is: why. */
  accepted?: string;
  /** It was not there when the baseline was taken. */
  new?: true;
}

export interface ArchitectureParams {
  repo?: string;
  budget_tokens?: number | null;
  /** Each rule with the files it speaks of (`speaksOf`), for a screen: an answer for an agent only says how many. */
  ruleFiles?: boolean;
}

export const CYCLES_RULE = "cycles: forbid";
const said = (r: Pick<ArchitectureRule, "from" | "not" | "apart" | "index">) => `${r.apart ? `${r.apart}: apart from each other` : `${r.from!.join(", ")} must not depend on ${r.not!.join(", ")}`}${r.index ? ", except through their index" : ""}`;

/** Each rule as two questions: does it speak of this file, and does going from one file to another break it. */
export function ruleMatchers(rules: ArchitectureRule[], layer: (file: string) => Layer) {
  const repoOf = (f: string) => f.slice(0, f.indexOf(":"));
  return rules.map((r) => {
    const side = (xs: string[]) => {
      const names = new Set(xs.filter(isLayer)), paths = xs.filter((x) => !isLayer(x)).map(pathMatcher);
      return (f: string) => names.has(layer(f)) || paths.some((m) => m(f));
    };
    const except = (r.except ?? []).map(pathMatcher), out = (f: string) => (r.repo !== undefined && repoOf(f) !== r.repo) || except.some((m) => m(f));
    const group = r.apart ? pathMatcher(r.apart) : null, from = side(r.from ?? []), not = side(r.not ?? []);
    const breaks = (from_: string, to: string) => {
      if (!group) return from(from_) && not(to);
      const a = group(from_), b = group(to);
      return !!a && !!b && a.join("/") !== b.join("/");
    };
    return { speaksOf: (f: string) => !out(f) && !!(group ? group(f) : from(f)), breaks: (d: Pick<Dep, "from" | "to">) => !out(d.from) && !out(d.to) && breaks(d.from, d.to) };
  });
}

export function architecture(ctx: Context, p: ArchitectureParams = {}) {
  const ix = index(ctx);
  if (p.repo !== undefined && ctx.node.get(p.repo)?.type !== "repo") throw new QueryError("unknown_node", `no such repo: ${p.repo}`);
  const repoOf = (f: string) => f.slice(0, f.indexOf(":"));
  const mine = [...ix.structure].filter(([f]) => (!p.repo || repoOf(f) === p.repo) && !IS_TEST.test(f)).sort(([a], [b]) => cmp(a, b));
  const known = new Set(mine.map(([f]) => f));
  const passesOn = (f: string) => {
    const e = ix.structure.get(f);
    return !!e && !e.symbols.length && e.imports.length > 0;
  };

  // The imports as they are written, and what each file really depends on: not the `index`, but what it passes on.
  const written = new Map<string, Dep[]>(), real = new Map<string, Dep[]>();
  for (const [file, e] of mine) {
    const repo = repoOf(file), at = e.imported ?? [];
    const lines = new Set(at.map((x) => x.file));
    const deps: Dep[] = [...at.map((x) => ({ from: file, to: `${repo}:${x.file}`, line: x.line, ...(x.types ? { types: true as const } : {}), ...(x.through ? { through: `${repo}:${x.through}` } : {}), ...(x.whole || !BY_NAMES.test(file) ? { whole: true as const } : {}) })), ...e.imports.filter((i) => !lines.has(i)).map((i) => ({ from: file, to: `${repo}:${i}`, whole: true as const }))].filter((d) => known.has(d.to) && d.to !== file);
    written.set(file, deps.filter((d) => !d.through));
    // Go imports a whole package: it depends on the files of it whose code it uses.
    const used = e.symbols.length && file.endsWith(".go") ? new Set([...e.invokes, ...(e.references ?? [])].map((x) => `${repo}:${x.file}`)) : null;
    const byFile = new Map<string, Dep>();
    for (const d of deps) {
      // Imported by names: what it uses is in the files behind it, or outside the repo (an index that passes on a package).
      if ((!d.through && !d.whole && passesOn(d.to)) || (used && !used.has(d.to))) continue;
      const had = byFile.get(d.to);
      if (!had || (had.types && !d.types)) byFile.set(d.to, d);
    }
    real.set(file, [...byFile.values()]);
  }

  // ---------- circles ----------
  const cycles: Cycle[] = [];
  const running = new Map([...written].map(([f, ds]) => [f, ds.filter((d) => !d.types)]));
  const groupsOf = (g: Map<string, Dep[]>) => circles(g.keys(), (n) => (g.get(n) ?? []).map((d) => d.to));
  const describe = (files: string[], g: Map<string, Dep[]>, extra: Partial<Cycle>): Cycle => {
    const inside = new Set(files), sub = new Map(files.map((f) => [f, (g.get(f) ?? []).filter((d) => inside.has(d.to))]));
    return {
      repo: repoOf(files[0]!),
      files,
      example: shortestCircle(files, sub).map((d) => ({ from: d.from, to: d.to, ev: evOf(d) })),
      cut: toCut(files, sub).map((d) => ({ ev: evOf(d), to: d.to })),
      ...(!extra.onlyTypes && [...sub.values()].flat().some((d) => d.line === undefined) ? { kindUnknown: true as const } : {}),
      ...extra,
    };
  };
  const live = groupsOf(running);
  for (const files of live) {
    const inside = new Set(files);
    // Taken whole, an index counts with all it passes on.
    const whole = new Set(files.filter((f) => !passesOn(f)).flatMap((f) => (real.get(f) ?? []).map((d) => d.to)).filter(passesOn));
    for (const f of whole) for (const d of written.get(f) ?? []) if (passesOn(d.to)) whole.add(d.to);
    const direct = new Map(files.map((f) => [f, passesOn(f) && !whole.has(f) ? [] : (real.get(f) ?? []).filter((d) => !d.types && inside.has(d.to))]));
    const through = files.filter(passesOn);
    cycles.push(describe(files, running, through.length && !groupsOf(direct).length ? { onlyThrough: through } : {}));
  }
  const around = new Set(live.flat());
  for (const files of groupsOf(written)) if (!files.some((f) => around.has(f))) cycles.push(describe(files, written, { onlyTypes: true }));
  const weight = (c: Cycle) => (c.onlyTypes ? 2 : c.onlyThrough ? 1 : 0);
  cycles.sort((a, b) => weight(a) - weight(b) || b.files.length - a.files.length || cmp(a.files[0]!, b.files[0]!));

  // ---------- what most of the code leans on ----------
  const usedBy = new Map<string, Set<string>>();
  const lean = (to: string, from: string) => (usedBy.get(to) ?? usedBy.set(to, new Set()).get(to)!).add(from);
  for (const [f, ds] of real) for (const d of ds) lean(d.to, f);
  for (const [f, ds] of written) for (const d of ds) if (passesOn(d.to)) lean(d.to, f);
  const filesIn = new Map<string, number>();
  for (const [f] of mine) filesIn.set(repoOf(f), (filesIn.get(repoOf(f)) ?? 0) + 1);
  /** Used by at least 1 % of the files of its repo, and by 5: below that a file is used, not central. */
  const enough = (repo: string) => Math.max(5, Math.ceil(filesIn.get(repo)! / 100));
  const reach = (file: string) => {
    const seen = new Set([file]), queue = [file];
    for (let n = queue.pop(); n !== undefined; n = queue.pop()) for (const x of usedBy.get(n) ?? []) if (!seen.has(x)) { seen.add(x); queue.push(x); }
    seen.delete(file);
    return seen;
  };
  const owners = [...ix.cards.values()].filter((c) => c.code.length);
  const ownersOf = new Map(mine.map(([f]) => [f, owners.filter((c) => c.code.some((x) => isWithin(f, x))).map((c) => c.id)]));
  const featuresOf = (files: Set<string>) => new Set([...files].flatMap((f) => ownersOf.get(f) ?? [])).size;
  const central: CentralFile[] = [...usedBy]
    .filter(([f, by]) => by.size >= enough(repoOf(f)))
    .map(([file, by]) => {
      const all = reach(file);
      return { file, layer: layerOf(file), usedBy: by.size, reaches: all.size, features: featuresOf(all), ...(passesOn(file) ? { passesOn: true as const } : {}) };
    })
    .sort((a, b) => (a.passesOn ? 1 : 0) - (b.passesOn ? 1 : 0) || b.usedBy - a.usedBy || b.reaches - a.reaches || cmp(a.file, b.file));

  // ---------- layers and rules ----------
  const layer = new Map(mine.map(([f]) => [f, layerOf(f)]));
  const between = new Map<string, { from: Layer; to: Layer; imports: number; types: number }>();
  const all = [...real.values()].flat().filter((d) => !passesOn(d.from));
  for (const d of all) {
    const from = layer.get(d.from)!, to = layer.get(d.to)!;
    const b = between.get(`${from} ${to}`) ?? between.set(`${from} ${to}`, { from, to, imports: 0, types: 0 }).get(`${from} ${to}`)!;
    b.imports++;
    if (d.types) b.types++;
  }
  const rank = (l: Layer) => LAYERS.indexOf(l);
  const layers = [...between.values()].sort((a, b) => rank(a.from) - rank(b.from) || rank(a.to) - rank(b.to));

  const declared = ctx.architectureRules ?? { rules: [], noCycles: [], malformed: [] };
  const rules = declared.rules.filter((r) => !p.repo || !r.repo || r.repo === p.repo);
  const violations: Violation[] = [];
  // What a person left as it is. An entry that finds nothing is said: it was solved, or its rule changed.
  const decided = (declared.accepted ?? []).filter((x) => !p.repo || (x.imports ?? x.cycle)!.some((s) => s.startsWith(`${p.repo}:`)));
  const reasons = new Map<string, string>(decided.flatMap((x) => (x.imports ?? []).map((i) => [`${x.rule ?? ""}\n${i}`, x.why] as const)));
  const met = new Set<string>();
  const acceptedImport = (rule: string, d: Dep): { accepted?: string } => {
    const k = `${rule}\n${importKey(d.from, d.to)}`, why = reasons.get(k);
    if (why === undefined) return {};
    met.add(k);
    return { accepted: why };
  };
  const baseline = declared.baseline;
  const metCycles = new Set<Accepted>();
  for (const c of cycles) {
    const x = c.onlyTypes ? undefined : decided.find((y) => y.cycle && c.files.every((f) => y.cycle!.includes(f)));
    if (!x) continue;
    metCycles.add(x);
    c.accepted = x.why;
  }
  // What the project's cycles setting accepts is not asked of anyone, so it cannot make anything worse.
  if (baseline) for (const c of cycles) if (!c.onlyTypes && c.accepted === undefined && !cycleAllowed(declared, c) && isNewCycle(baseline, c)) c.new = true;
  const matched = ruleMatchers(rules, (f) => layer.get(f) ?? layerOf(f));
  const counted = rules.map((r, rule) => {
    const { speaksOf, breaks } = matched[rule]!, applies = mine.flatMap(([f]) => (speaksOf(f) ? [f] : []));
    const mineBroken = all.filter((d) => !(d.types && r.types === false) && !(r.index && (d.through || passesOn(d.to))) && breaks(d));
    const found = mineBroken.map((d) => ({ rule, ev: evOf(d), to: d.to, ...(d.types ? { types: true as const } : {}), ...(d.through ? { through: d.through } : {}), ...acceptedImport(said(r), d) })).map((v): Violation => (baseline && v.accepted === undefined && isNewImport(baseline, said(r), v) ? { ...v, new: true } : v));
    violations.push(...found);
    const left = found.filter((v) => v.accepted === undefined).length;
    return { ...r, says: said(r), files: applies.length, ...(p.ruleFiles ? { speaksOf: applies } : {}), violations: left, ...(left < found.length ? { accepted: found.length - left } : {}) };
  });
  const forbidden = cycles.filter((c) => !c.onlyTypes && c.accepted === undefined && cyclesOf(declared, c.repo) === "forbid");
  const accepted = cycles.filter((c) => {
    return c.accepted !== undefined || cycleAllowed(declared, c);
  });

  // A layer that almost never depends on another that does depend on it: the few that do go against the project's own habit.
  const suggested = layers.flatMap((b) => {
    if (b.from === b.to || b.from === NO_LAYER || b.to === NO_LAYER || rules.some((r) => r.from?.includes(b.from) && r.not?.includes(b.to))) return [];
    const other = between.get(`${b.to} ${b.from}`)?.imports ?? 0;
    return other >= 10 && b.imports * 10 <= other
      ? [{ from: b.from, not: b.to, against: b.imports, otherWay: other, ev: all.filter((d) => layer.get(d.from) === b.from && layer.get(d.to) === b.to).map((d) => ({ ev: evOf(d), to: d.to, ...acceptedImport("", d) })) }]
      : [];
  });

  // ---------- what the code already does and nobody wrote ----------
  const repos = [...new Set(mine.map(([f]) => repoOf(f)))];
  const isDiscarded = (rule: string, repo?: string) => !!declared.discarded?.some((x) => x.rule === rule && (x.repo === undefined || repo === undefined || x.repo === repo));
  const proposed: Array<(ProposedRule | { cycles: "forbid"; shows: ProposedRule["shows"] }) & { says: string }> = repos.flatMap((repo) =>
    proposeRules({
      repo, files: mine.map(([f]) => f).filter((f) => repoOf(f) === repo), layer: (f) => layer.get(f) ?? layerOf(f), deps: [...real].flatMap(([f, ds]) => (repoOf(f) === repo ? ds : [])), isIndex: passesOn,
      covered: (from, to, apart) => matched.some((m, i) => !!rules[i]!.apart === apart && m.breaks({ from, to })),
    }).map((r) => ({ ...r, says: said(r) })).filter((r) => !isDiscarded(r.says, repo)));
  if (!p.repo && all.length >= 50 && !live.length && repos.every((r) => cyclesOf(declared, r) === null) && !isDiscarded(CYCLES_RULE)) proposed.push({ cycles: "forbid", says: CYCLES_RULE, shows: { files: mine.length, others: all.length } });
  // Without a layer, and it is not on purpose: neither the profile says so, nor is it an index or a tool's file.
  const undecided = mine.map(([f]) => f).filter((f) => {
    if (layer.get(f) !== NO_LAYER || layerOrigin(f) === "profile" || passesOn(f)) return false;
    const path = f.slice(f.indexOf(":") + 1);
    return !architectureOf(path, { symbols: ix.structure.get(f)!.symbols, layer: NO_LAYER, exists: (x) => known.has(`${repoOf(f)}:${x}`) });
  });

  const stale = decided.flatMap((x) => (x.cycle ? (metCycles.has(x) ? [] : [`cycle of ${x.cycle.join(", ")}`]) : x.imports!.filter((i) => !met.has(`${x.rule ?? ""}\n${i}`))));
  const left = violations.filter((v) => v.accepted === undefined).length;

  const seenRepos = new Set(repos);
  const solved = baseline ? solvedSince(baseline, { imports: new Set(violations.map((v) => `${counted[v.rule]!.says}\n${importKey(v.ev, v.to)}`)), cycles: cycles.filter((c) => !c.onlyTypes) }, (id) => seenRepos.has(repoOf(id))) : 0;

  const noLayer = [...layer.values()].filter((l) => l === NO_LAYER).length;
  const blind = new Map<string, number>();
  for (const [f] of mine) {
    const ext = /\.(\w+)$/.exec(f)?.[1]?.toLowerCase();
    if (ext && ["cs", "rb", "dart", "swift", "scala"].includes(ext) && !written.get(f)!.length) blind.set(ext, (blind.get(ext) ?? 0) + 1);
  }
  const old = new Set(mine.filter(([, e]) => e.imports.length && !e.imported).map(([f]) => repoOf(f)).filter((r) => ix.previousIndex?.includes(r)));
  return {
    query: { repo: p.repo ?? null },
    summary: {
      files: mine.length,
      imports: [...written.values()].reduce((n, x) => n + x.length, 0),
      cycles: cycles.filter((c) => !c.onlyTypes).length,
      filesInCycles: around.size,
      typeCycles: cycles.filter((c) => c.onlyTypes).length,
      central: central.length,
      rules: rules.length,
      violations: left,
      ...(left < violations.length ? { acceptedViolations: violations.length - left } : {}),
      forbiddenCycles: forbidden.length,
      ...(declared.okCycles || accepted.length ? { acceptedCycles: accepted.length } : {}),
      withoutLayer: noLayer,
      undecidedLayer: undecided.length,
      proposed: proposed.length,
      ...(baseline ? { newViolations: violations.filter((v) => v.new).length, newCycles: cycles.filter((c) => c.new).length } : {}),
    },
    ...(baseline ? { baseline: { date: baseline.date, solved } } : {}),
    rules: counted,
    ...(declared.noCycles.length ? { noCycles: declared.noCycles } : {}),
    ...(declared.okCycles ? { okCycles: declared.okCycles } : {}),
    violations,
    cycles,
    layers,
    suggested,
    // Rules nobody wrote and the code keeps: only a person makes one a rule.
    proposed,
    ...(undecided.length ? { undecidedLayer: undecided } : {}),
    ...(declared.concepts ? { concepts: declared.concepts } : {}),
    central,
    // Decisions that no longer apply to anything: solved, or their rule changed.
    ...(stale.length ? { staleAccepted: stale } : {}),
    // For whoever has to know how much was seen: extension → files whose imports nobody reads.
    ...(blind.size ? { unreadImports: Object.fromEntries(blind) } : {}),
    centralMeans: "used by at least 1 % of the files of its repo, and by 5; tests are left out",
    notices: [
      ...declared.malformed.map((m) => `rule not applied: ${m}`),
      ...counted.filter((r) => !r.files).map((r) => `a rule that applies to no file: ${r.says}`),
      ...(stale.length ? [`${stale.length} accepted in ${ARCHITECTURE_FILE} that no longer apply (solved, or their rule changed): remove them; they are in staleAccepted`] : []),
      ...(solved ? [`${solved} of what was pending when the baseline was taken is solved: \`flowbrain architecture --baseline\` takes it out, so it cannot come back`] : []),
      ...(old.size ? [`indexed by an older FlowBrain: ${[...old].join(", ")} has no line, kind or real target of each import, so circles of types and those an index file closes count as any other; reindex it`] : []),
      ...(undecided.length && rules.some((r) => [...(r.from ?? []), ...(r.not ?? [])].some(isLayer)) ? [`${undecided.length} files whose layer nobody decided: rules by layer do not see them (the project profile can say it)`] : []),
      ...(blind.size ? [`files whose imports are not read, so nothing is known of their circles or layers: ${[...blind].map(([e, n]) => `${n} .${e}`).join(", ")}`] : []),
      ...(mine.filter(([f]) => /\.(java|kts?|php)$/.test(f)).length * 20 > mine.length ? ["Java, Kotlin and PHP: a class of the same package or namespace is used without importing it, so that dependency is not seen"] : []),
    ],
  };
}
export type ArchitectureAnswer = ReturnType<typeof architecture>;

/**
 * The rules each file has to keep, for the notice an agent gets before editing it (dec. 408): small, and by folder where all its
 * files agree, so a new file has its neighbours'. `sets`: positions in `rules`; `root`: the clone, relative to the brain.
 */
export function editLimits(ctx: Context) {
  const ix = index(ctx), declared = ctx.architectureRules, rules = declared?.rules ?? [];
  if (!declared || !rules.length) return null;
  const matched = ruleMatchers(rules, layerOf), sets: number[][] = [], at = new Map<string, number>();
  const setOf = (f: string) => {
    const xs = matched.flatMap((m, i) => (m.speaksOf(f) ? [i] : [])), k = xs.join();
    if (!at.has(k)) at.set(k, sets.push(xs) - 1);
    return at.get(k)!;
  };
  const repos: Record<string, { root: string; folders: Record<string, number>; files: Record<string, number> }> = {};
  const byFolder = new Map<string, Array<[string, number]>>();
  for (const f of ix.structure.keys()) {
    if (IS_TEST.test(f)) continue;
    const folder = f.slice(0, Math.max(f.lastIndexOf("/"), f.indexOf(":") + 1));
    (byFolder.get(folder) ?? byFolder.set(folder, []).get(folder)!).push([f, setOf(f)]);
  }
  for (const [folder, files] of [...byFolder].sort(([a], [b]) => cmp(a, b))) {
    const i = folder.indexOf(":"), repo = folder.slice(0, i), root = ix.roots[repo];
    if (root === undefined) continue;
    const r = (repos[repo] ??= { root, folders: {}, files: {} }), n = new Map<number, number>();
    for (const [, s] of files) n.set(s, (n.get(s) ?? 0) + 1);
    const most = [...n].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]![0];
    r.folders[folder.slice(i + 1)] = most;
    for (const [f, s] of files) if (s !== most) r.files[f.slice(i + 1)] = s;
  }
  return { version: 1, rules: rules.map((r) => ({ says: said(r), ...(r.why ? { why: r.why } : {}) })), sets, repos };
}
export const LIMITS_FILE = "_build/limits.json";
