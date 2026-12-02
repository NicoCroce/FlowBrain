import { isInside, toPosix } from "@flowbrain/core";

/**
 * Paths of a repo as TypeScript sees them. The compiler always reports `/` (`C:/work/repo/src/a.ts`) while `repo.root`
 * is native (`C:\work\repo` on Windows, and the drive letter may differ in case): every "is this TypeScript path in the
 * repo?" check and every repo-relative path goes through here (issue #1). `platform` is injectable only for tests.
 */
export function tsRoot(root: string, platform: NodeJS.Platform = process.platform) {
  const rootTs = toPosix(root);
  return {
    /** The root with `/`: the form TypeScript compares against. */
    rootTs,
    /** Whether the path (from TypeScript or native) is strictly below the root. */
    within: (p: string): boolean => isInside(p, rootTs, { platform }),
    /** Whether the path is the root or below it. */
    withinOrEqual: (p: string): boolean => isInside(p, rootTs, { orEqual: true, platform }),
    /** The repo-relative path with `/` of a path below the root (what ids and evidence store). */
    relative: (p: string): string => toPosix(p).slice(rootTs.length + 1),
  };
}
