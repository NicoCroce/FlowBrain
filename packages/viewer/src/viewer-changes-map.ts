/**
 * The "Map 2D" tab of a change (`#/change/<id>/map`): one box per brain, the columns of each brain from left to right,
 * the pieces as 176×70 nodes and the calls between them as curves; the jumps from one brain to another are gold. The
 * size is calculated from the nodes (there can be hundreds) and inside each column the nodes are ordered by the
 * barycenter of their neighbors to cut the crossings. It sets `window.changesMap`; the screen (viewer-changes) owns the
 * state and calls `paint(analysis, state, helpers)`. Plain JavaScript inside `String.raw`: no backticks or `${`.
 */
export const CHANGES_MAP_JS = String.raw`
(function () {
  "use strict";
  var W = 176, H = 70, COL = 220, ROW = 110, TOP = 80, PAD = 16, GAP = 44;
  var PALETTE = ["var(--screen)", "var(--endpoint)", "var(--component)", "var(--table)", "var(--repo)", "var(--ext)", "var(--db)", "var(--queue)"];
  var cache = { key: "", map: null, lay: null };
  var MANY = 60;

  var say = window.changesSay || function (t) { return String(t); };
  // Two pieces are told apart by the end of their name (the last part of a route, the method of a class): that is what stays
  // when it does not fit. The whole name is in the title and in the card below.
  function shortName(n) {
    var t = String(n.name), MAX = 22, m;
    if (t.length <= MAX) return t;
    if ((m = /^([A-Z]+) (.*?)((?:\/[^\/]+){1,2})$/.exec(t))) { var tail = m[3]; if (m[1].length + tail.length + 2 > MAX) tail = tail.slice(tail.lastIndexOf("/")); return m[1] + " …" + (tail.length + m[1].length + 2 > MAX ? tail.slice(-(MAX - m[1].length - 2)) : tail); }
    var dot = t.lastIndexOf(".");
    if (dot > 0 && t.length - dot < MAX - 4) return t.slice(0, MAX - 1 - (t.length - dot)) + "…" + t.slice(dot);
    return t.slice(0, 9) + "…" + t.slice(-(MAX - 10));
  }

  // Where each node goes: boxes by brain, columns inside, order inside each column by the barycenter of the neighbors.
  function layout(M) {
    if (cache.map === M) return cache.lay;
    var brains = (M.brains || []).slice(), byBrain = {}, nodes = M.nodes || [], byId = {};
    nodes.forEach(function (n) { byId[n.id] = n; if (brains.indexOf(n.brain) < 0) brains.push(n.brain); (byBrain[n.brain] = byBrain[n.brain] || []).push(n); });
    var cols = [], boxes = [], x = 8;
    brains.forEach(function (b, bi) {
      var ns = byBrain[b];
      if (!ns || !ns.length) return;
      var keys = [];
      ns.forEach(function (n) { if (keys.indexOf(n.column) < 0) keys.push(n.column); });
      keys.sort(function (a, c) { return a - c; });
      keys.forEach(function (k, i) { cols.push({ brain: b, nodes: ns.filter(function (n) { return n.column === k; }), x: x + PAD + i * COL }); });
      var w = PAD * 2 + (keys.length - 1) * COL + W;
      boxes.push({ brain: b, x: x, w: w, color: PALETTE[bi % PALETTE.length], rows: 0 });
      x += w + GAP;
    });
    var colOf = {}, pos = {};
    cols.forEach(function (c, ci) { c.nodes.forEach(function (n, i) { colOf[n.id] = ci; pos[n.id] = i; }); });
    var near = {};
    (M.edges || []).forEach(function (e) {
      if (!byId[e.from] || !byId[e.to] || e.from === e.to) return;
      (near[e.from] = near[e.from] || []).push(e.to);
      (near[e.to] = near[e.to] || []).push(e.from);
    });
    function sweep(ci, forward) {
      var c = cols[ci], bar = {};
      c.nodes.forEach(function (n) {
        var s = 0, k = 0;
        (near[n.id] || []).forEach(function (o) { if (forward ? colOf[o] < ci : colOf[o] > ci) { s += pos[o]; k++; } });
        bar[n.id] = k ? s / k : pos[n.id];
      });
      var order = c.nodes.map(function (n, i) { return { n: n, i: i }; });
      order.sort(function (a, b) { return bar[a.n.id] - bar[b.n.id] || a.i - b.i; });
      c.nodes = order.map(function (o) { return o.n; });
      c.nodes.forEach(function (n, i) { pos[n.id] = i; });
    }
    for (var it = 0; it < 6; it++) {
      for (var i = 1; i < cols.length; i++) sweep(i, true);
      for (var j = cols.length - 2; j >= 0; j--) sweep(j, false);
    }
    var at = {}, bottom = 0;
    cols.forEach(function (c) {
      c.nodes.forEach(function (n, i) { at[n.id] = { x: c.x, y: TOP + i * ROW }; });
      boxes.forEach(function (b) { if (b.brain === c.brain && c.nodes.length > b.rows) b.rows = c.nodes.length; });
    });
    boxes.forEach(function (b) { b.h = TOP - 16 + (b.rows - 1) * ROW + H + PAD; if (16 + b.h > bottom) bottom = 16 + b.h; });
    var lay = { boxes: boxes, at: at, width: Math.max(x - GAP + 8, 8), height: bottom + 16 };
    cache.map = M; cache.lay = lay;
    return lay;
  }

  var TYPE = { screen: ["Screen", "Pantalla"], method: ["Method", "Método"], endpoint: ["Endpoint", "Endpoint"], table: ["Table", "Tabla"], queue: ["Queue", "Cola"], file: ["File", "Archivo"], component: ["Component", "Componente"], ext: ["External", "Externo"], hook: ["Hook", "Hook"], function: ["Function", "Función"], class: ["Class", "Clase"], svc: ["Service", "Servicio"], lib: ["Library", "Librería"], db: ["Database", "Base de datos"], feat: ["Feature", "Funcionalidad"] };
  var LAYER = { interface: ["Interface", "Interfaz"], entry: ["Entry", "Entrada"], logic: ["Logic", "Lógica"], domain: ["Domain", "Dominio"], data: ["Data", "Datos"] };
  function typeText(n, L) {
    var t = TYPE[n.type] ? L(TYPE[n.type][0], TYPE[n.type][1]) : n.type;
    if (n.layer && LAYER[n.layer] && (n.type === "method" || n.type === "function")) t += " · " + L(LAYER[n.layer][0], LAYER[n.layer][1]);
    else if (n.front && (n.type === "method" || n.type === "function")) t += " · " + L("Front", "Front");
    return t;
  }
  var low = function (n) { return !!(n.coverage && n.coverage.total > 0 && n.coverage.covered < n.coverage.total); };
  var BORDER = { changed: "var(--feat)", related: "var(--accent)", affected: "var(--line)" };

  // Which nodes are in the light: a node with no use case is always seen; the rest, if one of its cases is on; with "only", just what lacks coverage.
  function visible(n, S) {
    var byCase = !n.cases.length || n.cases.some(function (c) { return !S.mapOn || S.mapOn[c]; });
    return byCase && (!S.only || low(n));
  }

  // The main path of a big map: for each piece that changes (of the chosen cases), the shortest way up to a screen (or to
  // where its chain starts) and the shortest way down to the data (a table, a queue, an external service). It is end to end
  // and can be read; the whole walk, with everything those pieces call, is one click away.
  function mainPath(M, S) {
    var up = {}, down = {}, byId = {}, keep = {};
    M.nodes.forEach(function (n) { byId[n.id] = n; });
    (M.edges || []).forEach(function (e) { if (!byId[e.from] || !byId[e.to]) return; (down[e.from] = down[e.from] || []).push(e.to); (up[e.to] = up[e.to] || []).push(e.from); });
    var DATA = { table: 1, queue: 1, ext: 1, db: 1 };
    function way(start, next, end) {
      var from = {}, q = [start], i = 0, last = null;
      from[start] = "";
      for (; i < q.length; i++) {
        var id = q[i], xs = next[id] || [];
        if (id !== start && end(byId[id], xs)) { last = id; break; }
        xs.forEach(function (x) { if (from[x] === undefined) { from[x] = id; q.push(x); } });
      }
      for (var k = last; k; k = from[k]) keep[k] = true;
      return last !== null;
    }
    M.nodes.forEach(function (n) {
      if (n.state === "affected" || !visible(n, { mapOn: S.mapOn })) return;
      keep[n.id] = true;
      if (!way(n.id, up, function (x) { return x.type === "screen"; })) way(n.id, up, function (x, xs) { return !xs.length; });
      way(n.id, down, function (x) { return !!DATA[x.type]; });
    });
    return { brains: M.brains, notices: M.notices, nodes: M.nodes.filter(function (n) { return keep[n.id]; }), edges: (M.edges || []).filter(function (e) { return keep[e.from] && keep[e.to]; }) };
  }

  function paint(A, S, h) {
    var W0 = A.map, M = W0, L = h.L, esc = h.esc;
    var cv = h.elem("ch-mapcv"), ctl = h.elem("ch-mapctl"), lg = h.elem("ch-maplg"), det = h.elem("ch-mapdet"), sc = h.elem("ch-mapsc");
    var notices = (M.notices || []).concat([]);
    if (!M.nodes || !M.nodes.length) {
      if (ctl) ctl.innerHTML = "";
      if (sc) sc.className = "";
      if (cv) cv.innerHTML = '<div class="ch-note">' + L("The map is empty: no piece of the use cases this change touches could be drawn.", "El mapa está vacío: no se pudo dibujar ninguna pieza de los casos de uso que toca este cambio.") +
        (notices.length ? '<ul class="ch-list">' + notices.map(function (t) { return "<li>" + esc(say(t)) + "</li>"; }).join("") + "</ul>" : " " + L("The reason is not in the data: re-analyze the change.", "El motivo no vino en los datos: volvé a analizar el cambio.")) + "</div>";
      if (lg) lg.innerHTML = "";
      if (det) det.innerHTML = "";
      return;
    }
    if (sc) sc.className = "ch-card ch-mapsc";
    // With nothing changed in it there is no path to follow: the whole walk is drawn.
    var big = W0.nodes.length > MANY && W0.nodes.some(function (n) { return n.state !== "affected"; }), whole = !big || S.mapAll === true;
    if (!whole) {
      var key = JSON.stringify(S.mapOn);
      if (cache.map0 !== W0 || cache.key !== key) { cache.map0 = W0; cache.key = key; cache.main = mainPath(W0, S); }
      M = cache.main;
    }
    var lay = layout(M), byId = {};
    M.nodes.forEach(function (n) { byId[n.id] = n; });
    var vis = {};
    M.nodes.forEach(function (n) { vis[n.id] = visible(n, S); });
    if (!S.mapSel || !byId[S.mapSel]) {
      var first = null;
      M.nodes.forEach(function (n) { if (!first && n.state === "changed") first = n; });
      S.mapSel = (first || M.nodes[0] || { id: "" }).id;
    }
    var cases = A.cases || [];
    var sp = h.split(cases, function (c) { return !!S.mapOn && !!S.mapOn[c.id]; }), anyOn = !S.mapOn || cases.some(function (c) { return S.mapOn[c.id]; });
    if (ctl) ctl.innerHTML = '<div class="ch-col" style="gap:10px"><div class="ch-row ch-sp" style="align-items:flex-start"><div class="ch-row" style="gap:6px;flex:1 1 420px"><span class="ch-s ch-mid">' + L("Use cases", "Casos de uso") + "</span>" +
      sp.shown.map(function (c) {
        var on = !S.mapOn || !!S.mapOn[c.id];
        return '<button type="button" class="ch-b' + (on ? " on" : "") + '" aria-pressed="' + on + '" data-a="mapcase" data-k="' + esc(c.id) + '" title="' + esc(c.feature.name) + '">' + esc(h.caseTitle(c)) + "</button>";
      }).join("") + h.more(sp) + (sp.folds ? '<button type="button" class="ch-b" data-a="mapcases" data-k="' + (anyOn ? "none" : "all") + '">' + (anyOn ? L("None", "Ninguno") : L("All", "Todos")) + "</button>" : "") +
      '</div><button type="button" class="ch-b' + (S.only ? " on" : "") + '" aria-pressed="' + !!S.only + '" data-a="maponly">' + L("Highlight what is left to cover", "Resaltar lo que falta cubrir") + "</button></div>" +
      (big ? '<div class="ch-row" style="gap:6px"><button type="button" class="ch-b' + (whole ? "" : " on") + '" aria-pressed="' + !whole + '" data-a="mapwhole" data-k="0">' + L("Main path", "Camino principal") + '</button><button type="button" class="ch-b' + (whole ? " on" : "") + '" aria-pressed="' + whole + '" data-a="mapwhole" data-k="1">' + L("Whole walk", "Todo el recorrido") + ' <span class="ch-soft">' + h.num(W0.nodes.length) + '</span></button><span class="ch-s ch-mid">' +
        (whole ? L("All the pieces the change touches or reaches.", "Todas las piezas que el cambio toca o alcanza.") : L("From the screen to what changes and to the data: " + h.num(M.nodes.length) + " of " + h.num(W0.nodes.length) + " pieces.", "De la pantalla a lo que cambia y a los datos: " + h.num(M.nodes.length) + " de " + h.num(W0.nodes.length) + " piezas.")) + "</span></div>" : "") + "</div>";
    if (!M.nodes.length) {
      if (cv) cv.innerHTML = '<p class="ch-mid" style="padding:18px">' + (anyOn ? L("The chosen use cases have no changed piece in the map. Choose another one, or see the whole walk.", "Los casos elegidos no tienen ninguna pieza cambiada en el mapa. Elegí otro, o mirá todo el recorrido.") : L("Choose a use case to see its path, or see the whole walk.", "Elegí un caso de uso para ver su camino, o mirá todo el recorrido.")) + "</p>";
      if (lg) lg.innerHTML = "";
      if (det) det.innerHTML = "";
      return;
    }
    var scroll = sc ? [sc.scrollLeft, sc.scrollTop] : null;
    var svg = "", btn = "", boxes = "";
    lay.boxes.forEach(function (b) {
      boxes += '<div class="ch-mapbox" style="left:' + b.x + "px;top:16px;width:" + b.w + "px;height:" + b.h + "px;border-color:" + b.color + '"></div><span class="ch-mapbl" style="left:' + (b.x + PAD) + "px;top:28px;color:" + b.color + '">' + esc(b.brain) + "</span>";
    });
    (M.edges || []).forEach(function (ed) {
      var a = lay.at[ed.from], z = lay.at[ed.to];
      if (!a || !z) return;
      var x1 = a.x + W, y1 = a.y + H / 2, x2 = z.x, y2 = z.y + H / 2, d;
      if (x2 > x1) { var dx = Math.max(22, (x2 - x1) / 2); d = "M" + x1 + " " + y1 + " C" + (x1 + dx) + " " + y1 + " " + (x2 - dx) + " " + y2 + " " + x2 + " " + y2; }
      else if (a.x === z.x) { d = "M" + x1 + " " + y1 + " C" + (x1 + 40) + " " + y1 + " " + (x1 + 40) + " " + y2 + " " + x1 + " " + y2; }
      else { x1 = a.x; x2 = z.x + W; var dl = Math.max(22, (x1 - x2) / 2); d = "M" + x1 + " " + y1 + " C" + (x1 - dl) + " " + y1 + " " + (x2 + dl) + " " + y2 + " " + x2 + " " + y2; }
      var cross = ed.crosses || byId[ed.from].brain !== byId[ed.to].brain, shown = vis[ed.from] && vis[ed.to];
      svg += '<path d="' + d + '" style="stroke:' + (cross ? "var(--lib)" : "var(--ch-edge)") + ";stroke-width:" + (cross ? 2 : 1.5) + ";opacity:" + (shown ? 1 : 0.15) + '"></path>';
    });
    M.nodes.forEach(function (n) {
      var p = lay.at[n.id], sel = S.mapSel === n.id, cov = n.coverage && n.coverage.total > 0 ? L(n.coverage.covered + " of " + n.coverage.total + " covered", n.coverage.covered + " de " + n.coverage.total + " cubiertas") : "";
      btn += '<button type="button" class="ch-node' + (sel ? " sel" : "") + '" data-a="mapsel" data-k="' + esc(n.id) + '" aria-pressed="' + sel + '" title="' + esc(n.name) + '" style="left:' + p.x + "px;top:" + p.y + "px;border:" + (sel ? 2 : 1) + "px solid " + (BORDER[n.state] || BORDER.affected) + ";opacity:" + (vis[n.id] ? 1 : 0.22) + '">' +
        '<span class="t">' + esc(typeText(n, L)) + '</span><span class="n">' + esc(shortName(n)) + "</span>" + (cov ? '<span class="v" style="color:' + (low(n) ? "var(--attention)" : "var(--good)") + '">' + esc(cov) + "</span>" : "") + "</button>";
    });
    if (cv) cv.innerHTML = '<div class="ch-mapin" style="width:' + lay.width + "px;height:" + lay.height + 'px">' + boxes + '<svg width="' + lay.width + '" height="' + lay.height + '" aria-hidden="true" fill="none">' + svg + "</svg>" + btn + "</div>";
    if (sc && scroll) { sc.scrollLeft = scroll[0]; sc.scrollTop = scroll[1]; }
    var pr = h.isPr;
    if (lg) lg.innerHTML = '<div class="ch-row ch-s ch-mid"><span class="ch-chip ch-att">' + (pr ? L("Changes in this PR", "Cambia en este PR") : L("Changes here", "Cambia acá")) + '</span><span class="ch-chip ch-blu">' + L("Changes in the related PR", "Cambia en el PR relacionado") + '</span><span class="ch-chip">' + L("Affected, does not change", "Afectada, no cambia") + '</span><span class="ch-edge-leg"><i></i>' + L("Jump to another brain", "Salto a otro cerebro") + "</span><span>" + L("The number says how many of its new lines have a test.", "El número dice cuántas de sus líneas nuevas tienen un test.") + "</span></div>" +
      (notices.length ? '<ul class="ch-list">' + notices.map(function (t) { return "<li>" + esc(say(t)) + "</li>"; }).join("") + "</ul>" : "");
    var s = byId[S.mapSel], st = { changed: [pr ? L("Changes in this PR", "Cambia en este PR") : L("Changes here", "Cambia acá"), "ch-att"], related: [L("Changes in the related PR", "Cambia en el PR relacionado"), "ch-blu"], affected: [L("Affected, does not change", "Afectada, no cambia"), ""] }[s.state] || ["", ""];
    var names = s.cases.map(function (id) { var c = null; cases.forEach(function (x) { if (x.id === id) c = x; }); return c ? h.caseTitle(c) : id; });
    if (det) det.innerHTML = '<div class="ch-row ch-sp"><div class="ch-row"><h2>' + esc(s.name) + '</h2><span class="ch-chip">' + esc(typeText(s, L)) + '</span><span class="ch-chip ' + st[1] + '">' + esc(st[0]) + '</span></div><div class="ch-row ch-s">' +
      (s.file ? '<a href="' + esc(h.href("code", { file: s.file })) + '">' + L("See its code", "Ver su código") + "</a>" : "") + '<a href="' + esc(h.href("tests", s.cases.length ? { "case": s.cases[0] } : null)) + '">' + L("See its tests", "Ver sus pruebas") + "</a></div></div>" +
      '<p class="ch-mid">' + (s.ev ? '<span class="ch-m">' + esc(s.ev) + "</span>" : "") + (s.coverage && s.coverage.total > 0 ? (s.ev ? " · " : "") + L(s.coverage.covered + " of " + s.coverage.total + " lines covered", s.coverage.covered + " de " + s.coverage.total + " líneas cubiertas") : "") + "</p>" +
      '<p class="ch-s ch-mid">' + L("Use cases: ", "Casos de uso: ") + (names.length ? esc(names.join(", ")) : L("none: it is always shown", "ninguno: se ve siempre")) + "</p>";
  }
  window.changesMap = { paint: paint, layout: layout };
})();
`;
