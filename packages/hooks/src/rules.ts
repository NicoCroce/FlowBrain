import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { writeAtomic, cmp, eolOf, normalizeEol, withEol, repoByDirectory, type Context, type GraphNode } from "@flowbrain/core";

/**
 * Rule generators (`flowbrain gen claude|agents|cursor|windsurf`): the block that tells the agent the brain exists, which
 * node this repo is and how to query it. Deterministic: they depend only on the graph and the repo.
 */

export const NOTE_PREFIX = "flowbrain-note";
/** Spelling used before the English rename; still recognized when reading agent output, never written. */
export const LEGACY_NOTE_PREFIX = "flowbrain-nota";
export const RULES_START_MARK = "<!-- flowbrain:rules:start -->";
export const RULES_END_MARK = "<!-- flowbrain:rules:end -->";
/** Markers written by earlier versions (`flowbrain:reglas:*`, and `brain:reglas:*` before the product rename): replaced in place, never written. */
export const LEGACY_RULES_MARKS: ReadonlyArray<{ start: string; end: string }> = [
  { start: "<!-- flowbrain:reglas:inicio -->", end: "<!-- flowbrain:reglas:fin -->" },
  { start: "<!-- brain:reglas:inicio -->", end: "<!-- brain:reglas:fin -->" },
];

export const TARGETS = ["claude", "agents", "cursor", "windsurf"] as const;
export type Target = (typeof TARGETS)[number];

/** Verbs that count as a dependency (the `depends_on` superverb of SCHEMA). */
/** Nodes of the fine relations: in a service's summary only technical pieces with a page count. */
const FINE = new Set(["endpoint", "screen", "feat"]);
const DEPENDENCY = new Set(["depends_on", "calls", "publishes_to", "consumes_from", "reads_from", "writes_to"]);
const MAX_LIST = 8;

const list = (ids: string[]) => {
  const u = [...new Set(ids)].sort(cmp);
  if (u.length === 0) return "—";
  const ver = u.slice(0, MAX_LIST).map((x) => `\`${x}\``).join(", ");
  return u.length > MAX_LIST ? `${ver} (+${u.length - MAX_LIST} more)` : ver;
};

/** "This repo in the brain" section: services that live here, what they depend on and who uses them. */
function sectionRepo(ctx: Context, repo: GraphNode): string[] {
  const svcs = (ctx.incoming.get(repo.id) ?? []).filter((e) => e.verb === "lives_in").map((e) => ctx.node.get(e.from)!).filter(Boolean);
  svcs.sort((a, b) => cmp(a.id, b.id));
  const lines = [`This repo is \`${repo.id}\` (${repo.name}) in the brain.${repo.summary ? ` ${repo.summary}` : ""}`];
  if (svcs.length > 0) {
    lines.push("", "What lives here:");
    for (const s of svcs) {
      const uses = (ctx.outgoing.get(s.id) ?? []).filter((e) => DEPENDENCY.has(e.verb) && e.to !== s.id).map((e) => e.to);
      const use = (ctx.incoming.get(s.id) ?? []).filter((e) => DEPENDENCY.has(e.verb) && e.from !== s.id && !FINE.has(ctx.node.get(e.from)?.type ?? "")).map((e) => e.from);
      lines.push(`- \`${s.id}\`${s.summary ? ` — ${s.summary}` : ""} Depends on: ${list(uses)}. Used by: ${list(use)}.`);
    }
  }
  return lines;
}

