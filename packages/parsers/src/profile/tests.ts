import { createHash } from "node:crypto";
import { z } from "zod";
import { splitWords } from "@flowbrain/core";
import { matchesAny } from "./template.js";

/**
 * How a repo runs its tests (dec. 343): the `tests` section of the project profile. FlowBrain recognizes a few runners by
 * itself; for the rest, in any language, whoever studies the repo writes it here once: with what, which files are tests,
 * the command for all of them and for some, and where the results are left.
 *
 * It is a command a model wrote and it runs on a person's machine, so it is data that is never trusted by itself: it has no
 * shell, its paths do not leave the repo, it runs only with the approval of this machine (`engineHash`), and it says which
 * text of which file it came from (`evidence`): where that text is gone, it does not describe the code any more.
 */

const wildcards = z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]);
/** A path inside the repo: never absolute, never above it. */
const inside = (p: string) => !/^([/\\~]|[A-Za-z]:)/.test(p) && !p.split(/[\\/]/).includes("..");
const place = z.string().min(1).refine(inside, "must be a path inside the repo (not absolute, without ..)");
/** Where a run leaves something: in its folder, or in `{out}`, a folder of FlowBrain's outside the repo. */
const left = z.string().min(1).refine((p) => inside(p.replace(/^\{out\}\//, "")), "must be a path inside the folder, or start with {out}/");

const SHELL = /^(?:&&|\|\|?|;|&|[0-9]*>{1,2}.*|<.*)$|[;&|]$|\$\(|`/;
const command = z
  .string()
  .min(1)
  .refine((c) => splitWords(c).length > 0, "is empty")
  .refine((c) => !splitWords(c).some((w) => SHELL.test(w)), "is a single program with its arguments: there is no shell (no &&, |, ;, > or $())")
  .refine((c) => !/^\w+=/.test(splitWords(c)[0] ?? ""), "cannot start with a variable: say what it needs in `needs`");

/** Formats FlowBrain reads. `none`: the run only says whether it passed. */
export const RESULT_FORMATS = ["junit", "jest", "go", "trx", "rspec", "none"] as const;

export const TestEngineSchema = z
  .object({
    /** Unique in the profile. */
    id: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/, "id: lowercase letters, digits, - and _"),
    /** Its name, with the version if it is known, for people: `JUnit 5 with Maven`. */
    engine: z.string().min(1).max(120),
    /** Folder it runs in, from the repo. By default, the repo. */
    folder: place.optional(),
    /** Which files it runs, from its folder (`src/test/java/**\/*Test.java`). */
    files: wildcards,
    /** Runs them all. */
    all: command,
    /** Runs only some: `{targets}` is replaced by what `target` says of each file. Without it, they all run. */
    some: command.refine((c) => c.includes("{targets}"), "needs {targets}").optional(),
    /** What `{targets}` takes of each file: `{file}` (from the folder), `{name}` (without its extension), `{class}` (with its package), `{dir}`. */
    target: z.string().min(1).refine((t) => [...t.matchAll(/\{(\w+)\}/g)].every((m) => TARGET_VARS.includes(m[1]!)), "knows {file}, {name}, {class} and {dir}").optional(),
    /** Joins them in one argument (`,`). Without it, each one goes apart. */
    join: z.string().min(1).max(5).optional(),
    /** `path` may have wildcards (one file per class). Without it, they are read from the standard output. */
    results: z.object({ format: z.enum(RESULT_FORMATS), path: left.optional() }).strict(),
    /** Coverage report the same command leaves. */
    coverage: left.optional(),
    /** What has to be there before: a language version, a service, an installation. For people. */
    needs: z.array(z.string().min(1).max(200)).optional(),
    note: z.string().optional(),
    /** Text it was read from (from the repo): when it is gone, the engine is out of date. */
    evidence: z.array(z.object({ file: place, contains: z.string().min(2) }).strict()).min(1),
  })
  .strict();
export type TestEngine = z.infer<typeof TestEngineSchema>;
const TARGET_VARS = ["file", "name", "class", "dir"];

/** What is approved: everything that decides what runs and what is read afterwards. Its name and its notes are not. */
export const engineHash = (e: TestEngine): string =>
  createHash("sha256").update(JSON.stringify([e.folder ?? ".", e.all, e.some ?? null, e.target ?? null, e.join ?? null, e.results.format, e.results.path ?? null, e.coverage ?? null])).digest("hex");

/** The path from the engine's folder, or `null` if the file is not under it. */
const under = (e: TestEngine, file: string): string | null => {
  const folder = (e.folder ?? ".").replace(/^\.\/?/, "").replace(/\/$/, "");
  return !folder ? file : file.startsWith(`${folder}/`) ? file.slice(folder.length + 1) : null;
};

/** Whether the engine runs a file of the repo. */
export function engineRuns(e: TestEngine, file: string): boolean {
  const rel = under(e, file);
  return rel !== null && matchesAny(e.files, rel, true);
}

/** Why an engine no longer describes the code (`read`: a file of the repo, or `null`). `null`: it still does. */
export async function engineOutdated(e: TestEngine, read: (path: string) => Promise<string | null> | string | null): Promise<string | null> {
  for (const x of e.evidence) {
    const text = await read(x.file);
    if (text === null) return `${x.file} is not there`;
    if (!text.includes(x.contains)) return `${x.file} no longer says "${x.contains}"`;
  }
  return null;
}

/** The value of `{targets}` for a file (from the engine's folder). `text`: its content, for the package of its class. */
export function targetOf(e: TestEngine, rel: string, text: string): string {
  const base = rel.slice(rel.lastIndexOf("/") + 1), name = base.replace(/\.[^.]+$/, "");
  const pkg = /^\s*(?:package|namespace)\s+([\w.]+)/m.exec(text)?.[1];
  const vars: Record<string, string> = { file: rel, name, class: pkg ? `${pkg}.${name}` : name, dir: rel.includes("/") ? `./${rel.slice(0, rel.lastIndexOf("/"))}` : "." };
  return (e.target ?? "{file}").replace(/\{(\w+)\}/g, (_, v: string) => vars[v]!);
}

/** The words of the command that runs `targets` (or all the tests, if the engine cannot choose). */
export function engineWords(e: TestEngine, targets: string[], out: string): string[] {
  const put = (w: string) => w.split("{out}").join(out);
  if (!e.some || !targets.length) return splitWords(e.all).map(put);
  const unique = [...new Set(targets)];
  return splitWords(e.some).flatMap((w) => {
    if (!w.includes("{targets}")) return [put(w)];
    if (e.join !== undefined) return [put(w).split("{targets}").join(unique.join(e.join))];
    // Each one goes apart; a target of several words (`--tests X`) is several arguments.
    return w === "{targets}" ? unique.flatMap((t) => (e.target && /\s/.test(e.target) ? splitWords(t) : [t])) : unique.map((t) => put(w).split("{targets}").join(t));
  });
}

/** What the index says of a repo's tests: which engines it declares, and which test files none runs. */
export interface TestsReport {
  /** Test files with cases in the repo. */
  files: number;
  engines: Array<{ id: string; engine: string; files: number; outdated?: string }>;
  /** Test files no engine runs, when the profile declares some. */
  unassigned: string[];
}

export async function testsReport(engines: TestEngine[] | undefined, files: string[], read: (path: string) => Promise<string | null>): Promise<TestsReport> {
  const list: TestsReport["engines"] = [];
  for (const e of engines ?? []) {
    const outdated = await engineOutdated(e, read);
    list.push({ id: e.id, engine: e.engine, files: files.filter((f) => engineRuns(e, f)).length, ...(outdated ? { outdated } : {}) });
  }
  return { files: files.length, engines: list, unassigned: engines?.length ? files.filter((f) => !engines.some((e) => engineRuns(e, f))).sort() : [] };
}
