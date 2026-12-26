import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { emitKeypressEvents } from "node:readline";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { findRegistry, openCommand, pathEntries, readRegistry, resolveOnWindows, shellLine, spawnCommand } from "@flowbrain/core";
import { analysisOutdated, hasAnalysis, indexOutdated } from "./state.js";
import { AGENTS, agentsWithMcp, analyzeWith, CONFIGS_MCP, connectMcp, chooseAgent, type Agent } from "./agents.js";
import { VIEWER_FILE } from "./brains.js";
import { brainCommand, missingHooks, PACKAGE, VERSION } from "./init.js";
import { claudeSettings, hooksNotice } from "./agent-setup.js";
import { wizard } from "./wizard.js";
import { setLocale, saveLocale, locale, L, type Locale } from "./locale.js";
import { closeServer, realDeps, prepareViewer, type ViewerResult } from "./local-viewer.js";
import { noteProject } from "./projects.js";
import { askQuestions, readBrainQuestions, type OpenQuestion } from "./questions.js";

/**
 * `flowbrain` with no arguments (or `flowbrain menu`): a terminal menu with what can be done in the project
 * you are standing in. The options depend on the state: without `.flowbrain/` the first thing is to set it up; with it,
 * analyze, reindex, open the viewer. Each option runs the same commands that can be typed by hand.
 */

export type Key = "configure" | "analyze" | "questions" | "reindex" | "app" | "viewer" | "status" | "mcp" | "update" | "locale" | "exit";

export interface Option {
  key: Key;
  title: string;
  detail: string;
}

export interface MenuContext {
  /** Project folder: the one that has `.flowbrain/`, or the current one if it is not set up yet. */
  project: string;
  /** Registry folder (`.flowbrain/`), if it exists. */
  registry: string | null;
  brains: string[];
  /** Brains without a compiled index (`_build/graph.json`) and without a model analysis (`profile.md`). */
  missingIndex: string[];
  /** Brains indexed by an earlier FlowBrain (they do not see external effects, …): they are reindexed before analyzing. */
  oldIndex?: string[];
  missingAnalysis: string[];
  /** Brains analyzed by an earlier FlowBrain whose analysis this version replaced (`ANALYSIS_VERSION`): analyze them again from scratch. */
  oldAnalysis?: string[];
  viewer: string | null;
  /** Questions the analysis wrote in the brains' files and no person answered yet (dec. 327); the unconfirmed connections are added when going through them. */
  questions?: number;
  /** Whether any agent already has FlowBrain's MCP server, and which ones. */
  mcp: boolean;
  mcpIn: Agent["id"][];
  /** Claude Code's events without FlowBrain's hook (dec. 390); empty without Claude Code. */
  missingHooks?: string[];
  /** Installed coding agents (see `AGENTS`). */
  agents: Agent["id"][];
  git: boolean;
  version: string;
  /** Latest version published on npm, if newer than the one running; null if up to date, "dev" or it could not be determined. */
  new: string | null;
}

/** What the menu needs from the world: run commands and talk to the person. Tests replace it. */
export interface Environment {
  /** Runs `flowbrain <args>` in `cwd` and returns its output. */
  flowbrain(args: string[], cwd: string): Promise<{ code: number; stdout: string; stderr: string }>;
  /** Runs a program with the terminal attached (Claude Code, git, pnpm) and returns its exit code. */
  run(program: string, args: string[], cwd: string, env?: Record<string, string>): Promise<number>;
  write(text: string): void;
  /** A key: `up`, `down`, `enter`, `quit`, or a digit. */
  key(): Promise<string>;
  ask(question: string): Promise<string>;
  clean(): void;
  /** How to read the project state (tests fix it; by default, `menuContext`). */
  context?: (cwd: string) => Promise<MenuContext>;
  /** Reuses, starts or discards the viewer on localhost (by default, the real `prepareViewer`). */
  localViewer?: (registryPath: string) => Promise<ViewerResult>;
  /** Opens the app with all the projects (by default, the real one). */
  openApp?: (registry: string | null) => Promise<void>;
  /** Waits for the Ctrl+C that stops the viewer (by default, the process's SIGINT). */
  waitForCut?: () => Promise<void>;
  /** Stores the language chosen in the menu and returns where (by default, `saveLocale` in the person's preferences). */
  saveLocale?: (lang: Locale) => Promise<string | null>;
}

/**
 * The request for the agent that analyzes: it goes to the model, so always in English. The agent coordinates (dec. 321): it
 * plans with `flowbrain plan`, delegates each repo, brain and batch of features to a subagent and only reindexes, asks the
 * connection questions and reports. Codex delegates only when asked explicitly: hence the explicit request.
 */
export const ANALYSIS_PROMPT = [
  "Run the full FlowBrain analysis of this project as its coordinator. First read in full the instructions printed by `flowbrain plan --guide` and follow them, in order and without skipping steps.",
  "I explicitly ask you to use subagents and parallel agent work: plan with `flowbrain plan --json`, then launch one `flowbrain-study` subagent per repo (one wave at a time, every subagent of a wave in the same message), reindex each brain once per wave, then one `flowbrain-features` per brain and one `flowbrain-specs` per batch of features. Give each subagent only its task, never this conversation. If you cannot launch subagents, do the same tasks yourself one by one, as the guide says.",
  "Analyze the communication between services yourself: before declaring a connection, ask me all the questions together and wait for my answer.",
  "When you finish, run `flowbrain brains viewer` and `flowbrain plan --done`, and give me a short report of what changed in each brain. Then ask me the questions `flowbrain questions` lists (what you could not determine from the code): all together if they are few, by the group I pick if they are many. They do not block the analysis, and what I do not answer stays there for the next run.",
].join("\n");

