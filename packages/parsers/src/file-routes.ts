import { readText } from "./read-text.js";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { normalizePath } from "@flowbrain/core";
import type { SourceRepo } from "./types.js";

/**
 * File-based routes: the frameworks where a screen's path comes from the file path, not from a declaration. They are
 * detected by package (dependency in its `package.json` or configuration file) and by the routes folder that exists:
 *
 * - Next `pages/` (or `src/pages/`): each file is a screen; `_app`, `_document` and `_error` are not; `api/` are
 *   endpoints.
 * - Next `app/` (or `src/app/`): `page.tsx` is a screen, `layout.tsx` and `template.tsx` wrap it, `route.ts` is an
 *   endpoint; `(group)` and `@slot` add no segment, a `_private` folder and an intercepting route `(.)x` are not
 *   routes.
 * - Nuxt `pages/` (or `app/pages/`): each `.vue` is a screen; `x.vue` next to a folder `x/` wraps its children (if
 *   there is `x/index.vue`, it stops being a screen); `_id` (Nuxt 2) is a parameter. `server/api/` and `server/routes/`
 *   are endpoints, with the method in the name (`[id].get.ts`).
 * - SvelteKit `src/routes/`: `+page.svelte` is a screen, `+layout.svelte` wraps it, `+server.ts` is an endpoint;
 *   `[id=matcher]` is `{id}`.
 * - Expo Router `app/` (or `src/app/`): each file is a screen; `_layout` wraps it, `x+api.ts` is an endpoint and the
 *   special ones (`+not-found`, `+html`) are not screens; the platform suffix (`.ios`, `.web`) does not change the
 *   path.
 *
 * In all: `index` is the folder, `[id]` / `[...slug]` / `[[...opt]]` / `[[opt]]` are `{id}` / `{slug}` / `{opt}`.
 */
export type RouteFramework = "next-pages" | "next-app" | "nuxt" | "sveltekit" | "expo-router";

/** Routes folder of a framework in a package, relative to the repo root. */
export interface RoutesFolder {
  framework: RouteFramework;
  package: string;
  dir: string;
}

export interface FileRoute {
  framework: RouteFramework;
  /** `screen`: a front path. `layout`: wraps the screens of its folder. `api`: one endpoint per file. */
  class: "screen" | "layout" | "api";
  path: string;
  /** With optional segments (`[[section]]`, `[[...slug]]`): the path without them, which leads to the same screen. */
  noOptional?: string;
  /** Method fixed by the file name (Nuxt `x.get.ts`); otherwise the code says it. */
  method?: string;
}

const EXT_CODE = /\.(tsx|ts|jsx|js|mts|mjs)$/;
const PLATFORM = /\.(ios|android|web|native)$/;

/** Dependencies and configuration files that give away each framework. */
const MARKS: Array<{ frameworks: RouteFramework[]; dep: RegExp; config: RegExp; dirs: string[][] }> = [
  { frameworks: ["next-pages", "next-app"], dep: /^next$/, config: /^next\.config\.[cm]?[jt]s$/, dirs: [["pages", "src/pages"], ["app", "src/app"]] },
  { frameworks: ["nuxt"], dep: /^nuxt3?$/, config: /^nuxt\.config\.[cm]?[jt]s$/, dirs: [["app/pages", "pages", "src/pages"]] },
  { frameworks: ["sveltekit"], dep: /^@sveltejs\/kit$/, config: /^svelte\.config\.[cm]?js$/, dirs: [["src/routes"]] },
  { frameworks: ["expo-router"], dep: /^expo-router$/, config: /^$/, dirs: [["app", "src/app"]] },
];

/** File-based routes folders of the repo: per package, the framework it declares and the first folder that exists. */
export function routesFolders(repo: SourceRepo): RoutesFolder[] {
  const out: RoutesFolder[] = [];
  for (const pkg of repo.packages) {
    const en = (r: string) => (pkg ? `${pkg}/${r}` : r);
    let deps: string[] = [];
    try {
      const pj = JSON.parse(readText(join(repo.root, en("package.json")))) as Record<string, Record<string, string> | undefined>;
      deps = [...Object.keys(pj["dependencies"] ?? {}), ...Object.keys(pj["devDependencies"] ?? {})];
    } catch {
      /* no package.json: only by config file */
    }
    const own = repo.files.filter((a) => (pkg ? a.startsWith(pkg + "/") : true)).map((a) => (pkg ? a.slice(pkg.length + 1) : a));
    const root = new Set(own.filter((a) => !a.includes("/")));
    for (const m of MARKS) {
      if (!deps.some((d) => m.dep.test(d)) && ![...root].some((a) => m.config.test(a))) continue;
      m.frameworks.forEach((framework, i) => {
        const dir = m.dirs[i]!.find((d) => own.some((a) => a.startsWith(d + "/")) && existsSync(join(repo.root, en(d))));
        if (dir) out.push({ framework, package: pkg, dir: en(dir) });
      });
    }
  }
  return out;
}

/** A folder or file segment to a path segment: `""` if it adds nothing (group, slot, `index`). */
function segment(s: string, framework: RouteFramework): string {
  if (/^\(.*\)$/.test(s) || s.startsWith("@") || s === "index") return "";
  // Nuxt 2: `_id` is a parameter, `_` alone is the wildcard.
  if (framework === "nuxt" && s.startsWith("_")) return s === "_" ? "{pathMatch}" : `{${s.slice(1)}}`;
  return s.replace(/\[\[?(?:\.\.\.)?([^\]=]+)(?:=[^\]]+)?\]?\]/g, "{$1}");
}

