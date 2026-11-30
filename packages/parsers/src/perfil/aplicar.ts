import { cmp, METODOS, normalizarRuta } from "@flowbrain/core";
import type { AnotacionBase, BaseArchivo, LlamadaBase, SimboloBase, ValorBase } from "../base/tipos.js";
import { rutaCron } from "../entradas.js";
import { paqueteDe, type ArchivoCrudo, type EndpointCrudo, type Extraccion, type RepoFuente } from "../tipos.js";
import type { Perfil, Regla, ReglaDe, Selector } from "./formato.js";
import { coincide, coincideAlguno, evaluar, primera } from "./plantilla.js";

/**
 * Aplica un perfil (dec. 285) sobre la base sintáctica y la extracción del índice. Nada se ejecuta: cada regla busca
 * coincidencias en la base (anotaciones, llamadas, símbolos), arma lo que declara con sus plantillas y lo suma con
 * origen `perfil` (o `parser`, si es una regla de un framework que trae FlowBrain). Cada regla deja en el informe
 * cuántas coincidencias tuvo, con qué evidencia, cuánto aportó y qué no pudo hacer o contradice a la base.
 */

export interface InformeRegla {
  id: string;
  tipo: Regla["tipo"] | "capa";
  /** `perfil`: del perfil del proyecto; `parser`: de un framework que FlowBrain reconoce solo. */
  origen: "perfil" | "parser";
  /** De dónde sale: el archivo del perfil o el framework. */
  fuente: string;
  /** Lugares del código donde la regla coincidió. */
  coincidencias: number;
  /** Lo que sumó al índice (endpoints, llamadas, accesos, envolturas, piezas con capa). */
  aportes: number;
  /** Coincidencias que dicen lo mismo que la base o el parser (no suman, confirman). */
  confirma: number;
  /** Cada coincidencia, `ruta#Ln`, completa. */
  evidencia: string[];
  /** Lo que no pudo resolver o contradice a la base, con su evidencia. */
  problemas: string[];
  estado: "ok" | "sin_coincidencias" | "con_problemas";
}

export interface FuentePerfil {
  /** Nombre que sale en el informe (`profiles/repo-x.yaml`, `fastapi`). */
  fuente: string;
  origen: "perfil" | "parser";
  perfil: Perfil;
}

interface Ctx {
  repo: RepoFuente;
  x: Extraccion;
  bases: Map<string, BaseArchivo>;
  archivos: Map<string, ArchivoCrudo>;
  /** Símbolos del índice por nombre completo y por nombre corto (último segmento). */
  porNombre: Map<string, Array<{ archivo: string; nombre: string }>>;
  porCorto: Map<string, Array<{ archivo: string; nombre: string }>>;
  /** Clases de la base por nombre corto. */
  clases: Map<string, Array<{ base: BaseArchivo; s: SimboloBase }>>;
  /** Campo o parámetro → clase, de las reglas de inyección. */
  inyectado: Map<string, { clase: string; regla: string }>;
}

const MET_HTTP = new Set<string>([...METODOS, "ALL", "ANY"]);
const ev = (ruta: string, linea: number) => `${ruta}#L${linea}`;
const corto = (n: string) => n.split(".").pop()!;

/** El valor de un argumento como texto: el literal, la clase creada, el nombre o el texto. */
const textoDe = (v: ValorBase | undefined): string | null => (v ? (v.literal ?? v.nuevo ?? v.nombre ?? v.texto) : null);

function argDe(args: ValorBase[], ref: string): ValorBase | undefined {
  const m = /^a(-?\d+)((?:\.[\w$-]+)*)$/.exec(ref);
  if (m) {
    const posicionales = args.filter((a) => a.clave === undefined);
    const i = Number(m[1]);
    let v: ValorBase | undefined = i < 0 ? posicionales[posicionales.length + i] : posicionales[i];
    for (const k of m[2]!.split(".").filter(Boolean)) v = v?.campos?.[k];
    return v;
  }
  const k = /^a\.([\w$-]+)((?:\.[\w$-]+)*)$/.exec(ref);
  if (k) {
    let v = args.find((a) => a.clave === k[1]);
    for (const c of k[2]!.split(".").filter(Boolean)) v = v?.campos?.[c];
    return v;
  }
  return undefined;
}

const nombreLlamada = (l: LlamadaBase) => (l.receptor ? `${l.receptor}.${l.nombre}` : l.nombre);
/** ¿La llamada coincide con el comodín? Sin `.` en el comodín, alcanza el nombre de lo que se llama. */
const coincideLlamada = (patrones: string | string[], l: LlamadaBase) =>
  (Array.isArray(patrones) ? patrones : [patrones]).some((p) => p.split("|").some((q) => coincide(q, nombreLlamada(l)) || (!q.includes(".") && coincide(q, l.nombre))));
const coincideAnotacion = (patrones: string | string[], a: AnotacionBase) =>
  (Array.isArray(patrones) ? patrones : [patrones]).some((p) => coincide(p, a.nombre) || coincide(p, corto(a.nombre)));

