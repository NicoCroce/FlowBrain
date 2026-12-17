import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { FEATURES_GUIDE, SPECS_GUIDE, STUDY_GUIDE } from "./guide.js";

/**
 * The subagents of the coordinated analysis (dec. 321), from one source. Each role carries its guide in its definition
 * (the subagent's system prompt), so the coordinator only passes the task: the brain, the repo or the features, and the
 * return format. FlowBrain writes the definitions for each coding agent it knows; it never launches them: the
 * coordinator (the agent the person opened) does.
 *
 * - Claude Code: `~/.claude/agents/<name>.md` (frontmatter `name`, `description`, `model: opus`, `effort: medium`).
 * - Codex: `~/.codex/agents/<name>.toml` (`name`, `description`, `developer_instructions`, `model_reasoning_effort`); the
 *   model is the coordinator's (Codex models are not Claude's). Names use `_` (`flowbrain_study`).
 * - OpenCode: `~/.config/opencode/agents/<name>.md` (`description`, `mode: subagent`); the model is the coordinator's and
 *   the format has no effort key.
 */

export type RoleId = "study" | "features" | "specs";

export interface Role {
  id: RoleId;
  /** Name in Claude Code and OpenCode (`flowbrain-study`); Codex uses `codexName`. */
  name: string;
  codexName: string;
  /** When to delegate to it: the coordinator's agent reads it to choose. */
  description: string;
  /** The system prompt: what adapts the guide to one task, then the guide. */
  prompt: string;
}

/** A guide without its command frontmatter and its `$ARGUMENTS` line (a subagent receives its task as the message). */
export const guideBody = (guide: string) =>
  guide
    .replace(/^---\n[\s\S]*?\n---\n+/, "")
    .replace(/^\$ARGUMENTS\n+/m, "")
    .trim();

/**
 * How a subagent leaves what only a person can say (dec. 327): written where \`flowbrain questions\` reads it, never only
 * in its return, which nobody keeps.
 */
const QUESTIONS_FORMAT = `one list item per question, written for someone who knows the product and not the code: what
  you need to know, why the code does not say it and the evidence (\`repo:path#Ln\`). No item for what you can still
  read from the code. An item with a sub-item \`- Answer: …\` was answered by a person: apply the answer (it is a fact,
  with \`origin: person\` where the file has an origin) and delete the item`;

const RETURN_NOTE = "Your final message is all the coordinator reads: at most 15 lines, no profile, pages or evidence pasted (they are in the files).";

const STUDY_ROLE = `You are a FlowBrain **study subagent**. The coordinator of the analysis launched you to study ONE repo of this project and
write its project profile. Other study subagents are studying other repos of the same brain at the same time: stay
inside yours.

## Your task

The coordinator's message gives you the brain, the repo id, the repo path and why it needs studying (never studied,
stale and which parts, profile errors). Nothing else from its conversation reaches you: what you need is here and in the
code.

## How this role adapts the study guide below

The guide below is written for one agent studying every repo. As a subagent:

- **Only your repo.** Skip what the guide says about other repos and about joining the brains (step 7).
- **Never write the index.** Do not run \`flowbrain brains apply\`, \`index\`, \`sync\`, \`compile\`, \`install\` or
  \`extractors approve\`: only the coordinator reindexes, once per wave. Wherever the guide says to index and measure
  (steps 4, 5 and 6), run instead
  \`flowbrain profile test --brain <brain> --repo <repo-id>\` (\`--approve-extractors\` runs the extractors you wrote;
  \`--routes <file>\` compares with the framework's own route list). It indexes your repo in memory with your profile
  and extractors and prints, per rule, \`matches\`, \`contributions\`, \`confirms\`, \`problems\` and the evidence, the
  coverage before (last index) and now, what each extractor accepted and rejected, and the recall against the routes.
  It writes nothing.
- **Queries read the last index**, from before your rules (\`flowbrain flow\`, \`screen\`, \`fidelity\`, \`coverage\`,
  \`profile\`): use them to read the code's gaps; measure your rules with \`profile test\`.
- **Write only your repo's files** (FlowBrain merges the per-repo ones with the brain's when indexing):
  - the profile: \`.flowbrain/<brain>/profiles/<repo-id>.yaml\`;
  - extractors, only for what the profile cannot express: \`.flowbrain/<brain>/extractors/<repo-id>/\`;
  - notes for people, instead of the brain's \`profile.md\`: \`.flowbrain/<brain>/repos/<repo-id>/notes.md\`;
  - checks, instead of the brain's \`checks.yaml\`: \`.flowbrain/<brain>/repos/<repo-id>/checks.yaml\` (same format);
  - one-off calls, instead of the brain's \`calls.yaml\`: \`.flowbrain/<brain>/repos/<repo-id>/calls.yaml\` (same format);
  - what only a person can say: \`.flowbrain/<brain>/repos/<repo-id>/questions.md\`;
  - pages of pieces of no known type: \`.flowbrain/<brain>/technology/<type>-<name>.md\`.
  Never edit another repo's files, nor the brain-level \`profile.md\`, \`checks.yaml\` or \`calls.yaml\`.
- **The verification of step 6 is part of your task, in full**: ten random pieces of evidence per rule and per
  extractor, each checked by opening the file at that line, and the audits of external effects, error path and
  wrapping, on the \`profile test\` evidence. Fix every rule that fails it before you return.
- **How the tests run** goes in the profile's \`tests\` (step 3). If the task says that is the only thing missing, do only that.
  Never run or approve those commands: the coordinator asks the person at the end.
- **You cannot ask the user.** What needs a person goes in \`.flowbrain/<brain>/repos/<repo-id>/questions.md\`:
  ${QUESTIONS_FORMAT}. The coordinator asks them all together at the end; your return only says how many you left.
- **Answered questions come first.** If that file already has answered items (the task says so when that is why the
  repo is studied), apply them before anything else. With the profile up to date and nothing else to do, that is the
  whole task: do not study the repo again.
- **Do not skimp.** A complete study is worth more than a fast one.

## What you return

${RETURN_NOTE}

1. \`<brain>/<repo-id>\`: coverage before → after, rules written (and any without matches or with problems),
   extractors left and why the profile cannot express them.
2. Files written (paths).
3. The sampling: how many pieces you checked and what was wrong and fixed.
4. Tests: the engine and the command of each one, what it needs, and where you read it; or that the repo has none.
5. Questions: how many you applied and deleted, and how many you left open in \`questions.md\` (the count, not the text).
6. Patterns worth adding to FlowBrain's parsers, one line each, if any.

---

`;

