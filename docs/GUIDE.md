# What does the AI understand about my project?

**English** · [Español](GUIA.md)

A coding agent that opens your repository has to *guess* how your product works: which features exist, which screens make them up, which endpoints they call, which tables they touch, which rules they enforce. It guesses again every session, it never tells you what it guessed, and when it guesses wrong you only find out when something breaks.

FlowBrain turns that guess into something you can **see, check and correct**. The agent's understanding of your project is written down as a knowledge graph, every fact points to the line of code it came from (`repo:path#Ln`), and you review it in a viewer. What you confirm stays confirmed; what you correct stays corrected. From then on, the agent answers from that verified graph instead of guessing again.

That is the whole point of the tool: **analyze what the AI understood, verify whether it is right, and make it more deterministic every time.**

## The loop

```
  Analyze ──► See ──► Verify ──► Correct ──► Analyze again (only what changed)
     ▲                                              │
     └──────────── deterministic answers ◄──────────┘
```

1. **Analyze.** Parsers read the code (TypeScript/JavaScript, PHP, OpenAPI, database schemas, infrastructure). Whatever a parser does not understand, your agent completes by writing *extractors*: small, project-specific programs that FlowBrain re-runs on every index and checks fact by fact.
2. **See.** The viewer shows what was understood: features, screens, contracts between services, business rules, impact of a change, and how well each file is understood (0 to 100).
3. **Verify.** You go through it and decide: is this right? Each screen tells you what is still uncertain and why.
4. **Correct.** Corrections are saved as plain files inside `.flowbrain/` (versionable, reviewable in a PR). Rules can be locked in by a test.
5. **Answer deterministically.** No query calls an LLM. The agent (through the MCP server) and you (through the CLI or the viewer) get the same answer, with the same evidence, every time.

## Start here: type `flowbrain`

In your project folder, or in any of its sub-repositories:

```bash
flowbrain
```

- **First time:** a setup assistant runs everything in order. It prepares the machine, shows the repositories it found (with their technology) so you choose which ones go in and how they are grouped into *brains* (one per repo, or one for everything), indexes them, connects the MCP server and offers the full analysis with the agent you pick (Claude Code, Codex, OpenCode or any other: it gives you the prompt to paste). If you stop halfway, next time it resumes from the first pending step.
- **Already set up:** an interactive menu (arrow keys and Enter, or the option number) with what you can do there:

| Option | What it does |
|---|---|
| Set up / update this project | Detects the sub-repositories, builds the brains and indexes everything. |
| Analyze the whole project | Runs the full analysis with the agent you choose: study each repo, the communication between services, the features and their specifications. |
| Re-index | Runs parsers and extractors again and regenerates the viewer. |
| Open the viewer | Serves it on `http://127.0.0.1:4780` to see and correct what was understood. |
| See status | Repositories up to date, counts and known gaps of each brain. |
| Connect an agent (MCP) | Registers the MCP server in Claude Code, Codex or another client. |
| Update FlowBrain | Installs the latest version and registers the MCP again with it. The menu header tells you when there is a new one. |

Every option runs the same commands you can type by hand (`flowbrain --help` lists them all). The menu, the help and the files FlowBrain creates are in English; Spanish is available as a second language.

### Or the app, with all your projects: `flowbrain app`

It opens `http://localhost:4770` with every project that has FlowBrain on your machine. From there you can:

- **Open** the viewer of any of them and switch with the selector in the header, without starting anything.
- **Import** a folder. If it already has `.flowbrain/` it is added as it is; if not, it shows the repositories it found, you choose which ones go in and it indexes them. It can also look for every project inside a folder you point to.
- **Do what the menu does:** reindex, see the status, answer questions, connect an agent and update.
- **Analyze the whole project:** the app opens a console with the agent you choose, where it asks you and requests permissions.

When FlowBrain changes or there is a new version, a button appears in the header to restart or update.

In the header of each project, *Back to…* goes back step by step the way you came, at the same height of each screen.

It installs as an app from the browser (Settings says how) and, if you want, starts with the computer. Only your machine can open it. Taking a project off the list deletes nothing from its folder. The terminal menu stays the same: use whichever you prefer.

## The questions you can ask

Each question has an answer in the viewer (for you), in the MCP server (for your agent) and in the CLI.

