import { isMap, isSeq, parseDocument, Scalar, YAMLSeq } from "yaml";
import { parsePage, parseFrontmatterDoc } from "./frontmatter.js";
import { CALLS_FILE, type DeclaredHttp, type DeclaredCall, type DeclaredLibrary } from "./calls.js";
import { migrateLegacyYaml } from "./legacy-yaml.js";
import { normalizeEol } from "./paths.js";
import { eolOf, withEol } from "./platform.js";
import { CODE, isWithin, FINDING_DECISIONS, SPEC_STATUSES, BreakSchema, FindingSchema, TEST_REF, type Break, type Finding } from "./schema.js";

/**
 * Edits to a brain's files that someone makes by hand from the viewer: adding code to a feature and declaring calls in
 * `calls.yaml`. They are text-to-text functions: they do not touch the disk, they keep the comments and the rest of the
 * file as it was, and they write nothing that is already said.
 */

/**
 * Adds `entry` (`repo:path`, a file or a folder) to a page's `code`. If the page already covers it (the same entry or a
 * folder that contains it), it returns the content unchanged.
 */
export function addCodeToPage(file: string, content: string, entry: string): { content: string; change: boolean } {
  if (!CODE.test(entry)) throw new Error(`invalid code entry: ${entry} (format: repo-x:path/inside/the/repo)`);
  const p = parsePage(file, content);
  const doc = parseFrontmatterDoc(p.frontmatter);
  let seq = doc.get("code", true);
  if (isSeq(seq) && seq.items.some((x) => isWithin(entry, String((x as Scalar).value ?? x)))) return { content: content, change: false };
  if (!isSeq(seq)) {
    seq = new YAMLSeq();
    doc.set("code", seq);
  }
  (seq as YAMLSeq).items.push(doc.createNode(entry));
  const frontmatter = doc.toString({ lineWidth: 0, flowCollectionPadding: false });
  return keep(content, { content: `---\n${frontmatter.endsWith("\n") ? frontmatter : `${frontmatter}\n`}---\n${p.body}`, change: true });
}

/** Adds another name to a page (`aliases`), so that searching it finds the page. */
export function addAliasToPage(file: string, content: string, alias: string): { content: string; change: boolean } {
  const p = parsePage(file, content);
  const doc = parseFrontmatterDoc(p.frontmatter);
  let seq = doc.get("aliases", true);
  if (isSeq(seq) && seq.items.some((x) => String((x as Scalar).value ?? x) === alias)) return { content, change: false };
  if (!isSeq(seq)) {
    seq = new YAMLSeq();
    doc.set("aliases", seq);
  }
  (seq as YAMLSeq).items.push(doc.createNode(alias));
  return keep(content, { content: newBody(p, doc), change: true });
}

/**
 * Changes the `status` of a specification in a feature's page: `confirmed` when a person has read it and approves it,
 * `proposed` to go back. It touches neither the text nor the rest of the page.
 */
export function changeSpecStatus(file: string, content: string, id: string, status: string): { content: string; change: boolean } {
  if (!(SPEC_STATUSES as readonly string[]).includes(status)) throw new Error(`unknown estado: ${status} (expected ${SPEC_STATUSES.join(" or ")})`);
  const p = parsePage(file, content);
  const doc = parseFrontmatterDoc(p.frontmatter);
  const seq = doc.get("specs", true);
  const item = isSeq(seq) ? seq.items.find((x) => isMap(x) && x.get("id") === id) : undefined;
  if (!item || !isMap(item)) throw new Error(`page ${file} has no specification with id ${id}`);
  if ((item.get("status") ?? "proposed") === status) return { content: content, change: false };
  item.set("status", status);
  const frontmatter = doc.toString({ lineWidth: 0, flowCollectionPadding: false });
  return keep(content, { content: `---\n${frontmatter.endsWith("\n") ? frontmatter : `${frontmatter}\n`}---\n${p.body}`, change: true });
}

/** The same for several at once, written in one go: a person reads a whole use case and approves its rules. */
export function changeSpecsStatus(file: string, content: string, ids: string[], status: string): { content: string; change: boolean } {
  let out = { content: content, change: false };
  for (const id of ids) {
    const r = changeSpecStatus(file, out.content, id, status);
    out = { content: r.content, change: out.change || r.change };
  }
  return out;
}

