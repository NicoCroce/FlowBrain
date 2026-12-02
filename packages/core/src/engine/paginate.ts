import { stringifyCompact } from "../canonical.js";
import { QueryError } from "./tools.js";

/**
 * Default budget of an MCP response, in tokens (≈ 4 characters per token). Without it, a traceability
 * of a central table or a service went past 500,000 tokens: more than a client accepts (Claude Code cuts
 * around 25,000) and more than an agent can read. Nothing is hidden: what does not fit goes in the following pages,
 * and the first one says how many there are and how to ask for them (dec. 262).
 */
export const BUDGET_MCP = 20_000;

/** How much each list has and which part goes in this page. */
export interface PaginatedList {
  total: number;
  /** `from-to` (1 = the first) of this page; `null` if no item is left in this page. */
  onThisPage: string | null;
}

export interface Pagination {
  page: number;
  pages: number;
  /** How many items of each list go per page (the same number for all). */
  byPage: number;
  budget_tokens: number;
  /** Path of each list that is split (`chain`, and the like) and how much it has. */
  lists: Record<string, PaginatedList>;
  /** How to ask for the next one, if any is left. */
  next: string | null;
  /** Present if a single item does not fit in the budget: the page brings it anyway, whole. */
  exceeds?: string;
  note: string;
}

type List = { path: string[]; items: unknown[]; sizes: number[] };

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/** The lists that can be split: those with more than one item that are not inside another list. */
function listsOf(v: unknown, path: string[] = [], out: List[] = []): List[] {
  if (Array.isArray(v)) {
    if (v.length > 1) out.push({ path: path, items: v, sizes: v.map((x) => stringifyCompact(x).length) });
  } else if (isObject(v)) {
    for (const k of Object.keys(v)) listsOf(v[k], [...path, k], out);
  }
  return out;
}

/** Copy of `v` with each splittable list replaced by what `part` returns. */
function withLists(v: unknown, lists: Map<string, List>, part: (l: List) => unknown[], path: string[] = []): unknown {
  const key = path.join("\u0000");
  const l = lists.get(key);
  if (l && Array.isArray(v)) return part(l);
  if (isObject(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, withLists(x, lists, part, [...path, k])]));
  return v;
}

const characters = (tokens: number) => tokens * 4;

/**
 * Splits a response into pages that fit in `budget` tokens. If the whole response fits, it goes as is. If not,
 * each list (those with more than one item, outside other lists) is cut into segments of `perPage` items, the same
 * number for all, and page `page` brings segment `page` of each; the rest (the loose fields) goes in
 * all of them. `_pagination` (at the front: keys are sorted and `_` comes before letters) says how many pages there are,
 * how much each list has and how to ask for the next one. The lists already come sorted by importance (the closest
 * to the origin first), so the first page is the main path. `budget` null: everything together, not split.
 */
export function paginate(value: unknown, budget: number | null | undefined, page = 1): unknown {
  if (!Number.isInteger(page) || page < 1) throw new QueryError("invalid_parameter", "page must be a positive integer");
  const b = budget === undefined ? BUDGET_MCP : budget;
  if (b !== null && (!Number.isInteger(b) || b < 1)) throw new QueryError("invalid_parameter", "budget_tokens must be a positive integer or null");
  const whole = stringifyCompact(value).length;
  if (b === null || whole <= characters(b)) {
    if (page > 1) throw new QueryError("invalid_parameter", `page ${page} does not exist: the whole response fits in one page`);
    return value;
  }
  const root = isObject(value) ? value : { result: value };
  const lists = listsOf(root);
  if (!lists.length) {
    if (page > 1) throw new QueryError("invalid_parameter", `page ${page} does not exist: the response has no list to split`);
    return { ...root, _pagination: { page: 1, pages: 1, byPage: 0, budget_tokens: b, lists: {}, next: null, exceeds: `the response has ${Math.ceil(whole / 4)} tokens and nothing to split: it comes whole`, note: "budget_tokens sets the page size" } satisfies Pagination };
  }
  const byKey = new Map(lists.map((l) => [l.path.join("\u0000"), l]));
  // The size without the lists (what goes in every page) plus that of each segment: measured once per item.
  // The header with the worst case of numbers (measured the same way as the real one).
  const header = 600 + lists.reduce((n, l) => n + l.path.join(".").length + 3 * String(l.items.length).length + 40, 0);
  const base = stringifyCompact(withLists(root, byKey, () => [])).length + header;
  const prefixes = lists.map((l) => {
    const p = [0];
    for (const t of l.sizes) p.push(p[p.length - 1]! + t + 1);
    return p;
  });
  const max = Math.max(...lists.map((l) => l.items.length));
  // The largest page with segments of k items (the items further on may be longer).
  const largestPage = (k: number) => {
    let greater = 0;
    for (let d = 0; d < max; d += k) {
      const t = base + prefixes.reduce((s, p) => s + p[Math.min(d + k, p.length - 1)]! - p[Math.min(d, p.length - 1)]!, 0);
      if (t > greater) greater = t;
    }
    return greater;
  };
  // The largest segment with which all the pages fit (grows with k): binary search.
  let lo = 1, hi = max;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (largestPage(mid) <= characters(b)) lo = mid;
    else hi = mid - 1;
  }
  const k = lo;
  const pages = Math.ceil(max / k);
  if (page > pages) throw new QueryError("invalid_parameter", `page ${page} does not exist: there are ${pages} with budget_tokens ${b}`);
  const from = (page - 1) * k;
  const body = withLists(root, byKey, (l) => l.items.slice(from, from + k)) as Record<string, unknown>;
  const info: Pagination = {
    page: page,
    pages: pages,
    byPage: k,
    budget_tokens: b,
    lists: Object.fromEntries(
      lists.map((l) => {
        const until = Math.min(l.items.length, from + k);
        return [l.path.join(".") || "result", { total: l.items.length, onThisPage: from < l.items.length ? `${from + 1}-${until}` : null }];
      }),
    ),
    next: page < pages ? `call again with the same arguments and page: ${page + 1}` : null,
    ...(largestPage(1) > characters(b) ? { exceeds: "one element per list does not fit in budget_tokens: each page brings them whole; raise budget_tokens for fewer pages" } : {}),
    note: `the response is complete across ${pages} pages; nothing was dropped. Every list is ordered with the most relevant first (closest to the origin). budget_tokens sets the page size; budget_tokens: null returns everything at once (it can be very large)`,
  };
  return { ...body, _pagination: info };
}
