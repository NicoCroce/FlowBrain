import { readFile, realpath } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { isInside, parsePage, toPosix, type ChangeFile } from "@flowbrain/core";
import { git } from "./git.js";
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

/** `code`: the folder with the code of the change. Only for a brain versioned inside its repo: any other does not travel with it. */
export async function writtenRules(t: ChangeTarget, brainRoot: string, files: ChangeFile[], code: string): Promise<WrittenRules> {
  const out: WrittenRules = new Map();
  const real = (p: string) => realpath(p).catch(() => resolve(p));
  const clone = await real(t.clone), root = await real(brainRoot);
  if (!isInside(root, clone)) return out;
  const pages = `${toPosix(relative(clone, root))}/product/`;
  for (const f of files) {
    if (!f.path.startsWith(pages) || !f.path.endsWith(".md") || f.status === "deleted") continue;
    const now = rulesOf(f.path, await readFile(join(code, f.path), "utf8").catch(() => ""));
    if (!now) continue;
    const before = t.base && f.status !== "added" ? rulesOf(f.path, await git(t.clone, ["show", `${t.base}:${f.from ?? f.path}`]).catch(() => "")) : null;
    for (const [id, text] of now.rules) {
      const was = before?.rules.get(id);
      if (was !== text) out.set(`${now.feature}|${id}`, was === undefined ? "added" : "modified");
    }
  }
  return out;
}
