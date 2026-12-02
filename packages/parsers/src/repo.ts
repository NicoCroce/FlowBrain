import { execFileSync } from "node:child_process";
import { closeSync, existsSync, lstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync, type Stats } from "node:fs";
import { join, resolve, sep } from "node:path";
import { cmp } from "@flowbrain/core";
import type { RepoListing, SourceRepo } from "./types.js";

/** Folders that are never project code: dependencies, build outputs, caches. Used by the indexer and repo detection. */
export const IGNORE = new Set(["node_modules", ".git", "dist", "build", ".next", ".nuxt", ".svelte-kit", ".dart_tool", ".gradle", "target", "bin", "obj", "Pods", "__pycache__", ".venv", "venv", ".mypy_cache", ".pytest_cache", "out", "coverage", "vendor", ".turbo", ".cache", "var", "tmp", ".flowbrain"]);
/**
 * From `IGNORE`, the generic names that may also be project code (`src/build/`, `internal/out/`, a `bin/` with
 * scripts). In a git repo they are skipped only at a package root (a manifest's folder, or the repo root), where the
 * build leaves them; deeper (`src/build/x.ts`) they are code. Without git, at any level. What is skipped is counted and
 * reported (`coverage`).
 */
export const IGNORE_GENERIC = new Set(["build", "target", "bin", "obj", "out", "coverage", "vendor", "var", "tmp"]);

/** Per-code-file cap: a larger one is generated or bundled; it is not parsed and it is reported. */
export const MAX_BYTES_CODE = 1_000_000;
/** Per-file cap for a spec or data file a parser reads (OpenAPI, SQL, infrastructure YAML…). */
export const MAX_BYTES_DATA = 8_000_000;
/** A line longer than this is minified or bundled code. */
export const MINIFIED_LINE = 2_000;
const IS_CODE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|php|py|rb|go|java|kts?|cs|scala|swift|dart|rs|exs?|erl|clj|groovy|c|h|cc|cpp|hpp|m|mm|lua|pl|css|scss|sass|less)$/i;
const IS_DATA = /\.(?:json|ya?ml|xml|sql|graphql|gql|proto|prisma|tf|hcl|toml)$/i;
/** Where minified code is looked for: what gets bundled (JavaScript and styles). */
const IS_MINIFIED = /\.(?:[cm]?[jt]sx?|css)$/i;
/** With a bundle name (`app.min.js`, `vendor.bundle.js`): minified without reading it. */
const NAME_MINIFIED = /\.(?:min|bundle)\.(?:[cm]?js|css)$/i;
/** From this size on it is checked for minification (a small one costs the parser nothing). */
const MINIFIED_CHECK_FROM = 16_000;
/** Lockfiles are parsed by nobody: they do not count toward the cap. */
const IS_LOCK = /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|composer\.lock|Cargo\.lock|poetry\.lock|Gemfile\.lock|go\.sum|Podfile\.lock|pubspec\.lock|mix\.lock|packages\.lock\.json|gradle\.lockfile)$/;
/** Names with spaces, `#` or `:` cannot be cited as evidence (`repo:path#Ln`): they are omitted (and reported). */
const NO_CITABLE = /[\s#:]/;

/** JavaScript and PHP manifests: they mark an app even without recognized code (what was always done). */
const MANIFEST_JS_PHP = /(^|\/)(package|composer)\.json$/;
/**
 * Manifests of any other ecosystem: they mark a candidate app, which stays as a service only if the index finds
 * something in it (endpoints, calls, screens, tables or events). So a `requirements.txt` of some scripts does not
 * invent a service.
 */
export const OTHER_MANIFEST = /(^|\/)(go\.mod|pyproject\.toml|requirements\.txt|setup\.py|Pipfile|pom\.xml|build\.gradle(\.kts)?|Gemfile|[^/]+\.csproj|pubspec\.yaml|Package\.swift|Cargo\.toml|mix\.exs)$/;

/** What the listing omitted, while it is built. */
interface Omitted {
  folders: Map<string, number>;
  names: string[];
  symlinks: string[];
  large: string[];
  minified: string[];
}

/**
 * Repo files according to git: what is versioned and what is new that `.gitignore` does not ignore (`git ls-files -co
 * --exclude-standard`), relative to the folder (which may be a subfolder of a monorepo). `null` if it is not a git repo
 * or git is missing.
 */
function listWithGit(abs: string): string[] | null {
  try {
    const output = execFileSync("git", ["ls-files", "-z", "-c", "-o", "--exclude-standard"], { cwd: abs, encoding: "utf8", maxBuffer: 1 << 30, stdio: ["ignore", "pipe", "ignore"] });
    return [...new Set(output.split("\0").filter(Boolean))];
  } catch {
    return null;
  }
}

/**
 * How many files of the folder have uncommitted changes (modified, new not ignored, deleted), according to `git status
 * --porcelain`. 0 if it is not a git repo or git fails: it is unknown, and it is not over-reported.
 */
export function uncommittedChanges(abs: string): number {
  try {
    const output = execFileSync("git", ["status", "--porcelain", "-z", "--", "."], { cwd: abs, encoding: "utf8", maxBuffer: 1 << 30, stdio: ["ignore", "pipe", "ignore"] });
    let n = 0;
    const parts = output.split("\0");
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i]!;
      if (!p) continue;
      n++;
      // A rename or a copy (`R  new\0old`) brings the source path in the next entry: it is not another file.
      if (p[0] === "R" || p[0] === "C") i++;
    }
    return n;
  } catch {
    return 0;
  }
}

