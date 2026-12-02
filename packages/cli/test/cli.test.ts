import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execute, errorMessage } from "../src/main.js";
import { setLocale } from "../src/locale.js";

// So that a preference saved by the person (~/.config/flowbrain) does not change the tests' language.
process.env.FLOWBRAIN_LANG = "en";

const FIXTURE = resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/checkout");
const QUERIES = join(FIXTURE, "expected/queries");

let root: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "brain-cli-"));
  for (const d of ["product", "technology", "_build"]) await cp(join(FIXTURE, d), join(root, d), { recursive: true });
  const r = await execute(["compile", "--root", root]);
  expect(r.code).toBe(0);
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

const golden = (name: string) => readFile(join(QUERIES, `${name}.json`), "utf8");

describe("brain CLI produces the same JSON as the engine", () => {
  const cases: Array<[string, string[]]> = [
    ["trace-checkout", ["trace", "--from", "/checkout"]],
    ["trace-checkout-to-table", ["trace", "--from", "/checkout", "--to", "table-payments"]],
    ["walk-payments-depends-in", ["traverse", "svc-payments", "--verbs", "depends_on", "--direction", "in"]],
    ["find-payments", ["search", "payments"]],
    ["contract-bff", ["contract", "svc-bff"]],
    ["full-payments-budget-300", ["traverse", "svc-payments", "--projection", "full", "--budget", "300"]],
  ];
  for (const [name, args] of cases) {
    it(name, async () => {
      const r = await execute([...args, "--root", root]);
      expect(r.code).toBe(0);
      expect(r.stdout).toBe(await golden(name));
    });
  }

  it("a second compilation writes nothing", async () => {
    const r = await execute(["compile", "--root", root]);
    expect(r.stdout).toContain("0 files written");
  });

  it("query errors come out as JSON with code 2", async () => {
    const r = await execute(["traverse", "svc-nada", "--root", root]);
    expect(r.code).toBe(2);
    expect(JSON.parse(r.stdout)).toEqual({ error: { code: "unknown_node", message: "no such node: svc-nada" } });
  });

  it("unknown command", async () => {
    const r = await execute(["volar", "--root", root]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("unknown command");
  });

  it("unknown command outside a project: 'unknown command' and code 2, not 'no compiled graph'", async () => {
    const empty = await mkdtemp(join(tmpdir(), "brain-cli-vacia-"));
    try {
      const r = await execute(["nonexistent"], {}, empty);
      expect(r.code).toBe(2);
      expect(r.stderr).toContain("unknown command: nonexistent");
      expect(r.stderr).not.toMatch(/graph\.json|ENOENT/);
    } finally {
      await rm(empty, { recursive: true, force: true });
    }
  });

  it("an unexpected error gives the message and code 1; the trace only with FLOWBRAIN_DEBUG=1", async () => {
    // A questions file that does not exist: a Node ENOENT, not a query error.
    const r = await execute(["eval", "no-existe.json", "--root", root]);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/^flowbrain: /);
    expect(r.stderr).toContain("(FLOWBRAIN_DEBUG=1 for details)");
    expect(r.stderr).toContain("no-existe.json");
    expect(r.stderr).not.toMatch(/\n\s+at /);
    const d = await execute(["eval", "no-existe.json", "--root", root], { FLOWBRAIN_DEBUG: "1" });
    expect(d.code).toBe(1);
    // The trace (`err.stack`): it starts with the error type ("Error: ENOENT…"), which does not appear without debugging.
    expect(d.stderr).toMatch(/^flowbrain: Error: ENOENT/);
    expect(r.stderr).not.toContain("Error: ENOENT");
    expect(d.stderr).not.toContain("FLOWBRAIN_DEBUG=1 for details");
    const e = new Error("se rompió");
    expect(errorMessage(e, {})).toBe("flowbrain: se rompió\n(FLOWBRAIN_DEBUG=1 for details)\n");
    expect(errorMessage(e, { FLOWBRAIN_DEBUG: "1" })).toMatch(/^flowbrain: Error: se rompió\n\s+at /);
  });
});

