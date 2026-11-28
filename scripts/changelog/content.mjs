// Shared source of the visual changelog (changelog/index.html and changelog/index.es.html).
// One entry per version, newest first. Every text has its English and Spanish version side by side,
// and both pages use the same screenshots from changelog/img/ (named <version prefix>-<what>.webp, e.g. 050-trace-2d.webp).
// Write only what packages/flowbrain/CHANGELOG.md and docs/DECISIONS.md say. Build with: pnpm changelog
//
// fig(src, [altEN, captionEN], [altES, captionES], wide): wide = true spans both columns, 'narrow' caps the height (tall crops).
// A feature has: id, title {en, es}, body {en, es} (HTML), figs [], and optionally terms [] (terminal blocks).
// A version has: v, date, latest (only the newest), tag (false when there is no GitHub release), summary, optional note, features.

export const UI = {
  en: {
    lang: 'en', file: 'index.html', other: 'index.es.html', otherLang: 'es',
    title: 'FlowBrain · Changelog',
    desc: 'What changed in each FlowBrain version, explained with screenshots.',
    h1: 'What’s new in FlowBrain',
    intro: 'Every published version, newest first: what each feature does, what it is for and how to use it.',
    sample: 'Screenshots come from a small sample project (an online shop split into three services: <code>tienda</code>, <code>catalogo</code> and <code>envios</code>), taken with the code of each version. Your project will show its own names.',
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

const fig = (src, en, es, wide) => ({ src, alt: { en: en[0], es: es[0] }, cap: { en: en[1], es: es[1] }, wide });

export const VERSIONS = [
  {
    v: '0.5.0', date: '2026-11-28', latest: true, tag: true,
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

