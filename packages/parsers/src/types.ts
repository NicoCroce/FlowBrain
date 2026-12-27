import type { WRAPPER_SCOPES, WRAPPER_ROLES } from "@flowbrain/core";
import type { FileBase } from "./base/types.js";
/** Contracts between parsers and indexer. Everything that comes out of a parser is raw: without node ids. */

export interface SourceRepo {
  /** Absolute path to the repo. */
  root: string;
  /** Files relative to the root, with `/`, sorted. Excludes node_modules, dist, etc. */
  files: string[];
  /** Package roots (apps) relative to the root; `""` is the root itself. Sorted. */
  packages: string[];
  /** Packages by a manifest that is neither JavaScript nor PHP: they stay only if the index finds something in them. */
  candidates?: string[];
  /** How it was listed and what was omitted (with the total): reaches the index notices and `coverage`. */
  listing?: RepoListing;
}

/** How a repo's files were listed and what is not read, to report it. */
export interface RepoListing {
  /**
   * `git`: what is versioned and what is new and not ignored; `disk`: the folder is not a git repo (includes what
   * `.gitignore` would ignore).
   */
  source: "git" | "disk";
  omitted: {
    /** Skipped generically named folders (`build`, `out`, `vendor`…), with how many files they had (if known). */
    folders: Array<{ folder: string; files?: number }>;
    /** Names with spaces, `#` or `:` (they cannot be cited as evidence). */
    names: string[];
    /** Symbolic links not followed: to a folder, outside the repo, broken or looping. */
    symlinks: string[];
    /** Larger than the per-file cap. */
    large: string[];
    /** Minificados o empaquetados. */
    minified: string[];
  };
  /** The above in phrases, to display. */
  notices: string[];
}

export interface Symbol {
  line: number;
  name: string;
  type: string;
  /** Last line of the symbol, if the parser knows it (to attribute a line to the method that contains it). */
  end?: number;
}

/** A method or function that calls another repo symbol (`Class.method` or `function`). */
export interface Invocation {
  from: string;
  file: string;
  symbol: string;
  line: number;
  /**
   * Indirect call: through an event or a queue with this key (`emit("x")` → `@OnEvent("x")`, `enqueue(JOB)` →
   * `register(JOB, …)`).
   */
  via?: string;
  /**
   * Dynamic dispatch: the call is made on a parameter or a variable typed with an interface, an abstract class or a
   * generic with several implementations (`useCase.execute()`, `handler.handle()`). There is one invocation per
   * candidate, all with the same `dispatch`; which one it goes to depends on who calls, and `binding` says it on the
   * caller. ¶
   */
  dispatch?: Dispatch;
  /** On the call to a generic executor: what is passed in each parameter it dispatches through. */
  binding?: Binding[];
  /**
   * The call only happens on the error path: inside a `catch`/`except`/`rescue`, a promise's `.catch(cb)`, an
   * `onError`, or (Go) an `if err != nil { … }`. It is not a flow step: it is what the caller does if something fails
   * (`on_failure`). Each language's parser reads it (TS/JS and PHP by their tree, the rest by text) and an extractor
   * corrects it. `false` only while indexing (an extractor said no): the index keeps only `true`. ¶
   */
  onFailure?: boolean;
  /** Declared by a project extractor (not read by a parser). */
  extractor?: true;
  /** Joined by a project profile rule (dispatch, container): the rule's id. */
  profile?: string;
}

/** Ver `Invocacion.dispatch`. */
export interface Dispatch {
  /**
   * Where the receiver arrives from: the parameter index and, if it comes inside an object, the property (`0`,
   * `0.useCase`). `?` if it is a local variable that cannot be resolved: it is never bound, it stays as a notice. ¶
   */
  by: string;
  /** The abstract member that is called (`IUseCase.execute`). */
  abstract: string;
  /** How many implementations it has in total. */
  candidates: number;
  /** The call's text, short (`useCase.execute`). */
  call: string;
}

/** Ver `Invocacion.binding`. */
export interface Binding {
  /** The executor's parameter (`0.useCase`), as in `Dispatch.by`. */
  by: string;
  /**
   * The concrete classes passed, each with its repo bases (`file#Class`, from the class to the most general): the
   * candidate followed is the first in the chain that implements the member. ¶
   */
  to?: string[][];
  /** What is passed is itself a parameter of the caller (`0.useCase`): it is resolved with what was passed to it. */
  of?: string;
}

