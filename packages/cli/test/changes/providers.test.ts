import { stat } from "node:fs/promises";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPrReader, saveBitbucket, parseRemote, PrError, type RemoteRepo } from "../../src/changes/providers.js";

const SECRET = "tok_SECRET_value_123456";
const gh: RemoteRepo = { provider: "github", host: "github.com", owner: "acme", repo: "shop", url: "https://github.com/acme/shop" };
const bb: RemoteRepo = { provider: "bitbucket", host: "bitbucket.org", owner: "acme", repo: "shop", url: "https://bitbucket.org/acme/shop" };

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "changes-providers-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("parseRemote", () => {
  it("reads https, ssh:// and scp forms, and normalizes the hosts", () => {
    expect(parseRemote("https://github.com/acme/shop.git")).toEqual(gh);
    expect(parseRemote("https://user:pw@github.com/acme/shop")).toEqual(gh);
    expect(parseRemote("git@github.com:acme/shop.git")).toEqual(gh);
    expect(parseRemote("ssh://git@github.com/acme/shop.git")).toEqual(gh);
    expect(parseRemote("ssh://git@ssh.github.com:443/acme/shop.git")).toEqual(gh);
    expect(parseRemote("https://bitbucket.org/acme/shop.git")).toEqual(bb);
    expect(parseRemote("https://alice@bitbucket.org/acme/shop.git")).toEqual(bb);
    expect(parseRemote("git@bitbucket.org:acme/shop.git")).toEqual(bb);
    expect(parseRemote("ssh://git@ssh.bitbucket.org/acme/shop.git")).toEqual(bb);
    expect(parseRemote("ssh://git@altssh.bitbucket.org:443/acme/shop.git")).toEqual(bb);
  });

  it("treats github.<company>.com as GitHub and anything else as unknown", () => {
    expect(parseRemote("git@github.acme.com:team/api.git")).toEqual({ provider: "github", host: "github.acme.com", owner: "team", repo: "api", url: "https://github.acme.com/team/api" });
    expect(parseRemote("https://gitlab.com/acme/shop.git")).toBeNull();
    expect(parseRemote("/srv/git/shop.git")).toBeNull();
    expect(parseRemote("../shop")).toBeNull();
    expect(parseRemote("https://github.com/acme")).toBeNull();
    expect(parseRemote("")).toBeNull();
    expect(parseRemote("file:///srv/shop.git")).toBeNull();
  });
});

// ─── GitHub ──────────────────────────────────────────────────────────────────

const ghPr = (n: number, extra: Record<string, unknown> = {}) => ({
  id: `PR_${n}`, number: n, title: `PR ${n}`, body: n === 1 ? "" : "text", url: `https://github.com/acme/shop/pull/${n}`, isDraft: n === 2, headRefName: `feat-${n}`, baseRefName: "main",
  headRefOid: String(n).repeat(40).slice(0, 40), updatedAt: "2026-01-02T00:00:00Z", mergeable: n === 1 ? "CONFLICTING" : n === 2 ? "MERGEABLE" : "UNKNOWN",
  headRepository: { nameWithOwner: n === 3 ? "someone/shop" : "acme/shop" }, author: { login: "ana" },
  reviewRequests: { nodes: [{ requestedReviewer: { __typename: "User", login: "bob" } }, { requestedReviewer: { __typename: "Team", name: "core" } }] },
  latestReviews: { nodes: [{ state: "APPROVED", author: { login: "cleo" } }, { state: "CHANGES_REQUESTED", author: { login: "dan" } }, { state: "DISMISSED", author: { login: "eve" } }] },
  commits: { totalCount: 4, nodes: [{ commit: { statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [
    { __typename: "CheckRun", name: "build", status: "COMPLETED", conclusion: "SUCCESS", detailsUrl: "u1" },
    { __typename: "CheckRun", name: "lint", status: "COMPLETED", conclusion: "SKIPPED", detailsUrl: null },
    { __typename: "CheckRun", name: "e2e", status: "COMPLETED", conclusion: "FAILURE", detailsUrl: "u3" },
    { __typename: "CheckRun", name: "slow", status: "IN_PROGRESS", conclusion: null, detailsUrl: null },
    { __typename: "StatusContext", context: "ci/legacy", state: "SUCCESS", targetUrl: null },
  ] } } } }] },
  ...extra,
});

