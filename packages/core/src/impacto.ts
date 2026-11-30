import { cmpTuple } from "./canonical.js";
import type { Ficha } from "./funcionalidades.js";
import type { Graph } from "./schema.js";
import { SUBIR_JS, type LlamadaParaSubir } from "./subir.js";

/**
 * Modelo de dependencias del visor: "A depende de B" (si B cambia, A puede verse afectado). Alimenta dos vistas:
 * el mapa de dependencias entre funcionalidades y el análisis de impacto. Combina el grafo técnico (servicios que
 * llaman, leen o escriben) con lo que derivan las fichas (funcionalidad que usa otra, toca una tabla o llama a un
 * endpoint), así sirve para cualquier pieza: tabla, endpoint, servicio, externo o funcionalidad.
 */

/** [desde, hasta, verbo, veces]: `desde` depende de `hasta`. */
export type Dependencia = [string, string, string, number];

/** Verbos del grafo que expresan dependencia, en el sentido de la arista. */
const VERBOS_DEPENDENCIA = new Set(["llama_a", "publica_en", "consume_de", "lee_de", "escribe_en", "depende_de", "usa"]);

export function dependenciasDelGrafo(graph: Graph, fichas: Ficha[]): Dependencia[] {
  const tipo = new Map(graph.nodes.map((n) => [n.id, n.tipo]));
  const m = new Map<string, Dependencia>();
  const sumar = (desde: string, hasta: string, verbo: string, veces = 1) => {
    if (desde === hasta || !tipo.has(desde) || !tipo.has(hasta)) return;
    const k = `${desde}\u0000${hasta}\u0000${verbo}`;
    const d = m.get(k);
    if (d) d[3] += veces;
    else m.set(k, [desde, hasta, verbo, veces]);
  };
  for (const e of graph.edges) {
    if (e.estado === "deprecado") continue;
    // Lo que sale de una funcionalidad lo suman las fichas más abajo, con sus cantidades.
    // (salvo hacia una librería: eso no está en las fichas).
    if (VERBOS_DEPENDENCIA.has(e.verbo) && (tipo.get(e.desde) !== "feat" || tipo.get(e.hasta) === "lib")) {
      sumar(e.desde, e.hasta, e.verbo);
      if (e.endpoint) sumar(e.desde, e.endpoint, "llama_a");
    }
    // Una funcionalidad depende del servicio que la implementa; una tabla, de la base donde vive.
    if (e.verbo === "implementa") sumar(e.hasta, e.desde, "implementa");
    if (e.verbo === "vive_en" && tipo.get(e.desde) === "tabla") sumar(e.desde, e.hasta, "vive_en");
    // Una cola depende de quien publica en ella: si cambia el mensaje, se ven afectados los que consumen.
    if (e.verbo === "publica_en") sumar(e.hasta, e.desde, "alimenta");
  }
  // Una funcionalidad usa los componentes que dibujan sus pantallas: cambiar un componente del sistema de diseño
  // llega a ellas (la pantalla no arrastra a su funcionalidad por propagación, así que se suma directo).
  const funcionalidadesDe = new Map<string, string[]>();
  for (const e of graph.edges) if (e.verbo === "implementa" && tipo.get(e.desde) === "pantalla" && tipo.get(e.hasta) === "feat") funcionalidadesDe.set(e.desde, [...(funcionalidadesDe.get(e.desde) ?? []), e.hasta]);
  for (const e of graph.edges) if (e.verbo === "usa" && e.estado !== "deprecado" && tipo.get(e.hasta) === "componente") for (const f of funcionalidadesDe.get(e.desde) ?? []) sumar(f, e.hasta, "usa");
  for (const f of fichas) {
    for (const u of f.usaFuncionalidades) {
      const dueña = fichas.find((x) => x.id === u);
      const endpoints = dueña ? new Set(f.usa.filter((x) => x.endpoint && dueña.expone.includes(x.endpoint)).map((x) => x.endpoint)).size : 0;
      sumar(f.id, u, "usa", Math.max(1, endpoints));
    }
    for (const d of f.datos) {
      if (d.escribe) sumar(f.id, d.tabla, "escribe_en", d.escribe);
      if (d.lee) sumar(f.id, d.tabla, "lee_de", d.lee);
    }
    for (const u of f.usa) {
      if (u.endpoint) sumar(f.id, u.endpoint, "llama_a", u.veces);
      else sumar(f.id, u.hasta, "llama_a", u.veces);
    }
  }
  return [...m.values()].sort((a, b) => cmpTuple([a[0], a[1], a[2]], [b[0], b[1], b[2]]));
}

