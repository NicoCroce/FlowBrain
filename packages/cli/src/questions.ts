import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { cmp, confirmConnection, interpretRegistry, normalizeEol, noteRegistryQuestion, parseLegacyYaml, QueryError, readRegistry, REGISTRY_FILE, REPOS_FOLDER, toPosix, type Registry } from "@flowbrain/core";
import { evidence, identifiers } from "./evidence.js";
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
 * - The connections no person confirmed (dec. 328): one per candidate of `flowbrain evidence`, computed, not written by
 *   anybody. Answering one declares the connection in `flowbrain.yaml` with `origin: person`; what a person says about
 *   a base that is no connection is kept in `questions:` of that file, with the notes `brains propose` left.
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
  /** For a connection the evidence suggests: what an answer needs to declare it. Absent in the registry's own notes. */
  connection?: { from: string; base: string; by: string; toward: string | null; options: string[]; calls: number };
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
/** How each item of the draft checklist starts, in every wording it had: today's, and the ones older versions wrote. */
const CHECKLIST = [
  ...DRAFT_FEATURE_QUESTIONS.map((q) => q.slice(0, q.indexOf("?") + 1).replace(/\?$/, "")),
  "¿Es el nombre que usa el negocio",
  "¿Es este el nombre que usa el negocio",
  "¿Es la misma funcionalidad que otra con otro nombre",
  "¿Qué equipo es responsable",
];
const isChecklist = (question: string) => CHECKLIST.some((c) => question.startsWith(c));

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
      if (t !== null) out.push(...readQuestions(t, true).filter((q) => !isChecklist(q.question)).map((q) => ({ ...q, source: "page" as const, about: path.slice(path.lastIndexOf("/") + 1, -3), path })));
    }
  }
  return out;
}

const idOf = (brain: string | null, path: string, question: string) =>
  `q-${createHash("sha1").update(`${brain ?? ""}\u0000${path}\u0000${question.replace(/\s+/g, " ").trim().toLowerCase()}`).digest("hex").slice(0, 8)}`;

/** The text of a base that tells its target apart in a connection (`by`): its variable, or the base itself for a host. */
const byOf = (base: string) => {
  const ids = identifiers(base);
  return ids.find((n) => !/^[a-z]+$/.test(n)) ?? ids[0] ?? base;
};
/** How `questions:` keeps what a person said about a base that is no connection: this prefix, then their words. */
const SAID = " — a person said: ";
const saidKey = (from: string, base: string) => `${from} · ${base}${SAID}`;

/** The notes of `questions:` in `flowbrain.yaml`, with the line of that key. */
async function registryNotes(folder: string): Promise<{ notes: string[]; line: number }> {
  const t = await readFile(join(folder, REGISTRY_FILE), "utf8").catch(() => null);
  if (t === null) return { notes: [], line: 1 };
  let raw: unknown;
  try { raw = parseLegacyYaml(t); } catch { return { notes: [], line: 1 }; }
  const list = (raw as { questions?: unknown } | null)?.questions;
  const lines = normalizeEol(t).split("\n");
  const at = (key: RegExp) => lines.findIndex((l) => key.test(l)) + 1;
  return { notes: Array.isArray(list) ? list.filter((q): q is string => typeof q === "string" && q.trim() !== "").map((q) => q.trim()) : [], line: at(/^(questions|preguntas):/) || at(/^(connections|conexiones):/) || 1 };
}

/**
 * `flowbrain questions`: every open question of the project (or of one brain), in the order they are read: the
 * registry's notes, then each brain with its connections, its repos and its pages. Never cut: whoever shows them says
 * how many there are. `connections: false` skips the candidates, which need the index of every brain: only what is
 * written in the brains' files.
 */
