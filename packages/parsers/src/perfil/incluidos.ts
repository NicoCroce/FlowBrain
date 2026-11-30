import type { BaseArchivo, LlamadaBase } from "../base/tipos.js";
import { dependenciasPorCarpeta } from "../efectos.js";
import { paqueteDe, type EndpointCrudo, type Extraccion, type RepoFuente } from "../tipos.js";
import type { InformeRegla } from "./aplicar.js";
import type { Perfil } from "./formato.js";
import { plural, singular } from "./plantilla.js";

/**
 * Frameworks que FlowBrain reconoce solo (dec. 286), escritos con el mismo formato que el perfil de un proyecto: son
 * convenciones del framework, no del proyecto, así que valen para cualquier repo que lo declare en su manifiesto y
 * lo que aportan sale con origen `parser`. El perfil del proyecto se aplica después y puede completarlos. Sirven
 * también de ejemplo de reglas para quien escribe un perfil.
 */
export interface Framework {
  nombre: string;
  /** Se activa si alguna dependencia del repo coincide (en minúsculas). */
  dependencias: RegExp;
  perfil: Perfil;
}

const VERBOS_MIN = "*.get|*.post|*.put|*.patch|*.delete|*.head|*.options";

export const FRAMEWORKS: Framework[] = [
  {
    nombre: "fastapi",
    dependencias: /^fastapi$/,
    perfil: {
      version: 1,
      reglas: [
        { id: "fastapi-rutas", tipo: "endpoint", anotacion: VERBOS_MIN, verbo: "{nombre|mayusculas}", ruta: ["{a0}", "{a.path}"], prefijo: "{origen.a.prefix}" },
      ],
    },
  },
  {
    nombre: "flask",
    dependencias: /^flask$/,
    perfil: {
      version: 1,
      reglas: [
        { id: "flask-route", tipo: "endpoint", anotacion: "*.route", verbo: "{a.methods|primero_de_lista|mayusculas|si_vacio:GET}", ruta: ["{a0}", "{a.rule}"], prefijo: "{origen.a.url_prefix}" },
        { id: "flask-verbos", tipo: "endpoint", anotacion: VERBOS_MIN, verbo: "{nombre|mayusculas}", ruta: "{a0}", prefijo: "{origen.a.url_prefix}" },
      ],
    },
  },
  {
    // Las URLs se leen por código (`rutasDjango`): `urlpatterns` es una lista de `path(…)`, `re_path(…)` e `include(…)`.
    nombre: "django",
    dependencias: /^django$/,
    perfil: { version: 1, reglas: [] },
  },
  {
    nombre: "celery",
    dependencias: /^celery$/,
    perfil: { version: 1, reglas: [{ id: "celery-tareas", tipo: "entrada", entrada: "COLA", anotacion: "shared_task|*.task", nombre: ["{a.queue}", "{simbolo}"] }] },
  },
  {
    nombre: "spring",
    dependencias: /^org\.springframework(\.boot)?:spring-(boot-starter-web|webmvc|boot-starter-webflux|webflux)/,
    perfil: {
      version: 1,
      reglas: [
        {
          id: "spring-mappings",
          tipo: "endpoint",
          anotacion: "GetMapping|PostMapping|PutMapping|DeleteMapping|PatchMapping",
          verbo: "{nombre|sin_sufijo:Mapping|mayusculas}",
          ruta: ["{a.value}", "{a.path}", "{a0}", "/"],
          prefijo: ["{clase@RequestMapping.a.value}", "{clase@RequestMapping.a.path}", "{clase@RequestMapping.a0}"],
        },
        {
          id: "spring-request-mapping",
          tipo: "endpoint",
          anotacion: "RequestMapping",
          en: { tipo: "metodo" },
          verbo: "{a.method|ultimo|si_vacio:GET}",
          ruta: ["{a.value}", "{a.path}", "{a0}", "/"],
          prefijo: ["{clase@RequestMapping.a.value}", "{clase@RequestMapping.a.path}", "{clase@RequestMapping.a0}"],
        },
        { id: "spring-scheduled", tipo: "entrada", entrada: "CRON", anotacion: "Scheduled", nombre: "{clase}.{metodo}", horario: ["{a.cron}", "cada {a.fixedRate} ms", "cada {a.fixedDelay} ms"] },
      ],
    },
  },
  {
    nombre: "spring-amqp",
    dependencias: /spring-(boot-starter-amqp|rabbit)/,
    perfil: { version: 1, reglas: [{ id: "spring-rabbit", tipo: "entrada", entrada: "COLA", anotacion: "RabbitListener", nombre: ["{a.queues|primero_de_lista}", "{a0}"] }] },
  },
  {
    nombre: "spring-kafka",
    dependencias: /spring-kafka/,
    perfil: { version: 1, reglas: [{ id: "spring-kafka", tipo: "entrada", entrada: "COLA", anotacion: "KafkaListener", nombre: ["{a.topics|primero_de_lista}", "{a0}"] }] },
  },
  {
    nombre: "aspnet",
    dependencias: /^(microsoft\.net\.sdk\.web|microsoft\.aspnetcore\.app|microsoft\.aspnetcore\.)/,
    perfil: {
      version: 1,
      reglas: [
        {
          id: "aspnet-atributos",
          tipo: "endpoint",
          anotacion: "HttpGet|HttpPost|HttpPut|HttpDelete|HttpPatch",
          verbo: "{nombre|sin_prefijo:Http|mayusculas}",
          ruta: ["{a0}", "{a.template}", "/"],
          prefijo: "{clase@Route.a0|reemplazar:[controller]:$controlador}",
        },
        { id: "aspnet-minimal", tipo: "endpoint", llamada: "*.MapGet|*.MapPost|*.MapPut|*.MapDelete|*.MapPatch", si: { "{a0}": "/*" }, verbo: "{nombre|sin_prefijo:Map|mayusculas}", ruta: "{a0}", handler: "{a1}", prefijo: "{origen.a0}" },
      ],
    },
  },
  {
    nombre: "chi",
    dependencias: /^github\.com\/go-chi\/chi/,
    perfil: {
      version: 1,
      reglas: [{ id: "chi-rutas", tipo: "endpoint", llamada: "*.Get|*.Post|*.Put|*.Delete|*.Patch|*.Head|*.Options", si: { "{a0}": "/*" }, verbo: "{nombre|mayusculas}", ruta: "{a0}", handler: "{a-1}", grupo: "*.Route" }],
    },
  },
  {
    // `http.HandleFunc("/x", h)`, `mux.Handle("GET /x/{id}", h)`: el patrón de Go 1.22 puede llevar el método. Sin método
    // el handler atiende cualquiera; se registra como GET (la convención del banco, dec. 296).
    nombre: "net-http",
    dependencias: /^go:net\/http$/,
    perfil: {
      version: 1,
      reglas: [
        {
          id: "net-http-rutas",
          tipo: "endpoint",
          llamada: "http.HandleFunc|http.Handle|*.HandleFunc|*.Handle",
          si: { "{a0}": "/*|GET /*|POST /*|PUT /*|PATCH /*|DELETE /*|HEAD /*|OPTIONS /*" },
          verbo: "{a0|metodo_de_patron|si_vacio:GET}",
          ruta: "{a0|ruta_de_patron}",
          handler: "{a-1}",
        },
      ],
    },
  },
  {
    nombre: "gin-echo-fiber",
    dependencias: /^github\.com\/(gin-gonic\/gin|labstack\/echo|gofiber\/fiber)/,
    perfil: {
      version: 1,
      reglas: [{ id: "gin-rutas", tipo: "endpoint", llamada: "*.GET|*.POST|*.PUT|*.DELETE|*.PATCH|*.Get|*.Post|*.Put|*.Delete|*.Patch", si: { "{a0}": "/*|" }, verbo: "{nombre|mayusculas}", ruta: "{a0}", handler: "{a-1}", prefijo: "{origen.a0}" }],
    },
  },
  {
    nombre: "rails-jobs",
    dependencias: /^(rails|activejob)$/,
    perfil: { version: 1, reglas: [{ id: "rails-jobs", tipo: "entrada", entrada: "COLA", anotacion: "queue_as", nombre: "{a0|simbolo}", handler: "{clase}.perform" }] },
  },
];

