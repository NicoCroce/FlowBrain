/**
 * The path to a stable project, in Home (dec. 407): everything pending, in the order it is worth doing, each step with its why,
 * and one next step. Understand it (the rest is measured with what the index understood), define what is right (without that
 * nobody can say what is wrong), protect what will move (only the rules in the files that fixing touches) and fix it. What can
 * wait goes apart. It is no score: a step is done, has something left or could not be measured.
 *
 * What a stable project asks is the project's to say (`stable` in `architecture.yaml`, `STABLE_ASKS` by default). It sets
 * `window.pathBrain`; `html(o)` receives what the menu counts (viewer-shell). Plain JavaScript inside `String.raw`: no
 * backticks or `${`.
 */
export const PATH_CSS = String.raw`
.pt { margin: 0 0 20px; } .pt > p { margin: 0 0 14px; color: var(--mid); } .pt-next { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 20px; margin: 0 0 8px; padding: 16px 18px; border: 1px solid var(--primary); border-radius: 10px; } .pt-next > div { flex: 1 1 320px; min-width: 0; } .pt-next small { color: var(--accent); font-weight: 600; } .pt-next b { display: block; font-size: 17px; } .pt-next p { margin: 2px 0 0; color: var(--mid); font-size: 13px; }
.pt-worse { border-color: var(--bad); } .pt-worse small { color: var(--bad); }
.pt-steps > li { display: flex; gap: 14px; padding: 14px 0; border-top: 1px solid var(--border); } .pt-steps > li:first-child { border-top: 0; } .pt-steps > li > div { flex: 1 1 auto; min-width: 0; } .pt-steps p { margin: 0; color: var(--mid); font-size: 13px; }
.pt-dot { flex: none; width: 26px; height: 26px; border: 1px solid var(--field-border, var(--border)); border-radius: 50%; color: var(--mid); font-size: 13px; line-height: 24px; text-align: center; } .pt-dot.ok { border-color: var(--good); color: var(--good); } .pt-dot.now { border-color: var(--primary); background: var(--primary); color: #FFFFFF; }
.pt-items { margin-top: 6px !important; } .pt-items li { padding: 3px 0; font-size: 14px; overflow-wrap: anywhere; } .pt-items small { color: var(--soft); } .pt details { margin-top: 4px; } .pt .pt-ask { display: flex; gap: 8px; align-items: flex-start; padding: 5px 0; } .pt .pt-ask input { flex: none; margin-top: 4px; }
`;

