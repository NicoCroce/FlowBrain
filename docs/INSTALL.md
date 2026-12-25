# Installing in Claude Code

[Español](INSTALACION.md) · **English**

## The short way: `flowbrain install` inside the project

The first time on a machine, from this repo (after that, the `flowbrain` command is on your PATH):

```bash
cd /ruta/al/proyecto
pnpm -s -C /ruta/a/este/repo flowbrain install "$PWD"
```

From then on, in any project:

```bash
cd /ruta/al/proyecto
flowbrain install
```

`install` does everything: it sets up the `flowbrain` command and the Claude Code hooks (without tying them to a folder), creates `.flowbrain/` in the project, asks which folder holds the repositories (Enter: the project folder; in a monorepo, the packages folder) and whether you want one brain per repository or all of them in one, indexes, and leaves the viewer at `.flowbrain/flowbrain.html`. At the end it prints the two MCP server lines, which you run only once per machine. Without a terminal (CI, an agent) it doesn't ask: `--repos <folder>` and `--split` or `--single` provide the same answers.

Running it again updates everything. To regroup repos or turn off communication, edit `.flowbrain/flowbrain.yaml` (see "Multiple brains"). The hooks and the MCP server use the `.flowbrain` in the folder where Claude Code was opened, or in any folder above it; outside a project they do nothing. `.flowbrain/.gitignore` excludes derived files (`_build/` and the viewer).

### The menu

In a project without `.flowbrain/`, `flowbrain` starts a **wizard** with the steps in the only order that works, since each one uses what the previous one leaves behind:

1. **Requirements:** gets the machine ready (`flowbrain setup`) and warns if git is missing or if no known coding agent is found (Claude Code, Codex, OpenCode); if there's none, it carries on anyway.
2. **Repositories:** asks for the folder, shows the subrepositories with their technology and what is visible at first glance, lets you choose which ones to leave out and whether to use one brain per repo or a single one, and only writes `.flowbrain/` once you confirm. If the folder has no code, it creates nothing.
3. **Index:** the parsers run.
4. **Agent (MCP):** connects it to the agent you choose, if you accept.
5. **Full analysis:** asks for your OK, because it's the slowest step, and asks which agent to use (see below).
6. **Viewer.**

Each step first checks whether it's already done (`flowbrain.yaml`, `_build/graph.json` and each brain's `profile.md`), so if you stop and type `flowbrain` again it resumes from the first pending step; the menu marks that step as **Next step** and starts with it selected.

Once configured, `flowbrain` with no arguments (or `flowbrain menu`, which always opens it), in a terminal, opens a menu with what you can do in the project you're in (it also finds it from a subrepo):

- **Configure this project** (without `.flowbrain/`): the same as `flowbrain install`. With the project already configured, **Update configuration** brings the command, the hooks and the Claude Code commands up to date, and reindexes.
- **Analyze the whole project:** asks which agent to use and opens it with the end-to-end analysis, in order: study of each repo and extractors (`flowbrain coverage --guide`), communication between services (`flowbrain evidence --guide`) product features (`flowbrain feature --guide`) and the specifications of each feature (`flowbrain specs --guide`). If the project isn't configured, it configures it first. The analysis is always complete: there is no quick version.
- **Reindex** and **View status** (all brains).
- **Open the viewer:** serves it at `http://127.0.0.1:4780` (or the next free port) so you can view and correct things from the page, and opens the browser. If a FlowBrain viewer is already running for the same project, it opens that one. It keeps running until Ctrl+C, which stops it and returns to the menu. If the server can't start, it opens `flowbrain.html` (read-only) and explains why.
- **Connect an agent (MCP):** registers the server for all your projects in the agent you choose; asks first.
- **Update FlowBrain:** from the repo, `git pull --ff-only`, `pnpm install` and `flowbrain setup --mcp`; with the published package, `npm install -g @nicocroce/flowbrain@latest`. Then it runs `flowbrain setup --mcp`, which registers the MCP server again with the new version in the agents that already had it. Asks first; if you already have the latest, it says so. When you open the menu and a newer version is published, the header tells you.

`flowbrain setup` gets the machine ready (command, hooks and Claude Code commands) without touching any project. Without a terminal, `flowbrain` with no arguments prints the help.

### Which agent

FlowBrain neither ships nor picks a model: the parsers don't use AI, and whatever they don't understand is filled in by the coding agent you use, with whatever model it has configured. The instructions are the same for all of them (printed by `flowbrain coverage --guide`, `evidence --guide` and `feature --guide`) and FlowBrain verifies what the agent writes. The menu offers the ones it finds installed:

| Agent | Analysis | MCP |
|---|---|---|
| Claude Code | `claude "<pedido>"` | `claude mcp add --scope user flowbrain -- flowbrain serve --sync` |
| Codex (OpenAI) | `codex "<pedido>"` | `codex mcp add flowbrain -- flowbrain serve --sync` |
| OpenCode | `opencode --prompt "<pedido>"` | an `mcp.flowbrain` entry (`type: local`) in `~/.config/opencode/opencode.json`: the menu shows it for you to paste |
| Other | the menu prints the request so you can paste it into the agent you use (it must be able to run commands) | `flowbrain serve --sync` over stdio, in any MCP client |

The `/flowbrain-*` commands and the hooks are Claude Code features; with other agents, the analysis request already includes everything needed.

### Having a model analyze the real communication

The console matches calls to endpoints by method and path. That isn't enough to know which server a call goes to: two APIs can expose the same paths. When a call matches in more than one brain, it isn't linked to any of them and stays disputed, until a connection declared in `.flowbrain/flowbrain.yaml` states which service each base URL points to.

That analysis is done by a model. `flowbrain install` adds the `/flowbrain-index` command to Claude Code: open Claude Code in the project folder and type `/flowbrain-index` (or ask it to "index this project with FlowBrain"). The model reindexes, runs `flowbrain evidence`, follows each URL variable to its value in example, configuration and infrastructure files, writes the connections it could confirm (`origin: modelo`, with its `evidence`) and reports back what it confirmed, its doubts and opportunities for improvement. It doesn't open real `.env` files: if a value only lives there, it asks you.

With another agent, the same instructions come from `flowbrain evidence --guide`.

The rest of this document describes the manual installation, with the brain folder wherever you want.

### Uninstalling, and what touches `~/.claude`

`flowbrain install` and `setup` add FlowBrain's hooks to `~/.claude/settings.json` (keeping a dated backup, `settings.json.flowbrain.<date>.bak`, never overwriting an earlier one) and five slash commands to `~/.claude/commands/`. `--no-hooks` skips both. `flowbrain uninstall` removes FlowBrain's hooks (other hooks stay), deletes those commands and prints the line that removes the MCP server (`claude mcp remove --scope user flowbrain`).

Environment variables: `FLOWBRAIN_AGENT_TIMEOUT_MS` (how long an agent run may take, 30 minutes by default; then it is stopped and marked `timeout`), `FLOWBRAIN_AGENT_CAP_USD` (spending cap for a batch: once passed, the remaining batches are cancelled), `FLOWBRAIN_NO_UPDATE_CHECK` (do not ask npm for the latest version), `FLOWBRAIN_SYNC_WAIT_MS` (how long `serve --sync` waits for a reindex before answering from the previous graph, 20 seconds by default) and `FLOWBRAIN_DEBUG=1` (print the stack trace of an error). A «test» request to the agent can only write test files and cannot edit manifests, `.git` or CI.

## With the published package (`@nicocroce/flowbrain`)

```bash
npx @nicocroce/flowbrain init mi-brain --claude-code
```

It creates the brain (structure, `SCHEMA.md`, `README.md`), compiles it, registers the hooks (`UserPromptSubmit`, `SessionEnd`, `PreToolUse` and `SessionStart`) in `~/.claude/settings.json` (keeping your other hooks and leaving a `settings.json.flowbrain.bak` backup) and prints the only line left to run, the one for the MCP server:

```bash
claude mcp add --scope user flowbrain -- npx -y @nicocroce/flowbrain@0.1.1 serve --root /ruta/absoluta/a/mi-brain
```

The hooks and the server use a pinned version (`@nicocroce/flowbrain@0.1.1`) so that a new release doesn't change behavior without notice. `init` never overwrites existing files and can be run again. Without `--claude-code` it doesn't touch the Claude Code configuration. The package is named `@nicocroce/flowbrain` (the `flowbrain` name on npm belongs to another project) and installs the `flowbrain` command.

## From the repo (development)

FlowBrain can also be used from this repo with `pnpm` (`pnpm flowbrain init …` generates commands that point to the repo). In the examples:

- `FLOWBRAIN_TOOL` is the path to this repo (the FlowBrain code).
- `FLOWBRAIN_ROOT` is the path to your brain (the folder with `product/`, `technology/` and `_build/`).

## 1. Compile the brain

```bash
pnpm -s -C "$FLOWBRAIN_TOOL" flowbrain compile --root "$FLOWBRAIN_ROOT"
```

## 2. MCP server (user scope)

