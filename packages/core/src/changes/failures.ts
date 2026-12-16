import { createHash } from "node:crypto";
import { cmp } from "../canonical.js";
import type { TestResults } from "./analyze.js";

/** Failures of a run joined by what causes them: one error in what several tests share is one thing to fix, not twenty. */
export interface FailureCause {
  key: string;
  error: string;
  /** `path:line` of the project where it falls, if the error says it. */
  where: string | null;
  tests: Array<{ file: string; name: string }>;
}

/** A place of the project in a stack: the runner already gives them relative to it. */
const FRAME = /(?:\bat |\(|❯ |^\s*)((?![A-Za-z]:|\/|file:|node:|https?:)[\w@.$[\]()-]+(?:[/\\][\w@.$[\]()-]+)+\.\w+):(\d+)/gm;

export function failureCauses(byFile: TestResults["byFile"]): FailureCause[] {
  const out = new Map<string, FailureCause>();
  for (const [file, list] of byFile) for (const t of list) {
    if (t.result !== "failed") continue;
    const error = t.error ?? "", first = error.split("\n").find((l) => l.trim())?.trim() ?? "";
    const frame = [...error.matchAll(FRAME)].find((m) => !m[1]!.includes("node_modules"));
    const where = frame ? `${frame[1]!.replace(/\\/g, "/")}:${frame[2]}` : null;
    // With no place to compare, the same words in two tests may be two different things.
    const id = where && first ? `${first}\u0000${where}` : `${first}\u0000${file}\u0000${t.name}`;
    const c = out.get(id) ?? out.set(id, { key: "", error, where, tests: [] }).get(id)!;
    c.tests.push({ file, name: t.name });
  }
  return [...out].map(([id, c]) => ({ ...c, key: createHash("sha256").update(id).digest("hex") })).sort((a, b) => b.tests.length - a.tests.length || cmp(a.tests[0]!.file, b.tests[0]!.file));
}
