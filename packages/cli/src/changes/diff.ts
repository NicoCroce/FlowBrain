import { lstat, open, readFile, readlink, realpath } from "node:fs/promises";
import { join } from "node:path";
import { fileKind, IS_TEST, maskSecrets, type ChangeFile, type DiffLine, type FileDiff } from "@flowbrain/core";
import { git } from "./git.js";
import type { ChangeTarget, DiffReader } from "./target.js";

/**
 * What a change touches, read from git. A pull request is always its commits; a branch or worktree with uncommitted work is
 * its checkout's files on disk (new files that git does not track yet included, ignored ones never).
 */

/** The empty tree: the base when the head shares no history with anything. */
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
/** Beyond this a new untracked file is not read into the diff. */
const MAX_UNTRACKED_BYTES = 10 * 1024 * 1024;

/** The same flags on every diff: no external tool, no color, `a/` and `b/` whatever the user configured, names as they are. */
const BASE_FLAGS = ["-c", "core.quotepath=off", "--literal-pathspecs", "diff", "--no-ext-diff", "--no-textconv", "--no-color", "--src-prefix=a/", "--dst-prefix=b/", "-M"];

interface Change {
  files: ChangeFile[];
  /** New files git does not track, by path. */
  untracked: Set<string>;
}

/** Folder where git compares the base with: the checkout's files on disk, or the clone for a plain commit. */
function where(t: ChangeTarget): { cwd: string; revs: string[] } {
  const base = t.base ?? EMPTY_TREE;
  return t.uncommitted && t.checkout ? { cwd: t.checkout, revs: [base] } : { cwd: t.clone, revs: [base, t.head] };
}

const STATUS: Record<string, ChangeFile["status"]> = { A: "added", D: "deleted", R: "renamed", C: "added" };

function parseRaw(out: string): Array<{ path: string; from: string | null; status: ChangeFile["status"] }> {
  const t = out.split("\0");
  const files: Array<{ path: string; from: string | null; status: ChangeFile["status"] }> = [];
  for (let i = 0; i < t.length; i++) {
    const meta = t[i]!;
    if (!meta.startsWith(":")) continue;
    const letter = meta.split(" ").pop()?.[0] ?? "M";
    if (letter === "U") {
      i++;
      continue;
    }
    if (letter === "R" || letter === "C") {
      const from = t[++i]!, path = t[++i]!;
      files.push({ path, from: letter === "R" ? from : null, status: STATUS[letter]! });
    } else files.push({ path: t[++i]!, from: null, status: STATUS[letter] ?? "modified" });
  }
  return files;
}

function parseNumstat(out: string): Map<string, { add: number; del: number; binary: boolean }> {
  const t = out.split("\0");
  const map = new Map<string, { add: number; del: number; binary: boolean }>();
  for (let i = 0; i < t.length; i++) {
    const m = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(t[i]!);
    if (!m) continue;
    // A rename has an empty path here and the two names in the next entries.
    const path = m[3] === "" ? (i += 2, t[i]!) : m[3]!;
    map.set(path, { add: m[1] === "-" ? 0 : Number(m[1]), del: m[2] === "-" ? 0 : Number(m[2]), binary: m[1] === "-" });
  }
  return map;
}

/** A file read from disk without following links out of the clone. */
async function readUntracked(root: string, path: string): Promise<{ text: string | null; binary: boolean; reason?: string }> {
  const full = join(root, path);
  const st = await lstat(full).catch(() => null);
  if (!st) return { text: null, binary: false, reason: "The file is gone." };
  // A link is what git stores for it: its target as text, never the file it points to.
  if (st.isSymbolicLink()) return { text: await readlink(full).catch(() => ""), binary: false };
  if (!st.isFile()) return { text: null, binary: false, reason: "Not a regular file." };
  // The real path must stay inside the checkout (a folder swapped for a link would lead out).
  const [rf, rr] = await Promise.all([realpath(full).catch(() => null), realpath(root).catch(() => null)]);
  if (!rf || !rr || (rf !== rr && !rf.startsWith(rr + "/") && !rf.startsWith(rr + "\\"))) return { text: null, binary: false, reason: "Outside the clone." };
  if (st.size > MAX_UNTRACKED_BYTES) return { text: null, binary: true, reason: "Too large to show." };
  const fh = await open(full, "r").catch(() => null);
  if (!fh) return { text: null, binary: false, reason: "The file could not be read." };
  try {
    const head = Buffer.alloc(Math.min(8000, st.size));
    await fh.read(head, 0, head.length, 0);
    if (head.includes(0)) return { text: null, binary: true };
  } finally {
    await fh.close();
  }
  return { text: await readFile(full, "utf8"), binary: false };
}

const linesOf = (text: string): string[] => {
  if (text === "") return [];
  const parts = text.split("\n");
  if (parts[parts.length - 1] === "") parts.pop();
  return parts;
};

