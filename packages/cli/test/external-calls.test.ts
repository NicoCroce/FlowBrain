import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { endpointThatEnds, filesFidelity, loadContext, readRegistry, walk } from "@flowbrain/core";
import { createAgent } from "../src/agent.js";
import { applyBrain } from "../src/brains.js";
import { edit } from "../src/editing.js";
import { execute } from "../src/main.js";
import type { AgentAdapter } from "../src/providers.js";

/**
 * The same small back end in seven languages (dec. 417): an endpoint that ends in a service outside the project, through its
 * service and its repository, with the URL in a variable; and a logout, that clears a cookie or only answers a fixed text.
 */
const FROM = resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/external-calls");
const LANGS = ["ts", "py", "go", "php", "java", "rb", "cs"];
/** Those whose logout clears the cookie: the index knows that it ends there (dec. 419). The others only answer a text. */
const CLEARS = new Set(["ts", "go", "php", "rb", "cs"]);
let dir: string, reg: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "flowbrain-external-"));
  reg = join(dir, ".flowbrain");
  await cp(FROM, join(dir, "repos"), { recursive: true });
  await mkdir(reg);
  await writeFile(join(reg, "flowbrain.yaml"), `version: 1\nbrains:\n${LANGS.map((l) => `  - { name: ${l}, repos: [{ path: ../repos/${l}, id: repo-${l} }] }\n`).join("")}`);
  expect((await execute(["brains", "apply", "--root", reg], {}, dir)).code).toBe(0);
}, 120_000);
afterAll(() => rm(dir, { recursive: true, force: true }));
const endpointsOf = (ctx: Awaited<ReturnType<typeof loadContext>>) => ctx.graph.nodes.filter((n) => n.type === "endpoint").map((n) => n.id);

