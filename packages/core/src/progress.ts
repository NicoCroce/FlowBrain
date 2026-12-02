/**
 * Progress of a reindex (decision 216). The indexer and the compiler receive an optional `progress` and report which
 * stage they are in; who shows it (a line rewritten in the terminal, plain lines in a log, nothing) is decided by the
 * caller. The core knows nothing about terminals.
 *
 * Stages, in order: `brain` (N of M) → for each repo `repo` (with the pass) → `parse` (many times, with the fraction) →
 * `extractors` → `calls` → … → `pages` → `compile` → `fidelity` → `viewer` → `brain_ready`.
 * `viewer` without a brain is the viewer of the whole registry, at the end.
 */
export type ProgressEvent =
  | { stage: "brain"; brain: string; n: number; of: number }
  /** A repo of the brain: `pass` of `passes` (when applying a brain: drafts and two index passes). */
  | { stage: "repo"; repo: string; n: number; of: number; pass?: number; passes?: number }
  /** A parser walking the repo's files: `fraction` from 0 to 1, `files` those of the repo. It arrives very often. */
  | { stage: "parse"; repo: string; parser: string; files: number; fraction: number }
  | { stage: "extractors"; repo: string }
  | { stage: "calls"; repo: string }
  /** Promote drafts to pages (compiles the brain with each attempt). */
  | { stage: "pages" }
  | { stage: "compile" }
  | { stage: "fidelity" }
  | { stage: "viewer"; all?: boolean }
  | { stage: "brain_ready"; brain: string; n: number; of: number; ms: number; failed: number };

export type Progress = (e: ProgressEvent) => void;

/** Reports without breaking: a failing `progress` does not cut the indexing. */
export function warn(progress: Progress | undefined, e: ProgressEvent): void {
  if (!progress) return;
  try {
    progress(e);
  } catch {
    /* showing progress is never more important than indexing */
  }
}
