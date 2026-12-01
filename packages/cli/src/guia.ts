/**
 * Guía para que un modelo indexe un proyecto y decida la comunicación real entre servicios. Es el texto del comando
 * `/flowbrain-index` de Claude Code (lo escribe `flowbrain install`) y lo que imprime `flowbrain evidence --guide`.
 *
 * La indexación mecánica (endpoints, llamadas, tablas, pantallas) la hace la consola y es determinística. Lo que la
 * consola no puede saber es a qué servidor va cada llamada: eso lo decide el modelo leyendo configuración y código, y
 * lo deja escrito en el registro con su evidencia, para que quede revisable.
 *
 * Las guías van siempre en inglés (dec. 214): las lee el modelo. Las claves de YAML/JSON y los valores que FlowBrain
 * lee (`conexiones`, `origen: modelo`, `tipo: negocio`…) quedan en castellano: son el formato del brain.
 */
export const NOMBRE_COMANDO = "flowbrain-index";

export const GUIA_ANALISIS = `---
description: Index this project with FlowBrain and analyze the real communication between its services
---

You are going to index (or reindex) this project with FlowBrain and then analyze, yourself, the real communication
between services. The console does the mechanical part; your job is what the code alone does not say: which service
each call goes to.

$ARGUMENTS

## Rules

- **Never open real environment files** (\`.env\`, \`.env.local\`, \`.env.production\`, \`env.prod\` and similar): they hold
  credentials. Use the example ones (\`.env.example\`, \`.env.sample\`), the configuration in the code, \`docker-compose\`,
  pipelines and proxies. If a value only lives in a real file, ask the user for it.
- **Do not modify the project's repositories.** You edit \`.flowbrain/flowbrain.yaml\`, \`.flowbrain/<brain>/calls.yaml\`
  (steps 7 and 8) and, only to fill a gap
  in the index (step 6), the extraction of a brain in \`.flowbrain/<brain>/_build/\`.
- **Do not declare anything without evidence.** Matching on method and path is not evidence: two APIs can expose the
  same paths. If you cannot determine a destination, do not guess it: it goes on the list of open questions.
- Reply in the user's language.

## Steps

0. **Is the index complete?** \`flowbrain coverage --brain <brain>\` for each brain. If a brain has no \`profile.md\`
   or its coverage is low (screens without calls, endpoints that never reach a table), first study it and complete it
   with \`/flowbrain-study\`: deciding the communication on top of an index with gaps gives a map with gaps.

1. **Index.** From the project folder:
   - If \`.flowbrain/flowbrain.yaml\` does not exist: \`flowbrain install\` (if it asks, one brain per repo).
   - If it exists: \`flowbrain brains apply\` to reindex everything.
   Note which brains were created and how many nodes each one has.

2. **Gather the evidence.** \`flowbrain evidence\` returns, for each calling service and each URL base:
   - \`llamadas\` and \`ejemplos\` with their file and line;
   - \`coincide\`: which services of other brains they match by method and path, and how many match **only** there;
   - \`definiciones\`: where each variable or function of the base is defined;
   - \`declaradas\`: what the registry already says;
   and separately \`disputadas\`: calls that today join nothing because they match in more than one brain, and
   \`candidatas\`: what you have to ask the user before declaring anything (step 4).

3. **Decide each base, from most to fewest calls.** For each one, find which service it really points to:
   - Open the \`definiciones\` and follow the variable to its value: example file, per-environment configuration,
     \`docker-compose\`, pipeline, proxy. \`flowbrain infra --brain <brain>\` lists images, variables and proxies.
   - With the host or the port, find which service listens there: in the other brain's infrastructure (domain, service
     name in compose, exposed port, proxy rules) and in its code (global route prefix, port).
   - Use \`coincide\` as a hint, not as proof: many calls that match **only** one service support it; matching two
     equally says nothing.
   - One base can go to two services (a proxy that routes by prefix): in that case declare it with one connection per
     destination and explain it in \`nota\`.
   - **If the repo's configuration and what is deployed contradict each other** (the docs say one host and a code
     comment another), what is deployed wins. Two ways to see it without credentials:
     - a front's published bundle has its build variables baked in: download the HTML, follow the \`<script>\` tags and
       search for the variable name (\`VITE_API_URL\`, \`NEXT_PUBLIC_…\`) in the chunks;
     - a \`GET\` to a health endpoint or to a path that does not exist identifies the backend by its signature: headers
       (\`Server\`, \`X-Powered-By\`) and the 404 body, compared with the code of each brain (the health handler, the
       "route not found" message). Reads only; never with user data nor against hosts that do not come from the
       project.
     If it still does not add up, or the value only lives in a real environment file, ask the user.

4. **Ask before you declare, then write what was confirmed.** A connection changes what every query answers, and the
   value that settles it usually lives where you must not look (a real environment file): the person knows it and
   answers in one line. So, before writing a single connection:
   - \`candidatas\` (in \`flowbrain evidence\`) has one entry per base that no person has confirmed yet: the suggested
     destination (\`hacia\`; or \`opciones\` when more than one service could serve those calls), what supports it
     (\`apoyo\`), what only a person can say (\`falta\`: the real value of a variable, which of two APIs, a system whose
     repo is not in the project) and the question already written (\`pregunta\`). Complete each one with what you found
     in step 3.
   - **Ask the user about every candidate that is not \`firme\`, all in one round, and wait for the answer.** Use your
     question tool if you have one; otherwise ask in your reply and stop there. Each question says the base and how
     many calls it carries, the relation you detected ("\`CORE_BASE_URL\`, 19 calls from the shop's back, looks like
     it goes to \`core/svc-server\`: is that the relation you expect?"), the evidence in one line, and the data that is
     missing. Offer: yes; no, it goes somewhere else (where); I don't know. Ask for hosts and ports, never for
     credentials, and never write to the registry a value that looks like a secret.
   - A \`firme\` candidate (a value written in the project places the destination in a single brain, which also serves
     those calls) can be declared without asking: list it in the same message so the user can object.
   - A candidate with \`declarada\` was written by a model in an earlier run and nobody confirmed it: ask about it too.
   - **Write according to the answer.** "Yes": declare it with \`origen: persona\` and add to \`evidencia\` what the user
     said ("confirmed by the user: locally CORE_BASE_URL is http://localhost:5500, the core's port"). "It goes
     somewhere else": declare that destination the same way; if that system is not indexed, it is no connection:
     leave it in \`preguntas:\` with what the user said. "I don't know", or nobody there to answer (a run without a
     person): declare only what your own evidence proves, with \`origen: modelo\`, and leave the question in
     \`preguntas:\`; it will be asked again on the next run.
   - Do not ask again about what the registry already has with \`origen: persona\`: \`candidatas\` leaves it out.

   What you write in \`.flowbrain/flowbrain.yaml\`:
   - \`comunicacion\`: leave \`activa: true\` only between brains that really talk to each other; set \`activa: false\`
     where you checked they do not.
   - \`conexiones\`: one for each confirmed destination.

   \`\`\`yaml
   conexiones:
     - desde: web/svc-shop-web
       hacia: api/svc-shop-api
       por: API_URL                # text found in the URL base of those calls
       origen: persona             # the user confirmed it; modelo if nobody could
       evidencia:
         - "shop-web/.env.example#L3"
         - "shop-api/docker-compose.yml#L12"
         - "confirmed by the user: in production API_URL is https://api.shop.test"
       nota: "API_URL points to api.shop.test, which the shop-api compose publishes on port 3000"
   \`\`\`

   - \`internas\`: when the service calls **its own server** (a \`/version.json\`, translations, runtime configuration,
     relative paths on the same host), it is not a connection: it goes to no brain. Declare it like this and those
     calls stop being cross-referenced and stop showing up in \`drift\` as calls without an endpoint. Without \`por\` it
     applies to every relative-URL call; with \`por\`, only to those that carry it in the base or at the start of the path.

   \`\`\`yaml
   internas:
     - de: web/svc-shop-web
       por: /assets                # optional
       origen: modelo
       evidencia:
         - "shop-web/src/version.ts#L8"
       nota: "fetch('/assets/version.json'): served by the front itself, not the API"
   \`\`\`

   What you could not confirm goes to \`preguntas:\` (one sentence per question, with the base and what is missing).
   Do not delete connections that have \`origen: persona\` or no \`origen\`: someone wrote them; if you contradict them,
   say so.

5. **Verify.** \`flowbrain brains viewer\` regenerates the map. Then, for each calling brain,
   \`flowbrain connections --brain <brain>\` and \`flowbrain evidence\` again:
   - the \`disputadas\` must have gone down; the ones left are real open questions;
   - a declared connection with 0 calls is declared wrong or its \`por\` does not match the base: fix it.

6. **Look for improvement opportunities** with what is already indexed:
   - \`flowbrain drift --brain <brain>\`: calls no endpoint serves and endpoints nobody calls (only within the brain:
     for a front that calls another brain, use \`sinDestino\` from \`evidence\`);
   - high \`sinDestino\` on a base: the front calls something no brain exposes (a repo is missing from the index, or
     the call is broken). **Before reporting it, look at a sample:** it may be a parser false positive (a \`fetch\`
     with \`method\` in its options read as GET, the query glued to the path, a catch-all route like \`/{token}\` that
     catches a static file of the front itself);
   - two services with the same routes: \`flowbrain parity <old-svc> <new-svc> --brain <brain>\` if they are in the
     same brain, or compare them with \`coincide\`;
   - hosts hard-coded in the code, URL variables without a definition, bases built with functions that make the
     destination impossible to know;
   - \`flowbrain status --brain <brain>\`: known gaps in the index (undetected screens, unresolved calls).
   - **Gaps in the index: fill them, do not just report them.** If a front has 0 screens (\`connections\` shows
     \`pantallas: 0\` and all its calls come out of the service), or the parser does not understand how routes or calls
     are declared:
     1. look in the code at how they are declared (router, navigator, custom HTTP client);
     2. write a project extractor in \`.flowbrain/<brain>/extractors/<repo-id>/\` that fills in
        \`pantallas\`, \`navegaciones\` or whatever is missing (the contract and the rules are in the \`/flowbrain-study\`
        guide); it runs on its own on every indexing, so it survives \`brains apply\` and \`sync\`;
     3. run \`flowbrain brains apply <brain>\` and \`flowbrain brains viewer\`, and check with \`connections\` that the
        gap closed;
     4. report the pattern as an improvement to FlowBrain's parser (so the next project does not need the extractor).

7. **Complete the traces that break off.** For each brain with endpoints, \`flowbrain calls --brain <brain>\`
   returns the endpoints whose flow never reaches a table and, along their path, the calls the parser could not
   attribute because the receiver has no declared type (an untyped variable, a service fetched from the container by
   name, a dynamic call). Each one comes with \`candidatos\`: the repo's methods with that name.
   - Open the file at the line of the call and determine the receiver's class: follow the variable's assignment, the
     type returned by the method that creates it, the service container configuration (\`services.yaml\`, a
     \`ServiceProvider\`, a module), the base class.
   - If you confirm it, declare it in \`.flowbrain/<brain>/calls.yaml\` (create the file if it does not exist):

     \`\`\`yaml
     llamadas:
       - desde: "repo-shop-api:src/Controller/OrderController.php#OrderController.create"
         linea: 42                    # the line of the call, inside the calling method
         hacia: "repo-shop-api:src/Service/Invoicer.php#Invoicer.issue"
         origen: modelo
         nota: "services.yaml#L12 registers 'invoicer' as App\\Service\\Invoicer"
     \`\`\`

     \`desde\` is the \`desde\` value \`calls\` gave you; \`hacia\` is one of its \`candidatos\`, or the symbol you
     found (\`flowbrain search <Class.method> --brain <brain>\` gives its key \`repo:path#Symbol\`).
   - If you cannot determine it by reading the code, do not declare it: it goes on the list of open questions.
   - Start with \`masRepetidas\`: a single call (an authentication helper, a serializer) can be cutting off dozens
     of flows. Then go on with the most used endpoints, in batches. After each batch:
     \`flowbrain brains apply <brain>\` (reindexes and applies \`calls.yaml\`) and \`flowbrain calls\` again:
     \`sinLlegarATabla\` must go down, and \`declaradas.faltan\` lists the ones that did not get in (symbol or line that
     do not match: fix them). Keep going until no endpoints are left with calls to resolve or until what is left
     cannot be determined.
   - \`sinMetodo\` are endpoints for which the method that serves them was not found: there the gap is in how routes
     are declared; treat it as a gap in the index (step 6).
   - **Generic executors and dynamic dispatch, in any language.** A call made on a parameter or variable whose type is
     an interface, an abstract class, a callable or a generic with several implementations (\`useCase.execute()\` in an
     \`executeUseCase\`, \`handler.handle()\`, \`command.run()\`, \`strategy.apply()\`, a command bus, a mediator
     such as MediatR, a middleware chain, a decorator) does not go to all of them: it goes to the one each caller
     passes. FlowBrain resolves it per call site when it can (TypeScript and PHP: a parameter bound to an injected
     field or \`new X()\`; a Nest-style \`@CommandHandler\` for a bus) and otherwise leaves a step with the notice
     \`unresolved dynamic dispatch\` and the candidates, instead of branching to every implementation. \`flowbrain
     coverage\` counts them in \`despachos\` and \`flowbrain fidelity\` lists them as gaps. **Look for them yourself
     too:** a flow that reaches tables of unrelated features, a method that "calls" dozens of \`execute\`/\`handle\`
     implementations, an endpoint with many more \`lee_de\`/\`escribe_en\` than its code justifies. Find what each
     caller really passes (constructor or container injection, a registry by name, \`new X()\`, a callback) and teach
     it with a project extractor (\`despacho\` and \`liga\`, see \`/flowbrain-study\`); a one-off local variable goes
     in \`calls.yaml\` (\`llamadas\`). Never declare the executor calling every implementation.
   - An endpoint that does not reach a table and has no calls to resolve probably does not touch data: it is not an
     error. Unless it does something outside: check that its trace shows the external effects its code has (a mail, a
     file, a payment, a message, a third-party API); if one is missing or unclassified, complete it with an extractor
     (\`efectos\`, see \`/flowbrain-study\`).
   - **Error path (\`si_falla\`), in any language.** A call made only when something fails (inside a
     \`catch\`/\`except\`/\`rescue\`, a \`.catch(cb)\`, an \`onError\`, a Go \`if err != nil { … }\`) is not a flow
     step: \`recorrido\` and \`trazabilidad\` show it apart (\`siFalla\`), and a piece called mostly like that
     carries \`rol: "manejo_errores"\` (an error adapter, an error logger). Check that an endpoint's trace does not
     show error adapters or error loggers as steps; if it does, the index did not see that the call is on the error
     path (a \`Result\`/\`Either\` branch, a framework's error hook): mark it with an extractor (\`si_falla\`, see
     \`/flowbrain-study\`). And the other way: a real step marked as \`siFalla\` is unmarked with \`quitar\`.
   - **Wrapping (\`envuelve\`), in any language.** What runs before or around an endpoint's handler (middleware,
     guards, interceptors, validation pipes, filters, decorators, a tRPC base procedure, \`before_action\`) is not a
     flow step: \`recorrido\` and \`trazabilidad\` show it apart (\`envueltoPor\`), in order (global → group →
     class → route), each piece with its \`rol\` (\`guarda\`, \`validacion\`, \`log\`, \`manejo_errores\`…) and where
     it is registered. Check two endpoints: an authenticated one must show its auth guard; if a guard, a validation or
     a logger the code registers is missing, or something that is not middleware shows up, declare or remove it with an
     extractor (\`envuelve\` / \`quitar\`, see \`/flowbrain-study\`). In a language FlowBrain cannot read for this
     (\`flowbrain fidelity --signal envoltura\`), declare the whole wrapping.
   When done, \`flowbrain brains viewer\`.

8. **Audit what the parser did not see.** The console only knows the calls it detected: if a module calls the back
   in a way the parser does not understand, it shows up nowhere. Look for it yourself. For each brain with screens,
   in the \`delLadoQueLlama\` section of \`flowbrain calls --brain <brain>\`:
   - \`funcionalidadesSinLlamadas\`: features with screens and no HTTP call in any of them. **Open their code**
     (\`codigo\`): if it calls the back (a custom client, a function that builds the URL, an SDK, a store), it is a gap.
   - \`httpSinRuta\`: HTTP calls the parser saw without being able to determine the path. Open each one and follow how
     it is built.
   - \`pantallasSinLlamadas\`: take a sample of those not covered above and check that they really make no calls.
   - Also, on your own: search the repo for the names of the HTTP client and its wrappers (\`axios\`, \`fetch\`,
     \`HttpClient\`, \`ky\`, \`$fetch\`, the custom client) and compare the modules where they appear against the ones
     that have calls in the index (\`flowbrain connections --brain <brain>\`, \`flowbrain feature <id>\`). A module that
     uses the client and has no calls is a gap.
   What you confirm by reading the code, declare it in \`.flowbrain/<brain>/calls.yaml\`:

   \`\`\`yaml
   http:                              # an outgoing HTTP call the parser did not see or could not route
     - desde: "repo-shop-web:src/rewards/api.ts#rewardsApi.status"
       linea: 30                      # the line of the call, inside that symbol
       metodo: GET
       ruta: "/rewards/status"        # with {param} in the variable segments
       base: "API_URL"                # optional: the variable or host the URL comes from
       origen: modelo
       nota: "request() builds the URL with the route table in routes.ts#L4"
   \`\`\`

   If the call exists but the screen does not reach it (a function passed by reference, a store, an event), declare it
   in \`llamadas:\` (step 7) from the hook or component that triggers it. Then \`flowbrain brains apply <brain>\`
   and \`calls\` again: the feature must drop out of \`funcionalidadesSinLlamadas\`. Report every pattern the parser did
   not understand as a FlowBrain improvement, with a minimal example. Do not skimp on this review: a feature with no
   relations on the map is worse than spending more on reading its code.

9. **Report to the user**, briefly and in this order:
   - **Confirmed:** each declared connection, with its evidence in one line and who confirmed it (the user, or only
     your analysis).
   - **Traces:** how many endpoints now reach their tables and how many calls you declared in \`calls.yaml\`.
   - **Parser gaps:** which features had no calls and now do, and which pattern the parser did not understand.
   - **Open questions:** what you could not determine and what you need the user to answer. If there are none, say so.
   - **Improvement opportunities:** the ones you found, from highest to lowest impact, each with its file.
   - What changed in \`flowbrain.yaml\` and how to open the map: \`open .flowbrain/flowbrain.html\`.
   - If any brain has screens or endpoints but no feature in \`product/\` (\`flowbrain status\` shows it as screens
     without a feature or unpromoted drafts), suggest running \`/flowbrain-features\`.
`;

