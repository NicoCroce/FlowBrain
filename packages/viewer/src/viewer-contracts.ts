/**
 * "Contracts" (`#/contracts`): two checks on what the services promise each other.
 * - Drift: calls nobody serves and endpoints nobody calls, by brain. It comes computed by the engine (with the
 *   crossings between brains): what another communicating brain serves or calls is not drift, and is shown apart. Also
 *   the fields of each linked call that do not match what the endpoint declares, and what could not be compared.
 * - Parity: two services are chosen (the one being replaced and the one replacing it, from the same brain or two) and it shows what
 *   is already on the other side, what is missing and where the tables differ. It is computed here, with the same rule as the engine's
 *   `parity`: method and route without the parameter names, fixed prefix discounted, and across brains the tables by
 *   name without separators.
 * Each drift problem is added to the agent request, the viewer's single component (`window.requestBrain`, dec.
 * 232): "Request" on each problem and "Request all N" per section or service; from there it goes out in a batch (runs by repo) or as
 * .md. An endpoint nobody calls on purpose (a webhook, a client outside) is marked "Unused on purpose": it is
 * saved in the brain as "Not product" (`not-product.yaml`, reason `no-usage`), leaves the drift and is
 * undone from the same screen.
 * An empty state always says why. Plain JavaScript inside `String.raw`: no backticks or `${`.
 */
