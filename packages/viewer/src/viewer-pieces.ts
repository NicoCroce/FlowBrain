/**
 * "Code pieces", below the features: everything the graph and the code index know that is not a feature, in folded groups by
 * type or by feature, with how many of each have rules with no test. Types are never mixed in a list: split by feature, each
 * feature shows its pieces by type. It sets `window.piecesBrain`: `html()` and `handle(ev)`. The symbols come from
 * `viewerBrain.symbols` (viewer-map). Plain JavaScript inside `String.raw`: no backticks or `${`.
 */
export const PIECES_CSS = `
.pz-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; margin: 28px 0 12px; } .page .pz-head h2 { margin: 0; } .pz-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; } .pz-row > span { color: var(--mid); font-size: 13px; }
.pz-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 440px), 1fr)); gap: 14px; align-items: start; margin-top: 14px; }
.ty-group { min-width: 0; padding: 14px 20px 8px; border: 1px solid var(--border); border-radius: 12px; background: var(--card); }
.ty-group.flat { padding: 0; border: 0; border-top: 1px solid var(--border); border-radius: 0; background: none; }
.ty-btn { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; min-height: 40px; padding: 0; border: 0; background: none; color: var(--text); font: 600 14px/1.4 var(--sans); text-align: left; cursor: pointer; } .ty-btn:hover { color: var(--accent); } .ty-group:not(.flat) > .ty-btn { font: 600 16px/1.3 var(--display); }
.ty-btn small { color: var(--mid); font: 400 13px var(--sans); } .ty-btn small.warn { color: var(--attention); }
.ty-list { list-style: none; margin: 0; padding: 0; } .ty-list > li { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px 16px; padding: 11px 0; border-top: 1px solid var(--border); }
.ty-list > li > div { flex: 1 1 0; min-width: 0; overflow-wrap: anywhere; } .ty-list a.nm { color: var(--text); font-weight: 600; text-decoration: none; } .ty-list a.nm:hover { color: var(--accent); } .ty-list p { margin: 0; color: var(--mid); font-size: 13px; }
.ty-list .end { flex: 0 0 132px; color: var(--mid); font-size: 13px; text-align: right; } .ty-list .end .warn { color: var(--attention); }
.ty-group.flat .ty-list { padding-left: 18px; }
`;

