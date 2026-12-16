import { cmp, type ChangeMapCase, type ChangePath, type ChangeStep, type FlowNetwork, type TraceWalk } from "@flowbrain/core";

/**
 * The map of a change read by use case: the paths from the screen to the data, one per endpoint.
 *
 * They come from the walks (what each endpoint and each screen really runs, step by step) and not from the joined graph: in
 * the graph a generic executor everyone goes through (`execute(useCase)`) joins every caller with everything it runs, and
 * the use cases get mixed. In a walk each call goes to what was passed to it.
 */

export interface PathsInput {
  network: FlowNetwork;
  walks: TraceWalk[];
  /** Pieces that only pass the call on to what they are given: their caller is joined with what they run for it. */
  executors: Set<string>;
  /** Classes: `new Order()` is no step if its methods are. */
  classes: Set<string>;
  /** Pieces the walks leave out because they reach nothing (a component that only draws): who runs them → them. */
  aside: Map<string, string[]>;
  changed: Set<string>;
  /** The cases in order, each rule with the pieces that hold its code. */
  cases: Array<{ id: string; rules: Array<{ id: string; pieces: string[] }>; /** Its feature, without the brain (and those of the same case in other brains). */ features: Set<string> }>;
  /** Endpoint → its features, without the brain. */
  featuresOf: Map<string, Set<string>>;
}

/** What one owner (an endpoint, a screen) runs: the calls between its pieces and what each one touches. */
interface Own {
  kids: Map<string, string[]>;
  data: Map<string, Map<string, Set<string>>>;
  /** Piece → endpoints it calls. */
  calls: Map<string, string[]>;
  pieces: Set<string>;
}

const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => {
  const l = m.get(k);
  if (!l) m.set(k, [v]);
  else if (!l.includes(v)) l.push(v);
};

