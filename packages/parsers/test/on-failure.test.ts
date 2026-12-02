import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { loadContext, compileDir, coverage, fidelity, READS_ERROR_PATH, whoCalls, walk, traceabilityOf, type Graph } from "@flowbrain/core";
import { writeIndex, emptyExtraction, index, readRepo, errorLanguage, markOnFailureByText, phpParser, errorRanges, tsParser, type Extraction } from "../src/index.js";

/** One synthetic repo per language in `fixtures/on-failure/<language>`: calls of the flow and of the error path. */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FX = (l: string) => join(ROOT, "fixtures/on-failure", l);
const page = (id: string, type: string, extra: string[] = []) => ["---", `id: ${id}`, `type: ${type}`, `name: ${id}`, `summary: ${id}.`, ...extra, "---", `# ${id}`].join("\n") + "\n";
const invocations = (x: Extraction) => x.files.flatMap((a) => (a.invokes ?? []).map((i) => `${a.path}#L${i.line} ${i.from} → ${i.symbol}${i.onFailure ? " (si failure)" : ""}`)).sort();
const ranges = (l: string, file: string) => errorRanges(readFileSync(join(FX(l), file), "utf8"), errorLanguage(file)!);

const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

describe("on_failure: detection by language", () => {
  it("TypeScript: catch, .catch(cb), .then(ok, error) and onError; try and finally are part of the flow", async () => {
    const x = await tsParser.extract(readRepo(FX("ts")));
    expect(invocations(x).filter((s) => s.startsWith("src/payments.ts"))).toEqual([
      "src/payments.ts#L10 PaymentsService.charge → Audit.register",
      "src/payments.ts#L12 PaymentsService.charge → PaymentsRepository.save",
      "src/payments.ts#L14 PaymentsService.charge → PaymentsRepository.revert (si failure)",
      "src/payments.ts#L15 PaymentsService.charge → ErrorsAdapter.adapt (si failure)",
      "src/payments.ts#L17 PaymentsService.charge → Audit.register",
      "src/payments.ts#L22 PaymentsService.notify → Audit.registerFailure (si failure)",
      "src/payments.ts#L22 PaymentsService.notify → PaymentsRepository.save",
      "src/payments.ts#L23 PaymentsService.notify → Audit.register",
      "src/payments.ts#L23 PaymentsService.notify → Audit.registerFailure (si failure)",
      "src/payments.ts#L23 PaymentsService.notify → PaymentsRepository.save",
      "src/payments.ts#L24 PaymentsService.notify → Audit.registerFailure (si failure)",
      "src/payments.ts#L24 PaymentsService.notify → listen",
      "src/payments.ts#L33 charge → PaymentsService.charge",
    ]);
  });

  it("PHP: the catch block, by the tree", async () => {
    expect(invocations(await phpParser.extract(readRepo(FX("php"))))).toEqual([
      "src/Payments.php#L39 Payments.charge → Repository.save",
      "src/Payments.php#L41 Payments.charge → Repository.revert (si failure)",
      "src/Payments.php#L42 Payments.charge → ErrorsAdapter.adapt (si failure)",
    ]);
  });

  it("by text: except (also on the same line), rescue, if err != nil, catch with braces (C#'s when) and onFailure", () => {
    // Python: the `finally` and the `try` are not; `except Exception as e: registrar_falla(e)` on one line is.
    expect(ranges("python", "app/payments.py")).toEqual([[9, 10], [11, 11]]);
    // Ruby: up to the `ensure`.
    expect(ranges("ruby", "app/payments.rb")).toEqual([[5, 6]]);
    // Go: `if err := Guardar(…); err != nil {` — Guardar is part of the flow; the text "if err != nil {" inside a
    // string does not count.
    expect(ranges("go", "internal/payments.go")).toEqual([[5, 7], [10, 11]]);
    expect(ranges("java", "src/main/java/com/shop/Payments.java")).toEqual([[16, 18], [18, 18]]);
    expect(ranges("kotlin", "src/Payments.kt")).toEqual([[6, 8], [13, 14]]);
    // C#: `when (e.Message != "}")` does not cut the block.
    expect(ranges("csharp", "src/Payments.cs")).toEqual([[14, 16]]);
    // TS/JS and PHP are read by their parser; a language without a reader is left to an extractor.
    expect([errorLanguage("a.ts"), errorLanguage("a.php"), errorLanguage("a.ex")]).toEqual([null, null, null]);
  });

  it("core and parsers agree on which languages are read", () => {
    for (const f of ["a.py", "a.rb", "a.go", "a.java", "a.kt", "a.cs", "a.swift", "a.dart", "a.ts", "a.tsx", "a.js", "a.php"]) expect(READS_ERROR_PATH.test(f)).toBe(true);
    for (const f of ["a.ex", "a.rs", "a.lua"]) expect(READS_ERROR_PATH.test(f)).toBe(false);
  });

  it("marks the invocations an extractor brought; what the extractor decided is not touched", () => {
    const x = emptyExtraction("test");
    const inv = (line: number, ifFailure?: boolean) => ({ from: "charge", file: "app/repository.py", symbol: `f${line}`, line, extractor: true as const, ...(ifFailure !== undefined ? { onFailure: ifFailure } : {}) });
    x.files.push({ language: "python", path: "app/payments.py", symbols: [], invokes: [inv(7), inv(9), inv(10, false), inv(11)] });
    markOnFailureByText(readRepo(FX("python")), x);
    expect(x.files[0]!.invokes!.map((i) => `${i.line}${i.onFailure ? " si failure" : ""}${"onFailure" in i ? "" : " ·"}`)).toEqual(["7 ·", "9 si failure", "10 ·", "11 si failure"]);
  });

  it("what the syntactic base read from the tree is not overwritten by text (dec. 284)", () => {
    const x = emptyExtraction("test");
    x.files.push({ language: "python", path: "app/payments.py", symbols: [], invokes: [{ from: "charge", file: "app/repository.py", symbol: "f9", line: 9 }] });
    markOnFailureByText(readRepo(FX("python")), x);
    expect(x.files[0]!.invokes![0]!.onFailure).toBeUndefined();
  });
});

