import { cp, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { normalizeEol } from "@flowbrain/core";
import { baseParser, infraParser, openapiParser, phpParser, readRepo, tsParser, type Extraction } from "../src/index.js";
import { readText } from "../src/read-text.js";
import { tsRoot } from "../src/ts-paths.js";

/**
 * Issue #1: a Windows checkout brings `\r\n` line endings and native paths with `\`. The first test indexes the same
 * fixtures with LF and with CRLF and requires the same extraction; the second one exercises the path comparisons with
 * `platform: "win32"` (it runs on any OS).
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FIXTURES = ["repos/shop", "languages/python", "languages/php", "languages/go", "languages/ruby", "languages/java", "infra/kubernetes", "infra/terraform", "infra/serverless", "phase4/django", "dispatch/python-handlers"];
const TEXT = /\.(ts|tsx|js|jsx|mjs|py|php|go|rb|java|kt|cs|ya?ml|json|tf|prisma|sql|proto|toml|txt|md|env|tpl|gradle|kts)$|(^|\/)(Dockerfile|Makefile)[^/]*$/;

const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

async function toCrlf(dir: string): Promise<number> {
  let n = 0;
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) n += await toCrlf(p);
    else if (TEXT.test(e.name)) {
      const t = await readFile(p, "utf8");
      await writeFile(p, t.replace(/\r?\n/g, "\r\n"));
      n++;
    }
  }
  return n;
}

const all = async (repoDir: string) => {
  const repo = readRepo(repoDir);
  const out: Record<string, Extraction> = {};
  for (const p of [tsParser, phpParser, baseParser, infraParser, openapiParser]) if (p.detect(repo)) out[p.name] = (await p.extract(repo)) as Extraction;
  return out;
};

describe("CRLF line endings", () => {
  it("normalizeEol turns CRLF and lone CR into LF without doubling lines", () => {
    expect(normalizeEol("a\r\nb\rc\n")).toBe("a\nb\nc\n");
  });

  it("extracts the same symbols, calls, lines and infrastructure from LF and CRLF copies of the fixtures", async () => {
    const lf = await mkdtemp(join(tmpdir(), "flowbrain-lf-"));
    const crlf = await mkdtemp(join(tmpdir(), "flowbrain-crlf-"));
    dirs.push(lf, crlf);
    for (const f of FIXTURES) {
      await cp(join(ROOT, "fixtures", f), join(lf, f), { recursive: true });
      await cp(join(ROOT, "fixtures", f), join(crlf, f), { recursive: true });
    }
    expect(await toCrlf(crlf)).toBeGreaterThan(20);
    let compared = 0;
    for (const f of FIXTURES) {
      const a = await all(join(lf, f));
      const b = await all(join(crlf, f));
      expect(Object.keys(b), f).toEqual(Object.keys(a));
      for (const k of Object.keys(a)) {
        expect(JSON.stringify(b[k]), `${f} / ${k}`).toBe(JSON.stringify(a[k]));
        expect(JSON.stringify(b[k]), `${f} / ${k}: a \\r leaked into the output`).not.toContain("\\r");
        compared++;
      }
    }
    expect(compared).toBeGreaterThan(FIXTURES.length);
    // Something was really extracted (a vacuous equality would hide a reader that drops every file).
    const shop = await all(join(crlf, "repos/shop"));
    expect(shop["ts-parser"]?.files.some((x) => (x.symbols?.length ?? 0) > 0)).toBe(true);
  });

  it("reads Dockerfile, compose and env lines without a trailing \\r", async () => {
    const d = await mkdtemp(join(tmpdir(), "flowbrain-infra-crlf-"));
    dirs.push(d);
    await writeFile(join(d, "Dockerfile"), "FROM node:20\r\nENV PORT=3000\r\nEXPOSE 3000\r\nCMD [\"node\", \"server.js\"]\r\n");
    await writeFile(join(d, "docker-compose.yml"), "services:\r\n  api:\r\n    build: .\r\n    ports:\r\n      - \"3000:3000\"\r\n    environment:\r\n      - DATABASE_URL=postgres://db/app\r\n  db:\r\n    image: postgres:16\r\n");
    const x = await all(d);
    const text = JSON.stringify(x["infra-parser"]);
    expect(text).not.toContain("\\r");
    expect(text).toContain("postgres");
  });

  it("readText gives LF text", async () => {
    const d = await mkdtemp(join(tmpdir(), "flowbrain-eol-"));
    dirs.push(d);
    await writeFile(join(d, "a.txt"), "x\r\ny\r\n");
    expect(readText(join(d, "a.txt"))).toBe("x\ny\n");
  });
});

describe("Windows paths (platform win32)", () => {
  const win = tsRoot("C:\\work\\myrepo", "win32");

  it("keeps a TypeScript path inside the repo even though the root uses backslashes", () => {
    expect(win.rootTs).toBe("C:/work/myrepo");
    expect(win.within("C:/work/myrepo/src/index.ts")).toBe(true);
    expect(win.within("C:\\work\\myrepo\\src\\index.ts")).toBe(true);
  });

  it("ignores the drive letter case that TypeScript keeps from how the cwd was obtained", () => {
    expect(win.within("c:/work/myrepo/src/index.ts")).toBe(true);
    expect(win.withinOrEqual("c:/work/MyRepo")).toBe(true);
  });

  it("rejects siblings, parents and the root itself, and node_modules stays out by name", () => {
    expect(win.within("C:/work/myrepo-other/src/a.ts")).toBe(false);
    expect(win.within("C:/work")).toBe(false);
    expect(win.within("C:/work/myrepo")).toBe(false);
    expect(win.withinOrEqual("C:/work/myrepo")).toBe(true);
    expect(win.within("D:/work/myrepo/src/a.ts")).toBe(false);
  });

  it("gives repo-relative paths with `/` from either separator", () => {
    expect(win.relative("C:/work/myrepo/src/a/b.ts")).toBe("src/a/b.ts");
    expect(win.relative("c:\\work\\myrepo\\src\\a\\b.ts")).toBe("src/a/b.ts");
  });

  it("compares as POSIX does outside Windows: exact case, `/` only", () => {
    const posix = tsRoot("/work/myrepo", "linux");
    expect(posix.within("/work/myrepo/src/a.ts")).toBe(true);
    expect(posix.within("/work/MyRepo/src/a.ts")).toBe(false);
    expect(posix.relative("/work/myrepo/src/a.ts")).toBe("src/a.ts");
  });
});