| Question | In the viewer | MCP tool | CLI |
|---|---|---|---|
| **What does the AI understand about my project?** | *Features* (the product, as the AI sees it) and *Fidelity* (how well each file is understood) | `feature`, `fidelity` | `flowbrain feature`, `flowbrain fidelity` |
| Which features does it think the product has? Is the list right? | *Features*: one card per feature, with its code, tables, endpoints and tests | `feature` | `flowbrain feature <id>` |
| What did it **not** understand? | *Fidelity* (where the chain breaks, and what to do) and *Unassigned* (files that belong to no feature) | `fidelity`, `unassigned` | `flowbrain fidelity --plan`, `flowbrain unassigned` |
| Which business rules does it think the product enforces? Are they true? | *Specifications*: each use case with its rules, the file that implements each one and the test that verifies it | `specs` | `flowbrain specs [feature]` |
| How does this screen work, end to end? | *Screens*: where you arrive from, what wraps it, what it calls in the back end | `screen` | `flowbrain screen </route>` |
| Which services talk to each other? Is any call broken? | *Contracts*: calls nobody serves, endpoints nobody calls, fields that do not match | `drift`, `contract_of` | `flowbrain drift`, `flowbrain contract` |
| What breaks if I change this? | *Impact*: everything that depends on a piece, directly or indirectly, across brains | `impact`, `who_calls` | `flowbrain impact <piece>` |
| How risky is this diff? | — | `risk` | `git diff \| flowbrain risk --diff -` |
| How is everything connected? | *3D Map* | `walk_graph`, `find_node` | `flowbrain traverse`, `flowbrain search` |

## How to verify, screen by screen

