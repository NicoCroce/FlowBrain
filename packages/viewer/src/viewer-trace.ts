/**
 * The views of the 3D Map's full traceability (dec. 238), which go INSIDE the map's function
 * (`GRAPH3D_JS`): they share its scope (D, byId, by, TZ, RED, BRAINS, colorC, L, esc…).
 *
 * - "Diagram (2D)": the chain as a flow chart from left to right, in SVG and with no libraries. Each brain is
 *   a box with a neon border in its color (the same as the 3D map); inside, one column per piece type (Feature →
 *   Screen → Hook / Component → File | Endpoint → Method → Table | Queue; methods, by architecture layer). The boxes follow the direction of the
 *   jumps; within each column, the order lowers the crossings (barycenter). Jumps between brains go in gold with
 *   their label ("→ nestjs-api · HTTP"), seen on the lit path; internal edges, gray with running dashes. Dragging pans, the wheel
 *   zooms, and −, + and "Fit" do the same with buttons.
 * - The node card: what the graph knows about a piece of the chain, by type, with "See code", "Trace from here"
 *   and "Ask the agent". It shows ONLY what the graph has; what is missing is said to be missing.
 *
 * Plain JavaScript inside `String.raw`: no backticks or `${`.
 */
export const TRACE_VIEWS_JS = String.raw`
  // ---------- Diagrama (2D) ----------
  var DG = null;
  // Set by whoever embeds the diagram (an open change): which pieces it touches.
  var MARKED = null, MARKTEXT = "";
  var DG_NW = 206, DG_NH = 46, DG_GY = 12, DG_GX = 58, DG_PAD = 48, DG_TIT = 46, DG_GB = 150, DG_ROWS = 14;
  /** The brains of the chain in the direction of the jumps: first the one that calls others the most and receives the least. */
  function brainsInOrder(r) {
    var cs = [], balance = {}, idx = {};
    r.nodes.forEach(function (x) { idx[x.id] = x; if (cs.indexOf(x.c) < 0) cs.push(x.c); });
    r.edges.forEach(function (a) { if (!a.crosses) return; var ca = idx[a.from], cb = idx[a.to]; if (!ca || !cb) return; balance[ca.c] = (balance[ca.c] || 0) - 1; balance[cb.c] = (balance[cb.c] || 0) + 1; });
    return cs.sort(function (a, b) { return (balance[a] || 0) - (balance[b] || 0) || a - b; });
  }
  var nameBrain = function (c) { return BRAINS[c] ? BRAINS[c].name : ""; };
  /** What each piece is, for its box's label: a front-end step is a hook or function; a back-end one, a method. */
  function typeTxt(x) {
    if (x.type === "method") return x.layer === 2 ? L("Hook / function", "Hook / función") : L("Method", "Método");
    if (x.type === "wrapper") return L("Wrapper", "Envoltura") + " · " + roleTxt(x.role);
    return TYPE[x.type] ? TYPE[x.type].one : x.type;
  }
  var nameShort = function (x) { return x.type === "file" || x.type === "test" ? x.name.slice(x.name.lastIndexOf("/") + 1) : x.name; };
  /** What travels in a jump between brains: over a queue, an event or HTTP. */
  function classByHop(a, idx) {
    var p = idx[a.from], q = idx[a.to];
    if ((p && p.type === "queue") || (q && q.type === "queue") || a.verb === "publishes_to" || a.verb === "consumes_from") return L("queue", "cola");
    if (/evento|emite|event/.test(a.verb || "")) return L("event", "evento");
    return "HTTP";
  }
  function el(tag, at, parentItem) {
    // The SVG namespace comes from the <svg> the HTML already built (so the page names no URL).
    var e = document.createElementNS(DG.svg.namespaceURI, tag);
    Object.keys(at || {}).forEach(function (k) { e.setAttribute(k, at[k]); });
    if (parentItem) parentItem.appendChild(e);
    return e;
  }
  /**
   * What the diagram draws (dec. 246-247): the core's reading (traceView: without cross-cutting pieces, with the
   * methods by level), with each piece's column.
   */
  // The architecture layers of the methods (dec. 280), in flow order: [id, English, Spanish, what it groups].
  var LAYERS_ARQ = [
    ["interface", "Interface", "Interfaz", "components and views", "componentes y vistas"],
    ["entry", "Entry", "Entrada", "controllers, routes, resolvers", "controladores, rutas, resolvers"],
    ["logic", "Logic", "Lógica", "services, use cases, handlers", "servicios, casos de uso, handlers"],
    ["domain", "Domain", "Dominio", "entities, models, types", "entidades, modelos, tipos"],
    ["data", "Data", "Datos", "repositories, clients, adapters", "repositorios, clientes, adaptadores"],
    ["no_layer", "No layer", "Sin capa", "neither the project nor the file's name or folder says which layer it is: it is shown as it is, not forced into one", "ni el proyecto ni el nombre o la carpeta del archivo dicen de qué capa es: se muestra así, no se la mete en una"]
  ];
  var layerArq = function (c) { for (var i = 0; i < LAYERS_ARQ.length; i++) if (LAYERS_ARQ[i][0] === c) return LAYERS_ARQ[i]; return LAYERS_ARQ[LAYERS_ARQ.length - 1]; };
  var layerTxt = function (c) { var k = layerArq(c); return L(k[1], k[2]); };
  var layerThat = function (c) { var k = layerArq(c); return L(k[3], k[4]); };
  /** The methods of the switched-off layers (the ids traceView hides); used by the diagram and the 3D. */
  function hideByLayer(v0, off) {
    off = off || (DG && DG.layerOff) || {};
    return Object.keys(v0.column).filter(function (id) { return off[v0.column[id].layer]; });
  }
  /** A piece's depth, in words (dec. 281). */
  function depthTxt(x) {
    if (x.side === "origin") return L("Depth 0: it is the start", "Profundidad 0: es el inicio");
    return L("Depth " + x.depth + (x.side === "up" ? " above" : " below") + " the start (fewest hops)", "Profundidad " + x.depth + (x.side === "up" ? " por encima" : " por debajo") + " del inicio (la menor cantidad de saltos)");
  }
  /** layerOff: the switched-off layers (by default, the diagram's). */
  function diagramView(r, showAll, layerOff) {
    indices();
    var v0 = traceView(r, IX.recs, showAll), v = v0;
    // The layers of the chain's methods and how many there are in each (with everything in view).
    var count = {};
    Object.keys(v0.column).forEach(function (id) { var c = v0.column[id].layer; count[c] = (count[c] || 0) + 1; });
    // Without a built diagram (a test, the reading alone), there are no switched-off layers.
    var est = DG || {};
    est.layers = LAYERS_ARQ.filter(function (k) { return count[k[0]]; }).map(function (k) { return { c: k[0], howMany: count[k[0]] }; });
    est.layerOff = layerOff || est.layerOff || {};
    // The switched-off layers go away, their relations do not: the core bridges from what remains in view to what they touched (dec. 260, 282).
    var hide = hideByLayer(v0, est.layerOff);
    if (hide.length) v = traceView(r, IX.recs, showAll, hide);
    // The column: the piece type and, for methods, their layer and the order of the calls within it (core, dec. 282).
    v.nodes.forEach(function (x) { var k = v0.column[x.id]; x._cc = k; x._col = k ? x.layer + k.key / 10 + (k.order + 1) / 1e6 : x.layer; });
    return v;
  }
  /** Places each piece: one box per brain, one column per type (methods, by architecture layer), order by barycenter. */
  function arrangeDiagram(r) {
    var idx = {}, vec = {};
    r.nodes.forEach(function (x, i) { idx[x.id] = x; x._i = i; vec[x.id] = []; });
    r.edges.forEach(function (a) { if (vec[a.from] && vec[a.to]) { vec[a.from].push(a.to); vec[a.to].push(a.from); } });
    var order = brainsInOrder(r), cols = [], boxes = [];
    order.forEach(function (c) {
      var byLayer = {};
      r.nodes.forEach(function (x) { var k = x._col === undefined ? x.layer : x._col; if (x.c === c) (byLayer[k] = byLayer[k] || []).push(x); });
      var ks = Object.keys(byLayer).map(Number).sort(function (a, b) { return a - b; });
      var box = { c: c, cols: [] };
      ks.forEach(function (k) {
        var l = byLayer[k].sort(function (p, q) { var lp = p.side === "up" ? 0 : p.side === "origin" ? 1 : 2, lq = q.side === "up" ? 0 : q.side === "origin" ? 1 : 2; return lp - lq || p.dist - q.dist || p._i - q._i; });
        var col = { layer: Math.floor(k), cc: l[0]._cc, nodes: l, box: box };
        box.cols.push(col); cols.push(col);
      });
      boxes.push(box);
    });
    // Barycenter: each column is sorted by the mean row of its already placed neighbors (forward, back and forward).
    var row = {};
    var numberItem = function () { cols.forEach(function (col) { col.nodes.forEach(function (x, i) { row[x.id] = i - (col.nodes.length - 1) / 2; }); }); };
    numberItem();
    var barrer = function (list) {
      list.forEach(function (col) {
        var weight = {};
        col.nodes.forEach(function (x) {
          var vs = vec[x.id].filter(function (v) { return row[v] !== undefined && idx[v].layer !== x.layer; });
          weight[x.id] = vs.length ? vs.reduce(function (s, v) { return s + row[v]; }, 0) / vs.length : row[x.id];
        });
        col.nodes.sort(function (p, q) { return weight[p.id] - weight[q.id] || p._i - q._i; });
        col.nodes.forEach(function (x, i) { row[x.id] = i - (col.nodes.length - 1) / 2; });
      });
    };
    barrer(cols); barrer(cols.slice().reverse()); barrer(cols);
    // Measures: a long column is split into sub-columns of DG_ROWS.
    var pos = {}, x0 = 0, heightMax = 0;
    boxes.forEach(function (box) {
      var x = x0 + DG_PAD, height = 0;
      box.cols.forEach(function (col) {
        col.sub = Math.ceil(col.nodes.length / DG_ROWS);
        col.rows = Math.min(DG_ROWS, col.nodes.length);
        col.x = x; col.width = col.sub * DG_NW + (col.sub - 1) * 16;
        // An endpoint with a wrapper carries its strip inside the box: its column's row grows for everyone.
        col.extra = 0;
        col.nodes.forEach(function (n) { n.strip = n.type === "endpoint" ? pullsFrom(n.id) : null; if (n.strip) col.extra = Math.max(col.extra, n.strip.rows * DG_STRIP_ROW + 9); });
        col.rh = DG_NH + col.extra;
        x += col.width + DG_GX;
        height = Math.max(height, col.rows * (col.rh + DG_GY) - DG_GY);
      });
      box.x = x0; box.width = x - DG_GX + DG_PAD - x0; box.heightBody = height;
      box.height = height + DG_TIT + DG_PAD + 22;
      heightMax = Math.max(heightMax, box.height);
      x0 += box.width + DG_GB;
    });
    boxes.forEach(function (box) {
      box.y = (heightMax - box.height) / 2;
      box.cols.forEach(function (col) {
        var h = col.rows * (col.rh + DG_GY) - DG_GY, y0 = box.y + DG_TIT + 22 + (box.heightBody - h) / 2;
        col.y = box.y + DG_TIT + 6;
        col.nodes.forEach(function (x, i) { pos[x.id] = { x: col.x + Math.floor(i / DG_ROWS) * (DG_NW + 16), y: y0 + (i % DG_ROWS) * (col.rh + DG_GY), w: DG_NW, h: x.strip ? col.rh : DG_NH, n: x }; });
      });
    });
    var placed = { idx: idx, pos: pos, boxes: boxes, width: Math.max(1, x0 - DG_GB), height: heightMax };
    return DG && DG.svg && boxes.length ? reflow(placed, r.edges) : placed;
  }
  // ---------- The diagram adapts to its space ----------
  // It tries the ways to place the brains (side by side or one under the other) and to split a long brain into bands,
  // and keeps the one that leaves the largest boxes in the canvas there is.
  var DG_BG = 66, DG_RG = 92;
  function roomDg() { var m = measureSvg(), g = DG.host.querySelector(".tz-dg-guide"), small = m.w < 560; return { w: m.w, h: m.h, side: small ? 12 : 24, top: 112, bottom: (g && g.offsetHeight && !small ? g.offsetHeight : 0) + 28 }; }
  function widthCols(cols) { return cols.reduce(function (s, c) { return s + c.width + DG_GX; }, -DG_GX); }
  function bodyCols(cols) { return cols.reduce(function (h, c) { return Math.max(h, c.rows * (c.rh + DG_GY) - DG_GY); }, 0); }
  function cutsOf(list, parts, cost) {
    var best = null;
    var go = function (from, left, acc) {
      if (left === 1) { var all = acc.concat([list.slice(from)]), c = cost(all); if (!best || c < best.c) best = { c: c, parts: all }; return; }
      for (var i = from + 1; i <= list.length - left + 1; i++) go(i, left - 1, acc.concat([list.slice(from, i)]));
    };
    go(0, parts, []);
    return best.parts;
  }
  function reflow(M, edges) {
    var R = roomDg(), aw = Math.max(260, R.w - R.side * 2), ah = Math.max(220, R.h - R.top - R.bottom), best = null;
    var forms = M.boxes.map(function (box) {
      var out = [];
      for (var n = 1; n <= Math.min(3, box.cols.length); n++) {
        var bands = cutsOf(box.cols, n, function (ps) {
          var at = {}; ps.forEach(function (cols, i) { cols.forEach(function (c) { c.nodes.forEach(function (x) { at[x.id] = i; }); }); });
          return Math.max.apply(null, ps.map(widthCols)) + 60 * edges.filter(function (e) { return at[e.from] !== undefined && at[e.to] !== undefined && at[e.from] !== at[e.to]; }).length;
        });
        out.push({ bands: bands, w: Math.max.apply(null, bands.map(widthCols)) + DG_PAD * 2, h: DG_TIT + DG_PAD + bands.reduce(function (s, b) { return s + 22 + bodyCols(b); }, 0) + (n - 1) * DG_BG, n: n });
      }
      return out;
    });
    var consider = function (pick) {
      for (var r = 1; r <= pick.length; r++) {
        var wide = function (row) { return row.reduce(function (s, f) { return s + f.w + DG_GB; }, -DG_GB); };
        var rows = cutsOf(pick, r, function (ps) { return Math.max.apply(null, ps.map(wide)); });
        var W = Math.max.apply(null, rows.map(wide)), H = rows.reduce(function (s, row) { return s + Math.max.apply(null, row.map(function (f) { return f.h; })) + DG_RG; }, -DG_RG);
        var score = Math.min(1.2, aw / W, ah / H) * Math.pow(0.96, pick.reduce(function (s, f) { return s + f.n - 1; }, 0));
        // Split into bands, brains side by side would make the jump cross over the boxes: they go one under the other.
        if (r < pick.length && pick.some(function (f) { return f.n > 1; })) score *= 0.7;
        if (!best || score > best.score * 1.02) best = { score: score, rows: rows, pick: pick, W: W, H: H, wide: wide };
      }
    };
    if (forms.length <= 4) (function go(i, acc) { if (i === forms.length) { consider(acc); return; } forms[i].forEach(function (f) { go(i + 1, acc.concat([f])); }); })(0, []);
    else [0, 1, 2].forEach(function (n) { consider(forms.map(function (fs) { return fs[Math.min(n, fs.length - 1)]; })); });
    var y = 0;
    best.rows.forEach(function (row, ri) {
      var x = (best.W - best.wide(row)) / 2, hr = Math.max.apply(null, row.map(function (f) { return f.h; }));
      row.forEach(function (f) {
        var box = M.boxes[best.pick.indexOf(f)], top = y + (hr - f.h) / 2, by0 = top + DG_TIT;
        box.x = x; box.y = top; box.width = f.w; box.height = f.h;
        f.bands.forEach(function (cols, bi) {
          var h = bodyCols(cols), band = { row: ri, box: box, y: by0, above: bi ? by0 - DG_BG / 2 : y - DG_RG / 2, below: bi < f.bands.length - 1 ? by0 + 22 + h + DG_BG / 2 : y + hr + DG_RG / 2 }, cx = x + DG_PAD;
          cols.forEach(function (c) {
            c.x = cx; c.y = by0 + 6;
            var y0 = by0 + 22 + (h - (c.rows * (c.rh + DG_GY) - DG_GY)) / 2;
            c.nodes.forEach(function (n, i) { var p = M.pos[n.id]; p.x = c.x + Math.floor(i / DG_ROWS) * (DG_NW + 16); p.y = y0 + (i % DG_ROWS) * (c.rh + DG_GY); p.band = band; });
            cx += c.width + DG_GX;
          });
          by0 += 22 + h + DG_BG;
        });
        x += f.w + DG_GB;
      });
      y += hr + DG_RG;
    });
    M.width = best.W; M.height = best.H; M.lanes = {};
    return M;
  }
  /** An arrow that changes band or brain goes down the aisle left between the two, without passing over the boxes. */
  function routeDg(p, q, from) {
    var a = p.band, b = q.band;
    if (a === b || (a.row === b.row && a.box !== b.box && q.x > p.x + p.w)) return curveDg(p, q);
    var gy = b.y > a.y ? b.above : b.below, g = DG.map.lanes[gy] = DG.map.lanes[gy] || { n: 0, of: {} };
    if (g.of[from] === undefined) g.of[from] = g.n++;
    var l = g.of[from] % 7, y = gy + (l % 2 ? 1 : -1) * Math.ceil(l / 2) * 7, sx = p.x + p.w, sy = p.y + p.h / 2, tx = q.x, ty = q.y + q.h / 2, ex = sx + 11 + l * 4.5, ix = tx - 16 - l * 3.6;
    var pts = [[sx, sy], [ex, sy], [ex, y], [ix, y], [ix, ty], [tx, ty]], d = "M" + sx + "," + sy;
    for (var i = 1; i < pts.length - 1; i++) {
      var A = pts[i - 1], B = pts[i], C = pts[i + 1], la = Math.abs(B[0] - A[0]) + Math.abs(B[1] - A[1]), lc = Math.abs(C[0] - B[0]) + Math.abs(C[1] - B[1]), r = Math.min(12, la / 2, lc / 2), sg = Math.sign;
      d += " L" + (B[0] - sg(B[0] - A[0]) * r) + "," + (B[1] - sg(B[1] - A[1]) * r) + " Q" + B[0] + "," + B[1] + " " + (B[0] + sg(C[0] - B[0]) * r) + "," + (B[1] + sg(C[1] - B[1]) * r);
    }
    return { d: d + " L" + tx + "," + ty, mx: (ex + ix) / 2, my: y, sx: sx, sy: sy };
  }
  function hostDiagram() {
    if (DG && DG.host) return DG.host;
    var parentItem = canvas.parentElement, host = document.createElement("div");
    host.id = "tz-dg"; host.hidden = true;
    host.innerHTML = '<svg class="tz-svg" role="group"></svg><div class="tz-dg-bar"><button type="button" class="ov" data-dg="less">−</button><button type="button" class="ov" data-dg="more">+</button><button type="button" class="ov" data-dg="fit"></button><button type="button" class="ov" data-dg="cross" hidden></button></div><div class="tz-dg-levels"></div><div class="tz-dg-guide"></div>';
    parentItem.appendChild(host);
    DG = { host: host, svg: host.querySelector("svg"), k: 1, x: 0, y: 0, map: null };
    var svg = DG.svg, arr = null;
    // The piece is taken on press: with the pointer captured, on release the target is the <svg>.
    // A badge or a chip of the strip is its own piece (the card of what it calls if it fails, or of the wrapper).
    var low = function (t) { var z = t.closest ? t.closest("[data-pz]") || t.closest("[data-id]") : null; return z ? z.getAttribute("data-pz") || z.getAttribute("data-id") : null; };
    svg.addEventListener("pointerdown", function (ev) { arr = { x: ev.clientX, y: ev.clientY, ox: DG.x, oy: DG.y, moved: false, id: low(ev.target) }; svg.setPointerCapture(ev.pointerId); });
    svg.addEventListener("pointermove", function (ev) {
      if (!arr) return;
      var dx = ev.clientX - arr.x, dy = ev.clientY - arr.y;
      if (!arr.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      arr.moved = true; host.classList.add("dragging");
      DG.x = arr.ox + dx; DG.y = arr.oy + dy; transform();
    });
    svg.addEventListener("pointerup", function (ev) {
      var a = arr; arr = null; host.classList.remove("dragging");
      if (!a || a.moved || !a.id) return;
      if (TZ && (TZ.idx[a.id] || cardPiece(a.id))) chooseInTrace(a.id);
    });
    // Keyboard: each box is a button (Tab reaches it, Enter or Space choose it), like a click.
    svg.addEventListener("keydown", function (ev) {
      if (ev.key !== "Enter" && ev.key !== " ") return;
      var id = low(ev.target);
      if (!id) return;
      ev.preventDefault();
      if (TZ && (TZ.idx[id] || cardPiece(id))) chooseInTrace(id);
    });
    // With Tab, the focused box lights up and, if it is out of view, the diagram scrolls to it.
    svg.addEventListener("focusin", function (ev) {
      var id = low(ev.target);
      markDiagram(id);
      var c = id && DG.boxesN && DG.boxesN[id], r = c && c.getBoundingClientRect ? c.getBoundingClientRect() : null, s = svg.getBoundingClientRect();
      if (r && (r.left < s.left || r.right > s.right || r.top < s.top || r.bottom > s.bottom)) centerIn(id, false);
    });
    // On changing language the open diagram's labels are redone (types, layers, depth), without moving it.
    if (window.brainI18n && window.brainI18n.onChange) window.brainI18n.onChange(function () { if (DG && DG.host && !DG.host.hidden && TZ) buildDiagram(); });
    svg.addEventListener("wheel", function (ev) {
      ev.preventDefault();
      var r = svg.getBoundingClientRect();
      zoomIn(DG.k * Math.exp(-ev.deltaY * 0.0015), ev.clientX - r.left, ev.clientY - r.top);
    }, { passive: false });
    host.addEventListener("click", function (ev) {
      var b = ev.target.closest ? ev.target.closest("[data-dg]") : null;
      if (!b) return;
      var r = svg.getBoundingClientRect();
      if (b.dataset.dg === "more") zoomIn(DG.k * 1.25, r.width / 2, r.height / 2);
      else if (b.dataset.dg === "less") zoomIn(DG.k / 1.25, r.width / 2, r.height / 2);
      else if (b.dataset.dg === "cross") { DG.showAll = !DG.showAll; buildDiagram(); adjustDiagram(); if (typeof redo3D === "function") redo3D(); }
      else if (b.dataset.dg === "layer") {
        var c = b.dataset.c;
        if (c === "all") DG.layerOff = {};
        else if (DG.layerOff[c]) delete DG.layerOff[c];
        else DG.layerOff[c] = true;
        // The same filter in "In the brains (3D)": what is switched off does not light up and the lines pass over it.
        buildDiagram(); adjustDiagram(); if (typeof redo3D === "function") redo3D();
      }
      else adjustDiagram();
    });
    // Hovering over a piece lights up its path and the rest dims.
    svg.addEventListener("pointerover", function (ev) { if (arr && arr.moved) return; markDiagram(low(ev.target)); });
    svg.addEventListener("pointerleave", function () { markDiagram(null); });
    return host;
  }
  function transform() { if (DG && DG.root) DG.root.setAttribute("transform", "translate(" + DG.x.toFixed(1) + "," + DG.y.toFixed(1) + ") scale(" + DG.k.toFixed(4) + ")"); }
  function zoomIn(k, px, py) {
    k = Math.max(0.12, Math.min(2.6, k));
    DG.x = px - (px - DG.x) * k / DG.k; DG.y = py - (py - DG.y) * k / DG.k; DG.k = k;
    transform();
  }
  function measureSvg() { var r = DG.svg.getBoundingClientRect(); return { w: r.width || 800, h: r.height || 600 }; }
  function adjustDiagram() {
    if (!DG || !DG.map) return;
    var m = roomDg(), M = DG.map, ah = m.h - m.top - m.bottom, k = Math.min(1.2, Math.min((m.w - m.side * 2) / M.width, ah / M.height));
    DG.k = Math.max(0.12, k); DG.x = (m.w - M.width * DG.k) / 2; DG.y = m.top + (ah - M.height * DG.k) / 2;
    transform();
  }
  /** Centers a piece; if the whole diagram fits at a readable size, it shows it whole. */
  function centerIn(id, ifEntersAll) {
    if (!DG || !DG.map) return;
    var m = measureSvg(), M = DG.map, p = M.pos[id], kAll = Math.min((m.w - 80) / M.width, (m.h - 120) / M.height);
    if (ifEntersAll && kAll >= 0.3) { adjustDiagram(); return; }
    // A piece without a box (a badge, a strip chip): it goes to the first box that uses it, or the diagram stays as it is.
    if (!p && DG.uses && DG.uses[id]) p = M.pos[DG.uses[id][0]];
    if (!p) { if (ifEntersAll) adjustDiagram(); return; }
    if (ifEntersAll) DG.k = Math.max(0.5, Math.min(1, kAll));
    DG.x = m.w / 2 - (p.x + p.w / 2) * DG.k; DG.y = m.h / 2 - (p.y + p.h / 2) * DG.k;
    transform();
  }
  function curveDg(a, b) {
    var sx = a.x + a.w, sy = a.y + a.h / 2, tx = b.x, ty = b.y + b.h / 2;
    if (Math.abs(a.x - b.x) < 4) { sx = a.x + a.w; tx = b.x + b.w; var o = 46 + Math.min(80, Math.abs(ty - sy) * 0.2); return { d: "M" + sx + "," + sy + " C" + (sx + o) + "," + sy + " " + (tx + o) + "," + ty + " " + tx + "," + ty, mx: sx + o * 0.75, my: (sy + ty) / 2, sx: sx, sy: sy }; }
    if (tx < sx) { sx = a.x; tx = b.x + b.w; }
    var dx = Math.max(50, Math.abs(tx - sx) / 2), s = tx >= sx ? 1 : -1;
    return { d: "M" + sx + "," + sy + " C" + (sx + s * dx) + "," + sy + " " + (tx - s * dx) + "," + ty + " " + tx + "," + ty, mx: (sx + tx) / 2, my: (sy + ty) / 2, sx: sx, sy: sy };
  }
  function cut(t, n) { return t.length > n ? t.slice(0, n - 1) + "…" : t; }
  // ---------- Error path and wrapper (dec. 256-258) ----------
  // What runs only if something fails (on_failure) and what wraps an endpoint's handler (wraps) are not steps of the
  // flow: in the diagram they are not boxes or arrows, but badges on the method's box and a strip of
  // chips on the endpoint's. Each badge or chip is a piece with its card.
  /** How each role of a wrapper is named, and its color (strip chip, card). */
  var ROLE_ENV = {
    guard: ["guard", "guarda", "#F2906B"], validation: ["validation", "validación", "#8FD3FF"], log: ["log", "log", "#AEB8CC"],
    error_handling: ["error handling", "manejo de errores", "#F5B94A"], cors: ["CORS", "CORS", "#C792EA"], parsing: ["parsing", "parseo", "#7DD3FC"],
    limit: ["rate limit", "límite", "#FB7185"], security: ["security", "seguridad", "#C792EA"], cache: ["cache", "caché", "#5EDBB0"],
    transaction: ["transaction", "transacción", "#A3E635"], middleware: ["middleware", "middleware", "#A9B3C6"],
  };
  var roleTxt = function (r) { var x = ROLE_ENV[r]; return x ? L(x[0], x[1]) : r || L("no role", "sin rol"); };
  var roleColor = function (r) { return (ROLE_ENV[r] || ROLE_ENV.middleware)[2]; };
  var SCOPE_ENV = {
    global: ["global: every endpoint of the package", "global: todos los endpoints del paquete"], group: ["group: the routes of its router or group", "grupo: las rutas de su router o grupo"],
    class: ["class: every route of its controller", "clase: todas las rutas de su controlador"], path: ["route: this route only", "ruta: solo esta ruta"],
  };
  var scopeTxt = function (a) { var x = SCOPE_ENV[a]; return x ? L(x[0], x[1]) : a || "?"; };
  var lineOf = function (ev) { var m = /#L(\d+)/.exec(ev || ""); return m ? "L" + m[1] : ""; };
  var shortSim = function (nm) { return String(nm).slice(String(nm).lastIndexOf(".") + 1); };
  var ENV = null;
  /** The key of a wrapper piece: its name and where it is registered, with the prefix of the endpoint's brain. */
  function envKey(w, ep) {
    var p0 = MULTI && ep.indexOf("/") > 0 ? ep.slice(0, ep.indexOf("/") + 1) : "";
    return "w:" + p0 + w.name + "@" + w.evidence;
  }
  /** Each wrapper piece of the project, by key, with the endpoints it wraps (from the flow network). */
  function wrappers() {
    if (ENV && ENV.net === NET) return ENV.by;
    var por = {}, ev = (NET && NET.wraps) || {};
    Object.keys(ev).forEach(function (ep) {
      ev[ep].forEach(function (w) {
        var k = envKey(w, ep), p0 = k.slice(2, k.length - (w.name + "@" + w.evidence).length);
        var x = por[k] = por[k] || { key: k, name: w.name, role: w.role, scope: w.scope, ev: w.evidence, code: w.symbol ? "m:" + p0 + w.symbol : null, c: NET.brain[ep], endpoints: [] };
        if (x.endpoints.indexOf(ep) < 0) x.endpoints.push(ep);
      });
    });
    ENV = { net: NET, by: por };
    return por;
  }
  var DG_STRIP_WIDTH = DG_NW - 20, DG_STRIP_ROW = 17;
  var widthChip = function (t) { return Math.round(t.length * 5.4 + 12); };
  /**
   * An endpoint's wrapper strip, arranged in up to two rows of chips inside its box, in order; what does not
   * fit goes in a "+N" at the end (its title says which). Null if the endpoint has no wrapper.
   */
  function pullsFrom(id) {
    var ws = (NET && NET.wraps && NET.wraps[id]) || [];
    if (!ws.length) return null;
    var chips = [], x = 0, row = 0;
    for (var i = 0; i < ws.length; i++) {
      var t = cut(ws[i].name, 14), w = widthChip(t);
      if (x + w > DG_STRIP_WIDTH) { if (row === 1) break; row = 1; x = 0; }
      chips.push({ key: envKey(ws[i], id), w: ws[i], n: i + 1, txt: t, x: x, row: row, width: w });
      x += w + 4;
    }
    var outside = ws.slice(chips.length), mas = null;
    if (outside.length) {
      // With no room for the "+N" at the end of the second row, the last chip also goes into the "+N".
      var u = function () { return chips[chips.length - 1]; };
      while (chips.length && u().row === 1 && u().x + u().width + 4 + widthChip("+" + (outside.length + 1)) > DG_STRIP_WIDTH) outside.unshift(chips.pop().w);
      var last = u(), mx = last && last.row === 1 ? last.x + last.width + 4 : 0;
      mas = { txt: "+" + outside.length, x: mx, row: 1, width: widthChip("+" + outside.length), outside: outside };
    }
    return { chips: chips, more: mas, total: ws.length, rows: mas || chips.some(function (c) { return c.row === 1; }) ? 2 : 1 };
  }
  /**
   * The marks of each diagram box: the badges (what it calls only if something fails, and the classified pieces
   * —error handling, a wrapper's code— it calls in the flow and which the view hides) and the fallback "+N",
   * only with what is not classified.
   */
  function diagramMarks(r, v) {
    var idx = {}, vis = {}, ins = {}, chips = {}, kind = {};
    r.nodes.forEach(function (x) { idx[x.id] = x; });
    v.nodes.forEach(function (x) { vis[x.id] = true; });
    var put = function (id, b) { var l = ins[id] = ins[id] || []; if (!l.some(function (y) { return y.key === b.key; })) l.push(b); };
    (r.onFailure || []).forEach(function (f) { if (vis[f.at]) put(f.at, { key: f.to, name: f.name, ev: f.ev, role: f.role || null, failure: true }); });
    r.edges.forEach(function (a) {
      var y = idx[a.to];
      if (!vis[a.from] || vis[a.to] || !y || (y.role !== "error_handling" && !y.wrapper)) return;
      (kind[a.from] = kind[a.from] || {})[y.name] = true;
      put(a.from, { key: y.id, name: y.name, ev: a.ev, role: y.role || y.wrapper, failure: y.role === "error_handling", inFlow: true });
    });
    Object.keys(v.chips || {}).forEach(function (id) { var l = v.chips[id].filter(function (n) { return !(kind[id] && kind[id][n]); }); if (l.length) chips[id] = l; });
    return { badges: ins, chips: chips };
  }
  /** A badge's title: what it calls, when and where. */
  function titleInsignia(b) {
    var where = (b.ev ? " · " + lineOf(b.ev) : "") + (b.role ? " (" + roleTxt(b.role) + ")" : "");
    if (b.failure && !b.inFlow) return L("if it fails → ", "si falla → ") + b.name + where;
    if (b.failure) return L("calls error handling (not part of the flow) → ", "llama al manejo de errores (no es parte del flujo) → ") + b.name + where;
    return L("calls the code of a wrapper (not part of the flow) → ", "llama al código de una envoltura (no es parte del flujo) → ") + b.name + where;
  }
  /** Draws the diagram of the traceability that is set (from scratch: called on entering and on changing origin). */
  function buildDiagram() {
    hostDiagram();
    var svg = DG.svg, r = diagramView(TZ.r, DG.showAll), M = arrangeDiagram(r);
    DG.view = r;
    DG.map = M;
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    var defs = el("defs", {}, svg);
    var f = el("filter", { id: "tz-neon", x: "-30%", y: "-30%", width: "160%", height: "160%" }, defs); el("feGaussianBlur", { stdDeviation: "6" }, f);
    var f2 = el("filter", { id: "tz-glow", x: "-30%", y: "-60%", width: "160%", height: "220%" }, defs); el("feGaussianBlur", { stdDeviation: "3" }, f2);
    [["tz-fl", "#7D8699"], ["tz-fl-gold", "#F5B94A"], ["tz-fl-light", "#C7D4FF"]].forEach(function (m) {
      var mk = el("marker", { id: m[0], viewBox: "0 0 10 10", refX: "9", refY: "5", markerWidth: "7", markerHeight: "7", orient: "auto-start-reverse" }, defs);
      el("path", { d: "M0,0 L10,5 L0,10 z", fill: m[1] }, mk);
    });
    var root = el("g", {}, svg); DG.root = root;
    // Brain boxes: neon border and title in the brain's color.
    M.boxes.forEach(function (box) {
      var cc = MULTI ? colorC(box.c) : colorC(0);
      el("rect", { x: box.x, y: box.y, width: box.width, height: box.height, rx: 18, fill: "none", stroke: cc, "stroke-width": 4, opacity: 0.85, filter: "url(#tz-neon)" }, root);
      el("rect", { x: box.x, y: box.y, width: box.width, height: box.height, rx: 18, fill: cc, "fill-opacity": 0.04, stroke: cc, "stroke-width": 1.6 }, root);
      var tt = nameBrain(box.c) || L("This brain", "Este cerebro");
      var t1 = el("text", { x: box.x + DG_PAD, y: box.y + 30, fill: cc, "class": "tz-dg-brain", filter: "url(#tz-glow)" }, root); t1.textContent = tt;
      var t2 = el("text", { x: box.x + DG_PAD, y: box.y + 30, fill: cc, "class": "tz-dg-brain" }, root); t2.textContent = tt;
      box.cols.forEach(function (col) {
        var h = el("text", { x: col.x, y: col.y + 12, "class": "tz-dg-layer" }, root);
        h.textContent = (!col.cc ? L(LAYERS_TZ[col.layer][0], LAYERS_TZ[col.layer][1]) : (col.layer === 2 ? L("Hook / function", "Hook / función") : L("Method", "Método")) + " · " + layerTxt(col.cc.layer)).toUpperCase() + "  " + col.nodes.length;
      });
    });
    // Edges: internal ones gray with running dashes; jumps between brains, gold with glow and label.
    var layer = el("g", {}, root), layerS = el("g", {}, root), ya = {};
    // Where each arrow leaves its box (on the border): a dot in the box's color, so it is not confused with those that
    // just pass by.
    var outputs = {};
    DG.edges = []; DG.jumps = [];
    r.edges.forEach(function (a) {
      var p = M.pos[a.from], q = M.pos[a.to];
      if (!p || !q) return;
      var cv = routeDg(p, q, a.from), k = a.from + "\u0000" + a.to;
      if (ya[k]) return; ya[k] = true;
      var sl = outputs[a.from] = outputs[a.from] || {};
      sl[(cv.sx - p.x) + "," + (cv.sy - p.y)] = true;
      if (a.crosses) {
        var maybe = typeof maybeJump === "function" && maybeJump(a);
        if (!maybe) el("path", { d: cv.d, fill: "none", stroke: "#F5B94A", "stroke-width": 5, opacity: 0.45, filter: "url(#tz-glow)" }, layerS);
        var pa = el("path", { d: cv.d, fill: "none", stroke: "#F5B94A", "stroke-width": 2, "marker-end": "url(#tz-fl-gold)", "class": "tz-dg-hop" + (maybe ? " tz-dg-maybe" : "") }, layerS);
        var txt = "→ " + nameBrain(q.n.c) + " · " + classByHop(a, M.idx) + (maybe ? L(" · probable", " · probable") : ""), w = txt.length * 6.3 + 18;
        el("title", {}, pa).textContent = txt + (a.ev ? "\n" + a.ev : "");
        DG.jumps.push({ k: k, x: cv.mx, y: cv.my, w: w, txt: txt });
        DG.edges.push({ to: a, el: pa });
      } else {
        var pi = el("path", { d: cv.d, fill: "none", stroke: "#7D8699", "stroke-width": 1.2, opacity: 0.75, "marker-end": "url(#tz-fl)", "class": "tz-dg-flow" + (a.by ? " tz-dg-via" : "") }, layer);
        var ti = el("title", {}, pi); ti.textContent = a.byLayer ? L("Through " + a.by.length + " hidden " + (a.by.length === 1 ? "method" : "methods") + ": ", "Pasa por " + a.by.length + (a.by.length === 1 ? " método oculto" : " métodos ocultos") + ": ") + a.by.join(", ") : a.by ? L("through ", "vía ") + a.by.join(", ") : a.verb + (a.ev ? " · " + a.ev : "");
        DG.edges.push({ to: a, el: pi });
      }
    });
    // What a jump's label must not cover: the pieces, the column headers and the brains' names.
    DG.taken = Object.keys(M.pos).map(function (id) { var p = M.pos[id]; return { x: p.x + p.w / 2, y: p.y + p.h / 2, w: p.w, h: p.h }; });
    M.boxes.forEach(function (box) {
      DG.taken.push({ x: box.x + DG_PAD + 100, y: box.y + 25, w: 200, h: 22 });
      box.cols.forEach(function (col) { DG.taken.push({ x: col.x + DG_NW / 2, y: col.y + 8, w: DG_NW, h: 14 }); });
    });
    DG.labels = el("g", {}, root); DG.labelsOf = null;
    // Pieces: dark background, border and type in the brain's color, light name; the origin with a thick border and glow.
    var layerN = el("g", {}, root), mc = diagramMarks(TZ.r, r);
    DG.boxesN = {}; DG.pzs = []; DG.uses = {};
    // Who uses each piece of a badge or a strip: hovering over it lights them all up.
    var uses = function (key, id) { var l = DG.uses[key] = DG.uses[key] || []; if (l.indexOf(id) < 0) l.push(id); };
    var piece = function (g, key, title) { var e = el("g", { "class": "tz-dg-pz", "data-pz": key }, g); el("title", {}, e).textContent = title; DG.pzs.push({ key: key, el: e }); return e; };
    Object.keys(M.pos).forEach(function (id) {
      var p = M.pos[id], x = p.n, cc = MULTI ? colorC(x.c) : colorC(0), origin = x.side === "origin";
      var g = el("g", { "class": "tz-dg-n" + (origin ? " origen" : ""), "data-id": id, transform: "translate(" + p.x + "," + p.y + ")", tabindex: "0", role: "button", "aria-label": typeTxt(x) + ": " + x.name }, layerN);
      var ch = mc.chips[id];
      var tt = el("title", {}, g); tt.textContent = x.name + (x.ev ? "\n" + x.ev : "") + (x._cc ? "\n" + L("Layer: ", "Capa: ") + layerTxt(x._cc.layer) : "") + (origin ? "" : "\n" + depthTxt(x)) + (ch ? "\n" + L("Also calls (cross-cutting, hidden): ", "También llama (transversales, ocultas): ") + ch.join(", ") : "");
      if (origin) el("rect", { x: -2, y: -2, width: p.w + 4, height: p.h + 4, rx: 11, fill: "none", stroke: cc, "stroke-width": 4, opacity: 0.8, filter: "url(#tz-neon)" }, g);
      el("rect", { width: p.w, height: p.h, rx: 9, fill: "#121621", stroke: cc, "stroke-width": origin ? 2.6 : 1.1, "class": "tz-dg-box" }, g);
      var t1 = el("text", { x: 11, y: 17, fill: cc, "class": "tz-dg-type" }, g); t1.textContent = cut(typeTxt(x).toUpperCase(), 30);
      var t2 = el("text", { x: 11, y: 35, "class": "tz-dg-name" }, g); t2.textContent = cut(nameShort(x), 29);
      if (ch) { var t3 = el("text", { x: p.w - 9, y: 17, "text-anchor": "end", "class": "tz-dg-chip" }, g); t3.textContent = "+" + ch.length; }
      // Depth, as a piece's datum (dec. 281): ↓ going down from the origin, ↑ going up.
      if (!origin && x.depth !== undefined) { var t4 = el("text", { x: p.w - 9, y: 35, "text-anchor": "end", "class": "tz-dg-depth" }, g); t4.textContent = (x.side === "up" ? "↑" : "↓") + x.depth; }
      Object.keys(outputs[id] || {}).forEach(function (k) { var xy = k.split(","); el("circle", { cx: xy[0], cy: xy[1], r: 3.2, fill: cc, stroke: "#121621", "stroke-width": 1, "class": "tz-dg-leaves" }, g); });
      // The endpoint's wrapper strip: the chips in order (global → group → class → route), without arrows.
      var tr = x.strip;
      if (tr) {
        var chipT = function (c, colorT, key, title) {
          var e = key ? piece(g, key, title) : el("g", { "class": "tz-dg-more" }, g), y = 45 + c.row * DG_STRIP_ROW;
          if (!key) el("title", {}, e).textContent = title;
          el("rect", { x: 10 + c.x, y: y, width: c.width, height: 14, rx: 7, fill: "#0E121B", stroke: colorT, "stroke-width": 1, "class": "tz-dg-pz-bg" }, e);
          var t = el("text", { x: 10 + c.x + c.width / 2, y: y + 10.2, "text-anchor": "middle", fill: colorT, "class": "tz-dg-strip" }, e); t.textContent = c.txt;
        };
        tr.chips.forEach(function (c) {
          uses(c.key, id);
          chipT(c, roleColor(c.w.role), c.key, L("Wrapping " + c.n + " of " + tr.total + ": ", "Envoltura " + c.n + " de " + tr.total + ": ") + c.w.name + " · " + roleTxt(c.w.role) + " · " + scopeTxt(c.w.scope) + "\n" + c.w.evidence);
        });
        if (tr.more) tr.more.outside.forEach(function (w) { uses(envKey(w, id), id); });
        if (tr.more) chipT(tr.more, "#9AA4B8", null, L("Also wraps it, in this order: ", "También lo envuelven, en este orden: ") + tr.more.outside.map(function (w) { return w.name + " (" + roleTxt(w.role) + ")"; }).join(" → ") + L(". Its card lists the whole chain.", ". Su ficha lista la cadena entera."));
      }
      // Badges: what it calls only if something fails (or a classified piece the view hides), on the top
      // border, on the right; up to two, and the rest in "+N".
      var ins = mc.badges[id] || [], xr = p.w - 8;
      ins.slice(0, ins.length > 2 ? 1 : 2).forEach(function (b) {
        uses(b.key, id);
        var txt = (b.failure ? "⚠ " : "◆ ") + cut(shortSim(b.name), 12), w = widthChip(txt) + 2, colorB = b.failure ? "#F5B94A" : roleColor(b.role);
        var e = piece(g, b.key, titleInsignia(b) + (b.ev ? "\n" + b.ev : ""));
        e.setAttribute("class", "tz-dg-pz tz-dg-ins");
        el("rect", { x: xr - w, y: -8, width: w, height: 15, rx: 7.5, fill: "#121621", stroke: colorB, "stroke-width": 1.1, "class": "tz-dg-pz-bg" }, e);
        var t = el("text", { x: xr - w / 2, y: 3.2, "text-anchor": "middle", fill: colorB, "class": "tz-dg-strip" }, e); t.textContent = txt;
        xr -= w + 4;
      });
      if (ins.length > 2) {
        var rest = ins.slice(1), tm = "⚠ +" + rest.length, wm = widthChip(tm), em = el("g", { "class": "tz-dg-more" }, g);
        rest.forEach(function (b) { uses(b.key, id); });
        el("title", {}, em).textContent = rest.map(titleInsignia).join("\n") + L("\nIts card lists them all.", "\nSu ficha las lista todas.");
        el("rect", { x: xr - wm, y: -8, width: wm, height: 15, rx: 7.5, fill: "#121621", stroke: "#F5B94A", "stroke-width": 1.1 }, em);
        el("text", { x: xr - wm / 2, y: 3.2, "text-anchor": "middle", fill: "#F5B94A", "class": "tz-dg-strip" }, em).textContent = tm;
      }
      // Nobody wrote it yet: the walk gets here and always fails.
      if (x.unfinished) {
        var bu = g.querySelector ? g.querySelector(".tz-dg-box") : null, uw = L("Not implemented", "Sin implementar"), uwide = widthChip(uw) + 6;
        if (bu) { bu.setAttribute("stroke", "#F2645A"); bu.setAttribute("stroke-width", "2.4"); }
        el("rect", { x: 8, y: -9, width: uwide, height: 16, rx: 8, fill: "#F2645A" }, g);
        el("text", { x: 8 + uwide / 2, y: 2.6, "text-anchor": "middle", fill: "#0A0C11", "class": "tz-dg-strip" }, g).textContent = uw;
      }
      // What an open change touches, or the code that meets a use case's rules, carries its mark.
      else if (MARKED && MARKED(x)) {
        var bx = g.querySelector ? g.querySelector(".tz-dg-box") : null, mw = MARKTEXT || L("Changes", "Cambia"), mwide = Math.max(54, widthChip(mw));
        if (bx) { bx.setAttribute("stroke", "#F5A524"); bx.setAttribute("stroke-width", "2.4"); }
        el("rect", { x: 8, y: -9, width: mwide, height: 16, rx: 8, fill: "#F5A524" }, g);
        el("text", { x: 8 + mwide / 2, y: 2.6, "text-anchor": "middle", fill: "#0A0C11", "class": "tz-dg-strip" }, g).textContent = mw;
      }
      DG.boxesN[id] = g;
    });
    var guide = DG.host.querySelector(".tz-dg-guide");
    guide.innerHTML = '<span><i class="tz-l-int"></i>' + L("call inside a brain", "llamada dentro de un cerebro") + "</span>" +
      (r.edges.some(function (a) { return a.by && !a.byLayer; }) ? '<span><i class="tz-l-via"></i>' + L("through a shared executor (hidden)", "vía un ejecutor compartido (oculto)") + "</span>" : "") +
      (r.edges.some(function (a) { return a.byLayer; }) ? '<span><i class="tz-l-via"></i>' + L("through hidden layers (hover it to see which methods)", "pasa por capas ocultas (pasá el mouse para ver qué métodos)") + "</span>" : "") +
      '<span><i class="tz-l-gold"></i>' + L("jump between brains (choose a piece to see where it goes)", "salto entre cerebros (elegí una pieza para ver a dónde va)") + "</span>" +
      (typeof maybeJump === "function" && r.edges.some(maybeJump) ? '<span><i class="tz-l-maybe"></i>' + L("probable jump: no declared connection confirms it", "salto probable: ninguna conexión declarada lo confirma") + "</span>" : "") +
      (Object.keys(mc.badges).length ? '<span><b class="tz-l-ins">⚠</b>' + L("only if something fails (no arrow): hover it to see who else uses it", "solo si algo falla (sin flecha): pasá el mouse para ver quién más la usa") + "</span>" : "") +
      (Object.keys(M.pos).some(function (id) { return M.pos[id].n.strip; }) ? '<span><i class="tz-l-strip"></i>' + L("endpoint wrapping, in order (middleware, guards, validation…), no arrows", "envoltura del endpoint, en orden (middleware, guardas, validación…), sin flechas") + "</span>" : "") + "<span>" + L("Drag to move · scroll to zoom · click a piece for its card", "Arrastrá para mover · rueda para acercar · clic en una pieza para su ficha") + "</span>";
    DG.host.querySelector('[data-dg="fit"]').textContent = L("Fit", "Ajustar");
    DG.host.querySelector('[data-dg="less"]').setAttribute("aria-label", L("Zoom out", "Alejar"));
    DG.host.querySelector('[data-dg="more"]').setAttribute("aria-label", L("Zoom in", "Acercar"));
    DG.svg.setAttribute("aria-label", L("Traceability diagram: Tab goes through the pieces, Enter opens the card", "Diagrama de trazabilidad: Tab recorre las piezas, Enter abre la ficha"));
    var bt = DG.host.querySelector('[data-dg="cross"]');
    bt.hidden = !DG.showAll && !r.nCrossCutting;
    // With no pieces to hide, the button does not appear (the CSS of .ov beats the hidden attribute).
    bt.style.display = bt.hidden ? "none" : "";
    // Filter by layer (dec. 282): each architecture layer of the methods is switched on or off; the start
    // (feature, endpoint, screen) and the end (tables, externals, queues, endpoints it calls) are always seen, and
    // the arrows pass over what was switched off. With no methods in the chain there are no layers to filter, and it says so.
    var nv = DG.host.querySelector(".tz-dg-levels"), turnedOff = (DG.layers || []).filter(function (x) { return DG.layerOff[x.c]; });
    nv.style.display = "";
    nv.innerHTML = '<span class="tz-dg-lvl-t">' + L("Layers", "Capas") + "</span>" +
      ((DG.layers || []).length ? (DG.layers || []).map(function (x) {
        var on = !DG.layerOff[x.c], n = x.howMany + " " + L(x.howMany === 1 ? "method" : "methods", x.howMany === 1 ? "método" : "métodos");
        return '<button type="button" class="tz-dg-lvl' + (on ? " on" : "") + (x.c === "no_layer" ? " none" : "") + '" data-dg="layer" data-c="' + x.c + '" aria-pressed="' + on + '" title="' + esc(layerTxt(x.c) + " (" + layerThat(x.c) + "): " + n + ". " + (on ? L("Click to hide them: the arrows pass through.", "Clic para ocultarlos: las flechas pasan igual.") : L("Hidden: the arrows that go through them say which ones. Click to show them.", "Ocultos: las flechas que pasan por ellos dicen cuáles. Clic para mostrarlos."))) + '">' + esc(layerTxt(x.c)) + " <small>" + x.howMany + "</small></button>";
      }).join("") : '<span class="tz-dg-lvl-v">' + esc(L("no methods in this chain: nothing to filter by layer", "sin métodos en esta cadena: no hay capas para filtrar")) + "</span>") +
      (turnedOff.length ? '<button type="button" class="tz-dg-lvl all" data-dg="layer" data-c="all" title="' + esc(L("Show every layer again", "Volver a mostrar todas las capas")) + '">' + L("Show all", "Ver todas") + "</button>" : "");
    bt.textContent = DG.showAll ? L("Hide cross-cutting", "Ocultar transversales") : L("Show cross-cutting (" + r.nCrossCutting + ")", "Mostrar transversales (" + r.nCrossCutting + ")");
    bt.title = L("Pieces many others call and the index didn't classify (a shared executor, a helper): hidden so the main path reads better. Error handling and wrapping go as badges and strips.", "Piezas que llaman muchas otras y que el índice no clasificó (un ejecutor compartido, una utilidad): se ocultan para que el camino principal se lea mejor. El manejo de errores y la envoltura van como insignias y tiras.");
    markDiagram();
  }
  /**
   * Where the label of each visible jump goes (dec. 388). Jumps that say the same and would overlap share one label with
   * how many they are; the rest look for the nearest free place, up or down, without covering a piece or a header.
   */
  function placeJumpLabels(jumps, taken) {
    var out = [], H = 22;
    var hits = function (a, b, y) { return Math.abs(a.x - b.x) < (a.w + b.w) / 2 + 4 && Math.abs(y - b.y) < (H + b.h) / 2 + 2; };
    jumps.forEach(function (j) {
      // Room for the "×N" it may end up carrying.
      var a = { x: j.x, y: j.y, w: j.w + 30, h: H, txt: j.txt, n: 1 };
      var same = out.filter(function (b) { return b.txt === a.txt && (hits(a, b, a.y) || hits(a, { x: b.x, y: b.y0, w: b.w, h: H }, a.y)); })[0];
      if (same) { same.n++; return; }
      a.y0 = a.y;
      for (var t = 0; t < 25; t++) {
        var y = j.y + (t % 2 ? 1 : -1) * Math.ceil(t / 2) * 13;
        if (!out.concat(taken).some(function (b) { return hits(a, b, y); })) { a.y = y; break; }
      }
      out.push(a);
    });
    return out;
  }
  /** The jumps' labels: those of the lit path; with nothing lit, only if there is a single jump. */
  function labelJumps(arrows) {
    var js = (DG.jumps || []).filter(function (j) { return DG.jumps.length === 1 || (arrows && arrows[j.k]); });
    var key = js.map(function (j) { return j.k; }).join("|");
    if (!DG.labels || DG.labelsOf === key) return;
    DG.labelsOf = key;
    while (DG.labels.firstChild) DG.labels.removeChild(DG.labels.firstChild);
    placeJumpLabels(js, DG.taken || []).forEach(function (a) {
      var w = a.n > 1 ? a.w : a.w - 30, g = el("g", { "class": "tz-dg-rot" }, DG.labels);
      el("rect", { x: a.x - w / 2, y: a.y - 11, width: w, height: 22, rx: 11, fill: "rgba(18,22,32,.95)", stroke: "#F5B94A", "stroke-width": 1.2 }, g);
      el("text", { x: a.x, y: a.y + 4, "text-anchor": "middle" }, g).textContent = a.txt + (a.n > 1 ? " ×" + a.n : "");
    });
  }
  /** Marks in the diagram the card's piece and its edges. */
  /**
   * The full traceability of a piece within the diagram: everything that reaches it (up to the feature, the
   * endpoint or the screen) and everything that leaves it (down to the tables). It returns the pieces and the arrows of those
   * caminos (clave desde + NUL + hasta).
   */
  function diagramPath(id, edgesItem) {
    var exits = {}, enters = {}, nodes = {}, arrows = {};
    edgesItem.forEach(function (a) { (exits[a.from] = exits[a.from] || []).push(a); (enters[a.to] = enters[a.to] || []).push(a); });
    nodes[id] = true;
    // Between methods, only along the piece's real paths (their stacks in the walks): a shared executor does not
    // light up all its callers or everything that runs for others (dec. 259). Like the core's traceability.
    var esM = function (x) { return x.indexOf("m:") === 0; }, sel = {};
    sel[id] = true;
    var pathItem = esM(id) ? inPathsOf(IX.recs, sel) : null;
    var shift = function (down) {
      var queue = [id], seen = {}, free = {};
      seen[id] = true;
      for (var i = 0; i < queue.length; i++) {
        var x = queue[i];
        ((down ? exits : enters)[x] || []).forEach(function (a) {
          var y = down ? a.to : a.from;
          // Passing through an endpoint or a screen (another walk, another brain), it is no longer restricted.
          if (pathItem && !free[x] && esM(x) && esM(y) && !pathItem[y]) return;
          if (pathItem && (free[x] || !esM(x)) && !free[y]) { free[y] = true; if (seen[y]) queue.push(y); }
          arrows[a.from + "\u0000" + a.to] = true;
          nodes[y] = true;
          if (!seen[y]) { seen[y] = true; queue.push(y); }
        });
      }
    };
    shift(true); shift(false);
    return { nodes: nodes, arrows: arrows };
  }
  /**
   * Marks in the diagram the chosen piece (or the one under the cursor) with all its traceability: its arrows, in
   * white, and its pieces, at full; the rest drops in opacity. On hovering over a piece it takes over; on leaving, the chosen one.
   */
  function markDiagram(hov) {
    if (!DG || !DG.boxesN || !TZ) return;
    var f = hov || TZ.card, c = f && DG.boxesN[f] ? diagramPath(f, (DG.edges || []).map(function (x) { return x.to; })) : null;
    // A piece of a badge or a strip (what it calls if it fails, a wrapper): all the boxes that
    // use it light up, and their badges or chips.
    if (!c && f && DG.uses && DG.uses[f]) { c = { nodes: {}, arrows: {} }; DG.uses[f].forEach(function (id) { c.nodes[id] = true; }); }
    (DG.pzs || []).forEach(function (x) { x.el.classList.toggle("focus", x.key === f); });
    Object.keys(DG.boxesN).forEach(function (id) {
      DG.boxesN[id].classList.toggle("chosen", id === TZ.card);
      DG.boxesN[id].classList.toggle("off", !!c && !c.nodes[id]);
    });
    (DG.edges || []).forEach(function (x) { x.el.classList.toggle("focus", !!c && !!c.arrows[x.to.from + "\u0000" + x.to.to]); });
    labelJumps(c && c.arrows);
    DG.svg.classList.toggle("tz-hov", !!c);
  }
  function viewDiagram(on) {
    var host = hostDiagram();
    host.hidden = !on;
    if (on) { buildDiagram(); requestAnimationFrame(function () { if (TZ) centerIn(TZ.id, true); }); }
  }
  /** A chosen piece (in the diagram, the map or the list): its card in the panel. */
  function chooseInTrace(id) {
    if (!TZ) return;
    // A table chosen right after a method that touches it opens filtered by that method (its card shows only what is
    // its own); choosing another piece removes the filter.
    var prev = TZ.card;
    if (NET.type[id] === "table") {
      if (!(TZ.filter && TZ.filter.table === id)) TZ.filter = prev && NET.type[prev] === "method" && tablesOfMethod(prev).by[id] ? { table: id, method: prev } : null;
    } else TZ.filter = null;
    TZ.card = id; TZ.code = null;
    var n3 = in3(id);
    if (n3) TZ.hov = n3;
    markDiagram();
    // With the code of one piece open, the next one opens with its own.
    if (TZ.codeOn && (TZ.idx[id] || cardPiece(id))) viewCode(TZ.idx[id] || cardPiece(id), true);
    ui();
    var d = $("m3-detail"), card = d && d.querySelector ? d.querySelector(".tz-card") : null;
    // The panel is what scrolls, not its content.
    var p = d && d.parentElement && d.parentElement.scrollTo ? d.parentElement : d;
    if (p && p.scrollTo) p.scrollTo(0, card && TZ.codeOn ? Math.max(0, card.getBoundingClientRect().top - p.getBoundingClientRect().top + p.scrollTop - 12) : 0);
  }

  // ---------- Node card ----------
  // The card is a single one, with or without a traceability set: without a trace it reads from an empty chain (and keeps here the open
  // code), so each section says what it lacks instead of breaking.
  var NO_TRACE = { id: null, idx: {}, r: { nodes: [], edges: [], gaps: [] }, card: null, filter: null, code: null };
  var tz = function () { return TZ || NO_TRACE; };
  var IX = null;
  /** The page's indexes for the card, built once. */
  function indices() {
    if (IX) return IX;
    IX = { recs: [], fid: {}, noAs: {}, scr: {}, arrive: {}, feat: {}, stepData: {}, sims: {}, call: {}, callsOf: {}, simsFile: {}, svcInfra: {} };
    ((D.fidelity && D.fidelity.files) || []).forEach(function (x) { IX.fid[x.to] = x; });
    (D.unassigned || []).forEach(function (x) { IX.noAs[x.to] = x; });
    (D.screens || []).forEach(function (p) {
      IX.scr[p.id] = p;
      (p.leaves || []).forEach(function (s) { (IX.arrive[s.to] = IX.arrive[s.to] || []).push({ from: p.id, path: p.path, type: s.type, ev: s.evidence }); });
    });
    (D.features || []).forEach(function (f) { IX.feat[f.id] = f; });
    // Each step of a walk, with what it touches and what it calls below: the same id rule as flowNetwork.
    var pref = function (id) { if (!MULTI) return ""; var i = id.indexOf("/"); return i > 0 ? id.slice(0, i + 1) : ""; };
    var walk = function (owner, steps) {
      // Each whole walk, with each step's id: the diagram uses it to join each caller with what a
      // shared executor called for it.
      if (steps && steps.length) IX.recs.push({ owner: owner, steps: steps, mids: steps.map(function (p) { return "m:" + pref(owner) + p.evidence.split("#")[0] + "#" + p.symbol; }) });
      (steps || []).forEach(function (p, i) {
        var mid = "m:" + pref(owner) + p.evidence.split("#")[0] + "#" + p.symbol;
        if (IX.stepData[mid]) return;
        var below = [];
        for (var j = i + 1; j < steps.length && steps[j].level > p.level; j++) below.push(steps[j]);
        IX.stepData[mid] = { p: p, owner: owner, below: below };
      });
    };
    (D.features || []).forEach(function (f) {
      (f.walks || []).forEach(function (r) { walk(r.endpoint, r.steps); });
      (f.screens || []).forEach(function (p) { if (p.walk) walk(p.id, p.walk.steps); });
    });
    var cz = D.cross || {};
    Object.keys(cz.screens || {}).forEach(function (id) { walk(id, cz.screens[id].steps); });
    Object.keys(cz.backs || {}).forEach(function (id) { walk(id, cz.backs[id].steps); });
    // Code index: each file's symbols and who calls whom.
    if (D.code) {
      var S0 = [];
      D.code.files.forEach(function (a) { IX.simsFile[a[0]] = []; a[1].forEach(function (s) { var y = { n: s[0], t: s[1], l: s[2], to: a[0], i: S0.length }; S0.push(y); IX.simsFile[a[0]].push(y); }); });
      IX.sims = S0;
      D.code.call.concat(D.code.use).forEach(function (r) { (IX.call[r[0]] = IX.call[r[0]] || []).push({ o: r[1], l: r[2] }); (IX.callsOf[r[1]] = IX.callsOf[r[1]] || []).push({ o: r[0], l: r[2] }); });
    }
    return IX;
  }
  var prefC = function (c) { return MULTI && BRAINS[c] ? BRAINS[c].name + "/" : ""; };
  // Pieces that do not live in a file of their own: their fidelity is not measured by file.
  var NO_FILE = { table: 1, queue: 1, feat: 1, svc: 1, ext: 1, db: 1 };
  var methodOf = function (x) { return x.type === "answer" ? "m:" + x.id.slice(2) : x.id; };
  /** The file (graph id) where a piece lives, if known. */
  function fileOfPiece(x) {
    if (x.type === "file" || x.type === "test") return x.id;
    if (NO_FILE[x.type]) return null;
    // An answer lives where the method that gives it does.
    if (x.type === "method" || x.type === "answer") { var m = NET.method[methodOf(x)]; if (m && m.file) return m.file; }
    var n = byId[x.id], ev = x.ev || (n && n.at && (n.at.evidence || n.at.file)) || "";
    if (n && n.t === "component" && n.at && n.at.file) ev = n.at.file;
    if (x.type === "screen" && IX.scr[x.id] && IX.scr[x.id].components && IX.scr[x.id].components[0]) ev = IX.scr[x.id].components[0];
    if (!ev) return null;
    var a = String(ev).split("#")[0];
    if (a.indexOf(prefC(x.c)) !== 0 || !prefC(x.c)) a = prefC(x.c) + a;
    return byId[a] || IX.fid[a] || IX.simsFile[a] ? a : null;
  }
  function evOfPiece(x) {
    var n = byId[x.id];
    if (x.type === "screen" && IX.scr[x.id] && IX.scr[x.id].evidence) return IX.scr[x.id].evidence;
    if (x.type === "file" || x.type === "test") return x.id.slice(prefC(x.c).length);
    if (x.type === "feat") return n && n.p ? n.p : null;
    if (x.ev) return x.ev;
    if (n && n.at && n.at.evidence) return n.at.evidence;
    var e = null;
    tz().r.edges.forEach(function (a) { if (!e && a.ev && (a.to === x.id || a.from === x.id)) e = a.ev; });
    return e;
  }
  var fx = function (et, html, width) { return '<div class="tz-fx' + (width ? " tz-fx-width" : "") + '"><span class="tz-fx-et">' + esc(et) + '</span><div class="tz-fx-v">' + html + "</div></div>"; };
  /** A folded block with its figure in view in the title. */
  var folded = function (title, html) { return '<details class="tz-pl"><summary>' + esc(title) + "</summary>" + html + "</details>"; };
  var missing = function (txt) { return '<span class="tz-missing">' + esc(txt) + "</span>"; };
  var code = function (t) { return "<code>" + esc(t) + "</code>"; };
  var chipN = function (id, txt) { return '<button type="button" class="chip tz-goto" data-tz-go="' + esc(id) + '" title="' + esc(txt) + '">' + esc(txt) + "</button>"; };
  /** A chip that can be chosen: in the trace, if the piece is in the chain; on the map, if it has its point. */
  var chipPiece = function (id, txt, title) {
    var t = ' title="' + esc(title || txt) + '"';
    if (TZ) return TZ.idx[id] ? chipN(id, txt) : '<span class="chip"' + t + ">" + esc(txt) + "</span>";
    return by[id] ? '<button type="button" class="chip tz-goto" data-pick="' + esc(id) + '"' + t + ">" + esc(txt) + "</button>" : '<span class="chip"' + t + ">" + esc(txt) + "</span>";
  };
  /** A chip of a piece that may not be in the chain (what it calls if it fails, a wrapper): in the trace it opens its card. */
  var chipPz = function (id, txt, title) {
    var t = title ? ' title="' + esc(title) + '"' : "";
    if (TZ ? TZ.idx[id] || cardPiece(id) : by[id]) return TZ ? '<button type="button" class="chip tz-goto" data-tz-go="' + esc(id) + '"' + t + ">" + esc(txt) + "</button>" : chipPiece(id, txt, title);
    return '<span class="chip"' + (title || !TZ ? ' title="' + esc((title ? title + "\n" : "") + (TZ ? "" : L("Its card opens inside a traceability (Show full traceability).", "Su ficha se abre dentro de una trazabilidad (Mostrar trazabilidad completa)."))) + '"' : "") + ">" + esc(txt) + "</span>";
  };
  var roleChip = function (r) { return '<span class="chip tz-role" style="color:' + roleColor(r) + ";border-color:" + roleColor(r) + '">' + esc(roleTxt(r)) + "</span>"; };
  /** The evidence as a compact link (file and line) that opens the code. */
  var viewEv = function (ev) { if (!ev) return ""; var a = String(ev).replace(/^[^:]+:/, ""), short = a.slice(a.lastIndexOf("/") + 1); return ' <button type="button" class="tz-evb" data-action="tz-code-ev" data-ev="' + esc(ev) + '" title="' + esc(L("See code: ", "Ver código: ") + a) + '">' + esc(short) + "</button>"; };
  var nameOfId = function (id) { var x = tz().idx[id]; if (x) return nameShort(x); var n = byId[id]; if (n) return n.n; var w = wrappers()[id]; return w ? w.name : NET.name[id] || (NET.failureOf && NET.failureOf[id] ? NET.failureOf[id].name : id); };
  /** Short list of ids as chips (those in the chain can be chosen). */
  function listIds(ids, cap) {
    // All of them (uncapped, like the rest of the card). Two pieces with the same name (a feature in two brains)
    // carry the brain next to them.
    var names = ids.map(nameOfId);
    var xs = ids.map(function (id, i) {
      var c = tz().idx[id] ? tz().idx[id].c : byId[id] ? byId[id].c : null, t = names[i] + (MULTI && c !== null && c !== undefined && names.indexOf(names[i]) !== names.lastIndexOf(names[i]) ? " · " + nameBrain(c) : "");
      return chipPiece(id, t);
    }).join("");
    return xs;
  }
  /** Features it belongs to: the file's (Fidelity) or those that implement or use it (dependencies). */
  function featsOf(x, file) {
    var fs = [];
    if (x.type === "feat") return [x.id];
    if (file && IX.fid[file]) fs = IX.fid[file].f.slice();
    (D.dependencies || []).forEach(function (d) { if (d[1] === x.id && byId[d[0]] && byId[d[0]].t === "feat" && fs.indexOf(d[0]) < 0) fs.push(d[0]); });
    return fs;
  }
  function verifiedTxt(x) {
    var n = byId[x.id];
    if (x.type === "wrapper") return L("Verified: read from the code by the parser (how the framework registers it), or declared by an extractor.", "Verificado: lo leyó el parser del código (cómo lo registra el framework), o lo declaró un extractor.");
    if (x.type === "method" && x.side === "outside") return L("Verified: read from the code by the parser (the error path or the wrapping of the pieces that use it).", "Verificado: lo leyó el parser del código (el camino de error o la envoltura de las piezas que lo usan).");
    if (x.type === "method") return L("Verified: read from the code by the parser (walk of its endpoint or screen).", "Verificado: lo leyó el parser del código (recorrido de su endpoint o pantalla).");
    if (x.type === "answer") return L("Verified: read from the code of the method that gives it.", "Verificado: se leyó del código del método que la da.");
    if (!n) return L("Verified: found by the parser in a walk (the table has no page in the brain).", "Verificado: lo encontró el parser en un recorrido (la tabla no tiene página en el brain).");
    var base = n.o === "curated" ? L("Verified: curated page in the brain", "Verificado: página curada en el brain") : n.o === "parser" ? L("Verified: read from the code by the parser", "Verificado: lo leyó el parser del código") : n.o === "profile" ? L("Joined by a rule of the project profile (profiles/<repo>.yaml): the parser read the code, the rule said what it is", "Lo unió una regla del perfil del proyecto (profiles/<repo>.yaml): el parser leyó el código y la regla dijo qué es") : n.o === "extractor" ? L("Declared by a project extractor (the cited line was checked, the parser did not read it)", "Lo declaró un extractor del proyecto (se comprobó la línea citada; el parser no lo leyó)") : n.o === "text" ? L("Read with text patterns (no syntax tree for this language)", "Leído con patrones de texto (sin árbol sintáctico para este lenguaje)") : L("Inferred (", "Inferido (") + esc(n.o || "?") + ")";
    var infer = (D.edges || []).filter(function (e) { return (e.s === x.id || e.h === x.id) && e.o === "inferred"; }).length;
    return base + (infer ? L(" · " + num(infer) + " of its relations are inferred", " · " + num(infer) + " de sus relaciones son inferidas") : "") + ".";
  }
  function fidelityHtml(file, x) {
    if (x.type === "feat") {
      var fs = ((D.fidelity && D.fidelity.files) || []).filter(function (y) { return y.f.indexOf(x.id) >= 0; });
      if (!fs.length) return missing(L("None of its files has a fidelity measurement.", "Ninguno de sus archivos tiene medición de fidelidad."));
      // The same measure as the Fidelity screen: what was followed, of what was seen.
      var seen = 0, done = 0, con = fs.filter(function (y) { return y.t.length; }).length;
      fs.forEach(function (y) { Object.keys(y.s || {}).forEach(function (k) { done += y.s[k][0]; seen += y.s[k][1]; }); });
      return '<a href="#/fidelity/' + encodeURIComponent(x.id) + '"><b>' + (seen ? Math.floor((1000 * done) / seen) / 10 + "%" : "—") + "</b></a> " + L("followed, in " + fs.length + pl(fs.length, " file", " files") + " · " + con + " with gaps", "seguido, en " + fs.length + (fs.length === 1 ? " archivo" : " archivos") + " · " + con + " con faltas");
    }
    if (NO_FILE[x.type]) return missing(L("Fidelity is measured per file, and this piece has no file of its own.", "La fidelidad se mide por archivo, y esta pieza no tiene uno propio."));
    var f = file && IX.fid[file];
    if (!f) return missing(file ? L("This file has no fidelity measurement.", "Este archivo no tiene medición de fidelidad.") : L("Its file isn't known, so there is no fidelity measurement.", "No se sabe su archivo: no hay medición de fidelidad."));
    // The same bands and colors as the Fidelity view: an 85 is green in both.
    var tone = function (p) { return p < 40 ? "var(--bad)" : p < 80 ? "var(--attention)" : "var(--good)"; };
    return '<span class="chip" style="color:' + tone(f.p) + ";border-color:" + tone(f.p) + '" title="' + esc(L("Coverage: how much of the file was read and linked", "Cobertura: cuánto del archivo se leyó y quedó unido")) + '">' + f.p + "/100</span>" +
      (f.cf != null ? ' <span class="chip" style="color:' + tone(f.cf) + ";border-color:" + tone(f.cf) + '" title="' + esc(L("Confidence: how sure what is linked is, by origin", "Confianza: qué tan seguro es lo unido, por origen") + (f.o ? " — " + Object.keys(f.o).map(function (k) { return f.o[k] + " " + k; }).join(", ") : "")) + '">' + L("confidence ", "confianza ") + f.cf + "</span>" : "") +
      (f.t.length ? folded(L(f.t.length + pl(f.t.length, " gap", " gaps"), f.t.length + (f.t.length === 1 ? " falta" : " faltas")), '<ul class="tz-ul">' + f.t.map(function (t) { return "<li>" + esc(t[2]) + (t[4] && t[4].length ? " <small>L" + t[4].join(", L") + "</small>" : "") + "</li>"; }).join("") + "</ul>") : ' <span class="tz-ok">' + L("nothing missing", "no le falta nada") + "</span>");
  }
  /** What would change: features reached by impact() over the graph's dependencies. */
  function affectedHtml(x) {
    var deps = D.dependencies || [], has = function (id) { return deps.some(function (d) { return d[0] === id || d[1] === id; }); };
    if (typeof impact !== "function") return missing(L("Impact isn't available on this page.", "El impacto no está disponible en esta página."));
    // A step or a file is not in the dependencies: it counts what its owner endpoint or screen reaches.
    var ids = [x.id], por = [];
    if (!has(x.id)) {
      var ms = x.type === "method" || x.type === "answer" ? [methodOf(x)] : NET.byFile[x.id] || [];
      ids = [];
      var add = function (id) { if (has(id) && ids.indexOf(id) < 0) ids.push(id); };
      // The owners of a step: all the endpoints or screens whose walk goes through it (a shared method has many).
      var owners = function (m) { var ps = IX.stepData[m]; if (ps) add(ps.owner); IX.recs.forEach(function (w) { if (w.mids.indexOf(m) >= 0) add(w.owner); }); };
      ms.forEach(owners);
      // What wraps (a wrapper or its code) and those who use it if something fails for them also change with it.
      var w = wrappers()[x.id], fd = NET.failureOf && NET.failureOf[x.id];
      if (w) w.endpoints.forEach(add);
      ((NET.wrappedVia && NET.wrappedVia[x.id]) || []).forEach(function (y) { y.endpoints.forEach(add); });
      if (fd) fd.from.forEach(function (u) { owners(u.id); });
      por = ids;
    }
    if (!ids.length) return missing(L("The graph has no dependencies recorded for this piece.", "El grafo no registra dependencias de esta pieza."));
    var fs = [];
    ids.forEach(function (id) { if (byId[id] && byId[id].t === "feat" && id !== x.id) fs.push(id); impact(deps, id).forEach(function (nv) { nv.forEach(function (y) { if (byId[y.id] && byId[y.id].t === "feat" && fs.indexOf(y.id) < 0) fs.push(y.id); }); }); });
    var via = por.length ? "<br><small>" + L("through ", "por ") + por.map(function (id) { return esc(nameOfId(id)); }).join(", ") + "</small>" : "";
    return (fs.length ? "<b>" + fs.length + "</b> " + L(pl(fs.length, "feature", "features"), fs.length === 1 ? "funcionalidad" : "funcionalidades") + " · " + (fs.length > 6 ? folded(L("see them", "verlas"), listIds(fs, 60)) : listIds(fs, 6)) + ' <a href="#/impact/' + encodeURIComponent(ids[0]) + '">' + L("See impact", "Ver impacto") + "</a>"
      : L("No feature depends on it.", "Ninguna funcionalidad depende de ella.")) + via;
  }
  function entersLeaves(id, verbs, side) {
    var l = (side === "enters" ? NET.enters[id] : NET.leaves[id]) || [];
    return l.filter(function (a) { return !verbs || verbs[a.v]; }).map(function (a) { return side === "enters" ? a.to : a.b; }).filter(function (v, i, xs) { return xs.indexOf(v) === i; });
  }
  function sectionScreen(x) {
    var p = IX.scr[x.id], out = "";
    if (!p) return fx(L("Screen", "Pantalla"), missing(L("The graph has no screen attributes for it.", "El grafo no tiene atributos de pantalla para ella.")));
    out += fx(L("Route", "Ruta"), code(p.path || "?"));
    out += fx(L("Component", "Componente"), (p.components || []).length ? p.components.map(function (c) { return code(c.slice(c.lastIndexOf("#") + 1)); }).join(" ") : missing(L("not detected", "no se detectó")));
    out += fx(L("Wrapped by", "Envolturas"), (p.wrappedIn || []).length ? p.wrappedIn.map(function (e) { var nm = e.component.slice(e.component.lastIndexOf("#") + 1); return code(nm) + (e.leaves && e.leaves.length ? " <small>" + e.leaves.map(function (s) { return (s.type === "redirect" ? L("redirects to ", "redirige a ") : "→ ") + esc(s.path); }).join(", ") + "</small>" : ""); }).join("<br>") : L("none (layouts or guards)", "ninguna (layouts ni guardas)"));
    out += fx(L("Navigates to", "Navega a"), (p.leaves || []).length ? p.leaves.map(function (s) { return '<span class="chip">' + esc(s.path) + "</span>"; }).join("") : L("nothing detected", "nada detectado"));
    var reach = IX.arrive[x.id] || [];
    out += fx(L("Reached from", "Llega desde"), reach.length ? reach.map(function (s) { return '<span class="chip">' + esc(s.path || s.from) + "</span>"; }).join("") : L("no other screen links to it", "ninguna otra pantalla enlaza a ella"));
    var cz = D.cross && D.cross.screens && D.cross.screens[x.id], eps = cz && cz.endpoints ? cz.endpoints.slice() : [];
    entersLeaves(x.id, null, "leaves").forEach(function (id) { if (NET.type[id] === "endpoint" && eps.indexOf(id) < 0) eps.push(id); });
    tz().r.nodes.forEach(function (y) { if (y.type === "endpoint" && y.side === "down" && eps.indexOf(y.id) < 0 && y.dist <= 4) eps.push(y.id); });
    out += fx(L("Endpoints it calls", "Endpoints que llama"), eps.length ? listIds(eps, 10) : L("none detected", "ninguno detectado"));
    return out;
  }
  function symbolsOf(file) { return (file && IX.simsFile[file]) || null; }
  function symbolOfMethod(m, file) {
    var ss = symbolsOf(file);
    if (!ss) return null;
    var nm = m.symbol, short = nm.slice(nm.lastIndexOf(".") + 1), cl = nm.indexOf(".") > 0 ? nm.slice(0, nm.indexOf(".")) : nm;
    return ss.filter(function (s) { return s.n === nm; })[0] || ss.filter(function (s) { return s.n === short; })[0] || ss.filter(function (s) { return s.n === cl; })[0] || null;
  }
  function whoUses(sims) {
    var others = {};
    sims.forEach(function (s) { (IX.call[s.i] || []).forEach(function (q) { var o = IX.sims[q.o]; if (o && o.to !== s.to) others[o.to] = (others[o.to] || 0) + 1; }); });
    return Object.keys(others).sort(function (a, b) { return others[b] - others[a]; });
  }
  function whoCalls(sims) {
    var others = {};
    sims.forEach(function (s) { (IX.callsOf[s.i] || []).forEach(function (q) { var o = IX.sims[q.o]; if (o && o.to !== s.to) others[o.to] = (others[o.to] || 0) + 1; }); });
    return Object.keys(others).sort(function (a, b) { return others[b] - others[a]; });
  }
  var fileShort = function (a) { var s = a.slice(a.indexOf(":") + 1); return s.slice(s.lastIndexOf("/") + 1); };
  var listFiles = function (as, cap) { cap = cap || 10; return as.slice(0, cap).map(function (a) { return chipPiece(a, fileShort(a), a); }).join("") + (as.length > cap ? ' <span class="tz-more">' + L("and " + (as.length - cap) + " more", "y " + (as.length - cap) + " más") + "</span>" : ""); };
  /** A method's "If it fails": what it calls only when something fails, with its line. */
  function ifFailureHtml(id) {
    var sf = (NET.onFailure && NET.onFailure[id]) || [];
    if (!sf.length) return L("calls nothing only when something fails (in its walk)", "no llama a nada solo cuando algo falla (en su recorrido)");
    return '<ul class="tz-ul">' + sf.map(function (f) { return "<li>" + chipPz(f.id, f.name, f.ev) + (f.role ? roleChip(f.role) : "") + viewEv(f.ev) + "</li>"; }).join("") + "</ul>";
  }
  /** What a piece is outside the flow: who uses it if something fails for them and which endpoints its code wraps. */
  function outsideOfFlowHtml(x) {
    var out = "", fd = NET.failureOf && NET.failureOf[x.id], wp = (NET.wrappedVia && NET.wrappedVia[x.id]) || [], role = x.role || (NET.method[x.id] || {}).role || (fd && fd.role) || null;
    if (role || x.wrapper) out += fx(L("Role", "Rol"), (role ? roleChip(role) : "") + (x.wrapper ? roleChip(x.wrapper) + " <small>" + L("code of a wrapper", "código de una envoltura") + "</small>" : "") +
      (role === "error_handling" ? " <small>" + L("half or more of its calls are on the error path, or only error handlers call it", "la mitad o más de sus llamadas están en el camino de error, o solo la llaman manejadores") + "</small>" : ""));
    if (fd) {
      var n = fd.from.length;
      out += fx(L("Used on failure", "La usan si falla"), folded(L("Used on failure by " + n + pl(n, " piece", " pieces"), "La usan si falla " + n + (n === 1 ? " pieza" : " piezas")),
        '<ul class="tz-ul">' + fd.from.map(function (u) { return "<li>" + chipPz(u.id, u.name) + viewEv(u.ev) + "</li>"; }).join("") + "</ul>"), true);
    }
    wp.forEach(function (w) {
      var k = w.endpoints.length;
      out += fx(L("Wraps", "Envuelve a"), "<b>" + esc(w.name) + "</b> " + roleChip(w.role) + folded(L("Wraps " + k + pl(k, " endpoint", " endpoints"), "Envuelve a " + k + (k === 1 ? " endpoint" : " endpoints")), listIds(w.endpoints.slice().sort(), 60)), true);
    });
    return out;
  }
  function sectionWrapper(x) {
    var w = wrappers()[x.id], out = "";
    if (!w) return fx(L("Wrapper", "Envoltura"), missing(L("Not found in the wrapping of any endpoint.", "No está en la envoltura de ningún endpoint.")));
    out += fx(L("Role", "Rol"), roleChip(w.role) + " <small>" + L("by how it's registered or the words in its name", "por cómo se registra o por las palabras de su nombre") + "</small>");
    out += fx(L("Scope", "Alcance"), esc(scopeTxt(w.scope)));
    out += fx(L("Its code", "Su código"), w.code ? chipPz(w.code, w.code.slice(w.code.lastIndexOf("#") + 1), L("The function that holds its code in the repo", "La función que tiene su código en el repo")) : L("a library or a function outside the repo: the index has no code of its own for it (its evidence is where it's registered)", "una librería o una función de afuera del repo: el índice no tiene código propio de ella (su evidencia es dónde se registra)"));
    var k = w.endpoints.length;
    out += fx(L("Wraps", "Envuelve a"), folded(L("Wraps " + k + pl(k, " endpoint", " endpoints"), "Envuelve a " + k + (k === 1 ? " endpoint" : " endpoints")), listIds(w.endpoints.slice().sort(), 60)), true);
    return out;
  }
  /** An endpoint's wrapper, in order (global → group → class → route), before its handler. */
  function wrapperHtml(ep) {
    var ws = (NET.wraps && NET.wraps[ep]) || [];
    if (!ws.length) return missing(L("None recorded: either nothing runs before its handler, or the index doesn't recognize how this framework registers middleware. An extractor can declare it (envuelve); Fidelity says whether this language has a reader.", "Ninguna registrada: o no corre nada antes de su handler, o el índice no reconoce cómo registra el middleware este framework. Un extractor la puede declarar (envuelve); Fidelidad dice si este lenguaje tiene lector."));
    return '<ol class="tz-ol tz-env">' + ws.map(function (w) {
      return "<li>" + chipPz(envKey(w, ep), w.name, w.evidence) + roleChip(w.role) + " <small>" + esc(scopeTxt(w.scope).split(":")[0]) + "</small>" + viewEv(w.evidence) + "</li>";
    }).join("") + '<li class="tz-env-end"><small>→ ' + L("its handler", "su handler") + "</small></li></ol>";
  }
  function sectionMethod(x, file) {
    // A piece that is not a step of any walk (what is called if something fails, a wrapper's code): it says
    // why and what it is, without a step's sections.
    if (!NET.method[x.id]) {
      return fx(L("Walk", "Recorrido"), missing(L("It isn't a step of any walk: the index sees it only on the error path or as the code of a wrapper, so it doesn't draw it as part of the flow.", "No es un paso de ningún recorrido: el índice la ve solo en el camino de error o como código de una envoltura, así que no la dibuja como parte del flujo."))) + outsideOfFlowHtml(x);
    }
    var m = NET.method[x.id], out = "", ps = IX.stepData[x.id], s = symbolOfMethod(m, file);
    // Architecture layer and depth: two different data of the piece (dec. 280-281).
    var cm = !m.layer || m.layer === "otros" ? "no_layer" : m.layer;
    out += fx(L("Layer and depth", "Capa y profundidad"), esc(layerTxt(cm)) + " <small>(" + esc(layerThat(cm)) + ")</small><br>" + esc(depthTxt(x)));
    if (x.layer === 2) {
      var ss = symbolsOf(file);
      out += fx(L("Exposes", "Expone"), ss ? ss.filter(function (y) { return y.t !== "constant" && y.t !== "type" && y.t !== "interface"; }).map(function (y) { return code(y.n) + " <small>" + esc(y.t) + "</small>"; }).join(" · ") || L("nothing besides types and constants", "nada aparte de tipos y constantes") : missing(L("Its file isn't in the code index.", "Su archivo no está en el índice de código.")));
      var use = s ? whoUses([s]) : [];
      out += fx(L("Who uses it", "Quién lo usa"), s ? (use.length ? listFiles(use) : L("no other file calls it", "ningún otro archivo lo llama")) : missing(L("The symbol isn't in the code index.", "El símbolo no está en el índice de código.")));
    } else {
      out += fx(L("Walk", "Recorrido"), ps ? '<ol class="tz-ol">' + [ps.p].concat(ps.below).map(function (p) { return '<li style="margin-left:' + Math.min(5, p.level - ps.p.level) * 12 + 'px">' + code(p.symbol) + (p.layer ? " <small>" + esc(layerTxt(p.layer === "otros" ? "no_layer" : p.layer)) + "</small>" : "") + "</li>"; }).join("") + "</ol>" : missing(L("Its walk isn't in the page.", "Su recorrido no está en la página.")));
      var ef = effectsOfMethod(x.id), th = tablesMethodHtml(x.id);
      out += fx(L("External effects", "Efectos externos"), ef.length ? effectsHtml(ef) : L("none detected: it calls no SDK, library or third-party API that the index recognizes", "ninguno detectado: no llama a un SDK, una librería ni una API de terceros que el índice reconozca"));
      out += fx(L("If it fails", "Si falla"), ifFailureHtml(x.id));
      var ans = ps ? [ps.p].concat(ps.below).map(window.brainI18n.answers).filter(function (t, i, all) { return t && all.indexOf(t) === i; }) : [];
      if (ans.length) out += fx(L("What it answers with", "Con qué responde"), ans.map(esc).join("<br>"));
      out += fx(L("Tables read and written", "Tablas que lee y escribe"), th || (ans.length && !ef.length ? L("none, and none is missing: it does its work in the answer", "ninguna, y no falta: hace su trabajo en la respuesta") : ef.length ? L("touches no table (in its walk); what it does goes to the external systems above", "no toca tablas (en su recorrido); lo que hace va a los sistemas externos de arriba") : L("touches no table and calls no external system (in its walk). If it should, the access may be hand-built SQL or an unclassified SDK: the file's fidelity says so.", "no toca tablas ni llama a sistemas externos (en su recorrido). Si debería, el acceso puede ser SQL armado a mano o un SDK sin clasificar: lo dice la fidelidad de su archivo.")), !!th);
    }
    out += outsideOfFlowHtml(x);
    // Two kinds of gap: an HTTP call with no endpoint and an internal call the parser did not resolve.
    var hs = tz().r.gaps.filter(function (h) { return h.at === x.id && (h.text.indexOf("unresolved:") === 0 || h.text.indexOf("unresolved_code:") === 0); });
    out += fx(L("Unresolved calls", "Llamadas sin resolver"), hs.length ? '<ul class="tz-ul">' + hs.map(function (h) {
      var cod = h.text.indexOf("unresolved_code:") === 0;
      return "<li>" + code(h.text.slice(cod ? 16 : 11)) + " <small>" + (cod ? L("the parser could not tell which method it calls: the flow may continue there", "el parser no supo a qué método llama: el recorrido puede seguir por ahí") : L("no endpoint serves that path, in this brain or the connected ones", "ningún endpoint atiende esa ruta, en este cerebro ni en los conectados")) + (h.ev ? " · " + esc(h.ev) : "") + "</small></li>";
    }).join("") + "</ul>" : L("none", "ninguna"));
    return out;
  }
  function sectionFile(x, file) {
    var ss = symbolsOf(file), out = "";
    out += fx(L("Calls", "Llama a"), ss ? (whoCalls(ss).length ? listFiles(whoCalls(ss)) : L("no other file", "ningún otro archivo")) : missing(L("The file isn't in the code index.", "El archivo no está en el índice de código.")));
    out += fx(L("Used by", "Lo usan"), ss ? (whoUses(ss).length ? listFiles(whoUses(ss)) : L("no other file", "ningún otro archivo")) : missing(L("The file isn't in the code index.", "El archivo no está en el índice de código.")));
    var steps = (NET.byFile[x.id] || []).filter(function (m) { return tz().idx[m]; });
    if (steps.length) out += fx(L("Steps of the chain here", "Pasos de la cadena acá"), listIds(steps, 10));
    // What it sends and expects: the calls of this file that the drift compared against the back end.
    var loc = file ? file.slice(prefC(x.c).length) : "", diffs = [];
    (D.drift || []).forEach(function (d) { if (d) (d.differ || []).forEach(function (f) { if (String(f.ev).split("#")[0] === loc) diffs.push(f); }); });
    out += fx(L("What it sends and expects", "Lo que manda y espera"), diffs.length ? diffsHtml(diffs) : missing(L("The graph has no compared fields for its calls (only calls whose fields differ are recorded).", "El grafo no tiene campos comparados de sus llamadas (solo se guardan las llamadas cuyos campos difieren).")));
    return out;
  }
  function diffsHtml(diffs) {
    return '<ul class="tz-ul">' + diffs.map(function (f) {
      var sides = ["body", "query", "response"].filter(function (k) { return f[k]; }).map(function (k) {
        var v = f[k], txt = (k === "body" ? L("body", "cuerpo") : k === "query" ? "query" : L("response", "respuesta")) + ": " + esc(v.front || "?") + " ↔ " + esc(v.back || "?");
        var probs = [];
        Object.keys(v).forEach(function (kk) { if (Array.isArray(v[kk]) && v[kk].length) probs.push(esc(kk) + " " + v[kk].map(function (c) { return code(String(c)); }).join(" ")); });
        return "<div><small>" + txt + "</small>" + (probs.length ? "<br><small>" + probs.join(" · ") + "</small>" : "") + "</div>";
      }).join("");
      return "<li>" + code(f.l) + sides + "</li>";
    }).join("") + "</ul>";
  }
  function sectionEndpoint(x) {
    var n = byId[x.id], a = (n && n.at) || {}, out = "";
    out += fx(L("Method and route", "Método y ruta"), a.method || a.path ? code((a.method || "") + " " + (a.path || "")) : missing(L("not recorded", "no registrado")));
    out += fx(L("Wrapping", "Envoltura"), wrapperHtml(x.id), true);
    out += fx(L("Receives and returns", "Recibe y devuelve"), window.schemaBrain ? code(window.schemaBrain.brief(x.id)) + '<br><a href="#/contracts/' + encodeURIComponent(x.id) + '">' + L("Its fields, in Contracts", "Sus campos, en Contratos") + "</a>" : missing(L("not recorded", "no registrado")));
    var callItem = entersLeaves(x.id, { calls: 1 }, "enters"), others = callItem.filter(function (id) { return NET.brain[id] !== x.c; });
    out += fx(L("Who calls it", "Quién lo llama"), callItem.length ? listIds(callItem, 10) + (others.length && MULTI ? "<br><small>" + L(others.length + " from other brains", others.length + " desde otros cerebros") + "</small>" : "") : L("nobody in the graph", "nadie en el grafo"));
    var loc = x.id.slice(prefC(x.c).length), diffs = [];
    (D.drift || []).forEach(function (d) { if (d) (d.differ || []).forEach(function (f) { if (f.e === loc) diffs.push(f); }); });
    out += fx(L("Fields that don't match", "Campos que no coinciden"), diffs.length ? diffsHtml(diffs) : L("none recorded", "ninguno registrado"));
    var svc = byId[x.id.slice(0, x.id.indexOf(":"))], inf = svc && svc.at && svc.at.infra;
    out += fx(L("Infrastructure", "Infraestructura"), inf && inf.length ? '<ul class="tz-ul">' + inf.filter(function (i) { return i.class !== "variables"; }).map(function (i) { return "<li><b>" + esc(i.class) + "</b> " + esc(i.name) + (i.detail && i.detail.length ? " <small>" + esc(i.detail.join(" · ")) + "</small>" : "") + "</li>"; }).join("") + "</ul>" : missing(L("The graph has no infrastructure for its service.", "El grafo no tiene infraestructura de su servicio.")));
    var hs = tz().r.gaps.filter(function (h) { return h.at === x.id; });
    if (hs.length) out += fx(L("Gaps", "Huecos"), hs.map(function (h) { return '<span class="tz-gap">' + esc(gapTxt(h.text)) + "</span>"; }).join("<br>"));
    return out;
  }
  /** The id of a table named by a step ("touches.until"), with its brain's prefix if needed. */
  function idOfTable(to, c) {
    var p = prefC(c);
    if (p && (byId[p + to] || NET.type[p + to])) return p + to;
    if (byId[to] || NET.type[to]) return to;
    if (NET.type["t:" + p + to]) return "t:" + p + to;
    return p + to;
  }
  /**
   * What a method reads and writes, by table: itself and what it calls in its walk (a use case gathers its
   * repositories'). "noCols": the verbs with accesses for which no column was detected.
   */
  function tablesOfMethod(mid) {
    indices();
    var ps = IX.stepData[mid], x = tz().idx[mid] || {}, por = {}, order = [];
    var add = function (table, verb, cols) {
      var t = por[table];
      if (!t) { t = por[table] = { table: table, reads: [], writes: [], exists: {}, noCols: [] }; order.push(table); }
      t.exists[verb] = true;
      var l = verb === "writes_to" ? t.writes : t.reads;
      (cols || []).forEach(function (c) { if (l.indexOf(c) < 0) l.push(c); });
    };
    if (ps) [ps.p].concat(ps.below).forEach(function (p) { (p.touches || []).forEach(function (k) { if (k.verb === "reads_from" || k.verb === "writes_to") add(idOfTable(k.to, x.c), k.verb, k.columns); }); });
    else tz().r.edges.forEach(function (a) { if (a.from === mid && (a.verb === "reads_from" || a.verb === "writes_to")) add(a.to, a.verb, a.columns); });
    order.forEach(function (k) {
      var t = por[k];
      t.reads.sort(); t.writes.sort();
      if (t.exists.reads_from && !t.reads.length) t.noCols.push("reads_from");
      if (t.exists.writes_to && !t.writes.length) t.noCols.push("writes_to");
    });
    return { by: por, order: order };
  }
  /**
   * What the set chain does with a table: by column, whether it reads or writes it and who ("who"), and the accesses
   * without columns. With "method", only that method's (and what it calls in its walk).
   */
  function useInTrace(id, method) {
    var usage = {}, order = [], noCols = [], who = {}, exists = false;
    var markItem = function (c, verb, sinceValue) {
      if (!usage[c]) { usage[c] = { reads: false, writes: false }; order.push(c); who[c] = { reads: [], writes: [] }; }
      var k = verb === "writes_to" ? "writes" : "reads";
      usage[c][k] = true;
      if (sinceValue && who[c][k].indexOf(sinceValue) < 0) who[c][k].push(sinceValue);
    };
    if (method) {
      var tm = tablesOfMethod(method).by[id];
      if (!tm) return null;
      exists = true;
      tm.writes.forEach(function (c) { markItem(c, "writes_to", null); });
      tm.reads.forEach(function (c) { markItem(c, "reads_from", null); });
      tm.noCols.forEach(function (v) { noCols.push({ verb: v, from: method }); });
      who = null;
    } else {
      tz().r.edges.forEach(function (a) {
        if (a.to !== id || (a.verb !== "reads_from" && a.verb !== "writes_to")) return;
        exists = true;
        if (!a.columns || !a.columns.length) { noCols.push(a); return; }
        a.columns.forEach(function (c) { markItem(c, a.verb, a.from); });
      });
    }
    return exists ? { use: usage, order: order.sort(), noCols: noCols, who: who } : null;
  }
  function markUse(u) {
    return (u.writes ? '<span class="tz-use writes">' + L("writes", "escribe") + "</span>" : "") + (u.reads ? '<span class="tz-use reads">' + L("reads", "lee") + "</span>" : "");
  }
  /** A method's short name (without the class), so as not to fill the grid. */
  var shortM = function (id) { var nm = nameOfId(id); return nm.slice(nm.lastIndexOf(".") + 1); };
  /**
   * A table's column grid. With "t" (what a chain or a method touches): the touched ones first, highlighted
   * and marked; those the schema does not have, marked; and, if known, who touches each one.
   */
  function gridColumns(cols, t, title) {
    var usage = t ? t.use : {};
    var rows = cols.map(function (c) { return { c: c, u: usage[c.name] || null }; });
    if (t) {
      var corner = {};
      cols.forEach(function (c) { corner[c.name] = true; });
      t.order.forEach(function (c) { if (!corner[c]) rows.push({ c: { name: c }, u: usage[c], outside: true }); });
      rows = rows.filter(function (f) { return f.u && !f.outside; }).concat(rows.filter(function (f) { return f.outside; }), rows.filter(function (f) { return !f.u; }));
    }
    // Who touches each column: the number of its chip in "In this chain" (the whole name, on hover).
    var whoOf = function (name) {
      var q = t && t.who && t.who[name];
      if (!q) return "";
      var ms = q.writes.concat(q.reads.filter(function (m) { return q.writes.indexOf(m) < 0; }));
      ms.sort(function (a, b) { return ((t.numero || {})[a] || 99) - ((t.numero || {})[b] || 99); });
      return ms.length ? '<span class="tz-qn">' + ms.map(function (m) { var k = (t.numero || {})[m]; return '<span class="tz-num" title="' + esc(nameOfId(m)) + '">' + esc(k ? String(k) : shortM(m)) + "</span>"; }).join("") + "</span>" : "";
    };
    var row = function (f) {
      var c = f.c;
      return "<tr" + (f.u ? ' class="tz-touches"' : "") + "><td>" + esc(c.name) + (f.outside ? ' <small class="tz-missing">' + L("not in the schema", "no está en el esquema") + "</small>" : "") + "</td>" + (t ? '<td class="tz-chaincell">' + (f.u ? markUse(f.u) + whoOf(c.name) : "") + "</td>" : "") +
        "<td>" + esc(f.outside ? "?" : c.type || "?") + "</td><td>" + (c.nullable ? "✓" : "") + "</td><td>" + (c.pk ? "✓" : "") + "</td></tr>";
    };
    return '<table class="tz-table"><tr><th>' + L("name", "nombre") + "</th>" + (t ? "<th>" + (title || L("chain", "cadena")) + "</th>" : "") + "<th>" + L("type", "tipo") + "</th><th>" + L("null", "nulo") + "</th><th>pk</th></tr>" + rows.map(row).join("") + "</table>";
  }
  var PATH_COLS = function () { return L("To complete them, teach the index how this code names the columns: an extractor of accesos with columnas (flowbrain coverage --guide), or run /flowbrain-study.", "Para completarlas, enseñale al índice cómo nombra este código las columnas: un extractor de accesos con columnas (flowbrain coverage --guide), o corré /flowbrain-study."); };
  /**
   * A method's card: one block per table it reads or writes (itself and what it calls), with its columns, how many of the
   * schema's and the expandable schema with its own highlighted. The table's name opens its card filtered by it.
   */
  function tablesMethodHtml(mid) {
    var tm = tablesOfMethod(mid);
    if (!tm.order.length) return "";
    return tm.order.map(function (tid) {
      var t = tm.by[tid], n = byId[tid], cols = (n && n.at && n.at.columns) || [], de = cols.length ? L(" of " + cols.length, " de " + cols.length) : "";
      var x = tz().idx[tid], cc = MULTI ? colorC(x ? x.c : (n && n.c) || 0) : colorC(0), name = nameOfId(tid), count = [];
      if (t.exists.writes_to) count.push(L("writes ", "escribe ") + "<b>" + t.writes.length + "</b>" + de);
      if (t.exists.reads_from) count.push(L("reads ", "lee ") + "<b>" + t.reads.length + "</b>" + de);
      // The header, like the table's box in the diagram: the type in the brain's color and the big name.
      var cab = '<div class="tz-tbl-head"><span class="tz-tbl-type" style="color:' + cc + '">' + L("Table", "Tabla") + "</span>" +
        (x ? '<button type="button" class="tz-tbl-name tz-goto" data-tz-go="' + esc(tid) + '" title="' + L("Open the table card, filtered by this method", "Abrir la ficha de la tabla, filtrada por este método") + '">' + esc(name) + "</button>" : '<span class="tz-tbl-name">' + esc(name) + "</span>") +
        '<span class="tz-tbl-n">' + count.join(" · ") + "</span></div>";
      var sin = t.noCols.length ? '<div class="tz-gap-cols"><small>' + (t.noCols.length === 2 ? L("Columns not detected (reads and writes). ", "Sin columnas detectadas (lee y escribe). ") : t.noCols[0] === "reads_from" ? L("Read columns not detected. ", "Sin columnas detectadas de lo que lee. ") : L("Written columns not detected. ", "Sin columnas detectadas de lo que escribe. ")) + PATH_COLS() + "</small></div>" : "";
      var u = { use: {}, order: [], who: null };
      t.writes.concat(t.reads).forEach(function (c) { if (!u.use[c]) { u.use[c] = { reads: false, writes: false }; u.order.push(c); } });
      t.writes.forEach(function (c) { u.use[c].writes = true; });
      t.reads.forEach(function (c) { u.use[c].reads = true; });
      u.order.sort();
      // The grid always in view: its own first, highlighted; without a schema, only the ones it touches.
      var grid = cols.length || u.order.length ? gridColumns(cols, u, L("method", "método")) : "";
      return '<div class="tz-tbl" style="border-color:' + cc + '">' + cab + sin + grid + "</div>";
    }).join("");
  }
  /** "Who reads it" / "Who writes it": each method or piece with the columns it touches, if known. */
  function whoTouchesHtml(id, verb) {
    var por = {}, ids = [];
    (NET.enters[id] || []).forEach(function (a) {
      if (a.v !== verb) return;
      if (!por[a.to]) { por[a.to] = []; ids.push(a.to); }
      (a.col || []).forEach(function (c) { if (por[a.to].indexOf(c) < 0) por[a.to].push(c); });
    });
    if (!ids.length) return L("nobody in the graph", "nadie en el grafo");
    return '<div class="tz-who">' + ids.map(function (y) { var cs = por[y].sort(); return "<div>" + listIds([y], 1) + (cs.length ? " <small>" + esc(cs.join(", ")) + "</small>" : "") + "</div>"; }).join("") + "</div>";
  }
  function sectionTable(x) {
    var n = byId[x.id], a = (n && n.at) || {}, out = "";
    var cols = a.columns || [], inTrace = x.side !== "outside" && !!tz().idx[x.id];
    // Opened from a trace: what this chain (or one of its methods) reads and writes of the table goes on top and marked.
    var filterItem = inTrace && tz().filter && tz().filter.table === x.id ? tz().filter.method : null;
    var t = inTrace ? useInTrace(x.id, filterItem) : null;
    if (inTrace) {
      // The chain's methods that touch it: choosing one shows only its own.
      var ms = [];
      tz().r.edges.forEach(function (e) { if (e.to === x.id && (e.verb === "reads_from" || e.verb === "writes_to") && ms.indexOf(e.from) < 0 && NET.type[e.from] === "method") ms.push(e.from); });
      if (filterItem && ms.indexOf(filterItem) < 0) ms.unshift(filterItem);
      var numero = {};
      ms.forEach(function (m, i) { numero[m] = i + 1; });
      if (t) t.numero = numero;
      var button = function (m, txt, on) { return '<button type="button" class="chip tz-filter' + (on ? " on" : "") + '" data-action="tz-filter" data-m="' + esc(m) + '"' + (m ? ' title="' + esc(nameOfId(m)) + '"' : "") + ">" + (m ? '<span class="tz-num">' + numero[m] + "</span>" : "") + esc(txt) + "</button>"; };
      var filters = ms.length > 1 || filterItem ? '<div class="tz-filters">' + button("", L("Whole chain", "Toda la cadena"), !filterItem) + ms.map(function (m) { return button(m, shortM(m), m === filterItem); }).join("") + "</div>" : "";
      var res;
      if (!t) res = missing(L("This method doesn't touch the table in its walk.", "Este método no toca la tabla en su recorrido."));
      else {
        var usage = t.use, inCorner = {}, nEsc = 0, nReads = 0, outside = [];
        cols.forEach(function (c) { inCorner[c.name] = true; });
        t.order.forEach(function (c) { if (usage[c].writes) nEsc++; if (usage[c].reads) nReads++; if (cols.length && !inCorner[c]) outside.push(c); });
        var de = cols.length ? L(" of " + cols.length, " de " + cols.length) : "";
        var subject = filterItem ? code(shortM(filterItem)) + " " + L("writes ", "escribe ") : L("This chain writes ", "Esta cadena escribe ");
        res = t.order.length
          ? subject + "<b>" + nEsc + "</b>" + de + L(pl(cols.length || nEsc, " column", " columns"), (cols.length || nEsc) === 1 ? " columna" : " columnas") + " · " + L("reads ", "lee ") + "<b>" + nReads + "</b>" +
            (outside.length ? ' <small class="tz-missing">· ' + L(outside.length + " not in the schema", outside.length + " no " + (outside.length === 1 ? "está" : "están") + " en el esquema") + "</small>" : "")
          : missing(filterItem ? L("This method touches the table, but no access says which columns.", "Este método toca la tabla, pero ningún acceso dice qué columnas.") : L("This chain reaches the table, but no access says which columns it touches.", "Esta cadena llega a la tabla, pero ningún acceso dice qué columnas toca."));
        if (t.noCols.length) {
          var who = t.noCols.map(function (e) { return (e.verb === "writes_to" ? L("writes: ", "escribe: ") : L("reads: ", "lee: ")) + nameOfId(e.from); }).filter(function (v, i, xs) { return xs.indexOf(v) === i; });
          res += '<div class="tz-gap-cols"><small>' + L("Columns not detected in ", "Sin columnas detectadas en ") + who.map(function (q) { return code(q); }).join(" ") + "<br>" + PATH_COLS() + "</small></div>";
        }
      }
      out += fx(L("In this chain", "En esta cadena"), filters + res, true);
    }
    var empty = n ? L("The graph has no columns for it.", "El grafo no tiene sus columnas.") : L("It has no page in the brain: only its name is known.", "No tiene página en el brain: solo se sabe su nombre.");
    var hasRows = cols.length || (t && t.order.length);
    out += fx(L("Columns", "Columnas"), hasRows ? (cols.length ? "" : missing(empty) + "<br>") + gridColumns(cols, t) : missing(empty), inTrace);
    out += fx(L("Foreign keys", "Claves foráneas"), missing(L("The graph doesn't record foreign keys.", "El grafo no registra claves foráneas.")));
    out += fx(L("Who reads it", "Quién la lee"), whoTouchesHtml(x.id, "reads_from"), true);
    out += fx(L("Who writes it", "Quién la escribe"), whoTouchesHtml(x.id, "writes_to"), true);
    return out;
  }
  /** What an effect does, by its category. */
  var VERB_EFFECT = {
    mail: ["sends mail via", "envía mail por"], storage: ["stores or reads files in", "guarda o lee archivos en"], payments: ["charges through", "cobra por"],
    messaging: ["sends messages via", "manda mensajes por"], cache: ["uses the cache", "usa la caché"], ia: ["asks the model", "le pregunta al modelo"],
    external_http: ["calls the API", "llama a la API"], library: ["calls the library (unclassified)", "llama a la librería (sin clasificar)"],
  };
  var CATEGORY_EFFECT = {
    mail: ["Mail", "Mail"], storage: ["Storage", "Almacenamiento"], payments: ["Payments", "Pagos"], messaging: ["Messaging", "Mensajería"],
    cache: ["Cache", "Caché"], ia: ["AI", "IA"], external_http: ["Third-party API", "API de terceros"], library: ["Unclassified library", "Librería sin clasificar"],
  };
  var effectOf = function (id) { var n = byId[id]; return (n && n.at && n.at.effect) || null; };
  /** What a method calls outside the system (itself and what it calls in its walk): external, call and line. */
  function effectsOfMethod(mid) {
    indices();
    var ps = IX.stepData[mid], x = tz().idx[mid] || {}, out = [], file = String((ps && ps.p && ps.p.evidence) || "").split("#")[0];
    var isExt = function (id) { return (byId[id] && byId[id].t === "ext") || NET.type[id] === "ext"; };
    if (ps) [ps.p].concat(ps.below).forEach(function (p) {
      (p.touches || []).forEach(function (k) {
        if (k.verb !== "calls") return;
        var id = idOfTable(k.to, x.c);
        if (!isExt(id) || out.some(function (o) { return o.id === id && o.call === k.call; })) return;
        var a = String(p.evidence).split("#")[0];
        out.push({ id: id, call: k.call || null, line: k.line || null, ev: k.line ? a + "#L" + k.line : p.evidence, own: a === file && p === ps.p });
      });
    });
    else (NET.leaves[mid] || []).forEach(function (a) { if (a.v === "calls" && isExt(a.b)) out.push({ id: a.b, call: null, line: null, ev: a.ev, own: true }); });
    return out;
  }
  function effectsHtml(ef) {
    return '<ul class="tz-ul">' + ef.map(function (e) {
      var f = effectOf(e.id), cat = (f && f.category) || "external_http", vb = VERB_EFFECT[cat] || VERB_EFFECT.library;
      var nameShort = tz().idx[e.id] ? '<button type="button" class="tz-tbl-name tz-goto" style="font-size:12.5px" data-tz-go="' + esc(e.id) + '">' + esc(nameOfId(e.id)) + "</button>" : "<b>" + esc(nameOfId(e.id)) + "</b>";
      return "<li>" + L(vb[0], vb[1]) + " " + nameShort + (e.line ? " · L" + e.line : "") + (e.call ? " " + code(e.call) : "") +
        (f && f.classified === false ? ' <small class="tz-missing">' + L("unclassified: ask the agent to classify it", "sin clasificar: pedile al agente que la clasifique") + "</small>" : "") +
        (e.ev ? ' <button type="button" class="btn tz-mini" data-action="tz-code-ev" data-ev="' + esc(e.ev) + '">' + L("See code", "Ver código") + "</button>" : "") + "</li>";
    }).join("") + "</ul>";
  }
  /** An external system's card: what it is, how it is configured and who uses it in the chain. */
  function sectionExternal(x) {
    var f = effectOf(x.id), n = byId[x.id], out = "";
    if (!f) return fx(L("External system", "Sistema externo"), L("Written by hand: the index found no call to it in the code. ", "Escrito a mano: el índice no encontró llamadas a él en el código. ") + missing(L("If the code uses it, its SDK or host isn't recognized: ask the agent to add it with an extractor (efectos).", "Si el código lo usa, su SDK o su host no se reconocen: pedile al agente que lo sume con un extractor (efectos).")));
    var c = CATEGORY_EFFECT[f.category] || [f.category, f.category];
    out += fx(L("What it is", "Qué es"), '<span class="chip">' + L(c[0], c[1]) + "</span> " + code(f.dependency === "http" ? "HTTP" : f.dependency) + (f.host ? " · " + code(f.host) : "") +
      " <small>" + (n && n.p ? L("its page replaces the generated node", "su página reemplaza al nodo generado") : L("generated by the index (no page: write an ext- page to describe it)", "generado por el índice (sin página: escribí una página ext- para describirlo)")) + "</small>" +
      (f.classified === false ? '<br><small class="tz-missing">' + L("Third-party dependency the catalog doesn't recognize: a gap for the agent to classify (extractor «effects») or exclude («remove»).", "Dependencia de terceros que el catálogo no reconoce: un hueco para que el agente la clasifique (extractor «effects») o la excluya («remove»).") + "</small>" : ""));
    out += fx(L("Configuration", "Configuración"), f.env && f.env.length ? f.env.map(function (v) { return code(v); }).join(" ") + " <small>" + L("environment variables (names only)", "variables de entorno (solo nombres)") + "</small>" : missing(L("No environment variable configures it in the code the index read (it may come from a file or a secret manager).", "Ninguna variable de entorno lo configura en el código que leyó el índice (puede venir de un archivo o de un gestor de secretos).")));
    var who = entersLeaves(x.id, { calls: 1 }, "enters");
    out += fx(L("Who uses it", "Quién lo usa"), who.length ? listIds(who, 12) : L("nobody in this chain", "nadie en esta cadena"));
    var usesItem = f.uses || [];
    out += fx(L("Calls in the code", "Llamadas en el código"), usesItem.length ? '<ul class="tz-ul">' + usesItem.map(function (u) { return "<li>" + code(u.call) + " <small>" + esc(String(u.evidence).replace(/^[^:]+:/, "")) + '</small> <button type="button" class="btn tz-mini" data-action="tz-code-ev" data-ev="' + esc(String(u.evidence).replace(/^[^:]+:/, "")) + '">' + L("See code", "Ver código") + "</button></li>"; }).join("") + "</ul>" : L("none recorded", "ninguna registrada"));
    return out;
  }
  function sectionQueue(x) {
    var pub = [], con = [];
    (D.edges || []).forEach(function (e) { if (e.h !== x.id) return; if (e.v === "publishes_to") pub.push(e.s); else if (e.v === "consumes_from") con.push(e.s); });
    return fx(L("Publishers", "Publican"), pub.length ? listIds(pub, 10) : L("nobody in the graph", "nadie en el grafo")) + fx(L("Consumers", "Consumen"), con.length ? listIds(con, 10) : L("nobody in the graph", "nadie en el grafo"));
  }
  function sectionFeat(x) {
    var f = IX.feat[x.id], out = "";
    if (!f) return fx(L("Card", "Ficha"), missing(L("The feature has no card in the page.", "La funcionalidad no tiene ficha en la página.")));
    var es = f.specs || [], prob = es.filter(function (e) { return e.tests && e.tests.length; }).length;
    out += fx(L("Specifications", "Especificaciones"), es.length ? "<b>" + es.length + "</b> · " + L(prob + " tested", prob + " con test") + '<ul class="tz-ul">' + es.map(function (e) { return "<li>" + esc(e.text) + (e.tests && e.tests.length ? ' <small class="tz-ok">✓ ' + e.tests.length + "</small>" : ' <small class="tz-missing">' + L("no test", "sin test") + "</small>") + "</li>"; }).join("") + "</ul>" : missing(L("It has no specifications yet.", "Todavía no tiene especificaciones.")));
    out += fx(L("Use cases", "Casos de uso"), (f.cases || []).length ? '<ul class="tz-ul">' + f.cases.map(function (c) { return "<li>" + esc(c.name) + (c.who ? " <small>" + esc(c.who) + "</small>" : "") + "</li>"; }).join("") + "</ul>" : missing(L("It has no use cases yet.", "Todavía no tiene casos de uso.")));
    out += fx(L("Screens", "Pantallas"), (f.screens || []).length ? f.screens.map(function (p) { return tz().idx[p.id] ? chipN(p.id, p.path || p.id) : '<span class="chip">' + esc(p.path || p.id) + "</span>"; }).join("") : missing(L("None: no screen of the graph belongs to it. Either it has no front end (a back-end job or API), or the front isn't indexed, or its screens aren't assigned to it (Unassigned).", "Ninguna: ninguna pantalla del grafo es suya. O no tiene front (un job o una API del back), o el front no está indexado, o sus pantallas no están asociadas (Sin asociar).")));
    return out;
  }
  /** "Ask the agent": what the agent's single panel already knows how to request for this piece (its file). */
  function requestHtml(file) {
    var PD = window.requestBrain, b = [];
    if (!PD || !file) return "";
    var f = IX.fid[file];
    if (f && f.t.length) b.push(PD.button({ type: "fidelity", k: "a|" + file, et: L("Request: bring its file to 100", "Pedir: llevar su archivo a 100") }));
    if (IX.noAs[file]) b.push(PD.button({ type: "assign", k: "a|" + file, et: L("Request: assign its file to a feature", "Pedir: asociar su archivo a una funcionalidad") }));
    return b.join("");
  }
  // The code of a piece, with the same block as every other screen (dec. 422): the whole file, open at its method and with all
  // its lines marked, and they can be selected to ask for a change. The map's script runs before the blocks': made when first asked for.
  var TBU = { blk: {}, ctx: {}, pk: { k: "", from: 0, to: 0, at: 0, note: "" }, pkMsg: null }, TBLOCKS = null;
  function traceBlocks() {
    var ED = window.FLOWBRAIN_EDITING || null;
    if (TBLOCKS || !ED || !window.codeBlocks) return TBLOCKS;
    TBLOCKS = window.codeBlocks.create({
      ui: function () { return TBU; },
      id: function (o) { return "trace|" + o.brain; },
      load: function (o) {
        return fetch("/api/specs/code?brain=" + encodeURIComponent(o.brain) + "&file=" + encodeURIComponent(o.file) + (o.line ? "&line=" + o.line : "") + (o.exact ? "&exact=1" : ""), { method: "GET", headers: { "x-flowbrain-token": ED.token } })
          .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || L("the server responded ", "el servidor respondió ") + r.status); return j; }); });
      },
      live: function () { return function () { return !!tz().code; }; },
      editable: function (o, c) { return c && c.d && c.d.editable || null; },
      about: function (d) { return d.editable && d.editable.branch ? '<span class="ch-soft">' + L("Your folder, branch ", "Tu carpeta, rama ") + "<code>" + esc(d.editable.branch) + "</code></span>" : ""; },
      noBranch: function () { return L("The folder of this code is on no branch, and the agent writes in the active one: switch to a branch to ask for it.", "La carpeta de este código no está en ninguna rama, y el agente escribe en la que esté activa: activá una para pedirlo."); },
      recheck: function (o, end) { end(null); }
    });
    var d = $("m3-detail");
    if (d && d.addEventListener) {
      TBLOCKS.listen(d);
      d.addEventListener("click", function (ev) {
        TBLOCKS.clicked(ev);
        var b = ev.target.closest ? ev.target.closest("button[data-a]") : null;
        if (b) TBLOCKS.act(b.getAttribute("data-a"), b.getAttribute("data-k") || "", b);
      });
      d.addEventListener("input", function (ev) { TBLOCKS.typed(ev.target); });
      if (window.requestBrain && window.requestBrain.root) window.requestBrain.root(d);
    }
    return TBLOCKS;
  }
  function codeHtml() {
    var c = tz().code;
    if (!c) return "";
    if (c.error) return '<p class="tz-missing">' + L("Could not read the file: ", "No se pudo leer el archivo: ") + esc(c.error) + "</p>";
    return '<div class="tz-code">' + traceBlocks().box(c.o) + "</div>";
  }
  // The panel was drawn again: the open code goes back to its line.
  function paintCode() { var c = tz().code; if (c && c.o && TBLOCKS && TBU.blk[c.o.k]) TBLOCKS.paint(c.o.k); }
  // keep: from one piece to another, the code goes along instead of closing.
  function viewCode(x, keep) {
    var ev = evOfPiece(x), T = tz();
    if (!ev) { if (keep) T.code = null; return; }
    if (T.code && T.code.ev === ev && !keep) { T.code = null; T.codeOn = false; ui(); return; }
    var file = String(ev).split("#")[0], m = /#L(\d+)/.exec(ev), brain = nameBrain(x.c), B = traceBlocks(), k = "tz|" + brain + "|" + ev;
    if (brain && file.indexOf(brain + "/") === 0) file = file.slice(brain.length + 1);
    T.codeOn = true;
    T.code = { ev: ev, line: m ? Number(m[1]) : 0 };
    if (!B) { T.code.error = L("open this page with flowbrain viewer --serve to read the code", "abrí esta página con flowbrain viewer --serve para leer el código"); ui(); return; }
    var o = T.code.o = { k: k, path: file.slice(file.indexOf(":") + 1), file: file, line: m ? Number(m[1]) : null, ref: file, brain: brain, rule: "", label: "", wide: true, exact: x.type === "endpoint" };
    // Its button registers it; it opens at once, and reads the file if nobody did.
    B.button(o); TBU.blk = {};
    ui();
    B.act("block", k, null);
  }
  /** A piece that is not in the chain but is on the map (a file where steps live): its card is still built. */
  /**
   * A piece that is not in the chain but is on the map (a file where steps live), or that is not a step of the flow:
   * what is called only if something fails, a wrapper's code or a wrapper with no repo code (cors). Its
   * card is still built.
   */
  function cardPiece(id) {
    var n = by[id];
    if (n) return { id: id, type: n.type, name: n.name, c: n.c, layer: 3, side: "outside", dist: 99 };
    if (!NET) return null;
    var w = wrappers()[id];
    if (w) return { id: id, type: "wrapper", name: w.name, c: w.c, layer: 5, side: "outside", dist: 99, ev: w.ev, role: w.role };
    var m = NET.method[id], fd = NET.failureOf && NET.failureOf[id], wp = NET.wrappedVia && NET.wrappedVia[id];
    if (!m && !fd && !wp) return null;
    var name = m ? m.symbol : fd ? fd.name : id.slice(id.lastIndexOf("#") + 1), c = m ? m.c : fd && fd.from[0] ? NET.brain[fd.from[0].id] : wp ? NET.brain[wp[0].endpoints[0]] : 0;
    var ev = m ? m.ev : null;
    if (!ev) {
      // The line where it is declared, from the code index if present.
      var file = fd ? fd.file : id.slice(2, id.lastIndexOf("#")), s = symbolOfMethod({ symbol: name }, file);
      ev = file.slice(prefC(c).length) + (s ? "#L" + s.l : "");
    }
    return { id: id, type: "method", name: name, c: c, layer: m && m.front ? 2 : 5, side: "outside", dist: 99, ev: ev, role: (m && m.role) || (fd && fd.role) || null, wrapper: wp ? wp[0].role : null };
  }
  /**
   * A piece's card: a single one, the same on the map (piece chosen without a trace) and in the traceability (2D and 3D). Above
   * it goes each context's header; the card always has the same sections in the same order: What it is,
   * Where it lives, Confidence, If it changes, Connections and Actions. What exists only with a trace (what the chain does with a
   * table, the chain's steps in a file, "Trace from here") appears when there is a trace.
   */
  function cardOf(id) {
    // Without a trace set, the flow network may not be built yet: the card needs it all the same.
    if (!NET && typeof networkFlow === "function") networkFlow();
    indices();
    var T = tz(), x = T.idx[id] || cardPiece(id);
    if (!x) return "";
    // Without a trace, the open code belongs to the chosen piece: on changing piece it closes.
    if (!TZ && NO_TRACE.card !== id) { NO_TRACE.card = id; NO_TRACE.code = null; }
    var n = byId[id], file = fileOfPiece(x), ev = evOfPiece(x), cc = MULTI ? colorC(x.c) : colorC(0), fs = featsOf(x, file), bodyContent = "";
    if (x.type === "screen") bodyContent = sectionScreen(x);
    else if (x.type === "method") bodyContent = sectionMethod(x, file);
    else if (x.type === "file" || x.type === "test" || x.type === "component") bodyContent = (x.type === "component" ? fx(L("File", "Archivo"), file ? code(file.slice(prefC(x.c).length)) : missing(L("not known", "no se sabe"))) : "") + sectionFile(x, file);
    else if (x.type === "endpoint") bodyContent = sectionEndpoint(x);
    else if (x.type === "table") bodyContent = sectionTable(x);
    else if (x.type === "answer") bodyContent = fx(L("What it is", "Qué es"), esc(window.brainI18n.answers(x)) + "<br><small>" + L("It is what whoever called receives: it needs no table, service or queue.", "Es lo que recibe quien llamó: no necesita ninguna tabla, servicio ni cola.") + "</small>");
    else if (x.type === "queue") bodyContent = sectionQueue(x);
    else if (x.type === "ext") bodyContent = sectionExternal(x);
    else if (x.type === "feat") bodyContent = sectionFeat(x);
    else if (x.type === "wrapper") bodyContent = sectionWrapper(x);
    if (!bodyContent) bodyContent = '<p class="tz-missing">' + L("This kind of piece has no data of its own in the graph: what is known is under Where it lives and Connections.", "Este tipo de pieza no tiene datos propios en el grafo: lo que se sabe está en Dónde vive y en Conexiones.") + "</p>";
    var sec = function (t) { return '<h4 class="tz-sec">' + esc(t) + "</h4>"; };
    var summary = n && n.r && !/^(Borrador|Draft):/.test(n.r) ? '<p class="tz-fi-res">' + esc(n.r) + "</p>" : "";
    var links = [];
    if (x.type === "feat" && IX.feat[x.id]) links.push('<a href="#/f/' + encodeURIComponent(x.id) + '">' + L("Open the feature card", "Abrir la ficha de la funcionalidad") + "</a>");
    if (n && n.p) links.push('<a href="../' + esc(n.p) + '">' + L("Page in the brain", "Página en el brain") + "</a>");
    var request = requestHtml(file);
    var connections = typeof connectionsInMap === "function" ? connectionsInMap(x) : missing(L("Connections are counted on the 3D map, which isn't on this page.", "Las conexiones se cuentan en el mapa 3D, que no está en esta página."));
    return '<div class="m3-box tz-card" style="border-color:' + cc + '">' +
      // 1. What it is: type, name, brain and the body according to the type.
      '<div class="tz-card-head"><span class="tz-fi-type" style="color:' + cc + '">' + esc(typeTxt(x)) + "</span>" + (MULTI ? '<span class="mc" style="color:' + cc + ";border-color:" + cc + '">' + esc(nameBrain(x.c)) + "</span>" : "") + '<button type="button" class="tz-close" data-action="' + (TZ ? "tz-card-close" : "close") + '" aria-label="' + L("Close card", "Cerrar ficha") + '">×</button></div>' +
      '<h3 class="tz-fi-name">' + esc(x.name) + '</h3><code class="tz-fi-id">' + esc(x.id) + "</code>" + summary +
      (x.unfinished ? '<p class="tz-blank"><b>' + L("Not implemented.", "Sin implementar.") + "</b> " + L("All it does is fail saying so (line " + x.unfinished + "): whoever calls it always gets an error.", "Lo único que hace es fallar diciéndolo (línea " + x.unfinished + "): quien la llama siempre recibe un error.") + "</p>" : "") +
      // Its code, at hand: it is what one looks for on choosing a piece.
      '<div class="m3-actions tz-fi-action">' + (ev ? '<button type="button" class="btn' + (T.code ? " on" : "") + '" data-action="tz-code">' + L("See code", "Ver código") + "</button>" : "") +
      (TZ && id !== TZ.id ? '<button type="button" class="btn" data-action="tz-from">' + L("Trace from here", "Trazar desde acá") + "</button>" : "") + "</div>" +
      (ev ? "" : '<p class="tz-missing">' + L("No See code: the graph has no evidence (file and line) for this piece.", "Sin Ver código: el grafo no tiene evidencia (archivo y línea) de esta pieza.") + "</p>") +
      codeHtml() +
      sec(L("What it is", "Qué es")) + bodyContent +
      // 2. Where it lives: evidence and feature.
      sec(L("Where it lives", "Dónde vive")) +
      fx(L("Evidence", "Evidencia"), ev ? code(ev) : missing(L("no evidence in the graph", "sin evidencia en el grafo"))) +
      (x.type === "feat" ? "" : fx(NO_FILE[x.type] ? L("Used by features", "La usan") : L("Feature", "Funcionalidad"), fs.length ? listIds(fs, 6) : missing(NO_FILE[x.type] ? L("no feature", "ninguna funcionalidad") : L("belongs to no feature", "no pertenece a ninguna funcionalidad")))) +
      (links.length ? '<div class="tz-links">' + links.join("") + "</div>" : "") +
      // 3. Confidence: fidelity (the gaps, folded) and origin.
      sec(L("Confidence", "Confianza")) +
      fx(L("Fidelity", "Fidelidad"), fidelityHtml(file, x)) +
      fx(L("Source", "Origen"), verifiedTxt(x)) +
      // 4. If it changes: affected features and See impact.
      sec(L("If it changes", "Si cambia")) +
      fx(L("Affects", "Afecta a"), affectedHtml(x)) +
      // 5. Connections: the figures line and what is folded from the map.
      sec(L("Connections", "Conexiones")) + connections +
      // 6. What can be asked for.
      sec(L("Actions", "Acciones")) +
      (request ? '<div class="tz-request"><span class="lbl">' + L("Ask the agent", "Pedir al agente") + "</span>" + request + "</div>"
        : '<p class="tz-missing">' + L("Nothing to ask the agent: the graph shows no gap in its file (fidelity at 100 and assigned to a feature), or its file isn't known.", "Nada para pedir al agente: el grafo no muestra faltas en su archivo (fidelidad en 100 y asociado a una funcionalidad), o no se sabe su archivo.") + "</p>") +
      "</div>";
  }
`;

