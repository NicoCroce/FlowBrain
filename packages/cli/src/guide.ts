import { ENGINES_HOW } from "./engine-guide.js";

/**
 * Guide for a model to index a project and decide the real communication between services. It is the text of the
 * Claude Code command `/flowbrain-index` (written by `flowbrain install`) and what `flowbrain evidence --guide` prints.
 *
 * Mechanical indexing (endpoints, calls, tables, screens) is done by the console and is deterministic. What the
 * console cannot know is which server each call goes to: the model decides that by reading configuration and code, and
 * writes it in the registry with its evidence, so it stays reviewable.
 *
 * Guides are always in English (dec. 214): the model reads them. The YAML/JSON keys and the values FlowBrain
 * reads (`connections`, `origin: model`, `type: business`…) are the brain's format.
 */
export const COMMAND_NAME = "flowbrain-index";

export const ANALYSIS_GUIDE = `---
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

0. **Is the index complete?** \`flowbrain coverage --brain <brain>\` for each brain. If a repo has no project profile
   (\`flowbrain profile --brain <brain>\`) or its coverage is low (screens without calls, endpoints that never reach a table), first study it and complete it
   with \`/flowbrain-study\`: deciding the communication on top of an index with gaps gives a map with gaps.

1. **Index.** From the project folder:
   - If \`.flowbrain/flowbrain.yaml\` does not exist: \`flowbrain install\` (if it asks, one brain per repo).
   - If it exists: \`flowbrain brains apply\` to reindex everything.
   Note which brains were created and how many nodes each one has.

2. **Gather the evidence.** \`flowbrain evidence\` returns, for each calling service and each URL base:
   - \`calls\` and \`examples\` with their file and line;
   - \`matches\`: which services of other brains they match by method and path, and how many match **only** there;
   - \`definitions\`: where each variable or function of the base is defined;
   - \`declared\`: what the registry already says;
   and separately \`disputed\`: calls that today join nothing because they match in more than one brain, and
   \`candidates\`: what you have to ask the user before declaring anything (step 4);
   \`unconfirmed\`: calls that today are joined without a declared connection, only because one single indexed brain has
   that method and path. The map draws them as "probable": the right service may simply not be indexed.

3. **Decide each base, from most to fewest calls.** For each one, find which service it really points to:
   - Open the \`definitions\` and follow the variable to its value: example file, per-environment configuration,
     \`docker-compose\`, pipeline, proxy. \`flowbrain infra --brain <brain>\` lists images, variables and proxies.
   - With the host or the port, find which service listens there: in the other brain's infrastructure (domain, service
     name in compose, exposed port, proxy rules) and in its code (global route prefix, port).
   - Use \`matches\` as a hint, not as proof: many calls that match **only** one service support it; matching two
     equally says nothing.
   - One base can go to two services (a proxy that routes by prefix): in that case declare it with one connection per
     destination and explain it in \`note\`.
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
   - \`candidates\` (in \`flowbrain evidence\`) has one entry per base that no person has confirmed yet: the suggested
     destination (\`toward\`; or \`options\` when more than one service could serve those calls), what supports it
     (\`support\`), what only a person can say (\`missing\`: the real value of a variable, which of two APIs, a system whose
     repo is not in the project) and the question already written (\`question\`). Complete each one with what you found
     in step 3.
   - **Ask the user about every candidate that is not \`firm\`, all in one round, and wait for the answer.** Use your
     question tool if you have one; otherwise ask in your reply and stop there. Each question says the base and how
     many calls it carries, the relation you detected ("\`CORE_BASE_URL\`, 19 calls from the shop's back, looks like
     it goes to \`core/svc-server\`: is that the relation you expect?"), the evidence in one line, and the data that is
     missing. Offer: yes; no, it goes somewhere else (where); I don't know. Ask for hosts and ports, never for
     credentials, and never write to the registry a value that looks like a secret.
   - A \`firm\` candidate (a value written in the project places the destination in a single brain, which also serves
     those calls) can be declared without asking: list it in the same message so the user can object.
   - A candidate with \`declared\` was written by a model in an earlier run and nobody confirmed it: ask about it too.
   - **Write according to the answer, with the command.** Each candidate that is not \`firm\` is a question of
     \`flowbrain questions --json\` (\`source: connection\`, with its \`id\`), whether or not anybody wrote it down.
     "Yes": \`flowbrain questions answer <id> yes\` declares it with \`origin: person\`, adds the evidence and
     switches on the communication between the two brains. "It goes somewhere else":
     \`flowbrain questions answer <id> <brain/svc-id>\` declares that destination the same way. A system that is not
     indexed, or anything else the user said: \`flowbrain questions answer <id> "<their words>"\` keeps it in
     \`questions:\` as what a person said; it is no connection and it is not asked again. Then add to that
     connection's \`evidence\`, by hand, the detail the user gave ("locally CORE_BASE_URL is http://localhost:5500,
     the core's port"). "I don't know", or nobody there to answer (a run without a person): declare only what your own
     evidence proves, with \`origin: model\`; the question stays in the list by itself and is asked again on the
     next run, by you or by FlowBrain's own menu.
   - **Leave no \`unconfirmed\` without a decision.** Those with a base are already among the \`candidates\`. Those of a
     relative URL (\`base\` empty) are not: open the examples, and look for the proxy or the server that serves that
     front. If its own server answers, it is \`internal\`; if a proxy sends them to the other brain, declare the
     connection without \`by\` only when the service has no other destination (without \`by\` it applies to all its calls);
     if you cannot tell, ask the user in the same round.
   - Do not ask again about what the registry already has with \`origin: person\`: \`candidates\` leaves it out.

   What you write in \`.flowbrain/flowbrain.yaml\`:
   - \`communication\`: leave \`active: true\` only between brains that really talk to each other; set \`active: false\`
     where you checked they do not.
   - \`connections\`: one for each confirmed destination.

   \`\`\`yaml
   connections:
     - from: web/svc-shop-web
       toward: api/svc-shop-api
       by: API_URL                # text found in the URL base of those calls
       origin: person             # the user confirmed it; model if nobody could
       evidence:
         - "shop-web/.env.example#L3"
         - "shop-api/docker-compose.yml#L12"
         - "confirmed by the user: in production API_URL is https://api.shop.test"
       note: "API_URL points to api.shop.test, which the shop-api compose publishes on port 3000"
   \`\`\`

   - \`internal\`: when the service calls **its own server** (a \`/version.json\`, translations, runtime configuration,
     relative paths on the same host), it is not a connection: it goes to no brain. Declare it like this and those
     calls stop being cross-referenced and stop showing up in \`drift\` as calls without an endpoint. Without \`by\` it
     applies to every relative-URL call; with \`by\`, only to those that carry it in the base or at the start of the path.

   \`\`\`yaml
   internal:
     - of: web/svc-shop-web
       by: /assets                # optional
       origin: model
       evidence:
         - "shop-web/src/version.ts#L8"
       note: "fetch('/assets/version.json'): served by the front itself, not the API"
   \`\`\`

   - \`external\`: when the service calls one **outside the project** (a payment provider, another team's system), it
     goes to no brain either: with this those calls are no gap in \`fidelity\` nor drift. \`by\` is the URL base as the code
     writes it, or what tells it apart; \`note\`, what the service is. An answer in \`questions:\` that says it is external
     already counts: do not ask it again.

   \`\`\`yaml
   external:
     - of: web/svc-shop-web
       by: PAYMENTS_URL
       origin: model
       note: "the payment provider"
   \`\`\`

   What you could not confirm goes to \`questions:\` (one sentence per question, with the base and what is missing).
   Do not delete connections that have \`origin: person\` or no \`origin\`: someone wrote them; if you contradict them,
   say so.

5. **Verify.** \`flowbrain brains viewer\` regenerates the map. Then, for each calling brain,
   \`flowbrain connections --brain <brain>\` and \`flowbrain evidence\` again:
   - the \`disputed\` must have gone down; the ones left are real open questions;
   - \`unconfirmed\` must be empty, or each one left must be among the open questions: say which ones in your answer;
   - a declared connection with 0 calls is declared wrong or its \`by\` does not match the base: fix it.

6. **Look for improvement opportunities** with what is already indexed:
   - \`flowbrain drift --brain <brain>\`: calls no endpoint serves and endpoints nobody calls (only within the brain:
     for a front that calls another brain, use \`noTarget\` from \`evidence\`);
   - high \`noTarget\` on a base: the front calls something no brain exposes (a repo is missing from the index, or
     the call is broken). **Before reporting it, look at a sample:** it may be a parser false positive (a \`fetch\`
     with \`method\` in its options read as GET, the query glued to the path, a catch-all route like \`/{token}\` that
     catches a static file of the front itself);
   - two services with the same routes: \`flowbrain parity <old-svc> <new-svc> --brain <brain>\` if they are in the
     same brain, or compare them with \`matches\`;
   - hosts hard-coded in the code, URL variables without a definition, bases built with functions that make the
     destination impossible to know;
   - \`flowbrain status --brain <brain>\`: known gaps in the index (undetected screens, unresolved calls).
   - **Gaps in the index: fill them, do not just report them.** If a front has 0 screens (\`connections\` shows
     \`screens: 0\` and all its calls come out of the service), or the parser does not understand how routes or calls
     are declared:
     1. look in the code at how they are declared (router, navigator, custom HTTP client);
     2. write a project extractor in \`.flowbrain/<brain>/extractors/<repo-id>/\` that fills in
        \`screens\`, \`navigations\` or whatever is missing (the contract and the rules are in the \`/flowbrain-study\`
        guide); it runs on its own on every indexing, so it survives \`brains apply\` and \`sync\`;
     3. run \`flowbrain brains apply <brain>\` and \`flowbrain brains viewer\`, and check with \`connections\` that the
        gap closed;
     4. report the pattern as an improvement to FlowBrain's parser (so the next project does not need the extractor).

7. **Complete the traces that break off.** For each brain with endpoints, \`flowbrain calls --brain <brain>\`
   returns the endpoints whose flow never reaches a table and, along their path, the calls the parser could not
   attribute because the receiver has no declared type (an untyped variable, a service fetched from the container by
   name, a dynamic call). Each one comes with \`candidates\`: the repo's methods with that name.
   - Open the file at the line of the call and determine the receiver's class: follow the variable's assignment, the
     type returned by the method that creates it, the service container configuration (\`services.yaml\`, a
     \`ServiceProvider\`, a module), the base class.
   - If you confirm it, declare it in \`.flowbrain/<brain>/calls.yaml\` (create the file if it does not exist):

     \`\`\`yaml
     calls:
       - from: "repo-shop-api:src/Controller/OrderController.php#OrderController.create"
         line: 42                    # the line of the call, inside the calling method
         toward: "repo-shop-api:src/Service/Invoicer.php#Invoicer.issue"
         origin: model
         note: "services.yaml#L12 registers 'invoicer' as App\\Service\\Invoicer"
     \`\`\`

     \`from\` is the \`from\` value \`calls\` gave you; \`toward\` is one of its \`candidates\`, or the symbol you
     found (\`flowbrain search <Class.method> --brain <brain>\` gives its key \`repo:path#Symbol\`).
   - If it is a method of a library or of the runtime (no code of the project behind it: \`res.cookie\` of Express behind an
     interface of the project), declare it in \`libraries:\` of the same file: \`{ from, call: "res.cookie", library: express,
     origin: model }\`, with \`call\` as \`calls\` gives it. It stops being a gap.
   - If you cannot determine it by reading the code, do not declare it: it goes on the list of open questions.
   - Start with \`mostRepeated\`: a single call (an authentication helper, a serializer) can be cutting off dozens
     of flows. Then go on with the most used endpoints, in batches. After each batch:
     \`flowbrain brains apply <brain>\` (reindexes and applies \`calls.yaml\`) and \`flowbrain calls\` again:
     \`notReachingTable\` must go down, and the entries of \`declared\` with \`inIndex: false\` are the ones that did not get in (symbol or line that
     do not match: fix them). Keep going until no endpoints are left with calls to resolve or until what is left
     cannot be determined.
   - \`noMethod\` are endpoints for which the method that serves them was not found: there the gap is in how routes
     are declared; treat it as a gap in the index (step 6).
   - **Generic executors and dynamic dispatch, in any language.** A call made on a parameter or variable whose type is
     an interface, an abstract class, a callable or a generic with several implementations (\`useCase.execute()\` in an
     \`executeUseCase\`, \`handler.handle()\`, \`command.run()\`, \`strategy.apply()\`, a command bus, a mediator
     such as MediatR, a middleware chain, a decorator) does not go to all of them: it goes to the one each caller
     passes. FlowBrain resolves it per call site when it can (TypeScript and PHP: a parameter bound to an injected
     field or \`new X()\`; a Nest-style \`@CommandHandler\` for a bus) and otherwise leaves a step with the notice
     \`unresolved dynamic dispatch\` and the candidates, instead of branching to every implementation. \`flowbrain
     coverage\` counts them in \`dispatches\` and \`flowbrain fidelity\` lists them as gaps. **Look for them yourself
     too:** a flow that reaches tables of unrelated features, a method that "calls" dozens of \`execute\`/\`handle\`
     implementations, an endpoint with many more \`reads_from\`/\`writes_to\` than its code justifies. Find what each
     caller really passes (constructor or container injection, a registry by name, \`new X()\`, a callback) and teach
     it with a project extractor (\`dispatch\` and \`binding\`, see \`/flowbrain-study\`); a one-off local variable goes
     in \`calls.yaml\` (\`calls\`). Never declare the executor calling every implementation.
   - An endpoint that does not reach a table and has no calls to resolve probably does not touch data: it is not an
     error. Unless it does something outside: check that its trace shows the external effects its code has (a mail, a
     file, a payment, a message, a third-party API); if one is missing or unclassified, complete it with an extractor
     (\`effects\`, see \`/flowbrain-study\`).
   - **Error path (\`on_failure\`), in any language.** A call made only when something fails (inside a
     \`catch\`/\`except\`/\`rescue\`, a \`.catch(cb)\`, an \`onError\`, a Go \`if err != nil { … }\`) is not a flow
     step: \`walk\` and \`traceability\` show it apart (\`onFailure\`), and a piece called mostly like that
     carries \`role: "error_handling"\` (an error adapter, an error logger). Check that an endpoint's trace does not
     show error adapters or error loggers as steps; if it does, the index did not see that the call is on the error
     path (a \`Result\`/\`Either\` branch, a framework's error hook): mark it with an extractor (\`on_failure\`, see
     \`/flowbrain-study\`). And the other way: a real step marked as \`onFailure\` is unmarked with \`remove\`.
   - **Wrapping (\`wraps\`), in any language.** What runs before or around an endpoint's handler (middleware,
     guards, interceptors, validation pipes, filters, decorators, a tRPC base procedure, \`before_action\`) is not a
     flow step: \`walk\` and \`traceability\` show it apart (\`wrappedBy\`), in order (global → group →
     class → route), each piece with its \`role\` (\`guard\`, \`validation\`, \`log\`, \`error_handling\`…) and where
     it is registered. Check two endpoints: an authenticated one must show its auth guard; if a guard, a validation or
     a logger the code registers is missing, or something that is not middleware shows up, declare or remove it with an
     extractor (\`wraps\` / \`remove\`, see \`/flowbrain-study\`). In a language FlowBrain cannot read for this
     (\`flowbrain fidelity --signal wrapper\`), declare the whole wrapping.
   When done, \`flowbrain brains viewer\`.

8. **Audit what the parser did not see.** The console only knows the calls it detected: if a module calls the back
   in a way the parser does not understand, it shows up nowhere. Look for it yourself. For each brain with screens,
   in the \`callerSide\` section of \`flowbrain calls --brain <brain>\`:
   - \`featuresWithoutCalls\`: features with screens and no HTTP call in any of them. **Open their code**
     (\`code\`): if it calls the back (a custom client, a function that builds the URL, an SDK, a store), it is a gap.
   - \`httpWithoutPath\`: HTTP calls the parser saw without being able to determine the path. Open each one and follow how
     it is built.
   - \`screensWithoutCalls\`: take a sample of those not covered above and check that they really make no calls.
   - Also, on your own: search the repo for the names of the HTTP client and its wrappers (\`axios\`, \`fetch\`,
     \`HttpClient\`, \`ky\`, \`$fetch\`, the custom client) and compare the modules where they appear against the ones
     that have calls in the index (\`flowbrain connections --brain <brain>\`, \`flowbrain feature <id>\`). A module that
     uses the client and has no calls is a gap.
   What you confirm by reading the code, declare it in \`.flowbrain/<brain>/calls.yaml\`:

   \`\`\`yaml
   http:                              # an outgoing HTTP call the parser did not see or could not route
     - from: "repo-shop-web:src/rewards/api.ts#rewardsApi.status"
       line: 30                      # the line of the call, inside that symbol
       method: GET
       path: "/rewards/status"        # with {param} in the variable segments
       base: "API_URL"                # optional: the variable or host the URL comes from
       origin: model
       note: "request() builds the URL with the route table in routes.ts#L4"
   \`\`\`

   If the call exists but the screen does not reach it (a function passed by reference, a store, an event), declare it
   in \`calls:\` (step 7) from the hook or component that triggers it. Then \`flowbrain brains apply <brain>\`
   and \`calls\` again: the feature must drop out of \`featuresWithoutCalls\`. Report every pattern the parser did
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

export const FEATURES_NAME = "flowbrain-features";

/**
 * Guide for a model to deduce and complete the product features of each brain. It is the text of the command
 * `/flowbrain-features` (written by `flowbrain install`) and what `flowbrain feature --guide` prints.
 *
 * `flowbrain draft` proposes one feature per folder (`features/`, `modules/`, `domains/` or, without them,
 * `pages/`, `screens/`, `views/`), with a technical name and no description. What the structure does not say is what each
 * one is for whoever uses it, which ones are the same under another name and which feature the code of a layered
 * back end (`Controller/`, `Service/`) belongs to: the model deduces that by reading screens, texts and calls.
 */
export const FEATURES_GUIDE = `---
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
  based on a folder name. What you cannot deduce stays in the page, under the heading \`## Open questions\` (one list
  item per question; \`flowbrain questions\` gathers them, and a sub-item \`- Answer: …\` is a person's answer: apply
  it and delete the question).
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
     same thing) become one: add up the paths in \`code\`, keep the clearest id and delete the other one.
   - **Group loose screens:** if the drafts came out one per screen (\`pages/Login\`, \`pages/Recover\`,
     \`pages/Register\`), group them into the feature the user recognizes (account access).
   - **Separate what is not product:** navigation containers (drawer, splash, layout) and internal tools are not
     features: delete the page or add its code to the feature they serve. What is exclusive to administration is a
     feature, with its name ("Backoffice: …").
   - **Back organized by layers** (no drafts, or very few): create the features with \`code\` pointing to the
     controller files (\`repo-x:src/Controller/PlayerController.php\`), grouped by the front feature that calls their
     endpoints (\`flowbrain connections\`, \`evidence\` and the front's \`feature\` show it). Use the same id that
     feature has in the front's brain: that is how they find each other across brains.
   - Each page: a business \`name\` (the technical one goes to \`aliases\`), a one-line \`summary\` (at most 140
     characters) and the "what it is" section (keep the heading the page already has) in product language: what it
     lets its users do, who uses it and the main flow, with no file or class names. Remove the draft notice and the
     questions you resolved.

4. **Compile and verify.** \`flowbrain compile --brain <brain>\` after each batch (if it does not compile,
   the error says which page to fix). At the end, \`flowbrain status --brain <brain>\`: screens and endpoints
   without a feature must have gone down; review the ones left one by one (is its folder missing from some
   \`code\`?). \`flowbrain unassigned --brain <brain>\` lists the files that ended up in no feature, by folder, with
   the recommended feature and the reason: assign the ones that fit (what is marked as shared goes to a \`lib\` page,
   not to a feature). Then \`flowbrain brains viewer\` regenerates the map.

5. **Report to the user**, briefly: how many features each brain ended up with, what you merged or discarded and why,
   the open questions that need an answer from a person, and how to see them:
   \`open .flowbrain/flowbrain.html#/funcionalidades\`.
`;

