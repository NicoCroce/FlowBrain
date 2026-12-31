/**
 * How the items of a request are split so that several agents can work at the same time without stepping on each other
 * (dec. 439): each item says what it touches (files, the page of a feature); those that touch the same go in the same batch as
 * far as they fit, and two batches that still share something never run together (`share`).
 */
export interface CitedRule { brain: string; feature: string; repo: string | null; line: string }

/** The files a rule cites (`repo-x:path`, without line or test name). Without any, its feature: what it touches is not known. */
export function citedFiles(r: CitedRule): string[] {
  const files = [...r.line.matchAll(/(?<![\w-])repo-[\w.-]+:[^\s#,;:]+/g)].map((m) => m[0].replace(/\.+$/, ""));
  return files.length ? [...new Set(files)] : [`tests of ${r.brain} ${r.feature} in ${r.repo ?? "its repo"}`];
}

export const share = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => [...a].some((x) => b.has(x));

export interface Batch<T> { items: T[]; touches: Set<string> }

/** Never more than `max` in each one, and no more batches than needed if it can be. Those that share the most files go first. */
export function splitBatches<T>(items: readonly T[], max: number, touches: (x: T) => string[]): Array<Batch<T>> {
  const least = Math.ceil(items.length / max), even = Math.ceil(items.length / Math.max(1, least));
  const cites = new Map(items.map((x) => [x, touches(x)] as const));
  const together = linked(items, cites);
  const first = split(together, cites, even), sizes = first.length > least && even < max ? split(together, cites, max) : first;
  const batches = (sizes.length < first.length ? sizes : first).map((xs) => ({ items: xs, touches: new Set(xs.flatMap((r) => cites.get(r)!)) }));
  const ties = new Map(batches.map((b) => [b, batches.filter((x) => x !== b && share(x.touches, b.touches)).length] as const));
  return batches.sort((a, b) => ties.get(b)! - ties.get(a)!);
}

/** Groups of items with nothing in common between one group and another, the largest first. */
function linked<T>(rules: readonly T[], cites: ReadonlyMap<T, string[]>): T[][] {
  const citing = new Map<string, T[]>(), seen = new Set<T>(), out: T[][] = [];
  for (const r of rules) for (const f of cites.get(r)!) citing.set(f, [...(citing.get(f) ?? []), r]);
  for (const r of rules) {
    if (seen.has(r)) continue;
    seen.add(r);
    const group = [r];
    for (const x of group) for (const f of cites.get(x)!) for (const y of citing.get(f)!) if (!seen.has(y)) { seen.add(y); group.push(y); }
    out.push(group);
  }
  return out.sort((a, b) => b.length - a.length);
}

function split<T>(groups: readonly T[][], cites: ReadonlyMap<T, string[]>, size: number): T[][] {
  const out: T[][] = [], loose: T[][] = [];
  for (const g of groups) {
    const left = [...g];
    // One that does not fit is cut where it has the least in common: each batch takes what adds the fewest new ones.
    while (left.length > size) {
      const batch = [left.shift()!], files = new Set(cites.get(batch[0]!)!);
      while (batch.length < size) {
        let best = 0, most = -Infinity;
        left.forEach((r, i) => {
          const known = cites.get(r)!.filter((f) => files.has(f)).length, points = known - (cites.get(r)!.length - known) / 2;
          if (points > most) { most = points; best = i; }
        });
        const r = left.splice(best, 1)[0]!;
        batch.push(r);
        for (const f of cites.get(r)!) files.add(f);
      }
      out.push(batch);
    }
    loose.push(left);
  }
  const bins: T[][] = [];
  for (const g of loose.sort((a, b) => b.length - a.length)) {
    const bin = bins.find((b) => b.length + g.length <= size);
    if (bin) bin.push(...g);
    else bins.push([...g]);
  }
  return [...out, ...bins];
}
