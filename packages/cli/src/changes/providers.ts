import { execFile } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { configHome, type ChangeCi, type ChangeRepo, type ChangeReviewer, type ProviderId } from "@flowbrain/core";
import { hideCredentials, mapLimit } from "./git.js";

/**
 * Pull requests of GitHub and Bitbucket Cloud as one shape. Read only: nothing here approves, comments or merges. Lists
 * are read to the last page (a screen that hides half the pull requests is worse than a slow one) and no token is ever
 * written in an error, a log or an answer.
 */

export interface RemoteRepo {
  provider: ProviderId;
  host: string;
  owner: string;
  repo: string;
  /** `https://host/owner/repo`, never with credentials. */
  url: string;
}

const GITHUB_HOSTS = new Set(["github.com", "ssh.github.com"]);
const BITBUCKET_HOSTS = new Set(["bitbucket.org", "ssh.bitbucket.org", "altssh.bitbucket.org"]);

function repoOf(host: string, path: string): RemoteRepo | null {
  const h = host.toLowerCase();
  const provider: ProviderId | null = BITBUCKET_HOSTS.has(h) ? "bitbucket" : GITHUB_HOSTS.has(h) || /^github\.[^.]/.test(h) ? "github" : null;
  if (!provider) return null;
  const parts = path.replace(/^\/+/, "").replace(/\/+$/, "").replace(/\.git$/i, "").split("/");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const canonical = provider === "bitbucket" ? "bitbucket.org" : h === "ssh.github.com" ? "github.com" : h;
  return { provider, host: canonical, owner: parts[0], repo: parts[1], url: `https://${canonical}/${parts[0]}/${parts[1]}` };
}

/** `https://…`, `ssh://git@host[:port]/o/r.git` and `git@host:o/r.git` as a repo of a known host; anything else is `null`. */
export function parseRemote(url: string): RemoteRepo | null {
  const text = url.trim();
  const scp = /^(?:[^@/\s:]+@)?([^@/\s:]+):(?!\/\/)(.+)$/.exec(text);
  if (scp && !/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return repoOf(scp[1]!, scp[2]!);
  try {
    const u = new URL(text);
    if (!["https:", "http:", "ssh:", "git:"].includes(u.protocol)) return null;
    return repoOf(u.hostname, decodeURIComponent(u.pathname));
  } catch {
    return null;
  }
}

export interface RemotePr {
  number: number;
  title: string;
  description: string | null;
  url: string;
  draft: boolean;
  branch: string;
  base: string;
  headSha: string;
  /** `owner/repo` of the fork when the branch lives in another repo. */
  headRepo: string | null;
  author: string | null;
  updated: string;
  commits: number | null;
  ci: ChangeCi;
  reviewers: ChangeReviewer[];
  /** `null`: the host did not say. */
  conflicts: boolean | null;
}

/** What tells which code a pull request brings: enough to compare it with another, and all that a CI token may read. */
export type PrHead = Pick<RemotePr, "number" | "title" | "url" | "draft" | "branch" | "base" | "headSha" | "headRepo" | "author">;

/** A pull request that is over: what tells whether a branch of the clone is finished. */
export interface ClosedPr {
  number: number;
  title: string;
  url: string;
  branch: string;
  headSha: string;
  headRepo: string | null;
  state: "merged" | "declined";
  /** When it was merged, if the provider says it. */
  when?: string;
}

export interface PrReader {
  open(r: RemoteRepo): Promise<RemotePr[]>;
  /** The merged and declined ones, all of them. Absent: the reader does not know them. */
  closed?(r: RemoteRepo): Promise<ClosedPr[]>;
  /** The open ones without their checks or reviews. Absent: `open` is read. */
  heads?(r: RemoteRepo): Promise<PrHead[]>;
}

export class PrError extends Error {
  code: NonNullable<ChangeRepo["prsError"]>["code"];
  constructor(code: PrError["code"], message: string) {
    super(message);
    this.name = "PrError";
    this.code = code;
  }
}

/** One check, whatever the host calls it. `skipped` and `neutral` count as passed. */
interface Check {
  name: string;
  state: "passed" | "failed" | "running";
  url: string | null;
}

function summarize(checks: Check[]): ChangeCi {
  const failed = checks.some((c) => c.state === "failed");
  const running = checks.some((c) => c.state === "running");
  return {
    state: checks.length === 0 ? "none" : failed ? "failed" : running ? "running" : "passed",
    passed: checks.filter((c) => c.state === "passed").length,
    total: checks.length,
    pending: checks.filter((c) => c.state !== "passed").map((c) => ({ name: c.name, state: c.state as "failed" | "running", url: c.url })),
  };
}

const text = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);

