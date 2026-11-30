/**
 * El impacto de código del visor (Impacto de un símbolo o de un archivo) sobre sus datos (`D.codigo`, `simbolosDelVisor`
 * del core): arma el índice corto y la entrada de `impactoDeCodigo`, la misma función del core que usa `impacto` del
 * MCP (dec. 283). Aparte del resto de Impacto para poder probar que las dos respuestas coinciden. JavaScript plano en
 * `String.raw`: sin backticks ni `${`. Necesita `IMPACTO_CODIGO_JS` y `SUBIR_JS`.
 */
export const IMPACTO_VISOR_JS = String.raw`
/** Los símbolos del índice de código, por id ("repo:ruta#Nombre", como los cita el motor) y por posición. */
function indiceDelVisor(COD) {
  var X = { SIMS: [], SIM: {}, simsDeArchivo: {}, llamanA: {}, llamaDe: {}, atiendeDe: {} };
  if (!COD) return X;
  COD.archivos.forEach(function (a) {
    var lista = X.simsDeArchivo[a[0]] = [];
    a[1].forEach(function (x) { var y = { id: a[0] + "#" + x[0], n: x[0], t: x[1], a: a[0], l: x[2], i: X.SIMS.length }; X.SIMS.push(y); X.SIM[y.id] = y; lista.push(y.i); });
  });
  var arista = function (v) { return function (r) { (X.llamanA[r[0]] = X.llamanA[r[0]] || []).push({ o: r[1], l: r[2], v: v, x: r[3] || null }); (X.llamaDe[r[1]] = X.llamaDe[r[1]] || []).push({ o: r[0], l: r[2], v: v, x: r[3] || null }); }; };
  COD.llaman.forEach(arista("llama_a"));
  COD.usan.forEach(arista("usa"));
  COD.atiende.forEach(function (r) { (X.atiendeDe[r[0]] = X.atiendeDe[r[0]] || []).push(r[1]); });
  return X;
}
/**
 * El impacto de un símbolo o de un archivo (id): las llamadas y usos del índice, los puentes al grafo (el endpoint que
 * atiende un símbolo alcanzado, el que envuelve y la funcionalidad dueña de su archivo, como el motor: la que nombra
 * el archivo o una carpeta que lo contiene) y el impacto del grafo desde ahí. niveles[i]: la profundidad i + 1.
 * G: { nodes (los del visor, con "at"), fichas, deps, porId }.
 */
function impactoDelVisor(id, X, G) {
  if (!X.envuelvePorSim) {
    X.envuelvePorSim = {};
    // Con varios cerebros los símbolos del visor llevan "cerebro/" adelante, como el id del endpoint; el de la envoltura no.
    (G.nodes || []).forEach(function (n) {
      var b = n.id.indexOf("/"), dp = n.id.indexOf(":"), pre = b > 0 && (dp < 0 || b < dp) ? n.id.slice(0, b + 1) : "";
      ((n.at && n.at.envuelve) || []).forEach(function (w) { if (w.simbolo) (X.envuelvePorSim[pre + w.simbolo] = X.envuelvePorSim[pre + w.simbolo] || []).push(n.id); });
    });
    X.duenas = {};
  }
  // Con varios cerebros, archivo y funcionalidad llevan "cerebro/" adelante; el código de la ficha, a veces no.
  var partir = function (x) { var b = x.indexOf("/"), d = x.indexOf(":"); return b > 0 && (d < 0 || b < d) ? { pre: x.slice(0, b + 1), r: x.slice(b + 1) } : { pre: "", r: x }; };
  var duenasDe = function (a) {
    if (X.duenas[a]) return X.duenas[a];
    var out = [], pa = partir(a);
    (G.fichas || []).forEach(function (f) {
      if (partir(f.id).pre !== pa.pre) return;
      if ((f.codigo || []).some(function (c) { var r = partir(c).r; return pa.r === r || pa.r.indexOf(r + "/") === 0; })) out.push(f.id);
    });
    return (X.duenas[a] = out);
  };
  var origen = X.SIM[id] ? [X.SIM[id].i] : X.simsDeArchivo[id] || [];
  return impactoDeCodigo(origen.map(function (i) { return X.SIMS[i].id; }), {
    sube: function (sid) { var s = X.SIM[sid]; return s ? (X.llamanA[s.i] || []).map(function (r) { return { o: X.SIMS[r.o].id, v: r.v, x: r.x }; }) : []; },
    clase: function (sid) { var h = sid.indexOf("#"), p = sid.lastIndexOf("."); return p > h && h > 0 ? sid.slice(sid.indexOf(":") + 1, p) : null; },
    puentes: function (sid) {
      var x = X.SIM[sid], out = [];
      if (!x) return out;
      (X.atiendeDe[x.i] || []).forEach(function (ep) { out.push({ id: ep, verbo: "se_atiende_con" }); });
      (X.envuelvePorSim[sid] || []).forEach(function (ep) { out.push({ id: ep, verbo: "envuelve" }); });
      duenasDe(x.a).forEach(function (f) { out.push({ id: f, verbo: "tiene_codigo", via: x.a === id ? id : sid }); });
      return out;
    },
    deps: G.deps,
    esPieza: function (pid) { return !!G.porId[pid]; },
    marcados: [id]
  });
}
`;
