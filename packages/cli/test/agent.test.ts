import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readRegistry } from "@flowbrain/core";
import { createAgent, FORBIDDEN_TOOLS, requestHints, eventSteps, requestPermissions } from "../src/agent.js";
import { absoluteRule, claudeCode } from "../src/providers.js";
import { execute } from "../src/main.js";
import { createViewerServer, type ViewerServer } from "../src/viewer-server.js";

/**
 * The requests the viewer sends to Claude Code, with a fake Claude Code: a script that records how it was called,
 * writes a test in the repo and answers like `claude -p --output-format stream-json`. If the request says LENTO, it waits
 * (so it can be cancelled).
 */
let dir: string, reg: string, fake: string, s: ViewerServer;
const w = async (path: string, text: string) => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), text);
};

function httpRequest(method: string, path: string, body?: unknown): Promise<{ status: number; json: Record<string, unknown>; body: string }> {
  const port = (s.server.address() as { port: number }).port;
  const data = body === undefined ? null : JSON.stringify(body);
  return new Promise((ok, wrong) => {
    const req = request({ host: "127.0.0.1", port: port, method: method, path: path, headers: { host: `127.0.0.1:${port}`, "x-flowbrain-token": s.token, ...(data ? { "content-type": "application/json" } : {}) } }, (res) => {
      let t = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => (t += c));
      res.on("end", () => {
        let json: Record<string, unknown> = {};
        try { json = JSON.parse(t) as Record<string, unknown>; } catch { /* html */ }
        ok({ status: res.statusCode ?? 0, json, body: t });
      });
    });
    req.on("error", wrong);
    req.end(data ?? undefined);
  });
}
async function wait(id: string) {
  for (let i = 0; i < 100; i++) {
    const t = ((await httpRequest("GET", "/api/agent")).json["jobs"] as Array<Record<string, unknown>>).find((x) => x["id"] === id)!;
    if (t["status"] !== "queued" && t["status"] !== "running") return t;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("el pedido no terminó");
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-agente-"));
  reg = join(dir, ".flowbrain");
  await w("repos/shop/package.json", '{ "name": "shop", "dependencies": { "express": "4" } }\n');
  await w("repos/shop/src/main.ts", 'import { Router } from "express";\nexport const router = Router();\nrouter.get("/pedidos", (_q, r) => r.end());\n');
  execFileSync("git", ["init", "-q"], { cwd: join(dir, "repos/shop") });
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "add", "."], { cwd: join(dir, "repos/shop") });
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "x"], { cwd: join(dir, "repos/shop") });
  await mkdir(reg, { recursive: true });
  await writeFile(join(reg, "flowbrain.yaml"), "version: 1\nbrains:\n  - name: shop\n    repos: [{ path: ../repos/shop }]\n");
  expect((await execute(["brains", "apply", "--root", reg], {}, dir)).code).toBe(0);
  fake = join(dir, "claude-falso.mjs");
  await writeFile(fake, [
    "#!/usr/bin/env node",
    'import { writeFileSync, appendFileSync, readFileSync } from "node:fs";',
    "const a = process.argv.slice(2);",
    'if (a[0] === "--version") { console.log("9.9.9 (Claude Code)"); process.exit(0); }',
    'if (a[0] === "auth") { console.log(JSON.stringify({ loggedIn: true })); process.exit(0); }',
    'const prompt = readFileSync(0, "utf8");',
    `appendFileSync(${JSON.stringify(join(dir, "llamadas.jsonl"))}, JSON.stringify({ args: a, prompt, cwd: process.cwd(), root: process.env.FLOWBRAIN_ROOT }) + "\\n");`,
    'if (prompt.includes("LENTO")) await new Promise((r) => setTimeout(r, 20000));',
    'writeFileSync("repos/shop/src/main.test.ts", "test(\'lista\', () => {});\\n");',
    'const ev = (o) => console.log(JSON.stringify(o));',
    'ev({ type: "system", subtype: "init" });',
    `ev({ type: "assistant", message: { content: [{ type: "text", text: "Miro cómo testea el repo." }, { type: "tool_use", name: "Read", input: { file_path: process.cwd() + "/repos/shop/package.json" } }] } });`,
    `ev({ type: "assistant", message: { content: [{ type: "tool_use", name: "Write", input: { file_path: process.cwd() + "/repos/shop/src/main.test.ts" } }, { type: "tool_use", name: "Bash", input: { command: "npx vitest run src/main.test.ts" } }] } });`,
    'ev({ type: "result", subtype: "success", is_error: false, result: "Escribí 1 test en src/main.test.ts.", total_cost_usd: 0.05 });',
  ].join("\n"));
  await chmod(fake, 0o755);
  s = createViewerServer(reg, { agent: createAgent(() => readRegistry(reg), { providers: [claudeCode(process.execPath, [fake])] }) });
  await new Promise<void>((ok) => s.server.listen(0, "127.0.0.1", ok));
}, 60_000);
afterAll(async () => {
  await new Promise((ok) => s.server.close(ok));
  await rm(dir, { recursive: true, force: true });
});

