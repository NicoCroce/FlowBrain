import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { configHome } from "@flowbrain/core";

/**
 * With which Node the tests of a project run: the one the project asks for, if it is installed, and not the one of the
 * terminal that opened the viewer. With another major version, tests can fail for reasons that are not in the code (Node 25
 * brings a global `localStorage` that hides the one of jsdom).
 */

export interface ProjectNode {
  /** As the project writes it. */
  asked: string;
  /** File that says it, by its name. */
  from: string;
  /** The version that runs. */
  version: string;
  /** Folder of its `node`, to go first in the PATH. `null`: it is the current one. */
  bin: string | null;
  /** It is the one asked for. With `false`, it is not installed and the current one runs. */
  found: boolean;
}

const text = (p: string) => readFile(p, "utf8").catch(() => null);
const isFile = (p: string) => stat(p).then((s) => s.isFile(), () => false);
const VERSION = /^v?(\d+(?:\.\d+){0,2})$/;
const parts = (v: string) => v.split(".").map(Number);
const newest = (a: string, b: string) => { const [x, y] = [parts(a), parts(b)]; for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0); return 0; };

/** The folder of the git repository that holds `root`, which may be a subfolder of it (a package of a monorepo). Without git, `root`. */
async function repositoryTop(root: string): Promise<string> {
  for (let d = resolve(root); ; d = dirname(d)) {
    if (await stat(join(d, ".git")).then(() => true, () => false)) return d;
    if (dirname(d) === d) return resolve(root);
  }
}

export interface AskedNode {
  asked: string;
  from: string;
  /** Whether a version is one of those it asks for. */
  fits(version: string): boolean;
  /** It names one version (`22.12.0`, `22`), so another one of the same major is close enough. */
  major: string | null;
}

/** The names Node gives to its long-term versions: `.nvmrc` may say `lts/jod`. */
const LTS: Record<string, string> = { argon: "4", boron: "6", carbon: "8", dubnium: "10", erbium: "12", fermium: "14", gallium: "16", hydrogen: "18", iron: "20", jod: "22", krypton: "24" };

/** What a range of `engines` accepts. `null`: it is not one that can be read. */
export function nodeRange(text: string): ((version: string) => boolean) | null {
  type Test = (v: number[]) => boolean;
  const cmp = (a: number[], b: number[]) => { for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) - (b[i] ?? 0); return 0; };
  const one = (word: string): Test | null => {
    const m = /^(>=|<=|>|<|=|\^|~)?v?(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?$/.exec(word);
    if (!m) return null;
    const n: number[] = [];
    for (const x of m.slice(2)) { if (x === undefined || !/^\d+$/.test(x)) break; n.push(Number(x)); }
    if (!n.length) return () => true;
    // `22` is from 22.0.0 up to 23.0.0: the first one after what was written.
    const low = n, after = n.length === 1 ? [n[0]! + 1] : n.length === 2 ? [n[0]!, n[1]! + 1] : [n[0]!, n[1]!, n[2]! + 1];
    const until = m[1] === "^" ? [n[0]! + 1] : m[1] === "~" && n.length > 1 ? [n[0]!, n[1]! + 1] : after;
    if (m[1] === ">=") return (v) => cmp(v, low) >= 0;
    if (m[1] === ">") return (v) => cmp(v, after) >= 0;
    if (m[1] === "<") return (v) => cmp(v, low) < 0;
    if (m[1] === "<=") return (v) => cmp(v, after) < 0;
    return (v) => cmp(v, low) >= 0 && cmp(v, until) < 0;
  };
  const any: Test[][] = [];
  for (const part of text.split("||")) {
    const words = part.trim().replace(/^(\S+)\s+-\s+(\S+)$/, ">=$1 <=$2").replace(/(>=|<=|>|<|=|\^|~)\s+/g, "$1").split(/\s+/).filter(Boolean), all = words.map(one);
    if (!all.length || all.some((t) => !t)) return null;
    any.push(all as Test[]);
  }
  return (v) => any.some((all) => all.every((t) => t(parts(v))));
}

function read(said: string, from: string): AskedNode | null {
  const v = VERSION.exec(said)?.[1] ?? LTS[/^lts\/(\w+)$/i.exec(said)?.[1]?.toLowerCase() ?? ""];
  if (v) return { asked: VERSION.test(said) ? v : said, from, major: v.split(".")[0]!, fits: (x) => x === v || x.startsWith(`${v}.`) };
  const fits = /\d/.test(said) ? nodeRange(said) : null;
  return fits && { asked: said, from, major: null, fits };
}

/**
 * The version a project asks for, in the nearest folder that says one: first the files that choose it, and only without any of
 * them the range its manifest accepts. An alias that changes with time (`lts/*`, `node`) says none.
 */
