import { spawn, spawnSync, type ChildProcess, type SpawnOptions, type SpawnSyncOptions, type SpawnSyncReturns } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter as nativeDelimiter, join, posix, win32 } from "node:path";

/**
 * Operating-system differences (issue #1) in one place: how a program is launched, how the browser is opened, how a child
 * process is stopped, where the per-user configuration lives and which end-of-line a file uses. Every function takes the
 * platform as a parameter so they can be tested for Windows from any machine.
 */

export interface SpawnPlan {
  command: string;
  args: string[];
  /** Pass the arguments to Windows untouched: they were already quoted for `cmd.exe`. */
  windowsVerbatimArguments?: boolean;
}

/** Programs that on Windows are `.cmd` shims (npm packages), not executables: they must go through `cmd.exe`. */
const SHIMS = new Set(["npm", "npx", "pnpm", "yarn", "claude", "codex", "opencode", "code", "tsx", "flowbrain", "cursor", "windsurf"]);

/** Resolves `command` against PATH and PATHEXT the way `cmd.exe` does. `null` when it is not found. */
export function resolveOnWindows(command: string, env: NodeJS.ProcessEnv = process.env, exists: (p: string) => boolean = existsSync): string | null {
  const exts = (env["PATHEXT"] ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean);
  const hasExt = /\.[a-z0-9]{1,4}$/i.test(command);
  const dirs = win32.isAbsolute(command) || /[\\/]/.test(command) ? [""] : (env["PATH"] ?? env["Path"] ?? "").split(";").filter(Boolean);
  for (const d of dirs) {
    const base = d ? win32.join(d, command) : command;
    for (const e of hasExt ? ["", ...exts] : exts) if (exists(base + e)) return base + e;
  }
  return null;
}

