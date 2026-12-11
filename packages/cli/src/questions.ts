import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { cmp, normalizeEol, parseLegacyYaml, QueryError, REGISTRY_FILE, REPOS_FOLDER, toPosix, type Registry } from "@flowbrain/core";
import { DRAFT_FEATURE_QUESTIONS } from "@flowbrain/indexer";
import { L } from "./locale.js";

/**
 * The open questions of the analysis, in one list (dec. 327). What a model could not determine from the code and only a
 * person can say used to stay where each agent left it: a study subagent's doubts only in the message it returned, a
 * feature's in some section of its page, a connection's in the registry. Nothing gathered them, so nothing asked them
 * again. FlowBrain reads them where they are written, with one format, and lists them; an answer is written under its
 * question and the next analysis applies it and deletes the question.
 *
 * Where they live:
 * - `repos/<repo>/questions.md` of a brain: what studying that repo left open (one file per repo: study subagents run
 *   in parallel and never write the same file).
 * - The `## Open questions` section of a feature's page, in `product/` or `_drafts/product/`. Not the one of a service's
 *   page: the index writes it itself on every draft, with the calls it could not resolve, and Fidelity and
 *   `flowbrain evidence` already handle those. Nor the checklist every feature draft is born with.
 * - `questions:` of `flowbrain.yaml`: the connections nobody could confirm. They are settled by declaring the
 *   connection (`flowbrain evidence --guide`), not with an answer here.
 *
 * The format, the same in a page and in `questions.md`: one list item per question; its answer, when there is one, is
 * the sub-item `- Answer: …` under it.
 */

export const QUESTIONS_FILE = "questions.md";
/** The section headings read in a page; the first is the one written. */
export const QUESTIONS_HEADINGS = ["## Open questions", "## Preguntas abiertas"];
const ANSWER = /^\s+[-*+]\s+(?:\*\*)?(?:answer|respuesta)(?:\*\*)?\s*:\s*(?:\*\*)?\s*(.*)$/i;
const ITEM = /^(?:[-*+]|\d+[.)])\s+(.*)$/;
/** An item that only says there is nothing to ask. */
const NOTHING = /^(?:none|nothing|ninguna|ninguno|nada|n\/a|—|-)[\s.]*$/i;

export interface OpenQuestion {
  /** Stable while the question's text and file do not change: `q-` and eight hex digits. */
  id: string;
  /** The brain it belongs to; `null` for the registry's. */
  brain: string | null;
  /** Where it was left: studying a repo, in a page, or among the connections of the registry. */
  source: "repo" | "page" | "connection";
  /** The repo id, the page (its file name without `.md`) or `connections`. */
  about: string;
  /** The file it is written in, relative to the registry folder, and its line. */
  file: string;
  line: number;
  question: string;
  /** What a person answered; `null` while nobody did. An answered question is applied and deleted by the next analysis. */
  answer: string | null;
  status: "open" | "answered";
}

/** A question as it is written in a file: its text, its answer and the lines it takes (1-based, inclusive). */
export interface WrittenQuestion {
  line: number;
  end: number;
  question: string;
  answer: string | null;
  /** The lines of its answer sub-item, if it has one. */
  answerLines: [number, number] | null;
}

/**
 * The questions written in a text. With `section`, only the items under an open-questions heading (a page); without it,
 * every top-level item of the file (`questions.md`, where the heading is optional).
 */
export function readQuestions(text: string, section: boolean): WrittenQuestion[] {
  const lines = normalizeEol(text).split("\n");
  const out: WrittenQuestion[] = [];
  let inside = !section, fence = false, current: WrittenQuestion | null = null, inAnswer = false;
  const close = () => {
    if (current && !NOTHING.test(current.question)) out.push(current);
    current = null;
    inAnswer = false;
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    if (!fence && /^#{1,6}\s/.test(l)) {
      close();
      // Without a section, a heading is only a title; with one, the list ends at the next heading.
      if (section) inside = QUESTIONS_HEADINGS.some((h) => l.trim().toLowerCase() === h.toLowerCase());
      continue;
    }
    if (!inside) continue;
    const item = fence ? null : ITEM.exec(l);
    if (item) {
      close();
      current = { line: i + 1, end: i + 1, question: item[1]!.trim(), answer: null, answerLines: null };
      continue;
    }
    if (!current) continue;
    if (!l.trim()) { inAnswer = false; continue; }
    if (!/^\s/.test(l)) { close(); continue; }
    const answer = ANSWER.exec(l);
    if (answer) {
      current.answer = answer[1]!.trim();
      current.answerLines = [i + 1, i + 1];
      current.end = i + 1;
      inAnswer = true;
    } else if (inAnswer && current.answerLines && !/^\s+[-*+]\s/.test(l)) {
      current.answer = `${current.answer} ${l.trim()}`.trim();
      current.answerLines[1] = i + 1;
      current.end = i + 1;
    } else {
      inAnswer = false;
      current.question = `${current.question} ${l.trim().replace(/^[-*+]\s+/, "")}`.trim();
      current.end = i + 1;
    }
  }
  close();
  return out.map((q) => ({ ...q, answer: q.answer ? q.answer : null }));
}

