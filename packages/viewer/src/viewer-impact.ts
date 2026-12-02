/**
 * The viewer's code impact (Impact of a symbol or a file) over its data (`D.code`, the core's `viewerSymbols`):
 * builds the short index and the entry of `codeImpact`, the same core function the MCP `impact` uses
 * (dec. 283). Kept apart from the rest of Impact so it can be tested that the two answers match. Plain JavaScript in
 * `String.raw`: no backticks or `${`. It needs `CODE_IMPACT_JS` and `ASCEND_JS`.
 */
export const VIEWER_IMPACT_JS = String.raw`
/** The symbols of the code index, by id ("repo:path#Name", as the engine cites them) and by position. */
function viewerIndex(COD) {
  var X = { SIMS: [], SIM: {}, simsOfFile: {}, call: {}, callsOf: {}, handlerOf: {} };
  if (!COD) return X;
  COD.files.forEach(function (a) {
    var list = X.simsOfFile[a[0]] = [];
    a[1].forEach(function (x) { var y = { id: a[0] + "#" + x[0], n: x[0], t: x[1], to: a[0], l: x[2], i: X.SIMS.length }; X.SIMS.push(y); X.SIM[y.id] = y; list.push(y.i); });
  });
  var edge = function (v) { return function (r) { (X.call[r[0]] = X.call[r[0]] || []).push({ o: r[1], l: r[2], v: v, x: r[3] || null }); (X.callsOf[r[1]] = X.callsOf[r[1]] || []).push({ o: r[0], l: r[2], v: v, x: r[3] || null }); }; };
  COD.call.forEach(edge("calls"));
  COD.use.forEach(edge("uses"));
  COD.handler.forEach(function (r) { (X.handlerOf[r[0]] = X.handlerOf[r[0]] || []).push(r[1]); });
  return X;
}
/**
 * The impact of a symbol or a file (id): the index's calls and uses, the bridges to the graph (the endpoint that
 * serves a reached symbol, the one that wraps and the feature that owns its file, like the engine: the one named by
 * the file or a folder containing it) and the graph's impact from there. levels[i]: depth i + 1.
 * G: { nodes (the viewer's, with "at"), cards, deps, byId }.
 */
function viewerImpact(id, X, G) {
  if (!X.wrapsBySim) {
    X.wrapsBySim = {};
    // With several brains the viewer's symbols carry "brain/" in front, like the endpoint's id; the wrapper's does not.
    (G.nodes || []).forEach(function (n) {
      var b = n.id.indexOf("/"), dp = n.id.indexOf(":"), pre = b > 0 && (dp < 0 || b < dp) ? n.id.slice(0, b + 1) : "";
      ((n.at && n.at.wraps) || []).forEach(function (w) { if (w.symbol) (X.wrapsBySim[pre + w.symbol] = X.wrapsBySim[pre + w.symbol] || []).push(n.id); });
    });
    X.owners = {};
  }
  // With several brains, file and feature carry "brain/" in front; the card's code, sometimes not.
  var split = function (x) { var b = x.indexOf("/"), d = x.indexOf(":"); return b > 0 && (d < 0 || b < d) ? { pre: x.slice(0, b + 1), r: x.slice(b + 1) } : { pre: "", r: x }; };
  var ownersOf = function (a) {
    if (X.owners[a]) return X.owners[a];
    var out = [], pa = split(a);
    (G.cards || []).forEach(function (f) {
      if (split(f.id).pre !== pa.pre) return;
      if ((f.code || []).some(function (c) { var r = split(c).r; return pa.r === r || pa.r.indexOf(r + "/") === 0; })) out.push(f.id);
    });
    return (X.owners[a] = out);
  };
  var origin = X.SIM[id] ? [X.SIM[id].i] : X.simsOfFile[id] || [];
  return codeImpact(origin.map(function (i) { return X.SIMS[i].id; }), {
    ascends: function (sid) { var s = X.SIM[sid]; return s ? (X.call[s.i] || []).map(function (r) { return { o: X.SIMS[r.o].id, v: r.v, x: r.x }; }) : []; },
    class: function (sid) { var h = sid.indexOf("#"), p = sid.lastIndexOf("."); return p > h && h > 0 ? sid.slice(sid.indexOf(":") + 1, p) : null; },
    bridges: function (sid) {
      var x = X.SIM[sid], out = [];
      if (!x) return out;
      (X.handlerOf[x.i] || []).forEach(function (ep) { out.push({ id: ep, verb: "handled_by" }); });
      (X.wrapsBySim[sid] || []).forEach(function (ep) { out.push({ id: ep, verb: "envuelve" }); });
      ownersOf(x.to).forEach(function (f) { out.push({ id: f, verb: "has_code", via: x.to === id ? id : sid }); });
      return out;
    },
    deps: G.deps,
    isPiece: function (pid) { return !!G.byId[pid]; },
    marked: [id]
  });
}
`;
