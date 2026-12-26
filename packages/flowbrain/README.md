# FlowBrain

**English** · [Español](https://github.com/NicoCroce/FlowBrain/blob/main/README.es.md) · [What’s new in each version](https://nicocroce.github.io/FlowBrain/changelog/)

<p align="center"><img src="https://raw.githubusercontent.com/NicoCroce/FlowBrain/main/docs/images/hero-question.svg" alt="What did the AI really understand about your project? FlowBrain shows you: features, impact, rules and tests, with evidence." width="100%"></p>

## Have you ever wondered what the AI actually understood about your project?

Coding agents write code faster than anyone can review it. Features pile up, rules change, tests multiply, and soon nobody knows which use cases are really covered. FlowBrain turns that into something you can **see, verify and correct**:

- **What did the AI understand?** Every feature, screen, endpoint, method and table, in a visual viewer with a 3D map. Each fact points to the line of code it came from.
- **What breaks if I change this?** The impact of a change across features, repositories and services, before you touch it.
- **Which features does my product really have?** FlowBrain gathers them from the code and shows each one end to end, from the screen to the table.
- **Which use cases do my tests cover, and which rules does my product enforce?** For each feature: its business and product rules, the file that implements each rule and the test that verifies it, and the rules no test verifies yet. The AI builds so fast that we often don't even know which use cases it is covering. FlowBrain makes them visible.

<p align="center"><img src="https://raw.githubusercontent.com/NicoCroce/FlowBrain/main/docs/images/hero-flow.svg" alt="A feature end to end: screens, endpoints, services, tables and the tests that verify it." width="100%"></p>

Start with the [guide](https://github.com/NicoCroce/FlowBrain/blob/main/docs/GUIDE.md).

---

A knowledge graph of a software system, built so a coding agent understands the product before touching it: which features it has, which screens make them up, which endpoints they call, which methods run, which tables they touch and **what breaks if something changes**, across different repositories and services too.

<p align="center"><img src="https://raw.githubusercontent.com/NicoCroce/FlowBrain/main/docs/images/code-to-graph.svg" alt="Scattered code on one side, an ordered graph on the other: each feature with its screens, endpoints, services and tables." width="100%"></p>

- **Any stack, saying how.** Parsers read TypeScript/JavaScript (React, React Native, Vue, Svelte, Astro, Next, Nest, Express…), PHP, OpenAPI, database schemas and infrastructure. Other languages (Go, Python, Java, C#, Ruby, Dart…) and in-house frameworks need project *extractors*: a model studies the repo and writes them, you approve them, and FlowBrain checks every fact against the line it cites. What comes from an extractor is marked `extractor`, with lower confidence than what a parser read. The table below says what each language gets.
- **Deterministic.** No query calls an LLM. Every fact cites its evidence (`repo:path#Ln`).
- **For agents and for people.** MCP server, Claude Code hooks, CLI and an HTML viewer with a 3D map.

## What it answers

| Question | MCP | CLI |
|---|---|---|
| What does this product feature do? | `feature` | `flowbrain feature <id>` |
| This screen, end to end | `screen` | `flowbrain screen </route>` |
| What an endpoint runs, step by step | `walk` | `flowbrain flow "POST /x"` |
| What breaks if I change this (and what it depends on) | `impact` | `flowbrain impact <piece>` |
| How risky is this diff | `risk` | `git diff \| flowbrain risk --diff -` |
| What my pull request reaches, and which other open ones touch the same | (terminal and GitHub Action) | `flowbrain pr` |
| Who calls this method | `who_calls` | `flowbrain callers <Class.method>` |
| How two pieces are related, hop by hop | `path` | `flowbrain path <from> <to>` |
| Which layer depends on which, who breaks the project's rules, import cycles and the most used files | `architecture` | `flowbrain architecture [--check]` |
| Where a piece of data travels between services | `trace` | `flowbrain trace --from <x>` |
| What an endpoint receives and returns | `contract_of` | `flowbrain contract <node>` |
| Calls with no endpoint and unused endpoints | `drift` | `flowbrain drift` |
| What is left to migrate from one service to another | `parity` | `flowbrain parity <old> <new>` |
| How it is built and deployed | `infra` | `flowbrain infra` |
| What a feature must comply with, which file implements it and which test verifies it | `specs` | `flowbrain specs [feat]` |
| Which files belong to no feature, and which one each should join | `unassigned` | `flowbrain unassigned [folder]` |
| How well each file is understood (0 to 100), what it is missing and a plan to reach 100 | `fidelity` | `flowbrain fidelity [--plan]` |
| Which calls cross between brains | `connections` | `flowbrain connections` |
| Find a node / walk the graph | `find_node`, `walk_graph` | `flowbrain search`, `flowbrain traverse` |

Impact follows the direction of the relationships (a table → the methods and endpoints that use it → the screens and features that call them) and crosses from brain to brain, with no cap on hops: changing a table in a Go service (read through an extractor) reaches the Vue front-end screen that, through a Python API, ends up writing to it. Large answers come in pages (`budget_tokens`, 20,000 tokens per page by default): nothing is dropped, and the first page says how many pages there are.

What the agent searches without finding can teach the graph your words. `flowbrain searches on` keeps those searches of this project (off by default, only on your machine, never in the repo). When the agent opens a piece right after one, `flowbrain status` proposes that word as another name of the piece ("reembolso" → Refunds), and `flowbrain searches accept <text>` writes it in its page. Nothing becomes an alias on its own.

### What each language gets

| Language | Symbols, calls, endpoints, table accesses | Wrapping (middleware, guards) and error path | External effects |
|---|---|---|---|
| TypeScript / JavaScript (ESM and CommonJS) | parser: Express, Fastify, Koa, Hono and NestJS routes with their mount, global and version prefixes, inline handlers, file routes (Next, Nuxt, SvelteKit, Expo); Prisma, TypeORM, Sequelize, Mongoose, the MongoDB driver, Drizzle, Knex, Kysely and hand-written SQL with their columns; queue, event and console entries (`QUEUE`, `EVENT`, `COMMAND`). tRPC, GraphQL and server actions need an extractor | parser / text | parser |
| PHP | parser (partial: no namespaces, traits, facades or `Route::resource`); console commands, Messenger handlers, queued jobs and event listeners as entries | parser / text (also middleware in a controller's constructor) | parser |
| Python, Go, Java, Kotlin, C#, Ruby | **syntactic base** (tree-sitter, no model): symbols, calls between methods resolved by imports and declared types (what cannot be resolved stays as a flagged gap, never a relation). Endpoints on their own for FastAPI, Flask, Spring, ASP.NET (attributes and minimal APIs), chi, gin/echo/fiber and Rails (`routes.rb` with `resources`); entries for Celery, Spring `@RabbitListener`/`@KafkaListener`/`@Scheduled` and Rails jobs. Table accesses, dispatch by message, containers, other entries and layers: **project profile** | error path by the tree; wrapping by text (Go groups with closures, DRF default permissions) | text, on the method |
| Scala, Swift, Dart and others | **extractor required** | text, only over what an extractor declared | text, hung on the service |
| Any language | **project profile** (`profiles/<repo>.yaml`): layers, endpoints, entries, dispatch, container, data access and guards as declarative rules, checked on every indexing; how its tests run (engine, command and results), which a person approves before the first run; database schemas (SQL, ORM models), OpenAPI, infrastructure (Docker, compose, Kubernetes, Helm, Terraform, CI, serverless) and manifests | | |

The **project profile** is what the model writes after studying a repo: rules, not programs (globs and templates over what the syntax already says). FlowBrain applies it on every indexing without a model, says what each rule matched (`flowbrain profile`), marks what it adds with origin `profile` and warns in `status`, `coverage` and the MCP when it goes stale (a rule that stops matching, new dependencies, code no rule covers). `flowbrain check --routes` compares the graph with the framework's own route list. A code file that no parser and no rule covers is counted and listed. Extractors (the old path, still supported) are code from the repo that runs when indexing: a new or changed one does not run until someone approves it (`flowbrain extractors approve`), it never runs from `serve --sync`, and outside macOS (where there is no sandbox) it needs an explicit acceptance. The graph only sees the files `git ls-files` lists (committed or new and not ignored).

## Installation

With the published package, from the project folder:

```bash
npx @nicocroce/flowbrain install
```

From source, it needs Node ≥ 20, pnpm and a coding agent that can run commands (Claude Code, Codex, OpenCode or another): FlowBrain does not ship or pick a model, the analysis is done by the one you use.

```bash
git clone <this-repo> flowbrain && cd flowbrain
pnpm install
cd /path/to/project
pnpm -s -C /path/to/flowbrain flowbrain install "$PWD"
```

`install` puts the `flowbrain` command on the PATH, the Claude Code hooks and the `/flowbrain-analyze`, `/flowbrain-study`, `/flowbrain-index`, `/flowbrain-features` and `/flowbrain-specs` commands, and the analysis subagents (for Claude Code, and for Codex and OpenCode when they are installed); it creates `.flowbrain/` in the project, asks where the repositories are and whether there is one brain per repo or a single one, indexes everything and leaves the viewer in `.flowbrain/flowbrain.html`. At the end it prints the MCP server line:

```bash
claude mcp add --scope user flowbrain -- flowbrain serve --sync
```

### The menu

After that, in any project (or in any of its sub-repos), just type:

```bash
flowbrain
```

In a project that is not set up yet, an assistant does everything in order: it prepares the machine, shows you the sub-repositories it found (with their technology) so you choose which ones go in and how they are grouped, indexes, connects the MCP server and offers the full analysis with the agent you choose (Claude Code, Codex, OpenCode or another: it gives you the prompt to paste). If you stop it, next time it resumes from the first pending step. Once set up, it opens a terminal menu (arrow keys and Enter, or the number) with what you can do there: set up the project (it detects the sub-repositories and builds the brains), analyze it fully with the agent you choose, re-index, open the viewer, see the status, connect the MCP server to an agent and update FlowBrain. The options depend on the state: without `.flowbrain/`, the first thing is to set it up. Each option runs the same commands you can type by hand. See the [guide](https://github.com/NicoCroce/FlowBrain/blob/main/docs/GUIDE.md) for what each one is for.

If you prefer a window, **`flowbrain app`** opens `http://localhost:4770` with all your projects: import, switch between them and do the same as in the menu. The full analysis opens in a console.

Running `flowbrain install` again updates it. Full details, manual installation and CI in [docs/INSTALL.md](https://github.com/NicoCroce/FlowBrain/blob/main/docs/INSTALL.md).

### In every pull request

A GitHub Action leaves one comment in each pull request, updated on every push: what it reaches, and which other open pull requests touch the same code (git cannot merge both, both change a function, or one changes what the other uses). It never fails a pull request for that. How to set it up, also for Bitbucket, in [docs/INSTALL.md](https://github.com/NicoCroce/FlowBrain/blob/main/docs/INSTALL.md#in-every-pull-request-github-action).

## How a project gets completed

The full analysis is **`/flowbrain-analyze`** (what the menu opens, with Claude Code on Opus, Codex or OpenCode): a coordinator agent plans with `flowbrain plan`, launches one `flowbrain-study` subagent per repo in parallel, reindexes each brain once per wave, decides the connections itself (asking you everything at once), then launches one `flowbrain-features` per brain and one `flowbrain-specs` per batch of features. Each subagent gets only its task and returns a short summary; an agent without subagents does the same tasks one after another. What the analysis cannot determine from the code is not guessed: each agent writes it as a question and, at the end, the coordinator asks you all of them together. `flowbrain questions` lists them, with the connections between services no person confirmed, and `flowbrain questions ask` goes through them with you in the terminal, one by one, without an agent (the menu offers it when the analysis ends). An answer is written by FlowBrain: under its question, or as a connection declared with `origin: person`. What you do not answer is asked again on the next run. The steps on their own, with Claude Code open in the project folder:

1. **`/flowbrain-study`**: the model studies how each repo is built, writes its notes (`repos/<repo-id>/notes.md`) and the **project profile** (`.flowbrain/<brain>/profiles/<repo-id>.yaml`): declarative rules for what the parsers do not see, plus checks (`repos/<repo-id>/checks.yaml`) that must keep passing. `flowbrain profile test --repo <repo-id>` measures one repo's profile without writing the index. Only what no rule can express goes to an extractor. `flowbrain profile` and `flowbrain coverage` measure the progress.
2. **`/flowbrain-index`**: decides which service each call between repos goes to (by base URL, configuration and infrastructure), asks you to confirm each relation it detected before declaring it, and declares it with evidence.
3. **`/flowbrain-features`**: deduces the product features, explains them and links them to their screens, endpoints and tables.
4. **`/flowbrain-specs`**: deduces from tests and code the specifications of each feature (business and product requirements), with the file that implements them and the case that verifies them; they stay as proposals until a person confirms them.
5. **`flowbrain brains viewer`**: regenerates the viewer. With **`flowbrain viewer --serve`** it opens on `http://127.0.0.1:4780`: the Fidelity screen lets you fix what each file is missing, the Specifications screen lets you confirm each requirement and the Unassigned screen lets you add each loose file to its feature (those screens only write inside `.flowbrain/`; asking the agent to write tests or fix drift edits the repo's code and runs its tests).

<p align="center"><img src="https://raw.githubusercontent.com/NicoCroce/FlowBrain/main/docs/images/features-map.svg" alt="Map of the product: each feature at the center of its screens, endpoints and tables." width="100%"></p>

Everything the model writes stays in `.flowbrain/`, readable and versionable next to the project; derived output (`_build/`, the viewer) stays out of git.

## Structure

| Package | What it does |
|---|---|
| `packages/core` | Schema, compiling pages into `graph.json`, queries, impact and crossings between brains |
| `packages/parsers` | Parsers (TypeScript, PHP, OpenAPI, schema, infra), the syntactic base for Python, Go, Java, Kotlin, C# and Ruby, the project profile, project extractors and indexer |
| `packages/indexer` | Page drafts from the code |
| `packages/mcp` | MCP server |
| `packages/hooks` | Claude Code hooks (context on every prompt, notes when the session closes) |
| `packages/viewer` | HTML viewer: catalog, screens, traces, specifications, unassigned, impact, contracts (each endpoint with its input, output, code and drift), fidelity and 3D map |
| `packages/cli` | The `flowbrain` command and the command guides for the model |
| `packages/flowbrain` | Publishable npm package (a single file bundled with esbuild) |

Documentation: [docs/GUIDE.md](https://github.com/NicoCroce/FlowBrain/blob/main/docs/GUIDE.md) (what the AI understood and how to verify it), [docs/CONTEXT.md](https://github.com/NicoCroce/FlowBrain/blob/main/docs/CONTEXT.md) (how little context it uses and how it keeps up while you develop), [SCHEMA.md](https://github.com/NicoCroce/FlowBrain/blob/main/SCHEMA.md) (graph contract), [docs/PARSERS.md](https://github.com/NicoCroce/FlowBrain/blob/main/docs/PARSERS.md) (how to add a parser), [docs/DECISIONS.md](https://github.com/NicoCroce/FlowBrain/blob/main/docs/DECISIONS.md) (every decision, with date and reason, in Spanish), [docs/PRD.es.md](https://github.com/NicoCroce/FlowBrain/blob/main/docs/PRD.es.md) (in Spanish).

## How accurate it is, measured

`pnpm bench` indexes one small but realistic project per stack (`fixtures/bench/`), each with its expected graph labelled by hand from the code and with traps on purpose (inheritance, interface injection, bus dispatch, inline handlers, mount prefixes, `any`, dead code and relations that do not exist), and compares. CI fails if any number drops. These are the numbers as they are, precision / recall (`·`: the stack has none of that relation; `—`: FlowBrain claimed none). What is low, and why, is in [docs/auditoria/pendientes.md](https://github.com/NicoCroce/FlowBrain/blob/main/docs/auditoria/pendientes.md).

Without a project profile (what FlowBrain reads on its own):

| Stack | endpoint | entrada | handler | llamada | si_falla | acceso | columna | http | envoltura | endpoint_tabla |
|---|---|---|---|---|---|---|---|---|---|---|
| ASP.NET Core | 1.00 / 1.00 | · | 0.70 / 0.70 | 1.00 / 0.65 | 1.00 / 1.00 | — / 0.00 | — / 0.00 | · | 1.00 / 0.60 | — / 0.00 |
| Express | 1.00 / 1.00 | · | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 | · | 1.00 / 1.00 | 1.00 / 1.00 |
| FastAPI | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 0.85 | 1.00 / 1.00 | — / 0.00 | — / 0.00 | · | 1.00 / 1.00 | — / 0.00 |
| Front + back | 1.00 / 1.00 | · | 1.00 / 1.00 | 1.00 / 1.00 | · | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 |
| Go | 1.00 / 1.00 | · | 0.83 / 0.83 | 1.00 / 0.80 | 1.00 / 0.50 | — / 0.00 | — / 0.00 | · | 0.89 / 1.00 | — / 0.00 |
| Laravel | 1.00 / 1.00 | 1.00 / 1.00 | 0.90 / 0.90 | 1.00 / 0.90 | 1.00 / 1.00 | 1.00 / 0.38 | — / 0.00 | · | 1.00 / 1.00 | 1.00 / 0.46 |
| NestJS | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 0.82 | · | 1.00 / 1.00 | 1.00 / 1.00 |
| Rails | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 0.75 | 1.00 / 1.00 | — / 0.00 | — / 0.00 | · | 1.00 / 0.17 | — / 0.00 |
| Spring | 1.00 / 1.00 | 1.00 / 0.67 | 1.00 / 0.88 | 1.00 / 0.93 | 1.00 / 1.00 | — / 0.00 | — / 0.00 | · | 1.00 / 1.00 | — / 0.00 |
| **All** | **1.00 / 1.00** | **1.00 / 0.88** | **0.93 / 0.92** | **1.00 / 0.89** | **1.00 / 0.90** | **1.00 / 0.34** | **1.00 / 0.28** | **1.00 / 1.00** | **0.99 / 0.91** | **1.00 / 0.32** |


With the fixture's project profile (`flowbrain-study` writes one per repo; outside TypeScript and PHP, data accesses come from it):

| Stack | endpoint | entrada | handler | llamada | si_falla | acceso | columna | envoltura | endpoint_tabla |
|---|---|---|---|---|---|---|---|---|---|
| ASP.NET Core | 1.00 / 1.00 | · | 0.70 / 0.70 | 1.00 / 0.76 | 1.00 / 1.00 | 1.00 / 0.93 | — / 0.00 | 1.00 / 0.60 | 1.00 / 0.79 |
| FastAPI | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 0.90 | 1.00 / 1.00 | 0.80 / 0.44 | — / 0.00 | 1.00 / 1.00 | 0.80 / 0.44 |
| Go | 1.00 / 1.00 | · | 0.83 / 0.83 | 1.00 / 0.95 | 1.00 / 1.00 | 1.00 / 1.00 | — / 0.00 | 0.89 / 1.00 | 1.00 / 0.89 |
| Laravel | 1.00 / 1.00 | 1.00 / 1.00 | 0.90 / 0.90 | 1.00 / 0.90 | 1.00 / 1.00 | 1.00 / 0.56 | — / 0.00 | 1.00 / 1.00 | 1.00 / 0.54 |
| Rails | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 0.75 | 1.00 / 1.00 | 1.00 / 0.87 | — / 0.00 | 1.00 / 0.17 | 1.00 / 0.44 |
| Spring | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 0.97 | 1.00 / 1.00 | 0.92 / 0.85 | — / 0.00 | 1.00 / 1.00 | 1.00 / 0.88 |
| **All** | **1.00 / 1.00** | **1.00 / 1.00** | **0.90 / 0.90** | **1.00 / 0.90** | **1.00 / 1.00** | **0.97 / 0.78** | **— / 0.00** | **0.97 / 0.81** | **0.98 / 0.66** |

Precision / recall. Relation types:
- `endpoint`: HTTP endpoints (method + full path)
- `entry`: Non-HTTP entry points (queue, event, command, cron)
- `handler`: Endpoint → the method that serves it
- `call`: Calls between methods of the repo
- `on_failure`: Calls that only happen on the error path
- `access`: Method → table it reads or writes
- `column`: Method → column it reads or writes
- `http`: Front-end call → back-end endpoint
- `wrapper`: Endpoint → guard/middleware that wraps it (with role)
- `endpoint_table`: Endpoint → table it reaches end to end

## Versioning

While FlowBrain is 0.x, a minor version (0.8 → 0.9) may break the MCP contract (tool names, parameters, response shape) or the index format. When it does, the CHANGELOG says so under **Incompatible**. The MCP server states its contract version in its instructions (`contract version N`). Indexes made by an older FlowBrain are detected and reindexed on their own (`flowbrain sync`, or `serve --sync`).

## Development

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm bench          # precision and recall against fixtures/bench; fails if a number drops
pnpm bench:agent <suite.yaml> # the same agent with and without FlowBrain; spends money, only with --spend
pnpm build          # packages/flowbrain/dist/flowbrain.mjs
pnpm flowbrain help # the CLI from source, without bundling
```

Tests use synthetic projects in `fixtures/` and in temporary directories; none depends on real code or the network.

## License

[Apache-2.0](https://github.com/NicoCroce/FlowBrain/blob/main/LICENSE)
