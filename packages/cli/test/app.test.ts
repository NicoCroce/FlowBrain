import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp, type AppJob, type AppOptions } from "../src/app.js";
import { indexCopy, startedAs } from "../src/changes/apart.js";
import { autostartPlan } from "../src/autostart.js";
import { commandLine, consolePlan, scriptText } from "../src/console.js";
import { commitsWaiting } from "../src/news.js";
import { addProjects, projectId, savedProjects, searchProjects, type ProjectView } from "../src/projects.js";

const MAIN = join(dirname(fileURLToPath(import.meta.url)), "../src/main.ts");
// `--import` takes an address: on Windows a path (`C:\\…`) reads as an unknown protocol.
const SELF = [process.execPath, "--import", pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href, MAIN];

let dir: string, env: NodeJS.ProcessEnv, close: Array<() => void>;
beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "fb-app-")));
  // Everything a command writes outside the project goes to a temporary home, and the command itself is not put in the PATH.
  env = { ...process.env, HOME: join(dir, "home"), USERPROFILE: join(dir, "home"), XDG_CONFIG_HOME: join(dir, "home/.config"), APPDATA: join(dir, "home/AppData") };
  await mkdir(join(dir, "home"));
  close = [];
});
afterEach(async () => {
  close.forEach((f) => f());
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
});

