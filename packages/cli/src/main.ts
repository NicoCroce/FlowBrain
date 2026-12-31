import { compileDirWithViewer } from "@flowbrain/viewer";
import { existsSync, realpathSync } from "node:fs";
import { appendFile, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import {
  findNode,
  REGISTRY_FILE,
  readBrainChecks,
  coverage,
  specs,
  fidelity,
  unassigned,
  readBrainCalls,
  readExtractorReports,
  leftOutTables,
  type BriefListing,
  unresolvedCalls,
  MAX_BRAINS,
  findRegistry,
  PROJECT_FOLDER,
  loadContext,
  changedRepos,
  withChanges,
  profileNotices,
  compareRoutes,
  readProfileReports,
  readFrameworkRoutes,
  profileSummary,
  isRegistry,
  readRegistry,
  isInside,
  CompileError,
  QueryError,
  contractOf,
  drift,
  stablePath,
  type StableAnswer,
  type StableAsk,
  feature,
  impactOf,
  infra,
  risk,
  whoCalls,
  pathBetween,
  architecture,
  cyclesOf,
  type ArchitectureAnswer,
  walk,
  screen,
  parity,
  formatError,
  walkGraph,
  stringifyCanonical,
  trace,
  contextForPrompt,
  evaluate,
  readQuestions,
  verifyDir,
  samePath,
  type Context,
  type Projection,
  type Brain,
  type Registry,
  lockBrain,
  ANALYSIS_VERSION,
  brainFlag,
} from "@flowbrain/core";
import { createMulti } from "@flowbrain/mcp";
import { listDrafts } from "./drafts.js";
import { saveBaseline } from "./editing.js";
import { annotate, BUDGET_HOOK, TARGETS, writeRules, generateRules, hookSessionEnd, hookUserPromptSubmit, severalBrainsContext, repoName, repoOf, type Target } from "@flowbrain/hooks";
import { draftDir } from "@flowbrain/indexer";
import { INDEX_COPY, indexCopyCommand, startedAs } from "./changes/apart.js";
import { prComment, prMarkdown, prReport, publishComment } from "./changes/pr.js";
import { repoLine } from "./wizard.js";
import { apply, type BrainResult, VIEWER_FILE, ensureGitignore, createRegistry, detectRepo, findRepos, folderLanguages, workspaceParts, writeViewer, list, propose } from "./brains.js";
import { doctor, brainState, extractorNotices, folderList, indexedRepos, syncFromMcp, sync, repoStateText, stateText, unlinkedNotices, indexOutdated, analysisOutdated, stampAnalysis } from "./state.js";
import { evidence } from "./evidence.js";
import { ANALYSIS_GUIDE, SPECS_GUIDE, STUDY_GUIDE, FEATURES_GUIDE, TESTS_GUIDE, COORDINATOR_GUIDE, COMMAND_NAME, SPECS_NAME, STUDY_NAME, FEATURES_NAME, TESTS_NAME, COORDINATOR_NAME } from "./guide.js";
import { plan, planText, testRepo } from "./plan.js";
import { approveEngines, listEngines, tryEngines } from "./test-engines.js";
import { runTestFiles } from "./run-tests.js";
import { answerMessage, answerQuestion, askQuestions, questionCounts, questions, questionsText } from "./questions.js";
import { installSubagents, removeSubagents, role, subagentDirs } from "./subagents.js";
import { createReport, duration, type Report } from "./progress.js";
import { refreshMcp } from "./agents.js";
import { brainCommand, quotes, init, installCommand, installHooksClaudeCode, mcpCommand, VERSION } from "./init.js";
import { agentSetup, agentSetupText } from "./agent-setup.js";
import { searches, searchesNotice } from "./searches.js";
import { promote } from "./promote.js";
import { locale as menuLocale, L, resolveLocale } from "./locale.js";
import { approveExtractors, ENV_NO_SANDBOX, writeIndex, hasSandboxOnThisSystem, index, listExtractors, validateProfileText } from "@flowbrain/parsers";

const HELP_EN = `flowbrain <command> [options]

Knowledge graph of the system for coding agents. Start with "flowbrain install" from the project folder.

Commands:
  (no command) | menu                       terminal menu: set up the project, run the full analysis with Claude
                                            Code, reindex, open the viewer, connect the MCP and update FlowBrain
  app [--port <n>] [--no-open]              the app: all your projects in one window at http://localhost:4770, with the
                                            menu's actions; if it already runs, it only opens it
  setup [--mcp] [--no-hooks]                gets the machine ready (command, hooks and Claude Code commands) without
                                            touching any project; with --mcp registers the MCP server again with
                                            this version in the agents that already had it; --no-hooks leaves
                                            ~/.claude untouched (no hooks, no commands)
  uninstall [--settings <file>]             removes the FlowBrain hooks from ~/.claude/settings.json (keeps the
                                            others, with a dated backup), deletes the Claude Code commands it
                                            installed and prints the line to remove the MCP server
  init [dir] [--claude-code]                creates a brain in dir (the current one by default) and compiles it;
                                            with --claude-code registers the hooks in ~/.claude/settings.json
  compile                                   compiles pages and JSON → _build/, INDEX.md, backlinks
  index <repo-path> [--repo <repo-id>]      runs the parsers and writes contracts, files and extraction to _build/;
        [--approve-extractors]              with --approve-extractors, approves the new or changed extractors and runs them
  draft <repo-path> [--repo <repo-id>]      drafts in _drafts/<repo>/ and features in _drafts/product/
                                            (does not touch technology/, product/ or _build/)
  install [folder] [--repos <dir>]          from a project: sets up the command and the Claude Code hooks, creates
          [--split | --single]              .flowbrain/, asks where the repos are and whether to use one brain per repo
          [--no-hooks]                      or all in one, and indexes everything; running it again updates it;
                                            --no-hooks leaves ~/.claude untouched;
                                            --no-rules does not write CLAUDE.md / AGENTS.md
  brains                                  lists the brains in the registry (flowbrain.yaml in --root) and their state
  brains detect <folder> [--json]         lists the repositories in a folder and their technology; writes nothing
  brains propose <folder...>              explores folders and writes a draft flowbrain.yaml with open questions
  brains apply [name] [--prune]           --prune removes the pages of tables this code never queries
  brains apply [name]                     creates and indexes the brains in the registry (or just one);
               [--approve-extractors]     --approve-extractors approves the new or changed extractors and runs them
               [--if-outdated]            --if-outdated reindexes only if this version changed the index format
  extractors [approve [path...]]          the project's extractors and whether this machine approved their content;
             [--without-sandbox]          approve saves their hash (all, or the given ones) so they run when indexing.
                                          A new or changed one never runs until approved, and never from serve --sync.
                                          Outside macOS there is no sandbox: --without-sandbox (or
                                          FLOWBRAIN_EXTRACTORES_SIN_SANDBOX=1) accepts running them without it
  profile [--repo <repo-id>]              the project profile of each repo (profiles/<repo>.yaml): rules, what each one
                                          matched, code coverage and whether it is out of date; exits with 1 if it is
  profile check <file>                    validates a profile without indexing
  profile tests [--repo <repo-id>]        how each repo runs its tests, as its profile says: engine, command, and whether
                                          this machine approved it and tried it
  profile tests try [--repo <repo-id>]    runs one test file with each engine and says whether its results can be read;
                [--engine <id>]           only what was approved here (--approve: you read the command and approve it)
                [--approve]
  profile tests approve [--repo <id>]     approves those commands on this machine, without running them
  profile test --repo <repo-id>           indexes one repo in memory with its profile and extractors and prints what
               [--approve-extractors]     each rule matched, the coverage and what each extractor added, without
               [--routes <file>]          writing anything (what a study subagent measures with); --routes compares
                                          with the framework's route list
  plan [--json] [--all] [--parallel n]    the analysis plan for a coordinator agent: brains, repos with their size and
       [--specs-batch n] [--guide]        whether they need studying, study waves, features and specs tasks; --all
       [--role study|features|specs]      studies every repo; --guide prints the coordinator's instructions, --role
                                          a subagent role's (to run it by hand without subagents)
  plan --done [--brain <name>]            stamps the full analysis as finished in each brain (analysis.json, with
                                          this version's analysis version): the coordinator's last step
  questions [--json] [--brain <name>]     what the analysis left for a person to answer, in one list: per repo
                                          (repos/<repo>/questions.md), per feature (its page's "Open questions" section) and
                                          the connections no person confirmed (computed from the code)
  questions ask [--brain <name>]          goes through them with you in this terminal, one by one (Enter skips,
         [--about <repo|feature|svc>]     q stops): no model involved
  questions answer <id> <answer>          writes the answer under its question; the next analysis applies it and
                                          deletes the question. For a connection, "yes" or a brain/svc-id declares
                                          it in flowbrain.yaml with origin: person
  check --routes <file> [--repo <id>]     compares the framework's own route list (debug:router, route:list, rails
                                          routes, Nest's startup log, JSON or METHOD /path lines; - reads stdin)
                                          with the graph's endpoints: which are missing and which are extra
  brains viewer                           regenerates flowbrain.html (after changing communication or connections)
  viewer [--serve] [--port n]             regenerates flowbrain.html; with --serve serves it at http://127.0.0.1:4780 and
                                          lets you fix things from the Fidelity screen (add a file to a feature,
                                          declare calls in calls.yaml). It only writes brain files
  brains register                         registers the registry hooks in Claude Code and prints the MCP line
  evidence [--brain <name>] [--guide]       to decide which service each call goes to: by URL base, where it is
                                            defined and what it matches; --guide prints the instructions for the model
  connections [--brain <name>]             which calls travel between a brain and the brains it communicates with
  sync [--repos <dir>] [--force]           reindexes the repos whose clone moved since the last index and recompiles
       [--approve-extractors]
  searches [on | off] [--json]              the agent's searches that found nothing and the alias each one suggests.
                                            Off by default; kept only on this machine, and off deletes what it had
  searches accept <text> [piece]            writes the alias in the page of the piece and recompiles
  searches dismiss <text>                   does not propose it again
  status [--repos <dir>] [--json]           repos up to date or not, graph counts and known gaps;
                                            exits with 1 if any repo is out of date
  doctor [--repos <dir>]                    diagnosis: graph, index, clones, registered hooks and MCP (read only)
  promote [id...] [--all] [--write]   moves reviewed drafts from _drafts/ to technology/ and product/ and compiles;
           [--overwrite]                        without --write it only lists; if the brain stops compiling, undoes everything
  verify [--repos <dir>] [--clone id=path]   checks evidence against the local clones; marks doubtful ones
         [--days n] [--today YYYY-MM-DD]      exits with 1 if new doubtful ones appear (CI friendly)
  note <node> <text>                        adds a note to _drafts/notes/<node>.md
  gen claude|agents|cursor|windsurf         rules for the agent (CLAUDE.md, AGENTS.md, .cursor/rules, .windsurf/rules)
      [--repo <dir|repo-id>] [--write]   prints to stdout; with --write leaves them in the repo
  search <text> [--types a,b] [--limit n]
  traverse <node> [--verbs a,b] [--direction out|in|both] [--depth n]
  contract <node> [--endpoint "METHOD /path"]
  trace --from <node|URL|path|file> [--to <node>]
  path <from> <to>                         how two pieces are related (screen, feature, endpoint, method, table, queue,
                                           file…): the shortest path, hop by hop with its line; crosses brains
  feature <id|name> [--guide]         compact card: endpoints, consumption, data, relations, shared domain;
                                            --guide prints how to deduce and complete the features (for the model)
  specs [id|name] [--state propuesta|confirmada]     business and product specifications: with no argument, how many
        [--type negocio|producto] [--untested]      each feature has, its use cases (met or not) and how many test
        [--problems] [--findings] [--guide]         cases verify none; with a feature, each use case and each
                                                    requirement with its files and tests; --problems, only the use
                                                    cases a person marked as wrong; --findings, only the rules with a
                                                    finding (the code does not meet them or they cannot be tested);
                                            --guide-tests, how to write the missing tests and record them;
                                            --guide prints how to deduce them from the code and the tests (for the model);
  test <file...> [--brain <name>]          runs those test files (repo-x:path, or their path) as the project runs them: its
                                            runner, from their package, with its Node and without installing; exits with 1
                                            if any fails
  flow <"METHOD /path"|Class.method>   steps controller → service → repository, with what each one touches
  screen </path|Component>                a front-end screen end to end: how you get there, where it leads, what it calls on the back end
  callers <Class.method|Class> [--depth n]
  impact <piece>                           what is affected if a table, endpoint, service, feature or symbol changes
  risk [file...] [--diff <file|->]        scope of a change: from a diff (git diff | flowbrain risk --diff -) or touched
         [--repo <repo-id>]                 files, which features, endpoints, screens, tables and repos it reaches
  next [--json]                            what to do next for the project to be stable, and what comes after
  architecture [--repo <repo-id>] [--check]  rules of architecture.yaml and who breaks them, import cycles, which layer
                                            depends on which and the most used files; --check prints only what breaks
                                            a rule and exits with 1 if anything does (for CI);
                                            --baseline keeps what is pending today, and then --check fails only for
                                            what is new (--all: for everything)
  pr [number] [--json] [--publish]         what the pull request of this branch reaches, and which other open ones touch
                                            the same: git cannot join them, both change a function, or one changes what
                                            the other uses. Reads GitHub and Bitbucket; the index has to be of this
                                            commit. --publish leaves it as one comment on GitHub (for CI: see action.yml)
  parity <old-svc> <new-svc>               what is left to migrate from one service to another: endpoints, screens and
                                            tables; with several brains each side can be brain/svc-x, or brain if it has one
  coverage                                  how much of the code got connected: screens with calls, calls with a
                                            path, endpoints with a method that reach a table, accesses with columns;
                                            plus the report of the project's extractors and the checks (checks.yaml)
  fidelity [file] [--min n] [--max n]       how well each file was understood, from 0 to 100, and what it is missing
           [--feature id|ninguna]           (with its line): unresolved calls, HTTP without a path, accesses without
           [--type ext] [--signal s]        columns, endpoints without a flow or a response, screens without calls.
           [--limit n] [--plan]             Lists from lowest to highest; with a file, its detail. --uncertain lists
           [--uncertain]                    the ones with uncertain fidelity (nothing to measure: no score and not in
                                            the average). With --plan, a text plan for a model to bring those files to 100
  unassigned [folder] [--feature id|ninguna]  files that belong to no feature or library, by folder, with the
             [--limit n]                    recommended feature and the reason; marks shared code
  calls [--limit n]                         where the flows break: endpoints that do not reach a table and the untyped
                                            calls on their way, with candidates; they are resolved by declaring them
                                            in calls.yaml (brain root) and reindexing
  drift [svc]                              calls no endpoint serves and endpoints nobody calls; with several brains
                                            it cross-references: what another connected brain serves or calls is not drift
  infra [node] [--text <t>]                images, compose, pipelines, variables, proxy, Kubernetes, Helm, Terraform and serverless
  eval [file] [--min pct]             runs questions with a known answer (evals/questions.json by default)
                                            and gives the hit rate; exits with 1 if it falls below --min
  context --prompt <text> [--repo <dir>]    context to inject into a prompt (default budget 1500)
  hook claude-code                          UserPromptSubmit and SessionEnd hooks: reads Claude Code's JSON from stdin
  serve [--sync]                            MCP server over stdio; with --sync reindexes only when a clone moved

Common options:
  --root <dir>          brain root, or folder with flowbrain.yaml (by default $FLOWBRAIN_ROOT, the .flowbrain of the
                        project you are in, or the current directory)
  --brain <name>      with several brains, which one to use (by default, the one of the repo you are in)
  --projection <p>      resumen | relaciones | contrato | completo
  --budget <n|none>     token budget (2000 by default)
  --lang <en|es>        language of the messages (English by default); FLOWBRAIN_LANG=es, the preference saved
                        by the menu, or lang: es in flowbrain.yaml also work
`;

const HELP_ES = `flowbrain <comando> [opciones]

Grafo de conocimiento del sistema para agentes de código. Empezá con "flowbrain install" parado en el proyecto.

Comandos:
  (sin comando) | menu                      menú en la terminal: configurar el proyecto, analizarlo completo con Claude
                                            Code, reindexar, abrir el visor, conectar el MCP y actualizar FlowBrain
  app [--port <n>] [--no-open]              la aplicación: todos tus proyectos en una ventana, en http://localhost:4770,
                                            con las acciones del menú; si ya corre, solo la abre
  setup [--mcp] [--no-hooks]                deja lista la máquina (comando, hooks y comandos de Claude Code) sin
                                            tocar ningún proyecto; con --mcp vuelve a registrar el servidor MCP con
                                            esta versión en los agentes que ya lo tenían; --no-hooks no toca
                                            ~/.claude (ni hooks ni comandos)
  uninstall [--settings <archivo>]          quita los hooks de FlowBrain de ~/.claude/settings.json (deja los ajenos,
                                            con un respaldo con fecha), borra los comandos de Claude Code que
                                            instaló e imprime la línea para quitar el servidor MCP
  init [dir] [--claude-code]                crea un brain en dir (por defecto el actual) y lo compila;
                                            con --claude-code registra los hooks en ~/.claude/settings.json
  compile                                   compila páginas y JSON → _build/, INDEX.md, backlinks
  index <ruta-repo> [--repo <repo-id>]      corre los parsers y escribe contratos, archivos y extracción en _build/;
        [--approve-extractors]              con --approve-extractors aprueba los extractores nuevos o cambiados y los corre
  draft <ruta-repo> [--repo <repo-id>]      borradores en _drafts/<repo>/ y funcionalidades en _drafts/product/
                                            (no toca technology/, product/ ni _build/)
  install [carpeta] [--repos <dir>]          parado en un proyecto: deja el comando y los hooks de Claude Code, crea
          [--split | --single]              .flowbrain/, pregunta dónde están los repos y si va un cerebro por repo o
          [--no-hooks]                      todos en uno, e indexa todo; volver a correrlo actualiza; --no-hooks no
                                            toca ~/.claude
                                            --no-rules no escribe CLAUDE.md ni AGENTS.md
  brains                                  lista los cerebros del registro (flowbrain.yaml en --root) y su estado
  brains detect <carpeta> [--json]        lista los repositorios de una carpeta y su tecnologia; no escribe nada
  brains propose <carpeta...>             explora carpetas y escribe un borrador de flowbrain.yaml con preguntas abiertas
  brains apply [nombre] [--prune]         --prune quita las páginas de las tablas que este código nunca consulta
  brains apply [nombre]                   crea e indexa los cerebros del registro (o uno solo);
               [--approve-extractors]     --approve-extractors aprueba los extractores nuevos o cambiados y los corre
               [--if-outdated]            --if-outdated reindexa solo si esta versión cambió el formato del índice
  extractors [approve [ruta...]]          los extractores del proyecto y si esta máquina aprobó su contenido; approve
             [--without-sandbox]          guarda su hash (todos, o los indicados) para que corran al indexar. Uno nuevo
                                          o cambiado nunca corre hasta aprobarlo, y nunca desde serve --sync. Fuera de
                                          macOS no hay sandbox: --without-sandbox (o FLOWBRAIN_EXTRACTORES_SIN_SANDBOX=1)
                                          acepta correrlos sin él
  profile [--repo <repo-id>]              el perfil del proyecto de cada repo (profiles/<repo>.yaml): reglas, qué
                                          encontró cada una, cobertura del código y si quedó viejo; sale con 1 si sí
  profile check <archivo>                 valida un perfil sin indexar
  profile tests [--repo <repo-id>]        cómo corre sus tests cada repo, según su perfil: motor, comando, y si esta
                                          máquina lo aprobó y lo probó
  profile tests try [--repo <repo-id>]    corre un archivo de test con cada motor y dice si se pueden leer sus resultados;
                [--engine <id>]           solo lo aprobado acá (--approve: leíste el comando y lo aprobás)
                [--approve]
  profile tests approve [--repo <id>]     aprueba esos comandos en esta máquina, sin correrlos
  profile test --repo <repo-id>           indexa un repo en memoria con su perfil y sus extractores y muestra qué
               [--approve-extractors]     encontró cada regla, la cobertura y qué sumó cada extractor, sin escribir
               [--routes <archivo>]       nada (con eso mide un subagente de estudio); --routes compara con la
                                          lista de rutas del framework
  plan [--json] [--all] [--parallel n]    el plan del análisis para un agente coordinador: cerebros, repos con su
       [--specs-batch n] [--guide]        tamaño y si hay que estudiarlos, olas de estudio, tareas de
       [--role study|features|specs]      funcionalidades y de especificaciones; --all estudia todos los repos;
                                          --guide imprime las instrucciones del coordinador, --role las de un rol
                                          de subagente (para hacerlo a mano sin subagentes)
  plan --done [--brain <nombre>]          marca el análisis completo como terminado en cada cerebro (analysis.json,
                                          con la versión de análisis de esta versión): el último paso del coordinador
  questions [--json] [--brain <nombre>]   lo que el análisis dejó para que responda una persona, en una sola lista:
                                          por repo (repos/<repo>/questions.md), por funcionalidad (la sección "Open
                                          questions" de su página) y las conexiones sin confirmar (calculadas del código)
  questions ask [--brain <nombre>]        las recorre con vos en esta terminal, de a una (Enter saltea, q termina):
         [--about <repo|func.|svc>]       sin ningún modelo
  questions answer <id> <respuesta>       escribe la respuesta debajo de su pregunta; el próximo análisis la aplica
                                          y borra la pregunta. Para una conexión, "sí" o un cerebro/svc-id la declara
                                          en flowbrain.yaml con origin: person
  check --routes <archivo> [--repo <id>]  compara la lista de rutas del propio framework (debug:router, route:list,
                                          rails routes, el log de arranque de Nest, JSON o líneas MÉTODO /ruta; - lee
                                          stdin) con los endpoints del grafo: cuáles faltan y cuáles sobran
  brains viewer                           regenera flowbrain.html (tras cambiar comunicacion o conexiones)
  viewer [--serve] [--port n]             regenera flowbrain.html; con --serve lo sirve en http://127.0.0.1:4780 y deja
                                          corregir desde la pantalla Fidelidad (sumar un archivo a una funcionalidad,
                                          declarar llamadas en calls.yaml). Solo escribe archivos del cerebro
  brains register                         registra en Claude Code los hooks del registro e imprime la línea del MCP
  evidence [--brain <nombre>] [--guide]     para decidir a qué servicio va cada llamada: por base de URL, dónde se
                                            define y con qué coincide; --guide imprime las instrucciones para el modelo
  connections [--brain <nombre>]           qué llamadas viajan entre un cerebro y los que tiene comunicados
  sync [--repos <dir>] [--force]           reindexa los repos cuyo clon avanzó desde el último index y recompila
       [--approve-extractors]
  searches [on | off] [--json]              búsquedas del agente que no encontraron nada y el alias que sugiere cada una.
                                            Apagado por defecto; queda solo en esta máquina y off borra lo guardado
  searches accept <texto> [pieza]           escribe el alias en la página de la pieza y recompila
  searches dismiss <texto>                  no lo propone más
  status [--repos <dir>] [--json]           repos al día o no, conteos del grafo y huecos conocidos;
                                            sale con 1 si algún repo quedó desactualizado
  doctor [--repos <dir>]                    diagnóstico: grafo, índice, clones, hooks y MCP registrados (solo lee)
  promote [id...] [--all] [--write]   pasa borradores revisados de _drafts/ a technology/ y product/ y compila;
           [--overwrite]                        sin --write solo lista; si el brain deja de compilar, deshace todo
  verify [--repos <dir>] [--clone id=ruta]   verifica evidencias contra los clones locales; marca dudosas
         [--days n] [--today AAAA-MM-DD]      sale con 1 si aparecen dudosas nuevas (apto para CI)
  note <nodo> <texto>                       agrega una nota a _drafts/notes/<nodo>.md
  gen claude|agents|cursor|windsurf         reglas para el agente (CLAUDE.md, AGENTS.md, .cursor/rules, .windsurf/rules)
      [--repo <dir|repo-id>] [--write]   imprime por stdout; con --write las deja en el repo
  search <texto> [--types a,b] [--limit n]
  traverse <nodo> [--verbs a,b] [--direction out|in|both] [--depth n]
  contract <nodo> [--endpoint "MÉTODO /ruta"]
  trace --from <nodo|URL|ruta|archivo> [--to <nodo>]
  path <desde> <hasta>                     cómo se relacionan dos piezas (pantalla, funcionalidad, endpoint, método, tabla,
                                           cola, archivo…): el camino más corto, salto por salto con su línea; cruza cerebros
  feature <id|nombre> [--guide]       ficha compacta: endpoints, consumo, datos, relaciones, dominio compartido;
                                            --guide imprime cómo deducir y completar las funcionalidades (para el modelo)
  specs [id|nombre] [--state propuesta|confirmada]   especificaciones de negocio y de producto: sin argumento, cuántas tiene
        [--type negocio|producto] [--untested]      cada funcionalidad, sus casos de uso (cumplidos o no) y cuántos casos de
        [--problems] [--findings] [--guide]         test no verifican ninguna; con una funcionalidad, cada caso de uso y
                                                    cada requisito con sus archivos y sus tests; --problems, solo los
                                                    casos de uso que una persona marcó como mal; --findings, solo las
                                                    reglas con hallazgo (el código no las cumple o no se pueden testear);
                                            --guide-tests, cómo escribir los tests que faltan y anotarlos;
                                            --guide imprime cómo deducirlas del código y de los tests (para el modelo);
  test <archivo...> [--brain <nombre>]     corre esos archivos de test (repo-x:ruta, o su ruta) como los corre el proyecto: con
                                            su motor, desde su paquete, con su Node y sin instalar nada; sale con 1 si
                                            alguno falla
  flow <"MÉTODO /ruta"|Clase.metodo>   pasos controller → servicio → repositorio, con lo que toca cada uno
  screen </ruta|Componente>               pantalla del front de punta a punta: de dónde se llega, a dónde lleva, qué llama del back
  callers <Clase.metodo|Clase> [--depth n]
  impact <pieza>                           qué se ve afectado si cambia una tabla, endpoint, servicio, feat o símbolo
  risk [archivo...] [--diff <archivo|->]  alcance de un cambio: desde un diff (git diff | flowbrain risk --diff -) o archivos
         [--repo <repo-id>]                 tocados, qué funcionalidades, endpoints, pantallas, tablas y repos alcanza
  next [--json]                            qué hacer ahora para que el proyecto quede estable, y qué sigue
  architecture [--repo <repo-id>] [--check]  reglas de architecture.yaml y quién las rompe, ciclos de imports, qué capa
                                            depende de cuál y los archivos más usados; --check muestra solo lo que
                                            rompe una regla y sale con 1 si algo la rompe (para CI)
  pr [número] [--json] [--publish]         qué alcanza el PR de esta rama y qué otros PRs abiertos tocan lo mismo: git no
                                            los puede unir, los dos cambian una función, o uno cambia algo que el otro
                                            usa. Lee GitHub y Bitbucket; el índice tiene que ser de este commit.
                                            --publish lo deja como un comentario en GitHub (para CI: ver action.yml)
  parity <svc-viejo> <svc-nuevo>           qué falta migrar de un servicio a otro: endpoints, pantallas y tablas; con
                                            varios cerebros cada lado puede ser cerebro/svc-x, o cerebro si tiene uno solo
  coverage                                  cuánto del código quedó conectado: pantallas con llamadas, llamadas con
                                            ruta, endpoints con método y que llegan a una tabla, accesos con columnas;
                                            más el informe de los extractores del proyecto y los controles (checks.yaml)
  fidelity [archivo] [--min n] [--max n]    qué tan entendido quedó cada archivo, de 0 a 100, y qué le falta (con su
           [--feature id|ninguna]           línea): llamadas sin resolver, HTTP sin ruta, accesos sin columnas, endpoints
           [--type ext] [--signal s]        sin recorrido o sin respuesta, pantallas sin llamadas. Lista de menor a
           [--limit n] [--plan]             mayor; con un archivo, su detalle. --uncertain lista los de fidelidad
           [--uncertain]                    incierta (sin nada que medir: no tienen puntaje ni entran al promedio). Con
                                            --plan, un plan en texto para que un modelo lleve esos archivos a 100
  unassigned [carpeta] [--feature id|ninguna]  archivos que no son de ninguna funcionalidad ni librería, por carpeta, con
             [--limit n]                    la funcionalidad recomendada y el motivo; marca el código compartido
  calls [--limit n]                         dónde se cortan los recorridos: endpoints que no llegan a una tabla y las
                                            llamadas sin tipo que hay en su camino, con candidatos; se resuelven
                                            declarándolas en calls.yaml (raíz del brain) y reindexando
  drift [svc]                              llamadas que ningún endpoint atiende y endpoints que nadie llama; con varios
                                            cerebros cruza: lo que atiende o llama otro cerebro comunicado no es deriva
  infra [nodo] [--text <t>]                imágenes, compose, pipelines, variables, proxy, Kubernetes, Helm, Terraform y serverless
  eval [archivo] [--min pct]          corre preguntas con respuesta conocida (por defecto evals/questions.json)
                                            y da el porcentaje de aciertos; sale con 1 si queda debajo de --min
  context --prompt <texto> [--repo <dir>]   contexto para inyectar en un prompt (budget por defecto 1500)
  hook claude-code                          hooks UserPromptSubmit y SessionEnd: lee el JSON de Claude Code por stdin
  serve [--sync]                            servidor MCP por stdio; con --sync reindexa solo cuando un clon avanzó

Opciones comunes:
  --root <dir>          raíz del brain, o carpeta con flowbrain.yaml (por defecto $FLOWBRAIN_ROOT, el .flowbrain del
                        proyecto donde estás parado, o el directorio actual)
  --brain <nombre>    con varios cerebros, cuál usar (por defecto, el del repo donde estás parado)
  --projection <p>      resumen | relaciones | contrato | completo
  --budget <n|none>     presupuesto de tokens (por defecto 2000)
  --lang <en|es>        idioma de los mensajes (por defecto inglés); también FLOWBRAIN_LANG=es, la preferencia que
                        guarda el menú, o lang: es en flowbrain.yaml
`;

const help = () => L(HELP_EN, HELP_ES);

type Output = { code: number; stdout: string; stderr: string };

/** Gathers the notices about secrets masked when writing the viewer: they go to stderr, one line each and without the value. */
function maskedNotices() {
  const xs: string[] = [];
  // `rs`: the applied brains, with what was masked when writing their index.
  const stderr = (rs: BrainResult[] = []) => [...rs.flatMap((r) => r.secretsNotices ?? []), ...xs].map((a) => `${L("warning", "aviso")}: ${a}\n`).join("");
  return { onMask: (a: string) => void xs.push(a), stderr };
}

const csvList = (v: string | undefined) => (v === undefined ? undefined : v.split(",").map((s) => s.trim()).filter(Boolean));
/** How long `compile` and `promote --write` wait for another process compiling the same brain (a big brain takes minutes). */
const LOCK_WAIT_MS = 20 * 60_000;

const whole = (v: string | undefined, name: string) => {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n)) throw new QueryError("invalid_parameter", L(`${name} must be an integer`, `${name} debe ser entero`));
  return n;
};

