/**
 * "Specifications" (`#/specs[/<feat>[?rule=<id>]]`): the use cases of each product feature, and whether they are
 * met (code and test) in each brain. The same feature in several brains (`web/feat-mvp`,
 * `newapi/feat-mvp`) is a single one, and the same case (by its `id`) too: it is seen end to end, with one row per
 * brain. It comes from `cases`, `specs` and `tests` of each card, with no data of its own. The agent deduces them (guide
 * `/flowbrain-specs`); a person marks what is wrong ("This is wrong") and the agent fixes it: the button appears if
 * the page is served by `flowbrain viewer --serve`. What is missing is always said: the rule that is in no case, the
 * feature with none, the case with no test. Plain JavaScript inside `String.raw`: no backticks or `${`.
 */
export const SPECS_JS = String.raw`
(function () {
  "use strict";
  var V = window.viewerBrain, D = V.D, byId = V.byId, esc = V.esc;
  var root = document.getElementById("specs");
  var BRAINS = D.brains || [];
  var CARDS = D.features || [];
  var ED = window.FLOWBRAIN_EDITING || null;
  // The agent request is the viewer's single component (viewer-request): the list, the panel, the run and the agent's
  // state. With the viewer served and an agent installed, requests are sent in a batch; otherwise the .md is downloaded.
  var PD = window.requestBrain;
  // JOBS: what the agent is running (brought by the component for the whole viewer).
  var JOBS = [];
  // Language (dec. 214): L(English, Spanish) when painting; without window.brainI18n (the tests), English.
  var L = function (en, es) { return window.brainI18n && window.brainI18n.lang === "es" ? es : en; };
  var num = function (n) { return Number(n).toLocaleString(window.brainI18n && window.brainI18n.lang === "es" ? "es" : "en"); };
  // The text tables are getters: they are read when painting, in the language of that moment.
  var TYPE = { get business() { return L("Business", "Negocio"); }, get product() { return L("Product", "Producto"); } };
  var THAT_IS = { get business() { return L("Business rule: holds even if the screen changes", "Regla del negocio: vale aunque cambie la pantalla"); }, get product() { return L("How the product behaves for whoever uses it", "Cómo se comporta el producto para quien lo usa"); } };
  // State of a case: the worst of its brains. Order: what lacks the most, first.
  var STATUS = {
    no_code: { get txt() { return L("No code", "Sin código"); }, cls: "no", get what() { return L("Some rule doesn't say which file fulfills it.", "Alguna regla no dice qué archivo la cumple."); } },
    untested: { get txt() { return L("Untested", "Sin test"); }, cls: "missing", get what() { return L("Some rule has no test that verifies it: if it breaks, nothing warns you.", "Alguna regla no tiene un test que la verifique: si se rompe, nada avisa."); } },
    no_rules: { get txt() { return L("No rules", "Sin reglas"); }, cls: "na", get what() { return L("The use case has no written rule.", "El caso no tiene ninguna regla escrita."); } },
    weak: { get txt() { return L("The test doesn't notice", "El test no avisa"); }, cls: "no", get what() { return L("With some rule broken in the code, its tests still pass.", "Con alguna regla rota en el código, sus tests siguen pasando."); } },
    met: { get txt() { return L("Fulfilled", "Cumplido"); }, cls: "ok", get what() { return L("Every rule has the code that fulfills it and a test that verifies it.", "Cada regla tiene el código que la cumple y un test que la verifica."); } }
  };
  var WEIGHT = { no_code: 0, weak: 1, untested: 2, no_rules: 3, met: 4 };
  // The filter and statistics are the shared component (viewer-filters); it is built further down, with the cases.
  var S = null, fl = null;
  // The chosen brains are a lasting preference (localStorage); the rest of the view, only the tab.
  var KEY_BRAINS = "flowbrain.specs.brains";
  var SEL = [];
  var save = function () {
    if (fl) fl.save();
    try { if (typeof localStorage !== "undefined") localStorage.setItem(KEY_BRAINS, JSON.stringify(SEL)); } catch (e) { /* sin almacenamiento */ }
  };
  // MSG: { k: the case's key, text, error }. EDIT: key of the case being marked.
  var MSG = null, EDITS = null, DRAFT = "", busy = false, FOCUS = null;
  // MANUAL: key of the rule ("<card>|<rule>") with the "Needs no test" form open; its reason, in REASON.
  var MANUAL = null, REASON = "";
  // NOTED: key of the rule whose "what's wrong" is being written; its text, in NOTE.
  var NOTED = null, NOTE = "";
  // "This use case needs no test" goes to several rules at once: the key of its button ("case|…") → those rules.
  var MANY = {};
  // Another screen that shows these rules (the tests of a change) repaints when something is said here.
  var TOLD = [];
  var tell = function (what) { TOLD.forEach(function (f) { f(what); }); };

  // The tests of the rules run from here. RUN: the last run (or the one going on); ASK: what would run, waiting for a yes.
  var RUN = null, ASK = null, RUNERR = "", POLL = null, ASKING = false, AGAIN = null, TOPROVE = false;
  var runKey = function (f, e) { return brainOf(f.id) + "/" + local(f.id, f.id) + "|" + e.id; };
  var resultsOf = function (f, e) { return (RUN && RUN.rules && RUN.rules[runKey(f, e)]) || []; };
  var resultOf = function (f, e, t) { var ref = local(t.file, f.id), c = t.case || null; return resultsOf(f, e).filter(function (r) { return r.file === ref && r.case === c; })[0] || null; };
  var fails = function (f, e) { return e.tests.some(function (t) { var r = resultOf(f, e, t); return !!r && r.result === "failed"; }); };
  var failsItem = function (it) { return it.C ? it.C.legs.some(function (p) { return p.rules.some(function (e) { return fails(p.f, e); }); }) : fails(it.x.f, it.x.e); };
  var running = function () { return !!RUN && RUN.state.status === "running"; };

  // Whether the tests of a rule notice when it is broken (checked in a copy of the code, RUN.proof).
  var PF = function () { return (RUN && RUN.proof) || { status: "never", done: 0, total: 0, rules: {} }; };
  var proving = function () { return PF().status === "running"; };
  var proofsOf = function (f, e) {
    var rs = PF().rules[runKey(f, e)] || [];
    return (e.breaks || []).map(function (b) { var file = local(b.file, f.id); return { b: b, r: rs.filter(function (r) { return r.file === file && r.find === b.find && r.replace === b.replace; })[0] || null }; });
  };
  // "": it has no test. The worst first: one break that nobody notices is enough.
  function proofState(f, e) {
    if (!e.tests.length) return "";
    var xs = proofsOf(f, e), is = function (v) { return xs.some(function (x) { return x.r && !x.r.old && x.r.verdict === v; }); };
    if (!xs.length) return "unwritten";
    if (is("missed")) return "missed";
    if (is("not_reached")) return "not_reached";
    if (xs.some(function (x) { return !x.r || x.r.old; })) return "pending";
    return is("unknown") || !is("caught") ? "unknown" : "caught";
  }
  var deaf = function (f, e) { var s = proofState(f, e); return s === "missed" || s === "not_reached"; };
  var deafItem = function (it) { return it.C ? it.C.legs.some(function (p) { return p.rules.some(function (e) { return deaf(p.f, e); }); }) : deaf(it.x.f, it.x.e); };

  // The rules whose code changed since someone last looked at them (dec. 437), by the key of the rule: the files that changed.
  var REVIEW = {};
  var toLook = function (f, e) { return REVIEW[runKey(f, e)] || null; };
  var lookItem = function (it) { return it.C ? it.C.legs.some(function (p) { return p.rules.some(function (e) { return toLook(p.f, e); }); }) : !!toLook(it.x.f, it.x.e); };
  var plural = function (n, one, several) { return num(n) + " " + (n === 1 ? one : several); };
  // The plural in both languages: pl(n, "rule", "rules", "regla", "reglas").
  var pl = function (n, inOne, inSeveral, isOne, isSeveral) { return L(plural(n, inOne, inSeveral), plural(n, isOne, isSeveral)); };
  var elem = function (id) { return document.getElementById(id); };
  var name = function (id) { return byId[id] ? byId[id].n : id; };
  var indexBrain = function (id) { return byId[id] && byId[id].c !== undefined ? byId[id].c : -1; };
  var brainOf = function (id) { var i = indexBrain(id); return i >= 0 && BRAINS[i] ? BRAINS[i].name : ""; };
  // "brain/feat-x" or "brain/repo-x:path" → without the viewer's prefix.
  var local = function (id, f) { var c = brainOf(f); return c && id.indexOf(c + "/") === 0 ? id.slice(c.length + 1) : id; };
  var path = function (ref, f) { var a = local(ref, f), i = a.indexOf(":"); return i < 0 ? a : a.slice(i + 1); };
  var short = function (ref, f) { var r = path(ref, f).replace(/#L\d+$/, ""); return r.slice(r.lastIndexOf("/") + 1); };
  var specs = function (f) { return f.specs || []; };
  var totalCases = function (f) { var n = 0; (f.tests || []).forEach(function (t) { n += t.cases.length; }); return n; };
  // Without a test and without a person having decided to test it by hand.
  var unverified = function (e) { return !e.tests.length && !e.manual; };
  var key = function (f, e) { return f.id + "|" + e.id; };
  var statusOfRules = function (es, f) {
    if (!es.length) return "no_rules";
    if (es.some(function (e) { return !e.files.length; })) return "no_code";
    if (es.some(function (e) { return deaf(f, e); })) return "weak";
    if (es.some(unverified)) return "untested";
    return "met";
  };

  // ---------- Cerebros elegidos ----------
  // Only those with features; empty SEL = all. They are saved by name: the registry's order can change.
  var WITH_CARDS = [];
  CARDS.forEach(function (f) { var c = brainOf(f.id); if (c && WITH_CARDS.indexOf(c) < 0) WITH_CARDS.push(c); });
  try {
    var saved = typeof localStorage !== "undefined" ? JSON.parse(localStorage.getItem(KEY_BRAINS) || "[]") : [];
    if (Array.isArray(saved)) SEL = saved.filter(function (c) { return WITH_CARDS.indexOf(c) >= 0; });
  } catch (e) { /* sin almacenamiento */ }
  if (SEL.length >= WITH_CARDS.length) SEL = [];
  // HOST: where another screen shows this same view, of one feature or one use case (AT: { id, k }). There every brain counts.
  var HOST = null, AT = null;
  var chosen = function (c) { return !!HOST || !SEL.length || SEL.indexOf(c) >= 0; };

  // ---------- Model: the product's features (joined across brains) and their use cases ----------
  // P = { id, nombre, resumen, fichas, cerebros, cases: [C], sueltas: [{ f, e }] }
  // C = { k, id, name, who, all: [leg], legs: [leg of the chosen brains], hidden, problems: [{ brain, text }], state }
  // leg = { f, brain, rules, state }. The case's state comes only from the chosen brains.
  function build() {
    var byLocal = {}, order = [];
    CARDS.forEach(function (f) {
      var k = local(f.id, f.id);
      if (!byLocal[k]) { byLocal[k] = { id: k, name: name(f.id), summary: byId[f.id] && byId[f.id].r || "", cards: [], brains: [], cases: [], loose: [] }; order.push(k); }
      byLocal[k].cards.push(f);
      var c = brainOf(f.id); if (c && byLocal[k].brains.indexOf(c) < 0) byLocal[k].brains.push(c);
    });
    return order.map(function (k) {
      var P = byLocal[k], cases = {}, orderCases = [];
      P.cards.forEach(function (f) {
        var byIdSpec = {}, used = {};
        specs(f).forEach(function (e) { byIdSpec[e.id] = e; });
        (f.cases || []).forEach(function (c) {
          if (!cases[c.id]) { cases[c.id] = { k: P.id + "|" + c.id, id: c.id, name: c.name, who: c.who || "", allItem: [], legs: [], hidden: 0, problems: [] }; orderCases.push(c.id); }
          var C = cases[c.id], rules = c.specs.map(function (id) { return byIdSpec[id]; }).filter(Boolean);
          rules.forEach(function (e) { used[e.id] = true; });
          if (!C.who && c.who) C.who = c.who;
          C.allItem.push({ f: f, brain: brainOf(f.id), rules: rules, status: statusOfRules(rules, f) });
          if (c.problem) C.problems.push({ brain: brainOf(f.id), text: c.problem });
        });
        specs(f).forEach(function (e) { if (!used[e.id]) P.loose.push({ f: f, e: e }); });
      });
      P.cases = orderCases.map(function (id) { return cases[id]; });
      return P;
    });
  }
  function choose(product) {
    product.forEach(function (P) {
      P.cases.forEach(function (C) {
        C.legs = C.allItem.filter(function (p) { return chosen(p.brain); });
        C.hidden = C.allItem.length - C.legs.length;
        // A person read it and said it is right: every one of its rules is confirmed, and nothing is marked as wrong.
        C.reviewed = !C.problems.length && C.legs.some(function (p) { return p.rules.length; }) && C.legs.every(function (p) { return p.rules.every(function (e) { return e.status === "confirmed"; }); });
        C.status = C.legs.reduce(function (a, p) { return WEIGHT[p.status] < WEIGHT[a] ? p.status : a; }, "met");
        if (C.legs.every(function (p) { return !p.rules.length; })) C.status = "no_rules";
      });
    });
    return product;
  }
  var PRODUCT = choose(build());

  var inBrain = function (brains) { return brains.some(chosen); };
  var brainsOfCase = function (C) { return C.legs.map(function (p) { return p.brain; }); };
  // Marked as wrong: the case itself or one of its rules.
  var isWrong = function (C) { return C.problems.length > 0 || C.legs.some(function (p) { return p.rules.some(function (e) { return e.problem; }); }); };
  var inGroup = function (C, g) { return g === "sintest" ? C.status === "untested" || C.status === "no_code" || C.legs.some(function (p) { return p.rules.some(unverified); }) : g === "problem" ? isWrong(C) : g === "met" ? C.status === "met" : true; };
  var looseInGroup = function (x, g) { return g === "sintest" ? unverified(x.e) || !x.e.files.length : g === "met" ? !unverified(x.e) && x.e.files.length > 0 : g === "problem" ? false : true; };
  var textOfRule = function (x) { return x.e.text + " " + x.e.files.join(" ") + " " + x.e.tests.map(function (t) { return t.file + " " + (t.case || ""); }).join(" "); };
  var withSpecs = function (P) { return P.cards.some(function (f) { return specs(f).length; }); };
  var visible = function () { return PRODUCT.filter(function (P) { return inBrain(P.brains); }); };
  var allCases = function () { var out = []; visible().forEach(function (P) { P.cases.forEach(function (C) { if (C.legs.length) out.push([P, C]); }); }); return out; };
  var allLoose = function () { var out = []; visible().forEach(function (P) { P.loose.forEach(function (x) { if (inBrain([brainOf(x.f.id)])) out.push([P, x]); }); }); return out; };

  // ---------- Filter and statistics ----------
  // Each item is a use case ({ P, C }) or a rule that is not yet in any ({ P, x }), of the chosen brains.
  var ITEMS = null;
  function items() {
    if (ITEMS) return ITEMS;
    ITEMS = [];
    visible().forEach(function (P) {
      P.cases.forEach(function (C) { if (C.legs.length) ITEMS.push({ P: P, C: C }); });
      P.loose.forEach(function (x) { if (chosen(brainOf(x.f.id))) ITEMS.push({ P: P, x: x }); });
    });
    return ITEMS;
  }
  var STATUSES = function () { return [["met", L("Fulfilled: code and test", "Cumplido: código y test"), "var(--good)"], ["untested", L("Untested", "Sin test"), "var(--attention)"], ["weak", L("The test doesn't notice", "El test no avisa"), "var(--bad)"], ["no_code", L("No code", "Sin código"), "var(--bad)"], ["no_rules", L("No rules", "Sin reglas"), "var(--attention)"]]; };
  var ofStatus = function (v, i) { var es = STATUSES(); for (var j = 0; j < es.length; j++) if (es[j][0] === v) return es[j][i]; return i === 1 ? v : ""; };
  var statusOf = function (it) { return it.C ? it.C.status : !it.x.e.files.length ? "no_code" : deaf(it.x.f, it.x.e) ? "weak" : unverified(it.x.e) ? "untested" : "met"; };
  var rulesOf = function (it) { var out = []; if (it.C) it.C.legs.forEach(function (p) { out = out.concat(p.rules); }); else out.push(it.x.e); return out; };
  var nameP = function (id) { for (var i = 0; i < PRODUCT.length; i++) if (PRODUCT[i].id === id) return PRODUCT[i].name; return id; };
  var textOf = function (it) {
    return it.P.name + " " + it.P.id + " " + (it.C ? it.C.name + " " + it.C.who + " " + it.C.legs.map(function (p) { return p.brain + " " + p.rules.map(function (e) { return textOfRule({ e: e }); }).join(" "); }).join(" ") : textOfRule(it.x));
  };
  // The filter's texts are getters (and the unit, an array with getters): the filter reads them when painting, in the language of that moment.
  var UNIT = [];
  Object.defineProperty(UNIT, 0, { get: function () { return L("use case", "caso de uso"); } });
  Object.defineProperty(UNIT, 1, { get: function () { return L("use cases", "casos de uso"); } });
  fl = window.filtersBrain.create({
    pre: "sp", key: "flowbrain.specs.v2", unit: UNIT, get all() { return L("all use cases", "todos los casos de uso"); },
    items: items,
    status: { open: {} },
    countItem: function (xs) {
      var nc = 0; xs.forEach(function (it) { if (it.C) nc++; });
      var ns = xs.length - nc;
      return [nc || !ns ? pl(nc, "use case", "use cases", "caso de uso", "casos de uso") : "", ns ? pl(ns, "rule without a use case", "rules without a use case", "regla sin caso", "reglas sin caso") : ""].filter(Boolean).join(L(" and ", " y "));
    },
    groups: [
      { id: "", get label() { return L("All", "Todos"); } },
      { id: "sintest", get label() { return L("Untested", "Sin test"); }, get word() { return L("untested", "sin test"); }, es: function (it) { return it.C ? inGroup(it.C, "sintest") : looseInGroup(it.x, "sintest"); } },
      { id: "failing", get label() { return L("Failing", "Fallan"); }, get word() { return L("with a failing test", "con un test que falla"); }, es: failsItem },
      { id: "deaf", get label() { return L("The test doesn't notice", "El test no avisa"); }, get word() { return L("with a test that doesn't notice", "con un test que no avisa"); }, es: deafItem },
      { id: "changed", get label() { return L("Their code changed", "Cambió su código"); }, get word() { return L("whose code changed", "con código que cambió"); }, es: lookItem },
      { id: "problem", get label() { return L("Marked as wrong", "Marcados como mal"); }, get word() { return L("marked as wrong", "marcados como mal"); }, es: function (it) { return !!it.C && it.C.problems.length > 0; } },
      { id: "met", get label() { return L("Fulfilled", "Cumplidos"); }, get word() { return L("fulfilled", "cumplidos"); }, es: function (it) { return statusOf(it) === "met"; } }
    ],
    find: { get ph() { return L("Search a use case, a rule, a feature, a file or a test…", "Buscar un caso de uso, una regla, una funcionalidad, un archivo o un test…"); }, text: textOf },
    fields: [
      { id: "status", get label() { return L("Status", "Estado"); }, get own() { return L("the chosen status", "el estado elegido"); }, of: statusOf,
        labelOf: function (v) { return ofStatus(v, 1); }, color: function (v) { return ofStatus(v, 2); },
        word: function (v) { return L("status ", "estado ") + ofStatus(v, 1).toLowerCase(); },
        values: function () { var xs = items(); return STATUSES().map(function (e) { return [e[0], e[1], xs.filter(function (it) { return statusOf(it) === e[0]; }).length]; }); } },
      { id: "brain", get label() { return L("Brain", "Cerebro"); }, get own() { return L("the chosen brain", "el cerebro elegido"); }, only: function () { return WITH_CARDS.filter(chosen).length > 1; },
        of: function (it) { return it.C ? brainsOfCase(it.C) : brainOf(it.x.f.id); }, word: function (v) { return L("brain ", "cerebro ") + v; } },
      { id: "feat", get label() { return L("Feature", "Funcionalidad"); }, get all() { return L("All", "Todas"); }, get own() { return L("the chosen feature", "la funcionalidad elegida"); }, of: function (it) { return it.P.id; }, labelOf: nameP,
        word: function (v) { return L("feature ", "funcionalidad ") + nameP(v); } },
      { id: "type", get label() { return L("Rule type", "Tipo de regla"); }, of: function (it) { var t = {}; rulesOf(it).forEach(function (e) { t[e.type] = true; }); return Object.keys(t); },
        labelOf: function (v) { return v === "business" ? L("Business", "De negocio") : v === "product" ? L("Product", "De producto") : v; },
        word: function (v) { return v === "business" ? L("with business rules", "con reglas de negocio") : L("with product rules", "con reglas de producto"); } },
      { id: "who", get label() { return L("Who does it", "Quién lo hace"); }, of: function (it) { return it.C ? it.C.who : ""; }, word: function (v) { return L("done by ", "lo hace ") + v; } },
      { id: "what", get label() { return L("What", "Qué"); }, only: function () { return items().some(function (it) { return !it.C; }); }, of: function (it) { return it.C ? "case" : "loose"; },
        labelOf: function (v) { return v === "case" ? L("Use cases", "Casos de uso") : L("Rules without a use case", "Reglas sin caso de uso"); }, word: function (v) { return v === "case" ? L("only use cases", "solo casos de uso") : L("only rules without a use case", "solo reglas sin caso"); } }
    ],
    panels: [
      { get title() { return L("By status", "Por estado"); }, field: "status", order: "fixed" },
      { get title() { return L("By brain", "Por cerebro"); }, field: "brain" },
      { get title() { return L("By feature", "Por funcionalidad"); }, field: "feat", max: 8 }
    ],
    figures: function () {
      var cs = allCases().map(function (x) { return x[1]; }), loose = allLoose().length;
      var met = cs.filter(function (C) { return C.status === "met"; }).length, noTest = cs.filter(function (C) { return inGroup(C, "sintest"); }).length, wrong = cs.filter(isWrong).length;
      var emptyItem = visible().filter(function (P) { return !withSpecs(P); }).length;
      var out = [[cs.length, L("use cases", "casos de uso")], [met, L("fulfilled: code and test", "cumplidos: código y test"), met ? "var(--good)" : "", "met"], [noTest, L("without a test that verifies them", "sin test que los verifique"), noTest ? "var(--attention)" : "", "sintest"], [wrong, L("marked as wrong", "marcados como mal"), wrong ? "var(--bad)" : "", "problem"]];
      var failing = items().filter(failsItem).length;
      if (failing) out.push([failing, L("with a failing test", "con un test que falla"), "var(--bad)", "failing"]);
      var deafs = items().filter(deafItem).length;
      if (deafs) out.push([deafs, L("with a test that doesn't notice", "con un test que no avisa"), "var(--bad)", "deaf"]);
      var looks = items().filter(lookItem).length;
      if (looks) out.push([looks, L("to look at: their code changed", "para revisar: cambió su código"), "var(--attention)", "changed"]);
      if (loose) out.push([loose, L("rules without a use case", "reglas sin caso de uso"), "var(--attention)"]);
      if (emptyItem) out.push([emptyItem, L("features with nothing written", "funcionalidades sin nada escrito"), "var(--attention)"]);
      return out;
    },
    onChange: function (all) { refresh(all); }
  });
  S = fl.S();
  var filtersActive = fl.active;

  // ---------- Requests for the agent: the "Request" buttons ----------
  // Each button adds items to the single request list (viewer-request, dec. 229); nothing is sent until "Request all".
  // Its key starts with the type ("test|…", "group|…", "write|…", "fix|…"). REQUESTS: what each painted button
  // adds, { type, xs (the screen's), entries (the request's items, built the first time they are needed) }.
  var REQUESTS = {};
  function buttonRequest(k, type, xs, label) {
    REQUESTS[k] = { type: type, xs: xs, inputs: null };
    return PD.button({ type: type, k: k, et: label });
  }
  // "write|<id>" is also requested from the feature's card (viewer-product): same key, same items,
  // even if this screen has not yet painted its button.
  var ofOtherScreen = function (k) {
    var m = /^write\|(.+)$/.exec(k), P = null;
    if (m) PRODUCT.forEach(function (x) { if (x.id === m[1] && !withSpecs(x)) P = x; });
    if (P) return (REQUESTS[k] = { type: "write", xs: [P], inputs: null });
    // "link|<card>" from the Tests tab of a feature.
    var u = /^link\|(.+)$/.exec(k), lf = u ? linkable(true).filter(function (f) { return f.id === u[1]; })[0] : null;
    if (lf) return (REQUESTS[k] = { type: "link", xs: [lf], inputs: null });
    // "fix|case|<feature>|<case>" from the Changes screen: what is marked as wrong now, so it is not kept.
    var x = /^fix\|case\|(.+)$/.exec(k), pc = x ? findCase(x[1]) : null;
    if (pc) return pc[1].problems.length ? { type: "fix", xs: [pc], inputs: null } : null;
    var y = /^fix\|rule\|(.+)$/.exec(k), pr = y ? findRule(y[1]) : null;
    if (pr) return pr[0].problem ? { type: "fix", xs: [{ p: pr[0].problem, e: pr[0], f: pr[1] }], inputs: null } : null;
    // "test|<card>|<rule>" from the Changes screen: the same rule, the same item as the button of this screen.
    var t = /^test\|(.+)$/.exec(k), ef = t ? findRule(t[1]) : null;
    return ef ? (REQUESTS[k] = { type: "test", xs: [[ef[0], ef[1]]], inputs: null }) : null;
  };
  // The cards with something outside the use cases, of the features that already have some to join it to.
  function linkable(all) {
    var out = [];
    PRODUCT.forEach(function (P) { if (P.cases.length) P.cards.forEach(function (f) { if (f.loose && f.loose.tests.length + f.loose.entries.length && (all || chosen(brainOf(f.id)))) out.push(f); }); });
    return out;
  }
  var ofButton = function (k) {
    var p = REQUESTS[k] || ofOtherScreen(k);
    if (!p) return [];
    if (!p.inputs) p.inputs = ENTRIES[p.type](p.xs);
    return p.inputs;
  };
  // The requests are instructions for the model: in English only (dec. 214).
  var GUIDE = "following the flowbrain specs --guide guide (in Claude Code: /flowbrain-specs)";
  // English plural with the number not formatted by language: the text for the model does not change with the switch.
  var plIn = function (n, one, several) { return n + " " + (n === 1 ? one : several); };
  function caseOfRule(f, e) { var out = null; (f.cases || []).forEach(function (c) { if (c.specs.indexOf(e.id) >= 0) out = c; }); return out; }
  // An item to group, write or fix: { type, k, brain, repo: null, data }. data carries the feature (local id),
  // the case or the rule (fix), what the card shows and the line the agent reads (in English).
  var item = function (type, k, x) { x.k = k; return { type: type, k: k, brain: x.brain, repo: null, data: x }; };
  var ENTRIES = {
    // [[e, f]]: rules without a test.
    test: function (xs) { return xs.map(function (it) { return entryOf(it[0], it[1]); }); },
    // [P]: for each feature, one item per chosen brain with rules without a case.
    group: function (Ps) {
      var out = [];
      Ps.forEach(function (P) {
        P.cards.forEach(function (f) {
          var c = brainOf(f.id), n = 0;
          if (!chosen(c)) return;
          P.loose.forEach(function (x) { if (x.f === f) n++; });
          if (n) out.push(item("group", f.id, { brain: c, feature: local(f.id, f.id), name: P.name, n: n, line: "- " + P.id + " (" + P.name + "), brain " + c + ": " + plIn(n, "specification", "specifications") + " without a use case." }));
        });
      });
      return out;
    },
    // [card]: what the feature does and no use case names, to join it to one that exists. Never to write new ones.
    link: function (fs) {
      return fs.map(function (f) {
        var c = brainOf(f.id), n = f.loose.tests.length, m = f.loose.entries.length, fid = local(f.id, f.id);
        return item("link", f.id, { brain: c, feature: fid, name: name(f.id), n: n, m: m,
          line: "- " + fid + " (" + name(f.id) + "), brain " + c + ": " + [n ? plIn(n, "test that verifies no rule", "tests that verify no rule") : "", m ? plIn(m, "endpoint or screen no rule reaches", "endpoints and screens no rule reaches") : ""].filter(Boolean).join(", ") + "." });
      });
    },
    // [P]: for each feature with nothing written, one item per chosen brain, with how many test cases it has.
    write: function (Ps) {
      var out = [];
      Ps.forEach(function (P) {
        P.cards.filter(function (f) { return chosen(brainOf(f.id)); }).forEach(function (f) {
          var n = totalCases(f), c = brainOf(f.id);
          out.push(item("write", f.id, { brain: c, feature: local(f.id, f.id), name: P.name, n: n, line: "- " + P.id + " (" + P.name + "), brain " + c + ": " + (n ? plIn(n, "test case", "test cases") : "no tests: derive them from the code") + "." }));
        });
      });
      return out;
    },
    // [[e, f]]: rules whose code changed.
    review: function (xs) {
      return xs.map(function (x) {
        var e = x[0], f = x[1], bn = brainOf(f.id), ft = local(f.id, f.id), files = (toLook(f, e) || []).map(function (y) { return y.ref + (y.gone ? " (that file is gone)" : ""); });
        return item("review", f.id + "|rule|" + e.id, { brain: bn, feature: ft, name: name(f.id), rule: e.id, text: e.text, files: files,
          line: "- " + ft + " (" + name(f.id) + "), brain " + bn + ", rule " + e.id + " (status " + e.status + "): «" + e.text + "». Its code changed in: " + files.join(", ") });
      });
    },
    // [[P, C]] (cases marked as wrong: one item per brain with the mark) or findings with "the rule is wrong".
    fix: function (xs) {
      var out = [];
      xs.forEach(function (x) {
        if (x.p) {
          var bn = brainOf(x.f.id), ft = local(x.f.id, x.f.id);
          out.push(item("fix", x.f.id + "|rule|" + x.e.id, { brain: bn, feature: ft, name: name(x.f.id), rule: x.e.id, text: x.e.text, problem: x.p,
            line: "- " + ft + " (" + name(x.f.id) + "), brain " + bn + ", rule " + x.e.id + ": «" + x.e.text + "». A person says: " + x.p + " (delete its problem field when it is fixed)" }));
          return;
        }
        if (x.h) {
          var c = brainOf(x.f.id), fl = local(x.f.id, x.f.id);
          out.push(item("fix", x.f.id + "|rule|" + x.e.id, { brain: c, feature: fl, name: name(x.f.id), rule: x.e.id, text: x.e.text, today: x.h.today || x.h.change || "",
            line: "- " + fl + " (" + name(x.f.id) + "), brain " + c + ", rule " + x.e.id + ": «" + x.e.text + "». The code today: " + (x.h.today || x.h.change) }));
          return;
        }
        var P = x[0], C = x[1];
        C.problems.forEach(function (pr) {
          var p = null; C.allItem.forEach(function (q) { if (q.brain === pr.brain) p = q; });
          if (!p) return;
          out.push(item("fix", p.f.id + "|case|" + C.id, { brain: pr.brain, feature: local(p.f.id, p.f.id), name: P.name, case: C.id, caseName: C.name, problem: pr.text,
            line: "- " + P.id + " / " + C.id + " (" + C.name + "), brain " + pr.brain + ": " + pr.text }));
        });
      });
      return out;
    }
  };
  // In a run, each item is recognized by brain, feature and, in fix, the case or the rule.
  var keyOfPage = function (x) { return x.brain + "|" + x.feature + (x.case ? "|case|" + x.case : x.rule ? "|rule|" + x.rule : ""); };
  // The .md to group, write or fix: what is handed to any agent with access to the repos (in English).
  var HEAD = {
    group: function () { return "Group into use cases the specifications that are not in any use case yet, " + GUIDE + ". The same use case in another brain keeps the same id. Don't change the text of the specifications."; },
    link: function (n) { return "Link what " + (n === 1 ? "this FlowBrain feature already does" : "these " + n + " FlowBrain features already do") + " and no use case names (casesWithoutSpec and entriesWithoutSpec of flowbrain specs <feature> --brain <brain>), " + GUIDE + ", section \"Link what already exists\". Never create a use case: tell me what fits in none of the existing ones, and I decide."; },
    write: function (n) { return "Write the use cases and specifications of " + (n === 1 ? "this FlowBrain feature" : "these " + n + " FlowBrain features") + " " + GUIDE + "."; },
    fix: function () { return "Fix these FlowBrain use cases that I marked as wrong, " + GUIDE + ". After fixing each one, delete its problema field from the page."; },
    review: function () { return "The code that fulfills these FlowBrain rules changed after they were written. Read it as it is today and decide one by one, " + GUIDE + ". If the rule still holds, leave its text and correct the lines of its files if they moved. If the product now decides something else, rewrite it, or delete it if nothing of it is left. If the code looks like a mistake, don't adapt the rule to it: tell me. Never change a rule with status confirmed: tell me."; },
    rules: function () { return "Fix the text of these FlowBrain rules: the agent that tried to test them found that the code does something else, and a person decided the rule is wrong, not the code. Do it " + GUIDE + ". Fix the text of each rule (or delete it, if it no longer holds) according to what the code does today and delete its finding (hallazgo). Don't change the product code."; }
  };
  function mdOfPages(type, its) {
    var xs = its.map(function (it) { return it.data; }), out = [];
    var block = function (head, ys) { if (ys.length) out.push(head, ""); ys.forEach(function (y) { out.push(y.line); }); if (ys.length) out.push(""); };
    if (type === "fix") {
      block(HEAD.fix(), xs.filter(function (x) { return !x.rule; }));
      block(HEAD.rules(), xs.filter(function (x) { return x.rule; }));
    } else {
      var feats = {}; xs.forEach(function (x) { feats[x.feature] = true; });
      block(HEAD[type](Object.keys(feats).length), xs);
    }
    out.push("When done, compile each brain and check with flowbrain specs <feature> --brain <brain> that no broken references remain.", "");
    return out.join("\n");
  }

  // ---------- What a person says about a rule ----------
  // Right (it is approved), wrong (with what should change) or that it needs no test. at: the screen that paints it, for
  // the ids of its fields.
  var rb = function (action, k, text, cls) { return '<button type="button" class="' + (cls || "button") + '" data-action="' + action + '" data-k="' + esc(k) + '"' + (busy ? " disabled" : "") + ">" + text + "</button>"; };
  function manualForm(k, at) {
    return '<div class="sp-form"><label for="' + at + '-reason">' + L("Why it doesn't need an automated test", "Por qué no necesita un test automático") + '</label><input id="' + at + '-reason" type="text" maxlength="300" placeholder="' + L("Tested by hand on the phone before each release", "Se prueba a mano en el celular antes de cada versión") + '" value="' + esc(REASON) + '">' +
      '<div class="fd-action">' + rb("save-manual", k, L("Save", "Guardar"), "button pri") + rb("cancel-manual", k, L("Cancel", "Cancelar")) + "</div>";
  }
  function ruleSays(e, f, at) {
    var k = key(f, e), out = { chip: "", links: "", box: "" };
    if (e.status === "confirmed") out.chip = ' <span class="chip sp-ok" title="' + L("A person read it and said it's right.", "Una persona la leyó y dijo que está bien.") + '">✔ ' + L("Reviewed", "Revisada") + "</span>";
    if (!ED) return out;
    if (NOTED === k) out.box = '<div class="sp-form"><label for="' + at + '-rule-note">' + L("What's wrong with this rule, or what should change", "Qué está mal en esta regla, o qué habría que modificar") + '</label><textarea id="' + at + '-rule-note" rows="2" maxlength="1000" placeholder="' + L("It also applies to rejected ones, the limit is 10 and not 5…", "También vale para las rechazadas, el tope es 10 y no 5…") + '">' + esc(NOTE) + "</textarea>" +
      '<div class="fd-action">' + rb("rule-note-save", k, L("Save", "Guardar"), "button pri") + rb("rule-note-cancel", k, L("Cancel", "Cancelar")) + "</div></div>";
    else if (e.problem) out.box = '<div class="sp-problem"><b>' + L("Marked as wrong", "Marcada como mal") + "</b><p>«" + esc(e.problem) + '»</p><div class="fd-action">' + (PD ? PD.button({ type: "fix", k: "fix|rule|" + k, et: L("Request the fix", "Pedir la corrección") }) : "") + rb("rule-note", k, L("Change what it says", "Cambiar lo que dice")) + rb("rule-note-remove", k, L("Remove the mark", "Quitar la marca")) + "</div></div>";
    else out.links = '<span class="sp-says">' + (e.status === "confirmed" ? rb("rule-unright", k, L("Undo review", "Quitar la revisión"), "sp-q") : rb("rule-right", k, L("It's right", "Está bien"), "sp-q")) + rb("rule-note", k, L("It's wrong", "Está mal"), "sp-q") + "</span>";
    return out;
  }
  function ruleMsg(k) { return MSG && MSG.k === k ? '<p class="fd-msg' + (MSG.error ? " error" : "") + '" role="status">' + esc(MSG.text) + "</p>" : ""; }
  // Writes something about one rule and, if it went well, changes it here too.
  function sayRule(k, body, change, text) {
    var ef = findRule(k);
    if (!ef || busy || !ED) return;
    busy = true; MSG = { k: k, text: L("Saving…", "Guardando…") }; paintList(); tell("rule");
    body.brain = brainOf(ef[1].id); body.feature = local(ef[1].id, ef[1].id);
    request(body).then(function () { change(ef[0]); NOTED = null; NOTE = ""; return [text, false]; }, function (err) { return [err.message, true]; }).then(function (m) {
      busy = false; ITEMS = null; PRODUCT = choose(build());
      MSG = { k: k, text: m[0], error: m[1] };
      paintAll(); tell("rule");
    });
  }

  // ---------- The tests of the rules ----------
  function failChip(rules) {
    var n = rules.filter(function (r) { return fails(r[1], r[0]); }).length;
    return n ? '<span class="fd-state no">✘ ' + pl(n, "rule with a failing test", "rules with a failing test", "regla con un test que falla", "reglas con un test que falla") + "</span>" : "";
  }
  var chosenBrains = function () { var P = HOST && here(); return P ? P.brains.slice() : WITH_CARDS.filter(chosen); };
  var branchOf = function (w) { return w.branch ? "<code>" + esc(w.branch) + "</code>" : L("no branch", "sin rama"); };
  // One line per clone: its branch and commit.
  function whereHtml(where) {
    if (!where || !where.length) return "";
    return '<ul class="sp-where">' + where.map(function (w) {
      return "<li><b>" + esc(w.repo) + "</b>: " + branchOf(w) + " · <code>" + esc(w.commit) + "</code>" + (w.dirty ? " · " + L("with uncommitted changes", "con cambios sin commitear") : "") + "</li>";
    }).join("") + "</ul>";
  }
  // The clones that are no longer on what the last run ran on.
  function movedHtml() {
    var now = {};
    ((RUN && RUN.now) || []).forEach(function (w) { now[w.folder] = w; });
    var moved = ((RUN && RUN.where) || []).filter(function (w) { var n = now[w.folder]; return n && (n.branch !== w.branch || n.commit !== w.commit); });
    return moved.map(function (w) {
      var n = now[w.folder];
      return '<p class="sp-wrong" role="alert">⚠ ' + esc(w.repo) + L(" is now on ", " ahora está en ") + branchOf(n) + " · <code>" + esc(n.commit) + "</code>" +
        L(": these results are of ", ": estos resultados son de ") + branchOf(w) + " · <code>" + esc(w.commit) + "</code>" + L(". Run them again.", ". Volvé a correrlos.") + "</p>";
    }).join("");
  }
  // Rules with a test the last run did not have: written since, by whoever it was. It only speaks of the brains that ran.
  function notRunYet() {
    if (!RUN || !RUN.state || !RUN.state.finished || running()) return 0;
    var n = 0;
    CARDS.forEach(function (f) { if (RUN.brains.indexOf(brainOf(f.id)) >= 0) specs(f).forEach(function (e) { if (e.tests.some(function (t) { return !resultOf(f, e, t); })) n++; }); });
    return n;
  }
  // The Node they run with, and how to have the project's when it is missing.
  var NODEST = {};
  function nodeHtml(state) {
    return window.testsNode ? window.testsNode(state, NODEST, function (text) { return '<button type="button" class="button" data-action="run-node">' + text + "</button>"; }) : "";
  }
  // Why a run gave nothing, in the viewer's language; what is not known goes as it came.
  function whyRun(w) {
    var m = /^the runner ended \(exit code ([^)]*)\) without leaving results/.exec(w), none = /^the runner ran no tests/.test(w);
    return m ? L("The program that runs them stopped before starting (code " + m[1] + "). The reason is in the output, below.", "El programa que los corre se cortó antes de empezar (código " + m[1] + "). El motivo está en la salida, abajo.")
      : none ? L(w, "El programa que los corre no encontró ninguno de estos tests con su configuración.") : w === "cancelled" ? L("It was canceled.", "Se canceló.") : w;
  }
  function runBar() {
    if (!ED) return "";
    var s = RUN && RUN.state, left, buttons = "";
    var b = function (action, text, cls) { return '<button type="button" class="' + (cls || "button") + '" data-action="' + action + '">' + text + "</button>"; };
    if (proving()) {
      left = L("Checking whether the tests notice: ", "Comprobando si los tests avisan: ") + num(PF().done) + L(" of ", " de ") + num(PF().total) + '. <small>' + L("The rules are broken in a copy: your folder isn't touched.", "Las reglas se rompen en una copia: tu carpeta no se toca.") + "</small>";
      buttons = b("run-cancel", L("Cancel", "Cancelar"));
    } else if (running()) {
      left = RUN.auto ? L("Running the tests again, with the new ones the agent left…", "Corriendo los tests de nuevo, con los nuevos que dejó el agente…") : L("Running the tests…", "Corriendo los tests…");
      buttons = b("run-cancel", L("Cancel", "Cancelar"));
    } else {
      if (!s || s.status === "never") left = L("The tests of these rules have not been run on this machine yet", "Los tests de estas reglas todavía no se corrieron en esta máquina");
      else {
        var when = s.finished ? new Date(s.finished).toLocaleString(window.brainI18n && window.brainI18n.lang === "es" ? "es" : "en") : "";
        if (s.status === "failed" && !s.passed && !s.failed && !s.skipped) left = '<span class="sp-wrong">' + L("The tests did not get to run", "Los tests no llegaron a correr") + "</span> · " + esc(when) + " (" + esc(RUN.brains.join(", ")) + ")";
        else left = L("Run ", "Corridos ") + esc(when) + L(" on the code on disk (", " sobre el código en disco (") + esc(RUN.brains.join(", ")) + "): " +
          '<span class="sp-well">✔ ' + pl(s.passed, "passed", "passed", "pasó", "pasaron") + "</span> · " +
          '<span class="' + (s.failed ? "sp-wrong" : "") + '">✘ ' + pl(s.failed, "failed", "failed", "falló", "fallaron") + "</span>" +
          (s.skipped ? " · " + pl(s.skipped, "skipped", "skipped", "saltado", "saltados") : "") + (RUN.auto ? " <small>" + L("By themselves, when the agent finished.", "Solos, al terminar el agente.") + "</small>" : "");
      }
      buttons = b("run", ASKING && !TOPROVE ? L("Looking…", "Mirando…") : L("Run tests", "Correr tests"), "button pri");
    }
    var out = '<div class="sp-run"><div class="sp-heading"><p role="status">' + left + "</p><div class=\"fd-action\">" + buttons + "</div></div>";
    if (s && s.status !== "never" && !ASK) out += whereHtml(RUN.where) + (running() ? "" : movedHtml() + (s.failed && s.node && !s.node.found ? nodeHtml(s) : ""));
    var fresh = ASK ? 0 : notRunYet();
    if (fresh) out += '<p class="sp-untested" role="status">⚑ ' + pl(fresh, "rule has tests that were not in this run: run them again to know if they pass.", "rules have tests that were not in this run: run them again to know if they pass.", "regla tiene tests que no estaban en esta corrida: volvé a correrlos para saber si pasan.", "reglas tienen tests que no estaban en esta corrida: volvé a correrlos para saber si pasan.") + "</p>";
    if (!ASK && !running()) out += untestedBar() + reviewBar() + proofBar(b);
    if (AGAIN !== null && !ASK) out += '<label class="sp-again"><input type="checkbox" id="sp-again"' + (AGAIN ? " checked" : "") + "> " + L("Run them by themselves when the agent leaves new tests", "Correrlos solos cuando el agente deja tests nuevos") + "</label>";
    if (RUNERR) out += '<p class="fd-msg error" role="status">' + esc(RUNERR) + "</p>";
    if (ASK) {
      var st = ASK.state, engines = st.engines || [], pending = engines.filter(function (x) { return !x.approved; });
      out += st.command
        ? "<p>" + (TOPROVE ? L("This runs in a copy of your folder, once for each way to break a rule, only with the tests of that rule:", "Esto corre en una copia de tu carpeta, una vez por cada forma de romper una regla y solo con los tests de esa regla:") : L("This runs in your folder, with what is on disk now:", "Esto corre en tu carpeta, con lo que hay ahora en disco:")) + "</p>" + whereHtml(ASK.where) + '<pre class="sp-out">' + esc(st.command) + "</pre><small>" + esc(st.folder) + "</small>" + nodeHtml(st) +
          (pending.length ? '<p class="sp-wrong">' + L("The command comes from the project profile and nobody approved it on this machine: read it before running it.", "El comando sale del perfil del proyecto y nadie lo aprobó en esta máquina: leelo antes de correrlo.") + "</p>" : "") +
          '<div class="fd-action">' + b("run-yes", pending.length ? L("Approve and run", "Aprobar y correr") : TOPROVE ? L("Check", "Comprobar") : L("Run", "Correr"), "button pri") + b("run-no", L("Cancel", "Cancelar")) + "</div>"
        : '<p class="sp-wrong">' + L("They can't run: ", "No se pueden correr: ") + esc(st.why || "") + "</p><div class=\"fd-action\">" + b("run-no", L("Close", "Cerrar")) + "</div>";
    }
    var seen = ASK || RUN;
    if (s && !running() && !ASK && (s.why || s.output)) out += (s.why ? '<p class="sp-wrong">' + esc(whyRun(s.why)) + "</p>" : "") + (s.output && s.status === "failed" ? '<details class="tf"' + (s.passed || s.failed ? "" : " open") + "><summary>" + L("Output of the run", "Salida de la corrida") + '</summary><pre class="sp-out">' + esc(s.output) + "</pre></details>" : "");
    if (seen && seen.notices && seen.notices.length) out += '<details class="tf"><summary>' + pl(seen.notices.length, "notice about the run", "notices about the run", "aviso sobre la corrida", "avisos sobre la corrida") + "</summary><ul>" + seen.notices.map(function (n) { return "<li>" + esc(n) + "</li>"; }).join("") + "</ul></details>";
    return out + "</div>";
  }
  // The rules with no test at all, asked for together: it is what lowers the number of the menu. In the chosen brains.
  function untestedBar() {
    var brains = chosenBrains(), xs = [], neg = 0;
    if (!PD || proving()) return "";
    CARDS.forEach(function (f) { if (brains.indexOf(brainOf(f.id)) >= 0 && (!HOST || local(f.id, f.id) === AT.id)) specs(f).forEach(function (e) { if (unverified(e)) { xs.push([e, f]); if (e.type === "business") neg++; } }); });
    if (!xs.length) return "";
    return '<div class="sp-proofs"><div class="sp-heading"><p><b>' + pl(xs.length, "rule has no test", "rules have no test", "regla no tiene ningún test", "reglas no tienen ningún test") + "</b>" + (neg ? " · " + L(num(neg) + " business", num(neg) + " de negocio") : "") + '</p><div class="fd-action">' +
      buttonRequest("test|missing|all", "test", xs, xs.length === 1 ? L("Request the test", "Pedir el test") : L("Request the " + num(xs.length) + " tests", "Pedir los " + num(xs.length) + " tests")) + "</div></div></div>";
  }
  // The rules written for code that is another now, asked for together. In the chosen brains.
  function reviewBar() {
    var brains = chosenBrains(), xs = [];
    if (proving()) return "";
    CARDS.forEach(function (f) { if (brains.indexOf(brainOf(f.id)) >= 0 && (!HOST || local(f.id, f.id) === AT.id)) specs(f).forEach(function (e) { if (toLook(f, e)) xs.push([e, f]); }); });
    if (!xs.length) return "";
    var feats = {}; xs.forEach(function (x) { feats[x[1].id] = 1; }); var n = Object.keys(feats).length;
    return '<div class="sp-proofs"><div class="sp-heading"><p><b>' + pl(xs.length, "rule may be out of date", "rules may be out of date", "regla puede haber quedado vieja", "reglas pueden haber quedado viejas") + "</b> " + L("in " + plural(n, "feature", "features") + ": the code that fulfills " + (xs.length === 1 ? "it" : "them") + " changed.", "en " + plural(n, "funcionalidad", "funcionalidades") + ": cambió el código que " + (xs.length === 1 ? "la cumple." : "las cumple.")) + '</p><div class="fd-action">' +
      (PD ? buttonRequest("review|all", "review", xs, L("Request that " + (xs.length === 1 ? "it" : "the " + num(xs.length)) + " be reviewed", "Pedir que " + (xs.length === 1 ? "la revise" : "revise las " + num(xs.length)))) : "") + "</div></div><small>" + L("Reindexing reads the code, not the rules: those are text, and the AI or you have to look at them.", "Reindexar lee el código, no las reglas: son texto, y las tiene que mirar la IA o vos.") + "</small></div>";
  }
  function lookHtml(e, f, k) {
    var xs = toLook(f, e);
    if (!xs || !ED) return "";
    return '<div class="sp-proof"><span class="sp-untested">⚑ ' + L("Its code changed since this was written: ", "Cambió su código desde que se escribió: ") + xs.map(function (x) { return '<code title="' + esc(path(x.ref, f.id)) + '">' + esc(short(x.ref, f.id)) + "</code>" + (x.gone ? L(" (deleted)", " (borrado)") : ""); }).join(", ") + '</span><span class="fd-action">' +
      (PD ? buttonRequest("review|" + k, "review", [[e, f]], L("Request that it be reviewed", "Pedir que la revise")) : "") + rb("rule-still", k, L("It still holds", "Sigue valiendo"), "button quiet") + "</span></div>";
  }
  function askReview(still) {
    if (!ED || typeof fetch !== "function") return Promise.resolve();
    var init = { headers: { "x-flowbrain-token": ED.token } };
    if (still) { init.method = "POST"; init.headers["content-type"] = "application/json"; init.body = JSON.stringify({ rules: still }); }
    return fetch("/api/specs/review", init).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || L("the server responded ", "el servidor respondió ") + r.status); return j; }); }).then(function (r) {
      if (!r || !r.rules) return;
      var was = JSON.stringify(REVIEW); REVIEW = {};
      r.rules.forEach(function (x) { REVIEW[x.brain + "/" + x.feature + "|" + x.rule] = x.files; });
      if (still || JSON.stringify(REVIEW) !== was) { ITEMS = null; paintAll(); }
    });
  }
  // The rules with a test, by whether it was seen to notice. In the chosen brains.
  function proofBar(b) {
    var by = { caught: 0, missed: 0, not_reached: 0, pending: 0, unknown: 0, unwritten: 0 }, all = 0, bare = [], p = PF(), brains = chosenBrains();
    CARDS.forEach(function (f) { if (brains.indexOf(brainOf(f.id)) >= 0 && (!HOST || local(f.id, f.id) === AT.id)) specs(f).forEach(function (e) { var s = proofState(f, e); if (!s) return; all++; by[s]++; if (s === "unwritten") bare.push([e, f]); }); });
    if (!all) return "";
    var bad = by.missed + by.not_reached, part = function (n, cls, text) { return n ? "<span><b" + (cls ? ' class="' + cls + '"' : "") + ">" + num(n) + "</b> " + text + "</span>" : ""; };
    var said = part(by.caught, "sp-well", L("checked", by.caught === 1 ? "comprobada" : "comprobadas")) + part(bad, "sp-wrong", L(bad === 1 ? "doesn't notice" : "don't notice", bad === 1 ? "no avisa" : "no avisan")) + part(by.unknown, "sp-untested", L("couldn't be known", "no se pudo saber")) + part(by.pending, "sp-untested", L("ready to check", by.pending === 1 ? "lista para comprobar" : "listas para comprobar")) + part(by.unwritten, "", L("unchecked", "sin comprobar"));
    return '<div class="sp-proofs sm"><div class="sm-head"><b class="sm-title">' + L("If someone breaks a rule, does its test notice?", "Si alguien rompe una regla, ¿el test se da cuenta?") + "</b>" + askButton("all", "") + '</div><div class="sp-heading"><p class="sm-nums">' + said + "<span>" + L("of " + num(all) + " with a test", "de " + num(all) + " con test") + '</span></p><div class="fd-action">' +
      (by.pending && !proving() ? b("run-prove", ASKING && TOPROVE ? L("Looking…", "Mirando…") : L("Check " + num(by.pending), "Comprobar " + num(by.pending)), "button pri") : "") +
      (bare.length && PD && !proving() ? buttonRequest("test|prove|all", "test", bare, L("Request how to check " + num(bare.length), "Pedir cómo comprobar " + num(bare.length))) : "") + "</div></div>" +
      askBox("all", "") + (bare.length ? "<small>" + L("The unchecked ones already have a test: asking for this doesn't lower the number of untested ones.", "Las que están sin comprobar ya tienen test: pedir esto no baja el número de las que no tienen.") + "</small>" : "") +
      (p.status === "failed" && p.why ? '<p class="sp-wrong">' + (p.why === "cancelled" ? L("It was canceled: what was already checked is kept.", "Se canceló: lo ya comprobado queda.") : p.why === "interrupted" ? L("It was cut off: what was already checked is kept.", "Se cortó: lo ya comprobado queda.") : esc(p.why)) + "</p>" : "") + "</div>";
  }
  function paintRun() { var e = elem("sp-run"); if (e) e.innerHTML = runBar(); }
  function api(sub, bodyContent) {
    var init = { headers: { "x-flowbrain-token": ED.token } };
    if (bodyContent) { init.method = "POST"; init.headers["content-type"] = "application/json"; init.body = JSON.stringify(bodyContent); }
    return fetch("/api/specs/tests" + sub, init).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || L("the server responded ", "el servidor respondió ") + r.status); return j; }); });
  }
  // What came back: the filters and every rule change with it.
  function took(run) {
    if (!run || !run.state) return;
    if (typeof run.again === "boolean") AGAIN = run.again;
    var was = running() || proving();
    RUN = run; ITEMS = null; PRODUCT = choose(build());
    if (running() || proving()) { if (!was) paintAll(); else paintRun(); poll(); }
    else paintAll();
  }
  function poll() {
    if (POLL || !(running() || proving())) return;
    POLL = setTimeout(function () {
      api("").then(function (r) { POLL = null; took(r); }, function (e) { POLL = null; RUNERR = e.message; paintRun(); poll(); });
    }, 1500);
    if (POLL && POLL.unref) POLL.unref();
  }
  function runAction(action) {
    var failed = function (e) { ASKING = false; RUNERR = e.message; paintRun(); };
    RUNERR = "";
    if (action === "run" || action === "run-prove") {
      if (ASKING) return;
      TOPROVE = action === "run-prove";
      ASKING = true; paintRun();
      api("/plan", TOPROVE ? { brains: chosenBrains(), prove: true } : { brains: chosenBrains() }).then(function (r) { ASKING = false; ASK = r; paintRun(); }, failed);
    } else if (action === "run-node") {
      if (NODEST.busy) return;
      NODEST = { busy: true }; paintRun();
      // It answers what would run now: that is what is left in view, to run it.
      api("/node", { brains: chosenBrains() }).then(function (r) { NODEST = {}; ASK = r; paintRun(); }, function (e) { NODEST = { error: e.message }; paintRun(); });
    } else if (action === "run-no") { ASK = null; paintRun(); }
    else if (action === "run-yes" && ASK) {
      var approve = (ASK.state.engines || []).map(function (x) { return x.hash; });
      ASK = null;
      api(TOPROVE ? "/prove" : "", { brains: chosenBrains(), approve: approve }).then(took, failed);
    } else if (action === "run-cancel") api("/cancel", {}).then(took, failed);
  }

  // ---------- A rule (inside a case or loose) ----------
  // How a rule is, in a word and a color.
  function ruleState(e, f) {
    if (fails(f, e)) return ["no", L("Fails", "Falla")];
    if (!e.files.length) return ["no", L("No code", "Sin código")];
    if (e.manual) return ["na", L("By hand", "A mano")];
    if (deaf(f, e)) return ["no", STATUS.weak.txt];
    return e.tests.length ? ["ok", proofState(f, e) === "caught" ? L("With a proven test", "Con test comprobado") : L("With a test", "Con test")] : ["missing", L("Untested", "Sin test")];
  }
  // ---------- The code of a rule and of its tests ----------
  // The same boxes as the Tests of a change (viewer-blocks), with the code of the person's folder. Without a server there is
  // no code to read: only the names are left.
  var BU = { blk: {}, ctx: {}, pk: { k: "", from: 0, to: 0, at: 0, note: "" }, pkMsg: null }, SEEN = {};
  var blocks = ED && window.codeBlocks ? window.codeBlocks.create({
    ui: function () { return BU; },
    id: function (o) { return "specs|" + o.brain; },
    load: function (o) { return readCode("/api/specs/code?brain=" + encodeURIComponent(o.brain) + "&file=" + encodeURIComponent(o.file) + (o.line ? "&line=" + o.line : "") + (o.test ? "&test=" + encodeURIComponent(o.test) : "")); },
    live: function () { return function () { return true; }; },
    editable: function (o, c) { return c && c.d && c.d.editable || null; },
    about: function (d) { return d.editable && d.editable.branch ? '<span class="ch-soft">' + L("Your folder, branch ", "Tu carpeta, rama ") + "<code>" + esc(d.editable.branch) + "</code></span>" : ""; },
    noBranch: function () { return L("The folder of this code is on no branch, and the agent writes in the active one: switch to a branch to ask for it.", "La carpeta de este código no está en ninguna rama, y el agente escribe en la que esté activa: activá una para pedirlo."); },
    recheck: function (o, end) { end(null); }
  }) : null;
  function readCode(url) {
    return fetch(url, { headers: { "x-flowbrain-token": ED.token } }).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || L("the server responded ", "el servidor respondió ") + r.status); return j; }); });
  }
  if (blocks) blocks.listen(root);
  // What the agent reads of the rule a selection comes from.
  var ruleLine = function (e, f) { return (local(f.id, f.id) + "/" + e.id + ": " + e.text).slice(0, 1000); };
  function blockOf(e, f, k, ref, line, test, label) {
    var file = local(ref, f.id).replace(/#.*$/, "");
    return { k: k, path: path(file, f.id), file: file, line: line, mark: test === null ? line : null, own: (line || "") + "|" + (test || ""), test: test, ref: file, brain: brainOf(f.id), rule: ruleLine(e, f), name: !!test || test === "", label: label };
  }
  function fulfilledHtml(e, f) {
    if (!e.files.length) return '<span class="sp-wrong">' + L("doesn't say which file fulfills it", "no dice qué archivo la cumple") + "</span>";
    var boxes = "";
    return e.files.map(function (a, i) {
      var name = "<code" + (blocks ? "" : ' title="' + esc(local(a, f.id)) + '"') + ">" + esc(short(a, f.id)) + "</code>";
      if (!blocks) return name;
      var m = /#L(\d+)$/.exec(a), o = blockOf(e, f, "f|" + key(f, e) + "|" + i, a, m ? Number(m[1]) : null, null, name);
      boxes += blocks.box(o);
      return blocks.button(o);
    }).join(" ") + boxes;
  }
  var TEST_SAYS = { passed: ["Passed", "Pasó"], failed: ["Failed", "Falló"], skipped: ["Skipped", "Saltado"], not_run: ["Not run", "Sin correr"] };
  function verifiedHtml(e, f, k) {
    var n = e.tests.length;
    if (e.manual && !n) return '<span class="sp-manual">' + L("Tested by hand: ", "Se prueba a mano: ") + esc(e.manual) + "</span>" + (ED ? ' <button type="button" class="button small" data-action="automatic" data-k="' + esc(k) + '"' + (busy ? " disabled" : "") + ">" + L("Ask for a test", "Pedirle un test") + "</button>" : "");
    if (!n) return '<div class="sp-verifies"><span class="sp-untested">' + L("No test verifies it: if someone breaks it, nothing warns you.", "Ningún test la verifica: si alguien la rompe, nada avisa.") + "</span>" +
      (MANUAL === k ? "" : '<span class="fd-action">' + buttonRequest("test|" + k, "test", [[e, f]], L("Request the test", "Pedir el test")) + (ED ? '<button type="button" class="button quiet" data-action="manual" data-k="' + esc(k) + '"' + (busy ? " disabled" : "") + ">" + L("Doesn't need a test", "No necesita test") + "</button>" : "") + "</span>") + "</div>";
    var res = e.tests.map(function (t) { return resultOf(f, e, t); }), count = function (v) { return res.filter(function (r) { return (r ? r.result : "not_run") === v; }).length; };
    var bad = count("failed"), ok = count("passed"), ran = res.some(function (r) { return !!r && r.result !== "not_run"; }), of = pl(n, "test", "tests", "test", "tests"), sum;
    if (bad) sum = '<span class="sp-wrong">✘ ' + (n === 1 ? L("The test fails", "El test falla") : L(num(bad) + " of " + num(n) + " tests fail", num(bad) + " de " + num(n) + " tests " + (bad === 1 ? "falla" : "fallan"))) + "</span>";
    else if (ok === n) sum = '<span class="sp-well">✔ ' + (n === 1 ? L("1 test passes", "1 test pasa") : L(num(n) + " tests pass", num(n) + " tests pasan")) + "</span>";
    else sum = '<span class="sp-well">✔ ' + of + "</span>" + (ran ? ' <span class="ch-soft">(' + [[ok, L("passed", ok === 1 ? "pasó" : "pasaron")], [count("skipped"), L("skipped", count("skipped") === 1 ? "saltado" : "saltados")], [count("not_run"), L("not run", "sin correr")]].filter(function (y) { return y[0]; }).map(function (y) { return num(y[0]) + " " + y[1]; }).join(", ") + ")</span>" : "");
    return '<details class="ch-vt" data-d="' + esc(k) + '"' + ((SEEN[k] === undefined ? bad > 0 : SEEN[k]) ? " open" : "") + "><summary>" + sum + "</summary><ul>" + e.tests.map(function (t, i) {
      var r = res[i], says = TEST_SAYS[r ? r.result : "not_run"] || [r.result, r.result];
      var label = t.case ? "«" + esc(t.case) + "»" : L("The whole file", "Todo el archivo") + (t.cases !== undefined ? " (" + pl(t.cases, "case", "cases", "caso", "casos") + ")" : "");
      var o = blocks ? blockOf(e, f, "b|" + k + "|" + i, t.file, t.line || null, t.case || "", label) : null;
      return "<li><span>" + (o ? blocks.button(o) : label) + '</span><small><code title="' + esc(path(t.file, f.id) + (t.line ? " L" + t.line : "")) + '">' + esc(short(t.file, f.id)) + "</code>" + (ran ? ' · <span class="ch-res ' + esc(r ? r.result : "not_run") + '">' + esc(L(says[0], says[1])) + "</span>" : "") + "</small>" +
        (r && r.result === "failed" && r.error ? '<pre class="ch-pre">' + esc(r.error) + "</pre>" : "") + (o ? blocks.box(o) : "") + "</li>";
    }).join("") + "</ul></details>";
  }
  // How each way to break the rule ended: the mark, what the test did and what that means for whoever reads it.
  var VERDICT = {
    caught: ["sp-well", "✔", function () { return L("It failed, as it should", "Falló, como tenía que ser"); }, function () { return L("If someone breaks this, you will find out.", "Si alguien rompe esto, te enterás."); }],
    missed: ["sp-wrong", "✘", function () { return L("It still passed", "Siguió pasando"); }, function () { return L("If someone breaks this, nobody finds out.", "Si alguien rompe esto, nadie se entera."); }],
    not_reached: ["sp-wrong", "✘", function () { return L("It never ran this file", "No ejecutó este archivo"); }, function () { return L("It can't notice something it doesn't run.", "No puede avisar de algo que no ejecuta."); }],
    stale: ["sp-untested", "⚑", function () { return L("Can't be tried any more", "Ya no se puede probar"); }, null],
    unknown: ["sp-untested", "?", function () { return L("Couldn't be known", "No se pudo saber"); }, null]
  };
  var WHY = function (w) {
    var T = { "the text to change is not in the file: the code changed": "el texto a cambiar no está en el archivo: el código cambió", "the text to change is more than once in the file": "el texto a cambiar está más de una vez en el archivo", "the file is not there any more": "el archivo ya no está", "it changes a test, not the code": "cambia un test, no el código", "it changes nothing": "no cambia nada", "it is outside its repo": "está fuera de su repo",
      "its tests do not pass as the code is now": "sus tests no pasan con el código como está", "with the code broken, its tests did not get to run": "con el código roto, sus tests no llegaron a correr" };
    return L(w, T[w] || w);
  };
  // The four ways it can end, as the "?" explains them. cur: the one of the rule it was opened from.
  var MEANS = [
    ["caught", "sp-well", "✔", function () { return [L("Checked", "Comprobado"), L("The rule was broken and the test failed, as it should.", "Rompimos la regla y el test falló, como tiene que ser."), L("It counts as fulfilled", "Cuenta como cumplida")]; }],
    ["missed", "sp-wrong", "✘", function () { return [L("The test doesn't notice", "El test no avisa"), L("The rule was broken and the test still passed. A better one is needed.", "Rompimos la regla y el test siguió pasando. Hace falta uno mejor."), L("It doesn't count as fulfilled", "No cuenta como cumplida")]; }],
    ["unknown", "sp-untested", "?", function () { return [L("Couldn't be known", "No se pudo saber"), L("The drill gave no result. It has to be tried another way.", "El simulacro no llegó a un resultado. Hay que probar de otra forma."), L("It counts as fulfilled, unchecked", "Cuenta como cumplida, sin comprobar")]; }],
    ["unwritten", "ch-soft", "○", function () { return [L("Unchecked", "Sin comprobar"), L("It has a test, but nobody has seen it fail yet.", "Tiene test, pero nadie lo vio fallar todavía."), L("It counts as fulfilled, unchecked", "Cuenta como cumplida, sin comprobar")]; }]
  ];
  function meansHtml(cur) {
    cur = { not_reached: "missed", pending: "unwritten" }[cur] || cur;
    return '<div><p class="sm-title">' + L("What is checked here?", "¿Qué se comprueba acá?") + "</p><p>" + L("A test that passes is not enough: a badly made one always passes. So FlowBrain runs a drill: it breaks the rule on purpose and runs the test.", "Que un test pase no alcanza: uno mal hecho pasa siempre. Entonces FlowBrain hace un simulacro: rompe la regla a propósito y corre el test.") + "</p><p>" +
      L("If the test <b>fails, that is good news</b>: when someone really breaks the rule, you will find out.", "Si el test <b>falla, es buena noticia</b>: cuando alguien rompa la regla de verdad, te vas a enterar.") + "</p><p>" + L("The agent says what to change to break it, and FlowBrain does it in a copy. Your code isn't touched.", "El agente dice qué cambiar para romperla y FlowBrain lo hace en una copia. Tu código no se toca.") + "</p></div><ul>" + MEANS.map(function (m) {
      var t = m[3]();
      return "<li" + (m[0] === cur ? ' class="on"' : "") + '><span class="' + m[1] + '" aria-hidden="true">' + m[2] + "</span><span><b>" + t[0] + "</b>" + (m[0] === cur ? " <small>· " + L("this rule", "esta regla") + "</small>" : "") + "<br>" + t[1] + "<br><small>" + t[2] + "</small></span></li>";
    }).join("") + "</ul>";
  }
  // The "?" and what it opens, the same in every rule and in the summary. It is written when it is opened: there are hundreds.
  var askButton = function (k, cur) { return '<button type="button" class="sm-ask" data-action="fold" data-k="' + esc("ph|" + k) + '" data-cur="' + cur + '" aria-expanded="' + !!SEEN["ph|" + k] + '" aria-label="' + L("What is checked here?", "¿Qué se comprueba acá?") + '"><span aria-hidden="true">?</span></button>'; };
  var askBox = function (k, cur) { var on = !!SEEN["ph|" + k]; return '<div class="sm-help"' + (on ? "" : " hidden") + ">" + (on ? meansHtml(cur) : "") + "</div>"; };
  // What changes between the code of today and the broken one, marked. If something was only taken out, it is marked in today's.
  function marked(a, b) {
    var cut = function (t) { return t.match(/\w+|\s+|[^\w\s]/g) || []; }, x = cut(a), y = cut(b), n = x.length, m = y.length, t = [], i, j;
    if (n * m > 60000) return [esc(a), esc(b)];
    for (i = n; i >= 0; i--) { t[i] = []; for (j = m; j >= 0; j--) t[i][j] = i === n || j === m ? 0 : x[i] === y[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]); }
    var put = function (out, w, on) { var l = out[out.length - 1]; if (l && l.on === on) l.w += w; else out.push({ w: w, on: on }); }, was = [], now = [];
    for (i = 0, j = 0; i < n || j < m;) {
      if (i < n && j < m && x[i] === y[j]) { put(was, x[i++], false); put(now, y[j++], false); }
      else if (j < m && (i === n || t[i][j + 1] >= t[i + 1][j])) put(now, y[j++], true);
      else put(was, x[i++], true);
    }
    var added = now.some(function (p) { return p.on && p.w.trim(); }), html = function (ps, on) { return ps.map(function (p) { return p.on && on ? "<mark>" + esc(p.w) + "</mark>" : esc(p.w); }).join(""); };
    return [html(was, !added), html(now, true)];
  }
  // The drill of a rule: whether its test was seen to fail with the rule broken, and each way it was broken, in three steps.
  function proofHtml(e, f, k) {
    var st = proofState(f, e), xs = proofsOf(f, e);
    if (!st || !ED) return "";
    var ask = function (text) { return PD ? buttonRequest("test|" + k, "test", [[e, f]], text) : ""; }, many = e.tests.length > 1;
    var head = {
      caught: ["sp-well", "✔", many ? L("Checked: if this rule breaks, a test fails", "Comprobado: si esta regla se rompe, un test falla") : L("Checked: if this rule breaks, the test fails", "Comprobado: si esta regla se rompe, el test falla")],
      missed: ["sp-wrong", "✘", L("Careful: this rule can break and no test fails", "Ojo: esta regla se puede romper sin que ningún test falle")],
      not_reached: ["sp-wrong", "✘", L("Careful: its test never runs the code of this rule", "Ojo: su test no ejecuta el código de esta regla")],
      pending: ["sp-untested", "⚑", L("Still to check whether the test notices", "Falta comprobar si el test avisa")],
      unknown: ["sp-untested", "?", L("It couldn't be known whether the test notices", "No pudimos saber si el test avisa")],
      unwritten: ["ch-soft", "○", L("Unchecked: nobody has seen this test fail", "Sin comprobar: nadie vio fallar este test")]
    }[st], text = '<span class="' + head[0] + '">' + head[1] + " " + head[2] + "</span>";
    // What needs something from whoever reads it opens by itself, like a test that fails.
    var key = "pf|" + k, on = SEEN[key] === undefined ? st === "missed" || st === "not_reached" || st === "unknown" : SEEN[key];
    var wants = st === "missed" || st === "not_reached" ? ask(L("Request a test that notices", "Pedir un test que avise")) : st === "unknown" ? ask(L("Request another way to check it", "Pedir otra forma de comprobarlo")) : "";
    var row = '<div class="sm-head">' + (xs.length ? '<button type="button" class="sm-fold" data-action="fold" data-k="' + esc(key) + '" aria-expanded="' + on + '">' + text + ' <span class="sm-see">' + seeWord(on) + "</span></button>" : text) + askButton(k, st) + (st === "unwritten" ? ask(L("Request how to check it", "Pedir cómo comprobarlo")) : "") + "</div>" + askBox(k, st);
    return '<div class="sp-ref"><span class="lbl">' + L("Drill", "Simulacro") + '</span><div class="sm">' + row + (xs.length ? '<div class="sm-ways"' + (on ? "" : " hidden") + ">" + xs.map(function (x, i) {
      var r = x.r, v = r && !r.old ? VERDICT[r.verdict] : null, m = marked(x.b.find, x.b.replace || ""), bad = !!v && r.verdict !== "caught", asks = "";
      // The request is one for the rule: it goes with the first way that needs it.
      if (bad && wants && (st === "unknown" || r.verdict === "missed" || r.verdict === "not_reached")) { asks = wants; wants = ""; }
      if (bad) asks += rb("break-remove", k + "|" + i, r.verdict === "stale" ? L("Remove it", "Quitarla") : L("This doesn't break the rule", "Esto no rompe la regla"), "button small");
      var did = v ? [v[2](), r.why ? esc(WHY(r.why).replace(/^./, function (c) { return c.toUpperCase(); }) + ".") : v[3] ? v[3]() : ""] : r ? [L("Has to be checked again", "Hay que volver a comprobarlo"), L("The code or the test changed since it was checked.", "El código o el test cambiaron desde que se comprobó.")] : [L("Not checked yet", "Todavía sin comprobar"), ""];
      return '<div class="sm-way"><p><span class="lbl">' + L("The drill:", "El simulacro:") + "</span> " + esc(x.b.what) + '</p><div class="sm-steps">' +
        '<div><p class="lbl">' + L("Your code today", "Tu código hoy") + "</p><pre>" + m[0] + '</pre><code title="' + esc(path(x.b.file, f.id)) + '">' + esc(short(x.b.file, f.id)) + "</code></div>" +
        '<div><p class="lbl">' + L("Broken like this, in a copy", "Lo rompimos así, en una copia") + '</p><pre class="copy">' + (x.b.replace ? m[1] : "<mark>" + esc(L("(deleted)", "(se borra)")) + "</mark>") + "</pre><small>" + L("Not a suggestion: it is the mistake, on purpose", "No es una sugerencia: es el error a propósito") + "</small></div>" +
        '<div><p class="lbl">' + L("What the test did", "Qué hizo el test") + '</p><div class="sm-did ' + (v ? v[0] : "ch-soft") + '"><b>' + (v ? v[1] + " " : "") + did[0] + "</b>" + (did[1] ? "<span>" + did[1] + "</span>" : "") + "</div>" + (v && r.test ? "<small>«" + esc(r.test) + "»</small>" : "") + "</div></div>" +
        (asks ? '<div class="fd-action">' + asks + "</div>" : "") + "</div>";
    }).join("") + (wants ? '<div class="fd-action">' + wants + "</div>" : "") + "</div>" : "") + "</div></div>";
  }
  var seeWord = function (on) { return on ? L("Hide", "Ocultar") : L("See how", "Ver cómo"); };
  // Opens and closes without repainting the list: what was being read stays where it is.
  function foldOf(b, k) {
    var on = b.getAttribute("aria-expanded") !== "true", help = k.indexOf("ph|") === 0, box = b.closest(".sm"), e = box && box.querySelector(help ? ".sm-help" : ".sm-ways"), see = b.querySelector(".sm-see");
    SEEN[k] = on;
    b.setAttribute("aria-expanded", String(on));
    if (see) see.textContent = seeWord(on);
    if (!e) return;
    if (help && on) e.innerHTML = meansHtml(b.getAttribute("data-cur"));
    e.hidden = !on;
  }
  function oneRule(e, f, withBrain, n) {
    var k = key(f, e);
    var form = MANUAL === k ? manualForm(k, "sp") + "<small>" + L("It stops counting as untested. It's saved in the feature page of ", "Deja de contar como sin test. Se guarda en la página de la funcionalidad de ") + esc(brainOf(f.id)) + ".</small></div>" : "";
    var says = ruleSays(e, f, "sp");
    var msg = ruleMsg(k);
    var broken = e.broken.length ? '<p class="fd-msg error sp-broken">' + L("The index no longer finds ", "El índice ya no encuentra ") + e.broken.map(function (r) { return "<code>" + esc(local(r, f.id)) + "</code>"; }).join(", ") + L(": the file moved, the test was renamed or it was never written. Reindexing doesn't fix it.", ": se movió el archivo, cambió el nombre del test o nunca se escribió. Reindexar no lo arregla.") + (PD ? " " + buttonRequest("test|" + k, "test", [[e, f]], L("Request that it be fixed", "Pedir que lo corrija")) : "") + "</p>" : "";
    return '<li class="sp-rule" data-spot="r|' + esc(key(f, e)) + '"><div class="sp-line"><p class="sp-text">' + (n ? n + ". " : "") + esc(e.text) + ' <span class="chip" title="' + esc(THAT_IS[e.type] || "") + '">' + esc(TYPE[e.type] || e.type) + "</span>" + (withBrain ? ' <span class="chip">' + esc(brainOf(f.id)) + "</span>" : "") + (function (st) { return ' <span class="fd-state ' + st[0] + '">' + st[1] + "</span>"; })(ruleState(e, f)) + says.chip + says.links + "</p></div>" +
      '<div class="sp-ref"><span class="lbl">' + L("Fulfilled by", "Lo cumple") + "</span><div>" + fulfilledHtml(e, f) + lookHtml(e, f, k) + "</div></div>" +
      '<div class="sp-ref"><span class="lbl">' + L("Verified by", "Lo verifica") + "</span><div>" + verifiedHtml(e, f, k) + "</div></div>" + proofHtml(e, f, k) + broken + says.box + form + msg + "</li>";
  }

  var wrongChip = function (n) { return n ? '<span class="chip sp-missing">' + pl(n, "rule marked as wrong", "rules marked as wrong", "regla marcada como mal", "reglas marcadas como mal") + "</span>" : ""; };
  // ---------- A use case ----------
  // "Needs no test" for the whole case: the same decision, with one reason, on each of its rules that has none (ks).
  function caseManual(ck, ks, at) {
    var k = "case|" + ck, out = { button: "", box: "" };
    MANY[k] = ks;
    if (!ED || !ks.length) return out;
    if (MANUAL === k) out.box = manualForm(k, at) + "<small>" + pl(ks.length, "rule with no test stops counting as untested. You can take it back in each one.", "rules with no test stop counting as untested. You can take it back in each one.", "regla sin test deja de contar como pendiente. Se puede deshacer en cada una.", "reglas sin test dejan de contar como pendientes. Se puede deshacer en cada una.") + "</small></div>";
    else out.button = rb("manual", k, L("Doesn't need a test", "No necesita test"), "button quiet");
    return out;
  }
  // The same comment saved in several brains is said once, with the brains where it is.
  function byText(problems) {
    var out = [], idx = {};
    problems.forEach(function (pr) { if (idx[pr.text] === undefined) { idx[pr.text] = out.length; out.push([pr.text, []]); } out[idx[pr.text]][1].push(pr.brain); });
    return out;
  }
  function rowOfBrain(p, C, missingOfCase) {
    var pataK = "test|" + C.k + "|" + p.brain;
    var files = {}, tests = {}, noTest = 0, noCode = 0;
    p.rules.forEach(function (e) {
      e.files.forEach(function (a) { files[a.replace(/#L\d+$/, "")] = true; });
      e.tests.forEach(function (t) { tests[t.file + "::" + (t.case || "")] = true; });
      if (unverified(e)) noTest++;
      if (!e.files.length) noCode++;
    });
    var a = Object.keys(files), nt = Object.keys(tests).length;
    var code = a.length ? a.slice(0, 4).map(function (x) { return '<code title="' + esc(local(x, p.f.id)) + '">' + esc(short(x, p.f.id)) + "</code>"; }).join(" ") + (a.length > 4 ? " <small>" + L("and " + (a.length - 4) + " more", "y " + (a.length - 4) + " más") + "</small>" : "") : '<span class="sp-wrong">' + L("no code", "sin código") + "</span>";
    var test = !p.rules.length ? '<span class="fd-state na">' + L("No rules in this brain", "Sin reglas en este cerebro") + "</span>"
      : noTest ? '<span class="fd-state missing">' + (noTest === p.rules.length ? L("Untested", "Sin test") : L(noTest + " of " + p.rules.length + " rules untested", noTest + " de " + p.rules.length + " reglas sin test")) + "</span>" + (nt ? " <small>(" + pl(nt, "test", "tests", "test", "tests") + L(" in the others", " en las otras") + ")</small>" : "")
      : '<span class="fd-state ok">' + (nt ? pl(nt, "test", "tests", "test", "tests") : L("Tested by hand", "Se prueba a mano")) + "</span>" + (nt && p.rules.some(function (e) { return e.manual; }) ? " <small>" + L("(and by hand)", "(y a mano)") + "</small>" : "");
    var request = noTest && noTest < missingOfCase ? " " + buttonRequest(pataK, "test", p.rules.filter(unverified).map(function (e) { return [e, p.f]; }), noTest === 1 ? L("Request the test", "Pedir el test") : L("Request " + noTest + " tests", "Pedir " + noTest + " tests")) : "";
    return '<tr><th scope="row">' + esc(p.brain) + "</th><td>" + code + (noCode && a.length ? ' <span class="sp-wrong">(' + L(noCode + " without a file", noCode + " sin archivo") + ")</span>" : "") + '</td><td><div class="sp-verifies"><span>' + test + "</span>" + request + "</div></td></tr>";
  }
  // The order, and so the number, of a case's rules: the same here and in its card.
  var weightOfRule = function (e) { return (unverified(e) ? 0 : 2) + (e.type === "business" ? 0 : 1); };
  // The case someone came to see from another screen: marked and with its rules open.
  var HERE = "";
  // The rules a person unfolded or folded stay so on coming back. By case.
  var OPENED = {};
  // What of the code boxes this click does; the tests of a rule stay as the person left them.
  function onCode(ev) {
    if (!blocks) return false;
    blocks.clicked(ev);
    var b = ev.target.closest ? ev.target.closest("[data-a],[data-action]") : null, a = b && b.getAttribute("data-a");
    return !!a && blocks.act(a, b.getAttribute("data-k") || "", b);
  }
  function unfolded(ev) { var t = ev.target, k = t && t.getAttribute ? t.getAttribute("data-d") : null; if (k) SEEN[k] = t.open; }
  function folded(ev) { var s = ev.target.closest ? ev.target.closest(".sp-rules > summary") : null, d = s && s.parentNode, c = d && d.closest(".sp-case"); if (c) OPENED[c.id.replace("sp-case-", "")] = !d.open; }
  function useCase(P, C) {
    var est = STATUS[C.status], rules = [];
    C.legs.forEach(function (p) { p.rules.forEach(function (e) { rules.push([e, p.f]); }); });
    rules.sort(function (a, b) { return weightOfRule(a[0]) - weightOfRule(b[0]); });
    var several = C.legs.length > 1;
    var mark = C.problems.length
      ? '<div class="sp-problem"><b>' + L("Marked as wrong", "Marcado como mal") + "</b>" + byText(C.problems).map(function (pr) { return "<p>«" + esc(pr[0]) + "»" + (C.allItem.length > 1 && pr[1].length < C.allItem.length ? " <small>(" + esc(pr[1].join(", ")) + ")</small>" : "") + "</p>"; }).join("") +
        "<small>" + L("The agent sees it with <code>/flowbrain-specs</code> (or <code>flowbrain specs --problems</code>), fixes it and removes the mark.", "El agente lo ve con <code>/flowbrain-specs</code> (o <code>flowbrain specs --problems</code>), lo corrige y saca la marca.") + "</small>" +
        (ED ? ' <button type="button" class="button" data-action="unmark" data-k="' + esc(C.k) + '"' + (busy ? " disabled" : "") + ">" + L("Remove the mark", "Quitar la marca") + "</button>" : "") + "</div>"
      : "";
    var form = EDITS === C.k
      ? '<div class="sp-form"><label for="sp-note">' + L("What's wrong", "Qué está mal") + '</label><textarea id="sp-note" rows="3" maxlength="1000" placeholder="' + L("The name isn't what the screen does, a rule is missing, the file or the test isn't that one…", "El nombre no es lo que hace la pantalla, falta una regla, el archivo o el test no es ese…") + '">' + esc(DRAFT) + "</textarea>" +
        '<div class="fd-action"><button type="button" class="button pri" data-action="save" data-k="' + esc(C.k) + '"' + (busy ? " disabled" : "") + ">" + L("Save", "Guardar") + '</button><button type="button" class="button" data-action="cancel">' + L("Cancel", "Cancelar") + "</button></div>" +
        "<small>" + (C.allItem.length > 1
          ? L("It's saved in the feature page of each brain (", "Se guarda en la página de la funcionalidad de cada cerebro (") + esc(C.allItem.map(function (p) { return p.brain; }).join(", ")) + ")."
          : L("It's saved in the feature page of its brain.", "Se guarda en la página de la funcionalidad de su cerebro.")) + "</small></div>"
      : "";
    var msg = MSG && MSG.k === C.k ? '<p class="fd-msg' + (MSG.error ? " error" : "") + '">' + esc(MSG.text) + "</p>" : "";
    // With a rule marked as wrong the case cannot be right, and it is said next to its state.
    var badRules = rules.filter(function (x) { return x[0].problem; }).length;
    var right = !ED || isWrong(C) || EDITS === C.k || !rules.length ? "" : '<button type="button" class="button quiet" data-action="' + (C.reviewed ? "unright" : "right") + '" data-k="' + esc(C.k) + '"' + (busy ? " disabled" : "") + ">" + (C.reviewed ? L("Undo review", "Quitar la revisión") : L("This is right", "Está bien")) + "</button>";
    var seen = C.reviewed ? '<span class="chip sp-ok" title="' + L("A person read its rules and said they are right.", "Una persona leyó sus reglas y dijo que están bien.") + '">✔ ' + L("Reviewed", "Revisado") + "</span>" : "";
    var actionName = ED && EDITS !== C.k ? '<button type="button" class="button quiet" data-action="mark" data-k="' + esc(C.k) + '"' + (busy ? " disabled" : "") + ">" + L("This is wrong", "Esto está mal") + "</button>" : "";
    var missingItem = [];
    C.legs.forEach(function (p) { p.rules.forEach(function (e) { if (unverified(e)) missingItem.push([e, p.f]); }); });
    var requestAll = missingItem.length ? buttonRequest("test|" + C.k, "test", missingItem, missingItem.length === 1 ? L("Request the test", "Pedir el test") : L("Request " + missingItem.length + " tests", "Pedir " + missingItem.length + " tests")) : "";
    var cm = caseManual(C.k, missingItem.map(function (m) { return key(m[1], m[0]); }), "sp");
    return '<li class="sp-case' + (HERE === C.k && !HOST ? " here" : "") + '" id="sp-case-' + esc(C.k) + '"><div class="sp-head"><div><small class="sp-kind">' + L("Use case", "Caso de uso") + '</small><p class="sp-name"><a href="#/c/' + encodeURIComponent(C.k) + '">' + esc(C.name) + "</a>" + '<span class="fd-state ' + est.cls + '" title="' + esc(est.what) + '">' + est.txt + "</span>" + failChip(rules) + seen + wrongChip(badRules) + "</p>" + (C.who ? "<small>" + L("Who: ", "Quién: ") + esc(C.who) + "</small>" : "") + "</div></div>" +
      mark + form + cm.box + msg +
      (C.hidden ? '<p class="sp-hidden"><small>' + pl(C.hidden, "more brain", "more brains", "cerebro más", "cerebros más") + L(" outside the chosen ones: ", " fuera de los elegidos: ") + esc(C.allItem.filter(function (p) { return !chosen(p.brain); }).map(function (p) { return p.brain; }).join(", ")) + ".</small></p>" : "") +
      '<table class="sp-legs"><thead><tr><th scope="col">' + L("Brain", "Cerebro") + '</th><th scope="col">' + L("Fulfilled by", "Lo cumple") + '</th><th scope="col">' + L("Verified by", "Lo verifica") + "</th></tr></thead><tbody>" + C.legs.map(function (p) { return rowOfBrain(p, C, missingItem.length); }).join("") + "</tbody></table>" +
      (requestAll + cm.button + right + actionName ? '<div class="sp-actions sp-case-do">' + requestAll + cm.button + right + actionName + "</div>" : "") +
      (rules.length ? '<details class="tf sp-rules"' + ((OPENED[C.k] === undefined ? HERE === C.k || rules.some(function (r) { return fails(r[1], r[0]); }) : OPENED[C.k]) ? " open" : "") + '><summary>' + pl(rules.length, "rule", "rules", "regla", "reglas") + ": " + esc(rules.slice(0, 3).map(function (r) { return r[0].text.replace(/\.$/, ""); }).join(" · ")) + (rules.length > 3 ? " …" : "") + "</summary>" +
        '<ul class="list">' + rules.map(function (r, i) { return oneRule(r[0], r[1], several, i + 1); }).join("") + "</ul></details>" : "") + "</li>";
  }

  // ---------- A product feature ----------
  // What belongs to the chosen brains: a case that is only in brains outside the choice does not count.
  var missingOfBusiness = function (C) { var n = 0; C.legs.forEach(function (p) { p.rules.forEach(function (e) { if (unverified(e) && e.type === "business") n++; }); }); return n; };
  var liveItem = function (P) { return P.cases.filter(function (C) { return C.legs.length; }); };
  var looseLive = function (P) { return P.loose.filter(function (x) { return chosen(brainOf(x.f.id)); }); };
  function pending(P) {
    var wrong = 0, missing = 0, looseNoTest = 0;
    liveItem(P).forEach(function (C) { if (C.problems.length) wrong++; if (C.status !== "met") missing++; });
    looseLive(P).forEach(function (x) { if (unverified(x.e)) looseNoTest++; });
    return [wrong, missing, looseNoTest];
  }
  // All start folded: the screen opens on the list, and each person unfolds what they came for.
  var openOf = function (id) { return !!S.open[id]; };
  // The use cases of a feature and the rules that are in none: the same block wherever it is shown.
  function casesAndLoose(P, cases, loose) {
    var blockLoose = loose.length
      ? '<div class="sp-loose"><div class="sp-heading"><h4>' + pl(loose.length, "rule without a use case", "rules without a use case", "regla sin caso de uso", "reglas sin caso de uso") + "</h4>" + buttonRequest("group|" + P.id, "group", [P], L("Request grouping them", "Pedir que las agrupe")) + "</div>" +
        "<p><small>" + L("The agent hasn't grouped them yet into what someone does with the product. Ask it and they show up above as use cases.", "El agente todavía no las agrupó en lo que alguien hace con el producto. Pedíselo y aparecen arriba como casos de uso.") + "</small></p>" +
        '<ul class="list">' + loose.map(function (x) { return oneRule(x.e, x.f, P.brains.length > 1); }).join("") + "</ul></div>"
      : "";
    return (cases.length ? '<ul class="list sp-cases">' + cases.map(function (C) { return useCase(P, C); }).join("") + "</ul>" : "") + blockLoose;
  }
  function oneFeature(P, cases, loose) {
    var openItem = openOf(P.id) || !!S.q.trim();
    var vs = liveItem(P), ns = looseLive(P).length;
    var met = vs.filter(function (C) { return C.status === "met"; }).length;
    var noTest = vs.filter(function (C) { return inGroup(C, "sintest"); }).length;
    var wrong = vs.filter(isWrong).length;
    var chips = (vs.length ? '<span class="chip">' + pl(vs.length, "use case", "use cases", "caso de uso", "casos de uso") + "</span>" +
        '<span class="chip sp-ok">' + L(met + " fulfilled", met + " cumplido" + (met === 1 ? "" : "s")) + "</span>" +
        (noTest ? '<span class="chip sp-notice">' + L(noTest + " untested", noTest + " sin test") + "</span>" : "") +
        (wrong ? '<span class="chip sp-missing">' + L(wrong + " marked as wrong", wrong + " marcado" + (wrong === 1 ? "" : "s") + " como mal") + "</span>" : "") : "") +
      (ns ? '<span class="chip sp-notice">' + pl(ns, "rule without a use case", "rules without a use case", "regla sin caso de uso", "reglas sin caso de uso") + "</span>" : "") +
      P.brains.map(function (c) { return '<span class="chip sp-brain' + (chosen(c) ? "" : " outside") + '"' + (chosen(c) ? "" : ' title="' + L("Outside the chosen brains", "Fuera de los cerebros elegidos") + '"') + ">" + esc(c) + "</span>"; }).join("");
    var bodyContent = "";
    if (openItem) {
      bodyContent = '<div class="sp-body">' + (P.summary ? '<p class="sp-summary">' + esc(P.summary) + ' <a href="#/f/' + esc(P.cards[0].id) + '">' + L("See the feature", "Ver la funcionalidad") + "</a></p>" : "") + casesAndLoose(P, cases, loose) + "</div>";
    }
    return '<section class="sp-feat' + (openItem ? " open" : "") + '" id="sp-' + esc(P.id) + '">' +
      '<button type="button" class="sp-toggle" data-action="open" data-k="' + esc(P.id) + '" aria-expanded="' + openItem + '"><span class="sp-arrow">' + (openItem ? "▾" : "▸") + '</span><span><small class="sp-eyebrow">' + L("Feature", "Funcionalidad") + "</small><h3>" + esc(P.name) + "</h3></span></button>" +
      '<div class="chips">' + chips + "</div>" + bodyContent + "</section>";
  }

  // ---------- Those with no specification at all ----------
  function noNone(list) {
    if (!list.length) return "";
    var tc = function (P) { return P.cards.reduce(function (n, f) { return n + totalCases(f); }, 0); };
    var order = list.slice().sort(function (a, b) { return tc(b) - tc(a) || (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1); });
    return '<section class="sp-feat"><div class="sp-heading"><h3>' + L("No use cases or rules (", "Sin casos de uso ni reglas (") + list.length + ")</h3>" + buttonRequest("write|", "write", order, L("Request them all", "Pedir todas")) + "</div>" +
      "<p><small>" + L("Nobody has written yet what can be done with these features. The agent deduces it from the code and the tests; the ones with more tests go first.", "Nadie escribió todavía qué se puede hacer con estas funcionalidades. Las deduce el agente del código y de los tests; las que más tests tienen van primero.") + "</small></p>" +
      '<ul class="list">' + order.map(function (P) {
        var n = tc(P);
        return '<li class="sp-row" data-spot="p|' + esc(P.id) + '"><span><a href="#/f/' + esc(P.cards[0].id) + '">' + esc(P.name) + "</a> <small>" + (n ? pl(n, "test case", "test cases", "caso de test", "casos de test") : L("no tests", "sin tests")) + " · " + esc(P.brains.join(", ")) + "</small></span>" +
          buttonRequest("write|" + P.id, "write", [P], L("Request", "Pedir")) + "</li>";
      }).join("") + "</ul></section>";
  }

  // ---------- Page ----------
  // Several at once; the choice is saved in this browser for next time.
  function selectorOfBrains() {
    if (WITH_CARDS.length < 2) return "";
    var button = function (c) {
      var on = SEL.indexOf(c) >= 0;
      return '<button type="button" class="sp-brain-btn' + (on ? " on" : "") + '" data-action="brain" data-k="' + esc(c) + '" aria-pressed="' + on + '">' + (on ? "✔ " : "") + esc(c) + "</button>";
    };
    return '<div class="sp-brains" role="group" aria-label="' + L("Brains you follow", "Cerebros que seguís") + '"><span class="lbl">' + L("Brains you follow", "Cerebros que seguís") + "</span>" +
      '<button type="button" class="sp-brain-btn' + (SEL.length ? "" : " on") + '" data-action="brain" data-k="" aria-pressed="' + !SEL.length + '">' + L("All", "Todos") + "</button>" + WITH_CARDS.map(button).join("") +
      "<small>" + (SEL.length
        ? L("You see " + esc(SEL.join(", ")) + ": use cases only count what's in " + (SEL.length === 1 ? "that brain" : "those brains") + ". It's saved for next time.", "Ves " + esc(SEL.join(", ")) + ": los casos cuentan solo lo de " + (SEL.length === 1 ? "ese cerebro" : "esos cerebros") + ". Queda guardado para la próxima vez.")
        : L("Choose the brains you care about: it's saved for next time.", "Elegí los cerebros que te importan: queda guardado para la próxima vez.")) + "</small></div>";
  }
  // Everything marked as wrong, cases and rules, to pass it to the agent.
  function wrongOnes() {
    var out = [];
    allCases().forEach(function (x) {
      if (x[1].problems.length) out.push(x);
      x[1].legs.forEach(function (p) { p.rules.forEach(function (e) { if (e.problem) out.push({ p: e.problem, e: e, f: p.f }); }); });
    });
    return out;
  }
  var worstFirst = function (a, b) { return (b.problems.length ? 1 : 0) - (a.problems.length ? 1 : 0) || WEIGHT[a.status] - WEIGHT[b.status] || missingOfBusiness(b) - missingOfBusiness(a); };
  var untestedFirst = function (a, b) { return (a.e.tests.length ? 1 : 0) - (b.e.tests.length ? 1 : 0); };
  function here() { return AT ? PRODUCT.filter(function (P) { return P.id === AT.id; })[0] || null : null; }
  function list() {
    if (HOST) {
      var P = here();
      return P ? casesAndLoose(P, P.cases.filter(function (C) { return C.legs.length && (!AT.k || C.k === AT.k); }).sort(worstFirst), AT.k ? [] : P.loose.slice().sort(untestedFirst)) : "";
    }
    var xs = fl.filter(), noFilter = !fl.active().length, byP = {}, rows = [];
    xs.forEach(function (it) {
      var k = it.P.id;
      if (!byP[k]) { byP[k] = [it.P, [], []]; rows.push(byP[k]); }
      if (it.C) byP[k][1].push(it.C); else byP[k][2].push(it.x);
    });
    rows.forEach(function (x) { x[1].sort(worstFirst); x[2].sort(untestedFirst); });
    rows.sort(function (a, b) {
      var pa = pending(a[0]), pb = pending(b[0]);
      return pb[0] - pa[0] || pb[1] - pa[1] || pb[2] - pa[2] || (a[0].name.toLowerCase() < b[0].name.toLowerCase() ? -1 : 1);
    });
    var emptyItem = noFilter ? visible().filter(function (P) { return !withSpecs(P); }) : [];
    if (!rows.length && !emptyItem.length) return fl.empty(items());
    var fix = S.group === "problem" && xs.some(function (it) { return it.C; })
      ? '<div class="sp-loose"><div class="sp-heading"><p>' + L("Pass what you marked to the agent so it fixes it.", "Pasale al agente lo que marcaste para que lo corrija.") + "</p>" + buttonRequest("fix|", "fix", wrongOnes(), L("Request the fix", "Pedir la corrección")) + "</div></div>"
      : "";
    var allOpen = rows.length && rows.every(function (x) { return openOf(x[0].id); });
    return (rows.length ? fl.result(xs, L(" in ", " en ") + pl(rows.length, "feature", "features", "funcionalidad", "funcionalidades") + L(". What's missing most, first.", ". Lo que más falta, primero."), '<button type="button" class="button" data-action="all">' + (allOpen ? L("Collapse all", "Plegar todas") : L("Expand all", "Desplegar todas")) + "</button>") : "") +
      fix + rows.map(function (x) { return oneFeature(x[0], x[1], x[2]); }).join("") + noNone(emptyItem);
  }
  var AS = function () { return '<p class="subtitle">' + L("What someone can do with each product feature, and whether it's fulfilled: the code that does it and the test that verifies it, in each brain. Each use case is made of plain-language rules. The agent deduces them by reading the code and the tests; you mark what's wrong and the agent fixes it.", "Qué puede hacer alguien con cada funcionalidad del producto, y si está cumplido: el código que lo hace y el test que lo verifica, en cada cerebro. Cada caso de uso se arma con reglas en llano. Los deduce el agente leyendo el código y los tests; vos marcás lo que está mal y el agente lo corrige.") + "</p>"; };
  function notice() {
    var out = "";
    if (!ED) out += '<p class="notice">' + L("This page is read-only. To mark a use case as wrong, open it with <code>flowbrain viewer --serve</code> (or from the menu, «Open the viewer»).", "Esta página es de solo lectura. Para marcar un caso de uso como mal, abrila con <code>flowbrain viewer --serve</code> (o desde el menú, «Abrir el visor»).") + "</p>";
    var n = allLoose().length, cs = allCases().length;
    if (n) {
      var withLoose = visible().filter(function (P) { return P.loose.length; });
      out += '<div class="notice sp-group" id="sp-group"><p>' + L(
        (cs ? "There " + (n === 1 ? "is " : "are ") : "There are no use cases yet: there " + (n === 1 ? "is " : "are ")) + plural(n, "written rule", "written rules") + " the agent didn't group into use cases" + (cs ? "" : " (what someone does: «Vote for the best player of the match»)") + ". Ask it to group them; it doesn't change what's written, it only organizes it.",
        (cs ? "Hay " : "Todavía no hay casos de uso: hay ") + plural(n, "regla escrita", "reglas escritas") + " que el agente no agrupó en casos de uso" + (cs ? "" : " (lo que alguien hace: «Votar al mejor jugador del partido»)") + ". Pedile que las agrupe; no cambia lo escrito, solo lo ordena.") + "</p>" +
        buttonRequest("group|", "group", withLoose, L("Request grouping them all", "Pedir que agrupe todas")) + "</div>";
    }
    var fs = linkable(), nt = 0, ne = 0;
    fs.forEach(function (f) { nt += f.loose.tests.length; ne += f.loose.entries.length; });
    if (fs.length) out += '<div class="notice sp-group"><p>' + L(outside(nt, ne) + " of " + plural(fs.length, "feature", "features") + " already exist and are in no use case. The agent joins them to the ones there are, or says they are technical; it never creates new ones. Each feature lists them in its Tests tab.",
      outside(nt, ne) + " de " + plural(fs.length, "funcionalidad", "funcionalidades") + " ya existen y no están en ningún caso de uso. El agente los vincula a los que hay, o dice que son técnicos; nunca crea casos nuevos. Cada funcionalidad los lista en su pestaña Pruebas.") + "</p>" +
      buttonRequest("link|", "link", fs, L("Request linking them all", "Pedir que los vincule todos")) + "</div>";
    return out;
  }
  // ---------- What you have to do: each pending item with its count and the button that shows it ----------
  var TODO = false;
  function thatDo() {
    var cs = allCases(), loose = allLoose().length, wrong = 0, business = 0, product = 0;
    cs.forEach(function (x) {
      if (isWrong(x[1])) wrong++;
      x[1].legs.forEach(function (p) { p.rules.forEach(function (e) { if (unverified(e)) { if (e.type === "business") business++; else product++; } }); });
    });
    if (!cs.length && !loose) return "";
    var stepData = function (done, title, detail, action, k) {
      return '<li class="' + (done ? "done" : "") + '"><div><b>' + (steps.length + 1) + ". " + (done ? "✔ " : "") + title + "</b>" + (detail ? "<small>" + detail + "</small>" : "") + "</div>" +
        (!done && action ? '<button type="button" class="button" data-action="' + action + '" data-k="' + esc(k || "") + '">' + L("View", "Ver") + "</button>" : "") + "</li>";
    };
    var steps = [];
    if (loose) steps.push(stepData(false, L("Ask it to group " + plural(loose, "loose rule", "loose rules") + " into use cases", "Pedir que agrupe " + plural(loose, "regla suelta", "reglas sueltas") + " en casos de uso"), L("They're written but it's not known which action they belong to.", "Están escritas pero no se sabe a qué acción pertenecen."), "go-group"));
    steps.push(stepData(!wrong, wrong ? L("Pass " + plural(wrong, "use case", "use cases") + " marked as wrong to the agent", "Pasarle al agente " + plural(wrong, "caso marcado", "casos marcados") + " como mal") : L("Nothing marked as wrong", "Nada marcado como mal"), wrong ? L("It fixes it and removes the mark.", "Lo corrige y saca la marca.") : "", "group", "problem"));
    steps.push(stepData(!business && !product, business || product ? L("Request the missing tests", "Pedir los tests que faltan") : L("Every rule has its test or is tested by hand", "Cada regla tiene su test o se prueba a mano"),
      business || product
        ? L([business ? plural(business, "business rule", "business rules") : "", product ? plural(product, "screen rule", "screen rules") : ""].filter(Boolean).join(" and ") + " untested." + (business && product ? " Start with the business ones: if they break, nobody finds out." : "") + " The ones tested by hand, mark them with «Doesn't need a test».",
          [business ? plural(business, "regla de negocio", "reglas de negocio") : "", product ? plural(product, "regla de pantalla", "reglas de pantalla") : ""].filter(Boolean).join(" y ") + " sin test." + (business && product ? " Empezá por las de negocio: si se rompen, nadie se entera." : "") + " Las que se prueban a mano, marcalas con «No necesita test».")
        : "", "group", "sintest"));
    steps.push(stepData(false, L("Read the use cases and mark what's wrong", "Leer los casos de uso y marcar lo que está mal"), L("If a name, a rule, a file or a test isn't what the product does: «This is wrong».", "Si un nombre, una regla, un archivo o un test no es lo que hace el producto: «Esto está mal»."), "group", ""));
    var left = steps.filter(function (x) { return x.indexOf('<li class="done"') < 0; }).length;
    return '<details class="sp-todo"' + (TODO ? " open" : "") + '><summary data-action="todo"><h2>' + L("What you need to do", "Qué te toca hacer") + "</h2> <small>" + pl(left, "step", "steps", "paso", "pasos") + "</small></summary><ol>" + steps.join("") + "</ol></details>";
  }
  // What someone had unfolded stays so when it is painted again.
  function keeping(paint) {
    var box = HOST || root, ids = [];
    if (!box.querySelectorAll) { paint(); return; }
    box.querySelectorAll("details.sp-rules[open]").forEach(function (d) { var c = d.closest(".sp-case"); if (c) ids.push(c.id); });
    paint();
    ids.forEach(function (id) { var c = elem(id), d = c && c.querySelector("details.sp-rules"); if (d) d.open = true; });
    if (blocks) blocks.place();
  }
  function paintList() { var e = elem("sp-list"); if (e) keeping(function () { e.innerHTML = list(); }); }
  function paintAll() { keeping(paintPage); }
  function paintPage() {
    if (HOST) { HOST.innerHTML = '<div id="sp-run">' + runBar() + '</div><div id="sp-list">' + list() + "</div>"; return; }
    if (!CARDS.length) {
      root.innerHTML = "<h1>" + L("Specifications", "Especificaciones") + "</h1>" + '<p class="notice">' + L("There are no features, so there are no use cases. First the product features are deduced: <code>/flowbrain-features</code> in the agent (or <code>flowbrain feature --guide</code>).", "No hay funcionalidades, así que no hay casos de uso. Primero se deducen las funcionalidades del producto: <code>/flowbrain-features</code> en el agente (o <code>flowbrain feature --guide</code>).") + "</p>";
      return;
    }
    var exists = allCases().length || allLoose().length;
    var nothing = !exists
      ? '<p class="notice">' + L("There are no use cases or written rules yet", "Todavía no hay casos de uso ni reglas escritas") + (SEL.length ? L(" in ", " en ") + esc(SEL.join(", ")) : "") + L(". They're saved in each feature's page and the agent deduces them: request them below («Request») and send them from the request panel, or run <code>/flowbrain-specs</code>.", ". Se guardan en la página de cada funcionalidad y las deduce el agente: pedilas abajo («Pedir») y mandalas desde el panel del pedido, o corré <code>/flowbrain-specs</code>.") + "</p>"
      : "";
    var head = '<div class="sp-title"><h1>' + L("Specifications", "Especificaciones") + "</h1></div>" + AS() + notice() + (WITH_CARDS.length > 1 ? selectorOfBrains() : "") + '<div id="sp-run">' + runBar() + "</div>" + thatDo() +
      (exists ? fl.html() + (allCases().length ? "" : '<p class="fd-note">' + L("There are no use cases yet: the numbers count rules.", "Todavía no hay casos de uso: los números cuentan reglas.") + "</p>") : "") + nothing;
    root.innerHTML = head + '<div id="sp-list">' + list() + "</div>";
    if (FOCUS) { var s = elem("sp-" + FOCUS); FOCUS = null; if (s && s.scrollIntoView) { s.scrollIntoView(); } }
  }
  function refresh(all) { save(); if (all) paintAll(); else paintList(); }
  function request(bodyContent) {
    return fetch("/api/edit", { method: "POST", headers: { "content-type": "application/json", "x-flowbrain-token": ED.token }, body: JSON.stringify(bodyContent) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || L("the server responded ", "el servidor respondió ") + r.status); return j; }); });
  }
  function findCase(k) { var out = null; PRODUCT.forEach(function (P) { P.cases.forEach(function (C) { if (C.k === k) out = [P, C]; }); }); return out; }
  // Marks (or unmarks, with empty text) the case on each brain's page where it is, one after the other.
  // done(message, failed): another screen asked for it (Changes) and says it there.
  function markItem(k, text, done) {
    var pc = findCase(k);
    if (!pc || busy || !ED) return;
    var C = pc[1], facts = [];
    busy = true; MSG = { k: k, text: L("Saving…", "Guardando…") }; paintList();
    var chain = Promise.resolve();
    C.allItem.forEach(function (p) {
      chain = chain.then(function () {
        return request({ type: "case", brain: p.brain, feature: local(p.f.id, p.f.id), id: C.id, problem: text || null }).then(function () {
          facts.push(p.brain);
          (p.f.cases || []).forEach(function (c) { if (c.id !== C.id) return; if (text) c.problem = text; else delete c.problem; });
          // What was approved stops being so: the agent is going to change it.
          if (text) p.rules.forEach(function (e) { if (e.status === "confirmed") e.status = "proposed"; });
        });
      });
    });
    chain.then(function () {
      busy = false; EDITS = null; DRAFT = "";
      ITEMS = null; PRODUCT = choose(build());
      MSG = { k: k, text: text
        ? L("Marked as wrong in " + facts.join(", ") + ". The agent fixes it with /flowbrain-specs: request the fix from «Marked as wrong».", "Quedó marcado como mal en " + facts.join(", ") + ". El agente lo corrige con /flowbrain-specs: pedí la corrección desde «Marcados como mal».")
        : L("The mark was removed in " + facts.join(", ") + ".", "Se le sacó la marca en " + facts.join(", ") + ".") };
      paintAll();
      if (done) done(MSG.text, false);
    }).catch(function (e) {
      busy = false; ITEMS = null; PRODUCT = choose(build());
      MSG = { k: k, text: (facts.length ? L("Saved in " + facts.join(", ") + " but failed in the rest: ", "Se guardó en " + facts.join(", ") + " pero falló en el resto: ") : "") + e.message, error: true };
      paintAll();
      if (done) done(MSG.text, true);
    });
  }
  // "It's right": a person approves the rules they read (status: confirmed), or takes it back. ks: only those rules
  // ("<card>|<rule>"); without it, all of the case in the chosen brains. One write per page.
  function confirmCase(k, on, ks, done) {
    var pc = findCase(k);
    if (!pc || busy || !ED) return;
    var C = pc[1], chain = Promise.resolve();
    busy = true; MSG = { k: k, text: L("Saving…", "Guardando…") }; paintList();
    (ks ? C.allItem : C.legs).forEach(function (p) {
      var mine = p.rules.filter(function (e) { return (!ks || ks.indexOf(key(p.f, e)) >= 0) && (e.status === "confirmed") !== on; });
      if (mine.length) chain = chain.then(function () {
        return request({ type: "spec", brain: p.brain, feature: local(p.f.id, p.f.id), ids: mine.map(function (e) { return e.id; }), status: on ? "confirmed" : "proposed" }).then(function () { mine.forEach(function (e) { e.status = on ? "confirmed" : "proposed"; }); });
      });
    });
    chain.then(function () { return [on ? L("Saved as reviewed: you said it's right.", "Quedó como revisado: dijiste que está bien.") : L("It's no longer marked as reviewed.", "Ya no figura como revisado."), false]; }, function (e) { return [e.message, true]; }).then(function (m) {
      busy = false; ITEMS = null; PRODUCT = choose(build());
      MSG = { k: k, text: m[0], error: m[1] };
      paintAll();
      if (done) done(m[0], m[1]);
    });
  }

  // ---------- Requested tests: the "test" type of the agent request (viewer-request, dec. 229) ----------
  // "Request the test" (of a rule, of a brain's row or of a case) adds rules to the request; nothing is sent until
  // "Request all". The list, the panel, the run and its progress belong to the component; here, what a rule is and what came back.
  // DECIDED: what was decided about each finding without reloading.
  var DECIDED = {};
  var keyOfEntry = function (x) { return x.brain + "|" + x.feature + "|" + x.rule; };

  // The rule as the agent reads it (brain, feature, case, id, type, text and the file that satisfies it): in English only.
  function lineOfRule(x) {
    return "- Brain " + x.brain + ", " + x.feature + " (" + x.funcName + ")" + (x.case ? ", use case " + x.case + " (" + x.caseName + ")" : "") + ", rule " + x.rule + " [" + x.type + "]: " + x.text +
      (x.files.length ? " Fulfilled by: " + x.files.join(", ") + "." : " It doesn't say which file fulfills it: find it first.") + (x.proof || "");
  }
  // A rule that already has tests is asked for to know whether they notice: what there is, and the breaks nobody noticed.
  function proofLine(e, f) {
    var lost = e.broken.length ? " Its page cites this, which is not in the code: " + e.broken.map(function (r) { return local(r, f.id); }).join("; ") + ". If a test, write it with that name if nothing else covers the rule; if it only moved or was renamed, cite where it is now." : "";
    if (!e.tests.length) return lost;
    var out = lost + " It already has tests: " + e.tests.map(function (t) { return local(t.file, f.id) + (t.case ? "::" + t.case : ""); }).join("; ") + ".", xs = proofsOf(f, e);
    var deafOnes = xs.filter(function (x) { return x.r && !x.r.old && (x.r.verdict === "missed" || x.r.verdict === "not_reached"); });
    if (deafOnes.length) out += " FlowBrain broke the rule and they still passed" + (deafOnes.some(function (x) { return x.r.verdict === "not_reached"; }) ? " (some never run that file)" : "") + ": " + deafOnes.map(function (x) { return JSON.stringify({ file: local(x.b.file, f.id), find: x.b.find, replace: x.b.replace, what: x.b.what }); }).join(" ") + ". Write or strengthen a test that fails with that change (outcome a).";
    else out += " Give its breaks" + (xs.length ? ", different from these, which could not be used: " + xs.map(function (x) { return JSON.stringify({ find: x.b.find, why: x.r && x.r.why || "" }); }).join(" ") : "") + ".";
    return out.length > 2800 ? out.slice(0, 2800) + "…" : out;
  }
  // The request item: { type: "test", k: "<card>|<rule>", brain, repo, data: the rule as the card shows it }.
  function entryOf(e, f) {
    var C = caseOfRule(f, e), files = e.files.map(function (a) { return local(a, f.id); }), repo = files.length ? files[0].split(":")[0] : "";
    var x = { k: f.id + "|" + e.id, brain: brainOf(f.id), feature: local(f.id, f.id), funcName: name(f.id), rule: e.id, type: e.type, text: e.text, case: C ? C.id : "", caseName: C ? C.name : "", files: files, repo: /^repo-/.test(repo) ? repo : null };
    x.proof = proofLine(e, f);
    x.line = lineOfRule(x);
    return { type: "test", k: x.k, brain: x.brain, repo: x.repo, data: x };
  }
  // Business ones first: they are the hardest to notice when they break without warning.
  var businessFirst = function (a, b) { return (a.type === "business" ? 0 : 1) - (b.type === "business" ? 0 : 1); };

  // ---- the .md: what is handed to any agent with access to the repo ----
  // They are instructions for the model, like the guide it carries (FLOWBRAIN_TESTS_GUIDE): in English only.
  function mdOfList(xs) {
    var byRepo = {}, order = [], guide = String(window.FLOWBRAIN_TESTS_GUIDE || "").replace(/^---\n[\s\S]*?\n---\n/, "");
    xs.forEach(function (x) { var r = x.repo || "brain " + x.brain; if (!byRepo[r]) { byRepo[r] = []; order.push(r); } byRepo[r].push(x); });
    var brains = []; xs.forEach(function (x) { if (brains.indexOf(x.brain) < 0) brains.push(x.brain); });
    var neg = xs.filter(function (x) { return x.type === "business"; }).length;
    var out = ["# Tests requested from FlowBrain", "",
      plIn(xs.length, "rule", "rules") + " (" + neg + " business, " + (xs.length - neg) + " screen) in " + plIn(order.length, "repo", "repos") + ". The business ones go first.", "",
      "> **You need an agent with access to the repo** (Claude Code, Codex, Gemini CLI, OpenCode…): it has to read the code and run the tests. A web chat won't do: it can't do either.", "",
      "Open your agent in the project folder and pass it this whole file.", "",
      "## The guide", "", guide.replace("$ARGUMENTS", "The rules to resolve are further below, in «The rules»; the wrap-up, in «When done».").trim(), "", "## The rules", ""];
    order.forEach(function (r) {
      out.push("### " + r + " (" + byRepo[r].length + ")", "");
      byRepo[r].forEach(function (x) { out.push(lineOfRule(x)); });
      out.push("");
    });
    out.push("## When done", "",
      "1. Record each result in its feature page, \u0060.flowbrain/<brain>/product/<feature>.md\u0060: the tests of a and b in the rule's \u0060tests:\u0060 (\u0060repo:path::test case name\u0060); those of c and d in \u0060hallazgo:\u0060 (\u0060resultado\u0060, \u0060hoy\u0060, \u0060cambio\u0060, \u0060test\u0060).",
      "2. Compile each brain: \u0060flowbrain compile --brain <brain>\u0060 (" + brains.map(function (c) { return "\u0060" + c + "\u0060"; }).join(", ") + ").",
      "3. Verify with \u0060flowbrain specs <feature> --brain <brain>\u0060: the rules with a test are no longer untested nor in \u0060rotos\u0060; the findings show with \u0060flowbrain specs --findings\u0060.",
      "4. Don't modify the product code or leave a failing test in the repo. Don't commit: the changes stay for review.", "");
    return out.join("\n");
  }
  var download = function (file, text) { return PD.download(file, text); };


  // ---- what was left unresolved with a test: findings (c and d) ----
  // From the pages (those already there on opening) and, while the page is not reloaded, from what just came back from the run.
  function keyOfCard(brain, feature, rule) { return brain + "/" + feature + "|" + rule; }
  function findings() {
    var por = {}, order = [];
    CARDS.forEach(function (f) { specs(f).forEach(function (e) { if (e.finding) { var k = f.id + "|" + e.id; por[k] = { k: k, f: f, e: e, h: e.finding }; order.push(k); } }); });
    var LT = PD.run("test");
    if (LT) JOBS.forEach(function (t) {
      if (t.run !== LT.id) return;
      (t.results || []).forEach(function (r) {
        if (r.result !== "c" && r.result !== "d") return;
        var k = keyOfCard(r.brain, r.feature, r.rule);
        if (por[k]) return;
        var pair = findRule(k);
        if (!pair) return;
        por[k] = { k: k, f: pair[1], e: pair[0], h: { result: r.result === "c" ? "code_does_not_comply" : "not_testable", today: r.today, change: r.change, test: r.test } };
        order.push(k);
      });
    });
    return order.map(function (k) {
      var x = por[k], d = DECIDED[k] !== undefined ? DECIDED[k] : x.h.decision;
      return { k: k, f: x.f, e: x.e, h: x.h, decision: d || "" };
    });
  }
  var toDecide = function (hs) { return hs.filter(function (x) { return x.h.result === "code_does_not_comply" && !x.decision; }); };
  var ruleWrong = function (hs) { return hs.filter(function (x) { return x.decision === "rule_wrong"; }); };
  var forDevelopment = function (hs) { return hs.filter(function (x) { return x.decision === "code_wrong" || (x.h.result === "not_testable" && x.decision !== "rule_wrong"); }); };
  // For development: read by a person (tickets), in their language.
  function mdDevelopment() {
    var hs = forDevelopment(findings());
    var out = [L("# For development", "# Para desarrollo"), "", L(plural(hs.length, "rule", "rules") + " that couldn't be closed with a test and need work in the code. They come from FlowBrain: each one says what the code does today, what should change and, if there is one, the test that proves it.", plural(hs.length, "regla", "reglas") + " que no se pudieron cerrar con un test y necesitan trabajo en el código. Salen de FlowBrain: cada una dice qué hace hoy el código, qué habría que cambiar y, si hay, el test que lo demuestra."), ""];
    hs.forEach(function (x, i) {
      var h = x.h, ca = caseOfRule(x.f, x.e);
      out.push("## " + (i + 1) + ". " + x.e.text, "",
        L("- **Brain:** ", "- **Cerebro:** ") + brainOf(x.f.id), L("- **Feature:** ", "- **Funcionalidad:** ") + name(x.f.id) + " (\u0060" + local(x.f.id, x.f.id) + "\u0060)" + (ca ? L("\n- **Use case:** ", "\n- **Caso de uso:** ") + ca.name : ""), L("- **Rule:** ", "- **Regla:** ") + "\u0060" + x.e.id + "\u0060 [" + x.e.type + "]",
        L("- **Result:** ", "- **Resultado:** ") + (h.result === "code_does_not_comply" ? L("the code doesn't fulfill the rule (a person confirmed it)", "el código no cumple la regla (una persona lo confirmó)") : L("it can't be tested without touching the code", "no se puede testear sin tocar el código")));
      if (x.e.files.length) out.push(L("- **File:** ", "- **Archivo:** ") + x.e.files.map(function (a) { return "\u0060" + local(a, x.f.id) + "\u0060"; }).join(", "));
      out.push("");
      if (h.today) out.push(L("**What the code does today:** ", "**Qué hace hoy el código:** ") + h.today, "");
      out.push("**" + (h.result === "code_does_not_comply" ? L("What should change", "Qué habría que cambiar") : L("Minimal change to be able to test it", "Ajuste mínimo para poder testearla")) + ":** " + h.change, "");
      if (h.test) out.push(L("**Test that proves it** (it's not in the repo: it fails until the code is fixed):", "**Test que lo demuestra** (no está en el repo: falla hasta que se corrija el código):"), "", "\u0060\u0060\u0060", h.test, "\u0060\u0060\u0060", "");
    });
    return out.join("\n");
  }
  function decide(k, decision) {
    var hs = findings(), x = null; hs.forEach(function (y) { if (y.k === k) x = y; });
    if (!x || busy || !ED) return;
    busy = true; PD.notice({ note: L("Saving the decision in the page of " + brainOf(x.f.id) + "…", "Guardando la decisión en la página de " + brainOf(x.f.id) + "…") });
    request({ type: "decision", brain: brainOf(x.f.id), feature: local(x.f.id, x.f.id), id: x.e.id, decision: decision || null }).then(function () {
      busy = false; DECIDED[k] = decision || "";
      if (x.e.finding) { if (decision) x.e.finding.decision = decision; else delete x.e.finding.decision; }
      PD.notice(null);
    }).catch(function (err) { busy = false; PD.notice({ error: err.message }); });
  }
  // ---- what came back from the run ----
  function summaryOfRun(ts) {
    var rs = []; ts.forEach(function (t) { rs = rs.concat(t.results || []); });
    var n = function (r) { return rs.filter(function (x) { return x.result === r; }).length; };
    var sin = 0; ts.forEach(function (t) { sin += (t.noResult || []).length; });
    var cost = 0; ts.forEach(function (t) { cost += t.costUsd || 0; });
    return { rs: rs, to: n("a"), b: n("b"), c: n("c"), d: n("d"), sin: sin, cost: cost, failed: ts.filter(function (t) { return t.status === "failure"; }).length, cancelled: ts.filter(function (t) { return t.status === "cancelled"; }).length };
  }
  // The files an explanation names read as code, not as part of the sentence.
  function withPaths(t) { return esc(t).replace(/(^|[\s(])((?:[\w.-]+:)?(?:[\w.@\[\]-]+\/)+[\w.@\[\]-]+\.\w+(?:#L\d+(?:-L?\d+)?)?)/g, "$1<code>$2</code>"); }
  function htmlFinding(x, withButtons) {
    var h = x.h, ca = caseOfRule(x.f, x.e), d = x.decision;
    var buttons = withButtons && ED
      ? '<div class="fd-action"><button type="button" class="button" data-action="rule-wrong" data-k="' + esc(x.k) + '"' + (busy ? " disabled" : "") + ">" + L("The rule is wrong", "La regla está mal") + '</button><button type="button" class="button" data-action="code-wrong" data-k="' + esc(x.k) + '"' + (busy ? " disabled" : "") + ">" + L("The code is wrong", "El código está mal") + "</button></div>"
      : withButtons ? '<p class="fd-note">' + L("To decide, open the viewer with <code>flowbrain viewer --serve</code>.", "Para decidir, abrí el visor con <code>flowbrain viewer --serve</code>.") + "</p>"
      : ED && d ? '<div class="fd-action"><button type="button" class="button small" data-action="undo" data-k="' + esc(x.k) + '"' + (busy ? " disabled" : "") + ">" + L("Decide again", "Volver a decidir") + "</button></div>" : "";
    var said = function (label, text) { return '<div class="sp-said"><span class="lbl">' + label + "</span><p>" + withPaths(text) + "</p></div>"; };
    return '<li class="sp-finding"><p class="sp-where">' + [TYPE[x.e.type] || x.e.type, brainOf(x.f.id), name(x.f.id) + (ca ? " › " + ca.name : "")].map(esc).join(" · ") + '</p><p class="sp-text">' + esc(x.e.text) + "</p>" +
      (h.today ? said(L("The code today", "Hoy el código"), h.today) : "") +
      said(h.result === "code_does_not_comply" ? L("What should change", "Habría que cambiar") : L("Minimal change", "Ajuste mínimo"), h.change) +
      (h.test ? '<details class="tf"><summary>' + L("The test that proves it", "El test que lo demuestra") + '</summary><pre class="sp-test">' + esc(h.test) + "</pre></details>" : "") + buttons + "</li>";
  }
  function htmlResults() {
    var hs = findings(), LT = PD.run("test"), ts = LT ? PD.batches(LT) : [], R = LT ? summaryOfRun(ts) : null;
    var check = R ? R.rs.filter(function (r) { return r.result === "a" || r.result === "b"; }) : [];
    var dec = toDecide(hs), wrong = ruleWrong(hs), dev = forDevelopment(hs), out = "";
    var section = function (title, n, help, bodyContent, action) { return '<section class="sp-res"><div class="sp-heading"><h3>' + title + ' <span class="chip">' + n + "</span></h3>" + (action || "") + "</div>" + (help ? "<small>" + help + "</small>" : "") + bodyContent + "</section>"; };
    if (R) out += section(L("Verified", "Verificadas"), check.length, L("They have a passing test: a new one (a) or one that already existed (b).", "Tienen un test que pasa: uno nuevo (a) o uno que ya existía (b)."),
      check.length ? '<ul class="list">' + check.map(function (r) { var pair = findRule(keyOfCard(r.brain, r.feature, r.rule)); return '<li class="sp-check"><p class="sp-text">' + esc(pair ? pair[0].text : r.rule) + ' <span class="chip">' + (r.result === "a" ? L("New test", "Test nuevo") : L("Already had a test", "Ya tenía test")) + "</span></p><small>" + (r.tests || []).map(function (t) { return "<code>" + esc(t) + "</code>"; }).join(" ") + "</small></li>"; }).join("") + "</ul>" : "<p><small>" + L("None in this request.", "Ninguna en este pedido.") + "</small></p>");
    if (dec.length || R) out += section(L("To decide", "Para decidir"), dec.length, L("The code doesn't fulfill the rule. Is the rule wrong or is the code wrong?", "El código no cumple la regla. ¿Está mal la regla o está mal el código?"), dec.length ? '<ul class="list">' + dec.map(function (x) { return htmlFinding(x, true); }).join("") + "</ul>" : "<p><small>" + L("Nothing to decide.", "Nada por decidir.") + "</small></p>");
    if (wrong.length) out += section(L("The rule gets fixed", "La regla se corrige"), wrong.length, L("You said the rule is wrong: the agent fixes it with <code>/flowbrain-specs</code>.", "Dijiste que la regla está mal: la corrige el agente con <code>/flowbrain-specs</code>."), '<ul class="list">' + wrong.map(function (x) { return htmlFinding(x, false); }).join("") + "</ul>",
      buttonRequest("fix|rules", "fix", wrong, L("Request the fix", "Pedir la corrección")));
    if (dev.length || R) out += section(L("For development", "Para desarrollo"), dev.length, L("The code is wrong, or it can't be tested without touching it. The agent never changes the product code.", "El código está mal, o no se puede testear sin tocarlo. El agente nunca cambia el código del producto."), dev.length ? '<ul class="list">' + dev.map(function (x) { return htmlFinding(x, false); }).join("") + "</ul>" : "<p><small>" + L("Nothing for development.", "Nada para desarrollo.") + "</small></p>",
      dev.length ? '<button type="button" class="button" data-action="download-development">' + L("Download .md for tickets", "Descargar .md para tickets") + "</button>" : "");
    return out;
  }
  // The "test" type in the agent request: how each rule looks, how it is sent and what comes back.
  PD.register("test", {
    get name() { return L("Tests", "Tests"); },
    unit: ["rule", "rules", "regla", "reglas"],
    root: root,
    keys: function (k) { return ofButton(k).map(function (it) { return it.k; }); },
    items: ofButton,
    repaint: function () { paintList(); },
    order: function (a, b) { return businessFirst(a.data, b.data); },
    summary: function (its) { var neg = its.filter(function (it) { return it.data.type === "business"; }).length; return [L(neg + " business (they go first) · " + (its.length - neg) + " screen", neg + " de negocio (van primero) · " + (its.length - neg) + " de pantalla"), PD.whereWritten ? PD.whereWritten(its) : ""]; },
    cost: function (mo) { return typeof mo.costByRuleUsd === "number" ? mo.costByRuleUsd : null; },
    run: function (its) { return { type: "test", rules: its.map(function (it) { var x = it.data; return { brain: x.brain, feature: x.feature, rule: x.rule, repo: x.repo, line: lineOfRule(x) }; }) }; },
    md: { file: "requested-tests.md", text: function (its) { return mdOfList(its.map(function (it) { return it.data; })); } },
    // In a run, the rule is recognized by brain, feature and rule.
    key: function (it) { return keyOfEntry(it.data); },
    batch: { list: "rules", key: keyOfEntry },
    tracking: {
      get reindexing() { return L("Updating the index so the new tests count…", "Actualizando el índice para que los tests nuevos cuenten…"); },
      asking: function (n, repos) { return L("Requesting " + plural(n, "rule", "rules") + " in " + plural(repos, "repo", "repos") + " at once", "Pidiendo " + plural(n, "regla", "reglas") + " en " + plural(repos, "repo", "repos") + " a la vez"); },
      summary: function (ts) {
        var R = summaryOfRun(ts);
        return L(R.to + " verified with a new test · " + R.b + " already covered · " + R.c + " with code that doesn't fulfill it · " + R.d + " that can't be tested without touching code",
          R.to + " verificadas con un test nuevo · " + R.b + " ya cubiertas · " + R.c + " con el código que no la cumple · " + R.d + " que no se pueden testear sin tocar código");
      }
    },
    card: function (it) {
      var x = it.data;
      return '<p class="sp-text">' + esc(x.text) + '</p><div class="chips"><span class="chip ' + (x.type === "business" ? "sp-business" : "") + '" title="' + esc(THAT_IS[x.type] || "") + '">' + (x.type === "business" ? L("Business", "De negocio") : L("Screen", "De pantalla")) + "</span>" +
          (x.case ? '<span class="chip" title="' + L("Use case", "Caso de uso") + '">' + esc(x.caseName) + "</span>" : '<span class="chip">' + L("No use case", "Sin caso de uso") + "</span>") + '<span class="chip" title="' + L("Feature", "Funcionalidad") + '">' + esc(x.funcName) + '</span><span class="chip sp-brain" title="' + L("Brain", "Cerebro") + '">' + esc(x.brain) + "</span></div>" +
          '<small class="sp-file">' + (x.files.length ? L("Fulfilled by: ", "La cumple: ") + x.files.map(function (a) { return "<code>" + esc(a.replace(/#L\d+$/, "")) + "</code>"; }).join(" ") : L("Doesn't say which file fulfills it", "No dice qué archivo la cumple")) + "</small>";
    },
    // The "To review" stage of the "Agent" button (dec. 236): the results of the last run (verified, to decide, the
    // rule gets fixed and for development). What adds to the number is the rules to decide: they wait for the person.
    review: function () { return { n: toDecide(findings()).length, html: htmlResults(), loading: false }; },
    action: function (action, k) {
      if (action === "rule-wrong") decide(k, "rule_wrong");
      else if (action === "code-wrong") decide(k, "code_wrong");
      else if (action === "undo") decide(k, null);
      else if (action === "download-development") { if (!download(L("for-development.md", "for-development.md"), mdDevelopment())) PD.notice({ error: L("It couldn't be downloaded.", "No se pudo descargar.") }); }
      else return false;
      return true;
    }
  });
  // ---------- Group, write and fix: agent request types (dec. 230) ----------
  // Same as the tests: "Request" adds to the request and "Request all" sends them in a batch; the server splits them into runs,
  // compiles and looks in the pages at what ended up resolved (that leaves the list; the rest stays to request again).
  var chipBrain = function (x) { return '<span class="chip sp-brain" title="' + L("Brain", "Cerebro") + '">' + esc(x.brain) + "</span>"; };
  function registerPages(type, d) {
    PD.register(type, {
      get name() { return d.name(); },
      unit: d.unit,
      root: root,
      keys: function (k) { return ofButton(k).map(function (it) { return it.k; }); },
      items: ofButton,
      repaint: function () { paintList(); },
      summary: d.summary,
      order: d.order,
      cost: function (mo) { var c = mo.costByPageUsd; return c && typeof c[type] === "number" ? c[type] : null; },
      run: function (its) {
        return { type: type, items: its.map(function (it) {
          var x = it.data, o = { brain: x.brain, feature: x.feature, line: x.line };
          if (x.case) o.case = x.case; if (x.rule) o.rule = x.rule;
          return o;
        }) };
      },
      md: { file: d.file, text: function (its) { return mdOfPages(type, its); } },
      key: function (it) { return keyOfPage(it.data); },
      batch: { list: "items", key: keyOfPage },
      tracking: { asking: d.asking },
      card: d.card
    });
  }
  var FEAT = ["feature", "features", "funcionalidad", "funcionalidades"];
  registerPages("group", {
    name: function () { return L("Group into use cases", "Agrupar en casos de uso"); },
    unit: FEAT, file: "group-use-cases.md",
    summary: function (its) { var n = its.reduce(function (s, it) { return s + it.data.n; }, 0); return [pl(n, "rule without a use case", "rules without a use case", "regla sin caso de uso", "reglas sin caso de uso")]; },
    asking: function (n) { return L("Grouping the rules of " + plural(n, "feature", "features"), "Agrupando las reglas de " + plural(n, "funcionalidad", "funcionalidades")); },
    card: function (it) {
      var x = it.data;
      return '<p class="sp-text">' + esc(x.name) + '</p><div class="chips"><span class="chip sp-notice">' + pl(x.n, "rule without a use case", "rules without a use case", "regla sin caso de uso", "reglas sin caso de uso") + "</span>" + chipBrain(x) + "</div>";
    }
  });
  var outside = function (n, m) { return [n ? pl(n, "test", "tests", "test", "tests") : "", m ? pl(m, "endpoint or screen", "endpoints and screens", "endpoint o pantalla", "endpoints y pantallas") : ""].filter(Boolean).join(L(" and ", " y ")); };
  registerPages("link", {
    name: function () { return L("Link to use cases", "Vincular a casos de uso"); },
    unit: FEAT, file: "link-to-use-cases.md",
    order: function (a, b) { return b.data.m - a.data.m || b.data.n - a.data.n; },
    summary: function (its) { var n = 0, m = 0; its.forEach(function (it) { n += it.data.n; m += it.data.m; }); return [outside(n, m) + L(" outside the use cases", " fuera de los casos de uso"), L("It never creates use cases", "Nunca crea casos de uso")]; },
    asking: function (n) { return L("Linking what " + plural(n, "feature", "features") + " already " + (n === 1 ? "does" : "do"), "Vinculando lo que ya " + (n === 1 ? "hace " : "hacen ") + plural(n, "funcionalidad", "funcionalidades")); },
    card: function (it) {
      var x = it.data;
      return '<p class="sp-text">' + esc(x.name) + '</p><div class="chips"><span class="chip sp-notice">' + outside(x.n, x.m) + "</span>" + chipBrain(x) + "</div>";
    }
  });
  registerPages("write", {
    name: function () { return L("Write use cases", "Escribir casos de uso"); },
    unit: FEAT, file: "write-use-cases.md",
    order: function (a, b) { return b.data.n - a.data.n; },
    summary: function (its) { var sin = its.filter(function (it) { return !it.data.n; }).length; return [L("The ones with more tests go first", "Las que más tests tienen van primero"), sin ? pl(sin, "without tests: deduced from the code", "without tests: deduced from the code", "sin tests: se deduce del código", "sin tests: se deducen del código") : ""]; },
    asking: function (n) { return L("Writing the use cases of " + plural(n, "feature", "features"), "Escribiendo los casos de uso de " + plural(n, "funcionalidad", "funcionalidades")); },
    card: function (it) {
      var x = it.data;
      return '<p class="sp-text">' + esc(x.name) + '</p><div class="chips"><span class="chip">' + (x.n ? pl(x.n, "test case", "test cases", "caso de test", "casos de test") : L("No tests", "Sin tests")) + "</span>" + chipBrain(x) + "</div>";
    }
  });
  registerPages("fix", {
    name: function () { return L("Fixes", "Correcciones"); },
    unit: ["fix", "fixes", "corrección", "correcciones"], file: "fixes.md",
    summary: function (its) { var r = its.filter(function (it) { return it.data.rule; }).length; return [pl(its.length - r, "use case marked as wrong", "use cases marked as wrong", "caso marcado como mal", "casos marcados como mal") + " · " + pl(r, "rule that is wrong", "rules that are wrong", "regla que está mal", "reglas que están mal")]; },
    asking: function (n) { return L("Fixing " + plural(n, "use case or rule", "use cases and rules"), "Corrigiendo " + plural(n, "caso o regla", "casos y reglas")); },
    card: function (it) {
      var x = it.data;
      return '<p class="sp-text">' + esc(x.rule ? x.text : x.caseName) + '</p><div class="chips"><span class="chip sp-missing">' + (x.rule ? L("The rule is wrong", "La regla está mal") : L("Marked as wrong", "Marcado como mal")) + '</span><span class="chip" title="' + L("Feature", "Funcionalidad") + '">' + esc(x.name) + "</span>" + chipBrain(x) + "</div>" +
        "<small>" + (x.problem ? "«" + esc(x.problem) + "»" : L("The code today: ", "Hoy el código: ") + esc(x.today)) + "</small>";
    }
  });
  registerPages("review", {
    name: function () { return L("Rules whose code changed", "Reglas con código que cambió"); },
    unit: ["rule", "rules", "regla", "reglas"], file: "review-rules.md",
    summary: function () { return [L("It rewrites a rule only if the product now decides something else; what looks like a mistake it leaves for you", "Reescribe una regla solo si el producto ahora decide otra cosa; lo que parece un error te lo deja a vos")]; },
    asking: function (n) { return L("Reviewing " + plural(n, "rule", "rules"), "Revisando " + plural(n, "regla", "reglas")); },
    card: function (it) {
      var x = it.data;
      return '<p class="sp-text">' + esc(x.text) + '</p><div class="chips"><span class="chip sp-notice">' + L("Its code changed", "Cambió su código") + '</span><span class="chip" title="' + L("Feature", "Funcionalidad") + '">' + esc(x.name) + "</span>" + chipBrain(x) + "</div>";
    }
  });
  // What the agent is running is brought by the component: here, for the results of the test run (findings).
  PD.listen(function (ev) { if (ev === "jobs") JOBS = PD.jobs(); });

  function findRule(k) { var out = null; CARDS.forEach(function (f) { specs(f).forEach(function (e) { if (key(f, e) === k) out = [e, f]; }); }); return out; }
  function putManual(k, reason) {
    var all = (MANY[k] || [k]).map(findRule).filter(Boolean), byPage = {}, order = [], mk = k.indexOf("case|") === 0 ? k.slice(5) : k;
    if (!all.length || busy || !ED) return;
    all.forEach(function (ef) { var id = ef[1].id; if (!byPage[id]) { byPage[id] = []; order.push(id); } byPage[id].push(ef[0]); });
    busy = true; MSG = { k: mk, text: L("Saving…", "Guardando…") }; paintList(); tell("rule");
    var chain = Promise.resolve();
    order.forEach(function (id) {
      chain = chain.then(function () {
        var es = byPage[id], body = { type: "manual", brain: brainOf(id), feature: local(id, id), reason: reason || null };
        if (MANY[k]) body.ids = es.map(function (e) { return e.id; }); else body.id = es[0].id;
        return request(body).then(function () { es.forEach(function (e) { if (reason) e.manual = reason; else delete e.manual; }); });
      });
    });
    chain.then(function () {
      busy = false; MANUAL = null; REASON = "";
      ITEMS = null; PRODUCT = choose(build());
      MSG = { k: mk, text: reason ? (all.length > 1 ? L(plural(all.length, "rule", "rules") + " marked as tested by hand: they no longer count as untested.", plural(all.length, "regla queda", "reglas quedan") + " como probadas a mano: ya no cuentan como sin test.") : L("Marked as tested by hand: it no longer counts as untested.", "Queda como probada a mano: ya no cuenta como sin test.")) : L("It counts as untested again: request the test whenever you want.", "Vuelve a contar como sin test: pedí el test cuando quieras.") };
      paintAll(); tell("manual");
    }).catch(function (err) { busy = false; ITEMS = null; PRODUCT = choose(build()); MSG = { k: mk, text: err.message, error: true }; paintList(); tell("rule"); });
  }
  function actionName(b) {
    var action = b.getAttribute("data-action"), k = b.getAttribute("data-k");
    if (/^run(-|$)/.test(action)) { runAction(action); return; }
    if (action === "fold") { foldOf(b, k); return; }
    if (action === "brain") {
      if (!k) SEL = [];
      else if (SEL.indexOf(k) >= 0) SEL = SEL.filter(function (c) { return c !== k; });
      else SEL = SEL.concat([k]);
      if (SEL.length >= WITH_CARDS.length) SEL = [];
      SEL.sort(function (a, b) { return WITH_CARDS.indexOf(a) - WITH_CARDS.indexOf(b); });
      ITEMS = null; PRODUCT = choose(PRODUCT); refresh(true); return;
    }
    if (action === "todo") { TODO = !TODO; return; }
    if (action === "group") { fl.put({ group: S.group === k && k ? "" : k || "" }); return; }
    if (action === "open") { S.open[k] = !openOf(k); refresh(false); return; }
    if (action === "all") {
      var ids = [];
      fl.filter().forEach(function (it) { if (ids.indexOf(it.P.id) < 0) ids.push(it.P.id); });
      var allOpen = ids.every(openOf);
      ids.forEach(function (id) { S.open[id] = !allOpen; });
      refresh(false); return;
    }
    if (action === "mark") { EDITS = k; DRAFT = ""; MSG = null; paintList(); var t = elem("sp-note"); if (t && t.focus) t.focus(); return; }
    if (action === "cancel") { EDITS = null; DRAFT = ""; paintList(); return; }
    if (action === "save") {
      var note = (DRAFT || "").trim();
      if (!note) { MSG = { k: k, text: L("Write what's wrong: it's what the agent will read to fix it.", "Escribí qué está mal: es lo que va a leer el agente para corregirlo."), error: true }; paintList(); return; }
      markItem(k, note); return;
    }
    if (action === "unmark") { markItem(k, ""); return; }
    if (action === "right" || action === "unright") { confirmCase(k, action === "right"); return; }
    if (action === "go-group") { var a = elem("sp-group"); if (a && a.scrollIntoView) a.scrollIntoView(); return; }
    if (action === "manual") { MANUAL = k; REASON = ""; NOTED = null; MSG = null; paintList(); tell("rule"); focusOn("reason"); return; }
    if (action === "cancel-manual") { MANUAL = null; REASON = ""; MSG = null; paintList(); tell("rule"); return; }
    if (action === "rule-note") { var rn = findRule(k); NOTED = k; NOTE = rn && rn[0].problem || ""; MANUAL = null; MSG = null; paintList(); tell("rule"); focusOn("rule-note"); return; }
    if (action === "rule-note-cancel") { NOTED = null; NOTE = ""; MSG = null; paintList(); tell("rule"); return; }
    if (action === "rule-note-save") {
      var what = NOTE.trim(), rid = k.slice(k.indexOf("|") + 1);
      if (!what) { MSG = { k: k, text: L("Write what's wrong: it's what the agent will read to fix it.", "Escribí qué está mal: es lo que va a leer el agente para corregirlo."), error: true }; paintList(); tell("rule"); return; }
      sayRule(k, { type: "rule", id: rid, problem: what }, function (e) { e.problem = what; e.status = "proposed"; }, L("Saved. Ask for the fix whenever you want.", "Guardado. Pedí la corrección cuando quieras."));
      return;
    }
    if (action === "rule-note-remove") { sayRule(k, { type: "rule", id: k.slice(k.indexOf("|") + 1), problem: null }, function (e) { delete e.problem; }, L("The mark was removed.", "Se quitó la marca.")); return; }
    if (action === "rule-right" || action === "rule-unright") {
      var yes = action === "rule-right";
      sayRule(k, { type: "spec", id: k.slice(k.indexOf("|") + 1), status: yes ? "confirmed" : "proposed" }, function (e) { e.status = yes ? "confirmed" : "proposed"; }, yes ? L("Saved: you said it's right.", "Guardado: dijiste que está bien.") : L("It's no longer marked as reviewed.", "Ya no figura como revisada."));
      return;
    }
    if (action === "save-manual") {
      var reason = (REASON || "").trim();
      if (!reason) { MSG = { k: k.replace(/^case\|/, ""), text: L("Write why it's tested by hand: it's what whoever comes next will read.", "Escribí por qué se prueba a mano: es lo que va a leer quien venga después."), error: true }; paintList(); tell("rule"); return; }
      putManual(k, reason); return;
    }
    if (action === "rule-still") {
      var sf = findRule(k);
      if (sf) askReview([{ brain: brainOf(sf[1].id), feature: local(sf[1].id, sf[1].id), rule: sf[0].id }]).catch(function (e) { MSG = { k: k, text: e.message, error: true }; paintList(); });
      return;
    }
    if (action === "automatic") { putManual(k, ""); return; }
    if (action === "break-remove") {
      var cut = k.lastIndexOf("|"), rk = k.slice(0, cut), br = findRule(rk), bx = br && (br[0].breaks || [])[Number(k.slice(cut + 1))];
      if (bx) sayRule(rk, { type: "break", id: rk.slice(rk.indexOf("|") + 1), file: local(bx.file, br[1].id), find: bx.find, replace: bx.replace }, function (e) { e.breaks = e.breaks.filter(function (y) { return y !== bx; }); }, L("Removed: the test is no longer checked with that change.", "Quitada: el test ya no se comprueba con ese cambio."));
      return;
    }
    // Add to or remove from the request: the component changes the buttons without repainting (what was being looked at does not close).
    // The button's key starts with its type: "test|…", "group|…", "write|…", "fix|…".
    if (action === "request") { var prefix = k.slice(0, k.indexOf("|")); PD.add({ group: "group", link: "link", write: "write", fix: "fix", review: "review" }[prefix] || prefix, k); return; }
  }
  root.addEventListener("click", function (ev) {
    folded(ev);
    if (onCode(ev)) return;
    if (fl.handle(ev, "click")) return;
    var b = ev.target.closest ? ev.target.closest("[data-action]") : null;
    if (b && !b.disabled) actionName(b);
  });
  root.addEventListener("toggle", unfolded, true);
  root.addEventListener("keydown", function (ev) {
    if (ev.key !== "Enter" && ev.key !== " ") return;
    var b = ev.target.closest ? ev.target.closest(".sp-goto[data-fl]") : null;
    if (b) { if (ev.preventDefault) ev.preventDefault(); fl.handle(ev, "click"); }
  });
  root.addEventListener("input", function (ev) {
    if (fl.handle(ev, "input")) return;
    written(ev);
  });
  function written(ev) { if (blocks && blocks.typed(ev.target)) return; if (ev.target.id === "sp-note") DRAFT = ev.target.value; else typed(ev.target.id, ev.target.value); }
  // Shown in another screen: its buttons are answered here, and only here.
  function mountIn(el, feature, useCase) {
    var id = local(feature, feature), P = PRODUCT.filter(function (x) { return x.id === id; })[0];
    if (!el || !P || (useCase ? !findCase(useCase) : !P.cases.length && !P.loose.length)) return false;
    HOST = el; AT = { id: id, k: useCase || "" }; HERE = useCase || "";
    // One at a time: the ids of its parts are the same in both screens.
    root.innerHTML = "";
    ITEMS = null; PRODUCT = choose(build());
    el.addEventListener("click", function (ev) {
      folded(ev);
      if (onCode(ev)) { ev.stopPropagation(); return; }
      var b = ev.target.closest ? ev.target.closest("[data-action]") : null;
      if (!b) return;
      ev.stopPropagation();
      if (!b.disabled) actionName(b);
    });
    el.addEventListener("input", written);
    el.addEventListener("toggle", unfolded, true);
    if (blocks) { blocks.listen(el); blocks.fresh(); }
    if (PD.root) PD.root(document.getElementById("product"));
    paintAll(); askRun();
    return true;
  }
  // The other screen is left hidden, not removed: what stayed drawn there would take this one's clicks.
  function leave() { if (!HOST) return; HOST.innerHTML = ""; HOST = AT = null; HERE = ""; ITEMS = null; PRODUCT = choose(build()); }
  function askRun() { if (ED && typeof fetch === "function") { api("").then(took, function () { /* a server without it, or gone: the screen is the same without results */ }); askReview().catch(function () { /* the same */ }); } }
  root.addEventListener("change", function (ev) {
    if (fl.handle(ev, "change")) return;
    if (ev.target && ev.target.id === "sp-again") {
      var on = !!ev.target.checked, was = AGAIN;
      AGAIN = on; RUNERR = "";
      api("/again", { on: on }).then(function (r) { AGAIN = r.again; paintRun(); }, function (e) { AGAIN = was; RUNERR = e.message; paintRun(); });
    }
  });

  // The field of a rule's form, in whichever screen it is open: the one in view.
  function focusOn(field) { ["ch", "sp"].some(function (at) { var t = elem(at + "-" + field); if (!t || !t.focus || t.offsetParent === null) return false; t.focus(); return true; }); }
  function typed(id, value) { if (/^(sp|ch)-reason$/.test(id)) REASON = value; else if (/^(sp|ch)-rule-note$/.test(id)) NOTE = value; else return false; return true; }
  // ---------- Showing what was requested in its place ----------
  var WANT = null;
  function spotIn(box, id) { var xs = box && box.querySelectorAll ? box.querySelectorAll("[data-spot]") : []; for (var i = 0; i < xs.length; i++) if (xs[i].getAttribute("data-spot") === id) return xs[i]; return null; }
  function productWith(f) { return PRODUCT.filter(function (P) { return P.cards.indexOf(f) >= 0; })[0] || null; }
  // Nothing hides it: neither the filters, nor the chosen brains, nor being folded.
  function reveal(P, brain, C, find) {
    if (fl.clean) fl.clean(true);
    if (brain && !chosen(brain)) { SEL = []; ITEMS = null; PRODUCT = choose(build()); }
    S.open[P.id] = true; save(); paintAll();
    var box = C ? elem("sp-case-" + C.k) : null, det = box && box.querySelector ? box.querySelector("details.sp-rules") : null;
    if (det) det.open = true;
    window.spotlightBrain.on(find);
  }
  function showRequested(type, it) {
    var x = it.data, rule = x.rule, pair = null;
    CARDS.forEach(function (f) { if (brainOf(f.id) === x.brain && local(f.id, f.id) === x.feature) pair = pair || f; });
    var P = pair && productWith(pair);
    if (!P) return false;
    if (!rule && !x.case) { reveal(P, x.brain, null, function () { return elem("sp-" + P.id) || spotIn(root, "p|" + P.id); }); return true; }
    var k = rule ? pair.id + "|" + rule : "", holds = function (C) { return C.legs.some(function (p) { return p.f === pair && p.rules.some(function (e) { return e.id === rule; }); }); };
    var C = P.cases.filter(function (c) { return rule ? holds(c) && (!x.case || c.id === x.case) : c.id === x.case; })[0] || (rule ? P.cases.filter(holds)[0] : null);
    if (!rule && !C) return false;
    reveal(P, x.brain, C, function () {
      var box = C ? elem("sp-case-" + C.k) : root, det = box && box.querySelector ? box.querySelector("details.sp-rules") : null;
      if (!rule) return box;
      if (det) det.open = true;
      return spotIn(box, "r|" + k);
    });
    return true;
  }
  // The address of one rule: its feature, with that rule lit.
  function ruleHref(feat, rule) { return "#/specs/" + encodeURIComponent(feat) + "?rule=" + encodeURIComponent(rule); }
  function showRule(feat, rule) { return !!window.spotlightBrain && showRequested("rule", { data: { brain: brainOf(feat), feature: local(feat, feat), rule: rule } }); }
  if (document.addEventListener) document.addEventListener("click", function (ev) {
    var a = ev.target && ev.target.closest ? ev.target.closest('a[href^="#/specs/"]') : null, m = a ? /^#\/specs\/(.+?)\?rule=(.+)$/.exec(a.getAttribute("href")) : null;
    if (!m || ev.metaKey || ev.ctrlKey || ev.shiftKey) return;
    // On a narrow screen the agent panel covers what is going to be shown.
    var shut = window.innerWidth <= 880 && a.closest("#request-panel") ? document.querySelector('#request-panel [data-action="close-panel"]') : null;
    if (shut) shut.click();
    // The link of the rule one is already at does not change the address, so nobody would answer it.
    if (a.getAttribute("href") === String(location.hash)) showRule(decodeURIComponent(m[1]), decodeURIComponent(m[2]));
  });
  PD.finder(function (type, it) {
    // What was asked to be linked is seen in the Tests tab of its feature.
    if (type === "link") { location.hash = "#/f/" + encodeURIComponent(it.k) + "?tab=tests"; return true; }
    // A piece of code asked for from here: it is seen in its rule.
    if (type === "code") {
      var d = it.data, m = /^([^/]+)\/([^:]+): /.exec(d.rule || "");
      if (d.change || !m) return false;
      it = { data: { brain: d.brain, feature: m[1], rule: m[2] } };
    }
    if (!window.spotlightBrain || ["test", "fix", "review", "group", "write", "code"].indexOf(type) < 0) return false;
    if (/^#\/specs/.test(String(location.hash))) return showRequested(type, it);
    // The screen is painted when the address changes: from there it goes on.
    WANT = function () { showRequested(type, it); };
    location.hash = "#/specs";
    return true;
  });

  var FOR_OTHERS = /^(manual|save-manual|cancel-manual|automatic|rule-.+)$/;
  window.specsBrain = {
    // How many rules of each feature need work in the code, by its id.
    toDevelop: function () { var by = {}; forDevelopment(findings()).forEach(function (x) { by[x.f.id] = (by[x.f.id] || 0) + 1; }); return by; },
    // A feature with its use cases and how each one is, for the list of features.
    product: function (id) {
      var P = PRODUCT.filter(function (x) { return x.cards.some(function (f) { return f.id === id; }); })[0];
      return P ? { cases: P.cases.filter(function (C) { return C.allItem.length; }).map(function (C) { var st = STATUS[C.status] || STATUS.untested; return { k: C.k, name: C.name, who: C.who, rules: C.allItem.reduce(function (a, p) { return a + p.rules.length; }, 0), cls: st.cls, txt: st.txt }; }) } : null;
    },
    // A use case with everything it has in every brain, for its card. key: "<feature with no brain>|<case>".
    useCase: function (key) {
      var pc = findCase(key);
      if (!pc) return null;
      var P = pc[0], C = pc[1], st = STATUS[C.status] || STATUS.untested, rules = [];
      C.allItem.forEach(function (p) { p.rules.forEach(function (e) { rules.push({ e: e, f: p.f, state: ruleState(e, p.f) }); }); });
      rules.sort(function (a, b) { return weightOfRule(a.e) - weightOfRule(b.e); });
      return { k: C.k, name: C.name, who: C.who, cls: st.cls, txt: st.txt, problems: C.problems, rules: rules, feature: P.cards[0].id, featureName: P.name, brains: C.allItem.map(function (p) { return p.brain; }) };
    },
    // For other screens that show a use case (the Tests of a change): what a person said about it and how to say it, so it is
    // written the same way and seen in both. find(feature, case) is null if the project's pages do not have it.
    review: {
      find: function (feature, id) {
        var pc = findCase(local(feature, feature) + "|" + id);
        if (!pc) return null;
        var status = {}, wrong = 0;
        pc[1].allItem.forEach(function (p) { p.rules.forEach(function (e) { status[key(p.f, e)] = e.status; if (e.problem) wrong++; }); });
        return { k: pc[1].k, problems: pc[1].problems, status: status, wrong: wrongChip(wrong) };
      },
      mark: markItem,
      confirm: function (k, on, ks, done) { confirmCase(k, on, ks, done); },
      busy: function () { return busy; },
      // One rule: what was said of it and the buttons to say it, the same as here. null if the pages do not have it.
      rule: function (k, at) {
        var ef = findRule(k);
        if (!ef) return null;
        var s = ruleSays(ef[0], ef[1], at), free = !ef[0].tests.length;
        return { chip: s.chip, links: s.links, box: s.box + (MANUAL === k ? manualForm(k, at) + "</div>" : "") + ruleMsg(k),
          noTest: ED && MANUAL !== k && free && !ef[0].manual ? rb("manual", k, L("Doesn't need a test", "No necesita test"), "button quiet") : "",
          askTest: ED && ef[0].manual ? rb("automatic", k, L("Ask for a test", "Pedirle un test"), "button small") : "" };
      },
      caseManual: caseManual,
      said: function (k) { return MSG && MSG.k === k ? MSG : null; },
      handle: function (b) { var a = b.getAttribute("data-action"); if (!FOR_OTHERS.test(a || "")) return false; actionName(b); return true; },
      typed: typed,
      listen: function (f) { TOLD.push(f); }
    },
    // One rule and whether its tests notice when it breaks, for the review of a request. null if the pages do not have it.
    verdict: function (brain, feature, rule) {
      var ef = findRule(brain + "/" + feature + "|" + rule);
      if (!ef) return null;
      var st = ruleState(ef[0], ef[1]), p = proofState(ef[1], ef[0]), xs = proofsOf(ef[1], ef[0]);
      var says = { caught: ["sp-well", L("Checked: if it breaks, its test fails", "Comprobado: si se rompe, su test falla")], missed: ["sp-wrong", L("It can break and no test fails", "Se puede romper sin que ningún test falle")], not_reached: ["sp-wrong", L("Its test never runs this code", "Su test no ejecuta este código")], pending: ["sp-untested", L("Not checked yet whether its test notices", "Falta comprobar si su test avisa")], unknown: ["sp-untested", L("Couldn't be known whether its test notices", "No se pudo saber si su test avisa")], unwritten: ["ch-soft", L("Unchecked: nobody has seen its test fail", "Sin comprobar: nadie vio fallar su test")] }[p];
      return '<a href="' + ruleHref(ef[1].id, ef[0].id) + '">' + esc(ef[0].text) + '</a> <span class="fd-state ' + st[0] + '">' + st[1] + "</span>" + (says ? '<br><small class="' + says[0] + '">' + says[1] + "</small>" : "") + (xs.length ? "<ul>" + xs.map(function (x) { return "<li><small>" + (x.r && !x.r.old ? VERDICT[x.r.verdict][1] + " " : "· ") + L("If broken like this: ", "Si se rompe así: ") + esc(x.b.what) + "</small></li>"; }).join("") + "</ul>" : "");
    },
    // Whether the tests of a rule were seen not to notice when it breaks.
    deaf: function (brain, feature, rule) { var ef = findRule(brain + "/" + feature + "|" + rule); return !!ef && deaf(ef[1], ef[0]); },
    // The last results, for another screen, without drawing this one.
    peek: function (done) { if (ED && typeof fetch === "function") api("").then(function (r) { if (r && r.state) { RUN = r; ITEMS = null; PRODUCT = choose(build()); done(); } }, function () { /* without results, it says what the pages say */ }); },
    // Whether there are use cases to join a card's loose pieces to: its feature has some, in any brain.
    canLink: function (id) { return PRODUCT.some(function (P) { return P.cases.length > 0 && P.cards.some(function (f) { return f.id === id; }); }); },
    // The same view inside another screen: one feature, or only one of its use cases (key). false if there is nothing to show.
    mount: mountIn,
    leave: leave,
    show: function (feat, useCase, rule) {
      leave();
      HERE = useCase || "";
      if (feat) { var k = local(feat, feat); fl.clean(true); S.open[k] = true; FOCUS = useCase ? "case-" + useCase : k; save(); }
      if (blocks) blocks.fresh();
      paintAll();
      askRun();
      if (feat && rule && !WANT) WANT = function () { showRule(feat, rule); };
      if (WANT) { var go = WANT; WANT = null; setTimeout(go, 0); }
    }
  };
})();
`;
