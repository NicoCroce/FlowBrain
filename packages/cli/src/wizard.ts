import { mkdir } from "node:fs/promises";
import { basename, join, relative, resolve } from "node:path";
import { PROJECT_FOLDER, MAX_BRAINS } from "@flowbrain/core";
import { ensureGitignore, createRegistry, detectRepo, findRepos, folderLanguages, type DetectedRepo } from "./brains.js";
import { AGENTS, analyzeWith, connectMcp, chooseAgent } from "./agents.js";
import { L } from "./locale.js";
import { action, menuContext, isYes, isYesByDefault, ANALYSIS_PROMPT, type MenuContext, type Environment } from "./menu.js";

/**
 * The new-project wizard. The steps go in the only order that works, because each one uses what the previous one leaves:
 * the machine, the repos (which subrepositories exist and how they are grouped into brains), the index (what the
 * parsers read), the MCP and finally the model's analysis, which starts by measuring what the index already has. Each step
 * first checks whether it is already done, so stopping halfway and starting over resumes from the first pending one.
 */

/** The wizard's steps, in the current language. */
export const steps = () => [
  L("Requirements", "Requisitos"),
  L("Repositories", "Repositorios"),
  L("Index", "Índice"),
  L("Agent (MCP)", "Agente (MCP)"),
  L("Full analysis", "Análisis completo"),
  L("Viewer", "Visor"),
];

const BOLD = "\x1b[1m", TENUE = "\x1b[2m", GREEN = "\x1b[32m", END = "\x1b[0m";

export function header(current: number, facts: boolean[]): string {
  const rows = steps().map((p, i) => {
    const mark = facts[i] ? `${GREEN}✓${END}` : i === current ? "→" : " ";
    return `  ${mark} ${i + 1}. ${i === current ? `${BOLD}${p}${END}` : facts[i] ? `${TENUE}${p}${END}` : p}`;
  });
  return [`${BOLD}FlowBrain · ${L("project setup", "configuración del proyecto")}${END}`, "", ...rows, ""].join("\n") + "\n";
}

/** One line per repo: name, technology and what is visible at first glance. */
export function repoLine(r: DetectedRepo, extensions: string[], base: string): string {
  const tech = [...new Set([...r.stack, ...(r.languages.length ? r.languages : extensions.slice(0, 3))])];
  const count = (n: number, one: string, several: string) => (n ? `${n} ${n === 1 ? one : several}` : "");
  const data = [count(r.endpoints, "endpoint", "endpoints"), count(r.screens, L("screen", "pantalla"), L("screens", "pantallas")), count(r.tables, L("table", "tabla"), L("tables", "tablas"))].filter(Boolean).join(", ");
  return `${relative(base, r.path) || basename(r.path)}: ${tech.join(", ") || L("no recognized code", "sin código reconocido")}${data ? ` · ${data}` : ""}`;
}

/** Numbers separated by comma or space, within 1..n. */
export const numbers = (t: string, n: number) => [...new Set(t.split(/[\s,]+/).filter(Boolean).map(Number))].filter((x) => Number.isInteger(x) && x >= 1 && x <= n);

