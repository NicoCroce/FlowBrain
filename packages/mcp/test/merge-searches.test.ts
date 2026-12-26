import { describe, expect, it } from "vitest";
import { mergeSearches } from "../src/server.js";

type Found = Parameters<typeof mergeSearches>[0][number]["r"];
const found = (over: object) => ({ query: { limit: 10, projection: "summary", text: "licencia", types: [] }, tool: "find_node", nodes: [], total: 0, ...over }) as unknown as Found;

describe("a search across several brains", () => {
  it("brings the words of each brain, saying whose they are (dec. 406)", () => {
    const word = (means: string) => ({ concepts: [{ name: "Licencia", means }] });
    const r = mergeSearches([{ brain: "app", r: found({}) }, { brain: "server", r: found(word("a leave")) }, { brain: "other", r: found(word("a permit")) }]);
    expect(r["concepts"]).toEqual([{ name: "Licencia", means: "a leave", brain: "server" }, { name: "Licencia", means: "a permit", brain: "other" }]);
    expect(mergeSearches([{ brain: "app", r: found(word("a leave")) }, { brain: "server", r: found({}) }])["concepts"]).toHaveLength(1);
    expect(mergeSearches([{ brain: "app", r: found({}) }, { brain: "server", r: found({}) }])).not.toHaveProperty("concepts");
  });
});