/**
 * A symbol that names another that is not invoked: a repo type, interface, enum, class or constant (in a signature, an
 * annotation, a `new`, `Status.Active`, `LIMIT`). Same format as `Invocation`; if the referenced one changes, the one
 * that names it is reached (used by `risk`).
 */
export interface Reference {
  from: string;
  file: string;
  symbol: string;
  line: number;
}

/** A call the analysis could not attribute to a repo symbol (type `any`, interface without a known implementation). */
export interface UnresolvedCall {
  from: string;
  line: number;
  call: string;
  /** Repo symbols (`Class.method`) called that way: the call may go to any of them. */
  candidates?: string[];
  /** Why it could not be resolved, when the parser knows (the context does not expose that key, nobody provides it). */
  reason?: string;
}

export interface ReadingGap {
  line: number;
  type: "syntax" | "import" | "path" | "prefix";
  detail: string;
}

export interface RawFile {
  language: string;
  path: string;
  symbols: Symbol[];
  /** Files of the same repo it imports, sorted. */
  imports?: string[];
  /** Each import with its line and what it really brings (dec. 398). Absent: the reader of its language does not say it. */
  imported?: ImportedFile[];
  /** Calls from its methods and functions to symbols of other files or classes of the repo. */
  invokes?: Invocation[];
  /**
   * Repo types, interfaces, enums, classes and constants its symbols name (without repeating what is already in
   * `invokes`).
   */
  references?: Reference[];
  unresolved?: UnresolvedCall[];
  /**
   * What the parser could not read from the file (dec. 278): syntax errors (read halfway), repo imports that do not
   * resolve, paths or mount prefixes that cannot be evaluated. It reaches `coverage` and the fidelity. ¶
   */
  readIssues?: ReadingGap[];
  /** If it is a test file: the cases it defines. */
  cases?: TestCase[];
  /** Why the code is like that, in the words of its comments (dec. 396). */
  reasons?: RawReason[];
  /** Where it clears a cookie or ends the session of whoever called (dec. 419). */
  answers?: RawAnswer[];
  /** Methods nobody wrote yet: all `of` does is fail saying so, on `line` (dec. 422). */
  unfinished?: Array<{ line: number; of: string }>;
  /** Interface components the file exports, if it is part of a library (a design system, a UI kit). */
  components?: RawComponent[];
  /** Components the file takes from another package (`import { Button } from "@acme/ui"`) and where it uses them. */
  usesPackages?: PackageUse[];
}

export interface ImportedFile {
  file: string;
  line: number;
  /** It only brings types: nothing of it is loaded when the code runs. */
  types?: true;
  /** The file it names, when that one only passes on what `file` declares (an `index.ts`). */
  through?: string;
  /** Taken whole (`import * as x`, `export *`, `require`, or for its effect): which of its names are used is not known. */
  whole?: true;
}

/**
 * What a method answers with, with no table or service behind. `clears_cookie`, `ends_session`: done in the browser of whoever
 * called. `reads_env`, `fixed`, `held`: data the back end already has (dec. 421); `passes`: it only passes on what another
 * method answers. `name`: the cookie or the variable, if known. `of`: the whole method `of` is explained (dec. 421).
 */
export interface RawAnswer {
  line: number;
  what: "clears_cookie" | "ends_session" | "reads_env" | "fixed" | "held" | "passes";
  name?: string;
  of?: string;
}

export interface RawReason {
  line: number;
  /** The whole paragraph, on one line. */
  text: string;
  /** The function, method or type it is about; without it, the file. */
  of?: string;
  /** The decisions it names (`ADR-12`, `decisión 24`). */
  cites?: string[];
  /** The document of the repo that holds the decision. */
  doc?: string;
}

export interface TestCase {
  /** As the test names it: the phrase of `it("…")`, or the function name turned into words. */
  name: string;
  line: number;
  /** The `describe`/`context` that contain it, from the outside in. */
  group?: string;
}

export interface RawComponent {
  name: string;
  line: number;
}

export interface PackageUse {
  /** Symbol of the file that uses it (as in `invokes`), or `null` if the loose file uses it. */
  from: string | null;
  /** Package name (`@acme/ui`), without the subpath. */
  package: string;
  /** Name the package exports it with. */
  symbol: string;
  line: number;
}

/** Package name of an import: `@acme/ui/button` → `@acme/ui`, `lodash/get` → `lodash`. */
export function packageName(module: string): string {
  const s = module.split("/");
  return module.startsWith("@") ? s.slice(0, 2).join("/") : s[0]!;
}

