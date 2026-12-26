import { readText } from "./read-text.js";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants, existsSync, realpathSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, readlink, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import { WRAPPER_SCOPES, brainFlag, cmp, writeAtomic, normalizePath, readExtractorReports, WRAPPER_ROLES, type BriefExtractorReport } from "@flowbrain/core";
import { LEGACY_APPROVED_PATH, LEGACY_ENV_NO_SANDBOX, LEGACY_PREVIOUS_OUTPUT_SUFFIX, legacyOutput } from "./legacy-extractor-keys.js";
import { EFFECT_CATEGORIES, packageOf, type WrapperScope, type EffectCategory, type CallFields, type Dispatch, type Extraction, type Shape, type Binding, type SourceRepo, type WrapperRole } from "./types.js";

/**
 * Project extractors: small programs, written for a particular repo (by a person or by a model that
 * studied how it is built), that complete what FlowBrain's parsers do not understand. They live in
 * `<brain>/extractors/<repo-id>/` and run on every indexing, after the parsers.
 *
 * Contract: the program receives the repo path as its first argument (and in `FLOWBRAIN_REPO`), runs standing in it and
 * prints a JSON on standard output. How it builds it is its own business: the repo's language does not matter.
 * FlowBrain does not
 * trust it: each datum has to cite a repo file and a line that exists and says what the datum claims (the name
 * of the symbol, of what is called, a segment of the path or the method, the table or its model, the wrapper; the path
 * of the
 * screen or its component; the path of the navigation, or the method that navigates if the path is built; the name of
 * the event or
 * the constant that names it; what an effect calls or its dependency), in it or in the next two without leaving the
 * symbol that contains it; a blank line is never valid. What is not verified is discarded and stays in the report. What
 * gets in comes out with `origin: extractor`
 * (lower confidence than a parser's): it was written by a project program, FlowBrain did not read it.
 *
 * Security: an extractor is repo code that gets executed. It only runs if its content is approved on this machine
 * (sha256 of it and of the files its folder shares, in `_build/approved-extractors.json`, which is not versioned; `flowbrain extractors approve`, or
 * `--approve-extractors` when indexing by hand). A new or changed one (a `git pull`) does not run until someone
 * approves it,
 * and from an automatic indexing (`sync`, `serve --sync`) it is never approved. Outside macOS there is no sandbox: it
 * also has to
 * be accepted (`FLOWBRAIN_EXTRACTORS_NO_SANDBOX=1` or `flowbrain extractors approve --without-sandbox`). What does not
 * run leaves a notice and, if an approved version had already run, its last output is used (validated against today's
 * code).
 *
 * ```json
 * {
 *   "symbols":      [{ "file": "src/Orders.go", "name": "OrdersHandler.Create", "type": "method", "line": 20, "end": 41
 * }],
 *   "invocations":  [{ "from": { "file": "…", "symbol": "…" }, "toward": { "file": "…", "symbol": "…" }, "line": 27 },
 *                    { "from": { "file": "src/bus.go", "symbol": "Execute" }, "toward": { "file": "src/create.go",
 * "symbol": "Create.Handle" }, "line": 9, "dispatch": { "by": "0" } },
 *                    { "from": { "file": "src/svc.go", "symbol": "Svc.Create" }, "toward": { "file": "src/bus.go",
 * "symbol": "Execute" }, "line": 14, "binding": [{ "by": "0", "to": ["src/create.go#Create"] }] },
 *                    { "from": { "file": "src/api.cs", "symbol": "Api.Create" }, "toward": { "file": "src/create.cs",
 * "symbol": "CreateHandler.Handle" }, "line": 30, "call": "CreateCommand" }],
 *   "references":   [{ "from": { "file": "src/Orders.go", "symbol": "OrdersHandler.Create" }, "toward": { "file":
 * "src/types.go", "symbol": "OrderStatus" }, "line": 30 }],
 *   "endpoints":    [{ "method": "POST", "path": "/orders", "file": "src/routes.go", "line": 12, "handler": { "file":
 * "src/Orders.go", "symbol": "OrdersHandler.Create" }, "request": { "amount": "number", "note?": "string" }, "response":
 * "Order" }],
 *   "calls":        [{ "file": "src/api.ts", "line": 30, "method": "GET", "path": "/orders/{id}", "base": "API_URL" },
 * { "file": "…", "line": 9, "method": "POST", "path": "/v1/charges", "host": "api.stripe.com", "request": { "amount":
 * "number", "note?": "string" }, "response": { "id": "string" } }],
 *   "screens":      [{ "path": "/orders", "file": "src/routes.tsx", "line": 8, "component": { "file": "…", "symbol":
 * "Orders" } }],
 *   "navigations":  [{ "file": "…", "line": 14, "from": "OrdersPage.goToDetail", "path": "/orders/{id}", "type":
 * "navigate" }],
 *   "events":       [{ "file": "…", "line": 50, "name": "payment.confirmed", "direction": "publishes" }, { "file": "…",
 * "line": 61, "name": "payment.rejected", "constant": "PAYMENT_FAILED", "direction": "consumes" }],
 *   "imports":      [{ "file": "lib/orders_page.dart", "imports": ["lib/api/orders.dart"] }],
 *   "components":   [{ "file": "lib/src/button.dart", "name": "PrimaryButton", "line": 12 }],
 *   "uses":         [{ "file": "lib/orders_page.dart", "line": 40, "package": "acme_ui", "symbol": "PrimaryButton",
 * "from": "OrdersPage.build" }],
 *   "accesses":     [{ "file": "src/repo.go", "line": 33, "table": "orders", "verb": "writes", "columns": ["status",
 * "total"] }],
 *   "effects":      [{ "file": "src/mail.go", "line": 41, "category": "mail", "service": "SMTP", "dependency":
 * "net/smtp", "call": "smtp.SendMail", "env": ["SMTP_HOST"] }],
 *   "schema":       [{ "table": "orders", "file": "src/models.go", "line": 5, "columns": [{ "name": "id", "type":
 * "int", "pk": true }, { "name": "note", "type": "text", "nullable": true }] }],
 *   "wraps":        [{ "name": "RequireAuth", "role": "guard", "file": "src/mw.go", "line": 14, "symbol":
 * "RequireAuth", "path": "/admin/*" }],
 *   "remove":       [{ "type": "call", "file": "src/api.ts", "line": 30 }, { "type": "effect", "file": "src/x.ts",
 * "line": 12 }, { "type": "wraps", "name": "cors" }, { "type": "on_failure", "file": "src/svc.go", "from":
 * "Svc.Create", "line": 31 }, { "type": "screen", "path": "/{path}/config" }, { "type": "endpoint", "method": "GET",
 * "path": "/debug" }]
 * }
 * ```
 *
 * An extractor also corrects what the parser read wrongly: a call on a line replaces those the parser left on
 * that same line (with or without a path), a screen with a path that already exists has its component and wrappers
 * replaced,
 * `schema` replaces the columns a parser read for that table (an ORM FlowBrain does not know, a naming convention
 * of its own), and `remove` deletes what the parser invented (a call, a screen, a navigation, an endpoint, a
 * table access or an event).
 *
 * `effects` are calls to external systems (SDKs, libraries that execute something, third-party APIs): `category` is
 * one of `mail`, `storage`, `payments`, `messaging`, `cache`, `ai`, `external_http` or `library`; `service` the
 * provider (`SMTP`, `AWS S3`, a host). One on a line where the parser left another replaces it (classifies it or
 * corrects it); `remove` with `type: "effect"` deletes what the parser took for an effect and is not.
 *
 * Generic executors (dynamic dispatch): a call on a parameter typed with an interface, an abstract class or
 * a callable with several implementations (`useCase.execute()`, `handler.Handle()`, `mediator.Send()`,
 * `strategy.apply()`)
 * does not go to all of them: it goes to the one each caller passes. The extractor says it with `dispatch` on the
 * executor's invocations
 * to each candidate (`by`: the parameter index, `0`, or a field of it, `0.useCase`; `?` if it cannot be known) and with
 * `binding` on each call to the executor (`to`: the classes it passes, `file#Class`, or a chain with its bases; `of`:
 * what
 * was passed to it in that parameter). The walk follows only the bound candidate; without a binding, it leaves a
 * notice. A
 * parser invocation that opens a dispatch to all is corrected with its `dispatch` or deleted with `remove`
 * (`{ "type": "invocation", "file": "…", "from": "Executor", "toward": "Other.execute", "line": 9 }`).
 *
 * Error path (`on_failure`): an invocation with `"on_failure": true` only happens if something fails (inside a `catch`,
 * `except`, `rescue`, a `.catch(cb)`, an `if err != nil`, a registered error handler): it is not a flow step,
 * the walk and the traceability report it apart, as what the method does if it fails. The parsers mark it on their own
 * (TS/JS and PHP by their tree; Python, Go, Java/Kotlin, C#, Ruby by text, also on the invocations of an extractor
 * that say nothing); `"on_failure": true` marks what they do not recognize (a `Result`/`Either`, a `rescue_from`, an
 * error middleware by convention) and `"on_failure": false` or `remove` with `type: "on_failure"` (`file` of the
 * caller, with `from`, `toward` and `line` optional) returns to the flow what was marked in excess.
 *
 * Wrapper (`wraps`): what runs before or around an endpoint's handler (middleware, guards, interceptors,
 * validation pipes, filters, decorators) is not a flow step: it is the chain that wraps the endpoint. The text reader
 * (`wrappers.ts`) takes it from the registration in the common frameworks of JS/TS, PHP, Python, Java/Kotlin, C#, Go
 * and
 * Ruby; `wraps` declares what it does not see (another language, a dynamic registration, a Phoenix `plug`): `name`,
 * where
 * it is registered (`file`, `line`), `role` (`guard`, `validation`, `log`, `error_handling`, `cors`, `parsing`,
 * `limit`,
 * `security`, `cache`, `transaction`, `middleware`; without it, by the name), `symbol` with its code if it is in the
 * repo, and to
 * which endpoints: `method` and `path` (with `*` at the end, a prefix); without `path`, to all those of the package.
 * `scope`
 * (`global`, `group`, `class`, `path`) orders the chain. `remove` with `type: "wraps"` and `name` (and `method`/`path`
 * optional) removes one the text read in excess.
 *
 * `references` are the types, interfaces, enums, classes or constants a symbol names (in its signature or body),
 * without calling them: with that `risk` follows a change in a type or a constant up to whoever uses it.
 *
 * `components` are the interface components a library (a design system) exports and `uses`, those a
 * file takes from another package (`package` is the name it is published with, that of its manifest); with that the
 * screens
 * are joined to the components they draw, also across repos and across brains. `from` is the symbol that uses it.
 *
 * `handler` on an endpoint says which method serves it when the route is declared elsewhere (`r.GET("/x", h.Create)`):
 * the walk and the trace start there. `from` on a navigation is the symbol that navigates (`Class.method` or function);
 * the path of the screen it navigates from is also accepted. `host` on a call sends it to that system
 * (external or own) instead of resolving it by the path. Only what came from
 * a parser is corrected: what another extractor added is not touched.
 */