// ─── GitHub ──────────────────────────────────────────────────────────────────

const CONTEXTS = `contexts(first: 100, after: $ctx) { pageInfo { hasNextPage endCursor } nodes { __typename ... on CheckRun { name status conclusion detailsUrl } ... on StatusContext { context state targetUrl } } }`;

const GITHUB_QUERY = `query($owner: String!, $name: String!, $cursor: String, $ctx: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: OPEN, first: 30, after: $cursor, orderBy: { field: UPDATED_AT, direction: DESC }) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id number title body url isDraft headRefName baseRefName headRefOid updatedAt mergeable
        headRepository { nameWithOwner }
        author { login }
        reviewRequests(first: 100) { nodes { requestedReviewer { __typename ... on User { login } ... on Team { name } ... on Mannequin { login } } } }
        latestReviews(first: 100) { nodes { state author { login } } }
        commits(last: 1) { totalCount nodes { commit { statusCheckRollup { ${CONTEXTS} } } } }
      }
    }
  }
}`;

const MORE_CONTEXTS = `query($id: ID!, $ctx: String) {
  node(id: $id) { ... on PullRequest { commits(last: 1) { nodes { commit { statusCheckRollup { ${CONTEXTS} } } } } } }
}`;

interface GhContexts {
  pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
  nodes?: Array<Record<string, unknown> | null>;
}

const FAILED_CONCLUSIONS = new Set(["FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE", "STALE"]);

function githubCheck(n: Record<string, unknown>): Check | null {
  if (n["__typename"] === "CheckRun") {
    const state = n["status"] !== "COMPLETED" ? "running" : FAILED_CONCLUSIONS.has(String(n["conclusion"])) ? "failed" : "passed";
    return { name: text(n["name"]) ?? "check", state, url: text(n["detailsUrl"]) };
  }
  if (n["__typename"] === "StatusContext") {
    const s = String(n["state"]);
    return { name: text(n["context"]) ?? "status", state: s === "SUCCESS" ? "passed" : s === "FAILURE" || s === "ERROR" ? "failed" : "running", url: text(n["targetUrl"]) };
  }
  return null;
}

function githubReviewers(pr: Record<string, any>): ChangeReviewer[] {
  const by = new Map<string, ChangeReviewer["state"]>();
  for (const r of pr["latestReviews"]?.nodes ?? []) {
    const name = text(r?.author?.login);
    const state = ({ APPROVED: "approved", CHANGES_REQUESTED: "changes_requested", COMMENTED: "commented" } as Record<string, ChangeReviewer["state"]>)[String(r?.state)];
    if (name && state) by.set(name, state);
  }
  // A review requested again after a review waits for it again.
  for (const r of pr["reviewRequests"]?.nodes ?? []) {
    const who = r?.requestedReviewer;
    const name = text(who?.login) ?? text(who?.name);
    if (name) by.set(name, "pending");
  }
  return [...by].map(([name, state]) => ({ name, state }));
}

function classifyGh(e: unknown): PrError {
  if (e instanceof PrError) return e;
  const err = e as { code?: unknown; message?: unknown };
  const msg = hideCredentials(String(err?.message ?? e));
  if (err?.code === "ENOENT") return new PrError("no_cli", "The GitHub CLI (gh) is not installed. Install it from https://cli.github.com and run `gh auth login`: FlowBrain reads pull requests with your own session.");
  if (/gh auth login|not logged in|no oauth token|authentication required|bad credentials|HTTP 401/i.test(msg)) return new PrError("no_credentials", "The GitHub CLI has no session for this host. Run `gh auth login` (reading repositories and pull requests is enough).");
  if (/Could not resolve to a Repository|HTTP 404|NOT_FOUND/i.test(msg)) return new PrError("not_found", "GitHub does not know this repository, or your session cannot see it.");
  if (/HTTP 403|FORBIDDEN|Resource not accessible|SAML|saml/i.test(msg)) return new PrError("denied", `GitHub denied the read: ${msg.slice(0, 300)}`);
  if (/error connecting|dial tcp|ENOTFOUND|ETIMEDOUT|ECONNRE|EAI_AGAIN|timed? ?out|network/i.test(msg)) return new PrError("network", `GitHub could not be reached: ${msg.slice(0, 300)}`);
  return new PrError("other", msg.slice(0, 500));
}

