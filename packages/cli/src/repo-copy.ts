import { cp, lstat, mkdir, readdir, realpath, symlink } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { isInside, toPosix } from "@flowbrain/core";
import { git } from "./changes/git.js";

/**
 * A copy of a clone as it is on disk, uncommitted work included, to break its code and run its tests without touching the
 * person's folder. The code is copied; what git ignores (dependencies, generated files, local configuration) is linked, so it
 * takes no space and no secret is written twice. What a build leaves is neither: it would be written over the person's.
 */

const real = (p: string) => realpath(p).catch(() => resolve(p));
const there = (p: string) => lstat(p).then(() => true, () => false);
const LINK = process.platform === "win32" ? "junction" : undefined;
const link = (target: string, path: string) => symlink(target, path, LINK).catch(async (e: NodeJS.ErrnoException) => {
  // Windows links folders without permission, not files.
  if (e.code === "EPERM") await cp(target, path, { recursive: true });
  else if (e.code !== "EEXIST") throw e;
});

/** What a run writes: a new one is made in the copy. */
const WRITTEN = new Set(["coverage", ".nyc_output", "__pycache__", ".pytest_cache", ".gradle", "target", "_build", ".flowbrain", ".turbo", ".cache"]);
/** Folders that hold what is compiled, only next to the files of those languages. */
const COMPILED = new Set(["build", "bin", "obj", "out"]);
const COMPILES = /^(?:build\.gradle(?:\.kts)?|settings\.gradle(?:\.kts)?|pom\.xml|.*\.(?:cs|fs|vb)proj|.*\.sln)$/;
/** Caches of the runners inside the dependencies. */
const CACHES = new Set([".vite", ".vite-temp", ".vitest", ".cache"]);

export interface RepoCopy {
  /** Where the clone is, and its copy. */
  from: string;
  to: string;
}

/**
 * What a package manager writes when it installs, in the person's folder: with links in the copy, one that installed by itself
 * would leave their launchers pointing to a folder that is going to be deleted.
 */
export async function installMark(clone: string): Promise<string> {
  const from = await real(clone), out: string[] = [];
  const dirs = new Set([""]);
  for (const f of (await git(from, ["ls-files", "-z", "--", "package.json", "**/package.json"]).catch(() => "")).split("\0")) if (f) dirs.add(toPosix(dirname(f)));
  for (const d of [...dirs].sort()) for (const n of [".bin", ".modules.yaml", ".package-lock.json", ".yarn-state.yml", ".yarn-integrity", ".pnpm/lock.yaml"]) {
    const s = await lstat(join(from, d, "node_modules", n)).catch(() => null);
    if (s) out.push(`${d}/${n}:${s.mtimeMs}:${s.ino}`);
  }
  return out.join("\n");
}

/** The clone a folder belongs to, or the folder itself without git. */
export const cloneOf = (folder: string): Promise<string> => git(folder, ["rev-parse", "--show-toplevel"]).then((x) => resolve(x.trim()), () => resolve(folder));

export async function copyRepo(clone: string, to: string): Promise<RepoCopy> {
  const from = await real(clone);
  await mkdir(to, { recursive: true, mode: 0o700 });
  const list = (args: string[]) => git(from, ["ls-files", "-z", ...args]).then((x) => x.split("\0").filter(Boolean));
  let files: string[], ignored: string[];
  try {
    [files, ignored] = await Promise.all([list(["-c", "-o", "--exclude-standard", "--deduplicate"]), list(["-o", "-i", "--exclude-standard", "--directory"])]);
  } catch {
    throw new Error("the repo is not in git, so it cannot be copied apart");
  }
  const dirs = new Set<string>([""]);
  for (const f of files) for (let d = toPosix(dirname(f)); d !== "." && !dirs.has(d); d = toPosix(dirname(d))) dirs.add(d);
  for (const d of [...dirs].sort()) await mkdir(join(to, d), { recursive: true });
  for (let i = 0; i < files.length; i += 64) {
    await Promise.all(files.slice(i, i + 64).map(async (f) => {
      if (f.split("/").includes(".flowbrain")) return;
      const src = join(from, f), s = await lstat(src).catch(() => null);
      // Deleted and not committed yet, or a submodule.
      if (!s || s.isDirectory()) return;
      await cp(src, join(to, f), { verbatimSymlinks: true });
    }));
  }
  // A test that asks git, and the version of Node the root of the clone asks for.
  await git(to, ["init", "-q"]).catch(() => undefined);

  for (const x of ignored) {
    const path = x.replace(/\/$/, ""), name = path.split("/").pop()!, parent = toPosix(dirname(path));
    if (name === "node_modules" || path.split("/").some((p) => WRITTEN.has(p)) || !dirs.has(parent === "." ? "" : parent)) continue;
    if (COMPILED.has(name) && (await readdir(join(from, parent))).some((n) => COMPILES.test(n))) continue;
    if (name === "vendor" && (await there(join(from, path, "autoload.php")))) await composer(join(from, path), join(to, path));
    else if (!(await there(join(to, path)))) await link(join(from, path), join(to, path));
  }
  for (const d of dirs) if (await there(join(from, d, "node_modules"))) await modules(join(from, d, "node_modules"), join(to, d, "node_modules"), from, to);
  return { from, to };
}

/**
 * The dependencies, one link for each: a package of the same monorepo has to be the one of the copy, because its code is what
 * may be broken, and linking the whole folder would bring the person's.
 */
async function modules(dir: string, to: string, from: string, copy: string): Promise<void> {
  await mkdir(to, { recursive: true });
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (CACHES.has(e.name)) continue;
    const src = join(dir, e.name), dest = join(to, e.name);
    if (await there(dest)) continue;
    if (e.name.startsWith("@") && e.isDirectory()) {
      await modules(src, dest, from, copy);
      continue;
    }
    const target = await real(src), inside = isInside(target, from) ? toPosix(relative(from, target)) : null;
    await link(inside && !inside.split("/").includes("node_modules") ? join(copy, inside) : target, dest);
  }
}

/** Composer finds the project's own classes from where its autoloader really is: that part is copied, the packages are linked. */
async function composer(dir: string, to: string): Promise<void> {
  await mkdir(to, { recursive: true });
  for (const e of await readdir(dir)) {
    if (e === "composer" || e === "bin" || e === "autoload.php") await cp(join(dir, e), join(to, e), { recursive: true, verbatimSymlinks: true });
    else await link(join(dir, e), join(to, e));
  }
}
