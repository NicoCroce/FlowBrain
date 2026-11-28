---
name: release-changelog
description: Update FlowBrain's visual changelog (changelog/index.html and index.es.html, on GitHub Pages) for a release. Writes the version's English and Spanish entries from packages/flowbrain/CHANGELOG.md and docs/DECISIONS.md, shoots each new feature in the sample project, rebuilds both pages, verifies them in a browser and commits without pushing. Use after `pnpm release x.y.z` (or before it, from the version's cut commit), or when asked to update the changelog page.
argument-hint: "<version> [--cut <commit>]"
---

# Update the visual changelog for a release

The visual changelog is `changelog/` at the repo root, served by GitHub Pages:
https://nicocroce.github.io/FlowBrain/changelog/ (English) and `…/changelog/index.es.html` (Spanish).
Both pages are generated from one shared source, `scripts/changelog/content.mjs`, by `pnpm changelog`
(`scripts/changelog/build.mjs`). Never edit the HTML by hand.

Argument: the version (`0.6.0`). Optionally `--cut <commit>` when the version is published from a cut commit
(`pnpm release x.y.z --desde <commit>`); then the code to shoot is that commit, not `main`.

Talk to the user in Spanish; the entries go in English and Spanish, in user language (what the user sees and does,
not internals). Commit messages in English, never with Claude attribution (no Co-Authored-By, no «Generated with»).
Never push, never publish to npm, never change the repo or Pages settings.

## 1. Gather what changed (no invention)

- The version's section in `packages/flowbrain/CHANGELOG.md` is the list of features. Read it whole.
- `git log --oneline v<previous>..<cut or HEAD>` and the `docs/DECISIONS.md` entries those commits cite: they explain
  what each feature does, why and how it is used, and give the exact UI labels.
- Get the English label of each Spanish UI string from the viewer source (`packages/viewer/src/*.ts` pairs them as
  `L("English", "Español")` / `["English", "Español"]`): quote buttons with the label the screenshot shows.
- Write only what those sources say. If the CHANGELOG looks wrong, tell the user; do not change it here.

## 2. Write the entries in `scripts/changelog/content.mjs`

- Add the new version at the top of `VERSIONS`, with `latest: true`, and remove `latest` from the previous one.
  `date` is the CHANGELOG date. `tag: true` (every version from 0.1.1 on has a GitHub release; the build links
  `github.com/NicoCroce/FlowBrain/releases/tag/v<version>` and `npmjs.com/package/@nicocroce/flowbrain/v/<version>`).
- `summary`: one or two sentences, EN and ES. One `feature` per CHANGELOG bullet (merge tiny ones, as 0.5.0 «tested
  with a real agent» does). For the big ones use the three parts the other versions use: **What it does / Qué hace**,
  **What it is for / Para qué sirve**, **How to use it / Cómo se usa**. Same tone, length and markup as 0.4.0 and 0.5.0.
- Terminal-only features (menu, CLI output) go as `terms` blocks with the real output: run the command in the sample
  project (or render it as `MENU_EN` was, from `packages/cli/src/menu.ts`) and copy it, never paraphrase.
- Every `fig` has alt and caption in both languages; the image file is the same for both.

## 3. Build the sample project and shoot the screenshots

Never shoot Gloouds, gestDoc or any real project. Use the sample (three repos from `fixtures/repos` plus
`scripts/changelog/sample/`), in the session scratchpad:

```bash
node scripts/changelog/sample.mjs <scratchpad>/sample [--cli <checkout>] [--port 4811]
```

- `--cli` defaults to this repo. If `--cut` was given and `main` moved past it, make a worktree of the cut
  (`git worktree add --detach <scratchpad>/wt <cut>` and `pnpm install --offline` in it) and pass `--cli <scratchpad>/wt`.
  Remove the worktree at the end (`git worktree remove --force`).
- It runs with `HOME=<dir>/home`, so the MCP is never registered in the user's configuration.
- It prints a `.claude/launch.json` entry (`changelog-sample`, with `FLOWBRAIN_AGENTE` pointing at
  `scripts/changelog/fake-agent.mjs`). Add it (pick a free port) and start it with `preview_start`; never run
  servers with Bash. `.claude/launch.json` is not versioned: remove the entry when done.
- If a new feature needs data the sample lacks, add it to `scripts/changelog/sample/` (repos overlay or
  `flowbrain/<brain>/product|_drafts`) so the next run has it too, and say so in the commit.
- The fake agent answers batches without cost: an «assign files» request resolves `productos.ts` and `carrito.ts`
  and leaves `App.tsx`/`main.tsx` unresolved with a reason; any other request leaves the draft
  `feat-pagos-webhook.md`. `FAKE_AGENT_WAIT` (ms, default 20000) gives time to shoot the Working stage.

Shoot with headless Chrome (sharp, 1.5x) through `scripts/changelog/cdp.mjs` (commands in its header):

```bash
node scripts/changelog/cdp.mjs launch <scratchpad>/chrome
node scripts/changelog/cdp.mjs nav "http://127.0.0.1:4811/#/grafo"
node scripts/changelog/cdp.mjs click 'button[data-acc=tz]'
node scripts/changelog/cdp.mjs shot changelog/img/060-<what>.webp          # whole viewport, 2400x1370
node scripts/changelog/cdp.mjs shot changelog/img/060-<what>.webp 1180,60,420,800   # crop, CSS px
node scripts/changelog/cdp.mjs stop
```

- Routes: `#/funcionalidades`, `#/pantallas`, `#/grafo`, `#/especificaciones`, `#/sin-asociar`, `#/impacto`,
  `#/contratos`, `#/fidelidad`, `#/borradores`, `#/f/<brain>%2F<feat>`, `#/p/<screen id>`. The viewer keeps its
  state in `localStorage` (`flowbrain.pedido`); clear it to start clean. Prefer `click` (real mouse) over JS clicks:
  some panels only open on real input.
- Name files `<version without dots, 3 digits>-<what in English>.webp` (`060-agent-history.webp`), WebP quality 88.
  Look at every shot before using it (convert a small JPEG copy with `sips` to view it). Keep each under ~200 KB.
- If something cannot be shot (needs a real agent, a terminal-only flow, data the sample can't have), explain it in
  the text instead and tell the user.

## 4. Build and verify

```bash
pnpm changelog            # writes both pages; fails on a missing or unused image, or a wrong «latest»
pnpm changelog --check    # nothing to write = up to date
node scripts/changelog/cdp.mjs check file://$PWD/changelog/index.html
node scripts/changelog/cdp.mjs check file://$PWD/changelog/index.es.html
```

`check` must print `"broken":[]` and `"errors":[]` for both. Also check the EN/ES switch (click `.idioma a[hreflang=es]`
and back) and the phone layout (`mshot <url> 390 844 <file.png>`, `scrollWidth` must equal `width`). The in-app
browser pane opens `file://` as a static copy without relative images, so verify with this headless Chrome. Send the
user a desktop and a phone screenshot of the new section.

## 5. Commit

Stage only `changelog/`, `scripts/changelog/` and anything you changed for this (never other sessions' files), and
commit on `main` in English, e.g. `Visual changelog for 0.6.0: entries in English and Spanish with screenshots`.
No push. Report in Spanish: the hash, the size of `changelog/` (`du -sh changelog`), what could not be shot, and
any CHANGELOG error you noticed. GitHub Pages publishes the pages once the user pushes `main`.
