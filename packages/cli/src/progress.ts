import type { ProgressEvent, Progress } from "@flowbrain/core";
import { L } from "./locale.js";

/**
 * What the progress of a reindex looks like (decision 216). In a terminal: a single line that is rewritten, with a
 * spinner, the stage and the time, redrawn at most every `each` ms. Outside a terminal (CI, pipes, `claude -p`):
 * plain lines without escape codes, only when the brain, the repo or the big stage changes. It goes to stderr: stdout
 * is left for the command's result.
 */

export interface Output {
  write(text: string): unknown;
  isTTY?: boolean;
  columns?: number;
}

export interface Report {
  progress: Progress;
  /** A line that stays (a brain's summary): clears the live line and writes it. */
  line(text: string): void;
  /** Clears the live line and stops animating. It can be called more than once. */
  finish(): void;
  /** Whether each brain's summary is shown as soon as it finishes (instead of all together at the end, on stdout). */
  liveSummary: boolean;
}

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const REMOVE = "\r\x1b[2K";

/** `42.3s`, `2m 05s`. */
export function duration(ms: number): string {
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
}

const nameParser = (p: string): string =>
  ({ "ts-parser": "TypeScript", "php-parser": "PHP", "openapi-parser": "OpenAPI", "esquema-parser": L("schema", "esquema"), "infra-parser": "infra" })[p] ?? p;

function stageText(e: ProgressEvent): string {
  switch (e.stage) {
    case "parse": {
      const p = nameParser(e.parser);
      const pct = Math.min(100, Math.floor(e.fraction * 100));
      return L(`parsing ${p} · ${pct}% of ${e.files} files`, `parseando ${p} · ${pct}% de ${e.files} archivos`);
    }
    case "extractors":
      return L("running extractors", "corriendo extractores");
    case "calls":
      return L("resolving calls", "resolviendo llamadas");
    case "pages":
      return L("creating pages from drafts", "creando páginas desde borradores");
    case "compile":
      return L("compiling", "compilando");
    case "fidelity":
      return L("fidelity and drift", "fidelidad y deriva");
    case "viewer":
      return e.all ? L("viewer for all brains", "visor de todos los cerebros") : L("viewer", "visor");
    default:
      return "";
  }
}

export function createReport(output: Output, options: { tty?: boolean; liveSummary?: boolean; now?: () => number; each?: number; animate?: boolean } = {}): Report {
  const tty = options.tty ?? output.isTTY === true;
  const now = options.now ?? Date.now;
  const each = options.each ?? 100;
  const start = now();
  let brain: { brain: string; n: number; of: number } | null = null;
  let repo: { repo: string; n: number; of: number; pass?: number; passes?: number } | null = null;
  let detail = "";
  let key = "";
  let last = -Infinity;
  let box = 0;
  let live = false;
  let clock: ReturnType<typeof setInterval> | null = null;
  let closed = false;

  const context = () => {
    const parts: string[] = [];
    if (brain) parts.push(brain.of > 1 ? `[${brain.n}/${brain.of}] ${brain.brain}` : brain.brain);
    if (repo) {
      const pass = repo.pass && repo.passes ? L(` pass ${repo.pass}/${repo.passes}`, ` pasada ${repo.pass}/${repo.passes}`) : "";
      const count = repo.of > 1 ? ` ${repo.n}/${repo.of}` : "";
      parts.push(`${repo.repo}${count || pass ? ` (${[count.trim(), pass.trim()].filter(Boolean).join(", ")})` : ""}`);
    }
    return parts.join(" › ");
  };

  const paint = () => {
    if (closed) return;
    last = now();
    const text = `${SPINNER[box++ % SPINNER.length]} ${[context(), detail].filter(Boolean).join(" · ")} · ${duration(last - start)}`;
    const width = Math.max(20, (output.columns || 80) - 1);
    const trimmed = [...text].length > width ? [...text].slice(0, width - 1).join("") + "…" : text;
    output.write(REMOVE + trimmed);
    live = true;
  };
  const remove = () => {
    if (live) output.write(REMOVE);
    live = false;
  };
  const plain = (text: string) => output.write(`${[context(), text].filter(Boolean).join(" · ")}\n`);

  const progress: Progress = (e) => {
    if (closed) return;
    switch (e.stage) {
      case "brain":
        brain = { brain: e.brain, n: e.n, of: e.of };
        repo = null;
        detail = "";
        break;
      case "repo":
        repo = { repo: e.repo, n: e.n, of: e.of, ...(e.pass !== undefined ? { pass: e.pass } : {}), ...(e.passes !== undefined ? { passes: e.passes } : {}) };
        detail = "";
        break;
      case "compile":
      case "fidelity":
      case "viewer":
        // Stages of the whole brain (or of the registry): the repo no longer matters.
        repo = null;
        if (e.stage === "viewer" && e.all) brain = null;
        detail = stageText(e);
        break;
      case "brain_ready":
        if (!tty) plain(L(`done in ${duration(e.ms)}`, `listo en ${duration(e.ms)}`) + (e.failed ? L(`; ${e.failed} repo(s) failed`, `; fallaron ${e.failed} repo(s)`) : ""));
        repo = null;
        detail = "";
        return;
      default:
        detail = stageText(e);
    }
    if (!tty) {
      // Without a terminal: one line per brain, per repo and per big stage; nothing per file.
      if (e.stage === "brain" || e.stage === "repo") plain("");
      else if (e.stage === "compile" || (e.stage === "viewer" && e.all)) plain(detail);
      return;
    }
    const fresh = `${e.stage}:${e.stage === "parse" ? e.parser : ""}`;
    const change = fresh !== key;
    key = fresh;
    if (change || now() - last >= each) paint();
    if (!clock && options.animate !== false) {
      // So the spinner and the time keep going while something long waits on disk; it does not keep the process alive.
      clock = setInterval(() => now() - last >= each && live && paint(), each);
      clock.unref?.();
    }
  };

  return {
    progress: progress,
    liveSummary: tty && options.liveSummary === true,
    line(text) {
      if (tty) remove();
      output.write(text.endsWith("\n") ? text : text + "\n");
    },
    finish() {
      if (clock) clearInterval(clock);
      clock = null;
      if (tty) remove();
      closed = true;
    },
  };
}