function defaultRun(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 1024 * 1024 * 1024, encoding: "utf8", timeout: 120_000, windowsHide: true, env: { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } }, (err, stdout, stderr) => {
      if (!err) return resolve(stdout);
      reject(Object.assign(new Error(hideCredentials((stderr || err.message).trim())), { code: err.code }));
    });
  });
}

async function githubOpen(r: RemoteRepo, run: (cmd: string, args: string[]) => Promise<string>): Promise<RemotePr[]> {
  const call = async (query: string, vars: Record<string, string | null>): Promise<Record<string, any>> => {
    const args = ["api", "graphql", "--hostname", r.host, "-f", `query=${query}`];
    for (const [k, v] of Object.entries(vars)) if (v !== null) args.push("-f", `${k}=${v}`);
    let out: string;
    try {
      out = await run("gh", args);
    } catch (e) {
      throw classifyGh(e);
    }
    let json: Record<string, any>;
    try {
      json = JSON.parse(out) as Record<string, any>;
    } catch {
      throw new PrError("other", "GitHub answered something that is not JSON.");
    }
    if (Array.isArray(json["errors"]) && json["errors"].length > 0) {
      const first = json["errors"][0] as { type?: string; message?: string };
      throw classifyGh(new Error(`${first.type ?? ""} ${first.message ?? ""}`));
    }
    return json["data"] ?? {};
  };

  const out: RemotePr[] = [];
  let cursor: string | null = null;
  for (;;) {
    const data = await call(GITHUB_QUERY, { owner: r.owner, name: r.repo, cursor, ctx: null });
    const page = data["repository"]?.pullRequests;
    if (!page) throw new PrError("not_found", "GitHub does not know this repository, or your session cannot see it.");
    for (const pr of page.nodes ?? []) {
      if (!pr) continue;
      const last = pr.commits?.nodes?.[0]?.commit?.statusCheckRollup?.contexts as GhContexts | undefined;
      const checks: Check[] = [];
      let ctx: GhContexts | undefined = last;
      // Checks come in pages of their own: a repo with more than 100 would silently lose the failing one.
      for (;;) {
        for (const n of ctx?.nodes ?? []) {
          const c = n ? githubCheck(n) : null;
          if (c) checks.push(c);
        }
        if (!ctx?.pageInfo?.hasNextPage || !ctx.pageInfo.endCursor) break;
        const more: Record<string, any> = await call(MORE_CONTEXTS, { id: String(pr.id), ctx: ctx.pageInfo.endCursor });
        ctx = more["node"]?.commits?.nodes?.[0]?.commit?.statusCheckRollup?.contexts;
      }
      const head = text(pr.headRepository?.nameWithOwner);
      const own = `${r.owner}/${r.repo}`.toLowerCase();
      out.push({
        number: Number(pr.number),
        title: String(pr.title ?? ""),
        description: text(pr.body),
        url: String(pr.url ?? `${r.url}/pull/${pr.number}`),
        draft: pr.isDraft === true,
        branch: String(pr.headRefName ?? ""),
        base: String(pr.baseRefName ?? ""),
        headSha: String(pr.headRefOid ?? ""),
        headRepo: pr.headRepository === null ? "(deleted repository)" : head && head.toLowerCase() !== own ? head : null,
        author: text(pr.author?.login),
        updated: String(pr.updatedAt ?? ""),
        commits: typeof pr.commits?.totalCount === "number" ? pr.commits.totalCount : null,
        ci: summarize(checks),
        reviewers: githubReviewers(pr),
        conflicts: pr.mergeable === "CONFLICTING" ? true : pr.mergeable === "MERGEABLE" ? false : null,
      });
    }
    if (!page.pageInfo?.hasNextPage || !page.pageInfo.endCursor) break;
    cursor = page.pageInfo.endCursor as string;
  }
  return out;
}

const HEADS_QUERY = `query($owner: String!, $name: String!, $cursor: String) { repository(owner: $owner, name: $name) { pullRequests(states: OPEN, first: 100, after: $cursor) { pageInfo { hasNextPage endCursor } nodes { number title url isDraft headRefName baseRefName headRefOid headRepository { nameWithOwner } author { login } } } } }`;

