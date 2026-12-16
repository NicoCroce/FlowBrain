import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Registry } from "@flowbrain/core";
import { createAgent, agentDeadlineMs, runCapUsd, type RequestRule, type Job } from "../src/agent.js";
import { claudeCode, type AgentAdapter } from "../src/providers.js";

/**
 * Per-run deadline and per-batch spending cap (audit E-M1), with a fake adapter: it runs `node -e` and answers one
 * JSON line with the cost; if the request says LENTO, it waits without answering.
 */
let dir: string;
const saved = { deadline: process.env["FLOWBRAIN_AGENT_TIMEOUT_MS"], cap: process.env["FLOWBRAIN_AGENT_CAP_USD"] };

const fake: AgentAdapter = {
  id: "falso",
  name: "Falso",
  detect: () => ({ installed: true, version: "1" }),
  models: () => [{ id: "m", name: "M", default: true, costByRuleUsd: 0, costByFileUsd: 0, costByPageUsd: { group: 0, write: 0, fix: 0, feature: 0, propose: 0, draft: 0 }, costByFidelityUsd: 0, costByDriftUsd: 0 }],
  build: (o) => ({
    command: process.execPath,
    args: ["-e", o.prompt.includes("LENTO") ? "setTimeout(() => {}, 20000)" : 'console.log(JSON.stringify({ result: "[]", cost: 0.6 }))'],
  }),
  readLine(line) {
    try {
      const ev = JSON.parse(line) as { result: string; cost: number };
      return { steps: [], result: ev.result, costUsd: ev.cost };
    } catch {
      return null;
    }
  },
};

const registry = async (): Promise<Registry> => {
  const brain = { name: "b", root: join(dir, ".flowbrain", "b"), repos: [{ id: "r1", path: join(dir, "r1") }] };
  return { folder: join(dir, ".flowbrain"), lang: null, brains: [brain], connections: [], internal: [], brain: (n: string) => (n === "b" ? brain : null) } as unknown as Registry;
};

