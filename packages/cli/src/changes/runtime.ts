import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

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

/** The version a project asks for, in the nearest folder that says one. An alias (`lts/*`) or a range says none exactly. */
async function askedIn(folder: string, root: string): Promise<{ asked: string; from: string } | null> {
  const top = await repositoryTop(root);
  for (let d = resolve(folder); ; d = dirname(d)) {
    for (const name of [".nvmrc", ".node-version"]) {
      const v = (await text(join(d, name)))?.split("\n").map((l) => l.replace(/#.*$/, "").trim()).find(Boolean);
      if (v && VERSION.test(v)) return { asked: VERSION.exec(v)![1]!, from: name };
    }
    const tools = /^\s*node(?:js)?\s+v?(\d+(?:\.\d+){0,2})\s*$/m.exec((await text(join(d, ".tool-versions"))) ?? "");
    if (tools) return { asked: tools[1]!, from: ".tool-versions" };
    try {
      const v = (JSON.parse((await text(join(d, "package.json"))) ?? "{}") as { volta?: { node?: unknown } }).volta?.node;
      if (typeof v === "string" && VERSION.test(v)) return { asked: VERSION.exec(v)![1]!, from: "package.json (volta)" };
    } catch { /* not a readable manifest */ }
    if (d === top || dirname(d) === d) return null;
  }
}

/** Folders where version managers keep each installed version, by its number. */
function installs(env: NodeJS.ProcessEnv, home: string): string[] {
  return [
    join(env["NVM_DIR"] || join(home, ".nvm"), "versions/node"), ...(env["NVM_HOME"] ? [env["NVM_HOME"]] : []),
    ...(env["FNM_DIR"] ? [join(env["FNM_DIR"], "node-versions")] : []), join(home, ".local/share/fnm/node-versions"), join(home, "Library/Application Support/fnm/node-versions"),
    join(env["VOLTA_HOME"] || join(home, ".volta"), "tools/image/node"), join(env["ASDF_DATA_DIR"] || join(home, ".asdf"), "installs/nodejs"), join(env["MISE_DATA_DIR"] || join(home, ".local/share/mise"), "installs/node"),
  ];
}

export async function projectNode(folder: string, root: string, o: { env?: NodeJS.ProcessEnv; home?: string; current?: string } = {}): Promise<ProjectNode | null> {
  const want = await askedIn(folder, root), current = o.current ?? process.versions.node;
  if (!want) return null;
  const fits = (v: string) => v === want.asked || v.startsWith(`${want.asked}.`);
  if (fits(current)) return { ...want, version: current, bin: null, found: true };
  const all: Array<{ v: string; bin: string }> = [];
  for (const dir of installs(o.env ?? process.env, o.home ?? homedir())) {
    for (const name of await readdir(dir).catch(() => [] as string[])) {
      const v = VERSION.exec(name)?.[1];
      if (!v || v.split(".").length < 3) continue;
      for (const bin of [join(dir, name, "bin"), join(dir, name, "installation/bin"), join(dir, name)]) if ((await isFile(join(bin, "node"))) || (await isFile(join(bin, "node.exe")))) { all.push({ v, bin }); break; }
    }
  }
  all.sort((a, b) => newest(a.v, b.v));
  // The exact one or, if it is not there, the newest of the same major: the one that behaves the most like it.
  const major = want.asked.split(".")[0]!, hit = all.find((x) => fits(x.v)) ?? (current.split(".")[0] === major ? null : all.find((x) => x.v.split(".")[0] === major));
  if (hit) return { ...want, version: hit.v, bin: hit.bin, found: true };
  return { ...want, version: current, bin: null, found: current.split(".")[0] === major };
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