describe("GitHub through gh", () => {
  it("reads every page, every page of checks, and maps reviewers and CI", async () => {
    const calls: string[][] = [];
    const run = async (cmd: string, args: string[]) => {
      calls.push(args);
      expect(cmd).toBe("gh");
      const has = (s: string) => args.some((a) => a.startsWith(s));
      if (has("query=query($id")) return JSON.stringify({ data: { node: { commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ __typename: "CheckRun", name: "extra", status: "COMPLETED", conclusion: "CANCELLED", detailsUrl: null }] } } } }] } } } });
      const after = args.find((a) => a.startsWith("cursor="));
      if (!after) return JSON.stringify({ data: { repository: { pullRequests: { pageInfo: { hasNextPage: true, endCursor: "c1" }, nodes: [ghPr(1, { commits: { totalCount: 1, nodes: [{ commit: { statusCheckRollup: { contexts: { pageInfo: { hasNextPage: true, endCursor: "k1" }, nodes: [{ __typename: "CheckRun", name: "a", status: "COMPLETED", conclusion: "SUCCESS", detailsUrl: null }] } } } }] } }), ghPr(2)] } } } });
      return JSON.stringify({ data: { repository: { pullRequests: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [ghPr(3)] } } } });
    };
    const prs = await createPrReader({ run }).open(gh);
    expect(prs.map((p) => p.number)).toEqual([1, 2, 3]);
    expect(calls.some((a) => a.includes("--hostname") && a.includes("github.com"))).toBe(true);
    const [p1, p2, p3] = prs as [typeof prs[0], typeof prs[0], typeof prs[0]];
    expect(p1.description).toBeNull();
    expect(p1.conflicts).toBe(true);
    expect(p2.conflicts).toBe(false);
    expect(p3.conflicts).toBeNull();
    expect(p2.draft).toBe(true);
    expect(p3.headRepo).toBe("someone/shop");
    expect(p2.headRepo).toBeNull();
    expect(p1.commits).toBe(1);
    // The failing check lives on the second page of checks of PR 1.
    expect(p1.ci).toMatchObject({ state: "failed", passed: 1, total: 2 });
    expect(p2.ci).toMatchObject({ state: "failed", passed: 3, total: 5 });
    expect(p2.ci.pending.map((c) => [c.name, c.state])).toEqual([["e2e", "failed"], ["slow", "running"]]);
    expect(p2.reviewers).toEqual([{ name: "cleo", state: "approved" }, { name: "dan", state: "changes_requested" }, { name: "bob", state: "pending" }, { name: "core", state: "pending" }]);
  });

  it("maps the errors by code", async () => {
    const fail = (message: string, code?: string) => createPrReader({ run: async () => { throw Object.assign(new Error(message), code ? { code } : {}); } }).open(gh);
    await expect(fail("spawn gh ENOENT", "ENOENT")).rejects.toMatchObject({ code: "no_cli" });
    await expect(fail("To get started with GitHub CLI, please run:  gh auth login")).rejects.toMatchObject({ code: "no_credentials" });
    await expect(fail("gh: Could not resolve to a Repository with the name 'acme/shop'. (HTTP 404)")).rejects.toMatchObject({ code: "not_found" });
    await expect(fail("gh: Resource not accessible by integration (HTTP 403)")).rejects.toMatchObject({ code: "denied" });
    await expect(fail("error connecting to api.github.com")).rejects.toMatchObject({ code: "network" });
    await expect(fail("boom")).rejects.toMatchObject({ code: "other" });
    await expect(fail("x", "ENOENT")).rejects.toBeInstanceOf(PrError);
  });
});

// ─── Bitbucket ───────────────────────────────────────────────────────────────