/**
 * What a from-scratch analysis adds to the request (dec. 322): every repo is studied again and what the model wrote is
 * rewritten, not patched; what a person confirmed stays.
 */
export const FROM_SCRATCH_PROMPT = [
  "Start FROM SCRATCH, as if FlowBrain had never analyzed this project: plan with `flowbrain plan --json --all` so every repo is studied again, and tell each study subagent to rewrite (not patch) the existing profile, extractors, notes and checks of its repo from the code. Then review the connections, features and specifications again in full.",
  "Never delete what a person confirmed: connections with `origin: person`, curated pages and approvals that still match the code stay as they are.",
].join("\n");

/** The request for the coordinator: the full analysis, from scratch or not. */
export const analysisPrompt = (fromScratch: boolean) => (fromScratch ? `${ANALYSIS_PROMPT}\n${FROM_SCRATCH_PROMPT}` : ANALYSIS_PROMPT);

/** What starting from scratch means, for the person: the same text in the question and in the notice after an update. */
export const fromScratchExplanation = () =>
  L(
    "From scratch is as if FlowBrain had never been installed: it studies every repo again and rewrites the profiles, the extractors, the notes and the checks, then the connections, the features and the specifications. What a person confirmed (confirmed connections, curated pages, approvals) is kept. It takes long: about as long as the first analysis.\n",
    "Desde cero es como si FlowBrain nunca se hubiera instalado: vuelve a estudiar cada repo y reescribe los perfiles, los extractores, las notas y los controles, y después las conexiones, las funcionalidades y las especificaciones. Lo que confirmó una persona (conexiones confirmadas, páginas curadas, aprobaciones) se conserva. Tarda: más o menos lo mismo que el primer análisis.\n",
  );

