import { createHash } from "node:crypto";
import { mkdir, readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { blockAt, changesSince, cmp, gitText, readCards, writeAtomic } from "@flowbrain/core";

/**
 * Which rules were written for code that has changed since (dec. 437). Indexing reads the code again, but the rules are
 * text: nothing said which ones had to be looked at. For each rule it keeps how the code it cites was when someone last
 * wrote it or said it still holds, piece by piece (the function around the cited line), and compares.
 */

/** A cited piece as it was. `head`: its first line, to find it again wherever it moved. Without `head`, the whole file. */
interface Piece { ref: string; start: number; head?: string; sha: string }
interface Seen { page: string; pieces: Piece[] }
export interface RuleToReview {
  feature: string;
  rule: string;
  /** The references of the rule whose code is another. `gone`: that file is not there any more. */
  files: Array<{ ref: string; gone?: true }>;
}

/** In `_build/`, which git ignores: it is what was seen on this machine. */
export const SEEN_FILE = "rules-seen.json";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
/** The same code with other spaces, line breaks or trailing commas is the same code: a formatter changes no rule. */
const compact = (lines: string[]) => lines.join("").replace(/\s+/g, "").replace(/,(?=[)\]}])/g, "");
const indentOf = (l: string) => /^\s*/.exec(l)![0].replace(/\t/g, "    ").length;
const CONTAINER = /^\s*(?:(?:export|default|public|private|protected|internal|final|abstract|sealed|static|partial|data|open|pub)\s+)*(?:class|interface|trait|object|impl|module|namespace|enum|struct|describe)\b/;

/** Where the piece a line belongs to starts: the outermost function around it that is not a whole class, however long. */
function startOf(lines: string[], line: number): number | null {
  const own = lines[line - 1];
  if (own === undefined || !own.trim()) return null;
  let best = line, depth = indentOf(own);
  for (let i = line - 1; i >= 1 && depth > 0; i--) {
    const l = lines[i - 1]!;
    if (!l.trim() || indentOf(l) >= depth || /^\s*[)\]}]/.test(l)) continue;
    depth = indentOf(l);
    const b = blockAt(lines, i);
    if (CONTAINER.test(l) || !b) break;
    if (b.to >= line) best = i;
  }
  return best;
}
const blockSha = (lines: string[], start: number) => { const b = blockAt(lines, start); return b ? sha(compact(lines.slice(b.from - 1, b.to))) : null; };

