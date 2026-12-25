import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { writeAtomic, contextForPrompt, eolOf, normalizeEol, withEol, type Context } from "@flowbrain/core";

export const BUDGET_HOOK = 1500;

/** Name of the root directory of the git repo that contains `dir` (or `dir` itself if there is no .git). */
export async function repoName(dir: string): Promise<string> {
  let current = resolve(dir);
  for (;;) {
    try {
      await stat(resolve(current, ".git"));
      return basename(current);
    } catch {
      const parent = dirname(current);
      if (parent === current) return basename(resolve(dir));
      current = parent;
    }
  }
}

/** Entry Claude Code sends over stdin to a UserPromptSubmit hook (only the fields we use). */
export interface UserPromptSubmitEntry {
  prompt?: string;
  cwd?: string;
}

/**
 * Claude Code UserPromptSubmit hook: returns the JSON to print on stdout ("" if there is nothing to inject). It must
 * never block the user's prompt: on any error it returns "".
 */
export async function hookUserPromptSubmit(
  entry: UserPromptSubmitEntry,
  get: () => Promise<Context>,
  budget = BUDGET_HOOK,
): Promise<string> {
  if (!entry.prompt) return "";
  const ctx = await get();
  const repoDir = entry.cwd ? await repoName(entry.cwd) : null;
  const r = contextForPrompt(ctx, { prompt: entry.prompt, repoDir, budget_tokens: budget });
  if (r.text === "") return "";
  const text = r.text.includes("</flowbrain-context>") ? r.text.replace("</flowbrain-context>", `${NOTE_INSTRUCTION}\n${UNDERSTOOD_REMINDER}\n</flowbrain-context>`) : `${r.text}\n${NOTE_INSTRUCTION}\n${UNDERSTOOD_REMINDER}`;
  return JSON.stringify({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: text } }) + "\n";
}

/**
 * The same hook in a folder that holds the repos of several brains: there is no "current repo" to describe, but the agent has
 * to know the brains exist and what they are called (dec. 392).
 */
export function severalBrainsContext(brains: Array<{ name: string; repos: string[] }>): string {
  const text = [
    "<flowbrain-context>",
    "This folder holds several repos that are in the FlowBrain knowledge graph (MCP server `flowbrain`), each in its brain:",
    ...brains.map((b) => `- ${b.name}: ${b.repos.join(", ")}`),
    "Tools that take a piece (find_node, who_calls, walk, screen, impact, traceability…) look in all of them; `brain` picks one.",
    UNDERSTOOD_REMINDER,
    "</flowbrain-context>",
  ].join("\n");
  return JSON.stringify({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: text } }) + "\n";
}

// ---------- Notes: contradictions between the code and the brain ----------

import { NOTE_PREFIX, LEGACY_NOTE_PREFIX } from "./rules.js";
export * from "./rules.js";
/** The rules are read when the session starts and fade as it goes on: each message carries the one that has to come before the code (dec. 401). */
export const UNDERSTOOD_REMINDER = "FlowBrain's working rules: if this message asks for a change, before the first edit say in a few lines what you understood (what will be different, what it touches and reaches, which rules it meets, what is not clear), and wait only if a doubt changes what gets built.";
export const NOTE_INSTRUCTION = `If any of this contradicts the code, write a line \`${NOTE_PREFIX} <node-id>: <what changed>\` in your answer.`;

export interface Note {
  id: string;
  text: string;
}

const NOTE_LINE = new RegExp(`^(?:${NOTE_PREFIX}|${LEGACY_NOTE_PREFIX})\\s+(\\S+?):\\s+(.+)$`);

/** Lines `flowbrain-note <id>: <text>` in a text (tolerates bullets, quotes and backticks around them; the legacy `flowbrain-nota` prefix too). */
export function extractNotes(text: string): Note[] {
  const out: Note[] = [];
  for (const raw of text.split(/\r?\n/)) {
    let l = raw.replace(/^[\s>*-]*/, "").trimEnd();
    if (l.startsWith("`") && l.endsWith("`") && l.length > 1) l = l.slice(1, -1);
    const m = NOTE_LINE.exec(l);
    if (m) out.push({ id: m[1]!, text: m[2]!.trim() });
  }
  return out;
}

/** Notes written by the assistant in a Claude Code JSONL transcript. Unreadable lines are ignored. */
export function transcriptNotes(jsonl: string): Note[] {
  const out: Note[] = [];
  for (const line of jsonl.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let ev: { type?: string; message?: { content?: unknown } };
    try {
      ev = JSON.parse(line) as typeof ev;
    } catch {
      continue;
    }
    if (ev.type !== "assistant") continue;
    const c = ev.message?.content;
    const texts = typeof c === "string" ? [c] : Array.isArray(c) ? c.filter((b): b is { type: "text"; text: string } => (b as { type?: string })?.type === "text").map((b) => b.text) : [];
    for (const t of texts) out.push(...extractNotes(t));
  }
  return out;
}

const noteFile = (id: string) => `_drafts/notes/${id.replace(/[^a-z0-9-]+/gi, "_")}.md`;

/**
 * Adds notes to `_drafts/notes/<id>.md`, one bullet per note, without duplicating. Returns the paths written.
 * `source` identifies where it came from (a Claude Code session or `manual`).
 */
export async function annotate(rootBrain: string, notes: Note[], source: string): Promise<string[]> {
  const byId = new Map<string, string[]>();
  for (const n of notes) byId.set(n.id, [...(byId.get(n.id) ?? []), `- ${n.text} (${source})`]);
  const written: string[] = [];
  for (const [id, lines] of [...byId].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    const path = noteFile(id);
    const target = join(rootBrain, path);
    const raw = await readFile(target, "utf8").catch(() => `# Notes on \`${id}\`\n\n`);
    const eol = eolOf(raw);
    const previous = normalizeEol(raw);
    const existing = new Set(previous.split("\n"));
    const fresh = [...new Set(lines)].filter((l) => !existing.has(l));
    if (fresh.length === 0) continue;
    await mkdir(dirname(target), { recursive: true });
    await writeAtomic(target, withEol((previous.endsWith("\n") ? previous : `${previous}\n`) + fresh.join("\n") + "\n", eol));
    written.push(path);
  }
  return written;
}

export interface SessionEndEntry {
  session_id?: string;
  transcript_path?: string;
}

/** SessionEnd hook: saves the transcript's notes. It never fails towards Claude Code (the caller catches). */
export async function hookSessionEnd(entry: SessionEndEntry, rootBrain: string): Promise<string[]> {
  if (!entry.transcript_path) return [];
  const notes = transcriptNotes(await readFile(entry.transcript_path, "utf8"));
  return annotate(rootBrain, notes, `session ${entry.session_id ?? basename(entry.transcript_path, ".jsonl")}`);
}
