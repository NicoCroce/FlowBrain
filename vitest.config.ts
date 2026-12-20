import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { defineConfig } from "vitest/config";

// A misplaced `tsc` output (src/**/*.js, ignored by git) must not be what is tested: an import of "./x.js" is always "./x.ts".
const sourcesFirst = {
  name: "sources-first",
  enforce: "pre" as const,
  resolveId(id: string, from?: string) {
    if (!from || !/^\.{1,2}\/.*\.js$/.test(id) || from.includes("node_modules")) return null;
    const ts = resolve(dirname(from), id.replace(/\.js$/, ".ts"));
    return existsSync(ts) ? ts : null;
  },
};

// Many tests run git and index whole projects: with the machine busy (the CI's Windows, or another run at the same time), the
// 5 s of the default fail a test that has nothing wrong. One that hangs still fails.
export default defineConfig({ plugins: [sourcesFirst], test: { include: ["packages/*/test/**/*.test.ts"], setupFiles: ["./vitest.setup.ts"], testTimeout: 30_000 } });