/** What a person had approved of a use case stops being so when they mark it as wrong: the agent is going to change it. */
export function unconfirmCase(file: string, content: string, id: string): { content: string; change: boolean } {
  const fm = parseFrontmatterDoc(parsePage(file, content).frontmatter).toJSON() as { cases?: Array<{ id: string; specs?: string[] }>; specs?: Array<{ id: string; status?: string }> };
  const mine = new Set(fm.cases?.find((c) => c.id === id)?.specs ?? []);
  return changeSpecsStatus(file, content, (fm.specs ?? []).filter((s) => mine.has(s.id) && s.status === "confirmed").map((s) => s.id), "proposed");
}

/**
 * Marks a use case in a feature's page as wrong (`problem` with what a person says is wrong) or removes the mark
 * (`problem` null or empty). The agent reads the mark, fixes the case and deletes it.
 */
export function markCaseProblem(file: string, content: string, id: string, problem: string | null): { content: string; change: boolean } {
  return putText(file, content, { list: "cases", what: "use case", id, field: "problem", value: problem, max: 1000, name: "The comment" });
}

/** Marks one specification as wrong, with what should change (or removes the mark). It stops being approved: it will change. */
export function markSpecProblem(file: string, content: string, id: string, problem: string | null): { content: string; change: boolean } {
  const r = putText(file, content, { list: "specs", what: "specification", id, field: "problem", value: problem, max: 1000, name: "The comment" });
  if (!(problem ?? "").trim()) return r;
  const s = changeSpecStatus(file, r.content, id, "proposed");
  return { content: s.content, change: r.change || s.change };
}

/**
 * Decides that a specification is tested by hand (`manual` with the reason) or undoes it (`null` or empty). A
 * specification with `manual` counts as verified even without a test.
 */
export function markManualTest(file: string, content: string, id: string, reason: string | null): { content: string; change: boolean } {
  return putText(file, content, { list: "specs", what: "specification", id, field: "manual", value: reason, max: 300, name: "The reason" });
}

/** What an agent resolved for a rule: new or existing tests that verify it, or a finding (or `null`: delete it). */
export interface RuleResult {
  id: string;
  tests?: string[];
  finding?: Finding | null;
  /** Ways to break it, added to those it has: one that no test noticed never goes away because an agent proposes another. */
  breaks?: Break[];
}

export const sameBreak = (a: Break, b: Break) => a.file === b.file && a.find === b.find && a.replace === b.replace;

/** The edited text with the end of line the file already had (`\r\n` stays `\r\n`): the editors below build their output with `\n`. */
const keep = <T extends { content: string }>(original: string, r: T): T => ({ ...r, content: withEol(r.content, eolOf(original)) });

const newBody = (p: { body: string }, doc: ReturnType<typeof parseDocument>) => {
  const frontmatter = doc.toString({ lineWidth: 0, flowCollectionPadding: false });
  return `---\n${frontmatter.endsWith("\n") ? frontmatter : `${frontmatter}\n`}---\n${p.body}`;
};

/**
 * Annotates a page, in one go, what an agent resolved for several rules: adds the missing `tests` (without repeating) and
 * sets or removes the `finding`. A result with tests deletes an old finding: the rule is already verified. It touches
 * neither the text, the type nor `manual`. It fails before writing if a rule does not exist or something has the wrong
 * format.
 */
