/**
 * "Contracts" (`#/contracts[/<endpoint>]`): the catalog of the endpoints of every service, by route or by feature (dec. 370).
 * Opening one shows what it receives and returns (viewer-schema), where it goes through (features, who calls it, the methods
 * it runs, the data it touches) and its code, in the boxes of viewer-blocks.
 *
 * What does not add up between services (the drift) is a filter and a tag on each endpoint: nobody calls it, or the fields of
 * a call do not match. The calls nobody handles have no endpoint to hang from: they go first, in their own block. The
 * drift comes computed by the engine, with the crossings between brains: what another communicating brain serves or calls is
 * not drift. What could not be measured is said at the end, never counted as fine.
 * Each problem is added to the agent request, the viewer's single component (`window.requestBrain`, dec. 232), alone or all
 * the ones in view. An endpoint nobody calls on purpose (a webhook, a client outside) is marked "Unused on purpose": it is
 * saved in the brain as "Not product" (`not-product.yaml`, reason `no-usage`), leaves the drift and is undone here too.
 * An empty state always says why. Plain JavaScript inside `String.raw`: no backticks or `${`.
 */
export const CONTRACTS_CSS = `
.ct-by { display: flex; align-items: center; gap: 8px; } .ct-by span { color: var(--mid); font-size: 13px; }
.ct-dom { margin: 0 0 14px; border: 1px solid var(--border); border-radius: 12px; background: var(--card); overflow: clip; }
.ct-dom > .ty-btn { padding: 0 18px; min-height: 48px; } .ct-dom > .ty-btn b { font: 600 16px/1.3 var(--display); }
.ct-eps { list-style: none; margin: 0; padding: 0; } .ct-eps > li { border-top: 1px solid var(--border); scroll-margin-top: 84px; }
.ct-row { display: grid; grid-template-columns: 62px minmax(0, 5fr) minmax(0, 4fr) auto; align-items: center; gap: 6px 14px; width: 100%; min-height: 44px; padding: 8px 18px; border: 0; background: none; color: var(--text); font: 13px/1.4 var(--sans); text-align: left; cursor: pointer; } .ct-row:hover, .ct-row[aria-expanded="true"] { background: var(--hover); }
.ct-row > code { color: var(--text); font-size: 13px; } .ct-row > .io { color: var(--mid); font: 12px var(--mono); overflow-wrap: anywhere; } .ct-row > .tags { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px; }
@media (max-width: 860px) { .ct-row { grid-template-columns: 62px minmax(0, 1fr); } .ct-row > .io, .ct-row > .tags { grid-column: 2; justify-content: flex-start; } }
.ct-m { color: var(--endpoint); font: 600 12px var(--mono); }
.ct-tag { padding: 1px 8px; border: 1px solid var(--attention-border); border-radius: 999px; color: var(--attention); font-size: 12px; white-space: nowrap; } .ct-tag.bad { border-color: var(--bad-border); color: var(--bad); } .ct-tag.quiet { border-color: var(--border2); color: var(--mid); }
.ct-body { padding: 6px 18px 20px; } .ct-body > section { padding-top: 14px; } .ct-body > section + section { margin-top: 16px; border-top: 1px solid var(--border); } .ct-body h3 { margin: 0 0 10px; font-size: 15px; }
.ct-way { display: grid; grid-template-columns: 130px minmax(0, 1fr); gap: 8px 16px; margin: 0; font-size: 13px; } .ct-way dt { color: var(--mid); } .ct-way dd { margin: 0; min-width: 0; overflow-wrap: anywhere; } .ct-way ul { list-style: none; margin: 0; padding: 0; } .ct-way li { padding: 2px 0; } .ct-way small { color: var(--soft); }
@media (max-width: 620px) { .ct-way { grid-template-columns: 1fr; gap: 2px; } .ct-way dd { margin-bottom: 10px; } }
#ct-list > .fd-actions { margin: 0 0 12px; } .ct-warn { margin: 0 0 4px; padding: 10px 14px; border: 1px solid var(--attention-border); border-radius: 10px; } .ct-warn p { margin: 0; } .ct-old { margin: 0 0 16px; } .ct-old .fd-actions { margin-top: 10px; } .ct-use { padding: 10px 0; } .ct-use + .ct-use { border-top: 1px solid var(--border); } .ct-use > p { margin: 0 0 6px; font-size: 13px; } .ct-more { display: flex; flex-wrap: wrap; gap: 8px 16px; margin: 12px 0 0; font-size: 13px; }
`;

