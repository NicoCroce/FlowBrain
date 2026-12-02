import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Node } from "web-tree-sitter";
import { emptyExtraction, type Parser, type SourceRepo } from "../types.js";
import { fileLanguage, parserOf, type LanguageWithGrammar } from "./grammars.js";
import { readPython } from "./python.js";
import { readGo } from "./go.js";
import { readJava } from "./java.js";
import { readCsharp } from "./csharp.js";
import { readRuby } from "./ruby.js";
import { readKotlin } from "./kotlin.js";
import { resolveBase, type ResolverOptions } from "./resolver.js";
import type { FileBase } from "./types.js";

export type { FileBase } from "./types.js";
export { fileLanguage, loadedGrammars, GRAMMARS } from "./grammars.js";
export { resolveBase } from "./resolver.js";

/** The reader of each language with a grammar: from the tree-sitter tree to the common base. */
export const READERS: Record<LanguageWithGrammar, (root: Node, path: string) => FileBase> = {
  python: readPython,
  go: readGo,
  java: readJava,
  csharp: readCsharp,
  ruby: readRuby,
  kotlin: readKotlin,
};

/**
 * Reads the base of the files of a repo that have a grammar (or of those that pass `filter`). Loads only the grammars
 * that are needed.
 */
export async function readBase(repo: SourceRepo, filter: (path: string) => boolean = () => true, progress?: (fraction: number) => void): Promise<FileBase[]> {
  const files = repo.files.filter((a) => fileLanguage(a) && filter(a));
  const out: FileBase[] = [];
  let facts = 0;
  for (const path of files) {
    progress?.(facts++ / Math.max(1, files.length));
    const l = fileLanguage(path)!;
    let src: string;
    try {
      src = readFileSync(join(repo.root, path), "utf8");
    } catch {
      continue;
    }
    const tree = (await parserOf(l)).parse(src);
    if (!tree) continue;
    out.push(READERS[l](tree.rootNode, path));
    tree.delete();
  }
  return out;
}

/** The Go modules of the repo (`go.mod`), to resolve their imports. */
export function goModules(repo: SourceRepo): NonNullable<ResolverOptions["goModules"]> {
  const out: NonNullable<ResolverOptions["goModules"]> = [];
  for (const path of repo.files.filter((a) => a === "go.mod" || a.endsWith("/go.mod"))) {
    try {
      const m = /^module\s+(\S+)/m.exec(readFileSync(join(repo.root, path), "utf8"))?.[1];
      if (m) out.push({ folder: path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "", module: m });
    } catch {
      /* go.mod ilegible: sus imports quedan sin resolver */
    }
  }
  // The longest module first: a submodule wins over the root one.
  return out.sort((a, b) => b.module.length - a.module.length);
}

/**
 * The syntactic base as the index parser: in Python, Go, Java, C#, Ruby and Kotlin it delivers symbols, calls between
 * methods resolved by imports and declarations, the error path and the gaps (what it did not resolve). It keeps the
 * whole base in the extraction: the framework rules and the project profile are applied on top of it.
 */
export const baseParser: Parser = {
  name: "base-sintactica",
  detect: (repo) => repo.files.some((a) => fileLanguage(a) !== null),
  extract: async (repo, progress) => {
    const base = await readBase(repo, () => true, progress && ((f) => progress(0.9 * f)));
    const x = emptyExtraction("base-sintactica");
    x.files = resolveBase(base, { goModules: goModules(repo) });
    x.base = base;
    return x;
  },
};