export function annotateResults(file: string, content: string, results: RuleResult[]): { content: string; change: boolean } {
  const p = parsePage(file, content);
  const doc = parseFrontmatterDoc(p.frontmatter);
  const seq = doc.get("specs", true);
  let change = false;
  for (const r of results) {
    const item = isSeq(seq) ? seq.items.find((x) => isMap(x) && x.get("id") === r.id) : undefined;
    if (!item || !isMap(item)) throw new Error(`page ${file} has no specification with id ${r.id}`);
    for (const t of r.tests ?? []) {
      if (!TEST_REF.test(t)) throw new Error(`invalid test: ${t} (format: repo-x:path::test case name)`);
    }
    const previous: unknown = item.get("tests", true);
    const fresh = (r.tests ?? []).filter((t) => !(isSeq(previous) && previous.items.some((x) => String((x as Scalar).value ?? x) === t)));
    if (fresh.length) {
      let list: YAMLSeq;
      if (isSeq(previous)) list = previous;
      else {
        list = new YAMLSeq();
        item.set("tests", list);
      }
      for (const t of fresh) list.items.push(doc.createNode(t));
      change = true;
    }
    if (r.breaks?.length) {
      const had = (isMap(item) ? (item.toJSON() as { breaks?: Break[] }).breaks : undefined) ?? [];
      const more = r.breaks.map((b) => BreakSchema.parse(b)).filter((b, i, xs) => !had.some((x) => sameBreak(x, b)) && xs.findIndex((x) => sameBreak(x, b)) === i);
      if (more.length) {
        item.set("breaks", breaksNode(doc, [...had, ...more]));
        change = true;
      }
    }
    let h: Finding | null | undefined = r.finding;
    if ((r.tests ?? []).length && h === undefined) h = null;
    if (h === null && item.has("finding")) {
      item.delete("finding");
      change = true;
    } else if (h) {
      const ok = FindingSchema.parse({ result: h.result, ...(h.today ? { today: h.today } : {}), change: h.change, ...(h.test ? { test: h.test } : {}), ...(h.decision ? { decision: h.decision } : {}) });
      const node = doc.createNode(ok) as unknown as { items: Array<{ key: Scalar; value: Scalar }> };
      for (const pair of node.items) {
        if (typeof pair.value.value === "string" && (pair.key.value === "test" || pair.value.value.includes("\n"))) pair.value.type = Scalar.BLOCK_LITERAL;
        else if (typeof pair.value.value === "string") pair.value.type = Scalar.QUOTE_DOUBLE;
      }
      const current: unknown = item.get("finding", true);
      if (JSON.stringify(isMap(current) ? current.toJSON() : null) !== JSON.stringify(ok)) {
        item.set("finding", node);
        change = true;
      }
    }
  }
  return change ? keep(content, { content: newBody(p, doc), change: true }) : { content: content, change: false };
}

/** Code goes as a block or quoted, never folded: a space that changes makes it another text. */
function breaksNode(doc: ReturnType<typeof parseDocument>, breaks: Break[]) {
  const node = doc.createNode(breaks) as unknown as YAMLSeq<{ items: Array<{ key: Scalar; value: Scalar }> }>;
  for (const b of node.items) for (const pair of b.items) if (pair.key.value !== "file") pair.value.type = Scalar.QUOTE_DOUBLE;
  return node;
}

/** A person says that a way to break a rule does not break it (or no longer applies): it is deleted. */
export function removeBreak(file: string, content: string, id: string, gone: Pick<Break, "file" | "find" | "replace">): { content: string; change: boolean } {
  const p = parsePage(file, content);
  const doc = parseFrontmatterDoc(p.frontmatter);
  const seq = doc.get("specs", true);
  const item = isSeq(seq) ? seq.items.find((x) => isMap(x) && x.get("id") === id) : undefined;
  if (!item || !isMap(item)) throw new Error(`page ${file} has no specification with id ${id}`);
  const had = (item.toJSON() as { breaks?: Break[] }).breaks ?? [], left = had.filter((b) => !sameBreak(b, gone as Break));
  if (left.length === had.length) return { content, change: false };
  if (left.length) item.set("breaks", breaksNode(doc, left));
  else item.delete("breaks");
  return keep(content, { content: newBody(p, doc), change: true });
}

/**
 * A person decides what to do with a finding: `rule_wrong` (the rule is fixed; the agent fixes it) or `code_wrong` (it
 * goes to development). `null` deletes the decision. It only applies to a rule that has a finding.
 */
export function decideFinding(file: string, content: string, id: string, decision: string | null): { content: string; change: boolean } {
  if (decision !== null && !(FINDING_DECISIONS as readonly string[]).includes(decision)) throw new Error(`unknown decision: ${decision} (expected ${FINDING_DECISIONS.join(" or ")})`);
  const p = parsePage(file, content);
  const doc = parseFrontmatterDoc(p.frontmatter);
  const seq = doc.get("specs", true);
  const item = isSeq(seq) ? seq.items.find((x) => isMap(x) && x.get("id") === id) : undefined;
  if (!item || !isMap(item)) throw new Error(`page ${file} has no specification with id ${id}`);
  const h = item.get("finding", true);
  if (!isMap(h)) throw new Error(`specification ${id} has no finding`);
  if ((h.get("decision") ?? null) === decision) return { content: content, change: false };
  if (decision) h.set("decision", decision);
  else h.delete("decision");
  return keep(content, { content: newBody(p, doc), change: true });
}

