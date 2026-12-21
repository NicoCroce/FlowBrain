import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, posix, win32 } from "node:path";
import { configHome } from "@flowbrain/core";
import { quotes } from "./init.js";

/**
 * Starting the app with the computer: one file of the person's own session, in the place each system reads. Turning it on
 * writes it and turning it off deletes it; nothing is installed as a service of the machine.
 */

const LABEL = "com.flowbrain.app";
const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function autostartPlan(platform: NodeJS.Platform, words: string[], env: NodeJS.ProcessEnv = process.env, home = homedir()): { file: string; text: string } | null {
  // A session starts with a minimal PATH: without the person's, neither git nor the agents would be found.
  const path = env["PATH"] ?? "";
  if (platform === "darwin")
    return {
      file: posix.join(home, "Library/LaunchAgents", `${LABEL}.plist`),
      text: `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array>${words.map((w) => `<string>${xml(w)}</string>`).join("")}</array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>${xml(path)}</string></dict>
  <key>WorkingDirectory</key><string>${xml(home)}</string>
  <key>RunAtLoad</key><true/>
</dict>
</plist>
`,
    };
  if (platform === "win32") {
    const app = env["APPDATA"] ?? win32.join(home, "AppData", "Roaming");
    // Through a script host: a `.cmd` would leave a black window open.
    const line = words.map((w) => `"${w}"`).join(" ").replace(/"/g, '""');
    return { file: win32.join(app, "Microsoft", "Windows", "Start Menu", "Programs", "Startup", "FlowBrain.vbs"), text: `CreateObject("WScript.Shell").Run "${line}", 0, False\r\n` };
  }
  const base = configHome({ HOME: home, ...env }, platform);
  // In a `.desktop`, `%` starts a field: it is written twice.
  const exec = ["env", `PATH=${path}`, ...words].map((w) => quotes(w, "win32").replace(/%/g, "%%")).join(" ");
  return base ? { file: join(base, "autostart", "flowbrain.desktop"), text: `[Desktop Entry]\nType=Application\nName=FlowBrain\nExec=${exec}\nTerminal=false\nX-GNOME-Autostart-enabled=true\n` } : null;
}

export async function autostartState(words: string[]): Promise<{ on: boolean; file: string | null }> {
  const p = autostartPlan(process.platform, words);
  return { on: !!p && (await readFile(p.file, "utf8").then(() => true, () => false)), file: p?.file ?? null };
}

export async function setAutostart(on: boolean, words: string[]): Promise<{ on: boolean; file: string | null }> {
  const p = autostartPlan(process.platform, words);
  if (!p) throw new Error("this system has no known place for it");
  if (on) {
    await mkdir(process.platform === "win32" ? win32.dirname(p.file) : posix.dirname(p.file), { recursive: true });
    await writeFile(p.file, p.text);
  } else await rm(p.file, { force: true });
  return autostartState(words);
}
