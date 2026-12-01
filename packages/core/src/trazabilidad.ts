import { cmp } from "./canonical.js";
import type { Contexto } from "./engine/contexto.js";
import { ConsultaError, normalizar } from "./engine/herramientas.js";
import type { Ficha, Paso } from "./funcionalidades.js";
import type { EnvolturaEndpoint, Graph } from "./schema.js";
import { capaDe, contarPorCapa, SIN_CAPA, type Capa } from "./capas.js";

/**
 * Trazabilidad completa de un nodo: la cadena de punta a punta que pasa por él, en las dos direcciones y solo por
 * relaciones de flujo. Hacia arriba, quién llega a él (funcionalidad → pantalla → hook o componente → método que
 * llama); hacia abajo, a dónde va (endpoint → método que lo atiende → los que llama → tabla, cola o externo),
 * cruzando de cerebro por HTTP, eventos o colas. Las dos direcciones nunca se mezclan: lo que se alcanzó subiendo no
 * se expande bajando (sería la otra pantalla de la misma funcionalidad, un vecino lateral), y un servicio alcanzado
 * no se expande (sería todo lo que el servicio hace).
 *
 * Los pasos de los recorridos (métodos, hooks) entran como nodos propios (`m:<archivo>#<símbolo>`), así la cadena
 * de una tabla sube por los métodos que la tocan de verdad y no por todo el archivo. Cada arista lleva su evidencia
 * `repo:ruta#Ln`.
 *
 * JavaScript plano dentro de `String.raw` (sin backticks ni `${`): lo embebe el visor (Mapa 3D) y lo evalúan el MCP
 * y los tests, así hay una sola implementación.
 */

/** Lo que necesita la red de flujo: el grafo (con los ids como los ve quien la usa), las fichas y las trazas entre cerebros. */
export interface EntradaRed {
  /** `envuelve`: en un endpoint, su envoltura (middleware, guardas, validación…), en orden (atributo del nodo). */
  nodos: Array<{ id: string; tipo: string; c?: string | number | null; nombre?: string; archivo?: string | null; envuelve?: EnvolturaEndpoint[] | null }>;
  /**
   * s: desde, h: hasta, v: verbo, ev: evidencia, p: endpoint (si la arista va a un servicio por un endpoint), col: las
   * columnas que lee o escribe (un acceso a una tabla, si se conocen).
   */
  aristas: Array<{ s: string; h: string; v: string; ev?: string | null; p?: string | null; col?: string[] | null }>;
  fichas?: Array<Pick<Ficha, "id" | "recorridos"> & { pantallas?: Array<{ id: string; recorrido: { pasos: Paso[]; truncado?: true } }> }>;
  /** Trazas entre cerebros (`trazasCruzadas`), con los ids ya prefijados. */
  cruzado?: { pantallas: Record<string, { pasos: Paso[] }>; backs: Record<string, { pasos: Paso[]; truncado?: true }> };
  /**
   * Llamadas sin resolver (deriva, y en el MCP también las del índice): `pref` es el prefijo del cerebro (`web/`, o
   * vacío con uno solo); `tipo` el del hueco (por defecto `sin_resolver`; `otro_cerebro` si la atiende otro cerebro).
   */
  huecos?: Array<{ pref: string; ev: string; texto: string; tipo?: string }>;
  /** Varios cerebros: los ids llevan `cerebro/` y la evidencia de un paso se ubica con el prefijo de su dueño. */
  multi?: boolean;
}

