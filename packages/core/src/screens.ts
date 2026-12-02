import { cmp } from "./canonical.js";
import type { FileStructure } from "./features.js";

/**
 * Front-end screens and navigation between them, from what the parser extracts (`_build/files/<repo>.json`). A screen
 * navigates to another if its component, or something the component calls or renders, navigates to that route.
 */

export interface SymbolRef {
  file: string;
  symbol: string;
}
export interface RawScreen {
  package: string;
  path: string;
  file: string;
  line: number;
  component: SymbolRef | null;
  wrappedIn: SymbolRef[];
  pending?: string | undefined;
}
export interface RawNavigation {
  package: string;
  file: string;
  line: number;
  from: string | null;
  path: string;
  type: "navigate" | "link" | "redirect";
}

export interface Output {
  /** Target screen (id) or `null` if the route matches no known screen. */
  to: string | null;
  path: string;
  type: RawNavigation["type"];
  evidence: string;
}
export interface ScreenAttributes {
  path: string;
  /** Components that render it (`repo:file#Symbol`); more than one if the same route is declared several times. */
  components: string[];
  /** Where the route is declared. */
  evidence: string;
  /** Layouts and guards that wrap it, from the outside in, with where they lead (menus, redirects). */
  wrappedIn: Array<{ component: string; leaves: Output[] }>;
  /** Where the screen itself leads. */
  leaves: Output[];
  /** Layouts or guards (of any screen) that lead to this one: global menus, redirects. */
  fromWrappers: Array<{ component: string; type: Output["type"]; evidence: string }>;
  /** What the parser could not resolve of the route, with the reason. */
  pending?: string;
}

/**
 * From where what a screen does is walked: its components and what wraps it (layouts and guards). A layout that asks for
 * the session asks for it every time a screen inside it opens: its calls are the screen's. Navigation is not: a layout's
 * menu is not an exit of every screen (it goes in `wrappedIn[].leaves`).
 */
export function screenRoots(a: { components?: string[]; wrappedIn?: Array<{ component: string }> }): string[] {
  return [...new Set([...(a.components ?? []), ...(a.wrappedIn ?? []).map((e) => e.component)])];
}
export interface ScreenNode {
  id: string;
  name: string;
  aliases: string[];
  attributes: ScreenAttributes;
}

const isParam = (s: string) => s.startsWith("{") && s.endsWith("}");
const key = (repo: string, r: SymbolRef) => `${repo}:${r.file}#${r.symbol}`;

/** Screen a route leads to: equal, or with `{param}` somewhere; the one with the most equal literal segments wins. */
export function screenForPath<P extends { path: string }>(path: string, screens: P[]): P | null {
  const exact = screens.find((p) => p.path === path);
  if (exact) return exact;
  const a = path.split("/");
  let best: P | null = null;
  let points = 0;
  for (const p of screens) {
    const b = p.path.split("/");
    if (a.length !== b.length || !a.every((s, i) => s === b[i] || isParam(s) || isParam(b[i]!))) continue;
    const n = a.filter((s, i) => s !== "" && !isParam(s) && s === b[i]).length;
    if (n > points) [best, points] = [p, n];
  }
  return best;
}

/** Symbols (`repo:file#Symbol`) and files a symbol reaches by following its calls inside the repo. */
function scope(repo: string, start: SymbolRef, structure: Map<string, FileStructure>) {
  const symbols = new Set<string>([key(repo, start)]);
  const files = new Set<string>([start.file]);
  let front: SymbolRef[] = [start];
  // No depth limit (dec. 264): it ends because it does not repeat symbols. With 8 levels, a navigation made by a deeper
  // helper was not attributed to the screen.
  while (front.length) {
    const next: SymbolRef[] = [];
    for (const r of front) {
      for (const i of structure.get(`${repo}:${r.file}`)?.invokes ?? []) {
        if (i.from !== r.symbol || i.via) continue;
        const k = key(repo, i);
        if (symbols.has(k)) continue;
        symbols.add(k);
        files.add(i.file);
        next.push({ file: i.file, symbol: i.symbol });
      }
    }
    front = next;
  }
  // Data that what was walked imports (`actionItems.ts` with `{ to: ROUTES.x }`): its loose navigations also count.
  const imported = new Set<string>();
  for (const a of files) for (const i of structure.get(`${repo}:${a}`)?.imports ?? []) imported.add(i);
  return { symbols: symbols, files: files, imported: imported };
}

/**
 * What each screen reaches from its components (`repo:file#Symbol`), following what they call and render: with this, it
 * is known which screens reach a line of the repo (a component imported from another package, for example).
 */