export interface RawEndpoint {
  package: string;
  method: string;
  path: string;
  request: string | null;
  response: string | null;
  /** Type of the query parameters, if the parser determines it. */
  query?: string | null;
  /** Type of the path parameters, if a schema declares it. */
  params?: string | null;
  /** It is known to receive nothing. */
  noInput?: true;
  /** Where each side's schema is declared. */
  at?: RouteContract["at"];
  validates?: RouteContract["validates"];
  file: string;
  line: number;
  /**
   * Who read it, if not a code parser: a serverless http event (`infra-parser`) or a project extractor (`extractor`,
   * which also marks it in the contract). It decides the contract's `source`. ¶
   */
  origin?: "infra-parser" | "extractor" | "profile";
  /** `profile`: the id of the rule that declared it. */
  rule?: string;
  /** `CRON`: when it runs, as the code writes it (`0 3 * * *`, `every 60000 ms`, `daily`). */
  schedule?: string;
  /** `GRPC`: the rpc in the `.proto` that this method implements. */
  proto?: { file: string; line: number };
  /**
   * Where the route is declared, if the endpoint's evidence is the handler's (an imported Express handler, an extractor
   * with `handler`): the route's own wrapper is read there (`router.get("/x", auth, h)`). Only while indexing. ¶
   */
  declared?: { file: string; line: number };
  /** What runs before or around the handler (middleware, guards, validation…), in order. See `wrappers.ts`. */
  wraps?: Wrapper[];
}

/**
 * What a wrapper is for (`guard`, `validation`, `log`…) and where it is registered (`global`, `group`, `class`,
 * `path`).
 */
export type WrapperRole = (typeof WRAPPER_ROLES)[number];
export type WrapperScope = (typeof WRAPPER_SCOPES)[number];

/** A piece of an endpoint's wrapper: middleware, guard, interceptor, pipe, filter or decorator. */
export interface Wrapper {
  name: string;
  role: WrapperRole;
  scope: WrapperScope;
  /** Where it is registered (the evidence). */
  file: string;
  line: number;
  /** Repo symbol with its code (`file#Symbol`), if found. */
  symbol?: string;
  /** Declared by a project profile rule. */
  origin?: "profile";
}

/** Statically analyzed URL. `path` uses `{param}` for dynamic segments. */
export interface AnalyzedUrl {
  /** `literal`: host written in the code; `dynamic`: comes from env/variables; `relative`: no host. */
  base: "literal" | "dynamic" | "relative";
  host: string | null;
  path: string | null;
  /** Reconstructed text, with `${…}` in the dynamic parts. */
  text: string;
}

export interface RawCall {
  package: string;
  file: string;
  line: number;
  method: string;
  url: AnalyzedUrl;
  /** Name of the type of the body sent, if it can be determined. */
  data: string | null;
  /**
   * What the call sends and expects, field by field, if the parser determines it (`drift` compares it with the back).
   */
  fields?: CallFields;
  /** Declared (or corrected) by a project extractor: its edges come out with `origin: extractor`. */
  extractor?: true;
}

/**
 * One side of what a call sends or expects: the type the code names it with and, if it is an object, its first-level
 * fields (`name` → type; the key ends in `?` if optional). Without `shape`, the type has no fields to compare
 * (`FormData`, `string`, `any`, an array).
 */
export interface CallSide {
  type: string;
  shape?: Shape;
}

/** Body (`sends`), query parameters (`query`) and type the response is read with (`expects`). Absent = unknown. */
export interface CallFields {
  sends?: CallSide;
  query?: CallSide;
  expects?: CallSide;
  /**
   * The client is typed with the server's router (tRPC, dec. 371): this type. Both sides share one contract and TypeScript
   * checks it, so there is nothing to compare field by field.
   */
  router?: string;
  /** The project's hook that makes the call and what it gives. */
  hook?: CallHook;
}

/**
 * What a hook that wraps a call gives to whoever uses it: `$result` if it hands over the library's whole result
 * (`$hook`, the function that gives it, still to be called), or the
 * fields of the object it builds. `$data` is the endpoint's output and `$send` the function that fires it.
 */
export interface CallHook {
  name: string;
  gives?: string | Record<string, string>;
}

export interface TableAccess {
  package: string;
  file: string;
  line: number;
  model: string;
  verb: "reads_from" | "writes_to";
  /** Columns that access reads or writes, if they could be determined. */
  columns?: string[];
  /** Declared by a project extractor: its edges come out with `origin: extractor`. */
  extractor?: true;
  /** Declared by a project profile rule (the rule's id): its edges come out with `origin: profile`. */
  profile?: string;
}