export const RED_FLUJO_JS = String.raw`function redDeFlujo(d) {
  var tipo = {}, cer = {}, nombre = {}, archivoDe = {};
  d.nodos.forEach(function (n) { tipo[n.id] = n.tipo; cer[n.id] = n.c === undefined ? null : n.c; nombre[n.id] = n.nombre || n.id; if (n.archivo) archivoDe[n.id] = n.archivo; });
  // Envoltura (envuelve): lo que corre antes o alrededor del handler de cada endpoint no es una arista del flujo. Se
  // guarda por endpoint (envuelve) y, al revés, por el método con su código ("m:" + simbolo) y por su archivo
  // (envuelvePor), para que la traza de un middleware diga a qué endpoints envuelve.
  var envuelve = {}, envuelvePor = {};
  d.nodos.forEach(function (n) {
    if (!n.envuelve || !n.envuelve.length) return;
    var p0 = d.multi && n.id.indexOf("/") > 0 ? n.id.slice(0, n.id.indexOf("/") + 1) : "";
    envuelve[n.id] = n.envuelve;
    n.envuelve.forEach(function (w) {
      var ks = w.simbolo ? ["m:" + p0 + w.simbolo, p0 + w.simbolo.split("#")[0]] : [];
      ks.forEach(function (k) {
        var l = envuelvePor[k] = envuelvePor[k] || [];
        var x = l.filter(function (y) { return y.nombre === w.nombre && y.ev === w.evidencia; })[0];
        if (!x) l.push(x = { nombre: w.nombre, rol: w.rol, ev: w.evidencia, simbolo: w.simbolo, endpoints: [] });
        if (x.endpoints.indexOf(n.id) < 0) x.endpoints.push(n.id);
      });
    });
  });
  var sale = {}, entra = {}, metodo = {}, porArchivo = {}, enArchivo = {}, huecos = {}, claves = {};
  // Camino de error (si_falla): lo que cada paso llama solo si algo falla no es una arista del flujo. Se guarda aparte,
  // por paso (siFalla), y al revés, por manejador (fallaDe) y por el archivo del manejador (fallaPorArchivo).
  var siFalla = {}, fallaDe = {}, fallaPorArchivo = {};
  // Los recorridos como pilas de ids (mids y niveles): por dónde pasa de verdad cada camino. Un método compartido (un
  // ejecutor genérico) junta las aristas de todos sus llamadores; las pilas dicen cuál llamador va con cuál llamado.
  var recs = [];
  // Cada arista de un recorrido recuerda a sus dueños (los endpoints o pantallas cuyo recorrido la usa): un método
  // compartido (un ejecutor genérico, un adaptador) junta las aristas de todos, y bajando desde un origen solo se
  // siguen las de los recorridos que pasan por ese camino. Las del grafo (sin dueño) valen para cualquiera.
  // Un acceso a una tabla guarda las columnas que lee o escribe; dos accesos iguales (otro dueño, otra línea) las suman.
  function sumarCols(x, cols) {
    if (!cols || !cols.length) return;
    x.col = x.col || [];
    cols.forEach(function (c) { if (x.col.indexOf(c) < 0) x.col.push(c); });
    x.col.sort();
  }
  function arista(a, b, v, ev, via, duenio, cols) {
    if (a === b) return;
    var k = a + "\u0000" + b + "\u0000" + v;
    if (claves[k]) { if (duenio && claves[k].du) claves[k].du[duenio] = true; sumarCols(claves[k], cols); return; }
    var x = { a: a, b: b, v: v, ev: ev || null, via: via || null, du: null, col: null };
    if (duenio) { x.du = {}; x.du[duenio] = true; }
    sumarCols(x, cols);
    claves[k] = x;
    (sale[a] = sale[a] || []).push(x); (entra[b] = entra[b] || []).push(x);
  }
  function hueco(id, texto, ev) {
    var l = huecos[id] = huecos[id] || [];
    if (!l.some(function (h) { return h.texto === texto && h.ev === ev; })) l.push({ texto: texto, ev: ev || null });
  }
  function heredar(mid, duenio) {
    var ss = sale[mid] || [];
    if (ss.some(function (x) { return x.du && x.du[duenio]; })) return;
    var primero = null;
    ss.forEach(function (x) { if (!primero && x.du) primero = Object.keys(x.du).sort()[0]; });
    if (!primero) return;
    var pila = [mid], visto = {};
    while (pila.length) {
      var m = pila.pop();
      if (visto[m]) continue;
      visto[m] = true;
      (sale[m] || []).forEach(function (x) { if (x.du && x.du[primero]) { x.du[duenio] = true; if (tipo[x.b] === "metodo") pila.push(x.b); } });
    }
  }
  function pref(id) { if (!d.multi) return ""; var i = id.indexOf("/"); return i > 0 ? id.slice(0, i + 1) : ""; }
  /** Los pasos de un recorrido como nodos: el dueño (endpoint o pantalla) llama al primero y cada uno a los de un nivel más. */
  function recorrer(duenio, pasos, truncado) {
    if (!tipo[duenio]) return {};
    var p0 = pref(duenio), pila = [], alcanza = {}, front = tipo[duenio] === "pantalla", rec = { duenio: duenio, mids: [], niv: [] };
    if ((pasos || []).length) recs.push(rec);
    (pasos || []).forEach(function (p) {
      var archivo = p.evidencia.split("#")[0], mid = "m:" + p0 + archivo + "#" + p.simbolo;
      rec.mids.push(mid); rec.niv.push(p.nivel);
      if (!metodo[mid]) {
        // Un índice anterior a la versión 7 dice "otros" para lo que no tiene capa (dec. 280).
        metodo[mid] = { id: mid, simbolo: p.simbolo, ev: p.evidencia, capa: !p.capa || p.capa === "otros" ? "sin_capa" : p.capa, archivo: tipo[p0 + archivo] ? p0 + archivo : null, c: cer[duenio], front: front };
        if (metodo[mid].archivo) (porArchivo[p0 + archivo] = porArchivo[p0 + archivo] || []).push(mid);
        // Por archivo de la evidencia, haya o no un nodo del archivo en el grafo: ahí se ubican los huecos.
        (enArchivo[p0 + archivo] = enArchivo[p0 + archivo] || []).push(mid);
        tipo[mid] = "metodo"; cer[mid] = cer[duenio]; nombre[mid] = p.simbolo;
        if (p.soloSiFalla) metodo[mid].soloSiFalla = true;
      }
      // Corre solo si algo falla mientras ningún recorrido llegue a él por el flujo normal (dec. 265).
      if (!p.soloSiFalla) delete metodo[mid].soloSiFalla;
      pila.length = p.nivel;
      var padre = (p.nivel > 0 && pila[p.nivel - 1]) || duenio;
      arista(padre, mid, padre === duenio ? (front ? "dibuja" : "atiende") : "llama_a", p.evidencia, p.via, duenio);
      pila[p.nivel] = mid;
      if (p.aviso) hueco(mid, p.aviso, p.evidencia);
      if (p.rol) metodo[mid].rol = p.rol;
      (p.siFalla || []).forEach(function (f) {
        // Con varios cerebros, el archivo del manejador puede llegar ya con el prefijo (es el id de un nodo archivo).
        var fa = p0 && String(f.archivo).indexOf(p0) === 0 ? String(f.archivo).slice(p0.length) : f.archivo;
        var hid = "m:" + p0 + fa + "#" + f.simbolo, l = siFalla[mid] = siFalla[mid] || [];
        if (!l.some(function (x) { return x.id === hid; })) l.push({ id: hid, nombre: f.simbolo, ev: f.evidencia, rol: f.rol || null });
        var u = fallaDe[hid] = fallaDe[hid] || { nombre: f.simbolo, archivo: p0 + fa, rol: f.rol || null, desde: [] };
        if (!u.desde.some(function (x) { return x.id === mid; })) u.desde.push({ id: mid, nombre: p.simbolo, ev: f.evidencia });
        var pa = fallaPorArchivo[p0 + fa] = fallaPorArchivo[p0 + fa] || [];
        if (pa.indexOf(hid) < 0) pa.push(hid);
      });
      // Un paso repetido resume lo que tocó la primera vez (él y lo que llama): eso ya está en sus aristas, que pasan a
      // ser también de este dueño (las del recorrido que lo expandió primero).
      if (p.repite) { heredar(mid, duenio); return; }
      (p.toca || []).forEach(function (t) {
        var h = t.endpoint && tipo[t.endpoint] ? t.endpoint : t.hasta;
        if (!tipo[h] && t.sinPagina) {
          h = "t:" + p0 + t.hasta;
          tipo[h] = "tabla"; cer[h] = cer[duenio]; nombre[h] = t.hasta;
          hueco(h, "sin_pagina", p.evidencia);
        }
        if (!tipo[h]) { hueco(mid, "fuera_del_grafo:" + (t.endpoint || t.hasta), p.evidencia); return; }
        // Un efecto externo cita la línea de la llamada (transporter.sendMail), no la del método.
        arista(mid, h, t.verbo, t.linea ? p.evidencia.split("#")[0] + "#L" + t.linea : p.evidencia, null, duenio, t.columnas);
        alcanza[h] = true;
      });
      // Un repositorio que le pide los datos a otro servicio no tiene "tabla sin detectar": el recorrido de su cerebro
      // solo (la ficha) lo marcó porque ahí la llamada no se une a nada; con el cruce, ya se sabe a dónde va (dec. 319).
      if (huecos[mid] && (p.toca || []).some(function (t) { return t.verbo === "llama_a" && t.endpoint && tipo[t.endpoint] && cer[t.endpoint] !== cer[mid]; })) {
        huecos[mid] = huecos[mid].filter(function (x) { return x.texto.indexOf("could not detect which table") !== 0; });
      }
    });
    if (truncado) hueco(duenio, "truncado", null);
    return alcanza;
  }
  var alcanzan = {}, conPasos = {};
  function sumar(duenio, r) { conPasos[duenio] = true; var a = alcanzan[duenio] = alcanzan[duenio] || {}; Object.keys(r).forEach(function (k) { a[k] = true; }); }
  (d.fichas || []).forEach(function (f) {
    (f.recorridos || []).forEach(function (r) { if (r.pasos.length) sumar(r.endpoint, recorrer(r.endpoint, r.pasos, r.truncado)); else if (tipo[r.endpoint]) hueco(r.endpoint, "sin_metodo", null); });
    (f.pantallas || []).forEach(function (p) { if (p.recorrido && p.recorrido.pasos.length) sumar(p.id, recorrer(p.id, p.recorrido.pasos, p.recorrido.truncado)); });
  });
  var cz = d.cruzado || { pantallas: {}, backs: {} };
  Object.keys(cz.pantallas || {}).forEach(function (id) { sumar(id, recorrer(id, cz.pantallas[id].pasos, false)); });
  Object.keys(cz.backs || {}).forEach(function (id) { if (cz.backs[id].pasos.length) sumar(id, recorrer(id, cz.backs[id].pasos, cz.backs[id].truncado)); });
  // Lo que el grafo sabe a nivel de pieza. Las llamadas y accesos directos solo completan lo que los pasos no alcanzaron.
  var FLUJO = { llama_a: 1, lee_de: 1, escribe_en: 1, publica_en: 1 };
  var DESDE = { pantalla: 1, endpoint: 1, archivo: 1, test: 1, componente: 1 };
  d.aristas.forEach(function (e) {
    var ts = tipo[e.s], th = tipo[e.h];
    if (!ts || !th) return;
    if (e.v === "implementa" && th === "feat" && (ts === "pantalla" || ts === "endpoint")) arista(e.h, e.s, "implementa", e.ev);
    else if (e.v === "usa" && th === "componente" && ts === "pantalla") arista(e.s, e.h, "usa", e.ev);
    else if (e.v === "contiene" && ts === "svc" && (th === "endpoint" || th === "pantalla")) arista(e.s, e.h, "contiene", e.ev);
    else if (e.v === "consume_de" && th === "queue" && (ts === "svc" || ts === "endpoint")) arista(e.h, e.s, "consume_de", e.ev);
    else if (FLUJO[e.v]) {
      var h = e.p && tipo[e.p] ? e.p : e.h;
      if (DESDE[ts] || (ts === "svc" && tipo[h] === "endpoint" && cer[e.s] !== cer[h])) {
        if (conPasos[e.s] && alcanzan[e.s] && alcanzan[e.s][h]) return;
        arista(e.s, h, e.v, e.ev, null, null, e.col);
      }
    }
  });
  // Un endpoint vive en el servicio de su id: si el grafo no lo dice con "contiene", igual se sabe quién lo atiende.
  d.nodos.forEach(function (n) {
    if (n.tipo !== "endpoint") return;
    var svc = n.id.slice(0, n.id.indexOf(":"));
    if (tipo[svc] === "svc" && !claves[svc + "\u0000" + n.id + "\u0000contiene"]) arista(svc, n.id, "contiene", null);
  });
  // Un componente es el código de su archivo: los pasos que viven ahí son suyos.
  Object.keys(archivoDe).forEach(function (id) { var a = archivoDe[id]; if (porArchivo[a]) porArchivo[id] = (porArchivo[id] || []).concat(porArchivo[a].filter(function (m) { return metodo[m].simbolo === nombre[id] || metodo[m].simbolo.indexOf(nombre[id] + ".") === 0; })); });
  // Una llamada sin resolver va al paso que la contiene: el último del archivo que empieza antes de su línea.
  var linea = function (ev) { var m = /#L(\d+)/.exec(ev || ""); return m ? Number(m[1]) : 0; };
  (d.huecos || []).forEach(function (x) {
    var a = x.pref + x.ev.split("#")[0], l = linea(x.ev), mejor = null;
    (enArchivo[a] || []).forEach(function (m) { var lm = linea(metodo[m].ev); if (lm <= l && (!mejor || lm > linea(metodo[mejor].ev))) mejor = m; });
    if (mejor) hueco(mejor, (x.tipo || "sin_resolver") + ":" + x.texto, x.ev);
  });
  return { tipo: tipo, cer: cer, nombre: nombre, sale: sale, entra: entra, metodo: metodo, porArchivo: porArchivo, huecos: huecos, siFalla: siFalla, fallaDe: fallaDe, fallaPorArchivo: fallaPorArchivo, envuelve: envuelve, envuelvePor: envuelvePor, recs: recs };
}`;