/** Is `p` inside `root` (already resolved)? */
const inside = (root: string, p: string) => p === root || p.startsWith(root.endsWith(sep) ? root : root + sep);

/** Classifies an entry that is a symbolic link: a file inside the repo is listed; the rest is omitted and reported. */
function symlinkTarget(absReal: string, path: string): Stats | null {
  try {
    const real = realpathSync(path);
    const st = statSync(real);
    return st.isFile() && inside(absReal, real) ? st : null;
  } catch {
    // Broken or looping (ELOOP): it never throws the index.
    return null;
  }
}

/**
 * Walks the disk when the folder is not a git repo: with `lstat` (a link to a folder is not followed, so a loop cannot
 * hang it or leave the repo), skipping `IGNORE` and nested repos.
 */
function walkDisk(abs: string, absReal: string, om: Omitted): Array<[string, Stats]> {
  const out: Array<[string, Stats]> = [];
  const walk = (rel: string) => {
    let entries: string[];
    try {
      entries = readdirSync(join(abs, rel)).sort(cmp);
    } catch {
      return;
    }
    for (const n of entries) {
      const r = rel ? `${rel}/${n}` : n;
      let st: Stats;
      try {
        st = lstatSync(join(abs, r));
      } catch {
        continue;
      }
      if (IGNORE.has(n) && st.isDirectory()) {
        if (IGNORE_GENERIC.has(n)) om.folders.set(r, -1);
        continue;
      }
      if (IGNORE.has(n)) continue;
      if (NO_CITABLE.test(n)) {
        om.names.push(r);
        continue;
      }
      if (st.isSymbolicLink()) {
        const target = symlinkTarget(absReal, join(abs, r));
        if (target) out.push([r, target]);
        else om.symlinks.push(r);
        continue;
      }
      // A repo inside the repo (a clone, a submodule) is another repo: it is indexed separately, not twice.
      if (st.isDirectory()) {
        if (!existsSync(join(abs, r, ".git"))) walk(r);
      } else if (st.isFile()) out.push([r, st]);
    }
  };
  walk("");
  return out;
}