export function scopeByScreen(repo: string, screens: Array<{ id: string; attributes: { components: string[]; wrappedIn?: Array<{ component: string }> } }>, structure: Map<string, FileStructure>) {
  const out = new Map<string, { symbols: Set<string>; files: Set<string> }>();
  for (const p of screens) {
    const symbols = new Set<string>(), files = new Set<string>();
    for (const c of screenRoots(p.attributes)) {
      const i = c.lastIndexOf("#"), j = c.indexOf(":");
      if (i < 0 || j < 0 || c.slice(0, j) !== repo) continue;
      const x = scope(repo, { file: c.slice(j + 1, i), symbol: c.slice(i + 1) }, structure);
      x.symbols.forEach((s) => symbols.add(s));
      x.files.forEach((a) => files.add(a));
    }
    out.set(p.id, { symbols: symbols, files: files });
  }
  return out;
}

export function screensGraph(
  repo: string,
  screens: RawScreen[],
  navigations: RawNavigation[],
  structure: Map<string, FileStructure>,
  ownerOf: (file: string) => string,
): { nodes: ScreenNode[]; edges: Array<{ from: string; to: string; evidence: string }> } {
  // One screen per (owner, route): the same route declared twice (generated routes, variants) is a single one.
  const groups = new Map<string, RawScreen[]>();
  for (const p of [...screens].sort((a, b) => cmp(a.file, b.file) || a.line - b.line)) {
    const id = `${ownerOf(p.component?.file ?? p.file)}:screen:${p.path}`;
    groups.set(id, [...(groups.get(id) ?? []), p]);
  }
  const known = [...groups.entries()].map(([id, ps]) => ({ id, path: ps[0]!.path }));
  const ev = (file: string, line: number) => `${repo}:${file}#L${line}`;
  const outputsOf = (refs: SymbolRef[]): Output[] => {
    const symbols = new Set<string>();
    const files = new Set<string>();
    for (const r of refs) {
      const x = scope(repo, r, structure);
      x.symbols.forEach((s) => symbols.add(s));
      x.files.forEach((a) => files.add(a));
      x.imported.forEach((a) => files.add(a));
    }
    const out = new Map<string, Output>();
    for (const n of navigations) {
      const reached = n.from ? symbols.has(`${repo}:${n.file}#${n.from}`) : files.has(n.file);
      if (!reached) continue;
      const a = screenForPath(n.path, known)?.id ?? null;
      const k = `${a ?? n.path}\u0000${n.type}`;
      if (!out.has(k)) out.set(k, { to: a, path: n.path, type: n.type, evidence: ev(n.file, n.line) });
    }
    return [...out.values()].sort((x, y) => cmp(x.to ?? x.path, y.to ?? y.path) || cmp(x.type, y.type));
  };

  const nodes: ScreenNode[] = [];
  const edges: Array<{ from: string; to: string; evidence: string }> = [];
  const wrappers = new Map<string, Output[]>();
  for (const [id, ps] of groups) {
    const comps = ps.flatMap((p) => (p.component ? [p.component] : []));
    const components = [...new Set(comps.map((c) => key(repo, c)))];
    const wrapped: ScreenAttributes["wrappedIn"] = [];
    for (const e of ps[0]!.wrappedIn) {
      const k = key(repo, e);
      if (!wrappers.has(k)) wrappers.set(k, outputsOf([e]));
      wrapped.push({ component: k, leaves: wrappers.get(k)! });
    }
    const leaves = outputsOf(comps).filter((s) => s.to !== id);
    for (const s of leaves) if (s.to && !edges.some((x) => x.from === id && x.to === s.to)) edges.push({ from: id, to: s.to, evidence: s.evidence });
    nodes.push({
      id,
      name: ps[0]!.path,
      aliases: [...new Set(comps.map((c) => c.symbol))].sort(cmp),
      attributes: { path: ps[0]!.path, components: components, evidence: ev(ps[0]!.file, ps[0]!.line), wrappedIn: wrapped, leaves: leaves, fromWrappers: [], ...(ps.find((p) => p.pending) ? { pending: ps.find((p) => p.pending)!.pending! } : {}) },
    });
  }
  for (const [component, outputs] of [...wrappers.entries()].sort((a, b) => cmp(a[0], b[0]))) {
    for (const s of outputs) {
      const n = s.to ? nodes.find((x) => x.id === s.to) : undefined;
      if (n && !n.attributes.fromWrappers.some((d) => d.component === component)) n.attributes.fromWrappers.push({ component: component, type: s.type, evidence: s.evidence });
    }
  }
  return { nodes: nodes.sort((a, b) => cmp(a.id, b.id)), edges: edges };
}
