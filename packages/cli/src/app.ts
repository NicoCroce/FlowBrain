import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { killChild, openCommand, PROJECT_FOLDER, readRegistry, shellLine, spawnCommand } from "@flowbrain/core";
import { APP_ICON_PNG, APP_ICON_SVG, APP_MANIFEST, APP_WORKER, appHtml, inAppHtml } from "@flowbrain/viewer";
import { onPath } from "./acp.js";
import { AGENTS, type Agent } from "./agents.js";
import { analysisProgress } from "./analysis-progress.js";
import { autostartState, setAutostart } from "./autostart.js";
import { commandLine, openConsole } from "./console.js";
import { brainCommand, PACKAGE, VERSION } from "./init.js";
import { isLocale, L, locale, saveLocale, setLocale } from "./locale.js";
import { ANALYSIS_PROMPT, analysisPrompt, menuContext, next, repoFlowbrain, type MenuContext } from "./menu.js";
import { news } from "./news.js";
import { addProjects, halfway, listFolder, noteAnalysis, projectContext, projectId, projectView, removeProject, savedProjects, searchProjects, type SavedProject, type StartedAnalysis } from "./projects.js";
import { bodyJson, createProjectViewer, ErrorHttp, FINGERPRINT, localServer, PAGE_POLICY, realPath, tokenValid, type Answer, type ProjectViewer, type ViewerServer } from "./viewer-server.js";

/**
 * `flowbrain app`: one local server for all the projects of this person. `/` is the list of projects, with everything the
 * terminal menu does; `/p/<id>/` is the viewer of one of them, the same as `flowbrain viewer --serve`. The terminal stays
 * as another way to the same thing: every action here runs the same command that is typed by hand, in a process of its own.
 *
 * It keeps a fixed port: an installed app and what the browser saved belong to an address. As the viewer's, it only listens
 * on `127.0.0.1`, only accepts its own page and asks for the token that travels in it.
 */
export const APP_PORT = 4770;

/** How this same FlowBrain is started again: what runs now, with its loaders (`tsx` in development). */
export const selfCommand = (): string[] => [process.execPath, ...process.execArgv, process.argv[1] ?? ""];

export type JobKind = "setup" | "install" | "configure" | "reindex" | "status" | "mcp" | "update";
export interface AppJob {
  id: string;
  /** The project it works on; `null` for the machine's. */
  project: string | null;
  kind: JobKind;
  status: "running" | "finished" | "failure" | "cancelled";
  started: number;
  finished?: number;
  /** Everything it wrote, by line. */
  lines: string[];
  /** Which step of the setup it is on, or stopped at. */
  step?: SetupStep;
}

/** What a project needs to work, in the only order that works: the same as the terminal's wizard. */
export type SetupStep = "machine" | "repos" | "index" | "agent" | "analysis";

/** A program of a job. */
interface Step {
  words: string[];
  step?: SetupStep;
  /** If it fails, it goes on. */
  mayFail?: boolean;
}

/** Lines kept of a job; what is dropped is said in the first one. */
const MAX_LINES = 5_000;
const MAX_JOBS = 60;

export interface AppOptions {
  token?: string;
  env?: NodeJS.ProcessEnv;
  /** How to run `flowbrain` (tests replace it). */
  self?: string[];
  openConsole?: typeof openConsole;
  /** Looks for the other agents of the machine when a project is opened. */
  findAgents?: boolean;
  /** Ends this process after answering, to start again or to stop. */
  leave?: (how: "restart" | "stop") => void;
}

const text = (v: unknown, max = 4_000): string | null => (typeof v === "string" && v.trim() && v.length <= max && !v.includes("\0") ? v.trim() : null);

