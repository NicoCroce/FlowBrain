import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { emitKeypressEvents } from "node:readline";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { findRegistry, openCommand, pathEntries, readRegistry, resolveOnWindows, shellLine, spawnCommand } from "@flowbrain/core";
import { indexOutdated } from "./state.js";
import { AGENTS, agentsWithMcp, analyzeWith, CONFIGS_MCP, connectMcp, chooseAgent, type Agent } from "./agents.js";
import { VIEWER_FILE } from "./brains.js";
import { brainCommand, PACKAGE, VERSION } from "./init.js";
import { wizard } from "./wizard.js";
import { setLocale, saveLocale, locale, L, type Locale } from "./locale.js";
import { closeServer, realDeps, prepareViewer, type ViewerResult } from "./local-viewer.js";

/**
 * `flowbrain` with no arguments (or `flowbrain menu`): a terminal menu with what can be done in the project
 * you are standing in. The options depend on the state: without `.flowbrain/` the first thing is to set it up; with it,
 * analyze, reindex, open the viewer. Each option runs the same commands that can be typed by hand.
 */

export type Key = "configure" | "analyze" | "reindex" | "viewer" | "status" | "mcp" | "update" | "locale" | "exit";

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
  viewer: string | null;
  /** Whether any agent already has FlowBrain's MCP server, and which ones. */
  mcp: boolean;
  mcpIn: Agent["id"][];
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
  run(program: string, args: string[], cwd: string): Promise<number>;
  write(text: string): void;
  /** A key: `up`, `down`, `enter`, `quit`, or a digit. */
  key(): Promise<string>;
  ask(question: string): Promise<string>;
  clean(): void;
  /** How to read the project state (tests fix it; by default, `menuContext`). */
  context?: (cwd: string) => Promise<MenuContext>;
  /** Reuses, starts or discards the viewer on localhost (by default, the real `prepareViewer`). */
  localViewer?: (registryPath: string) => Promise<ViewerResult>;
  /** Waits for the Ctrl+C that stops the viewer (by default, the process's SIGINT). */
  waitForCut?: () => Promise<void>;
  /** Stores the language chosen in the menu and returns where (by default, `saveLocale` in the person's preferences). */
  saveLocale?: (lang: Locale) => Promise<string | null>;
}

/** The request for the agent that analyzes: it goes to the model, so always in English. */
export const ANALYSIS_PROMPT = [
  "Run the full FlowBrain analysis in this project, in order and without skipping steps.",
  "1. Study each repo and write the extractors that complete the index, including its external effects (calls to SDKs, libraries that execute something and third-party APIs: classify or remove the ones the index could not, add the ones it missed) and its error path (calls made only when something fails, inside a catch/except/rescue or an error callback, are `on_failure`, not flow steps: mark the ones the index could not read, unmark the ones it marked wrong) and its wrapping (middleware, guards, interceptors, validation pipes and filters that run before an endpoint's handler are `wraps`, not flow steps: check that each endpoint shows the ones the code registers, declare the ones the index could not read, remove the ones that are not middleware): follow the instructions printed by `flowbrain coverage --guide`.",
  "2. Analyze the real communication between services: follow the ones from `flowbrain evidence --guide`. Before declaring a connection, ask me whether each relation you detected is the one I expect, and wait for my answer.",
  "3. Deduce and complete the product features: follow the ones from `flowbrain feature --guide`.",
  "4. Deduce the specifications of each feature (use cases and rules, with the file that satisfies them and the test that verifies them): follow the ones from `flowbrain specs --guide`.",
  "Read each guide in full before starting its step. When you finish, run `flowbrain brains viewer` and give me a short report: what changed in each brain and what is still undetermined.",
].join("\n");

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
export function lastPublished(env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  if (env["FLOWBRAIN_NO_UPDATE_CHECK"] !== undefined) return Promise.resolve(null);
  lastCache ??= fetch(`https://registry.npmjs.org/${PACKAGE.replace("/", "%2f")}/latest`, { signal: AbortSignal.timeout(2000) })
    .then((r) => (r.ok ? (r.json() as Promise<{ version?: string }>) : null))
    .then((j) => j?.version ?? null)
    .catch(() => null);
  return lastCache;
}

