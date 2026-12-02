import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Language, Parser as TSParser } from "web-tree-sitter";
import type { BaseLanguage } from "./types.js";

/**
 * tree-sitter grammars in WASM (no native binaries). Each one is loaded the first time a repo has a file of that
 * language: a Python repo does not pay for Ruby or C#. The published package brings the `.wasm` files next to the
 * bundle (`dist/`, copied by `scripts/build.mjs`); in development they are taken from each grammar's package.
 */
export const GRAMMARS: Record<Exclude<BaseLanguage, "typescript" | "php">, { package: string; wasm: string; extensions: RegExp }> = {
  python: { package: "tree-sitter-python", wasm: "tree-sitter-python.wasm", extensions: /\.pyi?$/ },
  go: { package: "tree-sitter-go", wasm: "tree-sitter-go.wasm", extensions: /\.go$/ },
  java: { package: "tree-sitter-java", wasm: "tree-sitter-java.wasm", extensions: /\.java$/ },
  csharp: { package: "tree-sitter-c-sharp", wasm: "tree-sitter-c_sharp.wasm", extensions: /\.cs$/ },
  ruby: { package: "tree-sitter-ruby", wasm: "tree-sitter-ruby.wasm", extensions: /\.(rb|rake)$/ },
  kotlin: { package: "@tree-sitter-grammars/tree-sitter-kotlin", wasm: "tree-sitter-kotlin.wasm", extensions: /\.kts?$/ },
};
export type LanguageWithGrammar = keyof typeof GRAMMARS;

/** The language with its own grammar of a file, by its extension (`null` if it has none). */
export function fileLanguage(path: string): LanguageWithGrammar | null {
  for (const [l, g] of Object.entries(GRAMMARS) as Array<[LanguageWithGrammar, (typeof GRAMMARS)[LanguageWithGrammar]]>) if (g.extensions.test(path)) return l;
  return null;
}

let started: Promise<void> | null = null;
const loaded = new Map<LanguageWithGrammar, Promise<TSParser>>();

/** Where the `.wasm` of a grammar is: next to the published bundle or in its package. */
export function grammarPath(l: LanguageWithGrammar): string {
  const g = GRAMMARS[l];
  const along = join(dirname(fileURLToPath(import.meta.url)), g.wasm);
  if (existsSync(along)) return along;
  return createRequire(import.meta.url).resolve(`${g.package}/${g.wasm}`);
}

/** The parser of a language, loaded once per process. */
export function parserOf(l: LanguageWithGrammar): Promise<TSParser> {
  let p = loaded.get(l);
  if (!p) {
    p = (async () => {
      started ??= TSParser.init();
      await started;
      const parser = new TSParser();
      parser.setLanguage(await Language.load(grammarPath(l)));
      return parser;
    })();
    loaded.set(l, p);
  }
  return p;
}

/** Languages whose grammar was already loaded in this process (to measure and for the lazy-loading tests). */
export const loadedGrammars = (): LanguageWithGrammar[] => [...loaded.keys()].sort();