export const PATH_JS = String.raw`
(function () {
  "use strict";
  var V = window.viewerBrain; if (!V) return;
  var D = V.D, byId = V.byId, esc = V.esc, BRAINS = D.brains || [], ED = window.FLOWBRAIN_EDITING || null;
  var L = function (en, es) { return window.brainI18n && window.brainI18n.lang === "es" ? es : en; };
  var num = function (n) { return Number(n).toLocaleString(L("en", "es")); };
  var pl = function (n, en1, en2, es1, es2) { return num(n) + " " + (n === 1 ? L(en1, es1) : L(en2, es2)); };
  var busy = false, MSG = null, LASTO = null, OPEN = {};

  var STEPS = function () { return [
    { k: "understand", t: L("Understand it", "Entenderlo"), y: L("Everything else is measured with what FlowBrain understood: what it did not see may be hiding a problem.", "Todo lo demás se mide con lo que FlowBrain entendió: lo que no vio puede estar tapando un problema.") },
    { k: "define", t: L("Define what is right", "Definir qué está bien"), y: L("Without rules and names agreed on, nobody can say what is wrong, and each change decides on its own.", "Sin reglas ni nombres acordados no se puede decir qué está mal, y cada cambio decide por su cuenta.") },
    { k: "protect", t: L("Protect what will move", "Proteger lo que se va a mover"), y: L("Fixing the architecture moves code. With a test on what that code does, you know nothing broke.", "Corregir la arquitectura mueve código. Con un test sobre lo que ese código hace, sabés que no se rompió nada.") },
    { k: "fix", t: L("Fix it", "Corregir"), y: L("With the rules clear and the tests in place, each fix is small and safe.", "Con las reglas claras y los tests puestos, cada arreglo es chico y seguro.") }
  ]; };
  // Each thing it may ask: its step, how it is said with its number, what it is called in the list of what is asked, why and where it is solved.
  var ASKS = function () { return {
    fidelity: { s: "understand", n: function (n) { return pl(n, "file with something not understood", "files with something not understood", "archivo con algo sin entender", "archivos con algo sin entender"); }, t: L("No file with something not understood", "Ningún archivo con algo sin entender"), d: L("Complete what was not understood", "Completar lo que no se entendió"), h: "#/fidelity" },
    drafts: { s: "understand", n: function (n) { return pl(n, "draft to review", "drafts to review", "borrador por revisar", "borradores por revisar"); }, t: L("No drafts to review", "Ningún borrador por revisar"), d: L("Review the drafts", "Revisar los borradores"), h: "#/drafts" },
    define: { s: "define", n: function (n) { return pl(n, "rule proposed to decide", "rules proposed to decide", "regla propuesta por decidir", "reglas propuestas por decidir"); }, t: L("Every proposed rule decided", "Todas las reglas propuestas, decididas"), d: L("Decide the proposed rules", "Decidir las reglas propuestas"), h: "#/architecture/define" },
    layers: { s: "define", n: function (n) { return pl(n, "file whose layer nobody decided", "files whose layer nobody decided", "archivo con una capa que nadie decidió", "archivos con una capa que nadie decidió"); }, t: L("Every file with its layer decided", "Todos los archivos con su capa decidida"), d: L("Decide the layer of each file", "Decidir la capa de cada archivo"), h: "#/architecture/define" },
    words: { s: "define", n: function (n) { return pl(n, "word proposed to confirm", "words proposed to confirm", "palabra propuesta por confirmar", "palabras propuestas por confirmar"); }, t: L("Every proposed word confirmed", "Todas las palabras propuestas, confirmadas"), d: L("Confirm the proposed words", "Confirmar las palabras propuestas"), h: "#/architecture/define" },
    unassigned: { s: "define", n: function (n) { return pl(n, "file with no feature", "files with no feature", "archivo sin asociar", "archivos sin asociar"); }, t: L("Every file with its feature", "Todos los archivos con su funcionalidad"), d: L("Assign the files to a feature", "Asociar los archivos"), h: "#/unassigned" },
    near: { s: "protect", n: function (n) { return pl(n, "rule without a test in the code that will be fixed", "rules without a test in the code that will be fixed", "regla sin test en el código que hay que corregir", "reglas sin test en el código que hay que corregir"); }, t: L("A test for each product rule in the code that will be fixed", "Un test para cada regla del producto en el código que hay que corregir"), d: L("Cover what will move with tests", "Cubrir con tests lo que se va a mover"), h: "#/specs" },
    specs: { s: "protect", n: function (n) { return pl(n, "other rule without a test", "other rules without a test", "otra regla sin test", "otras reglas sin test"); }, t: L("A test for every other product rule", "Un test para todas las demás reglas del producto"), d: L("Cover the rest of the rules", "Cubrir el resto de las reglas"), h: "#/specs" },
    rule: { s: "fix", n: function (n) { return pl(n, "import that breaks a rule", "imports that break a rule", "import que rompe una regla", "imports que rompen una regla"); }, t: L("No import that breaks a rule", "Ningún import que rompa una regla"), d: L("Solve the imports that break a rule", "Resolver los imports que rompen una regla"), h: "#/architecture/rule" },
    cycle: { s: "fix", n: function (n) { return pl(n, "import cycle", "import cycles", "ciclo de imports", "ciclos de imports"); }, t: L("No import cycles", "Ningún ciclo de imports"), d: L("Undo the import cycles", "Deshacer los ciclos de imports"), h: "#/architecture/cycle" },
    contracts: { s: "fix", n: function (n) { return pl(n, "contract that doesn't add up", "contracts that don't add up", "contrato sin cerrar", "contratos sin cerrar"); }, t: L("Every contract adds up", "Todos los contratos cerrados"), d: L("Fix the contracts", "Arreglar los contratos"), h: "#/contracts" },
    index: { s: "fix", n: function (n) { return pl(n, "cycle closed by an index", "cycles closed by an index", "ciclo que cierra un index", "ciclos que cierra un index"); }, t: L("No cycle closed by an index", "Ningún ciclo que cierre un index"), d: L("Undo or accept the cycles an index closes", "Deshacer o aceptar los ciclos que cierra un index"), h: "#/architecture/index" },
    habit: { s: "fix", n: function (n) { return pl(n, "dependency against the usual direction", "dependencies against the usual direction", "dependencia al revés de lo habitual", "dependencias al revés de lo habitual"); }, t: L("No dependency against the usual direction", "Ninguna dependencia al revés de lo habitual"), d: L("Look at the dependencies against the usual direction", "Mirar las dependencias al revés de lo habitual"), h: "#/architecture/habit" }
  }; };
  // What the menu knows of each thing that could not be measured.
  var MENU = { fidelity: "fidelity", drafts: "drafts", unassigned: "unassigned", specs: "specs", near: "specs", rule: "architecture", cycle: "architecture", index: "architecture", habit: "architecture", define: "architecture", layers: "architecture", contracts: "contracts" };

  // Rules without a test, by feature: those in the files that fixing would move, and the rest.
  function untested(inBrain, moves) {
    var near = [], n = 0, rest = 0;
    (D.features || []).forEach(function (f) {
      var node = byId[f.id]; if (node && !inBrain(node.c)) return;
      var b = node && BRAINS[node.c] ? BRAINS[node.c].name + "/" : "", mine = 0;
      (f.specs || []).forEach(function (e) {
        if (e.tests.length || e.manual) return;
        if ((e.files || []).some(function (x) { x = x.replace(/#.*$/, ""); return moves[b && x.indexOf(b) === 0 ? x.slice(b.length) : x]; })) mine++; else rest++;
      });
      if (mine) { near.push({ id: f.id, name: node ? node.n : f.id, b: b.slice(0, -1), n: mine }); n += mine; }
    });
    return { n: n, rest: rest, near: near };
  }
  var asked = function (k, inBrain) {
    var ds = (D.structure || []).filter(function (d) { return d.st && inBrain(d.c); });
    return !ds.length || ds.some(function (d) { return d.st[k]; });
  };

  // items: [{ k, need, n, says (it could not be measured), a }]
  function measure(o) {
    var A = window.architectureBrain && window.architectureBrain.kinds ? window.architectureBrain.kinds(o.inBrain) : { n: {}, moves: {} }, T = untested(o.inBrain, A.moves), c = o.counts, all = ASKS();
    var n = { fidelity: c.fidelity, drafts: c.drafts, contracts: c.contracts, unassigned: c.unassigned, near: T.n, specs: T.rest };
    ["define", "layers", "words", "rule", "cycle", "index", "habit"].forEach(function (k) { n[k] = A.n[k] || 0; });
    var items = Object.keys(all).map(function (k) {
      var x = { k: k, need: asked(k, o.inBrain), n: n[k], a: all[k], near: k === "near" ? T.near : null };
      // A zero counts only if it could be looked at. The drafts are not in a static page: that is no lack of the project.
      var z = !x.n && MENU[k] && !(k === "drafts" && !ED) && !(k === "near" && !Object.keys(A.moves).length) ? o.zero(MENU[k]) : null;
      if (z && !z.ok) x.says = z.says;
      return x;
    });
    // Not of the project's list: what got worse since the baseline goes before anything, and without one nothing would tell it.
    items.worse = A.n.worse || 0; items.open = A.open || 0;
    return items;
  }

  function html(o) {
    LASTO = o;
    var items = measure(o), steps = STEPS(), need = items.filter(function (x) { return x.need; });
    var of = function (s) { return need.filter(function (x) { return x.a.s === s.k; }); };
    var next = null, done = 0, open = 0;
    steps.forEach(function (s) {
      s.left = of(s).filter(function (x) { return x.n; }); s.blind = of(s).filter(function (x) { return !x.n && x.says; });
      s.asks = of(s).length > 0;
      if (s.left.length || s.blind.length) open++; else if (s.asks) done++;
      if (!next && s.left.length) { next = s.left[0]; s.now = true; }
    });
    var blind = steps.reduce(function (a, s) { return a.concat(s.blind); }, []);
    var link = function (x) { return '<a href="' + x.a.h + '">' + esc(x.a.n(x.n)) + "</a>"; };
    var line = function (x) {
      return "<li>" + link(x) + (x.near ? '<details data-pt="near"' + (OPEN.near ? " open" : "") + "><summary>" + L("By feature", "Por funcionalidad") + '</summary><ul class="pt-items">' + x.near.map(function (f) { return '<li><a href="#/specs/' + encodeURIComponent(f.id) + '">' + esc(f.name) + "</a> <small>" + (BRAINS.length > 1 && f.b ? esc(f.b) + " · " : "") + num(f.n) + "</small></li>"; }).join("") + "</ul></details>" : "") + "</li>";
    };
    // The same reason once, however many things it leaves unmeasured.
    var blindOnce = function (xs) { var seen = {}; return xs.filter(function (x) { if (seen[x.says]) return false; seen[x.says] = 1; return true; }).map(function (x) { return "<li><small>" + L("Not measured: ", "Sin medir: ") + esc(x.says) + "</small></li>"; }).join(""); };
    var out = "<h2>" + L("The path to a stable project", "El camino a un proyecto estable") + "</h2><p>" +
      (!open && !items.worse ? "<b>✓ " + L("It is stable, by what this project asks.", "Está estable, según lo que pide este proyecto.") + "</b> " + L("New changes start from something firm. To keep it that way in CI: ", "Los cambios nuevos parten de algo firme. Para mantenerlo en CI: ") + "<code>flowbrain architecture --check</code>."
        : L(num(done) + " of " + num(done + open) + " steps done. The order matters: each one makes the next safer. How far to go, and when, is up to you.", num(done) + " de " + num(done + open) + " pasos listos. El orden importa: cada uno hace más seguro al siguiente. Hasta dónde llegar, y cuándo, lo decidís vos.")) + "</p>";
    if (items.worse) {
      out += '<div class="pt-next pt-worse"><div><small>' + L("First", "Primero") + "</small><b>" + L("Undo what got worse", "Deshacer lo que empeoró") + "</b><p>" + esc(pl(items.worse, "new problem since the baseline", "new problems since the baseline", "problema nuevo desde el punto de partida", "problemas nuevos desde el punto de partida")) + ". " + L("It is cheapest now, while whoever wrote it remembers why.", "Ahora es cuando menos cuesta, mientras quien lo escribió se acuerda por qué.") + '</p></div><a class="btn pri" href="#/architecture/baseline">' + L("See it", "Verlo") + "</a></div>";
    } else if (next) {
      var why = steps.filter(function (s) { return s.now; })[0].y;
      out += '<div class="pt-next"><div><small>' + L("Next", "Lo próximo") + "</small><b>" + esc(next.a.d) + "</b><p>" + esc(next.a.n(next.n)) + ". " + esc(why) + '</p></div><a class="btn pri" href="' + next.a.h + '">' + L("Start", "Empezar") + "</a></div>";
    } else if (blind.length) out += '<p class="fd-note">' + L("Nothing left of what could be measured. What is missing is being able to measure the rest.", "No queda nada de lo que se pudo medir. Lo que falta es poder medir el resto.") + "</p>";
    if (items.open) out += '<p class="fd-note">' + L("Before you start: ", "Antes de empezar: ") + '<a href="#/architecture/baseline">' + L("take today as the baseline", "tomá hoy como punto de partida") + "</a>, " + L("so nothing gets worse while you move along.", "así nada empeora mientras avanzás.") + "</p>";
    out += '<ol class="pt-steps" style="list-style:none;margin:0;padding:0">' + steps.map(function (s, i) {
      var ok = !s.left.length && !s.blind.length;
      return '<li><span class="pt-dot' + (!s.asks ? "" : ok ? " ok" : s.now ? " now" : "") + '" aria-hidden="true">' + (!s.asks ? "–" : ok ? "✓" : i + 1) + "</span><div><b>" + s.t + "</b>" + (ok ? " <small>" + (s.asks ? L("done", "listo") : L("nothing asked here", "acá no se pide nada")) + "</small>" : "") + (s.now ? "" : "<p>" + s.y + "</p>") +
        (ok ? "" : '<ul class="pt-items">' + s.left.map(line).join("") + blindOnce(s.blind) + "</ul>") + "</div></li>";
    }).join("") + "</ol>";
    var later = items.filter(function (x) { return !x.need && x.n; });
    if (later.length) out += "<p><b>" + L("It can wait", "Puede esperar") + "</b>: " + later.map(link).join(", ") + ".</p>";
    return out + '<details class="tf" data-pt="asks"' + (OPEN.asks ? " open" : "") + "><summary>" + L("What this project asks to be stable", "Qué pide este proyecto para estar estable") + "</summary><p>" +
      (ED ? L("Take out what does not hold you back: it moves to «It can wait». It is saved in <code>architecture.yaml</code>, for the whole team.", "Sacá lo que no te frena: pasa a «Puede esperar». Se guarda en <code>architecture.yaml</code>, para todo el equipo.") : L("It is changed with the page open with <code>flowbrain viewer --serve</code>, or under <code>stable</code> in <code>architecture.yaml</code>.", "Se cambia con la página abierta con <code>flowbrain viewer --serve</code>, o en <code>stable</code>, en <code>architecture.yaml</code>.")) + "</p>" +
      (MSG ? '<p class="fd-msg' + (MSG.error ? " error" : "") + '" role="status">' + esc(MSG.text) + "</p>" : "") +
      items.map(function (x) { return '<label class="pt-ask"><input type="checkbox" data-pt-ask="' + x.k + '"' + (x.need ? " checked" : "") + (ED && !busy ? "" : " disabled") + "><span>" + esc(x.a.t) + "</span></label>"; }).join("") + "</details>";
  }
  function paint() { var e = document.getElementById("ho-path"); if (e && LASTO) e.innerHTML = html(LASTO); }
  // In every brain that is followed: what it asks is of the whole project.
  function ask(k, on) {
    var ds = (D.structure || []).filter(function (d) { return d.st && LASTO.inBrain(d.c); }), left = ds.slice();
    if (!ED || busy || !ds.length) { paint(); return; }
    busy = true; MSG = { text: L("Saving…", "Guardando…") }; paint();
    var one = function () {
      var d = left.shift();
      if (!d) return Promise.resolve();
      return fetch("/api/edit", { method: "POST", headers: { "content-type": "application/json", "x-flowbrain-token": ED.token }, body: JSON.stringify({ type: "stable", brain: BRAINS[d.c] ? BRAINS[d.c].name : "", ask: k, asked: on }) })
        .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || L("the server responded ", "el servidor respondió ") + r.status); d.st[k] = on; }); }).then(one);
    };
    one().then(function () { busy = false; MSG = { text: L("Saved.", "Guardado.") }; paint(); }, function (e) { busy = false; MSG = { text: e.message, error: true }; paint(); });
  }
  document.addEventListener("change", function (ev) { var t = ev.target, k = t && t.getAttribute ? t.getAttribute("data-pt-ask") : null; if (k) ask(k, !!t.checked); });
  // Home is painted again whenever something is counted: what was unfolded stays so.
  document.addEventListener("toggle", function (ev) { var t = ev.target, k = t && t.getAttribute ? t.getAttribute("data-pt") : null; if (k) OPEN[k] = t.open; }, true);

  window.pathBrain = { html: html, writing: function () { return busy; } };
})();
`;
