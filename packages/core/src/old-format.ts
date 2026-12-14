import { cp, mkdir, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { cmp } from "./canonical.js";
import { GRAPH_FORMAT } from "./schema.js";
import { INDEX_VERSION, indexVersion } from "./externals.js";
import { ContractSchema, FilesSchema } from "./schema.js";
import { writeAtomic } from "./fs.js";

/**
 * A brain written by a FlowBrain whose format this one no longer reads (DECISIONS 330). Updating used to leave it closed: the
 * index JSONs had other field names (`archivos`, `raiz`) and compile rejected them before reindexing could replace them, and
 * the table pages had ids (`tabla-orders`) the page type no longer accepts. Both are solved before indexing, with a copy of
 * what is touched in `_build/backup-<date>/`.
 */

/** Where the copies go: inside `_build/`, which is not versioned. One folder per run, never over an earlier one. */
async function backupFolder(root: string, now: Date): Promise<string> {
  const base = `_build/backup-${now.toISOString().split("T")[0]}`;
  for (let i = 1; ; i++) {
    const folder = i === 1 ? base : `${base}-${i}`;
    if (!(await stat(join(root, folder)).then(() => true, () => false))) return folder;
  }
}

const namesOf = async (dir: string, ext: string) => (await readdir(dir).catch(() => [] as string[])).filter((n) => n.endsWith(ext)).sort(cmp);

/**
 * The index files of `_build/` in a format this version does not read: older than `INDEX_VERSION` and with another shape. One
 * of the current shape stays even if it is old (it is still read, and says it is old), and so does one that is broken or
 * written by a newer version: those are reported as what they are.
 */
export async function oldIndexFiles(root: string): Promise<string[]> {
  const out: string[] = [];
  const parse = async (path: string): Promise<{ version?: unknown } | null> => {
    try {
      const j = JSON.parse(await readFile(join(root, path), "utf8")) as unknown;
      return j && typeof j === "object" ? (j as { version?: unknown }) : null;
    } catch {
      return null;
    }
  };
  for (const [folder, schema] of [["files", FilesSchema], ["contracts", ContractSchema]] as const) {
    for (const n of await namesOf(join(root, "_build", folder), ".json")) {
      const j = await parse(`_build/${folder}/${n}`);
      if (j && indexVersion(j) < INDEX_VERSION && !schema.safeParse(j).success) out.push(`_build/${folder}/${n}`);
    }
  }
  // What was extracted from a repo has no schema: it goes with that repo's manifest.
  for (const f of out.filter((x) => x.startsWith("_build/files/"))) {
    const x = f.replace("/files/", "/extraction/");
    if (await parse(x)) out.push(x);
  }
  for (const n of ["graph.json", "features.json", "backlinks.json"]) {
    const j = await parse(`_build/${n}`);
    const v = j?.version;
    const nodes = (j as { nodes?: unknown; nodos?: unknown } | null)?.nodes;
    const first = Array.isArray(nodes) ? (nodes[0] as { type?: unknown } | undefined) : undefined;
    const old = n === "graph.json" ? !!j && (typeof v !== "number" || v < GRAPH_FORMAT) && (!Array.isArray(nodes) || (!!first && typeof first.type !== "string")) : out.includes("_build/graph.json");
    if (j && old) out.push(`_build/${n}`);
  }
  return out;
}

/** The table pages with the id they had before the English rename (`technology/tabla-x.md`), pages and drafts. */
export async function oldTablePages(root: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (rel: string): Promise<void> => {
    for (const e of await readdir(join(root, rel), { withFileTypes: true }).catch(() => [])) {
      const path = `${rel}/${e.name}`;
      if (e.isDirectory()) await walk(path);
      else if (e.isFile() && /^tabla-[a-z0-9]+(-[a-z0-9]+)*\.md$/.test(e.name) && rel.split("/").at(-1) === "technology") out.push(path);
    }
  };
  await walk("technology");
  await walk("_drafts");
  return out.sort(cmp);
}

export interface OldFormatChange {
  /** Index files set aside: the repos they come from are indexed again. */
  index: string[];
  /** Table pages renamed, with their old path. */
  pages: string[];
  /** Files where a reference to a renamed page was updated. */
  references: string[];
  /** Pages that were not renamed because one with the new id already exists. */
  clashes: string[];
  /** Where the copy of everything touched is (relative to the brain); null if nothing was touched. */
  backup: string | null;
}

/** Folders of a brain that carry no references to pages, or that are code. */
const NOT_REFERENCES = new Set(["_build", "extractors", "node_modules", ".git"]);

/**
 * Brings a brain of an earlier format to this one, to call before indexing it: sets aside the index files this version cannot
 * read and, with `pages`, renames the table pages and whoever names them. Without `pages` (an automatic reindex, which nobody
 * watches) it does not touch what a person versions. It can be run again if it was interrupted: references are rewritten
 * before the pages are renamed.
 */
export async function bringOldFormat(root: string, options: { pages: boolean; now?: Date }): Promise<OldFormatChange> {
  const change: OldFormatChange = { index: await oldIndexFiles(root), pages: [], references: [], clashes: [], backup: null };
  const exists = (p: string) => stat(join(root, p)).then(() => true, () => false);
  const renamed = (p: string) => p.replace(/tabla-([^/]+)$/, "table-$1");
  if (options.pages) for (const p of await oldTablePages(root)) ((await exists(renamed(p))) ? change.clashes : change.pages).push(p);
  if (!change.index.length && !change.pages.length) return change;

  const backup = await backupFolder(root, options.now ?? new Date());
  const keep = async (path: string) => {
    await mkdir(dirname(join(root, backup, path)), { recursive: true });
    await cp(join(root, path), join(root, backup, path));
  };
  change.backup = backup;

  if (change.pages.length) {
    // A clash keeps its old id, and so do the references to it: they cannot be told apart from those to the new page.
    const clash = new Set(change.clashes.map((p) => p.split("/").at(-1)!.slice("tabla-".length, -3)));
    const ids = new Set(change.pages.map((p) => p.split("/").at(-1)!.slice("tabla-".length, -3)).filter((x) => !clash.has(x)));
    change.pages = change.pages.filter((p) => ids.has(p.split("/").at(-1)!.slice("tabla-".length, -3)));
    const rewrite = async (rel: string): Promise<void> => {
      for (const e of (await readdir(join(root, rel), { withFileTypes: true }).catch(() => [])).sort((a, b) => cmp(a.name, b.name))) {
        const path = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) {
          if (!NOT_REFERENCES.has(e.name)) await rewrite(path);
          continue;
        }
        if (!e.isFile() || !/\.(md|ya?ml)$/.test(e.name)) continue;
        const text = await readFile(join(root, path), "utf8");
        const now = text.replace(/(?<![\w-])tabla-([a-z0-9]+(?:-[a-z0-9]+)*)/g, (m, x: string) => (ids.has(x) ? `table-${x}` : m));
        const page = change.pages.includes(path);
        if (now === text && !page) continue;
        await keep(path);
        if (now !== text) await writeAtomic(join(root, path), now);
        if (now !== text && !page) change.references.push(path);
      }
    };
    await rewrite("");
    for (const p of change.pages) await rename(join(root, p), join(root, renamed(p)));
  }
  for (const p of change.index) {
    await keep(p);
    await rm(join(root, p), { force: true });
  }
  return change;
}

/** What to tell the person about `bringOldFormat` (nothing if it touched nothing). */
export function oldFormatNotices(c: OldFormatChange): string[] {
  const out: string[] = [];
  if (c.index.length) out.push(`the index was in an earlier FlowBrain's format: ${c.index.length} files were set aside to index the repos again (copy in ${c.backup})`);
  if (c.pages.length) out.push(`${c.pages.length} table pages had an id of an earlier FlowBrain: \`tabla-…\` is now \`table-…\`, also in the ${c.references.length} files that named them (copy in ${c.backup})`);
  if (c.clashes.length) out.push(`${c.clashes.length} table pages keep an id of an earlier FlowBrain because one with the new id already exists; keep one of the two: ${c.clashes.join(", ")}`);
  return out;
}
