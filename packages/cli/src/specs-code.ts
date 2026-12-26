import { spawnSync } from "node:child_process";
import { readFile, realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { blockAt, isInside, loadContext, maskSecrets, QueryError, type DiffLine, type Registry } from "@flowbrain/core";
import { activeBranch } from "./agent.js";

/**
 * The code of a rule or of a test outside a change (`/api/specs/code`), for Specifications and the Tests tab of a feature:
 * the same answer as `/api/changes/code`, read from the person's folder instead of a diff.
 *
 * The lines of the pages and of the index are those of the last index. If the file changed since, the function or the test is
 * looked for by its name; if it is not found, `moved` says that the lines may be others.
 */
export interface SpecCode {
  path: string;
  lines: DiffLine[];
  changed: false;
  /** The cited line, where it is now. */
  line: number | null;
  block: { from: number; to: number } | null;
  /** The branch the agent would write in: the one active in that folder. */
  editable: { ok: boolean; branch: string | null; current: string | null };
  moved?: true;
  reason?: string;
}

/** Where a file of the index is on disk. Only files of the index, and never outside its repo. */
export async function indexedFile(registry: Registry, brainName: unknown, file: unknown) {
  const b = typeof brainName === "string" ? registry.brain(brainName) : null;
  if (!b) throw new QueryError("unknown_node", `no such brain: ${String(brainName)}`);
  const ix = (await loadContext(b.root)).code, structure = typeof file === "string" ? ix?.structure.get(file) : undefined;
  if (!ix || !structure || typeof file !== "string") throw new QueryError("unknown_node", `no indexed file with that id: ${String(file)}`);
  const repo = file.slice(0, file.indexOf(":")), path = file.slice(repo.length + 1), root = ix.roots[repo];
  if (!root) throw new QueryError("invalid_parameter", `the index does not say where the clone of ${repo} is: run flowbrain brains apply ${b.name}`);
  return { brain: b.name, structure, repo, path, clone: resolve(b.root, root), commit: ix.commits[repo] ?? null };
}

/** The line nearest to `line` that holds the text. */
function nearest(lines: string[], line: number, has: (l: string) => boolean): number | null {
  for (let d = 0; d < lines.length; d++) {
    for (const n of d ? [line - d, line + d] : [line]) if (n >= 1 && n <= lines.length && has(lines[n - 1]!)) return n;
  }
  return null;
}

export async function specCode(registry: Registry, brainName: unknown, file: unknown, line: number | null, test: string | null, exact = false): Promise<SpecCode> {
  const at = await indexedFile(registry, brainName, file);
  const branch = activeBranch(at.clone), base = { path: at.path, changed: false as const, editable: { ok: branch !== null, branch, current: branch } };
  const none = (reason: string): SpecCode => ({ ...base, lines: [], line: null, block: null, reason });
  let target: string;
  try {
    const root = await realpath(at.clone);
    target = await realpath(resolve(root, at.path));
    if (!isInside(target, root)) throw new QueryError("invalid_parameter", `the path leaves the repo: ${at.path}`);
  } catch (e) {
    if (e instanceof QueryError) throw e;
    return none("it was moved or deleted since it was indexed");
  }
  const text = await readFile(target, "utf8");
  if (text.slice(0, 8000).includes("\0")) return none("binary");
  const now = text.split(/\r?\n/);
  if (now.length > 1 && now[now.length - 1] === "") now.pop();
  const lines: DiffLine[] = now.map((l, i) => ({ k: " ", o: i + 1, n: i + 1, text: maskSecrets(l) }));
  if (line === null) return { ...base, lines, line: null, block: null };

  const same = !!at.commit && spawnSync("git", ["diff", "--quiet", at.commit, "--", at.path], { cwd: at.clone, timeout: 20_000 }).status === 0;
  // `exact`: what starts on that line (the registration of a route), not the function around it.
  if (exact) return { ...base, lines, line: Math.min(now.length, line), block: blockAt(now, line), ...(same ? {} : { moved: true as const }) };
  // A constant is no function: the smallest thing that holds the line.
  const holds = test === null ? at.structure.symbols.filter((s) => s.line <= line && line <= (s.end ?? s.line)) : [];
  const symbol = holds.length ? holds.reduce((a, b) => ((b.end ?? b.line) - b.line < (a.end ?? a.line) - a.line ? b : a)) : null;
  if (same) return { ...base, lines, line, block: symbol?.end ? { from: symbol.line, to: symbol.end } : blockAt(now, line) };

  const name = test ?? symbol?.name.slice(symbol.name.lastIndexOf(".") + 1) ?? null, start = symbol?.line ?? line;
  const word = name && test === null ? new RegExp(`(?<![\\w$])${name.replace(/[^\w]/g, "\\$&")}(?![\\w$])`) : null;
  let found = name ? nearest(now, start, (l) => (word ? word.test(l) : l.includes(name))) : null;
  // The name of a test may be on the line after the call that defines it.
  if (found && test !== null && found > 1 && /\($/.test(now[found - 2]!.trim())) found--;
  const from = found ?? start, cited = Math.min(now.length, line + from - start);
  return { ...base, lines, line: cited, block: blockAt(now, from), ...(found ? {} : { moved: true }) };
}
