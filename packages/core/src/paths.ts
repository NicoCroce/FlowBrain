import { relative as nativeRelative, win32 } from "node:path";

/**
 * Cross-platform path helpers (issue #1). Native paths (`path.resolve`, `path.join`) use `\` on Windows, while the
 * TypeScript compiler, globs and every path FlowBrain stores (node ids, evidence, `_build`) use `/`. Compare and store
 * paths only through these helpers: they normalize both sides to `/` and, on Windows, ignore case (drive letters come as
 * `c:/` or `C:/` depending on how the cwd was obtained, and the file system is case-insensitive).
 */

/** The path with `/` as separator (backslashes turned into slashes). Idempotent; a no-op on POSIX paths. */
export const toPosix = (p: string): string => p.replace(/\\/g, "/");

/** Whether paths are compared ignoring case: only on Windows (elsewhere the exact case is kept, as POSIX does). */
const foldCase = (platform: NodeJS.Platform) => platform === "win32";

const key = (p: string, platform: NodeJS.Platform) => {
  const posix = toPosix(p).replace(/\/+$/, "");
  return foldCase(platform) ? posix.toLowerCase() : posix;
};

/** Whether two paths name the same location, whatever their separators (and case, on Windows). */
export function samePath(a: string, b: string, platform: NodeJS.Platform = process.platform): boolean {
  return key(a, platform) === key(b, platform);
}

/**
 * Whether `child` is inside `root` (strictly below it, or equal when `orEqual`). Use it instead of
 * `child.startsWith(root + "/")`, which fails on Windows when one side has `\` and the other `/`.
 */
export function isInside(child: string, root: string, opts: { orEqual?: boolean; platform?: NodeJS.Platform } = {}): boolean {
  const platform = opts.platform ?? process.platform;
  const c = key(child, platform);
  const r = key(root, platform);
  if (c === r) return !!opts.orEqual;
  return c.startsWith(r === "" ? "/" : `${r}/`);
}

/**
 * Path of `target` relative to `root`, always with `/` (what goes into node ids and evidence). Equivalent to
 * `path.relative` on POSIX; on Windows it also works when one side came from TypeScript (`/`) and the other from Node (`\`).
 */
export function relativePosix(root: string, target: string, platform: NodeJS.Platform = process.platform): string {
  if (platform === "win32") return toPosix(win32.relative(win32.normalize(root), win32.normalize(target)));
  return toPosix(nativeRelative(root, target));
}

/** Text with Windows line endings (`\r\n`, or a lone `\r`) turned into `\n`, so line-based readers see the same lines. */
export const normalizeEol = (text: string): string => text.replace(/\r\n?/g, "\n");
