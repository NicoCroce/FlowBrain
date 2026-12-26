import { cmp, stringifyCompact } from "../canonical.js";
import { changedRepos, changedSinceIndex } from "../changed-since.js";
import type { GraphNode } from "../schema.js";
import type { Context } from "./context.js";
import { QueryError, symbolAt, walkGraph, trace } from "./tools.js";
import { searchWords } from "./words.js";

/** Budget of the context the hook injects in each message (not of the queries, which go whole). */
export const BUDGET_PROMPT = 2000;
import { tokens } from "./projection.js";

/**
 * Context to inject into a prompt ("hook" door). Deterministic: detects HTTP paths, files and
 * exact mentions of nodes in the text, and answers with the engine's same tools. If there is none, it proposes
 * the pieces found by words, said as what they are: candidates to check (dec. 389).
 */

export const MAX_TRACES = 3;
export const MAX_NODES = 5;
/** Without an exact mention, the pieces whose name covers most of the question: how many are proposed. */
export const MAX_CANDIDATES = 5;
const MIN_SECTION = 80;
const NAMEABLE_TYPES = new Set(["repo", "svc", "lib", "db", "queue", "ext", "table", "feat", "team", "decision"]);

export interface PromptContextParams {
  prompt: string;
  /** Name of the current repo's directory (basename of the git root), or null. */
  repoDir?: string | null;
  budget_tokens?: number;
}

export interface Section {
  title: string;
  result: unknown;
}

export interface PromptContext {
  repo: string | null;
  sections: Section[];
  omitted: number;
  text: string;
}

const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

/** Repo whose id (without `repo-`), name or alias matches the directory name. */
export function repoByDirectory(ctx: Context, dir: string): GraphNode | null {
  const q = normalize(dir.trim());
  const hits = ctx.graph.nodes.filter(
    (n) => n.type === "repo" && [n.id, n.id.slice(5), n.name, ...n.aliases].some((k) => normalize(k) === q),
  );
  return hits.length === 1 ? hits[0]! : null;
}

const indexes = new WeakMap<Context, Map<string, string[]>>();
function namesIndex(ctx: Context): Map<string, string[]> {
  let idx = indexes.get(ctx);
  if (idx) return idx;
  idx = new Map();
  for (const n of ctx.graph.nodes) {
    if (!NAMEABLE_TYPES.has(n.type)) continue;
    for (const k of new Set([n.id, n.name, ...n.aliases].map((x) => words(x).join(" ")))) {
      if (k.length < 3) continue;
      const l = idx.get(k) ?? [];
      l.push(n.id);
      idx.set(k, l);
    }
  }
  indexes.set(ctx, idx);
  return idx;
}

const words = (s: string) => normalize(s).split(/[^\p{L}\p{N}_-]+/u).filter(Boolean);

/**
 * Exact mentions (n-grams of up to 4 words), in order of appearance. With `onlyIds` only ids written
 * as is count (`table-user`): outside a repo of the brain, a common word in the request ("documents",
 * "configuration") is not enough to inject the context of a node that is named that way.
 */
function mentionedNodes(ctx: Context, prompt: string, onlyIds = false): string[] {
  const idx = namesIndex(ctx);
  const ws = words(prompt);
  const seen: string[] = [];
  for (let i = 0; i < ws.length; i++) {
    for (let n = 4; n >= 1; n--) {
      if (i + n > ws.length) continue;
      const phrase = ws.slice(i, i + n).join(" ");
      const ids = idx.get(phrase)?.filter((id) => !onlyIds || normalize(id) === phrase);
      if (!ids?.length) continue;
      for (const id of [...ids].sort(cmp)) if (!seen.includes(id)) seen.push(id);
      break;
    }
  }
  return seen;
}