const API = "https://api.bitbucket.org/2.0/repositories/acme/shop/pullrequests";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const bbItem = (id: number) => ({ id, title: `PR ${id}`, updated_on: "2026-01-02T00:00:00Z" });
const bbDetail = (id: number) => ({
  id, title: `PR ${id}`, description: "d", draft: id === 2, updated_on: "2026-01-02T00:00:00Z", author: { display_name: "Ana" }, links: { html: { href: `https://bitbucket.org/acme/shop/pull-requests/${id}` } },
  source: { branch: { name: `feat-${id}` }, commit: { hash: "a".repeat(40) }, repository: { full_name: id === 3 ? "someone/shop" : "acme/shop" } }, destination: { branch: { name: "main" }, repository: { full_name: "acme/shop" } },
  participants: [
    { role: "REVIEWER", approved: true, state: "approved", user: { display_name: "Cleo" } },
    { role: "REVIEWER", approved: false, state: "changes_requested", user: { display_name: "Dan" } },
    { role: "REVIEWER", approved: false, state: null, user: { display_name: "Bob" } },
    { role: "PARTICIPANT", approved: false, state: null, user: { display_name: "Ana" } },
  ],
});
const statuses = [{ key: "b", name: "build", state: "SUCCESSFUL", url: "u1" }, { key: "l", name: "lint", state: "SUCCESSFUL", url: null }, { key: "e", name: "e2e", state: "FAILED", url: "u3" }, { key: "s", name: "slow", state: "INPROGRESS", url: null }, { key: "x", name: "stopped", state: "STOPPED", url: null }];

function fakeBitbucket(seen: Array<{ url: string; auth: string | null }>, evilNext = false) {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    seen.push({ url, auth: new Headers(init?.headers).get("authorization") });
    if (url === `${API}?state=OPEN&pagelen=50`) return json({ values: [bbItem(1)], next: evilNext ? "https://evil.example.com/steal" : `${API}?state=OPEN&pagelen=50&page=2` });
    if (url === `${API}?state=OPEN&pagelen=50&page=2`) return json({ values: [bbItem(2), bbItem(3)] });
    const d = /pullrequests\/(\d+)$/.exec(url);
    if (d) return json(bbDetail(Number(d[1])));
    if (/statuses/.test(url)) return json({ values: statuses });
    return json({}, 404);
  }) as typeof fetch;
}

