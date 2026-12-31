import { cmp } from "./canonical.js";
import { viewerSymbols, type ViewerCode } from "./engine/code.js";
import type { Context } from "./engine/context.js";
import { QueryError, normalize } from "./engine/tools.js";
import { answerText, IS_TEST, type Card, type Step, type StepAnswer } from "./features.js";
import type { EndpointWrapper, Graph } from "./schema.js";
import { layerOf, countByLayer, NO_LAYER, type Layer } from "./layers.js";

/**
 * Full traceability of a node: the end-to-end chain that passes through it, in both directions and only over flow
 * relations. Upwards, who reaches it (feature → screen → hook or component → method that calls); downwards, where it goes
 * (endpoint → method that serves it → the ones it calls → table, queue or external), crossing brains over HTTP, events
 * or queues. The two directions never mix: what was reached going up is not expanded going down (it would be the other
 * screen of the same feature, a lateral neighbor), and a service reached is not expanded (it would be everything the
 * service does).
 *
 * The steps of the walks (methods, hooks) enter as nodes of their own (`m:<file>#<symbol>`), so the chain of a table goes
 * up through the methods that really touch it and not through the whole file. Every edge carries its evidence
 * `repo:path#Ln`.
 *
 * Plain JavaScript inside `String.raw` (no backticks or `${`): the viewer (3D Map) embeds it and the MCP and the tests
 * evaluate it, so there is a single implementation.
 */

/** What the flow network needs: the graph (with ids as its user sees them), the cards and the cross-brain traces. */
export interface NetworkEntry {
  /** `wraps`: on an endpoint, its wrapping (middleware, guards, validation…), in order (node attribute). */
  nodes: Array<{ id: string; type: string; c?: string | number | null; name?: string; file?: string | null; wraps?: EndpointWrapper[] | null }>;
  /**
   * s: from, h: to, v: verb, ev: evidence, p: endpoint (if the edge goes to a service through an endpoint), col: the
   * columns it reads or writes (a table access, if known).
   */
  edges: Array<{ s: string; h: string; v: string; ev?: string | null; p?: string | null; col?: string[] | null }>;
  cards?: Array<Pick<Card, "id" | "walks"> & { screens?: Array<{ id: string; walk: { steps: Step[]; truncated?: true } }> }>;
  /** Cross-brain traces (`crossTraces`), with ids already prefixed. */
  cross?: { screens: Record<string, { steps: Step[] }>; backs: Record<string, { steps: Step[]; truncated?: true }> };
  /**
   * Unresolved calls (drift, and in the MCP also those of the index): `pref` is the brain prefix (`web/`, or empty with a
   * single one); `type` that of the gap (`unresolved` by default; `other_brain` if another brain serves it).
   */
  gaps?: Array<{ pref: string; ev: string; text: string; type?: string }>;
  /**
   * Calls between symbols of the code index. Only the code no walk reaches uses them (a script, a job, a library's
   * function): without them its trace was the file alone. `file` with its brain's prefix.
   */
  code?: Array<{ from: CodePoint; to: CodePoint; line: number }>;
  /** The architecture layer of each file (with prefix), for the pieces that come from `code`. */
  layers?: Record<string, string>;
  /** Calls to another brain, from the file (and the function) where they are written. `ev` without prefix. */
  fileCalls?: Array<{ from: CodePoint; endpoint: string; ev: string }>;
  /** Several brains: ids carry `brain/` and the evidence of a step is located with the prefix of its owner. */
  multi?: boolean;
}

/** A function of the code: its file, its name (`null`: outside any function) and the line where it starts. */
export interface CodePoint {
  file: string;
  symbol: string | null;
  line: number;
}

