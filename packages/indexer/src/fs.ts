import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { cmp, writeAtomic, readInputs, maskSecrets, type Progress } from "@flowbrain/core";
import { index, type ExtractorsOptions } from "@flowbrain/parsers";
import { generateDrafts, type Drafts } from "./draft.js";

/**
 * `flowbrain draft <repo>`: runs the parsers and writes drafts in `_drafts/<repo>/`. It does not touch `_build/`,
 * `technology/` or `product/`. It only writes files whose content changed.
 */
export async function draftDir(pathRepo: string, brainRoot: string, options: { repo?: string; progress?: Progress; extractors?: ExtractorsOptions } = {}): Promise<Drafts & { repo: string; written: string[] }> {
  const r = await index(pathRepo, brainRoot, { ...options, allowNewRepo: true });
  const { pages } = await readInputs(brainRoot);
  const dirProduct = join(brainRoot, "_drafts/product");
  const names = (await readdir(dirProduct).catch(() => [] as string[])).filter((n) => n.endsWith(".md")).sort(cmp);
  const draftsProduct = await Promise.all(names.map(async (n) => ({ path: `_drafts/product/${n}`, content: await readFile(join(dirProduct, n), "utf8") })));
  const b = generateDrafts(r, pages, basename(resolve(pathRepo)), draftsProduct);
  const written: string[] = [];
  for (const path of Object.keys(b.files).sort(cmp)) {
    const target = join(brainRoot, path);
    const previous = await readFile(target, "utf8").catch(() => null);
    // Like the index, a draft never carries an obvious secret in the clear.
    const content = maskSecrets(b.files[path]!);
    if (previous === content) continue;
    await writeAtomic(target, content);
    written.push(path);
  }
  return { ...b, repo: r.repo, written };
}
