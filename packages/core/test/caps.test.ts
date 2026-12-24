import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { toPosix } from "../src/paths.js";

/**
 * Cap blocklist (dec. 264). FlowBrain shows everything it understands: a numeric cap that cuts a
 * walk, a list or a scope without saying so is a bug, not an optimization. This test searches `core`, `mcp` and
 * `parsers` for the typical shapes of a cap (`.slice(0, N)`, a constant `MAX_*`/`CAP_*`/`LIMIT_*`/`DEPTH`,
 * `lap < N`, `cap || N`…) and compares how many there are per file with the list below, where each one is justified:
 * what it cuts and how it warns (a total, `truncated`, «… N more», a notice in `coverage`) or why it cuts nothing.
 *
 * If this test fails because you added a cap: remove it, or make it leave a mark that reaches the answer (and fidelity
 * if it cuts relations), and add it here with its reason. If it fails because you removed one: lower the number.
 */
const ALLOWED: Record<string, { howMany: number; reason: string }> = {
  // ---- core
  "packages/core/src/compile.ts": { howMany: 1, reason: "fingerprint of the `graph.json` entries (16 characters of the sha256, dec. 292)" },
  "packages/core/src/engine/brains.ts": { howMany: 3, reason: "hints from other brains (3 nodes, with `matches` = total); examples of a connection (3, with `calls` = total); BACK_LIMITS is Infinity" },
  "packages/core/src/engine/coverage.ts": { howMany: 5, reason: "text of a malformed control in an error (120 characters); coverage examples with their total next to them (dispatch, unclassified effects, tables without columns, handlers with totalHandlers)" },
  "packages/core/src/engine/code.ts": { howMany: 11, reason: "`depth < 1` validation of walk and who_calls (2: lower bound of a parameter, cuts nothing; it used to be called `prof` and the pattern did not see it); short commit (12 characters); suggestions in \"does not exist\" errors (8/6/6); examples of test cases (with `cases`); calls per endpoint 8 (with `more`); `limit` groups 20 (parameter, with `omittedGroups`); endpoints without a method 5 (with `total`); missing declarations 10 (with `total` and `inIndex`)" },
  "packages/core/src/engine/fidelity.ts": { howMany: 18, reason: "START_DEPTH 2: how deep a file that starts the app can be (it classifies, it cuts nothing); lines and examples of each gap (with \"and N more\" or \"…\" and the count); files listed by `limit` (parameter, with the totals)" },
  "packages/core/src/engine/tools.ts": { howMany: 3, reason: "find_node `limit` 10 (parameter, with `total` and `omittedSymbols`); walk_graph `depth` 1 by default (parameter, no maximum) and its validation" },
  "packages/core/src/engine/prompt.ts": { howMany: 3, reason: "the hook traces 3 paths and 5 nodes per message; the remaining ones are named in one line (\"N more mentioned not traced here\"); 5 candidates by words, with the total in their title" },
  "packages/core/src/engine/words.ts": { howMany: 3, reason: "the root two words share (their first 5 letters, twice); 5 similar words suggested per word that appears nowhere (a suggestion, not a result)" },
  "packages/core/src/fine.ts": { howMany: 1, reason: "LIMITS_ENDPOINT is Infinity (dec. 264)" },
  "packages/core/src/features.ts": { howMany: 4, reason: "CARD_LIMITS, SCREEN_LIMITS and AGENT_LIMITS are Infinity; 6 candidates named in the dispatch notice, with \"…\" and `candidates` = total" },
  "packages/core/src/git.ts": { howMany: 1, reason: "a commit hash (40 characters)" },
  "packages/core/src/registry.ts": { howMany: 1, reason: "MAX_BRAINS: registry validation, with an explicit error" },
  "packages/core/src/traceability.ts": { howMany: 1, reason: "suggestions in the \"could not resolve the node\" error (6)" },
  "packages/core/src/verify.ts": { howMany: 1, reason: "an ISO date (10 characters)" },
  // ---- parsers (all of them trim texts for a name, a reason or evidence, not lists or walks, except those marked)
  "packages/parsers/src/test-cases.ts": { howMany: 2, reason: "name of a test case and of its group (200 characters)" },
  "packages/parsers/src/effects.ts": { howMany: 2, reason: "the package name of a module (`@scope/x`, `org.x.y`): parts of a name" },
  "packages/parsers/src/wrappers.ts": { howMany: 3, reason: "parenthesis depth when reading a call (`--depth < 0` closes; it was `--prof` before the rename and the pattern did not see it); where to look to see whether a generic middleware is a session one (4,000 characters of the file) and the name of an anonymous function (200)" },
  "packages/parsers/src/orm-schema.ts": { howMany: 1, reason: "text of an evidence (80 characters)" },
  "packages/parsers/src/schema-parser.ts": { howMany: 4, reason: "where to look for the header of a dump and of models a tool generated (4,000 characters of the file, twice); parenthesis depth when reading a CREATE TABLE (`level < 0` closes) and text of an evidence" },
  "packages/parsers/src/extractors.ts": { howMany: 5, reason: "texts of errors and of an extractor's rejection reasons (the rejection count goes whole)" },
  "packages/parsers/src/indexing.ts": { howMany: 2, reason: "MAX_ENDPOINTS_INFRA: endpoints listed per infrastructure path, with `endpointsTotal`; text of a reason (120 characters)" },
  "packages/parsers/src/infra-common.ts": { howMany: 1, reason: "text of an infrastructure detail (117 characters + \"…\")" },
  "packages/parsers/src/php-parser.ts": { howMany: 3, reason: "text of the receiver of an unresolved call (60 characters); 6 candidates named in that unresolved call (the gap stays the same); `depth < 4` when following the classes that extend an implementation of an interface (it existed before the English rename as `prof < 4`, but the pattern did not see that name)" },
  "packages/parsers/src/repo.ts": { howMany: 3, reason: "MAX_BYTES_CODE/MAX_BYTES_DATA: files that are not parsed; the full list goes to `_build/listing` and `coverage.unreadFiles`; 5 examples per notice with \"… (N more)\" (dec. 268)" },
  "packages/parsers/src/types.ts": { howMany: 1, reason: "the package name of a `@scope/x` module" },
  "packages/parsers/src/ts-contracts.ts": { howMany: 2, reason: "recursion guards when following the constants a request is read from (`depth < 3`) and the chain a procedure is built with (`depth < 5`): past them the side stays unread and says so" },
  "packages/parsers/src/ts-parser.ts": { howMany: 14, reason: "steps to follow a constant and a type alias up to the table names (3: past that the query is listed as unread, with its line); texts of calls, receivers and evidence (60 to 80 characters); 5 recursion guards when resolving a re-exported declaration, an alias, a wrapped call and a schedule object (`depth < 2|3|4`; they were `prof` before the rename and the pattern did not see them: not new caps)" },
};

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FOLDERS = ["packages/core/src", "packages/mcp/src", "packages/parsers/src"];
const PATTERNS = [
  /\.slice\(0,\s*\d+\)/g,
  /\b(?:const|let|var)\s+[A-Z_]*(?:CAP(?!A\b)|TOPE|MAX|LIMIT|LIMITE?|DEPTH|PROFUNDIDAD|HOPS|SALTOS|LAPS|VUELTAS|ATTEMPTS|INTENTOS)[A-Z_]*\s*(?::[^=\n]+)?=\s*[\d{]/g,
  /\b(?:lap|attempt|hop|level|depth|levels\.length|seen\.size|visited\.size|vuelta|intento|salto|nivel|profundidad|niveles\.length|vistos\.size|visitados\.size)\s*<=?\s*\d+/g,
  /\b(?:cap|limit|depth|tope|limite|profundidad)\s*(?:\|\||\?\?)\s*\d+/gi,
];

function files(dir: string): string[] {
  return readdirSync(dir)
    .sort()
    .flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? files(p) : p.endsWith(".ts") ? [p] : [];
    });
}