describe("a call to a service outside the project is part of the walk, in any language", () => {
  for (const l of LANGS) it(`${l}: it gets there, and only the one that really ends there reaches nothing`, async () => {
    const ctx = await loadContext(join(reg, l)), eps = endpointsOf(ctx);
    const restore = eps.find((e) => e.endsWith("restore"))!, logout = eps.find((e) => e.endsWith("logout"))!;
    const w = walk(ctx, { from: restore, budget_tokens: null }) as unknown as { steps: Array<{ touches?: string[]; notice?: string }> };
    expect(w.steps.flatMap((s) => s.touches ?? [])).toEqual([expect.stringMatching(/^calls POST \$\{[^}]*\}\/user\/reset \(leaves over HTTP: no indexed endpoint serves it\)$/)]);
    // It used to say that it touches a table nobody could find.
    expect(w.steps.some((s) => s.notice)).toBe(false);
    const files = filesFidelity(ctx).files, tasks = files.flatMap((f) => f.tasks.filter((t) => t.kind === "no_reach").map((t) => ({ file: f.file, places: t.places.map((p) => p.node) })));
    expect(tasks).toEqual(CLEARS.has(l) ? [] : [{ file: expect.any(String) as string, places: [logout] }]);
    const out = walk(ctx, { from: logout, budget_tokens: null }) as unknown as { steps: Array<{ answers?: string[] }> };
    expect(out.steps.flatMap((s) => s.answers ?? [])).toEqual(CLEARS.has(l) ? [expect.stringMatching(/^clears the cookie auth_token \(L\d+\) and answers whoever called$/)] : []);
    // The index followed it whole: the agent can say that it ends there. Not of the other one.
    const file = String(ctx.node.get(logout)!.attributes["evidence"]).replace(/#L\d+$/, "");
    expect(endpointThatEnds(ctx, file, logout)).toBe(logout);
    expect(endpointThatEnds(ctx, file, `POST ${logout.split(":").slice(2).join(":")}`)).toBe(logout);
    expect(endpointThatEnds(ctx, file, restore)).toBeNull();
    expect(endpointThatEnds(ctx, "repo-x:other.ts", logout)).toBeNull();
  }, 30_000);

  it("saying that it ends there leaves out that gap, and no other of the endpoint", async () => {
    const root = join(reg, "py"), before = filesFidelity(await loadContext(root)).files.find((f) => f.tasks.some((t) => t.kind === "no_reach"))!;
    const logout = endpointsOf(await loadContext(root)).find((e) => e.endsWith("logout"))!;
    await edit(await readRegistry(reg), { type: "exclude", brain: "py", file: before.file, items: [{ gap: "no_reach", about: logout }], why: "It only says goodbye" });
    const after = filesFidelity(await loadContext(root)).files.find((f) => f.file === before.file)!;
    expect(after.tasks.some((t) => t.kind === "no_reach")).toBe(false);
    expect(after.tasks.filter((t) => t.kind !== "no_reach")).toEqual(before.tasks.filter((t) => t.kind !== "no_reach"));
    expect(after.excluded).toEqual([expect.objectContaining({ kind: "no_reach", node: logout, why: "It only says goodbye" })]);
    expect(await readFile(join(root, "excluded.yaml"), "utf8")).toContain("It only says goodbye");
  }, 30_000);

  it("clearing the cookie does not cover a walk that was cut: something on the way is still unknown", async () => {
    const file = join(dir, "repos/ts/src/main.ts"), code = await readFile(file, "utf8");
    await writeFile(file, code.replace('res.clearCookie("auth_token");', 'res.clearCookie("auth_token");\n  const audit: any = _req.app.get("audit");\n  audit.save("logout");'));
    expect((await execute(["brains", "apply", "ts", "--root", reg], {}, dir)).code).toBe(0);
    const ctx = await loadContext(join(reg, "ts")), logout = endpointsOf(ctx).find((e) => e.endsWith("logout"))!;
    expect(filesFidelity(ctx).files.flatMap((f) => f.tasks.filter((t) => t.kind === "no_reach").flatMap((t) => t.places.map((p) => p.node)))).toEqual([logout]);
  }, 60_000);

  it("the agent says it too, with its reason, and only of what the index followed whole", async () => {
    const root = join(reg, "java"), before = filesFidelity(await loadContext(root)).files.find((f) => f.tasks.some((t) => t.kind === "no_reach"))!;
    const said = [{ ref: before.file, what: "The session.", ends: [{ endpoint: "POST /auth/logout", why: "answers a fixed text, AuthController.java:20" }, { endpoint: "POST /auth/restore", why: "trust me" }] }];
    const result = ["Done.", "```flowbrain-explained", JSON.stringify(said), "```"].join("\n");
    const fake = { id: "fake", name: "Fake", detect: () => ({ installed: true, version: "1" }), models: () => [], build: (o: { prompt: string }) => (asked.push(o.prompt), { command: process.execPath, args: ["-e", `console.log(${JSON.stringify(JSON.stringify(result))})`] }), readLine: (l: string) => ({ steps: [], result: JSON.parse(l) as string }) } as unknown as AgentAdapter;
    const asked: string[] = [], edits: string[] = [];
    const agent = createAgent(() => readRegistry(reg), { providers: [fake], apply: async (e) => { edits.push(JSON.stringify(e)); return edit(await readRegistry(reg), e); }, reindex: async (n) => void (await applyBrain((await readRegistry(reg)).brain(n)!)) });
    const { jobs } = agent.enqueueRun({ type: "fidelity", files: [{ brain: "java", file: before.file, score: before.score, tasks: before.tasks.filter((t) => t.kind === "no_reach").map((t) => ({ signal: t.signal, what: t.what, lines: [], kind: t.kind })) }] });
    for (let i = 0; i < 400 && !["finished", "failure"].includes(agent.list().find((j) => j.id === jobs[0]!.id)!.status); i++) await new Promise((r) => setTimeout(r, 50));
    const t = agent.list().find((j) => j.id === jobs[0]!.id)!;
    expect(asked[0]).toContain('"ends": [{"endpoint": "POST /x", "why": "..."}]');
    expect(edits).toHaveLength(1);
    expect(t.outcomes).toEqual([expect.objectContaining({ resolved: true })]);
    expect(filesFidelity(await loadContext(root)).files.find((f) => f.file === before.file)!.excluded).toEqual([expect.objectContaining({ kind: "no_reach", why: "answers a fixed text, AuthController.java:20" })]);
  }, 60_000);
});