function crearCtx(repo: RepoFuente, x: Extraccion, bases: BaseArchivo[]): Ctx {
  const porNombre = new Map<string, Array<{ archivo: string; nombre: string }>>();
  const porCorto = new Map<string, Array<{ archivo: string; nombre: string }>>();
  for (const a of x.archivos) {
    for (const s of a.simbolos) {
      (porNombre.get(s.nombre) ?? porNombre.set(s.nombre, []).get(s.nombre)!).push({ archivo: a.ruta, nombre: s.nombre });
      (porCorto.get(corto(s.nombre)) ?? porCorto.set(corto(s.nombre), []).get(corto(s.nombre))!).push({ archivo: a.ruta, nombre: s.nombre });
    }
  }
  const clases = new Map<string, Array<{ base: BaseArchivo; s: SimboloBase }>>();
  for (const b of bases) for (const s of b.simbolos) if (s.tipo === "clase" || s.tipo === "interfaz") (clases.get(s.nombre) ?? clases.set(s.nombre, []).get(s.nombre)!).push({ base: b, s });
  return { repo, x, bases: new Map(bases.map((b) => [b.ruta, b])), archivos: new Map(x.archivos.map((a) => [a.ruta, a])), porNombre, porCorto, clases, inyectado: new Map() };
}

/** El símbolo del índice que contiene una línea (el más chico que no sea una clase; si no hay, la clase). */
function quienEn(ctx: Ctx, ruta: string, linea: number): string | null {
  const a = ctx.archivos.get(ruta);
  const dentro = (a?.simbolos ?? []).filter((s) => s.linea <= linea && (s.fin ?? s.linea) >= linea);
  const orden = (s: { linea: number; fin?: number | undefined }) => (s.fin ?? s.linea) - s.linea;
  const sinClase = dentro.filter((s) => s.tipo !== "clase" && s.tipo !== "interfaz").sort((p, q) => orden(p) - orden(q));
  return (sinClase[0] ?? dentro.sort((p, q) => orden(p) - orden(q))[0])?.nombre ?? null;
}

/** La clase de la base de un símbolo (la propia, si es una clase). */
function claseDe(b: BaseArchivo, s: SimboloBase | null): SimboloBase | null {
  if (!s) return null;
  if (s.tipo === "clase" || s.tipo === "interfaz") return s;
  return s.clase ? (b.simbolos.find((c) => (c.tipo === "clase" || c.tipo === "interfaz") && c.nombre === s.clase) ?? null) : null;
}

/** ¿La pieza cumple el selector? Sin símbolo, solo vale un selector de `ruta`. */
export function cumple(sel: Selector | undefined, b: BaseArchivo, s: SimboloBase | null): boolean {
  if (!sel) return true;
  if (!coincideAlguno(sel.ruta, b.ruta, true)) return false;
  const conSimbolo = sel.simbolo || sel.clase || sel.anotacion || sel.hereda || sel.tipo;
  if (!conSimbolo) return true;
  if (!s) return false;
  const c = claseDe(b, s);
  if (sel.tipo && s.tipo !== sel.tipo) return false;
  if (sel.simbolo && !coincideAlguno(sel.simbolo, s.nombre)) return false;
  if (sel.clase && !(c && coincideAlguno(sel.clase, c.nombre))) return false;
  if (sel.anotacion && ![...s.anotaciones, ...(c && c !== s ? c.anotaciones : [])].some((a) => coincideAnotacion(sel.anotacion!, a))) return false;
  if (sel.hereda && !(c?.bases ?? []).some((h) => coincideAlguno(sel.hereda, h))) return false;
  return true;
}

interface Coincidencia {
  base: BaseArchivo;
  simbolo: SimboloBase | null;
  anot?: AnotacionBase;
  llamada?: LlamadaBase;
  linea: number;
  extra?: Record<string, string>;
}

