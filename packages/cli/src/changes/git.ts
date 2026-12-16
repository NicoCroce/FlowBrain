import { execFile } from "node:child_process";
import { maskSecrets } from "@flowbrain/core";

/**
 * The only way the Changes modules talk to git: `execFile` (no shell, so no argument is ever interpreted), no prompts that
 * would hang a server with nobody to answer, a stable language for parsing and no optional locks (reading must never make
 * the user's own `git status` wait or fail).
 */

const GIB = 1024 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 120_000;

export interface GitOptions {
  timeoutMs?: number;
  /** Exit codes accepted besides 0 (`merge-base --is-ancestor` answers 1 for "no"). */
  ok?: number[];
  env?: Record<string, string>;
  /** Written to the standard input of git. */
  input?: string;
}

/** Credentials that may travel in a URL inside git's own messages: `scheme://user:pass@` and `scheme://token@`. */
export function hideCredentials(text: string): string {
  return maskSecrets(text).replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, "$1");
}

export async function git(cwd: string, args: string[], options: GitOptions = {}): Promise<string> {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C", GIT_OPTIONAL_LOCKS: "0", ...options.env };
  // The user's own ssh command wins: they may need a jump host or a key agent that this default would break.
  if (!process.env["GIT_SSH_COMMAND"]) env["GIT_SSH_COMMAND"] = "ssh -oBatchMode=yes -oConnectTimeout=10";
  const ok = options.ok ?? [];
  return new Promise<string>((resolve, reject) => {
    const child = execFile("git", args, { cwd, env, maxBuffer: GIB, encoding: "utf8", timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS, windowsHide: true }, (err, stdout, stderr) => {
      if (!err) return resolve(stdout);
      const code = typeof err.code === "number" ? err.code : null;
      if (code !== null && ok.includes(code)) return resolve(stdout);
      const sub = args.find((a) => /^[a-z][a-z-]*$/.test(a)) ?? "command";
      const why = hideCredentials((stderr || err.message).trim()).slice(-2000);
      reject(Object.assign(new Error(`git ${sub} failed${code !== null ? ` (${code})` : ""}: ${why}`), { exitCode: code }));
    });
    child.stdin?.on("error", () => {});
    child.stdin?.end(options.input ?? "");
  });
}

/** Runs `fn` over `items` with at most `limit` at a time; the results keep the order of `items`. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i]!, i);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}