export function casePaths(input: PathsInput): { cases: ChangeMapCase[]; placed: Set<string> } {
  const { network, changed } = input;
  // One the change touches is a step to show.
  const executors = new Set([...input.executors].filter((x) => !changed.has(x)));
  const typeOf = (id: string) => network.type[id];

  // ------------------------------------------------------------------ what each owner runs
  const owners = new Map<string, Own>();
  const ownOf = (id: string): Own => {
    let o = owners.get(id);
    if (!o) owners.set(id, (o = { kids: new Map(), data: new Map(), calls: new Map(), pieces: new Set([id]) }));
    return o;
  };
  for (const w of input.walks) {
    const o = ownOf(w.owner);
    const stack: string[] = [], through = new Set<string>();
    // Steps below a call to another service belong to that endpoint, which has its own walk.
    let outside: number | null = null;
    w.steps.forEach((s, i) => {
      if (outside !== null && s.level > outside) return;
      outside = null;
      const id = w.mids[i]!;
      stack.length = s.level;
      let k = s.level - 1;
      while (k >= 0 && through.has(stack[k]!)) k--;
      const parent = k >= 0 ? stack[k]! : w.owner;
      stack[s.level] = id;
      if (s.via?.startsWith("HTTP ")) { outside = s.level; return; }
      const built = input.classes.has(id) && w.mids.some((m) => m.startsWith(`${id}.`));
      const passes = executors.has(id) || built;
      if (passes) through.add(id);
      else {
        if (parent !== id) push(o.kids, parent, id);
        o.pieces.add(id);
      }
      // A repeated step sums up what it and those below it touched the first time: it is already there, piece by piece.
      if (s.repeats || built) return;
      const at = passes ? parent : id;
      for (const t of s.touches ?? []) {
        const to = t.endpoint && typeOf(t.endpoint) ? t.endpoint : typeOf(t.to) ? t.to : `t:${w.owner.slice(0, w.owner.indexOf("/") + 1)}${t.to}`;
        if (!typeOf(to)) continue;
        if (typeOf(to) === "endpoint" && t.verb === "calls") push(o.calls, at, to);
        else {
          const d = o.data.get(at) ?? o.data.set(at, new Map()).get(at)!;
          (d.get(to) ?? d.set(to, new Set()).get(to)!).add(t.verb);
        }
      }
    });
  }
  for (const o of owners.values()) {
    const queue = [...o.pieces];
    for (let i = 0; i < queue.length; i++) for (const x of input.aside.get(queue[i]!) ?? []) {
      push(o.kids, queue[i]!, x);
      if (!o.pieces.has(x)) { o.pieces.add(x); queue.push(x); }
    }
  }
  const ownersOf = new Map<string, string[]>();
  const callersOf = new Map<string, Array<{ owner: string; at: string }>>();
  for (const id of [...owners.keys()].sort(cmp)) {
    for (const p of owners.get(id)!.pieces) push(ownersOf, p, id);
    for (const [at, eps] of owners.get(id)!.calls) for (const e of eps) (callersOf.get(e) ?? callersOf.set(e, []).get(e)!).push({ owner: id, at });
  }
  const NONE: Own = { kids: new Map(), data: new Map(), calls: new Map(), pieces: new Set() };
  const own = (id: string) => owners.get(id) ?? NONE;

  /** The shortest way inside an owner from `from` to each of its pieces: who leads to each one. */
  const ways = (o: Own, from: string): Map<string, string | null> => {
    const back = new Map<string, string | null>([[from, null]]);
    const queue = [from];
    for (let i = 0; i < queue.length; i++) for (const k of o.kids.get(queue[i]!) ?? []) if (!back.has(k)) { back.set(k, queue[i]!); queue.push(k); }
    return back;
  };
  const chain = (back: Map<string, string | null>, to: string): string[] => {
    const out: string[] = [];
    for (let x: string | null | undefined = to; x != null; x = back.get(x)) out.unshift(x);
    return out;
  };
  /** The endpoints a piece of an owner leads to, itself included. */
  const leadsTo = (o: Own, from: string): Set<string> => {
    const out = new Set<string>();
    for (const p of ways(o, from).keys()) for (const e of o.calls.get(p) ?? []) out.add(e);
    return out;
  };

  const placed = new Set<string>();

  /**
   * The paths of one case: one per endpoint, and one per piece of the front that calls none (`ends`), with every screen that
   * gets to it. `rulesOf` says which of its rules each piece holds.
   */
  const build = (endpoints: string[], ends: string[], rulesOf: Map<string, string[]>): ChangePath[] => {
    const marked = (id: string) => changed.has(id) || rulesOf.has(id);
    const step = (id: string, aside = false): ChangeStep => {
      placed.add(id);
      return { id, rules: rulesOf.get(id) ?? [], ...(aside ? { aside: true as const } : {}) };
    };
    const score = (xs: string[]) => [xs.filter((x) => rulesOf.has(x)).length, xs.filter((x) => changed.has(x)).length] as const;
    const better = (a: string[], b: string[]) => {
      const [ra, ca] = score(a), [rb, cb] = score(b);
      return rb - ra || cb - ca || a.length - b.length || cmp(a.join("\u0000"), b.join("\u0000"));
    };

    /** A chain with what hangs from it and matters: a piece that changes or holds a rule and leads nowhere else. */
    const withAsides = (o: Own, line: string[], spine: Set<string>): ChangeStep[] => {
      const after = new Map<string, string[]>();
      const seen = new Set(line);
      for (const root of line) {
        // From the deepest one up, each hangs from the closest piece of the line.
        const back = new Map<string, string | null>([[root, null]]);
        const queue = [root];
        for (let i = 0; i < queue.length; i++) for (const k of o.kids.get(queue[i]!) ?? []) if (!back.has(k) && !spine.has(k)) { back.set(k, queue[i]!); queue.push(k); }
        for (const x of queue.slice(1)) {
          // Nothing in between may lead elsewhere: what the menu draws is not part of the page that is beside it.
          const hanging = chain(back, x).slice(1);
          if (!marked(x) || hanging.some((y) => reachesData(o, y))) continue;
          for (const y of hanging) if (!seen.has(y)) { seen.add(y); push(after, root, y); }
        }
      }
      return line.flatMap((id) => [step(id), ...(after.get(id) ?? []).map((x) => step(x, true))]);
    };

    /** The ways to an endpoint, the best one from each start. `null` in a cycle between services. */
    const known = new Map<string, Map<string, Array<{ owner: string; ids: string[] }>> | null>();
    const waysTo = (ep: string): Map<string, Array<{ owner: string; ids: string[] }>> => {
      const done = known.get(ep);
      if (done !== undefined) return done ?? new Map();
      known.set(ep, null);
      const best = new Map<string, Array<{ owner: string; ids: string[] }>>();
      const flat = (w: Array<{ ids: string[] }>) => w.flatMap((x) => x.ids);
      for (const c of callersOf.get(ep) ?? []) {
        if (c.owner === ep) continue;
        const back = ways(own(c.owner), c.owner);
        if (!back.has(c.at)) continue;
        const last = { owner: c.owner, ids: chain(back, c.at) };
        const before = typeOf(c.owner) === "endpoint" ? waysTo(c.owner) : new Map<string, Array<{ owner: string; ids: string[] }>>();
        for (const [start, w] of before.size ? before : [[c.owner, []] as [string, Array<{ owner: string; ids: string[] }>]]) {
          const mine = [...w, last], old = best.get(start);
          if (!old || better(flat(mine), flat(old)) < 0) best.set(start, mine);
        }
      }
      known.set(ep, best);
      return best;
    };

    const out: ChangePath[] = [];
    for (const ep of endpoints) {
      const starts = [...waysTo(ep).values()].sort((a, b) => better(a.flatMap((x) => x.ids), b.flatMap((x) => x.ids)));
      let from = starts.map((w) => w.flatMap((x) => withAsides(own(x.owner), x.ids, new Set(x.ids))));
      // No walk calls it: who does, as the graph knows it (a file, a component).
      if (!from.length) {
        const enters = (network as unknown as { enters: Record<string, Array<{ to: string; v: string }>> }).enters[ep] ?? [];
        from = [...new Set(enters.filter((x) => x.v === "calls" && ["file", "component", "screen"].includes(typeOf(x.to) ?? "")).map((x) => x.to))].sort(cmp).map((x) => [step(x)]);
      }
      out.push({ endpoint: ep, from, ...down(ep, rulesOf, marked, step, withAsides) });
    }
    const lines = new Map<string, Array<{ owner: string; ids: string[] }>>();
    for (const end of ends) for (const o of typeOf(end) === "screen" ? [end] : (ownersOf.get(end) ?? []).filter((x) => typeOf(x) !== "endpoint")) {
      const back = ways(own(o), o);
      if (back.has(end)) (lines.get(end) ?? lines.set(end, []).get(end)!).push({ owner: o, ids: chain(back, end) });
    }
    for (const [end, ls] of lines) {
      // One on the way to another is already in its path.
      if ([...lines].some(([other, xs]) => other !== end && ls.every((l) => xs.some((x) => x.owner === l.owner && x.ids.includes(end))))) continue;
      out.push({ endpoint: null, from: ls.sort((a, b) => better(a.ids, b.ids)).map((l) => withAsides(own(l.owner), l.ids, new Set(l.ids))), entry: [], branches: [] });
    }
    return out.sort((a, b) => weight(b) - weight(a) || cmp(a.endpoint ?? "", b.endpoint ?? ""));
  };
  const weight = (p: ChangePath) => {
    const all = [...(p.from[0] ?? []), ...p.entry, ...p.branches.flatMap((b) => b.steps)];
    const touched = new Set(all.filter((s) => changed.has(s.id)).map((s) => s.id)).size;
    // What the change touches first; among those, what has more rules of the case.
    return (touched ? 1e6 : 0) + new Set(all.flatMap((s) => s.rules)).size * 1000 + touched;
  };

  /** Whether a piece leads to something outside the code (a table, a queue, another service). */
  const reachesData = (o: Own, from: string) => [...ways(o, from).keys()].some((p) => o.data.get(p)?.size || o.calls.get(p)?.length);

  /** From the endpoint to the data: the common part and a branch per place it goes to. */
  const down = (ep: string, rulesOf: Map<string, string[]>, marked: (id: string) => boolean, step: (id: string, aside?: boolean) => ChangeStep, withAsides: (o: Own, line: string[], spine: Set<string>) => ChangeStep[]): Pick<ChangePath, "entry" | "branches"> => {
    // Another service it calls goes on inside the same path: its endpoint is one more step.
    const o: Own = { kids: new Map(), data: new Map(), calls: new Map(), pieces: new Set() };
    const queue = [ep], done = new Set<string>();
    for (let i = 0; i < queue.length; i++) {
      const id = queue[i]!, x = own(id);
      if (done.has(id)) continue;
      done.add(id);
      for (const p of x.pieces) o.pieces.add(p);
      for (const [p, ks] of x.kids) for (const k of ks) push(o.kids, p, k);
      for (const [p, d] of x.data) {
        const into = o.data.get(p) ?? o.data.set(p, new Map()).get(p)!;
        for (const [t, vs] of d) { const v = into.get(t) ?? into.set(t, new Set()).get(t)!; for (const y of vs) v.add(y); }
      }
      for (const [p, es] of x.calls) for (const e of es) {
        if (owners.has(e)) { push(o.kids, p, e); queue.push(e); }
        else (o.data.get(p) ?? o.data.set(p, new Map()).get(p)!).set(e, new Set(["calls"]));
      }
    }
    const back = ways(o, ep);
    const touchers = [...back.keys()].filter((p) => o.data.get(p)?.size);
    // What matters: what leads to the data, and what changes or holds a rule.
    const useful = new Set<string>();
    for (const p of [...touchers, ...[...back.keys()].filter(marked)]) for (const x of chain(back, p)) useful.add(x);
    const kidsOf = (id: string) => (o.kids.get(id) ?? []).filter((k) => useful.has(k) && back.get(k) === id);
    const entry = [ep];
    for (;;) {
      const last = entry[entry.length - 1]!, next = kidsOf(last);
      if (o.data.get(last)?.size || next.length !== 1) break;
      entry.push(next[0]!);
    }
    // A path with no fork is not all entry: what comes after the one that receives the call is the server's work.
    if (entry.length > 2 && kidsOf(entry[entry.length - 1]!).length === 0) {
      const receives = entry.findIndex((id, i) => i > 0 && network.method[id]?.layer !== "entry");
      entry.length = receives < 2 ? 2 : receives;
    }
    const fork = entry[entry.length - 1]!, common = new Set(entry);
    // One branch per group of data: the steps up to the last one that matters; what follows it unchanged goes together.
    const groups = new Map<string, { head: string[]; rest: string[][] }>();
    const add = (line: string[]) => {
      let cut = line.length;
      while (cut > 0 && !marked(line[cut - 1]!)) cut--;
      // Two pieces side by side under the same one (two reads of a use case) are one branch, unless they hang from the fork.
      if (cut === line.length && cut >= 2) cut--;
      const key = line.slice(0, cut).join("\u0000"), g = groups.get(key) ?? groups.set(key, { head: line.slice(0, cut), rest: [] }).get(key)!;
      g.rest.push(line.slice(cut));
    };
    for (const t of touchers) add(chain(back, t).filter((x) => !common.has(x)));
    const entrySteps = withAsides(o, entry, new Set(back.keys()));
    const shown = new Set<string>([...entry, ...[...groups.values()].flatMap((g) => [...g.head, ...g.rest.flat()])]);
    // What changes and leads to no data hangs from the branch it is in; with none, it is a branch of its own.
    const loose: string[][] = [];
    const hang = new Map<string, string[]>();
    for (const p of [...back.keys()].filter((x) => marked(x) && !shown.has(x))) {
      const line = chain(back, p), at = line.reduce((n, x, i) => (shown.has(x) ? i : n), 0);
      const rest = line.slice(at + 1);
      if (common.has(line[at]!)) loose.push(rest);
      else for (const x of rest) push(hang, line[at]!, x);
      for (const x of rest) shown.add(x);
    }
    const branches = [...groups.values()].map((g) => {
      const ids = [...new Set([...g.head, ...g.rest.flat()])];
      const data = new Map<string, Set<string>>();
      const ends = g.rest.map((r) => r[r.length - 1] ?? g.head[g.head.length - 1] ?? fork);
      for (const e of ends) for (const [t, vs] of o.data.get(e) ?? []) { const v = data.get(t) ?? data.set(t, new Set()).get(t)!; for (const y of vs) v.add(y); }
      return {
        steps: ids.flatMap((id) => [step(id), ...(hang.get(id) ?? []).map((x) => step(x, true))]),
        data: [...data].sort((a, b) => cmp(a[0], b[0])).map(([id, vs]) => { placed.add(id); return { id, verbs: [...vs].sort(cmp) }; }),
      };
    });
    for (const l of loose) branches.push({ steps: l.map((x) => step(x)), data: [] });
    const size = (b: ChangePath["branches"][number]) => b.steps.reduce((n, s) => n + s.rules.length * 100 + (changed.has(s.id) ? 1 : 0), 0);
    return { entry: entrySteps, branches: branches.sort((a, b) => size(b) - size(a) || cmp(a.steps.map((s) => s.id).join(), b.steps.map((s) => s.id).join())) };
  };

  // ------------------------------------------------------------------ the cases
  const out: ChangeMapCase[] = [];
  for (const c of input.cases) {
    const rulesOf = new Map<string, string[]>();
    for (const r of c.rules) for (const p of r.pieces) push(rulesOf, p, r.id);
    // Where its code leads. Going up from the server, shared code is of many endpoints: the pieces that are of the fewest
    // say which ones. Going down from the front, what a piece calls is what it does: all of it that is of the feature, and
    // the rest (the permissions, the menu) is for something else. If the server calls the feature by another name, the one
    // most of those endpoints are of.
    const pieces = [...new Set(c.rules.flatMap((r) => r.pieces))];
    const up = pieces.map((p) => new Set(typeOf(p) === "endpoint" ? [p] : (ownersOf.get(p) ?? []).filter((o) => typeOf(o) === "endpoint")));
    const led = pieces.map((p) => new Set(typeOf(p) === "screen" ? [] : (ownersOf.get(p) ?? []).filter((o) => typeOf(o) !== "endpoint").flatMap((o) => [...leadsTo(own(o), p)])));
    const fewest = (sets: Array<Set<string>>) => {
      const least = Math.min(...sets.filter((x) => x.size).map((x) => x.size));
      return sets.filter((x) => x.size === least).flatMap((x) => [...x]);
    };
    const called = [...new Set(led.flatMap((x) => [...x]))];
    const ofFeatures = (fs: Set<string>) => called.filter((e) => [...(input.featuresOf.get(e) ?? [])].some((f) => fs.has(f)));
    let mine = new Set([...fewest(up), ...ofFeatures(c.features)]);
    if (!mine.size) {
      const count = new Map<string, number>();
      for (const e of called) for (const f of input.featuresOf.get(e) ?? []) count.set(f, (count.get(f) ?? 0) + 1);
      const most = Math.max(0, ...count.values());
      mine = new Set(most ? ofFeatures(new Set([...count].filter(([, n]) => n === most).map(([f]) => f))) : fewest(led));
    }
    const endpoints = [...mine].sort(cmp);
    const others = called.filter((e) => !endpoints.includes(e)).sort(cmp);
    const inFront = (p: string) => typeOf(p) === "screen" || (ownersOf.get(p) ?? []).some((o) => typeOf(o) !== "endpoint");
    const rulesIn = (paths: ChangePath[]) => new Set(paths.flatMap((p) => [...p.from.flat(), ...p.entry, ...p.branches.flatMap((b) => b.steps)].flatMap((s) => s.rules)));
    const paths = build(endpoints, [], rulesOf);
    // A rule of the front that no endpoint's path goes through (what the menu shows, a label) has the path to its own piece.
    const seen = rulesIn(paths);
    paths.push(...build([], [...new Set(c.rules.filter((r) => !seen.has(r.id)).flatMap((r) => r.pieces.filter(inFront)))].sort(cmp), rulesOf));
    const used = rulesIn(paths);
    out.push({ id: c.id, paths, others, loose: c.rules.filter((r) => !used.has(r.id)).map((r) => r.id) });
  }
  // What changes and no case shows: its own paths, so nothing of the change is left out in silence.
  const left = [...changed].filter((x) => !placed.has(x) && typeOf(x) !== "table");
  if (left.length) {
    const eps = new Set<string>(), ends = new Set<string>();
    for (const x of left) {
      const of = ownersOf.get(x) ?? [];
      const back = typeOf(x) === "endpoint" ? [x] : of.filter((o) => typeOf(o) === "endpoint");
      const front = of.filter((o) => typeOf(o) !== "endpoint");
      const led = front.flatMap((o) => (typeOf(x) === "screen" ? [] : [...leadsTo(own(o), x)]));
      for (const e of [...back, ...led]) eps.add(e);
      if (!back.length && !led.length && (front.length || typeOf(x) === "screen")) ends.add(x);
    }
    const paths = build([...eps].sort(cmp), [...ends].sort(cmp), new Map());
    if (paths.length) out.push({ id: "", paths, others: [], loose: [] });
  }
  return { cases: out, placed };
}
