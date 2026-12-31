import { isMap, isSeq, parseDocument, YAMLSeq, type Document } from "yaml";
import { migrateLegacyYaml } from "./legacy-yaml.js";
import { normalizeEol } from "./paths.js";
import { REGISTRY_FILE } from "./registry.js";

/**
 * Edits of `flowbrain.yaml` made by code (dec. 328): what a person answers to a connection question is written by
 * FlowBrain, not by a model editing the file. Each function takes the file's text and returns the new one, keeping
 * comments, order and line endings; the caller validates it (`interpretRegistry`) before writing.
 */

const lineKey = (l: string) => `${/^\s*/.exec(l)![0]}\u0000${l.replace(/\s+/g, "")}`;
const open = (text: string): { doc: Document; eol: string; lines: Map<string, string> } => {
  const doc = parseDocument(normalizeEol(text.replace(/^﻿/, "")), { version: "1.2", schema: "core" });
  if (doc.errors.length) throw new Error(`${REGISTRY_FILE}: invalid YAML (${doc.errors[0]!.message.split("\n")[0]}); fix it before answering`);
  migrateLegacyYaml(doc);
  // How each line was written, by its indentation and its content without spaces: the library rewrites the spacing
  // of the lists in one line (`[{ path: x }]`), and a line that says the same, at the same depth, goes back to how the
  // person wrote it. The indentation is part of the key: it is structure, and it is never changed back.
  const lines = new Map<string, string>();
  for (const l of normalizeEol(text).split("\n")) if (!lines.has(lineKey(l))) lines.set(lineKey(l), l);
  return { doc, eol: text.includes("\r\n") ? "\r\n" : "\n", lines };
};
const close = (doc: Document, eol: string, lines: Map<string, string>) =>
  doc
    .toString({ lineWidth: 0, flowCollectionPadding: false })
    .split("\n")
    .map((l) => lines.get(lineKey(l)) ?? l)
    .join(eol);
const textOf = (item: unknown) => String((item as { value?: unknown }).value ?? "");
const seqOf = (doc: Document, key: string): YAMLSeq => {
  const s = doc.get(key, true);
  if (isSeq(s)) return s;
  const fresh = new YAMLSeq();
  doc.set(key, fresh);
  return fresh;
};

export interface ConfirmedConnection {
  /** `brain/svc-id` of the caller and of the target. */
  from: string;
  toward: string;
  /** The text of the URL base that tells this target apart (a variable or a host). */
  by: string;
  /** What the person said, as one line of evidence. */
  evidence: string;
}

/**
 * Declares a connection a person confirmed: `origin: person`, the evidence added, and the communication between the two
 * brains switched on (a connection between brains that do not talk does nothing). One a model had declared for the same
 * caller and base is the one updated, not duplicated. The notes of `questions:` that name that base are settled with
 * it: they are removed.
 */
export function confirmConnection(text: string, c: ConfirmedConnection): string {
  const { doc, eol, lines } = open(text);
  const connections = seqOf(doc, "connections");
  const existing = connections.items.find((x) => isMap(x) && x.get("from") === c.from && x.get("by") === c.by);
  if (isMap(existing)) {
    existing.set("toward", c.toward);
    existing.set("origin", "person");
    const ev = existing.get("evidence", true);
    if (isSeq(ev)) ev.items.push(doc.createNode(c.evidence));
    else existing.set("evidence", doc.createNode([c.evidence]));
  } else connections.items.push(doc.createNode({ from: c.from, toward: c.toward, by: c.by, origin: "person", evidence: [c.evidence] }));
  const notes = doc.get("questions", true);
  if (isSeq(notes)) {
    notes.items = notes.items.filter((x) => !textOf(x).includes(c.by));
    if (!notes.items.length) doc.delete("questions");
  }
  // It goes to a brain after all: it is no longer an external service.
  const outside = doc.get("external", true);
  if (isSeq(outside)) {
    outside.items = outside.items.filter((x) => !(isMap(x) && x.get("of") === c.from && String(x.get("by")).includes(c.by)));
    if (!outside.items.length) doc.delete("external");
  }
  const [a, b] = [c.from, c.toward].map((r) => r.slice(0, r.indexOf("/"))) as [string, string];
  if (a !== b) {
    const communication = seqOf(doc, "communication");
    const pair = communication.items.find((x) => {
      if (!isMap(x)) return false;
      const between = x.get("between", true);
      const names = isSeq(between) ? between.items.map((i) => String((i as { value?: unknown }).value ?? i)) : [];
      return names.length === 2 && names.includes(a) && names.includes(b);
    });
    if (isMap(pair)) pair.set("active", true);
    else {
      const node = doc.createNode({ between: [a, b], active: true });
      const between = (node as unknown as { get(k: string, keep: true): unknown }).get("between", true);
      if (isSeq(between)) between.flow = true;
      communication.items.push(node);
    }
  }
  return close(doc, eol, lines);
}

/**
 * Writes (or replaces, or with `entry: null` removes) the entry of `questions:` that starts with `key`. It is where
 * what a person said about a base that is no connection is kept.
 */
export function noteRegistryQuestion(text: string, key: string, entry: string | null): string {
  const { doc, eol, lines } = open(text);
  const list = doc.get("questions", true);
  const items = isSeq(list) ? list.items : [];
  const i = items.findIndex((x) => textOf(x).startsWith(key));
  if (entry === null) {
    if (i < 0) return text;
    items.splice(i, 1);
    if (!items.length) doc.delete("questions");
    return close(doc, eol, lines);
  }
  const node = doc.createNode(entry);
  if (i >= 0) items[i] = node;
  else seqOf(doc, "questions").items.push(node);
  return close(doc, eol, lines);
}

/**
 * Declares that the calls of a service to a base go to a service outside the project, with what it is (dec. 374); or,
 * with `note: undefined`, takes it back: the declaration and what a person had answered about that base are removed, so it is
 * a gap and a question again. Returns the same text if nothing changes.
 */
export function markExternal(text: string, x: { of: string; by: string; note: string | null | undefined; saidKey: string }): string {
  const { doc, eol, lines } = open(text);
  const list = doc.get("external", true);
  const existing = isSeq(list) ? list.items.find((y) => isMap(y) && y.get("of") === x.of && y.get("by") === x.by) : undefined;
  if (x.note === undefined) {
    let change = false;
    if (existing && isSeq(list)) {
      list.items.splice(list.items.indexOf(existing), 1);
      if (!list.items.length) doc.delete("external");
      change = true;
    }
    const notes = doc.get("questions", true);
    if (isSeq(notes) && notes.items.some((y) => textOf(y).startsWith(x.saidKey))) {
      notes.items = notes.items.filter((y) => !textOf(y).startsWith(x.saidKey));
      if (!notes.items.length) doc.delete("questions");
      change = true;
    }
    return change ? close(doc, eol, lines) : text;
  }
  if (isMap(existing)) {
    if ((existing.get("note") ?? null) === x.note) return text;
    if (x.note) existing.set("note", x.note);
    else existing.delete("note");
    existing.set("origin", "person");
  } else seqOf(doc, "external").items.push(doc.createNode({ of: x.of, by: x.by, origin: "person", ...(x.note ? { note: x.note } : {}) }));
  return close(doc, eol, lines);
}
