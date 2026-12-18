import { readdir, readFile, realpath } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { isInside, toPosix } from "@flowbrain/core";
import { parse } from "yaml";
import { git } from "./git.js";

/**
 * A brain kept in another repo than the code (one brain for several repos) carries the rules of a change in a branch of its
 * own repo: the one a work file (`_work/*.yaml`) names for this branch of the code, or else the one with the same name.
 */
export interface PairedPages {
  /** Top folder of the repo that holds the brain. */
  repo: string;
  /** Folder of the brain inside it, posix, `""` when it is the whole repo. */
  prefix: string;
  branch: string;
  /** Commit of that branch. */
  head: string;
  /** Where it left the default branch: what it adds is measured from here. */
  base: string | null;
  /** That branch is checked out there: its pages are read from disk, with what is not committed yet. */
  onDisk: boolean;
}

export interface Pairing {
  pages: PairedPages | null;
  /** What to say on the change, if anything. */
  notice: string | null;
}

const NONE: Pairing = { pages: null, notice: null };

const lines = (out: string) => out.split("\n").map((x) => x.trim()).filter(Boolean);
const tryGit = (dir: string, args: string[]) => git(dir, args).then((x) => x.trim(), () => "");

interface WorkFile {
  branches?: Array<{ repo?: unknown; branch?: unknown }>;
}

/** The brain branches whose work file names this branch of the code, newest first, after what is on disk. */
async function namedBy(repo: string, folders: string[], refs: string[], code: { repo: string; branch: string }): Promise<string | null> {
  const names = (text: string) => {
    try {
      return !!(parse(text) as WorkFile | null)?.branches?.some((b) => b.repo === code.repo && b.branch === code.branch);
    } catch {
      return false;
    }
  };
  for (const folder of folders) {
    for (const f of await readdir(join(repo, folder)).catch(() => [])) {
      if (f.endsWith(".yaml") && names(await readFile(join(repo, folder, f), "utf8").catch(() => ""))) return (await tryGit(repo, ["branch", "--show-current"])) || null;
    }
  }
  for (const ref of refs) {
    for (const folder of folders) {
      for (const f of lines(await tryGit(repo, ["ls-tree", "--name-only", ref, `${folder}/`]))) {
        if (f.endsWith(".yaml") && names(await tryGit(repo, ["show", `${ref}:${f}`]))) return ref;
      }
    }
  }
  return null;
}

export async function pairedPages(clone: string, brainRoot: string, branch: string | null): Promise<Pairing> {
  const real = (p: string) => realpath(p).catch(() => resolve(p));
  const root = await real(brainRoot);
  const code = await real(clone);
  if (isInside(root, code) || !branch) return NONE;
  const top = await tryGit(root, ["rev-parse", "--show-toplevel"]);
  if (!top) return { pages: null, notice: "The brain is not in git: the rules of a change cannot travel with it." };
  const repo = await real(top);
  if (repo === code) return NONE;
  const prefix = toPosix(relative(repo, root));
  const folders = [...new Set([toPosix(relative(repo, dirname(root))), prefix])].map((p) => (p ? `${p}/_work` : "_work"));
  const refs = lines(await tryGit(repo, ["for-each-ref", "--sort=-committerdate", "--format=%(refname:short)", "refs/heads", "refs/remotes"])).filter((x) => !x.endsWith("/HEAD") && x !== "origin");
  const main = (await tryGit(repo, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"])) || refs.find((x) => x === "main" || x === "master") || "";
  const isMain = (x: string) => !!main && x.replace(/^origin\//, "") === main.replace(/^origin\//, "");

  const named = await namedBy(repo, folders, refs.filter((x) => !isMain(x)), { repo: basename(code), branch });
  const found = named ?? refs.find((x) => x === branch) ?? refs.find((x) => x === `origin/${branch}`);
  if (!found || isMain(found)) {
    return { pages: null, notice: `The brain is in another repository (${basename(repo)}), with no branch ${branch} and no work file that names it: the rules of this change are not there.` };
  }
  const head = await tryGit(repo, ["rev-parse", `${found}^{commit}`]);
  if (!head) return NONE;
  const base = (main && (await tryGit(repo, ["merge-base", main, head]))) || null;
  const onDisk = (await tryGit(repo, ["branch", "--show-current"])) === found;
  return { pages: { repo, prefix, branch: found, head, base, onDisk }, notice: `Its use cases and rules are read from the branch ${found} of ${basename(repo)}.` };
}
