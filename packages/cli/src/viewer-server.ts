import { saveBitbucket } from "./changes/providers.js";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readdirSync, realpathSync, statSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { codeSinceIndex, maskSecrets, QueryError, readRegistry, relativePosix, SIGNALS, type CodeSinceIndex, type GapKind, type Registry, type Signal } from "@flowbrain/core";
import { rulesToReview, SEEN_FILE } from "./rules-review.js";
import { bring, readElsewhere } from "./elsewhere.js";
import { applyBrain, VIEWER_FILE, viewerHtml } from "./brains.js";
import { acpAgents } from "./acp.js";
import { DRIFT_CLASSES, MAX_PARALLEL, activeBranch, createAgent, isPageType, REQUEST_TYPES, type Agent, type CodeItem, type RepairItem, type FidelityFile, type DriftClass, type DriftProblem, type RequestFile, type PageItem, type RequestRule, type RequestType } from "./agent.js";
import { acceptDrafts, discardDraft, draftDiff, listDrafts, draftPath } from "./drafts.js";
import { fileCode, fileDetail, edit, type Edit } from "./editing.js";
import { L, locale, readPreferences, savePreference } from "./locale.js";
import { VERSION } from "./init.js";
import { git } from "./changes/git.js";
import { createChangesService, type ChangesService } from "./changes/service.js";
import { indexedFile, specCode } from "./specs-code.js";
import { createHistory, type HistorySummary } from "./history.js";
import { createSpecsTests, type SpecsTests } from "./specs-tests.js";

/**
 * `flowbrain viewer --serve`: the viewer served from this machine, with editing. The `flowbrain.html` file is static
 * and cannot save anything; this server delivers the same page and also receives the corrections made from
 * the Fidelity screen and writes them to the brain's files.
 *
 * It writes to disk, so it is careful about who talks to it:
 * - it listens only on `127.0.0.1`;
 * - every request must come to `127.0.0.1` or `localhost` with its own port (a page from another site that points a
 *   name of theirs at this machine does not pass), and if it carries `Origin`, it must be its own;
 * - everything that is not the page asks for a token that is generated at startup and only travels inside the served page.
 */

export const VIEWER_PORT = 4780;

/**
 * Which code this viewer serves. The menu reuses an already open viewer only if its fingerprint is the same: one started before
 * updating FlowBrain keeps serving the old screen. Published, it is the version; in development (`dev`), a hash
 * of the dates and sizes of the sources in `packages/` (it changes with every edit or `git pull`).
 */
export const FINGERPRINT: string = VERSION !== "dev" ? VERSION : fingerprintDev();

export function fingerprintDev(): string {
  const h = createHash("sha1");
  const packages = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const walk = (d: string): void => {
    let entries: string[];
    try {
      entries = readdirSync(d).sort();
    } catch {
      return;
    }
    for (const n of entries) {
      const f = join(d, n);
      const st = statSync(f, { throwIfNoEntry: false });
      if (!st) continue;
      if (st.isDirectory()) walk(f);
      else if (n.endsWith(".ts")) h.update(`${f}:${st.mtimeMs}:${st.size}\n`);
    }
  };
  try {
    for (const p of readdirSync(packages).sort()) walk(join(packages, p, "src"));
  } catch {
    return "dev";
  }
  return "dev-" + h.digest("hex").slice(0, 12);
}

/** The path without symlinks, to compare the registry of two servers. */
export function realPath(p: string): string {
  try {
    return realpathSync(resolve(p));
  } catch {
    return resolve(p);
  }
}
/** Old Spanish routes (an open old viewer tab or a script may still call them): they answer as their English twins. */
const ROUTE_ALIASES: Record<string, string> = {
  "/api/archivo": "/api/file", "/api/editar": "/api/edit", "/api/agente": "/api/agent", "/api/agente/lote": "/api/agent/run",
  "/api/agente/lote/cancelar": "/api/agent/run/cancel", "/api/agente/cancelar": "/api/agent/cancel", "/api/borradores": "/api/drafts",
  "/api/borradores/diff": "/api/drafts/diff", "/api/borradores/aceptar": "/api/drafts/accept", "/api/borradores/descartar": "/api/drafts/discard",
  "/api/aplicar": "/api/apply", "/api/quien": "/api/who",
};

const MAX_BODY = 64 * 1024;
const DATA_MARK = '<script type="application/json" id="data">';

export interface ViewerServer {
  server: Server;
  token: string;
  /** `http://127.0.0.1:<port>/` once it listens. */
  url(): string;
}

export class ErrorHttp extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export async function bodyJson(req: IncomingMessage, max = MAX_BODY): Promise<Record<string, unknown>> {
  if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) throw new ErrorHttp(415, "the body must be application/json");
  const parts: Buffer[] = [];
  let total = 0;
  for await (const p of req) {
    total += (p as Buffer).length;
    if (total > max) throw new ErrorHttp(413, "the request is too large");
    parts.push(p as Buffer);
  }
  try {
    const j: unknown = JSON.parse(Buffer.concat(parts).toString("utf8"));
    if (j === null || typeof j !== "object" || Array.isArray(j)) throw new Error("not an object");
    return j as Record<string, unknown>;
  } catch {
    throw new ErrorHttp(400, "the body is not a valid JSON object");
  }
}

/** The branch a person says to commit in, if they say one. */
const branchIn = (b: Record<string, unknown>): string | undefined => {
  const to = b["to"];
  if (to !== undefined && (typeof to !== "string" || !to.trim() || to.length > 250)) throw new ErrorHttp(400, "to must be the name of a branch");
  return to as string | undefined;
};
const requestBrain = (registry: Registry, name: unknown) => {
  const c = typeof name === "string" ? registry.brain(name) : null;
  if (!c) throw new ErrorHttp(404, `no such brain: ${String(name)}`);
  return c;
};

/** The server, not yet listening. `folder` is the registry's (`.flowbrain`). */
/** One project's viewer without its own server: the page and its `/api/…`. The app (`app.ts`) serves several at once. */
export interface ProjectViewer {
  folder: string;
  token: string;
  answer(req: IncomingMessage, url: URL): Promise<Answer>;
  /** Builds the page ahead of time, so opening it does not wait. */
  prepare(): Promise<void>;
  /** Whether an agent is working on it: closing now would cut it. */
  busy(): boolean;
  close(): void;
}