export const FLOW_NETWORK_JS = String.raw`function flowNetwork(d) {
  var typeById = {}, brainById = {}, nameById = {}, fileById = {};
  d.nodes.forEach(function (n) { typeById[n.id] = n.type; brainById[n.id] = n.c === undefined ? null : n.c; nameById[n.id] = n.name || n.id; if (n.file) fileById[n.id] = n.file; });
  // Wrapping (wraps): what runs before or around each endpoint's handler is not a flow edge. It is kept per endpoint
  // (wrapsById) and, the other way around, per method with its code ("m:" + symbol) and per file (wrappedVia), so the
  // trace of a middleware says which endpoints it wraps.
  var wrapsById = {}, wrappedVia = {};
  d.nodes.forEach(function (n) {
    if (!n.wraps || !n.wraps.length) return;
    var p0 = d.multi && n.id.indexOf("/") > 0 ? n.id.slice(0, n.id.indexOf("/") + 1) : "";
    wrapsById[n.id] = n.wraps;
    n.wraps.forEach(function (w) {
      var ks = w.symbol ? ["m:" + p0 + w.symbol, p0 + w.symbol.split("#")[0]] : [];
      ks.forEach(function (k) {
        var l = wrappedVia[k] = wrappedVia[k] || [];
        var x = l.filter(function (y) { return y.name === w.name && y.ev === w.evidence; })[0];
        if (!x) l.push(x = { name: w.name, role: w.role, ev: w.evidence, symbol: w.symbol, endpoints: [] });
        if (x.endpoints.indexOf(n.id) < 0) x.endpoints.push(n.id);
      });
    });
  });
  var leaves = {}, enters = {}, methodById = {}, byFile = {}, methodsByFile = {}, gaps = {}, edgeByKey = {}, answers = {};
  // Error path (on_failure): what each step calls only if something fails is not a flow edge. It is kept apart, per step
  // (onFailure), and the other way around, per handler (failureOf) and per handler file (failureByFile).
  var onFailure = {}, failureOf = {}, failureByFile = {};
  // The walks as stacks of ids (mids and levels): where each path really goes. A shared method (a generic executor) joins
  // the edges of all its callers; the stacks say which caller goes with which callee.
  var recs = [];
  // Each edge of a walk remembers its owners (the endpoints or screens whose walk uses it): a shared method (a generic
  // executor, an adapter) joins the edges of all of them, and going down from an origin only the edges of the walks that
  // pass through that path are followed. Graph edges (with no owner) are valid for anyone. A table access keeps the columns
  // it reads or writes; two equal accesses (another owner, another line) add them up.
  function mergeColumns(x, cols) {
    if (!cols || !cols.length) return;
    x.col = x.col || [];
    cols.forEach(function (c) { if (x.col.indexOf(c) < 0) x.col.push(c); });
    x.col.sort();
  }
  function addEdge(a, b, v, ev, via, ownerId, cols) {
    if (a === b) return;
    var k = a + "\u0000" + b + "\u0000" + v;
    if (edgeByKey[k]) { if (ownerId && edgeByKey[k].owners) edgeByKey[k].owners[ownerId] = true; mergeColumns(edgeByKey[k], cols); return; }
    var x = { to: a, b: b, v: v, ev: ev || null, via: via || null, owners: null, col: null };
    if (ownerId) { x.owners = {}; x.owners[ownerId] = true; }
    mergeColumns(x, cols);
    edgeByKey[k] = x;
    (leaves[a] = leaves[a] || []).push(x); (enters[b] = enters[b] || []).push(x);
  }
  function addGap(id, text, ev) {
    var l = gaps[id] = gaps[id] || [];
    if (!l.some(function (h) { return h.text === text && h.ev === ev; })) l.push({ text: text, ev: ev || null });
  }
  function inheritOwners(mid, ownerId) {
    var ss = leaves[mid] || [];
    if (ss.some(function (x) { return x.owners && x.owners[ownerId]; })) return;
    var firstOwner = null;
    ss.forEach(function (x) { if (!firstOwner && x.owners) firstOwner = Object.keys(x.owners).sort()[0]; });
    if (!firstOwner) return;
    var stack = [mid], seen = {};
    while (stack.length) {
      var m = stack.pop();
      if (seen[m]) continue;
      seen[m] = true;
      (leaves[m] || []).forEach(function (x) { if (x.owners && x.owners[firstOwner]) { x.owners[ownerId] = true; if (typeById[x.b] === "method") stack.push(x.b); } });
    }
  }
  function pref(id) { if (!d.multi) return ""; var i = id.indexOf("/"); return i > 0 ? id.slice(0, i + 1) : ""; }
  /** The steps of a walk as nodes: the owner (endpoint or screen) calls the first one and each one calls those one level deeper. */
  function collectWalk(ownerId, steps, truncated) {
    if (!typeById[ownerId]) return {};
    var p0 = pref(ownerId), stack = [], reached = {}, front = typeById[ownerId] === "screen", rec = { owner: ownerId, mids: [], lvl: [] };
    if ((steps || []).length) recs.push(rec);
    (steps || []).forEach(function (p) {
      var file = p.evidence.split("#")[0], mid = "m:" + p0 + file + "#" + p.symbol;
      rec.mids.push(mid); rec.lvl.push(p.level);
      if (!methodById[mid]) {
        // An index older than version 7 says "otros" for what has no layer (dec. 280).
        methodById[mid] = { id: mid, symbol: p.symbol, ev: p.evidence, layer: !p.layer || p.layer === "otros" ? "no_layer" : p.layer, file: typeById[p0 + file] ? p0 + file : null, c: brainById[ownerId], front: front };
        if (methodById[mid].file) (byFile[p0 + file] = byFile[p0 + file] || []).push(mid);
        // By the file of the evidence, whether or not the graph has a node for that file: gaps are located there.
        (methodsByFile[p0 + file] = methodsByFile[p0 + file] || []).push(mid);
        typeById[mid] = "method"; brainById[mid] = brainById[ownerId]; nameById[mid] = p.symbol;
        if (p.onlyOnFailure) methodById[mid].onlyOnFailure = true;
      }
      // Runs only if something fails, as long as no walk reaches it through the normal flow (dec. 265).
      if (!p.onlyOnFailure) delete methodById[mid].onlyOnFailure;
      stack.length = p.level;
      var parent = (p.level > 0 && stack[p.level - 1]) || ownerId;
      addEdge(parent, mid, parent === ownerId ? (front ? "draws" : "serves") : "calls", p.evidence, p.via, ownerId);
      stack[p.level] = mid;
      if (p.notice) addGap(mid, p.notice, p.evidence);
      if (p.unfinished) { methodById[mid].unfinished = p.unfinished; addGap(mid, "unfinished", file + "#L" + p.unfinished); }
      // It ends here, answering whoever called (dec. 421): the answer is a piece of the chain, like a table would be.
      if (p.answers && p.answers.length && !p.repeats && !front) {
        var aid = "a:" + mid.slice(2);
        answers[aid] = p.answers; typeById[aid] = "answer"; brainById[aid] = brainById[ownerId]; nameById[aid] = "answer";
        addEdge(mid, aid, "answers", file + "#L" + p.answers[0].line, null, ownerId);
        reached[aid] = true;
      }
      if (p.role) methodById[mid].role = p.role;
      (p.onFailure || []).forEach(function (f) {
        // With several brains, the handler's file may already arrive prefixed (it is the id of a file node).
        var fa = p0 && String(f.file).indexOf(p0) === 0 ? String(f.file).slice(p0.length) : f.file;
        var hid = "m:" + p0 + fa + "#" + f.symbol, l = onFailure[mid] = onFailure[mid] || [];
        if (!l.some(function (x) { return x.id === hid; })) l.push({ id: hid, name: f.symbol, ev: f.evidence, role: f.role || null });
        var u = failureOf[hid] = failureOf[hid] || { name: f.symbol, file: p0 + fa, role: f.role || null, from: [] };
        if (!u.from.some(function (x) { return x.id === mid; })) u.from.push({ id: mid, name: p.symbol, ev: f.evidence });
        var pa = failureByFile[p0 + fa] = failureByFile[p0 + fa] || [];
        if (pa.indexOf(hid) < 0) pa.push(hid);
      });
      // A repeated step summarizes what it touched the first time (itself and what it calls): that is already in its edges,
      // which become this owner's too (those of the walk that expanded it first).
      if (p.repeats) { inheritOwners(mid, ownerId); return; }
      (p.touches || []).forEach(function (t) {
        // It leaves the project: it is already told as such, with its line, by what the index could not join.
        if (t.unjoined) return;
        var h = t.endpoint && typeById[t.endpoint] ? t.endpoint : t.to;
        if (!typeById[h] && t.noPage) {
          h = "t:" + p0 + t.to;
          typeById[h] = "table"; brainById[h] = brainById[ownerId]; nameById[h] = t.to;
          addGap(h, "no_page", p.evidence);
        }
        if (!typeById[h]) { addGap(mid, "outside_graph:" + (t.endpoint || t.to), p.evidence); return; }
        // An external effect cites the line of the call (transporter.sendMail), not that of the method.
        addEdge(mid, h, t.verb, t.line ? p.evidence.split("#")[0] + "#L" + t.line : p.evidence, null, ownerId, t.columns);
        reached[h] = true;
      });
      // A repository that asks another service for its data has no "undetected table": the walk of its brain alone (the card)
      // marked it because there the call joins nothing; with the crossing, where it goes is known (dec. 319).
      if (gaps[mid] && (p.touches || []).some(function (t) { return t.verb === "calls" && t.endpoint && typeById[t.endpoint] && brainById[t.endpoint] !== brainById[mid]; })) {
        gaps[mid] = gaps[mid].filter(function (x) { return x.text.indexOf("could not detect which table") !== 0; });
      }
    });
    if (truncated) addGap(ownerId, "truncated", null);
    return reached;
  }
  var reachedByOwner = {}, ownersWithSteps = {};
  function addReached(ownerId, r) { ownersWithSteps[ownerId] = true; var a = reachedByOwner[ownerId] = reachedByOwner[ownerId] || {}; Object.keys(r).forEach(function (k) { a[k] = true; }); }
  (d.cards || []).forEach(function (f) {
    (f.walks || []).forEach(function (r) { if (r.steps.length) addReached(r.endpoint, collectWalk(r.endpoint, r.steps, r.truncated)); else if (typeById[r.endpoint]) addGap(r.endpoint, "no_method", null); });
    (f.screens || []).forEach(function (p) { if (p.walk && p.walk.steps.length) addReached(p.id, collectWalk(p.id, p.walk.steps, p.walk.truncated)); });
  });
  var crossData = d.cross || { screens: {}, backs: {} };
  Object.keys(crossData.screens || {}).forEach(function (id) { addReached(id, collectWalk(id, crossData.screens[id].steps, false)); });
  Object.keys(crossData.backs || {}).forEach(function (id) { if (crossData.backs[id].steps.length) addReached(id, collectWalk(id, crossData.backs[id].steps, crossData.backs[id].truncated)); });
  // What the graph knows at piece level. Direct calls and accesses only complete what the steps did not reach.
  var FLOW_VERBS = { calls: 1, reads_from: 1, writes_to: 1, publishes_to: 1 };
  var FLOW_SOURCES = { screen: 1, endpoint: 1, file: 1, test: 1, component: 1 };
  d.edges.forEach(function (e) {
    var ts = typeById[e.s], th = typeById[e.h];
    if (!ts || !th) return;
    if (e.v === "implements" && th === "feat" && (ts === "screen" || ts === "endpoint")) addEdge(e.h, e.s, "implements", e.ev);
    else if (e.v === "uses" && th === "component" && ts === "screen") addEdge(e.s, e.h, "uses", e.ev);
    else if (e.v === "contains" && ts === "svc" && (th === "endpoint" || th === "screen")) addEdge(e.s, e.h, "contains", e.ev);
    else if (e.v === "consumes_from" && th === "queue" && (ts === "svc" || ts === "endpoint")) addEdge(e.h, e.s, "consumes_from", e.ev);
    else if (FLOW_VERBS[e.v]) {
      var h = e.p && typeById[e.p] ? e.p : e.h;
      if (FLOW_SOURCES[ts] || (ts === "svc" && typeById[h] === "endpoint" && brainById[e.s] !== brainById[h])) {
        if (ownersWithSteps[e.s] && reachedByOwner[e.s] && reachedByOwner[e.s][h]) return;
        addEdge(e.s, h, e.v, e.ev, null, null, e.col);
      }
    }
  });
  // The code no walk reaches (a script, a job): its functions and what they call, from the code index. These edges are
  // "loose": only a trace that starts in that code follows them, so the other chains stay the same.
  var loose = {}, walked = {};
  Object.keys(methodsByFile).forEach(function (f) { walked[f] = true; });
  function loosePoint(p) {
    var mid = "m:" + p.file + "#" + p.symbol;
    if (methodById[mid]) return mid;
    var p0 = pref(p.file), isNode = !!typeById[p.file];
    methodById[mid] = { id: mid, symbol: p.symbol, ev: p.file.slice(p0.length) + "#L" + p.line, layer: (d.layers || {})[p.file] || "no_layer", file: isNode ? p.file : null, c: isNode ? brainById[p.file] : null, front: false };
    typeById[mid] = "method"; brainById[mid] = methodById[mid].c; nameById[mid] = p.symbol; loose[mid] = true;
    if (!walked[p.file]) { if (isNode) (byFile[p.file] = byFile[p.file] || []).push(mid); (methodsByFile[p.file] = methodsByFile[p.file] || []).push(mid); }
    return mid;
  }
  (d.code || []).forEach(function (x) {
    if (walked[x.from.file] || !typeById[x.from.file] || !x.from.symbol || !x.to.symbol) return;
    var a = loosePoint(x.from), b = loosePoint(x.to), k = a + "\u0000" + b + "\u0000calls";
    if (edgeByKey[k]) return;
    addEdge(a, b, "calls", x.from.file.slice(pref(x.from.file).length) + "#L" + x.line);
    if (edgeByKey[k]) edgeByKey[k].loose = true;
  });
  // A call to another brain leaves from the function that writes it or, if it is in none, from its file.
  (d.fileCalls || []).forEach(function (x) {
    if (!typeById[x.from.file] || !typeById[x.endpoint]) return;
    if ((methodsByFile[x.from.file] || []).some(function (m) { return !!edgeByKey[m + "\u0000" + x.endpoint + "\u0000calls"]; })) return;
    var mid = x.from.symbol ? "m:" + x.from.file + "#" + x.from.symbol : null;
    addEdge(mid && (methodById[mid] || !walked[x.from.file]) ? loosePoint(x.from) : x.from.file, x.endpoint, "calls", x.ev);
  });
  // An endpoint lives in the service of its id: if the graph does not say so with "contains", who serves it is still known.
  d.nodes.forEach(function (n) {
    if (n.type !== "endpoint") return;
    var svc = n.id.slice(0, n.id.indexOf(":"));
    if (typeById[svc] === "svc" && !edgeByKey[svc + "\u0000" + n.id + "\u0000contains"]) addEdge(svc, n.id, "contains", null);
  });
  // A component is the code of its file: the steps that live there are its own.
  Object.keys(fileById).forEach(function (id) { var a = fileById[id]; if (byFile[a]) byFile[id] = (byFile[id] || []).concat(byFile[a].filter(function (m) { return methodById[m].symbol === nameById[id] || methodById[m].symbol.indexOf(nameById[id] + ".") === 0; })); });
  // An unresolved call goes to the step that contains it: the last one in the file that starts before its line.
  var lineOf = function (ev) { var m = /#L(\d+)/.exec(ev || ""); return m ? Number(m[1]) : 0; };
  (d.gaps || []).forEach(function (x) {
    var a = x.pref + x.ev.split("#")[0], l = lineOf(x.ev), best = null;
    (methodsByFile[a] || []).forEach(function (m) { var bestLine = lineOf(methodById[m].ev); if (bestLine <= l && (!best || bestLine > lineOf(methodById[best].ev))) best = m; });
    if (best) addGap(best, (x.type || "unresolved") + ":" + x.text, x.ev);
  });
  return { answers: answers, type: typeById, brain: brainById, name: nameById, leaves: leaves, enters: enters, method: methodById, byFile: byFile, gaps: gaps, onFailure: onFailure, failureOf: failureOf, failureByFile: failureByFile, wraps: wrapsById, wrappedVia: wrappedVia, recs: recs, loose: loose };
}`;

