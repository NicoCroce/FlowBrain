import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { toPosix } from "@flowbrain/core";
import ts from "typescript";

/** A test or what only helps tests: it is not what a test validates. */
const HELPER = /(\.(spec|test)\.[cm]?[jt]sx?$)|(^|\/)(__mocks__|__tests__|specs|tests?|fixtures|mocks)\//i;

/** The code files of the repo a TypeScript or JavaScript test imports and does not mock, relative to `root`. */
export function testImports(root: string, file: string): string[] {
  if (!/\.[cm]?[jt]sx?$/.test(file)) return [];
  const from = join(root, file);
  let text: string;
  try {
    text = readFileSync(from, "utf8");
  } catch {
    return [];
  }
  const mocked = new Set([...text.matchAll(/\b(?:vi|jest)\.(?:mock|doMock)\(\s*["']([^"']+)["']/g)].map((m) => m[1]!));
  let options: ts.CompilerOptions = {};
  for (let d = dirname(from); ; d = dirname(d)) {
    const config = join(d, "tsconfig.json");
    if (existsSync(config)) {
      const read = ts.readConfigFile(config, ts.sys.readFile);
      // Only its aliases matter here: listing every file of the project is not needed.
      options = ts.parseJsonConfigFileContent(read.config ?? {}, { ...ts.sys, readDirectory: () => [] }, d).options;
      break;
    }
    if (resolve(d) === resolve(root) || dirname(d) === d) break;
  }
  const out = new Set<string>();
  for (const x of ts.preProcessFile(text, true, true).importedFiles) {
    if (mocked.has(x.fileName)) continue;
    const to = ts.resolveModuleName(x.fileName, from, { ...options, moduleResolution: ts.ModuleResolutionKind.Bundler, allowJs: true }, ts.sys).resolvedModule?.resolvedFileName;
    if (!to) continue;
    const rel = toPosix(relative(root, to));
    if (rel.startsWith("..") || rel.includes("node_modules/") || rel.endsWith(".d.ts") || HELPER.test(rel)) continue;
    out.add(rel);
  }
  return [...out].sort();
}
