import { readFile, realpath } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { isInside, parsePage, toPosix, type ChangeFile } from "@flowbrain/core";
import { git } from "./git.js";
import type { PairedPages } from "./paired.js";
import type { ChangeTarget } from "./target.js";

/** The rules the change writes or rewrites in the pages it carries, by `feature|rule`: they are of this change even if the code they name does not move. */
export type WrittenRules = Map<string, "added" | "modified">;

const rulesOf = (file: string, text: string): { feature: string; rules: Map<string, string> } | null => {
  try {
    const d = parsePage(file, text).data as { id?: unknown; specs?: Array<{ id?: unknown; text?: unknown }> } | null;
    if (!d || typeof d.id !== "string") return null;
    return { feature: d.id, rules: new Map((Array.isArray(d.specs) ? d.specs : []).map((s) => [String(s.id), String(s.text)])) };
  } catch {
    // A page that cannot be read is told by the index of the change.
    return null;
  }
};

const real = (p: string) => realpath(p).catch(() => resolve(p));

/** The pages of `folder` in `repo` against what they were at `base`: `now` reads them as the change leaves them. */
async function compare(out: WrittenRules, repo: string, base: string | null, paths: Array<{ path: string; from: string; added: boolean }>, now: (path: string) => Promise<string>): Promise<WrittenRules> {
  for (const f of paths) {
    const after = rulesOf(f.path, await now(f.path));
    if (!after) continue;
    const before = base && !f.added ? rulesOf(f.path, await git(repo, ["show", `${base}:${f.from}`]).catch(() => "")) : null;
    for (const [id, text] of after.rules) {
      const was = before?.rules.get(id);
      if (was !== text) out.set(`${after.feature}|${id}`, was === undefined ? "added" : "modified");
    }
  }
  return out;
}

/** `code`: the folder with the code of the change. The pages travel with it (brain inside the repo) or in the paired branch of the brain's repo. */
export async function writtenRules(t: ChangeTarget, brainRoot: string, files: ChangeFile[], code: string, paired: PairedPages | null = null): Promise<WrittenRules> {
  const out: WrittenRules = new Map();
  const read = (root: string) => (path: string) => readFile(join(root, path), "utf8").catch(() => "");
  if (paired) {
    const { repo, prefix, base, head, onDisk } = paired;
    if (!base) return out;
    const pages = prefix ? `${prefix}/product` : "product";
    const list = async (args: string[]) => (await git(repo, args)).split("\n").filter((x) => x.endsWith(".md"));
    const touched = await list(["diff", "--name-only", "--no-renames", "--diff-filter=d", base, ...(onDisk ? [] : [head]), "--", pages]);
    if (onDisk) touched.push(...(await list(["ls-files", "--others", "--exclude-standard", "--", pages])));
    return compare(out, repo, base, touched.map((path) => ({ path, from: path, added: false })), onDisk ? read(repo) : (path) => git(repo, ["show", `${head}:${path}`]).catch(() => ""));
  }
  const clone = await real(t.clone), root = await real(brainRoot);
  if (!isInside(root, clone)) return out;
  const pages = `${toPosix(relative(clone, root))}/product/`;
  const touched = files.filter((f) => f.path.startsWith(pages) && f.path.endsWith(".md") && f.status !== "deleted");
  return compare(out, t.clone, t.base, touched.map((f) => ({ path: f.path, from: f.from ?? f.path, added: f.status === "added" })), read(code));
}
