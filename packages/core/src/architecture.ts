import type { Layer } from "./layers.js";

/**
 * What holds the project up and is no part of the product: the configuration a tool reads (`config`) and what starts the
 * app (`start`), in any language (dec. 386). It has no feature by definition, so Unassigned does not ask for one: it goes
 * apart, with who reads it. Here it is only recognized by its name, its folder and what it declares; whether the product uses
 * it, or it serves an endpoint, draws a screen or reads data (and then it stays in the list) is decided by whoever has the
 * index (`engine/fidelity.ts`).
 *
 * Only what is known is recognized: `payment.config.ts` is named like a configuration, but no known tool reads it.
 */
export type ArchitectureRole = "config" | "start";

export interface Architecture {
  role: ArchitectureRole;
  /**
   * Who reads it: `Vite`, `Gradle`, `Django`. A proper name, except the generic ones, which the viewer says in its language:
   * `App` (it starts it), `Tests` (it prepares them), `CI`, `AI agent`, `Tool folder`, `Dotfile` and `Tool settings`.
   */
  by: string;
}

/** What the index knows of the file, for the names that alone are not enough. */
export interface ArchitectureFacts {
  symbols: ReadonlyArray<{ name: string }>;
  layer: Layer;
  /** Is there a file with this path in the same repo? */
  exists: (path: string) => boolean;
}

/** Tools configured with `<tool>.config.<ext>` (also `vite.lib.config.ts`, `webpack.config.prod.js`). Key: the name in the file. */
const TOOLS: Readonly<Record<string, string>> = {
  "ast-grep": "ast-grep", astro: "Astro", babel: "Babel", biome: "Biome", capacitor: "Capacitor", changelogen: "changelogen", codegen: "GraphQL Codegen", commitlint: "commitlint",
  contentlayer: "Contentlayer", craco: "CRACO", cypress: "Cypress", cz: "Commitizen", "dependency-cruiser": "dependency-cruiser", detox: "Detox", docusaurus: "Docusaurus", drizzle: "Drizzle Kit",
  "electron-builder": "electron-builder", "electron.vite": "electron-vite", ecosystem: "PM2", esbuild: "esbuild", eslint: "ESLint", forge: "Electron Forge", gatsby: "Gatsby", graphql: "GraphQL", "i18next-parser": "i18next",
  ionic: "Ionic", jest: "Jest", karma: "Karma", knip: "Knip", kysely: "Kysely", lerna: "Lerna", "lint-staged": "lint-staged", lingui: "Lingui", metro: "Metro", "mikro-orm": "MikroORM", next: "Next.js", "next-i18next": "next-i18next",
  "next-sitemap": "next-sitemap", nightwatch: "Nightwatch", nuxt: "Nuxt", "nyc": "nyc", nx: "Nx", "open-next": "OpenNext", "openapi-ts": "openapi-ts", orval: "Orval", panda: "Panda CSS", playwright: "Playwright", "playwright-ct": "Playwright",
  plop: "Plop", postcss: "PostCSS", prettier: "Prettier", prisma: "Prisma", protractor: "Protractor", "pwa-assets": "PWA Assets", quasar: "Quasar", "react-native": "React Native", "react-router": "React Router", release: "semantic-release", remix: "Remix",
  rolldown: "Rolldown", rollup: "Rollup", rsbuild: "Rsbuild", rslib: "Rslib", rspack: "Rspack", sentry: "Sentry", sst: "SST", stencil: "Stencil", storybook: "Storybook", stylelint: "Stylelint", svelte: "Svelte", svgr: "SVGR", swc: "SWC", syncpack: "Syncpack",
  tailwind: "Tailwind CSS", tamagui: "Tamagui", taro: "Taro", tsdown: "tsdown", tsup: "tsup", turbo: "Turborepo", typedoc: "TypeDoc", uno: "UnoCSS", unocss: "UnoCSS", velite: "Velite", vetur: "Vetur", vite: "Vite", vitepress: "VitePress", vitest: "Vitest",
  vue: "Vue CLI", wdio: "WebdriverIO", webpack: "webpack", windi: "Windi CSS", wxt: "WXT", zx: "zx",
};
const CODE = String.raw`\.(?:[cm]?[jt]s|[jt]sx|json|ya?ml|toml)$`;
const TOOL_CONFIG = new RegExp(`^(${Object.keys(TOOLS).sort((a, b) => b.length - a.length).map((k) => k.replace(/\./g, "\\.")).join("|")})(?:[.-][\\w-]+)*[.-]conf(?:ig)?(?:[.-][\\w-]+)*${CODE}`, "i");

/** [the file's path, role, who reads it, what else has to be true]. The first one that matches decides. */
type Rule = [RegExp, ArchitectureRole, string, ((path: string, f: ArchitectureFacts) => boolean)?];