async function githubHeads(r: RemoteRepo, run: (cmd: string, args: string[]) => Promise<string>): Promise<PrHead[]> {
  const own = `${r.owner}/${r.repo}`.toLowerCase();
  return (await githubPages(r, run, HEADS_QUERY)).map((pr) => {
    const head = text(pr["headRepository"]?.nameWithOwner);
    return {
      number: Number(pr["number"]), title: String(pr["title"] ?? ""), url: String(pr["url"] ?? `${r.url}/pull/${pr["number"]}`), draft: pr["isDraft"] === true,
      branch: String(pr["headRefName"] ?? ""), base: String(pr["baseRefName"] ?? ""), headSha: String(pr["headRefOid"] ?? ""),
      headRepo: pr["headRepository"] === null ? "(deleted repository)" : head && head.toLowerCase() !== own ? head : null, author: text(pr["author"]?.login),
    };
  });
}

const CLOSED_QUERY = `query($owner: String!, $name: String!, $cursor: String) { repository(owner: $owner, name: $name) { pullRequests(states: [MERGED, CLOSED], first: 100, after: $cursor) { pageInfo { hasNextPage endCursor } nodes { number title url state mergedAt headRefName headRefOid headRepository { nameWithOwner } } } } }`;

/** Every pull request a query lists, to the last page. */
async function githubPages(r: RemoteRepo, run: (cmd: string, args: string[]) => Promise<string>, query: string): Promise<Array<Record<string, any>>> {
  const out: Array<Record<string, any>> = [];
  let cursor: string | null = null;
  for (;;) {
    let json: Record<string, any>;
    try {
      json = JSON.parse(await run("gh", ["api", "graphql", "--hostname", r.host, "-f", `query=${query}`, "-f", `owner=${r.owner}`, "-f", `name=${r.repo}`, ...(cursor ? ["-f", `cursor=${cursor}`] : [])])) as Record<string, any>;
    } catch (e) {
      throw classifyGh(e);
    }
    const page = json["data"]?.repository?.pullRequests;
    if (!page) throw new PrError("not_found", "GitHub does not know this repository, or your session cannot see it.");
    out.push(...(page.nodes ?? []).filter(Boolean));
    if (!page.pageInfo?.hasNextPage || !page.pageInfo.endCursor) return out;
    cursor = page.pageInfo.endCursor as string;
  }
}

async function githubClosed(r: RemoteRepo, run: (cmd: string, args: string[]) => Promise<string>): Promise<ClosedPr[]> {
  const own = `${r.owner}/${r.repo}`.toLowerCase();
  return (await githubPages(r, run, CLOSED_QUERY)).map((pr) => {
    const head = text(pr["headRepository"]?.nameWithOwner);
    return { number: Number(pr["number"]), title: String(pr["title"] ?? ""), url: String(pr["url"] ?? `${r.url}/pull/${pr["number"]}`), branch: String(pr["headRefName"] ?? ""), headSha: String(pr["headRefOid"] ?? ""), headRepo: head && head.toLowerCase() !== own ? head : null, state: pr["state"] === "MERGED" ? "merged" : "declined", ...(typeof pr["mergedAt"] === "string" ? { when: pr["mergedAt"] } : {}) };
  });
}

// ─── Bitbucket Cloud ─────────────────────────────────────────────────────────

const BITBUCKET_API = "https://api.bitbucket.org";

/** Where the credentials may come from. Nowhere else is looked at: no git credential helper, no keychain, no `.env`. */
async function bitbucketAuth(env: NodeJS.ProcessEnv): Promise<string> {
  const basic = (email: string, token: string) => `Basic ${Buffer.from(`${email}:${token}`).toString("base64")}`;
  const home = configHome(env);
  const file = home ? join(home, "flowbrain", "bitbucket.json") : null;
  let saved: string | null = null;
  if (file) {
    try {
      const j = JSON.parse(await readFile(file, "utf8")) as { from?: unknown; token?: unknown; email?: unknown; api_token?: unknown };
      if (typeof j.token === "string" && j.token) saved = `Bearer ${j.token}`;
      else if (typeof j.email === "string" && typeof j.api_token === "string" && j.email && j.api_token) saved = basic(j.email, j.api_token);
      // What a person just typed in the viewer is what they mean to use, whatever the terminal had.
      if (saved && j.from === "viewer") return saved;
    } catch {
      // Missing or unreadable: the same message below says what to create.
    }
  }
  if (env["BITBUCKET_TOKEN"]) return `Bearer ${env["BITBUCKET_TOKEN"]}`;
  if (env["BITBUCKET_EMAIL"] && env["BITBUCKET_API_TOKEN"]) return basic(env["BITBUCKET_EMAIL"], env["BITBUCKET_API_TOKEN"]);
  if (saved) return saved;
  throw new PrError(
    "no_credentials",
    `No Bitbucket credentials. Set BITBUCKET_TOKEN (an access token of the repository, project or workspace), or BITBUCKET_EMAIL and BITBUCKET_API_TOKEN, or create ${file ?? "flowbrain/bitbucket.json in your config folder"} with { "token": "…" } or { "email": "…", "api_token": "…" }. Permission to read repositories and pull requests is enough.`,
  );
}

