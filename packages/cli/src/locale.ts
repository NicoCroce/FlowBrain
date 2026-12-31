import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { configHome, writeAtomic, findRegistry, readRegistry } from "@flowbrain/core";

/**
 * Language of the CLI and the menu (dec. 214): English by default, Spanish as the second option.
 *
 * Each visible text goes as a pair, English first: `L(\`brain ready at ${r}\`, \`brain listo en ${r}\`)`. The language is
 * decided once per command (`resolveLocale`), in this order:
 *   1. `--lang en|es`
 *   2. `FLOWBRAIN_LANG=en|es`
 *   3. the person's preference, which the menu stores (`~/.config/flowbrain/config.json`, `{"lang": "es"}`)
 *   4. `lang: en|es` in the project's `flowbrain.yaml`
 *   5. English
 *
 * The files FlowBrain writes to disk (the brain README, `/flowbrain-*` guides, rules for the agent) are always
 * in English: the model reads them and the team shares them.
 */

export type Locale = "en" | "es";

let current: Locale = "en";

export const locale = (): Locale => current;
export const setLocale = (i: Locale) => {
  current = i;
};
/** The text in the current language: English first. */
export const L = (en: string, es: string): string => (current === "es" ? es : en);
export const isLocale = (v: unknown): v is Locale => v === "en" || v === "es";

/** The person's preferences file. Without `HOME` (tests that pass their own environment) there are no preferences. */
export const preferencesFile = (env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): string | null => {
  const base = configHome(env, platform);
  return base ? join(base, "flowbrain/config.json") : null;
};

export async function readPreferences(env: NodeJS.ProcessEnv): Promise<Record<string, unknown>> {
  const file = preferencesFile(env);
  if (!file) return {};
  try {
    const x = JSON.parse(await readFile(file, "utf8")) as unknown;
    return x && typeof x === "object" ? (x as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Stores the language chosen in the menu. Returns the file, or `null` if there is nowhere to store it. */
export const saveLocale = (env: NodeJS.ProcessEnv, i: Locale): Promise<string | null> => savePreference(env, { lang: i });

export async function savePreference(env: NodeJS.ProcessEnv, own: Record<string, unknown>): Promise<string | null> {
  const file = preferencesFile(env);
  if (!file) return null;
  const prefs = await readPreferences(env);
  await mkdir(dirname(file), { recursive: true });
  await writeAtomic(file, JSON.stringify({ ...prefs, ...own }, null, 2) + "\n");
  return file;
}

/** Decides the language (see above), sets it and returns it. An invalid value in `--lang` or `FLOWBRAIN_LANG` is ignored. */
export async function resolveLocale(options: { flag?: string; env: NodeJS.ProcessEnv; cwd: string }): Promise<Locale> {
  const { flag, env, cwd } = options;
  let i: Locale | null = isLocale(flag) ? flag : isLocale(env.FLOWBRAIN_LANG) ? env.FLOWBRAIN_LANG : null;
  if (!i) {
    const pref = (await readPreferences(env)).lang;
    if (isLocale(pref)) i = pref;
  }
  if (!i) {
    try {
      const reg = env.FLOWBRAIN_ROOT ?? (await findRegistry(cwd));
      if (reg) i = (await readRegistry(reg)).lang;
    } catch {
      /* no readable registry: English */
    }
  }
  setLocale(i ?? "en");
  return current;
}