export const EXTRACTORS_FOLDER = "extractors";
/**
 * A path declared by an extractor, in the form of the parser's: without query or fragment, `:id` → `{id}`, without
 * trailing slash.
 */
const normalPath = (path: string) => normalizePath(path.replace(/[?#].*$/, ""));

export const EXTRACTORS_REPORT_PATH = (repo: string) => `_build/extractors/${repo}.json`;
/**
 * Hash of each extractor approved on this machine. In `_build/`, which is not versioned: a fresh clone brings no
 * approvals.
 */
export const APPROVED_PATH = "_build/approved-extractors.json";
/**
 * Last output of each approved extractor that ran: it is reused (validated again) while a changed one awaits approval.
 */
const PREVIOUS_OUTPUT_PATH = (repo: string, name: string) => `_build/extractors/${repo}/${name}.output.json`;
/** Variable that accepts running extractors without a sandbox (Linux, Windows, macOS without `sandbox-exec`). */
export const ENV_NO_SANDBOX = "FLOWBRAIN_EXTRACTORS_NO_SANDBOX";

/**
 * How extractors are run in an indexing.
 *
 * - `approve`: whoever indexes has just written or reviewed the extractors (`--approve-extractors`, the
 *   `/flowbrain-study` flow): new or changed ones are approved (their hash is saved) and run.
 * - `automatic`: indexing nobody watches (`sync`, `serve --sync` from the MCP). An unapproved one never runs, even if
 *   `approve` comes: so an extractor that arrives with a `git pull` is not executed on the next query.
 * - `dryRun`: a read-only check (`flowbrain profile test`, dec. 321): with `approve`, new or changed ones run but their
 *   approval is not saved, and no output is kept. The brain's `_build/` is not touched; the coordinator's
 *   `brains apply --approve-extractors` approves them afterwards.
 * - `platform` and `env`: for the tests (by default, those of the process).
 */
export interface ExtractorsOptions {
  approve?: boolean;
  automatic?: boolean;
  dryRun?: boolean;
  /**
   * The reports of the previous indexing, to compare how much each extractor returned. `brains apply` indexes each repo
   * several times in one go: without it, its second pass compared against its own first one and a drop was never seen.
   */
  baseline?: BriefExtractorReport[];
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
}

interface Approval {
  sha256: string;
  /** Running it without a sandbox was accepted (outside macOS). */
  noSandbox?: true;
}
type Approved = Record<string, Approval>;

export const hashExtractor = (content: string | Buffer) => createHash("sha256").update(content).digest("hex");
const keyApproval = (repoId: string, name: string) => `${repoId}/${name}`;

async function readApproved(brainRoot: string): Promise<Approved> {
  // Approvals made before the English rename (`_build/extractores-aprobados.json`) still count; the current file wins.
  const legacy: Approved = await readFile(join(brainRoot, LEGACY_APPROVED_PATH), "utf8").then(
    (t) => {
      const j = JSON.parse(t) as { aprobados?: Record<string, { sha256?: unknown; sinSandbox?: unknown }> };
      const out: Approved = {};
      for (const [k, a] of Object.entries(j.aprobados && typeof j.aprobados === "object" ? j.aprobados : {})) {
        if (a && typeof a.sha256 === "string") out[k] = { sha256: a.sha256, ...(a.sinSandbox === true ? { noSandbox: true as const } : {}) };
      }
      return out;
    },
    () => ({}) as Approved,
  );
  try {
    const j = JSON.parse(await readFile(join(brainRoot, APPROVED_PATH), "utf8")) as { approved?: Approved };
    return { ...legacy, ...(j.approved && typeof j.approved === "object" ? j.approved : {}) };
  } catch {
    return legacy;
  }
}
async function writeApproved(brainRoot: string, approved: Approved): Promise<void> {
  const path = join(brainRoot, APPROVED_PATH);
  await mkdir(dirname(path), { recursive: true });
  const order = Object.fromEntries(Object.keys(approved).sort(cmp).map((k) => [k, approved[k]!]));
  await writeAtomic(path, JSON.stringify({ approved: order }, null, 2) + "\n");
}

const isProgram = (n: string) => !!INTERPRETERS[n.slice(n.lastIndexOf("."))] && !n.startsWith(".") && !n.startsWith("_");

/** A brain extractor and whether its current content is approved on this machine. */
export interface ExtractorStatus {
  repo: string;
  name: string;
  /** Relative to the brain: `extractors/<repo>/<name>`. */
  path: string;
  sha256: string;
  approved: boolean;
  /** It was already approved, but with other content: it changed since the approval. */
  changed: boolean;
  noSandbox: boolean;
  /** Files of its folder it can read and that its approval covers (`sharedFiles`), relative to that folder. */
  shared: string[];
}

/** What lies in an extractor's folder that is not an extractor: the code and data they share. */
export interface SharedFiles {
  /** Relative paths, with `/`, in order. */
  files: string[];
  /** What the sandbox lets read: the files at the top and the subfolders (a symbolic link is never followed). */
  readable: { files: string[]; folders: string[] };
  /** Hash of all of it; null if there is nothing shared. */
  sha256: string | null;
}

/**
 * The files the extractors of a folder share: those whose name starts with `_` (`_lib.mjs`), data, and subfolders
 * (`lib/`). An extractor imports them, so they are part of what it executes: the approval covers them too, and changing one
 * asks for approval again. Python's `__pycache__` is left out because it is never read (see `PYTHONPYCACHEPREFIX` in `run`).
 */
export async function sharedFiles(dir: string): Promise<SharedFiles> {
  const out: SharedFiles = { files: [], readable: { files: [], folders: [] }, sha256: null };
  const h = createHash("sha256");
  const walk = async (rel: string): Promise<void> => {
    for (const e of (await readdir(join(dir, rel), { withFileTypes: true }).catch(() => [])).sort((a, b) => cmp(a.name, b.name))) {
      const path = rel ? `${rel}/${e.name}` : e.name;
      if (e.name === "__pycache__" || e.name === ".DS_Store" || (!rel && isProgram(e.name))) continue;
      if (e.isDirectory()) {
        if (!rel) out.readable.folders.push(path);
        await walk(path);
        continue;
      }
      // A link counts by where it points and what is there: without a sandbox the interpreter does follow it.
      const content = await readFile(join(dir, path)).catch(() => Buffer.alloc(0));
      const link = e.isSymbolicLink() ? await readlink(join(dir, path)).catch(() => "") : "";
      h.update(`${path}\0${link}\0${hashExtractor(content)}\0`);
      out.files.push(path);
      if (!rel && e.isFile()) out.readable.files.push(path);
    }
  };
  await walk("");
  if (out.files.length) out.sha256 = h.digest("hex");
  return out;
}
/** What gets approved: the extractor's content and, if its folder shares anything, that too. Without it, the plain hash of always. */
const hashApproved = (content: Buffer, shared: SharedFiles) => (shared.sha256 ? hashExtractor(`${hashExtractor(content)}\0${shared.sha256}`) : hashExtractor(content));

/** The extractors of a brain (of all its repos, or of `repo`), with their approval status. */
export async function listExtractors(brainRoot: string, repo?: string): Promise<ExtractorStatus[]> {
  const approved = await readApproved(brainRoot);
  const base = join(brainRoot, EXTRACTORS_FOLDER);
  const repos = repo ? [repo] : (await readdir(base, { withFileTypes: true }).catch(() => [])).filter((d) => d.isDirectory()).map((d) => d.name).sort(cmp);
  const out: ExtractorStatus[] = [];
  for (const r of repos) {
    const shared = await sharedFiles(join(base, r));
    for (const name of (await readdir(join(base, r)).catch(() => [] as string[])).filter(isProgram).sort(cmp)) {
      const sha256 = hashApproved(await readFile(join(base, r, name)), shared);
      const a = approved[keyApproval(r, name)];
      out.push({ repo: r, name, path: `${EXTRACTORS_FOLDER}/${r}/${name}`, sha256, approved: a?.sha256 === sha256, changed: !!a && a.sha256 !== sha256, noSandbox: a?.sha256 === sha256 && a.noSandbox === true, shared: shared.files });
    }
  }
  return out;
}

/**
 * Approves the current content of the extractors (all, those of `repo` or one by `path`): saves its sha256 in
 * `_build/approved-extractors.json`. With `noSandbox`, it also accepts running them without a sandbox outside macOS.
 * Returns what was approved.
 */
export async function approveExtractors(brainRoot: string, options: { repo?: string; paths?: string[]; noSandbox?: boolean } = {}): Promise<ExtractorStatus[]> {
  const allExtractors = await listExtractors(brainRoot, options.repo);
  const chosen = options.paths?.length ? allExtractors.filter((e) => options.paths!.some((r) => r === e.path || r === `${e.repo}/${e.name}` || r === e.name)) : allExtractors;
  if (!chosen.length) return [];
  const approved = await readApproved(brainRoot);
  for (const e of chosen) approved[keyApproval(e.repo, e.name)] = { sha256: e.sha256, ...(options.noSandbox || (e.noSandbox && approved[keyApproval(e.repo, e.name)]?.sha256 === e.sha256) ? { noSandbox: true as const } : {}) };
  await writeApproved(brainRoot, approved);
  return chosen.map((e) => ({ ...e, approved: true, changed: false, noSandbox: options.noSandbox === true || e.noSandbox }));
}

const INTERPRETERS: Record<string, string> = { ".mjs": "node", ".js": "node", ".cjs": "node", ".py": "python3", ".sh": "sh", ".rb": "ruby", ".php": "php" };
const TIME_MS = 180_000;
const TYPES = ["symbols", "invocations", "references", "endpoints", "calls", "screens", "navigations", "accesses", "schema", "events", "imports", "components", "uses", "effects", "wraps", "remove"] as const;
type Type = (typeof TYPES)[number];

export interface ExtractorReport {
  extractor: string;
  /**
   * How long it took in this run: in memory only (the report on disk does not save it, so it is not rewritten if
   * nothing changed).
   */
  ms?: number;
  /** It did not run, took too long or did not print a JSON: it contributed nothing. */
  error?: string;
  accepted: Record<Type, number>;
  rejected: number;
  /** The first rejection reasons, to fix the extractor. */
  reasons: string[];
  /** Accesses with `onlyColumns` that found no index access to be added to. */
  omitted?: number;
  /** Total accepted in the previous run, and whether this time it returned considerably less: check. */
  before?: number;
  drop?: true;
  /**
   * It was not executed: `unapproved` (new or changed since it was approved) or `no_sandbox` (outside macOS, without
   * the explicit acceptance). `notice` says how to unblock it. ¶
   */
  blocked?: "unapproved" | "no_sandbox";
  notice?: string;
  /** It did not run or it failed, but the last good output of an approved version was used (validated against today's code). */
  previous?: true;
}

/**
 * macOS: the extractor runs under `sandbox-exec` with a closed profile (`deny default`, see `sandboxProfile`): no
 * network, no writing outside its own temporary directory, no reading the home outside the repo and no launching
 * programs other than its interpreter. On other systems there is no sandbox: it runs (only with explicit acceptance,
 * see `ExtractorsOptions`) with a trimmed environment (no user variables) and the same time cap.
 */
const execute = promisify(execFile);

const hasSandbox = (platform: NodeJS.Platform) => platform === "darwin" && existsSync("/usr/bin/sandbox-exec");
/** Whether on this system extractors run isolated (macOS only, with `sandbox-exec`). */
export const hasSandboxOnThisSystem = () => hasSandbox(process.platform);

/**
 * The real path (without symbolic links): the sandbox compares against it (`/tmp` is `/private/tmp`, `/var` is
 * `/private/var`).
 */
const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};
/** The program `cmd` as PATH finds it (or null). */
function inPath(cmd: string, path: string): string | null {
  for (const d of path.split(":").filter(Boolean)) {
    const p = join(d, cmd);
    try {
      accessSync(p, constants.X_OK);
      return p;
    } catch {
      // sigue buscando
    }
  }
  return null;
}
/** System folders that are read whole: libraries, frameworks, the dyld cache and the installed interpreters. */
const READ_SYSTEM = ["/usr", "/System", "/Library", "/bin", "/sbin", "/opt/homebrew", "/usr/local", "/private/var/db/timezone", "/private/var/db/dyld"];
/** Devices an interpreter opens at startup (entropy, the discarded output). */
const DEVICES = ["/dev/null", "/dev/zero", "/dev/random", "/dev/urandom", "/dev/fd", "/dev/stdin", "/dev/stdout", "/dev/stderr", "/dev/dtracehelper"];
/**
 * What a `.sh` extractor can execute: `/bin/sh` on macOS is a launcher that runs the shell at `/private/var/select/sh`
 * (bash), and a shell script without text tools reads nothing. Only those that read and transform text are allowed;
 * nothing that talks over the network (`curl`, `nc`, `ssh`), compiles or changes permissions. The other interpreters
 * launch nothing but themselves.
 */
const TOOLS_SH = ["bash", "sh", "zsh", "dash", "cat", "grep", "egrep", "fgrep", "sed", "awk", "find", "head", "tail", "wc", "sort", "uniq", "tr", "cut", "xargs", "printf", "echo", "test", "[", "basename", "dirname", "ls", "expr", "paste", "comm", "join", "nl", "rev", "true", "false", "jq", "realpath", "readlink", "env"];
/**
 * Arguments an interpreter needs to start inside the sandbox: the system Ruby, with RubyGems, builds `RbConfig` by
 * running `uname`, `xcode-select` and `xcrun` through a shell; without gems it uses only the standard library.
 */
const ARGS_SANDBOX: Record<string, string[]> = { ruby: ["--disable-gems"] };
/**
 * User secrets that are never read, even if they fall under something allowed (an interpreter installed in the home).
 */
const SECRETS_HOME = [".ssh", ".aws", ".config", ".gnupg", "Library/Keychains", ".netrc", ".npmrc", ".pypirc", ".docker", ".kube", ".git-credentials", ".zsh_history", ".bash_history"];
/**
 * An interpreter installed in a folder of its own (nvm, pyenv, the Python framework): it is read and executed whole.
 */
const ownPrefix = (p: string) => {
  const pre = dirname(dirname(p));
  return READ_SYSTEM.includes(pre) || pre === "/" || pre.split("/").filter(Boolean).length < 3 ? null : pre;
};
const sb = (p: string) => JSON.stringify(p);

/**
 * The macOS sandbox profile an extractor runs with. Closed by default (`deny default`; in SBPL the last matching rule
 * wins, which is why denials go at the end):
 *
 * - reads: the repo being indexed, the extractor itself and what its folder shares (`sharedFiles`), the system folders (`SYSTEM_READ`), the interpreter's folder
 *   and that of `process.execPath` if they are not the system's (`~/.nvm/versions/node/vX`, the Python framework), its
 *   temporary directory and the devices in `DEVICES`; of the rest only the metadata (to resolve paths);
 * - writes: only `/dev/null` (and the output descriptors) and its temporary directory;
 * - executes: only its interpreter (and, for `.sh`, the tools in `SH_TOOLS`), may `fork` and read `sysctl`; no mach
 *   service except those the system needs to resolve users and the time zone;
 * - denies even if something above allows it: the network, the home secrets (`HOME_SECRETS`, also their metadata) and
 *   the real environment files (`.env`, `.env.local`, `.env.production`, `env.prod`…; `.env.example` is read).
 */
export function sandboxProfile(o: { interpreter: string; extractor: string; shared?: { files: string[]; folders: string[] }; repo: string; tmp: string; home?: string; name?: string; execPath?: string }): string {
  const interp = [o.interpreter, real(o.interpreter)];
  const prefixes = [...new Set([...interp, ...(o.execPath ? [real(o.execPath)] : [])].map(ownPrefix).filter((p): p is string => !!p))];
  const reads = [...READ_SYSTEM, ...prefixes, real(o.repo), real(o.tmp)];
  const exec = [...new Set(interp)].map((p) => `(literal ${sb(p)})`);
  // The interpreter may be a launcher that executes its real binary (the framework's `python3.x` executes Python.app).
  for (const p of prefixes.filter((p) => interp.some((i) => i.startsWith(p + "/")))) exec.push(`(subpath ${sb(p)})`);
  if (o.name === "sh") for (const h of TOOLS_SH) for (const d of ["/bin", "/usr/bin", "/opt/homebrew/bin", "/usr/local/bin"]) exec.push(`(literal ${sb(`${d}/${h}`)})`);
  const home = o.home ? real(o.home) : null;
  // What its folder shares (`sharedFiles`), by its place in the real folder and without resolving links: one that points
  // outside stays closed. The folder itself is only listed (Python looks in it for the modules).
  const ownFolder = real(dirname(o.extractor));
  const inOwn = (p: string) => join(ownFolder, basename(p));
  const shared = o.shared?.files.length || o.shared?.folders.length ? [`(literal ${sb(ownFolder)})`, ...o.shared.files.map((p) => `(literal ${sb(inOwn(p))})`), ...o.shared.folders.map((p) => `(subpath ${sb(inOwn(p))})`)].join(" ") : "";
  return [
    "(version 1)",
    "(deny default)",
    "(allow process-fork)",
    "(allow signal (target same-sandbox))",
    "(allow sysctl-read)",
    "(allow process-info* (target self))",
    '(allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo") (global-name "com.apple.system.notification_center") (global-name "com.apple.system.logger"))',
    "(allow file-read-metadata)",
    `(allow file-read* (literal "/") (literal "/private/var/select/sh") ${reads.map((p) => `(subpath ${sb(p)})`).join(" ")} (literal ${sb(real(o.extractor))}) ${shared} ${DEVICES.map((p) => `(subpath ${sb(p)})`).join(" ")})`,
    `(allow file-write* ${DEVICES.map((p) => `(subpath ${sb(p)})`).join(" ")} (subpath ${sb(real(o.tmp))}))`,
    `(allow file-ioctl ${DEVICES.map((p) => `(subpath ${sb(p)})`).join(" ")})`,
    `(allow process-exec ${exec.join(" ")})`,
    "(deny network*)",
    ...(home ? [`(deny file-read* ${SECRETS_HOME.map((s) => `(subpath ${sb(join(home, s))})`).join(" ")})`] : []),
    '(deny file-read-data (regex #"/\\.env$") (regex #"/\\.env\\.(local|prod|production|development|dev|staging|stage|test|qa)(\\.local)?$") (regex #"/env\\.(prod|production|local)$"))',
  ].join("\n");
}

async function run(file: string, repo: SourceRepo, sandbox: boolean, shared: SharedFiles): Promise<string> {
  const ext = file.slice(file.lastIndexOf("."));
  const path = process.env["PATH"] ?? "/usr/bin:/bin";
  const name = INTERPRETERS[ext]!;
  if (!sandbox) {
    // Python never reads nor writes a `__pycache__` next to the extractor: nobody approved what is inside.
    const env = { PATH: path, LANG: "C.UTF-8", FLOWBRAIN_REPO: repo.root, PYTHONDONTWRITEBYTECODE: "1", PYTHONPYCACHEPREFIX: join(tmpdir(), "flowbrain-no-pycache") };
    const { stdout } = await execute(name, [file, repo.root], { cwd: repo.root, env, timeout: TIME_MS, maxBuffer: 256 * 1024 * 1024 });
    return stdout;
  }
  // With a sandbox, the interpreter goes by its absolute path (the profile only allows executing that) and with its own
  // temporary directory.
  const interpreter = inPath(name, path);
  if (!interpreter) throw new Error(`interpreter not found in PATH: ${name} (needed to run ${file.slice(file.lastIndexOf("/") + 1)})`);
  const tmp = await mkdtemp(join(tmpdir(), "flowbrain-extractor-"));
  try {
    const own = dirname(file);
    const profile = sandboxProfile({ interpreter, extractor: file, shared: { files: shared.readable.files.map((f) => join(own, f)), folders: shared.readable.folders.map((f) => join(own, f)) }, repo: repo.root, tmp, home: homedir(), name, execPath: process.execPath });
    const env = { PATH: path, LANG: "C.UTF-8", FLOWBRAIN_REPO: repo.root, TMPDIR: tmp + "/", HOME: tmp, PYTHONDONTWRITEBYTECODE: "1", PYTHONPYCACHEPREFIX: join(tmp, "pycache") };
    const { stdout } = await execute("/usr/bin/sandbox-exec", ["-p", profile, interpreter, ...(ARGS_SANDBOX[name] ?? []), file, repo.root], { cwd: repo.root, env, timeout: TIME_MS, maxBuffer: 256 * 1024 * 1024 });
    return stdout;
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

const isText = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
const isLine = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0;
const list = (v: unknown): Array<Record<string, unknown>> => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : []);
const VERBS: Record<string, "reads_from" | "writes_to"> = { reads: "reads_from", reads_from: "reads_from", read: "reads_from", writes: "writes_to", writes_to: "writes_to", write: "writes_to" };

// ---------- What is cited has to say what the datum claims ----------
/** How many lines after the cited one are looked at (a decorator above the declaration, a call split in two). */
const WINDOW = 2;
/** Without capitals or separators: `order_items`, `orderItems` and `OrderItems` are the same. */
const compact = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
/** Words of a text: identifiers split by camelCase and by separators, in lowercase (`HttpGet` → http, get). */
const words = (t: string) =>
  t
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, "$1 $2")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
const CONSTRUCTORS = new Set(["constructor", "__init__", "init", "new", "initialize", "<init>", "__construct"]);
/** The short name of a symbol (`Class.method` → `method`); in a constructor, also the class's. */
function namesShort(symbol: string): string[] {
  const parts = symbol.split(/::|[.#:/\\]/).filter(Boolean);
  const short = parts[parts.length - 1] ?? symbol;
  return CONSTRUCTORS.has(short.toLowerCase()) && parts.length > 1 ? [short, parts[parts.length - 2]!] : [short];
}
/** Reasonable forms of a table or a model: without schema (`public.x`), without the `tbl_` prefix, in singular. */
function tableShapes(name: string): string[] {
  const base = (name.split(".").pop() ?? name).replace(/^(tbl|tb)_/i, "");
  const c = compact(base);
  const singular = c.endsWith("ies") ? c.slice(0, -3) + "y" : c.endsWith("ses") || c.endsWith("xes") || c.endsWith("ches") || c.endsWith("shes") || c.endsWith("ones") || c.endsWith("res") ? c.slice(0, -2) : c.endsWith("s") ? c.slice(0, -1) : c;
  // `orders` → `order`; `cities` → `citie` and `city`: it is enough that one appears.
  const withoutIs = c.endsWith("es") ? c.slice(0, -2) : c;
  return [...new Set([c, singular, withoutIs].filter((f) => f.length >= 2))];
}
/** Literal segments of a path (without parameters), also split by `.` (tRPC's `/orders.create`). */
const pathLiterals = (path: string) =>
  path
    .split("/")
    .filter((s) => s && !/^[{:<*[$]/.test(s))
    .flatMap((s) => s.split("."))
    .filter((s) => compact(s).length > 0);
/** The text names a token: comparison without capitals or separators. */
const nameOf = (text: string, token: string) => compact(token).length > 0 && compact(text).includes(compact(token));

/** A path built with parameters (`/orders/{id}`, `/orders/:id`, `/[slug]`). */
const BUILT_PATH = /[{:[*$<]/;
/** What navigates when the path is built elsewhere: `navigate(target)`, `router.push(url)`, `<Link to={...}>`. */
const METHODS_NAVIGATION = ["navigate", "navigation", "push", "replace", "go", "redirect", "href", "link", "router", "location"];
const PARAM_PATH = /^(\?|\d+(\.[A-Za-z_$][\w$]*)*)$/;
/** `dispatch` of an extractor invocation: `undefined` if absent, `false` if malformed. */
function dispatchOf(v: unknown, toward: string): Dispatch | undefined | false {
  if (v === undefined) return undefined;
  const d = v as Record<string, unknown> | null;
  if (!d || typeof d !== "object" || !isText(d["by"]) || !PARAM_PATH.test(d["by"])) return false;
  const member = toward.slice(toward.lastIndexOf(".") + 1);
  return { by: d["by"], abstract: isText(d["abstract"]) ? d["abstract"] : member, candidates: 0, call: isText(d["call"]) ? d["call"].slice(0, 80) : `${d["by"]}.${member}` };
}
/**
 * `binding` of an extractor invocation: classes as `file#Class` (or their chain of bases), or the caller's parameter.
 */
function linkOf(v: unknown): Binding[] | undefined | false {
  if (v === undefined) return undefined;
  if (!Array.isArray(v)) return false;
  const out: Binding[] = [];
  for (const l of v as Array<Record<string, unknown>>) {
    if (!l || typeof l !== "object" || !isText(l["by"]) || !PARAM_PATH.test(l["by"]) || l["by"] === "?") return false;
    if (Array.isArray(l["to"])) {
      const a = (l["to"] as unknown[]).map((c) => (typeof c === "string" ? [c] : Array.isArray(c) ? c : null));
      if (!a.length || a.some((c) => !c || !c.length || c.some((k) => !isText(k) || !k.includes("#")))) return false;
      out.push({ by: l["by"], to: a as string[][] });
    } else if (isText(l["of"]) && PARAM_PATH.test(l["of"]) && l["of"] !== "?") out.push({ by: l["by"], of: l["of"] });
    else return false;
  }
  return out.length ? out : undefined;
}

const isOutput = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Lines of an interpreter's error output that only say where, never what: the call stack, the version, the marks. */
const STACK_LINE = /^\s*(at |\^+\s*$|Node\.js v|node:|file:\/\/|[{}]\s*$|(errno|code|syscall|path|requireStack):|from )/;
/**
 * Why an extractor failed, in one line. The last lines of the error output were kept as they came, which in Python is the
 * message and in Node is the internal stack: `Error: boom` was lost.
 */
export function failureCause(e: unknown): string {
  const x = e as { stderr?: string; killed?: boolean; message?: string };
  if (x.killed) return `it took more than ${TIME_MS / 1000} seconds`;
  const lines = (x.stderr ?? "").split(/\r?\n/).filter((l) => l.trim());
  // Python ends with the message (of the last exception, if they are chained); the others say it before the stack.
  const named = lines.filter((l) => /^\s*(Uncaught )?[\w$.]*(Error|Exception|Interrupt)\b.*:|^(PHP )?Fatal error:/.test(l));
  const said = lines.some((l) => l.startsWith("Traceback (most recent call last)")) ? lines.at(-1) : (named[0] ?? lines.find((l) => !STACK_LINE.test(l)));
  // If it said nothing, the process message without the command (which with a sandbox carries the whole profile).
  const message = (x.message ?? String(e)).replace(/^Command failed: [^\n]*\n?/, "").split("\n").slice(0, 3).join(" ").trim();
  return (said?.trim() || (/^\(version 1\)|^\(deny|^\(allow/.test(message) ? "" : message) || "it ended with an error and said nothing").slice(0, 300);
}

/** Runs the extractors of `repoId` and adds to `x` what could be verified. Returns each one's report. */
export async function runExtractors(brainRoot: string, repoId: string, repo: SourceRepo, x: Extraction, options: ExtractorsOptions = {}): Promise<ExtractorReport[]> {
  const dir = join(brainRoot, EXTRACTORS_FOLDER, repoId);
  const programs = (await readdir(dir).catch(() => [] as string[])).filter(isProgram).sort(cmp);
  if (!programs.length) return [];
  const shared = await sharedFiles(dir);
  const env = options.env ?? process.env;
  const sandbox = hasSandbox(options.platform ?? process.platform);
  const acceptsWithoutSandbox = [ENV_NO_SANDBOX, LEGACY_ENV_NO_SANDBOX].some((k) => env[k] === "1" || env[k] === "true");
  const approved = await readApproved(brainRoot);
  const approveCommand = `flowbrain extractors approve${await brainFlag(brainRoot)}`;
  let approvedChanged = false;
  const previousList = (options.baseline ?? (await readExtractorReports(brainRoot))).filter((r) => r.repo === repoId);
  const inRepo = new Set(repo.files);
  const texts = new Map<string, string[]>();
  const textOf = (a: string) => texts.get(a) ?? texts.set(a, readText(join(repo.root, a)).split("\n")).get(a)!;
  const linesOf = (a: string) => textOf(a).length;
  const reports: ExtractorReport[] = [];
  // What came from the parsers: it is the only thing an extractor can correct or remove.
  const ofParser = { calls: new Set(x.calls), screens: new Set(x.screens), navigations: new Set(x.navigations), endpoints: new Set(x.endpoints), tables: new Set(x.tables), events: new Set(x.events ?? []), effects: new Set(x.effects ?? []) };
  /** Fields the parser saw on a line an extractor corrects, so they are not lost when replacing the call. */
  const fieldsPrevious = new Map<string, CallFields>();
  /** Lines some extractor already corrected: the second call on the same line is added to the first. */
  const fixed = new Set<string>();

  for (const name of programs) {
    const inf: ExtractorReport = { extractor: name, ms: 0, accepted: Object.fromEntries(TYPES.map((t) => [t, 0])) as Record<Type, number>, rejected: 0, reasons: [] };
    reports.push(inf);
    const path = `${EXTRACTORS_FOLDER}/${repoId}/${name}`;
    const sha256 = hashApproved(await readFile(join(dir, name)), shared);
    const key = keyApproval(repoId, name);
    // Approval by content: a new or changed one only runs if whoever indexes by hand approves it; never automatically.
    if (approved[key]?.sha256 !== sha256 && options.approve && !options.automatic) {
      approved[key] = { sha256 };
      approvedChanged = true;
    }
    const approval = approved[key]?.sha256 === sha256 ? approved[key] : undefined;
    if (!approval) {
      inf.blocked = "unapproved";
      inf.notice = options.automatic
        ? `extractor new or changed${shared.files.length ? " (it, or a file it shares)" : ""} without approval: ${path}; an automatic reindex (sync, serve --sync) never runs it: approve it with \`${approveCommand}\``
        : `extractor new or changed${shared.files.length ? " (it, or a file it shares)" : ""} without approval: ${path}; approve it with \`${approveCommand}\` (or index with --approve-extractors)`;
    } else if (!sandbox && !acceptsWithoutSandbox && !approval.noSandbox) {
      inf.blocked = "no_sandbox";
      inf.notice = `extractor ${path} did not run: there is no sandbox on this system (only macOS has one) and it would run with network and disk access; accept that with ${ENV_NO_SANDBOX}=1 or \`${approveCommand} --without-sandbox\``;
    }
    const t0 = Date.now();
    // What was already there: the last good output of an approved version, which is validated just the same against
    // today's code. It stands in for an extractor that does not run and for one that fails: neither empties the graph.
    const lastGood = async (): Promise<Record<string, unknown> | null> => {
      const previousFile = (path: string) => readFile(join(brainRoot, path), "utf8").then((t) => (JSON.parse(t) as { output?: Record<string, unknown> }).output, () => undefined);
      const previous = (await previousFile(PREVIOUS_OUTPUT_PATH(repoId, name))) ?? (await previousFile(PREVIOUS_OUTPUT_PATH(repoId, name).replace(/\.output\.json$/, LEGACY_PREVIOUS_OUTPUT_SUFFIX)));
      return isOutput(previous) ? previous : null;
    };
    let output: Record<string, unknown> | null;
    if (inf.blocked) output = await lastGood();
    else {
      try {
        const printed = JSON.parse(await run(join(dir, name), repo, sandbox, shared)) as unknown;
        if (!isOutput(printed)) throw new Error("it did not print a JSON object");
        output = printed;
        if (!options.dryRun) {
          const target = join(brainRoot, PREVIOUS_OUTPUT_PATH(repoId, name));
          await writeAtomic(target, JSON.stringify({ sha256, output })).catch(() => undefined);
        }
      } catch (e) {
        inf.error = failureCause(e);
        // A dry run is for whoever is writing the extractor: it shows what this one does, not what another version did.
        output = options.dryRun ? null : await lastGood();
      }
    }
    if (!output) {
      inf.ms = Date.now() - t0;
      continue;
    }
    if (inf.blocked || inf.error) inf.previous = true;
    inf.ms = Date.now() - t0;
    // Extractors written with the old Spanish protocol keep working: their keys and values are translated here.
    output = legacyOutput(output);
    const reject = (type: Type, d: unknown, reason: string) => {
      inf.rejected++;
      if (inf.reasons.length < 15) inf.reasons.push(`${type}: ${reason} — ${JSON.stringify(d).slice(0, 140)}`);
    };
    /** The datum cites a repo file and a line that exists and is not blank. */
    const quote = (file: unknown, line: unknown): string | null =>
      !isText(file) || !inRepo.has(file)
        ? "the file does not exist in the repo"
        : !isLine(line) || line > linesOf(file)
          ? "the line does not exist in that file"
          : !(textOf(file)[line - 1] ?? "").trim()
            ? `line ${line} is blank: it cannot be the evidence (shifted lines? compute them by reading the code, do not hardcode them)`
            : null;
    /** Only that the file and the line exist: `remove` points at what a parser read, it claims nothing new. */
    const exists = (file: unknown, line: unknown): string | null =>
      !isText(file) || !inRepo.has(file) ? "the file does not exist in the repo" : !isLine(line) || line > linesOf(file) ? "the line does not exist in that file" : null;
    /** The cited text: the line and up to `WINDOW` following ones, without going past `end`. */
    const quoted = (file: string, line: number, end?: number) => textOf(file).slice(line - 1, Math.min(line + WINDOW, end ?? Infinity, linesOf(file))).join("\n");
    /** What is cited says one of the tokens; if not, the rejection reason. */
    const says = (file: string, line: number, tokens: string[], what: string, end?: number): string | null => {
      const t = quoted(file, line, end);
      return tokens.some((k) => nameOf(t, k)) ? null : `line ${line} does not contain ${what} (${[...new Set(tokens)].map((k) => `«${k}»`).join(" or ")}): the citation does not say what it claims (shifted lines?)`;
    };
    /** An endpoint or a call: the path, its last literal segment (in a call, any) or the HTTP method. */
    const saysPath = (file: string, line: number, method: string, path: string, any: boolean, extra: string[] = []): string | null => {
      const t = quoted(file, line);
      const lits = pathLiterals(path);
      const segs = any ? lits : lits.slice(-1);
      if (t.includes(path) || segs.some((k) => nameOf(t, k)) || extra.some((k) => nameOf(t, k)) || words(t).includes(method.toLowerCase())) return null;
      return `line ${line} does not contain the route ${path} (${segs.length ? segs.map((k) => `«${k}»`).join(", ") + " or " : ""}the method ${method.toUpperCase()}): the citation does not say what it claims (shifted lines?)`;
    };
    /** Where the smallest symbol containing the line ends (if its range is known): the citation does not go past it. */
    const endOf = (file: string, line: number): number | undefined => {
      const ends = (x.files.find((f) => f.path === file)?.symbols ?? []).filter((s) => s.end !== undefined && s.line <= line && line <= s.end).map((s) => s.end!);
      return ends.length ? Math.min(...ends) : undefined;
    };
    /**
     * A screen or a navigation: the whole path, its last literal segment or, if given, other names (the screen's
     * component; the navigation method when the path is built with parameters). ¶
     */
    const saysTarget = (file: string, line: number, path: string, names: string[], methods: string[], what: string): string | null => {
      const t = quoted(file, line, endOf(file, line));
      const segs = pathLiterals(path).slice(-1);
      // Navigation methods are whole words (`go` is not valid inside `category`); the rest, as elsewhere.
      if (t.includes(path) || [...segs, ...names].some((k) => nameOf(t, k)) || methods.some((k) => words(t).includes(k))) return null;
      const options = [...segs, ...names, ...(methods.length ? ["a navigation method"] : [])].map((k) => `«${k}»`);
      return `line ${line} does not contain ${what} ${path}${options.length ? ` (${options.join(" or ")})` : ""}: the citation does not say what it claims (shifted lines?)`;
    };
    /** A line of some repo file names both the constant and the event (the constant's declaration). */
    const constantNames = (constant: string, name: string) => [...inRepo].some((a) => textOf(a).some((l) => l.includes(constant) && l.includes(name)));
    const fileOf = (path: string) => {
      let a = x.files.find((f) => f.path === path);
      if (!a) {
        a = { language: path.slice(path.lastIndexOf(".") + 1), path, symbols: [] };
        x.files.push(a);
      }
      return a;
    };
    const symbol = (path: unknown, sName: unknown) => (isText(path) && isText(sName) ? x.files.find((f) => f.path === path)?.symbols.find((s) => s.name === sName) : undefined);

    for (const d of list(output["symbols"])) {
      const m =
        quote(d["file"], d["line"]) ??
        (!isText(d["name"])
          ? "the name is missing"
          : d["end"] !== undefined && (!isLine(d["end"]) || d["end"] < (d["line"] as number) || d["end"] > linesOf(d["file"] as string))
            ? "`end` is not a valid line"
            : says(d["file"] as string, d["line"] as number, namesShort(d["name"]), "the symbol name", d["end"] as number | undefined));
      if (m) {
        reject("symbols", d, m);
        continue;
      }
      const a = fileOf(d["file"] as string);
      const already = a.symbols.find((s) => s.name === d["name"]);
      // If the parser already had it without a range, the extractor completes it.
      if (already) {
        if (already.end === undefined && d["end"] !== undefined) already.end = d["end"] as number;
      } else a.symbols.push({ line: d["line"] as number, name: d["name"] as string, type: isText(d["type"]) ? d["type"] : "function", ...(d["end"] !== undefined ? { end: d["end"] as number } : {}) });
      a.symbols.sort((p, q) => p.line - q.line);
      inf.accepted.symbols++;
    }
    for (const d of list(output["invocations"])) {
      const source = d["from"] as Record<string, unknown> | undefined, a = d["toward"] as Record<string, unknown> | undefined;
      const s = symbol(source?.["file"], source?.["symbol"]);
      // What is written on the line, if it does not name the target (a mediator by message type, a bus).
      const written = [d["call"], (d["dispatch"] as Record<string, unknown> | undefined)?.["call"]].filter(isText).flatMap((k) => namesShort(k.replace(/\(.*$/, "")));
      const m = !s
        ? "the symbol `from` does not exist (declare it in `symbols`)"
        : !symbol(a?.["file"], a?.["symbol"])
          ? "the symbol `toward` does not exist (declare it in `symbols`)"
          : !isLine(d["line"]) || d["line"] < s.line || d["line"] > (s.end ?? s.line)
            ? "the line is not inside the calling symbol"
            : (quote(source!["file"], d["line"]) ??
              says(source!["file"] as string, d["line"] as number, [...namesShort(a!["symbol"] as string), ...written], "what is called", s.end ?? s.line));
      if (m) {
        reject("invocations", d, m);
        continue;
      }
      const after = dispatchOf(d["dispatch"], a!["symbol"] as string), link = linkOf(d["binding"]);
      if (after === false || link === false) {
        reject("invocations", d, after === false ? "`dispatch` must be { by: \"0\" | \"0.field\" | \"?\", call?, abstract? }" : "`binding` must be [{ by, to: [\"file#Class\" | [\"file#Class\", \"file#Base\"]] } | { by, of }]");
        continue;
      }
      if (d["on_failure"] !== undefined && typeof d["on_failure"] !== "boolean") {
        reject("invocations", d, "`on_failure` must be true (the call only happens if something fails) or false");
        continue;
      }
      const sf = d["on_failure"] as boolean | undefined;
      const arc = fileOf(source!["file"] as string);
      const already = (arc.invokes ?? []).find((i) => i.from === source!["symbol"] && i.file === a!["file"] && i.symbol === a!["symbol"] && (!(after || sf !== undefined) || i.line === d["line"]));
      // What the extractor says about the dispatch, the binding or the error path corrects what the parser read in that
      // call.
      if (already) {
        if (link) already.binding = link;
        if (after) already.dispatch = after;
        if (sf !== undefined) already.onFailure = sf;
      } else (arc.invokes ??= []).push({ from: source!["symbol"] as string, file: a!["file"] as string, symbol: a!["symbol"] as string, line: d["line"] as number, ...(after ? { dispatch: after } : {}), ...(link ? { binding: link } : {}), ...(sf !== undefined ? { onFailure: sf } : {}), extractor: true });
      if (arc.unresolved) arc.unresolved = arc.unresolved.filter((r) => !(r.from === source!["symbol"] && r.line === d["line"]));
      inf.accepted.invocations++;
    }
    // `candidates` of a dispatch: how many invocations share that call (same caller, line and parameter).
    for (const arc of x.files) {
      for (const i of arc.invokes ?? []) {
        if (!i.dispatch) continue;
        const n = arc.invokes!.filter((j) => j.from === i.from && j.line === i.line && j.dispatch?.by === i.dispatch!.by).length;
        i.dispatch.candidates = Math.max(i.dispatch.candidates, n);
      }
    }
    for (const d of list(output["references"])) {
      const source = d["from"] as Record<string, unknown> | undefined, a = d["toward"] as Record<string, unknown> | undefined;
      const s = symbol(source?.["file"], source?.["symbol"]);
      const m = !s
        ? "the symbol `from` does not exist (declare it in `symbols`)"
        : !symbol(a?.["file"], a?.["symbol"])
          ? "the symbol `toward` does not exist (declare it in `symbols`)"
          : !isLine(d["line"]) || d["line"] < s.line || d["line"] > (s.end ?? s.line)
            ? "the line is not inside the naming symbol"
            : (quote(source!["file"], d["line"]) ?? says(source!["file"] as string, d["line"] as number, namesShort(a!["symbol"] as string), "what it names", s.end ?? s.line));
      if (m) {
        reject("references", d, m);
        continue;
      }
      const arc = fileOf(source!["file"] as string);
      if (!(arc.references ?? []).some((i) => i.from === source!["symbol"] && i.file === a!["file"] && i.symbol === a!["symbol"])) {
        (arc.references ??= []).push({ from: source!["symbol"] as string, file: a!["file"] as string, symbol: a!["symbol"] as string, line: d["line"] as number });
        arc.references.sort((p, q) => p.line - q.line || cmp(p.from, q.from) || cmp(p.symbol, q.symbol));
      }
      inf.accepted.references++;
    }
    for (const d of list(output["endpoints"])) {
      const h = d["handler"] as Record<string, unknown> | null | undefined;
      const sh = h ? symbol(h["file"], h["symbol"]) : undefined;
      const m =
        quote(d["file"], d["line"]) ??
        (!isText(d["method"]) || !isText(d["path"]) || !d["path"].startsWith("/")
          ? "`method` or `path` is missing (it must start with /)"
          : h && !sh
            ? "the `handler` symbol does not exist (declare it in `symbols`)"
            : saysPath(d["file"] as string, d["line"] as number, d["method"], d["path"], false, h ? namesShort(h["symbol"] as string) : []));
      if (m) {
        reject("endpoints", d, m);
        continue;
      }
      // With `handler`, the endpoint's evidence moves to the method that serves it (as the parsers do): the walk and
      // the trace start from there. The package remains that of the route declaration.
      const where = sh ? { file: h!["file"] as string, line: sh.line, declared: { file: d["file"] as string, line: d["line"] as number } } : { file: d["file"] as string, line: d["line"] as number };
      const pkgE = packageOf(repo, d["file"] as string);
      // What it receives and returns: the name of a type, or its fields (`{ "amount": "number", "note?": "string" }`).
      const side = (k: "request" | "response" | "query"): string | null => {
        const v = d[k];
        if (isText(v)) return v;
        if (!v || typeof v !== "object" || Array.isArray(v) || !Object.values(v).every(isText)) return null;
        const name = `${(d["method"] as string).toUpperCase()} ${normalPath(d["path"] as string)}:${k}`;
        (x.shapes[pkgE] ??= {})[name] = v as Shape;
        return name;
      };
      const query = side("query");
      const e = { package: pkgE, method: (d["method"] as string).toUpperCase(), path: normalPath(d["path"] as string), request: side("request"), response: side("response"), ...(query ? { query } : {}), ...where, origin: "extractor" as const };
      const already = x.endpoints.find((y) => y.package === e.package && y.method === e.method && y.path === e.path);
      // If the parser already had it, the extractor corrects where it is served. The evidence becomes the one the
      // extractor says: the endpoint keeps its origin.
      if (already && sh && ofParser.endpoints.has(already)) x.endpoints[x.endpoints.indexOf(already)] = { ...already, ...where, origin: "extractor" };
      else if (!already) x.endpoints.push(e);
      const kept = already && x.endpoints.find((y) => y.package === e.package && y.method === e.method && y.path === e.path);
      if (kept) for (const k of ["request", "response", "query"] as const) if (e[k]) kept[k] = e[k]!;
      inf.accepted.endpoints++;
    }
    for (const d of list(output["calls"])) {
      const m =
        quote(d["file"], d["line"]) ??
        (!isText(d["method"]) || !isText(d["path"]) || !d["path"].startsWith("/")
          ? "`method` or `path` is missing (it must start with /)"
          : saysPath(d["file"] as string, d["line"] as number, d["method"], d["path"], true, [d["base"], d["host"]].filter(isText)));
      if (m) {
        reject("calls", d, m);
        continue;
      }
      const l = { file: d["file"] as string, line: d["line"] as number, method: (d["method"] as string).toUpperCase(), path: normalPath(d["path"] as string) };
      const base = isText(d["base"]) ? d["base"] : null;
      const host = isText(d["host"]) ? (d["host"] as string).replace(/^[a-z]+:\/\//i, "").replace(/^[^/]*@/, "").replace(/[/:?#].*$/, "").toLowerCase() : null;
      // Replaces those the parser left on that line, with or without a path: the extractor read it better. What the
      // parser knew about its fields (body, query, response) is kept if the extractor says nothing else.
      const key = `${l.file}#${l.line}`;
      // With several on the line, only the fields of the one that goes to the same place.
      const end = (method: string, path: string | null) => `${method} ${(path ?? "").split("/").pop()}`;
      if (!fixed.has(key)) {
        const there = x.calls.filter((y) => ofParser.calls.has(y) && y.file === l.file && y.line === l.line);
        for (const y of there) if (y.fields) fieldsPrevious.set(there.length > 1 ? `${key} ${end(y.method, y.url.path)}` : key, y.fields);
      }
      const previous = fieldsPrevious.get(key) ?? fieldsPrevious.get(`${key} ${end(l.method, l.path)}`);
      if (!fixed.has(key)) {
        fixed.add(key);
        x.calls = x.calls.filter((y) => !(ofParser.calls.has(y) && y.file === l.file && y.line === l.line));
      }
      const own: CallFields = {};
      for (const k of ["sends", "query", "expects"] as const) {
        const f = d[k];
        if (f && typeof f === "object" && !Array.isArray(f) && Object.values(f).every(isText)) own[k] = { type: isText(d[`${k}Type`]) ? (d[`${k}Type`] as string) : "declarado por extractor", shape: f as Shape };
      }
      const fields = { ...previous, ...own };
      if (!x.calls.some((y) => y.file === l.file && y.line === l.line && y.method === l.method && y.url.path === l.path)) {
        x.calls.push({ package: packageOf(repo, l.file), ...l, extractor: true, url: host ? { base: "literal", host, path: l.path, text: `https://${host}${l.path}` } : { base: base ? "dynamic" : "relative", host: null, path: l.path, text: base ? `\${${base}}${l.path}` : l.path }, data: null, ...(Object.keys(fields).length ? { fields } : {}) });
      }
      inf.accepted.calls++;
    }
    for (const d of list(output["screens"])) {
      const c = d["component"] as Record<string, unknown> | null | undefined;
      const m =
        quote(d["file"], d["line"]) ??
        (!isText(d["path"]) || !d["path"].startsWith("/")
          ? "`path` is missing (it must start with /)"
          : c && !symbol(c["file"], c["symbol"])
            ? "the `component` symbol does not exist (declare it in `symbols`)"
            : saysTarget(d["file"] as string, d["line"] as number, d["path"], c ? namesShort(c["symbol"] as string) : [], [], "the screen"));
      if (m) {
        reject("screens", d, m);
        continue;
      }
      const pkg = packageOf(repo, d["file"] as string);
      const wrapped = list(d["wrappedIn"]).filter((e) => symbol(e["file"], e["symbol"])).map((e) => ({ file: e["file"] as string, symbol: e["symbol"] as string }));
      const fresh = { package: pkg, path: d["path"] as string, file: d["file"] as string, line: d["line"] as number, component: c ? { file: c["file"] as string, symbol: c["symbol"] as string } : null, wrappedIn: wrapped };
      const already = x.screens.find((y) => y.package === pkg && y.path === d["path"]);
      // If the parser already had it, the extractor corrects its component and wrappers (a layout taken for the page).
      if (already && ofParser.screens.has(already)) x.screens[x.screens.indexOf(already)] = fresh;
      else if (!already) x.screens.push(fresh);
      inf.accepted.screens++;
    }
    for (const d of list(output["navigations"])) {
      const type = d["type"] === "link" || d["type"] === "redirect" ? d["type"] : "navigate";
      const m =
        quote(d["file"], d["line"]) ??
        (!isText(d["path"]) ? "`path` is missing" : saysTarget(d["file"] as string, d["line"] as number, d["path"], [], BUILT_PATH.test(d["path"]) || !pathLiterals(d["path"]).length ? METHODS_NAVIGATION : [], "the route"));
      if (m) {
        reject("navigations", d, m);
        continue;
      }
      // `from` is the symbol that navigates. If a path comes (`/orders`), it is the screen it navigates from: its
      // component is used; if there is no screen with that path, the navigation stays at file level.
      let fromCommit = isText(d["from"]) ? (d["from"] as string) : null;
      if (fromCommit?.startsWith("/")) {
        const p = x.screens.find((y) => y.path === fromCommit && y.component?.file === d["file"]) ?? x.screens.find((y) => y.path === fromCommit && y.component);
        fromCommit = p?.component && p.component.file === d["file"] ? p.component.symbol : null;
      }
      x.navigations.push({ package: packageOf(repo, d["file"] as string), file: d["file"] as string, line: d["line"] as number, from: fromCommit, path: d["path"] as string, type });
      inf.accepted.navigations++;
    }
    for (const d of list(output["accesses"])) {
      const verb = VERBS[String(d["verb"] ?? d["op"] ?? "")];
      const modelsOf = (t: string) => x.models.filter((mo) => mo.table === t || mo.name === t).flatMap((mo) => [mo.name, ...(mo.table ? [mo.table] : [])]);
      const already = x.tables.find((y) => y.file === d["file"] && y.line === d["line"] && y.verb === verb && (y.model === d["table"] || x.models.some((mo) => mo.name === y.model && mo.table === d["table"])));
      const m =
        quote(d["file"], d["line"]) ??
        (!isText(d["table"])
          ? "`table` is missing"
          : !verb
            ? "`verb` must be `reads` or `writes`"
            // An access the parser already read needs no proof of its table: one joined by an `include` is named lines below.
            : already ? null : says(d["file"] as string, d["line"] as number, [d["table"], ...modelsOf(d["table"])].flatMap(tableShapes), "the table or its model"));
      if (m || !verb) {
        reject("accesses", d, m ?? "invalid verb");
        continue;
      }
      const pkg = packageOf(repo, d["file"] as string), table = d["table"] as string;
      const columns = Array.isArray(d["columns"]) ? [...new Set(d["columns"].filter(isText))].sort(cmp) : [];
      // If the parser already saw that access, the extractor adds the columns.
      if (already) {
        if (columns.length) already.columns = [...new Set([...(already.columns ?? []), ...columns])].sort(cmp);
      } else if (d["onlyColumns"] === true) {
        // The extractor only wanted to complete an access that was already in the index: without it, it creates
        // nothing.
        inf.omitted = (inf.omitted ?? 0) + 1;
        continue;
      } else {
        if (!x.models.some((mo) => mo.name === table)) x.models.push({ package: pkg, name: table, table, file: d["file"] as string, line: d["line"] as number });
        x.tables.push({ package: pkg, file: d["file"] as string, line: d["line"] as number, model: table, verb, ...(columns.length ? { columns } : {}), extractor: true });
      }
      inf.accepted.accesses++;
    }
    for (const d of list(output["events"])) {
      const dir = d["direction"] === "publishes" || d["direction"] === "consumes" ? (d["direction"] as "publishes" | "consumes") : null;
      const constant = isText(d["constant"]) ? d["constant"] : null;
      const m =
        quote(d["file"], d["line"]) ??
        (!isText(d["name"])
          ? "`name` is missing (the event key, topic or queue)"
          : !dir
            ? "`direction` must be `publishes` or `consumes`"
            : constant && !constantNames(constant, d["name"])
              ? `no line in the repo declares the constant «${constant}» with the event «${d["name"]}»`
              : says(d["file"] as string, d["line"] as number, [d["name"], ...(constant ? [constant] : [])], "the event", endOf(d["file"] as string, d["line"] as number)));
      if (m || !dir) {
        reject("events", d, m ?? "invalid direction");
        continue;
      }
      const e = { package: packageOf(repo, d["file"] as string), file: d["file"] as string, line: d["line"] as number, name: d["name"] as string, direction: dir, extractor: true as const };
      if (!(x.events ?? []).some((y) => y.file === e.file && y.line === e.line && y.name === e.name && y.direction === e.direction)) (x.events ??= []).push(e);
      inf.accepted.events++;
    }
    for (const d of list(output["imports"])) {
      const targets = Array.isArray(d["imports"]) ? (d["imports"] as unknown[]).filter(isText) : [];
      const m = !isText(d["file"]) || !inRepo.has(d["file"]) ? "the file does not exist in the repo" : !targets.length ? "`imports` is missing (list of repo files)" : targets.find((a) => !inRepo.has(a)) ? `does not exist in the repo: ${targets.find((a) => !inRepo.has(a))}` : null;
      if (m) {
        reject("imports", d, m);
        continue;
      }
      const a = fileOf(d["file"] as string);
      a.imports = [...new Set([...(a.imports ?? []), ...targets])].sort(cmp);
      inf.accepted.imports++;
    }
    // What is cited has to be written on that line: the name of the component or of the imported symbol.
    const namesIn = (file: string, line: number, name: string) => (readText(join(repo.root, file)).split("\n")[line - 1] ?? "").includes(name);
    for (const d of list(output["components"])) {
      const m = quote(d["file"], d["line"]) ?? (!isText(d["name"]) ? "`name` is missing" : !namesIn(d["file"] as string, d["line"] as number, d["name"] as string) ? "the name does not appear on that line" : null);
      if (m) {
        reject("components", d, m);
        continue;
      }
      const a = fileOf(d["file"] as string);
      if (!(a.components ??= []).some((c) => c.name === d["name"])) a.components.push({ name: d["name"] as string, line: d["line"] as number });
      a.components.sort((p, q) => p.line - q.line || cmp(p.name, q.name));
      inf.accepted.components++;
    }
    for (const d of list(output["uses"])) {
      const fromCommit = d["from"] === undefined || d["from"] === null ? null : d["from"];
      const m =
        quote(d["file"], d["line"]) ??
        (!isText(d["package"]) || !isText(d["symbol"])
          ? "`package` or `symbol` is missing"
          : !namesIn(d["file"] as string, d["line"] as number, d["symbol"] as string)
            ? "the symbol does not appear on that line"
            : fromCommit !== null && !symbol(d["file"], fromCommit)
              ? "the symbol `from` does not exist (declare it in `symbols`)"
              : null);
      if (m) {
        reject("uses", d, m);
        continue;
      }
      const a = fileOf(d["file"] as string);
      const u = { from: fromCommit as string | null, package: d["package"] as string, symbol: d["symbol"] as string, line: d["line"] as number };
      if (!(a.usesPackages ??= []).some((y) => y.from === u.from && y.package === u.package && y.symbol === u.symbol)) a.usesPackages.push(u);
      inf.accepted.uses++;
    }
    for (const d of list(output["effects"])) {
      const category = (EFFECT_CATEGORIES as readonly string[]).includes(String(d["category"])) ? (d["category"] as EffectCategory) : null;
      // What is called (`smtp.SendMail` or `SendMail`), the dependency (`net/smtp` or `smtp`) or the host; with none,
      // the service.
      const eCall = isText(d["call"]) ? d["call"].replace(/\(.*$/s, "") : null, dep = isText(d["dependency"]) ? d["dependency"] : null;
      const eNames = [...(eCall ? [eCall, ...namesShort(eCall)] : []), ...(dep ? [dep, dep.split("/").pop()!] : []), ...(isText(d["host"]) ? [d["host"]] : [])];
      const m =
        quote(d["file"], d["line"]) ??
        (!category
          ? `\`category\` must be ${EFFECT_CATEGORIES.join(", ")}`
          : !isText(d["service"])
            ? "`service` is missing (the provider: SMTP, AWS S3, a host)"
            : says(d["file"] as string, d["line"] as number, eNames.length ? eNames : [d["service"]], "what is called or the dependency", endOf(d["file"] as string, d["line"] as number)));
      if (m || !category) {
        reject("effects", d, m ?? "invalid category");
        continue;
      }
      const file = d["file"] as string, line = d["line"] as number;
      const host = isText(d["host"]) ? (d["host"] as string).replace(/^[a-z]+:\/\//i, "").replace(/^[^/]*@/, "").replace(/[/:?#].*$/, "").toLowerCase() : undefined;
      const env = Array.isArray(d["env"]) ? [...new Set((d["env"] as unknown[]).filter(isText))].sort(cmp) : [];
      // Replaces what the parser saw on that line: the extractor classified or corrected it.
      x.effects = (x.effects ?? []).filter((y) => !(ofParser.effects.has(y) && y.file === file && y.line === line));
      x.effects.push({ package: packageOf(repo, file), file, line, category, service: d["service"] as string, dependency: isText(d["dependency"]) ? (d["dependency"] as string) : host ? "http" : (d["service"] as string), call: isText(d["call"]) ? (d["call"] as string).slice(0, 120) : (d["service"] as string), ...(host ? { host } : {}), ...(env.length ? { env } : {}), classified: true, extractor: true });
      inf.accepted.effects++;
    }
    for (const d of list(output["remove"])) {
      const type = d["type"];
      const matches = (y: { file: string; line: number; path?: string | null }) =>
        (d["file"] === undefined || y.file === d["file"]) && (d["line"] === undefined || y.line === d["line"]) && (d["path"] === undefined || y.path === d["path"]);
      const method = (v: string) => d["method"] === undefined || v === String(d["method"]).toUpperCase();
      const REMOVABLE = ["call", "screen", "navigation", "endpoint", "access", "event", "invocation", "effect", "on_failure", "wraps"];
      // A wrapper the text read that does not run (commented out by configuration, a `.use` that is not middleware): it
      // is removed by `name`, on all paths or on those of `method`/`path`. It is applied after reading them.
      if (type === "wraps") {
        if (!isText(d["name"]) || (d["path"] !== undefined && (!isText(d["path"]) || !d["path"].startsWith("/")))) reject("remove", d, "a wrapper is removed by `name` (with optional `method` and `path`)");
        else {
          (x.extractorWrappers ??= { add: [], remove: [] }).remove.push({ name: d["name"] as string, ...(isText(d["method"]) ? { method: (d["method"] as string).toUpperCase() } : {}), ...(isText(d["path"]) ? { path: d["path"] as string } : {}) });
          inf.accepted.remove++;
        }
        continue;
      }
      const m = !REMOVABLE.includes(String(type))
        ? `\`type\` must be ${REMOVABLE.map((q) => `\`${q}\``).join(", ")}`
        : d["file"] === undefined && d["path"] === undefined && d["table"] === undefined && d["name"] === undefined
          ? "`file` (with `line`), `path`, `table` or `name` is missing: nothing is removed blindly"
          : d["file"] !== undefined
            ? exists(d["file"], d["line"] ?? 1)
            : null;
      if (m) {
        reject("remove", d, m);
        continue;
      }
      const invocations = () => x.files.reduce((n, a) => n + (a.invokes?.length ?? 0), 0);
      const total = () => x.calls.length + x.screens.length + x.navigations.length + x.endpoints.length + x.tables.length + (x.events?.length ?? 0) + (x.effects?.length ?? 0) + invocations();
      const before = total();
      if (type === "call") x.calls = x.calls.filter((y) => !(ofParser.calls.has(y) && matches({ file: y.file, line: y.line, path: y.url.path }) && method(y.method)));
      if (type === "screen") x.screens = x.screens.filter((y) => !(ofParser.screens.has(y) && matches(y)));
      if (type === "navigation") x.navigations = x.navigations.filter((y) => !(ofParser.navigations.has(y) && matches(y)));
      if (type === "endpoint") x.endpoints = x.endpoints.filter((y) => !(ofParser.endpoints.has(y) && matches(y) && method(y.method)));
      if (type === "access")
        x.tables = x.tables.filter((y) => {
          const outside = ofParser.tables.has(y) && matches(y) && (d["table"] === undefined || y.model === d["table"] || x.models.some((mo) => mo.name === y.model && mo.table === d["table"]));
          // What was removed is not added back by the learned accesses.
          if (outside) (x.removedAccesses ??= []).push({ file: y.file, line: y.line });
          return !outside;
        });
      // An invocation the parser resolved wrongly (a dynamic dispatch open to all implementations): `file` is the
      // caller's, with `from` (its symbol), `toward` (`Class.method`) and `line` optional.
      if (type === "invocation") {
        const arc = x.files.find((f) => f.path === d["file"]);
        if (arc?.invokes)
          arc.invokes = arc.invokes.filter(
            (i) => !((d["line"] === undefined || i.line === d["line"]) && (d["from"] === undefined || i.from === d["from"]) && (d["toward"] === undefined || i.symbol === d["toward"])),
          );
      }
      if (type === "effect" && x.effects) x.effects = x.effects.filter((y) => !(ofParser.effects.has(y) && matches(y)));
      // A call the parser took for an error path that belongs to the flow: it becomes a step again (`onFailure: false`
      // also wins over the text reading of languages without a tree).
      let unmarked = 0;
      if (type === "on_failure") {
        for (const i of x.files.find((f) => f.path === d["file"])?.invokes ?? []) {
          // In languages read by text the mark arrives later: it is left stated that it does not apply.
          if ((d["line"] === undefined || i.line === d["line"]) && (d["from"] === undefined || i.from === d["from"]) && (d["toward"] === undefined || i.symbol === d["toward"])) {
            unmarked++;
            i.onFailure = false;
          }
        }
        if (!unmarked) {
          reject("remove", d, "no invocation matches (the caller's `file`, with `from`, `toward` and `line`)");
          continue;
        }
      }
      if (type === "event" && x.events) x.events = x.events.filter((y) => !(ofParser.events.has(y) && matches(y) && (d["name"] === undefined || y.name === d["name"])));
      if (total() === before && !unmarked) reject("remove", d, "it matches nothing a parser has read");
      else inf.accepted.remove++;
    }
    for (const d of list(output["wraps"])) {
      const role = d["role"] === undefined ? undefined : String(d["role"]);
      const scope = d["scope"] === undefined ? undefined : String(d["scope"]);
      const m =
        quote(d["file"], d["line"]) ??
        (!isText(d["name"])
          ? "`name` is missing"
          : role !== undefined && !(WRAPPER_ROLES as readonly string[]).includes(role)
            ? `\`role\` must be ${WRAPPER_ROLES.join(", ")}`
            : scope !== undefined && !(WRAPPER_SCOPES as readonly string[]).includes(scope)
              ? `\`scope\` must be ${WRAPPER_SCOPES.join(", ")}`
              : d["path"] !== undefined && (!isText(d["path"]) || !d["path"].startsWith("/"))
                ? "`path` must start with / (with * at the end for a prefix)"
                : d["symbol"] !== undefined && !symbol(d["file"], d["symbol"])
                  ? "the `symbol` does not exist in that file (declare it in `symbols`)"
                  : says(d["file"] as string, d["line"] as number, [...namesShort(d["name"]), ...(isText(d["symbol"]) ? namesShort(d["symbol"]) : [])], "the wrapper"));
      if (m) {
        reject("wraps", d, m);
        continue;
      }
      (x.extractorWrappers ??= { add: [], remove: [] }).add.push({
        name: d["name"] as string,
        file: d["file"] as string,
        line: d["line"] as number,
        ...(role ? { role: role as WrapperRole } : {}),
        ...(scope ? { scope: scope as WrapperScope } : {}),
        ...(isText(d["symbol"]) ? { symbol: `${d["file"] as string}#${d["symbol"]}` } : {}),
        ...(isText(d["method"]) ? { method: (d["method"] as string).toUpperCase() } : {}),
        ...(isText(d["path"]) ? { path: d["path"] as string } : {}),
      });
      inf.accepted.wraps++;
    }
    for (const d of list(output["schema"])) {
      const cols = Array.isArray(d["columns"]) ? (d["columns"] as unknown[]).filter((c): c is Record<string, unknown> => !!c && typeof c === "object" && isText((c as Record<string, unknown>)["name"])) : [];
      const m = quote(d["file"], d["line"]) ?? (!isText(d["table"]) ? "`table` is missing" : !cols.length ? "`columns` with `name` are missing" : null);
      if (m) {
        reject("schema", d, m);
        continue;
      }
      // The table or some of its columns has to appear in the cited file.
      const text = readText(join(repo.root, d["file"] as string)).toLowerCase();
      if (![d["table"] as string, ...cols.map((c) => c["name"] as string)].some((n) => text.includes(n.toLowerCase()))) {
        reject("schema", d, "neither the table nor its columns appear in that file");
        continue;
      }
      const table = d["table"] as string;
      x.schema = [
        {
          package: packageOf(repo, d["file"] as string),
          table,
          file: d["file"] as string,
          line: d["line"] as number,
          columns: cols.map((c) => ({ name: c["name"] as string, type: isText(c["type"]) ? c["type"] : "?", nullable: c["nullable"] === true, pk: c["pk"] === true })),
          fks: [],
        },
        ...(x.schema ?? []).filter((t) => t.table !== table),
      ];
      inf.accepted.schema++;
    }
    for (const k of Object.keys(output)) if (!(TYPES as readonly string[]).includes(k)) reject("symbols", k, `unknown section: ${k}`);

    const total = TYPES.reduce((n, t) => n + inf.accepted[t], 0);
    const previousEntry = previousList.find((p) => p.extractor === name);
    // A run that failed with nothing to stand in for it left no number to compare with.
    if (previousEntry && (!previousEntry.error || previousEntry.previous)) {
      inf.before = TYPES.reduce((n, t) => n + (previousEntry.accepted?.[t] ?? 0), 0);
      // It returned considerably less than last time: the code changed and the extractor went stale.
      if (total === 0 ? inf.before > 0 : inf.before >= 10 && total < inf.before * 0.7) inf.drop = true;
    }
  }
  if (approvedChanged && !options.dryRun) await writeApproved(brainRoot, approved);
  x.files.sort((a, b) => cmp(a.path, b.path));
  for (const a of x.files) if (a.unresolved && !a.unresolved.length) delete a.unresolved;
  return reports;
}