/** A question read from a brain's folder, before it gets its id. */
export interface BrainQuestion extends WrittenQuestion {
  source: "repo" | "page";
  about: string;
  /** Relative to the brain's folder. */
  path: string;
}

/** The pages whose open questions count: the features', promoted or still drafts. */
const PAGE_FOLDERS = ["product", "_drafts/product"];
const CHECKLIST = new Set(DRAFT_FEATURE_QUESTIONS);

async function markdownUnder(root: string, folder: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (rel: string): Promise<void> => {
    for (const e of await readdir(join(root, rel), { withFileTypes: true }).catch(() => [])) {
      if (e.isDirectory()) await walk(`${rel}/${e.name}`);
      else if (e.name.endsWith(".md")) out.push(`${rel}/${e.name}`);
    }
  };
  await walk(folder);
  return out.sort(cmp);
}

/** Every open question written in a brain's folder: per repo and per page, in that order. */
export async function readBrainQuestions(root: string): Promise<BrainQuestion[]> {
  const out: BrainQuestion[] = [];
  const text = (path: string) => readFile(join(root, path), "utf8").catch(() => null);
  const repos = await readdir(join(root, REPOS_FOLDER), { withFileTypes: true }).catch(() => []);
  for (const d of repos.filter((x) => x.isDirectory()).map((x) => x.name).sort(cmp)) {
    const path = `${REPOS_FOLDER}/${d}/${QUESTIONS_FILE}`;
    const t = await text(path);
    if (t !== null) out.push(...readQuestions(t, false).map((q) => ({ ...q, source: "repo" as const, about: d, path })));
  }
  for (const folder of PAGE_FOLDERS) {
    for (const path of await markdownUnder(root, folder)) {
      const t = await text(path);
      if (t !== null) out.push(...readQuestions(t, true).filter((q) => !CHECKLIST.has(q.question)).map((q) => ({ ...q, source: "page" as const, about: path.slice(path.lastIndexOf("/") + 1, -3), path })));
    }
  }
  return out;
}

const idOf = (brain: string | null, path: string, question: string) =>
  `q-${createHash("sha1").update(`${brain ?? ""}\u0000${path}\u0000${question.replace(/\s+/g, " ").trim().toLowerCase()}`).digest("hex").slice(0, 8)}`;

/** The registry's own questions (`questions:` of `flowbrain.yaml`): the connections nobody could confirm. */
async function registryQuestions(registry: Registry): Promise<OpenQuestion[]> {
  const t = await readFile(join(registry.folder, REGISTRY_FILE), "utf8").catch(() => null);
  if (t === null) return [];
  let raw: unknown;
  try { raw = parseLegacyYaml(t); } catch { return []; }
  const list = (raw as { questions?: unknown } | null)?.questions;
  if (!Array.isArray(list)) return [];
  const line = Math.max(1, normalizeEol(t).split("\n").findIndex((l) => /^(questions|preguntas):/.test(l)) + 1);
  return list.filter((q): q is string => typeof q === "string" && q.trim() !== "").map((q) => ({ id: idOf(null, REGISTRY_FILE, q), brain: null, source: "connection" as const, about: "connections", file: REGISTRY_FILE, line, question: q.trim(), answer: null, status: "open" as const }));
}

/**
 * `flowbrain questions`: every open question of the project (or of one brain), in the order they are read. Never cut:
 * whoever shows them says how many there are.
 */
export async function questions(registry: Registry, brain?: string): Promise<OpenQuestion[]> {
  const out: OpenQuestion[] = brain ? [] : await registryQuestions(registry);
  for (const b of registry.brains.filter((x) => !brain || x.name === brain)) {
    for (const q of await readBrainQuestions(b.root)) {
      out.push({ id: idOf(b.name, q.path, q.question), brain: b.name, source: q.source, about: q.about, file: toPosix(relative(registry.folder, join(b.root, q.path))), line: q.line, question: q.question, answer: q.answer, status: q.answer ? "answered" : "open" });
    }
  }
  // Two identical questions in the same file: the second and later ones get a suffix, so every id names one.
  const seen = new Map<string, number>();
  for (const q of out) {
    const n = (seen.get(q.id) ?? 0) + 1;
    seen.set(q.id, n);
    if (n > 1) q.id = `${q.id}-${n}`;
  }
  return out;
}