export const NOMBRE_FUNCIONALIDADES = "flowbrain-features";

/**
 * Guía para que un modelo deduzca y complete las funcionalidades de producto de cada cerebro. Es el texto del comando
 * `/flowbrain-features` (lo escribe `flowbrain install`) y lo que imprime `flowbrain feature --guide`.
 *
 * `flowbrain draft` propone una funcionalidad por carpeta (`features/`, `modules/`, `domains/` o, sin ellas,
 * `pages/`, `screens/`, `views/`), con nombre técnico y sin descripción. Lo que la estructura no dice es qué es cada
 * una para quien la usa, cuáles son la misma con otro nombre y a qué funcionalidad pertenece el código de un back
 * organizado por capas (`Controller/`, `Service/`): eso lo deduce el modelo leyendo pantallas, textos y llamadas.
 */
export const GUIA_FUNCIONALIDADES = `---
description: Deduce and complete the product features of each FlowBrain brain
---

You are going to complete this project's feature catalog in FlowBrain: what the people who use the product can do,
with which screens, endpoints and tables. The console proposes drafts based on the folder structure; your job is to
turn them into product features with a business name, a description and all of their code.

$ARGUMENTS

## Rules

- **Do not modify the project's repositories.** You only write in \`.flowbrain/<brain>/_drafts/product/\` and
  \`.flowbrain/<brain>/product/\`.
- **Do not open real environment files** (\`.env\` and similar).
- **Everything comes from the code.** The name and the description come from what the person using the screen sees
  (titles, i18n texts, menus, routes), from the endpoints it calls and from the tables it touches; never from guessing
  based on a folder name. What you cannot deduce stays in the page's open questions section.
- Do not delete pages in \`product/\` that were already there (someone wrote them): if you contradict them, say so.
- Reply in the user's language. Names and descriptions go in the product's language (the language of its i18n texts).

## Steps

1. **Check the status.** From the project, for each brain (\`flowbrain brains\` lists them):
   \`flowbrain status --brain <brain>\` shows screens and endpoints without a feature and unpromoted drafts.
   If there are no drafts and no pages, run \`flowbrain brains apply\` (reindexes and proposes drafts).
   Also look for a product glossary in the project (domain docs, README, i18n texts): it gives the business names.

2. **Promote the drafts as they are, so you can query them:** \`flowbrain promote <id...> --write --brain <brain>\`
   with the \`feat-*\` ids (only those in \`_drafts/product/\`; the ones in \`technology/\` are a different job). From
   there \`flowbrain feature <id> --brain <brain>\` gives its screens, endpoints, tables and dependencies, and
   \`flowbrain screen <route> --brain <brain>\` each screen end to end.

3. **Build the catalog of each brain**, editing \`.flowbrain/<brain>/product/feat-*.md\`:
   - **Merge duplicates:** two pages that are the same feature (\`game\` and \`games\`, the list and the detail of the
     same thing) become one: add up the paths in \`codigo\`, keep the clearest id and delete the other one.
   - **Group loose screens:** if the drafts came out one per screen (\`pages/Login\`, \`pages/Recover\`,
     \`pages/Register\`), group them into the feature the user recognizes (account access).
   - **Separate what is not product:** navigation containers (drawer, splash, layout) and internal tools are not
     features: delete the page or add its code to the feature they serve. What is exclusive to administration is a
     feature, with its name ("Backoffice: …").
   - **Back organized by layers** (no drafts, or very few): create the features with \`codigo\` pointing to the
     controller files (\`repo-x:src/Controller/PlayerController.php\`), grouped by the front feature that calls their
     endpoints (\`flowbrain connections\`, \`evidence\` and the front's \`feature\` show it). Use the same id that
     feature has in the front's brain: that is how they find each other across brains.
   - Each page: a business \`nombre\` (the technical one goes to \`aliases\`), a one-line \`resumen\` (at most 140
     characters) and the "what it is" section (keep the heading the page already has) in product language: what it
     lets its users do, who uses it and the main flow, with no file or class names. Remove the draft notice and the
     questions you resolved.

4. **Compile and verify.** \`flowbrain compile --brain <brain>\` after each batch (if it does not compile,
   the error says which page to fix). At the end, \`flowbrain status --brain <brain>\`: screens and endpoints
   without a feature must have gone down; review the ones left one by one (is its folder missing from some
   \`codigo\`?). \`flowbrain unassigned --brain <brain>\` lists the files that ended up in no feature, by folder, with
   the recommended feature and the reason: assign the ones that fit (what is marked as shared goes to a \`lib\` page,
   not to a feature). Then \`flowbrain brains viewer\` regenerates the map.

5. **Report to the user**, briefly: how many features each brain ended up with, what you merged or discarded and why,
   the open questions that need an answer from a person, and how to see them:
   \`open .flowbrain/flowbrain.html#/funcionalidades\`.
`;

