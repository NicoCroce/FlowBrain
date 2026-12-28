import { existsSync, realpathSync } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { isInside, QueryError, toPosix, type Registry } from "@flowbrain/core";
import { enginesOf } from "./changes/engines.js";
import { planAll, runAll, type TestResultsMap } from "./changes/tests-run.js";
import { brainRepos } from "./plan.js";

/**
 * `flowbrain test <file…>`: runs those test files as the project runs them (its runner, from the package they belong to, with the
 * Node it asks for and without installing anything) and says how each one ended. It is the one command an agent needs, in any
 * stack: it does not have to guess the form that works in a monorepo, nor one its permissions let it use.
 */
const wrong = (m: string) => new QueryError("invalid_parameter", m);
const real = (p: string) => { try { return realpathSync.native(p); } catch { return resolve(p); } };

export interface TestedFiles { ok: boolean; text: string }

export async function runTestFiles(registry: Registry, refs: string[], cwd: string, options: { brain?: string } = {}): Promise<TestedFiles> {
  if (!refs.length) throw wrong("say which test files: flowbrain test repo-x:path/to/file.test.ts, or their path");
  const all: Array<{ brain: Registry["brains"][number]; id: string; path: string }> = [];
  for (const b of registry.brains) if (!options.brain || b.name === options.brain) for (const r of await brainRepos(b)) if (r.exists) all.push({ brain: b, id: r.id, path: real(r.path) });
  // The innermost first: a repo inside another owns its files.
  all.sort((a, b) => b.path.length - a.path.length);
  const groups = new Map<string, { at: (typeof all)[number]; files: Set<string> }>();
  for (const ref of refs) {
    // As a rule cites it, with or without the name of the test.
    const bare = ref.replace(/::.*$/, "").replace(/#L\d+$/, ""), m = /^(repo-[a-z0-9-]+):(.+)$/.exec(bare);
    const found = m
      ? all.filter((r) => r.id === m[1]).map((r) => ({ at: r, file: resolve(r.path, m[2]!) })).filter((x) => isInside(x.file, x.at.path) && existsSync(x.file))
      : (isAbsolute(bare) ? [bare] : [resolve(cwd, bare), resolve(dirname(registry.folder), bare), ...all.map((r) => resolve(r.path, bare))])
        .filter((p) => existsSync(p)).map(real).flatMap((p) => { const at = all.find((r) => isInside(p, r.path)); return at ? [{ at, file: p }] : []; });
    const one = found[0];
    if (!one) throw wrong(`${ref} is not a file of a repo of this project (repos: ${[...new Set(all.map((r) => r.id))].join(", ")})`);
    if (new Set(found.map((x) => real(x.file))).size > 1) throw wrong(`${ref} is in several repos: say it as repo-x:path (${[...new Set(found.map((x) => x.at.id))].join(", ")})`);
    if (!(await stat(one.file)).isFile()) throw wrong(`${ref} is a folder: say the files`);
    const k = `${one.at.brain.name}|${one.at.id}`;
    (groups.get(k) ?? groups.set(k, { at: one.at, files: new Set() }).get(k)!).files.add(toPosix(relative(one.at.path, one.file)));
  }

  const lines: string[] = [];
  let ok = true;
  for (const { at, files } of groups.values()) {
    const out = await mkdtemp(join(tmpdir(), "flowbrain-test-"));
    try {
      // Only what a person approved: this may be run by an agent with nobody watching.
      const engines = (await enginesOf(at.brain, at.id)).engines, custom = registry.review.commands[basename(at.path)];
      const p = await planAll(at.path, [...files].sort(), { out, ...(custom ? { custom } : {}), engines: engines.filter((x) => x.ref.approved) });
      if ("why" in p) {
        ok = false;
        lines.push(`${at.id}: could not run: ${p.why}${engines.some((x) => !x.ref.approved) ? ". Its profile gives a command that nobody approved on this machine: a person does it from the viewer" : ""}`);
        continue;
      }
      const r = await runAll(p.plans).done, node = p.plans.find((x) => x.node)?.node;
      lines.push(`${at.id}: ${r.state.passed} passed, ${r.state.failed} failed${r.state.skipped ? `, ${r.state.skipped} skipped` : ""}${node ? ` (Node ${node.version}${node.found ? "" : `; the project asks for ${node.asked} and it is not installed: what fails may be for that`})` : ""}`);
      if (r.results) lines.push(...shown(r.results));
      if (r.state.status !== "done" || r.state.failed || r.state.blocked) ok = false;
      if (r.state.blocked) lines.push(`  not run, these packages are not installed: ${r.state.blocked.packages.join(", ")}`);
      if (r.state.status !== "done") lines.push(`  ${r.state.why ?? r.coverageWhy ?? "it did not end well"}`, ...(r.state.output ? [r.state.output.trim()] : []));
      // One asked for that the runner did not pick up would pass for one that is fine.
      const missing = r.results ? [...files].filter((f) => !r.results!.has(f)) : [];
      if (missing.length) { ok = false; lines.push(`  no results of: ${missing.join(", ")}`); }
      lines.push(...p.notices.filter((n) => !/^No coverage/.test(n)).map((n) => `  notice: ${n}`));
    } finally {
      await rm(out, { recursive: true, force: true }).catch(() => undefined);
    }
  }
  return { ok, text: `${lines.join("\n")}\n` };
}

const MARK = { passed: "✔", failed: "✘", skipped: "-", blocked: "?" } as const;
function shown(results: TestResultsMap): string[] {
  return [...results].sort(([a], [b]) => (a < b ? -1 : 1)).flatMap(([file, list]) => [`  ${file}`, ...list.flatMap((t) => [`    ${MARK[t.result]} ${t.name}`, ...(t.error ? t.error.split("\n").map((l) => `        ${l}`) : [])])]);
}
