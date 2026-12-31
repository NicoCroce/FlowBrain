/**
 * "3D Map" view of the viewer (`#/graph`): the whole graph in 3D, drawn on a `<canvas>` with no libraries.
 * It is drawn like a brain: each node is a neuron (soma, halo and dendrites), each edge a curved axon along which
 * impulses run in the direction of the relation, and a cloud of points marks the cortex with its two hemispheres.
 * Each neuron grows with its use in the code; you choose which types and relations are shown and how they are grouped, and dragging
 * or detaching a node takes its children along. It publishes `window.viewerBrain` (data, `focus`, `showMap`) for the
 * other views. Plain JavaScript inside `String.raw`: no backticks or `${`.
 */
import { CODE_CALLS_JS, FLOW_NETWORK_JS, TRACEABILITY_JS, TRACE_VIEW_JS } from "@flowbrain/core";
import { BRAINS_ORDER_JS } from "./brain-order.js";
import { TRACE_CSS, TRACE_VIEWS_JS } from "./viewer-trace.js";

export const GRAPH3D_JS = BRAINS_ORDER_JS + CODE_CALLS_JS + "\n" + FLOW_NETWORK_JS + "\n" + TRACEABILITY_JS + "\n" + TRACE_VIEW_JS + String.raw`
(function () {
  "use strict";
  var D = JSON.parse(document.getElementById("data").textContent);
  var M = D.map3d;
  var byId = {};
  D.nodes.forEach(function (n) { byId[n.id] = n; });
  var css = getComputedStyle(document.documentElement);
  var color = function (v) { return css.getPropertyValue("--" + v).trim() || "#888888"; };
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  // Language: English first; without brainI18n (tests) it stays in English.
  var L = function (en, es) { return window.brainI18n && window.brainI18n.lang === "es" ? es : en; };
  var num = function (n) { return Number(n).toLocaleString(window.brainI18n && window.brainI18n.lang === "es" ? "es" : "en"); };
  var pl = function (n, one, several) { return n === 1 ? one : several; };

  // [type, plural, singular] in the current language; each language's texts live in TYPES_TXT and relabel() applies them.
  var TYPES_TXT = {
    feat: ["Features", "Feature", "Funcionalidades", "Funcionalidad"], screen: ["Screens", "Screen", "Pantallas", "Pantalla"],
    component: ["Components", "Component", "Componentes", "Componente"], endpoint: ["Endpoints", "Endpoint", "Endpoints", "Endpoint"],
    table: ["Tables", "Table", "Tablas", "Tabla"], svc: ["Services", "Service", "Servicios", "Servicio"],
    repo: ["Repositories", "Repository", "Repositorios", "Repositorio"], lib: ["Libraries", "Library", "Librerías", "Librería"],
    ext: ["External", "External", "Externos", "Externo"], queue: ["Queues", "Queue", "Colas", "Cola"], db: ["Databases", "Database", "Bases de datos", "Base de datos"],
    team: ["Teams", "Team", "Equipos", "Equipo"], decision: ["Decisions", "Decision", "Decisiones", "Decisión"], test: ["Tests", "Test", "Tests", "Test"],
    file: ["Files", "File", "Archivos", "Archivo"],
  };
  var TYPES = ["feat", "screen", "component", "endpoint", "table", "svc", "repo", "lib", "ext", "queue", "db", "team", "decision", "test", "file"].map(function (t) { return [t, "", ""]; });
  var TYPE = {};
  TYPES.forEach(function (t) { TYPE[t[0]] = { label: "", one: "" }; });
  // A node type the viewer does not know (brought by an extractor or a newer version) is also drawn, with its name.
  D.nodes.forEach(function (n) {
    if (TYPE[n.t] || n.t === "contract") return;
    var nameShort = n.t.charAt(0).toUpperCase() + n.t.slice(1).replace(/_/g, " ");
    TYPES_TXT[n.t] = [nameShort, nameShort, nameShort, nameShort];
    TYPE[n.t] = { label: nameShort, one: nameShort };
    TYPES.push([n.t, nameShort, nameShort]);
  });
  /** Sets the type names in the current language (on load and when the language changes). */
  function relabel() {
    TYPES.forEach(function (t) {
      var x = TYPES_TXT[t[0]];
      t[1] = L(x[0], x[2]); t[2] = L(x[1], x[3]);
      TYPE[t[0]].label = t[1]; TYPE[t[0]].one = t[2];
    });
    TYPE.answer.label = L("Answers", "Respuestas"); TYPE.answer.one = L("Answer to the front end", "Respuesta al front");
  }
  // Not a type of the graph (it has no point of its own nor a filter): a piece of the chain only.
  TYPE.answer = { label: "", one: "" };
  relabel();
  // Name of a relation in the current language; in Spanish, the verb as is (without the first underscore).
  // The verb ids are English: each language has its own text (an unknown verb shows its id, in both).
  var VERB_EN = { walk: "flow", test: "tests" };
  var VERB_ES = { implements: "implementa", navigates_to: "navega a", uses: "usa", calls: "llama a", reads_from: "lee de", writes_to: "escribe en",
    publishes_to: "publica en", consumes_from: "consume de", depends_on: "depende de", contains: "contiene", lives_in: "vive en", walk: "recorrido",
    test: "prueba", belongs_to: "pertenece a", decided_by: "decidido por", handled_by: "se atiende con", wraps: "envuelve", has_code: "tiene el código de",
    exposes: "expone", feeds: "alimenta a" };
  var verbTxt = function (v) { var id = v.replace(/_/g, " "); return L(VERB_EN[v] || id, VERB_ES[v] || id); };
  var ORDER_VERBS =["implements", "navigates_to", "uses", "calls", "reads_from", "writes_to", "publishes_to", "consumes_from", "depends_on", "contains", "lives_in", "walk", "test", "belongs_to", "decided_by"];
  var colors = {};
  /** Color of a type: the theme variable; if the theme does not have it (a new type), a stable one derived from its name. */
  var PALETTE_EXTRA = ["#E0A458", "#7FB7BE", "#D3826F", "#A3C46C", "#B48EAD", "#88C0D0", "#EBCB8B", "#C97B84"];
  var col = function (t) {
    if (colors[t]) return colors[t];
    var v = css.getPropertyValue("--" + t).trim();
    if (!v) { var h = 0; for (var i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) >>> 0; v = PALETTE_EXTRA[h % PALETTE_EXTRA.length]; }
    return (colors[t] = v);
  };

  // ---------- Modelo ----------
  // Several brains: each is drawn as a separate brain, side by side. With only one, everything stays at the origin.
  var BRAINS = D.brains || [], MULTI = BRAINS.length > 1, SEP = 1500;
  /** One color per brain (up to 8): the one for the name over its cortex and for the mark on each connection that crosses. */
  var COLOR_C = ["#8FA6FF", "#F5B94A", "#5EDBB0", "#F28BB3", "#B79CFF", "#6FD3F7", "#F2906B", "#C8D96B"];
  function colorC(i) { return COLOR_C[i % COLOR_C.length]; }
  function pointC(i) { return '<span class="pc" style="background:' + colorC(i) + '"></span>'; }
  var NC = MULTI ? BRAINS.length : 1, RP = NC > 2 ? SEP / (2 * Math.sin(Math.PI / NC)) : 0;
  var OX = [0], OY = [0], OZ = [0], OX0 = [0], OZ0 = [0], boxName = [];
  function moveBrain(c, dx, dy, dz) {
    OX[c] += dx; OY[c] += dy; OZ[c] += dz;
    N.forEach(function (n) { if (n.c === c) { n.x += dx; n.y += dy; n.z += dz; } });
  }
  function nameIn(x, y) {
    for (var c = 0; c < boxName.length; c++) { var k = boxName[c]; if (k && x >= k.x && x <= k.x + k.w && y >= k.y && y <= k.y + k.h) return c; }
    return -1;
  }
  var N = [], by = {};
  D.nodes.forEach(function (n) {
    if (!TYPE[n.t]) return;
    var x = { id: n.id, type: n.t, name: n.n, use: M.use[n.id] || 0, c: MULTI ? (n.c || 0) : 0, deg: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, pin: false, adj: [], kids: [], parent: null, placed: false, fire: 0, phase: 0 };
    N.push(x); by[n.id] = x;
  });
  var E = [];
  M.edges.forEach(function (a) {
    var s = by[a[0]], h = by[a[1]];
    if (!s || !h || s === h) return;
    var e = { to: s, b: h, verb: a[2], ev: a[3], maybe: !!a[4], c: ((E.length % 7) - 3) * 0.035 };
    E.push(e); s.adj.push({ n: h, e: e }); h.adj.push({ n: s, e: e });
  });
  N.forEach(function (n) { var seen = {}; n.adj.forEach(function (x) { seen[x.n.id] = true; }); n.deg = Object.keys(seen).length; });

  // Two brains go side by side; three or more, on the vertices of a regular polygon (triangle, square, pentagon)
  // with side SEP, lying down: all at the same height, on the horizontal plane, with the first at the back.
  // Which brain goes on which vertex is chosen so the lines between brains do not cross (see orderNoCrossings).
  var SLOT = orderNoCrossings(NC, E.filter(function (e) { return e.to.c !== e.b.c; }).map(function (e) { return [e.to.c, e.b.c]; }));
  OX = SLOT.map(function (s) { return NC > 2 ? RP * Math.sin(2 * Math.PI * s / NC) : (s - (NC - 1) / 2) * SEP; });
  // Each brain's center starts at its vertex; dragging its name takes it anywhere.
  OZ0 = SLOT.map(function (s) { return NC > 2 ? RP * Math.cos(2 * Math.PI * s / NC) : 0; });
  OX0 = OX.slice(); OY = OX.map(function () { return 0; }); OZ = OZ0.slice();

  var VERBS = ORDER_VERBS.filter(function (v) { return E.some(function (e) { return e.verb === v; }); });
  var counts = {};
  N.forEach(function (n) { counts[n.type] = (counts[n.type] || 0) + 1; });
  var TYPES_PRESENT = TYPES.filter(function (t) { return counts[t[0]]; });

  function random(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  var rnd = random(7);
  N.forEach(function (n) {
    var u = rnd() * Math.PI * 2, v = Math.acos(2 * rnd() - 1), R = 160 + rnd() * 280;
    n.x = OX[n.c] + R * Math.sin(v) * Math.cos(u); n.y = OY[n.c] + R * Math.sin(v) * Math.sin(u) * 0.8; n.z = OZ[n.c] + R * Math.cos(v);
    n.phase = rnd() * Math.PI * 2;
  });
  // Each line between brains blinks at its own rhythm: its own phase, speed and maximum brightness. The brightness is skewed
  // downward (many are barely visible and few light up fully), so hundreds of lines do not add up into a white blob.
  E.forEach(function (e) {
    if (e.to.c === e.b.c) return;
    var b = rnd();
    e.f = rnd() * Math.PI * 2; e.w = 0.008 + rnd() * 0.022; e.v = 0.12 + 0.88 * b * b;
  });
  var STILL = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches), nCrossingVis = 0;

  var hiddenInitial = {};
  TYPES.forEach(function (t) { if (D.initialTypes.indexOf(t[0]) < 0) hiddenInitial[t[0]] = true; });
  // A brain with none of the initial types (a library, only tables) opens with what it has, not empty.
  if (TYPES_PRESENT.every(function (t) { return hiddenInitial[t[0]]; })) TYPES_PRESENT.forEach(function (t) { if (t[0] !== "file" && t[0] !== "test") hiddenInitial[t[0]] = false; });
  var S = { hiddenTypes: hiddenInitial, hiddenVerbs: {}, sizeMode: "usage", scale: 0.6, group: "feat", labels: "none", selId: null, query: "",
    dragChildren: true, rotating: true, isolate: false, hiddenIds: {}, shownIds: {}, hiddenBrains: {}, allItem: {}, tabC: null, intensity: 0.4, lines: 0.6,
    pulses: !(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) };
  // A line to another brain leaves from the file where the call is written. Those files stay on even with their type
  // switched off, or the lines between brains would have nowhere to leave from; "Turn all off" switches them off too.
  var CROSS_FILE = {}, NO_FILE = {};
  E.forEach(function (e) { if (e.to.c !== e.b.c && e.verb === "calls" && e.to.type === "file") CROSS_FILE[e.to.id] = true; });
  (M.noFile || []).forEach(function (id) { NO_FILE[id] = true; });
  function showCrossFiles() { Object.keys(CROSS_FILE).forEach(function (id) { if (S.hiddenTypes[by[id].type]) S.shownIds[id] = true; }); }
  showCrossFiles();

  function setParents(mode) {
    var P = mode === "none" ? {} : M.parents[mode] || {};
    N.forEach(function (n) { n.kids = []; n.parent = null; });
    N.forEach(function (n) {
      var p = by[P[n.id]];
      // No cycles: a parent is never a descendant of its child.
      for (var c = p; c; c = c.parent) if (c === n) { p = null; break; }
      if (p) { n.parent = p; p.kids.push(n); }
    });
  }
  function desc(n) { var out = [], st = n.kids.slice(); while (st.length) { var c = st.pop(); out.push(c); for (var i = 0; i < c.kids.length; i++) st.push(c.kids[i]); } return out; }
  // A node of a switched-off type is still shown if it was switched on by hand from the pop-up of a related node.
  function base(n) { return (TZ && TZ.ns.has(n)) || ((!S.hiddenTypes[n.type] || S.shownIds[n.id]) && !S.hiddenIds[n.id] && !S.hiddenBrains[n.c]); }
  /** Related nodes of a node that are off because of their type (they can be switched on) and the ones switched on by hand (they can be switched off again), by type. */
  function relatedOf(n) {
    var off = {}, lit = {};
    n.adj.forEach(function (a) {
      var x = a.n;
      if (S.hiddenIds[x.id] || S.hiddenBrains[x.c] || !S.hiddenTypes[x.type]) return;
      var d = S.shownIds[x.id] ? lit : off;
      (d[x.type] = d[x.type] || []).indexOf(x) < 0 && d[x.type].push(x);
    });
    var out = [];
    TYPES.forEach(function (t) {
      if (off[t[0]]) out.push({ type: t[0], nodes: off[t[0]], prender: true, text: L("Show ", "Mostrar ") + off[t[0]].length + " " + (off[t[0]].length === 1 ? t[2] : t[1]).toLowerCase() });
      if (lit[t[0]]) out.push({ type: t[0], nodes: lit[t[0]], prender: false, text: L("Hide ", "Ocultar ") + lit[t[0]].length + " " + (lit[t[0]].length === 1 ? t[2] : t[1]).toLowerCase() });
    });
    return out;
  }
  // Full traceability of a node (see enterTrace): while it is set, the chain rules over filters and highlighting.
  var TZ = null;
  // The pop-up of the node under the cursor: its box and the actions that can be pressed.
  var pop = null;
  function inPop(x, y, margin) { return !!pop && x >= pop.x - margin && x <= pop.x + pop.w + margin && y >= pop.y - margin && y <= pop.y + pop.h + margin; }
  function actionIn(x, y) {
    if (!pop) return null;
    for (var i = 0; i < pop.actions.length; i++) { var a = pop.actions[i]; if (x >= a.x && x <= a.x + a.w && y >= a.y && y <= a.y + a.h) return a; }
    return null;
  }
  // A relation between two brains: what travels from one to the other.
  function crosses(e) { return e.to.c !== e.b.c; }
  // Jumps to another brain no declared connection confirms: drawn dotted and named "probable" (dec. 382).
  var MAYBE = {}, WRITES = {};
  (D.unconfirmed || []).forEach(function (k) { MAYBE[k] = true; });
  (D.fileCalls || []).forEach(function (x) { WRITES[x.from.file + "\u0000" + x.endpoint] = true; });
  /** Whether a jump of the chain is only probable: by the file that writes the call or, if it leaves from another piece, by its brain. */
  function maybeJump(a) {
    if (!a.crosses || !by[a.to]) return false;
    var p = in3(a.from), k = "\u0000" + a.to;
    if (!p) return false;
    return WRITES[p.id + k] ? !!MAYBE[p.id + k] : !!(BRAINS[p.c] && MAYBE[BRAINS[p.c].name + k]);
  }
  // Brightness of a line between brains in this frame: almost off and, now and then, it lights up (sin(…)^4 keeps the peak
  // short). With many visible lines each one shines less. With reduced motion, still and dim. What
  // is seen traveling are the impulses; the line only hints at the path.
  function glowCrossing(e) {
    var dens = Math.min(1, Math.sqrt(40 / Math.max(1, nCrossingVis)));
    // Panel opacity: 40 % is the base brightness; 100 %, two and a half times; 0 %, only the impulses.
    var k = S.lines / 0.4;
    if (STILL) return Math.min(0.9, (0.03 + 0.12 * e.v * dens) * k);
    var s = Math.max(0, Math.sin(T * e.w + e.f)), peak = s * s * s * s;
    return Math.min(0.9, (0.02 + 0.5 * e.v * peak * dens) * k);
  }
  var isoSet = null;
  /**
   * End-to-end walk of what was chosen: from a feature, its screens and endpoints; from a screen,
   * the endpoints it calls (even if they are in another brain); from an endpoint, what it calls and the tables it reads or
   * writes. Only the direction of the flow is followed and only through screens and endpoints: a service or a table
   * closes the path, because following from there would reach half the system.
   */
  var FLOW = { calls: 1, reads_from: 1, writes_to: 1, publishes_to: 1, consumes_from: 1 };
  var pathN = null, pathE = null, pathL = [];
  function computePath(id) {
    var n = by[id];
    pathN = pathE = null; pathL = [];
    if (!n || (n.type !== "feat" && n.type !== "screen" && n.type !== "endpoint")) return;
    var passes = function (x) { return x.type === "screen" || x.type === "endpoint"; };
    var ns = new Set([n]), es = new Set(), queue = [n];
    if (n.type === "feat") n.adj.forEach(function (a) {
      if (a.e.verb !== "implements" || a.e.b !== n || !passes(a.n)) return;
      es.add(a.e);
      if (!ns.has(a.n)) { ns.add(a.n); queue.push(a.n); }
    });
    while (queue.length) {
      var x = queue.shift();
      x.adj.forEach(function (a) {
        if (a.e.to !== x || !FLOW[a.e.verb]) return;
        es.add(a.e);
        if (!ns.has(a.n)) { ns.add(a.n); if (passes(a.n)) queue.push(a.n); }
      });
    }
    if (es.size) { pathN = ns; pathE = es; pathL = Array.from(es); }
  }
  function visible(n) { return base(n) && (!S.isolate || !isoSet || isoSet.has(n)); }
  function computeIso(id) {
    var n = by[id || S.selId];
    if (!n) { isoSet = null; return; }
    var s = new Set([n]);
    desc(n).forEach(function (c) { s.add(c); });
    n.adj.forEach(function (a) { s.add(a.n); });
    if (pathN && by[S.selId] === n) pathN.forEach(function (x) { s.add(x); });
    isoSet = s;
  }
  // A node switched on for the first time appears next to its parent, not at a random place.
  function locate(n) {
    if (n.placed) return;
    n.placed = true;
    if (n.parent && !n.parent.placed && base(n.parent)) locate(n.parent);
    if (n.parent && n.parent.placed) { var sp = 70 + 9 * Math.sqrt(n.parent.kids.length); n.x = n.parent.x + (rnd() - 0.5) * sp; n.y = n.parent.y + (rnd() - 0.5) * sp; n.z = n.parent.z + (rnd() - 0.5) * sp; }
  }
  var active = [];
  function updateActive() {
    active = N.filter(base);
    active.forEach(locate);
    buildSprings();
  }

  // ---------- Fuerzas ----------
  var alpha = 0;
  // Springs between active nodes: visible edges and parent-child. Each one's force is split by the number of
  // springs at its ends (like d3-force): a repo with thousands of files does not get thousands of summed pulls, which
  // with many nodes made the simulation diverge and sent every point out of view.
  var springs = [];
  function buildSprings() {
    var count = new Map(), L = [];
    var sum = function (n) { count.set(n, (count.get(n) || 0) + 1); };
    // A relation between brains does not pull: otherwise the brains would end up on top of each other.
    E.forEach(function (e) { if (base(e.to) && base(e.b) && !crosses(e) && !S.hiddenVerbs[e.verb]) { L.push({ to: e.to, b: e.b, len: 170, k: 0.03 }); sum(e.to); sum(e.b); } });
    active.forEach(function (n) { if (n.parent && base(n.parent)) { L.push({ to: n, b: n.parent, len: n.type === "file" ? 45 : 75, k: 0.25 }); sum(n); sum(n.parent); } });
    L.forEach(function (r) { var ca = count.get(r.to), cb = count.get(r.b); r.k = r.k / Math.min(ca, cb); r.bias = ca / (ca + cb); });
    springs = L;
  }
  var VMAX = 40, CRACK = 26;
  function simStep(a) {
    var A = active, i, j, n, m, dx, dy, dz, d2, d, f;
    if (A.length <= 900) {
      for (i = 0; i < A.length; i++) {
        n = A[i];
        for (j = i + 1; j < A.length; j++) {
          m = A[j]; dx = n.x - m.x; dy = n.y - m.y; dz = n.z - m.z; d2 = dx * dx + dy * dy + dz * dz;
          if (d2 > 640000) continue;
          if (d2 < 100) d2 = 100;
          f = 5200 / d2; d = Math.sqrt(d2); dx /= d; dy /= d; dz /= d;
          n.vx += dx * f; n.vy += dy * f; n.vz += dz * f; m.vx -= dx * f; m.vy -= dy * f; m.vz -= dz * f;
        }
      }
    } else {
      // Many nodes (files switched on): repulsion only between neighbors of a grid.
      var C = 110, g = new Map(), key = function (x, y, z) { return ((x + 4096) * 8192 + (y + 4096)) * 8192 + (z + 4096); };
      for (i = 0; i < A.length; i++) { n = A[i]; n.gx = Math.floor(n.x / C); n.gy = Math.floor(n.y / C); n.gz = Math.floor(n.z / C); var k = key(n.gx, n.gy, n.gz), l = g.get(k); if (l) l.push(n); else g.set(k, [n]); }
      for (i = 0; i < A.length; i++) {
        n = A[i];
        for (var ax = -1; ax <= 1; ax++) for (var ay = -1; ay <= 1; ay++) for (var az = -1; az <= 1; az++) {
          var L = g.get(key(n.gx + ax, n.gy + ay, n.gz + az));
          if (!L) continue;
          for (j = 0; j < L.length; j++) {
            m = L[j]; if (m === n) continue;
            dx = n.x - m.x; dy = n.y - m.y; dz = n.z - m.z; d2 = dx * dx + dy * dy + dz * dz;
            if (d2 > C * C) continue;
            if (d2 < 100) d2 = 100;
            f = 2600 / d2; d = Math.sqrt(d2);
            n.vx += dx / d * f; n.vy += dy / d * f; n.vz += dz / d * f;
          }
        }
      }
    }
    // Brain shape: longer front to back than tall, and a fissure that separates the two hemispheres.
    for (i = 0; i < A.length; i++) {
      n = A[i]; var rx = n.x - OX[n.c]; n.vx -= rx * 0.004; n.vy -= (n.y - OY[n.c]) * 0.0056; n.vz -= (n.z - OZ[n.c]) * 0.0031;
      if (rx > -CRACK && rx < CRACK) n.vx += (rx >= 0 ? 1 : -1) * (CRACK - Math.abs(rx)) * 0.03;
    }
    for (i = 0; i < springs.length; i++) {
      var r = springs[i], p = r.to, q = r.b, ex = q.x - p.x, ey = q.y - p.y, ez = q.z - p.z, dd = Math.sqrt(ex * ex + ey * ey + ez * ez) + 0.01, ff = (dd - r.len) * r.k / dd;
      var fq = ff * r.bias, fp = ff * (1 - r.bias);
      p.vx += ex * fp; p.vy += ey * fp; p.vz += ez * fp; q.vx -= ex * fq; q.vy -= ey * fq; q.vz -= ez * fq;
    }
    for (i = 0; i < A.length; i++) {
      n = A[i];
      if (n.pin) { n.vx = n.vy = n.vz = 0; continue; }
      var v = Math.sqrt(n.vx * n.vx + n.vy * n.vy + n.vz * n.vz);
      if (v > VMAX) { n.vx *= VMAX / v; n.vy *= VMAX / v; n.vz *= VMAX / v; }
      n.x += n.vx * a; n.y += n.vy * a; n.z += n.vz * a; n.vx *= 0.55; n.vy *= 0.55; n.vz *= 0.55;
    }
  }
  function simulate(iters) { var a = 1; for (var i = 0; i < iters; i++) { simStep(a); a *= 0.988; } }
  function rearrange(a) { alpha = Math.max(alpha, a); }

  setParents("feat");
  updateActive();
  simulate(active.length > 900 ? 60 : 300);

  // ---------- Camera and drawing ----------
  var cam = { yaw: 0.6, pitch: 0.32, dist: 1050, tx: 0, ty: 0, tz: 0, goal: null };
  var anims = [], proj = [], hover = null, overName = -1, ptr = null, mouse = null, W = 0, H = 0, F = 1;
  var canvas = document.getElementById("m3-canvas");
  // The more nodes of a type there are, the smaller they are drawn: three features look big; a thousand endpoints, thin.
  var FACTOR_TYPE = {};
  (function () {
    var count = {};
    N.forEach(function (n) { count[n.type] = (count[n.type] || 0) + 1; });
    Object.keys(count).forEach(function (t) { FACTOR_TYPE[t] = Math.max(0.5, Math.min(1.45, 1.45 - 0.3 * Math.log(count[t]) / Math.LN10)); });
    // The hierarchy rules over the count: feature ≥ screen ≥ endpoint > table > file. A table never
    // ends up bigger than the endpoint that uses it just because there are fewer tables.
    var cap = function (t, de, k) { if (FACTOR_TYPE[t] !== undefined && FACTOR_TYPE[de] !== undefined) FACTOR_TYPE[t] = Math.min(FACTOR_TYPE[t], FACTOR_TYPE[de] * k); };
    cap("screen", "feat", 1); cap("endpoint", "screen", 1); cap("table", "endpoint", 0.8); cap("file", "table", 0.8);
  })();
  // How much usage enlarges each type: many endpoints touch a table, and that does not make it more important than they are.
  var WEIGHT_USE = { table: 1.2, file: 1.2 };
  function radio(n) {
    var k = WEIGHT_USE[n.type] || 3.4;
    var b = S.sizeMode === "usage" ? 3 + k * Math.log(1 + n.use) : S.sizeMode === "deg" ? 3 + k * Math.log(1 + n.deg) : 7;
    return b * S.scale * (FACTOR_TYPE[n.type] || 1);
  }
  function base3() { var c = cam, cy = Math.cos(c.yaw), sy = Math.sin(c.yaw), cp = Math.cos(c.pitch), sp = Math.sin(c.pitch); return { right: [cy, 0, -sy], up: [-sy * sp, cp, -cy * sp] }; }
  function project(x, y, z) {
    var c = cam; x -= c.tx; y -= c.ty; z -= c.tz;
    var cy = Math.cos(c.yaw), sy = Math.sin(c.yaw), cp = Math.cos(c.pitch), sp = Math.sin(c.pitch);
    var x1 = cy * x + sy * z, z1 = -sy * x + cy * z, y2 = cp * y + sp * z1, z2 = -sp * y + cp * z1 + c.dist;
    if (z2 < 30) return null;
    return { sx: W / 2 + F * x1 / z2, sy: H / 2 - F * y2 / z2, s: F / z2, z: z2 };
  }
  function mix(a, b, t) {
    var p = function (h, i) { return parseInt(h.slice(i, i + 2), 16); };
    return "rgb(" + Math.round(p(a, 1) + (p(b, 1) - p(a, 1)) * t) + "," + Math.round(p(a, 3) + (p(b, 3) - p(a, 3)) * t) + "," + Math.round(p(a, 5) + (p(b, 5) - p(a, 5)) * t) + ")";
  }
  function rgba(h, a) { return "rgba(" + parseInt(h.slice(1, 3), 16) + "," + parseInt(h.slice(3, 5), 16) + "," + parseInt(h.slice(5, 7), 16) + "," + a + ")"; }
  // Images prerendered by color: drawing thousands of neurons per frame is copying scaled images.
  var sprites = {};
  function canvasItem(side) { var cv = document.createElement("canvas"); cv.width = cv.height = side; return cv; }
  function branch(x, px, py, ang, long, width, c, r, level) {
    var steps = 6, stepData = long / steps;
    for (var i = 1; i <= steps; i++) {
      ang += (r() - 0.5) * 0.7;
      var nx = px + Math.cos(ang) * stepData, ny = py + Math.sin(ang) * stepData, k = i / steps;
      x.strokeStyle = rgba(c, 0.6 * (1 - k * 0.85)); x.lineWidth = Math.max(0.6, width * (1 - k * 0.75));
      x.beginPath(); x.moveTo(px, py); x.lineTo(nx, ny); x.stroke();
      px = nx; py = ny;
      if (level < 2 && (i === 2 || i === 4)) branch(x, px, py, ang + (r() < 0.5 ? -0.75 : 0.75), long * (1 - k) * 0.9, width * 0.6, c, r, level + 1);
    }
  }
  // Halo and dendrites: the soma takes up a quarter of the image radius.
  function neuron(c) {
    var k = "n" + c;
    if (sprites[k]) return sprites[k];
    var R = 96, cv = canvasItem(R * 2), x = cv.getContext("2d"), g = x.createRadialGradient(R, R, 0, R, R, R);
    g.addColorStop(0, rgba(c, 0.5)); g.addColorStop(0.25, rgba(c, 0.16)); g.addColorStop(0.55, rgba(c, 0.035)); g.addColorStop(1, rgba(c, 0));
    x.fillStyle = g; x.fillRect(0, 0, R * 2, R * 2);
    var r = random(11); x.lineCap = "round";
    for (var b = 0; b < 7; b++) { var ang = b / 7 * Math.PI * 2 + (r() - 0.5) * 0.5; branch(x, R + Math.cos(ang) * R * 0.2, R + Math.sin(ang) * R * 0.2, ang, R * (0.42 + r() * 0.3), 3.4, c, r, 1); }
    return (sprites[k] = cv);
  }
  function soma(c) {
    var k = "s" + c;
    if (sprites[k]) return sprites[k];
    var R = 32, cv = canvasItem(R * 2), x = cv.getContext("2d"), g = x.createRadialGradient(R * 0.8, R * 0.75, R * 0.05, R, R, R);
    g.addColorStop(0, "#FFFFFF"); g.addColorStop(0.3, mix(c, "#FFFFFF", 0.5)); g.addColorStop(0.72, c); g.addColorStop(1, mix(c, "#05070B", 0.4));
    x.fillStyle = g; x.beginPath(); x.arc(R, R, R, 0, Math.PI * 2); x.fill();
    return (sprites[k] = cv);
  }
  /** Star of an impulse: white core, halo of the color and four thin points (two long and two short on the diagonal). */
  function star(c) {
    var k = "e" + c;
    if (sprites[k]) return sprites[k];
    var R = 32, cv = canvasItem(R * 2), x = cv.getContext("2d"), g = x.createRadialGradient(R, R, 0, R, R, R * 0.45);
    g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.35, rgba(c, 0.8)); g.addColorStop(1, rgba(c, 0));
    x.fillStyle = g; x.fillRect(0, 0, R * 2, R * 2);
    x.globalCompositeOperation = "lighter";
    var tip = function (ang, long, width) {
      x.save(); x.translate(R, R); x.rotate(ang);
      var gp = x.createLinearGradient(0, 0, long, 0);
      gp.addColorStop(0, "rgba(255,255,255,0.95)"); gp.addColorStop(0.4, rgba(c, 0.55)); gp.addColorStop(1, rgba(c, 0));
      x.fillStyle = gp; x.beginPath(); x.moveTo(0, -width); x.lineTo(long, 0); x.lineTo(0, width); x.closePath(); x.fill();
      x.restore();
    };
    for (var q = 0; q < 4; q++) { tip(q * Math.PI / 2, R, 2.2); tip(Math.PI / 4 + q * Math.PI / 2, R * 0.5, 1.4); }
    return (sprites[k] = cv);
  }
  // Cortex: points on a deformed sphere (flat base, fissure between hemispheres, grooves).
  var SHELL = [];
  (function () {
    var K = 1500, gold = Math.PI * (3 - Math.sqrt(5));
    for (var i = 0; i < K; i++) {
      var dy = 1 - 2 * (i + 0.5) / K, rr = Math.sqrt(1 - dy * dy), t = i * gold, dx = Math.cos(t) * rr, dz = Math.sin(t) * rr;
      var w = (1 + 0.05 * Math.sin(dx * 13 + dz * 7) * Math.sin(dy * 11 + dz * 5)) * (1 - 0.2 * Math.exp(-(dx / 0.13) * (dx / 0.13)) * (dy > -0.2 ? 1 : 0.3));
      SHELL.push([dx * 0.95 * (1 - 0.1 * dz) * w, dy * (dy < 0 ? 0.6 : 0.82) * w, dz * 1.2 * w]);
    }
  })();
  var BR = 0, BRS = OX.map(function () { return 0; }), T = 0;
  function radioBrain(c) {
    var r = 0, k = 0;
    for (var i = 0; i < active.length; i++) { var n = active[i]; if (n.pin || n.c !== c) continue; var rx = n.x - OX[c], ry = n.y - OY[c], rz = n.z - OZ[c]; r += Math.sqrt(rx * rx + ry * ry + rz * rz); k++; }
    return k ? Math.max(260, 1.5 * r / k) : 260;
  }
  // Radius of each cortex; BR is the width of the whole set, to move the camera back just enough.
  function measureBrains(suave) {
    for (var c = 0; c < OX.length; c++) { var r = radioBrain(c); BRS[c] = BRS[c] && suave ? BRS[c] + (r - BRS[c]) * 0.25 : r; }
    var mx = 0, my = 0, mz = 0;
    for (c = 0; c < OX.length; c++) { mx += OX[c] / OX.length; my += OY[c] / OX.length; mz += OZ[c] / OX.length; }
    BR = 0;
    for (c = 0; c < OX.length; c++) BR = Math.max(BR, BRS[c] + Math.sqrt((OX[c] - mx) * (OX[c] - mx) + (OY[c] - my) * (OY[c] - my) + (OZ[c] - mz) * (OZ[c] - mz)));
  }
  // Impulses: travel along an edge from origin to destination; on arrival they light up the neuron and can continue along its outputs.
  var pulses = [];
  function launch(e, gen) { pulses.push({ e: e, t: 0, v: 0.011 + Math.random() * 0.014, gen: gen, giro: Math.random() * Math.PI, tw: Math.random() * Math.PI * 2 }); }
  function curve(pa, pb, c, t) {
    var cx = (pa.sx + pb.sx) / 2 - (pb.sy - pa.sy) * c, cy = (pa.sy + pb.sy) / 2 + (pb.sx - pa.sx) * c, u = 1 - t;
    return [u * u * pa.sx + 2 * u * t * cx + t * t * pb.sx, u * u * pa.sy + 2 * u * t * cy + t * t * pb.sy];
  }
  function pick(x, y) {
    var best = null, bz = 1e9;
    for (var i = 0; i < proj.length; i++) { var p = proj[i], dx = p.sx - x, dy = p.sy - y, r = Math.max(p.r, 4) + 4; if (dx * dx + dy * dy < r * r && p.z < bz) { bz = p.z; best = p.n; } }
    return best;
  }
  function center(list) {
    var cx = 0, cy = 0, cz = 0, k = 0, r = 0;
    list.forEach(function (n) { cx += n.x; cy += n.y; cz += n.z; k++; });
    k = k || 1; cx /= k; cy /= k; cz /= k;
    // Mean radius: a group separated far away does not push the camera away from everything else.
    list.forEach(function (n) { r += Math.sqrt((n.x - cx) * (n.x - cx) + (n.y - cy) * (n.y - cy) + (n.z - cz) * (n.z - cz)); });
    return { x: cx, y: cy, z: cz, r: r / k };
  }
  function focus(n) { cam.goal = { x: n.x, y: n.y, z: n.z, dist: Math.max(360, Math.min(cam.dist, 700)) }; }
  // In Home the brains fill their place: there are no panels nor names to leave room for.
  function recenter() { var c = center(N.filter(visible)); cam.goal = { x: c.x, y: c.y, z: c.z, dist: Math.max(600, Math.min(4000, Math.max(c.r * 4.2, BR * 2.9))) * (HERO ? 0.72 : 1) }; }
  function split(n) {
    var grp = [n].concat(desc(n)), set = new Set(grp), c = center(grp), g = center(active.filter(function (m) { return !set.has(m); }));
    var dx = c.x - g.x, dy = c.y - g.y, dz = c.z - g.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d < 1) { dx = 1; dy = 0.2; dz = 0; d = Math.sqrt(1.04); }
    var Dd = 200 + Math.sqrt(grp.filter(base).length) * 30;
    anims.push({ grp: grp, dx: dx / d * Dd, dy: dy / d * Dd, dz: dz / d * Dd, t: 0, T: 42 });
    grp.forEach(function (m) { m.pin = true; });
  }
  function splitGroups() {
    var roots = N.filter(function (n) { return !n.parent && n.kids.length > 0 && visible(n); }), c = center(roots);
    roots.forEach(function (r) {
      var grp = [r].concat(desc(r)), dx = r.x - c.x, dy = r.y - c.y, dz = r.z - c.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      anims.push({ grp: grp, dx: dx / d * 220, dy: dy / d * 220, dz: dz / d * 220, t: 0, T: 48 });
      grp.forEach(function (m) { m.pin = true; });
    });
  }
  function dropAll() { N.forEach(function (n) { n.pin = false; }); rearrange(1); }

  // ---------- Trazabilidad completa ----------
  // The end-to-end chain that passes through a node, computed by core (flowNetwork + traceability) with the cards,
  // the traces between brains and the drift the page already carries. It is drawn on the same map: everything else is dimmed, the
  // chain is seen with arrows and impulses in the direction of the flow and the jumps between brains go in gold with the name
  // of the brain they arrive at. The steps (methods, hooks) are not map nodes: they are seen in their file.
  var NET = null, CAP_TZ = Infinity, MODE_TZ = "diagram", CAP_LABEL = 36;
  var NO_TZ = { repo: 1, db: 1, team: 1, decision: 1, lib: 1 };
  function networkFlow() {
    if (NET) return NET;
    var hs = [];
    (D.drift || []).forEach(function (x, i) {
      if (!x) return;
      var p = MULTI ? BRAINS[x.c === undefined ? i : x.c].name + "/" : "";
      (x.noEndpoint || []).forEach(function (h) { hs.push({ pref: p, ev: h.ev, text: h.l }); });
      (x.ambiguous || []).concat(x.disputed || []).forEach(function (h) { hs.push({ pref: p, ev: h.ev, text: h.l + " (" + L("ambiguous", "ambigua") + ")" }); });
    });
    // The internal calls the parser did not resolve (like traceability through MCP): the chain is cut there and it says so.
    ((D.code && D.code.unresolved) || []).forEach(function (x) { hs.push({ pref: "", ev: x[0] + "#L" + x[1], type: "unresolved_code", text: x[2] + (x[3] ? " (" + x[3] + ")" : "") }); });
    NET = flowNetwork({ multi: MULTI, nodes: D.nodes.map(function (n) { return { id: n.id, type: n.t, c: MULTI ? (n.c || 0) : 0, name: n.n, file: n.t === "component" && n.at ? n.at.file : null, wraps: n.t === "endpoint" && n.at && n.at.wraps ? n.at.wraps : null }; }),
      edges: D.edges, cards: D.features || [], cross: D.cross || null, gaps: hs, fileCalls: D.fileCalls || [], code: D.code ? codeOfViewer(D.code) : [],
      layers: ((D.fidelity && D.fidelity.files) || []).reduce(function (m, f) { m[f.to] = f.k; return m; }, {}) });
    return NET;
  }
  /** The map node of a chain element: itself, or the file where a step lives. */
  function in3(id) { var m = NET.method[id] || (NET.answers && NET.answers[id] ? NET.method["m:" + id.slice(2)] : null); return by[m ? m.file : id] || null; }
  /**
   * What the chain switches on in "In the brains": the same reading as the diagram (traceView, dec. 246-247), so
   * the cross-cutting pieces (a shared executor, an error adapter) do not switch on their file or pull lines
   * toward it, and each caller goes straight to what the executor called for it. With "Show cross-cutting", everything. The
   * layers switched off in the diagram go away the same as there.
   */
  function pieces3D(r, showAll) {
    // The layers switched off in the diagram are not switched on here either: the same filter, bridged the same way (dec. 282).
    var v = traceView(r, indices().recs, showAll), ns = new Set(), es = [], ya = {}, oc = hideByLayer(v);
    if (oc.length) v = traceView(r, indices().recs, showAll, oc);
    v.nodes.forEach(function (x) { var n = in3(x.id); if (n) ns.add(n); });
    v.edges.forEach(function (a) {
      var p = in3(a.from), q = in3(a.to);
      if (!p || !q || p === q) return;
      var k = p.id + "\u0000" + q.id;
      if (ya[k]) return;
      ya[k] = true;
      es.push({ to: p, b: q, verb: a.verb, crosses: p.c !== q.c, maybe: maybeJump(a), c: ((es.length % 7) - 3) * 0.035 });
    });
    return { ns: ns, es: es, nodes: v.nodes };
  }
  /** When showing or hiding the cross-cutting pieces, the 3D map changes along with the diagram. */
  function redo3D() {
    if (!TZ) return;
    var p = pieces3D(TZ.r, DG && DG.showAll);
    TZ.ns = p.ns; TZ.es = p.es; pulses.length = 0;
    updateActive();
  }
  /**
   * The marks on the name of the pieces of "In the brains (3D)": "⚠" on the file of a method that calls something only
   * if it fails, and "◆" on an endpoint with a wrapper. What they mark is not switched on as part of the flow (traceView).
   */
  function marks3D(r) {
    var m = new Map();
    (r.onFailure || []).forEach(function (f) { var n = in3(f.at); if (n) m.set(n, "⚠"); });
    r.nodes.forEach(function (x) { var n = by[x.id]; if (n && x.type === "endpoint" && NET.wraps && NET.wraps[x.id]) m.set(n, (m.get(n) ? m.get(n) + " " : "") + "◆"); });
    answers3D(r).forEach(function (txt, n) { m.set(n, (m.get(n) ? m.get(n) + " " : "") + "↩"); });
    return m;
  }
  /** The answer has no point of its own: it is said over the endpoint that gives it (dec. 421). */
  function answers3D(r) {
    var m = new Map();
    r.nodes.forEach(function (x) {
      if (!x.answers) return;
      var txt = window.brainI18n.gives(x, true);
      (NET.enters[x.id] || []).forEach(function (e) { Object.keys(e.owners || {}).forEach(function (o) { var n = by[o]; if (n && hasPiece(r, o) && (m.get(n) || "").indexOf(txt) < 0) m.set(n, (m.get(n) ? m.get(n) + ", " : "") + txt); }); });
    });
    return m;
  }
  function hasPiece(r, id) { return r.nodes.some(function (x) { return x.id === id; }); }
  /** The name of each answer, in the current language. */
  function nameAnswers(r) { r.nodes.forEach(function (x) { if (x.answers) NET.name[x.id] = x.name = window.brainI18n.gives(x, true); }); return r; }
  // A use case ("case:<key>") is an origin made of several methods: the code that meets its rules (viewer-case.ts).
  function traceFrom(id) {
    var net = networkFlow(), many = /^case:/.test(id);
    if (many) net = window.caseBrain ? window.caseBrain.network(id, net) : null;
    if (!net) return null;
    var r = traceability(net, id, CAP_TZ);
    // The case is not a piece of the system: only its code is drawn.
    if (r && many) r.nodes = r.nodes.filter(function (x) { return x.id !== id; });
    return r && nameAnswers(r);
  }
  function enterTrace(id) {
    var r = traceFrom(id);
    if (!r) return;
    var pz = pieces3D(r, DG && DG.showAll), ns = pz.ns, es = pz.es;
    var rotated = TZ ? TZ.rotated : S.rotating, idx = {};
    r.nodes.forEach(function (x) { idx[x.id] = x; });
    // Names in "In the brains": only the chain, capped. First the origin and the ends of the jumps between
    // brains, then what is closest to the origin (files last: their steps are already named elsewhere).
    var priority = new Map(), cand = [];
    var put = function (n, p) { if (n && (!priority.has(n) || priority.get(n) > p)) priority.set(n, p); };
    put(by[id] || in3(id), 0);
    es.forEach(function (e) { if (e.crosses) { put(e.to, 1); put(e.b, 1); } });
    pz.nodes.forEach(function (x) { var n = in3(x.id); if (n) cand.push({ n: n, p: 2 + x.dist + (n.type === "file" || n.type === "test" ? 50 : 0) }); });
    cand.forEach(function (k) { put(k.n, k.p); });
    var label = new Map();
    Array.from(priority.keys()).sort(function (a, b) { return priority.get(a) - priority.get(b); }).slice(0, CAP_LABEL).forEach(function (n) { label.set(n, priority.get(n)); });
    TZ = { id: id, r: r, ns: ns, es: es, idx: idx, label: label, hov: null, allItem: {}, rotated: rotated, re: 0, card: idx[id] ? id : null, code: null, mark: marks3D(r), gives: answers3D(r) };
    S.rotating = false; S.selId = by[id] ? id : S.selId; S.isolate = false; pathN = pathE = null; pathL = [];
    pulses.length = 0;
    updateActive(); rearrange(0.35);
    // It is framed again after a few frames: the map's size is only known once it opens, and the points settle.
    frame(); TZ.re = T + 70;
    viewDiagram(MODE_TZ === "diagram");
    ui();
  }
  // moving: the map goes back to its place to show something else, so the address is already the new one.
  function exitTrace(moving) {
    if (!TZ) return;
    // Arrived through a "#/trace/<id>" link: on leaving, the address becomes that of the piece on the map.
    if (moving !== true && /^#\/trace\//.test(location.hash) && history.replaceState) { history.replaceState(history.state, "", "#/graph" + (/^case:/.test(TZ.id) ? "" : "/" + encodeURIComponent(TZ.id))); if (window.backBrain) window.backBrain.moved(); }
    S.rotating = TZ.rotated; TZ = null; pulses.length = 0;
    viewDiagram(false);
    updateActive(); computePath(S.selId); rearrange(0.2);
    if (S.selId && by[S.selId]) focus(by[S.selId]);
    ui();
  }
  function frame() {
    if (!TZ || !TZ.ns.size) return;
    if (MODE_TZ === "diagram") { adjustDiagram(); return; }
    // All the brains the chain touches come in whole, each point in its real place.
    var l = Array.from(TZ.ns), cs = [], c = center(l), r = 0;
    l.forEach(function (n) { if (cs.indexOf(n.c) < 0) cs.push(n.c); });
    if (MULTI && cs.length > 1) {
      c = { x: 0, y: 0, z: 0 };
      cs.forEach(function (k) { c.x += OX[k] / cs.length; c.y += OY[k] / cs.length; c.z += OZ[k] / cs.length; });
      cs.forEach(function (k) { r = Math.max(r, Math.sqrt((OX[k] - c.x) * (OX[k] - c.x) + (OY[k] - c.y) * (OY[k] - c.y) + (OZ[k] - c.z) * (OZ[k] - c.z)) + (BRS[k] || 260)); });
    }
    l.forEach(function (n) { r = Math.max(r, Math.sqrt((n.x - c.x) * (n.x - c.x) + (n.y - c.y) * (n.y - c.y) + (n.z - c.z) * (n.z - c.z))); });
    cam.goal = { x: c.x, y: c.y, z: c.z, dist: Math.max(420, Math.min(9000, r * 2.5 + 200)) };
  }

  // How long a whole turn of the brains takes, in ms: slow enough to read them while they turn (dec. 444).
  var TURN = 240000;
  function step() {
    var c = cam;
    T++;
    if (!BR) { measureBrains(false); c.dist = Math.max(c.dist, BR * 2.9); } else if (T % 20 === 0) measureBrains(true);
    // By the clock and not by frame: a 120 Hz screen would turn twice as fast.
    var now = Date.now(), gone = Math.min(100, now - (c.at || now)); c.at = now;
    if (S.rotating && !ptr) c.yaw += gone * Math.PI * 2 / TURN;
    if (TZ && TZ.re && T >= TZ.re) { TZ.re = 0; frame(); }
    if (alpha > 0.01) { simStep(alpha); if (active.length <= 900) simStep(alpha); alpha *= 0.975; }
    for (var i = anims.length - 1; i >= 0; i--) {
      var a = anims[i], e0 = 1 - Math.pow(1 - a.t / a.T, 3); a.t++;
      var k = 1 - Math.pow(1 - a.t / a.T, 3) - e0;
      a.grp.forEach(function (m) { m.x += a.dx * k; m.y += a.dy * k; m.z += a.dz * k; });
      if (a.t >= a.T) anims.splice(i, 1);
    }
    if (c.goal) {
      var g = c.goal; c.tx += (g.x - c.tx) * 0.1; c.ty += (g.y - c.ty) * 0.1; c.tz += (g.z - c.tz) * 0.1; c.dist += (g.dist - c.dist) * 0.1;
      if (Math.abs(g.x - c.tx) + Math.abs(g.y - c.ty) + Math.abs(g.z - c.tz) + Math.abs(g.dist - c.dist) < 1) c.goal = null;
    }
  }
  function draw(ctx) {
    ctx.fillStyle = color("bg"); ctx.fillRect(0, 0, W, H);
    var light = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.max(W, H) * 0.62);
    light.addColorStop(0, "rgba(64,88,190,.17)"); light.addColorStop(0.55, "rgba(40,52,120,.06)"); light.addColorStop(1, "rgba(10,12,17,0)");
    ctx.fillStyle = light; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#8FA6FF";
    boxName.length = 0;
    for (var cb = 0; cb < OX.length; cb++) {
      if (S.hiddenBrains[cb]) continue;
      var rb = BRS[cb] || 260;
      for (var ci = 0; ci < SHELL.length; ci++) {
        var cp = SHELL[ci], cq = project(OX[cb] + cp[0] * rb, OY[cb] + cp[1] * rb, OZ[cb] + cp[2] * rb);
        if (!cq) continue;
        ctx.globalAlpha = Math.max(0.07, Math.min(0.55, 0.95 - (cq.z / cam.dist) * 0.66));
        var cs = Math.max(1.2, 3 * cq.s);
        ctx.fillRect(cq.sx - cs / 2, cq.sy - cs / 2, cs, cs);
      }
      // The name of each brain, over its cortex.
      if (MULTI) {
        var ct = project(OX[cb], OY[cb] + rb * 0.98, OZ[cb]);
        boxName[cb] = null;
        if (ct) { var grabbed = (ptr && ptr.brain === cb) || (!ptr && overName === cb); ctx.globalAlpha = grabbed ? 0.95 : 0.5; ctx.font = "500 " + Math.max(11, Math.min(15, 18000 * ct.s / 100)) + "px Inter, system-ui, sans-serif"; ctx.textAlign = "center"; ctx.fillStyle = colorC(cb); ctx.fillText(BRAINS[cb].name, ct.sx, ct.sy - 10);
          var an = ctx.measureText(BRAINS[cb].name).width + 24; boxName[cb] = { x: ct.sx - an / 2, y: ct.sy - 38, w: an, h: 38 };
          if (grabbed) { ctx.globalAlpha = 0.5; ctx.fillRect(ct.sx - an / 2 + 12, ct.sy - 5, an - 24, 2); }
          ctx.textAlign = "start"; ctx.fillStyle = "#8FA6FF"; }
      }
    }
    ctx.globalAlpha = 1;
    var sel = S.selId ? by[S.selId] : null, hov = hover;
    var selKids = sel ? new Set(desc(sel)) : null;
    var dragGrp = ptr && ptr.group ? new Set(ptr.group) : null;
    var hovKids = hov && !ptr && S.dragChildren ? new Set(desc(hov)) : null;
    var q = S.query.trim().toLowerCase(), match = null;
    if (q) { match = new Set(); N.forEach(function (n) { if (n.name.toLowerCase().indexOf(q) >= 0 || n.id.toLowerCase().indexOf(q) >= 0) match.add(n); }); }
    var neighbors = null;
    if (sel) { neighbors = new Set(); sel.adj.forEach(function (a) { neighbors.add(a.n); }); if (pathN) pathN.forEach(function (x) { neighbors.add(x); }); }
    var P = [], pm = new Map();
    for (var i = 0; i < N.length; i++) {
      var n = N[i];
      if (!visible(n)) continue;
      var p = project(n.x, n.y, n.z);
      if (!p) continue;
      p.n = n; p.r = Math.max(1.4, radio(n) * p.s);
      var fog = Math.max(0.22, Math.min(1, 1.35 - (p.z / cam.dist) * 0.62)), dim = 1;
      if (match && !match.has(n)) dim = 0.18;
      if (TZ) { if (!TZ.ns.has(n)) dim *= 0.1; }
      else if (sel && !S.isolate && n !== sel && !selKids.has(n) && !neighbors.has(n)) dim *= 0.45;
      p.to = fog * dim; P.push(p); pm.set(n, p);
    }
    proj = P;
    ctx.lineCap = "round"; ctx.globalCompositeOperation = "lighter";
    var vis = [], visCrossing = [];
    for (var j = 0; j < E.length; j++) {
      var e = E[j];
      if (S.hiddenVerbs[e.verb]) continue;
      var pa = pm.get(e.to), pb = pm.get(e.b);
      if (!pa || !pb) continue;
      vis.push(e);
      var xc = crosses(e);
      if (xc) visCrossing.push(e);
      if (TZ) {
        // With a traceability set, the rest of the map stays in the background: the chain is drawn separately, lower down.
        ctx.strokeStyle = xc ? "rgba(255,214,140," + Math.min(pa.to, pb.to) * 0.03 + ")" : "rgba(120,146,255," + Math.min(pa.to, pb.to) * 0.035 + ")";
        ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(pa.sx, pa.sy);
        ctx.quadraticCurveTo((pa.sx + pb.sx) / 2 - (pb.sy - pa.sy) * e.c, (pa.sy + pb.sy) / 2 + (pb.sx - pa.sx) * e.c, pb.sx, pb.sy); ctx.stroke();
        continue;
      }
      var inPath = sel && pathE && pathE.has(e);
      var hl = inPath || (sel && (e.to === sel || e.b === sel)) || (hov && (e.to === hov || e.b === hov));
      // With many highlighted relations, each one dims a bit so they do not saturate; the ones that end in a
      // table, which are the most numerous, a bit more. The one under the cursor is always full.
      var strong = 0.85;
      if (inPath && !(hov && (e.to === hov || e.b === hov))) strong = Math.max(0.2, Math.min(0.85, 0.85 * Math.sqrt(24 / pathL.length))) * (e.b.type === "table" ? 0.7 : 1);
      var al = Math.min(pa.to, pb.to) * (hl ? strong : xc ? glowCrossing(e) : 0.13);
      ctx.strokeStyle = hl ? rgba(col(inPath || e.to === sel || e.to === hov ? e.b.type : e.to.type), al) : xc ? "rgba(255,214,140," + al + ")" : "rgba(120,146,255," + al + ")";
      ctx.lineWidth = hl ? (inPath && pathL.length > 60 ? 1.1 : 1.6) : xc ? 1.3 : 1;
      if (e.maybe) ctx.setLineDash([2, 6]);
      ctx.beginPath(); ctx.moveTo(pa.sx, pa.sy);
      ctx.quadraticCurveTo((pa.sx + pb.sx) / 2 - (pb.sy - pa.sy) * e.c, (pa.sy + pb.sy) / 2 + (pb.sx - pa.sx) * e.c, pb.sx, pb.sy); ctx.stroke();
      if (e.maybe) ctx.setLineDash([]);
    }
    nCrossingVis = visCrossing.length;
    // The chain: each edge in the direction of the flow, with an arrow at two thirds; the jumps between brains, thicker,
    // in gold and with the name of the brain they arrive at.
    var pills = [];
    if (TZ) {
      var manyItem = TZ.es.length > 120;
      TZ.es.forEach(function (e) {
        var pa = pm.get(e.to), pb = pm.get(e.b);
        if (!pa || !pb) return;
        var focusItem = TZ.hov && (e.to === TZ.hov || e.b === TZ.hov);
        var cA = e.crosses ? "#F5B94A" : col(e.b.type), al = focusItem ? 1 : e.crosses ? 0.95 : manyItem ? 0.5 : 0.75;
        var cx = (pa.sx + pb.sx) / 2 - (pb.sy - pa.sy) * e.c, cy = (pa.sy + pb.sy) / 2 + (pb.sx - pa.sx) * e.c;
        if (e.crosses && !e.maybe) { ctx.strokeStyle = rgba("#F5B94A", 0.22); ctx.lineWidth = 7; ctx.beginPath(); ctx.moveTo(pa.sx, pa.sy); ctx.quadraticCurveTo(cx, cy, pb.sx, pb.sy); ctx.stroke(); }
        ctx.strokeStyle = rgba(cA, al); ctx.lineWidth = e.crosses ? 2.6 : focusItem ? 2.2 : 1.5;
        if (e.maybe) ctx.setLineDash([3, 7]);
        ctx.beginPath(); ctx.moveTo(pa.sx, pa.sy); ctx.quadraticCurveTo(cx, cy, pb.sx, pb.sy); ctx.stroke();
        if (e.maybe) ctx.setLineDash([]);
        var t0 = 0.64, p0 = curve(pa, pb, e.c, t0 - 0.03), p1 = curve(pa, pb, e.c, t0 + 0.03), ang = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]), k = e.crosses ? 8 : 6;
        if (Math.abs(p1[0] - p0[0]) + Math.abs(p1[1] - p0[1]) > 0.5) {
          ctx.fillStyle = rgba(cA, Math.min(1, al + 0.1)); ctx.beginPath();
          ctx.moveTo(p1[0] + Math.cos(ang) * k, p1[1] + Math.sin(ang) * k);
          ctx.lineTo(p1[0] + Math.cos(ang + 2.5) * k, p1[1] + Math.sin(ang + 2.5) * k);
          ctx.lineTo(p1[0] + Math.cos(ang - 2.5) * k, p1[1] + Math.sin(ang - 2.5) * k); ctx.closePath(); ctx.fill();
        }
        if (e.crosses && MULTI) { var m = curve(pa, pb, e.c, 0.5); pills.push({ x: m[0], y: m[1], of: e.to.c, to: e.b.c }); }
      });
    }
    // Intensity: with less, fewer impulses run and they shine less; at zero none runs.
    var I = S.pulses ? S.intensity : 0, glow = 0.3 + 0.7 * I;
    if (I > 0 && vis.length) {
      var cap = (TZ ? Math.min(120, 8 + TZ.es.length * 0.5) : Math.min(150, 14 + vis.length * 0.07)) * I, focusItem = sel || hov;
      for (var s0 = 0; s0 < 3 && pulses.length < cap; s0++) {
        if (Math.random() > 0.55 * I) continue;
        var cand = vis[Math.floor(Math.random() * vis.length)];
        // What travels between brains is seen continuously, even if there are few relations among thousands.
        if (visCrossing.length && Math.random() < 0.35) cand = visCrossing[Math.floor(Math.random() * visCrossing.length)];
        // With a traceability set, the impulses run only along the chain; with a chosen walk, they follow it.
        if (TZ) { if (!TZ.es.length) break; cand = TZ.es[Math.floor(Math.random() * TZ.es.length)]; if (!pm.get(cand.to) || !pm.get(cand.b)) continue; }
        else if (sel && pathL.length && Math.random() < 0.75) { var re = pathL[Math.floor(Math.random() * pathL.length)]; if (pm.get(re.to) && pm.get(re.b) && !S.hiddenVerbs[re.verb]) cand = re; }
        else if (focusItem && Math.random() < 0.6) { var fa = focusItem.adj[Math.floor(Math.random() * focusItem.adj.length)]; if (fa && pm.get(fa.n) && !S.hiddenVerbs[fa.e.verb]) cand = fa.e; }
        launch(cand, 0);
      }
    } else if (!I) pulses.length = 0;
    for (var u = pulses.length - 1; u >= 0; u--) {
      var pu = pulses[u], pe = pu.e, qa = pm.get(pe.to), qb = pm.get(pe.b);
      if (!qa || !qb || S.hiddenVerbs[pe.verb]) { pulses.splice(u, 1); continue; }
      pu.t += pu.v;
      if (pu.t >= 1) {
        pe.b.fire = glow; pulses.splice(u, 1);
        if (pu.gen < 3 && Math.random() < 0.6) {
          var sal = TZ ? TZ.es.filter(function (x) { return x.to === pe.b && pm.get(x.b); }) : pe.b.adj.filter(function (x) { return x.e.to === pe.b && !S.hiddenVerbs[x.e.verb] && pm.get(x.n); }).map(function (x) { return x.e; });
          if (sal.length) { launch(sal[Math.floor(Math.random() * sal.length)], pu.gen + 1); if (sal.length > 1 && Math.random() < 0.25) launch(sal[Math.floor(Math.random() * sal.length)], pu.gen + 1); }
        }
        continue;
      }
      // A star that twinkles and spins, with a short straight trail (not a long tail).
      var pc = TZ && pe.crosses ? "#F5B94A" : col(pe.to.type), pal = Math.min(1, Math.min(qa.to, qb.to) + 0.25) * glow;
      var cab = curve(qa, qb, pe.c, pu.t), back = curve(qa, qb, pe.c, Math.max(0, pu.t - 0.045));
      var est = ctx.createLinearGradient(back[0], back[1], cab[0], cab[1]);
      est.addColorStop(0, rgba(pc, 0)); est.addColorStop(1, rgba(pc, 0.6 * pal));
      ctx.strokeStyle = est; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(back[0], back[1]); ctx.lineTo(cab[0], cab[1]); ctx.stroke();
      var tw = 0.75 + 0.25 * Math.sin(T * 0.25 + pu.tw), cr = Math.max(5, 15 * Math.min(qa.s, qb.s)) * tw;
      ctx.save(); ctx.translate(cab[0], cab[1]); ctx.rotate(pu.giro + T * 0.04);
      ctx.globalAlpha = pal; ctx.drawImage(star(pc), -cr, -cr, cr * 2, cr * 2);
      ctx.restore(); ctx.globalAlpha = 1;
    }
    ctx.globalCompositeOperation = "source-over";
    P.sort(function (a, b) { return b.z - a.z; });
    var many = P.length > 1500;
    for (var k = 0; k < P.length; k++) {
      var p2 = P[k], nn = p2.n;
      var fi = nn.fire; nn.fire = fi > 0.02 ? fi * 0.9 : 0;
      if (p2.r >= (many ? 3 : 1.8) || fi) {
        var hr = p2.r * (4 + fi * 2.4);
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = Math.min(1, p2.to * (0.52 + 0.16 * Math.sin(T * 0.035 + nn.phase) + fi * 0.8));
        // The dendrites sway and pulse: two copies of the same neuron, one mirrored, each with its own sway. With
        // thousands of nodes on screen only one copy is used, to keep things smooth.
        var img = neuron(col(nn.type)), to0 = ctx.globalAlpha, late = 1 + 0.07 * Math.sin(T * 0.045 + nn.phase * 2);
        ctx.save(); ctx.translate(p2.sx, p2.sy);
        ctx.rotate(nn.phase + 0.3 * Math.sin(T * 0.013 + nn.phase * 3) + T * 0.0012);
        ctx.drawImage(img, -hr * late, -hr * late, hr * 2 * late, hr * 2 * late);
        if (!many) {
          ctx.rotate(1.9 + 0.42 * Math.sin(T * 0.009 + nn.phase * 5) - T * 0.0024); ctx.scale(-1, 1);
          ctx.globalAlpha = to0 * 0.5;
          var h2 = hr * (0.82 + 0.1 * Math.sin(T * 0.03 + nn.phase));
          ctx.drawImage(img, -h2, -h2, h2 * 2, h2 * 2);
        }
        ctx.restore();
        ctx.globalCompositeOperation = "source-over";
      }
      ctx.globalAlpha = p2.to;
      ctx.drawImage(soma(col(nn.type)), p2.sx - p2.r, p2.sy - p2.r, p2.r * 2, p2.r * 2);
      if (fi > 0.05) { ctx.globalAlpha = Math.min(1, fi * 0.7); ctx.fillStyle = "#FFFFFF"; ctx.beginPath(); ctx.arc(p2.sx, p2.sy, p2.r * 0.8, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = p2.to; }
      var ring = null;
      if (TZ && nn === TZ.hov) ring = ["#FFE08A", 2.5];
      else if (nn === sel) ring = ["#FFFFFF", 2];
      else if (nn === hov) ring = ["#C7D4FF", 1.5];
      else if ((dragGrp && dragGrp.has(nn)) || (hovKids && hovKids.has(nn)) || (selKids && selKids.has(nn) && S.dragChildren)) ring = ["rgba(199,212,255,.55)", 1];
      if (ring) { ctx.strokeStyle = ring[0]; ctx.lineWidth = ring[1]; ctx.beginPath(); ctx.arc(p2.sx, p2.sy, p2.r + 3, 0, Math.PI * 2); ctx.stroke(); }
      if (nn.pin && p2.r > 3) { ctx.fillStyle = "#C7D4FF"; ctx.beginPath(); ctx.arc(p2.sx + p2.r * 0.75, p2.sy - p2.r * 0.75, 2, 0, Math.PI * 2); ctx.fill(); }
      ctx.globalAlpha = 1;
    }
    ctx.font = "500 11.5px " + color("sans"); ctx.textBaseline = "middle"; ctx.lineJoin = "round";
    // In traceability only the chain is named, capped and by priority (origin, jumps, closeness), without one
    // name overlapping another: the lowest priority one stays silent.
    var names = P;
    if (TZ) names = P.filter(function (p3) { return p3.n === hov || p3.n === TZ.hov || TZ.label.has(p3.n); }).sort(function (a, b) { var pa = a.n === hov || a.n === TZ.hov ? -1 : TZ.label.get(a.n), pb = b.n === hov || b.n === TZ.hov ? -1 : TZ.label.get(b.n); return pa - pb; });
    var placedSet = [];
    for (var l = 0; l < names.length; l++) {
      var p3 = names[l], n3 = p3.n;
      var show = n3 === sel || n3 === hov || (sel && pathN && pathN.has(n3) && (pathN.size <= 40 || n3.type === "table" || n3.c !== sel.c)) || S.labels === "all" || (S.labels === "large" && p3.r > 8.5) || (match && match.has(n3));
      if (S.labels === "none" && n3 !== sel && n3 !== hov) show = false;
      // With an isolated walk little is left on screen: there the names switch on by themselves.
      if (S.isolate && isoSet) show = true;
      if (TZ) show = true;
      if (!show || p3.to < 0.3) continue;
      var lx = p3.sx + p3.r + 6;
      var txt = TZ && (n3.type === "file" || n3.type === "test") ? n3.name.slice(n3.name.lastIndexOf("/") + 1) : n3.name;
      if (TZ && txt.length > 34 && n3 !== hov && n3 !== TZ.hov) txt = txt.slice(0, 33) + "…";
      if (TZ && TZ.mark && TZ.mark.has(n3)) txt += "  " + TZ.mark.get(n3);
      if (TZ) {
        var box = { x: lx - 2, y: p3.sy - 8, w: ctx.measureText(txt).width + 4, h: 16 };
        if (n3 !== hov && n3 !== TZ.hov && placedSet.some(function (q) { return box.x < q.x + q.w && q.x < box.x + box.w && box.y < q.y + q.h && q.y < box.y + box.h; })) continue;
        placedSet.push(box);
      }
      ctx.globalAlpha = Math.min(1, p3.to + 0.15); ctx.lineWidth = 3.5; ctx.strokeStyle = "rgba(10,12,17,.9)";
      ctx.strokeText(txt, lx, p3.sy); ctx.fillStyle = n3 === sel ? "#FFFFFF" : "#D5DAE4"; ctx.fillText(txt, lx, p3.sy); ctx.globalAlpha = 1;
    }
    pills.forEach(function (q) {
      var txt = "→ " + BRAINS[q.to].name;
      ctx.font = "600 11px " + color("sans"); var w = ctx.measureText(txt).width + 16;
      ctx.globalAlpha = 0.95; ctx.fillStyle = "rgba(18,22,32,.92)"; ctx.strokeStyle = colorC(q.to); ctx.lineWidth = 1.2;
      ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(q.x - w / 2, q.y - 10, w, 20, 10); else ctx.rect(q.x - w / 2, q.y - 10, w, 20); ctx.fill(); ctx.stroke();
      ctx.fillStyle = colorC(q.to); ctx.textAlign = "center"; ctx.fillText(txt, q.x, q.y); ctx.textAlign = "start"; ctx.globalAlpha = 1;
    });
    if (TZ && TZ.gives) TZ.gives.forEach(function (what, n) {
      var pg = pm.get(n);
      if (!pg) return;
      var txt = "↩ " + what;
      ctx.font = "600 11px " + color("sans");
      var w = ctx.measureText(txt).width + 16, gx = Math.max(w / 2 + 6, Math.min(W - w / 2 - 6, pg.sx)), gy = pg.sy + pg.r + 22;
      ctx.globalAlpha = 0.95; ctx.fillStyle = "rgba(18,22,32,.92)"; ctx.strokeStyle = "#5EDBB0"; ctx.lineWidth = 1.2;
      ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(gx - w / 2, gy - 10, w, 20, 10); else ctx.rect(gx - w / 2, gy - 10, w, 20); ctx.fill(); ctx.stroke();
      ctx.fillStyle = "#5EDBB0"; ctx.textAlign = "center"; ctx.fillText(txt, gx, gy); ctx.textAlign = "start"; ctx.globalAlpha = 1;
    });
    pop = null;
    var ph = hov && !ptr && mouse ? pm.get(hov) : null;
    if (ph) {
      var children = desc(hov).length, lines = [hov.name, TYPE[hov.type].one + " · " + L(num(hov.use) + pl(hov.use, " use · ", " uses · ") + num(hov.deg) + pl(hov.deg, " connection", " connections"), hov.use + " usos · " + hov.deg + " conexiones")];
      if (children) lines.push(L(num(children) + pl(children, " child moves", " children move") + " with this node", children + " hijos se mueven con este nodo"));
      var actionList = relatedOf(hov);
      if (!NO_TZ[hov.type]) actionList.unshift({ trace: true, type: hov.type, text: TZ && TZ.id === hov.id ? L("Exit traceability", "Salir de la trazabilidad") : L("Show full traceability", "Mostrar trazabilidad completa") });
      ctx.font = "500 12px " + color("sans");
      var w = 0; lines.concat(actionList.map(function (a) { return a.text + "     "; })).forEach(function (t) { w = Math.max(w, ctx.measureText(t).width); });
      var height = lines.length * 18 + 14 + (actionList.length ? actionList.length * 28 + 8 : 0);
      // With actions, the label is anchored to the node (not the cursor) so the cursor can be moved to the button.
      var ax = actionList.length ? ph.sx + ph.r * 0.5 : mouse.x + 16, ay = actionList.length ? ph.sy + ph.r * 0.5 : mouse.y + 16;
      var bx = Math.max(8, Math.min(W - w - 30, ax)), byy = Math.max(8, Math.min(H - height - 10, ay));
      ctx.fillStyle = "rgba(18,22,32,.96)"; ctx.strokeStyle = "#2A3142"; ctx.lineWidth = 1;
      ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(bx, byy, w + 24, height, 8); else ctx.rect(bx, byy, w + 24, height); ctx.fill(); ctx.stroke();
      lines.forEach(function (t, ix) { ctx.fillStyle = ix === 0 ? "#FFFFFF" : "#A3ABBD"; ctx.font = (ix === 0 ? "600 " : "400 ") + "12px " + color("sans"); ctx.fillText(t, bx + 12, byy + 16 + ix * 18); });
      if (actionList.length) {
        pop = { n: hov, x: bx, y: byy, w: w + 24, h: height, actions: [] };
        actionList.forEach(function (a, ix) {
          var yy = byy + lines.length * 18 + 14 + ix * 28, box = { x: bx + 8, y: yy, w: w + 8, h: 24, action: a };
          var above = mouse.x >= box.x && mouse.x <= box.x + box.w && mouse.y >= box.y && mouse.y <= box.y + box.h;
          ctx.fillStyle = above ? "rgba(91,124,250,.32)" : "rgba(91,124,250,.14)"; ctx.strokeStyle = above ? "#8FA6FF" : "#36457A";
          ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(box.x, box.y, box.w, box.h, 6); else ctx.rect(box.x, box.y, box.w, box.h); ctx.fill(); ctx.stroke();
          ctx.fillStyle = a.trace ? "#F5B94A" : col(a.type); ctx.beginPath(); ctx.arc(box.x + 12, box.y + 12, 4, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = "#E6EAF2"; ctx.font = "500 12px " + color("sans"); ctx.fillText(a.text, box.x + 24, box.y + 12);
          pop.actions.push(box);
        });
      }
    }
  }
  var running = false;
  function loop() {
    requestAnimationFrame(loop);
    if (!canvas.offsetParent) return;
    if (TZ && MODE_TZ === "diagram") return;
    var parentItem = canvas.parentElement, dpr = window.devicePixelRatio || 1;
    W = parentItem.clientWidth; H = parentItem.clientHeight; F = Math.min(W, H) * 1.15;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
    var ctx = canvas.getContext("2d"); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    step(); draw(ctx);
  }

  // ---------- Canvas interaction ----------
  function pos(ev) { var r = canvas.getBoundingClientRect(); return { x: ev.clientX - r.left, y: ev.clientY - r.top }; }
  canvas.addEventListener("pointerdown", function (ev) {
    var p = pos(ev);
    // A pop-up button: switches on (or off again) the related nodes of that type, without moving or choosing anything.
    var button = actionIn(p.x, p.y);
    if (button && button.action.trace) { if (TZ && TZ.id === pop.n.id) exitTrace(); else enterTrace(pop.n.id); return; }
    if (button) {
      button.action.nodes.forEach(function (x) { if (button.action.prender) S.shownIds[x.id] = true; else delete S.shownIds[x.id]; });
      updateActive(); rearrange(0.3); ui();
      return;
    }
    var cn = MULTI ? nameIn(p.x, p.y) : -1, hit = cn >= 0 ? null : pick(p.x, p.y);
    canvas.setPointerCapture(ev.pointerId);
    ptr = { x: p.x, y: p.y, moved: 0, hit: hit, group: null, brain: cn };
    if (hit) ptr.group = S.dragChildren && !ev.shiftKey ? [hit].concat(desc(hit)) : [hit];
    canvas.style.cursor = "grabbing";
  });
  canvas.addEventListener("pointermove", function (ev) {
    var p = pos(ev); mouse = p;
    // While the cursor is over the pop-up (or heading toward it), the node stays the same.
    if (!ptr && pop && inPop(p.x, p.y, 10)) { hover = pop.n; canvas.style.cursor = actionIn(p.x, p.y) ? "pointer" : "default"; return; }
    if (!ptr) { overName = MULTI ? nameIn(p.x, p.y) : -1; hover = overName >= 0 ? null : pick(p.x, p.y); canvas.style.cursor = overName >= 0 ? "move" : hover ? "pointer" : "grab"; return; }
    var dx = p.x - ptr.x, dy = p.y - ptr.y; ptr.x = p.x; ptr.y = p.y; ptr.moved += Math.abs(dx) + Math.abs(dy);
    if (ptr.brain >= 0) {
      // Grabbed by the name: the whole brain (center, cortex and nodes) follows the cursor, in the screen plane.
      var pc = project(OX[ptr.brain], OY[ptr.brain], OZ[ptr.brain]);
      if (!pc) return;
      var kc = 1 / pc.s, bc = base3();
      moveBrain(ptr.brain, (dx * bc.right[0] - dy * bc.up[0]) * kc, (dx * bc.right[1] - dy * bc.up[1]) * kc, (dx * bc.right[2] - dy * bc.up[2]) * kc);
    } else if (ptr.hit) {
      var pr = project(ptr.hit.x, ptr.hit.y, ptr.hit.z);
      if (!pr) return;
      var k = 1 / pr.s, b = base3();
      var wx = (dx * b.right[0] - dy * b.up[0]) * k, wy = (dx * b.right[1] - dy * b.up[1]) * k, wz = (dx * b.right[2] - dy * b.up[2]) * k;
      ptr.group.forEach(function (n) { n.x += wx; n.y += wy; n.z += wz; n.pin = true; n.vx = n.vy = n.vz = 0; });
    } else {
      cam.yaw += dx * 0.006; cam.pitch = Math.max(-1.35, Math.min(1.35, cam.pitch + dy * 0.006));
    }
  });
  function drop() {
    var P = ptr; ptr = null; canvas.style.cursor = "grab";
    if (!P) return;
    if (P.brain >= 0) { measureBrains(false); return; }
    if (P.hit && TZ && P.moved < 5 && (TZ.idx[P.hit.id] || TZ.ns.has(P.hit))) chooseInTrace(P.hit.id);
    else if (P.hit) select(P.hit.id);
    else if (TZ) return;
    else if (P.moved < 5) { S.selId = null; S.isolate = false; computePath(null); ui(); }
    else if (P.hit) ui();
  }
  canvas.addEventListener("pointerup", drop);
  canvas.addEventListener("pointercancel", drop);
  canvas.addEventListener("pointerleave", function () { if (!ptr) { hover = null; overName = -1; } });
  if (!MULTI) { var onlyMulti = document.querySelector(".solo-multi"); if (onlyMulti) onlyMulti.remove(); }
  canvas.addEventListener("dblclick", function (ev) { var p = pos(ev), h = pick(p.x, p.y); if (h) focus(h); });
  canvas.addEventListener("wheel", function (ev) { if (HERO) return; ev.preventDefault(); cam.dist = Math.max(220, Math.min(6000, cam.dist * Math.exp(ev.deltaY * 0.0012))); }, { passive: false });

  // ---------- Paneles ----------
  var $ = function (id) { return document.getElementById(id); };
  var sw = function (t) { return '<span class="sw" style="background:' + col(t) + '"></span>'; };
  var on = function (b) { return b ? " on" : ""; };
  function select(id) { if (HERO && id) { HERO(id); return; } if (S.selId !== id) { S.allItem = {}; S.tabC = null; S.allTables = false; } S.selId = id; computePath(id); computeIso(id); ui(); }
  function goTo(id) {
    var n = by[id];
    if (!n) return;
    // A piece already on by itself (switched on by hand, or a file a line to another brain leaves from) does not switch its whole type on.
    var typeOff = S.hiddenTypes[n.type] && !S.shownIds[n.id];
    if (typeOff || S.hiddenIds[n.id]) { if (typeOff) S.hiddenTypes[n.type] = false; delete S.hiddenIds[n.id]; updateActive(); rearrange(0.4); }
    select(id); focus(n);
  }
  var PRESETS = [["product", ["Product", "Producto"], ["feat", "endpoint", "table"]], ["arquitectura", ["Architecture", "Arquitectura"], ["svc", "repo", "lib", "ext", "queue", "db"]],
    ["code", ["Code", "Código"], ["endpoint", "svc", "repo", "file"]], ["all", ["All", "Todo"], null]];
  function presetCurrent() {
    var r = null;
    PRESETS.forEach(function (p) { if (TYPES_PRESENT.every(function (t) { return !S.hiddenTypes[t[0]] === (!p[2] || p[2].indexOf(t[0]) >= 0); })) r = p[0]; });
    return r;
  }
  function seg(name, options, actual) {
    return options.map(function (o) { return '<button type="button" class="sb' + on(actual === o[0]) + '" aria-pressed="' + (actual === o[0]) + '" data-' + name + '="' + o[0] + '">' + o[1] + "</button>"; }).join("");
  }
  function row(n, extra, mark) { return '<button type="button" class="nb" data-pick="' + esc(n.id) + '" title="' + esc(n.name) + '">' + sw(n.type) + '<span class="short">' + esc(n.name) + '</span><span class="vb">' + esc(extra) + "</span>" + (mark || "") + "</button>"; }
  /**
   * Summary of the end-to-end walk: what the chosen item reaches in each brain, and the tables it arrives at. Without its
   * own box: the card folds it in with the figure ("pieces", "brains") in view.
   */
  function walkOf(sel) {
    if (!pathN) return null;
    var byC = {}, tables = [];
    pathN.forEach(function (n) {
      if (n === sel) return;
      (byC[n.c] = byC[n.c] || {})[n.type] = ((byC[n.c] || {})[n.type] || 0) + 1;
      if (n.type === "table") tables.push(n);
    });
    var cs = Object.keys(byC).map(Number).sort(function (a, b) { return (a === sel.c ? -1 : 0) - (b === sel.c ? -1 : 0) || a - b; });
    if (!cs.length) return null;
    tables.sort(function (a, b) { return a.c - b.c || (a.name < b.name ? -1 : 1); });
    var hidden = TYPES.filter(function (t) { return S.hiddenTypes[t[0]] && cs.some(function (c) { return byC[c][t[0]]; }); }).map(function (t) { return t[1].toLowerCase(); });
    var pieces = pathN.size - 1;
    var count = L(num(pieces) + pl(pieces, " piece", " pieces") + (MULTI ? " in " + cs.length + pl(cs.length, " brain", " brains") : ""), pieces + (pieces === 1 ? " pieza" : " piezas") + (MULTI ? " en " + cs.length + (cs.length === 1 ? " cerebro" : " cerebros") : ""));
    return { count: count, html: cs.map(function (c) {
        var parts = TYPES.filter(function (t) { return byC[c][t[0]]; }).map(function (t) { return byC[c][t[0]] + " " + (byC[c][t[0]] === 1 ? t[2] : t[1]).toLowerCase(); });
        return '<div class="nb m3-brain-count">' + (MULTI ? pointC(c) + '<span class="short">' + esc(BRAINS[c].name) + "</span>" : "") + '<span class="vb">' + esc(parts.join(" · ")) + "</span></div>";
      }).join("") +
      (tables.length ? '<span class="lbl m3-sub">' + L("Tables it reaches", "Tablas a las que llega") + '</span>' + (S.allTables ? tables : tables.slice(0, 12)).map(function (n) { return row(n, "", MULTI && n.c !== sel.c ? '<span class="mc" style="color:' + colorC(n.c) + ";border-color:" + colorC(n.c) + '">' + esc(BRAINS[n.c].name) + "</span>" : ""); }).join("") + (tables.length > 12 ? '<button type="button" class="btn" data-all-tables="1">' + (S.allTables ? L("Show less", "Ver menos") : L("Show all " + num(tables.length), "Ver las " + num(tables.length))) + "</button>" : "") : '<p class="empty">' + L("It doesn't reach any indexed table.", "No llega a ninguna tabla indexada.") + "</p>") +
      (hidden.length ? '<p class="empty">' + L(hidden.join(" and ") + " are turned off in the left panel: that part of the flow isn't drawn.", "Hay " + hidden.join(" y ") + " apagados en el panel izquierdo: esa parte del recorrido no se dibuja.") + "</p>" : "") };
  }
  /** All connections of the chosen node: first those of its brain and then one group per other brain, with its color. */
  var CAP_GROUP = 30, CAP_LOOSE = 8;
  function connectionsOf(sel) {
    var order = function (a, b) { return b.e.ev - a.e.ev || b.n.use - a.n.use || (a.n.id < b.n.id ? -1 : 1); };
    var groups = BRAINS.length ? BRAINS.map(function () { return []; }) : [[]];
    sel.adj.forEach(function (a) { groups[a.n.c || 0].push(a); });
    var ids = groups.map(function (_, i) { return i; }).filter(function (i) { return groups[i].length; }).sort(function (a, b) { return (a === sel.c ? -1 : 0) - (b === sel.c ? -1 : 0) || a - b; });
    if (!ids.length) return '<div><h3 class="lbl">' + L("Connections", "Conexiones") + '</h3><p class="empty">' + L("None.", "Ninguna.") + "</p></div>";
    // With several brains, one tab per brain with connections: they are seen one at a time.
    var tab = ids.indexOf(Number(S.tabC)) >= 0 && S.tabC !== null ? Number(S.tabC) : ids[0];
    var tabs = MULTI && ids.length > 1 ? '<div class="m3-tabs" role="tablist">' + ids.map(function (i) {
      return '<button type="button" role="tab" class="m3-tab' + on(i === tab) + '" aria-selected="' + (i === tab) + '" data-tab-c="' + i + '"' + (i === tab ? ' style="border-color:' + colorC(i) + '"' : "") + ">" + pointC(i) + esc(BRAINS[i].name) + '<span class="ct">' + groups[i].length + "</span></button>";
    }).join("") + "</div>" : "";
    return (tabs ? '<h3 class="lbl">' + L("Connections", "Conexiones") + '<span class="ct">' + num(sel.deg) + "</span></h3>" + tabs : "") + (tabs ? [tab] : ids).map(function (i) {
      var xs = groups[i].slice().sort(order), outside = MULTI && i !== sel.c;
      var exits = xs.filter(function (a) { return a.e.to === sel; }).length, enters = xs.length - exits;
      var title = !MULTI ? L("Connections", "Conexiones") : outside ? L("With ", "Con ") + BRAINS[i].name : L("In ", "En ") + BRAINS[i].name;
      var count = (tabs ? "" : xs.length + " · ") + [exits ? exits + (outside ? L(" to there", " hacia allá") : L(" outgoing", " salen")) : "", enters ? enters + (outside ? L(" from there", " desde allá") : L(" incoming", " llegan")) : ""].filter(Boolean).join(", ");
      var view = S.allItem[i] ? xs : xs.slice(0, CAP_GROUP);
      return '<div class="m3-group"' + (outside ? ' style="border-left-color:' + colorC(i) + '"' : "") + '><h3 class="lbl">' + (MULTI ? pointC(i) : "") + esc(title) + '<span class="ct">' + count + "</span></h3>" +
        view.map(function (a) {
          var va = a.e.to === sel, verb = verbTxt(a.e.verb);
          return row(a.n, (va ? verb + " →" : "← " + verb) + (outside && a.e.ev > 1 ? " ×" + a.e.ev : "") + (a.e.maybe ? L(" · probable", " · probable") : ""), outside && !tabs ? '<span class="mc" style="color:' + colorC(i) + ";border-color:" + colorC(i) + '">' + esc(BRAINS[i].name) + "</span>" : "");
        }).join("") +
        (xs.length > CAP_GROUP ? '<button type="button" class="btn" data-all-item="' + i + '">' + (S.allItem[i] ? L("Show less", "Ver menos") : L("Show all " + num(xs.length), "Ver las " + xs.length)) + "</button>" : "") + "</div>";
    }).join("");
  }
  /**
   * The "Connections" section of the card: a line with uses, connections and children (those of the point on the map), and folded,
   * with its figure in view, the end-to-end walk and the connections by brain. What cannot be shown
   * says why.
   */
  /** Why a component has no relation: nobody draws it in what is indexed. It says how a use is recognized and where to look. */
  function looseComponent(n) {
    // Plain text: missing() escapes it.
    var pkg = ((byId[n.id] || {}).at || {}).package, tag = "<" + n.name + " />";
    return L("Nothing indexed draws this component. A use is recognized when a file imports it by its package name" + (pkg ? " (" + pkg + ")" : "") + " and writes it as a tag (" + tag + ", or in the template of a single-file component). So either nobody uses it yet, or the repo that uses it isn't in this project, or it's drawn in a way the index doesn't read: check Fidelity for the file that should use it.",
      "Nada de lo indexado dibuja este componente. Un uso se reconoce cuando un archivo lo importa por el nombre de su paquete" + (pkg ? " (" + pkg + ")" : "") + " y lo escribe como etiqueta (" + tag + ", o en la plantilla de un componente de un solo archivo). Entonces: o todavía nadie lo usa, o el repo que lo usa no está en este proyecto, o se dibuja de una forma que el índice no lee: revisá Fidelidad del archivo que debería usarlo.");
  }
  /**
   * Pieces of the map that no relation joins to another one, by type (the same count flowbrain status gives). In a
   * healthy graph there are none, so they are said up front, with why and with every piece one click away.
   */
  function looseBox() {
    var by = {}, order = [];
    N.forEach(function (n) { if (n.adj.length) return; if (!by[n.type]) { by[n.type] = []; order.push(n.type); } by[n.type].push(n); });
    if (!order.length) return "";
    order.sort(function (a, b) { return by[b].length - by[a].length || (a < b ? -1 : 1); });
    var total = order.reduce(function (s, t) { return s + by[t].length; }, 0);
    var whole = order.some(function (t) { return by[t].length === counts[t]; });
    return '<div class="m3-box m3-loose"><span class="lbl">' + L("Pieces with no relation", "Piezas sin ninguna relación") + '<span class="ct">' + num(total) + "</span></span>" +
      '<p class="empty">' + L("Nothing in the graph joins them to another piece. A few can be real: something nobody uses yet. ", "Nada en el grafo las une a otra pieza. Algunas pueden ser reales: algo que todavía nadie usa. ") +
      (whole ? L("A whole type alone is almost always a reading rule of the index, not your project: report it. ", "Un tipo entero suelto casi siempre es una regla de lectura del índice, no tu proyecto: reportalo. ") : "") +
      L("Click one to see where it was read from; Fidelity says what the index could not read in that file.", "Hacé clic en una para ver de dónde se leyó; Fidelidad dice qué no pudo leer el índice en ese archivo.") + "</p>" +
      order.map(function (t) {
        var xs = by[t].slice().sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : 1; }), k = "loose-" + t;
        var view = S.allItem[k] ? xs : xs.slice(0, CAP_LOOSE);
        return '<div class="m3-loose-type"><span class="lbl">' + sw(t) + esc(TYPE[t].label) + '<span class="ct">' + (xs.length === counts[t] ? L("all " + num(xs.length), "las " + num(xs.length)) : L(num(xs.length) + " of " + num(counts[t]), num(xs.length) + " de " + num(counts[t]))) + "</span></span>" +
          view.map(function (n) { return row(n, MULTI ? BRAINS[n.c].name : ""); }).join("") +
          (xs.length > CAP_LOOSE ? '<button type="button" class="btn" data-all-item="' + esc(k) + '">' + (S.allItem[k] ? L("Show less", "Ver menos") : L("Show all " + num(xs.length), "Ver las " + num(xs.length))) + "</button>" : "") + "</div>";
      }).join("") + "</div>";
  }
  /**
   * Tables the index left out: they are in a description of the whole database and this code never queries them. They are
   * listed with why, where they were read and who does use one with that name, so nothing disappears in silence (dec. 384).
   */
  function leftOutBox() {
    return (D.leftOut || []).map(function (x) {
      var k = "leftout-" + x.c, view = S.allItem[k] ? x.tables : x.tables.slice(0, CAP_LOOSE), u = "unread-" + x.c, un = S.allItem[u] ? x.unread : x.unread.slice(0, CAP_LOOSE);
      var more = function (key, n) { return n > CAP_LOOSE ? '<button type="button" class="btn" data-all-item="' + esc(key) + '">' + (S.allItem[key] ? L("Show less", "Ver menos") : L("Show all " + num(n), "Ver las " + num(n))) + "</button>" : ""; };
      if (!x.tables.length) return "";
      return '<div class="m3-box m3-out"><span class="lbl">' + L("Tables left out", "Tablas que quedaron afuera") + (MULTI ? " · " + esc(BRAINS[x.c].name) : "") + '<span class="ct">' + num(x.tables.length) + "</span></span>" +
        '<p class="empty">' + L("They're in a file that describes the whole database, but this code never queries them, so they aren't part of its map. Next to each one, the brains that use a table with that name: the same name doesn't prove it's the same table.",
          "Están en un archivo que describe la base entera, pero este código no las consulta, así que no son parte de su mapa. Al lado de cada una, los cerebros que usan una tabla con ese nombre: que se llamen igual no prueba que sean la misma.") + "</p>" +
        view.map(function (t) { return '<div class="nb" title="' + esc(t[1]) + '"><span class="short">' + esc(t[0]) + '</span><span class="vb">' + (t[2].length ? L("used in ", "se usa en ") + t[2].map(function (i) { return esc(BRAINS[i].name); }).join(", ") : MULTI ? L("no indexed brain uses it", "ningún cerebro indexado la usa") : "") + "</span></div>"; }).join("") + more(k, x.tables.length) +
        (x.unread.length ? '<span class="lbl">' + L("Queries that couldn't be read", "Consultas que no se pudieron leer") + '<span class="ct">' + num(x.unread.length) + '</span></span><p class="empty">' +
          L("They get the table's name when they run, so one of the tables above may be used here. Check them, or run /flowbrain-study so an extractor says which tables they touch.", "Reciben el nombre de la tabla al ejecutarse, así que alguna de las de arriba puede usarse acá. Revisalas, o corré /flowbrain-study para que un extractor diga qué tablas tocan.") + "</p>" +
          un.map(function (e) { return "<code>" + esc(e) + "</code>"; }).join("") + more(u, x.unread.length) : "") + "</div>";
    }).join("");
  }
  function connectionsInMap(x) {
    var n = by[x.id];
    if (!n && x.type === "answer") return missing(L("On the 3D map it is said under its endpoint, with ↩.", "En el mapa 3D se dice debajo de su endpoint, con ↩."));
    if (!n) return missing(L("This piece has no point on the 3D map (its file isn't indexed as a node, or it's a table without a page): its uses and connections aren't counted.", "Esta pieza no tiene punto en el mapa 3D (su archivo no está indexado como nodo, o es una tabla sin página): no se cuentan sus usos ni sus conexiones."));
    var children = desc(n).length;
    var line = '<div class="tz-cnx">' + L("<b>" + num(n.use) + "</b>" + pl(n.use, " use", " uses") + " in code · <b>" + num(n.deg) + "</b>" + pl(n.deg, " connection", " connections") + " · <b>" + num(children) + "</b>" + pl(children, " child", " children"),
      "<b>" + n.use + "</b>" + (n.use === 1 ? " uso" : " usos") + " en código · <b>" + n.deg + "</b>" + (n.deg === 1 ? " conexión" : " conexiones") + " · <b>" + children + "</b>" + (children === 1 ? " hijo" : " hijos")) + "</div>";
    var rec;
    if (TZ) rec = missing(L("In traceability the end-to-end flow is the whole chain: it's below, by type of piece.", "En la trazabilidad, el recorrido de punta a punta es la cadena entera: está abajo, por tipo de pieza."));
    else if (n.type !== "feat" && n.type !== "screen" && n.type !== "endpoint") rec = missing(L("The end-to-end summary starts from a feature, a screen or an endpoint. For this piece, use Show full traceability.", "El recorrido resumido se arma desde una funcionalidad, una pantalla o un endpoint. Para esta pieza, usá Mostrar trazabilidad completa."));
    else {
      var r = walkOf(n);
      rec = r ? folded(L("End-to-end flow · ", "Recorrido de punta a punta · ") + r.count, r.html) : missing(L("Following the flow it reaches nothing: no call, read or write leaves it.", "Siguiendo el flujo no alcanza nada: ningún llamado, lectura ni escritura sale de ella."));
    }
    // The same figure as the line above: connected pieces (without repeating). If two pieces are joined by more than one
    // relation (calls and also reads), it says how many relations there are.
    var rels = n.adj.length > n.deg ? L(" (" + num(n.adj.length) + " relations)", " (" + num(n.adj.length) + " relaciones)") : "";
    var cnx = n.adj.length ? folded(L("Connections by brain · " + num(n.deg) + rels, "Conexiones por cerebro · " + num(n.deg) + rels), connectionsOf(n)) : missing(n.type === "component" ? looseComponent(n) : L("No relation in the graph joins it to another piece.", "Ninguna relación del grafo la une a otra pieza."));
    // Why this piece is where a line to another brain leaves from.
    var crossing = CROSS_FILE[n.id] ? missing(L("A call to another brain is written in this file: the line leaves from here, and the file stays on even with Files switched off.", "En este archivo está escrita una llamada a otro cerebro: la línea sale de acá, y el archivo queda prendido aunque Archivos esté apagado."))
      : NO_FILE[n.id] ? missing(L("Its line to another brain leaves from here because the file where the call is written is not a piece of the graph (it is not indexed as a node).", "Su línea a otro cerebro sale de acá porque el archivo donde está escrita la llamada no es una pieza del grafo (no está indexado como nodo)."))
      : "";
    return line + rec + cnx + crossing;
  }
  function ui() {
    var actual = presetCurrent();
    $("presets").innerHTML = '<span class="lbl">' + L("View", "Vista") + '</span>' + PRESETS.map(function (p) { return '<button type="button" class="chip' + on(actual === p[0]) + '" aria-pressed="' + (actual === p[0]) + '" data-preset="' + p[0] + '">' + L(p[1][0], p[1][1]) + "</button>"; }).join("");
    var nVis = N.filter(visible).length;
    $("m3-vis").textContent = L(num(nVis) + pl(nVis, " node", " nodes"), nVis + " nodos");
    $("m3-brains").innerHTML = MULTI ? BRAINS.map(function (c, i) {
      var v = !S.hiddenBrains[i];
      return '<button type="button" class="tg' + (v ? "" : " off") + '" aria-pressed="' + v + '" data-brain="' + i + '">' + pointC(i) + esc(c.name) + '<span class="ct">' + c.nodes + "</span></button>";
    }).join("") : "";
    var hasTypes = TYPES_PRESENT.some(function (t) { return !S.hiddenTypes[t[0]]; });
    $("m3-all").innerHTML = '<button type="button" class="chip" data-types="all">' + L("Turn all on", "Prender todo") + '</button><button type="button" class="chip' + on(!hasTypes) + '" data-types="none">' + L("Turn all off", "Apagar todo") + "</button>";
    $("m3-types").innerHTML = TYPES_PRESENT.map(function (t) {
      var v = !S.hiddenTypes[t[0]];
      return '<button type="button" class="tg' + (v ? "" : " off") + '" aria-pressed="' + v + '" data-type="' + t[0] + '">' + sw(t[0]) + esc(t[1]) + '<span class="ct">' + counts[t[0]] + "</span></button>";
    }).join("");
    var nHidden = Object.keys(S.hiddenIds).length;
    $("m3-hidden").innerHTML = nHidden ? '<button type="button" class="chip" data-show-hidden="1">' + L("Show " + num(nHidden) + pl(nHidden, " node", " nodes") + " hidden by hand", "Mostrar " + nHidden + " nodos ocultos a mano") + "</button>" : "";
    $("m3-verbs").innerHTML = VERBS.map(function (v) { var x = !S.hiddenVerbs[v]; return '<button type="button" class="chip' + on(x) + '" aria-pressed="' + x + '" data-verb="' + v + '">' + esc(verbTxt(v)) + "</button>"; }).join("");
    $("m3-size").innerHTML = seg("tam", [["usage", L("Code usage", "Uso en código")], ["deg", L("Connections", "Conexiones")], ["uni", L("Equal", "Igual")]], S.sizeMode);
    $("m3-group").innerHTML = seg("group", [["feat", L("Feature", "Funcionalidad")], ["svc", L("Service", "Servicio")], ["none", L("No groups", "Sin grupos")]], S.group);
    $("m3-label").innerHTML = seg("label", [["large", L("Large", "Grandes")], ["all", L("All", "Todas")], ["none", L("None", "Ninguna")]], S.labels);
    $("m3-scale-txt").textContent = S.scale.toFixed(1) + "×";
    var drag = $("m3-drag"), rot = $("m3-rot");
    drag.classList.toggle("on", S.dragChildren); drag.setAttribute("aria-pressed", S.dragChildren);
    rot.classList.toggle("on", S.rotating); rot.setAttribute("aria-pressed", S.rotating);
    var imp = $("m3-imp"); imp.classList.toggle("on", S.pulses); imp.setAttribute("aria-pressed", S.pulses);
    $("m3-int").disabled = !S.pulses;
    detail(); paintCode();
  }
  // Layers of the chain, from top to bottom (numbered by core).
  // Plural in both languages: they are columns and groups of pieces ("FEATURES 3"), the same as in English.
  var LAYERS_TZ = [["Features", "Funcionalidades"], ["Screens", "Pantallas"], ["Hooks and components", "Hooks y componentes"], ["Files", "Archivos"], ["Endpoints", "Endpoints"],
    ["Services and methods", "Servicios y métodos"], ["Queues and events", "Colas y eventos"], ["Tables", "Tablas"], ["External", "Externos"], ["Answer", "Respuesta"], ["Other", "Otros"]];
  var CAP_LAYER = 40;
  function gapTxt(t) {
    if (t === "no_method") return L("No method found that serves this endpoint.", "No se encontró el método que atiende este endpoint.");
    if (t === "unfinished") return L("Not implemented: all it does is fail saying so.", "Sin implementar: lo único que hace es fallar diciéndolo.");
    if (t === "truncated") return L("Its walk was cut by depth or number of steps: there may be more below.", "Su recorrido se cortó por profundidad o cantidad de pasos: abajo puede haber más.");
    if (t === "no_page") return L("Table found in the code without a page in the brain.", "Tabla que está en el código y no tiene página en el brain.");
    if (t.indexOf("outside_graph:") === 0) return L("Touches ", "Toca ") + t.slice(14) + L(", which isn't in the graph.", ", que no está en el grafo.");
    if (t.indexOf("unresolved_code:") === 0) return L("Call the parser could not resolve (the flow may continue there): ", "Llamada que el parser no resolvió (el recorrido puede seguir por ahí): ") + t.slice(20);
    if (t.indexOf("unresolved:") === 0) return L("HTTP call no endpoint serves: ", "Llamada HTTP que ningún endpoint atiende: ") + t.slice(11);
    return t;
  }
`
  + TRACE_VIEWS_JS +
  String.raw`
  /** The traceability set: the chain by piece type, with each step's brain and evidence, the gaps and what was left out. */
  function panelTrace() {
    var r = TZ.r, o = TZ.idx[TZ.id], ev = {};
    // Evidence of each element: its own (a step) or that of the edge joining it to the chain, on the origin side.
    r.edges.forEach(function (a) { if (a.ev && !ev[a.to]) ev[a.to] = a.ev; });
    r.edges.forEach(function (a) { if (a.ev && !ev[a.from]) ev[a.from] = a.ev; });
    var rows = {}, brainsIn = [], hops = r.edges.filter(function (a) { return a.crosses; }).length;
    r.nodes.forEach(function (x) {
      if (MULTI && brainsIn.indexOf(x.c) < 0) brainsIn.push(x.c);
      (rows[x.layer] = rows[x.layer] || []).push(x);
    });
    // The files the chain goes through: that is how the steps are seen on the map.
    var files = {}, nFile = 0;
    r.nodes.forEach(function (x) { if (x.type === "method" && x.file && by[x.file]) { if (!files[x.file]) { files[x.file] = { id: x.file, steps: 0, dist: x.dist, side: x.side }; nFile++; } files[x.file].steps++; } });
    var noMap = r.nodes.filter(function (x) { return !in3(x.id); }).length;
    var chip = function (c) { return MULTI ? '<span class="mc" style="color:' + colorC(c) + ";border-color:" + colorC(c) + '">' + esc(BRAINS[c].name) + "</span>" : ""; };
    var arrow = function (x) { return x.side === "up" ? "↑" : x.side === "down" ? "↓" : "●"; };
    var row = function (x) {
      var n3 = in3(x.id), e = x.ev || ev[x.id] || (byId[x.id] && byId[x.id].at && byId[x.id].at.evidence) || "";
      var sw0 = x.type === "method" ? sw(x.layer === 2 ? "component" : "svc") : sw(x.type);
      return '<button type="button" class="nb tz-row' + (x.id === TZ.card ? " on" : "") + '"' + (n3 || TZ.idx[x.id] ? ' data-tz="' + esc(x.id) + '"' : " disabled") + ' title="' + esc(x.id) + '">' + sw0 +
        '<span class="tz-txt"><span class="short">' + esc(x.name) + "</span>" + (e ? '<code class="tz-ev">' + esc(e) + "</code>" : '<span class="tz-ev">' + L("no evidence", "sin evidencia") + "</span>") + "</span>" +
        '<span class="vb" title="' + (x.side === "up" ? L("reaches it", "llega a él") : x.side === "down" ? L("it reaches", "llega desde él") : L("origin", "origen")) + '">' + arrow(x) + "</span>" + chip(x.c) + "</button>";
    };
    var layers = LAYERS_TZ.map(function (cp, i) {
      var xs = i === 3 ? (rows[3] || []).concat(Object.keys(files).map(function (k) { var a = files[k], n = by[k]; return { id: k, type: n.type, name: n.name, c: n.c, layer: 3, side: a.side, dist: a.dist, ev: L(a.steps + (a.steps === 1 ? " step" : " steps") + " of the chain", a.steps + (a.steps === 1 ? " paso" : " pasos") + " de la cadena") }; }).sort(function (a, b) { return a.dist - b.dist || (a.name < b.name ? -1 : 1); })) : rows[i] || [];
      if (!xs.length) return "";
      var view = TZ.allItem[i] ? xs : xs.slice(0, CAP_LAYER);
      return '<div class="m3-group tz-layer"><h3 class="lbl">' + esc(L(cp[0], cp[1])) + '<span class="ct">' + xs.length + "</span></h3>" + view.map(row).join("") +
        (xs.length > CAP_LAYER ? '<button type="button" class="btn" data-tz-all="' + i + '">' + (TZ.allItem[i] ? L("Show less", "Ver menos") : L("Show all " + num(xs.length), "Ver los " + xs.length)) + "</button>" : "") + "</div>";
    }).join("");
    var nameOf = function (id) { var x = TZ.idx[id]; return x ? x.name : id; };
    var viewH = TZ.allItem.h ? r.gaps : r.gaps.slice(0, CAP_LAYER);
    var gaps = r.gaps.length ? '<div class="m3-box tz-gaps"><span class="lbl">' + L("Gaps in the chain", "Huecos en la cadena") + '<span class="ct">' + r.gaps.length + "</span></span>" +
      viewH.map(function (h) { var n3 = in3(h.at); return '<button type="button" class="nb tz-row"' + (n3 || TZ.idx[h.at] ? ' data-tz="' + esc(h.at) + '"' : " disabled") + '><span class="tz-txt"><span class="short">' + esc(nameOf(h.at)) + '</span><span class="tz-gap">' + esc(gapTxt(h.text)) + "</span>" + (h.ev ? '<code class="tz-ev">' + esc(h.ev) + "</code>" : "") + "</span></button>"; }).join("") +
      (r.gaps.length > CAP_LAYER ? '<button type="button" class="btn" data-tz-all="h">' + (TZ.allItem.h ? L("Show less", "Ver menos") : L("Show all " + num(r.gaps.length), "Ver los " + num(r.gaps.length))) + "</button>" : "") + "</div>"
      : '<div class="m3-box tz-gaps"><span class="lbl">' + L("Gaps in the chain", "Huecos en la cadena") + '<span class="ct">0</span></span><p class="empty">' + L("None recorded: every HTTP call in the chain reaches an endpoint and every call between methods was resolved. What the index didn't read at all is in Fidelity.", "Ninguno registrado: cada llamada HTTP de la cadena llega a un endpoint y cada llamada entre métodos quedó resuelta. Lo que el índice no leyó, lo dice Fidelidad.") + "</p></div>";
    var cut = "";
    if (r.truncated) {
      var outside = Object.keys(r.truncated.outside).sort(function (a, b) { return r.truncated.outside[b] - r.truncated.outside[a]; }).map(function (t) { var k = r.truncated.outside[t], nm = t === "method" ? L(pl(k, "step", "steps"), pl(k, "paso", "pasos")) : TYPE[t] ? (k === 1 ? TYPE[t].one : TYPE[t].label).toLowerCase() : t; return k + " " + nm; }).join(", ");
      cut = '<p class="empty tz-cut">' + L("The chain is cut at the " + num(r.truncated.shown) + " pieces closest to the origin, out of " + num(r.truncated.total) + ". Left out: " + outside + ". Start from a piece further along to see that part.",
        "La cadena se corta en las " + num(r.truncated.shown) + " piezas más cercanas al origen, de " + num(r.truncated.total) + ". Quedaron afuera: " + outside + ". Arrancá desde una pieza más adelante para ver esa parte.") + "</p>";
    }
    var empty = r.nodes.length <= 1 ? '<p class="empty">' + L("No flow relation reaches this piece or leaves it: nothing in the graph calls it, draws it or reads it, and it doesn't call anything. If it should, check Fidelity for this file or feature.",
      "Ninguna relación de flujo llega a esta pieza ni sale de ella: nada del grafo la llama, la dibuja ni la lee, y ella no llama a nada. Si debería, revisá Fidelidad de su archivo o funcionalidad.") + "</p>" : "";
    // The brains in the direction of the jumps: first the one that calls others the most and receives the least.
    brainsIn = brainsInOrder(r);
    var path = MULTI && brainsIn.length ? '<div class="tz-path">' + brainsIn.map(function (c) { return '<span class="tz-brain" style="color:' + colorC(c) + ";border-color:" + colorC(c) + '">' + pointC(c) + esc(BRAINS[c].name) + "</span>"; }).join('<span class="tz-sig">→</span>') + "</div>" : "";
    return '<div class="m3-head"><div class="m3-type"><span class="sw" style="background:#F5B94A"></span><span class="lbl">' + L("Full traceability", "Trazabilidad completa") + "</span></div>" +
      '<h2 class="m3-name">' + (o && by[o.id] ? sw(o.type) + " " : "") + esc(o ? o.name : (window.caseBrain && window.caseBrain.name(TZ.id)) || TZ.id) + "</h2>" + (o ? "<code>" + esc(TZ.id) + "</code>" : '<p class="m3-summary">' + L("Use case: it starts in the code that meets its rules.", "Caso de uso: empieza en el código que cumple sus reglas.") + "</p>") +
      '<p class="m3-summary">' + L(num(r.nodes.length) + pl(r.nodes.length, " piece", " pieces") + (MULTI ? " in " + brainsIn.length + pl(brainsIn.length, " brain", " brains") + " · " + hops + pl(hops, " jump", " jumps") + " between brains" : "") + ". ↑ reaches it · ↓ it reaches.",
        num(r.nodes.length) + (r.nodes.length === 1 ? " pieza" : " piezas") + (MULTI ? " en " + brainsIn.length + (brainsIn.length === 1 ? " cerebro" : " cerebros") + " · " + num(hops) + (hops === 1 ? " salto" : " saltos") + " entre cerebros" : "") + ". ↑ llega a ella · ↓ llega desde ella.") + "</p>" + path + "</div>" +
      // The layers switched off in the diagram are not switched on here either: it says which and how to see them again (dec. 282).
      (MODE_TZ === "brains" && DG && DG.layerOff && Object.keys(DG.layerOff).length ? '<p class="m3-summary tz-marks">' + esc(L("Layers hidden in the Diagram (2D): ", "Capas ocultas en el Diagrama (2D): ") + Object.keys(DG.layerOff).map(layerTxt).join(", ") + L(". Their methods don't light up here either; the lines go through them. Turn them back on in the Diagram's Layers.", ". Sus métodos tampoco se prenden acá; las líneas pasan por encima. Se vuelven a prender en «Capas» del diagrama.")) + "</p>" : "") +
      (MODE_TZ === "brains" && TZ.mark && TZ.mark.size ? '<p class="m3-summary tz-marks">' + L("↩ what an endpoint answers with, with no table or service behind · ⚠ the file has a method that calls something only if it fails · ◆ endpoint with wrapping (middleware, guards…). Neither lights up as part of the flow: open the piece's card to see them.", "↩ con qué responde un endpoint, sin tabla ni servicio detrás · ⚠ el archivo tiene un método que llama algo solo si falla · ◆ endpoint con envoltura (middleware, guardas…). Ninguno se prende como parte del flujo: abrí la ficha de la pieza para verlos.") + "</p>" : "") +
      '<div class="tz-mode"><span class="lbl">' + L("Show", "Ver") + '</span><div class="seg">' + seg("tzmodo", [["diagram", L("Diagram (2D)", "Diagrama (2D)")], ["brains", L("In the brains (3D)", "En los cerebros (3D)")]], MODE_TZ) + "</div></div>" +
      '<div class="m3-actions"><button type="button" class="btn pri" data-action="tz-exit">' + L("Exit traceability", "Salir de la trazabilidad") + '</button><button type="button" class="btn" data-action="tz-frame">' + L("Frame the chain", "Encuadrar la cadena") + "</button></div>" +
      (TZ.card ? cardOf(TZ.card) : '<p class="empty">' + L("Click a piece of the chain (in the diagram, the map or the list) to see its card.", "Hacé clic en una pieza de la cadena (en el diagrama, el mapa o la lista) para ver su ficha.") + "</p>") +
      cut + empty + gaps + '<h3 class="lbl tz-chain">' + L("The chain, by type of piece", "La cadena, por tipo de pieza") + "</h3>" + layers +
      (noMap ? '<p class="empty">' + L(num(noMap) + pl(noMap, " piece of the chain has", " pieces of the chain have") + " no point on the map (their file isn't indexed as a node, or it's a table without a page): they're only listed here.",
        noMap + " piezas de la cadena no tienen punto en el mapa (su archivo no está indexado como nodo, o es una tabla sin página): solo se listan acá.") + "</p>" : "");
  }
  function detail() {
    var sel = S.selId ? by[S.selId] : null, root = $("m3-detail");
    if (TZ) { root.innerHTML = panelTrace(); return; }
    if (!sel && MULTI) {
      // One block per brain: what it has, with its switch, and what travels between them.
      var blocks = BRAINS.map(function (c, i) {
        var byType = {};
        N.forEach(function (n) { if (n.c === i) byType[n.type] = (byType[n.type] || 0) + 1; });
        var v = !S.hiddenBrains[i];
        return '<div class="m3-brain"><h3>' + pointC(i) + esc(c.name) + "</h3><p>" + L(num(c.nodes) + pl(c.nodes, " node", " nodes") + (c.unreviewed ? " · indexed without review" : ""), c.nodes + " nodos" + (c.unreviewed ? " · indexado sin revisión" : "")) + "</p>" +
          TYPES.filter(function (t) { return byType[t[0]]; }).map(function (t) { return '<div class="nb">' + sw(t[0]) + '<span class="short">' + esc(t[1]) + '</span><span class="vb">' + byType[t[0]] + "</span></div>"; }).join("") +
          '<div class="m3-actions"><button type="button" class="btn' + on(v) + '" aria-pressed="' + v + '" data-brain="' + i + '">' + (v ? L("Turn off", "Apagar") : L("Turn on", "Prender")) + '</button><button type="button" class="btn" data-focus-brain="' + i + '">' + L("Focus", "Enfocar") + "</button></div></div>";
      }).join("");
      var travelRow = function (x) {
        return '<div class="nb"><span class="short">' + esc(x.from) + " → " + esc(x.toward) + '</span><span class="vb">' + L((x.calls ? num(x.calls) + pl(x.calls, " call", " calls") : "no calls") + (x.origin === "model" ? " · declared by a model" : ""), (x.calls ? num(x.calls) + (x.calls === 1 ? " llamada" : " llamadas") : "sin llamadas") + (x.origin === "model" ? " · lo declaró un modelo" : "")) + "</span></div>";
      };
      var travels = (D.connections || []).filter(function (x) { return x.declared; }).map(travelRow).join("");
      // What nobody confirmed goes apart, with why it is there, from which line and how to settle it (dec. 382).
      var maybes = (D.connections || []).filter(function (x) { return !x.declared; });
      if (maybes.length) travels += '<span class="lbl m3-maybe">' + L("Probable, not confirmed", "Probable, sin confirmar") + '<span class="ct">' + num(maybes.length) + "</span></span>" +
        '<p class="empty">' + L("No declared connection says these calls go there: that brain is just the only indexed one with the same method and path. The right service may not be indexed. They're drawn as dotted lines. To settle them, run /flowbrain-index: it checks each one and asks you.",
          "Ninguna conexión declarada dice que estas llamadas vayan ahí: ese cerebro es solo el único indexado con el mismo método y la misma ruta. Puede que el servicio correcto no esté indexado. Se dibujan con línea de puntos. Para resolverlas, corré /flowbrain-index: revisa cada una y te pregunta.") + "</p>" +
        maybes.map(function (x) { return travelRow(x) + (x.examples || []).slice(0, 1).map(function (e) { return "<code>" + esc(e.evidence) + "</code>"; }).join(""); }).join("");
      root.innerHTML = '<div class="m3-empty"><h2 class="lbl">' + L("Brains", "Cerebros") + "</h2><p>" + L("Each brain is a group of repos. The golden lines are calls from one brain to another.", "Cada cerebro es un grupo de repos. Las líneas doradas son llamadas de un cerebro a otro.") + "</p>" + blocks +
        '<div class="m3-box"><span class="lbl">' + L("What travels between brains", "Qué viaja entre cerebros") + "</span>" + (travels || '<p class="empty">' + L("Nothing: communication isn't active or no calls were detected.", "Nada: no hay comunicación activa o no se detectaron llamadas.") + "</p>") + "</div>" + looseBox() + leftOutBox() + "</div>";
      return;
    }
    if (!sel) {
      var top = N.filter(function (n) { return n.type === "table" || n.type === "endpoint" || n.type === "feat"; }).sort(function (a, b) { return b.use - a.use || (a.id < b.id ? -1 : 1); }).slice(0, 6);
      root.innerHTML = '<div class="m3-empty"><h2 class="lbl">' + L("Detail", "Detalle") + "</h2><p>" + L("Click a point to see what it is, how much the code uses it and what it connects to.", "Hacé clic en un punto para ver qué es, cuánto se usa en el código y con qué se conecta.") + "</p>" +
        '<div class="m3-box"><span class="lbl">' + L("Most used", "Más usados") + "</span>" + top.map(function (n) { return row(n, L(num(n.use) + pl(n.use, " use", " uses"), n.use + " usos")); }).join("") + "</div>" + looseBox() + leftOutBox() + "</div>";
      return;
    }
    // Map header (the only thing that changes compared to the trace) and the single card of the piece.
    root.innerHTML =
      '<div class="m3-head"><div class="m3-type"><span class="lbl">' + L("On the map", "En el mapa") + "</span>" + (sel.pin ? '<span class="m3-pinned">' + L("Pinned", "Fijado") + "</span>" : "") + "</div>" +
      '<div class="m3-actions"><button type="button" class="btn" data-action="focus">' + L("Focus", "Enfocar") + "</button>" +
      '<button type="button" class="btn' + on(S.isolate) + '" aria-pressed="' + S.isolate + '" data-action="iso">' + L("Isolate", "Aislar") + "</button>" +
      '<button type="button" class="btn" data-action="sep">' + L("Separate from the rest", "Separar del resto") + '</button><button type="button" class="btn" data-action="hide">' + L("Hide", "Ocultar") + "</button>" +
      (NO_TZ[sel.type] ? "" : '<button type="button" class="btn pri wide" data-action="tz">' + L("Show full traceability", "Mostrar trazabilidad completa") + "</button>") +
      (sel.pin ? '<button type="button" class="btn wide" data-action="unpin">' + L("Back to its place", "Volver a su lugar") + "</button>" : "") + "</div></div>" +
      cardOf(sel.id);
  }
  function results() {
    var q = S.query.trim().toLowerCase(), r = $("m3-res");
    if (!q) { r.innerHTML = ""; r.classList.add("hidden"); return; }
    // All the matches, the most used first: 6 are shown and the rest with "See all N" (never a silent cut).
    var xs = N.filter(function (n) { return n.name.toLowerCase().indexOf(q) >= 0 || n.id.toLowerCase().indexOf(q) >= 0; }).sort(function (a, b) { return b.use - a.use || (a.id < b.id ? -1 : 1); });
    var view = S.allRes ? xs : xs.slice(0, 6);
    var mark = function (n) { return MULTI ? '<span class="mc" style="color:' + colorC(n.c) + ";border-color:" + colorC(n.c) + '">' + esc(BRAINS[n.c].name) + "</span>" : ""; };
    r.innerHTML = xs.length ? '<p class="m3-res-count">' + L(num(xs.length) + pl(xs.length, " match", " matches"), num(xs.length) + (xs.length === 1 ? " coincidencia" : " coincidencias")) + "</p>" + view.map(function (n) { return row(n, TYPE[n.type].one, mark(n)); }).join("") +
      (xs.length > 6 ? '<button type="button" class="btn" data-all-res="1">' + (S.allRes ? L("Show less", "Ver menos") : L("Show all " + num(xs.length), "Ver las " + num(xs.length))) + "</button>" : "")
      : '<p class="empty">' + L("Nothing in the map is called «" + esc(S.query.trim()) + "». Turned-off types are searched too; if it should be here, check Unassigned or Fidelity for its file.", "Nada del mapa se llama «" + esc(S.query.trim()) + "». Se busca también en los tipos apagados; si debería estar, revisá Sin asociar o Fidelidad de su archivo.") + "</p>";
    r.classList.remove("hidden");
  }

  // The detail panel widens by dragging its edge; the width is remembered in this browser.
  (function () {
    var asa = $("m3-handle"), app = document.getElementById("app");
    if (!asa) return;
    var put = function (w) { app.style.setProperty("--right", Math.round(Math.max(260, Math.min(window.innerWidth * 0.6, w))) + "px"); };
    try { var previous = Number(localStorage.getItem("flowbrain-m3-right")); if (previous) put(previous); } catch (e) { /* sin almacenamiento */ }
    var move = function (ev) { put(app.getBoundingClientRect().right - ev.clientX); ev.preventDefault(); };
    var drop = function () {
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", drop); asa.classList.remove("on");
      try { localStorage.setItem("flowbrain-m3-right", String(parseInt(app.style.getPropertyValue("--right"), 10) || 0)); } catch (e) { /* sin almacenamiento */ }
    };
    asa.addEventListener("pointerdown", function (ev) { asa.classList.add("on"); window.addEventListener("pointermove", move); window.addEventListener("pointerup", drop); ev.preventDefault(); });
    asa.addEventListener("dblclick", function () { app.style.removeProperty("--right"); drop(); });
    // With the keyboard: arrows left and right (←: wider, the edge goes left), Home returns to the original width.
    asa.addEventListener("keydown", function (ev) {
      var w = parseInt(app.style.getPropertyValue("--right"), 10) || app.querySelector(".m3-right").offsetWidth;
      if (ev.key === "ArrowLeft") put(w + 30); else if (ev.key === "ArrowRight") put(w - 30); else if (ev.key === "Home") app.style.removeProperty("--right"); else return;
      ev.preventDefault(); drop();
    });
  })();

  // The left panel folds to see the whole map: the button hides it and the canvas takes the width (it resizes
  // by itself on each frame); when folded, hovering over the edge or the button, or giving it focus, peeks it over the canvas
  // without moving anything, and it goes away again on leaving. The button again pins it. It is remembered in this browser; Ctrl/⌘+B toggles.
  var panelLeft = (function () {
    var app = document.getElementById("app"), btn = $("m3-left-btn"), left = $("m3-left"), border = $("m3-border");
    if (!btn || !left) return { relabel: function () {} };
    var fixed = true, above = { btn: false, left: false, border: false }, timer = 0, silence = false;
    // Without a choice of their own, a narrow window starts with it folded: with both panels the map had no room.
    try { var was = localStorage.getItem("flowbrain-m3-left"); fixed = was ? was !== "folded" : !(window.innerWidth <= 1180); } catch (e) { /* sin almacenamiento */ }
    // Focus counts if it is in the panel or if it reached the button by keyboard (a click also leaves it focus).
    var visible = function (el) { try { return el.matches(":focus-visible"); } catch (e) { return true; } };
    var withFocus = function () { var a = document.activeElement; return !!a && (left.contains(a) || (a === btn && visible(btn))); };
    var peeking = function () { return !fixed && app.classList.contains("left-peek"); };
    function relabel() {
      btn.setAttribute("aria-expanded", String(fixed || peeking()));
      var txt = fixed ? L("Hide the side panel (Ctrl+B)", "Ocultar el panel lateral (Ctrl+B)") : L("Pin the side panel (Ctrl+B)", "Fijar el panel lateral (Ctrl+B)");
      btn.setAttribute("aria-label", txt); btn.title = txt;
      btn.classList.toggle("on", fixed);
    }
    function paint() { app.classList.toggle("left-folded", !fixed); if (fixed) app.classList.remove("left-peek"); relabel(); }
    function peek() { clearTimeout(timer); if (fixed || silence) return; app.classList.add("left-peek"); relabel(); }
    function leaveThen() {
      clearTimeout(timer);
      timer = setTimeout(function () {
        if (fixed || above.btn || above.left || above.border || withFocus()) return;
        app.classList.remove("left-peek"); relabel();
      }, 280);
    }
    function toggle() {
      fixed = !fixed;
      try { localStorage.setItem("flowbrain-m3-left", fixed ? "fixed" : "folded"); } catch (e) { /* sin almacenamiento */ }
      // Just folded with the mouse or focus over it: it does not peek until the pointer leaves and the focus goes away.
      app.classList.remove("left-peek"); silence = !fixed;
      paint();
    }
    [["btn", btn], ["left", left], ["border", border]].forEach(function (pair) {
      if (!pair[1]) return;
      pair[1].addEventListener("mouseenter", function () { above[pair[0]] = true; if (pair[0] !== "left" || peeking()) peek(); });
      pair[1].addEventListener("mouseleave", function () { above[pair[0]] = false; if (pair[0] === "btn") silence = false; leaveThen(); });
    });
    btn.addEventListener("click", toggle);
    btn.addEventListener("focus", function () { if (visible(btn)) peek(); });
    btn.addEventListener("blur", function () { if (!above.btn) silence = false; leaveThen(); });
    left.addEventListener("focusin", peek);
    left.addEventListener("focusout", leaveThen);
    // Escape closes the peeking panel and returns focus to the button.
    left.addEventListener("keydown", function (ev) { if (ev.key === "Escape" && peeking()) { silence = true; btn.focus(); app.classList.remove("left-peek"); relabel(); ev.stopPropagation(); } });
    document.addEventListener("keydown", function (ev) {
      if (!(ev.ctrlKey || ev.metaKey) || ev.altKey || ev.shiftKey || (ev.key !== "b" && ev.key !== "B") || !canvas.offsetParent) return;
      ev.preventDefault();
      if (fixed && left.contains(document.activeElement)) btn.focus();
      toggle();
    });
    paint();
    return { relabel: relabel };
  })();

  document.getElementById("app").addEventListener("click", function (ev) {
    var b = ev.target.closest ? ev.target.closest("button, a") : null;
    if (!b || b.tagName === "A") return;
    var d = b.dataset, sel = S.selId ? by[S.selId] : null;
    if (d.action === "request" && b.closest("#m3-detail")) { if (window.requestBrain) window.requestBrain.add(d.type, d.k); ui(); return; }
    if ((d.tz || d.tzGo) && TZ) {
      var iz = d.tz || d.tzGo, nz = in3(iz);
      if (TZ.idx[iz] || by[iz] || cardPiece(iz)) chooseInTrace(iz);
      if (MODE_TZ === "diagram") centerIn(iz, false); else if (nz) { TZ.hov = nz; focus(nz); }
      return;
    }
    if (d.tzAll) { TZ.allItem[d.tzAll] = !TZ.allItem[d.tzAll]; ui(); return; }
    if (d.allTables) { S.allTables = !S.allTables; ui(); return; }
    if (d.tzmodo && TZ) {
      if (d.tzmodo !== MODE_TZ) { MODE_TZ = d.tzmodo; viewDiagram(MODE_TZ === "diagram"); if (MODE_TZ === "brains") { frame(); TZ.re = T + 45; } }
      ui(); return;
    }
    // In the trace, a piece chosen from the card (its connections) opens its card without leaving the chain.
    if (d.pick && TZ && b.closest("#m3-detail")) { chooseInTrace(d.pick); if (MODE_TZ === "diagram") centerIn(d.pick, false); return; }
    if (d.pick) { goTo(d.pick); if (b.closest("#m3-res")) { S.query = ""; $("m3-find").value = ""; results(); } return; }
    if (d.brain) { S.hiddenBrains[d.brain] = !S.hiddenBrains[d.brain]; updateActive(); rearrange(0.3); }
    else if (d.tabC) S.tabC = d.tabC;
    else if (d.allItem) S.allItem[d.allItem] = !S.allItem[d.allItem];
    else if (d.focusBrain) { var fc = Number(d.focusBrain); cam.goal = { x: OX[fc], y: OY[fc], z: OZ[fc], dist: Math.max(600, (BRS[fc] || 260) * 3.1) }; }
    else if (d.types) { S.shownIds = {}; TYPES.forEach(function (t) { S.hiddenTypes[t[0]] = d.types === "none"; }); updateActive(); rearrange(0.3); }
    else if (d.type) { N.forEach(function (x) { if (x.type === d.type) delete S.shownIds[x.id]; }); S.hiddenTypes[d.type] = !S.hiddenTypes[d.type]; showCrossFiles(); updateActive(); rearrange(0.3); }
    else if (d.verb) { S.hiddenVerbs[d.verb] = !S.hiddenVerbs[d.verb]; buildSprings(); }
    else if (d.showHidden) { S.hiddenIds = {}; updateActive(); }
    else if (d.tam) S.sizeMode = d.tam;
    else if (d.label) S.labels = d.label;
    else if (d.group) { S.group = d.group; setParents(d.group); updateActive(); dropAll(); }
    else if (d.action === "explode") splitGroups();
    else if (d.action === "relayout") { OX.forEach(function (_, c) { moveBrain(c, OX0[c] - OX[c], -OY[c], OZ0[c] - OZ[c]); }); dropAll(); }
    else if (d.action === "recenter") recenter();
    else if (d.action === "drag") S.dragChildren = !S.dragChildren;
    else if (d.action === "rot") S.rotating = !S.rotating;
    else if (d.action === "imp") S.pulses = !S.pulses;
    else if (d.action === "sep" && sel) split(sel);
    else if (d.action === "focus" && sel) focus(sel);
    else if (d.action === "iso") { computeIso(); S.isolate = !S.isolate; }
    else if (d.action === "hide" && sel) { S.hiddenIds[sel.id] = true; S.selId = null; S.isolate = false; computePath(null); updateActive(); }
    else if (d.action === "unpin" && sel) { [sel].concat(desc(sel)).forEach(function (n) { n.pin = false; }); rearrange(0.6); }
    else if (d.action === "close") { S.selId = null; S.isolate = false; NO_TRACE.code = null; computePath(null); }
    else if (d.action === "tz" && sel) { enterTrace(sel.id); return; }
    else if (d.action === "tz-exit") { exitTrace(); return; }
    else if (d.action === "tz-frame") frame();
    else if (d.action === "tz-card-close" && TZ) { TZ.card = null; TZ.code = null; markDiagram(); }
    else if (d.action === "tz-code" || d.action === "tz-code-ev") {
      // The card's piece: the one chosen in the trace or, without a trace, the one chosen on the map.
      var fid = TZ ? TZ.card : S.selId, xf = fid ? tz().idx[fid] || cardPiece(fid) : null;
      if (xf && d.action === "tz-code") viewCode(xf); else if (xf && d.ev) viewCode({ c: xf.c, type: "method", ev: d.ev });
      return;
    }
    else if (d.action === "tz-from" && TZ && TZ.card) { enterTrace(TZ.card); return; }
    else if (d.action === "tz-filter" && TZ && TZ.card) TZ.filter = { table: TZ.card, method: d.m || null };
    else return;
    ui();
  });
  // Hovering over a step in the list marks it on the map (ring and name); clicking also focuses it.
  $("m3-detail").addEventListener("mouseover", function (ev) { if (!TZ) return; var b = ev.target.closest ? ev.target.closest("[data-tz]") : null; TZ.hov = b ? in3(b.dataset.tz) : null; });
  $("m3-detail").addEventListener("mouseleave", function () { if (TZ) TZ.hov = null; });
  document.addEventListener("keydown", function (ev) { if (ev.key === "Escape" && TZ && canvas.offsetParent && !appEl.classList.contains("solo") && !(ev.target && ev.target.id === "ch-code-note")) exitTrace(); });
  (function () {
    var st = document.createElement("style");
    st.textContent = ".tz-row{align-items:flex-start;min-height:40px}.tz-row.on{background:var(--sel-bg)}.tz-row[disabled]{cursor:default;opacity:.75}.tz-row .sw{margin-top:5px}" +
      ".tz-txt{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}.tz-ev{font:400 11px ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--soft);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}" +
      ".tz-gap{font:400 12px var(--sans);color:var(--attention);white-space:normal;overflow-wrap:anywhere}.tz-row .vb{margin-top:3px}.tz-row .mc{margin-top:2px}" +
      ".tz-path{display:flex;flex-wrap:wrap;align-items:center;gap:6px}.tz-brain{display:inline-flex;align-items:center;gap:6px;padding:2px 9px;border:1px solid;border-radius:999px;font:600 11px var(--sans)}" +
      ".tz-mode{display:flex;align-items:center;gap:10px}.tz-mode .seg{flex:1}" +
      ".tz-sig{color:var(--soft)}.tz-cut{border-left:2px solid var(--attention);padding-left:8px}.tz-gaps{border-color:var(--attention-border)}" + ` + JSON.stringify(TRACE_CSS) + String.raw`;
    document.head.appendChild(st);
  })();
  $("presets").addEventListener("click", function (ev) {
    var b = ev.target.closest("button");
    if (!b) return;
    var p = PRESETS.filter(function (x) { return x[0] === b.dataset.preset; })[0];
    TYPES.forEach(function (t) { S.hiddenTypes[t[0]] = !!p[2] && p[2].indexOf(t[0]) < 0; });
    showCrossFiles(); updateActive(); rearrange(0.3); ui();
  });
  $("m3-find").addEventListener("input", function (ev) { S.query = ev.target.value; S.allRes = false; results(); });
  $("m3-res").addEventListener("click", function (ev) { var b = ev.target.closest ? ev.target.closest("[data-all-res]") : null; if (b) { S.allRes = !S.allRes; results(); } });
  $("m3-find").addEventListener("keydown", function (ev) { var b = $("m3-res").querySelector("button"); if (ev.key === "Enter" && b) b.click(); });
  $("m3-scale").addEventListener("input", function (ev) { S.scale = parseFloat(ev.target.value); $("m3-scale-txt").textContent = S.scale.toFixed(1) + "×"; });
  $("m3-lines").addEventListener("input", function (ev) { S.lines = parseFloat(ev.target.value) / 100; $("m3-lines-txt").textContent = ev.target.value + "%"; });
  if (!MULTI) $("m3-lines-sec").hidden = true;
  $("m3-int").addEventListener("input", function (ev) { S.intensity = parseFloat(ev.target.value) / 100; $("m3-int-txt").textContent = ev.target.value + "%"; });
  ui();
  // On changing language: the type names and all the panels (the canvas repaints itself on every frame).
  if (window.brainI18n) window.brainI18n.onChange(function () { relabel(); if (TZ) { nameAnswers(TZ.r); TZ.mark = marks3D(TZ.r); TZ.gives = answers3D(TZ.r); } ui(); results(); panelLeft.relabel(); });

  // ---------- The map inside another screen ----------
  // The same map and the same trace, drawn inside a page: there is one, and it moves to where it is seen. "hero" is only the
  // brains (Home); "solo" is a piece's trace with its card. Whoever embeds it calls release() before repainting its page.
  var appEl = document.getElementById("app"), SLOT = null, HERO = null;
  var refit = function () { if (TZ && MODE_TZ === "diagram" && DG && DG.svg && DG.svg.clientWidth) { buildDiagram(); adjustDiagram(); } };
  if (typeof ResizeObserver !== "undefined" && canvas.parentElement) { var WAS = 0; new ResizeObserver(function () { var w = canvas.parentElement.clientWidth; if (Math.abs(w - WAS) > 4) { WAS = w; requestAnimationFrame(refit); } }).observe(canvas.parentElement); }
  function embed(host, o) {
    release();
    if (!host || !appEl || !appEl.parentNode) return false;
    if (!SLOT) { SLOT = document.createComment("map"); appEl.parentNode.insertBefore(SLOT, appEl); }
    host.appendChild(appEl);
    appEl.classList.remove("hidden"); appEl.classList.add(o.mode);
    HERO = o.pick || null; MARKED = o.marks || null; MARKTEXT = o.markText || "";
    showMap();
    if (o.id) {
      MODE_TZ = "diagram"; enterTrace(o.id);
      if (!TZ || TZ.id !== o.id) { release(); return false; }
      // code: with the code in the card. card: the piece it opens on, if the chain has it.
      TZ.codeOn = !!o.code;
      if (o.code || o.card) chooseInTrace(o.card && TZ.idx[o.card] ? o.card : o.id);
    }
    else if (TZ) exitTrace();
    if (o.mode === "hero") { S.selId = null; computePath(null); S.rotating = !(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches); recenter(); }
    return true;
  }
  function release() {
    HERO = null;
    if (!SLOT || appEl.parentNode === SLOT.parentNode) return;
    SLOT.parentNode.insertBefore(appEl, SLOT.nextSibling);
    appEl.classList.add("hidden"); appEl.classList.remove("hero"); appEl.classList.remove("solo");
    MARKED = null;
    if (TZ) exitTrace(true);
  }
  // The page that holds it was drawn again: the same drawing, as it was, to its new place. False: it is not out.
  function move(host) {
    if (!host || !SLOT || appEl.parentNode === SLOT.parentNode) return false;
    host.appendChild(appEl);
    return true;
  }
  function showMap() { if (!running) { running = true; loop(); } }
  // A brain's color, by its number or name: the same as the 3D map on every screen.
  var brainColor = function (v) { var i = typeof v === "number" || /^\d+$/.test(String(v)) ? Number(v) : BRAINS.map(function (c) { return c.name; }).indexOf(String(v)); return i >= 0 && MULTI ? colorC(i) : ""; };
  window.viewerBrain = { D: D, byId: byId, esc: esc, color: color, brainColor: brainColor, focus: function (id) { showMap(); goTo(id); }, showMap: showMap, embed: embed, move: move, release: release, refit: refit,
    // Only one brain in view (-1: all of them).
    onlyBrain: function (i) { var was = JSON.stringify(S.hiddenBrains); S.hiddenBrains = {}; if (i >= 0) BRAINS.forEach(function (c, j) { if (j !== i) S.hiddenBrains[j] = true; }); if (JSON.stringify(S.hiddenBrains) !== was) { updateActive(); rearrange(0.3); ui(); } },
    labelOf: function (t) { return TYPE[t] || null; },
    // With "mode" ("diagram" or "brains") it opens the trace in that view; if the piece has no chain, it stays chosen on the map.
    openTrace: function (id, mode) {
      showMap();
      if (mode === "diagram" || mode === "brains") MODE_TZ = mode;
      enterTrace(id);
      if ((!TZ || TZ.id !== id) && by[id]) goTo(id);
    }, traceOf: traceFrom, exitTraceability: exitTrace,
    // What the traceability set switches on in the 3D map (node ids and number of lines), to inspect it.
    traceActive: function () { return TZ ? { origin: TZ.id, pieces: Array.from(TZ.ns).map(function (n) { return n.id; }).sort(), lines: TZ.es.length } : null; } };
})();
`;