/** Is the text minified code? Half or more of its characters are in lines longer than `MINIFIED_LINE`. */
function looksMinified(path: string, bytes: number): boolean {
  let fd: number | null = null;
  try {
    fd = openSync(path, "r");
    const buf = Buffer.alloc(bytes);
    readSync(fd, buf, 0, bytes, 0);
    const text = buf.toString("utf8");
    let long = 0;
    let start = 0;
    while (start <= text.length) {
      let end = text.indexOf("\n", start);
      if (end < 0) end = text.length;
      // Long and code-shaped (`;`, braces, consecutive parentheses): a text or a base64 image inside a hand-written
      // file does not make it minified.
      if (end - start > MINIFIED_LINE && (text.slice(start, end).match(/[;{}()]/g)?.length ?? 0) * 50 >= end - start) long += end - start;
      start = end + 1;
    }
    return long * 2 >= text.length;
  } catch {
    return false;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/** Readable listing notices: what was not read and why, with the total. */
function noticesOf(source: RepoListing["source"], om: RepoListing["omitted"], reasonDisk: string | null): string[] {
  const example = (xs: string[]) => xs.slice(0, 5).join(", ") + (xs.length > 5 ? `, … (${xs.length - 5} more)` : "");
  const out: string[] = [];
  if (source === "disk") out.push(`${reasonDisk ?? "not a git repo"}: the disk was listed, including files .gitignore would ignore`);
  if (om.large.length) out.push(`${om.large.length} files larger than the size cap (${MAX_BYTES_CODE / 1e6} MB code, ${MAX_BYTES_DATA / 1e6} MB data) were not parsed: ${example(om.large)}`);
  if (om.minified.length) out.push(`${om.minified.length} minified or bundled files were not parsed: ${example(om.minified)}`);
  if (om.folders.length) {
    const files = om.folders.reduce((s, c) => s + (c.files ?? 0), 0);
    out.push(`${om.folders.length} folders with generic build/dependency names were skipped${files ? ` (${files} files)` : ""}; if any is project code, index it with an extractor: ${example(om.folders.map((c) => `${c.folder}/`))}`);
  }
  if (om.names.length) out.push(`${om.names.length} files or folders with spaces, # or : in the name were skipped (they cannot be cited as evidence): ${example(om.names)}`);
  if (om.symlinks.length) out.push(`${om.symlinks.length} symbolic links were not followed (to a folder, out of the repo, broken or in a loop): ${example(om.symlinks)}`);
  return out;
}

/**
 * Lists the repo deterministically (ordered by code units, independent of the filesystem). With git, what git knows and
 * does not ignore; without git, the disk (and it is reported). Omits dependencies and build outputs (`IGNORE`), files
 * that are too large or minified and links that leave the repo: everything omitted stays in `listing`, with the total.
 */
export function readRepo(root: string): SourceRepo {
  const abs = resolve(root);
  let absReal = abs;
  try {
    absReal = realpathSync(abs);
  } catch {
    // The folder does not exist: the listing stays empty.
  }
  const om: Omitted = { folders: new Map(), names: [], symlinks: [], large: [], minified: [] };
  let entries: Array<[string, Stats]>;
  let source: RepoListing["source"] = "git";
  let reasonDisk: string | null = null;
  const ofGit = existsSync(abs) ? listWithGit(abs) : null;
  if (ofGit && ofGit.length) {
    entries = [];
    const repoNested = new Map<string, boolean>();
    // Package roots: the repo's and each folder with a manifest. There a `build/` or `out/` is build output.
    const packageRoots = new Set([""]);
    for (const r of ofGit) if (MANIFEST_JS_PHP.test(r) || OTHER_MANIFEST.test(r)) packageRoots.add(r.includes("/") ? r.slice(0, r.lastIndexOf("/")) : "");
    for (const r of ofGit) {
      // An unregistered nested repo comes out as a folder (`sub/`): it is another repo.
      if (r.endsWith("/")) continue;
      const parts = r.split("/");
      const ignored = parts.slice(0, -1).findIndex((p, i) => IGNORE.has(p) && (!IGNORE_GENERIC.has(p) || packageRoots.has(parts.slice(0, i).join("/"))));
      if (ignored >= 0) {
        const folder = parts.slice(0, ignored + 1).join("/");
        if (IGNORE_GENERIC.has(parts[ignored]!)) om.folders.set(folder, (om.folders.get(folder) ?? 0) + 1);
        continue;
      }
      if (IGNORE.has(parts[parts.length - 1]!)) continue;
      const badName = parts.findIndex((p) => NO_CITABLE.test(p));
      if (badName >= 0) {
        const n = parts.slice(0, badName + 1).join("/");
        if (!om.names.includes(n)) om.names.push(n);
        continue;
      }
      // A file inside a nested repo registered as a submodule does not appear; neither does one unregistered with its
      // `.git`.
      const insideNested = parts.slice(0, -1).some((_, i) => {
        const c = parts.slice(0, i + 1).join("/");
        if (!repoNested.has(c)) repoNested.set(c, existsSync(join(abs, c, ".git")));
        return repoNested.get(c)!;
      });
      if (insideNested) continue;
      let st: Stats;
      try {
        st = lstatSync(join(abs, r));
      } catch {
        continue; // Versioned but deleted from disk.
      }
      if (st.isSymbolicLink()) {
        const target = symlinkTarget(absReal, join(abs, r));
        if (target) entries.push([r, target]);
        else om.symlinks.push(r);
      } else if (st.isFile()) entries.push([r, st]);
    }
  } else {
    source = "disk";
    reasonDisk = ofGit ? "git lists no files in this folder (ignored by the enclosing repo, or empty)" : null;
    entries = walkDisk(abs, absReal, om);
  }

  const files: string[] = [];
  for (const [r, st] of entries) {
    if (!IS_LOCK.test(r) && (IS_CODE.test(r) || IS_DATA.test(r))) {
      if (st.size > (IS_CODE.test(r) ? MAX_BYTES_CODE : MAX_BYTES_DATA)) {
        om.large.push(r);
        continue;
      }
      if (IS_MINIFIED.test(r) && (NAME_MINIFIED.test(r) || (st.size >= MINIFIED_CHECK_FROM && looksMinified(join(abs, r), st.size)))) {
        om.minified.push(r);
        continue;
      }
    }
    files.push(r);
  }
  files.sort(cmp);

  const omitted: RepoListing["omitted"] = {
    folders: [...om.folders].sort(([a], [b]) => cmp(a, b)).map(([folder, n]) => ({ folder, ...(n >= 0 ? { files: n } : {}) })),
    names: om.names.sort(cmp),
    symlinks: om.symlinks.sort(cmp),
    large: om.large.sort(cmp),
    minified: om.minified.sort(cmp),
  };
  const listing: RepoListing = { source, omitted, notices: noticesOf(source, omitted, reasonDisk) };

  const folder = (a: string) => (a.includes("/") ? a.slice(0, a.lastIndexOf("/")) : "");
  const withManifest = files.filter((a) => MANIFEST_JS_PHP.test(a)).map(folder);
  const candidates = [...new Set(files.filter((a) => OTHER_MANIFEST.test(a)).map(folder))].filter((c) => !withManifest.includes(c)).sort(cmp);
  const rootIsWorkspace =
    files.includes("pnpm-workspace.yaml") ||
    files.includes("lerna.json") ||
    (files.includes("package.json") && /"workspaces"\s*:/.test(readFileSync(join(abs, "package.json"), "utf8")));
  let packages = [...new Set(withManifest)].sort(cmp);
  if (rootIsWorkspace && packages.some((p) => p !== "")) packages = packages.filter((p) => p !== "");
  if (candidates.length) packages = [...new Set([...packages, ...candidates])].sort(cmp);
  if (packages.length === 0) packages = [""];
  return { root: abs, files, packages, ...(candidates.length ? { candidates } : {}), listing };
}

/**
 * Keeps as packages those that matter: JavaScript and PHP ones always; candidates of other ecosystems and the repo
 * root, only if the index found something in them. So a Go back at the root of a repo that also has `web/` with its
 * `package.json` is not lost, and a scripts folder does not become a service.
 */
export function prunePackages(repo: SourceRepo, withData: Set<string>): SourceRepo {
  const candidates = new Set(repo.candidates ?? []);
  let packages = repo.packages.filter((p) => !candidates.has(p) || withData.has(p));
  if (withData.has("") && !packages.includes("")) packages = ["", ...packages];
  if (!packages.length) packages = [""];
  return { ...repo, packages };
}