/** The line that reports the Claude Code hooks. */
const lineHooks = (change: boolean, settings: string) =>
  L(
    `Claude Code hooks ${change ? "registered" : "were already registered"} in ${settings} (context for each prompt, notices when the agent searches, notes when the session ends).`,
    `Hooks de Claude Code ${change ? "registrados" : "ya estaban registrados"} en ${settings} (contexto para cada mensaje, avisos cuando el agente busca, notas al cerrar la sesión).`,
  );

/** Runs the CLI without side effects on the process: returns the exit code and outputs. Testable. */
/** The Claude Code commands that `prepareMachine` installs (and `flowbrain uninstall` removes), in `commands/`. */
const COMMANDS_CLAUDE_CODE = [COMMAND_NAME, FEATURES_NAME, STUDY_NAME, SPECS_NAME, TESTS_NAME, COORDINATOR_NAME];

/**
 * Gets the machine ready: the `flowbrain` command on the PATH, the hooks and the Claude Code commands. With `withoutHooks`
 * (`--no-hooks`) it touches nothing of `~/.claude`: neither hooks nor commands.
 */
/**
 * The rules every agent reads before working, in the project and in each repo (an agent opened inside one finds them there):
 * CLAUDE.md and AGENTS.md, and those of Cursor and Windsurf where the folder already uses them. Only the block of FlowBrain is written.
 */
