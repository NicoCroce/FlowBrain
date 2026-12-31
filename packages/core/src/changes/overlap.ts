import { cmp } from "../canonical.js";
import { ascendFrom, parts, touchedSymbols, type CodeIndex } from "../engine/code.js";
import { IS_TEST } from "../features.js";

/**
 * What two open changes share. Both are read in the lines of one index, the one of the code of the first change: the other
 * one is not indexed again. Its diff speaks of the lines of the commit it left from, and what happened between that commit
 * and the indexed code (`lineMover`) says where each of those lines is now.
 */

interface Hunk { o: number; on: number; n: number; nn: number }
interface FileHunks { old: string | null; now: string | null; hunks: Hunk[] }

/** Files and hunks of a unified diff with no context (`-U0`), renames with no change of text included. */
function hunksOf(raw: string): FileHunks[] {
  const out: FileHunks[] = [];
  let f: FileHunks | null = null, oldLeft = 0, newLeft = 0;
  for (const l of raw.split("\n")) {
    // Counts say where a hunk ends: a deleted line that starts with "-- " looks like a header.
    if (oldLeft > 0 || newLeft > 0) {
      if (l[0] === "+") newLeft--;
      else if (l[0] === "-") oldLeft--;
      else if (l[0] !== "\\") oldLeft--, newLeft--;
      continue;
    }
    if (l.startsWith("diff --git ")) { out.push((f = { old: null, now: null, hunks: [] })); continue; }
    if (!f) continue;
    const h = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(l);
    if (h) {
      const x = { o: Number(h[1]), on: h[2] === undefined ? 1 : Number(h[2]), n: Number(h[3]), nn: h[4] === undefined ? 1 : Number(h[4]) };
      f.hunks.push(x);
      oldLeft = x.on;
      newLeft = x.nn;
      continue;
    }
    const name = /^(?:(---|\+\+\+) (?:[ab]\/)?|rename (from|to) )(.+?)\t?$/.exec(l);
    if (!name || name[3] === "/dev/null") continue;
    if (name[1] === "---" || name[2] === "from") f.old = name[3]!;
    else f.now = name[3]!;
  }
  // A binary file or a change of mode has no names here: whoever calls lists the files with git.
  return out.filter((x) => x.old !== null || x.now !== null);
}

/**
 * Where a change falls in a file. `ranges`: lines it rewrites. `added`: lines that were not there. `gaps`: between a line
 * and the next one, where it only deletes (or where another change adds: its lines are not in the indexed code).
 */
export interface Places { ranges: Array<[number, number]>; added: Array<[number, number]>; gaps: number[] }
const placesIn = (m: Map<string, Places>, path: string) => m.get(path) ?? m.set(path, { ranges: [], added: [], gaps: [] }).get(path)!;

/** The places of a change in the code it leaves, by path. */
export function placesAfter(raw: string): Map<string, Places> {
  const out = new Map<string, Places>();
  for (const f of hunksOf(raw)) {
    if (f.now === null) continue;
    const p = placesIn(out, f.now);
    for (const h of f.hunks) {
      if (!h.nn) p.gaps.push(h.n);
      else (h.on ? p.ranges : p.added).push([h.n, h.n + h.nn - 1]);
    }
  }
  return out;
}

type Mover = (path: string, line: number) => { path: string; at: [number, number] | null };

/** Where a line of the old side of a diff is on its new side. `at: null`: it was deleted. */
function lineMover(raw: string): Mover {
  const files = new Map(hunksOf(raw).flatMap((f) => (f.old === null ? [] : [[f.old, f] as const])));
  return (path, line) => {
    const f = files.get(path);
    if (!f) return { path, at: [line, line] };
    if (f.now === null) return { path, at: null };
    let shift = 0;
    for (const h of f.hunks) {
      // With nothing on the old side, the hunk goes after line `o`.
      if (h.on === 0 ? line <= h.o : line < h.o) break;
      if (h.on > 0 && line < h.o + h.on) {
        if (!h.nn) return { path: f.now, at: null };
        return { path: f.now, at: h.on === h.nn ? [h.n + line - h.o, h.n + line - h.o] : [h.n, h.n + h.nn - 1] };
      }
      shift += h.nn - h.on;
    }
    return { path: f.now, at: [line + shift, line + shift] };
  };
}

/**
 * The places of another change, in the lines of the indexed code. `raw`: that change, from the commit it left from.
 * `since`: from that same commit to the indexed code.
 */
