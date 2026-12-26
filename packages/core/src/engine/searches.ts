import { createHash } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { appendFile, mkdir, readFile, rm } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { cmp } from "../canonical.js";
import { isWithin, type GraphNode } from "../schema.js";
import { configHome } from "../platform.js";
import { maskSecrets } from "../secrets.js";
import { resolveEndpoints, resolveSymbol } from "./code.js";
import type { Context } from "./context.js";
import { findNode, normalize } from "./tools.js";
import { queryWords } from "./words.js";

/**
 * Searches that found nothing (dec. 397). Off unless a person turns it on: the file is the switch, there is none while it is
 * off. It lives in that person's configuration folder, never in the repo, and nothing sends it anywhere. If the agent opens a
 * piece right after an empty search, what it searched is probably another name for that piece: a person decides whether it
 * becomes an alias of its page.
 */
export interface SearchEntry {
  at: string;
  text: string;
  /** What was opened after it: the reference as the agent wrote it, and the brain that answered. */
  piece?: string;
  brain?: string;
  dismissed?: true;
}

export function searchesFile(root: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const base = configHome(env);
  if (!base) return null;
  let real = resolve(root);
  try {
    real = realpathSync(real);
  } catch {
    // It does not exist: its path as it was given.
  }
  const name = basename(real) === ".flowbrain" ? basename(dirname(real)) : basename(real);
  return join(base, "flowbrain", "searches", `${name.replace(/[^\w.-]+/g, "_")}-${createHash("sha1").update(real).digest("hex").substring(0, 8)}.jsonl`);
}

/** Turns the log on (an empty file) or off, which deletes what it had. Says whether it was on. */
export async function switchSearches(file: string, on: boolean): Promise<boolean> {
  const was = existsSync(file);
  if (on && !was) {
    await mkdir(dirname(file), { recursive: true });
    await appendFile(file, "", { mode: 0o600 });
  } else if (!on) await rm(file, { force: true });
  return was;
}

const append = (file: string, e: Omit<SearchEntry, "at">) => appendFile(file, `${JSON.stringify({ at: new Date().toISOString(), ...e, text: maskSecrets(e.text) })}\n`);

/** `null` if it is off. A line half written by a process that died is skipped. */
export async function readSearches(file: string | null): Promise<SearchEntry[] | null> {
  if (!file || !existsSync(file)) return null;
  return (await readFile(file, "utf8")).split("\n").flatMap((l) => {
    try {
      const e = JSON.parse(l) as SearchEntry;
      return typeof e?.text === "string" ? [e] : [];
    } catch {
      return [];
    }
  });
}

export const dismissSearch = (file: string, text: string) => append(file, { text, dismissed: true });

/** How long after an empty search opening a piece still says something about it. */
const FOLLOWS_MS = 10 * 60_000;

/** What a session searched without finding, until it opens a piece. It never makes a query fail. */
export class SearchLog {
  private waiting: Array<{ text: string; at: number }> = [];
  constructor(private readonly file: string | null, private readonly now: () => number = Date.now) {}

  private async write(entries: Array<Omit<SearchEntry, "at">>): Promise<void> {
    for (const e of entries) await append(this.file!, e).catch(() => undefined);
  }
  private get on(): boolean {
    return this.file !== null && existsSync(this.file);
  }
  async empty(text: string): Promise<void> {
    if (!this.on) return;
    this.waiting.push({ text, at: this.now() });
    await this.write([{ text }]);
  }
  async opened(piece: string, brain?: string): Promise<void> {
    if (!this.waiting.length) return;
    const near = this.waiting.filter((x) => this.now() - x.at <= FOLLOWS_MS);
    this.waiting = [];
    if (this.on) await this.write(near.map(({ text }) => ({ text, piece, ...(brain ? { brain } : {}) })));
  }
}

export interface EmptySearch {
  text: string;
  times: number;
  /** The piece with a page it probably names, and how many times it was opened afterwards. */
  proposal?: { brain: string | null; id: string; name: string; page: string; alias: string; times: number; opened: string[] };
  /** Why nothing is proposed. */
  why?: string;
}