async function installRules(project: string, registry: Registry): Promise<string[]> {
  const repos = new Map<string, Brain>();
  for (const b of registry.brains) for (const r of b.repos) repos.set(resolve(r.path), b);
  const out: string[] = [];
  for (const dir of new Set([resolve(project), ...repos.keys()])) {
    if (!(await stat(dir).then((x) => x.isDirectory(), () => false))) continue;
    const brain = repos.get(dir);
    const ctx = brain ? await loadContext(brain.root).catch(() => null) : null;
    const node = ctx ? repoOf(ctx, await repoName(dir)) : null;
    for (const target of TARGETS) {
      if ((target === "cursor" || target === "windsurf") && !(await stat(join(dir, `.${target}`)).then((x) => x.isDirectory(), () => false))) continue;
      const r = generateRules(target, ctx, node);
      if (await writeRules(dir, r)) out.push(join(dir, r.path));
    }
  }
  return out;
}

async function prepareMachine(env: NodeJS.ProcessEnv, cwd: string, settingsOpt?: string, binOpt?: string, withoutHooks = false): Promise<string[]> {
  const cmd = brainCommand(env);
  const settings = settingsOpt !== undefined ? resolve(cwd, settingsOpt) : join(homedir(), ".claude/settings.json");
  const bin = VERSION === "dev" || binOpt !== undefined ? await installCommand(env, binOpt !== undefined ? resolve(cwd, binOpt) : undefined) : null;
  const addPath = (dir: string) =>
    process.platform === "win32"
      ? L(`add ${dir} to your PATH (Settings > System > About > Advanced system settings > Environment Variables)`, `agregá ${dir} a tu PATH (Configuración > Sistema > Acerca de > Configuración avanzada del sistema > Variables de entorno)`)
      : L(`add export PATH="${dir}:$PATH" to your ~/.zshrc or ~/.bashrc`, `agregá export PATH="${dir}:$PATH" a tu ~/.zshrc o ~/.bashrc`);
  const lineBin = bin
    ? [
        L(
          `flowbrain command at ${bin.file}${bin.inPath ? "" : ` (that folder is not in your PATH: ${addPath(dirname(bin.file))})`}.`,
          `Comando flowbrain en ${bin.file}${bin.inPath ? "" : ` (esa carpeta no está en tu PATH: ${addPath(dirname(bin.file))})`}.`,
        ),
      ]
    : [];
  if (withoutHooks) return [...lineBin, L(`--no-hooks: ${dirname(settings)} was not touched (no hooks, no Claude Code commands).`, `--no-hooks: no se tocó ${dirname(settings)} (ni hooks ni comandos de Claude Code).`)];
  const change = await installHooksClaudeCode(settings, `${cmd} hook claude-code`);
  // The Claude Code commands (the guides for the model) go next to the settings.
  const commands = join(dirname(settings), "commands");
  await mkdir(commands, { recursive: true });
  const commandCC = join(commands, `${COMMAND_NAME}.md`);
  const featCommand = join(commands, `${FEATURES_NAME}.md`);
  const studyCommand = join(commands, `${STUDY_NAME}.md`);
  await writeFile(commandCC, ANALYSIS_GUIDE, "utf8");
  await writeFile(featCommand, FEATURES_GUIDE, "utf8");
  const commandSpecs = join(commands, `${SPECS_NAME}.md`);
  await writeFile(studyCommand, STUDY_GUIDE, "utf8");
  await writeFile(commandSpecs, SPECS_GUIDE, "utf8");
  const commandTests = join(commands, `${TESTS_NAME}.md`);
  await writeFile(commandTests, TESTS_GUIDE, "utf8");
  const commandCoordinator = join(commands, `${COORDINATOR_NAME}.md`);
  await writeFile(commandCoordinator, COORDINATOR_GUIDE, "utf8");
  // The subagents of the coordinated analysis (dec. 321), for each agent present: Claude Code next to the settings.
  const subagents = await installSubagents(subagentDirs(dirname(settings), env, settingsOpt === undefined));
  return [
    ...lineBin,
    lineHooks(change, settings),
    L(`/${COMMAND_NAME} command for Claude Code at ${commandCC}: indexes the project and analyzes the real communication between services.`, `Comando /${COMMAND_NAME} para Claude Code en ${commandCC}: indexa el proyecto y analiza la comunicación real entre servicios.`),
    L(`/${FEATURES_NAME} command at ${featCommand}: deduces and completes the product features of each brain.`, `Comando /${FEATURES_NAME} en ${featCommand}: deduce y completa las funcionalidades de producto de cada cerebro.`),
    L(`/${STUDY_NAME} command at ${studyCommand}: studies how each repo is built and writes the extractors that complete the index.`, `Comando /${STUDY_NAME} en ${studyCommand}: estudia cómo está hecho cada repo y escribe los extractores que completan el índice.`),
    L(`/${SPECS_NAME} command at ${commandSpecs}: deduces the business and product specifications of each feature.`, `Comando /${SPECS_NAME} en ${commandSpecs}: deduce las especificaciones de negocio y de producto de cada funcionalidad.`),
    L(`/${TESTS_NAME} command at ${commandTests}: writes the missing tests for the specifications and records them in each rule.`, `Comando /${TESTS_NAME} en ${commandTests}: escribe los tests que faltan para las especificaciones y los anota en cada regla.`),
    L(`/${COORDINATOR_NAME} command at ${commandCoordinator}: runs the full analysis as a coordinator that delegates each repo, brain and batch of features to a subagent.`, `Comando /${COORDINATOR_NAME} en ${commandCoordinator}: hace el análisis completo como coordinador que delega cada repo, cerebro y tanda de funcionalidades en un subagente.`),
    ...subagents.map((x) => L(`Analysis subagents (flowbrain-study, flowbrain-features, flowbrain-specs) for ${x.agent} in ${x.dir}.`, `Subagentes del análisis (flowbrain-study, flowbrain-features, flowbrain-specs) para ${x.agent} en ${x.dir}.`)),
  ];
}

