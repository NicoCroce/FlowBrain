import { readdir, readFile, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { readGraph, lightBrain, cmp, registryCrossings, handlingEndpoints, type LightBrain, type Graph, type Registry } from "@flowbrain/core";
import { readRepo } from "@flowbrain/parsers";
import { L } from "./locale.js";

/**
 * Evidence of real communication between services, so that a model (or a person) decides which service each
 * call goes to. Method and path are not enough: two APIs can expose the same paths. What does tell a target apart is the
 * URL base (a variable or a host), so the report groups calls by base and gathers, for each one,
 * where it is defined and which endpoints of which brains it matches.
 *
 * It decides nothing and writes nothing to the registry. Nor does it open real `.env` files: only example ones.
 *
 * It also builds the `candidates`: for each base that no person confirmed, where it seems to go, what supports it and what
 * data is missing, with the question already written. The value that decides a target usually lives in a real `.env`, which is not
 * opened: the one who knows is the person, and they are asked before declaring the connection (dec. 318).
 */

export interface BaseEvidence {
  /** `brain/svc` that makes the calls. */
  from: string;
  /** URL base as it is in the code: `${VARIABLE}`, an expression or a host. */
  base: string;
  calls: number;
  examples: Array<{ call: string; evidence: string }>;
  /** Which services of other brains those calls match by method and path, ignoring communication and connections. */
  matches: Array<{ target: string; calls: number; onlyThere: number }>;
  /** Calls that match no endpoint of any brain. */
  noTarget: number;
  /** Where each identifier of the base is defined, in the code and in configuration or example files. */
  definitions: Array<{ name: string; file: string; text: string | null }>;
  /** Connections already declared in the registry that apply to this base. */
  declared: Array<{ toward: string; by: string | null; origin: string }>;
}

/** A relation between services that the evidence suggests and that no person confirmed: what must be asked. */
export interface Candidate {
  from: string;
  base: string;
  calls: number;
  /** The target the evidence suggests (or the one a model already declared); `null` if more than one is possible or none. */
  toward: string | null;
  /** The possible targets: the services of other brains that the calls match, from most to least likely. */
  options: string[];
  /** What the suggestion rests on: sentences with their file and line. */
  support: string[];
  /** What only a person can say. */
  missing: string[];
  /** A configuration value locates the target in a single brain, which also serves those calls. */
  firm: boolean;
  /** The target the registry already declares for this base with `origin: model`: a person still has to confirm it. */
  declared: string | null;
  /** The question for the person, ready to ask. */
  question: string;
}

export interface Evidence {
  registry: string;
  brains: Array<{ name: string; repos: string[]; connectedTo: string[]; services: Array<{ id: string; endpoints: number; prefixes: Array<{ prefix: string; endpoints: number }> }> }>;
  bases: BaseEvidence[];
  /** What must be asked of a person before declaring connections: one per unconfirmed base, from most to fewest calls. */
  candidates: Candidate[];
  /** With today's communication and connections: how many calls were not joined because they match in more than one brain, per base. */
  disputed: Array<{ from: string; base: string; calls: number; between: string[] }>;
  /**
   * What is joined today without a declared connection: that brain is the only indexed one that serves those calls, which does
   * not prove they go there. Also those of a relative URL (`base` empty), which have no candidate.
   */
  unconfirmed: Array<{ from: string; base: string; toward: string; calls: number; examples: Array<{ endpoint: string; evidence: string }> }>;
  notices: string[];
}

const MAX_BYTES = 400_000;
const TEXT = /\.(?:[cm]?[jt]sx?|php|json|ya?ml|toml|ini|conf|properties|env|example|sample|dist|template|md|sh|gradle|xml|plist)$|(?:^|\/)(?:Dockerfile|Caddyfile|Makefile)[^/]*$/i;
/** Real environment files: they are never opened. Example ones are. */
const IS_ENV = /(?:^|[./_-])env(?:[./_-]|$)/i;
const IS_EXAMPLE = /example|sample|dist|template|defaults/i;
const isSecret = (path: string) => {
  const n = basename(path);
  return IS_ENV.test(n) && !IS_EXAMPLE.test(n) && !/\.(?:[cm]?[jt]sx?|php|md)$/i.test(n);
};
const SECRET_REVEALS = /secret|token|passw|api[_-]?key|private|credential|bearer/i;
const GENERIC = new Set(["env", "process", "import", "meta", "string", "trim", "replace", "this", "config", "const", "window", "location", "origin", "base", "url", "uri", "api", "http", "https", "true", "false", "null", "undefined", "new", "return", "query", "params", "options"]);

/** Identifiers of a base: `${env:VITE_API_URL}` → `VITE_API_URL`; `${getApiBase() || import.meta.env.API}` → `getApiBase`, `API`. */
export function identifiers(base: string): string[] {
  // A base without `${}` that is a variable name (`core_base_url`: an extractor declared it as a host) is also searched for.
  if (!base.includes("${")) return /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/i.test(base) ? [base] : [];
  return [...new Set((base.match(/[A-Za-z_$][\w$]*/g) ?? []).map((x) => x.replace(/^\$/, "")).filter((x) => x.length >= 3 && !GENERIC.has(x.toLowerCase())))].slice(0, 4);
}

/** The text files of some repos, one by one with their content. Never a real environment file or a lock. */
async function byFile(repos: string[], each: (root: string, file: string, text: string) => void): Promise<void> {
  for (const root of repos) {
    let files: string[];
    try {
      files = readRepo(root).files;
    } catch {
      continue;
    }
    for (const a of files) {
      if (!TEXT.test(a) || isSecret(a) || /(?:^|\/)(?:package-lock|pnpm-lock|yarn\.lock|composer\.lock)/.test(a)) continue;
      const abs = join(root, a);
      if ((await stat(abs).then((s) => s.size, () => MAX_BYTES + 1)) > MAX_BYTES) continue;
      each(root, a, await readFile(abs, "utf8").catch(() => ""));
    }
  }
}

async function definitionsIn(repos: string[], names: string[]): Promise<Map<string, Array<{ file: string; text: string | null }>>> {
  const out = new Map<string, Array<{ file: string; text: string | null; weight: number }>>(names.map((n) => [n, []]));
  if (!names.length) return new Map();
  // An all-lowercase name is a base that arrived as a host: in the code it is uppercase (`CORE_BASE_URL`).
  const withoutBox = (n: string) => n === n.toLowerCase();
  const patterns = names.map((n) => ({ n, re: new RegExp(`(?:^|[^\\w$.])${n.replace(/[$]/g, "\\$")}\\s*(?::\\s*[\\w<>\\[\\] |]+)?\\s*[=:(]`, withoutBox(n) ? "i" : "") }));
  await byFile(repos, (root, a, text) => {
    const low = names.some(withoutBox) ? text.toLowerCase() : "";
    if (!names.some((n) => (withoutBox(n) ? low.includes(n) : text.includes(n)))) return;
    text.split(/\r?\n/).forEach((line, i) => {
      for (const { n, re } of patterns) {
        if (!(withoutBox(n) ? line.toLowerCase().includes(n) : line.includes(n)) || !re.test(line)) continue;
        const withUrl = /https?:\/\/|localhost|\d+\.\d+\.\d+\.\d+|:\d{2,5}\b/.test(line);
        out.get(n)!.push({ file: `${basename(root)}/${a}#L${i + 1}`, text: SECRET_REVEALS.test(line) ? null : line.trim().slice(0, 220), weight: (withUrl ? 2 : 0) + (IS_EXAMPLE.test(a) || /compose|docker|\.ya?ml$|config/i.test(a) ? 1 : 0) });
      }
    });
  });
  // First those that carry a URL or a host, and configuration ones; up to 6 per identifier.
  return new Map([...out.entries()].map(([n, xs]) => [n, xs.sort((x, y) => y.weight - x.weight || cmp(x.file, y.file)).slice(0, 6).map(({ file: file, text: text }) => ({ file: file, text: text }))]));
}

/** A URL value that the project writes for a base: in an example file, in configuration or as a default in the code. */
interface Value {
  name: string | null;
  url: string;
  host: string;
  port: string | null;
  /** Where it is written (`repo/path#Ln`), or `null` if it is the default the base itself carries. */
  file: string | null;
}
const URL_EN = /https?:\/\/([a-z0-9][a-z0-9.-]*)(?::(\d{2,5}))?|\b(localhost|\d{1,3}(?:\.\d{1,3}){3}):(\d{2,5})\b/gi;
const IS_LOCAL = /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0)$/i;
const urlsOf = (text: string) => [...text.matchAll(URL_EN)].map((m) => ({ url: m[0], host: (m[1] ?? m[3])!.toLowerCase(), port: m[2] ?? m[4] ?? null }));

