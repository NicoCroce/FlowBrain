/**
 * Which polygon vertex each brain goes on, so the lines between brains do not cross.
 *
 * Plain JavaScript inside `String.raw` (no backticks or `${`): the 3D map uses it in the browser and the tests
 * evaluate it with `new Function`.
 *
 * With the brains on the vertices of a convex polygon, two lines (a-b) and (c-d) cross if and only if their endpoints
 * alternate around the polygon. Every assignment is tried with the first brain fixed at vertex 0
 * (the one at the back): with the cap of 8 brains that is 5,040. The one with the fewest crossings wins, weighing each pair of crossings by
 * how many calls each line carries; on equal crossings, the one that leaves the brains that talk to each other most closer (in vertices);
 * on equal distance, the first in order, so the result is always the same.
 */
export const BRAINS_ORDER_JS = String.raw`
function orderNoCrossings(nc, pairs) {
  var identity = [];
  for (var i = 0; i < nc; i++) identity.push(i);
  if (nc < 4) return identity;
  // Weight of each pair of brains: how many relations go between them, in either direction.
  var weight = {}, lines = [];
  pairs.forEach(function (p) {
    var a = Math.min(p[0], p[1]), b = Math.max(p[0], p[1]);
    if (a === b || a < 0 || b >= nc) return;
    var k = a + "-" + b;
    if (!weight[k]) { weight[k] = 0; lines.push([a, b]); }
    weight[k]++;
  });
  lines.forEach(function (l) { l.push(weight[l[0] + "-" + l[1]]); });
  if (lines.length < 2) return identity;
  var inside = function (x, p, q) { return p < x && x < q; };
  var cost = function (slot) {
    var crossings = 0, long = 0;
    for (var i = 0; i < lines.length; i++) {
      var p = Math.min(slot[lines[i][0]], slot[lines[i][1]]), q = Math.max(slot[lines[i][0]], slot[lines[i][1]]);
      long += lines[i][2] * Math.min(q - p, nc - (q - p));
      for (var j = i + 1; j < lines.length; j++) {
        var r = slot[lines[j][0]], s = slot[lines[j][1]];
        if (r === p || r === q || s === p || s === q) continue;
        if (inside(r, p, q) !== inside(s, p, q)) crossings += lines[i][2] * lines[j][2];
      }
    }
    return [crossings, long];
  };
  var best = identity.slice(), bestCost = cost(best);
  var slot = identity.slice(), used = [true];
  for (var u = 1; u < nc; u++) used.push(false);
  // Brain c (from 1) on each free vertex, in order: walks the assignments in lexicographic order.
  var test = function (c) {
    if (c === nc) {
      var k = cost(slot);
      if (k[0] < bestCost[0] || (k[0] === bestCost[0] && k[1] < bestCost[1])) { best = slot.slice(); bestCost = k; }
      return;
    }
    for (var v = 1; v < nc; v++) {
      if (used[v]) continue;
      used[v] = true; slot[c] = v;
      test(c + 1);
      used[v] = false;
    }
  };
  test(1);
  return best;
}
`;
