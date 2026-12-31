import { z } from "zod";

/** Constants and validations of SCHEMA.md. Any change here must be reflected there. */

export const PAGE_TYPES = ["repo", "svc", "lib", "db", "queue", "ext", "table", "feat", "team", "decision"] as const;
export const GENERATED_TYPES = ["contract", "endpoint", "file", "screen", "component"] as const;
export type KnownType = (typeof PAGE_TYPES)[number];
/**
 * Type of a page: one of the known ones or one of the project's own (`job`, `topic`, `worker`, `webhook`…), in
 * lowercase. An own type goes in `technology/` or `product/`, accepts data and dependency relations with any piece,
 * and flows the same into impact, the viewer and queries.
 */
export type PageType = KnownType | (string & {});
export type Type = PageType | (typeof GENERATED_TYPES)[number];
export const OWN_TYPE = /^[a-z][a-z0-9_]{1,30}$/;
export const isOwnType = (t: string) => !(PAGE_TYPES as readonly string[]).includes(t) && !(GENERATED_TYPES as readonly string[]).includes(t);
/** Verbs an own type accepts, on either side. */
const OWN_TYPE_VERBS = new Set(["calls", "publishes_to", "consumes_from", "reads_from", "writes_to", "depends_on", "uses", "implements", "decided_by", "belongs_to"]);
/** Folder of a page: that of its type; an own type can go in either of the two. */
export const typeFolders = (t: string): Array<"product" | "technology"> => (isOwnType(t) ? ["technology", "product"] : [FOLDER_BY_TYPE[t as KnownType]]);

export const FOLDER_BY_TYPE: Record<KnownType, "product" | "technology"> = {
  repo: "technology",
  svc: "technology",
  lib: "technology",
  db: "technology",
  queue: "technology",
  ext: "technology",
  table: "technology",
  feat: "product",
  team: "product",
  decision: "product",
};

export const STATUSES = ["active", "dubious", "deprecated"] as const;
/**
 * Where a fact comes from: `curated` (a page written or reviewed), `parser` (a FlowBrain parser read the code),
 * `extractor` (declared by a project extractor, a program written by a model or a person: FlowBrain checks that the cited
 * line says so, but did not read it itself), `profile` (a declarative rule of the project profile applied by FlowBrain over
 * the syntactic base: written by a model or a person, but not executed, and every match is verified against the code,
 * dec. 285) or `inferred` (joined by name or by path, with no reading).
 */
export const ORIGINS = ["curated", "parser", "profile", "extractor", "inferred"] as const;
export type Status = (typeof STATUSES)[number];
export type Origin = (typeof ORIGINS)[number];

export const CONFIDENCE: Record<Origin, number> = { curated: 1, parser: 0.9, profile: 0.8, extractor: 0.7, inferred: 0.5 };

export const VERBS = [
  "calls",
  "publishes_to",
  "consumes_from",
  "reads_from",
  "writes_to",
  "depends_on",
  "lives_in",
  "implements",
  "belongs_to",
  "decided_by",
  "exposes",
  "contains",
  "navigates_to",
  "uses",
] as const;
export type Verb = (typeof VERBS)[number];

/** Verbs written inside `relations`. */
export const RELATION_VERBS = [
  "calls",
  "publishes_to",
  "consumes_from",
  "reads_from",
  "writes_to",
  "depends_on",
  "implements",
  "decided_by",
] as const;

/** Verbs that carry data (the ones `trace` follows). */
export const DATA_VERBS: readonly Verb[] = ["calls", "publishes_to", "consumes_from", "reads_from", "writes_to"];

