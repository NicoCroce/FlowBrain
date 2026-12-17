import type { ChangeFile, ChangesList, FileDiff } from "@flowbrain/core";

/**
 * Where the code of a change is, resolved by the server from its own list (`ChangeSummary.id` never carries a path). Every
 * module of this folder receives this, so none asks whether it came from GitHub, Bitbucket, a branch or a worktree.
 */
export interface ChangePart {
  brain: string;
  /** `repo-…` id in that brain's index, or `null` if it was never indexed. */
  repoId: string | null;
  /** Folder of the clone the brain indexes, posix, or `""` when it is the whole clone. */
  prefix: string;
}

export interface ChangeTarget {
  id: string;
  /** Brain that indexes it (the first, if several) and all of them. */
  brain: string;
  brains: string[];
  /** `repo-…` id in that brain's index, or `null` if it was never indexed. */
  repoId: string | null;
  /** Folder name of the clone. */
  name: string;
  /** Absolute folder of the clone: every git command runs here. */
  clone: string;
  /** Merge base of the target branch and the head: the diff goes from here. `null`: no common ancestor was found. */
  base: string | null;
  /** Commit the target branch is at now. `null` or absent: it is not in the clone. */
  into?: string | null;
  /** Full commit of the head, already in the clone's objects. */
  head: string;
  /**
   * Checkout whose HEAD is `head` (the clone or an added worktree). With `uncommitted`, its files on disk are the change
   * (branches and worktrees with no pull request); a pull request is always its commit.
   */
  checkout: string | null;
  uncommitted: boolean;
  /** What the brains index of this clone: several in a monorepo. Absent: the whole clone, in `brain`. */
  parts?: ChangePart[];
}

export const partsOf = (t: ChangeTarget): ChangePart[] => (t.parts?.length ? t.parts : [{ brain: t.brain, repoId: t.repoId, prefix: "" }]);

export interface ChangesReading {
  list: ChangesList;
  /** By `ChangeSummary.id`. */
  targets: Map<string, ChangeTarget>;
}

/** What `diff.ts` exports over a target. */
export interface DiffReader {
  /** Files of the change, sorted by path. */
  files(t: ChangeTarget): Promise<ChangeFile[]>;
  /** One file, with 3 lines of context, or whole with `full`. `path` must be one of `files(t)`. */
  file(t: ChangeTarget, path: string, full: boolean): Promise<FileDiff>;
  /** One file whole, as the change leaves it, whether the change touches it or not. */
  code(t: ChangeTarget, path: string): Promise<FileDiff & { changed: boolean }>;
  /** Unified diff with no context (`-U0`, `a/` and `b/` prefixes) of every text file, new ones included: the input of `risk`. */
  raw(t: ChangeTarget): Promise<string>;
}