/** Sets (or deletes, if empty) a quoted text on the `id` element of a frontmatter list, text to text. */
function putText(file: string, content: string, o: { list: string; what: string; id: string; field: string; value: string | null; max: number; name: string }): { content: string; change: boolean } {
  const note = (o.value ?? "").replace(/\s+/g, " ").trim();
  if (note.length > o.max) throw new Error(`${o.name} cannot exceed ${o.max} characters`);
  const p = parsePage(file, content);
  const doc = parseFrontmatterDoc(p.frontmatter);
  const seq = doc.get(o.list, true);
  const item = isSeq(seq) ? seq.items.find((x) => isMap(x) && x.get("id") === o.id) : undefined;
  if (!item || !isMap(item)) throw new Error(`page ${file} has no ${o.what} with id ${o.id}`);
  if ((item.get(o.field) ?? "") === note) return { content: content, change: false };
  if (note) {
    const v = doc.createNode(note) as Scalar;
    v.type = Scalar.QUOTE_DOUBLE;
    item.set(o.field, v);
  } else item.delete(o.field);
  const frontmatter = doc.toString({ lineWidth: 0, flowCollectionPadding: false });
  return keep(content, { content: `---\n${frontmatter.endsWith("\n") ? frontmatter : `${frontmatter}\n`}---\n${p.body}`, change: true });
}

const HEADER = "# Calls the code does not declare with types, resolved by reading the code. Applied when indexing.\n";

/** Adds a declaration to `calls.yaml` (`text` is `null` if the file does not exist yet). It does not repeat one that is already there. */
export function addDeclaration(text: string | null, section: "calls", item: DeclaredCall): { content: string; change: boolean };
export function addDeclaration(text: string | null, section: "http", item: DeclaredHttp): { content: string; change: boolean };
export function addDeclaration(text: string | null, section: "libraries", item: DeclaredLibrary): { content: string; change: boolean };
export function addDeclaration(text: string | null, section: "calls" | "http" | "libraries", item: DeclaredCall | DeclaredHttp | DeclaredLibrary): { content: string; change: boolean } {
  const eol = eolOf(text ?? "");
  const previous = normalizeEol(text ?? HEADER);
  const doc = parseDocument(previous, { version: "1.2", schema: "core" });
  if (doc.errors.length) throw new Error(`${CALLS_FILE}: invalid YAML (${doc.errors[0]!.message.split("\n")[0]}); fix it before adding declarations`);
  migrateLegacyYaml(doc);
  let seq = doc.get(section, true);
  const ya = (isSeq(seq) ? (seq.toJSON() as Array<Record<string, unknown>>) : []).some((x) => x?.["from"] === item.from && ("call" in item ? x["call"] === item.call : x["line"] === item.line));
  if (ya) return { content: text ?? previous, change: false };
  if (!isSeq(seq)) {
    seq = new YAMLSeq();
    doc.set(section, seq);
  }
  const node = doc.createNode(Object.fromEntries(Object.entries(item).filter(([, v]) => v !== undefined)));
  // Texts are quoted, as in hand-written files: a `#` or a `:` breaks nothing.
  for (const it of (node as { items: Array<{ value: unknown }> }).items) if (it.value instanceof Scalar && typeof it.value.value === "string") it.value.type = Scalar.QUOTE_DOUBLE;
  (seq as YAMLSeq).items.push(node);
  return { content: withEol(doc.toString({ lineWidth: 0 }), eol), change: true };
}

/** Takes back a call declared as a library's: it is an unresolved one again when the brain is reindexed. */
export function removeLibrary(text: string, item: Pick<DeclaredLibrary, "from" | "call">): { content: string; change: boolean } {
  const doc = parseDocument(normalizeEol(text), { version: "1.2", schema: "core" });
  if (doc.errors.length) throw new Error(`${CALLS_FILE}: invalid YAML (${doc.errors[0]!.message.split("\n")[0]}); fix it before changing declarations`);
  const seq = doc.get("libraries", true);
  if (!isSeq(seq)) return { content: text, change: false };
  const left = seq.items.filter((x) => !(isMap(x) && x.get("from") === item.from && x.get("call") === item.call));
  if (left.length === seq.items.length) return { content: text, change: false };
  seq.items = left;
  if (!left.length) doc.delete("libraries");
  // With nothing left, an empty map would be written as "{}".
  const empty = isMap(doc.contents) && !doc.contents.items.length;
  return { content: withEol(empty ? HEADER : doc.toString({ lineWidth: 0 }), eolOf(text)), change: true };
}