export interface RawModel {
  package: string;
  name: string;
  /** Physical name of the table if it differs from the model (`@@map`, `@Entity("x")`). */
  table: string | null;
  file: string;
  line: number;
  /**
   * Property → physical column when the ORM names them differently (`@Column({ name: "full_name" }) fullName`, dec.
   * 295).
   */
  columns?: Record<string, string>;
}

/** Repo symbol: file and name (`function` or `Class.method`). */
export interface SymbolRef {
  file: string;
  symbol: string;
}

/** Front screen: a router path and the component that draws it. */
export interface RawScreen {
  package: string;
  /** Normalized path (`/orders/{id}`). */
  path: string;
  /** Where the route is declared. */
  file: string;
  line: number;
  component: SymbolRef | null;
  /** Components of container routes without a `path` (`<RequireAuth />`): guards or layouts. */
  wrappedIn: SymbolRef[];
  /** What could not be resolved of the route (relative to the `path` of a component no route mounts). */
  pending?: string;
}

/** Navigation to a front route: `navigate("/x")`, `<Link to="/x">`, `<Navigate to="/x">` or a menu item. */
export interface RawNavigation {
  package: string;
  file: string;
  line: number;
  /** Function or method that navigates; `null` if at file level (a menu declared as data). */
  from: string | null;
  path: string;
  type: "navigate" | "link" | "redirect";
}

/** Message a method publishes or consumes: an in-process event or a queue, by its key. */
export interface RawEvent {
  package: string;
  file: string;
  line: number;
  /** Message key: the literal, the constant's value or, if not a text, its name in the code. */
  name: string;
  direction: "publishes" | "consumes";
  /** Declared by a project extractor. */
  extractor?: true;
}

export interface RawColumn {
  name: string;
  /** Type as declared, in lowercase (`varchar(255)`, `int`). */
  type: string;
  nullable: boolean;
  pk: boolean;
}

/** Database schema table, with the physical name. */
export interface SchemaTable {
  package: string;
  table: string;
  /** Where it is created. */
  file: string;
  line: number;
  columns: RawColumn[];
  /**
   * Only seen in a description of a database that exists somewhere else (Kysely's types, `schema.prisma` or Drizzle without the
   * migration that creates it, a dump, models a tool generated): it lists all of it, whoever owns it, so being there does not
   * say that this code has anything to do with the table (dec. 383 and 384).
   */
  mirror?: true;
  fks: Array<{ columns: string[]; table: string; refColumns: string[]; file: string; line: number }>;
}

/** An infrastructure piece declared in a repo file. */
export interface RawInfra {
  package: string;
  file: string;
  line: number;
  class: "image" | "service" | "pipeline" | "variables" | "proxy" | "kubernetes" | "helm" | "terraform" | "function";
  /**
   * Base image, compose service, pipeline or job, variables file, proxy route, Kubernetes object (`Deployment api`),
   * Helm chart, Terraform block (`aws_lambda_function.api`) or serverless function.
   *
   */
  name: string;
  /** Text data: ports, commands, steps, variable names (never values). */
  detail: string[];
  /** Compose services it depends on (`depends_on`), by their name in the file. */
  dependsOn?: string[];
  /** Name used to look up the owner node (compose or Kubernetes service, chart, resource with `name`). */
  service?: string;
  /** Service it forwards to (an Ingress backend): the piece's owner, and its routes attach only to its endpoints. */
  target?: string;
  /**
   * HTTP routes the piece exposes or forwards (Ingress, http event, `route_key`): they attach to the owner's endpoints.
   */
  paths?: Array<{ method?: string; path: string; prefix: boolean }>;
  /** Code function that serves it (serverless handler), if found in the repo. */
  handler?: { file: string; line: number; name: string };
}

export type Shape = Record<string, string>;
/** Validations of each field of a shape, as the code says them (`min 1`, `email`, `default 10`). */
export type Rules = Record<string, string[]>;

/** What a place of the code (a procedure, a route registration, a handler) says its route receives and returns. */
export interface RouteContract {
  package: string;
  file: string;
  /** Lines it covers: it belongs to the endpoint whose evidence or registration falls there. */
  line: number;
  end: number;
  /** Only for that method; without it, for any. */
  method?: string;
  request?: string;
  query?: string;
  params?: string;
  response?: string;
  /** It is known to receive nothing (a tRPC procedure without `.input`). */
  noInput?: true;
  /** Where each side is declared (its schema); with a place and no type, it was seen and could not be read. */
  at?: Partial<Record<"request" | "query" | "params" | "response", { file: string; line: number }>>;
  /** Validations of a whole side (`z.string().email()` as the only input): those of its fields go with the shape. */
  validates?: Partial<Record<"request" | "query" | "params" | "response", string[]>>;
}