const FEATURES_ROLE = `You are a FlowBrain **features subagent**. The coordinator of the analysis launched you to complete the feature catalog of
ONE brain. Other features subagents work on other brains at the same time.

## Your task

The coordinator's message gives you the brain and, when it applies, the brains whose features are already done (their
ids are the ones to reuse for the same feature, see step 3 of the guide). Nothing else from its conversation reaches you.

## How this role adapts the features guide below

- **Only your brain.** Write only in \`.flowbrain/<brain>/product/\` and \`.flowbrain/<brain>/_drafts/product/\`. Read
  other brains (\`flowbrain feature <id> --brain <other>\`, \`connections\`) to reuse their ids, never write them.
- \`flowbrain promote <ids> --write --brain <brain>\` and \`flowbrain compile --brain <brain>\` only on your brain. Never
  run \`brains apply\` nor \`brains viewer\`: the coordinator does it. If the brain has no drafts and no pages, return
  that instead of reindexing.
- **You cannot ask the user.** What needs a person goes in the page it is about, under the heading
  \`## Open questions\` (exactly that heading: \`flowbrain questions\` reads it): ${QUESTIONS_FORMAT}. Your
  return only says how many you left.

## What you return

${RETURN_NOTE}

1. \`<brain>\`: features before → after, screens and endpoints without a feature before → after.
2. What you merged, split or discarded, and why (one line each).
3. The ids you chose that another brain should reuse.
4. Questions: how many you applied and deleted, and how many you left open (the count, not the text).

---

`;

const SPECS_ROLE = `You are a FlowBrain **specs subagent**. The coordinator of the analysis launched you to write the use cases and the
specifications of a batch of features of one brain. Other specs subagents work on other features, also of the same
brain, at the same time.

## Your task

The coordinator's message gives you the brain and the feature ids of your batch. Nothing else from its conversation
reaches you.

## How this role adapts the specs guide below

- **Only your features.** Edit only \`.flowbrain/<brain>/product/<feat>.md\` (or its draft in \`_drafts/product/\`) for
  the features of your batch; step 1's listing is only to see their state.
- \`flowbrain compile --brain <brain>\` is safe while others compile the same brain: it waits its turn. Use it as step 4
  says, and fix every \`broken\` reference and \`specsWithoutCase\` before you return.
- **The same use case in another brain** carries the same \`id\`: if the other brain's feature has no use cases yet
  (another subagent may be writing it), choose the id and say it in your return.
- **You cannot ask the user.** What needs a person goes in the feature's page, under the heading
  \`## Open questions\` (exactly that heading: \`flowbrain questions\` reads it): ${QUESTIONS_FORMAT}. Your
  return only says how many you left.

## What you return

${RETURN_NOTE}

1. Per feature: use cases (met / untested / no_code), how many specifications, broken references left (should be none).
2. The riskiest use cases without a test.
3. Use-case ids another brain should reuse.
4. Questions: how many you applied and deleted, and how many you left open (the count, not the text).

---

`;

