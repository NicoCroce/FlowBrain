import { BAJAR_JS, DEPENDE_JS, IMPACTO_CODIGO_JS, IMPACTO_JS, SUBIR_JS } from "@flowbrain/core";
import { IMPACTO_VISOR_JS } from "./impacto-visor.js";

/**
 * "Impacto" (si cambia esta pieza, qué se ve afectado, por profundidad y con el porqué) y el enrutador de todo el visor:
 * `#/funcionalidades`, `#/f/<id>`, `#/impacto[/<id>]`, `#/fidelidad`, `#/especificaciones[/<feat>]`, `#/sin-asociar`, `#/contratos`, `#/n/<id>` (ficha técnica de cualquier pieza), `#/grafo[/<id>]`, `#/traza/<id>` (su trazabilidad completa en el Diagrama 2D). Los enlaces viejos `#/mapa[/<id>]` (la vista
 * de dependencias, que se quitó) abren el mapa 3D. JavaScript plano dentro de `String.raw`: sin backticks ni `${`.
 */
export const MAPA_JS =
  IMPACTO_JS +
  "\n" +
  IMPACTO_CODIGO_JS +
  "\n" +
  IMPACTO_VISOR_JS +
  "\n" +
  DEPENDE_JS +
  "\n" +
  SUBIR_JS +
  "\n" +
  BAJAR_JS +
  String.raw`
(function () {
  "use strict";
  var V = window.brainVisor, P = window.brainProducto, D = V.D, porId = V.porId, esc = V.esc, color = V.color;
  var fichas = D.funcionalidades || [], deps = D.dependencias || [], CEREBROS = D.cerebros || [];
  var porFicha = {};
  fichas.forEach(function (f) { porFicha[f.id] = f; });
  // Símbolos del índice de código (clases, métodos, funciones, hooks…): no son nodos del grafo, pero también tienen
  // impacto, el de quién los llama o los usa. Id: "archivo#Nombre", como los cita el motor.
  var COD = D.codigo || null, IXV = indiceDelVisor(COD), SIMS = IXV.SIMS, SIM = IXV.SIM, simsDeArchivo = IXV.simsDeArchivo, llamanA = IXV.llamanA, llamaDe = IXV.llamaDe, atiendeDe = IXV.atiendeDe;
  var nombre = function (id) { return porId[id] ? porId[id].n : SIM[id] ? SIM[id].n : id; };
  var tipo = function (id) { return porId[id] ? porId[id].t : SIM[id] ? SIM[id].t : ""; };
  // Dónde está un símbolo: "repo:ruta#Ln".
  var donde = function (id) { return SIM[id] ? SIM[id].a + "#L" + SIM[id].l : ""; };
  var L = function (en, es) { return window.brainI18n && window.brainI18n.lang === "es" ? es : en; };
  var num = function (n) { return Number(n).toLocaleString(window.brainI18n && window.brainI18n.lang === "es" ? "es" : "en"); };
  var plural = function (n, uno, varios) { return n + " " + (n === 1 ? uno : varios); };
  // Las tablas de etiquetas se arman en el idioma actual y se rehacen al cambiarlo (tablas() corre en alCambiar).
  var TIPO, TIPOS, VERBO, VERBO_IDA, DEPENDIENTES;
  function tablas() {
    TIPO = L(
      { feat: "feature", pantalla: "screen", componente: "component", tabla: "table", endpoint: "endpoint", svc: "service", ext: "external service", db: "database", queue: "queue", lib: "library", repo: "repo",
        archivo: "file", test: "test file", contrato: "contract", team: "team", decision: "decision",
        hook: "hook", clase: "class", metodo: "method", funcion: "function", interfaz: "interface", tipo: "type", enum: "enum", constante: "constant", modelo: "model", objeto: "object" },
      { feat: "funcionalidad", pantalla: "pantalla", componente: "componente", tabla: "tabla", endpoint: "endpoint", svc: "servicio", ext: "servicio externo", db: "base de datos", queue: "cola", lib: "librería", repo: "repo",
        archivo: "archivo", test: "archivo de test", contrato: "contrato", team: "equipo", decision: "decisión",
        hook: "hook", clase: "clase", metodo: "método", funcion: "función", interfaz: "interfaz", tipo: "tipo", enum: "enum", constante: "constante", modelo: "modelo", objeto: "objeto" });
    TIPOS = L(
      { feat: "features", pantalla: "screens", componente: "components", tabla: "tables", endpoint: "endpoints", svc: "services", ext: "external services", db: "databases", queue: "queues", lib: "libraries", repo: "repos",
        archivo: "files", test: "test files", contrato: "contracts", team: "teams", decision: "decisions",
        hook: "hooks", clase: "classes", metodo: "methods", funcion: "functions", interfaz: "interfaces", tipo: "types", enum: "enums", constante: "constants", modelo: "models", objeto: "objects" },
      { feat: "funcionalidades", pantalla: "pantallas", componente: "componentes", tabla: "tablas", endpoint: "endpoints", svc: "servicios", ext: "servicios externos", db: "bases de datos", queue: "colas", lib: "librerías", repo: "repos",
        archivo: "archivos", test: "archivos de test", contrato: "contratos", team: "equipos", decision: "decisiones",
        hook: "hooks", clase: "clases", metodo: "métodos", funcion: "funciones", interfaz: "interfaces", tipo: "tipos", enum: "enums", constante: "constantes", modelo: "modelos", objeto: "objetos" });
    VERBO = L(
      { se_atiende_con: "is served by", envuelve: "is wrapped by", tiene_codigo: "holds the code of", usa: "uses", escribe_en: "writes to", lee_de: "reads from", llama_a: "calls", implementa: "is implemented by", vive_en: "lives in", publica_en: "publishes to", consume_de: "consumes from", depende_de: "depends on", alimenta: "receives messages from", navega_a: "navigates to", pertenece_a: "belongs to", decidido_por: "decided by", expone: "exposes", contiene: "contains" },
      { se_atiende_con: "se atiende con", envuelve: "está envuelto por", tiene_codigo: "tiene el código de", usa: "usa", escribe_en: "escribe en", lee_de: "lee de", llama_a: "llama a", implementa: "está implementada por", vive_en: "vive en", publica_en: "publica en", consume_de: "consume de", depende_de: "depende de", alimenta: "recibe mensajes de", navega_a: "navega a", pertenece_a: "pertenece a", decidido_por: "decidido por", expone: "expone", contiene: "contiene" });
    VERBO_IDA = L(
      { usa: "uses", escribe_en: "writes to", lee_de: "reads from", llama_a: "calls", implementa: "relies on", vive_en: "lives in", publica_en: "publishes to", consume_de: "consumes from", depende_de: "depends on", alimenta: "receives messages from" },
      { usa: "usa", escribe_en: "escribe en", lee_de: "lee de", llama_a: "llama a", implementa: "se apoya en", vive_en: "vive en", publica_en: "publica en", consume_de: "consume de", depende_de: "depende de", alimenta: "recibe mensajes de" });
    DEPENDIENTES = [["0", L("None", "Nadie")], ["1-2", L("1 or 2", "1 o 2")], ["3-9", L("3 to 9", "De 3 a 9")], ["10+", L("10 or more", "10 o más")]];
  }
  tablas();
  // El origen y la capa con los mismos nombres que la trazabilidad y Fidelidad.
  var ORIGEN_TXT = { curado: ["curated (reviewed by a person)", "curado (revisado por una persona)"], parser: ["read from the code by the parser", "leído del código por el parser"], perfil: ["joined by a rule of the project profile", "unido por una regla del perfil del proyecto"], extractor: ["declared by a project extractor", "declarado por un extractor del proyecto"], texto: ["read with text patterns", "leído con patrones de texto"], inferido: ["inferred", "inferido"] };
  var CAPA_TXT = { interfaz: ["Interface", "Interfaz"], entrada: ["Entry", "Entrada"], logica: ["Logic", "Lógica"], dominio: ["Domain", "Dominio"], datos: ["Data", "Datos"], sin_capa: ["No layer", "Sin capa"] };
  var ROL_TXT = { guarda: ["guard", "guarda"], validacion: ["validation", "validación"], log: ["log", "log"], manejo_errores: ["error handling", "manejo de errores"], cors: ["CORS", "CORS"], parseo: ["parsing", "parseo"], limite: ["rate limit", "límite"], seguridad: ["security", "seguridad"], cache: ["cache", "caché"], transaccion: ["transaction", "transacción"], middleware: ["middleware", "middleware"] };
  var ALCANCE_TXT = { global: ["global", "global"], grupo: ["group", "grupo"], clase: ["class", "clase"], ruta: ["route", "ruta"] };
  var capaTxt = function (c) { var k = CAPA_TXT[c === "otros" || !c ? "sin_capa" : c] || CAPA_TXT.sin_capa; return L(k[0], k[1]); };
  var puntoT = function (t) { return '<span class="punto" style="background:' + color(t) + '"></span>'; };
  var punto = function (id) { return puntoT(tipo(id)); };
  var entran = {}, salen = {};
  deps.forEach(function (d) { (entran[d[1]] = entran[d[1]] || []).push(d); (salen[d[0]] = salen[d[0]] || []).push(d); });
  var vistas = { borradores: document.getElementById("borradores"), producto: document.getElementById("producto"), impacto: document.getElementById("impacto"), fidelidad: document.getElementById("fidelidad"), especificaciones: document.getElementById("especificaciones"), sinasociar: document.getElementById("sinasociar"), contratos: document.getElementById("contratos"), grafo: document.getElementById("app") };

  // ---------- Impacto ----------
  var raizImpacto = vistas.impacto, copia = "";
  // Todas las piezas: cada nodo del grafo y cada símbolo del índice de código.
  var candidatos = D.nodes.concat(SIMS);
  var enlaceImpacto = function (id) { return '<a href="#/impacto/' + encodeURIComponent(id) + '">' + punto(id) + " " + esc(nombre(id)) + "</a>"; };
  var ORDEN_T = ["feat", "pantalla", "componente", "svc", "endpoint", "tabla", "ext", "queue", "db", "lib", "repo", "contrato", "archivo", "test", "hook", "clase", "metodo", "funcion", "interfaz", "tipo", "enum", "constante", "modelo", "objeto"];
  var porOrden = function (a, b) { return (ORDEN_T.indexOf(a) + 1 || 99) - (ORDEN_T.indexOf(b) + 1 || 99); };
  var mayus = function (x) { return x.charAt(0).toUpperCase() + x.slice(1); };
  var tituloT = function (t, n) { return (n === 1 ? TIPO[t] : TIPOS[t]) || t; };
  var nombreCerebro = function (v) { return CEREBROS[Number(v)] ? CEREBROS[Number(v)].nombre : String(v); };
  var cerebroIdx = function (id) { var n = porId[id] || (SIM[id] && porId[SIM[id].a]); return n && n.c !== undefined ? n.c : ""; };
  // Campos que comparten la portada y el detalle: el tipo de pieza y el cerebro.
  var campoTipo = function (todos) {
    return { id: "tipo", etiqueta: L("Piece type", "Tipo de pieza"), todos: todos, propio: L("the chosen type", "el tipo elegido"), de: function (x) { return x.t; },
      valores: null, etiquetaDe: function (v) { return mayus(tituloT(v, 2)); }, color: function (v) { return color(v); }, palabra: function (v) { return L("only ", "solo ") + tituloT(v, 2); } };
  };
  var campoCerebro = function () {
    return { id: "cerebro", etiqueta: L("Brain", "Cerebro"), propio: L("the chosen brain", "el cerebro elegido"), solo: function () { return CEREBROS.length > 1; }, de: function (x) { return x.c; },
      etiquetaDe: nombreCerebro, palabra: function (v) { return L("brain ", "cerebro ") + nombreCerebro(v); } };
  };
  // Un filtro se arma con los textos del idioma actual: al cambiarlo se rehace y se le pasa el estado del anterior.
  var rehacerFiltro = function (viejo, cfg) {
    var nuevo = window.brainFiltros.crear(cfg), s = viejo.S(), t = nuevo.S();
    Object.keys(s).forEach(function (k) { t[k] = s[k]; });
    return nuevo;
  };
  var FLI = null;
  // Los eventos de la raíz van al filtro que esté a la vista (portada o detalle); el resto es de la ficha técnica.
  raizImpacto.addEventListener("click", function (ev) { if (FLI) FLI.manejar(ev, "click"); });
  raizImpacto.addEventListener("change", function (ev) { if (FLI) FLI.manejar(ev, "change"); });
  raizImpacto.addEventListener("input", function (ev) { if (FLI) FLI.manejar(ev, "input"); });

  // ---------- Portada: elegir una pieza ----------
  // Cada pieza con cuántas dependen de ella en forma directa: lo más usado arriba.
  var PIEZAS = candidatos.map(function (n) {
    var quien = {};
    (entran[n.id] || []).forEach(function (d) { quien[d[0]] = true; });
    // Un símbolo: quién lo llama o lo usa. Un archivo: quién, desde otro archivo, llama o usa alguno de sus símbolos.
    var propios = SIM[n.id] ? [SIM[n.id].i] : simsDeArchivo[n.id] || [];
    propios.forEach(function (i) { (llamanA[i] || []).forEach(function (r) { if (SIM[n.id] || SIMS[r.o].a !== n.id) quien[SIMS[r.o].id] = true; }); });
    var k = Object.keys(quien).length;
    return { id: n.id, t: n.t, c: cerebroIdx(n.id), dep: k, tramo: k === 0 ? "0" : k <= 2 ? "1-2" : k <= 9 ? "3-9" : "10+", texto: [n.id, n.n].concat(n.a || []).join(" ") };
  }).sort(function (a, b) { return b.dep - a.dep || porOrden(a.t, b.t) || (nombre(a.id) < nombre(b.id) ? -1 : 1); });
  var PIEZA = {};
  PIEZAS.forEach(function (x) { PIEZA[x.id] = x; });
  var VER_INICIO = 50, verInicio = VER_INICIO;
  var tramoDe = function (v) { for (var i = 0; i < DEPENDIENTES.length; i++) if (DEPENDIENTES[i][0] === v) return DEPENDIENTES[i][1]; return v; };
  var cfgInicio = function () {
    return {
      pre: "im", clave: "flowbrain.impacto", unidad: L(["piece", "pieces"], ["pieza", "piezas"]), todos: L("all pieces", "todas las piezas"),
      items: function () { return PIEZAS; },
      grupos: [
        { id: "", etiqueta: L("All", "Todas") },
        { id: "usadas", etiqueta: L("Something depends on them", "Alguien depende de ellas"), palabra: L("that something depends on", "de las que algo depende"), es: function (x) { return x.dep > 0; } },
        { id: "sueltas", etiqueta: L("Nothing depends on them", "Nadie depende de ellas"), palabra: L("that nothing depends on", "de las que nada depende"), es: function (x) { return !x.dep; } }
      ],
      buscar: { ph: L("Search a piece: feature, table, endpoint, file, class, method…", "Buscar una pieza: funcionalidad, tabla, endpoint, archivo, clase, método…"), texto: function (x) { return x.texto; } },
      campos: [
        campoTipo(L("All", "Todos")), campoCerebro(),
        { id: "dependen", etiqueta: L("Direct dependents", "Cuántas dependen directo"), todos: L("Any number", "Cualquier cantidad"), propio: L("the chosen number", "la cantidad elegida"), de: function (x) { return x.tramo; },
          valores: function () { return DEPENDIENTES.map(function (t) { return [t[0], t[1], PIEZAS.filter(function (x) { return x.tramo === t[0]; }).length]; }); },
          etiquetaDe: tramoDe, palabra: function (v) { return L("direct dependents: ", "dependen ") + tramoDe(v).toLowerCase(); } }
      ],
      paneles: [
        { titulo: L("By piece type", "Por tipo de pieza"), campo: "tipo", max: 40, nota: function () { return COD ? "" : L('<p class="fd-sin">No code index: classes, methods, functions and hooks are missing. Run <code>flowbrain index</code> and <code>flowbrain compile</code> to see them.</p>', '<p class="fd-sin">Sin índice de código: no aparecen clases, métodos, funciones ni hooks. Corré <code>flowbrain index</code> y <code>flowbrain compile</code> para verlos.</p>'); } },
        { titulo: L("Direct dependents", "Cuántas dependen directo"), campo: "dependen", orden: "fijo" },
        { titulo: L("By brain", "Por cerebro"), campo: "cerebro" }
      ],
      cifras: function () {
        var n = function (t) { return PIEZAS.filter(function (x) { return x.t === t; }).length; };
        return [[PIEZAS.length, L("pieces", "piezas")], [n("feat"), L("features", "funcionalidades")], [n("endpoint"), "endpoints"], [n("tabla"), L("tables", "tablas")], [SIMS.length, L("code symbols", "símbolos de código")], [PIEZAS.filter(function (x) { return x.dep >= 10; }).length, L("with 10 or more dependents", "con 10 o más dependientes"), "var(--atencion)"]];
      },
      alCambiar: function (todo) { verInicio = VER_INICIO; if (todo) inicioImpacto(); else { var l = document.getElementById("im-lista"); if (l) l.innerHTML = listaInicio(); } }
    };
  };
  var flInicio = window.brainFiltros.crear(cfgInicio());
  // La portada, segmentada: arriba lo de producto y servicios en una columna por tipo (las 10 con más dependientes,
  // «Ver todas» filtra por ese tipo); abajo el código agrupado por archivo, con sus clases y métodos plegados adentro.
  // Así un archivo, su clase y sus métodos no salen como filas sueltas que se repiten.
  var COLUMNA = 10;
  var esCodigo = function (x) { return !!SIM[x.id] || x.t === "archivo" || x.t === "test"; };
  var filaPieza = function (x, conDonde) {
    // En la columna el tipo ya está en el título; dentro de un archivo se dice (clase, método…) y en qué línea.
    return "<li>" + enlaceImpacto(x.id) + " <small>· " + (conDonde ? esc(TIPO[x.t] || x.t) + (SIM[x.id] ? " · L" + SIM[x.id].l : "") + " · " : "") + dependenTexto(x.dep) + "</small></li>";
  };
  // «3 piezas dependen directo» / «3 pieces depend on it directly».
  var dependenTexto = function (k) {
    return k ? L(plural(k, "piece depends", "pieces depend") + " on it directly", plural(k, "pieza depende", "piezas dependen") + " directo") : L("nothing depends on it", "nadie depende");
  };
  function columnas(xs, S) {
    var porTipo = {};
    xs.forEach(function (x) { (porTipo[x.t] = porTipo[x.t] || []).push(x); });
    var tipos = Object.keys(porTipo).sort(porOrden), uno = tipos.length === 1;
    if (!tipos.length) return "";
    return '<h2 class="titulo-seccion">' + L("Product and services", "Producto y servicios") + '</h2><div class="grupos-impacto' + (uno ? " uno" : "") + '">' + tipos.map(function (t) {
      var ys = porTipo[t], vis = uno ? ys.slice(0, verInicio) : ys.slice(0, COLUMNA);
      var falta = Math.min(VER_INICIO, ys.length - vis.length);
      var mas = uno
        ? (ys.length > vis.length ? '<p class="fd-mas"><button type="button" class="boton" id="im-mas">' + L("Show " + falta + " more", "Mostrar " + falta + " más") + "</button> <small>" + L(vis.length + " of " + ys.length, vis.length + " de " + ys.length) + "</small></p>" : "")
        : (ys.length > vis.length ? '<p class="fd-mas"><button type="button" class="boton" data-fl="im" data-fl-set="' + esc(JSON.stringify({ tipo: t })) + '">' + L(ys.length === 1 ? "See it" : "See all " + ys.length, "Ver " + (ys.length === 1 ? "la" : "las " + ys.length)) + "</button></p>" : "");
      return '<section class="grupo-impacto" data-tipo="' + t + '"><h2>' + puntoT(t) + " " + esc(mayus(tituloT(t, 2))) + ' <small class="cuenta">' + num(ys.length) + "</small></h2>" +
        '<ul class="lista">' + vis.map(function (x) { return filaPieza(x, false); }).join("") + "</ul>" + mas + "</section>";
    }).join("") + "</div>";
  }
  function porArchivo(xs, S) {
    if (!xs.length) return "";
    var grupos = {}, orden = [];
    xs.forEach(function (x) {
      var a = SIM[x.id] ? SIM[x.id].a : x.id;
      var g = grupos[a];
      if (!g) { g = grupos[a] = { archivo: null, sims: [], tope: 0 }; orden.push(a); }
      if (SIM[x.id]) g.sims.push(x); else g.archivo = x;
      if (x.dep > g.tope) g.tope = x.dep;
    });
    orden.sort(function (a, b) { return grupos[b].tope - grupos[a].tope || (a < b ? -1 : 1); });
    var vis = orden.slice(0, verInicio), buscando = !!(S.q && S.q.trim());
    var html = vis.map(function (a) {
      var g = grupos[a], arch = g.archivo || PIEZA[a], ruta = a.slice(a.indexOf(":") + 1);
      // El archivo que no pasó el filtro (se buscó un método suyo) se nombra igual, para saber dónde está.
      var cab = (porId[a] ? enlaceImpacto(a) : punto(a) + " <code>" + esc(ruta) + "</code>") +
        " <small>· " + esc(TIPO[(arch && arch.t) || "archivo"]) + (arch ? " · " + dependenTexto(arch.dep) : "") +
        (g.sims.length ? " · " + L(plural(g.sims.length, "symbol", "symbols"), plural(g.sims.length, "símbolo", "símbolos")) : "") + "</small>";
      if (!g.sims.length) return '<li class="im-archivo">' + cab + "</li>";
      var sims = g.sims.slice().sort(function (x, y) { return y.dep - x.dep || (nombre(x.id) < nombre(y.id) ? -1 : 1); });
      return '<li class="im-archivo"><details' + (buscando || !g.archivo ? " open" : "") + "><summary>" + cab + '</summary><ul class="lista im-simbolos">' + sims.map(function (x) { return filaPieza(x, true); }).join("") + "</ul></details></li>";
    }).join("");
    var falta = Math.min(VER_INICIO, orden.length - vis.length);
    return '<h2 class="titulo-seccion">' + L("Code, by file", "Código, por archivo") + ' <small class="cuenta">' + L(plural(orden.length, "file", "files"), plural(orden.length, "archivo", "archivos")) + "</small></h2>" +
      '<p class="explica">' + L("Each file with its classes, methods and functions inside, sorted by how many pieces depend on them. Open a file to see them.", "Cada archivo con sus clases, métodos y funciones adentro, ordenados por cuántas piezas dependen de ellos. Abrí un archivo para verlos.") + "</p>" +
      '<ul class="lista im-codigo">' + html + "</ul>" +
      (orden.length > vis.length ? '<p class="fd-mas"><button type="button" class="boton" id="im-mas">' + L("Show " + falta + " more files", "Mostrar " + falta + " archivos más") + "</button> <small>" + L(vis.length + " of " + orden.length, vis.length + " de " + orden.length) + "</small></p>" : "");
  }
  function listaInicio() {
    var xs = flInicio.filtrar(), S = flInicio.S();
    if (!xs.length) return flInicio.vacio(PIEZAS.length);
    var producto = xs.filter(function (x) { return !esCodigo(x); }), codigo = xs.filter(esCodigo);
    return flInicio.resultado(xs, L(" · product pieces by type and code by file; most dependents first", " · lo de producto por tipo y el código por archivo; las que más dependientes tienen, primero")) +
      columnas(producto, S) + porArchivo(codigo, S);
  }
  function inicioImpacto() {
    FLI = flInicio;
    raizImpacto.innerHTML = "<h1>" + L("Impact of a change", "Impacto de un cambio") + "</h1>" +
      '<p class="subtitulo">' + L("Pick a piece and see everything that depends on it, directly or indirectly: to plan a change, review a PR or estimate the risk.", "Elegí una pieza y mirá todo lo que depende de ella, directa o indirectamente: para planificar un cambio, revisar un PR o estimar el riesgo.") + "</p>" +
      flInicio.html() + '<div id="im-lista">' + listaInicio() + "</div>";
  }
  raizImpacto.addEventListener("keydown", function (ev) {
    if (FLI !== flInicio || ev.key !== "Enter" || !ev.target || ev.target.id !== "im-q") return;
    var c = flInicio.filtrar()[0];
    if (c) location.hash = "#/impacto/" + encodeURIComponent(c.id);
  });
  raizImpacto.addEventListener("click", function (ev) {
    if (!ev.target || ev.target.id !== "im-mas") return;
    verInicio += VER_INICIO;
    var l = document.getElementById("im-lista"); if (l) l.innerHTML = listaInicio();
  });

  /**
   * La otra dirección del impacto: de qué depende una pieza (lo que, si cambia, la afecta a ella). Desde una
   * funcionalidad: sus pantallas y servicio, lo que llaman, las tablas que tocan y las funcionalidades que usa.
   * Igual que en el impacto, "implementa" solo se sigue desde el origen, y un servicio alcanzado no se expande: sería
   * todo lo que ese servicio toca. Los verbos de esa dirección están en VERBO_IDA (tablas()).
   */
  /** El impacto de un símbolo o de un archivo (dec. 283): impactoDelVisor, sobre impactoDeCodigo del core, como el MCP. */
  function impactoDelCodigo(id) { return impactoDelVisor(id, IXV, { nodes: D.nodes, fichas: fichas, deps: deps, porId: porId }); }
  /** De qué depende un símbolo o un archivo: lo que llama y lo que usa, por profundidad (sin tope, como en el grafo). */
  function dependeDeCodigo(id) {
    var origen = SIM[id] ? [SIM[id].i] : simsDeArchivo[id] || [];
    // Desde un ejecutor genérico solo se baja a lo que le pasó quien lo llamó (bajarPorLlamada, dec. 259).
    var clase = function (sid) { var h = sid.indexOf("#"), p = sid.lastIndexOf("."); return p > h && h > 0 ? sid.slice(sid.indexOf(":") + 1, p) : null; };
    var visto = {}, niveles = [], frente = origen.map(function (i) { return { i: i, g: null }; }), expandido = {};
    visto[id] = true;
    origen.forEach(function (i) { visto[SIMS[i].id] = true; expandido[i + "|"] = true; });
    while (frente.length) {
      var nivel = [], sig = [];
      frente.forEach(function (f) {
        var i = f.i;
        (llamaDe[i] || []).forEach(function (r) {
          var b = bajarPorLlamada(f.g, r.x || {}, clase(SIMS[r.o].id));
          if (!b.sigue) return;
          var o = SIMS[r.o], e = r.o + "|" + (b.ligas ? JSON.stringify(b.ligas) : "");
          if (!visto[o.id]) { visto[o.id] = true; nivel.push({ id: o.id, via: SIMS[i].id, verbo: r.v }); }
          if (!expandido[e]) { expandido[e] = true; sig.push({ i: r.o, g: b.ligas }); }
        });
      });
      if (!nivel.length) break;
      niveles.push(nivel);
      frente = sig;
    }
    return niveles;
  }
  function conNivel(niveles) {
    var info = {};
    // Profundidad: a cuántos saltos de la pieza está cada una, el camino más corto (dec. 281).
    niveles.forEach(function (nv, i) { nv.forEach(function (x) { x.nivel = i + 1; info[x.id] = x; }); });
    return { todos: [].concat.apply([], niveles), info: info };
  }

  // ---------- Detalle: lo que afecta una pieza o de qué depende, con su filtro ----------
  // DET: { id, items: [{ id, t, c, nivel, porque }] } de la pestaña a la vista.
  var DET = { id: "", activa: "afecta", items: [] };
  var nivelDe = function (v) { return v === "1" ? L("Direct", "Directo") : L("Depth ", "Profundidad ") + v; };
  var cfgDet = function () {
    return {
      pre: "imd", unidad: L(["piece", "pieces", "f"], ["pieza", "piezas", "f"]), todos: L("everything reached", "todo lo alcanzado"),
      items: function () { return DET.items; },
      grupos: [
        { id: "", etiqueta: L("All", "Todo") },
        { id: "directo", etiqueta: L("Direct", "Directo"), palabra: L("direct", "directo"), es: function (x) { return x.nivel === 1; } },
        { id: "indirecto", etiqueta: L("Indirect", "Indirecto"), palabra: L("indirect", "indirecto"), es: function (x) { return x.nivel > 1; } }
      ],
      buscar: { ph: L("Search what is reached: name, id or why…", "Buscar en lo alcanzado: nombre, id o por qué…"), texto: function (x) { return nombre(x.id) + " " + x.id + " " + x.porque; } },
      campos: [
        campoTipo(L("All", "Todos")), campoCerebro(),
        { id: "nivel", etiqueta: L("Depth", "Profundidad"), propio: L("the chosen depth", "la profundidad elegida"), de: function (x) { return String(x.nivel); },
          valores: function () { var n = {}; DET.items.forEach(function (x) { n[x.nivel] = (n[x.nivel] || 0) + 1; }); return Object.keys(n).sort(function (a, b) { return a - b; }).map(function (v) { return [v, nivelDe(v), n[v]]; }); },
          etiquetaDe: nivelDe, palabra: function (v) { return nivelDe(v).toLowerCase(); } }
      ],
      paneles: [
        { titulo: L("By piece type", "Por tipo de pieza"), campo: "tipo" },
        { titulo: L("By depth", "Por profundidad"), campo: "nivel", orden: "fijo" },
        { titulo: L("By brain", "Por cerebro"), campo: "cerebro" }
      ],
      alCambiar: function (todo) { var l = document.getElementById("imd-lista"); if (!todo && l) l.innerHTML = listaDetalle(); else mostrarImpacto(DET.id, DET.activa); }
    };
  };
  var flDet = window.brainFiltros.crear(cfgDet());
  // Al cambiar de idioma: las tablas de etiquetas y los dos filtros, con su estado; el router repinta después.
  // DET se vacía para que el porqué de cada pieza se vuelva a escribir en el idioma nuevo.
  if (window.brainI18n) window.brainI18n.alCambiar(function () {
    tablas();
    var eraInicio = FLI === flInicio, eraDet = FLI === flDet;
    flInicio = rehacerFiltro(flInicio, cfgInicio());
    flDet = rehacerFiltro(flDet, cfgDet());
    FLI = eraInicio ? flInicio : eraDet ? flDet : FLI;
    DET = { id: "", activa: "", items: [] };
  });
  var enlaceImp = function (x) { return ' · <a href="#/impacto/' + encodeURIComponent(x.id) + '">' + L("its impact", "su impacto") + "</a>"; };
  function listaDetalle() {
    var xs = flDet.filtrar();
    if (!xs.length) return flDet.vacio(DET.items.length);
    var porTipo = {};
    xs.forEach(function (x) { (porTipo[x.t] = porTipo[x.t] || []).push(x); });
    var porNivel = function (ys) { return ys.slice().sort(function (a, b) { return a.nivel - b.nivel || (nombre(a.id) < nombre(b.id) ? -1 : 1); }); };
    var item = function (x) { return "<li>" + ligado(x.id) + " <small>· " + (SIM[x.id] ? "<code>" + esc(donde(x.id)) + "</code> · " : "") + (x.nivel > 1 ? L("depth ", "profundidad ") + x.nivel : L("direct", "directo")) + enlaceImp(x) + "</small><br><small>" + esc(x.porque) + "</small></li>"; };
    var tipos = Object.keys(porTipo).sort(porOrden);
    return flDet.resultado(xs, "", DET.activa === "afecta" ? '<button type="button" class="boton" id="copiar-impacto">' + L("Copy as list", "Copiar como lista") + "</button>" : "") +
      '<div class="grupos-impacto' + (tipos.length === 1 ? " uno" : "") + '">' + tipos.map(function (t) {
        return '<section class="grupo-impacto" data-tipo="' + t + '"><h2>' + puntoT(t) + " " + esc(mayus(tituloT(t, 2))) + ' <small class="cuenta">' + porTipo[t].length + "</small></h2>" +
          '<ul class="lista">' + porNivel(porTipo[t]).map(item).join("") + "</ul></section>";
      }).join("") + "</div>";
  }
  // Copiar como lista: lo que se ve, con el porqué de cada pieza.
  raizImpacto.addEventListener("click", function (ev) {
    var b = ev.target && ev.target.id === "copiar-impacto" ? ev.target : null;
    if (!b) return;
    var xs = flDet.filtrar(), n = porId[DET.id];
    var feats = xs.filter(function (x) { return porFicha[x.id]; }), tecnicas = xs.filter(function (x) { return !porFicha[x.id]; });
    var porNivel = function (ys) { return ys.slice().sort(function (a, b) { return a.nivel - b.nivel || (nombre(a.id) < nombre(b.id) ? -1 : 1); }); };
    var plano = function (x) { return "- " + nombre(x.id) + " (" + (TIPO[x.t] || x.t) + (SIM[x.id] ? ", " + donde(x.id) : "") + ", " + (x.nivel > 1 ? L("depth ", "profundidad ") + x.nivel : L("direct", "directo")) + "): " + x.porque; };
    copia = L("Impact of changing ", "Impacto de cambiar ") + (n ? n.n : DET.id) + " (" + DET.id + ")" + (flDet.activos().length ? " — " + flDet.activos().join(", ") : "") + "\n\n" +
      (feats.length ? L("Features:\n", "Funcionalidades:\n") + porNivel(feats).map(plano).join("\n") + "\n\n" : "") +
      (tecnicas.length ? L("Technical pieces:\n", "Piezas técnicas:\n") + porNivel(tecnicas).map(plano).join("\n") + "\n" : "");
    var listo = function () { b.textContent = L("Copied", "Copiado"); setTimeout(function () { b.textContent = L("Copy as list", "Copiar como lista"); }, 1500); };
    if (navigator.clipboard) navigator.clipboard.writeText(copia).then(listo, function () { b.textContent = L("Could not copy", "No se pudo copiar"); });
  });
  function mostrarImpacto(id, pestana) {
    if (!id || (!porId[id] && !SIM[id])) return inicioImpacto();
    cerebroActual = cerebroDe(id);
    var codigo = SIM[id] || simsDeArchivo[id];
    var imp = conNivel(codigo ? impactoDelCodigo(id) : impacto(deps, id)), dep = conNivel(codigo ? dependeDeCodigo(id) : dependeDe(deps, id, tipo));
    // Afectados: "lee Club, que …" (de la pieza hacia atrás). Dependencias: "se apoya en /x, que llama a …" (de la pieza hacia adelante).
    var porque = function (x) {
      var partes = [];
      for (var c = x; c; c = imp.info[c.via]) partes.push((VERBO[c.verbo] || c.verbo) + " " + nombreEn(c.via));
      return partes.join(L(", which ", ", que "));
    };
    var camino = function (x) {
      var pasos = [];
      for (var c = x; c; c = dep.info[c.via]) pasos.unshift(c);
      return pasos.map(function (c, i) { return (i === 0 ? nombre(id) + " " : L("which ", "que ")) + (VERBO_IDA[c.verbo] || c.verbo) + " " + nombreEn(c.id); }).join(", ");
    };
    var todos = imp.todos;
    // Sin nada que dependa de la pieza, se abre en lo que ella necesita.
    var activa = pestana === "depende" || (pestana !== "afecta" && !todos.length && dep.todos.length) ? "depende" : "afecta";
    var fuente = activa === "afecta" ? todos : dep.todos, explica = activa === "afecta" ? porque : camino;
    if (DET.id !== id || DET.activa !== activa) DET = { id: id, activa: activa, items: fuente.map(function (x) { return { id: x.id, t: tipo(x.id), c: cerebroIdx(x.id), nivel: x.nivel, porque: explica(x) }; }) };
    FLI = flDet;
    var n = porId[id] || { n: SIM[id].n, t: SIM[id].t };
    // Por qué no hay nada: en el grafo, en el código indexado, o porque no hay índice de código.
    var nn = esc(n.n);
    var porQueNada = SIM[id] ? L("Nothing calls or uses " + nn + " in the indexed code: the framework may invoke it (a listener, a subscriber, a handler registered by decorator or by name), it may be called by a name built at runtime or from outside the indexed repos, or it may not be used.", "Nada llama ni usa " + nn + " en el código indexado: puede invocarlo el framework (un listener, un subscriber, un handler registrado por decorador o por nombre), llamarse con un nombre armado en tiempo de ejecución o desde fuera de los repos indexados, o no usarse.")
      : (n.t === "archivo" || n.t === "test") && !codigo ? L("Nothing depends on " + nn + " in the graph. ", "Nada depende de " + nn + " en el grafo. ") + (COD ? L("The code index found no classes, functions or other symbols in it.", "El índice de código no le encontró clases, funciones ni otros símbolos.") : L("Without a code index there is no way to know who uses its code: run <code>flowbrain index</code> and <code>flowbrain compile</code>.", "Sin índice de código no se sabe quién usa su código: corré <code>flowbrain index</code> y <code>flowbrain compile</code>."))
      : codigo ? L("Nothing calls or uses the code of " + nn + " from another file, no endpoint is served by it and no feature holds it.", "Nada llama ni usa el código de " + nn + " desde otro archivo, ni lo atiende un endpoint o lo tiene una funcionalidad.")
      : L("Nothing depends on " + nn + " in the graph: changing it breaks no other known features or services.", "Nada depende de " + nn + " en el grafo: cambiarla no rompe otras funcionalidades ni servicios conocidos.");
    var hrefDepende = "#/impacto/" + encodeURIComponent(id) + "/depende";
    var panelAfecta = todos.length
      ? '<p class="explica">' + L("What breaks or needs a review if " + nn + " changes.", "Lo que se rompe o hay que revisar si cambia " + nn + ".") + "</p>" + flDet.html() + '<div id="imd-lista">' + listaDetalle() + "</div>"
      : '<p class="aviso">' + porQueNada + (dep.todos.length ? L(' See <a href="' + hrefDepende + '">what it depends on</a>: if any of those pieces changes, it does affect it.', ' Mirá <a href="' + hrefDepende + '">de qué depende</a>: si cambia alguna de esas piezas, sí la afecta.') : "") + "</p>";
    var panelDepende = dep.todos.length
      ? '<p class="explica">' + L("What " + nn + " needs: if any of these pieces changes, " + nn + " may be affected.", "Lo que " + nn + " necesita: si cambia alguna de estas piezas, " + nn + " puede verse afectada.") + "</p>" + flDet.html() + '<div id="imd-lista">' + listaDetalle() + "</div>"
      : '<p class="aviso">' + nn + (codigo ? L(" does not call or use other indexed code.", " no llama ni usa otro código indexado.") : L(" does not depend on other pieces in the graph.", " no depende de otras piezas en el grafo.")) + "</p>";
    var tab = function (k, texto, cuenta) { return '<a class="pestana' + (activa === k ? " on" : "") + '" href="#/impacto/' + encodeURIComponent(id) + "/" + k + '">' + texto + " <b>" + cuenta + "</b></a>"; };
    raizImpacto.innerHTML = '<a class="volver" href="#/impacto">← ' + L("Impact", "Impacto") + "</a>" +
      "<h1>" + esc(n.n) + "</h1>" +
      (SIM[id] ? '<p class="subtitulo">' + esc(TIPO[n.t] || n.t) + " · <code>" + esc(donde(id)) + '</code> · <a href="#/n/' + encodeURIComponent(SIM[id].a) + '">' + L("its file", "su archivo") + '</a> · <a href="#/impacto/' + encodeURIComponent(SIM[id].a) + '">' + L("file impact", "impacto del archivo") + "</a></p>" :
      '<p class="subtitulo">' + esc(TIPO[n.t] || n.t) + " · <code>" + esc(id) + "</code>" + (porFicha[id] ? ' · <a href="#/f/' + encodeURIComponent(id) + '">' + L("product card", "ficha de producto") + "</a>" : "") + ' · <a href="#/n/' + encodeURIComponent(id) + '">' + L("technical sheet", "ficha técnica") + '</a> · <a href="#/grafo/' + encodeURIComponent(id) + '">' + L("3D map", "mapa 3D") + "</a></p>") +
      '<nav class="pestanas">' + tab("afecta", L("If it changes, it affects", "Si cambia, afecta a"), todos.length) + tab("depende", L("Depends on", "Depende de"), dep.todos.length) + "</nav>" +
      '<div class="panel-impacto">' + (activa === "afecta" ? panelAfecta : panelDepende) + "</div>";
  }

  // ---------- Ficha técnica: qué es una pieza, sus datos y con qué se conecta ----------
  var enlaceFicha = function (id) { return SIM[id] ? "#/impacto/" + encodeURIComponent(id) : porFicha[id] ? "#/f/" + encodeURIComponent(id) : "#/n/" + encodeURIComponent(id); };
  // Con varios cerebros, una pieza de otro cerebro lleva su nombre: dos funcionalidades pueden llamarse igual.
  var cerebroActual = null;
  var cerebroDe = function (id) { return CEREBROS.length > 1 && id.indexOf("/") > 0 ? id.slice(0, id.indexOf("/")) : null; };
  var nombreEn = function (id) { var c = cerebroDe(id); return nombre(id) + (c && cerebroActual && c !== cerebroActual ? " (" + c + ")" : ""); };
  var ligado = function (id) { return '<a href="' + enlaceFicha(id) + '">' + punto(id) + " " + esc(nombreEn(id)) + "</a>"; };
  var ev = function (x) { return x ? "<code>" + esc(x) + "</code>" : ""; };
  var fila = function (k, v) { return v ? "<tr><th>" + esc(k) + "</th><td>" + v + "</td></tr>" : ""; };
  var tablaKV = function (filas) { filas = filas.join(""); return filas ? '<table class="kv">' + filas + "</table>" : ""; };
  var seccion = function (titulo, html) { return html ? "<section><h2>" + titulo + "</h2>" + html + "</section>" : ""; };
  // Todos los pasos conocidos (recorridos de endpoints y trazas de pantallas), para columnas usadas y recorridos.
  var pasosDe = function (f) { return [].concat.apply([], (f.recorridos || []).map(function (r) { return r.pasos || []; }).concat((f.pantallas || []).map(function (p) { return (p.recorrido && p.recorrido.pasos) || []; }))); };
  function columnasUsadas(id) {
    var cols = {};
    fichas.forEach(function (f) {
      pasosDe(f).forEach(function (p) {
        (p.toca || []).forEach(function (t) {
          if (t.hasta !== id || !t.columnas) return;
          t.columnas.forEach(function (c) { var x = cols[c] = cols[c] || { lee: {}, escribe: {} }; (t.verbo === "escribe_en" ? x.escribe : x.lee)[p.evidencia] = true; });
        });
      });
    });
    return Object.keys(cols).sort().map(function (c) { return { c: c, lee: Object.keys(cols[c].lee).length, escribe: Object.keys(cols[c].escribe).length }; });
  }
  function recorridoDe(id) {
    for (var i = 0; i < fichas.length; i++) for (var j = 0; j < (fichas[i].recorridos || []).length; j++) if (fichas[i].recorridos[j].endpoint === id) return fichas[i].recorridos[j];
    return null;
  }
  function relaciones(id) {
    var salen = {}, entran = {};
    D.edges.forEach(function (e) {
      var otro, grupo;
      if (e.s === id) { otro = e.h; grupo = salen; }
      else if (e.h === id || e.p === id) { otro = e.s; grupo = entran; }
      else return;
      if (tipo(otro) === "archivo" || tipo(otro) === "test" || otro === id) return;
      var g = grupo[e.v] = grupo[e.v] || {};
      (g[otro] = g[otro] || []).push(e.ev);
    });
    var lista = function (porVerbo, titulo) {
      return Object.keys(porVerbo).sort().map(function (v) {
        var otros = Object.keys(porVerbo[v]).sort(function (a, b) { return nombre(a) < nombre(b) ? -1 : 1; });
        return '<section class="grupo-impacto"><h2>' + titulo(v) + ' <small class="cuenta">' + otros.length + "</small></h2>" +
          (otros.length > 8 ? '<input type="search" class="buscar-grupo" placeholder="' + L("Search", "Buscar") + '" autocomplete="off">' : "") +
          '<ul class="lista">' + otros.map(function (o) {
            var evs = porVerbo[v][o].filter(Boolean);
            return '<li data-texto="' + esc((nombre(o) + " " + o).toLowerCase()) + '">' + ligado(o) + " <small>· " + esc(TIPO[tipo(o)] || tipo(o)) + (evs.length > 1 ? " · " + L(evs.length + " places", evs.length + " lugares") : "") + "</small>" + (evs[0] ? "<br><small>" + ev(evs[0]) + "</small>" : "") + "</li>";
          }).join("") + '</ul><p class="vacio" hidden>' + L("Nothing matches.", "Nada coincide.") + "</p></section>";
      }).join("");
    };
    var VERBO_OUT = L(
      { usa: "Uses", escribe_en: "Writes to", lee_de: "Reads", llama_a: "Calls", implementa: "Implements", vive_en: "Lives in", publica_en: "Publishes to", consume_de: "Consumes from", depende_de: "Depends on", expone: "Exposes", navega_a: "Navigates to", contiene: "Contains" },
      { usa: "Usa", escribe_en: "Escribe en", lee_de: "Lee", llama_a: "Llama a", implementa: "Implementa", vive_en: "Vive en", publica_en: "Publica en", consume_de: "Consume de", depende_de: "Depende de", expone: "Expone", navega_a: "Navega a", contiene: "Contiene" });
    var VERBO_IN = L(
      { usa: "Used by", escribe_en: "Written to by", lee_de: "Read by", llama_a: "Called by", implementa: "Implemented by", vive_en: "Live here", publica_en: "Publish here", consume_de: "Consume from here", depende_de: "Depended on by", expone: "Exposed by", navega_a: "Reached from", contiene: "Is inside" },
      { usa: "La usan", escribe_en: "Escriben en ella", lee_de: "La leen", llama_a: "La llaman", implementa: "La implementan", vive_en: "Viven acá", publica_en: "Publican acá", consume_de: "Consumen de acá", depende_de: "Dependen de ella", expone: "La expone", navega_a: "Llegan desde", contiene: "Está dentro de" });
    var mayus = function (x) { return x.charAt(0).toUpperCase() + x.slice(1); };
    return lista(salen, function (v) { return VERBO_OUT[v] || mayus(v.replace(/_/g, " ")); }) + lista(entran, function (v) { return VERBO_IN[v] || mayus(v.replace(/_/g, " ")) + L(" (incoming)", " (entrantes)"); });
  }
  function mostrarFicha(id) {
    var n = porId[id];
    cerebroActual = cerebroDe(id);
    FLI = null;
    if (!n) { raizImpacto.innerHTML = '<a class="volver" href="#/impacto">← ' + L("Impact", "Impacto") + "</a><h1>" + L("That piece does not exist", "No existe esa pieza") + '</h1><p class="vacio"><code>' + esc(id) + "</code></p>"; return; }
    var at = n.at || {}, t = n.t, partes = [];
    var cerebro = CEREBROS.length > 1 && n.c !== undefined ? CEREBROS[n.c].nombre : null;
    var resumen = n.r && !/^Borrador:/.test(n.r) ? n.r : null;
    partes.push(tablaKV([
      fila(L("Type", "Tipo"), esc(TIPO[t] || t)),
      fila("Id", ev(id)),
      cerebro ? fila(L("Brain", "Cerebro"), esc(cerebro)) : "",
      n.a && n.a.length ? fila(L("Also called", "También se llama"), esc(n.a.join(", "))) : "",
      fila(L("Source", "Origen"), esc(ORIGEN_TXT[n.o] ? L(ORIGEN_TXT[n.o][0], ORIGEN_TXT[n.o][1]) : n.o || "")),
      n.e && n.e !== "vigente" ? fila(L("Status", "Estado"), esc(n.e)) : "",
      n.p ? fila(L("Page", "Página"), ev(n.p)) : "",
    ]));
    if (t === "endpoint") {
      partes.push(seccion(L("Contract", "Contrato"), tablaKV([
        fila(L("Method", "Método"), esc(at.metodo || "")), fila(L("Route", "Ruta"), ev(at.ruta)), fila(L("Defined in", "Definido en"), ev(at.evidencia)),
        at.request ? fila(L("Receives", "Recibe"), "<pre>" + esc(JSON.stringify(at.request, null, 2)) + "</pre>") : "",
        at.response ? fila(L("Returns", "Devuelve"), "<pre>" + esc(JSON.stringify(at.response, null, 2)) + "</pre>") : "",
      ])));
      var r = recorridoDe(id);
      if (r && r.pasos.length) partes.push(seccion(L("What it runs", "Qué ejecuta"), '<ul class="lista pasos">' + r.pasos.map(function (p) {
        var toca = (p.toca || []).map(function (x) { return esc(VERBO[x.verbo] || x.verbo) + " " + (porId[x.hasta] ? ligado(x.hasta) : esc(x.hasta)) + (x.columnas && x.columnas.length ? " <small>(" + esc(x.columnas.join(", ")) + ")</small>" : ""); }).join(" · ");
        return '<li style="padding-left:' + (p.nivel * 16) + 'px"><code>' + esc(p.simbolo) + "</code> <small>· " + esc(capaTxt(p.capa)) + "</small>" + (p.soloSiFalla ? ' <span class="chip chip-falla" title="' + esc(L("It runs only if something fails before it (error path); what it touches still counts.", "Corre solo si algo falla antes (camino de error); lo que toca igual cuenta.")) + '">⚠ ' + L("only if it fails", "solo si falla") + "</span>" : "") + (toca ? "<br>" + toca : "") + "<br><small>" + ev(p.evidencia) + "</small></li>";
      }).join("") + "</ul>" + (r.truncado ? '<p class="vacio">' + L("The flow was cut for size: the full walk is in the 3D map (Show full traceability) or with flowbrain flow.", "El recorrido se cortó por tamaño: el completo está en el mapa 3D (Mostrar trazabilidad completa) o con flowbrain flow.") + "</p>" : "")));
      // La envoltura (middleware, guardas, validación…), en orden: lo mismo que la ficha de la trazabilidad.
      var env = at.envuelve || [];
      partes.push(seccion(L("Wrapping", "Envoltura"), env.length ? '<ol class="lista">' + env.map(function (w) { return "<li><code>" + esc(w.nombre) + "</code> <small>· " + esc(ROL_TXT[w.rol] ? L(ROL_TXT[w.rol][0], ROL_TXT[w.rol][1]) : w.rol || "") + (w.alcance ? " · " + esc(ALCANCE_TXT[w.alcance] ? L(ALCANCE_TXT[w.alcance][0], ALCANCE_TXT[w.alcance][1]) : w.alcance) : "") + (w.origen === "perfil" ? " · " + L("from the profile", "del perfil") : "") + "</small>" + (w.evidencia ? "<br><small>" + ev(w.evidencia) + "</small>" : "") + "</li>"; }).join("") + "</ol>"
        : '<p class="vacio">' + L("None recorded: either nothing runs before its handler, or the index doesn't recognize how this framework registers middleware (Fidelity says it for its file).", "Ninguna registrada: o no corre nada antes de su handler, o el índice no reconoce cómo registra el middleware este framework (lo dice Fidelidad de su archivo).") + "</p>"));
    } else if (t === "tabla") {
      var cols = at.columnas || [];
      partes.push(seccion(L("Schema columns", "Columnas del esquema"), cols.length
        ? '<table class="datos"><tr><th>' + L("Column", "Columna") + "</th><th>" + L("Type", "Tipo") + "</th><th></th></tr>" + cols.map(function (c) { return "<tr><td><code>" + esc(c.nombre) + "</code></td><td>" + esc(c.tipo) + "</td><td><small>" + (c.pk ? L("primary key", "clave primaria") : "") + (c.nulo ? (c.pk ? " · " : "") + L("nullable", "admite nulo") : "") + "</small></td></tr>"; }).join("") + "</table>" + (at.esquema ? "<p><small>" + L("Defined in ", "Definido en ") + ev(at.esquema) + "</small></p>" : "")
        : '<p class="vacio">' + L("The table definition was not found (migration, entity or schema).", "No se encontró la definición de la tabla (migración, entidad o esquema).") + "</p>"));
      var usadas = columnasUsadas(id);
      if (usadas.length) partes.push(seccion(L("Columns used by the code", "Columnas que usa el código"), "<p><small>" + L("Read from the table accesses in the known flows; counts distinct places in the code.", "Leídas de los accesos a la tabla en los recorridos conocidos; cuenta lugares distintos del código.") + '</small></p><table class="datos"><tr><th>' + L("Column", "Columna") + "</th><th>" + L("Reads", "Lee") + "</th><th>" + L("Writes", "Escribe") + "</th></tr>" + usadas.map(function (u) { return "<tr><td><code>" + esc(u.c) + "</code></td><td>" + (u.lee || "") + "</td><td>" + (u.escribe || "") + "</td></tr>"; }).join("") + "</table>"));
    } else if (t === "pantalla") {
      var pa = (D.pantallas || []).filter(function (x) { return x.id === id; })[0] || {};
      partes.push(seccion(L("Screen", "Pantalla"), tablaKV([
        fila(L("Route", "Ruta"), ev(pa.ruta)), fila(L("Components", "Componentes"), (pa.componentes || []).map(ev).join("<br>")), fila(L("Defined in", "Definida en"), ev(pa.evidencia)),
        fila(L("Navigation", "Navegación"), '<a href="#/p/' + encodeURIComponent(id) + '">' + L("where it is reached from, where it leads and the trace down to the table", "de dónde se llega, a dónde lleva y la traza hasta la tabla") + "</a>"),
      ])));
    } else if (t === "svc") {
      var pe = at.puntos_de_entrada || [], infra = at.infra || [];
      if (pe.length) partes.push(seccion(L("Entry points", "Puntos de entrada"), '<ul class="lista">' + pe.map(function (x) { return "<li>" + (typeof x === "string" ? ev(x) : esc(JSON.stringify(x))) + "</li>"; }).join("") + "</ul>"));
      if (infra.length) partes.push(seccion(L("Infrastructure", "Infraestructura"), '<ul class="lista">' + infra.map(function (x) { return "<li><b>" + esc(x.clase || "") + "</b> " + esc(x.nombre || "") + (x.detalle && x.detalle.length ? "<br><small>" + x.detalle.map(esc).join("<br>") + "</small>" : "") + (x.atiende ? "<br><small>" + L("serves ", "atiende ") + esc(x.atiende.simbolo) + " · " + ev(x.atiende.evidencia) + "</small>" : "") + (x.endpoints && x.endpoints.length ? "<br><small>" + L("reaches ", "llega a ") + (x.endpointsTotal || x.endpoints.length) + " endpoints: " + x.endpoints.map(esc).join(", ") + (x.endpointsTotal ? "…" : "") + "</small>" : "") + "<br><small>" + ev(x.evidencia) + "</small></li>"; }).join("") + "</ul>"));
    } else {
      var claves = Object.keys(at);
      if (claves.length) partes.push(seccion(L("Data", "Datos"), tablaKV(claves.map(function (k) { var v = at[k]; return fila(k, typeof v === "string" ? esc(v) : "<pre>" + esc(JSON.stringify(v, null, 2)) + "</pre>"); }))));
    }
    // Un archivo: sus símbolos, cada uno con su impacto.
    if (simsDeArchivo[id]) partes.push(seccion(L("Symbols", "Símbolos"), '<ul class="lista">' + simsDeArchivo[id].map(function (i) {
      var x = SIMS[i], k = (llamanA[i] || []).length;
      return '<li><a href="#/impacto/' + encodeURIComponent(x.id) + '">' + puntoT(x.t) + " " + esc(x.n) + "</a> <small>· " + esc(TIPO[x.t] || x.t) + L(" · line ", " · línea ") + x.l + " · " + (k ? L(plural(k, "place calls or uses it", "places call or use it"), plural(k, "lugar lo llama o lo usa", "lugares lo llaman o lo usan")) : L("nobody calls or uses it", "nadie lo llama ni lo usa")) + "</small></li>";
    }).join("") + "</ul>"));
    var rel = relaciones(id);
    raizImpacto.innerHTML = '<a class="volver" href="javascript:history.back()">← ' + L("Back", "Volver") + "</a>" +
      '<h1>' + puntoT(t) + " " + esc(n.n) + "</h1>" +
      '<p class="subtitulo">' + esc(TIPO[t] || t) + (porFicha[id] ? ' · <a href="#/f/' + encodeURIComponent(id) + '">' + L("product card", "ficha de producto") + "</a>" : "") + ' · <a href="#/impacto/' + encodeURIComponent(id) + '">' + L("impact", "impacto") + '</a> · <a href="#/grafo/' + encodeURIComponent(id) + '">' + L("3D map", "mapa 3D") + "</a></p>" +
      (resumen ? '<p class="resumen">' + esc(resumen) + "</p>" : "") +
      '<div class="ficha-tecnica">' + partes.join("") + "</div>" +
      (rel ? '<h2 class="titulo-rel">' + L("Relations", "Relaciones") + '</h2><div class="grupos-impacto">' + rel + "</div>" : '<p class="vacio">' + L("No relations in the graph.", "Sin relaciones en el grafo.") + "</p>");
    conectarBuscadoresDeGrupo();
  }
  function conectarBuscadoresDeGrupo() {
    raizImpacto.querySelectorAll(".buscar-grupo").forEach(function (input) {
      input.addEventListener("input", function () {
        var q = input.value.trim().toLowerCase(), g = input.parentNode, visibles = 0;
        g.querySelectorAll("li").forEach(function (li) { var ok = !q || li.dataset.texto.indexOf(q) >= 0; li.hidden = !ok; if (ok) visibles++; });
        g.querySelector(".vacio").hidden = visibles > 0;
        g.querySelector(".cuenta").textContent = q ? L(visibles + " of " + g.querySelectorAll("li").length, visibles + " de " + g.querySelectorAll("li").length) : String(g.querySelectorAll("li").length);
      });
    });
  }

  // ---------- Navegación ----------
  function ir() {
    var h = decodeURIComponent(location.hash.replace(/^#/, "")), m, vista;
    // Enlaces viejos a la vista de dependencias: el mapa 3D, con la misma pieza.
    if ((m = /^\/mapa(?:\/(.+))?$/.exec(h))) {
      location.replace(m[1] ? "#/grafo/" + encodeURIComponent(m[1]) : "#/grafo");
      return;
    }
    if (/^\/(grafo|traza\/)/.test(h)) vista = "grafo";
    else if (/^\/(impacto|n\/)/.test(h)) vista = "impacto";
    else if (/^\/fidelidad/.test(h)) vista = "fidelidad";
    else if (/^\/especificaciones/.test(h)) vista = "especificaciones";
    else if (/^\/sin-asociar/.test(h)) vista = "sinasociar";
    else if (/^\/contratos/.test(h)) vista = "contratos";
    else if (/^\/borradores/.test(h)) vista = "borradores";
    else if (h === "" && !fichas.length) vista = "grafo";
    else vista = "producto";
    // La navegación entre pantallas se dibuja en el mismo contenedor que las funcionalidades.
    var pestana = vista === "producto" && /^\/(pantallas|p\/)/.test(h) ? "pantallas" : vista;
    document.querySelectorAll("#cabecera nav a").forEach(function (a) { a.classList.toggle("activa", a.getAttribute("data-vista") === pestana); });
    Object.keys(vistas).forEach(function (k) { vistas[k].classList.toggle("oculto", k !== vista); });
    document.getElementById("presets").classList.toggle("oculto", vista !== "grafo");
    if (vista === "grafo") {
      V.mostrarMapa();
      // «#/traza/<id>»: la trazabilidad completa de la pieza, abierta en el Diagrama (2D).
      if ((m = /^\/traza\/(.+)$/.exec(h))) V.trazabilidad(m[1], "diagrama");
      else if ((m = /^\/grafo\/(.+)$/.exec(h))) V.enfocar(m[1]);
      return;
    }
    if (vista === "fidelidad") { window.brainFidelidad.mostrar(); window.scrollTo(0, 0); return; }
    if (vista === "contratos") { window.brainContratos.mostrar(); window.scrollTo(0, 0); return; }
    if (vista === "borradores") { window.brainBorradores.mostrar(); window.scrollTo(0, 0); return; }
    if (vista === "sinasociar") { window.brainSinAsociar.mostrar(); window.scrollTo(0, 0); return; }
    if (vista === "especificaciones") { m = /^\/especificaciones\/(.+)$/.exec(h); window.scrollTo(0, 0); window.brainEspecificaciones.mostrar(m ? m[1] : null); return; }
    if (vista === "impacto" && (m = /^\/n\/(.+)$/.exec(h))) { mostrarFicha(m[1]); window.scrollTo(0, 0); return; }
    if (vista === "impacto") { m = /^\/impacto\/(.+?)(?:\/(afecta|depende))?$/.exec(h); mostrarImpacto(m ? m[1] : null, m ? m[2] : null); window.scrollTo(0, 0); return; }
    if (pestana === "pantallas") window.brainPantallas.mostrar(h); else P.mostrar(h);
    window.scrollTo(0, 0);
  }
  window.addEventListener("hashchange", ir);
  // Al cambiar de idioma, el router vuelve a dibujar la pantalla abierta.
  if (window.brainI18n) window.brainI18n.repintar = ir;
  ir();
})();
`;