/** Styles of the traceability views (injected with the rest of the map's). */
export const TRACE_CSS =
  "#tz-dg{position:absolute;inset:0;background:var(--bg);z-index:3;overflow:hidden}#tz-dg[hidden]{display:none}" +
  ".tz-svg{width:100%;height:100%;display:block;cursor:grab;touch-action:none;user-select:none}.tz-dg-n:focus{outline:none}.tz-dg-n:focus-visible .tz-dg-box{stroke:#C7D4FF;stroke-width:3}#tz-dg.dragging .tz-svg{cursor:grabbing}" +
  ".tz-dg-bar{position:absolute;top:14px;right:14px;display:flex;gap:8px}.tz-dg-bar .ov{min-width:36px;justify-content:center}" +
  ".tz-dg-levels{flex-wrap:wrap;justify-content:flex-end;max-width:calc(100% - 28px)}.tz-dg-lvl{white-space:nowrap}.tz-dg-lvl.none{border-style:dashed}.tz-dg-lvl small{opacity:.7;font-weight:500;margin-left:3px}.tz-dg-lvl-v{color:var(--soft);font:500 11px var(--sans)}.tz-dg-depth{fill:#7D8699;font:600 10px var(--sans)}" +
  ".tz-dg-levels{position:absolute;top:58px;right:14px;display:flex;align-items:center;gap:6px;padding:6px 8px;border:1px solid #262C3A;border-radius:10px;background:rgba(14,17,24,.86);backdrop-filter:blur(6px)}" +
  ".tz-dg-lvl-t{color:var(--soft);font:600 10.5px var(--sans);text-transform:uppercase;letter-spacing:.06em;margin-right:2px}" +
  ".tz-dg-lvl{min-width:26px;height:24px;padding:0 7px;border:1px solid #2E3546;border-radius:7px;background:none;color:var(--soft);font:600 11.5px var(--sans);cursor:pointer}" +
  ".tz-dg-lvl.on{border-color:var(--primary);color:var(--sel-text);background:rgba(124,140,255,.12)}.tz-dg-lvl:hover{color:#FFFFFF}.tz-dg-lvl.all{color:var(--light)}" +
  ".tz-dg-guide{position:absolute;left:14px;bottom:14px;max-width:calc(100% - 28px);display:flex;gap:14px;flex-wrap:wrap;padding:8px 12px;border:1px solid var(--border);border-radius:10px;background:rgba(14,17,24,.82);font-size:12px;color:var(--mid);pointer-events:none}" +
  ".tz-dg-guide span{display:inline-flex;align-items:center;gap:7px}.tz-dg-guide i{display:inline-block;width:22px;height:0;border-top:2px dashed #7D8699}.tz-dg-guide i.tz-l-gold{border-top:2px solid #F5B94A;box-shadow:0 0 6px #F5B94A}" +
  ".tz-dg-brain{font:700 15px var(--sans);letter-spacing:.02em}.tz-dg-layer{font:600 10px var(--sans);letter-spacing:.08em;fill:#6E788C}" +
  ".tz-dg-type{font:700 9.5px var(--sans);letter-spacing:.07em}.tz-dg-name{font:500 12.5px var(--sans);fill:#E6EAF2}" +
  ".tz-dg-n{cursor:pointer}.tz-dg-n:hover .tz-dg-box{fill:#1A2030}.tz-dg-n.chosen .tz-dg-box{stroke:#FFE08A;stroke-width:2.4}" +
  ".tz-dg-flow{stroke-dasharray:6 6;animation:tz-running 1.1s linear infinite}.tz-dg-flow.focus{stroke:#C7D4FF;opacity:1;stroke-width:1.8;marker-end:url(#tz-fl-light)}" +
  ".tz-dg-hop{stroke-dasharray:10 6;animation:tz-running .9s linear infinite}.tz-dg-hop.focus{stroke-width:3}" +
  "@keyframes tz-running{to{stroke-dashoffset:-24}}@media (prefers-reduced-motion:reduce){.tz-dg-flow,.tz-dg-hop{animation:none}}" +
  ".tz-dg-rot{pointer-events:none}.tz-dg-rot text{font:600 11px var(--sans);fill:#F5D08A}" +
  ".tz-dg-hop.tz-dg-maybe{stroke-dasharray:2 6}.tz-dg-guide i.tz-l-maybe{border-top:2px dotted #F5B94A}.tz-dg-flow.tz-dg-via{stroke-dasharray:2 5}.tz-dg-guide i.tz-l-via{border-top:2px dotted #7D8699}.tz-dg-chip{font:700 10px var(--sans);fill:#9AA4B8}" +
  ".tz-hov .tz-dg-flow:not(.focus),.tz-hov .tz-dg-hop:not(.focus){opacity:.12}.tz-dg-n.off{opacity:.3}.tz-dg-n{transition:opacity .15s}" +
  ".tz-card{display:flex;flex-direction:column;gap:8px;border-width:1px;border-style:solid}.tz-card-head{display:flex;align-items:center;gap:8px}" +
  ".tz-fi-type{font:700 10.5px var(--sans);letter-spacing:.08em;text-transform:uppercase}.tz-close{margin-left:auto;border:0;background:transparent;color:var(--soft);font-size:18px;cursor:pointer;line-height:1}" +
  ".tz-fi-name{margin:0;font:600 15px var(--sans);color:#FFFFFF;word-break:break-word}" +
  ".tz-fi-id{font:400 11px ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--soft);word-break:break-all;margin-top:-4px}.tz-fi-res{margin:0;font-size:12.5px;color:var(--mid)}" +
  ".tz-sec{margin:6px 0 0;padding-top:8px;border-top:1px solid var(--border);font:700 10.5px var(--sans);letter-spacing:.08em;text-transform:uppercase;color:var(--soft)}" +
  ".tz-pl{margin-top:4px}.tz-pl>summary{cursor:pointer;color:var(--mid);font-size:12px}.tz-pl[open]>summary{margin-bottom:4px}" +
  ".tz-links{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:12.5px}.tz-cnx{font-size:12.5px;color:var(--light)}.tz-cnx b{font-weight:600}" +
  ".tz-fx{display:grid;grid-template-columns:96px minmax(0,1fr);gap:8px;font-size:12.5px;align-items:baseline}.tz-fx-et{color:var(--soft);font-size:11.5px}.tz-fx-v{min-width:0;color:var(--light);overflow-wrap:anywhere}" +
  ".tz-fx-v code{font:400 11.5px ui-monospace,SFMono-Regular,Menlo,monospace}.tz-fx-v .chip{margin:0 4px 4px 0;max-width:calc(100% - 4px);overflow-wrap:anywhere}.tz-fx-v button.chip{display:inline-block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;line-height:28px}.tz-goto{cursor:pointer;background:transparent;font:inherit}" +
  ".tz-missing{color:var(--soft);font-style:italic}.tz-ok{color:#5EDBB0}.tz-more{color:var(--soft);font-size:11.5px}" +
  ".tz-ul,.tz-ol{margin:4px 0 0;padding-left:16px}.tz-ul li,.tz-ol li{margin:2px 0}" +
  ".tz-fx-width{grid-template-columns:minmax(0,1fr);gap:4px}" +
  // A long type (an enum, a union) wraps inside its cell: the table never grows wider than the card. Only the headings and the two ticks stay in one line.
  ".tz-table td{overflow-wrap:anywhere;vertical-align:top}.tz-table th,.tz-table td:nth-last-child(-n+2){white-space:nowrap;overflow-wrap:normal}.tz-table th:first-child{width:36%}.tz-table th:nth-last-child(-n+2){width:1%}" +
  ".tz-mini{padding:1px 7px;font-size:10.5px;margin-left:4px}" +
  ".tz-table{border-collapse:collapse;font-size:11.5px;width:100%}.tz-table th{color:var(--soft);font-weight:500;text-align:left}.tz-table td,.tz-table th{padding:2px 6px 2px 0;border-bottom:1px solid var(--border)}" +
  ".tz-table tr.tz-touches td{background:rgba(245,185,74,.10);color:#FFFFFF}.tz-table tr.tz-touches td:first-child{box-shadow:inset 2px 0 0 #F5B94A;padding-left:6px}" +
  ".tz-use{display:inline-block;margin:0 4px 0 0;padding:0 6px;border:1px solid;border-radius:9px;font:600 10px var(--sans);letter-spacing:.04em}.tz-use.writes{color:#F5B94A;border-color:#F5B94A}.tz-use.reads{color:#8FD3FF;border-color:#8FD3FF}" +
  ".tz-qn{display:inline-flex;flex-wrap:wrap;gap:3px;margin-left:4px;vertical-align:middle}.tz-num{display:inline-block;min-width:15px;padding:0 3px;border-radius:7px;background:#232A3A;color:#C9D1E0;font:600 10px/15px var(--sans);text-align:center}.tz-filter .tz-num{margin-right:5px}" +
  ".tz-filters{display:flex;flex-wrap:wrap;gap:4px;margin:0 0 8px}.tz-filter{cursor:pointer;font-size:11px}.tz-filter.on{border-color:#FFE08A;color:#FFE08A}" +
  ".tz-tbl{border:1px solid;border-radius:10px;padding:9px 10px 6px;margin:0 0 10px;background:#121621}" +
  ".tz-tbl-head{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;margin-bottom:6px}.tz-tbl-type{font:700 10px var(--sans);letter-spacing:.08em;text-transform:uppercase}" +
  ".tz-tbl-name{min-width:0;text-align:left;overflow-wrap:anywhere;border:0;background:none;padding:0;color:#FFFFFF;font:600 14px var(--sans);cursor:pointer}button.tz-tbl-name:hover{text-decoration:underline}.tz-tbl-n{margin-left:auto;color:var(--soft);font-size:11.5px}" +
  ".tz-gap-cols{margin-top:6px;color:var(--soft)}.tz-who>div{margin:0 0 4px}.tz-who small{color:var(--soft)}" +
  ".tz-request{display:flex;flex-wrap:wrap;gap:6px;align-items:center}.tz-request .lbl{width:100%}" +
  ".tz-code{margin:10px 0 4px;min-width:0}.tz-code .ch-bx{margin:0}.tz-blank{margin:10px 0 0;padding:8px 10px;border-left:2px solid var(--bad);background:var(--bad-bg);font-size:13px}.tz-blank b{color:var(--bad)}" +
  // Badges (what it calls if it fails) and the endpoint's wrapper strip (dec. 258).
  ".tz-dg-strip{font:600 9.5px var(--sans);pointer-events:none}.tz-dg-pz{cursor:pointer}.tz-dg-pz:hover .tz-dg-pz-bg,.tz-dg-pz.focus .tz-dg-pz-bg{fill:#232A3A;stroke-width:1.8}" +
  ".tz-dg-pz.focus .tz-dg-strip{fill:#FFFFFF}.tz-dg-more{cursor:help}" +
  ".tz-dg-guide b.tz-l-ins{color:#F5B94A;font-weight:600}.tz-dg-guide i.tz-l-strip{width:26px;height:9px;border:1px solid #F2906B;border-radius:5px;box-shadow:8px 0 0 -3px #8FD3FF}" +
  ".tz-role{font-size:10.5px;padding:0 6px}.tz-env li{margin:3px 0}.tz-env .chip{margin:0 4px 2px 0}.tz-env-end{list-style:none;color:var(--soft)}" +
  ".tz-evb{border:0;background:none;padding:0;margin-left:2px;color:var(--soft);font:400 11px ui-monospace,SFMono-Regular,Menlo,monospace;cursor:pointer;text-decoration:underline dotted}.tz-evb:hover{color:var(--light)}";