export const TRAZABILIDAD_JS = String.raw`/**
 * Los métodos que están de verdad en los caminos de unas piezas, según los recorridos (recs: { mids, niv } o { mids,
 * pasos }): por cada vez que una aparece, su pila (quién la llamó, hasta el dueño) y lo que cuelga de ella. Un ejecutor
 * compartido (executeUseCase) es una sola caja que llaman muchos: subir por él a todos sus llamadores, o bajar a todo
 * lo que corre, mezcla caminos ajenos; las pilas dicen cuál llamador va con cuál llamado (dec. 244). null si ninguna
 * de las piezas es un paso de los recorridos (entonces no hay nada que restringir).
 */
function enCaminosDe(recs, ids) {
  var ok = null;
  (recs || []).forEach(function (w) {
    var pila = [], n = w.mids.length;
    var niv = function (j) { return w.niv ? w.niv[j] : w.pasos[j].nivel; };
    for (var i = 0; i < n; i++) {
      var nv = niv(i);
      pila.length = nv; pila[nv] = w.mids[i];
      if (!ids[w.mids[i]]) continue;
      ok = ok || {};
      for (var k = 0; k <= nv; k++) if (pila[k]) ok[pila[k]] = true;
      for (var j = i + 1; j < n && niv(j) > nv; j++) ok[w.mids[j]] = true;
    }
  });
  return ok;
}
function trazabilidad(red, origen, tope) {
  tope = tope || Infinity;
  // Un manejador de errores que solo se llama si algo falla no es un paso de ningún recorrido: su cadena es quiénes
  // lo llaman (usadoSiFalla), sin flujo.
  if (!red.tipo[origen] && red.fallaDe && red.fallaDe[origen]) {
    var fo = red.fallaDe[origen];
    return { origen: origen, nodos: [{ id: origen, tipo: "metodo", nombre: fo.nombre, c: null, capa: 5, lado: "origen", dist: 0, profundidad: 0, archivo: fo.archivo, rol: fo.rol }], aristas: [], huecos: [], siFalla: [], usadoSiFalla: fo.desde.map(function (u) { return { manejador: origen, nombre: fo.nombre, desde: u.id, nombreDesde: u.nombre, ev: u.ev }; }), envueltoPor: [], envuelveA: [], truncado: null };
  }
  // Un middleware (o guarda, interceptor…) que no es un paso de ningún recorrido: su cadena es a qué endpoints envuelve.
  var ep0 = red.envuelvePor || {};
  if (!red.tipo[origen] && ep0[origen]) {
    var w0 = ep0[origen][0];
    return { origen: origen, nodos: [{ id: origen, tipo: "metodo", nombre: w0.simbolo ? w0.simbolo.split("#").pop() : w0.nombre, c: null, capa: 5, lado: "origen", dist: 0, profundidad: 0, archivo: null, rol: w0.rol }], aristas: [], huecos: [], siFalla: [], usadoSiFalla: [], envueltoPor: [], envuelveA: ep0[origen].map(function (x) { return { nombre: x.nombre, rol: x.rol, ev: x.ev, endpoints: x.endpoints.slice().sort() }; }), truncado: null };
  }
  if (!red.tipo[origen]) return null;
  var CAPA = { feat: 0, pantalla: 1, componente: 2, archivo: 3, test: 3, endpoint: 4, svc: 5, queue: 6, tabla: 7, db: 7, ext: 8, lib: 8 };
  var capa = function (id) { var t = red.tipo[id]; if (t === "metodo") return red.metodo[id].front ? 2 : 5; return CAPA[t] === undefined ? 9 : CAPA[t]; };
  // El origen y lo que es él mismo: los pasos que viven en su archivo (un archivo, un test, un componente).
  var inicio = [origen].concat(red.porArchivo[origen] || []);
  var esInicio = {}; inicio.forEach(function (x) { esInicio[x] = true; });
  var TOPE_DURO = Infinity;
  var metodosInicio = {};
  inicio.forEach(function (x) { if (red.tipo[x] === "metodo") metodosInicio[x] = true; });
  var camino = Object.keys(metodosInicio).length ? enCaminosDe(red.recs, metodosInicio) : null;
  var lado = {}, dist = {}, orden = [], usadas = [], bajan = [], suben = [];
  inicio.forEach(function (x) { lado[x] = "origen"; dist[x] = 0; orden.push(x); });
  // Por cada paso alcanzado, los recorridos (dueños) por los que se llegó: null es cualquiera. Una arista con dueños
  // solo se sigue si alguno está entre los de su punta; así un método compartido (un ejecutor genérico) no abre los
  // recorridos de los otros endpoints. Un nodo que no es un paso (endpoint, pantalla, tabla) vuelve a cualquiera.
  function correr(haciaAbajo) {
    var cola = inicio.slice(), vistos = {}, activos = {}, libre = {};
    inicio.forEach(function (x) { vistos[x] = true; activos[x] = null; });
    for (var i = 0; i < cola.length && orden.length < TOPE_DURO && i < TOPE_DURO * 4; i++) {
      var x = cola[i], ax = activos[x];
      // Un servicio alcanzado no se expande: sería todo lo que hace. Subiendo, una funcionalidad es el techo.
      if (!esInicio[x] && red.tipo[x] === "svc") continue;
      var as = (haciaAbajo ? red.sale[x] : red.entra[x]) || [];
      for (var j = 0; j < as.length; j++) {
        var e = as[j];
        // "usa" (pantalla → componente) es un vecino de dibujo: solo se sube por él. "contiene" solo desde el origen.
        if (haciaAbajo && e.v === "usa") continue;
        if (e.v === "contiene" && (haciaAbajo ? !esInicio[x] : false)) continue;
        var y = haciaAbajo ? e.b : e.a, ay = null;
        // De un método a otro solo por los caminos reales del origen: no se sube a todos los llamadores de un ejecutor
        // compartido ni se baja a todo lo que corre para otros. Pasando por un endpoint o una pantalla, vale todo.
        if (camino && !libre[x] && red.tipo[x] === "metodo" && red.tipo[y] === "metodo" && !camino[y]) continue;
        var yLibre = !!camino && (libre[x] || red.tipo[x] !== "metodo");
        if (e.du) {
          ay = {};
          var alguno = false;
          for (var k in e.du) if (!ax || ax[k]) { ay[k] = true; alguno = true; }
          if (!alguno) continue;
        }
        if (red.tipo[y] !== "metodo") ay = null;
        usadas.push(e); (haciaAbajo ? bajan : suben).push(e);
        if (yLibre && vistos[y] && !libre[y]) { libre[y] = true; cola.push(y); }
        if (yLibre) libre[y] = true;
        if (!vistos[y]) {
          vistos[y] = true; activos[y] = ay;
          if (lado[y] === undefined) { lado[y] = haciaAbajo ? "abajo" : "arriba"; dist[y] = dist[x] + 1; orden.push(y); }
          cola.push(y);
        } else if (activos[y]) {
          // Se llega de nuevo por otros recorridos: se suman y se vuelve a expandir con ellos.
          var nuevo = false;
          if (!ay) { activos[y] = null; nuevo = true; }
          else for (var q in ay) if (!activos[y][q]) { activos[y][q] = true; nuevo = true; }
          if (nuevo) cola.push(y);
        }
      }
    }
  }
  correr(true); correr(false);
  // Profundidad (dec. 281): la distancia mínima desde el origen por las aristas que la cadena usó, a lo ancho y en su
  // dirección (bajando para lo de abajo, subiendo para lo de arriba). La cola del recorrido de arriba puede volver a
  // expandir una pieza cuando se suman recorridos, así que el orden en que se la encontró no es la distancia.
  function aLoAncho(lista, haciaAbajo) {
    var ady = {}, d = {}, cola = inicio.slice();
    lista.forEach(function (e) { var a = haciaAbajo ? e.a : e.b, b = haciaAbajo ? e.b : e.a; (ady[a] = ady[a] || []).push(b); });
    inicio.forEach(function (x) { d[x] = 0; });
    for (var i = 0; i < cola.length; i++) (ady[cola[i]] || []).forEach(function (y) { if (d[y] === undefined) { d[y] = d[cola[i]] + 1; cola.push(y); } });
    return d;
  }
  var dAbajo = aLoAncho(bajan, true), dArriba = aLoAncho(suben, false);
  orden.forEach(function (x) { var v = lado[x] === "arriba" ? dArriba[x] : lado[x] === "abajo" ? dAbajo[x] : 0; if (v !== undefined) dist[x] = v; });
  // Primero lo más cercano al origen: si hay que cortar, se corta lo más lejano.
  var todos = orden.slice().sort(function (a, b) { return dist[a] - dist[b] || (a < b ? -1 : a > b ? 1 : 0); });
  var quedan = todos.slice(0, tope), dentro = {};
  quedan.forEach(function (x) { dentro[x] = true; });
  var fuera = {}, nFuera = 0;
  todos.slice(tope).forEach(function (x) { var t = red.tipo[x]; fuera[t] = (fuera[t] || 0) + 1; nFuera++; });
  var aristas = [], ya = {};
  usadas.forEach(function (e) {
    var k = e.a + "\u0000" + e.b + "\u0000" + e.v;
    if (ya[k] || !dentro[e.a] || !dentro[e.b]) return;
    ya[k] = true;
    var ca = red.cer[e.a], cb = red.cer[e.b];
    var ar = { desde: e.a, hasta: e.b, verbo: e.v, ev: e.ev, via: e.via, cruza: ca !== null && cb !== null && ca !== undefined && cb !== undefined && ca !== cb };
    if (e.col && e.col.length) ar.columnas = e.col.slice();
    aristas.push(ar);
  });
  aristas.sort(function (a, b) { return a.desde < b.desde ? -1 : a.desde > b.desde ? 1 : a.hasta < b.hasta ? -1 : a.hasta > b.hasta ? 1 : 0; });
  var nodos = quedan.map(function (id) {
    var m = red.metodo[id], n = { id: id, tipo: red.tipo[id], nombre: red.nombre[id], c: red.cer[id], capa: capa(id), lado: lado[id], dist: dist[id], profundidad: dist[id] };
    if (m) { n.ev = m.ev; n.archivo = m.archivo; n.capaCodigo = m.capa; if (m.rol) n.rol = m.rol; if (m.soloSiFalla) n.soloSiFalla = true; if ((red.envuelvePor || {})[id]) n.envoltura = red.envuelvePor[id][0].rol; }
    return n;
  }).sort(function (a, b) { return a.capa - b.capa || a.dist - b.dist || (a.nombre < b.nombre ? -1 : a.nombre > b.nombre ? 1 : 0); });
  var huecos = [];
  quedan.forEach(function (id) { (red.huecos[id] || []).forEach(function (h) { huecos.push({ en: id, texto: h.texto, ev: h.ev }); }); });
  // Camino de error, aparte de la cadena: lo que cada pieza de la cadena llama solo si algo falla, y, si el origen es
  // (o contiene) un manejador de errores, quiénes lo llaman cuando algo les falla.
  var siFalla = [], usadoSiFalla = [], sf = red.siFalla || {}, fd = red.fallaDe || {};
  quedan.forEach(function (id) { (sf[id] || []).forEach(function (f) { siFalla.push({ en: id, hasta: f.id, nombre: f.nombre, ev: f.ev, rol: f.rol }); }); });
  var manejadores = inicio.filter(function (x) { return fd[x]; }).concat((red.fallaPorArchivo || {})[origen] || []);
  if (fd[origen]) manejadores.push(origen);
  var yaM = {};
  manejadores.forEach(function (h) {
    if (yaM[h]) return;
    yaM[h] = true;
    fd[h].desde.forEach(function (u) { usadoSiFalla.push({ manejador: h, nombre: fd[h].nombre, desde: u.id, nombreDesde: u.nombre, ev: u.ev }); });
  });
  // Envoltura, aparte de la cadena: la de cada endpoint a la vista (agrupada: los que tienen la misma cadena van juntos)
  // y, si el origen es (o contiene) el código de una envoltura, a qué endpoints envuelve.
  var envueltoPor = [], porCadena = {}, ev0 = red.envuelve || {};
  quedan.forEach(function (id) {
    var c = ev0[id];
    if (!c) return;
    var k = c.map(function (w) { return w.nombre + "@" + w.evidencia; }).join("|");
    if (!porCadena[k]) envueltoPor.push(porCadena[k] = { endpoints: [], cadena: c });
    porCadena[k].endpoints.push(id);
  });
  var envuelveA = [], yaE = {};
  [origen].concat(inicio).forEach(function (x) {
    (ep0[x] || []).forEach(function (w) {
      var k = w.nombre + "@" + w.ev;
      if (yaE[k]) return;
      yaE[k] = true;
      envuelveA.push({ nombre: w.nombre, rol: w.rol, ev: w.ev, endpoints: w.endpoints.slice().sort() });
    });
  });
  return { origen: origen, nodos: nodos, aristas: aristas, huecos: huecos, siFalla: siFalla, usadoSiFalla: usadoSiFalla, envueltoPor: envueltoPor, envuelveA: envuelveA, truncado: nFuera ? { total: todos.length, mostrados: quedan.length, fuera: fuera } : null };
}`;

