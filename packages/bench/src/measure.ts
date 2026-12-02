import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileDir, lineSymbol, type FileStructure, type Graph } from "@flowbrain/core";
import { writeIndex, index, type IndexResult } from "@flowbrain/parsers";
import { normalizePiece, normalizeRelation, normalizePath, TYPES, type RelationType, type Truth } from "./truth.js";

/** What FlowBrain asserts about a bench stack, per relation type, in the same shape as the truth. */
export type Asserted = Record<RelationType, Set<string>>;

const HTTP = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "ALL"]);
/** A handler written in place is a synthetic symbol `GET /x` (dec. 270): in the truth it is written `(inline:Ln)`. */
const SYNTHETIC = /^[A-Z]+ \//;
const page = (id: string, type: string, extra: string[] = [], name = id) =>
  ["---", `id: ${id}`, `type: ${type}`, `name: ${name}`, `summary: ${name}.`, ...extra, "---", `# ${name}`].join("\n") + "\n";
/** Id of a table page: `audit_log` → `table-audit-log` (ids are slugs); the name stays as in the code. */
export const tableId = (t: string) => `table-${t.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;

/** Builds a temporary brain with the minimal pages (repos, services, tables), as `flowbrain install` would leave it. */
async function buildBrain(dirStack: string, v: Truth, withProfile: boolean): Promise<string> {
  const brain = await mkdtemp(join(tmpdir(), `fb-bench-${v.stack.replace(/\W+/g, "-").toLowerCase()}-`));
  await mkdir(join(brain, "technology"), { recursive: true });
  await mkdir(join(brain, "product"), { recursive: true });
  for (const r of v.repos) {
    await writeFile(join(brain, "technology", `repo-${r.id}.md`), page(`repo-${r.id}`, "repo"));
    await writeFile(join(brain, "technology", `svc-${r.svc}.md`), page(`svc-${r.svc}`, "svc", [`lives_in: [repo-${r.id}]`]));
  }
  for (const t of v.tables) await writeFile(join(brain, "technology", `${tableId(t)}.md`), page(tableId(t), "table", [], t));
  if (withProfile) {
    const profiles = await readdir(join(dirStack, "profiles")).catch(() => [] as string[]);
    if (profiles.length) await mkdir(join(brain, "profiles"), { recursive: true });
    for (const p of profiles) await cp(join(dirStack, "profiles", p), join(brain, "profiles", `repo-${p}`));
  }
  return brain;
}

/** Does the stack bring a project profile (`profiles/<repo>.yaml`)? Then it is also measured with a profile. */
export const hasProfile = async (dirStack: string) => (await readdir(join(dirStack, "profiles")).catch(() => [] as string[])).some((p) => p.endsWith(".yaml"));

export interface Measurement {
  asserted: Asserted;
  /** Compiled temporary brain (for the end-to-end golden); deleted with `clean`. */
  brain: string;
  results: IndexResult[];
  graph: Graph;
  clean: () => Promise<void>;
}

/** Indexes each repo of the stack (in order), compiles and extracts what was asserted. */
export async function measureStack(dirStack: string, v: Truth, options: { withProfile?: boolean; keep?: boolean } = {}): Promise<Measurement> {
  const brain = await buildBrain(dirStack, v, options.withProfile === true);
  const results: IndexResult[] = [];
  for (const r of v.repos) {
    const res = await index(join(dirStack, "repos", r.id), brain, { repo: `repo-${r.id}` });
    await writeIndex(brain, res);
    results.push(res);
  }
  await compileDir(brain);
  const graph = JSON.parse(await readFile(join(brain, "_build/graph.json"), "utf8")) as Graph;
  const asserted = extract(v, results, graph);
  return { asserted, brain, results, graph, clean: () => rm(brain, { recursive: true, force: true }) };
}

/** `svc-api:GET:/users/{id}` → `GET /users/{}`. */
function endpointById(id: string): string | null {
  const m = /^[^:]+:([A-Z]+):(\/.*)$/.exec(id);
  return m ? `${m[1]} ${normalizePath(m[2]!)}` : null;
}

export function extract(v: Truth, results: IndexResult[], graph: Graph): Asserted {
  const out = Object.fromEntries(TYPES.map((t) => [t, new Set<string>()])) as Asserted;
  const add = (t: RelationType, x: string) => out[t].add(normalizeRelation(t, x));
  const repoOf = (repoId: string) => repoId.replace(/^repo-/, "");
  const onlyError = new Set<string>(), normal = new Set<string>();
  const tableById = new Map(v.tables.map((t) => [tableId(t), t]));
  const tableOf = (id: string) => tableById.get(id) ?? id.slice("table-".length);

  for (const r of results) {
    const repo = repoOf(r.repo);
    const structure = new Map<string, FileStructure>(r.files.files.map((a) => [a.path, a as unknown as FileStructure]));
    /**
     * A named local function inside another (`const reload = useCallback(() => …)` in `useLoans`) is a symbol of its
     * own for FlowBrain (`useLoans.reload`); the bench convention counts what is inside from the function that contains
     * it. It is folded into the outer one, and the outer's call to the inner disappears (it is the same one).
     */
    const fold = (file: string, name: string): string => {
      const e = structure.get(file);
      for (let n = name; n.includes("."); ) {
        n = n.slice(0, n.lastIndexOf("."));
        if (e?.symbols.some((x) => x.name === n && x.type === "function")) name = n;
      }
      return name;
    };
    const nameSymbol = (s: { name: string; line: number }) => (SYNTHETIC.test(s.name) ? `(inline:L${s.line})` : s.name);
    /** `repo:file#Symbol` of the method that contains an evidence `repo-x:file#Ln`. */
    const evidenceSymbol = (ev: string): string | null => {
      const m = /^[^:]+:([^#]+)#L(\d+)/.exec(ev);
      if (!m) return null;
      const e = structure.get(m[1]!);
      const s = e ? lineSymbol(e, Number(m[2])) : null;
      return s ? `${repo}:${m[1]}#${nameSymbol({ ...s, name: fold(m[1]!, s.name) })}` : `${repo}:${m[1]}#?L${m[2]}`;
    };
    const structureOf = (file: string) => structure.get(file);
    const ref = (file: string, symbol: string) => {
      const s = structure.get(file)?.symbols.find((x) => x.name === symbol);
      return `${repo}:${file}#${s ? nameSymbol({ ...s, name: fold(file, s.name) }) : fold(file, symbol)}`;
    };

    for (const c of r.contracts) {
      for (const e of c.endpoints) {
        const key = `${e.method} ${normalizePath(e.path)}`;
        add(HTTP.has(e.method) ? "endpoint" : "entry", key);
        const h = evidenceSymbol(e.evidence);
        if (h) add("handler", `${key} -> ${h}`);
        for (const w of e.wraps ?? []) add("wrapper", `${key} -> ${normalizePiece(w.name)}:${w.role}`);
      }
    }
    for (const a of r.files.files) {
      for (const i of a.invokes ?? []) {
        // Instantiating is not calling a method (bench convention): neither `new X()` nor constructors.
        if (/(^|\.)(constructor|__init__|__construct|initialize|new)$/.test(i.symbol)) continue;
        if (/^(clase|class|interfaz|interface|struct|tipo|type|record|enum)$/.test(structureOf(i.file)?.symbols.find((s) => s.name === i.symbol)?.type ?? "")) continue;
        const fromCommit = structure.get(a.path)?.symbols.find((s) => s.name === i.from);
        const d = `${repo}:${a.path}#${fromCommit ? nameSymbol({ ...fromCommit, name: fold(a.path, fromCommit.name) }) : i.from}`;
        const h = ref(i.file, i.symbol);
        if (d === h) continue;
        add("call", `${d} -> ${h}`);
        // `on_failure` is the relation that only happens on the error path: if there is also a call in the normal flow
        // (`item.getSku()` in the catch and `saved.getSku()` afterwards), the relation is not error-only.
        (i.onFailure ? onlyError : normal).add(`${d} -> ${h}`);
      }
    }
    for (const a of r.accesses) {
      if ((a.verb === "reads_from" || a.verb === "writes_to") && a.to.startsWith("table-")) {
        const s = evidenceSymbol(a.evidence);
        if (!s) continue;
        const verb = a.verb === "reads_from" ? "reads" : "writes";
        const table = tableOf(a.to);
        add("access", `${s} ${verb} ${table}`);
        for (const col of a.columns ?? []) add("column", `${s} ${verb} ${table}.${col}`);
      } else if (a.verb === "calls" && a.endpoint) {
        const s = evidenceSymbol(a.evidence);
        const e = endpointById(a.endpoint);
        if (s && e) add("http", `${s} -> ${e}`);
      }
    }
  }
  for (const k of onlyError) if (!normal.has(k)) add("on_failure", k);
  for (const e of graph.edges) {
    if ((e.verb !== "reads_from" && e.verb !== "writes_to") || !e.to.startsWith("table-")) continue;
    const ep = endpointById(e.from);
    if (!ep || !graph.nodes.some((n) => n.id === e.from && n.type === "endpoint")) continue;
    add("endpoint_table", `${ep} ${e.verb === "reads_from" ? "reads" : "writes"} ${tableOf(e.to)}`);
  }
  void v;
  return out;
}