function bitbucketCheck(s: Record<string, any>): Check {
  const state = s["state"] === "SUCCESSFUL" ? "passed" : s["state"] === "FAILED" || s["state"] === "STOPPED" ? "failed" : "running";
  return { name: text(s["name"]) ?? text(s["key"]) ?? "build", state, url: text(s["url"]) };
}

async function bitbucket(r: RemoteRepo, fetchFn: typeof fetch, env: NodeJS.ProcessEnv) {
  const auth = await bitbucketAuth(env);
  const get = async (url: string): Promise<Record<string, any>> => {
    let res: Response;
    try {
      res = await fetchFn(url, { headers: { Authorization: auth, Accept: "application/json" }, signal: AbortSignal.timeout(60_000) });
    } catch (e) {
      // Only the kind of failure: the text of a network error is free-form and could echo a header.
      const why = (e as { cause?: { code?: unknown } })?.cause?.code ?? (e as Error)?.name ?? "error";
      throw new PrError("network", `Bitbucket could not be reached (${String(why).slice(0, 40)}).`);
    }
    if (res.status === 401 || res.status === 403) {
      // Its own reason ("Token is invalid, expired…", the scopes it misses) is what tells what to fix.
      const own = await res.json().then((j: any) => text(j?.error?.message), () => null);
      throw new PrError("denied", `Bitbucket denied the read (${res.status}${own ? `: ${hideCredentials(own.replace(/\s+/g, " ")).slice(0, 200)}` : ""}). Check that the credential is current and can read repositories and pull requests.`);
    }
    if (res.status === 404) throw new PrError("not_found", "Bitbucket does not know this repository, or the credential cannot see it.");
    if (!res.ok) throw new PrError("other", `Bitbucket answered ${res.status}.`);
    try {
      return (await res.json()) as Record<string, any>;
    } catch {
      throw new PrError("other", "Bitbucket answered something that is not JSON.");
    }
  };
  /** Every page of a list. A `next` pointing anywhere but the API would take the credential to another host. */
  const all = async (first: string): Promise<Array<Record<string, any>>> => {
    const values: Array<Record<string, any>> = [];
    let url: string | null = first;
    while (url) {
      const page: Record<string, any> = await get(url);
      values.push(...((page["values"] ?? []) as Array<Record<string, any>>));
      const next: unknown = page["next"];
      url = null;
      if (typeof next === "string") {
        let ok = false;
        try {
          ok = new URL(next).origin === BITBUCKET_API;
        } catch {
          ok = false;
        }
        if (!ok) throw new PrError("other", "Bitbucket pointed to a next page outside its API: it was not followed.");
        url = next;
      }
    }
    return values;
  };

  const base = `${BITBUCKET_API}/2.0/repositories/${encodeURIComponent(r.owner)}/${encodeURIComponent(r.repo)}/pullrequests`;
  return { get, all, base };
}

async function bitbucketClosed(r: RemoteRepo, fetchFn: typeof fetch, env: NodeJS.ProcessEnv): Promise<ClosedPr[]> {
  const { all, base } = await bitbucket(r, fetchFn, env);
  const list = await all(`${base}?state=MERGED&state=DECLINED&state=SUPERSEDED&pagelen=50`);
  return list.map((x) => {
    const from = text(x["source"]?.repository?.full_name), to = text(x["destination"]?.repository?.full_name);
    return {
      number: Number(x["id"]),
      title: String(x["title"] ?? ""),
      url: String(x["links"]?.html?.href ?? `${r.url}/pull-requests/${x["id"]}`),
      branch: String(x["source"]?.branch?.name ?? ""),
      headSha: String(x["source"]?.commit?.hash ?? ""),
      headRepo: from && to && from.toLowerCase() !== to.toLowerCase() ? from : null,
      state: x["state"] === "MERGED" ? "merged" : "declined",
    } satisfies ClosedPr;
  });
}