async function start(options: AppOptions = {}) {
  const s = createApp({ env, self: SELF, findAgents: false, ...options });
  await new Promise<void>((ok) => s.server.listen(0, "127.0.0.1", ok));
  close.push(() => (s.server.close(), s.server.closeAllConnections()));
  const base = s.url().replace("localhost", "127.0.0.1").replace(/\/$/, "");
  // A connection per request: one kept open can be closed by the server right when a busy machine reuses it.
  const call = async (path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await fetch(base + path, { method: body ? "POST" : "GET", headers: { "x-flowbrain-token": s.token, "content-type": "application/json", connection: "close", ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const text = await r.text();
    return { status: r.status, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })() };
  };
  return { ...s, base, call };
}

async function repo(path: string) {
  await mkdir(join(path, "src"), { recursive: true });
  await writeFile(join(path, "package.json"), JSON.stringify({ name: "api", dependencies: { express: "4" } }));
  await writeFile(join(path, "src/main.ts"), 'import express from "express";\nconst app = express();\napp.get("/orders", (req, res) => res.json([]));\n');
  const git = (...a: string[]) => execFileSync("git", ["-C", path, "-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { stdio: "ignore" });
  git("init");
  git("add", ".");
  git("commit", "-m", "x");
}
const registry = async (path: string) => {
  await mkdir(join(path, ".flowbrain"), { recursive: true });
  await writeFile(join(path, ".flowbrain/flowbrain.yaml"), "brains: []\n");
};

describe("the list of projects", () => {
  it("keeps one entry per folder and finds the projects inside a folder", async () => {
    const a = join(dir, "work/a"), b = join(dir, "work/deep/er/b");
    for (const p of [a, b, join(dir, "work/node_modules/c")]) await registry(p);
    await Promise.all([addProjects([a], env), addProjects([b], env), addProjects([a], env, true)]);
    expect((await savedProjects(env)).map((p) => p.path).sort()).toEqual([a, b]);
    expect((await savedProjects(env)).find((p) => p.path === a)!.opened).toBeGreaterThan(0);
    expect(await searchProjects(join(dir, "work"))).toEqual({ found: [a, b], full: false });
    expect((await searchProjects(join(dir, "work"), { limit: 1 })).full).toBe(true);
  });

  it("does not take a broken list for an empty one", async () => {
    await mkdir(join(dir, "home/.config/flowbrain"), { recursive: true });
    const file = join(dir, "home/.config/flowbrain/projects.json");
    await writeFile(file, "{ broken");
    await expect(addProjects([dir], env)).rejects.toThrow(/not valid JSON/);
    expect(await readFile(file, "utf8")).toBe("{ broken");
  });
});

describe("the app's server", () => {
  it("only answers its own page: token, host and origin", async () => {
    const s = await start();
    expect((await s.call("/")).text).toContain(s.token);
    expect((await s.call("/api/app/projects", undefined, { "x-flowbrain-token": "no" })).status).toBe(403);
    expect((await s.call("/api/app/import", { paths: [dir] }, { origin: "http://evil.example" })).status).toBe(403);
    expect((await s.call("/api/who")).json).toMatchObject({ flowbrain: true, app: true });
    for (const f of ["/manifest.webmanifest", "/sw.js", "/icon.svg", "/icon.png"]) expect((await s.call(f)).status).toBe(200);
  });

  it("imports a folder without FlowBrain, sets it up, serves its viewer and takes it off the list", async () => {
    const shop = join(dir, "shop"), opened: string[][] = [];
    await repo(join(shop, "api"));
    await repo(join(shop, "old"));
    const s = await start({ openConsole: async (words) => (opened.push(words), null) });
    const id = (await s.call("/api/app/import", { paths: [shop] })).json.ids[0] as string;
    expect(id).toBe(projectId(shop));
    const view = async () => (await s.call(`/api/app/project?id=${id}`)).json as ProjectView & { jobs: AppJob[] };
    expect(await view()).toMatchObject({ state: "unset", viewer: false });
    expect(existsSync(join(shop, ".flowbrain"))).toBe(false);
    // Its viewer does not exist yet: the page leads to where it is set up.
    expect((await s.call(`/p/${id}/`)).text).toContain("#/project/");

    const found = (await s.call("/api/app/detect", { folder: shop })).json as { repos: Array<{ name: string; path: string }> };
    expect(found.repos.map((r) => r.name).sort()).toEqual(["api", "old"]);
    expect(existsSync(join(shop, ".flowbrain"))).toBe(false);

    // The same command the app runs, without what it writes for the whole machine (its command and its hooks).
    // Without stopping this process: the server is in it, and would close the connection the next request is going to use.
    await promisify(execFile)(SELF[0]!, [...SELF.slice(1), "install", "--repos", shop, "--include", join(shop, "api"), "--single", "--no-hooks", "--bin", join(dir, "bin")], { cwd: shop, env });
    expect(await view()).toMatchObject({ state: "unanalyzed", next: "analyze", viewer: true });
    expect(await readFile(join(shop, ".flowbrain/flowbrain.yaml"), "utf8")).not.toContain("../old");

    const job = (await s.call("/api/app/action", { id, action: "reindex" })).json as AppJob;
    expect((await s.call("/api/app/action", { id, action: "reindex" })).status).toBe(409);
    let now = job;
    for (let i = 0; i < 300 && now.status === "running"; i++) {
      await new Promise((r) => setTimeout(r, 100));
      now = (await view()).jobs.find((j) => j.id === job.id)!;
    }
    expect(now.status, now.lines.join("\n")).toBe("finished");

    // A new commit is told, with how many, and does not become the next step.
    await writeFile(join(shop, "api/src/new.ts"), "export const x = 1;\n");
    const git = (...a: string[]) => execFileSync("git", ["-C", join(shop, "api"), "-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { stdio: "ignore" });
    git("add", ".");
    git("commit", "-m", "more");
    expect((await view()).stale).toMatchObject([{ commits: 1, indexed: expect.any(Number) }]);
    expect((await view()).next).not.toBe("reindex");

    const page = (await s.call(`/p/${id}/`)).text;
    expect(page).toContain("window.FLOWBRAIN_APP=A");
    expect(page).toContain(s.token);
    expect((await s.call(`/p/${id}/api/who`)).json).toMatchObject({ flowbrain: true });
    expect((await s.call("/p/another-000000/api/who")).status).toBe(404);
    // Kept while nothing changes, and built again as soon as a page of the brain does.
    await s.call("/api/app/prepare", { id });
    await writeFile(join(shop, ".flowbrain/shop/product/feat-refunds.md"), "---\nid: feat-refunds\ntype: feat\nname: Refunds desk\nsummary: Gives money back\nstatus: active\n---\nx\n");
    execFileSync(SELF[0]!, [...SELF.slice(1), "brains", "apply", "--root", join(shop, ".flowbrain")], { cwd: shop, env, stdio: "pipe" });
    expect(page).not.toContain("Refunds desk");
    expect((await s.call(`/p/${id}/`)).text).toContain("Refunds desk");

    expect((await s.call("/api/app/action", { id, action: "analyze", agent: "claude" })).json).toMatchObject({ opened: true });
    expect(opened[0]).toEqual(expect.arrayContaining(["menu", "--analyze", "claude"]));

    await s.call("/api/app/remove", { id });
    expect((await s.call("/api/app/projects")).json.projects).toEqual([]);
    expect(existsSync(join(shop, ".flowbrain/flowbrain.yaml"))).toBe(true);
  }, 60_000);

  it("one click does everything that is left, in order, and says how the analysis goes", async () => {
    const shop = join(dir, "shop"), opened: string[][] = [];
    // One repo with two applications inside: they are offered apart.
    for (const a of ["api", "admin"]) {
      await mkdir(join(shop, "packages", a, "src"), { recursive: true });
      await writeFile(join(shop, "packages", a, "package.json"), JSON.stringify({ name: a, dependencies: { express: "4" } }));
      await writeFile(join(shop, "packages", a, "src/main.ts"), `import express from "express";\nconst app = express();\napp.get("/${a}", (req, res) => res.json([]));\n`);
    }
    await writeFile(join(shop, "package.json"), JSON.stringify({ name: "shop", workspaces: ["packages/*"] }));
    execFileSync("git", ["init", "-q", shop]);
    // The setup writes the command: only in the temporary home, never where this machine has its own.
    const PATH = (env["PATH"] ?? "").split(delimiter).filter((x) => !/^\/(opt\/homebrew|usr\/local)\/bin\/?$/.test(x)).join(delimiter);
    const s = await start({ env: { ...env, PATH, LOCALAPPDATA: join(dir, "home/Local") }, openConsole: async (words) => (opened.push(words), null) });
    const id = (await s.call("/api/app/import", { paths: [shop] })).json.ids[0] as string;
    const found = (await s.call("/api/app/detect", { folder: shop })).json as { repos: Array<{ path: string }>; parts: Array<{ name: string; path: string }> };
    expect([found.repos.length, found.parts.map((r) => r.name)]).toEqual([1, ["admin", "api"]]);
    const view = async () => (await s.call(`/api/app/project?id=${id}`)).json;
    expect((await view()).setup).toMatchObject({ repos: false, index: false, analysis: false });
    expect((await s.call("/api/app/action", { id, action: "setup" })).status).toBe(400);
    expect((await s.call("/api/app/action", { id, action: "setup", agent: "claude", model: "gpt", repos: [shop] })).status).toBe(400);

    const words = { id, action: "setup", from: shop, split: true, repos: found.parts.map((r) => r.path) };
    const job = (await s.call("/api/app/action", words)).json as AppJob;
    let now = job;
    for (let i = 0; i < 400 && now.status === "running"; i++) {
      await new Promise((r) => setTimeout(r, 100));
      now = (await view()).jobs.find((j: AppJob) => j.id === job.id)!;
    }
    expect(now.status, now.lines.join("\n")).toBe("finished");
    expect(await view()).toMatchObject({ brains: ["admin", "api"], setup: { repos: true, index: true, analysis: false } });
    expect(opened).toEqual([]);

    // What is left is the analysis: with the model that was chosen, and followed from what the agent writes.
    expect((await s.call("/api/app/action", { id, action: "analyze", agent: "claude", model: "sonnet" })).json).toMatchObject({ opened: true, model: "sonnet" });
    expect(opened[0]!.join(" ")).toContain("--analyze claude --model sonnet");
    expect((await view()).analysis).toMatchObject({ study: { done: 0, total: 2 }, features: 0, finished: false, last: null });
    const brain = join(shop, ".flowbrain/api");
    await mkdir(join(brain, "profiles"), { recursive: true });
    await mkdir(join(brain, "product"), { recursive: true });
    await writeFile(join(brain, "profiles/repo-api.yaml"), "version: 1\n");
    await writeFile(join(brain, "product/feat-a.md"), "---\nid: feat-a\nspecs:\n  - id: x\n---\n");
    await writeFile(join(brain, "product/feat-b.md"), "---\nid: feat-b\n---\nspecs: later\n");
    expect((await view()).analysis).toMatchObject({ study: { done: 1, total: 2 }, features: 2, specs: 1, finished: false, last: expect.any(Number) });
    // Halfway, or left there, it is not analyzed: what was written does not make it look finished.
    for (const b of ["api", "admin"]) await mkdir(join(shop, ".flowbrain", b, "profiles"), { recursive: true });
    expect(await view()).toMatchObject({ state: "unanalyzed", setup: { analysis: false } });
    await s.call("/api/app/action", { id, action: "forget" });
    expect(await view()).toMatchObject({ state: "unanalyzed", next: "analyze", setup: { analysis: false }, analysis: { stopped: true } });
    for (const b of ["api", "admin"]) await writeFile(join(shop, ".flowbrain", b, "analysis.json"), JSON.stringify({ version: 99 }));
    expect(await view()).toMatchObject({ setup: { analysis: true }, analysis: { finished: true } });
    expect((await view()).state).not.toBe("unanalyzed");
  }, 60_000);

  it("says what is wrong with a project instead of failing the whole list", async () => {
    const gone = join(dir, "gone"), broken = join(dir, "broken");
    await mkdir(gone);
    await registry(broken);
    await writeFile(join(broken, ".flowbrain/flowbrain.yaml"), "brains: [\n");
    await addProjects([gone, broken], env);
    await rm(gone, { recursive: true });
    const s = await start();
    const states = Object.fromEntries(((await s.call("/api/app/projects")).json.projects as ProjectView[]).map((p) => [p.name, p.state]));
    expect(states).toEqual({ gone: "missing", broken: "broken" });
  });

  it("cancels what is running", async () => {
    const p = join(dir, "p");
    await registry(p);
    await addProjects([p], env);
    const s = await start({ self: [process.execPath, "-e", "setTimeout(()=>{},60000)"] });
    const id = projectId(p), job = (await s.call("/api/app/action", { id, action: "reindex" })).json as AppJob;
    expect((await s.call("/api/app/remove", { id })).status).toBe(409);
    expect((await s.call("/api/app/cancel", { job: job.id })).json.status).toBe("cancelled");
  });
});

describe("the notice of a new version", () => {
  it("sees commits that the branch does not have, without bringing them", async () => {
    const origin = join(dir, "origin"), clone = join(dir, "clone");
    await repo(origin);
    execFileSync("git", ["clone", "-q", origin, clone]);
    expect(await commitsWaiting(clone)).toBe(false);
    const git = (...a: string[]) => execFileSync("git", ["-C", origin, "-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { stdio: "ignore" });
    git("commit", "--allow-empty", "-m", "new");
    expect(await commitsWaiting(clone)).toBe(true);
    execFileSync("git", ["-C", clone, "checkout", "-q", "-b", "mine"]);
    expect(await commitsWaiting(clone)).toBe(false);
  });

  it("is answered to the page, with nothing new while the code is the one that runs", async () => {
    const s = await start({ env: { ...env, FLOWBRAIN_NO_UPDATE_CHECK: "1" } });
    expect((await s.call("/api/app/news")).json).toEqual({ restart: false, update: null });
    expect((await s.call("/api/app/news", undefined, { "x-flowbrain-token": "old" })).status).toBe(403);
  });
});

describe("indexing a change apart from the server", () => {
  it("gives the same as doing it here, and says why it failed", async () => {
    const shop = join(dir, "shop"), root = join(dir, "copy");
    await repo(shop);
    const brain = { name: "shop", root, curated: true, repos: [{ path: shop, id: null }] } as unknown as Parameters<typeof indexCopy>[0];
    const here = await indexCopy(brain);
    startedAs(SELF);
    try {
      await rm(root, { recursive: true });
      const apart = await indexCopy(brain);
      expect({ ...apart, ms: 0, repos: apart.repos.length }).toEqual({ ...JSON.parse(JSON.stringify(here)), ms: 0, repos: here.repos.length });
      expect(apart.nodes).toBeGreaterThan(0);
      startedAs([process.execPath, "-e", "console.error('no space left'); process.exit(3)"]);
      await expect(indexCopy(brain)).rejects.toThrow("no space left");
    } finally {
      startedAs([]);
    }
  });
});

describe("the console and the start with the computer, on each system", () => {
  it("opens the console that the system has", () => {
    expect(consolePlan("darwin", "/t/x.command", () => false)).toEqual({ program: "open", args: ["/t/x.command"] });
    expect(consolePlan("linux", "/t/x.sh", (c) => c === "konsole")).toEqual({ program: "konsole", args: ["-e", "/t/x.sh"] });
    expect(consolePlan("linux", "/t/x.sh", () => false)).toBeNull();
    expect(consolePlan("win32", "C:\\t\\x.cmd", () => false)!.args).toContain("C:\\t\\x.cmd");
  });

  it("quotes folders with spaces and quotes", () => {
    expect(commandLine(["node", "a b"], "/it's here", "darwin")).toContain("'a b'");
    expect(scriptText(["node"], "/x y", "darwin")).toContain("cd '/x y'");
    expect(commandLine(["node"], "C:\\My work", "win32")).toContain('"C:\\My work"');
  });

  it("writes one file, where each system reads it", () => {
    const words = ["/usr/bin/node", "/a & b/main.js", "app", "--no-open"];
    const mac = autostartPlan("darwin", words, { PATH: "/usr/bin" }, "/Users/ana")!;
    expect(mac.file).toBe("/Users/ana/Library/LaunchAgents/com.flowbrain.app.plist");
    expect(mac.text).toContain("<string>/a &amp; b/main.js</string>");
    const linux = autostartPlan("linux", words, { PATH: "/usr/bin", HOME: "/home/ana" }, "/home/ana")!;
    expect(linux.file).toBe("/home/ana/.config/autostart/flowbrain.desktop");
    expect(linux.text).toContain('"/a & b/main.js"');
    const win = autostartPlan("win32", ["C:\\node.exe", "app"], { APPDATA: "C:\\Users\\ana\\AppData\\Roaming" }, "C:\\Users\\ana")!;
    expect(win.file).toMatch(/Startup\\FlowBrain\.vbs$/);
    expect(win.text).toContain('""C:\\node.exe""');
  });
});