const build = (segs: string[], framework: RouteFramework) => normalizePath("/" + segs.map((s) => segment(s, framework)).filter(Boolean).join("/"));
/** Screen with its path and, if it has optional segments, the path without them. */
const screen = (framework: RouteFramework, segs: string[]): FileRoute => {
  const path = build(segs, framework);
  const without = segs.some((s) => /^\[\[.*\]\]$/.test(s)) ? build(segs.filter((s) => !/^\[\[.*\]\]$/.test(s)), framework) : null;
  return { framework, class: "screen", path, ...(without && without !== path ? { noOptional: without } : {}) };
};

/**
 * What a file is inside a routes folder: a screen, a layout or an endpoint, with its path. `null` if it is none (a
 * component that lives next to it, `_app`, `loading.tsx`, `+error.svelte`, a private file).
 */
export function fileRoute(c: RoutesFolder, file: string, hay: (a: string) => boolean): FileRoute | null {
  if (!file.startsWith(c.dir + "/")) return null;
  const rel = file.slice(c.dir.length + 1);
  const parts = rel.split("/");
  const name = parts.pop()!;
  const { framework } = c;
  switch (framework) {
    case "next-pages": {
      if (!EXT_CODE.test(name) || name.endsWith(".d.ts")) return null;
      const base = name.replace(EXT_CODE, "");
      if (parts[0] === "api") return { framework, class: "api", path: build([...parts, base], framework) };
      if (base.startsWith("_") || parts.some((p) => p.startsWith("_"))) return null;
      return screen(framework, [...parts, base]);
    }
    case "next-app": {
      if (parts.some((p) => p.startsWith("_") || /^\(\.+\)/.test(p))) return null;
      const base = name.replace(EXT_CODE, "");
      if (!EXT_CODE.test(name)) return null;
      if (base === "page") return screen(framework, parts);
      if (base === "layout" || base === "template") return { framework, class: "layout", path: build(parts, framework) };
      // `route.ts` is already read by the endpoint parser (exports GET, POST…).
      return null;
    }
    case "nuxt": {
      if (!name.endsWith(".vue")) return null;
      const base = name.slice(0, -4);
      const folder = [...parts, base].join("/");
      // `x.vue` with folder `x/`: wraps its children; if there is `x/index.vue`, that is the screen of `/x`.
      if (hay(`${c.dir}/${folder}/index.vue`)) return { framework, class: "layout", path: build([...parts, base], framework) };
      return screen(framework, [...parts, base]);
    }
    case "sveltekit": {
      if (name === "+page.svelte") return screen(framework, parts);
      if (name === "+layout.svelte") return { framework, class: "layout", path: build(parts, framework) };
      if (/^\+server\.[jt]s$/.test(name)) return { framework, class: "api", path: build(parts, framework) };
      return null;
    }
    case "expo-router": {
      if (!EXT_CODE.test(name) || name.endsWith(".d.ts")) return null;
      const base = name.replace(EXT_CODE, "").replace(PLATFORM, "");
      if (base.endsWith("+api")) return { framework, class: "api", path: build([...parts, base.slice(0, -4)], framework) };
      if (base === "_layout") return { framework, class: "layout", path: build(parts, framework) };
      if (base.startsWith("+") || base.startsWith("_")) return null;
      return screen(framework, [...parts, base]);
    }
  }
}

/**
 * Nuxt endpoints by file: `server/api/x/[id].get.ts` → `GET /api/x/{id}`; `server/routes/` without the `/api` prefix.
 */
export function endpointNuxt(pkg: string, file: string): FileRoute | null {
  const pre = pkg ? pkg + "/" : "";
  const m = new RegExp(`^${pre.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:src/)?server/(api|routes)/(.+)\\.[cm]?[jt]s$`).exec(file);
  if (!m) return null;
  const parts = m[2]!.split("/");
  let base = parts.pop()!;
  const met = /\.(get|post|put|patch|delete|head|options)$/.exec(base);
  if (met) base = base.slice(0, -met[0].length);
  const segs = [...(m[1] === "api" ? ["api"] : []), ...parts, base];
  return { framework: "nuxt", class: "api", path: build(segs, "nuxt"), ...(met ? { method: met[1]!.toUpperCase() } : {}) };
}

/**
 * Layouts that wrap a route, from the outside in: those of its folder and the ones above (Next app, SvelteKit, Expo),
 * or the sibling file of each folder above (Nuxt: `pages/x.vue` wraps `pages/x/**`, whether or not it is a screen).
 * `layouts` are the files of class `layout` in the routes folder; `exists` says whether a file exists.
 */
export function layoutsOf(c: RoutesFolder, file: string, layouts: string[], hay: (a: string) => boolean): string[] {
  const rel = file.slice(c.dir.length + 1).split("/");
  rel.pop();
  const out: string[] = [];
  for (let i = 0; i <= rel.length; i++) {
    if (c.framework === "nuxt") {
      const sibling = i > 0 ? `${[c.dir, ...rel.slice(0, i - 1)].join("/")}/${rel[i - 1]}.vue` : null;
      if (sibling && hay(sibling)) out.push(sibling);
      continue;
    }
    const dir = [c.dir, ...rel.slice(0, i)].join("/");
    out.push(...layouts.filter((l) => l.slice(0, l.lastIndexOf("/")) === dir).sort());
  }
  return out.filter((l) => l !== file);
}
