import { describe, expect, it } from "vitest";
import {
  compare,
  runBench,
  BENCH_DIR,
  benchGolden,
  readGolden,
  readBaseline,
  readTruth,
  baselineOf,
  normalizeRelation,
  precision,
  recall,
  regressions,
  benchStacks,
  markdownTable,
  TYPES,
  type Asserted,
  type Truth,
} from "../src/index.js";
import { join } from "node:path";

/** The known-truth bench (dec. 291) and the end-to-end golden (dec. 297). */
// Indexing every stack takes more than the default 5 s on the Windows runners of CI.
const SLOW = 60_000;

describe("banco de verdad conocida", () => {
  it("covers the stacks that phase 4 asks for and each truth is valid", async () => {
    const stacks = await benchStacks();
    expect(stacks).toEqual(expect.arrayContaining(["express", "nestjs", "front-back", "laravel", "fastapi", "go", "spring", "aspnet", "rails"]));
    for (const s of stacks) {
      const v = await readTruth(join(BENCH_DIR, s));
      expect(v.no.length, `${s}: relaciones que no existen`).toBeGreaterThanOrEqual(5);
      expect(v.pitfalls.length, `${s}: pitfalls`).toBeGreaterThan(0);
    }
  });

  it("no number drops against the baseline saved in the repo", async () => {
    const base = await readBaseline();
    expect(base, "missing fixtures/bench/baseline.json: pnpm bench --update").not.toBeNull();
    const rs = await runBench();
    expect(regressions(base!, rs)).toEqual([]);
    // The baseline is exactly this run: if something improved, it must be saved (so it cannot go back without being
    // noticed).
    expect(baselineOf(rs)).toEqual(base);
  }, SLOW);

  it("end-to-end golden: what the MCP answers for each stack is what is saved", async () => {
    for (const g of await benchGolden()) {
      const saved = await readGolden(g.dir);
      expect(saved, `${g.stack}: missing golden-mcp.json (pnpm bench --golden)`).not.toBeNull();
      expect(JSON.parse(JSON.stringify(g.responses)), `${g.stack}: cambió una respuesta del MCP; si es a propósito, pnpm bench --golden`).toEqual(saved);
    }
  }, SLOW);
});

describe("how it is measured", () => {
  const truth = (x: Partial<Truth>): Truth => ({ stack: "x", description: "x", repos: [{ id: "api", svc: "api" }], tables: [], pitfalls: [], endpoint: [], entry: [], handler: [], call: [], on_failure: [], access: [], column: [], http: [], wrapper: [], endpoint_table: [], no: [], ...x });
  const asserted = (x: Partial<Record<(typeof TYPES)[number], string[]>>): Asserted => Object.fromEntries(TYPES.map((t) => [t, new Set((x[t] ?? []).map((y) => normalizeRelation(t, y)))])) as Asserted;

  it("precision, recall and relations that do not exist", () => {
    const v = truth({ endpoint: ["GET /a/{id}", "POST /a"], no: ["endpoint: GET /{id}"] });
    const r = compare(v, asserted({ endpoint: ["GET /a/:x", "GET /{id}"] }), "base");
    expect(r.types.endpoint).toMatchObject({ tp: 1, fp: 1, fn: 1 });
    expect(precision(r.types.endpoint)).toBe(0.5);
    expect(recall(r.types.endpoint)).toBe(0.5);
    expect(r.assertedNegatives).toEqual(["endpoint: GET /{id}"]);
  });

  it("normalizes what each framework writes differently, without losing what matters", () => {
    expect(normalizeRelation("endpoint", "GET /api/Bookings/{id}/")).toBe("GET /api/bookings/{}");
    expect(normalizeRelation("entry", "QUEUE /emails/SendEmail")).toBe("QUEUE /emails");
    expect(normalizeRelation("wrapper", "POST /x -> auth:sanctum:guard")).toBe("POST /x -> auth:guard");
    expect(normalizeRelation("wrapper", "GET /x -> passport.authenticate('jwt'):guard")).toBe("GET /x -> passport.authenticate:guard");
  });

  it("a regression is detected: precision drops, recall drops or a false positive appears where there was none", () => {
    const v = truth({ call: ["a -> b", "a -> c"] });
    const before = [compare(v, asserted({ call: ["a -> b", "a -> c"] }), "base")];
    const worst = [compare(v, asserted({ call: ["a -> b", "a -> z"] }), "base")];
    expect(regressions(baselineOf(before), before)).toEqual([]);
    expect(regressions(baselineOf(before), worst)).toEqual(["x · base · call: precision 1.00 → 0.50", "x · base · call: recall 1.00 → 0.50"]);
    const empty = [compare(truth({}), asserted({}), "base")];
    expect(regressions(baselineOf(empty), [compare(truth({}), asserted({ http: ["a -> GET /x"] }), "base")])).toEqual(["x · base · http: 1 false positive(s) where there were none"]);
  });

  it("the README table comes out as-is from the run", () => {
    const r = compare(truth({ endpoint: ["GET /a"] }), asserted({ endpoint: ["GET /a"] }), "base");
    expect(markdownTable([r], "base")).toBe("| Stack | endpoint |\n|---|---|\n| x | 1.00 / 1.00 |\n| **All** | **1.00 / 1.00** |");
  });
});
