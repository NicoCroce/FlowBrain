import { defineConfig } from "vitest/config";

// Many tests run git and index whole projects: with the machine busy (the CI's Windows, or another run at the same time), the
// 5 s of the default fail a test that has nothing wrong. One that hangs still fails.
export default defineConfig({ test: { include: ["packages/*/test/**/*.test.ts"], setupFiles: ["./vitest.setup.ts"], testTimeout: 30_000 } });