export async function askedNode(folder: string, root: string): Promise<AskedNode | null> {
  const top = await repositoryTop(root), manifests: Array<Record<string, unknown>> = [];
  for (let d = resolve(folder); ; d = dirname(d)) {
    for (const name of [".nvmrc", ".node-version"]) {
      const v = (await text(join(d, name)))?.split("\n").map((l) => l.replace(/#.*$/, "").trim()).find(Boolean), a = v && read(v, name);
      if (a) return a;
    }
    const tools = /^\s*node(?:js)?\s+v?(\d+(?:\.\d+){0,2})\s*$/m.exec((await text(join(d, ".tool-versions"))) ?? "");
    if (tools) return read(tools[1]!, ".tool-versions");
    for (const name of ["mise.toml", ".mise.toml"]) {
      const m = /^\s*(?:node|nodejs)\s*=\s*["']v?(\d+(?:\.\d+){0,2})["']/m.exec((await text(join(d, name))) ?? "");
      if (m) return read(m[1]!, name);
    }
    try {
      const j = JSON.parse((await text(join(d, "package.json"))) ?? "{}") as Record<string, unknown>, v = (j["volta"] as { node?: unknown } | undefined)?.node;
      if (typeof v === "string" && VERSION.test(v)) return read(v, "package.json (volta)");
      manifests.push(j);
    } catch { /* not a readable manifest */ }
    if (d === top || dirname(d) === d) break;
  }
  for (const j of manifests) {
    const dev = (j["devEngines"] as { runtime?: unknown } | undefined)?.runtime, own = (Array.isArray(dev) ? dev : [dev]).find((x) => (x as { name?: unknown } | undefined)?.name === "node") as { version?: unknown } | undefined;
    for (const [v, from] of [[own?.version, "package.json (devEngines)"], [(j["engines"] as { node?: unknown } | undefined)?.node, "package.json (engines)"]] as const) {
      const a = typeof v === "string" ? read(v.trim(), from) : null;
      if (a) return a;
    }
  }
  return null;
}

/** Where FlowBrain keeps the versions it installs, apart from those of the person. `null`: there is no home to write in. */
export function ownNodes(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string | null {
  const base = configHome({ HOME: home, ...env });
  return base && join(base, "flowbrain", "node");
}

/** Folders where version managers keep each installed version, by its number. */
function installs(env: NodeJS.ProcessEnv, home: string): string[] {
  const own = ownNodes(env, home);
  return [
    join(env["NVM_DIR"] || join(home, ".nvm"), "versions/node"), ...(env["NVM_HOME"] ? [env["NVM_HOME"]] : []),
    ...(env["FNM_DIR"] ? [join(env["FNM_DIR"], "node-versions")] : []), join(home, ".local/share/fnm/node-versions"), join(home, "Library/Application Support/fnm/node-versions"),
    join(env["VOLTA_HOME"] || join(home, ".volta"), "tools/image/node"), join(env["ASDF_DATA_DIR"] || join(home, ".asdf"), "installs/nodejs"), join(env["MISE_DATA_DIR"] || join(home, ".local/share/mise"), "installs/node"),
    ...(own ? [own] : []),
  ];
}

export async function projectNode(folder: string, root: string, o: { env?: NodeJS.ProcessEnv; home?: string; current?: string } = {}): Promise<ProjectNode | null> {
  const a = await askedNode(folder, root), current = o.current ?? process.versions.node;
  if (!a) return null;
  const want = { asked: a.asked, from: a.from };
  if (a.fits(current)) return { ...want, version: current, bin: null, found: true };
  const all: Array<{ v: string; bin: string }> = [];
  for (const dir of installs(o.env ?? process.env, o.home ?? homedir())) {
    for (const name of await readdir(dir).catch(() => [] as string[])) {
      const v = VERSION.exec(name)?.[1];
      if (!v || v.split(".").length < 3) continue;
      for (const bin of [join(dir, name, "bin"), join(dir, name, "installation/bin"), join(dir, name)]) if ((await isFile(join(bin, "node"))) || (await isFile(join(bin, "node.exe")))) { all.push({ v, bin }); break; }
    }
  }
  all.sort((x, y) => newest(x.v, y.v));
  // The exact one or, if it is not there, the newest of the same major: the one that behaves the most like it.
  const near = a.major !== null && current.split(".")[0] === a.major;
  const hit = all.find((x) => a.fits(x.v)) ?? (near || a.major === null ? null : all.find((x) => x.v.split(".")[0] === a.major));
  if (hit) return { ...want, version: hit.v, bin: hit.bin, found: true };
  return { ...want, version: current, bin: null, found: near };
}

/** The package of an import that could not be resolved, if what failed was that. */
export function missingImport(error: string): string | null {
  const m = /Failed to resolve import ["']([^"']+)["']|Cannot find (?:module|package) ["']([^"']+)["']|Could not resolve ["']([^"']+)["']|Failed to load url (\S+)/.exec(error), id = m && (m[1] ?? m[2] ?? m[3] ?? m[4]);
  if (!id || /^(?:[./~#]|node:|[A-Za-z]:|file:)/.test(id)) return null;
  return id.split("/").slice(0, id.startsWith("@") ? 2 : 1).join("/");
}

/** The packages a project says it needs, from a folder up to its root: one of them that is missing is not an error of the code. */
export async function declaredPackages(folder: string, root: string): Promise<Set<string>> {
  const out = new Set<string>();
  for (let d = resolve(folder); ; d = dirname(d)) {
    try {
      const j = JSON.parse((await text(join(d, "package.json"))) ?? "{}") as Record<string, unknown>;
      for (const k of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) if (j[k] && typeof j[k] === "object") for (const n of Object.keys(j[k] as object)) out.add(n);
    } catch { /* not a readable manifest */ }
    if (d === resolve(root) || dirname(d) === d) return out;
  }
}