/**
 * La lectura de una trazabilidad (dec. 246-247, 282): la cadena sin las piezas transversales y con la columna de cada
 * método (por capa de arquitectura).
 * Una sola implementación: la embebe el visor (el «Diagrama (2D)») y la usa la herramienta `trazabilidad` del MCP.
 *
 * - Transversal: un paso (no el origen) al que llaman dos o más piezas de la cadena y que solo llama a otros pasos.
 *   Si debajo no llega a ningún dato (tabla, cola, endpoint, externo) es una **utilidad** (`"u"`: un adaptador de
 *   errores, un formateador, un logger): se oculta con lo que solo ella llama, y cada llamador lo lleva en `chips`.
 *   Si llega a datos es un **ejecutor compartido** (`"e"`: un executeUseCase, un mediador, un bus): se oculta y cada
 *   llamador se une a lo que ese ejecutor llamó para él, según los recorridos (`recs`: la pila de niveles de cada
 *   uno), con una arista `por: [<ejecutor>]`. Si los recorridos no alcanzan para unir a todos sus llamadores y
 *   llamados, el ejecutor queda a la vista: nunca se inventa un camino (dec. 244).
 * - Columna (dec. 282): la capa de arquitectura del método y, dentro de ella, el orden de las llamadas entre sus
 *   métodos (ver `columna`). Solo dibuja: no cambia con lo que se oculta y no es la profundidad.
 * - `ocultar`: métodos de capas apagadas; se van y sus relaciones quedan como flechas puenteadas (`porCapa`).
 *
 * `recs`: los recorridos de la cadena, `{ duenio, pasos, mids }` (`mids[i]`: el id del paso i, como en la red).
 * `verTodo`: no oculta nada (solo calcula las columnas). JavaScript plano dentro de `String.raw`.
 */
