// Shared source of the visual changelog (changelog/index.html and changelog/index.es.html). One entry per version,
// newest first. Every text has its English and Spanish version side by side,
// and both pages use the same screenshots from changelog/img/ (named <version prefix>-<what>.webp, e.g. 050-trace-2d.webp).
// Write only what packages/flowbrain/CHANGELOG.md and docs/DECISIONS.md say. Build with: pnpm changelog
//
// fig(src, [altEN, captionEN], [altES, captionES], wide): wide = true spans both columns, 'narrow' caps the height (tall crops).
// A feature has: id, title {en, es}, body {en, es} (HTML), figs [], and optionally terms [] (terminal blocks). A
// version has: v, date, latest (only the newest), tag (false when there is no GitHub release), summary, optional note,
// features.

export const UI = {
  en: {
    lang: 'en', file: 'index.html', other: 'index.es.html', otherLang: 'es',
    title: 'FlowBrain · Changelog',
    desc: 'What changed in each FlowBrain version, explained with screenshots.',
    h1: 'What’s new in FlowBrain',
    intro: 'Every published version, newest first: what each feature does, what it is for and how to use it.',
    sample: 'Screenshots come from a small sample project (an online shop split into three services: <code>shop</code>, <code>catalog</code> and <code>shipments</code>; <code>tienda</code>, <code>catalogo</code> and <code>envios</code> before 0.15), taken with the code of each version. Your project will show its own names.',
    versions: 'Versions', latest: 'latest', release: 'GitHub release', npm: 'npm', repo: 'GitHub',
    noTag: 'No GitHub release for this version',
    install: 'Install or update',
    features: 'features', back: 'Back to top',
    switchTo: 'Español', switchLabel: 'Leer en español',
    footer: 'FlowBrain changelog. Source of truth: <a href="https://github.com/NicoCroce/FlowBrain/blob/main/packages/flowbrain/CHANGELOG.md">CHANGELOG.md</a>.',
    zoom: 'Open the full-size image',
  },
  es: {
    lang: 'es', file: 'index.es.html', other: 'index.html', otherLang: 'en',
    title: 'FlowBrain · Cambios',
    desc: 'Qué cambió en cada versión de FlowBrain, explicado con capturas.',
    h1: 'Novedades de FlowBrain',
    intro: 'Cada versión publicada, de la más nueva a la más vieja: qué hace cada funcionalidad, para qué sirve y cómo se usa.',
    sample: 'Las capturas son de un proyecto de ejemplo chico (una tienda online dividida en tres servicios: <code>tienda</code>, <code>catalogo</code> y <code>envios</code>), sacadas con el código de cada versión. En tu proyecto vas a ver tus propios nombres.',
    versions: 'Versiones', latest: 'última', release: 'Release en GitHub', npm: 'npm', repo: 'GitHub',
    noTag: 'Esta versión no tiene release en GitHub',
    install: 'Instalar o actualizar',
    features: 'novedades', back: 'Volver arriba',
    switchTo: 'English', switchLabel: 'Read in English',
    footer: 'Cambios de FlowBrain. La fuente es <a href="https://github.com/NicoCroce/FlowBrain/blob/main/packages/flowbrain/CHANGELOG.md">CHANGELOG.md</a>.',
    zoom: 'Abrir la imagen en tamaño completo',
  },
};

// Terminal blocks: one row per line, [class, text, gap, class, text]. Classes: b (bold), dim, inv (selected), p (prompt), c (comment), ok.

const MENU_EN = [
  ['b', 'FlowBrain', ' ', 'dim', '0.2.0'],
  ['b', 'New version 0.5.0 available', '', '', ' (you have 0.2.0): I recommend Update FlowBrain'],
  ['dim', 'Project:', '', '', ' ~/projects/shop'],
  ['dim', 'Status:', '', '', '  3 brains: catalogo, envios, tienda · MCP connected'],
  ['dim', 'All up to date.'],
  ['', '  1. Set up / update this project  ', '', 'dim', 'command, hooks and Claude Code commands up to date, and reindexes the brains in flowbrain.yaml'],
  ['', '  2. Analyze the whole project  ', '', 'dim', 'the agent you pick studies each repo, joins the services and completes the features and their specifications'],
  ['', '  3. Re-index  ', '', 'dim', 'runs parsers and extractors again and regenerates the viewer'],
  ['', '  4. Open the viewer  ', '', 'dim', 'opens it on localhost to see and fix: features, screens, fidelity, impact and 3D map'],
  ['', '  5. See status  ', '', 'dim', 'repos up to date, counts and known gaps of each brain'],
  ['', '  6. Connect an agent (MCP)  ', '', 'dim', 'connected in Claude Code; add another or register it again'],
  ['inv', ' 7. Update FlowBrain ', '  ', 'dim', 'you have 0.2.0: installs 0.5.0, the new one, and registers the MCP again'],
  ['', '  8. Language: English · switch to Español  ', '', 'dim', 'saved for the next times'],
  ['', '  q. Quit'],
  ['dim', '↑/↓ and Enter, or the number. q to quit.'],
];
const MENU_ES = [
  ['b', 'FlowBrain', ' ', 'dim', '0.2.0'],
  ['b', 'Hay una versión nueva: 0.5.0', '', '', ' (tenés la 0.2.0): te recomiendo Actualizar FlowBrain'],
  ['dim', 'Proyecto:', '', '', ' ~/projects/shop'],
  ['dim', 'Estado:', '', '', '  3 cerebros: catalogo, envios, tienda · MCP conectado'],
  ['dim', 'Todo al día.'],
  ['', '  1. Actualizar la configuración  ', '', 'dim', 'comando, hooks y comandos de Claude Code al día, y reindexa los cerebros de flowbrain.yaml'],
  ['', '  2. Analizar el proyecto completo  ', '', 'dim', 'el agente que elijas estudia cada repo, une los servicios y completa las funcionalidades y sus especificaciones'],
  ['', '  3. Reindexar  ', '', 'dim', 'vuelve a correr parsers y extractores y regenera el visor'],
  ['', '  4. Abrir el visor  ', '', 'dim', 'lo abre en localhost para ver y corregir: funcionalidades, pantallas, fidelidad, impacto y mapa 3D'],
  ['', '  5. Ver estado  ', '', 'dim', 'repos al día, conteos y huecos conocidos de cada cerebro'],
  ['', '  6. Conectar un agente (MCP)  ', '', 'dim', 'conectado en Claude Code; suma otro o lo registra de nuevo'],
  ['inv', ' 7. Actualizar FlowBrain ', '  ', 'dim', 'tenés la 0.2.0: instala la 0.5.0, la nueva, y vuelve a registrar el MCP'],
  ['', '  8. Idioma: castellano · cambiar a English  ', '', 'dim', 'se guarda para las próximas veces'],
  ['', '  q. Salir'],
  ['dim', '↑/↓ y Enter, o el número. q para salir.'],
];

const UPDATE_EN = [
  ['dim', 'I will install the latest published version (npm install -g @nicocroce/flowbrain@latest). Continue? (y/N) ', '', 'b', 'y'],
  ['p', '$ ', '', '', 'npm install -g @nicocroce/flowbrain@latest'],
  ['p', '$ ', '', '', 'flowbrain setup --mcp'],
  ['ok', 'FlowBrain updated. If something in the index changed, pick Re-index.'],
];
const UPDATE_ES = [
  ['dim', 'Voy a instalar la última versión publicada (npm install -g @nicocroce/flowbrain@latest). ¿Sigo? (s/N) ', '', 'b', 's'],
  ['p', '$ ', '', '', 'npm install -g @nicocroce/flowbrain@latest'],
  ['p', '$ ', '', '', 'flowbrain setup --mcp'],
  ['ok', 'FlowBrain actualizado. Si cambió algo del índice, elegí Reindexar.'],
];

const INSTALL = {
  en: [['p', '$ ', '', '', 'npm install -g @nicocroce/flowbrain'], ['c', '# set up the project, detect repos, build brains, index, add hooks and Claude Code commands'], ['p', '$ ', '', '', 'flowbrain install'], ['c', '# the menu: analyze, re-index, open the viewer, connect the MCP…'], ['p', '$ ', '', '', 'flowbrain']],
  es: [['p', '$ ', '', '', 'npm install -g @nicocroce/flowbrain'], ['c', '# configura el proyecto, detecta los repos, arma los cerebros, indexa y deja hooks y comandos de Claude Code'], ['p', '$ ', '', '', 'flowbrain install'], ['c', '# el menú: analizar, reindexar, abrir el visor, conectar el MCP…'], ['p', '$ ', '', '', 'flowbrain']],
};

// Real output in the sample project, with the shop index made by 0.6.0 (no index version).
const STATUS_OLD = [
  ['p', '$ ', '', '', 'flowbrain status'],
  ['b', '== tienda =='],
  ['', 'Indexed repos:'],
  ['', '  repo-tienda: indexed by an older FlowBrain (without external effects): run flowbrain sync (indexed ad016734e03a, clone ad016734e03a)'],
  ['dim', '…'],
  ['p', '$ ', '', '', 'flowbrain sync --brain tienda'],
  ['', 'repo-tienda'],
  ['', 'compiling'],
  ['ok', 'repo-tienda: reindexed'],
  ['', 'compiled: 0 files changed'],
  ['dim', 'Done in 0.2s.'],
  ['p', '$ ', '', '', 'flowbrain status'],
  ['b', '== tienda =='],
  ['', 'Indexed repos:'],
  ['', '  repo-tienda: up to date (indexed ad016734e03a, clone ad016734e03a)'],
];

// Real output of flowbrain extractors in the sample project, indexed by 0.8.0.
const EXTRACTORS_EN = [
  ['p', '$ ', '', '', 'flowbrain extractors --brain tienda'],
  ['', '  extractors/repo-tienda/10-columnas-prisma.mjs 76a297e98bad: NEW, not approved: it does not run'],
  ['dim', '1 without approval: read them and approve them with flowbrain extractors approve'],
  ['p', '$ ', '', '', 'flowbrain extractors approve --brain tienda'],
  ['ok', 'approved 1 extractor(s):'],
  ['', '  extractors/repo-tienda/10-columnas-prisma.mjs 76a297e98bad'],
  ['dim', 'they run the next time you index (flowbrain brains apply, index or sync)'],
];
const EXTRACTORS_ES = [
  ['p', '$ ', '', '', 'flowbrain extractors --brain tienda'],
  ['', '  extractors/repo-tienda/10-columnas-prisma.mjs 76a297e98bad: NUEVO, sin aprobar: no corre'],
  ['dim', '1 sin aprobar: leelos y aprobalos con flowbrain extractors approve'],
  ['p', '$ ', '', '', 'flowbrain extractors approve --brain tienda'],
  ['ok', 'aprobados 1 extractor(es):'],
  ['', '  extractors/repo-tienda/10-columnas-prisma.mjs 76a297e98bad'],
  ['dim', 'corren la próxima vez que indexes (flowbrain brains apply, index o sync)'],
];

// Real output of flowbrain profile and flowbrain check --routes in the sample project, indexed by 0.11.0
// with scripts/changelog/sample/flowbrain/tienda/profiles/repo-tienda.yaml (JSON compacted, cut where it says …).
const PROFILE = [
  ['p', '$ ', '', '', 'flowbrain profile --brain tienda'],
  ['', '      "cobertura": { "archivos": 26, "cubiertos": 26, "pct": 100, "sinCubrir": [] },'],
  ['', '      "perfil": "profiles/repo-tienda.yaml",'],
  ['', '      "reglas": ['],
  ['', '        { "aportes": 0, "coincidencias": 1, "confirma": 1, "estado": "ok", "id": "avisos-inyectados", "origen": "perfil", "tipo": "inyeccion" },'],
  ['', '        { "aportes": 1, "coincidencias": 1, "confirma": 0, "estado": "ok", "id": "capa-1-entrada", "origen": "perfil", "tipo": "capa" },'],
  ['', '        { "aportes": 1, "coincidencias": 1, "confirma": 0, "estado": "ok", "id": "capa-2-datos", "origen": "perfil", "tipo": "capa" }'],
  ['', '      ],'],
  ['', '      "repo": "repo-tienda",'],
  ['', '      "vigente": true'],
  ['dim', '…'],
];
const ROUTES_EN = [
  ['p', '$ ', '', '', 'flowbrain check --routes rutas.txt --brain tienda'],
  ['dim', '…'],
  ['ok', 'framework 7 routes, graph 7 endpoints: 7 match (recall 100%, precision 100%); 0 missing in the graph, 0 not in the framework'],
];
const ROUTES_ES = [
  ['p', '$ ', '', '', 'flowbrain check --routes rutas.txt --brain tienda'],
  ['dim', '…'],
  ['ok', 'framework 7 rutas, grafo 7 endpoints: 7 coinciden (recall 100%, precisión 100%); 0 faltan en el grafo, 0 no están en el framework'],
];

const CROSS_FLOW = [
  ['p', '$ ', '', '', 'flowbrain flow "GET /productos/:id" --brain tienda'],
  ['dim', '…'],
  ['', '    {'],
  ['', '      "capa": "datos",'],
  ['', '      "ev": "repo-tienda:apps/bff/src/clients/catalogo.ts#L10",'],
  ['', '      "simbolo": "leerStock",'],
  ['', '      "toca": [ "llama_a catalogo/svc-catalogo:GET:/stock/{id}" ]'],
  ['', '    },'],
  ['', '    {'],
  ['', '      "cerebro": "catalogo",'],
  ['', '      "ev": "repo-catalogo:src/stock.ts#L4",'],
  ['', '      "simbolo": "getStock",'],
  ['', '      "via": "over HTTP: catalogo/svc-catalogo:GET:/stock/{id}"'],
  ['', '    },'],
  ['', '    {'],
  ['', '      "cerebro": "catalogo",'],
  ['', '      "ev": "repo-catalogo:src/repositorios/productos.ts#L3",'],
  ['', '      "simbolo": "stockDe",'],
  ['', '      "toca": [ "lee_de tabla-producto" ]'],
  ['', '    }'],
  ['dim', '…'],
];
const CANDIDATE_EN = [
  ['p', '$ ', '', '', 'flowbrain evidence'],
  ['dim', '…'],
  ['', '  "candidatas": ['],
  ['', '    {'],
  ['', '      "apoyo": [ "2 of 2 calls match catalogo/svc-catalogo (2 only there)" ],'],
  ['', '      "base": "catalogo",'],
  ['', '      "desde": "tienda/svc-bff",'],
  ['', '      "falta": [],'],
  ['', '      "firme": false,'],
  ['', '      "hacia": "catalogo/svc-catalogo",'],
  ['', '      "pregunta": "\\"catalogo\\" (2 calls from tienda/svc-bff) looks like it goes to catalogo/svc-catalogo. Is that the relation you expect?"'],
  ['', '    },'],
  ['dim', '…'],
];
const CANDIDATE_ES = [
  ['p', '$ ', '', '', 'flowbrain evidence --lang es'],
  ['dim', '…'],
  ['', '  "candidatas": ['],
  ['', '    {'],
  ['', '      "apoyo": [ "2 de 2 llamadas coinciden con catalogo/svc-catalogo (2 solo ahí)" ],'],
  ['', '      "base": "catalogo",'],
  ['', '      "desde": "tienda/svc-bff",'],
  ['', '      "falta": [],'],
  ['', '      "firme": false,'],
  ['', '      "hacia": "catalogo/svc-catalogo",'],
  ['', '      "pregunta": "«catalogo» (2 llamadas desde tienda/svc-bff) parece ir a catalogo/svc-catalogo. ¿Es la relación que esperás?"'],
  ['', '    },'],
  ['dim', '…'],
];

const fig = (src, en, es, wide) => ({ src, alt: { en: en[0], es: es[0] }, cap: { en: en[1], es: es[1] }, wide });

// Real output in the sample project.
const PLAN = [
  ['p', '$ ', '', '', 'flowbrain plan'],
  ['', 'catalog: 1 repos, 1 features'],
  ['', '  repo-catalog: 4 files, 30 lines, never_studied → study (the repo has no project profile)'],
  ['', 'shipments: 1 repos, 1 features'],
  ['', '  repo-shipments: 9 files, 135 lines, never_studied → study (the repo has no project profile)'],
  ['', 'shop: 1 repos, 4 features'],
  ['', '  repo-shop: 27 files, 358 lines, up_to_date'],
  ['', 'wave 1: shipments/repo-shipments, catalog/repo-catalog; then brains apply catalog, shipments'],
  ['', 'features: catalog (wave 2), shipments (wave 2), shop (wave 1)'],
  ['', 'specs: 3 batches of up to 4 features'],
];