/** Indexes the TS fixture against a brain with `svc-api` and compiles. */
async function brainTs(extractor?: string) {
  const brain = await mkdtemp(join(tmpdir(), "brain-si-failure-"));
  dirs.push(brain);
  await mkdir(join(brain, "technology"), { recursive: true });
  await mkdir(join(brain, "product"), { recursive: true });
  await writeFile(join(brain, "technology", "repo-payments.md"), page("repo-payments", "repo"));
  await writeFile(join(brain, "technology", "svc-api.md"), page("svc-api", "svc", ["lives_in: [repo-payments]", "entry_points:", "  startup: src/app.ts"]));
  await writeFile(join(brain, "product", "feat-payments.md"), page("feat-payments", "feat", ["code: [repo-payments:src]"]));
  if (extractor) {
    await mkdir(join(brain, "extractors", "repo-payments"), { recursive: true });
    await writeFile(join(brain, "extractors", "repo-payments", "errors.mjs"), extractor);
  }
  const r = await index(FX("ts"), brain, { repo: "repo-payments", extractors: { approve: true } });
  await writeIndex(brain, r);
  await compileDir(brain);
  return { brain, r, ctx: await loadContext(brain) };
}

describe("on_failure: from the index to the MCP", () => {
  it("the walk annotates the error path on the step and follows it after the flow, with its steps marked (dec. 265)", async () => {
    const { ctx } = await brainTs();
    const steps = ctx.code!.walker.fromEndpoint("svc-api:POST:/payments").steps;
    // First the flow; then what only runs if something fails, marked `onlyOnFailure` (what it touches also counts).
    expect(steps.map((p) => `${p.level} ${p.symbol}${p.onlyOnFailure ? " (si failure)" : ""}`)).toEqual([
      "0 charge",
      "1 PaymentsService.charge",
      "2 Audit.register",
      "2 PaymentsRepository.save",
      "2 ErrorsAdapter.adapt (si failure)",
      "3 ErrorsAdapter.code (si failure)",
      "2 PaymentsRepository.revert (si failure)",
    ]);
    expect(steps[1]!.onFailure).toEqual([
      { symbol: "PaymentsRepository.revert", file: "repo-payments:src/repository.ts", evidence: "repo-payments:src/payments.ts#L14", role: "error_handling" },
      { symbol: "ErrorsAdapter.adapt", file: "repo-payments:src/errors.ts", evidence: "repo-payments:src/payments.ts#L15", role: "error_handling" },
    ]);
    // The MCP `walk` tool lists it in the step and walks it with `onlyOnFailure`.
    const r = walk(ctx, { from: "POST /payments" }) as unknown as { steps: Array<{ symbol: string; onlyOnFailure?: true; onFailure?: Array<{ calls: string; ev: string; role?: string }> }> };
    expect(r.steps.find((p) => p.symbol === "PaymentsService.charge")!.onFailure).toEqual([
      { calls: "PaymentsRepository.revert", ev: "repo-payments:src/payments.ts#L14", role: "error_handling" },
      { calls: "ErrorsAdapter.adapt", ev: "repo-payments:src/payments.ts#L15", role: "error_handling" },
    ]);
    expect(r.steps.filter((p) => p.onlyOnFailure).map((p) => p.symbol).sort()).toEqual(["ErrorsAdapter.adapt", "ErrorsAdapter.code", "PaymentsRepository.revert"]);
    expect(r.steps.filter((p) => !p.onlyOnFailure).map((p) => p.symbol).join(" ")).not.toMatch(/adaptar|revertir|codigo/);
  });

  it("traceability: the chain follows the error path marked `onFailure`; `onFailure` lists the calls and `usedOnFailure` says who uses the handler", async () => {
    const { ctx } = await brainTs();
    type T = { chain: Array<{ id: string; method?: string; onFailure?: true }>; edges: Array<{ from: string; to: string }>; onFailure?: Array<{ at: string; calls: string; ev: string; role?: string }>; usedOnFailure?: Array<{ handler: string; from: string; ev: string }> };
    const t = traceabilityOf(ctx, { node: "svc-api:POST:/payments" }) as unknown as T;
    expect(t.chain.filter((c) => c.onFailure).map((c) => c.method).sort()).toEqual(["ErrorsAdapter.adapt", "ErrorsAdapter.code", "PaymentsRepository.revert"]);
    expect(t.chain.find((c) => c.method === "PaymentsRepository.save")!.onFailure).toBeUndefined();
    expect(t.edges.some((a) => /revert/.test(a.to))).toBe(true);
    expect(t.onFailure).toEqual([
      { at: "m:repo-payments:src/payments.ts#PaymentsService.charge", calls: "PaymentsRepository.revert", ev: "repo-payments:src/payments.ts#L14", role: "error_handling" },
      { at: "m:repo-payments:src/payments.ts#PaymentsService.charge", calls: "ErrorsAdapter.adapt", ev: "repo-payments:src/payments.ts#L15", role: "error_handling" },
    ]);
    const e = traceabilityOf(ctx, { node: "repo-payments:src/errors.ts" }) as unknown as T;
    expect(e.usedOnFailure).toEqual([{ handler: "ErrorsAdapter.adapt", from: "m:repo-payments:src/payments.ts#PaymentsService.charge", ev: "repo-payments:src/payments.ts#L15" }]);
  });

  it("impact on the handler reaches those who use it (who_calls marks the call `onFailure`)", async () => {
    const { ctx } = await brainTs();
    const q = whoCalls(ctx, { symbol: "ErrorsAdapter.adapt" }) as unknown as { endpoints: string[]; calls: Array<{ who: string; onFailure?: true }> };
    expect(q.calls[0]).toMatchObject({ who: expect.stringContaining("PaymentsService.charge"), onFailure: true });
    expect(q.endpoints).toEqual(["svc-api:POST:/payments"]);
  });

  it("coverage counts the error path and the error handling pieces", async () => {
    const { ctx } = await brainTs();
    const c = coverage(ctx, {}) as unknown as { errorPath: { calls: number; onFailure: number; handlers: string[]; noReader: string[] } };
    expect(c.errorPath.onFailure).toBe(5);
    // `codigo` is only called by the adapter: it is also error handling.
    expect(c.errorPath.handlers).toEqual([
      "repo-payments:src/errors.ts#Audit.registerFailure",
      "repo-payments:src/errors.ts#ErrorsAdapter.adapt",
      "repo-payments:src/errors.ts#ErrorsAdapter.code",
      "repo-payments:src/repository.ts#PaymentsRepository.revert",
    ]);
    expect(c.errorPath.noReader).toEqual([]);
  });

  it("an extractor marks what the parser does not see and returns to the flow what it over-marked", async () => {
    const extractor = `console.log(JSON.stringify({
      invocations: [{ from: { file: "src/payments.ts", symbol: "PaymentsService.charge" }, toward: { file: "src/errors.ts", symbol: "Audit.register" }, line: 10, on_failure: true }],
      remove: [{ type: "on_failure", file: "src/payments.ts", from: "PaymentsService.charge", line: 14 }],
    }));`;
    const { r, ctx, brain } = await brainTs(extractor);
    expect(r.extractors[0]!.accepted).toMatchObject({ invocations: 1, remove: 1 });
    const steps = ctx.code!.walker.fromEndpoint("svc-api:POST:/payments").steps;
    expect(steps.map((p) => p.symbol)).toContain("PaymentsRepository.revert");
    // L10 registrar is now an error path, but L17 (finally) still calls it in the flow: it stays as a step.
    expect(steps.map((p) => p.symbol)).toContain("Audit.register");
    expect(steps[1]!.onFailure!.map((f) => f.symbol)).toEqual(["ErrorsAdapter.adapt"]);
    const files = JSON.parse(await readFile(join(brain, "_build/files/repo-payments.json"), "utf8")) as { files: Array<{ path: string; invokes?: Array<{ line: number; onFailure?: unknown }> }> };
    const inv = files.files.find((a) => a.path === "src/payments.ts")!.invokes!;
    // Only `onFailure: true` remains in the index: the extractor's `false` is not stored.
    expect(inv.filter((i) => i.line === 14).map((i) => i.onFailure)).toEqual([undefined]);
    expect(inv.filter((i) => i.line === 10).map((i) => i.onFailure)).toEqual([true]);
  });

  it("a language without a reader is a fidelity gap with a task until an extractor marks its error path", async () => {
    const repo = await mkdtemp(join(tmpdir(), "repo-ex-"));
    dirs.push(repo);
    await mkdir(join(repo, "lib"), { recursive: true });
    await writeFile(join(repo, "lib", "payments.ex"), ["defmodule Payments do", "  def charge(m) do", "    case Repo.save(m) do", "      {:error, e} -> Errors.adapt(e)", "      ok -> ok", "    end", "  end", "end", ""].join("\n"));
    await writeFile(join(repo, "lib", "repo.ex"), ["defmodule Repo do", "  def save(m), do: m", "end", "defmodule Errors do", "  def adapt(e), do: e", "end", ""].join("\n"));
    const brain = await mkdtemp(join(tmpdir(), "brain-ex-"));
    dirs.push(brain);
    await mkdir(join(brain, "technology"), { recursive: true });
    await writeFile(join(brain, "technology", "repo-ex.md"), page("repo-ex", "repo"));
    const extractor = (ifFailure: string) => `console.log(JSON.stringify({
      symbols: [{ file: "lib/payments.ex", name: "Payments.charge", type: "method", line: 2, end: 7 }, { file: "lib/repo.ex", name: "Repo.save", type: "method", line: 2, end: 2 }, { file: "lib/repo.ex", name: "Errors.adapt", type: "method", line: 5, end: 5 }],
      invocations: [{ from: { file: "lib/payments.ex", symbol: "Payments.charge" }, toward: { file: "lib/repo.ex", symbol: "Repo.save" }, line: 3 },
                     { from: { file: "lib/payments.ex", symbol: "Payments.charge" }, toward: { file: "lib/repo.ex", symbol: "Errors.adapt" }, line: 4${ifFailure} }],
    }));`;
    await mkdir(join(brain, "extractors", "repo-ex"), { recursive: true });
    const run = async (ifFailure: string) => {
      await writeFile(join(brain, "extractors", "repo-ex", "x.mjs"), extractor(ifFailure));
      await writeIndex(brain, await index(repo, brain, { repo: "repo-ex", extractors: { approve: true } }));
      await compileDir(brain);
      return fidelity(await loadContext(brain), { file: "lib/payments.ex" }) as unknown as { signals: Record<string, { ok: number; total: number }>; tasks: Array<{ signal: string; resolves: string }> };
    };
    const without = await run("");
    expect(without.signals["errors"]).toEqual({ ok: 0, total: 2 });
    expect(without.tasks.find((t) => t.signal === "errors")).toMatchObject({ resolves: "agent" });
    const withValue = await run(", on_failure: true");
    expect(withValue.signals["errors"]).toEqual({ ok: 2, total: 2 });
    expect(withValue.tasks.some((t) => t.signal === "errors")).toBe(false);
    const g = JSON.parse(await readFile(join(brain, "_build/graph.json"), "utf8")) as Graph;
    expect(g.nodes.length).toBeGreaterThan(0);
  });
});
