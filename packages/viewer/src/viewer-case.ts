/**
 * The card of a use case (`#/c/<feature>|<case>`): the same tabs as a feature, only with what belongs to the case. Where it
 * starts is the code its rules name, in every brain; from there the trace gives its screens, endpoints and tables, and the
 * impact what can break. It sets `window.caseBrain`: `show(key, tab)`, `href(key)`, `name(id)` and `network(id, net)`, the
 * flow network with the case as an origin made of several methods and only the walks that are its own. Plain JavaScript inside `String.raw`: no backticks or `${`.
 */
export const CASE_CSS = `
.cu-kind { margin: 14px 0 0; color: var(--mid); font-size: 13px; } .page .cu-kind + h1 { margin-top: 0; } .cu-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 8px 0; color: var(--mid); } .cu-body > .cu-sec { min-width: 0; margin: 0 0 14px; padding: 18px 20px; border: 1px solid var(--border); border-radius: 12px; background: var(--card); } .page .cu-sec > h2 { margin: 0 0 8px; } .cu-type h3 { margin: 16px 0 6px; font-size: 15px; } .cu-type h3 small { color: var(--mid); font-weight: 400; }
`;

export const CASE_JS = String.raw`
(function () {
  "use strict";
  var V = window.viewerBrain, D = V.D, byId = V.byId || {}, esc = V.esc, root = document.getElementById("product");
  var L = function (en, es) { return window.brainI18n && window.brainI18n.lang === "es" ? es : en; };
  var num = function (n) { return Number(n).toLocaleString(window.brainI18n && window.brainI18n.lang === "es" ? "es" : "en"); };
  var pl = function (n, en1, en2, es1, es2) { return num(n) + " " + (n === 1 ? L(en1, es1) : L(en2, es2)); };
  var name = function (id) { return byId[id] ? byId[id].n : id; };
  var brainOf = function (id) { return (D.brains || []).length > 1 && id.indexOf("/") > 0 ? id.slice(0, id.indexOf("/")) : ""; };
  var find = function (key) { return window.specsBrain && window.specsBrain.useCase ? window.specsBrain.useCase(key) : null; };
  var ID = "case:";
  var MEMO = {};

  // ---------- Where the case starts: the symbols (or files) its rules name ----------
  // { id: symbol or file, sym, file, line, rules: [number of the rule] }. The line belongs to the last symbol that starts before it.
  function pieces(c) {
    if (MEMO[c.k]) return MEMO[c.k];
    var X = window.pieceBrain.index, by = {}, out = [];
    c.rules.forEach(function (r, i) {
      var b = brainOf(r.f.id), pre = b ? b + "/" : "";
      r.e.files.forEach(function (x) {
        var m = /^(.*?)(?:#L(\d+))?$/.exec(x), file = (pre && m[1].indexOf(pre) !== 0 ? pre : "") + m[1], line = Number(m[2]) || 0, sym = null;
        if (line) (X.simsOfFile[file] || []).forEach(function (j) { var s = X.SIMS[j]; if (s.l <= line && (!sym || s.l >= sym.l)) sym = s; });
        var id = sym ? sym.id : file;
        if (!by[id]) out.push(by[id] = { id: id, sym: sym, file: file, line: sym ? sym.l : line, rules: [] });
        if (by[id].rules.indexOf(i + 1) < 0) by[id].rules.push(i + 1);
      });
    });
    return (MEMO[c.k] = out);
  }
  // Those pieces as steps of the known walks, by rule: [{ method: true }]. One that is in none (a helper, a component) is looked
  // for in who calls it, the closest first; a class is its methods; a file with nothing closer, the steps that live in it.
  function starts(c, net) {
    var X = window.pieceBrain.index, out = c.rules.map(function () { return {}; });
    var steps = function (id) {
      if (net.method["m:" + id]) return ["m:" + id];
      var file = id.split("#")[0], n = id.split("#")[1];
      return (net.byFile[file] || []).filter(function (m) { return n && net.method[m] && net.method[m].symbol.indexOf(n + ".") === 0; });
    };
    pieces(c).forEach(function (p) {
      var found = [];
      if (p.sym) {
        var front = [p.sym.i], seen = {};
        seen[p.sym.i] = true;
        while (front.length && !found.length) {
          var next = [];
          front.forEach(function (i) { found = found.concat(steps(X.SIMS[i].id)); (X.call[i] || []).forEach(function (r) { if (!seen[r.o]) { seen[r.o] = true; next.push(r.o); } }); });
          front = next;
        }
      }
      if (!found.length) found = (net.byFile[p.file] || []).slice();
      p.rules.forEach(function (n) { found.forEach(function (m) { out[n - 1][m] = true; }); });
    });
    return out;
  }
  // Which screens and endpoints are the case's own. Code that only a few run says it by itself; code that everything runs (the
  // menu of the header, the check of the session) says nothing, so it goes where the rest of the case is or, if it is
  // all there is, where it meets the most rules, the feature's own first. Front and back are looked at apart.
  var FEW = 3;
  function owners(c, net, ms) {
    var of = {}, size = {}, own = {}, chosen = {}, shared = [];
    (net.recs || []).forEach(function (w) { size[w.owner] = (size[w.owner] || 0) + w.mids.length; w.mids.forEach(function (m) { (of[m] = of[m] || {})[w.owner] = true; }); });
    c.rules.forEach(function (r) { (r.f.exposes || []).forEach(function (e) { own[e] = true; }); (r.f.walks || []).forEach(function (w) { own[w.endpoint] = true; }); (r.f.screens || []).forEach(function (x) { own[x.id] = true; }); });
    [true, false].forEach(function (front) {
      var left = [], mine = {};
      ms.forEach(function (set) {
        var xs = Object.keys(set).filter(function (m) { return !!net.method[m].front === front && of[m]; }), few = null;
        if (!xs.length) return;
        xs.forEach(function (m) { var o = Object.keys(of[m]); if (o.length <= FEW && (!few || o.length < few.length)) few = o; });
        if (few) few.forEach(function (o) { mine[o] = true; }); else left.push(xs);
      });
      var meets = function (xs, o) { return xs.some(function (m) { return of[m][o]; }); };
      left = left.filter(function (xs) { return !Object.keys(mine).some(function (o) { return meets(xs, o); }); });
      while (left.length) {
        var by = {};
        left.forEach(function (xs) { var s = {}; xs.forEach(function (m) { Object.keys(of[m]).forEach(function (o) { s[o] = true; }); }); Object.keys(s).forEach(function (o) { by[o] = (by[o] || 0) + 1; }); });
        var best = Object.keys(by).sort(function (a, b) { return by[b] - by[a] || (own[b] ? 1 : 0) - (own[a] ? 1 : 0) || size[a] - size[b] || (a < b ? -1 : 1); })[0];
        // With nothing of its own on this side, one stands for all that run the same: the card says so.
        var same = Object.keys(by).filter(function (o) { return by[o] === by[best]; });
        if (!Object.keys(mine).length && same.length > 1) shared.push({ front: front, id: best, n: same.length });
        mine[best] = true;
        left = left.filter(function (xs) { return !meets(xs, best); });
      }
      Object.keys(mine).forEach(function (o) { chosen[o] = true; });
    });
    return { mine: chosen, shared: shared };
  }
  // The flow network with the case as one more origin and only the walks that are its own: those of its screens and endpoints, and
  // what they reach. With no screen of its own (a case of the back end), those that call its endpoints. null if none of its code
  // is in a known walk.
  var NETS = {};
  function network(id, net) {
    var c = id.indexOf(ID) === 0 ? find(id.slice(ID.length)) : null;
    if (!c) return null;
    if (NETS[id] && NETS[id].net === net) { NETS[id].out.name[id] = c.name; return NETS[id].out; }
    var per = starts(c, net), set = {};
    per.forEach(function (s) { Object.keys(s).forEach(function (m) { set[m] = true; }); });
    var ow = owners(c, net, per), mine = ow.mine, keep = {}, inWalk = {}, ms, queue = Object.keys(mine), screens = queue.some(function (o) { return net.type[o] === "screen"; });
    var walks = {};
    (net.recs || []).forEach(function (w) { (walks[w.owner] = walks[w.owner] || []).push(w); });
    queue.forEach(function (o) { keep[o] = true; (walks[o] || []).forEach(function (w) { w.mids.forEach(function (m) { inWalk[m] = true; }); }); });
    ms = Object.keys(set).filter(function (m) { return inWalk[m]; });
    if (!ms.length) return null;
    for (var i = 0; i < queue.length; i++) (walks[queue[i]] || []).forEach(function (w) {
      w.mids.forEach(function (m) { (net.leaves[m] || []).forEach(function (e) { if (net.type[e.b] === "endpoint" && !keep[e.b] && (!e.owners || e.owners[queue[i]])) { keep[e.b] = true; queue.push(e.b); } }); });
    });
    if (!screens) Object.keys(mine).forEach(function (o) { (net.enters[o] || []).forEach(function (e) { if (net.type[e.to] === "screen") keep[e.to] = true; Object.keys(e.owners || {}).forEach(function (x) { keep[x] = true; }); }); });
    var fits = function (e) {
      if (e.owners && !Object.keys(e.owners).some(function (o) { return keep[o]; })) return false;
      return [e.to, e.b].every(function (x) { var t = net.type[x]; return (t !== "screen" && t !== "endpoint") || keep[x]; });
    };
    var only = function (edges) { var r = {}; Object.keys(edges).forEach(function (k) { var xs = edges[k].filter(fits); if (xs.length) r[k] = xs; }); return r; };
    var out = {}, add = function (from, v) { var r = Object.create(from); r[id] = v; return r; };
    Object.keys(net).forEach(function (k) { out[k] = net[k]; });
    out.leaves = only(net.leaves); out.enters = only(net.enters); out.recs = net.recs.filter(function (w) { return keep[w.owner]; });
    out.type = add(net.type, "case"); out.brain = add(net.brain, null); out.name = add(net.name, c.name); out.byFile = add(net.byFile, ms);
    out.shared = ow.shared;
    NETS[id] = { net: net, out: out };
    return out;
  }

  // ---------- The card ----------
  function sharedHtml(id) {
    return (NETS[id] ? NETS[id].out.shared : []).map(function (x) {
      return '<p class="notice">' + (x.front
        ? L("The code of this use case runs in " + num(x.n) + " screens: the trace shows one, ", "El código de este caso corre en " + num(x.n) + " pantallas: el recorrido muestra una, ")
        : L("The code of this use case runs in " + num(x.n) + " endpoints: the trace shows one, ", "El código de este caso corre en " + num(x.n) + " endpoints: el recorrido muestra uno, ")) + "<code>" + esc(name(x.id)) + "</code>" + L(", as an example.", ", como ejemplo.") + "</p>";
    }).join("");
  }
  var section = function (title, body) { return body ? '<section class="cu-sec"><h2>' + title + "</h2>" + body + "</section>" : ""; };
  var ruleState = function (r) { return '<span class="fd-state ' + r.state[0] + '">' + esc(r.state[1]) + "</span>"; };
  var specsHref = function (c) { return "#/specs/" + encodeURIComponent(c.feature) + "?case=" + encodeURIComponent(c.k); };
  var several = function (c) { return c.brains.length > 1; };
  function rulesHtml(c) {
    return '<ul class="ty-list">' + c.rules.map(function (r, i) {
      return '<li><div><p class="pc-rule">' + (i + 1) + ". " + esc(r.e.text) + "</p>" + (several(c) ? "<p>" + esc(brainOf(r.f.id)) + "</p>" : "") + "</div>" + ruleState(r) + "</li>";
    }).join("") + "</ul>";
  }
  var ORDER = ["screen", "component", "hook", "endpoint", "svc", "table", "db", "queue", "ext"];
  var href = function (n) { return (n.type === "screen" ? "#/p/" : n.type === "feat" ? "#/f/" : "#/n/") + encodeURIComponent(n.id); };
  // What the trace goes through, by type: never mixed.
  function through(tr) {
    var by = {};
    (tr ? tr.nodes : []).forEach(function (n) { if (ORDER.indexOf(n.type) >= 0 && byId[n.id] && n.type !== "svc") (by[n.type] = by[n.type] || []).push(n); });
    return ORDER.filter(function (t) { return by[t]; }).map(function (t) {
      return section(esc(V.typeName(t)) + " (" + num(by[t].length) + ")", '<ul class="list">' + by[t].map(function (n) {
        var verbs = {};
        if (t === "table") tr.edges.forEach(function (e) { if (e.to === n.id) verbs[e.verb] = true; });
        var what = [verbs.reads_from ? L("reads", "lee") : "", verbs.writes_to ? L("writes", "escribe") : ""].filter(Boolean).join(L(" and ", " y "));
        return '<li><a href="' + href(n) + '">' + esc(byId[n.id].n) + "</a>" + (what || several(c0) ? " <small>· " + [what, several(c0) ? esc(brainOf(n.id)) : ""].filter(Boolean).join(" · ") + "</small>" : "") + "</li>";
      }).join("") + "</ul>");
    }).join("");
  }
  var c0 = null;
  function summary(c, tr) {
    return '<div class="card"><div class="text">' + section(L("What it must meet (", "Qué tiene que cumplir (") + num(c.rules.length) + ")", rulesHtml(c)) +
      (c.problems.length ? section(L("Marked as wrong", "Marcado como mal"), c.problems.map(function (p) { return "<p>«" + esc(p.text) + "»</p>"; }).join("")) : "") +
      '<p><a href="' + specsHref(c) + '">' + L("Review it in Specifications →", "Revisarlo en Especificaciones →") + "</a></p></div><div>" +
      section(L("Feature", "Funcionalidad"), '<p><a href="#/f/' + encodeURIComponent(c.feature) + '">' + esc(c.featureName) + "</a></p>") +
      (tr ? through(tr) : section(L("What it goes through", "Por dónde pasa"), '<p class="empty">' + noTrace() + "</p>")) + "</div></div>";
  }
  function code(c, tr) {
    var by = {}, order = [];
    pieces(c).forEach(function (p) { var t = p.sym ? p.sym.t : byId[p.file] ? byId[p.file].t : "file"; if (!by[t]) { by[t] = []; order.push(t); } by[t].push(p); });
    var rank = ["component", "hook", "class", "method", "function"], at = function (t) { var i = rank.indexOf(t); return i < 0 ? 9 : i; };
    var list = order.sort(function (a, b) { return at(a) - at(b) || (a < b ? -1 : 1); }).map(function (t) {
      return '<section class="cu-type"><h3>' + esc(V.typeName(t)) + " <small>" + num(by[t].length) + '</small></h3><ul class="ty-list">' + by[t].map(function (p) {
        var path = p.file.slice(p.file.indexOf(":") + 1);
        return '<li><div><a class="nm" href="' + (p.sym ? "#/impact/" + encodeURIComponent(p.id) : "#/n/" + encodeURIComponent(p.file)) + '">' + esc(p.sym ? p.sym.n : path.split("/").pop()) + "</a><p><code>" + esc(path) + (p.line ? "#L" + p.line : "") + "</code>" + (several(c) ? " · " + esc(brainOf(p.file)) : "") + "</p>" +
          p.rules.map(function (n) { return "<p>" + L("Rule ", "Regla ") + n + ": " + esc(c.rules[n - 1].e.text) + "</p>"; }).join("") + "</div></li>";
      }).join("") + "</ul></section>";
    }).join("");
    // What each endpoint of its trace runs: the same walks as in the feature, only those of the case.
    var eps = {}, walks = [], seen = {};
    (tr ? tr.nodes : []).forEach(function (n) { if (n.type === "endpoint") eps[n.id] = true; });
    (D.features || []).forEach(function (f) { (f.walks || []).forEach(function (w) { if (eps[w.endpoint] && !seen[w.endpoint]) { seen[w.endpoint] = true; walks.push(window.productBrain.walks({ walks: [w], code: f.code })); } }); });
    return section(L("Code that meets it (", "Código que lo cumple (") + num(pieces(c).length) + ")", list || "<p>" + L("No rule says which file meets it.", "Ninguna regla dice qué archivo la cumple.") + "</p>") +
      section(L("What each endpoint runs (", "Qué ejecuta cada endpoint (") + num(walks.length) + ")", walks.join("") || '<p class="empty">' + (tr ? L("Its trace reaches no endpoint.", "Su recorrido no llega a ningún endpoint.") : noTrace()) + "</p>");
  }
  function tests(c) {
    var by = {}, order = [], missing = [];
    c.rules.forEach(function (r, i) {
      if (!r.e.tests.length) missing.push(i);
      r.e.tests.forEach(function (t) { if (!by[t.file]) { by[t.file] = []; order.push(t.file); } var x = by[t.file].filter(function (y) { return y.line === t.line && y.name === t.case; })[0]; if (!x) by[t.file].push(x = { name: t.case, line: t.line, rules: [] }); if (x.rules.indexOf(i + 1) < 0) x.rules.push(i + 1); });
    });
    var go = '<div class="im-btns pc-bar"><p>' + L("Asking for a missing test, running them or saying that a rule is wrong is done in Specifications.", "Pedir un test que falta, correrlos o decir que una regla está mal se hace en Especificaciones.") + '</p><a class="button on" href="' + specsHref(c) + '">' + L("Open it in Specifications", "Abrirlo en Especificaciones") + "</a></div>";
    return go + (missing.length ? section(L("Rules with no test (", "Reglas sin test (") + num(missing.length) + ")", '<ul class="ty-list">' + missing.map(function (i) { var r = c.rules[i]; return '<li><div><a class="nm" href="' + specsHref(c) + '">' + (i + 1) + ". " + esc(r.e.text) + "</a>" + (several(c) ? "<p>" + esc(brainOf(r.f.id)) + "</p>" : "") + "</div>" + ruleState(r) + "</li>"; }).join("") + "</ul>") : "") +
      section(L("Tests that verify it (", "Tests que lo verifican (") + num(order.reduce(function (a, f) { return a + by[f].length; }, 0)) + ")", order.length ? order.map(function (f) {
        return '<details class="tf" open><summary><code>' + esc(f.slice(f.indexOf(":") + 1)) + "</code> <small>· " + pl(by[f].length, "case", "cases", "caso", "casos") + (several(c) ? " · " + esc(brainOf(f)) : "") + '</small></summary><ul class="ty-list">' + by[f].sort(function (a, b) { return a.line - b.line; }).map(function (x) {
          return "<li><div><b>" + esc(x.name || L("The whole file", "El archivo entero")) + "</b>" + (x.line ? " <small>L" + x.line + "</small>" : "") + x.rules.map(function (n) { return "<p>" + L("Verifies rule ", "Verifica la regla ") + n + ": " + esc(c.rules[n - 1].e.text) + "</p>"; }).join("") + "</div></li>";
        }).join("") + "</ul></details>";
      }).join("") : '<p class="empty">' + L("No test verifies it yet.", "Todavía ningún test lo verifica.") + "</p>");
  }
  var noTrace = function () { return L("The code its rules name is in no known walk: nothing in the index joins it with a screen or an endpoint. Fidelity says what is missing in its files.", "El código que nombran sus reglas no está en ningún recorrido conocido: nada del índice lo une con una pantalla o un endpoint. Fidelidad dice qué falta en sus archivos."); };

  function show(key, tab) {
    var c = c0 = find(key), PB = window.pieceBrain;
    if (!c) { root.innerHTML = "<p>" + L("There's no use case ", "No existe el caso de uso ") + "<code>" + esc(key) + '</code>. <a href="#/features">' + L("Back to Features", "Volver a Funcionalidades") + "</a></p>"; return; }
    var on = /^(code|tests|trace|impact)$/.test(tab || "") ? tab : "summary", id = ID + c.k, tr = V.traceOf ? V.traceOf(id) : null, seen = {}, nt = 0;
    c.rules.forEach(function (r) { r.e.tests.forEach(function (t) { var k = t.file + "|" + t.line + "|" + t.case; if (!seen[k]) { seen[k] = true; nt++; } }); });
    var head = '<a class="back" href="#/f/' + encodeURIComponent(c.feature) + '">← ' + esc(c.featureName) + '</a><p class="cu-kind">' + L("Use case", "Caso de uso") + "</p><h1>" + esc(c.name) + '</h1><div class="cu-meta">' +
      (c.who ? "<span>" + L("Who: ", "Quién: ") + esc(c.who) + "</span>" : "") + '<span class="fd-state ' + c.cls + '">' + esc(c.txt) + "</span>" +
      c.brains.filter(Boolean).map(function (b) { var cc = V.brainColor ? V.brainColor(b) : ""; return '<span class="chip">' + (cc ? '<span class="pc" style="background:' + cc + '"></span>' : "") + esc(b) + "</span>"; }).join("") + "</div>" +
      PB.tabs(href2(c.k), on, [["summary", L("Summary", "Resumen")], ["code", L("Code", "Código"), num(pieces(c).length)], ["tests", L("Tests", "Pruebas"), num(nt)], ["trace", L("Trace", "Recorrido")], ["impact", L("Impact", "Impacto")]]);
    root.innerHTML = head + (tr && on !== "tests" && on !== "impact" ? sharedHtml(id) : "") + (on === "code" ? '<div class="cu-body">' + code(c, tr) + "</div>" : on === "tests" ? '<div class="cu-body">' + tests(c) + "</div>" : on === "impact" ? PB.impactOf(id, c.name, pieces(c).map(function (p) { return p.id; }))
      : on === "trace" ? (tr ? PB.trace(id, c.name) : '<p class="notice">' + noTrace() + "</p>") : summary(c, tr));
    if (on === "trace" && tr) PB.draw(id, function (n) { return n.side === "origin"; }, L("Meets a rule", "Cumple una regla"));
  }
  var href2 = function (key) { return "#/c/" + encodeURIComponent(key); };
  window.caseBrain = { show: show, network: network, href: href2, name: function (id) { var c = find(String(id).replace(/^case:/, "")); return c ? c.name : ""; } };
})();
`;
