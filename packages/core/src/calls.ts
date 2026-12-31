import { parseLegacyYaml } from "./legacy-yaml.js";
import { normalizePath } from "./schema.js";

/**
 * Declared calls: what the code does not say with types and someone (a person or a model) resolved by reading it.
 * They live in `calls.yaml`, at the brain root, and are added to each repo's index when indexing: they survive reindexing.
 *
 * ```yaml
 * calls:
 *   - from: "repo-x:src/Controller/OrderController.php#OrderController.create"
 *     line: 42                        # line of the call, inside the calling method
 *     toward: "repo-x:src/Service/Invoicer.php#Invoicer.issue"
 *     origin: model                   # or person
 *     note: "the container registers 'invoicer' as App\\Service\\Invoicer (services.yaml#L12)"
 *
 * http:                               # outgoing HTTP calls the parser did not see or could not route
 *   - from: "repo-web:src/awards/api.ts#awardsApi.status"
 *     line: 30
 *     method: GET
 *     path: "/awards/status"
 *     base: "API_URL"                 # optional: variable or host the URL comes from
 *     origin: model
 *     note: "request() builds the URL from a route table (routes.ts#L4)"
 *
 * libraries:                          # calls that go to a library, not to code of the project (dec. 376)
 *   - from: "repo-x:src/utils/cookie.ts#setAuthCookie"
 *     call: "res.cookie"              # as the code writes it: every one of that method counts, wherever its line is
 *     library: "express"              # optional
 *     origin: person
 * ```
 */
export const CALLS_FILE = "calls.yaml";

/** A declared outgoing HTTP call: the parser did not see it, or saw it without being able to determine its path. */
export interface DeclaredHttp {
  from: string;
  line: number;
  method: string;
  path: string;
  base?: string;
  origin?: string;
  note?: string;
}

export interface DeclaredCall {
  from: string;
  toward: string;
  line: number;
  origin?: string;
  note?: string;
}

/** A call that goes to a library: it is not a gap, there is no code of the project to follow. */
export interface DeclaredLibrary {
  from: string;
  call: string;
  library?: string;
  origin?: string;
  note?: string;
}

interface IndexedFile {
  path: string;
  symbols: Array<{ name: string; line: number; end?: number | undefined }>;
  invokes?: Array<{ from: string; file: string; symbol: string; line: number; via?: string | undefined; dispatch?: { by: string } | undefined }> | undefined;
  unresolved?: Array<{ from: string; line: number; call: string }> | undefined;
  library?: Array<{ from: string; line: number; call: string; library?: string | undefined }> | undefined;
}

const parts = (k: string) => {
  const i = k.indexOf(":"), j = k.lastIndexOf("#");
  return i < 0 || j < i ? null : { repo: k.slice(0, i), path: k.slice(i + 1, j), symbol: k.slice(j + 1) };
};