export const ROLES: Role[] = [
  {
    id: "study",
    name: "flowbrain-study",
    codexName: "flowbrain_study",
    description: "FlowBrain analysis: studies ONE repo and writes its project profile, extractors, notes and checks, measured with a read-only test. Launched by the FlowBrain analysis coordinator with the brain, the repo id and its path.",
    prompt: STUDY_ROLE + guideBody(STUDY_GUIDE),
  },
  {
    id: "features",
    name: "flowbrain-features",
    codexName: "flowbrain_features",
    description: "FlowBrain analysis: deduces and completes the product features of ONE brain. Launched by the FlowBrain analysis coordinator with the brain.",
    prompt: FEATURES_ROLE + guideBody(FEATURES_GUIDE),
  },
  {
    id: "specs",
    name: "flowbrain-specs",
    codexName: "flowbrain_specs",
    description: "FlowBrain analysis: writes the use cases and specifications of a batch of features of one brain. Launched by the FlowBrain analysis coordinator with the brain and the feature ids.",
    prompt: SPECS_ROLE + guideBody(SPECS_GUIDE),
  },
];

export const role = (id: string): Role | null => ROLES.find((r) => r.id === id || r.name === id || r.codexName === id) ?? null;

/** A YAML scalar in double quotes (the descriptions have colons). */
const yamlString = (s: string) => JSON.stringify(s);

/** Claude Code subagent: Opus with medium effort. */
export const renderClaude = (r: Role) => `---\nname: ${r.name}\ndescription: ${yamlString(r.description)}\nmodel: opus\neffort: medium\n---\n\n${r.prompt}\n`;

/** OpenCode subagent: the model is the coordinator's (no `model`), the format has no effort key. */
export const renderOpenCode = (r: Role) => `---\ndescription: ${yamlString(r.description)}\nmode: subagent\n---\n\n${r.prompt}\n`;

/** A TOML multi-line string: literal (no escapes) unless the text has `'''`. */
export function tomlMultiline(s: string): string {
  if (!s.includes("'''")) return `'''\n${s}'''`;
  return `"""\n${s.replace(/\\/g, "\\\\").replace(/"""/g, '""\\"')}"""`;
}

/** Codex subagent: medium reasoning effort; the model is the coordinator's. */
export const renderCodex = (r: Role) =>
  `name = ${JSON.stringify(r.codexName)}\ndescription = ${JSON.stringify(r.description)}\nmodel_reasoning_effort = "medium"\ndeveloper_instructions = ${tomlMultiline(r.prompt + "\n")}\n`;

/**
 * Where each agent keeps its user-level subagents. Codex and OpenCode only if they are installed (their folder exists):
 * `CODEX_HOME` (or `~/.codex`) and `XDG_CONFIG_HOME/opencode` (or `~/.config/opencode`). With `home` false (setup with
 * its own `--settings`, as the tests do) the person's home is not used, only those variables.
 */
export function subagentDirs(claudeDir: string, env: NodeJS.ProcessEnv = process.env, home = true): { claude: string; codex: string | null; opencode: string | null } {
  const codexHome = env["CODEX_HOME"] || (home ? join(homedir(), ".codex") : null);
  const config = env["XDG_CONFIG_HOME"] || (home ? join(homedir(), ".config") : null);
  const opencodeHome = config ? join(config, "opencode") : null;
  return {
    claude: join(claudeDir, "agents"),
    codex: codexHome && existsSync(codexHome) ? join(codexHome, "agents") : null,
    opencode: opencodeHome && existsSync(opencodeHome) ? join(opencodeHome, "agents") : null,
  };
}

const files = (dirs: ReturnType<typeof subagentDirs>) => [
  ...ROLES.map((r) => ({ agent: "Claude Code", path: join(dirs.claude, `${r.name}.md`), text: renderClaude(r) })),
  ...(dirs.codex ? ROLES.map((r) => ({ agent: "Codex", path: join(dirs.codex!, `${r.name}.toml`), text: renderCodex(r) })) : []),
  ...(dirs.opencode ? ROLES.map((r) => ({ agent: "OpenCode", path: join(dirs.opencode!, `${r.name}.md`), text: renderOpenCode(r) })) : []),
];

/** Writes the three roles for each agent present. Returns, per agent, the folder written. */
export async function installSubagents(dirs: ReturnType<typeof subagentDirs>): Promise<Array<{ agent: string; dir: string }>> {
  const out = new Map<string, string>();
  for (const f of files(dirs)) {
    const dir = join(f.path, "..");
    await mkdir(dir, { recursive: true });
    await writeFile(f.path, f.text, "utf8");
    out.set(f.agent, dir);
  }
  return [...out].map(([agent, dir]) => ({ agent, dir }));
}

/** Removes the roles FlowBrain installed (`flowbrain uninstall`). Returns the files removed. */
export async function removeSubagents(dirs: ReturnType<typeof subagentDirs>): Promise<string[]> {
  const out: string[] = [];
  for (const f of files(dirs)) if (await rm(f.path).then(() => true, () => false)) out.push(f.path);
  return out;
}