const main = (f: ArchitectureFacts) => f.symbols.some((s) => /(^|[.#:])main$/i.test(s.name));
const hollow = (_: string, f: ArchitectureFacts) => !f.symbols.length;
/** It is where the domain, the data or the screens are: there, a name that elsewhere starts the app is one more piece. */
const business = (f: ArchitectureFacts) => f.layer === "domain" || f.layer === "logic" || f.layer === "data";
const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);
/** The folder of a Django project, or its `settings/` folder. */
const django = (path: string, f: ArchitectureFacts) => {
  const here = folderOf(path), up = folderOf(here.slice(0, -1));
  return [here, up].some((d) => f.exists(`${d}wsgi.py`) || f.exists(`${d}asgi.py`) || (d !== here && f.exists(`${d}urls.py`)));
};
/** The root of the repo, `src/`, or the same in an app of a monorepo: deeper, an `app.ts` is any other piece. */
const ROOT = String.raw`^(?:(?:[\w.-]+/)*(?:apps?|packages|services|libs|cmd)/[\w.-]+/)?(?:src/)?`;
/** An `index` in a folder of pages is a page. */
const notPage = (path: string, f: ArchitectureFacts) => !business(f) && !/(^|\/)(pages?|app|views?|screens?|routes?|components?|templates)\//i.test(path);

const RULES: Rule[] = [
  // Any language: the folders of tools (`.storybook`, `.github`, `.husky`) and the dotfiles. Remix's `.server` and `.client` are the app's.
  [/(^|\/)\.storybook\//, "config", "Storybook"],
  [/(^|\/)\.(github|gitlab|circleci)\//, "config", "CI"],
  [/(^|\/)\.(claude|cursor|codex|gemini|opencode|agents)\//, "config", "AI agent"],
  [/(^|\/)\.eslintrc(\.[^/]+)?$/, "config", "ESLint"],
  [/(^|\/)\.prettierrc(\.[^/]+)?$/, "config", "Prettier"],
  [/(^|\/)\.babelrc(\.[^/]+)?$/, "config", "Babel"],
  [/(^|\/)\.pnpmfile\.[cm]?js$/, "config", "pnpm"],
  [/(^|\/)\.php-cs-fixer(\.dist)?\.php$/, "config", "PHP CS Fixer"],
  [/(^|\/)\.(?!server\/|client\/)[a-z][\w-]*\//i, "config", "Tool folder"],
  [/(^|\/)\.[a-z][\w-]*(\.[\w-]+)*$/i, "config", "Dotfile"],

  // JavaScript and TypeScript.
  [/(^|\/)(gulpfile|gulpfile\.babel)\.[cm]?[jt]s$/i, "config", "Gulp"],
  [/(^|\/)gruntfile\.[cm]?[jt]s$/i, "config", "Grunt"],
  [/(^|\/)webpack\.(common|base|dev|prod|development|production|mix)\.[cm]?[jt]s$/i, "config", "webpack"],
  [/(^|\/)(jest|vitest|cypress|playwright)[.-](setup|preset|teardown|workspace|globals?)([.-][\w-]+)*\.[cm]?[jt]sx?$/i, "config", "Tests"],
  [/(^|\/)setupTests\.[jt]sx?$/, "config", "Tests"],
  [/^(tests?|__tests__)\/setup\.[cm]?[jt]sx?$|^src\/tests?\/setup\.[cm]?[jt]sx?$/, "config", "Tests"],
  [/(^|\/)gatsby-(node|browser|ssr)\.[cm]?[jt]sx?$/, "config", "Gatsby"],
  [/(^|\/)([\w-]+-)?env\.d\.[cm]?ts$|(^|\/)shims-[\w-]+\.d\.ts$/, "config", "TypeScript"],
  [/(^|\/)(ts|js)config([.-][\w-]+)*\.json$/, "config", "TypeScript"],
  [/(^|\/)package\.json$/, "config", "npm"],
  [/(^|\/)(angular|nx|turbo|lerna|biome|vercel|netlify|firebase|eas|components|deno|jsr|composer|renovate)\.json$/, "config", "Tool settings"],
  [new RegExp(String.raw`(^|/)src/main\.[cm]?[jt]sx?$`), "start", "App", (_, f) => !business(f)],
  [new RegExp(String.raw`${ROOT}(main|server|bootstrap|index|app)\.[cm]?[jt]sx?$`, "i"), "start", "App", notPage],

  // Expo's and Nuxt's, at the root. Angular's lives in `src/app/` and is the app's.
  [/(^|\/)app\.config\.[cm]?[jt]s$/, "config", "Tool settings", (p) => !/(^|\/)src\//.test(p)],

  // Java, Kotlin, Scala.
  [/(^|\/)(build|settings|init)\.gradle(\.kts)?$|(^|\/)(buildSrc|build-logic)\//, "config", "Gradle"],
  [/(^|\/)(package|module)-info\.java$/, "config", "Java"],
  [/(^|\/)build\.sbt$|(^|\/)project\/[\w-]+\.(sbt|scala)$/, "config", "sbt"],
  [/(^|\/)ServletInitializer\.(java|kt)$/, "start", "Spring"],
  [/(^|\/)MainApplication\.(java|kt)$/, "start", "React Native"],
  // `LoanApplication` can be an application for a loan: only the one that has the `main`.
  [/(^|\/)[^/]*Application(Kt)?\.(java|kt)$|(^|\/)[Mm]ain\.(java|kt|scala)$/, "start", "App", (_, f) => main(f)],

  // Go. `tools.go` and `doc.go` only when they declare nothing: with functions, they are any other file.
  [/(^|\/)magefile\.go$/, "config", "Mage"],
  [/(^|\/)(tools|doc)\.go$/, "config", "Go", hollow],
  [/(^|\/)main\.go$/, "start", "App"],

  // Rust.
  [/(^|\/)build\.rs$/, "config", "Cargo", (p) => !/(^|\/)src\//.test(p)],
  [/(^|\/)src\/main\.rs$|^main\.rs$/, "start", "App"],

  // Python.
  [/(^|\/)setup\.py$/, "config", "setuptools", (p, f) => !f.exists(`${folderOf(p)}__init__.py`)],
  [/(^|\/)conftest\.py$/, "config", "Tests"],
  [/(^|\/)noxfile\.py$/, "config", "Nox"],
  [/(^|\/)fabfile\.py$/, "config", "Fabric"],
  [/(^|\/)gunicorn([._-]conf(ig)?)?\.py$/, "config", "Gunicorn"],
  [/(^|\/)docs?\/(source\/)?conf\.py$/, "config", "Sphinx"],
  [/(^|\/)(alembic|migrations)\/env\.py$/, "config", "Alembic"],
  [/(^|\/)__init__\.py$/, "config", "Python", hollow],
  [/(^|\/)(settings|settings\/[\w-]+)\.py$/, "config", "Django", django],
  [/(^|\/)(manage|wsgi|asgi|__main__)\.py$/, "start", "App"],
  [new RegExp(String.raw`${ROOT}(app/)?(main|app|server)\.py$`), "start", "App", (_, f) => !business(f)],

  // C#.
  [/(^|\/)(AssemblyInfo|GlobalUsings|GlobalSuppressions|Usings)\.cs$|\.(AssemblyInfo|AssemblyAttributes|GlobalUsings\.g)\.cs$/, "config", ".NET"],
  [/(^|\/)(Program|Startup)\.cs$/, "start", "App", (_, f) => !business(f)],

  // Ruby.
  [/(^|\/)(Rakefile|Gemfile|Capfile|Guardfile|Podfile|Fastfile|Dangerfile|Brewfile)$|\.gemspec$/, "config", "Ruby"],
  [/(^|\/)config\/(application|boot|environment|puma|unicorn|spring|importmap|deploy|sidekiq|environments\/\w+|initializers\/[\w-]+)\.rb$/, "config", "Rails"],
  [/(^|\/)config\.ru$/, "start", "App"],

  // PHP: the arrays of Laravel and Symfony, which declare nothing.
  [/(^|\/)(rector|ecs|scoper\.inc|wp-config)\.php$/, "config", "PHP"],
  [/^([\w.-]+\/)?config\/([\w-]+\/)*[\w-]+\.php$/, "config", "PHP", hollow],
  [/^([\w.-]+\/)?bootstrap\/(app|providers|autoload)\.php$|^([\w.-]+\/)?(public|web)\/index\.php$|(^|\/)src\/Kernel\.php$/, "start", "App"],

  // Swift, Dart, Elixir.
  [/(^|\/)Package\.swift$/, "config", "Swift Package Manager"],
  [/(^|\/)(App|Scene)Delegate\.(swift|mm?)$/, "start", "App"],
  [/(^|\/)lib\/main\.dart$/, "start", "App"],
  [/(^|\/)mix\.exs$|(^|\/)config\/\w+\.exs$/, "config", "Mix"],
];

/** What the file is if it is architecture, or `null`. `path` is relative to its repo. */
export function architectureOf(path: string, facts: ArchitectureFacts): Architecture | null {
  const tool = TOOL_CONFIG.exec(path.slice(path.lastIndexOf("/") + 1));
  if (tool) return { role: "config", by: TOOLS[tool[1]!.toLowerCase()]! };
  for (const [re, role, by, also] of RULES) if (re.test(path) && (!also || also(path, facts))) return { role, by };
  return null;
}