export async function menuContext(
  cwd: string,
  environment: { hasCommand(displayName: string): boolean; mcpConfig?: string[]; last?: () => Promise<string | null> } = { hasCommand: hasCommand },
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
    missingAnalysis: list.filter((c) => !existsSync(join(c.root, "profile.md")) && !existsSync(join(c.root, "profiles"))).map((c) => c.name),
    viewer: viewer,
    mcp: mcpIn.length > 0,
    mcpIn: mcpIn,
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
    ...(() => {
      const s = next(c);
      const o = s && ops.find((x) => x.key === s.key);
      return [s && o ? `${BOLD}${L("Next step:", "Siguiente paso:")}${END} ${o.title} (${s.reason})` : `${DIM}${L("All up to date.", "Todo al día.")}${END}`];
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
      if (c.missingIndex.length || c.oldIndex?.length) {
        e.write(L("First indexing what is missing…\n", "Primero indexo lo que falta…\n"));
        show(await e.flowbrain(["brains", "apply"], c.project));
      }
      await analyzeWith(await chooseAgent(c, e, "analyze"), ANALYSIS_PROMPT, c, e);
      break;
    }
    case "reindex":
      e.write(L("Reindexing…\n", "Reindexando…\n"));
      show(await e.flowbrain(["brains", "apply"], c.project));
      break;
    case "viewer":
      await openViewer(c, e);
      break;
    case "status":
      show(await e.flowbrain(["status"], c.project));
      break;
    case "mcp":
      await connectMcp(c, e);
      break;
    case "update":
      await update(c, e);
      break;
    case "locale":
      await changeLocale(e);
      break;
  }
  return true;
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

/** FlowBrain repo when running from the code (version "dev"). */
const repoFlowbrain = () => resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

async function update(c: MenuContext, e: Environment): Promise<void> {
  if (c.version !== "dev") {
    const last = c.new ?? (await lastPublished());
    if (last && !isNewer(last, c.version)) {
      e.write(L(`You already have the latest published version (${c.version}).\n`, `Ya tenés la última versión publicada (${c.version}).\n`));
      return;
    }
    if (!isYes(await e.ask(L(`I will install the latest published version (npm install -g ${PACKAGE}@latest). Continue? (y/N) `, `Voy a instalar la última versión publicada (npm install -g ${PACKAGE}@latest). ¿Sigo? (s/N) `)))) return;
    if ((await e.run("npm", ["install", "-g", `${PACKAGE}@latest`], c.project)) !== 0) {
      e.write(L("npm could not install it: check the message above.\n", "npm no pudo instalarla: revisá el mensaje de arriba.\n"));
      return;
    }
    // The new binary brings the machine up to date and registers the MCP again with its version (the old one would stay pinned).
    await e.run("flowbrain", ["setup", "--mcp"], c.project);
    await reindexIfRequired(c, e, "flowbrain", []);
    return;
  }
  const repo = repoFlowbrain();
  if (!isYes(await e.ask(L(`I will pull the latest version of the FlowBrain repo (${repo}: git pull and pnpm install) and bring the machine up to date. Continue? (y/N) `, `Voy a traer la última versión del repo de FlowBrain (${repo}: git pull y pnpm install) y dejar la máquina al día. ¿Sigo? (s/N) `)))) return;
  if ((await e.run("git", ["-C", repo, "pull", "--ff-only"], repo)) !== 0) {
    e.write(L("git pull could not move forward (local changes or diverging branches): fix it in the repo and try again.\n", "git pull no pudo avanzar (cambios locales o ramas que divergen): resolvelo en el repo y volvé a intentar.\n"));
    return;
  }
  if ((await e.run("pnpm", ["install", "--frozen-lockfile"], repo)) !== 0) {
    e.write(L("pnpm install failed: check the message above.\n", "pnpm install falló: revisá el mensaje de arriba.\n"));
    return;
  }
  // The new code brings the machine up to date (Claude Code commands and hooks); this process still has the old one.
  const line = shellLine(process.platform, `${brainCommand()} setup --mcp`);
  await e.run(line.program, line.args, c.project);
  const fresh = shellLine(process.platform, brainCommand());
  await reindexIfRequired(c, e, fresh.program, fresh.args);
}

/**
 * After an update: this process still runs the old code, so it cannot know whether the new version changed the index
 * format. The NEW binary decides (`brains apply --if-outdated`): if any brain was indexed or compiled with a format the
 * new version replaced (a breaking change), it reindexes the whole project; otherwise it does nothing.
 */
async function reindexIfRequired(c: MenuContext, e: Environment, program: string, prefix: string[]): Promise<void> {
  if (!c.registry || !c.brains.length) {
    e.write(L("FlowBrain updated.\n", "FlowBrain actualizado.\n"));
    return;
  }
  e.write(L("FlowBrain updated. Checking whether the new version needs the project reindexed…\n", "FlowBrain actualizado. Reviso si la versión nueva necesita reindexar el proyecto…\n"));
  if ((await e.run(program, [...prefix, "brains", "apply", "--if-outdated", "--root", c.registry], c.project)) !== 0)
    e.write(L("The reindex did not finish: check the message above and pick Re-index.\n", "La reindexación no terminó: revisá el mensaje de arriba y elegí Reindexar.\n"));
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

export async function menu(cwd: string, e: Environment, optionsMenu: { forceMenu?: boolean } = {}): Promise<void> {
  // An unconfigured project starts with the wizard; afterwards (or if it is left half done), the menu.
  const read = e.context ?? menuContext;
  const initial = await read(cwd);
  if (!initial.registry && !optionsMenu.forceMenu) {
    await wizard(initial, e);
    // So the wizard's summary is not erased: the menu appears only when the person asks for it.
    await e.ask(L("\nEnter to go to the menu ", "\nEnter para ir al menú "));
  } else if (await reindexOutdated(initial, e)) {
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
    run: (program, args, cwd) =>
      new Promise((res) => {
        const p = spawnCommand(program, args, { cwd, stdio: "inherit" });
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