/** What an external effect does, by the provider that runs it. `library`: an unclassified third-party dependency. */
export const EFFECT_CATEGORIES = ["mail", "storage", "payments", "messaging", "cache", "ai", "external_http", "library"] as const;
export type EffectCategory = (typeof EFFECT_CATEGORIES)[number];

/**
 * An external effect: a call to an SDK, a library that runs something outside the process (sends an email, uploads a
 * file, charges, publishes, caches, asks a model) or a third-party API over HTTP. It comes from crossing the manifest
 * dependencies with the calls on what is created from them (`nodemailer` → `transporter.sendMail`), in any language.
 */
export interface RawEffect {
  package: string;
  file: string;
  /** Line of the call (that of the invoked method). */
  line: number;
  category: EffectCategory;
  /** Readable provider: `SMTP`, `AWS S3`, `Stripe`, a host (`api.example.com`). */
  service: string;
  /** Manifest dependency (`nodemailer`, `@aws-sdk/client-s3`, `boto3`) or, in HTTP, the client (`requests`). */
  dependency: string;
  /** What is called, as written (`transporter.sendMail`, `s3.put_object`). */
  call: string;
  /** HTTP: the external host, if the URL says so. */
  host?: string;
  /** Environment variables that configure the client (names only, never values). */
  env?: string[];
  /** `false`: third-party dependency the catalog does not recognize; it stays as a gap for the agent to classify. */
  classified: boolean;
  /** Declared (or corrected) by a project extractor. */
  extractor?: true;
}

export interface Extraction {
  parser: string;
  files: RawFile[];
  endpoints: RawEndpoint[];
  calls: RawCall[];
  tables: TableAccess[];
  models: RawModel[];
  screens: RawScreen[];
  navigations: RawNavigation[];
  /** Published and consumed messages. Optional: not every parser detects them. */
  events?: RawEvent[];
  /** Database schema: tables with columns and foreign keys. */
  schema?: SchemaTable[];
  /** Queries whose table is only known when they run (`selectFrom(table)`, `` `SELECT … FROM ${table}` ``): they are said, not guessed. */
  unreadTables?: Array<{ package: string; file: string; line: number }>;
  /** Infrastructure: images, compose, pipelines, example variables and proxy. */
  infra?: RawInfra[];
  /** Declared type shapes, by package and name. */
  shapes: Record<string, Record<string, Shape>>;
  /** Validations of the shapes' fields, by package and shape. */
  rules?: Record<string, Record<string, Rules>>;
  /** What the code says each route receives and returns: joined to the endpoints once all of them are known. */
  routeContracts?: RouteContract[];
  /** Packages whose endpoints this parser declares with authority (OpenAPI). */
  authoritative: string[];
  /** External effects: SDKs, libraries that run something and third-party APIs. */
  effects?: RawEffect[];
  /**
   * Wrappers an extractor declared (`wraps`) or removed (`remove`): they are applied after reading those from the
   * text.
   */
  extractorWrappers?: {
    add: Array<Omit<Wrapper, "role" | "scope"> & { role?: WrapperRole; scope?: WrapperScope; method?: string; path?: string }>;
    remove: Array<{ name: string; method?: string; path?: string }>;
  };
  /**
   * The syntactic base of files with a grammar (dec. 284): symbols, calls with receiver and arguments, annotations,
   * imports. Framework rules and the project profile are applied on top of it. Only while indexing.
   *
   */
  base?: FileBase[];
  /** Table accesses an extractor removed (`remove`): learned accesses do not add them back. */
  removedAccesses?: Array<{ file: string; line: number }>;
}

export interface Parser {
  name: string;
  detect(repo: SourceRepo): boolean;
  /**
   * `progress`, optional: the fraction done (0 to 1), to show progress. May be called many times: the listener filters.
   */
  extract(repo: SourceRepo, progress?: (fraction: number) => void): Extraction | Promise<Extraction>;
}

export const emptyExtraction = (parser: string): Extraction => ({
  parser,
  files: [],
  endpoints: [],
  calls: [],
  tables: [],
  models: [],
  screens: [],
  navigations: [],
  shapes: {},
  authoritative: [],
});

/** Package (longest app root) that contains a file. */
export function packageOf(repo: SourceRepo, file: string): string {
  let best = "";
  for (const p of repo.packages) if (p !== "" && (file === p || file.startsWith(p + "/")) && p.length > best.length) best = p;
  return best;
}
