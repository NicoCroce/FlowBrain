import { describe, expect, it } from "vitest";
import { extractionExternals } from "../src/index.js";

describe("externals of the extraction", () => {
  it("the same provider from two repos is one node, with the calls, configuration and services of both", () => {
    const ext = (repo: string, svc: string, env: string[], evidence: string, classified = true) =>
      JSON.stringify({ repo, externals: [{ id: "ext-redis-ioredis", name: "Redis · ioredis", category: "cache", dependency: "ioredis", env, classified: classified, page: false, from: [svc], uses: [{ evidence: evidence, call: "redis.get" }] }] });
    const r = extractionExternals([ext("repo-a", "svc-a", ["REDIS_URL"], "repo-a:src/c.ts#L4"), ext("repo-b", "svc-b", ["REDIS_PASSWORD", "REDIS_URL"], "repo-b:src/d.ts#L9", false), "no es json"]);
    expect(r).toEqual([
      {
        id: "ext-redis-ioredis", name: "Redis · ioredis", category: "cache", dependency: "ioredis", classified: false, page: false,
        env: ["REDIS_PASSWORD", "REDIS_URL"],
        from: [{ repo: "repo-a", svc: "svc-a" }, { repo: "repo-b", svc: "svc-b" }],
        uses: [{ evidence: "repo-a:src/c.ts#L4", call: "redis.get" }, { evidence: "repo-b:src/d.ts#L9", call: "redis.get" }],
      },
    ]);
  });

  it("discards ids that do not belong to an external", () => {
    expect(extractionExternals([JSON.stringify({ repo: "r", externals: [{ id: "svc-x", name: "x", category: "mail", dependency: "x", classified: true, page: false, from: [], uses: [] }] })])).toEqual([]);
  });
});
