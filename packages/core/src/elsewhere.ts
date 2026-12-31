/**
 * Code of the project that is not in the folder that was indexed (dec. 435): the main branch moved on, or someone pushed to
 * this one. The index is of a folder, so without this it says it is up to date while the project is ahead of it. It only
 * reads what the clone already knows: bringing news from the remote is for whoever calls it.
 */
import { resolve } from "node:path";
import { extname } from "node:path/posix";
import { gitText as git } from "./changed-since.js";

/** Where the base branches are kept when FlowBrain asks the remote, without moving the person's own references. */
export const BASE_REFS = "refs/flowbrain/base/";

export interface NewerCode {
  /** The branch, as a person names it: `main`. */
  name: string;
  /** Its commit. */
  at: string;
  /** Commits it has and the active branch does not. */
  commits: number;
  /** Files, from the root of the clone, that it changed and are different here. */
  files: string[];
}

interface Refs { head: string; remote: string | null; base: string | null; refs: Map<string, string>; upstream: string | null }

async function refsOf(top: string): Promise<Refs | null> {
  const [head, remotes, list, up] = await Promise.all([
    git(top, ["rev-parse", "-q", "--verify", "HEAD^{commit}"]),
    git(top, ["remote"]),
    git(top, ["for-each-ref", "--format=%(refname)%09%(objectname)%09%(symref)", "refs/remotes", BASE_REFS, "refs/heads/main", "refs/heads/master"]),
    git(top, ["rev-parse", "--symbolic-full-name", "@{upstream}"]),
  ]);
  if (!head?.trim() || list === null) return null;
  const names = (remotes ?? "").split("\n").filter(Boolean), remote = names.includes("origin") ? "origin" : (names[0] ?? null);
  const refs = new Map<string, string>();
  let base: string | null = null;
  for (const l of list.split("\n")) {
    const [ref = "", sha = "", to = ""] = l.split("\t");
    if (to) { if (remote && ref === `refs/remotes/${remote}/HEAD`) base = to.slice(`refs/remotes/${remote}/`.length); }
    else if (ref) refs.set(ref, sha);
  }
  base ??= ["main", "master"].find((n) => (remote && refs.has(`refs/remotes/${remote}/${n}`)) || refs.has(BASE_REFS + n) || refs.has(`refs/heads/${n}`)) ?? null;
  return { head: head.trim(), remote, base, refs, upstream: up?.trim() || null };
}

/** The remote and the main branch of a clone, to ask that remote for news; and the branch the active one follows there. */
export async function followed(top: string): Promise<{ remote: string | null; branches: string[] }> {
  const r = await refsOf(top), at = r?.remote ? `refs/remotes/${r.remote}/` : null;
  const own = at && r!.upstream?.startsWith(at) ? r!.upstream.slice(at.length) : null;
  return { remote: r?.remote ?? null, branches: [...new Set([r?.base, own].filter((x): x is string => !!x))] };
}

const KEPT = new Map<string, { key: string; found: NewerCode[] }>();

/** The branches that are ahead of the folder: the main one and the one the active branch follows. */
export async function newerCode(top: string): Promise<NewerCode[]> {
  const r = await refsOf(top);
  if (!r) return [];
  const at = r.remote ? `refs/remotes/${r.remote}/` : null, own = at && r.upstream?.startsWith(at) ? r.upstream.slice(at.length) : null;
  const wanted = [...new Set([r.base, own].filter((x): x is string => !!x))].map((name) => ({ name, shas: [...new Set([BASE_REFS + name, ...(at ? [at + name] : []), ...(name === r.base ? [`refs/heads/${name}`] : [])].map((x) => r.refs.get(x)).filter((x): x is string => !!x))] }));
  const key = JSON.stringify([r.head, wanted]), kept = KEPT.get(top);
  if (kept?.key === key) return kept.found;
  const found: NewerCode[] = [];
  for (const w of wanted) {
    let best: { at: string; commits: number } | null = null;
    // The same branch can be known by several references, one more recent than the other.
    for (const sha of w.shas) {
      const n = Number((await git(top, ["rev-list", "--count", `${r.head}..${sha}`]))?.trim() ?? 0);
      if (n > (best?.commits ?? 0)) best = { at: sha, commits: n };
    }
    if (!best || found.some((x) => x.at === best!.at)) continue;
    // What it changed, and is not already the same here: a branch merged as a single commit brings nothing new.
    const [theirs, differ] = await Promise.all([
      git(top, ["diff", "--name-only", "-z", "--no-renames", `${r.head}...${best.at}`]),
      git(top, ["diff", "--name-only", "-z", "--no-renames", r.head, best.at]),
    ]);
    const here = new Set((differ ?? "").split("\0")), files = (theirs ?? "").split("\0").filter((p) => p && here.has(p));
    if (files.length) found.push({ name: w.name, ...best, files });
  }
  KEPT.set(top, { key, found });
  return found;
}

const NOT_CODE = /(^|\/)(\.flowbrain|node_modules)\//;
/** Whether a file is code of the indexed folders: inside one of them (from the root of the clone, `""` is all of it) and of a kind the index reads. */
export function codeIn(parts: Array<{ prefix: string; kinds: ReadonlySet<string> }>): (path: string) => boolean {
  return (path) => !NOT_CODE.test(path) && parts.some((p) => (!p.prefix || path.startsWith(`${p.prefix}/`)) && p.kinds.has(extname(path)));
}

/** For whoever asks the graph: what the project has and these answers do not. `repos`: the indexed folders with the kinds of file read in each. */
export async function newerNotices(repos: Array<{ repo: string; root: string; kinds: ReadonlySet<string> }>): Promise<string[]> {
  const tops = new Map<string, Array<{ repo: string; prefix: string; kinds: ReadonlySet<string> }>>();
  await Promise.all(repos.map(async (r) => {
    const out = await git(resolve(r.root), ["rev-parse", "--show-toplevel", "--show-prefix"]), [top, prefix = ""] = (out ?? "").split("\n");
    if (top) tops.set(top, [...(tops.get(top) ?? []), { repo: r.repo, prefix: prefix.replace(/\/$/, ""), kinds: r.kinds }]);
  }));
  const out: string[] = [];
  for (const [top, parts] of [...tops].sort(([a], [b]) => (a < b ? -1 : 1))) for (const n of await newerCode(top)) {
    const files = n.files.filter(codeIn(parts)).length;
    if (files) out.push(`code not in this index: ${n.name} is ${n.commits} commit${n.commits === 1 ? "" : "s"} ahead of the indexed folder of ${parts.map((p) => p.repo).sort().join(", ")}, with ${files} code file${files === 1 ? "" : "s"} that are different there: these answers do not include them (\`git diff HEAD...${n.at}\` shows them; to have them here, bring that branch and run \`flowbrain sync\`)`);
  }
  return out;
}