```bash
claude mcp add --scope user flowbrain -- pnpm -s -C "$FLOWBRAIN_TOOL" flowbrain serve --root "$FLOWBRAIN_ROOT"
```

The server reloads the graph on its own when `_build/graph.json` changes, so there's no need to restart it after compiling.

## 3. UserPromptSubmit hook

In `~/.claude/settings.json`, replacing the paths:

```json
{
  "hooks": {
    "UserPromptSubmit": [
      {
        "hooks": [
          { "type": "command", "command": "pnpm -s -C /ruta/a/brain-tool flowbrain hook claude-code --root /ruta/a/mi-brain" }
        ]
      }
    ]
  }
}
```

The hook reads the JSON that Claude Code sends on stdin (`prompt`, `cwd`) and injects a `<flowbrain-context>` block with:

- the current repo, if the name of the git root directory matches the id (without `repo-`), the name or an alias of a `repo` node;
- `trace` for each HTTP path or file mentioned that exists in the graph (at most 3);
- `walk_graph` (neighbors in both directions) for each node mentioned by exact id, name or alias (at most 5).

The default budget is 1500 tokens. If anything fails, the hook exits with code 0 and no output: it never blocks the prompt.

## 4. SessionEnd hook (contradiction notes)

Same command, also registered under `SessionEnd`:

```json
{
  "hooks": {
    "SessionEnd": [
      {
        "hooks": [
          { "type": "command", "command": "pnpm -s -C /ruta/a/brain-tool flowbrain hook claude-code --root /ruta/a/mi-brain" }
        ]
      }
    ]
  }
}
```

The hook tells the events apart by `hook_event_name`. When the agent finds that the code contradicts the brain, it writes a `flowbrain-note <id-del-nodo>: <qué cambió>` line in its response (as requested by the `<flowbrain-context>` block and the rules block in `CLAUDE.md`). When the session closes, the hook reads the transcript and appends those lines to `_drafts/notes/<id>.md`. It spends no tokens and blocks nothing. By hand: `flowbrain note <id> <texto>`.

### Notices when searching (`PreToolUse` and `SessionStart`)

`flowbrain setup` (or `install`) registers them and copies a light script to `~/.claude/hooks/flowbrain-hint.mjs`: it runs before every search, read and edit, so it does not start the whole FlowBrain (about 40 ms). It never blocks a search or a read; the first edit of a request, only while the agent has not told you what it understood. Coming from an earlier version, `flowbrain status` says they are missing and `flowbrain setup` adds them. How they work: [CONTEXT.md](CONTEXT.md).

## 5. Verification in CI

```bash
pnpm -s -C "$FLOWBRAIN_TOOL" flowbrain verify --root "$FLOWBRAIN_ROOT" --repos /ruta/a/los/clones
```

It looks for each repo's clone as `<carpeta>/<id>`, `<carpeta>/<id sin repo->` or `<carpeta>/<alias>` (or `--clone repo-x=/path`). It exits with 1 if new doubtful edges show up. Edges from repos without a local clone aren't verified and keep their previous state.

### Keeping the brain up to date

```bash
pnpm -s -C "$FLOWBRAIN_TOOL" flowbrain sync --root "$FLOWBRAIN_ROOT"      # reindexes the repos whose clone moved ahead and recompiles
pnpm -s -C "$FLOWBRAIN_TOOL" flowbrain status --root "$FLOWBRAIN_ROOT"    # repos up to date or not, counts and gaps; exits with 1 if anything is out of date
pnpm -s -C "$FLOWBRAIN_TOOL" flowbrain doctor --root "$FLOWBRAIN_ROOT"    # installation diagnostics (read-only)
```

To make the agent always query against the current code, register the server with `serve --sync`: when a clone has moved ahead, it reindexes and recompiles before answering.

`sync` uses the clone path saved by `flowbrain index` (relative to the brain); if the clone is somewhere else, `--repos <folder>` looks it up by name. It doesn't run `git pull`.

## Multiple brains

To split groups of repos (for example, current from legacy) into up to 8 brains, with optional communication between them:

```bash
mkdir ~/cerebros
pnpm -s -C "$FLOWBRAIN_TOOL" flowbrain brains propose /ruta/a/los/repos --root ~/cerebros   # writes ~/cerebros/flowbrain.yaml
# edit flowbrain.yaml: group the repos into brains, answer the questions, turn on communication
pnpm -s -C "$FLOWBRAIN_TOOL" flowbrain brains apply --root ~/cerebros                      # creates and indexes each brain
pnpm -s -C "$FLOWBRAIN_TOOL" flowbrain brains --root ~/cerebros                              # what exists and who each one talks to
pnpm -s -C "$FLOWBRAIN_TOOL" flowbrain connections --root ~/cerebros --brain vigente          # which calls travel to other brains
open ~/cerebros/flowbrain.html                                                          # viewer: one brain drawn for each
```

