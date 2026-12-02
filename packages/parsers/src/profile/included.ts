import type { FileBase, BaseCall } from "../base/types.js";
import { dependenciesByFolder } from "../effects.js";
import { packageOf, type RawEndpoint, type Extraction, type SourceRepo } from "../types.js";
import type { RuleReport } from "./apply.js";
import type { Profile } from "./format.js";
import { plural, singular } from "./template.js";

/**
 * Frameworks FlowBrain recognizes on its own (dec. 286), written in the same format as a project profile: they are
 * framework conventions, not the project's, so they apply to any repo that declares it in its manifest and what they
 * contribute comes out with origin `parser`. The project profile is applied afterwards and may complete them. They also
 * serve as an example of rules for whoever writes a profile.
 */
export interface Framework {
  name: string;
  /** Activated if some repo dependency matches (in lowercase). */
  dependencies: RegExp;
  profile: Profile;
}

const MIN_VERBS = "*.get|*.post|*.put|*.patch|*.delete|*.head|*.options";

export const FRAMEWORKS: Framework[] = [
  {
    name: "fastapi",
    dependencies: /^fastapi$/,
    profile: {
      version: 1,
      rules: [
        { id: "fastapi-paths", type: "endpoint", annotation: MIN_VERBS, verb: "{name|uppercase}", path: ["{a0}", "{a.path}"], prefix: "{origin.a.prefix}" },
      ],
    },
  },
  {
    name: "flask",
    dependencies: /^flask$/,
    profile: {
      version: 1,
      rules: [
        { id: "flask-route", type: "endpoint", annotation: "*.route", verb: "{a.methods|first_in_list|uppercase|if_empty:GET}", path: ["{a0}", "{a.rule}"], prefix: "{origin.a.url_prefix}" },
        { id: "flask-verbs", type: "endpoint", annotation: MIN_VERBS, verb: "{name|uppercase}", path: "{a0}", prefix: "{origin.a.url_prefix}" },
      ],
    },
  },
  {
    // The URLs are read by code (`djangoRoutes`): `urlpatterns` is a list of `path(…)`, `re_path(…)` and `include(…)`.
    name: "django",
    dependencies: /^django$/,
    profile: { version: 1, rules: [] },
  },
  {
    name: "celery",
    dependencies: /^celery$/,
    profile: { version: 1, rules: [{ id: "celery-tasks", type: "entry", entry: "QUEUE", annotation: "shared_task|*.task", name: ["{a.queue}", "{symbol}"] }] },
  },
  {
    name: "spring",
    dependencies: /^org\.springframework(\.boot)?:spring-(boot-starter-web|webmvc|boot-starter-webflux|webflux)/,
    profile: {
      version: 1,
      rules: [
        {
          id: "spring-mappings",
          type: "endpoint",
          annotation: "GetMapping|PostMapping|PutMapping|DeleteMapping|PatchMapping",
          verb: "{name|no_suffix:Mapping|uppercase}",
          path: ["{a.value}", "{a.path}", "{a0}", "/"],
          prefix: ["{class@RequestMapping.a.value}", "{class@RequestMapping.a.path}", "{class@RequestMapping.a0}"],
        },
        {
          id: "spring-request-mapping",
          type: "endpoint",
          annotation: "RequestMapping",
          in: { type: "method" },
          verb: "{a.method|last|if_empty:GET}",
          path: ["{a.value}", "{a.path}", "{a0}", "/"],
          prefix: ["{class@RequestMapping.a.value}", "{class@RequestMapping.a.path}", "{class@RequestMapping.a0}"],
        },
        { id: "spring-scheduled", type: "entry", entry: "CRON", annotation: "Scheduled", name: "{class}.{method}", schedule: ["{a.cron}", "every {a.fixedRate} ms", "every {a.fixedDelay} ms"] },
      ],
    },
  },
  {
    name: "spring-amqp",
    dependencies: /spring-(boot-starter-amqp|rabbit)/,
    profile: { version: 1, rules: [{ id: "spring-rabbit", type: "entry", entry: "QUEUE", annotation: "RabbitListener", name: ["{a.queues|first_in_list}", "{a0}"] }] },
  },
  {
    name: "spring-kafka",
    dependencies: /spring-kafka/,
    profile: { version: 1, rules: [{ id: "spring-kafka", type: "entry", entry: "QUEUE", annotation: "KafkaListener", name: ["{a.topics|first_in_list}", "{a0}"] }] },
  },
  {
    name: "aspnet",
    dependencies: /^(microsoft\.net\.sdk\.web|microsoft\.aspnetcore\.app|microsoft\.aspnetcore\.)/,
    profile: {
      version: 1,
      rules: [
        {
          id: "aspnet-attributes",
          type: "endpoint",
          annotation: "HttpGet|HttpPost|HttpPut|HttpDelete|HttpPatch",
          verb: "{name|no_prefix:Http|uppercase}",
          path: ["{a0}", "{a.template}", "/"],
          prefix: "{class@Route.a0|replace:[controller]:$controller}",
        },
        { id: "aspnet-minimal", type: "endpoint", call: "*.MapGet|*.MapPost|*.MapPut|*.MapDelete|*.MapPatch", when: { "{a0}": "/*" }, verb: "{name|no_prefix:Map|uppercase}", path: "{a0}", handler: "{a1}", prefix: "{origin.a0}" },
      ],
    },
  },
  {
    name: "chi",
    dependencies: /^github\.com\/go-chi\/chi/,
    profile: {
      version: 1,
      rules: [{ id: "chi-paths", type: "endpoint", call: "*.Get|*.Post|*.Put|*.Delete|*.Patch|*.Head|*.Options", when: { "{a0}": "/*" }, verb: "{name|uppercase}", path: "{a0}", handler: "{a-1}", group: "*.Route" }],
    },
  },
  {
    // `http.HandleFunc("/x", h)`, `mux.Handle("GET /x/{id}", h)`: the Go 1.22 pattern may carry the method. Without a
    // method the handler serves any; it is registered as GET (the bench convention, dec. 296).
    name: "net-http",
    dependencies: /^go:net\/http$/,
    profile: {
      version: 1,
      rules: [
        {
          id: "net-http-paths",
          type: "endpoint",
          call: "http.HandleFunc|http.Handle|*.HandleFunc|*.Handle",
          when: { "{a0}": "/*|GET /*|POST /*|PUT /*|PATCH /*|DELETE /*|HEAD /*|OPTIONS /*" },
          verb: "{a0|pattern_method|if_empty:GET}",
          path: "{a0|pattern_path}",
          handler: "{a-1}",
        },
      ],
    },
  },
  {
    name: "gin-echo-fiber",
    dependencies: /^github\.com\/(gin-gonic\/gin|labstack\/echo|gofiber\/fiber)/,
    profile: {
      version: 1,
      rules: [{ id: "gin-paths", type: "endpoint", call: "*.GET|*.POST|*.PUT|*.DELETE|*.PATCH|*.Get|*.Post|*.Put|*.Delete|*.Patch", when: { "{a0}": "/*|" }, verb: "{name|uppercase}", path: "{a0}", handler: "{a-1}", prefix: "{origin.a0}" }],
    },
  },
  {
    name: "rails-jobs",
    dependencies: /^(rails|activejob)$/,
    profile: { version: 1, rules: [{ id: "rails-jobs", type: "entry", entry: "QUEUE", annotation: "queue_as", name: "{a0|symbol}", handler: "{class}.perform" }] },
  },
];

