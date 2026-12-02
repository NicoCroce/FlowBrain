import { cmp } from "./canonical.js";
import type { Verb } from "./schema.js";

/**
 * Components and dependencies between packages. A repo publishes a package under a name (its manifest: `package.json`,
 * `go.mod`, `pubspec.yaml`…) and another repo declares it as a dependency and imports it. With that they are joined: a
 * design system with the screens that render its components, a shared library with the services that use it. It is the
 * same for any language: the parser (or an extractor) says what each file exports and what it takes from which package.
 */

export interface RepoPackage {
  folder: string;
  /** Manifest that declares it (path in the repo). */
  manifest?: string | undefined;
  /** Name it is published under; without a name it cannot be imported from another repo. */
  name?: string | undefined;
  /** Packages it declares a dependency on, with the manifest line. */
  dependsOn?: Array<{ name: string; line: number }> | undefined;
}

export interface LoadedRepo {
  repo: string;
  files: Array<{
    path: string;
    components?: Array<{ name: string; line: number }> | undefined;
    usesPackages?: Array<{ from: string | null; package: string; symbol: string; line: number }> | undefined;
  }>;
  packages: RepoPackage[];
  /** Service (or the repo) that owns a file. */
  ownerOf(file: string): string;
  /** What each screen of the repo reaches (computed only if needed). */
  scope(): Map<string, { symbols: Set<string>; files: Set<string> }>;
}

export interface ComponentNode {
  id: string;
  name: string;
  aliases: string[];
  attributes: { package: string; file: string; evidence: string };
}

export interface ComponentEdge {
  from: string;
  verb: Verb;
  to: string;
  evidence: string;
  data?: string;
}

/** Most specific named package that contains a file. */
export function filePackage<P extends { folder: string; name?: string | undefined }>(packages: P[], file: string): P | null {
  let best: P | null = null;
  for (const p of packages) {
    if (!p.name || (p.folder !== "" && file !== p.folder && !file.startsWith(`${p.folder}/`))) continue;
    if (!best || p.folder.length > best.folder.length) best = p;
  }
  return best;
}

/** Who is the user of each use: the screens that reach that line or, if none, the file's owner. */
export function whoUses(r: LoadedRepo, path: string, from: string | null, cache: { scope?: ReturnType<LoadedRepo["scope"]> }): string[] {
  const scope = (cache.scope ??= r.scope());
  const screens: string[] = [];
  for (const [id, a] of scope) if (from ? a.symbols.has(`${r.repo}:${path}#${from}`) : a.files.has(path)) screens.push(id);
  return screens.sort(cmp);
}

const folderOrManifest = (folder: string, manifest?: string) => manifest ?? (folder ? `${folder}/` : "");

export function brainComponents(repos: LoadedRepo[]): { nodes: ComponentNode[]; edges: ComponentEdge[] } {
  const nodes = new Map<string, ComponentNode>();
  const byPackage = new Map<string, string>(); // `package\0Name` → id
  const packageOwner = new Map<string, string>(); // package name → owner
  for (const r of repos) {
    for (const p of r.packages) if (p.name && !packageOwner.has(p.name)) packageOwner.set(p.name, r.ownerOf(folderOrManifest(p.folder, p.manifest)));
    for (const a of r.files) {
      if (!a.components?.length) continue;
      const p = filePackage(r.packages, a.path);
      if (!p?.name) continue;
      for (const c of a.components) {
        const k = `${p.name}\u0000${c.name}`;
        if (byPackage.has(k)) continue;
        const id = `${r.ownerOf(a.path)}:component:${c.name}`;
        if (nodes.has(id)) continue;
        byPackage.set(k, id);
        nodes.set(id, { id, name: c.name, aliases: [`${p.name}/${c.name}`], attributes: { package: p.name, file: `${r.repo}:${a.path}`, evidence: `${r.repo}:${a.path}#L${c.line}` } });
      }
    }
  }
  const edges = new Map<string, ComponentEdge>();
  const add = (x: ComponentEdge) => {
    const k = `${x.from}\u0000${x.verb}\u0000${x.to}`;
    if (x.from !== x.to && !edges.has(k)) edges.set(k, x);
  };
  for (const r of repos) {
    const cache: { scope?: ReturnType<LoadedRepo["scope"]> } = {};
    for (const a of r.files) {
      for (const u of a.usesPackages ?? []) {
        const id = byPackage.get(`${u.package}\u0000${u.symbol}`);
        if (!id) continue;
        const ev = `${r.repo}:${a.path}#L${u.line}`;
        const screens = whoUses(r, a.path, u.from, cache);
        for (const q of screens.length ? screens : [r.ownerOf(a.path)]) add({ from: q, verb: "uses", to: id, evidence: ev });
        const owner = packageOwner.get(u.package);
        if (owner) add({ from: r.ownerOf(a.path), verb: "depends_on", to: owner, evidence: ev, data: u.package });
      }
    }
    // What the manifest declares: it depends on a package that another repo of the brain publishes (also in a back end).
    for (const p of r.packages) {
      for (const d of p.dependsOn ?? []) {
        const owner = packageOwner.get(d.name);
        if (!owner || d.name === p.name || !p.manifest) continue;
        add({ from: r.ownerOf(p.manifest), verb: "depends_on", to: owner, evidence: `${r.repo}:${p.manifest}#L${d.line}`, data: d.name });
      }
    }
  }
  return {
    nodes: [...nodes.values()].sort((a, b) => cmp(a.id, b.id)),
    edges: [...edges.values()].sort((a, b) => cmp(a.from, b.from) || cmp(a.verb, b.verb) || cmp(a.to, b.to)),
  };
}
