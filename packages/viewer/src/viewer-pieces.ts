/**
 * "Code" (`#/code`), the third tab of Features: what each feature is made of. One row per feature and one dot per piece of
 * code, placed by what it does (interface, entry, logic, data, definitions); a hollow dot is shared by several features.
 * The last row is the common code, which no feature owns. A group of dots opens the list of its pieces, by type. It also
 * groups by type, and choosing types in the legend leaves only those. It sets `window.piecesBrain`: `show()` and `rules(id)`. The symbols come from `viewerBrain.symbols`
 * (viewer-map). Plain JavaScript inside `String.raw`: no backticks or `${`.
 */
export const PIECES_CSS = `
#pz { container-type: inline-size; } #pz h2 { margin: 18px 0 6px; font-size: 22px; text-wrap: balance; } #pz .subtitle { max-width: 74ch; }
.pz-parts { display: flex; flex-wrap: wrap; gap: 4px; margin: 14px 0 18px; } .pz-parts button { flex: 1 1 200px; min-height: 64px; padding: 10px 14px; border: 1px solid var(--border); border-radius: 10px; background: var(--card); color: var(--light); font: 400 13px/1.4 var(--sans); text-align: left; cursor: pointer; } .pz-parts b { display: block; color: #FFFFFF; font: 600 20px/1.2 var(--display); }
.pz-parts button:hover { border-color: var(--border-hover); } .pz-parts button[aria-pressed=true] { background: var(--sel-bg); border-color: var(--accent); }
.pz-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 18px; margin-bottom: 14px; } .pz-tools input { flex: 1 1 240px; min-width: 0; height: 44px; padding: 0 14px; border: 1px solid var(--field-border); border-radius: 10px; background: var(--field-bg); color: var(--text); font: 400 14px var(--sans); } .pz-tools input:focus { border-color: var(--primary); outline: none; }
.pz-lens { display: flex; padding: 3px; border-radius: 11px; background: var(--card); } .pz-lens button { min-height: 38px; padding: 0 15px; border: 0; border-radius: 8px; background: none; color: var(--light); font: 500 13px var(--sans); cursor: pointer; } .pz-lens button[aria-pressed=true] { background: var(--sel-bg); color: #FFFFFF; }
.pz-miss { min-height: 44px; padding: 0 14px; border: 1px solid var(--border2); border-radius: 10px; background: none; color: var(--attention); font: 500 13px var(--sans); cursor: pointer; } .pz-miss:hover, .pz-miss[aria-pressed=true] { border-color: var(--attention); } .pz-miss[aria-pressed=true] { background: var(--attention-border); color: #FFFFFF; }
.pz-legend { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 0 0 8px; color: var(--mid); font-size: 13px; } .pz-legend > span { display: inline-flex; align-items: center; gap: 6px; padding: 0 8px; } .pz-legend i, .pz-kind i { flex: none; width: 8px; height: 8px; border-radius: 50%; } .pz-legend .shared { width: 7px; height: 7px; border: 1.5px solid var(--light); }
.pz-legend button { display: inline-flex; align-items: center; gap: 7px; min-height: 34px; padding: 0 12px; border: 1px solid var(--border); border-radius: 17px; background: none; color: var(--light); font: 400 13px var(--sans); cursor: pointer; } .pz-legend button:hover { border-color: var(--border-hover); color: var(--text); } .pz-legend button[aria-pressed=true] { background: var(--sel-bg); border-color: var(--accent); color: #FFFFFF; } .pz-legend button.all { border-color: transparent; color: var(--accent); }
.pz-row { border-bottom: 1px solid var(--border); } .pz-line { display: grid; gap: 0 10px; padding: 8px 0; } .pz-heads { position: sticky; top: var(--header-height, 56px); z-index: 2; background: var(--bg); padding: 10px 0; border-bottom: 1px solid var(--border); color: var(--mid); font-size: 13px; line-height: 1.35; } .pz-heads span { padding: 0 8px; } .pz-heads b { display: block; color: var(--text); }
.pz-name { min-width: 0; padding: 6px 8px 6px 0; color: var(--mid); font-size: 13px; line-height: 1.4; } .pz-name > b { display: block; color: var(--text); font: 600 15px/1.3 var(--display); text-wrap: balance; } .pz-name a { color: inherit; text-decoration: none; } .pz-name a:hover { color: var(--accent); }
.pz-files { display: block; }
.pz-cell { display: flex; flex-direction: column; align-items: flex-start; gap: 5px; min-width: 0; min-height: 44px; scroll-margin-top: 170px; padding: 7px 8px; border: 0; border-radius: 8px; background: none; color: var(--mid); font: 400 12px/1.2 var(--sans); cursor: pointer; } .pz-cell:hover { background: var(--hover); } .pz-cell[aria-expanded=true] { background: var(--sel-bg); } .pz-cell svg { display: block; max-width: 100%; } .pz-cell em { display: none; font-style: normal; }
.pz-line[data-pz] { cursor: pointer; } .pz-line[data-pz]:hover { background: var(--hover); box-shadow: -10px 0 var(--hover), 10px 0 var(--hover); } .pz-line[data-pz].on { background: var(--sel-bg); box-shadow: -10px 0 var(--sel-bg), 10px 0 var(--sel-bg); } .pz-line[data-pz] .pz-cell { background: none; }
.pz-none { padding: 7px 8px; color: var(--mid); font-size: 12px; line-height: 1.2; } .pz-off { opacity: .14; }
.pz-open { margin: 4px 0 18px; padding: 14px 20px; border-radius: 12px; background: var(--card); } .pz-open header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; } .pz-open h3 { margin: 0; font-size: 16px; } .pz-kind { display: flex; align-items: center; gap: 8px; margin: 14px 0 0; font: 600 13px var(--sans); } .pz-kind small { color: var(--mid); font-weight: 400; }
.pz-list { list-style: none; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 270px), 1fr)); gap: 0 28px; margin: 0; padding: 0; } .pz-list li { min-width: 0; padding: 9px 0; border-bottom: 1px solid var(--border); color: var(--mid); font-size: 12px; line-height: 1.45; overflow-wrap: anywhere; } .pz-list div { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; font-size: 13px; } .pz-list a { text-decoration: none; } .pz-list .nm { min-width: 0; color: var(--text); font-weight: 500; } .pz-list .nm + a { flex: none; } .pz-list .nm:hover { color: var(--accent); } .pz-list p { margin: 0; } .pz-list .warn { color: var(--attention); }
@container (max-width: 940px) { .pz-heads { display: none; } .pz-cell em { display: inline; } .pz-line { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; } .pz-line > .pz-name { grid-column: 1 / -1; } .pz-line.one { grid-template-columns: minmax(0, 1fr) !important; } .pz-line .pz-none { display: none; } }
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
  var BRAINS = D.brains || [], KEY = "flowbrain.code", root = document.getElementById("product"), FIRST = 9, STEP = 500;
  var RULES = {};
  var S = { by: "feat", part: "", miss: false, q: "", open: "", types: [] }, TYPES = [], SHOW = 0, MORE = "", ALL = null;
  try { var was = JSON.parse((typeof sessionStorage !== "undefined" && sessionStorage.getItem(KEY)) || "null"); if (was && was.by) { S = was; S.types = S.types || []; } } catch (e) { /* no storage */ }
  var save = function () { try { sessionStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* no storage */ } };
  var ORDER = ["screen", "component", "hook", "endpoint", "svc", "class", "method", "function", "model", "table", "db", "queue", "ext", "lib", "interface", "type", "enum", "constant", "object", "contract", "file"];
  var place = function (t) { var i = ORDER.indexOf(t); return i < 0 ? 99 : i; };
  var NOT = { feat: 1, repo: 1, test: 1, team: 1, decision: 1 };
  var brainOf = function (id) { return byId[id] && BRAINS[byId[id].c] ? BRAINS[byId[id].c].name : ""; };

  // The same feature in several brains is one, by its name.
  var featName = function (id) { return byId[id] ? byId[id].n : id; };
  var unique = function (xs) { return xs.filter(function (x, i) { return xs.indexOf(x) === i; }); };

  function all() {
    if (ALL) return ALL;
    var rules = RULES, owner = {}, folders = {}, out = [], symbols = V.symbols || [];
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
      // The files and folders its page says are its code, like Impact does.
      (f.code || []).forEach(function (c) { var k = (b && c.indexOf(b) !== 0 ? b : "") + c.replace(/\/$/, ""); (folders[k] = folders[k] || []).push(f.id); });
    });
    (D.dependencies || []).forEach(function (d) { if (d[2] === "implements" && byId[d[0]] && byId[d[0]].t === "feat") own(d[1], d[0]); });
    (D.nodes || []).forEach(function (n) {
      if (n.t !== "file") return;
      for (var k = n.id; k; k = k.slice(0, Math.max(k.lastIndexOf("/"), 0))) (folders[k] || []).forEach(function (f) { own(n.id, f); });
      // A feature whose code is a whole repo names it with nothing after the colon.
      var c = n.id.indexOf(":"); if (c > 0) (folders[n.id.slice(0, c + 1)] || folders[n.id.slice(0, c)] || []).forEach(function (f) { own(n.id, f); });
    });
    var add = function (x, rs, os) {
      var seen = {}, n = 0, miss = 0;
      rs.forEach(function (r) { if (seen[r.k]) return; seen[r.k] = true; n++; if (r.miss) miss++; });
      out.push({ id: x.id, t: x.t, n: x.n, c: x.c, desc: x.desc, href: x.href, rules: n, miss: miss, feats: unique(Object.keys(os || {}).map(featName)), find: (x.n + " " + (x.desc || "")).toLowerCase() });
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
      ys.forEach(function (y) { add({ id: y.x.id, t: y.x.t, n: y.x.n, c: byId[f] ? byId[f].c : undefined, desc: f.slice(f.indexOf(":") + 1) + " · L" + y.l, href: byId[f] ? "#/n/" + encodeURIComponent(f) + "?tab=code" : "#/impact/" + encodeURIComponent(y.x.id) }, y.rs, owner[f]); });
    });
    return (ALL = out);
  }
  // By what each piece does. "w": the width of its column, in pixels.
  var COLS = [
    { k: "ui", w: 106, t: function () { return L("Interface", "Interfaz"); }, has: ["screen", "component", "hook"] },
    { k: "in", w: 86, t: function () { return L("Entry", "Entrada"); }, has: ["endpoint", "svc", "contract"] },
    { k: "do", w: 304, t: function () { return L("Logic", "Lógica"); }, has: ["class", "method", "function"] },
    { k: "data", w: 80, t: function () { return L("Data", "Datos"); }, has: ["model", "table", "db", "queue", "ext", "lib"] },
    { k: "def", w: 250, t: function () { return L("Definitions", "Definiciones"); }, has: null }
  ];
  var colOf = function (t) { for (var i = 0; i < COLS.length - 1; i++) if (COLS[i].has.indexOf(t) >= 0) return COLS[i].k; return "def"; };
  var typeName = function (t) { return V.typeName ? V.typeName(t) : t; };
  var color = function (t) { return V.color ? V.color(t) : "var(--accent)"; };
  var plural = function (n, a, b, c, d) { return num(n) + " " + (n === 1 ? L(a, c) : L(b, d)); };
  var kind = function (x) { return x.feats.length > 1 ? "shared" : x.feats.length ? "own" : "common"; };
  // The types chosen in the legend: the rest is not drawn. The other filters turn off the dots that do not match.
  var typed = function (x) { return !TYPES.length || TYPES.indexOf(x.t) >= 0; };
  var hit = function (x) { return typed(x) && (!S.part || kind(x) === S.part) && (!S.miss || x.miss > 0) && (!S.q || x.find.indexOf(S.q.trim().toLowerCase()) >= 0); };
  var dimmed = function () { return !!(S.part || S.miss || S.q.trim()); }, filtered = function () { return dimmed() || TYPES.length > 0; };
  // The dots go by type, and in each type the ones of a single feature first.
  function list() {
    var b = window.filtersBrain ? window.filtersBrain.brain() : "";
    return all().filter(function (x) { return !b || !BRAINS[x.c] || BRAINS[x.c].name === b; }).sort(function (a, c) {
      return place(a.t) - place(c.t) || (a.t < c.t ? -1 : a.t > c.t ? 1 : 0) || (a.feats.length > 1) - (c.feats.length > 1) || (a.n.toLowerCase() < c.n.toLowerCase() ? -1 : 1);
    });
  }
  // In a big project a dot stands for several pieces, the same number in the whole screen, and the screen says so.
  var unitFor = function (most, fits) { var u = 1; [2, 5, 10, 20, 50, 100, 200, 500, 1000].forEach(function (x) { if (most / u > fits) u = x; }); return u; };
  function dots(xs, n, unit) {
    var by = {}, order = [], k = 0, i = 0;
    while (i < xs.length) {
      var x = xs[i], shared = x.feats.length > 1, on = false, j = i;
      for (; j < xs.length && j < i + unit && xs[j].t === x.t && (xs[j].feats.length > 1) === shared; j++) if (hit(xs[j])) on = true;
      var key = x.t + "|" + shared + "|" + on, r = shared ? 2.4 : 2.9, cx = 4.5 + (k % n) * 9, cy = 4.5 + Math.floor(k / n) * 9;
      if (!by[key]) { by[key] = { t: x.t, shared: shared, on: on, d: "" }; order.push(key); }
      by[key].d += "M" + (cx - r).toFixed(1) + " " + cy + "a" + r + " " + r + " 0 1 0 " + 2 * r + " 0a" + r + " " + r + " 0 1 0 " + -2 * r + " 0";
      k++; i = j;
    }
    var w = Math.max(1, Math.min(n, k)) * 9, h = Math.max(1, Math.ceil(k / n)) * 9;
    return '<svg aria-hidden="true" width="' + w + '" viewBox="0 0 ' + w + " " + h + '">' + order.map(function (o) {
      var p = by[o], c = color(p.t);
      return '<path d="' + p.d + '"' + (p.on ? "" : ' class="pz-off"') + ' style="' + (p.shared ? "fill:none;stroke:" + c + ";stroke-width:1.1" : "fill:" + c) + '"></path>';
    }).join("") + "</svg>";
  }
  function count(xs) { return dimmed() ? num(xs.filter(hit).length) + L(" of ", " de ") + num(xs.length) : num(xs.length); }
  function cell(k, label, short, xs, n, unit) {
    if (!xs.length) return '<span class="pz-none">–</span>';
    return '<button type="button" class="pz-cell" data-pz="open" data-k="' + esc(k) + '" aria-expanded="' + (S.open === k) + '" aria-label="' + esc(label + ": " + count(xs)) + '"><span><em>' + esc(short) + " </em>" + count(xs) + "</span>" + dots(xs, n, unit) + "</button>";
  }
  // A row that is one single group opens from anywhere in it. The button of its dots does the same with the keyboard.
  function rowOpens(k) { return ' data-pz="row" data-k="' + esc(k) + '"'; }
  // With types chosen, what opens is what was asked for: it comes whole.
  var first = function () { return TYPES.length ? STEP : FIRST; };
  // The pieces of the open group, by type. "own": the feature of the row, which is not named again.
  function opened(title, xs, own) {
    var by = {}, order = [];
    xs.filter(hit).forEach(function (x) { if (!by[x.t]) { by[x.t] = []; order.push(x.t); } by[x.t].push(x); });
    return '<div class="pz-open"><header><h3>' + esc(title) + '</h3><button type="button" class="button" data-pz="open" data-k="' + esc(S.open) + '">' + L("Close", "Cerrar") + "</button></header>" + (order.length ? "" : "<p>" + L("None of these pieces matches the filter.", "Ninguna de estas piezas coincide con el filtro.") + "</p>") + order.map(function (t) {
      var ys = by[t].slice().sort(function (a, b) { return b.miss - a.miss; }), vis = ys.slice(0, MORE === t ? SHOW : first()), left = ys.length - vis.length, next = left <= STEP;
      return '<h4 class="pz-kind"><i style="background:' + color(t) + '"></i>' + esc(typeName(t)) + " <small>" + num(ys.length) + '</small></h4><ul class="pz-list">' + vis.map(function (x) {
        var o = x.feats.filter(function (f) { return f !== own; }), notes = [];
        if (x.rules) notes.push(x.miss ? '<span class="warn">' + plural(x.miss, "untested rule", "untested rules", "regla sin test", "reglas sin test") + "</span>" : plural(x.rules, "rule with a test", "rules with a test", "regla con test", "reglas con test"));
        if (o.length) notes.push('<span title="' + esc(o.join(", ")) + '">' + (own ? L("Also in ", "También en ") : L("In ", "En ")) + esc(o[0]) + (o.length > 1 ? L(" and " + num(o.length - 1) + " more", " y " + num(o.length - 1) + " más") : "") + "</span>");
        var where = [x.desc ? esc(x.desc) : "", BRAINS.length > 1 && BRAINS[x.c] ? esc(BRAINS[x.c].name) : ""].filter(Boolean).join(" · ");
        return '<li><div><a class="nm" href="' + esc(x.href) + '">' + esc(x.n) + '</a><a href="#/impact/' + encodeURIComponent(x.id) + '" aria-label="' + esc(L("Impact of ", "Impacto de ") + x.n) + '">' + L("Impact", "Impacto") + "</a></div>" + (where ? "<p>" + where + "</p>" : "") + (notes.length ? "<p>" + notes.join(" · ") + "</p>" : "") + "</li>";
      }).join("") + "</ul>" + (left ? '<p class="fd-more"><button type="button" class="button" data-pz="more" data-k="' + esc(t) + '">' + (next ? L("See all " + num(ys.length), "Ver las " + num(ys.length)) : L("Show " + num(STEP) + " more", "Mostrar " + num(STEP) + " más")) + "</button> <small>" + num(vis.length) + L(" of ", " de ") + num(ys.length) + "</small></p>" : "");
    }).join("") + "</div>";
  }
  var most = function (xs) { return xs.reduce(function (a, b) { return Math.max(a, b); }, 0); };
  function byFeature(xs) {
    var of = {}, ids = {}, rows = [], common = [], here = {};
    (D.features || []).forEach(function (f) { var n = featName(f.id); if (!of[n]) { of[n] = []; ids[n] = f.id; } });
    xs.forEach(function (x) { here[colOf(x.t)] = here[colOf(x.t)] || (x.t !== "file" && typed(x)); if (!x.feats.length) common.push(x); x.feats.forEach(function (n) { if (of[n]) of[n].push(x); }); });
    var row = function (key, name, ys) {
      var r = { key: key, name: name, xs: ys, files: ys.filter(function (x) { return x.t === "file"; }), cols: {} };
      ys.forEach(function (x) { if (x.t !== "file" && typed(x)) (r.cols[colOf(x.t)] = r.cols[colOf(x.t)] || []).push(x); });
      return r;
    };
    rows = Object.keys(of).map(function (n) { return row("f:" + n, n, of[n]); }).sort(function (a, b) { return b.xs.length - a.xs.length || a.name.localeCompare(b.name, L("en", "es")); });
    if (common.length) rows.push(row("common", L("Common code", "Código común"), common));
    var wide = function (cs) { return cs.reduce(function (n, c) { return n + c.w; }, 0); }, cols = COLS.filter(function (c) { return here[c.k]; });
    // With types chosen, the columns that stay share the room of the ones that go. In a narrow screen each one keeps its own.
    var grow = TYPES.length && cols.length && !(root && root.clientWidth <= 940) ? wide(COLS) / wide(cols) : 1;
    cols = cols.map(function (c) { var w = Math.floor(c.w * grow); return { k: c.k, t: c.t, w: w, n: Math.floor((w - 16) / 9) }; });
    var grid = ' style="grid-template-columns:minmax(0,1fr) ' + cols.map(function (c) { return c.w + "px"; }).join(" ") + '"';
    var unit = unitFor(most(rows.map(function (r) { return most(cols.map(function (c) { return (r.cols[c.k] || []).length; })); })), 640);
    var types = {}; xs.forEach(function (x) { if (x.t !== "file" && typed(x)) types[x.t] = colOf(x.t); });
    var heads = '<div class="pz-line pz-heads"' + grid + "><span></span>" + cols.map(function (c) {
      return "<span><b>" + c.t() + "</b>" + esc(Object.keys(types).filter(function (t) { return types[t] === c.k; }).sort(function (a, b) { return place(a) - place(b); }).map(function (t) { return typeName(t).toLowerCase(); }).join(", ")) + "</span>";
    }).join("") + "</div>";
    var empty = 0, without = 0, html = rows.filter(function (r) { if (!r.xs.length) empty++; else if (r.key !== "common" && !r.xs.some(typed)) without++; return r.xs.length && (!filtered() || r.xs.some(hit)); }).map(function (r) {
      var ys = r.xs.filter(typed), own = ys.filter(function (x) { return x.feats.length === 1; }).length, isCommon = r.key === "common", open = "", name = isCommon ? "" : r.name, whole = TYPES.length ? r.key + "|all" : "";
      if (whole && S.open === whole) open = opened(r.name + " · " + TYPES.map(typeName).join(", "), ys, name);
      cols.forEach(function (c) { if (S.open === r.key + "|" + c.k) open = opened(r.name + " · " + c.t(), r.cols[c.k] || [], name); });
      return '<div class="pz-row"><div class="pz-line' + (open && whole ? " on" : "") + '"' + (whole ? rowOpens(whole) : "") + grid + '><div class="pz-name"><b>' + (isCommon ? esc(r.name) : '<a href="#/f/' + encodeURIComponent(ids[r.name]) + '">' + esc(r.name) + "</a>") + "</b>" + (TYPES.length ? num(ys.length) + L(" of ", " de ") : "") + plural(r.xs.length, "piece", "pieces", "pieza", "piezas") +
        (isCommon ? L(" that no feature has as its own", " que ninguna funcionalidad tiene como propia") : own === ys.length ? "" : own ? L(", " + num(own) + " only its own", ", " + num(own) + " solo suyas") : L(", none only its own", ", ninguna solo suya")) +
        (r.files.length ? '<span class="pz-files">' + (dimmed() ? count(r.files) + " " + L("files", "archivos") : plural(r.files.length, "file", "files", "archivo", "archivos")) + "</span>" : "") + "</div>" +
        cols.map(function (c) { return cell(whole || r.key + "|" + c.k, r.name + ", " + c.t(), c.t(), r.cols[c.k] || [], c.n, unit); }).join("") + "</div>" + open + "</div>";
    }).join("");
    return { unit: unit, html: html ? heads + html : "", empty: empty, without: without };
  }
  function byType(xs) {
    var by = {}, order = [];
    xs.filter(typed).forEach(function (x) { if (!by[x.t]) { by[x.t] = []; order.push(x.t); } by[x.t].push(x); });
    var unit = unitFor(most(order.map(function (t) { return by[t].length; })), 2000);
    return { unit: unit, empty: 0, without: 0, html: order.filter(function (t) { return !filtered() || by[t].some(hit); }).map(function (t) {
      var ys = by[t], sh = ys.filter(function (x) { return x.feats.length > 1; }).length, no = ys.filter(function (x) { return !x.feats.length; }).length, k = "t:" + t;
      return '<div class="pz-row"><div class="pz-line one' + (S.open === k ? " on" : "") + '"' + rowOpens(k) + ' style="grid-template-columns:200px minmax(0,1fr)"><div class="pz-name"><b>' + esc(typeName(t)) + "</b>" + [sh ? plural(sh, "shared", "shared", "compartida", "compartidas") : "", no ? num(no) + L(" common code", " de código común") : ""].filter(Boolean).join(", ") + (sh || no ? "" : L("Each one of a single feature", "Cada pieza es de una sola funcionalidad")) + "</div>" +
        cell(k, typeName(t), "", ys, 88, unit) + "</div>" + (S.open === k ? opened(typeName(t), ys, "") : "") + "</div>";
    }).join("") };
  }
  function rowsHtml() {
    var xs = list(), feat = (D.features || []).length && S.by === "feat", types = [];
    xs.forEach(function (x) { if (types.indexOf(x.t) < 0 && (x.t !== "file" || !feat)) types.push(x.t); });
    // A chosen type that is not in this view or brain does not filter: it would leave the screen empty with nothing to turn off.
    TYPES = S.types.filter(function (t) { return types.indexOf(t) >= 0; });
    var g = feat ? byFeature(xs) : byType(xs);
    return '<div class="pz-legend" role="group" aria-label="' + L("Show only these types", "Ver solo estos tipos") + '">' + types.map(function (t) { return '<button type="button" data-pz="type" data-k="' + esc(t) + '" aria-pressed="' + (TYPES.indexOf(t) >= 0) + '"><i style="background:' + color(t) + '"></i>' + esc(typeName(t)) + "</button>"; }).join("") + (TYPES.length ? '<button type="button" class="all" data-pz="types">' + L("See all types", "Ver todos los tipos") + "</button>" : "") + '<span><i class="shared"></i>' + L("Hollow: several features share it", "Hueco: la comparten varias funcionalidades") + "</span>" +
      (g.unit > 1 ? "<span>" + L("Each dot is up to " + num(g.unit) + " pieces, so they all fit", "Cada punto son hasta " + num(g.unit) + " piezas, para que entren todas") + "</span>" : "") + "</div>" +
      (g.html || '<p class="empty">' + L("No piece matches what you chose. Try another word or remove the filter.", "Ninguna pieza coincide con lo que elegiste. Probá con otra palabra o quitá el filtro.") + "</p>") +
      (g.without ? '<p class="empty">' + plural(g.without, "feature has no pieces of the types you chose.", "features have no pieces of the types you chose.", "funcionalidad no tiene piezas de los tipos que elegiste.", "funcionalidades no tienen piezas de los tipos que elegiste.") + "</p>" : "") +
      (g.empty ? '<p class="empty">' + plural(g.empty, "feature has no code assigned here.", "features have no code assigned here.", "funcionalidad no tiene código asignado acá.", "funcionalidades no tienen código asignado acá.") + "</p>" : "");
  }
  function html() {
    var xs = list(), n = { own: 0, shared: 0, common: 0 }, miss = 0, any = (D.features || []).length;
    xs.forEach(function (x) { n[kind(x)]++; if (x.miss) miss++; });
    if (!xs.length) return '<p class="notice">' + L("There is no code indexed here. It is read with ", "No hay código indexado acá. Se lee con ") + "<code>flowbrain index</code>" + L(" and ", " y ") + "<code>flowbrain compile</code>.</p>";
    var part = function (k, text) { return '<button type="button" data-pz="part" data-k="' + k + '" aria-pressed="' + (S.part === k) + '" style="flex-grow:' + Math.max(1, Math.round(10 * n[k] / xs.length)) + '"><b>' + num(n[k]) + "</b>" + text + "</button>"; };
    var lens = function (k, text) { return '<button type="button" data-pz="by" data-k="' + k + '" aria-pressed="' + (S.by === k) + '">' + text + "</button>"; };
    return "<h2>" + L("What each feature is made of", "De qué está hecha cada funcionalidad") + '</h2><p class="subtitle">' + L("Each dot is a piece of code. Click a group of dots to see which ones they are; from each one you go to its card or its impact. Choose one or more types to see only those.", "Cada punto es una pieza de código. Tocá un grupo de puntos para ver cuáles son; desde cada una vas a su ficha o a su impacto. Elegí uno o más tipos para ver solo esos.") + "</p>" +
      (any ? '<div class="pz-parts" role="group" aria-label="' + L("Whose code it is", "De quién es el código") + '">' + part("own", L("belong to a single feature", "son de una sola funcionalidad")) + part("shared", L("are shared by several", "las comparten varias")) + part("common", L("are common code", "son código común")) + "</div>"
        : '<p class="notice">' + L("There are no features yet, so the pieces go by type. ", "Todavía no hay funcionalidades, así que las piezas van por tipo. ") + '<a href="#/features">' + L("See how to create them", "Ver cómo crearlas") + "</a></p>") +
      '<div class="pz-tools">' + (any ? '<div class="pz-lens" role="group" aria-label="' + L("Group", "Agrupar") + '">' + lens("feat", L("By feature", "Por funcionalidad")) + lens("type", L("By type", "Por tipo")) + "</div>" : "") +
      '<input type="search" data-pz="find" aria-label="' + L("Search a piece", "Buscar una pieza") + '" placeholder="' + L("Name or file: its dots light up", "Nombre o archivo: se encienden sus puntos") + '" value="' + esc(S.q) + '">' +
      (miss || S.miss ? '<button type="button" class="pz-miss" data-pz="miss" aria-pressed="' + S.miss + '">' + plural(miss, "piece with untested rules", "pieces with untested rules", "pieza con reglas sin test", "piezas con reglas sin test") + "</button>" : "") + '</div><div id="pz-rows">' + rowsHtml() + "</div>";
  }
  // Repaints the screen and leaves the focus on the same control.
  function paint(b, mouse) {
    var box = document.getElementById("pz"), a = b && b.getAttribute("data-pz"), k = b && b.getAttribute("data-k");
    if (a === "row") a = "open";
    if (!box) return;
    box.innerHTML = html();
    if (a && box.querySelectorAll) Array.prototype.some.call(box.querySelectorAll("[data-pz]"), function (e) { if (e.getAttribute("data-pz") !== a || e.getAttribute("data-k") !== k) return false; e.focus({ preventScroll: true, focusVisible: !mouse }); return true; });
  }
  function onClick(ev) {
    var b = ev.target && ev.target.closest ? ev.target.closest("[data-pz]") : null, a = b && b.getAttribute("data-pz"), k = b && b.getAttribute("data-k");
    // The name of the row is a link to its feature: it goes there, it does not open the row.
    if (!a || a === "find" || (a === "row" && ev.target.closest("a"))) return;
    if (a === "open" || a === "row") { S.open = S.open === k ? "" : k; MORE = ""; }
    if (a === "by") { S.by = k; S.open = ""; }
    if (a === "part") S.part = S.part === k ? "" : k;
    if (a === "type") S.types = TYPES.indexOf(k) >= 0 ? TYPES.filter(function (t) { return t !== k; }) : TYPES.concat(k);
    // What was open in a row stays open, now with the types chosen.
    if (a === "type" && S.by === "feat") S.open = S.open.replace(/\|[^|]*$/, "|all");
    if (a === "types") S.types = [];
    if (a === "miss") S.miss = !S.miss;
    if (a === "more") { SHOW = (MORE === k ? SHOW : 0) + STEP + (MORE === k ? 0 : first()); MORE = k; }
    save();
    paint(b, ev.detail > 0);
  }
  // While typing only the rows are repainted, so the box keeps its cursor.
  function onInput(ev) {
    if (!ev.target || !ev.target.getAttribute || ev.target.getAttribute("data-pz") !== "find") return;
    S.q = ev.target.value; save();
    var r = document.getElementById("pz-rows"); if (r) r.innerHTML = rowsHtml();
  }
  if (root) { root.addEventListener("click", onClick); root.addEventListener("input", onInput); }
  if (window.filtersBrain && window.filtersBrain.onBrain) window.filtersBrain.onBrain(function () { paint(null); });
  function show() {
    if (!root) return;
    root.innerHTML = "<h1>" + L("Features", "Funcionalidades") + "</h1>" + (window.screensBrain ? window.screensBrain.tabs("code") : "") + '<div id="pz">' + html() + "</div>";
  }
  window.piecesBrain = {
    show: show,
    // The rules a file meets, once each: { f: feature, e: rule }.
    rules: function (id) { all(); var seen = {}; return (RULES[id] || []).filter(function (r) { if (seen[r.k]) return false; seen[r.k] = true; return true; }); }
  };
})();
`;