describe("Bitbucket Cloud over REST", () => {
  it("follows the pages, reads participants and statuses and maps them as GitHub does", async () => {
    const seen: Array<{ url: string; auth: string | null }> = [];
    const prs = await createPrReader({ fetch: fakeBitbucket(seen), env: { BITBUCKET_TOKEN: SECRET } }).open(bb);
    expect(prs.map((p) => p.number).sort()).toEqual([1, 2, 3]);
    expect(seen.every((s) => s.auth === `Bearer ${SECRET}`)).toBe(true);
    const p2 = prs.find((p) => p.number === 2)!;
    expect(p2.draft).toBe(true);
    expect(prs.find((p) => p.number === 3)!.headRepo).toBe("someone/shop");
    expect(p2.headRepo).toBeNull();
    expect(p2.commits).toBeNull();
    expect(p2.conflicts).toBeNull();
    expect(p2.ci).toMatchObject({ state: "failed", passed: 2, total: 5 });
    expect(p2.ci.pending.map((c) => [c.name, c.state])).toEqual([["e2e", "failed"], ["slow", "running"], ["stopped", "failed"]]);
    expect(p2.reviewers).toEqual([{ name: "Cleo", state: "approved" }, { name: "Dan", state: "changes_requested" }, { name: "Bob", state: "pending" }]);
  });

  it("never follows a next page outside the API (and never sends the token there)", async () => {
    const seen: Array<{ url: string; auth: string | null }> = [];
    const err = await createPrReader({ fetch: fakeBitbucket(seen, true), env: { BITBUCKET_TOKEN: SECRET } }).open(bb).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PrError);
    expect(seen.some((s) => s.url.includes("evil.example.com"))).toBe(false);
    expect((err as Error).message).not.toContain(SECRET);
  });

  it("uses Basic with an email and an API token", async () => {
    const seen: Array<{ url: string; auth: string | null }> = [];
    await createPrReader({ fetch: fakeBitbucket(seen), env: { BITBUCKET_EMAIL: "a@b.c", BITBUCKET_API_TOKEN: SECRET } }).open(bb);
    expect(seen[0]!.auth).toBe(`Basic ${Buffer.from(`a@b.c:${SECRET}`).toString("base64")}`);
  });

  it("falls back to <config>/flowbrain/bitbucket.json, and to nothing else", async () => {
    const home = join(dir, "cfg1");
    await mkdir(join(home, "flowbrain"), { recursive: true });
    await writeFile(join(home, "flowbrain/bitbucket.json"), JSON.stringify({ token: SECRET }));
    const seen: Array<{ url: string; auth: string | null }> = [];
    await createPrReader({ fetch: fakeBitbucket(seen), env: { XDG_CONFIG_HOME: home } }).open(bb);
    expect(seen[0]!.auth).toBe(`Bearer ${SECRET}`);
    const home2 = join(dir, "cfg2");
    await mkdir(join(home2, "flowbrain"), { recursive: true });
    await writeFile(join(home2, "flowbrain/bitbucket.json"), JSON.stringify({ email: "a@b.c", api_token: SECRET }));
    const seen2: Array<{ url: string; auth: string | null }> = [];
    await createPrReader({ fetch: fakeBitbucket(seen2), env: { XDG_CONFIG_HOME: home2 } }).open(bb);
    expect(seen2[0]!.auth).toMatch(/^Basic /);
  });

  it("without credentials says what to set and what permission is enough", async () => {
    const fetchFn = (async () => { throw new Error("must not call"); }) as typeof fetch;
    const err = (await createPrReader({ fetch: fetchFn, env: { XDG_CONFIG_HOME: join(dir, "empty") } }).open(bb).catch((e: unknown) => e)) as PrError;
    expect(err.code).toBe("no_credentials");
    for (const s of ["BITBUCKET_TOKEN", "BITBUCKET_EMAIL", "BITBUCKET_API_TOKEN", join(dir, "empty", "flowbrain", "bitbucket.json"), "read repositories and pull requests"]) expect(err.message).toContain(s);
  });

  it("maps the HTTP and network errors and keeps the token out of every message", async () => {
    const as = (status: number): Promise<PrError> => createPrReader({ fetch: (async () => json({}, status)) as typeof fetch, env: { BITBUCKET_TOKEN: SECRET } }).open(bb).catch((e: PrError) => e) as Promise<PrError>;
    expect(await as(401)).toMatchObject({ code: "denied" });
    expect(await as(403)).toMatchObject({ code: "denied" });
    expect(await as(404)).toMatchObject({ code: "not_found" });
    expect(await as(500)).toMatchObject({ code: "other" });
    const net = await createPrReader({ fetch: (async () => { throw new Error(`getaddrinfo ENOTFOUND api.bitbucket.org Bearer ${SECRET}`); }) as typeof fetch, env: { BITBUCKET_TOKEN: SECRET } }).open(bb).catch((e: PrError) => e) as unknown as PrError;
    expect(net.code).toBe("network");
    expect(net.message).not.toContain(SECRET);
    for (const e of [await as(401), await as(403), await as(404), await as(500)]) expect(e.message).not.toContain(SECRET);
  });
});

describe("the Bitbucket credential saved from the viewer", () => {
  it("is for its owner only, wins over the environment and can be forgotten", async () => {
    const home = await mkdtemp(join(tmpdir(), "fb-bb-"));
    const env = { XDG_CONFIG_HOME: home, APPDATA: home, BITBUCKET_TOKEN: "from-env" };
    const sent: string[] = [];
    const fetchFn = (async (_: unknown, init?: RequestInit) => (sent.push(String((init?.headers as Record<string, string>)["Authorization"])), new Response(JSON.stringify({ values: [] })))) as typeof fetch;
    const read = () => createPrReader({ fetch: fetchFn, env }).closed!({ provider: "bitbucket", host: "bitbucket.org", owner: "a", repo: "b", url: "https://bitbucket.org/a/b" });
    await saveBitbucket({ email: "", token: "typed" }, env);
    if (process.platform !== "win32") expect((await stat(join(home, "flowbrain/bitbucket.json"))).mode & 0o777).toBe(0o600);
    await read();
    await saveBitbucket(null, env);
    await read();
    expect(sent).toEqual(["Bearer typed", "Bearer from-env"]);
    await rm(home, { recursive: true, force: true });
  });
});

