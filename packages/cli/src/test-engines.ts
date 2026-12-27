import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Brain, TestEngineRef, TestRunState } from "@flowbrain/core";
import { engineRuns, readRepo } from "@flowbrain/parsers";
import { approveEngine, enginesOf, noteTried, outdatedIn, type LoadedEngine } from "./changes/engines.js";
import { describePlans, planTests, runTests } from "./changes/tests-run.js";
import { brainRepos } from "./plan.js";

/** `flowbrain profile tests`: how each repo runs its tests, as its profile says, and whether it was approved and tried here. */

export interface RepoEngines {
  repo: string;
  path: string;
  /** Its profile says how its tests run (or that it has none). */
  studied: boolean;
  errors: string[];
  engines: Array<TestEngineRef & { all: string; some?: string; folder: string; outdated?: string }>;
}

async function reposOf(b: Brain, repo?: string) {
  const all = await brainRepos(b), some = all.filter((r) => r.exists && (!repo || r.id === repo));
  if (repo && !some.length) throw new Error(`brain ${b.name} has no repo ${repo} (it has: ${all.map((r) => r.id).join(", ")})`);
  return some;
}

export async function listEngines(b: Brain, repo?: string): Promise<RepoEngines[]> {
  const out: RepoEngines[] = [];
  for (const r of await reposOf(b, repo)) {
    const { engines, errors, studied } = await enginesOf(b, r.id);
    out.push({
      repo: r.id, path: r.path, studied, errors,
      engines: await Promise.all(engines.map(async (x) => {
        const outdated = await outdatedIn(x, r.path);
        return { ...x.ref, folder: x.engine.folder ?? ".", all: x.engine.all, ...(x.engine.some ? { some: x.engine.some } : {}), ...(outdated ? { outdated } : {}) };
      })),
    });
  }
  return out;
}

const chosen = (engines: LoadedEngine[], id?: string) => engines.filter((x) => !id || x.ref.id === id);

/** A person read the commands and approves them on this machine. */
export async function approveEngines(b: Brain, repo?: string, id?: string): Promise<TestEngineRef[]> {
  const out: TestEngineRef[] = [];
  for (const r of await reposOf(b, repo)) for (const x of chosen((await enginesOf(b, r.id)).engines, id)) {
    await approveEngine(x);
    out.push({ ...x.ref, approved: true });
  }
  return out;
}

export interface EngineTrial {
  repo: string;
  id: string;
  engine: string;
  command: string;
  folder: string;
  /** The test it ran: the smallest file of the engine. */
  file: string;
  ok: boolean;
  passed: number;
  failed: number;
  /** Its coverage report could be found. */
  coverage: boolean;
  why?: string;
  output?: string;
  /** The Node it ran with, when the project asks for one. `found: false`: it is not installed, and what fails may be for that. */
  node?: NonNullable<TestRunState["node"]>;
}

/**
 * Runs one test file with each engine, to know whether its command works and its results can be read: that is what makes it
 * reliable, not having been written. It only runs what a person approved (`approve`: they just did).
 */
export async function tryEngines(b: Brain, options: { repo?: string; id?: string; approve?: boolean } = {}): Promise<EngineTrial[]> {
  const out: EngineTrial[] = [];
  for (const r of await reposOf(b, options.repo)) {
    for (const x of chosen((await enginesOf(b, r.id)).engines, options.id)) {
      const base = { repo: r.id, id: x.ref.id, engine: x.ref.name, command: x.engine.some ?? x.engine.all, folder: x.engine.folder ?? ".", file: "", ok: false, passed: 0, failed: 0, coverage: false };
      if (!x.ref.approved) {
        if (!options.approve) {
          out.push({ ...base, why: "nobody approved its command on this machine: show it to the person and, with their yes, run it again with --approve" });
          continue;
        }
        await approveEngine(x);
        x.ref.approved = true;
      }
      const files = await Promise.all(readRepo(r.path).files.filter((f) => engineRuns(x.engine, f)).map(async (f) => ({ f, size: (await stat(join(r.path, f)).catch(() => null))?.size ?? 0 })));
      const file = files.filter((y) => y.size > 0).sort((a, c) => a.size - c.size || (a.f < c.f ? -1 : 1))[0]?.f;
      if (!file) {
        out.push({ ...base, why: "its `files` match no file of the repo" });
        continue;
      }
      const tmp = await mkdtemp(join(tmpdir(), "flowbrain-engine-"));
      try {
        const plan = await planTests(r.path, [file], { out: tmp, engines: [x] });
        if ("why" in plan) {
          out.push({ ...base, file, why: plan.why });
          continue;
        }
        const { node } = describePlans([plan]), res = await runTests(plan).done, done = res.state.status === "done";
        if (done) await noteTried(x, res.state);
        out.push({ ...base, command: plan.command.split(tmp).join("{out}"), file, ok: done, passed: res.state.passed, failed: res.state.failed, coverage: !!res.coverageFile, ...(node ? { node } : {}), ...(res.state.why ? { why: res.state.why } : {}), ...(!done && res.state.output ? { output: res.state.output } : {}) });
      } finally {
        await rm(tmp, { recursive: true, force: true });
      }
    }
  }
  return out;
}
