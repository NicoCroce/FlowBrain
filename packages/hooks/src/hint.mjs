// The notice an agent gets when it is about to look for code by hand in a project that has a graph (dec. 390).
// Claude Code runs it before every Read, Grep, Glob and Bash (`PreToolUse`) and after a compaction (`SessionStart`), so:
//  - it is a single file without dependencies, run by `node` directly: starting the whole CLI costs 0.3 to 0.9 s, this ~40 ms;
//  - it never loads the graph, never decides whether the tool runs, and on any problem it says nothing and exits with 0;
//  - it states facts, not orders: a model takes an order that arrives in a tool result for an injection, and ignores it.
// `flowbrain setup` copies it next to Claude Code's settings. `--root` is a registry or a brain; without it, the project's own.
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** How many notices an agent (the session, or each subagent) gets until its context is compacted. */
export const MAX_SEARCH = 3;
export const MAX_READ = 1;
/** Between two notices: parallel searches, or a burst of them, get one. */
export const APART_MS = 2 * 60_000;
/** After asking the graph, the agent knows it is there. */
export const QUERIED_MS = 15 * 60_000;
const OLD_MS = 2 * 24 * 3600_000;

const CODE = new Set("ts tsx js jsx mjs cjs mts cts vue svelte astro php py go java kt kts cs rb rs swift dart scala ex exs sql prisma graphql gql proto".split(" "));
const NOT_CODE_DIR = /(^|[\\/])(node_modules|vendor|dist|build|coverage|\.git|\.flowbrain|\.claude)([\\/]|$)/;
const SEARCHER = /^(?:rg|grep|egrep|fgrep|ag|ack|find|fd)$/;

const isCode = (p) => CODE.has(extname(p).slice(1).toLowerCase());
const real = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};
/** Is `p` the folder `base` or something in it? */
const within = (p, base) => {
  const r = relative(base, p);
  return r === "" || (!r.startsWith("..") && !isAbsolute(r));
};
const mtime = (p) => {
  try {
    return statSync(p).mtimeMs;
  } catch {
    return 0;
  }
};

