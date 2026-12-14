import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openViewer, type MenuContext, type Environment } from "../src/menu.js";
import { createViewerServer, serveViewer, type ViewerServer } from "../src/viewer-server.js";
import { closeServer, realDeps, prepareViewer, candidatePorts, type LocalViewerDeps } from "../src/local-viewer.js";

const busy = () => Object.assign(new Error("ocupado"), { code: "EADDRINUSE" });
/** A fake server that claims to listen on `p`. */
const serverFake = (p: number, closed: number[] = []): ViewerServer => {
  const s = createViewerServer("/x");
  s.url = () => `http://127.0.0.1:${p}/`;
  s.server.close = ((cb?: () => void) => (closed.push(p), cb?.(), s.server)) as typeof s.server.close;
  return s;
};
const deps = (d: Partial<LocalViewerDeps>): LocalViewerDeps => ({
  who: async () => null,
  serve: async (p) => serverFake(p),
  page: async () => ({ status: 200 }),
  samePath: (a, b) => a === b,
  ...d,
});

describe("choosing the viewer on localhost", () => {
  it("ports start at 4780 and do not exceed 65535", () => {
    expect(candidatePorts()).toEqual([4780, 4781, 4782, 4783, 4784, 4785, 4786, 4787, 4788, 4789]);
    expect(candidatePorts(65534, 5)).toEqual([65534, 65535]);
  });

  it("reuses a FlowBrain viewer that already serves this same registry, even on another port", async () => {
    const started: number[] = [];
    const r = await prepareViewer("/p/.flowbrain", deps({
      who: async (p) => (p === 4780 ? { registry: "/otro/.flowbrain", fingerprint: "h" } : p === 4782 ? { registry: "/p/.flowbrain", fingerprint: "h" } : null),
      fingerprint: "h",
      serve: async (p) => (started.push(p), serverFake(p)),
    }));
    expect(r).toEqual({ mode: "reuses", url: "http://127.0.0.1:4782/" });
    expect(started).toEqual([]);
  });

  it("does not reuse a viewer of the same registry with older code: starts another and says where the old one is", async () => {
    const r = await prepareViewer("/p/.flowbrain", deps({
      who: async (p) => (p === 4780 ? { registry: "/p/.flowbrain" } : p === 4781 ? { registry: "/p/.flowbrain", fingerprint: "vieja" } : null),
      serve: async (p) => (p < 4782 ? Promise.reject(busy()) : serverFake(p)),
      fingerprint: "nueva",
    }));
    expect(r.mode).toBe("new");
    expect(r.mode === "new" && r.url).toBe("http://127.0.0.1:4782/");
    expect(r.mode === "new" && r.old).toEqual(["http://127.0.0.1:4780/", "http://127.0.0.1:4781/"]);
  });

  it("if the port is busy it tries the next one", async () => {
    const r = await prepareViewer("/p/.flowbrain", deps({ serve: async (p) => (p < 4783 ? Promise.reject(busy()) : serverFake(p)) }));
    expect(r.mode).toBe("new");
    expect(r.mode === "new" && r.url).toBe("http://127.0.0.1:4783/");
  });

  it("falls back to the static file and says why: all busy, another error, or the page does not load (and closes the server)", async () => {
    expect(await prepareViewer("/p", deps({ serve: async () => Promise.reject(busy()) }), { attempts: 3 })).toEqual({
      mode: "static",
      reason: "ports 4780 to 4782 are taken by other programs",
    });
    const e = await prepareViewer("/p", deps({ serve: async () => Promise.reject(Object.assign(new Error("permiso denegado"), { code: "EACCES" })) }));
    expect(e).toEqual({ mode: "static", reason: "the server could not listen on port 4780: permiso denegado" });
    const closed: number[] = [];
    const p = await prepareViewer("/p", deps({ serve: async (x) => serverFake(x, closed), page: async () => ({ status: 409, error: "ningún cerebro está compilado" }) }));
    expect(p).toEqual({ mode: "static", reason: "the server started but the page did not load (409: ningún cerebro está compilado)" });
    expect(closed).toEqual([4780]);
  });
});