describe("flowbrain verify, draft, note and SessionEnd hook through the CLI", () => {
  const REPOS = resolve(FIXTURE, "../repos");

  it("verify exits with 1 if new dubious ones appear and with 0 on the next run", async () => {
    const dir = await mkdtemp(join(tmpdir(), "brain-cli-verify-"));
    try {
      await cp(join(REPOS, "shop"), join(dir, "shop"), { recursive: true });
      const ok = await execute(["verify", "--root", root, "--clone", `repo-shop=${join(dir, "shop")}`, "--today", "2026-11-16"]);
      expect(ok.code).toBe(0);
      expect(ok.stdout).toMatch(/^verified \d+ edges: 0 doubtful/);
      await rm(join(dir, "shop/apps/payments/src/clients/gateway.ts"));
      const wrong = await execute(["verify", "--root", root, "--repos", dir, "--today", "2026-11-16"]);
      expect(wrong.code).toBe(1);
      expect(wrong.stdout).toContain("svc-payments calls ext-gateway — repo-shop:apps/payments/src/clients/gateway.ts#L8: file does not exist");
      expect((await execute(["verify", "--root", root, "--repos", dir, "--today", "2026-11-16"])).code).toBe(0);
      await cp(join(REPOS, "shop"), join(dir, "shop"), { recursive: true });
      const returned = await execute(["verify", "--root", root, "--repos", dir, "--today", "2026-11-16"]);
      expect(returned.stdout).toContain("2 recovered");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("verify rejects a malformed --clone", async () => {
    const r = await execute(["verify", "--root", root, "--clone", "sin-igual"]);
    expect(r.code).toBe(2);
  });

  it("draft writes in _drafts/ and reports it", async () => {
    const r = await execute(["draft", join(REPOS, "shop"), "--root", root]);
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/^drafts of repo-shop: /);
    expect(r.stdout).toContain("_drafts/repo-shop/PROMPT.md");
  });

  it("note and SessionEnd hook write in _drafts/notes/", async () => {
    const n = await execute(["note", "svc-bff", "el", "handler", "cambió", "--root", root]);
    expect(n).toEqual({ code: 0, stdout: "note added: _drafts/notes/svc-bff.md\n", stderr: "" });
    const t = join(root, "t.jsonl");
    const { writeFile } = await import("node:fs/promises");
    await writeFile(t, JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "flowbrain-note svc-bff: devuelve 202" }] } }) + "\n");
    const h = await execute(["hook", "claude-code", "--root", root], {}, root, async () => JSON.stringify({ hook_event_name: "SessionEnd", session_id: "s1", transcript_path: t }));
    expect(h.code).toBe(0);
    expect(h.stdout).toBe("");
    expect(await readFile(join(root, "_drafts/notes/svc-bff.md"), "utf8")).toBe("# Notes on `svc-bff`\n\n- el handler cambió (manual)\n- devuelve 202 (session s1)\n");
  });

  it("a broken SessionEnd never fails towards Claude Code", async () => {
    const h = await execute(["hook", "claude-code", "--root", root], {}, root, async () => JSON.stringify({ hook_event_name: "SessionEnd", transcript_path: "/no/existe.jsonl" }));
    expect(h.code).toBe(0);
    expect(h.stdout).toBe("");
  });
});

describe("flowbrain gen through the CLI", () => {
  it("prints to stdout and rejects unknown targets", async () => {
    const r = await execute(["gen", "agents", "--root", root, "--repo", "repo-shop"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("This repo is `repo-shop`");
    const wrong = await execute(["gen", "vscode", "--root", root]);
    expect(wrong.code).toBe(2);
    expect(wrong.stdout).toContain("invalid target");
  });

  it("compile writes the viewer", async () => {
    const html = await readFile(join(root, "_build/viewer.html"), "utf8");
    expect(html).toContain("<title>FlowBrain · viewer</title>");
  });
});

describe("CLI language", () => {
  const withoutPreferences = { FLOWBRAIN_COMMAND: "flowbrain" };

  it("English by default, with --lang es in Spanish", async () => {
    try {
      const en = await execute(["help"], withoutPreferences, root);
      expect(en.stdout).toMatch(/^flowbrain <command> \[options\]/);
      expect(en.stdout).toContain("--lang <en|es>");
      expect(en.stdout).toContain("FLOWBRAIN_LANG");
      const es = await execute(["help", "--lang", "es"], withoutPreferences, root);
      expect(es.stdout).toMatch(/^flowbrain <comando> \[opciones\]/);
      expect(es.stdout).toContain("Opciones comunes:");
    } finally {
      setLocale("en");
    }
  });

  it("FLOWBRAIN_LANG=es works, and --lang beats it", async () => {
    try {
      const es = await execute(["volar", "--root", root], { FLOWBRAIN_LANG: "es" }, root);
      expect(es.stderr).toContain("comando desconocido: volar");
      const en = await execute(["volar", "--root", root, "--lang", "en"], { FLOWBRAIN_LANG: "es" }, root);
      expect(en.stderr).toContain("unknown command: volar");
    } finally {
      setLocale("en");
    }
  });
});