/** HTTP paths (`/checkout`, `POST /payments`, URLs) and files (`a/b/c.ts`), in order of appearance. */
function traceCandidates(prompt: string): string[] {
  const out: string[] = [];
  const re =
    /(?:\b(GET|POST|PUT|PATCH|DELETE)\s+)?(https?:\/\/[^\s`'"()<>]+|(?<![\w.\-/])\/[A-Za-z0-9_\-{}:./]+|[A-Za-z0-9_.-]+(?::[A-Za-z0-9_.-]+)?\/[A-Za-z0-9_./-]*\.[A-Za-z0-9]{1,6})/g;
  for (const m of prompt.matchAll(re)) {
    const value = m[2]!.replace(/[.,;:)]+$/, "");
    if (value === "/" || value.length < 2) continue;
    const c = m[1] ? `${m[1]} ${value}` : value;
    if (!out.includes(c)) out.push(c);
  }
  return out;
}

/**
 * Pieces whose name covers more than half of what was asked, weighing by rarity: a long message that happens to share a
 * common word with the code proposes nothing.
 */
function candidates(ctx: Context, prompt: string) {
  const strong = searchWords(ctx, prompt).hits.filter((h) => h.named > 0.5);
  const list = strong.slice(0, MAX_CANDIDATES).map((h) => (h.node ? { id: h.node.id, name: h.node.name, words: h.words } : { ...symbolAt(ctx, h.symbol!.name, h.symbol!.key), words: h.words }));
  return { total: strong.length, list };
}

export function contextForPrompt(ctx: Context, p: PromptContextParams): PromptContext {
  // What is injected in each user message (the hook) does have a budget: it is not a query, it always goes.
  const budget = p.budget_tokens ?? BUDGET_PROMPT;
  const repo = p.repoDir ? repoByDirectory(ctx, p.repoDir) : null;

  const pending: Array<{ title: string; run: (b: number) => unknown }> = [];
  // The hook goes in every message: the first mentioned paths and nodes are traced, and what is left out is stated.
  const withoutTrace: string[] = [];
  for (const c of traceCandidates(p.prompt)) {
    if (pending.length >= MAX_TRACES) {
      withoutTrace.push(c);
      continue;
    }
    try {
      trace(ctx, { from: c, budget_tokens: null });
    } catch (e) {
      if (e instanceof QueryError) continue;
      throw e;
    }
    pending.push({ title: `trace ${c}`, run: (b) => trace(ctx, { from: c, budget_tokens: b }) });
  }
  const mentioned = mentionedNodes(ctx, p.prompt, !repo);
  withoutTrace.push(...mentioned.slice(MAX_NODES));
  for (const id of mentioned.slice(0, MAX_NODES)) {
    pending.push({
      title: `walk_graph ${id}`,
      run: (b) => walkGraph(ctx, { node: id, direction: "both", budget_tokens: b }),
    });
  }

  // Only inside a known repo: outside it, a word in common is not enough (see `mentionedNodes`).
  if (repo && pending.length === 0) {
    const c = candidates(ctx, p.prompt);
    if (c.total)
      pending.push({
        title: `possible matches by words, not confirmed (${c.total} in total; find_node lists them)`,
        run: (b) => {
          const list = [...c.list];
          while (list.length > 1 && tokens(list) > b) list.pop();
          return list;
        },
      });
  }

  if (!repo && pending.length === 0) return { repo: null, sections: [], omitted: 0, text: "" };

  const header = [
    "<flowbrain-context>",
    "Knowledge graph of the system (deterministic, with evidence). MCP tools: find_node, walk_graph, contract_of, trace, walk, screen, who_calls, impact, feature.",
  ];
  if (repo) header.push(`Current repo: ${repo.id} — ${repo.name}${repo.summary ? `: ${repo.summary}` : ""}`);
  const closing = "</flowbrain-context>";

  const lines = [...header];
  const sections: Section[] = [];
  let omitted = 0;
  for (const s of pending) {
    const used = tokens(lines.join("\n") + "\n" + closing) + Math.ceil((`## ${s.title}\n`.length + 1) / 4) + 1;
    const available = budget - used;
    if (available < MIN_SECTION) {
      omitted++;
      continue;
    }
    const result = s.run(available);
    sections.push({ title: s.title, result: result });
    lines.push(`## ${s.title}`, stringifyCompact(result));
  }
  if (omitted > 0) lines.push(`(${omitted} sections omitted due to budget)`);
  if (withoutTrace.length) lines.push(`(${withoutTrace.length} more mentioned not traced here: ${withoutTrace.join(", ")}; query them with the MCP tools)`);
  const changed = changedSinceIndex(sections, ctx.code ? changedRepos(ctx.code) : [])?.files ?? [];
  if (changed.length) lines.push(`(changed after they were indexed, read them instead: ${changed.slice(0, MAX_NODES).map((f) => f.file).join(", ")}${changed.length > MAX_NODES ? ` and ${changed.length - MAX_NODES} more` : ""})`);
  lines.push(closing);
  return { repo: repo?.id ?? null, sections: sections, omitted: omitted, text: lines.join("\n") + "\n" };
}