export const VISTA_TRAZA_JS = String.raw`function vistaDeTraza(r, recs, verTodo, ocultar) {
  var idx = {}, sale = {}, entra = {};
  r.nodos.forEach(function (x) { idx[x.id] = x; sale[x.id] = []; entra[x.id] = []; });
  r.aristas.forEach(function (a) { if (idx[a.desde] && idx[a.hasta]) { sale[a.desde].push(a); entra[a.hasta].push(a); } });
  var esM = function (id) { return !!idx[id] && idx[id].tipo === "metodo"; };
  var datos = {};
  // ¿Llega a algo que no es un método (datos, un endpoint, un servicio)? En profundidad con pila explícita (H11, dec. 300):
  // una cadena de miles de métodos no desborda la pila. Mismo resultado que la versión recursiva: lo ya visitado en esta
  // consulta y todavía abierto (un ciclo) cuenta como «no».
  var llegaADatos = function (id0, vis) {
    if (datos[id0] !== undefined) return datos[id0];
    if (vis[id0]) return false;
    vis[id0] = true;
    var pila = [[id0, 0]], res;
    while (pila.length) {
      var f = pila[pila.length - 1], id = f[0], ss = sale[id];
      if (res === true) { datos[id] = true; pila.pop(); continue; }
      res = undefined;
      var hijo = false;
      while (f[1] < ss.length) {
        var h = ss[f[1]++].hasta;
        if (!esM(h)) { res = true; break; }
        if (datos[h] !== undefined) { if (datos[h]) { res = true; break; } continue; }
        if (vis[h]) continue;
        vis[h] = true; pila.push([h, 0]); hijo = true; break;
      }
      if (hijo) continue;
      if (res === true) { datos[id] = true; pila.pop(); continue; }
      datos[id] = false; pila.pop(); res = false;
    }
    return datos[id0];
  };
  var llamadores = function (id) { var u = {}; entra[id].forEach(function (a) { u[a.desde] = true; }); return Object.keys(u); };
  var oculto = {}, derivadas = {}, nTransv = 0;
  recs = (recs || []).filter(function (w) { return idx[w.duenio]; });
  if (!verTodo) {
    r.nodos.forEach(function (x) {
      // Una pieza de manejo de errores que el índice clasificó (rol) y que no llega a datos se oculta aunque la llame uno solo.
      // Lo mismo con el código de una envoltura (un middleware que además se llama como paso).
      if (esM(x.id) && x.lado !== "origen" && (x.rol === "manejo_errores" || x.envoltura) && !llegaADatos(x.id, {})) { oculto[x.id] = "u"; return; }
      if (!esM(x.id) || x.lado === "origen" || llamadores(x.id).length < 2 || !sale[x.id].every(function (a) { return esM(a.hasta); })) return;
      var t = llegaADatos(x.id, {}) ? (sale[x.id].length ? "e" : null) : "u";
      if (t) oculto[x.id] = t;
    });
    // Lo que solo llaman utilidades ocultas, y no llega a datos, se va con ellas. Hasta que no cambie nada: cada vuelta
    // oculta al menos una pieza más, así que termina (sin tope de vueltas, dec. 264).
    for (var mas = true; mas; ) {
      mas = false;
      r.nodos.forEach(function (x) {
        if (oculto[x.id] || !esM(x.id) || x.lado === "origen" || llegaADatos(x.id, {}) || !entra[x.id].length) return;
        if (entra[x.id].every(function (a) { return oculto[a.desde] === "u"; })) { oculto[x.id] = "u"; mas = true; }
      });
    }
    // Los ejecutores: cada llamador va a lo que el ejecutor llamó para él, según los recorridos que pasan por la cadena.
    var unir = function () {
      derivadas = {};
      recs.forEach(function (w) {
        var pila = [];
        w.pasos.forEach(function (p, i) {
          var mid = w.mids[i];
          pila.length = p.nivel; pila[p.nivel] = mid;
          if (oculto[mid] || !idx[mid]) return;
          var k = p.nivel - 1, pasa = [];
          while (k >= 0 && oculto[pila[k]] === "e") { pasa.unshift(pila[k]); k--; }
          if (!pasa.length || (k >= 0 && oculto[pila[k]])) return;
          var padre = k >= 0 ? pila[k] : w.duenio;
          if (!idx[padre] || padre === mid) return;
          var kk = padre + "\u0000" + mid, d = derivadas[kk] = derivadas[kk] || { desde: padre, hasta: mid, via: [] };
          pasa.forEach(function (e) { if (d.via.indexOf(e) < 0) d.via.push(e); });
        });
      });
    };
    var cubre = function (e, desde, hasta) { return Object.keys(derivadas).some(function (k) { var d = derivadas[k]; return d.via.indexOf(e) >= 0 && (!desde || d.desde === desde) && (!hasta || d.hasta === hasta); }); };
    // Hasta que cierre: cada intento que no cierra devuelve al menos un ejecutor a la vista, así que termina (dec. 264).
    for (;;) {
      unir();
      var falla = Object.keys(oculto).filter(function (e) {
        if (oculto[e] !== "e") return false;
        return entra[e].some(function (a) { return !oculto[a.desde] && !cubre(e, a.desde, null); }) || sale[e].some(function (a) { return !oculto[a.hasta] && !cubre(e, null, a.hasta); });
      });
      if (!falla.length) break;
      falla.forEach(function (e) { delete oculto[e]; });
    }
    nTransv = Object.keys(oculto).length;
  }
  // Capas que no se quieren ver (ocultar: ids de métodos, dec. 282): la pieza se va, sus relaciones no. Cada llamador a la
  // vista se une a lo que la pieza oculta llamaba, y lo que ella tocaba (tablas, externos, endpoints) cuelga del
  // método a la vista más cercano, siguiendo las pilas de los recorridos: nunca se inventa un camino (dec. 260).
  var puentes = {};
  (ocultar || []).forEach(function (id) { if (esM(id) && idx[id].lado !== "origen" && !oculto[id]) oculto[id] = "c"; });
  if ((ocultar || []).length) {
    var puente = function (desde, hasta, via, a) {
      if (!idx[desde] || desde === hasta) return;
      var kk = desde + "\u0000" + hasta, d = puentes[kk] = puentes[kk] || { desde: desde, hasta: hasta, via: [], verbo: a ? a.verbo : "llama_a", ev: a ? a.ev : null, columnas: a && a.columnas ? a.columnas.slice() : null };
      via.forEach(function (e) { if (d.via.indexOf(e) < 0) d.via.push(e); });
    };
    recs.forEach(function (w) {
      var pila = [];
      w.pasos.forEach(function (p, i) {
        var mid = w.mids[i];
        pila.length = p.nivel; pila[p.nivel] = mid;
        if (!idx[mid]) return;
        // El método a la vista más cercano por encima, saltando las capas ocultas y los ejecutores compartidos ocultos
        // (un camino controlador → servicio → ejecutar → caso de uso pasa por los dos: dec. 317). Una utilidad oculta
        // corta: lo que está debajo de ella no es del flujo.
        var k = p.nivel - 1, pasa = [], porCapa = oculto[mid] === "c";
        while (k >= 0 && (oculto[pila[k]] === "c" || oculto[pila[k]] === "e")) { if (oculto[pila[k]] === "c") porCapa = true; pasa.unshift(pila[k]); k--; }
        if (k >= 0 && oculto[pila[k]]) return;
        // Sin ninguna pieza de una capa apagada en el medio, el camino ya lo une el ejecutor (derivadas).
        if (!porCapa) return;
        var arriba = k >= 0 ? pila[k] : w.duenio;
        if (oculto[mid] === "c") {
          pasa.push(mid);
          // Lo que toca la pieza oculta (no otros métodos) pasa al de arriba.
          sale[mid].forEach(function (a) { if (!esM(a.hasta) && !oculto[a.hasta]) puente(arriba, a.hasta, pasa, a); });
        } else if (!oculto[mid]) puente(arriba, mid, pasa, null);
      });
    });
  }
  var nodos = r.nodos.filter(function (x) { return !oculto[x.id]; });
  var directas = {}, aristas = [];
  r.aristas.forEach(function (a) { if (idx[a.desde] && idx[a.hasta] && !oculto[a.desde] && !oculto[a.hasta]) { aristas.push(a); directas[a.desde + "\u0000" + a.hasta] = true; } });
  Object.keys(derivadas).forEach(function (k) {
    var d = derivadas[k];
    // Una punta en una capa apagada: ese camino lo dibuja el puente por capas.
    if (directas[k] || oculto[d.desde] || oculto[d.hasta]) return;
    var ca = idx[d.desde].c, cb = idx[d.hasta].c;
    aristas.push({ desde: d.desde, hasta: d.hasta, verbo: "llama_a", ev: null, via: null, cruza: ca !== cb, por: d.via.map(function (e) { return idx[e].nombre; }) });
  });
  Object.keys(puentes).forEach(function (k) {
    var d = puentes[k];
    if (directas[k] || derivadas[k] || !idx[d.desde] || !idx[d.hasta] || oculto[d.desde] || oculto[d.hasta]) return;
    var ca = idx[d.desde].c, cb = idx[d.hasta].c, x = { desde: d.desde, hasta: d.hasta, verbo: d.verbo, ev: d.ev, via: null, cruza: ca !== cb, por: d.via.map(function (e) { return idx[e].nombre; }), porCapa: true };
    if (d.columnas) x.columnas = d.columnas;
    aristas.push(x);
    directas[k] = true;
  });
  // Chips: las utilidades ocultas que llama cada pieza a la vista.
  var chips = {};
  nodos.forEach(function (x) { sale[x.id].forEach(function (a) { if (oculto[a.hasta] === "u") { var l = chips[x.id] = chips[x.id] || []; if (l.indexOf(idx[a.hasta].nombre) < 0) l.push(idx[a.hasta].nombre); } }); });
  // Columna de cada método (dec. 282): primero su capa de arquitectura, en el orden del flujo (interfaz, entrada,
  // lógica, dominio, datos); un método sin capa va al lado de la capa de quien lo llama (o antes de la de lo que llama),
  // sin meterlo en ella. Dentro de una misma capa, las llamadas entre sus métodos siguen yendo de izquierda a derecha:
  // el orden es el camino más largo desde los que nadie de su grupo llama, ignorando las aristas que vuelven (un ciclo).
  // Es solo para dibujar: la medida es la profundidad, y la capa es la de la pieza.
  var RANGO = { interfaz: 0, entrada: 1, logica: 2, dominio: 3, datos: 4 };
  var capaM = function (x) { return x.capaCodigo && x.capaCodigo !== "otros" ? x.capaCodigo : "sin_capa"; };
  var clave = {}, metodos = nodos.filter(function (x) { return x.tipo === "metodo"; }), vis = {};
  nodos.forEach(function (x) { vis[x.id] = x; });
  metodos.forEach(function (x) { var k = RANGO[capaM(x)]; if (k !== undefined) clave[x.id] = k; });
  var mismoTipo = function (a, b) { return vis[a] && vis[b] && vis[a].tipo === "metodo" && vis[b].tipo === "metodo" && vis[a].c === vis[b].c && vis[a].capa === vis[b].capa; };
  // Los sin capa toman la clave de sus vecinos con capa (o ya ubicados), hasta que no cambie nada: cada vuelta ubica al
  // menos uno más, así que termina.
  var entraV = {}, saleV = {};
  aristas.forEach(function (a) { if (a.desde !== a.hasta && mismoTipo(a.desde, a.hasta)) { (saleV[a.desde] = saleV[a.desde] || []).push(a.hasta); (entraV[a.hasta] = entraV[a.hasta] || []).push(a.desde); } });
  var sinUbicar = metodos.filter(function (x) { return clave[x.id] === undefined; });
  for (var cambia = sinUbicar.length > 0; cambia; ) {
    cambia = false;
    var puestas = {};
    sinUbicar.forEach(function (x) {
      if (clave[x.id] !== undefined) return;
      var arriba = null, abajo = null;
      (entraV[x.id] || []).forEach(function (y) { if (clave[y] !== undefined && !puestas[y]) arriba = Math.max(arriba === null ? -1 : arriba, Math.floor(clave[y])); });
      (saleV[x.id] || []).forEach(function (y) { if (clave[y] !== undefined && !puestas[y]) abajo = Math.min(abajo === null ? 9 : abajo, Math.ceil(clave[y])); });
      if (arriba !== null) clave[x.id] = arriba + 0.5;
      else if (abajo !== null) clave[x.id] = abajo - 0.5;
      if (clave[x.id] !== undefined) { puestas[x.id] = true; cambia = true; }
    });
  }
  metodos.forEach(function (x) { if (clave[x.id] === undefined) clave[x.id] = 5; });
  var niv = {}, grupo = function (x) { return x.c + "|" + x.capa + "|" + clave[x.id]; }, hijos = {}, conPadre = {};
  metodos.forEach(function (x) { niv[x.id] = 0; hijos[x.id] = []; });
  aristas.forEach(function (a) {
    if (niv[a.desde] === undefined || niv[a.hasta] === undefined || grupo(idx[a.desde]) !== grupo(idx[a.hasta]) || a.desde === a.hasta) return;
    if (hijos[a.desde].indexOf(a.hasta) < 0) hijos[a.desde].push(a.hasta);
    conPadre[a.hasta] = true;
  });
  // En profundidad con una pila explícita (sin recursión: una cadena muy larga no desborda la pila de JavaScript).
  var estado = {}, orden = [], adelante = {};
  var dfs = function (m0) {
    var pila = [[m0, 0]];
    estado[m0] = 1; adelante[m0] = [];
    while (pila.length) {
      var tope = pila[pila.length - 1], m = tope[0], hs = hijos[m];
      if (tope[1] < hs.length) {
        var h = hs[tope[1]++];
        if (estado[h] === 1) continue;
        adelante[m].push(h);
        if (!estado[h]) { estado[h] = 1; adelante[h] = []; pila.push([h, 0]); }
      } else { estado[m] = 2; orden.push(m); pila.pop(); }
    }
  };
  var ms = Object.keys(niv);
  ms.filter(function (m) { return !conPadre[m]; }).concat(ms).forEach(function (m) { if (!estado[m]) dfs(m); });
  // El orden inverso de salida es topológico sin las aristas de vuelta: el camino más largo en una pasada.
  orden.reverse().forEach(function (m) { adelante[m].forEach(function (h) { if (niv[h] < niv[m] + 1) niv[h] = niv[m] + 1; }); });
  var columna = {};
  metodos.forEach(function (x) { columna[x.id] = { capa: capaM(x), clave: clave[x.id], orden: niv[x.id] }; });
  return { origen: r.origen, nodos: nodos, aristas: aristas, chips: chips, nTransv: nTransv, oculto: oculto, columna: columna };
}
`;

