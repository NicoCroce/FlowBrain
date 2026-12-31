/**
 * The figure of a feature, in Home (dec. 444): a neuron with one dot for each screen, endpoint and table that makes it work. A few
 * branches leave the center and each opens into up to four tips, so one with many pieces is still light. The same feature is
 * always drawn the same. It sets `window.neuronBrain`. Plain JavaScript inside `String.raw`: no backticks or `${`.
 */
export const NEURON_CSS = String.raw`
.ne { flex: none; display: block; width: 124px; height: 124px; } .ne path { fill: none; stroke-linecap: round; } .ne .ne-stem { stroke: #A9B8F5; stroke-opacity: .62; stroke-width: .7; }
.ne-screen { --ne: #E9A6F3; } .ne-endpoint { --ne: #A5DDFB; } .ne-table { --ne: #8FE3B0; }
.ne .ne-twig { stroke: var(--ne); stroke-opacity: .55; stroke-width: .45; } .ne .ne-halo { fill: var(--ne); fill-opacity: .13; } .ne .ne-tip { fill: var(--ne); }
.ne-key { display: inline-flex; align-items: center; gap: 6px; } .ne-key::before { content: ""; width: 8px; height: 8px; border-radius: 50%; background: var(--ne); }
`;

export const NEURON_JS = String.raw`
(function () {
  "use strict";
  var KINDS = ["screen", "endpoint", "table"];
  // parts: how many of each kind. seed: what makes it always the same drawing.
  function draw(parts, seed, says) {
    var s = 7, i; seed = String(seed);
    for (i = 0; i < seed.length; i++) s = (s * 31 + seed.charCodeAt(i)) % 2147483646 + 1;
    var R = function () { s = (s * 16807) % 2147483647; return s / 2147483647; };
    var n = function (v) { return v.toFixed(1); }, at = function (r, a) { return [60 + r * Math.cos(a), 60 + r * Math.sin(a)]; };
    var dot = function (p, r) { return "M" + n(p[0] - r) + " " + n(p[1]) + "a" + r + " " + r + " 0 1 0 " + 2 * r + " 0a" + r + " " + r + " 0 1 0 " + -2 * r + " 0"; };
    var total = 0, branches = [], W = 0, stem = "", twig = {}, tip = {}, halo = {};
    KINDS.forEach(function (k) {
      var c = parts[k] || 0, m = Math.ceil(c / 4), j;
      total += c; twig[k] = tip[k] = halo[k] = "";
      for (j = 0; j < m; j++) { var q = Math.floor(c / m) + (j < c % m ? 1 : 0); branches.push([k, q]); W += 0.9 + q; }
    });
    var size = Number(Math.max(0.8, Math.min(1.8, 5.8 / Math.sqrt(total || 1))).toFixed(2)), wide = Number((size * 2.3).toFixed(2));
    R(); R(); R();
    var a = R() * 6.2832;
    branches.forEach(function (b) {
      var k = b[0], c = b[1], arc = 6.2832 * (0.9 + c) / W, mid = a + arc / 2, open = Math.min(arc * 0.74, 0.5 * c), rf = 15 + 7 * R(), p = at(rf, mid), h = at(rf * 0.55, mid + 0.5 * (R() - 0.5)), u;
      a += arc;
      stem += "M60 60Q" + n(h[0]) + " " + n(h[1]) + " " + n(p[0]) + " " + n(p[1]);
      for (u = 0; u < c; u++) {
        var g = mid + (c > 1 ? open * (u / (c - 1) - 0.5) : 0.25 * (R() - 0.5)), r = 38 + 15 * R(), e = at(r, g), v = at(rf + (r - rf) * 0.5, mid + (g - mid) * 0.35);
        twig[k] += "M" + n(p[0]) + " " + n(p[1]) + "Q" + n(v[0]) + " " + n(v[1]) + " " + n(e[0]) + " " + n(e[1]);
        tip[k] += dot(e, size); halo[k] += dot(e, wide);
      }
    });
    var path = function (cls, d) { return d ? '<path class="' + cls + '" d="' + d + '"/>' : ""; };
    return '<svg class="ne" viewBox="0 0 120 120" role="img" aria-label="' + says + '"><title>' + says + '</title><defs><radialGradient id="ne-soma"><stop offset="0" stop-color="#AFC0FF" stop-opacity=".55"/><stop offset=".35" stop-color="#6F89FF" stop-opacity=".16"/><stop offset="1" stop-color="#6F89FF" stop-opacity="0"/></radialGradient></defs><circle cx="60" cy="60" r="21" fill="url(#ne-soma)"/>' +
      path("ne-stem", stem) + KINDS.map(function (k) { return tip[k] ? '<g class="ne-' + k + '">' + path("ne-twig", twig[k]) + path("ne-halo", halo[k]) + path("ne-tip", tip[k]) + "</g>" : ""; }).join("") + '<circle cx="60" cy="60" r="2.3" fill="#FFFFFF"/></svg>';
  }
  window.neuronBrain = { draw: draw };
})();
`;