/**
 * Guía para que un modelo estudie cómo está hecho cada repo y escriba los extractores que completan el índice. Es el
 * texto del comando `/flowbrain-study` y lo que imprime `flowbrain coverage --guide`. La idea: entender primero
 * (framework, rutas, pantallas, llamadas; en el back: endpoints, capas, repositorios, tablas y columnas), y recién
 * entonces escribir un extractor por cada cosa entendida. El modelo interviene una vez; después cada indexación corre
 * el mismo código.
 */
export const NOMBRE_ESTUDIO = "flowbrain-study";

export const GUIA_ESTUDIO = `---
description: Study how each repo is built and write its project profile, the declarative rules that complete the FlowBrain index
---

You are going to study how each repo of this project is built and write, for each one, its **project profile**: a
YAML file of declarative rules that tells FlowBrain what the syntax does not say and is particular to this project
(which piece is in which layer, what declares an endpoint, what is an entry point, how a dispatch reaches its target,
which call is a data access and to which table, what is a guard). FlowBrain applies the rules on every indexing,
without a model and without running anything, counts what each one matched and warns when the profile goes stale.

FlowBrain already reads the **syntax** of TS/JS, PHP, Python, Go, Java, Kotlin, C# and Ruby by itself (symbols, calls
between methods resolved by imports and declared types, the error path, the wrapping of the usual frameworks) and the
routes of FastAPI, Flask, Celery, Spring, ASP.NET, chi, gin/echo/fiber and Rails. The profile is for the
**architecture**: what is particular to this repo.

$ARGUMENTS

## Rules

- **Understand before writing rules.** Do not write a rule until you have read how this repo does it. A rule written
  by analogy with another project matches the wrong things.
- **Rules, not programs.** The profile is data: globs and templates over what the parser read. Write an extractor
  (a program) only for what no rule can express, and say why.
- **Never open real environment files** (\`.env\`, \`.env.local\`, \`.env.production\`, \`env.prod\`).
- **Do not modify the repositories.** Everything you write goes in \`.flowbrain/<brain>/\`.
- **A rule does not guess.** Every rule must match real code; FlowBrain shows each match with its file and line. What a
  rule cannot resolve is reported as a problem, never turned into a relation. A one-off case goes to \`calls.yaml\`.
- **Do not skimp on reading.** An incomplete index is worse than spending more on understanding the code.
- Reply in the user's language.

## Steps

1. **Starting point.** If \`.flowbrain/flowbrain.yaml\` does not exist, \`flowbrain install\`. Then, for each brain,
   \`flowbrain coverage --brain <brain>\` and \`flowbrain profile --brain <brain>\`: coverage is the number to raise;
   \`profile\` says, per repo, which code files no parser and no rule covers yet (\`cobertura.sinCubrir\`) and which
   frameworks FlowBrain already recognized on its own. Note where each one starts.

2. **Study each repo** and write down what you learn in \`.flowbrain/<brain>/profile.md\` (notes for people). Really
   read the code: manifests, the entry point, two or three complete modules end to end. Answer, with an example file
   and line for each answer:

   **If it is a front (web or mobile):** how it routes, what a screen is, how screens navigate, the HTTP client and its
   wrappers, where the paths and the bases come from, how a screen reaches a call.

   **If it is a back:**
   - Language, framework and architecture: which layers exist and what they are called here (controller, use case,
     service, repository, model), and how they are wired (dependency injection, container, factories, static calls).
   - **Endpoints and entry points:** where they are declared (decorators, a routes file, a convention), how the final
     route is built (prefixes, groups, versions), and what else starts work: queues, events, console commands, crons.
   - **Generic executors and dynamic dispatch:** a piece that runs *whatever it is given* (\`executeUseCase({ useCase })\`,
     a command bus, a mediator, \`handler.handle()\`) and how each caller says which implementation it passes (an
     injected field, a name in the container, \`new X()\`, the message type). Check \`flowbrain coverage\`
     (\`despachos.sinResolver\`) and \`flowbrain flow\` on two endpoints that share the executor.
   - **Tables:** the ORM or data access, how to tell which table each access touches and whether it reads or writes.
   - **Layers:** which folders, names, decorators or base classes mark each layer, and which pieces contradict the
     folder they live in (an executor of use cases inside an \`Adapters\` folder is logic, not data).

3. **Write the profile** in \`.flowbrain/<brain>/profiles/<repo-id>.yaml\` (the repo id is the one
   \`flowbrain status\` shows). Validate it with \`flowbrain profile check <file>\` while you write it.

   \`\`\`yaml
   version: 1
   estudio:                       # what you saw: with this FlowBrain detects, without a model, when the profile goes stale
     commit: 1a2b3c4              # the HEAD you studied
     fecha: 2026-11-30
     dependencias: [express, sequelize, awilix]   # all the dependencies of the manifests the profile considers
     archivos: 563                # code files (flowbrain profile → cobertura.archivos)
     cobertura: 0.97              # covered fraction after your rules (flowbrain profile → cobertura)
   capas:                         # first match wins; a piece no rule names follows the naming convention
     - { capa: logica, donde: { simbolo: executeUseCase }, nota: "lives in Adapters/ but runs use cases" }
     - { capa: entrada, donde: { ruta: "src/**/controllers/**" } }
     - { capa: datos, donde: { hereda: "Model" } }
   reglas:
     - id: rutas-api              # endpoint declared by a call (or by an annotation, see below)
       tipo: endpoint
       llamada: "router.get|router.post|router.put|router.delete"
       si: { "{a0}": "/*" }       # only when the first argument looks like a path
       verbo: "{nombre|mayusculas}"
       ruta: "{a0}"
       prefijo: "{origen.a0}"     # the argument of the call that created the receiver (\`r = express.Router("/v1")\`)
       handler: "{a-1}"           # the last argument names the method that serves it
     - id: controladores          # endpoint declared by an annotation, decorator or attribute
       tipo: endpoint
       anotacion: "Get|Post|Put|Delete|Patch"
       verbo: "{nombre|mayusculas}"
       ruta: ["{a0}", "/"]
       prefijo: "{clase@Controller.a0}"   # an argument of an annotation of the class
     - id: colas
       tipo: entrada
       entrada: COLA             # COLA, EVENTO, COMANDO or CRON
       anotacion: "Process|OnQueueEvent"
       nombre: "{a0}"
     - id: bus-comandos
       tipo: despacho
       llamada: "*.commandBus.execute"
       mensaje: "{a0}"            # the class of \`new X(...)\`, of \`X.class\`, or the declared type of the variable
       destino: "{mensaje|sin_sufijo:Command}Handler.handle"
     - id: contenedor
       tipo: inyeccion
       registro: "asClass"        # \`_repo: asClass(PgRepo)\` → \`this._repo.save()\` goes to \`PgRepo.save\`
     - id: ejecutor
       tipo: despacho
       llamada: "executeUseCase"
       mensaje: "{a0.useCase}"    # a field of an object argument, resolved through the container
       destino: "{mensaje}.execute"
     - id: repositorios
       tipo: acceso
       llamada: "*Repository.*"
       lee: "find*|get*|count*"
       escribe: "save|insert*|update*|delete*|remove*"
       tabla: "{receptor|ultimo|sin_prefijo:_|sin_sufijo:Repository|snake|plural}"
     - id: sql-a-mano
       tipo: acceso
       llamada: "*.db.Query*|*.db.Exec*"
       sql: ["{a0}", "{a1}"]      # the first that looks like SQL decides the table and whether it reads or writes
     - id: guardas
       tipo: envoltura
       anotacion: "RequireRole"
       rol: guarda
     - id: no-es-middleware
       tipo: envoltura
       quitar: "executeService*"  # what the text took for middleware and is not
   \`\`\`

   - **Where a rule looks:** \`anotacion\` (decorators, annotations, attributes, Ruby class DSL like \`queue_as\`; on
     the method or its class) or \`llamada\` (\`receiver.name\`; without a dot in the glob, the name alone).
     \`en\` restricts to pieces of a selector; \`si\` adds conditions on the values (\`{ "{a0}": "/*" }\`).
   - **Selectors** (\`donde\`, \`en\`): \`ruta\` (file glob: \`*\` does not cross \`/\`, \`**\` does), \`simbolo\`,
     \`clase\`, \`anotacion\`, \`hereda\` (a base class or interface), \`tipo\` (\`clase\`, \`interfaz\`,
     \`metodo\`, \`funcion\`). Globs accept \`a|b\` alternatives.
   - **Template variables:** \`{a0}\`, \`{a1}\`, \`{a-1}\` (positional arguments), \`{a.name}\` (a named argument),
     \`{a0.field}\` (a field of an object argument), \`{nombre}\` (the annotation or the called name), \`{receptor}\`,
     \`{asignado}\` (what the call is assigned to), \`{simbolo}\`, \`{metodo}\`, \`{clase}\`, \`{controlador}\`
     (the class without \`Controller\`), \`{archivo}\`, \`{origen.a0}\` (an argument of the call that created the
     receiver), \`{clase@Annotation.a0}\`, \`{mensaje}\` (in \`destino\`), \`{sql_tabla}\` (in \`acceso\` with
     \`sql\`). A list of templates takes the first that gives a value.
   - **Filters:** \`mayusculas\`, \`minusculas\`, \`sin_sufijo:X\`, \`sin_prefijo:X\`, \`snake\`, \`kebab\`,
     \`pascal\`, \`camel\`, \`plural\`, \`singular\`, \`ultimo\`, \`primero\`, \`primero_de_lista\`, \`simbolo\`,
     \`si_vacio:X\` (or \`si_vacio:$variable\`), \`reemplazar:A:B\`.
   - **What enters, and with what origin.** Everything a rule adds goes in with \`origen: perfil\` (confidence 0.8,
     between the parser's 0.9 and an extractor's 0.7) and the rule's id: the endpoint, the call between methods (it
     replaces an open dispatch or the method of an interface on the same line, and removes the gap), the access, the
     wrapping, the layer. A rule never overrides a concrete fact the parser read: it reports the contradiction.

4. **Index and measure.** \`flowbrain brains apply <brain>\`, then \`flowbrain profile --brain <brain>\`: per rule,
   \`coincidencias\` (places it matched), \`aportes\` (what it added), \`confirma\` (what the parser already had)
   and \`problemas\` (a target that is not a symbol, a handler with several candidates, a contradiction). The complete
   evidence of each rule is in \`_build/profile/<repo>.json\`. Fix every rule with no matches or with problems, until
   \`cobertura.sinCubrir\` only lists what really is not code of the system. Then fill \`estudio\` with the numbers
   \`flowbrain profile\` gives (dependencies, files, coverage) and the commit: from then on \`status\`, \`coverage\` and
   the MCP say when the profile goes stale (a rule that stops matching, new dependencies, files no rule covers, coverage
   that falls) and which part to study again.
   **Recall against the framework.** If the framework can list its own routes without secrets (\`php bin/console
   debug:router\`, \`php artisan route:list\`, \`rails routes\`, Nest's startup log, an OpenAPI export), save that list
   and run \`flowbrain check --routes <file> --brain <brain>\`: \`faltan\` are routes the graph does not have (a rule
   is missing), \`sobran\` are endpoints the framework does not have (a rule matches too much). If you cannot run it,
   ask the user to.

5. **Only what the profile cannot express: extractors (the old path).** Some things are not a rule over syntax: a
   route table built at runtime, a convention spread across languages, screens of an unsupported UI framework. For
   those, an extractor: a program in \`.flowbrain/<brain>/extractors/<repo-id>/\` that prints JSON. It only runs once
   its content is approved on this machine (\`--approve-extractors\`) and its data enters with \`origen: extractor\`.
   **If the brain already has extractors, migrate them:** for each one, move into the profile everything it does that a
   rule can say (layers, endpoints by annotation or by call, entry points, dispatch by message, container bindings,
   accesses by call or by SQL, guards by annotation, wrappers to remove), index, check with \`flowbrain profile\` that
   the rules give the same (\`confirma\` and \`aportes\`), and delete that part from the extractor. Keep the extractor
   only for what is left, and say in a comment at its top why the profile cannot express it.

   **Contract (extractors).** The program receives the repo path as its first argument, runs from inside it and prints **one JSON**
   to standard output. It can be \`.mjs\`/\`.js\` (Node), \`.py\`, \`.sh\`, \`.rb\` or \`.php\`: use whatever reads that
   code best. It runs with a time limit; on macOS also without network and without being able to write to disk (other
   systems have no sandbox: there it only runs if the person accepts that). It only runs once its content is approved
   on this machine: \`--approve-extractors\` when you index (step 4) approves the ones you just wrote. Every section is
   optional:

   \`\`\`json
   {
     "simbolos":     [{ "archivo": "src/orders/handler.go", "nombre": "OrdersHandler.Create", "tipo": "metodo", "linea": 20, "fin": 41 }],
     "invocaciones": [{ "desde": { "archivo": "src/orders/handler.go", "simbolo": "OrdersHandler.Create" },
                        "hacia": { "archivo": "src/orders/repo.go", "simbolo": "OrdersRepo.Save" }, "linea": 27 }],
     "referencias":  [{ "desde": { "archivo": "src/orders/handler.go", "simbolo": "OrdersHandler.Create" },
                        "hacia": { "archivo": "src/orders/types.go", "simbolo": "OrderStatus" }, "linea": 30 }],
     "endpoints":    [{ "metodo": "POST", "ruta": "/api/orders", "archivo": "src/routes.go", "linea": 12,
                        "handler": { "archivo": "src/orders/handler.go", "simbolo": "OrdersHandler.Create" } }],
     "llamadas":     [{ "archivo": "src/api/orders.ts", "linea": 30, "metodo": "GET", "ruta": "/orders/{id}", "base": "API_URL" },
                      { "archivo": "src/payments/stripe.go", "linea": 18, "metodo": "POST", "ruta": "/v1/charges", "host": "api.stripe.com",
                        "envia": { "amount": "number", "currency": "string", "note?": "string" }, "espera": { "id": "string" } }],
     "pantallas":    [{ "ruta": "/orders", "archivo": "src/routes.tsx", "linea": 8,
                        "componente": { "archivo": "src/orders/Orders.tsx", "simbolo": "Orders" } }],
     "navegaciones": [{ "archivo": "src/orders/Orders.tsx", "linea": 14, "desde": "Orders", "ruta": "/orders/{id}", "tipo": "navega" }],
     "eventos":      [{ "archivo": "src/payments/service.go", "linea": 50, "nombre": "payment.confirmed", "direccion": "publica" }],
     "importa":      [{ "archivo": "lib/orders_page.dart", "importa": ["lib/api/orders_api.dart"] }],
     "componentes":  [{ "archivo": "lib/src/button.dart", "nombre": "PrimaryButton", "linea": 12 }],
     "usos":         [{ "archivo": "lib/orders_page.dart", "linea": 40, "paquete": "company_ui", "simbolo": "PrimaryButton", "desde": "OrdersPage.build" }],
     "accesos":      [{ "archivo": "src/orders/repo.go", "linea": 33, "tabla": "orders", "verbo": "escribe", "columnas": ["status", "total"] }],
     "efectos":      [{ "archivo": "src/notify/mailer.go", "linea": 41, "categoria": "mail", "servicio": "SMTP", "dependencia": "net/smtp",
                        "llamada": "smtp.SendMail", "env": ["SMTP_HOST", "SMTP_USER"] }],
     "invocaciones": [{ "desde": { "archivo": "lib/orders.ex", "simbolo": "Orders.create" },
                        "hacia": { "archivo": "lib/errors.ex", "simbolo": "Errors.to_http" }, "linea": 31, "si_falla": true }],
     "envuelve":     [{ "nombre": "RequireAuth", "rol": "guarda", "archivo": "lib/router.ex", "linea": 12,
                        "simbolo": "Auth.require_auth", "ruta": "/api/*" }],
     "esquema":      [{ "tabla": "orders", "archivo": "src/orders/model.go", "linea": 5,
                        "columnas": [{ "nombre": "id", "tipo": "int", "pk": true }, { "nombre": "note", "tipo": "text", "nulo": true }] }]
   }
   \`\`\`

   - File paths relative to the repo root; lines start at 1; variable segments of a route as \`{param}\`.
   - A **symbol** is a function, method or component with its range (\`linea\`–\`fin\`): that is what lets FlowBrain
     know that a call or an access happens *inside* that method. Declare the ones the parsers do not have.
   - An **invocation** joins two symbols that already exist; the \`linea\` falls inside the caller.
   - **Generic executors (dynamic dispatch).** When a method calls a member of a *parameter* typed with an interface
     (or abstract class, callable, generic) that several classes implement, do **not** join it to all of them as plain
     invocations: that makes every endpoint that uses the executor reach every implementation and its tables. Declare
     it per call site:
     - on the executor, one invocation per implementation with \`"despacho": { "por": "0" }\` (\`por\` is the index of
       the parameter, or \`"0.useCase"\` if it comes inside an object; \`"?"\` if it is a local variable you cannot
       resolve); optional \`llamada\` (\`"useCase.execute"\`) and \`abstracto\` (\`"IUseCase.execute"\`);
     - on each call to the executor, \`"liga": [{ "por": "0", "a": ["src/orders/CreateOrder.java#CreateOrder"] }]\`:
       the concrete class it passes (or its chain with its bases, \`["path#Class", "path#Base"]\`), or
       \`{ "por": "0", "de": "1" }\` when it passes on its own parameter (an executor that wraps another).

     \`\`\`json
     { "desde": { "archivo": "src/UseCaseExecutor.java", "simbolo": "UseCaseExecutor.run" },
       "hacia": { "archivo": "src/CreateOrder.java", "simbolo": "CreateOrder.execute" }, "linea": 9, "despacho": { "por": "0" } }
     { "desde": { "archivo": "src/OrdersController.java", "simbolo": "OrdersController.create" },
       "hacia": { "archivo": "src/UseCaseExecutor.java", "simbolo": "UseCaseExecutor.run" }, "linea": 19,
       "liga": [{ "por": "0", "a": ["src/CreateOrder.java#CreateOrder"] }] }
     \`\`\`

     The flow then goes \`run\` → \`CreateOrder.execute\` for that endpoint only; without a binding it stops with a
     notice. A \`liga\` on a call the parser already saw completes it. When the dispatch is by message type (a
     mediator, \`bus.Send(new CreateOrder())\`), join the caller directly to the handler registered for that message.
     If the parser opened a dispatch to every implementation, remove the wrong ones with
     \`quitar: [{ "tipo": "invocacion", "archivo": "…", "desde": "Executor.run", "hacia": "Other.execute" }]\`.
     With the bindings in place, the trace marks the executor as a **shared executor** (\`transversal\`) and joins each
     caller to what it ran for that caller (\`atajos\`); the viewer's diagram hides it and draws those shortcuts. Without
     them FlowBrain cannot tell which caller goes where and keeps the executor in sight. Cross-cutting utilities (an
     error adapter, a formatter, a logger that touches no data) need nothing from you: they are detected and folded.
   - A **reference** joins a symbol with a type, interface, enum, class or constant it names without calling it
     (declared in \`simbolos\` with \`tipo\` \`tipo\`, \`interfaz\`, \`enum\`, \`clase\` or \`constante\`): with that,
     \`riesgo\` follows a change in a type to whoever uses it.
   - The **endpoint** cites the line where the route is declared. If the route is declared in a routes file and served
     by a method somewhere else (\`r.POST("/x", h.Create)\`, \`path("x/", views.create)\`, \`get "/x", to: "x#create"\`),
     say which one with \`handler\` (a symbol that exists): the flow and the trace start from there. Without
     \`handler\`, the method is the one that contains the line or the one that starts up to 40 lines after it.
   - A **call** with \`host\` goes to that system (a third party, like a payment gateway, or one of your own services by
     its host name); without \`host\`, it is resolved by its path against the known endpoints.
     With \`envia\`, \`query\` and \`espera\` (field → type, \`?\` at the end of the field if it is optional) it says what
     the call sends in the body, in the query and what it reads from the response; optionally \`enviaTipo\`,
     \`queryTipo\`, \`esperaTipo\` with the type name. With that, \`deriva\` compares the fields against the type the back
     declares. If you correct a call the parser had already typed, its fields are kept.
   - A **navigation** says which symbol navigates in \`desde\` (the function or component, the same name as in
     \`simbolos\`); if that is easier, the route of the screen you navigate from (\`"/orders"\`). Without \`desde\`, it
     counts for any screen that reaches that file.
   - An **event** is a message the code publishes or consumes, by its key (the topic, the queue, the event name):
     \`direccion\` \`publica\` or \`consume\`. Publisher and consumer are joined through the queue, and the impact of
     changing the publisher reaches the consumer. If the queue has no page, the draft proposes it.
   - **Importa** declares which repo files a file uses, when the language does not say it in a way FlowBrain reads:
     it lets a screen reach the menus and data it imports.
   - **Components and usages** join a design system (or any UI library) with the screens that draw it, also across
     repos and across brains. \`componentes\`: what the library exports, at the line where it is declared. \`usos\`: what
     a file takes from another package, at the line where it uses it, with \`paquete\` equal to the name in the
     library's manifest (\`package.json\`, \`pubspec.yaml\`, \`go.mod\`…) and \`desde\` the symbol that draws it.
     In TypeScript, Vue, Svelte and Astro the parser already does it (library = package with \`main\`, \`exports\` or
     \`types\`); write it for the rest (Flutter, Kotlin, SwiftUI) or if the library is not recognized on its own.
   - An **access** goes at the line where it happens, inside the method that does it; \`columnas\` only those visible in
     the code. If the parser already detected that access (same file, line, table and verb), yours adds its columns.
     If your extractor only looks for columns and cannot ensure each name is a real table (a CTE, a named subquery),
     add \`"soloColumnas": true\`: it completes the accesses that already exist and creates no new tables. First check
     which line the parser cites for each access (\`_build/extraction/<repo>.json\`) and cite the same one.
     Match the call however it is written: with a type argument (\`Model.findOne<Model>(\`, \`FindAsync<Order>(\`,
     \`query<Row>(\`), split across lines, through optional chaining. A join or include inside a query
     (\`include: [{ model: Other }]\`, \`.Include(x => x.Other)\`, \`JOIN\`) is one **more** access to the other table,
     never the only one: the main table of the query is read too. FlowBrain learns from your accesses which
     \`receiver.operation(\` goes to which table and adds, without columns, the identical calls your pattern missed;
     the file's fidelity then says that their columns are missing, so fix the pattern.
   - **External effects** (\`efectos\`): each call that does something outside the process through a third-party SDK,
     library or API: sends a mail, uploads a file, charges, sends a message or a push, caches, asks an AI model, calls an
     API of another company. \`categoria\` is \`mail\`, \`almacenamiento\`, \`pagos\`, \`mensajeria\`, \`cache\`,
     \`ia\`, \`http_externo\` or \`libreria\`; \`servicio\` the provider (\`SMTP\`, \`AWS S3\`, \`Stripe\`, a host);
     \`dependencia\` the manifest package; \`llamada\` as written; \`env\` the names (never values) of the variables
     that configure the client. Cite the line of the call, inside the method that makes it: that is where the trace
     shows it. FlowBrain already detects them by crossing the manifest dependencies with the clients built from them
     (\`createX()\`, \`new Client()\`, a field, an export, an injected type) in TS/JS, Python, Go, Java/Kotlin and PHP;
     yours replaces the one on the same line (to classify a \`libreria\` it did not recognize, or fix a category) and
     \`quitar\` with \`"tipo": "efecto"\` removes what is not an effect (a pure utility, logging, validation). Write
     them for what it cannot see: an SDK behind a wrapper of the project, a client fetched from a container by name,
     another language.
   - **Error path** (\`si_falla\` on an invocation): a call that only happens when something fails is not a flow
     step, it is what the caller does if it fails (an error adapter, an error log, a rollback, a failure notice).
     FlowBrain marks it by itself in TS/JS and PHP (an ancestor \`catch\`, \`.catch(cb)\`, \`.then(ok, err)\`,
     \`onError\`) and by text in Python (\`except\`), Ruby (\`rescue\`), Go (\`if err != nil { … }\`) and
     Java/Kotlin/C#/Scala/Swift/Dart (\`catch\`), also on your invocations that say nothing. Use
     \`"si_falla": true\` for what it cannot see (a \`Result\`/\`Either\` error branch, \`rescue_from\`, an error
     middleware registered by convention, a language without a reader) and \`"si_falla": false\` or \`quitar\` with
     \`"tipo": "si_falla"\` (\`archivo\` of the caller, optional \`desde\`, \`hacia\`, \`linea\`) for a real step it
     marked wrong. A piece called mostly on the error path gets \`rol: "manejo_errores"\` on its own.
   - **Wrapping** (\`envuelve\`): what runs before or around an endpoint's handler (middleware, guards,
     interceptors, validation pipes, filters, decorators) is the endpoint's wrapping, not a flow step. FlowBrain reads
     it by text where it is registered in the usual frameworks: Express/Koa/Fastify/Hono (\`app.use\`, \`router.use\`,
     route middleware, \`addHook\`, \`preHandler\`), tRPC (\`t.procedure.use(…)\`, base procedures such as
     \`protectedProcedure\`, \`.input(schema)\`), NestJS (\`@UseGuards\`, \`@UseInterceptors\`, \`@UsePipes\`,
     \`@UseFilters\`, \`APP_GUARD\`, \`useGlobal*\`, \`consumer.apply\`), Next.js \`middleware.ts\`, Laravel
     (\`->middleware()\`, groups, Kernel, \`bootstrap/app.php\`), Django (\`MIDDLEWARE\`, decorators, DRF
     \`permission_classes\`), Flask (\`before_request\`), FastAPI (\`Depends\`, \`add_middleware\`, router
     \`dependencies\`), Spring (filters, \`HandlerInterceptor\`, \`@PreAuthorize\`, \`@ControllerAdvice\`), ASP.NET
     (\`app.Use…\`, \`[Authorize]\`, filters, \`RequireAuthorization\`), Go (\`r.Use\`, groups, route middleware,
     handler chains) and Rails (\`before_action\`, \`config.middleware\`). Declare with \`envuelve\` what it does not
     see (another language, a registration built at runtime, a Phoenix \`plug\`): \`nombre\`, where it is registered
     (\`archivo\`, \`linea\`), \`rol\` (\`guarda\`, \`validacion\`, \`log\`, \`manejo_errores\`, \`cors\`, \`parseo\`,
     \`limite\`, \`seguridad\`, \`cache\`, \`transaccion\`, \`middleware\`; by its name if omitted), \`simbolo\` (its
     code in that file, if it is the project's) and which endpoints: \`metodo\` and \`ruta\` (\`*\` at the end for a
     prefix); without \`ruta\`, every endpoint of the package. \`alcance\` (\`global\`, \`grupo\`, \`clase\`,
     \`ruta\`) orders the chain. \`quitar\` with \`"tipo": "envuelve"\` and \`nombre\` (optional \`metodo\`, \`ruta\`)
     removes one it read wrong (a \`.use\` that is a plugin, not middleware).
   - The **schema** of a table cites the line where it is defined (the migration, the model, the generated type), with
     the table's physical name and all its current columns. It replaces whatever a parser read for that table: use it
     for an ORM or a convention FlowBrain does not know, or to correct a misread schema.
   - **Correcting the parser.** A \`llamada\` of yours on a line replaces the ones the parser left on that line (with the
     path, method or base misread). A \`pantalla\` with a route that already exists replaces its component and its
     \`envuelta\` (a layout taken for the page). To delete what the parser made up, \`quitar\`:
     \`[{ "tipo": "llamada", "archivo": "src/api.ts", "linea": 30 }, { "tipo": "pantalla", "ruta": "/{path}/config" }]\`
     (also \`navegacion\`, \`endpoint\` with \`metodo\` and \`ruta\`, \`acceso\` with \`tabla\`, \`evento\` with
     \`nombre\`, \`invocacion\` with \`desde\`, \`hacia\` and \`linea\`, and \`si_falla\`, which only unmarks the error
     path of an invocation). Only what a parser read can be corrected, never what another extractor added; a \`quitar\` that matches
     nothing is rejected. The same applies to \`http\` in \`calls.yaml\`.
   - FlowBrain verifies every piece of data: the file exists, the line exists and is not blank, the symbols exist, and
     the cited line (or the next two) says what the data claims: the symbol's short name in its declaration, the name of
     what is called in an invocation, the last literal segment of the path or the HTTP method in an endpoint (any
     segment, the method or the base in a call), the table or its model in an access, the name in a wrapping. Compute
     the lines from the code every time, never hard-code them: a shifted line is rejected. Whatever does not pass is
     discarded, and what passes enters with \`origen: extractor\` (lower confidence than the parser).

   Test each extractor on its own before indexing:
   \`node .flowbrain/<brain>/extractors/<repo-id>/30-calls.mjs /path/to/the/repo | head -c 2000\`.

   Test each extractor on its own before indexing:
   \`node .flowbrain/<brain>/extractors/<repo-id>/30-calls.mjs /path/to/the/repo | head -c 2000\`, and index with
   \`flowbrain brains apply <brain> --approve-extractors\`: \`flowbrain coverage\` → \`extractores\` says how much it
   accepted and rejected, with the reason.

6. **Verify that what was declared is true, not just that it is a lot.** For each rule (and each extractor), pick ten
   pieces of its evidence (\`flowbrain profile\`) at random and check each one by opening the file at that line. If any
   is wrong, the rule is wrong: fix it.
   More is not better: an endpoint whose flow reaches tables its code never touches is a false path (usually an open
   dynamic dispatch, see step 2), and it is worse than a gap. Compare two endpoints that share a generic executor:
   each one must reach only its own tables.
   **Audit the external effects too.** \`flowbrain fidelity --signal efectos\` lists the calls to third-party
   dependencies the index could not classify: read each one and classify it (\`efectos\`) or remove it (\`quitar\`).
   Then look for what it did not see: a method whose card says "touches no table and calls no external system" but
   whose code sends a mail, uploads a file, charges or calls another company's API is a missing effect. Check every
   detected one by opening the line: logging, a pure utility or a call to another service of the system (that one is an
   endpoint) is not an effect.
   **Audit the error path too.** In \`flowbrain flow\` of two endpoints, error adapters, error loggers or rollbacks
   must be under \`siFalla\`, never as steps (\`n\`); and every \`siFalla\` must really be inside an error branch.
   \`flowbrain coverage\` (\`caminoDeError\`) counts them, lists the pieces with \`rol: "manejo_errores"\` and the
   files whose language FlowBrain cannot read for this (\`sinLector\`, \`flowbrain fidelity --signal errores\`).
   **Audit the wrapping too.** In \`flowbrain flow\` of an authenticated endpoint and a public one, \`envueltoPor\`
   must show the guard on the first and not on the second, in the order the framework runs them; open the line of
   each piece. \`flowbrain coverage\` (\`envoltura\`) says how many endpoints have a wrapping, how many endpoints each
   piece wraps (a guard that wraps every endpoint of a package with public ones is a sign of a misread scope) and the
   files whose language FlowBrain cannot read for this (\`sinLector\`, \`flowbrain fidelity --signal envoltura\`).
   Then leave **checks** in \`.flowbrain/<brain>/checks.yaml\`: facts you verified by hand that must keep showing up
   on every indexing. \`coverage\` warns when one stops holding.

   \`\`\`yaml
   controles:
     - { tipo: endpoint, metodo: POST, ruta: "/api/login" }
     - { tipo: pantalla, ruta: "/login" }
     - { tipo: llamada, archivo: "src/features/auth/api.ts", metodo: POST, ruta: "/login" }
     - { tipo: traza, endpoint: "POST /api/login", tabla: "user", nota: "login updates the user's token" }
     - { tipo: alcanza, pantalla: "/login", metodo: POST, ruta: "/login", nota: "the screen reaches the call" }
   \`\`\`

   Leave at least five per brain, and include complete traces: they are the ones that prove the whole path exists.
   In a back, \`traza\` (endpoint → table); in a front, \`alcanza\` (screen → call).

   **Pieces of no known type.** If the system has something that is not a screen, endpoint, service, table or queue
   (a scheduled job, a worker, an incoming webhook, a bucket), write its page by hand in
   \`.flowbrain/<brain>/technology/<type>-<name>.md\` with a custom lowercase \`tipo\` (\`job\`, \`worker\`,
   \`bucket\`) and its relations (\`escribe_en\`, \`lee_de\`, \`llama_a\`, \`publica_en\`, \`consume_de\`). It compiles like
   any other node: it appears in the index, on the 3D map with its own color and in the impact in both directions. Do
   not use a custom type for something that already has one: what is an endpoint or a table goes with its own.

7. **Join the brains.** What is imported by package name is already joined on its own: FlowBrain reads each repo's
   manifests (\`package.json\`, \`go.mod\`, \`pubspec.yaml\`, \`composer.json\`…), knows which package each one publishes
   and who declares it as a dependency, and joins screens with the design-system components they draw
   (\`flowbrain connections\`, under \`porPaquetes\`). If a repo uses a library from another one and it does not show up
   there, find out why (an alias, a package without a name, a language the parser does not read) and complete it with
   \`componentes\` and \`usos\`. With complete indexes, continue with \`/${NOMBRE_COMANDO}\` (which service each call
   goes to) and \`/${NOMBRE_FUNCIONALIDADES}\` (the product features). At the end, \`flowbrain brains viewer\`.

8. **Report to the user**, briefly:
   - Per brain: coverage before and after, in a table.
   - What you understood about each repo that FlowBrain did not know, in two or three lines, and which rules you wrote
     (and which extractors are left, and why the profile could not express them).
   - What was left undetermined and why.
   - The patterns worth adding to FlowBrain's parsers, each with a minimal example.
   - That the profile, the checks (and any extractor left) are in \`.flowbrain/<brain>/\`, can be read and versioned,
     and apply on their own on every indexing, without a model; \`status\` and \`coverage\` say when the profile goes
     stale and which part to study again. It is never regenerated on its own.
`;