/** Markdown rules block. With `ctx` and `repo`, it includes the repo's node and its services. */
export function rulesBlock(ctx?: Context | null, repo?: GraphNode | null): string {
  return [
    "## FlowBrain",
    "",
    ...(ctx && repo ? [...sectionRepo(ctx, repo), ""] : []),
    "Before exploring the code with grep, query the knowledge graph over MCP (server `flowbrain`):",
    "- `find_node` to locate services, repos, tables or features by name, and classes or methods in the code (with file and line). It takes a phrase too: it is searched word by word.",
    "- `walk_graph` with `verbs: [\"depends_on\"], direction: \"in\"` to know what breaks if you change something.",
    "- `contract_of` to see what an endpoint returns.",
    "- `trace` to follow a flow from an HTTP route or a file.",
    "- `architecture` before adding a dependency between layers or modules: the project's rules (`architecture.yaml`), who breaks them, import cycles and the files most of the code leans on. After changing imports, ask it again: what carries `new` was not there before, so undo it.",
    "- `next_step` when the person asks what to improve or where to start: the path to a stable project, in order.",
    "- `path` to know how two pieces are related (a screen and a table, two methods), hop by hop.",
    "- `walk` to see what an endpoint, a method or a front hook runs (front → endpoint → controller → service → repository → table), with file and line; `via` marks hops over HTTP, events or queues.",
    "- `screen` for a front screen (`/login`, `LoginScreen`): where you reach it from, where it leads, which guards wrap it and what it calls in the back, end to end.",
    "- `who_calls` before changing a method: who calls it (also through events, queues and HTTP from other repos) and which endpoints and features it reaches.",
    "- `impact` to know which features are affected if a table, an endpoint or a service changes.",
    "- `risk` with a diff or the files you are going to touch, before a large change: what it reaches and whom to tell.",
    "- `drift` to see calls no endpoint serves and endpoints nobody calls; `parity` to know what is left to migrate from one service to another.",
    "- `infra` to know how a service is built, deployed and configured: image, pipelines, environment variables, proxy, Kubernetes, Helm, Terraform and serverless.",
    "- `fidelity` to know how reliable what the graph says about a file or a feature is (0 to 100) and what it is missing.",
    "- `feature` for the card of a product feature: endpoints, consumers, data and relations.",
    "The `notices` in each response are known gaps (missing data, not \"nothing happens\"): unresolved calls or an outdated index; that is where it pays to look at the code. An `unresolved dynamic dispatch` is a call through an interface or callable with several implementations (a generic executor, handler, bus): only one of the candidates runs, the one the caller passes. `index` says which commit it came from.",
    "Without MCP, the same commands through the CLI: `flowbrain search <text>`, `flowbrain traverse <node>`, `flowbrain contract <node>`, `flowbrain trace --from <path>`, `flowbrain path <from> <to>`, `flowbrain flow <endpoint|Class.method>`, `flowbrain screen </route>`, `flowbrain callers <Class.method>`, `flowbrain impact <piece>`, `flowbrain feature <id>`.",
    "Every edge carries evidence (`repo:path#Lnn`); open that file before claiming anything.",
    `If the code contradicts the brain, write a line \`${NOTE_PREFIX} <node-id>: <what changed>\` in your answer. When the session ends the hook saves it in \`_drafts/notes/\` for review.`,
    "",
    "Before the first edit of a change (not for a question), say in a few lines, in the person's language and in plain words, what you understood, so that a misunderstanding is fixed before there is code:",
    "- **What they want:** what will be different when it is done, and what stays the same.",
    "- **What it touches:** the features, screens and files you will change, and what else it reaches (`impact`, or `risk` with those files).",
    "- **Which rules it meets:** the specifications of those features (`specs`) it has to keep, and the ones it changes.",
    "- **What is not clear:** what you assumed, and what the graph or the code did not say. Do not fill a gap with a guess that looks like a fact.",
    "Then go on without waiting, unless a doubt would change what gets built, the change contradicts a `confirmed` rule, or it reaches something the person did not mention: then ask, and wait for the answer. For a tiny change (a text, a typo) one line is enough. When you finish, say what came out different from what you had said.",
    "",
    "While you develop:",
    "- The graph only sees committed code: the index follows each clone's commit (`flowbrain serve --sync` reindexes when it moves; otherwise `flowbrain sync`). For files you created or changed and have not committed, read the code, not the graph.",
    "- Before changing a method, an endpoint or a table, ask `who_calls` or `impact`; it may be used from another repo over HTTP, events or queues. Their `why` is what a comment explains about that code: respect it or say why not.",
    "- When you add a feature or new files, once they are committed check `unassigned` (`flowbrain unassigned`) and say which feature each new file belongs to. For a new feature, propose its page as a draft in `.flowbrain/<brain>/_drafts/product/feat-<id>.md` (or with the `/flowbrain-features` guide), with its use cases and specifications in the same draft (`cases` and `specs`, following `flowbrain specs --guide` or `/flowbrain-specs`). Never edit `product/` or `technology/` directly: the user reviews drafts and moves them with `flowbrain promote`.",
    "- When you change what an existing feature does, update its specifications with `/flowbrain-specs` (`flowbrain specs --guide`) limited to that feature: new rules go in as unconfirmed proposals, and a `confirmed` one that the code now contradicts is reported, not changed.",
    "- Every business rule you implement goes in its feature page (`.flowbrain/<brain>/product/feat-<id>.md`), under its use case, with the code that fulfills it in `files` and the test that verifies it in `tests`. A new use case goes in the page of the feature it belongs to. Do it in the same work as the code: a change whose code has no rule stays pending in its review.",
    "- If the `.flowbrain/` folder is in another repository than the code you change (one brain for several repos), before writing there create in that repository a branch with the same name as yours, in its own working copy so the folder the person has open is not moved (`git -C <that repository> worktree add ../<name>-<branch> -b <branch>`, from its default branch), and add `.flowbrain/_work/<work>.yaml` with `feature`, `case` and `branches: [{ repo: <folder of each code repo>, branch: <its branch> }]`. Commit the pages and that file in that branch: its pull request is reviewed and merged together with the ones of the code. Delete the work files whose branches are all merged.",
    "",
  ].join("\n");
}