/** Reads `calls.yaml`. Returns the well-formed calls and why each of the others was discarded. */
export function readDeclaredCalls(text: string): { calls: DeclaredCall[]; http: DeclaredHttp[]; libraries: DeclaredLibrary[]; rejected: string[] } {
  const calls: DeclaredCall[] = [], http: DeclaredHttp[] = [], libraries: DeclaredLibrary[] = [], rejected: string[] = [];
  let doc: unknown;
  try {
    doc = parseLegacyYaml(text);
  } catch (e) {
    return { calls: calls, http, libraries, rejected: [`${CALLS_FILE}: invalid YAML (${(e as Error).message.split("\n")[0]})`] };
  }
  const textOrUndefined = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  const listHttp = (doc as { http?: unknown } | null)?.http;
  (Array.isArray(listHttp) ? listHttp : []).forEach((x: Record<string, unknown>, i) => {
    const from = textOrUndefined(x?.["from"]), method = textOrUndefined(x?.["method"]), path = textOrUndefined(x?.["path"]), base = textOrUndefined(x["base"]), origin = textOrUndefined(x["origin"]), note = textOrUndefined(x["note"]);
    if (from && parts(from) && method && path?.startsWith("/") && Number.isInteger(x["line"])) {
      // The same form as endpoints (`/x/:id/?q=1` → `/x/{id}`): no query or fragment, normalized.
      http.push({ from: from, line: x["line"] as number, method: method.toUpperCase(), path: normalizePath(path.replace(/[?#].*$/, "")), ...(base ? { base } : {}), ...(origin ? { origin: origin } : {}), ...(note ? { note: note } : {}) });
    } else rejected.push(`http ${i + 1}: missing \`from\` (repo:path#Symbol), \`line\`, \`method\` or \`path\` (starting with /)`);
  });
  const listLibraries = (doc as { libraries?: unknown } | null)?.libraries;
  (Array.isArray(listLibraries) ? listLibraries : []).forEach((x: Record<string, unknown>, i) => {
    const from = textOrUndefined(x?.["from"]), call = textOrUndefined(x?.["call"]), library = textOrUndefined(x?.["library"]), origin = textOrUndefined(x?.["origin"]), note = textOrUndefined(x?.["note"]);
    if (from && parts(from) && call) libraries.push({ from, call, ...(library ? { library } : {}), ...(origin ? { origin } : {}), ...(note ? { note } : {}) });
    else rejected.push(`library ${i + 1}: missing \`from\` (repo:path#Symbol) or \`call\``);
  });
  const list = (doc as { calls?: unknown } | null)?.calls;
  if (!Array.isArray(list)) return { calls: calls, http, libraries, rejected: rejected };
  list.forEach((x: Record<string, unknown>, i) => {
    if (typeof x?.["from"] === "string" && typeof x["toward"] === "string" && Number.isInteger(x["line"]) && parts(x["from"]) && parts(x["toward"])) {
      calls.push({ from: x["from"], toward: x["toward"], line: x["line"] as number, ...(typeof x["origin"] === "string" ? { origin: x["origin"] } : {}), ...(typeof x["note"] === "string" ? { note: x["note"] } : {}) });
    } else rejected.push(`call ${i + 1}: missing \`from\` and \`toward\` (repo:path#Symbol) or \`line\``);
  });
  return { calls: calls, http, libraries, rejected: rejected };
}

/** Takes the calls declared as a library's out of the unresolved ones of `repo`. One that matches none is returned with the reason. */
export function applyDeclaredLibraries(files: IndexedFile[], repo: string, declared: DeclaredLibrary[]): { rejected: string[] } {
  const byPath = new Map(files.map((a) => [a.path, a])), rejected: string[] = [];
  for (const d of declared) {
    const de = parts(d.from)!, f = byPath.get(de.path);
    if (de.repo !== repo) continue;
    const mine = (x: { from: string; call: string }) => x.from === de.symbol && x.call === d.call, hits = (f?.unresolved ?? []).filter(mine);
    if (!f || !hits.length) { rejected.push(`${d.from}: it has no unresolved call to ${d.call}`); continue; }
    (f.library ??= []).push(...hits.map((x) => ({ from: x.from, line: x.line, call: x.call, ...(d.library ? { library: d.library } : {}) })));
    f.library.sort((a, b) => a.line - b.line);
    f.unresolved = f.unresolved!.filter((x) => !mine(x));
    if (!f.unresolved.length) delete f.unresolved;
  }
  return { rejected };
}

/** The declared HTTP calls of `repo` that can be checked: the symbol exists and the line falls inside it. */
export function declaredHttpOf(files: IndexedFile[], repo: string, declared: DeclaredHttp[]): { valid: Array<DeclaredHttp & { file: string }>; rejected: string[] } {
  const byPath = new Map(files.map((a) => [a.path, a]));
  const valid: Array<DeclaredHttp & { file: string }> = [], rejected: string[] = [];
  for (const d of declared) {
    const de = parts(d.from)!;
    if (de.repo !== repo) continue;
    const s = byPath.get(de.path)?.symbols.find((x) => x.name === de.symbol);
    if (!s) rejected.push(`${d.from}: not in the index`);
    else if (d.line < s.line || d.line > (s.end ?? s.line)) rejected.push(`${d.from}: line ${d.line} is not inside ${de.symbol} (${s.line}-${s.end ?? s.line})`);
    else valid.push({ ...d, file: de.path });
  }
  return { valid: valid, rejected: rejected };
}

/**
 * Adds to the indexed files of `repo` the declared calls that apply to it. Only one that can be checked gets in: both
 * symbols exist in the index and the line falls inside the calling method. The others are returned with the reason.
 */
export function applyDeclaredCalls(files: IndexedFile[], repo: string, declared: DeclaredCall[]): { applied: number; rejected: string[] } {
  const byPath = new Map(files.map((a) => [a.path, a]));
  const rejected: string[] = [];
  let applied = 0;
  for (const d of declared) {
    const de = parts(d.from)!, a = parts(d.toward)!;
    if (de.repo !== repo) continue;
    const reason = (() => {
      if (a.repo !== repo) return "the target is in another repo: a declared call is between methods of the same repo";
      const origin = byPath.get(de.path), target = byPath.get(a.path);
      const s = origin?.symbols.find((x) => x.name === de.symbol);
      if (!origin || !s) return `${d.from} is not in the index`;
      if (!target?.symbols.some((x) => x.name === a.symbol)) return `${d.toward} is not in the index`;
      if (d.line < s.line || d.line > (s.end ?? s.line)) return `line ${d.line} is not inside ${de.symbol} (${s.line}-${s.end ?? s.line})`;
      // An unresolved dynamic dispatch at that line (a local variable typed with an interface): the declared call says which
      // one it goes to, and the candidates go away.
      if ((origin.invokes ?? []).some((x) => x.from === de.symbol && x.line === d.line && x.dispatch?.by === "?")) {
        origin.invokes = origin.invokes!.filter((x) => !(x.from === de.symbol && x.line === d.line && x.dispatch?.by === "?"));
      }
      if (!(origin.invokes ?? []).some((x) => x.from === de.symbol && x.file === a.path && x.symbol === a.symbol)) {
        (origin.invokes ??= []).push({ from: de.symbol, file: a.path, symbol: a.symbol, line: d.line });
        origin.invokes.sort((x, y) => x.line - y.line || (x.symbol < y.symbol ? -1 : 1));
      }
      // It is no longer unresolved.
      if (origin.unresolved) {
        origin.unresolved = origin.unresolved.filter((x) => !(x.from === de.symbol && x.line === d.line));
        if (!origin.unresolved.length) delete origin.unresolved;
      }
      return null;
    })();
    if (reason) rejected.push(`${d.from} → ${d.toward}: ${reason}`);
    else applied++;
  }
  return { applied: applied, rejected: rejected };
}
