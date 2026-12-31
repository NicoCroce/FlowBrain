import { CRUMBS_JS } from "./viewer-back.js";
import { DESCEND_JS, DEPENDS_JS, CODE_IMPACT_JS, IMPACT_JS, ASCEND_JS, USED_BY_JS } from "@flowbrain/core";
import { VIEWER_IMPACT_JS } from "./viewer-impact.js";

/**
 * Old Spanish hash routes (bookmarks from before the English names): `legacyHash("/grafo/x")` gives "/graph/x", or null
 * if the hash is not an old one. Plain JavaScript inside `String.raw`: no backticks or `${`.
 */
export const LEGACY_HASH_JS = String.raw`
function legacyHash(h) {
  var t = [
    [/^\/funcionalidades(?=\/|$)/, "/features"], [/^\/pantallas(?=\/|$)/, "/screens"], [/^\/grafo(?=\/|$)/, "/graph"],
    [/^\/mapa(?=\/|$)/, "/map"], [/^\/especificaciones(?=\/|$)/, "/specs"], [/^\/sin-asociar(?=\/|$)/, "/unassigned"],
    [/^\/contratos(?=\/|$)/, "/contracts"], [/^\/borradores(?=\/|$)/, "/drafts"], [/^\/fidelidad(?=\/|$)/, "/fidelity"],
    [/^\/impacto(?=\/|$)/, "/impact"], [/^\/traza(?=\/|$)/, "/trace"]
  ];
  for (var i = 0; i < t.length; i++) {
    if (t[i][0].test(h)) {
      var out = h.replace(t[i][0], t[i][1]);
      if (t[i][1] === "/impact") out = out.replace(/\/afecta$/, "/affects").replace(/\/depende$/, "/depends");
      return out;
    }
  }
  return null;
}
`;

/**
 * "Impact" (if this piece changes, what is affected, by depth and with the why) and the router of the whole viewer:
 * `#/features`, `#/code`, `#/f/<id>`, `#/impact[/<id>]`, `#/fidelity`, `#/specs[/<feat>[?rule=<id>]]`, `#/unassigned[/<file>]`, `#/architecture[/dictionary|rules|findings|<kind>|/define]`, `#/contracts`, `#/n/<id>[?tab=<tab>]` (technical card of any piece), `#/graph[/<id>]`, `#/trace/<id>` (its full traceability in the 2D Diagram). The old links `#/map[/<id>]` (the dependencies view
 * that was removed) open the 3D map. Plain JavaScript inside `String.raw`: no backticks or `${`.
 */
