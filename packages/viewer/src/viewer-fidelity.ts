/**
 * "Fidelity" (`#/fidelity`): how far what FlowBrain says of each feature can be trusted (dec. 372). The unit is the
 * feature, with the parts it has in every brain together, and not the loose file: of the relations the index saw in its
 * code, how many it followed to the other end, link by link from the screen to the data. Open, each gap says what cannot be
 * taken for granted, in which line of code it is, which endpoints and screens go through it and who resolves it; then
 * where the rest comes from (read from the code, declared by an extractor) and its files, the ones with nothing to follow too.
 * What is resolved with a fact a person knows is done right there (if the page is served by `flowbrain viewer --serve`); the
 * rest is added to the request to the agent (`window.requestBrain`, dec. 231): per gap file, per feature or the whole list.
 * An empty state always says why. Plain JavaScript inside `String.raw`: no backticks or `${`.
 */
export const FIDELITY_JS = String.raw`
(function () {
  "use strict";
  var V = window.viewerBrain, D = V.D, byId = V.byId, esc = V.esc;
  var root = document.getElementById("fidelity");
  var L = function (en, es) { return window.brainI18n && window.brainI18n.lang === "es" ? es : en; };
  var num = function (n) { return Number(n).toLocaleString(window.brainI18n && window.brainI18n.lang === "es" ? "es" : "en"); };
  var F = D.fidelity, BRAINS = D.brains || [];
  var rows = F ? F.files : [];
  // Uncertain fidelity: files with no relation to measure. They have no score and do not enter the average.
  var INC = F ? F.uncertain || [] : [];
  // The texts are chosen when painting (L): that is why they are functions and not tables built on load.
  var SIGNAL_IN = { calls: "Calls between methods", http: "HTTP calls", data: "Table accesses", inputs: "Endpoint flow", contract: "Response type", screens: "Screens with calls", effects: "External effects", errors: "Error path", wrapper: "Middleware and guards", readIssues: "File read" };
  var SIGNAL_IS = { calls: "Llamadas entre métodos", http: "Llamadas HTTP", data: "Accesos a tablas", inputs: "Recorrido de endpoints", contract: "Tipo de respuesta", screens: "Pantallas con llamadas", effects: "Efectos externos", errors: "Camino de error", wrapper: "Middleware y guardas", readIssues: "Lectura del archivo" };
  var SIGNAL = function (s) { return L(SIGNAL_IN[s], SIGNAL_IS[s]); };
  var MEASURES_IN = {
    calls: "calls the index could attribute to their target",
    http: "HTTP calls linked to an endpoint or an external",
    data: "table accesses with page and columns",
    inputs: "endpoints whose flow reaches a table, a service or a queue",
    contract: "endpoints with a response type",
    screens: "screens that lead to an HTTP call",
    effects: "calls to third-party dependencies classified as an effect (mail, storage, payments…)",
    errors: "calls in a language whose error path (catch, except, rescue) FlowBrain cannot read, classified by an extractor",
    wrapper: "HTTP endpoints in a language whose middleware, guards and interceptors FlowBrain cannot read, declared by an extractor",
    readIssues: "what the parser could read: syntax errors, imports of the repo that do not resolve, route paths or prefixes it could not evaluate"
  };
  var MEASURES_IS = {
    calls: "llamadas que el índice pudo atribuir a su destino",
    http: "llamadas HTTP unidas a un endpoint o a un externo",
    data: "accesos a tablas con página y columnas",
    inputs: "endpoints cuyo recorrido llega a una tabla, un servicio o una cola",
    contract: "endpoints con tipo de respuesta",
    screens: "pantallas desde las que se llega a una llamada HTTP",
    effects: "llamadas a dependencias de terceros clasificadas como efecto (mail, almacenamiento, pagos…)",
    errors: "llamadas en un lenguaje cuyo camino de error (catch, except, rescue) FlowBrain no lee, clasificadas por un extractor",
    wrapper: "endpoints HTTP en un lenguaje cuyo middleware, guardas e interceptores FlowBrain no lee, declarados por un extractor",
    readIssues: "lo que el parser pudo leer: errores de sintaxis, imports del repo que no resuelven, rutas o prefijos que no pudo evaluar"
  };
  var MEASURES = function (s) { return L(MEASURES_IN[s], MEASURES_IS[s]); };
  var ORDER_SIGNAL = ["calls", "http", "data", "inputs", "contract", "screens", "effects", "errors", "wrapper", "readIssues"];
  // The traceability chain: from product to data. Each link gathers one or two signals.
  // Every measured signal is in a link: a file with a low score always shows where it is cut. "Reading" goes
  // first (what the parser could not read stops everything else); the wrapper belongs to the endpoint and the error path, to
  // the calls.
  var CHAIN = [[["Read", "Lectura"], ["readIssues"]], [["Screen", "Pantalla"], ["screens"]], [["HTTP", "HTTP"], ["http"]], [["Endpoint", "Endpoint"], ["inputs", "contract", "wrapper"]], [["Calls", "Llamadas"], ["calls", "errors"]], [["Data", "Datos"], ["data"]], [["External", "Externos"], ["effects"]]];
  var NONE = "__none";
  var S = null, fl = null;
  // Editing: only when the page is served by flowbrain viewer --serve.
  var ED = window.FLOWBRAIN_EDITING || null;
  // abierto: { to: archivo, what: "llamadas" | "http" }. MSG: { a, texto, ... }.
  var open = null, DET = null, MSG = null, busy = false;
  // The agent request: the viewer's single component (viewer-request). RUN: the files of a run of the batch on the server.
  var PD = window.requestBrain, BATCH = 10;

  var plural = function (n, one, several) { return num(n) + " " + (n === 1 ? one : several); };
  var files = function (n) { return plural(n, L("file", "archivo"), L("files", "archivos")); };
  // Where each relation comes from (dec. 298): how sure what is linked is.
  var ORIGIN = { curated: ["reviewed by a person", "revisado por una persona"], parser: ["read by the parser", "leído por el parser"], profile: ["joined by a profile rule", "unido por una regla del perfil"], extractor: ["declared by an extractor", "declarado por un extractor"], text: ["read with text patterns", "leído con patrones de texto"], inferred: ["inferred", "inferido"] };
  var origins = function (o) { return Object.keys(o || {}).sort(function (a, b) { return o[b] - o[a]; }).map(function (k) { return o[k] + " " + L((ORIGIN[k] || [k])[0], (ORIGIN[k] || [k, k])[1]); }).join(" · "); };
  var tone = function (p) { return p < 40 ? "var(--bad)" : p < 80 ? "var(--attention)" : "var(--good)"; };
  var average = function (xs) { if (!xs.length) return null; var s = 0; xs.forEach(function (x) { s += x.p; }); return Math.round((10 * s) / xs.length) / 10; };
  var brainOf = function (x) { return x.c !== undefined && BRAINS[x.c] ? BRAINS[x.c].name : ""; };
  // "cerebro/repo-x:src/a.ts" → { repo: "repo-x", path: "src/a.ts" }
  var parts = function (x) {
    var c = brainOf(x), a = c && x.to.indexOf(c + "/") === 0 ? x.to.slice(c.length + 1) : x.to, i = a.indexOf(":");
    return { repo: i < 0 ? "" : a.slice(0, i), path: i < 0 ? a : a.slice(i + 1) };
  };
  // The id the server knows: "repo-x:src/a.ts", without the brain.
  var idServer = function (x) { var p = parts(x); return p.repo + ":" + p.path; };
  // By file id, without walking the list on every lookup (the request can carry thousands).
  var BY_FILE = null;
  var byFile = function (a) {
    if (!BY_FILE || BY_FILE.n !== rows.length) { BY_FILE = { n: rows.length, m: {} }; rows.forEach(function (x) { if (!BY_FILE.m[x.to]) BY_FILE.m[x.to] = x; }); }
    return BY_FILE.m[a] || null;
  };
  // The engine's texts mark code with backticks (markdown): on screen they go as code.
  var withCode = function (t) { return esc(t).replace(/\x60([^\x60]+)\x60/g, "<code>$1</code>"); };
  var nameFeat = function (id) { return byId[id] ? byId[id].n : id; };
  // en: the plan for the model is always in English; what is visible follows the language.
  var lines = function (ls, en) { return ls.length > 6 ? "L" + ls.slice(0, 6).join(", L") + (en ? " and " + (ls.length - 6) + " more" : L(" and " + (ls.length - 6) + " more", " y " + (ls.length - 6) + " más")) : "L" + ls.join(", L"); };
  var forYou = function (x) { return x.t.some(function (t) { return t[1] === 1; }); };
  var forAgent = function (x) { return x.t.some(function (t) { return t[1] === 0; }); };
  var inGroup = function (x, g) { return g === "you" ? forYou(x) : g === "agent" ? forAgent(x) : g === "complete" ? !x.t.length : g === "uncertain" ? false : true; };

  // ---------- The features ----------
  var norm = function (t) { return String(t).trim().toLowerCase(); };
  var brainOfId = function (id) { for (var i = 0; i < BRAINS.length; i++) if (id.indexOf(BRAINS[i].name + "/") === 0) return i; return 0; };
  var pct = function (v) { return v[1] ? Math.floor((1000 * v[0]) / v[1]) / 10 : null; };
  var sumOf = function (xs, signals) {
    var v = [0, 0];
    xs.forEach(function (x) { signals.forEach(function (s) { if (x.s[s]) { v[0] += x.s[s][0]; v[1] += x.s[s][1]; } }); });
    return v;
  };
  var unique = function (xs) { return xs.filter(function (x, i) { return xs.indexOf(x) === i; }); };
  // One per feature. The same feature in the front end's brain and in the back end's is one: its chain crosses both.
  var MADE = {};
  // Which files count: brain, type, layer and how much was followed choose files, and each feature is left with its part.
  var LAYER_IN = { entry: "Entry", logic: "Logic", domain: "Domain", data: "Data", "interface": "Interface", no_layer: "No layer", others: "No layer" };
  var LAYER_IS = { entry: "Entrada", logic: "Lógica", domain: "Dominio", data: "Datos", "interface": "Interfaz", no_layer: "Sin capa", others: "Sin capa" };
  var layer = function (k) { return L(LAYER_IN[k], LAYER_IS[k]) || k; };
  var SEGMENTS = [[0, 19], [20, 39], [40, 59], [60, 79], [80, 99], [100, 100]];
  var segId = function (t) { return t[0] === t[1] ? String(t[0]) : t[0] + "–" + t[1]; };
  // How much of a file was followed, as its stretch; null when it has nothing to follow.
  function stretch(x) {
    var p = x.s ? pct(sumOf([x], ORDER_SIGNAL)) : null, t = p === null ? null : SEGMENTS.filter(function (y) { return Math.floor(p) >= y[0] && Math.floor(p) <= y[1]; })[0];
    return t ? segId(t) : null;
  }
  // The extension, not the language: it tells the components (.tsx) from the rest of the TypeScript.
  var typeOf = function (x) { var n = x.to.slice(x.to.lastIndexOf("/") + 1), i = n.lastIndexOf("."); return i > 0 ? n.slice(i) : x.l; };
  var SCOPE = { brain: function (x) { return String(x.c === undefined ? 0 : x.c); }, language: typeOf, layer: function (x) { return x.k; }, range: stretch };
  var scopeOf = function (except) { var o = {}; Object.keys(SCOPE).forEach(function (k) { o[k] = S && k !== except ? S[k] || "" : ""; }); return o; };
  var fits = function (x, o) { return Object.keys(SCOPE).every(function (k) { return !o[k] || SCOPE[k](x) === o[k]; }); };
  function build(scope) {
    var by = {}, order = [], inside = function (c) { return !scope.brain || String(c === undefined ? 0 : c) === scope.brain; };
    var at = function (k, n) { if (!by[k]) { by[k] = { k: k, n: n, ids: [], cs: [], files: [], inc: [] }; order.push(k); } return by[k]; };
    // Choosing files, a feature with none of them is not in the list.
    if (!scope.language && !scope.layer && !scope.range) (D.features || []).forEach(function (f) {
      var c = byId[f.id] && byId[f.id].c !== undefined ? byId[f.id].c : brainOfId(f.id);
      if (!inside(c)) return;
      var g = at(norm(nameFeat(f.id)), nameFeat(f.id)); g.ids.push(f.id); g.cs.push(c);
    });
    var put = function (list, x) {
      if (!fits(x, scope)) return;
      var to = x.f.length ? unique(x.f.map(function (id) { var g = at(norm(nameFeat(id)), nameFeat(id)); if (g.ids.indexOf(id) < 0) g.ids.push(id); return g; })) : [at(NONE, "")];
      to.forEach(function (g) { g[list].push(x); if (x.c !== undefined) g.cs.push(x.c); });
    };
    rows.forEach(function (x) { put("files", x); });
    INC.forEach(function (x) { put("inc", x); });
    return order.map(function (k) {
      var g = by[k];
      g.cs = unique(g.cs).sort(); g.v = sumOf(g.files, ORDER_SIGNAL); g.p = pct(g.v);
      g.bad = g.files.filter(function (x) { return x.t.length; }).sort(function (a, b) { return a.p - b.p || (a.to < b.to ? -1 : 1); });
      g.miss = g.v[1] - g.v[0];
      g.text = [titleOf(g)].concat(g.files.concat(g.inc).map(function (x) { return x.to; }), g.bad.map(function (x) { return x.t.map(function (t) { return say(t) + " " + placesOf(t).map(function (q) { return [q.s, q.c, q.n && nameOf(q.n)].filter(Boolean).join(" "); }).join(" "); }).join(" "); })).join(" ");
      return g;
    }).sort(function (a, b) { return !a.bad.length - !b.bad.length || (a.p === null) - (b.p === null) || (a.p - b.p) || (titleOf(a).toLowerCase() < titleOf(b).toLowerCase() ? -1 : 1); });
  }
  // except: the filter a chart leaves out.
  function feats(except) {
    var scope = scopeOf(except), k = L("en", "es") + "|" + JSON.stringify(scope);
    return MADE[k] || (MADE[k] = build(scope));
  }
  var titleOf = function (g) { return g.k === NONE ? L("In no feature", "Sin funcionalidad") : g.n; };
  var inScope = function () { var o = scopeOf(); return rows.filter(function (x) { return fits(x, o); }); };

  // ---------- What each gap means ----------
  var placesOf = function (t) { return t[6] || (t[4] || []).map(function (l) { return { l: l }; }); };
  var nameOf = function (id) { var n = byId[id], a = n && n.at; return a && a.path !== undefined ? (a.method ? a.method + " " : "") + a.path : n ? n.n : id; };
  // kind: [what happens (one, several), what cannot be taken for granted, what has to be done]. n: how many.
  function words(k, n) {
    var W = {
      unresolved: [plural(n, L("call goes to an unknown method", "llamada va a un método que no se sabe cuál es"), L("calls go to an unknown method", "llamadas van a métodos que no se sabe cuáles son")),
        L("The walk stops there: what happens next shows neither in the traceability nor in the impact.", "El recorrido se corta ahí: lo que pasa después no aparece en la trazabilidad ni en el impacto."), L("Say which method it goes to.", "Decir a qué método va.")],
      dispatch: [plural(n, L("call can go to several implementations", "llamada puede ir a varias implementaciones"), L("calls can go to several implementations", "llamadas pueden ir a varias implementaciones")),
        L("Which one runs depends on who calls, and the index could not tell: the walk stops there.", "Cuál se ejecuta depende de quién llama, y el índice no lo pudo saber: el recorrido se corta ahí."), L("Declare which one each caller uses.", "Declarar cuál usa cada uno que llama.")],
      no_target: [plural(n, L("HTTP call reaches no known endpoint", "llamada HTTP no llega a ningún endpoint conocido"), L("HTTP calls reach no known endpoint", "llamadas HTTP no llegan a ningún endpoint conocido")),
        L("It is unknown who handles it: if that service changes, the impact will not say it.", "No se sabe quién la atiende: si ese servicio cambia, el impacto no lo va a decir."), L("Check whether the route was read well, or whether it goes to a third party or to a service that is not indexed.", "Revisar si la ruta se leyó bien, o si va a un tercero o a un servicio que no está indexado.")],
      no_path: [plural(n, L("HTTP call has a route that could not be read", "llamada HTTP tiene una ruta que no se pudo leer"), L("HTTP calls have a route that could not be read", "llamadas HTTP tienen una ruta que no se pudo leer")),
        L("The route is built while the program runs: it is unknown which endpoint it uses.", "La ruta se arma mientras el programa corre: no se sabe qué endpoint usa."), L("Write the route it calls.", "Escribir la ruta a la que llama.")],
      no_page: [plural(n, L("access to a table the brain does not know", "acceso a una tabla que el cerebro no conoce"), L("accesses to tables the brain does not know", "accesos a tablas que el cerebro no conoce")),
        L("That table shows nowhere: neither its columns nor who else uses it.", "Esa tabla no aparece en ningún lado: ni sus columnas ni quién más la usa."), L("Create the table's page.", "Crear la página de la tabla.")],
      no_columns: [plural(n, L("table access does not say which columns it uses", "acceso a una tabla no dice qué columnas usa"), L("table accesses do not say which columns they use", "accesos a tablas no dicen qué columnas usan")),
        L("If a column of these tables changes, the impact will name the table but may leave out this code.", "Si cambia una columna de estas tablas, el impacto nombra la tabla pero puede dejar afuera este código."), L("Teach the index to read the columns here.", "Enseñarle al índice a leer las columnas acá.")],
      unclassified: [plural(n, L("call to a library whose effect is unknown", "llamada a una librería que no se sabe qué hace"), L("calls to libraries whose effect is unknown", "llamadas a librerías que no se sabe qué hacen")),
        L("It may send mail, store files or charge, and it is not said.", "Puede mandar correos, guardar archivos o cobrar, y no se dice."), L("Say what the library does.", "Decir qué hace la librería.")],
      error_path: [L("What only happens when something fails is not told apart", "No se distingue lo que solo pasa cuando algo falla"), L("In this language those calls show as normal steps.", "En este lenguaje esas llamadas figuran como pasos normales."), L("Mark which calls are of the error path.", "Marcar qué llamadas son del camino de error.")],
      no_reach: [plural(n, L("endpoint reaches no table, service or queue", "endpoint no llega a ninguna tabla, servicio ni cola"), L("endpoints reach no table, service or queue", "endpoints no llegan a ninguna tabla, servicio ni cola")),
        L("Either the walk was cut before the data, or the endpoint really uses none (a logout, a health check).", "O el recorrido se cortó antes de los datos, o el endpoint de verdad no usa ninguno (un logout, un chequeo de vida)."), L("Follow it in the code and, if something is missing, declare it.", "Seguirlo en el código y, si falta algo, declararlo.")],
      wrapping: [plural(n, L("endpoint with unknown middleware and guards", "endpoint sin saber su middleware ni sus guardas"), L("endpoints with unknown middleware and guards", "endpoints sin saber su middleware ni sus guardas")), L("It is unknown what validates or authorizes before it.", "No se sabe qué valida o autoriza antes."), L("Declare what wraps them.", "Declarar qué los envuelve.")],
      no_response: [plural(n, L("endpoint does not say what it returns", "endpoint no dice qué devuelve"), L("endpoints do not say what they return", "endpoints no dicen qué devuelven")), L("Contracts shows it without output, and nothing checks what its callers expect.", "Contratos lo muestra sin salida, y nada revisa lo que esperan los que lo llaman."), L("Give it a type in the code, or declare it.", "Darle un tipo en el código, o declararlo.")],
      syntax: [plural(n, L("syntax error", "error de sintaxis"), L("syntax errors", "errores de sintaxis")), L("The file was read only in part: anything after it may be missing.", "El archivo se leyó solo en parte: puede faltar todo lo que sigue."), L("Fix the code.", "Corregir el código.")],
      "import": [plural(n, L("import leads to no file", "import no lleva a ningún archivo"), L("imports lead to no file", "imports no llevan a ningún archivo")), L("What it brings is not linked.", "Lo que trae no quedó unido."), L("Check the path or the alias.", "Revisar la ruta o el alias.")],
      route_path: [plural(n, L("route could not be read", "ruta no se pudo leer"), L("routes could not be read", "rutas no se pudieron leer")), L("Its endpoints may be missing or have another path.", "Sus endpoints pueden faltar o tener otra ruta."), L("Declare the endpoint with its whole path.", "Declarar el endpoint con su ruta completa.")],
      silent_screen: [plural(n, L("screen calls no visible endpoint", "pantalla no llama a ningún endpoint a la vista"), L("screens call no visible endpoint", "pantallas no llaman a ningún endpoint a la vista")), L("It is unknown where its data comes from, or it asks for none.", "No se sabe de dónde salen sus datos, o no pide ninguno."), L("Find how it asks for its data and declare it.", "Buscar cómo pide sus datos y declararlo.")]
    };
    return W[k] || null;
  }
  // Without its kind (data from before), the engine's own text.
  var wordsOf = function (t) { return words(t[5], placesOf(t).length || 1); };
  var say = function (t) { var w = wordsOf(t); return w ? w[0] : t[2]; };

  // ---------- Which endpoints and screens go through a method ----------
  var THROUGH = null, ENTERS = null;
  function indexWalks() {
    THROUGH = {}; ENTERS = {};
    var add = function (ep, w) {
      var c = BRAINS.length > 1 ? BRAINS[brainOfId(ep)].name + "/" : "";
      (w.steps || []).forEach(function (p) {
        var k = c + String(p.evidence).split("#")[0] + "|" + p.symbol, xs = THROUGH[k] = THROUGH[k] || [];
        if (xs.indexOf(ep) < 0) xs.push(ep);
      });
    };
    (D.features || []).forEach(function (f) { (f.walks || []).forEach(function (w) { add(w.endpoint, w); }); });
    Object.keys(D.cross && D.cross.backs || {}).forEach(function (id) { add(id, D.cross.backs[id]); });
    (D.edges || []).forEach(function (e) { if (e.p) (ENTERS[e.p] = ENTERS[e.p] || []).push(e.s); });
  }
  var isA = function (t) { return function (id) { return byId[id] && byId[id].t === t; }; };
  function reachedBy(x, qs) {
    if (!THROUGH) indexWalks();
    var eps = unique([].concat.apply([], qs.map(function (q) { return q.n && isA("endpoint")(q.n) ? [q.n] : q.s ? THROUGH[x.to + "|" + q.s] || [] : []; })));
    var screens = unique([].concat.apply(qs.map(function (q) { return q.n; }).filter(Boolean), eps.map(function (e) { return ENTERS[e] || []; }))).filter(isA("screen"));
    return { eps: eps, screens: screens };
  }

  // ---------- Filter: the shared component (viewer-filters) ----------
  // The gaps in view: with "you", "agent" or a link chosen, only those are shown and requested.
  var shown = function (t) { return (!S.signal || t[0] === S.signal) && (S.group !== "you" || t[1] === 1) && (S.group !== "agent" || t[1] === 0); };
  var some = function (f) { return function (g) { return g.bad.some(f); }; };
  // ---------- Charts ----------
  // Over the files of the features in the list, each file once. Each one leaves out its own filter, to choose another bar.
  var filesOf = function (gs) { return unique([].concat.apply([], gs.map(function (g) { return g.files; }))); };
  var gapsIn = function (v) { return v[1] > v[0] ? plural(v[1] - v[0], L("gap", "hueco"), L("gaps", "huecos")) : L("no gaps", "sin huecos"); };
  // One bar per value: how much of what was seen in its files was followed.
  function panelBy(field, keys, label) {
    return function (gs, api) {
      var xs = filesOf(gs), by = {};
      xs.forEach(function (x) { var k = SCOPE[field](x); (by[k] = by[k] || []).push(x); });
      return keys(by).map(function (k) {
        var theirs = by[k] || [], v = sumOf(theirs, ORDER_SIGNAL), p = pct(v), set = {};
        if (p === null) return '<p class="fd-none"><strong>' + esc(label(k)) + "</strong> · " + (theirs.length ? files(theirs.length) + L(" with nothing to follow", " sin nada que seguir") : L("no file matches the other filters", "ningún archivo coincide con los demás filtros")) + "</p>";
        set[field] = k;
        return api.bar(esc(label(k)) + " <small>" + files(theirs.length) + "</small>", p, num(p) + "% · " + gapsIn(v), set, S[field] === k, tone(p), label(k) + ": " + files(theirs.length) + ", " + num(v[0]) + L(" of ", " de ") + num(v[1]) + L(" followed", " seguidas"));
      }).join("") || api.empty();
    };
  }
  var byFiles = function (by) { return Object.keys(by).sort(function (a, b) { return by[b].length - by[a].length || (a < b ? -1 : 1); }); };
  function panelSignals(gs, api) {
    var xs = filesOf(gs);
    if (!xs.length) return api.empty();
    var out = ORDER_SIGNAL.map(function (s) {
      var v = sumOf(xs, [s]), p = pct(v);
      return p === null ? "" : api.bar(SIGNAL(s), p, num(p) + "% · " + gapsIn(v), { signal: s }, S.signal === s, tone(p), SIGNAL(s) + ": " + MEASURES(s));
    }).join("");
    return out || '<p class="fd-none">' + L("These files have nothing to follow.", "Estos archivos no tienen nada que seguir.") + "</p>";
  }
  function panelRange(gs, api) {
    var xs = filesOf(gs), of = xs.map(stretch), max = 1;
    if (!xs.length) return api.empty();
    var counts = SEGMENTS.map(function (t) { var n = of.filter(function (k) { return k === segId(t); }).length; if (n > max) max = n; return n; });
    return SEGMENTS.map(function (t, i) { return api.bar(segId(t) + "%", (100 * counts[i]) / max, files(counts[i]), { range: segId(t) }, S.range === segId(t), tone(t[0])); }).join("");
  }
  var brainName = function (v) { return BRAINS[Number(v)] ? BRAINS[Number(v)].name : v; };
  // The options of a filter that chooses files, with how many each has.
  var optionsBy = function (field, label) { return function () { var by = {}; rows.forEach(function (x) { var k = SCOPE[field](x); (by[k] = by[k] || []).push(x); }); return byFiles(by).map(function (k) { return [k, label(k), by[k].length]; }); }; };
  var same = function (k) { return k; }, yes = function () { return true; };

  var CFG = {
    pre: "fd", key: "flowbrain.fidelity.features", unit: function () { return L(["feature", "features"], ["funcionalidad", "funcionalidades", "f"]); }, all: function () { return L("all the features", "todas las funcionalidades"); },
    items: feats,
    // The code of no feature is one more row, not a feature.
    countItem: function (gs) {
      var n = gs.filter(function (g) { return g.k !== NONE; }).length, code = L("the code of no feature", "el código sin funcionalidad");
      return (n || n === gs.length ? plural(n, L("feature", "funcionalidad"), L("features", "funcionalidades")) : "") + (n < gs.length ? (n ? L(" and ", " y ") : "") + code : "");
    },
    groups: [
      { id: "", label: function () { return L("All", "Todas"); } },
      { id: "gaps", label: function () { return L("With gaps", "Con huecos"); }, es: function (g) { return g.bad.length > 0; } },
      { id: "you", label: function () { return L("You resolve it", "Lo resolvés vos"); }, word: function () { return L("what you resolve", "lo que resolvés vos"); }, es: some(forYou), hideEmpty: true },
      { id: "agent", label: function () { return L("The agent resolves it", "Lo resuelve el agente"); }, word: function () { return L("what the agent resolves", "lo que resuelve el agente"); }, es: some(forAgent), hideEmpty: true },
      { id: "complete", label: function () { return L("Complete", "Completas"); }, es: function (g) { return g.p !== null && !g.bad.length; } },
      { id: "unmeasured", label: function () { return L("Nothing to follow", "Sin nada que seguir"); }, es: function (g) { return g.p === null; }, hideEmpty: true }
    ],
    find: { ph: function () { return L("Search a feature, a file, a method, a table or an endpoint…", "Buscar una funcionalidad, un archivo, un método, una tabla o un endpoint…"); }, text: function (g) { return g.text; } },
    fields: [
      // Choosing a brain leaves each feature with its part in it.
      { id: "brain", label: function () { return L("Brain", "Cerebro"); }, only: function () { return BRAINS.length > 1; }, of: function (g) { return g.cs; }, test: yes, own: function () { return L("the chosen brain", "el cerebro elegido"); },
        values: function () { return BRAINS.map(function (c, i) { return [i, c.name]; }); },
        labelOf: brainName, word: function (v) { return L("brain ", "cerebro ") + brainName(v); } },
      { id: "language", label: function () { return L("File type", "Tipo de archivo"); }, of: function () { return ""; }, test: yes, own: function () { return L("the chosen type", "el tipo elegido"); }, values: optionsBy("language", same), word: function (v) { return L("type ", "tipo ") + v; } },
      { id: "layer", label: function () { return L("Layer", "Capa"); }, all: function () { return L("All", "Todas"); }, of: function () { return ""; }, test: yes, own: function () { return L("the chosen layer", "la capa elegida"); }, values: optionsBy("layer", layer), word: function (v) { return L("layer ", "capa ") + layer(v); } },
      { id: "range", label: function () { return L("Followed", "Seguido"); }, of: function () { return ""; }, test: yes, own: function () { return L("the chosen range", "el rango elegido"); }, word: function (v) { return L("files followed " + v + "%", "archivos seguidos " + v + " %"); },
        values: function () { return SEGMENTS.map(function (t) { return [segId(t), segId(t) + "%", rows.filter(function (x) { return stretch(x) === segId(t); }).length]; }).filter(function (o) { return o[2]; }); } },
      { id: "signal", label: function () { return L("Link with gaps", "Eslabón con huecos"); }, all: function () { return L("Any", "Cualquiera"); }, own: function () { return L("the chosen link", "el eslabón elegido"); }, of: function () { return ""; },
        test: function (g, v) { return g.bad.some(function (x) { return x.t.some(function (t) { return t[0] === v; }); }); }, word: function (v) { return L("gaps in “" + SIGNAL(v) + "”", "huecos en «" + SIGNAL(v) + "»"); },
        values: function () { return ORDER_SIGNAL.filter(function (s) { return rows.some(function (x) { return x.s[s] && x.s[s][1]; }); }).map(function (s) { return [s, SIGNAL(s)]; }); } }
    ],
    panels: [
      { title: function () { return L("By brain", "Por cerebro"); }, except: "brain", only: function () { return BRAINS.length > 1; }, html: panelBy("brain", function () { return BRAINS.map(function (c, i) { return String(i); }); }, brainName) },
      { title: function () { return L("By file type", "Por tipo de archivo"); }, except: "language", html: panelBy("language", byFiles, same) },
      { title: function () { return L("By layer", "Por capa"); }, except: "layer", html: panelBy("layer", byFiles, layer) },
      { title: function () { return L("By link", "Por eslabón"); }, except: "signal", html: panelSignals },
      { title: function () { return L("Files by how much was followed", "Archivos según cuánto se siguió"); }, except: "range", html: panelRange }
    ],
    figures: function () {
      var xs = inScope(), v = sumOf(xs, ORDER_SIGNAL), p = pct(v), gs = feats().filter(function (g) { return g.k !== NONE; }), bad = gs.filter(function (g) { return g.bad.length; }).length, full = gs.filter(function (g) { return g.p !== null && !g.bad.length; }).length;
      return [
        [p === null ? "—" : num(p) + "%", L("of what it saw, followed to the end", "de lo que vio, seguido hasta el final"), p === null ? "" : tone(p)],
        [v[1] - v[0], L("gaps, in " + files(xs.filter(function (x) { return x.t.length; }).length), "huecos, en " + files(xs.filter(function (x) { return x.t.length; }).length)), v[1] > v[0] ? "var(--attention)" : "var(--good)"],
        [bad, L("features with gaps", "funcionalidades con huecos"), bad ? "var(--attention)" : "", "gaps"],
        [full, L("features complete", "funcionalidades completas"), full ? "var(--good)" : "", "complete"]
      ];
    },
    onChange: function (all) { refresh(all); }
  };
  fl = window.filtersBrain.create(CFG);
  S = fl.S();
  if (S.brain !== "" && !BRAINS[Number(S.brain)]) S.brain = "";
  // The open features, kept while the tab lives.
  var OPEN = {}, KEY_OPEN = "flowbrain.fidelity.open";
  try { OPEN = JSON.parse(typeof sessionStorage !== "undefined" && sessionStorage.getItem(KEY_OPEN) || "{}") || {}; } catch (e) { /* no storage */ }
  function save() { fl.save(); try { if (typeof sessionStorage !== "undefined") sessionStorage.setItem(KEY_OPEN, JSON.stringify(OPEN)); } catch (e) { /* no storage */ } }

  // ---------- The "fidelity" type of the agent request (viewer-request, dec. 231) ----------
  // One item per file, with its gaps:
  // { type: "fidelity", k: the file as the viewer sees it, brain, repo, data: { a, brain, file, p, t: [[relation, what happens, lines]] } }.
  // The gaps of a file that are requested: the ones in view with the filters (sigs: those of an already requested item, when bringing it up to date).
  var gapsRequested = function (x, sigs) { return x.t.filter(function (t) { return sigs ? sigs.indexOf(t[0]) >= 0 : shown(t); }).map(function (t) { return [t[0], t[2], t[4]]; }); };
  function entryOf(x, sigs) {
    var p = parts(x);
    return { type: "fidelity", k: x.to, brain: brainOf(x), repo: p.repo, data: { to: x.to, brain: brainOf(x), file: idServer(x), p: x.p, t: gapsRequested(x, sigs) } };
  }
  var keyServer = function (d) { return d.brain + "|" + d.file; };
  // The text for any agent: the same plan flowbrain fidelity --plan builds (rules, how each thing is resolved,
  // files with their gaps and closing; each run of the batch is built by the server with fidelityPlan). It is an instruction
  // for the model: always in English, whatever the viewer's language. ds: the items' data.
  function textOfPlan(ds) {
    var con = ds.filter(function (d) { return d.t.length; }).sort(function (a, b) { return a.p - b.p || (a.to < b.to ? -1 : 1); });
    if (!con.length) return "";
    var used = ORDER_SIGNAL.filter(function (s) { return con.some(function (d) { return d.t.some(function (t) { return t[0] === s; }); }); });
    var out = ["# Fidelity plan", "",
      "Goal: bring the fidelity score of " + con.length + " " + (con.length === 1 ? "file" : "files") + " in the FlowBrain index to 100 (today they average " + average(con) + "). The score measures how much of what is in each file ended up linked in the graph."];
    if (BRAINS.length > 1) out.push("", "Each file is given as brain/repo:path. What you declare goes in that brain's folder.");
    out.push("", "## Rules", "");
    F.plan.rules.forEach(function (r) { out.push("- " + r); });
    out.push("", "## How to resolve each thing", "");
    used.forEach(function (s) { out.push("- **" + s + "**: " + F.plan.as[s]); });
    out.push("", "## Files");
    con.forEach(function (d) {
      out.push("", "### " + d.to + " (" + d.p + "/100)");
      d.t.forEach(function (t) { out.push("- [ ] " + t[0] + ": " + t[1] + (t[2].length ? " (" + lines(t[2], true) + ")" : "") + "."); });
    });
    out.push("", "## When done", "");
    F.plan.closing.forEach(function (c, i) { out.push((i + 1) + ". " + c); });
    return out.join("\n") + "\n";
  }
  // What each light-blue button adds, according to its data-k: "a|<file>", "f|<feature>" or "l|" (the filtered list).
  function xsOfButton(k, memo) {
    if (!k) return [];
    var ofList = function () { return unique([].concat.apply([], fl.filter().map(function (g) { return g.bad; }))); };
    var xs = k.indexOf("a|") === 0 ? [byFile(k.slice(2))].filter(Boolean) : k.indexOf("f|") === 0 ? (feats().filter(function (g) { return g.k === k.slice(2); })[0] || { bad: [] }).bad : k === "l|" ? (memo ? memo.l || (memo.l = ofList()) : ofList()) : [];
    return xs.filter(function (x) { return gapsRequested(x).length; });
  }
  var buttonAdd = function (k, xs, et) { return PD.button({ type: "fidelity", k: k, et: et, keys: xs.map(function (x) { return x.to; }) }); };
  // How many runs the server builds: per brain and repo, of up to RUN files.
  function batchesOfList(ds) {
    var g = {}, n = 0;
    ds.forEach(function (d) { var k = d.brain + "|" + d.file.split(":")[0]; g[k] = (g[k] || 0) + 1; });
    Object.keys(g).forEach(function (k) { n += Math.ceil(g[k] / BATCH); });
    return n;
  }
  if (F) PD.register("fidelity", {
    get name() { return L("Files to bring to 100", "Archivos a llevar a 100"); },
    unit: ["file", "files", "archivo", "archivos"],
    root: root,
    keys: function (k, memo) { return xsOfButton(k, memo).map(function (x) { return x.to; }); },
    items: function (k) { return xsOfButton(k).map(function (x) { return entryOf(x); }); },
    repaint: function () { if (document.getElementById("fd-list")) paintList(); },
    order: function (a, b) { return a.data.p - b.data.p || (a.k < b.k ? -1 : 1); },
    summary: function (es) {
      var n = es.reduce(function (s, e) { return s + e.data.t.length; }, 0), ds = es.map(function (e) { return e.data; });
      return [L(plural(n, "gap", "gaps") + " to resolve · average score " + average(ds), plural(n, "falta", "faltas") + " por resolver · puntaje promedio " + average(ds)),
        PD.agent && es.length ? L("In " + plural(batchesOfList(ds), "batch", "batches") + " of up to " + BATCH + " files of the same repo; after each one, the brain is reindexed and the score measured", "En " + plural(batchesOfList(ds), "tanda", "tandas") + " de hasta " + BATCH + " archivos de un mismo repo; después de cada una se reindexa el cerebro y se mide el puntaje") : ""];
    },
    cost: function (mo) { return typeof mo.costByFidelityUsd === "number" ? mo.costByFidelityUsd : null; },
    run: function (es) {
      return { type: "fidelity", files: es.map(function (e) { var d = e.data; return { brain: d.brain, file: d.file, score: d.p, tasks: d.t.map(function (t) { return { signal: t[0], what: t[1], lines: t[2] }; }) }; }) };
    },
    md: { file: "fidelity-plan.md", text: function (es) { return textOfPlan(es.map(function (e) { return e.data; })); } },
    key: function (it) { return keyServer(it.data); },
    batch: { list: "files", key: keyServer },
    tracking: {
      asking: function (n, repos) { return L("Bringing " + plural(n, "file", "files") + " to 100 in " + plural(repos, "repo", "repos"), "Llevando " + plural(n, "archivo", "archivos") + " a 100 en " + plural(repos, "repo", "repos")); },
    },
    // The card: the file, its score, what it lacks (by relation, with its lines) and the brain.
    card: function (it) {
      var d = it.data, x = byFile(d.to), ps = x ? parts(x) : { path: d.file, repo: "" };
      var gaps = d.t.map(function (t) { return '<span class="chip" title="' + esc(t[1]) + '">' + esc(SIGNAL(t[0])) + (t[2].length ? " · " + lines(t[2]) : "") + "</span>"; }).join("");
      return '<p class="sp-text"><code>' + esc(ps.path) + "</code>" + (ps.repo ? " <small>" + esc(ps.repo) + "</small>" : "") + "</p>" +
        '<div class="chips"><span class="chip" style="color:' + tone(d.p) + ";border-color:" + tone(d.p) + '" title="' + L("Fidelity score", "Puntaje de fidelidad") + '">' + d.p + "/100</span>" + gaps +
        (BRAINS.length > 1 ? '<span class="chip sp-brain" title="' + L("Brain", "Cerebro") + '">' + esc(d.brain) + "</span>" : "") + "</div>";
    }
  });
  // ---------- The code of a gap ----------
  // It is in the person's folder: without a server only its place is said.
  var BU = { blk: {}, ctx: {}, pk: { k: "", from: 0, to: 0, at: 0, note: "" }, pkMsg: null };
  var blocks = ED && window.codeBlocks ? window.codeBlocks.create({
    ui: function () { return BU; },
    id: function (o) { return "fidelity|" + o.brain; },
    load: function (o) { return request("GET", "/api/specs/code?brain=" + encodeURIComponent(o.brain) + "&file=" + encodeURIComponent(o.file) + (o.line ? "&line=" + o.line : "")); },
    live: function () { return function () { return true; }; },
    editable: function (o, c) { return c && c.d && c.d.editable || null; },
    about: function (d) { return d.editable && d.editable.branch ? '<span class="ch-soft">' + L("Your folder, branch ", "Tu carpeta, rama ") + "<code>" + esc(d.editable.branch) + "</code></span>" : ""; },
    noBranch: function () { return L("The folder of this code is on no branch, and the agent writes in the active one: switch to a branch to ask for it.", "La carpeta de este código no está en ninguna rama, y el agente escribe en la que esté activa: activá una para pedirlo."); },
    recheck: function (o, end) { end(null); }
  }) : null;
  var lastOf = function (path) { return path.slice(path.lastIndexOf("/") + 1); };
  // A place with its name: the name opens the box with its code.
  function place(k, x, line, label, rule) {
    var p = parts(x), brain = brainOf(x), short = lastOf(p.path) + (line ? ":" + line : ""), name = label ? "<code>" + esc(label) + "</code>" : "<code>" + esc(short) + "</code>";
    if (!blocks || !brain) return { name: name + (label ? " <small>" + esc(short) + "</small>" : ""), box: "" };
    var file = p.repo + ":" + p.path, o = { k: k, path: p.path, file: file, line: line || null, mark: line || null, ref: file, brain: brain, rule: rule, name: true, label: name };
    return { name: blocks.button(o) + (label ? " <small>" + esc(short) + "</small>" : ""), box: blocks.box(o) };
  }
  var cardOf = function (id) { return byId[id] ? '<a href="' + (isA("feat")(id) ? "#/f/" : isA("screen")(id) ? "#/p/" : isA("endpoint")(id) ? "#/contracts/" : "#/n/") + encodeURIComponent(id) + '">' + esc(nameOf(id)) + "</a>" : esc(id); };

  // ---------- The list ----------
  // From the screen to the data: how much of each link was followed. Only the ones the feature has.
  function chain(xs) {
    return '<span class="fd-chain">' + CHAIN.map(function (e) {
      var v = sumOf(xs, e[1]), cls = v[0] >= v[1] ? "ok" : pct(v) < 40 ? "no" : "missing";
      if (!v[1]) return "";
      var title = e[1].filter(function (s) { return sumOf(xs, [s])[1]; }).map(function (s) { var w = sumOf(xs, [s]); return SIGNAL(s) + ": " + num(w[0]) + L(" of ", " de ") + num(w[1]) + " (" + MEASURES(s) + ")"; }).join(" · ");
      return '<span class="fd-state ' + cls + '" title="' + esc(title) + '">' + L(e[0][0], e[0][1]) + (cls !== "ok" ? " " + num(pct(v)) + "%" : "") + "</span>";
    }).filter(Boolean).join('<span class="fd-sep" aria-hidden="true">›</span>') + "</span>";
  }
  function actionName(g, x, t) {
    if (t[1] !== 1) return '<span class="fd-who">' + L("The agent resolves it", "Lo resuelve el agente") + "</span>";
    if (!ED || (t[0] !== "calls" && t[0] !== "http")) return '<span class="fd-who you">' + L("You resolve it", "Lo resolvés vos") + "</span>";
    // In which feature it was opened: a file of two of them shows its questions once.
    var a = ' data-a="' + esc(x.to) + '" data-in="' + esc(g.k) + '"', on = function (que) { return open && open.g === g.k && open.to === x.to && open.what === que ? " on" : ""; };
    if (t[0] === "calls") return '<button type="button" class="button' + on("calls") + '" data-action="resolve" data-what="calls"' + a + ">" + L("Choose target", "Elegir destino") + "</button>";
    return '<button type="button" class="button' + on("http") + '" data-action="resolve" data-what="http"' + a + ">" + L("Write the route", "Escribir la ruta") + "</button>";
  }
  function gapHtml(g, x, t, i) {
    var w = wordsOf(t), qs = placesOf(t), id = g.k + "|" + x.to + "|" + i, r = reachedBy(x, qs), rule = say(t);
    // Each place once: several accesses on the same line say all their tables together.
    var by = {}, order = [];
    qs.forEach(function (q) { var k = q.l === undefined ? "n" + q.n : "l" + q.l; if (!by[k]) { by[k] = { q: q, about: [] }; order.push(k); } if (q.n) by[k].about.push(cardOf(q.n)); else if (q.c) by[k].about.push("<code>" + esc(q.c) + "</code>"); });
    var where = order.map(function (k, j) {
      var y = by[k], about = unique(y.about).join(", ");
      if (y.q.l === undefined) return "<li>" + about + "</li>";
      var p = place("g|" + id + "|" + j, x, y.q.l, y.q.s || "", rule);
      return "<li>" + p.name + (about ? " <small>→</small> " + about : "") + p.box + "</li>";
    }).join("");
    var ends = [r.eps.filter(function (e) { return !qs.some(function (q) { return q.n === e; }); }).map(cardOf), r.screens.filter(function (e) { return !qs.some(function (q) { return q.n === e; }); }).map(cardOf)];
    var lead = [ends[0].length ? plural(ends[0].length, "endpoint", "endpoints") : "", ends[1].length ? plural(ends[1].length, L("screen", "pantalla"), L("screens", "pantallas")) : ""].filter(Boolean).join(L(" and ", " y "));
    var links = (ends[0].length ? "<p>" + "Endpoints: " + ends[0].join(", ") + "</p>" : "") + (ends[1].length ? "<p>" + L("Screens: ", "Pantallas: ") + ends[1].join(", ") + "</p>" : "");
    var file = place("f|" + id, x, null, "", rule);
    return '<div class="fd-gap"><p class="fd-says"><b>' + (w ? esc(w[0]) : withCode(t[2])) + "</b> <small>" + L("in ", "en ") + "</small>" + file.name + "</p>" + file.box +
      (w ? '<p class="fd-note">' + esc(w[1]) + "</p>" : "") + (where ? '<ul class="fd-places">' + where + "</ul>" : "") +
      (lead ? '<details class="fd-through"><summary>' + L("It shows in ", "Se nota en ") + lead + "</summary>" + links + "</details>" : "") +
      '<div class="fd-task"><p class="fd-note">' + (w ? esc(w[2]) : withCode(t[3])) + '</p><div class="fd-actions">' + actionName(g, x, t) + (gapsRequested(x).length ? buttonAdd("a|" + x.to, [x], L("Request this file", "Pedir este archivo")) : "") + "</div></div>" +
      (open && open.g === g.k && open.to === x.to && open.what === t[0] && t[1] === 1 ? panel(x) : "") + "</div>";
  }
  function messageOf(x) {
    if (!MSG || MSG.to !== x.to) return "";
    return '<p class="fd-msg' + (MSG.error ? " error" : "") + '">' + esc(MSG.text) + (MSG.apply ? ' <button type="button" class="button" data-action="apply" data-brain="' + esc(MSG.apply) + '">' + L("Reindex " + esc(MSG.apply) + " now", "Reindexar " + esc(MSG.apply) + " ahora") + "</button>" : "") + (MSG.reload ? ' <button type="button" class="button" data-action="reload">' + L("See the new measure", "Ver la medida nueva") + "</button>" : "") + "</p>";
  }
  function gapsHtml(g) {
    if (!g.bad.length) return g.p === null ? "" : '<p class="fd-ok">' + L("Complete: everything the index saw in this code was followed to the end.", "Completa: todo lo que el índice vio en este código lo siguió hasta el final.") + "</p>";
    // From the screen to the data, like the chain above.
    var out = CHAIN.map(function (e) {
      var xs = g.bad.filter(function (x) { return x.t.some(function (t) { return e[1].indexOf(t[0]) >= 0 && shown(t); }); });
      if (!xs.length) return "";
      var v = sumOf(g.files, e[1]);
      return "<h4>" + L(e[0][0], e[0][1]) + " <small>" + L(num(v[0]) + " of " + num(v[1]) + " followed", num(v[0]) + " de " + num(v[1]) + " seguidas") + "</small></h4>" + xs.map(function (x) {
        return x.t.map(function (t, i) { return e[1].indexOf(t[0]) >= 0 && shown(t) ? gapHtml(g, x, t, i) : ""; }).join("") + messageOf(x);
      }).join("");
    }).join("");
    return "<h3>" + L("What you can't take for granted", "Qué no podés dar por cierto") + "</h3>" + (out || '<p class="fd-note">' + L("Its gaps do not match the filters.", "Sus huecos no coinciden con los filtros.") + "</p>");
  }
  function originHtml(xs) {
    var o = {}, n = 0;
    xs.forEach(function (x) { Object.keys(x.o || {}).forEach(function (k) { o[k] = (o[k] || 0) + x.o[k]; n += x.o[k]; }); });
    if (!n) return "";
    var share = function (ks) { return Math.round((100 * ks.reduce(function (s, k) { return s + (o[k] || 0); }, 0)) / n); }, sure = share(["parser", "curated", "profile"]), said = share(["extractor"]);
    return "<h3>" + L("How it knows the rest", "Cómo sabe el resto") + "</h3><p>" + L("<b>" + sure + "%</b> was read from the code", "El <b>" + sure + "%</b> lo leyó del código") + (said ? L(", <b>" + said + "%</b> was declared by a project extractor", ", el <b>" + said + "%</b> lo declaró un extractor del proyecto") : "") + (100 - sure - said > 0 ? L(" and <b>" + (100 - sure - said) + "%</b> was deduced from the text or by name", " y el <b>" + (100 - sure - said) + "%</b> lo dedujo del texto o por el nombre") : "") + ".</p>" +
      '<p class="fd-note">' + (said ? L("An extractor is a program a model wrote for this project: FlowBrain checks that the line it quotes exists, not its reasoning. ", "Un extractor es un programa que escribió un modelo para este proyecto: FlowBrain comprueba que la línea que cita exista, no su razonamiento. ") : "") + L("In detail: ", "En detalle: ") + esc(origins(o)) + ".</p>";
  }
  function filesHtml(g) {
    var none = g.inc.filter(function (x) { return x.m !== 1; }), types = g.inc.filter(function (x) { return x.m === 1; });
    var li = function (x, says) { var q = place("l|" + g.k + "|" + x.to, x, null, parts(x).path, titleOf(g)); return "<li>" + q.name.replace(/ <small>[^<]*<\/small>$/, "") + " <small>" + says + "</small>" + q.box + "</li>"; };
    var block = function (title, note, xs, says) { return xs.length ? '<details class="fd-through"><summary>' + title + "</summary>" + (note ? '<p class="fd-note">' + note + "</p>" : "") + '<ul class="fd-places">' + xs.slice().sort(function (a, b) { return a.to < b.to ? -1 : 1; }).map(function (x) { return li(x, says(x)); }).join("") + "</ul></details>" : ""; };
    var brainSays = function (x) { return BRAINS.length > 1 ? esc(brainOf(x)) : ""; };
    return "<h3>" + L("Its files", "Sus archivos") + " <small>" + num(g.files.length + g.inc.length) + "</small></h3>" +
      block(files(g.files.length) + L(" with relations to follow", " con relaciones para seguir"), "", g.files, function (x) { var v = sumOf([x], ORDER_SIGNAL); return (BRAINS.length > 1 ? esc(brainOf(x)) + " · " : "") + num(v[0]) + L(" of ", " de ") + num(v[1]) + L(" followed", " seguidas"); }) +
      block(files(types.length) + L(" with code but nothing to follow", " con código pero nada que seguir"), L("No calls, tables, endpoints or screens: usually types, constants or markup. They neither add nor subtract. If one of them does something, the index is missing it.", "Sin llamadas, tablas, endpoints ni pantallas: suelen ser tipos, constantes o maquetado. No suman ni restan. Si alguno hace algo, el índice se lo está perdiendo."), types, brainSays) +
      block(files(none.length) + L(" where the index saw nothing", " donde el índice no vio nada"), L("No functions, classes or types of their own: usually files that only re-export, configuration or data. They neither add nor subtract.", "Sin funciones, clases ni tipos propios: suelen ser archivos que solo reexportan, configuración o datos. No suman ni restan."), none, brainSays);
  }
  function bodyHtml(g) {
    var to = g.k === NONE ? '<a href="#/unassigned">' + L("Assign them to a feature", "Asociarlos a una funcionalidad") + "</a>"
      : g.ids.map(function (id) { var c = BRAINS.length > 1 && g.ids.length > 1 && BRAINS[brainOfId(id)] ? " (" + esc(BRAINS[brainOfId(id)].name) + ")" : ""; return '<a href="#/f/' + encodeURIComponent(id) + '">' + L("Its card", "Su ficha") + c + '</a><a href="#/specs/' + encodeURIComponent(id) + '">' + L("Its specifications", "Sus especificaciones") + c + "</a>"; }).join("");
    var con = xsOfButton("f|" + g.k);
    return '<div class="fd-open">' + (g.k === NONE ? '<p class="fd-note">' + L("Code that belongs to no feature: shared pieces, configuration, or something still to assign.", "Código que no es de ninguna funcionalidad: piezas compartidas, configuración, o algo que falta asociar.") + "</p>" : "") +
      "<section>" + gapsHtml(g) + (con.length > 1 ? '<div class="fd-actions fd-all">' + buttonAdd("f|" + g.k, con, L("Request the " + num(con.length) + " files", "Pedir los " + num(con.length) + " archivos")) + "<small>" + L("Everything this feature is missing", "Todo lo que le falta a esta funcionalidad") + "</small></div>" : "") + "</section>" +
      (originHtml(g.files) ? "<section>" + originHtml(g.files) + "</section>" : "") + "<section>" + filesHtml(g) + "</section>" + '<p class="ct-more">' + to + "</p></div>";
  }
  function rowHtml(g, i) {
    var on = !!OPEN[g.k], chips = BRAINS.length > 1 ? g.cs.map(function (c) { return BRAINS[c] ? '<span class="chip">' + esc(BRAINS[c].name) + "</span>" : ""; }).join("") : "";
    return '<li class="fd-feat"><button type="button" class="fd-featrow" id="fd-f-' + i + '" data-action="open" data-k="' + esc(g.k) + '" aria-expanded="' + on + '"><span class="fd-name">' + (on ? "▾ " : "▸ ") + "<b>" + esc(titleOf(g)) + "</b>" + chips + "</span>" +
      (g.files.length ? chain(g.files) : '<span class="fd-note">' + (g.inc.length ? L("Its files have no relations to follow", "Sus archivos no tienen relaciones para seguir") : L("None of its files is in the index", "Ninguno de sus archivos está en el índice")) + "</span>") +
      '<span class="fd-sum">' + (g.p === null ? "" : '<b style="color:' + tone(g.p) + '">' + num(g.p) + "%</b> <small>" + L(num(g.v[0]) + " of " + num(g.v[1]), num(g.v[0]) + " de " + num(g.v[1])) + "</small>") + (g.miss ? '<span class="ct-tag">' + plural(g.miss, L("gap", "hueco"), L("gaps", "huecos")) + "</span>" : "") + "</span></button>" + (on ? bodyHtml(g) : "") + "</li>";
  }

  // ---------- Editing ----------
  // "brain/feat-x" → "feat-x": the server knows the brain's ids, without the viewer's prefix.
  var idLocal = function (x, id) { var c = brainOf(x); return c && id.indexOf(c + "/") === 0 ? id.slice(c.length + 1) : id; };
  function request(method, path, bodyContent) {
    return fetch(path, { method: method, headers: bodyContent ? { "content-type": "application/json", "x-flowbrain-token": ED.token } : { "x-flowbrain-token": ED.token }, body: bodyContent ? JSON.stringify(bodyContent) : undefined })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || L("the server responded ", "el servidor respondió ") + r.status); return j; }); });
  }
  function panel(x) {
    if (!DET) return '<div class="fd-edit"><p class="empty">' + L("Reading the file…", "Leyendo el archivo…") + "</p></div>";
    var html = "";
    if (open.what === "calls") {
      html = DET.calls.length ? DET.calls.map(function (l) {
        var where = '<p class="fd-where">L' + l.line + " · " + L("in <code>" + esc(l.from) + "</code> there is a call to <code>" + esc(l.call) + "</code>. Where does it go?", "en <code>" + esc(l.from) + "</code> se llama a <code>" + esc(l.call) + "</code>. ¿A cuál va?") + "</p>";
        var short = function (k) { var i = k.lastIndexOf("#"); return esc(k.slice(i + 1)) + " <small>" + esc(k.slice(k.indexOf(":") + 1, i)) + "</small>"; };
        if (l.candidates.length && l.candidates.length <= 6) {
          return '<div class="fd-question">' + where + '<div class="fd-options">' + l.candidates.map(function (k) { return '<button type="button" class="button" data-action="declare-call" data-line="' + l.line + '" data-toward="' + esc(k) + '">' + short(k) + "</button>"; }).join("") + "</div></div>";
        }
        var target = l.candidates.length
          ? '<select id="fd-l-' + l.line + '" aria-label="' + L("Which method it goes to", "A qué método va") + '">' + l.candidates.map(function (k) { var i = k.lastIndexOf("#"); return '<option value="' + esc(k) + '">' + esc(k.slice(i + 1)) + " · " + esc(k.slice(k.indexOf(":") + 1, i)) + "</option>"; }).join("") + "</select>"
          : '<input id="fd-l-' + l.line + '" type="search" placeholder="' + L("repo:path/File.ext#Class.method", "repo:ruta/Archivo.ext#Clase.metodo") + '" aria-label="' + L("Which method it goes to", "A qué método va") + '" autocomplete="off">';
        return '<div class="fd-question">' + where + (l.candidates.length ? "" : '<p class="fd-note">' + L("The index found no candidates with that name: write it, or leave it to the agent with «Request».", "El índice no encontró candidatos con ese nombre: escribilo, o dejáselo al agente con «Pedir».") + "</p>") + '<div class="fd-line">' + target + '<button type="button" class="button" data-action="declare-call" data-line="' + l.line + '">' + L("Declare", "Declarar") + "</button></div></div>";
      }).join("") : '<p class="fd-note">' + L("No unresolved calls left in this file.", "Ya no quedan llamadas sin resolver en este archivo.") + "</p>";
    } else {
      html = DET.http.length ? DET.http.map(function (h) {
        if (!h.from) return '<p class="fd-note">L' + h.line + ": " + L("it is not inside a function, so it cannot be declared here. Leave it to the agent with «Request».", "no está dentro de una función, así que no se puede declarar acá. Dejáselo al agente con «Pedir».") + "</p>";
        return '<div class="fd-question"><p class="fd-where">L' + h.line + " · " +
          L("in <code>" + esc(h.from) + "</code> there is a <code>" + esc(h.method) + "</code>" + (h.base ? " to <code>" + esc(h.base) + "</code>" : "") + ". Which route does it call?", "en <code>" + esc(h.from) + "</code> hay un <code>" + esc(h.method) + "</code>" + (h.base ? " a <code>" + esc(h.base) + "</code>" : "") + ". ¿A qué ruta llama?") + '</p><div class="fd-line">' +
          '<input id="fd-h-r-' + h.line + '" type="search" placeholder="' + L("/orders/{id}", "/pedidos/{id}") + '" aria-label="' + L("Route", "Ruta") + '" autocomplete="off">' +
          '<button type="button" class="button" data-action="declare-http" data-line="' + h.line + '" data-method="' + esc(h.method) + '">' + L("Declare", "Declarar") + "</button></div></div>";
      }).join("") : '<p class="fd-note">' + L("No HTTP calls without a route left in this file.", "Ya no quedan llamadas HTTP sin ruta en este archivo.") + "</p>";
    }
    return '<div class="fd-edit">' + html + "</div>";
  }
  function resolveIt(a, que, g) {
    if (open && open.g === g && open.to === a && open.what === que) { open = null; DET = null; paintList(); return; }
    open = { to: a, what: que, g: g }; DET = null; if (MSG && MSG.to !== a) MSG = null; paintList();
    var x = byFile(a);
    request("GET", "/api/file?brain=" + encodeURIComponent(brainOf(x)) + "&file=" + encodeURIComponent(idServer(x)))
      .then(function (d) { if (open && open.to === a) { DET = d; paintList(); } })
      .catch(function (e) { if (open && open.to === a) { open = null; MSG = { to: a, text: L("Could not read the file: ", "No se pudo leer el archivo: ") + e.message, error: true }; paintList(); } });
  }
  function send(x, bodyContent) {
    if (busy || !x) return;
    bodyContent.brain = brainOf(x); bodyContent.file = idServer(x);
    busy = true; MSG = { to: x.to, text: L("Saving…", "Guardando…") }; paintList();
    request("POST", "/api/edit", bodyContent).then(function (r) {
      busy = false;
      ED.unapplied = r.unapplied || [];
      MSG = { to: x.to, text: r.message + " (" + r.written + ")", apply: r.missingReindex ? bodyContent.brain : null, reload: r.change && !r.missingReindex };
      paintList();
    }).catch(function (e) { busy = false; MSG = { to: x.to, text: e.message, error: true }; paintList(); });
  }
  function apply(brain) {
    if (busy) return;
    var a = MSG ? MSG.to : null;
    busy = true; MSG = { to: a, text: L("Reindexing " + brain + "… it may take a few seconds.", "Reindexando " + brain + "… puede tardar unos segundos.") }; paintList(); paintNotice(L("Reindexing " + brain + "…", "Reindexando " + brain + "…"));
    request("POST", "/api/apply", { brain: brain }).then(function (r) {
      busy = false;
      if (r.errors.length) { MSG = { to: a, text: L("The brain was reindexed with errors: ", "El cerebro se reindexó con errores: ") + r.errors.join("; "), error: true }; paintList(); paintNotice(L("The brain " + brain + " was reindexed with errors: ", "El cerebro " + brain + " se reindexó con errores: ") + r.errors.join("; ")); return; }
      save(); location.reload();
    }).catch(function (e) { busy = false; MSG = { to: a, text: e.message, error: true }; paintList(); paintNotice(null); });
  }
  var elem = function (id) { return document.getElementById(id); };
  var value = function (id) { var e = elem(id); return e ? String(e.value || "").trim() : ""; };
  // What was declared and has not yet entered the index: it is said above, with the button to apply it.
  function notice(text) {
    if (!ED) return '<p class="notice" id="fd-notice">' + L("This page is read-only: you can see what is missing and add it to the request to the agent (it goes out as a .md). To resolve from here what depends on you, or to send the request to the agent, open it with <code>flowbrain viewer --serve</code>.", "Esta página es de solo lectura: podés ver qué falta y sumarlo al pedido al agente (sale como .md). Para resolver desde acá lo que depende de vos, o para mandarle el pedido al agente, abrila con <code>flowbrain viewer --serve</code>.") + "</p>";
    if (text) return '<p class="notice" id="fd-notice">' + esc(text) + "</p>";
    if (!ED.unapplied || !ED.unapplied.length) return '<p class="notice hidden" id="fd-notice"></p>';
    return '<p class="notice" id="fd-notice">' + L("There are declarations saved in <code>calls.yaml</code> that are not in the index yet: ", "Hay declaraciones guardadas en <code>calls.yaml</code> que todavía no entraron al índice: ") +
      ED.unapplied.map(function (c) { return '<button type="button" class="button" data-action="apply" data-brain="' + esc(c) + '">' + L("Reindex ", "Reindexar ") + esc(c) + "</button>"; }).join(" ") + "</p>";
  }
  // The project extractors whose data is missing or old. The ones only waiting for approval go in one line: what they
  // declared the last time is in use.
  function noticeExtractors() {
    var xs = (F && F.extractors) || [];
    if (!xs.length) return "";
    var line = function (x) {
      var last = x.v ? L(" Meanwhile, its last good result is used.", " Mientras tanto se usa su último resultado bueno.") : L(" Nothing it declares is in the index.", " Nada de lo que declara está en el índice.");
      var what = x.k === "failed" ? L("failed: ", "falló: ") + "<code>" + esc(x.e) + "</code>." + last
        : x.k === "unapproved" ? L("is new or changed, and nobody approved it on this machine (<code>flowbrain extractors approve</code>).", "es nuevo o cambió, y nadie lo aprobó en esta máquina (<code>flowbrain extractors approve</code>).") + last
        : x.k === "no_sandbox" ? L("did not run: this system has no sandbox (<code>flowbrain extractors approve --without-sandbox</code> accepts running it).", "no corrió: este sistema no tiene sandbox (<code>flowbrain extractors approve --without-sandbox</code> acepta correrlo así).") + last
        : L("returned " + num(x.now) + " items and last time it was " + num(x.before) + ": the code changed and it may be outdated.", "devolvió " + num(x.now) + " datos y la vez anterior fueron " + num(x.before) + ": el código cambió y puede estar desactualizado.");
      return "<li>" + (BRAINS.length > 1 && BRAINS[x.c] ? esc(BRAINS[x.c].name) + " · " : "") + "<code>" + esc(x.n) + "</code> " + what + "</li>";
    };
    var waiting = xs.filter(function (x) { return x.k === "unapproved" && x.v; }), rest = xs.filter(function (x) { return waiting.indexOf(x) < 0; });
    return '<div class="notice" id="fd-extractors">' + (rest.length ? "<p>" + L("What these project extractors declare is missing from the index, or comes from an earlier run:", "Lo que declaran estos extractores del proyecto falta en el índice, o viene de una corrida anterior:") + "</p><ul>" + rest.map(line).join("") + "</ul>" : "") +
      (waiting.length ? "<details><summary>" + L(plural(waiting.length, "project extractor waits", "project extractors wait") + " for your approval; meanwhile its last good result is used", plural(waiting.length, "extractor del proyecto espera", "extractores del proyecto esperan") + " tu aprobación; mientras tanto se usa su último resultado bueno") + "</summary><p>" + L("They are programs that run on your machine, so nobody approves them for you. Run ", "Son programas que corren en tu máquina, por eso nadie los aprueba por vos. Corré ") + "<code>flowbrain extractors approve</code>.</p><ul>" + waiting.map(function (x) { return "<li>" + (BRAINS.length > 1 && BRAINS[x.c] ? esc(BRAINS[x.c].name) + " · " : "") + "<code>" + esc(x.n) + "</code></li>"; }).join("") + "</ul></details>" : "") + "</div>";
  }
  function paintNotice(text) { var e = elem("fd-notice"); if (e && e.outerHTML !== undefined) e.outerHTML = notice(text); }
  function list() {
    var xs = fl.filter();
    if (!xs.length) return fl.empty(feats());
    var con = xsOfButton("l|"), all = feats();
    return fl.result(xs, "", con.length ? buttonAdd("l|", con, con.length === 1 ? L("Request what is missing", "Pedir lo que falta") : L("Request what the " + num(con.length) + " files are missing", "Pedir lo que falta en los " + num(con.length) + " archivos")) : "") +
      '<ul class="fd-feats">' + xs.map(function (g) { return rowHtml(g, all.indexOf(g)); }).join("") + "</ul>";
  }

  // ---------- Page ----------
  // The criterion, with this project's own numbers.
  function howHtml() {
    var xs = inScope(), v = sumOf(xs, ORDER_SIGNAL), inc = INC.filter(function (x) { return fits(x, scopeOf()); }).length;
    if (!v[1]) return "";
    var gap = { calls: "unresolved", http: "no_target", data: "no_columns", inputs: "no_reach", contract: "no_response", screens: "silent_screen", effects: "unclassified", errors: "error_path", wrapper: "wrapping", readIssues: "import" };
    return '<div class="fd-how"><p>' + L("In the code, the index saw <b>" + num(v[1]) + "</b> relations (a call, a table it reads, an endpoint it calls) and followed <b>" + num(v[0]) + "</b> to the other end: that is the <b>" + num(pct(v)) + "%</b>. Each one it could not follow is a gap.", "En el código, el índice vio <b>" + num(v[1]) + "</b> relaciones (una llamada, una tabla que lee, un endpoint que usa) y siguió <b>" + num(v[0]) + "</b> hasta la otra punta: eso es el <b>" + num(pct(v)) + "%</b>. Cada una que no pudo seguir es un hueco.") + "</p>" +
      "<details><summary>" + L("What is measured, link by link", "Qué se mide, eslabón por eslabón") + '</summary><div class="io-tw"><table class="io-t"><thead><tr><th>' + L("Link", "Eslabón") + "</th><th>" + L("Counts as followed", "Cuenta como seguido") + "</th><th>" + L("Here", "Acá") + "</th><th>" + L("If it is missing", "Si falta") + "</th></tr></thead><tbody>" +
      ORDER_SIGNAL.map(function (s) { var w = sumOf(xs, [s]); return w[1] ? "<tr><td>" + SIGNAL(s) + "</td><td>" + MEASURES(s) + '</td><td style="white-space:nowrap;color:' + (w[0] < w[1] ? "var(--attention)" : "var(--good)") + '">' + num(w[0]) + L(" of ", " de ") + num(w[1]) + "</td><td>" + words(gap[s], 1)[1] + "</td></tr>" : ""; }).join("") + "</tbody></table></div><ul>" +
      "<li>" + L("It measures what the index understood, not whether your code is right or well tested.", "Mide lo que entendió el índice, no si tu código está bien o tiene tests.") + "</li>" +
      "<li>" + L("The same feature in several brains is counted together, so the chain goes from the screen to the data. A file of two features counts in both, and once in the total.", "La misma funcionalidad en varios cerebros se cuenta junta, así la cadena va de la pantalla a los datos. Un archivo de dos funcionalidades cuenta en las dos, y una sola vez en el total.") + "</li>" +
      (inc ? "<li>" + L(files(inc) + " have nothing to follow (types, constants, re-exports, configuration): they neither add nor subtract, and each feature lists its own.", files(inc) + " no tienen nada que seguir (tipos, constantes, reexportaciones, configuración): no suman ni restan, y cada funcionalidad lista los suyos.") + "</li>" : "") + "</ul></details></div>";
  }
  function paintList() { elem("fd-list").innerHTML = list(); }
  function paintAll() {
    if (!F) {
      root.innerHTML = "<h1>" + L("Fidelity", "Fidelidad") + '</h1><p class="notice">' + L("There is no code index, so there are no files to measure. Fidelity comes from what <code>flowbrain index</code> leaves in <code>_build/files</code> and <code>_build/extraction</code>: run <code>flowbrain index</code> on each repo and then <code>flowbrain compile</code>.", "No hay índice de código, así que no hay archivos para medir. La fidelidad sale de lo que deja <code>flowbrain index</code> en <code>_build/files</code> y <code>_build/extraction</code>: corré <code>flowbrain index</code> sobre cada repo y después <code>flowbrain compile</code>.") + "</p>";
      return;
    }
    if (!rows.length && !INC.length) {
      root.innerHTML = "<h1>" + L("Fidelity", "Fidelidad") + "</h1>" + noticeExtractors() + '<p class="notice">' + L("The index found no files to measure. Run <code>flowbrain index</code> on each repo and then <code>flowbrain compile</code>.", "El índice no encontró ningún archivo para medir. Corré <code>flowbrain index</code> sobre cada repo y después <code>flowbrain compile</code>.") + "</p>";
      return;
    }
    root.innerHTML = "<h1>" + L("Fidelity", "Fidelidad") + '</h1><p class="subtitle">' + L("How far you can trust what FlowBrain says of each feature, and what it is missing.", "Cuánto podés confiar en lo que FlowBrain dice de cada funcionalidad, y qué le falta.") + "</p>" + notice(null) + fl.html() + howHtml() + '<div id="fd-list">' + list() + "</div>" + noticeExtractors();
  }
  function refresh(all) { save(); if (all) paintAll(); else { fl.paintCharts(); paintList(); } }
  // "#/fidelity/<feature>": that one, open and in view, whatever was filtered.
  function show(id) {
    if (blocks) blocks.fresh();
    var find = function () { return id ? feats().filter(function (g) { return g.ids.indexOf(id) >= 0; })[0] : null; }, g = F ? find() : null;
    if (F && id && (!g || fl.filter().indexOf(g) < 0)) { fl.clean(true); g = find(); }
    if (g) { OPEN[g.k] = true; save(); }
    paintAll();
    var li = g ? elem("fd-f-" + feats().indexOf(g)) : null;
    if (li && li.scrollIntoView) { li.scrollIntoView({ block: "start" }); return true; }
    return false;
  }

  if (blocks) { blocks.listen(root); if (PD && PD.root) PD.root(root); }

  root.addEventListener("click", function (ev) {
    if (blocks) blocks.clicked(ev);
    if (fl.handle(ev, "click")) return;
    var b = ev.target.closest ? ev.target.closest("button") : null;
    if (!b) return;
    var action = b.getAttribute("data-action"), x = b.getAttribute("data-a") ? byFile(b.getAttribute("data-a")) : open ? byFile(open.to) : null;
    var da = b.getAttribute("data-a");
    if (blocks && !action && da) { blocks.act(da, b.getAttribute("data-k") || "", b); return; }
    if (action === "open") {
      var k = b.getAttribute("data-k"), id = b.getAttribute("id");
      if (OPEN[k]) delete OPEN[k]; else OPEN[k] = true;
      save(); paintList();
      var again = id && elem(id); if (again && again.focus) again.focus({ preventScroll: true });
      return;
    }
    if (action === "request") { PD.add("fidelity", b.getAttribute("data-k")); return; }
    if (action === "resolve") { resolveIt(x.to, b.getAttribute("data-what"), b.getAttribute("data-in")); return; }
    if (action === "reload") { save(); location.reload(); return; }
    if (action === "apply") { apply(b.getAttribute("data-brain")); return; }
    if (action === "declare-http") { var lh = Number(b.getAttribute("data-line")); send(x, { type: "http", line: lh, method: b.getAttribute("data-method"), path: value("fd-h-r-" + lh) }); return; }
    if (action === "declare-call") { var ll = Number(b.getAttribute("data-line")); send(x, { type: "call", line: ll, toward: b.getAttribute("data-toward") || value("fd-l-" + ll) }); return; }
  });
  root.addEventListener("change", function (ev) { fl.handle(ev, "change"); });
  root.addEventListener("input", function (ev) { if (blocks && blocks.typed(ev.target)) return; fl.handle(ev, "input"); });

  // On load, with everything defined: what has already reached 100 (or no longer has the requested gaps) leaves the request; what remains is brought up to date.
  if (F) PD.prune("fidelity", function (it) {
    var x = byFile(it.k);
    if (!x || !it.data || !Array.isArray(it.data.t)) return null;
    var sigs = it.data.t.map(function (t) { return t[0]; }), y = entryOf(x, sigs);
    return y.data.t.length ? y : null;
  });
  window.fidelityBrain = { show: show };
})();
`;
export const FIDELITY_CSS = `
#fidelity .fd-charts { grid-template-columns: repeat(auto-fit, minmax(min(100%, 440px), 1fr)); } #fidelity .fd-bar { grid-template-columns: minmax(0, 40%) minmax(40px, 1fr) 132px; } #fidelity .fd-et small { color: var(--mid); }
@media (max-width: 600px) { #fidelity .fd-bar { grid-template-columns: minmax(0, 1fr) auto; } #fidelity .fd-hint { grid-column: 1 / -1; grid-row: 2; } }
.fd-how { margin: 0 0 20px; padding: 14px 18px; border: 1px solid var(--border); border-radius: 12px; background: var(--card); } .fd-how p { margin: 0; } .fd-how details { margin-top: 10px; } .fd-how summary, .fd-through > summary, #fd-extractors summary { cursor: pointer; } .fd-how ul { margin: 12px 0 0; padding-left: 18px; color: var(--mid); font-size: 13px; } .fd-how .io-tw { margin-top: 12px; }
.fd-feats { list-style: none; margin: 0 0 20px; padding: 0; border: 1px solid var(--border); border-radius: 12px; background: var(--card); overflow: clip; } .fd-feat + .fd-feat { border-top: 1px solid var(--border); }
.fd-featrow { display: grid; grid-template-columns: minmax(0, 4fr) minmax(0, 6fr) minmax(190px, auto); align-items: center; gap: 6px 16px; width: 100%; min-height: 52px; padding: 10px 18px; border: 0; background: none; color: var(--text); font: 13px/1.4 var(--sans); text-align: left; cursor: pointer; scroll-margin-top: 84px; } .fd-featrow:hover, .fd-featrow[aria-expanded="true"] { background: var(--hover); }
.fd-name { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; } .fd-name b { font: 600 14px/1.3 var(--display); } .fd-sum { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: flex-end; gap: 6px; font-variant-numeric: tabular-nums; } .fd-sum small { color: var(--mid); }
@media (max-width: 860px) { .fd-featrow { grid-template-columns: minmax(0, 1fr); } .fd-sum { justify-content: flex-start; } }
.fd-open { padding: 4px 18px 20px; } .fd-open > section { padding-top: 14px; } .fd-open > section + section { margin-top: 16px; border-top: 1px solid var(--border); } .fd-open h3 { margin: 0 0 10px; font-size: 15px; } .fd-open h4 { margin: 14px 0 8px; font-size: 13px; } .fd-open h3 small, .fd-open h4 small { color: var(--mid); font-weight: 400; } .fd-open p { margin: 0 0 6px; font-size: 13px; }
.fd-gap { margin: 0 0 10px; padding: 12px 14px; border: 1px solid var(--border); border-radius: 10px; } .fd-says small { color: var(--mid); } .fd-gap .fd-task { margin-top: 10px; } .fd-gap .fd-task p { margin: 0; } .fd-all { margin-top: 14px; }
.fd-places { list-style: none; margin: 6px 0; padding: 0; font-size: 13px; } .fd-places li { padding: 3px 0; overflow-wrap: anywhere; } .fd-places small { color: var(--soft); } .fd-through { margin: 6px 0; font-size: 13px; } .fd-through p { margin: 6px 0 0; line-height: 1.7; }
`;