```yaml
version: 1
brains:
  - name: vigente
    repos:
      - path: /ruta/a/web
      - path: /ruta/a/api
  - name: historico
    curated: false            # no human review: every answer warns about it
    repos:
      - path: /ruta/a/api-vieja
communication:
  - between: [vigente, historico]
    active: true             # false: no hints or relationships between the two
connections:                  # optional: which service calls which, and what tells them apart
  - from: vigente/svc-web
    toward: historico/svc-api-vieja
    by: LEGACY_API_URL      # base URL or host variable
```

The MCP server and the hooks point to the registry folder instead of a single brain. `flowbrain brains register --root ~/brains` registers the hooks in Claude Code (replacing those of a previous brain) and prints the `claude mcp add` line for the server. Each query uses the brain of the repo you're in; if the piece isn't there, or you are in a folder that holds several repos, the MCP server looks in the others and says where it searched. `brain` (or `--brain` on the CLI) picks one. Running `apply` again updates; changing `communication` or `connections` takes effect on the next query, without reindexing.

## 6. Rules for the agent

```bash
cd /ruta/a/un/repo
pnpm -s -C "$FLOWBRAIN_TOOL" flowbrain gen claude --root "$FLOWBRAIN_ROOT" --repo "$PWD" --write
```

Targets: `claude` (block in `CLAUDE.md`), `agents` (block in `AGENTS.md`), `cursor` (`.cursor/rules/flowbrain.mdc`) and `windsurf` (`.windsurf/rules/flowbrain.md`). In `CLAUDE.md` and `AGENTS.md` the block sits between `<!-- flowbrain:rules:start -->` and `<!-- flowbrain:rules:end -->`, so regenerating it doesn't touch the rest of the file. Without `--write`, it prints it. `--repo` accepts a directory or a repo id.

The rules also ask the agent to say what it understood before the first edit of a change: what will be different, what it touches and reaches, which specifications it meets and what is not clear. It goes on by itself unless a doubt changes what gets built, a confirmed rule is contradicted or it reaches something you did not mention. In Claude Code, if it is about to edit code without having told you anything, the first edit waits until it does (three times at most per request, so it never gets stuck; `FLOWBRAIN_NO_HOLD=1` turns it off). In other agents it is only an instruction. In a project that already has the rules, `flowbrain install` updates them.

## 7. Viewer

`flowbrain compile` writes `_build/viewer.html`: a single file with the graph and Cytoscape embedded, with no server or network. Open it with a double click. It has filters by type, status and origin, search, and clicking a node shows its details, its edges with evidence and the link to its page. Endpoints and files start out hidden.

## 8. Trying it by hand

```bash
pnpm -s -C "$FLOWBRAIN_TOOL" flowbrain context --root "$FLOWBRAIN_ROOT" --repo . --prompt "¿qué se rompe si cambio /checkout?"
```

## Publishing a version (maintainers)

```bash
pnpm release patch     # or minor, major, x.y.z; without an argument, the current version
```

First add a `## x.y.z` section to `packages/flowbrain/CHANGELOG.md` with what changes (it can stay uncommitted: it goes into the version commit). The command checks that you are on `main`, with no other changes and up to date with `origin`; bumps the version, commits and pushes it; waits for the CI of that commit to be green (it reads it with `gh`; without `gh`, or with a red or missing run, nothing is published); runs `npm publish --tag next` (typecheck, tests, build and 2FA): a new version always goes to the `next` channel, never straight to `latest`; waits for npm to finish processing the version (it takes a few minutes, and you must not publish again); and creates the `vx.y.z` tag on GitHub with the CHANGELOG notes, plus a release if `gh` is installed. If something fails halfway, run it again with the same version and it picks up where it left off. `--dry-run` shows what it would do without touching anything, including the CI state of the commit.

Try the version with `npx -y @nicocroce/flowbrain@next --version` and then promote it:

```bash
pnpm release 0.3.0 --promote            # moves latest to 0.3.0 (asks for 2FA); --dry-run shows the dist-tags
```

It refuses a version that is not published or that is lower than the current `latest`.

### Publishing a version from an earlier commit

When `main` piled up changes that read better as several versions, each one is published from its cut commit:

```bash
pnpm release 0.3.0 --from a4486a8 --dry-run    # what is missing, touches nothing
pnpm release 0.3.0 --from a4486a8 --prepare   # builds the branch and checks it, no publishing
pnpm release 0.3.0 --from a4486a8              # publishes
```

First, the committed CHANGELOG on `main` must have the `## x.y.z` section for each version. The command builds the `release/vx.y.z` branch in a temporary worktree (the `main` checkout is not touched): the cut plus a "Version x.y.z" commit with that version in `package.json` and the CHANGELOG up to that version. It requires a green CI run for the cut commit (CI runs on `main`; the branch only adds the version), runs `npm publish --tag next` from there (typecheck, tests, build and 2FA), waits for npm to show the version, pushes the branch, creates the `vx.y.z` tag on the version commit, pushes it and creates the release if `gh` is installed. `--prepare` does everything short of publishing: the branch, typecheck, tests, build and `npm pack --dry-run`; it pushes nothing. Versions go in order: the command refuses one lower than the latest on npm, or one while an earlier CHANGELOG version is still unpublished. Like the normal mode, it can be run again if something fails halfway.

CI runs only for the tip commit of each push to `main`, so a cut that was pushed together with later commits has no run of its own. `--no-ci` (only with `--from`) publishes such a cut anyway: it prints the state of that commit's CI and a warning, and the only check left is the typecheck, tests and build that `npm publish` runs on your machine. Push each cut on its own to avoid needing it.

After each release, update the visual changelog (`changelog/`, served by GitHub Pages at https://nicocroce.github.io/FlowBrain/changelog/). In Claude Code, `/release-changelog x.y.z` does it end to end: it writes the version's English and Spanish entries in `scripts/changelog/content.mjs` from the CHANGELOG and DECISIONS, shoots the new features in the sample project (`scripts/changelog/sample.mjs`, never a real project), rebuilds both pages with `pnpm changelog`, checks them in a browser and commits without pushing. `pnpm changelog --check` tells whether the pages are up to date with `content.mjs`.

## Pull requests in the Changes screen

- **GitHub:** FlowBrain uses the session of the GitHub CLI. Run `gh auth login` once.
- **Bitbucket Cloud:** set `BITBUCKET_TOKEN` (an access token of the repository, project or workspace), or `BITBUCKET_EMAIL` and `BITBUCKET_API_TOKEN`. Permission to read repositories and pull requests is enough. Start the viewer from a terminal that has them.

Without them, branches and worktrees still show, and the screen says which repositories' pull requests could not be read and why.

## In every pull request (GitHub Action)

It needs `.flowbrain/` committed in the repository and a published version that has `flowbrain pr` (later than 0.16.0).

```yaml
# .github/workflows/flowbrain.yml
name: FlowBrain
on: pull_request
permissions:
  contents: read
  pull-requests: write
concurrency:
  group: flowbrain-${{ github.event.pull_request.number }}
  cancel-in-progress: true
jobs:
  impact:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: NicoCroce/FlowBrain@vX.Y.Z   # the release you use
```

- **It leaves one comment and replaces it on each push.** The whole report is also in the summary of the run. It says what the pull request reaches, and three reasons to look at another open one: git cannot merge both, both change the same function, or one changes a function the other uses. Sharing only a file, a constant, a type, an endpoint or a table goes folded, without a warning.
- **It compares with the pull requests open when it runs.** One opened later warns in its own comment.
- **Install the dependencies before it** (`npm ci`) if you want the types of your packages resolved, as on your machine.
- **Your project's extractors do not run by default,** and the comment says so. With `run-extractors: true` they do, with no sandbox on Linux: they are programs a pull request can change, like its tests.
- **Pull requests from forks** get a token from GitHub that cannot comment: the report stays in the summary of the run. Do not switch to `pull_request_target` to avoid it: it would run code from the fork with write permission.
- **A brain kept in another repository:** check out both with `path:`, in the folders `flowbrain.yaml` names, and pass `path` (the repository of the pull request) and `root` (the folder with `flowbrain.yaml`).
- Other inputs: `lang` (`en`, `es`), `comment: false` (only the summary), `version` and `token`.

**Bitbucket, or by hand.** `flowbrain pr` prints the same report as Markdown (`--json` for data) and reads the pull requests of both hosts. In Bitbucket Pipelines it takes the number from `BITBUCKET_PR_ID`; it does not publish the comment there. It needs the whole history of the clone and the index of that commit (`flowbrain sync`). Without a pull request, it compares the branch with the main one.

**What it does not see:** a function this pull request deletes and another one starts using, because it is no longer in the indexed code; and the pull requests of other repositories.