export const MAP_JS =
  LEGACY_HASH_JS +
  "\n" +
  IMPACT_JS +
  "\n" +
  CODE_IMPACT_JS +
  "\n" +
  VIEWER_IMPACT_JS +
  "\n" +
  DEPENDS_JS +
  "\n" +
  ASCEND_JS +
  "\n" +
  DESCEND_JS +
  "\n" +
  USED_BY_JS +
  String.raw`
(function () {
  "use strict";
  var V = window.viewerBrain, P = window.productBrain, D = V.D, byId = V.byId, esc = V.esc, color = V.color;
${CRUMBS_JS}  var cards = D.features || [], deps = D.dependencies || [], BRAINS = D.brains || [];
  var byCard = {};
  cards.forEach(function (f) { byCard[f.id] = f; });
  // Symbols of the code index (classes, methods, functions, hooks…): they are not graph nodes, but they also have
  // impact, that of who calls or uses them. Id: "file#Name", as the engine cites them.
  var COD = D.code || null, IXV = viewerIndex(COD), SIMS = IXV.SIMS, SIM = IXV.SIM, simsOfFile = IXV.simsOfFile, call = IXV.call, callsOf = IXV.callsOf, handlerOf = IXV.handlerOf;
  var name = function (id) { return byId[id] ? byId[id].n : SIM[id] ? SIM[id].n : id; };
  var type = function (id) { return byId[id] ? byId[id].t : SIM[id] ? SIM[id].t : ""; };
  // Where a symbol is: "repo:path#Ln".
  var where = function (id) { return SIM[id] ? SIM[id].to + "#L" + SIM[id].l : ""; };
  var L = function (en, es) { return window.brainI18n && window.brainI18n.lang === "es" ? es : en; };
  var num = function (n) { return Number(n).toLocaleString(window.brainI18n && window.brainI18n.lang === "es" ? "es" : "en"); };
  var plural = function (n, one, several) { return n + " " + (n === 1 ? one : several); };
  // The label tables are built in the current language and redone when it changes (tables() runs in onChange).
  var TYPE, TYPES, VERB, VERB_OUTBOUND, DEPENDENTS;
  function tables() {
    TYPE = L(
      { feat: "feature", screen: "screen", component: "component", table: "table", endpoint: "endpoint", svc: "service", ext: "external service", db: "database", queue: "queue", lib: "library", repo: "repo",
        file: "file", test: "test file", contract: "contract", team: "team", decision: "decision",
        hook: "hook", class: "class", method: "method", function: "function", interface: "interface", type: "type", enum: "enum", constant: "constant", model: "model", object: "object" },
      { feat: "funcionalidad", screen: "pantalla", component: "componente", table: "tabla", endpoint: "endpoint", svc: "servicio", ext: "servicio externo", db: "base de datos", queue: "cola", lib: "librería", repo: "repo",
        file: "archivo", test: "archivo de test", contract: "contrato", team: "equipo", decision: "decisión",
        hook: "hook", class: "clase", method: "método", function: "función", interface: "interfaz", type: "tipo", enum: "enum", constant: "constante", model: "modelo", object: "objeto" });
    TYPES = L(
      { feat: "features", screen: "screens", component: "components", table: "tables", endpoint: "endpoints", svc: "services", ext: "external services", db: "databases", queue: "queues", lib: "libraries", repo: "repos",
        file: "files", test: "test files", contract: "contracts", team: "teams", decision: "decisions",
        hook: "hooks", class: "classes", method: "methods", function: "functions", interface: "interfaces", type: "types", enum: "enums", constant: "constants", model: "models", object: "objects" },
      { feat: "funcionalidades", screen: "pantallas", component: "componentes", table: "tablas", endpoint: "endpoints", svc: "servicios", ext: "servicios externos", db: "bases de datos", queue: "colas", lib: "librerías", repo: "repos",
        file: "archivos", test: "archivos de test", contract: "contratos", team: "equipos", decision: "decisiones",
        hook: "hooks", class: "clases", method: "métodos", function: "funciones", interface: "interfaces", type: "tipos", enum: "enums", constant: "constantes", model: "modelos", object: "objetos" });
    VERB = L(
      { handled_by: "is served by", wraps: "is wrapped by", has_code: "holds the code of", uses: "uses", writes_to: "writes to", reads_from: "reads from", calls: "calls", implements: "is implemented by", lives_in: "lives in", publishes_to: "publishes to", consumes_from: "consumes from", depends_on: "depends on", feeds: "receives messages from", navigates_to: "navigates to", belongs_to: "belongs to", decided_by: "decided by", exposes: "exposes", contains: "contains" },
      { handled_by: "se atiende con", wraps: "está envuelto por", has_code: "tiene el código de", uses: "usa", writes_to: "escribe en", reads_from: "lee de", calls: "llama a", implements: "está implementada por", lives_in: "vive en", publishes_to: "publica en", consumes_from: "consume de", depends_on: "depende de", feeds: "recibe mensajes de", navigates_to: "navega a", belongs_to: "pertenece a", decided_by: "decidido por", exposes: "expone", contains: "contiene" });
    VERB_OUTBOUND = L(
      { uses: "uses", writes_to: "writes to", reads_from: "reads from", calls: "calls", implements: "relies on", lives_in: "lives in", publishes_to: "publishes to", consumes_from: "consumes from", depends_on: "depends on", feeds: "receives messages from" },
      { uses: "usa", writes_to: "escribe en", reads_from: "lee de", calls: "llama a", implements: "se apoya en", lives_in: "vive en", publishes_to: "publica en", consumes_from: "consume de", depends_on: "depende de", feeds: "recibe mensajes de" });
    DEPENDENTS = [["0", L("None", "Nadie")], ["1-2", L("1 or 2", "1 o 2")], ["3-9", L("3 to 9", "De 3 a 9")], ["10+", L("10 or more", "10 o más")]];
  }
  tables();
  // Origin and layer with the same names as traceability and Fidelity.
  var ORIGIN_TXT = { curated: ["curated (reviewed by a person)", "curado (revisado por una persona)"], parser: ["read from the code by the parser", "leído del código por el parser"], profile: ["joined by a rule of the project profile", "unido por una regla del perfil del proyecto"], extractor: ["declared by a project extractor", "declarado por un extractor del proyecto"], text: ["read with text patterns", "leído con patrones de texto"], inferred: ["inferred", "inferido"] };
  var LAYER_TXT = { interface: ["Interface", "Interfaz"], entry: ["Entry", "Entrada"], logic: ["Logic", "Lógica"], domain: ["Domain", "Dominio"], data: ["Data", "Datos"], no_layer: ["No layer", "Sin capa"] };
  var ROLE_TXT = { guard: ["guard", "guarda"], validation: ["validation", "validación"], log: ["log", "log"], error_handling: ["error handling", "manejo de errores"], cors: ["CORS", "CORS"], parsing: ["parsing", "parseo"], limit: ["rate limit", "límite"], security: ["security", "seguridad"], cache: ["cache", "caché"], transaction: ["transaction", "transacción"], middleware: ["middleware", "middleware"] };
  var SCOPE_TXT = { global: ["global", "global"], group: ["group", "grupo"], class: ["class", "clase"], path: ["route", "ruta"] };
  var layerTxt = function (c) { var k = LAYER_TXT[c === "otros" || !c ? "no_layer" : c] || LAYER_TXT.no_layer; return L(k[0], k[1]); };
  var pointT = function (t) { return '<span class="dot" style="background:' + color(t) + '"></span>'; };
  var point = function (id) { return pointT(type(id)); };
  var enter = {}, leave = {};
  deps.forEach(function (d) { (enter[d[1]] = enter[d[1]] || []).push(d); (leave[d[0]] = leave[d[0]] || []).push(d); });
  var views = { home: document.getElementById("home"), drafts: document.getElementById("drafts"), changes: document.getElementById("changes"), product: document.getElementById("product"), impact: document.getElementById("impact"), fidelity: document.getElementById("fidelity"), specs: document.getElementById("specs"), unassigned: document.getElementById("unassigned"), architecture: document.getElementById("architecture"), contracts: document.getElementById("contracts"), graph: document.getElementById("app") };

  // ---------- Impacto ----------
  var rootImpact = views.impact, copy = "";
  // All the pieces: every graph node and every symbol of the code index.
  var candidates = D.nodes.concat(SIMS);
  var ORDER_T = ["feat", "screen", "component", "hook", "endpoint", "svc", "class", "method", "function", "model", "table", "db", "queue", "ext", "lib", "interface", "type", "enum", "constant", "object", "repo", "contract", "file", "test"];
  var byOrder = function (a, b) { return (ORDER_T.indexOf(a) + 1 || 99) - (ORDER_T.indexOf(b) + 1 || 99); };
  var upper = function (x) { return x.charAt(0).toUpperCase() + x.slice(1); };
  var titleT = function (t, n) { return (n === 1 ? TYPE[t] : TYPES[t]) || t; };
  var nameBrain = function (v) { return BRAINS[Number(v)] ? BRAINS[Number(v)].name : String(v); };
  var brainIdx = function (id) { var n = byId[id] || (SIM[id] && byId[SIM[id].to]); return n && n.c !== undefined ? n.c : ""; };
  // Fields shared by the cover and the detail: the piece type and the brain.
  var fieldType = function (allItem) {
    return { id: "type", label: L("Piece type", "Tipo de pieza"), all: allItem, own: L("the chosen type", "el tipo elegido"), of: function (x) { return x.t; },
      values: null, labelOf: function (v) { return upper(titleT(v, 2)); }, color: function (v) { return color(v); }, word: function (v) { return L("only ", "solo ") + titleT(v, 2); } };
  };
  var fieldBrain = function () {
    return { id: "brain", label: L("Brain", "Cerebro"), own: L("the chosen brain", "el cerebro elegido"), only: function () { return BRAINS.length > 1; }, of: function (x) { return x.c; },
      labelOf: nameBrain, word: function (v) { return L("brain ", "cerebro ") + nameBrain(v); } };
  };
  // A filter is built with the texts of the current language: on changing it, it is redone and given the previous one's state.
  var redoFilter = function (old, cfg) {
    var fresh = window.filtersBrain.create(cfg), s = old.S(), t = fresh.S();
    Object.keys(s).forEach(function (k) { t[k] = s[k]; });
    return fresh;
  };
  // Each filter only takes what is its own.
  ["click", "change", "input"].forEach(function (e) { rootImpact.addEventListener(e, function (ev) { flStart.handle(ev, e); }); });

  // ---------- Cover: choosing a piece ----------
  // Each piece with how many depend on it directly: the most used on top.
  var PIECES = candidates.map(function (n) {
    var who = {};
    (enter[n.id] || []).forEach(function (d) { who[d[0]] = true; });
    // A symbol: who calls or uses it. A file: who, from another file, calls or uses any of its symbols.
    var own = SIM[n.id] ? [SIM[n.id].i] : simsOfFile[n.id] || [];
    own.forEach(function (i) { (call[i] || []).forEach(function (r) { if (SIM[n.id] || SIMS[r.o].to !== n.id) who[SIMS[r.o].id] = true; }); });
    var k = Object.keys(who).length;
    return { id: n.id, t: n.t, c: brainIdx(n.id), dep: k, segment: k === 0 ? "0" : k <= 2 ? "1-2" : k <= 9 ? "3-9" : "10+", text: [n.id, n.n].concat(n.to || []).join(" ") };
  }).sort(function (a, b) { return b.dep - a.dep || byOrder(a.t, b.t) || (name(a.id) < name(b.id) ? -1 : 1); });
  var PIECE = {};
  PIECES.forEach(function (x) { PIECE[x.id] = x; });
  var VIEW_START = 50;
  var segmentOf = function (v) { for (var i = 0; i < DEPENDENTS.length; i++) if (DEPENDENTS[i][0] === v) return DEPENDENTS[i][1]; return v; };
  var cfgStart = function () {
    return {
      pre: "im", key: "flowbrain.impact", unit: L(["piece", "pieces"], ["pieza", "piezas"]), all: L("all pieces", "todas las piezas"),
      items: function () { return PIECES; },
      groups: [
        { id: "", label: L("All", "Todas") },
        { id: "used", label: L("Something depends on them", "Alguien depende de ellas"), word: L("that something depends on", "de las que algo depende"), es: function (x) { return x.dep > 0; } },
        { id: "loose", label: L("Nothing depends on them", "Nadie depende de ellas"), word: L("that nothing depends on", "de las que nada depende"), es: function (x) { return !x.dep; } }
      ],
      find: { ph: L("Search a piece: feature, table, endpoint, file, class, method…", "Buscar una pieza: funcionalidad, tabla, endpoint, archivo, clase, método…"), text: function (x) { return x.text; } },
      fields: [
        fieldType(L("All", "Todos")), fieldBrain(),
        { id: "depend", label: L("Direct dependents", "Cuántas dependen directo"), all: L("Any number", "Cualquier cantidad"), own: L("the chosen number", "la cantidad elegida"), of: function (x) { return x.segment; },
          values: function () { return DEPENDENTS.map(function (t) { return [t[0], t[1], PIECES.filter(function (x) { return x.segment === t[0]; }).length]; }); },
          labelOf: segmentOf, word: function (v) { return L("direct dependents: ", "dependen ") + segmentOf(v).toLowerCase(); } }
      ],
      panels: [
        { title: L("By piece type", "Por tipo de pieza"), field: "type", max: 40, note: function () { return COD ? "" : L('<p class="fd-none">No code index: classes, methods, functions and hooks are missing. Run <code>flowbrain index</code> and <code>flowbrain compile</code> to see them.</p>', '<p class="fd-none">Sin índice de código: no aparecen clases, métodos, funciones ni hooks. Corré <code>flowbrain index</code> y <code>flowbrain compile</code> para verlos.</p>'); } },
        { title: L("Direct dependents", "Cuántas dependen directo"), field: "depend", order: "fixed" },
        { title: L("By brain", "Por cerebro"), field: "brain" }
      ],
      figures: function () {
        var n = function (t) { return PIECES.filter(function (x) { return x.t === t; }).length; };
        return [[PIECES.length, L("pieces", "piezas")], [n("feat"), L("features", "funcionalidades")], [n("endpoint"), "endpoints"], [n("table"), L("tables", "tablas")], [SIMS.length, L("code symbols", "símbolos de código")], [PIECES.filter(function (x) { return x.dep >= 10; }).length, L("with 10 or more dependents", "con 10 o más dependientes"), "var(--attention)"]];
      },
      onChange: function (all) { SHOWN = {}; if (all) paintImpact(); else repaint("im-list", listStart()); }
    };
  };
  var flStart = window.filtersBrain.create(cfgStart());
  // The pieces to choose from, in folded sections by type: types are never mixed in a list. A code symbol says its file and line.
  // "3 piezas dependen directo" / "3 pieces depend on it directly".
  var dependText = function (k) {
    return k ? L(plural(k, "piece depends", "pieces depend") + " on it directly", plural(k, "pieza depende", "piezas dependen") + " directo") : L("nothing depends on it", "nadie depende");
  };
  // What is open and how far each section is shown, by its key ("il|table", "affects|feat"). undefined: the default one.
  var OPEN = {}, SHOWN = {};
  function sections(pre, xs, row, openAll, first) {
    var byType = {};
    xs.forEach(function (x) { (byType[x.t] = byType[x.t] || []).push(x); });
    return Object.keys(byType).sort(byOrder).map(function (t, i) {
      var k = pre + "|" + t, ys = byType[t], open = OPEN[k] === undefined ? openAll || (first ? first === t : i === 0) : OPEN[k];
      var vis = open ? ys.slice(0, SHOWN[k] || VIEW_START) : [], missing = Math.min(VIEW_START * 4, ys.length - vis.length);
      return '<section class="ty-group flat" data-type="' + t + '"><button type="button" class="ty-btn" data-im="open" data-k="' + esc(k) + '" aria-expanded="' + open + '"><span style="color:' + color(t) + '">' + (open ? "▾ " : "▸ ") + esc(upper(titleT(t, 2))) + "</span><small>" + num(ys.length) + "</small></button>" +
        (open ? '<ul class="ty-list">' + vis.map(row).join("") + "</ul>" + (missing > 0 ? '<p class="fd-more"><button type="button" class="button" data-im="more" data-k="' + esc(k) + '">' + L("Show " + num(missing) + " more", "Mostrar " + num(missing) + " más") + "</button> <small>" + L(num(vis.length) + " of " + num(ys.length), num(vis.length) + " de " + num(ys.length)) + "</small></p>" : "") : "") + "</section>";
    }).join("");
  }
  var CHOSEN = null;
  function listStart() {
    var xs = flStart.filter(), S = flStart.S();
    if (!xs.length) return flStart.empty(PIECES.length);
    var row = function (x) {
      var on = x.id === CHOSEN;
      return '<li' + (on ? ' class="on"' : "") + '><div><a class="nm" href="#/impact/' + encodeURIComponent(x.id) + '"' + (on ? ' aria-current="true"' : "") + ">" + esc(name(x.id)) + "</a>" + (SIM[x.id] ? "<p>" + esc(where(x.id)) + "</p>" : "") + '</div><span class="end">' + dependText(x.dep) + "</span></li>";
    };
    return flStart.result(xs, L(" · most dependents first", " · las que más dependientes tienen, primero")) +
      sections("il", xs, row, !!(S.q && S.q.trim()) || !!S.type, CHOSEN ? type(CHOSEN) : "");
  }
  function startImpact() {
    // It opens with the product piece that most depend on: a table or an endpoint says more than an interface of the code.
    var xs = flStart.filter(), first = xs.filter(function (x) { return !SIM[x.id] && x.t !== "file" && x.t !== "test"; })[0] || xs[0] || PIECES[0];
    CHOSEN = first ? first.id : null;
    paintImpact();
  }
  function paintImpact() {
    rootImpact.innerHTML = "<h1>" + L("Impact of a change", "Impacto de un cambio") + "</h1>" +
      '<p class="subtitle">' + L("Pick a piece and see everything that depends on it, directly or indirectly: to plan a change, review a PR or estimate the risk.", "Elegí una pieza y mirá todo lo que depende de ella, directa o indirectamente: para planificar un cambio, revisar un PR o estimar el riesgo.") + "</p>" +
      flStart.html() + '<div class="im-two"><section class="im-card"><h2>' + L("What are you thinking of changing", "Qué pensás cambiar") + '</h2><div id="im-list">' + listStart() + '</div></section><section class="im-card" id="im-detail">' + (CHOSEN ? detailHtml(CHOSEN, true) : "") + "</section></div>";
  }
  var repaint = function (id, html) { var l = document.getElementById(id); if (l) l.innerHTML = html; };
  rootImpact.addEventListener("keydown", function (ev) {
    if (ev.key !== "Enter" || !ev.target || ev.target.id !== "im-q") return;
    var c = flStart.filter()[0];
    if (c) location.hash = "#/impact/" + encodeURIComponent(c.id);
  });
  // The sections are the same in Impact and in a piece's card, which can be drawn in either container.
  function sectionClick(ev) {
    var b = ev.target && ev.target.closest ? ev.target.closest("[data-im]") : null, k = b && b.getAttribute("data-k");
    if (!b) return;
    var act = b.getAttribute("data-im");
    if (act === "big") { if (window.shellBrain) window.shellBrain.big(k, b.getAttribute("data-name")); return; }
    if (act === "copy" || act === "plan") { copyImpact(b, act); return; }
    if (act === "open") OPEN[k] = b.getAttribute("aria-expanded") !== "true";
    if (act === "more") SHOWN[k] = (SHOWN[k] || VIEW_START) + VIEW_START * 4;
    if (/^il\|/.test(k)) repaint("im-list", listStart()); else repaint("imd-list", listDetail());
    // The focus goes back to the same section.
    document.querySelectorAll('[data-im="open"]').forEach(function (x) { if (x.getAttribute("data-k") === k) x.focus({ preventScroll: true }); });
  }
  [rootImpact, views.product].forEach(function (r) {
    if (!r) return;
    r.addEventListener("click", sectionClick);
    ["click", "change", "input"].forEach(function (e) { r.addEventListener(e, function (ev) { flDet.handle(ev, e); }); });
  });

  /**
   * The other direction of impact: what a piece depends on (what, if it changes, affects it). From a
   * feature: its screens and service, what they call, the tables they touch and the features it uses.
   * As in impact, "implements" is only followed from the origin, and a reached service is not expanded: it would be
   * everything that service touches. The verbs of that direction are in VERB_OUT (tables()).
   */
  /** The impact of a symbol or a file (dec. 283): viewerImpact, over the core's codeImpact, like the MCP. */
  function impactOfCode(id) { return viewerImpact(id, IXV, { nodes: D.nodes, cards: cards, deps: deps, byId: byId }); }
  /** What a symbol or a file depends on: what it calls and what it uses, by depth (uncapped, as in the graph). */
  function dependsOfCode(id) {
    var origin = SIM[id] ? [SIM[id].i] : simsOfFile[id] || [];
    // From a generic executor it only descends to what the caller passed it (descendByCall, dec. 259).
    var kind = function (sid) { var h = sid.indexOf("#"), p = sid.lastIndexOf("."); return p > h && h > 0 ? sid.slice(sid.indexOf(":") + 1, p) : null; };
    var seen = {}, levels = [], front = origin.map(function (i) { return { i: i, g: null }; }), expanded = {};
    seen[id] = true;
    origin.forEach(function (i) { seen[SIMS[i].id] = true; expanded[i + "|"] = true; });
    while (front.length) {
      var level = [], sig = [];
      front.forEach(function (f) {
        var i = f.i;
        (callsOf[i] || []).forEach(function (r) {
          var b = descendByCall(f.g, r.x || {}, kind(SIMS[r.o].id));
          if (!b.follows) return;
          var o = SIMS[r.o], e = r.o + "|" + (b.links ? JSON.stringify(b.links) : "");
          if (!seen[o.id]) { seen[o.id] = true; level.push({ id: o.id, via: SIMS[i].id, verb: r.v }); }
          if (!expanded[e]) { expanded[e] = true; sig.push({ i: r.o, g: b.links }); }
        });
      });
      if (!level.length) break;
      levels.push(level);
      front = sig;
    }
    return levels;
  }
  function withLevel(levels) {
    var info = {};
    // Depth: how many hops from the piece each one is, the shortest path (dec. 281).
    levels.forEach(function (nv, i) { nv.forEach(function (x) { x.level = i + 1; info[x.id] = x; }); });
    return { all: [].concat.apply([], levels), info: info };
  }

  // ---------- Detail: what a piece affects or depends on, with its filter ----------
  // DET: { id, items: [{ id, t, c, level, because, dir }] }: the two directions, "affects" (what can break) and "depends" (what it needs).
  var DET = { id: "", items: [] };
  var levelOf = function (v) { return v === "1" ? L("Direct", "Directo") : L("Depth ", "Profundidad ") + v; };
  var cfgDet = function () {
    return {
      pre: "imd", unit: L(["piece", "pieces", "f"], ["pieza", "piezas", "f"]), all: L("everything reached", "todo lo alcanzado"),
      items: function () { return DET.items; },
      groups: [
        { id: "", label: L("All", "Todo") },
        { id: "directo", label: L("Direct", "Directo"), word: L("direct", "directo"), es: function (x) { return x.level === 1; } },
        { id: "indirecto", label: L("Indirect", "Indirecto"), word: L("indirect", "indirecto"), es: function (x) { return x.level > 1; } }
      ],
      find: { ph: L("Search what is reached: name, id or why…", "Buscar en lo alcanzado: nombre, id o por qué…"), text: function (x) { return name(x.id) + " " + x.id + " " + x.because; } },
      fields: [
        fieldType(L("All", "Todos")), fieldBrain(),
        { id: "level", label: L("Depth", "Profundidad"), own: L("the chosen depth", "la profundidad elegida"), of: function (x) { return String(x.level); },
          values: function () { var n = {}; DET.items.forEach(function (x) { n[x.level] = (n[x.level] || 0) + 1; }); return Object.keys(n).sort(function (a, b) { return a - b; }).map(function (v) { return [v, levelOf(v), n[v]]; }); },
          labelOf: levelOf, word: function (v) { return levelOf(v).toLowerCase(); } }
      ],
      panels: [
        { title: L("By piece type", "Por tipo de pieza"), field: "type" },
        { title: L("By depth", "Por profundidad"), field: "level", order: "fixed" },
        { title: L("By brain", "Por cerebro"), field: "brain" }
      ],
      onChange: function (all) { SHOWN = {}; repaint("imd-list", listDetail()); if (all) repaint("imd-filter", flDet.html()); }
    };
  };
  var flDet = window.filtersBrain.create(cfgDet());
  // On changing language: the label tables and the two filters, with their state; the router repaints afterwards.
  // DET is emptied so each piece's why is written again in the new language.
  if (window.brainI18n) window.brainI18n.onChange(function () {
    tables();
    flStart = redoFilter(flStart, cfgStart());
    flDet = redoFilter(flDet, cfgDet());
    DET = { id: "", items: [] };
  });
  var byLevel = function (a, b) { return a.level - b.level || (name(a.id) < name(b.id) ? -1 : 1); };
  var hops = function (n) { return n > 1 ? L(n + " steps away", "a " + n + " pasos") : L("direct", "directo"); };
  function listDetail() {
    var xs = flDet.filter(), none = DET.none, filtering = flDet.active().length > 0;
    var row = function (x) {
      return '<li><div><a class="nm" href="#/impact/' + encodeURIComponent(x.id) + '">' + esc(nameIn(x.id)) + "</a><p>" + esc(x.because) + (SIM[x.id] ? " · <code>" + esc(where(x.id)) + "</code>" : "") + '</p></div><span class="end">' + hops(x.level) + '<br><a href="' + linkCard(x.id) + '">' + L("Card", "Ficha") + "</a></span></li>";
    };
    var side = function (dir, title) {
      var of = DET.items.filter(function (x) { return x.dir === dir; }), ys = xs.filter(function (x) { return x.dir === dir; }).sort(byLevel);
      return '<div class="im-side" id="im-' + dir + '"><h3>' + title + " <small>" + (ys.length !== of.length ? L(num(ys.length) + " of " + num(of.length), num(ys.length) + " de " + num(of.length)) : num(of.length)) + "</small></h3>" +
        (!of.length ? "<p>" + none[dir] + "</p>" : !ys.length ? flDet.empty(of.length) : sections(dir, ys, row, filtering, "")) + "</div>";
    };
    return side("affects", L("Can break", "Se puede romper")) + side("depends", L("Needs in order to work", "Necesita para funcionar"));
  }
  // To the clipboard: the list of what is seen, with each piece's why, or that same list as a request for the agent to plan the
  // change. What goes to the model is in English.
  function copyImpact(b, act) {
    var plan = act === "plan", T = function (en, es) { return plan ? en : L(en, es); };
    var xs = (plan ? DET.items : flDet.filter()).filter(function (x) { return x.dir === "affects"; }).sort(byLevel);
    var feats = xs.filter(function (x) { return byCard[x.id]; }), technical = xs.filter(function (x) { return !byCard[x.id]; });
    var flat = function (x) { return "- " + name(x.id) + " (" + (plan ? x.t + ", " + x.id : TYPE[x.t] || x.t) + (SIM[x.id] && !plan ? ", " + where(x.id) : "") + ", " + (x.level > 1 ? T("depth ", "profundidad ") + x.level : T("direct", "directo")) + ")" + (plan ? "" : ": " + x.because); };
    var lists = (feats.length ? T("Features:\n", "Funcionalidades:\n") + feats.map(flat).join("\n") + "\n\n" : "") + (technical.length ? T("Technical pieces:\n", "Piezas técnicas:\n") + technical.map(flat).join("\n") + "\n" : "");
    copy = plan
      ? "Plan a change to " + (DET.name ? "the use case " + DET.name : name(DET.id)) + " (" + DET.id + ") without breaking what depends on it. Do not edit any code yet: write the plan, in order, with what to change in each piece, how to verify it and which tests to run or write. Use FlowBrain's impact, walk and specs tools to check each piece before naming it.\n\n" + (xs.length ? "What depends on it, according to FlowBrain:\n\n" + lists : "FlowBrain knows nothing that depends on it: say how you would confirm it.\n")
      : L("Impact of changing ", "Impacto de cambiar ") + (DET.name || name(DET.id)) + " (" + DET.id + ")" + (flDet.active().length ? " — " + flDet.active().join(", ") : "") + "\n\n" + lists;
    var was = b.textContent, say = function (t) { b.textContent = t; setTimeout(function () { b.textContent = was; }, 1800); };
    if (navigator.clipboard) navigator.clipboard.writeText(copy).then(function () { say(plan ? L("Copied: paste it to your agent", "Copiado: pegáselo a tu agente") : L("Copied", "Copiado")); }, function () { say(L("Could not copy", "No se pudo copiar")); });
    else say(L("Could not copy", "No se pudo copiar"));
  }
  // True if Impact was already in view: only the list and the result change, and the page stays where it was.
  function showImpact(id) {
    var there = !!document.getElementById("im-detail");
    if (!id || (!byId[id] && !SIM[id])) { startImpact(); return false; }
    CHOSEN = id;
    if (OPEN["il|" + type(id)] === false) delete OPEN["il|" + type(id)];
    if (!there) { paintImpact(); return false; }
    repaint("im-list", listStart()); repaint("im-detail", detailHtml(id, true));
    return true;
  }
  /** What can break and what it needs, in sections by type. whole: with the title and the buttons (in Impact; a card has its own). */
  // group: several pieces seen as one (a use case): { name, ids }. What is reached from more than one keeps the shortest path.
  function reachOf(ids) {
    var own = {}, out = { affects: {}, depends: {} };
    ids.forEach(function (id) { own[id] = true; });
    ids.forEach(function (id) {
      if (!SIM[id] && !byId[id]) return;
      DET = { id: "", items: [] };
      detailHtml(id, false);
      DET.items.forEach(function (x) { if (own[x.id]) return; var at = out[x.dir]; if (!at[x.id] || at[x.id].level > x.level) at[x.id] = x; });
    });
    return ["affects", "depends"].reduce(function (a, d) { return a.concat(Object.keys(out[d]).map(function (k) { return out[d][k]; })); }, []);
  }
  function detailHtml(id, whole, group) {
    if (group) {
      if (DET.id !== id) { var reached = reachOf(group.ids); DET = { id: id, name: group.name, items: reached }; }
      DET.none = { affects: L("Nothing known depends on the code of this use case.", "Nada conocido depende del código de este caso de uso."), depends: L("Its code does not call or use other indexed code.", "Su código no llama ni usa otro código indexado.") };
      return reachedHtml(DET.items.filter(function (x) { return x.dir === "affects"; }), "", "");
    }
    brainCurrent = brainOf(id);
    var code = SIM[id] || simsOfFile[id];
    var imp = withLevel(code ? impactOfCode(id) : impact(deps, id)), dep = withLevel(code ? dependsOfCode(id) : dependsOn(deps, id, type));
    // Affected: "reads Club, which …" (from the piece backward). Dependencies: "relies on /x, which calls …" (from the piece forward).
    var because = function (x) {
      var parts = [];
      for (var c = x; c; c = imp.info[c.via]) parts.push((VERB[c.verb] || c.verb) + " " + nameIn(c.via));
      return parts.join(L(", which ", ", que "));
    };
    var pathItem = function (x) {
      var steps = [];
      for (var c = x; c; c = dep.info[c.via]) steps.unshift(c);
      return steps.map(function (c, i) { return (i === 0 ? name(id) + " " : L("which ", "que ")) + (VERB_OUTBOUND[c.verb] || c.verb) + " " + nameIn(c.id); }).join(", ");
    };
    var allItem = imp.all;
    if (DET.id !== id) {
      var items = function (xs, dir, explain) { return xs.map(function (x) { return { id: x.id, t: type(x.id), c: brainIdx(x.id), level: x.level, because: explain(x), dir: dir }; }); };
      DET = { id: id, items: items(allItem, "affects", because).concat(items(dep.all, "depends", pathItem)) };
      Object.keys(OPEN).concat(Object.keys(SHOWN)).forEach(function (k) { if (!/^il\|/.test(k)) { delete OPEN[k]; delete SHOWN[k]; } });
    }
    var n = byId[id] || { n: SIM[id].n, t: SIM[id].t };
    // Why there is nothing: in the graph, in the indexed code, or because there is no code index.
    var nn = esc(n.n);
    var byThatNothing = SIM[id] ? L("Nothing calls or uses " + nn + " in the indexed code: the framework may invoke it (a listener, a subscriber, a handler registered by decorator or by name), it may be called by a name built at runtime or from outside the indexed repos, or it may not be used.", "Nada llama ni usa " + nn + " en el código indexado: puede invocarlo el framework (un listener, un subscriber, un handler registrado por decorador o por nombre), llamarse con un nombre armado en tiempo de ejecución o desde fuera de los repos indexados, o no usarse.")
      : (n.t === "file" || n.t === "test") && !code ? L("Nothing depends on " + nn + " in the graph. ", "Nada depende de " + nn + " en el grafo. ") + (COD ? L("The code index found no classes, functions or other symbols in it.", "El índice de código no le encontró clases, funciones ni otros símbolos.") : L("Without a code index there is no way to know who uses its code: run <code>flowbrain index</code> and <code>flowbrain compile</code>.", "Sin índice de código no se sabe quién usa su código: corré <code>flowbrain index</code> y <code>flowbrain compile</code>."))
      : code ? L("Nothing calls or uses the code of " + nn + " from another file, no endpoint is served by it and no feature holds it.", "Nada llama ni usa el código de " + nn + " desde otro archivo, ni lo atiende un endpoint o lo tiene una funcionalidad.")
      : L("Nothing depends on " + nn + " in the graph: changing it breaks no other known features or services.", "Nada depende de " + nn + " en el grafo: cambiarla no rompe otras funcionalidades ni servicios conocidos.");
    DET.none = {
      affects: byThatNothing,
      depends: nn + (code ? L(" does not call or use other indexed code.", " no llama ni usa otro código indexado.") : L(" does not depend on other pieces in the graph.", " no depende de otras piezas en el grafo."))
    };
    var head = !whole ? "" : "<h2>" + L("If you change ", "Si cambiás ") + nn + '</h2><p class="im-what">' + pointT(n.t) + " " + esc(upper(TYPE[n.t] || n.t)) + " · <code>" + esc(SIM[id] ? where(id) : id) + "</code></p>";
    var traced = byId[id] ? id : "";
    var links = whole ? (traced ? '<a class="button" href="#/trace/' + encodeURIComponent(id) + '">' + L("See the trace", "Ver el recorrido") + '</a><a class="button" href="#/graph/' + encodeURIComponent(id) + '">' + L("3D map", "Mapa 3D") + "</a>" : "") +
      ('<a class="button" href="' + (SIM[id] ? "#/n/" + encodeURIComponent(SIM[id].to) : linkCard(id)) + '">' + (SIM[id] ? L("Open its file", "Abrir su archivo") : L("Open its card", "Abrir su ficha")) + "</a>" + (SIM[id] ? '<a class="button" href="#/impact/' + encodeURIComponent(SIM[id].to) + '">' + L("File impact", "Impacto del archivo") + "</a>" : "")) : "";
    return reachedHtml(allItem, head, links);
  }
  function reachedHtml(allItem, head, links) {
    var count = function (t) { return allItem.filter(function (x) { return type(x.id) === t; }).length; };
    var named = ["feat", "screen", "endpoint"].filter(count).map(function (t) { return num(count(t)) + " " + titleT(t, count(t)); });
    var sum = allItem.length
      ? "<p>" + L(plural(allItem.length, "piece", "pieces") + " can break", (allItem.length === 1 ? "Se puede romper " : "Se pueden romper ") + num(allItem.length) + (allItem.length === 1 ? " pieza" : " piezas")) + (named.length ? L(", among them ", ": entre ellas ") + named.join(", ") : "") + ".</p>"
      : "<p>" + L("Nothing known depends on it.", "Nadie conocido depende de ella.") + "</p>";
    var buttons = '<div class="im-btns"><button type="button" class="button on" data-im="plan">' + L("Copy the request for a plan", "Copiar el pedido de un plan") + "</button>" +
      links +
      (allItem.length ? '<button type="button" class="button" data-im="copy">' + L("Copy as list", "Copiar como lista") + "</button>" : "") + "</div>";
    return head + sum + buttons + (DET.items.length > 8 ? '<details class="im-filter"' + (flDet.active().length ? " open" : "") + "><summary>" + L("Filter these results", "Filtrar estos resultados") + '</summary><div id="imd-filter">' + flDet.html() + "</div></details>" : "") + '<div id="imd-list">' + listDetail() + "</div>";
  }

  // ---------- Technical card: what a piece is, its data and what it connects to ----------
  var linkCard = function (id) { return SIM[id] ? "#/n/" + encodeURIComponent(SIM[id].to) : byId[id] && byId[id].t === "screen" ? "#/p/" + encodeURIComponent(id) : byCard[id] ? "#/f/" + encodeURIComponent(id) : "#/n/" + encodeURIComponent(id); };
  // With several brains, a piece of another brain carries its name: two features can have the same name.
  var brainCurrent = null;
  var brainOf = function (id) { return BRAINS.length > 1 && id.indexOf("/") > 0 ? id.slice(0, id.indexOf("/")) : null; };
  var nameIn = function (id) { var c = brainOf(id); return name(id) + (c && brainCurrent && c !== brainCurrent ? " (" + c + ")" : ""); };
  var bound = function (id) { return '<a href="' + linkCard(id) + '">' + point(id) + " " + esc(nameIn(id)) + "</a>"; };
  var ev = function (x) { return x ? "<code>" + esc(x) + "</code>" : ""; };
  var row = function (k, v) { return v ? "<tr><th>" + esc(k) + "</th><td>" + v + "</td></tr>" : ""; };
  var tableKv = function (rows) { rows = rows.join(""); return rows ? '<table class="kv">' + rows + "</table>" : ""; };
  var section = function (title, html) { return html ? "<section><h2>" + title + "</h2>" + html + "</section>" : ""; };
  // All the known steps (endpoint walks and screen traces), for used columns and walks.
  var stepsOf = function (f) { return [].concat.apply([], (f.walks || []).map(function (r) { return r.steps || []; }).concat((f.screens || []).map(function (p) { return (p.walk && p.walk.steps) || []; }))); };
  function columnsUsed(id) {
    var cols = {};
    cards.forEach(function (f) {
      stepsOf(f).forEach(function (p) {
        (p.touches || []).forEach(function (t) {
          if (t.to !== id || !t.columns) return;
          t.columns.forEach(function (c) { var x = cols[c] = cols[c] || { reads: {}, writes: {} }; (t.verb === "writes_to" ? x.writes : x.reads)[p.evidence] = true; });
        });
      });
    });
    return Object.keys(cols).sort().map(function (c) { return { c: c, reads: Object.keys(cols[c].reads).length, writes: Object.keys(cols[c].writes).length }; });
  }
  function walkOf(id) {
    for (var i = 0; i < cards.length; i++) for (var j = 0; j < (cards[i].walks || []).length; j++) if (cards[i].walks[j].endpoint === id) return cards[i].walks[j];
    return null;
  }
  function relations(id) {
    var leave = {}, enter = {};
    D.edges.forEach(function (e) {
      var other, group;
      if (e.s === id) { other = e.h; group = leave; }
      else if (e.h === id || e.p === id) { other = e.s; group = enter; }
      else return;
      if (type(other) === "file" || type(other) === "test" || other === id) return;
      var g = group[e.v] = group[e.v] || {};
      (g[other] = g[other] || []).push(e.ev);
    });
    var list = function (byVerb, title) {
      return Object.keys(byVerb).sort().map(function (v) {
        var others = Object.keys(byVerb[v]).sort(function (a, b) { return name(a) < name(b) ? -1 : 1; });
        return '<section class="group-impact"><h2>' + title(v) + ' <small class="count">' + others.length + "</small></h2>" +
          (others.length > 8 ? '<input type="search" class="find-group" placeholder="' + L("Search", "Buscar") + '" autocomplete="off">' : "") +
          others.map(type).filter(function (t, i, a) { return a.indexOf(t) === i; }).sort(byOrder).map(function (t, i, ts) { return '<div class="im-kind">' + (ts.length > 1 ? "<h3>" + pointT(t) + " " + esc(upper(titleT(t, 2))) + " <small>" + others.filter(function (o) { return type(o) === t; }).length + "</small></h3>" : "") + '<ul class="list">' + others.filter(function (o) { return type(o) === t; }).map(function (o) {
            var evs = byVerb[v][o].filter(Boolean);
            return '<li data-text="' + esc((name(o) + " " + o).toLowerCase()) + '">' + bound(o) + " <small>· " + esc(TYPE[type(o)] || type(o)) + (evs.length > 1 ? " · " + L(evs.length + " places", evs.length + " lugares") : "") + "</small>" + (evs[0] ? "<br><small>" + ev(evs[0]) + "</small>" : "") + "</li>";
          }).join("") + "</ul></div>"; }).join("") + '<p class="empty" hidden>' + L("Nothing matches.", "Nada coincide.") + "</p></section>";
      }).join("");
    };
    var VERB_OUT = L(
      { uses: "Uses", writes_to: "Writes to", reads_from: "Reads", calls: "Calls", implements: "Implements", lives_in: "Lives in", publishes_to: "Publishes to", consumes_from: "Consumes from", depends_on: "Depends on", exposes: "Exposes", navigates_to: "Navigates to", contains: "Contains" },
      { uses: "Usa", writes_to: "Escribe en", reads_from: "Lee", calls: "Llama a", implements: "Implementa", lives_in: "Vive en", publishes_to: "Publica en", consumes_from: "Consume de", depends_on: "Depende de", exposes: "Expone", navigates_to: "Navega a", contains: "Contiene" });
    var VERB_IN = L(
      { uses: "Used by", writes_to: "Written to by", reads_from: "Read by", calls: "Called by", implements: "Implemented by", lives_in: "Live here", publishes_to: "Publish here", consumes_from: "Consume from here", depends_on: "Depended on by", exposes: "Exposed by", navigates_to: "Reached from", contains: "Is inside" },
      { uses: "La usan", writes_to: "Escriben en ella", reads_from: "La leen", calls: "La llaman", implements: "La implementan", lives_in: "Viven acá", publishes_to: "Publican acá", consumes_from: "Consumen de acá", depends_on: "Dependen de ella", exposes: "La expone", navigates_to: "Llegan desde", contains: "Está dentro de" });
    var upper = function (x) { return x.charAt(0).toUpperCase() + x.slice(1); };
    return list(leave, function (v) { return VERB_OUT[v] || upper(v.replace(/_/g, " ")); }) + list(enter, function (v) { return VERB_IN[v] || upper(v.replace(/_/g, " ")) + L(" (incoming)", " (entrantes)"); });
  }
  /** The tabs of a piece's card: the same in a feature, a screen and a technical piece. Each goes in the address (?tab=). */
  function pieceTabs(base, on, list) {
    return '<nav class="tabs pc-tabs">' + list.filter(Boolean).map(function (t) { return '<a class="tab' + (on === t[0] ? " on" : "") + '"' + (on === t[0] ? ' aria-current="page"' : "") + ' href="' + base + (t[0] === "summary" ? "" : "?tab=" + t[0]) + '">' + t[1] + (t[2] === undefined ? "" : " <b>" + t[2] + "</b>") + "</a>"; }).join("") + "</nav>";
  }
  var traceBox = function (id, title) {
    return '<div class="im-btns pc-bar"><p>' + L("Everything the piece goes through, from the screen to the data. Hover one to see where it comes in and how far it goes.", "Todo lo que recorre la pieza, de la pantalla a los datos. Pasá el mouse por una para ver por dónde entra y hasta dónde llega.") + '</p><button type="button" class="button" data-im="big" data-k="' + esc(id) + '" data-name="' + esc(title || "") + '">' + L("Full size", "Ver en grande") + '</button>' + (byId[id] ? '<a class="button" href="#/graph/' + encodeURIComponent(id) + '">' + L("3D map", "Mapa 3D") + "</a>" : "") + '</div><div class="solo-box" id="pc-trace"></div>';
  };
  // Once the card is on the page: the map moves into its box.
  function drawTrace(id, marks, markText) {
    var box = document.getElementById("pc-trace");
    if (box && !V.embed(box, { mode: "solo", id: id, marks: marks, markText: markText })) { box.className = "notice"; box.textContent = L("This piece has no trace to draw: nothing in the graph connects with it.", "Esta pieza no tiene un recorrido para dibujar: nada del grafo se conecta con ella."); }
  }
  window.pieceBrain = { tabs: pieceTabs, trace: traceBox, draw: drawTrace, impactOf: function (id, title, ids) { return '<div class="im-card">' + detailHtml(id, false, { name: title, ids: ids }) + "</div>"; }, impact: function (id) { brainCurrent = brainOf(id); return '<div class="im-card">' + detailHtml(id, false) + "</div>"; } };
  function showCard(id, tab) {
    var n = byId[id];
    brainCurrent = brainOf(id);
    if (!n) { rootImpact.innerHTML = crumbs([[L("Impact", "Impacto"), "#/impact"], [id]]) + "<h1>" + L("That piece does not exist", "No existe esa pieza") + '</h1><p class="empty"><code>' + esc(id) + "</code></p>"; return; }
    var at = n.at || {}, t = n.t, parts = [];
    var brain = BRAINS.length > 1 && n.c !== undefined ? BRAINS[n.c].name : null;
    var draft = /^(Borrador|Draft):/.test(n.r || ""), summary = n.r && !draft ? n.r : null;
    parts.push(tableKv([
      row(L("Type", "Tipo"), esc(TYPE[t] || t)),
      row("Id", ev(id)),
      brain ? row(L("Brain", "Cerebro"), esc(brain)) : "",
      n.to && n.to.length ? row(L("Also called", "También se llama"), esc(n.to.join(", "))) : "",
      row(L("Source", "Origen"), draft && n.o === "curated" ? L("draft page, not reviewed yet", "página en borrador, todavía sin revisar") : esc(ORIGIN_TXT[n.o] ? L(ORIGIN_TXT[n.o][0], ORIGIN_TXT[n.o][1]) : n.o || "")),
      n.e && n.e !== "active" ? row(L("Status", "Estado"), esc(n.e)) : "",
      n.p ? row(L("Page", "Página"), ev(n.p)) : "",
    ]));
    if (t === "endpoint") {
      parts.push(section(L("Contract", "Contrato"), tableKv([
        row(L("Method", "Método"), esc(at.method || "")), row(L("Route", "Ruta"), ev(at.path)), row(L("Defined in", "Definido en"), ev(at.evidence)),
        row(L("In the catalog", "En el catálogo"), '<a href="#/contracts/' + encodeURIComponent(id) + '">' + L("with who calls it and its code", "con quién lo llama y su código") + "</a>"),
      ])));
      if (window.schemaBrain) parts.push(section(L("Input and output", "Entrada y salida"), window.schemaBrain.html(id)));
      var r = walkOf(id);
      if (r && r.steps.length) parts.push(section(L("What it runs", "Qué ejecuta"), '<ul class="list steps">' + r.steps.map(function (p) {
        var touches = (p.touches || []).map(function (x) { return esc(VERB[x.verb] || x.verb) + " " + (byId[x.to] ? bound(x.to) : esc(x.to)) + (x.columns && x.columns.length ? " <small>(" + esc(x.columns.join(", ")) + ")</small>" : ""); }).join(" · ");
        return '<li style="padding-left:' + (p.level * 16) + 'px"><code>' + esc(p.symbol) + "</code> <small>· " + esc(layerTxt(p.layer)) + "</small>" + (p.onlyOnFailure ? ' <span class="chip chip-failure" title="' + esc(L("It runs only if something fails before it (error path); what it touches still counts.", "Corre solo si algo falla antes (camino de error); lo que toca igual cuenta.")) + '">⚠ ' + L("only if it fails", "solo si falla") + "</span>" : "") + (touches ? "<br>" + touches : "") + (p.answers ? "<br>↩ " + esc(window.brainI18n.answers(p)) : "") + "<br><small>" + ev(p.evidence) + "</small></li>";
      }).join("") + "</ul>" + (r.truncated ? '<p class="empty">' + L("The flow was cut for size: the full walk is in the 3D map (Show full traceability) or with flowbrain flow.", "El recorrido se cortó por tamaño: el completo está en el mapa 3D (Mostrar trazabilidad completa) o con flowbrain flow.") + "</p>" : "")));
      // The wrapper (middleware, guards, validation…), in order: the same as the traceability card.
      var env = at.wraps || [];
      parts.push(section(L("Wrapping", "Envoltura"), env.length ? '<ol class="list">' + env.map(function (w) { return "<li><code>" + esc(w.name) + "</code> <small>· " + esc(ROLE_TXT[w.role] ? L(ROLE_TXT[w.role][0], ROLE_TXT[w.role][1]) : w.role || "") + (w.scope ? " · " + esc(SCOPE_TXT[w.scope] ? L(SCOPE_TXT[w.scope][0], SCOPE_TXT[w.scope][1]) : w.scope) : "") + (w.origin === "profile" ? " · " + L("from the profile", "del perfil") : "") + "</small>" + (w.evidence ? "<br><small>" + ev(w.evidence) + "</small>" : "") + "</li>"; }).join("") + "</ol>"
        : '<p class="empty">' + L("None recorded: either nothing runs before its handler, or the index doesn't recognize how this framework registers middleware (Fidelity says it for its file).", "Ninguna registrada: o no corre nada antes de su handler, o el índice no reconoce cómo registra el middleware este framework (lo dice Fidelidad de su archivo).") + "</p>"));
    } else if (t === "table") {
      var cols = at.columns || [];
      parts.push(section(L("Schema columns", "Columnas del esquema"), cols.length
        ? '<table class="data"><tr><th>' + L("Column", "Columna") + "</th><th>" + L("Type", "Tipo") + "</th><th></th></tr>" + cols.map(function (c) { return "<tr><td><code>" + esc(c.name) + "</code></td><td>" + esc(c.type) + "</td><td><small>" + (c.pk ? L("primary key", "clave primaria") : "") + (c.nullable ? (c.pk ? " · " : "") + L("nullable", "admite nulo") : "") + "</small></td></tr>"; }).join("") + "</table>" + (at.schema ? "<p><small>" + L("Defined in ", "Definido en ") + ev(at.schema) + "</small></p>" : "")
        : '<p class="empty">' + L("The table definition was not found (migration, entity or schema).", "No se encontró la definición de la tabla (migración, entidad o esquema).") + "</p>"));
      var used = columnsUsed(id);
      if (used.length) parts.push(section(L("Columns used by the code", "Columnas que usa el código"), "<p><small>" + L("Read from the table accesses in the known flows; counts distinct places in the code.", "Leídas de los accesos a la tabla en los recorridos conocidos; cuenta lugares distintos del código.") + '</small></p><table class="data"><tr><th>' + L("Column", "Columna") + "</th><th>" + L("Reads", "Lee") + "</th><th>" + L("Writes", "Escribe") + "</th></tr>" + used.map(function (u) { return "<tr><td><code>" + esc(u.c) + "</code></td><td>" + (u.reads || "") + "</td><td>" + (u.writes || "") + "</td></tr>"; }).join("") + "</table>"));
    } else if (t === "screen") {
      var pa = (D.screens || []).filter(function (x) { return x.id === id; })[0] || {};
      parts.push(section(L("Screen", "Pantalla"), tableKv([
        row(L("Route", "Ruta"), ev(pa.path)), row(L("Components", "Componentes"), (pa.components || []).map(ev).join("<br>")), row(L("Defined in", "Definida en"), ev(pa.evidence)),
        row(L("Navigation", "Navegación"), '<a href="#/p/' + encodeURIComponent(id) + '">' + L("where it is reached from, where it leads and the trace down to the table", "de dónde se llega, a dónde lleva y la traza hasta la tabla") + "</a>"),
      ])));
    } else if (t === "svc") {
      var pe = at.entry_points || [], infra = at.infra || [];
      if (pe.length) parts.push(section(L("Entry points", "Puntos de entrada"), '<ul class="list">' + pe.map(function (x) { return "<li>" + (typeof x === "string" ? ev(x) : esc(JSON.stringify(x))) + "</li>"; }).join("") + "</ul>"));
      if (infra.length) parts.push(section(L("Infrastructure", "Infraestructura"), '<ul class="list">' + infra.map(function (x) { return "<li><b>" + esc(x.class || "") + "</b> " + esc(x.name || "") + (x.detail && x.detail.length ? "<br><small>" + x.detail.map(esc).join("<br>") + "</small>" : "") + (x.handler ? "<br><small>" + L("serves ", "atiende ") + esc(x.handler.symbol) + " · " + ev(x.handler.evidence) + "</small>" : "") + (x.endpoints && x.endpoints.length ? "<br><small>" + L("reaches ", "llega a ") + (x.endpointsTotal || x.endpoints.length) + " endpoints: " + x.endpoints.map(esc).join(", ") + (x.endpointsTotal ? "…" : "") + "</small>" : "") + "<br><small>" + ev(x.evidence) + "</small></li>"; }).join("") + "</ul>"));
    } else {
      var keys = Object.keys(at);
      if (keys.length) parts.push(section(L("Data", "Datos"), tableKv(keys.map(function (k) { var v = at[k]; return row(k, typeof v === "string" ? esc(v) : "<pre>" + esc(JSON.stringify(v, null, 2)) + "</pre>"); }))));
    }
    // A file: its symbols, each with its impact.
    if (simsOfFile[id]) parts.push(section(L("Symbols", "Símbolos"), '<ul class="list">' + simsOfFile[id].map(function (i) {
      var x = SIMS[i], k = (call[i] || []).length;
      return '<li><a href="#/impact/' + encodeURIComponent(x.id) + '">' + pointT(x.t) + " " + esc(x.n) + "</a> <small>· " + esc(TYPE[x.t] || x.t) + L(" · line ", " · línea ") + x.l + " · " + (k ? L(plural(k, "place calls or uses it", "places call or use it"), plural(k, "lugar lo llama o lo usa", "lugares lo llaman o lo usan")) : L("nobody calls or uses it", "nadie lo llama ni lo usa")) + "</small></li>";
    }).join("") + "</ul>"));
    var rel = relations(id), rules = window.piecesBrain ? window.piecesBrain.rules(id) : [];
    var code = simsOfFile[id] ? parts.pop() : "", on = /^(code|tests|trace|impact)$/.test(tab || "") && !(tab === "code" && !code) && !(tab === "tests" && !rules.length) ? tab : "summary";
    var body = on === "code" ? '<div class="card-technical">' + code + "</div>" : on === "tests" ? rulesHtml(rules) : on === "trace" ? traceBox(id) : on === "impact" ? window.pieceBrain.impact(id) : null;
    rootImpact.innerHTML = crumbs([[L("Features", "Funcionalidades"), "#/features"], [n.n]]) +
      '<h1>' + pointT(t) + " " + esc(n.n) + "</h1>" +
      '<p class="subtitle">' + esc(TYPE[t] || t) + (byCard[id] ? ' · <a href="#/f/' + encodeURIComponent(id) + '">' + L("product card", "ficha de producto") + "</a>" : "") + ' · <a href="#/impact/' + encodeURIComponent(id) + '">' + L("impact", "impacto") + '</a> · <a href="#/graph/' + encodeURIComponent(id) + '">' + L("3D map", "mapa 3D") + "</a></p>" +
      (summary ? '<p class="summary">' + esc(summary) + "</p>" : "") +
      pieceTabs("#/n/" + encodeURIComponent(id), on, [["summary", L("Summary", "Resumen")], code ? ["code", L("Code", "Código"), num(simsOfFile[id].length)] : null, rules.length ? ["tests", L("Tests", "Pruebas"), num(rules.length)] : null, ["trace", L("Trace", "Recorrido")], ["impact", L("Impact", "Impacto")]]) +
      (body !== null ? body : '<div class="card-technical">' + parts.join("") + "</div>" +
      (rel ? '<h2 class="title-rel">' + L("Connects with", "Se conecta con") + '</h2><div class="groups-impact">' + rel + "</div>" : '<p class="empty">' + (t === "component" ? looseComponent(n.n, at.package) : L("No relations in the graph.", "Sin relaciones en el grafo.")) + "</p>"));
    if (on === "trace") drawTrace(id);
    connectFindersOfGroup();
  }
  // The rules this file meets, by feature, with the test that verifies each one.
  function rulesHtml(rules) {
    var g = {}, order = [];
    rules.forEach(function (r) { if (!g[r.f]) { g[r.f] = []; order.push(r.f); } g[r.f].push(r); });
    return order.map(function (f) {
      return '<section class="im-card"><h2>' + bound(f) + '</h2><ul class="ty-list">' + g[f].map(function (r) {
        return "<li><div><p class=\"pc-rule\">" + esc(r.e.text) + "</p>" + (r.e.tests.length ? "<p>" + r.e.tests.map(function (t) { return "<code>" + esc(typeof t === "string" ? t : t.file || "") + "</code>"; }).join("<br>") + "</p>" : "") + '</div><span class="fd-state ' + (r.e.tests.length ? "ok" : r.e.manual ? "na" : "missing") + '">' + (r.e.tests.length ? L("With a test", "Con test") : r.e.manual ? L("By hand", "A mano") : L("Untested", "Sin test")) + "</span></li>";
      }).join("") + '</ul><p><a href="#/specs/' + encodeURIComponent(f) + '">' + L("See them in Specifications", "Verlas en Especificaciones") + "</a></p></section>";
    }).join("");
  }
  /** Why a component has no relation: nobody draws it in what is indexed. The same text as its card in the 3D map. */
  function looseComponent(name, pkg) {
    var tag = "<code>&lt;" + esc(name) + " /&gt;</code>";
    return L("Nothing indexed draws this component. A use is recognized when a file imports it by its package name" + (pkg ? " (<code>" + esc(pkg) + "</code>)" : "") + " and writes it as a tag (" + tag + ", or in the template of a single-file component). So either nobody uses it yet, or the repo that uses it isn't in this project, or it's drawn in a way the index doesn't read: check Fidelity for the file that should use it.",
      "Nada de lo indexado dibuja este componente. Un uso se reconoce cuando un archivo lo importa por el nombre de su paquete" + (pkg ? " (<code>" + esc(pkg) + "</code>)" : "") + " y lo escribe como etiqueta (" + tag + ", o en la plantilla de un componente de un solo archivo). Entonces: o todavía nadie lo usa, o el repo que lo usa no está en este proyecto, o se dibuja de una forma que el índice no lee: revisá Fidelidad del archivo que debería usarlo.");
  }
  function connectFindersOfGroup() {
    rootImpact.querySelectorAll(".find-group").forEach(function (input) {
      input.addEventListener("input", function () {
        var q = input.value.trim().toLowerCase(), g = input.parentNode, visible = 0;
        g.querySelectorAll("li").forEach(function (li) { var ok = !q || li.dataset.text.indexOf(q) >= 0; li.hidden = !ok; if (ok) visible++; });
        g.querySelectorAll(".im-kind").forEach(function (d) { d.hidden = !d.querySelector("li:not([hidden])"); });
        g.querySelector(".empty").hidden = visible > 0;
        g.querySelector(".count").textContent = q ? L(visible + " of " + g.querySelectorAll("li").length, visible + " de " + g.querySelectorAll("li").length) : String(g.querySelectorAll("li").length);
      });
    });
  }

  // ---------- Navigation ----------
  var SH = window.shellBrain || null;
  // For the search of the whole project: the symbols and the name of each type, as this screen calls them.
  V.symbols = SIMS.map(function (x) { return { id: x.id, n: x.n, t: x.t, file: where(x.id) }; });
  window.pieceBrain.index = IXV;
  // Who uses a method and which endpoints and screens get to it: the same function as the MCP's fidelity (dec. 374).
  // null: that symbol is not in the index.
  var SCREENS_OF = null;
  V.usedBy = function (id) {
    if (!SIM[id]) return null;
    if (!SCREENS_OF) {
      SCREENS_OF = {};
      var put = function (k, s) { var xs = SCREENS_OF[k] = SCREENS_OF[k] || []; if (xs.indexOf(s) < 0) xs.push(s); };
      (D.screens || []).forEach(function (n) {
        // With several brains the symbols carry "brain/" in front, like the screen's id; its components do not.
        var pre = (BRAINS.filter(function (b) { return BRAINS.length > 1 && n.id.indexOf(b.name + "/") === 0; }).map(function (b) { return b.name + "/"; })[0]) || "";
        (n.components || []).concat((n.wrappedIn || []).map(function (e) { return e.component; })).forEach(function (c) { put(SIM[pre + c] ? pre + c : c, n.id); });
      });
      (D.edges || []).forEach(function (e) { if (e.p && byId[e.s] && byId[e.s].t === "screen") put(e.p, e.s); });
    }
    return usedBy(id, {
      ascends: function (k) { var s = SIM[k]; return s ? (call[s.i] || []).map(function (r) { return { o: SIMS[r.o].id, x: r.x }; }) : []; },
      class: function (k) { var h = k.indexOf("#"), p = k.lastIndexOf("."); return p > h && h > 0 ? k.slice(k.indexOf(":") + 1, p) : null; },
      handles: function (k) { return SIM[k] ? handlerOf[SIM[k].i] || [] : []; },
      screensOf: function (k) { return SCREENS_OF[k] || []; }
    });
  };
  V.typeName = function (t) { return upper(TYPES[t] || t); };
  function go() {
    // The old Spanish address of Changes: kept as it is written (the id is encoded), only the word changes.
    var rawHash = location.hash.replace(/^#/, "");
    if (/^\/cambios?(?=\/|\?|$)/.test(rawHash)) { location.replace("#" + rawHash.replace(/^\/cambios(?=\/|\?|$)/, "/changes").replace(/^\/cambio(?=\/|\?|$)/, "/change")); return; }
    var h = decodeURIComponent(location.hash.replace(/^#/, "")), m, view;
    // Old Spanish links (bookmarks from before the English names) go to their new address.
    // The open tab of a card ("?tab=") is not part of the piece's id.
    var tab = (m = /^(\/(?:f|n|p|c)\/.+)\?tab=(\w+)$/.exec(h)) ? m[2] : "";
    if (m) h = m[1];
    var old = legacyHash(h);
    if (old !== null) { location.replace("#" + old); return; }
    // Old links to the dependencies view: the 3D map, with the same piece.
    if ((m = /^\/map(?:\/(.+))?$/.exec(h))) {
      location.replace(m[1] ? "#/graph/" + encodeURIComponent(m[1]) : "#/graph");
      return;
    }
    if (/^\/(graph|trace\/)/.test(h)) view = "graph";
    else if (/^\/(impact|n\/)/.test(h)) view = "impact";
    else if (/^\/fidelity/.test(h)) view = "fidelity";
    else if (/^\/specs/.test(h)) view = "specs";
    else if (/^\/unassigned/.test(h)) view = "unassigned";
    else if (/^\/architecture/.test(h)) view = "architecture";
    else if (/^\/contracts/.test(h)) view = "contracts";
    else if (/^\/drafts/.test(h)) view = "drafts";
    else if (/^\/(changes|change\/)/.test(h)) view = "changes";
    else if (SH && /^\/?(home)?$/.test(h)) view = "home";
    else if (h === "" && !cards.length) view = "graph";
    else view = "product";
    // Navigation between screens is drawn in the same container as the features.
    if (window.specsBrain && window.specsBrain.leave) window.specsBrain.leave();
    var tabName = view === "product" && /^\/(screens|p\/)/.test(h) ? "screens" : view;
    if (window.backBrain) window.backBrain.enter(view);
    if (SH) SH.route(view, h);
    Object.keys(views).forEach(function (k) { if (views[k]) views[k].classList.toggle("hidden", k !== view); });
    document.getElementById("presets").classList.toggle("hidden", view !== "graph");
    if (view === "home") { SH.home(); window.scrollTo(0, 0); return; }
    if (view === "graph") {
      V.showMap();
      // "#/trace/<id>": the piece's full traceability, opened in the Diagram (2D).
      if ((m = /^\/trace\/(.+)$/.exec(h))) V.openTrace(m[1], "diagram");
      else if ((m = /^\/graph\/(.+)$/.exec(h))) V.focus(m[1]);
      return;
    }
    if (view === "fidelity") { if (!window.fidelityBrain.show((m = /^\/fidelity\/(.+)$/.exec(h)) ? m[1] : "")) window.scrollTo(0, 0); return; }
    if (view === "contracts") { if (!window.contractsBrain.show((m = /^\/contracts\/(.+)$/.exec(h)) ? m[1] : "")) window.scrollTo(0, 0); return; }
    if (view === "drafts") { window.draftsBrain.show(); window.scrollTo(0, 0); return; }
    // The screen reads the raw hash (the id carries what the router would decode) and scrolls by itself.
    if (view === "changes") { window.changesBrain.show(); return; }
    if (view === "architecture") { if (!window.architectureBrain.show((m = /^\/architecture\/(\w+)$/.exec(h)) ? m[1] : "")) window.scrollTo(0, 0); return; }
    if (view === "unassigned") { if (!window.brainUnassigned.show((m = /^\/unassigned\/(.+)$/.exec(h)) ? m[1] : "")) window.scrollTo(0, 0); return; }
    if (view === "specs") { m = /^\/specs\/(.+?)(?:\?(case|rule)=(.+))?$/.exec(h); window.scrollTo(0, 0); window.specsBrain.show(m ? m[1] : null, m && m[2] === "case" ? m[3] : null, m && m[2] === "rule" ? m[3] : null); return; }
    if (view === "impact" && (m = /^\/n\/(.+)$/.exec(h))) { showCard(m[1], tab); window.scrollTo(0, 0); return; }
    if (view === "impact") { m = /^\/impact\/(.+?)(?:\/(affects|depends))?$/.exec(h); 
      var stay = showImpact(m ? m[1] : null), to = document.getElementById(m && m[2] === "depends" ? "im-depends" : "im-detail");
      // Coming from another screen with a piece, or on a narrow screen, the result is what has to be seen.
      if (!m) window.scrollTo(0, 0); else if (to && to.scrollIntoView && (!stay || m[2] || window.innerWidth < 900)) to.scrollIntoView(); return; }
    if (/^\/c\//.test(h) && window.caseBrain) window.caseBrain.show(h.slice(3), tab);
    else if (tabName === "screens") window.screensBrain.show(h, tab);
    else if (h === "/code" && window.piecesBrain) window.piecesBrain.show(); else P.show(h, tab);
    window.scrollTo(0, 0);
  }
  window.addEventListener("hashchange", go);
  // On changing language, the router redraws the open screen.
  if (window.brainI18n) window.brainI18n.repaint = go;
  go();
})();
`;