/** The calls of the viewer's code index (`ViewerCode`), as the network takes them. Tests are left out. Plain JavaScript. */
export const CODE_CALLS_JS = `var CODE_TEST = new RegExp(${JSON.stringify(IS_TEST.source)});
function codeOfViewer(code) {
  var at = [];
  (code.files || []).forEach(function (f) { var test = CODE_TEST.test(f[0].slice(f[0].indexOf(":") + 1)); f[1].forEach(function (s) { at.push(test ? null : { file: f[0], symbol: s[0], line: s[2] }); }); });
  return (code.call || []).filter(function (x) { return at[x[0]] && at[x[1]]; }).map(function (x) { return { from: at[x[1]], to: at[x[0]], line: x[2] }; });
}`;
const codeOfViewer = new Function(`${CODE_CALLS_JS}; return codeOfViewer;`)() as (code: Pick<ViewerCode, "files" | "call">) => NonNullable<NetworkEntry["code"]>;

export const TRACEABILITY_JS = String.raw`/**
 * The methods that are really on the paths of some pieces, according to the walks (recs: { mids, lvl } or { mids,
 * steps }): for each appearance of one, its stack (who called it, up to the owner) and what hangs from it. A shared
 * executor (executeUseCase) is a single box many call: going up through it to all its callers, or down to everything it
 * runs, mixes unrelated paths; the stacks say which caller goes with which callee (dec. 244). null if none of the
 * pieces is a step of the walks (then there is nothing to restrict).
 */
function inPathsOf(recs, ids) {
  var ok = null;
  (recs || []).forEach(function (w) {
    var stack = [], n = w.mids.length;
    var levelAt = function (j) { return w.lvl ? w.lvl[j] : w.steps[j].level; };
    for (var i = 0; i < n; i++) {
      var curLevel = levelAt(i);
      stack.length = curLevel; stack[curLevel] = w.mids[i];
      if (!ids[w.mids[i]]) continue;
      ok = ok || {};
      for (var k = 0; k <= curLevel; k++) if (stack[k]) ok[stack[k]] = true;
      for (var j = i + 1; j < n && levelAt(j) > curLevel; j++) ok[w.mids[j]] = true;
    }
  });
  return ok;
}
function traceability(network, origin, limit) {
  limit = limit || Infinity;
  // An error handler that is only called if something fails is not a step of any walk: its chain is who calls it
  // (usedOnFailure), with no flow.
  if (!network.type[origin] && network.failureOf && network.failureOf[origin]) {
    var fo = network.failureOf[origin];
    return { origin: origin, nodes: [{ id: origin, type: "method", name: fo.name, c: null, layer: 5, side: "origin", dist: 0, depth: 0, file: fo.file, role: fo.role }], edges: [], gaps: [], onFailure: [], usedOnFailure: fo.from.map(function (u) { return { handler: origin, name: fo.name, from: u.id, nameFrom: u.name, ev: u.ev }; }), wrappedBy: [], wrapsTarget: [], truncated: null };
  }
  // A middleware (or guard, interceptor...) that is not a step of any walk: its chain is which endpoints it wraps.
  var ep0 = network.wrappedVia || {};
  if (!network.type[origin] && ep0[origin]) {
    var w0 = ep0[origin][0];
    return { origin: origin, nodes: [{ id: origin, type: "method", name: w0.symbol ? w0.symbol.split("#").pop() : w0.name, c: null, layer: 5, side: "origin", dist: 0, depth: 0, file: null, role: w0.role }], edges: [], gaps: [], onFailure: [], usedOnFailure: [], wrappedBy: [], wrapsTarget: ep0[origin].map(function (x) { return { name: x.name, role: x.role, ev: x.ev, endpoints: x.endpoints.slice().sort() }; }), truncated: null };
  }
  if (!network.type[origin]) return null;
  var LAYER_NUMBER = { feat: 0, screen: 1, component: 2, file: 3, test: 3, endpoint: 4, svc: 5, queue: 6, table: 7, db: 7, ext: 8, lib: 8, answer: 9 };
  var layerNumber = function (id) { var t = network.type[id]; if (t === "method") return network.method[id].front ? 2 : 5; return LAYER_NUMBER[t] === undefined ? 10 : LAYER_NUMBER[t]; };
  // The origin and what is itself: the steps that live in its file (a file, a test, a component).
  var start = [origin].concat(network.byFile[origin] || []);
  var isStart = {}; start.forEach(function (x) { isStart[x] = true; });
  var HARD_LIMIT = Infinity;
  // The edges of the code no walk reaches are only for a trace that starts there.
  var fromLoose = start.some(function (x) { return (network.loose || {})[x]; });
  var startMethods = {};
  start.forEach(function (x) { if (network.type[x] === "method") startMethods[x] = true; });
  var onPath = Object.keys(startMethods).length ? inPathsOf(network.recs, startMethods) : null;
  var sideOf = {}, dist = {}, order = [], used = [], downEdges = [], upEdges = [];
  start.forEach(function (x) { sideOf[x] = "origin"; dist[x] = 0; order.push(x); });
  // For each step reached, the walks (owners) it was reached through: null is any. An edge with owners is only followed if
  // one of them is among those of its tip; so a shared method (a generic executor) does not open the walks of the other
  // endpoints. A node that is not a step (endpoint, screen, table) goes back to any.
  function run(goingDown) {
    var queue = start.slice(), visited = {}, activeOwners = {}, free = {};
    start.forEach(function (x) { visited[x] = true; activeOwners[x] = null; });
    for (var i = 0; i < queue.length && order.length < HARD_LIMIT && i < HARD_LIMIT * 4; i++) {
      var x = queue[i], ax = activeOwners[x];
      // A service reached is not expanded: it would be everything it does. Going up, a feature is the ceiling.
      if (!isStart[x] && network.type[x] === "svc") continue;
      var as = (goingDown ? network.leaves[x] : network.enters[x]) || [];
      for (var j = 0; j < as.length; j++) {
        var e = as[j];
        if (e.loose && !fromLoose) continue;
        // "uses" (screen → component) is a rendering neighbor: it is only climbed. "contains" only from the origin.
        if (goingDown && e.v === "uses") continue;
        if (e.v === "contains" && (goingDown ? !isStart[x] : false)) continue;
        var y = goingDown ? e.b : e.to, ay = null;
        // From one method to another only through the origin's real paths: it does not climb to all the callers of a shared
        // executor nor descend to everything it runs for others. Passing through an endpoint or a screen, anything goes.
        if (onPath && !free[x] && network.type[x] === "method" && network.type[y] === "method" && !onPath[y]) continue;
        var yFree = !!onPath && (free[x] || network.type[x] !== "method");
        if (e.owners) {
          ay = {};
          var anyOwner = false;
          for (var k in e.owners) if (!ax || ax[k]) { ay[k] = true; anyOwner = true; }
          if (!anyOwner) continue;
        }
        if (network.type[y] !== "method") ay = null;
        used.push(e); (goingDown ? downEdges : upEdges).push(e);
        if (yFree && visited[y] && !free[y]) { free[y] = true; queue.push(y); }
        if (yFree) free[y] = true;
        if (!visited[y]) {
          visited[y] = true; activeOwners[y] = ay;
          if (sideOf[y] === undefined) { sideOf[y] = goingDown ? "down" : "up"; dist[y] = dist[x] + 1; order.push(y); }
          queue.push(y);
        } else if (activeOwners[y]) {
          // Reached again through other walks: they are added and it is expanded again with them.
          var changed = false;
          if (!ay) { activeOwners[y] = null; changed = true; }
          else for (var q in ay) if (!activeOwners[y][q]) { activeOwners[y][q] = true; changed = true; }
          if (changed) queue.push(y);
        }
      }
    }
  }
  run(true); run(false);
  // Depth (dec. 281): the minimum distance from the origin over the edges the chain used, breadth-first and in its
  // direction (down for what is below, up for what is above). The queue of the walk above can expand a piece again when
  // walks are added, so the order in which it was found is not the distance.
  function breadthFirst(usedEdges, goingDown) {
    var adjacency = {}, d = {}, queue = start.slice();
    usedEdges.forEach(function (e) { var a = goingDown ? e.to : e.b, b = goingDown ? e.b : e.to; (adjacency[a] = adjacency[a] || []).push(b); });
    start.forEach(function (x) { d[x] = 0; });
    for (var i = 0; i < queue.length; i++) (adjacency[queue[i]] || []).forEach(function (y) { if (d[y] === undefined) { d[y] = d[queue[i]] + 1; queue.push(y); } });
    return d;
  }
  var downDepth = breadthFirst(downEdges, true), upDepth = breadthFirst(upEdges, false);
  order.forEach(function (x) { var v = sideOf[x] === "up" ? upDepth[x] : sideOf[x] === "down" ? downDepth[x] : 0; if (v !== undefined) dist[x] = v; });
  // Closest to the origin first: if something has to be cut, the farthest is cut.
  var allIds = order.slice().sort(function (a, b) { return dist[a] - dist[b] || (a < b ? -1 : a > b ? 1 : 0); });
  var kept = allIds.slice(0, limit), inside = {};
  kept.forEach(function (x) { inside[x] = true; });
  var outside = {}, outsideCount = 0;
  allIds.slice(limit).forEach(function (x) { var t = network.type[x]; outside[t] = (outside[t] || 0) + 1; outsideCount++; });
  var edgeList = [], doneKeys = {};
  used.forEach(function (e) {
    var k = e.to + "\u0000" + e.b + "\u0000" + e.v;
    if (doneKeys[k] || !inside[e.to] || !inside[e.b]) return;
    doneKeys[k] = true;
    var ca = network.brain[e.to], cb = network.brain[e.b];
    var ar = { from: e.to, to: e.b, verb: e.v, ev: e.ev, via: e.via, crosses: ca !== null && cb !== null && ca !== undefined && cb !== undefined && ca !== cb };
    if (e.col && e.col.length) ar.columns = e.col.slice();
    edgeList.push(ar);
  });
  edgeList.sort(function (a, b) { return a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : a.to > b.to ? 1 : 0; });
  var nodeList = kept.map(function (id) {
    var m = network.method[id], n = { id: id, type: network.type[id], name: network.name[id], c: network.brain[id], layer: layerNumber(id), side: sideOf[id], dist: dist[id], depth: dist[id] };
    var an = (network.answers || {})[id];
    if (an) n.answers = an;
    if (m) { n.ev = m.ev; n.file = m.file; n.codeLayer = m.layer; if (m.role) n.role = m.role; if (m.onlyOnFailure) n.onlyOnFailure = true; if (m.unfinished) n.unfinished = m.unfinished; if ((network.wrappedVia || {})[id]) n.wrapper = network.wrappedVia[id][0].role; }
    return n;
  }).sort(function (a, b) { return a.layer - b.layer || a.dist - b.dist || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0); });
  var gaps = [];
  kept.forEach(function (id) { (network.gaps[id] || []).forEach(function (h) { gaps.push({ at: id, text: h.text, ev: h.ev }); }); });
  // Error path, apart from the chain: what each piece of the chain calls only if something fails and, if the origin is (or
  // contains) an error handler, who calls it when something fails for them.
  var onFailure = [], usedOnFailure = [], sf = network.onFailure || {}, fd = network.failureOf || {};
  kept.forEach(function (id) { (sf[id] || []).forEach(function (f) { onFailure.push({ at: id, to: f.id, name: f.name, ev: f.ev, role: f.role }); }); });
  var handlers = start.filter(function (x) { return fd[x]; }).concat((network.failureByFile || {})[origin] || []);
  if (fd[origin]) handlers.push(origin);
  var handlerSeen = {};
  handlers.forEach(function (h) {
    if (handlerSeen[h]) return;
    handlerSeen[h] = true;
    fd[h].from.forEach(function (u) { usedOnFailure.push({ handler: h, name: fd[h].name, from: u.id, nameFrom: u.name, ev: u.ev }); });
  });
  // Wrapping, apart from the chain: that of each endpoint in view (grouped: those with the same chain go together) and, if
  // the origin is (or contains) the code of a wrapper, which endpoints it wraps.
  var wrappedBy = [], byChain = {}, ev0 = network.wraps || {};
  kept.forEach(function (id) {
    var c = ev0[id];
    if (!c) return;
    var k = c.map(function (w) { return w.name + "@" + w.evidence; }).join("|");
    if (!byChain[k]) wrappedBy.push(byChain[k] = { endpoints: [], chain: c });
    byChain[k].endpoints.push(id);
  });
  var wrapsTarget = [], wrapSeen = {};
  [origin].concat(start).forEach(function (x) {
    (ep0[x] || []).forEach(function (w) {
      var k = w.name + "@" + w.ev;
      if (wrapSeen[k]) return;
      wrapSeen[k] = true;
      wrapsTarget.push({ name: w.name, role: w.role, ev: w.ev, endpoints: w.endpoints.slice().sort() });
    });
  });
  return { origin: origin, nodes: nodeList, edges: edgeList, gaps: gaps, onFailure: onFailure, usedOnFailure: usedOnFailure, wrappedBy: wrappedBy, wrapsTarget: wrapsTarget, truncated: outsideCount ? { total: allIds.length, shown: kept.length, outside: outside } : null };
}`;