/** Los frameworks que declara un repo, por sus manifiestos. */
export function frameworksDelRepo(repo: RepoFuente): Framework[] {
  const deps = new Set([...dependenciasPorCarpeta(repo).values()].flatMap((s) => [...s]));
  // `net/http` es de la biblioteca estándar: no aparece en `go.mod`; vale para cualquier repo con código Go (dec. 296).
  if (repo.archivos.some((a) => a.endsWith(".go"))) deps.add("go:net/http");
  return FRAMEWORKS.filter((f) => [...deps].some((d) => f.dependencias.test(d)));
}

// ---------------------------------------------------------------- Rails

const ACCIONES: Array<{ accion: string; metodo: string; sufijo: string; miembro: boolean }> = [
  { accion: "index", metodo: "GET", sufijo: "", miembro: false },
  { accion: "create", metodo: "POST", sufijo: "", miembro: false },
  { accion: "new", metodo: "GET", sufijo: "/new", miembro: false },
  { accion: "show", metodo: "GET", sufijo: "", miembro: true },
  { accion: "edit", metodo: "GET", sufijo: "/edit", miembro: true },
  { accion: "update", metodo: "PATCH", sufijo: "", miembro: true },
  { accion: "update", metodo: "PUT", sufijo: "", miembro: true },
  { accion: "destroy", metodo: "DELETE", sufijo: "", miembro: true },
];
const simbolos = (texto: string) => [...texto.matchAll(/:(\w+)|["'](\w+)["']/g)].map((m) => m[1] ?? m[2]!);
const lit = (l: LlamadaBase, i = 0) => {
  const a = l.args.filter((x) => x.clave === undefined)[i];
  return a ? (a.literal ?? a.texto).replace(/^:/, "").replace(/^["']|["']$/g, "") : null;
};
const clave = (l: LlamadaBase, k: string) => l.args.find((a) => a.clave === k);
const pascal = (s: string) => s.split(/[_/]/).filter(Boolean).map((p) => p[0]!.toUpperCase() + p.slice(1)).join("");

/**
 * `config/routes.rb` de Rails (dec. 286): `resources`/`resource` (con `only`/`except` y anidados), `namespace`,
 * `scope`, `get/post/put/patch/delete "x", to: "c#a"` y `root`. Es código propio y no una regla del formato porque
 * `resources` se expande a varias acciones por convención. El handler es `<Controlador>Controller.<acción>`.
 */
export function rutasRails(repo: RepoFuente, x: Extraccion, bases: BaseArchivo[]): InformeRegla | null {
  const b = bases.find((y) => /(^|\/)config\/routes\.rb$/.test(y.ruta));
  if (!b) return null;
  const inf: InformeRegla = { id: "rails-routes", tipo: "endpoint", origen: "parser", fuente: "rails", coincidencias: 0, aportes: 0, confirma: 0, evidencia: [], problemas: [], estado: "ok" };
  const simbolosDe = new Map(x.archivos.flatMap((a) => a.simbolos.map((s) => [s.nombre, { archivo: a.ruta, linea: s.linea }] as const)));
  const contenedores = (l: LlamadaBase) => b.llamadas.filter((g) => g !== l && g.fin !== undefined && g.linea < l.linea && g.fin >= l.linea && /^(namespace|scope|resources|resource)$/.test(g.nombre) && !g.receptor).sort((p, q) => p.linea - q.linea);
  const agregar = (l: LlamadaBase, metodo: string, ruta: string, controlador: string, accion: string) => {
    const h = simbolosDe.get(`${pascal(controlador.split("/").pop()!)}Controller.${accion}`);
    const e: EndpointCrudo = { paquete: paqueteDe(repo, b.ruta), metodo, ruta: ruta.replace(/\/+/g, "/").replace(/(.)\/$/, "$1") || "/", request: null, response: null, archivo: h?.archivo ?? b.ruta, linea: h?.linea ?? l.linea, ...(h ? { declarado: { archivo: b.ruta, linea: l.linea } } : {}) };
    if (!h) inf.problemas.push(`${b.ruta}#L${l.linea}: no ${pascal(controlador.split("/").pop()!)}Controller#${accion} in the repo`);
    if (x.endpoints.some((y) => y.paquete === e.paquete && y.metodo === metodo && y.ruta === e.ruta)) {
      inf.confirma++;
      return;
    }
    x.endpoints.push(e);
    inf.aportes++;
  };
  for (const l of b.llamadas) {
    if (l.receptor || l.desde) continue;
    const pre: string[] = [];
    const modulo: string[] = [];
    for (const g of contenedores(l)) {
      const n = lit(g);
      if (!n) continue;
      if (g.nombre === "namespace") {
        pre.push(n);
        modulo.push(n);
      } else if (g.nombre === "scope") pre.push((clave(g, "path")?.literal ?? n).replace(/^\//, ""));
      else if (g.nombre === "resources") pre.push(`${n}/{${singular(n)}_id}`);
      else if (g.nombre === "resource") pre.push(n);
    }
    const prefijo = "/" + pre.join("/");
    if (l.nombre === "resources" || l.nombre === "resource") {
      const n = lit(l);
      if (!n) continue;
      inf.coincidencias++;
      inf.evidencia.push(`${b.ruta}#L${l.linea}`);
      const only = clave(l, "only");
      const except = clave(l, "except");
      const solo = only ? simbolos(only.texto) : null;
      const menos = except ? simbolos(except.texto) : [];
      const singularR = l.nombre === "resource";
      const controlador = [...modulo, clave(l, "controller")?.literal ?? (singularR ? plural(n) : n)].join("/");
      for (const a of ACCIONES) {
        if ((solo && !solo.includes(a.accion)) || menos.includes(a.accion)) continue;
        if (singularR && a.accion === "index") continue;
        const ruta = `${prefijo}/${n}${a.miembro && !singularR ? `/{id}` : ""}${a.sufijo}`;
        agregar(l, a.metodo, ruta, controlador, a.accion);
      }
    } else if (/^(get|post|put|patch|delete|root)$/.test(l.nombre)) {
      const to = l.nombre === "root" ? (clave(l, "to")?.literal ?? lit(l)) : clave(l, "to")?.literal;
      const camino = l.nombre === "root" ? "" : lit(l);
      if (!to || !to.includes("#") || camino === null) continue;
      inf.coincidencias++;
      inf.evidencia.push(`${b.ruta}#L${l.linea}`);
      const [c, a] = to.split("#") as [string, string];
      agregar(l, l.nombre === "root" ? "GET" : l.nombre.toUpperCase(), `${prefijo}/${camino.replace(/^\//, "").replace(/:(\w+)/g, "{$1}")}`, [...modulo, c].join("/"), a);
    }
  }
  inf.estado = inf.coincidencias === 0 ? "sin_coincidencias" : inf.problemas.length ? "con_problemas" : "ok";
  return inf;
}

// ---------------------------------------------------------------- montajes de Python

/**
 * `app.include_router(patients.router, prefix="/api/v1")` (FastAPI) y `app.register_blueprint(bp, url_prefix="/x")`
 * (Flask): el prefijo del montaje se suma a las rutas de ese router, también en cadena (un router montado en otro que
 * a su vez se monta). Antes solo se componía el `prefix` del propio `APIRouter` (dec. 286 lo dejaba afuera; dec. 296).
 */
export function montajesPython(repo: RepoFuente, x: Extraccion, bases: BaseArchivo[]): InformeRegla | null {
  const py = bases.filter((b) => b.lenguaje === "python");
  const inf: InformeRegla = { id: "python-montajes", tipo: "endpoint", origen: "parser", fuente: "fastapi/flask", coincidencias: 0, aportes: 0, confirma: 0, evidencia: [], problemas: [], estado: "ok" };
  const archivoDeModulo = (m: string) => {
    const r = m.replace(/\./g, "/");
    return repo.archivos.find((a) => a.endsWith(`${r}.py`) && (a === `${r}.py` || a.endsWith(`/${r}.py`))) ?? repo.archivos.find((a) => a.endsWith(`${r}/__init__.py`)) ?? null;
  };
  /** A qué archivo y variable se refiere `patients.router` o `router` (importado) en el archivo `b`. */
  const destino = (b: BaseArchivo, texto: string): { archivo: string; variable: string } | null => {
    const t = texto.trim();
    const m = /^([A-Za-z_]\w*)\.([A-Za-z_]\w*)$/.exec(t);
    if (m) {
      for (const i of b.imports) {
        const n = i.nombres.find((y) => y.alias === m[1] || (!y.alias && y.nombre === m[1]));
        if (n) {
          const a = archivoDeModulo(`${i.modulo}.${n.nombre}`);
          if (a) return { archivo: a, variable: m[2]! };
        }
        if (!i.nombres.length && (i.alias ?? i.modulo.split(".").pop()) === m[1]) {
          const a = archivoDeModulo(i.modulo);
          if (a) return { archivo: a, variable: m[2]! };
        }
      }
      return null;
    }
    if (/^[A-Za-z_]\w*$/.test(t)) {
      for (const i of b.imports) {
        const n = i.nombres.find((y) => (y.alias || y.nombre) === t);
        const a = n ? archivoDeModulo(i.modulo) : null;
        if (a && n) return { archivo: a, variable: n.nombre };
      }
      return py.some((y) => y.ruta === b.ruta && y.llamadas.some((l) => l.asignadoA === t)) ? { archivo: b.ruta, variable: t } : null;
    }
    return null;
  };
  type Montaje = { archivo: string; variable: string; prefijo: string; desde: string; receptor: string };
  const montajes: Montaje[] = [];
  for (const b of py) {
    for (const l of b.llamadas) {
      if (l.nombre !== "include_router" && l.nombre !== "register_blueprint") continue;
      const a0 = l.args.find((a) => !a.clave);
      const pre = l.args.find((a) => a.clave === "prefix" || a.clave === "url_prefix")?.literal;
      if (!a0 || pre === undefined) continue;
      inf.coincidencias++;
      inf.evidencia.push(`${b.ruta}#L${l.linea}`);
      const d = destino(b, a0.texto);
      if (!d) {
        inf.problemas.push(`${b.ruta}#L${l.linea}: could not tell which router "${a0.texto}" is`);
        continue;
      }
      montajes.push({ ...d, prefijo: pre, desde: b.ruta, receptor: (l.receptor ?? "").split(".")[0]! });
    }
  }
  if (!montajes.length) return inf.coincidencias ? { ...inf, estado: "con_problemas" } : null;
  /** Prefijo total de un router: el de su montaje más el del router donde se monta, en cadena. */
  const total = (archivo: string, variable: string, vistos = new Set<string>()): string | null => {
    const k = `${archivo}#${variable}`;
    if (vistos.has(k)) return null;
    vistos.add(k);
    const m = montajes.find((y) => y.archivo === archivo && y.variable === variable);
    if (!m) return null;
    const arriba = total(m.desde, m.receptor, vistos);
    return `${arriba ?? ""}/${m.prefijo}`.replace(/\/+/g, "/").replace(/(.)\/$/, "$1");
  };
  // Cada endpoint del archivo de un router montado: por el receptor de su decorador (`@router.get`).
  for (const b of py) {
    for (const s of b.simbolos) {
      for (const an of s.anotaciones) {
        const recv = /^([A-Za-z_]\w*)\.(?:get|post|put|patch|delete|head|options|api_route|route)$/.exec(an.nombre)?.[1];
        if (!recv) continue;
        const pre = total(b.ruta, recv);
        if (!pre || pre === "/") continue;
        for (const e of x.endpoints) {
          if ((e.declarado?.archivo ?? e.archivo) !== b.ruta || e.linea !== s.linea || e.regla) continue;
          if (e.ruta === pre || e.ruta.startsWith(`${pre}/`)) continue;
          e.ruta = `${pre}${e.ruta === "/" ? "" : e.ruta}`;
          inf.aportes++;
        }
      }
    }
  }
  inf.estado = inf.problemas.length ? "con_problemas" : "ok";
  return inf;
}

// ---------------------------------------------------------------- Django

const METODOS_VISTA = ["get", "post", "put", "patch", "delete", "head", "options"];

/**
 * `urls.py` de Django (dec. 296): `path("x/<int:id>/", views.fn)`, `re_path(r"^x/(?P<id>\d+)/$", …)`,
 * `path("api/", include("app.urls"))` compuesto en cadena desde los `urls.py` que nadie incluye. Una vista de clase
 * (`X.as_view()`) da un endpoint por cada método HTTP que define; una de función, los de `@require_http_methods`,
 * `@api_view` o `@require_GET`/`@require_POST`, y si no dice, GET (atiende cualquiera; la misma convención que `net/http`).
 */
export function rutasDjango(repo: RepoFuente, x: Extraccion, bases: BaseArchivo[]): InformeRegla | null {
  const py = bases.filter((b) => b.lenguaje === "python");
  const urls = py.filter((b) => /(^|\/)urls\.py$/.test(b.ruta));
  if (!urls.length) return null;
  const inf: InformeRegla = { id: "django-urls", tipo: "endpoint", origen: "parser", fuente: "django", coincidencias: 0, aportes: 0, confirma: 0, evidencia: [], problemas: [], estado: "ok" };
  const modulo = (m: string) => {
    const r = m.replace(/\./g, "/");
    return urls.find((b) => b.ruta === `${r}.py` || b.ruta.endsWith(`/${r}.py`)) ?? null;
  };
  const lit2 = (t: string | undefined) => (t ? /^[rbuRBU]*["']([^"']*)["']$/.exec(t.trim())?.[1] ?? null : null);
  const convertir = (r: string, regex: boolean) =>
    regex
      ? r.replace(/^\^/, "").replace(/\$$/, "").replace(/\(\?P<(\w+)>[^)]*\)/g, "{$1}").replace(/\\/g, "")
      : r.replace(/<(?:\w+:)?(\w+)>/g, "{$1}");
  type Entrada = { archivo: string; linea: number; ruta: string; destino: string | null; incluye: string | null; regex: boolean };
  const entradas = new Map<string, Entrada[]>();
  const incluidos = new Set<string>();
  for (const b of urls) {
    const es: Entrada[] = [];
    for (const l of b.llamadas) {
      if ((l.nombre !== "path" && l.nombre !== "re_path" && l.nombre !== "url") || l.receptor) continue;
      const r = lit2(l.args[0]?.texto);
      const v = l.args[1]?.texto.trim();
      if (r === null || !v) continue;
      const inc = /^include\(\s*["']([\w.]+)["']/.exec(v)?.[1] ?? null;
      if (inc) {
        const m = modulo(inc);
        if (m) incluidos.add(m.ruta);
        else inf.problemas.push(`${b.ruta}#L${l.linea}: include("${inc}") is not a urls.py of the repo`);
      }
      es.push({ archivo: b.ruta, linea: l.linea, ruta: convertir(r, l.nombre !== "path"), destino: inc ? null : v, incluye: inc ? (modulo(inc)?.ruta ?? null) : null, regex: l.nombre !== "path" });
    }
    entradas.set(b.ruta, es);
  }
  const simbolosDe = new Map<string, Array<{ archivo: string; s: (typeof py)[number]["simbolos"][number] }>>();
  for (const b of py) for (const s of b.simbolos) simbolosDe.set(s.nombre, [...(simbolosDe.get(s.nombre) ?? []), { archivo: b.ruta, s }]);
  const agregar = (e: Entrada, metodo: string, ruta: string, h: { archivo: string; linea: number } | null) => {
    const r = ruta.replace(/\/+/g, "/").replace(/(.)\/$/, "$1") || "/";
    const ep: EndpointCrudo = { paquete: paqueteDe(repo, e.archivo), metodo, ruta: r.startsWith("/") ? r : `/${r}`, request: null, response: null, archivo: h?.archivo ?? e.archivo, linea: h?.linea ?? e.linea, ...(h ? { declarado: { archivo: e.archivo, linea: e.linea } } : {}) };
    if (x.endpoints.some((y) => y.paquete === ep.paquete && y.metodo === metodo && y.ruta === ep.ruta)) {
      inf.confirma++;
      return;
    }
    x.endpoints.push(ep);
    inf.aportes++;
  };
  /** El símbolo de una vista (`views.listar`, `UserView.as_view()`, `listar`): por nombre, preferido en la misma app. */
  const vista = (desde: string, texto: string) => {
    const clase = /^([\w.]+)\.as_view\(/.exec(texto)?.[1]?.split(".").pop();
    const n = clase ?? texto.split("(")[0]!.split(".").pop()!;
    const cands = simbolosDe.get(n) ?? [];
    const app = desde.replace(/[^/]+$/, "");
    return { clase: !!clase, hit: cands.find((c) => c.archivo.startsWith(app)) ?? (cands.length === 1 ? cands[0] : undefined) };
  };
  const recorrer = (archivo: string, prefijo: string, vistos: Set<string>) => {
    if (vistos.has(archivo)) return;
    vistos.add(archivo);
    for (const e of entradas.get(archivo) ?? []) {
      const ruta = `${prefijo}/${e.ruta}`;
      if (e.incluye) {
        recorrer(e.incluye, ruta, new Set(vistos));
        continue;
      }
      inf.coincidencias++;
      inf.evidencia.push(`${e.archivo}#L${e.linea}`);
      const { clase, hit } = vista(e.archivo, e.destino!);
      if (!hit) {
        inf.problemas.push(`${e.archivo}#L${e.linea}: the view "${e.destino}" is not a symbol of the repo`);
        agregar(e, "GET", ruta, null);
        continue;
      }
      if (clase) {
        const metodos = METODOS_VISTA.flatMap((m) => (simbolosDe.get(`${hit.s.nombre}.${m}`) ?? []).filter((c) => c.archivo === hit.archivo).map((c) => ({ m, c })));
        for (const { m, c } of metodos) agregar(e, m.toUpperCase(), ruta, { archivo: c.archivo, linea: c.s.linea });
        if (!metodos.length) inf.problemas.push(`${e.archivo}#L${e.linea}: ${hit.s.nombre} defines no HTTP method of its own (it may inherit them)`);
        continue;
      }
      const decl = hit.s.anotaciones.map((a) => {
        const lista = a.args[0]?.texto ?? "";
        if (/^(?:require_http_methods|api_view)$/.test(a.nombre.split(".").pop()!)) return [...lista.matchAll(/["'](\w+)["']/g)].map((m) => m[1]!.toUpperCase());
        const solo = /^require_(GET|POST|safe)$/.exec(a.nombre.split(".").pop()!)?.[1];
        return solo ? (solo === "safe" ? ["GET", "HEAD"] : [solo]) : [];
      }).flat();
      for (const m of decl.length ? decl : ["GET"]) agregar(e, m, ruta, { archivo: hit.archivo, linea: hit.s.linea });
    }
  };
  for (const b of urls) if (!incluidos.has(b.ruta)) recorrer(b.ruta, "", new Set());
  inf.estado = inf.coincidencias === 0 ? "sin_coincidencias" : inf.problemas.length ? "con_problemas" : "ok";
  return inf;
}