- **Features.** Read each card: is the name the one your team uses? Is the description what the feature does? Does it own the right code? Features without a description or without tests are counted at the top, so you know where to start.
- **Fidelity.** Every file gets a score from 0 to 100: how much of it is joined to the graph (calls, HTTP requests, tables, endpoint flows, response types, screens). Each row shows the chain: which link was understood, where it breaks and what does not apply. Below, what is missing and who solves it: *you* (a decision only a person can make, saved from the viewer) or *the agent* (copy the plan and paste it).
- **Specifications.** Each use case is written as plain-language rules (business rules and screen rules), each with the file that implements it and the test that verifies it. If something is not what the product does, mark it *"This is wrong"* with a comment: the agent fixes it. If a rule has no test, *request the test*: the agent writes it, runs it and comes back with one of four results (verified, the test was missing, the rule is wrong, or the code does not comply, which goes to development). FlowBrain never changes production code. The *Tests* tab of a feature and of a use case shows the same, with the same buttons. The *Tests* tab of each feature also shows what already exists and no use case names: tests, endpoints and screens. *"Request linking them"* has the agent join them to the use cases there are, or say they are technical; it never creates new ones. In each rule, the file that fulfills it and the test that verifies it open right there, with only their lines, as in the *Tests* tab of a change; selecting lines asks the agent to change them in the active branch of your folder.
- **Unassigned.** Files that belong to no feature, grouped by folder (configuration and start-up, in any language, go apart in a folded line and do not count; «It is product» puts one back), each with a recommended feature, the reason and its confidence (high: endpoints or direct imports with a clear winner; low: only folder neighbors or almost a tie; medium: the rest). Filter by confidence. With `flowbrain viewer --serve`, one click assigns a file, «Accept the high-confidence ones» assigns them in bulk after confirming how many, and «View code» shows the file. «Request» (on each file), «Request the N» (on a folder, counting what the filters leave) and «Request the N in the list» build a list, like «Request the test» in Specifications: it lives in the same side panel, «Requested files», which opens and closes next to the title and is remembered in this browser. There you remove files one by one or empty the list, pick the provider and model, see the estimated cost, and «Request all» sends only what is in the list as a batch, in batches of up to 30 files per brain and repo, with permissions limited to the brain's pages and `_drafts/`; you see «X of N batches», «Cancel all» stops it, and when it finishes each file says «✔ Resolved by the agent» or «It could not resolve it» with the reason and «Request again», in the panel and next to its button, and the page brings the new data by itself (as on every screen of the request). «Download .md» takes the whole list, for any agent with access to the repos; on the static page, or without an agent, it is the only way. «Propose new feature» and «Create library» stay as separate requests, opened next to the file or list that asked for them. Shared code is assigned to a library (`lib`) or you ask to «Create library»; files with no hint become a «Propose new feature» request (a draft in `_drafts/product/`) or get marked «Not product» (a file or a folder, with its reason, in `not-product.yaml`), which stops listing them and is undone from «Marked as not product».
- **Contracts.** What one service calls and nobody serves, and what is served and nobody calls: broken integrations and endpoints you could delete. Also, how far a migration from one service to another has gone.
- **Drafts.** What the agent (or `flowbrain draft`) left in `_drafts/` for review: features, specifications, libraries, other technical pages and notes (`flowbrain-note`), with the same filter as the other screens. It has no tab: you get there from the «Agent» button («Open the full review»), and its title carries the same number as the «To review» stage. Each one shows what it changes against the current page (a new page, or field by field and section by section). With `flowbrain viewer --serve`: «Accept» promotes it like `flowbrain promote` (if the brain stops compiling, it is undone and you see the error) and reloads the viewer with what is new; «Accept all» does the same with the filtered list; «Discard» deletes it (it asks first: it can't be undone); «Request a fix» sends it back to the agent with your note, in the same request as the other screens. On the static page, the screen gives the terminal commands.
- **The request to the agent, the same everywhere.** Everything you request (tests, use cases, files to assign, fidelity gaps, drift, descriptions, draft fixes) goes to a single list, in the «Agent» button of the top bar. It works like a cart: it carries one number (what there is to request plus what there is to review) and its panel has three stages, each with its number: «To request» (provider, model, estimated cost, «Request all», «Download .md», «Empty the list»), «Working» (the progress of each batch and «Cancel all»; what is running doesn't add to the number) and «To review» (the drafts, with «See changes», «Accept», «Discard», «Request a fix» and «Accept all», and the rules to decide from Specifications). When you send a batch, the panel switches to «Working» by itself; if it finishes and left something new to review, to «To review». It remembers the open stage. On the static page, «To request» still works with the .md and «To review» explains that you need to open the viewer from the menu. When a batch finishes, each item says how it ended, in the panel and next to its «Request» button on the screen: «✔ Resolved by the agent» with what changed (the new test, the new score, the assigned file, the draft to review) or «It could not resolve it» with the reason the agent gave and «Request again». The page brings the new data by itself (it waits while you are typing) and returns to the same screen, filters and scroll; if the batch finished while you were looking at something else, the «Agent» button tells you. «Close the summary» clears those marks. The provider list shows the agents found on your machine: Claude Code and any that speaks the [Agent Client Protocol](https://agentclientprotocol.com) (OpenCode, Gemini CLI, GitHub Copilot, Cursor, Qwen, goose, Kimi and more; Codex needs `npm install -g @agentclientprotocol/codex-acp`), each with its own models. One that is not recognized is added in `~/.config/flowbrain/agents.json`: `{ "my-agent": { "name": "My agent", "command": "my-agent", "args": ["acp"] } }`.
- **Changes.** Everything open in your repositories: branches, worktrees and pull requests, from GitHub and Bitbucket alike (it needs `flowbrain viewer --serve`). Open one to see its diff, the use cases and rules it touches, which rules have no test, the coverage of what changed and its map: for each use case, the path from the screen to the data, with the steps that change and the rules with no test. It tells you what is missing to approve; you approve on GitHub or Bitbucket. Tests opens with the *tests that were already there* and this change alters, each one with its diff: say whether it still holds. In the code of a rule you can select lines and ask the agent to change them: it does so in your folder, without committing, and only with that branch active. Tests run only after you confirm the exact command; if something fails, you can ask the agent to fix the code without touching the tests. In a monorepo, a change is analyzed in every package a brain indexes.
- **Impact.** Choose a piece and see everything that depends on it. Use it to plan a change, review a PR or estimate the risk before touching something shared.

Each empty or cut-down list says why and offers the next step, so an empty screen is never a silent error.

## Why it becomes more deterministic

- **Evidence, not opinions.** Every fact cites `repo:path#Ln`. If the line moves or disappears, the fact is flagged.
- **Extractors, not one-off answers.** What the agent learned about your project is code (`.flowbrain/<brain>/extractors/`) that runs on every index, with checks (`checks.yaml`) that must keep passing.
- **A failed extractor does not empty the map.** Its last good result stays in use, and `flowbrain status`, the index commands and the Fidelity screen say which one failed and why. Extractors of the same repo can share files in their folder (`_lib.mjs`, `lib/`); approving them covers those files too.
- **A false path is worse than a gap.** A generic executor (an `executeUseCase`, a command bus, a mediator, a handler or a strategy that receives the implementation as a parameter) does not lead to all of its implementations: each endpoint goes down only through the one its caller passes. What the parser cannot resolve stays as a notice, with the candidates, and coverage and fidelity count it as a gap to complete with an extractor, in any language.
- **Corrections are files.** What you confirm or correct in the viewer is written to `.flowbrain/`, reviewed in PRs like any other change, and survives re-indexing.
- **Rules locked by tests.** A rule with a test stops being an interpretation: if the code stops complying, the test says so.
- **No LLM in the queries.** The MCP server, the CLI and the viewer read the same graph. The agent stops grepping your repository and opens the exact file it needs.

The more you verify, the less the agent has to guess.

## Learn more

- [README](../README.md): what FlowBrain answers and how it is built.
- [CONTEXT.md](CONTEXT.md): how little context it uses and how it keeps up while you develop.
- [INSTALL.md](INSTALL.md): installation, manual setup and CI.
- [SCHEMA.md](../SCHEMA.md): the graph contract.
- [PARSERS.md](PARSERS.md): how to add a parser.