/** Is `a` a later version than `b`? Compares major.minor.patch; a version with a suffix (`-stage`) never wins. */
export function isNewer(a: string, b: string): boolean {
  const parts = (v: string) => (/^\d+\.\d+\.\d+$/.test(v) ? v.split(".").map(Number) : null);
  const x = parts(a), y = parts(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! > y[i]!;
  return false;
}

let lastCache: Promise<string | null> | undefined;
/**
 * The latest version published on npm, once per menu session; without network or if it takes long, null (the menu does not wait). With
 * `FLOWBRAIN_NO_UPDATE_CHECK` defined it does not query: null without going out to the network.
 */
export function lastPublished(env: NodeJS.ProcessEnv = process.env, again = false): Promise<string | null> {
  if (env["FLOWBRAIN_NO_UPDATE_CHECK"] !== undefined) return Promise.resolve(null);
  // The app runs for days: it asks again.
  if (again) lastCache = undefined;
  lastCache ??= fetch(`https://registry.npmjs.org/${PACKAGE.replace("/", "%2f")}/latest`, { signal: AbortSignal.timeout(2000) })
    .then((r) => (r.ok ? (r.json() as Promise<{ version?: string }>) : null))
    .then((j) => j?.version ?? null)
    .catch(() => null);
  return lastCache;
}

export async function menuContext(
  cwd: string,
  environment: { hasCommand(displayName: string): boolean; mcpConfig?: string[]; settings?: string; last?: () => Promise<string | null> } = { hasCommand: hasCommand },
): Promise<MenuContext> {
  const registry = await findRegistry(cwd);
  let list: Array<{ name: string; root: string }> = [];
  if (registry) {
    try {
      list = (await readRegistry(registry)).brains.map((c) => ({ name: c.name, root: c.root }));
    } catch {
      list = [];
    }
  }
  const brains = list.map((c) => c.name);
  const viewer = registry && existsSync(join(registry, VIEWER_FILE)) ? join(registry, VIEWER_FILE) : null;
  const mcpIn = await agentsWithMcp(environment.mcpConfig ?? CONFIGS_MCP());
  return {
    project: registry ? dirname(registry) : resolve(cwd),
    registry: registry,
    brains: brains,
    missingIndex: list.filter((c) => !existsSync(join(c.root, "_build/graph.json"))).map((c) => c.name),
    oldIndex: list.filter((c) => indexOutdated(c.root)).map((c) => c.name),
    missingAnalysis: list.filter((c) => !hasAnalysis(c.root)).map((c) => c.name),
    oldAnalysis: list.filter((c) => analysisOutdated(c.root)).map((c) => c.name),
    viewer: viewer,
    questions: (await Promise.all(list.map((c) => readBrainQuestions(c.root).catch(() => [])))).flat().filter((q) => !q.answer).length,
    mcp: mcpIn.length > 0,
    mcpIn: mcpIn,
    missingHooks: environment.hasCommand("claude") ? await missingHooks(environment.settings ?? claudeSettings()) : [],
    agents: AGENTS.filter((a) => environment.hasCommand(a.command)).map((a) => a.id),
    git: environment.hasCommand("git"),
    version: VERSION,
    new: await (async () => {
      if (VERSION === "dev") return null;
      const u = await (environment.last ?? lastPublished)();
      return u && isNewer(u, VERSION) ? u : null;
    })(),
  };
}

export function options(c: MenuContext): Option[] {
  const ready = !!c.registry;
  const out: Option[] = [
    ready
      ? {
          key: "configure",
          title: L("Set up / update this project", "Actualizar la configuración"),
          detail: L("command, hooks and Claude Code commands up to date, and reindexes the brains in flowbrain.yaml", "comando, hooks y comandos de Claude Code al día, y reindexa los cerebros de flowbrain.yaml"),
        }
      : { key: "configure", title: L("Set up / update this project", "Configurar este proyecto"), detail: L("detects the subrepositories, builds the brains and indexes everything", "detecta los subrepositorios, arma los cerebros e indexa todo") },
    {
      key: "analyze",
      title: L("Analyze the whole project", "Analizar el proyecto completo"),
      detail: c.agents.length
        ? L(
            `the agent you pick studies each repo, joins the services and completes the features and their specifications${ready ? "" : " (sets it up first)"}`,
            `el agente que elijas estudia cada repo, une los servicios y completa las funcionalidades y sus especificaciones${ready ? "" : " (antes lo configura)"}`,
          )
        : L("Claude Code, Codex or OpenCode not found: I give you the instructions for the agent you use", "no encontré Claude Code, Codex ni OpenCode: te doy las instrucciones para el agente que uses"),
    },
  ];
  if (ready && c.questions)
    out.push({
      key: "questions",
      title: L(`Answer the open questions (${c.questions})`, `Responder las preguntas abiertas (${c.questions})`),
      detail: L("what the analysis could not tell from the code and only you know, one by one; the next analysis applies your answers", "lo que el análisis no pudo saber leyendo el código y solo vos sabés, de a una; el próximo análisis aplica tus respuestas"),
    });
  if (ready) out.push({ key: "reindex", title: L("Re-index", "Reindexar"), detail: L("runs parsers and extractors again and regenerates the viewer", "vuelve a correr parsers y extractores y regenera el visor") });
  if (c.viewer)
    out.push({
      key: "viewer",
      title: L("Open the viewer", "Abrir el visor"),
      detail: L("opens it on localhost to see and fix: features, screens, fidelity, impact and 3D map", "lo abre en localhost para ver y corregir: funcionalidades, pantallas, fidelidad, impacto y mapa 3D"),
    });
  if (ready) out.push({ key: "status", title: L("See status", "Ver estado"), detail: L("repos up to date, counts and known gaps of each brain", "repos al día, conteos y huecos conocidos de cada cerebro") });
  const connected = AGENTS.filter((a) => c.mcpIn.includes(a.id)).map((a) => a.name).join(", ");
  out.push(
    {
      key: "mcp",
      title: L("Connect an agent (MCP)", "Conectar un agente (MCP)"),
      detail: c.mcp
        ? L(`connected in ${connected}; add another or register it again`, `conectado en ${connected}; suma otro o lo registra de nuevo`)
        : L("registers the FlowBrain MCP server in Claude Code, Codex or OpenCode, for all your projects", "registra el servidor MCP de FlowBrain en Claude Code, Codex u OpenCode, para todos tus proyectos"),
    },
    {
      key: "update",
      title: L("Update FlowBrain", "Actualizar FlowBrain"),
      detail:
        c.version === "dev"
          ? L("pulls the latest version from the FlowBrain repo and installs it", "trae la última versión del repo de FlowBrain y la instala")
          : c.new
            ? L(`you have ${c.version}: installs ${c.new}, the new one, and registers the MCP again`, `tenés la ${c.version}: instala la ${c.new}, la nueva, y vuelve a registrar el MCP`)
            : L(`version ${c.version}: installs the latest published one`, `versión ${c.version}: instala la última publicada`),
    },
    { key: "locale", title: L("Language: English · switch to Español", "Idioma: castellano · cambiar a English"), detail: L("saved for the next times", "queda guardado para las próximas veces") },
    // At the end: the numbers of the others do not move.
    { key: "app", title: L("Open the app", "Abrir la aplicación"), detail: L("all your projects in one window, with these same actions", "todos tus proyectos en una ventana, con estas mismas acciones") },
    { key: "exit", title: L("Quit", "Salir"), detail: "" },
  );
  return out;
}

/**
 * The next step, in the only order that works: repos → index → analysis. Each one needs what the previous one
 * leaves (the analysis measures what the parsers already read). The MCP blocks nothing, it goes last.
 */
export function next(c: MenuContext): { key: Key; reason: string } | null {
  const names = (xs: string[]) => (xs.length === c.brains.length && xs.length > 1 ? L("all the brains", "todos los cerebros") : xs.join(", "));
  if (!c.registry || !c.brains.length) return { key: "configure", reason: L("the project is not set up", "el proyecto no está configurado") };
  // The from-scratch analysis indexes first: it also covers a missing or outdated index.
  if (c.oldAnalysis?.length)
    return { key: "analyze", reason: L(`this FlowBrain version requires analyzing ${names(c.oldAnalysis)} again from scratch`, `esta versión de FlowBrain requiere volver a analizar ${names(c.oldAnalysis)} desde cero`) };
  if (c.missingIndex.length) return { key: "reindex", reason: L(`${names(c.missingIndex)} not indexed yet`, `falta indexar ${names(c.missingIndex)}`) };
  if (c.oldIndex?.length) return { key: "reindex", reason: L(`${names(c.oldIndex)} indexed by an earlier FlowBrain whose index format changed`, `${names(c.oldIndex)} lo indexó un FlowBrain anterior y cambió el formato del índice`) };
  if (c.missingAnalysis.length) return { key: "analyze", reason: L(`full analysis missing in ${names(c.missingAnalysis)}`, `falta el análisis completo en ${names(c.missingAnalysis)}`) };
  if (!c.mcp) return { key: "mcp", reason: L("no agent queries FlowBrain yet", "ningún agente consulta FlowBrain todavía") };
  return null;
}

const BOLD = "\x1b[1m", DIM = "\x1b[2m", INVERSE = "\x1b[7m", END = "\x1b[0m";

export function draw(c: MenuContext, ops: Option[], chosen: number): string {
  const status = c.registry
    ? `${c.brains.length} ${c.brains.length === 1 ? L("brain", "cerebro") : L("brains", "cerebros")}${c.brains.length ? `: ${c.brains.join(", ")}` : ""}`
    : L("not set up", "sin configurar");
  const lines = [
    `${BOLD}FlowBrain${END} ${DIM}${c.version}${END}`,
    ...(c.new
      ? [L(`${BOLD}New version ${c.new} available${END} (you have ${c.version}): I recommend Update FlowBrain`, `${BOLD}Hay una versión nueva: ${c.new}${END} (tenés la ${c.version}): te recomiendo Actualizar FlowBrain`)]
      : []),
    L(`${DIM}Project:${END} ${c.project}`, `${DIM}Proyecto:${END} ${c.project}`),
    L(`${DIM}Status:${END}  ${status} · MCP ${c.mcp ? "connected" : "not connected"}`, `${DIM}Estado:${END}   ${status} · MCP ${c.mcp ? "conectado" : "sin conectar"}`),
    ...[hooksNotice(c.missingHooks ?? [])].flatMap((n) => (n ? [`${BOLD}${L("Notice:", "Aviso:")}${END} ${n}`] : [])),
    ...(() => {
      const s = next(c);
      const o = s && ops.find((x) => x.key === s.key);
      return s && o ? [`${BOLD}${L("Next step:", "Siguiente paso:")}${END} ${o.title} (${s.reason})`] : c.missingHooks?.length ? [] : [`${DIM}${L("All up to date.", "Todo al día.")}${END}`];
    })(),
    "",
    ...ops.map((o, i) => {
      const n = o.key === "exit" ? "q" : String(i + 1);
      const row = `${n}. ${o.title}`;
      return i === chosen ? `${INVERSE} ${row} ${END}  ${DIM}${o.detail}${END}` : `  ${row}  ${DIM}${o.detail}${END}`;
    }),
    "",
    `${DIM}${L("↑/↓ and Enter, or the number. q to quit.", "↑/↓ y Enter, o el número. q para salir.")}${END}`,
  ];
  return lines.join("\n") + "\n";
}

/** Picks an option with the arrows, Enter or its number. */
export async function choose(c: MenuContext, ops: Option[], e: Environment): Promise<Option> {
  // It starts standing on the next recommended step: Enter does it.
  const s = next(c);
  let i = Math.max(0, s ? ops.findIndex((o) => o.key === s.key) : 0);
  for (;;) {
    e.clean();
    e.write(draw(c, ops, i));
    const t = await e.key();
    if (t === "exit") return ops.find((o) => o.key === "exit")!;
    if (t === "up") i = (i - 1 + ops.length) % ops.length;
    else if (t === "down") i = (i + 1) % ops.length;
    else if (t === "enter") return ops[i]!;
    else if (/^[1-9]$/.test(t) && Number(t) <= ops.length) return ops[Number(t) - 1]!;
  }
}

export const isYes = (r: string) => /^(s|si|sí|y|yes)$/i.test(r.trim());
/** Yes by default: Enter also counts. */
export const isYesByDefault = (r: string) => !/^(n|no)$/i.test(r.trim());

/** Runs an option. Returns false to exit. */
export async function action(o: Option, c: MenuContext, e: Environment): Promise<boolean> {
  const show = (r: { stdout: string; stderr: string }) => e.write(r.stdout + (r.stderr ? r.stderr : ""));
  switch (o.key) {
    case "exit":
      return false;
    case "configure":
      if (!c.registry) {
        await wizard(c, e);
        break;
      }
      e.write(L("Updating the machine and reindexing…\n", "Actualizando la máquina y reindexando…\n"));
      show(await e.flowbrain(["install"], c.project));
      break;
    case "analyze": {
      if (!c.registry) {
        // The analysis needs the brains and the index: the wizard builds them and offers the analysis at the end.
        e.write(L("The project has to be set up before analyzing it.\n", "Antes de analizar hay que configurar el proyecto.\n"));
        await wizard(c, e);
        break;
      }
      // A version that raised ANALYSIS_VERSION requires starting from scratch; otherwise, with an analysis already
      // there, the person decides (no by default). Without an analysis it is already from scratch: nothing to ask.
      let fromScratch = !!c.oldAnalysis?.length;
      if (fromScratch) e.write(L("This FlowBrain version requires analyzing the whole project again from scratch.\n", "Esta versión de FlowBrain requiere volver a analizar todo el proyecto desde cero.\n") + fromScratchExplanation());
      else if (c.brains.length > c.missingAnalysis.length) {
        e.write(fromScratchExplanation());
        fromScratch = isYes(await e.ask(L("The project already has an analysis. Start from scratch? (y/N) ", "El proyecto ya tiene un análisis. ¿Empiezo desde cero? (s/N) ")));
      }
      await startAnalysis(c, e, fromScratch);
      break;
    }
    case "questions":
      await goThroughQuestions(c, e);
      break;
    case "reindex":
      e.write(L("Reindexing…\n", "Reindexando…\n"));
      show(await e.flowbrain(["brains", "apply"], c.project));
      break;
    case "viewer":
      await openViewer(c, e);
      break;
    case "app":
      await openApp(c, e);
      break;
    case "status":
      show(await e.flowbrain(["status"], c.project));
      break;
    case "mcp":
      await connectMcp(c, e);
      break;
    case "update":
      return update(c, e);
    case "locale":
      await changeLocale(e);
      break;
  }
  return true;
}

/** Indexes what is missing or outdated and opens the agent the person picks with the full analysis. */
async function startAnalysis(c: MenuContext, e: Environment, fromScratch: boolean, picked?: Agent, model?: string): Promise<void> {
  if (c.missingIndex.length || c.oldIndex?.length) {
    e.write(L("First indexing what is missing…\n", "Primero indexo lo que falta…\n"));
    const r = await e.flowbrain(["brains", "apply"], c.project);
    e.write(r.stdout + (r.stderr ? r.stderr : ""));
  }
  const agent = picked ?? (await chooseAgent(c, e, "analyze"));
  await analyzeWith(agent, analysisPrompt(fromScratch), c, e, model);
  // Whatever the agent asked or did not, FlowBrain asks what is still open (dec. 328): it does not depend on the model.
  if (agent) await offerQuestions(c, e);
}

/** `flowbrain menu --analyze <agent>`: what the app opens in a console. The person already chose everything there. */
export async function analyzeNow(cwd: string, e: Environment, agent: string, fromScratch: boolean, model?: string): Promise<void> {
  const c = await (e.context ?? menuContext)(cwd), a = AGENTS.find((x) => x.id === agent);
  if (!c.registry || !a) {
    e.write(c.registry ? L(`No such agent: ${agent}\n`, `No existe el agente: ${agent}\n`) : L("The project has to be set up before analyzing it.\n", "Antes de analizar hay que configurar el proyecto.\n"));
    return;
  }
  if (model && !a.models.some((m) => m.id === model)) return e.write(L(`${a.name} has no model ${model}\n`, `${a.name} no tiene el modelo ${model}\n`));
  await startAnalysis(c, e, fromScratch || !!c.oldAnalysis?.length, a, model);
}

/** The questions as the command lists them; none if it fails (a project without an index yet). */
async function openQuestions(c: MenuContext, e: Environment): Promise<OpenQuestion[]> {
  const r = await e.flowbrain(["questions", "--json"], c.project);
  if (r.code !== 0) return [];
  try {
    const list = (JSON.parse(r.stdout) as { questions?: OpenQuestion[] }).questions;
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** Goes through the open questions with the person, in the menu's terminal: each answer is written by `flowbrain questions answer`. */
async function goThroughQuestions(c: MenuContext, e: Environment): Promise<void> {
  await askQuestions({
    list: () => openQuestions(c, e),
    answer: async (id, text) => {
      const r = await e.flowbrain(["questions", "answer", id, text], c.project);
      if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
      return r.stdout;
    },
    ask: (q) => e.ask(q),
    write: (t) => e.write(t),
  });
}

/** After the analysis: if questions are left for a person, offers to go through them now (yes by default). */
async function offerQuestions(c: MenuContext, e: Environment): Promise<void> {
  const open = (await openQuestions(c, e)).filter((q) => q.status === "open" && (q.source !== "connection" || q.connection)).length;
  if (!open) return;
  const now = await e.ask(
    L(
      `\nThe analysis left ${open} ${open === 1 ? "question" : "questions"} only a person can answer. Go through ${open === 1 ? "it" : "them"} now? You can skip any and stop whenever you want. (Y/n) `,
      `\nEl análisis dejó ${open} ${open === 1 ? "pregunta" : "preguntas"} que solo una persona puede responder. ¿${open === 1 ? "La" : "Las"} recorremos ahora? Podés saltear las que quieras y cortar cuando quieras. (S/n) `,
    ),
  );
  if (isYesByDefault(now)) await goThroughQuestions(c, e);
  else e.write(L("They stay in the list: this menu's \"Answer the open questions\" or flowbrain questions ask.\n", "Quedan en la lista: \"Responder las preguntas abiertas\" de este menú o flowbrain questions ask.\n"));
}

/** Changes the menu language (English ↔ Spanish), stores it and says where. The menu redraws in the new language. */
async function changeLocale(e: Environment): Promise<void> {
  const fresh: Locale = locale() === "es" ? "en" : "es";
  setLocale(fresh);
  let where: string | null = null;
  try {
    where = await (e.saveLocale ?? ((i: Locale) => saveLocale(process.env, i)))(fresh);
  } catch (x) {
    e.write(L(`Could not save the preference: ${(x as Error).message}\n`, `No pude guardar la preferencia: ${(x as Error).message}\n`));
  }
  e.write(
    where
      ? L(`Language: English. Saved in ${where}.\n`, `Idioma: castellano. Quedó guardado en ${where}.\n`)
      : L("Language: English (only for this session: there is nowhere to save it).\n", "Idioma: castellano (solo por esta vez: no hay dónde guardarlo).\n"),
  );
}

/** Opens a URL or a file in the default application: `open` (macOS), `cmd /c start` (Windows), `xdg-open` (Linux). */
const opener = (target: string, e: Environment, cwd: string) => {
  const o = openCommand(process.platform, target);
  return e.run(o.command, o.args, cwd);
};

/** Ctrl+C while the viewer runs: it stops it and goes back to the menu instead of closing FlowBrain. */
const waitForSigint = () => new Promise<void>((ok) => process.once("SIGINT", () => ok()));

/**
 * The viewer served on localhost (decision 198): reuses this registry's if it already runs with the same code, otherwise starts one and leaves it
 * running until Ctrl+C. If it cannot, it opens the static file and says why.
 */
export async function openViewer(c: MenuContext, e: Environment): Promise<void> {
  const r: ViewerResult = c.registry
    ? await (e.localViewer ?? ((reg) => prepareViewer(reg, realDeps(reg))))(c.registry).catch((x: Error) => ({ mode: "static" as const, reason: x.message }))
    : { mode: "static", reason: L("the project has no .flowbrain/", "el proyecto no tiene .flowbrain/") };
  if (r.mode === "reuses") {
    await opener(r.url, e, c.project);
    e.write(
      L(
        `A FlowBrain viewer was already running for this project: opened ${r.url}\nI did not start another one. Stop it with Ctrl+C in the terminal where it was opened.\n`,
        `Ya había un visor de FlowBrain corriendo para este proyecto: abrí ${r.url}\nNo levanté otro. Se corta con Ctrl+C en la terminal donde se abrió.\n`,
      ),
    );
    return;
  }
  if (r.mode === "new") {
    await opener(r.url, e, c.project);
    e.write(
      [
        L(`Editable viewer at ${r.url}`, `Visor con edición en ${r.url}`),
        L(`Only this machine can open it. What you fix there is written to ${c.registry}.`, `Solo esta máquina puede abrirlo. Lo que se corrige ahí se escribe en ${c.registry}.`),
        L("It keeps running while you use it: Ctrl+C stops it and you go back to the menu.", "Queda corriendo mientras lo uses: Ctrl+C lo corta y volvés al menú."),
        ...(r.old ?? []).map((u) =>
          L(
            `There was a viewer of this project with older code at ${u}: I did not reuse it (it shows the old screens). Close it with Ctrl+C in its terminal.`,
            `Había un visor de este proyecto con código anterior en ${u}: no lo reusé (muestra las pantallas viejas). Cerralo con Ctrl+C en su terminal.`,
          ),
        ),
        "",
      ].join("\n"),
    );
    await (e.waitForCut ?? waitForSigint)();
    await closeServer(r.server);
    e.write(L("\nViewer closed.\n", "\nVisor cerrado.\n"));
    return;
  }
  if (!c.viewer) {
    e.write(
      L(
        `Could not open the viewer on localhost: ${r.reason}.\nThere is no static file either (flowbrain.html): pick Re-index to generate it.\n`,
        `No pude abrir el visor en localhost: ${r.reason}.\nTampoco hay archivo estático (flowbrain.html): elegí Reindexar para generarlo.\n`,
      ),
    );
    return;
  }
  await opener(c.viewer, e, c.project);
  e.write(
    L(
      `Could not open the viewer on localhost: ${r.reason}.\nOpened the static file, which shows the same but does not save fixes: ${c.viewer}\n` +
        "To fix things from the page: flowbrain viewer --serve --port <another>\n",
      `No pude abrir el visor en localhost: ${r.reason}.\nAbrí el archivo estático, que muestra lo mismo pero no guarda correcciones: ${c.viewer}\n` +
        "Para corregir desde la página: flowbrain viewer --serve --port <otro>\n",
    ),
  );
}

/**
 * The app with all the projects. It starts on its own and stays running after the menu closes: it is stopped from its own
 * Settings. This project is added to its list.
 */
async function openApp(c: MenuContext, e: Environment): Promise<void> {
  if (e.openApp) return e.openApp(c.registry);
  const { APP_PORT, openInBrowser, selfCommand, whoIsThere } = await import("./app.js");
  if (c.registry) await noteProject(c.registry);
  const url = `http://localhost:${APP_PORT}/`;
  if (!(await whoIsThere(APP_PORT))) {
    const [program, ...args] = [...selfCommand(), "app", "--no-open", "--lang", locale()];
    spawnCommand(program!, args, { stdio: "ignore", detached: true, windowsHide: true }).on("error", () => {}).unref();
    for (let i = 0; i < 60 && !(await whoIsThere(APP_PORT)); i++) await new Promise((r) => setTimeout(r, 250));
  }
  const there = await whoIsThere(APP_PORT);
  if (there !== "app" && there !== "old") {
    e.write(L(`The app could not start on port ${APP_PORT}: run flowbrain app to see why.\n`, `La aplicación no pudo arrancar en el puerto ${APP_PORT}: corré flowbrain app para ver por qué.\n`));
    return;
  }
  openInBrowser(url);
  e.write(L(`FlowBrain is open at ${url}\nIt keeps running when you close this menu; it is stopped from its Settings.\n`, `FlowBrain está abierto en ${url}\nSigue corriendo cuando cerrás este menú; se detiene desde sus Ajustes.\n`));
}

/** FlowBrain repo when running from the code (version "dev"). */
export const repoFlowbrain = () => resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

/** Updates FlowBrain. Returns false when the new version's menu took over (this one, with the old code, closes). */
async function update(c: MenuContext, e: Environment): Promise<boolean> {
  if (c.version !== "dev") {
    const last = c.new ?? (await lastPublished());
    if (last && !isNewer(last, c.version)) {
      e.write(L(`You already have the latest published version (${c.version}).\n`, `Ya tenés la última versión publicada (${c.version}).\n`));
      return true;
    }
    if (!isYes(await e.ask(L(`I will install the latest published version (npm install -g ${PACKAGE}@latest). Continue? (y/N) `, `Voy a instalar la última versión publicada (npm install -g ${PACKAGE}@latest). ¿Sigo? (s/N) `)))) return true;
    if ((await e.run("npm", ["install", "-g", `${PACKAGE}@latest`], c.project)) !== 0) {
      e.write(L("npm could not install it: check the message above.\n", "npm no pudo instalarla: revisá el mensaje de arriba.\n"));
      return true;
    }
    // The new binary brings the machine up to date and registers the MCP again with its version (the old one would stay pinned).
    await e.run("flowbrain", ["setup", "--mcp"], c.project);
    return continueInNewVersion(c, e, "flowbrain", []);
  }
  const repo = repoFlowbrain();
  if (!isYes(await e.ask(L(`I will pull the latest version of the FlowBrain repo (${repo}: git pull and pnpm install) and bring the machine up to date. Continue? (y/N) `, `Voy a traer la última versión del repo de FlowBrain (${repo}: git pull y pnpm install) y dejar la máquina al día. ¿Sigo? (s/N) `)))) return true;
  if ((await e.run("git", ["-C", repo, "pull", "--ff-only"], repo)) !== 0) {
    e.write(L("git pull could not move forward (local changes or diverging branches): fix it in the repo and try again.\n", "git pull no pudo avanzar (cambios locales o ramas que divergen): resolvelo en el repo y volvé a intentar.\n"));
    return true;
  }
  if ((await e.run("pnpm", ["install", "--frozen-lockfile"], repo)) !== 0) {
    e.write(L("pnpm install failed: check the message above.\n", "pnpm install falló: revisá el mensaje de arriba.\n"));
    return true;
  }
  // The new code brings the machine up to date (Claude Code commands and hooks); this process still has the old one.
  const line = shellLine(process.platform, `${brainCommand()} setup --mcp`);
  await e.run(line.program, line.args, c.project);
  const fresh = shellLine(process.platform, brainCommand());
  return continueInNewVersion(c, e, fresh.program, fresh.args);
}

/**
 * After an update: this process still runs the old code, so it cannot know whether the new version changed the index
 * format or the analysis. The NEW binary decides: its menu opens with `--after-update`, which reindexes when the index
 * format changed and, when the analysis version changed (dec. 322), says that the project has to be analyzed again from
 * scratch and offers to start it. The person goes on in the new menu; this one closes.
 */
async function continueInNewVersion(c: MenuContext, e: Environment, program: string, prefix: string[]): Promise<boolean> {
  if (!c.registry || !c.brains.length) {
    e.write(L("FlowBrain updated.\n", "FlowBrain actualizado.\n"));
    return true;
  }
  e.write(L("FlowBrain updated. Opening the new version, which checks whether the project has to be reindexed or analyzed again…\n", "FlowBrain actualizado. Abro la versión nueva, que revisa si hay que reindexar o volver a analizar el proyecto…\n"));
  if ((await e.run(program, [...prefix, "menu", "--after-update", "--lang", locale()], c.project)) === 0) return false;
  e.write(
    L(
      "The new version did not open: check the message above and run flowbrain again (it reindexes or asks to analyze again if this version requires it).\n",
      "La versión nueva no abrió: revisá el mensaje de arriba y volvé a correr flowbrain (reindexa o pide volver a analizar si esta versión lo requiere).\n",
    ),
  );
  return true;
}

/**
 * A project analyzed by an earlier FlowBrain whose analysis this version replaced (`ANALYSIS_VERSION`, dec. 322): before
 * the menu, it says that the whole project has to be reindexed and analyzed again from scratch and offers to start now.
 * On no, it stays pending (the menu's next step points to it); an index of an older format is reindexed anyway.
 */
export async function requireReanalysis(c: MenuContext, e: Environment): Promise<boolean> {
  if (!c.registry || !c.oldAnalysis?.length) return false;
  e.write(
    L(
      "This FlowBrain version requires reindexing and analyzing the whole project again from scratch.\n",
      "Esta versión de FlowBrain requiere reindexar y volver a analizar todo el proyecto desde cero.\n",
    ) + fromScratchExplanation(),
  );
  if (isYesByDefault(await e.ask(L("Start now? (Y/n) ", "¿Empiezo ahora? (S/n) ")))) {
    await startAnalysis(c, e, true);
    return true;
  }
  e.write(L("It stays pending: the menu's next step points to it.\n", "Queda pendiente: el siguiente paso del menú lo señala.\n"));
  await reindexOutdated(c, e);
  return true;
}

/**
 * A project indexed by an earlier FlowBrain whose index or graph format changed (it was updated outside the menu, or by a
 * version whose menu did not reindex): its answers would be incomplete or unreadable, so it is reindexed before
 * showing the menu, saying why.
 */
export async function reindexOutdated(c: MenuContext, e: Environment): Promise<boolean> {
  if (!c.registry || !c.oldIndex?.length) return false;
  const all = c.oldIndex.length === c.brains.length && c.brains.length > 1;
  e.write(
    L(
      `${all ? "All the brains were" : `${c.oldIndex.join(", ")} ${c.oldIndex.length === 1 ? "was" : "were"}`} indexed by an earlier FlowBrain whose index format changed in this version: reindexing the whole project…\n`,
      `${all ? "Todos los cerebros los indexó" : `${c.oldIndex.join(", ")} lo indexó`} un FlowBrain anterior y esta versión cambió el formato del índice: reindexo todo el proyecto…\n`,
    ),
  );
  const r = await e.flowbrain(["brains", "apply"], c.project);
  e.write(r.stdout + (r.stderr ? r.stderr : ""));
  return true;
}

/**
 * What a new version requires before the menu: analyzing again from scratch (which also reindexes) or, when only the
 * index format changed, reindexing. Right after an update it also says when nothing is needed. True if it wrote anything.
 */
export async function versionChecks(c: MenuContext, e: Environment, afterUpdate = false): Promise<boolean> {
  if (await requireReanalysis(c, e)) return true;
  if (await reindexOutdated(c, e)) return true;
  if (!afterUpdate || !c.registry) return false;
  e.write(L(`FlowBrain ${c.version}: the index and the analysis are up to date with this version.\n`, `FlowBrain ${c.version}: el índice y el análisis están al día con esta versión.\n`));
  return true;
}

export async function menu(cwd: string, e: Environment, optionsMenu: { forceMenu?: boolean; afterUpdate?: boolean } = {}): Promise<void> {
  // An unconfigured project starts with the wizard; afterwards (or if it is left half done), the menu.
  const read = e.context ?? menuContext;
  const initial = await read(cwd);
  if (!initial.registry && !optionsMenu.forceMenu && !optionsMenu.afterUpdate) {
    await wizard(initial, e);
    // So the wizard's summary is not erased: the menu appears only when the person asks for it.
    await e.ask(L("\nEnter to go to the menu ", "\nEnter para ir al menú "));
  } else if (await versionChecks(initial, e, optionsMenu.afterUpdate)) {
    await e.ask(L("\nEnter to go to the menu ", "\nEnter para ir al menú "));
  }
  for (;;) {
    const c = await read(cwd);
    const o = await choose(c, options(c), e);
    e.clean();
    if (!(await action(o, c, e))) return;
    await e.ask(L("\nEnter to go back to the menu ", "\nEnter para volver al menú "));
  }
}

function hasCommand(name: string): boolean {
  if (process.platform === "win32") return resolveOnWindows(name) !== null;
  return pathEntries(process.env.PATH).some((d) => existsSync(join(d, name)));
}

/** The real terminal: keys in raw mode, questions with readline and programs with the terminal attached. */
export function terminal(flowbrain: Environment["flowbrain"]): Environment {
  emitKeypressEvents(process.stdin);
  return {
    flowbrain,
    run: (program, args, cwd, env) =>
      new Promise((res) => {
        const p = spawnCommand(program, args, { cwd, stdio: "inherit", ...(env ? { env: { ...process.env, ...env } } : {}) });
        p.on("error", () => res(127));
        p.on("close", (code) => res(code ?? 1));
      }),
    write: (t) => process.stdout.write(t),
    clean: () => process.stdout.write("\x1b[2J\x1b[H"),
    key: () =>
      new Promise((res) => {
        process.stdin.setRawMode(true);
        process.stdin.resume();
        process.stdin.once("keypress", (s: string | undefined, k: { name?: string; ctrl?: boolean } | undefined) => {
          process.stdin.setRawMode(false);
          process.stdin.pause();
          const n = k?.name;
          if (k?.ctrl && n === "c") res("exit");
          else if (n === "up" || n === "k") res("up");
          else if (n === "down" || n === "j") res("down");
          else if (n === "return" || n === "enter") res("enter");
          else if (n === "q" || n === "escape") res("exit");
          else res(s ?? "");
        });
      }),
    ask: async (q) => {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      try {
        return await rl.question(q);
      } finally {
        rl.close();
      }
    },
  };
}
