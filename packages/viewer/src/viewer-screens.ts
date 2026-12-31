import { CRUMBS_JS } from "./viewer-back.js";
/**
 * Front-end screens in the viewer: the "Screens" section of each feature and the "Navigation" view
 * (`#/screens`, `#/p/<id>`). It shows what wraps each screen (layouts, guards and where they redirect), where it
 * is reached from, where it leads and the end-to-end walk: what the front end runs up to the API and, on the other side of the
 * HTTP, what the back end does with that request. Plain JavaScript inside `String.raw`: no backticks or `${`.
 */
export const SCREENS_JS = String.raw`
(function () {
  "use strict";
  var V = window.viewerBrain, D = V.D, byId = V.byId, esc = V.esc;
${CRUMBS_JS}  var P = function () { return window.productBrain; };
  var root = document.getElementById("product");
  var screens = D.screens || [], cards = D.features || [];
  var byScreen = {}, cardOf = {}, featsOf = {}, backOf = {}, enter = {};
  screens.forEach(function (p) { byScreen[p.id] = p; });
  cards.forEach(function (f) {
    (f.screens || []).forEach(function (p) {
      if (!cardOf[p.id]) cardOf[p.id] = { f: f, p: p };
      (featsOf[p.id] = featsOf[p.id] || []).push(f.id);
    });
    f.walks.forEach(function (r) { if (!backOf[r.endpoint] && r.steps.length) backOf[r.endpoint] = { f: f, r: r }; });
  });
  D.edges.forEach(function (e) { if (e.v === "navigates_to") (enter[e.h] = enter[e.h] || []).push({ from: e.s, evidence: e.ev }); });
  // With several brains, a screen's front end and back end live in different brains: the joined trace comes apart.
  var CZ = D.cross || { screens: {}, backs: {} };
  Object.keys(CZ.backs).forEach(function (ep) { if (!backOf[ep] && CZ.backs[ep].steps.length) backOf[ep] = { f: null, r: CZ.backs[ep] }; });

  var L = function (en, es) { return window.brainI18n && window.brainI18n.lang === "es" ? es : en; };
  var name = function (id) { return byId[id] ? byId[id].n : id; };
  var plural = function (n, one, several) { return n + " " + (n === 1 ? one : several); };
  // "1 step / 3 steps" in the current language.
  var plural2 = function (n, oneIn, severalIn, oneIs, severalIs) { return L(plural(n, oneIn, severalIn), plural(n, oneIs, severalIs)); };
  var symbolItem = function (k) { return k.slice(k.lastIndexOf("#") + 1); };
  var file = function (k) { var i = k.indexOf(":"), j = k.lastIndexOf("#"); return k.slice(i + 1, j > i ? j : k.length); };
  var noRepo = function (ev) { return ev.slice(ev.indexOf(":") + 1); };
  var href = function (id) { return "#/p/" + encodeURIComponent(id); };
  var TYPE = function () { return L({ navigate: "navigates", link: "link", redirect: "redirects" }, { navigate: "navega", link: "enlace", redirect: "redirige" }); };
  function chipScreen(id, path, type) {
    var t = type && type !== "navigate" ? ' <small>' + esc(TYPE()[type] || type) + "</small>" : "";
    if (id && byScreen[id]) return '<a class="chip" href="' + href(id) + '">' + esc(byScreen[id].path) + t + "</a>";
    return '<span class="chip" title="' + L("Route with no known screen", "Ruta sin pantalla conocida") + '">' + esc(path || id) + t + "</span>";
  }
  var chipFeat = function (id) { return '<a class="chip" href="#/f/' + encodeURIComponent(id) + '">' + esc(name(id)) + "</a>"; };
  var chips = function (xs) { return '<div class="chips">' + xs.join("") + "</div>"; };

  // ---------- What is known about a screen ----------
  function data(id) {
    var p = byScreen[id];
    if (!p) return null;
    var fp = cardOf[id];
    var arrives = (enter[id] || []).map(function (e) { return chipScreen(e.from); });
    var wrappers = (p.fromWrappers || []).map(function (d) {
      return '<span class="chip" title="' + esc(noRepo(d.evidence)) + '">' + esc(symbolItem(d.component)) + (d.type === "redirect" ? " <small>" + L("redirects", "redirige") + "</small>" : " <small>" + L("menu", "menú") + "</small>") + "</span>";
    });
    return {
      p: p,
      component: fp ? fp.p.component : p.components[0] || null,
      feats: featsOf[id] || [],
      wrappedIn: p.wrappedIn.map(function (e) {
        var exits = e.leaves.map(function (s) { return chipScreen(s.to, s.path, s.type); });
        return "<li><strong>" + esc(symbolItem(e.component)) + "</strong> <small><code>" + esc(file(e.component)) + "</code></small>" +
          (exits.length ? '<div class="chips touches">' + exits.join("") + "</div>" : "") + "</li>";
      }),
      arrives: arrives.concat(wrappers),
      va: p.leaves.map(function (s) { return chipScreen(s.to, s.path, s.type); }),
      walk: CZ.screens[id] ? { steps: CZ.screens[id].steps } : fp ? fp.p.walk : null,
      endpoints: CZ.screens[id] ? CZ.screens[id].endpoints : fp ? fp.p.endpoints : []
    };
  }

  // ---------- End to end: front end up to the API, and the back end on the other side ----------
  function backOfEndpoint(ep) {
    var b = backOf[ep];
    var title = "<code>" + esc(name(ep)) + "</code>";
    if (!b) return '<details class="walk"><summary>' + title + "<br><small>" + L("The back-end method that serves it was not found.", "No se encontró el método que lo atiende en el back.") + "</small></summary></details>";
    return '<details class="walk"><summary>' + title + "<br><small>" + P().summaryWalk(b.r) + (b.f ? " · " + esc(name(b.f.id)) : "") + "</small></summary>" +
      P().stepsHtml(b.r.steps, noRepo) +
      (b.r.truncated ? '<p class="empty">' + L("Cut short. Full: ", "Recortado. Completo: ") + '<code>flowbrain flow "' + esc(name(ep)) + '"</code>.</p>' : "") + "</details>";
  }
  // ---------- Cascade trace: one row per step, from the screen to the table ----------
  // There are no timings: the axis is execution order, and each bar covers the step and everything that hangs from it.
  var VERB = function () { return L({ reads_from: "reads", writes_to: "writes", calls: "calls", publishes_to: "publishes to", consumes_from: "consumes from" }, { reads_from: "lee", writes_to: "escribe", calls: "llama a", publishes_to: "publica en", consumes_from: "consume de" }); };
  var repeatsText = function (r) { return r === "cycle" ? L("recursive", "recursivo") : L("already walked above", "ya recorrido arriba"); };
  var CAP_TRACE = 240;
  function rowsTrace(x) {
    var rows = [], seen = {}, VB = VERB();
    var leaf = function (n, t) {
      rows.push({ n: n, t: t.verb === "calls" ? "ext" : t.verb === "reads_from" || t.verb === "writes_to" ? "table" : "queue", label: name(t.to), sub: (VB[t.verb] || t.verb) + (t.columns && t.columns.length ? ": " + t.columns.join(", ") : "") + (t.noPage ? L(" · no page", " · sin página") : "") });
    };
    // An HTTP call and, below it, what the back end that serves it runs; if that back end calls another, it continues in cascade.
    var call = function (level, t) {
      var b = backOf[t.endpoint], ya = seen[t.endpoint];
      rows.push({ n: level, t: "http", label: name(t.endpoint), sub: "HTTP → " + name(t.to), note: ya ? L("already shown above", "ya mostrado arriba") : b ? "" : L("the method that serves it was not found", "no se encontró el método que lo atiende") });
      if (!b || ya) return;
      seen[t.endpoint] = true;
      b.r.steps.forEach(function (bp) {
        var n = level + 1 + bp.level;
        rows.push({ n: n, t: "back", label: bp.symbol, sub: noRepo(bp.evidence), note: bp.repeats ? repeatsText(bp.repeats) : bp.notice || window.brainI18n.answers(bp) });
        if (!bp.repeats) bp.touches.forEach(function (bt) { if (bt.verb === "calls" && bt.endpoint && backOf[bt.endpoint]) call(n + 1, bt); else leaf(n + 1, bt); });
      });
      if (b.r.truncated) rows.push({ n: level + 1, t: "back", label: "…", sub: L("cut short", "recortado"), note: L("full: ", "completo: ") + 'flowbrain flow "' + name(t.endpoint) + '"' });
    };
    x.walk.steps.forEach(function (p) {
      rows.push({ n: p.level, t: "front", label: p.symbol, sub: noRepo(p.evidence), note: p.repeats ? repeatsText(p.repeats) : "" });
      if (p.repeats) return;
      p.touches.forEach(function (t) {
        if (!(t.verb === "calls" && t.endpoint)) return leaf(p.level + 1, t);
        call(p.level + 1, t);
      });
    });
    return rows;
  }
  var LEGEND = function () { return [["front", "Front"], ["http", L("HTTP call", "Llamada HTTP")], ["back", "Back"], ["table", L("Table", "Tabla")], ["ext", L("Service or external", "Servicio o externo")], ["queue", L("Queue", "Cola")]]; };
  // With a filter all the rows of those types are shown, not only the first ones: up to this cap.
  var CAP_FILTERED = 3000, TRACES = [];
  function rowsHtml(rows, types) {
    var allItem = rows.length, filterItem = types && types.length;
    var idx = [];
    for (var i = 0; i < allItem && idx.length < (filterItem ? CAP_FILTERED : CAP_TRACE); i++) if (!filterItem || types.indexOf(rows[i].t) >= 0) idx.push(i);
    // Without a filter, the bar is measured over what is seen; with a filter, over the whole trace: it says in which part of the execution it happens.
    var base = filterItem ? allItem : idx.length;
    var bodyContent = idx.map(function (i) {
      var f = rows[i], end = i + 1;
      while (end < allItem && rows[end].n > f.n) end++;
      if (!filterItem) end = Math.min(end, base);
      return '<div class="tz-row tz-' + f.t + '"><div class="tz-name" style="padding-left:' + (filterItem ? 0 : Math.min(f.n, 14) * 14) + 'px" title="' + esc(f.label + " · " + f.sub) + '"><span class="tz-pt"></span><strong>' + esc(f.label) + "</strong> <small>" + esc(f.sub) + (f.note ? " · " + esc(f.note) : "") + "</small></div>" +
        '<div class="tz-hint"><span class="tz-bar" style="left:' + (100 * i / base).toFixed(2) + "%;width:" + Math.max(0.8, 100 * (end - i) / base).toFixed(2) + '%"></span></div></div>';
    }).join("");
    var exists = 0;
    for (var j = 0; j < allItem; j++) if (!filterItem || types.indexOf(rows[j].t) >= 0) exists++;
    var note = exists > idx.length
      ? '<p class="empty">' + L("Showing " + idx.length + " of " + exists + (filterItem ? " rows of those types." : " steps. Click a type in the legend to see all of that type."), "Se muestran " + idx.length + " de " + exists + (filterItem ? " filas de esos tipos." : " pasos. Tocá un tipo en la leyenda para ver todos los de ese tipo.")) + "</p>"
      : "";
    return '<div class="trace">' + (bodyContent || '<p class="empty" style="padding:10px">' + L("No steps of those types.", "Ningún paso de esos tipos.") + "</p>") + "</div>" + note;
  }
  function traceHtml(rows) {
    var tables = {}, eps = 0, count = {};
    rows.forEach(function (f) { if (f.t === "table") tables[f.label] = true; if (f.t === "http") eps++; count[f.t] = (count[f.t] || 0) + 1; });
    var k = TRACES.push(rows) - 1;
    return '<div class="tz-block" data-trace="' + k + '"><div class="tz-summary"><span>' + plural2(rows.length, "step", "steps", "paso", "pasos") + "</span><span>" + plural2(eps, "back-end call", "back-end calls", "llamada al back", "llamadas al back") + "</span><span>" + plural2(Object.keys(tables).length, "table", "tables", "tabla", "tablas") + "</span>" +
      LEGEND().filter(function (l) { return count[l[0]]; }).map(function (l) { return '<button type="button" class="tz-legend tz-' + l[0] + '" data-t="' + l[0] + '" aria-pressed="false" title="' + L("Show only this type (can be combined)", "Mostrar solo este tipo (se pueden combinar)") + '"><span class="tz-pt"></span>' + l[1] + " <b>" + count[l[0]] + "</b></button>"; }).join("") + "</div>" +
      '<div class="tz-rows">' + rowsHtml(rows, []) + "</div></div>";
  }
  // The legend filters: each type is switched on or off; with none on, the full trace.
  document.addEventListener("click", function (ev) {
    var b = ev.target.closest && ev.target.closest(".tz-legend[data-t]");
    if (!b) return;
    var block = b.closest(".tz-block"), rows = TRACES[Number(block.dataset.trace)];
    b.classList.toggle("on");
    b.setAttribute("aria-pressed", b.classList.contains("on"));
    var types = [].map.call(block.querySelectorAll(".tz-legend.on"), function (x) { return x.dataset.t; });
    block.classList.toggle("filtered", types.length > 0);
    block.querySelector(".tz-rows").innerHTML = rowsHtml(rows, types);
  });
  function tipTip(x) {
    if (!x.walk) return '<p class="empty">' + L("This screen is not in any feature: its flow was not computed.", "Esta pantalla no está en ninguna funcionalidad: su recorrido no se calculó.") + "</p>";
    var r = x.walk, trace = "<h4>" + L("Trace", "Traza") + "</h4>";
    if (!(r.steps.length > 1 || x.endpoints.length)) return trace + '<p class="empty">' + L("No back-end call was found from this screen.", "No se encontró ninguna llamada al back desde esta pantalla.") + "</p>";
    return trace + "<p><small>" + L("From the screen to the table, in execution order: front-end components and hooks, the HTTP call, the back-end method that serves it and what it touches. Each bar covers the step and everything below it.", "De la pantalla a la tabla, en orden de ejecución: componentes y hooks del front, la llamada HTTP, el método del back que la atiende y lo que toca. Cada barra cubre el paso y todo lo que cuelga de él.") + "</small></p>" +
      traceHtml(rowsTrace(x)) +
      (r.truncated ? '<p class="empty">' + L("The component tree is large and was walked only up to a point. Full: ", "El árbol de componentes es grande y se recorrió hasta cierto punto. Completo: ") + "<code>flowbrain screen " + esc(x.p.path) + "</code>.</p>" : "");
  }
  function navigation(x) {
    var arrivesT = L("Reached from", "Se llega desde");
    return (x.wrappedIn.length ? "<h4>" + L("Wrapped by", "Envuelta por") + "</h4><p><small>" + L("Layouts and guards, from outside in, with where they lead or redirect.", "Layouts y guardas, de afuera hacia adentro, con a dónde llevan o redirigen.") + "</small></p>" + '<ul class="list">' + x.wrappedIn.join("") + "</ul>" : "") +
      (x.arrives.length ? "<h4>" + arrivesT + " (" + x.arrives.length + ")</h4>" + chips(x.arrives) : "<h4>" + arrivesT + '</h4><p class="empty">' + L("No screen leads here: it is entered from outside (an email, a callback, the URL).", "Ninguna pantalla lleva acá: se entra desde afuera (un mail, un callback, la URL).") + "</p>") +
      (x.va.length ? "<h4>" + L("Leads to", "Lleva a") + " (" + x.va.length + ")</h4>" + chips(x.va) : "");
  }

  // ---------- Section in a feature's card ----------
  function sectionCard(f) {
    var ps = f.screens || [];
    if (!ps.length) return "";
    var open = ps.length === 1;
    return "<section><h2>" + L("Screens", "Pantallas") + " (" + ps.length + ")</h2><p><small>" + L("Front-end routes this feature draws, how they are reached and what they call in the back end.", "Rutas del front que dibuja esta funcionalidad, cómo se llega a ellas y qué llaman en el back.") + "</small></p>" +
      ps.map(function (pf) {
        var x = data(pf.id);
        if (!x) return "";
        var summary = [esc(symbolItem(pf.component || ""))];
        if (x.endpoints.length) summary.push(L("calls ", "llama a ") + (x.endpoints.length > 3 ? x.endpoints.length + " endpoints" : x.endpoints.map(function (e) { return esc(name(e)); }).join(", ")));
        else summary.push(L("does not call the back end", "no llama al back"));
        return "<details" + (open ? " open" : "") + ' class="walk"><summary><code>' + esc(pf.path) + "</code> · " + summary.join(" · ") + "</summary>" +
          navigation(x) + tipTip(x) +
          '<p><small><a href="' + href(pf.id) + '">' + L("See the screen →", "Ver la pantalla →") + "</a></small></p></details>";
      }).join("") + "</section>";
  }

  // ---------- Navigation view ----------
  function row(p) {
    var x = data(p.id);
    var meta = [esc(x.component ? symbolItem(x.component) : L("no component", "sin componente"))];
    if (x.endpoints.length) meta.push(plural(x.endpoints.length, "endpoint", "endpoints"));
    meta.push(L("reached from " + x.arrives.length + " · leads to " + x.va.length, "llega desde " + x.arrives.length + " · lleva a " + x.va.length));
    var guards = p.wrappedIn.filter(function (e) { return e.leaves.some(function (s) { return s.type === "redirect"; }); }).map(function (e) { return symbolItem(e.component); });
    if (guards.length) meta.push(L("guard: ", "guarda: ") + esc(guards.join(", ")));
    return '<li><a href="' + href(p.id) + '"><code>' + esc(p.path) + "</code></a><br><small>" + meta.join(" · ") + "</small></li>";
  }
  // What the statistics of each screen filter and count, without building its HTML.
  var NONE = "__ninguna", BRAINS = D.brains || [];
  var SEGMENTS = function () { return [["0", L("Does not call the back end", "No llama al back")], ["1", "1 endpoint"], ["2-3", L("2 or 3 endpoints", "2 o 3 endpoints")], ["4+", L("4 or more", "4 o más")]]; };
  var segmentOf = function (v) { var T = SEGMENTS(); for (var i = 0; i < T.length; i++) if (T[i][0] === v) return T[i][1]; return v; };
  var INFO = {};
  function info(p) {
    if (INFO[p.id]) return INFO[p.id];
    var fp = cardOf[p.id], eps = CZ.screens[p.id] ? CZ.screens[p.id].endpoints : fp ? fp.p.endpoints : [];
    var n = eps.length;
    return (INFO[p.id] = {
      p: p, feats: featsOf[p.id] || [], c: byId[p.id] && byId[p.id].c !== undefined ? byId[p.id].c : "",
      eps: n, segment: n === 0 ? "0" : n === 1 ? "1" : n <= 3 ? "2-3" : "4+",
      guard: p.wrappedIn.some(function (e) { return e.leaves.some(function (s) { return s.type === "redirect"; }); }),
      enters: (enter[p.id] || []).length + (p.fromWrappers || []).length > 0,
      text: [p.path].concat(p.components.map(symbolItem), (featsOf[p.id] || []).map(name)).join(" ")
    });
  }
  var ITEMS_NV = null;
  var itemsNv = function () { return ITEMS_NV || (ITEMS_NV = screens.map(info)); };
  var nameBrain = function (v) { return BRAINS[Number(v)] ? BRAINS[Number(v)].name : String(v); };
  var cfg = function () {
    return {
      pre: "nv", key: "flowbrain.navigation", unit: L(["screen", "screens"], ["pantalla", "pantallas"]), all: L("all screens", "todas las pantallas"),
      items: itemsNv,
      groups: [
        { id: "", label: L("All", "Todas") },
        { id: "back", label: L("Call the back end", "Llaman al back"), word: L("that call the back end", "que llaman al back"), es: function (x) { return x.eps > 0; } },
        { id: "sinback", label: L("Don't call the back end", "No llaman al back"), word: L("that don't call the back end", "que no llaman al back"), es: function (x) { return !x.eps; } },
        { id: "sinfeat", label: L("No feature", "Sin funcionalidad"), word: L("with no feature", "sin funcionalidad"), es: function (x) { return !x.feats.length; }, hideEmpty: true }
      ],
      find: { ph: L("Search by route, component or feature…", "Buscar por ruta, componente o funcionalidad…"), text: function (x) { return x.text; } },
      fields: [
        { id: "brain", label: L("Brain", "Cerebro"), own: L("the chosen brain", "el cerebro elegido"), only: function () { return BRAINS.length > 1; }, of: function (x) { return x.c; },
          labelOf: nameBrain, word: function (v) { return L("brain ", "cerebro ") + nameBrain(v); } },
        { id: "feat", label: L("Feature", "Funcionalidad"), all: L("All", "Todas"), own: L("the chosen feature", "la funcionalidad elegida"), of: function (x) { return x.feats.length ? x.feats : NONE; },
          labelOf: function (v) { return v === NONE ? L("No feature", "Sin funcionalidad") : name(v); }, word: function (v) { return v === NONE ? L("with no feature", "sin funcionalidad") : L("feature ", "funcionalidad ") + name(v); } },
        { id: "calls", label: L("Back-end calls", "Llamadas al back"), all: L("Any number", "Cualquier cantidad"), own: L("the chosen number", "la cantidad elegida"), of: function (x) { return x.segment; },
          values: function () { var xs = itemsNv(); return SEGMENTS().map(function (t) { return [t[0], t[1], xs.filter(function (x) { return x.segment === t[0]; }).length]; }); },
          labelOf: segmentOf,
          word: function (v) { return segmentOf(v).toLowerCase(); } },
        { id: "guard", label: L("Guard (redirects if not met)", "Guarda (redirige si no se cumple)"), all: L("With or without guard", "Con o sin guarda"), own: L("the guard", "la guarda"), of: function (x) { return x.guard ? "yes" : "no"; },
          labelOf: function (v) { return v === "yes" ? L("With a redirecting guard", "Con guarda que redirige") : L("No guard", "Sin guarda"); }, word: function (v) { return v === "yes" ? L("with guard", "con guarda") : L("without guard", "sin guarda"); } },
        { id: "entry", label: L("How it is reached", "Cómo se llega"), all: L("From anywhere", "De cualquier lado"), own: L("how it is reached", "cómo se llega"), of: function (x) { return x.enters ? "screen" : "outside"; },
          labelOf: function (v) { return v === "screen" ? L("From another screen", "Desde otra pantalla") : L("Only from outside (email, callback, URL)", "Solo desde afuera (mail, callback, URL)"); }, word: function (v) { return v === "screen" ? L("reached from another screen", "se llega desde otra pantalla") : L("entered only from outside", "se entra solo desde afuera"); } }
      ],
      panels: [
        { title: L("By feature", "Por funcionalidad"), field: "feat", max: 8 },
        { title: L("Back-end calls", "Llamadas al back"), field: "calls", order: "fixed" },
        { title: L("By brain", "Por cerebro"), field: "brain" }
      ],
      figures: function () {
        var xs = itemsNv(), back = xs.filter(function (x) { return x.eps; }).length, sin = xs.filter(function (x) { return !x.feats.length; }).length;
        var edgesItem = D.edges.filter(function (e) { return e.v === "navigates_to"; }).length;
        return [[xs.length, L("screens", "pantallas")], [edgesItem, L("links between them", "enlaces entre ellas")], [back, L("call the back end", "llaman al back"), "", "back"], [xs.length - back, L("don't call the back end", "no llaman al back"), "", "sinback"], [sin, L("with no feature", "sin funcionalidad"), sin ? "var(--attention)" : "", "sinfeat"]];
      },
      onChange: function (all) { if (all) paintListing(); else { var l = document.getElementById("list-screen"); if (l) l.innerHTML = listing(); } }
    };
  };
  var fl = window.filtersBrain.create(cfg());
  // On changing language the filter is redone with the new texts and the same state; the router repaints the screen.
  if (window.brainI18n) window.brainI18n.onChange(function () {
    var s = fl.S();
    fl = window.filtersBrain.create(cfg());
    var t = fl.S();
    Object.keys(s).forEach(function (k) { t[k] = s[k]; });
  });
  function listing() {
    var visible = fl.filter().map(function (x) { return x.p; });
    if (!visible.length) return fl.empty(screens.length);
    var groups = {}, sin = [], S = fl.S();
    visible.forEach(function (p) {
      var fs = featsOf[p.id] || [];
      if (!fs.length) sin.push(p);
      // With a feature chosen, the screen goes only in that group.
      fs.forEach(function (f) { if (!S.feat || S.feat === f) (groups[f] = groups[f] || []).push(p); });
    });
    var order = Object.keys(groups).sort(function (a, b) { return name(a).localeCompare(name(b), L("en", "es")); });
    var html = order.map(function (f) {
      return '<section class="group-screen"><h3><a href="#/f/' + encodeURIComponent(f) + '">' + esc(name(f)) + "</a> <small>" + groups[f].length + "</small></h3>" +
        '<ul class="list">' + groups[f].map(row).join("") + "</ul></section>";
    }).join("");
    if (sin.length) html += '<section class="group-screen"><h3>' + L("No feature", "Sin funcionalidad") + " <small>" + sin.length + '</small></h3><ul class="list">' + sin.map(row).join("") + "</ul></section>";
    return fl.result(visible.length, L(" · grouped by feature", " · agrupadas por funcionalidad")) + html;
  }
  // Features, screens and the code they are made of: one option of the menu, three tabs.
  function tabs(on) {
    var tab = function (k, href, text) { return '<a class="tab' + (on === k ? " on" : "") + '" href="' + href + '"' + (on === k ? ' aria-current="page"' : "") + ">" + text + "</a>"; };
    return '<nav class="tabs">' + tab("features", "#/features", L("Features", "Funcionalidades")) + tab("screens", "#/screens", L("Screens", "Pantallas") + " <b>" + screens.length + "</b>") + (window.piecesBrain ? tab("code", "#/code", L("Code", "Código")) : "") + "</nav>";
  }
  function paintListing() {
    var title = "<h1>" + L("Features", "Funcionalidades") + "</h1>" + tabs("screens");
    if (!screens.length) {
      root.innerHTML = title + '<p class="notice">' + L("No screens were detected. They are read from the front-end routers (react-router, vue-router, Angular): ", "No se detectaron pantallas. Se leen de los routers del front (react-router, vue-router, Angular): ") + "<code>flowbrain index</code>" + L(" and ", " y ") + "<code>flowbrain compile</code>.</p>";
      return;
    }
    root.innerHTML = title +
      '<p class="subtitle">' + L("Each front-end route: where it is reached from, what wraps it (layouts and redirecting guards) and which back-end endpoints it calls. Click a figure or a bar to filter.", "Cada ruta del front: de dónde se llega, qué la envuelve (layouts y guardas que redirigen) y qué endpoints del back llama. Tocá una cifra o una barra para filtrar.") + "</p>" +
      fl.html() + '<div id="list-screen">' + listing() + "</div>";
  }
  // The filter listens on the root (shared with the product card): it only handles its own.
  if (root) root.addEventListener("click", function (ev) { fl.handle(ev, "click"); });
  if (root) root.addEventListener("change", function (ev) { fl.handle(ev, "change"); });
  if (root) root.addEventListener("input", function (ev) { fl.handle(ev, "input"); });
  function detail(id, tab) {
    var x = data(id);
    if (!x) return "<p>" + L("Screen not found: ", "No existe la pantalla ") + "<code>" + esc(id) + '</code>. <a href="#/screens">' + L("Back to Screens", "Volver a Pantallas") + "</a></p>";
    var others = x.p.components.filter(function (c) { return c !== x.component; });
    var PB = window.pieceBrain, on = PB && (tab === "trace" || tab === "impact") ? tab : "summary", base = "#/p/" + encodeURIComponent(id);
    var nav = PB ? PB.tabs(base, on, [["summary", L("Summary", "Resumen")], ["trace", L("Trace", "Recorrido")], ["impact", L("Impact", "Impacto")]]) : "";
    var route = crumbs([[L("Screens", "Pantallas"), "#/screens"], [x.p.path]]);
    if (on !== "summary") return route + '<h1 class="path">' + esc(x.p.path) + "</h1>" + nav + (on === "trace" ? PB.trace(id) : PB.impact(id));
    return '<div class="card"><div class="text">' + route +
      '<h1 class="path">' + esc(x.p.path) + "</h1>" +
      '<p class="subtitle">' + (x.component ? L("Draws ", "Dibuja ") + "<strong>" + esc(symbolItem(x.component)) + "</strong> · <code>" + esc(file(x.component)) + "</code>" : L("No component detected", "Sin componente detectado")) + "</p>" + nav +
      "<section><h2>" + L("End to end", "De punta a punta") + "</h2>" + tipTip(x) + "</section>" +
      "</div><div>" +
      P().section(L("Navigation", "Navegación"), navigation(x)) +
      P().section(L("Features", "Funcionalidades"), x.feats.length ? chips(x.feats.map(chipFeat)) : '<p class="empty">' + L("None.", "Ninguna.") + "</p>") +
      P().section(L("Code", "Código"), "<p><small>" + L("Declared in ", "Se declara en ") + "<code>" + esc(noRepo(x.p.evidence)) + "</code></small></p>" +
        (others.length ? "<p><small>" + L("Also drawn by: ", "También la dibujan: ") + others.map(function (c) { return "<code>" + esc(symbolItem(c)) + "</code>"; }).join(", ") + "</small></p>" : "")) +
      '<p><a href="#/trace/' + encodeURIComponent(id) + '">' + L("See its full traceability →", "Ver su trazabilidad completa →") + '</a><br><a href="#/graph/' + encodeURIComponent(id) + '">' + L("See it in the 3D map →", "Ver en el mapa 3D →") + "</a></p>" +
      "</div></div>";
  }

  window.screensBrain = {
    tabs: tabs,
    sectionCard: sectionCard,
    show: function (h, tab) { var m = /^\/p\/(.+)$/.exec(h); if (m) { root.innerHTML = detail(m[1], tab); if (tab === "trace" && window.pieceBrain) window.pieceBrain.draw(m[1]); } else paintListing(); }
  };
})();
`;