export async function execute(
  argv: string[],
  env: NodeJS.ProcessEnv = process.env,
  cwd = process.cwd(),
  stdin: () => Promise<string> = async () => "",
  /** To ask the user in a terminal; without this, the commands use their default values. */
  ask?: (question: string) => Promise<string>,
  /** Where to show the progress of a reindex (`brains apply`, `install`, `sync`); without this, it is not shown. */
  report?: Report,
): Promise<Output> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        root: { type: "string" },
        brain: { type: "string" },
        about: { type: "string" },
        projection: { type: "string" },
        budget: { type: "string" },
        types: { type: "string" },
        limit: { type: "string" },
        check: { type: "boolean" },
        baseline: { type: "boolean" },
        verbs: { type: "string" },
        direction: { type: "string" },
        depth: { type: "string" },
        endpoint: { type: "string" },
        from: { type: "string" },
        to: { type: "string" },
        prompt: { type: "string" },
        repo: { type: "string" },
        repos: { type: "string" },
        clone: { type: "string", multiple: true },
        days: { type: "string" },
        today: { type: "string" },
        min: { type: "string" },
        serve: { type: "boolean" },
        port: { type: "string" },
        max: { type: "string" },
        feature: { type: "string" },
        type: { type: "string" },
        signal: { type: "string" },
        state: { type: "string" },
        untested: { type: "boolean" },
        problems: { type: "boolean" },
        findings: { type: "boolean" },
        uncertain: { type: "boolean" },
        plan: { type: "boolean" },
        publish: { type: "boolean" },
        text: { type: "string" },
        diff: { type: "string" },
        write: { type: "boolean" },
        guide: { type: "boolean" },
        "guide-tests": { type: "boolean" },
        "if-outdated": { type: "boolean" },
        force: { type: "boolean" },
        "approve-extractors": { type: "boolean" },
        prune: { type: "boolean" },
        approve: { type: "boolean" },
        engine: { type: "string" },
        "without-sandbox": { type: "boolean" },
        routes: { type: "string" },
        parallel: { type: "string" },
        "specs-batch": { type: "string" },
        role: { type: "string" },
        all: { type: "boolean" },
        done: { type: "boolean" },
        overwrite: { type: "boolean" },
        json: { type: "boolean" },
        "claude-code": { type: "boolean" },
        settings: { type: "string" },
        bin: { type: "string" },
        split: { type: "boolean" },
        include: { type: "string", multiple: true },
        single: { type: "boolean" },
        version: { type: "boolean", short: "v" },
        mcp: { type: "boolean" },
        "no-hooks": { type: "boolean" },
        "no-rules": { type: "boolean" },
        help: { type: "boolean", short: "h" },
        lang: { type: "string" },
      },
    });
  } catch (e) {
    await resolveLocale({ env, cwd });
    return { code: 2, stdout: "", stderr: `${(e as Error).message}\n\n${help()}` };
  }
  const { values: o, positionals } = parsed;
  await resolveLocale({ ...opt("flag", o.lang), env, cwd });
  const [command, arg] = positionals;
  if (o.version) return { code: 0, stdout: `${VERSION}\n`, stderr: "" };
  if (command === "help") return { code: 0, stdout: help(), stderr: "" };
  if (command === "menu") return { code: 2, stdout: "", stderr: L("the menu needs an interactive terminal; without one, use the commands (flowbrain help)\n", "el menú necesita una terminal interactiva; sin ella, usá los comandos (flowbrain help)\n") };
  if (o.help || !command) return { code: command || o.help ? 0 : 2, stdout: help(), stderr: "" };
  // Without --root or $FLOWBRAIN_ROOT: the `.flowbrain` of the project you are standing in (in this folder or above it).
  const explicit = o.root ?? env.FLOWBRAIN_ROOT;
  let root = resolve(cwd, explicit ?? (await findRegistry(cwd)) ?? ".");
  // With progress, each brain says how long it took; without it (tests, other programs) the output does not change between runs.
  /** The tables of the database types this code never queries: left out, removed or still with the page of an earlier index. */
  const unusedTablesLines = (r: BrainResult) => {
    const u = r.unusedTables;
    if (!u) return [];
    return [
      L(`  ${u.total} tables of the database description are not queried by this code: they are not part of the brain (the viewer's 3D map lists them)`, `  ${u.total} tablas de la descripción de la base no las consulta este código: no son parte del cerebro (el Mapa 3D del visor las lista)`),
      ...(u.removed.length ? [L(`  removed the pages of ${u.removed.length} of them, which nobody had completed`, `  se quitaron las páginas de ${u.removed.length}, que nadie había completado`)] : []),
      ...(u.pending.length ? [L(`  ${u.pending.length} still have the page an earlier index gave them; to remove them: flowbrain brains apply ${r.name} --prune`, `  ${u.pending.length} todavía tienen la página que les dio un índice anterior; para quitarlas: flowbrain brains apply ${r.name} --prune`)] : []),
      ...(u.unread.length ? [L(`  warning: ${u.unread.length} queries get the name of their table when they run and could not be read; one of those tables may be used there: ${u.unread.join(", ")}`, `  aviso: ${u.unread.length} consultas reciben el nombre de la tabla al ejecutarse y no se pudieron leer; alguna de esas tablas puede usarse ahí: ${u.unread.join(", ")}`)] : []),
      ...(u.kept.length ? [L(`  ${u.kept.length} stay because somebody completed their page or another page names them: ${u.kept.join(", ")}`, `  ${u.kept.length} se quedan porque alguien completó su página u otra página las nombra: ${u.kept.join(", ")}`)] : []),
    ];
  };
  const brainSummary = (r: BrainResult) => [
    L(
      `${r.name}${r.curated ? "" : " (not curated)"}: ${r.nodes} nodes, ${r.relations} relations; ${r.promoted} pages created, ${r.drafts} drafts to review${report ? ` (${duration(r.ms)})` : ""}`,
      `${r.name}${r.curated ? "" : " (sin curar)"}: ${r.nodes} nodos, ${r.relations} relaciones; ${r.promoted} páginas creadas, ${r.drafts} borradores para revisar${report ? ` (${duration(r.ms)})` : ""}`,
    ),
    ...r.repos.map((x) => `  ${x.repo ?? L("(not indexed)", "(sin indexar)")} ← ${x.path}${x.error ? `: ${x.error}` : ""}`),
    ...r.errors.slice(0, 10).map((e) => L(`  did not compile and stayed as a draft: ${e}`, `  no compiló y quedó como borrador: ${e}`)),
    ...(r.errors.length > 10 ? [L(`  … and ${r.errors.length - 10} more`, `  … y ${r.errors.length - 10} más`)] : []),
    ...[...(r.formatNotices ?? []), ...new Set(r.extractorsNotices ?? [])].map((a) => `  ${L("warning", "aviso")}: ${a}`),
    ...unusedTablesLines(r),
    ...(r.unlinkedNotices ?? []).map((a) => `  ${L("warning", "aviso")}: ${a}`),
  ];
  // Project extractors: with --approve-extractors, whoever indexes by hand approves the new or changed ones (they just
  // wrote or reviewed them). Without the option, an unapproved one does not run and a notice is left.
  const extractorsOptions = o["approve-extractors"] === true ? { approve: true } : undefined;
  // In a terminal, each brain's summary appears as soon as it finishes; otherwise everything goes together on stdout at the end.
  const inLive = report?.liveSummary === true;
  const applyWithProgress = (registry: Awaited<ReturnType<typeof readRegistry>>, only?: string) =>
    apply(registry, only, { ...(report ? { progress: report.progress, ...(inLive ? { onFinish: (r: BrainResult) => report.line(brainSummary(r).join("\n")) } : {}) } : {}), ...(extractorsOptions ? { extractors: extractorsOptions } : {}), ...(o.prune === true ? { prune: true } : {}) });
  /** Total time and the repos that failed (the others went on). Only with progress. */
  const lineTotal = (start: number, failed: string[]) =>
    report
      ? [
          L(`Done in ${duration(Date.now() - start)}.`, `Listo en ${duration(Date.now() - start)}.`) +
            (failed.length ? L(` ${failed.length} repo(s) failed and the rest went on: ${failed.join(", ")} (details above).`, ` Fallaron ${failed.length} repo(s) y los demás siguieron: ${failed.join(", ")} (detalle arriba).`) : ""),
        ]
      : [];
  const failedOf = (rs: BrainResult[]) => rs.flatMap((r) => r.repos.filter((x) => x.error).map((x) => `${r.name}/${x.repo ?? basename(x.path)}`));
  const applySummary = (rs: BrainResult[], viewer: string | null, start?: number) => [
    ...(inLive ? [] : rs.flatMap(brainSummary)),
    ...(viewer ? [L(`viewer for all brains: ${viewer}`, `visor de todos los cerebros: ${viewer}`)] : []),
    ...(start !== undefined ? lineTotal(start, failedOf(rs)) : []),
  ];
  const failure = (rs: Awaited<ReturnType<typeof apply>>) => rs.some((r) => r.repos.some((x) => x.error) || r.nodes === 0);

  try {
    if (command === "test") {
      const reg = await readRegistry(root);
      if (o.brain && !reg.brain(o.brain)) throw new QueryError("invalid_parameter", L(`no such brain: ${o.brain}`, `no existe el cerebro: ${o.brain}`));
      const r = await runTestFiles(reg, positionals.slice(1), cwd, opt("brain", o.brain));
      return { code: r.ok ? 0 : 1, stdout: r.text, stderr: "" };
    }

    if (command === "init") {
      const r = await init(resolve(cwd, arg ?? "."), { claudeCode: o["claude-code"] === true, ...(o.settings !== undefined ? { settings: resolve(cwd, o.settings) } : {}), env });
      const lines = [
        L(`brain ready at ${r.root}`, `brain listo en ${r.root}`),
        ...r.created.map((c) => `  ${c}`),
        "",
        L("MCP server (one line, only once):", "Servidor MCP (una línea, una sola vez):"),
        `  ${r.mcp}`,
        "",
        r.hooks
          ? lineHooks(r.hooks.change, r.hooks.settings)
          : L("Claude Code hooks: run it again with --claude-code to register them in ~/.claude/settings.json.", "Hooks de Claude Code: repetí con --claude-code para registrarlos en ~/.claude/settings.json."),
        "",
        L(`Next: ${r.command} draft /path/to/a/repo --root ${r.root}`, `Siguiente: ${r.command} draft /ruta/a/un/repo --root ${r.root}`),
      ];
      return { code: 0, stdout: lines.join("\n") + "\n", stderr: "" };
    }

    if (command === "setup") {
      // Only the machine: the command on the PATH, the hooks and the Claude Code commands. It touches no project.
      // With --mcp (used by "Update FlowBrain"), it also registers the MCP server again with this command.
      const lines = await prepareMachine(env, cwd, o.settings, o.bin, o["no-hooks"] === true);
      if (o.mcp) lines.push(...(await refreshMcp(brainCommand(env))));
      return { code: 0, stdout: lines.join("\n") + "\n", stderr: "" };
    }

    if (command === "uninstall") {
      // The opposite of setup/install on the machine: removes FlowBrain's hooks (leaves others') and the Claude Code commands
      // it installed. The MCP server is registered by Claude Code: the line to remove it is printed.
      const settings = o.settings !== undefined ? resolve(cwd, o.settings) : join(homedir(), ".claude/settings.json");
      const removed = await installHooksClaudeCode(settings, null);
      const commands = join(dirname(settings), "commands");
      const deleted: string[] = [];
      for (const n of COMMANDS_CLAUDE_CODE) {
        const f = join(commands, `${n}.md`);
        if (await rm(f).then(() => true, () => false)) deleted.push(f);
      }
      deleted.push(...(await removeSubagents(subagentDirs(dirname(settings), env, o.settings === undefined))));
      const lines = [
        removed
          ? L(`FlowBrain hooks removed from ${settings} (the others stay; the previous file is backed up next to it).`, `Hooks de FlowBrain quitados de ${settings} (los demás quedan; el archivo anterior quedó respaldado al lado).`)
          : L(`There were no FlowBrain hooks in ${settings}.`, `No había hooks de FlowBrain en ${settings}.`),
        deleted.length
          ? L(`Claude Code commands removed: ${deleted.join(", ")}`, `Comandos de Claude Code borrados: ${deleted.join(", ")}`)
          : L(`There were no FlowBrain commands in ${commands}.`, `No había comandos de FlowBrain en ${commands}.`),
        "",
        L("To remove the MCP server, run:", "Para quitar el servidor MCP, corré:"),
        "  claude mcp remove --scope user flowbrain",
        L("The projects' .flowbrain/ folders are left as they are.", "Las carpetas .flowbrain/ de los proyectos quedan como están."),
      ];
      return { code: 0, stdout: lines.join("\n") + "\n", stderr: "" };
    }

    if (command === "install") {
      // A single command, standing in the project. It gets the machine ready (command on the PATH and Claude Code hooks, without
      // tying them to a folder) and builds `.flowbrain/` in the project: it asks where the repos are and how to split them.
      const project = resolve(cwd, arg ?? ".");
      const cmd = brainCommand(env);
      const lines = [...(await prepareMachine(env, cwd, o.settings, o.bin, o["no-hooks"] === true)), ""];
      const reg = join(project, PROJECT_FOLDER);
      await mkdir(reg, { recursive: true });
      if (!(await isRegistry(reg))) {
        const resp = o.repos ?? (ask ? (await ask(L(`Which folder are the repositories in? (Enter: ${project}) `, `¿En qué carpeta están los repositorios? (Enter: ${project}) `))).trim() : "");
        const folder = resolve(project, resp || ".");
        if (!(await stat(folder).then((x) => x.isDirectory(), () => false))) throw new QueryError("invalid_parameter", L(`folder does not exist: ${folder}`, `no existe la carpeta: ${folder}`));
        // A folder with code but no repos inside: it is the repo itself.
        const found = await findRepos(folder);
        // `--include` (what the app sends): only the repos the person left in.
        const chosen = o.include?.map((x) => resolve(folder, x));
        // One of its parts too, when the repo is a workspace: `brains detect` offers them.
        const parts = chosen?.some((x) => !found.some((f) => samePath(f, x))) ? (await workspaceParts(folder)).map((x) => x.path) : [];
        const unknown = chosen?.find((x) => ![...(found.length ? found : [folder]), ...parts].some((f) => samePath(f, x)));
        if (unknown) throw new QueryError("invalid_parameter", L(`not one of the repositories found in ${folder}: ${unknown}`, `no es uno de los repositorios de ${folder}: ${unknown}`));
        const paths = chosen?.length ? chosen : found.length ? found : [folder];
        let split = false;
        if (paths.length > 1) {
          if (paths.length > MAX_BRAINS) lines.push(L(`There are ${paths.length} repos and the maximum is ${MAX_BRAINS} brains: they all go in one; group them in ${join(reg, REGISTRY_FILE)}.`, `Hay ${paths.length} repos y el máximo es ${MAX_BRAINS} cerebros: quedan todos en uno; agrupalos en ${join(reg, REGISTRY_FILE)}.`));
          else if (o.split || o.single) split = o.split === true;
          else if (ask) {
            const r = (await ask(L(`Found ${paths.length}: ${paths.map((x) => basename(x)).join(", ")}.\nOne brain for each (1) or all in the same brain (2)? (Enter: 1) `, `Encontré ${paths.length}: ${paths.map((x) => basename(x)).join(", ")}.\n¿Un cerebro por cada uno (1) o todos en un mismo cerebro (2)? (Enter: 1) `))).trim();
            split = r !== "2";
          } else split = true;
        }
        const c = await createRegistry(reg, project, paths, split);
        lines.push(
          L(
            `registry created at ${c.file}: ${c.repos.length} ${c.repos.length === 1 ? "repo" : "repos"} in ${c.brains.length === 1 ? "one brain" : `${c.brains.length} brains`}`,
            `registro creado en ${c.file}: ${c.repos.length} ${c.repos.length === 1 ? "repo" : "repos"} en ${c.brains.length === 1 ? "un cerebro" : `${c.brains.length} cerebros`}`,
          ),
          ...c.repos.map((x) => `  ${x.name}: ${[...x.stack, ...x.languages].join(", ") || L("no recognized code", "sin código reconocido")}; ${L(`${x.endpoints} endpoints, ${x.screens} screens, ${x.tables} tables`, `${x.endpoints} endpoints, ${x.screens} pantallas, ${x.tables} tablas`)}`),
        );
        await ensureGitignore(reg);
      } else lines.push(L(`existing registry at ${join(reg, REGISTRY_FILE)}: updating it`, `registro existente en ${join(reg, REGISTRY_FILE)}: se actualiza`));
      const registry = await readRegistry(reg);
      const start = Date.now();
      const rs = await applyWithProgress(registry);
      const masked = maskedNotices();
      const viewer = await writeViewer(registry, report?.progress, masked.onMask);
      report?.finish();
      const ruled = o["no-rules"] === true ? [] : await installRules(project, registry);
      lines.push(
        ...applySummary(rs, viewer, start),
        ...(ruled.length
          ? ["", L("Working rules for the agents (commit them so the whole team gets them):", "Reglas de trabajo para los agentes (commitealas para que le lleguen a todo el equipo):"), ...ruled.map((x) => `  ${x}`)]
          : []),
        "",
        L(
          `To regroup the repos or turn off the communication between brains, edit ${join(reg, REGISTRY_FILE)} and run again: flowbrain install`,
          `Para reagrupar los repos o apagar la comunicación entre cerebros, editá ${join(reg, REGISTRY_FILE)} y volvé a correr: flowbrain install`,
        ),
        "",
        L("MCP server (once per machine; if you already registered it, no need):", "Servidor MCP (una sola vez por máquina; si ya lo registraste, no hace falta):"),
        "  claude mcp remove --scope user flowbrain",
        `  claude mcp add --scope user flowbrain -- ${mcpCommand(cmd)} serve --sync`,
      );
      return { code: failure(rs) ? 1 : 0, stdout: lines.join("\n") + "\n", stderr: masked.stderr(rs) };
    }

    if (command === "viewer") {
      if (!(await isRegistry(root))) throw new QueryError("invalid_parameter", L(`no ${REGISTRY_FILE} in ${root}: the viewer of a standalone brain is _build/viewer.html and flowbrain compile writes it`, `no hay ${REGISTRY_FILE} en ${root}: el visor de un brain suelto es _build/viewer.html y lo deja flowbrain compile`));
      // The server keeps running: the entry point starts it, not this dispatcher (which returns and finishes).
      if (o.serve) throw new QueryError("invalid_parameter", L("flowbrain viewer --serve runs directly from the terminal", "flowbrain viewer --serve se corre directo desde la terminal"));
      const masked = maskedNotices();
      const viewer = await writeViewer(await readRegistry(root), undefined, masked.onMask);
      return { code: viewer ? 0 : 1, stdout: viewer ? `${viewer}\n` : L("no brain is compiled: run flowbrain brains apply\n", "ningún cerebro está compilado: corré flowbrain brains apply\n"), stderr: masked.stderr() };
    }
    if (command === "brains") {
      if (arg === "propose") {
        const folders = positionals.slice(2).map((c) => resolve(cwd, c));
        if (!folders.length) throw new QueryError("invalid_parameter", L("usage: flowbrain brains propose <folder...> --root <registry folder>", "uso: flowbrain brains propose <carpeta...> --root <carpeta del registro>"));
        const r = await propose(root, folders);
        const lines = [
          L(`proposal at ${r.file}: ${r.repos.length} repos`, `propuesta en ${r.file}: ${r.repos.length} repos`),
          ...r.repos.map((x) =>
            L(
              `  ${x.name}: ${[...x.stack, ...x.languages].join(", ") || "no recognized code"}; ${x.endpoints} endpoints, ${x.screens} screens, ${x.tables} tables${x.bases.length ? `; calls through ${x.bases.map((b) => b.base).join(", ")}` : ""}`,
              `  ${x.name}: ${[...x.stack, ...x.languages].join(", ") || "sin código reconocido"}; ${x.endpoints} endpoints, ${x.screens} pantallas, ${x.tables} tablas${x.bases.length ? `; llama por ${x.bases.map((b) => b.base).join(", ")}` : ""}`,
            ),
          ),
          L("review the file (group the repos into brains and answer the questions) and run: flowbrain brains apply", "revisá el archivo (agrupá los repos en cerebros y respondé las preguntas) y corré: flowbrain brains apply"),
        ];
        return { code: 0, stdout: lines.join("\n") + "\n", stderr: "" };
      }
      if (arg === "detect") {
        // What there is in a folder before setting it up: nothing is written.
        const folder = resolve(cwd, positionals[2] ?? ".");
        const found = await findRepos(folder), repos = [];
        for (const p of found.length ? found : folderLanguages(folder).length ? [folder] : []) repos.push({ ...(await detectRepo(p)), extensions: folderLanguages(p) });
        return { code: 0, stdout: o.json ? JSON.stringify({ folder, max: MAX_BRAINS, repos, parts: repos.length === 1 && repos[0]!.path === folder ? await workspaceParts(folder) : [] }) + "\n" : repos.map((x) => `${repoLine(x, x.extensions, folder)}\n`).join("") || L("no code found\n", "no encontré código\n"), stderr: "" };
      }
      if (!(await isRegistry(root))) throw new QueryError("invalid_parameter", L(`no ${REGISTRY_FILE} in ${root}; create it with: flowbrain brains propose <folder> --root ${root}`, `no hay ${REGISTRY_FILE} en ${root}; creálo con: flowbrain brains propose <carpeta> --root ${root}`));
      if (arg === "apply") {
        const registry = await readRegistry(root);
        const only = positionals[2];
        if (only && !registry.brain(only)) throw new QueryError("unknown_node", L(`brain does not exist: ${only}`, `no existe el cerebro: ${only}`));
        // `--if-outdated` (what the menu runs right after an update): reindex the whole project only when some brain
        // was indexed or compiled with a format this version replaced; otherwise there is nothing to do.
        if (o["if-outdated"]) {
          const outdated = registry.brains.filter((b) => (!only || b.name === only) && indexOutdated(b.root)).map((b) => b.name);
          // Updates from a menu older than 0.15 land here: it can only say that the analysis has to be redone (dec. 322).
          const reanalyze = registry.brains.some((b) => (!only || b.name === only) && analysisOutdated(b.root))
            ? L("This version also requires analyzing the whole project again from scratch: open flowbrain and pick Analyze the whole project.\n", "Esta versión además requiere volver a analizar todo el proyecto desde cero: abrí flowbrain y elegí Analizar el proyecto completo.\n")
            : "";
          if (!outdated.length) return { code: 0, stdout: L("The index is up to date with this version: nothing to reindex.\n", "El índice está al día con esta versión: no hace falta reindexar.\n") + reanalyze, stderr: "" };
          if (reanalyze) process.stderr.write(reanalyze);
          process.stderr.write(L(`This version changed the index format (${outdated.join(", ")} used the earlier one): reindexing the whole project…\n`, `Esta versión cambió el formato del índice (${outdated.join(", ")} tenía el anterior): reindexo todo el proyecto…\n`));
        }
        const start = Date.now();
        const rs = await applyWithProgress(registry, only);
        const masked = maskedNotices();
        const viewer = await writeViewer(registry, report?.progress, masked.onMask);
        report?.finish();
        return { code: failure(rs) ? 1 : 0, stdout: applySummary(rs, viewer, start).join("\n") + "\n", stderr: masked.stderr(rs) };
      }
      if (arg === "viewer") {
        const masked = maskedNotices();
        const viewer = await writeViewer(await readRegistry(root), undefined, masked.onMask);
        return { code: viewer ? 0 : 1, stdout: viewer ? `${viewer}\n` : L("no brain is compiled: run flowbrain brains apply\n", "ningún cerebro está compilado: corré flowbrain brains apply\n"), stderr: masked.stderr() };
      }
      if (arg === "register") {
        // Claude Code hooks pointing at the registry (each prompt uses the current repo's brain) and the MCP line.
        const cmd = brainCommand(env);
        const settings = o.settings !== undefined ? resolve(cwd, o.settings) : join(homedir(), ".claude/settings.json");
        const change = await installHooksClaudeCode(settings, `${cmd} hook claude-code --root ${quotes(root)}`);
        const lines = [
          lineHooks(change, settings),
          "",
          L(
            "MCP server (one line, only once; if there was one already, remove it first with: claude mcp remove --scope user flowbrain; the one from before the rename was called brain):",
            "Servidor MCP (una línea, una sola vez; si ya había uno, quitálo antes con: claude mcp remove --scope user flowbrain; el de antes del cambio de nombre se llamaba brain):",
          ),
          `  claude mcp add --scope user flowbrain -- ${mcpCommand(cmd)} serve --sync --root ${quotes(root)}`,
        ];
        return { code: 0, stdout: lines.join("\n") + "\n", stderr: "" };
      }
      if (arg) throw new QueryError("invalid_parameter", L(`unknown subcommand: brains ${arg}`, `subcomando desconocido: cerebros ${arg}`));
      return { code: 0, stdout: await list(root), stderr: "" };
    }

    // With a brain registry, the rest of the commands work on one: the requested one, or the current repo's.
    // The hook picks its own further below, by the directory Claude Code sends it, and never fails.
    const registryRoot = (await isRegistry(root)) ? root : null;
    if (command === "coverage" && o.guide) return { code: 0, stdout: STUDY_GUIDE, stderr: "" };
    if (command === "feature" && o.guide) return { code: 0, stdout: FEATURES_GUIDE, stderr: "" };
    if (command === "specs" && o.guide) return { code: 0, stdout: SPECS_GUIDE, stderr: "" };
    if (command === "specs" && o["guide-tests"]) return { code: 0, stdout: TESTS_GUIDE, stderr: "" };
    if (command === "plan") {
      // The analysis plan for the coordinator agent (dec. 321): FlowBrain plans, the agent launches the subagents.
      if (o.guide) return { code: 0, stdout: COORDINATOR_GUIDE, stderr: "" };
      if (o.role !== undefined) {
        const r = role(o.role);
        if (!r) throw new QueryError("invalid_parameter", L(`unknown role: ${o.role} (use study, features or specs)`, `rol desconocido: ${o.role} (usá study, features o specs)`));
        return { code: 0, stdout: r.prompt + "\n", stderr: "" };
      }
      if (!registryRoot) throw new QueryError("invalid_parameter", L(`plan needs a registry: no ${REGISTRY_FILE} in ${root}`, `plan necesita un registro: no hay ${REGISTRY_FILE} en ${root}`));
      const registry = await readRegistry(registryRoot);
      if (o.brain && !registry.brain(o.brain)) throw new QueryError("unknown_node", L(`brain does not exist: ${o.brain}`, `no existe el cerebro: ${o.brain}`));
      if (o.done) {
        // The coordinator's last step (dec. 322): the analysis of this version is stamped, so an update that raises
        // ANALYSIS_VERSION knows this project has to be analyzed again from scratch.
        // A brain never created (no folder) was not analyzed either: it is left without a stamp.
        const brains = registry.brains.filter((b) => (!o.brain || b.name === o.brain) && existsSync(b.root));
        for (const b of brains) await stampAnalysis(b.root);
        // What is left for a person does not block the stamp, but it is said here, where the analysis ends (dec. 327).
        // The count never stops the stamp: a brain whose index cannot be read is counted without its connections.
        const left = questionCounts(await questions(registry, o.brain).catch(() => questions(registry, o.brain, { connections: false }))).open;
        const pending = left ? L(`${left} open ${left === 1 ? "question waits" : "questions wait"} for a person: flowbrain questions lists them and flowbrain questions ask goes through them in the terminal.\n`, `${left === 1 ? "Queda 1 pregunta abierta" : `Quedan ${left} preguntas abiertas`} para una persona: flowbrain questions las lista y flowbrain questions ask las recorre en la terminal.\n`) : "";
        return { code: 0, stdout: L(`Analysis stamped as finished (version ${ANALYSIS_VERSION}) in ${brains.map((b) => b.name).join(", ")}.\n`, `Análisis marcado como terminado (versión ${ANALYSIS_VERSION}) en ${brains.map((b) => b.name).join(", ")}.\n`) + pending, stderr: "" };
      }
      const p = await plan(registry, { ...opt("parallel", whole(o.parallel, "--parallel")), ...opt("specsBatch", whole(o["specs-batch"], "--specs-batch")), ...(o.all ? { all: true } : {}), ...opt("brain", o.brain) });
      return { code: 0, stdout: o.json ? stringifyCanonical(p) : planText(p), stderr: "" };
    }
    if (command === "questions") {
      // The open questions of the analysis, wherever each agent left them (dec. 327).
      if (!registryRoot) throw new QueryError("invalid_parameter", L(`questions needs a registry: no ${REGISTRY_FILE} in ${root}`, `questions necesita un registro: no hay ${REGISTRY_FILE} en ${root}`));
      const registry = await readRegistry(registryRoot);
      if (o.brain && !registry.brain(o.brain)) throw new QueryError("unknown_node", L(`brain does not exist: ${o.brain}`, `no existe el cerebro: ${o.brain}`));
      if (arg === "answer") {
        const id = positionals[2], text = positionals.slice(3).join(" ");
        if (!id || !text.trim()) throw new QueryError("invalid_parameter", L('usage: flowbrain questions answer <id> "<answer>"', 'uso: flowbrain questions answer <id> "<respuesta>"'));
        const q = await answerQuestion(registry, id, text);
        return { code: 0, stdout: o.json ? stringifyCanonical(q) : answerMessage(q), stderr: "" };
      }
      if (arg === "ask") {
        // Goes through them with the person, here, without a model (dec. 328). What it says goes ahead of each prompt.
        if (!ask) throw new QueryError("invalid_parameter", L('questions ask needs a terminal to ask in: here, answer one by one with flowbrain questions answer <id> "<answer>"', 'questions ask necesita una terminal donde preguntar: acá, respondé de a una con flowbrain questions answer <id> "<respuesta>"'));
        let said = "";
        await askQuestions(
          {
            list: () => readRegistry(registryRoot).then((r) => questions(r, o.brain)),
            answer: async (id, text) => answerMessage(await answerQuestion(registry, id, text)),
            ask: (q) => { const prompt = said + q; said = ""; return ask(prompt); },
            write: (t) => { said += t; },
          },
          opt("about", o.about),
        );
        return { code: 0, stdout: said, stderr: "" };
      }
      if (arg) throw new QueryError("invalid_parameter", L(`questions does not understand "${arg}": use flowbrain questions [--json], flowbrain questions ask or flowbrain questions answer <id> "<answer>"`, `questions no entiende "${arg}": usá flowbrain questions [--json], flowbrain questions ask o flowbrain questions answer <id> "<respuesta>"`));
      const qs = await questions(registry, o.brain);
      return { code: 0, stdout: o.json ? stringifyCanonical({ ...questionCounts(qs), questions: qs }) : questionsText(qs), stderr: "" };
    }
    if (command === "evidence") {
      // With --guide, the instructions for the model that will analyze; without it, the report.
      if (o.guide) return { code: 0, stdout: ANALYSIS_GUIDE, stderr: "" };
      if (!registryRoot) throw new QueryError("invalid_parameter", L(`evidence needs a registry: no ${REGISTRY_FILE} in ${root}`, `evidence necesita un registro: no hay ${REGISTRY_FILE} en ${root}`));
      const registry = await readRegistry(registryRoot);
      if (o.brain && !registry.brain(o.brain)) throw new QueryError("unknown_node", L(`brain does not exist: ${o.brain}`, `no existe el cerebro: ${o.brain}`));
      return { code: 0, stdout: stringifyCanonical(await evidence(registry, o.brain)), stderr: "" };
    }
    if (command === "connections") {
      if (!registryRoot) throw new QueryError("invalid_parameter", L(`connections needs a registry: no ${REGISTRY_FILE} in ${root}`, `conexiones necesita un registro: no hay ${REGISTRY_FILE} en ${root}`));
      return { code: 0, stdout: stringifyCanonical(await createMulti(registryRoot, { cwd }).connections(o.brain)), stderr: "" };
    }
    if (command === "pr") {
      if (!registryRoot) throw new QueryError("invalid_parameter", L(`pr needs a registry: no ${REGISTRY_FILE} in ${root}`, `pr necesita un registro: no hay ${REGISTRY_FILE} en ${root}`));
      const { report: r, host } = await prReport(await readRegistry(registryRoot), registryRoot, { ...opt("number", whole(arg, L("the pull request", "el PR"))), cwd, env });
      const stdout = o.json ? stringifyCanonical(r) : prMarkdown(r);
      if (!o.publish) return { code: 0, stdout, stderr: "" };
      // The summary of the run takes the whole report, whatever happens with the comment.
      if (env["GITHUB_STEP_SUMMARY"]) await appendFile(env["GITHUB_STEP_SUMMARY"], prMarkdown(r));
      if (!r.pr) return { code: 1, stdout, stderr: L("there is no pull request to comment on\n", "no hay un PR donde comentar\n") };
      try {
        const how = await publishComment(host, r.pr.number, prComment(r));
        return { code: 0, stdout, stderr: `${{ created: L("comment published", "comentario publicado"), updated: L("comment updated", "comentario actualizado"), unchanged: L("the comment already said this", "el comentario ya decía esto") }[how]}: ${r.pr.url}\n` };
      } catch (e) {
        // GitHub gives the pull requests of a fork a token that only reads: that is not a failure of the change.
        if (r.fork && !(e instanceof QueryError)) return { code: 0, stdout, stderr: L("the pull request comes from a fork and its token cannot comment: the report is in the summary of the run\n", "el PR viene de un fork y su token no puede comentar: el informe está en el resumen de la corrida\n") };
        throw e;
      }
    }
    if (command === "next") {
      const { brain: only } = o, multi = registryRoot ? createMulti(registryRoot, { cwd }) : null, all: Array<{ brain: string | null; path: StableAnswer }> = [];
      for (const b of multi ? (await readRegistry(registryRoot!)).brains.filter((x) => !only || x.name === only) : [{ name: null, root }]) {
        const drafts = (await listDrafts({ name: b.name ?? "", root: b.root })).length;
        if (!multi) all.push({ brain: null, path: stablePath(await loadContext(b.root), { drafts }) });
        else {
          const c = await multi.resolve(b.name!);
          all.push({ brain: b.name, path: ((await c.annotate("next_step", { drafts }, {})) as { path: StableAnswer }).path });
        }
      }
      if (only && !all.length) throw new QueryError("invalid_parameter", L(`brain does not exist: ${only}`, `no existe el cerebro: ${only}`));
      return { code: 0, stdout: o.json ? stringifyCanonical(all.length === 1 ? { ...all[0]!.path, ...(all[0]!.brain ? { brain: all[0]!.brain } : {}) } : Object.fromEntries(all.map((x) => [x.brain, x.path]))) : all.map((x) => nextText(x.path, all.length > 1 ? x.brain : null)).join("\n"), stderr: "" };
    }
    if (command === "searches") return { code: 0, stdout: await searches(root, positionals.slice(1), { json: o.json === true, env }), stderr: "" };
    if (command === "parity" && registryRoot) {
      // With a registry, each side can be in its own brain (`brain/svc-x`, or `brain` if it has a single service).
      if (!arg || !positionals[2]) throw new QueryError("invalid_parameter", L("usage: flowbrain parity <old> <new>, each as svc-x, brain/svc-x or brain", "uso: flowbrain parity <viejo> <nuevo>, cada uno como svc-x, cerebro/svc-x o cerebro"));
      const b = o.budget === undefined ? undefined : o.budget === "none" ? null : whole(o.budget, "--budget");
      return { code: 0, stdout: stringifyCanonical(await createMulti(registryRoot, { cwd }).parity({ old: arg, new: positionals[2], ...(b !== undefined ? { budget_tokens: b } : {}) }, o.brain)), stderr: "" };
    }
    if (command === "path" && registryRoot) {
      // Each piece can be in its own brain: the path crosses them.
      if (!arg || !positionals[2]) throw new QueryError("invalid_parameter", PATH_USAGE());
      const { result, contexts } = await createMulti(registryRoot, { cwd }).path({ from: arg, to: positionals[2] }, o.brain);
      return { code: 0, stdout: stringifyCanonical(withChanges(result, contexts.flatMap((c) => (c.code ? changedRepos(c.code) : [])), [])), stderr: "" };
    }
    if (registryRoot && command === "status" && !o.brain) {
      // With several brains and no --brain: the status of each one, instead of asking you to choose.
      const registry = await readRegistry(root);
      const own = registry.fromDirectory(cwd);
      if (!own && registry.brains.length > 1) {
        const folders = folderList(o.repos ?? env.FLOWBRAIN_REPOS).map((d) => resolve(cwd, d));
        const all = await Promise.all(registry.brains.map(async (c) => ({ name: c.name, e: await brainState(c.root, folders) })));
        const code = all.some((t) => t.e.stale) ? 1 : 0;
        if (o.json) return { code: code, stdout: stringifyCanonical(Object.fromEntries(all.map((t) => [t.name, t.e]))), stderr: "" };
        return { code: code, stdout: [...all.map((t) => `== ${t.name} ==\n${stateText(t.e)}`), agentSetupText(await agentSetup(opt("settings", o.settings === undefined ? undefined : resolve(cwd, o.settings)))), await searchesNotice(root, env)].filter(Boolean).join("\n"), stderr: "" };
      }
    }
    // With several brains, queries cross like in the MCP: what another brain serves, calls or uses is annotated.
    let cross: { name: string } | null = null;
    let selected: Brain | null = null;
    if (registryRoot && command !== "hook") {
      const registry = await readRegistry(root);
      const c = o.brain ? registry.brain(o.brain) : (registry.fromDirectory(cwd) ?? (registry.brains.length === 1 ? registry.brains[0]! : null));
      if (!c)
        throw new QueryError(
          "invalid_parameter",
          o.brain
            ? L(`brain does not exist: ${o.brain}`, `no existe el cerebro: ${o.brain}`)
            : L(`there are several brains (${registry.brains.map((x) => x.name).join(", ")}); pick one with --brain`, `hay varios cerebros (${registry.brains.map((x) => x.name).join(", ")}); elegí uno con --brain`),
        );
      root = c.root;
      selected = c;
      if (registry.brains.length > 1 || registry.external.length || registry.said.length) cross = { name: c.name };
    } else if (o.brain) throw new QueryError("invalid_parameter", L(`--brain needs a registry: no ${REGISTRY_FILE} in ${root}`, `--brain necesita un registro: no hay ${REGISTRY_FILE} en ${root}`));

    if (command === "extractors") {
      // Approval by content: the hash of each approved extractor stays in `_build/` (not versioned), so an
      // extractor that arrives with a `git pull` or that changed does not run until the person approves it here.
      if (arg !== undefined && arg !== "approve") throw new QueryError("invalid_parameter", L(`unknown subcommand: ${arg} (use: flowbrain extractors [approve [path...]])`, `subcomando desconocido: ${arg} (usá: flowbrain extractors [approve [ruta...]])`));
      const withoutSandbox = hasSandboxOnThisSystem() ? "" : L(" (no sandbox on this system)", " (sin sandbox en este sistema)");
      if (arg === "approve") {
        const facts = await approveExtractors(root, { ...(o.repo !== undefined ? { repo: o.repo } : {}), paths: positionals.slice(2), noSandbox: o["without-sandbox"] === true });
        if (!facts.length) return { code: 1, stdout: "", stderr: L(`no extractors to approve in ${root}\n`, `no hay extractores para aprobar en ${root}\n`) };
        const lines = [
          L(`approved ${facts.length} extractor(s)${o["without-sandbox"] ? ", also to run without a sandbox" : ""}:`, `aprobados ${facts.length} extractor(es)${o["without-sandbox"] ? ", también para correr sin sandbox" : ""}:`),
          ...facts.map((e) => `  ${e.path} ${e.sha256.slice(0, 12)}`),
          ...(withoutSandbox && !o["without-sandbox"] ? [L(`this system has no sandbox: they will not run until you accept it with --without-sandbox or ${ENV_NO_SANDBOX}=1`, `este sistema no tiene sandbox: no van a correr hasta que lo aceptes con --without-sandbox o ${ENV_NO_SANDBOX}=1`)] : []),
          L("they run the next time you index (flowbrain brains apply, index or sync)", "corren la próxima vez que indexes (flowbrain brains apply, index o sync)"),
        ];
        return { code: 0, stdout: lines.join("\n") + "\n", stderr: "" };
      }
      const xs = await listExtractors(root, o.repo);
      if (!xs.length) return { code: 0, stdout: L(`no extractors in ${root}/extractors\n`, `no hay extractores en ${root}/extractors\n`), stderr: "" };
      const statusOf = (e: (typeof xs)[number]) =>
        e.approved ? L("approved", "aprobado") + (e.noSandbox ? L(", also without a sandbox", ", también sin sandbox") : "") : e.changed ? L("CHANGED since it was approved: it does not run", "CAMBIÓ desde que se aprobó: no corre") : L("NEW, not approved: it does not run", "NUEVO, sin aprobar: no corre");
      const missing = xs.filter((e) => !e.approved).length, flag = await brainFlag(root);
      // Approved is not the same as working: how the last indexing went, if it failed, goes next to it.
      const failed = new Map((await readExtractorReports(root)).filter((r) => r.error).map((r) => [`${r.repo}/${r.extractor}`, r.error!]));
      const shared = new Map(xs.filter((e) => e.shared.length).map((e) => [e.repo, e.shared]));
      const lines = [
        ...xs.map((e) => `  ${e.path} ${e.sha256.slice(0, 12)}: ${statusOf(e)}${failed.has(`${e.repo}/${e.name}`) ? L(`; FAILED in the last indexing: ${failed.get(`${e.repo}/${e.name}`)}`, `; FALLÓ en la última indexación: ${failed.get(`${e.repo}/${e.name}`)}`) : ""}`),
        ...[...shared].map(([repo, files]) => L(`  shared by those of ${repo}, covered by their approval: ${files.join(", ")}`, `  compartidos por los de ${repo}, los cubre su aprobación: ${files.join(", ")}`)),
        ...(missing ? [L(`${missing} without approval: read them and approve them with flowbrain extractors approve${flag}${withoutSandbox}`, `${missing} sin aprobar: leelos y aprobalos con flowbrain extractors approve${flag}${withoutSandbox}`)] : []),
      ];
      return { code: missing || failed.size ? 1 : 0, stdout: lines.join("\n") + "\n", stderr: "" };
    }

    if (command === "profile") {
      // The project profile (dec. 285-287): `profile check <file>` validates one without indexing; without arguments, what
      // the last indexing of each repo left (rules, matches, coverage and validity).
      if (arg === "check") {
        const file = positionals[2];
        if (!file) throw new QueryError("invalid_parameter", L("usage: flowbrain profile check <profiles/repo.yaml>", "uso: flowbrain profile check <profiles/repo.yaml>"));
        const text = await readFile(resolve(cwd, file), "utf8");
        const v = validateProfileText(text);
        if (v.errors.length) return { code: 1, stdout: "", stderr: [L(`${file}: ${v.errors.length} error(s), the profile would not be applied:`, `${file}: ${v.errors.length} error(es), el perfil no se aplicaría:`), ...v.errors.map((e) => `  ${e}`)].join("\n") + "\n" };
        return { code: 0, stdout: L(`${file}: valid (${v.profile!.rules?.length ?? 0} rules, ${v.profile!.layers?.length ?? 0} layer rules); index to see what each rule matches\n`, `${file}: válido (${v.profile!.rules?.length ?? 0} reglas, ${v.profile!.layers?.length ?? 0} de capas); indexá para ver qué encuentra cada regla\n`), stderr: "" };
      }
      if (arg === "test") {
        // Read-only: the repo indexed in memory with its profile and extractors (dec. 321). Nothing is written.
        if (!o.repo) throw new QueryError("invalid_parameter", L("usage: flowbrain profile test --repo <repo-id> [--brain <brain>] [--approve-extractors] [--routes <file>]", "uso: flowbrain profile test --repo <repo-id> [--brain <cerebro>] [--approve-extractors] [--routes <archivo>]"));
        const b = selected ?? { name: basename(root), description: null, root, curated: false, repos: [] };
        if (!b.repos.length) throw new QueryError("invalid_parameter", L(`profile test needs a registry with the repo (no ${REGISTRY_FILE} found from ${root})`, `profile test necesita un registro con el repo (no se encontró ${REGISTRY_FILE} desde ${root})`));
        const routes = o.routes === undefined ? undefined : await readFile(resolve(cwd, o.routes), "utf8");
        const t = await testRepo(b, o.repo, { ...(o["approve-extractors"] ? { approve: true } : {}), ...opt("routes", routes) }).catch((e: Error) => {
          throw new QueryError("invalid_parameter", e.message);
        });
        return { code: t.profile.errors?.length ? 1 : 0, stdout: stringifyCanonical(t), stderr: "" };
      }
      if (arg === "tests") {
        // How the tests run (dec. 343). `try` executes a command a model wrote: only approved, here, by a person.
        const b = selected ?? { name: basename(root), description: null, root, curated: false, repos: [] }, what = positionals[2];
        if (what !== undefined && what !== "try" && what !== "approve") throw new QueryError("invalid_parameter", L(`unknown subcommand: ${what} (use: flowbrain profile tests [try | approve])`, `subcomando desconocido: ${what} (usá: flowbrain profile tests [try | approve])`));
        // An agent the viewer launched runs with nobody watching: approving is for a person.
        if ((what === "approve" || o.approve) && env["FLOWBRAIN_AGENT"]) throw new QueryError("invalid_parameter", L("an agent launched by FlowBrain cannot approve a command: a person does, in the viewer or in a terminal", "un agente que lanzó FlowBrain no puede aprobar un comando: lo hace una persona, en el visor o en una terminal"));
        const fail = (e: Error): never => { throw new QueryError("invalid_parameter", e.message); };
        if (what === "approve") return { code: 0, stdout: stringifyCanonical({ approved: await approveEngines(b, o.repo, o.engine).catch(fail) }), stderr: "" };
        if (what === "try") {
          const tried = await tryEngines(b, { ...opt("repo", o.repo), ...opt("id", o.engine), approve: o.approve === true }).catch(fail);
          return { code: tried.every((x) => x.ok) ? 0 : 1, stdout: stringifyCanonical({ tried }), stderr: "" };
        }
        return { code: 0, stdout: stringifyCanonical({ repos: await listEngines(b, o.repo).catch(fail) }), stderr: "" };
      }
      if (arg !== undefined) throw new QueryError("invalid_parameter", L(`unknown subcommand: ${arg} (use: flowbrain profile [check <file> | test --repo <repo-id> | tests])`, `subcomando desconocido: ${arg} (usá: flowbrain profile [check <archivo> | test --repo <repo-id> | tests])`));
      const reports = (await readProfileReports(root)).filter((i) => !o.repo || i.repo === o.repo);
      const notices = profileNotices(reports);
      return { code: reports.some((i) => i.errors.length || i.validity?.active === false) ? 1 : 0, stdout: stringifyCanonical({ profiles: profileSummary(reports), notices: notices }), stderr: "" };
    }

    if (command === "check") {
      // The framework's route list against the graph's endpoints: the recall measured on the real project (dec. 289).
      if (!o.routes) throw new QueryError("invalid_parameter", L("usage: flowbrain check --routes <file> [--repo <repo-id>] (the output of debug:router, route:list, rails routes, Nest's startup log, JSON, or one `METHOD /path` per line)", "uso: flowbrain check --routes <archivo> [--repo <repo-id>] (la salida de debug:router, route:list, rails routes, el log de arranque de Nest, JSON, o un `MÉTODO /ruta` por línea)"));
      const text = o.routes === "-" ? await new Promise<string>((ok) => { let t = ""; process.stdin.on("data", (d) => (t += d)).on("end", () => ok(t)); }) : await readFile(resolve(cwd, o.routes), "utf8");
      const ctx = await loadContext(root);
      const r = compareRoutes(ctx, readFrameworkRoutes(text), o.repo ? { repo: o.repo } : {});
      return {
        code: r.missing.length || r.extra.length ? 1 : 0,
        stdout: stringifyCanonical(r),
        stderr: L(`framework ${r.framework} routes, graph ${r.graph} endpoints: ${r.match} match (recall ${r.recall ?? "—"}%, precision ${r.precision ?? "—"}%); ${r.missing.length} missing in the graph, ${r.extra.length} not in the framework\n`, `framework ${r.framework} rutas, grafo ${r.graph} endpoints: ${r.match} coinciden (recall ${r.recall ?? "—"}%, precisión ${r.precision ?? "—"}%); ${r.missing.length} faltan en el grafo, ${r.extra.length} no están en el framework\n`),
      };
    }

    if (command === "compile") {
      // Under the brain's lock: specs subagents of the same brain compile at the same time (dec. 321) and each one has to
      // read the pages after the others' writes, not overwrite a newer graph with an older one.
      const release = await lockBrain(root, LOCK_WAIT_MS);
      const { outputs: outputs, written: written } = await compileDirWithViewer(root).finally(release);
      const summary = L(
        `compiled: ${outputs.graph.nodes.length} nodes, ${outputs.graph.edges.length} edges; ${written.length} files written\n`,
        `compilado: ${outputs.graph.nodes.length} nodos, ${outputs.graph.edges.length} aristas; ${written.length} archivos escritos\n`,
      );
      return { code: 0, stdout: summary + written.map((e) => `  ${e}\n`).join("") + unlinkedNotices(outputs.graph).map((a) => `${L("warning", "aviso")}: ${a}\n`).join(""), stderr: "" };
    }

    if (command === "index") {
      if (!arg) throw new QueryError("invalid_parameter", L("missing <repo-path>", "falta <ruta-repo>"));
      const r = await index(resolve(cwd, arg), root, { ...(o.repo !== undefined ? { repo: o.repo } : {}), ...(extractorsOptions ? { extractors: extractorsOptions } : {}) });
      // Secrets masked before writing: one line on stderr, without the value (they also stay in the listing and in coverage).
      const masked: string[] = [];
      const written = await writeIndex(root, r, { onMask: (a) => masked.push(a) });
      const fresh = r.services.filter((s) => s.new).map((s) => `${s.svc} (${s.package || "."})`);
      const lines = [
        L(
          `indexed ${r.repo}: ${r.contracts.length} contracts, ${r.edges.length} edges, ${r.pending.length} pending; ${written.length} files written`,
          `indexado ${r.repo}: ${r.contracts.length} contratos, ${r.edges.length} aristas, ${r.pending.length} pendientes; ${written.length} archivos escritos`,
        ),
        ...written.map((e) => `  ${e}`),
        ...(fresh.length ? [L(`services without a page (proposed by the indexer): ${fresh.join(", ")}`, `servicios sin página (los propone el indexador): ${fresh.join(", ")}`)] : []),
        // What the listing did not read (without git, large or minified files, skipped folders): also in `coverage`.
        ...(r.listing?.notices ?? []).filter((a) => !masked.includes(a)).map((a) => `${L("warning", "aviso")}: ${a}`),
        ...(r.notices ?? []).map((a) => `${L("warning", "aviso")}: ${a}`),
        ...extractorNotices(r).map((a) => `${L("warning", "aviso")}: ${a}`),
      ];
      return { code: 0, stdout: lines.join("\n") + "\n", stderr: masked.map((a) => `${L("warning", "aviso")}: ${a}\n`).join("") };
    }

    if (command === "sync" || command === "status" || command === "doctor") {
      const folders = folderList(o.repos ?? env.FLOWBRAIN_REPOS).map((d) => resolve(cwd, d));
      if (command === "sync") {
        const start = Date.now();
        const r = await sync(root, { folders: folders, force: o.force === true, ...(report ? { progress: report.progress } : {}), ...(extractorsOptions ? { extractors: extractorsOptions } : {}) });
        report?.finish();
        const lines = [
          ...r.repos.map((x) => `${x.repo}: ${x.error ? L(`could not be reindexed: ${x.error}`, `no se pudo reindexar: ${x.error}`) : x.reindexed ? L("reindexed", "reindexado") : x.status === "no clone" ? L("no clone (not reindexed)", "sin clon (no se reindexó)") : x.status === "up to date" || x.status === "no commit" ? L("up to date", "al día") : repoStateText(x.status)}`),
          r.repos.length
            ? r.compilationError
              ? L(`COMPILE FAILED, the graph was not updated:\n${r.compilationError}`, `FALLÓ LA COMPILACIÓN, el grafo no se actualizó:\n${r.compilationError}`)
              : r.compiled
              ? L(`compiled: ${r.compiled.length} files changed`, `compilado: ${r.compiled.length} archivos cambiaron`)
              : L("no changes: no need to compile", "sin cambios: no hizo falta compilar")
            : L("no indexed repos (run flowbrain index <repo-path>)", "no hay repos indexados (corré flowbrain index <ruta-repo>)"),
          ...[...new Set(r.notices ?? [])].map((a) => `${L("warning", "aviso")}: ${a}`),
          ...lineTotal(start, []),
        ];
        return { code: r.compilationError || r.repos.some((x) => x.status === "no clone" || x.error || x.status === "unreadable") ? 1 : 0, stdout: lines.join("\n") + "\n", stderr: "" };
      }
      if (command === "status") {
        const e = await brainState(root, folders);
        return { code: e.stale ? 1 : 0, stdout: o.json ? stringifyCanonical(e) : stateText(e) + agentSetupText(await agentSetup(opt("settings", o.settings === undefined ? undefined : resolve(cwd, o.settings)))) + (await searchesNotice(registryRoot ?? root, env)), stderr: "" };
      }
      const cs = await doctor(root, { folders: folders, ...(o.settings !== undefined ? { settings: resolve(cwd, o.settings) } : {}) });
      return { code: cs.every((c) => c.ok) ? 0 : 1, stdout: cs.map((c) => `${c.ok ? "ok   " : L("miss ", "falta")} ${c.what}: ${c.detail}`).join("\n") + "\n", stderr: "" };
    }

    if (command === "promote") {
      const release = o.write ? await lockBrain(root, LOCK_WAIT_MS) : async () => {};
      const r = await promote(root, { ids: positionals.slice(1), all: o.all === true, write: o.write === true, overwrite: o.overwrite === true }).finally(release);
      const row = (c: { origin: string; target: string; status: string }) => `  ${c.origin} → ${c.target} (${({ new: L("new", "nuevo"), equal: L("unchanged", "igual"), different: L("different", "distinto") } as Record<string, string>)[c.status] ?? c.status})`;
      const lines = o.write
        ? [
            ...(r.moved.length ? [L(`promoted ${r.moved.length}:`, `promovidos ${r.moved.length}:`), ...r.moved.map(row)] : []),
            ...(r.skipped.length ? [L("not moved:", "sin mover:"), ...r.skipped.map((c) => `${row(c)}: ${c.reason}`)] : []),
            ...(r.errors.length ? [L("nothing was promoted; errors:", "no se promovió nada; errores:"), ...r.errors.map((e) => `  ${e}`)] : []),
            ...(!r.moved.length && !r.skipped.length && !r.errors.length ? [L("nothing to promote (pass ids or --all)", "nada para promover (pasá ids o --all)")] : []),
          ]
        : [
            ...(r.candidates.length
              ? [L(`drafts (${r.candidates.length}):`, `borradores (${r.candidates.length}):`), ...r.candidates.map(row), L("promote with: flowbrain promote <id...> --write (or --all --write)", "promové con: flowbrain promote <id...> --write (o --all --write)")]
              : [L("no drafts in _drafts/", "no hay borradores en _drafts/")]),
            ...r.errors,
          ];
      return { code: r.errors.length ? 1 : 0, stdout: lines.join("\n") + "\n", stderr: "" };
    }

    if (command === "draft") {
      if (!arg) throw new QueryError("invalid_parameter", L("missing <repo-path>", "falta <ruta-repo>"));
      const r = await draftDir(resolve(cwd, arg), root, { ...(o.repo !== undefined ? { repo: o.repo } : {}), ...(extractorsOptions ? { extractors: extractorsOptions } : {}) });
      const { pages: pages, relations: relations, questions: questions, tables: tables, externals: externals, features: features } = r.summary;
      const lines = [
        L(
          `drafts of ${r.repo}: ${pages} pages (${features} features, ${tables} tables and ${externals} external proposed), ${relations} new relations, ${questions} open questions; ${r.written.length} files written`,
          `borradores de ${r.repo}: ${pages} páginas (${features} funcionalidades, ${tables} tablas y ${externals} externos propuestos), ${relations} relaciones nuevas, ${questions} preguntas abiertas; ${r.written.length} archivos escritos`,
        ),
        ...r.written.map((e) => `  ${e}`),
        L(
          `review _drafts/${r.repo}/ and _drafts/product/ (or give PROMPT.md to an agent), move them to technology/ and product/ and run flowbrain index + flowbrain compile`,
          `revisá _drafts/${r.repo}/ y _drafts/product/ (o pasale PROMPT.md a un agente), movelos a technology/ y product/ y corré flowbrain index + flowbrain compile`,
        ),
      ];
      return { code: 0, stdout: lines.join("\n") + "\n", stderr: "" };
    }

    if (command === "verify") {
      const clones: Record<string, string> = {};
      for (const c of o.clone ?? []) {
        const i = c.indexOf("=");
        if (i <= 0) throw new QueryError("invalid_parameter", L(`--clone expects <repo-id>=<path>, got "${c}"`, `--clone espera <repo-id>=<ruta>, llegó "${c}"`));
        clones[c.slice(0, i)] = resolve(cwd, c.slice(i + 1));
      }
      const folders = folderList(o.repos ?? env.FLOWBRAIN_REPOS).map((d) => resolve(cwd, d));
      // Without `--clone` for a repo, the clone that `flowbrain index` registered applies.
      for (const r of await indexedRepos(root, folders)) if (r.clone && !clones[r.repo]) clones[r.repo] = r.clone;
      const today = o.today ?? new Date().toISOString().slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new QueryError("invalid_parameter", L("--today must be YYYY-MM-DD", "--today debe ser AAAA-MM-DD"));
      const r = await verifyDir(root, { repos: clones, folders: folders, today: today, days: whole(o.days, "--days") ?? 90 });
      const ev = (d: { from: string; verb: string; to: string; evidence: string; reason: string }) => `  ${d.from} ${d.verb} ${d.to} — ${d.evidence}: ${d.reason}`;
      const lines = [
        L(
          `verified ${r.verified} edges: ${r.dubious.length} doubtful (${r.new.length} new, ${r.recovered.length} recovered)`,
          `verificadas ${r.verified} aristas: ${r.dubious.length} dudosas (${r.new.length} nuevas, ${r.recovered.length} recuperadas)`,
        ),
        ...(r.new.length ? [L("new doubtful:", "nuevas dudosas:"), ...r.new.map(ev)] : []),
        ...(r.recovered.length ? [L("recovered:", "recuperadas:"), ...r.recovered.map(ev)] : []),
        ...(r.unverifiable.length ? [L("no local clone (not verified): ", "sin clon local (no verificadas): ") + r.unverifiable.map((x) => `${x.repo} (${x.edges})`).join(", ")] : []),
        ...(r.unverified.length
          ? [
              L(`nodes not verified in ${whole(o.days, "--days") ?? 90} days (${r.unverified.length}): `, `nodos sin verificar en ${whole(o.days, "--days") ?? 90} días (${r.unverified.length}): `) +
                r.unverified
                  .slice(0, 20)
                  .map((n) => n.id)
                  .join(", ") +
                (r.unverified.length > 20 ? L(`, … (+${r.unverified.length - 20} more)`, `, … (+${r.unverified.length - 20} más)`) : ""),
            ]
          : []),
      ];
      return { code: r.new.length > 0 ? 1 : 0, stdout: lines.join("\n") + "\n", stderr: "" };
    }

    if (command === "gen") {
      if (!arg || !(TARGETS as readonly string[]).includes(arg)) throw new QueryError("invalid_parameter", L(`invalid target: ${arg ?? "(missing)"}; use ${TARGETS.join(" | ")}`, `destino inválido: ${arg ?? "(falta)"}; usá ${TARGETS.join(" | ")}`));
      const ctx = await loadContext(root);
      const dir = resolve(cwd, o.repo !== undefined && !ctx.node.has(o.repo) ? o.repo : ".");
      const repo = repoOf(ctx, o.repo !== undefined && ctx.node.has(o.repo) ? o.repo : await repoName(dir));
      const r = generateRules(arg as Target, ctx, repo);
      if (!o.write) return { code: 0, stdout: r.content, stderr: repo ? "" : L("flowbrain gen: the repo is not in the brain; generating the generic block\n", "flowbrain gen: el repo no está en el brain; se genera el bloque genérico\n") };
      const change = await writeRules(dir, r);
      return { code: 0, stdout: `${change ? L("written", "escrito") : L("no changes", "sin cambios")}: ${r.path}${repo ? ` (${repo.id})` : L(" (no repo node)", " (sin nodo de repo)")}\n`, stderr: "" };
    }

    if (command === "note") {
      const text = positionals.slice(2).join(" ").trim();
      if (!arg || !text) throw new QueryError("invalid_parameter", L("usage: flowbrain note <node> <text>", "uso: flowbrain note <nodo> <texto>"));
      const written = await annotate(root, [{ id: arg, text: text }], "manual");
      return { code: 0, stdout: written.length ? L(`note added: ${written.join(", ")}\n`, `nota agregada: ${written.join(", ")}\n`) : L("the note already existed\n", "la nota ya existía\n"), stderr: "" };
    }

    if (command === "hook") {
      if (arg !== "claude-code") return { code: 2, stdout: "", stderr: L(`unknown hook: ${arg ?? ""}\n`, `hook desconocido: ${arg ?? ""}\n`) };
      try {
        const entry = JSON.parse((await stdin()) || "{}") as { prompt?: string; cwd?: string; hook_event_name?: string; session_id?: string; transcript_path?: string };
        // Without an explicit root the session folder rules: its `.flowbrain`, or nothing if it is not inside a project.
        const regHook = explicit ? registryRoot : entry.cwd ? await findRegistry(entry.cwd) : registryRoot;
        if (!explicit && !regHook && !(await stat(join(root, "_build/graph.json")).then(() => true, () => false))) return { code: 0, stdout: "", stderr: "" };
        if (regHook) {
          // The brain of the repo being worked on. In a folder that holds several repos, which brains there are; elsewhere, nothing.
          const registry = await readRegistry(regHook);
          const c = entry.cwd ? registry.fromDirectory(entry.cwd) : null;
          if (!c) {
            const under = entry.cwd ? registry.brains.map((b) => ({ name: b.name, repos: b.repos.filter((x) => isInside(x.path, entry.cwd!)).map((x) => relative(entry.cwd!, x.path).replaceAll("\\", "/")) })).filter((b) => b.repos.length) : [];
            return { code: 0, stdout: under.length && entry.prompt && entry.hook_event_name !== "SessionEnd" ? severalBrainsContext(under) : "", stderr: "" };
          }
          root = c.root;
        }
        if (entry.hook_event_name === "SessionEnd") {
          const written = await hookSessionEnd(entry, root);
          return { code: 0, stdout: "", stderr: written.length ? L(`brain: notes saved in ${written.join(", ")}\n`, `brain: notas guardadas en ${written.join(", ")}\n`) : "" };
        }
        const budget = o.budget === undefined ? BUDGET_HOOK : (whole(o.budget, "--budget") ?? BUDGET_HOOK);
        return { code: 0, stdout: await hookUserPromptSubmit(entry, () => loadContext(root), budget), stderr: "" };
      } catch (e) {
        // A broken hook must never block the user's prompt.
        return { code: 0, stdout: "", stderr: `flowbrain hook: ${(e as Error).message}\n` };
      }
    }

    // A command that does not exist is reported before loading the graph: outside a project it would say "no compiled graph".
    if (!QUERIES.has(command)) return { code: 2, stdout: "", stderr: L(`unknown command: ${command}\n\n${help()}`, `comando desconocido: ${command}\n\n${help()}`) };
    const budget = o.budget === undefined ? undefined : o.budget === "none" ? null : whole(o.budget, "--budget");
    const common = {
      ...(o.projection !== undefined ? { projection: o.projection as Projection } : {}),
      ...(budget !== undefined ? { budget_tokens: budget } : {}),
    };
    const several = cross && CROSS.has(command) ? createMulti(registryRoot!, { cwd }) : null;
    const resolved = several ? await several.resolve(cross!.name) : null;
    const ctx: Context = resolved ? resolved.ctx : await loadContext(root);
    // The query that runs, with the name and arguments it has in the MCP: with that the crossings are annotated.
    let query: { tool: string; args: Record<string, unknown> } | null = null;
    const q = <A extends object>(tool: string, args: A): A => {
      query = { tool: tool, args: args as Record<string, unknown> };
      return args;
    };
    let result: unknown;
    switch (command) {
      case "search":
        if (!arg) throw new QueryError("invalid_parameter", L("missing <text>", "falta <texto>"));
        result = findNode(ctx, q("find_node", { text: arg, ...opt("types", csvList(o.types)), ...opt("limit", whole(o.limit, "--limit")), ...common }));
        break;
      case "traverse":
        if (!arg) throw new QueryError("invalid_parameter", "falta <nodo>");
        result = walkGraph(ctx, q("walk_graph", {
          node: arg,
          ...opt("verbs", csvList(o.verbs)),
          ...opt("direction", o.direction as "out" | "in" | "both" | undefined),
          ...opt("depth", whole(o.depth, "--depth")),
          ...common,
        }));
        break;
      case "contract":
        if (!arg) throw new QueryError("invalid_parameter", "falta <nodo>");
        result = contractOf(ctx, q("contract_of", { node: arg, ...opt("endpoint", o.endpoint), ...common }));
        break;
      case "trace": {
        const from = o.from ?? arg;
        if (!from) throw new QueryError("invalid_parameter", L("missing --from", "falta --from"));
        result = trace(ctx, q("trace", { from: from, ...opt("to", o.to), ...common }));
        break;
      }
      case "feature":
        if (!arg) throw new QueryError("invalid_parameter", L("missing <id>", "falta <id>"));
        result = feature(ctx, q("feature", { id: arg, ...opt("budget_tokens", common.budget_tokens) }));
        break;
      case "flow":
        if (!arg) throw new QueryError("invalid_parameter", L("missing <endpoint or symbol>", "falta <endpoint o símbolo>"));
        result = walk(ctx, q("walk", { from: arg, ...opt("budget_tokens", common.budget_tokens) }));
        break;
      case "screen":
        if (!arg) throw new QueryError("invalid_parameter", L("missing </path>", "falta </ruta>"));
        result = screen(ctx, q("screen", { path: arg, ...opt("budget_tokens", common.budget_tokens) }));
        break;
      case "callers":
        if (!arg) throw new QueryError("invalid_parameter", L("missing <symbol>", "falta <símbolo>"));
        result = whoCalls(ctx, q("who_calls", { symbol: arg, ...opt("depth", whole(o.depth, "--depth")), ...opt("budget_tokens", common.budget_tokens) }));
        break;
      case "impact":
        if (!arg) throw new QueryError("invalid_parameter", L("missing <piece>", "falta <pieza>"));
        result = impactOf(ctx, q("impact", { piece: arg, ...opt("budget_tokens", common.budget_tokens) }));
        break;
      case "risk": {
        const diff = o.diff === undefined ? undefined : o.diff === "-" ? await stdin() : await readFile(resolve(cwd, o.diff), "utf8");
        const files = positionals.slice(1);
        result = risk(ctx, q("risk", { ...opt("diff", diff), ...(files.length ? { files: files } : {}), ...opt("repo", o.repo), ...opt("depth", whole(o.depth, "--depth")), ...opt("budget_tokens", common.budget_tokens) }));
        break;
      }
      case "architecture": {
        const r = architecture(ctx, q("architecture", { ...opt("repo", o.repo), ...opt("budget_tokens", common.budget_tokens) }));
        if (o.baseline) {
          if (o.repo) throw new QueryError("invalid_parameter", L("the baseline is of the whole brain, not of one repo", "el punto de partida es de todo el cerebro, no de un repo"));
          const b = await saveBaseline(root, ctx, o.all === true);
          if (b.change) await compileDirWithViewer(root);
          return { code: 0, stderr: "", stdout: `${b.change ? L("baseline saved", "punto de partida guardado") : L("the baseline was already like that", "el punto de partida ya estaba así")}: ${b.path} (${L(`${b.taken} pending`, `${b.taken} pendientes`)})\n${b.left ? L(`${b.left} new since then did not go in: undo them, or take everything there is today with --baseline --all\n`, `${b.left} nuevos desde entonces no entraron: deshacelos, o tomá todo lo que hay hoy con --baseline --all\n`) : ""}` };
        }
        if (o.check) return architectureCheck(r, o.all === true);
        result = r;
        break;
      }
      case "path":
        if (!arg || !positionals[2]) throw new QueryError("invalid_parameter", PATH_USAGE());
        result = pathBetween([{ name: null, ctx }], [], { from: arg, to: positionals[2] });
        break;
      case "parity":
        if (!arg || !positionals[2]) throw new QueryError("invalid_parameter", L("usage: flowbrain parity <old-svc> <new-svc>", "uso: flowbrain parity <svc-viejo> <svc-nuevo>"));
        result = parity(ctx, { old: arg, new: positionals[2], ...opt("budget_tokens", common.budget_tokens) });
        break;
      case "specs":
        result = specs(ctx, { ...opt("feature", arg), ...opt("status", o.state), ...opt("type", o.type), ...(o.untested ? { untested: true } : {}), ...(o.problems ? { with_problem: true } : {}), ...(o.findings ? { with_finding: true } : {}), ...opt("budget_tokens", common.budget_tokens) });
        break;
      case "unassigned":
        result = unassigned(ctx, { ...opt("folder", arg), ...opt("feature", o.feature), ...opt("limit", whole(o.limit, "--limit")), ...opt("budget_tokens", common.budget_tokens) });
        break;
      case "fidelity":
        // With several brains fidelity crosses (it is redone when annotating), with the same rule as the viewer.
        result = fidelity(ctx, q("fidelity", {
          ...opt("file", arg),
          ...opt("min", whole(o.min, "--min")),
          ...opt("max", whole(o.max, "--max")),
          ...opt("feature", o.feature),
          ...opt("type", o.type),
          ...opt("signal", o.signal),
          ...opt("limit", whole(o.limit, "--limit")),
          ...opt("budget_tokens", common.budget_tokens),
          ...(o.plan ? { plan: true } : {}),
          ...(o.uncertain ? { uncertain: true } : {}),
        }));
        break;
      case "calls": {
        // Where walks are cut by untyped calls, and what is declared in calls.yaml.
        const decl = await readBrainCalls(root);
        result = {
          ...unresolvedCalls(ctx, { ...opt("limit", whole(o.limit, "--limit")), ...(decl ? { declared: decl.calls } : {}) }),
          ...(decl?.http.length ? { declaredHttp: decl.http.length } : {}),
          ...(decl?.rejected.length ? { malformed: decl.rejected } : {}),
        };
        break;
      }
      case "coverage": {
        // What part of the code ended up connected, how each project extractor performed and whether the checks still come out.
        const controls = await readBrainChecks(root);
        const extractors = await readExtractorReports(root);
        // What each repo's listing did not read (`_build/listing/<repo>.json`, only if there is something to report).
        const dirL = join(root, "_build/listing");
        const listings = await Promise.all(
          (await readdir(dirL).catch(() => [] as string[])).filter((n) => n.endsWith(".json")).sort().map((n) => readFile(join(dirL, n), "utf8").then((t) => JSON.parse(t) as BriefListing)),
        );
        const decl = await readBrainCalls(root);
        result = {
          ...coverage(ctx, { ...(controls ? { controls: controls.controls } : {}), extractors: extractors, listings: listings, leftOut: leftOutTables(await Promise.all((await readdir(join(root, "_build/extraction")).catch(() => [] as string[])).filter((n) => n.endsWith(".json")).sort().map((n) => readFile(join(root, "_build/extraction", n), "utf8")))), ...(decl ? { declared: decl.calls } : {}) }),
          ...(decl ? { declaredInCalls: { calls: decl.calls.length, http: decl.http.length } } : {}),
          ...(controls?.malformed.length ? { malformedControls: controls.malformed } : {}),
        };
        break;
      }
      case "drift":
        // With several brains drift crosses (it is redone when annotating): what another brain serves is not drift.
        result = drift(ctx, q("drift", { ...opt("node", arg), ...opt("budget_tokens", common.budget_tokens) }));
        break;
      case "infra":
        result = infra(ctx, q("infra", { ...opt("node", arg), ...opt("text", o.text), ...opt("budget_tokens", common.budget_tokens) }));
        break;
      case "eval": {
        const file = resolve(root, arg ?? "evals/questions.json");
        const r = evaluate(ctx, readQuestions(await readFile(file, "utf8")));
        const min = o.min === undefined ? null : Number(o.min);
        if (min !== null && Number.isNaN(min)) throw new QueryError("invalid_parameter", L("--min must be a number", "--min debe ser un número"));
        return { code: min !== null && r.percentage < min ? 1 : 0, stdout: stringifyCanonical(r), stderr: L(
            `${r.hits}/${r.total} correct (${r.percentage}%), coverage of the expected ${r.coverage}%${r.noQuestions.length ? `; no questions: ${r.noQuestions.join(", ")}` : ""}\n`,
            `${r.hits}/${r.total} correctas (${r.percentage}%), cobertura de lo esperado ${r.coverage}%${r.noQuestions.length ? `; sin preguntas: ${r.noQuestions.join(", ")}` : ""}\n`,
          ),
        };
      }
      case "context": {
        if (!o.prompt) throw new QueryError("invalid_parameter", L("missing --prompt", "falta --prompt"));
        const repoDir = o.repo !== undefined ? await repoName(resolve(cwd, o.repo)) : null;
        const r = contextForPrompt(ctx, {
          prompt: o.prompt,
          repoDir,
          budget_tokens: typeof budget === "number" ? budget : BUDGET_HOOK,
        });
        return { code: 0, stdout: r.text, stderr: "" };
      }
      default:
        return { code: 2, stdout: "", stderr: L(`unknown command: ${command}\n\n${help()}`, `comando desconocido: ${command}\n\n${help()}`) };
    }
    const requested = query as { tool: string; args: Record<string, unknown> } | null;
    if (resolved && requested && typeof result === "object" && result !== null && !Array.isArray(result)) {
      result = { ...result, brain: resolved.name, ...(resolved.unreviewed ? { unreviewed: true } : {}), ...(await resolved.annotate(requested.tool, requested.args, result)) };
    }
    // The same notice as in the MCP: which files of the answer changed after they were indexed.
    if (ctx.code && !NOT_DATED.has(command)) result = withChanges(result, changedRepos(ctx.code), several ? await several.changedIn(result, [resolved!.name]) : []);
    // The fidelity plan is text to paste to a model: it comes out as is, not as JSON.
    if (command === "fidelity" && o.plan) return { code: 0, stdout: (result as { plan: string }).plan, stderr: "" };
    return { code: 0, stdout: stringifyCanonical(result), stderr: "" };
  } catch (e) {
    if (e instanceof CompileError) return { code: 1, stdout: "", stderr: e.errors.map(formatError).join("\n") + "\n" };
    if (e instanceof QueryError) {
      return { code: 2, stdout: stringifyCanonical({ error: { code: e.code, message: e.message } }), stderr: "" };
    }
    // Any other error: the message, without Node's trace except with FLOWBRAIN_DEBUG=1.
    return { code: 1, stdout: "", stderr: errorMessage(e, env) };
  }
}