export const VERSIONS = [
  {
    v: '0.16.0', date: '2026-12-17', latest: true, tag: true,
    summary: {
      en: 'FlowBrain now reviews changes: it opens any branch or pull request with its use cases, says which agreed tests it alters, runs its tests in any language and tells you what is left before approving.',
      es: 'FlowBrain ahora revisa cambios: abre cualquier rama o PR con sus casos de uso, dice qué tests acordados altera, corre sus tests en cualquier lenguaje y te dice qué falta antes de aprobar.',
    },
    note: {
      en: '<b>To update:</b> install it, run <code>flowbrain setup</code> so your agents get the new guides, and <code>flowbrain brains apply</code> in each project, because the index format changed.',
      es: '<b>Para actualizar:</b> instalala, corré <code>flowbrain setup</code> para que tus agentes reciban las guías nuevas y <code>flowbrain brains apply</code> en cada proyecto, porque cambió el formato del índice.',
    },
    features: [
      {
        id: 'review-changes',
        title: { en: 'Changes: review a branch or a pull request with its use cases', es: 'Cambios: revisar una rama o un PR con sus casos de uso' },
        body: {
          en: `<p><strong>What it does.</strong> The new «Changes» screen of the served viewer lists what is open in the project’s repositories: branches, worktrees and pull requests, from GitHub and Bitbucket alike. Opening one shows its diff (unified or side by side, with covered and uncovered lines), the use cases and rules it touches, and what is missing to approve it. It works in monorepos too. Branches already merged, also with a squash, are not listed.</p>
<p><strong>What it is for.</strong> A diff says which lines changed; this says which agreed behavior changed, whether a test protects it and who else uses that code.</p>
<p><strong>How to use it.</strong> Run <code>flowbrain viewer --serve</code> and open «Changes». For GitHub, a <code>gh</code> session is enough; for Bitbucket, set <code>BITBUCKET_TOKEN</code> (or <code>BITBUCKET_EMAIL</code> and <code>BITBUCKET_API_TOKEN</code>) with read permission. The code of other branches is indexed in a temporary copy: your checkout is not touched.</p>`,
          es: `<p><strong>Qué hace.</strong> La pantalla nueva «Cambios» del visor servido lista lo que está abierto en los repositorios del proyecto: ramas, worktrees y PRs, de GitHub y de Bitbucket por igual. Al abrir uno se ve su diff (unificado o lado a lado, con las líneas cubiertas y sin cubrir), los casos de uso y las reglas que toca, y qué falta para aprobarlo. También en monorepos. Las ramas ya mergeadas, incluso con squash, no se listan.</p>
<p><strong>Para qué sirve.</strong> Un diff dice qué líneas cambiaron; esto dice qué comportamiento acordado cambió, si un test lo protege y quién más usa ese código.</p>
<p><strong>Cómo se usa.</strong> Corré <code>flowbrain viewer --serve</code> y abrí «Cambios». Para GitHub alcanza con la sesión de <code>gh</code>; para Bitbucket, definí <code>BITBUCKET_TOKEN</code> (o <code>BITBUCKET_EMAIL</code> y <code>BITBUCKET_API_TOKEN</code>) con permiso de lectura. El código de otra rama se indexa en una copia temporal: tu carpeta no se toca.</p>`,
        },
        figs: [
          fig('160-change-code.webp', ['Code tab of the change feat/installments in the sample shop: files on the left with their covered lines, and the unified diff of payments.ts and checkout.ts with green and dotted marks for covered and uncovered lines', '«Code»: the diff with the lines a test covers, filtered by use case or by «Only with uncovered lines».'], ['Pestaña Código del cambio feat/installments en la tienda de ejemplo: los archivos a la izquierda con sus líneas cubiertas, y el diff unificado de payments.ts y checkout.ts con marcas de líneas cubiertas y sin cubrir', '«Código»: el diff con las líneas que cubre un test, filtrado por caso de uso o por «Solo con líneas sin cubrir».'], true),
        ],
      },
      {
        id: 'change-summary',
        title: { en: 'The summary says what is left, in order', es: 'El Resumen dice qué falta, en orden' },
        body: {
          en: `<p><strong>What it does.</strong> The first tab of a change says whether it is ready and lists what is left in the order worth doing it: bring the base in, run the tests, review the ones it alters, cover rules, raise the coverage. Below, four figures, how much of the change is product and how much is tests, its use cases with their rules with and without a test, and how far it reaches.</p>
<p><strong>What it is for.</strong> You know in seconds whether to start reviewing and where the risk is, without reading the whole diff.</p>
<p><strong>How to use it.</strong> Open a change: it is the first tab. Each step and each use case takes you to its place.</p>`,
          es: `<p><strong>Qué hace.</strong> La primera pestaña de un cambio dice si está listo y enumera lo que falta en el orden en que conviene hacerlo: traer la base, correr los tests, revisar los que altera, cubrir reglas, subir la cobertura. Debajo, cuatro indicadores, cuánto del cambio es producto y cuánto tests, sus casos de uso con las reglas con y sin test, y hasta dónde llega.</p>
<p><strong>Para qué sirve.</strong> En segundos sabés si vale la pena empezar a revisar y dónde está el riesgo, sin leer todo el diff.</p>
<p><strong>Cómo se usa.</strong> Abrí un cambio: es la primera pestaña. Cada paso y cada caso de uso te lleva a su lugar.</p>`,
        },
        figs: [
          fig('160-change-summary.webp', ['Summary of feat/installments: «Not ready for a pull request yet», four steps, rules with a test 2 of 5, one existing test to review, no conflicts, coverage 75 %, and the bar of product, tests and configuration', '«Summary»: the steps that are left, the four figures and what the change is made of.'], ['Resumen de feat/installments: todavía no está lista para un PR, cuatro pasos, 2 de 5 reglas con test, un test existente por revisar, sin conflictos, cobertura 75 % y la barra de producto, tests y configuración', '«Resumen»: los pasos que faltan, los cuatro indicadores y de qué está hecho el cambio.'], true),
        ],
      },
      {
        id: 'existing-tests-alert',
        title: { en: 'A warning when a change alters tests that were already there', es: 'Aviso cuando un cambio altera tests que ya existían' },
        body: {
          en: `<p><strong>What it does.</strong> The change says which existing tests it edits, replaces or deletes, and which ones now fail. Each shows its own diff and the rule it verifies; the ones whose checks change go first, and the ones that only prepare differently are folded. New tests and simple moves are left out.</p>
<p><strong>What it is for.</strong> An existing test is something that was agreed. Editing it so that it passes can break the product with everything green.</p>
<p><strong>How to use it.</strong> In «Tests», open «Existing tests altered». «Still holds» marks it as reviewed until that test changes again; «It’s wrong» prepares the request to fix the code or the rule.</p>`,
          es: `<p><strong>Qué hace.</strong> El cambio dice qué tests que ya existían edita, reemplaza o borra, y cuáles ahora fallan. Cada uno muestra su propio diff y la regla que verifica; van primero los que cambian lo que comprueban, y quedan plegados los que solo cambian su preparación. Los tests nuevos y los que solo se mueven quedan afuera.</p>
<p><strong>Para qué sirve.</strong> Un test que ya existía es algo acordado. Editarlo para que pase puede romper el producto con todo en verde.</p>
<p><strong>Cómo se usa.</strong> En «Pruebas», abrí «Tests existentes alterados». «Sigue valiendo» lo da por revisado hasta que ese test vuelva a cambiar; «Está mal» prepara el pedido para corregir el código o la regla.</p>`,
        },
        figs: [
          fig('160-change-tests-altered.webp', ['Tests tab: «This change alters 1 test that was already there», with the test cobra en pesos, the rule «Orders are charged in Argentine pesos» and its diff', 'The test of «Orders are charged in Argentine pesos» no longer checks the currency: the diff shows it.'], ['Pestaña Pruebas: el cambio altera 1 test que ya existía, cobra en pesos, con la regla que verifica y su diff', 'El test de «Orders are charged in Argentine pesos» ya no comprueba la moneda: el diff lo muestra.'], true),
        ],
      },
      {
        id: 'tests-any-language',
        title: { en: 'Run the tests of a change, in any language', es: 'Correr los tests de un cambio, en cualquier lenguaje' },
        body: {
          en: `<p><strong>What it does.</strong> From a change you can run the tests that verify its rules and the ones it brings. FlowBrain recognizes Vitest, Jest, PHPUnit, Pest, pytest and Go by itself. For the rest (Java, C#, Ruby or whatever the repo uses), the analysis finds out the engine and the command and writes them in the project profile. If it is not known yet, you can ask the agent to find it out. The results are matched with each rule, and what could not run because a package is missing is told apart from what fails.</p>
<p><strong>What it is for.</strong> You see whether each rule holds in that branch, without remembering how every repo runs its tests.</p>
<p><strong>How to use it.</strong> In «Tests», press «Run tests». You always see the exact command and folder first. One written by an agent runs only after you approve it on that machine, and it asks again if it changes. In the terminal: <code>flowbrain profile tests</code> lists them and <code>flowbrain profile tests try</code> runs one file to check that it works.</p>`,
          es: `<p><strong>Qué hace.</strong> Desde un cambio se corren los tests que verifican sus reglas y los que trae. FlowBrain reconoce solo Vitest, Jest, PHPUnit, Pest, pytest y Go. Para el resto (Java, C#, Ruby o lo que use el repo), el análisis averigua el motor y el comando, y los escribe en el perfil del proyecto. Si todavía no se sabe, se lo podés pedir al agente. Los resultados se cruzan con cada regla, y lo que no pudo correr porque falta un paquete se separa de lo que falla.</p>
<p><strong>Para qué sirve.</strong> Ves si cada regla se cumple en esa rama, sin acordarte de cómo corre sus tests cada repo.</p>
<p><strong>Cómo se usa.</strong> En «Pruebas», tocá «Correr tests». Antes siempre ves el comando y la carpeta exactos. Uno que escribió un agente corre recién cuando lo aprobás en esa máquina, y se vuelve a pedir si cambia. En la terminal, <code>flowbrain profile tests</code> los lista y <code>flowbrain profile tests try</code> corre un archivo para comprobar que funciona.</p>`,
        },
        figs: [
          fig('160-tests-approve-command.webp', ['Tests tab asking «Run the tests of this change?»: the command node tools/test.mjs, its folder, a notice that an agent wrote it and nobody approved it yet, and the button Approve and run', 'The first time, the command the analysis wrote has to be approved.'], ['Pestaña Pruebas que pregunta si correr los tests: el comando node tools/test.mjs, su carpeta, el aviso de que lo escribió un agente y nadie lo aprobó, y el botón Aprobar y correr', 'La primera vez hay que aprobar el comando que escribió el análisis.'], true),
        ],
      },
      {
        id: 'change-map',
        title: { en: 'The map of a change, one use case at a time', es: 'El mapa de un cambio, un caso de uso por vez' },
        body: {
          en: `<p><strong>What it does.</strong> For each use case, one path per endpoint from the screen to the data, with no crossed lines. What changes stands out, what does not is folded, and each step shows its rules, whether they have a test and its covered lines.</p>
<p><strong>What it is for.</strong> You see where in the path the change is, and which part of it nobody tests.</p>
<p><strong>How to use it.</strong> Open the «Map» tab and choose a use case. A step takes you to its diff or to the tests of the case.</p>`,
          es: `<p><strong>Qué hace.</strong> Para cada caso de uso, un camino por endpoint, de la pantalla a los datos, sin líneas cruzadas. Se destaca lo que cambia, se pliega lo que no, y cada paso muestra sus reglas, si tienen test y sus líneas cubiertas.</p>
<p><strong>Para qué sirve.</strong> Ves en qué parte del camino está el cambio y cuál no prueba nadie.</p>
<p><strong>Cómo se usa.</strong> Abrí la pestaña «Mapa» y elegí un caso de uso. Cada paso lleva a su diff o a las pruebas del caso.</p>`,
        },
        figs: [
          fig('160-change-map.webp', ['Map of the use case Record the payment: columns Screen, Front, Into the server, Server and Data, with the changed steps highlighted and the detail of postPayment with two rules with no test', '«Record the payment»: <code>postPayment</code> changes and its two rules have no test.'], ['Mapa del caso Record the payment: columnas de la pantalla a los datos, con los pasos que cambian destacados y el detalle de postPayment con dos reglas sin test', '«Record the payment»: <code>postPayment</code> cambia y sus dos reglas no tienen test.'], true),
        ],
      },
      {
        id: 'ask-from-a-change',
        title: { en: 'Ask the agent from a change', es: 'Pedirle al agente desde un cambio' },
        body: {
          en: `<p><strong>What it does.</strong> You can ask for the missing tests, for the code to be fixed when a test fails (failures come grouped by cause, and the agent may not touch the tests), or for a change in the lines you select. Each use case and each rule can be marked as right or wrong, and the title of a request takes you to its place.</p>
<p><strong>What it is for.</strong> Review and correction happen in the same screen, and the agent works with the rule, the code and the error in front of it.</p>
<p><strong>How to use it.</strong> Use «Request the test», «Request the fix of the code», or select lines in the code of a rule. The agent writes in your folder, without committing; the panel says in which branch, and if another one is active it tells you which to switch to. If the Claude Code session expired, it says which command to run and keeps the requests.</p>`,
          es: `<p><strong>Qué hace.</strong> Se le pueden pedir los tests que faltan, que arregle el código cuando un test falla (los fallos vienen juntos por causa, y el agente no puede tocar los tests) o un cambio en las líneas que selecciones. Cada caso de uso y cada regla se pueden marcar como bien o mal, y el título de un pedido te lleva a su lugar.</p>
<p><strong>Para qué sirve.</strong> Se revisa y se corrige en la misma pantalla, y el agente trabaja con la regla, el código y el error a la vista.</p>
<p><strong>Cómo se usa.</strong> Usá «Pedir el test», «Pedir que arregle el código» o seleccioná líneas en el código de una regla. El agente escribe en tu carpeta, sin commitear; el panel dice en qué rama y, si hay otra activa, a cuál cambiar. Si venció la sesión de Claude Code, te dice qué comando correr y conserva los pedidos.</p>`,
        },
        figs: [],
      },
      {
        id: 'open-questions',
        title: { en: 'The questions of the analysis, in one list', es: 'Las dudas del análisis, en una lista' },
        body: {
          en: `<p><strong>What it does.</strong> What an agent cannot determine from the code is now written as a question, together with the connections between services that nobody confirmed. The full analysis asks them all together at the end, and <code>flowbrain questions</code> lists them.</p>
<p><strong>What it is for.</strong> A doubt no longer gets lost in a message: your answer is kept and the next analysis applies it.</p>
<p><strong>How to use it.</strong> <code>flowbrain questions ask</code> goes through them with you in the terminal, without an agent. <code>flowbrain questions answer &lt;id&gt; "&lt;answer&gt;"</code> records one.</p>`,
          es: `<p><strong>Qué hace.</strong> Lo que un agente no puede determinar leyendo el código ahora queda escrito como una pregunta, junto con las conexiones entre servicios que nadie confirmó. El análisis completo las hace todas juntas al final, y <code>flowbrain questions</code> las lista.</p>
<p><strong>Para qué sirve.</strong> Una duda ya no se pierde en un mensaje: tu respuesta queda guardada y el próximo análisis la aplica.</p>
<p><strong>Cómo se usa.</strong> <code>flowbrain questions ask</code> las recorre con vos en la terminal, sin agente. <code>flowbrain questions answer &lt;id&gt; "&lt;respuesta&gt;"</code> anota una.</p>`,
        },
        figs: [],
      },
      {
        id: 'sturdier-index',
        title: { en: 'An index that does not lose data in silence', es: 'Un índice que no pierde datos en silencio' },
        body: {
          en: `<p><strong>What it does.</strong> An extractor that fails keeps its last good result and says why. Extractors can share files in their folder. Projects from earlier versions open when updating, with a backup of what changes. Switching branches no longer blocks the index. Rows that save themselves (<code>order.update(…)</code>, <code>doc.save()</code>) count as writes, and the test folders of .NET, Swift and RSpec count as tests.</p>
<p><strong>What it is for.</strong> What you see is complete, or it says what is missing and why.</p>
<p><strong>How to use it.</strong> Nothing to turn on. If your extractors share files, approve them once more with <code>flowbrain extractors approve</code>.</p>`,
          es: `<p><strong>Qué hace.</strong> Un extractor que falla conserva su último resultado bueno y dice por qué falló. Los extractores pueden compartir archivos de su carpeta. Los proyectos de versiones anteriores se abren al actualizar, con una copia de lo que cambia. Cambiar de rama ya no traba el índice. Las filas que se guardan solas (<code>order.update(…)</code>, <code>doc.save()</code>) cuentan como escritura, y las carpetas de tests de .NET, Swift y RSpec cuentan como tests.</p>
<p><strong>Para qué sirve.</strong> Lo que ves está completo, o dice qué falta y por qué.</p>
<p><strong>Cómo se usa.</strong> No hay nada que activar. Si tus extractores comparten archivos, aprobalos una vez más con <code>flowbrain extractors approve</code>.</p>`,
        },
        figs: [],
      },
    ],
  },
  {
    v: '0.15.0', date: '2026-12-03', tag: true,
    summary: {
      en: 'Everything a program or an agent reads is now in English, and the full analysis of a project runs in parallel, with one subagent per repo.',
      es: 'Todo lo que lee un programa o un agente pasa a inglés, y el análisis completo de un proyecto corre en paralelo, con un subagente por repo.',
    },
    note: {
      en: '<b>Incompatible with 0.14 indexes and with the old MCP tool names.</b> The menu reindexes by itself after updating.',
      es: '<b>Incompatible con los índices de la 0.14 y con los nombres viejos de las herramientas del MCP.</b> El menú reindexa solo después de actualizar.',
    },
    features: [
      {
        id: 'english-contracts',
        title: { en: 'The code, the contracts and the files are in English', es: 'El código, los contratos y los archivos pasan a inglés' },
        body: {
          en: `<p><strong>What it does.</strong> The MCP tools (<code>buscar_nodo</code> is now <code>find_node</code>, <code>impacto</code> is <code>impact</code>…), the JSON keys, the graph, the pages’ frontmatter, the YAML files and the viewer’s routes are in English. The behavior is the same. Earlier pages and YAML files are still read and are converted the first time they are written; the index of 0.14 is not read.</p>
<p><strong>What it is for.</strong> One vocabulary for any team and any agent.</p>
<p><strong>How to use it.</strong> Install the new version and run <code>flowbrain reindex</code> in each project (the menu does it by itself). If one of your prompts names an MCP tool by its old name, change it; <code>flowbrain setup</code> regenerates the rules block.</p>`,
          es: `<p><strong>Qué hace.</strong> Las herramientas del MCP (<code>buscar_nodo</code> ahora es <code>find_node</code>, <code>impacto</code> es <code>impact</code>…), las claves de los JSON, el grafo, el frontmatter de las páginas, los YAML y las rutas del visor están en inglés. El comportamiento es el mismo. Las páginas y los YAML anteriores se siguen leyendo y se convierten la primera vez que se escriben; el índice de la 0.14 no se lee.</p>
<p><strong>Para qué sirve.</strong> Un solo vocabulario para cualquier equipo y cualquier agente.</p>
<p><strong>Cómo se usa.</strong> Instalá la versión nueva y corré <code>flowbrain reindex</code> en cada proyecto (el menú lo hace solo). Si algún prompt tuyo nombra una herramienta del MCP con el nombre viejo, cambialo; <code>flowbrain setup</code> regenera el bloque de reglas.</p>`,
        },
        figs: [],
      },
      {
        id: 'parallel-analysis',
        title: { en: 'The full analysis runs in parallel, with subagents', es: 'El análisis completo corre en paralelo, con subagentes' },
        body: {
          en: `<p><strong>What it does.</strong> The agent works as a coordinator: it launches one subagent per repo to study it, reindexes once per wave, asks all the connection questions together, and then launches the ones for features and specifications. If the project was already analyzed, the menu asks whether to start from scratch; what a person confirmed is kept.</p>
<p><strong>What it is for.</strong> Projects with many repos are analyzed faster, and each subagent works with only its task in view.</p>
<p><strong>How to use it.</strong> Choose «Analyze the whole project» in the menu. <code>flowbrain plan</code> shows what has to be studied, and <code>flowbrain profile test --repo &lt;repo-id&gt;</code> tries a repo’s profile without writing anything.</p>`,
          es: `<p><strong>Qué hace.</strong> El agente trabaja como coordinador: lanza un subagente por repo para estudiarlo, reindexa una vez por tanda, hace todas las preguntas de conexiones juntas y después lanza los de funcionalidades y especificaciones. Si el proyecto ya estaba analizado, el menú pregunta si empezar desde cero; lo que confirmó una persona se conserva.</p>
<p><strong>Para qué sirve.</strong> Los proyectos con muchos repos se analizan más rápido, y cada subagente trabaja solo con su tarea a la vista.</p>
<p><strong>Cómo se usa.</strong> Elegí «Analizar el proyecto completo» en el menú. <code>flowbrain plan</code> muestra qué hay que estudiar, y <code>flowbrain profile test --repo &lt;repo-id&gt;</code> prueba el perfil de un repo sin escribir nada.</p>`,
        },
        terms: [
          { title: { en: 'flowbrain plan', es: 'flowbrain plan' }, lines: { en: PLAN, es: PLAN } },
        ],
        figs: [],
      },
      {
        id: 'loose-pieces-3d',
        title: { en: '3D map: calls leave from their file, and loose pieces are listed', es: 'Mapa 3D: las llamadas salen de su archivo y las piezas sueltas se listan' },
        body: {
          en: `<p><strong>What it does.</strong> The line to another brain now leaves from the file where the call is written, not from the whole service, and the screens that reach it are joined to that file. After compiling, FlowBrain says how many pieces were left with no relation, by type, and the 3D map lists them. The classes of a back end published as a package no longer show as loose components.</p>
<p><strong>What it is for.</strong> You see exactly where a service calls another one, and a piece with no relation is a gap to look at, not a mystery.</p>
<p><strong>How to use it.</strong> Open «3D map». <code>flowbrain status</code> shows the loose pieces in the terminal.</p>`,
          es: `<p><strong>Qué hace.</strong> La línea a otro cerebro ahora sale del archivo donde está escrita la llamada, no de todo el servicio, y las pantallas que llegan a ella quedan unidas a ese archivo. Después de compilar, FlowBrain dice cuántas piezas quedaron sin ninguna relación, por tipo, y el Mapa 3D las lista. Las clases de un back publicado como paquete ya no aparecen como componentes sueltos.</p>
<p><strong>Para qué sirve.</strong> Ves exactamente dónde un servicio llama a otro, y una pieza sin relaciones es un hueco para mirar, no un misterio.</p>
<p><strong>Cómo se usa.</strong> Abrí «Mapa 3D». <code>flowbrain status</code> muestra las piezas sueltas en la terminal.</p>`,
        },
        figs: [],
      },
    ],
  },
  {
    v: '0.14.0', date: '2026-12-01', tag: true,
    summary: {
      en: 'Between services, two things change: the walk no longer stops where a back end calls another brain, it goes on there down to its tables; and before declaring which service a call goes to, the agent asks you instead of guessing.',
      es: 'Entre servicios cambian dos cosas: el recorrido ya no se corta donde un back llama a otro cerebro, sigue ahí hasta sus tablas; y antes de declarar a qué servicio va una llamada, el agente te pregunta en vez de suponerlo.',
    },
    features: [
      {
        id: 'walk-crosses-brains',
        title: { en: 'The walk crosses from a back end into another brain', es: 'El recorrido cruza de un back a otro cerebro' },
        body: {
          en: `<p><strong>What it does.</strong> When the back end of one brain asks a service of another brain for data (a shop asking its core, a BFF asking the catalog), <code>flowbrain flow</code>, <code>recorrido</code> in the MCP and the viewer’s trace used to end at the method that makes the call. Now that method says which endpoint of the other brain it goes to (<code>llama_a &lt;brain&gt;/&lt;endpoint&gt;</code>) and the walk goes on there, down to its tables, with each step labeled with its <code>cerebro</code>. It also follows a call that comes back to the first brain. If two services call each other, or the other brain could not be loaded, the step says so instead of stopping in silence. The viewer draws the same jump, the other brain’s table reaches the first brain’s screens, and the calling method no longer gets the gap «could not detect which table it accesses». <code>flowbrain connections</code> adds <code>pantallasPorSuBack</code>: how many screens reach those calls through their own back end.</p>
<p><strong>What it is for.</strong> A screen that calls its own back end, which in turn calls another service, can now be read end to end: from the button to the table of the service that really answers.</p>
<p><strong>How to use it.</strong> Nothing to turn on: with several brains and active communication between them, the walk crosses by itself, from an endpoint, a method or a screen. In the viewer, open a feature or a screen and look at its «Trace».</p>`,
          es: `<p><strong>Qué hace.</strong> Cuando el back de un cerebro le pide datos a un servicio de otro cerebro (una tienda que consulta a su core, un BFF que consulta el catálogo), <code>flowbrain flow</code>, <code>recorrido</code> en el MCP y la traza del visor terminaban en el método que hace la llamada. Ahora ese método dice a qué endpoint del otro cerebro va (<code>llama_a &lt;cerebro&gt;/&lt;endpoint&gt;</code>) y el recorrido sigue ahí, hasta sus tablas, con cada paso rotulado con su <code>cerebro</code>. También sigue una llamada que vuelve al primer cerebro. Si dos servicios se llaman entre sí, o el otro cerebro no se pudo cargar, el paso lo avisa en vez de cortar en silencio. El visor dibuja el mismo salto, la tabla del otro cerebro sube hasta las pantallas del primero y el método que llama ya no queda con el hueco «no se detectó a qué tabla accede». <code>flowbrain connections</code> suma <code>pantallasPorSuBack</code>: cuántas pantallas llegan a esas llamadas pasando por su propio back.</p>
<p><strong>Para qué sirve.</strong> Una pantalla que llama a su propio back, que a su vez llama a otro servicio, ahora se lee de punta a punta: del botón a la tabla del servicio que de verdad responde.</p>
<p><strong>Cómo se usa.</strong> No hay nada que activar: con varios cerebros y la comunicación activa entre ellos, el recorrido cruza solo, desde un endpoint, un método o una pantalla. En el visor, abrí una funcionalidad o una pantalla y mirá su «Traza».</p>`,
        },
        terms: [
          { title: { en: 'flowbrain flow', es: 'flowbrain flow' }, lines: { en: CROSS_FLOW, es: CROSS_FLOW } },
        ],
        figs: [
          fig('140-trace-crosses-brains.webp', ['Trace of the Producto screen (feature Product page) in the sample shop: Producto and leerProducto in the web app, GET /productos/{id} over HTTP to the bff, getProducto, leerStock, GET /stock/{id} over HTTP to catalogo, getStock and stockDe in the catalog brain, and the table Producto it reads', 'The screen of «Product page» calls its own back end (<code>bff</code>), which asks the catalog for the stock: the trace now goes on into the <code>catalogo</code> brain, through <code>getStock</code> and <code>stockDe</code>, down to the <code>Producto</code> table.'], ['Traza de la pantalla Producto (funcionalidad Product page) en la tienda de ejemplo: Producto y leerProducto en la web, GET /productos/{id} por HTTP al bff, getProducto, leerStock, GET /stock/{id} por HTTP a catalogo, getStock y stockDe en el cerebro del catálogo, y la tabla Producto que lee', 'La pantalla de «Product page» llama a su propio back (<code>bff</code>), que le pide el stock al catálogo: la traza ahora sigue dentro del cerebro <code>catalogo</code>, por <code>getStock</code> y <code>stockDe</code>, hasta la tabla <code>Producto</code>.'], true),
        ],
      },
      {
        id: 'ask-before-connecting',
        title: { en: 'The agent asks before declaring a connection between services', es: 'Antes de declarar una conexión entre servicios, el agente te pregunta' },
        body: {
          en: `<p><strong>What it does.</strong> <code>flowbrain evidence</code> now returns <code>candidatas</code>: for each base URL no person has confirmed, which service it seems to go to, what supports it, what is missing (almost always the value of a variable that lives in a real <code>.env</code>, which FlowBrain never opens) and the question already written. Only what a value written in the project places in a single brain (a host where a service says it is served, a port where it listens) is <code>firme</code>: that is declared without asking, with a notice. Another service merely naming that host is not enough, because a client names it too.</p>
<p><strong>What it is for.</strong> Two back ends that serve almost the same routes, or that start on the same default port, can’t be told apart from the code; you know which one it is in a second. A one-line question at the start avoids a wrong connection and every walk built on it.</p>
<p><strong>How to use it.</strong> Run <code>/flowbrain-index</code> (or «Analyze the whole project» in the menu): its guide (<code>flowbrain evidence --guide</code>) has the agent ask you all the candidates together and wait for the answer. What you confirm is written with <code>origen: persona</code>; what nobody could answer stays with <code>origen: modelo</code>, goes to <code>preguntas</code> and comes back as a candidate on the next run.</p>`,
          es: `<p><strong>Qué hace.</strong> <code>flowbrain evidence</code> ahora devuelve <code>candidatas</code>: por cada base de URL que ninguna persona confirmó, a qué servicio parece ir, en qué se apoya, qué dato falta (casi siempre el valor de una variable que vive en un <code>.env</code> real, que FlowBrain nunca abre) y la pregunta ya escrita. Solo es <code>firme</code> lo que un valor escrito en el proyecto ubica en un único cerebro (un host donde un servicio dice que se lo sirve, un puerto donde escucha): eso se declara sin preguntar, y se avisa. Que otro servicio solo nombre ese host no alcanza, porque un cliente también lo nombra.</p>
<p><strong>Para qué sirve.</strong> Dos back que atienden casi las mismas rutas, o que arrancan en el mismo puerto por defecto, no se distinguen por el código; vos sabés cuál es en un segundo. Una pregunta de una línea al principio evita una conexión equivocada y todos los recorridos que se arman sobre ella.</p>
<p><strong>Cómo se usa.</strong> Corré <code>/flowbrain-index</code> (o «Analizar el proyecto completo» en el menú): su guía (<code>flowbrain evidence --guide</code>) hace que el agente te pregunte todas las candidatas juntas y espere la respuesta. Lo que confirmás queda escrito con <code>origen: persona</code>; lo que nadie pudo contestar queda con <code>origen: modelo</code>, va a <code>preguntas</code> y vuelve a salir como candidata en la próxima corrida.</p>`,
        },
        terms: [
          { title: { en: 'flowbrain evidence', es: 'flowbrain evidence' }, lines: { en: CANDIDATE_EN, es: CANDIDATE_ES } },
        ],
        figs: [],
      },
    ],
  },
  {
    v: '0.13.1', date: '2026-11-30', tag: true,
    summary: {
      en: 'A fix in the «Diagram (2D)»: hiding a layer no longer leaves the pieces after it without arrows when the path also goes through a shared executor.',
      es: 'Un arreglo en el «Diagrama (2D)»: apagar una capa ya no deja sin flechas a las piezas que vienen después cuando el camino pasa además por un ejecutor compartido.',
    },
    features: [
      {
        id: 'hidden-layer-arrows',
        title: { en: 'Hiding a layer keeps the arrows', es: 'Apagar una capa no borra las flechas' },
        body: {
          en: `<p><strong>What it does.</strong> In the «Diagram (2D)», when you hide a layer, the pieces still in view stay joined by a dotted arrow that says which methods it goes through, as 0.10.0 promised. When the path also went through a shared executor (an <code>executeUseCase</code>, a mediator), the pieces after the hidden layer were left with no arrow at all. Now the dotted arrow is there, in «In the brains (3D)» too. It happened since 0.8.0, with the filter by levels.</p>
<p><strong>What it is for.</strong> Hiding «Logic» to read a long chain no longer looks like the entry methods reach nothing: you still see which tables and services they end up in.</p>
<p><strong>How to use it.</strong> In a trace, under «Layers», click a layer to hide it. Hover a dotted arrow to see the hidden methods it goes through.</p>`,
          es: `<p><strong>Qué hace.</strong> En el «Diagrama (2D)», al apagar una capa, las piezas que quedan a la vista siguen unidas por una flecha punteada que dice por qué métodos pasa, como prometía la 0.10.0. Cuando el camino pasaba además por un ejecutor compartido (un <code>executeUseCase</code>, un mediador), las piezas que quedaban después de la capa oculta se quedaban sin ninguna flecha. Ahora la flecha punteada está, también en «En los cerebros (3D)». Pasaba desde la 0.8.0, con el filtro por niveles.</p>
<p><strong>Para qué sirve.</strong> Apagar «Lógica» para leer una cadena larga ya no parece decir que los métodos de entrada no llegan a nada: se sigue viendo a qué tablas y servicios terminan llegando.</p>
<p><strong>Cómo se usa.</strong> En una traza, en «Capas», hacé clic en una capa para ocultarla. Pasá el mouse por una flecha punteada para ver los métodos ocultos por los que pasa.</p>`,
        },
        figs: [
          fig('131-diagram-hidden-layer-arrows.webp', ['Trace diagram of Refunds and cancellations with the Logic layer hidden (Layers: Entry 3, Logic 6 off, Data 1): dotted arrows go from postCancelacion and postReembolso to AvisosPorMail.comprobanteDeReembolso and the tables Pago and Reembolso; the legend says «through hidden layers (hover it to see which methods)»', 'With «Logic» hidden, the entry methods still reach the mail adapter and the tables. Hovering the arrow from <code>postReembolso</code> says «Through 3 hidden methods: PagosServicio.reembolsar, ejecutar, ReembolsarPago.execute».'], ['Diagrama de la traza de Reembolsos y cancelaciones con la capa Lógica apagada (Capas: Entrada 3, Lógica 6 apagada, Datos 1): flechas punteadas van de postCancelacion y postReembolso a AvisosPorMail.comprobanteDeReembolso y a las tablas Pago y Reembolso; la leyenda dice que pasan por capas ocultas', 'Con «Lógica» apagada, los métodos de entrada siguen llegando al adaptador de mail y a las tablas. La flecha que sale de <code>postReembolso</code> pasa por tres métodos ocultos: <code>PagosServicio.reembolsar</code>, <code>ejecutar</code> y <code>ReembolsarPago.execute</code>.'], true),
        ],
      },
    ],
  },
  {
    v: '0.13.0', date: '2026-11-30', tag: true,
    summary: {
      en: 'The viewer, audited view by view: what the index knew and didn’t show is now in view, no list is trimmed in silence, numbers and names are the same everywhere, and it works with the keyboard and in both languages.',
      es: 'El visor, auditado vista por vista: lo que el índice sabía y no se veía ahora está a la vista, ninguna lista se recorta en silencio, los números y los nombres son los mismos en todas partes, y se usa con el teclado y en los dos idiomas.',
    },
    note: {
      en: '<b>Incompatible with 0.12 indexes.</b> Projects already indexed are reindexed by themselves (<code>flowbrain status</code> marks them and <code>sync</code> reindexes them).',
      es: '<b>Incompatible con los índices de la 0.12.</b> Los proyectos ya indexados se reindexan solos (<code>flowbrain status</code> los marca y <code>sync</code> los reindexa).',
    },
    features: [
      {
        id: 'audit',
        title: { en: 'The viewer, audited', es: 'El visor, auditado' },
        body: {
          en: `<p><strong>What it does.</strong> Every view and every card was gone through in three projects, in both languages and on the phone. The report is in <code>docs/auditoria/F-interfaz.md</code>, with what was fixed and 15 design decisions (colors, light theme, phone, HTML weight, where to show the project profile…) left to choose.</p>`,
          es: `<p><strong>Qué hace.</strong> Se recorrió vista por vista y ficha por ficha en tres proyectos, en los dos idiomas y en el teléfono. El informe está en <code>docs/auditoria/F-interfaz.md</code>, con lo que se arregló y 15 decisiones de diseño (colores, tema claro, teléfono, peso del HTML, dónde mostrar el perfil del proyecto…) que quedan para elegir.</p>`,
        },
        figs: [],
      },
      {
        id: 'now-visible',
        title: { en: 'What the index knew is now in view', es: 'Lo que el índice sabía ahora se ve' },
        body: {
          en: `<p><strong>What it does.</strong> The card of each piece shows the confidence next to the coverage. The calls the parser couldn’t resolve are gaps of the trace, as in the MCP: «Gaps in the chain» names each one with its reason and line. The origin «profile» shows with its name (it came out as «inferred»), «only if it fails» and the wrapping also show in Features and the technical sheet, and imports that don’t resolve are a «Read» link in Fidelity, which used to leave files at 0 without saying where they broke.</p>
<p><strong>What it is for.</strong> A piece at 100 that was joined by text patterns, or a chain that stops at a call nobody could resolve, now says so where you are looking.</p>
<p><strong>How to use it.</strong> Click a piece in a trace: <em>Confidence</em> has both numbers. The trace’s panel lists the gaps above «The chain, by type of piece».</p>`,
          es: `<p><strong>Qué hace.</strong> La ficha de cada pieza muestra la confianza al lado de la cobertura. Las llamadas que el parser no resolvió son huecos de la trazabilidad, como en el MCP: «Huecos en la cadena» nombra cada una con su motivo y su línea. El origen «perfil» aparece con su nombre (salía como «inferido»), «solo si falla» y la envoltura también se ven en Funcionalidades y en la ficha técnica, y los imports que no resuelven son un eslabón «Lectura» en Fidelidad, que antes dejaba archivos con puntaje 0 sin decir dónde se cortaban.</p>
<p><strong>Para qué sirve.</strong> Una pieza en 100 que se unió por patrones de texto, o una cadena que se corta en una llamada que nadie pudo resolver, ahora lo dice donde estás mirando.</p>
<p><strong>Cómo se usa.</strong> Hacé clic en una pieza de una traza: <em>Confianza</em> tiene los dos números. El panel de la traza lista los huecos arriba de «La cadena, por tipo de pieza».</p>`,
        },
        figs: [
          fig('130-card-confidence.webp', ['Card of ReembolsarPago.execute in a trace: Where it lives, and Confidence with Fidelity 100/100, confidence 90, nothing missing, and the source Verified: read from the code by the parser', 'The card of a method: coverage 100/100 and, next to it, confidence 90.'], ['Ficha de ReembolsarPago.execute en una traza: Dónde vive, y Confianza con Fidelidad 100/100, confianza 90, no le falta nada, y el origen Verificado: lo leyó el parser del código', 'La ficha de un método: cobertura 100/100 y, al lado, confianza 90.'], 'narrow'),
          fig('130-trace-chain-gaps.webp', ['Trace panel of Refunds and cancellations: Gaps in the chain 1, CasoDeUso.execute, unresolved dynamic dispatch: operacion.execute can go to 2 implementations (CancelarPago.execute, ReembolsarPago.execute), with its file; below, The chain, by type of piece, with 1 feature, 6 files and 3 endpoints', 'The trace of Refunds and cancellations says where it can’t go on: <code>operacion.execute</code> can go to two use cases, and which one depends on the caller.'], ['Panel de la traza de Reembolsos y cancelaciones: Huecos en la cadena 1, CasoDeUso.execute, despacho dinámico sin resolver: operacion.execute puede ir a 2 implementaciones (CancelarPago.execute, ReembolsarPago.execute), con su archivo; abajo, La cadena, por tipo de pieza, con 1 funcionalidad, 6 archivos y 3 endpoints', 'La traza de Reembolsos y cancelaciones dice dónde no puede seguir: <code>operacion.execute</code> puede ir a dos casos de uso, y cuál depende de quién llama.'], 'narrow'),
        ],
      },
      {
        id: 'no-silent-trim',
        title: { en: 'No list trimmed in silence', es: 'Sin listas recortadas en silencio' },
        body: {
          en: `<p><strong>What it does.</strong> The trace card shows everything (navigations, use cases, screens, the whole walk, who uses it). The 3D map search says how many matches there are and which brain each one is from, and lets you see them all; the gaps of the chain and the tables a piece reaches have «Show all N»; a search with no results says why.</p>
<p><strong>What it is for.</strong> An empty list or a short one no longer looks like «there is nothing»: you know whether there is more and where to look.</p>`,
          es: `<p><strong>Qué hace.</strong> La ficha de la trazabilidad muestra todo (navegaciones, casos de uso, pantallas, el recorrido entero, quién lo usa). El buscador del Mapa 3D dice cuántas coincidencias hay y de qué cerebro es cada una, y deja verlas todas; los huecos de la cadena y las tablas a las que llega una pieza tienen «Ver los N» o «Ver las N»; un buscador sin resultados dice por qué.</p>
<p><strong>Para qué sirve.</strong> Una lista vacía o corta ya no parece «no hay nada»: sabés si hay más y dónde buscar.</p>`,
        },
        figs: [
          fig('130-3d-search-count.webp', ['3D map search for «pay»: 20 matches, each with its type (Endpoint, Service, File) and the tienda brain, and the button Show all 20', 'Searching «pay»: 20 matches, the brain of each one and «Show all 20».'], ['Búsqueda «pay» en el Mapa 3D: 20 coincidencias, cada una con su tipo (Endpoint, Servicio, Archivo) y el cerebro tienda, y el botón Ver las 20', 'Buscando «pay»: 20 coincidencias, el cerebro de cada una y «Ver las 20».'], 'narrow'),
          fig('130-3d-search-empty.webp', ['3D map search for «exigirSesion» with no results: Nothing in the map is called «exigirSesion». Turned-off types are searched too; if it should be here, check Unassigned or Fidelity for its file', 'A search with no results says why, and where to look.'], ['Búsqueda «exigirSesion» en el Mapa 3D sin resultados: nada en el mapa se llama «exigirSesion»; también se buscan los tipos apagados; si debería estar, revisá su archivo en Sin asociar o Fidelidad', 'Un buscador sin resultados dice por qué, y dónde mirar.'], 'narrow'),
        ],
      },
      {
        id: 'keyboard-language',
        title: { en: 'Same numbers everywhere, keyboard and both languages', es: 'Mismos números en todas partes, teclado y los dos idiomas' },
        body: {
          en: `<ul>
<li><b>Same numbers and names in every view.</b> The 3D card no longer gives 7 and 8 connections at once, fidelity has the same colors in the card and in Fidelity, and layers and relations are called the same on every screen.</li>
<li><b>With the keyboard.</b> The numbers that filter respond to Enter and focus no longer jumps to the start when filtering; the «Diagram (2D)» is walked with Tab and opens the card with Enter; the detail panel widens with the arrows.</li>
<li><b>The «Diagram (2D)» switches language</b> when you tap EN/ES (it stayed in the language it was opened in).</li>
<li><b>Contracts</b> warns, in the viewer’s language, that an index is from before the fields of calls through an engine’s data were saved, and no longer mixes that up with a similar notice.</li>
</ul>`,
          es: `<ul>
<li><b>Mismos números y nombres en todas las vistas.</b> La ficha del 3D ya no da 7 y 8 conexiones a la vez, la fidelidad tiene los mismos colores en la ficha y en Fidelidad, y las capas y relaciones se llaman igual en todas las pantallas.</li>
<li><b>Con teclado.</b> Las cifras que filtran responden a Enter y el foco no salta al principio al filtrar; el «Diagrama (2D)» se recorre con Tab y abre la ficha con Enter; el panel de detalle se ensancha con las flechas.</li>
<li><b>El «Diagrama (2D)» cambia de idioma</b> al tocar EN/ES (quedaba en el idioma en que se abrió).</li>
<li><b>Contratos</b> avisa, en el idioma del visor, que un índice es de antes de que se guardaran los campos de las llamadas por un dato del motor, y ya no confunde con eso otro aviso parecido.</li>
</ul>`,
        },
        figs: [
          fig('130-diagram-spanish-keyboard.webp', ['Trace diagram after switching to ES: columns Funcionalidades, Endpoints, Método · Entrada, Método · Lógica, Método · Datos, Tablas and Externos, the Capas filter with Entrada, Lógica and Datos, and the box ReembolsarPago.execute with keyboard focus and its path lit', 'After tapping ES, the diagram is in Spanish too; <code>ReembolsarPago.execute</code> has the keyboard focus and its path lit.'], ['Diagrama de la traza después de pasar a ES: columnas Funcionalidades, Endpoints, Método · Entrada, Método · Lógica, Método · Datos, Tablas y Externos, el filtro Capas con Entrada, Lógica y Datos, y la caja ReembolsarPago.execute con el foco del teclado y su camino iluminado', 'Después de tocar ES, el diagrama también queda en castellano; <code>ReembolsarPago.execute</code> tiene el foco del teclado y su camino iluminado.'], true),
        ],
      },
      {
        id: 'index-fixes',
        title: { en: 'Two index fixes the audit uncovered', es: 'Dos arreglos del índice que encontró la auditoría' },
        body: {
          en: `<ul>
<li><b>Imports that leave the repo no longer lower fidelity.</b> In a monorepo indexed by parts, a tsconfig alias to the package next door or a <code>../</code> that leaves the root counted as repo imports that don’t resolve and left files at 0; now they aren’t gaps of that repo. An alias that points inside and doesn’t find the file is still reported.</li>
<li><b>Columns that didn’t exist, out.</b> In Sequelize, an <code>order</code> by an association, the direction (<code>ASC</code>), the <code>model</code>/<code>as</code> keys and a computed alias are no longer taken as table columns, and an <code>include</code> adds the read of the included table with its columns; in TypeORM, a relation inside <code>where</code>, <code>select</code> or <code>order</code> isn’t a column. The bench measures the case.</li>
</ul>`,
          es: `<ul>
<li><b>Imports que salen del repo ya no bajan la fidelidad.</b> En un monorepo indexado por partes, un alias del tsconfig hacia el paquete de al lado o un <code>../</code> que sale de la raíz se contaban como imports del repo que no resuelven y dejaban archivos en 0; ahora no son huecos de ese repo. Un alias que apunta adentro y no encuentra el archivo sigue avisándose.</li>
<li><b>Columnas que no existían, fuera.</b> En Sequelize, el <code>order</code> por una asociación, la dirección (<code>ASC</code>), las claves <code>model</code>/<code>as</code> y el alias de un cálculo ya no se toman como columnas de la tabla, y un <code>include</code> suma la lectura de la tabla incluida con sus columnas; en TypeORM, una relación dentro de <code>where</code>, <code>select</code> u <code>order</code> no es una columna. El banco mide el caso.</li>
</ul>`,
        },
        figs: [],
      },
    ],
  },
  {
    v: '0.12.0', date: '2026-11-30', tag: true,
    summary: {
      en: 'How accurate FlowBrain is, measured per stack with a known-truth bench that CI guards. Fidelity separates coverage (how much was read and linked) from confidence (how sure what was linked is), <code>status</code> tells the truth about the index, and secrets never reach it.',
      es: 'Cuánto acierta FlowBrain, medido por stack con un banco de verdad conocida que cuida la CI. Fidelidad separa la cobertura (cuánto se leyó y unió) de la confianza (qué tan seguro es lo unido), <code>status</code> dice la verdad sobre el índice y los secretos nunca llegan a él.',
    },
    note: {
      en: '<b>Incompatible with 0.11 indexes.</b> Projects already indexed are reindexed by themselves (<code>flowbrain status</code> marks them and <code>sync</code> reindexes them). <code>features.json</code> changes format (any FlowBrain from this version reads it; an old one is still read).',
      es: '<b>Incompatible con los índices de la 0.11.</b> Los proyectos ya indexados se reindexan solos (<code>flowbrain status</code> los marca y <code>sync</code> los reindexa). <code>features.json</code> cambia de formato (lo lee cualquier FlowBrain desde esta versión; uno viejo se sigue leyendo).',
    },
    features: [
      {
        id: 'bench',
        title: { en: 'How accurate it is, measured', es: 'Cuánto acierta, medido' },
        body: {
          en: `<p><strong>What it does.</strong> <code>pnpm bench</code> indexes one small project per stack (Express, NestJS, front + back, Laravel, Rails, FastAPI, Go, Spring and ASP.NET), each with its expected graph labelled by hand and traps on purpose, and gives precision and recall per relation type. CI fails if a number drops.</p>
<p><strong>What it is for.</strong> To know how far to trust the graph in your stack, with numbers instead of promises. The table is in the <a href="https://github.com/NicoCroce/FlowBrain#how-accurate-it-is-measured">README</a>, as it is, and what is low has its cause written down.</p>
<p>The bench also found routes that were missing (the prefix of FastAPI’s <code>include_router</code> and Flask’s <code>register_blueprint</code>, nested gin groups, plain Go <code>net/http</code>, Django <code>urls.py</code> with <code>include</code>, nested tRPC routers) and relations that were invented: a <code>middleware.ts</code> that isn’t Next’s no longer wraps everything, <code>this.service.get(...)</code> inside a handler is no longer a route, a FastAPI <code>Depends(...)</code> that only provides isn’t a wrapper, a write’s columns are the ones it assigns (not the <code>WHERE</code>’s), and two Laravel controllers with the same name are told apart by their namespace.</p>`,
          es: `<p><strong>Qué hace.</strong> <code>pnpm bench</code> indexa un proyecto chico por stack (Express, NestJS, front + back, Laravel, Rails, FastAPI, Go, Spring y ASP.NET), cada uno con su grafo esperado etiquetado a mano y trampas a propósito, y da precisión y recall por tipo de relación. La CI falla si baja un número.</p>
<p><strong>Para qué sirve.</strong> Para saber cuánto confiar en el grafo en tu stack, con números en vez de promesas. La tabla está en el <a href="https://github.com/NicoCroce/FlowBrain/blob/main/README.es.md#qué-tan-exacto-es-medido">README</a>, tal cual, y lo que está bajo tiene su causa escrita.</p>
<p>El banco además encontró rutas que faltaban (el prefijo de <code>include_router</code> de FastAPI y <code>register_blueprint</code> de Flask, grupos anidados de gin, <code>net/http</code> puro de Go, los <code>urls.py</code> de Django con <code>include</code>, los routers anidados de tRPC) y relaciones inventadas: un <code>middleware.ts</code> que no es de Next ya no envuelve todo, <code>this.service.get(...)</code> dentro de un handler ya no es una ruta, un <code>Depends(...)</code> de FastAPI que solo provee no es una envoltura, las columnas de una escritura son las que asigna (no las del <code>WHERE</code>) y dos controladores de Laravel con el mismo nombre se distinguen por su namespace.</p>`,
        },
        figs: [],
      },
      {
        id: 'coverage-confidence',
        title: { en: 'Coverage and confidence, apart', es: 'Cobertura y confianza, por separado' },
        body: {
          en: `<p><strong>What it does.</strong> Next to the score (how much was read and linked), <code>fidelidad</code>, <code>coverage</code>, the MCP and the viewer show the confidence: how sure what was linked is, by where each relation comes from (parser, profile, extractor, text patterns, inferred).</p>
<p><strong>What it is for.</strong> A file at 100 linked by text patterns is not as sure as one at 100 read by the parser: now you see both numbers.</p>
<p><strong>How to use it.</strong> Open Fidelity; the second number is the confidence.</p>`,
          es: `<p><strong>Qué hace.</strong> Al lado del puntaje (cuánto se leyó y unió), <code>fidelidad</code>, <code>coverage</code>, el MCP y el visor muestran la confianza: qué tan seguro es lo unido según de dónde sale cada relación (parser, perfil, extractor, patrones de texto, inferido).</p>
<p><strong>Para qué sirve.</strong> Un archivo en 100 unido por patrones de texto no es tan seguro como uno en 100 leído por el parser: ahora ves los dos números.</p>
<p><strong>Cómo se usa.</strong> Abrí Fidelidad; el segundo número es la confianza.</p>`,
        },
        figs: [
          fig('120-fidelity-coverage-confidence.webp', ['Top of the Fidelity screen: 77.3 average score (coverage) of what was measured, 83 confidence of what is linked by origin, 24 files measured, 16 at 100, 8 with something to complete, 14 of uncertain fidelity', 'Fidelity in the sample project: 77.3 of coverage and, next to it, 83 of confidence.'], ['Parte de arriba de la pantalla Fidelidad: 77,3 de puntaje promedio (cobertura) de lo medido, 83 de confianza de lo unido por origen, 24 archivos medidos, 16 en 100, 8 con algo para completar, 14 de fidelidad incierta', 'Fidelidad en el proyecto de ejemplo: 77,3 de cobertura y, al lado, 83 de confianza.'], true),
        ],
      },
      {
        id: 'status-truth',
        title: { en: 'status tells the truth, and the index doesn’t break', es: 'status dice la verdad, y el índice no se rompe' },
        body: {
          en: `<ul>
<li><b>Status.</b> If the last <code>compile</code> failed or wasn’t run, <code>status</code> says so and <code>sync</code> recompiles; <code>sync</code> exits with an error if compiling fails.</li>
<li><b>Safe writes.</b> Every JSON is written atomically, <code>sync</code> takes a lock on the brain and each JSON carries its format version: an index from a newer FlowBrain isn’t overwritten without <code>--force</code>, and a broken or newer <code>graph.json</code> gives a clear error.</li>
<li><b>What the framework invokes no longer looks safe.</b> <code>quien_llama</code> warns when nobody in the code calls a method and it serves no entry (a listener, a subscriber, a handler, a command), and <code>riesgo</code> is never «low» because of that.</li>
<li><b>A table’s funnels.</b> The trace of a table names the methods (a permission check, a generic <code>save</code>) through which many endpoints reach it, with how many. The chain stays whole.</li>
<li><b>Large projects.</b> <code>features.json</code> stores once what many endpoints share (a 152 MB case goes down to 1.6 MB); chains of thousands of methods no longer overflow the stack; with several brains, each query stops redoing the crossings.</li>
<li><b>Secrets.</b> URLs are saved without user, password or query string, and before writing the index or <code>flowbrain.html</code> obvious secrets (AWS keys, GitHub, Slack and Stripe tokens, JWTs, private keys, connection strings) are covered, with a notice that says where and what kind, without showing them.</li>
<li><b><code>flowbrain uninstall</code></b> removes what <code>install</code> put in <code>~/.claude</code>, and <code>install --no-hooks</code> doesn’t put it. The «test» request to the agent can only write test files, each run has a deadline and a batch can have a spending cap (<code>FLOWBRAIN_AGENTE_TIMEOUT_MS</code>, <code>FLOWBRAIN_AGENTE_TOPE_USD</code>).</li>
</ul>`,
          es: `<ul>
<li><b>Estado.</b> Si el último <code>compile</code> falló o no se corrió, <code>status</code> lo dice y <code>sync</code> recompila; <code>sync</code> sale con error si el compile falla.</li>
<li><b>Escrituras seguras.</b> Todos los JSON se escriben de forma atómica, <code>sync</code> toma un candado del cerebro y cada JSON lleva su versión de formato: un índice de un FlowBrain más nuevo no se pisa sin <code>--force</code>, y un <code>graph.json</code> roto o más nuevo da un error claro.</li>
<li><b>Lo que invoca el framework ya no parece seguro.</b> <code>quien_llama</code> avisa cuando nadie del código llama a un método y no atiende ninguna entrada (un listener, un subscriber, un handler, un comando), y <code>riesgo</code> nunca queda en «bajo» por eso.</li>
<li><b>Los embudos de una tabla.</b> La trazabilidad de una tabla nombra los métodos (un chequeo de permisos, un <code>save</code> genérico) por los que muchos endpoints llegan a ella, con cuántos. La cadena sigue entera.</li>
<li><b>Proyectos grandes.</b> <code>features.json</code> guarda una vez lo que comparten muchos endpoints (un caso de 152 MB pasa a 1,6 MB); las cadenas de miles de métodos ya no desbordan la pila; con varios cerebros, cada consulta deja de rehacer los cruces.</li>
<li><b>Secretos.</b> Las URLs se guardan sin usuario, clave ni query string, y antes de escribir el índice o <code>flowbrain.html</code> se tapan los secretos evidentes (claves de AWS, tokens de GitHub, Slack y Stripe, JWT, claves privadas, cadenas de conexión), con un aviso que dice dónde y de qué tipo, sin mostrarlos.</li>
<li><b><code>flowbrain uninstall</code></b> quita lo que <code>install</code> puso en <code>~/.claude</code>, e <code>install --no-hooks</code> no lo pone. El pedido «test» al agente solo puede escribir archivos de test, cada corrida tiene un plazo y un lote puede llevar tope de gasto (<code>FLOWBRAIN_AGENTE_TIMEOUT_MS</code>, <code>FLOWBRAIN_AGENTE_TOPE_USD</code>).</li>
</ul>`,
        },
        figs: [],
      },
    ],
  },
  {
    v: '0.11.0', date: '2026-11-30', tag: true,
    summary: {
      en: 'Python, Go, Java, Kotlin, C# and Ruby are read without writing an extractor, the common frameworks of each are recognized by themselves, and what is particular to each repo is declared in a <b>project profile</b>: rules, not programs, checked on every indexing.',
      es: 'Python, Go, Java, Kotlin, C# y Ruby se leen sin escribir un extractor, los frameworks comunes de cada uno se reconocen solos, y lo propio de cada repo se declara en un <b>perfil del proyecto</b>: reglas, no programas, que se comprueban en cada indexado.',
    },
    note: {
      en: '<b>Incompatible with 0.10 indexes.</b> Projects already indexed are reindexed by themselves (<code>flowbrain status</code> marks them and <code>sync</code> reindexes them). The package weighs more: the six grammars add 13.9 MB uncompressed (1 MB compressed); a project loads only those of its languages.',
      es: '<b>Incompatible con los índices de la 0.10.</b> Los proyectos ya indexados se reindexan solos (<code>flowbrain status</code> los marca y <code>sync</code> los reindexa). El paquete pesa más: las seis gramáticas suman 13,9 MB sin comprimir (1 MB comprimidas); un proyecto solo carga las de sus lenguajes.',
    },
    features: [
      {
        id: 'six-languages',
        title: { en: 'Six more languages, without an extractor', es: 'Seis lenguajes más, sin extractor' },
        body: {
          en: `<p><strong>What it does.</strong> A syntactic base (tree-sitter grammars in WASM, each loaded only if the repo has that language) gives classes, methods and functions in Python, Go, Java, Kotlin, C# and Ruby, and the calls between them resolved by imports and declared types; what can’t be resolved stays as a reported gap, never as an invented relation. The error path (<code>except</code>, <code>catch</code>, <code>rescue</code>, <code>if err != nil</code>) is read from the tree. Recognized by themselves: endpoints of FastAPI, Flask, Spring, ASP.NET (attributes and minimal APIs), chi, gin, echo, fiber and Rails (<code>routes.rb</code> with <code>resources</code>); entries of Celery, Spring’s <code>@RabbitListener</code>, <code>@KafkaListener</code> and <code>@Scheduled</code>, and Rails jobs.</p>
<p><strong>What it is for.</strong> Until 0.10 those languages only existed if a model wrote an extractor. Now a back end in any of them has its walks from the first index.</p>
<p><strong>How to use it.</strong> Nothing to do: index the project.</p>`,
          es: `<p><strong>Qué hace.</strong> Una base sintáctica (gramáticas tree-sitter en WASM, cada una cargada solo si el repo tiene ese lenguaje) da clases, métodos y funciones en Python, Go, Java, Kotlin, C# y Ruby, y las llamadas entre ellos resueltas por imports y tipos declarados; lo que no se puede resolver queda avisado como hueco, nunca como una relación inventada. El camino de error (<code>except</code>, <code>catch</code>, <code>rescue</code>, <code>if err != nil</code>) se lee del árbol. Se reconocen solos: endpoints de FastAPI, Flask, Spring, ASP.NET (atributos y minimal APIs), chi, gin, echo, fiber y Rails (<code>routes.rb</code> con <code>resources</code>); entradas de Celery, <code>@RabbitListener</code>, <code>@KafkaListener</code> y <code>@Scheduled</code> de Spring y jobs de Rails.</p>
<p><strong>Para qué sirve.</strong> Hasta la 0.10 esos lenguajes solo existían si un modelo escribía un extractor. Ahora un back en cualquiera de ellos tiene sus recorridos desde el primer indexado.</p>
<p><strong>Cómo se usa.</strong> No hay que hacer nada: indexá el proyecto.</p>`,
        },
        figs: [],
      },
      {
        id: 'project-profile',
        title: { en: 'The project profile', es: 'El perfil del proyecto' },
        body: {
          en: `<p><strong>What it does.</strong> What is particular to each repo (which call reads or writes a table, how a message reaches its handler, what a container registers, what an entry point is, which layer each folder is) is declared in <code>.flowbrain/&lt;brain&gt;/profiles/&lt;repo&gt;.yaml</code> as rules, not programs, in any language. What it adds comes with origin <code>perfil</code> and the rule’s name, in the walk, fidelity and the MCP; declared layers replace the ones deduced by name. Each rule is checked on every indexing: <code>flowbrain profile</code> says what each rule found, with evidence, and which match nothing or contradict the code. <code>status</code>, <code>coverage</code> and the MCP warn when the profile went stale (rules that stopped matching, new dependencies, code nothing covers, falling coverage) and what has to be studied again; it is never rewritten by itself.</p>
<p><strong>What it is for.</strong> A rule can be read in a diff and runs nothing; an extractor is a program. Extractors keep working for what a rule can’t say, and the guide explains how to move an existing one to rules.</p>
<p><strong>How to use it.</strong> <code>/flowbrain-study</code> writes the profile; <code>flowbrain profile check &lt;file&gt;</code> validates the format and <code>flowbrain profile</code> reports each rule.</p>`,
          es: `<p><strong>Qué hace.</strong> Lo que es propio de cada repo (qué llamada lee o escribe una tabla, cómo llega un mensaje a su handler, qué registra un contenedor, qué es un punto de entrada, en qué capa está cada carpeta) se declara en <code>.flowbrain/&lt;cerebro&gt;/profiles/&lt;repo&gt;.yaml</code> como reglas, no como programas, en cualquier lenguaje. Lo que suma sale con origen <code>perfil</code> y el nombre de la regla, en el recorrido, la fidelidad y el MCP; las capas declaradas reemplazan a las deducidas por nombre. Cada regla se comprueba en cada indexado: <code>flowbrain profile</code> dice qué encontró cada regla, con evidencia, y cuáles no coinciden con nada o contradicen al código. <code>status</code>, <code>coverage</code> y el MCP avisan cuando el perfil quedó viejo (reglas que dejaron de coincidir, dependencias nuevas, código que nada cubre, cobertura que cae) y qué hay que volver a estudiar; nunca se reescribe solo.</p>
<p><strong>Para qué sirve.</strong> Una regla se lee en un diff y no ejecuta nada; un extractor es un programa. Los extractores siguen funcionando para lo que una regla no puede decir, y la guía explica cómo pasar uno existente a reglas.</p>
<p><strong>Cómo se usa.</strong> <code>/flowbrain-study</code> escribe el perfil; <code>flowbrain profile check &lt;archivo&gt;</code> valida el formato y <code>flowbrain profile</code> informa cada regla.</p>`,
        },
        terms: [
          { title: { en: 'flowbrain profile', es: 'flowbrain profile' }, lines: { en: PROFILE, es: PROFILE } },
        ],
        figs: [],
      },
      {
        id: 'check-routes',
        title: { en: 'Compare the graph with the framework’s route list', es: 'Comparar el grafo con la lista de rutas del framework' },
        body: {
          en: `<p><strong>What it does.</strong> <code>flowbrain check --routes &lt;file&gt;</code> reads the framework’s own route list (<code>debug:router</code>, <code>route:list</code>, <code>rails routes</code>, Nest’s startup log or one <code>METHOD /route</code> per line) and says which routes are missing from the graph, which are extra and which match if a prefix is ignored, with recall and precision.</p>
<p><strong>What it is for.</strong> It is the cheapest outside truth for knowing whether the index found every endpoint.</p>`,
          es: `<p><strong>Qué hace.</strong> <code>flowbrain check --routes &lt;archivo&gt;</code> lee la lista de rutas del propio framework (<code>debug:router</code>, <code>route:list</code>, <code>rails routes</code>, el log de arranque de Nest o un <code>MÉTODO /ruta</code> por línea) y dice qué rutas faltan en el grafo, cuáles sobran y cuáles coinciden si se ignora un prefijo, con recall y precisión.</p>
<p><strong>Para qué sirve.</strong> Es la verdad externa más barata para saber si el índice encontró todos los endpoints.</p>`,
        },
        terms: [
          { title: { en: 'flowbrain check --routes', es: 'flowbrain check --routes' }, lines: { en: ROUTES_EN, es: ROUTES_ES } },
        ],
        figs: [],
      },
      {
        id: 'more-entries',
        title: { en: 'Guards and entries that were lost, and safer extractors', es: 'Guardas y entradas que se perdían, y extractores más seguros' },
        body: {
          en: `<ul>
<li><b>Guards.</b> Middleware of a Go group written with a closure (chi, gin, echo), middleware declared in a Laravel controller’s constructor and Django REST Framework’s default permissions.</li>
<li><b>PHP.</b> Console commands, Messenger handlers, queued jobs and event listeners are entry points with a walk.</li>
<li><b>Extractors on macOS</b> run without network, without reading the home, credentials or <code>.env</code>, writing only to their own temp folder. What they declare about screens, navigations, events and effects is checked against the cited line.</li>
</ul>`,
          es: `<ul>
<li><b>Guardas.</b> Middleware de un grupo de Go escrito con closure (chi, gin, echo), middleware declarado en el constructor de un controlador de Laravel y permisos por defecto de Django REST Framework.</li>
<li><b>PHP.</b> Comandos de consola, handlers de Messenger, jobs en cola y listeners de eventos son puntos de entrada con recorrido.</li>
<li><b>Extractores en macOS</b> corren sin red, sin leer el home, credenciales ni <code>.env</code>, escribiendo solo en un temporal propio. Lo que declaran sobre pantallas, navegaciones, eventos y efectos se valida contra la línea citada.</li>
</ul>`,
        },
        figs: [],
      },
    ],
  },
  {
    v: '0.10.0', date: '2026-11-30', tag: true,
    summary: {
      en: '«Level» meant three things; now there are two, with different names: the <b>layer</b> of a piece (entry, logic, domain, data, interface) and its <b>depth</b> (how many hops it is from what you asked about). The diagram filters by layer, and «if this changes, what breaks» gives the same answer in the viewer and over MCP.',
      es: '«Nivel» eran tres cosas; ahora son dos, con nombres distintos: la <b>capa</b> de una pieza (entrada, lógica, dominio, datos, interfaz) y su <b>profundidad</b> (a cuántos saltos está de lo que preguntaste). El diagrama filtra por capa, y «si cambia esto, qué se rompe» da la misma respuesta en el visor y por MCP.',
    },
    note: {
      en: '<b>Incompatible with 0.9 indexes and some answers.</b> Projects already indexed are reindexed by themselves. In MCP answers, <code>nivel</code> is gone from <code>recorrido</code>, <code>trazabilidad</code>, <code>quien_llama</code>, <code>impacto</code>, <code>trazar</code> and <code>recorrer_grafo</code>: <code>capa</code> and <code>profundidad</code> take its place. In <code>trazabilidad</code>, what used to be <code>capa</code> (what the piece is: feature, endpoint, table…) is now <code>pieza</code>. <code>riesgo.nivel</code> (low, medium, high) doesn’t change.',
      es: '<b>Incompatible con los índices y algunas respuestas de la 0.9.</b> Los proyectos ya indexados se reindexan solos. En las respuestas del MCP, <code>nivel</code> deja de existir en <code>recorrido</code>, <code>trazabilidad</code>, <code>quien_llama</code>, <code>impacto</code>, <code>trazar</code> y <code>recorrer_grafo</code>: en su lugar van <code>capa</code> y <code>profundidad</code>. En <code>trazabilidad</code>, lo que antes era <code>capa</code> (qué es la pieza: funcionalidad, endpoint, tabla…) ahora es <code>pieza</code>. <code>riesgo.nivel</code> (bajo, medio, alto) no cambia.',
    },
    features: [
      {
        id: 'layer-depth',
        title: { en: 'Layer and depth', es: 'Capa y profundidad' },
        body: {
          en: `<p><strong>What it does.</strong> <code>capa</code> is the architecture layer of a piece of code: entry (controllers, routes), logic (services, use cases), domain (entities, types), data (repositories, clients, adapters), interface (components), or «no layer» when it can’t be known, shown and counted in Fidelity instead of forced into another. <code>profundidad</code> is how many hops a piece is from what you asked about, the fewest: the same in <code>recorrido</code>, <code>trazabilidad</code>, <code>quien_llama</code>, <code>impacto</code> and the viewer. Every answer counts its pieces by layer and by depth in <code>resumen</code>. For now the layer comes from the naming convention (the file’s suffix and folder), from a single place, so the project profile can declare it later without changing anything else.</p>
<p><strong>What it is for.</strong> Depth no longer depends on the order the calls are written in: before, the same method came out at level 1 or 3 depending on which line went first. In three real backs, between 12 and 18 % of the methods of each walk change number.</p>
<p><strong>How to use it.</strong> In the «Diagram (2D)», each box shows its depth (↓2 going down from the start, ↑3 going up), and its card says layer and depth in words.</p>`,
          es: `<p><strong>Qué hace.</strong> <code>capa</code> es la capa de arquitectura de una pieza de código: entrada (controladores, rutas), lógica (servicios, casos de uso), dominio (entidades, tipos), datos (repositorios, clientes, adaptadores), interfaz (componentes) o «sin capa» cuando no se puede saber, a la vista y contada en Fidelidad en vez de metida en otra. <code>profundidad</code> es a cuántos saltos está una pieza de lo que preguntaste, la menor cantidad: la misma en <code>recorrido</code>, <code>trazabilidad</code>, <code>quien_llama</code>, <code>impacto</code> y el visor. Cada respuesta cuenta sus piezas por capa y por profundidad en <code>resumen</code>. Por ahora la capa sale de la convención de nombres (sufijo y carpeta del archivo), desde un solo lugar, así el perfil del proyecto puede declararla después sin cambiar nada más.</p>
<p><strong>Para qué sirve.</strong> La profundidad ya no depende del orden en que están escritas las llamadas: antes el mismo método salía en nivel 1 o 3 según qué línea iba primero. En tres backs reales cambian de número entre el 12 y el 18 % de los métodos de cada recorrido.</p>
<p><strong>Cómo se usa.</strong> En el «Diagrama (2D)», cada caja muestra su profundidad (↓2 bajando desde el inicio, ↑3 subiendo), y su ficha dice capa y profundidad en palabras.</p>`,
        },
        figs: [
          fig('100-trace-layers-depth.webp', ['Trace diagram of Refunds and cancellations with columns by layer (Method · Entry, Method · Logic, Method · Data), each box with its depth (↓2, ↓3, ↓5), the Layers filter with Entry 3, Logic 6 and Data 1, and the card of ReembolsarPago.execute: Layer and depth, Logic (services, use cases, handlers), Depth 5 below the start (fewest hops)', 'Columns by layer, each box with its depth, and the card of <code>ReembolsarPago.execute</code>: «Logic», «Depth 5 below the start».'], ['Diagrama de la traza de Reembolsos y cancelaciones con columnas por capa (Método · Entrada, Método · Lógica, Método · Datos), cada caja con su profundidad (↓2, ↓3, ↓5), el filtro Capas con Entrada 3, Lógica 6 y Datos 1, y la ficha de ReembolsarPago.execute: Capa y profundidad, Lógica (servicios, casos de uso, handlers), profundidad 5 debajo del inicio (la menor cantidad de saltos)', 'Columnas por capa, cada caja con su profundidad, y la ficha de <code>ReembolsarPago.execute</code>: capa «Lógica» y profundidad 5 desde el inicio.'], true),
        ],
      },
      {
        id: 'layers-filter',
        title: { en: 'In the diagram, the filter is by layer', es: 'En el diagrama, el filtro es por capa' },
        body: {
          en: `<p><strong>What it does.</strong> «Layers» turns controllers, services, repositories… on and off, each with how many methods it has. What you turn off goes away and its relations don’t: the dotted arrow says which methods it passes through. Columns go in layer order (interface → entry → logic → domain → data) and, inside each one, in the order of their calls; a method without a layer goes next to its caller’s layer, with a dotted border. «In the brains (3D)» follows the same filter and says which layers are hidden.</p>
<p><strong>What it is for.</strong> To look at a chain by architecture (only the entry and the data, say) instead of by a call number that changed with the order of the code.</p>
<p><strong>How to use it.</strong> Trace a piece, pick «Diagram (2D)» and click the layers. «Show all» turns them back on.</p>`,
          es: `<p><strong>Qué hace.</strong> «Capas» prende y apaga controladores, servicios, repositorios…, cada uno con cuántos métodos tiene. Lo que se apaga se va y sus relaciones no: la flecha punteada dice por qué métodos pasa. Las columnas van en el orden de las capas (interfaz → entrada → lógica → dominio → datos) y, dentro de cada una, en el orden de sus llamadas; un método sin capa va al lado de la capa de quien lo llama, con borde punteado. «En los cerebros (3D)» sigue el mismo filtro y avisa qué capas están ocultas.</p>
<p><strong>Para qué sirve.</strong> Para mirar una cadena por arquitectura (solo la entrada y los datos, por ejemplo) en vez de por un número de llamada que cambiaba con el orden del código.</p>
<p><strong>Cómo se usa.</strong> Trazá una pieza, elegí «Diagrama (2D)» y tocá las capas. «Ver todas» las vuelve a prender.</p>`,
        },
        figs: [],
      },
      {
        id: 'same-impact',
        title: { en: '«If this changes, what breaks» is the same in the viewer and over MCP', es: '«Si cambia esto, qué se rompe» es igual en el visor y por MCP' },
        body: {
          en: `<p><strong>What it does.</strong> <code>impacto</code> of a method or a class is no longer only who calls it: also who uses its types or constants and, from the endpoints it serves or wraps and the features that own its code, the impact on the product, each piece with its depth and its layer. It is the same implementation as the viewer’s Impact view. <code>quien_llama</code> is still only the calls, line by line, now each once and at its smallest depth. In the viewer, the feature that owns a file by its folder now counts (before, only if it named the exact file), also with several brains.</p>
<p><strong>What it is for.</strong> The agent and you get the same answer to the same question.</p>`,
          es: `<p><strong>Qué hace.</strong> <code>impacto</code> de un método o una clase ya no es solo quién lo llama: también quién usa sus tipos o constantes y, desde los endpoints que atiende o envuelve y las funcionalidades dueñas de su código, el impacto en el producto, cada pieza con su profundidad y su capa. Es la misma implementación que la vista Impacto del visor. <code>quien_llama</code> sigue siendo solo las llamadas, línea por línea, ahora cada una una vez y en su profundidad mínima. En el visor, la funcionalidad dueña de un archivo por su carpeta ahora cuenta (antes solo si nombraba el archivo exacto), también con varios cerebros.</p>
<p><strong>Para qué sirve.</strong> El agente y vos reciben la misma respuesta a la misma pregunta.</p>`,
        },
        figs: [],
      },
    ],
  },
  {
    v: '0.9.0', date: '2026-11-30', tag: true,
    summary: {
      en: 'The index reads much more TypeScript and JavaScript code by itself: handlers written in place, route prefixes, monorepos, CommonJS, the common ORMs with their columns, and queues, events and commands as entry points. And what it couldn’t read, it says, file by file.',
      es: 'El índice lee solo mucho más código TypeScript y JavaScript: handlers escritos en el lugar, prefijos de rutas, monorepos, CommonJS, los ORMs comunes con sus columnas, y colas, eventos y comandos como puntos de entrada. Y lo que no pudo leer lo dice, archivo por archivo.',
    },
    note: {
      en: '<b>Incompatible with 0.8 indexes.</b> Projects already indexed are reindexed by themselves (<code>flowbrain status</code> marks them and <code>sync</code> reindexes them). Endpoint routes that used to come out without their prefix may change: a curated relation that names the old route has to be fixed.',
      es: '<b>Incompatible con los índices de la 0.8.</b> Los proyectos ya indexados se reindexan solos (<code>flowbrain status</code> los marca y <code>sync</code> los reindexa). Pueden cambiar rutas de endpoints que antes salían sin su prefijo: una relación curada que nombre la ruta vieja hay que corregirla.',
    },
    features: [
      {
        id: 'routes',
        title: { en: 'Routes with their prefix, and handlers written in place', es: 'Rutas con su prefijo, y handlers escritos en el lugar' },
        body: {
          en: `<p><strong>What it does.</strong> <code>app.use("/api/users", router)</code> and nested routers, <code>fastify.register(plugin, { prefix })</code>, Koa’s <code>app.use(router.routes())</code>, Hono’s <code>app.route("/x", sub)</code> and <code>basePath</code> are composed in a chain, also through functions that receive or return the router. In NestJS, <code>setGlobalPrefix</code> (with its exclusions), URI versioning, <code>RouterModule</code>, <code>@Controller({ path, version })</code>, constants, route arrays and <code>@All</code> are applied. And <code>router.get("/x", (req, res) => …)</code> (Express, Fastify, Koa, Hono), which created the endpoint with no step at all, is now a symbol (<code>GET /x</code>) with what its body calls, also when wrapped in <code>asyncHandler(…)</code>.</p>
<p><strong>What it is for.</strong> The route in the graph is the one the client calls, so the front end’s calls find their endpoint, and an endpoint written inline has its walk like any other.</p>
<p><strong>How to use it.</strong> Nothing to do. A route or prefix that can’t be read, or a router nobody mounts, is reported in the file.</p>`,
          es: `<p><strong>Qué hace.</strong> <code>app.use("/api/users", router)</code> y los routers anidados, <code>fastify.register(plugin, { prefix })</code>, <code>app.use(router.routes())</code> de Koa, <code>app.route("/x", sub)</code> y <code>basePath</code> de Hono se componen en cadena, también a través de funciones que reciben o devuelven el router. En NestJS se aplican <code>setGlobalPrefix</code> (con sus exclusiones), la versión por URI, <code>RouterModule</code>, <code>@Controller({ path, version })</code>, constantes, arreglos de rutas y <code>@All</code>. Y <code>router.get("/x", (req, res) => …)</code> (Express, Fastify, Koa, Hono), que creaba el endpoint sin ningún paso, ahora es un símbolo (<code>GET /x</code>) con lo que llama su cuerpo, también envuelto en <code>asyncHandler(…)</code>.</p>
<p><strong>Para qué sirve.</strong> La ruta del grafo es la que llama el cliente, así las llamadas del front encuentran su endpoint, y un endpoint escrito en el lugar tiene su recorrido como cualquier otro.</p>
<p><strong>Cómo se usa.</strong> No hay que hacer nada. Una ruta o un prefijo que no se puede leer, o un router que nadie monta, queda avisado en el archivo.</p>`,
        },
        figs: [],
      },
      {
        id: 'orms',
        title: { en: 'Data access in the common ORMs, with columns', es: 'Accesos a datos de los ORMs comunes, con columnas' },
        body: {
          en: `<p><strong>What it does.</strong> Besides Prisma and Kysely: TypeORM (<code>Repository&lt;X&gt;</code>, <code>@InjectRepository</code>, <code>manager.find(X, …)</code>, query builder), Sequelize, Mongoose, MongoDB’s native driver (<code>db.collection("x")</code>), Drizzle, Knex and hand-written SQL (<code>pool.query("SELECT …")</code>, <code>sql\`…\`</code>, <code>$queryRaw</code>). Each access says the columns the code names (<code>where</code>, <code>select</code>, <code>data</code>, <code>set</code>, <code>values</code>, the SQL’s).</p>
<p><strong>What it is for.</strong> The chain of an endpoint reaches its tables without writing an extractor, and you know which columns it touches.</p>`,
          es: `<p><strong>Qué hace.</strong> Además de Prisma y Kysely: TypeORM (<code>Repository&lt;X&gt;</code>, <code>@InjectRepository</code>, <code>manager.find(X, …)</code>, query builder), Sequelize, Mongoose, el driver nativo de MongoDB (<code>db.collection("x")</code>), Drizzle, Knex y el SQL escrito a mano (<code>pool.query("SELECT …")</code>, <code>sql\`…\`</code>, <code>$queryRaw</code>). Cada acceso dice las columnas que nombra el código (<code>where</code>, <code>select</code>, <code>data</code>, <code>set</code>, <code>values</code>, las del SQL).</p>
<p><strong>Para qué sirve.</strong> La cadena de un endpoint llega a sus tablas sin escribir un extractor, y sabés qué columnas toca.</p>`,
        },
        figs: [],
      },
      {
        id: 'entry-points',
        title: { en: 'Queues, events and commands are entry points', es: 'Colas, eventos y comandos son puntos de entrada' },
        body: {
          en: `<p><strong>What it does.</strong> A queue consumer (Bull, BullMQ, SQS, RabbitMQ, Kafka), an event or message (<code>@EventPattern</code>, <code>@MessagePattern</code>, <code>@OnEvent</code>, <code>@SubscribeMessage</code>, TypeORM subscribers) and a console command (nest-commander, nestjs-console, commander, yargs) are <code>COLA</code>, <code>EVENTO</code> and <code>COMANDO</code> endpoints: they are walked like an HTTP one even if nobody in the repo publishes the message, and <code>deriva</code> doesn’t count them as uncalled.</p>
<p><strong>What it is for.</strong> What a job or a listener touches shows up in the impact of a table, like an HTTP endpoint.</p>`,
          es: `<p><strong>Qué hace.</strong> Un consumidor de una cola (Bull, BullMQ, SQS, RabbitMQ, Kafka), un evento o mensaje (<code>@EventPattern</code>, <code>@MessagePattern</code>, <code>@OnEvent</code>, <code>@SubscribeMessage</code>, subscribers de TypeORM) y un comando de consola (nest-commander, nestjs-console, commander, yargs) son endpoints <code>COLA</code>, <code>EVENTO</code> y <code>COMANDO</code>: se recorren como uno HTTP aunque nadie del repo publique el mensaje, y <code>deriva</code> no los cuenta como sin llamadas.</p>
<p><strong>Para qué sirve.</strong> Lo que toca un job o un listener aparece en el impacto de una tabla, como un endpoint HTTP.</p>`,
        },
        figs: [],
      },
      {
        id: 'more-ts',
        title: { en: 'More TypeScript and JavaScript read right', es: 'Más TypeScript y JavaScript bien leído' },
        body: {
          en: `<ul>
<li><b>Monorepos.</b> An import from another workspace package (<code>@company/shared</code>, also with subpaths) goes to its source even if its <code>package.json</code> points to <code>dist/</code>, and <code>paths</code> aliases are looked up in the closest tsconfig upwards, as <code>tsc</code> does (in a JavaScript project, <code>jsconfig.json</code>).</li>
<li><b><code>await</code>, <code>.then</code>, <code>.map</code>, <code>for … of</code> and <code>Promise.all</code></b> no longer lose the call: the index brings minimal types for <code>Promise</code>, <code>Array</code>, <code>Map</code> and <code>Set</code>.</li>
<li><b>Inheritance and injection without invented steps.</b> A call on a field typed with a base class or an interface with several implementations goes to what is built or injected (<code>new X()</code>, <code>@Inject(TOKEN)</code>, <code>useClass</code>, <code>useFactory</code>); with a single production implementation, to that one; otherwise it stays as an unresolved dispatch, with a notice.</li>
<li><b>CommonJS.</b> <code>require(…)</code>, <code>exports.x = …</code> and <code>module.exports = { … }</code> are read like their ESM equivalents.</li>
<li><b>Guards confirmed by the code.</b> In NestJS, <code>@Public()</code> only removes a guard if that guard’s code reads the mark; a <code>currentUser</code> counts as a guard only if it rejects the request; express-jwt’s <code>.unless({ path })</code> leaves those routes out.</li>
<li><b>What couldn’t be read is said, file by file.</b> A file with a syntax error, an import of the repo that doesn’t resolve and a route that can’t be evaluated go to <code>coverage</code> (with their line) and to the file’s fidelity, with the new signal «File read».</li>
</ul>`,
          es: `<ul>
<li><b>Monorepos.</b> Un import de otro paquete del workspace (<code>@empresa/compartido</code>, también con subrutas) va a su fuente aunque el <code>package.json</code> apunte a <code>dist/</code>, y los alias de <code>paths</code> se buscan en el tsconfig más cercano hacia arriba, como hace <code>tsc</code> (en un proyecto JavaScript, el <code>jsconfig.json</code>).</li>
<li><b><code>await</code>, <code>.then</code>, <code>.map</code>, <code>for … of</code> y <code>Promise.all</code></b> ya no pierden la llamada: el índice trae tipos mínimos de <code>Promise</code>, <code>Array</code>, <code>Map</code> y <code>Set</code>.</li>
<li><b>Herencia e inyección sin pasos inventados.</b> Una llamada sobre un campo tipado con una clase base o una interfaz de varias implementaciones va a lo que se construye o se inyecta (<code>new X()</code>, <code>@Inject(TOKEN)</code>, <code>useClass</code>, <code>useFactory</code>); si hay una sola implementación de producción, a esa; si no, queda como despacho sin resolver, con aviso.</li>
<li><b>CommonJS.</b> <code>require(…)</code>, <code>exports.x = …</code> y <code>module.exports = { … }</code> se leen como sus equivalentes ESM.</li>
<li><b>Guardas confirmadas por el código.</b> En NestJS, <code>@Public()</code> solo saca un guard si el código de ese guard lee la marca; un <code>currentUser</code> cuenta como guarda solo si rechaza el pedido; <code>.unless({ path })</code> de express-jwt deja afuera esas rutas.</li>
<li><b>Lo que no se pudo leer se dice, archivo por archivo.</b> Un archivo con error de sintaxis, un import del repo que no resuelve y una ruta que no se puede evaluar quedan en <code>coverage</code> (con su línea) y en la fidelidad del archivo, con la señal nueva «Lectura del archivo».</li>
</ul>`,
        },
        figs: [],
      },
    ],
  },
  {
    v: '0.8.0', date: '2026-11-30', tag: true,
    summary: {
      en: 'Nothing gets cut anymore: walks go end to end and MCP answers arrive in pages instead of being trimmed. The trace shows what runs before an endpoint (its wrapping) and what runs only when something fails, and what an extractor declares is marked as such and runs only after you approve it.',
      es: 'Ya no se recorta nada: los recorridos van de punta a punta y las respuestas del MCP llegan por páginas en vez de cortarse. La traza muestra lo que corre antes de un endpoint (su envoltura) y lo que corre solo cuando algo falla, y lo que declara un extractor se marca como tal y corre solo cuando lo aprobás.',
    },
    note: {
      en: '<b>Incompatible with 0.7 indexes and answers.</b> Projects already indexed are reindexed by themselves (<code>flowbrain status</code> marks them and <code>sync</code> reindexes them). An index made by 0.8 can’t be read by 0.7: in a team with <code>.flowbrain/</code> in the repo, update together.',
      es: '<b>Incompatible con los índices y las respuestas de la 0.7.</b> Los proyectos ya indexados se reindexan solos (<code>flowbrain status</code> los marca y <code>sync</code> los reindexa). Un índice hecho por la 0.8 no lo lee la 0.7: en un equipo con <code>.flowbrain/</code> versionado, conviene que todos actualicen juntos.',
    },
    features: [
      {
        id: 'no-caps',
        title: { en: 'FlowBrain no longer trims what it understands', es: 'FlowBrain ya no recorta lo que entiende del proyecto' },
        body: {
          en: `<p><strong>What it does.</strong> Walks had caps since the first version: 25 steps and 6 levels in the cards (where the «Diagram (2D)», the 3D view and <code>trazabilidad</code> come from), 200 steps for the agent, 300 in screens, 60 between brains, and every MCP answer was trimmed to about 2,000 tokens by default. Now walks go whole, end to end, and the last caps that cut without warning (when compiling, in impact between brains, in screens, in nested HTTP wrappers) are gone. A test fails if a new cap shows up without a notice.</p>
<p><strong>What it is for.</strong> In a real back end, an endpoint with nested use cases lost 13 methods and a table; two backs lost 49 and 60 endpoint→table relations when compiling. Now the chain is the whole chain, and indexing takes no longer.</p>
<p><strong>How to use it.</strong> Nothing to do: reindex and the chains are complete.</p>`,
          es: `<p><strong>Qué hace.</strong> Los recorridos tenían topes desde la primera versión: 25 pasos y 6 niveles en las fichas (de ahí salen el «Diagrama (2D)», el 3D y <code>trazabilidad</code>), 200 pasos para el agente, 300 en las pantallas, 60 entre cerebros, y cada respuesta del MCP se recortaba por defecto a unos 2000 tokens. Ahora los recorridos van enteros, de punta a punta, y se sacaron los últimos topes que cortaban sin avisar (al compilar, en el impacto entre cerebros, en las pantallas, en las envolturas HTTP anidadas). Un test falla si aparece un tope nuevo sin aviso.</p>
<p><strong>Para qué sirve.</strong> En un back real, un endpoint con casos de uso anidados perdía 13 métodos y una tabla; en dos backs se perdían 49 y 60 relaciones endpoint→tabla al compilar. Ahora la cadena es la cadena entera, e indexar no tarda más.</p>
<p><strong>Cómo se usa.</strong> No hay que hacer nada: reindexá y las cadenas quedan completas.</p>`,
        },
        figs: [],
      },
      {
        id: 'mcp-pages',
        title: { en: 'MCP answers come in pages, and none is cut', es: 'Las respuestas del MCP llegan por páginas, y ninguna se corta' },
        body: {
          en: `<p><strong>What it does.</strong> Each answer is built whole and, if it doesn’t fit in 20,000 tokens, it is split into pages: the first one has the closest items, and <code>_paginacion</code> says how many pages there are, how many items each list has and how to ask for the next one (<code>pagina</code>). Every tool takes <code>budget_tokens</code>. <code>trazabilidad</code> also says where it could not go on: <code>huecos</code> lists each unresolved call and each HTTP call without an endpoint, and with several brains each call another brain serves, with its endpoint; <code>resumen</code> counts the pieces by layer and the gaps by type.</p>
<p><strong>What it is for.</strong> Without a budget, one trace could weigh more than a million tokens: more than an agent can read and than Claude Code accepts. Measured in two real backs, the trace of a service went from 1,238,593 tokens to pages under 18,000, and no answer goes over 20,000. Before, over MCP a chain ended at an unresolved call without saying so.</p>
<p><strong>How to use it.</strong> Nothing to do: the agent reads <code>_paginacion</code> and asks for more pages when it needs them.</p>`,
          es: `<p><strong>Qué hace.</strong> Cada respuesta se arma entera y, si no entra en 20.000 tokens, se reparte en páginas: la primera trae lo más cercano, y <code>_paginacion</code> dice cuántas páginas hay, cuántos elementos tiene cada lista y cómo pedir la siguiente (<code>pagina</code>). Todas las herramientas aceptan <code>budget_tokens</code>. Además, <code>trazabilidad</code> dice dónde no pudo seguir: <code>huecos</code> trae cada llamada sin resolver y cada HTTP sin endpoint, y con varios cerebros cada llamada que atiende otro cerebro, con su endpoint; <code>resumen</code> cuenta las piezas por capa y los huecos por tipo.</p>
<p><strong>Para qué sirve.</strong> Sin presupuesto, una trazabilidad podía pesar más de un millón de tokens: más de lo que un agente puede leer y de lo que acepta Claude Code. Medido en dos backs reales, la trazabilidad de un servicio pasó de 1.238.593 tokens a páginas de menos de 18.000, y ninguna respuesta pasa de 20.000. Antes, por MCP la cadena terminaba en una llamada sin resolver sin decirlo.</p>
<p><strong>Cómo se usa.</strong> No hay que hacer nada: el agente lee <code>_paginacion</code> y pide más páginas cuando las necesita.</p>`,
        },
        figs: [],
      },
      {
        id: 'wrapping',
        title: { en: 'The endpoint’s wrapping: what runs before its code', es: 'La envoltura del endpoint: lo que corre antes de su código' },
        body: {
          en: `<p><strong>What it does.</strong> Middleware, authentication guards, interceptors, validation and filters are the endpoint’s «wrapping», in the order they run (for example <code>cors → cookieParser → pinoHttp → isAuthed → input → handler</code>), each with its role (guard, validation, log, error handling, cors…) and the line where it is registered. In the «Diagram (2D)», the endpoint box carries the strip of its wrapping, each chip in the color of its role; hovering a chip lights up every box that uses it, and clicking it opens its card. The endpoint card adds «Wrapping», and the card of a middleware says «Wraps N endpoints», with «If it changes» reaching all of them. The walk and the trace show it apart (<code>envueltoPor</code>).</p>
<p><strong>What it is for.</strong> To know what protects an endpoint without mixing it into the flow, and what breaks if you touch a middleware: <code>impacto</code> on <code>isAuthed</code> reaches every endpoint it wraps and their features. In a real back, the tRPC guard wraps 47 of 53 endpoints, and the ones it doesn’t are the public ones.</p>
<p><strong>How to use it.</strong> Read by the parser in Express, Koa, Fastify, Hono, tRPC, NestJS, Next.js and Laravel, and in Django, Flask, FastAPI, Spring, ASP.NET, Go and Rails on the endpoints an extractor declared; in other languages, extractors declare it (<code>envuelve</code>). <code>flowbrain coverage</code> counts how many endpoints each piece wraps.</p>`,
          es: `<p><strong>Qué hace.</strong> Middleware, guardas de autenticación, interceptores, validación y filtros son la «envoltura» del endpoint, en el orden en que corren (por ejemplo <code>cors → cookieParser → pinoHttp → isAuthed → input → handler</code>), cada pieza con su rol (guarda, validación, log, manejo de errores, cors…) y la línea donde se registra. En el «Diagrama (2D)», la caja del endpoint lleva la tira de su envoltura, cada chip con el color de su rol; pasar el mouse por un chip ilumina todas las cajas que lo usan, y hacer clic abre su ficha. La ficha del endpoint suma «Envoltura», y la de un middleware dice «Envuelve a N endpoints», con «Si cambia» llegando a todos. El recorrido y la trazabilidad la muestran aparte (<code>envueltoPor</code>).</p>
<p><strong>Para qué sirve.</strong> Para saber qué protege a un endpoint sin mezclarlo con el flujo, y qué se rompe si tocás un middleware: <code>impacto</code> sobre <code>isAuthed</code> llega a todos los endpoints que envuelve y a sus funcionalidades. En un back real, la guarda de tRPC envuelve 47 de los 53 endpoints, y los que no son los públicos.</p>
<p><strong>Cómo se usa.</strong> La lee el parser en Express, Koa, Fastify, Hono, tRPC, NestJS, Next.js y Laravel, y en Django, Flask, FastAPI, Spring, ASP.NET, Go y Rails sobre los endpoints que declaró un extractor; en otros lenguajes la declaran los extractores (<code>envuelve</code>). <code>flowbrain coverage</code> cuenta cuántos endpoints envuelve cada pieza.</p>`,
        },
        figs: [
          fig('080-endpoint-wrapping.webp', ['Trace diagram of Refunds and cancellations with POST /payments/{id}/refund selected: its box carries the chips cors, express.json and exigirSesion; the card on the right lists the Wrapping in order, cors (CORS, global, main.ts#L8), express.json (parsing, global, main.ts#L9) and exigirSesion (middleware, route, operaciones.ts#L21); the method ejecutar has the badge ⚠ adaptarError', 'The refund endpoint and its wrapping: <code>cors</code>, <code>express.json</code> and <code>exigirSesion</code>, in order, with their role and line. On <code>ejecutar</code>, the badge «⚠ adaptarError» is what it calls only if something fails.'], ['Diagrama de la traza de Reembolsos y cancelaciones con POST /payments/{id}/refund elegido: su caja lleva los chips cors, express.json y exigirSesion; la ficha de la derecha lista la Envoltura en orden, cors (CORS, global, main.ts#L8), express.json (parseo, global, main.ts#L9) y exigirSesion (middleware, ruta, operaciones.ts#L21); el método ejecutar lleva la insignia ⚠ adaptarError', 'El endpoint del reembolso y su envoltura: <code>cors</code>, <code>express.json</code> y <code>exigirSesion</code>, en orden, con su rol y su línea. En <code>ejecutar</code>, la insignia «⚠ adaptarError» es lo que llama solo si algo falla.'], true),
        ],
      },
      {
        id: 'error-path',
        title: { en: 'The error path is walked, and marked', es: 'El camino de error se recorre, y queda marcado' },
        body: {
          en: `<p><strong>What it does.</strong> A call inside a <code>catch</code>, <code>except</code> or <code>rescue</code>, a promise’s <code>.catch(…)</code>, an <code>onError</code> or Go’s <code>if err != nil</code> is reported on the step that makes it (<code>siFalla</code>) and walked marked (<code>soloSiFalla</code>), and its tables count. An error adapter, an error log or a rollback called almost always that way is marked as error handling and stays out of the diagram: the method that calls it carries a small badge («⚠ adapt»: «if it fails → TRPCErrorAdapter.adapt · L42»), without an arrow, and its card has «If it fails».</p>
<p><strong>What it is for.</strong> A «find or create» that looks up the existing row in the <code>catch</code> left that read out of the flow, and <code>impacto</code> said the endpoint didn’t touch that table. And an error adapter no longer takes 10 steps of a flow.</p>
<p><strong>How to use it.</strong> Nothing to do in TypeScript/JavaScript and PHP; in Python, Ruby, Go, Java, Kotlin, C#, Scala, Swift and Dart it is read on what an extractor declared, which can also mark what isn’t recognized (<code>si_falla</code>).</p>`,
          es: `<p><strong>Qué hace.</strong> Una llamada dentro de un <code>catch</code>, <code>except</code> o <code>rescue</code>, de un <code>.catch(…)</code> de una promesa, de un <code>onError</code> o, en Go, de un <code>if err != nil</code> se informa en el paso que la hace (<code>siFalla</code>) y se recorre marcada (<code>soloSiFalla</code>), y sus tablas cuentan. Un adaptador de errores, un log de errores o un rollback que se llama casi siempre así queda marcado como manejo de errores y fuera del diagrama: el método que lo llama lleva una insignia chica («⚠ adapt»: «si falla → TRPCErrorAdapter.adapt · L42»), sin flecha, y su ficha tiene «Si falla».</p>
<p><strong>Para qué sirve.</strong> Un «buscar o crear» que busca el existente en el <code>catch</code> dejaba esa lectura fuera del flujo, e <code>impacto</code> decía que el endpoint no tocaba esa tabla. Y un adaptador de errores ya no ocupa 10 pasos de un flujo.</p>
<p><strong>Cómo se usa.</strong> No hay que hacer nada en TypeScript/JavaScript y PHP; en Python, Ruby, Go, Java, Kotlin, C#, Scala, Swift y Dart se lee sobre lo que declaró un extractor, que también puede marcar lo que no se reconoce (<code>si_falla</code>).</p>`,
        },
        figs: [],
      },
      {
        id: 'method-levels',
        title: { en: 'Method levels in the diagram', es: 'Niveles de métodos en el diagrama' },
        body: {
          en: `<p><strong>What it does.</strong> In the «Diagram (2D)», <b>Method levels</b> turns each level of the chain on and off. The start (feature, screen, endpoint) and the end (tables, externals, queues, endpoints it calls) are always shown; what you turn off goes away but its relations don’t: a dotted arrow goes from the method in view to the closest thing the hidden ones touched («Through 3 hidden methods: …»), following the real paths. Each piece has a small dot in its box’s color right on the edge where each arrow leaves. The card of a feature and of a screen has «See its full traceability →», which opens its chain straight in the diagram; the link is <code>#/traza/&lt;id&gt;</code>, so it can be shared.</p>
<p><strong>What it is for.</strong> To read a long chain by parts without losing where it goes.</p>
<p><strong>How to use it.</strong> Trace a piece, pick «Diagram (2D)» and click the level numbers. «All» turns them back on.</p>`,
          es: `<p><strong>Qué hace.</strong> En el «Diagrama (2D)», <b>Niveles de métodos</b> prende y apaga cada nivel de la cadena. El inicio (funcionalidad, pantalla, endpoint) y el final (tablas, externos, colas, endpoints que llama) se ven siempre; lo que se apaga se va, pero sus relaciones no: una flecha punteada va del método a la vista más cercano a lo que tocaban los ocultos («Pasa por 3 métodos ocultos: …»), siguiendo los caminos reales. Cada pieza tiene un punto chico del color de su caja, justo en el borde, donde sale cada flecha. La ficha de una funcionalidad y la de una pantalla tienen «Ver su trazabilidad completa →», que abre su cadena directo en el diagrama; el enlace es <code>#/traza/&lt;id&gt;</code>, así que se puede compartir.</p>
<p><strong>Para qué sirve.</strong> Para leer una cadena larga por partes sin perder adónde llega.</p>
<p><strong>Cómo se usa.</strong> Trazá una pieza, elegí «Diagrama (2D)» y tocá los números de nivel. «Todos» los vuelve a prender.</p>`,
        },
        figs: [
          fig('080-method-levels.webp', ['Trace diagram of Refunds and cancellations with one method level turned off: dotted arrows go from PagosServicio.cancelar and PagosServicio.reembolsar to CancelarPago.execute and ReembolsarPago.execute, passing through the hidden level; the Method levels box at the top right', 'One level off (the shared executor’s): the dotted arrows still say where the chain goes.'], ['Diagrama de la traza de Reembolsos y cancelaciones con un nivel de métodos apagado: flechas punteadas van de PagosServicio.cancelar y PagosServicio.reembolsar a CancelarPago.execute y ReembolsarPago.execute, pasando por el nivel oculto; arriba a la derecha, el recuadro Niveles de métodos', 'Un nivel apagado (el del ejecutor compartido): las flechas punteadas siguen diciendo adónde va la cadena.'], true),
        ],
      },
      {
        id: 'shared-executor-paths',
        title: { en: 'A shared executor no longer mixes other paths', es: 'Un ejecutor compartido ya no mezcla caminos ajenos' },
        body: {
          en: `<p><strong>What it does.</strong> Going up or down through an <code>executeUseCase</code>, a mediator or a bus no longer mixes in the paths of everyone else who uses it. Picking a method in the «Diagram (2D)» lights only what really calls it and what runs under it. The same in «Show full traceability», the 3D view, the Impact view of a symbol and the MCP tools <code>trazabilidad</code>, <code>quien_llama</code>, <code>impacto</code> and <code>riesgo</code>.</p>
<p><strong>What it is for.</strong> In a real back, picking one use case lit 22 methods (every use case that goes through the executor) and now 6, the real path to the endpoint; <code>quien_llama</code> on it went from 51 endpoints to 1.</p>`,
          es: `<p><strong>Qué hace.</strong> Subir o bajar por un <code>executeUseCase</code>, un mediador o un bus ya no mezcla los caminos de todos los que lo usan. Al elegir un método en el «Diagrama (2D)» se encienden solo los que de verdad lo llaman y lo que corre debajo de él. Lo mismo en «Mostrar trazabilidad completa», en el 3D, en la vista Impacto de un símbolo y en las herramientas <code>trazabilidad</code>, <code>quien_llama</code>, <code>impacto</code> y <code>riesgo</code> del MCP.</p>
<p><strong>Para qué sirve.</strong> En un back real, elegir un caso de uso encendía 22 métodos (todos los que pasan por el ejecutor) y ahora 6, el camino real hasta el endpoint; <code>quien_llama</code> sobre él pasó de 51 endpoints a 1.</p>`,
        },
        figs: [],
      },
      {
        id: 'extractor-approval',
        title: { en: 'What an extractor declares is marked, and it runs only if you approve it', es: 'Lo que declara un extractor se marca, y corre solo si lo aprobás' },
        body: {
          en: `<p><strong>What it does.</strong> What a project extractor declares no longer passes for parser data: it comes with origin <code>extractor</code> and less confidence (0.7), and the line it cites has to say what it claims (the method, the route, the table); a citation on a blank line or on a line that moved is rejected, with the reason. A new or changed extractor doesn’t run until you approve it; from the MCP (<code>serve --sync</code>) an unapproved one never runs, and outside macOS, where there is no sandbox, you also have to accept that (<code>FLOWBRAIN_EXTRACTORES_SIN_SANDBOX=1</code> or <code>approve --without-sandbox</code>). Meanwhile its last approved output is used, and the notice shows in <code>index</code>, <code>sync</code>, <code>brains apply</code> and <code>coverage</code>.</p>
<p><strong>What it is for.</strong> An extractor is a program written by a model: you decide when it runs on your machine, and you know which facts come from it.</p>
<p><strong>How to use it.</strong> <code>flowbrain extractors</code> lists them with their state; read them and approve them with <code>flowbrain extractors approve</code>, or with <code>--approve-extractors</code> when indexing by hand.</p>`,
          es: `<p><strong>Qué hace.</strong> Lo que declara un extractor del proyecto ya no pasa por dato del parser: sale con origen <code>extractor</code> y menos confianza (0,7), y la línea que cita tiene que decir lo que afirma (el método, la ruta, la tabla); una cita en una línea en blanco o en una línea que se corrió se rechaza, con el motivo. Un extractor nuevo o cambiado no corre hasta que lo aprobás; desde el MCP (<code>serve --sync</code>) nunca corre uno sin aprobar, y fuera de macOS, donde no hay sandbox, además hay que aceptarlo (<code>FLOWBRAIN_EXTRACTORES_SIN_SANDBOX=1</code> o <code>approve --without-sandbox</code>). Mientras tanto se usa su última salida aprobada, y el aviso aparece en <code>index</code>, <code>sync</code>, <code>brains apply</code> y <code>coverage</code>.</p>
<p><strong>Para qué sirve.</strong> Un extractor es un programa escrito por un modelo: vos decidís cuándo corre en tu máquina, y sabés qué datos salen de él.</p>
<p><strong>Cómo se usa.</strong> <code>flowbrain extractors</code> los lista con su estado; leelos y aprobalos con <code>flowbrain extractors approve</code>, o con <code>--approve-extractors</code> al indexar a mano.</p>`,
        },
        terms: [
          { title: { en: 'flowbrain extractors → approve', es: 'flowbrain extractors → approve' }, lines: { en: EXTRACTORS_EN, es: EXTRACTORS_ES } },
        ],
        figs: [],
      },
      {
        id: 'fewer-false',
        title: { en: 'Fewer false relations, and only what git lists', es: 'Menos relaciones falsas, y solo lo que lista git' },
        body: {
          en: `<ul>
<li><b>Hosts compared whole.</b> A URL to a third party is no longer joined to one of your services because they share part of the host (<code>api.tercero.com</code> is not <code>svc-api</code>).</li>
<li><b>A guard rejects requests.</b> <code>passport.initialize</code>, Django’s <code>AuthenticationMiddleware</code> or ASP.NET’s <code>UseAuthentication</code> become middleware; <code>@Public()</code>/<code>[AllowAnonymous]</code> also remove global guards, Spring’s <code>permitAll</code> rules are read, and a rate limiter is <code>limite</code>. A method’s decorators no longer stick to the next endpoints of the class: in a real NestJS back, guards went from 1,122 to 443.</li>
<li><b>The index reads only what git lists.</b> Files come from <code>git ls-files</code> (versioned, or new and not ignored): an ignored file no longer reaches the viewer or <code>_drafts/</code>. Without git the disk is read, with a notice. A file over 1 MB of code (8 MB of data) or minified isn’t parsed and is reported, instead of leaving the whole repo unindexed; looping symlinks no longer break it. <code>flowbrain index</code> and <code>coverage</code> list what wasn’t read.</li>
<li><b>The docs say what there is.</b> The README has a table of what each language gets and what needs an extractor.</li>
</ul>`,
          es: `<ul>
<li><b>Hosts comparados enteros.</b> Una URL a un tercero ya no se une a un servicio propio porque comparten una parte del host (<code>api.tercero.com</code> no es <code>svc-api</code>).</li>
<li><b>Una guarda rechaza pedidos.</b> <code>passport.initialize</code>, el <code>AuthenticationMiddleware</code> de Django o <code>UseAuthentication</code> de ASP.NET pasan a middleware; <code>@Public()</code>/<code>[AllowAnonymous]</code> quitan también las guardas globales, se leen las reglas <code>permitAll</code> de Spring y un limitador de tasa es <code>limite</code>. Los decoradores de un método ya no se pegan a los endpoints siguientes de la clase: en un back NestJS real, las guardas pasaron de 1.122 a 443.</li>
<li><b>El índice lee solo lo que lista git.</b> Los archivos salen de <code>git ls-files</code> (versionados, o nuevos y no ignorados): un archivo ignorado ya no llega al visor ni a <code>_drafts/</code>. Sin git se lee el disco y se avisa. Un archivo de más de 1 MB de código (8 MB de datos) o minificado no se parsea y se avisa, en vez de dejar el repo entero sin indexar; los symlinks en bucle ya no lo rompen. <code>flowbrain index</code> y <code>coverage</code> listan lo que no se leyó.</li>
<li><b>La documentación dice lo que hay.</b> El README tiene una tabla de qué recibe cada lenguaje y qué requiere extractor.</li>
</ul>`,
        },
        figs: [],
      },
    ],
  },
  {
    v: '0.7.0', date: '2026-11-29', tag: true,
    summary: {
      en: 'The chain now reaches outside your code: sending a mail, uploading a file or charging a card shows up as an external effect. The trace diagram reads like the walk, by call level and without the pieces everybody calls, tables show their columns per method, and every piece has one card with the same sections everywhere.',
      es: 'La cadena llega ahora afuera de tu código: mandar un mail, subir un archivo o cobrar se ve como un efecto externo. El diagrama de la trazabilidad se lee como el recorrido, por nivel de llamada y sin las piezas que llaman todos, las tablas muestran sus columnas por método y cada pieza tiene una sola ficha, con las mismas secciones en todos lados.',
    },
    features: [
      {
        id: 'external-effects',
        title: { en: 'Methods show their external effects', es: 'Los métodos muestran sus efectos externos' },
        body: {
          en: `<p><strong>What it does.</strong> Calls to SDKs, libraries that execute something and third-party APIs (sending a mail, uploading a file, charging, sending a message, caching, asking an AI model) are now part of the chain. FlowBrain detects them by itself in TypeScript/JavaScript, Python, Go, Java/Kotlin and PHP, crossing the dependencies of the manifest with the clients the code creates or injects, and creates one external node per provider («SMTP · nodemailer», «AWS S3», a host) with its category and the environment variables that configure it.</p>
<p><strong>What it is for.</strong> A method that sends a mail used to say «doesn’t touch tables», and its trace ended there. Now you see what it does outside, and <code>impacto</code> on a provider reaches the features that use it.</p>
<p><strong>How to use it.</strong> In the trace the external has its own column. The method card says «sends mail via SMTP · nodemailer · L16» with «See code», and the external card says who uses it, each call in the code and how it is configured. A dependency FlowBrain doesn’t recognize stays as a fidelity gap for the agent to classify (<code>efectos</code> in the extractors, which can also remove what is not an effect).</p>`,
          es: `<p><strong>Qué hace.</strong> Las llamadas a SDKs, librerías que ejecutan algo y APIs de terceros (mandar un mail, subir un archivo, cobrar, mandar un mensaje, cachear, preguntarle a un modelo de IA) ahora son parte de la cadena. FlowBrain las detecta solo en TypeScript/JavaScript, Python, Go, Java/Kotlin y PHP, cruzando las dependencias del manifiesto con los clientes que el código crea o inyecta, y crea un nodo externo por proveedor («SMTP · nodemailer», «AWS S3», un host) con su categoría y las variables de entorno que lo configuran.</p>
<p><strong>Para qué sirve.</strong> Un método que manda un mail decía «no toca tablas» y su traza terminaba ahí. Ahora ves lo que hace afuera, e <code>impacto</code> sobre un proveedor llega a las funcionalidades que lo usan.</p>
<p><strong>Cómo se usa.</strong> En la traza el externo tiene su columna. La ficha del método dice «envía mail por SMTP · nodemailer · L16» con «Ver código», y la del externo quién lo usa, cada llamada en el código y cómo se configura. Una dependencia que FlowBrain no reconoce queda como hueco de fidelidad para que el agente la clasifique (<code>efectos</code> en los extractores, que también pueden quitar lo que no es un efecto).</p>`,
        },
        figs: [
          fig('070-method-effects-tables.webp', ['Card of the method ReembolsarPago.execute in a trace: its walk, the external effect «sends mail via SMTP · nodemailer · L16 transporter.sendMail» with See code, and the Pago table with the columns it reads and writes', 'The refund use case: it writes two tables and sends the receipt by mail, with the line and «See code».'], ['Ficha del método ReembolsarPago.execute en una traza: su recorrido, el efecto externo «envía mail por SMTP · nodemailer · L16 transporter.sendMail» con Ver código, y la tabla Pago con las columnas que lee y escribe', 'El caso de uso del reembolso: escribe dos tablas y manda el comprobante por mail, con la línea y «Ver código».'], 'narrow'),
          fig('070-external-card.webp', ['Card of the external SMTP · nodemailer: Mail category, generated by the index, configured by SMTP_HOST, SMTP_PASS and SMTP_USER, used by AvisosPorMail.comprobanteDeReembolso, with the call transporter.sendMail and See code', 'The external card: what it is, its configuration (variable names only), who uses it and each call.'], ['Ficha del externo SMTP · nodemailer: categoría Mail, generado por el índice, configurado por SMTP_HOST, SMTP_PASS y SMTP_USER, usado por AvisosPorMail.comprobanteDeReembolso, con la llamada transporter.sendMail y Ver código', 'La ficha del externo: qué es, su configuración (solo los nombres de las variables), quién lo usa y cada llamada.'], 'narrow'),
        ],
      },
      {
        id: 'older-index',
        title: { en: 'Projects indexed before are reindexed to see external effects', es: 'Los proyectos indexados antes se reindexan para ver los efectos externos' },
        body: {
          en: `<p><strong>What it does.</strong> The index now carries a version. A project indexed with an older FlowBrain is reindexed before it is analyzed, so the analysis sees the external effects: <code>flowbrain status</code> marks it («indexed by an older FlowBrain»), <code>flowbrain sync</code> reindexes it even if the code didn’t change, the menu proposes it as the next step and the MCP warns the agent in every answer. <code>flowbrain coverage</code> counts the external effects and lists the ones left unclassified.</p>
<p><strong>What it is for.</strong> So a project you indexed last week gets the new capabilities without you having to remember to reindex it.</p>
<p><strong>How to use it.</strong> Update FlowBrain and run <code>flowbrain sync</code>, or pick the next step the menu proposes.</p>`,
          es: `<p><strong>Qué hace.</strong> El índice lleva versión. Un proyecto que se indexó con un FlowBrain anterior se reindexa antes de analizarlo, así el análisis ve los efectos externos: <code>flowbrain status</code> lo marca («indexado por un FlowBrain anterior»), <code>flowbrain sync</code> lo reindexa aunque el código no haya cambiado, el menú lo propone como siguiente paso y el MCP le avisa al agente en cada respuesta. <code>flowbrain coverage</code> cuenta los efectos externos y lista los que quedaron sin clasificar.</p>
<p><strong>Para qué sirve.</strong> Para que un proyecto que indexaste la semana pasada tenga lo nuevo sin que tengas que acordarte de reindexarlo.</p>
<p><strong>Cómo se usa.</strong> Actualizá FlowBrain y corré <code>flowbrain sync</code>, o elegí el siguiente paso que propone el menú.</p>`,
        },
        terms: [
          { title: { en: 'flowbrain status → flowbrain sync', es: 'flowbrain status → flowbrain sync' }, lines: { en: STATUS_OLD, es: STATUS_OLD } },
        ],
        figs: [],
      },
      {
        id: 'trace-levels',
        title: { en: 'The trace diagram reads like the walk', es: 'El diagrama de la trazabilidad se lee como el recorrido' },
        body: {
          en: `<p><strong>What it does.</strong> In «Diagram (2D)», methods go in columns by call level (controller, service, use case, repository…) and the arrows run to the right from one column to the next, instead of one block of methods with crossing arrows. Pieces that many others call are hidden: a shared executor (an <code>executeUseCase</code>, a mediator) is replaced by a dotted «through …» arrow from each caller to what the executor called for it, and an adapter or a utility that reaches no data becomes a «+N» on whoever calls it. Hovering or selecting a piece lights up its full traceability (everything that reaches it, from the feature and the endpoint, and everything it reaches, down to the tables) and dims the rest.</p>
<p><strong>What it is for.</strong> To read the main path at a glance, like the indented walk, without the boxes everybody goes through.</p>
<p><strong>How to use it.</strong> Trace any piece and pick «Diagram (2D)». «Show cross-cutting (N)» draws the hidden pieces again.</p>`,
          es: `<p><strong>Qué hace.</strong> En «Diagrama (2D)», los métodos van en columnas por nivel de llamada (controlador, servicio, caso de uso, repositorio…) y las flechas corren hacia la derecha de una columna a la siguiente, en lugar de un solo bloque de métodos con flechas cruzadas. Las piezas que llaman muchas otras se ocultan: un ejecutor compartido (un <code>executeUseCase</code>, un mediador) se reemplaza por una flecha punteada «vía …» de cada llamador a lo que el ejecutor llamó para él, y un adaptador o una utilidad que no llega a ningún dato queda como un «+N» en quien la llama. Al pasar el mouse sobre una pieza, o al elegirla, se ilumina su trazabilidad completa (todo lo que llega a ella, desde la funcionalidad y el endpoint, y todo lo que sale, hasta las tablas) y el resto baja de opacidad.</p>
<p><strong>Para qué sirve.</strong> Para leer el camino principal de un vistazo, como el recorrido con sangría, sin las cajas por las que pasa todo.</p>
<p><strong>Cómo se usa.</strong> Trazá cualquier pieza y elegí «Diagrama (2D)». «Mostrar transversales (N)» vuelve a dibujar las piezas ocultas.</p>`,
        },
        figs: [
          fig('070-trace-levels-focus.webp', ['Trace diagram of the feature Refunds and cancellations: three endpoints, methods in columns level 1 to 4, the Pago and Reembolso tables and the external SMTP · nodemailer; ReembolsarPago.execute is selected and its path lit, the rest dimmed; the shared executor is hidden behind dotted arrows', 'Refunds and cancellations, by level. The shared executor is hidden («through a shared executor»), and selecting <code>ReembolsarPago.execute</code> lights its path from the feature to the tables and the mail.'], ['Diagrama de la traza de la funcionalidad Reembolsos y cancelaciones: tres endpoints, métodos en columnas de nivel 1 a 4, las tablas Pago y Reembolso y el externo SMTP · nodemailer; ReembolsarPago.execute elegido y su camino iluminado, el resto atenuado; el ejecutor compartido oculto detrás de flechas punteadas', 'Reembolsos y cancelaciones, por nivel. El ejecutor compartido queda oculto («vía un ejecutor compartido»), y elegir <code>ReembolsarPago.execute</code> ilumina su camino desde la funcionalidad hasta las tablas y el mail.'], true),
        ],
      },
      {
        id: 'columns-per-method',
        title: { en: 'Table columns per method', es: 'Las columnas de una tabla, por método' },
        body: {
          en: `<p><strong>What it does.</strong> The card of a method has a block for each table it reads or writes (it and what it calls): its columns with «reads» or «writes», how many of the schema («reads 4 of 15») and the full schema grid always in view, with its own columns first and highlighted. Each block is a card like the table in the diagram: «TABLE» in the brain’s color and the name in large type, which opens the table card already filtered by that method.</p>
<p>The card of a table inside a trace has a chip for each method of the chain that touches it: picking one shows only what it does («getUnsignedDocuments reads 4 of 15»); with «Whole chain», each marked column carries the number of the methods that touch it. Picking a table right after a method that touches it opens it filtered by that method.</p>
<p><strong>What it is for.</strong> To know which method reads or writes each column, not only what the whole chain does.</p>
<p><strong>How to use it.</strong> In a trace, click a method or a table.</p>`,
          es: `<p><strong>Qué hace.</strong> La ficha de un método trae un bloque por cada tabla que lee o escribe (él y lo que llama): sus columnas con «lee» o «escribe», cuántas de las del esquema («lee 4 de 15») y la grilla completa del esquema siempre a la vista, con las suyas primero y resaltadas. Cada bloque es una tarjeta como la de la tabla en el diagrama: «TABLA» en el color del cerebro y el nombre grande, que abre la ficha de la tabla ya filtrada por ese método.</p>
<p>La ficha de una tabla dentro de una traza tiene un chip por cada método de la cadena que la toca: elegir uno muestra solo lo suyo («getUnsignedDocuments lee 4 de 15»); con «Toda la cadena», cada columna marcada lleva el número de los métodos que la tocan. Elegir una tabla justo después de un método que la toca la abre filtrada por él.</p>
<p><strong>Para qué sirve.</strong> Para saber qué método lee o escribe cada columna, no solo lo que hace la cadena entera.</p>
<p><strong>Cómo se usa.</strong> En una traza, hacé clic en un método o en una tabla.</p>`,
        },
        figs: [
          fig('070-table-by-method.webp', ['Card of the Pago table in the trace of Refunds and cancellations: chips Whole chain, 1 execute and 2 execute; the chain writes 3 of 11 columns and reads 3; id, monto, estado, motivo and reembolsadoEn highlighted with reads or writes and the numbers of the methods that touch them', 'The Pago table with «Whole chain»: each touched column says which of the two use cases reads or writes it.'], ['Ficha de la tabla Pago en la traza de Reembolsos y cancelaciones: chips Toda la cadena, 1 execute y 2 execute; la cadena escribe 3 de 11 columnas y lee 3; id, monto, estado, motivo y reembolsadoEn resaltadas con lee o escribe y los números de los métodos que las tocan', 'La tabla Pago con «Toda la cadena»: cada columna tocada dice cuál de los dos casos de uso la lee o la escribe.'], 'narrow'),
        ],
      },
      {
        id: 'main-path-everywhere',
        title: { en: 'The agent and the 3D view read the chain like the diagram', es: 'El agente y la vista 3D leen la cadena como el diagrama' },
        body: {
          en: `<p><strong>What it does.</strong> The MCP tool <code>trazabilidad</code> reads the main path the same way the diagram does: it marks each cross-cutting piece (<code>shared_executor</code> or <code>utility</code>), gives the level of each method and the <code>atajos</code> (shortcuts) from each caller to what a shared executor ran for it. It is the same function for the viewer and the MCP. «In the brains (3D)» also hides the cross-cutting pieces: the file of a shared executor or of an error adapter no longer lights up or gathers lines, and each caller goes straight to what the executor called for it.</p>
<p><strong>What it is for.</strong> What the agent knows and what you see are the same reading of the chain.</p>
<p><strong>How to use it.</strong> Nothing to do. «Show cross-cutting» in the diagram lights them up again in the 3D view too.</p>`,
          es: `<p><strong>Qué hace.</strong> La herramienta <code>trazabilidad</code> del MCP lee el camino principal igual que el diagrama: marca cada pieza transversal (<code>shared_executor</code> o <code>utility</code>), da el nivel de cada método y los <code>atajos</code> de cada llamador a lo que un ejecutor compartido corrió para él. Es la misma función para el visor y el MCP. «En los cerebros (3D)» también oculta las piezas transversales: el archivo de un ejecutor compartido o de un adaptador de errores ya no se prende ni junta líneas, y cada llamador va directo a lo que el ejecutor llamó para él.</p>
<p><strong>Para qué sirve.</strong> Lo que sabe el agente y lo que ves son la misma lectura de la cadena.</p>
<p><strong>Cómo se usa.</strong> No hay que hacer nada. «Mostrar transversales» en el diagrama las vuelve a prender también en el 3D.</p>`,
        },
        figs: [
          fig('070-trace-3d-no-cross-cutting.webp', ['3D map with the trace of Refunds and cancellations: the endpoints, operaciones.ts, CancelarPago.ts, ReembolsarPago.ts, avisos.ts, the Pago and Reembolso tables and SMTP · nodemailer lit; the file of the shared executor is not', '«In the brains (3D)»: the chain lights up without the shared executor’s file, and the mail goes out to SMTP · nodemailer.'], ['Mapa 3D con la traza de Reembolsos y cancelaciones: prendidos los endpoints, operaciones.ts, CancelarPago.ts, ReembolsarPago.ts, avisos.ts, las tablas Pago y Reembolso y SMTP · nodemailer; el archivo del ejecutor compartido no', '«En los cerebros (3D)»: la cadena se prende sin el archivo del ejecutor compartido, y el mail sale a SMTP · nodemailer.'], true),
        ],
      },
      {
        id: 'piece-card',
        title: { en: 'One card per piece, with the same sections everywhere', es: 'Una sola ficha por pieza, con las mismas secciones en todos lados' },
        body: {
          en: `<p><strong>What it does.</strong> A piece has one card, in the 3D map and in traceability (2D and 3D), with the same sections, always in the same order: <em>What it is</em> (type, name, brain and what belongs to its type: contract, who calls it, columns…), <em>Where it lives</em> (evidence and feature), <em>Confidence</em> (fidelity and source, with the gaps folded), <em>If it changes</em> (affected features and See impact), <em>Connections</em> (uses, connections and children, and folded the end-to-end flow and the connections by brain, with their count in view) and <em>Actions</em> (See code, Trace from here, Ask the agent). Only the header changes: on the map, Focus, Isolate, Separate from the rest, Hide and Show full traceability; in the trace, the summary of the chain, Exit and Frame.</p>
<p><strong>What it is for.</strong> No more guessing which of two cards has a piece of data. «Technical sheet» and «What is affected if it changes?» are replaced by the sections, and See code and Ask the agent are on the map too.</p>
<p><strong>How to use it.</strong> Click any piece, on the map or in a trace.</p>`,
          es: `<p><strong>Qué hace.</strong> Una pieza tiene una sola ficha, en el Mapa 3D y en la trazabilidad (2D y 3D), con las mismas secciones y siempre en el mismo orden: <em>Qué es</em> (tipo, nombre, cerebro y lo propio de su tipo: contrato, quién lo llama, columnas…), <em>Dónde vive</em> (evidencia y funcionalidad), <em>Confianza</em> (fidelidad y origen, con las faltas plegadas), <em>Si cambia</em> (funcionalidades afectadas y Ver impacto), <em>Conexiones</em> (usos, conexiones e hijos, y plegados el recorrido de punta a punta y las conexiones por cerebro, con su cifra a la vista) y <em>Acciones</em> (Ver código, Trazar desde acá, Pedir al agente). Arriba cambia solo el encabezado: en el mapa, Enfocar, Aislar, Separar, Ocultar y Mostrar trazabilidad completa; en la traza, el resumen de la cadena, Salir y Encuadrar.</p>
<p><strong>Para qué sirve.</strong> Ya no hay que adivinar en cuál de dos fichas está un dato. «Ficha técnica» y «¿Qué se ve afectado si cambia?» se reemplazan por las secciones, y Ver código y Pedir al agente también están en el mapa.</p>
<p><strong>Cómo se usa.</strong> Hacé clic en cualquier pieza, en el mapa o en una traza.</p>`,
        },
        figs: [
          fig('070-piece-card-top.webp', ['Card of the endpoint POST /payments/{id}/refund on the 3D map: header On the map with Focus, Isolate, Separate from the rest, Hide and Show full traceability; sections What it is and Where it lives', 'On the map: the header with the map actions, then <em>What it is</em> and <em>Where it lives</em>.'], ['Ficha del endpoint POST /payments/{id}/refund en el Mapa 3D: encabezado En el mapa con Enfocar, Aislar, Separar, Ocultar y Mostrar trazabilidad completa; secciones Qué es y Dónde vive', 'En el mapa: el encabezado con las acciones del mapa, después <em>Qué es</em> y <em>Dónde vive</em>.'], 'narrow'),
          fig('070-piece-card-bottom.webp', ['The same card further down: Confidence with fidelity 67/100 and 2 gaps folded, If it changes with 1 feature and See impact, Connections with 11 uses in code, 10 connections and 2 children, and Actions with See code and Ask the agent', 'Further down, the same card in every context: <em>Confidence</em>, <em>If it changes</em>, <em>Connections</em> and <em>Actions</em>.'], ['La misma ficha más abajo: Confianza con fidelidad 67/100 y 2 faltas plegadas, Si cambia con 1 funcionalidad y Ver impacto, Conexiones con 11 usos en código, 10 conexiones y 2 hijos, y Acciones con Ver código y Pedir al agente', 'Más abajo, la misma ficha en todos los contextos: <em>Confianza</em>, <em>Si cambia</em>, <em>Conexiones</em> y <em>Acciones</em>.'], 'narrow'),
        ],
      },
    ],
  },
  {
    v: '0.6.0', date: '2026-11-29', tag: true,
    summary: {
      en: 'Traceability follows only the path that really runs, even through a generic executor shared by many endpoints, and a table in a trace shows the columns that chain reads and writes. Plus a 3D map side panel that folds away.',
      es: 'La trazabilidad sigue solo el camino que corre de verdad, aun a través de un ejecutor genérico que comparten muchos endpoints, y una tabla en una traza muestra las columnas que esa cadena lee y escribe. Además, el panel lateral del Mapa 3D se pliega.',
    },
    features: [
      {
        id: 'generic-executors',
        title: { en: 'Generic executors no longer open false paths', es: 'Los ejecutores genéricos ya no abren caminos falsos' },
        body: {
          en: `<p><strong>What it does.</strong> A call through a parameter typed with an interface that several classes implement (<code>executeUseCase({ useCase })</code> → <code>useCase.execute()</code>, a <code>handler.handle()</code>, a strategy, a command bus) used to go to every implementation, so each endpoint that used the executor showed the tables of all the others. Now it is resolved per call site: each endpoint goes down only through the use case its service passes in (a field injected with its class, <code>new X()</code>, chained if it goes through another executor), and a <code>bus.execute(new X())</code> goes to the handler registered for <code>X</code>. «Show full traceability» and «Trace from here» follow only the walks that go through the traced path, so a method shared by several endpoints no longer shows what the others do.</p>
<p><strong>What it is for.</strong> To trust the chain of an endpoint: what it reads and writes is what it really touches, not everything the shared executor can reach.</p>
<p><strong>How to use it.</strong> Nothing to do in TypeScript and PHP: the parser resolves it. In Java, C#, Python, Go and the rest, a project extractor declares it with <code>despacho</code> and <code>liga</code>; the study, analysis and specification guides teach the agent to write it.</p>`,
          es: `<p><strong>Qué hace.</strong> Una llamada sobre un parámetro tipado con una interfaz que implementan varias clases (<code>executeUseCase({ useCase })</code> → <code>useCase.execute()</code>, un <code>handler.handle()</code>, una estrategia, un bus de comandos) iba a todas las implementaciones, y cada endpoint que usaba el ejecutor aparecía con las tablas de todos los demás. Ahora se resuelve por sitio de llamada: cada endpoint baja solo por el caso de uso que le pasa su servicio (un campo inyectado con su clase, <code>new X()</code>, encadenado si pasa por otro ejecutor), y un <code>bus.execute(new X())</code> va al manejador registrado para <code>X</code>. «Mostrar trazabilidad completa» y «Trazar desde acá» siguen solo los recorridos que pasan por el camino trazado: un método compartido por varios endpoints ya no muestra lo que hacen los otros.</p>
<p><strong>Para qué sirve.</strong> Para confiar en la cadena de un endpoint: lo que lee y escribe es lo que toca de verdad, no todo lo que alcanza el ejecutor compartido.</p>
<p><strong>Cómo se usa.</strong> En TypeScript y PHP no hay que hacer nada: lo resuelve el parser. En Java, C#, Python, Go y el resto, un extractor del proyecto lo declara con <code>despacho</code> y <code>liga</code>; las guías del estudio, del análisis y de las especificaciones le enseñan al agente a escribirlo.</p>`,
        },
        figs: [
          fig('060-trace-shared-executor.webp', ['Traceability of POST /payments/{id}/refund: postReembolso, PagosServicio.reembolsar, the shared executor ejecutar and ReembolsarPago.execute, down to the Pago and Reembolso tables', 'Tracing <code>POST /payments/{id}/refund</code>: it goes through the shared executor <code>ejecutar</code> but only down to <code>ReembolsarPago.execute</code>. The cancel use case, which uses the same executor, is not there.'], ['Trazabilidad de POST /payments/{id}/refund: postReembolso, PagosServicio.reembolsar, el ejecutor compartido ejecutar y ReembolsarPago.execute, hasta las tablas Pago y Reembolso', 'Trazando <code>POST /payments/{id}/refund</code>: pasa por el ejecutor compartido <code>ejecutar</code>, pero solo baja a <code>ReembolsarPago.execute</code>. El caso de uso de cancelar, que usa el mismo ejecutor, no aparece.'], true),
        ],
      },
      {
        id: 'unresolved-dispatch',
        title: { en: 'Unresolved dispatches show up as gaps', es: 'Los despachos sin resolver se ven como huecos' },
        body: {
          en: `<p><strong>What it does.</strong> When the index cannot tell which implementation a call goes to (a local variable picked at run time, an executor called without saying what it receives), it no longer opens all of them: the walk shows a step with a notice and the candidates. Coverage and Fidelity count it as a gap, with a task for the agent.</p>
<p><strong>What it is for.</strong> A gap you can see is better than a chain that looks complete and is wrong: you know where the graph stops knowing.</p>
<p><strong>How to use it.</strong> In Fidelity, the file shows the call and its line, how to teach it (an extractor with <code>despacho</code>/<code>liga</code>, or <code>calls.yaml</code> for a local variable) and «Request» to add it to the agent’s list.</p>`,
          es: `<p><strong>Qué hace.</strong> Cuando el índice no puede saber a qué implementación va una llamada (una variable local elegida en tiempo de ejecución, un ejecutor llamado sin decir qué recibe), ya no las abre todas: el recorrido muestra un paso con un aviso y los candidatos. Cobertura y Fidelidad lo cuentan como un hueco, con una tarea para el agente.</p>
<p><strong>Para qué sirve.</strong> Un hueco a la vista es mejor que una cadena que parece completa y está mal: sabés dónde el grafo deja de saber.</p>
<p><strong>Cómo se usa.</strong> En Fidelidad, el archivo muestra la llamada y su línea, cómo enseñarla (un extractor con <code>despacho</code>/<code>liga</code>, o <code>calls.yaml</code> para una variable local) y «Pedir» para sumarla a la lista del agente.</p>`,
        },
        figs: [
          fig('060-fidelity-unresolved-dispatch.webp', ['Fidelity row of pagos.ts at 67: one call through an interface with several implementations that the index could not tell, at line 24, with how to teach it and a Request button', 'Fidelity: a call through an interface that the index could not resolve, with its line, how to teach it and «Request».'], ['Fila de Fidelidad de pagos.ts en 67: una llamada a través de una interfaz con varias implementaciones que el índice no pudo saber, en la línea 24, con cómo enseñarla y el botón Pedir', 'Fidelidad: una llamada a través de una interfaz que el índice no pudo resolver, con su línea, cómo enseñarla y «Pedir».'], true),
        ],
      },
      {
        id: 'trace-columns',
        title: { en: 'A table in a trace shows the columns the chain touches', es: 'Una tabla en una traza muestra las columnas que toca la cadena' },
        body: {
          en: `<p><strong>What it does.</strong> In the traceability view, the card of a table marks the columns that chain reads and writes. At the top, a summary: «This chain writes 2 of 11 columns · reads 3». In the grid, the touched columns go first, highlighted, with «writes» or «reads». A column the chain touches and the schema doesn’t have is marked «not in the schema», and an access with no detected columns is named, with the way to complete it. «Who reads it» and «Who writes it» show the columns of each method. The MCP tool <code>trazabilidad</code> returns the columns of each access.</p>
<p>Table accesses written slightly differently from what an extractor looks for (<code>Model.findOne&lt;Model&gt;(</code>, a call split across lines) are no longer lost: the index learns from the accesses it already recognizes which receiver goes to which table, and adds the matching calls it missed, without columns, so Fidelity asks to complete them.</p>
<p><strong>What it is for.</strong> To know what a change will really touch in a table, not just that it touches it.</p>
<p><strong>How to use it.</strong> Trace an endpoint, a screen or a feature and click a table in the chain.</p>`,
          es: `<p><strong>Qué hace.</strong> En la trazabilidad, la ficha de una tabla marca las columnas que esa cadena lee y escribe. Arriba, un resumen: «Esta cadena escribe 2 de 11 columnas · lee 3». En la grilla, las tocadas van primero, resaltadas y con «escribe» o «lee». Una columna que la cadena toca y el esquema no tiene aparece marcada «no está en el esquema», y un acceso sin columnas detectadas se nombra, con el camino para completarlo. «Quién la lee» y «Quién la escribe» muestran las columnas de cada método. La herramienta <code>trazabilidad</code> del MCP devuelve las columnas de cada acceso.</p>
<p>Los accesos a tablas escritos un poco distinto de como los busca un extractor (<code>Modelo.findOne&lt;Modelo&gt;(</code>, una llamada partida en varias líneas) ya no se pierden: el índice aprende de los accesos que ya reconoce qué receptor va a qué tabla y suma las llamadas iguales que faltaban, sin columnas, para que Fidelidad pida completarlas.</p>
<p><strong>Para qué sirve.</strong> Para saber qué va a tocar de verdad un cambio en una tabla, no solo que la toca.</p>
<p><strong>Cómo se usa.</strong> Trazá un endpoint, una pantalla o una funcionalidad y hacé clic en una tabla de la cadena.</p>`,
        },
        figs: [
          fig('060-trace-table-columns.webp', ['Card of the Pago table inside the refund trace: the chain writes 2 of 11 columns and reads 3; id, monto, estado and reembolsadoEn highlighted with reads and writes; who reads and writes it, with the columns of each method', 'The Pago table in the refund trace: «writes 2 of 11 columns · reads 3», the touched columns first and the columns of each method below.'], ['Ficha de la tabla Pago dentro de la traza del reembolso: la cadena escribe 2 de 11 columnas y lee 3; id, monto, estado y reembolsadoEn resaltadas con lee y escribe; quién la lee y la escribe, con las columnas de cada método', 'La tabla Pago en la traza del reembolso: «escribe 2 de 11 columnas · lee 3», las tocadas primero y abajo las columnas de cada método.'], 'narrow'),
        ],
      },
      {
        id: 'side-panel',
        title: { en: 'The 3D map side panel folds away', es: 'El panel lateral del Mapa 3D se pliega' },
        body: {
          en: `<p><strong>What it does.</strong> The left panel of the 3D map (search, what is shown, relations, size, pulses, grouping and labels) folds like a sidebar, and the canvas takes the whole width.</p>
<p><strong>What it is for.</strong> To see the brains bigger, without losing the filters: they are one gesture away.</p>
<p><strong>How to use it.</strong> The button with the sidebar icon, at the top left of the canvas, hides it. Folded, it peeks over the canvas when the mouse goes over the left edge or the button, or when the button gets keyboard focus, and goes away when you leave (Escape closes it). The same button pins it again. Ctrl/⌘+B toggles it, and the browser remembers your choice.</p>`,
          es: `<p><strong>Qué hace.</strong> El panel izquierdo del Mapa 3D (búsqueda, qué se ve, relaciones, tamaño, impulsos, agrupar y etiquetas) se pliega como una barra lateral, y el lienzo toma todo el ancho.</p>
<p><strong>Para qué sirve.</strong> Para ver los cerebros más grandes sin perder los filtros: quedan a un gesto.</p>
<p><strong>Cómo se usa.</strong> El botón con el ícono de barra lateral, arriba a la izquierda del lienzo, lo oculta. Plegado, se asoma encima del lienzo al pasar el mouse por el borde izquierdo o por el botón, o al llevarle el foco con el teclado, y se va al salir (Escape lo cierra). El mismo botón lo vuelve a fijar. Ctrl/⌘+B alterna, y el navegador recuerda cómo lo dejaste.</p>`,
        },
        figs: [
          fig('060-3d-panel-collapsed.webp', ['3D map with the left panel folded: only the sidebar button remains at the top left and the canvas takes the width', 'Folded: the canvas takes the width.'], ['Mapa 3D con el panel izquierdo plegado: arriba a la izquierda queda solo el botón de barra lateral y el lienzo toma el ancho', 'Plegado: el lienzo toma el ancho.']),
          fig('060-3d-panel-peek.webp', ['The folded panel peeking over the canvas, with search, brains, layers and relations', 'Peeking over the canvas from the left edge, without moving the map.'], ['El panel plegado asomado encima del lienzo, con la búsqueda, los cerebros, las capas y las relaciones', 'Asomado encima del lienzo desde el borde izquierdo, sin mover el mapa.']),
        ],
      },
      {
        id: 'review-diff',
        title: { en: 'The agent panel diff stays in its box', es: 'El diff del panel del agente queda en su recuadro' },
        body: {
          en: `<p>In <em>To review</em>, «See changes» no longer overflows the agent panel: the diff scrolls inside its box and «Accept all» stays in view.</p>`,
          es: `<p>En <em>A revisar</em>, «Ver los cambios» ya no desborda el panel del agente: el diff scrollea dentro de su recuadro y «Aceptar todo» queda a la vista.</p>`,
        },
        figs: [],
      },
    ],
  },
  {
    v: '0.5.0', date: '2026-11-28', tag: true,
    summary: {
      en: 'Everything you ask the agent now lives behind one <b>Agent</b> button, and any piece of the 3D map can show its full chain, end to end and across brains.',
      es: 'Todo lo que le pedís al agente vive ahora detrás de un solo botón <b>Agente</b>, y cualquier pieza del Mapa 3D muestra su cadena completa, de punta a punta y entre cerebros.',
    },
    features: [
      {
        id: 'agent-button',
        title: { en: 'One Agent button, like a shopping cart', es: 'Un solo botón Agente, como un carrito' },
        body: {
          en: `<p><strong>What it does.</strong> The top bar has a single <b>Agent</b> button. Its number adds up what is waiting to be requested and what is waiting for your review, and it opens a panel with three stages: <em>To request</em>, <em>Working</em> and <em>To review</em>.</p>
<p><strong>What it is for.</strong> One place to follow everything you asked the agent for. It replaces the «Request (N)» tray, the «N new drafts to review» notice and the Drafts tab. Drafts is still there as a detail screen, through «Open the full review».</p>
<p><strong>How to use it.</strong> Add work from any screen, open the panel and pick <em>Request all</em>. While the batch runs, the panel moves to <em>Working</em> by itself; when it finishes with something new, it moves to <em>To review</em>. There you see the changes, accept, discard or request a fix without leaving the screen you are on.</p>`,
          es: `<p><strong>Qué hace.</strong> La barra de arriba tiene un solo botón <b>Agente</b>. Su número suma lo que hay por pedir y lo que hay por revisar, y abre un panel con tres etapas: <em>Por pedir</em>, <em>Trabajando</em> y <em>A revisar</em>.</p>
<p><strong>Para qué sirve.</strong> Un solo lugar para seguir todo lo que le pediste al agente. Reemplaza a la bandeja «Pedido (N)», al aviso «N borradores nuevos para revisar» y a la pestaña Borradores, que sigue como pantalla de detalle con «Abrir la revisión completa».</p>
<p><strong>Cómo se usa.</strong> Sumá trabajo desde cualquier pantalla, abrí el panel y elegí <em>Pedir todos</em>. Mientras corre el lote, el panel pasa solo a <em>Trabajando</em>; cuando termina con algo nuevo, pasa a <em>A revisar</em>. Ahí ves los cambios, aceptás, descartás o pedís corrección sin salir de la pantalla en la que estás.</p>`,
        },
        figs: [
          fig('050-agent-to-request.webp', ['Agent panel on the To request stage, with four files, their recommendation and the estimated cost', 'To request: what you added, with the provider, the model and the estimated cost before sending.'], ['Panel del agente en la etapa Por pedir, con cuatro archivos, su recomendación y el costo estimado', 'Por pedir: lo que sumaste, con el proveedor, el modelo y el costo estimado antes de mandarlo.']),
          fig('050-agent-working.webp', ['Agent panel on the Working stage while a batch of four files runs', 'Working: the batch in progress, with its cost so far and «Cancel all».'], ['Panel del agente en la etapa Trabajando mientras corre un lote de cuatro archivos', 'Trabajando: el lote en curso, con el costo hasta ahora y «Cancelar todo».']),
          fig('050-agent-to-review.webp', ['Agent panel on the To review stage with three drafts and their See changes, Accept and Discard buttons', 'To review: each draft the agent left, with «See changes», «Accept» and «Discard», or «Accept all».'], ['Panel del agente en la etapa A revisar con tres borradores y sus botones Ver los cambios, Aceptar y Descartar', 'A revisar: cada borrador que dejó el agente, con «Ver los cambios», «Aceptar» y «Descartar», o «Aceptar todo».']),
          fig('050-drafts-see-changes.webp', ['Drafts screen showing the changes of a draft field by field', '«Open the full review» leads to the Drafts screen, with every change field by field.'], ['Pantalla Borradores con los cambios de un borrador campo por campo', '«Abrir la revisión completa» lleva a la pantalla Borradores, con cada cambio campo por campo.']),
        ],
      },
      {
        id: 'traceability',
        title: { en: 'Full traceability in the 3D map', es: 'Trazabilidad completa en el Mapa 3D' },
        body: {
          en: `<p><strong>What it does.</strong> In the 3D map, <em>Show full traceability</em> on any node draws the end-to-end chain that goes through it (feature → screen → hook → endpoint → method → table), in both directions and across brains.</p>
<p><strong>What it is for.</strong> To see everything a piece touches, and everything that reaches it, before you change it, with the evidence for each step.</p>
<p><strong>How to use it.</strong> Pick a node in the 3D map (or search for it) and choose <em>Show full traceability</em>. You get two views:</p>
<ul>
<li><b>Diagram (2D)</b>, the default: one neon box per brain with a column per layer. Jumps between brains are drawn in gold with their label. Drag to move, use the wheel to zoom, or «−», «+» and «Fit».</li>
<li><b>In the brains (3D)</b>: each piece in its place, the rest dimmed and the camera framing the brains it touches.</li>
</ul>
<p>Click a piece to open its card: evidence, feature, fidelity, how many features it reaches if it changes, and what is specific to its type (a table’s columns, a method’s walk, an endpoint’s contract…), with «See code», «Trace from here» and «Ask the agent». What the graph doesn’t have is shown as missing. Below, a list gives the evidence <code>repo:path#Ln</code> of each step, the gaps and what was left out. Agents get the same through the new MCP tool <code>trazabilidad</code>.</p>`,
          es: `<p><strong>Qué hace.</strong> En el Mapa 3D, <em>Mostrar trazabilidad completa</em> en cualquier nodo dibuja la cadena de punta a punta que pasa por él (funcionalidad → pantalla → hook → endpoint → método → tabla), en las dos direcciones y entre cerebros.</p>
<p><strong>Para qué sirve.</strong> Para ver todo lo que toca una pieza, y todo lo que llega a ella, antes de cambiarla, con la evidencia de cada paso.</p>
<p><strong>Cómo se usa.</strong> Elegí un nodo en el Mapa 3D (o buscalo) y tocá <em>Mostrar trazabilidad completa</em>. Hay dos vistas:</p>
<ul>
<li><b>Diagrama (2D)</b>, por defecto: una caja neón por cerebro con una columna por capa. Los saltos entre cerebros van en dorado con su rótulo. Arrastrá para moverte, usá la rueda para el zoom, o «−», «+» y «Ajustar».</li>
<li><b>En los cerebros (3D)</b>: cada pieza en su lugar, el resto apagado y la cámara encuadrando los cerebros que toca.</li>
</ul>
<p>Al hacer clic en una pieza se abre su ficha: evidencia, funcionalidad, fidelidad, cuántas funcionalidades alcanza si cambia y lo propio de su tipo (columnas de una tabla, recorrido de un método, contrato de un endpoint…), con «Ver código», «Trazar desde acá» y «Pedir al agente». Lo que el grafo no tiene se dice que falta. Abajo, una lista da la evidencia <code>repo:ruta#Ln</code> de cada paso, los huecos y lo que quedó afuera. Los agentes tienen lo mismo con la herramienta nueva del MCP, <code>trazabilidad</code>.</p>`,
        },
        figs: [
          fig('050-trace-2d.webp', ['Full traceability of the /checkout screen as a 2D diagram, with the card of the selected screen on the right', 'Diagram (2D) of the <code>/checkout</code> screen: 15 pieces in one brain, layer by layer.'], ['Trazabilidad completa de la pantalla /checkout como diagrama 2D, con la ficha de la pantalla elegida a la derecha', 'Diagrama (2D) de la pantalla <code>/checkout</code>: 15 piezas en un cerebro, capa por capa.'], true),
          fig('050-trace-cross-brain.webp', ['Traceability diagram of an endpoint with a gold jump from the tienda brain to the catalogo brain', 'A jump between brains, in gold with its label: <code>tienda</code> calls <code>catalogo</code> over HTTP.'], ['Diagrama de trazabilidad de un endpoint con un salto dorado del cerebro tienda al cerebro catalogo', 'Un salto entre cerebros, en dorado con su rótulo: <code>tienda</code> llama a <code>catalogo</code> por HTTP.']),
          fig('050-trace-3d.webp', ['The same traceability shown In the brains (3D), with the chain lit and the rest of the map dimmed', 'In the brains (3D): the chain lit in its place, the rest dimmed.'], ['La misma trazabilidad vista En los cerebros (3D), con la cadena encendida y el resto del mapa apagado', 'En los cerebros (3D): la cadena encendida en su lugar, el resto apagado.']),
          fig('050-trace-method-card.webp', ['Card of the postPayment method inside the traceability view, with evidence, fidelity and impact', 'The card of a method: evidence, fidelity, impact, its walk and the tables it reads and writes.'], ['Ficha del método postPayment dentro de la trazabilidad, con evidencia, fidelidad e impacto', 'La ficha de un método: evidencia, fidelidad, impacto, su recorrido y las tablas que lee y escribe.']),
          fig('050-trace-card-actions.webp', ['Close-up of a piece card with the See code and Trace from here buttons', 'Close-up of the card, with «See code» and «Trace from here».'], ['Detalle de la ficha de una pieza con los botones Ver código y Trazar desde acá', 'Detalle de la ficha, con «Ver código» y «Trazar desde acá».'], 'narrow'),
          fig('050-trace-list.webp', ['List of the chain by layer: features, screens, hooks and components, files and endpoints', 'The chain by layer, below the card, with the evidence of each step.'], ['Lista de la cadena por capa: funcionalidades, pantallas, hooks y componentes, archivos y endpoints', 'La cadena por capa, debajo de la ficha, con la evidencia de cada paso.'], 'narrow'),
        ],
      },
      {
        id: 'real-agent',
        title: { en: 'Agent batches, tested with a real agent', es: 'Lotes con el agente, probados con un agente real' },
        body: {
          en: `<p>Batches were run against a real agent and three things were fixed: the agent finds the folder of each repo and compiles the right brain; in <em>Working</em>, what is running comes first; and a canceled batch no longer shows a cost of US$ 0.000.</p>`,
          es: `<p>Los lotes se corrieron con un agente real y se arreglaron tres cosas: el agente encuentra la carpeta de cada repo y compila el cerebro correcto; en <em>Trabajando</em>, lo que está corriendo va primero; y un lote cancelado ya no muestra un costo de US$ 0.000.</p>`,
        },
        figs: [],
      },
    ],
  },
  {
    v: '0.4.0', date: '2026-11-27', tag: true,
    summary: {
      en: 'One request to the agent for the whole viewer: from any screen you add work to the same list, send it in batches and see how each item ended. Plus a new Drafts screen to review what the agent wrote.',
      es: 'Un solo pedido al agente para todo el visor: desde cualquier pantalla sumás trabajo a la misma lista, lo mandás en lotes y ves cómo terminó cada ítem. Y una pantalla nueva, Borradores, para revisar lo que escribió el agente.',
    },
    features: [
      {
        id: 'single-request',
        title: { en: 'A single request to the agent', es: 'Un solo pedido al agente' },
        body: {
          en: `<p><strong>What it does.</strong> The «Request (N)» tray in the top bar is visible from every screen. Its panel puts together tests and files to assign, with the estimated cost of each kind and the total. What you had already requested on each screen is kept.</p>
<p><strong>How to use it.</strong> Add work from any screen, open the tray and pick «Request all»: it sends one batch per kind.</p>`,
          es: `<p><strong>Qué hace.</strong> La bandeja «Pedido (N)» de la barra de arriba se ve desde cualquier pantalla. Su panel junta tests y archivos por asociar, con el costo estimado de cada tipo y el total. Lo que ya tenías pedido en cada pantalla se conserva.</p>
<p><strong>Cómo se usa.</strong> Sumá trabajo desde cualquier pantalla, abrí la bandeja y elegí «Pedir todos»: manda un lote por tipo.</p>`,
        },
        figs: [
          fig('040-single-request.webp', ['Request panel with 3 features and 4 files, the estimated cost of each kind and the total', 'One panel for everything: use cases to write and files to assign, with the total cost.'], ['Panel del pedido con 3 funcionalidades y 4 archivos, el costo estimado de cada tipo y el total', 'Un solo panel para todo: casos de uso por escribir y archivos por asociar, con el costo total.']),
        ],
      },
      {
        id: 'unassigned-request',
        title: { en: 'Unassigned: request the agent to assign files', es: 'Sin asociar: pedirle al agente que asocie archivos' },
        body: {
          en: `<p><strong>What it does.</strong> In Unassigned, «Request» on each file, «Request the N» on each folder or «Request the N in the list» adds them to the request, with the estimated cost. «Request all» sends them in batches of up to 30 files per brain, and «Download .md» saves the whole list for any agent.</p>
<p><strong>What it is for.</strong> To finish the catalog (every file linked to a feature) without doing it file by file.</p>`,
          es: `<p><strong>Qué hace.</strong> En Sin asociar, «Pedir» en cada archivo, «Pedir los N» en cada carpeta o «Pedir los N de la lista» los suma al pedido, con el costo estimado. «Pedir todos» los manda en lotes de hasta 30 archivos por cerebro, y «Descargar .md» baja la lista entera para cualquier agente.</p>
<p><strong>Para qué sirve.</strong> Para completar el catálogo (cada archivo asociado a una funcionalidad) sin hacerlo archivo por archivo.</p>`,
        },
        figs: [
          fig('040-unassigned-request.webp', ['Unassigned screen with files marked In the request and the request panel on the right', 'Each file you request shows «✔ In the request»; the panel lists them with their recommendation.'], ['Pantalla Sin asociar con archivos marcados En el pedido y el panel del pedido a la derecha', 'Cada archivo pedido muestra «✔ En el pedido»; el panel los lista con su recomendación.']),
          fig('040-requested-files.webp', ['Request panel with four files to assign, their confidence and the estimated cost', 'The files to assign, with their confidence and the estimated cost.'], ['Panel del pedido con cuatro archivos por asociar, su confianza y el costo estimado', 'Los archivos por asociar, con su confianza y el costo estimado.']),
          fig('040-batch-running.webp', ['Request panel while a batch is running, with a progress bar and Cancel all', 'While a batch runs, what it carries stays locked until it finishes.'], ['Panel del pedido mientras corre un lote, con la barra de avance y Cancelar todo', 'Mientras corre un lote, lo que lleva queda bloqueado hasta que termine.']),
        ],
      },
      {
        id: 'batch-result',
        title: { en: 'How each item ended', es: 'Cómo terminó cada ítem' },
        body: {
          en: `<p><strong>What it does.</strong> When a batch ends, each item says how it ended, the same way on every screen: «✔ Resolved by the agent» with what changed (a new test, a new score, an assigned file, a draft to review), or «It could not resolve it» with the reason the agent gave and «Request again». You see it in the panel and next to each row’s button.</p>
<p><strong>What it is for.</strong> No more reloading: the viewer brings only the new data, on the same screen and at the same scroll. The tray tells you if the batch ended while you were on another screen.</p>`,
          es: `<p><strong>Qué hace.</strong> Al terminar un lote, cada ítem dice cómo terminó, igual en todas las pantallas: «✔ Resuelto por el agente» con lo que cambió (test nuevo, puntaje nuevo, archivo asociado, borrador para revisar) o «No lo pudo resolver» con el motivo que dio el agente y «Pedir de nuevo». Se ve en el panel y junto al botón de cada fila.</p>
<p><strong>Para qué sirve.</strong> Ya no hace falta recargar: el visor trae solo los datos nuevos, en la misma pantalla y el mismo scroll. La bandeja avisa si el lote terminó mientras mirabas otra pantalla.</p>`,
        },
        figs: [
          fig('040-batch-result.webp', ['Finished batch: 2 files resolved and 2 the agent could not resolve, each with its reason and Request again', 'A finished batch: what was resolved, what wasn’t and why, with the actual cost.'], ['Lote terminado: 2 archivos resueltos y 2 que el agente no pudo resolver, cada uno con su motivo y Pedir de nuevo', 'Un lote terminado: lo que se resolvió, lo que no y por qué, con el costo real.'], true),
        ],
      },
      {
        id: 'specs-fidelity-contracts',
        title: { en: 'Specifications, Fidelity and Contracts go to the same request', es: 'Especificaciones, Fidelidad y Contratos van al mismo pedido' },
        body: {
          en: `<ul>
<li><b>Specifications.</b> «Group into use cases», «Write use cases» and the corrections (use cases marked as wrong and wrong rules) no longer open a box to copy: they join the request and go in a batch with «Request all». The agent can only edit feature pages, and the viewer removes from the list what got resolved.</li>
<li><b>Fidelity.</b> No more plans to copy: «Request» on each file, or «Request the N in the list» (with the relationships you tick), adds them to the request. The agent can only declare things in the brain’s folder (<code>calls.yaml</code>, extractors, table pages); after each round the brain is re-indexed and what no longer has the requested gaps leaves the list.</li>
<li><b>Contracts.</b> Each drift problem (calls nobody handles, endpoints nobody calls, fields that don’t match) joins the request with «Request», or per section with «Request the N». The agent fixes the call or declares its target, and what could be deleted it proposes in a note: it never deletes anything. An endpoint that nobody calls on purpose can be marked «Unused on purpose» and leaves the drift (for the MCP too); you can undo it from the same screen.</li>
</ul>`,
          es: `<ul>
<li><b>Especificaciones.</b> «Agrupar en casos de uso», «Escribir casos de uso» y las correcciones (casos marcados como mal y reglas que están mal) ya no abren un recuadro para copiar: se suman al pedido y se mandan en lote con «Pedir todos». El agente solo puede editar las páginas de las funcionalidades, y el visor saca de la lista lo que quedó resuelto.</li>
<li><b>Fidelidad.</b> Ya no hay planes para copiar: «Pedir» en cada archivo, o «Pedir los N de la lista» (con las relaciones que marques), los suma al pedido. El agente solo puede declarar en la carpeta del cerebro (<code>calls.yaml</code>, extractores, páginas de tablas); al terminar cada tanda se reindexa y sale de la lista lo que ya no tiene las faltas pedidas.</li>
<li><b>Contratos.</b> Cada problema de la deriva (llamadas que nadie atiende, endpoints que nadie llama, campos que no coinciden) se suma al pedido con «Pedir», o por sección con «Pedir los N». El agente arregla la llamada o declara su destino, y lo que se podría borrar lo propone en una nota: nunca borra nada. Un endpoint que nadie llama a propósito se marca «Sin uso a propósito» y sale de la deriva (también para el MCP); se deshace desde la misma pantalla.</li>
</ul>`,
        },
        figs: [
          fig('040-fidelity-request.webp', ['Fidelity screen with the relationships to request ticked and files added to the request', 'Fidelity: tick which relationships to request and add the files with «Request».'], ['Pantalla Fidelidad con las relaciones a pedir marcadas y archivos sumados al pedido', 'Fidelidad: marcá qué relaciones pedir y sumá los archivos con «Pedir».']),
          fig('040-contracts-drift.webp', ['Contracts drift with calls nobody handles and endpoints nobody calls, each with Request and Unused on purpose', 'Contracts: each drift problem goes to the request; an endpoint can be marked «Unused on purpose».'], ['Deriva de Contratos con llamadas que nadie atiende y endpoints que nadie llama, cada uno con Pedir y Sin uso a propósito', 'Contratos: cada problema de la deriva va al pedido; un endpoint se puede marcar «Sin uso a propósito».']),
        ],
      },
      {
        id: 'drafts',
        title: { en: 'New Drafts screen', es: 'Pantalla nueva: Borradores' },
        body: {
          en: `<p><strong>What it does.</strong> Shows what the agent left in <code>_drafts/</code> (features, specifications, libraries, technical pages and notes), and what each one changes compared with the current page.</p>
<p><strong>How to use it.</strong> «Accept» and «Accept all» promote it like <code>flowbrain promote</code> (if the brain stops compiling, it is undone and you see the error). «Discard» deletes it, and «Request a fix» sends it back to the agent with your note, through the same request. The bar counts what is pending and the tray tells you when a batch left drafts. Without the server running, it gives you the terminal commands.</p>`,
          es: `<p><strong>Qué hace.</strong> Muestra lo que el agente dejó en <code>_drafts/</code> (funcionalidades, especificaciones, librerías, páginas técnicas y notas), y qué cambia cada uno frente a la página actual.</p>
<p><strong>Cómo se usa.</strong> «Aceptar» y «Aceptar todo» lo promueven como <code>flowbrain promote</code> (si el cerebro deja de compilar, se deshace y se ve el error). «Descartar» lo borra y «Pedir corrección» lo devuelve al agente con tu nota, desde el mismo pedido. La barra cuenta los pendientes y la bandeja avisa cuando un lote dejó borradores. Sin servidor, te da los comandos de terminal.</p>`,
        },
        figs: [
          fig('040-drafts.webp', ['Drafts screen with two drafts; one is open and shows its changes field by field', 'Each draft says whether it is a new page or changes one, and shows the diff field by field.'], ['Pantalla Borradores con dos borradores; uno abierto muestra sus cambios campo por campo', 'Cada borrador dice si es una página nueva o cambia una, y muestra la diferencia campo por campo.'], true),
        ],
      },
      {
        id: 'features-request',
        title: { en: 'Features: request descriptions, use cases and specifications', es: 'Funcionalidades: pedir descripción, casos de uso y especificaciones' },
        body: {
          en: `<p>A feature’s card has «Request description» (business name and description, when they are missing) and «Request use cases and specifications» (the same request as in Specifications: both screens show «✔ In the request»). The catalog has «Request the N» for the ones with no description. With no features at all, each brain has «Request the features». The agent only writes drafts in <code>_drafts/product/</code>, which a person reviews and promotes.</p>`,
          es: `<p>La ficha de una funcionalidad tiene «Pedir descripción» (nombre de negocio y descripción, cuando faltan) y «Pedir casos de uso y especificaciones» (el mismo pedido que en Especificaciones: las dos pantallas muestran «✔ En el pedido»). El catálogo tiene «Pedir las N» para las que no tienen descripción. Sin funcionalidades, cada cerebro tiene «Pedir que proponga las funcionalidades». El agente solo escribe borradores en <code>_drafts/product/</code>, que una persona revisa y promueve.</p>`,
        },
        figs: [
          fig('040-feature-request-description.webp', ['Product page feature card with no description yet and the button already showing In the request', 'A feature with no description: one click adds it to the request.'], ['Ficha de la funcionalidad Product page sin descripción y el botón que ya dice En el pedido', 'Una funcionalidad sin descripción: un clic la suma al pedido.']),
        ],
      },
    ],
  },
  {
    v: '0.3.0', date: '2026-11-27', tag: true,
    summary: {
      en: 'Unassigned gets smarter: each recommendation says how sure it is, you can read the code without leaving the viewer, send the list to the agent and set aside what isn’t product.',
      es: 'Sin asociar se vuelve más útil: cada recomendación dice qué tan segura es, podés leer el código sin salir del visor, mandar la lista al agente y apartar lo que no es de producto.',
    },
    features: [
      {
        id: 'confidence',
        title: { en: 'How sure each recommendation is', es: 'Qué tan segura es cada recomendación' },
        body: {
          en: `<p><strong>What it does.</strong> In Unassigned, each recommended feature says how sure it is (high, medium or low) and why, in the viewer’s language. You can filter by confidence, and «Accept the high-confidence ones» assigns the safest ones in one go, after asking you to confirm.</p>
<p><strong>What it is for.</strong> To assign the obvious files fast and spend your time only on the doubtful ones.</p>`,
          es: `<p><strong>Qué hace.</strong> En Sin asociar, cada funcionalidad recomendada dice qué tan segura es (alta, media o baja) y por qué, en el idioma del visor. Se puede filtrar por confianza, y «Aceptar las de confianza alta» asocia de una vez las más seguras, con confirmación.</p>
<p><strong>Para qué sirve.</strong> Para asociar rápido los archivos obvios y dedicar tu tiempo solo a los dudosos.</p>`,
        },
        figs: [
          fig('030-unassigned-confidence.webp', ['Unassigned files grouped by folder, each with its recommended feature, confidence level and reason', 'Each recommendation with its confidence and its reason, like «imported by 1 file of Product page».'], ['Archivos sin asociar agrupados por carpeta, cada uno con su funcionalidad recomendada, nivel de confianza y motivo', 'Cada recomendación con su confianza y su motivo, como «imported by 1 file of Product page».']),
          fig('030-confidence-filter.webp', ['Unassigned screen with the confidence filter and the Accept the high-confidence ones button', 'The confidence filter and «Accept the high-confidence ones».'], ['Pantalla Sin asociar con el filtro de confianza y el botón Aceptar las de confianza alta', 'El filtro de confianza y «Aceptar las de confianza alta».']),
        ],
      },
      {
        id: 'view-code',
        title: { en: 'View code inline', es: 'Ver código en línea' },
        body: {
          en: `<p>«View code» opens the unassigned file right below its row, without going to your editor (when the viewer is served).</p>`,
          es: `<p>«Ver código» abre el archivo sin asociar debajo de su fila, sin ir al editor (con el visor servido).</p>`,
        },
        figs: [
          fig('030-view-code.webp', ['The code of productos.ts open below its row in the Unassigned list', 'The file opens below its row, with line numbers.'], ['El código de productos.ts abierto debajo de su fila en la lista de Sin asociar', 'El archivo se abre debajo de su fila, con números de línea.']),
        ],
      },
      {
        id: 'send-to-agent',
        title: { en: 'Send to the agent, libraries and new features', es: 'Mandar al agente, librerías y funcionalidades nuevas' },
        body: {
          en: `<p>«Send to the agent» sends the unassigned files to Claude Code, which can only edit its brain’s feature and library pages and leave drafts. Shared code is assigned to a library («Assign to a library…»), or you ask the agent to create one. For a file with no hint you can ask for a new feature, as a draft with use cases and specifications.</p>`,
          es: `<p>«Mandar al agente» manda los archivos sin asociar a Claude Code, que solo puede editar las páginas de funcionalidades y librerías de su cerebro y dejar borradores. El código compartido se asocia a una librería («Asociar a una librería…»), o se le pide al agente que la cree. A un archivo sin pista se le puede pedir una funcionalidad nueva, como borrador con casos de uso y especificaciones.</p>`,
        },
        figs: [
          fig('030-send-to-agent.webp', ['Request for the agent box with the Send to the agent button and the prompt it will send', '«Send to the agent» shows the exact request before sending it, and you can also copy it.'], ['Recuadro del pedido al agente con el botón Mandar al agente y el texto que va a mandar', '«Mandar al agente» muestra el pedido exacto antes de mandarlo, y también se puede copiar.'], true),
        ],
      },
      {
        id: 'not-product',
        title: { en: '«Not product…»', es: '«No es de producto…»' },
        body: {
          en: `<p><strong>What it does.</strong> Marks a file or a folder (tests, configuration, scripts, generated code) as not product, with its reason, and takes it off the list. The mark lives in <code>not-product.yaml</code>, survives re-indexing and can be undone from the same screen.</p>
<p>For agents, <code>sin_asociar</code> (MCP) and <code>flowbrain unassigned</code> count what is marked and add the confidence of each recommendation.</p>`,
          es: `<p><strong>Qué hace.</strong> Marca un archivo o una carpeta (tests, configuración, scripts, generados) como que no es de producto, con su motivo, y lo saca de la lista. La marca queda en <code>not-product.yaml</code>, sobrevive a reindexar y se deshace desde la misma pantalla.</p>
<p>Para los agentes, <code>sin_asociar</code> (MCP) y <code>flowbrain unassigned</code> cuentan lo marcado y suman la confianza de cada recomendación.</p>`,
        },
        figs: [
          fig('030-not-product.webp', ['Not product box for openapi.yaml with What and Why selectors and the Mark as not product button', 'Pick what (the file or its folder) and why, and it leaves the list.'], ['Recuadro No es de producto para openapi.yaml con los selectores Qué y Por qué y el botón para marcarlo', 'Elegí qué (el archivo o su carpeta) y por qué, y sale de la lista.']),
        ],
      },
      {
        id: 'open-viewer',
        title: { en: '«Open the viewer» doesn’t reuse an old viewer', es: '«Abrir el visor» no reusa un visor viejo' },
        body: {
          en: `<p>If a viewer from an earlier FlowBrain version is still running, «Open the viewer» starts a new one on the next port and tells you where the old one is so you can close it.</p>`,
          es: `<p>Si sigue corriendo un visor de una versión anterior de FlowBrain, «Abrir el visor» levanta uno nuevo en el puerto siguiente y avisa dónde está el viejo para que lo cierres.</p>`,
        },
        figs: [],
      },
    ],
  },
  {
    v: '0.2.0', date: '2026-11-27', tag: true,
    summary: {
      en: 'The menu tells you when there is a new version and updates FlowBrain for you. The full analysis now also writes the specifications, and the agent keeps them up to date while it develops.',
      es: 'El menú avisa cuando hay una versión nueva y actualiza FlowBrain por vos. El análisis completo ahora también escribe las especificaciones, y el agente las mantiene al día mientras desarrolla.',
    },
    features: [
      {
        id: 'update',
        title: { en: 'New-version notice and «Update FlowBrain»', es: 'Aviso de versión nueva y «Actualizar FlowBrain»' },
        body: {
          en: `<p><strong>What it does.</strong> The menu (<code>flowbrain</code>) tells you when a newer version is published and recommends updating. «Update FlowBrain» installs it and registers the MCP server again with the new version (<code>flowbrain setup --mcp</code>). If you already have the latest one, it says so and doesn’t reinstall.</p>
<p><strong>What it is for.</strong> So your agent never keeps talking to an old MCP server after an update.</p>`,
          es: `<p><strong>Qué hace.</strong> El menú (<code>flowbrain</code>) avisa cuando hay una versión nueva publicada y recomienda actualizar. «Actualizar FlowBrain» la instala y vuelve a registrar el servidor MCP con la versión nueva (<code>flowbrain setup --mcp</code>). Si ya tenés la última, lo dice y no reinstala.</p>
<p><strong>Para qué sirve.</strong> Para que tu agente no siga hablando con un servidor MCP viejo después de actualizar.</p>`,
        },
        terms: [
          { title: { en: 'flowbrain — the menu with a newer version published', es: 'flowbrain — el menú con una versión nueva publicada' }, lines: { en: MENU_EN, es: MENU_ES } },
          { title: { en: '7. Update FlowBrain', es: '7. Actualizar FlowBrain' }, lines: { en: UPDATE_EN, es: UPDATE_ES } },
        ],
        figs: [],
      },
      {
        id: 'specs-step',
        title: { en: 'The full analysis writes the specifications', es: 'El análisis completo escribe las especificaciones' },
        body: {
          en: `<p>«Analyze the whole project» adds a fourth step: it deduces the specifications of each feature. While developing, the agent adds use cases and specifications to the draft of a new feature, and updates them when an existing feature changes.</p>`,
          es: `<p>«Analizar el proyecto completo» suma un cuarto paso: deduce las especificaciones de cada funcionalidad. Mientras desarrolla, el agente agrega casos de uso y especificaciones al borrador de una funcionalidad nueva, y actualiza las de una que cambia.</p>`,
        },
        figs: [],
      },
      {
        id: 'contracts-ambiguous',
        title: { en: 'Contracts with ambiguous calls', es: 'Contratos con llamadas ambiguas' },
        body: {
          en: `<p>Contracts no longer breaks on an ambiguous call: it lists the candidate endpoints of each pending call.</p>`,
          es: `<p>Contratos ya no se rompe con una llamada ambigua: lista los endpoints candidatos de cada llamada pendiente.</p>`,
        },
        figs: [],
      },
    ],
  },
  {
    v: '0.1.1', date: '2026-11-25', tag: true,
    summary: {
      en: 'The package README on npm is now the same as the repo’s (English and Spanish), with images and links that work on npm.',
      es: 'El README del paquete en npm es el mismo del repo (inglés y castellano), con imágenes y links que funcionan en npm.',
    },
    features: [],
  },
  {
    v: '0.1.0', date: '2026-11-24', tag: false,
    summary: {
      en: 'First published version, as <code>@nicocroce/flowbrain</code> (the command is <code>flowbrain</code>): a knowledge graph of your project that you can see in a viewer and that your agent queries through MCP.',
      es: 'Primera versión publicada, como <code>@nicocroce/flowbrain</code> (el comando es <code>flowbrain</code>): un grafo de conocimiento de tu proyecto que ves en un visor y que tu agente consulta por MCP.',
    },
    note: {
      en: 'The viewer is the same in 0.1.0 and 0.1.1, so these screenshots were taken with 0.1.1.',
      es: 'El visor es el mismo en 0.1.0 y 0.1.1, así que estas capturas se sacaron con la 0.1.1.',
    },
    features: [
      {
        id: 'install',
        title: { en: 'Install and index', es: 'Instalar e indexar' },
        body: {
          en: `<p><code>flowbrain install</code> sets up the project, detects the repositories, builds one or more brains, indexes them and leaves hooks and Claude Code commands in place.</p>
<ul>
<li><b>Deterministic parsers</b> for TypeScript/JavaScript (React, React Native, Vue, Svelte, Astro, Next, Nest, Express), PHP (Laravel, Symfony), OpenAPI, database schemas and infrastructure (Docker, CI, Kubernetes, Helm, Terraform, serverless).</li>
<li><b>Project extractors</b> written by the agent and verified by FlowBrain, for what the parsers don’t understand.</li>
<li><b>Several brains</b> in one project with <code>flowbrain.yaml</code>: queries cross between services.</li>
<li>The PHP grammar ships as <code>.wasm</code> inside the package: installing compiles nothing native.</li>
</ul>`,
          es: `<p><code>flowbrain install</code> configura el proyecto, detecta los repositorios, arma uno o varios cerebros, los indexa y deja hooks y comandos de Claude Code.</p>
<ul>
<li><b>Parsers determinísticos</b> para TypeScript/JavaScript (React, React Native, Vue, Svelte, Astro, Next, Nest, Express), PHP (Laravel, Symfony), OpenAPI, esquemas de base de datos e infraestructura (Docker, CI, Kubernetes, Helm, Terraform, serverless).</li>
<li><b>Extractores del proyecto</b> escritos por el agente y verificados por FlowBrain, para lo que los parsers no entienden.</li>
<li><b>Varios cerebros</b> en un proyecto con <code>flowbrain.yaml</code>: las consultas cruzan entre servicios.</li>
<li>La gramática de PHP viaja como <code>.wasm</code> dentro del paquete: la instalación no compila nada nativo.</li>
</ul>`,
        },
        terms: [{ title: { en: 'Terminal', es: 'Terminal' }, lines: INSTALL }],
        figs: [],
      },
      {
        id: 'mcp',
        title: { en: 'MCP server and Claude Code commands', es: 'Servidor MCP y comandos de Claude Code' },
        body: {
          en: `<p>The MCP server (<code>flowbrain serve</code>) gives your agent 16 tools, plus <code>conexiones</code> when there are several brains. Claude Code gets the commands <code>/flowbrain-study</code>, <code>/flowbrain-index</code>, <code>/flowbrain-features</code>, <code>/flowbrain-specs</code> and <code>/flowbrain-tests</code>.</p>`,
          es: `<p>El servidor MCP (<code>flowbrain serve</code>) le da a tu agente 16 herramientas, más <code>conexiones</code> cuando hay varios cerebros. Claude Code suma los comandos <code>/flowbrain-study</code>, <code>/flowbrain-index</code>, <code>/flowbrain-features</code>, <code>/flowbrain-specs</code> y <code>/flowbrain-tests</code>.</p>`,
        },
        figs: [],
      },
      {
        id: 'viewer',
        title: { en: 'The viewer', es: 'El visor' },
        body: {
          en: `<p>A web viewer on localhost to see what FlowBrain understood: map, features, screens, contracts, specifications, impact, fidelity and batch requests for tests.</p>`,
          es: `<p>Un visor web en localhost para ver lo que entendió FlowBrain: mapa, funcionalidades, pantallas, contratos, especificaciones, impacto, fidelidad y pedido de tests en lote.</p>`,
        },
        figs: [
          fig('010-3d-map.webp', ['3D map with the three brains of the sample project and the golden line between them', '3D map: each brain is a group of repos; the golden lines are calls between brains.'], ['Mapa 3D con los tres cerebros del proyecto de ejemplo y la línea dorada entre ellos', 'Mapa 3D: cada cerebro es un grupo de repos; las líneas doradas son llamadas entre cerebros.'], true),
          fig('010-features.webp', ['Features catalog of the sample project', 'Features: the product catalog, brain by brain.'], ['Catálogo de funcionalidades del proyecto de ejemplo', 'Funcionalidades: el catálogo del producto, cerebro por cerebro.']),
          fig('010-screen.webp', ['The /checkout screen traced end to end, step by step', 'Screens: a screen end to end, from the component to the table.'], ['La pantalla /checkout trazada de punta a punta, paso a paso', 'Pantallas: una pantalla de punta a punta, del componente a la tabla.']),
          fig('010-specifications.webp', ['Specifications screen with what to do next and the counts of use cases with and without tests', 'Specifications: what each feature must satisfy, and what has a test.'], ['Pantalla Especificaciones con lo que falta hacer y los conteos de casos de uso con y sin tests', 'Especificaciones: lo que tiene que cumplir cada funcionalidad, y qué tiene test.']),
          fig('010-impact.webp', ['Impact screen with the pieces of the project and how many depend on each one', 'Impact: pick a piece and see everything that depends on it.'], ['Pantalla Impacto con las piezas del proyecto y cuántas dependen de cada una', 'Impacto: elegí una pieza y mirá todo lo que depende de ella.']),
          fig('010-contracts.webp', ['Contracts screen of the sample project', 'Contracts: what each endpoint receives and returns, and the drift between services.'], ['Pantalla Contratos del proyecto de ejemplo', 'Contratos: qué recibe y devuelve cada endpoint, y la deriva entre servicios.']),
          fig('010-fidelity.webp', ['Fidelity screen with a score per file', 'Fidelity: how reliable the graph is for each file, and what is missing.'], ['Pantalla Fidelidad con un puntaje por archivo', 'Fidelidad: qué tan confiable es el grafo en cada archivo, y qué falta.']),
        ],
      },
    ],
  },
];