async function bitbucketHeads(r: RemoteRepo, fetchFn: typeof fetch, env: NodeJS.ProcessEnv): Promise<PrHead[]> {
  const { all, base } = await bitbucket(r, fetchFn, env);
  return (await all(`${base}?state=OPEN&pagelen=50`)).map((x) => {
    const from = text(x["source"]?.repository?.full_name), to = text(x["destination"]?.repository?.full_name);
    return {
      number: Number(x["id"]), title: String(x["title"] ?? ""), url: String(x["links"]?.html?.href ?? `${r.url}/pull-requests/${x["id"]}`), draft: x["draft"] === true,
      branch: String(x["source"]?.branch?.name ?? ""), base: String(x["destination"]?.branch?.name ?? ""), headSha: String(x["source"]?.commit?.hash ?? ""),
      headRepo: from && to && from.toLowerCase() !== to.toLowerCase() ? from : null, author: text(x["author"]?.display_name) ?? text(x["author"]?.nickname),
    };
  });
}

async function bitbucketOpen(r: RemoteRepo, fetchFn: typeof fetch, env: NodeJS.ProcessEnv): Promise<RemotePr[]> {
  const { get, all, base } = await bitbucket(r, fetchFn, env);
  const list = await all(`${base}?state=OPEN&pagelen=50`);
  return mapLimit(list, 6, async (item) => {
    const id = Number(item["id"]);
    const [detail, statuses] = await Promise.all([get(`${base}/${id}`), all(`${base}/${id}/statuses?pagelen=100`)]);
    const reviewers: ChangeReviewer[] = [];
    for (const p of (detail["participants"] ?? []) as Array<Record<string, any>>) {
      const name = text(p["user"]?.display_name) ?? text(p["user"]?.nickname);
      if (!name) continue;
      const state: ChangeReviewer["state"] = p["state"] === "changes_requested" ? "changes_requested" : p["approved"] === true || p["state"] === "approved" ? "approved" : "pending";
      if (p["role"] === "REVIEWER" || state !== "pending") reviewers.push({ name, state });
    }
    const from = text(detail["source"]?.repository?.full_name);
    const to = text(detail["destination"]?.repository?.full_name);
    return {
      number: id,
      title: String(detail["title"] ?? item["title"] ?? ""),
      description: text(detail["description"]),
      url: String(detail["links"]?.html?.href ?? `${r.url}/pull-requests/${id}`),
      draft: detail["draft"] === true,
      branch: String(detail["source"]?.branch?.name ?? ""),
      base: String(detail["destination"]?.branch?.name ?? ""),
      headSha: String(detail["source"]?.commit?.hash ?? ""),
      headRepo: from && to && from.toLowerCase() !== to.toLowerCase() ? from : null,
      author: text(detail["author"]?.display_name) ?? text(detail["author"]?.nickname),
      updated: String(detail["updated_on"] ?? item["updated_on"] ?? ""),
      // Bitbucket gives no commit count and no mergeability in the pull request: git answers the second.
      commits: null,
      ci: summarize(statuses.map(bitbucketCheck)),
      reviewers,
      conflicts: null,
    } satisfies RemotePr;
  });
}

export function createPrReader(options: { fetch?: typeof fetch; run?: (cmd: string, args: string[]) => Promise<string>; env?: NodeJS.ProcessEnv } = {}): PrReader {
  const fetchFn = options.fetch ?? globalThis.fetch;
  const run = options.run ?? defaultRun;
  const env = options.env ?? process.env;
  return {
    async open(r) {
      return r.provider === "github" ? githubOpen(r, run) : bitbucketOpen(r, fetchFn, env);
    },
    async heads(r) {
      return r.provider === "github" ? githubHeads(r, run) : bitbucketHeads(r, fetchFn, env);
    },
    async closed(r) {
      return r.provider === "github" ? githubClosed(r, run) : bitbucketClosed(r, fetchFn, env);
    },
  };
}

/** Keeps the Bitbucket credential a person typed in the viewer, readable only by them; `null` removes it. */
export async function saveBitbucket(credential: { email: string; token: string } | null, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const home = configHome(env);
  if (!home) throw new Error("There is no config folder to keep the credential in.");
  const file = join(home, "flowbrain", "bitbucket.json");
  if (!credential) return void (await rm(file, { force: true }));
  const { email, token } = credential;
  await mkdir(dirname(file), { recursive: true });
  await rm(file, { force: true });
  await writeFile(file, JSON.stringify({ from: "viewer", ...(email ? { email, api_token: token } : { token }) }) + "\n", { mode: 0o600 });
}