export function createApp(options: AppOptions = {}): ViewerServer {
  const token = options.token ?? randomBytes(32).toString("hex"), env = options.env ?? process.env, self = options.self ?? selfCommand();
  const viewers = new Map<string, ProjectViewer>();
  const jobs: AppJob[] = [];
  const processes = new Map<string, ReturnType<typeof spawnCommand>>();

  const project = async (id: unknown): Promise<SavedProject> => {
    const p = (await savedProjects(env)).find((x) => projectId(x.path) === id);
    if (!p) throw new ErrorHttp(404, L("that project is not in the list", "ese proyecto no está en la lista"));
    return p;
  };
  const busy = (id: string | null) => jobs.find((j) => j.project === id && j.status === "running" && j.kind !== "status");

  /** Runs programs one after another as a job; it stops at the first that fails. "after" is still part of it. */
  function run(kind: JobKind, id: string | null, steps: Array<string[] | Step>, cwd: string, after?: (job: AppJob) => unknown): AppJob {
    const now = busy(id);
    if (now && kind !== "status") throw new ErrorHttp(409, L("something is already running in this project: wait for it or cancel it", "ya hay algo corriendo en este proyecto: esperá a que termine o cancelalo"));
    const job: AppJob = { id: randomBytes(6).toString("hex"), project: id, kind, status: "running", started: Date.now(), lines: [] };
    jobs.unshift(job);
    while (jobs.length > MAX_JOBS && jobs.at(-1)!.status !== "running") jobs.pop();
    let dropped = 0;
    const write = (line: string) => {
      // A live progress line rewrites itself: only its last state counts. The colors of a terminal are not text.
      job.lines.push(line.slice(line.lastIndexOf("\r") + 1).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ""));
      if (job.lines.length <= MAX_LINES) return;
      job.lines.splice(0, job.lines.length - MAX_LINES + 1);
      dropped++;
      job.lines[0] = L(`(${dropped} earlier lines not shown)`, `(${dropped} líneas anteriores no se muestran)`);
    };
    const one = (words: string[]) =>
      new Promise<number>((done) => {
        const p = spawnCommand(words[0]!, words.slice(1), { cwd, stdio: ["ignore", "pipe", "pipe"], env: { ...env, FORCE_COLOR: undefined, NO_COLOR: "1", FLOWBRAIN_LANG: locale() } });
        processes.set(job.id, p);
        for (const s of [p.stdout!, p.stderr!]) {
          let rest = "";
          s.setEncoding("utf8");
          s.on("data", (d: string) => {
            const ls = (rest + d).split(/\r?\n/);
            rest = ls.pop() ?? "";
            ls.forEach(write);
          });
          s.on("end", () => rest && write(rest));
        }
        p.on("error", (e) => {
          write(e.message);
          done(127);
        });
        p.on("close", (code) => done(code ?? 1));
      });
    void (async () => {
      let code = 0;
      for (const x of steps) {
        if (job.status !== "running") break;
        const s = Array.isArray(x) ? { words: x } : x;
        if (s.step) job.step = s.step;
        code = await one(s.words);
        if (code && s.mayFail) code = 0;
        if (code) break;
      }
      processes.delete(job.id);
      if (job.status === "running" && !code) {
        try {
          await after?.(job);
        } catch (e) {
          write((e as Error).message);
          code = 1;
        }
      }
      if (job.status === "running") job.status = code ? "failure" : "finished";
      job.finished = Date.now();
    })();
    return job;
  }
  const flowbrain = (...args: string[]) => [...self, ...args];

  /** A quick command, for its answer. */
  function ask(args: string[], cwd: string): Promise<string> {
    return new Promise((ok, wrong) => {
      const [program, ...rest] = flowbrain(...args);
      const p = spawnCommand(program!, rest, { cwd, stdio: ["ignore", "pipe", "pipe"], env: { ...env, FLOWBRAIN_LANG: locale() } });
      let out = "", errors = "";
      p.stdout!.setEncoding("utf8").on("data", (d: string) => (out += d));
      p.stderr!.setEncoding("utf8").on("data", (d: string) => (errors += d));
      p.on("error", wrong);
      p.on("close", (code) => (code ? wrong(new ErrorHttp(400, (errors || out).trim() || `exit ${code}`)) : ok(out)));
    });
  }

  async function machine() {
    const c = await menuContext(homedir());
    const dev = VERSION === "dev";
    return {
      version: VERSION,
      new: c.new,
      dev,
      repo: dev ? repoFlowbrain() : null,
      git: c.git,
      locale: locale(),
      platform: process.platform,
      agents: AGENTS.map((a) => {
        const m = a.mcp(brainCommand(env));
        return { id: a.id, name: a.name, installed: c.agents.includes(a.id), connected: c.mcpIn.includes(a.id), ...("run" in m ? { run: m.run } : { paste: m.paste, file: m.file }) };
      }),
      other: `${brainCommand(env)} serve --sync`,
      autostart: await autostartState([...self, "app", "--no-open"]),
      jobs: jobs.filter((j) => j.project === null),
    };
  }

  async function detail(id: unknown) {
    const p = await project(id), view = await projectView(p);
    if (view.state === "missing" || view.state === "broken") return { ...view, jobs: jobs.filter((j) => j.project === view.id) };
    const c = await projectContext(p.path), mine = jobs.filter((j) => j.project === view.id);
    const started = p.analysis, how = started && c.registry ? await analysisProgress(await readRegistry(c.registry), started.started) : null;
    return {
      ...view,
      // What is done of the setup: the page says it step by step, and one button does the rest.
      setup: { ...setupOf(c), ...(started?.needed && how && !how.finished ? { analysis: false } : {}) },
      ...(started && how ? { analysis: { ...started, ...how } } : {}),
      reason: next(c)?.key === "mcp" ? null : (next(c)?.reason ?? null),
      analyzed: c.brains.length > c.missingAnalysis.length,
      needsScratch: !!c.oldAnalysis?.length,
      agents: AGENTS.filter((a) => c.agents.includes(a.id)).map((a) => {
        const m = a.mcp(brainCommand(env));
        return { id: a.id, name: a.name, models: a.models, connected: c.mcpIn.includes(a.id), ...("run" in m ? {} : { paste: m.paste, file: m.file }) };
      }),
      prompt: ANALYSIS_PROMPT,
      jobs: mine,
    };
  }

  /** Which steps are done. The analysis counts from its stamp or its files, and a version may ask for it again. */
  const setupOf = (c: MenuContext): Record<SetupStep, boolean> => ({
    machine: !c.missingHooks?.length,
    repos: !!c.registry && c.brains.length > 0,
    index: !!c.registry && c.brains.length > 0 && !c.missingIndex.length && !c.oldIndex?.length,
    agent: c.mcp,
    analysis: !!c.registry && c.brains.length > 0 && !c.missingAnalysis.length && !c.oldAnalysis?.length,
  });

  /** The agent and the model the person chose for the analysis. */
  function chosen(b: Record<string, unknown>): { agent: Agent; model?: string } {
    const agent = AGENTS.find((a) => a.id === b["agent"]), model = text(b["model"], 60);
    if (!agent) throw new ErrorHttp(400, L("choose an agent", "elegí un agente"));
    if (model && !agent.models.some((m) => m.id === model)) throw new ErrorHttp(400, L(`${agent.name} has no model ${model}`, `${agent.name} no tiene el modelo ${model}`));
    return { agent, ...(model ? { model } : {}) };
  }

  /** Opens the console with the analysis and notes it, so the page can say how it is going. */
  async function startAnalysis(p: SavedProject, x: { agent: Agent; model?: string }, scratch: boolean): Promise<StartedAnalysis> {
    const words = flowbrain("menu", "--analyze", x.agent.id, ...(x.model ? ["--model", x.model] : []), ...(scratch ? ["--from-scratch"] : []), "--lang", locale());
    const c = await projectContext(p.path), needed = c.missingAnalysis.length > 0 || !!c.oldAnalysis?.length || !!p.analysis?.needed;
    const started = Date.now(), wrong = await (options.openConsole ?? openConsole)(words, p.path);
    const analysis: StartedAnalysis = { started, agent: x.agent.id, ...(x.model ? { model: x.model } : {}), scratch, ...(needed ? { needed } : {}), opened: wrong === null, ...(wrong ? { why: wrong } : {}), command: commandLine(words, p.path) };
    await noteAnalysis(projectId(p.path), analysis, env);
    return analysis;
  }

  /** The repositories the person left in, as `install` takes them. */
  function chosenRepos(b: Record<string, unknown>, p: SavedProject): string[] {
    const repos = b["repos"];
    if (!Array.isArray(repos) || !repos.length || !repos.every((x) => text(x))) throw new ErrorHttp(400, L("choose at least one repository", "elegí al menos un repositorio"));
    return ["--repos", text(b["from"]) ?? p.path, ...repos.flatMap((x) => ["--include", x as string]), b["split"] === true ? "--split" : "--single"];
  }

  /**
   * Everything the project needs to work, in order and with one click: the machine, the repos and their index (again if it
   * is of an earlier version), the agent's connection and, if the person chose who does it, the analysis in its console.
   */
  async function setup(b: Record<string, unknown>, p: SavedProject): Promise<AppJob> {
    const c = await projectContext(p.path), done = setupOf(c), who = b["agent"] === undefined ? null : chosen(b), steps: Step[] = [];
    if (!done.machine || !done.repos || c.oldIndex?.length || c.oldAnalysis?.length) steps.push({ step: "machine", words: flowbrain("setup") });
    // The machine is ready by then: `install` only does the project's part, which also renews its working rules.
    if (!done.repos) steps.push({ step: "repos", words: flowbrain("install", ...chosenRepos(b, p), "--no-hooks") });
    else if (!done.index || c.oldAnalysis?.length) steps.push({ step: "index", words: flowbrain("install", "--no-hooks") });
    const connects = who && !c.mcpIn.includes(who.agent.id) ? who.agent.mcp(brainCommand(env)) : null;
    if (connects && "run" in connects) {
      const line = shellLine(process.platform, connects.run);
      steps.push({ step: "agent", words: [line.program, ...line.args] });
    }
    if (c.registry && done.analysis && (await halfway(p, await readRegistry(c.registry)))) done.analysis = false;
    const analyze = !!who && b["analyze"] !== false && (b["scratch"] === true || !done.analysis || !!c.oldAnalysis?.length);
    if (!steps.length && !analyze) throw new ErrorHttp(409, L("there is nothing left to do", "no queda nada por hacer"));
    return run("setup", projectId(p.path), steps, p.path, async (job) => {
      if (!analyze || !who) return;
      job.step = "analysis";
      const a = await startAnalysis(p, who, b["scratch"] === true || !!c.oldAnalysis?.length);
      if (!a.opened) throw new Error(L(`The console could not be opened: ${a.why}. Run it by hand:\n${a.command}`, `No se pudo abrir la consola: ${a.why}. Corrélo a mano:\n${a.command}`));
    });
  }

  async function action(b: Record<string, unknown>) {
    const p = await project(b["id"]), id = projectId(p.path);
    if (!existsSync(p.path)) throw new ErrorHttp(409, L("the folder is not there any more", "la carpeta ya no está"));
    const folder = join(p.path, PROJECT_FOLDER), kind = b["action"];
    if (kind === "reindex") return run("reindex", id, [flowbrain("brains", "apply", "--root", folder)], p.path);
    if (kind === "status") return run("status", id, [flowbrain("status", "--root", folder)], p.path);
    if (kind === "configure") return run("configure", id, [flowbrain("install")], p.path);
    if (kind === "setup") return setup(b, p);
    if (kind === "install") return run("install", id, [flowbrain("install", ...chosenRepos(b, p))], p.path);
    if (kind === "analyze") {
      if (busy(id)) throw new ErrorHttp(409, L("wait for what is running to finish", "esperá a que termine lo que está corriendo"));
      return { ...(await startAnalysis(p, chosen(b), b["scratch"] === true)), prompt: analysisPrompt(b["scratch"] === true) };
    }
    // The person closed its console: it stops being shown as under way.
    if (kind === "forget") {
      await noteAnalysis(id, p.analysis?.needed ? { ...p.analysis, stopped: true } : null, env);
      return { ok: true };
    }
    throw new ErrorHttp(400, `no such action: ${String(kind)}`);
  }

  function update(): AppJob {
    const repo = repoFlowbrain();
    const line = shellLine(process.platform, `${brainCommand(env)} setup --mcp`);
    const steps =
      VERSION === "dev"
        ? [["git", "-C", repo, "pull", "--ff-only"], ["pnpm", "-C", repo, "install", "--frozen-lockfile"], [line.program, ...line.args]]
        : [["npm", "install", "-g", `${PACKAGE}@latest`], ["flowbrain", "setup", "--mcp"]];
    // This process still has the old code: the new one takes its place.
    return run("update", null, steps, homedir(), () => setTimeout(() => options.leave?.("restart"), 1_500));
  }

  function connect(which: unknown): AppJob {
    const a = AGENTS.find((x) => x.id === which), m = a?.mcp(brainCommand(env));
    if (!a || !m || !("run" in m)) throw new ErrorHttp(400, L("that agent is configured by hand", "ese agente se configura a mano"));
    const line = shellLine(process.platform, m.run);
    // Registering it twice is an error: the old one goes first. That there was none is not a failure.
    return run("mcp", null, [{ words: [m.remove.program, ...m.remove.args], mayFail: true }, [line.program, ...line.args]], homedir());
  }

  async function api(req: IncomingMessage, url: URL): Promise<unknown> {
    const get = req.method === "GET", q = url.searchParams, what = url.pathname.slice("/api/app/".length);
    if (get) {
      if (what === "projects") return { projects: await Promise.all((await savedProjects(env)).map(projectView)), home: homedir(), running: jobs.filter((j) => j.status === "running").map((j) => ({ project: j.project, kind: j.kind })) };
      if (what === "project") return detail(q.get("id"));
      if (what === "folder") return listFolder(text(q.get("path")) ?? homedir()).catch((e: Error) => { throw new ErrorHttp(400, e.message); });
      if (what === "machine") return machine();
      if (what === "news") return news(env);
      if (what === "questions") {
        const p = await project(q.get("id"));
        return JSON.parse(await ask(["questions", "--json", "--root", join(p.path, PROJECT_FOLDER)], p.path)) as unknown;
      }
      throw new ErrorHttp(404, "not found");
    }
    if (req.method !== "POST") throw new ErrorHttp(405, "not allowed");
    const b = await bodyJson(req);
    if (what === "import") {
      const paths = b["paths"];
      if (!Array.isArray(paths) || !paths.length || !paths.every((x) => text(x))) throw new ErrorHttp(400, L("choose a folder", "elegí una carpeta"));
      for (const x of paths as string[]) if (!existsSync(x)) throw new ErrorHttp(400, L(`folder does not exist: ${x}`, `no existe la carpeta: ${x}`));
      await addProjects(paths as string[], env);
      return { ids: (paths as string[]).map((x) => projectId(realPath(x))) };
    }
    if (what === "search") {
      const folder = text(b["folder"]);
      if (!folder || !existsSync(folder)) throw new ErrorHttp(400, L("that folder does not exist", "esa carpeta no existe"));
      const r = await searchProjects(resolve(folder)), has = new Set((await savedProjects(env)).map((x) => x.path));
      return { ...r, found: r.found.map((path) => ({ path, listed: has.has(path) })) };
    }
    if (what === "detect") {
      const folder = text(b["folder"]);
      if (!folder || !existsSync(folder)) throw new ErrorHttp(400, L("that folder does not exist", "esa carpeta no existe"));
      return JSON.parse(await ask(["brains", "detect", folder, "--json"], folder)) as unknown;
    }
    if (what === "remove") {
      const id = String(b["id"]);
      if (busy(id)) throw new ErrorHttp(409, L("something is running in this project: wait for it or cancel it", "hay algo corriendo en este proyecto: esperá a que termine o cancelalo"));
      viewers.get(id)?.close();
      viewers.delete(id);
      await removeProject(id, env);
      return { ok: true };
    }
    // The person is about to open it (the pointer is on it): its page starts to be built.
    if (what === "prepare") {
      await viewerOf(await project(b["id"])).prepare().catch(() => undefined);
      return { ok: true };
    }
    if (what === "action") return action(b);
    if (what === "cancel") {
      const j = jobs.find((x) => x.id === b["job"]), p = j && processes.get(j.id);
      if (!j || j.status !== "running") throw new ErrorHttp(404, L("it is not running any more", "ya no está corriendo"));
      j.status = "cancelled";
      if (p) killChild(p);
      return j;
    }
    if (what === "answer") {
      const p = await project(b["id"]), question = text(b["question"], 100), answer = text(b["answer"]);
      if (!question || !answer || question.startsWith("-")) throw new ErrorHttp(400, L("write an answer", "escribí una respuesta"));
      return { text: await ask(["questions", "answer", "--root", join(p.path, PROJECT_FOLDER), "--", question, answer], p.path) };
    }
    if (what === "mcp") return connect(b["agent"]);
    if (what === "update") return update();
    if (what === "locale") {
      if (!isLocale(b["lang"])) throw new ErrorHttp(400, "no such language");
      setLocale(b["lang"]);
      await saveLocale(env, b["lang"]);
      return { locale: locale() };
    }
    if (what === "autostart") return setAutostart(b["on"] === true, [...self, "app", "--no-open"]);
    if (what === "leave") {
      const how = b["how"] === "restart" ? "restart" : "stop";
      if (jobs.some((j) => j.status === "running")) throw new ErrorHttp(409, L("wait for what is running to finish", "esperá a que termine lo que está corriendo"));
      if ([...viewers.values()].some((v) => v.busy())) throw new ErrorHttp(409, L("an agent is working on a project: wait for it to finish or cancel it", "hay un agente trabajando en un proyecto: esperá a que termine o cancelalo"));
      setTimeout(() => options.leave?.(how), 200);
      return { ok: true };
    }
    throw new ErrorHttp(404, "not found");
  }

  function viewerOf(p: SavedProject): ProjectViewer {
    const id = projectId(p.path);
    let v = viewers.get(id);
    if (!v) viewers.set(id, (v = createProjectViewer(join(p.path, PROJECT_FOLDER), { token, findAgents: options.findAgents ?? true })));
    return v;
  }

  /** `/p/<id>/…`: the project's viewer, created the first time and kept, with the requests it has running. */
  async function viewer(req: IncomingMessage, url: URL): Promise<Answer> {
    const [, , id = "", ...rest] = url.pathname.split("/");
    const page = req.method === "GET" && !rest.join("");
    try {
      const p = await project(id);
      const v = viewerOf(p);
      const r = await v.answer(req, new URL(`/${rest.join("/")}${url.search}`, url));
      if (!page || r.html === undefined) return r;
      await addProjects([p.path], env, true);
      const all = (await savedProjects(env)).map((x) => ({ id: projectId(x.path), path: x.path }));
      return { html: inAppHtml(r.html, { id, projects: all.map((x) => ({ id: x.id, name: x.path.split(/[\\/]/).pop() ?? x.path, path: x.path })) }) };
    } catch (e) {
      // A page that cannot be shown leads to where it is explained and solved.
      if (page) return { html: `<!DOCTYPE html><meta charset="utf-8"><title>FlowBrain</title><script>location.replace("/#/project/"+${JSON.stringify(id.replace(/[^\w-]/g, ""))})</script>` };
      throw e;
    }
  }

  const files: Record<string, { type: string; body: string | Buffer }> = {
    "/manifest.webmanifest": { type: "application/manifest+json", body: APP_MANIFEST },
    "/sw.js": { type: "text/javascript", body: APP_WORKER },
    "/icon.svg": { type: "image/svg+xml", body: APP_ICON_SVG },
    "/icon.png": { type: "image/png", body: Buffer.from(APP_ICON_PNG, "base64") },
  };
  const server = localServer(async (req, url) => {
    if (url.pathname.startsWith("/p/")) return viewer(req, url);
    if (req.method === "GET") {
      if (url.pathname === "/api/who") return { json: { flowbrain: true, app: true, fingerprint: FINGERPRINT, process: process.pid } };
      if (files[url.pathname]) return files[url.pathname]!;
      if (url.pathname === "/") return { html: appHtml({ token, locale: locale() }) };
    }
    if (!url.pathname.startsWith("/api/app/")) throw new ErrorHttp(404, "not found");
    if (!tokenValid(req, token)) throw new ErrorHttp(403, L("the page is from another session: reload it", "la página es de otra sesión: recargala"));
    return { json: await api(req, url) };
  }, `${PAGE_POLICY.replace("img-src data:", "img-src data: 'self'")}; manifest-src 'self'; worker-src 'self'`);
  server.on("close", () => {
    viewers.forEach((v) => v.close());
    processes.forEach((p) => killChild(p));
  });
  return { server, token, url: () => `http://localhost:${(server.address() as { port: number } | null)?.port ?? 0}/` };
}