export async function wizard(c0: MenuContext, e: Environment): Promise<void> {
  let c = c0;
  const reload = (p: string) => (e.context ?? menuContext)(p);
  const facts = steps().map(() => false);
  const step = (i: number) => {
    e.clean();
    e.write(header(i, facts));
  };
  const show = (r: { stdout: string; stderr: string }) => e.write(r.stdout + (r.stderr ? r.stderr : ""));

  // 1. Requirements: the machine ready (command, hooks and Claude Code commands) and what is left to install.
  step(0);
  if (!c.git) e.write(L("git not found: FlowBrain knows whether a repo changed by its commit. Install it when you can.\n", "No encontré git: FlowBrain sabe si un repo cambió por su commit. Instalalo cuando puedas.\n"));
  if (!c.agents.length)
    e.write(
      L(
        `${AGENTS.map((a) => `${a.name} (${a.command})`).join(", ")} not found. Going on anyway: for the analysis I give you the instructions and you paste them into the coding agent you use.\n`,
        `No encontré ${AGENTS.map((a) => `${a.name} (${a.command})`).join(", ")}. Sigo igual: para el análisis te doy las instrucciones y las pegás en el agente de código que uses.\n`,
      ),
    );
  const setup = await e.flowbrain(["setup"], c.project);
  if (setup.code !== 0) {
    show(setup);
    e.write(L("Could not get the machine ready: check the output above.\n", "No pude preparar la máquina: revisá lo de arriba.\n"));
    return;
  }
  facts[0] = true;

  // 2. Repositories: where they are, which ones are in and how they are grouped. Nothing is written until confirmed.
  if (!c.registry) {
    step(1);
    const resp = (await e.ask(L(`Which folder are the repositories in? (Enter: ${c.project}) `, `¿En qué carpeta están los repositorios? (Enter: ${c.project}) `))).trim();
    const folder = resolve(c.project, resp || ".");
    e.write(L("Looking for repositories…\n", "Buscando repositorios…\n"));
    let paths = await findRepos(folder);
    if (!paths.length) {
      // Without subrepos: the folder itself is the repo, if it has code.
      if (!folderLanguages(folder).length) {
        e.write(
          L(
            `\nNo code found in ${folder}. FlowBrain is built on code that already exists: when the project has code, type flowbrain again and I will continue from here.\n`,
            `\nNo encontré código en ${folder}. FlowBrain se arma sobre código que ya existe: cuando el proyecto tenga código, volvé a escribir flowbrain y sigo desde acá.\n`,
          ),
        );
        if (!c.mcp && c.agents.length && isYesByDefault(await e.ask(L("Meanwhile, shall I connect your agent to FlowBrain (MCP)? (Y/n) ", "Mientras tanto, ¿conecto tu agente con FlowBrain (MCP)? (S/n) ")))) await connectMcp(c, e, false);
        return;
      }
      paths = [folder];
    }
    e.write(L(`Reading ${paths.length === 1 ? "the repo" : `the ${paths.length} repos`}…\n`, `Leyendo ${paths.length === 1 ? "el repo" : `los ${paths.length} repos`}…\n`));
    const repos: DetectedRepo[] = [];
    for (const r of paths) repos.push(await detectRepo(r));
    e.write(L(`\nFound ${repos.length === 1 ? "1 repo" : `${repos.length} repos`}:\n`, `\nEncontré ${repos.length === 1 ? "1 repo" : `${repos.length} repos`}:\n`));
    repos.forEach((r, i) => e.write(`  ${i + 1}. ${repoLine(r, folderLanguages(r.path), folder)}\n`));
    let chosen = repos;
    if (repos.length > 1) {
      const outside = numbers(await e.ask(L("\nLeave any out? Numbers separated by commas (Enter: none) ", "\n¿Dejo afuera alguno? Números separados por coma (Enter: ninguno) ")), repos.length);
      chosen = repos.filter((_, i) => !outside.includes(i + 1));
      if (!chosen.length) {
        e.write(L("Without repos there is nothing to build. Type flowbrain again whenever you want.\n", "Sin repos no hay nada que armar. Volvé a escribir flowbrain cuando quieras.\n"));
        return;
      }
    }
    let split = false;
    if (chosen.length > MAX_BRAINS) e.write(
        L(
          `There are ${chosen.length} repos and the maximum is ${MAX_BRAINS} brains: they all go in one (you can group them later in .flowbrain/flowbrain.yaml).\n`,
          `Son ${chosen.length} repos y el máximo es ${MAX_BRAINS} cerebros: van todos en uno (después se pueden agrupar en .flowbrain/flowbrain.yaml).\n`,
        ),
      );
    else if (chosen.length > 1) {
      e.write(
        L(
          "\nEach brain is a map: one repo per brain works when each one is a service (a front end, an API); all in one, when they are parts of the same thing.\n",
          "\nCada cerebro es un mapa: un repo por cerebro sirve cuando cada uno es un servicio (un front, una API); todos en uno, cuando son partes de lo mismo.\n",
        ),
      );
      split = (await e.ask(L("One brain per repo (1) or all in one (2)? (Enter: 1) ", "¿Un cerebro por repo (1) o todos en uno (2)? (Enter: 1) "))).trim() !== "2";
    }
    const howMany = split ? chosen.length : 1;
    if (!isYesByDefault(
        await e.ask(
          L(
            `\nI will create ${PROJECT_FOLDER}/ in ${c.project} with ${chosen.length === 1 ? "1 repo" : `${chosen.length} repos`} in ${howMany === 1 ? "one brain" : `${howMany} brains`}. Continue? (Y/n) `,
            `\nVoy a crear ${PROJECT_FOLDER}/ en ${c.project} con ${chosen.length === 1 ? "1 repo" : `${chosen.length} repos`} en ${howMany === 1 ? "un cerebro" : `${howMany} cerebros`}. ¿Sigo? (S/n) `,
          ),
        )
      )) {
      e.write(L("Nothing was touched.\n", "No toqué nada.\n"));
      return;
    }
    const reg = join(c.project, PROJECT_FOLDER);
    await mkdir(reg, { recursive: true });
    const created = await createRegistry(reg, c.project, chosen.map((r) => r.path), split);
    await ensureGitignore(reg);
    e.write(L(`Registry created: ${created.brains.join(", ")}.\n`, `Registro creado: ${created.brains.join(", ")}.\n`));
    c = await reload(c.project);
  }
  facts[1] = true;

  // 3. Index: the parsers read each repo. It goes before the analysis because the model starts from what was already read.
  if (c.missingIndex.length || c.oldIndex?.length) {
    step(2);
    e.write(L("Indexing (the parsers read each repo; it can take a couple of minutes)…\n", "Indexando (los parsers leen cada repo; puede tardar un par de minutos)…\n"));
    const r = await e.flowbrain(["brains", "apply"], c.project);
    show(r);
    c = await reload(c.project);
    if (c.missingIndex.length) {
      e.write(
        L(
          `\nCould not index ${c.missingIndex.join(", ")}: check the output above and type flowbrain again to continue.\n`,
          `\nNo se pudo indexar ${c.missingIndex.join(", ")}: revisá lo de arriba y volvé a escribir flowbrain para seguir.\n`,
        ),
      );
      return;
    }
  }
  facts[2] = true;

  // 4. MCP: before the analysis, so the agent already queries FlowBrain while it analyzes.
  if (!c.mcp && c.agents.length) {
    step(3);
    e.write(L("With the MCP, your coding agent queries FlowBrain in any project: impact, screens, flows.\n", "Con el MCP, tu agente de código consulta FlowBrain en cualquier proyecto: impacto, pantallas, recorridos.\n"));
    if (isYesByDefault(await e.ask(L("Connect it? (Y/n) ", "¿Lo conecto? (S/n) ")))) {
      await connectMcp(c, e, false);
      c = await reload(c.project);
    }
  }
  facts[3] = c.mcp;

  // 5. Full analysis: always deep, with the agent the person chooses. It is what takes longest: confirmation is requested.
  if (c.missingAnalysis.length) {
    step(4);
    e.write(
      L(
        "A coding agent studies each repo end to end, writes the extractors that complete what the parsers do not see, joins the services together and completes the product features. It takes time: depending on the size, from several minutes to over an hour.\n",
        "Un agente de código estudia cada repo de punta a punta, escribe los extractores que completan lo que los parsers no ven, une los servicios entre sí y completa las funcionalidades de producto. Tarda: según el tamaño, de varios minutos a más de una hora.\n",
      ),
    );
    if (isYes(await e.ask(L("Start it now? (y/N) ", "¿Lo arranco ahora? (s/N) ")))) {
      await analyzeWith(await chooseAgent(c, e, "analyze"), ANALYSIS_PROMPT, c, e);
      c = await reload(c.project);
    } else e.write(L("Left pending: type flowbrain whenever you want and it is the next step.\n", "Queda pendiente: escribí flowbrain cuando quieras y es el siguiente paso.\n"));
  }
  facts[4] = !c.missingAnalysis.length;

  // 6. Viewer.
  step(5);
  if (c.viewer && isYesByDefault(await e.ask(L(`The viewer is at ${c.viewer}. Open it? (Y/n) `, `El visor está en ${c.viewer}. ¿Lo abro? (S/n) `)))) await action({ key: "viewer", title: "", detail: "" }, c, e);
  facts[5] = !!c.viewer;
  step(-1);
  e.write(
    facts.every(Boolean)
      ? L("Done. Type flowbrain whenever you want to reindex, see the status or update.\n", "Listo. Escribí flowbrain cuando quieras reindexar, ver el estado o actualizar.\n")
      : L("Whatever is left unchecked is still pending: type flowbrain and the menu takes you to the next step.\n", "Lo que quedó sin tilde sigue pendiente: escribí flowbrain y el menú te lleva al siguiente paso.\n"),
  );
}
