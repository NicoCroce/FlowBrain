import { readFile, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { isInside } from "./paths.js";
import { parseLegacyYaml } from "./legacy-yaml.js";
import { z } from "zod";
import { cmp } from "./canonical.js";

/**
 * Brain registry: a `flowbrain.yaml` file in a folder, with up to `MAX_BRAINS` brains. Each brain is a complete brain in
 * its own folder, with its repos. They are isolated; `communication` says between which ones hints and relations are
 * shared, and `connections` declares which service of one calls which service of another.
 */

export const REGISTRY_FILE = "flowbrain.yaml";
export const MAX_BRAINS = 8;

const NAME = /^[a-z0-9][a-z0-9-]*$/;
/** `brain/svc-id`. */
const REF_SERVICE = /^([a-z0-9][a-z0-9-]*)\/([a-z]+-[a-z0-9-]+)$/;

const BrainSchema = z
  .object({
    name: z.string().regex(NAME, "lowercase letters, numbers and hyphens only"),
    description: z.string().optional(),
    /** Brain folder, relative to the registry; the name by default. */
    folder: z.string().min(1).optional(),
    /** `false`: the pages are generated with no human review and every response says so. */
    curated: z.boolean().optional(),
    repos: z.array(z.object({ path: z.string().min(1), id: z.string().regex(/^repo-[a-z0-9-]+$/).optional() }).strict()),
  })
  .strict();

export const RegistrySchema = z
  .object({
    version: z.literal(1),
    /** CLI and menu language for whoever chose no other (`--lang`, `FLOWBRAIN_LANG` or the menu): `en` or `es` (dec. 214). */
    lang: z.enum(["en", "es"]).optional(),
    brains: z.array(BrainSchema).min(1).max(MAX_BRAINS, `at most ${MAX_BRAINS} brains`),
    communication: z.array(z.object({ between: z.tuple([z.string(), z.string()]), active: z.boolean() }).strict()).optional(),
    connections: z
      .array(
        z
          .object({
            from: z.string().regex(REF_SERVICE, "expected brain/svc-id"),
            toward: z.string().regex(REF_SERVICE, "expected brain/svc-id"),
            /** How this target is told apart in the calling code: a base-URL variable or a host. */
            by: z.string().min(1).optional(),
            /** Who decided it: a person (the default) or a model that analyzed the code. */
            origin: z.enum(["person", "model"]).optional(),
            /** What it rests on: files with their line (`repo:path#Ln`) or a sentence. */
            evidence: z.array(z.string().min(1)).optional(),
            note: z.string().min(1).optional(),
          })
          .strict(),
      )
      .optional(),
    /**
     * Calls a service makes to itself (a URL relative to its own server: translations, configuration, a static file): they go
     * to no other brain. Without `by`, all relative-URL ones; with `by`, those that carry it in the URL base or at the start
     * of the path.
     */
    internal: z
      .array(
        z
          .object({
            of: z.string().regex(REF_SERVICE, "expected brain/svc-id"),
            by: z.string().min(1).optional(),
            origin: z.enum(["person", "model"]).optional(),
            evidence: z.array(z.string().min(1)).optional(),
            note: z.string().min(1).optional(),
          })
          .strict(),
      )
      .optional(),
    /**
     * Services outside the project a service calls (a provider, another team's system): their calls go to no brain, and
     * they are not a gap. `by`: the call's URL base, or what tells it apart (in the base or at the start of the path);
     * `note`: what it is.
     */
    external: z
      .array(
        z
          .object({
            of: z.string().regex(REF_SERVICE, "expected brain/svc-id"),
            by: z.string().min(1),
            origin: z.enum(["person", "model"]).optional(),
            evidence: z.array(z.string().min(1)).optional(),
            note: z.string().min(1).optional(),
          })
          .strict(),
      )
      .optional(),
    /**
     * The Changes screens: the minimum coverage of the changed lines (80 by default) and, per repo (its folder name), the
     * command that runs its tests when the runner is not one FlowBrain recognizes. `{files}` is replaced by the test files.
     */
    review: z
      .object({
        minimum_coverage: z.number().min(0).max(100).optional(),
        commands: z.record(z.string(), z.object({ run: z.string().min(1), coverage: z.string().min(1).optional(), results: z.string().min(1).optional() }).strict()).optional(),
      })
      .strict()
      .optional(),
    /** Open questions `brains propose` left; informational. */
    questions: z.array(z.string()).optional(),
    /** What `brains propose` detected; informational. */
    detected: z.unknown().optional(),
  })
  .strict();

export type RawRegistry = z.infer<typeof RegistrySchema>;

export interface Brain {
  name: string;
  description: string | null;
  /** Absolute folder of the brain. */
  root: string;
  curated: boolean;
  /** Repos with an absolute path. */
  repos: Array<{ path: string; id: string | null }>;
}

export interface Connection {
  from: { brain: string; svc: string };
  toward: { brain: string; svc: string };
  by: string | null;
  origin: "person" | "model";
  evidence: string[];
  note: string | null;
}

/** Calls of a service to its own server: they cross into no brain. */
export interface Internal {
  of: { brain: string; svc: string };
  /** What tells them apart (in the URL base or at the start of the path); `null`: all relative-URL ones. */
  by: string | null;
}

/** A service outside the project: its calls cross into no brain and are not a gap (dec. 374). */
export interface External {
  of: { brain: string; svc: string };
  /** What tells its calls apart: in the URL base, or at the start of the path. */
  by: string;
  /** What it is, in the words of whoever declared it. */
  note: string | null;
  /** `answer`: it comes from what a person answered to a connection question (`questions:`), not from `external:`. */
  origin: "person" | "model" | "answer";
}

/** How `questions:` keeps what a person said about a base that is no connection: `brain/svc · base`, this, then their words. */
export const SAID = " — a person said: ";
/** What a person said about a base: the service that calls it, the base and their words. */
export interface SaidOfBase {
  of: { brain: string; svc: string };
  base: string;
  answer: string;
}
export function saidOfBases(notes: readonly string[]): SaidOfBase[] {
  return notes.flatMap((n) => {
    const i = n.indexOf(SAID), head = i < 0 ? "" : n.slice(0, i), j = head.indexOf(" · ");
    const m = j < 0 ? null : REF_SERVICE.exec(head.slice(0, j).trim()), answer = n.slice(i + SAID.length).trim();
    return m && answer ? [{ of: { brain: m[1]!, svc: m[2]! }, base: head.slice(j + 3), answer }] : [];
  });
}
/**
 * Do those words say the service is outside the project? Only when they say so in as many words: any other answer is
 * shown next to the call, and a person decides. A sentence that denies or doubts it does not count.
 */
export function saysExternal(answer: string): boolean {
  const t = answer.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (/\b(?:no|not|isn't|nunca|never|quizas?|tal vez|maybe|perhaps|creo|i think|not sure)\b[^.;,]{0,24}\b(?:extern|third|tercero|fuera|outside)/.test(t) || /\?/.test(t)) return false;
  return /\bextern(?:o|a|os|as|al|ally)?\b|\bthird[- ]part(?:y|ies)\b|\bde (?:un )?terceros?\b|\b(?:fuera|afuera) de(?:l| este| nuestro)? ?(?:proyecto|sistema)|\boutside (?:of )?(?:the|this|our) (?:project|system)/.test(t);
}
/** The external service a call goes to, or `null`. `from`: the calling service of `brain`. */
export function externalOf(externals: readonly External[], brain: string, from: string, call: { base: string; path: string | null }): External | null {
  return externals.find((x) => x.of.brain === brain && x.of.svc === from && (x.origin === "answer" ? call.base === x.by : call.base.includes(x.by) || (!call.base && (call.path ?? "").startsWith(x.by)))) ?? null;
}

export interface ReviewSettings {
  /** Minimum coverage of the changed lines, in percent. */
  minimumCoverage: number;
  /** Per repo folder name: how its tests run, and where they leave the coverage report and the results (JUnit XML). */
  commands: Record<string, { run: string; coverage?: string | undefined; results?: string | undefined }>;
}

export interface Registry {
  /** Folder where `flowbrain.yaml` is. */
  folder: string;
  /** Language declared in `flowbrain.yaml` (`lang`), if any. */
  lang: "en" | "es" | null;
  brains: Brain[];
  connections: Connection[];
  internal: Internal[];
  /** Services outside the project, declared (`external:`) or answered by a person (`questions:`). */
  external: External[];
  /** Everything a person said about a base that is no connection, external or not. */
  said: SaidOfBase[];
  /** The Changes screens (`review` in the registry). */
  review: ReviewSettings;
  /** Is communication between these two brains active? */
  connected(a: string, b: string): boolean;
  /** Brains that communicate with a given one, in order. */
  neighbors(name: string): Brain[];
  brain(name: string): Brain | null;
  /** Brain that contains a directory: that of one of its repos or its own folder. */
  fromDirectory(dir: string): Brain | null;
}

export class RegistryError extends Error {}

const inside = (dir: string, base: string) => isInside(dir, base, { orEqual: true });

export function interpretRegistry(text: string, folder: string): Registry {
  let raw: unknown;
  try {
    raw = parseLegacyYaml(text);
  } catch (e) {
    throw new RegistryError(`${REGISTRY_FILE}: invalid YAML: ${(e as Error).message}`);
  }
  const r = RegistrySchema.safeParse(raw);
  if (!r.success) throw new RegistryError(`${REGISTRY_FILE}: ${r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")}`);
  const base = resolve(folder);
  const abs = (p: string) => (isAbsolute(p) ? resolve(p) : resolve(base, p));
  const brains: Brain[] = r.data.brains.map((c) => ({
    name: c.name,
    description: c.description ?? null,
    root: abs(c.folder ?? c.name),
    curated: c.curated ?? true,
    repos: c.repos.map((x) => ({ path: abs(x.path), id: x.id ?? null })),
  }));
  const names = new Set<string>();
  for (const c of brains) {
    if (names.has(c.name)) throw new RegistryError(`${REGISTRY_FILE}: duplicate brain: ${c.name}`);
    names.add(c.name);
  }
  const pairs = new Map<string, boolean>();
  const key = (a: string, b: string) => [a, b].sort(cmp).join("\u0000");
  for (const c of r.data.communication ?? []) {
    for (const n of c.between) if (!names.has(n)) throw new RegistryError(`${REGISTRY_FILE}: communication names a nonexistent brain: ${n}`);
    if (c.between[0] === c.between[1]) throw new RegistryError(`${REGISTRY_FILE}: communication of ${c.between[0]} with itself`);
    pairs.set(key(c.between[0], c.between[1]), c.active);
  }
  const ref = (s: string) => {
    const m = REF_SERVICE.exec(s)!;
    if (!names.has(m[1]!)) throw new RegistryError(`${REGISTRY_FILE}: connections names a nonexistent brain: ${m[1]}`);
    return { brain: m[1]!, svc: m[2]! };
  };
  const connections = (r.data.connections ?? []).map((c) => ({ from: ref(c.from), toward: ref(c.toward), by: c.by ?? null, origin: c.origin ?? ("person" as const), evidence: c.evidence ?? [], note: c.note ?? null }));
  const internal = (r.data.internal ?? []).map((i) => ({ of: ref(i.of), by: i.by ?? null }));
  const said = saidOfBases(r.data.questions ?? []).filter((x) => names.has(x.of.brain));
  const external: External[] = [
    ...(r.data.external ?? []).map((x) => ({ of: ref(x.of), by: x.by, note: x.note ?? null, origin: x.origin ?? ("person" as const) })),
    ...said.filter((x) => saysExternal(x.answer)).map((x) => ({ of: x.of, by: x.base, note: x.answer, origin: "answer" as const })),
  ];
  const connected = (a: string, b: string) => a !== b && pairs.get(key(a, b)) === true;
  return {
    folder: base,
    lang: r.data.lang ?? null,
    brains: brains,
    connections: connections,
    internal: internal,
    external: external,
    said: said,
    review: { minimumCoverage: r.data.review?.minimum_coverage ?? 80, commands: r.data.review?.commands ?? {} },
    connected: connected,
    neighbors: (n) => brains.filter((c) => connected(n, c.name)),
    brain: (n) => brains.find((c) => c.name === n) ?? null,
    fromDirectory: (dir) => {
      const d = resolve(dir);
      // The most specific repo wins (a repo inside another).
      const hits = brains.flatMap((c) => [...c.repos.map((x) => x.path), c.root].filter((p) => inside(d, p)).map((p) => ({ c, long: p.length })));
      return hits.sort((x, y) => y.long - x.long)[0]?.c ?? null;
    },
  };
}

/** Is this folder a brain registry? */
export const isRegistry = (folder: string) => stat(join(folder, REGISTRY_FILE)).then((s) => s.isFile(), () => false);

export async function readRegistry(folder: string): Promise<Registry> {
  return interpretRegistry(await readFile(join(folder, REGISTRY_FILE), "utf8"), folder);
}

/** Folder that `flowbrain init` creates inside a project: the registry and the brains live there. */
export const PROJECT_FOLDER = ".flowbrain";

/** The registry of the project you are standing in: `<folder>/.flowbrain` with its `flowbrain.yaml`, in `from` or in any folder above it. */
export async function findRegistry(from: string): Promise<string | null> {
  for (let d = resolve(from); ; d = dirname(d)) {
    const c = join(d, PROJECT_FOLDER);
    if (await isRegistry(c)) return c;
    if (dirname(d) === d) return null;
  }
}

/**
 * What a suggested command needs so it works as written: ` --brain <name>` if the brain in `brainRoot` shares its registry with
 * others (without it the command asks which one), or nothing.
 */
export async function brainFlag(brainRoot: string): Promise<string> {
  const root = resolve(brainRoot);
  for (let d = root; ; d = dirname(d)) {
    if (await isRegistry(d)) {
      // A registry that cannot be read is reported by whoever needs it, not by a suggestion.
      const brains = await readRegistry(d).then((r) => r.brains, () => []);
      const own = brains.find((b) => resolve(b.root) === root);
      return own && brains.length > 1 ? ` --brain ${own.name}` : "";
    }
    if (dirname(d) === d) return "";
  }
}
