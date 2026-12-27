import { join } from "node:path";
import type { BaseCall, BaseLanguage, BaseSymbol, FileBase } from "./base/types.js";
import { readText } from "./read-text.js";
import { packageOf, type RawCall, type RawEffect, type SourceRepo } from "./types.js";
import { analyzeUrl, type Part } from "./url.js";

/**
 * The HTTP calls a back end makes, in the languages with a syntactic base: Python, Go, Java, Kotlin, C# and Ruby (dec. 417).
 * JavaScript, TypeScript and Laravel have their own reader. It recognizes the usual clients by what the file imports and by
 * the type of what is called (`restTemplate`, `_http`, `requests`), and rebuilds the URL from what is written: literals,
 * templates, concatenations, `Sprintf` and company, and the constants, fields and variables they name.
 *
 * What is not known is said, not dropped: a base that comes from the environment stays as `${env:NAME}` and a path that cannot
 * be read, without a path. It is then joined to an endpoint, declared as external by a person, or shown as a gap.
 */

const VERB = /^(get|post|put|patch|delete|head|options)$/i;
type Lang = Extract<BaseLanguage, "python" | "go" | "java" | "kotlin" | "csharp" | "ruby">;
const LANGS = new Set<BaseLanguage>(["python", "go", "java", "kotlin", "csharp", "ruby"]);

/** Types whose instances make calls, by language. */
const CLIENT_TYPES: Record<Lang, RegExp> = {
  python: /^(requests\.Session|Session|httpx\.(Async)?Client|AsyncClient|aiohttp\.ClientSession|ClientSession)$/,
  go: /^(http\.Client|resty\.Client|resty\.Request)$/,
  java: /^(RestTemplate|RestOperations|WebClient|RestClient|OkHttpClient|HttpClient)$/,
  kotlin: /^(RestTemplate|RestOperations|WebClient|RestClient|OkHttpClient|HttpClient)$/,
  csharp: /^(HttpClient|IRestClient|RestClient)$/,
  ruby: /^(Faraday(::Connection)?|HTTParty|RestClient(::Resource)?|HTTP|Excon(::Connection)?|Typhoeus)$/,
};
/** What the file has to import for those names to be a client (without it, `Session` or `Client` may be the project's). */
const IMPORTS: Partial<Record<Lang, RegExp>> = {
  python: /^(requests|httpx|aiohttp|urllib(\.request)?|urllib3)\b/,
  go: /^(net\/http|github\.com\/go-resty\/resty|resty\.dev)/,
  java: /^(org\.springframework\.(web|boot\.web|cloud\.openfeign)|java\.net\.http|okhttp3|org\.springframework\.http)/,
  kotlin: /^(org\.springframework\.(web|boot\.web|cloud\.openfeign)|java\.net\.http|okhttp3|io\.ktor\.client)/,
};
const SPRING: Record<string, string> = { getForObject: "GET", getForEntity: "GET", postForObject: "POST", postForEntity: "POST", postForLocation: "POST", patchForObject: "PATCH", put: "PUT", delete: "DELETE", headForHeaders: "HEAD", optionsForAllow: "OPTIONS" };
const DOTNET = /^(Get|Post|Put|Patch|Delete)(?:From|As)?(?:Json|String|Stream|ByteArray)?(?:As|From)?(?:Json)?(?:AsyncEnumerable|Async)$/;
/** They only wrap what they receive. */
const WRAPS = /^(?:new\s+)?(?:URI\.create|URI\.parse|URI|URL|Uri|HttpUrl\.(?:get|parse)|str|String|string|bytes|encodeURI|Addressable::URI\.parse)$/;
const TRIMS = /\.(?:rstrip|strip|lstrip|TrimEnd|TrimStart|Trim|trim|removeSuffix|trimEnd|toString|ToString|to_s|chomp|toURI|toUri)\([^()]*\)$/;

