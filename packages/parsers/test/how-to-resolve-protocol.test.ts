import { describe, expect, it } from "vitest";
import { HOW_TO_RESOLVE } from "@flowbrain/core";
import { legacyOutput } from "../src/legacy-extractor-keys.js";

/**
 * The guides that tell an agent how to write an extractor must use the current (English) protocol: sections, keys and
 * values that `legacyOutput` would leave alone. If one of them were still Spanish, `legacyOutput` would translate it.
 */
describe("HOW_TO_RESOLVE teaches the current extractor protocol", () => {
  const text = Object.values(HOW_TO_RESOLVE).join("\n");
  const snippets = [...text.matchAll(/(\w+): \[\{([^}]*)\}\]/g)].map((m) => ({ section: m[1]!, body: m[2]! }));

  it("finds the sections of the protocol it mentions", () => {
    expect(snippets.map((s) => s.section).sort()).toEqual(["effects", "invocations", "remove", "wraps"]);
  });

  it("uses only keys and sections that need no translation", () => {
    for (const { section, body } of snippets) {
      // `key: value` and bare `key` (optionally `key?`), outside the quoted values.
      const unquoted = body.replace(/"[^"]*"|\[[^\]]*\]/g, "0");
      const keys = [...unquoted.matchAll(/(\w+)\??\s*(?::|,|$)/g)].map((m) => m[1]!).filter((k) => k !== "0");
      expect(keys.length, section).toBeGreaterThan(1);
      const item = Object.fromEntries(keys.map((k) => [k, "x"]));
      expect(legacyOutput({ [section]: [item] }), section).toEqual({ [section]: [item] });
    }
  });

  it("uses only role, category and type values that need no translation", () => {
    for (const [section, key] of [["wraps", "role"], ["effects", "category"], ["remove", "type"]] as const) {
      const found = [...text.matchAll(new RegExp(`${key}: ([^,}]+)`, "g"))].flatMap((m) => [...m[1]!.matchAll(/"(\w+)"/g)].map((v) => v[1]!));
      expect(found.length, key).toBeGreaterThan(0);
      for (const v of found) expect(legacyOutput({ [section]: [{ [key]: v }] }), `${section}.${key}=${v}`).toEqual({ [section]: [{ [key]: v }] });
    }
  });
});
