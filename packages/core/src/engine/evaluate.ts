import { cmp } from "../canonical.js";
import { pathBetween, type PathParams } from "./path.js";
import { architecture } from "./structure.js";
import { drift, feature, impactOf, infra, screen, parity, whoCalls, walk, risk } from "./code.js";
import type { Context } from "./context.js";
import { fidelity } from "./fidelity.js";
import { findNode, QueryError, contractOf, walkGraph, trace } from "./tools.js";

/**
 * Evaluation of the queries against questions with a known answer: it measures whether the brain answers well, and whether
 * an improvement adds or breaks something. The expected answers are written by hand by reading the code, not by copying what
 * the tool returns. Each question says which texts must appear in the answer (`expects`) and which must not
 * (`notExpected`): a method name, a table, a line. It is agnostic to the language and the repo.
 */

export interface Question {
  id: string;
  /** The question in natural language, to read the report. */
  question: string;
  tool: string;
  args: Record<string, unknown>;
  expects?: string[];
  notExpected?: string[];
  /** The correct answer is an error (e.g. something that does not exist). */
  error?: boolean;
}

export interface QuestionResult {
  id: string;
  question: string;
  tool: string;
  ok: boolean;
  missing: string[];
  extra: string[];
  error?: string;
}

export interface Evaluation {
  total: number;
  hits: number;
  percentage: number;
  byTool: Record<string, { total: number; hits: number }>;
  /** Fraction of the expected texts that appeared (partial credit). */
  coverage: number;
  failed: QuestionResult[];
  /** Tools with no question at all: what this evaluation does not measure. */
  noQuestions: string[];
}

const TOOLS: Record<string, (ctx: Context, a: never) => unknown> = {
  find_node: findNode,
  walk_graph: walkGraph,
  contract_of: contractOf,
  trace: trace,
  feature: feature,
  walk: walk,
  screen: screen,
  who_calls: whoCalls,
  impact: impactOf,
  infra,
  risk: risk,
  drift: drift,
  parity: parity,
  architecture,
  path: (ctx: Context, a: PathParams) => pathBetween([{ name: null, ctx }], [], a),
  fidelity: fidelity,
};

export function readQuestions(text: string): Question[] {
  const j = JSON.parse(text) as { questions?: unknown } | unknown[];
  const list = Array.isArray(j) ? j : (j as { questions?: unknown }).questions;
  if (!Array.isArray(list)) throw new QueryError("invalid_parameter", "the questions file must be a list or { questions: [...] }");
  const ids = new Set<string>();
  return list.map((p, i) => {
    const q = p as Partial<Question>;
    if (typeof q.id !== "string" || typeof q.tool !== "string" || typeof q.args !== "object" || q.args === null) {
      throw new QueryError("invalid_parameter", `question ${i + 1}: requires id, tool and args`);
    }
    if (!(q.tool in TOOLS)) throw new QueryError("invalid_parameter", `question ${q.id}: unknown tool ${q.tool}`);
    if (ids.has(q.id)) throw new QueryError("invalid_parameter", `duplicate question: ${q.id}`);
    ids.add(q.id);
    return { question: q.id, expects: [], notExpected: [], ...q } as Question;
  });
}

export function evaluate(ctx: Context, questions: Question[]): Evaluation {
  const results: QuestionResult[] = [];
  let expected = 0, found = 0;
  for (const p of questions) {
    const wait = p.expects ?? [], notExpected = p.notExpected ?? [];
    let text = "", error: string | undefined;
    try {
      // No budget: it evaluates what the tool knows, not how much fits.
      text = JSON.stringify(TOOLS[p.tool]!(ctx, { budget_tokens: null, ...p.args } as never));
    } catch (e) {
      if (!(e instanceof QueryError)) throw e;
      error = e.message;
    }
    const missing = error ? wait : wait.filter((s) => !text.includes(JSON.stringify(s).slice(1, -1)));
    const extra = notExpected.filter((s) => text.includes(JSON.stringify(s).slice(1, -1)));
    expected += wait.length;
    found += wait.length - missing.length;
    const ok = p.error ? error !== undefined : error === undefined && !missing.length && !extra.length;
    results.push({ id: p.id, question: p.question, tool: p.tool, ok, missing: missing, extra: extra, ...(error && !p.error ? { error } : {}) });
  }
  const byTool: Record<string, { total: number; hits: number }> = {};
  for (const r of results) {
    const h = (byTool[r.tool] ??= { total: 0, hits: 0 });
    h.total++;
    if (r.ok) h.hits++;
  }
  const hits = results.filter((r) => r.ok).length;
  return {
    total: results.length,
    hits: hits,
    percentage: results.length ? Math.round((hits / results.length) * 1000) / 10 : 0,
    byTool: Object.fromEntries(Object.entries(byTool).sort((a, b) => cmp(a[0], b[0]))),
    coverage: expected ? Math.round((found / expected) * 1000) / 10 : 100,
    failed: results.filter((r) => !r.ok),
    noQuestions: Object.keys(TOOLS).filter((h) => !byTool[h]).sort(cmp),
  };
}