export interface VistaDeTraza {
  origen: string;
  nodos: Trazabilidad["nodos"];
  /**
   * Las de la cadena entre piezas a la vista, más las que pasan por un ejecutor oculto (`por`: sus nombres) o por
   * capas que no se quieren ver (`porCapa`: puentean los métodos ocultos, `por` dice cuáles).
   */
  aristas: Array<Trazabilidad["aristas"][number] & { por?: string[]; porCapa?: true }>;
  /** Pieza a la vista → nombres de las utilidades ocultas que llama. */
  chips: Record<string, string[]>;
  nTransv: number;
  /** Id → `"e"` (ejecutor compartido), `"u"` (utilidad) o `"c"` (de una capa que no se quiere ver). */
  oculto: Record<string, "e" | "u" | "c">;
  /**
   * Id de cada método a la vista → dónde se dibuja (dec. 282): su `capa` de arquitectura (`sin_capa` si no tiene),
   * `clave` (el orden de la columna: 0 interfaz, 1 entrada, 2 lógica, 3 dominio, 4 datos; un sin capa va en x.5, al
   * lado de la de quien lo llama, y en 5 si no tiene vecinos con capa) y `orden` (la sub-columna dentro de esa capa,
   * para que las llamadas entre métodos de la misma capa vayan de izquierda a derecha). No es una medida: la medida
   * es `profundidad`, en cada nodo.
   */
  columna: Record<string, { capa: string; clave: number; orden: number }>;
}

export interface RecorridoDeTraza {
  duenio: string;
  pasos: Paso[];
  mids: string[];
}

export const vistaDeTraza = new Function(`${VISTA_TRAZA_JS}; return vistaDeTraza;`)() as (r: Trazabilidad, recs: RecorridoDeTraza[], verTodo?: boolean, ocultar?: string[]) => VistaDeTraza;

/** Los recorridos de las fichas con el id de cada paso, como los arma la red (mismo prefijo con varios cerebros). */
export function recorridosDeTraza(fichas: EntradaRed["fichas"] = [], multi = false): RecorridoDeTraza[] {
  const pref = (id: string) => {
    if (!multi) return "";
    const i = id.indexOf("/");
    return i > 0 ? id.slice(0, i + 1) : "";
  };
  const out: RecorridoDeTraza[] = [];
  const sumar = (duenio: string, pasos: Paso[] | undefined) => {
    if (pasos?.length) out.push({ duenio, pasos, mids: pasos.map((p) => `m:${pref(duenio)}${p.evidencia.split("#")[0]}#${p.simbolo}`) });
  };
  for (const f of fichas ?? []) {
    for (const r of f.recorridos ?? []) sumar(r.endpoint, r.pasos);
    for (const p of f.pantallas ?? []) sumar(p.id, p.recorrido?.pasos);
  }
  return out;
}

export interface RedDeFlujo {
  tipo: Record<string, string>;
  cer: Record<string, string | number | null>;
  nombre: Record<string, string>;
  metodo: Record<string, { id: string; simbolo: string; ev: string; capa: string; archivo: string | null; front: boolean; rol?: string; soloSiFalla?: true }>;
  porArchivo: Record<string, string[]>;
  huecos: Record<string, Array<{ texto: string; ev: string | null }>>;
  /** Por paso: lo que llama solo si algo falla (`si_falla`), sin aristas de flujo. */
  siFalla: Record<string, Array<{ id: string; nombre: string; ev: string; rol: string | null }>>;
  /** Por manejador (`m:<archivo>#<símbolo>`): quiénes lo llaman en su camino de error. */
  fallaDe: Record<string, { nombre: string; archivo: string; rol: string | null; desde: Array<{ id: string; nombre: string; ev: string }> }>;
  /** Por archivo (`repo:ruta`): los manejadores que viven en él. */
  fallaPorArchivo: Record<string, string[]>;
  /** Los recorridos como pilas: el id de cada paso y su nivel, por dueño (endpoint o pantalla). */
  recs: Array<{ duenio: string; mids: string[]; niv: number[] }>;
  /** Por endpoint: su envoltura, en orden. */
  envuelve: Record<string, EnvolturaEndpoint[]>;
  /** Por el método con el código de una envoltura (`m:repo:archivo#Símbolo`) o su archivo: qué envuelve y a qué endpoints. */
  envuelvePor: Record<string, Array<{ nombre: string; rol: string; ev: string; simbolo?: string; endpoints: string[] }>>;
}