/** The values of a base: the default written in it and what each definition assigns it (what follows the name on its line). */
function valuesOf(base: string, definitions: BaseEvidence["definitions"]): Value[] {
  const out: Value[] = urlsOf(base).map((u) => ({ name: null, file: null, ...u }));
  for (const d of definitions) {
    // `localhost` and similar enter as the identifier of a base with a default: they are not a variable with a value.
    if (!d.text || !/[A-Z_]/.test(d.name.replace(/^[a-z]+$/, ""))) continue;
    const i = d.text.toLowerCase().indexOf(d.name.toLowerCase());
    for (const u of urlsOf(d.text.slice(i + d.name.length))) out.push({ name: d.name, file: d.file, ...u });
  }
  const seen = new Set<string>();
  return out.filter((v) => !seen.has(`${v.host}:${v.port}`) && seen.add(`${v.host}:${v.port}`));
}

/** What to search with to find who is behind a value: its host (with the port, if it has one), or the port if the host is the machine itself. */
const needleOf = (v: Value): { type: "host" | "port"; text: string } | null =>
  IS_LOCAL.test(v.host) ? (v.port ? { type: "port", text: v.port } : null) : { type: "host", text: v.port ? `${v.host}:${v.port}` : v.host };
/** A line that says which port a service listens on (not one that uses it to call another). */
const LISTENS = /\bPORT\b|\bport\b\s*[:=)]|listen\s*\(|\bEXPOSE\b|\bports\s*:|--port\b/;

/**
 * A line where a service says it is served on a host (not one that names it to call it): proxy and
 * framework directives that only the serving side writes (`server_name`, `ServerName`, `ALLOWED_HOSTS`, `allowedHosts`,
 * `VIRTUAL_HOST`, Traefik's `Host(...)` rule, Caddy's site block). The list is short on purpose: a
 * URL assigned to a variable (`API_URL=https://host`) is written the same by the service and its client.
 */
const SERVES = /\bserver_name\b|\bServer(?:Name|Alias)\b|\bALLOWED_HOSTS\b|\ballowedHosts\b|\bVIRTUAL_HOST\b|\bHost\s*\(|^\s*(?:https?:\/\/)?[A-Za-z0-9.-]+(?::\d+)?\s*\{\s*$/;

/** Where a needle appears in a brain (up to 3 of each): `locates`, the lines that say the service is there; `names`, the others. */
interface Mention {
  locates: string[];
  names: string[];
}

/**
 * In which brains each needle appears and where. A port, only on the lines where a service says it listens there.
 * A host, on any line that names it, but separately those that say the service is served there: naming it does not
 * locate anyone, because a client of that host also names it.
 */
async function mentionsOf(needles: Array<{ type: "host" | "port"; text: string }>, brains: Array<{ name: string; repos: string[] }>): Promise<Map<string, Map<string, Mention>>> {
  const out = new Map<string, Map<string, Mention>>(needles.map((a) => [`${a.type}:${a.text}`, new Map()]));
  if (!needles.length) return out;
  const withIt = needles.map((a) => ({ ...a, key: `${a.type}:${a.text}`, re: a.type === "port" ? new RegExp(`(?<![\\d.])${a.text}(?!\\d)`) : null }));
  for (const c of brains) {
    await byFile(c.repos, (root, file, text) => {
      const low = text.toLowerCase();
      const here = withIt.filter((a) => low.includes(a.text));
      if (!here.length) return;
      text.split(/\r?\n/).forEach((line, i) => {
        for (const a of here) {
          if (a.re ? !a.re.test(line) || !LISTENS.test(line) : !line.toLowerCase().includes(a.text)) continue;
          const callsByName = out.get(a.key)!;
          const m = callsByName.get(c.name) ?? callsByName.set(c.name, { locates: [], names: [] }).get(c.name)!;
          const list = a.re || SERVES.test(line) ? m.locates : m.names;
          if (list.length < 3) list.push(`${basename(root)}/${file}#L${i + 1}`);
        }
      });
    });
  }
  return out;
}

async function lightOf(name: string, root: string): Promise<LightBrain | null> {
  const read = async (d: string) => Promise.all((await readdir(join(root, d)).catch(() => [] as string[])).filter((n) => n.endsWith(".json")).sort(cmp).map((n) => readFile(join(root, d, n), "utf8")));
  try {
    return lightBrain(name, (await readGraph(root)), await read("_build/extraction"), await read("_build/files"));
  } catch {
    return null;
  }
}

/**
 * What must be asked before declaring connections: one candidate per base that no person confirmed. The
 * suggestion comes from which brains the calls match and from where the values the project writes
 * for that base locate the target (a host where another brain says it is served, a port where another brain listens). It is `firm`
 * only if a value locates it in a single brain, which also serves those calls, and that host or port is not also
 * the caller's. That another brain names the host goes into `support`, but does not locate: a client also names it.
 */
async function candidatesOf(bases: BaseEvidence[], originOf: Map<BaseEvidence, { brain: string; svc: string }>, registry: Registry): Promise<Candidate[]> {
  const open = bases.filter((b) => {
    const o = originOf.get(b)!;
    if (!b.base || b.declared.some((d) => d.origin === "person")) return false;
    // Already declared as a service outside the project: there is nothing to ask (what was answered in words is listed as answered).
    if (registry.external.some((x) => x.origin === "person" && x.of.brain === o.brain && x.of.svc === o.svc && b.base.includes(x.by))) return false;
    return !registry.internal.some((i) => i.of.brain === o.brain && i.of.svc === o.svc && i.by !== null && b.base.includes(i.by));
  });
  const values = new Map(open.map((b) => [b, valuesOf(b.base, b.definitions)]));
  const needles = new Map<string, { type: "host" | "port"; text: string }>();
  for (const vs of values.values()) for (const v of vs) { const a = needleOf(v); if (a) needles.set(`${a.type}:${a.text}`, a); }
  const mentions = await mentionsOf([...needles.values()], registry.brains.map((c) => ({ name: c.name, repos: c.repos.map((r) => r.path) })));
  const howMany = (n: number) => L(`${n} ${n === 1 ? "call" : "calls"}`, `${n} ${n === 1 ? "call" : "calls"}`);
  const out: Candidate[] = [];
  for (const b of open) {
    const o = originOf.get(b)!;
    const ids = identifiers(b.base);
    // `localhost` enters as the identifier of a base with a default value: it is not the variable's name.
    const variables = ids.filter((n) => !/^[a-z]+$/.test(n));
    const name = variables.length ? variables.join(", ") : ids.length ? ids.join(", ") : b.base;
    const options = b.matches.map((c) => c.target);
    const support = b.matches.map((c) => L(`${c.calls} of ${howMany(b.calls)} match ${c.target}${c.onlyThere ? ` (${c.onlyThere} only there)` : ""}`, `${c.calls} de ${howMany(b.calls)} coinciden con ${c.target}${c.onlyThere ? ` (${c.onlyThere} solo ahí)` : ""}`));
    const missing: string[] = [];
    let askedCount = 0;
    // Where the written values locate the target: the brains (other than the caller) that say it is served on the host or that listen on the port.
    const located = new Set<string>();
    // Those that only name the host: it may be the target or just another client, not enough to locate it.
    const onlyNaming: Array<{ brain: string; host: string }> = [];
    let own: { type: "host" | "port"; text: string } | null = null;
    const vs = values.get(b)!;
    for (const v of vs) {
      support.push(v.file ? L(`${v.name} = ${v.url} in ${v.file}`, `${v.name} = ${v.url} en ${v.file}`) : L(`default in the code: ${v.url}`, `valor por defecto en el código: ${v.url}`));
      const a = needleOf(v);
      if (!a) continue;
      for (const [brain, m] of mentions.get(`${a.type}:${a.text}`) ?? []) {
        if (brain === o.brain) {
          // The caller names its target's host (it is defined there): it only counts if it says it is itself there.
          if (m.locates.length) own = a;
          continue;
        }
        // It only counts in a brain that serves some of these calls: another that names the same host may be another client.
        if (!options.some((d) => d.startsWith(`${brain}/`))) continue;
        if (m.locates.length) {
          located.add(brain);
          support.push(a.type === "port" ? L(`${brain} listens on port ${a.text}: ${m.locates[0]}`, `${brain} escucha en el puerto ${a.text}: ${m.locates[0]}`) : L(`${brain} is served at ${a.text}: ${m.locates[0]}`, `a ${brain} se lo sirve en ${a.text}: ${m.locates[0]}`));
        } else {
          // It serves the calls and names the host, but a client of that host that exposes the same paths would too.
          onlyNaming.push({ brain: brain, host: a.text });
          support.push(L(`${brain} names ${a.text}: ${m.names[0]}`, `${brain} nombra ${a.text}: ${m.names[0]}`));
        }
      }
    }
    const byValue = options.filter((d) => located.has(d.slice(0, d.indexOf("/"))));
    if (own && !byValue.length) own = null;
    const declared = b.declared.find((d) => d.origin === "model")?.toward ?? null;
    const [first, second] = b.matches;
    const suggested = byValue.length === 1 ? byValue[0]! : options.length === 1 ? options[0]! : first && first.onlyThere > 0 && first.calls > (second?.calls ?? 0) ? first.target : null;
    const toward = declared ?? suggested;
    const firm = byValue.length === 1 && !own && (declared === null || declared === byValue[0]);
    if (!firm) {
      if (!vs.length && ids.length) missing.push(L(`the value of ${name} in each environment: it is neither in the code nor in an example file, and real environment files are never opened`, `el valor de ${name} en cada entorno: no está en el código ni en un archivo de ejemplo, y los archivos de entorno reales no se abren`));
      else if (vs.length && !byValue.length && onlyNaming.length) for (const n of onlyNaming) missing.push(L(`whether ${n.host} is ${n.brain}: it names that host, but so does a client of it, and nothing says it is served there`, `si ${n.host} es ${n.brain}: nombra ese host, pero también lo nombra un cliente suyo, y nada dice que se lo sirva ahí`));
      else if (vs.length && !byValue.length) missing.push(L(`whether the real value of ${name} is the one written in the project (${vs.map((v) => v.url).join(", ")}): no indexed brain can be placed there`, `si el valor real de ${name} es el que está escrito en el proyecto (${vs.map((v) => v.url).join(", ")}): ningún cerebro indexado se ubica ahí`));
      if (own?.type === "port") missing.push(L(`port ${own.text} is also where ${o.brain} itself listens: the port alone does not tell them apart`, `el puerto ${own.text} es también donde escucha ${o.brain}: el puerto solo no los distingue`));
      if (own?.type === "host") missing.push(L(`${own.text} is also where ${o.brain} itself is served: the host alone does not tell them apart`, `en ${own.text} también se sirve ${o.brain}: el host solo no los distingue`));
      // What follows is asked by the `question` itself: it goes in `missing`, not repeated in its text.
      askedCount = missing.length;
      if (!toward && options.length > 1) missing.push(L(`which one serves these calls: ${options.join(" or ")}`, `cuál atiende estas llamadas: ${options.join(" o ")}`));
      if (!options.length && !declared) missing.push(L("which system serves these calls: no indexed brain exposes them (is its repo missing from the project?)", "qué sistema atiende estas llamadas: ningún cerebro indexado las expone (¿falta su repo en el proyecto?)"));
    }
    const subject = L(`"${name}" (${howMany(b.calls)} from ${b.from})`, `«${name}» (${howMany(b.calls)} desde ${b.from})`);
    const before = missing.slice(0, askedCount);
    const rest = before.length ? L(` Still missing: ${before.join("; ")}.`, ` Falta saber: ${before.join("; ")}.`) : "";
    const question = declared
      ? L(`The registry says ${subject} goes to ${declared}, decided by a model and not confirmed by a person. Is that the relation you expect?${rest}`, `El registro dice que ${subject} va a ${declared}; lo decidió un modelo y ninguna persona lo confirmó. ¿Es la relación que esperás?${rest}`)
      : toward
        ? L(`${subject} looks like it goes to ${toward}. Is that the relation you expect?${rest}`, `${subject} parece ir a ${toward}. ¿Es la relación que esperás?${rest}`)
        : options.length
          ? L(`${subject} could go to ${options.join(" or ")}: which one?${rest}`, `${subject} puede ir a ${options.join(" o ")}: ¿a cuál?${rest}`)
          : L(`${subject} matches no indexed service: what system is it?${rest}`, `${subject} no coincide con ningún servicio indexado: ¿qué sistema es?${rest}`);
    out.push({ from: b.from, base: b.base, calls: b.calls, toward: toward, options: options, support: support, missing: missing, firm: firm, declared: declared, question: question });
  }
  return out.sort((x, y) => y.calls - x.calls || cmp(x.from, y.from) || cmp(x.base, y.base));
}

/** `flowbrain evidence [--brain <name>]`: the report for the whole registry, or only the calls that leave one brain. */
export async function evidence(registry: Registry, only?: string): Promise<Evidence> {
  const notices: string[] = [];
  const light: LightBrain[] = [];
  for (const c of registry.brains) {
    const l = await lightOf(c.name, c.root);
    if (l) light.push(l);
    else notices.push(`brain ${c.name} is not indexed: run flowbrain brains apply ${c.name}`);
  }
  const svcOf = (ep: string) => ep.slice(0, ep.indexOf(":"));
  const bases: BaseEvidence[] = [];
  /** For each base, the brain and service that call: to build the candidates. */
  const originOf = new Map<BaseEvidence, { brain: string; svc: string }>();
  for (const o of light) {
    if (only && o.name !== only) continue;
    const groups = new Map<string, typeof o.pending>();
    for (const p of o.pending) {
      const k = `${p.from}\u0000${p.base}`;
      groups.set(k, [...(groups.get(k) ?? []), p]);
    }
    const repos = registry.brain(o.name)!.repos.map((r) => r.path);
    const defs = await definitionsIn(repos, [...new Set([...groups.keys()].flatMap((k) => identifiers(k.slice(k.indexOf("\u0000") + 1))))]);
    for (const [k, ps] of groups) {
      const svc = k.slice(0, k.indexOf("\u0000")), base = k.slice(k.indexOf("\u0000") + 1);
      const by = new Map<string, { calls: number; onlyThere: number }>();
      let withoutTarget = 0;
      for (const p of ps) {
        const hits = [...new Set(light.filter((d) => d.name !== o.name).flatMap((d) => {
          const cs = handlingEndpoints(d, p.method, p.path, null);
          return cs.length === 1 ? [`${d.name}/${svcOf(cs[0]!.id)}`] : [];
        }))];
        if (!hits.length) withoutTarget++;
        for (const h of hits) {
          const x = by.get(h) ?? { calls: 0, onlyThere: 0 };
          x.calls++;
          if (hits.length === 1) x.onlyThere++;
          by.set(h, x);
        }
      }
      const b: BaseEvidence = {
        from: `${o.name}/${svc}`,
        base,
        calls: ps.length,
        examples: ps.slice(0, 3).map((p) => ({ call: `${p.method} ${p.path}`, evidence: p.evidence })),
        matches: [...by.entries()].map(([target, x]) => ({ target: target, ...x })).sort((a, b) => b.calls - a.calls || cmp(a.target, b.target)),
        noTarget: withoutTarget,
        definitions: identifiers(base).flatMap((n) => (defs.get(n) ?? []).map((d) => ({ name: n, ...d }))),
        declared: registry.connections.filter((c) => c.from.brain === o.name && c.from.svc === svc && (c.by === null || base.includes(c.by))).map((c) => ({ toward: `${c.toward.brain}/${c.toward.svc}`, by: c.by, origin: c.origin })),
      };
      bases.push(b);
      originOf.set(b, { brain: o.name, svc });
    }
  }
  const candidates = await candidatesOf(bases, originOf, registry);
  bases.sort((a, b) => cmp(a.from, b.from) || b.calls - a.calls || cmp(a.base, b.base));
  const disp = new Map<string, { from: string; base: string; calls: number; between: Set<string> }>();
  const joined = registryCrossings(light, registry.connected, registry.connections, registry.internal, registry.external);
  const baseAt = new Map(light.flatMap((l) => l.pending.map((p) => [`${l.name} ${p.evidence}`, p.base] as const)));
  const loose = new Map<string, Evidence["unconfirmed"][number]>();
  for (const c of joined.crossings) {
    if (c.declared || (only && c.from.brain !== only)) continue;
    const x = { from: `${c.from.brain}/${c.from.svc}`, base: baseAt.get(`${c.from.brain} ${c.from.evidence}`) ?? "", toward: `${c.toward.brain}/${svcOf(c.toward.endpoint)}`, calls: 0, examples: [] };
    const k = `${x.from}\u0000${x.base}\u0000${x.toward}`;
    const v = loose.get(k) ?? loose.set(k, x).get(k)!;
    v.calls++;
    if (v.examples.length < 3) v.examples.push({ endpoint: c.toward.endpoint, evidence: c.from.evidence });
  }
  for (const d of joined.acrossBrains) {
    if (only && d.brain !== only) continue;
    const k = `${d.brain}/${d.svc}\u0000${d.base}`;
    const x = disp.get(k) ?? { from: `${d.brain}/${d.svc}`, base: d.base, calls: 0, between: new Set<string>() };
    x.calls++;
    for (const c of d.candidates) x.between.add(c.slice(0, c.indexOf("/")));
    disp.set(k, x);
  }
  return {
    registry: registry.folder,
    brains: registry.brains.map((c) => {
      const l = light.find((x) => x.name === c.name);
      const bySvc = new Map<string, string[]>();
      for (const e of l?.endpoints ?? []) bySvc.set(e.svc, [...(bySvc.get(e.svc) ?? []), e.path]);
      return {
        name: c.name,
        repos: c.repos.map((r) => r.path),
        connectedTo: registry.neighbors(c.name).map((v) => v.name),
        services: [...bySvc.entries()].sort((a, b) => cmp(a[0], b[0])).map(([id, paths]) => {
          const pre = new Map<string, number>();
          for (const r of paths) pre.set(`/${r.split("/").filter(Boolean)[0] ?? ""}`, (pre.get(`/${r.split("/").filter(Boolean)[0] ?? ""}`) ?? 0) + 1);
          return { id, endpoints: paths.length, prefixes: [...pre.entries()].map(([prefix, endpoints]) => ({ prefix: prefix, endpoints })).sort((a, b) => b.endpoints - a.endpoints || cmp(a.prefix, b.prefix)).slice(0, 4) };
        }),
      };
    }),
    bases,
    candidates: candidates,
    disputed: [...disp.values()].map((x) => ({ from: x.from, base: x.base, calls: x.calls, between: [...x.between].sort(cmp) })).sort((a, b) => b.calls - a.calls || cmp(a.from, b.from)),
    unconfirmed: [...loose.values()].sort((a, b) => b.calls - a.calls || cmp(a.from, b.from) || cmp(a.base, b.base) || cmp(a.toward, b.toward)),
    notices: notices,
  };
}