export interface Answer {
  status?: number;
  html?: string;
  json?: unknown;
}

export function createProjectViewer(folder: string, options: { token?: string; agent?: Agent; changes?: ChangesService; specs?: SpecsTests; findAgents?: boolean } = {}): ProjectViewer {
  const token = options.token ?? randomBytes(32).toString("hex");
  const folderReal = realPath(folder);
  /** Brains with declarations in `calls.yaml` that have not yet entered the index. */
  const withoutApply = new Set<string>();
  // Writes go one at a time: two consecutive edits of the same file do not overwrite each other.
  let queue: Promise<unknown> = Promise.resolve();
  const inQueue = <T>(f: () => Promise<T>): Promise<T> => {
    const r = queue.then(f, f);
    queue = r.catch(() => undefined);
    return r;
  };
  const reindex = async (name: string): Promise<void> => {
    await inQueue(async () => {
      const c = (await readRegistry(folder)).brain(name);
      if (c) {
        await applyBrain(c);
        withoutApply.delete(name);
      }
    });
    // The tests that were written count in the changes in view from now on, without waiting for the next reading.
    await changes.projectChanged();
  };
  // The requests the page sends to the agent (Specifications and Unassigned screens). What the agent resolves is noted through
  // the same edit queue, and when a batch finishes the brain's index is updated.
  const agent = options.agent ?? createAgent(() => readRegistry(folder), {
    history: createHistory(folderReal),
    ...(options.findAgents ? { found: acpAgents(() => dirname(folderReal)) } : {}),
    apply: async (ed) => inQueue(async () => edit(await readRegistry(folder), ed)),
    reindex: (name) => reindex(name),
    newTests: (brains, what) => specs.again(brains, what),
  });
  const busy = () => agent.list().some((j) => j.status === "queued" || j.status === "running");
  // The agents are looked for from the start, so the first page already has them. It never waits long for a slow one.
  const lookAgents = async () => {
    let clock: NodeJS.Timeout | undefined;
    await Promise.race([agent.look(), new Promise((r) => { clock = setTimeout(r, 6_000); })]).catch(() => {});
    clearTimeout(clock);
  };
  void lookAgents();
  // Branches, worktrees and pull requests: it only reads git and the hosts, and runs tests when the person asks.
  const changes = options.changes ?? createChangesService(() => readRegistry(folder));
  // Where the agent writes: the folder of each repo, with the branch it has active now.
  const folders = async (registry: Registry) => {
    const out = new Map<string, { name: string; branch: string | null; brains: string[] }>();
    await Promise.all(registry.brains.flatMap((b) => b.repos.map(async (x) => {
      const top = (await git(x.path, ["rev-parse", "--show-toplevel"]).catch(() => "")).trim();
      if (!top) return;
      const branch = (await git(top, ["symbolic-ref", "--short", "-q", "HEAD"], { ok: [1] }).catch(() => "")).trim() || null;
      const e = out.get(top) ?? { name: basename(top), branch, brains: [] };
      if (!e.brains.includes(b.name)) e.brains.push(b.name);
      out.set(top, e);
    })));
    return [...out.values()].map((x) => ({ ...x, brains: x.brains.sort() })).sort((a, b) => (a.name < b.name ? -1 : 1));
  };

  // The tests of the rules (Specifications): when the person asks, and by themselves when the agent leaves new ones.
  const specs = options.specs ?? createSpecsTests(() => readRegistry(folder));

  // Building the page of a big project takes seconds: it is kept while no file it comes from changes.
  let built: { key: string; html: Promise<string | null> } | null = null;
  async function page(registry: Registry, version?: string): Promise<string | null> {
    const key = `${locale()} ${version ?? (await filesKey(folder))}`;
    if (built?.key !== key) {
      const mine = (built = { key, html: viewerHtml(registry) });
      mine.html.catch(() => { if (built === mine) built = null; });
    }
    return built.html;
  }

  async function handle(req: IncomingMessage, url: URL, registry: Registry): Promise<Answer> {
    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
      // Taken before building: a change while it builds is seen as one by the page, not lost.
      const version = await filesKey(folder), indexed = (await sinceIndex(registry)).indexed;
      const html = await page(registry, version);
      if (html === null) throw new ErrorHttp(409, "no brain is compiled: run flowbrain brains apply");
      // The page does not wait for the agents to answer (seconds, the first time): its panel asks for them on its own. Only
      // when none is known yet, because without one the page is drawn without its panel.
      if (agent.unavailable()) await lookAgents();
      const editing = JSON.stringify({ token, version, indexed, unapplied: [...withoutApply].sort(), agent: { unavailable: agent.unavailable(), providers: agent.providers(), notes: agent.notes() } }).replace(/</g, "\\u003c");
      return { html: html.replace(DATA_MARK, `<script>window.FLOWBRAIN_EDITING=${editing};</script>\n${DATA_MARK}`) };
    }
    if (!url.pathname.startsWith("/api/")) throw new ErrorHttp(404, "not found");
    if (!tokenValid(req, token)) throw new ErrorHttp(403, "the edit token is missing or is not this session's: reload the page");
    // Whoever has just signed in to an agent and asks again is not told the same.
    if (req.method === "POST" && url.pathname.startsWith("/api/agent") && !url.pathname.endsWith("/cancel")) await lookAgents();
    // The token goes to a file only its owner reads; it is never answered back nor written in a log.
    if (req.method === "POST" && url.pathname === "/api/connections/bitbucket") {
      const b = await bodyJson(req);
      const token = typeof b["token"] === "string" ? b["token"].trim() : "", email = typeof b["email"] === "string" ? b["email"].trim() : "";
      if (b["token"] !== null && (!token || token.length > 2000 || email.length > 320 || /\s/.test(token + email))) throw new ErrorHttp(400, "write the token (and the account email, for an API token), without spaces");
      await saveBitbucket(b["token"] === null ? null : { email, token });
      return { json: await changes.list(true) };
    }
    if (url.pathname === "/api/changes" || url.pathname.startsWith("/api/changes/")) {
      const what = url.pathname.slice("/api/changes".length), id = url.searchParams.get("id");
      if (req.method === "GET") {
        if (what === "") return { json: await changes.list(url.searchParams.get("refresh") === "1", url.searchParams.get("quiet") === "1") };
        if (what === "/detail") return { json: await changes.detail(id) };
        if (what === "/diff") return { json: await changes.diff(id, url.searchParams.get("path"), url.searchParams.get("full") === "1") };
        if (what === "/code") return { json: await changes.code(id, url.searchParams.get("path"), Number(url.searchParams.get("line")) || null) };
        if (what === "/analysis") return { json: await changes.analysis(id) };
      }
      if (req.method === "POST" && what === "/review") {
        const b = await bodyJson(req);
        return { json: await inQueue(() => changes.review(b["id"], b["keys"], b["still"] !== false)) };
      }
      if (req.method === "POST" && what === "/engine") {
        const b = await bodyJson(req), provider = typeof b["provider"] === "string" ? b["provider"] : undefined;
        const no = agent.notReady(provider);
        if (no) throw new ErrorHttp(409, no);
        return { json: agent.enqueue({ type: "engine", ...(await changes.engineRequest(b["id"])), ...(provider ? { provider } : {}), ...(typeof b["model"] === "string" ? { model: b["model"] } : {}) }) };
      }
      if (req.method === "POST" && what === "/rules-branch") {
        const b = await bodyJson(req);
        return { json: await changes.chooseRulesBranch(b["id"], b["brain"], b["branch"]) };
      }
      if (req.method === "POST" && what === "/describe") {
        const b = await bodyJson(req), provider = typeof b["provider"] === "string" ? b["provider"] : undefined;
        const no = agent.notReady(provider);
        if (no) throw new ErrorHttp(409, no);
        return { json: agent.enqueue({ type: "describe", ...(await changes.describeRequest(b["id"])), ...(provider ? { provider } : {}), ...(typeof b["model"] === "string" ? { model: b["model"] } : {}) }) };
      }
      if (req.method === "POST" && ["/tests", "/tests/cancel", "/tests/node", "/reanalyze"].includes(what)) {
        const b = await bodyJson(req);
        return { json: await (what === "/tests" ? changes.runTests(b["id"], b["approve"]) : what === "/tests/node" ? changes.installNode(b["id"]) : what === "/reanalyze" ? changes.reanalyze(b["id"]) : changes.cancelTests(b["id"])) };
      }
      throw new ErrorHttp(404, "not found");
    }
    if (url.pathname === "/api/specs/tests" || url.pathname.startsWith("/api/specs/tests/")) {
      const what = url.pathname.slice("/api/specs/tests".length);
      if (req.method === "GET" && what === "") return { json: await specs.last() };
      if (req.method === "POST" && ["", "/plan", "/node", "/again", "/prove", "/cancel"].includes(what)) {
        const b = await bodyJson(req);
        return { json: await (what === "/plan" ? specs.plan(b["brains"], b["prove"]) : what === "/node" ? specs.installNode(b["brains"]) : what === "/again" ? specs.setAgain(b["on"]) : what === "/prove" ? specs.prove(b["brains"], b["approve"], b["all"]) : what === "/cancel" ? specs.cancel() : specs.run(b["brains"], b["approve"])) };
      }
      throw new ErrorHttp(404, "not found");
    }
    // The rules whose code changed since they were last looked at; with POST, a person says that these still hold.
    if (url.pathname === "/api/specs/review") {
      const still = new Map<string, Set<string>>();
      if (req.method === "POST") {
        const rules = (await bodyJson(req, 2 * 1024 * 1024))["rules"];
        if (!Array.isArray(rules) || !rules.length) throw new ErrorHttp(400, "rules must be a list of rules");
        for (const x of rules as Array<Record<string, unknown>>) {
          const b = requestBrain(registry, x?.["brain"]);
          if (typeof x["feature"] !== "string" || typeof x["rule"] !== "string") throw new ErrorHttp(400, `invalid rule: ${JSON.stringify(x).slice(0, 160)}`);
          still.set(b.name, (still.get(b.name) ?? new Set()).add(`${x["feature"]}|${x["rule"]}`));
        }
      }
      const rules = await Promise.all(registry.brains.map(async (b) => (await rulesToReview(b.root, still.get(b.name)).catch(() => [])).map((x) => ({ brain: b.name, ...x }))));
      return { json: { rules: rules.flat() } };
    }
    // The code a rule or a test names, outside a change.
    if (req.method === "GET" && url.pathname === "/api/specs/code") {
      const q = url.searchParams;
      return { json: await specCode(registry, q.get("brain"), q.get("file"), Number(q.get("line")) || null, q.get("test"), q.get("exact") === "1") };
    }
    // Whether the brains changed since the page was built, whoever changed them (another agent, the console).
    if (req.method === "GET" && url.pathname === "/api/version") return { json: { version: await filesKey(folder) } };
    // Whether the code moved since it was indexed, or someone indexed it again: the notice of the header.
    if (req.method === "GET" && url.pathname === "/api/stale") return { json: { ...(await sinceIndex(registry)), version: await filesKey(folder), auto: (await readPreferences(process.env))["reindexAlone"] !== false, busy: busy() } };
    // Whether it is indexed by itself when the code changes: a choice of the person, for every project of this machine.
    if (req.method === "POST" && url.pathname === "/api/stale/auto") {
      const { on } = await bodyJson(req);
      if (typeof on !== "boolean") throw new ErrorHttp(400, "on must be true or false");
      await savePreference(process.env, { reindexAlone: on });
      return { json: { auto: on } };
    }
    // What the project has and this folder does not: another branch that is ahead, another folder of the repo.
    if (req.method === "GET" && url.pathname === "/api/elsewhere") return { json: { clones: await readElsewhere(registry, url.searchParams.get("refresh") === "1" ? "now" : "ask") } };
    if (req.method === "POST" && url.pathname === "/api/elsewhere/bring") {
      const b = await bodyJson(req);
      if (busy()) throw new ErrorHttp(409, "an agent is working in the folder: wait for it to finish");
      const done = await inQueue(() => bring(registry, b["top"], b["at"]));
      await changes.projectChanged();
      return { json: done };
    }
    if (req.method === "GET" && url.pathname === "/api/file") {
      // With content=1, the file's code ("View code" of Unassigned); without it, what can be corrected (Fidelity).
      if (url.searchParams.get("content") === "1") {
        const code = await fileCode(registry, url.searchParams.get("brain"), url.searchParams.get("file"));
        // With mask=1, for a prompt that leaves this machine: a secret written in the code does not go with it.
        return { json: url.searchParams.get("mask") === "1" && "lines" in code ? { ...code, lines: maskSecrets(code.lines.join("\n")).split("\n") } : code };
      }
      return { json: await fileDetail(registry, url.searchParams.get("brain"), url.searchParams.get("file")) };
    }
    if (req.method === "POST" && url.pathname === "/api/edit") {
      const ed = (await bodyJson(req)) as unknown as Edit;
      return {
        json: await inQueue(async () => {
          const r = await edit(registry, ed);
          // "Needs no test" also counts in the changes that reach the rule.
          if (ed.type === "manual" && r.change) await changes.marksChanged();
          if (r.missingReindex) withoutApply.add(ed.brain);
          delete r.was;
          return { ...r, unapplied: [...withoutApply].sort() };
        }),
      };
    }
    // The first answer brings the agents that were still being asked when the page was drawn.
    if (req.method === "GET" && url.pathname === "/api/agent") await lookAgents();
    if (req.method === "GET" && url.pathname === "/api/agent") return { json: { unavailable: agent.unavailable(), providers: agent.providers(), notes: agent.notes(), jobs: agent.list(), runs: agent.runs(), folders: await folders(registry) } };
    if (req.method === "GET" && url.pathname === "/api/agent/history") return { json: { kept: !!agent.history, entries: (await agent.history?.list()) ?? [] } };
    if (req.method === "GET" && url.pathname === "/api/agent/history/entry") {
      const e = await agent.history?.entry(url.searchParams.get("id") ?? "");
      if (!e) throw new ErrorHttp(404, "that request is not in the history");
      return { json: e };
    }
    // Without a message, what would be committed; with it, the person's yes to that commit.
    // All of them at once: accepted without opening each one, and one commit with everything accepted.
    if (req.method === "POST" && url.pathname === "/api/agent/history/all") {
      const b = await bodyJson(req), ids = b["ids"], message = b["message"], to = branchIn(b);
      if (!agent.history) throw new ErrorHttp(404, "that request is not in the history");
      if (ids === undefined && message === undefined) return { json: { plan: await agent.history.planAll() } };
      if (!Array.isArray(ids) || !ids.length || ids.some((x) => typeof x !== "string") || (message !== undefined && (typeof message !== "string" || message.length > 5000))) throw new ErrorHttp(400, "ids is missing, or the message is not text");
      return { json: { entries: await inQueue(() => (message === undefined ? agent.history!.acceptAll(ids as string[]) : agent.history!.commitAll(ids as string[], message as string, to))) } };
    }
    if (req.method === "POST" && url.pathname === "/api/agent/history/commit") {
      const b = await bodyJson(req), id = b["id"], message = b["message"], to = branchIn(b);
      if (!agent.history) throw new ErrorHttp(404, "that request is not in the history");
      if (typeof id !== "string" || (message !== undefined && (typeof message !== "string" || message.length > 5000))) throw new ErrorHttp(400, "id is missing, or the message is not text");
      if (message === undefined) return { json: { plan: await agent.history.plan(id) } };
      return { json: { entry: await inQueue(() => agent.history!.commit(id, message, to)) } };
    }
    // A person looked at what a request changed: it stays, or it is taken back and the index with it.
    if (req.method === "POST" && url.pathname === "/api/agent/history/decide") {
      const b = await bodyJson(req), state = b["state"];
      if (!agent.history) throw new ErrorHttp(404, "that request is not in the history");
      if (typeof b["id"] !== "string" || (state !== "accepted" && state !== "discarded")) throw new ErrorHttp(400, "id and state (accepted or discarded) are missing");
      const e = await inQueue(() => agent.history!.decide(b["id"] as string, state));
      let error: string | undefined;
      if (state === "discarded") {
        for (const name of e.brains) await reindex(name).catch((x: Error) => { error = `it was discarded, but ${name} could not be reindexed: ${x.message.split("\n")[0]}`; });
      }
      return { json: { entry: e, ...(error ? { error } : {}) } };
    }
    if (req.method === "POST" && url.pathname === "/api/agent/run") {
      // A batch: rules to test (Specifications, `type` test or no type), files to assign (Unassigned),
      // features, cases and rules to group, write or fix (Specifications), features to describe or
      // brains to propose theirs to (Features), files to take to 100
      // (Fidelity) or drift problems (Contracts). All with the same limits: up to 3000 and 2 MB.
      const b = await bodyJson(req, 2 * 1024 * 1024);
      const type = b["type"] ?? "test", provider = b["provider"], model = b["model"];
      if (type !== "test" && type !== "assign" && type !== "fidelity" && type !== "drift" && type !== "code" && type !== "repair" && !isPageType(type)) throw new ErrorHttp(400, `unknown batch type: ${String(type)}`);
      if ((provider !== undefined && typeof provider !== "string") || (model !== undefined && typeof model !== "string")) throw new ErrorHttp(400, "proveedor and modelo must be text");
      const parallel = b["parallel"];
      if (parallel !== undefined && !(Number.isInteger(parallel) && (parallel as number) >= 1 && (parallel as number) <= MAX_PARALLEL)) throw new ErrorHttp(400, `parallel must be a number from 1 to ${MAX_PARALLEL}`);
      const chosen = { ...(provider ? { provider: provider } : {}), ...(model ? { model: model } : {}), ...(parallel !== undefined ? { parallel: parallel as number } : {}) };
      if (type === "assign") {
        const files = b["files"];
        if (!Array.isArray(files) || !files.length || files.length > 3000) throw new ErrorHttp(400, "archivos must be a list of 1 to 3000 files");
        const seen = new Set<string>();
        const valid: RequestFile[] = files.map((x: Record<string, unknown>) => {
          const { brain: brain, file: file, line: line } = x ?? {};
          // `repo-x:path`, one line: the repo comes from there and builds the batches.
          if (typeof brain !== "string" || !registry.brain(brain) || typeof file !== "string" || !/^[^:\s]+:[^\n]+$/.test(file) || file.length > 1000 || typeof line !== "string" || !line.trim() || line.length > 4000) throw new ErrorHttp(400, `invalid file: ${JSON.stringify(x).slice(0, 160)}`);
          if (seen.has(`${brain}|${file}`)) throw new ErrorHttp(400, `repeated file: ${brain} ${file}`);
          seen.add(`${brain}|${file}`);
          return { brain: brain, file: file, line: line, ...contextIn(x) };
        });
        const no = agent.notReady(chosen.provider);
        if (no) throw new ErrorHttp(409, no);
        return { json: agent.enqueueRun({ type: "assign", files: valid, ...chosen }) };
      }
      if (type === "drift") {
        const problems = b["problems"];
        if (!Array.isArray(problems) || !problems.length || problems.length > 3000) throw new ErrorHttp(400, "problemas must be a list of 1 to 3000 problems");
        const seen = new Set<string>();
        const line = (v: unknown, max: number) => typeof v === "string" && !!v.trim() && v.length <= max && !/\n/.test(v);
        // Each problem: its class, its evidence (repo:path#Ln), the call or the endpoint, and what is broken in one line.
        const valid: DriftProblem[] = problems.map((x: Record<string, unknown>) => {
          const { brain: brain, class: cls, ev, call: call, endpoint, what: what } = x ?? {};
          const isEndpoint = cls === "noCalls";
          if (typeof brain !== "string" || !registry.brain(brain) || !DRIFT_CLASSES.includes(cls as DriftClass) ||
            typeof ev !== "string" || !/^[^:\s]+:[^\s#]+#L\d+(-L\d+)?$/.test(ev) || ev.length > 1000 || !line(what, 600) ||
            (isEndpoint ? !line(endpoint, 500) || call !== undefined : !line(call, 500) || endpoint !== undefined)) throw new ErrorHttp(400, `invalid problem: ${JSON.stringify(x).slice(0, 160)}`);
          const p: DriftProblem = { brain: brain, class: cls as DriftClass, ev, ...(isEndpoint ? { endpoint: endpoint as string } : { call: (call as string).trim() }), what: (what as string).trim(), ...contextIn(x) };
          const k = `${p.brain}|${p.class}|${p.ev}|${p.endpoint ?? p.call}`;
          if (seen.has(k)) throw new ErrorHttp(400, `repeated problem: ${p.brain} ${p.ev}`);
          seen.add(k);
          return p;
        });
        const no = agent.notReady(chosen.provider);
        if (no) throw new ErrorHttp(409, no);
        return { json: agent.enqueueRun({ type: "drift", problems: valid, ...chosen }) };
      }
      if (type === "fidelity") {
        const files = b["files"];
        if (!Array.isArray(files) || !files.length || files.length > 3000) throw new ErrorHttp(400, "archivos must be a list of 1 to 3000 files");
        const seen = new Set<string>();
        // Each gap: a known relation, what happens (a line of text) and its lines in the file.
        const task = (t: Record<string, unknown>) =>
          !!t && SIGNALS.includes(t["signal"] as Signal) && typeof t["what"] === "string" && !!t["what"].trim() && t["what"].length <= 600 && !/\n/.test(t["what"]) &&
          Array.isArray(t["lines"]) && t["lines"].length <= 500 && t["lines"].every((l) => Number.isInteger(l) && (l as number) > 0);
        const valid: FidelityFile[] = files.map((x: Record<string, unknown>) => {
          const { brain: brain, file: file, score: score, tasks: tasks } = x ?? {};
          if (typeof brain !== "string" || !registry.brain(brain) || typeof file !== "string" || !/^[^:\s]+:[^\n]+$/.test(file) || file.length > 1000 ||
            typeof score !== "number" || !(score >= 0 && score <= 100) || !Array.isArray(tasks) || !tasks.length || tasks.length > 50 || !tasks.every(task)) throw new ErrorHttp(400, `invalid file: ${JSON.stringify(x).slice(0, 160)}`);
          if (seen.has(`${brain}|${file}`)) throw new ErrorHttp(400, `repeated file: ${brain} ${file}`);
          seen.add(`${brain}|${file}`);
          return { brain: brain, file: file, score: score, tasks: (tasks as Array<Record<string, unknown>>).map((t) => ({ signal: t["signal"] as Signal, what: (t["what"] as string).trim(), lines: t["lines"] as number[], ...(typeof t["kind"] === "string" ? { kind: t["kind"] as GapKind } : {}) })), ...contextIn(x) };
        });
        const no = agent.notReady(chosen.provider);
        if (no) throw new ErrorHttp(409, no);
        return { json: agent.enqueueRun({ type: "fidelity", files: valid, ...chosen }) };
      }
      // The branch is asked to git now, not to the page: it may have been open since before switching.
      const onBranch = async (change: unknown) => {
        const e = await changes.editable(change);
        if (!e.ok) throw new ErrorHttp(409, e.why === "behind" ? `your copy of ${e.branch} does not have the commit being reviewed: update it and ask again` : `to change its code the branch ${e.branch ?? "of the change"} has to be the active one, and ${e.current ?? "none"} is`);
        return { branch: e.branch!, clone: e.clone };
      };
      if (type === "repair") {
        const items = b["items"];
        if (!Array.isArray(items) || !items.length || items.length > 200) throw new ErrorHttp(400, "items must be a list of 1 to 200 failures");
        const seen = new Set<string>(), valid: RepairItem[] = [];
        for (const x of items as Array<Record<string, unknown>>) {
          const { change, key } = x ?? {};
          if (typeof key !== "string" || seen.has(key)) throw new ErrorHttp(400, `invalid or repeated failure: ${String(key).slice(0, 80)}`);
          seen.add(key);
          const at = await onBranch(change);
          // Only its name comes from the page: the error, the tests and the rules, from the last run.
          const f = await changes.failure(change, key), a = await changes.analysis(change);
          if (!f.repo) throw new ErrorHttp(400, `no brain indexes the repository of ${f.tests[0]!.file}`);
          const node = a.status === "done" ? a.analysis.run.node?.version : undefined;
          valid.push({ id: key, brain: f.brain, repo: f.repo, error: f.error, where: f.where, tests: f.tests.map((t) => `${t.file}::${t.name}`), rules: f.rules.map((r) => `${r.feature.slice(r.feature.indexOf("/") + 1)}/${r.id}: ${r.text}`), ...(node ? { node } : {}), ...at, ...contextIn(x) });
        }
        const no = agent.notReady(chosen.provider);
        if (no) throw new ErrorHttp(409, no);
        return { json: agent.enqueueRun({ type: "repair", items: valid, ...chosen }) };
      }
      if (type === "code") {
        const items = b["items"];
        if (!Array.isArray(items) || !items.length || items.length > 200) throw new ErrorHttp(400, "items must be a list of 1 to 200 selections");
        const seen = new Set<string>(), valid: CodeItem[] = [];
        const text = (v: unknown, max: number): v is string => typeof v === "string" && !!v.trim() && v.length <= max;
        for (const x of items as Array<Record<string, unknown>>) {
          const { id, change, branch, brain, file, path, from, to, text: code, note, rule } = x ?? {};
          if (!text(id, 400) || typeof brain !== "string" || !registry.brain(brain) || !text(file, 1000) || !/^repo-[\w.-]+:[^\n]+$/.test(file) || file.split(/[:/\\]/).includes("..") || !text(path, 1000) ||
            !Number.isInteger(from) || !Number.isInteger(to) || (from as number) < 1 || (to as number) < (from as number) || !text(code, 40_000) || !text(note, 2000) || (rule !== undefined && !text(rule, 1000))) throw new ErrorHttp(400, `invalid selection: ${JSON.stringify(x).slice(0, 160)}`);
          if (seen.has(id)) throw new ErrorHttp(400, `repeated selection: ${id}`);
          seen.add(id);
          let at: { branch: string; clone: string };
          if (change === undefined) {
            // From Specifications there is no change: it is the branch the person was seeing, if it is still the active one.
            const f = await indexedFile(registry, brain, file), current = activeBranch(f.clone);
            if (!text(branch, 400) || current !== branch) throw new ErrorHttp(409, `to change its code the branch ${String(branch ?? "you were reading")} has to be the active one, and ${current ?? "none"} is`);
            at = { branch, clone: f.clone };
          } else {
            at = await onBranch(change);
            // And the file, one that the rules of the change name.
            await changes.code(change, path, null);
          }
          if (!(path === file.slice(file.indexOf(":") + 1) || path.endsWith(`/${file.slice(file.indexOf(":") + 1)}`))) throw new ErrorHttp(400, `invalid selection: ${file} is not ${path}`);
          valid.push({ id, brain, file, from: from as number, to: to as number, text: code, note: note.trim(), ...(rule !== undefined ? { rule: rule as string } : {}), ...at });
        }
        const no = agent.notReady(chosen.provider);
        if (no) throw new ErrorHttp(409, no);
        return { json: agent.enqueueRun({ type: "code", items: valid, ...chosen }) };
      }
      if (isPageType(type)) {
        const items = b["items"];
        if (!Array.isArray(items) || !items.length || items.length > 3000) throw new ErrorHttp(400, "items must be a list of 1 to 3000 items");
        const seen = new Set<string>();
        const text = (v: unknown) => typeof v === "string" && /^[^\s|]{1,200}$/.test(v);
        const valid: PageItem[] = items.map((x: Record<string, unknown>) => {
          const { brain: brain, feature: feature, case: useCase, rule: rule, draft: draft, line: line } = x ?? {};
          // group and write: a feature. fix: a marked case or a rule, of a feature (either one).
          // feature: a feature to describe or, without it, the brain to propose theirs to.
          const shape = type === "fix" ? (useCase === undefined) !== (rule === undefined) && (useCase === undefined || text(useCase)) && (rule === undefined || text(rule)) : type === "review" ? text(rule) && useCase === undefined : useCase === undefined && rule === undefined;
          const proposed = type === "feature" && feature === undefined;
          // draft: the path of the draft or the note in `_drafts/` (it is checked below that it exists and does not escape).
          const withDraft = type === "draft" ? typeof draft === "string" && draft.length <= 1000 : draft === undefined;
          if (typeof brain !== "string" || !registry.brain(brain) || (!proposed && !text(feature)) || !shape || !withDraft || typeof line !== "string" || !line.trim() || line.length > 4000) throw new ErrorHttp(400, `invalid item: ${JSON.stringify(x).slice(0, 160)}`);
          const k = `${brain}|${String(feature)}|${String(useCase ?? "")}|${String(rule ?? "")}|${String(draft ?? "")}`;
          if (seen.has(k)) throw new ErrorHttp(400, `repeated item: ${k}`);
          seen.add(k);
          return { brain: brain, feature: proposed ? "" : (feature as string), ...(typeof useCase === "string" ? { case: useCase } : {}), ...(typeof rule === "string" ? { rule: rule } : {}), ...(typeof draft === "string" ? { draft: draft } : {}), line: line, ...contextIn(x) };
        });
        for (const x of valid) if (x.draft !== undefined) await draftPath(registry.brain(x.brain)!.root, x.draft);
        const no = agent.notReady(chosen.provider);
        if (no) throw new ErrorHttp(409, no);
        return { json: agent.enqueueRun({ type: type, items: valid, ...chosen }) };
      }
      const rules = b["rules"];
      if (!Array.isArray(rules) || !rules.length || rules.length > 3000) throw new ErrorHttp(400, "reglas must be a list of 1 to 3000 rules");
      const validRules: RequestRule[] = rules.map((x: Record<string, unknown>) => {
        const { brain: brain, feature: feature, rule: rule, repo, line: line } = x ?? {};
        if (typeof brain !== "string" || !registry.brain(brain) || typeof feature !== "string" || typeof rule !== "string" || typeof line !== "string" || !line.trim() || line.length > 4000 || (repo !== null && repo !== undefined && typeof repo !== "string")) throw new ErrorHttp(400, `invalid rule: ${JSON.stringify(x).slice(0, 160)}`);
        return { brain: brain, feature: feature, rule: rule, repo: typeof repo === "string" ? repo : null, line: line, ...contextIn(x) };
      });
      const no = agent.notReady(chosen.provider);
      if (no) throw new ErrorHttp(409, no);
      return { json: agent.enqueueRun({ rules: validRules, ...chosen }) };
    }
    if (req.method === "POST" && url.pathname === "/api/agent/run/cancel") {
      const { id } = await bodyJson(req);
      const ts = typeof id === "string" ? agent.cancelRun(id) : null;
      if (!ts) throw new ErrorHttp(404, `no such batch: ${String(id)}`);
      return { json: { jobs: ts } };
    }
    if (req.method === "POST" && url.pathname === "/api/agent") {
      const b = await bodyJson(req);
      const type = b["type"], request = b["request"], label = b["label"], brains = b["brains"], provider = b["provider"], model = b["model"];
      if (!REQUEST_TYPES.includes(type as RequestType)) throw new ErrorHttp(400, `unknown request type: ${String(type)}`);
      if (typeof request !== "string" || !request.trim() || request.length > 40_000) throw new ErrorHttp(400, "the request is missing, or too long");
      if (!Array.isArray(brains) || brains.some((c) => typeof c !== "string" || !registry.brain(c))) throw new ErrorHttp(400, "cerebros must be a list of brains from the registry");
      const no = agent.notReady(typeof provider === "string" ? provider : undefined);
      if (no) throw new ErrorHttp(409, no);
      return { json: agent.enqueue({ type: type as RequestType, request: request, label: typeof label === "string" && label.trim() ? label.trim().slice(0, 200) : "Viewer request", brains: brains as string[], ...(typeof provider === "string" ? { provider: provider } : {}), ...(typeof model === "string" ? { model: model } : {}) }) };
    }
    if (req.method === "POST" && url.pathname === "/api/agent/cancel") {
      const { id } = await bodyJson(req);
      const t = typeof id === "string" ? agent.cancel(id) : null;
      if (!t) throw new ErrorHttp(404, `no such request: ${String(id)}`);
      return { json: t };
    }
    // Drafts (dec. 234): what awaits review in each brain's `_drafts/`, what changes against the page,
    // accepting it (the logic of `flowbrain promote`) and discarding it. Only paths inside `_drafts/`.
    if (req.method === "GET" && url.pathname === "/api/drafts") {
      const drafts = [], asked = (await agent.history?.list()) ?? [], project = dirname(folderReal);
      for (const c of registry.brains) for (const d of await listDrafts(c)) drafts.push({ ...d, by: writerOf(d, relativePosix(project, join(realPath(c.root), d.origin)), asked) });
      return { json: { drafts: drafts } };
    }
    if (req.method === "GET" && url.pathname === "/api/drafts/diff") {
      return { json: await draftDiff(requestBrain(registry, url.searchParams.get("brain")), url.searchParams.get("origin")) };
    }
    if (req.method === "POST" && url.pathname === "/api/drafts/accept") {
      // { drafts: [{ brain, origin }] }: one or the whole filtered list. Each brain is promoted together: if it stops
      // compiling, its part is undone and the errors come back; the other brains go on.
      const { drafts: drafts } = await bodyJson(req, 2 * 1024 * 1024);
      if (!Array.isArray(drafts) || !drafts.length || drafts.length > 3000) throw new ErrorHttp(400, "borradores must be a list of 1 to 3000 drafts");
      const byBrain = new Map<string, string[]>();
      for (const b of drafts as Array<Record<string, unknown>>) {
        const c = requestBrain(registry, b?.["brain"]);
        byBrain.set(c.name, [...(byBrain.get(c.name) ?? []), String(b["origin"])]);
      }
      return {
        json: await inQueue(async () => {
          const brains = [];
          for (const [name, origins] of byBrain) {
            const r = await acceptDrafts(registry.brain(name)!, origins);
            brains.push({ brain: name, moved: r.moved.map((m) => m.origin), skipped: r.skipped.map((m) => ({ origin: m.origin, reason: m.reason })), errors: r.errors });
          }
          return { brains: brains };
        }),
      };
    }
    if (req.method === "POST" && url.pathname === "/api/drafts/discard") {
      const { brain: brain, origin: origin } = await bodyJson(req);
      const c = requestBrain(registry, brain);
      return { json: await inQueue(() => discardDraft(c, origin)) };
    }
    if (req.method === "POST" && url.pathname === "/api/apply") {
      const { brain: brain } = await bodyJson(req);
      const c = typeof brain === "string" ? registry.brain(brain) : null;
      if (!c) throw new ErrorHttp(404, `no such brain: ${String(brain)}`);
      return {
        json: await inQueue(async () => {
          const r = await applyBrain(c);
          const errors = [...r.errors, ...r.repos.filter((x) => x.error).map((x) => `${x.path}: ${x.error}`)];
          if (!errors.length) withoutApply.delete(c.name);
          return { brain: c.name, nodes: r.nodes, relations: r.relations, errors: errors, unapplied: [...withoutApply].sort() };
        }),
      };
    }
    throw new ErrorHttp(404, "not found");
  }

  return {
    folder: folderReal,
    token,
    answer: async (req, url) => {
      if (ROUTE_ALIASES[url.pathname]) url.pathname = ROUTE_ALIASES[url.pathname]!;
      // Without a token or registry: the menu asks whether a FlowBrain viewer for its registry is already on a port, and reuses it.
      if (req.method === "GET" && url.pathname === "/api/who") return { json: { flowbrain: true, registry: folderReal, fingerprint: FINGERPRINT } };
      // The registry is read on every request: if someone edits it by hand, what is on disk counts.
      return handle(req, url, await readRegistry(folder));
    },
    busy,
    prepare: async () => void (await page(await readRegistry(folder))),
    close: () => {
      changes.close();
      specs.close();
    },
  };
}