export interface Rules {
  target: Target;
  /** Path relative to the repo root. */
  path: string;
  /** `block`: inserted between markers in a shared file; `file`: the file belongs to the brain. */
  mode: "block" | "file";
  content: string;
  repo: string | null;
}

/** Resolves the repo node by id or by directory name. */
export function repoOf(ctx: Context, idOrName: string | null): GraphNode | null {
  if (!idOrName) return null;
  const n = ctx.node.get(idOrName);
  if (n?.type === "repo") return n;
  return repoByDirectory(ctx, idOrName);
}

export function generateRules(target: Target, ctx: Context | null, repo: GraphNode | null): Rules {
  const block = rulesBlock(ctx, repo);
  const wrapped = `${RULES_START_MARK}\n${block}${RULES_END_MARK}\n`;
  const r = { target: target, repo: repo?.id ?? null };
  switch (target) {
    case "claude":
      return { ...r, path: "CLAUDE.md", mode: "block", content: wrapped };
    case "agents":
      return { ...r, path: "AGENTS.md", mode: "block", content: wrapped };
    case "cursor":
      return {
        ...r,
        path: ".cursor/rules/flowbrain.mdc",
        mode: "file",
        content: `---\ndescription: FlowBrain knowledge graph: services, contracts and dependencies of this repo\nalwaysApply: true\n---\n\n${block}`,
      };
    case "windsurf":
      return { ...r, path: ".windsurf/rules/flowbrain.md", mode: "file", content: `---\ntrigger: always_on\n---\n\n${block}` };
  }
}

/** Inserts or replaces the block between markers; if there are no markers, it appends it at the end. */
export function mergeBlock(previous: string | null, wrapped: string): string {
  if (previous === null || previous.trim() === "") return wrapped;
  // A file with Windows line endings keeps them: the block is merged on `\n` text and written back with the file's own end of line.
  const eol = eolOf(previous);
  if (eol === "\r\n") return withEol(mergeBlock(normalizeEol(previous), normalizeEol(wrapped)), eol);
  // Blocks written with the legacy markers are replaced the same way, without duplicating.
  for (const legacy of LEGACY_RULES_MARKS) previous = previous.replace(legacy.start, RULES_START_MARK).replace(legacy.end, RULES_END_MARK);
  const i = previous.indexOf(RULES_START_MARK);
  const f = previous.indexOf(RULES_END_MARK);
  if (i >= 0 && f > i) {
    const rest = previous.slice(f + RULES_END_MARK.length).replace(/^\n/, "");
    return previous.slice(0, i) + wrapped + rest;
  }
  return `${previous.replace(/\n*$/, "\n\n")}${wrapped}`;
}

/** Writes the rules into the repo. Returns whether the file changed. */
export async function writeRules(dirRepo: string, r: Rules): Promise<boolean> {
  const target = join(dirRepo, r.path);
  const previous = await readFile(target, "utf8").catch(() => null);
  const fresh = r.mode === "block" ? mergeBlock(previous, r.content) : r.content;
  if (previous !== null && normalizeEol(fresh) === normalizeEol(previous)) return false;
  await mkdir(dirname(target), { recursive: true });
  await writeAtomic(target, previous === null ? fresh : withEol(normalizeEol(fresh), eolOf(previous)));
  return true;
}