export interface Trazabilidad {
  origen: string;
  /**
   * Ordenados por tipo de pieza (`capa`, un número: 0 funcionalidad, 1 pantalla, 2 hook o componente, 3 archivo,
   * 4 endpoint, 5 servicio o método, 6 cola, 7 tabla, 8 externo) y profundidad. `tipo: "metodo"` es un paso de un
   * recorrido, con su evidencia y `capaCodigo` (su capa de arquitectura, dec. 280). `profundidad` (= `dist`): la
   * distancia mínima al origen por las aristas de la cadena, en su dirección (dec. 281).
   */
  nodos: Array<{ id: string; tipo: string; nombre: string; c: string | number | null; capa: number; lado: "origen" | "arriba" | "abajo"; dist: number; profundidad: number; ev?: string; archivo?: string | null; capaCodigo?: string; rol?: string; envoltura?: string; soloSiFalla?: true }>;
  /** `columnas`: en un acceso a una tabla (`lee_de` / `escribe_en`), las que lee o escribe, si se detectaron. */
  aristas: Array<{ desde: string; hasta: string; verbo: string; ev: string | null; via: string | null; cruza: boolean; columnas?: string[] }>;
  /**
   * Huecos conocidos de la cadena: `sin_metodo` (no se encontró quién atiende el endpoint), `truncado` (el recorrido
   * se cortó), `sin_pagina` (tabla sin página), `fuera_del_grafo:<id>`, `sin_resolver:<llamada>` (deriva) o el aviso
   * del paso tal cual.
   */
  huecos: Array<{ en: string; texto: string; ev: string | null }>;
  /**
   * Camino de error, aparte de la cadena (no son aristas): `en` (una pieza de la cadena) llama a `hasta` solo si algo
   * falla, en la línea `ev`; `rol: "manejo_errores"` si esa pieza casi solo se usa así.
   */
  siFalla: Array<{ en: string; hasta: string; nombre: string; ev: string; rol: string | null }>;
  /** Si el origen es (o contiene) un manejador de errores: quiénes lo llaman cuando algo les falla. */
  usadoSiFalla: Array<{ manejador: string; nombre: string; desde: string; nombreDesde: string; ev: string }>;
  /**
   * Envoltura de los endpoints de la cadena, aparte (no son aristas): los endpoints con la misma cadena van juntos;
   * `cadena` en orden (global → grupo → clase → ruta), cada pieza con `rol`, `alcance`, `evidencia` y `simbolo`.
   */
  envueltoPor: Array<{ endpoints: string[]; cadena: EnvolturaEndpoint[] }>;
  /** Si el origen es (o contiene) el código de una envoltura: a qué endpoints envuelve. */
  envuelveA: Array<{ nombre: string; rol: string; ev: string; endpoints: string[] }>;
  /** Presente si la cadena pasaba el tope: cuántos nodos había, cuántos quedaron y, por tipo, los que quedaron afuera. */
  truncado: { total: number; mostrados: number; fuera: Record<string, number> } | null;
}

export const redDeFlujo = new Function(`${RED_FLUJO_JS}; return redDeFlujo;`)() as (d: EntradaRed) => RedDeFlujo;
/** Ver `enCaminosDe` en `TRAZABILIDAD_JS`. */
export const enCaminosDe = new Function(`${TRAZABILIDAD_JS}; return enCaminosDe;`)() as (recs: Array<{ mids: string[]; niv?: number[]; pasos?: Paso[] }>, ids: Record<string, boolean>) => Record<string, true> | null;
export const trazabilidad = new Function(`${TRAZABILIDAD_JS}; return trazabilidad;`)() as (red: RedDeFlujo, origen: string, tope?: number) => Trazabilidad | null;

/**
 * La red de un brain solo, a partir de su grafo y sus fichas, y los huecos que conoce el índice: lo mismo que arma el
 * visor (dec. 263). Sin `huecos`, una cadena que se corta en una llamada sin resolver terminaba sin decirlo.
 */
export function redDelGrafo(graph: Graph, fichas: Ficha[] = [], huecos: NonNullable<EntradaRed["huecos"]> = []): RedDeFlujo {
  return redDeFlujo({
    nodos: graph.nodes.map((n) => ({ id: n.id, tipo: n.tipo, nombre: n.nombre, archivo: n.tipo === "componente" ? ((n.atributos["archivo"] as string | undefined) ?? null) : null, ...(n.tipo === "endpoint" && n.atributos["envuelve"] ? { envuelve: n.atributos["envuelve"] as EnvolturaEndpoint[] } : {}) })),
    aristas: graph.edges.filter((e) => e.estado !== "deprecado").map((e) => ({ s: e.desde, h: e.hasta, v: e.verbo, ev: e.evidencia, p: e.endpoint })),
    fichas,
    huecos,
  });
}

/** Con varios cerebros: qué llamada de este cerebro atiende otro (por su evidencia) y cuáles son internas. */
export interface CrucesDeTraza {
  salientes: Map<string, { cerebro: string; endpoint: string }>;
  internas?: Set<string> | undefined;
}

/**
 * Los huecos del índice para la red, como los ve el visor: cada llamada HTTP que no se unió a un endpoint (la deriva:
 * sin endpoint, ambigua, sin ruta reconocible) y cada llamada sin resolver de un método. Con varios cerebros, una
 * llamada que atiende otro cerebro no es un hueco sin destino: es `otro_cerebro:<cerebro>/<endpoint>`, y por ahí
 * sigue la cadena (consultando ese cerebro).
 */
export function huecosDelIndice(ctx: Contexto, cruces?: CrucesDeTraza): NonNullable<EntradaRed["huecos"]> {
  const ix = ctx.codigo;
  if (!ix) return [];
  const out: NonNullable<EntradaRed["huecos"]> = [];
  for (const l of ix.llamadasPendientes) {
    if (cruces?.internas?.has(l.evidencia)) continue;
    const otro = cruces?.salientes.get(l.evidencia);
    if (otro) out.push({ pref: "", ev: l.evidencia, tipo: "otro_cerebro", texto: `${otro.cerebro}/${otro.endpoint} (${l.referencia}; query it with cerebro: ${otro.cerebro})` });
    else out.push({ pref: "", ev: l.evidencia, texto: `${l.referencia} (${l.motivo}${l.candidatos.length ? `: ${l.candidatos.join(", ")}` : ""})` });
  }
  for (const [archivo, e] of ix.estructura) {
    for (const x of e.sinResolver ?? []) out.push({ pref: "", ev: `${archivo}#L${x.linea}`, texto: `${x.llamada}${x.motivo ? ` (${x.motivo})` : ""}` });
  }
  return out;
}

/**
 * Una pieza de envoltura como la lee el agente, en una línea (como las citas de `quien_llama`): `nombre (rol, alcance)
 * @ dónde se registra`, y `· code Símbolo` (con su archivo si es otro) cuando su código es del repo. Corta, porque va
 * en cada endpoint y el recorrido tiene presupuesto de tokens.
 */
export function compactarEnvoltura(w: EnvolturaEndpoint): string {
  const base = `${w.nombre} (${w.rol}, ${w.alcance}) @ ${w.evidencia}`;
  if (!w.simbolo) return base;
  const i = w.simbolo.lastIndexOf("#"), archivo = w.simbolo.slice(0, i), sim = w.simbolo.slice(i + 1);
  return `${base} · code ${sim}${w.evidencia.startsWith(`${archivo}#`) ? "" : ` @ ${archivo}`}`;
}

const CAPAS_TXT = ["feature", "screen", "hook/component", "file", "endpoint", "service/method", "queue", "table", "external", "other"];
/** Por contexto, la red de cada juego de cruces (con un cerebro solo, uno). */
const redes = new WeakMap<Contexto, Map<string, RedDeFlujo>>();

export interface TrazabilidadParams {
  nodo: string;
  /** Cuántos nodos como mucho (por defecto, todos): lo más cercano al origen queda, el resto se cuenta en `truncado`. */
  tope?: number;
}

/**
 * Embudos que tocan datos (H5, dec. 302). Desde una tabla: los métodos que la tocan y por los que dos o más endpoints (o
 * entradas) llegan a ella SOLO pasando por ese método (en su recorrido no hay otro que la toque), llamados desde dos o
 * más lados (un chequeo de permisos, un `save` genérico, un `log` de auditoría). Ordenados por cuántos dependen solo de él.
 */
export function embudosDeDatos(ctx: Contexto, t: Trazabilidad): Array<{ id: string; metodo: string; ev: string; endpoints: number; soloPorAca: number; llamadores: number }> {
  const origen = t.nodos.find((n) => n.lado === "origen");
  const ix = ctx.codigo;
  if (!ix || !origen || origen.tipo !== "tabla") return [];
  const m = new Map<string, { metodo: string; ev: string; endpoints: number; soloPorAca: number; llamadores: Set<string> }>();
  for (const n of t.nodos) {
    if (n.tipo !== "endpoint") continue;
    const tocan = new Map<string, Paso[]>();
    for (const p of ix.recorredor.desdeEndpoint(n.id).pasos) {
      if (!p.toca.some((x) => x.hasta === origen.id)) continue;
      const k = `${p.evidencia.replace(/#L\d+$/, "")}#${p.simbolo}`;
      tocan.set(k, [...(tocan.get(k) ?? []), p]);
    }
    for (const [k, ps] of tocan) {
      const x = m.get(k) ?? m.set(k, { metodo: ps[0]!.simbolo, ev: ps[0]!.evidencia, endpoints: 0, soloPorAca: 0, llamadores: new Set() }).get(k)!;
      x.endpoints++;
      if (tocan.size === 1) x.soloPorAca++;
      for (const p of ps) if (p.desde) x.llamadores.add(p.desde);
    }
  }
  return [...m]
    .filter(([, x]) => x.soloPorAca >= 2 && x.llamadores.size >= 2)
    .map(([id, x]) => ({ id, metodo: x.metodo, ev: x.ev, endpoints: x.endpoints, soloPorAca: x.soloPorAca, llamadores: x.llamadores.size }))
    .sort((a, b) => b.soloPorAca - a.soloPorAca || cmp(a.metodo, b.metodo));
}

