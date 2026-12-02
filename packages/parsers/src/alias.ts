import { join, posix } from "node:path";
import ts from "typescript";
import { cmp, isInside, toPosix } from "@flowbrain/core";
import type { SourceRepo } from "./types.js";

/**
 * Internal libraries by alias: a design system that lives in a folder of the same repo and is imported with an exact
 * tsconfig alias (`"@ds": ["./design-system/src"]`), without its own `package.json`. The alias is its name: it is
 * imported like a published package and plays the same role. Only an alias without `*` that points to a folder with an
 * `index` (its entry point) or to that `index` counts; one that points to the package root or `src` is a shortcut to
 * the whole app, not a library.
 */
export interface LibraryByAlias {
  /** Library folder in the repo. */
  folder: string;
  /** The alias, which is the name it is imported with. */
  name: string;
  /** tsconfig that declares the alias. */
  manifest: string;
}

const INDEX = /(^|\/)index\.(ts|tsx|js|jsx|mts|mjs)$/;

export function librariesByAlias(repo: SourceRepo): LibraryByAlias[] {
  const files = new Set(repo.files);
  const out = new Map<string, LibraryByAlias>();
  for (const pkg of [...new Set(["", ...repo.packages])].sort(cmp)) {
    const tsconfigs = repo.files.filter((a) => (a.includes("/") ? a.slice(0, a.lastIndexOf("/")) : "") === pkg && /(^|\/)[tj]sconfig[^/]*\.json$/.test(a)).sort(cmp);
    for (const t of tsconfigs) {
      const abs = join(repo.root, t);
      const read = ts.readConfigFile(abs, ts.sys.readFile);
      if (read.error) continue;
      const o = ts.parseJsonConfigFileContent(read.config, ts.sys, join(abs, ".."), undefined, abs).options;
      if (!o.paths) continue;
      const base = o.baseUrl ?? (o["pathsBasePath"] as string | undefined) ?? join(abs, "..");
      for (const [name, targets] of Object.entries(o.paths)) {
        const target = targets[0];
        if (name.includes("*") || !target || target.includes("*")) continue;
        const absTarget = join(base, target);
        if (!isInside(absTarget, repo.root)) continue;
        let folder = posix.normalize(toPosix(absTarget).slice(toPosix(repo.root).length + 1)).replace(/\/$/, "");
        if (INDEX.test(folder)) folder = folder.includes("/") ? folder.slice(0, folder.lastIndexOf("/")) : "";
        else if (![...files].some((a) => a.startsWith(`${folder}/`) && INDEX.test(a.slice(folder.length + 1)) && !a.slice(folder.length + 1).includes("/"))) continue;
        if (!folder || folder === pkg || folder === (pkg ? `${pkg}/src` : "src")) continue;
        if (!out.has(folder)) out.set(folder, { folder, name, manifest: t });
      }
    }
  }
  return [...out.values()].sort((a, b) => cmp(a.folder, b.folder));
}

/** The most specific alias library that contains a file. */
export function libraryByAliasOf(libs: LibraryByAlias[], file: string): LibraryByAlias | null {
  let best: LibraryByAlias | null = null;
  for (const l of libs) if (file.startsWith(`${l.folder}/`) && (!best || l.folder.length > best.folder.length)) best = l;
  return best;
}