/**
 * Guide for a model to study how each repo is built and write the extractors that complete the index. It is the
 * text of the `/flowbrain-study` command and what `flowbrain coverage --guide` prints. The idea: understand first
 * (framework, routes, screens, calls; on the back end: endpoints, layers, repositories, tables and columns), and only
 * then write one extractor for each thing understood. The model intervenes once; afterwards every indexing run executes
 * the same code.
 */
export const STUDY_NAME = "flowbrain-study";

export const STUDY_GUIDE = `---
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
   \`profile\` says, per repo, which code files no parser and no rule covers yet (\`coverage.uncovered\`) and which
   frameworks FlowBrain already recognized on its own. Note where each one starts.

2. **Study each repo** and write down what you learn in \`.flowbrain/<brain>/repos/<repo-id>/notes.md\` (notes for
   people; one file per repo, so repos can be studied at the same time). Really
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
     (\`dispatches.unresolved\`) and \`flowbrain flow\` on two endpoints that share the executor.
   - **Tables:** the ORM or data access, how to tell which table each access touches and whether it reads or writes.
     \`flowbrain coverage\` lists in \`tables.unreadQueries\` the queries that get the table's name when they run: find who
     calls each one and declare its tables with an extractor (\`tables\` section, on that same line). Do it before trusting
     \`tables.leftOut\`, the tables left out of the brain because no query names them.
   - **Layers:** which folders, names, decorators or base classes mark each layer, and which pieces contradict the
     folder they live in (an executor of use cases inside an \`Adapters\` folder is logic, not data).

3. **Write the profile** in \`.flowbrain/<brain>/profiles/<repo-id>.yaml\` (the repo id is the one
   \`flowbrain status\` shows). Validate it with \`flowbrain profile check <file>\` while you write it.

   \`\`\`yaml
   version: 1
   study:                       # what you saw: with this FlowBrain detects, without a model, when the profile goes stale
     commit: 1a2b3c4              # the HEAD you studied
     date: 2026-11-30
     dependencies: [express, sequelize, awilix]   # all the dependencies of the manifests the profile considers
     files: 563                # code files (flowbrain profile → coverage.files)
     coverage: 0.97              # covered fraction after your rules (flowbrain profile → coverage)
   layers:                         # first match wins; a piece no rule names follows the naming convention
     - { layer: logic, where: { symbol: executeUseCase }, note: "lives in Adapters/ but runs use cases" }
     - { layer: entry, where: { path: "src/**/controllers/**" } }
     - { layer: data, where: { inherits: "Model" } }
   rules:
     - id: rutas-api              # endpoint declared by a call (or by an annotation, see below)
       type: endpoint
       call: "router.get|router.post|router.put|router.delete"
       when: { "{a0}": "/*" }       # only when the first argument looks like a path
       verb: "{name|uppercase}"
       path: "{a0}"
       prefix: "{origin.a0}"     # the argument of the call that created the receiver (\`r = express.Router("/v1")\`)
       handler: "{a-1}"           # the last argument names the method that serves it
     - id: controladores          # endpoint declared by an annotation, decorator or attribute
       type: endpoint
       annotation: "Get|Post|Put|Delete|Patch"
       verb: "{name|uppercase}"
       path: ["{a0}", "/"]
       prefix: "{class@Controller.a0}"   # an argument of an annotation of the class
     - id: colas
       type: entry
       entry: QUEUE             # QUEUE, EVENT, COMMAND or CRON
       annotation: "Process|OnQueueEvent"
       name: "{a0}"
     - id: bus-comandos
       type: dispatch
       call: "*.commandBus.execute"
       message: "{a0}"            # the class of \`new X(...)\`, of \`X.class\`, or the declared type of the variable
       target: "{message|no_suffix:Command}Handler.handle"
     - id: contenedor
       type: injection
       registry: "asClass"        # \`_repo: asClass(PgRepo)\` → \`this._repo.save()\` goes to \`PgRepo.save\`
     - id: ejecutor
       type: dispatch
       call: "executeUseCase"
       message: "{a0.useCase}"    # a field of an object argument, resolved through the container
       target: "{message}.execute"
     - id: repositorios
       type: access
       call: "*Repository.*"
       reads: "find*|get*|count*"
       writes: "save|insert*|update*|delete*|remove*"
       table: "{receiver|last|no_prefix:_|no_suffix:Repository|snake|plural}"
     - id: sql-a-mano
       type: access
       call: "*.db.Query*|*.db.Exec*"
       sql: ["{a0}", "{a1}"]      # the first that looks like SQL decides the table and whether it reads or writes
     - id: guardas
       type: wrapper
       annotation: "RequireRole"
       role: guard
     - id: no-es-middleware
       type: wrapper
       remove: "executeService*"  # what the text took for middleware and is not
   \`\`\`

   - **Where a rule looks:** \`annotation\` (decorators, annotations, attributes, Ruby class DSL like \`queue_as\`; on
     the method or its class) or \`call\` (\`receiver.name\`; without a dot in the glob, the name alone).
     \`en\` restricts to pieces of a selector; \`when\` adds conditions on the values (\`{ "{a0}": "/*" }\`).
   - **Selectors** (\`where\`, \`en\`): \`path\` (file glob: \`*\` does not cross \`/\`, \`**\` does), \`symbol\`,
     \`class\`, \`annotation\`, \`inherits\` (a base class or interface), \`type\` (\`class\`, \`interface\`,
     \`method\`, \`function\`). Globs accept \`a|b\` alternatives.
   - **Template variables:** \`{a0}\`, \`{a1}\`, \`{a-1}\` (positional arguments), \`{a.name}\` (a named argument),
     \`{a0.field}\` (a field of an object argument), \`{name}\` (the annotation or the called name), \`{receiver}\`,
     \`{assigned}\` (what the call is assigned to), \`{symbol}\`, \`{method}\`, \`{class}\`, \`{controller}\`
     (the class without \`Controller\`), \`{file}\`, \`{origin.a0}\` (an argument of the call that created the
     receiver), \`{class@Annotation.a0}\`, \`{message}\` (in \`target\`), \`{sql_table}\` (in \`access\` with
     \`sql\`). A list of templates takes the first that gives a value.
   - **Filters:** \`uppercase\`, \`lowercase\`, \`no_suffix:X\`, \`no_prefix:X\`, \`snake\`, \`kebab\`,
     \`pascal\`, \`camel\`, \`plural\`, \`singular\`, \`last\`, \`first\`, \`first_in_list\`, \`symbol\`,
     \`if_empty:X\` (or \`if_empty:$variable\`), \`replace:A:B\`.
   - **What enters, and with what origin.** Everything a rule adds goes in with \`origin: profile\` (confidence 0.8,
     between the parser's 0.9 and an extractor's 0.7) and the rule's id: the endpoint, the call between methods (it
     replaces an open dispatch or the method of an interface on the same line, and removes the gap), the access, the
     wrapping, the layer. A rule never overrides a concrete fact the parser read: it reports the contradiction.

   **How its tests run** (\`tests\` in the same profile). FlowBrain runs the tests of a change from the viewer; this tells it
   with what, in any language:

${ENGINES_HOW.split("\n").map((l) => (l ? `   ${l}` : l)).join("\n")}

4. **Index and measure.** \`flowbrain brains apply <brain>\`, then \`flowbrain profile --brain <brain>\`: per rule,
   \`matches\` (places it matched), \`contributions\` (what it added), \`confirms\` (what the parser already had)
   and \`problems\` (a target that is not a symbol, a handler with several candidates, a contradiction). The complete
   evidence of each rule is in \`_build/profile/<repo>.json\`. Fix every rule with no matches or with problems, until
   \`coverage.uncovered\` only lists what really is not code of the system. Then fill \`study\` with the numbers
   \`flowbrain profile\` gives (dependencies, files, coverage) and the commit: from then on \`status\`, \`coverage\` and
   the MCP say when the profile goes stale (a rule that stops matching, new dependencies, files no rule covers, coverage
   that falls) and which part to study again.
   **Recall against the framework.** If the framework can list its own routes without secrets (\`php bin/console
   debug:router\`, \`php artisan route:list\`, \`rails routes\`, Nest's startup log, an OpenAPI export), save that list
   and run \`flowbrain check --routes <file> --brain <brain>\`: \`missing\` are routes the graph does not have (a rule
   is missing), \`extra\` are endpoints the framework does not have (a rule matches too much). If you cannot run it,
   ask the user to.

5. **Only what the profile cannot express: extractors (the old path).** Some things are not a rule over syntax: a
   route table built at runtime, a convention spread across languages, screens of an unsupported UI framework. For
   those, an extractor: a program in \`.flowbrain/<brain>/extractors/<repo-id>/\` that prints JSON. It only runs once
   its content is approved on this machine (\`--approve-extractors\`) and its data enters with \`origin: extractor\`.
   **If the brain already has extractors, migrate them:** for each one, move into the profile everything it does that a
   rule can say (layers, endpoints by annotation or by call, entry points, dispatch by message, container bindings,
   accesses by call or by SQL, guards by annotation, wrappers to remove), index, check with \`flowbrain profile\` that
   the rules give the same (\`confirms\` and \`contributions\`), and delete that part from the extractor. Keep the extractor
   only for what is left, and say in a comment at its top why the profile cannot express it.

   **Contract (extractors).** The program receives the repo path as its first argument, runs from inside it and prints **one JSON**
   to standard output. It can be \`.mjs\`/\`.js\` (Node), \`.py\`, \`.sh\`, \`.rb\` or \`.php\`: use whatever reads that
   code best. It runs with a time limit; on macOS also without network and without being able to write to disk (other
   systems have no sandbox: there it only runs if the person accepts that). It only runs once its content is approved
   on this machine: \`--approve-extractors\` when you index (step 4) approves the ones you just wrote. Code or data that
   several share goes in the same folder, in a file whose name starts with \`_\` (\`_lib.mjs\`) or in a subfolder
   (\`lib/\`): they can import it, and the approval covers it (changing it asks for approval again). Nothing else of the
   brain can be read. If one fails, its last good output stays in the index and \`status\`, \`coverage\` and the index
   command say why: fix it. Every section is optional:

   \`\`\`json
   {
     "symbols":     [{ "file": "src/orders/handler.go", "name": "OrdersHandler.Create", "type": "method", "line": 20, "end": 41 }],
     "invocations": [{ "from": { "file": "src/orders/handler.go", "symbol": "OrdersHandler.Create" },
                        "toward": { "file": "src/orders/repo.go", "symbol": "OrdersRepo.Save" }, "line": 27 }],
     "references":  [{ "from": { "file": "src/orders/handler.go", "symbol": "OrdersHandler.Create" },
                        "toward": { "file": "src/orders/types.go", "symbol": "OrderStatus" }, "line": 30 }],
     "endpoints":    [{ "method": "POST", "path": "/api/orders", "file": "src/routes.go", "line": 12,
                        "handler": { "file": "src/orders/handler.go", "symbol": "OrdersHandler.Create" },
                        "request": { "amount": "number", "note?": "string" }, "response": { "id": "string", "status": "string" } }],
     "calls":     [{ "file": "src/api/orders.ts", "line": 30, "method": "GET", "path": "/orders/{id}", "base": "API_URL" },
                      { "file": "src/payments/stripe.go", "line": 18, "method": "POST", "path": "/v1/charges", "host": "api.stripe.com",
                        "sends": { "amount": "number", "currency": "string", "note?": "string" }, "expects": { "id": "string" } }],
     "screens":    [{ "path": "/orders", "file": "src/routes.tsx", "line": 8,
                        "component": { "file": "src/orders/Orders.tsx", "symbol": "Orders" } }],
     "navigations": [{ "file": "src/orders/Orders.tsx", "line": 14, "from": "Orders", "path": "/orders/{id}", "type": "navigate" }],
     "events":      [{ "file": "src/payments/service.go", "line": 50, "name": "payment.confirmed", "direction": "publishes" }],
     "imports":      [{ "file": "lib/orders_page.dart", "imports": ["lib/api/orders_api.dart"] }],
     "components":  [{ "file": "lib/src/button.dart", "name": "PrimaryButton", "line": 12 }],
     "uses":         [{ "file": "lib/orders_page.dart", "line": 40, "package": "company_ui", "symbol": "PrimaryButton", "from": "OrdersPage.build" }],
     "accesses":      [{ "file": "src/orders/repo.go", "line": 33, "table": "orders", "verb": "writes", "columns": ["status", "total"] }],
     "effects":      [{ "file": "src/notify/mailer.go", "line": 41, "category": "mail", "service": "SMTP", "dependency": "net/smtp",
                        "call": "smtp.SendMail", "env": ["SMTP_HOST", "SMTP_USER"] }],
     "invocations": [{ "from": { "file": "lib/orders.ex", "symbol": "Orders.create" },
                        "toward": { "file": "lib/errors.ex", "symbol": "Errors.to_http" }, "line": 31, "on_failure": true }],
     "wraps":     [{ "name": "RequireAuth", "role": "guard", "file": "lib/router.ex", "line": 12,
                        "symbol": "Auth.require_auth", "path": "/api/*" }],
     "schema":      [{ "table": "orders", "file": "src/orders/model.go", "line": 5,
                        "columns": [{ "name": "id", "type": "int", "pk": true }, { "name": "note", "type": "text", "nullable": true }] }]
   }
   \`\`\`

   - File paths relative to the repo root; lines start at 1; variable segments of a route as \`{param}\`.
   - A **symbol** is a function, method or component with its range (\`line\`–\`fin\`): that is what lets FlowBrain
     know that a call or an access happens *inside* that method. Declare the ones the parsers do not have.
   - An **invocation** joins two symbols that already exist; the \`line\` falls inside the caller.
   - **Generic executors (dynamic dispatch).** When a method calls a member of a *parameter* typed with an interface
     (or abstract class, callable, generic) that several classes implement, do **not** join it to all of them as plain
     invocations: that makes every endpoint that uses the executor reach every implementation and its tables. Declare
     it per call site:
     - on the executor, one invocation per implementation with \`"dispatch": { "by": "0" }\` (\`by\` is the index of
       the parameter, or \`"0.useCase"\` if it comes inside an object; \`"?"\` if it is a local variable you cannot
       resolve); optional \`call\` (\`"useCase.execute"\`) and \`abstract\` (\`"IUseCase.execute"\`);
     - on each call to the executor, \`"binding": [{ "by": "0", "to": ["src/orders/CreateOrder.java#CreateOrder"] }]\`:
       the concrete class it passes (or its chain with its bases, \`["path#Class", "path#Base"]\`), or
       \`{ "by": "0", "of": "1" }\` when it passes on its own parameter (an executor that wraps another).

     \`\`\`json
     { "from": { "file": "src/UseCaseExecutor.java", "symbol": "UseCaseExecutor.run" },
       "toward": { "file": "src/CreateOrder.java", "symbol": "CreateOrder.execute" }, "line": 9, "dispatch": { "by": "0" } }
     { "from": { "file": "src/OrdersController.java", "symbol": "OrdersController.create" },
       "toward": { "file": "src/UseCaseExecutor.java", "symbol": "UseCaseExecutor.run" }, "line": 19,
       "binding": [{ "by": "0", "to": ["src/CreateOrder.java#CreateOrder"] }] }
     \`\`\`

     The flow then goes \`run\` → \`CreateOrder.execute\` for that endpoint only; without a binding it stops with a
     notice. A \`binding\` on a call the parser already saw completes it. When the dispatch is by message type (a
     mediator, \`bus.Send(new CreateOrder())\`), join the caller directly to the handler registered for that message.
     If the parser opened a dispatch to every implementation, remove the wrong ones with
     \`remove: [{ "type": "invocation", "file": "…", "from": "Executor.run", "toward": "Other.execute" }]\`.
     With the bindings in place, the trace marks the executor as a **shared executor** (\`shared_executor\`) and joins each
     caller to what it ran for that caller (\`shortcuts\`); the viewer's diagram hides it and draws those shortcuts. Without
     them FlowBrain cannot tell which caller goes where and keeps the executor in sight. Cross-cutting utilities (an
     error adapter, a formatter, a logger that touches no data) need nothing from you: they are detected and folded.
   - A **reference** joins a symbol with a type, interface, enum, class or constant it names without calling it
     (declared in \`symbols\` with \`type\` \`type\`, \`interface\`, \`enum\`, \`class\` or \`constant\`): with that,
     \`risk\` follows a change in a type to whoever uses it.
   - The **endpoint** cites the line where the route is declared. If the route is declared in a routes file and served
     by a method somewhere else (\`r.POST("/x", h.Create)\`, \`path("x/", views.create)\`, \`get "/x", to: "x#create"\`),
     say which one with \`handler\` (a symbol that exists): the flow and the trace start from there. Without
     \`handler\`, the method is the one that contains the line or the one that starts up to 40 lines after it.
     Say also what it receives and returns: \`request\` (the body), \`query\` and \`response\`, each one the name of a
     type the index knows or its fields (field → type, \`?\` at the end of the field if it is optional). It is what
     Contracts and \`contract_of\` show of the endpoint. In an endpoint the parser already has, yours completes or
     corrects that side only: check first which ones lack \`request\` or \`response\` in
     \`_build/contracts/<svc>.json\` (with \`no_input\` it is known to receive nothing) and declare those.
   - A **call** with \`host\` goes to that system (a third party, like a payment gateway, or one of your own services by
     its host name); without \`host\`, it is resolved by its path against the known endpoints.
     With \`sends\`, \`query\` and \`expects\` (field → type, \`?\` at the end of the field if it is optional) it says what
     the call sends in the body, in the query and what it reads from the response; optionally \`sendsType\`,
     \`queryType\`, \`expectsType\` with the type name. With that, \`drift\` compares the fields against the type the back
     declares. If you correct a call the parser had already typed, its fields are kept.
   - A **navigation** says which symbol navigates in \`from\` (the function or component, the same name as in
     \`symbols\`); if that is easier, the route of the screen you navigate from (\`"/orders"\`). Without \`from\`, it
     counts for any screen that reaches that file.
   - An **event** is a message the code publishes or consumes, by its key (the topic, the queue, the event name):
     \`direccion\` \`publishes\` or \`consumes\`. Publisher and consumer are joined through the queue, and the impact of
     changing the publisher reaches the consumer. If the queue has no page, the draft proposes it.
   - **Importa** declares which repo files a file uses, when the language does not say it in a way FlowBrain reads:
     it lets a screen reach the menus and data it imports.
   - **Components and usages** join a design system (or any UI library) with the screens that draw it, also across
     repos and across brains. \`components\`: what the library exports, at the line where it is declared. \`uses\`: what
     a file takes from another package, at the line where it uses it, with \`paquete\` equal to the name in the
     library's manifest (\`package.json\`, \`pubspec.yaml\`, \`go.mod\`…) and \`from\` the symbol that draws it.
     In TypeScript, Vue, Svelte and Astro the parser already does it (library = package with \`main\`, \`exports\` or
     \`types\`); write it for the rest (Flutter, Kotlin, SwiftUI) or if the library is not recognized on its own.
   - An **access** goes at the line where it happens, inside the method that does it; \`columns\` only those visible in
     the code. If the parser already detected that access (same file, line, table and verb), yours adds its columns.
     If your extractor only looks for columns and cannot ensure each name is a real table (a CTE, a named subquery),
     add \`"onlyColumns": true\`: it completes the accesses that already exist and creates no new tables. First check
     which line the parser cites for each access (\`_build/extraction/<repo>.json\`) and cite the same one.
     Match the call however it is written: with a type argument (\`Model.findOne<Model>(\`, \`FindAsync<Order>(\`,
     \`query<Row>(\`), split across lines, through optional chaining. A join or include inside a query
     (\`include: [{ model: Other }]\`, \`.Include(x => x.Other)\`, \`JOIN\`) is one **more** access to the other table,
     never the only one: the main table of the query is read too. FlowBrain learns from your accesses which
     \`receiver.operation(\` goes to which table and adds, without columns, the identical calls your pattern missed;
     the file's fidelity then says that their columns are missing, so fix the pattern.
   - **External effects** (\`effects\`): each call that does something outside the process through a third-party SDK,
     library or API: sends a mail, uploads a file, charges, sends a message or a push, caches, asks an AI model, calls an
     API of another company. \`category\` is \`mail\`, \`storage\`, \`payments\`, \`messaging\`, \`cache\`,
     \`ai\`, \`external_http\` or \`library\`; \`service\` the provider (\`SMTP\`, \`AWS S3\`, \`Stripe\`, a host);
     \`dependency\` the manifest package; \`call\` as written; \`env\` the names (never values) of the variables
     that configure the client. Cite the line of the call, inside the method that makes it: that is where the trace
     shows it. FlowBrain already detects them by crossing the manifest dependencies with the clients built from them
     (\`createX()\`, \`new Client()\`, a field, an export, an injected type) in TS/JS, Python, Go, Java/Kotlin and PHP;
     yours replaces the one on the same line (to classify a \`library\` it did not recognize, or fix a category) and
     \`remove\` with \`"type": "effect"\` removes what is not an effect (a pure utility, logging, validation). Write
     them for what it cannot see: an SDK behind a wrapper of the project, a client fetched from a container by name,
     another language.
   - **Error path** (\`on_failure\` on an invocation): a call that only happens when something fails is not a flow
     step, it is what the caller does if it fails (an error adapter, an error log, a rollback, a failure notice).
     FlowBrain marks it by itself in TS/JS and PHP (an ancestor \`catch\`, \`.catch(cb)\`, \`.then(ok, err)\`,
     \`onError\`) and by text in Python (\`except\`), Ruby (\`rescue\`), Go (\`if err != nil { … }\`) and
     Java/Kotlin/C#/Scala/Swift/Dart (\`catch\`), also on your invocations that say nothing. Use
     \`"on_failure": true\` for what it cannot see (a \`Result\`/\`Either\` error branch, \`rescue_from\`, an error
     middleware registered by convention, a language without a reader) and \`"on_failure": false\` or \`remove\` with
     \`"type": "on_failure"\` (\`file\` of the caller, optional \`from\`, \`toward\`, \`line\`) for a real step it
     marked wrong. A piece called mostly on the error path gets \`role: "error_handling"\` on its own.
   - **Wrapping** (\`wraps\`): what runs before or around an endpoint's handler (middleware, guards,
     interceptors, validation pipes, filters, decorators) is the endpoint's wrapping, not a flow step. FlowBrain reads
     it by text where it is registered in the usual frameworks: Express/Koa/Fastify/Hono (\`app.use\`, \`router.use\`,
     route middleware, \`addHook\`, \`preHandler\`), tRPC (\`t.procedure.use(…)\`, base procedures such as
     \`protectedProcedure\`, \`.input(schema)\`), NestJS (\`@UseGuards\`, \`@UseInterceptors\`, \`@UsePipes\`,
     \`@UseFilters\`, \`APP_GUARD\`, \`useGlobal*\`, \`consumer.apply\`), Next.js \`middleware.ts\`, Laravel
     (\`->middleware()\`, groups, Kernel, \`bootstrap/app.php\`), Django (\`MIDDLEWARE\`, decorators, DRF
     \`permission_classes\`), Flask (\`before_request\`), FastAPI (\`Depends\`, \`add_middleware\`, router
     \`dependencies\`), Spring (filters, \`HandlerInterceptor\`, \`@PreAuthorize\`, \`@ControllerAdvice\`), ASP.NET
     (\`app.Use…\`, \`[Authorize]\`, filters, \`RequireAuthorization\`), Go (\`r.Use\`, groups, route middleware,
     handler chains) and Rails (\`before_action\`, \`config.middleware\`). Declare with \`wraps\` what it does not
     see (another language, a registration built at runtime, a Phoenix \`plug\`): \`name\`, where it is registered
     (\`file\`, \`line\`), \`role\` (\`guard\`, \`validation\`, \`log\`, \`error_handling\`, \`cors\`, \`parsing\`,
     \`limit\`, \`security\`, \`cache\`, \`transaction\`, \`middleware\`; by its name if omitted), \`symbol\` (its
     code in that file, if it is the project's) and which endpoints: \`method\` and \`path\` (\`*\` at the end for a
     prefix); without \`path\`, every endpoint of the package. \`scope\` (\`global\`, \`group\`, \`class\`,
     \`path\`) orders the chain. \`remove\` with \`"type": "wraps"\` and \`name\` (optional \`method\`, \`path\`)
     removes one it read wrong (a \`.use\` that is a plugin, not middleware).
   - The **schema** of a table cites the line where it is defined (the migration, the model, the generated type), with
     the table's physical name and all its current columns. It replaces whatever a parser read for that table: use it
     for an ORM or a convention FlowBrain does not know, or to correct a misread schema.
   - **Correcting the parser.** A \`call\` of yours on a line replaces the ones the parser left on that line (with the
     path, method or base misread). A \`screen\` with a route that already exists replaces its component and its
     \`wrapper\` (a layout taken for the page). To delete what the parser made up, \`remove\`:
     \`[{ "type": "call", "file": "src/api.ts", "line": 30 }, { "type": "screen", "path": "/{path}/config" }]\`
     (also \`navigation\`, \`endpoint\` with \`method\` and \`path\`, \`access\` with \`table\`, \`event\` with
     \`name\`, \`invocation\` with \`from\`, \`toward\` and \`line\`, and \`on_failure\`, which only unmarks the error
     path of an invocation). Only what a parser read can be corrected, never what another extractor added; a \`remove\` that matches
     nothing is rejected. The same applies to \`http\` in \`calls.yaml\`.
   - FlowBrain verifies every piece of data: the file exists, the line exists and is not blank, the symbols exist, and
     the cited line (or the next two) says what the data claims: the symbol's short name in its declaration, the name of
     what is called in an invocation, the last literal segment of the path or the HTTP method in an endpoint (any
     segment, the method or the base in a call), the table or its model in an access, the name in a wrapping. Compute
     the lines from the code every time, never hard-code them: a shifted line is rejected. Whatever does not pass is
     discarded, and what passes enters with \`origin: extractor\` (lower confidence than the parser).

   Test each extractor on its own before indexing:
   \`node .flowbrain/<brain>/extractors/<repo-id>/30-calls.mjs /path/to/the/repo | head -c 2000\`.

   Test each extractor on its own before indexing:
   \`node .flowbrain/<brain>/extractors/<repo-id>/30-calls.mjs /path/to/the/repo | head -c 2000\`, and index with
   \`flowbrain brains apply <brain> --approve-extractors\`: \`flowbrain coverage\` → \`extractors\` says how much it
   accepted and rejected, with the reason.

6. **Verify that what was declared is true, not just that it is a lot.** For each rule (and each extractor), pick ten
   pieces of its evidence (\`flowbrain profile\`) at random and check each one by opening the file at that line. If any
   is wrong, the rule is wrong: fix it.
   More is not better: an endpoint whose flow reaches tables its code never touches is a false path (usually an open
   dynamic dispatch, see step 2), and it is worse than a gap. Compare two endpoints that share a generic executor:
   each one must reach only its own tables.
   **Audit the external effects too.** \`flowbrain fidelity --signal effects\` lists the calls to third-party
   dependencies the index could not classify: read each one and classify it (\`effects\`) or remove it (\`remove\`).
   Then look for what it did not see: a method whose card says "touches no table and calls no external system" but
   whose code sends a mail, uploads a file, charges or calls another company's API is a missing effect. Check every
   detected one by opening the line: logging, a pure utility or a call to another service of the system (that one is an
   endpoint) is not an effect.
   **Audit the error path too.** In \`flowbrain flow\` of two endpoints, error adapters, error loggers or rollbacks
   must be under \`onFailure\`, never as steps (\`n\`); and every \`onFailure\` must really be inside an error branch.
   \`flowbrain coverage\` (\`errorPath\`) counts them, lists the pieces with \`role: "error_handling"\` and the
   files whose language FlowBrain cannot read for this (\`noReader\`, \`flowbrain fidelity --signal errors\`).
   **Audit the wrapping too.** In \`flowbrain flow\` of an authenticated endpoint and a public one, \`wrappedBy\`
   must show the guard on the first and not on the second, in the order the framework runs them; open the line of
   each piece. \`flowbrain coverage\` (\`wrapper\`) says how many endpoints have a wrapping, how many endpoints each
   piece wraps (a guard that wraps every endpoint of a package with public ones is a sign of a misread scope) and the
   files whose language FlowBrain cannot read for this (\`noReader\`, \`flowbrain fidelity --signal wrapper\`).
   Then leave **checks** in \`.flowbrain/<brain>/repos/<repo-id>/checks.yaml\`: facts you verified by hand that must
   keep showing up on every indexing (FlowBrain reads them together with the brain's \`checks.yaml\`, if there is one).
   \`coverage\` warns when one stops holding.

   \`\`\`yaml
   controls:
     - { type: endpoint, method: POST, path: "/api/login" }
     - { type: screen, path: "/login" }
     - { type: call, file: "src/features/auth/api.ts", method: POST, path: "/login" }
     - { type: trace, endpoint: "POST /api/login", table: "user", note: "login updates the user's token" }
     - { type: reaches, screen: "/login", method: POST, path: "/login", note: "the screen reaches the call" }
   \`\`\`

   Leave at least five per brain, and include complete traces: they are the ones that prove the whole path exists.
   In a back, \`trace\` (endpoint → table); in a front, \`reaches\` (screen → call).

   **Architecture rules, only the ones the project already states.** If its docs, its ADRs or its linter (dependency-cruiser,
   eslint boundaries) say which layer or module may depend on which, write them in
   \`.flowbrain/<brain>/repos/<repo-id>/architecture.yaml\`, with where it says so in \`why\`. Never invent one: what
   \`flowbrain architecture\` lists in \`suggested\` is a habit, and goes as a question to the person. Then run
   \`flowbrain architecture --repo <repo-id>\`: a rule that applies to no file (\`files: 0\`) is badly written.
   \`cycles\` is \`forbid\`, \`allow-index\` (the project accepts the cycles only an index file closes) or \`allow\` (all of
   them): what is accepted stops being pending in the viewer, so only write an \`allow\` that a person decided.
   \`accepted\` lists what a person left as it is, with the reason (the viewer writes it): never add, change or remove one on
   your own, not even when studying the repo from scratch. The same goes for \`discarded\` (proposals a person said are not
   rules), \`concepts\` (the project's words) and \`stable\` (what it asks before calling itself stable): they live in the brain's \`architecture.yaml\`, which this study does not touch.

   \`\`\`yaml
   version: 1
   cycles: forbid
   rules:
     - { from: domain, not: [data, interface], why: "docs/ARCHITECTURE.md: the domain knows no database" }
     - { apart: "src/features/{name}/**", index: true, why: "eslint: a feature is used only through its index" }
   \`\`\`

   **Pieces of no known type.** If the system has something that is not a screen, endpoint, service, table or queue
   (a scheduled job, a worker, an incoming webhook, a bucket), write its page by hand in
   \`.flowbrain/<brain>/technology/<type>-<name>.md\` with a custom lowercase \`type\` (\`job\`, \`worker\`,
   \`bucket\`) and its relations (\`writes_to\`, \`reads_from\`, \`calls\`, \`publishes_to\`, \`consumes_from\`). It compiles like
   any other node: it appears in the index, on the 3D map with its own color and in the impact in both directions. Do
   not use a custom type for something that already has one: what is an endpoint or a table goes with its own.

7. **Join the brains.** What is imported by package name is already joined on its own: FlowBrain reads each repo's
   manifests (\`package.json\`, \`go.mod\`, \`pubspec.yaml\`, \`composer.json\`…), knows which package each one publishes
   and who declares it as a dependency, and joins screens with the design-system components they draw
   (\`flowbrain connections\`, under \`byPackages\`). If a repo uses a library from another one and it does not show up
   there, find out why (an alias, a package without a name, a language the parser does not read) and complete it with
   \`components\` and \`uses\`. With complete indexes, continue with \`/${COMMAND_NAME}\` (which service each call
   goes to) and \`/${FEATURES_NAME}\` (the product features). At the end, \`flowbrain brains viewer\`.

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

export const SPECS_NAME = "flowbrain-specs";

/**
 * Guide for a model to deduce the specifications of each feature: what must hold, in plain words, with the
 * file that satisfies it and the test case that verifies it. It is the text of the `/flowbrain-specs` command (written by
 * `flowbrain install`) and what `flowbrain specs --guide` prints.
 *
 * The index knows which tests each feature has and what each case is called; what it does not know is which business rule
 * is behind a case nor which rules live in the code without a test. The model reads that and a person confirms it.
 */
export const SPECS_GUIDE = `---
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
  Whatever looks like a rule but you cannot find where it is fulfilled goes to the page, under the heading
  \`## Open questions\` (one list item per question; \`flowbrain questions\` gathers them, and a sub-item
  \`- Answer: …\` is a person's answer: apply it and delete the question).
- **In plain language.** One sentence someone who does not program understands, affirmative and checkable: "You cannot
  pay with an expired card", "The list shows the newest orders first". No class, file or endpoint names in the text:
  those go in \`files\`.
- **One rule per specification.** If a test case checks two things, they are two specifications with the same test.
- **Do not change a \`confirmed\` specification**: a person reviewed it. If the code contradicts it, say so.
- **Every specification goes in a use case**, and in only one. A use case groups the rules of a single action.
- **The same use case in another brain carries the same \`id\`**: if the voting screen is in \`web\` and the API that
  stores the vote in \`newapi\`, both pages have \`cases: - id: vote-mvp\` with their own specifications. Before
  creating a use case, check whether the same feature in another brain already has it
  (\`flowbrain specs <feat> --brain <other>\`) and use its \`id\` and its \`name\`.
- **A use case or a specification with \`problem\`** was flagged as wrong by a person: fix what it says (the use case, its
  specifications, its files or tests) and delete \`problem\`. If you disagree, leave it and explain why in the report.
- **A rule with \`finding\`** was left by an agent that tried to test it (\`flowbrain specs --findings\`). If its
  \`decision\` is \`rule_wrong\`, a person said the code is right and the rule is not: fix the rule's \`text\` (or delete
  it, if it no longer applies) according to what \`today\` says and delete the \`finding\`; its test is then requested
  again. With \`code_wrong\` or no decision, do not touch it: it belongs to development or a person decides it. The
  product's code is not changed from here.
- Do not make up tests: \`tests\` only names test cases that exist. A specification without a test is useful data, not
  an error.
- **\`breaks\`** are the ways to break a rule that show whether its tests notice: leave them as they are. Only if you change
  what the rule says, delete the ones that no longer break it.
- **\`manual\`** is written by a person who decides to test a rule by hand: do not touch it. To write the missing tests
  there is \`/flowbrain-tests\` (\`flowbrain specs --guide-tests\`).
- Reply in the user's language. The text of each specification goes in the product's language.

## What each type means

- \`business\` (business): a rule that holds even if the screen changes. Limits, permissions, calculations, valid
  states, what is stored and when ("A cancelled order cannot be paid again").
- \`product\` (product): how the product behaves for the person using it. What they see, what they can do, what
  happens when something fails ("If the payment fails, the cart stays as it was and the reason is shown").

## Link what already exists

\`flowbrain specs <feat> --brain <brain>\` lists what the product already does and no use case names:
\`casesWithoutSpec\` (tests that verify no rule) and \`entriesWithoutSpec\` (endpoints and screens no rule reaches;
\`testFiles: []\` means no test imports their code). Open each one and leave it in one of these four ways, in this order:

1. **A rule already says it**: add the test to its \`tests\`, or the file and line to its \`files\`. Most tests end here:
   several test cases that check the same rule with other data belong to that rule.
2. **No rule says it, but it is part of a use case that exists**: write the rule and add its id to that use case. Only
   what the code does today, seen in the file or in the test. If the use case exists in another brain and not in this
   one, repeat it here with the same \`id\` and \`name\`: that is not a new use case.
3. **It is not a requirement**: how the code is built (a constructor, a getter, a log, a call that is delegated, a
   health check). Add it to \`technical\` of the page, with why in plain words, so it is not asked again:

   \`\`\`yaml
   technical:
     - ref: repo-shop:tests/orders/order.entity.test.ts::exposes the id   # or the whole file, or the id of the entry
       why: It checks how the object is built; no one using the product notices it.
   \`\`\`

   A permission, a limit, a message the person sees or what happens when something fails is never technical.
4. **It is a requirement and fits in no use case**: do **not** create one. When this section is what you were asked
   for, leave it as it is and report it with what it does and where, for a person to decide. The product's scope is
   theirs to set.

Never add a use case, or widen the name of one, to make something fit. Do not write a rule for what the code does not do.
\`technicalNotFound\` are entries of \`technical\` that no longer match anything: fix the reference or delete it.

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
   specs:
     - id: expired-card               # short, unique within the feature; do not change it afterwards
       text: You cannot pay with an expired card.
       type: business                  # business | product
       files:                      # where it is fulfilled; with #Ln if you know the line
         - repo-shop:src/payments/validate-card.ts#L18
       tests:                         # "repo:path::test case name", or "repo:path" for the whole file
         - repo-shop:tests/payments/validate-card.test.ts::rejects an expired card
       status: proposed
   \`\`\`

   The test case name goes exactly as \`flowbrain specs <feat>\` lists it (without the \`(L12)\`). Between 3 and 15
   per feature is usually enough: the rules someone from product would recognize, not one per \`if\`.

   And the use cases, on the same page:

   \`\`\`yaml
   cases:
     - id: pay-order                  # the same id in the front and in the API that serves it
       name: Pay for an order by card
       who: Customer with an open order
       specs: [expired-card, cart-intact-on-failure]
   \`\`\`

   The name starts with a verb and says what the person achieves. If there already are specifications without a use
   case (\`specsWithoutCase\` in \`flowbrain specs <feat>\`), group them into use cases without changing their
   text.

4. **Compile and review.** \`flowbrain compile --brain <brain>\` (if it does not compile, the error says
   which line to fix). Then \`flowbrain specs <feat> --brain <brain>\`: each use case comes with its \`estado\`
   (\`met\`, \`untested\`, \`no_code\`) and no \`specsWithoutCase\` must be left. \`broken\` are references the
   index did not find (misspelled path, test case with another name): fix them. Then do "Link what already exists"
   with what is left in \`casesWithoutSpec\` and \`entriesWithoutSpec\`.

5. **Report to the user**, briefly: per feature, how many use cases ended up fulfilled and which ones have no test
   (and which are the riskiest to leave that way), what you fixed of what was flagged as wrong, and the open
   questions. They review it in the viewer, on the Specifications screen, and flag with the "this is wrong" button
   whatever does not add up for them.
`;

