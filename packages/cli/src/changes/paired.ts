import { readdir, readFile, realpath } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { isInside, parsePage, toPosix } from "@flowbrain/core";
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
  /** How the branch was found: a person chose it, a work file names it, it has the same name, or its rules name files the change touches. */
  by: "chosen" | "work" | "name" | "code" | null;
  /** Branches a person can choose. Empty when the brain travels with the code. */
  branches: string[];
}

const NONE: Pairing = { pages: null, notice: null, by: null, branches: [] };

export interface PairingOptions {
  /** Files the change touches, as the pages name them: `repo-…:path`. Asked only if no work file and no name says the branch. */
  changed?: () => Promise<string[]>;
  /** Branch a person chose for this change. */
  chosen?: string | null;
}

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

interface Rule {
  text?: unknown;
  files?: unknown[];
  tests?: unknown[];
}

function rulesIn(file: string, text: string): Map<string, Rule> {
  try {
    const d = parsePage(file, text).data as { specs?: Array<Rule & { id?: unknown }> } | null;
    return new Map((Array.isArray(d?.specs) ? d.specs : []).map((x) => [String(x.id), x]));
  } catch {
    return new Map();
  }
}

/** `repo-x:src/a.ts#L3` and `repo-x:test/a.test.ts::a name` name the file; a folder names what is inside it. */
const names = (ref: unknown, changed: string[]) => {
  const path = String(ref).replace(/(::|#).*$/, "").replace(/\/$/, "");
  return changed.some((c) => c === path || c.startsWith(`${path}/`));
};

/** Whether the branch writes or rewrites a rule about one of these files. */
async function writesRulesOn(repo: string, main: string, ref: string, pages: string, changed: string[]): Promise<boolean> {
  const base = await tryGit(repo, ["merge-base", main, ref]);
  if (!base) return false;
  for (const file of lines(await tryGit(repo, ["diff", "--name-only", "--no-renames", "--diff-filter=d", base, ref, "--", pages]))) {
    if (!file.endsWith(".md")) continue;
    const before = rulesIn(file, await tryGit(repo, ["show", `${base}:${file}`]));
    for (const [id, rule] of rulesIn(file, await tryGit(repo, ["show", `${ref}:${file}`]))) {
      if (JSON.stringify(before.get(id)) === JSON.stringify(rule)) continue;
      if ([...(rule.files ?? []), ...(rule.tests ?? [])].some((x) => names(x, changed))) return true;
    }
  }
  return false;
}

/** A branch and its copy in the remote are one: the newest (they come sorted) stands for both. */
const short = (ref: string) => ref.replace(/^origin\//, "");
const once = (refs: string[]) => [...new Map(refs.map((x) => [short(x), x] as const).reverse()).values()].reverse();

export async function pairedPages(clone: string, brainRoot: string, branch: string | null, options: PairingOptions = {}): Promise<Pairing> {
  const real = (p: string) => realpath(p).catch(() => resolve(p));
  const root = await real(brainRoot);
  const code = await real(clone);
  if (isInside(root, code) || !branch) return NONE;
  const top = await tryGit(root, ["rev-parse", "--show-toplevel"]);
  if (!top) return { ...NONE, notice: "The brain is not in git: the rules of a change cannot travel with it." };
  const repo = await real(top);
  if (repo === code) return NONE;
  const prefix = toPosix(relative(repo, root));
  const folders = [...new Set([toPosix(relative(repo, dirname(root))), prefix])].map((p) => (p ? `${p}/_work` : "_work"));
  const refs = lines(await tryGit(repo, ["for-each-ref", "--sort=-committerdate", "--format=%(refname:short)", "refs/heads", "refs/remotes"])).filter((x) => !x.endsWith("/HEAD") && x !== "origin");
  const main = (await tryGit(repo, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"])) || refs.find((x) => x === "main" || x === "master") || "";
  const isMain = (x: string) => !!main && short(x) === short(main);
  const others = refs.filter((x) => !isMain(x));
  const branches = once(others);

  let by: Pairing["by"] = "chosen";
  let found = options.chosen && others.includes(options.chosen) ? options.chosen : null;
  if (!found) [by, found] = ["work", await namedBy(repo, folders, others, { repo: basename(code), branch })];
  if (!found) [by, found] = ["name", others.find((x) => x === branch) ?? others.find((x) => x === `origin/${branch}`) ?? null];
  if (!found && main && options.changed) {
    const changed = await options.changed();
    const open = new Set(lines(await tryGit(repo, ["for-each-ref", `--no-merged=${main}`, "--format=%(refname:short)", "refs/heads", "refs/remotes"])));
    const hits: string[] = [];
    for (const ref of once(others.filter((x) => open.has(x)))) if (await writesRulesOn(repo, main, ref, prefix ? `${prefix}/product` : "product", changed)) hits.push(ref);
    if (hits.length > 1) {
      return { ...NONE, branches, notice: `The brain is in another repository (${basename(repo)}) and several of its branches have rules on files this change touches (${hits.join(", ")}): choose one.` };
    }
    [by, found] = ["code", hits[0] ?? null];
  }
  if (!found || isMain(found)) {
    return { ...NONE, branches, notice: `The brain is in another repository (${basename(repo)}), with no branch ${branch} and no work file that names it: the rules of this change are not there.` };
  }
  const head = await tryGit(repo, ["rev-parse", `${found}^{commit}`]);
  if (!head) return { ...NONE, branches };
  const base = (main && (await tryGit(repo, ["merge-base", main, head]))) || null;
  const onDisk = (await tryGit(repo, ["branch", "--show-current"])) === found;
  const notice = `Its use cases and rules are read from the branch ${found} of ${basename(repo)}${by === "code" ? ": its rules name files this change touches" : ""}.`;
  return { pages: { repo, prefix, branch: found, head, base, onDisk }, notice, by, branches };
}
