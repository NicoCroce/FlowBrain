import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execute } from "../src/main.js";

/**
 * End to end: a repo with a URL with credentials and a token in the query string, and a GitHub token written in
 * the path of a call. Neither the index (`_build/`) nor the viewer (`flowbrain.html`) carry them in the clear, and a notice is left.
 */
// Built in pieces: this file has no literal secret.
const KEY = "hunter" + "22xyz";
const TOKEN_QUERY = "Zx9Yw8" + "Vu7Ts6Qr5";
const GHP = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";

let dir: string, reg: string;
const w = async (path: string, lines: string[]) => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), lines.join("\n") + "\n");
};

async function all(d: string): Promise<string[]> {
  const out: string[] = [];
  for (const n of await readdir(d).catch(() => [] as string[])) {
    const p = join(d, n);
    if ((await stat(p)).isDirectory()) out.push(...(await all(p)));
    else out.push(p);
  }
  return out;
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-secretos-"));
  reg = join(dir, "registro");
  await mkdir(reg, { recursive: true });
  await w("repos/shop/package.json", ['{ "name": "shop", "dependencies": { "react": "19" } }']);
  await w("repos/shop/src/api.ts", [
    "export async function cobrar(): Promise<unknown> {",
    `  const r = await fetch("https://bob:${KEY}@api.pagos.example.com/v1/cobros?api_key=${TOKEN_QUERY}&page=2", { method: "POST" });`,
    "  return r.json();",
    "}",
    "export async function avisar(): Promise<void> {",
    `  await fetch("https://hooks.example.com/t/${GHP}", { method: "POST" });`,
    "}",
  ]);
  await writeFile(join(reg, "flowbrain.yaml"), ["version: 1", "brains:", "  - name: shop", "    repos: [{ path: ../repos/shop }]", ""].join("\n"));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

describe("secrets in the index and in the viewer", () => {
  it("brains apply writes no secret in the clear and warns on stderr how many it masked, without the value", async () => {
    const r = await execute(["brains", "apply", "--root", reg], {}, dir);
    expect(r.code).toBe(0);
    const written = await all(join(reg, "shop"));
    // Native paths: compare with forward slashes so it also holds on Windows.
    const build = written.filter((p) => p.replace(/\\/g, "/").includes("/_build/") && p.endsWith(".json"));
    expect(build.length).toBeGreaterThan(0);
    const html = await readFile(join(reg, "flowbrain.html"), "utf8");
    for (const text of [...(await Promise.all(written.map((p) => readFile(p, "utf8")))), html, r.stdout, r.stderr]) {
      expect(text).not.toContain(KEY);
      expect(text).not.toContain(TOKEN_QUERY);
      expect(text).not.toContain(GHP);
    }
    // The URL with credentials is stored clean (scheme, host and path) and the token in the path is masked.
    const extraction = await readFile(join(reg, "shop/_build/extraction/repo-shop.json"), "utf8");
    expect(extraction).toContain("api.pagos.example.com");
    expect(extraction).toContain("[secreto oculto: token_github]");
    // The notice: on stderr and in the repo listing (coverage reads it).
    expect(r.stderr).toMatch(/possible secrets? hidden in .*_build\/.*\(.*token_github.*\)/);
    const listing = JSON.parse(await readFile(join(reg, "shop/_build/listing/repo-shop.json"), "utf8")) as { notices: string[] };
    expect(listing.notices.some((a) => /possible secrets? hidden in/.test(a))).toBe(true);
    const cov = JSON.parse((await execute(["coverage", "--root", join(reg, "shop")], {}, dir)).stdout) as { notices: string[] };
    expect(cov.notices.some((a) => /possible secrets? hidden in/.test(a))).toBe(true);
  });

  it("flowbrain index sends the notice to stderr", async () => {
    const r = await execute(["index", join(dir, "repos/shop"), "--root", join(reg, "shop")], {}, dir);
    expect(r.code).toBe(0);
    expect(r.stderr).toMatch(/possible secrets? hidden in/);
    expect(r.stderr + r.stdout).not.toContain(GHP);
  });

  it("a secret written by hand in a page does not reach the viewer either: it is masked and reported", async () => {
    const AWS = "AKIA" + "IOSFODNN7EXAMPLE";
    const page = join(reg, "shop/technology/svc-shop.md");
    const text = await readFile(page, "utf8");
    // In the frontmatter summary, which the viewer shows.
    await writeFile(page, text.replace(/^summary: .*$/m, `summary: "Atiende la shop. Clave ${AWS}"`));
    expect(await readFile(page, "utf8")).toContain(AWS);
    await execute(["compile", "--root", join(reg, "shop")], {}, dir);
    const r = await execute(["brains", "viewer", "--root", reg], {}, dir);
    expect(r.code).toBe(0);
    const html = await readFile(join(reg, "flowbrain.html"), "utf8");
    expect(html).not.toContain(AWS);
    expect(html).toContain("[secreto oculto: aws_key]");
    expect(await readFile(join(reg, "shop/_build/viewer.html"), "utf8")).not.toContain(AWS);
    expect(r.stderr).toMatch(/possible secrets? hidden in flowbrain\.html \(aws_key\)/);
    expect(r.stderr).not.toContain(AWS);
  });
});
