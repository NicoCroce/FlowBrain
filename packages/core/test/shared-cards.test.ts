import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { compile, CARDS_FORMAT, hydrateCards, readInputs, readCards, serializeCards, stringifyCanonical, type Card, type Step, type Walk } from "../src/index.js";

/**
 * H10 of audit D: `features.json` stores the walks as a shared DAG (format 2). A subtree that
 * many endpoints share goes once in the `steps` table and each walk references it with a range.
 */

/**
 * Walk as the engine builds it over a layered subgraph (`height` layers of `width` methods, each one calls all
 * those of the next layer): DFS with a memo per walk, what was already visited goes with `repeats: "before"`. `share` reuses the
 * step objects across walks (as they are after hydrating); otherwise each walk has its own (like the engine).
 */
function generator(width: number, height: number, share: boolean) {
  const cache = new Map<string, Step>();
  const step = (symbol: string, level: number, from: string | null, depth: number, repeats?: "before"): Step => {
    const p: Step = {
      symbol: symbol,
      evidence: `repo-x:src/${symbol.split(".")[0]}.ts#L${10 + level}`,
      layer: "logic",
      level: level,
      depth: depth,
      from: from,
      touches: level === height ? [{ verb: "reads_from", to: "table-pedidos", endpoint: null }] : [],
      ...(repeats ? { repeats: repeats } : {}),
    } as Step;
    if (!share) return p;
    const k = JSON.stringify(p);
    const previous = cache.get(k);
    if (previous) return previous;
    cache.set(k, p);
    return p;
  };
  return (ep: string): Walk => {
    const steps: Step[] = [];
    const seen = new Set<string>();
    const handler = `Ctrl${ep}.atender`;
    steps.push(step(handler, 0, null, 1));
    // Explicit stack: (layer, index, level, from).
    const stack: Array<[number, number, number, string]> = [];
    for (let i = width - 1; i >= 0; i--) stack.push([0, i, 1, handler]);
    while (stack.length) {
      const [c, i, level, from] = stack.pop()!;
      const s = `Svc${c}_${i}.hacer`;
      if (seen.has(s)) {
        steps.push(step(s, level, from, c + 2, "before"));
        continue;
      }
      seen.add(s);
      steps.push(step(s, level, from, c + 2));
      if (c + 1 < height) for (let j = width - 1; j >= 0; j--) stack.push([c + 1, j, level + 1, s]);
    }
    return { endpoint: ep, steps: steps };
  };
}

function cards(endpoints: number, width: number, height: number, share = false): Card[] {
  const rec = generator(width, height, share);
  const eps = Array.from({ length: endpoints }, (_, i) => `svc-x:GET:/r${i}`);
  return [
    {
      id: "feat-x",
      code: ["repo-x:src"],
      body: "# X\n",
      files: 1,
      implement: ["svc-x"],
      exposes: eps,
      uses: [],
      data: [],
      usesFeatures: [],
      usedBy: [],
      walks: eps.map((ep) => rec(ep)),
      domain: [],
      screens: [],
      tests: [],
      specs: [],
    },
  ];
}

const oldShape = (fs: Card[]) => stringifyCanonical({ features: fs, version: 1 });

describe("features.json as a shared DAG (H10)", () => {
  it("many endpoints over a shared subgraph: the file grows linearly and drops by more than an order of magnitude", () => {
    const f100 = cards(100, 10, 10);
    const old = Buffer.byteLength(oldShape(f100));
    const newSize100 = Buffer.byteLength(serializeCards(f100));
    const newSize200 = Buffer.byteLength(serializeCards(cards(200, 10, 10)));
    // 100 endpoints × 911 steps: about 34 MB in the old form, a few tens of KB in the new one.
    expect(f100[0]!.walks[0]!.steps.length).toBe(911);
    expect(newSize100 * 10).toBeLessThan(old);
    // Each additional endpoint adds only what is its own (its handler and the steps that hang from it, which have another `from`) and
    // ranges toward the shared subtree, not the subtree (~340 KB per endpoint in the old form): a loose limit of 5 KB.
    expect((newSize200 - newSize100) / 100).toBeLessThan(5 * 1024);
  });

  it("1000 endpoints × a 20×10 subgraph (before \"Invalid string length\") is serialized and comes back", () => {
    const fs = cards(1000, 20, 10, true);
    expect(fs[0]!.walks[0]!.steps.length).toBe(3621);
    const text = serializeCards(fs);
    // The old form would be 3.6 million steps (more than 1 GB of text); the new one, the table plus one range per endpoint.
    expect(Buffer.byteLength(text)).toBeLessThan(10 * 1024 * 1024);
    const returned = hydrateCards(JSON.parse(text));
    expect(returned[0]!.walks).toHaveLength(1000);
    expect(returned[0]!.walks[999]!.steps).toEqual(fs[0]!.walks[999]!.steps);
    // The shared steps are the same object: memory is not multiplied either.
    expect(returned[0]!.walks[0]!.steps[5]).toBe(returned[0]!.walks[999]!.steps[5]);
    // Building 3.6 million steps takes a few seconds; with the whole suite in parallel, more.
  }, 60_000);

  it("round trip: hydrating what was written gives exactly the same cards (also with the fixture's compile)", async () => {
    const fs = cards(30, 4, 3);
    expect(hydrateCards(JSON.parse(serializeCards(fs)))).toEqual(JSON.parse(oldShape(fs)).features);

    const base = await readInputs(resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/checkout"));
    const pages = base.pages.map((p) =>
      p.path === "product/feat-checkout.md" ? { ...p, content: p.content.replace("verified: 2026-11-15\n", "verified: 2026-11-15\ncode:\n  - repo-shop:apps\n") } : p,
    );
    const { features: features, generated: generated } = compile({ ...base, pages: pages });
    const text = generated["_build/features.json"]!;
    expect(JSON.parse(text).version).toBe(CARDS_FORMAT);
    expect(hydrateCards(JSON.parse(text))).toEqual(JSON.parse(oldShape(features)).features);
  });

  it("a format 1 features.json (whole walks) is still read", async () => {
    const fs = cards(3, 3, 2);
    const dir = await mkdtemp(join(tmpdir(), "fichas-"));
    try {
      await mkdir(join(dir, "_build"));
      await writeFile(join(dir, "_build/features.json"), oldShape(fs));
      expect(await readCards(dir)).toEqual(JSON.parse(oldShape(fs)).features);
      await rm(join(dir, "_build/features.json"));
      expect(await readCards(dir)).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("a newer format or a broken reference gives an error that says what to do", () => {
    expect(() => hydrateCards({ version: CARDS_FORMAT + 1, features: [], steps: [] })).toThrow(/newer FlowBrain.*update FlowBrain.*flowbrain compile/);
    const broken = JSON.parse(serializeCards(cards(2, 2, 2)));
    broken.features[0].walks[0].steps = "0-999";
    expect(() => hydrateCards(broken)).toThrow(/step table.*flowbrain compile/);
    expect(() => hydrateCards({ version: 2 })).toThrow(/expected shape/);
  });
});