/** An unexpected error for the terminal: its message and, only with `FLOWBRAIN_DEBUG=1`, the trace. */
export function errorMessage(e: unknown, env: NodeJS.ProcessEnv = process.env): string {
  const err = e instanceof Error ? e : new Error(String(e));
  if (env["FLOWBRAIN_DEBUG"] === "1") return `flowbrain: ${err.stack ?? err.message}\n`;
  return `flowbrain: ${err.message}\n${L("(FLOWBRAIN_DEBUG=1 for details)", "(FLOWBRAIN_DEBUG=1 para ver el detalle)")}\n`;
}

/** The query commands of the final `switch` of `execute`: those that load the graph. One that is not there does not exist. */
const QUERIES = new Set(["architecture", "search", "traverse", "contract", "trace", "path", "feature", "flow", "screen", "callers", "impact", "risk", "parity", "specs", "unassigned", "fidelity", "calls", "coverage", "drift", "infra", "eval", "context"]);

/**
 * `architecture --check`: what breaks a rule, one per line, for a person or a CI job to read. With a baseline, only what was not
 * there that day, and a new cycle of the code too even if no rule forbids them (`whole`: as if there was none).
 */
function architectureCheck(r: ArchitectureAnswer, whole = false): { code: number; stdout: string; stderr: string } {
  const since = whole ? null : r.baseline, forbids = (c: { repo: string }) => cyclesOf({ noCycles: r.noCycles ?? [], ...(r.okCycles ? { okCycles: r.okCycles } : {}) }, c.repo) === "forbid";
  const banned = r.cycles.filter((c) => !c.onlyTypes && c.accepted === undefined && (since ? !!c.new && (!c.onlyThrough || forbids(c)) : forbids(c)));
  const broken = r.notices.filter((n) => n.startsWith("rule not applied"));
  const lines = [
    ...r.rules.flatMap((x, i) => {
      const mine = r.violations.filter((v) => v.rule === i && v.accepted === undefined && (!since || v.new));
      return mine.length ? [`${x.says}${x.why ? ` (${x.why})` : ""}`, ...mine.map((v) => `  ${v.ev} → ${v.to}${v.types ? L(" (only types)", " (solo tipos)") : ""}`)] : [];
    }),
    ...banned.flatMap((c) => [L(`cycle of ${c.files.length} files`, `ciclo de ${c.files.length} archivos`), ...c.example.map((e) => `  ${e.ev} → ${e.to}`)]),
    r.rules.length || r.noCycles
      ? L(`rules: ${r.rules.length}, violations: ${r.summary.violations}, forbidden cycles: ${banned.length}`, `reglas: ${r.rules.length}, incumplimientos: ${r.summary.violations}, ciclos prohibidos: ${banned.length}`) + (r.summary.acceptedViolations ? L(`, accepted by the project: ${r.summary.acceptedViolations}`, `, aceptados por el proyecto: ${r.summary.acceptedViolations}`) : "")
      : L("the project declares no rules: write them in architecture.yaml, in the brain's folder", "el proyecto no declara reglas: se escriben en architecture.yaml, en la carpeta del cerebro"),
  ];
  const failing = since ? r.summary.newViolations! : r.summary.violations;
  if (since) lines.push(L(`new since the baseline of ${since.date}: ${failing + banned.length}; what was already there does not fail (--all: count everything)`, `nuevos desde el punto de partida del ${since.date}: ${failing + banned.length}; lo que ya estaba no hace fallar (--all: contar todo)`));
  // A rule that could not be read would pass in silence.
  return { code: failing || banned.length || broken.length ? 1 : 0, stdout: lines.join("\n") + "\n", stderr: r.notices.map((n) => `${L("warning", "aviso")}: ${n}\n`).join("") };
}