/**
 * Reading of a traceability (dec. 246-247, 282): the chain without the cross-cutting pieces and with the column of each
 * method (by architecture layer).
 * A single implementation: the viewer embeds it (the "Diagram (2D)") and the MCP tool `traceability` uses it.
 *
 * - Cross-cutting: a step (not the origin) that two or more pieces of the chain call and that only calls other steps.
 *   If below it nothing reaches any data (table, queue, endpoint, external) it is a **utility** (`"u"`: an error adapter,
 *   a formatter, a logger): it is hidden with what only it calls, and each caller carries it in `chips`.
 *   If it reaches data it is a **shared executor** (`"e"`: an executeUseCase, a mediator, a bus): it is hidden and each
 *   caller joins what that executor called for it, according to the walks (`recs`: the level stack of each one), with an
 *   edge `by: [<executor>]`. If the walks do not suffice to join all its callers and callees, the executor stays in view:
 *   a path is never invented (dec. 244).
 * - Column (dec. 282): the method's architecture layer and, within it, the order of the calls between its methods (see
 *   `column`). Draw-only: it does not change with what is hidden and it is not the depth.
 * - `hide`: methods of switched-off layers; they go and their relations remain as bridged arrows (`byLayer`).
 *
 * `recs`: the walks of the chain, `{ owner, steps, mids }` (`mids[i]`: the id of step i, as in the network).
 * `showAll`: hides nothing (only computes the columns). Plain JavaScript inside `String.raw`.
 */
