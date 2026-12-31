import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";
import { spawnCommand } from "@flowbrain/core";
import { onPath } from "./acp.js";
import { quotes } from "./init.js";

/**
 * Opens a console window of the system with a command already running in a folder. The app uses it for the full analysis:
 * the agent asks and requests permissions there, as when it is started by hand.
 */

/** The command line that does it by hand, for when no window can be opened. */
export const commandLine = (words: string[], cwd: string, platform: NodeJS.Platform = process.platform): string =>
  platform === "win32" ? `cd /d ${quotes(cwd, platform)} && ${words.map((w) => quotes(w, platform)).join(" ")}` : `cd ${quotes(cwd, platform)} && ${words.map((w) => quotes(w, platform)).join(" ")}`;

/** The script the window runs, and how it is opened. `null` when the system has no known console. */
export function consolePlan(platform: NodeJS.Platform, script: string, has: (command: string) => boolean): { program: string; args: string[] } | null {
  // macOS opens a `.command` with the person's terminal (Terminal, or the one they chose for these files).
  if (platform === "darwin") return { program: "open", args: [script] };
  if (platform === "win32") return { program: "cmd.exe", args: ["/d", "/c", "start", "FlowBrain", "cmd.exe", "/k", script] };
  for (const [program, args] of [["x-terminal-emulator", ["-e", script]], ["gnome-terminal", ["--", script]], ["konsole", ["-e", script]], ["xfce4-terminal", ["-x", script]], ["kitty", [script]], ["alacritty", ["-e", script]], ["xterm", ["-e", script]]] as Array<[string, string[]]>)
    if (has(program)) return { program, args };
  return null;
}

export const scriptText = (words: string[], cwd: string, platform: NodeJS.Platform = process.platform): string =>
  platform === "win32"
    ? `@echo off\r\nchcp 65001 >nul\r\n${commandLine(words, cwd, platform)}\r\n`
    // The window stays open at the end, with the person's shell in the project.
    : `#!/bin/sh\nrm -f "$0"\n${commandLine(words, cwd, platform)}\ncd ${quotes(cwd, platform)}\nexec "\${SHELL:-/bin/sh}"\n`;

/** Opens the window. `null` if it did; otherwise, why. */
export async function openConsole(words: string[], cwd: string): Promise<string | null> {
  const dir = join(tmpdir(), "flowbrain-console");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const script = join(dir, `flowbrain-${randomBytes(4).toString("hex")}.${process.platform === "darwin" ? "command" : process.platform === "win32" ? "cmd" : "sh"}`);
  const plan = consolePlan(process.platform, script, (c) => onPath(c) !== null);
  if (!plan) return "no known console on this system";
  await writeFile(script, scriptText(words, cwd), { mode: 0o700 });
  return new Promise((done) => {
    const p = spawnCommand(plan.program, plan.args, { cwd, stdio: "ignore", detached: process.platform === "linux" });
    const failed = (why: string) => void rm(script, { force: true }).finally(() => done(why));
    p.on("error", (e) => failed(e.message));
    // `open` ends at once; a Linux terminal stays for as long as its window.
    const opened = setTimeout(() => {
      p.unref();
      done(null);
    }, 3_000);
    p.on("exit", (code) => {
      clearTimeout(opened);
      if (code) failed(`${plan.program} exited with code ${code}`);
      else done(null);
    });
  });
}