async function collect(t: ChangeTarget): Promise<Change> {
  const { cwd, revs } = where(t);
  const [raw, num] = await Promise.all([git(cwd, [...BASE_FLAGS, "--raw", "-z", ...revs]), git(cwd, [...BASE_FLAGS, "--numstat", "-z", ...revs])]);
  const stats = parseNumstat(num);
  const files: ChangeFile[] = parseRaw(raw).map((f) => {
    const s = stats.get(f.path);
    return { path: f.path, from: f.from, status: f.status, additions: s?.add ?? 0, deletions: s?.del ?? 0, binary: s?.binary ?? false, test: IS_TEST.test(f.path), kind: fileKind(f.path) };
  });
  const untracked = new Set<string>();
  if (t.uncommitted && t.checkout) {
    const list = (await git(t.checkout, ["-c", "core.quotepath=off", "ls-files", "-o", "--exclude-standard", "-z"])).split("\0").filter((p) => p && !p.endsWith("/"));
    for (const p of list) {
      if (files.some((f) => f.path === p)) continue;
      const r = await readUntracked(t.checkout, p);
      untracked.add(p);
      files.push({ path: p, from: null, status: "added", additions: r.text === null ? 0 : linesOf(r.text).length, deletions: 0, binary: r.binary, test: IS_TEST.test(p), kind: fileKind(p) });
    }
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { files, untracked };
}

/** One hunk list from git's unified diff. Counts in each `@@` header say where a hunk ends, so a line that looks like a header is still a line. */
function parseUnified(out: string): { lines: DiffLine[]; binary: boolean; hunks: number } {
  const lines: DiffLine[] = [];
  let binary = false, hunks = 0, o = 0, n = 0, oldLeft = 0, newLeft = 0;
  for (const line of out.split("\n")) {
    if (oldLeft > 0 || newLeft > 0) {
      const c = line[0];
      if (c === "\\") continue;
      const text = maskSecrets(line.slice(1));
      if (c === "+") lines.push({ k: "+", o: null, n: n++, text }), newLeft--;
      else if (c === "-") lines.push({ k: "-", o: o++, n: null, text }), oldLeft--;
      else lines.push({ k: " ", o: o++, n: n++, text }), oldLeft--, newLeft--;
      continue;
    }
    const h = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/.exec(line);
    if (h) {
      hunks++;
      o = Number(h[1]);
      n = Number(h[3]);
      oldLeft = h[2] === undefined ? 1 : Number(h[2]);
      newLeft = h[4] === undefined ? 1 : Number(h[4]);
      // With a zero count the numbering starts after the given line.
      if (oldLeft === 0) o++;
      if (newLeft === 0) n++;
      lines.push({ k: "@", o: null, n: null, text: maskSecrets(h[5] ?? "") });
    } else if (hunks === 0 && (/^Binary files .* differ$/.test(line) || line === "GIT binary patch")) binary = true;
  }
  return { lines, binary, hunks };
}

/** A new file as git would show it: one hunk, every line added. */
function addedLines(text: string): DiffLine[] {
  const body = linesOf(text);
  return [{ k: "@", o: null, n: null, text: "" }, ...body.map((l, i) => ({ k: "+" as const, o: null, n: i + 1, text: maskSecrets(l) }))];
}

export const diffReader: DiffReader = {
  async files(t) {
    return (await collect(t)).files;
  },

  async file(t, path, full) {
    const { files, untracked } = await collect(t);
    const f = files.find((x) => x.path === path);
    if (!f) throw new Error(`${path} is not part of this change.`);
    const result = (lines: DiffLine[], reason?: string): FileDiff => ({ path, lines, full, ...(reason ? { reason } : {}) });
    if (untracked.has(path)) {
      const r = await readUntracked(t.checkout!, path);
      if (r.text === null) return result([], r.reason ?? (r.binary ? "binary" : "empty"));
      return result(addedLines(r.text), r.text === "" ? "empty file" : undefined);
    }
    const { cwd, revs } = where(t);
    const out = await git(cwd, [...BASE_FLAGS, full ? "-U1000000" : "-U3", ...revs, "--", ...(f.from ? [f.from] : []), path]);
    const parsed = parseUnified(out);
    if (parsed.binary || f.binary) return result([], "binary");
    if (parsed.hunks === 0) return result([], f.status === "renamed" ? "renamed with no changes" : "only the mode or the type changed");
    return result(parsed.lines);
  },

  async code(t, path) {
    const f = (await collect(t)).files.find((x) => x.path === path);
    if (f?.status === "deleted") return { path, lines: [], full: true, changed: true, reason: "the change deletes this file" };
    if (f) {
      const d = await diffReader.file(t, path, true);
      // A rename or a new mode has no lines of its own: the file as it is.
      if (d.lines.length || f.binary) return { ...d, lines: d.lines.filter((l) => l.k !== "@"), changed: true };
    }
    let text: string | null, reason: string | undefined;
    if (t.uncommitted && t.checkout) ({ text, reason } = await readUntracked(t.checkout, path));
    else text = await git(t.clone, ["show", `${t.head}:${path}`]).catch(() => null);
    if (text === null) return { path, lines: [], full: true, changed: !!f, reason: reason ?? "the file could not be read" };
    if (text.includes("\0")) return { path, lines: [], full: true, changed: !!f, reason: "binary" };
    return { path, lines: linesOf(text).map((l, i) => ({ k: " " as const, o: i + 1, n: i + 1, text: maskSecrets(l) })), full: true, changed: !!f };
  },

  async raw(t) {
    const { cwd, revs } = where(t);
    let out = await git(cwd, [...BASE_FLAGS, "-U0", ...revs]);
    if (t.uncommitted && t.checkout) {
      const { files, untracked } = await collect(t);
      for (const f of files) {
        if (!untracked.has(f.path) || f.binary) continue;
        const r = await readUntracked(t.checkout, f.path);
        if (r.text === null || r.text === "") continue;
        const body = linesOf(r.text);
        if (out && !out.endsWith("\n")) out += "\n";
        out += `diff --git a/${f.path} b/${f.path}\nnew file mode 100644\n--- /dev/null\n+++ b/${f.path}\n@@ -0,0 +1,${body.length} @@\n${body.map((l) => `+${l}`).join("\n")}\n`;
      }
    }
    return out;
  },
};