export const NOMBRE_ESPECIFICACIONES = "flowbrain-specs";

/**
 * Guía para que un modelo deduzca las especificaciones de cada funcionalidad: qué tiene que cumplirse, en llano, con el
 * archivo que lo cumple y el caso de test que lo verifica. Es el texto del comando `/flowbrain-specs` (lo escribe
 * `flowbrain install`) y lo que imprime `flowbrain specs --guide`.
 *
 * El índice sabe qué tests tiene cada funcionalidad y cómo se llama cada caso; lo que no sabe es qué regla de negocio
 * hay detrás de un caso ni qué reglas viven en el código sin test. Eso lo lee el modelo y lo confirma una persona.
 */
export const GUIA_ESPECIFICACIONES = `---
description: Deduce the business and product specifications of each FlowBrain feature
---

You are going to write the use cases and the specifications of this project's features in FlowBrain. A use case is
something someone can do with the product ("Vote for the player of the match"); each specification is a requirement
that must hold for that use case to pass, stated the way someone from business or product would say it, with the file
that fulfills it and the test case that verifies it. A person reads them in the viewer and flags what is wrong.

$ARGUMENTS

## Rules

- **Do not modify the project's repositories.** You only edit \`.flowbrain/<brain>/product/feat-*.md\`, or the draft
  \`.flowbrain/<brain>/_drafts/product/feat-*.md\` when the feature is new and still a draft (it gets promoted with them).
- **Do not open real environment files** (\`.env\` and similar).
- **Everything comes from the code and the tests.** A specification you cannot point to in a file does not go in.
  Whatever looks like a rule but you cannot find where it is fulfilled goes to the page's open questions section.
- **In plain language.** One sentence someone who does not program understands, affirmative and checkable: "You cannot
  pay with an expired card", "The list shows the newest orders first". No class, file or endpoint names in the text:
  those go in \`archivos\`.
- **One rule per specification.** If a test case checks two things, they are two specifications with the same test.
- **Do not change a \`confirmada\` specification**: a person reviewed it. If the code contradicts it, say so.
- **Every specification goes in a use case**, and in only one. A use case groups the rules of a single action.
- **The same use case in another brain carries the same \`id\`**: if the voting screen is in \`web\` and the API that
  stores the vote in \`newapi\`, both pages have \`casos: - id: vote-mvp\` with their own specifications. Before
  creating a use case, check whether the same feature in another brain already has it
  (\`flowbrain specs <feat> --brain <other>\`) and use its \`id\` and its \`nombre\`.
- **A use case with \`problema\`** was flagged as wrong by a person: fix what it says (the use case, its
  specifications, its files or tests) and delete \`problema\`. If you disagree, leave it and explain why in the report.
- **A rule with \`hallazgo\`** was left by an agent that tried to test it (\`flowbrain specs --findings\`). If its
  \`decision\` is \`regla_mal\`, a person said the code is right and the rule is not: fix the rule's \`texto\` (or delete
  it, if it no longer applies) according to what \`hoy\` says and delete the \`hallazgo\`; its test is then requested
  again. With \`codigo_mal\` or no decision, do not touch it: it belongs to development or a person decides it. The
  product's code is not changed from here.
- Do not make up tests: \`tests\` only names test cases that exist. A specification without a test is useful data, not
  an error.
- **\`manual\`** is written by a person who decides to test a rule by hand: do not touch it. To write the missing tests
  there is \`/flowbrain-tests\` (\`flowbrain specs --guide-tests\`).
- Reply in the user's language. The text of each specification goes in the product's language.

## What each type means

- \`negocio\` (business): a rule that holds even if the screen changes. Limits, permissions, calculations, valid
  states, what is stored and when ("A cancelled order cannot be paid again").
- \`producto\` (product): how the product behaves for the person using it. What they see, what they can do, what
  happens when something fails ("If the payment fails, the cart stays as it was and the reason is shown").

## Steps

1. **Check the status.** First what was flagged as wrong: \`flowbrain specs --problems --brain <brain>\` in each brain.
   That comes before everything else. Then, from the project, for each brain (\`flowbrain brains\` lists them):
   \`flowbrain specs --brain <brain>\` lists each feature with how many specifications it has, how many test cases
   and how many of those test cases still verify none. If there are no features, first \`/flowbrain-features\`.
   Start with the ones with the most test cases without a specification. If the user named features, only those.

2. **For each feature**, gather where the rules come from:
   - \`flowbrain specs <feat> --brain <brain>\`: the ones it already has and the loose test cases, each with its
     file and line.
   - \`flowbrain feature <feat> --brain <brain>\`: screens, endpoints, tables and test files.
   - **Read the tests**: the name of the test case and its \`expect\`/\`assert\` state the rule. Several test cases that
     check the same thing with different data are a single specification with several tests.
   - **Read the code that has no test**: validations, guards and conditions along the flow of each endpoint
     (\`flowbrain flow "<METHOD /route>"\`) and on each screen (\`flowbrain screen <route>\`): permissions, limits,
     states, error messages. Those are the specifications without a test.
   - **Only the path that really runs.** A generic executor, handler, bus, mediator or strategy (in any language) runs
     one implementation per caller. If a flow shows a step with \`unresolved dynamic dispatch\`, or reaches use cases
     and tables that belong to other features, open the caller to see which implementation it passes and deduce the
     rules from that one only: a rule from another endpoint's use case is not this feature's. Report the open dispatch
     (\`flowbrain fidelity\` lists it) so it gets resolved with an extractor.

3. **Write them** in the frontmatter of \`.flowbrain/<brain>/product/<feat>.md\`:

   \`\`\`yaml
   especificaciones:
     - id: expired-card               # short, unique within the feature; do not change it afterwards
       texto: You cannot pay with an expired card.
       tipo: negocio                  # negocio | producto
       archivos:                      # where it is fulfilled; with #Ln if you know the line
         - repo-shop:src/payments/validate-card.ts#L18
       tests:                         # "repo:path::test case name", or "repo:path" for the whole file
         - repo-shop:tests/payments/validate-card.test.ts::rejects an expired card
       estado: propuesta
   \`\`\`

   The test case name goes exactly as \`flowbrain specs <feat>\` lists it (without the \`(L12)\`). Between 3 and 15
   per feature is usually enough: the rules someone from product would recognize, not one per \`if\`.

   And the use cases, on the same page:

   \`\`\`yaml
   casos:
     - id: pay-order                  # the same id in the front and in the API that serves it
       nombre: Pay for an order by card
       quien: Customer with an open order
       especificaciones: [expired-card, cart-intact-on-failure]
   \`\`\`

   The name starts with a verb and says what the person achieves. If there already are specifications without a use
   case (\`especificacionesSinCaso\` in \`flowbrain specs <feat>\`), group them into use cases without changing their
   text.

4. **Compile and review.** \`flowbrain compile --brain <brain>\` (if it does not compile, the error says
   which line to fix). Then \`flowbrain specs <feat> --brain <brain>\`: each use case comes with its \`estado\`
   (\`cumplido\`, \`sin_test\`, \`sin_codigo\`) and no \`especificacionesSinCaso\` must be left. \`rotos\` are references the
   index did not find (misspelled path, test case with another name): fix them. Review the \`casosSinEspecificacion\`
   that are left: is a specification missing, or does the test case check a technical detail that is not a
   requirement?

5. **Report to the user**, briefly: per feature, how many use cases ended up fulfilled and which ones have no test
   (and which are the riskiest to leave that way), what you fixed of what was flagged as wrong, and the open
   questions. They review it in the viewer, on the Specifications screen, and flag with the "this is wrong" button
   whatever does not add up for them.
`;

export const NOMBRE_TESTS = "flowbrain-tests";

/**
 * La guía `/flowbrain-tests` (resolver reglas con un test o con un informe) vive en core: el visor la lleva en el `.md`
 * que se descarga de «Tests pedidos». Es lo que imprime `flowbrain specs --guide-tests` y lo que sigue el agente del visor.
 */
export { GUIA_TESTS } from "@flowbrain/core";
