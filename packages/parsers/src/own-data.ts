import { join } from "node:path";
import { cmp, READ_METHODS } from "@flowbrain/core";
import { environmentVariables } from "./effects.js";
import { readText } from "./read-text.js";
import type { Extraction, RawAnswer, RawFile, SourceRepo } from "./types.js";

/**
 * Endpoints that answer with something the back end already has (dec. 421): an environment variable, a fixed value, or a value
 * held in memory or in the request. Nothing is asked of a table or a service, and that is not a gap.
 *
 * Silence is not enough to say so: a call nobody could follow would look the same. So every call of the method has to be
 * explained (it builds the answer, reads the configuration, is plain computing, or goes to a method of the project that is
 * explained too). With one that is not, nothing is said and the gap stays.
 *
 * Only for what is asked to be read. A `POST` that only answers does nothing with what it received: it may be unfinished, and
 * a person has to look at it.
 */
type Lang = "js" | "py" | "php" | "rb" | "go" | "cs" | "java" | "kt";
const LANGS: Array<[RegExp, Lang]> = [[/\.[cm]?[jt]sx?$/i, "js"], [/\.py$/i, "py"], [/\.php$/i, "php"], [/\.rb$/i, "rb"], [/\.go$/i, "go"], [/\.cs$/i, "cs"], [/\.java$/i, "java"], [/\.kts?$/i, "kt"]];
const words = (s: string) => new Set(s.split(" "));

const KEYWORD = words("if else for foreach while do switch case default catch try finally return function async await typeof instanceof match when elif and or not in is lambda fn func def fun new const let var val public private protected internal static final readonly override suspend void end then unless begin class self this true false null nil None True False undefined export type echo print isset empty array string int bool float number boolean any unknown object String Object Boolean Integer Long interface map error");
/** What builds the answer: on the response object, or bare. */
const RESPONSE = /^(?:res|resp|response|reply|rep|c|ctx|context|h|w|rw|call|json|Response|Results|TypedResults|ResponseEntity|NextResponse)$/;
const BUILDS = words("json send status sendStatus end type header headers setHeader set code body build text html ok notFound noContent contentType entity respond respondText write writeHead JSON String Status SendString SendStatus NoContent Ok Json Content StatusCode Text Write WriteHeader Header Set NewEncoder Encode");
const BUILDS_BARE = words("jsonify JsonResponse HttpResponse JSONResponse PlainTextResponse Response response Ok Json Content StatusCode NoContent json");
/** Plain computing: it brings nothing from anywhere. */
const PURE = words("Number String Boolean parseInt parseFloat Date str int bool float dict len strval intval toString toISOString trim toUpperCase toLowerCase byte");
const PURE_OF: Record<string, Set<string>> = { JSON: words("stringify"), Date: words("now"), Object: words("freeze keys values entries assign fromEntries"), Map: words("of"), List: words("of"), Collections: words("singletonMap"), time: words("Now time"), datetime: words("now utcnow"), Math: words("round floor ceil min max"), json: words("dumps") };
const ENV_CALL: Array<[RegExp, RegExp]> = [[/^$/, /^(?:env|getenv|config)$/], [/^os$/, /^(?:getenv|Getenv|LookupEnv)$/], [/^os\.environ$/, /^get$/], [/^System$/, /^getenv$/], [/^Environment$/, /^GetEnvironmentVariable$/], [/^ENV$/, /^fetch$/], [/config(?:uration|service)?$/i, /^(?:get|getOrThrow|getProperty|GetValue|fetch)$/i]];
/** The builders of a tRPC procedure and its schemas: they wrap the function, they are not calls it makes. */
const PROCEDURE = /procedure$/i;

