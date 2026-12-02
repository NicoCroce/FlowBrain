import { cp, mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile, compileDir, CompileError, formatError, readInputs, type Inputs } from "../src/index.js";

const FIXTURE = resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/checkout");
const EXPECTED = join(FIXTURE, "expected");
const UPDATE = process.env.UPDATE_GOLDEN === "1";

let entries: Inputs;
beforeAll(async () => {
  entries = await readInputs(FIXTURE);
});

/** Compares against a golden. With UPDATE_GOLDEN=1 it rewrites it (never graph.json: it is the hand-made oracle). */
async function golden(rel: string, current: string) {
  const path = join(EXPECTED, rel);
  if (UPDATE && rel !== "graph.json") {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, current, "utf8");
  }
  expect(current).toBe(await readFile(path, "utf8"));
}

function withPage(base: Inputs, path: string, change: (s: string) => string): Inputs {
  let touched = false;
  const pages = base.pages.map((p) => {
    if (p.path !== path) return p;
    touched = true;
    return { path: path, content: change(p.content) };
  });
  if (!touched) pages.push({ path: path, content: change("") });
  return { ...base, pages: pages };
}

function errorsOf(e: Inputs): string[] {
  try {
    compile(e);
  } catch (err) {
    if (err instanceof CompileError) return err.errors.map(formatError);
    throw err;
  }
  throw new Error("se esperaba CompileError");
}

describe("compile(fixtures/checkout)", () => {
  it("graph.json matches the hand-written oracle byte for byte", async () => {
    const s = compile(entries);
    expect(s.generated["_build/graph.json"]).toBe(await readFile(join(EXPECTED, "graph.json"), "utf8"));
  });

  it("backlinks.json, INDEX.md and map.mmd match their golden files", async () => {
    const s = compile(entries);
    await golden("backlinks.json", s.generated["_build/backlinks.json"]!);
    await golden("INDEX.md", s.generated["INDEX.md"]!);
    await golden("map.mmd", s.generated["_build/map.mmd"]!);
  });

  it("pages with injected backlinks match their golden files", async () => {
    const s = compile(entries);
    for (const [path, content] of Object.entries(s.pages)) await golden(join("pages", path), content);
  });

  it("it is idempotent: recompiling the already injected pages changes nothing", () => {
    const a = compile(entries);
    const second: Inputs = { ...entries, pages: Object.entries(a.pages).map(([path, content]) => ({ path: path, content: content })) };
    const b = compile(second);
    expect(b.generated).toEqual(a.generated);
    expect(b.pages).toEqual(a.pages);
  });

  it("it does not depend on the order of the inputs", () => {
    const a = compile(entries);
    const b = compile({
      pages: [...entries.pages].reverse(),
      contracts: [...entries.contracts].reverse(),
      files: [...entries.files].reverse(),
      extractions: [...(entries.extractions ?? [])].reverse(),
    });
    expect(b.generated).toEqual(a.generated);
  });

  it("10 consecutive compilations give the same output", () => {
    const base = JSON.stringify(compile(entries).generated);
    for (let i = 0; i < 10; i++) expect(JSON.stringify(compile(entries).generated)).toBe(base);
  });
});

describe("compileDir", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "brain-compile-"));
    for (const d of ["product", "technology", "_build"]) await cp(join(FIXTURE, d), join(dir, d), { recursive: true });
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("the second run writes no file", async () => {
    const first = await compileDir(dir);
    expect(first.written).toContain("_build/graph.json");
    expect(first.written).toContain("technology/svc-payments.md");
    const second = await compileDir(dir);
    expect(second.written).toEqual([]);
  });
});

