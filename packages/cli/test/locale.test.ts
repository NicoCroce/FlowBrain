import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { setLocale, saveLocale, locale, L, resolveLocale } from "../src/locale.js";

const YAML = (lang?: string) => `version: 1\n${lang ? `lang: ${lang}\n` : ""}brains:\n  - name: shop\n    repos: []\n`;

async function project(lang?: string) {
  const dir = await mkdtemp(join(tmpdir(), "fb-idioma-"));
  await mkdir(join(dir, ".flowbrain"));
  await writeFile(join(dir, ".flowbrain/flowbrain.yaml"), YAML(lang));
  return dir;
}

afterEach(() => setLocale("en"));

describe("CLI language", () => {
  it("English by default", async () => {
    expect(await resolveLocale({ env: {}, cwd: await project() })).toBe("en");
    expect(L("ready", "listo")).toBe("ready");
  });

  it("order: --lang, FLOWBRAIN_LANG, the stored preference, lang in flowbrain.yaml", async () => {
    const cwd = await project("es");
    const home = await mkdtemp(join(tmpdir(), "fb-home-"));
    expect(await resolveLocale({ env: { HOME: home }, cwd })).toBe("es");
    expect(L("ready", "listo")).toBe("listo");
    const file = await saveLocale({ HOME: home }, "en");
    // Per-user config folder: ~/.config on POSIX, %APPDATA% (here derived from the home) on Windows.
    expect(file).toBe(join(home, process.platform === "win32" ? "AppData/Roaming" : ".config", "flowbrain/config.json"));
    expect(JSON.parse(await readFile(file!, "utf8"))).toEqual({ lang: "en" });
    expect(await resolveLocale({ env: { HOME: home }, cwd })).toBe("en");
    expect(await resolveLocale({ env: { HOME: home, FLOWBRAIN_LANG: "es" }, cwd })).toBe("es");
    expect(await resolveLocale({ flag: "en", env: { HOME: home, FLOWBRAIN_LANG: "es" }, cwd })).toBe("en");
  });

  it("an invalid value is ignored", async () => {
    expect(await resolveLocale({ flag: "fr", env: { FLOWBRAIN_LANG: "de" }, cwd: await project() })).toBe("en");
    expect(locale()).toBe("en");
  });

  it("flowbrain.yaml rejects a language that does not exist", async () => {
    const { interpretRegistry } = await import("@flowbrain/core");
    expect(interpretRegistry(YAML("es"), "/tmp/x").lang).toBe("es");
    expect(interpretRegistry(YAML(), "/tmp/x").lang).toBeNull();
    expect(() => interpretRegistry(YAML("fr"), "/tmp/x")).toThrow(/lang/);
  });
});