/** Each occurrence, with its line, per file (relative to the repo root). */
export function capsInCode(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const c of FOLDERS) {
    for (const a of files(join(ROOT, c))) {
      const lines = readFileSync(a, "utf8").split("\n");
      lines.forEach((l, i) => {
        // Comments cut nothing.
        if (/^\s*(\/\/|\*|\/\*)/.test(l)) return;
        for (const p of PATTERNS) for (const m of l.matchAll(p)) {
          const k = toPosix(relative(ROOT, a));
          (out.get(k) ?? out.set(k, []).get(k)!).push(`L${i + 1}: ${m[0]}`);
        }
      });
    }
  }
  return out;
}

describe("cap blocklist (dec. 264)", () => {
  it("no new numeric cap without being in the list, with its reason and its notice", () => {
    const has = capsInCode();
    const problems: string[] = [];
    for (const [file, xs] of has) {
      const allowed = ALLOWED[file]?.howMany ?? 0;
      if (xs.length > allowed) problems.push(`${file}: ${xs.length} (allowed ${allowed})\n    ${xs.join("\n    ")}`);
      if (xs.length < allowed) problems.push(`${file}: ${xs.length}, the list says ${allowed}: lower the number`);
    }
    for (const file of Object.keys(ALLOWED)) if (!has.has(file)) problems.push(`${file}: no longer has caps, remove it from the list`);
    expect(problems, problems.join("\n")).toEqual([]);
  });

  it("the seven silent caps of the audit do not come back", () => {
    const read = (a: string) => readFileSync(join(ROOT, a), "utf8");
    expect(read("packages/core/src/fine.ts")).not.toMatch(/pasos:\s*200|nivel:\s*12\b|steps:\s*200|level:\s*12\b/);
    expect(read("packages/core/src/impact.ts")).not.toMatch(/tope \|\| 8|cap \|\| 8/);
    expect(read("packages/mcp/src/multi.ts")).not.toMatch(/SALTOS\s*=|HOPS\s*=/);
    expect(read("packages/core/src/engine/code.ts")).not.toMatch(/(?:vistos|visited)\.size < (3000|5000)/);
    expect(read("packages/core/src/screens.ts")).not.toMatch(/(?:PROFUNDIDAD|DEPTH)\s*=/);
    expect(read("packages/parsers/src/ts-parser.ts")).not.toMatch(/(?:vuelta|lap) < 3\b/);
    expect(read("packages/core/src/traceability.ts")).not.toMatch(/endpoints\.slice\(0, 30\)/);
  });
});
