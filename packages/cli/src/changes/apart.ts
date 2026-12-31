import { spawnCommand, type Brain } from "@flowbrain/core";
import { applyBrain, type BrainResult } from "../brains.js";
import { locale } from "../locale.js";

/**
 * Indexing the copy of a change takes a whole processor for up to minutes. Inside the server it stopped every answer, of
 * every project, and the requests that were waiting for Bitbucket or GitHub timed out: the list lost its pull requests.
 * So the server does it in a process of its own, this same FlowBrain with a command nobody types.
 */
export const INDEX_COPY = "index-copy";

let self: string[] | null = null;
/** The command says how it was started. Used as a library (the tests), there is none and it is indexed right here. */
export const startedAs = (words: string[]): void => void (self = words);

const live = new Set<ReturnType<typeof spawnCommand>>();
process.once("exit", () => live.forEach((p) => p.kill()));

export async function indexCopy(brain: Brain): Promise<BrainResult> {
  if (!self?.length) return applyBrain(brain, undefined, { automatic: true });
  const [program, ...args] = [...self, INDEX_COPY];
  return new Promise((ok, wrong) => {
    const p = spawnCommand(program!, args, { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, FLOWBRAIN_LANG: locale() } });
    live.add(p);
    let out = "", errors = "";
    p.stdout!.setEncoding("utf8").on("data", (d: string) => (out += d));
    p.stderr!.setEncoding("utf8").on("data", (d: string) => (errors = (errors + d).slice(-4_000)));
    p.on("error", (e) => {
      live.delete(p);
      wrong(e);
    });
    p.on("close", (code) => {
      live.delete(p);
      try {
        if (code === 0) return ok(JSON.parse(out) as BrainResult);
      } catch {
        // Not an answer: told below with what it wrote.
      }
      wrong(new Error(errors.trim().split("\n").at(-1) || `the index of the change stopped (${code})`));
    });
    p.stdin!.on("error", () => {});
    p.stdin!.end(JSON.stringify(brain));
  });
}

/** The other side: the brain comes in through the input and its result goes out as JSON. */
export async function indexCopyCommand(): Promise<void> {
  let text = "";
  for await (const d of process.stdin.setEncoding("utf8")) text += d as string;
  process.stdout.write(JSON.stringify(await applyBrain(JSON.parse(text) as Brain, undefined, { automatic: true })));
}
