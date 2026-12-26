import { readFileSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { readGraph,
  REGISTRY_FILE,
  lightBrain,
  cmp,
  QueryError,
  registryCrossings,
  answeredCalls,
  externalCalls,
  type External,
  drift,
  stablePath,
  crossDriftOf,
  fidelity,
  type FidelityParams,
  endpointContract,
  crossImpact,
  pathBetween,
  type PathCrossing,
  type PathParams,
  unconfirmedMark,
  impactOf,
  readRegistry,
  interpretRegistry,
  parityBetween,
  hints,
  walk,
  connectionsSummary,
  risk,
  crossBrainUses,
  type LightBrain,
  type Context,
  type Crossing,
  type WalkCrossings,
  type CrossDrift,
  type Graph,
  type WalkStep,
  type Registry,
  type IndexedRepo,
  fieldsOfCall,
  changesOfRepos,
} from "@flowbrain/core";
import { cachedLoader, type ResolvedBrain, type Multi } from "./server.js";

/** All the texts of a JSON (values and keys), with an explicit stack: what used to be searched with `includes`. */
export function textsOf(x: unknown): Set<string> {
  const out = new Set<string>();
  const stack: unknown[] = [x];
  while (stack.length) {
    const v = stack.pop();
    if (typeof v === "string") out.add(v);
    else if (Array.isArray(v)) for (const y of v) stack.push(y);
    else if (v && typeof v === "object") for (const [k, y] of Object.entries(v)) { out.add(k); stack.push(y); }
  }
  return out;
}

const mtime = (p: string) => stat(p).then((s) => s.mtimeMs, () => 0);

/** The names of the brains, for the instructions: the agent has to know them to choose one. */
function names(folder: string): string {
  try {
    return ` (${interpretRegistry(readFileSync(join(folder, REGISTRY_FILE), "utf8"), folder).brains.map((b) => b.name).join(", ")})`;
  } catch {
    // An unreadable registry is reported by each query, with its reason.
    return "";
  }
}

/**
 * Several brains behind one server. The full context is loaded only for the queried brain; for the neighbors (those with
 * communication active with it) a light version is read, for hints and crossings. The registry is re-read when it changes:
 * turning communication on or off requires neither restarting the server nor reindexing.
 */
export function createMulti(folder: string, options: { cwd?: string; sync?: (root: string) => Promise<unknown> } = {}): Multi & { connections(brain?: string): Promise<unknown>; registry(): Promise<Registry>; changedIn: NonNullable<Multi["changedIn"]>; cross(brain?: string): Promise<CrossDrift>; path: NonNullable<Multi["path"]> } {
  let reg: { m: number; r: Registry } | null = null;
  const registry = async () => {
    const m = await mtime(join(folder, REGISTRY_FILE));
    if (!reg || reg.m !== m) reg = { m, r: await readRegistry(folder) };
    return reg.r;
  };
  const loaders = new Map<string, () => Promise<Context>>();
  const loader = (root: string) => {
    if (!loaders.has(root)) loaders.set(root, cachedLoader(root, options.sync ? () => options.sync!(root) : undefined));
    return loaders.get(root)!;
  };
  const light = new Map<string, { m: string; c: LightBrain }>();
  const loadLight = async (name: string, root: string): Promise<LightBrain | null> => {
    const g = await mtime(join(root, "_build/graph.json"));
    if (!g) return null;
    // A reindex that leaves the same graph still changes the commit it was read at.
    const m = `${g}:${await mtime(join(root, "_build/files"))}`;
    const previous = light.get(root);
    if (previous && previous.m === m && previous.c.name === name) return previous.c;
    const graph = (await readGraph(root));
    const dir = join(root, "_build/extraction");
    const extractions = await Promise.all((await readdir(dir).catch(() => [] as string[])).filter((n) => n.endsWith(".json")).sort(cmp).map((n) => readFile(join(dir, n), "utf8")));
    const dirA = join(root, "_build/files");
    const files = await Promise.all((await readdir(dirA).catch(() => [] as string[])).filter((n) => n.endsWith(".json")).sort(cmp).map((n) => readFile(join(dirA, n), "utf8")));
    const c = lightBrain(name, graph, extractions, files);
    light.set(root, { m, c });
    return c;
  };
  /** The brain of the repo you are in; with a single one, that one. `null` in a folder that holds several repos. */
  const current = (r: Registry) => r.fromDirectory(options.cwd ?? process.cwd()) ?? (r.brains.length === 1 ? r.brains[0]! : null);
  const choose = async (name?: string) => {
    const r = await registry();
    const c = name ? r.brain(name) : current(r);
    const available = r.brains.map((x) => x.name).join(", ");
    if (!c && name) throw new QueryError("unknown_node", `no such brain: ${name}; available: ${available}`);
    // Never one at random: an answer about another brain reads as "it does not exist" (dec. 392).
    if (!c) throw new QueryError("invalid_parameter", `this folder is not inside the repo of one brain: say which one with \`brain\` (${available})`);
    return { r, c };
  };
  /** The brain and its neighbors in light version; neighbors that are not compiled are skipped. */
  const neighborhood = async (r: Registry, name: string, root: string) => {
    const own = await loadLight(name, root);
    const neighbors: LightBrain[] = [];
    for (const v of r.neighbors(name)) {
      const l = await loadLight(v.name, v.root);
      if (l) neighbors.push(l);
    }
    return { own: own, neighbors: neighbors };
  };

  /** All the registry's crossings, with the brains that are compiled. A call is crossed against all the neighbors of its brain at once. */
  const crossingsOf = async (r: Registry) => (await allOf(r)).crossings;
  // Crossings and uses between brains, cached while neither the registry nor any brain changes (H9, dec. 303): before, they
  // were redone on every query (0.35-0.8 s per call with several brains). Each light brain is already re-read only if its
  // graph changed, so the same objects mean the same data.
  let all: { r: Registry; ls: LightBrain[]; crossings: ReturnType<typeof registryCrossings>; uses?: ReturnType<typeof crossBrainUses> } | null = null;
  const allOf = async (r: Registry) => {
    const ls: LightBrain[] = [];
    for (const x of r.brains) {
      const l = await loadLight(x.name, x.root);
      if (l) ls.push(l);
    }
    if (!all || all.r !== r || all.ls.length !== ls.length || all.ls.some((l, i) => l !== ls[i])) all = { r, ls, crossings: registryCrossings(ls, r.connected, r.connections, r.internal, r.external) };
    const t = all;
    return { crossings: t.crossings, light: t.ls, uses: () => (t.uses ??= crossBrainUses(t.ls)) };
  };

  /**
   * What joins brain `name` with others through packages: its components that other brains render (from the nodes in `ids`)
   * and the components of other brains that render its screens (those in `ids`). An import names the package unambiguously,
   * so it does not depend on communication between brains.
   */
  const byPackages = async (r: Registry, name: string, ids: (id: string) => boolean) => {
    const { light: light, uses: uses } = await allOf(r);
    const u = uses();
    const out: Record<string, unknown> = {};
    const enter = u.components.filter((x) => x.toward.brain === name && ids(x.toward.component));
    if (enter.length) {
      const by = new Map<string, { screens: Set<string>; services: Set<string>; components: Set<string>; features: Map<string, string> }>();
      for (const x of enter) {
        const b = by.get(x.from.brain) ?? by.set(x.from.brain, { screens: new Set(), services: new Set(), components: new Set(), features: new Map() }).get(x.from.brain)!;
        b.components.add(x.toward.component);
        if (!x.from.screens.length) b.services.add(x.from.svc);
        const fd = light.find((l) => l.name === x.from.brain)?.featuresOf ?? {};
        for (const p of x.from.screens) {
          b.screens.add(p);
          for (const f of fd[p] ?? []) b.features.set(f.id, f.name);
        }
      }
      out["usedInOtherBrains"] = [...by.entries()].sort(([a], [b]) => cmp(a, b)).map(([brain, b]) => ({
        brain: brain,
        components: [...b.components].sort(cmp),
        features: [...b.features.entries()].sort(([a], [b2]) => cmp(a, b2)).map(([id, n]) => ({ id, name: n })),
        screens: { total: b.screens.size, list: [...b.screens].sort(cmp) },
        ...(b.services.size ? { services: [...b.services].sort(cmp) } : {}),
      }));
    }
    const depend = u.dependencies.filter((x) => x.toward.brain === name && ids(x.toward.node));
    if (depend.length) out["dependedOnFromOtherBrains"] = depend.map((x) => ({ brain: x.from.brain, from: x.from.svc, package: x.toward.package, ev: x.from.evidence }));
    const leave = u.components.filter((x) => x.from.brain === name && x.from.screens.some(ids));
    if (leave.length) {
      const by = new Map<string, { brain: string; component: string; ev: string; screens: Set<string> }>();
      for (const x of leave) {
        const k = `${x.toward.brain}/${x.toward.component}`;
        const v = by.get(k) ?? by.set(k, { brain: x.toward.brain, component: x.toward.component, ev: x.from.evidence, screens: new Set() }).get(k)!;
        for (const p of x.from.screens) if (ids(p)) v.screens.add(p);
      }
      const list = [...by.values()].sort((a, b) => cmp(a.brain + a.component, b.brain + b.component));
      out["usesFromOtherBrains"] = { total: list.length, components: list.map((v) => ({ brain: v.brain, component: v.component, ev: v.ev, screens: [...v.screens].sort(cmp) })) };
    }
    return out;
  };

  /**
   * The impact of some endpoints of `brain`, following whoever calls them from brain to brain. A call from a screen leaves
   * the screen and its features affected; a call from another back end (without a screen) leaves affected what, in that
   * brain, reaches the calling line (its endpoints, screens and features), and from those endpoints the next hop continues,
   * without repeating an endpoint: it ends when no frontier is left (dec. 264; before, 4 hops with no notice).
   */
  const impactInChain = async (r: Registry, brain: string, endpoints: string[]) => {
    const { crossings: crossings, light: light } = await allOf(r);
    const out: Array<Record<string, unknown>> = [];
    const seen = new Set(endpoints.map((e) => `${brain}/${e}`));
    let front: Array<{ brain: string; endpoints: string[]; via: string | null }> = [{ brain: brain, endpoints, via: null }];
    for (let hop = 1; front.length; hop++) {
      const next: typeof front = [];
      for (const f of front) {
        for (const x of crossImpact(f.brain, f.endpoints, crossings.crossings, light.filter((l) => l.name !== f.brain))) {
          // What each call that does not come from a screen reaches, in its brain: who arrives at that line.
          const scope = { endpoints: new Set<string>(), features: new Set<string>(), screens: new Set<string>() };
          const reg = r.brains.find((y) => y.name === x.brain);
          if (reg && x.services.length) {
            const ctxX = await loader(reg.root)();
            for (const sv of x.services) {
              const m = /^(repo-[a-z0-9-]+):([^#]+)#L(\d+)/.exec(sv.ev);
              if (!m) continue;
              try {
                const rr = risk(ctxX, { diff: `--- a/${m[2]}\n+++ b/${m[2]}\n@@ -${m[3]} +${m[3]} @@\n`, repo: m[1]!, budget_tokens: null }) as { endpoints?: string[]; features?: string[]; screens?: string[] };
                for (const e of rr.endpoints ?? []) scope.endpoints.add(e);
                for (const e of rr.features ?? []) scope.features.add(e);
                for (const e of rr.screens ?? []) scope.screens.add(e);
              } catch {
                /* the line is no longer in the index: only the service remains */
              }
            }
          }
          const fresh = [...scope.endpoints].filter((e) => !seen.has(`${x.brain}/${e}`));
          for (const e of fresh) seen.add(`${x.brain}/${e}`);
          if (fresh.length) next.push({ brain: x.brain, endpoints: fresh, via: f.brain });
          out.push({
            hop: hop,
            brain: x.brain,
            ...(f.via ? { why: `calls endpoints of ${f.brain} reached from ${f.via}` } : {}),
            features: x.features,
            screens: { total: x.screens.length, list: x.screens },
            ...(x.services.length ? { services: { total: x.services.length, list: x.services } } : {}),
            ...(scope.endpoints.size || scope.features.size
              ? { servicesScope: { endpoints: [...scope.endpoints].sort(cmp), features: [...scope.features].sort(cmp), screens: [...scope.screens].sort(cmp) } }
              : {}),
          });
        }
      }
      front = next;
    }
    return out;
  };

  /** What crosses between brains seen from one, for `drift`: with the neighbors that are compiled. */
  const crossOf = async (r: Registry, name: string) => {
    const neighbors = (await allOf(r)).light.map((l) => l.name).filter((n) => n !== name && r.connected(name, n));
    // The contract of each neighbor's endpoints, to compare the fields of what this brain sends them.
    const contexts = new Map<string, Context>();
    for (const v of neighbors) {
      const reg = r.brain(v);
      if (reg) contexts.set(v, await loader(reg.root)());
    }
    const own = r.brain(name);
    return { ...crossDriftOf(name, await crossingsOf(r), neighbors), external: own ? externalCalls(await loader(own.root)(), name, r.external) : new Map<string, External>(), contractOf: (brain: string, endpoint: string) => (contexts.has(brain) ? endpointContract(contexts.get(brain)!, endpoint) : null) };
  };

  /**
   * What `walk` needs to cross brains from `name`: its calls that another brain serves and, to continue, the walk of that
   * endpoint in its brain (which in turn may cross to a third). The contexts of the reachable brains are loaded beforehand,
   * because the walk is synchronous; also that of `name`, if another brain calls back into it. An endpoint already being
   * walked is not expanded again (two services that call each other). What cannot be followed comes back with its reason:
   * the calling step reports it.
   */
  const walkCrossings = async (r: Registry, name: string): Promise<WalkCrossings | null> => {
    const crossings = (await crossingsOf(r)).crossings;
    const outgoingOf = (n: string) => new Map(crossings.filter((x) => x.from.brain === n).map((x) => [x.from.evidence, { brain: x.toward.brain, endpoint: x.toward.endpoint, ...unconfirmedMark(x) }]));
    if (!outgoingOf(name).size) return null;
    const contexts = new Map<string, Context>();
    const withoutCompile = new Set<string>();
    const queue = [name];
    for (let i = 0; i < queue.length; i++) {
      for (const d of new Set([...outgoingOf(queue[i]!).values()].map((x) => x.brain))) {
        const reg = r.brain(d);
        if (!reg || contexts.has(d) || withoutCompile.has(d)) continue;
        try {
          contexts.set(d, await loader(reg.root)());
          queue.push(d);
        } catch {
          // The touch stays, without what it runs on the other side; the calling step reports it.
          withoutCompile.add(d);
        }
      }
    }
    const inProgress = new Set<string>();
    const crossingsFor = (n: string): WalkCrossings => ({
      outgoing: outgoingOf(n),
      open(endpoint) {
        const k = `${n}/${endpoint}`;
        // If it is already in progress (it was reached through `open`), whoever opened it closes it.
        if (inProgress.has(k)) return () => {};
        inProgress.add(k);
        return () => inProgress.delete(k);
      },
      follow(brain, endpoint) {
        const ctxD = contexts.get(brain);
        const k = `${brain}/${endpoint}`;
        if (!ctxD) return { notFollowed: "uncompiled" };
        if (inProgress.has(k)) return { notFollowed: "in_progress" };
        inProgress.add(k);
        try {
          const res = walk(ctxD, { from: endpoint, budget_tokens: null, cross: crossingsFor(brain) }) as { steps?: WalkStep[]; wrappedBy?: string[] };
          return res.steps?.length ? { steps: res.steps, ...(res.wrappedBy ? { wrappedBy: res.wrappedBy } : {}) } : { notFollowed: "no_walk" };
        } catch {
          return { notFollowed: "no_walk" };
        } finally {
          inProgress.delete(k);
        }
      },
    });
    return crossingsFor(name);
  };

  /** The repos of the other brains that an answer cites, with what changed in them. */
  const changedIn = async (answer: unknown, except: string[]) => {
    const text = [...textsOf(answer)].join("\n");
    const out: IndexedRepo[] = [];
    for (const b of (await registry()).brains) {
      if (except.includes(b.name)) continue;
      const cited = ((await loadLight(b.name, b.root))?.indexed ?? []).filter((x) => text.includes(`${x.repo}:`));
      if (!cited.length) continue;
      const changes = await changesOfRepos(b.root, cited);
      for (const x of cited) if (changes[x.repo]?.size) out.push({ repo: x.repo, changes: changes[x.repo]!, files: x.files });
    }
    return out;
  };

  return {
    changedIn,
    registry: registry,
    /**
     * Parity with each service in its brain. Each side is named `brain/svc-x`, or just `brain` if that brain has a single service
     * with endpoints or screens; without a brain, it is a service of the queried brain.
     */
    async parity(args: { old: string; new: string; budget_tokens?: number | null }, name?: string) {
      const r = await registry();
      const side = async (ref: string) => {
        const i = ref.indexOf("/");
        const match = i > 0 && r.brain(ref.slice(0, i)) ? { brain: ref.slice(0, i), svc: ref.slice(i + 1) } : r.brain(ref) ? { brain: ref, svc: "" } : null;
        const c = match ? r.brain(match.brain)! : (await choose(name)).c;
        const ctx = await loader(c.root)();
        if (match && !match.svc) {
          const svcs = ctx.graph.nodes.filter((n) => n.type === "svc" && (ctx.outgoing.get(n.id) ?? []).some((e) => e.verb === "contains")).map((n) => n.id).sort(cmp);
          if (svcs.length !== 1) throw new QueryError("invalid_parameter", `brain ${c.name} has ${svcs.length} services with endpoints or screens${svcs.length ? ` (${svcs.join(", ")})` : ""}: say which one, as ${c.name}/svc-…`);
          return { ctx, svc: svcs[0]!, brain: c.name };
        }
        return { ctx, svc: match ? match.svc : ref, brain: c.name };
      };
      return parityBetween(await side(args.old), await side(args.new), args.budget_tokens);
    },
    /** The path between two pieces, each in any brain: through the calls another brain serves and the components it lends. */
    async path(args: PathParams, name?: string) {
      const r = await registry();
      const own = name ? (await choose(name)).c : current(r);
      const { crossings, uses } = await allOf(r);
      const brains: Array<{ name: string; ctx: Context }> = [], notIndexed: string[] = [];
      for (const b of r.brains) {
        const ctx = (await mtime(join(b.root, "_build/graph.json"))) ? await loader(b.root)() : null;
        // One without code cannot be walked, but it does not stop the others.
        if (ctx?.code) brains.push({ name: b.name, ctx });
        else notIndexed.push(b.name);
      }
      const crosses: PathCrossing[] = [
        ...crossings.crossings.map((x) => ({ from: x.from, toward: { brain: x.toward.brain, id: x.toward.endpoint }, verb: "calls", ...unconfirmedMark(x) })),
        ...uses().components.map((x) => ({ from: x.from, toward: { brain: x.toward.brain, id: x.toward.component }, verb: "uses" })),
      ];
      return { result: { ...pathBetween(brains, crosses, args, own?.name), ...(notIndexed.length ? { notIndexed } : {}) }, contexts: brains.map((b) => b.ctx) };
    },
    async cross(name?: string) {
      const { r, c } = await choose(name);
      return crossOf(r, c.name);
    },
    async scope() {
      const r = await registry();
      const own = current(r);
      return { current: own?.name ?? null, others: own ? r.neighbors(own.name).map((x) => x.name) : r.brains.map((x) => x.name) };
    },
    description: [
      `This server has several brains, each with its own repos${names(folder)}. By default it queries the brain of the repo you are in; pass \`brain\` to query another one. Every response says which \`brain\` it came from.`,
      "Without `brain`, a piece that is not in the brain of your repo, or asked from a folder that holds several repos, is looked up in the other brains: `searched` lists them, `alsoIn` the others that have a piece with that name (repeat the call with `brain` to see it), and in `find_node` each result carries its `brain`.",
      "If the response includes `otherBrains`, there is something with the same name in another brain: tell the user in one line (which brain and what you found) and query it only if the task needs it or the user asks.",
      "`calledFromOtherBrains` are real HTTP calls from another brain to an endpoint in the response: count them as affected by a change; if they include `screens`, those are the screens of the other brain that depend on that endpoint. `unreviewed: true` marks a brain indexed without human review: say so when citing its data.",
      "In `impact`, `inOtherBrains` follows the change into the brains that call the reached endpoints: their features and screens are affected too. `services` are calls that do not come from a screen (a job, another back end); `servicesScope` is what, in that brain, reaches those calls, and from there the impact continues to the next hop (`hop` 2, 3…).",
      "`callsOtherBrains` are the endpoints of another brain called by the screens in the response: the other half of the screen or feature; to see what they execute, use `walk` with that endpoint and `brain`.",
      "`walk` crosses brains on its own: a method whose HTTP call is served by another brain shows it in `touches` (`calls <brain>/<endpoint>`) and the steps that follow with `cerebro: <brain>` are what that endpoint executes there (its wrapping, in the first one's `wrappedBy`), down to its tables. Their evidence belongs to that brain's repos.",
      "`connections` summarizes which services of one brain call services of another.",
      "`parity` compares services of different brains: name each side as `brain/svc-x`, or just `brain` if it has a single service. This is the case of a migration with the old system in one brain and the new one in another.",
      "`drift` cross-references brains: `handledInOtherBrains` are calls of this brain served by an endpoint of another (they are not drift); `callsWithoutEndpoint` keeps only those served neither by this brain nor by the connected ones; an endpoint called from another brain is not listed as uncalled, and `indexedConsumers` includes those of other brains as `brain/service`. The fields of a call served by another brain are compared with the endpoint contract in that brain (`mismatchedFields` includes `brain`).",
      "`usedInOtherBrains` are components of this brain (a design system, a library) that render screens of another brain: a change in them affects those screens, and with them their features. `usesFromOtherBrains` are the components of another brain that render the screens in the response. `dependedOnFromOtherBrains`: repos of another brain whose manifest declares a dependency on a package of this one. They come from imports and manifests, regardless of the communication between brains.",
    ].join("\n"),
    async resolve(name?: string): Promise<ResolvedBrain> {
      const { r, c } = await choose(name);
      const ctx = await loader(c.root)();
      return {
        ctx,
        name: c.name,
        unreviewed: !c.curated,
        async annotate(tool, args, result) {
          // The response's texts (values and keys) in a Set: asking whether an id appears is O(1), not a search through the whole JSON
          // for each id (H9, dec. 303).
          const texts = textsOf(result);
          const inBrain = (id: string) => texts.has(id);
          // By packages (a design system in another brain): it does not depend on communication.
          const pieceId = (result as { piece?: unknown } | null)?.piece;
          const inResponse =
            tool === "impact" && typeof pieceId === "string"
              ? (id: string) => id === pieceId || id.startsWith(`${pieceId}:component:`) || inBrain(id)
              : inBrain;
          const packages = r.brains.length > 1 ? await byPackages(r, c.name, inResponse) : {};
          // Drift is redone with what crosses: without that, everything a front end calls shows up as "no endpoint".
          // What a person answered about its calls counts with a single brain too: a service outside the project is not a gap.
          if (tool === "next_step") {
            const said = answeredCalls(ctx, c.name, r), x = r.brains.length > 1 ? await crossOf(r, c.name) : null, drafts = (args as { drafts?: number }).drafts;
            return { path: stablePath(ctx, { ...(drafts === undefined ? {} : { drafts }), drift: { external: said.external, ...(x ? { cross: x } : {}) }, fidelity: { answered: said, ...(x ? { cross: new Set([...x.outgoing.keys(), ...(x.internal ?? [])]) } : {}) } }) };
          }
          const answered = tool === "drift" || tool === "fidelity" ? answeredCalls(ctx, c.name, r) : null;
          if (tool === "drift" && (r.brains.length > 1 || answered!.external.size)) return { ...drift(ctx, { ...(args as { node?: string; budget_tokens?: number | null }), external: answered!.external, ...(r.brains.length > 1 ? { cross: await crossOf(r, c.name) } : {}) }), ...packages };
          // Fidelity too, with the viewer's rule: a call that another brain serves or that is internal counts as joined, and one
          // with a path nobody serves, as missing. Without that, the console and the viewer give different scores.
          if (tool === "fidelity" && (r.brains.length > 1 || answered!.external.size || answered!.said.size)) {
            const x = r.brains.length > 1 ? await crossOf(r, c.name) : null;
            return { ...(fidelity(ctx, { ...(args as FidelityParams), answered: answered!, ...(x ? { cross: new Set([...x.outgoing.keys(), ...(x.internal ?? [])]) } : {}) }) as object), ...packages };
          }
          // The walk continues in the brain that serves each crossing call (dec. 319): it is redone with the crossings.
          let cross: Record<string, unknown> = {};
          if (tool === "walk" && r.brains.length > 1) {
            const x = await walkCrossings(r, c.name);
            if (x) cross = walk(ctx, { ...(args as { from: string; budget_tokens?: number | null }), cross: x }) as Record<string, unknown>;
          }
          const { own: own, neighbors: neighbors } = await neighborhood(r, c.name, c.root);
          if (!own || !neighbors.length) return { ...packages, ...cross };
          const extra: Record<string, unknown> = { ...packages, ...cross };
          const ps = hints(args, neighbors);
          if (ps.length) extra["otherBrains"] = ps;
          // Impact continues in the brains that call the endpoints reached: their screens and features.
          const piece = (result as { piece?: unknown } | null)?.piece;
          if (tool === "impact" && typeof piece === "string") {
            const full = impactOf(ctx, { piece: piece, budget_tokens: null }) as { piece: string; type: string; technical: Array<{ id: string; type: string }> };
            const eps = [...(full.type === "endpoint" ? [full.piece] : []), ...full.technical.filter((t) => t.type === "endpoint").map((t) => t.id)];
            const cross = eps.length ? await impactInChain(r, c.name, eps) : [];
            if (cross.length) extra["inOtherBrains"] = cross;
            return extra;
          }
          // Calls from other brains to endpoints that appear in this response.
          const all = (await crossingsOf(r)).crossings;
          const incoming: Crossing[] = all.filter((x) => x.toward.brain === c.name && inBrain(x.toward.endpoint));
          // And the other half: what the response's screens (a screen, those of a feature) call in another brain.
          const outgoing = all.filter((x) => x.from.brain === c.name && x.from.screens.some(inBrain));
          if (outgoing.length) {
            const byEndpoint = new Map<string, { brain: string; endpoint: string; ev: string; sure: boolean; screens: Set<string> }>();
            for (const x of outgoing) {
              const k = `${x.toward.brain}/${x.toward.endpoint}`;
              const v = byEndpoint.get(k) ?? byEndpoint.set(k, { brain: x.toward.brain, endpoint: x.toward.endpoint, ev: x.from.evidence, sure: false, screens: new Set() }).get(k)!;
              if (x.declared) v.sure = true;
              for (const p of x.from.screens) if (inBrain(p)) v.screens.add(p);
            }
            const list = [...byEndpoint.values()].sort((a, b) => cmp(a.brain + a.endpoint, b.brain + b.endpoint));
            extra["callsOtherBrains"] = { total: list.length, calls: list.map((v) => ({ brain: v.brain, endpoint: v.endpoint, ev: v.ev, ...unconfirmedMark({ declared: v.sure }), screens: [...v.screens].sort(cmp) })) };
          }
          if (incoming.length) {
            // An endpoint's contract is also what its callers send and what their hooks give: it is in their brain.
            const fields = new Map<string, object>();
            if (tool === "contract_of") for (const b of new Set(incoming.map((x) => x.from.brain))) {
              const reg = r.brain(b);
              for (const [ev, f] of reg ? ((await loader(reg.root)()).code?.callFields ?? []) : []) fields.set(`${b} ${ev}`, f);
            }
            extra["calledFromOtherBrains"] = { total: incoming.length, calls: incoming.map((x) => ({ endpoint: x.toward.endpoint, brain: x.from.brain, from: x.from.svc, ev: x.from.evidence, ...unconfirmedMark(x), ...(x.from.screens.length ? { screens: x.from.screens } : {}), ...fieldsOfCall(fields, x.from.evidence, x.toward.endpoint, `${x.from.brain} `) })) };
          }
          return extra;
        },
      };
    },
    async connections(name?: string) {
      const { r, c } = await choose(name);
      const { own: own, neighbors: neighbors } = await neighborhood(r, c.name, c.root);
      if (!own) throw new QueryError("invalid_parameter", `brain ${c.name} is not compiled: run flowbrain brains apply`);
      const involvesBrain = (x: { from: { brain: string }; toward: { brain: string } }) => x.from.brain === c.name || x.toward.brain === c.name;
      const global = await crossingsOf(r);
      const all = global.crossings.filter(involvesBrain);
      // Disputed calls that touch this brain: those leaving it and those that have it among their possible targets.
      const disputed = global.acrossBrains.filter((d) => d.brain === c.name || d.candidates.some((k) => k.startsWith(`${c.name}/`)));
      const ambiguous = registryCrossings([own, ...neighbors], (a, b) => (a === c.name || b === c.name) && r.connected(a, b), r.connections, r.internal, r.external).ambiguous;
      const summary = connectionsSummary(all, r.connections.filter(involvesBrain).filter((x) => r.connected(x.from.brain, x.toward.brain)));
      const off = r.brains.filter((x) => x.name !== c.name && !r.connected(c.name, x.name)).map((x) => x.name);
      // By packages: components a screen takes from a library of another brain and declared dependencies.
      const u = (await allOf(r)).uses();
      const pairs = new Map<string, { from: string; toward: string; packages: Set<string>; components: Set<string>; screens: Set<string>; example: string }>();
      const pair = (from: string, toward: string, ev: string) => pairs.get(`${from}\u0000${toward}`) ?? pairs.set(`${from}\u0000${toward}`, { from: from, toward: toward, packages: new Set(), components: new Set(), screens: new Set(), example: ev }).get(`${from}\u0000${toward}`)!;
      for (const x of u.dependencies) if (involvesBrain(x)) pair(`${x.from.brain}/${x.from.svc}`, `${x.toward.brain}/${x.toward.node}`, x.from.evidence).packages.add(x.toward.package);
      for (const x of u.components) {
        if (!involvesBrain(x)) continue;
        const owner = x.toward.component.slice(0, x.toward.component.indexOf(":component:"));
        const v = pair(`${x.from.brain}/${x.from.svc}`, `${x.toward.brain}/${owner}`, x.from.evidence);
        v.components.add(x.toward.component);
        x.from.screens.forEach((p) => v.screens.add(p));
      }
      const byPackage = [...pairs.values()].sort((a, b) => cmp(a.from + a.toward, b.from + b.toward)).map((v) => ({ from: v.from, toward: v.toward, packages: [...v.packages].sort(cmp), components: v.components.size, screens: v.screens.size, example: v.example }));
      return {
        brain: c.name,
        connectedTo: neighbors.map((v) => v.name),
        connections: summary,
        ...(byPackage.length ? { byPackages: byPackage } : {}),
        notices: [
          ...summary.filter((x) => x.declared && x.calls === 0).map((x) => `declared connection with no calls backing it: ${x.from} → ${x.toward}`),
          ...summary.filter((x) => !x.declared).map((x) => `probable, not confirmed (calls detected without a declared connection): ${x.from} → ${x.toward} (${x.calls}); flowbrain evidence says what to check to confirm it`),
          ...(ambiguous ? [`${ambiguous} calls match several endpoints of the same brain: they are not linked to any`] : []),
          ...(disputed.length ? [`${disputed.length} calls match endpoints of more than one brain and were not linked to any: declare which service each URL base goes to (flowbrain evidence lists them)`] : []),
          ...(off.length ? [`communication disabled with: ${off.join(", ")}`] : []),
        ],
      };
    },
  };
}