export const PIECES_JS = String.raw`
(function () {
  "use strict";
  var V = window.viewerBrain, D = V.D, byId = V.byId || {}, esc = V.esc;
  var L = function (en, es) { return window.brainI18n && window.brainI18n.lang === "es" ? es : en; };
  var num = function (n) { return Number(n).toLocaleString(window.brainI18n && window.brainI18n.lang === "es" ? "es" : "en"); };
  var BRAINS = D.brains || [], KEY = "flowbrain.pieces", STEP = 50;
  var RULES = {};
  var S = { by: "type", type: "", open: {} }, SHOW = {}, ALL = null;
  try { var was = JSON.parse((typeof sessionStorage !== "undefined" && sessionStorage.getItem(KEY)) || "null"); if (was && was.open) S = was; } catch (e) { /* no storage */ }
  var save = function () { try { sessionStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* no storage */ } };
  var ORDER = ["screen", "component", "hook", "endpoint", "svc", "class", "method", "function", "model", "table", "db", "queue", "ext", "lib", "interface", "type", "enum", "constant", "object", "contract", "file"];
  var place = function (t) { var i = ORDER.indexOf(t); return i < 0 ? 99 : i; };
  var NOT = { feat: 1, repo: 1, test: 1, team: 1, decision: 1 };
  var brainOf = function (id) { return byId[id] && BRAINS[byId[id].c] ? BRAINS[byId[id].c].name : ""; };

  function all() {
    if (ALL) return ALL;
    var rules = RULES, owner = {}, out = [], symbols = V.symbols || [];
    var own = function (id, f) { if (id) (owner[id] = owner[id] || {})[f] = true; };
    (D.features || []).forEach(function (f) {
      var b = BRAINS.length > 1 && f.id.indexOf("/") > 0 ? f.id.slice(0, f.id.indexOf("/") + 1) : "";
      (f.specs || []).forEach(function (e) {
        e.files.forEach(function (x) {
          var m = /^(.*?)(?:#L(\d+))?$/.exec(x), id = (b && m[1].indexOf(b) !== 0 ? b : "") + m[1];
          (rules[id] = rules[id] || []).push({ k: f.id + "|" + e.id, f: f.id, e: e, l: Number(m[2]) || 0, miss: !e.tests.length && !e.manual });
          own(id, f.id);
        });
      });
      (f.exposes || []).forEach(function (x) { own(x, f.id); });
      (f.uses || []).forEach(function (u) { if (u.to && byId[u.to] && byId[u.to].t === "ext") own(u.to, f.id); });
      (f.data || []).forEach(function (d) { own(d.table, f.id); });
      (f.screens || []).forEach(function (s) { own(s.id, f.id); });
      (f.implement || []).forEach(function (x) { own(x, f.id); });
    });
    (D.dependencies || []).forEach(function (d) { if (d[2] === "implements" && byId[d[0]] && byId[d[0]].t === "feat") own(d[1], d[0]); });
    var add = function (x, rs, os) {
      var seen = {}, n = 0, miss = 0;
      rs.forEach(function (r) { if (seen[r.k]) return; seen[r.k] = true; n++; if (r.miss) miss++; });
      out.push({ id: x.id, t: x.t, n: x.n, c: x.c, desc: x.desc, href: x.href, rules: n, miss: miss, feats: Object.keys(os || {}) });
    };
    (D.nodes || []).forEach(function (n) {
      if (NOT[n.t]) return;
      var r = n.r && !/^(Borrador|Draft):/.test(n.r) ? n.r : n.at && n.at.path && n.at.path !== n.n ? String(n.at.path) : "";
      add({ id: n.id, t: n.t, n: n.n, c: n.c, desc: r, href: (n.t === "screen" ? "#/p/" : "#/n/") + encodeURIComponent(n.id) }, rules[n.id] || [], owner[n.id]);
    });
    // A rule names a line of a file: it belongs to the last symbol that starts before it.
    var byFile = {};
    symbols.forEach(function (x) { var m = /^(.*)#L(\d+)$/.exec(x.file || ""); if (m) (byFile[m[1]] = byFile[m[1]] || []).push({ x: x, l: Number(m[2]), rs: [] }); });
    Object.keys(byFile).forEach(function (f) {
      var ys = byFile[f].sort(function (a, b) { return a.l - b.l; });
      (rules[f] || []).forEach(function (r) { var hit = null; ys.forEach(function (y) { if (y.l <= r.l) hit = y; }); if (hit) hit.rs.push(r); });
      ys.forEach(function (y) { add({ id: y.x.id, t: y.x.t, n: y.x.n, c: byId[f] ? byId[f].c : undefined, desc: f.slice(f.indexOf(":") + 1) + " · L" + y.l, href: "#/impact/" + encodeURIComponent(y.x.id) }, y.rs, owner[f]); });
    });
    return (ALL = out);
  }
  function list() {
    var b = window.filtersBrain ? window.filtersBrain.brain() : "";
    return all().filter(function (x) { return (!b || !BRAINS[x.c] || BRAINS[x.c].name === b) && (!S.type || x.t === S.type); });
  }
  var byMiss = function (a, b) { return b.miss - a.miss || b.rules - a.rules || (a.n.toLowerCase() < b.n.toLowerCase() ? -1 : 1); };
  var typeName = function (t) { return V.typeName ? V.typeName(t) : t; };
  var featName = function (id) { return byId[id] ? byId[id].n : id; };
  function rows(k, xs, tag) {
    var ys = xs.slice().sort(byMiss), n = SHOW[k] || STEP, vis = ys.slice(0, n);
    return '<ul class="ty-list">' + vis.map(function (x) {
      var t = tag ? x.feats.map(featName).filter(function (v, i, a) { return a.indexOf(v) === i; }) : [];
      return '<li><div><a class="nm" href="' + esc(x.href) + '">' + esc(x.n) + "</a>" + (x.desc || BRAINS.length > 1 ? "<p>" + [x.desc ? esc(x.desc) : "", BRAINS.length > 1 && BRAINS[x.c] ? esc(BRAINS[x.c].name) : ""].filter(Boolean).join(" · ") + "</p>" : "") + '</div><span class="end">' +
        (t.length ? '<span title="' + esc(t.join(", ")) + '">' + esc(t[0]) + (t.length > 1 ? " +" + num(t.length - 1) : "") + "</span><br>" : "") +
        (x.rules ? (x.miss ? '<span class="warn">' + L(num(x.miss) + " untested", num(x.miss) + " sin test") + "</span>" : num(x.rules) + " " + (x.rules === 1 ? L("rule", "regla") : L("rules", "reglas"))) : L("no rules", "sin reglas")) + "</span></li>";
    }).join("") + "</ul>" + (ys.length > vis.length ? '<p class="fd-more"><button type="button" class="button" data-pz="more" data-k="' + esc(k) + '">' + L("Show " + num(Math.min(STEP * 4, ys.length - vis.length)) + " more", "Mostrar " + num(Math.min(STEP * 4, ys.length - vis.length)) + " más") + "</button> <small>" + L(num(vis.length) + " of " + num(ys.length), num(vis.length) + " de " + num(ys.length)) + "</small></p>" : "");
  }
  function group(k, title, xs, body, flat, color) {
    var open = !!S.open[k], miss = xs.filter(function (x) { return x.miss; }).length;
    return '<section class="ty-group' + (flat ? " flat" : "") + '"><button type="button" class="ty-btn" data-pz="open" data-k="' + esc(k) + '" aria-expanded="' + open + '"><span' + (color ? ' style="color:' + color + '"' : "") + ">" + (open ? "▾ " : "▸ ") + esc(title) + " <small>" + num(xs.length) + "</small></span>" + (miss ? '<small class="warn">' + L(num(miss) + " with untested rules", num(miss) + " con reglas sin test") + "</small>" : "") + "</button>" + (open ? body() : "") + "</section>";
  }
  function byType(xs, pre, tag, flat) {
    var by = {};
    xs.forEach(function (x) { (by[x.t] = by[x.t] || []).push(x); });
    return Object.keys(by).sort(function (a, b) { return place(a) - place(b) || (a < b ? -1 : 1); }).map(function (t) {
      var k = pre + t;
      return group(k, typeName(t), by[t], function () { return rows(k, by[t], tag); }, flat, V.color ? V.color(t) : "");
    }).join("");
  }
  function html() {
    var b = window.filtersBrain ? window.filtersBrain.brain() : "", n = {}, xs = list();
    all().forEach(function (x) { if (!b || !BRAINS[x.c] || BRAINS[x.c].name === b) n[x.t] = (n[x.t] || 0) + 1; });
    var types = Object.keys(n).sort(function (a, c) { return place(a) - place(c) || (a < c ? -1 : 1); });
    if (!types.length) return "";
    var by = function (k, text) { var on = S.by === k; return '<button type="button" class="button' + (on ? " on" : "") + '" data-pz="by" data-k="' + k + '" aria-pressed="' + on + '">' + text + "</button>"; };
    var chip = function (t, text, c) { var on = S.type === t; return '<button type="button" class="chip' + (on ? " on" : "") + '" data-pz="type" data-k="' + esc(t) + '" aria-pressed="' + on + '">' + esc(text) + " <small>" + num(c) + "</small></button>"; };
    var body;
    if (S.by === "feat") {
      var g = {}, order = [], none = [];
      // The same feature in several brains is one group.
      xs.forEach(function (x) {
        if (!x.feats.length) { none.push(x); return; }
        var seen = {};
        x.feats.forEach(function (f) { var name = featName(f); if (seen[name]) return; seen[name] = true; if (!g[name]) { g[name] = []; order.push(name); } g[name].push(x); });
      });
      order.sort(function (a, c) { return a.localeCompare(c, L("en", "es")); });
      body = order.map(function (name) { return group("f|" + name, name, g[name], function () { return byType(g[name], "f|" + name + "|", false, true); }, false, "var(--feat)"); }).join("") +
        (none.length ? group("f|", L("In no feature", "Sin funcionalidad"), none, function () { return byType(none, "f||", false, true); }, false, "") : "");
    } else body = byType(xs, "t|", true, false);
    return '<div class="pz-head"><h2>' + L("Code pieces", "Piezas de código") + '</h2><div class="pz-row"><span>' + L("Split by", "Separar por") + "</span>" + by("type", L("Type", "Tipo")) + by("feat", L("Feature", "Funcionalidad")) + "</div></div>" +
      '<div class="pz-row">' + chip("", L("All", "Todas"), types.reduce(function (a, t) { return a + n[t]; }, 0)) + types.map(function (t) { return chip(t, typeName(t), n[t]); }).join("") + "</div>" +
      '<div class="pz-grid">' + body + "</div>";
  }
  // True if the event was this block's: the screen repaints only it.
  function handle(ev) {
    var b = ev.target && ev.target.closest ? ev.target.closest("[data-pz]") : null;
    if (!b || !b.getAttribute("data-pz")) return false;
    var a = b.getAttribute("data-pz"), k = b.getAttribute("data-k");
    if (a === "open") { if (S.open[k]) delete S.open[k]; else S.open[k] = true; }
    if (a === "by") S.by = k;
    if (a === "type") { S.type = S.type === k ? "" : k; if (S.type && S.by === "type") S.open["t|" + S.type] = true; }
    if (a === "more") SHOW[k] = (SHOW[k] || STEP) + STEP * 4;
    save();
    return true;
  }
  window.piecesBrain = {
    html: html, handle: handle,
    // The rules a file meets, once each: { f: feature, e: rule }.
    rules: function (id) { all(); var seen = {}; return (RULES[id] || []).filter(function (r) { if (seen[r.k]) return false; seen[r.k] = true; return true; }); }
  };
})();
`;
