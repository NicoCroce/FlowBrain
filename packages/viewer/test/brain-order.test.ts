import { describe, expect, it } from "vitest";
import { GRAPH3D_JS, BRAINS_ORDER_JS } from "../src/index.js";

const orderNoCrossings = new Function(`${BRAINS_ORDER_JS}; return orderNoCrossings;`)() as (nc: number, pairs: number[][]) => number[];

/** How many pairs of lines cross with this vertex assignment. */
function crossings(slot: number[], pairs: number[][]): number {
  const lines = [...new Set(pairs.map(([a, b]) => `${Math.min(a!, b!)}-${Math.max(a!, b!)}`))].map((k) => k.split("-").map(Number) as [number, number]);
  let n = 0;
  for (let i = 0; i < lines.length; i++) {
    const [p, q] = [slot[lines[i]![0]]!, slot[lines[i]![1]]!].sort((x, y) => x - y) as [number, number];
    for (let j = i + 1; j < lines.length; j++) {
      const r = slot[lines[j]![0]]!, s = slot[lines[j]![1]]!;
      if ([p, q].includes(r) || [p, q].includes(s)) continue;
      if ((p < r && r < q) !== (p < s && s < q)) n++;
    }
  }
  return n;
}
const repeat = (pair: number[], times: number) => Array.from({ length: times }, () => pair);

describe("brain order on the polygon", () => {
  it("with no lines, or fewer than four brains, it keeps the registry order", () => {
    expect(orderNoCrossings(6, [])).toEqual([0, 1, 2, 3, 4, 5]);
    expect(orderNoCrossings(3, [[0, 2], [1, 2]])).toEqual([0, 1, 2]);
  });

  it("it undoes the crossings of the registry order and keeps the brains that talk to each other together", () => {
    // Three fronts (0, 1, 2) and two APIs (3, 4), plus two loose brains (5, 6). In registry order the lines cross.
    const pairs = [...repeat([0, 3], 90), ...repeat([1, 4], 400), ...repeat([2, 4], 90)];
    const identity = [0, 1, 2, 3, 4, 5, 6];
    expect(crossings(identity, pairs)).toBeGreaterThan(0);
    const slot = orderNoCrossings(7, pairs);
    expect(slot[0]).toBe(0);
    expect([...slot].sort()).toEqual(identity);
    expect(crossings(slot, pairs)).toBe(0);
    const neighbors = (a: number, b: number) => [1, 6].includes(Math.abs(slot[a]! - slot[b]!));
    expect(neighbors(0, 3) && neighbors(1, 4) && neighbors(2, 4)).toBe(true);
  });

  it("if not every crossing can be avoided, it sacrifices the lines with the fewest calls", () => {
    // Four brains all connected to each other: a pair of diagonals always crosses; let them be the light ones.
    const pairs = [...repeat([0, 1], 50), ...repeat([2, 3], 50), ...repeat([0, 2], 50), ...repeat([1, 3], 50), ...repeat([0, 3], 1), ...repeat([1, 2], 1)];
    const slot = orderNoCrossings(4, pairs);
    const diagonal = (a: number, b: number) => Math.abs(slot[a]! - slot[b]!) === 2;
    expect(diagonal(0, 3) && diagonal(1, 2)).toBe(true);
  });

  it("it is deterministic and the 3D map carries it", () => {
    const pairs = [...repeat([0, 5], 3), ...repeat([1, 6], 2), ...repeat([2, 7], 1), ...repeat([3, 4], 4)];
    expect(orderNoCrossings(8, pairs)).toEqual(orderNoCrossings(8, pairs));
    expect(GRAPH3D_JS).toContain("function orderNoCrossings(");
    expect(GRAPH3D_JS).toContain("glowCrossing(e)");
    // End-to-end walk on choosing a feature, a screen or an endpoint.
    for (const piece of ["function computePath(", "function walkOf(", "pathE.has(e)"]) expect(GRAPH3D_JS).toContain(piece);
    // Node pop-up: switches on by hand the related nodes of a switched-off type.
    for (const piece of ["function relatedOf(", "S.shownIds[x.id] = true", "function actionIn("]) expect(GRAPH3D_JS).toContain(piece);
    expect(() => new Function(GRAPH3D_JS)).not.toThrow();
  });
});