/** The node with a page behind what was opened: itself or, for code, the only feature it belongs to. */
function pageOf(ctx: Context, ref: string): (GraphNode & { page: string }) | null {
  const written = (n: GraphNode | undefined): n is GraphNode & { page: string } => !!n?.page && /\.md$/.test(n.page);
  const q = normalize(ref);
  const named = ctx.graph.nodes.filter((n) => written(n) && [n.id, n.name, ...n.aliases].some((k) => normalize(k) === q));
  if (named.length) return named.length === 1 ? (named[0] as GraphNode & { page: string }) : null;
  const ix = ctx.code;
  if (!ix) return null;
  const files = new Set([
    ...resolveEndpoints(ctx, ref).flatMap((id) => ix.walker.handler(id)?.file ?? []),
    ...resolveSymbol(ix, ref).map((k) => k.slice(0, k.lastIndexOf("#"))),
    ...ctx.graph.nodes.filter((n) => n.type === "screen" && (n.id === ref || normalize(n.name) === q)).flatMap((n) => (typeof n.attributes["file"] === "string" ? [n.attributes["file"]] : [])),
  ]);
  const owners = [...ix.cards.values()].filter((f) => [...files].some((file) => f.code.some((c) => isWithin(file, c))));
  const n = owners.length === 1 ? ctx.node.get(owners[0]!.id) : undefined;
  return written(n) ? n : null;
}

/** A name has a few words; a question is not a name. What only asks goes off its ends: `qué es una seña` → `seña`. */
const ALIAS_WORDS = 3;
export function aliasFor(text: string): string | null {
  const words = queryWords(text);
  if (!words.length || words.length > ALIAS_WORDS) return null;
  const all = text.replace(/[¿?¡!"«»]/g, " ").trim().split(/\s+/), says = (w: string) => queryWords(w).length > 0;
  const end = [...all].reverse().findIndex(says);
  return all.slice(all.findIndex(says), all.length - end).join(" ");
}

/** The searches that still find nothing in any brain, the most repeated first, each with the alias it suggests. */
export function emptySearches(entries: SearchEntry[], brains: Array<{ name: string | null; ctx: Context }>): EmptySearch[] {
  const groups = new Map<string, SearchEntry[]>();
  for (const e of entries) {
    const k = normalize(e.text).replace(/\s+/g, " ");
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(e);
  }
  const out: EmptySearch[] = [];
  for (const [k, group] of groups) {
    if (!k || group.some((e) => e.dismissed)) continue;
    // It was indexed, renamed or given an alias since then.
    const found = brains.some(({ ctx }) => ((r) => r.total > 0 || ("totalSymbols" in r && r.totalSymbols > 0))(findNode(ctx, { text: group[0]!.text, budget_tokens: null })));
    if (found) continue;
    const text = group[0]!.text, times = group.filter((e) => e.piece === undefined).length;
    const targets = new Map<string, NonNullable<EmptySearch["proposal"]>>();
    let withoutPage: string | null = null;
    const alias = aliasFor(text);
    for (const e of group) {
      if (e.piece === undefined) continue;
      const b = brains.find((x) => x.name === (e.brain ?? null)) ?? (brains.length === 1 ? brains[0] : undefined);
      const n = b && pageOf(b.ctx, e.piece);
      if (!n) {
        withoutPage = e.piece;
        continue;
      }
      const at = `${b.name ?? ""}/${n.id}`;
      const t = targets.get(at) ?? targets.set(at, { brain: b.name, id: n.id, name: n.name, page: n.page, alias: alias ?? "", times: 0, opened: [] }).get(at)!;
      t.times++;
      if (!t.opened.includes(e.piece)) t.opened.push(e.piece);
    }
    const best = [...targets.values()].sort((a, b) => b.times - a.times || cmp(a.id, b.id));
    const tie = best.length > 1 && best[0]!.times === best[1]!.times;
    out.push({
      text,
      times,
      ...(best.length && alias && !tie
        ? { proposal: best[0]! }
        : { why: !alias ? "question" : tie ? `tie:${best.map((x) => x.id).join(", ")}` : withoutPage ? `no_page:${withoutPage}` : "nothing_opened" }),
    });
  }
  return out.sort((a, b) => b.times - a.times || cmp(a.text, b.text));
}
