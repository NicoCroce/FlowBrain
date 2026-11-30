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
    nombre: "gin-echo-fiber",
    dependencias: /^github\.com\/(gin-gonic\/gin|labstack\/echo|gofiber\/fiber)/,
    perfil: {
      version: 1,
      reglas: [{ id: "gin-rutas", tipo: "endpoint", llamada: "*.GET|*.POST|*.PUT|*.DELETE|*.PATCH|*.Get|*.Post|*.Put|*.Delete|*.Patch", si: { "{a0}": "/*" }, verbo: "{nombre|mayusculas}", ruta: "{a0}", handler: "{a-1}", prefijo: "{origen.a0}" }],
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