export const CONTRACTS_JS = String.raw`
(function () {
  "use strict";
  var V = window.viewerBrain, D = V.D, byId = V.byId, esc = V.esc;
  var root = document.getElementById("contracts");
  var BRAINS = D.brains || [];
  var DRIFT = D.drift || null;
  var STEP = 100;
  // tab, the two parity services and how much of each list is shown. Each tab's filter is saved by its component.
  var initial = function () { return { tab: "drift", old: "", new: "", view: {} }; };
  var S = initial();
  var KEY = "flowbrain.contracts";
  var save = function () { try { if (typeof sessionStorage !== "undefined") sessionStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* sin almacenamiento */ } };
  try {
    var previous = typeof sessionStorage !== "undefined" ? JSON.parse(sessionStorage.getItem(KEY) || "null") : null;
    if (previous) Object.keys(S).forEach(function (k) { if (typeof previous[k] === typeof S[k]) S[k] = previous[k]; });
    S.view = {};
  } catch (e) { /* sin almacenamiento */ }

  // Language (dec. 214): every visible text is built when painting with L(English, Spanish).
  var L = function (en, es) { return window.brainI18n && window.brainI18n.lang === "es" ? es : en; };
  var num = function (n) { return Number(n).toLocaleString(window.brainI18n && window.brainI18n.lang === "es" ? "es" : "en"); };
  var plural = function (n, one, several) { return num(n) + " " + (n === 1 ? one : several); };
  var elem = function (id) { return document.getElementById(id); };
  var name = function (id) { return byId[id] ? byId[id].n : id; };
  var brainOf = function (id) { var n = byId[id]; return n && n.c !== undefined && BRAINS[n.c] ? BRAINS[n.c].name : ""; };
  // "cerebro/svc-x:GET:/ruta" → "svc-x:GET:/ruta"
  var local = function (id) { var c = brainOf(id); return c && id.indexOf(c + "/") === 0 ? id.slice(c.length + 1) : id; };
  // An endpoint reads as "GET /path"; what is not a known endpoint, as it comes.
  var piece = function (id) {
    var n = byId[id], a = n && n.at;
    if (a && a.path !== undefined) return (a.method ? a.method + " " : "") + a.path;
    var m = /:(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|CRON|GRPC|QUEUE|EVENT|COMMAND):(\/.*)$/.exec(id);
    if (m) return m[1] + " " + m[2];
    m = /:screen:(.*)$/.exec(id);
    return m ? m[1] : local(id);
  };
  var figure = function (value, text, color) { return '<div class="fd-figure"><b' + (color ? ' style="color:' + color + '"' : "") + ">" + (typeof value === "number" ? num(value) : value) + "</b><span>" + text + "</span></div>"; };
  // A long list is cut and offers to continue: key identifies the list.
  function listCut(key, items, row) {
    if (!items.length) return "";
    var n = S.view[key] || STEP, visible = items.slice(0, n);
    return '<ul class="list">' + visible.map(row).join("") + "</ul>" +
      (items.length > visible.length ? '<p class="fd-more"><button type="button" class="button" data-action="more" data-k="' + esc(key) + '">' + L("Show " + num(Math.min(STEP, items.length - visible.length)) + " more", "Mostrar " + Math.min(STEP, items.length - visible.length) + " más") + "</button> <small>" + num(visible.length) + L(" of ", " de ") + num(items.length) + "</small></p>" : "");
  }
  function section(title, n, bodyContent, openItem) {
    return '<details class="sp-feat ct-sec"' + (openItem ? " open" : "") + "><summary><h3>" + title + ' <small>' + num(n) + "</small></h3></summary>" + bodyContent + "</details>";
  }

  // ---------- Deriva ----------
  // A single list with the problems of all the brains: calls nobody serves, endpoints nobody calls,
  // calls with several candidates and fields that do not match. The filter and the statistics are the shared component.
  // Read when painting: the labels follow the language.
  var TYPES_D = function () { return [["noEndpoint", L("Nobody handles them", "Nadie las atiende")], ["noCalls", L("Nobody calls them", "Nadie los llama")], ["disputed", L("Several candidates", "Varios candidatos")], ["fields", L("Mismatched fields", "Campos distintos")]]; };
  var typeD = function (id) { var t = TYPES_D().filter(function (x) { return x[0] === id; })[0]; return t ? t[1] : id; };
  var svcOfId = function (id) { var s = String(id || ""), i = s.indexOf(":"); return i < 0 ? s : s.slice(0, i); };
  var methodOf = function (text) { var m = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|CRON|GRPC|QUEUE|EVENT|COMMAND)\b/.exec(String(text || "")); return m ? m[1] : ""; };
  var brainD = function (d, i) { return d.c !== undefined ? d.c : i; };
  // The problems, one per row; k: its key in the list and in the agent request. They are rebuilt on marking an endpoint
  // "Unused on purpose" (it leaves the drift) or on undoing it (it comes back).
  var ITEMS_D = [], ITEM_BY_K = {};
  function buildItems() {
    ITEMS_D = []; ITEM_BY_K = {};
    var add = function (it) { it.k = it.t + "|" + it.c + "|" + (it.t === "noCalls" ? it.x.e : it.x.ev + "|" + it.x.l); ITEMS_D.push(it); ITEM_BY_K[it.k] = it; };
    (DRIFT || []).forEach(function (d, i) {
      var c = brainD(d, i);
      d.noEndpoint.forEach(function (x) { add({ t: "noEndpoint", c: c, svc: svcOfId(x.d), m: methodOf(x.l), x: x, text: x.l + " " + x.ev + " " + name(x.d) }); });
      d.disputed.concat(d.ambiguous).forEach(function (x) { add({ t: "disputed", c: c, svc: svcOfId(x.d), m: methodOf(x.l), x: x, text: x.l + " " + x.ev }); });
      var svcs = Object.keys(d.consumers);
      d.noCalls.forEach(function (x) {
        var s = svcOfId(x.e);
        svcs.forEach(function (k) { if (x.e.indexOf(k + ":") === 0) s = k; });
        add({ t: "noCalls", c: c, svc: s, m: methodOf(piece(x.e)), x: x, text: piece(x.e) + " " + x.ev });
      });
      (d.differ || []).forEach(function (x) { add({ t: "fields", c: c, svc: svcOfId(x.e), m: methodOf(x.l), x: x, text: x.l + " " + x.ev + " " + x.e + " " + JSON.stringify([x.body, x.query, x.response]) }); });
    });
  }
  buildItems();
  var nameBrain = function (v) { return BRAINS[Number(v)] ? BRAINS[Number(v)].name : String(v); };
  var nameSvc = function (s) { return byId[s] ? name(s) : local(s); };
  var flD = DRIFT ? window.filtersBrain.create({
    // The labels are functions: filtersBrain evaluates them when painting, so they follow the language change.
    pre: "ct", key: "flowbrain.contracts.drift", unit: function () { return L(["problem", "problems"], ["problema", "problemas"]); }, all: function () { return L("everything that doesn't add up", "todo lo que no cierra"); },
    items: function () { return ITEMS_D; },
    groups: [{ id: "", label: function () { return L("All", "Todo"); } }].concat(TYPES_D().map(function (t) { return { id: t[0], label: function () { return typeD(t[0]); }, word: function () { return typeD(t[0]).toLowerCase(); }, es: function (x) { return x.t === t[0]; }, hideEmpty: t[0] === "disputed" }; })),
    find: { ph: function () { return L("Search a route, a service or a file…", "Buscar una ruta, un servicio o un archivo…"); }, text: function (x) { return x.text; } },
    fields: [
      { id: "brain", label: function () { return L("Brain", "Cerebro"); }, own: function () { return L("the chosen brain", "el cerebro elegido"); }, only: function () { return DRIFT.length > 1; }, of: function (x) { return x.c; },
        values: function () { return DRIFT.map(function (d, i) { var c = brainD(d, i); return [c, nameBrain(c), ITEMS_D.filter(function (x) { return x.c === c; }).length]; }); },
        labelOf: nameBrain, word: function (v) { return L("brain ", "cerebro ") + nameBrain(v); } },
      { id: "service", label: function () { return L("Service", "Servicio"); }, own: function () { return L("the chosen service", "el servicio elegido"); }, orderByCount: true, of: function (x) { return x.svc; }, labelOf: nameSvc, word: function (v) { return L("service ", "servicio ") + nameSvc(v); } },
      { id: "method", label: function () { return L("Method", "Método"); }, own: function () { return L("the chosen method", "el método elegido"); }, orderByCount: true, of: function (x) { return x.m; }, word: function (v) { return L("method ", "método ") + v; } }
    ],
    panels: [
      { title: function () { return L("By brain", "Por cerebro"); }, field: "brain" },
      { title: function () { return L("By service", "Por servicio"); }, field: "service", max: 8 },
      { title: function () { return L("By method", "Por método"); }, field: "method", noValue: function () { return L("no HTTP method (routes that couldn't be read, or queues)", "sin método HTTP (rutas que no se pudieron leer o colas)"); } }
    ],
    figures: function () {
      var ds = scope(), n = function (f) { var s = 0; ds.forEach(function (d) { s += f(d); }); return s; };
      var noEp = n(function (d) { return d.noEndpoint.length; }), handled = n(function (d) { var s = 0; d.handled.forEach(function (a) { s += a.calls; }); return s; });
      var disp = n(function (d) { return d.disputed.length; }), noLl = n(function (d) { return d.noCalls.length; }), withDiff = n(function (d) { return d.fields ? d.fields.withDifferences : 0; });
      var out = [[noEp, L("calls nobody handles", "llamadas que nadie atiende"), noEp ? "var(--bad)" : "var(--good)", "noEndpoint"]];
      if (ds.some(function (d) { return d.connectedTo; })) out.push([handled, L("calls handled by another brain", "llamadas que atiende otro cerebro")]);
      if (disp) out.push([disp, L("disputed between brains", "en disputa entre cerebros"), "var(--attention)", "disputed"]);
      out.push([noLl, L("endpoints nobody calls", "endpoints que nadie llama"), noLl ? "var(--attention)" : "", "noCalls"]);
      if (ds.some(function (d) { return d.fields && d.fields.joinedCalls; })) out.push([withDiff, L("with mismatched fields", "con campos que no coinciden"), withDiff ? "var(--bad)" : "var(--good)", "fields"]);
      return out;
    },
    onChange: function (all) { refresh(all); }
  }) : null;
  // The brains that come in: the one chosen in the filter, or all.
  function scope() {
    var s = flD.S().brain;
    return DRIFT.filter(function (d, i) { return s === "" || String(brainD(d, i)) === s; });
  }
  var withBrain = function (x) { return DRIFT.length > 1 ? ' <span class="chip">' + esc(nameBrain(x.c)) + "</span>" : ""; };
  function call(x, extra, it) {
    return "<li><code>" + esc(x.l) + "</code> <small>" + L("from ", "desde ") + esc(name(x.d)) + " · <code>" + esc(x.ev) + "</code></small>" + (it ? withBrain(it) : "") + (extra || "") + (it ? make(it) : "") + "</li>";
  }
  var none = function () { return '<p class="notice">' + L("Nothing matches ", "Ninguno coincide con ") + esc(flD.active().join(", ")) + ".</p>"; };
  // What of each brain is not a list: who it crosses with, what another serves, what could not be measured.
  function context(ds) {
    var several = ds.length > 1, who = function (d, i) { return several ? "<strong>" + esc(nameBrain(brainD(d, i))) + "</strong>: " : ""; };
    var crossings = ds.map(function (d, i) {
      if (d.connectedTo === null || d.connectedTo === undefined) return "";
      return d.connectedTo.length
        ? '<p class="explain">' + who(d, i) + L("Cross-referenced with ", "Cruzado con ") + d.connectedTo.map(esc).join(", ") + L(": whatever one of those brains handles or calls doesn't count as drift.", ": lo que atiende o llama uno de esos cerebros no cuenta como deriva.") +
          (d.internal ? L(" Neither " + (d.internal === 1 ? "does the call" : "do the " + num(d.internal) + " calls") + " to the service's own server that <code>flowbrain.yaml</code> declares internal (<code>internas</code>).",
            " Tampoco " + (d.internal === 1 ? "la llamada" : "las " + num(d.internal) + " llamadas") + " al propio servidor que <code>flowbrain.yaml</code> declara " + (d.internal === 1 ? "interna" : "internal") + " (<code>internas</code>).") : "") + "</p>"
        : '<p class="notice">' + who(d, i) + (several ? L("has", "no tiene") : L("This brain has", "Este cerebro no tiene")) + L(" no active communication with any other: every outside call shows up as having no endpoint. Turn it on in <code>flowbrain.yaml</code> (<code>comunicacion</code>).", " la comunicación activa con ningún otro: todo lo que llame afuera figura como sin endpoint. Se activa en <code>flowbrain.yaml</code> (<code>comunicacion</code>).") + "</p>";
    }).join("");
    // With several brains, one line per brain repeated the same explanation: it goes once, with who each one crosses with.
    if (several) {
      var con = [], sin = [], internal = 0;
      ds.forEach(function (d, i) {
        if (d.connectedTo === null || d.connectedTo === undefined) return;
        var n = esc(nameBrain(brainD(d, i)));
        if (d.connectedTo.length) con.push("<strong>" + n + "</strong>" + L(" with ", " con ") + d.connectedTo.map(esc).join(", ")); else sin.push("<strong>" + n + "</strong>");
        internal += d.internal || 0;
      });
      crossings = (con.length ? '<p class="notice">' + L("Each brain is cross-referenced with the ones it communicates with: ", "Cada cerebro se cruza con los que se comunica: ") + con.join(" · ") + L(". Whatever one of those brains handles or calls doesn't count as drift.", ". Lo que atiende o llama uno de esos cerebros no cuenta como deriva.") +
          (internal ? L(" Neither do " + plural(internal, "call", "calls") + " to the service's own server that <code>flowbrain.yaml</code> declares internal (<code>internas</code>).", " Tampoco " + plural(internal, "llamada", "llamadas") + " al propio servidor que <code>flowbrain.yaml</code> declara internas (<code>internas</code>).") : "") + "</p>" : "") +
        (sin.length ? '<p class="notice">' + sin.join(", ") + L((sin.length === 1 ? " has" : " have") + " no active communication with any other: every outside call shows up as having no endpoint. Turn it on in <code>flowbrain.yaml</code> (<code>comunicacion</code>).",
          (sin.length === 1 ? " no tiene" : " no tienen") + " la comunicación activa con ningún otro: todo lo que " + (sin.length === 1 ? "llame" : "llamen") + " afuera figura como sin endpoint. Se activa en <code>flowbrain.yaml</code> (<code>comunicacion</code>).") + "</p>" : "");
    }
    var at = [], total = 0;
    ds.forEach(function (d) { d.handled.forEach(function (a) { at.push(a); total += a.calls; }); });
    var atHtml = at.length ? section(L("Handled by another brain", "Las atiende otro cerebro"), total, "<p><small>" + L("Not drift: they're linked to an endpoint of a connected brain.", "No son deriva: están unidas a un endpoint de un cerebro comunicado.") + "</small></p>" +
      '<ul class="list">' + at.map(function (a) { return "<li>" + esc(a.brain) + " <small>" + plural(a.calls, L("call", "llamada"), L("calls", "llamadas")) + L(" to ", " a ") + plural(a.endpoints, "endpoint", "endpoints") + "</small></li>"; }).join("") + "</ul>", false) : "";
    var notices = [];
    ds.forEach(function (d, i) { d.notices.forEach(function (a) { notices.push((several ? nameBrain(brainD(d, i)) + ": " : "") + a); }); });
    var avHtml = notices.length ? section(L("What couldn't be measured", "Lo que no se pudo medir"), notices.length, '<ul class="list">' + notices.map(function (a) { return "<li><small>" + esc(a) + "</small></li>"; }).join("") + "</ul>", false) : "";
    return { crossings: crossings, handled: atHtml, notices: avHtml };
  }
  function viewDrift() {
    if (!DRIFT) return '<p class="notice">' + L("There's no code index, so it's unknown what each service calls or whom. Run <code>flowbrain index</code> on each repo and then <code>flowbrain compile</code> (or <code>flowbrain brains apply</code>).",
      "No hay índice de código, así que no se sabe qué llama cada servicio ni a quién. Corré <code>flowbrain index</code> sobre cada repo y después <code>flowbrain compile</code> (o <code>flowbrain brains apply</code>).") + "</p>";
    var ds = scope(), ctx = context(ds);
    var msg = MSG ? '<p class="fd-msg' + (MSG.error ? " error" : "") + '" role="status">' + esc(MSG.text) + "</p>" : "";
    return ctx.crossings + flD.html() + msg + '<div id="ct-list">' + listDrift() + "</div>" + ctx.handled + ctx.notices;
  }
  function listDrift() {
    var ds = scope(), S2 = flD.S(), xs = flD.filter(), ve = function (t) { return !S2.group || S2.group === t; };
    var de = function (t) { return xs.filter(function (x) { return x.t === t; }); };
    var total = function (f) { var s = 0; ds.forEach(function (d) { s += f(d); }); return s; };
    var out = flD.result(xs);
    if (ve("noEndpoint")) {
      var noEp = de("noEndpoint"), n = total(function (d) { return d.noEndpoint.length; });
      out += section(L("Calls nobody handles", "Llamadas que nadie atiende"), noEp.length, n
        ? "<p><small>" + L("The route no longer exists, changed method, or the service that handles it isn't indexed", "La ruta ya no existe, cambió de método, o el servicio que la atiende no está indexado") + (ds.some(function (d) { return d.connectedTo; }) ? L(" or connected", " ni comunicado") : "") + ".</small></p>" + bar("s|noEndpoint", L("The agent fixes each call or declares its real destination.", "El agente arregla cada llamada o declara su destino real.")) +
          (noEp.length ? listCut("noEndpoint", noEp, function (it) {
            var x = it.x;
            return call(x, x.o ? '<div class="fd-note">' + L("Exists with another method: ", "Existe con otro método: ") + x.o.map(function (id) { return "<code>" + esc(piece(id)) + "</code>"; }).join(", ") + "</div>" : "", it);
          }) : none())
        : '<p class="fd-ok">' + L("Every call with a route has something that handles it.", "Todas las llamadas con ruta tienen quién las atienda.") + "</p>", true);
    }
    if (ve("disputed")) {
      var disp = de("disputed");
      if (disp.length) out += section(L("Match several endpoints", "Coinciden con varios endpoints"), disp.length, "<p><small>" + L("They match more than one endpoint and weren't linked to any. Between brains, fix it by declaring which service each base URL goes to (<code>flowbrain evidence</code>).", "Coinciden con más de un endpoint y no se unieron a ninguno. Entre cerebros se resuelve declarando a qué servicio va cada base de URL (<code>flowbrain evidence</code>).") + "</small></p>" + bar("s|disputed", L("The agent declares which service each one goes to, or fixes the call.", "El agente declara a qué servicio va cada una, o arregla la llamada.")) +
        listCut("disputed", disp, function (it) { return call(it.x, '<div class="fd-note">' + L("Candidates: ", "Candidatos: ") + it.x.k.map(function (k) { return "<code>" + esc(k) + "</code>"; }).join(", ") + "</div>", it); }), true);
    }
    if (ve("noCalls")) {
      // Endpoints without calls, by service, with who calls it.
      var noLl = de("noCalls"), filteredItem = flD.active().length > 0;
      var bySvc = ds.map(function (d, i) {
        var c = brainD(d, i);
        return Object.keys(d.consumers).sort().map(function (s) {
          if (S2.service && S2.service !== s) return "";
          var allItem = d.noCalls.filter(function (x) { return x.e.indexOf(s + ":") === 0; }), theirs = noLl.filter(function (x) { return x.c === c && x.svc === s; }), cons = d.consumers[s];
          if (filteredItem && !theirs.length && cons.length) return "";
          var cab = "<h4>" + esc(name(s)) + " <small>" + (cons.length ? L("called by ", "lo llaman ") + cons.map(function (k) { return esc(byId[k] ? name(k) : k); }).join(", ") : L("no indexed consumers", "sin consumidores indexados")) + "</small>" + (ds.length > 1 ? ' <span class="chip">' + esc(nameBrain(c)) + "</span>" : "") + (theirs.length > 1 ? " " + buttonRequest("g|" + c + "|" + s, L("Request the " + num(theirs.length), "Pedir los " + num(theirs.length))) : "") + "</h4>";
          if (!cons.length) return cab + '<p class="notice">' + L("Nothing indexed calls this service, so it's impossible to tell which of its endpoints are unused. Index whoever consumes it, or turn on communication with its brain.", "Nadie indexado llama a este servicio, así que no se puede decir qué endpoints suyos no se usan. Falta indexar a quien lo consume, o activar la comunicación con su cerebro.") + "</p>";
          if (!allItem.length) return cab + '<p class="fd-ok">' + L("All its endpoints have at least one call.", "Todos sus endpoints tienen al menos una llamada.") + "</p>";
          return cab + (theirs.length ? listCut("noCalls:" + c + ":" + s, theirs, function (it) {
            return "<li><code>" + esc(piece(it.x.e)) + "</code>" + (it.x.ev ? " <small><code>" + esc(it.x.ev) + "</code></small>" : "") + make(it,
              ED ? '<button type="button" class="button small" data-action="no-usage" data-k="' + esc(it.k) + '" title="' + L("Someone uses it on purpose (a webhook, a client that isn't indexed): it leaves the drift and is saved in the brain. It can be undone.", "Alguien lo usa a propósito (un webhook, un cliente que no está indexado): sale de la deriva y se guarda en el cerebro. Se puede deshacer.") + '"' + (busy ? " disabled" : "") + ">" + L("Unused on purpose", "Sin uso a propósito") + "</button>" : "") + "</li>";
          }) : none());
        }).join("");
      }).join("");
      var exists = ds.some(function (d) { return Object.keys(d.consumers).length; });
      out += section(L("Endpoints nobody calls", "Endpoints que nadie llama"), noLl.length, exists ? "<p><small>" + L("Candidates for deletion, or called by something that isn't indexed. Before deleting one, check its impact.", "Candidatos a borrar, o llamados por algo que no está indexado. Antes de borrar uno, revisá su impacto.") + "</small></p>" +
          bar("s|noCalls", L("The agent looks for who uses each one and declares it, or proposes deleting it in a note: it never deletes anything.", "El agente busca quién usa cada uno y lo declara, o propone borrarlo en una nota: nunca borra nada.")) + (bySvc || none())
        : '<p class="notice">' + L((ds.length > 1 ? "These brains have" : "This brain has") + " no services with endpoints: there's nothing anyone could stop calling.", (ds.length > 1 ? "Estos cerebros no tienen" : "Este cerebro no tiene") + " servicios con endpoints: no hay nada que alguien pueda dejar de llamar.") + "</p>", true);
      out += noUseHtml(ds);
    }
    if (ve("fields")) out += section(L("Mismatched fields", "Campos que no coinciden"), de("fields").length, fieldsHtml(ds, de("fields")), true);
    return out;
  }
  // Fields: what each linked call sends and expects against what the endpoint declares.
  // Label tables as functions: they are read when painting, in the language of the moment.
  var LABELS = function () { return { sentButUndeclared: L("sent but not declared by the back end", "manda y el back no declara"), requiredButNotSent: L("required but not sent", "requeridos que no manda"), optionalButRequiredByBackend: L("sent as optional but required by the back end", "manda como opcionales y el back los requiere"), expectedButMissing: L("expected but missing", "espera y no vienen"), optionalButMissing: L("optional and missing", "opcionales que no vienen"), differentName: L("different name", "distinto nombre") }; };
  var SIDES = function () { return { body: L("Body", "Cuerpo"), query: "Query", response: L("Response", "Respuesta") }; };
  function fieldsHtml(ds, diff) {
    if (ds.every(function (d) { return !d.fields; })) return '<p class="notice">' + L("This drift doesn't include the field comparison: recompile with a newer version of FlowBrain.", "Esta deriva no trae la comparación de campos: recompilá con una versión nueva de FlowBrain.") + "</p>";
    var joined = 0, compared = 0, noDiff = 0, total = 0, noComp = [], old = [];
    ds.forEach(function (d) {
      if (!d.fields) return;
      joined += d.fields.joinedCalls; compared += d.fields.compared; noDiff += d.fields.noDifferences; total += d.differ.length;
      noComp = noComp.concat(d.fields.notComparable);
      // A fact from the engine (not the text of its notice): repos indexed before the fields were saved.
      old = old.concat(d.fields.reposWithoutFields || []);
    });
    if (!joined) return '<p class="notice">' + L("No call " + (ds.length > 1 ? "from these brains" : "from this brain") + " is linked to an endpoint, so there are no fields to compare.", "Ninguna llamada " + (ds.length > 1 ? "de estos cerebros" : "de este cerebro") + " está unida a un endpoint, así que no hay campos que comparar.") + "</p>";
    var summary = "<p><small>" + L(plural(joined, "call", "calls") + " linked to an endpoint; " + num(compared) + " compared (" + num(noDiff) + " with no differences). The object's first level is compared, by name.",
      plural(joined, "llamada unida", "llamadas unidas") + " a un endpoint; " + plural(compared, "se comparó", "se compararon") + " (" + num(noDiff) + " sin diferencias). Se compara el primer nivel del objeto, por nombre.") + "</small></p>" +
      bar("s|fields", L("The agent aligns the side that is wrong: usually the client; the contract only by adding, never removing.", "El agente alinea el lado que está mal: casi siempre el cliente; el contrato solo sumando, nunca sacando."));
    var rows = diff.length ? listCut("fields", diff, function (it) {
      var x = it.x;
      var notes = ["body", "query", "response"].filter(function (k) { return x[k]; }).map(function (k) {
        var o = x[k];
        var et = LABELS(), parts = Object.keys(et).filter(function (e) { return o[e]; }).map(function (e) { return et[e] + ": " + o[e].map(function (c) { return "<code>" + esc(c) + "</code>"; }).join(", "); });
        return '<div class="fd-note">' + SIDES()[k] + " (<code>" + esc(o.front) + "</code> → <code>" + esc(o.back) + "</code>): " + parts.join(" · ") + "</div>";
      }).join("");
      return "<li><code>" + esc(x.l) + "</code> <small>→ <code>" + esc(x.c ? x.c + "/" + piece(x.e) : piece(x.e)) + "</code> · " + L("call", "llama") + " <code>" + esc(x.ev) + "</code> · " + L("handler", "atiende") + " <code>" + esc(x.eb) + "</code></small>" + withBrain(it) + notes + make(it) + "</li>";
    }) : total ? none() : compared ? '<p class="fd-ok">' + L("In what could be compared, what's sent and expected matches what the back end declares.", "En lo que se pudo comparar, lo que se manda y se espera coincide con lo que declara el back.") + "</p>" : "";
    var nc = noComp.length
      ? "<h4>" + L("Couldn't be compared <small>they don't count as a match</small>", "No se pudieron comparar <small>no cuentan como coincidencia</small>") + '</h4><ul class="list">' + noComp.map(function (n) { return "<li>" + SIDES()[n.side] + ": " + esc(n.reason) + " <small>" + plural(n.calls, L("call", "llamada"), L("calls", "llamadas")) + (n.types ? " · " + n.types.map(function (t) { return "<code>" + esc(t) + "</code>"; }).join(", ") : "") + "</small></li>"; }).join("") + "</ul>"
      : "";
    // An older index does not carry what each call sends: it should be read here, not only in the notices.
    return (old.length ? '<p class="notice">' + esc(L("The index of " + old.join(", ") + " is from before call fields were recorded: run flowbrain index (or sync) so they are compared.", "El índice de " + old.join(", ") + " es de antes de que se guardaran los campos de las llamadas: corré flowbrain index (o sync) para que se comparen.")) + "</p>" : "") + summary + rows + nc;
  }

  // ---------- The "drift" type of the agent request (viewer-request, dec. 232) ----------
  // One item per problem: { type: "drift", k: the row's key, brain, repo, data: { c, brain, class, ev,
  // call | endpoint (the brain's id, without prefix), what: what is broken, in English } }.
  var PD = window.requestBrain || null, ED = window.FLOWBRAIN_EDITING || null, PLAN = D.driftPlan || null, BATCH = 10;
  var MSG = null, busy = false, BT = String.fromCharCode(96);
  var driftOf = function (c) { for (var i = 0; i < (DRIFT || []).length; i++) if (brainD(DRIFT[i], i) === c) return DRIFT[i]; return null; };
  var brainName = function (c) { return BRAINS[Number(c)] ? BRAINS[Number(c)].name : ""; };
  // What goes to the model, in English only (dec. 214).
  var CLASS_IN = { noEndpoint: "call nobody serves", disputed: "call matching several endpoints", noCalls: "endpoint nobody calls", fields: "mismatched fields" };
  var ET_IN = { sentButUndeclared: "sent but not declared by the back end", requiredButNotSent: "required but not sent", optionalButRequiredByBackend: "sent as optional but required by the back end", expectedButMissing: "expected but missing", optionalButMissing: "optional and missing", differentName: "different name" };
  var SIDE_IN = { body: "Body", query: "Query", response: "Response" };
  function thatIn(it) {
    var x = it.x, t;
    if (it.t === "noEndpoint") t = "Nobody serves this call, made from " + local(x.d) + "." + (x.o ? " It exists with another method: " + x.o.map(piece).join(", ") + "." : "");
    else if (it.t === "disputed") t = "It matches several endpoints and was linked to none: " + x.k.map(local).join(", ") + ".";
    else if (it.t === "noCalls") {
      var d = driftOf(it.c), cons = d && d.consumers[it.svc] ? d.consumers[it.svc].map(local) : [];
      t = "No indexed consumer calls this endpoint" + (cons.length ? " (its service is called by " + cons.join(", ") + ")" : "") + ".";
    } else {
      t = ["body", "query", "response"].filter(function (k) { return x[k]; }).map(function (k) {
        var o = x[k];
        return SIDE_IN[k] + " (" + o.front + " -> " + o.back + "): " + Object.keys(ET_IN).filter(function (e) { return o[e]; }).map(function (e) { return ET_IN[e] + ": " + o[e].join(", "); }).join("; ");
      }).join(". ") + ". Endpoint " + local(x.e) + (x.c ? " in brain " + x.c : "") + ", handled at " + x.eb + ".";
    }
    return t.length > 590 ? t.slice(0, 589) + "…" : t;
  }
  // What has somewhere to look can be requested: repo:path#Ln.
  var requestable = function (it) { return /^[^:\s]+:[^\s#]+#L\d+/.test(String(it.x.ev || "")); };
  function entryOf(it) {
    var x = it.x, brain = brainName(it.c), d = { c: it.c, brain: brain, class: it.t, ev: x.ev, what: thatIn(it) };
    if (it.t === "noCalls") d.endpoint = local(x.e); else d.call = x.l;
    return { type: "drift", k: it.k, brain: brain, repo: String(x.ev).split(":")[0], data: d };
  }
  // How a problem is recognized before and after a run (the same rule as the server's driftKey): the
  // endpoint, or the call by its file without the line (which shifts if the agent edits the file) and its text.
  var keySrv = function (d) { return d.brain + "|" + d.class + "|" + (d.class === "noCalls" ? d.endpoint : String(d.ev).replace(/#L\d+(-L\d+)?$/, "") + " " + d.call); };
  // What each button adds, according to its data-k: "p|<row>", "s|<class>" (the section, with the filters) or "g|<brain>|<service>".
  function xsOfButton(k, memo) {
    k = String(k || "");
    var xs = [], filtered = function () { return memo ? memo.f || (memo.f = flD.filter()) : flD.filter(); };
    if (k.indexOf("p|") === 0) xs = ITEM_BY_K[k.slice(2)] ? [ITEM_BY_K[k.slice(2)]] : [];
    else if (k.indexOf("s|") === 0) xs = filtered().filter(function (it) { return it.t === k.slice(2); });
    else if (k.indexOf("g|") === 0) { var p = k.slice(2).split("|"); xs = filtered().filter(function (it) { return it.t === "noCalls" && String(it.c) === p[0] && it.svc === p.slice(1).join("|"); }); }
    return xs.filter(requestable);
  }
  var buttonRequest = function (k, et) { var xs = PD ? xsOfButton(k) : []; return xs.length ? PD.button({ type: "drift", k: k, et: et, keys: xs.map(function (it) { return it.k; }) }) : ""; };
  // A row's button (and what the row adds next to it, like "Unused on purpose").
  var make = function (it, extra) { var b = PD && requestable(it) ? PD.button({ type: "drift", k: "p|" + it.k, et: L("Request", "Pedir"), keys: [it.k] }) : ""; return b || extra ? '<div class="fd-actions">' + b + (extra || "") + "</div>" : ""; };
  // Above a section: "Request all N" with what is shown (the filters applied).
  function bar(k, que) {
    var xs = PD ? xsOfButton(k) : [];
    if (!xs.length) return "";
    return '<div class="fd-actions">' + buttonRequest(k, xs.length === 1 ? L("Request it", "Pedirlo") : L("Request the " + num(xs.length), "Pedir los " + num(xs.length))) + "<small>" + que + "</small></div>";
  }
  var CLASSES = ["noEndpoint", "disputed", "noCalls", "fields"];
  var howManyBatches = function (ds) { var g = {}, n = 0; ds.forEach(function (d) { var k = d.brain + "|" + d.ev.split(":")[0]; g[k] = (g[k] || 0) + 1; }); Object.keys(g).forEach(function (k) { n += Math.ceil(g[k] / BATCH); }); return n; };
  // The .md for any agent: the same rules the server uses (D.driftPlan) and the problems by brain and repo.
  function textMd(es) {
    var ds = es.map(function (e) { return e.data; });
    if (!ds.length) return "";
    var out = ["# Contract drift to fix", "", "Fix these " + ds.length + " " + (ds.length === 1 ? "problem" : "problems") + " that FlowBrain's drift found between this project's services." + (BRAINS.length > 1 ? " Each group says its brain: declarations and notes go in that brain's folder (" + BT + ".flowbrain/<brain>/" + BT + ")." : "")];
    if (PLAN) {
      out.push("", "## Rules", "");
      PLAN.rules.forEach(function (r) { out.push("- " + r); });
      out.push("", "## How to resolve each problem", "");
      CLASSES.filter(function (c) { return ds.some(function (d) { return d.class === c; }); }).forEach(function (c) { out.push("- **" + CLASS_IN[c] + "**: " + PLAN.as[c]); });
    }
    out.push("", "## Problems");
    var groups = {}, order = [];
    ds.forEach(function (d) { var g = (d.brain ? d.brain + " / " : "") + d.ev.split(":")[0]; if (!groups[g]) { groups[g] = []; order.push(g); } groups[g].push(d); });
    order.forEach(function (g) {
      out.push("", "### " + g);
      groups[g].forEach(function (d) { out.push("- [ ] " + CLASS_IN[d.class] + ": " + (d.endpoint || d.call) + " at " + d.ev + ". " + d.what); });
    });
    if (PLAN) { out.push("", "## When done", ""); PLAN.closing.forEach(function (c, i) { out.push((i + 1) + ". " + c); }); }
    return out.join("\n") + "\n";
  }
  if (DRIFT && PD) PD.register("drift", {
    get name() { return L("Drift to fix", "Deriva a arreglar"); },
    unit: ["problem", "problems", "problema", "problemas"],
    root: root,
    keys: function (k, memo) { return xsOfButton(k, memo).map(function (it) { return it.k; }); },
    items: function (k) { return xsOfButton(k).map(entryOf); },
    repaint: function () { var l = elem("ct-list"); if (l && S.tab === "drift") l.innerHTML = listDrift(); },
    order: function (a, b) { return CLASSES.indexOf(a.data.class) - CLASSES.indexOf(b.data.class) || (a.k < b.k ? -1 : 1); },
    summary: function (es) {
      var ds = es.map(function (e) { return e.data; });
      var parts = CLASSES.map(function (c) { var n = ds.filter(function (d) { return d.class === c; }).length; return n ? num(n) + " " + typeD(c).toLowerCase() : ""; }).filter(Boolean);
      return [parts.join(" · "),
        PD.agent && ds.length ? L("In " + plural(howManyBatches(ds), "batch", "batches") + " of up to " + BATCH + " problems of the same repo; after each one, the brain is reindexed and the drift measured again. Nothing is deleted: proposals go to a note", "En " + plural(howManyBatches(ds), "tanda", "tandas") + " de hasta " + BATCH + " problemas de un mismo repo; después de cada una se reindexa el cerebro y se vuelve a medir la deriva. No se borra nada: las propuestas van a una nota") : ""];
    },
    cost: function (mo) { return typeof mo.costByDriftUsd === "number" ? mo.costByDriftUsd : null; },
    run: function (es) {
      return { type: "drift", problems: es.map(function (e) { var d = e.data, p = { brain: d.brain, class: d.class, ev: d.ev, what: d.what }; if (d.class === "noCalls") p.endpoint = d.endpoint; else p.call = d.call; return p; }) };
    },
    md: { file: "drift-fixes.md", text: textMd },
    key: function (it) { return keySrv(it.data); },
    batch: { list: "problems", key: keySrv },
    tracking: {
      asking: function (n, repos) { return L("Fixing " + plural(n, "drift problem", "drift problems") + " in " + plural(repos, "repo", "repos"), "Arreglando " + plural(n, "problema", "problemas") + " de la deriva en " + plural(repos, "repo", "repos")); },
    },
    // The card: what is broken, the call or the endpoint, where (repo:path#Ln) and the brain.
    card: function (it) {
      var d = it.data;
      return '<p class="sp-text"><code>' + esc(d.class === "noCalls" ? piece(d.endpoint) : d.call) + "</code></p>" +
        "<p><small><code>" + esc(d.ev) + "</code></small></p>" +
        '<div class="chips"><span class="chip">' + esc(typeD(d.class)) + "</span>" +
        (BRAINS.length > 1 && d.brain ? '<span class="chip sp-brain" title="' + L("Brain", "Cerebro") + '">' + esc(d.brain) + "</span>" : "") + "</div>";
    }
  });
  // What is no longer in the drift (fixed, or marked unused) leaves the request; what remains is brought up to date.
  function pruneRequest() { if (DRIFT && PD) PD.prune("drift", function (x) { var it = ITEM_BY_K[x.k]; return it && requestable(it) ? entryOf(it) : null; }); }

  // ---------- "Unused on purpose": a person's mark, not the agent's ----------
  // It is saved in the brain as "Not product" (not-product.yaml, reason no-usage): the endpoint leaves the drift.
  function noUseHtml(ds) {
    var xs = [];
    ds.forEach(function (d, i) { (d.unused || []).forEach(function (m) { xs.push({ c: brainD(d, i), m: m }); }); });
    if (!xs.length) return "";
    return section(L("Unused on purpose", "Sin uso a propósito"), xs.length, "<p><small>" + L("Endpoints nobody calls on purpose (a webhook, a client that isn't indexed): they don't count as drift. They're saved in the brain's <code>not-product.yaml</code>.", "Endpoints que nadie llama a propósito (un webhook, un cliente que no está indexado): no cuentan como deriva. Se guardan en el <code>not-product.yaml</code> del cerebro.") + (ED ? "" : L(" To undo one from here, open it with <code>flowbrain viewer --serve</code>.", " Para deshacer uno desde acá, abrilo con <code>flowbrain viewer --serve</code>.")) + "</small></p>" +
      '<ul class="list">' + xs.map(function (y) {
        return "<li><code>" + esc(piece(y.m.e)) + "</code>" + (y.m.ev ? " <small><code>" + esc(y.m.ev) + "</code></small>" : "") + (ds.length > 1 ? ' <span class="chip">' + esc(nameBrain(y.c)) + "</span>" : "") +
          (ED ? ' <button type="button" class="button small" data-action="undo-no-usage" data-c="' + esc(String(y.c)) + '" data-e="' + esc(y.m.e) + '"' + (busy ? " disabled" : "") + ">" + L("Undo", "Deshacer") + "</button>" : "") + "</li>";
      }).join("") + "</ul>", false);
  }
  function markNoUse(k) {
    var it = ITEM_BY_K[k], d = it ? driftOf(it.c) : null;
    if (!it || !d || busy || !ED || !PD) return;
    busy = true; MSG = { text: L("Saving…", "Guardando…") }; paint();
    PD.call("/api/edit", { type: "not_product", brain: brainName(it.c), entry: local(it.x.e), reason: "unused" }).then(function (r) {
      busy = false;
      d.noCalls = d.noCalls.filter(function (x) { return x.e !== it.x.e; });
      (d.unused = d.unused || []).push({ e: it.x.e, ev: it.x.ev, n: true });
      buildItems(); pruneRequest();
      MSG = { text: L(piece(it.x.e) + " is marked as unused on purpose and left the drift. You can undo it in «Unused on purpose».", piece(it.x.e) + " quedó marcado sin uso a propósito y salió de la deriva. Se deshace en «Sin uso a propósito».") + " (" + r.written + ")" };
      paint();
    }).catch(function (e) { busy = false; MSG = { text: e.message, error: true }; paint(); });
  }
  function undoNoUse(c, e) {
    var d = driftOf(Number(c)), m = null;
    (d && d.unused || []).forEach(function (x) { if (x.e === e) m = x; });
    if (!m || busy || !ED || !PD) return;
    busy = true; MSG = { text: L("Saving…", "Guardando…") }; paint();
    PD.call("/api/edit", { type: "not_product", brain: brainName(Number(c)), entry: local(e), reason: null }).then(function () {
      busy = false;
      d.unused = d.unused.filter(function (x) { return x.e !== e; });
      // It returns to the drift if nobody calls it (if someone calls it, it is no longer drift).
      if (m.n) d.noCalls.push({ e: m.e, ev: m.ev });
      buildItems();
      MSG = { text: m.n ? L(piece(e) + " is no longer marked: it's back in «Endpoints nobody calls».", piece(e) + " ya no está marcado: volvió a «Endpoints que nadie llama».") : L(piece(e) + " is no longer marked.", piece(e) + " ya no está marcado.") };
      paint();
    }).catch(function (er) { busy = false; MSG = { text: er.message, error: true }; paint(); });
  }

  // ---------- Paridad ----------
  // What each service contains and which tables each piece touches, from the embedded graph.
  var content = {}, tables = {};
  D.edges.forEach(function (e) {
    if (e.v === "contains") (content[e.s] = content[e.s] || []).push(e.h);
    else if (e.v === "reads_from" || e.v === "writes_to") (tables[e.s] = tables[e.s] || []).push(e.v + " " + e.h);
  });
  var pathScreen = {};
  (D.screens || []).forEach(function (p) { pathScreen[p.id] = p.path; });
  var shape = function (r) { return String(r).replace(/\{[^}]*\}/g, "{}").toLowerCase(); };
  function pieces(svc, type) {
    return (content[svc] || []).filter(function (id) { return byId[id] && byId[id].t === type; }).map(function (id) {
      var a = byId[id].at || {};
      return { id: id, method: type === "endpoint" ? a.method || "" : "", path: shape(type === "endpoint" ? a.path : pathScreen[id] || "") };
    });
  }
  var SERVICES = D.nodes.filter(function (n) { return n.t === "svc" && (pieces(n.id, "endpoint").length || pieces(n.id, "screen").length); })
    .sort(function (a, b) { return (brainOf(a.id) + a.n).toLowerCase() < (brainOf(b.id) + b.n).toLowerCase() ? -1 : 1; });
  function parity(old, fresh) {
    var between = (byId[old] || {}).c !== (byId[fresh] || {}).c;
    // Across brains, the same table can have its page under another id: the name without separators is compared.
    var table = function (id) { return between ? local(id).replace(/^(tabla|db)-/, "").replace(/[^a-z0-9]/gi, "").toLowerCase() : id; };
    var access = function (a) { var i = a.indexOf(" "); return a.slice(0, i) + " " + table(a.slice(i + 1)); };
    var noPair = function (xs, others, key) { var o = {}; others.forEach(function (x) { o[key(x)] = true; }); return xs.filter(function (x) { return !o[key(x)]; }).sort(); };
    var unique = function (xs) { var v = {}; return xs.filter(function (x) { if (v[x]) return false; v[x] = true; return true; }); };
    function compare(type) {
      var v = pieces(old, type), n = pieces(fresh, type);
      var common = function (xs) { var p = {}, k; xs.forEach(function (x) { p[x.path.split("/")[1] || ""] = true; }); k = Object.keys(p); return k.length === 1 && k[0] && k[0].charAt(0) !== "{" ? "/" + k[0] : ""; };
      var key = function (x, pre) { return x.method + " " + (pre && (x.path === pre || x.path.indexOf(pre + "/") === 0) ? x.path.slice(pre.length) || "/" : x.path); };
      var match = function (a, b) { var cs = {}; n.forEach(function (x) { cs[key(x, b)] = true; }); return v.filter(function (x) { return cs[key(x, a)]; }).length; };
      // Fixed prefix on one side (/api): discounted only if that makes more pieces match.
      var best = ["", ""];
      [["", common(n)], [common(v), ""]].forEach(function (c) { if (match(c[0], c[1]) > match(best[0], best[1])) best = c; });
      var inNew = {}, inOld = {};
      n.forEach(function (x) { inNew[key(x, best[1])] = x.id; });
      v.forEach(function (x) { inOld[key(x, best[0])] = x.id; });
      var equal = v.filter(function (x) { return inNew[key(x, best[0])]; }).map(function (x) { return { old: x.id, new: inNew[key(x, best[0])] }; });
      var differ = [];
      equal.forEach(function (pair) {
        var a = unique(tables[pair.old] || []), b = unique(tables[pair.new] || []);
        var sv = noPair(a, b, access), sn = noPair(b, a, access);
        if (sv.length || sn.length) differ.push({ old: pair.old, new: pair.new, onlyOld: sv, onlyNew: sn });
      });
      return {
        old: v.length, new: n.length, migrated: equal.length,
        missing: v.filter(function (x) { return !inNew[key(x, best[0])]; }).map(function (x) { return x.id; }).sort(),
        onlyInNew: n.filter(function (x) { return !inOld[key(x, best[1])]; }).map(function (x) { return x.id; }).sort(),
        differ: differ
      };
    }
    var tablesSvc = function (svc) {
      var out = [];
      [svc].concat(pieces(svc, "endpoint").map(function (x) { return x.id; })).forEach(function (id) { (tables[id] || []).forEach(function (a) { out.push(a.slice(a.indexOf(" ") + 1)); }); });
      return unique(out);
    };
    return { between: between, endpoints: compare("endpoint"), screens: compare("screen"), unmigratedTables: noPair(tablesSvc(old), tablesSvc(fresh), table) };
  }
  // For the tests: the same computation the screen does.
  var label = function (n) { var c = brainOf(n.id); return (c && BRAINS.length > 1 ? c + " · " : "") + n.n + " (" + plural(pieces(n.id, "endpoint").length, "endpoint", "endpoints") + (pieces(n.id, "screen").length ? ", " + plural(pieces(n.id, "screen").length, L("screen", "pantalla"), L("screens", "pantallas")) : "") + ")"; };
  // ---------- Parity with filter and statistics ----------
  // Each piece of the comparison is an item: what is left to migrate, what is migrated that touches other tables, what is only in the
  // new one and the tables the new one does not touch yet.
  var TYPES_P = function () { return [["missing", L("Not migrated yet", "Faltan migrar")], ["difiere", L("Touch different tables", "Tocan tablas distintas")], ["solo", L("Only in the new one", "Solo en el nuevo")], ["table", L("Tables not migrated", "Tablas sin migrar")]]; };
  var typeP = function (id) { var t = TYPES_P().filter(function (x) { return x[0] === id; })[0]; return t ? t[1] : id; };
  var CLASS = function () { return { endpoint: "Endpoint", screen: L("Screen", "Pantalla"), table: L("Table", "Tabla") }; };
  var prefixOf = function (text) { var r = String(text).replace(/^[A-Z]+ /, ""), m = /^\/([^/]*)/.exec(r); return m ? "/" + m[1] : ""; };
  var PAIR = { k: "", r: null, items: [] };
  function comparison() {
    var k = S.old + "|" + S.new;
    if (PAIR.k === k) return PAIR;
    PAIR = { k: k, r: null, items: [] };
    if (!byId[S.old] || !byId[S.new] || S.old === S.new) return PAIR;
    var r = PAIR.r = parity(S.old, S.new), out = PAIR.items;
    var pon = function (t, kind, id, x) { var p = kind === "table" ? name(id) : piece(id); out.push({ t: t, class: kind, id: id, x: x, m: kind === "endpoint" ? methodOf(p) : "", pre: kind === "table" ? "" : prefixOf(p), text: p + (x ? " " + x.onlyOld.join(" ") + " " + x.onlyNew.join(" ") : "") }); };
    [["endpoint", r.endpoints], ["screen", r.screens]].forEach(function (b) {
      b[1].missing.forEach(function (id) { pon("missing", b[0], id); });
      b[1].differ.forEach(function (x) { pon("difiere", b[0], x.old, x); });
      b[1].onlyInNew.forEach(function (id) { pon("solo", b[0], id); });
    });
    r.unmigratedTables.forEach(function (id) { pon("table", "table", id); });
    return PAIR;
  }
  var flP = window.filtersBrain.create({
    pre: "ct", key: "flowbrain.contracts.parity", unit: function () { return L(["piece", "pieces"], ["pieza", "piezas", "f"]); }, all: function () { return L("everything that differs between the two", "todo lo que difiere entre los dos"); },
    items: function () { return comparison().items; },
    groups: [{ id: "", label: function () { return L("All", "Todo"); } }].concat(TYPES_P().map(function (t) { return { id: t[0], label: function () { return typeP(t[0]); }, word: function () { return typeP(t[0]).toLowerCase(); }, es: function (x) { return x.t === t[0]; } }; })),
    find: { ph: function () { return L("Search a route or a table…", "Buscar una ruta o una tabla…"); }, text: function (x) { return x.text; } },
    fields: [
      { id: "class", label: function () { return L("Type", "Tipo"); }, own: function () { return L("the chosen type", "el tipo elegido"); }, of: function (x) { return x.class; }, labelOf: function (v) { return CLASS()[v] || v; }, word: function (v) { return L("only ", "solo ") + (CLASS()[v] || v).toLowerCase() + "s"; } },
      { id: "method", label: function () { return L("Method", "Método"); }, own: function () { return L("the chosen method", "el método elegido"); }, orderByCount: true, of: function (x) { return x.m; }, word: function (v) { return L("method ", "método ") + v; } },
      { id: "prefix", label: function () { return L("Route starting with", "Ruta que empieza con"); }, all: function () { return L("Any", "Cualquiera"); }, own: function () { return L("the chosen prefix", "el prefijo elegido"); }, orderByCount: true, of: function (x) { return x.pre; }, word: function (v) { return L("route ", "ruta ") + v; } }
    ],
    panels: [
      { title: function () { return L("By type", "Por tipo"); }, field: "class" },
      { title: function () { return L("By method", "Por método"); }, field: "method", noValue: function () { return L("screens and tables have no method", "pantallas y tablas no tienen método"); } },
      { title: function () { return L("By route prefix", "Por comienzo de la ruta"); }, field: "prefix", max: 8 }
    ],
    onChange: function (all) { refresh(all); }
  });
  var accesses = function (xs) { return xs.map(function (a) { var i = a.indexOf(" "); return (a.slice(0, i) === "reads_from" ? L("reads ", "lee ") : L("writes to ", "escribe en ")) + "<code>" + esc(name(a.slice(i + 1))) + "</code>"; }).join(", "); };
  // that, one and several arrive already in the language of the moment (they are built when painting).
  function block(que, kind, one, several, r, xs) {
    var k = kind === "endpoint" ? "Endpoints" : "Pantallas"; // fixed key of the lists, in any language
    if (!r.old && !r.new) return "";
    var pct = r.old ? Math.round((100 * r.migrated) / r.old) : 0, S2 = flP.S(), ve = function (t) { return !S2.group || S2.group === t; };
    var de = function (t) { return xs.filter(function (x) { return x.class === kind && x.t === t; }); };
    var missingItem = de("missing"), solo = de("solo"), diff = de("difiere");
    var item = function (x) { return "<li><code>" + esc(piece(x.id)) + "</code></li>"; };
    var empty = function (n, text) { return n ? '<p class="notice">' + L("Nothing matches ", "Ninguno coincide con ") + esc(flP.active().join(", ")) + ".</p>" : '<p class="fd-ok">' + text + "</p>"; };
    return "<h2>" + que + "</h2>" +
      '<div class="fd-figures">' + figure(num(r.migrated) + L(" of ", " de ") + num(r.old), L(several + " already on the other side (" + pct + " %)", several + " ya están del otro lado (" + pct + " %)"), pct === 100 ? "var(--good)" : "") +
      figure(r.missing.length, L("not migrated yet", "faltan migrar"), r.missing.length ? "var(--attention)" : "var(--good)") + figure(r.onlyInNew.length, L("only in the new one", "solo en el nuevo")) +
      (kind === "endpoint" ? figure(r.differ.length, L("migrated but touching different tables", "migrados que tocan tablas distintas"), r.differ.length ? "var(--attention)" : "") : "") + "</div>" +
      '<div class="fd-hint ct-bar" role="img" aria-label="' + pct + L(' % migrated', ' % migrado') + '"><span class="fd-fill" style="width:' + pct + '%;background:var(--good)"></span></div>' +
      (ve("missing") ? section(L("Not migrated yet", "Faltan migrar"), missingItem.length, missingItem.length ? listCut(k + ":faltan", missingItem, item) : empty(r.missing.length, L("Nothing missing: all the old one's " + several + " are in the new one.", "No falta ninguno: todos los " + several + " del viejo están en el nuevo.")), missingItem.length > 0 && missingItem.length <= 40) : "") +
      (ve("difiere") && r.differ.length ? section(L("Migrated but touching different tables", "Migrados que tocan tablas distintas"), diff.length,
        "<p><small>" + L("The same " + one + " on each side doesn't read or write the same tables: it may be an intended change or something left unmigrated.", "El mismo " + one + " de cada lado no lee o escribe las mismas tablas: puede ser un cambio buscado o algo que quedó sin migrar.") + "</small></p>" +
        (diff.length ? listCut(k + ":difieren", diff, function (it) {
          var x = it.x;
          return "<li><code>" + esc(piece(x.old)) + "</code>" +
            (x.onlyOld.length ? '<div class="fd-note">' + L("Only the old one ", "Solo el viejo ") + accesses(x.onlyOld) + "</div>" : "") +
            (x.onlyNew.length ? '<div class="fd-note">' + L("Only the new one ", "Solo el nuevo ") + accesses(x.onlyNew) + "</div>" : "") + "</li>";
        }) : empty(1, "")), false) : "") +
      (ve("solo") ? section(L("Only in the new one", "Solo en el nuevo"), solo.length, solo.length ? listCut(k + ":solo", solo, item) : empty(r.onlyInNew.length, L("The new one has no " + several + " the old one lacks.", "El nuevo no tiene " + several + " que el viejo no tenga.")), false) : "");
  }
  function listParity() {
    var P2 = comparison(), r = P2.r, xs = flP.filter(), S2 = flP.S();
    var tsm = xs.filter(function (x) { return x.t === "table"; });
    return flP.result(xs) + block("Endpoints", "endpoint", "endpoint", "endpoints", r.endpoints, xs) + block(L("Screens", "Pantallas"), "screen", L("screen", "pantalla"), L("screens", "pantallas"), r.screens, xs) +
      (!S2.group || S2.group === "table" ? "<h2>" + L("Tables", "Tablas") + "</h2>" + section(L("Tables the new one doesn't touch yet", "Tablas que el nuevo todavía no toca"), tsm.length,
        tsm.length ? listCut("tables", tsm, function (x) { return "<li><code>" + esc(name(x.id)) + "</code></li>"; })
          : r.unmigratedTables.length ? '<p class="notice">' + L("Nothing matches ", "Ninguna coincide con ") + esc(flP.active().join(", ")) + ".</p>" : '<p class="fd-ok">' + L("The new one already touches every table the old one touches.", "El nuevo ya toca todas las tablas que toca el viejo.") + "</p>", tsm.length > 0 && tsm.length <= 40) : "") +
      '<p class="notice">' + L("Matched by method and route, regardless of parameter names: something renamed shows up as missing on one side and new on the other. Behavior isn't compared.", "Se empareja por método y ruta, sin importar el nombre de los parámetros: algo renombrado figura como faltante de un lado y nuevo del otro. No compara comportamiento.") +
      (r.between ? L(" The two services are in different brains: tables are compared by name, ignoring dashes and case.", " Los dos servicios están en cerebros distintos: las tablas se comparan por nombre, sin guiones ni mayúsculas.") : "") + "</p>";
  }
  function viewParity() {
    if (SERVICES.length < 2) {
      return '<p class="notice">' + L("Comparing needs two services with endpoints or screens, and " + (SERVICES.length ? "there's only one (" + esc(SERVICES[0].n) + ")" : "there are none") + ". Parity compares the service being replaced with the one replacing it.",
        "Para comparar hacen falta dos servicios con endpoints o pantallas, y " + (SERVICES.length ? "solo hay uno (" + esc(SERVICES[0].n) + ")" : "no hay ninguno") + ". La paridad compara el servicio que se reemplaza con el que lo reemplaza.") + "</p>";
    }
    var ops = function (actual) { return '<option value="">' + L("Choose a service…", "Elegí un servicio…") + "</option>" + SERVICES.map(function (n) { return '<option value="' + esc(n.id) + '"' + (n.id === actual ? " selected" : "") + ">" + esc(label(n)) + "</option>"; }).join(""); };
    var choose = '<div class="ct-pair"><label class="fd-field" for="ct-old"><span class="lbl">' + L("The one being replaced", "El que se reemplaza") + '</span><select id="ct-old">' + ops(S.old) + "</select></label>" +
      '<button type="button" class="button" data-action="invert" title="' + L("Swap the comparison", "Dar vuelta la comparación") + '"' + (S.old && S.new ? "" : " disabled") + ">⇄ " + L("Swap", "Invertir") + "</button>" +
      '<label class="fd-field" for="ct-new"><span class="lbl">' + L("The one replacing it", "El que lo reemplaza") + '</span><select id="ct-new">' + ops(S.new) + "</select></label></div>";
    if (!byId[S.old] || !byId[S.new]) return choose + '<p class="notice">' + L("Choose both services: the one being replaced and the one replacing it. They're compared by method and route, and by the tables each endpoint touches.", "Elegí los dos servicios: el que se está reemplazando y el que lo reemplaza. Se comparan por método y ruta, y por las tablas que toca cada endpoint.") + "</p>";
    if (S.old === S.new) return choose + '<p class="notice">' + L("You chose the same service on both sides: there's nothing to compare.", "Elegiste el mismo servicio de los dos lados: no hay nada que comparar.") + "</p>";
    return choose + flP.html() + '<div id="ct-list">' + listParity() + "</div>";
  }

  // ---------- Page ----------
  var actual = function () { return S.tab === "drift" ? flD : flP; };
  function paint() {
    // Same as in Impact: title, what the screen is for, and the sub-views as underlined tabs (the chips filter).
    var tabs = '<nav class="tabs" role="tablist" aria-label="' + L("What to show", "Qué ver") + '">' +
      [["drift", L("Drift: broken calls and unused endpoints", "Deriva: llamadas rotas y endpoints sin uso")], ["parity", L("Migration parity", "Paridad de una migración")]].map(function (t) { return '<button type="button" role="tab" class="tab' + (S.tab === t[0] ? " on" : "") + '" data-tab="' + t[0] + '" aria-selected="' + (S.tab === t[0]) + '">' + t[1] + "</button>"; }).join("") + "</nav>";
    var que = S.tab === "drift"
      ? '<p class="explain">' + L("What gets called and nobody handles, and what gets handled and nobody calls. Use it to find broken integrations and endpoints you can delete.", "Lo que se llama y nadie atiende, y lo que se atiende y nadie llama. Sirve para encontrar integraciones rotas y endpoints que se pueden borrar.") + "</p>"
      : '<p class="explain">' + L("What's missing for one service to replace another: which endpoints and screens are already on the other side, which aren't, and which change tables.", "Qué falta para que un servicio reemplace a otro: qué endpoints y pantallas ya están del otro lado, cuáles no, y en cuáles cambian las tablas.") + "</p>";
    root.innerHTML = "<h1>" + L("Contracts", "Contratos") + "</h1>" + '<p class="subtitle">' + L("How services talk to each other: what each front end or back end calls and who handles it, comparing method, route and fields.", "Cómo se hablan los servicios: qué llama cada front o back y quién lo atiende, comparando método, ruta y campos.") + "</p>" + tabs + que + (S.tab === "drift" ? viewDrift() : viewParity());
  }
  // When searching only the list is repainted (the search box does not lose focus); if it is not there, the whole view.
  function refresh(all) {
    S.view = {}; save();
    var l = elem("ct-list");
    if (all || !l) paint(); else l.innerHTML = S.tab === "drift" ? listDrift() : listParity();
  }

  root.addEventListener("click", function (ev) {
    var f = actual();
    if (f && f.handle(ev, "click")) return;
    var b = ev.target.closest ? ev.target.closest("button") : null;
    if (!b) return;
    var action = b.getAttribute("data-action");
    if (action === "more") { var k = b.getAttribute("data-k"); S.view[k] = (S.view[k] || STEP) + STEP; paint(); return; }
    // Add to or remove from the agent request (the component changes the buttons and the panel, without repainting the list).
    if (action === "request") { if (PD) PD.add("drift", b.getAttribute("data-k")); return; }
    if (action === "unused") { markNoUse(b.getAttribute("data-k")); return; }
    if (action === "undo-no-usage") { undoNoUse(b.getAttribute("data-c"), b.getAttribute("data-e")); return; }
    if (action === "invert") { var t = S.old; S.old = S.new; S.new = t; refresh(true); return; }
    if (b.hasAttribute("data-tab")) { S.tab = b.getAttribute("data-tab"); refresh(true); }
  });
  root.addEventListener("change", function (ev) {
    var id = ev.target.id || "";
    if (id === "ct-old") { S.old = ev.target.value; refresh(true); }
    else if (id === "ct-new") { S.new = ev.target.value; refresh(true); }
    else { var f = actual(); if (f) f.handle(ev, "change"); }
  });
  root.addEventListener("input", function (ev) { var f = actual(); if (f) f.handle(ev, "input"); });

  // On load, with everything defined: the saved request is brought up to date with this page's drift.
  pruneRequest();
  window.contractsBrain = { show: paint, parity: parity };
})();
`;