export const TRACE_VIEW_JS = String.raw`function traceView(r, recs, showAll, hide) {
  var idx = {}, leaves = {}, enters = {};
  r.nodes.forEach(function (x) { idx[x.id] = x; leaves[x.id] = []; enters[x.id] = []; });
  r.edges.forEach(function (a) { if (idx[a.from] && idx[a.to]) { leaves[a.from].push(a); enters[a.to].push(a); } });
  var isMethod = function (id) { return !!idx[id] && idx[id].type === "method"; };
  var reachesData = {};
  // Does it reach something that is not a method (data, an endpoint, a service)? Depth-first with an explicit stack (H11,
  // dec. 300): a chain of thousands of methods does not overflow the stack. Same result as the recursive version: what was
  // already visited in this query and is still open (a cycle) counts as "no".
  var reachesDataFrom = function (id0, vis) {
    if (reachesData[id0] !== undefined) return reachesData[id0];
    if (vis[id0]) return false;
    vis[id0] = true;
    var stack = [[id0, 0]], res;
    while (stack.length) {
      var f = stack[stack.length - 1], id = f[0], ss = leaves[id];
      if (res === true) { reachesData[id] = true; stack.pop(); continue; }
      res = undefined;
      var pushedChild = false;
      while (f[1] < ss.length) {
        var h = ss[f[1]++].to;
        if (!isMethod(h)) { res = true; break; }
        if (reachesData[h] !== undefined) { if (reachesData[h]) { res = true; break; } continue; }
        if (vis[h]) continue;
        vis[h] = true; stack.push([h, 0]); pushedChild = true; break;
      }
      if (pushedChild) continue;
      if (res === true) { reachesData[id] = true; stack.pop(); continue; }
      reachesData[id] = false; stack.pop(); res = false;
    }
    return reachesData[id0];
  };
  var callersOf = function (id) { var u = {}; enters[id].forEach(function (a) { u[a.from] = true; }); return Object.keys(u); };
  var hidden = {}, derived = {}, nCrossCutting = 0;
  recs = (recs || []).filter(function (w) { return idx[w.owner]; });
  if (!showAll) {
    r.nodes.forEach(function (x) {
      // An error-handling piece the index classified (role) and that reaches no data is hidden even if only one calls it.
      // Same for the code of a wrapper (a middleware that is also called as a step).
      if (isMethod(x.id) && x.side !== "origin" && (x.role === "error_handling" || x.wrapper) && !reachesDataFrom(x.id, {})) { hidden[x.id] = "u"; return; }
      if (!isMethod(x.id) || x.side === "origin" || callersOf(x.id).length < 2 || !leaves[x.id].every(function (a) { return isMethod(a.to); })) return;
      var t = reachesDataFrom(x.id, {}) ? (leaves[x.id].length ? "e" : null) : "u";
      if (t) hidden[x.id] = t;
    });
    // What only hidden utilities call, and reaches no data, goes with them. Until nothing changes: each round hides at least
    // one more piece, so it ends (no round limit, dec. 264).
    for (var more = true; more; ) {
      more = false;
      r.nodes.forEach(function (x) {
        if (hidden[x.id] || !isMethod(x.id) || x.side === "origin" || reachesDataFrom(x.id, {}) || !enters[x.id].length) return;
        if (enters[x.id].every(function (a) { return hidden[a.from] === "u"; })) { hidden[x.id] = "u"; more = true; }
      });
    }
    // The executors: each caller goes to what the executor called for it, according to the walks that pass through the chain.
    var joinExecutors = function () {
      derived = {};
      recs.forEach(function (w) {
        var stack = [];
        w.steps.forEach(function (p, i) {
          var mid = w.mids[i];
          stack.length = p.level; stack[p.level] = mid;
          if (hidden[mid] || !idx[mid]) return;
          var k = p.level - 1, through = [];
          while (k >= 0 && hidden[stack[k]] === "e") { through.unshift(stack[k]); k--; }
          if (!through.length || (k >= 0 && hidden[stack[k]])) return;
          var parent = k >= 0 ? stack[k] : w.owner;
          if (!idx[parent] || parent === mid) return;
          var pairKey = parent + "\u0000" + mid, d = derived[pairKey] = derived[pairKey] || { from: parent, to: mid, via: [] };
          through.forEach(function (e) { if (d.via.indexOf(e) < 0) d.via.push(e); });
        });
      });
    };
    var covers = function (e, fromId, toId) { return Object.keys(derived).some(function (k) { var d = derived[k]; return d.via.indexOf(e) >= 0 && (!fromId || d.from === fromId) && (!toId || d.to === toId); }); };
    // Until it closes: each attempt that does not close puts at least one executor back in view, so it ends (dec. 264).
    for (;;) {
      joinExecutors();
      var broken = Object.keys(hidden).filter(function (e) {
        if (hidden[e] !== "e") return false;
        return enters[e].some(function (a) { return !hidden[a.from] && !covers(e, a.from, null); }) || leaves[e].some(function (a) { return !hidden[a.to] && !covers(e, null, a.to); });
      });
      if (!broken.length) break;
      broken.forEach(function (e) { delete hidden[e]; });
    }
    nCrossCutting = Object.keys(hidden).length;
  }
  // Layers that are not wanted in view (hide: method ids, dec. 282): the piece goes, its relations do not. Each caller in
  // view joins what the hidden piece called, and what it touched (tables, externals, endpoints) hangs from the nearest
  // method in view, following the stacks of the walks: a path is never invented (dec. 260).
  var bridges = {};
  (hide || []).forEach(function (id) { if (isMethod(id) && idx[id].side !== "origin" && !hidden[id]) hidden[id] = "c"; });
  if ((hide || []).length) {
    var addBridge = function (fromId, toId, via, a) {
      if (!idx[fromId] || fromId === toId) return;
      var pairKey = fromId + "\u0000" + toId, d = bridges[pairKey] = bridges[pairKey] || { from: fromId, to: toId, via: [], verb: a ? a.verb : "calls", ev: a ? a.ev : null, columns: a && a.columns ? a.columns.slice() : null };
      via.forEach(function (e) { if (d.via.indexOf(e) < 0) d.via.push(e); });
    };
    recs.forEach(function (w) {
      var stack = [];
      w.steps.forEach(function (p, i) {
        var mid = w.mids[i];
        stack.length = p.level; stack[p.level] = mid;
        if (!idx[mid]) return;
        // The nearest method in view above, skipping hidden layers and hidden shared executors (a path controller → service →
        // execute → use case goes through both: dec. 317). A hidden utility cuts: what is below it is not part of the flow.
        var k = p.level - 1, through = [], byLayer = hidden[mid] === "c";
        while (k >= 0 && (hidden[stack[k]] === "c" || hidden[stack[k]] === "e")) { if (hidden[stack[k]] === "c") byLayer = true; through.unshift(stack[k]); k--; }
        if (k >= 0 && hidden[stack[k]]) return;
        // With no piece of a switched-off layer in the middle, the executor already joins the path (derived).
        if (!byLayer) return;
        var above = k >= 0 ? stack[k] : w.owner;
        if (hidden[mid] === "c") {
          through.push(mid);
          // What the hidden piece touches (not other methods) goes up to the one above.
          leaves[mid].forEach(function (a) { if (!isMethod(a.to) && !hidden[a.to]) addBridge(above, a.to, through, a); });
        } else if (!hidden[mid]) addBridge(above, mid, through, null);
      });
    });
  }
  var nodeList = r.nodes.filter(function (x) { return !hidden[x.id]; });
  var direct = {}, edgeList = [];
  r.edges.forEach(function (a) { if (idx[a.from] && idx[a.to] && !hidden[a.from] && !hidden[a.to]) { edgeList.push(a); direct[a.from + "\u0000" + a.to] = true; } });
  Object.keys(derived).forEach(function (k) {
    var d = derived[k];
    // One end in a switched-off layer: that path is drawn by the layer bridge.
    if (direct[k] || hidden[d.from] || hidden[d.to]) return;
    var ca = idx[d.from].c, cb = idx[d.to].c;
    edgeList.push({ from: d.from, to: d.to, verb: "calls", ev: null, via: null, crosses: ca !== cb, by: d.via.map(function (e) { return idx[e].name; }) });
  });
  Object.keys(bridges).forEach(function (k) {
    var d = bridges[k];
    if (direct[k] || derived[k] || !idx[d.from] || !idx[d.to] || hidden[d.from] || hidden[d.to]) return;
    var ca = idx[d.from].c, cb = idx[d.to].c, x = { from: d.from, to: d.to, verb: d.verb, ev: d.ev, via: null, crosses: ca !== cb, by: d.via.map(function (e) { return idx[e].name; }), byLayer: true };
    if (d.columns) x.columns = d.columns;
    edgeList.push(x);
    direct[k] = true;
  });
  // Chips: the hidden utilities each piece in view calls.
  var chips = {};
  nodeList.forEach(function (x) { leaves[x.id].forEach(function (a) { if (hidden[a.to] === "u") { var l = chips[x.id] = chips[x.id] || []; if (l.indexOf(idx[a.to].name) < 0) l.push(idx[a.to].name); } }); });
  // Column of each method (dec. 282): first its architecture layer, in flow order (interface, entry, logic, domain, data);
  // a method with no layer goes next to the layer of its caller (or before that of what it calls), without joining it.
  // Within one layer, the calls between its methods keep going left to right: the order is the longest path from those
  // nobody in its group calls, ignoring the edges that go back (a cycle). It is only for drawing: the measure is the depth,
  // and the layer is the piece's.
  var LAYER_RANK = { interface: 0, entry: 1, logic: 2, domain: 3, data: 4 };
  var codeLayerOf = function (x) { return x.codeLayer && x.codeLayer !== "otros" ? x.codeLayer : "no_layer"; };
  var columnKey = {}, methodNodes = nodeList.filter(function (x) { return x.type === "method"; }), vis = {};
  nodeList.forEach(function (x) { vis[x.id] = x; });
  methodNodes.forEach(function (x) { var k = LAYER_RANK[codeLayerOf(x)]; if (k !== undefined) columnKey[x.id] = k; });
  var sameGroup = function (a, b) { return vis[a] && vis[b] && vis[a].type === "method" && vis[b].type === "method" && vis[a].c === vis[b].c && vis[a].layer === vis[b].layer; };
  // Those with no layer take the key of their neighbors with a layer (or already placed), until nothing changes: each round
  // places at least one more, so it ends.
  var entersVisible = {}, leavesVisible = {};
  edgeList.forEach(function (a) { if (a.from !== a.to && sameGroup(a.from, a.to)) { (leavesVisible[a.from] = leavesVisible[a.from] || []).push(a.to); (entersVisible[a.to] = entersVisible[a.to] || []).push(a.from); } });
  var unplaced = methodNodes.filter(function (x) { return columnKey[x.id] === undefined; });
  for (var changes = unplaced.length > 0; changes; ) {
    changes = false;
    var placedNow = {};
    unplaced.forEach(function (x) {
      if (columnKey[x.id] !== undefined) return;
      var above = null, below = null;
      (entersVisible[x.id] || []).forEach(function (y) { if (columnKey[y] !== undefined && !placedNow[y]) above = Math.max(above === null ? -1 : above, Math.floor(columnKey[y])); });
      (leavesVisible[x.id] || []).forEach(function (y) { if (columnKey[y] !== undefined && !placedNow[y]) below = Math.min(below === null ? 9 : below, Math.ceil(columnKey[y])); });
      if (above !== null) columnKey[x.id] = above + 0.5;
      else if (below !== null) columnKey[x.id] = below - 0.5;
      if (columnKey[x.id] !== undefined) { placedNow[x.id] = true; changes = true; }
    });
  }
  methodNodes.forEach(function (x) { if (columnKey[x.id] === undefined) columnKey[x.id] = 5; });
  var levelAt = {}, groupOf = function (x) { return x.c + "|" + x.layer + "|" + columnKey[x.id]; }, children = {}, hasParent = {};
  methodNodes.forEach(function (x) { levelAt[x.id] = 0; children[x.id] = []; });
  edgeList.forEach(function (a) {
    if (levelAt[a.from] === undefined || levelAt[a.to] === undefined || groupOf(idx[a.from]) !== groupOf(idx[a.to]) || a.from === a.to) return;
    if (children[a.from].indexOf(a.to) < 0) children[a.from].push(a.to);
    hasParent[a.to] = true;
  });
  // Depth-first with an explicit stack (no recursion: a very long chain does not overflow the JavaScript stack).
  var dfsState = {}, order = [], forward = {};
  var dfs = function (root) {
    var stack = [[root, 0]];
    dfsState[root] = 1; forward[root] = [];
    while (stack.length) {
      var top = stack[stack.length - 1], m = top[0], childList = children[m];
      if (top[1] < childList.length) {
        var h = childList[top[1]++];
        if (dfsState[h] === 1) continue;
        forward[m].push(h);
        if (!dfsState[h]) { dfsState[h] = 1; forward[h] = []; stack.push([h, 0]); }
      } else { dfsState[m] = 2; order.push(m); stack.pop(); }
    }
  };
  var methodIds = Object.keys(levelAt);
  methodIds.filter(function (m) { return !hasParent[m]; }).concat(methodIds).forEach(function (m) { if (!dfsState[m]) dfs(m); });
  // The reverse finishing order is topological without the back edges: the longest path in one pass.
  order.reverse().forEach(function (m) { forward[m].forEach(function (h) { if (levelAt[h] < levelAt[m] + 1) levelAt[h] = levelAt[m] + 1; }); });
  var columnOf = {};
  methodNodes.forEach(function (x) { columnOf[x.id] = { layer: codeLayerOf(x), key: columnKey[x.id], order: levelAt[x.id] }; });
  return { origin: r.origin, nodes: nodeList, edges: edgeList, chips: chips, nCrossCutting: nCrossCutting, hidden: hidden, column: columnOf };
}
`;

