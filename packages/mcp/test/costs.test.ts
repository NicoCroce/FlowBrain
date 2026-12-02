import { describe, expect, it } from "vitest";
import { textsOf } from "../src/multi.js";

/** H9 (dec. 303): knowing whether an id appears in the response is a lookup in a Set, with the same result as the old `includes`. */
describe("cost per query", () => {
  it("the texts of a response: values and keys, at any depth", () => {
    const r = { piece: "table-a", technical: [{ id: "svc-x:GET:/a", type: "endpoint" }], nested: { "svc-y:POST:/b": { n: 1, list: [["pantalla-z"]] } }, nullable: null };
    const t = textsOf(r);
    for (const id of ["table-a", "svc-x:GET:/a", "svc-y:POST:/b", "pantalla-z", "endpoint"]) {
      expect(t.has(id), id).toBe(true);
      // The same as the `includes` over the JSON used to answer.
      expect(JSON.stringify(r).includes(JSON.stringify(id)), id).toBe(true);
    }
    expect(t.has("svc-x")).toBe(false);
    expect(JSON.stringify(r).includes(JSON.stringify("svc-x"))).toBe(false);
  });

  it("a huge response is walked without recursion and only once", () => {
    const ids = Array.from({ length: 200_000 }, (_, i) => `svc-x:GET:/r${i}`);
    let deep: unknown = { end: "down" };
    for (let i = 0; i < 50_000; i++) deep = [deep];
    const t0 = performance.now();
    const t = textsOf({ ids, deep: deep });
    const ms = performance.now() - t0;
    expect(t.has("svc-x:GET:/r199999")).toBe(true);
    expect(t.has("down")).toBe(true);
    expect(ms).toBeLessThan(5_000);
  });
});