const ENV: RegExp[] = [
  /^os\.environ(?:\.get)?\s*[[(]\s*['"]([\w.:-]+)['"]/, /^(?:os\.)?getenv\(\s*['"]([\w.:-]+)['"]/, /^(?:env|config|decouple\.config|environ)(?:\.str|\.url)?\(\s*['"]([\w.:-]+)['"]/,
  /^os\.(?:Getenv|LookupEnv)\(\s*"([\w.:-]+)"/, /^viper\.GetString\(\s*"([\w.:-]+)"/,
  /^System\.(?:getenv|getProperty)\(\s*"([\w.:-]+)"/, /^\w*[eE]nv(?:ironment)?\.get(?:Required)?Property\(\s*"([\w.:-]+)"/,
  /^ENV(?:\.fetch\(|\[)\s*['"]([\w.:-]+)['"]/, /^Environment\.GetEnvironmentVariable\(\s*"([\w.:-]+)"/, /^_?\w*[cC]onfig(?:uration)?(?:\.GetValue<\w+>\(|\[|\.GetSection\()\s*"([\w.:-]+)"/,
];

/** Splits by a character, only outside parentheses and texts. */
function split(text: string, by: string): string[] {
  const out: string[] = [];
  let depth = 0, quote = "", from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quote) { if (c === "\\") i++; else if (c === quote) quote = ""; continue; }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (!depth && c === by) { out.push(text.slice(from, i)); from = i + 1; }
  }
  return [...out, text.slice(from)].map((x) => x.trim());
}
/** The arguments of a call that is the whole text (`f(a, b)` → the name and `[a, b]`). */
function wholeCall(text: string): { name: string; args: string[] } | null {
  const m = /^((?:new\s+)?[\w$.:@]+)\s*\(([\s\S]*)\)$/.exec(text);
  if (!m) return null;
  let open = 0;
  for (const c of m[2]!) { if (c === "(") open++; else if (c === ")" && !open--) return null; }
  return { name: m[1]!, args: split(m[2]!, ",").filter(Boolean) };
}

interface Source { base: FileBase; lines: string[]; lang: Lang }

/** What a name is worth where it is used: its last assignment in the function, or the constant, field or `@Value` of the file. */
function valueOf(src: Source, name: string, call: { from: string | null; line: number }): string | null {
  const id = name.replace(/^(?:this\.|self\.|@|cls\.)/, "").replace(/^(\w+)\.(?=\w+$)/, (all, r: string) => (src.base.symbols.some((s) => s.receiver === r && s.name === call.from) ? "" : all));
  if (!/^\w+$/.test(id)) return null;
  const r = new RegExp(String.raw`(?:^|[\s(,;@.])${id}\s*(?::\s*[\w.?<>\[\]]+\s*)?(?::=|=)(?![=>])\s*(.+?)\s*;?\s*$`);
  const clean = (l: string) => l.replace(/\s+(?:#|\/\/)\s.*$/, "");
  const inside = src.base.symbols.find((s) => s.name === call.from && s.line <= call.line && call.line <= s.end);
  for (let i = call.line - 2; inside && i >= inside.line - 1; i--) { const m = r.exec(clean(src.lines[i] ?? "")); if (m) return m[1]!; }
  // A parameter is worth what whoever calls passes: not known here.
  if (inside?.params?.some((p) => p.name === id) && !/^(?:this\.|self\.|@)/.test(name)) return null;
  for (let i = 0; i < src.lines.length; i++) {
    const l = clean(src.lines[i]!), m = r.exec(l);
    // `self.base = base`: it is what the constructor receives.
    if (m && m[1] !== id && !src.base.symbols.some((s) => s.type === "function" && s.line <= i + 1 && i + 1 <= s.end)) return m[1]!;
    if ((src.lang === "java" || src.lang === "kotlin") && new RegExp(String.raw`\b${id}\s*[;:,)=]`).test(l)) {
      const v = /@Value\(\s*"\\?\$\{([\w.-]+)(?::[^}]*)?\}([^"]*)"/.exec(`${src.lines[i - 1] ?? ""} ${l}`);
      if (v) return `"\u0001env:${v[1]}\u0002${v[2]}"`;
    }
  }
  return null;
}

/** The pieces of a URL as it is written. `named`: the names already being resolved, so one that names itself ends. */
function parts(src: Source, raw: string, call: { from: string | null; line: number }, named: readonly string[] = []): Part[] {
  let text = raw.trim().replace(/^(?:await\s+|&)/, "");
  while (/^\(.*\)$/s.test(text) && wholeCall(`f${text}`)?.args.length === 1) text = text.slice(1, -1).trim();
  if (!text) return [];
  const sum = split(text, "+");
  if (sum.length > 1 && sum.every(Boolean)) return sum.flatMap((t) => parts(src, t, call, named));
  for (const r of ENV) { const m = r.exec(text); if (m) return [{ din: `env:${m[1]}` }]; }
  const inner = (e: string) => parts(src, e, call, named);
  // Texts, with what each language puts inside.
  const s = /^([a-zA-Z@$]*)("""|'''|"|'|`)([\s\S]*)\2$/.exec(text);
  // What a template puts inside may have its own quotes (`$"{config["Url"]}/x"`).
  if (s && !s[3]!.replace(/\\./g, "").replace(src.lang === "csharp" && s[1]!.includes("$") || src.lang === "kotlin" || src.lang === "ruby" || (src.lang === "python" && /f/i.test(s[1]!)) ? /\{[^{}]*\}/g : /$^/, "").includes(s[2]!)) {
    const mark = src.lang === "python" ? (/f/i.test(s[1]!) ? /\{([^{}]+)\}/g : null) : src.lang === "csharp" ? (s[1]!.includes("$") ? /\{([^{}]+)\}/g : null) : src.lang === "ruby" ? (s[2] === '"' ? /#\{([^{}]+)\}/g : null) : src.lang === "kotlin" ? /\$\{([^{}]+)\}|\$(\w+)/g : null;
    const out: Part[] = [];
    let at = 0;
    const lit = (t: string) => { for (const [i, x] of t.split(/\u0001([^\u0002]*)\u0002/).entries()) if (x) out.push(i % 2 ? { din: x } : { lit: x }); };
    for (const m of mark ? s[3]!.matchAll(mark) : []) { lit(s[3]!.slice(at, m.index)); out.push(...inner((m[1] ?? m[2]!).replace(src.lang === "python" || src.lang === "csharp" ? /(?:![rsa])?(?::[^:"'\]]*)?$/ : /$^/, ""))); at = m.index! + m[0].length; }
    lit(s[3]!.slice(at));
    return out;
  }
  if (TRIMS.test(text)) return inner(text.replace(TRIMS, ""));
  // `"{}/x".format(a)`, `"%s/x".formatted(a)`, `"%s/x" % a`.
  const f = /^(f?["'][\s\S]*?["'])\.(format|formatted)\(([\s\S]*)\)$/.exec(text) ?? /^(["'][^"']*["'])\s*(%)\s*\(?([\s\S]+?)\)?$/.exec(text);
  const filled = (template: string, args: string[]): Part[] => {
    let i = 0;
    const t = template.replace(/^["'`]|["'`]$/g, ""), out: Part[] = [];
    let at = 0;
    for (const m of t.matchAll(/%(?:\d+\$)?[-+#0]*\d*(?:\.\d+)?[a-zA-Z]|\{(\w*)\}/g)) {
      if (m.index! > at) out.push({ lit: t.slice(at, m.index) });
      const byName = m[1] && args.find((a) => a.startsWith(`${m[1]}=`));
      const a = byName ? byName.slice(m[1]!.length + 1) : args[m[1] && /^\d+$/.test(m[1]) ? Number(m[1]) : i++];
      out.push(...(a ? inner(a) : [{ din: "param" }]));
      at = m.index! + m[0].length;
    }
    if (at < t.length) out.push({ lit: t.slice(at) });
    return out;
  };
  if (f) return filled(f[1]!.replace(/^f/, ""), split(f[3]!, ","));
  const c = wholeCall(text);
  if (c) {
    if (WRAPS.test(c.name) && c.args[0]) return inner(c.args[0]);
    if (/^(?:fmt\.Sprintf|String\.format|string\.Format|format)$/.test(c.name) && c.args[0]) return filled(c.args[0], c.args.slice(1));
    if (/^(?:strings\.Trim\w*|url\.PathEscape|url\.QueryEscape)$/.test(c.name) && c.args[0]) return inner(c.args[0]);
    if (/(?:^|\.)(?:urljoin|JoinPath|join)$/i.test(c.name) && c.args.length > 1) return c.args.flatMap((a, i) => { const p = inner(a); return i && !("lit" in (p[0] ?? {}) && (p[0] as { lit: string }).lit.startsWith("/")) ? [{ lit: "/" }, ...p] : p; });
  }
  if (/^[@\w.]+$/.test(text) && !named.includes(text)) { const v = valueOf(src, text, call); if (v !== null) return parts(src, v, call, [...named, text]); }
  return [{ din: text }];
}

const owner = (src: Source, call: BaseCall): BaseSymbol | undefined => { const c = src.base.symbols.find((s) => s.name === call.from)?.class; return c ? src.base.symbols.find((s) => s.name === c) : undefined; };
/** The written type of what is called (`_http` → `HttpClient`), or the name itself if it is a module or a class. */
function typeOf(src: Source, call: BaseCall, receiver: string): string {
  const fn = src.base.symbols.find((s) => s.name === call.from && s.line <= call.line && call.line <= s.end), mine = fn?.receiver;
  const id = receiver.replace(/^(?:this\.|self\.|@)/, "").replace(/^(\w+)\.(?=\w+$)/, (all, r: string) => (r === mine ? "" : all));
  const bare = (t: string) => t.replace(/^[*&]+/, "").replace(/[<[?].*$/, "");
  const local = [...src.base.local].reverse().find((l) => l.name === id && (l.from === call.from || l.from === null) && l.line <= call.line);
  const t = owner(src, call)?.fields?.find((f) => f.name === id)?.type ?? fn?.params?.find((p) => p.name === id)?.type ?? local?.type;
  // The type as it is written: the base keeps only its last word (`*http.Client`, `httpx.Client()`).
  const at = owner(src, call)?.fields?.find((f) => f.name === id)?.line ?? (fn?.params?.some((p) => p.name === id) ? fn.line : local?.line);
  const whole = t && at ? new RegExp(String.raw`\b(\w+\.)+${bare(t).replace(/^.*\./, "").replace(/\W/g, "")}\b`).exec(src.lines[at - 1] ?? "")?.[0] : undefined;
  if (t) return whole && (src.lang === "go" || src.lang === "python") ? whole : bare(t);
  // Created by a call: `conn = Faraday.new(…)`, `client = factory.CreateClient()`.
  const made = src.base.calls.find((c) => c.assignedTo?.replace(/^@/, "") === id && (c.from === call.from || c.from === null || src.base.symbols.find((s) => s.name === c.from)?.class === fn?.class));
  if (made) {
    if (made.name === "CreateClient") return "HttpClient";
    if (src.lang === "go" && /^New/.test(made.name)) return `${made.receiver ?? ""}.Client`;
    return bare(made.receiver ? (/^(new|New|create|build|builder)$/.test(made.name) ? made.receiver.split(/[.(]/)[0]! : `${made.receiver}.${made.name}`) : made.name);
  }
  return id;
}

/** Where a client points to when it is created (`base_url=`, `baseUrl(…)`, `SetBaseURL(…)`, `Faraday.new(url: …)`). */
function clientBase(src: Source, call: BaseCall, receiver: string): Part[] {
  const id = receiver.replace(/^(?:this\.|self\.|@|\w+\.)/, "");
  for (const c of src.base.calls) {
    const same = c.assignedTo?.replace(/^@/, "") === id;
    const key = same ? c.args.find((a) => /^(base_?url|url|baseURL|baseAddress)$/i.test(a.key ?? "")) : undefined;
    const direct = /^(baseUrl|SetBaseURL|SetHostURL|base_uri)$/.test(c.name) || (same && /^(create|new)$/.test(c.name) && c.args[0] && !c.args[0].key) ? c.args[0] : undefined;
    const v = key ?? direct;
    if (v) return parts(src, v.key ? v.text.replace(/^[\w"']+\s*(?:=|:|=>)\s*/, "") : v.text, c);
  }
  // Created without leaving a call in the base (`@conn = Faraday.new(url: …)`): from what is written.
  const made = wholeCall(valueOf(src, receiver, call) ?? "");
  const v = made?.args.map((a) => /^["']?(?:base_?url|url|baseURL)["']?\s*(?:=>|=|:)\s*(.+)$/i.exec(a)?.[1]).find(Boolean) ?? (made && /(?:\.new|\.create)$/.test(made.name) && !/^\w+\s*:/.test(made.args[0] ?? "") ? made.args[0] : undefined);
  return v ? parts(src, v, call) : [{ din: receiver }];
}

/** What a call asks for and where, if it is one of a known HTTP client. */
function request(src: Source, c: BaseCall): { method: string; url: string | null; base?: Part[] } | null {
  const { lang } = src, r = c.receiver ?? "", plain = c.args.filter((a) => !a.key), arg = (i: number) => plain[i]?.text ?? null;
  const named = (k: RegExp) => { const a = c.args.find((x) => k.test(x.key ?? "")); return a ? a.text.replace(/^[\w"']+\s*(?:=|:|=>)\s*/, "") : null; };
  const verbText = (t: string | null) => /(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)/i.exec(t ?? "")?.[1]?.toUpperCase() ?? "GET";
  const type = r ? typeOf(src, c, r) : "";
  const isClient = CLIENT_TYPES[lang].test(type), base = () => clientBase(src, c, r);
  if (lang === "python") {
    const mod = src.base.imports.find((i) => (i.alias ?? i.module) === r)?.module ?? r;
    if (/^(requests|httpx)$/.test(mod) || isClient) {
      const b = isClient ? { base: base() } : {};
      if (VERB.test(c.name)) return { method: c.name.toUpperCase(), url: named(/^url$/) ?? arg(0), ...b };
      if (/^(request|stream)$/.test(c.name)) return { method: verbText(named(/^method$/) ?? arg(0)), url: named(/^url$/) ?? arg(1), ...b };
    }
    if (c.name === "urlopen" && (/^(urllib\.request|request)$/.test(r) || !r)) return { method: "GET", url: arg(0) };
    return null;
  }
  if (lang === "go") {
    if (r === "http") {
      if (/^(Get|Post|Head|PostForm)$/.test(c.name)) return { method: c.name === "PostForm" ? "POST" : c.name.toUpperCase(), url: arg(0) };
      if (c.name === "NewRequest") return { method: verbText(arg(0)), url: arg(1) };
      if (c.name === "NewRequestWithContext") return { method: verbText(arg(1)), url: arg(2) };
    }
    if (isClient && type === "http.Client" && /^(Get|Post|Head|PostForm)$/.test(c.name)) return { method: c.name === "PostForm" ? "POST" : c.name.toUpperCase(), url: arg(0) };
    if ((/\.R\(\)/.test(r) || /^resty\./.test(type)) && /^(Get|Post|Put|Patch|Delete|Head)$/.test(c.name) && src.base.imports.some((i) => /resty/.test(i.module))) return { method: c.name.toUpperCase(), url: arg(0), base: clientBase(src, c, r.replace(/\.R\(\).*$/, "")) };
    return null;
  }
  if (lang === "java" || lang === "kotlin") {
    if (/^(RestTemplate|RestOperations)$/.test(type)) {
      if (SPRING[c.name]) return { method: SPRING[c.name]!, url: arg(0), base: base() };
      if (c.name === "exchange") return { method: verbText(arg(1)), url: arg(0), base: base() };
    }
    // `webClient.post().uri("/x")`, `restClient.method(HttpMethod.PUT).uri(…)`.
    const chain = c.name === "uri" ? /^((?:this\.)?\w+)\.(get|post|put|patch|delete|head|method)\((.*?)\)/.exec(r) : null;
    if (chain && /^(WebClient|RestClient)$/.test(typeOf(src, c, chain[1]!))) return { method: chain[2] === "method" ? verbText(chain[3]!) : chain[2]!.toUpperCase(), url: arg(0), base: clientBase(src, c, chain[1]!) };
    // `HttpRequest.newBuilder().uri(URI.create(x)).POST(…)`, `new Request.Builder().url(x).post(…)`: the method comes after.
    const after = () => { const all = src.base.calls.filter((o) => o !== c && (o.receiver ?? "").includes(c.text) && /^(GET|POST|PUT|PATCH|DELETE|HEAD|method)$/i.test(o.name)); return all.length ? (all[0]!.name === "method" ? verbText(all[0]!.args[0]?.text ?? null) : all[0]!.name.toUpperCase()) : "GET"; };
    if (/HttpRequest\.newBuilder\(\)/.test(r) && c.name === "uri") return { method: after(), url: arg(0) };
    if (/HttpRequest$/.test(r) && c.name === "newBuilder" && arg(0)) return { method: after(), url: arg(0) };
    if (/Request\.Builder\(\)/.test(r) && c.name === "url") return { method: after(), url: arg(0) };
    if (lang === "kotlin" && type === "HttpClient" && VERB.test(c.name) && src.base.imports.some((i) => i.module.startsWith("io.ktor.client"))) return { method: c.name.toUpperCase(), url: arg(0), base: base() };
    return null;
  }
  if (lang === "csharp") {
    if (!isClient) return null;
    const m = DOTNET.exec(c.name);
    if (m && type === "HttpClient") return { method: m[1]!.toUpperCase(), url: arg(0), base: base() };
    const sent = c.name === "SendAsync" ? /new\s+HttpRequestMessage\(\s*HttpMethod\.(\w+)\s*,\s*([\s\S]+?)\)\s*[,){]?/.exec(`${arg(0) ?? ""})`) : null;
    if (sent) return { method: sent[1]!.toUpperCase(), url: sent[2]!, base: base() };
    if (c.name === "SendAsync" && type === "HttpClient") {
      // The request is built above, in the same method.
      const v = /^\w+$/.test(arg(0) ?? "") ? valueOf(src, arg(0)!, c) : null, n = v && /HttpRequestMessage\(\s*HttpMethod\.(\w+)\s*,\s*([\s\S]+)\)$/.exec(v);
      return n ? { method: n[1]!.toUpperCase(), url: n[2]!, base: base() } : { method: "GET", url: null, base: base() };
    }
    return null;
  }
  // Ruby
  if (isClient && VERB.test(c.name)) return { method: c.name.toUpperCase(), url: arg(0), base: base() };
  if (r === "self.class" && VERB.test(c.name) && src.base.calls.some((x) => x.name === "include" && x.args.some((a) => a.text === "HTTParty"))) return { method: c.name.toUpperCase(), url: arg(0), base: clientBase(src, c, "HTTParty") };
  if (r === "Net::HTTP" && /^(get|get_response|post|post_form|put|patch|delete)$/.test(c.name)) return { method: c.name.replace(/_.*$/, "").toUpperCase(), url: arg(0) };
  return null;
}

/** Interfaces that are a client (`@FeignClient(url = …)`): each method is a call to where its annotation says. */
function declaredClients(src: Source): Array<{ line: number; method: string; parts: Part[] }> {
  const out: Array<{ line: number; method: string; parts: Part[] }> = [];
  for (const i of src.base.symbols) {
    const f = i.annotations.find((a) => a.name === "FeignClient");
    if (!f) continue;
    const value = (keys: RegExp, args = f.args) => args.find((a) => keys.test(a.key ?? "") || (!a.key && keys.test("value")));
    const url = value(/^url$/), name = value(/^(name|value)$/), at = { from: null, line: i.line };
    const text = url?.literal ?? "", place = /^\$\{([\w.-]+)(?::[^}]*)?\}(.*)$/.exec(text);
    const base: Part[] = place ? [{ din: `env:${place[1]}` }, ...(place[2] ? [{ lit: place[2] }] : [])] : text ? [{ lit: text }] : [{ din: name?.literal ?? i.name }];
    for (const m of src.base.symbols.filter((s) => s.class === i.name)) for (const a of m.annotations) {
      const v = /^(Get|Post|Put|Patch|Delete|Request)Mapping$/.exec(a.name)?.[1];
      if (!v) continue;
      const path = value(/^(value|path)$/, a.args);
      const verb = v === "Request" ? /(GET|POST|PUT|PATCH|DELETE)/.exec(a.args.find((x) => x.key === "method")?.text ?? "")?.[1] ?? "GET" : v.toUpperCase();
      out.push({ line: m.line, method: verb, parts: [...base, ...(path ? parts(src, path.key ? path.text.replace(/^\w+\s*=\s*/, "") : path.text, at) : [])] });
    }
  }
  return out;
}

/** `effects`: the HTTP calls already read as an external effect (their URL names a host): they are not read twice. */
export function httpClientCalls(repo: SourceRepo, bases: FileBase[], effects: RawEffect[] = [], isTest: (path: string) => boolean = () => false): RawCall[] {
  const out: RawCall[] = [];
  const known = new Map<string, number[]>();
  for (const e of effects) (known.get(e.file) ?? known.set(e.file, []).get(e.file)!).push(e.line);
  for (const base of bases) {
    if (!LANGS.has(base.language) || isTest(base.path)) continue;
    const lang = base.language as Lang, need = IMPORTS[lang];
    if (need && !base.imports.some((i) => need.test(i.module))) continue;
    if (!base.calls.length && !base.symbols.some((s) => s.annotations.length)) continue;
    let lines: string[];
    try {
      lines = readText(join(repo.root, base.path)).split(/\r?\n/);
    } catch {
      continue;
    }
    const src: Source = { base, lines, lang }, pkg = packageOf(repo, base.path), seen = new Set<string>();
    const add = (line: number, end: number, method: string, ps: Part[], text: string) => {
      if (known.get(base.path)?.some((l) => l >= line && l <= end)) return;
      const url = analyzeUrl(ps) ?? { base: "dynamic" as const, host: null, path: null, text };
      const k = `${line} ${method} ${url.text}`;
      if (seen.has(k)) return;
      seen.add(k);
      out.push({ package: pkg, file: base.path, line, method, url, data: null });
    };
    for (const c of base.calls) {
      const q = request(src, c);
      if (!q) continue;
      let ps = q.url === null ? [] : parts(src, q.url, c);
      // A path on a client that already has its base (`conn.get("/x")`, `_http.GetAsync("users/1")`).
      const first = ps[0];
      if (q.base && first && "lit" in first && !/^https?:\/\//.test(first.lit)) ps = [...q.base, ...(first.lit.startsWith("/") ? ps : [{ lit: `/${first.lit}` }, ...ps.slice(1)])];
      // The line of the call itself, not the one where its chain starts.
      add(c.line, c.end ?? c.line, q.method, ps, q.url === null ? "" : `\${${q.url.replace(/\s+/g, " ")}}`);
    }
    if (lang === "java" || lang === "kotlin") for (const d of declaredClients(src)) add(d.line, d.line, d.method, d.parts, "");
  }
  return out;
}