export interface TraceView {
  origin: string;
  nodes: Traceability["nodes"];
  /**
   * Those of the chain between pieces in view, plus those that go through a hidden executor (`by`: their names) or through
   * layers that are not wanted in view (`byLayer`: they bridge the hidden methods, `by` says which).
   */
  edges: Array<Traceability["edges"][number] & { by?: string[]; byLayer?: true }>;
  /** Piece in view → names of the hidden utilities it calls. */
  chips: Record<string, string[]>;
  nCrossCutting: number;
  /** Id → `"e"` (shared executor), `"u"` (utility) or `"c"` (of a layer that is not wanted in view). */
  hidden: Record<string, "e" | "u" | "c">;
  /**
   * Id of each method in view → where it is drawn (dec. 282): its architecture `layer` (`no_layer` if it has none), `key`
   * (the column order: 0 interface, 1 entry, 2 logic, 3 domain, 4 data; one with no layer goes at x.5, next to its caller's,
   * and at 5 if it has no neighbors with a layer) and `order` (the sub-column within that layer, so calls between methods
   * of the same layer go left to right). It is not a measure: the measure is `depth`, on each node.
   */
  column: Record<string, { layer: string; key: number; order: number }>;
}

export interface TraceWalk {
  owner: string;
  steps: Step[];
  mids: string[];
}

export const traceView = new Function(`${TRACE_VIEW_JS}; return traceView;`)() as (r: Traceability, recs: TraceWalk[], showAll?: boolean, hide?: string[]) => TraceView;

/** The walks of the cards with the id of each step, as the network builds them (same prefix with several brains). */
export function traceWalks(cards: NetworkEntry["cards"] = [], multi = false): TraceWalk[] {
  const pref = (id: string) => {
    if (!multi) return "";
    const i = id.indexOf("/");
    return i > 0 ? id.slice(0, i + 1) : "";
  };
  const out: TraceWalk[] = [];
  const add = (owner: string, steps: Step[] | undefined) => {
    if (steps?.length) out.push({ owner: owner, steps: steps, mids: steps.map((p) => `m:${pref(owner)}${p.evidence.split("#")[0]}#${p.symbol}`) });
  };
  for (const f of cards ?? []) {
    for (const r of f.walks ?? []) add(r.endpoint, r.steps);
    for (const p of f.screens ?? []) add(p.id, p.walk?.steps);
  }
  return out;
}

export interface FlowNetwork {
  /** Per answer piece (`a:<file>#<symbol>`): what that method answers with. */
  answers: Record<string, StepAnswer[]>;
  type: Record<string, string>;
  brain: Record<string, string | number | null>;
  name: Record<string, string>;
  method: Record<string, { id: string; symbol: string; ev: string; layer: string; file: string | null; front: boolean; role?: string; onlyOnFailure?: true; unfinished?: number }>;
  byFile: Record<string, string[]>;
  gaps: Record<string, Array<{ text: string; ev: string | null }>>;
  /** Per step: what it calls only if something fails (`onFailure`), with no flow edges. */
  onFailure: Record<string, Array<{ id: string; name: string; ev: string; role: string | null }>>;
  /** Per handler (`m:<file>#<symbol>`): who calls it on their error path. */
  failureOf: Record<string, { name: string; file: string; role: string | null; from: Array<{ id: string; name: string; ev: string }> }>;
  /** Per file (`repo:path`): the handlers that live in it. */
  failureByFile: Record<string, string[]>;
  /** The walks as stacks: the id of each step and its level, per owner (endpoint or screen). */
  recs: Array<{ owner: string; mids: string[]; lvl: number[] }>;
  /** Steps no walk reaches, taken from the code index. */
  loose: Record<string, true>;
  /** Per endpoint: its wrapping, in order. */
  wraps: Record<string, EndpointWrapper[]>;
  /** Per method with the code of a wrapper (`m:repo:file#Symbol`) or its file: what it wraps and which endpoints. */
  wrappedVia: Record<string, Array<{ name: string; role: string; ev: string; symbol?: string; endpoints: string[] }>>;
}

