import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { readRegistry, type ProgressEvent } from "@flowbrain/core";
import { apply, writeViewer } from "../src/brains.js";
import { execute } from "../src/main.js";
import { createReport, duration } from "../src/progress.js";

/** Two brains (a back end and a front end that calls it) and a third with a repo that does not exist: the progress of reindexing. */
let dir: string, reg: string;
const w = async (path: string, lines: string[]) => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), lines.join("\n") + "\n");
};
const ESC = /\x1b/;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-progreso-"));
  reg = join(dir, "registro");
  await mkdir(reg, { recursive: true });
  await w("repos/api/package.json", ['{ "name": "api", "dependencies": { "express": "4" } }']);
  await w("repos/api/src/main.ts", ['import { Router } from "express";', "export const router = Router();", 'router.get("/orders", (_req, res) => res.json([]));']);
  await w("repos/web/package.json", ['{ "name": "web" }']);
  await w("repos/web/src/orders.ts", ['export const pedidos = () => fetch("/orders");']);
  await writeFile(
    join(reg, "flowbrain.yaml"),
    ["version: 1", "brains:", "  - name: api", "    repos: [{ path: ../repos/api }]", "  - name: web", "    repos: [{ path: ../repos/web }]", "communication:", "  - { between: [api, web], active: true }", ""].join("\n"),
  );
  await mkdir(join(dir, "falla"), { recursive: true });
  await writeFile(
    join(dir, "falla/flowbrain.yaml"),
    ["version: 1", "brains:", "  - name: roto", "    repos: [{ path: ../repos/no-existe }, { path: ../repos/api }]", "  - name: web", "    repos: [{ path: ../repos/web }]", ""].join("\n"),
  );
}, 60_000);

/** The stages in order, without repeating consecutive ones (`parse` arrives many times). */
const stages = (es: ProgressEvent[]) =>
  es.map((e) => (e.stage === "brain" ? `brain ${e.brain} ${e.n}/${e.of}` : e.stage === "repo" ? `repo ${e.repo} ${e.pass}/${e.passes}` : e.stage === "viewer" && e.all ? "viewer all" : e.stage === "parse" ? `parse ${e.parser}` : e.stage)).filter((x, i, xs) => x !== xs[i - 1]);

describe("reindex progress", () => {
  it("the callback receives the stages in order, brain by brain", async () => {
    const events: ProgressEvent[] = [];
    const registry = await readRegistry(reg);
    await apply(registry, undefined, { progress: (e) => events.push(e) });
    await writeViewer(registry, (e) => events.push(e));
    const returned = (repo: string, pass: number) => [`repo ${repo} ${pass}/3`, "parse ts-parser", "parse schema-parser", "extractors", "calls", ...(pass === 1 ? ["pages"] : [])];
    const brain = (name: string, n: number, repo: string) => [`brain ${name} ${n}/2`, ...returned(name, 1), ...returned(repo, 2), ...returned(repo, 3), "compile", "fidelity", "viewer", "brain_ready"];
    expect(stages(events)).toEqual([...brain("api", 1, "repo-api"), ...brain("web", 2, "repo-web"), "viewer all"]);
    // Each parser's progress goes from 0 to 1 without going backwards.
    const ts = events.filter((e): e is Extract<ProgressEvent, { stage: "parse" }> => e.stage === "parse");
    expect(ts[0]!.fraction).toBe(0);
    expect(ts.at(-1)!.fraction).toBe(1);
    for (let i = 1; i < ts.length; i++) if (ts[i]!.fraction !== 0) expect(ts[i]!.fraction).toBeGreaterThanOrEqual(ts[i - 1]!.fraction);
    const ready = events.filter((e) => e.stage === "brain_ready");
    expect(ready.map((e) => e.stage === "brain_ready" && e.ms >= 0 && e.failed)).toEqual([0, 0]);
  }, 60_000);

  it("outside a terminal: plain lines without escape codes, and the summary with timings on stdout", async () => {
    let err = "";
    const report = createReport({ write: (t) => (err += t), isTTY: false });
    const r = await execute(["brains", "apply", "--root", reg], {}, dir, async () => "", undefined, report);
    expect(r.code).toBe(0);
    expect(err).not.toMatch(ESC);
    expect(err.split("\n")).toEqual(expect.arrayContaining(["[1/2] api", "[1/2] api › api (pass 1/3)", "[1/2] api · compiling", "[2/2] web", "viewer for all brains"]));
    expect(err).toMatch(/^\[1\/2\] api · done in \d+\.\ds$/m);
    expect(err).not.toContain("parsing");
    expect(r.stdout).not.toMatch(ESC);
    expect(r.stdout).toMatch(/^api: \d+ nodes, .* \(\d+\.\ds\)$/m);
    expect(r.stdout).toMatch(/^Done in \d+\.\ds\.$/m);
  }, 60_000);

  it("a repo that fails is reported at the end and the others go on", async () => {
    let err = "";
    const report = createReport({ write: (t) => (err += t) });
    const folder = join(dir, "falla");
    const r = await execute(["brains", "apply", "--root", folder], {}, dir, async () => "", undefined, report);
    expect(r.code).toBe(1);
    expect(r.stdout).toMatch(/no-existe: the folder does not exist/);
    expect(r.stdout).toMatch(/^web: \d+ nodes/m);
    expect(r.stdout).toMatch(/^Done in [\d.]+s\. 1 repo\(s\) failed and the rest went on: roto\/no-existe \(details above\)\.$/m);
    expect(err).toMatch(/\[1\/2\] roto · done in [\d.]+s; 1 repo\(s\) failed/);
  }, 60_000);

  it("in a terminal: a line that is rewritten, at most every 100 ms, and the live summary", () => {
    let t = 0;
    let out = "";
    const r = createReport({ write: (s) => (out += s), isTTY: true, columns: 200 }, { now: () => t, animate: false, liveSummary: true });
    r.progress({ stage: "brain", brain: "api", n: 1, of: 2 });
    r.progress({ stage: "repo", repo: "repo-api", n: 1, of: 1, pass: 2, passes: 3 });
    const painted = () => out.split("\r\x1b[2K").length - 1;
    const before = painted();
    for (let i = 0; i <= 100; i++) r.progress({ stage: "parse", repo: "repo-api", parser: "ts-parser", files: 1350, fraction: i / 100 });
    // Switching parser paints immediately; the next 100 progress updates, in the same instant, do not.
    expect(painted() - before).toBe(1);
    expect(out).toMatch(/\r\x1b\[2K[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] \[1\/2\] api › repo-api \(pass 2\/3\) · parsing TypeScript · 0% of 1350 files · 0\.0s$/);
    t = 400;
    r.progress({ stage: "parse", repo: "repo-api", parser: "ts-parser", files: 1350, fraction: 0.52 });
    expect(out.endsWith("parsing TypeScript · 52% of 1350 files · 0.4s")).toBe(true);
    expect(out).not.toContain("\n");
    expect(r.liveSummary).toBe(true);
    r.line("api: 10 nodes (0.4s)");
    expect(out.endsWith("\r\x1b[2Kapi: 10 nodes (0.4s)\n")).toBe(true);
    r.finish();
    r.progress({ stage: "compile" });
    expect(out.endsWith("\n")).toBe(true);
  });

  it("readable duration", () => {
    expect(duration(4_250)).toBe("4.3s");
    expect(duration(125_000)).toBe("2m 05s");
  });
});