describe("the viewer's agent", () => {
  it("the page knows whether there is an agent; a request runs Claude Code with the guide and limited permissions, and says what changed", async () => {
    expect((await httpRequest("GET", "/")).body).toContain('"agent":{"unavailable":null,"providers":[{"id":"claude-code"');
    const r = await httpRequest("POST", "/api/agent", { type: "test", request: "Escribí el test de la regla listar.", label: "1 test: Listar pedidos", brains: ["shop"] });
    expect(r.status).toBe(200);
    const t = await wait(r.json["id"] as string);
    expect(t).toMatchObject({ status: "finished", label: "1 test: Listar pedidos", result: "Escribí 1 test en src/main.test.ts.", costUsd: 0.05 });
    expect(t["steps"]).toEqual(["Miro cómo testea el repo.", "Reads repos/shop/package.json", "Writes repos/shop/src/main.test.ts", "Runs: npx vitest run src/main.test.ts"]);
    expect(t["changes"]).toEqual([{ repo: "repos/shop", files: ["src/main.test.ts"] }]);
    const call = JSON.parse((await readFile(join(dir, "llamadas.jsonl"), "utf8")).trim().split("\n")[0]!) as { args: string[]; prompt: string; cwd: string; root: string };
    // In the project folder, with the tests guide and the request inside.
    expect(await import("node:fs").then((f) => f.realpathSync(call.cwd))).toBe(await import("node:fs").then((f) => f.realpathSync(dir)));
    expect(call.root).toBe(reg);
    // The prompt goes on stdin, not on the command line (Windows caps a .cmd command line at about 8 KB).
    expect(call.args).toContain("-p");
    expect(call.args.join(" ")).not.toContain("Never modify the product code.");
    const prompt = call.prompt;
    expect(prompt).toContain("Never modify the product code.");
    expect(prompt).toContain("Escribí el test de la regla listar.");
    expect(prompt).not.toContain("$ARGUMENTS");
    for (const p of FORBIDDEN_TOOLS) expect(call.args).toContain(p);
    expect(call.args).toContain("Bash(git push:*)");
    expect(call.args).not.toContain("--dangerously-skip-permissions");
    // A "test" request only writes test files of the repo, without acceptEdits, and never its package.json or .git.
    const repo = await import("node:fs").then((f) => f.realpathSync(join(dir, "repos/shop")));
    const repoAbs = (await import("node:path")).resolve(join(dir, "repos/shop"));
    const base = call.args.some((x) => x.includes(repoAbs)) ? repoAbs : repo;
    expect(call.args[call.args.indexOf("--permission-mode") + 1]).toBe("default");
    expect(call.args).toContain(`Write(${absoluteRule(join(base, "**/*.test.*"))})`);
    expect(call.args).toContain(`Edit(${absoluteRule(join(base, "**/__tests__/**"))})`);
    expect(call.args).not.toContain("Edit");
    expect(call.args).not.toContain("Write");
    expect(call.args).toContain("Bash(npx vitest:*)");
    const negated = call.args.slice(call.args.indexOf("--disallowedTools"));
    expect(negated).toContain(`Edit(${absoluteRule(join(base, "**/package.json"))})`);
    expect(negated).toContain(`Write(${absoluteRule(join(base, ".git/**"))})`);
    expect(negated).toContain(`Write(${absoluteRule(join(base, ".github/**"))})`);
  }, 30_000);

  it("a 'test' request limits writing, per repo, to test files; package.json, .git and CI are not edited", () => {
    const p = requestPermissions("test", ["/b"], ["/r/web", "/r/api"]);
    expect(p.write).toEqual(expect.arrayContaining([
      posix.join("/r/web", "**/*.test.*"), posix.join("/r/web", "**/*.spec.*"), posix.join("/r/web", "**/*_test.*"), posix.join("/r/web", "**/test_*.py"),
      posix.join("/r/web", "**/*Test.*"), posix.join("/r/web", "**/*Tests.*"), posix.join("/r/web", "**/test/**"), posix.join("/r/web", "**/tests/**"),
      posix.join("/r/web", "**/__tests__/**"), posix.join("/r/web", "**/spec/**"), posix.join("/r/api", "**/*.test.*"),
    ]));
    expect(p.write!.every((g) => g.startsWith("/r/web/") || g.startsWith("/r/api/"))).toBe(true);
    expect(p.forbidden).toEqual(expect.arrayContaining([posix.join("/r/web", "**/package.json"), posix.join("/r/web", ".git/**"), posix.join("/r/api", ".github/**"), posix.join("/r/api", ".gitlab-ci.yml")]));
    expect(p.commands).toContain("npx vitest");
    expect(p.commands).toContain("flowbrain");
    expect(p.commands).not.toContain("git commit");
    // Without repos it writes nothing (it does not fall back to acceptEdits over the whole folder).
    const empty = requestPermissions("test", ["/b"]);
    expect(empty.write).toEqual([]);
    const args = claudeCode("claude").build({ prompt: "x", cwd: "/p", extraFolders: [], ...empty }).args;
    expect(args[args.indexOf("--permission-mode") + 1]).toBe("default");
    expect(args).not.toContain("Write");
  });

  it("rejects what is not a valid request and cancels one that is running", async () => {
    expect((await httpRequest("POST", "/api/agent", { type: "borrar", request: "x", brains: [] })).status).toBe(400);
    expect((await httpRequest("POST", "/api/agent", { type: "test", request: "  ", brains: [] })).status).toBe(400);
    expect((await httpRequest("POST", "/api/agent", { type: "test", request: "x", brains: ["other"] })).status).toBe(400);
    const r = await httpRequest("POST", "/api/agent", { type: "test", request: "LENTO", brains: [] });
    await new Promise((x) => setTimeout(x, 300));
    expect((await httpRequest("POST", "/api/agent/cancel", { id: r.json["id"] })).json["status"]).toBe("cancelled");
    expect((await wait(r.json["id"] as string))["status"]).toBe("cancelled");
    expect((await httpRequest("POST", "/api/agent/cancel", { id: "no-existe" })).status).toBe(404);
  }, 30_000);

  it("an assign request (Unassigned) runs with limited permissions: only feat and lib pages and drafts, no tests", async () => {
    const r = await httpRequest("POST", "/api/agent", { type: "assign", request: "Assign these 2 files to their feature in FlowBrain.", label: "Asociar 2 archivos", brains: ["shop"] });
    expect(r.status).toBe(200);
    const t = await wait(r.json["id"] as string);
    expect(t).toMatchObject({ type: "assign", label: "Asociar 2 archivos" });
    const lines = (await readFile(join(dir, "llamadas.jsonl"), "utf8")).trim().split("\n");
    const { args, prompt } = JSON.parse(lines[lines.length - 1]!) as { args: string[]; prompt: string };
    expect(prompt).toContain("Assign these 2 files to their feature in FlowBrain.");
    expect(prompt).toContain("This request can only write");
    expect(prompt).not.toContain("$ARGUMENTS");
    // Without acceptEdits: whatever is not allowed is rejected by itself.
    expect(args[args.indexOf("--permission-mode") + 1]).toBe("default");
    const root = (await import("node:path")).resolve(join(reg, "shop"));
    expect(args).toContain(`Edit(${absoluteRule(join(root, "_drafts", "**"))})`);
    expect(args).toContain(`Write(${absoluteRule(join(root, "product", "feat-*.md"))})`);
    expect(args).toContain(`Edit(${absoluteRule(join(root, "technology", "lib-*.md"))})`);
    expect(args).not.toContain("Edit");
    expect(args).not.toContain("Write");
    expect(args).toContain("Bash(flowbrain compile:*)");
    expect(args).not.toContain("Bash(npx vitest:*)");
    expect(args).not.toContain("Bash(flowbrain:*)");
    for (const p of FORBIDDEN_TOOLS) expect(args).toContain(p);
    // The other types keep the usual permissions.
    // Without limited permissions (a standalone request), the usual ones.
    const common = claudeCode("claude").build({ prompt: "x", cwd: "/p", extraFolders: [] }).args;
    expect(common[common.indexOf("--permission-mode") + 1]).toBe("acceptEdits");
    expect(common).toContain("Edit");
  }, 30_000);

  it("the prompt goes on stdin, never on the command line: a long one with line breaks reaches the agent whole", () => {
    const prompt = `${"line\n".repeat(4000)}end`;
    const built = claudeCode("claude").build({ prompt, cwd: "/p", extraFolders: [] });
    expect(built.stdin).toBe(prompt);
    expect(built.args).toContain("-p");
    expect(built.args.some((a) => a.includes("line"))).toBe(false);
  });

  it("without Claude Code it says so, and each request type's guide is the matching one", async () => {
    const without = createAgent(() => readRegistry(reg), { command: join(dir, "no-existe") });
    expect(without.unavailable()).toContain("was not found on this machine");
    expect(() => without.enqueue({ type: "test", request: "x", label: "x", brains: [] })).toThrow("was not found on this machine");
    expect(requestHints("group", "agrupá")).toContain("Every specification goes in a use case");
    expect(requestHints("group", "agrupá")).not.toMatch(/^---/);
    expect(eventSteps({ type: "user" }, "/x")).toEqual([]);
  });
});