/** What each step of the path is called for a person; the same words as Home. */
const ASK_WORDS = (n: number): Record<StableAsk | "worse", string> => {
  const w = (en1: string, en2: string, es1: string, es2: string) => (n === 1 ? L(en1, es1) : L(en2, es2));
  return {
    worse: w("new problem since the baseline", "new problems since the baseline", "problema nuevo desde el punto de partida", "problemas nuevos desde el punto de partida"),
    fidelity: w("file with something not understood", "files with something not understood", "archivo con algo sin entender", "archivos con algo sin entender"), drafts: w("draft to review", "drafts to review", "borrador por revisar", "borradores por revisar"),
    define: w("rule proposed to decide", "rules proposed to decide", "regla propuesta por decidir", "reglas propuestas por decidir"), layers: w("file whose layer nobody decided", "files whose layer nobody decided", "archivo con una capa que nadie decidió", "archivos con una capa que nadie decidió"),
    words: w("word proposed to confirm", "words proposed to confirm", "palabra propuesta por confirmar", "palabras propuestas por confirmar"), unassigned: w("file with no feature", "files with no feature", "archivo sin asociar", "archivos sin asociar"),
    near: w("rule without a test in the code that will be fixed", "rules without a test in the code that will be fixed", "regla sin test en el código que hay que corregir", "reglas sin test en el código que hay que corregir"), specs: w("other rule without a test", "other rules without a test", "otra regla sin test", "otras reglas sin test"),
    rule: w("import that breaks a rule", "imports that break a rule", "import que rompe una regla", "imports que rompen una regla"), cycle: w("import cycle", "import cycles", "ciclo de imports", "ciclos de imports"), contracts: w("contract that doesn't add up", "contracts that don't add up", "contrato sin cerrar", "contratos sin cerrar"),
    index: w("cycle closed by an index", "cycles closed by an index", "ciclo que cierra un index", "ciclos que cierra un index"), habit: w("dependency against the usual direction", "dependencies against the usual direction", "dependencia al revés de lo habitual", "dependencias al revés de lo habitual"),
  };
};
/** `flowbrain next`: the path to a stable project, for a person. */
function nextText(p: StableAnswer, brain: string | null): string {
  const say = (x: { ask: StableAsk | "worse"; count: number }) => `${x.count} ${ASK_WORDS(x.count)[x.ask]}`;
  return [
    ...(brain ? [`== ${brain} ==`] : []),
    p.next ? `${L("Next", "Lo próximo")}: ${say(p.next)}` : L("It is stable, by what this project asks.", "Está estable, según lo que pide este proyecto."),
    ...(p.then.length ? [`${L("Then", "Después")}: ${p.then.map(say).join(", ")}`] : []),
    ...(p.canWait.length ? [`${L("It can wait", "Puede esperar")}: ${p.canWait.map(say).join(", ")}`] : []),
    p.baseline ? L(`Baseline of ${p.baseline.date}: ${p.baseline.solved} solved since.`, `Punto de partida del ${p.baseline.date}: ${p.baseline.solved} resueltos desde entonces.`) : L("Without a baseline nothing stops it from getting worse: flowbrain architecture --baseline", "Sin un punto de partida nada frena que empeore: flowbrain architecture --baseline"),
    "",
  ].join("\n");
}

