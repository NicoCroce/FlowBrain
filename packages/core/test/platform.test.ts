import { describe, expect, it } from "vitest";
import { binDirs, commandFor, configHome, eolOf, homeDir, killTreeCommand, normalizeEol, openCommand, pathEntries, quoteForCmd, renameRetrying, resolveOnWindows, shellLine, splitWords, withEol, wrapperScript } from "../src/index.js";

const ENV = { PATH: "C:\\Windows\\System32;C:\\Users\\me\\AppData\\Roaming\\npm;C:\\Program Files\\Git\\cmd", PATHEXT: ".COM;.EXE;.BAT;.CMD" };
const present = (...files: string[]) => (p: string) => files.includes(p);

describe("commandFor", () => {
  it("leaves the command as it is on macOS and Linux", () => {
    expect(commandFor("darwin", "npm", ["install", "-g", "x"])).toEqual({ command: "npm", args: ["install", "-g", "x"] });
    expect(commandFor("linux", "claude", ["-p", "a b"])).toEqual({ command: "claude", args: ["-p", "a b"] });
  });

  it("starts a real executable directly on Windows", () => {
    const plan = commandFor("win32", "git", ["status"], { env: ENV, exists: present("C:\\Program Files\\Git\\cmd\\git.EXE") });
    expect(plan).toEqual({ command: "C:\\Program Files\\Git\\cmd\\git.EXE", args: ["status"] });
  });

  it("sends a .cmd shim through cmd.exe with every argument quoted, nothing concatenated raw", () => {
    const plan = commandFor("win32", "npm", ["install", "-g", "@nicocroce/flowbrain@latest"], { env: ENV, exists: present("C:\\Users\\me\\AppData\\Roaming\\npm\\npm.CMD") });
    expect(plan.command).toBe("cmd.exe");
    expect(plan.windowsVerbatimArguments).toBe(true);
    expect(plan.args.slice(0, 3)).toEqual(["/d", "/s", "/c"]);
    expect(plan.args[3]).toMatch(/^".*npm\.CMD.*install.*@nicocroce/);
  });

  it("treats the usual npm shims as .cmd even when PATH could not be searched", () => {
    expect(commandFor("win32", "claude", ["--version"], { env: {}, exists: () => false }).command).toBe("cmd.exe");
    expect(commandFor("win32", "git", ["status"], { env: {}, exists: () => false })).toEqual({ command: "git", args: ["status"] });
  });

  it("neutralizes shell metacharacters in arguments (no injection through a prompt or a path)", () => {
    const q = quoteForCmd('a & calc.exe | "x" %PATH%');
    expect(q).not.toMatch(/(^|[^^])&/);
    expect(q).not.toMatch(/(^|[^^])\|/);
    expect(quoteForCmd("line1\nline2")).not.toContain("\n");
  });
});

describe("resolveOnWindows", () => {
  it("finds the command with PATHEXT in PATH order and returns null when absent", () => {
    expect(resolveOnWindows("pnpm", ENV, present("C:\\Users\\me\\AppData\\Roaming\\npm\\pnpm.CMD"))).toBe("C:\\Users\\me\\AppData\\Roaming\\npm\\pnpm.CMD");
    expect(resolveOnWindows("nope", ENV, () => false)).toBeNull();
  });
});

describe("opening the browser", () => {
  it("uses the opener of each platform", () => {
    expect(openCommand("darwin", "http://127.0.0.1:4173/")).toEqual({ command: "open", args: ["http://127.0.0.1:4173/"] });
    expect(openCommand("linux", "http://127.0.0.1:4173/")).toEqual({ command: "xdg-open", args: ["http://127.0.0.1:4173/"] });
    expect(openCommand("win32", "http://127.0.0.1:4173/?a=1&b=2")).toEqual({ command: "rundll32", args: ["url.dll,FileProtocolHandler", "http://127.0.0.1:4173/?a=1&b=2"] });
  });
});

describe("stopping a process tree", () => {
  it("is taskkill /T /F on Windows and nothing special elsewhere", () => {
    expect(killTreeCommand("win32", 1234)).toEqual({ command: "taskkill", args: ["/pid", "1234", "/T", "/F"] });
    expect(killTreeCommand("linux", 1234)).toBeNull();
  });
});

describe("shell lines", () => {
  it("runs through sh on POSIX and is split into program and arguments on Windows", () => {
    expect(shellLine("linux", "claude mcp add x -- npx -y p serve")).toEqual({ program: "sh", args: ["-c", "claude mcp add x -- npx -y p serve"] });
    expect(shellLine("win32", 'claude mcp add x -- "C:\\Program Files\\n\\tsx.cmd" main.ts')).toEqual({ program: "claude", args: ["mcp", "add", "x", "--", "C:\\Program Files\\n\\tsx.cmd", "main.ts"] });
  });

  it("splits single and double quotes", () => {
    expect(splitWords(`a 'b c' "d e" f`)).toEqual(["a", "b c", "d e", "f"]);
  });
});

describe("per-user folders", () => {
  it("picks the configuration folder of each OS", () => {
    expect(configHome({ HOME: "/home/x" }, "linux")).toBe("/home/x/.config");
    expect(configHome({ HOME: "/Users/x" }, "darwin")).toBe("/Users/x/.config");
    expect(configHome({ HOME: "/home/x", XDG_CONFIG_HOME: "/cfg" }, "linux")).toBe("/cfg");
    expect(configHome({ APPDATA: "C:\\Users\\x\\AppData\\Roaming" }, "win32")).toBe("C:\\Users\\x\\AppData\\Roaming");
    expect(configHome({ USERPROFILE: "C:\\Users\\x" }, "win32")).toBe("C:\\Users\\x\\AppData\\Roaming");
    expect(configHome({}, "linux")).toBeNull();
  });

  it("reads the home folder from USERPROFILE on Windows", () => {
    expect(homeDir({ USERPROFILE: "C:\\Users\\x" }, "win32")).toBe("C:\\Users\\x");
    expect(homeDir({ HOME: "/home/x" }, "linux")).toBe("/home/x");
  });

  it("chooses where the flowbrain command goes", () => {
    expect(binDirs("linux", {}, "/home/x")).toEqual({ candidates: ["/opt/homebrew/bin", "/usr/local/bin", "/home/x/.local/bin"], fallback: "/home/x/.local/bin" });
    expect(binDirs("win32", { APPDATA: "C:\\Users\\x\\AppData\\Roaming" }, "C:\\Users\\x").candidates).toEqual(["C:\\Users\\x\\AppData\\Roaming\\npm"]);
  });

  it("writes a .cmd wrapper on Windows and an executable sh script elsewhere", () => {
    const w = wrapperScript("win32", "npx -y @nicocroce/flowbrain@1.0.0");
    expect(w).toEqual({ name: "flowbrain.cmd", content: "@echo off\r\nrem Written by `flowbrain install`.\r\nnpx -y @nicocroce/flowbrain@1.0.0 %*\r\n", executable: false });
    const u = wrapperScript("linux", "flowbrain-dev");
    expect(u.name).toBe("flowbrain");
    expect(u.executable).toBe(true);
    expect(u.content.startsWith("#!/bin/sh\n")).toBe(true);
  });

  it("splits PATH with the separator of the platform", () => {
    expect(pathEntries("C:\\a;C:\\b;", "win32")).toEqual(["C:\\a", "C:\\b"]);
    expect(pathEntries("/a:/b", "linux")).toEqual(["/a", "/b"]);
  });
});

describe("end of line", () => {
  it("detects, normalizes and restores it", () => {
    expect(eolOf("a\r\nb\r\n")).toBe("\r\n");
    expect(eolOf("a\nb\n")).toBe("\n");
    expect(withEol("a\nb\n", "\r\n")).toBe("a\r\nb\r\n");
    expect(withEol(normalizeEol("a\r\nb\r\n"), "\r\n")).toBe("a\r\nb\r\n");
  });
});

describe("renameRetrying (atomic writes)", () => {
  const busy = (code: string, times: number) => {
    let calls = 0;
    const fn = async () => {
      calls++;
      if (calls <= times) throw Object.assign(new Error(code), { code });
    };
    return { fn, calls: () => calls };
  };

  it("on Windows retries a rename over a file a reader holds open", async () => {
    const r = busy("EPERM", 3);
    await renameRetrying("a", "b", "win32", 2_000, r.fn);
    expect(r.calls()).toBe(4);
  });

  it("gives up after its budget, and never retries elsewhere or for other errors", async () => {
    const w = busy("EBUSY", 1_000);
    await expect(renameRetrying("a", "b", "win32", 50, w.fn)).rejects.toThrow("EBUSY");
    const l = busy("EACCES", 1);
    await expect(renameRetrying("a", "b", "linux", 2_000, l.fn)).rejects.toThrow("EACCES");
    expect(l.calls()).toBe(1);
    const n = busy("ENOENT", 1);
    await expect(renameRetrying("a", "b", "win32", 2_000, n.fn)).rejects.toThrow("ENOENT");
    expect(n.calls()).toBe(1);
  });
});