export interface Traceability {
  origin: string;
  /**
   * Sorted by piece kind (`layer`, a number: 0 feature, 1 screen, 2 hook or component, 3 file, 4 endpoint, 5 service or
   * method, 6 queue, 7 table, 8 external, 9 answer) and depth. `type: "method"` is a step of a walk, with its evidence and `codeLayer`
   * (its architecture layer, dec. 280). `depth` (= `dist`): the minimum distance to the origin over the edges of the chain,
   * in its direction (dec. 281).
   */
  nodes: Array<{ id: string; type: string; name: string; c: string | number | null; layer: number; side: "origin" | "up" | "down"; dist: number; depth: number; unfinished?: number; ev?: string; file?: string | null; codeLayer?: string; answers?: StepAnswer[]; role?: string; wrapper?: string; onlyOnFailure?: true }>;
  /** `columns`: on a table access (`reads_from` / `writes_to`), the ones it reads or writes, if detected. */
  edges: Array<{ from: string; to: string; verb: string; ev: string | null; via: string | null; crosses: boolean; columns?: string[] }>;
  /**
   * Known gaps of the chain: `no_method` (who serves the endpoint was not found), `truncated` (the walk was cut),
   * `no_page` (table with no page), `outside_graph:<id>`, `unresolved:<call>` (drift) or the step's notice as is.
   */
  gaps: Array<{ at: string; text: string; ev: string | null }>;
  /**
   * Error path, apart from the chain (not edges): `at` (a piece of the chain) calls `to` only if something fails, at line
   * `ev`; `role: "error_handling"` if that piece is almost only used that way.
   */
  onFailure: Array<{ at: string; to: string; name: string; ev: string; role: string | null }>;
  /** If the origin is (or contains) an error handler: who calls it when something fails for them. */
  usedOnFailure: Array<{ handler: string; name: string; from: string; nameFrom: string; ev: string }>;
  /**
   * Wrapping of the chain's endpoints, apart (not edges): endpoints with the same chain go together; `chain` in order
   * (global → group → class → route), each piece with `role`, `scope`, `evidence` and `symbol`.
   */
  wrappedBy: Array<{ endpoints: string[]; chain: EndpointWrapper[] }>;
  /** If the origin is (or contains) the code of a wrapper: which endpoints it wraps. */
  wrapsTarget: Array<{ name: string; role: string; ev: string; endpoints: string[] }>;
  /** Present if the chain exceeded the limit: how many nodes there were, how many were kept and, by type, those left out. */
  truncated: { total: number; shown: number; outside: Record<string, number> } | null;
}

export const flowNetwork = new Function(`${FLOW_NETWORK_JS}; return flowNetwork;`)() as (d: NetworkEntry) => FlowNetwork;
/** See `inPathsOf` in `TRACEABILITY_JS`. */
export const inPathsOf = new Function(`${TRACEABILITY_JS}; return inPathsOf;`)() as (recs: Array<{ mids: string[]; lvl?: number[]; steps?: Step[] }>, ids: Record<string, boolean>) => Record<string, true> | null;
export const traceability = new Function(`${TRACEABILITY_JS}; return traceability;`)() as (network: FlowNetwork, origin: string, limit?: number) => Traceability | null;

/**
 * The network of a single brain, from its graph and its cards, and the gaps the index knows: the same the viewer builds
 * (dec. 263). Without `gaps`, a chain that is cut at an unresolved call ended without saying so.
 */
export function graphNetwork(graph: Graph, cards: Card[] = [], gaps: NonNullable<NetworkEntry["gaps"]> = [], code: NonNullable<NetworkEntry["code"]> = []): FlowNetwork {
  return flowNetwork({
    nodes: graph.nodes.map((n) => ({ id: n.id, type: n.type, name: n.name, file: n.type === "component" ? ((n.attributes["file"] as string | undefined) ?? null) : null, ...(n.type === "endpoint" && n.attributes["wraps"] ? { wraps: n.attributes["wraps"] as EndpointWrapper[] } : {}) })),
    edges: graph.edges.filter((e) => e.status !== "deprecated").map((e) => ({ s: e.from, h: e.to, v: e.verb, ev: e.evidence, p: e.endpoint })),
    cards: cards,
    gaps: gaps,
    code: code,
    layers: Object.fromEntries([...new Set(code.flatMap((x) => [x.from.file, x.to.file]))].map((f) => [f, layerOf(f)])),
  });
}

/** The calls between symbols of the index, for the code no walk reaches. Those a test makes are not flow. */
function codeCalls(ctx: Context): NonNullable<NetworkEntry["code"]> {
  const code = viewerSymbols(ctx);
  return code ? codeOfViewer(code) : [];
}

/** With several brains: which call of this brain another one serves (by its evidence) and which are internal. */
export interface TraceCrossings {
  outgoing: Map<string, { brain: string; endpoint: string; unconfirmed?: true }>;
  internal?: Set<string> | undefined;
  /** Calls to a service outside the project (dec. 374): the chain ends there because it leaves, not because something is missing. */
  external?: ReadonlyMap<string, { by: string; note: string | null }> | undefined;
}

/**
 * The index's gaps for the network, as the viewer sees them: each HTTP call that was not joined to an endpoint (drift:
 * no endpoint, ambiguous, no recognizable path) and each unresolved call of a method. With several brains, a call served
 * by another brain is not a gap with no destination: it is `other_brain:<brain>/<endpoint>`, and the chain continues
 * there (by querying that brain).
 */
export function indexGaps(ctx: Context, crossings?: TraceCrossings): NonNullable<NetworkEntry["gaps"]> {
  const ix = ctx.code;
  if (!ix) return [];
  const out: NonNullable<NetworkEntry["gaps"]> = [];
  for (const l of ix.pendingCalls) {
    if (crossings?.internal?.has(l.evidence)) continue;
    const outside = crossings?.external?.get(l.evidence);
    if (outside) { out.push({ pref: "", ev: l.evidence, type: "external_service", text: `${l.reference} (a service outside the project${outside.note ? `: ${outside.note}` : ""})` }); continue; }
    const other = crossings?.outgoing.get(l.evidence);
    if (other) out.push({ pref: "", ev: l.evidence, type: "other_brain", text: `${other.brain}/${other.endpoint} (${l.reference}; query it with brain: ${other.brain}${other.unconfirmed ? "; probable, not confirmed by any declared connection" : ""})` });
    else out.push({ pref: "", ev: l.evidence, text: `${l.reference} (${l.reason}${l.candidates.length ? `: ${l.candidates.join(", ")}` : ""})` });
  }
  for (const [file, e] of ix.structure) {
    for (const x of e.unresolved ?? []) out.push({ pref: "", ev: `${file}#L${x.line}`, text: `${x.call}${x.reason ? ` (${x.reason})` : ""}` });
  }
  return out;
}

/**
 * A wrapper piece as the agent reads it, on one line (like the citations of `who_calls`): `name (role, scope) @ where it
 * is registered`, and `· code Symbol` (with its file if it is another) when its code belongs to the repo. Short, because
 * it goes on every endpoint and the walk has a token budget.
 */
export function compactWrapper(w: EndpointWrapper): string {
  const base = `${w.name} (${w.role}, ${w.scope}) @ ${w.evidence}`;
  if (!w.symbol) return base;
  const i = w.symbol.lastIndexOf("#"), file = w.symbol.slice(0, i), sim = w.symbol.slice(i + 1);
  return `${base} · code ${sim}${w.evidence.startsWith(`${file}#`) ? "" : ` @ ${file}`}`;
}

const LAYER_LABELS = ["feature", "screen", "hook/component", "file", "endpoint", "service/method", "queue", "table", "external", "answer", "other"];
/** Per context, the network of each set of crossings (with a single brain, one). */
const networks = new WeakMap<Context, Map<string, FlowNetwork>>();

export interface TraceabilityParams {
  node: string;
  /** At most how many nodes (all by default): the closest to the origin stay, the rest is counted in `truncated`. */
  cap?: number;
}

/**
 * Funnels that touch data (H5, dec. 302). From a table: the methods that touch it and through which two or more
 * endpoints (or entries) reach it ONLY by passing through that method (in their walk no other one touches it), called from
 * two or more places (a permission check, a generic `save`, an audit `log`). Sorted by how many depend only on it.
 */
export function dataFunnels(ctx: Context, t: Traceability): Array<{ id: string; method: string; ev: string; endpoints: number; onlyHere: number; callers: number }> {
  const origin = t.nodes.find((n) => n.side === "origin");
  const ix = ctx.code;
  if (!ix || !origin || origin.type !== "table") return [];
  const m = new Map<string, { method: string; ev: string; endpoints: number; onlyHere: number; callers: Set<string> }>();
  for (const n of t.nodes) {
    if (n.type !== "endpoint") continue;
    const touch = new Map<string, Step[]>();
    for (const p of ix.walker.fromEndpoint(n.id).steps) {
      if (!p.touches.some((x) => x.to === origin.id)) continue;
      const k = `${p.evidence.replace(/#L\d+$/, "")}#${p.symbol}`;
      touch.set(k, [...(touch.get(k) ?? []), p]);
    }
    for (const [k, ps] of touch) {
      const x = m.get(k) ?? m.set(k, { method: ps[0]!.symbol, ev: ps[0]!.evidence, endpoints: 0, onlyHere: 0, callers: new Set() }).get(k)!;
      x.endpoints++;
      if (touch.size === 1) x.onlyHere++;
      for (const p of ps) if (p.from) x.callers.add(p.from);
    }
  }
  return [...m]
    .filter(([, x]) => x.onlyHere >= 2 && x.callers.size >= 2)
    .map(([id, x]) => ({ id, method: x.method, ev: x.ev, endpoints: x.endpoints, onlyHere: x.onlyHere, callers: x.callers.size }))
    .sort((a, b) => b.onlyHere - a.onlyHere || cmp(a.method, b.method));
}

