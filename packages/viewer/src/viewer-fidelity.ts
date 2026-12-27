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
    inputs: "endpoints whose flow reaches a table, a service or a queue, or that answer without needing one (they clear the cookie, end the session, or give an environment variable or a fixed value)",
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
    inputs: "endpoints cuyo recorrido llega a una tabla, un servicio o una cola, o que responden sin necesitarlo (borran la cookie, cierran la sesión, o devuelven una variable de entorno o un valor fijo)",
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
      g.text = [titleOf(g)].concat(g.files.concat(g.inc).map(function (x) { return x.to; }), g.bad.map(function (x) { return x.t.map(function (t) { return say(t) + " " + placesOf(t).map(function (q) { return [q.s, q.c, q.w, q.n && nameOf(q.n)].filter(Boolean).join(" "); }).join(" "); }).join(" "); }), outsideOf(g).concat(librariesOf(g)).map(function (y) { return [y.q.s, y.q.c, y.q.b, y.q.w].filter(Boolean).join(" "); })).join(" ");
      return g;
    }).sort(function (a, b) { return !a.bad.length - !b.bad.length || (a.p === null) - (b.p === null) || (a.p - b.p) || (titleOf(a).toLowerCase() < titleOf(b).toLowerCase() ? -1 : 1); });
  }
  // except: the filter a chart leaves out.
  function feats(except) {
    var scope = scopeOf(except), k = L("en", "es") + "|" + JSON.stringify(scope);
    return MADE[k] || (MADE[k] = build(scope));
  }
  // The calls of a feature that leave the project: a person said where to, so they are not gaps.
  var outsideOf = function (g) { return [].concat.apply([], g.files.map(function (x) { return (x.x || []).map(function (q) { return { x: x, q: q }; }); })); };
  // And its calls to libraries: there is no code of the project to follow.
  var librariesOf = function (g) { return [].concat.apply([], g.files.map(function (x) { return (x.y || []).map(function (q) { return { x: x, q: q }; }); })); };
  var titleOf = function (g) { return g.k === NONE ? L("In no feature", "Sin funcionalidad") : g.n; };
  var inScope = function () { var o = scopeOf(); return rows.filter(function (x) { return fits(x, o); }); };

  // ---------- What each gap means ----------
  var placesOf = function (t) { return t[6] || (t[4] || []).map(function (l) { return { l: l }; }); };
  var nameOf = function (id) { var n = byId[id], a = n && n.at; return a && a.path !== undefined ? (a.method ? a.method + " " : "") + a.path : n ? n.n : id; };
  // kind: [what happens (one, several), what cannot be taken for granted, what has to be done]. n: how many.
  function words(k, n) {
    var W = {
      unresolved: [plural(n, L("call goes to an unknown method", "llamada va a un método que no se sabe cuál es"), L("calls go to an unknown method", "llamadas van a métodos que no se sabe cuáles son")),
        L("What that call does afterwards shows neither in the traceability nor in the impact.", "Lo que haga esa llamada de ahí en más no aparece en la trazabilidad ni en el impacto."), L("Say which method it goes to, or that it is a library's.", "Decir a qué método va, o que es de una librería.")],
      dispatch: [plural(n, L("call can go to several implementations", "llamada puede ir a varias implementaciones"), L("calls can go to several implementations", "llamadas pueden ir a varias implementaciones")),
        L("Which one runs depends on who calls, and the index could not tell: what it does shows neither in the traceability nor in the impact.", "Cuál se ejecuta depende de quién llama, y el índice no lo pudo saber: lo que haga no aparece en la trazabilidad ni en el impacto."), L("Declare which one each caller uses.", "Declarar cuál usa cada uno que llama.")],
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
      unfinished: [plural(n, L("endpoint ends in a method that is not implemented", "endpoint termina en un método sin implementar"), L("endpoints end in a method that is not implemented", "endpoints terminan en un método sin implementar")),
        L("Whoever calls it always gets an error. The walk is right: what is missing is the code.", "Quien lo llama siempre recibe un error. El recorrido está bien: lo que falta es el código."), L("Write the method, or take the endpoint away if nobody needs it. In the walk, select its lines to ask the agent for it.", "Escribir el método, o sacar el endpoint si nadie lo necesita. En el recorrido, seleccioná sus líneas para pedírselo al agente.")],
      no_reach: [plural(n, L("endpoint reaches no table, service or queue", "endpoint no llega a ninguna tabla, servicio ni cola"), L("endpoints reach no table, service or queue", "endpoints no llegan a ninguna tabla, servicio ni cola")),
        L("Either the walk was cut before the data, or the endpoint really uses none.", "O el recorrido se cortó antes de los datos, o el endpoint de verdad no usa ninguno."), L("Follow it in the code and, if something is missing, declare it.", "Seguirlo en el código y, si falta algo, declararlo.")],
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
  // STEPS: what the walk of each endpoint goes through, in order. FEAT_OF: the features of each endpoint.
  // BLANK: the step of each endpoint nobody wrote yet, and its line. ONFAIL: the steps that only run if something fails.
  var THROUGH = null, ENTERS = null, STEPS = null, FEAT_OF = null, BLANK = null, ONFAIL = null;
  function indexWalks() {
    THROUGH = {}; ENTERS = {}; STEPS = {}; FEAT_OF = {}; BLANK = {}; ONFAIL = {};
    var add = function (ep, w) {
      var c = BRAINS.length > 1 ? BRAINS[brainOfId(ep)].name + "/" : "";
      if (!STEPS[ep]) {
        var sid = function (p) { return c + String(p.evidence).split("#")[0] + "#" + p.symbol; }, flow = (w.steps || []).filter(function (p) { return !p.onlyOnFailure; }), end = flow.filter(function (p) { return p.unfinished; })[0];
        STEPS[ep] = flow.map(sid);
        ONFAIL[ep] = (w.steps || []).filter(function (p) { return p.onlyOnFailure; }).map(sid).filter(function (id) { return STEPS[ep].indexOf(id) < 0; });
        if (end) BLANK[ep] = { id: sid(end), l: end.unfinished };
      }
      (w.steps || []).forEach(function (p) {
        var k = c + String(p.evidence).split("#")[0] + "|" + p.symbol, xs = THROUGH[k] = THROUGH[k] || [];
        if (xs.indexOf(ep) < 0) xs.push(ep);
      });
    };
    (D.features || []).forEach(function (f) { (f.walks || []).forEach(function (w) { add(w.endpoint, w); (FEAT_OF[w.endpoint] = FEAT_OF[w.endpoint] || []).push(f.id); }); });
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

  // What the methods of a gap are used for: who calls them and which endpoints and screens get there. null: the index does not know the method.
  function usesOf(x, qs) {
    var ids = unique(qs.filter(function (q) { return q.s; }).map(function (q) { return x.to + "#" + q.s; })), us = V.usedBy ? ids.map(V.usedBy).filter(Boolean) : [];
    if (!us.length) return null;
    var all = function (k) { return unique([].concat.apply([], us.map(function (u) { return u[k]; }))); }, r = reachedBy(x, qs);
    return { callers: all("callers").filter(function (c) { return ids.indexOf(c) < 0; }), tests: all("tests"), eps: unique(all("endpoints").concat(r.eps)), screens: unique(all("screens").concat(r.screens)) };
  }
  var symName = function (id) { return id.slice(id.lastIndexOf("#") + 1); };
  function usesHtml(u) {
    if (!u) return "";
    var link = function (id) { return '<a href="#/impact/' + encodeURIComponent(id) + '" title="' + esc(id) + '"><code>' + esc(symName(id)) + "</code></a>"; };
    var tested = u.tests.length ? L(" (" + plural(u.tests.length, "test calls it", "tests call it") + ")", " (" + plural(u.tests.length, "test lo llama", "tests lo llaman") + ")") : "";
    var ends = u.eps.length || u.screens.length, few = u.callers.length <= 4;
    var who = !u.callers.length ? (ends ? "" : L("Nobody calls it in the indexed code", "Nadie lo llama en el código indexado") + tested + L(": it may be unused, or the framework may call it.", ": puede ser código sin uso, o que lo llame el framework."))
      : L("Called by ", u.callers.length === 1 ? "Lo usa " : "Lo usan ") + (few ? u.callers.map(link).join(", ") : plural(u.callers.length, L("method", "método"), L("methods", "métodos"))) + (ends ? "." : L(", but no screen or endpoint gets here", ", pero ninguna pantalla ni endpoint llega hasta acá") + tested + ".");
    return who ? '<p class="fd-use"><b>' + L("Its use: ", "Uso: ") + "</b>" + who + "</p>" + (few ? "" : '<details class="fd-through"><summary>' + L("See the methods", "Ver los métodos") + "</summary><p>" + u.callers.map(link).join(", ") + "</p></details>") : "";
  }

  // ---------- The way to a gap: where it starts, what was followed and where it stops ----------
  var KIND_OF = function (id) { return isA("screen")(id) ? L("Screen", "Pantalla") : isA("endpoint")(id) ? "Endpoint" : ""; };
  // Every way that gets to a method, one per endpoint or screen (the shortest), the ones a screen starts first.
  // { screens, ep, steps }: steps are the methods from the top to that one; null in between is a stretch the walk knows and the calls do not.
  function routesTo(x, symbol) {
    if (!THROUGH) indexWalks();
    var id = x.to + "#" + symbol, u = V.usedBy ? V.usedBy(id) : null, seen = {}, out = [];
    (u && u.routes || []).forEach(function (r) {
      if (r.to) seen[r.to] = true;
      var ep = r.to && isA("endpoint")(r.to) ? r.to : null;
      out.push({ ep: ep, screens: ep ? unique(ENTERS[ep] || []).filter(isA("screen")) : r.to ? [r.to] : [], steps: r.steps });
    });
    (THROUGH[x.to + "|" + symbol] || []).forEach(function (ep) { if (!seen[ep]) out.push({ ep: ep, screens: unique(ENTERS[ep] || []).filter(isA("screen")), steps: [null, id] }); });
    // A method nobody calls is a start only when nothing else gets there.
    var ends = out.filter(function (r) { return r.ep || r.screens.length; });
    return (ends.length ? ends : out.length ? out : [{ ep: null, screens: [], steps: [id] }]).sort(function (a, b) { return !a.screens.length - !b.screens.length || a.steps.length - b.steps.length; });
  }
  var fileOf = function (id) { return lastOf(id.slice(id.indexOf(":") + 1, id.lastIndexOf("#"))); };
  // What happens where it stops, for one place. about: what is called or touched, already as HTML.
  function stopText(kind, line, about) {
    var at = line === undefined ? "" : L("Line " + line + ": ", "Línea " + line + ": "), it = about || L("something", "algo");
    var T = {
      unresolved: L("calls " + it + ", and which code runs was not found. It may be code of the project the index did not reach, or a method of a library.", "llama a " + it + " y no se encontró qué código se ejecuta. Puede ser código del proyecto que el índice no alcanzó, o un método de una librería."),
      dispatch: L("calls " + it + ", which has several implementations: which one runs is unknown.", "llama a " + it + ", que tiene varias implementaciones: no se sabe cuál se ejecuta."),
      no_target: L("requests " + it + ", and no known endpoint handles it.", "pide " + it + " y ningún endpoint conocido lo atiende."),
      no_path: L("requests " + it + ", and the route could not be read.", "pide " + it + " y no se pudo leer la ruta."),
      no_page: L("uses " + it + ", a table the brain does not know.", "usa " + it + ", una tabla que el cerebro no conoce."),
      no_columns: L("gets to " + it + ", but which columns it uses is unknown.", "llega a " + it + ", pero no se sabe qué columnas usa."),
      unclassified: L("calls " + it + ", a library whose effect is unknown.", "llama a " + it + ", una librería que no se sabe qué hace.")
    };
    return at + (T[kind] || it);
  }
  var row1 = function (cls, mark, what) { return '<li class="' + cls + '"><span class="fd-mark" aria-hidden="true">' + mark + "</span><span>" + what + "</span></li>"; };
  var okRow = function (what) { return row1("ok", "✓", what); };
  // One way, from its start to the method of the gap. last: how that method is drawn (with its code). stops: the rows where it stops.
  function routeHtml(r, last, stops) {
    var kind = function (id) { return "<small>" + KIND_OF(id) + "</small> "; }, n = r.steps.length;
    var top = (r.screens.length ? okRow((r.screens.length > 1 ? "<small>" + L("Screens", "Pantallas") + "</small> " : kind(r.screens[0])) + r.screens.map(cardOf).join(", ")) : "") + (r.ep ? okRow(kind(r.ep) + cardOf(r.ep) + (r.code || "")) : "");
    return '<ol class="fd-route">' + top + r.steps.map(function (id, i) {
      if (i === n - 1) return okRow(last + (top || n > 1 ? "" : " <small>" + L("starts here: no screen or endpoint gets to it", "empieza acá: ninguna pantalla ni endpoint llega hasta él") + "</small>"));
      if (id === null) return row1("mid", "⋯", "<small>" + L("the walk gets there through steps an extractor or a rule declared", "el recorrido llega por pasos que declaró un extractor o una regla") + "</small>");
      return okRow('<a href="#/impact/' + encodeURIComponent(id) + '" title="' + esc(id) + '"><code>' + esc(symName(id)) + "</code></a> <small>" + esc(fileOf(id)) + (i || top ? "" : L(" · starts here: no screen or endpoint gets to it", " · empieza acá: ninguna pantalla ni endpoint llega hasta él")) + "</small>");
    }).join("") + stops + "</ol>";
  }
  // The gap of an endpoint has no line: its way goes down, through what its walk did reach. What only runs if something fails is
  // no step of the way, and goes apart; a method nobody wrote is where it ends, and it is not fine (dec. 422).
  function walkedHtml(ep, stops, code) {
    if (!STEPS) indexWalks();
    var end = BLANK[ep] || null, xs = unique(STEPS[ep] || []).filter(function (id) { return !end || id !== end.id; }), fails = unique(ONFAIL[ep] || []);
    var name = function (id) { return drawable() ? '<button type="button" class="fd-step" data-action="walk" data-n="' + esc(ep) + '" data-m="m:' + esc(id) + '" title="' + esc(L("See its code in the walk", "Ver su código en el recorrido")) + '"><code>' + esc(symName(id)) + "</code></button>" : "<code>" + esc(symName(id)) + "</code>"; };
    var step = function (id) { return okRow(name(id) + " <small>" + esc(fileOf(id)) + "</small>"); };
    var last = end ? row1("stop", "✕", name(end.id) + " <small>" + esc(fileOf(end.id)) + ":" + end.l + "</small><br><b>" + L("Not implemented. ", "Sin implementar. ") + "</b>" + L("All it does is fail saying so, so this endpoint always answers with an error.", "Lo único que hace es fallar diciéndolo, así que este endpoint siempre responde con un error.")) : "";
    var apart = fails.length ? row1("mid", "⋯", "<small>" + L("Only if something fails: ", "Solo si algo falla: ") + "</small>" + fails.map(name).join(", ")) : "";
    return routeHtml({ ep: ep, screens: unique(ENTERS[ep] || []).filter(isA("screen")), steps: [], code: code }, "", (xs.length > 8 ? row1("ok", "✓", '<details class="fd-through"><summary>' + L("It went through " + num(xs.length) + " methods", "Pasó por " + num(xs.length) + " métodos") + '</summary><ol class="fd-route">' + xs.map(step).join("") + "</ol></details>") : xs.map(step).join("")) + last + stops + apart);
  }
  // ---------- The drawing of a walk, inside its gap ----------
  // The same 2D drawing as everywhere (there is one, and it moves to where it is seen), opened on the piece where the walk stops
  // and with its code beside it (dec. 422). DRAW: { k: the place it is open in, n: where it starts, m: the piece it opens on }.
  var DRAW = null;
  var drawable = function () { return !!V.embed; };
  function walkButton(k, n, m) {
    var on = !!DRAW && DRAW.k === k;
    return ' <button type="button" class="ch-bb" data-action="walk" data-k="' + esc(k) + '" data-n="' + esc(n) + '"' + (m ? ' data-m="' + esc(m) + '"' : "") + ' aria-expanded="' + on + '">' + (on ? L("Hide the walk", "Ocultar recorrido") : L("See the walk", "Ver recorrido")) + "</button>";
  }
  var walkBox = function (k) { return DRAW && DRAW.k === k ? '<div class="solo-box fd-draw" id="fd-draw"></div>' : ""; };
  // After each repaint: the drawing goes to its new place as it was, or is made if it was not out.
  function placeDraw() {
    if (!DRAW) return;
    var host = elem("fd-draw");
    if (!host || !host.appendChild) { DRAW = null; if (V.release) V.release(); return; }
    if (DRAW.out && V.move(host)) return;
    var stop = DRAW.m || "", blank = Object.keys(BLANK || {}).some(function (ep) { return "m:" + BLANK[ep].id === stop; });
    DRAW.out = V.embed(host, { mode: "solo", id: DRAW.n, card: stop, code: true, marks: stop && !blank ? function (y) { return y.id === stop; } : null, markText: L("It stops here", "Se corta acá") });
    if (!DRAW.out) { host.className = "notice"; host.textContent = L("This piece has no walk to draw: nothing in the graph connects with it.", "Esta pieza no tiene un recorrido para dibujar: nada del grafo la conecta."); }
  }
  // Where the walk of an endpoint ends: what nobody wrote or, without that, the last thing it went through.
  function endOf(ep) {
    if (!STEPS) indexWalks();
    var xs = STEPS[ep] || [];
    return BLANK[ep] ? "m:" + BLANK[ep].id : xs.length ? "m:" + xs[xs.length - 1] : "";
  }
  // The features a gap touches: the file's, and those of the endpoints that get to it.
  function featuresOf(x, eps) {
    if (!FEAT_OF) indexWalks();
    var by = {};
    x.f.concat([].concat.apply([], eps.map(function (e) { return FEAT_OF[e] || []; }))).forEach(function (id) { var k = norm(nameFeat(id)); if (!by[k]) by[k] = id; });
    return Object.keys(by).map(function (k) { return by[k]; });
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
  // A method nobody wrote is not among them: that request only writes in the brain, and there is nothing to declare (dec. 422).
  var askable = function (t) { return t[5] !== "unfinished"; };
  var gapsRequested = function (x, sigs) { return x.t.filter(askable).filter(function (t) { return sigs ? sigs.indexOf(t[0]) >= 0 : shown(t); }).map(function (t) { return t[5] ? [t[0], t[2], t[4], t[5]] : [t[0], t[2], t[4]]; }); };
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
    var xs = k.indexOf("a|") === 0 ? [byFile(k.slice(2))].filter(Boolean) : k.indexOf("f|") === 0 ? (feats().filter(function (g) { return g.k === k.slice(2); })[0] || { bad: [] }).bad : k === "t|" ? rows.filter(function (x) { return x.t.some(askable); }) : k === "l|" ? (memo ? memo.l || (memo.l = ofList()) : ofList()) : [];
    return k === "t|" ? xs : xs.filter(function (x) { return gapsRequested(x).length; });
  }
  // Every file with gaps, with all its gaps, whatever the filters say.
  var everything = function () { return xsOfButton("t|").map(function (x) { return entryOf(x, ORDER_SIGNAL); }); };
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
    items: function (k) { return k === "t|" ? everything() : xsOfButton(k).map(function (x) { return entryOf(x); }); },
    repaint: function () { if (document.getElementById("fd-list")) paintList(); },
    order: function (a, b) { return a.data.p - b.data.p || (a.k < b.k ? -1 : 1); },
    summary: function (es) {
      var n = es.reduce(function (s, e) { return s + e.data.t.length; }, 0), ds = es.map(function (e) { return e.data; });
      return [L(plural(n, "gap", "gaps") + " to resolve · average score " + average(ds), plural(n, "falta", "faltas") + " por resolver · puntaje promedio " + average(ds)),
        PD.agent && es.length ? L("In " + plural(batchesOfList(ds), "batch", "batches") + " of up to " + BATCH + " files of the same repo; after each one, the brain is reindexed and the score measured", "En " + plural(batchesOfList(ds), "tanda", "tandas") + " de hasta " + BATCH + " archivos de un mismo repo; después de cada una se reindexa el cerebro y se mide el puntaje") : ""];
    },
    cost: function (mo) { return typeof mo.costByFidelityUsd === "number" ? mo.costByFidelityUsd : null; },
    run: function (es) {
      return { type: "fidelity", files: es.map(function (e) { var d = e.data; return { brain: d.brain, file: d.file, score: d.p, tasks: d.t.map(function (t) { return { signal: t[0], what: t[1], lines: t[2], kind: t[3] }; }) }; }) };
    },
    md: { file: "fidelity-plan.md", text: function (es) { return textOfPlan(es.map(function (e) { return e.data; })); } },
    key: function (it) { return keyServer(it.data); },
    batch: { list: "files", key: keyServer },
    tracking: {
      asking: function (n, repos) { return L("Bringing " + plural(n, "file", "files") + " to 100 in " + plural(repos, "repo", "repos"), "Llevando " + plural(n, "archivo", "archivos") + " a 100 en " + plural(repos, "repo", "repos")); },
    },
    // What the agent could not close and explained: with its reason, it can be left out of the measure from here.
    decide: function (it) { var x = byFile(it.data.to); return x ? leaveButton(x) : ""; },
    action: function (action, k) {
      if (action === "fd-leave") { leaveWithReason(k); return true; }
      return false;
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
    load: function (o) { return request("GET", "/api/specs/code?brain=" + encodeURIComponent(o.brain) + "&file=" + encodeURIComponent(o.file) + (o.line ? "&line=" + o.line : "") + (o.wide ? "&exact=1" : "")); },
    live: function () { return function () { return true; }; },
    editable: function (o, c) { return c && c.d && c.d.editable || null; },
    about: function (d) { return d.editable && d.editable.branch ? '<span class="ch-soft">' + L("Your folder, branch ", "Tu carpeta, rama ") + "<code>" + esc(d.editable.branch) + "</code></span>" : ""; },
    noBranch: function () { return L("The folder of this code is on no branch, and the agent writes in the active one: switch to a branch to ask for it.", "La carpeta de este código no está en ninguna rama, y el agente escribe en la que esté activa: activá una para pedirlo."); },
    recheck: function (o, end) { end(null); }
  }) : null;
  var lastOf = function (path) { return path.slice(path.lastIndexOf("/") + 1); };
  // Copies where the code is, as a sentence to paste to an agent and go on writing what to do with it: the path from the root of
  // the project, its line and what is there. In the viewer's language, for the person writes the rest.
  // file: "repo-x:src/a.ts". says: what is there, for the line may have moved; how the sentence goes on, whole. text: with its name, not only the icon.
  function copyPath(x, file, line, says, text) {
    var i = file.indexOf(":"), root = (BRAINS[x.c] && BRAINS[x.c].roots || {})[file.slice(0, i)], path = (root ? root + "/" : "") + file.slice(i + 1), tick = "\x60";
    var sentence = L("In the file ", "En el archivo ") + tick + path + tick + (line ? L(", on line ", ", en la línea ") + line : "") + (says || ":");
    var title = L("Copies this, to paste it to your AI and go on writing what you want: ", "Copia esto, para pegarlo en tu IA y seguir escribiendo lo que querés: ") + sentence;
    return ' <button type="button" class="fd-path" data-action="path" data-text="' + esc(sentence + " ") + '" title="' + esc(title) + '"' + (text ? "" : ' aria-label="' + esc(title) + '"') + ">" + COPY_ICON + (text ? "<span>" + L("Copy path", "Copiar ruta") + "</span>" : "") + "</button>";
  }
  // A place with its name: the name opens the box with its code.
  function place(k, x, line, label, rule) {
    var p = parts(x), brain = brainOf(x), short = lastOf(p.path) + (line ? ":" + line : ""), name = label ? "<code>" + esc(label) + "</code>" : "<code>" + esc(short) + "</code>", copy = copyPath(x, p.repo + ":" + p.path, line, label && label !== p.path ? L(", inside ", ", dentro de ") + "\x60" + label + "\x60:" : "", false);
    if (!blocks || !brain) return { name: name + (label ? " <small>" + esc(short) + "</small>" : ""), copy: copy, box: "" };
    var file = p.repo + ":" + p.path, o = { k: k, path: p.path, file: file, line: line || null, mark: line || null, ref: file, brain: brain, rule: rule, name: true, label: name };
    return { name: blocks.button(o) + (label ? " <small>" + esc(short) + "</small>" : ""), copy: copy, box: blocks.box(o) };
  }
  // The code of an endpoint or a screen: it opens its file at the place where it is declared, with that block marked.
  function codeOf(k, x, id, rule) {
    var n = byId[id], ev = n && n.at && n.at.evidence, m = typeof ev === "string" ? /^(.+)#L(\d+)$/.exec(ev) : null, brain = brainOf(x);
    if (!m) return drawable() ? { button: walkButton(k, id, endOf(id)), box: walkBox(k) } : { button: "", box: "" };
    var file = m[1].indexOf(brain + "/") === 0 ? m[1].slice(brain.length + 1) : m[1], line = Number(m[2]);
    var copy = copyPath(x, file, line, L(" is ", ", está ") + (isA("screen")(id) ? L("the screen ", "la pantalla ") : isA("endpoint")(id) ? L("the endpoint ", "el endpoint ") : "") + "\x60" + nameOf(id) + "\x60.", true);
    // With its walk drawn, the code of each piece is there, one click away.
    if (drawable()) return { button: walkButton(k, id, endOf(id)) + copy, box: walkBox(k) };
    if (!blocks || !brain) return { button: copy, box: "" };
    var o = { k: k, path: file.slice(file.indexOf(":") + 1), file: file, line: line, ref: file, brain: brain, rule: rule, wide: true, label: L("See its block of code", "Ver bloque de código") };
    return { button: " " + blocks.button(o) + copy, box: blocks.box(o) };
  }
  // Where a file with no feature is told: not every one of them is waiting for one.
  function noOwner(x) {
    var to = "#/unassigned/" + encodeURIComponent(x.to), arch = (D.architecture || []).some(function (a) { return a.to === x.to; });
    var marked = !x.u && !arch;
    return arch ? L('none, and it needs none: it is configuration or what starts the app. <a href="' + to + '">See it</a>.', 'ninguna, y no le hace falta: es configuración o lo que pone en marcha la app. <a href="' + to + '">Verlo</a>.')
      : marked ? L('none: it belongs to a library or is marked as not product. <a href="' + to + '">See it</a>.', 'ninguna: es de una librería o está marcado como no de producto. <a href="' + to + '">Verlo</a>.')
      : L('none. The file is <a href="' + to + '">not assigned</a> to any.', 'ninguna. El archivo está <a href="' + to + '">sin asociar</a>.');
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
  var isOpen = function (g, x, what) { return !!open && open.g === g.k && open.to === x.to && open.what === what; };
  var opener = function (g, x, what, text) { return '<button type="button" class="button' + (isOpen(g, x, what) ? " on" : "") + '" data-action="resolve" data-what="' + esc(what) + '" data-a="' + esc(x.to) + '" data-in="' + esc(g.k) + '">' + text + "</button>"; };
  // An HTTP call nobody serves, or whose route could not be read, may go outside the project: only a person knows.
  var canBeOutside = function (x, t) { return !!ED && t[0] === "http" && !!brainOf(x) && placesOf(t).some(function (q) { return q.l !== undefined; }); };
  // A call whose code was not found may be a library's: there is nothing of the project behind it.
  var canBeLibrary = function (x, t) { return !!ED && t[5] === "unresolved" && !!brainOf(x) && placesOf(t).some(function (q) { return q.l !== undefined && q.c; }); };
  function libraryPanel(x, t) {
    var seen = {};
    return '<div class="fd-edit"><p class="fd-note">' + L("Say it is a method of a library (Express, a client, the language itself): there is no code of yours to follow, so it stops being a gap. It counts for every equal call in that method, and enters when the brain is reindexed.", "Decí que es un método de una librería (Express, un cliente, el propio lenguaje): no hay código tuyo para seguir, así que deja de ser un hueco. Vale para todas las llamadas iguales de ese método, y entra al reindexar el cerebro.") + "</p>" +
      placesOf(t).filter(function (q) { var k = q.s + "|" + q.c; if (q.l === undefined || !q.c || seen[k]) return false; seen[k] = true; return true; }).map(function (q, i) {
        return '<div class="fd-question"><p class="fd-where">L' + q.l + " · <code>" + esc(q.c) + '</code></p><div class="fd-line"><input id="fd-y-' + q.l + "-" + i + '" type="text" placeholder="' + L("Which one (optional): express", "Cuál (opcional): express") + '" aria-label="' + L("Which library it is", "Qué librería es") + '" autocomplete="off">' +
          '<button type="button" class="button pri" data-action="library" data-a="' + esc(x.to) + '" data-line="' + q.l + '" data-call="' + esc(q.c) + '" data-from="fd-y-' + q.l + "-" + i + '">' + L("It is a library's", "Es de una librería") + "</button></div></div>";
      }).join("") + "</div>";
  }
  function outsidePanel(x, t) {
    var r = PD.result ? PD.result("fidelity", x.to) : null, found = r && r.e && r.e.external || "", seen = {};
    return '<div class="fd-edit"><p class="fd-note">' + L("Say it is a service outside this project (a provider, another team's system): it stops being a gap here, in the drift and in what your agent reads. It counts for every call to the same address.", "Decí que es un servicio de afuera de este proyecto (un proveedor, un sistema de otro equipo): deja de ser un hueco acá, en la deriva y en lo que lee tu agente. Vale para todas las llamadas a la misma dirección.") + "</p>" +
      placesOf(t).filter(function (q) { if (q.l === undefined || seen[q.l]) return false; seen[q.l] = true; return true; }).map(function (q) {
        return '<div class="fd-question"><p class="fd-where">L' + q.l + (q.c ? " · <code>" + esc(q.c) + "</code>" : "") + '</p><div class="fd-line"><input id="fd-x-' + q.l + '" type="text" value="' + esc(q.w || found) + '" placeholder="' + L("What it is (optional): the image server", "Qué es (opcional): el servidor de imágenes") + '" aria-label="' + L("What the service is", "Qué servicio es") + '" autocomplete="off">' +
          '<button type="button" class="button pri" data-action="outside" data-a="' + esc(x.to) + '" data-line="' + q.l + '">' + L("It is external", "Es externo") + "</button></div></div>";
      }).join("") + "</div>";
  }

  // ---------- "Explain what it does": a prompt for the person's own LLM ----------
  // ASK: the last one copied. { id, note, error, text (only if the browser did not allow copying) }.
  var ASK = null, FENCE = "\x60\x60\x60";
  // In English, like everything a model reads; it asks for the answer in the viewer's language. code: what the server read, or null.
  // ts: its gaps, or nothing for a call that is none (external, a library): then it only explains.
  function promptOf(g, x, title, qs, code, ts) {
    var t = ts && ts.length ? ts[0] : null, many = !!t && ts.length > 1, p = parts(x), u = usesOf(x, qs), syms = unique(qs.map(function (q) { return q.s; }).filter(Boolean)), out = [];
    var list = function (ids, name) { return ids.map(name).join(", "); }, full = function (id) { return symName(id) + " (" + id.slice(0, id.lastIndexOf("#")) + ")"; };
    var feats = x.f.map(function (id) { return nameFeat(id) + (byId[id] && byId[id].r ? ": " + byId[id].r : ""); });
    out.push(t ? "Help me understand and close " + (many ? ts.length + " gaps of the same file" : "a gap") + " in what FlowBrain (the code index of this project) knows. Do it in three steps: explain it, propose how to close " + (many ? "them" : "it") + " and ask me what you need, and close " + (many ? "them" : "it") + " once I answer. Talk to me in " + L("English", "Spanish") + ", in plain words: I may not have written this code." : "Explain what a piece of this project's code is for, to someone who did not write it. Answer in " + L("English", "Spanish") + ", in plain words.", "", "## The code", "",
      "- File: " + p.path + (p.repo ? " (" + p.repo + (brainOf(x) ? ", brain " + brainOf(x) : "") + ")" : ""));
    if (syms.length) out.push("- Look at: " + syms.join(", "));
    out.push("- Product feature: " + (feats.length ? feats.join("; ") : "none assigned"));
    out.push("", "## What the code index (FlowBrain) knows", "");
    (t ? ts.map(function (y) { return [y[2] + ".", placesOf(y)]; }) : [[title, qs]]).forEach(function (y) { out.push("- " + y[0]); y[1].forEach(function (q) { if (q.l !== undefined || q.n) out.push("  - " + [q.l !== undefined ? "line " + q.l : "", q.s ? "in " + q.s : "", q.c ? "calls " + q.c : "", q.n ? nameOf(q.n) : "", q.b ? "to " + q.b : "", q.w ? "a person said: " + q.w : ""].filter(Boolean).join(", ")); }); });
    unique(qs.map(function (q) { return q.s; }).filter(Boolean)).forEach(function (s) {
      routesTo(x, s).forEach(function (r) { out.push("- Way to " + s + ": " + r.screens.slice(0, 1).map(function (e) { return "screen " + nameOf(e); }).concat(r.ep ? ["endpoint " + nameOf(r.ep)] : [], r.steps.map(function (e) { return e === null ? "(steps not listed)" : symName(e); })).join(" -> ")); });
    });
    if (u) {
      out.push("- Called by: " + (u.callers.length ? list(u.callers, full) : "nobody in the indexed code"));
      if (u.tests.length) out.push("- Tests that call it: " + list(u.tests, full));
      out.push("- Screens that get to it: " + (u.screens.length ? list(u.screens, nameOf) : "none"), "- Endpoints that get to it: " + (u.eps.length ? list(u.eps, nameOf) : "none"));
    }
    out.push("", t ? "## Step 1. Explain it, in depth" : "## What I need", "", "Read the file and whoever calls it before answering, if you can open the project.", "",
      "1. What it is for in the product, in two or three sentences and without jargon.",
      "2. What it does step by step: what it receives, what it returns and what it changes or sends outside.",
      "3. Who uses it and from which screen. If nobody does, whether it looks unused, unfinished or called by the framework, and what tells you so.",
      "4. What a user would notice if it failed or changed.",
      "5. About what the index could not follow: what really happens there, what the code proves and what it does not.",
      "", "Do not guess: say what the code does not tell.");
    if (t) out = out.concat(resolveSteps(x, ts, qs));
    return out.concat(sourceOf(p, code)).join("\n") + "\n";
  }
  // A file with nothing to follow (dec. 416): what is asked is whether that is true.
  function promptBlank(x, code) {
    var p = parts(x), brain = brainOf(x) || "<brain>", out = ["FlowBrain (the code index of this project) found nothing to follow in this file: no calls between methods, HTTP calls, tables, queues, endpoints or screens. That is right for types, constants, configuration, re-exports or something that only creates a client for others to use. If the file does something, the index is missing it. Find out which it is. Talk to me in " + L("English", "Spanish") + ", in plain words: I may not have written this code.", "",
      "## The file", "", "- " + p.path + (p.repo ? " (" + p.repo + ", brain " + brain + ")" : ""),
      "- Product feature: " + (x.f.length ? x.f.map(nameFeat).join("; ") : "none assigned"),
      "- What the index saw in it: " + (x.m === 1 ? "code of its own (functions, constants or types), with nothing that goes out of it" : "no functions, classes or types of its own"), "",
      "## What I need", "", "1. What this file is for, in one or two sentences.",
      "2. Your verdict, first of all: is there really nothing to follow, or does it do something the index missed? Look for calls to services or libraries, tables, queues, routes, screens, scheduled work, and code that runs when the file is imported.",
      "3. If it did miss something: each thing with its line, and what it reaches. If you can open the project, check who imports it before saying it.",
      "4. If it did not, say so and stop there: nothing has to be declared.", "", "Do not guess: say what the code does not tell.", "",
      "## Only if something was missed", "", "- Propose how to declare it in .flowbrain/" + brain + "/ (calls.yaml, or an extractor of the project if the same pattern is in more files) and wait for my answer. Change nothing before it, and never the project's code.",
      "- After I answer: declare only what you saw in the code, reindex with flowbrain brains apply " + brain + ", and prove it with flowbrain fidelity " + p.path + " --brain " + brain + " --json."];
    return out.concat(sourceOf(p, code)).join("\n") + "\n";
  }
  function sourceOf(p, code) {
    if (!code || !code.lines) return ["", "The source is not included: open the file."];
    return ["", "## Source of " + p.path, ""].concat(code.trimmed ? ["The file is longer: these are its first " + code.trimmed.shown + " lines.", ""] : [], [FENCE + FENCE.charAt(0), code.lines.join("\n"), FENCE + FENCE.charAt(0)]);
  }
  // The second half of the prompt: propose, ask, close the gap and prove it. The same instructions the agent's plan has.
  function resolveSteps(x, ts, qs) {
    var brain = brainOf(x), c = brain || "<brain>", many = ts.length > 1, file = idServer(x), how = function (t) { return F.plan && F.plan.as && F.plan.as[t[0]] || t[3]; }, nameT = function (t) { return t[0] + (t[5] ? ", " + t[5] : ""); };
    var out = ["", "## Step 2. Propose how to close " + (many ? "each one" : "it") + ", and ask me", "",
      "- Give me the options there really are, with the one you recommend first and why.",
      "- Ask me, all together, only what the code cannot answer (for example: is that service ours or a provider's?). If nothing is missing, say so and ask me for the go-ahead.",
      "- Then stop and wait for my answer. Change nothing before it.",
      "", "## Step 3. Close " + (many ? "them" : "it") + ", after I answer", ""].concat(ts.map(function (t) { return "- How this kind of gap" + (many ? " (" + nameT(t) + ")" : "") + " is closed: " + how(t); }));
    if (ts.some(function (t) { return t[0] === "http"; })) out.push("- If I confirm that it goes to a service outside the project, you can declare it yourself: in .flowbrain/flowbrain.yaml, section external, { of: \"" + c + "/<svc-id of the calling service>\", by: \"<the base of the URL, as given above>\", origin: \"person\", note: \"<what it is>\" }.");
    out.push("- The brain is .flowbrain/" + c + "/ in the project's folder." + (qs.some(function (q) { return q.s; }) ? " In its files, this code is: " + unique(qs.filter(function (q) { return q.s; }).map(function (q) { return file + "#" + q.s; })).join(", ") + "." : " In its files, this code is: " + file + "."));
    out.push("- Write only inside .flowbrain. If the best way is to change the project's code (a type, for example), show me the change and make it only if I say yes.",
      "- Declare only what you saw in the code or what I told you.",
      "- Reindex: flowbrain brains apply " + c,
      "- Prove it: flowbrain fidelity " + parts(x).path + " --brain " + c + " --json. " + (many ? "These gaps (" + ts.map(nameT).join("; ") + ")" : "This gap (" + nameT(ts[0]) + ")") + " must no longer be in tasks. If " + (many ? "one" : "it") + " is still there, it is not closed: say so and why.",
      "- Finish by telling me what you declared, where, and what the check gave.",
      "", "If you cannot open the project or run commands, give me the exact text to add, in which file, and those two commands.");
    return out;
  }
  // ---------- Finding out that a gap was closed from outside (the person's LLM, the console) ----------
  // Nobody tells the page: it looks whether the brains changed while it waits for a gap whose prompt was copied, reloads, and
  // compares. What counts is the new measure, not what the LLM says. WATCH: [{ to, kind, sig, ps, title, v }].
  var KEY_WATCH = KEY_OPEN + "-watch", WATCH = [], CLOSED = [], TIMER = null, LAST = null;
  try { WATCH = JSON.parse(typeof sessionStorage !== "undefined" && sessionStorage.getItem(KEY_WATCH) || "[]") || []; } catch (e) { /* no storage */ }
  function saveWatch() { try { if (typeof sessionStorage !== "undefined") sessionStorage.setItem(KEY_WATCH, JSON.stringify(WATCH)); } catch (e) { /* no storage */ } }
  // By what the gap is about, not by its line: the code may have moved.
  var aboutOf = function (q) { return q.s || q.c || q.n ? [q.s || "", q.c || "", q.n || ""].join("|") : "L" + q.l; };
  var watched = function (x, t) { return WATCH.filter(function (w) { return w.to === x.to && w.sig === t[0] && w.kind === (t[5] || ""); })[0] || null; };
  function watch(x, t) {
    if (!ED || !ED.version || !t) return;
    WATCH = WATCH.filter(function (w) { return w !== watched(x, t); });
    WATCH.push({ to: x.to, sig: t[0], kind: t[5] || "", ps: placesOf(t).map(aboutOf), title: say(t), v: ED.version });
    saveWatch(); look();
  }
  function compareWatched() {
    if (!ED || !ED.version || !F) return;
    WATCH = WATCH.filter(function (w) {
      if (w.v === ED.version) return true;
      var x = byFile(w.to), left = x ? [].concat.apply([], x.t.filter(function (t) { return t[0] === w.sig && (t[5] || "") === w.kind; }).map(placesOf)).map(aboutOf) : [];
      var remain = w.ps.filter(function (p) { return left.indexOf(p) >= 0; });
      if (!remain.length) { CLOSED.push(w); return false; }
      w.still = remain.length; w.of = w.ps.length; w.v = ED.version;
      return true;
    });
    saveWatch();
  }
  function look() {
    if (TIMER || !WATCH.length || !ED || !ED.version) return;
    TIMER = setTimeout(function () {
      TIMER = null;
      request("GET", "/api/version").then(function (r) {
        // Twice the same: whoever is writing has finished.
        if (r.version !== ED.version && r.version === LAST) { changed(); return; }
        LAST = r.version; look();
      }, function () { look(); });
    }, 3000);
  }
  function changed() {
    var a = document.activeElement, writing = a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName || "");
    var away = root.classList && root.classList.contains("hidden");
    // Never over something being written, nor from another screen: there it waits for the person.
    if (busy || open || writing || away) { var e = elem("fd-closed"); if (e) e.innerHTML = '<p class="fd-msg">' + L("The brain changed since this page was opened.", "El cerebro cambió desde que abriste esta página.") + ' <button type="button" class="button" data-action="reload">' + L("See the new measure", "Ver la medida nueva") + "</button></p>"; return; }
    save(); location.reload();
  }
  var KEY_SAID = "flowbrain.fidelity.said", SAID = null;
  try { SAID = sessionStorage.getItem(KEY_SAID); sessionStorage.removeItem(KEY_SAID); } catch (e) { /* no storage */ }
  var closedHtml = function () { return (SAID ? '<p class="fd-msg" role="status"><span>' + esc(SAID) + "</span></p>" : "") + CLOSED.map(function (w) { return '<p class="fd-msg" role="status"><span>✔ ' + L("Closed in ", "Resuelto en ") + "<code>" + esc(lastOf(w.to)) + "</code>: «" + esc(w.title) + "». " + L("The new measure no longer has it.", "La medida nueva ya no lo tiene.") + "</span></p>"; }).join(""); };
  function stillHtml(x, t) {
    var w = watched(x, t);
    if (!w) return "";
    if (!w.still) return '<p class="fd-note fd-wait">' + L("Waiting for your LLM: when it closes the gap and reindexes, this page updates by itself and tells you.", "Esperando a tu LLM: cuando resuelva el hueco y reindexe, esta página se actualiza sola y te avisa.") + "</p>";
    return '<p class="fd-msg error" role="status">' + L("The brain changed, but this gap is still here" + (w.still < w.of ? " (" + w.still + " of " + w.of + ")" : "") + ". If your LLM declared it, reindexing may be missing.", "El cerebro cambió, pero este hueco sigue" + (w.still < w.of ? " (" + w.still + " de " + w.of + ")" : "") + ". Si tu LLM ya lo declaró, puede faltar reindexar.") +
      ' <button type="button" class="button" data-action="apply" data-brain="' + esc(brainOf(x)) + '">' + L("Reindex ", "Reindexar ") + esc(brainOf(x)) + "</button></p>";
  }
  // ts: the gaps it is about, or nothing for a call that is none. No qs: a file with nothing to follow.
  function explain(g, x, id, title, qs, ts) {
    var ready = function (code, why) {
      var text = qs ? promptOf(g, x, title, qs, code, ts) : promptBlank(x, code);
      var note = code ? L("It carries the code of the file (" + plural(code.lines.length, "line", "lines") + (code.trimmed ? ", its beginning: the file is longer" : "") + "), with any secret masked" + (qs ? ", and who uses it." : "."), "Lleva el código del archivo (" + plural(code.lines.length, "línea", "líneas") + (code.trimmed ? ", el principio: el archivo es más largo" : "") + "), con las claves tapadas" + (qs ? ", y quién lo usa." : "."))
        : L("It goes without the code" + (why ? " (" + why + ")" : "") + ": paste it in an LLM that can open the project.", "Va sin el código" + (why ? " (" + why + ")" : "") + ": pegalo en un LLM que pueda abrir el proyecto.");
      var end = function (ok) { ASK = ok ? { id: id, note: L("✔ Prompt copied: paste it in your LLM. ", "✔ Prompt copiado: pegalo en tu LLM. ") + note } : { id: id, error: true, note: L("The browser did not allow copying: copy it from here. ", "El navegador no dejó copiar: copialo de acá. ") + note, text: text }; (ts || []).forEach(function (t) { watch(x, t); }); paintList(); };
      var nav = typeof navigator !== "undefined" ? navigator : null;
      if (!nav || !nav.clipboard || !nav.clipboard.writeText) { end(false); return; }
      nav.clipboard.writeText(text).then(function () { end(true); }, function () { end(false); });
    };
    if (!ED || !brainOf(x)) { ready(null, ""); return; }
    ASK = { id: id, note: L("Reading the code…", "Leyendo el código…") }; paintList();
    request("GET", "/api/file?content=1&mask=1&brain=" + encodeURIComponent(brainOf(x)) + "&file=" + encodeURIComponent(idServer(x)))
      .then(function (d) { ready(d.lines ? d : null, d.error || ""); }, function (e) { ready(null, e.message); });
  }
  var COPY_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"></rect><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"></path></svg>';
  var buttonExplain = function (id, g, x, i, kind) { return '<button type="button" class="button fd-copy" data-action="explain" data-k="' + esc(id) + '" data-in="' + esc(g.k) + '" data-a="' + esc(x.to) + '" data-i="' + i + '" data-of="' + kind + '" title="' + esc((kind === "gap" ? L("Copies a prompt for your own LLM: it explains the code, proposes how to close the gap, asks you what it needs and closes it", "Copia un prompt para tu propio LLM: te explica el código, propone cómo resolver el hueco, te pregunta lo que necesita y lo resuelve") : L("Copies a prompt for your own LLM: what this code is for and who uses it", "Copia un prompt para tu propio LLM: para qué sirve este código y quién lo usa"))) + '">' + COPY_ICON + L("Explain what it does", "Explicar funcionalidad") + "</button>"; };
  var buttonBlank = function (id, g, x) { return ' <button type="button" class="button small fd-copy" data-action="explain" data-k="' + esc(id) + '" data-in="' + esc(g.k) + '" data-a="' + esc(x.to) + '" data-i="0" data-of="blank" title="' + esc(L("Copies a prompt for your own LLM: whether this file does something FlowBrain did not see", "Copia un prompt para tu propia IA: si este archivo hace algo que FlowBrain no vio")) + '">' + COPY_ICON + L("Ask your AI", "Consultar a tu IA") + "</button>"; };
  var askHtml = function (id) { return !ASK || ASK.id !== id ? "" : '<p class="fd-msg' + (ASK.error ? " error" : "") + '" role="status">' + esc(ASK.note) + "</p>" + (ASK.text ? '<textarea class="fd-prompt" readonly rows="8" aria-label="Prompt">' + esc(ASK.text) + "</textarea>" : ""); };

  var blankOf = function (ep) { if (!BLANK) indexWalks(); return BLANK[ep] || null; };
  // What an endpoint or a screen lacks, as the end of its way.
  function endText(t) {
    var T = { unfinished: L("It ends in a method that is not implemented.", "Termina en un método sin implementar."), no_reach: L("From here on it reaches no table, service or queue.", "De acá no llega a ninguna tabla, servicio ni cola."), no_response: L("It does not say what it returns.", "No dice qué devuelve."), silent_screen: L("It calls no visible endpoint.", "No llama a ningún endpoint a la vista.") };
    return T[t[5]] || esc(say(t));
  }
  // An endpoint may end there on purpose (it clears a cookie, it answers a fixed text): one click says so (dec. 417).
  function endsHere(x, n) {
    return !ED || !brainOf(x) ? "" : " " + L("If the code does nothing else, it is not a gap:", "Si el código no hace nada más, no es un hueco:") + ' <button type="button" class="button small" data-action="ends-here" data-a="' + esc(x.to) + '" data-n="' + esc(n) + '"' + (busy ? " disabled" : "") + ">" + L("Yes, it ends here", "Sí, termina acá") + "</button>";
  }
  // The gaps of a file, in one card (dec. 410): what goes wrong in the same endpoint or method is told together, one mark for
  // each problem, and the buttons go once. ts: [{ t: gap, i: its position in the file }], from the screen to the data.
  function gapHtml(g, x, ts) {
    var one = ts.length === 1, t = ts[0].t, w = wordsOf(t), qs = [].concat.apply([], ts.map(function (y) { return placesOf(y.t); })), id = g.k + "|" + x.to + "|" + ts.map(function (y) { return y.i; }).join(","), use = usesOf(x, qs), r = use || reachedBy(x, qs), rule = ts.map(function (y) { return say(y.t); }).join(" · ");
    // By method: one way to get there, with each line where it stops. By endpoint or screen: its way, with all it lacks at the end.
    var groups = {}, gs = [], ends_ = {}, es = [], loose = "";
    ts.forEach(function (z) {
      var t = z.t, by = {}, order = [];
      // Each place once: several accesses on the same line say all their tables together.
      placesOf(t).forEach(function (q) { var k = q.l === undefined ? "n" + q.n : "l" + q.l; if (!by[k]) { by[k] = { q: q, about: [] }; order.push(k); } if (q.n) by[k].about.push(cardOf(q.n)); else if (q.c) by[k].about.push("<code>" + esc(q.c) + "</code>"); });
      order.forEach(function (k, j) {
        var y = by[k], about = unique(y.about).join(", "), at = id + "|" + z.i + "|" + j;
        if (y.q.l === undefined && y.q.n) {
          if (!ends_[y.q.n]) { ends_[y.q.n] = { n: y.q.n, code: codeOf("c|" + at, x, y.q.n, rule), about: about, stops: "", plain: one && t[5] !== "no_reach" && t[5] !== "unfinished" }; es.push(ends_[y.q.n]); }
          // The step says it, where it is.
          if (t[5] === "unfinished" && blankOf(y.q.n)) return;
          ends_[y.q.n].stops += row1("stop", "✕", endText(t) + (t[5] === "no_reach" ? endsHere(x, y.q.n) : ""));
          return;
        }
        if (y.q.l === undefined) { loose += "<p>" + about + "</p>"; return; }
        var p = place("g|" + at, x, y.q.l, y.q.s || "", rule);
        if (!y.q.s) { loose += "<p>" + p.name + p.copy + (about ? " <small>→</small> " + about : "") + (one ? "" : " <small>" + esc(say(t)) + "</small>") + "</p>" + p.box; return; }
        if (!groups[y.q.s]) { groups[y.q.s] = { s: y.q.s, name: p.name + p.copy, box: p.box, stops: "" }; gs.push(groups[y.q.s]); }
        else if (p.box) groups[y.q.s].box += p.box;
        groups[y.q.s].stops += row1(t[5] === "no_columns" ? "part" : "stop", t[5] === "no_columns" ? "!" : "✕", (t[5] === "no_columns" ? "" : "<b>" + L("It stops here. ", "Acá se corta. ") + "</b>") + stopText(t[5], y.q.l, about));
      });
    });
    var where = gs.map(function (y) {
      var rs = routesTo(x, y.s), more = rs.slice(1);
      var from = rs[0] && (rs[0].ep || rs[0].screens[0]), dk = "w|" + id + "|" + y.s, draws = drawable() && !!from;
      return '<div class="fd-way">' + routeHtml(rs[0], y.name + (draws ? walkButton(dk, from, "m:" + x.to + "#" + y.s) : ""), y.stops) + y.box + (draws ? walkBox(dk) : "") + (more.length ? '<details class="fd-through"><summary>' + L("See " + plural(more.length, "more way that gets here", "more ways that get here"), "Ver " + plural(more.length, "recorrido más que llega acá", "recorridos más que llegan acá")) + "</summary>" + more.map(function (r) { return routeHtml(r, "<code>" + esc(y.s) + "</code>", ""); }).join("") + "</details>" : "") + "</div>";
    }).join("") + es.map(function (y) {
      if (y.plain) return "<p>" + y.about + y.code.button + "</p>" + y.code.box;
      return '<div class="fd-way">' + (isA("endpoint")(y.n) ? walkedHtml(y.n, y.stops, y.code.button) : '<ol class="fd-route">' + okRow((KIND_OF(y.n) ? "<small>" + KIND_OF(y.n) + "</small> " : "") + y.about + y.code.button) + y.stops + "</ol>") + y.code.box + "</div>";
    }).join("") + loose;
    // By what the walks really go through: a generic executor would bring the features of everything it runs.
    var touched = featuresOf(x, reachedBy(x, qs).eps);
    var ends = [r.eps.filter(function (e) { return !qs.some(function (q) { return q.n === e; }); }).map(cardOf), r.screens.filter(function (e) { return !qs.some(function (q) { return q.n === e; }); }).map(cardOf)];
    var lead = [ends[0].length ? plural(ends[0].length, "endpoint", "endpoints") : "", ends[1].length ? plural(ends[1].length, L("screen", "pantalla"), L("screens", "pantallas")) : ""].filter(Boolean).join(L(" and ", " y "));
    var links = (ends[0].length ? "<p>" + "Endpoints: " + ends[0].join(", ") + "</p>" : "") + (ends[1].length ? "<p>" + L("Screens: ", "Pantallas: ") + ends[1].join(", ") + "</p>" : "");
    var file = place("f|" + id, x, null, "", rule), each = function (f) { return ts.map(function (y) { return f(y.t); }).join(""); };
    var link = function (t) { var e = CHAIN.filter(function (c) { return c[1].indexOf(t[0]) >= 0; })[0]; return e ? L(e[0][0], e[0][1]) : ""; };
    // What each problem means: with several, one line each, with the link of the chain it is of.
    var miss = one ? (w ? '<p class="fd-use"><b>' + L("What you miss: ", "Qué te perdés: ") + "</b>" + esc(w[1]) + "</p>" : "")
      : '<p class="fd-use"><b>' + L("What you miss, and what to do:", "Qué te perdés y qué hacer:") + '</b></p><ul class="fd-each">' + each(function (t) { var v = wordsOf(t); return "<li><b>" + (v ? esc(v[0]) : withCode(t[2])) + "</b> <small>" + esc(link(t)) + "</small><br>" + (v ? esc(v[1] + " " + v[2]) : withCode(t[3])) + "</li>"; }) + "</ul>";
    var acts = unique(ts.map(function (y) { return actionName(g, x, y.t); })).join("");
    return '<div class="fd-gap"><p class="fd-says"><b>' + (!one && es.length === 1 && !gs.length && !loose ? esc(nameOf(es[0].n)) + "</b>: <b>" : "") + (!one ? plural(ts.length, L("problem", "problema"), L("problems", "problemas")) : w ? esc(w[0]) : withCode(t[2])) + "</b> <small>" + L("in ", "en ") + "</small>" + file.name + file.copy + "</p>" + file.box +
      (touched.length ? '<p class="fd-use"><b>' + L(touched.length === 1 ? "Feature: " : "Features: ", touched.length === 1 ? "Funcionalidad: " : "Funcionalidades: ") + "</b>" + touched.map(cardOf).join(", ") + "</p>" : '<p class="fd-use"><b>' + L("Feature: ", "Funcionalidad: ") + "</b>" + noOwner(x) + "</p>") +
      where + miss + usesHtml(use) +
      unique(qs.map(function (q) { return q.w; }).filter(Boolean)).map(function (s) { return '<p class="fd-use"><b>' + L("You already answered: ", "Ya respondiste: ") + "</b>«" + esc(s) + "». " + L("If that means it is outside the project, say it with the button below.", "Si eso quiere decir que es de afuera del proyecto, decilo con el botón de abajo.") + "</p>"; }).join("") +
      (lead ? '<details class="fd-through"><summary>' + L("It shows in ", "Se nota en ") + lead + "</summary>" + links + "</details>" : "") +
      '<div class="fd-task"><p class="fd-note">' + (!one ? L("Leaving out, explaining and requesting are for all of them.", "Excluir, explicar y pedir valen para todos.") : w ? esc(w[2]) : withCode(t[3])) + '</p><div class="fd-actions">' + acts + each(function (t) { return (canBeOutside(x, t) ? opener(g, x, "outside:" + t[5], L("It is an external service", "Es un servicio externo")) : "") + (canBeLibrary(x, t) ? opener(g, x, "library", L("It is a library's", "Es de una librería")) : ""); }) +
      (ED && brainOf(x) ? opener(g, x, "exclude:" + kindsOf(ts), L("Leave out of the analysis", "Excluir del análisis")) : "") + buttonExplain(id, g, x, ts.map(function (y) { return y.i; }).join(","), "gap") + (gapsRequested(x).length ? buttonAdd("a|" + x.to, [x], L("Request this file", "Pedir este archivo")) : "") + "</div></div>" + askHtml(id) + unique(ts.map(function (y) { return stillHtml(x, y.t); })).join("") + each(function (t) {
        return (isOpen(g, x, "outside:" + t[5]) ? outsidePanel(x, t) : "") + (t[5] === "unresolved" && isOpen(g, x, "library") ? libraryPanel(x, t) : "") + (open && open.g === g.k && open.to === x.to && open.what === t[0] && t[1] === 1 ? panel(x) : "");
      }) + (isOpen(g, x, "exclude:" + kindsOf(ts)) ? excludePanel(x, ts.map(function (y) { return y.t; })) : "") + "</div>";
  }
  var kindsOf = function (ts) { return ts.map(function (y) { return y.t[5]; }).join(","); };
  function outsideHtml(g) {
    var xs = outsideOf(g);
    if (!xs.length) return "";
    return "<section><h3>" + L("External services", "Servicios externos") + " <small>" + num(xs.length) + '</small></h3><p class="fd-note">' + L("These calls leave the project, and somebody already said where to: they are not gaps.", "Estas llamadas salen del proyecto, y alguien ya dijo adónde: no son huecos.") + "</p>" +
      xs.map(function (y, i) {
        var id = "x|" + g.k + "|" + y.x.to + "|" + y.q.l, p = place(id, y.x, y.q.l, y.q.s || "", y.q.w || y.q.b);
        return '<div class="fd-gap"><p class="fd-says"><span class="chip">' + L("External", "Externo") + "</span> <b>" + esc(y.q.w || L("Service outside the project", "Servicio de afuera del proyecto")) + "</b></p><p>" + p.name + p.copy + (y.q.c ? " <small>→</small> <code>" + esc(y.q.c) + "</code>" : "") + " <small>" + esc(y.q.b) + "</small></p>" + p.box + usesHtml(usesOf(y.x, [y.q])) +
          '<div class="fd-actions">' + buttonExplain(id, g, y.x, i, "outside") + (ED && brainOf(y.x) ? '<button type="button" class="button" data-action="inside" data-a="' + esc(y.x.to) + '" data-line="' + y.q.l + '">' + L("It is not external", "No es externo") + "</button>" : "") + "</div>" + askHtml(id) + messageOf(y.x) + "</div>";
      }).join("") + "</section>";
  }
  function librariesHtml(g) {
    var xs = librariesOf(g);
    if (!xs.length) return "";
    return "<section><h3>" + L("Calls to libraries", "Llamadas a librerías") + " <small>" + num(xs.length) + '</small></h3><p class="fd-note">' + L("Somebody said these go to a library: there is no code of the project to follow, and they are not gaps.", "Alguien dijo que estas van a una librería: no hay código del proyecto para seguir, y no son huecos.") + "</p>" +
      xs.map(function (y, i) {
        var id = "y|" + g.k + "|" + y.x.to + "|" + y.q.l + "|" + i, p = place(id, y.x, y.q.l, y.q.s || "", y.q.c);
        return '<div class="fd-gap"><p class="fd-says"><span class="chip">' + L("Library", "Librería") + "</span> <b>" + esc(y.q.w || L("Which one was not said", "No se dijo cuál")) + "</b></p><p>" + p.name + p.copy + " <small>→</small> <code>" + esc(y.q.c) + "</code></p>" + p.box + usesHtml(usesOf(y.x, [y.q])) +
          '<div class="fd-actions">' + buttonExplain(id, g, y.x, i, "library") + (ED && brainOf(y.x) ? '<button type="button" class="button" data-action="no-library" data-a="' + esc(y.x.to) + '" data-line="' + y.q.l + '" data-call="' + esc(y.q.c) + '">' + L("It is not a library's", "No es de una librería") + "</button>" : "") + "</div>" + askHtml(id) + messageOf(y.x) + "</div>";
      }).join("") + "</section>";
  }
  // ---------- Left out of the analysis: a person said it is no gap (dec. 409) ----------
  // What is left out: an endpoint, with all its gaps, or this kind of gap in a method. Each one once.
  function leavable(x, ts) {
    var seen = {}, out = [];
    ts.forEach(function (t) { (placesOf(t).length ? placesOf(t) : [{}]).forEach(function (q) {
      var ep = q.n && isA("endpoint")(q.n), about = q.c || (q.n ? idLocal(x, q.n) : "");
      var it = ep ? { endpoint: idLocal(x, q.n) } : { gap: t[5] }, k;
      if (!ep && q.s) it["in"] = q.s;
      if (!ep && about) it.about = about;
      k = JSON.stringify(it);
      if (seen[k]) return;
      seen[k] = true;
      out.push({ it: it, says: ep ? "<code>" + esc(nameOf(q.n)) + "</code>" : (q.s ? "<code>" + esc(q.s) + "</code>" : esc(lastOf(parts(x).path))) + (q.n || q.c ? " → <code>" + esc(q.n ? nameOf(q.n) : q.c) + "</code>" : "") + (ts.length > 1 && !ep ? " <small>" + esc((words(t[5], 1) || [say(t)])[0].replace(/^1 /, "")) + "</small>" : "") });
    }); });
    return out;
  }
  function excludePanel(x, ts) {
    var xs = leavable(x, ts), ep = xs.some(function (y) { return y.it.endpoint; });
    return '<div class="fd-edit sp-form"><p class="fd-note">' + L("It stops being a gap and leaves the measure: it counts neither as followed nor as missing. It stays listed below, and you can bring it back.", "Deja de ser un hueco y sale de la medida: no cuenta ni como seguido ni como pendiente. Queda en la lista de abajo y se puede volver a analizar.") +
      (ep ? " " + L("An endpoint leaves with all its gaps.", "Un endpoint sale con todos sus huecos.") : "") + "</p>" +
      (xs.length > 1 ? xs.map(function (y, i) { return '<label class="fd-pick"><input type="checkbox" id="fd-z-' + i + '" checked> <span>' + y.says + "</span></label>"; }).join("") : "<p>" + xs[0].says + "</p>") +
      '<label for="fd-z-why">' + L("Why (optional)", "Por qué (opcional)") + '</label><div class="fd-line"><input id="fd-z-why" type="text" maxlength="1000" autocomplete="off" placeholder="' + esc(L("It only says the server is alive", "Solo dice que el servidor está vivo")) + '"></div>' +
      '<div class="fd-actions"><button type="button" class="button pri" data-action="exclude" data-a="' + esc(x.to) + '" data-kind="' + esc(ts.map(function (t) { return t[5]; }).join(",")) + '"' + (busy ? " disabled" : "") + ">" + L("Leave out", "Excluir") + "</button></div></div>";
  }
  var excludedOf = function (g) { return [].concat.apply([], g.files.map(function (x) { return (x.z || []).map(function (q, i) { return { x: x, q: q, i: i }; }); })); };
  function excludedHtml(g) {
    var xs = excludedOf(g);
    if (!xs.length) return "";
    return "<section><h3>" + L("Left out of the analysis", "Excluido del análisis") + " <small>" + num(xs.length) + '</small></h3><ul class="list">' + xs.map(function (y) {
      var q = y.q, w = words(q.k, 1), code = q.n && q.l === undefined ? codeOf("z|" + g.k + "|" + y.x.to + "|" + y.i, y.x, q.n, "") : { button: "", box: "" };
      return "<li>" + (q.s ? "<code>" + esc(q.s) + "</code> " : "") + (q.n ? cardOf(q.n) : q.c ? "<code>" + esc(q.c) + "</code>" : "") + " <small>" + esc(lastOf(parts(y.x).path)) + (w ? " · " + esc(w[0].replace(/^1 /, "")) : "") + "</small>" + code.button + (q.w ? "<div><small>" + L("Why: ", "Por qué: ") + esc(q.w) + "</small></div>" : "") +
        (ED && brainOf(y.x) ? ' <button type="button" class="button small" data-action="include" data-a="' + esc(y.x.to) + '" data-i="' + y.i + '"' + (busy ? " disabled" : "") + ">" + L("Analyze it again", "Volver a analizarlo") + "</button>" : "") + code.box + "</li>";
    }).join("") + "</ul></section>";
  }
  // The measure is another one: the page is loaded again where it was, and says it at the top.
  function leaveOut(x, items, why, undo) {
    if (busy || !items.length) return;
    busy = true; MSG = { to: x.to, text: L("Saving…", "Guardando…") }; paintList();
    request("POST", "/api/edit", { type: "exclude", brain: brainOf(x), file: idServer(x), items: items, why: why || undefined, undo: !!undo }).then(function (r) {
      busy = false;
      try { sessionStorage.setItem(KEY_SAID, (undo ? L("It is analyzed again.", "Se vuelve a analizar.") : L("Left out of the analysis. It is at the end of its feature, in case you want it back.", "Excluido del análisis. Está al final de su funcionalidad, por si lo querés de vuelta.")) + " (" + r.written + ")"); } catch (e) { /* no storage */ }
      save(); location.reload();
    }).catch(function (e) { busy = false; MSG = { to: x.to, text: e.message, error: true }; paintList(); });
  }
  // All that is left of a file, with the reason the agent gave.
  var leaveButton = function (x) { return !ED || !brainOf(x) || !x.t.length ? "" : '<div class="fd-action"><button type="button" class="button small" data-action="fd-leave" data-k="' + esc(x.to) + '"' + (busy ? " disabled" : "") + ">" + L("Leave it out, with that reason", "No contarlo, con ese motivo") + "</button></div>"; };
  function leaveWithReason(k) {
    var x = byFile(k), r = PD.result("fidelity", k);
    if (x && x.t.length) leaveOut(x, leavable(x, x.t).map(function (y) { return y.it; }), r && r.m && r.m.agent ? String(r.m.agent).slice(0, 900) : "", false);
  }
  // What the agent explained of the file the last time it was asked for.
  function explainedOf(x) {
    var r = PD.result ? PD.result("fidelity", x.to) : null, h = r && r.e && PD.explained ? PD.explained(r.e) : "";
    // Why it could not be closed, in view: the mark next to the button only says that there is a reason.
    if (r && !r.ok && r.m && r.m.agent) h = "<p>" + esc(r.m.agent) + "</p>" + leaveButton(x) + h;
    return h ? '<div class="fd-gap fd-told"><p class="fd-says"><b>' + L("What the agent said of ", "Lo que dijo el agente de ") + "</b><code>" + esc(lastOf(parts(x).path)) + "</code></p>" + h + "</div>" : "";
  }
  function messageOf(x) {
    if (!MSG || MSG.to !== x.to) return "";
    return '<p class="fd-msg' + (MSG.error ? " error" : "") + '">' + esc(MSG.text) + (MSG.apply ? ' <button type="button" class="button" data-action="apply" data-brain="' + esc(MSG.apply) + '">' + L("Reindex " + esc(MSG.apply) + " now", "Reindexar " + esc(MSG.apply) + " ahora") + "</button>" : "") + (MSG.reload ? ' <button type="button" class="button" data-action="reload">' + L("See the new measure", "Ver la medida nueva") + "</button>" : "") + "</p>";
  }
  function gapsHtml(g) {
    if (!g.bad.length) return g.p === null ? "" : '<p class="fd-ok">' + L("Complete: everything the index saw in this code was followed to the end.", "Completa: todo lo que el índice vio en este código lo siguió hasta el final.") + "</p>";
    // From the screen to the data, like the chain above. told: what is said once per file.
    var told = {}, place_ = function (t) { for (var i = 0; i < CHAIN.length; i++) if (CHAIN[i][1].indexOf(t[0]) >= 0) return i; return CHAIN.length; };
    var out = CHAIN.map(function (e) {
      var xs = g.bad.filter(function (x) { return x.t.some(function (t) { return e[1].indexOf(t[0]) >= 0 && shown(t); }); });
      if (!xs.length) return "";
      var v = sumOf(g.files, e[1]);
      return "<h4>" + L(e[0][0], e[0][1]) + " <small>" + L(num(v[0]) + " of " + num(v[1]) + " followed", num(v[0]) + " de " + num(v[1]) + " seguidas") + "</small></h4>" + xs.map(function (x) {
        // A file has one card, in the first link of the chain it lacks something in; the next ones say it is above.
        if (told[x.to]) return '<p class="fd-note">' + L("Also ", "También ") + "<code>" + esc(lastOf(parts(x).path)) + "</code>" + L(": it is in its card, above.", ": está en su tarjeta, más arriba.") + "</p>";
        told[x.to] = true;
        return gapHtml(g, x, x.t.map(function (t, i) { return { t: t, i: i }; }).filter(function (y) { return shown(y.t); }).sort(function (a, b) { return place_(a.t) - place_(b.t) || a.i - b.i; })) + explainedOf(x) + messageOf(x);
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
    var li = function (x, says) { var id = "l|" + g.k + "|" + x.to, q = place(id, x, null, parts(x).path, titleOf(g)), blank = g.files.indexOf(x) < 0; return "<li>" + q.name.replace(/ <small>[^<]*<\/small>$/, "") + " <small>" + says + "</small>" + q.copy + (blank ? buttonBlank(id, g, x) + askHtml(id) : "") + q.box + "</li>"; };
    var block = function (title, note, xs, says) { return xs.length ? '<details class="fd-through"' + (ASK && xs.some(function (x) { return ASK.id === "l|" + g.k + "|" + x.to; }) ? " open" : "") + "><summary>" + title + "</summary>" + (note ? '<p class="fd-note">' + note + "</p>" : "") + '<ul class="fd-places">' + xs.slice().sort(function (a, b) { return a.to < b.to ? -1 : 1; }).map(function (x) { return li(x, says(x)); }).join("") + "</ul></details>" : ""; };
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
      "<section>" + gapsHtml(g) + (con.length > 1 ? '<div class="fd-actions fd-all">' + buttonAdd("f|" + g.k, con, L("Request the " + num(con.length) + " files", "Pedir los " + num(con.length) + " archivos")) + "<small>" + L("Everything this feature is missing", "Todo lo que le falta a esta funcionalidad") + "</small></div>" : "") + "</section>" + outsideHtml(g) + librariesHtml(g) + excludedHtml(g) +
      (originHtml(g.files) ? "<section>" + originHtml(g.files) + "</section>" : "") + "<section>" + filesHtml(g) + "</section>" + '<p class="ct-more">' + to + "</p></div>";
  }
  function rowHtml(g, i) {
    var on = !!OPEN[g.k], chips = BRAINS.length > 1 ? g.cs.map(function (c) { return BRAINS[c] ? '<span class="chip">' + esc(BRAINS[c].name) + "</span>" : ""; }).join("") : "";
    return '<li class="fd-feat"><button type="button" class="fd-featrow" id="fd-f-' + i + '" data-action="open" data-k="' + esc(g.k) + '" aria-expanded="' + on + '"><span class="fd-name">' + (on ? "▾ " : "▸ ") + "<b>" + esc(titleOf(g)) + "</b>" + chips + "</span>" +
      (g.files.length ? chain(g.files) : '<span class="fd-note">' + (g.inc.length ? L("Its files have no relations to follow", "Sus archivos no tienen relaciones para seguir") : L("None of its files is in the index", "Ninguno de sus archivos está en el índice")) + "</span>") +
      '<span class="fd-sum">' + (g.p === null ? "" : '<b style="color:' + tone(g.p) + '">' + num(g.p) + "%</b> <small>" + L(num(g.v[0]) + " of " + num(g.v[1]), num(g.v[0]) + " de " + num(g.v[1])) + "</small>") + (g.miss ? '<span class="ct-tag">' + plural(g.miss, L("gap", "hueco"), L("gaps", "huecos")) + "</span>" : "") + (outsideOf(g).length ? '<span class="chip">' + plural(outsideOf(g).length, L("external", "externo"), L("external", "externos")) + "</span>" : "") + (librariesOf(g).length ? '<span class="chip">' + plural(librariesOf(g).length, L("to a library", "a una librería"), L("to libraries", "a librerías")) + "</span>" : "") + (excludedOf(g).length ? '<span class="chip">' + plural(excludedOf(g).length, L("left out", "excluido"), L("left out", "excluidos")) + "</span>" : "") + "</span></button>" + (on ? bodyHtml(g) : "") + "</li>";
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
    // Saying it is external or a library's needs nothing else from the file.
    if (/^(outside|exclude):/.test(que) || que === "library") return;
    var x = byFile(a);
    request("GET", "/api/file?brain=" + encodeURIComponent(brainOf(x)) + "&file=" + encodeURIComponent(idServer(x)))
      .then(function (d) { if (open && open.to === a) { DET = d; paintList(); } })
      .catch(function (e) { if (open && open.to === a) { open = null; MSG = { to: a, text: L("Could not read the file: ", "No se pudo leer el archivo: ") + e.message, error: true }; paintList(); } });
  }
  // say: the message, when the screen words it (in the viewer's language).
  function send(x, bodyContent, say) {
    if (busy || !x) return;
    bodyContent.brain = brainOf(x); bodyContent.file = idServer(x);
    busy = true; MSG = { to: x.to, text: L("Saving…", "Guardando…") }; paintList();
    request("POST", "/api/edit", bodyContent).then(function (r) {
      busy = false;
      ED.unapplied = r.unapplied || [];
      MSG = { to: x.to, text: (say && r.change ? say(r) : r.message) + " (" + r.written + ")", apply: r.missingReindex ? bodyContent.brain : null, reload: r.change && !r.missingReindex };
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
    // With several brains, the command asks which one: it goes with its name, ready to copy.
    var approve = function (c, more) { return "<code>flowbrain extractors approve" + (BRAINS.length > 1 && BRAINS[c] ? " --brain " + esc(BRAINS[c].name) : "") + (more || "") + "</code>"; };
    var line = function (x) {
      var last = x.v ? L(" Meanwhile, its last good result is used.", " Mientras tanto se usa su último resultado bueno.") : L(" Nothing it declares is in the index.", " Nada de lo que declara está en el índice.");
      var what = x.k === "failed" ? L("failed: ", "falló: ") + "<code>" + esc(x.e) + "</code>." + last
        : x.k === "unapproved" ? L("is new or changed, and nobody approved it on this machine (" + approve(x.c) + ").", "es nuevo o cambió, y nadie lo aprobó en esta máquina (" + approve(x.c) + ").") + last
        : x.k === "no_sandbox" ? L("did not run: this system has no sandbox (" + approve(x.c, " --without-sandbox") + " accepts running it).", "no corrió: este sistema no tiene sandbox (" + approve(x.c, " --without-sandbox") + " acepta correrlo así).") + last
        : L("returned " + num(x.now) + " items and last time it was " + num(x.before) + ": the code changed and it may be outdated.", "devolvió " + num(x.now) + " datos y la vez anterior fueron " + num(x.before) + ": el código cambió y puede estar desactualizado.");
      return "<li>" + (BRAINS.length > 1 && BRAINS[x.c] ? esc(BRAINS[x.c].name) + " · " : "") + "<code>" + esc(x.n) + "</code> " + what + "</li>";
    };
    var waiting = xs.filter(function (x) { return x.k === "unapproved" && x.v; }), rest = xs.filter(function (x) { return waiting.indexOf(x) < 0; });
    return '<div class="notice" id="fd-extractors">' + (rest.length ? "<p>" + L("What these project extractors declare is missing from the index, or comes from an earlier run:", "Lo que declaran estos extractores del proyecto falta en el índice, o viene de una corrida anterior:") + "</p><ul>" + rest.map(line).join("") + "</ul>" : "") +
      (waiting.length ? "<details><summary>" + L(plural(waiting.length, "project extractor waits", "project extractors wait") + " for your approval; meanwhile its last good result is used", plural(waiting.length, "extractor del proyecto espera", "extractores del proyecto esperan") + " tu aprobación; mientras tanto se usa su último resultado bueno") + "</summary><p>" + L("They are programs that run on your machine, so nobody approves them for you. Run ", "Son programas que corren en tu máquina, por eso nadie los aprueba por vos. Corré ") + unique(waiting.map(function (x) { return x.c; })).map(function (c) { return approve(c); }).join(L(" and ", " y ")) + ".</p><ul>" + waiting.map(function (x) { return "<li>" + (BRAINS.length > 1 && BRAINS[x.c] ? esc(BRAINS[x.c].name) + " · " : "") + "<code>" + esc(x.n) + "</code></li>"; }).join("") + "</ul></details>" : "") + "</div>";
  }
  function paintNotice(text) { var e = elem("fd-notice"); if (e && e.outerHTML !== undefined) e.outerHTML = notice(text); }
  // The number of the menu counts every file with gaps: the ones the filters leave out are said, with the way to see them.
  function hiddenHtml(xs) {
    var seen = {}, b = window.filtersBrain && window.filtersBrain.brain ? window.filtersBrain.brain() : "", all = F.files.filter(function (x) { return x.p < 100 && (!b || brainOf(x) === b); });
    xs.forEach(function (g) { g.files.forEach(function (x) { seen[x.to] = true; }); });
    var n = all.filter(function (x) { return !seen[x.to]; }).length;
    return !n ? "" : '<p class="notice"><span>' + L(plural(n, "file with gaps is", "files with gaps are") + " not here because of the filters" + (n < all.length ? ", of the " + num(all.length) + " there are" : "") + ".", plural(n, "archivo con huecos no se ve", "archivos con huecos no se ven") + " acá por los filtros" + (n < all.length ? ", de los " + num(all.length) + " que hay" : "") + ".") + '</span> <button type="button" class="button" data-action="show-gaps">' + L("See the ones with gaps", "Ver los que tienen huecos") + "</button></p>";
  }
  function list() {
    var xs = fl.filter();
    if (!xs.length) return fl.empty(feats()) + hiddenHtml(xs);
    var con = xsOfButton("l|"), all = feats();
    return fl.result(xs, "", con.length ? buttonAdd("l|", con, con.length === 1 ? L("Request what is missing", "Pedir lo que falta") : L("Request what the " + num(con.length) + " files are missing", "Pedir lo que falta en los " + num(con.length) + " archivos")) : "") + hiddenHtml(xs) +
      '<ul class="fd-feats">' + xs.map(function (g) { return rowHtml(g, all.indexOf(g)); }).join("") + "</ul>";
  }

  // ---------- Resolve everything, on top ----------
  // How many files and how much it costs is said before; nothing runs until it is confirmed.
  var ALL = false;
  function topHtml() {
    var n = rows.filter(function (x) { return x.t.some(askable); }).length, blank = rows.reduce(function (s, x) { return s + x.t.reduce(function (c, t) { return c + (askable(t) ? 0 : placesOf(t).length || 1); }, 0); }, 0);
    var yours = blank ? L(plural(blank, "endpoint ends", "endpoints end") + " in a method that is not implemented: that is code to write, not something to declare.", plural(blank, "endpoint termina", "endpoints terminan") + " en un método sin implementar: es código para escribir, no algo para declarar.") : "";
    if (!n) return yours ? "<p>" + yours + "</p>" : "";
    var gaps = rows.reduce(function (s, x) { return s + x.t.filter(askable).reduce(function (c, t) { return c + (placesOf(t).length || 1); }, 0); }, 0);
    var mo = PD.agent && PD.model ? PD.model() : null, one = mo && typeof mo.costByFidelityUsd === "number" ? mo.costByFidelityUsd : null, now = Math.min(n, PD.cap || n);
    var cost = !mo ? "" : one === null ? L("There is no estimate for " + esc(mo.name) + ": the actual cost shows while it runs.", "No hay estimación para " + esc(mo.name) + ": el costo real se ve mientras corre.") : L("Estimated cost: ", "Costo estimado: ") + "<b>≈ " + PD.dollars(one * now) + "</b> " + L("with ", "con ") + esc(mo.name) + ".";
    var head = "<p><b>" + L(plural(gaps, "gap", "gaps") + " in " + files(n), plural(gaps, "hueco", "huecos") + " en " + files(n)) + "</b> " + (mo ? cost : "") + (yours ? "<br>" + yours : "") + "</p>";
    if (PD.run && PD.runLive && PD.runLive(PD.run("fidelity"))) return "<p><b>" + L("The agent is working on the gaps.", "El agente está resolviendo los huecos.") + '</b></p><button type="button" class="button sp-request" data-action="all-see">' + L("See the progress", "Ver el avance") + "</button>";
    if (!mo) return head + '<button type="button" class="button sp-request" data-action="all-list" title="' + esc(L("There is no agent to run it from here: it prepares the request, to download it and give it to yours", "Desde acá no hay un agente que lo corra: arma el pedido, para descargarlo y dárselo al tuyo")) + '">' + L("Prepare the request with everything", "Armar el pedido con todo") + "</button>";
    if (!ALL) return head + '<button type="button" class="button sp-request" data-action="all-ask">' + L("Resolve everything with the agent", "Resolver todo con el agente") + "</button>";
    var ds = everything().slice(0, now).map(function (e) { return e.data; });
    return head + '<div class="fd-confirm">' + PD.selector("fd-all", false) + "<ul><li>" + L("It goes in " + plural(batchesOfList(ds), "batch", "batches") + ", and each brain is reindexed after its own. You can cancel it.", "Va en " + plural(batchesOfList(ds), "tanda", "tandas") + ", y después de cada una se reindexa su cerebro. Lo podés cancelar.") + "</li><li>" +
      L("It reads your code and does not change it: it only writes in the .flowbrain folder.", "Lee tu código y no lo cambia: solo escribe en la carpeta .flowbrain.") + "</li><li>" + L("Of each file it tells you what it is for, what it did and what it needs you to say.", "De cada archivo te dice para qué sirve, qué hizo y qué necesita que le digas.") + "</li>" +
      (now < n ? "<li><b>" + L("A request carries up to " + num(now) + " files: this one takes the first " + num(now) + " of " + num(n) + ".", "Un pedido lleva hasta " + num(now) + " archivos: este lleva los primeros " + num(now) + " de " + num(n) + ".") + "</b></li>" : "") + '</ul><div class="fd-actions"><button type="button" class="button sp-request" data-action="all-go">' + L("Start with " + files(now), "Empezar con " + files(now)) + '</button><button type="button" class="button" data-action="all-no">' + L("Not now", "Ahora no") + "</button></div></div>";
  }
  function paintTop() { var e = elem("fd-top"); if (e) e.innerHTML = topHtml(); }
  if (PD.listen) PD.listen(function (ev) { if (F && (ev === "jobs" || ev === "chosen")) paintTop(); });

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
  function paintList() { elem("fd-list").innerHTML = list(); placeDraw(); }
  compareWatched(); look();
  function paintAll() {
    if (!F) {
      root.innerHTML = "<h1>" + L("Fidelity", "Fidelidad") + '</h1><p class="notice">' + L("There is no code index, so there are no files to measure. Fidelity comes from what <code>flowbrain index</code> leaves in <code>_build/files</code> and <code>_build/extraction</code>: run <code>flowbrain index</code> on each repo and then <code>flowbrain compile</code>.", "No hay índice de código, así que no hay archivos para medir. La fidelidad sale de lo que deja <code>flowbrain index</code> en <code>_build/files</code> y <code>_build/extraction</code>: corré <code>flowbrain index</code> sobre cada repo y después <code>flowbrain compile</code>.") + "</p>";
      return;
    }
    if (!rows.length && !INC.length) {
      root.innerHTML = "<h1>" + L("Fidelity", "Fidelidad") + "</h1>" + noticeExtractors() + '<p class="notice">' + L("The index found no files to measure. Run <code>flowbrain index</code> on each repo and then <code>flowbrain compile</code>.", "El índice no encontró ningún archivo para medir. Corré <code>flowbrain index</code> sobre cada repo y después <code>flowbrain compile</code>.") + "</p>";
      return;
    }
    root.innerHTML = "<h1>" + L("Fidelity", "Fidelidad") + '</h1><p class="subtitle">' + L("How far you can trust what FlowBrain says of each feature, and what it is missing.", "Cuánto podés confiar en lo que FlowBrain dice de cada funcionalidad, y qué le falta.") + "</p>" + notice(null) + '<div id="fd-closed">' + closedHtml() + "</div>" + '<div id="fd-top" class="fd-top">' + topHtml() + "</div>" + fl.html() + howHtml() + '<div id="fd-list">' + list() + "</div>" + noticeExtractors();
  }
  function refresh(all) { save(); if (all) { paintAll(); placeDraw(); } else { fl.paintCharts(); paintList(); } }
  // "#/fidelity/<feature>": that one, open and in view, whatever was filtered.
  function show(id) {
    if (blocks) blocks.fresh();
    var find = function () { return id ? feats().filter(function (g) { return g.ids.indexOf(id) >= 0; })[0] : null; }, g = F ? find() : null;
    if (F && id && (!g || fl.filter().indexOf(g) < 0)) { fl.clean(true); g = find(); }
    if (g) { OPEN[g.k] = true; save(); }
    // The router took the drawing back to the map.
    if (DRAW) DRAW.out = false;
    paintAll(); placeDraw();
    var li = g ? elem("fd-f-" + feats().indexOf(g)) : null;
    if (li && li.scrollIntoView) { li.scrollIntoView({ block: "start" }); return true; }
    return false;
  }

  if (blocks) { blocks.listen(root); if (PD && PD.root) PD.root(root); }

  // What happens inside the drawing is the drawing's.
  var inDraw = function (ev) { return !!(ev.target && ev.target.closest && drawable() && ev.target.closest("#app")); };
  root.addEventListener("click", function (ev) {
    if (inDraw(ev)) return;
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
    if (action === "walk") {
      // From a step of the way: the same drawing, on that piece.
      var wk = b.getAttribute("data-k"), wn = b.getAttribute("data-n"), wm = b.getAttribute("data-m") || "";
      if (!wk) { var way = b.closest(".fd-way"), own = way && way.querySelector('[data-action="walk"][data-k]'); wk = own ? own.getAttribute("data-k") : ""; if (!wk) return; }
      else if (DRAW && DRAW.k === wk) { DRAW = null; V.release(); paintList(); return; }
      if (DRAW) V.release();
      DRAW = { k: wk, n: wn, m: wm, out: false };
      paintList();
      var dr = elem("fd-draw"); if (dr && dr.scrollIntoView) dr.scrollIntoView({ block: "nearest" });
      return;
    }
    if (action === "request") { PD.add("fidelity", b.getAttribute("data-k")); return; }
    if (action === "resolve") { resolveIt(x.to, b.getAttribute("data-what"), b.getAttribute("data-in")); return; }
    if (action === "reload") { save(); location.reload(); return; }
    if (action === "apply") { apply(b.getAttribute("data-brain")); return; }
    if (action === "show-gaps") { var kept = fl.S().brain; fl.clean(true); fl.put({ brain: kept, group: "gaps" }); return; }
    if (action === "all-ask") { ALL = true; paintTop(); return; }
    if (action === "all-no") { ALL = false; paintTop(); return; }
    if (action === "all-go") { ALL = false; PD.sendNow("fidelity", everything()); paintTop(); return; }
    if (action === "all-see") { PD.stage("working"); return; }
    if (action === "all-list") { PD.add("fidelity", "t|"); return; }
    if (action === "explain") {
      var gx = feats().filter(function (y) { return y.k === b.getAttribute("data-in"); })[0], is = String(b.getAttribute("data-i")).split(",").map(Number), ix = is[0];
      // A file with nothing to follow is not among the measured ones.
      var bx = gx && b.getAttribute("data-of") === "blank" ? gx.inc.filter(function (y) { return y.to === b.getAttribute("data-a"); })[0] : null;
      if (bx) { explain(gx, bx, b.getAttribute("data-k"), "", null); return; }
      if (!gx || !x) return;
      var ask = b.getAttribute("data-of") === "outside" ? outsideOf(gx)[ix] : null, tx = is.map(function (i) { return x.t[i]; }).filter(Boolean);
      var lib = b.getAttribute("data-of") === "library" ? librariesOf(gx)[ix] : null;
      if (lib) { explain(gx, x, b.getAttribute("data-k"), "This call goes to a library" + (lib.q.w ? " (" + lib.q.w + ")" : "") + ".", [{ l: lib.q.l, s: lib.q.s, c: lib.q.c }]); return; }
      if (ask) explain(gx, x, b.getAttribute("data-k"), "This call goes to a service outside the project.", [ask.q]);
      else if (tx.length) explain(gx, x, b.getAttribute("data-k"), "", [].concat.apply([], tx.map(placesOf)), tx);
      return;
    }
    if (action === "outside" || action === "inside") {
      var lx = Number(b.getAttribute("data-line")), undo = action === "inside", calls = function (r) { return plural(r.calls || 1, L("call", "llamada"), L("calls", "llamadas")); };
      var bodyX = { type: "external", line: lx, what: undo ? null : value("fd-x-" + lx) || null };
      if (undo) bodyX.undo = true;
      send(x, bodyX, function (r) { return undo ? L("It counts as a gap again: ", "Vuelve a contar como hueco: ") + calls(r) + "." : L("External service: ", "Servicio externo: ") + calls(r) + L((r.calls === 1 ? " is" : " are") + " no longer a gap.", (r.calls === 1 ? " deja" : " dejan") + " de ser un hueco."); });
      return;
    }
    if (action === "path") {
      var nv = typeof navigator !== "undefined" ? navigator : null, was = b.innerHTML, told = function (ok) { b.innerHTML = "<span>" + (ok ? L("✔ Copied", "✔ Copiado") : L("Could not copy", "No se pudo copiar")) + "</span>"; setTimeout(function () { b.innerHTML = was; }, 1800); };
      if (/✔/.test(String(was))) return;
      if (!nv || !nv.clipboard || !nv.clipboard.writeText) { told(false); return; }
      nv.clipboard.writeText(b.getAttribute("data-text")).then(function () { told(true); }, function () { told(false); });
      return;
    }
    if (action === "exclude") {
      var kd = String(b.getAttribute("data-kind")).split(","), zs = leavable(x, x.t.filter(function (t) { return kd.indexOf(t[5]) >= 0; }));
      leaveOut(x, zs.filter(function (y, i) { var c = zs.length > 1 ? elem("fd-z-" + i) : null; return !c || c.checked; }).map(function (y) { return y.it; }), value("fd-z-why"), false);
      return;
    }
    if (action === "fd-leave") { leaveWithReason(b.getAttribute("data-k")); return; }
    if (action === "ends-here") { leaveOut(x, [{ gap: "no_reach", about: idLocal(x, b.getAttribute("data-n")) }], L("It ends here on purpose", "Termina acá a propósito"), false); return; }
    if (action === "include") {
      var qz = (x.z || [])[Number(b.getAttribute("data-i"))], ez = qz && qz.n && isA("endpoint")(qz.n);
      if (qz) { var iz = ez ? { endpoint: idLocal(x, qz.n) } : { gap: qz.k }, az = qz.c || (qz.n ? idLocal(x, qz.n) : ""); if (!ez && qz.s) iz["in"] = qz.s; if (!ez && az) iz.about = az; leaveOut(x, [iz], "", true); }
      return;
    }
    if (action === "library" || action === "no-library") {
      var off = action === "no-library", bodyY = { type: "library", line: Number(b.getAttribute("data-line")), call: b.getAttribute("data-call"), library: off ? null : value(b.getAttribute("data-from")) || null };
      if (off) bodyY.undo = true;
      send(x, bodyY, function () { return off ? L("It will count as a gap again when the brain is reindexed.", "Vuelve a contar como hueco cuando se reindexe el cerebro.") : L("Saved as a library's: it stops being a gap when the brain is reindexed.", "Guardada como de una librería: deja de ser un hueco cuando se reindexe el cerebro."); });
      return;
    }
    if (action === "declare-http") { var lh = Number(b.getAttribute("data-line")); send(x, { type: "http", line: lh, method: b.getAttribute("data-method"), path: value("fd-h-r-" + lh) }); return; }
    if (action === "declare-call") { var ll = Number(b.getAttribute("data-line")); send(x, { type: "call", line: ll, toward: b.getAttribute("data-toward") || value("fd-l-" + ll) }); return; }
  });
  root.addEventListener("change", function (ev) {
    if (inDraw(ev)) return;
    var id = ev.target && ev.target.id;
    if (id === "fd-all-prov") { PD.choose(String(ev.target.value || ""), null); return; }
    if (id === "fd-all-model") { PD.choose(null, String(ev.target.value || "")); return; }
    fl.handle(ev, "change");
  });
  root.addEventListener("input", function (ev) { if (inDraw(ev)) return; if (blocks && blocks.typed(ev.target)) return; fl.handle(ev, "input"); });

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
.fd-top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 16px; margin: 0 0 20px; padding: 14px 18px; border: 1px solid var(--border); border-radius: 12px; background: var(--card); } .fd-top:empty { display: none; } .fd-top .button.sp-request { display: inline-flex; align-items: center; gap: 6px; } .fd-top p { margin: 0; } .fd-confirm { flex-basis: 100%; } .fd-confirm ul { margin: 10px 0 14px; padding-left: 18px; font-size: 13px; }
.fd-line input[type=text] { width: 100%; height: 38px; padding: 0 12px; border: 1px solid var(--field-border); border-radius: 10px; background: var(--field-bg); color: var(--text); font: 400 13px var(--sans); }
.fd-copy { display: inline-flex; align-items: center; gap: 6px; } .fd-gap > .fd-msg, .fd-gap > .fd-prompt, .fd-gap > .fd-edit { margin-top: 14px; }
.fd-wait { margin-top: 10px; } #fd-closed .fd-msg { margin: 0 0 12px; }
.fd-prompt { width: 100%; font: 12px/1.5 var(--mono); } .fd-use { line-height: 1.6; }
.rq-why { margin: 6px 0 0; font-size: 13px; } .rq-why dt { color: var(--mid); } .rq-why dd { margin: 0 0 6px; }
.fd-gap { margin: 0 0 10px; padding: 12px 14px; border: 1px solid var(--border); border-radius: 10px; } .fd-says small { color: var(--mid); } .fd-gap .fd-task { margin-top: 10px; } .fd-gap .fd-task p { margin: 0; } .fd-all { margin-top: 14px; }
.fd-draw { margin: 10px 0 14px; } .fd-step { padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; } .fd-step:hover code { text-decoration: underline; } .fd-way { margin: 10px 0; } .fd-way p { margin: 4px 0; } .fd-route { list-style: none; margin: 0; padding: 0; font-size: 13px; line-height: 1.5; } .fd-route li { position: relative; display: grid; grid-template-columns: 20px minmax(0, 1fr); gap: 8px; padding: 3px 0; overflow-wrap: anywhere; } .fd-route small { color: var(--mid); }
.fd-route li:not(:last-child)::before { content: ""; position: absolute; left: 9px; top: 24px; bottom: -4px; width: 2px; background: var(--border2); } .fd-mark { display: grid; place-items: center; width: 20px; height: 20px; border-radius: 50%; font: 700 11px/1 var(--sans); color: var(--mid); background: var(--border); }
.fd-route .ok > .fd-mark { color: var(--good); background: var(--good-bg); } .fd-route .stop > .fd-mark { color: var(--bad); background: var(--bad-bg); } .fd-route .stop b { color: var(--bad); } .fd-route .part > .fd-mark { color: var(--attention); background: var(--border); }
.fd-places { list-style: none; margin: 6px 0; padding: 0; font-size: 13px; } .fd-places li { padding: 3px 0; overflow-wrap: anywhere; } .fd-places small { color: var(--soft); } .fd-through { margin: 6px 0; font-size: 13px; } .fd-through p { margin: 6px 0 0; line-height: 1.7; }
`;
