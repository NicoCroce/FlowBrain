// Bundles the CLI (and with it core, engine, parsers, indexer, hooks and MCP) into a single ESM file for `flowbrain`.
// Third-party dependencies stay external: they are installed with the package and resolved at runtime (Cytoscape is
// read by path). The WASM grammars (PHP and those of the syntactic base: Python, Go, Java, C#, Ruby, Kotlin) are
// copied to dist/ so the package does not depend on the tree-sitter-* packages, which compile a native binary on
// install even if only their .wasm is used. Each grammar is loaded only when a repo has files of that language.
import { build } from "esbuild";
import { chmod, copyFile, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkgDir = join(root, "packages/flowbrain");
const pkg = JSON.parse(await readFile(join(pkgDir, "package.json"), "utf8"));
const output = join(pkgDir, "dist/flowbrain.mjs");

await rm(join(pkgDir, "dist"), { recursive: true, force: true });
// A `.js` compiled next to its source (git ignores them) would win over the `.ts` and the package would carry old code.
const fromSource = {
  name: "from-source",
  setup: (b) =>
    b.onResolve({ filter: /^\.\.?\/.*\.js$/ }, (a) => {
      const ts = join(a.resolveDir, a.path.replace(/\.js$/, ".ts"));
      return !a.resolveDir.includes("node_modules") && existsSync(ts) ? { path: ts } : undefined;
    }),
};
await build({
  plugins: [fromSource],
  entryPoints: [join(root, "packages/cli/src/main.ts")],
  outfile: output,
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  external: Object.keys(pkg.dependencies),
  define: { __FLOWBRAIN_VERSION__: JSON.stringify(pkg.version) },
  banner: { js: "#!/usr/bin/env node" },
  legalComments: "none",
  logLevel: "warning",
});
await chmod(output, 0o755);
const reqParsers = createRequire(join(root, "packages/parsers/package.json"));
for (const g of [
  "tree-sitter-php/tree-sitter-php.wasm",
  "tree-sitter-python/tree-sitter-python.wasm",
  "tree-sitter-go/tree-sitter-go.wasm",
  "tree-sitter-java/tree-sitter-java.wasm",
  "tree-sitter-c-sharp/tree-sitter-c_sharp.wasm",
  "tree-sitter-ruby/tree-sitter-ruby.wasm",
  "@tree-sitter-grammars/tree-sitter-kotlin/tree-sitter-kotlin.wasm",
])
  await copyFile(reqParsers.resolve(g), join(pkgDir, "dist", g.split("/").pop()));
// The search-time notice runs on its own, without the bundle (dec. 390).
await copyFile(join(root, "packages/hooks/src/hint.mjs"), join(pkgDir, "dist/hint.mjs"));
for (const f of ["SCHEMA.md", "LICENSE"]) await copyFile(join(root, f), join(pkgDir, f));
// The package README is the repo one: npm does not resolve relative paths, so images and links point to GitHub.
const GITHUB = "https://github.com/NicoCroce/FlowBrain";
const absolute = (path, image) =>
  /^([a-z]+:|#|\/)/i.test(path) ? path : image ? `https://raw.githubusercontent.com/NicoCroce/FlowBrain/main/${path}` : `${GITHUB}/blob/main/${path}`;
export const readmeForNpm = (md) =>
  md
    .replace(/(<img[^>]*\ssrc=")([^"]+)"/g, (_, a, r) => `${a}${absolute(r, true)}"`)
    .replace(/(!?)\[([^\]]*)\]\(([^)\s]+)\)/g, (_, img, t, r) => `${img}[${t}](${absolute(r, img === "!")})`);
for (const f of ["README.md", "README.es.md"]) await writeFile(join(pkgDir, f), readmeForNpm(await readFile(join(root, f), "utf8")), "utf8");
console.log(`${pkg.name}@${pkg.version} → ${output}`);