/** How many are waiting for a person and how many already have an answer to apply. */
export const questionCounts = (qs: ReadonlyArray<{ answer: string | null }>) => ({ open: qs.filter((q) => !q.answer).length, answered: qs.filter((q) => q.answer).length });

/**
 * `flowbrain questions answer <id> <text>`: writes the answer under its question, in the file where it lives (replacing
 * an earlier one). The question stays until an analysis applies the answer and deletes it.
 */
export async function answerQuestion(registry: Registry, id: string, answer: string): Promise<OpenQuestion> {
  const text = answer.replace(/\s+/g, " ").trim();
  if (!text) throw new QueryError("invalid_parameter", L("the answer is empty: flowbrain questions answer <id> \"<answer>\"", "la respuesta está vacía: flowbrain questions answer <id> \"<respuesta>\""));
  const all = await questions(registry);
  const matches = all.filter((q) => q.id === id || q.id.startsWith(id));
  const q = matches.find((x) => x.id === id) ?? (matches.length === 1 ? matches[0] : undefined);
  if (!q) {
    throw new QueryError(
      "unknown_node",
      matches.length > 1
        ? L(`${id} names ${matches.length} questions (${matches.map((x) => x.id).join(", ")}): write the whole id`, `${id} nombra ${matches.length} preguntas (${matches.map((x) => x.id).join(", ")}): escribí el id completo`)
        : L(`no open question has the id ${id}: flowbrain questions lists them`, `ninguna pregunta abierta tiene el id ${id}: flowbrain questions las lista`),
    );
  }
  if (q.source === "connection") {
    throw new QueryError(
      "invalid_parameter",
      L(`${q.id} is a connection question: it is settled by declaring the connection in ${REGISTRY_FILE} (flowbrain evidence --guide, step 4), not with an answer here`, `${q.id} es una pregunta de conexión: se resuelve declarando la conexión en ${REGISTRY_FILE} (flowbrain evidence --guide, paso 4), no con una respuesta acá`),
    );
  }
  const path = join(registry.folder, q.file);
  const raw = await readFile(path, "utf8");
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = normalizeEol(raw).split("\n");
  const written = readQuestions(lines.join("\n"), q.source === "page").find((w) => w.line === q.line);
  if (!written) throw new QueryError("unknown_node", L(`${q.file} changed while answering: run flowbrain questions again`, `${q.file} cambió mientras se respondía: corré flowbrain questions de nuevo`));
  const sub = `  - Answer: ${text}`;
  if (written.answerLines) lines.splice(written.answerLines[0] - 1, written.answerLines[1] - written.answerLines[0] + 1, sub);
  else lines.splice(written.end, 0, sub);
  await writeFile(path, lines.join(eol));
  return { ...q, answer: text, status: "answered" };
}

/** The list for a person: by brain, each question with its id, where it is and its answer. */
export function questionsText(qs: OpenQuestion[]): string {
  if (!qs.length) return L("No open questions: nothing the analysis left for a person to answer.\n", "No hay preguntas abiertas: el análisis no dejó nada para que responda una persona.\n");
  const out: string[] = [];
  const groups = new Map<string, OpenQuestion[]>();
  for (const q of qs) (groups.get(q.brain ?? "") ?? groups.set(q.brain ?? "", []).get(q.brain ?? "")!).push(q);
  for (const [brain, list] of groups) {
    out.push(brain ? `${brain}:` : L("connections between brains:", "conexiones entre cerebros:"));
    for (const q of list) {
      out.push(`  ${q.id}  ${q.source === "connection" ? "" : `${q.about}: `}${q.question}`);
      out.push(`      ${q.file}:${q.line}${q.answer ? L(` · answered, not applied yet: ${q.answer}`, ` · respondida, falta aplicarla: ${q.answer}`) : ""}`);
    }
  }
  const c = questionCounts(qs);
  out.push(
    L(
      `${c.open} waiting for an answer, ${c.answered} answered and not applied yet. Answer one with: flowbrain questions answer <id> "<answer>"; the next analysis applies it and deletes the question.`,
      `${c.open} esperando respuesta, ${c.answered} respondidas sin aplicar. Para responder una: flowbrain questions answer <id> "<respuesta>"; el próximo análisis la aplica y borra la pregunta.`,
    ),
  );
  return out.join("\n") + "\n";
}