/** Las variables de una coincidencia, para las plantillas. */
function variables(ctx: Ctx, c: Coincidencia, clasesDeArgs = false): (n: string) => string | null {
  const args = c.anot?.args ?? c.llamada?.args ?? [];
  const clase = claseDe(c.base, c.simbolo);
  const receptor = c.llamada ? c.llamada.receptor : c.anot && c.anot.nombre.includes(".") ? c.anot.nombre.slice(0, c.anot.nombre.lastIndexOf(".")) : null;
  const resolverArg = (v: ValorBase | undefined) => (clasesDeArgs ? (claseDeValor(ctx, c, v) ?? textoDe(v)) : textoDe(v));
  return (n) => {
    if (c.extra && n in c.extra) return c.extra[n]!;
    if (/^a(-?\d+|\.)/.test(n)) return resolverArg(argDe(args, n)) ?? null;
    switch (n) {
      case "nombre":
        return c.anot ? corto(c.anot.nombre) : (c.llamada?.nombre ?? null);
      case "anotacion":
        return c.anot?.nombre ?? null;
      case "receptor":
        return receptor;
      case "asignado":
        return c.llamada?.asignadoA ?? null;
      case "simbolo":
        return c.simbolo?.nombre ?? null;
      case "metodo":
        return c.simbolo && c.simbolo.tipo !== "clase" ? corto(c.simbolo.nombre) : null;
      case "clase":
        return clase?.nombre ?? null;
      case "controlador":
        return clase ? clase.nombre.replace(/Controller$/, "") : null;
      case "archivo":
        return c.base.ruta;
      // Una referencia a un método (`this.svc.get.bind(...)`, un callback `self.repo.find`): la clase del campo del
      // que se toma (`{receptor_clase}`) y el miembro (`{receptor_miembro}`).
      case "receptor_clase":
      case "receptor_miembro": {
        const partes = (receptor ?? "").replace(/^(this|self)\.|^@|^\$this->/, "").split(".");
        if (partes.length < 2) return null;
        return n === "receptor_miembro" ? partes[1]! : claseDeValor(ctx, c, { texto: partes[0]!, nombre: partes[0]! });
      }
    }
    // `origen.<arg>`: un argumento de la llamada que creó el receptor (`router = APIRouter(prefix="/x")`).
    // En cadena (dec. 295): `users := v1.Group("/users")`, `v1 := api.Group("/v1")`, `api := r.Group("/api")` dan
    // `/api/v1/users`. Más allá del primero, solo suma lo que parece una ruta (empieza con `/`).
    const o = /^origen\.(.+)$/.exec(n);
    if (o) {
      let raiz = receptor?.replace(/^(this|self)\./, "").split(".")[0];
      if (!raiz) return null;
      let lin = c.llamada?.linea ?? c.linea;
      const partes: string[] = [];
      const vistos = new Set<string>();
      let primero: string | null = null;
      for (let paso = 0; raiz && !vistos.has(raiz); paso++) {
        vistos.add(raiz);
        const crea = c.base.llamadas.filter((l) => l.asignadoA === raiz && (l.linea < lin || l.desde === null)).pop();
        if (!crea) break;
        const v = textoDe(argDe(crea.args, o[1]!));
        const limpio = v?.replace(/^["'`]|["'`]$/g, "") ?? null;
        if (paso === 0) primero = v;
        else if (!limpio?.startsWith("/")) break;
        if (limpio) partes.unshift(limpio);
        raiz = crea.receptor?.replace(/^(this|self)\./, "").split(".")[0];
        lin = crea.linea;
      }
      return partes.length > 1 ? partes.join("/").replace(/\/+/g, "/") : primero;
    }
    // `clase@Anotacion.<arg>`: un argumento de una anotación de la clase.
    const k = /^clase@([^.]+)\.(.+)$/.exec(n);
    if (k) {
      const a = clase?.anotaciones.find((x) => coincideAnotacion(k[1]!, x));
      return a ? textoDe(argDe(a.args, k[2]!)) : null;
    }
    return null;
  };
}

/**
 * La clase que representa un valor: la de `new X(...)`, el `X` de `X.class`/`X::class`, el tipo declarado de una
 * variable, parámetro o campo, la registrada en el contenedor para ese nombre, o el nombre si ya es una clase.
 */
function claseDeValor(ctx: Ctx, c: Coincidencia, v: ValorBase | undefined): string | null {
  if (!v) return null;
  if (v.nuevo) return v.nuevo;
  const n = v.nombre ?? v.texto;
  const m = /^([A-Z]\w*)(?:\.class|::class)$/.exec(n);
  if (m) return m[1]!;
  const nombre = n.replace(/^(this|self)\.|^@|^\$this->/, "");
  if (!/^[\w$]+$/.test(nombre)) return null;
  const iny = ctx.inyectado.get(nombre);
  if (iny) return iny.clase;
  const clase = claseDe(c.base, c.simbolo);
  const campo = clase?.campos?.find((f) => f.nombre === nombre)?.tipo;
  if (campo && ctx.clases.has(campo)) return campo;
  const param = c.simbolo?.params?.find((p) => p.nombre === nombre)?.tipo;
  if (param) return param.replace(/<.*$|\[.*$|^\*/, "").split(".").pop()!;
  const local = c.base.locales.filter((l) => l.nombre === nombre && l.desde === (c.llamada?.desde ?? null)).pop();
  if (local) return local.tipo;
  return ctx.clases.has(nombre) ? nombre : null;
}

/** El símbolo del índice con este nombre (`Clase.metodo` o `funcion`); `null` si no hay o hay varios. */
function simboloUnico(ctx: Ctx, nombre: string, preferir?: string): { archivo: string; nombre: string } | null {
  const hits = ctx.porNombre.get(nombre) ?? [];
  if (hits.length === 1) return hits[0]!;
  const propio = hits.filter((h) => h.archivo === preferir);
  return propio.length === 1 ? propio[0]! : null;
}

/** El handler que nombra un argumento (`h.GetUser`, `views.detail`, `UserController@show`): por nombre completo o corto. */
function handlerDe(ctx: Ctx, texto: string, desde: string): { archivo: string; nombre: string } | string {
  const t = texto.replace(/^["']|["']$/g, "").replace(/::|@|#|->/g, ".");
  const partes = t.split(".").filter(Boolean);
  for (let i = Math.max(0, partes.length - 2); i < partes.length; i++) {
    const n = partes.slice(i).join(".");
    const s = simboloUnico(ctx, n, desde);
    if (s) return s;
  }
  const ultimo = partes[partes.length - 1] ?? t;
  const cands = ctx.porCorto.get(ultimo) ?? [];
  if (cands.length === 1) return cands[0]!;
  const propio = cands.filter((cc) => cc.archivo === desde);
  if (propio.length === 1) return propio[0]!;
  return cands.length ? `the handler "${texto}" matches ${cands.length} symbols (${cands.map((cc) => cc.nombre).sort(cmp).join(", ")})` : `the handler "${texto}" is not a symbol of the repo`;
}

function nuevoInforme(id: string, tipo: InformeRegla["tipo"], f: FuentePerfil): InformeRegla {
  return { id, tipo, origen: f.origen, fuente: f.fuente, coincidencias: 0, aportes: 0, confirma: 0, evidencia: [], problemas: [], estado: "ok" };
}

/** Las coincidencias de una regla de anotación o de llamada, con el símbolo donde ocurren. */
function coincidencias(ctx: Ctx, r: { anotacion?: string | string[] | undefined; llamada?: string | string[] | undefined; en?: Selector | undefined; si?: Record<string, string> | undefined }): Coincidencia[] {
  const out: Coincidencia[] = [];
  for (const b of ctx.bases.values()) {
    if (r.en?.ruta && !coincideAlguno(r.en.ruta, b.ruta, true)) continue;
    if (r.anotacion) {
      for (const s of b.simbolos) {
        if (!cumple(r.en, b, s)) continue;
        for (const a of s.anotaciones) if (coincideAnotacion(r.anotacion, a)) out.push({ base: b, simbolo: s, anot: a, linea: a.linea });
      }
    }
    if (r.llamada) {
      for (const l of b.llamadas) {
        if (!coincideLlamada(r.llamada, l)) continue;
        const s = l.desde ? (b.simbolos.find((x) => x.nombre === l.desde) ?? null) : null;
        if (r.en && !cumple(r.en, b, s)) continue;
        out.push({ base: b, simbolo: s, llamada: l, linea: l.linea });
      }
    }
  }
  if (!r.si) return out;
  return out.filter((c) => Object.entries(r.si!).every(([plantilla, patron]) => {
    const v = evaluar(plantilla, variables(ctx, c));
    return v !== null && coincide(patron, v);
  }));
}

function unirRuta(prefijo: string, ruta: string): string {
  const p = prefijo.replace(/^["']|["']$/g, "");
  const r = ruta.replace(/^["']|["']$/g, "");
  // Parámetros de Flask/Django (`<int:id>`), de ASP.NET (`{id:int}`) y de Express/Rails (`:id`) → `{id}`.
  const unida = `${p}/${r}`.replace(/<(?:\w+:)?(\w+)>/g, "{$1}").replace(/\{(\w+):[^}]*\}/g, "{$1}").replace(/\{(\w+)\?\}/g, "{$1}");
  return normalizarRuta(unida);
}

/** Prefijos de los grupos que contienen la llamada (`r.Route("/users", func…)`), de afuera hacia adentro. */
function prefijoDeGrupos(ctx: Ctx, c: Coincidencia, grupo: string | string[] | undefined): string {
  if (!grupo || !c.llamada) return "";
  const l = c.llamada;
  const grupos = c.base.llamadas
    .filter((g) => g !== l && g.fin !== undefined && g.linea <= l.linea && g.fin >= l.linea && (g.linea < l.linea || g.fin > l.linea) && coincideLlamada(grupo, g))
    .sort((p, q) => p.linea - q.linea || (q.fin ?? 0) - (p.fin ?? 0));
  return grupos.map((g) => textoDe(argDe(g.args, "a0"))?.replace(/^["']|["']$/g, "") ?? "").filter(Boolean).join("/");
}

// ---------------------------------------------------------------- reglas

function aplicarEndpoint(ctx: Ctx, r: ReglaDe<"endpoint"> | ReglaDe<"entrada">, inf: InformeRegla, f: FuentePerfil): void {
  for (const c of coincidencias(ctx, r)) {
    const vars = variables(ctx, c);
    const donde = ev(c.base.ruta, c.linea);
    inf.coincidencias++;
    inf.evidencia.push(donde);
    let metodo: string;
    let ruta: string;
    let horario: string | undefined;
    if (r.tipo === "endpoint") {
      const verbo = evaluar(r.verbo, vars)?.toUpperCase();
      const parte = primera(r.ruta, vars);
      if (!verbo || !MET_HTTP.has(verbo)) {
        inf.problemas.push(`${donde}: the verb "${verbo ?? r.verbo}" is not an HTTP method`);
        continue;
      }
      if (parte === null) {
        inf.problemas.push(`${donde}: no path (none of the templates gave a value)`);
        continue;
      }
      metodo = verbo;
      ruta = unirRuta([prefijoDeGrupos(ctx, c, r.grupo), primera(r.prefijo, vars) ?? ""].filter(Boolean).join("/"), parte);
    } else {
      const nombre = primera(r.nombre, vars)?.replace(/^["':]+|["']$/g, "");
      if (!nombre) {
        inf.problemas.push(`${donde}: no name for the ${r.entrada.toLowerCase()} (none of the templates gave a value)`);
        continue;
      }
      metodo = r.entrada;
      ruta = rutaCron(nombre);
      horario = r.horario ? (primera(r.horario, vars) ?? undefined) : undefined;
    }
    // El handler: el símbolo anotado o, en una llamada (o una anotación de clase), el que nombra la plantilla.
    let handler: { archivo: string; linea: number } | null = null;
    if (c.anot && c.simbolo && c.simbolo.tipo !== "clase" && c.simbolo.tipo !== "interfaz") handler = { archivo: c.base.ruta, linea: c.simbolo.linea };
    else if (r.handler) {
      const t0 = primera(r.handler, vars);
      // `userHandler.Get` con `userHandler := &web.UserHandler{…}` en la misma función: el tipo de la variable dice la
      // clase (dec. 295; sin esto `Get` coincidía con varios símbolos y el handler quedaba en la función que registra).
      const m = t0 ? /^([A-Za-z_]\w*)\.(\w+)$/.exec(t0.replace(/^["']|["']$/g, "")) : null;
      const local = m ? c.base.locales.find((x) => x.nombre === m[1] && x.desde === (c.llamada?.desde ?? null)) : undefined;
      const tipoLocal = local?.tipo.replace(/^[*&\[\]]+/, "").split(".").pop();
      const t = tipoLocal && m && ctx.porCorto.has(m[2]!) && simboloUnico(ctx, `${tipoLocal}.${m[2]}`, c.base.ruta) ? `${tipoLocal}.${m[2]}` : t0;
      const h = t ? handlerDe(ctx, t, c.base.ruta) : "the handler template gave no value";
      if (typeof h === "string") inf.problemas.push(`${donde}: ${h}`);
      else {
        const s = ctx.archivos.get(h.archivo)?.simbolos.find((x) => x.nombre === h.nombre);
        if (s) handler = { archivo: h.archivo, linea: s.linea };
      }
    }
    const paquete = paqueteDe(ctx.repo, c.base.ruta);
    const previo = ctx.x.endpoints.find((e) => e.paquete === paquete && e.metodo === metodo && e.ruta === ruta);
    if (previo) {
      if (handler && previo.archivo !== handler.archivo) inf.problemas.push(`${donde}: contradicts ${previo.origen ?? "the parser"}: ${metodo} ${ruta} is already served by ${ev(previo.archivo, previo.linea)}`);
      else inf.confirma++;
      continue;
    }
    const e: EndpointCrudo = {
      paquete,
      metodo,
      ruta,
      request: null,
      response: null,
      archivo: handler?.archivo ?? c.base.ruta,
      linea: handler?.linea ?? c.linea,
      ...(handler && (handler.archivo !== c.base.ruta || handler.linea !== c.linea) ? { declarado: { archivo: c.base.ruta, linea: c.linea } } : {}),
      ...(horario ? { horario } : {}),
      ...(f.origen === "perfil" ? { origen: "perfil" as const, regla: r.id } : {}),
    };
    ctx.x.endpoints.push(e);
    inf.aportes++;
  }
}

/** Agrega una invocación del perfil y saca lo que la base dejó sin decidir en esa línea (huecos o candidatas). */
function unir(ctx: Ctx, inf: InformeRegla, f: FuentePerfil, ruta: string, linea: number, destino: { archivo: string; nombre: string }, siFalla?: true): void {
  const desde = quienEn(ctx, ruta, linea);
  const donde = ev(ruta, linea);
  if (!desde) {
    inf.problemas.push(`${donde}: the call is not inside a method or function`);
    return;
  }
  const a = ctx.archivos.get(ruta)!;
  const m = corto(destino.nombre);
  const enLinea = (a.invoca ?? []).filter((i) => i.desde === desde && i.linea === linea);
  if (enLinea.some((i) => i.archivo === destino.archivo && i.simbolo === destino.nombre)) {
    inf.confirma++;
    return;
  }
  // La base o el parser ya eligieron otro destino concreto con el mismo nombre: no se pisa, se avisa. Un despacho sin
  // decidir o el método de una interfaz o clase base de la elegida sí se reemplazan: el perfil dice cuál es.
  const otro = enLinea.find((i) => corto(i.simbolo) === m && !i.despacho && !esAncestro(ctx, i.simbolo.split(".")[0]!, destino.nombre.split(".")[0]!));
  if (otro) {
    inf.problemas.push(`${donde}: contradicts the base: the call already goes to ${otro.simbolo} (${otro.archivo})`);
    return;
  }
  a.invoca = (a.invoca ?? []).filter((i) => !(i.desde === desde && i.linea === linea && corto(i.simbolo) === m));
  a.invoca.push({ desde, archivo: destino.archivo, simbolo: destino.nombre, linea, ...(siFalla ? { siFalla } : {}), ...(f.origen === "perfil" ? { perfil: inf.id } : {}) });
  a.invoca.sort((p, q) => p.linea - q.linea || cmp(p.simbolo, q.simbolo));
  if (a.sinResolver) {
    a.sinResolver = a.sinResolver.filter((s) => !(s.linea === linea && s.llamada.endsWith(m)));
    if (!a.sinResolver.length) delete a.sinResolver;
  }
  inf.aportes++;
}

/**
 * Si la llamada va a un ejecutor genérico que el parser ya conoce (un método con un despacho abierto por un parámetro:
 * `executeUseCase({ useCase })`), la regla completa la `liga` de esa llamada con la clase del destino, como lo haría un
 * extractor: el ejecutor queda en el recorrido y sigue solo por la implementación de este llamador.
 */
function ligar(ctx: Ctx, inf: InformeRegla, ruta: string, linea: number, destino: { archivo: string; nombre: string }): boolean {
  const desde = quienEn(ctx, ruta, linea);
  const a = ctx.archivos.get(ruta);
  if (!desde || !a) return false;
  const clase = destino.nombre.includes(".") ? destino.nombre.slice(0, destino.nombre.lastIndexOf(".")) : null;
  if (!clase) return false;
  for (const i of a.invoca ?? []) {
    if (i.desde !== desde || i.linea !== linea) continue;
    const ejecutor = ctx.archivos.get(i.archivo);
    const pors = new Set((ejecutor?.invoca ?? []).filter((d) => d.desde === i.simbolo && d.despacho && d.archivo === destino.archivo && d.simbolo === destino.nombre).map((d) => d.despacho!.por));
    if (pors.size !== 1) continue;
    const por = [...pors][0]!;
    const ya = (i.liga ?? []).find((l) => l.por === por);
    if (ya?.a?.some((cadena) => cadena[0] === `${destino.archivo}#${clase}`)) {
      inf.confirma++;
      return true;
    }
    i.liga = [...(i.liga ?? []).filter((l) => l.por !== por), { por, a: [[`${destino.archivo}#${clase}`]] }];
    i.perfil = inf.id;
    inf.aportes++;
    return true;
  }
  return false;
}

/** ¿`base` es la clase `hija` o una de sus bases (interfaz o clase abstracta que esta implementa)? */
function esAncestro(ctx: Ctx, base: string, hija: string): boolean {
  const vistas = new Set<string>();
  const pila = [hija];
  while (pila.length) {
    const c = pila.pop()!;
    if (c === base) return true;
    if (vistas.has(c)) continue;
    vistas.add(c);
    for (const x of ctx.clases.get(c) ?? []) pila.push(...(x.s.bases ?? []));
  }
  return false;
}

/** El método `m` de la clase `c` o de sus bases del repo, como símbolo del índice. */
function metodoDe(ctx: Ctx, c: string, m: string): { archivo: string; nombre: string } | null {
  const vistas = new Set<string>();
  const pila = [c];
  while (pila.length) {
    const k = pila.shift()!;
    if (vistas.has(k)) continue;
    vistas.add(k);
    const s = simboloUnico(ctx, `${k}.${m}`);
    if (s) return s;
    for (const x of ctx.clases.get(k) ?? []) pila.push(...(x.s.bases ?? []));
  }
  return null;
}

function aplicarInyeccion(ctx: Ctx, r: ReglaDe<"inyeccion">, inf: InformeRegla): void {
  for (const [k, clase] of Object.entries(r.mapa ?? {})) ctx.inyectado.set(k, { clase, regla: r.id });
  if (r.registro) {
    for (const c of coincidencias(ctx, { llamada: r.registro })) {
      const vars = variables(ctx, c);
      const k = primera(r.clave ?? "{asignado}", vars);
      const clase = primera(r.clase ?? "{a0}", vars);
      inf.evidencia.push(ev(c.base.ruta, c.linea));
      if (!k || !clase) {
        inf.problemas.push(`${ev(c.base.ruta, c.linea)}: the registration gives no name or no class`);
        continue;
      }
      ctx.inyectado.set(k, { clase: clase.split(".").pop()!, regla: r.id });
    }
  }
  for (const [k, { clase, regla }] of ctx.inyectado) {
    if (regla !== r.id) continue;
    if (!ctx.clases.has(clase)) inf.problemas.push(`${k}: the class ${clase} is not in the repo`);
  }
}

/** Une las llamadas sobre lo inyectado (`this._repo.save()`) con el método de la clase registrada. */
function aplicarLlamadasInyectadas(ctx: Ctx, r: ReglaDe<"inyeccion">, inf: InformeRegla, f: FuentePerfil): void {
  for (const b of ctx.bases.values()) {
    for (const l of b.llamadas) {
      if (!l.receptor || !l.desde) continue;
      const s0 = b.simbolos.find((x) => x.nombre === l.desde);
      // `this.x`, `self.x`, `@x` o, en Go, `<receptor>.x` (`s.repo` en `func (s *Service)`).
      const k = (s0?.receptor && l.receptor.startsWith(`${s0.receptor}.`) ? l.receptor.slice(s0.receptor.length + 1) : l.receptor).replace(/^(this|self)\.|^@|^\$this->/, "");
      if (!/^[\w$]+$/.test(k)) continue;
      const iny = ctx.inyectado.get(k);
      if (!iny || iny.regla !== r.id) continue;
      if (r.en && !cumple(r.en, b, b.simbolos.find((s) => s.nombre === l.desde) ?? null)) continue;
      inf.coincidencias++;
      const donde = ev(b.ruta, l.linea);
      const destino = metodoDe(ctx, iny.clase, l.nombre);
      if (!destino) {
        // Un método heredado de una librería (`save` de un ORM): no es un hueco del perfil.
        continue;
      }
      unir(ctx, inf, f, b.ruta, l.linea, destino, l.siFalla);
      if (!inf.evidencia.includes(donde)) inf.evidencia.push(donde);
    }
  }
}

function aplicarDespacho(ctx: Ctx, r: ReglaDe<"despacho">, inf: InformeRegla, f: FuentePerfil): void {
  for (const c of coincidencias(ctx, r)) {
    const donde = ev(c.base.ruta, c.linea);
    inf.coincidencias++;
    inf.evidencia.push(donde);
    const mensaje = primera(r.mensaje ?? "{a0}", variables(ctx, c, true));
    if (!mensaje) {
      inf.problemas.push(`${donde}: the message gives no class`);
      continue;
    }
    const destino = primera(r.destino, variables(ctx, { ...c, extra: { mensaje } }));
    const s = destino ? simboloUnico(ctx, destino, c.base.ruta) : null;
    if (!s) {
      inf.problemas.push(`${donde}: the target ${destino ?? "(no value)"} is not a single symbol of the repo`);
      continue;
    }
    if (ligar(ctx, inf, c.base.ruta, c.linea, s)) continue;
    unir(ctx, inf, f, c.base.ruta, c.linea, s, c.llamada?.siFalla);
  }
}

const PARECE_SQL = /^\s*(select|insert|update|delete|merge|replace|with)\b/i;
const ESCRIBE_SQL = /^\s*(insert|update|delete|merge|replace)\b/i;
/** La tabla principal de un SQL: la de `INSERT INTO`, `UPDATE`, `DELETE FROM` o el primer `FROM`. */
export function tablaDeSql(sql: string): string | null {
  const m = /\b(?:insert\s+into|update|delete\s+from|from|join)\s+([`"[]?[\w.]+[`"\]]?)/i.exec(sql);
  return m ? m[1]!.replace(/[`"[\]]/g, "").split(".").pop()! : null;
}

function aplicarAcceso(ctx: Ctx, r: ReglaDe<"acceso">, inf: InformeRegla, f: FuentePerfil): void {
  for (const c of coincidencias(ctx, r)) {
    const l = c.llamada!;
    const vars0 = variables(ctx, c, true);
    let sql: string | null = null;
    if (r.sql) {
      for (const p of Array.isArray(r.sql) ? r.sql : [r.sql]) {
        const v = evaluar(p, variables(ctx, c));
        if (v && PARECE_SQL.test(v)) {
          sql = v;
          break;
        }
      }
      // Una llamada sin SQL literal (armado en otra parte) no se cuenta como acceso de esta regla.
      if (!sql) continue;
    }
    const escribe = sql ? ESCRIBE_SQL.test(sql) : r.escribe ? coincideAlguno(r.escribe, l.nombre) : false;
    if (!sql && !escribe && r.lee && !coincideAlguno(r.lee, l.nombre)) continue;
    const donde = ev(c.base.ruta, c.linea);
    inf.coincidencias++;
    inf.evidencia.push(donde);
    const sqlTabla = sql ? tablaDeSql(sql) : null;
    const vars = (n: string) => (n === "sql_tabla" ? sqlTabla : vars0(n));
    const tabla = (r.tabla ? primera(r.tabla, vars) : sqlTabla)?.replace(/^["']|["']$/g, "");
    if (!tabla) {
      inf.problemas.push(`${donde}: no table (none of the templates gave a value)`);
      continue;
    }
    const verbo = escribe ? "escribe_en" : "lee_de";
    const previo = ctx.x.tablas.filter((t) => t.archivo === c.base.ruta && t.linea === c.linea);
    if (previo.some((t) => t.modelo.toLowerCase() === tabla.toLowerCase())) {
      inf.confirma++;
      continue;
    }
    if (previo.length) {
      inf.problemas.push(`${donde}: contradicts the parser: this line already accesses ${previo.map((t) => t.modelo).join(", ")}`);
      continue;
    }
    ctx.x.tablas.push({ paquete: paqueteDe(ctx.repo, c.base.ruta), archivo: c.base.ruta, linea: c.linea, modelo: tabla, verbo, ...(f.origen === "perfil" ? { perfil: r.id } : {}) });
    inf.aportes++;
  }
}

/** Envolturas: después de que el índice leyó las del texto. */
function aplicarEnvoltura(ctx: Ctx, r: ReglaDe<"envoltura">, inf: InformeRegla): void {
  /** El método que atiende el endpoint, para el selector `en` (dec. 295: `quitar` lo ignoraba y sacaba la pieza de todos). */
  const simboloDe = (e: (typeof ctx.x.endpoints)[number]) => {
    const b = ctx.bases.get(e.archivo);
    const s = b?.simbolos.filter((x) => (x.tipo === "metodo" || x.tipo === "funcion") && x.linea <= e.linea && x.fin >= e.linea).sort((p, q) => p.fin - p.linea - (q.fin - q.linea))[0] ?? null;
    return { b, s };
  };
  for (const e of ctx.x.endpoints) {
    const aplica = () => {
      if (!r.en) return true;
      const { b, s } = simboloDe(e);
      return !!b && !!s && cumple(r.en, b, s);
    };
    if (r.quitar && e.envuelve?.length && aplica()) {
      const antes = e.envuelve.length;
      e.envuelve = e.envuelve.filter((w) => !coincideAlguno(r.quitar, w.nombre));
      if (e.envuelve.length < antes) {
        inf.coincidencias += antes - e.envuelve.length;
        inf.aportes += antes - e.envuelve.length;
        inf.evidencia.push(ev(e.archivo, e.linea));
      }
      if (!e.envuelve.length) delete e.envuelve;
    }
    if (!r.anotacion || !r.rol) continue;
    const b = ctx.bases.get(e.archivo);
    if (!b) continue;
    const s = b.simbolos.filter((x) => (x.tipo === "metodo" || x.tipo === "funcion") && x.linea <= e.linea && x.fin >= e.linea).sort((p, q) => p.fin - p.linea - (q.fin - q.linea))[0] ?? null;
    if (!s || !cumple(r.en, b, s)) continue;
    const c = claseDe(b, s);
    const hits: Array<{ a: AnotacionBase; alcance: "ruta" | "clase" }> = [
      ...s.anotaciones.filter((a) => coincideAnotacion(r.anotacion!, a)).map((a) => ({ a, alcance: "ruta" as const })),
      ...(c ? c.anotaciones.filter((a) => coincideAnotacion(r.anotacion!, a)).map((a) => ({ a, alcance: "clase" as const })) : []),
    ];
    for (const { a, alcance } of hits) {
      inf.coincidencias++;
      inf.evidencia.push(ev(b.ruta, a.linea));
      const nombre = primera(r.nombre ?? "{anotacion}", variables(ctx, { base: b, simbolo: s, anot: a, linea: a.linea })) ?? a.nombre;
      if ((e.envuelve ?? []).some((w) => w.nombre === nombre && w.archivo === b.ruta && w.linea === a.linea)) {
        inf.confirma++;
        continue;
      }
      (e.envuelve ??= []).push({ nombre, rol: r.rol, alcance, archivo: b.ruta, linea: a.linea, origen: "perfil" });
      inf.aportes++;
    }
  }
}

// ---------------------------------------------------------------- capas

export interface CapasDelPerfil {
  archivos: Record<string, string>;
  simbolos: Record<string, string>;
}

function aplicarCapas(ctx: Ctx, f: FuentePerfil, informes: InformeRegla[]): CapasDelPerfil {
  const out: CapasDelPerfil = { archivos: {}, simbolos: {} };
  const reglas = f.perfil.capas ?? [];
  const infs = reglas.map((r, i) => {
    const inf = nuevoInforme(`capa-${i + 1}-${r.capa}`, "capa", f);
    informes.push(inf);
    return inf;
  });
  const soloRuta = (s: Selector) => !s.simbolo && !s.clase && !s.anotacion && !s.hereda && !s.tipo;
  const codigo = new Set([...ctx.archivos.keys(), ...ctx.bases.keys()]);
  for (const ruta of [...codigo].sort(cmp)) {
    const b = ctx.bases.get(ruta) ?? { ruta, lenguaje: "typescript" as const, imports: [], simbolos: [], llamadas: [], locales: [], errores: [] };
    const i = reglas.findIndex((r) => soloRuta(r.donde) && cumple(r.donde, b, null));
    if (i >= 0) {
      out.archivos[ruta] = reglas[i]!.capa;
      infs[i]!.coincidencias++;
      infs[i]!.aportes++;
      infs[i]!.evidencia.push(ruta);
    }
    for (const s of b.simbolos) {
      const j = reglas.findIndex((r) => !soloRuta(r.donde) && cumple(r.donde, b, s));
      if (j < 0) continue;
      out.simbolos[`${ruta}#${s.nombre}`] = reglas[j]!.capa;
      infs[j]!.coincidencias++;
      infs[j]!.aportes++;
      infs[j]!.evidencia.push(ev(ruta, s.linea));
    }
  }
  return out;
}

// ---------------------------------------------------------------- entrada

export interface ResultadoPerfil {
  reglas: InformeRegla[];
  capas: CapasDelPerfil;
  /** Se aplica después de que el índice lee la envoltura del texto. */
  envolturas: () => void;
}

/**
 * Aplica las fuentes en orden (primero los frameworks que trae FlowBrain, después el perfil del proyecto, que puede
 * corregirlos). `bases` es la base de todos los archivos que las reglas pueden mirar.
 */
export function aplicarPerfiles(repo: RepoFuente, x: Extraccion, bases: BaseArchivo[], fuentes: FuentePerfil[]): ResultadoPerfil {
  const ctx = crearCtx(repo, x, bases);
  const informes: InformeRegla[] = [];
  const capas: CapasDelPerfil = { archivos: {}, simbolos: {} };
  const pendientesEnvoltura: Array<() => void> = [];
  for (const f of fuentes) {
    const reglas = f.perfil.reglas ?? [];
    const inf = new Map(reglas.map((r) => [r.id, nuevoInforme(r.id, r.tipo, f)]));
    for (const r of reglas) informes.push(inf.get(r.id)!);
    // Primero el contenedor (lo usan los despachos para saber la clase de un campo), después lo demás.
    for (const r of reglas) if (r.tipo === "inyeccion") aplicarInyeccion(ctx, r, inf.get(r.id)!);
    for (const r of reglas) {
      const i = inf.get(r.id)!;
      if (r.tipo === "endpoint" || r.tipo === "entrada") aplicarEndpoint(ctx, r, i, f);
      else if (r.tipo === "inyeccion") aplicarLlamadasInyectadas(ctx, r, i, f);
      else if (r.tipo === "despacho") aplicarDespacho(ctx, r, i, f);
      else if (r.tipo === "acceso") aplicarAcceso(ctx, r, i, f);
      else if (r.tipo === "envoltura") pendientesEnvoltura.push(() => aplicarEnvoltura(ctx, r, i));
    }
    const c = aplicarCapas(ctx, f, informes);
    // Lo que el perfil del proyecto dice pisa a lo de un framework.
    Object.assign(capas.archivos, c.archivos);
    Object.assign(capas.simbolos, c.simbolos);
  }
  const cerrar = () => {
    for (const i of informes) i.estado = i.coincidencias === 0 ? "sin_coincidencias" : i.problemas.length ? "con_problemas" : "ok";
  };
  cerrar();
  return {
    reglas: informes,
    capas,
    envolturas: () => {
      for (const p of pendientesEnvoltura) p();
      cerrar();
    },
  };
}