export function placesOfOther(raw: string, since: string): Map<string, Places> {
  const move = lineMover(since), out = new Map<string, Places>();
  for (const f of hunksOf(raw)) {
    if (f.old === null) { placesIn(out, f.now!); continue; }
    const p = placesIn(out, move(f.old, 1).path);
    for (const h of f.hunks) {
      if (h.on === 0) {
        const a = move(f.old, h.o).at;
        if (a) p.gaps.push(a[1]);
        continue;
      }
      for (let l = h.o; l < h.o + h.on; l++) {
        const a = move(f.old, l).at, last = p.ranges.at(-1);
        if (!a) continue;
        if (last && a[0] <= last[1] + 1 && a[0] >= last[0]) last[1] = Math.max(last[1], a[1]);
        else p.ranges.push([...a]);
      }
    }
  }
  return out;
}

const CONTAINERS = new Set(["class", "object"]);

/** The functions, types and constants of `repo` that fall in those places, as `repo:path#Symbol`; the ones of tests are not looked at. */
export function symbolsIn(ix: CodeIndex, repo: string, places: Map<string, Places>): Set<string> {
  const out = new Set<string>();
  for (const [path, p] of places) {
    const file = ix.structure.get(`${repo}:${path}`);
    if (!file || IS_TEST.test(path)) continue;
    const at = (a: number, b = a) => new Set(touchedSymbols(file.symbols, [[a, b]]));
    // What holds both sides of the gap: a method added between two others touches neither, nor their class.
    const around = (before: number, after: number) => { const x = at(after); return [...at(before)].filter((s) => x.has(s)); };
    const found = [
      ...p.ranges.flatMap(([a, b]) => [...at(a, b)]),
      ...p.gaps.flatMap((g) => around(g, g + 1)),
      ...p.added.flatMap(([a, b]) => {
        const holds = new Set(around(a - 1, b + 1));
        return [...at(a, b)].filter((s) => !CONTAINERS.has(s.type) || holds.has(s) || s.line >= a);
      }),
    ];
    for (const s of found) out.add(`${repo}:${path}#${s.name}`);
  }
  return out;
}

export interface Shared {
  /** Both change these functions, types or constants. */
  same: string[];
  /** One changes what the other's changed code calls or names: `by` is that code. `changes`: which of the two changes `what`. */
  uses: Array<{ changes: "this" | "other"; what: string; by: string }>;
  /**
   * Which of the ones above, in `same` or as `what`, are not functions: constants, objects, types, classes. Two entries added to one configuration object, or a field added to a type others name,
   * do not affect each other: every pull request edits those, and warning each time would teach people to skip the warning.
   */
  data: string[];
  /** Endpoints both get to, by any number of calls. */
  endpoints: string[];
  /** Tables the changed code of both touches, if one of them writes. */
  tables: string[];
}

/** What the changed symbols of two changes share in the graph. */
export function sharedOf(ix: CodeIndex, mine: Set<string>, theirs: Set<string>): Shared {
  const same = [...mine].filter((k) => theirs.has(k)).sort(cmp);
  // What both change is already in `same`: neither who uses it nor what it uses says anything more.
  const both = new Set(same);
  const uses = (changes: "this" | "other", changed: Set<string>, users: Set<string>) =>
    [...changed].filter((what) => !users.has(what)).flatMap((what) => [...new Set([...(ix.callers.get(what) ?? []), ...(ix.use.get(what) ?? [])].map((x) => x.key))].filter((by) => users.has(by) && !both.has(by)).map((by) => ({ changes, what, by })));
  const endpointsOf = (s: Set<string>) => new Set([...ascendFrom(ix, s).seen].flatMap((k) => ix.handler.get(k) ?? []));
  const other = endpointsOf(theirs);
  const tables: string[] = [];
  for (const [table, who] of ix.touchTable) {
    const a = who.filter((x) => mine.has(x.key)), b = who.filter((x) => theirs.has(x.key));
    if (a.length && b.length && [...a, ...b].some((x) => x.verb === "writes_to")) tables.push(table);
  }
  const used = [...uses("this", mine, theirs), ...uses("other", theirs, mine)].sort((a, b) => cmp(a.changes, b.changes) || cmp(a.what, b.what) || cmp(a.by, b.by));
  const runs = (k: string) => { const { file, symbol } = parts(k), s = ix.structure.get(file)?.symbols.find((x) => x.name === symbol); return s?.type === "function" || s?.type === "method"; };
  return {
    same,
    uses: used,
    data: [...new Set([...same, ...used.map((x) => x.what)])].filter((k) => !runs(k)).sort(cmp),
    endpoints: [...endpointsOf(mine)].filter((e) => other.has(e)).sort(cmp),
    tables: tables.sort(cmp),
  };
}