/** Allowed (from → to) pairs per verb. */
const PAGE_ALL: readonly Type[] = PAGE_TYPES;
export const DOMAIN: Record<Verb, ReadonlyArray<readonly [readonly Type[], readonly Type[]]>> = {
  calls: [
    [["svc", "lib", "ext"], ["svc", "ext"]],
    [["screen", "endpoint", "feat"], ["svc", "ext"]],
  ],
  publishes_to: [[["svc", "endpoint", "feat"], ["queue"]]],
  consumes_from: [[["svc", "endpoint", "feat"], ["queue"]]],
  reads_from: [
    [["svc"], ["db", "table"]],
    [["endpoint", "feat"], ["db", "table"]],
  ],
  writes_to: [
    [["svc"], ["db", "table"]],
    [["endpoint", "feat"], ["db", "table"]],
  ],
  depends_on: [
    [["repo", "svc", "lib"], ["repo", "svc", "lib", "db", "queue", "ext"]],
    [["feat"], ["feat", "lib"]],
    [["table"], ["table"]],
  ],
  implements: [
    [["svc", "lib", "repo"], ["feat"]],
    [["screen", "endpoint"], ["feat"]],
  ],
  decided_by: [[PAGE_ALL, ["decision"]]],
  lives_in: [
    [["svc", "lib"], ["repo"]],
    [["table"], ["db"]],
  ],
  belongs_to: [[["repo", "svc", "lib", "db", "queue", "ext", "feat", "table"], ["team"]]],
  exposes: [[["svc"], ["contract"]]],
  contains: [
    [["repo"], ["file"]],
    [["svc"], ["endpoint"]],
    [["svc", "repo"], ["screen"]],
    [["svc", "repo"], ["component"]],
  ],
  navigates_to: [[["screen"], ["screen"]]],
  /** A component of a library (a design system) that another piece renders. */
  uses: [[["screen", "svc", "repo", "lib", "component"], ["component"]]],
};

export function verbAllows(verb: Verb, from: Type, until: Type): boolean {
  if ((isOwnType(from) || isOwnType(until)) && OWN_TYPE_VERBS.has(verb)) return true;
  return DOMAIN[verb].some(([ds, hs]) => ds.includes(from) && hs.includes(until));
}

