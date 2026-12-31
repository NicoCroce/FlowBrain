import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { index, readRepo } from "../src/index.js";
import { testSupport } from "../src/test-support.js";

const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));
async function repoWith(files: Record<string, string>) {
  const root = await mkdtemp(join(tmpdir(), "test-support-"));
  dirs.push(root);
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  return root;
}

const login = (extra = "") => `${extra}export default async function setup() { await fetch(\`\${process.env.API_URL}/login\`, { method: "POST" }); }\n`;

describe("code that only serves the tests", () => {
  it("a helper only the suite imports makes no call of the system either, and the index says it left it out", async () => {
    const call = (name: string) => `export async function ${name}() { await fetch(\`\${process.env.API_URL}/${name}\`, { method: "POST" }); }\n`;
    const root = await repoWith({
      "package.json": '{"name":"web"}',
      "tsconfig.json": "{}",
      "contract/vitest.contract.config.ts": "export default { test: { globalSetup: ['./contract/globalSetup.ts'] } };\n",
      "contract/globalSetup.ts": "import { session } from './session';\nexport default () => session();\n",
      "contract/session.ts": `import { token } from './lib/token';\n${call("session")}export const t = token;\n`,
      "contract/lib/token.ts": call("token"),
      // A job its own suite imports, and one the app shares with it: both are the system's.
      "jobs/bill.ts": call("bill"),
      "jobs/bill.check.ts": "import { it } from 'vitest';\nimport { bill } from './bill';\nit('bills', () => bill());\n",
      "shared/ping.ts": call("ping"),
      "shared/suite.ts": "import { it } from 'vitest';\nimport { ping } from './ping';\nit('pings', () => ping());\n",
      // A screen loaded with a dynamic import: the only import the index sees is its test's.
      "src/screens/Draft.tsx": call("draft"),
      "src/screens/all.test.tsx": "import { it } from 'vitest';\nimport { draft } from './Draft';\nit('drafts', () => draft());\n",
      "src/app.ts": "import { ping } from '../shared/ping';\nping();\n",
    });
    const brain = await mkdtemp(join(tmpdir(), "test-support-brain-"));
    dirs.push(brain);
    const text = JSON.stringify(await index(root, brain, { allowNewRepo: true }));
    const evidences = new Set([...text.matchAll(/"evidence":"[^":]+:([^"#]+)#L\d+"/g)].map((m) => m[1]!));
    expect([...evidences].filter((f) => f.startsWith("contract/"))).toEqual([]);
    expect(evidences).toContain("jobs/bill.ts");
    expect(evidences).toContain("shared/ping.ts");
    expect(evidences).toContain("src/screens/Draft.tsx");
    expect(text).toContain("only tests import the file that makes them: contract/lib/token.ts, contract/session.ts");
  });

  it("the setup of a contract suite makes no call of the system, whatever its folder is called; the app's own call stays", async () => {
    const root = await repoWith({
      "package.json": '{"name":"web"}',
      "contract/globalSetup.ts": login("import type { TestProject } from 'vitest/node';\n"),
      "contract/vitest.contract.config.ts": "export default { test: { globalSetup: ['./contract/warmUp.ts'], setupFiles: ['./contract/setup'] } };\n",
      "contract/warmUp.ts": login(),
      "contract/setup.ts": login(),
      "src/api.ts": login(),
    });
    const brain = await mkdtemp(join(tmpdir(), "test-support-brain-"));
    dirs.push(brain);
    const r = await index(root, brain, { allowNewRepo: true });
    expect(JSON.stringify(r)).toContain("src/api.ts#L1");
    const evidences = [...JSON.stringify(r).matchAll(/"evidence":"[^":]+:([^"#]+)#L\d+"/g)].map((m) => m[1]);
    expect(evidences.filter((f) => f!.startsWith("contract/"))).toEqual([]);
  });

  it("knows the runners of each language and does not take a build configuration or a product file for a test", async () => {
    const files = {
      "a/helper.py": "import pytest\n",
      "a/Base.java": "import org.junit.jupiter.api.Test;\n",
      "a/Base.cs": "using Xunit;\n",
      "a/Base.php": "<?php\nuse PHPUnit\\Framework\\TestCase;\n",
      "a/helper.go": 'package a\nimport (\n\t"testing"\n)\n',
      "a/pw.ts": "import { test } from '@playwright/test';\n",
      "vite.config.ts": "import { defineConfig } from 'vitest/config';\n",
      "src/testing.ts": "import { x } from './vitest';\n",
      "src/Load.go": 'package a\nimport "net/http"\n',
    };
    const repo = readRepo(await repoWith(files));
    expect([...testSupport(repo, Object.keys(files))].sort()).toEqual(["a/Base.cs", "a/Base.java", "a/Base.php", "a/helper.go", "a/helper.py", "a/pw.ts"]);
  });
});
