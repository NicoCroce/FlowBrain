import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { QueryError } from "@flowbrain/core";
import { askedNode, ownNodes, projectNode } from "./changes/runtime.js";
import type { TestPlan } from "./changes/tests-run.js";

const run = promisify(execFile);

/**
 * Installs the Node a project asks for, only when a person asks. It is the official build, checked against the sums published
 * with it, and it stays in FlowBrain's own folder: it touches neither the Node of the terminal nor any version manager.
 */
export interface NodeInstallOptions {
  env?: NodeJS.ProcessEnv;
  home?: string;
  fetch?: typeof fetch;
  platform?: NodeJS.Platform;
  arch?: string;
}

interface Release { version: string; files: string[] }

const failed = (why: string) => new QueryError("invalid_parameter", why);

/** What the list of releases and the file of each one call this machine. */
export function buildOf(platform: NodeJS.Platform, arch: string): { listed: string; suffix: string } | null {
  if (platform === "darwin") return { listed: `osx-${arch}-tar`, suffix: `darwin-${arch}.tar.gz` };
  if (platform === "linux") return { listed: `linux-${arch === "arm" ? "armv7l" : arch}`, suffix: `linux-${arch === "arm" ? "armv7l" : arch}.tar.gz` };
  if (platform === "win32") return { listed: `win-${arch}-zip`, suffix: `win-${arch}.zip` };
  return null;
}

/** The official Linux builds need glibc: they do not start in Alpine. */
function withoutGlibc(): boolean {
  if (process.platform !== "linux") return false;
  const report = process.report?.getReport() as { header?: { glibcVersionRuntime?: string } } | undefined;
  return !!report?.header && !report.header.glibcVersionRuntime;
}

const going = new Map<string, Promise<string>>();

/** Installs the newest version `fits` accepts and returns its number. */
export async function installNode(asked: string, fits: (version: string) => boolean, o: NodeInstallOptions = {}): Promise<string> {
  const env = o.env ?? process.env, platform = o.platform ?? process.platform, arch = o.arch ?? process.arch;
  const home = ownNodes(env, o.home), build = buildOf(platform, arch);
  if (!home) throw failed("there is no home folder to install Node in");
  if (!build || withoutGlibc()) throw failed(`nodejs.org has no build of Node for this machine (${platform}, ${arch}): install Node ${asked} by hand`);
  const base = (env["NVM_NODEJS_ORG_MIRROR"] || env["NODEJS_ORG_MIRROR"] || "https://nodejs.org/dist").replace(/\/+$/, ""), ask = o.fetch ?? fetch;
  const get = async (path: string, ms: number): Promise<Response> => {
    const r = await ask(`${base}/${path}`, { signal: AbortSignal.timeout(ms) }).catch((e: Error) => { throw failed(`could not reach ${base}: ${e.message}`); });
    if (!r.ok) throw failed(`${base}/${path} answered ${r.status}`);
    return r;
  };
  // The list comes newest first.
  const all = (await (await get("index.json", 30_000)).json()) as Release[], those = all.filter((x) => /^v\d+\.\d+\.\d+$/.test(x.version) && fits(x.version.slice(1)));
  if (!those.length) throw failed(`there is no published version of Node that is ${asked}`);
  const release = those.find((x) => x.files.includes(build.listed));
  if (!release) throw failed(`Node ${asked} has no build for this machine (${platform}, ${arch})`);
  const { version } = release, dest = join(home, version);
  // Asked for twice at once (two tabs, two brains), it is downloaded once.
  const doing = going.get(dest);
  if (doing) return doing;
  const work = (async () => {
    await mkdir(home, { recursive: true, mode: 0o700 });
    const tmp = await mkdtemp(join(home, ".installing-"));
    try {
      const name = `node-${version}-${build.suffix}`;
      const sum = (await (await get(`${version}/SHASUMS256.txt`, 30_000)).text()).split("\n").map((l) => l.trim().split(/\s+/)).find((l) => l[1] === name)?.[0];
      if (!sum) throw failed(`${name} is not among the sums published for Node ${version}`);
      const bytes = Buffer.from(await (await get(`${version}/${name}`, 10 * 60_000)).arrayBuffer().catch((e: Error) => { throw failed(`the download of ${name} was cut: ${e.message}`); }));
      if (createHash("sha256").update(bytes).digest("hex") !== sum) throw failed(`${name} does not match its published sum: it was not installed`);
      const archive = join(tmp, name), out = join(tmp, "out");
      await writeFile(archive, bytes);
      await mkdir(out);
      // The tar of Windows opens a zip; the one Git brings does not.
      const tar = platform === "win32" ? join(env["SystemRoot"] || "C:\\Windows", "System32", "tar.exe") : "tar";
      await run(tar, ["-xf", archive, "-C", out, "--strip-components=1"]).catch((e: Error) => { throw failed(`${name} could not be unpacked: ${e.message}`); });
      const said = await run(platform === "win32" ? join(out, "node.exe") : join(out, "bin", "node"), ["--version"]).then((r) => r.stdout.trim(), (e: Error) => { throw failed(`Node ${version} was downloaded but does not start on this machine: ${e.message}`); });
      if (said !== version) throw failed(`the downloaded Node says it is ${said} and not ${version}`);
      await rm(dest, { recursive: true, force: true });
      await rename(out, dest);
      return version.slice(1);
    } finally {
      await rm(tmp, { recursive: true, force: true });
      // What an installation that was cut (the app closed) left behind.
      for (const x of await readdir(home).catch(() => [] as string[])) {
        if (!x.startsWith(".installing-")) continue;
        const s = await stat(join(home, x)).catch(() => null);
        if (s && Date.now() - s.mtimeMs > 60 * 60_000) await rm(join(home, x), { recursive: true, force: true });
      }
    }
  })();
  going.set(dest, work);
  try {
    return await work;
  } finally {
    going.delete(dest);
  }
}

/** Installs what the projects of these plans ask for and is not on this machine. */
export async function installMissing(plans: TestPlan[], o: NodeInstallOptions = {}): Promise<void> {
  for (const p of plans) {
    if (!p.node || p.node.found) continue;
    // Another plan of the same project may have just brought it.
    const now = await projectNode(p.folder, p.root, { ...(o.env ? { env: o.env } : {}), ...(o.home ? { home: o.home } : {}) }), a = await askedNode(p.folder, p.root);
    if (a && now && !now.found) await installNode(a.asked, a.fits, o);
  }
}
