import { readFileSync } from "node:fs";
import { git } from "./changes/git.js";
import { VERSION } from "./init.js";
import { isNewer, lastPublished, repoFlowbrain } from "./menu.js";
import { FINGERPRINT, fingerprintDev } from "./viewer-server.js";

/**
 * What the app's header says about FlowBrain itself. `restart`: the code on disk is no longer the one that is running (it was
 * updated from a terminal, or edited), and it only needs to start again. `update`: there is something newer to bring.
 */
export interface News {
  restart: boolean;
  /** The version published, or `true` when the repository it runs from has new commits. */
  update: string | true | null;
}

/** The version of the installed package, which `npm install -g` may have changed under the running process. */
const installed = (): string | null => {
  try {
    return (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version?: string }).version ?? null;
  } catch {
    return null;
  }
};

/** Whether the branch it runs from has commits here that the clone lacks. It only asks the remote: it brings nothing. */
export async function commitsWaiting(repo: string): Promise<boolean> {
  const line = async (...a: string[]) => (await git(repo, a, { timeoutMs: 10_000 })).trim();
  try {
    const branch = await line("symbolic-ref", "--short", "HEAD");
    const [remote, ref] = await Promise.all([line("config", `branch.${branch}.remote`), line("config", `branch.${branch}.merge`)]);
    const head = (await line("ls-remote", "--", remote, ref)).split(/\s/)[0];
    if (!head) return false;
    return !(await line("merge-base", "--is-ancestor", head, "HEAD").then(() => true, () => false));
  } catch {
    return false;
  }
}

const HOURS = 3_600_000;
let asked: { at: number; update: Promise<News["update"]> } | null = null;

export async function news(env: NodeJS.ProcessEnv = process.env): Promise<News> {
  const dev = VERSION === "dev", now = dev ? fingerprintDev() : installed();
  if (!asked || Date.now() - asked.at > 6 * HOURS)
    asked = {
      at: Date.now(),
      update:
        env["FLOWBRAIN_NO_UPDATE_CHECK"] !== undefined ? Promise.resolve(null)
        : dev ? commitsWaiting(repoFlowbrain()).then((x) => x || null)
        : lastPublished(env, true).then((v) => (v && isNewer(v, VERSION) ? v : null)),
    };
  const restart = now !== null && now !== FINGERPRINT;
  // Already on disk: it is not to be brought again, only started.
  return { restart, update: restart ? null : await asked.update };
}