/**
 * La herramienta del MCP: la trazabilidad de un nodo de este brain (por id, nombre o alias), con la capa de cada paso
 * y su evidencia, y los huecos que conoce el índice (llamadas sin resolver, HTTP sin endpoint). Con varios cerebros
 * (`cruces`), lo que sale por HTTP hacia otro cerebro aparece como hueco `otro_cerebro:` con el endpoint que lo
 * atiende: la cadena sigue consultando ese cerebro (el visor, Mapa 3D, la dibuja entera).
 */
export function trazabilidadDe(ctx: Contexto, p: TrazabilidadParams, cruces?: CrucesDeTraza) {
  // Sin tope: la cadena entera (dec. 260). `tope` solo si el agente lo pide.
  const tope = p.tope ?? Infinity;
  if (tope !== Infinity && (!Number.isInteger(tope) || tope < 1)) throw new ConsultaError("parametro_invalido", "tope must be a positive integer");
  const porCruces = redes.get(ctx) ?? redes.set(ctx, new Map()).get(ctx)!;
  const clave = cruces ? `${cruces.salientes.size}:${[...cruces.salientes.keys()].join("|")}:${[...(cruces.internas ?? [])].join("|")}` : "";
  let red = porCruces.get(clave);
  if (!red) porCruces.set(clave, (red = redDelGrafo(ctx.graph, ctx.codigo ? [...ctx.codigo.fichas.values()] : [], huecosDelIndice(ctx, cruces))));
  let id = ctx.nodo.has(p.nodo) || red.envuelvePor[p.nodo] ? p.nodo : null;
  if (!id) {
    const q = normalizar(p.nodo);
    const iguales = ctx.graph.nodes.filter((n) => [n.nombre, ...n.aliases].some((k) => normalizar(k) === q));
    // El código de una envoltura (un middleware, una guarda) por su nombre o su símbolo: `isAuthed`, `protectedProcedure`.
    const envolturas = iguales.length ? [] : Object.keys(red.envuelvePor).filter((k) => k.startsWith("m:") && (normalizar(k.slice(k.lastIndexOf("#") + 1)) === q || red!.envuelvePor[k]!.some((w) => normalizar(w.nombre) === q)));
    if (iguales.length === 1) id = iguales[0]!.id;
    else if (envolturas.length === 1) id = envolturas[0]!;
    else {
      const parecidos = (iguales.length ? iguales : ctx.graph.nodes.filter((n) => normalizar(`${n.id} ${n.nombre}`).includes(q))).slice(0, 6).map((n) => n.id);
      throw new ConsultaError("nodo_inexistente", `could not resolve the node: ${p.nodo}${parecidos.length ? ` (${parecidos.join(", ")}?)` : ""}`);
    }
  }
  const t = trazabilidad(red, id, tope)!;
  // La lectura del camino principal (la misma del diagrama del visor): qué piezas son transversales y los atajos de
  // cada llamador a lo que un ejecutor compartido llamó para él.
  const v = vistaDeTraza(t, recorridosDeTraza(ctx.codigo ? [...ctx.codigo.fichas.values()] : []));
  const TRANSV = { e: "shared_executor", u: "utility", c: "hidden_layer" } as const;
  const atajos = v.aristas.filter((a) => a.por).map((a) => ({ desde: a.desde, hasta: a.hasta, via: a.por! }));
  // La capa de arquitectura de cada pieza que es código (dec. 280): la del paso, o la del archivo por el punto de entrada.
  const capaDeNodo = (n: Trazabilidad["nodos"][number]): Capa | null => {
    if (n.tipo === "metodo") return n.capaCodigo && n.capaCodigo !== "otros" ? (n.capaCodigo as Capa) : SIN_CAPA;
    if (n.tipo === "archivo" || n.tipo === "test") return capaDe(n.id);
    if (n.tipo === "componente") {
      const a = ctx.nodo.get(n.id)?.atributos["archivo"];
      return typeof a === "string" ? capaDe(a, n.nombre) : null;
    }
    return null;
  };
  // Conteos al frente: cuántas piezas hay por tipo, por capa (las que son código) y por profundidad, y cuántos huecos
  // por tipo, aunque la cadena venga en páginas.
  const porPieza: Record<string, number> = {};
  for (const n of t.nodos) porPieza[CAPAS_TXT[n.capa] ?? "other"] = (porPieza[CAPAS_TXT[n.capa] ?? "other"] ?? 0) + 1;
  const capas = t.nodos.flatMap((n) => { const c = capaDeNodo(n); return c ? [c] : []; });
  const porProfundidad: Record<string, number> = {};
  for (const n of [...t.nodos].sort((a, b) => a.profundidad - b.profundidad)) if (n.lado !== "origen") porProfundidad[`${n.lado === "arriba" ? "-" : ""}${n.profundidad}`] = (porProfundidad[`${n.lado === "arriba" ? "-" : ""}${n.profundidad}`] ?? 0) + 1;
  const porHueco: Record<string, number> = {};
  for (const h of t.huecos) {
    const k = h.texto.includes(":") ? h.texto.slice(0, h.texto.indexOf(":")) : h.texto;
    porHueco[k] = (porHueco[k] ?? 0) + 1;
  }
  const embudos = embudosDeDatos(ctx, t);
  return {
    origen: t.origen,
    resumen: { piezas: t.nodos.length, porPieza, ...(capas.length ? { porCapa: contarPorCapa(capas) } : {}), porProfundidad, aristas: t.aristas.length, huecos: t.huecos.length, ...(t.huecos.length ? { huecosPorTipo: porHueco } : {}), ...(embudos.length ? { embudos: embudos.length } : {}) },
    // Embudos que tocan el dato (H5, dec. 302): métodos llamados desde muchos lados por los que pasan solos muchos
    // endpoints (un chequeo de permisos, un `save` genérico). No se cortan: se nombran al frente con cuántos endpoints
    // llegan solo por ahí, para leer la cadena agrupada en vez de como «toda la API usa esta tabla».
    ...(embudos.length ? { embudos: embudos.map(({ id: _id, ...e }) => e), notaEmbudos: "these methods are funnels: many endpoints reach the data only through them (`soloPorAca`). The chain is complete; read it grouped by funnel" } : {}),
    cadena: t.nodos.map((n) => ({
      pieza: CAPAS_TXT[n.capa] ?? "other",
      ...(capaDeNodo(n) ? { capa: capaDeNodo(n)! } : {}),
      id: n.id,
      ...(n.tipo === "metodo" ? { metodo: n.nombre, ev: n.ev } : { tipo: n.tipo }),
      lado: n.lado,
      profundidad: n.profundidad,
      ...(v.oculto[n.id] ? { transversal: TRANSV[v.oculto[n.id]!] } : {}),
      ...(n.rol ? { rol: n.rol } : {}),
      ...(n.soloSiFalla ? { siFalla: true } : {}),
    })),
    ...(atajos.length ? { atajos } : {}),
    // Camino de error, aparte de los pasos: lo que cada pieza llama solo si algo falla (no es flujo).
    ...(t.siFalla.length ? { siFalla: t.siFalla.map((f) => ({ en: f.en, llama: f.nombre, ev: f.ev, ...(f.rol ? { rol: f.rol } : {}) })) } : {}),
    ...(t.usadoSiFalla.length ? { usadoSiFalla: t.usadoSiFalla.map((u) => ({ manejador: u.nombre, desde: u.desde, ev: u.ev })) } : {}),
    // Envoltura, aparte de los pasos: lo que corre antes del handler de cada endpoint (no es flujo).
    ...(t.envueltoPor.length ? { envueltoPor: t.envueltoPor.map((g) => ({ endpoints: g.endpoints, cadena: g.cadena.map(compactarEnvoltura) })) } : {}),
    // Todos los endpoints de cada envoltura: si son muchos, la respuesta se reparte en páginas (dec. 262), no se cortan.
    ...(t.envuelveA.length ? { envuelveA: t.envuelveA.map((w) => ({ envoltura: w.nombre, rol: w.rol, ev: w.ev, endpoints: w.endpoints, total: w.endpoints.length })) } : {}),
    aristas: t.aristas.map((a) => ({ desde: a.desde, verbo: a.verbo, hasta: a.hasta, ev: a.ev, ...(a.via ? { via: a.via } : {}), ...(a.columnas ? { columnas: a.columnas } : {}) })),
    huecos: t.huecos,
    ...(t.truncado ? { truncado: t.truncado } : {}),
  };
}
