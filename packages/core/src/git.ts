import { readFile, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

/**
 * HEAD commit read from `.git` (without running git): so queries can say which version of the code the index came from.
 * `null` if it is not a git repo or cannot be resolved.
 */
export async function commitOf(root: string): Promise<string | null> {
  const read = (p: string) => readFile(p, "utf8").then((t) => t.trim(), () => null);
  const exists = (p: string) => stat(p).then(() => true, () => false);
  // Like git: if the folder has no `.git` (file or folder), the ones above are searched. A folder that does not exist
  // belongs to no repo (otherwise a deleted clone would answer with the commit of the repo containing it).
  if (!(await exists(root))) return null;
  let dir = resolve(root);
  while (!(await exists(join(dir, ".git")))) {
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
  let git = join(dir, ".git");
  const gitFile = await read(git);
  if (gitFile?.startsWith("gitdir:")) git = resolve(dir, gitFile.slice(7).trim());
  const head = await read(join(git, "HEAD"));
  if (!head) return null;
  if (/^[0-9a-f]{40}$/.test(head)) return head;
  const ref = /^ref: (.+)$/.exec(head)?.[1];
  if (!ref) return null;
  // In a worktree, the refs live in the common directory.
  const common = await read(join(git, "commondir"));
  const bases = [git, ...(common ? [resolve(git, common)] : [])];
  for (const b of bases) {
    const loose = await read(join(b, ref));
    if (loose && /^[0-9a-f]{40}$/.test(loose)) return loose;
    const packed = await read(join(b, "packed-refs"));
    const m = packed?.split(/\r?\n/).find((l) => l.endsWith(" " + ref));
    if (m) return m.slice(0, 40);
  }
  return null;
}