/** Who is on the app's port: `app` when it is this same version of the app, `old` another one, or something else. */
export async function whoIsThere(port: number): Promise<"app" | "old" | "other" | null> {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/who`, { signal: AbortSignal.timeout(1_500) });
    const j = (await r.json()) as { app?: boolean; fingerprint?: string };
    return j.app ? (j.fingerprint === FINGERPRINT ? "app" : "old") : "other";
  } catch (e) {
    return (e as { cause?: { code?: string } }).cause?.code === "ECONNREFUSED" ? null : "other";
  }
}

export const openInBrowser = (url: string) => {
  const o = openCommand(process.platform, url);
  spawnCommand(o.command, o.args, { stdio: "ignore", detached: true }).on("error", () => {}).unref();
};

/** `flowbrain app`: starts it, or opens the one that already runs. */
export async function app(o: { port?: number; open?: boolean; replace?: boolean; path?: string } = {}): Promise<number> {
  const port = o.port ?? APP_PORT, url = `http://localhost:${port}/`;
  const out = (s: string) => process.stdout.write(s);
  if (!o.replace) {
    const there = await whoIsThere(port);
    if (there === "app" || there === "old") {
      if (o.open !== false) openInBrowser(url + (o.path ?? ""));
      out(
        there === "app"
          ? L(`FlowBrain was already running: ${url}\n`, `FlowBrain ya estaba corriendo: ${url}\n`)
          : L(`FlowBrain was already running with older code: ${url}\nRestart it from Settings to use this version.\n`, `FlowBrain ya estaba corriendo con código anterior: ${url}\nReinicialo desde Ajustes para usar esta versión.\n`),
      );
      return 0;
    }
  }
  const leave = (how: "restart" | "stop") => {
    if (how === "restart") {
      const words = [...(VERSION !== "dev" && onPath("flowbrain") ? ["flowbrain"] : selfCommand()), "app", "--no-open", "--replace", "--port", String(port)];
      // It outlives this process, and waits for the port.
      if (process.platform === "win32") spawnCommand(words[0]!, words.slice(1), { stdio: "ignore", detached: true, windowsHide: true }).unref();
      else spawn(words[0]!, words.slice(1), { stdio: "ignore", detached: true }).unref();
    }
    s.server.close(() => process.exit(0));
    s.server.closeAllConnections();
    setTimeout(() => process.exit(0), 2_000).unref();
  };
  const s = createApp({ leave });
  for (let i = 0; ; i++) {
    try {
      await new Promise<void>((ok, wrong) => {
        s.server.once("error", wrong);
        s.server.listen(port, "127.0.0.1", () => {
          s.server.off("error", wrong);
          ok();
        });
      });
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EADDRINUSE") throw e;
      if (o.replace && i < 40) {
        await new Promise((r) => setTimeout(r, 250));
        continue;
      }
      throw new Error(L(`port ${port} is taken by another program: try --port <another>`, `el puerto ${port} lo usa otro programa: probá con --port <otro>`));
    }
  }
  out(L(`FlowBrain at ${url}\nOnly this machine can open it. Ctrl+C to close it.\n`, `FlowBrain en ${url}\nSolo esta máquina puede abrirlo. Ctrl+C para cerrarlo.\n`));
  if (o.open !== false) openInBrowser(url + (o.path ?? ""));
  return -1;
}