/**
 * The MCP tool: the traceability of a node of this brain (by id, name or alias), with the layer of each step and its
 * evidence, and the gaps the index knows (unresolved calls, HTTP with no endpoint). With several brains (`crossings`),
 * what leaves over HTTP towards another brain appears as an `other_brain:` gap with the endpoint that serves it: the chain
 * continues by querying that brain (the viewer, 3D Map, draws it whole).
 */
export function traceabilityOf(ctx: Context, p: TraceabilityParams, crossings?: TraceCrossings) {
  // No limit: the whole chain (dec. 260). `limit` only if the agent asks for it.
  const cap = p.cap ?? Infinity;
  if (cap !== Infinity && (!Number.isInteger(cap) || cap < 1)) throw new QueryError("invalid_parameter", "cap must be a positive integer");
  const byCrossings = networks.get(ctx) ?? networks.set(ctx, new Map()).get(ctx)!;
  const key = crossings ? `${crossings.outgoing.size}:${[...crossings.outgoing].map(([ev, d]) => (d.unconfirmed ? `${ev}?` : ev)).join("|")}:${[...(crossings.internal ?? [])].join("|")}:${[...(crossings.external ?? [])].map(([k, v]) => `${k}=${v.note ?? ""}`).join("|")}` : "";
  let network = byCrossings.get(key);
  if (!network) byCrossings.set(key, (network = graphNetwork(ctx.graph, ctx.code ? [...ctx.code.cards.values()] : [], indexGaps(ctx, crossings), codeCalls(ctx))));
  let id = ctx.node.has(p.node) || network.wrappedVia[p.node] ? p.node : null;
  if (!id) {
    const q = normalize(p.node);
    const equal = ctx.graph.nodes.filter((n) => [n.name, ...n.aliases].some((k) => normalize(k) === q));
    // The code of a wrapper (a middleware, a guard) by its name or symbol: `isAuthed`, `protectedProcedure`.
    const wrappers = equal.length ? [] : Object.keys(network.wrappedVia).filter((k) => k.startsWith("m:") && (normalize(k.slice(k.lastIndexOf("#") + 1)) === q || network!.wrappedVia[k]!.some((w) => normalize(w.name) === q)));
    if (equal.length === 1) id = equal[0]!.id;
    else if (wrappers.length === 1) id = wrappers[0]!;
    else {
      const similar = (equal.length ? equal : ctx.graph.nodes.filter((n) => normalize(`${n.id} ${n.name}`).includes(q))).slice(0, 6).map((n) => n.id);
      throw new QueryError("unknown_node", `could not resolve the node: ${p.node}${similar.length ? ` (${similar.join(", ")}?)` : ""}`);
    }
  }
  const t = traceability(network, id, cap)!;
  // The reading of the main path (the same as the viewer's diagram): which pieces are cross-cutting and the shortcuts of
  // each caller to what a shared executor called for it.
  const v = traceView(t, traceWalks(ctx.code ? [...ctx.code.cards.values()] : []));
  const CROSS_CUTTING = { e: "shared_executor", u: "utility", c: "hidden_layer" } as const;
  const shortcuts = v.edges.filter((a) => a.by).map((a) => ({ from: a.from, to: a.to, via: a.by! }));
  // The architecture layer of each piece that is code (dec. 280): the step's, or the file's by the entry point.
  const nodeLayer = (n: Traceability["nodes"][number]): Layer | null => {
    if (n.type === "method") return n.codeLayer && n.codeLayer !== "others" ? (n.codeLayer as Layer) : NO_LAYER;
    if (n.type === "file" || n.type === "test") return layerOf(n.id);
    if (n.type === "component") {
      const a = ctx.node.get(n.id)?.attributes["file"];
      return typeof a === "string" ? layerOf(a, n.name) : null;
    }
    return null;
  };
  // Counts up front: how many pieces there are by kind, by layer (those that are code) and by depth, and how many gaps by
  // type, even if the chain comes in pages.
  const byPiece: Record<string, number> = {};
  for (const n of t.nodes) byPiece[LAYER_LABELS[n.layer] ?? "other"] = (byPiece[LAYER_LABELS[n.layer] ?? "other"] ?? 0) + 1;
  const layers = t.nodes.flatMap((n) => { const c = nodeLayer(n); return c ? [c] : []; });
  const byDepth: Record<string, number> = {};
  for (const n of [...t.nodes].sort((a, b) => a.depth - b.depth)) if (n.side !== "origin") byDepth[`${n.side === "up" ? "-" : ""}${n.depth}`] = (byDepth[`${n.side === "up" ? "-" : ""}${n.depth}`] ?? 0) + 1;
  const byGap: Record<string, number> = {};
  for (const h of t.gaps) {
    const k = h.text.includes(":") ? h.text.slice(0, h.text.indexOf(":")) : h.text;
    byGap[k] = (byGap[k] ?? 0) + 1;
  }
  const funnels = dataFunnels(ctx, t);
  return {
    origin: t.origin,
    summary: { pieces: t.nodes.length, byPiece: byPiece, ...(layers.length ? { byLayer: countByLayer(layers) } : {}), byDepth: byDepth, edges: t.edges.length, gaps: t.gaps.length, ...(t.gaps.length ? { gapsByType: byGap } : {}), ...(funnels.length ? { funnels: funnels.length } : {}) },
    // Funnels that touch the data (H5, dec. 302): methods called from many places that many endpoints pass through alone (a
    // permission check, a generic `save`). They are not cut: they are named up front with how many endpoints reach only
    // through there, to read the chain grouped instead of as "the whole API uses this table".
    ...(funnels.length ? { funnels: funnels.map(({ id: _id, ...e }) => e), funnelsNote: "these methods are funnels: many endpoints reach the data only through them (`onlyHere`). The chain is complete; read it grouped by funnel" } : {}),
    chain: t.nodes.map((n) => ({
      piece: LAYER_LABELS[n.layer] ?? "other",
      ...(nodeLayer(n) ? { layer: nodeLayer(n)! } : {}),
      id: n.id,
      ...(n.type === "method" ? { method: n.name, ev: n.ev } : { type: n.type }),
      ...(n.answers ? { answers: n.answers.map(answerText) } : {}),
      side: n.side,
      depth: n.depth,
      ...(v.hidden[n.id] ? { crossCutting: CROSS_CUTTING[v.hidden[n.id]!] } : {}),
      ...(n.role ? { role: n.role } : {}),
      ...(n.unfinished ? { unfinished: `not implemented: all it does is fail saying so (L${n.unfinished})` } : {}),
      ...(n.onlyOnFailure ? { onFailure: true } : {}),
    })),
    ...(shortcuts.length ? { shortcuts: shortcuts } : {}),
    // Error path, apart from the steps: what each piece calls only if something fails (not flow).
    ...(t.onFailure.length ? { onFailure: t.onFailure.map((f) => ({ at: f.at, calls: f.name, ev: f.ev, ...(f.role ? { role: f.role } : {}) })) } : {}),
    ...(t.usedOnFailure.length ? { usedOnFailure: t.usedOnFailure.map((u) => ({ handler: u.name, from: u.from, ev: u.ev })) } : {}),
    // Wrapping, apart from the steps: what runs before each endpoint's handler (not flow).
    ...(t.wrappedBy.length ? { wrappedBy: t.wrappedBy.map((g) => ({ endpoints: g.endpoints, chain: g.chain.map(compactWrapper) })) } : {}),
    // All the endpoints of each wrapper: if there are many, the response is split into pages (dec. 262), they are not cut.
    ...(t.wrapsTarget.length ? { wrapsTarget: t.wrapsTarget.map((w) => ({ wrapper: w.name, role: w.role, ev: w.ev, endpoints: w.endpoints, total: w.endpoints.length })) } : {}),
    edges: t.edges.map((a) => ({ from: a.from, verb: a.verb, to: a.to, ev: a.ev, ...(a.via ? { via: a.via } : {}), ...(a.columns ? { columns: a.columns } : {}) })),
    gaps: t.gaps,
    ...(t.truncated ? { truncated: t.truncated } : {}),
  };
}