/** `before`: the piece as it was, to find it by its first line if the cited number is no longer its own. */
function pieceOf(ref: string, { lines, at }: Read, before?: Piece): Piece {
  const n = Number(/#L(\d+)$/.exec(ref)?.[1] ?? 0);
  let start = n ? startOf(lines, n) : null;
  if (before?.head) {
    const same = at.get(before.head) ?? [];
    if (same.length) start = same.reduce((a, b) => (Math.abs(b - before.start) < Math.abs(a - before.start) ? b : a));
  }
  const own = start ? blockSha(lines, start) : null;
  return start && own ? { ref, start, head: sha(compact([lines[start - 1]!])), sha: own } : { ref, start: 0, sha: sha(compact(lines)) };
}
/** The lines of a text with where each one is, by what it says: many rules cite the same file. */
interface Read { lines: string[]; at: Map<string, number[]> }
function readLines(text: string): Read {
  const lines = text.split(/\r?\n/), at = new Map<string, number[]>();
  lines.forEach((l, i) => { const k = sha(compact([l])); at.set(k, [...(at.get(k) ?? []), i + 1]); });
  return { lines, at };
}
const intact = (p: Piece, r: Read): boolean => (p.head ? (r.at.get(p.head) ?? []).some((n) => blockSha(r.lines, n) === p.sha) : sha(compact(r.lines)) === p.sha);

async function readSeen(root: string): Promise<Record<string, Seen>> {
  try {
    const j = JSON.parse(await readFile(join(root, "_build", SEEN_FILE), "utf8")) as { version?: number; rules?: Record<string, Seen> };
    return j.version === 1 && j.rules ? j.rules : {};
  } catch {
    return {};
  }
}

interface Repo { root: string; commit?: string; dirtyFiles?: Record<string, string> }
async function reposOf(root: string): Promise<Map<string, Repo>> {
  const out = new Map<string, Repo>(), dir = join(root, "_build", "files");
  for (const f of (await readdir(dir).catch(() => [] as string[])).filter((x) => x.endsWith(".json"))) {
    try {
      const j = JSON.parse(await readFile(join(dir, f), "utf8")) as { repo?: string; root?: string; commit?: string; dirtyFiles?: Record<string, string> };
      if (j.repo && j.root) out.set(j.repo, { root: resolve(root, j.root), ...(j.commit ? { commit: j.commit } : {}), ...(j.dirtyFiles ? { dirtyFiles: j.dirtyFiles } : {}) });
    } catch { /* being written right now */ }
  }
  return out;
}

const QUEUE = new Map<string, Promise<unknown>>();
/** One at a time for each brain: it reads the file and writes it again. */
function inTurn<T>(root: string, f: () => Promise<T>): Promise<T> {
  const done = (QUEUE.get(root) ?? Promise.resolve()).then(f, f);
  QUEUE.set(root, done.catch(() => undefined));
  return done;
}

/**
 * The rules of a brain whose code changed since they were last looked at. A rule seen for the first time, or whose text or
 * files changed, starts from the code of now; the first ones, from the code the index read, so what changed after it counts.
 * `still`: rules (`feature|rule`) that were looked at and hold with the code as it is.
 */
export function rulesToReview(root: string, still: ReadonlySet<string> = new Set()): Promise<RuleToReview[]> {
  return inTurn(root, async () => {
    const [cards, before, repos] = await Promise.all([readCards(root), readSeen(root), reposOf(root)]);
    const out: RuleToReview[] = [], now: Record<string, Seen> = {}, texts = new Map<string, Promise<Read | null>>(), moved = new Map<string, ReturnType<typeof changesSince>>();
    const at = (ref: string) => { const i = ref.indexOf(":"), repo = repos.get(ref.slice(0, i)); return repo ? { name: ref.slice(0, i), repo, path: ref.slice(i + 1).replace(/#L\d+$/, "") } : null; };
    const textOf = (ref: string): Promise<Read | null> => {
      const x = at(ref), key = ref.replace(/#L\d+$/, "");
      if (!x) return Promise.resolve(null);
      if (!texts.has(key)) texts.set(key, readFile(join(x.repo.root, x.path), "utf8").then(readLines, () => null));
      return texts.get(key)!;
    };
    /** As the index read it: what is on disk, unless it changed after. */
    const indexed = async (ref: string): Promise<Read | null> => {
      const x = at(ref);
      if (!x?.repo.commit) return textOf(ref);
      if (!moved.has(x.name)) moved.set(x.name, changesSince(x.repo.root, x.repo.commit, x.repo.dirtyFiles));
      if (!(await moved.get(x.name)!)?.has(x.path) || x.repo.dirtyFiles?.[x.path] !== undefined) return textOf(ref);
      const was = await gitText(x.repo.root, ["show", `${x.repo.commit}:./${x.path}`]);
      return was === null ? textOf(ref) : readLines(was);
    };
    // Only the first time: a rule that arrives later, with someone else's code, was already written for that code.
    const first = !Object.keys(before).length;
    for (const card of cards) for (const e of card.specs ?? []) {
      const key = `${card.id}|${e.id}`, page = sha(JSON.stringify([e.text, e.files])), old = before[key];
      if (old && old.page === page && !still.has(key)) now[key] = old;
      else {
        const pieces: Piece[] = [];
        for (const ref of e.files) {
          const text = await (first ? indexed(ref) : textOf(ref));
          if (text) pieces.push(pieceOf(ref, text, old?.pieces.find((p) => p.ref === ref)));
        }
        now[key] = { page, pieces };
      }
      const files: RuleToReview["files"] = [];
      for (const p of now[key]!.pieces) {
        // A repo that is no longer in the brain says nothing of its rules.
        if (!at(p.ref)) continue;
        const text = await textOf(p.ref);
        if (!text) files.push({ ref: p.ref, gone: true });
        else if (!intact(p, text)) files.push({ ref: p.ref });
      }
      if (files.length) out.push({ feature: card.id, rule: e.id, files });
    }
    // A page left out for a moment (another branch) does not lose what was known of its rules.
    const all = Object.fromEntries([...Object.entries(before).filter(([k]) => !now[k]), ...Object.entries(now)].sort(([a], [b]) => cmp(a, b)));
    if (JSON.stringify(all) !== JSON.stringify(before)) {
      await mkdir(join(root, "_build"), { recursive: true });
      await writeAtomic(join(root, "_build", SEEN_FILE), JSON.stringify({ version: 1, rules: all }) + "\n");
    }
    return out;
  });
}

/** Before indexing: what the index read is about to be replaced, and with it how the code was. It never stops an indexing. */
export const keepSeen = (root: string): Promise<void> => rulesToReview(root).then(() => undefined, () => undefined);
