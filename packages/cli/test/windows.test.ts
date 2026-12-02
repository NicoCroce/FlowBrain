import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { installCommand, mcpCommand, quotes } from "../src/init.js";
import { absoluteRule } from "../src/providers.js";
import { preferencesFile } from "../src/locale.js";

describe("running on Windows", () => {
  it("installCommand leaves a .cmd wrapper (no chmod) and says whether the folder is in PATH", async () => {
    const dir = await mkdtemp(join(tmpdir(), "flowbrain-bin-"));
    try {
      const r = await installCommand({ PATH: `C:\\Windows;${dir.toUpperCase()}\\`, FLOWBRAIN_COMMAND: "npx -y @nicocroce/flowbrain@1.0.0" }, dir, "win32");
      expect(r.file).toBe(join(dir, "flowbrain.cmd"));
      expect(r.inPath).toBe(true);
      expect(await readFile(r.file, "utf8")).toBe("@echo off\r\nrem Written by `flowbrain install`.\r\nnpx -y @nicocroce/flowbrain@1.0.0 %*\r\n");
      expect(((await stat(r.file)).mode & 0o111) !== 0 && process.platform !== "win32").toBe(false);
      // `--bin` also accepts the file itself.
      expect((await installCommand({ PATH: "" , FLOWBRAIN_COMMAND: "x" }, join(dir, "flowbrain.cmd"), "win32")).file).toBe(join(dir, "flowbrain.cmd"));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("installCommand on POSIX still writes the executable sh script", async () => {
    const dir = await mkdtemp(join(tmpdir(), "flowbrain-bin-"));
    try {
      const r = await installCommand({ PATH: dir, FLOWBRAIN_COMMAND: "flowbrain-dev" }, dir, "linux");
      expect(await readFile(r.file, "utf8")).toBe('#!/bin/sh\n# Written by `flowbrain install`.\nexec flowbrain-dev "$@"\n');
      // Windows has no execute bits (chmod is a no-op there): the mode only says something on POSIX.
      if (process.platform !== "win32") expect((await stat(r.file)).mode & 0o111).not.toBe(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("quotes with double quotes on Windows and single quotes elsewhere", () => {
    expect(quotes("C:\\Program Files\\x", "win32")).toBe('"C:\\Program Files\\x"');
    expect(quotes("/home/me/my dir/x", "linux")).toBe("'/home/me/my dir/x'");
    expect(quotes("/safe/path-1.ts", "win32")).toBe("/safe/path-1.ts");
  });

  it("registers npx servers through cmd /c on Windows only", () => {
    expect(mcpCommand("npx -y @nicocroce/flowbrain@1.0.0", "win32")).toBe("cmd /c npx -y @nicocroce/flowbrain@1.0.0");
    expect(mcpCommand("npx -y @nicocroce/flowbrain@1.0.0", "darwin")).toBe("npx -y @nicocroce/flowbrain@1.0.0");
    expect(mcpCommand("flowbrain", "win32")).toBe("flowbrain");
  });

  it("writes Claude Code permission rules for a Windows path as //c/…", () => {
    expect(absoluteRule("C:\\Users\\me\\brain\\_drafts\\**")).toBe("//c/Users/me/brain/_drafts/**");
    expect(absoluteRule("/Users/me/brain/_drafts/**")).toBe("//Users/me/brain/_drafts/**");
  });

  it("keeps the preferences under %APPDATA% on Windows and ~/.config elsewhere", () => {
    expect(preferencesFile({ APPDATA: "C:\\Users\\me\\AppData\\Roaming" }, "win32")).toBe(join("C:\\Users\\me\\AppData\\Roaming", "flowbrain/config.json"));
    expect(preferencesFile({ HOME: "/home/me" }, "linux")).toBe(join("/home/me/.config", "flowbrain/config.json"));
    expect(preferencesFile({}, "linux")).toBeNull();
  });
});
