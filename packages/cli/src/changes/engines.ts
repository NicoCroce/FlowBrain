import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { writeAtomic, type Registry, type TestEngineRef } from "@flowbrain/core";
import { engineHash, engineOutdated, engineRuns, readProfile, type TestEngine } from "@flowbrain/parsers";
import { partsOf, type ChangeTarget } from "./target.js";

/**
 * The test engines the project profile declares (dec. 343) and what this machine knows of each one: whether a person approved
 * its command here and whether it was tried. Both go by what the command does (`engineHash`) and live in `_build/`, which is
 * not versioned: a command that arrives or changes with a `git pull` is approved again before it runs.
 */

export const ENGINES_STATE_PATH = "_build/test-engines.json";

interface State {
  approved: Record<string, string>;
  tried: Record<string, { hash: string; date: string; passed: number; failed: number }>;
}

export interface LoadedEngine {
  engine: TestEngine;
  ref: TestEngineRef;
  brainRoot: string;
  /** Folder of its repo inside the clone (a monorepo), or `""`. */
  prefix: string;
}

const keyOf = (repo: string, id: string) => `${repo}/${id}`;

async function readState(brainRoot: string): Promise<State> {
  try {
    const j = JSON.parse(await readFile(join(brainRoot, ENGINES_STATE_PATH), "utf8")) as Partial<State>;
    return { approved: j.approved ?? {}, tried: j.tried ?? {} };
  } catch {
    return { approved: {}, tried: {} };
  }
}

/** The engines of a repo, as the project's own pages declare them. */
export async function enginesOf(brain: { name: string; root: string }, repo: string, prefix = ""): Promise<{ engines: LoadedEngine[]; errors: string[]; studied: boolean }> {
  const read = await readProfile(brain.root, repo), state = await readState(brain.root);
  const engines = (read?.profile?.tests ?? []).map((engine): LoadedEngine => {
    const hash = engineHash(engine), k = keyOf(repo, engine.id), tried = state.tried[k];
    return {
      engine, brainRoot: brain.root, prefix,
      ref: { brain: brain.name, repo, id: engine.id, name: engine.engine, hash, approved: state.approved[k] === hash, tried: tried?.hash === hash ? { date: tried.date, passed: tried.passed, failed: tried.failed } : null, needs: engine.needs ?? [] },
    };
  });
  return { engines, errors: read?.errors ?? [], studied: read?.profile?.tests !== undefined };
}

/**
 * The engines of every repo a change touches. They come from the registry's brains, never from the code of the change: a
 * branch cannot bring its own command.
 */
export async function enginesOfChange(registry: Registry, t: ChangeTarget): Promise<LoadedEngine[]> {
  const out: LoadedEngine[] = [];
  for (const p of partsOf(t)) {
    const brain = registry.brain(p.brain);
    if (brain && p.repoId) out.push(...(await enginesOf(brain, p.repoId, p.prefix)).engines);
  }
  return out;
}

/** The path from the engine's repo, or `null` if the file of the clone is not in it. */
const inRepo = (x: LoadedEngine, file: string) => (!x.prefix ? file : file.startsWith(`${x.prefix}/`) ? file.slice(x.prefix.length + 1) : null);

export const runsFile = (x: LoadedEngine, file: string): boolean => {
  const rel = inRepo(x, file);
  return rel !== null && engineRuns(x.engine, rel);
};

/** Why an engine does not describe this code (another branch may have another one), or `null`. */
export const outdatedIn = (x: LoadedEngine, root: string): Promise<string | null> => engineOutdated(x.engine, (p) => readFile(join(root, x.prefix, p), "utf8").catch(() => null));

async function change(x: LoadedEngine, set: (s: State, key: string) => void): Promise<void> {
  const s = await readState(x.brainRoot);
  set(s, keyOf(x.ref.repo, x.ref.id));
  await writeAtomic(join(x.brainRoot, ENGINES_STATE_PATH), JSON.stringify(s, null, 2) + "\n");
}

/** A person approves its command on this machine, as it is now. */
export const approveEngine = (x: LoadedEngine) => change(x, (s, k) => { s.approved[k] = x.ref.hash; });
/** It ran and left results FlowBrain could read. */
export const noteTried = (x: LoadedEngine, r: { passed: number; failed: number }) => change(x, (s, k) => { s.tried[k] = { hash: x.ref.hash, date: new Date().toISOString(), passed: r.passed, failed: r.failed }; });