describe("loud errors with file and line", () => {
  const BFF = "technology/svc-bff.md";

  it("unknown verb", () => {
    const e = withPage(entries, BFF, (s) => s.replace("verb: calls, target: svc-payments", "verb: invoca_a, target: svc-payments"));
    expect(errorsOf(e)).toEqual([`${BFF}:18: unknown verb: "invoca_a"`]);
  });

  it("nonexistent target", () => {
    const e = withPage(entries, BFF, (s) => s.replace("target: svc-payments", "target: svc-charges"));
    expect(errorsOf(e)).toEqual([`${BFF}:18: nonexistent target: svc-charges`]);
  });

  it("type pair not allowed by the verb", () => {
    const e = withPage(entries, BFF, (s) => s.replace("verb: implements, target: feat-checkout", "verb: implements, target: table-payments"));
    expect(errorsOf(e)).toEqual([`${BFF}:19: implements does not allow svc → table`]);
  });

  it("verb reserved to the compiler", () => {
    const e = withPage(entries, BFF, (s) => s.replace("verb: implements, target: feat-checkout", "verb: exposes, target: svc-bff:contract"));
    expect(errorsOf(e)).toEqual([`${BFF}:19: exposes is generated by the compiler; it is not written in pages`]);
  });

  it("endpoint not in the contract", () => {
    const e = withPage(entries, BFF, (s) => s.replace('endpoint: "POST /payments"', 'endpoint: "GET /payments"'));
    expect(errorsOf(e)).toEqual([`${BFF}:18: endpoint not in the contract of svc-payments: GET /payments`]);
  });

  it("evidence with an absolute path or a nonexistent repo", () => {
    const abs = withPage(entries, BFF, (s) => s.replace("repo-shop:apps/bff/src/clients", "repo-shop:/apps/bff/src/clients"));
    expect(errorsOf(abs)[0]).toMatch(/svc-bff\.md:18: relations\[0\]: evidence with invalid format/);
    const repo = withPage(entries, BFF, (s) => s.replace("repo-shop:apps/bff/src/clients", "repo-other:apps/bff/src/clients"));
    expect(errorsOf(repo)).toEqual([`${BFF}:18: relations[0]: the evidence cites a nonexistent repo: repo-other`]);
  });

  it("parser edge without evidence", () => {
    const e = withPage(entries, BFF, (s) => s.replace(', evidence: "repo-shop:apps/bff/src/clients/payments.ts#L11"', ""));
    expect(errorsOf(e)).toEqual([`${BFF}:18: an edge with origin parser requires evidence`]);
  });

  it("unknown field and invalid enum", () => {
    const e = withPage(entries, BFF, (s) => s.replace("status: active", "status: activo\ncolor: azul"));
    expect(errorsOf(e)).toEqual([
      `${BFF}:7: status: invalid value "activo"; expected one of: active, dubious, deprecated`,
      `${BFF}:8: unknown field: color`,
    ]);
  });

  it("id that does not match the file, and duplicate id", () => {
    const wrong = withPage(entries, "technology/svc-otro.md", () =>
      "---\nid: svc-bff\ntype: svc\nname: Otro\nsummary: Duplicado.\n---\n",
    );
    expect(errorsOf(wrong)).toEqual([
      `technology/svc-otro.md:2: duplicate id: svc-bff`,
      `technology/svc-otro.md:2: id "svc-bff" does not match the file name`,
    ]);
  });

  it("lives_in inside relations", () => {
    const e = withPage(entries, BFF, (s) => s.replace("verb: implements, target: feat-checkout", "verb: lives_in, target: repo-shop"));
    expect(errorsOf(e)).toEqual([`${BFF}:19: lives_in is written as a top-level field, not in relations`]);
  });

  it("invalid YAML", () => {
    const e = withPage(entries, BFF, (s) => s.replace("name: BFF de la tienda", "name: [sin cerrar"));
    expect(errorsOf(e).some((m) => /^technology\/svc-bff\.md:\d+: invalid YAML/.test(m))).toBe(true);
  });
});

describe("compile: index entries that cannot be trusted", () => {
  it("a truncated extraction is a CompileError with its path, not a graph with fewer edges (C-A7c)", () => {
    const ext = entries.extractions!.find((f) => f.path === "_build/extraction/repo-shop.json")!;
    const e: Inputs = { ...entries, extractions: entries.extractions!.map((f) => (f === ext ? { ...f, content: f.content.slice(0, Math.floor(f.content.length / 2)) } : f)) };
    const errors = errorsOf(e);
    expect(errors.some((m) => m.startsWith("_build/extraction/repo-shop.json: invalid JSON"))).toBe(true);
  });

  it("a `code` that points to a folder without indexed files does not create `implements` (C-M10)", () => {
    const feat = (id: string, code: string) => `---\nid: ${id}\ntype: feat\nname: ${id}\nsummary: Prueba.\ncode: ["${code}"]\n---\n# ${id}\n`;
    const e = withPage(withPage(entries, "product/feat-fantasma.md", () => feat("feat-fantasma", "repo-shop:apps/no-existe")), "product/feat-real.md", () => feat("feat-real", "repo-shop:apps/bff/src"));
    const g = compile(e).graph;
    const implementsOf = (f: string) => g.edges.filter((x) => x.verb === "implements" && x.to === f);
    expect(implementsOf("feat-fantasma")).toEqual([]);
    expect(implementsOf("feat-real").map((x) => x.from)).toContain("svc-bff");
    // Without an index for that repo it cannot be known: the edge is kept.
    const withoutIndex = compile({ ...e, files: [], extractions: [] }).graph;
    expect(withoutIndex.edges.some((x) => x.verb === "implements" && x.to === "feat-fantasma")).toBe(true);
  });
});