describe("against real servers", () => {
  let dir: string, open: Array<() => Promise<void>>;
  // Random ports, so as not to collide with a real viewer or another test. Below the ephemeral ranges: Windows reserves
  // blocks of its own there and listening on one fails with EACCES.
  const base = 20000 + Math.floor(Math.random() * 12000);
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "brain-visor-local-"));
    open = [];
  });
  afterEach(async () => {
    for (const c of open) await c();
    await rm(dir, { recursive: true, force: true });
  });

  it("asks /api/who: reuses the one of the same registry and does not mistake another program for a viewer", async () => {
    // Another program on the first port: it answers, but it is not a FlowBrain viewer.
    const other: Server = createServer((_q, res) => res.writeHead(404).end("no"));
    await new Promise<void>((ok) => other.listen(base, "127.0.0.1", ok));
    open.push(() => new Promise((ok) => (other.close(() => ok()), other.closeAllConnections())));
    const s = await serveViewer(dir, base + 1);
    open.push(() => closeServer(s));
    expect(await prepareViewer(dir, realDeps(dir), { base, attempts: 3 })).toEqual({ mode: "reuses", url: `http://127.0.0.1:${base + 1}/` });
    // Another registry: it does not reuse it; it skips the two busy ports and starts one on the third, but without brains the page does not load.
    const otherReg = join(dir, "otro");
    const r = await prepareViewer(otherReg, realDeps(otherReg), { base, attempts: 3 });
    expect(r.mode).toBe("static");
    expect(r.mode === "static" && r.reason).toMatch(/^the server started but the page did not load \((400|409|500)/);
  });
});

describe("the menu's Open the viewer option", () => {
  const c: MenuContext = { project: "/p", registry: "/p/.flowbrain", brains: ["web"], missingIndex: [], missingAnalysis: [], viewer: "/p/.flowbrain/flowbrain.html", mcp: true, mcpIn: [], agents: [], git: true, version: "dev", new: null };
  function environment(viewerLocal: NonNullable<Environment["localViewer"]>) {
    const runs: string[] = [], output: string[] = [];
    let cuts = 0;
    const e: Environment = {
      flowbrain: async () => ({ code: 0, stdout: "", stderr: "" }),
      run: async (p, args) => (runs.push(`${p} ${args.join(" ")}`), 0),
      write: (t) => void output.push(t),
      key: async () => "exit",
      ask: async () => "",
      clean: () => {},
      localViewer: viewerLocal,
      waitForCut: async () => void cuts++,
    };
    return { e, runs: runs, text: () => output.join(""), cuts: () => cuts };
  }

  it("starts the server, opens the URL, explains Ctrl+C and closes it when stopped", async () => {
    const closed: number[] = [];
    const f = environment(async () => ({ mode: "new", url: "http://127.0.0.1:4781/", server: serverFake(4781, closed) }));
    await openViewer(c, f.e);
    expect(f.runs).toEqual([expect.stringMatching(/ http:\/\/127\.0\.0\.1:4781\/$/)]);
    expect(f.text()).toContain("Editable viewer at http://127.0.0.1:4781/");
    expect(f.text()).toContain("Ctrl+C stops it and you go back to the menu");
    expect(f.cuts()).toBe(1);
    expect(closed).toEqual([4781]);
  });

  it("warns about the old viewer it did not reuse", async () => {
    const f = environment(async () => ({ mode: "new", url: "http://127.0.0.1:4782/", server: serverFake(4782), old: ["http://127.0.0.1:4781/"] }));
    await openViewer(c, f.e);
    expect(f.text()).toContain("There was a viewer of this project with older code at http://127.0.0.1:4781/");
  });

  it("if there is already one for this registry it opens that URL and waits for nothing", async () => {
    const f = environment(async () => ({ mode: "reuses", url: "http://127.0.0.1:4780/" }));
    await openViewer(c, f.e);
    expect(f.runs).toEqual([expect.stringMatching(/ http:\/\/127\.0\.0\.1:4780\/$/)]);
    expect(f.text()).toContain("A FlowBrain viewer was already running");
    expect(f.cuts()).toBe(0);
  });

  it("without a server it opens the static file and says the reason; without a static file, how to generate it", async () => {
    const f = environment(async () => ({ mode: "static", reason: "ports 4780 to 4789 are taken by other programs" }));
    await openViewer(c, f.e);
    expect(f.runs).toEqual([expect.stringMatching(/flowbrain\.html$/)]);
    expect(f.text()).toContain("Could not open the viewer on localhost: ports 4780 to 4789 are taken");
    expect(f.text()).toContain("does not save fixes");
    const g = environment(async () => Promise.reject(new Error("se rompió")));
    await openViewer({ ...c, viewer: null }, g.e);
    expect(g.runs).toEqual([]);
    expect(g.text()).toContain("Could not open the viewer on localhost: se rompió");
    expect(g.text()).toContain("pick Re-index");
  });
});
