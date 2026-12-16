import { mkdir, readFile, realpath } from "node:fs/promises";
import { join, relative } from "node:path";
import { isInside, rulesOfPage, toPosix, writeAtomic, type ChangeFile, type PageRules } from "@flowbrain/core";
import { git } from "./git.js";
import type { ChangeTarget } from "./target.js";

/** What the Changes screens need to know about the rules that already stood: how the project's pages said them before the change, and which ones a person has looked at. */

const isPage = (p: string, folder: string) => p.startsWith(`${folder}/product/`) && p.endsWith(".md");

/**
 * The rules the change edits in the pages of a brain, as they were and as it leaves them. The pages of the project on disk
 * may be of another branch, so both come from git. `null`: the brain is not in this repository.
 */
export async function pageRules(t: ChangeTarget, root: string, files: ChangeFile[]): Promise<PageRules | null> {
  if (!t.base) return null;
  const clone = await realpath(t.clone);
  // The active branch may not have the brain yet: then, where it would be.
  const brain = await realpath(root).catch(() => join(clone, relative(t.clone, root)));
  if (!isInside(brain, clone)) return null;
  const folder = toPosix(relative(clone, brain));
  const show = (rev: string, path: string) => git(t.clone, ["show", `${rev}:${path}`]).catch(() => null);
  const out: PageRules = { known: false, before: new Map(), after: new Map() };
  for (const f of files) {
    const from = f.from ?? f.path;
    if (f.status !== "added" && isPage(from, folder)) rulesOfPage(from, (await show(t.base, from)) ?? "", out.before);
    if (f.status !== "deleted" && isPage(f.path, folder)) rulesOfPage(f.path, (t.uncommitted && t.checkout ? await readFile(join(t.checkout, f.path), "utf8").catch(() => null) : await show(t.head, f.path)) ?? "", out.after);
  }
  out.known = out.before.size > 0;
  if (!out.known && out.after.size) {
    // A rule is only new if there were others: in a brain with none written, the change is when they were written down.
    const pages = (await git(t.clone, ["ls-tree", "-r", "-z", "--name-only", t.base, "--", `${folder}/product`]).catch(() => "")).split("\0").filter((p) => isPage(p, folder));
    const some = new Map<string, string>();
    for (const p of pages) { rulesOfPage(p, (await show(t.base, p)) ?? "", some); if (some.size) break; }
    out.known = some.size > 0;
  }
  return out;
}

/** In `_build/`, which git ignores: it is what this person has looked at, on this machine. */
const fileOf = (root: string) => join(root, "_build", "change-reviews.json");

/** When each thing was looked at, by its key. */
export async function reviewsOf(root: string | undefined): Promise<Record<string, string>> {
  if (!root) return {};
  try {
    const j = JSON.parse(await readFile(fileOf(root), "utf8")) as { reviewed?: Record<string, unknown> };
    return Object.fromEntries(Object.entries(j.reviewed ?? {}).filter((x): x is [string, string] => typeof x[1] === "string"));
  } catch {
    return {};
  }
}

export async function writeReviews(root: string, keys: string[], still: boolean): Promise<void> {
  const all = await reviewsOf(root), now = new Date().toISOString();
  for (const k of keys) if (still) all[k] = now; else delete all[k];
  await mkdir(join(root, "_build"), { recursive: true });
  await writeAtomic(fileOf(root), JSON.stringify({ version: 1, reviewed: all }, null, 2) + "\n");
}