/**
 * Recorrido inverso por niveles, en JavaScript plano: lo usan el visor (embebido) y los tests (evaluado), así hay
 * una sola implementación. Nivel 1 son las piezas que dependen directo del origen; nivel 2, las que dependen de esas.
 * `implementa` solo se sigue desde el origen: cambiar un servicio afecta a lo que implementa, pero llegar a un
 * servicio por propagación no arrastra a todas sus funcionalidades. Una cola a la que se llegó porque cambió quien
 * publica afecta a los que consumen, no a los demás que publican.
 */
export const IMPACTO_JS = String.raw`function impacto(deps, origen) {
  var entran = {};
  deps.forEach(function (d) { (entran[d[1]] = entran[d[1]] || []).push(d); });
  var visto = {}, por = {}, niveles = [], frente = [origen];
  visto[origen] = true;
  while (frente.length) {
    var nivel = [];
    frente.forEach(function (id) {
      (entran[id] || []).forEach(function (d) {
        if (d[2] === "implementa" && id !== origen) return;
        if (d[2] === "publica_en" && por[id] === "alimenta") return;
        if (visto[d[0]]) return;
        visto[d[0]] = true;
        por[d[0]] = d[2];
        nivel.push({ id: d[0], via: id, verbo: d[2] });
      });
    });
    if (!nivel.length) break;
    nivel.sort(function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; });
    niveles.push(nivel);
    frente = nivel.map(function (x) { return x.id; });
  }
  return niveles;
}`;

/**
 * La otra dirección: de qué depende una pieza (lo que, si cambia, la afecta a ella), por niveles. Las mismas reglas:
 * "implementa" solo desde el origen, y un servicio alcanzado no se expande (sería todo lo que ese servicio toca).
 * `tipo(id)` da el tipo de cada pieza. La usan el visor y el MCP.
 */
export const DEPENDE_JS = String.raw`function dependeDe(deps, origen, tipo, tope) {
  var salen = {};
  deps.forEach(function (d) { (salen[d[0]] = salen[d[0]] || []).push(d); });
  var visto = {}, niveles = [], frente = [origen];
  visto[origen] = true;
  // Sin tope por defecto (dec. 264): termina porque no repite piezas. tope solo si quien llama lo pide.
  while (frente.length && niveles.length < (tope || Infinity)) {
    var nivel = [];
    frente.forEach(function (id) {
      if (id !== origen && tipo(id) === "svc") return;
      (salen[id] || []).forEach(function (d) {
        if (d[2] === "implementa" && id !== origen) return;
        if (visto[d[1]]) return;
        visto[d[1]] = true;
        nivel.push({ id: d[1], via: id, verbo: d[2] });
      });
    });
    if (!nivel.length) break;
    nivel.sort(function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; });
    niveles.push(nivel);
    frente = nivel.map(function (x) { return x.id; });
  }
  return niveles;
}`;

export interface Afectado {
  id: string;
  /** Pieza de la que depende (del nivel anterior) y cómo. */
  via: string;
  verbo: string;
}

export const impacto = new Function(`${IMPACTO_JS}; return impacto;`)() as (deps: Dependencia[], origen: string) => Afectado[][];
export const dependeDe = new Function(`${DEPENDE_JS}; return dependeDe;`)() as (deps: Dependencia[], origen: string, tipo: (id: string) => string | undefined, tope?: number) => Afectado[][];

/**
 * El impacto de código (un símbolo o los de un archivo), con una sola implementación para el MCP (`impacto` de un
 * símbolo) y el visor (Impacto), dec. 283. Antes eran dos: el visor seguía llamadas y usos de tipos y saltaba al grafo
 * por los endpoints y las funcionalidades alcanzados; `impacto` del MCP era `quien_llama` (solo llamadas, sin seguir
 * por el grafo), y la misma pregunta daba dos respuestas.
 *
 * A lo ancho desde `origen` (ids de símbolos), así cada pieza queda en su `profundidad` mínima (dec. 281):
 * - Código: quien llama (`llama_a`) o nombra (`usa`) a cada símbolo alcanzado; por encima de un ejecutor genérico, solo
 *   los llamadores que le pasan la clase por la que se llegó (`subirPorLlamada`, dec. 259).
 * - Puentes al grafo (`e.puentes(id)`): el endpoint que atiende un símbolo, el que envuelve (un middleware, una guarda)
 *   y la funcionalidad dueña de su archivo.
 * - Grafo: las mismas reglas que `impacto` (`implementa` solo desde una pieza a la que se llegó por un puente; una cola
 *   a la que se llegó porque cambió quien publica afecta a los que consumen).
 *
 * `e`: `{ sube(id) → [{ o, v, x }], clase(id), puentes(id) → [{ id, verbo, via? }], deps, esPieza(id), marcados? }`.
 * Devuelve las piezas por profundidad (`niveles[i]` = profundidad i + 1; puede haber una vacía en el medio, cuando lo
 * único que pasa a esa profundidad es volver a subir por un ejecutor con otra clase). Necesita `SUBIR_JS`.
 */