/** The words of a shell command up to its first pipe, `;` or `&&`, one list per command: enough to see what it starts. */
export function shellCommands(text) {
  // What goes into a heredoc is a text, not commands.
  text = text.replace(/<<-?\s*["']?\w+["']?[\s\S]*$/, "");
  const out = [];
  let words = [], word = null, quote = "", piped = false;
  const endWord = () => {
    if (word !== null) words.push(word);
    word = null;
  };
  const end = (nextPiped) => {
    endWord();
    // What a pipe feeds filters an output: it is not a search in the code.
    if (words.length && !piped) out.push(words);
    words = [];
    piped = nextPiped;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = "";
      else if (c === "\\" && quote === '"' && i + 1 < text.length) word += text[++i];
      else word += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      word ??= "";
    } else if (c === "\\" && i + 1 < text.length) word = (word ?? "") + text[++i];
    else if (c === "\n" || c === ";") end(false);
    else if (c === "&" && text[i + 1] === "&") i++, end(false);
    else if (c === "|" && text[i + 1] === "|") i++, end(false);
    else if (c === "|") end(true);
    else if (/\s/.test(c)) endWord();
    else word = (word ?? "") + c;
  }
  end(false);
  return out;
}

/**
 * What a tool call is for the graph: a question already asked to it, a search or a read of code, or nothing of interest.
 * `paths`: where it looks (absolute); `text`: what it looks for, when it can be repeated as a query.
 */
export function classify(tool, input, cwd) {
  const at = (p, from = cwd) => resolve(from, p.replace(/^~(?=$|[\\/])/, homedir()));
  if (/^mcp__(?:flow)?brain__/.test(tool)) return { kind: "query" };
  if (tool === "Read") {
    const p = input.file_path;
    return typeof p === "string" && isCode(p) ? { kind: "read", paths: [at(p)], text: null } : null;
  }
  if (tool === "Grep" || tool === "Glob") {
    if (typeof input.pattern !== "string") return null;
    const files = tool === "Glob" ? input.pattern : (input.glob ?? "");
    const type = extname(files).slice(1).replace(/[{}*]/g, "").split(",").filter(Boolean);
    if (type.length && !type.some((t) => CODE.has(t.toLowerCase()))) return null;
    const p = typeof input.path === "string" && input.path ? at(input.path) : cwd;
    if (tool === "Grep" && extname(p) && !isCode(p) && mtime(p) && statSync(p).isFile()) return null;
    return { kind: "search", paths: [p], text: tool === "Grep" ? input.pattern : basename(files).replace(/\.[^.]*$/, "") };
  }
  if (tool !== "Bash" || typeof input.command !== "string") return null;
  let dir = cwd, search = null;
  for (const all of shellCommands(input.command)) {
    const words = all.slice(all.findIndex((w) => !/^\w+=/.test(w) && w !== "sudo" && w !== "command" && w !== "time"));
    const program = basename(words[0] ?? "");
    if (program === "cd" && words[1]) dir = at(words[1], dir);
    if (program === "flowbrain" && words[1] !== "hook") return { kind: "query" };
    const git = program === "git" ? words.indexOf("grep") : -1;
    if (search || !(SEARCHER.test(program) || git > 0)) continue;
    const args = words.slice(git > 0 ? git + 1 : 1).filter((w) => !/^-|^\d*[<>]/.test(w));
    const finds = program === "find";
    const name = finds ? words[words.findIndex((w) => /^-i?(?:name|path)$/.test(w)) + 1] : args[0];
    // The rest that exists on disk is where it looks; a flag's value does not exist and stays out.
    const paths = (finds ? args.slice(0, 1) : args.slice(1)).map((a) => at(a, dir)).filter((p) => existsSync(p));
    const outside = !finds && args.slice(1).some((a) => /^[~/]/.test(a)) && !paths.length;
    if (outside) continue;
    if (paths.length && paths.every((p) => extname(p) && !isCode(p) && statSync(p).isFile())) continue;
    const text = finds ? (words.some((w) => /^-i?(?:name|path)$/.test(w)) ? name : null) : name;
    if (finds && text && extname(text) && !isCode(text) && !/^\.\*?$/.test(extname(text))) continue;
    search = { kind: "search", paths: paths.length ? paths : [dir], text: text ?? null };
  }
  return search;
}

/** The words of a pattern, to repeat them as a query; `null` when it is a real expression or says nothing. */
export function asQuery(text) {
  if (typeof text !== "string") return null;
  const t = text.replace(/\\[bs<>]|^\^|\$$|\.\*|\*|\\(?=[.()/])/g, " ").replace(/\.\w{1,6}\s*$/, "").replace(/[()]/g, " ").replace(/(^|\s)\/+(?=\s)/g, " ").replace(/\s+/g, " ").trim();
  return /^[\p{L}\p{N}_$ ./:-]{3,60}$/u.test(t) && /\p{L}{3}/u.test(t) ? t : null;
}

const unquote = (s) => s.trim().replace(/^(["'])(.*)\1$/, "$2");

/**
 * The brains of a registry with an index and their repos, read line by line: only names, folders and paths are needed, and
 * parsing the YAML would mean a dependency. A registry written some other way gives no repos, so no notice.
 */
export function readBrains(folder) {
  const brains = [];
  let inBrains = false, inRepos = false;
  for (const raw of readFileSync(join(folder, "flowbrain.yaml"), "utf8").split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, "");
    if (/^\S/.test(line) && !/^-/.test(line)) {
      inBrains = /^(?:brains|cerebros):/.test(line);
      continue;
    }
    if (!inBrains || !line.trim() || /^\s*#/.test(line)) continue;
    const name = /^\s*(?:-\s+)?(?:name|nombre):\s*(.+)$/.exec(line);
    if (name) {
      inRepos = false;
      brains.push({ name: unquote(name[1]), root: resolve(folder, unquote(name[1])), repos: [] });
    }
    const b = brains.at(-1);
    if (!b) continue;
    if (/^\s*repos:/.test(line)) inRepos = true;
    const own = /^\s*(?:folder|carpeta):\s*(.+)$/.exec(line);
    if (own) b.root = resolve(folder, unquote(own[1]));
    const path = inRepos ? /(?:path|ruta):\s*("[^"]*"|'[^']*'|[^,}]+)/.exec(line) : null;
    if (path) b.repos.push(real(resolve(folder, unquote(path[1]))));
  }
  return brains.filter((b) => existsSync(join(b.root, "_build/graph.json")));
}

/** The brains that apply to `dir`: those of `--root`, or of the closest `.flowbrain` above it. */
function brainsFor(dir, root) {
  if (root) {
    if (existsSync(join(root, "flowbrain.yaml"))) return readBrains(root);
    if (!existsSync(join(root, "_build/graph.json"))) return [];
    const files = join(root, "_build/files");
    const repos = readdirSync(files).filter((n) => n.endsWith(".json")).map((n) => JSON.parse(readFileSync(join(files, n), "utf8")).root).filter((r) => typeof r === "string");
    return [{ name: basename(root), root, repos: repos.map((r) => real(resolve(root, r))) }];
  }
  for (let d = dir; ; d = dirname(d)) {
    if (existsSync(join(d, ".flowbrain/flowbrain.yaml"))) return readBrains(join(d, ".flowbrain"));
    if (dirname(d) === d) return [];
  }
}

const safe = (s) => String(s).replace(/[^\w-]+/g, "_").slice(0, 80) || "_";

/** Creates `file` only if it is not there: two calls at the same time cannot both take the same place. */
function take(file) {
  try {
    writeFileSync(file, "", { flag: "wx" });
    return true;
  } catch {
    return false;
  }
}

/** May this agent get one more notice of this kind? Takes the place if so. Without a place to keep the count, it may not. */
function mayTell(dir, kind, now) {
  if (now - mtime(join(dir, "queried")) < QUERIED_MS) return false;
  const max = kind === "read" ? MAX_READ : MAX_SEARCH;
  const told = existsSync(dir) ? readdirSync(dir).filter((n) => /^(?:search|read)-\d$/.test(n)) : [];
  if (told.some((n) => now - mtime(join(dir, n)) < APART_MS)) return false;
  const n = told.filter((x) => x.startsWith(kind)).length;
  if (n >= max) return false;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return take(join(dir, `${kind}-${n + 1}`));
}

const LIMITS = "The graph is as of the last index: for code changed after it, the files are the reference.";

function searchText(text, where) {
  const q = asQuery(text);
  return `This repo is in the FlowBrain knowledge graph (MCP server \`flowbrain\`${where}). \`find_node\` ${q ? `with "${q}"` : "with a name or a phrase"} returns the matching pieces with file and line; \`who_calls\` lists the callers of a method, also from other repos. ${LIMITS}`;
}
const readText = (file, where) =>
  `The repo of ${basename(file)} is in the FlowBrain knowledge graph (MCP server \`flowbrain\`${where}). \`impact\` and \`who_calls\` say what depends on a piece of it, also from other repos; \`walk\` says what one of its methods runs, down to the tables. ${LIMITS}`;
const compactText = () =>
  `The conversation was compacted. This project still has its FlowBrain knowledge graph (MCP server \`flowbrain\`): \`find_node\` locates a piece by name or phrase, \`feature\` and \`screen\` give the product view, \`walk\` what a piece runs, \`impact\` and \`who_calls\` what depends on it, each fact with file and line. ${LIMITS}`;

/** The text for this event, or `null`. `state`: where the counts of each session are kept. */
export function hint(entry, { root = null, state, now = Date.now() }) {
  const cwd = real(resolve(entry.cwd || process.cwd()));
  const session = join(state, safe(entry.session_id ?? ""));
  const agent = join(session, safe(entry.agent_id ?? "main"));
  if (entry.hook_event_name === "SessionStart") {
    if (entry.source !== "compact") return null;
    rmSync(agent, { recursive: true, force: true });
    for (const n of existsSync(state) ? readdirSync(state) : []) if (now - mtime(join(state, n)) > OLD_MS) rmSync(join(state, n), { recursive: true, force: true });
    const repos = brainsFor(cwd, root).flatMap((b) => b.repos);
    return repos.some((r) => within(cwd, r) || within(r, cwd)) ? compactText() : null;
  }
  if (entry.hook_event_name !== "PreToolUse") return null;
  const c = classify(entry.tool_name ?? "", entry.tool_input ?? {}, cwd);
  if (!c) return null;
  if (c.kind === "query") {
    mkdirSync(agent, { recursive: true, mode: 0o700 });
    writeFileSync(join(agent, "queried"), String(now));
    return null;
  }
  for (const path of c.paths) {
    if (NOT_CODE_DIR.test(relative(cwd, path)) || /[\\/]node_modules[\\/]/.test(path)) continue;
    const p = real(path);
    const brains = brainsFor(p, root);
    // A search from the folder that holds the repos also counts; a file has to be in one.
    const own = brains.filter((b) => b.repos.some((r) => within(p, r) || (c.kind === "search" && within(r, p))));
    if (!own.length) continue;
    if (!mayTell(agent, c.kind, now)) return null;
    const where = brains.length > 1 && own.length === 1 ? `, brain \`${own[0].name}\`` : "";
    return c.kind === "read" ? readText(p, where) : searchText(c.text, where);
  }
  return null;
}

function main() {
  try {
    if (process.env.FLOWBRAIN_NO_HINTS) return;
    const entry = JSON.parse(readFileSync(0, "utf8") || "{}");
    const i = process.argv.indexOf("--root");
    const state = process.env.FLOWBRAIN_HINTS_DIR || join(tmpdir(), `flowbrain-hints-${process.getuid?.() ?? "user"}`);
    const text = hint(entry, { root: i > 0 && process.argv[i + 1] ? resolve(process.argv[i + 1]) : null, state });
    if (text) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: entry.hook_event_name, additionalContext: text } }) + "\n");
  } catch {
    // The agent's tool runs the same: a notice is never worth an error on the screen.
  }
}
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) main();