/** The text without comments, and with the inside of its strings blank, at the same positions. What a string interpolates stays. */
export function bare(text: string, lang: Lang): string {
  const out = text.split(""), hash = lang === "py" || lang === "rb" || lang === "php", slashes = lang !== "py" && lang !== "rb";
  const blank = (a: number, b: number) => { for (let k = a; k < b && k < out.length; k++) if (out[k] !== "\n") out[k] = " "; };
  for (let i = 0; i < text.length; ) {
    const ch = text[i]!, two = text.slice(i, i + 2), three = text.slice(i, i + 3);
    if ((slashes && two === "//") || (hash && ch === "#" && text[i + 1] !== "[")) {
      const e = text.indexOf("\n", i), end = e < 0 ? text.length : e;
      blank(i, end); i = end;
    } else if (slashes && two === "/*") {
      const e = text.indexOf("*/", i + 2), end = e < 0 ? text.length : e + 2;
      blank(i, end); i = end;
    } else if (three === '"""' || (lang === "py" && three === "'''")) {
      const e = text.indexOf(three, i + 3), end = e < 0 ? text.length : e;
      if (!/[{$]/.test(text.slice(i + 3, end))) blank(i + 3, end);
      i = end + 3;
    } else if (ch === '"' || ch === "'" || ch === "`") {
      let j = i + 1;
      while (j < text.length && text[j] !== ch && (ch === "`" || text[j] !== "\n")) j += text[j] === "\\" && lang !== "go" ? 2 : text[j] === "\\" && ch !== "`" ? 2 : 1;
      const inside = text.slice(i + 1, j), before = text[i - 1] ?? "";
      const lively = /\$\{|#\{/.test(inside) || (lang === "py" && /[fF]/.test(before)) || (lang === "cs" && /[$@]/.test(before)) || ((lang === "kt" || lang === "php") && ch === '"' && inside.includes("$"));
      if (!lively) blank(i + 1, j);
      i = j + 1;
    } else i++;
  }
  return out.join("");
}

/** Where the expression that ends before `at` begins: the receiver of a call, with its own calls and indexes. */
function receiverStart(t: string, at: number): number {
  let i = at;
  for (;;) {
    let k = i - 1;
    while (k >= 0 && /\s/.test(t[k]!)) k--;
    if (t[k] === ")" || t[k] === "]") {
      let depth = 0;
      for (; k >= 0; k--) { if (")]}".includes(t[k]!)) depth++; else if ("([{".includes(t[k]!) && --depth === 0) break; }
      i = k;
      continue;
    }
    let w = k;
    while (w >= 0 && /[\w$]/.test(t[w]!)) w--;
    if (w === k) return i;
    i = w + 1;
    let d = w;
    while (d >= 0 && /\s/.test(t[d]!)) d--;
    const two = t.slice(d - 1, d + 1);
    if (two === "->" || two === "::") i = d - 1;
    else if (t[d] === ".") i = t[d - 1] === "?" || t[d - 1] === "!" ? d - 1 : d;
    else return i;
  }
}
const lineAt = (t: string, i: number) => t.slice(0, i).split("\n").length;
const CALL = /([A-Za-z_$][\w$]*[?!]?)\s*(?:<[^<>()\n]*>)?\(/g;

/** `given`: it calls a function it receives (a generic executor): whoever calls it has to say which one. `handed`: those it does. */
interface Found { what: "reads_env" | "fixed" | "held" | "passes"; line: number; names: string[]; given?: true; handed: string[] }

/** What a method answers with, or `null` if something it does is not explained. `calls`: its calls to the project, by line. */
export function ownData(path: string, text: string, s: { name: string; line: number; end: number }, calls: ReadonlyArray<{ line: number; name: string }>, constant: (name: string, prop: string | null) => string | null = () => null): Found | null {
  const lang = LANGS.find(([re]) => re.test(path))?.[1];
  if (!lang) return null;
  const all = text.split("\n"), source = all.slice(s.line - 1, s.end).join("\n");
  let t = bare(all.join("\n"), lang).split("\n").slice(s.line - 1, s.end).join("\n");
  // Annotations and attributes say how it is served, not what it does.
  if (lang !== "rb" && lang !== "php") t = t.replace(/^\s*@[\w.]+(?:\([^\n]*\))?/gm, (m) => " ".repeat(m.length));
  if (lang === "cs") t = t.replace(/^\s*\[[^\n]*\]\s*$/gm, (m) => " ".repeat(m.length));
  const short = s.name.slice(s.name.lastIndexOf(".") + 1);
  // Its own signature: from its name to where the body starts.
  const named = t.search(new RegExp(`(?<![\\w$])${short.replace(/[$?!]/g, "\\$&")}(?![\\w$])`));
  if (named < 0) return null;
  let from = named + short.length, inside = from;
  if (/^\s*(?:=\s*(?:async\s*)?)?(?:<[^<>]*>)?\s*\(/.test(t.slice(from))) {
    let depth = 0;
    inside = t.indexOf("(", from) + 1;
    for (from = t.indexOf("(", from); from < t.length; from++) { if (t[from] === "(") depth++; else if (t[from] === ")" && --depth === 0) { from++; break; } }
  }
  // What it is injected with in its signature (`Depends(get_db)`) is work somebody does for it.
  if (/[\w$]\s*\(/.test(t.slice(inside, from))) return null;
  const body = t.slice(from), offset = from;

  // Things that act without looking like a call.
  if (lang === "js" && (/[\w$)\]]`/.test(body) || /\bawait\s+[\w$.?]+\s*(?=[;,)\]}\n]|$)/.test(body) || /\bimport\s*\(/.test(body))) return null;
  if (lang === "kt" && (/\.\s*\w+\s*\{/.test(body) || /^\s*(?!else\b|try\b|finally\b|do\b|when\b)\w+\s*\{/m.test(body))) return null;
  if (lang === "php" && /->\s*\w+(?!\w*\s*\()/.test(body.replace(/\$this\s*->\s*\w+(?!\w*\s*(?:\(|->))/g, ""))) return null;

  const gone: Array<[number, number]> = [];
  let answers = false, passes = false, given = false;
  const signature = t.slice(inside, from), handed: string[] = [];
  for (const m of body.matchAll(CALL)) {
    const name = m[1]!, at = m.index, start = receiverStart(body, at + name.length), receiver = body.slice(start, at).replace(/\s+/g, "").replace(/(?:\?\.|!!?\.|\.|->|::)$/, "");
    const root = /^[\w$]+/.exec(receiver)?.[0] ?? "", member = receiver !== "";
    if (!member && KEYWORD.has(name) && !PURE.has(name)) continue;
    const line = s.line - 1 + lineAt(t, offset + at);
    if (calls.some((c) => c.line === line && c.name === name)) {
      passes = true;
      // A function written there is read here, and one with its owner tied (`bind`) is checked below.
      if (/^\s*(?:async\b|\(\s*\)\s*=>|\([^()]*\)\s*=>|\w+\s*=>|function\b|[\w$.]+\.bind\s*\()/.test(body.slice(at + m[0].length))) handed.push(name);
      continue;
    }
    // Who it is tied to is a call the index followed.
    if (name === "bind" && calls.some((c) => c.name === receiver.split(".").pop())) { gone.push([start, at + name.length]); continue; }
    if (!member && new RegExp(`(?<![\\w$])${name.replace(/[$?!]/g, "\\$&")}\\s*\\??\\s*[:,)]`).test(signature)) { given = passes = true; continue; }
    // What it fails with is not what it answers.
    if (/\b(?:throw|raise)\s+(?:new\s+)?$/.test(body.slice(0, start))) { gone.push([start, at + name.length]); continue; }
    // A log brings nothing.
    if (member && /log|console/i.test(receiver) && /^(?:log|info|warn|warning|debug|trace|verbose|error|child)$/i.test(name)) { gone.push([start, at + name.length]); continue; }
    if (PROCEDURE.test(root) || root === "z") { gone.push([start, at + name.length]); continue; }
    if (ENV_CALL.some(([r, n]) => r.test(receiver) && n.test(name))) { gone.push([start, at + name.length]); continue; }
    if (member ? RESPONSE.test(root) && BUILDS.has(name) : BUILDS_BARE.has(name)) { answers = true; gone.push([start, at + name.length]); continue; }
    if (member ? PURE_OF[receiver]?.has(name) || (PURE.has(name) && /^(?:to|trim)/.test(name)) : PURE.has(name)) { gone.push([at, at + name.length]); continue; }
    return null;
  }
  if (/\breturn\b\s*[^\s;}]/.test(body) || (lang === "php" && /\becho\b/.test(body)) || (lang === "rb" && /\b(?:render|head)\b/.test(body)) || (/^\s*(?::\s*[\w<>?, .]+)?\s*=>?\s*[^{\s=]/.test(body) && lang !== "js") || /=>\s*(?:\(\s*\{|(?![\s{(]|\w*procedure\b|async\b)\S)/i.test(body)) answers = true;
  if (!answers && !passes) return null;

  // What is left once the answer is built: the names it takes its data from.
  let left = body.split("").map((ch, i) => (gone.some(([a, b]) => i >= a && i < b) ? " " : ch)).join("");
  left = left.replace(/"[^"\n]*"|'[^'\n]*'|`[^`]*`/g, " ").replace(/[\w$]+\s*(?::(?!:)|=>)/g, (m) => (lang === "py" && /^else/.test(m) ? m : " ")).replace(/:\w+/g, " ");
  const env = new Set(environmentVariables(uncommented(source.slice(offset), body)));
  for (const m of source.slice(offset).matchAll(/(?:Environment\.GetEnvironmentVariable|ENV\.fetch|\bENV\s*\[|[Cc]onfig(?:uration|[Ss]ervice)?(?:\.|->)(?:get|getOrThrow|getProperty|GetValue|fetch)(?:<[^>]*>)?|\bconfig)\s*\(?\s*["']([\w.:-]+)["']/g)) env.add(m[1]!);
  let held = false;
  for (const m of left.matchAll(/(?<![\w$.>])\$?([A-Za-z_][\w$]*)((?:\s*(?:\?\.|\.|->|::)\s*[\w$]+)*)/g)) {
    const name = m[1]!, rest = m[2]!.replace(/\s/g, "").split(/\?\.|\.|->|::/).filter(Boolean);
    if (KEYWORD.has(name) && !(/^(?:this|self)$/.test(name) && rest.length)) continue;
    if (/^(?:process|os|ENV|_ENV|_SERVER)$/.test(name) || (rest.length && /^(?:http|HttpStatus|StatusCodes|Http)$/.test(name)) || RESPONSE.test(name)) continue;
    // Ruby calls without parentheses: a name it does not know may be a method.
    if (lang === "rb") {
      if (/^(?:render|head|status|ok|json|plain|no_content)$/.test(name) && !rest.length) continue;
      if (!/^[A-Z]/.test(name) || rest.length) return null;
    }
    const known = /^(?:this|self)$/.test(name) ? constant(rest[0]!, rest[1] ?? null) : constant(name, rest[0] ?? null);
    const vars = known === null ? [] : [...environmentVariables(known), ...[...known.matchAll(/(?:GetEnvironmentVariable|ENV\.fetch|\bENV\s*\[)\s*\(?\s*["']([\w.-]+)["']/g)].map((x) => x[1]!)];
    if (vars.length) vars.forEach((v) => env.add(v));
    // A constant whose value is written there is as fixed as writing it here.
    else if (known === null || !/^(?:"[^"\n$]*"|'[^'\n]*'|`[^`$]*`|-?[\d._]+|true|false|null|None|nil)$/i.test(known.trim())) held = true;
  }
  return { what: passes ? "passes" : env.size ? "reads_env" : held ? "held" : "fixed", line: s.line, names: [...env].sort(cmp), handed, ...(given ? { given } : {}) };
}
/** The source, with what the bare text left blank as a comment blank too: a variable named in a comment is not read. */
const uncommented = (source: string, body: string) => source.split("\n").map((l, i) => { const b = body.split("\n")[i] ?? ""; const k = b.trimEnd().length; return /^\s*(?:\/\/|#|\*|\/\*)/.test(l) ? "" : /(?:\/\/|#)/.test(l.slice(k)) ? l.slice(0, k) : l; }).join("\n");

/** The value a constant or a field is given in a text (`const X = …`, `X: …` inside of it), as written. */
function valueIn(text: string, name: string, prop: string | null): string | null {
  const n = name.replace(/\$/g, "\\$"), m = new RegExp(`(?:^|[\\s,({;.$])${n}\\s*(?::\\s*[\\w<>\\[\\]., |?]+)?\\s*:?=(?![=>])\\s*`, "m").exec(text);
  if (!m) return null;
  const at = m.index + m[0].length, line = (text.slice(at).split("\n")[0] ?? "").replace(/\s+(?:\/\/|#).*$/, "").replace(/;?\s*(?:as const)?;?\s*$/, "");
  if (prop === null) return line;
  let depth = 0, end = at;
  for (; end < text.length; end++) { if ("{([".includes(text[end]!)) depth++; else if ("})]".includes(text[end]!)) { depth--; if (!(depth > 0)) break; } else if (!depth && text[end] === "\n") break; }
  const p = new RegExp(`(?:^|[\\s,{(])["']?${prop.replace(/\$/g, "\\$")}["']?\\s*(?::|=>|=)\\s*([^\\n]*?)\\s*,?\\s*(?:\\n|\\}|$)`).exec(text.slice(at, end + 1));
  return p ? p[1]! : null;
}

/** A class that is created and does nothing in its constructor but call its parent's (an error, a value). */
function plainClass(path: string, text: string, s: { line: number; end: number }): boolean {
  const lang = LANGS.find(([re]) => re.test(path))?.[1];
  if (!lang) return false;
  const t = bare(text, lang).split("\n").slice(s.line - 1, s.end).join("\n");
  return [...t.matchAll(CALL)].every((m) => KEYWORD.has(m[1]!) || /^(?:super|constructor|__init__|initialize|captureStackTrace|setPrototypeOf)$/.test(m[1]!));
}

/**
 * Marks the methods explained whole, among those an endpoint that is asked to be read may go through. Whether a walk is
 * explained from end to end is said by the walk, which knows which concrete method each executor runs.
 */
export function addOwnData(repo: SourceRepo, x: Extraction): void {
  const files = new Map(x.files.map((f) => [f.path, f])), texts = new Map<string, string | null>();
  const textOf = (path: string) => {
    if (!texts.has(path)) {
      let t: string | null = null;
      try { t = readText(join(repo.root, path)).replace(/\r\n/g, "\n"); } catch { /* it cannot be read: nothing is said about it */ }
      texts.set(path, t);
    }
    return texts.get(path)!;
  };
  const known = new Map<string, Found | null>();
  const look = (f: RawFile, s: RawFile["symbols"][number]): Found | null => {
    const k = `${f.path}#${s.name}`;
    if (known.has(k)) return known.get(k)!;
    known.set(k, null);
    const text = textOf(f.path), at = { name: s.name, line: s.line, end: s.end ?? s.line }, mine = (f.invokes ?? []).filter((i) => i.from === s.name);
    if (text === null || (f.unresolved ?? []).some((u) => u.from === s.name)) return null;
    const constant = (name: string, prop: string | null) => {
      const own = valueIn(text, name, prop);
      if (own !== null) return own;
      const r = f.references?.find((y) => y.from === s.name && y.symbol.split(".").pop() === name), there = r && textOf(r.file);
      return there ? valueIn(there, name, prop) : null;
    };
    let found: Found | null = s.type === "class" ? (plainClass(f.path, text, at) ? { what: "passes", line: s.line, names: [], handed: [] } : null)
      : ownData(f.path, text, at, mine.map((i) => ({ line: i.line, name: i.symbol.slice(i.symbol.lastIndexOf(".") + 1) })), constant);
    // It passes a function nobody could follow to one that runs what it is given.
    if (found && mine.some((i) => { const to = files.get(i.file), t = to?.symbols.find((y) => y.name === i.symbol); return !!t && !i.dispatch && look(to!, t)?.given && !found!.handed.includes(i.symbol.slice(i.symbol.lastIndexOf(".") + 1)); })) found = null;
    known.set(k, found);
    return found;
  };
  const seen = new Set<string>();
  for (const e of x.endpoints) {
    if (!READ_METHODS.has(e.method.toUpperCase())) continue;
    const f = files.get(e.file), s = f?.symbols.filter((y) => y.type !== "class" && y.line <= e.line && (y.end ?? y.line) >= e.line).sort((a, b) => b.line - a.line)[0];
    const pending: Array<[RawFile, RawFile["symbols"][number]]> = f && s ? [[f, s]] : [];
    while (pending.length) {
      const [file, sym] = pending.pop()!, k = `${file.path}#${sym.name}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const found = look(file, sym);
      // What it calls does not matter any more: no walk through here is explained whole.
      if (!found) continue;
      const add: RawAnswer[] = found.names.length ? found.names.map((n) => ({ line: found.line, what: "reads_env", name: n, of: sym.name })) : [{ line: found.line, what: found.what, of: sym.name }];
      file.answers = [...(file.answers ?? []), ...add].sort((a, b) => a.line - b.line || cmp(a.what, b.what) || cmp(a.name ?? "", b.name ?? ""));
      for (const i of (file.invokes ?? []).filter((y) => y.from === sym.name)) {
        const to = files.get(i.file), t = to?.symbols.find((y) => y.name === i.symbol);
        if (to && t) pending.push([to, t]);
        // What it hands to an executor, by its class: any of its methods may be the one that runs.
        for (const c of (i.binding ?? []).flatMap((b) => b.to ?? []).flat()) {
          const [path, cls] = [c.slice(0, c.lastIndexOf("#")), c.slice(c.lastIndexOf("#") + 1)], own = files.get(path);
          for (const y of own?.symbols ?? []) if (y.name.startsWith(`${cls}.`)) pending.push([own!, y]);
        }
      }
    }
  }
}