/** One argument quoted for `cmd.exe` (also when a `.cmd` shim re-parses it): quotes doubled, metacharacters escaped with `^`. */
export function quoteForCmd(arg: string): string {
  let s = arg.replace(/\r?\n|\r/g, " ");
  s = s.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, "$1$1");
  s = `"${s}"`;
  // Twice: once for `cmd.exe /c`, once for the batch file of the shim.
  return s.replace(/([()\][%!^"`<>&|;, *?])/g, "^$1").replace(/([()\][%!^"`<>&|;, *?])/g, "^$1");
}

/**
 * How to start `command args…` on `platform`. Elsewhere it is the command as it is. On Windows a `.cmd`/`.bat` (and the usual
 * npm shims) cannot be started directly (Node refuses since the BatBadBut fix, and without a shell it does not find them),
 * so it goes through `cmd.exe` with every argument quoted: nothing is concatenated unquoted into a shell line.
 * Real executables (`git.exe`, `node.exe`) are started directly.
 */
export function commandFor(platform: NodeJS.Platform, command: string, args: string[], opts: { env?: NodeJS.ProcessEnv; exists?: (p: string) => boolean } = {}): SpawnPlan {
  if (platform !== "win32") return { command, args };
  const found = resolveOnWindows(command, opts.env, opts.exists);
  const shim = found ? /\.(cmd|bat)$/i.test(found) : SHIMS.has(command.toLowerCase().replace(/\.(cmd|bat)$/, "")) || /\.(cmd|bat)$/i.test(command);
  if (!shim) return { command: found ?? command, args };
  const line = [found ?? command, ...args].map((a, i) => (i === 0 ? (/[\s&|<>^()%!"]/.test(a) ? `"${a}"` : a) : quoteForCmd(a))).join(" ");
  return { command: opts.env?.["ComSpec"] ?? "cmd.exe", args: ["/d", "/s", "/c", `"${line}"`], windowsVerbatimArguments: true };
}

/** `spawn` through `commandFor`: the same call on every platform (`.cmd` shims included). */
export function spawnCommand(command: string, args: string[], options: SpawnOptions = {}, platform: NodeJS.Platform = process.platform): ChildProcess {
  const plan = commandFor(platform, command, args);
  return spawn(plan.command, plan.args, plan.windowsVerbatimArguments ? { ...options, windowsVerbatimArguments: true } : options);
}

/** `spawnSync` through `commandFor`. */
export function spawnSyncCommand(command: string, args: string[], options: SpawnSyncOptions = {}, platform: NodeJS.Platform = process.platform): SpawnSyncReturns<string | Buffer> {
  const plan = commandFor(platform, command, args);
  return spawnSync(plan.command, plan.args, plan.windowsVerbatimArguments ? { ...options, windowsVerbatimArguments: true } : options);
}

/** A shell line (`claude mcp add … -- cmd serve`) as a program and arguments: `sh -c` on POSIX; on Windows the line is split into words. */
export function shellLine(platform: NodeJS.Platform, line: string): { program: string; args: string[] } {
  if (platform !== "win32") return { program: "sh", args: ["-c", line] };
  const words = splitWords(line);
  return { program: words[0] ?? "", args: words.slice(1) };
}

/** Splits a command into words, respecting single and double quotes (`quotes` writes either, depending on the platform). */
export function splitWords(cmd: string): string[] {
  const out: string[] = [];
  const re = /'((?:[^']|'\\'')*)'|"((?:[^"\\]|\\.)*)"|(\S+)/g;
  for (const m of cmd.matchAll(re)) out.push(m[1] !== undefined ? m[1].replace(/'\\''/g, "'") : m[2] !== undefined ? m[2].replace(/\\"/g, '"') : m[3]!);
  return out;
}

/** The program and arguments that open a URL or a file in the default application of the platform. */
export function openCommand(platform: NodeJS.Platform, target: string): SpawnPlan {
  if (platform === "darwin") return { command: "open", args: [target] };
  // Like `cmd /c start "" <url>` but without a shell: nothing in the target is ever parsed as a command (`&`, `%`, quotes), and the
  // arguments go through Node's normal quoting, so the plan works wherever a plain program + arguments is accepted.
  if (platform === "win32") return { command: "rundll32", args: ["url.dll,FileProtocolHandler", target] };
  return { command: "xdg-open", args: [target] };
}

/** The program and arguments that stop a process and its children by pid (Windows has no process groups or negative pids). */
export function killTreeCommand(platform: NodeJS.Platform, pid: number): SpawnPlan | null {
  return platform === "win32" ? { command: "taskkill", args: ["/pid", String(pid), "/T", "/F"] } : null;
}

/** Stops a child process; on Windows also its children (`taskkill /T`), because `kill()` there only ends the shell. Never throws. */
export function killChild(child: { pid?: number | undefined; kill(signal?: NodeJS.Signals): boolean }, platform: NodeJS.Platform = process.platform): void {
  try {
    const tree = child.pid ? killTreeCommand(platform, child.pid) : null;
    if (tree) spawnSync(tree.command, tree.args, { stdio: "ignore", timeout: 10_000 });
    else child.kill("SIGTERM");
  } catch {
    /* already gone */
  }
}

/** The home folder: the OS's, not `process.env.HOME` (which Windows does not set). */
export const homeDir = (env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | null => {
  if (platform === "win32") return env["USERPROFILE"] ?? (env["HOMEDRIVE"] && env["HOMEPATH"] ? env["HOMEDRIVE"] + env["HOMEPATH"] : null) ?? env["HOME"] ?? null;
  return env["HOME"] ?? null;
};

/** The per-user folder for FlowBrain's configuration: `$XDG_CONFIG_HOME` or `~/.config` (Linux, macOS), `%APPDATA%` (Windows). `null` without a home. */
export function configHome(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | null {
  if (env["XDG_CONFIG_HOME"]) return env["XDG_CONFIG_HOME"];
  if (platform === "win32") {
    if (env["APPDATA"]) return env["APPDATA"];
    const h = homeDir(env, platform);
    return h ? win32.join(h, "AppData", "Roaming") : null;
  }
  const h = homeDir(env, platform);
  return h ? posix.join(h, ".config") : null;
}

/** Directories where a user-level command can be left, in order of preference, and the one used when none is in the PATH. */
export function binDirs(platform: NodeJS.Platform, env: NodeJS.ProcessEnv = process.env, home: string = homedir()): { candidates: string[]; fallback: string } {
  if (platform === "win32") {
    const npm = env["APPDATA"] ? win32.join(env["APPDATA"], "npm") : null;
    const local = env["LOCALAPPDATA"] ? win32.join(env["LOCALAPPDATA"], "Microsoft", "WindowsApps") : null;
    const own = win32.join(home, ".local", "bin");
    return { candidates: [npm, local].filter((x): x is string => !!x), fallback: own };
  }
  const local = join(home, ".local/bin");
  return { candidates: ["/opt/homebrew/bin", "/usr/local/bin", local], fallback: local };
}

/** The wrapper script that makes `flowbrain` a command: `.cmd` on Windows, an `sh` script elsewhere. */
export function wrapperScript(platform: NodeJS.Platform, command: string): { name: string; content: string; executable: boolean } {
  if (platform === "win32") return { name: "flowbrain.cmd", content: `@echo off\r\nrem Written by \`flowbrain install\`.\r\n${command} %*\r\n`, executable: false };
  return { name: "flowbrain", content: `#!/bin/sh\n# Written by \`flowbrain install\`.\nexec ${command} "$@"\n`, executable: true };
}

/** The PATH entries of an environment, with the separator of the platform. */
export const pathEntries = (value: string | undefined, platform: NodeJS.Platform = process.platform): string[] =>
  (value ?? "").split(platform === "win32" ? ";" : nativeDelimiter).filter(Boolean);

/** The end of line a text uses: `\r\n` when it has any, `\n` otherwise. */
export const eolOf = (text: string): "\r\n" | "\n" => (text.includes("\r\n") ? "\r\n" : "\n");

/** Text with `\n` turned into the given end of line (a no-op for `\n`). Apply it to what is written into a file that used `\r\n`. */
export const withEol = (text: string, eol: "\r\n" | "\n"): string => (eol === "\n" ? text : text.replace(/\r?\n/g, "\r\n"));
