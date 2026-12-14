/**
 * "Fidelity" (`#/fidelity`): how well the index understood each file, from 0 to 100, and what to do to
 * bring it to 100. Each row explains itself: the traceability chain (which link ended up joined, which is cut and which
 * does not apply), and for each missing thing, what happens, what to do and who resolves it. What is resolved with a fact
 * a person knows is done right there (if the page is served by `flowbrain viewer --serve`); the rest is added to the request
 * to the agent, the viewer's single component (`window.requestBrain`, dec. 231): "Request" on each file or "Request all N of
 * the list", with the relations marked, and from there it goes out in a batch (or as .md). The statistics and the filters are
 * always in view. An empty state always says why.
 * Plain JavaScript inside `String.raw`: no backticks or `${`.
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
  var BY_THAT = function (m) {
    return m === 0
      ? L("The index found nothing here: no symbols, no calls, no accesses. It is usually configuration, data or a language no parser reads.", "El índice no encontró nada acá: ni símbolos, ni llamadas, ni accesos. Suele ser configuración, datos o un lenguaje que ningún parser lee.")
      : L("The index saw code, but no relationship to measure: no calls, HTTP, tables, endpoints or screens. It is usually a types or constants file; if not, there is something the parser could not read.", "El índice vio código, pero ninguna relación para medir: ni llamadas, ni HTTP, ni tablas, ni endpoints, ni pantallas. Suele ser un archivo de tipos o constantes; si no lo es, hay algo que el parser no supo leer.");
  };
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
  var LAYER_IN = { entry: "Entry", logic: "Logic", domain: "Domain", data: "Data", interface: "Interface", no_layer: "No layer", others: "No layer" };
  var LAYER_IS = { entry: "Entrada", logic: "Lógica", domain: "Dominio", data: "Datos", interface: "Interfaz", no_layer: "Sin capa", others: "Sin capa" };
  var layer = function (k) { return L(LAYER_IN[k], LAYER_IS[k]) || k; };
  var SEGMENTS = [[0, 19], [20, 39], [40, 59], [60, 79], [80, 99], [100, 100]];
  var NONE = "__ninguna";
  var STEP = 100;
  var S = null, fl = null;
  // Editing: only when the page is served by flowbrain viewer --serve.
  var ED = window.FLOWBRAIN_EDITING || null;
  // abierto: { to: archivo, what: "llamadas" | "http" }. MSG: { a, texto, ... }.
  var open = null, DET = null, MSG = null, busy = false;
  // The agent request: the viewer's single component (viewer-request). RUN: the files of a run of the batch on the server.
  var PD = window.requestBrain, BATCH = 10;

  var plural = function (n, one, several) { return num(n) + " " + (n === 1 ? one : several); };
  var files = function (n) { return plural(n, L("file", "archivo"), L("files", "archivos")); };
  // Confidence (dec. 298): how sure what is linked is, by the origin of each relation. It goes next to coverage, never replacing it.
  var ORIGIN = { curated: ["reviewed by a person", "revisado por una persona"], parser: ["read by the parser", "leído por el parser"], profile: ["joined by a profile rule", "unido por una regla del perfil"], extractor: ["declared by an extractor", "declarado por un extractor"], text: ["read with text patterns", "leído con patrones de texto"], inferred: ["inferred", "inferido"] };
  var confidenceOf = function (rows) {
    var counts = {};
    rows.forEach(function (x) { Object.keys(x.o || {}).forEach(function (k) { counts[k] = (counts[k] || 0) + x.o[k]; }); });
    var WEIGHT = { curated: 1, parser: 0.9, profile: 0.8, extractor: 0.7, text: 0.6, inferred: 0.5 }, sum = 0, n = 0;
    Object.keys(counts).forEach(function (k) { sum += (WEIGHT[k] == null ? 0.5 : WEIGHT[k]) * counts[k]; n += counts[k]; });
    return n ? Math.round((100 * sum) / n) : null;
  };
  var origins = function (o) { return Object.keys(o || {}).sort(function (a, b) { return o[b] - o[a]; }).map(function (k) { return o[k] + " " + L((ORIGIN[k] || [k])[0], (ORIGIN[k] || [k, k])[1]); }).join(" · "); };
  var chipConfidence = function (x) {
    if (x.cf == null) return "";
    return '<span class="chip fd-conf" style="color:' + tone(x.cf) + ";border-color:" + tone(x.cf) + '" title="' + esc(L("Confidence: how sure what is linked is, by origin — ", "Confianza: qué tan seguro es lo unido, por origen — ") + origins(x.o)) + '">' + L("confidence ", "confianza ") + x.cf + "</span>";
  };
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

  // ---------- Filter and statistics: the shared component (viewer-filters) ----------
  // The uncertain-fidelity group has no score: the panels ignore it and measure the files with the other filters.
  // Each panel counts the files that pass all the filters except its own (the range in the distribution, the brain in
  // "By brain", the signal in "by signal"): this way it reflects the list and still works to choose another bar.
  var byCount = function (m) { return Object.keys(m).sort(function (a, b) { return m[b] - m[a] || (a < b ? -1 : 1); }); };
  function countItem(key) {
    var m = {};
    rows.forEach(function (x) { key(x).forEach(function (k) { m[k] = (m[k] || 0) + 1; }); });
    return m;
  }
  function panelDistribution(xs, api) {
    if (!xs.length) return api.empty();
    var max = 1, counts = SEGMENTS.map(function (t) { var n = xs.filter(function (x) { return x.p >= t[0] && x.p <= t[1]; }).length; if (n > max) max = n; return n; });
    return SEGMENTS.map(function (t, i) {
      return api.bar(t[0] === t[1] ? "100" : t[0] + "–" + t[1], (100 * counts[i]) / max, files(counts[i]), { min: t[0], max: t[1] }, S.min === t[0] && S.max === t[1], tone(t[0]));
    }).join("");
  }
  // By brain is also the selector: they are always all there, with the chosen one marked and its average score.
  function panelBrains(xs, api) {
    return BRAINS.map(function (c, i) {
      var theirs = xs.filter(function (x) { return x.c === i; }), p = average(theirs);
      if (p === null) {
        var noIndex = !rows.some(function (x) { return x.c === i; });
        return '<p class="fd-none"><strong>' + esc(c.name) + "</strong> · " + (noIndex ? L("no code index: no files to measure", "sin índice de código: no hay archivos para medir") : L("no file matches the other filters", "ningún archivo coincide con los demás filtros")) + "</p>";
      }
      return api.bar(esc(c.name), p, p + " · " + files(theirs.length), { brain: String(i) }, S.brain === String(i), tone(p));
    }).join("");
  }
  function panelSignals(xs, api) {
    if (!xs.length) return api.empty();
    var out = ORDER_SIGNAL.map(function (s) {
      var ok = 0, total = 0, withMissing = 0;
      xs.forEach(function (x) { var v = x.s[s]; if (!v) return; ok += v[0]; total += v[1]; if (v[0] < v[1]) withMissing++; });
      if (!total) return "";
      var pct = Math.round((1000 * ok) / total) / 10;
      return api.bar(SIGNAL(s), pct, pct + "% · " + (withMissing ? plural(withMissing, L("file with gaps", "archivo con falta"), L("files with gaps", "archivos con falta")) : L("no gaps", "sin faltas")), { signal: s }, S.signal === s, tone(pct), SIGNAL(s) + ": " + MEASURES(s));
    }).join("");
    if (!out) return '<p class="fd-none">' + L("These files have no relationships to measure by link.", "Estos archivos no tienen relaciones que medir por eslabón.") + "</p>";
    // "Error path" and "Middleware and guards" only exist in languages FlowBrain does not read: if they do not apply, they are not
    // named (it would always be).
    var notApply = ORDER_SIGNAL.filter(function (s) { return s !== "errors" && s !== "wrapper" && s !== "readIssues" && !xs.some(function (x) { return x.s[s] && x.s[s][1]; }); });
    return out + (notApply.length ? '<p class="fd-none">' + L("Not applicable to these files: ", "No aplican a estos archivos: ") + notApply.map(SIGNAL).join(", ") + ".</p>" : "");
  }
  // The filter configuration is built once; its fixed texts are set in filterTexts() and redone on changing language.
  var CFG = {
    pre: "fd", key: "flowbrain.fidelity", unit: ["file", "files"], all: "",
    items: function () { return rows; },
    status: { order: "asc", view: STEP },
    groups: [
      { id: "" },
      { id: "you", es: forYou },
      { id: "agent", es: forAgent },
      { id: "complete", es: function (x) { return !x.t.length; } },
      { id: "uncertain", es: function () { return false; }, n: function () { return INC.length; }, hideEmpty: true, noPanels: true }
    ],
    find: { ph: "", text: function (x) { return x.to + " " + x.t.map(function (t) { return t[2]; }).join(" "); } },
    fields: [
      { id: "min", type: "number", min: 0, max: 100, initial: 0, dim: "score", test: function (x, v) { return x.p >= v; }, word: function () { return L("score " + S.min + " to " + S.max, "puntaje de " + S.min + " a " + S.max); } },
      { id: "max", type: "number", min: 0, max: 100, initial: 100, dim: "score", test: function (x, v) { return x.p <= v; }, word: function () { return L("score " + S.min + " to " + S.max, "puntaje de " + S.min + " a " + S.max); } },
      { id: "brain", only: function () { return BRAINS.length > 1; }, of: function (x) { return x.c; },
        values: function () { return BRAINS.map(function (c, i) { return [i, c.name, rows.filter(function (x) { return x.c === i; }).length]; }); },
        word: function (v) { return L("brain ", "cerebro ") + (BRAINS[Number(v)] ? BRAINS[Number(v)].name : v); } },
      { id: "language", of: function (x) { return x.l; }, word: function (v) { return L("type ", "tipo ") + v; },
        values: function () { var m = countItem(function (x) { return [x.l]; }); return byCount(m).map(function (k) { return [k, k, m[k]]; }); } },
      { id: "layer", of: function (x) { return x.k; }, word: function (v) { return L("layer ", "capa ") + layer(v); },
        values: function () { var m = countItem(function (x) { return [x.k]; }); return byCount(m).map(function (k) { return [k, layer(k), m[k]]; }); } },
      { id: "feat", of: function (x) { return x.f; },
        test: function (x, v) { return v === NONE ? (x.p === undefined ? !x.f.length : !!x.u) : x.f.indexOf(v) >= 0; },
        word: function (v) { return v === NONE ? L("no feature", "sin funcionalidad") : L("feature ", "funcionalidad ") + nameFeat(v); },
        values: function () {
          var feats = countItem(function (x) { return x.f; }), noFeat = rows.filter(function (x) { return x.u; }).length;
          var ops = Object.keys(feats).sort(function (a, b) { return nameFeat(a).toLowerCase() < nameFeat(b).toLowerCase() ? -1 : 1; }).map(function (id) {
            var c = BRAINS.length > 1 && id.indexOf("/") > 0 ? " · " + id.slice(0, id.indexOf("/")) : "";
            return [id, nameFeat(id) + c, feats[id]];
          });
          if (noFeat) ops.unshift([NONE, L("No feature", "Sin funcionalidad"), noFeat]);
          return ops;
        } },
      { id: "signal", of: function () { return ""; },
        test: function (x, v) { var s = x.s[v]; return !!s && s[0] < s[1]; }, word: function (v) { return L("missing: ", "le falta: ") + SIGNAL(v); },
        values: function () { return ORDER_SIGNAL.map(function (s) { return [s, SIGNAL(s)]; }); } }
    ],
    panels: [
      { except: "score", html: panelDistribution },
      { except: "brain", html: panelBrains, only: function () { return BRAINS.length > 1; } },
      { except: "signal", html: panelSignals }
    ],
    figures: function () {
      var p = average(rows), full = rows.filter(function (x) { return x.p === 100; }).length;
      var cf = confidenceOf(rows);
      return [[p === null ? "—" : String(p), L("average score (coverage) of what was measured", "puntaje promedio (cobertura) de lo medido"), p === null ? "" : tone(p)], [cf === null ? "—" : String(cf), L("confidence of what is linked, by origin", "confianza de lo unido, por origen"), cf === null ? "" : tone(cf)], [rows.length, L("files measured", "archivos medidos")], [full, L("at 100", "en 100")], [rows.length - full, L("with something to complete", "con algo por completar")], [INC.length, L("of uncertain fidelity", "de fidelidad incierta")]];
    },
    onChange: function (all) { refresh(all); }
  };
  // The filter's fixed texts, in the current language. They are changed on the same object (and the same unit list) that the
  // shared component kept when it was created.
  function textsFilter() {
    var g = CFG.groups, c = CFG.fields, p = CFG.panels;
    CFG.unit[0] = L("file", "archivo"); CFG.unit[1] = L("files", "archivos");
    CFG.all = L("all measured files", "todos los archivos medidos");
    CFG.find.ph = L("Search by path or by what is missing…", "Buscar por ruta o por lo que falta…");
    g[0].label = L("All", "Todos");
    g[1].label = L("You resolve it", "Lo resolvés vos"); g[1].word = L("what you resolve", "lo que resolvés vos");
    g[2].label = L("The agent resolves it", "Lo resuelve el agente"); g[2].word = L("what the agent resolves", "lo que resuelve el agente");
    g[3].label = L("Complete", "Completos");
    g[4].label = L("Uncertain fidelity", "Fidelidad incierta"); g[4].notePanels = L("uncertain-fidelity files have no score", "los de fidelidad incierta no tienen puntaje");
    c[0].label = L("Score from", "Puntaje desde"); c[0].own = L("the score range", "el rango de puntaje");
    c[1].label = L("to", "hasta"); c[1].own = c[0].own;
    c[2].label = L("Brain", "Cerebro"); c[2].own = L("the chosen brain", "el cerebro elegido");
    c[3].label = L("File type", "Tipo de archivo");
    c[4].label = L("Layer", "Capa"); c[4].all = L("All", "Todas");
    c[5].label = L("Feature", "Funcionalidad"); c[5].all = L("All", "Todas");
    c[6].label = L("Missing link", "Eslabón que falta"); c[6].all = L("Any", "Cualquiera"); c[6].own = L("the chosen link", "el eslabón elegido");
    p[0].title = L("Score distribution", "Reparto por puntaje");
    p[1].title = L("By brain", "Por cerebro");
    p[2].title = L("What was understood, by link", "Qué se entendió, por eslabón");
  }
  textsFilter();
  if (window.brainI18n && window.brainI18n.onChange) window.brainI18n.onChange(textsFilter);
  fl = window.filtersBrain.create(CFG);
  S = fl.S();
  if (S.brain !== "" && !BRAINS[Number(S.brain)]) S.brain = "";
  var matches = fl.matches, filtersActive = fl.active, save = fl.save;
  function filtered() {
    var out = fl.filter();
    out.sort(function (a, b) { return (S.order === "asc" ? a.p - b.p : b.p - a.p) || b.t.length - a.t.length || (a.to < b.to ? -1 : 1); });
    return out;
  }

  function tools() { return fl.html(); }

  // ---------- The "fidelity" type of the agent request (viewer-request, dec. 231) ----------
  // One item per file, with the relations' gaps marked in the checkboxes:
  // { type: "fidelity", k: the file as the viewer sees it, brain, repo, data: { a, brain, file, p, t: [[relation, what happens, lines]] } }.
  // The checkboxes: which relations are requested (all, except the ones unchecked).
  var PL = { signals: {} };
  var requests = function (s) { return PL.signals[s] !== false; };
  // The gaps of a file that are requested: those of the marked relations (sigs: those of an already requested item, when bringing it up to date).
  var gapsRequested = function (x, sigs) { return x.t.filter(function (t) { return sigs ? sigs.indexOf(t[0]) >= 0 : requests(t[0]); }).map(function (t) { return [t[0], t[2], t[4]]; }); };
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
  // What each light-blue button adds, according to its data-k: "a|<file>" or "l|" (the filtered list). Only those that have
  // some gap in the marked relations.
  function xsOfButton(k, memo) {
    if (!k) return [];
    var xs = k.indexOf("a|") === 0 ? [byFile(k.slice(2))].filter(Boolean) : k === "l|" ? (memo ? memo.l || (memo.l = filtered()) : filtered()) : [];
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
  // Above the list: which relations to request and "Request all N of the list".
  function barOfRequest(xs) {
    var present = ORDER_SIGNAL.filter(function (s) { return xs.some(function (x) { return x.t.some(function (t) { return t[0] === s; }); }); });
    if (!present.length) return "";
    var checkboxes = present.map(function (s) {
      var n = xs.filter(function (x) { return x.t.some(function (t) { return t[0] === s; }); }).length;
      return '<label class="fd-checkbox" title="' + esc(MEASURES(s)) + '"><input type="checkbox" id="fd-pl-s-' + s + '"' + (requests(s) ? " checked" : "") + "> " + SIGNAL(s) + " <small>" + num(n) + "</small></label>";
    }).join("");
    var con = xs.filter(function (x) { return gapsRequested(x).length; });
    return '<div class="fd-plan"><div class="fd-checkboxes"><span class="lbl">' + L("Which relationships to request", "Qué relaciones pedir") + "</span>" + checkboxes + "</div>" +
      '<div class="fd-actions">' + (con.length ? buttonAdd("l|", con, con.length === 1 ? L("Request it", "Pedirlo") : L("Request the " + num(con.length) + " in the list", "Pedir los " + num(con.length) + " de la lista")) : "") +
      "<small>" + (con.length ? L("With the files in the list below, filters applied: the agent declares what is missing in the brain's folder, and the score is measured again.", "Con los archivos de la lista de abajo, con los filtros aplicados: el agente declara lo que falta en la carpeta del cerebro y se vuelve a medir el puntaje.") : L("Check at least one relationship to request the files.", "Marcá al menos una relación para pedir los archivos.")) + "</small></div></div>";
  }

  // ---------- Lista ----------
  function chain(x) {
    return '<div class="fd-chain" aria-label="' + L("Traceability", "Trazabilidad") + '">' + CHAIN.map(function (e, i) {
      var ok = 0, total = 0;
      e[1].forEach(function (s) { var v = x.s[s]; if (v) { ok += v[0]; total += v[1]; } });
      var cls = !total ? "na" : ok >= total ? "ok" : "no";
      var title = !total ? L("Does not apply to this file", "No aplica a este archivo") : e[1].filter(function (s) { return x.s[s]; }).map(function (s) { return SIGNAL(s) + ": " + x.s[s][0] + L(" of ", " de ") + x.s[s][1] + " (" + MEASURES(s) + ")"; }).join(" · ");
      return (i ? '<span class="fd-sep" aria-hidden="true">›</span>' : "") + '<span class="fd-state ' + cls + '" title="' + esc(title) + '">' + L(e[0][0], e[0][1]) + (cls === "no" && total > 1 ? " " + ok + "/" + total : "") + "</span>";
    }).join("") + "</div>";
  }
  function actionName(x, t) {
    if (t[1] !== 1) return '<span class="fd-who">' + L("The agent resolves it", "Lo resuelve el agente") + "</span>";
    if (!ED) return '<span class="fd-who you">' + L("You resolve it", "Lo resolvés vos") + "</span>";
    var a = ' data-a="' + esc(x.to) + '"', on = function (que) { return open && open.to === x.to && open.what === que ? " on" : ""; };
    if (t[0] === "calls") return '<button type="button" class="button' + on("calls") + '" data-action="resolve" data-what="calls"' + a + ">" + L("Choose target", "Elegir destino") + "</button>";
    return '<button type="button" class="button' + on("http") + '" data-action="resolve" data-what="http"' + a + ">" + L("Write the route", "Escribir la ruta") + "</button>";
  }
  function task(x, t) {
    return '<div class="fd-task"><div class="fd-what"><p>' + withCode(t[2]) + (t[4].length ? ' <span class="fd-ln">' + lines(t[4]) + "</span>" : "") + ".</p>" +
      '<p class="fd-note">' + withCode(t[3]) + '</p></div><div class="fd-actions">' + actionName(x, t) + "</div></div>" +
      (open && open.to === x.to && open.what === (t[0] === "calls" ? t[0] : t[1] === 1 ? "http" : "") ? panel(x) : "");
  }
  function row(x) {
    var p = parts(x), c = brainOf(x);
    var msg = MSG && MSG.to === x.to ? '<p class="fd-msg' + (MSG.error ? " error" : "") + '">' + esc(MSG.text) + (MSG.apply ? ' <button type="button" class="button" data-action="apply" data-brain="' + esc(MSG.apply) + '">' + L("Reindex " + esc(MSG.apply) + " now", "Reindexar " + esc(MSG.apply) + " ahora") + "</button>" : "") + (MSG.reload ? ' <button type="button" class="button" data-action="reload">' + L("See the new score", "Ver el puntaje nuevo") + "</button>" : "") + "</p>" : "";
    return '<li class="fd-row">' +
      '<span class="fd-p" style="color:' + tone(x.p) + ";border-color:" + tone(x.p) + '">' + x.p + "</span>" +
      '<div class="fd-body"><div class="fd-path"><code>' + esc(p.path) + "</code>" + (p.repo ? " <small>" + esc(p.repo) + "</small>" : "") + "</div>" +
      '<div class="chips">' + chipConfidence(x) + (c && BRAINS.length > 1 ? '<span class="chip">' + esc(c) + "</span>" : "") + '<span class="chip">' + esc(x.l) + '</span><span class="layer layer-' + esc(x.k) + '">' + esc(layer(x.k)) + "</span>" +
      (x.f.length ? x.f.map(function (id) { return '<a class="chip" href="#/f/' + encodeURIComponent(id) + '">' + esc(nameFeat(id)) + "</a>"; }).join("") : x.u ? '<a class="chip fd-nofeat" href="#/unassigned" title="' + L("It does not lower the score. Assign it in Unassigned", "No resta puntaje. Se asocia en Sin asociar") + '">' + L("no feature", "sin funcionalidad") + "</a>" : "") + "</div>" +
      chain(x) +
      (x.t.length ? x.t.map(function (t) { return task(x, t); }).join("") : '<p class="fd-ok">' + L("Complete: everything the index saw here is linked.", "Completo: todo lo que el índice vio acá quedó unido.") + "</p>") +
      msg +
      (gapsRequested(x).length ? '<div class="fd-actions">' + buttonAdd("a|" + x.to, [x], L("Request", "Pedir")) + "<small>" + L("Adds what it is missing to the request to the agent", "Suma lo que le falta al pedido al agente") + "</small></div>" : "") +
      "</div></li>";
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
  function resolveIt(a, que) {
    if (open && open.to === a && open.what === que) { open = null; DET = null; paintList(); return; }
    open = { to: a, what: que }; DET = null; if (MSG && MSG.to !== a) MSG = null; paintList();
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
  // The project extractors whose data is missing or old: the scores below are measured without them.
  function noticeExtractors() {
    var xs = (F && F.extractors) || [];
    if (!xs.length) return "";
    return '<div class="notice" id="fd-extractors"><p>' + L("What these project extractors declare is missing from the index, or comes from an earlier run:", "Lo que declaran estos extractores del proyecto falta en el índice, o viene de una corrida anterior:") + "</p><ul>" + xs.map(function (x) {
      var last = x.v ? L(" Meanwhile, its last good result is used.", " Mientras tanto se usa su último resultado bueno.") : L(" Nothing it declares is in the index.", " Nada de lo que declara está en el índice.");
      var what = x.k === "failed" ? L("failed: ", "falló: ") + "<code>" + esc(x.e) + "</code>." + last
        : x.k === "unapproved" ? L("is new or changed, and nobody approved it on this machine (<code>flowbrain extractors approve</code>).", "es nuevo o cambió, y nadie lo aprobó en esta máquina (<code>flowbrain extractors approve</code>).") + last
        : x.k === "no_sandbox" ? L("did not run: this system has no sandbox (<code>flowbrain extractors approve --without-sandbox</code> accepts running it).", "no corrió: este sistema no tiene sandbox (<code>flowbrain extractors approve --without-sandbox</code> acepta correrlo así).") + last
        : L("returned " + num(x.now) + " items and last time it was " + num(x.before) + ": the code changed and it may be outdated.", "devolvió " + num(x.now) + " datos y la vez anterior fueron " + num(x.before) + ": el código cambió y puede estar desactualizado.");
      return "<li>" + (BRAINS.length > 1 && BRAINS[x.c] ? esc(BRAINS[x.c].name) + " · " : "") + "<code>" + esc(x.n) + "</code> " + what + "</li>";
    }).join("") + "</ul></div>";
  }
  function paintNotice(text) { var e = elem("fd-notice"); if (e && e.outerHTML !== undefined) e.outerHTML = notice(text); }
  // The uncertain-fidelity section: no score, with the reason for each file. It respects brain, type, layer, feature and text.
  function uncertain() {
    var q = S.q.trim().toLowerCase();
    return INC.filter(function (x) {
      if (S.brain !== "" && String(x.c) !== S.brain) return false;
      if (S.language && x.l !== S.language) return false;
      if (S.layer && x.k !== S.layer) return false;
      if (S.feat === NONE ? x.f.length : S.feat && x.f.indexOf(S.feat) < 0) return false;
      return !q || x.to.toLowerCase().indexOf(q) >= 0;
    }).sort(function (a, b) { return b.m - a.m || (a.to < b.to ? -1 : 1); });
  }
  function listUncertain() {
    var xs = uncertain(), withCode = xs.filter(function (x) { return x.m === 1; }).length;
    var que = '<p class="notice">' + L("These files have no score: the index found no relationship to measure in them, so there is no telling how well it understood them. They count neither as 100 nor as 0 and are left out of the average. If one of them has code that should have been read, teach it with an extractor (<code>flowbrain coverage --guide</code>).",
      "Estos archivos no tienen puntaje: el índice no encontró en ellos ninguna relación para medir, así que no se puede decir cuánto los entendió. No cuentan como 100 ni como 0 y no entran al promedio. Si en alguno hay código que debería haberse leído, se enseña con un extractor (<code>flowbrain coverage --guide</code>).") + "</p>";
    if (!xs.length) {
      return que + '<p class="notice">' + L("No uncertain-fidelity file matches the filters. There are " + files(INC.length) + " in total.", "Ningún archivo de fidelidad incierta coincide con los filtros. Hay " + files(INC.length) + " en total.") + ' <button type="button" class="button" data-fl="fd" data-fl-clean="1">' + L("Clear filters", "Quitar filtros") + "</button></p>";
    }
    var visible = xs.slice(0, S.view);
    return que + '<div class="fd-head"><p class="subtitle">' + L(files(xs.length) + " of uncertain fidelity: " + num(withCode) + " with code but no relationships, " + num(xs.length - withCode) + " where the index saw nothing", files(xs.length) + " de fidelidad incierta: " + num(withCode) + " con código pero sin relaciones, " + num(xs.length - withCode) + " donde el índice no vio nada") + "</p></div>" +
      '<ul class="list fd-list">' + visible.map(function (x) {
        var p = parts(x), c = brainOf(x);
        return '<li class="fd-row"><span class="fd-p fd-inc" title="' + L("Uncertain fidelity", "Fidelidad incierta") + '">?</span>' +
          '<div class="fd-body"><div class="fd-path"><code>' + esc(p.path) + "</code>" + (p.repo ? " <small>" + esc(p.repo) + "</small>" : "") + "</div>" +
          '<div class="chips">' + chipConfidence(x) + (c && BRAINS.length > 1 ? '<span class="chip">' + esc(c) + "</span>" : "") + '<span class="chip">' + esc(x.l) + '</span><span class="layer layer-' + esc(x.k) + '">' + esc(layer(x.k)) + "</span>" +
          x.f.map(function (id) { return '<a class="chip" href="#/f/' + encodeURIComponent(id) + '">' + esc(nameFeat(id)) + "</a>"; }).join("") + "</div>" +
          '<p class="fd-note">' + BY_THAT(x.m) + "</p></div></li>";
      }).join("") + "</ul>" +
      (xs.length > visible.length ? '<p class="fd-more"><button type="button" class="button" data-action="more">' + L("Show " + Math.min(STEP, xs.length - visible.length) + " more", "Mostrar " + Math.min(STEP, xs.length - visible.length) + " más") + "</button> <small>" + L(num(visible.length) + " visible of " + num(xs.length), plural(visible.length, "visible", "visibles") + " de " + num(xs.length)) + "</small></p>" : "");
  }
  function list() {
    if (S.group === "uncertain") return listUncertain();
    var xs = filtered();
    if (!xs.length) return fl.empty(rows.length, [L("measured file", "archivo medido"), L("measured files", "archivos medidos")]);
    var visible = xs.slice(0, S.view);
    return barOfRequest(xs) + fl.result(xs.length, L(" · average ", " · promedio ") + average(xs), '<button type="button" class="button" data-action="order">' + (S.order === "asc" ? L("Lowest first", "De menor a mayor") : L("Highest first", "De mayor a menor")) + "</button>") +
      '<ul class="list fd-list">' + visible.map(row).join("") + "</ul>" +
      (xs.length > visible.length ? '<p class="fd-more"><button type="button" class="button" data-action="more">' + L("Show " + Math.min(STEP, xs.length - visible.length) + " more", "Mostrar " + Math.min(STEP, xs.length - visible.length) + " más") + "</button> <small>" + L(num(visible.length) + " visible of " + num(xs.length), plural(visible.length, "visible", "visibles") + " de " + num(xs.length)) + "</small></p>" : "");
  }

  // ---------- Page ----------
  var AS = function () {
    return '<p class="subtitle">' + L("How much of each file ended up linked in the graph, from 0 to 100. Only files with something to measure are measured: the rest go to Uncertain fidelity. In each row, the chain shows which link was understood, where it breaks and what does not apply; below it, what is missing and what to do.", "Cuánto de cada archivo quedó unido en el grafo, de 0 a 100. Solo se mide donde hay algo que medir: el resto queda en Fidelidad incierta. En cada fila, la cadena muestra qué eslabón se entendió, dónde se corta y qué no aplica; debajo, qué falta y qué hacer.") + "</p>" +
      '<p class="fd-legend"><span class="fd-state ok">' + L("Understood", "Entendido") + '</span><span class="fd-state no">' + L("Breaks here", "Ahí se corta") + '</span><span class="fd-state na">' + L("Does not apply", "No aplica") + "</span></p>";
  };
  function paintList() { elem("fd-list").innerHTML = list(); }
  var paintCharts = function () { fl.paintCharts(); };
  function paintAll() {
    if (!F) {
      root.innerHTML = "<h1>" + L("Fidelity", "Fidelidad") + '</h1><p class="notice">' + L("There is no code index, so there are no files to measure. Fidelity comes from what <code>flowbrain index</code> leaves in <code>_build/files</code> and <code>_build/extraction</code>: run <code>flowbrain index</code> on each repo and then <code>flowbrain compile</code>.", "No hay índice de código, así que no hay archivos para medir. La fidelidad sale de lo que deja <code>flowbrain index</code> en <code>_build/files</code> y <code>_build/extraction</code>: corré <code>flowbrain index</code> sobre cada repo y después <code>flowbrain compile</code>.") + "</p>";
      return;
    }
    if (!rows.length && !INC.length) {
      root.innerHTML = "<h1>" + L("Fidelity", "Fidelidad") + "</h1>" + noticeExtractors() + '<p class="notice">' + L("The index found no files to measure. Run <code>flowbrain index</code> on each repo and then <code>flowbrain compile</code>.", "El índice no encontró ningún archivo para medir. Corré <code>flowbrain index</code> sobre cada repo y después <code>flowbrain compile</code>.") + "</p>";
      return;
    }
    if (S.group === "uncertain" && !INC.length) S.group = "";
    var sin = INC.length && S.group !== "uncertain" ? '<p class="notice">' + L(plural(INC.length, "file has uncertain fidelity", "files have uncertain fidelity") + ": there is no relationship to measure in them, so they have no score and are left out of the average.", plural(INC.length, "archivo tiene fidelidad incierta", "archivos tienen fidelidad incierta") + ": no hay en ellos ninguna relación para medir, así que no llevan puntaje ni entran al promedio.") + ' <button type="button" class="button" data-fl="fd" data-group="uncertain">' + L("See them", "Verlos") + "</button></p>" : "";
    root.innerHTML = "<h1>" + L("Fidelity", "Fidelidad") + "</h1>" + AS() + noticeExtractors() + notice(null) + tools() + '<div id="fd-list">' + list() + "</div>" + sin;
  }
  function refresh(all) { S.view = STEP; save(); if (all) paintAll(); else { paintCharts(); paintList(); } }

  root.addEventListener("click", function (ev) {
    if (fl.handle(ev, "click")) return;
    var b = ev.target.closest ? ev.target.closest("button") : null;
    if (!b) return;
    var action = b.getAttribute("data-action"), x = b.getAttribute("data-a") ? byFile(b.getAttribute("data-a")) : open ? byFile(open.to) : null;
    if (action === "clean") { fl.clean(); return; }
    if (action === "request") { PD.add("fidelity", b.getAttribute("data-k")); return; }
    if (action === "resolve") { resolveIt(x.to, b.getAttribute("data-what")); return; }
    if (action === "reload") { save(); location.reload(); return; }
    if (action === "apply") { apply(b.getAttribute("data-brain")); return; }
    if (action === "declare-http") { var lh = Number(b.getAttribute("data-line")); send(x, { type: "http", line: lh, method: b.getAttribute("data-method"), path: value("fd-h-r-" + lh) }); return; }
    if (action === "declare-call") { var ll = Number(b.getAttribute("data-line")); send(x, { type: "call", line: ll, toward: b.getAttribute("data-toward") || value("fd-l-" + ll) }); return; }
    if (action === "order") { S.order = S.order === "asc" ? "desc" : "asc"; refresh(false); return; }
    if (action === "more") { S.view += STEP; paintList(); return; }
  });
  root.addEventListener("change", function (ev) {
    var id = ev.target.id || "";
    if (fl.handle(ev, "change")) return;
    if (id.indexOf("fd-pl-s-") === 0) { PL.signals[id.slice(8)] = !!ev.target.checked; paintList(); }
  });
  root.addEventListener("input", function (ev) { fl.handle(ev, "input"); });

  // On load, with everything defined: what has already reached 100 (or no longer has the requested gaps) leaves the request; what remains is brought up to date.
  if (F) PD.prune("fidelity", function (it) {
    var x = byFile(it.k);
    if (!x || !it.data || !Array.isArray(it.data.t)) return null;
    var sigs = it.data.t.map(function (t) { return t[0]; }), y = entryOf(x, sigs);
    return y.data.t.length ? y : null;
  });
  window.fidelityBrain = { show: paintAll };
})();
`;
