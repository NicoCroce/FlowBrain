/**
 * The "Map" tab of a change (`#/change/<id>/map`): one use case at a time, and for it one card per path, from the screen to
 * the data in five columns (screen, front, way into the server, server, data). Each place the path goes to is a branch of its
 * own, so no line crosses another; what two branches share is in both. What the change touches stands out and what it does
 * not is folded, saying how many steps there are. The chosen step, with its rules and their tests, stays in view below.
 *
 * It reads `map.cases` (`paths.ts` of the CLI) and sets `window.changesMap`; the screen (viewer-changes) owns the state and
 * calls `paint(analysis, state, helpers)`. Plain JavaScript inside `String.raw`: no backticks or `${`.
 */
export const CHANGES_MAP_JS = String.raw`
(function () {
  "use strict";
  // Paths shown at once: the rest are one click away, with their number.
  var SHOWN = 5;
  var say = window.changesSay || function (t) { return String(t); };

  function paint(A, S, h) {
    var M = A.map, L = h.L, esc = h.esc, num = h.num, byId = {}, caseOf = {}, read = {};
    var list = h.elem("ch-maplist"), main = h.elem("ch-mapmain"), det = h.elem("ch-mapdet"), rest = h.elem("ch-maprest");
    var pl = function (n, a, b, c, d) { return L(num(n) + " " + (n === 1 ? a : b), num(n) + " " + (n === 1 ? c : d)); };
    // Names and paths may break after a dot, a slash or an underscore, never in the middle of a word.
    var soft = function (t) { return esc(t).replace(/([.\/_:])/g, "$1<wbr>"); };
    M.nodes.forEach(function (n) { byId[n.id] = n; });
    (A.cases || []).forEach(function (c) { caseOf[c.id] = c; });
    (M.cases || []).forEach(function (c) { read[c.id] = c; });
    var here = h.isPr ? L("Changes in this PR", "Cambia en este PR") : L("Changes in this branch", "Cambia en esta rama");
    var notices = (M.notices || []).length ? '<ul class="ch-list">' + M.notices.map(function (t) { return "<li>" + esc(say(t)) + "</li>"; }).join("") + "</ul>" : "";
    var ids = (A.cases || []).map(function (c) { return c.id; });
    if (read[""]) ids.push("");
    if (rest) rest.innerHTML = unplaced();
    if (!ids.length) {
      if (list) list.innerHTML = "";
      if (det) det.innerHTML = "";
      if (main) main.innerHTML = '<div class="ch-note">' + L("The map is empty: no use case reaches this change.", "El mapa está vacío: ningún caso de uso llega a este cambio.") + notices + "</div>";
      return;
    }
    if (ids.indexOf(S.mapCase) < 0) S.mapCase = ids[0];
    var id = S.mapCase, c = caseOf[id] || null, P = read[id] || { paths: [], others: [], loose: [] };
    var ruleOf = {};
    (c ? c.rules : []).forEach(function (r) { ruleOf[r.id] = r; });

    // ---------- The list of use cases
    // By rule as the case says it: the tests that were already there and this change alters, not yet reviewed.
    var alteredIn = function (x, r) { var f = r.source || { feature: x.feature.id, id: r.id }; return (A.altered || []).filter(function (t) { return !t.reviewed && t.rules.some(function (y) { return y.feature.id === f.feature && y.id === f.id; }); }); };
    var alteredOf = function (x, rs) { var seen = {}; rs.forEach(function (r) { alteredIn(x, r).forEach(function (t) { seen[t.key] = 1; }); }); return Object.keys(seen).length; };
    var alteredText = function (n) { return pl(n, "existing test altered", "existing tests altered", "test existente alterado", "tests existentes alterados"); };
    var missing = function (x) { return x.rules.filter(function (r) { return r.missing; }).length; };
    var title = function (k) { return k === "" ? L("Changed code in no use case", "Código que cambia sin caso de uso") : h.caseTitle(caseOf[k]); };
    if (list) list.innerHTML = '<h3 class="ch-mlh">' + L("Use cases", "Casos de uso") + ' <span class="ch-soft">' + num(ids.length - (read[""] ? 1 : 0)) + "</span></h3>" + ids.map(function (k) {
      var x = caseOf[k], m = x ? missing(x) : 0, on = k === id;
      var note = !x ? ["ch-mid", pl(read[""].paths.length, "path", "paths", "camino", "caminos")] : m ? ["ch-tatt", pl(m, "rule with no test", "rules with no test", "regla sin test", "reglas sin test")] : ["ch-tok", L("With tests", "Con test")];
      return '<button type="button" class="ch-mcase' + (on ? " on" : "") + '" aria-pressed="' + on + '" data-a="mapcase" data-k="' + esc(k) + '" data-f="mc-' + esc(k) + '"' + (x ? ' title="' + esc(x.feature.name) + '"' : "") + "><span>" + esc(title(k)) + '</span><i class="' + note[0] + '">' + note[1] + "</i>" + (x && alteredOf(x, x.rules) ? '<i class="ch-twarn">' + alteredText(alteredOf(x, x.rules)) + "</i>" : "") + "</button>";
    }).join("");

    // ---------- What the case has
    var all = {}, chosen = null;
    var each = function (p, f) { p.from.forEach(function (w) { w.forEach(f); }); p.entry.forEach(f); p.branches.forEach(function (b) { b.steps.forEach(f); b.data.forEach(f); }); };
    P.paths.forEach(function (p) { each(p, function (s) { if (byId[s.id]) all[s.id] = true; }); });
    var pieces = Object.keys(all), changes = pieces.filter(function (k) { return byId[k].state === "changed"; }).length;
    var bad = function (s) { return (s.rules || []).some(function (r) { return ruleOf[r] && ruleOf[r].missing; }); };
    if (!all[S.mapSel]) {
      // It opens on what is left to do: a step whose rule has no test; if none, one that changes.
      P.paths.forEach(function (p) { each(p, function (s) { if (!chosen && bad(s)) chosen = s.id; }); });
      P.paths.forEach(function (p) { each(p, function (s) { if (!chosen && byId[s.id] && byId[s.id].state === "changed") chosen = s.id; }); });
      S.mapSel = chosen || pieces[0] || "";
    }

    // ---------- A step
    var where = function (n) { var m = /([^\/:#]+)#L(\d+)/.exec(n.ev || ""); return m ? m[1] + ":" + m[2] : n.ev ? String(n.ev).split("/").pop() : ""; };
    var VERB = function (v) { return { reads_from: L("reads", "lee"), writes_to: L("writes", "escribe"), publishes_to: L("publishes", "publica"), calls: L("calls", "llama") }[v] || v; };
    var verbs = function (n, vs) {
      if (n.type === "ext") return L("external service", "servicio externo");
      if (n.type === "endpoint") return L("another service", "otro servicio");
      return vs.map(VERB).join(L(" and ", " y "));
    };
    function tag(s) {
      var rs = (s.rules || []).map(function (r) { return ruleOf[r]; }).filter(Boolean);
      if (!rs.length) return "";
      var no = rs.filter(function (r) { return r.missing; }).length, failed = rs.some(function (r) { return r.tests.some(function (t) { return t.result === "failed"; }); });
      var t = pl(rs.length, "rule", "rules", "regla", "reglas") + " · " + (failed ? L("a test fails", "un test falla") : no ? (no === rs.length ? L("no test", "sin test") : L(num(no) + " with no test", num(no) + " sin test")) : L("with tests", "con test"));
      return '<span class="t ' + (failed ? "ch-tbad" : no ? "ch-tatt" : "ch-tok") + '">' + t + "</span>" + (alteredOf(c, rs) ? '<span class="t ch-twarn">' + alteredText(alteredOf(c, rs)) + "</span>" : "");
    }
    var drawn = 0;
    function stepHtml(s, second) {
      var n = byId[s.id];
      if (!n) return "";
      var sel = S.mapSel === s.id, cov = n.coverage && n.coverage.total > 0 ? n.coverage : null, loc = second || where(n);
      return '<button type="button" class="ch-step ' + n.state + (sel ? " sel" : "") + '" data-a="mapsel" data-k="' + esc(s.id) + '" data-f="ms-' + drawn++ + '" aria-pressed="' + sel + '"><span class="n">' + soft(n.name) + "</span>" + (loc ? '<span class="f">' + soft(loc) + "</span>" : "") + tag(s) +
        (cov ? '<span class="t ' + (cov.covered < cov.total ? "ch-tatt" : "ch-tok") + '">' + L(num(cov.covered) + " of " + num(cov.total) + " lines covered", num(cov.covered) + " de " + num(cov.total) + " líneas cubiertas") + "</span>" : "") + "</button>";
    }
    // Steps in a row that do not change and hold no rule are folded, and so are the pieces that change beside the path.
    var kind = function (s) {
      var n = byId[s.id];
      if (!n || (s.rules || []).length || n.type === "screen" || n.type === "endpoint") return "";
      return n.state === "affected" ? "same" : s.aside ? "beside" : "";
    };
    function stepsHtml(steps, key) {
      var out = "", i = 0;
      while (i < steps.length) {
        var k = kind(steps[i]), j = i + 1;
        while (k && j < steps.length && kind(steps[j]) === k) j++;
        var run = steps.filter(function (_, x) { return x >= i && x < j; }), fk = key + "-" + i, open = S.mapAll || !!S.mapOpen[fk];
        if (!k || run.length < 2) out += run.map(function (s) { return stepHtml(s); }).join("");
        else {
          if (open) out += run.map(function (s) { return stepHtml(s); }).join("");
          if (!S.mapAll) out += '<button type="button" class="ch-fold ' + k + '" data-a="mapfold" data-k="' + esc(fk) + '" data-f="' + esc(fk) + '" aria-expanded="' + open + '">' + (open ? L("Fold ", "Plegar ") + pl(run.length, "step", "steps", "paso", "pasos") :
            k === "same" ? "+ " + pl(run.length, "step that does not change", "steps that do not change", "paso sin cambios", "pasos sin cambios") : "+ " + pl(run.length, "more piece that changes here", "more pieces that change here", "pieza más que cambia acá", "piezas más que cambian acá")) + "</button>";
        }
        i = j;
      }
      return out;
    }

    // ---------- A path
    var AR = '<div class="ch-ar" aria-hidden="true"></div>';
    var cell = function (label, inner) { return '<div class="ch-mst"><span class="ch-mlbl">' + label + "</span>" + inner + "</div>"; };
    function pathHtml(p, i) {
      var key = "p" + i, way = p.from[S.mapWay[p.endpoint || key] || 0] || [], first = way[0], front = way.filter(function (_, x) { return x > 0; });
      var isScreen = !first || (byId[first.id] && byId[first.id].type === "screen");
      var cStart = isScreen ? L("Screen", "Pantalla") : L("Start", "Inicio"), cFront = L("Front", "Front"), cIn = L("Into the server", "Entrada al server"), cServer = L("Server", "Server"), cData = L("Data", "Datos");
      var start = first ? stepHtml(first) : '<p class="ch-s ch-soft">' + L("Nothing indexed calls it.", "Nada de lo indexado lo llama.") + "</p>";
      if (p.from.length > 1) start += waysHtml(p, key);
      if (p.endpoint === null) return '<section class="ch-card ch-mpath"><div class="ch-mgrid only"><div class="ch-mcols" aria-hidden="true"><span>' + cStart + "</span><span></span><span>" + cFront + "</span></div>" + cell(cStart, start) + AR + cell(cFront, stepsHtml(front, key + "f") || "") + '</div><p class="ch-s ch-mid ch-mfoot">' + L("This path calls no endpoint.", "Este camino no llama a ningún endpoint.") + "</p></section>";
      var last = p.branches.length - 1;
      return '<section class="ch-card ch-mpath"><div class="ch-mgrid"><div class="ch-mcols" aria-hidden="true"><span>' + cStart + "</span><span></span><span>" + cFront + "</span><span></span><span>" + cIn + '</span><div class="ch-mbr"><span></span><span>' + cServer + "</span><span></span><span>" + cData + "</span></div></div>" +
        cell(cStart, start) + AR + cell(cFront, stepsHtml(front, key + "f") || '<p class="ch-s ch-soft">—</p>') + AR + cell(cIn, stepsHtml(p.entry, key + "e")) +
        '<div class="ch-mbrs">' + p.branches.map(function (b, x) {
          return '<div class="ch-mbr' + (last === 0 ? " one" : x === 0 ? " first" : x === last ? " last" : "") + '">' + AR + cell(cServer, stepsHtml(b.steps, key + "b" + x) || '<p class="ch-s ch-soft">—</p>') + (b.data.length ? AR + cell(cData, b.data.map(function (d) { var n = byId[d.id]; return n ? stepHtml(d, verbs(n, d.verbs)) : ""; }).join("")) : "") + "</div>";
        }).join("") + "</div></div></section>";
    }
    // Several screens may get to the same endpoint: one is drawn and the others are chosen by name.
    function waysHtml(p, key) {
      var k = p.endpoint || key, at = S.mapWay[k] || 0, open = !!S.mapOpen["w" + key];
      return '<button type="button" class="ch-fold same" data-a="mapfold" data-k="w' + key + '" data-f="w' + key + '" aria-expanded="' + open + '">' + (open ? L("Fold", "Plegar") : "+ " + pl(p.from.length - 1, "other way here", "other ways here", "camino más hasta acá", "caminos más hasta acá")) + "</button>" +
        (open ? p.from.map(function (w, x) { return x === at ? "" : '<button type="button" class="ch-fold" data-a="mapway" data-k="' + esc(x + "|" + k) + '">' + soft(byId[w[0].id] ? byId[w[0].id].name : w[0].id) + "</button>"; }).join("") : "");
    }

    var ruleLine = function (r) {
      var failed = r.tests.some(function (t) { return t.result === "failed"; });
      var st = failed ? ["ch-bad", L("A test fails", "Un test falla")] : r.missing ? ["ch-att", L("Untested", "Sin test")] : r.manual ? ["", L("By hand", "A mano")] : ["ch-ok", L("With a test", "Con test")];
      return '<div class="ch-mrule"><span class="ch-chip ' + st[0] + '">' + st[1] + "</span>" + (c && alteredIn(c, r).length ? '<a class="ch-chip ch-att" href="' + esc(h.href("tests", { show: "altered" })) + '">' + L("Its existing test changes", "Cambia un test que ya tenía") + "</a>" : "") + "<p>" + esc(r.text) + "</p></div>";
    };
    if (main) {
      var m0 = c ? missing(c) : 0, shown = P.paths.filter(function (_, i) { return S.mapMore || i < SHOWN; });
      var text = !P.paths.length ? L("No path of the index goes through the code of its rules, so there is nothing to draw.", "Ningún camino del índice pasa por el código de sus reglas, así que no hay qué dibujar.") :
        pl(P.paths.length, "path", "paths", "camino", "caminos") + ". " + (changes ? L(num(changes) + " of its " + num(pieces.length) + " pieces " + (changes === 1 ? "changes" : "change") + ".", (changes === 1 ? "Cambia 1" : "Cambian " + num(changes)) + " de sus " + num(pieces.length) + " piezas.") : L("None of its steps changes here: it is listed because a test that verifies it changed, or because it uses code that did.", "Ninguno de sus pasos cambia acá: aparece porque cambió un test que lo verifica o porque usa código que cambió.")) +
        (c ? " " + (m0 ? pl(m0, "rule has no test.", "rules have no test.", "regla sin test.", "reglas sin test.") : L("All its rules have a test.", "Todas sus reglas tienen test.")) : "");
      var loose = (P.loose || []).map(function (r) { return ruleOf[r]; }).filter(Boolean);
      main.innerHTML = '<div class="ch-stack" style="gap:8px"><div class="ch-row ch-sp"><h2 style="font-size:20px">' + esc(title(id)) + "</h2>" +
        (P.paths.length ? '<button type="button" class="ch-b" data-a="mapall" data-f="mapall" aria-pressed="' + !!S.mapAll + '">' + (S.mapAll ? L("Fold what does not change", "Plegar lo que no cambia") : L("Show every step", "Mostrar todos los pasos")) + "</button>" : "") + '</div><p class="ch-mid">' + text + "</p>" +
        '<div class="ch-row ch-s ch-mid"><span class="ch-mleg"><i class="changed"></i>' + here + "</span>" + (pieces.some(function (k) { return byId[k].state === "related"; }) ? '<span class="ch-mleg"><i class="related"></i>' + L("Changes in the related PR", "Cambia en el PR relacionado") + "</span>" : "") + '<span class="ch-mleg"><i></i>' + L("Does not change", "No cambia") + "</span></div></div>" +
        shown.map(pathHtml).join("") +
        (P.paths.length > SHOWN ? '<button type="button" class="ch-b" data-a="mapmore" data-f="mapmore" aria-expanded="' + !!S.mapMore + '">' + (S.mapMore ? L("Show fewer paths", "Mostrar menos caminos") : L("Show the other " + num(P.paths.length - SHOWN) + " paths", "Mostrar los otros " + num(P.paths.length - SHOWN) + " caminos")) + "</button>" : "") +
        (loose.length ? '<section class="ch-stack"><h3>' + L("Rules whose code is not a step of these paths", "Reglas cuyo código no es un paso de estos caminos") + '</h3><p class="ch-s ch-mid">' + L("It is a type, a data schema or code that no endpoint or screen runs.", "Es un tipo, un esquema de datos o código que ningún endpoint ni pantalla ejecuta.") + "</p>" + loose.map(ruleLine).join("") + "</section>" : "") +
        ((P.others || []).length ? '<p class="ch-s ch-mid">' + L("The same screens also call, for something else: ", "Las mismas pantallas también llaman, para otra cosa: ") + P.others.map(function (k) { return '<span class="ch-m">' + esc(byId[k] ? byId[k].name : k) + "</span>"; }).join(", ") + ".</p>" : "") + notices;
    }

    // ---------- The chosen step
    if (det) {
      var s = byId[S.mapSel], mine = [];
      P.paths.forEach(function (p) { each(p, function (x) { if (x.id === S.mapSel) (x.rules || []).forEach(function (r) { if (mine.indexOf(r) < 0) mine.push(r); }); }); });
      mine = mine.map(function (r) { return ruleOf[r]; }).filter(Boolean);
      var ST = { changed: [here, "ch-att"], related: [L("Changes in the related PR", "Cambia en el PR relacionado"), "ch-blu"], affected: [L("Does not change", "No cambia"), ""] };
      det.innerHTML = !s ? "" : '<section class="ch-card ch-stack ch-mdet" aria-live="polite"><div class="ch-row ch-sp"><div class="ch-row"><h3 style="overflow-wrap:anywhere">' + esc(s.name) + '</h3><span class="ch-chip ' + ST[s.state][1] + '">' + ST[s.state][0] + '</span><span class="ch-chip">' + esc(s.brain) + '</span></div><div class="ch-row ch-s">' +
        (s.file ? '<a href="' + esc(h.href("code", { file: s.file })) + '">' + L("See the diff", "Ver el diff") + "</a>" : "") + (c ? '<a href="' + esc(h.href("tests", { "case": id })) + '">' + L("See the tests of the case", "Ver las pruebas del caso") + "</a>" : "") + "</div></div>" + (s.ev ? '<p class="ch-m ch-mid">' + esc(s.ev) + "</p>" : "") +
        (mine.length ? mine.map(ruleLine).join("") : '<p class="ch-s ch-mid">' + L("No rule of this case points at this step.", "Ninguna regla de este caso apunta a este paso.") + "</p>") + "</section>";
    }

    // ---------- What changes and is no step
    function unplaced() {
      var xs = M.unplaced || [], n = xs.reduce(function (t, x) { return t + x.symbols.length; }, 0);
      if (!xs.length) return "";
      return '<section class="ch-stack ch-mrest"><h3>' + L("Changed, but no step of any path", "Cambió, pero no es un paso de ningún camino") + '</h3><p class="ch-mid">' +
        (n ? pl(n, "piece", "pieces", "pieza", "piezas") + L(" in ", " en ") : "") + pl(xs.length, "file", "files", "archivo", "archivos") + ". " + L("They are usually types, constants and wiring, or code no endpoint or screen of the index runs.", "Suelen ser tipos, constantes y armado, o código que ningún endpoint ni pantalla del índice ejecuta.") + "</p>" +
        '<div><button type="button" class="ch-b" data-a="maprest" data-f="maprest" aria-expanded="' + !!S.mapRest + '">' + (S.mapRest ? L("Hide the files", "Ocultar los archivos") : L("See the files", "Ver los archivos")) + "</button></div>" +
        (S.mapRest ? '<ul class="ch-mfiles">' + xs.map(function (x) { return '<li><a class="ch-m" href="' + esc(h.href("code", { file: x.path })) + '">' + soft(x.path) + "</a>" + (x.symbols.length ? '<span class="ch-s ch-mid">' + esc(x.symbols.join(", ")) + "</span>" : "") + "</li>"; }).join("") + "</ul>" : "") + "</section>";
    }
  }
  window.changesMap = { paint: paint };
})();
`;