const PATH_USAGE = () => L("usage: flowbrain path <from> <to>", "uso: flowbrain path <desde> <hasta>");

/** These measure the index itself, whatever changed later. */
const NOT_DATED = new Set(["coverage", "calls"]);

/** Query commands that, with several brains, annotate what crosses into others (the same ones that cross in the MCP). */
const CROSS = new Set(["search", "traverse", "contract", "trace", "feature", "flow", "screen", "callers", "impact", "risk", "drift", "infra", "fidelity"]);

/** Omits the key if the value is undefined (exactOptionalPropertyTypes). */
function opt<K extends string, V>(k: K, v: V | undefined): { [P in K]?: V } {
  return (v === undefined ? {} : { [k]: v }) as { [P in K]?: V };
}

async function readStdin(): Promise<string> {
  const parts: Buffer[] = [];
  for await (const p of process.stdin) parts.push(p as Buffer);
  return Buffer.concat(parts).toString("utf8");
}

// npx and `npm i -g` invoke the bin through a symlink: it is compared against the real path.
const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};
const isMain = process.argv[1] !== undefined && samePath(real(fileURLToPath(import.meta.url)), real(process.argv[1]));
if (isMain) startedAs([process.execPath, ...process.execArgv, process.argv[1]!]);
if (isMain && process.argv[2] === "serve") {
  const { serve } = await import("@flowbrain/mcp");
  // Automatic indexing (on MCP queries): a new or changed extractor (a `git pull`) never runs from here.
  await serve(process.argv.slice(3), process.env, (root) => syncFromMcp(root, process.env));
} else if (isMain && process.argv[2] === "viewer" && process.argv.includes("--serve")) {
  // The viewer with editing: a server on 127.0.0.1 that keeps running until Ctrl+C.
  const { values } = parseArgs({ args: process.argv.slice(3), options: { serve: { type: "boolean" }, port: { type: "string" }, root: { type: "string" }, lang: { type: "string" } } });
  await resolveLocale({ ...opt("flag", values.lang), env: process.env, cwd: process.cwd() });
  const folder = resolve(process.cwd(), values.root ?? process.env.FLOWBRAIN_ROOT ?? (await findRegistry(process.cwd())) ?? ".");
  try {
    if (!(await isRegistry(folder))) throw new Error(L(`no ${REGISTRY_FILE} in ${folder}: run flowbrain install in the project`, `no hay ${REGISTRY_FILE} en ${folder}: corré flowbrain install en el proyecto`));
    const port = values.port === undefined ? undefined : Number(values.port);
    if (port !== undefined && (!Number.isInteger(port) || port < 0 || port > 65535)) throw new Error(L("--port must be a port (0 to 65535)", "--port debe ser un puerto (0 a 65535)"));
    const { serveViewer } = await import("./viewer-server.js");
    await (await import("./projects.js")).noteProject(folder);
    const s = await serveViewer(folder, port);
    process.stdout.write(
      L(
        `Editable viewer at ${s.url()}\nOnly this machine can open it. What you fix there is written to ${folder}.\nCtrl+C to close it.\n`,
        `Visor con edición en ${s.url()}\nSolo esta máquina puede abrirlo. Lo que se corrige ahí se escribe en ${folder}.\nCtrl+C para cerrarlo.\n`,
      ),
    );
  } catch (e) {
    process.stderr.write(`${(e as Error).message}\n`);
    process.exit(1);
  }
} else if (isMain && process.argv[2] === INDEX_COPY) {
  // What the viewer's server starts for each change it analyzes: nobody types it.
  await resolveLocale({ env: process.env, cwd: process.cwd() });
  await indexCopyCommand().catch((e: Error) => {
    process.stderr.write(`${e.message}\n`);
    process.exitCode = 1;
  });
} else if (isMain && process.argv[2] === "app") {
  // The app with all the projects: a server on 127.0.0.1 that keeps running until Ctrl+C or its own Settings.
  try {
    const { values } = parseArgs({ args: process.argv.slice(3), options: { port: { type: "string" }, "no-open": { type: "boolean" }, replace: { type: "boolean" }, lang: { type: "string" } } });
    await resolveLocale({ ...opt("flag", values.lang), env: process.env, cwd: process.cwd() });
    const port = values.port === undefined ? undefined : Number(values.port);
    if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) throw new Error(L("--port must be a port (1 to 65535)", "--port debe ser un puerto (1 a 65535)"));
    const [{ app }, { noteProject }] = await Promise.all([import("./app.js"), import("./projects.js")]);
    // Opened from inside a project, it is in the list from the start.
    const here = await findRegistry(process.cwd());
    if (here) await noteProject(here);
    const code = await app({ ...opt("port", port), open: values["no-open"] !== true, replace: values.replace === true });
    if (code >= 0) process.exit(code);
  } catch (e) {
    process.stderr.write(`${(e as Error).message}\n`);
    process.exit(1);
  }
} else if (isMain) {
  // It is only asked when there is a person on the other side.
  const interactive = !!(process.stdin.isTTY && process.stdout.isTTY);
  const ask = interactive ? async (q: string) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try { return await rl.question(q); } finally { rl.close(); }
  } : undefined;
  const args = process.argv.slice(2);
  // `--lang es` also applies to the menu: it is set aside to decide whether it opens.
  const withoutLang = args.filter((a, i) => !(a === "--lang" || a.startsWith("--lang=") || (i > 0 && args[i - 1] === "--lang")));
  // `menu --after-update`: what the previous version's menu opens right after updating (dec. 322).
  const afterUpdate = withoutLang.length === 2 && withoutLang[0] === "menu" && withoutLang[1] === "--after-update";
  const analyze = withoutLang[0] === "menu" && withoutLang[1] === "--analyze" ? withoutLang[2] : undefined;
  if (interactive && (analyze !== undefined || withoutLang.length === 0 || (withoutLang.length === 1 && withoutLang[0] === "menu") || afterUpdate)) {
    // Without arguments and with a person on the other side: the menu.
    const lang = args.find((a) => a.startsWith("--lang="))?.slice(7) ?? (args.includes("--lang") ? args[args.indexOf("--lang") + 1] : undefined);
    await resolveLocale({ ...opt("flag", lang), env: process.env, cwd: process.cwd() });
    const { analyzeNow, menu, terminal } = await import("./menu.js");
    // Each command the menu runs uses the menu's language (which can be changed from there).
    // Reindex progress goes to stderr, in the same terminal: a live line and each brain's summary when it finishes.
    const withProgress = async (a: string[], cwd: string) => {
      const report = createReport(process.stderr, { liveSummary: true });
      try {
        return await execute([...a, "--lang", menuLocale()], process.env, cwd, readStdin, ask, report);
      } finally {
        report.finish();
      }
    };
    if (analyze !== undefined) {
      const model = withoutLang.includes("--model") ? withoutLang[withoutLang.indexOf("--model") + 1] : undefined;
      await analyzeNow(process.cwd(), terminal(withProgress), analyze, withoutLang.includes("--from-scratch"), model);
      process.exit(0);
    }
    const registry = await findRegistry(process.cwd());
    if (registry) await (await import("./projects.js")).noteProject(registry);
    await menu(process.cwd(), terminal(withProgress), { forceMenu: withoutLang[0] === "menu", afterUpdate });
    process.exit(0);
  }
  // Progress to stderr: a line that is rewritten in a terminal, plain lines in a log. Only the commands
  // that reindex use it (`brains apply`, `install`, `sync`); each brain's summary comes out live if stdout is the terminal.
  const progressReport = createReport(process.stderr, { liveSummary: !!process.stdout.isTTY });
  const r = await execute(args, process.env, process.cwd(), readStdin, ask, progressReport)
    .catch((e: unknown) => ({ code: 1, stdout: "", stderr: errorMessage(e) }))
    .finally(() => progressReport.finish());
  process.stdout.write(r.stdout);
  process.stderr.write(r.stderr);
  process.exitCode = r.code;
}