export const PAGE_ID = /^[a-z]+-[a-z0-9]+(-[a-z0-9]+)*$/;
/** Code path of a feature: `<repo-id>:<folder or file>`, without line. */
export const CODE = /^(repo-[a-z0-9-]+):((?!\/)(?!\.\.?\/)(?!.*\/\.\.?(\/|$))[^\s#:]+?)\/?$/;

/** Does the evidence `repo:path#L…` fall inside the code path `repo:folder`? */
export function isWithin(evidence: string, code: string): boolean {
  const m = CODE.exec(code);
  const e = EVIDENCE.exec(evidence);
  if (!m || !e || m[1] !== e[1]) return false;
  return e[2] === m[2] || e[2]!.startsWith(`${m[2]}/`);
}

export const EVIDENCE = /^(repo-[a-z0-9-]+):([^\s#:]+)(#L\d+(-L\d+)?)?$/;
export const ENDPOINT_REF = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|CRON|GRPC|QUEUE|EVENT|COMMAND) (\/\S*)$/;
export const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
/**
 * Entries that are not HTTP, shaped like an endpoint so they are walked the same: `CRON /name` (a scheduled task;
 * nobody calls it) and `GRPC /package.Service/Method` (an rpc from a `.proto`, with the path HTTP/2 uses).
 */
export const ENTRY_METHODS = [...METHODS, "CRON", "GRPC", "QUEUE", "EVENT", "COMMAND"] as const;
/**
 * Entries nobody calls over HTTP: fired by a schedule (`CRON`), a queue message (`QUEUE /queue[/job]`), an event or a
 * message from a broker or a socket (`EVENT /name`) or someone from the console (`COMMAND /name`) (dec. 277). `drift` does
 * not count them as having no calls and they have no response contract.
 */
export const NO_CALLER = new Set(["CRON", "QUEUE", "EVENT", "COMMAND"]);

export function isValidEvidence(e: string): boolean {
  const m = EVIDENCE.exec(e);
  if (!m) return false;
  const path = m[2]!;
  return !path.startsWith("/") && !path.split("/").some((s) => s === ".." || s === "." || s === "");
}

/**
 * Normalizes an HTTP path: `:id`, `[id]`, `[...id]` → `{id}`; no trailing slash; single slashes. A `:` is a parameter
 * only at the start of a segment or after `-` or `.` (`/f/:from-:to`): in the middle of a segment it is literal
 * (Google's `/v1/{name}:cancel`, `/at/10:30`).
 */
export function normalizePath(path: string): string {
  let r = path
    .replace(/\[(?:\.\.\.)?([A-Za-z0-9_]+)\]/g, "{$1}")
    .replace(/(^|[\/\-.]):([A-Za-z_][A-Za-z0-9_]*)/g, "$1{$2}")
    .replace(/\/{2,}/g, "/");
  if (!r.startsWith("/")) r = "/" + r;
  if (r.length > 1 && r.endsWith("/")) r = r.slice(0, -1);
  return r;
}

export const endpointId = (svc: string, method: string, path: string) => `${svc}:${method}:${normalizePath(path)}`;

// ---------- Frontmatter ----------

const date = z.string().regex(DATE, "invalid date, expected YYYY-MM-DD");

export const RelationSchema = z
  .object({
    verb: z.string(),
    target: z.string(),
    endpoint: z.string().optional(),
    data: z.string().min(1).optional(),
    evidence: z.string().optional(),
    origin: z.enum(ORIGINS).optional(),
    status: z.enum(STATUSES).optional(),
  })
  .strict();

export const SPEC_TYPES = ["business", "product"] as const;
export const SPEC_STATUSES = ["proposed", "confirmed"] as const;
/** Test case that verifies a specification: `repo:path` (the whole file) or `repo:path::case name`. */
export const TEST_REF = /^(repo-[a-z0-9-]+):([^\s#:]+)(?:::(.+))?$/;

export const FINDING_RESULTS = ["code_does_not_comply", "not_testable"] as const;
export const FINDING_DECISIONS = ["rule_wrong", "code_wrong"] as const;
/**
 * Report of a rule that was not verified with a test: `code_does_not_comply` (the code does something other than the rule) or
 * `not_testable` (it cannot be tested without touching the code). `today` says what the code does today (`file#Ln`), `change`
 * what would have to change (or, in `not_testable`, the minimal adjustment), `test` the test that proves it (it only goes
 * here: a failing test is never left in the repo). `decision` is made by a person: `rule_wrong` (the agent fixes it with
 * /flowbrain-specs and the finding is deleted) or `code_wrong` (it goes to development).
 */
export const FindingSchema = z
  .object({
    result: z.enum(FINDING_RESULTS),
    today: z.string().min(1).max(1200).optional(),
    change: z.string().min(1).max(1200),
    test: z.string().min(1).max(4000).optional(),
    decision: z.enum(FINDING_DECISIONS).optional(),
  })
  .strict();
export type Finding = z.infer<typeof FindingSchema>;

/**
 * A way to break a rule in the code, to know whether its tests notice: `find` (a text that is once in `file`) is replaced by
 * `replace` in a copy of the repo and the tests have to fail. An agent writes it; whether a test notices is measured, not said.
 */
export const BreakSchema = z
  .object({
    /** `repo:path`: product code, never a test. */
    file: z.string().regex(/^repo-[a-z0-9-]+:[^\s#:][^#:\n]*$/, "file: repo-x:path/inside/the/repo"),
    find: z.string().min(1).max(4000),
    replace: z.string().max(4000),
    /** What stops being true, in plain words. */
    what: z.string().min(1).max(300),
  })
  .strict();
export type Break = z.infer<typeof BreakSchema>;

/**
 * A requirement of a feature, in plain words: what must hold for the use case to pass. `business` is a business rule
 * (valid even if the screen changes); `product`, how the product behaves for whoever uses it.
 */
export const SpecSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "specification id: lowercase letters, numbers and hyphens"),
    text: z.string().min(1).max(400, "text: 400 characters max"),
    type: z.enum(SPEC_TYPES),
    /** Files that satisfy it: `repo:path`, with `#Ln` if the line is known. */
    files: z.array(z.string()).optional(),
    /** Test cases that verify it. */
    tests: z.array(z.string()).optional(),
    /** `proposed` (deduced by a model, the default) or `confirmed` (reviewed by a person). */
    status: z.enum(SPEC_STATUSES).optional(),
    /**
     * Why it needs no automatic test: a person decided to test it by hand ("seen on the phone"). It counts as verified;
     * the person writes it from the viewer and the agent does not touch it.
     */
    manual: z.string().min(1).max(300, "manual: 300 characters max").optional(),
    /** What a person says is wrong with the rule, or what should change in it. The agent fixes the rule and deletes it. */
    problem: z.string().min(1).max(1000).optional(),
    /**
     * What the agent found when trying to test it and that a test cannot solve: the code does not satisfy it or it cannot be
     * tested without touching it. The agent never changes the product's code: it leaves the report here.
     */
    finding: FindingSchema.optional(),
    /** Ways to break it in the code, to check that its tests notice. */
    breaks: z.array(BreakSchema).optional(),
  })
  .strict();

/**
 * A use case of a feature: something someone can do with the product ("Vote for the best player of the match"), with
 * the specifications that make it up. The same case in another brain (the front end and the API that serves it) carries
 * the same `id`: that is how it is seen end to end. `problem` is written by a person when what the model deduced is wrong;
 * the agent fixes it and deletes it.
 */
export const UseCaseSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "use case id: lowercase letters, numbers and hyphens"),
    name: z.string().min(1).max(160, "name: 160 characters max"),
    /** Who does it: "Player who took part in the match", "Club administrator". */
    who: z.string().min(1).max(160).optional(),
    /** ids of the specifications of this page that make it up. */
    specs: z.array(z.string()).optional(),
    problem: z.string().min(1).max(1000).optional(),
  })
  .strict();

/**
 * Something the code does that is in no use case because it is not a requirement: `ref` is a test (`repo:path::case
 * name`, or `repo:path` for the whole file) or the id of an endpoint or a screen; `why`, in plain words. The agent writes
 * it when it reviews what no use case names, so it is not asked again; a person deletes it if it does matter.
 */
export const TechnicalSchema = z
  .object({ ref: z.string().min(1).max(600), why: z.string().min(1).max(300, "why: 300 characters max") })
  .strict();
export type Technical = z.infer<typeof TechnicalSchema>;

export const FrontmatterSchema = z
  .object({
    id: z.string(),
    type: z.union([z.enum(PAGE_TYPES), z.string().regex(OWN_TYPE, "type: a known one or a custom one in lowercase (job, topic, componente…)").refine((t) => !(GENERATED_TYPES as readonly string[]).includes(t), "type: FlowBrain generates that type, it is not written in a page")]),
    name: z.string().min(1),
    summary: z
      .string()
      .min(1)
      .max(140, "summary: 140 characters max")
      .refine((s) => !s.includes("\n"), "summary: a single line"),
    aliases: z.array(z.string().min(1)).optional(),
    status: z.enum(STATUSES).optional(),
    origin: z.enum(ORIGINS).optional(),
    updated: date.optional(),
    verified: date.optional(),
    technology: z.array(z.string().min(1)).optional(),
    lives_in: z.array(z.string()).optional(),
    belongs_to: z.array(z.string()).optional(),
    entry_points: z.record(z.string().regex(/^[a-z0-9_]+$/), z.string().min(1)).optional(),
    code: z.array(z.string()).optional(),
    relations: z.array(RelationSchema).optional(),
    specs: z.array(SpecSchema).optional(),
    cases: z.array(UseCaseSchema).optional(),
    technical: z.array(TechnicalSchema).optional(),
  })
  .strict();

export type UseCase = z.infer<typeof UseCaseSchema>;
export type Spec = z.infer<typeof SpecSchema>;
export type Frontmatter = z.infer<typeof FrontmatterSchema>;
export type Relation = z.infer<typeof RelationSchema>;

// ---------- Parsers' JSON ----------

/** What a piece of an endpoint's wrapping is for (see `packages/parsers/src/wrappers.ts`). */
export const WRAPPER_ROLES = ["guard", "validation", "log", "error_handling", "cors", "parsing", "limit", "security", "cache", "transaction", "middleware"] as const;
/** Where it is registered: in the app, in a router or group, in the controller class or in the route. */
export const WRAPPER_SCOPES = ["global", "group", "class", "path"] as const;
export interface EndpointWrapper {
  name: string;
  role: (typeof WRAPPER_ROLES)[number];
  scope: (typeof WRAPPER_SCOPES)[number];
  evidence: string;
  symbol?: string | undefined;
  /** Declared by a rule of the project profile. */
  origin?: "profile" | undefined;
}

export const ContractSchema = z
  .object({
    svc: z.string(),
    /** Version of the index that wrote it (`INDEX_VERSION`); absent before 0.12. */
    version: z.number().int().positive().optional(),
    source: z.string().min(1),
    endpoints: z.array(
      z
        .object({
          method: z.enum(ENTRY_METHODS),
          path: z.string().min(1),
          request: z.string().nullable(),
          response: z.string().nullable(),
          /** Type of the query parameters; absent if not determined. */
          query: z.string().optional(),
          /** Type of the path parameters, if a schema declares it. */
          params: z.string().optional(),
          /** It is known to receive nothing: not the same as a `request` that could not be read. */
          no_input: z.literal(true).optional(),
          /** Where each side is declared (`repo:path#Ln`): its schema. With a place and no type, it was seen and could not be read. */
          declared_in: z.record(z.enum(["request", "query", "params", "response"]), z.string()).optional(),
          /** Validations of a whole side (a body that is just an email); those of its fields go in `rules`. */
          validates: z.record(z.enum(["request", "query", "params", "response"]), z.array(z.string())).optional(),
          /** CRON: when it runs, as the code says it (`0 3 * * *`, `every 5000 ms`, `daily`). */
          schedule: z.string().optional(),
          /** GRPC: where the rpc is declared in the `.proto` (`repo:path#Ln`). */
          proto: z.string().optional(),
          evidence: z.string(),
          /** `extractor`: declared by a project extractor; `profile`: a rule of the project profile. Absent: the parser read it. */
          origin: z.enum(["extractor", "profile"]).optional(),
          /**
           * Wrapping: what runs before or around the handler (middleware, guards, validation…), in order. `evidence` is where it
           * is registered; `symbol`, the code (`repo:file#Symbol`) if it belongs to the repo.
           */
          wraps: z
            .array(
              z
                .object({
                  name: z.string().min(1),
                  role: z.enum(WRAPPER_ROLES),
                  scope: z.enum(WRAPPER_SCOPES),
                  evidence: z.string(),
                  symbol: z.string().optional(),
                  /** Declared by a rule of the project profile (the parser did not read it). */
                  origin: z.literal("profile").optional(),
                })
                .strict(),
            )
            .optional(),
        })
        .strict(),
    ),
    events: z.array(
      z
        .object({
          name: z.string().min(1),
          direction: z.enum(["publishes", "consumes"]),
          queue: z.string().nullable(),
          payload: z.string().nullable(),
          evidence: z.string(),
        })
        .strict(),
    ),
    types: z.record(z.string(), z.record(z.string(), z.string())),
    /** Validations of each field of `types`, as the code says them (`min 1`, `email`, `default 10`). */
    rules: z.record(z.string(), z.record(z.string(), z.array(z.string()))).optional(),
  })
  .strict();

const RefSymbolSchema = z.object({ file: z.string().min(1), symbol: z.string().min(1) }).strict();

export const FilesSchema = z
  .object({
    repo: z.string(),
    /** HEAD commit of the indexed clone, if it could be read. */
    commit: z.string().optional(),
    /** Index version (`INDEX_VERSION`); without it, 1. */
    version: z.number().int().positive().optional(),
    /** Path of the clone relative to the brain (to warn if its HEAD advanced since it was indexed). */
    root: z.string().optional(),
    /** Files with uncommitted changes at indexing time (`git status`): the index is not exactly that of `commit`. */
    dirty: z.number().int().positive().optional(),
    /** Content of each of those files when it was read (dec. 394): tells what changed later from what was already like that. */
    dirtyFiles: z.record(z.string(), z.string()).optional(),
    files: z.array(
      z
        .object({
          path: z.string().min(1),
          language: z.string().min(1),
          symbols: z.array(
            z.object({ name: z.string(), type: z.string(), line: z.number().int().positive(), end: z.number().int().positive().optional() }).strict(),
          ),
          imports: z.array(z.string()).optional(),
          /** Each import with its line; `types`: it only brings types; `through`: the file it names, that passes on what `file` declares; `whole`: not by names (dec. 398). */
          imported: z.array(z.object({ file: z.string().min(1), line: z.number().int().positive(), types: z.literal(true).optional(), through: z.string().optional(), whole: z.literal(true).optional() }).strict()).optional(),
          invokes: z
            .array(
              z
                .object({
                  from: z.string(),
                  file: z.string(),
                  symbol: z.string(),
                  line: z.number().int().positive(),
                  via: z.string().optional(),
                  dispatch: z.object({ by: z.string(), abstract: z.string(), candidates: z.number().int().nonnegative(), call: z.string() }).strict().optional(),
                  binding: z.array(z.object({ by: z.string(), to: z.array(z.array(z.string())).optional(), of: z.string().optional() }).strict()).optional(),
                  /** The call only happens on the error path (`onFailure`). */
                  onFailure: z.literal(true).optional(),
                  /** Declared by a project extractor (not read by a parser). */
                  extractor: z.literal(true).optional(),
                  /** Joined by a rule of the project profile (a dispatch, a container): `profile` is the id of the rule. */
                  profile: z.string().min(1).optional(),
                })
                .strict(),
            )
            .optional(),
          /** Types, interfaces, enums, classes and constants of the repo that each symbol names. */
          references: z.array(z.object({ from: z.string(), file: z.string(), symbol: z.string(), line: z.number().int().positive() }).strict()).optional(),
          unresolved: z.array(z.object({ from: z.string(), line: z.number().int().positive(), call: z.string(), candidates: z.array(z.string()).optional(), reason: z.string().optional() }).strict()).optional(),
          /** Calls declared as a library's in `calls.yaml` (dec. 376): no gap, there is no code of the project behind. */
          library: z.array(z.object({ from: z.string(), line: z.number().int().positive(), call: z.string(), library: z.string().optional() }).strict()).optional(),
          /** What the parser could not read from the file: syntax, unresolved repo imports, paths or prefixes (dec. 278). */
          readIssues: z.array(z.object({ line: z.number().int().positive(), type: z.enum(["syntax", "import", "path", "prefix"]), detail: z.string() }).strict()).optional(),
          /** Test cases, if it is a test file. */
          cases: z.array(z.object({ name: z.string().min(1), line: z.number().int().positive(), group: z.string().optional() }).strict()).optional(),
          /** Why the code is like that, in the words of its comments (dec. 396). */
          reasons: z.array(z.object({ line: z.number().int().positive(), text: z.string().min(1), of: z.string().optional(), cites: z.array(z.string()).optional(), doc: z.string().optional() }).strict()).optional(),
          /** What it answers with, with no table or service behind (dec. 419, 421). */
          answers: z.array(z.object({ line: z.number().int().positive(), what: z.enum(["clears_cookie", "ends_session", "reads_env", "fixed", "held", "passes"]), name: z.string().min(1).optional(), of: z.string().min(1).optional() }).strict()).optional(),
          /** Methods nobody wrote yet: all they do is fail saying so (dec. 422). */
          unfinished: z.array(z.object({ line: z.number().int().positive(), of: z.string().min(1) }).strict()).optional(),
          components: z.array(z.object({ name: z.string().min(1), line: z.number().int().positive() }).strict()).optional(),
          usesPackages: z
            .array(z.object({ from: z.string().nullable(), package: z.string().min(1), symbol: z.string().min(1), line: z.number().int().positive() }).strict())
            .optional(),
        })
        .strict(),
    ),
    screens: z
      .array(
        z
          .object({
            package: z.string(),
            path: z.string().startsWith("/"),
            file: z.string().min(1),
            line: z.number().int().positive(),
            component: RefSymbolSchema.nullable(),
            wrappedIn: z.array(RefSymbolSchema),
            pending: z.string().optional(),
          })
          .strict(),
      )
      .optional(),
    navigations: z
      .array(
        z
          .object({
            package: z.string(),
            file: z.string().min(1),
            line: z.number().int().positive(),
            from: z.string().nullable(),
            path: z.string().startsWith("/"),
            type: z.enum(["navigate", "link", "redirect"]),
          })
          .strict(),
      )
      .optional(),
    /** Name under which each package of the repo is published, according to its manifest. */
    packages: z
      .array(
        z
          .object({
            folder: z.string(),
            manifest: z.string().optional(),
            name: z.string().min(1).optional(),
            dependsOn: z.array(z.object({ name: z.string().min(1), line: z.number().int().positive() }).strict()).optional(),
          })
          .strict(),
      )
      .optional(),
    /** Infrastructure declared in the repo, by owner node (service, database, queue, external or the repo). */
    infra: z
      .array(
        z
          .object({
            of: z.string().min(1),
            class: z.enum(["image", "service", "pipeline", "variables", "proxy", "kubernetes", "helm", "terraform", "function"]),
            name: z.string().min(1),
            detail: z.array(z.string()),
            evidence: z.string(),
            dependsOn: z.array(z.string()).optional(),
            /** Endpoints of the owner that an Ingress route, an http event or a `route_key` reaches. */
            endpoints: z.array(z.string()).optional(),
            endpointsTotal: z.number().int().positive().optional(),
            /** Function of the code that serves a serverless function. */
            handler: z.object({ symbol: z.string().min(1), evidence: z.string() }).strict().optional(),
          })
          .strict(),
      )
      .optional(),
    /**
     * What the project profile declares about this repo (dec. 285): the layer of files and symbols (`file#Symbol`) according
     * to its rules. `layerOf` reads it before the naming convention.
     */
    layers: z
      .object({
        files: z.record(z.string(), z.enum(["entry", "logic", "domain", "data", "interface", "no_layer"])),
        symbols: z.record(z.string(), z.enum(["entry", "logic", "domain", "data", "interface", "no_layer"])),
      })
      .strict()
      .optional(),
    /** Schema of the tables with a page: columns and foreign keys. */
    schema: z
      .array(
        z
          .object({
            table: z.string().min(1),
            evidence: z.string(),
            columns: z.array(z.object({ name: z.string().min(1), type: z.string(), nullable: z.boolean(), pk: z.boolean() }).strict()),
            fks: z.array(z.object({ columns: z.array(z.string()), to: z.string().min(1), refColumns: z.array(z.string()), evidence: z.string() }).strict()),
          })
          .strict(),
      )
      .optional(),
  })
  .strict();

export type Contract = z.infer<typeof ContractSchema>;
export type Files = z.infer<typeof FilesSchema>;

// ---------- graph.json ----------

export interface GraphNode {
  updated: string | null;
  aliases: string[];
  attributes: Record<string, unknown>;
  status: Status;
  id: string;
  name: string;
  origin: Origin;
  page: string | null;
  summary: string | null;
  technology: string[];
  type: Type;
  verified: string | null;
}

export interface GraphEdge {
  confidence: number;
  data: string | null;
  from: string;
  endpoint: string | null;
  status: Status;
  evidence: string | null;
  to: string;
  origin: Origin;
  verb: Verb;
}

/**
 * Format version of `graph.json`. 2 (0.12): carries `inputs`, the fingerprint of what was compiled. A graph of a higher
 * format was written by a newer FlowBrain and is not read halfway: an update is requested (dec. 294).
 */
export const GRAPH_FORMAT = 3;

export interface Graph {
  edges: GraphEdge[];
  nodes: GraphNode[];
  /** Format (`GRAPH_FORMAT`); graphs before 0.12 say 1. */
  version: number;
  /** Fingerprint of the inputs it was compiled with (`inputsFingerprint`). Absent in graphs before 0.12. */
  inputs?: string;
}

// ---------- Verification (`flowbrain verify`) ----------

export const VERIFICATION_PATH = "_build/verification.json";

export const DubiousSchema = z
  .object({
    from: z.string(),
    endpoint: z.string().nullable(),
    evidence: z.string(),
    to: z.string(),
    reason: z.string(),
    verb: z.string(),
  })
  .strict();
export const VerificationSchema = z.object({ dubious: z.array(DubiousSchema), version: z.literal(1) }).strict();
export type Dubious = z.infer<typeof DubiousSchema>;
export type Verification = z.infer<typeof VerificationSchema>;

/** Key of a dubious edge: the edge and the evidence that failed (if the evidence changes, it is no longer the same). */
export const dubiousKey = (d: Pick<Dubious, "from" | "verb" | "to" | "endpoint" | "evidence">) =>
  [d.from, d.verb, d.to, d.endpoint ?? "", d.evidence].join("\u0000");