export const TESTS_NAME = "flowbrain-tests";

/**
 * The `/flowbrain-tests` guide (resolve rules with a test or with a report) lives in core: the viewer carries it in the `.md`
 * that is downloaded from "Requested tests". It is what `flowbrain specs --guide-tests` prints and what the viewer's agent follows.
 */
export { TESTS_GUIDE } from "@flowbrain/core";

export const COORDINATOR_NAME = "flowbrain-analyze";

/**
 * Guide for the coordinator of the full analysis (dec. 321): the agent the person opens plans with `flowbrain plan`,
 * launches one subagent per task (`flowbrain-study`, `flowbrain-features`, `flowbrain-specs`, installed by
 * `flowbrain setup`) and only reindexes, asks the connection questions and reports. It is the text of the
 * `/flowbrain-analyze` command and what `flowbrain plan --guide` prints. FlowBrain itself launches nothing.
 */
export const COORDINATOR_GUIDE = `---
description: Run the full FlowBrain analysis of this project as a coordinator that delegates each task to a subagent
---

You coordinate the full FlowBrain analysis of this project. You do not study the repos yourself: you split the work
into tasks, launch one subagent per task with only that task, check what comes back and reindex. Each subagent carries
its role's instructions (\`flowbrain setup\` installed them): \`flowbrain-study\` studies ONE repo, \`flowbrain-features\`
completes the features of ONE brain, \`flowbrain-specs\` writes the specifications of a batch of features. In Codex they
are named \`flowbrain_study\`, \`flowbrain_features\` and \`flowbrain_specs\`.

$ARGUMENTS

## Rules

- **Delegate, in parallel.** This analysis explicitly asks you to use subagents and parallel agent work: launch every
  subagent of a wave in the same message (one tool call each) and wait for all of them before the next step.
- **Each subagent gets only its task**, never this conversation nor another subagent's results: the brain, the repo
  and its path (or the features), why (the status and reasons from the plan) and "return at most 15 lines". Its role
  has the rest.
- **Only you reindex**: \`flowbrain brains apply\` and \`brains viewer\` run only between waves, never while a subagent
  works on that brain.
- **Never open real environment files** (\`.env\` and similar) and **do not modify the repositories**.
- **Quality over speed.** A failed or thin result is sent again, never skipped. Keep each subagent's report; do not
  re-read its files unless a check fails.
- Reply in the user's language.

## Steps

1. **Plan.** \`flowbrain plan --json\` (\`--all\` if the user asked to study everything again or from scratch; \`--parallel <n>\` if your
   agent runs fewer subagents at once, for example Codex's \`agents.max_threads\`). If a brain has \`indexed: false\`,
   run \`flowbrain brains apply <brain>\` and plan again. Tell the user in two lines what you are about to do: how many
   repos in how many waves, and which brains.
   Then \`flowbrain questions --json\`: what earlier runs left for a person to answer. Those with an \`answer\` are
   applied in this run by the subagent that owns their \`file\`: a repo's \`questions.md\` by that repo's study task
   (the plan already sends it to study and says why), a page's by the features task of its brain or by the specs batch
   that holds that feature. Add to that task: "apply the answered questions of <file> first, then delete them". Do
   not ask the open ones now: they go with the new ones, at the close.

2. **Study, wave by wave.** For each wave in \`study\`, launch one \`flowbrain-study\` per task, all in the same message,
   with a task like: "Brain: <brain>. Repo: <repo> at <path> (<files> files, <lines> lines). Status: <status>:
   <reasons>. Study it following your instructions and return at most 15 lines." When the whole wave is back:
   - \`flowbrain brains apply <brain> --approve-extractors\` once for each brain in the wave's \`apply\`;
   - \`flowbrain profile --brain <brain>\` and \`flowbrain coverage --brain <brain>\`;
   - a repo with profile errors, rules with no matches or with problems, coverage that did not go up, or checks that
     fail goes back to \`flowbrain-study\` with its own report and the problem added to the task, in a new wave.

3. **Connections, yourself** (they need the user). Follow \`flowbrain evidence --guide\` from its step 2 (the index is
   already up to date). Ask the user **all** the connection questions together, in one message, and wait for the
   answer before declaring anything. With a single brain and no calls between brains, skip it.

4. **Features.** Launch one \`flowbrain-features\` per brain in \`features\`, all those of \`wave\` 1 in the same message
   (brains with screens: the backs reuse their feature ids), then those of \`wave\` 2, telling each one which brains
   already finished. Re-send a brain whose report says screens or endpoints were left without a feature for no reason.

5. **Specs.** \`flowbrain plan --json\` again: the \`specs\` batches come from the features that exist now. Launch one
   \`flowbrain-specs\` per batch, in waves of \`parallel\` (batches of the same brain can run together: compile waits
   its turn). Re-send a batch that returns broken references or specifications without a use case. Align the use-case
   ids the reports say another brain should reuse.

   **Try how the tests run.** \`flowbrain profile tests --brain <brain>\` lists, per repo, the engine and the command the study
   wrote. Show the user the ones not yet approved, all together in one message (repo, engine, command, folder and what it
   needs), say that they run on this machine with their permissions, and ask whether to try them. Only with their explicit
   yes, and only those: \`flowbrain profile tests try --brain <brain> --repo <repo-id> --engine <id> --approve\` runs ONE test file
   and says whether its results can be read. One that fails because of the command goes back to \`flowbrain-study\` with its
   output; one that fails because something is missing (a database, a version) stays as it is, with it in \`needs\`. Without a
   yes, or without a person there, leave them: the viewer shows them as not approved and asks before the first run.

6. **Close.** \`flowbrain brains apply\`, \`flowbrain brains viewer\`, \`flowbrain plan --done\` (stamps the analysis as
   finished with this version: never skip it, an update uses it to know whether the project must be analyzed again), and a short report: per brain, coverage before →
   after (a table), how many features and use cases, and what changed.

7. **Ask what was left open, all together.** \`flowbrain questions --json\` is the list: every question the subagents
   wrote, of every brain, plus the ones earlier runs left. Do not rebuild it from their returns. The analysis is
   already finished and stamped: these questions do not block it.
   - Up to 20 with \`status: open\`: ask the user every one in a single message, grouped by brain and by repo or
     feature, each with its \`id\`. Use your question tool if you have one; otherwise ask in your reply and stop there.
   - More than 20 (a large project leaves hundreds): do not paste them. Say how many there are per brain and per
     repo or feature, ask which group the user wants to go through now, and ask that group. For the rest, point to
     \`flowbrain questions ask\`, which goes through them one by one in the terminal without an agent (FlowBrain's
     menu offers it by itself when the analysis ends).
   - Record each answer as the user gave it: \`flowbrain questions answer <id> "<answer>"\`. Do not edit those files
     by hand and do not apply the answer yourself: the next analysis does it (the plan sends that repo or page to its
     subagent).
   - "I don't know", no answer, or nobody there to ask (a run without a person): leave it as it is. It stays in the
     list and is asked again on the next run. Never answer one yourself and never delete one to shorten the list.
   - A \`source: connection\` question still open here was not answered in step 3: ask it with the rest; "yes" or a
     \`brain/svc-id\` as its answer declares the connection.
   - End with one line: how many were answered, how many stay open, and that \`flowbrain questions\` shows them.

## From scratch

When the user asked to start from scratch, it is as if FlowBrain had never analyzed this project: plan with
\`flowbrain plan --json --all\` and tell every study subagent "from scratch: rewrite the profile and the extractors of
this repo from the code, do not patch the existing ones" (the same for notes and checks). Connections, features and
specifications are reviewed again in full. Never delete what a person confirmed: connections with \`origin: person\`,
curated pages and approvals that still match the code stay as they are.

## Without subagents

If your agent cannot launch subagents (no subagent, Task or Agent tool, or the roles are not installed: run
\`flowbrain setup\`), do the same tasks yourself, one after another, in the same order. Before each kind of task, read
its role with \`flowbrain plan --role study\` (or \`features\`, \`specs\`) and follow it for that task alone. Skip
nothing to save time.
`;