/**
 * Who wrote a draft last: a request to the agent, or indexing (`_drafts/<repo>/…` is what it proposes), during a request or
 * not. `null` if it is not known: it is from before the history, or was written by hand or from a terminal.
 */
export function writerOf(d: { origin: string; modified: number }, path: string, asked: HistorySummary[]): { kind: "request" | "index"; id?: string; created?: number } | null {
  // Written after the request ended is written by someone else.
  const t = asked.find((x) => x.created <= d.modified && (x.finished ?? Infinity) + 2_000 >= d.modified && x.files.some((f) => f.path === path));
  const own = t?.files.some((f) => f.path === path && f.own);
  if (t && own) return { kind: "request", id: t.id, created: t.created };
  if (/^_drafts\/(?!notes\/|product\/)[^/]+\//.test(d.origin)) return { kind: "index", ...(t ? { id: t.id, created: t.created } : {}) };
  return t ? { kind: "request", id: t.id, created: t.created } : null;
}

/** What the person added to an item of a request (optional), as one line. */
function contextIn(x: Record<string, unknown>): { context?: string } {
  const c = x["context"];
  if (c === undefined) return {};
  if (typeof c !== "string" || c.length > 2000) throw new ErrorHttp(400, "context must be a text of up to 2000 characters");
  const line = c.replace(/\s+/g, " ").trim();
  return line ? { context: line } : {};
}

const QUIET_MS = 60_000;
/** What changed in the code of each brain since its index, and the mark of those indexes. */
async function sinceIndex(registry: Registry): Promise<{ indexed: string; settled: boolean; mark: string; brains: Array<{ brain: string; files: CodeSinceIndex["files"]; old?: true }> }> {
  const all = await Promise.all(registry.brains.map(async (b) => ({ brain: b.name, ...(await codeSinceIndex(b.root)) })));
  // A minute without anyone writing: indexing halfway through someone's work would only have to be done again.
  const last = Math.max(0, ...all.map((x) => x.last)), mark = createHash("sha1").update(JSON.stringify([last, all.map((x) => [x.brain, x.files])])).digest("hex");
  return { indexed: all.map((x) => `${x.brain}:${x.indexed}`).join(" "), settled: Date.now() - last > QUIET_MS, mark, brains: all.filter((x) => x.files.length || x.old).map(({ brain, files, old }) => ({ brain, files, ...(old ? { old: true as const } : {}) })) };
}

/** What a brain folder holds now: every file with its size and its time. The page written by `brains apply` is an output. */
async function filesKey(folder: string): Promise<string> {
  const hash = createHash("sha1");
  const files = (await readdir(folder, { withFileTypes: true, recursive: true })).filter((e) => e.isFile() && e.name !== VIEWER_FILE && e.name !== SEEN_FILE).map((e) => join(e.parentPath ?? e.path, e.name)).sort();
  const stats = await Promise.all(files.map((f) => stat(f).catch(() => null)));
  files.forEach((f, i) => hash.update(`${f} ${stats[i]?.size} ${stats[i]?.mtimeMs}\n`));
  return hash.digest("hex");
}

export const tokenValid = (req: IncomingMessage, token: string) => {
  const t = req.headers["x-flowbrain-token"];
  if (typeof t !== "string" || t.length !== token.length) return false;
  return timingSafeEqual(Buffer.from(t), Buffer.from(token));
};

/** The page is self-contained: nothing from outside, and it only connects to this same server. */
export const PAGE_POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** A server that only this machine and its own page can use (see the top of the file), whatever it answers. */
export function localServer(answer: (req: IncomingMessage, url: URL) => Promise<Answer & { type?: string; body?: string | Buffer }>, policy = PAGE_POLICY): Server {
  const server = createServer((req, res: ServerResponse) => {
    const respond = (status: number, type: string, body: string | Buffer) => {
      res.writeHead(status, {
        "content-type": /^(?:text|application)\//.test(type) ? `${type}; charset=utf-8` : type,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "content-security-policy": policy,
      });
      res.end(body);
    };
    void (async () => {
      try {
        const port = (server.address() as { port: number } | null)?.port ?? 0;
        const host = req.headers.host ?? "";
        if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) throw new ErrorHttp(403, "this server only serves 127.0.0.1");
        const origin = req.headers.origin;
        if (origin !== undefined && origin !== `http://${host}`) throw new ErrorHttp(403, "request from another origin");
        const r = await answer(req, new URL(req.url ?? "/", `http://${host}`));
        if (r.type !== undefined) respond(r.status ?? 200, r.type, r.body ?? "");
        else if (r.html !== undefined) respond(r.status ?? 200, "text/html", r.html);
        else respond(r.status ?? 200, "application/json", JSON.stringify(r.json));
      } catch (e) {
        const status = e instanceof ErrorHttp ? e.status : e instanceof QueryError ? (e.code === "unknown_node" ? 404 : 400) : 500;
        respond(status, "application/json", JSON.stringify({ error: (e as Error).message }));
      }
    })();
  });
  return server;
}

export function createViewerServer(folder: string, options: Parameters<typeof createProjectViewer>[1] = {}): ViewerServer {
  const v = createProjectViewer(folder, options);
  const server = localServer((req, url) => v.answer(req, url));
  server.on("close", () => v.close());
  return { server, token: v.token, url: () => `http://127.0.0.1:${(server.address() as { port: number } | null)?.port ?? 0}/` };
}

/** Starts the server on `127.0.0.1` and waits for it to listen. With `port` 0, the system picks a free one. */
export function serveViewer(folder: string, port = VIEWER_PORT): Promise<ViewerServer> {
  const s = createViewerServer(folder, { findAgents: true });
  return new Promise((ok, wrong) => {
    s.server.once("error", (e: NodeJS.ErrnoException) => wrong(e.code === "EADDRINUSE" ? Object.assign(new Error(L(`port ${port} is in use: try --port <another>`, `el puerto ${port} está en uso: probá con --port <otro>`)), { code: e.code }) : e));
    s.server.listen(port, "127.0.0.1", () => ok(s));
  });
}