export const CONTRACTS_JS = String.raw`
(function () {
  "use strict";
  var V = window.viewerBrain, D = V.D, byId = V.byId, esc = V.esc;
  var root = document.getElementById("contracts");
  var BRAINS = D.brains || [];
  var DRIFT = D.drift || null;
  // The calls that reach each endpoint.
  var USES = {};
  (D.calls || []).forEach(function (u) { (USES[u.e] = USES[u.e] || []).push(u); });
  var STEP = 100;
  // How the endpoints are split, the ones that are open, the folded groups and how much of each list is shown.
  var initial = function () { return { by: "path", open: {}, fold: {}, view: {} }; };
  var S = initial();
  var KEY = "flowbrain.contracts.open", IO = window.schemaBrain;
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

  // ---------- Drift ----------
  // The problems of all the brains: calls nobody serves, endpoints nobody calls, calls with several candidates and fields that do
  // not match.
  // Read when painting: the labels follow the language.
  var TYPES_D = function () { return [["noEndpoint", L("Nobody handles them", "Nadie las atiende")], ["noCalls", L("Nobody calls them", "Nadie los llama")], ["disputed", L("Several candidates", "Varios candidatos")], ["fields", L("Mismatched fields", "Campos distintos")]]; };
  var typeD = function (id) { var t = TYPES_D().filter(function (x) { return x[0] === id; })[0]; return t ? t[1] : id; };
  var svcOfId = function (id) { var s = String(id || ""), i = s.indexOf(":"); return i < 0 ? s : s.slice(0, i); };
  var methodOf = function (text) { var m = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|CRON|GRPC|QUEUE|EVENT|COMMAND)\b/.exec(String(text || "")); return m ? m[1] : ""; };
  var brainD = function (d, i) { return d.c !== undefined ? d.c : i; };
  // The problems, one per row; k: its key in the list and in the agent request. They are rebuilt on marking an endpoint
  // "Unused on purpose" (it leaves the drift) or on undoing it (it comes back).
  var ITEMS_D = [], ITEM_BY_K = {}, CATALOG = [], EP = {};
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
    buildCatalog();
  }
  // ---------- The catalog ----------
  // One item per endpoint, with its problems (ps), and one per call that reached none.
  var enters = {}, leaves = {}, feats = {}, methods = {};
  (D.edges || []).forEach(function (e) {
    if (e.p) (enters[e.p] = enters[e.p] || []).push(e);
    else if (e.v === "implements" && byId[e.h] && byId[e.h].t === "feat") (feats[e.s] = feats[e.s] || []).push(e.h);
    else if (e.v !== "contains" && byId[e.s] && byId[e.s].t === "endpoint") (leaves[e.s] = leaves[e.s] || []).push(e);
  });
  (D.features || []).forEach(function (f) { (f.walks || []).forEach(function (w) { methods[w.endpoint] = methods[w.endpoint] || w; }); });
  Object.keys(D.cross && D.cross.backs || {}).forEach(function (id) { methods[id] = methods[id] || D.cross.backs[id]; });
  var unique = function (xs) { return xs.filter(function (x, i) { return xs.indexOf(x) === i; }); };
  // The domain of a route: its first part once what all the routes of its service share, and "api" or "v1", is taken away.
  // "/api/documents.getAll" and "/v1/documents/{id}" are both "documents".
  function domainsOf(eps) {
    var bySvc = {};
    eps.forEach(function (x) { (bySvc[x.svc] = bySvc[x.svc] || []).push(x); });
    Object.keys(bySvc).forEach(function (s) {
      var parts = function (x) { return String(byId[x.id].at.path || "").split("/").filter(Boolean); }, xs = bySvc[s], pre = 0;
      while (xs.length > 1 && xs.every(function (x) { var p = parts(x); return p.length > pre + 1 && p[pre] === parts(xs[0])[pre] && p[pre].charAt(0) !== "{"; })) pre++;
      xs.forEach(function (x) {
        var p = parts(x).slice(pre);
        while (p.length > 1 && /^(api|rest|rpc|trpc|v\d+)$/i.test(p[0])) p.shift();
        x.dom = p.length && p[0].charAt(0) !== "{" ? p[0].split(".")[0] : "/";
      });
    });
  }
  function buildCatalog() {
    var at = {}, unused = {};
    CATALOG = []; EP = {};
    ITEMS_D.forEach(function (it) {
      if (it.t === "noCalls") (at[it.x.e] = at[it.x.e] || []).push(it);
      // The endpoint of another brain comes with its brain's name apart.
      else if (it.t === "fields") { var id = it.x.c && !byId[it.x.e] ? it.x.c + "/" + it.x.e : it.x.e; (at[id] = at[id] || []).push(it); }
    });
    (DRIFT || []).forEach(function (d) { (d.unused || []).forEach(function (m) { unused[m.e] = m; }); });
    (D.nodes || []).forEach(function (n) {
      if (n.t !== "endpoint" || !n.at) return;
      var ps = at[n.id] || [], x = { t: "ep", id: n.id, c: n.c === undefined ? 0 : n.c, svc: svcOfId(n.id), m: n.at.method || "", ps: ps, feats: unique(feats[n.id] || []), unread: IO ? IO.unread(n.id) : [], unused: unused[n.id] || null };
      x.text = [piece(n.id), n.r || "", n.at.evidence || "", x.feats.map(name).join(" "), IO ? IO.words(n.id) : "", (USES[n.id] || []).map(function (u) { return u.ev + " " + (u.hook ? u.hook.name : ""); }).join(" ")].join(" ") + " " + ps.map(function (p) { return p.text; }).join(" ");
      CATALOG.push(x); EP[n.id] = x;
    });
    domainsOf(CATALOG);
    CATALOG.sort(function (a, b) { var p = byId[a.id].at.path || "", q = byId[b.id].at.path || ""; return p < q ? -1 : p > q ? 1 : a.m < b.m ? -1 : 1; });
    ITEMS_D.forEach(function (it) { if (it.t === "noEndpoint" || it.t === "disputed") CATALOG.push({ t: it.t, c: it.c, svc: it.svc, m: it.m, ps: [it], feats: [], unread: [], text: it.text, it: it }); });
  }
  buildItems();
  var isEp = function (x) { return x.t === "ep"; };
  var withProblem = function (t) { return function (x) { return x.ps.some(function (p) { return p.t === t; }); }; };
  var nameBrain = function (v) { return BRAINS[Number(v)] ? BRAINS[Number(v)].name : String(v); };
  var nameSvc = function (s) { return byId[s] ? name(s) : local(s); };
  var GROUPS = [
    { id: "", label: function () { return L("All", "Todo"); } },
    { id: "unread", label: function () { return L("Input or output not read", "Entrada o salida sin leer"); }, es: function (x) { return x.unread.length > 0 && !IO.old(x.id); }, hideEmpty: true },
    { id: "noCalls", label: function () { return typeD("noCalls"); }, es: withProblem("noCalls") },
    { id: "fields", label: function () { return typeD("fields"); }, es: withProblem("fields"), hideEmpty: true },
    { id: "noEndpoint", label: function () { return L("Calls nobody handles", "Llamadas que nadie atiende"); }, es: withProblem("noEndpoint") },
    { id: "disputed", label: function () { return L("Calls with several candidates", "Llamadas con varios candidatos"); }, es: withProblem("disputed"), hideEmpty: true },
    { id: "unused", label: function () { return L("Unused on purpose", "Sin uso a propósito"); }, es: function (x) { return !!x.unused; }, hideEmpty: true }
  ];
  if (!DRIFT) GROUPS = GROUPS.slice(0, 2);
  GROUPS.forEach(function (g) { if (g.id) g.word = function () { return g.label().toLowerCase(); }; });
  var count = function (xs) {
    var eps = xs.filter(isEp).length, calls = xs.length - eps;
    return [eps || !calls ? plural(eps, "endpoint", "endpoints") : "", calls ? plural(calls, L("call that reaches none", "llamada que no llega a ninguno"), L("calls that reach none", "llamadas que no llegan a ninguno")) : ""].filter(Boolean).join(L(" and ", " y "));
  };
  var flD = window.filtersBrain.create({
    // The labels are functions: filtersBrain evaluates them when painting, so they follow the language change.
    pre: "ct", key: "flowbrain.contracts.catalog", unit: ["endpoint", "endpoints"], all: function () { return L("all the endpoints", "todos los endpoints"); },
    items: function () { return CATALOG; }, countItem: count,
    groups: GROUPS,
    find: { ph: function () { return L("Search a route, a field, a feature or a file…", "Buscar una ruta, un campo, una funcionalidad o un archivo…"); }, text: function (x) { return x.text; } },
    fields: [
      { id: "brain", label: function () { return L("Brain", "Cerebro"); }, own: function () { return L("the chosen brain", "el cerebro elegido"); }, only: function () { return BRAINS.length > 1; }, of: function (x) { return x.c; }, labelOf: nameBrain, word: function (v) { return L("brain ", "cerebro ") + nameBrain(v); } },
      { id: "service", label: function () { return L("Service", "Servicio"); }, own: function () { return L("the chosen service", "el servicio elegido"); }, orderByCount: true, of: function (x) { return x.svc; }, labelOf: nameSvc, word: function (v) { return L("service ", "servicio ") + nameSvc(v); } },
      { id: "feature", label: function () { return L("Feature", "Funcionalidad"); }, own: function () { return L("the chosen feature", "la funcionalidad elegida"); }, of: function (x) { return x.feats; }, labelOf: name, word: function (v) { return L("feature ", "funcionalidad ") + name(v); } },
      { id: "method", label: function () { return L("Method", "Método"); }, own: function () { return L("the chosen method", "el método elegido"); }, orderByCount: true, of: function (x) { return x.m; }, word: function (v) { return L("method ", "método ") + v; } }
    ],
    figures: function () {
      var S2 = flD.S(), xs = CATALOG.filter(function (x) { return !S2.brain || String(x.c) === S2.brain; }), eps = xs.filter(isEp), n = function (f) { return xs.filter(f).length; }, ds = scope();
      var read = eps.filter(function (x) { return !x.unread.length; }).length;
      var out = [[eps.length, L("endpoints", "endpoints")]];
      if (eps.length && eps.some(function (x) { return IO && IO.old(x.id); })) out.push([L("Reindex", "Reindexar"), L("to see input and output", "para ver entrada y salida"), "var(--attention)"]);
      else if (eps.length) out.push([num(read) + L(" of ", " de ") + num(eps.length), L("with input and output read", "con entrada y salida leídas"), read === eps.length ? "var(--good)" : "var(--attention)", "unread"]);
      if (!DRIFT || !ds.length) return out;
      var noEp = n(withProblem("noEndpoint")), noLl = n(withProblem("noCalls")), handled = 0, joined = 0, compared = 0, differ = 0, shared = 0;
      ds.forEach(function (d) { d.handled.forEach(function (a) { handled += a.calls; }); if (d.fields) { shared += d.fields.sameRouter || 0; joined += d.fields.joinedCalls - (d.fields.sameRouter || 0); compared += d.fields.compared; differ += d.fields.withDifferences; } });
      out.push([noLl, L("endpoints nobody calls", "endpoints que nadie llama"), noLl ? "var(--attention)" : "", "noCalls"]);
      out.push([noEp, L("calls nobody handles", "llamadas que nadie atiende"), noEp ? "var(--bad)" : "var(--good)", "noEndpoint"]);
      if (handled) out.push([handled, L("calls handled by another brain", "llamadas que atiende otro cerebro")]);
      if (shared) out.push([shared, L("calls with the contract shared through tRPC", "llamadas con el contrato compartido por tRPC"), "var(--good)"]);
      // With nothing compared there is no "0 mismatched": it is not known.
      if (joined) out.push(compared ? [differ, L("with mismatched fields, of " + num(compared) + " compared", "con campos distintos, de " + num(compared) + " comparadas"), differ ? "var(--bad)" : compared === joined ? "var(--good)" : "", "fields"] : [L("Not compared", "Sin comparar"), L("the fields of " + plural(joined, "call", "calls"), "los campos de " + plural(joined, "llamada", "llamadas")), "var(--attention)"]);
      return out;
    },
    onChange: function (all) { refresh(all); }
  });
  // The brains that come in: the one chosen in the filter, or all.
  function scope() {
    var s = flD.S().brain;
    return (DRIFT || []).filter(function (d, i) { return s === "" || String(brainD(d, i)) === s; });
  }
  var withBrain = function (x) { return BRAINS.length > 1 ? ' <span class="chip">' + esc(nameBrain(x.c)) + "</span>" : ""; };
  function call(x, extra, it) {
    return "<li><code>" + esc(x.l) + "</code> <small>" + L("from ", "desde ") + esc(name(x.d)) + " · <code>" + esc(x.ev) + "</code></small>" + (it ? withBrain(it) : "") + (extra || "") + (it ? make(it) : "") + "</li>";
  }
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
    // A service nobody indexed calls: which of its endpoints are unused cannot be told.
    var alone = [];
    ds.forEach(function (d) { Object.keys(d.consumers).forEach(function (s) { if (!d.consumers[s].length) alone.push(s); }); });
    var aloneHtml = alone.length ? '<p class="notice">' + L("Nothing indexed calls ", "Nadie indexado llama a ") + alone.map(function (s) { return "<strong>" + esc(nameSvc(s)) + "</strong>"; }).join(", ") + L(", so it's impossible to tell which of its endpoints are unused. Index whoever consumes it, or turn on communication with its brain.", ", así que no se puede decir qué endpoints suyos no se usan. Falta indexar a quien lo consume, o activar la comunicación con su cerebro.") + "</p>" : "";
    return aloneHtml + crossings + atHtml + avHtml;
  }
  // ---------- One endpoint, open ----------
  // The code of an endpoint, a method or a call is in the person's folder: without a server only its place is said.
  var BU = { blk: {}, ctx: {}, pk: { k: "", from: 0, to: 0, at: 0, note: "" }, pkMsg: null };
  var ED = window.FLOWBRAIN_EDITING || null;
  var blocks = ED && window.codeBlocks ? window.codeBlocks.create({
    ui: function () { return BU; },
    id: function (o) { return "contracts|" + o.brain; },
    load: function (o) { return readCode("/api/specs/code?brain=" + encodeURIComponent(o.brain) + "&file=" + encodeURIComponent(o.file) + (o.line ? "&line=" + o.line : "")); },
    live: function () { return function () { return true; }; },
    editable: function (o, c) { return c && c.d && c.d.editable || null; },
    about: function (d) { return d.editable && d.editable.branch ? '<span class="ch-soft">' + L("Your folder, branch ", "Tu carpeta, rama ") + "<code>" + esc(d.editable.branch) + "</code></span>" : ""; },
    noBranch: function () { return L("The folder of this code is on no branch, and the agent writes in the active one: switch to a branch to ask for it.", "La carpeta de este código no está en ninguna rama, y el agente escribe en la que esté activa: activá una para pedirlo."); },
    recheck: function (o, end) { end(null); }
  }) : null;
  function readCode(url) {
    return fetch(url, { headers: { "x-flowbrain-token": ED.token } }).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || L("the server responded ", "el servidor respondió ") + r.status); return j; }); });
  }
  var brainNameOf = function (id) { return BRAINS.length ? brainOf(id) : ""; };
  // A place of the code (repo:path#Ln) with its name: the name opens its box. of: the piece whose brain it is.
  function place(k, ref, label, of, rule) {
    var m = /^([^#]+)(?:#L(\d+)(?:-L?\d+)?)?$/.exec(String(ref || "")), short = m ? m[1].slice(m[1].lastIndexOf("/") + 1) + (m[2] ? ":" + m[2] : "") : "";
    if (!m || m[1].indexOf(":") < 0) return { name: label || esc(ref || ""), box: "" };
    // Without a name of its own, it is its place.
    var bare = !label;
    if (bare) label = "<code>" + esc(short) + "</code>";
    if (!blocks || !brainNameOf(of)) return { name: bare ? '<code title="' + esc(ref) + '">' + esc(short) + "</code>" : label + ' <small><code title="' + esc(ref) + '">' + esc(short) + "</code></small>", box: "" };
    var o = { k: k, path: m[1].slice(m[1].indexOf(":") + 1), file: m[1], line: m[2] ? Number(m[2]) : null, mark: m[2] ? Number(m[2]) : null, ref: m[1], brain: brainNameOf(of), rule: rule, name: true, label: label };
    return { name: blocks.button(o) + (bare ? "" : " <small>" + esc(short) + "</small>"), box: blocks.box(o) };
  }
  var card = function (id) { return byId[id] ? '<a href="' + (byId[id].t === "feat" ? "#/f/" : byId[id].t === "screen" ? "#/p/" : "#/n/") + encodeURIComponent(id) + '">' + esc(name(id)) + "</a>" : esc(id); };
  var VERBS = function () { return { reads_from: L("reads", "lee"), writes_to: L("writes to", "escribe en"), calls: L("calls", "llama a"), publishes_to: L("publishes to", "publica en"), consumes_from: L("consumes from", "consume de"), uses: L("uses", "usa") }; };
  var items = function (xs) { return "<ul>" + xs.map(function (x) { return "<li>" + x + "</li>"; }).join("") + "</ul>"; };
  // From the feature to the tables, in the order it happens.
  function wayHtml(x) {
    var id = x.id, rule = "Endpoint " + piece(id), way = [], put = function (dt, dd) { way.push("<dt>" + dt + "</dt><dd>" + dd + "</dd>"); };
    put(L("Feature", "Funcionalidad"), x.feats.length ? x.feats.map(card).join(", ") : L("None claims it.", "Ninguna lo tiene como propio.") + ' <a href="#/unassigned">' + L("See what has none", "Ver lo que no tiene") + "</a>");
    // Who calls it: each place of the code once, with the screens that go through it.
    var by = {}, order = [];
    (enters[id] || []).forEach(function (e) { var k = e.ev || e.s; if (!by[k]) { by[k] = { ev: e.ev, from: [] }; order.push(k); } if (by[k].from.indexOf(e.s) < 0) by[k].from.push(e.s); });
    put(L("Called by", "Lo llaman"), order.length ? items(order.map(function (k, i) {
      var c = by[k], p = place("c|" + id + "|" + i, c.ev, "", c.from[0], rule);
      return p.name + " <small>" + L("from ", "desde ") + "</small>" + c.from.map(function (y) { return (byId[y] && byId[y].t === "screen" ? L("screen ", "pantalla ") : "") + card(y); }).join(", ") + p.box;
    })) : x.unused ? L("Nobody, on purpose.", "Nadie, a propósito.") : DRIFT ? L("Nobody indexed.", "Nadie indexado.") : L("Unknown: there is no code index.", "No se sabe: no hay índice de código."));
    var w = methods[id], seen = {}, steps = (w && w.steps || []).filter(function (p) { if (seen[p.evidence]) return false; seen[p.evidence] = true; return true; });
    put(L("Runs", "Ejecuta"), steps.length ? items(steps.map(function (p, i) {
      var q = place("m|" + id + "|" + i, p.evidence, "<code>" + esc(p.symbol) + "</code>", id, rule);
      return q.name + (p.onlyOnFailure ? ' <span class="ct-tag quiet">' + L("only if it fails", "solo si falla") + "</span>" : "") + q.box;
    })) + (w.truncated ? "<small>" + L("The walk was cut: the whole one is in the 3D map.", "El recorrido se cortó: el completo está en el mapa 3D.") + "</small>" : "") : L("No method was found behind it.", "No se encontró un método detrás."));
    var touch = {}, V2 = VERBS();
    (leaves[id] || []).forEach(function (e) { if (byId[e.h] && byId[e.h].t !== "feat" && V2[e.v]) { var t = touch[e.v] = touch[e.v] || []; if (t.indexOf(e.h) < 0) t.push(e.h); } });
    var vs = Object.keys(V2).filter(function (v) { return touch[v]; });
    put(L("Data and services", "Datos y servicios"), vs.length ? items(vs.map(function (v) { return "<small>" + V2[v] + "</small> " + touch[v].map(card).join(", "); })) : L("It touches no known table, queue or external service.", "No toca ninguna tabla, cola ni servicio externo conocido."));
    return '<dl class="ct-way">' + way.join("") + "</dl>" + '<p class="ct-more"><a href="#/n/' + encodeURIComponent(id) + '?tab=trace">' + L("See it drawn", "Verlo dibujado") + '</a><a href="#/n/' + encodeURIComponent(id) + '?tab=impact">' + L("What breaks if it changes", "Qué se rompe si cambia") + '</a><a href="#/n/' + encodeURIComponent(id) + '">' + L("Its card", "Su ficha") + "</a></p>";
  }
  function codeHtml(x) {
    var a = byId[x.id].at, at = a.declared_in || {}, rule = "Endpoint " + piece(x.id), rows = [], w = methods[x.id];
    var put = function (dt, k, ref, label) { var p = place("d|" + x.id + "|" + k, ref, label ? "<code>" + esc(label) + "</code>" : "", x.id, rule); rows.push("<dt>" + dt + "</dt><dd>" + p.name + p.box + "</dd>"); };
    var cut = function (ref) { var m = /^(.*)#L(\d+)/.exec(ref || ""); return m ? { f: m[1], l: Number(m[2]) } : null; }, me = cut(a.evidence);
    if (a.evidence) put(L("Handled at", "Lo atiende"), "handler", a.evidence, w && w.steps && w.steps[0] && w.steps[0].evidence === a.evidence ? w.steps[0].symbol : "");
    var name2 = { params: L("Path schema", "Esquema de la ruta"), query: L("Query schema", "Esquema del query"), request: L("Input schema", "Esquema de entrada"), response: L("Output schema", "Esquema de salida") };
    ["params", "query", "request", "response"].forEach(function (k) {
      var s = cut(at[k]);
      if (!at[k]) return;
      // Written inside the handler itself (no other endpoint starts between them): that code is already in view.
      if (s && me && s.f === me.f && s.l >= me.l && !CATALOG.some(function (y) { var o = isEp(y) && y.c === x.c ? cut(byId[y.id].at.evidence) : null; return o && o.f === s.f && o.l > me.l && o.l <= s.l; })) rows.push("<dt>" + name2[k] + "</dt><dd>" + L("In that same code, at line ", "En ese mismo código, en la línea ") + num(s.l) + ".</dd>");
      else put(name2[k], k, at[k], /^[\w$]+$/.test(a[k] || "") ? a[k] : "");
    });
    return rows.length ? '<dl class="ct-way">' + rows.join("") + "</dl>" : '<p class="io-none">' + L("The index does not say where it is declared.", "El índice no dice dónde está declarado.") + "</p>";
  }
  // Fields: what a linked call sends and expects against what the endpoint declares.
  // Label tables as functions: they are read when painting, in the language of the moment.
  var LABELS = function () { return { sentButUndeclared: L("sent but not declared by the back end", "manda y el back no declara"), requiredButNotSent: L("required but not sent", "requeridos que no manda"), optionalButRequiredByBackend: L("sent as optional but required by the back end", "manda como opcionales y el back los requiere"), expectedButMissing: L("expected but missing", "espera y no vienen"), optionalButMissing: L("optional and missing", "opcionales que no vienen"), differentName: L("different name", "distinto nombre") }; };
  var SIDES = function () { return { body: L("Body", "Cuerpo"), query: "Query", response: L("Response", "Respuesta") }; };
  function differHtml(it) {
    var x = it.x, et = LABELS();
    return "<p><b>" + typeD("fields") + "</b> <small>" + L("in the call from ", "en la llamada de ") + "<code>" + esc(x.ev) + "</code></small></p>" + ["body", "query", "response"].filter(function (k) { return x[k]; }).map(function (k) {
      var o = x[k], parts = Object.keys(et).filter(function (e) { return o[e]; }).map(function (e) { return et[e] + ": " + o[e].map(function (c) { return "<code>" + esc(c) + "</code>"; }).join(", "); });
      return '<div class="fd-note">' + SIDES()[k] + " (<code>" + esc(o.front) + "</code> → <code>" + esc(o.back) + "</code>): " + parts.join(" · ") + "</div>";
    }).join("");
  }
  // ---------- The caller's side ----------
  // Each place that calls it: what it sends and what its hook gives to the screen.
  var LIB = function () { return L("React Query's whole result: its <code>data</code> is what this endpoint returns", "el resultado entero de React Query: su <code>data</code> es lo que devuelve este endpoint"); };
  // of: the endpoint whose router types it: what the code leaves untyped has the type of the contract.
  function fieldsHtml(shape, of) {
    return Object.keys(shape).map(function (k) {
      var t = shape[k], opt = /\?$/.test(k);
      if (t === "unknown" && of && IO) t = IO.fieldType(of, k.replace(/\?$/, "")) || t;
      if (k === "...") return t === "$result" ? LIB() : L("whatever ", "lo que traiga ") + "<code>" + esc(t) + "</code>" + L(" carries", "");
      return "<code>" + esc(k.replace(/\?$/, "")) + "</code>" + (t === "$data" ? " <small>" + L("what it returns", "lo que devuelve") + "</small>" : t === "$send" ? " <small>" + L("the function that sends it", "la función que lo envía") + "</small>" : t === "$result" ? " <small>" + LIB() + "</small>" : t === "unknown" || t === "undefined" ? "" : " <small>" + esc(t) + "</small>") + (opt ? " <small>" + L("optional", "opcional") + "</small>" : "");
    }).join(", ");
  }
  function sideHtml(s, u) {
    if (!s) return (u.router ? "<code>" + esc(IO ? IO.brief(u.e).split(" → ")[0] : "") + "</code> " : "") + "<small>" + (u.router ? L("this endpoint's input: its router demands it, and the type of the value it passes could not be read on its own", "la entrada de este endpoint: su router se la exige, y el tipo del valor que le pasa no se pudo leer por separado") : L("the code does not say it in a way that can be read", "el código no lo dice de una forma que se pueda leer")) + "</small>";
    if (s.shape) return Object.keys(s.shape).length ? fieldsHtml(s.shape, u.router ? u.e : "") : L("nothing", "nada");
    return "<code>" + esc(s.type) + "</code>";
  }
  function givesHtml(u) {
    var g = u.hook && u.hook.gives, out = IO && byId[u.e] && byId[u.e].at.response ? ": <code>" + esc(IO.brief(u.e).split(" → ")[1]) + "</code>" : "";
    if (g === "$result") return LIB() + out;
    if (g === "$hook") return L("the tRPC hook, still to be called: the screen gives it the input, and its <code>data</code> is what this endpoint returns", "el hook de tRPC sin llamar: la pantalla le pasa la entrada, y su <code>data</code> es lo que devuelve este endpoint") + out;
    if (g === "$data") return L("what this endpoint returns", "lo que devuelve este endpoint") + out;
    if (typeof g === "string") return "<code>" + esc(g) + "</code>";
    return g ? fieldsHtml(g) : "";
  }
  function usesHtml(x) {
    var us = USES[x.id] || [], routers = unique(us.map(function (u) { return u.router; }).filter(Boolean));
    if (!us.length) return "";
    return "<section><h3>" + L("Who uses it and how", "Quién lo usa y cómo") + "</h3>" +
      (routers.length ? '<p class="io-none">' + L("Shared contract: the client is typed with the server's router (", "Contrato compartido: el cliente está tipado con el router del servidor (") + routers.map(function (r) { return "<code>" + esc(r) + "</code>"; }).join(", ") + L("), so TypeScript checks that both sides match.", "), así que TypeScript revisa que las dos puntas coincidan.") + "</p>" : "") +
      us.map(function (u, i) {
        var from = (enters[x.id] || []).filter(function (e) { return e.ev === u.ev; })[0], p = place("u|" + x.id + "|" + i, u.ev, u.hook ? "<code>" + esc(u.hook.name) + "</code>" : "", from ? from.s : callerOf(u, x), "Endpoint " + piece(x.id)), gives = givesHtml(u);
        return '<div class="ct-use"><p>' + p.name + "</p>" + p.box + '<dl class="ct-way"><dt>' + L("Sends", "Envía") + "</dt><dd>" + sideHtml(u.sends || u.query, u) + "</dd>" +
          (gives ? "<dt>" + L("The hook gives", "El hook entrega") + "</dt><dd>" + gives + "</dd>" : u.expects ? "<dt>" + L("Expects", "Espera") + "</dt><dd>" + sideHtml(u.expects, u) + "</dd>" : "") + "</dl></div>";
      }).join("") + "</section>";
  }
  // The brain of a call is that of whoever makes it: another call of the same repo says which one.
  function callerOf(u, x) {
    var repo = u.ev.slice(0, u.ev.indexOf(":") + 1), e = (enters[x.id] || []).filter(function (y) { return String(y.ev).indexOf(repo) === 0; })[0];
    return e ? e.s : x.id;
  }
  // An index made by an older FlowBrain has none of this: it is said first, with the way out.
  function oldHtml() {
    var os = D.outdated || [];
    if (!os.length) return "";
    var repos = [].concat.apply([], os.map(function (o) { return o.repos; }));
    return '<div class="ct-warn ct-old"><p><b>' + L("Reindex to see the contracts", "Hay que reindexar para ver los contratos") + ".</b> " + L("The index of ", "El índice de ") + repos.map(function (r) { return "<code>" + esc(r) + "</code>"; }).join(", ") + L(" was made by an older FlowBrain, which did not read what each endpoint receives and returns nor how the front end uses it. It only reads the code again: it uses no AI and does not touch your project's code.", " lo hizo un FlowBrain anterior, que no leía qué recibe y qué devuelve cada endpoint ni cómo lo usa el front. Solo vuelve a leer el código: no usa IA ni toca el código de tu proyecto.") + "</p>" +
      (ED && PD && PD.call && os.every(function (o) { return o.brain; }) ? '<div class="fd-actions"><button type="button" class="button pri" data-action="reindex"' + (busy ? " disabled" : "") + ">" + (busy ? L("Reindexing…", "Reindexando…") : L("Reindex now", "Reindexar ahora")) + "</button></div>" : "<p>" + L("Run ", "Corré ") + "<code>flowbrain brains apply</code>.</p>") + "</div>";
  }
  function reindex() {
    if (busy) return;
    busy = true; MSG = null; paint();
    // One brain at a time: the ones that call are joined to the contracts the others have just left.
    var names = unique(D.outdated.map(function (o) { return o.brain; })), errors = [];
    names.reduce(function (p, n) { return p.then(function () { return PD.call("/api/apply", { brain: n }); }).then(function (r) { errors = errors.concat(r.errors || []); }); }, Promise.resolve()).then(function () {
      busy = false;
      if (!errors.length) { location.reload(); return; }
      MSG = { text: L("It was reindexed with errors: ", "Se reindexó con errores: ") + errors.join("; "), error: true }; paint();
    }).catch(function (e) { busy = false; MSG = { text: e.message, error: true }; paint(); });
  }
  function warnHtml(x) {
    var out = x.ps.map(function (it) {
      if (it.t === "fields") return '<div class="ct-warn">' + differHtml(it) + make(it) + "</div>";
      return '<div class="ct-warn"><p><b>' + typeD("noCalls") + ".</b> " + L("It can be deleted, or something that isn't indexed calls it.", "Se puede borrar, o lo llama algo que no está indexado.") + "</p>" + make(it,
        ED ? '<button type="button" class="button small" data-action="unused" data-k="' + esc(it.k) + '" title="' + L("Someone uses it on purpose (a webhook, a client that isn't indexed): it leaves the drift and is saved in the brain. It can be undone.", "Alguien lo usa a propósito (un webhook, un cliente que no está indexado): sale de la deriva y se guarda en el cerebro. Se puede deshacer.") + '"' + (busy ? " disabled" : "") + ">" + L("Unused on purpose", "Sin uso a propósito") + "</button>" : "") + "</div>";
    }).join("");
    if (x.unused) out += '<div class="ct-warn"><p><b>' + L("Unused on purpose", "Sin uso a propósito") + ".</b> " + L("Nobody calls it and someone said that's fine: it's saved in the brain's <code>not-product.yaml</code>.", "Nadie lo llama y alguien dijo que está bien: queda en el <code>not-product.yaml</code> del cerebro.") + "</p>" + (ED ? '<div class="fd-actions"><button type="button" class="button small" data-action="undo-unused" data-c="' + esc(String(x.c)) + '" data-e="' + esc(x.id) + '"' + (busy ? " disabled" : "") + ">" + L("Undo", "Deshacer") + "</button></div>" : "") + "</div>";
    return out;
  }
  function bodyHtml(x) {
    var n = byId[x.id], says = n.r && !/^(Borrador|Draft):/.test(n.r) ? '<p class="summary">' + esc(n.r) + "</p>" : "";
    return '<div class="ct-body">' + says + warnHtml(x) + "<section><h3>" + L("Input and output", "Entrada y salida") + "</h3>" + (IO ? IO.html(x.id) : "") + "</section>" + usesHtml(x) + "<section><h3>" + L("Traceability", "Trazabilidad") + "</h3>" + wayHtml(x) + "</section><section><h3>" + L("Code", "Código") + "</h3>" + codeHtml(x) + "</section></div>";
  }
  var tagsOf = function (x) {
    var out = [];
    if (withProblem("fields")(x)) out.push('<span class="ct-tag bad">' + typeD("fields") + "</span>");
    if (withProblem("noCalls")(x)) out.push('<span class="ct-tag">' + L("Nobody calls it", "Nadie lo llama") + "</span>");
    if (x.unused) out.push('<span class="ct-tag quiet">' + L("Unused on purpose", "Sin uso a propósito") + "</span>");
    if (x.unread.length && !IO.old(x.id)) out.push('<span class="ct-tag quiet">' + (x.unread.length > 1 ? L("Input and output not read", "Entrada y salida sin leer") : x.unread[0] === "request" ? L("Input not read", "Entrada sin leer") : L("Output not read", "Salida sin leer")) + "</span>");
    return out.join("");
  };
  var liOf = function (id) { return "ct-ep-" + CATALOG.indexOf(EP[id]); };
  function rowHtml(x) {
    var on = !!S.open[x.id], a = byId[x.id].at;
    return '<button type="button" class="ct-row" data-action="ep" data-k="' + esc(x.id) + '" aria-expanded="' + on + '"><span class="ct-m">' + esc(x.m || "—") + "</span><code>" + esc(a.path) + '</code><span class="io">' + esc(IO ? IO.brief(x.id) : "") + '</span><span class="tags">' + tagsOf(x) + "</span></button>" + (on ? bodyHtml(x) : "");
  }

  // ---------- The list ----------
  // The calls that reached no endpoint.
  function callsHtml(t, xs, title, says, fix) {
    if (!xs.length) return "";
    return section(title, xs.length, "<p><small>" + says + "</small></p>" + bar("s|" + t, fix) + listCut(t, xs, function (y) {
      var it = y.it, x = it.x, note = t === "disputed" ? L("Candidates: ", "Candidatos: ") + x.k.map(function (k) { return "<code>" + esc(k) + "</code>"; }).join(", ")
        : x.o ? L("Exists with another method: ", "Existe con otro método: ") + x.o.map(function (id) { return "<code>" + esc(piece(id)) + "</code>"; }).join(", ") : "";
      return call(x, note ? '<div class="fd-note">' + note + "</div>" : "", it);
    }), flD.S().group === t);
  }
  function groupsOf(eps) {
    var g = {}, order = [], svcs = unique(CATALOG.filter(isEp).map(function (x) { return x.svc; })).length > 1;
    var put = function (k, title, small, x) { if (!g[k]) { g[k] = { k: k, title: title, small: small, xs: [] }; order.push(k); } g[k].xs.push(x); };
    eps.forEach(function (x) {
      if (S.by === "path") put(x.svc + "|" + x.dom, x.dom, svcs ? nameSvc(x.svc) : "", x);
      else if (x.feats.length) x.feats.forEach(function (f) { put("f|" + f, name(f), "", x); });
      else put("f|", L("In no feature", "Sin funcionalidad"), "", x);
    });
    return order.map(function (k) { return g[k]; }).sort(function (a, b) { return (a.k === "f|") - (b.k === "f|") || a.title.localeCompare(b.title, L("en", "es")) || (a.k < b.k ? -1 : 1); });
  }
  function list() {
    var xs = flD.filter(), S2 = flD.S(), eps = xs.filter(isEp), of = function (t) { return xs.filter(function (x) { return x.t === t; }); };
    var by = function (k, text) { return '<button type="button" class="button' + (S.by === k ? " on" : "") + '" data-action="by" data-k="' + k + '" aria-pressed="' + (S.by === k) + '">' + text + "</button>"; };
    var out = flD.result(xs, "", eps.length ? '<div class="ct-by"><span>' + L("Split by", "Separar por") + "</span>" + by("path", L("Route", "Ruta")) + by("feat", L("Feature", "Funcionalidad")) + "</div>" : "");
    if (!xs.length) return out + (S2.group === "noCalls" && !flD.S().q ? '<p class="fd-ok">' + L("Every endpoint has at least one call.", "Todos los endpoints tienen al menos una llamada.") + "</p>" : S2.group === "noEndpoint" ? '<p class="fd-ok">' + L("Every call with a route has something that handles it.", "Todas las llamadas con ruta tienen quién las atienda.") + "</p>" : flD.empty(CATALOG));
    out += callsHtml("noEndpoint", of("noEndpoint"), L("Calls nobody handles", "Llamadas que nadie atiende"), L("The route no longer exists, changed method, or the service that handles it isn't indexed or connected.", "La ruta ya no existe, cambió de método, o el servicio que la atiende no está indexado ni comunicado."), L("The agent fixes each call or declares its real destination.", "El agente arregla cada llamada o declara su destino real."));
    out += callsHtml("disputed", of("disputed"), L("Match several endpoints", "Coinciden con varios endpoints"), L("They match more than one endpoint and weren't linked to any. Between brains, fix it by declaring which service each base URL goes to (<code>flowbrain evidence</code>).", "Coinciden con más de un endpoint y no se unieron a ninguno. Entre cerebros se resuelve declarando a qué servicio va cada base de URL (<code>flowbrain evidence</code>)."), L("The agent declares which service each one goes to, or fixes the call.", "El agente declara a qué servicio va cada una, o arregla la llamada."));
    if (S2.group === "noCalls") out += bar("s|noCalls", L("The agent looks for who uses each one and declares it, or proposes deleting it in a note: it never deletes anything.", "El agente busca quién usa cada uno y lo declara, o propone borrarlo en una nota: nunca borra nada."));
    if (S2.group === "fields") out += bar("s|fields", L("The agent aligns the side that is wrong: usually the client; the contract only by adding, never removing.", "El agente alinea el lado que está mal: casi siempre el cliente; el contrato solo sumando, nunca sacando."));
    // The same endpoint is in every feature it belongs to: only its first row has the id.
    var drawn = {};
    return out + groupsOf(eps).map(function (g) {
      var folded = !!S.fold[g.k], no = g.xs.filter(function (x) { return x.ps.length; }).length;
      return '<section class="ct-dom"><button type="button" class="ty-btn" data-action="fold" data-k="' + esc(g.k) + '" aria-expanded="' + !folded + '"><span>' + (folded ? "▸ " : "▾ ") + "<b>" + esc(g.title) + "</b> <small>" + num(g.xs.length) + (g.small ? " · " + esc(g.small) : "") + "</small></span>" + (no ? '<small class="warn">' + L(num(no) + " to review", num(no) + " para revisar") + "</small>" : "") + "</button>" +
        (folded ? "" : '<ul class="ct-eps">' + g.xs.map(function (x) { var id = drawn[x.id] ? "" : ' id="' + liOf(x.id) + '"'; drawn[x.id] = true; return "<li" + id + ">" + rowHtml(x) + "</li>"; }).join("") + "</ul>") + "</section>";
    }).join("");
  }
  // Why the fields of the calls were not compared: it does not count as a match.
  function comparedHtml(ds) {
    var joined = 0, shared = 0, compared = 0, noDiff = 0, why = {}, old = [];
    ds.forEach(function (d) {
      if (!d.fields) return;
      shared += d.fields.sameRouter || 0; joined += d.fields.joinedCalls; compared += d.fields.compared; noDiff += d.fields.noDifferences;
      d.fields.notComparable.forEach(function (n) { var k = n.side + "|" + n.reason, v = why[k] = why[k] || { side: n.side, reason: n.reason, calls: 0, types: [] }; v.calls += n.calls; v.types = unique(v.types.concat(n.types || [])); });
      // A fact from the engine (not the text of its notice): repos indexed before the fields were saved.
      old = old.concat(d.fields.reposWithoutFields || []);
    });
    if (!joined) return "";
    var ws = Object.keys(why).map(function (k) { return why[k]; });
    return section(L("Fields of the calls", "Campos de las llamadas"), joined,
      (old.length ? '<p class="notice">' + esc(L("The index of " + old.join(", ") + " is from before call fields were recorded: run flowbrain index (or sync) so they are compared.", "El índice de " + old.join(", ") + " es de antes de que se guardaran los campos de las llamadas: corré flowbrain index (o sync) para que se comparen.")) + "</p>" : "") +
      "<p><small>" + L(plural(joined, "call", "calls") + " linked to an endpoint; " + num(compared) + " compared (" + num(noDiff) + " with no differences). The object's first level is compared, by name.", plural(joined, "llamada unida", "llamadas unidas") + " a un endpoint; " + plural(compared, "se comparó", "se compararon") + " (" + num(noDiff) + " sin diferencias). Se compara el primer nivel del objeto, por nombre.") + (shared ? " " + L(plural(shared, "is", "are") + " typed with the tRPC router of the server: it is one contract, so there is nothing to compare.", plural(shared, "está tipada", "están tipadas") + " con el router tRPC del servidor: es un solo contrato, así que no hay nada que comparar.") : "") + "</small></p>" +
      (ws.length ? "<h4>" + L("Couldn't be compared <small>they don't count as a match</small>", "No se pudieron comparar <small>no cuentan como coincidencia</small>") + '</h4><ul class="list">' + ws.map(function (n) { return "<li>" + SIDES()[n.side] + ": " + esc(n.reason) + " <small>" + plural(n.calls, L("call", "llamada"), L("calls", "llamadas")) + (n.types.length ? " · " + n.types.map(function (t) { return "<code>" + esc(t) + "</code>"; }).join(", ") : "") + "</small></li>"; }).join("") + "</ul>" : ""), false);
  }

  // ---------- The "drift" type of the agent request (viewer-request, dec. 232) ----------
  // One item per problem: { type: "drift", k: the row's key, brain, repo, data: { c, brain, class, ev,
  // call | endpoint (the brain's id, without prefix), what: what is broken, in English } }.
  var PD = window.requestBrain || null, PLAN = D.driftPlan || null, BATCH = 10;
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
  // What each button adds, according to its data-k: "p|<row>", "s|<class>" (all the ones in view, with the filters).
  function xsOfButton(k, memo) {
    k = String(k || "");
    var xs = [], filtered = function () { var f = memo && memo.f || flD.filter(); if (memo) memo.f = f; return unique([].concat.apply([], f.map(function (x) { return x.ps; }))); };
    if (k.indexOf("p|") === 0) xs = ITEM_BY_K[k.slice(2)] ? [ITEM_BY_K[k.slice(2)]] : [];
    else if (k.indexOf("s|") === 0) xs = filtered().filter(function (it) { return it.t === k.slice(2); });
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
    repaint: function () { var l = elem("ct-list"); if (l) l.innerHTML = list(); },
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
      MSG = { text: m.n ? L(piece(e) + " is no longer marked: it's back among the ones nobody calls.", piece(e) + " ya no está marcado: volvió a los que nadie llama.") : L(piece(e) + " is no longer marked.", piece(e) + " ya no está marcado.") };
      paint();
    }).catch(function (er) { busy = false; MSG = { text: er.message, error: true }; paint(); });
  }

  // ---------- Page ----------
  function paint() {
    var ds = scope(), msg = MSG ? '<p class="fd-msg' + (MSG.error ? " error" : "") + '" role="status">' + esc(MSG.text) + "</p>" : "";
    var noIndex = DRIFT ? "" : '<p class="notice">' + L("There's no code index, so it's unknown what each service receives, what it returns and who calls it. Run <code>flowbrain index</code> on each repo and then <code>flowbrain compile</code> (or <code>flowbrain brains apply</code>).",
      "No hay índice de código, así que no se sabe qué recibe cada servicio, qué devuelve ni quién lo llama. Corré <code>flowbrain index</code> sobre cada repo y después <code>flowbrain compile</code> (o <code>flowbrain brains apply</code>).") + "</p>";
    var none = !CATALOG.length && DRIFT ? '<p class="notice">' + L("No service here exposes endpoints, and none of its calls is broken. If one does, the index doesn't recognize how it registers its routes: it's in Fidelity.", "Ningún servicio de acá expone endpoints, y ninguna de sus llamadas está rota. Si alguno los tiene, el índice no reconoce cómo registra sus rutas: está en Fidelidad.") + "</p>" : "";
    root.innerHTML = "<h1>" + L("Contracts", "Contratos") + '</h1><p class="subtitle">' + L("What each endpoint receives and returns, who calls it, what it runs and its code.", "Qué recibe y qué devuelve cada endpoint, quién lo llama, qué ejecuta y su código.") + "</p>" + noIndex + none + oldHtml() + msg +
      (CATALOG.length ? flD.html() + '<div id="ct-list">' + list() + "</div>" : "") + (ds.length ? "<h2>" + L("How it was measured", "Cómo se midió") + "</h2>" + comparedHtml(ds) + context(ds) : "");
  }
  // When searching only the list is repainted (the search box does not lose focus); if it is not there, the whole view.
  function refresh(all) {
    S.view = {}; save();
    var l = elem("ct-list");
    if (all || !l) paint(); else l.innerHTML = list();
  }
  // "#/contracts/<endpoint>": that one, open and in view, whatever was filtered.
  function show(id) {
    if (blocks) blocks.fresh();
    if (id && EP[id]) {
      S.open[id] = true; S.fold[EP[id].svc + "|" + EP[id].dom] = false; S.by = "path"; save();
      if (flD.filter().indexOf(EP[id]) < 0) flD.clean();
    }
    paint();
    var li = id && EP[id] ? elem(liOf(id)) : null;
    if (li && li.scrollIntoView) { li.scrollIntoView({ block: "start" }); return true; }
    return false;
  }

  if (blocks) { blocks.listen(root); if (PD && PD.root) PD.root(root); }
  root.addEventListener("click", function (ev) {
    if (blocks) blocks.clicked(ev);
    if (flD.handle(ev, "click")) return;
    var b = ev.target.closest ? ev.target.closest("button") : null;
    if (!b) return;
    var a = b.getAttribute("data-a"), action = b.getAttribute("data-action"), k = b.getAttribute("data-k") || "";
    if (a) { if (blocks) blocks.act(a, k, b); return; }
    if (action === "more") { S.view[k] = (S.view[k] || STEP) + STEP; paint(); return; }
    if (action === "ep") {
      if (S.open[k]) delete S.open[k]; else S.open[k] = true;
      save();
      // Only its row: the page stays where it is.
      var li = b.closest ? b.closest("li") : null;
      if (li) { li.innerHTML = rowHtml(EP[k]); var again = li.querySelector(".ct-row"); if (again) again.focus({ preventScroll: true }); } else refresh(false);
      return;
    }
    if (action === "fold") { S.fold[k] = !S.fold[k]; refresh(false); return; }
    if (action === "by") { S.by = k; refresh(false); return; }
    // Add to or remove from the agent request (the component changes the buttons and the panel, without repainting the list).
    if (action === "request") { if (PD) PD.add("drift", k); return; }
    if (action === "unused") { markNoUse(k); return; }
    if (action === "reindex") { reindex(); return; }
    if (action === "undo-unused") undoNoUse(b.getAttribute("data-c"), b.getAttribute("data-e"));
  });
  root.addEventListener("change", function (ev) { flD.handle(ev, "change"); });
  root.addEventListener("input", function (ev) { if (blocks && blocks.typed(ev.target)) return; flD.handle(ev, "input"); });

  // On load, with everything defined: the saved request is brought up to date with this page's drift.
  pruneRequest();
  window.contractsBrain = { show: show };
})();
`;