export async function questions(registry: Registry, brain?: string, options: { connections?: boolean } = {}): Promise<OpenQuestion[]> {
  const out: OpenQuestion[] = [];
  const withConnections = options.connections !== false;
  const { notes, line } = withConnections ? await registryNotes(registry.folder) : { notes: [], line: 1 };
  // A connection the evidence suggests and no person confirmed is a question whether or not somebody wrote it down.
  const candidates = withConnections ? (await evidence(registry)).candidates.filter((c) => !c.firm) : [];
  if (!brain) {
    // What `brains propose` or a model left written, minus what a candidate already asks, what a person said about one
    // and what names a base a person already confirmed.
    const settled = registry.connections.filter((c) => c.origin === "person" && c.by).map((c) => c.by!);
    for (const n of notes.filter((n) => !n.includes(SAID) && !candidates.some((c) => n.includes(byOf(c.base))) && !settled.some((by) => n.includes(by))))
      out.push({ id: idOf(null, REGISTRY_FILE, n), brain: null, source: "connection", about: "connections", file: REGISTRY_FILE, line, question: n, answer: null, status: "open" });
  }
  for (const b of registry.brains.filter((x) => !brain || x.name === brain)) {
    for (const c of candidates.filter((c) => c.from.startsWith(`${b.name}/`))) {
      const said = notes.find((n) => n.startsWith(saidKey(c.from, c.base)));
      const answer = said ? said.slice(saidKey(c.from, c.base).length).trim() || null : null;
      out.push({ id: idOf(b.name, REGISTRY_FILE, `${c.from} ${c.base}`), brain: b.name, source: "connection", about: c.from, file: REGISTRY_FILE, line, question: c.question, answer, status: answer ? "answered" : "open", connection: { from: c.from, base: c.base, by: byOf(c.base), toward: c.toward, options: c.options, calls: c.calls } });
    }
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

/** What answering did: the question with its answer and, for a connection, the target that was declared. */
export interface Answered extends OpenQuestion {
  /** `brain/svc-id` of the connection declared in `flowbrain.yaml` with `origin: person`; absent if none was. */
  declared?: string;
}

const pick = (all: OpenQuestion[], id: string): OpenQuestion | null => {
  const matches = all.filter((q) => q.id === id || q.id.startsWith(id));
  const q = matches.find((x) => x.id === id) ?? (matches.length === 1 ? matches[0] : undefined);
  if (!q && matches.length > 1) throw new QueryError("unknown_node", L(`${id} names ${matches.length} questions (${matches.map((x) => x.id).join(", ")}): write the whole id`, `${id} nombra ${matches.length} preguntas (${matches.map((x) => x.id).join(", ")}): escribí el id completo`));
  return q ?? null;
};

const REF = /^[a-z0-9][a-z0-9-]*\/[a-z]+-[a-z0-9-]+$/;
const YES = /^(y|yes|s|si|sí)$/i;

/** Answers a connection question: `yes` or a `brain/svc-id` declares the connection; anything else is kept as what the person said. */
async function answerConnection(registry: Registry, q: OpenQuestion, text: string, today: string): Promise<Answered> {
  const c = q.connection;
  if (!c) {
    throw new QueryError(
      "invalid_parameter",
      L(`${q.id} is a note of ${REGISTRY_FILE} (questions:), not a connection FlowBrain can declare: edit that file and delete the line once it is settled`, `${q.id} es una nota de ${REGISTRY_FILE} (questions:), no una conexión que FlowBrain pueda declarar: editá ese archivo y borrá la línea cuando esté resuelta`),
    );
  }
  const yes = YES.test(text);
  if (yes && !c.toward) {
    throw new QueryError(
      "invalid_parameter",
      c.options.length
        ? L(`${q.id} has no single suggested target to say yes to: answer with one of ${c.options.join(", ")}, or say what system it is`, `${q.id} no tiene un único destino sugerido al que decirle que sí: respondé con uno de ${c.options.join(", ")}, o decí qué sistema es`)
        : L(`${q.id} has no suggested target to say yes to: answer with a brain/svc-id, or say what system it is`, `${q.id} no tiene un destino sugerido al que decirle que sí: respondé con un cerebro/svc-id, o decí qué sistema es`),
    );
  }
  const toward = yes ? c.toward : REF.test(text) ? text : null;
  if (toward && !registry.brain(toward.slice(0, toward.indexOf("/")))) throw new QueryError("unknown_node", L(`brain does not exist: ${toward.slice(0, toward.indexOf("/"))} (in ${toward})`, `no existe el cerebro: ${toward.slice(0, toward.indexOf("/"))} (en ${toward})`));
  const path = join(registry.folder, REGISTRY_FILE);
  const raw = await readFile(path, "utf8");
  const key = saidKey(c.from, c.base);
  // A connection replaces whatever was said before about that base; otherwise, the words are kept under its key.
  const next = toward
    ? noteRegistryQuestion(confirmConnection(raw, { from: c.from, toward, by: c.by, evidence: `confirmed by a person (flowbrain questions, ${today}): ${yes ? `yes, it goes to ${toward}` : text}` }), key, null)
    : noteRegistryQuestion(raw, key, `${key}${text}`);
  try {
    interpretRegistry(next, registry.folder);
  } catch (e) {
    throw new QueryError("invalid_parameter", L(`that answer would leave ${REGISTRY_FILE} invalid, nothing was written: ${(e as Error).message}`, `esa respuesta dejaría ${REGISTRY_FILE} inválido, no se escribió nada: ${(e as Error).message}`));
  }
  await writeFile(path, next);
  return { ...q, answer: text, status: "answered", ...(toward ? { declared: toward } : {}) };
}

/**
 * `flowbrain questions answer <id> <text>`: writes the answer where its question lives. Under the question, in a repo's
 * `questions.md` or in a page (replacing an earlier one): it stays until an analysis applies the answer and deletes it.
 * In `flowbrain.yaml`, for a connection: `yes` or a `brain/svc-id` declares it with `origin: person`.
 */
export async function answerQuestion(registry: Registry, id: string, answer: string, now: Date = new Date()): Promise<Answered> {
  const text = answer.replace(/\s+/g, " ").trim();
  if (!text) throw new QueryError("invalid_parameter", L("the answer is empty: flowbrain questions answer <id> \"<answer>\"", "la respuesta está vacía: flowbrain questions answer <id> \"<respuesta>\""));
  // The files first (no index needed); the connections only if it is not one of those.
  let q = pick(await questions(registry, undefined, { connections: false }), id);
  if (!q) {
    // The registry as it is now: an earlier answer of this run may have declared a connection.
    const fresh = await readRegistry(registry.folder);
    q = pick(await questions(fresh), id);
    if (q) return answerConnection(fresh, q, text, now.toISOString().slice(0, 10));
  }
  if (!q) throw new QueryError("unknown_node", L(`no open question has the id ${id}: flowbrain questions lists them`, `ninguna pregunta abierta tiene el id ${id}: flowbrain questions las lista`));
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

/** What to tell the person after an answer was written. */
export const answerMessage = (a: Answered): string =>
  a.declared
    ? L(`Connection declared in ${REGISTRY_FILE}: ${a.connection!.from} → ${a.declared}, by ${a.connection!.by}, confirmed by a person. The queries use it from now on; flowbrain brains viewer redraws the map.\n`, `Conexión declarada en ${REGISTRY_FILE}: ${a.connection!.from} → ${a.declared}, por ${a.connection!.by}, confirmada por una persona. Las consultas ya la usan; flowbrain brains viewer redibuja el mapa.\n`)
    : a.source === "connection"
      ? L(`Kept in ${REGISTRY_FILE} (questions:) as what a person said: it is not asked again, and the next analysis reads it before declaring anything.\n`, `Quedó en ${REGISTRY_FILE} (questions:) como lo que dijo una persona: no se vuelve a preguntar, y el próximo análisis lo lee antes de declarar nada.\n`)
      : L(`Answer written in ${a.file}: the next analysis applies it and deletes the question.\n`, `Respuesta escrita en ${a.file}: el próximo análisis la aplica y borra la pregunta.\n`);

const where = (q: OpenQuestion) => `${q.file}:${q.line}`;
/** For a connection, what can be answered. */
const connectionHint = (q: OpenQuestion): string =>
  !q.connection
    ? ""
    : q.connection.toward
      ? L(`"yes" confirms ${q.connection.toward}; another brain/svc-id declares that one; anything else is kept as what you said.`, `"sí" confirma ${q.connection.toward}; otro cerebro/svc-id declara ese; cualquier otra cosa queda como lo que dijiste.`)
      : q.connection.options.length
        ? L(`Answer with one of ${q.connection.options.join(", ")} to declare it; anything else is kept as what you said.`, `Respondé con uno de ${q.connection.options.join(", ")} para declararla; cualquier otra cosa queda como lo que dijiste.`)
        : L("Answer with a brain/svc-id to declare it, or say what system it is.", "Respondé con un cerebro/svc-id para declararla, o decí qué sistema es.");

/** The list for a person: by brain, each question with its id, where it is and its answer. */
export function questionsText(qs: OpenQuestion[]): string {
  if (!qs.length) return L("No open questions: nothing the analysis left for a person to answer.\n", "No hay preguntas abiertas: el análisis no dejó nada para que responda una persona.\n");
  const out: string[] = [];
  const groups = new Map<string, OpenQuestion[]>();
  for (const q of qs) (groups.get(q.brain ?? "") ?? groups.set(q.brain ?? "", []).get(q.brain ?? "")!).push(q);
  for (const [brain, list] of groups) {
    out.push(brain ? `${brain}:` : L(`notes in ${REGISTRY_FILE} (questions:):`, `notas en ${REGISTRY_FILE} (questions:):`));
    for (const q of list) {
      out.push(`  ${q.id}  ${q.brain ? `${q.about}: ` : ""}${q.question}`);
      out.push(`      ${where(q)}${q.answer ? L(` · answered, not applied yet: ${q.answer}`, ` · respondida, falta aplicarla: ${q.answer}`) : ""}`);
    }
  }
  const c = questionCounts(qs);
  out.push(
    L(
      `${c.open} waiting for an answer, ${c.answered} answered and not applied yet. flowbrain questions ask goes through them one by one in this terminal; flowbrain questions answer <id> "<answer>" answers one. The next analysis applies each answer and deletes its question.`,
      `${c.open} esperando respuesta, ${c.answered} respondidas sin aplicar. flowbrain questions ask las recorre de a una en esta terminal; flowbrain questions answer <id> "<respuesta>" responde una. El próximo análisis aplica cada respuesta y borra su pregunta.`,
    ),
  );
  return out.join("\n") + "\n";
}

/** What going through the questions needs from the world: the list, how to write an answer, and the person. */
export interface AskIo {
  list(): Promise<OpenQuestion[]>;
  /** Writes an answer and returns what to tell the person; throws with the reason when the answer is refused. */
  answer(id: string, text: string): Promise<string>;
  ask(question: string): Promise<string>;
  write(text: string): void;
}

/**
 * `flowbrain questions ask`: goes through the open questions with the person, in the terminal, without a model
 * (dec. 328). With more than one group (a repo, a feature, a service's connections) it first shows them with how many
 * each has, to pick one or take all in order. Each question: Enter skips it, `q` stops; nothing is cut and nothing is
 * answered for the person. Returns how many were answered and how many stay open.
 */
export async function askQuestions(io: AskIo, filter: { about?: string } = {}): Promise<{ answered: number; open: number }> {
  const all = (await io.list()).filter((q) => q.status === "open" && (!filter.about || q.about === filter.about));
  // A note of the registry has no answer FlowBrain can write: it is settled by editing that file.
  const askable = all.filter((q) => q.source !== "connection" || q.connection);
  const notes = all.length - askable.length;
  const notesLine = notes ? L(`${notes} ${notes === 1 ? "note" : "notes"} in ${REGISTRY_FILE} (questions:) ${notes === 1 ? "is" : "are"} settled by editing that file: flowbrain questions shows ${notes === 1 ? "it" : "them"}.\n`, `${notes} ${notes === 1 ? "nota" : "notas"} de ${REGISTRY_FILE} (questions:) se ${notes === 1 ? "resuelve" : "resuelven"} editando ese archivo: flowbrain questions ${notes === 1 ? "la" : "las"} muestra.\n`) : "";
  if (!askable.length) {
    io.write(L("No open questions to go through.\n", "No hay preguntas abiertas para recorrer.\n") + notesLine);
    return { answered: 0, open: all.length };
  }
  const groups = new Map<string, OpenQuestion[]>();
  for (const q of askable) {
    const k = `${q.brain} · ${q.about}${q.source === "connection" ? L(" (connections)", " (conexiones)") : ""}`;
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(q);
  }
  let chosen = askable;
  if (groups.size > 1) {
    const names = [...groups.keys()];
    io.write(L(`${askable.length} open questions in ${groups.size} groups:\n`, `${askable.length} preguntas abiertas en ${groups.size} grupos:\n`) + names.map((n, i) => `  ${i + 1}. ${n} (${groups.get(n)!.length})`).join("\n") + "\n");
    for (;;) {
      const r = (await io.ask(L("Which group? (number · Enter: all, in order · q: quit) ", "¿Qué grupo? (número · Enter: todos, en orden · q: salir) "))).trim();
      if (/^q$/i.test(r)) return { answered: 0, open: all.length };
      if (!r) break;
      const n = Number(r);
      if (Number.isInteger(n) && n >= 1 && n <= names.length) { chosen = groups.get(names[n - 1]!)!; break; }
      io.write(L(`"${r}" is not one of the groups (1 to ${names.length}).\n`, `"${r}" no es uno de los grupos (1 a ${names.length}).\n`));
    }
  }
  let answered = 0;
  walk: for (let i = 0; i < chosen.length; i++) {
    const q = chosen[i]!;
    io.write(`\n[${i + 1}/${chosen.length}] ${q.brain} · ${q.about}  (${where(q)})\n${q.question}\n${q.connection ? `${connectionHint(q)}\n` : ""}`);
    for (;;) {
      const r = (await io.ask(L("Answer (Enter: skip · q: stop) ", "Respuesta (Enter: saltear · q: terminar) "))).trim();
      if (/^q$/i.test(r)) break walk;
      if (!r) break;
      try {
        io.write(await io.answer(q.id, r));
        answered++;
        break;
      } catch (e) {
        // A refused answer says why and the same question is asked again.
        io.write(`${(e as Error).message}\n`);
      }
    }
  }
  const open = all.length - answered;
  io.write(
    "\n" +
      L(`${answered} answered, ${open} still open (flowbrain questions lists them; they are asked again on the next analysis).\n`, `${answered} respondidas, ${open} siguen abiertas (flowbrain questions las lista; se vuelven a preguntar en el próximo análisis).\n`) +
      notesLine,
  );
  return { answered, open };
}
