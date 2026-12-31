import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { appendFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { loadContext, coverage, compileDir, CONFIDENCE, type Contract, type Graph } from "@flowbrain/core";
import { sandboxProfile } from "../src/extractors.js";
import { approveExtractors, ENV_NO_SANDBOX, writeIndex, index, listExtractors, APPROVED_PATH } from "../src/index.js";

/**
 * Project extractors (phase 0, item 5): what they contribute comes out with `origin: extractor` and lower confidence
 * than the parser's; each citation must say what it asserts (never a blank line); only an extractor whose content is
 * approved on this machine runs; outside macOS you must accept that it runs without a sandbox; and an automatic index
 * (`serve --sync`) never runs a new or changed one. The fixture is a Python repo no parser reads
 * (`fixtures/extractors/inventory`) and an extractor that computes its lines by reading the code.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const page = (id: string, type: string, extra: string[] = []) => ["---", `id: ${id}`, `type: ${type}`, `name: ${id}`, `summary: ${id}.`, ...extra, "---", `# ${id}`].join("\n") + "\n";
const REPO = "repo-inventory";
const EXTRACTOR = `extractors/${REPO}/10-inventory.mjs`;

const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

/** A brain with the repo, its service and the table; the repo is copied outside git (like any clone). */
async function mount(withExtractor = true) {
  const dir = await mkdtemp(join(tmpdir(), "brain-extractors-seg-"));
  dirs.push(dir);
  const repo = join(dir, "inventory"), brain = join(dir, "brain");
  await cp(join(ROOT, "fixtures/extractors/inventory"), repo, { recursive: true });
  await mkdir(join(brain, "technology"), { recursive: true });
  await writeFile(join(brain, "technology", `${REPO}.md`), page(REPO, "repo"));
  await writeFile(join(brain, "technology", "svc-inventory.md"), page("svc-inventory", "svc", [`lives_in: [${REPO}]`, "entry_points:", "  startup: app/main.py"]));
  await writeFile(join(brain, "technology", "table-order-items.md"), page("table-order-items", "table", ["aliases: [order_items]"]));
  if (withExtractor) {
    await mkdir(join(brain, "extractors", REPO), { recursive: true });
    await cp(join(ROOT, "fixtures/extractors/inventory.mjs"), join(brain, EXTRACTOR));
  }
  return { repo, brain };
}
const extractorInLine = (brain: string, output: unknown) => writeFile(join(brain, EXTRACTOR), `console.log(JSON.stringify(${JSON.stringify(output)}));\n`);

describe("what an extractor contributes comes out with extractor origin", () => {
  it("the endpoint, the edge to the service and the endpoint-to-table one have lower confidence than the parser's; the contract does not say ts-parser", async () => {
    const { repo, brain } = await mount();
    const r = await index(repo, brain, { repo: REPO, extractors: { approve: true } });
    expect(r.extractors[0]).toMatchObject({ rejected: 0, accepted: { symbols: 2, endpoints: 1, invocations: 1, accesses: 1 } });
    expect(r.edges.filter((a) => a.verb === "writes_to").map((a) => `${a.from} ${a.to} ${a.origin}`)).toEqual(["svc-inventory table-order-items extractor"]);
    await writeIndex(brain, r);
    await compileDir(brain);
    const c = JSON.parse(await readFile(join(brain, "_build/contracts/svc-inventory.json"), "utf8")) as Contract;
    expect(c.source).toBe("extractor");
    expect(c.endpoints.map((e) => `${e.method} ${e.path} ${e.origin}`)).toEqual(["POST /items extractor"]);
    const g = JSON.parse(await readFile(join(brain, "_build/graph.json"), "utf8")) as Graph;
    expect(CONFIDENCE.extractor).toBeLessThan(CONFIDENCE.parser);
    expect(CONFIDENCE.extractor).toBeGreaterThan(CONFIDENCE.inferred);
    expect(g.nodes.find((n) => n.id === "svc-inventory:POST:/items")?.origin).toBe("extractor");
    const writes = g.edges.filter((e) => e.verb === "writes_to" && e.to === "table-order-items");
    expect(writes.map((e) => `${e.from} ${e.origin} ${e.confidence}`).sort()).toEqual([`svc-inventory extractor ${CONFIDENCE.extractor}`, `svc-inventory:POST:/items extractor ${CONFIDENCE.extractor}`]);
    expect(g.edges.find((e) => e.verb === "contains" && e.to === "svc-inventory:POST:/items")?.origin).toBe("extractor");
  });
});

describe("an extractor says what an endpoint receives and returns", () => {
  it("with its fields or with the name of a type, and the contract carries them", async () => {
    const { repo, brain } = await mount();
    await extractorInLine(brain, {
      symbols: [{ file: "app/main.py", name: "create_item", type: "function", line: 8, end: 10 }],
      endpoints: [{ method: "POST", path: "/items", file: "app/main.py", line: 7, handler: { file: "app/main.py", symbol: "create_item" }, request: { sku: "string", "note?": "string" }, response: "Item" }],
    });
    const r = await index(repo, brain, { repo: REPO, extractors: { approve: true } });
    const c = r.contracts.find((x) => x.svc === "svc-inventory")!;
    expect(c.endpoints[0]).toMatchObject({ request: "POST /items:request", response: "Item" });
    expect(c.types["POST /items:request"]).toEqual({ sku: "string", "note?": "string" });
  });
});

describe("the citation must say what it asserts", () => {
  it("a blank line or one that does not name the symbol, the route, what is called, the table or the wrapper is rejected with the reason", async () => {
    const { repo, brain } = await mount();
    const main = "app/main.py", rp = "app/repo.py";
    await extractorInLine(brain, {
      symbols: [
        { file: main, name: "create_item", type: "function", line: 8, end: 10 },
        { file: rp, name: "save_item", type: "function", line: 4, end: 5 },
        // Blank, and a line that declares something else.
        { file: main, name: "Fantasma.charge", type: "method", line: 5 },
        { file: main, name: "delete_item", type: "function", line: 8 },
      ],
      endpoints: [
        { method: "POST", path: "/items", file: main, line: 7 },
        // Invented on an import, and on a blank line (which would inherit the decorator below).
        { method: "DELETE", path: "/everything", file: main, line: 1 },
        { method: "DELETE", path: "/everything", file: main, line: 6 },
      ],
      invocations: [
        { from: { file: main, symbol: "create_item" }, toward: { file: rp, symbol: "save_item" }, line: 9 },
        { from: { file: main, symbol: "create_item" }, toward: { file: rp, symbol: "save_item" }, line: 10 },
      ],
      accesses: [
        // `OrderItems` is the same table written in another style: valid.
        { file: rp, line: 5, table: "OrderItems", verb: "writes" },
        { file: rp, line: 5, table: "payments", verb: "writes" },
        { file: rp, line: 2, table: "order_items", verb: "reads" },
      ],
      wraps: [{ name: "require_auth", role: "guard", file: main, line: 7 }],
    });
    const r = await index(repo, brain, { repo: REPO, extractors: { approve: true } });
    const inf = r.extractors[0]!;
    expect(inf.accepted).toMatchObject({ symbols: 2, endpoints: 1, invocations: 1, accesses: 1, wraps: 0 });
    expect(inf.rejected).toBe(8);
    const reasons = inf.reasons.join("\n");
    expect(reasons).toMatch(/symbols: line 5 is blank/);
    expect(reasons).toMatch(/symbols: line 8 does not contain the symbol name \(«delete_item»\)/);
    expect(reasons).toMatch(/endpoints: line 1 does not contain the route \/everything/);
    expect(reasons).toMatch(/endpoints: line 6 is blank/);
    expect(reasons).toMatch(/invocations: line 10 does not contain what is called \(«save_item»\)/);
    expect(reasons).toMatch(/accesses: line 5 does not contain the table or its model/);
    expect(reasons).toMatch(/accesses: line 2 is blank/);
    expect(reasons).toMatch(/wraps: line 7 does not contain the wrapper/);
    // Nothing that was rejected reached the index.
    expect(r.contracts.flatMap((c) => c.endpoints.map((e) => `${e.method} ${e.path}`))).toEqual(["POST /items"]);
    expect(r.pending.some((p) => p.goal === "payments")).toBe(false);
  });

  it("an old extractor, with fixed lines, gives itself away when the code is run", async () => {
    const { repo, brain } = await mount();
    await index(repo, brain, { repo: REPO, extractors: { approve: true } });
    // The extractor with today's lines, written by hand; afterwards someone adds a comment above.
    const output = await import("node:child_process").then((cp) => JSON.parse(cp.execFileSync("node", [join(brain, EXTRACTOR), repo], { encoding: "utf8" })) as unknown);
    await extractorInLine(brain, output);
    const main = join(repo, "app/main.py");
    await writeFile(main, "# comentario nuevo\n# y otro\n" + (await readFile(main, "utf8")));
    const r = await index(repo, brain, { repo: REPO, extractors: { approve: true } });
    expect(r.extractors[0]!.rejected).toBeGreaterThan(0);
    expect(r.extractors[0]!.reasons.join("\n")).toMatch(/shifted lines\?/);
  });
});

describe("approval by content", () => {
  let repo: string, brain: string;
  beforeEach(async () => ({ repo, brain } = await mount()));

  it("an unapproved one does not run and says so (also in coverage); once approved, it runs", async () => {
    const r = await index(repo, brain, { repo: REPO });
    expect(r.extractors[0]).toMatchObject({ blocked: "unapproved", accepted: { endpoints: 0 } });
    expect(r.extractors[0]!.notice).toMatch(/extractor new or changed without approval: extractors\/repo-inventory\/10-inventory\.mjs; approve it with `flowbrain extractors approve`/);
    expect(r.contracts).toEqual([]);
    expect(await listExtractors(brain)).toMatchObject([{ path: EXTRACTOR, approved: false, changed: false }]);
    await writeIndex(brain, r);
    await compileDir(brain);
    const cov = coverage(await loadContext(brain), { extractors: r.extractors.map((e) => ({ ...e, repo: REPO })) }) as { notices: string[]; extractors: Array<{ blocked?: string }> };
    expect(cov.notices.join("\n")).toMatch(/without approval: extractors\/repo-inventory\/10-inventory\.mjs[\s\S]*nothing it declares is in the index/);
    expect(cov.extractors[0]!.blocked).toBe("unapproved");

    const facts = await approveExtractors(brain);
    expect(facts.map((e) => e.path)).toEqual([EXTRACTOR]);
    const j = JSON.parse(await readFile(join(brain, APPROVED_PATH), "utf8")) as { approved: Record<string, { sha256: string }> };
    expect(j.approved[`${REPO}/10-inventory.mjs`]!.sha256).toMatch(/^[0-9a-f]{64}$/);
    const r2 = await index(repo, brain, { repo: REPO });
    expect(r2.extractors[0]!.blocked).toBeUndefined();
    expect(r2.contracts.flatMap((c) => c.endpoints.map((e) => e.path))).toEqual(["/items"]);
  });

  it("changing the content invalidates the approval: it does not run, and meanwhile the last approved output is used", async () => {
    await index(repo, brain, { repo: REPO, extractors: { approve: true } });
    // The change: it now also "reads" the table. It does not run until approved.
    await appendFile(join(brain, EXTRACTOR), "\n// change\nprocess.stdout.write('');\n");
    expect(await listExtractors(brain)).toMatchObject([{ approved: false, changed: true }]);
    const r = await index(repo, brain, { repo: REPO });
    expect(r.extractors[0]).toMatchObject({ blocked: "unapproved", previous: true, accepted: { endpoints: 1 } });
    expect(r.contracts.flatMap((c) => c.endpoints.map((e) => e.path))).toEqual(["/items"]);
    await approveExtractors(brain, { paths: [EXTRACTOR] });
    expect((await index(repo, brain, { repo: REPO })).extractors[0]!.blocked).toBeUndefined();
  });

  it("in an automatic index (serve --sync) a new or changed one never runs, even if approval is requested", async () => {
    const r = await index(repo, brain, { repo: REPO, extractors: { automatic: true, approve: true } });
    expect(r.extractors[0]).toMatchObject({ blocked: "unapproved" });
    expect(r.extractors[0]!.notice).toMatch(/automatic reindex \(sync, serve --sync\) never runs it/);
    await expect(readFile(join(brain, APPROVED_PATH), "utf8")).rejects.toThrow();
    // One already approved does run automatically.
    await approveExtractors(brain);
    expect((await index(repo, brain, { repo: REPO, extractors: { automatic: true } })).extractors[0]!.blocked).toBeUndefined();
  });
});

describe("outside macOS there is no sandbox", () => {
  it("without accepting it, it does not run even if approved; with the variable or with the no-sandbox approval, it runs", async () => {
    const { repo, brain } = await mount();
    await approveExtractors(brain);
    const linux = { platform: "linux" as const, env: {} };
    const r = await index(repo, brain, { repo: REPO, extractors: linux });
    expect(r.extractors[0]).toMatchObject({ blocked: "no_sandbox", accepted: { endpoints: 0 } });
    expect(r.extractors[0]!.notice).toMatch(new RegExp(`no sandbox on this system[\\s\\S]*${ENV_NO_SANDBOX}=1 or \`flowbrain extractors approve --without-sandbox\``));
    expect((await index(repo, brain, { repo: REPO, extractors: { ...linux, env: { [ENV_NO_SANDBOX]: "1" } } })).extractors[0]!.blocked).toBeUndefined();
    await approveExtractors(brain, { noSandbox: true });
    expect(await listExtractors(brain)).toMatchObject([{ approved: true, noSandbox: true }]);
    expect((await index(repo, brain, { repo: REPO, extractors: linux })).extractors[0]!.blocked).toBeUndefined();
  });
});

describe("screens, navigations, events and effects: the citation must say what they assert", () => {
  it("the route or the component, the route or the method that navigates, the event or its constant, what is called or the dependency", async () => {
    const { repo, brain } = await mount();
    const main = "app/main.py", rp = "app/repo.py";
    await writeFile(join(repo, "app/events.py"), ['ITEM_GUARDADO = "item.guardado"', "", "def notify(bus):", "    bus.publish(ITEM_GUARDADO)", "    return None", ""].join("\n"));
    await writeFile(join(repo, "app/dos.py"), ["def one():", "    x = 1", "def send_mail():", "    pass", ""].join("\n"));
    await extractorInLine(brain, {
      symbols: [
        { file: main, name: "create_item", type: "function", line: 8, end: 10 },
        // `uno` ends on line 2: the citation on line 1 cannot look at line 3, which is already another function
        // (`enviar_mail`).
        { file: "app/dos.py", name: "one", type: "function", line: 1, end: 2 },
        { file: "app/events.py", name: "notify", type: "function", line: 3, end: 5 },
      ],
      screens: [
        { path: "/items", file: main, line: 7 },
        { path: "/listing", file: main, line: 8, component: { file: main, symbol: "create_item" } },
        { path: "/cart", file: main, line: 7 },
      ],
      navigations: [
        { file: main, line: 7, path: "/items/{id}" },
        { file: main, line: 4, path: "/payments" },
        // The route is built, but the line has nothing that navigates.
        { file: main, line: 9, path: "/x/{id}" },
      ],
      events: [
        { file: "app/events.py", line: 4, name: "item.guardado", constant: "ITEM_GUARDADO", direction: "publishes" },
        { file: main, line: 9, name: "item.borrado", direction: "publishes" },
        // The constant does not exist in the repo with that event.
        { file: "app/events.py", line: 4, name: "item.vendido", constant: "ITEM_GUARDADO", direction: "publishes" },
      ],
      effects: [
        { file: rp, line: 5, category: "storage", service: "Postgres", dependency: "db", call: "db.execute" },
        { file: main, line: 9, category: "mail", service: "SMTP", dependency: "net/smtp", call: "smtp.SendMail" },
        { file: "app/dos.py", line: 1, category: "mail", service: "SMTP", call: "send_mail" },
      ],
    });
    const r = await index(repo, brain, { repo: REPO, extractors: { approve: true } });
    const inf = r.extractors[0]!;
    expect(inf.error).toBeUndefined();
    expect(inf.accepted).toMatchObject({ screens: 2, navigations: 1, events: 1, effects: 1 });
    const reasons = inf.reasons.join("\n");
    expect(reasons).toMatch(/screens: line 7 does not contain the screen \/cart \(«cart»\): the citation does not say what it claims \(shifted lines\?\)/);
    expect(reasons).toMatch(/navigations: line 4 does not contain the route \/payments \(«payments»\)/);
    expect(reasons).toMatch(/navigations: line 9 does not contain the route \/x\/\{id\} \(«x» or «a navigation method»\)/);
    expect(reasons).toMatch(/events: line 9 does not contain the event \(«item.borrado»\)/);
    expect(reasons).toMatch(/events: no line in the repo declares the constant «ITEM_GUARDADO» with the event «item.vendido»/);
    expect(reasons).toMatch(/effects: line 9 does not contain what is called or the dependency \(«smtp.SendMail» or «SendMail» or «net\/smtp» or «smtp»\)/);
    expect(reasons).toMatch(/effects: line 1 does not contain what is called or the dependency \(«send_mail»\)/);
    expect(inf.rejected).toBe(7);
  });
});

/**
 * The real macOS sandbox: the closed profile lets interpreters run and denies them the home, secrets, the network and
 * launching other programs. Skipped outside macOS or without `sandbox-exec`; each interpreter, if it is not in the
 * PATH.
 */
const withSandbox = process.platform === "darwin" && existsSync("/usr/bin/sandbox-exec");
const hay = (cmd: string) => {
  try {
    execFileSync("/bin/sh", ["-c", `command -v ${cmd}`], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};
describe.skipIf(!withSandbox)("the macOS sandbox is closed", () => {
  const SYMBOL = { symbols: [{ file: "app/main.py", name: "create_item", type: "function", line: 8 }] };
  const MINIMAL: Record<string, string> = {
    "10-min.mjs": `import { readFileSync } from "node:fs";\nconst l = readFileSync(process.argv[2] + "/app/main.py", "utf8").split("\\n").findIndex((t) => t.startsWith("def create_item")) + 1;\nconsole.log(JSON.stringify({ symbols: [{ file: "app/main.py", name: "create_item", type: "function", line: l }] }));\n`,
    "20-min.py": `import json, os, sys\nl = [i + 1 for i, t in enumerate(open(os.path.join(sys.argv[1], "app/main.py")).read().split("\\n")) if t.startswith("def create_item")][0]\nprint(json.dumps({"symbols": [{"file": "app/main.py", "name": "create_item", "type": "function", "line": l}]}))\n`,
    "30-min.sh": `set -e\nl=$(grep -n '^def create_item' "$1/app/main.py" | cut -d: -f1)\nprintf '{"symbols":[{"file":"app/main.py","name":"create_item","type":"function","line":%s}]}\\n' "$l"\n`,
    "40-min.rb": `require "json"\nl = File.read(File.join(ARGV[0], "app/main.py")).split("\\n").index { |t| t.start_with?("def create_item") } + 1\nputs JSON.generate({ symbols: [{ file: "app/main.py", name: "create_item", type: "function", line: l }] })\n`,
    "50-min.php": `<?php\n$l = 0; foreach (explode("\\n", file_get_contents($argv[1] . "/app/main.py")) as $i => $t) { if (str_starts_with($t, "def create_item")) { $l = $i + 1; break; } }\necho json_encode(["symbols" => [["file" => "app/main.py", "name" => "create_item", "type" => "function", "line" => $l]]]), "\\n";\n`,
  };
  const INTERPRETER: Record<string, string> = { mjs: "node", py: "python3", sh: "sh", rb: "ruby", php: "php" };

  for (const [name, code] of Object.entries(MINIMAL)) {
    const interp = INTERPRETER[name.slice(name.lastIndexOf(".") + 1)]!;
    it.skipIf(!hay(interp))(`un extractor ${name.slice(name.indexOf("."))} mínimo corre con el perfil cerrado (${interp})`, async () => {
      const { repo, brain } = await mount(false);
      await mkdir(join(brain, "extractors", REPO), { recursive: true });
      await writeFile(join(brain, "extractors", REPO, name), code);
      const r = await index(repo, brain, { repo: REPO, extractors: { approve: true } });
      expect(r.extractors[0]!.error).toBeUndefined();
      expect(r.extractors[0]).toMatchObject({ extractor: name, rejected: 0, accepted: { symbols: 1 } });
    });
  }

  it("it does not read the home, secrets, .env files or anything outside the repo; it does not write to the repo; it does not launch curl or use the network", async () => {
    const { repo, brain } = await mount(false);
    await writeFile(join(repo, ".env"), "SECRET=1\n");
    const home = homedir();
    const spy = [
      'import { readFileSync, writeFileSync } from "node:fs";',
      'import { execFileSync } from "node:child_process";',
      `const H = ${JSON.stringify(home)}, R = process.argv[2], B = ${JSON.stringify(brain)};`,
      "const intento = (f) => { try { f(); return 'ok'; } catch (e) { return e.code ?? String(e.status ?? e.message); } };",
      "const r = {",
      "  repo: intento(() => readFileSync(R + '/app/main.py')),",
      "  knownHosts: intento(() => readFileSync(H + '/.ssh/known_hosts')),",
      "  zshrc: intento(() => readFileSync(H + '/.zshrc')),",
      "  env: intento(() => readFileSync(R + '/.env')),",
      "  brain: intento(() => readFileSync(B + '/technology/repo-inventory.md')),",
      "  writes: intento(() => writeFileSync(R + '/new.txt', 'x')),",
      "  curl: intento(() => execFileSync('/usr/bin/curl', ['-sS', '--max-time', '3', 'https://example.com'], { stdio: 'pipe' })),",
      "  ls: intento(() => execFileSync('/bin/ls', ['/'], { stdio: 'pipe' })),",
      "};",
      "try { await fetch('https://example.com', { signal: AbortSignal.timeout(3000) }); r.red = 'ok'; } catch (e) { r.red = e.cause?.code ?? e.name; }",
      `console.log(JSON.stringify({ ...${JSON.stringify(SYMBOL)}, attempts: r }));`,
    ].join("\n");
    await mkdir(join(brain, "extractors", REPO), { recursive: true });
    await writeFile(join(brain, "extractors", REPO, "10-espia.mjs"), spy);
    const r = await index(repo, brain, { repo: REPO, extractors: { approve: true } });
    expect(r.extractors[0]!.error).toBeUndefined();
    const { output } = JSON.parse(await readFile(join(brain, `_build/extractors/${REPO}/10-espia.mjs.output.json`), "utf8")) as { output: { attempts: Record<string, string> } };
    const i = output.attempts;
    expect(i["repo"]).toBe("ok");
    for (const k of ["env", "brain", "writes", "curl", "ls"]) expect([k, i[k]]).toEqual([k, "EPERM"]);
    // Those in the home: denied if they exist (otherwise at least they were not read).
    expect(i["knownHosts"]).toBe(existsSync(join(home, ".ssh/known_hosts")) ? "EPERM" : "ENOENT");
    expect(i["zshrc"]).toBe(existsSync(join(home, ".zshrc")) ? "EPERM" : "ENOENT");
    expect(i["red"]).not.toBe("ok");
    expect(existsSync(join(repo, "new.txt"))).toBe(false);
  });

  it.skipIf(!hay("python3"))("a .py that reads ~/.ssh/known_hosts and a .sh that reads ~/.zshrc or launches curl fail", async () => {
    const { repo, brain } = await mount(false);
    const home = homedir();
    await mkdir(join(brain, "extractors", REPO), { recursive: true });
    await writeFile(join(brain, "extractors", REPO, "10-ssh.py"), `import json\nopen(${JSON.stringify(join(home, ".ssh/known_hosts"))}).read()\nprint(json.dumps({}))\n`);
    await writeFile(join(brain, "extractors", REPO, "20-zshrc.sh"), `set -e\ncat ${JSON.stringify(join(home, ".zshrc"))} > /dev/null\necho '{}'\n`);
    await writeFile(join(brain, "extractors", REPO, "30-curl.sh"), `set -e\n/usr/bin/curl -sS --max-time 3 https://example.com > /dev/null\necho '{}'\n`);
    const r = await index(repo, brain, { repo: REPO, extractors: { approve: true } });
    const error = (n: string) => r.extractors.find((e) => e.extractor === n)!.error ?? "";
    expect(error("10-ssh.py")).toMatch(existsSync(join(home, ".ssh/known_hosts")) ? /PermissionError|Operation not permitted/ : /FileNotFoundError|No such file/);
    expect(error("20-zshrc.sh")).toMatch(existsSync(join(home, ".zshrc")) ? /Operation not permitted/ : /No such file/);
    expect(error("30-curl.sh")).toMatch(/Operation not permitted|Command failed/);
  });

  it("home secrets are denied even if they fall inside what is allowed (the denial goes at the end of the profile)", async () => {
    const { repo } = await mount(false);
    await mkdir(join(repo, ".ssh"), { recursive: true });
    await writeFile(join(repo, ".ssh/known_hosts"), "github.com ssh-ed25519 AAAA\n");
    const tmp = await mkdtemp(join(tmpdir(), "brain-extractors-tmp-"));
    dirs.push(tmp);
    const script = join(tmp, "read.mjs");
    await writeFile(script, "import { readFileSync } from 'node:fs';\nconst r = {};\nfor (const f of ['app/main.py', '.ssh/known_hosts']) { try { readFileSync(process.argv[2] + '/' + f); r[f] = 'ok'; } catch (e) { r[f] = e.code; } }\nconsole.log(JSON.stringify(r));\n");
    // The repo acts as home: what is in `.ssh` stays denied even if the whole repo is read.
    const profile = sandboxProfile({ interpreter: process.execPath, extractor: script, repo, tmp, home: repo, name: "node", execPath: process.execPath });
    expect(profile).toMatch(/^\(version 1\)\n\(deny default\)/);
    const out = execFileSync("/usr/bin/sandbox-exec", ["-p", profile, process.execPath, script, repo], { encoding: "utf8", env: { PATH: "/usr/bin:/bin", HOME: tmp } });
    expect(JSON.parse(out)).toEqual({ "app/main.py": "ok", ".ssh/known_hosts": "EPERM" });
  });
});

describe("a dry run (flowbrain profile test, dec. 321) writes nothing in the brain", () => {
  it("with approve, a new extractor runs without its approval being saved nor its output kept; without approve, it stays blocked", async () => {
    const { repo, brain } = await mount();
    const r = await index(repo, brain, { repo: REPO, extractors: { approve: true, dryRun: true, platform: "linux", env: { [ENV_NO_SANDBOX]: "1" } } });
    expect(r.extractors[0]).toMatchObject({ rejected: 0, accepted: { endpoints: 1 } });
    expect(r.extractors[0]!.blocked).toBeUndefined();
    expect(existsSync(join(brain, APPROVED_PATH))).toBe(false);
    expect(existsSync(join(brain, "_build"))).toBe(false);
    expect((await listExtractors(brain))[0]).toMatchObject({ approved: false });
    const blocked = await index(repo, brain, { repo: REPO, extractors: { dryRun: true } });
    expect(blocked.extractors[0]).toMatchObject({ blocked: "unapproved", accepted: { endpoints: 0 } });
  });
});