export const IMPACTO_CODIGO_JS = String.raw`function impactoDeCodigo(origen, e) {
  var entran = {};
  (e.deps || []).forEach(function (d) { (entran[d[1]] = entran[d[1]] || []).push(d); });
  var visto = {}, por = {}, puenteada = {}, niveles = [], frente = [], expandido = {};
  (e.marcados || []).forEach(function (id) { visto[id] = true; });
  origen.forEach(function (id) { visto[id] = true; expandido[id + "|"] = true; frente.push({ id: id, r: null, cod: true }); });
  var porId = function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; };
  // Todo en orden de id: el MCP y el visor nombran igual cada símbolo (repo:ruta#Nombre), así llegan a lo mismo y por
  // el mismo camino (el "via" de cada pieza), sea cual sea el orden en que cada uno guarda las llamadas.
  for (var prof = 1; frente.length; prof++) {
    var nivel = [], sig = [];
    frente.sort(function (a, b) { return porId(a, b) || ((a.r ? a.r.por + "=" + a.r.clase : "") < (b.r ? b.r.por + "=" + b.r.clase : "") ? -1 : 1); });
    frente.forEach(function (f) {
      if (f.cod) {
        e.sube(f.id).slice().sort(function (a, b) { return a.o < b.o ? -1 : a.o > b.o ? 1 : a.v < b.v ? -1 : a.v > b.v ? 1 : 0; }).forEach(function (r) {
          var s = subirPorLlamada(f.r, r.x || {}, e.clase(f.id));
          if (!s.sigue) return;
          if (!visto[r.o]) { visto[r.o] = true; nivel.push({ id: r.o, via: f.id, verbo: r.v, profundidad: prof }); }
          var k = r.o + "|" + (s.r ? s.r.por + "=" + s.r.clase : "");
          if (!expandido[k]) { expandido[k] = true; sig.push({ id: r.o, r: s.r, cod: true }); }
        });
        e.puentes(f.id).slice().sort(porId).forEach(function (p) {
          if (visto[p.id] || !e.esPieza(p.id)) return;
          visto[p.id] = true; puenteada[p.id] = true;
          nivel.push({ id: p.id, via: p.via || f.id, verbo: p.verbo, profundidad: prof });
          sig.push({ id: p.id, cod: false });
        });
      } else {
        (entran[f.id] || []).forEach(function (d) {
          if (d[2] === "implementa" && !puenteada[f.id]) return;
          if (d[2] === "publica_en" && por[f.id] === "alimenta") return;
          if (visto[d[0]]) return;
          visto[d[0]] = true; por[d[0]] = d[2];
          nivel.push({ id: d[0], via: f.id, verbo: d[2], profundidad: prof });
          sig.push({ id: d[0], cod: false });
        });
      }
    });
    nivel.sort(function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; });
    niveles.push(nivel);
    frente = sig;
  }
  while (niveles.length && !niveles[niveles.length - 1].length) niveles.pop();
  return niveles;
}`;

export interface AfectadoDeCodigo extends Afectado {
  profundidad: number;
}
export interface EntradaImpactoCodigo {
  sube(id: string): Array<{ o: string; v: string; x?: LlamadaParaSubir | null }>;
  clase(id: string): string | null;
  puentes(id: string): Array<{ id: string; verbo: string; via?: string }>;
  deps: Dependencia[];
  esPieza(id: string): boolean;
  marcados?: string[];
}
export const impactoDeCodigo = new Function(`${SUBIR_JS}; ${IMPACTO_CODIGO_JS}; return impactoDeCodigo;`)() as (origen: string[], e: EntradaImpactoCodigo) => AfectadoDeCodigo[][];