async function wait(cond: () => boolean) {
  for (let i = 0; i < 200; i++) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("no terminó");
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-topes-"));
  await mkdir(join(dir, "r1"), { recursive: true });
  await mkdir(join(dir, ".flowbrain", "b"), { recursive: true });
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});
afterEach(() => {
  for (const [k, v] of [["FLOWBRAIN_AGENT_TIMEOUT_MS", saved.deadline], ["FLOWBRAIN_AGENT_CAP_USD", saved.cap]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe("agent caps", () => {
  it("reads the deadline and the cap from the variables, with 30 minutes and no cap by default", () => {
    expect(agentDeadlineMs({})).toBe(30 * 60_000);
    expect(agentDeadlineMs({ FLOWBRAIN_AGENT_TIMEOUT_MS: "1500" })).toBe(1500);
    expect(agentDeadlineMs({ FLOWBRAIN_AGENT_TIMEOUT_MS: "nada" })).toBe(30 * 60_000);
    expect(runCapUsd({})).toBeNull();
    expect(runCapUsd({ FLOWBRAIN_AGENT_CAP_USD: "2.5" })).toBe(2.5);
    expect(runCapUsd({ FLOWBRAIN_AGENT_CAP_USD: "x" })).toBeNull();
  });

  it("an agent that exceeds the deadline is terminated and ends with a 'timeout' error", async () => {
    process.env["FLOWBRAIN_AGENT_TIMEOUT_MS"] = "300";
    const agent = createAgent(registry, { providers: [fake] });
    const t = agent.enqueue({ type: "test", request: "LENTO", label: "x", brains: [] });
    const before = Date.now();
    await wait(() => t.status !== "queued" && t.status !== "running");
    expect(Date.now() - before).toBeLessThan(10_000);
    expect(t).toMatchObject({ status: "failure", error: "timeout" });
  }, 20_000);

  it("a batch run that exceeds the spending cap cancels the following batches", async () => {
    process.env["FLOWBRAIN_AGENT_CAP_USD"] = "0.5";
    const agent = createAgent(registry, { providers: [fake], reindex: async () => {} });
    // 30 rules of the same repo: 2 batches of 15, one after another.
    const rules: RequestRule[] = Array.from({ length: 30 }, (_, i) => ({ brain: "b", feature: "feat-x", rule: `r${i}`, repo: "r1", line: `regla ${i}` }));
    const { run: batch, jobs: jobs } = agent.enqueueRun({ rules: rules });
    expect(jobs).toHaveLength(2);
    await wait(() => batch.status === "finished");
    const [first, second] = jobs as [Job, Job];
    expect(first.costUsd).toBe(0.6);
    expect(second).toMatchObject({ status: "cancelled", error: "batch budget reached (0.5 USD)" });
    expect(second.costUsd).toBeUndefined();
  }, 20_000);

  it("without a cap, the run executes all its batches", async () => {
    delete process.env["FLOWBRAIN_AGENT_CAP_USD"];
    const agent = createAgent(registry, { providers: [fake], reindex: async () => {} });
    const rules: RequestRule[] = Array.from({ length: 30 }, (_, i) => ({ brain: "b", feature: "feat-x", rule: `r${i}`, repo: "r1", line: `regla ${i}` }));
    const { run: batch, jobs: jobs } = agent.enqueueRun({ rules: rules });
    await wait(() => batch.status === "finished");
    expect(jobs.every((t) => t.costUsd === 0.6 && t.status !== "cancelled")).toBe(true);
  }, 20_000);
});

describe("nobody signed in to the agent", () => {
  const NO = "Falso has no active session: run falso auth login in a terminal and request it again";
  const rules: RequestRule[] = Array.from({ length: 30 }, (_, i) => ({ brain: "b", feature: "feat-x", rule: `r${i}`, repo: "r1", line: `regla ${i}` }));
  const ended = { build: () => ({ command: process.execPath, args: ["-e", 'console.log(JSON.stringify({ error: "Failed to authenticate. Run `claude auth login`" })); process.exitCode = 1'] }), readLine: (l: string) => ({ steps: [], error: (JSON.parse(l) as { error: string }).error }) };

  it("says so before sending, and stops saying it as soon as there is a session", () => {
    let out = true;
    const agent = createAgent(registry, { providers: [{ ...fake, signedOut: () => (out ? NO : null) }] });
    expect(agent.unavailable()).toBeNull();
    expect(agent.notReady()).toBe(NO);
    expect(agent.notReady("falso")).toBe(NO);
    out = false;
    expect(agent.notReady()).toBeNull();
  });

  it("a session that ends between batches cancels the following ones without launching them: they have no outcomes", async () => {
    let asked = 0;
    const agent = createAgent(registry, { providers: [{ ...fake, signedOut: () => (asked++ ? NO : null) }], reindex: async () => {} });
    const { run, jobs } = agent.enqueueRun({ rules });
    await wait(() => run.status === "finished");
    expect(jobs[0]!.costUsd).toBe(0.6);
    expect(jobs[0]!.outcomes).toHaveLength(15);
    expect(jobs[1]).toMatchObject({ status: "cancelled", error: NO });
    expect(jobs[1]!.started).toBeUndefined();
    expect(jobs[1]!.outcomes).toBeUndefined();
  }, 20_000);

  it("a session that ends while a batch works does not count as a failure of its rules, and the rest of the run is not launched", async () => {
    const agent = createAgent(registry, { providers: [{ ...fake, ...ended, signedOutBy: (e) => (/auth login/.test(e) ? NO : null) }], reindex: async () => {} });
    const { run, jobs } = agent.enqueueRun({ rules });
    await wait(() => run.status === "finished");
    for (const t of jobs) {
      expect(t).toMatchObject({ status: "cancelled", error: NO });
      expect(t.outcomes).toBeUndefined();
    }
    expect(jobs[1]!.started).toBeUndefined();
  }, 20_000);

  it("Claude Code: only an explicit loggedIn false counts as no session", async () => {
    const script = async (name: string, body: string) => { const f = join(dir, name); await writeFile(f, body); return claudeCode(process.execPath, [f]); };
    const out = await script("out.mjs", 'console.log(JSON.stringify({ loggedIn: false })); process.exitCode = 1;');
    expect(out.signedOut!()).toContain("has no active session: run ");
    expect((await script("in.mjs", 'console.log(JSON.stringify({ loggedIn: true }));')).signedOut!()).toBeNull();
    expect((await script("old.mjs", 'console.error("unknown command"); process.exitCode = 1;')).signedOut!()).toBeNull();
    const c = claudeCode("claude");
    expect(c.signedOutBy!("Failed to authenticate: this login reached its time limit and cannot be renewed. Run `claude auth login` to sign in again")).toBe("Claude Code has no active session: run claude auth login in a terminal and request it again");
    expect(c.signedOutBy!("Invalid API key · Please run /login")).toBeNull();
    expect(c.signedOutBy!("the tests fail")).toBeNull();
  });
});