/** The frameworks a repo declares, by its manifests. */
export function repoFrameworks(repo: SourceRepo): Framework[] {
  const deps = new Set([...dependenciesByFolder(repo).values()].flatMap((s) => [...s]));
  // `net/http` belongs to the standard library: it does not appear in `go.mod`; it applies to any repo with Go code
  // (dec. 296).
  if (repo.files.some((a) => a.endsWith(".go"))) deps.add("go:net/http");
  return FRAMEWORKS.filter((f) => [...deps].some((d) => f.dependencies.test(d)));
}

// ---------------------------------------------------------------- Rails

const ACTIONS: Array<{ action: string; method: string; suffix: string; member: boolean }> = [
  { action: "index", method: "GET", suffix: "", member: false },
  { action: "create", method: "POST", suffix: "", member: false },
  { action: "new", method: "GET", suffix: "/new", member: false },
  { action: "show", method: "GET", suffix: "", member: true },
  { action: "edit", method: "GET", suffix: "/edit", member: true },
  { action: "update", method: "PATCH", suffix: "", member: true },
  { action: "update", method: "PUT", suffix: "", member: true },
  { action: "destroy", method: "DELETE", suffix: "", member: true },
];
const symbols = (text: string) => [...text.matchAll(/:(\w+)|["'](\w+)["']/g)].map((m) => m[1] ?? m[2]!);
const lit = (l: BaseCall, i = 0) => {
  const a = l.args.filter((x) => x.key === undefined)[i];
  return a ? (a.literal ?? a.text).replace(/^:/, "").replace(/^["']|["']$/g, "") : null;
};
const key = (l: BaseCall, k: string) => l.args.find((a) => a.key === k);
const pascal = (s: string) => s.split(/[_/]/).filter(Boolean).map((p) => p[0]!.toUpperCase() + p.slice(1)).join("");

/**
 * Rails `config/routes.rb` (dec. 286): `resources`/`resource` (with `only`/`except` and nested), `namespace`, `scope`,
 * `get/post/put/patch/delete "x", to: "c#a"` and `root`. It is code of its own and not a format rule because
 * `resources` expands to several actions by convention. The handler is `<Controller>Controller.<action>`.
 */
export function railsRoutes(repo: SourceRepo, x: Extraction, bases: FileBase[]): RuleReport | null {
  const b = bases.find((y) => /(^|\/)config\/routes\.rb$/.test(y.path));
  if (!b) return null;
  const inf: RuleReport = { id: "rails-routes", type: "endpoint", origin: "parser", source: "rails", matches: 0, contributions: 0, confirms: 0, evidence: [], problems: [], status: "ok" };
  const symbolsOf = new Map(x.files.flatMap((a) => a.symbols.map((s) => [s.name, { file: a.path, line: s.line }] as const)));
  const containers = (l: BaseCall) => b.calls.filter((g) => g !== l && g.end !== undefined && g.line < l.line && g.end >= l.line && /^(namespace|scope|resources|resource)$/.test(g.name) && !g.receiver).sort((p, q) => p.line - q.line);
  const add = (l: BaseCall, method: string, path: string, controller: string, action: string) => {
    const h = symbolsOf.get(`${pascal(controller.split("/").pop()!)}Controller.${action}`);
    const e: RawEndpoint = { package: packageOf(repo, b.path), method, path: path.replace(/\/+/g, "/").replace(/(.)\/$/, "$1") || "/", request: null, response: null, file: h?.file ?? b.path, line: h?.line ?? l.line, ...(h ? { declared: { file: b.path, line: l.line } } : {}) };
    if (!h) inf.problems.push(`${b.path}#L${l.line}: no ${pascal(controller.split("/").pop()!)}Controller#${action} in the repo`);
    if (x.endpoints.some((y) => y.package === e.package && y.method === method && y.path === e.path)) {
      inf.confirms++;
      return;
    }
    x.endpoints.push(e);
    inf.contributions++;
  };
  for (const l of b.calls) {
    if (l.receiver || l.from) continue;
    const pre: string[] = [];
    const module: string[] = [];
    for (const g of containers(l)) {
      const n = lit(g);
      if (!n) continue;
      if (g.name === "namespace") {
        pre.push(n);
        module.push(n);
      } else if (g.name === "scope") pre.push((key(g, "path")?.literal ?? n).replace(/^\//, ""));
      else if (g.name === "resources") pre.push(`${n}/{${singular(n)}_id}`);
      else if (g.name === "resource") pre.push(n);
    }
    const prefix = "/" + pre.join("/");
    if (l.name === "resources" || l.name === "resource") {
      const n = lit(l);
      if (!n) continue;
      inf.matches++;
      inf.evidence.push(`${b.path}#L${l.line}`);
      const only = key(l, "only");
      const except = key(l, "except");
      const solo = only ? symbols(only.text) : null;
      const less = except ? symbols(except.text) : [];
      const singularR = l.name === "resource";
      const controller = [...module, key(l, "controller")?.literal ?? (singularR ? plural(n) : n)].join("/");
      for (const a of ACTIONS) {
        if ((solo && !solo.includes(a.action)) || less.includes(a.action)) continue;
        if (singularR && a.action === "index") continue;
        const path = `${prefix}/${n}${a.member && !singularR ? `/{id}` : ""}${a.suffix}`;
        add(l, a.method, path, controller, a.action);
      }
    } else if (/^(get|post|put|patch|delete|root)$/.test(l.name)) {
      const to = l.name === "root" ? (key(l, "to")?.literal ?? lit(l)) : key(l, "to")?.literal;
      const path = l.name === "root" ? "" : lit(l);
      if (!to || !to.includes("#") || path === null) continue;
      inf.matches++;
      inf.evidence.push(`${b.path}#L${l.line}`);
      const [c, a] = to.split("#") as [string, string];
      add(l, l.name === "root" ? "GET" : l.name.toUpperCase(), `${prefix}/${path.replace(/^\//, "").replace(/:(\w+)/g, "{$1}")}`, [...module, c].join("/"), a);
    }
  }
  inf.status = inf.matches === 0 ? "no_matches" : inf.problems.length ? "with_problems" : "ok";
  return inf;
}

// ---------------------------------------------------------------- Python mounts

/**
 * `app.include_router(patients.router, prefix="/api/v1")` (FastAPI) and `app.register_blueprint(bp, url_prefix="/x")`
 * (Flask): the mount prefix is added to that router's paths, also in a chain (a router mounted on another that is
 * itself mounted). Before, only the `APIRouter`'s own `prefix` was composed (dec. 286 left it out; dec. 296).
 */
export function pythonMounts(repo: SourceRepo, x: Extraction, bases: FileBase[]): RuleReport | null {
  const py = bases.filter((b) => b.language === "python");
  const inf: RuleReport = { id: "python-mounts", type: "endpoint", origin: "parser", source: "fastapi/flask", matches: 0, contributions: 0, confirms: 0, evidence: [], problems: [], status: "ok" };
  const moduleFile = (m: string) => {
    const r = m.replace(/\./g, "/");
    return repo.files.find((a) => a.endsWith(`${r}.py`) && (a === `${r}.py` || a.endsWith(`/${r}.py`))) ?? repo.files.find((a) => a.endsWith(`${r}/__init__.py`)) ?? null;
  };
  /** Which file and variable `patients.router` or `router` (imported) refers to in file `b`. */
  const target = (b: FileBase, text: string): { file: string; variable: string } | null => {
    const t = text.trim();
    const m = /^([A-Za-z_]\w*)\.([A-Za-z_]\w*)$/.exec(t);
    if (m) {
      for (const i of b.imports) {
        const n = i.names.find((y) => y.alias === m[1] || (!y.alias && y.name === m[1]));
        if (n) {
          const a = moduleFile(`${i.module}.${n.name}`);
          if (a) return { file: a, variable: m[2]! };
        }
        if (!i.names.length && (i.alias ?? i.module.split(".").pop()) === m[1]) {
          const a = moduleFile(i.module);
          if (a) return { file: a, variable: m[2]! };
        }
      }
      return null;
    }
    if (/^[A-Za-z_]\w*$/.test(t)) {
      for (const i of b.imports) {
        const n = i.names.find((y) => (y.alias || y.name) === t);
        const a = n ? moduleFile(i.module) : null;
        if (a && n) return { file: a, variable: n.name };
      }
      return py.some((y) => y.path === b.path && y.calls.some((l) => l.assignedTo === t)) ? { file: b.path, variable: t } : null;
    }
    return null;
  };
  type Mount = { file: string; variable: string; prefix: string; from: string; receiver: string };
  const mounts: Mount[] = [];
  for (const b of py) {
    for (const l of b.calls) {
      if (l.name !== "include_router" && l.name !== "register_blueprint") continue;
      const a0 = l.args.find((a) => !a.key);
      const pre = l.args.find((a) => a.key === "prefix" || a.key === "url_prefix")?.literal;
      if (!a0 || pre === undefined) continue;
      inf.matches++;
      inf.evidence.push(`${b.path}#L${l.line}`);
      const d = target(b, a0.text);
      if (!d) {
        inf.problems.push(`${b.path}#L${l.line}: could not tell which router "${a0.text}" is`);
        continue;
      }
      mounts.push({ ...d, prefix: pre, from: b.path, receiver: (l.receiver ?? "").split(".")[0]! });
    }
  }
  if (!mounts.length) return inf.matches ? { ...inf, status: "with_problems" } : null;
  /** Total prefix of a router: that of its mount plus that of the router where it is mounted, in a chain. */
  const total = (file: string, variable: string, seen = new Set<string>()): string | null => {
    const k = `${file}#${variable}`;
    if (seen.has(k)) return null;
    seen.add(k);
    const m = mounts.find((y) => y.file === file && y.variable === variable);
    if (!m) return null;
    const up = total(m.from, m.receiver, seen);
    return `${up ?? ""}/${m.prefix}`.replace(/\/+/g, "/").replace(/(.)\/$/, "$1");
  };
  // Each endpoint of a mounted router's file: by the receiver of its decorator (`@router.get`).
  for (const b of py) {
    for (const s of b.symbols) {
      for (const an of s.annotations) {
        const recv = /^([A-Za-z_]\w*)\.(?:get|post|put|patch|delete|head|options|api_route|route)$/.exec(an.name)?.[1];
        if (!recv) continue;
        const pre = total(b.path, recv);
        if (!pre || pre === "/") continue;
        for (const e of x.endpoints) {
          if ((e.declared?.file ?? e.file) !== b.path || e.line !== s.line || e.rule) continue;
          if (e.path === pre || e.path.startsWith(`${pre}/`)) continue;
          e.path = `${pre}${e.path === "/" ? "" : e.path}`;
          inf.contributions++;
        }
      }
    }
  }
  inf.status = inf.problems.length ? "with_problems" : "ok";
  return inf;
}

// ---------------------------------------------------------------- Django

const METHODS_VIEW = ["get", "post", "put", "patch", "delete", "head", "options"];

/**
 * Django `urls.py` (dec. 296): `path("x/<int:id>/", views.fn)`, `re_path(r"^x/(?P<id>\d+)/$", …)`, `path("api/",
 * include("app.urls"))` composed in a chain from the `urls.py` nobody includes. A class view (`X.as_view()`) gives one
 * endpoint per HTTP method it defines; a function view, those of `@require_http_methods`, `@api_view` or
 * `@require_GET`/`@require_POST`, and if it says nothing, GET (it serves any; the same convention as `net/http`).
 */
export function djangoRoutes(repo: SourceRepo, x: Extraction, bases: FileBase[]): RuleReport | null {
  const py = bases.filter((b) => b.language === "python");
  const urls = py.filter((b) => /(^|\/)urls\.py$/.test(b.path));
  if (!urls.length) return null;
  const inf: RuleReport = { id: "django-urls", type: "endpoint", origin: "parser", source: "django", matches: 0, contributions: 0, confirms: 0, evidence: [], problems: [], status: "ok" };
  const module = (m: string) => {
    const r = m.replace(/\./g, "/");
    return urls.find((b) => b.path === `${r}.py` || b.path.endsWith(`/${r}.py`)) ?? null;
  };
  const lit2 = (t: string | undefined) => (t ? /^[rbuRBU]*["']([^"']*)["']$/.exec(t.trim())?.[1] ?? null : null);
  const convert = (r: string, regex: boolean) =>
    regex
      ? r.replace(/^\^/, "").replace(/\$$/, "").replace(/\(\?P<(\w+)>[^)]*\)/g, "{$1}").replace(/\\/g, "")
      : r.replace(/<(?:\w+:)?(\w+)>/g, "{$1}");
  type Entry = { file: string; line: number; path: string; target: string | null; includes: string | null; regex: boolean };
  const entries = new Map<string, Entry[]>();
  const included = new Set<string>();
  for (const b of urls) {
    const isMatch: Entry[] = [];
    for (const l of b.calls) {
      if ((l.name !== "path" && l.name !== "re_path" && l.name !== "url") || l.receiver) continue;
      const r = lit2(l.args[0]?.text);
      const v = l.args[1]?.text.trim();
      if (r === null || !v) continue;
      const inc = /^include\(\s*["']([\w.]+)["']/.exec(v)?.[1] ?? null;
      if (inc) {
        const m = module(inc);
        if (m) included.add(m.path);
        else inf.problems.push(`${b.path}#L${l.line}: include("${inc}") is not a urls.py of the repo`);
      }
      isMatch.push({ file: b.path, line: l.line, path: convert(r, l.name !== "path"), target: inc ? null : v, includes: inc ? (module(inc)?.path ?? null) : null, regex: l.name !== "path" });
    }
    entries.set(b.path, isMatch);
  }
  const symbolsOf = new Map<string, Array<{ file: string; s: (typeof py)[number]["symbols"][number] }>>();
  for (const b of py) for (const s of b.symbols) symbolsOf.set(s.name, [...(symbolsOf.get(s.name) ?? []), { file: b.path, s }]);
  const add = (e: Entry, method: string, path: string, h: { file: string; line: number } | null) => {
    const r = path.replace(/\/+/g, "/").replace(/(.)\/$/, "$1") || "/";
    const ep: RawEndpoint = { package: packageOf(repo, e.file), method, path: r.startsWith("/") ? r : `/${r}`, request: null, response: null, file: h?.file ?? e.file, line: h?.line ?? e.line, ...(h ? { declared: { file: e.file, line: e.line } } : {}) };
    if (x.endpoints.some((y) => y.package === ep.package && y.method === method && y.path === ep.path)) {
      inf.confirms++;
      return;
    }
    x.endpoints.push(ep);
    inf.contributions++;
  };
  /** The symbol of a view (`views.list`, `UserView.as_view()`, `list`): by name, preferring the same app. */
  const view = (fromCommit: string, text: string) => {
    const cls = /^([\w.]+)\.as_view\(/.exec(text)?.[1]?.split(".").pop();
    const n = cls ?? text.split("(")[0]!.split(".").pop()!;
    const cands = symbolsOf.get(n) ?? [];
    const app = fromCommit.replace(/[^/]+$/, "");
    return { class: !!cls, hit: cands.find((c) => c.file.startsWith(app)) ?? (cands.length === 1 ? cands[0] : undefined) };
  };
  const walk = (file: string, prefix: string, seen: Set<string>) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const e of entries.get(file) ?? []) {
      const path = `${prefix}/${e.path}`;
      if (e.includes) {
        walk(e.includes, path, new Set(seen));
        continue;
      }
      inf.matches++;
      inf.evidence.push(`${e.file}#L${e.line}`);
      const { class: cls, hit } = view(e.file, e.target!);
      if (!hit) {
        inf.problems.push(`${e.file}#L${e.line}: the view "${e.target}" is not a symbol of the repo`);
        add(e, "GET", path, null);
        continue;
      }
      if (cls) {
        const methods = METHODS_VIEW.flatMap((m) => (symbolsOf.get(`${hit.s.name}.${m}`) ?? []).filter((c) => c.file === hit.file).map((c) => ({ m, c })));
        for (const { m, c } of methods) add(e, m.toUpperCase(), path, { file: c.file, line: c.s.line });
        if (!methods.length) inf.problems.push(`${e.file}#L${e.line}: ${hit.s.name} defines no HTTP method of its own (it may inherit them)`);
        continue;
      }
      const decl = hit.s.annotations.map((a) => {
        const list = a.args[0]?.text ?? "";
        if (/^(?:require_http_methods|api_view)$/.test(a.name.split(".").pop()!)) return [...list.matchAll(/["'](\w+)["']/g)].map((m) => m[1]!.toUpperCase());
        const solo = /^require_(GET|POST|safe)$/.exec(a.name.split(".").pop()!)?.[1];
        return solo ? (solo === "safe" ? ["GET", "HEAD"] : [solo]) : [];
      }).flat();
      for (const m of decl.length ? decl : ["GET"]) add(e, m, path, { file: hit.file, line: hit.s.line });
    }
  };
  for (const b of urls) if (!included.has(b.path)) walk(b.path, "", new Set());
  inf.status = inf.matches === 0 ? "no_matches" : inf.problems.length ? "with_problems" : "ok";
  return inf;
}
