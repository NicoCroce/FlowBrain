/**
 * The path to a stable project, in Home (dec. 407): everything pending, in the order it is worth doing, each step with its why,
 * and one next step. Understand it (the rest is measured with what the index understood), define what is right (without that
 * nobody can say what is wrong), protect what will move (only the rules in the files that fixing touches) and fix it. What can
 * wait goes apart. It is no score: a step is done, has something left or could not be measured.
 *
 * Each step opens with what it has left, and each thing says there whether it holds the project back or can wait (dec. 444).
 * What a stable project asks is the project's to say (`stable` in `architecture.yaml`, `STABLE_ASKS` by default). It sets
 * `window.pathBrain`; `html(o)` receives what the menu counts (viewer-shell). Plain JavaScript inside `String.raw`: no
 * backticks or `${`.
 */
export const PATH_CSS = String.raw`
.pt-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 20px; padding: 18px 24px 0; } .page .pt-head h2 { margin: 0; } .pt-head span { color: var(--mid); font-size: 13px; }
.pt-lead { margin: 4px 24px 0; max-width: 80ch; color: var(--mid); font-size: 13px; }
.pt-tabs { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); padding: 12px 12px 0; }
.pt-tab { display: flex; gap: 12px; align-items: flex-start; min-width: 0; padding: 14px 12px 16px; border: 0; border-radius: 10px 10px 0 0; background: none; color: var(--text); font: 400 14px/1.4 var(--sans); text-align: left; cursor: pointer; } .pt-tab:hover { background: var(--hover); } .pt-tab[aria-pressed=true] { background: #151B2B; box-shadow: inset 0 2px 0 var(--accent); }
.pt-tab b { display: block; font-weight: 600; } .pt-tab small { color: var(--mid); font-size: 13px; }
.pt-dot { flex: none; width: 28px; height: 28px; border: 1px solid var(--field-border); border-radius: 50%; color: var(--mid); font-size: 13px; font-weight: 600; line-height: 26px; text-align: center; } .pt-dot.ok { border-color: var(--good-border); background: var(--good-bg); color: var(--good); } .pt-dot.now { border-color: var(--primary); background: var(--primary); color: #FFFFFF; }
.pt-body { display: flex; flex-wrap: wrap; gap: 20px 40px; padding: 20px 24px 22px; background: #151B2B; } .pt-left { flex: 3 1 380px; min-width: 0; } .pt-left p { margin: 0 0 10px; max-width: 70ch; color: var(--mid); font-size: 13px; }
.pt-next { flex: 2 1 280px; min-width: 0; } .pt-next small { color: var(--accent); font-size: 13px; font-weight: 600; } .pt-next b { display: block; margin: 2px 0 6px; font: 600 20px/1.3 var(--display); } .pt-next p { margin: 0 0 14px; color: var(--mid); font-size: 13px; }
.pt-worse { padding: 14px 18px; border: 1px solid var(--bad-border); border-radius: 10px; background: var(--bad-bg); } .pt-worse small { color: var(--bad); }
.pt-item { display: flex; align-items: center; justify-content: space-between; gap: 4px 16px; padding: 4px 0; border-top: 1px solid var(--border2); font-size: 14px; } .pt-item > div { min-width: 0; padding: 6px 0; overflow-wrap: anywhere; } .pt-item small { color: var(--mid); font-size: 13px; } .pt-item.wait a { color: var(--soft); }
.pt-flip { flex: none; min-height: 32px; padding: 4px; border: 0; background: none; color: var(--mid); font: 500 13px var(--sans); text-decoration: underline; text-underline-offset: 3px; cursor: pointer; } .pt-flip:hover { color: var(--text); } .pt-flip:disabled { opacity: .5; cursor: default; }
.pt-left details { margin-top: 6px; } .pt-left summary { color: var(--mid); font-size: 13px; cursor: pointer; } .pt-items li { padding: 3px 0; font-size: 13px; } .pt-items small { color: var(--soft); }
@media (max-width: 1100px) { .pt-tabs { grid-template-columns: repeat(2, minmax(0, 1fr)); } } @media (max-width: 480px) { .pt-tabs { grid-template-columns: 1fr; } } @media (pointer: coarse) { .pt-flip { min-height: 44px; } }
`;

export const PATH_JS = String.raw`
(function () {
  "use strict";
  var V = window.viewerBrain; if (!V) return;
  var D = V.D, byId = V.byId, esc = V.esc, BRAINS = D.brains || [], ED = window.FLOWBRAIN_EDITING || null;
  var L = function (en, es) { return window.brainI18n && window.brainI18n.lang === "es" ? es : en; };
  var num = function (n) { return Number(n).toLocaleString(L("en", "es")); };
  var pl = function (n, en1, en2, es1, es2) { return num(n) + " " + (n === 1 ? L(en1, es1) : L(en2, es2)); };
  var busy = false, MSG = null, LASTO = null, OPEN = {}, STEP = "", SHOWN = "";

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
    words: { s: "define", n: function (n) { return pl(n, "word proposed to confirm", "words proposed to confirm", "palabra propuesta por confirmar", "palabras propuestas por confirmar"); }, t: L("Every proposed word confirmed", "Todas las palabras propuestas, confirmadas"), d: L("Confirm the proposed words", "Confirmar las palabras propuestas"), h: "#/architecture/dictionary" },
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

  // What each number of the menu counts: it goes grey when all of it can wait.
  var COUNTED = { fidelity: "fidelity", drafts: "drafts", unassigned: "unassigned", specs: "specs", near: "specs", rule: "architecture", cycle: "architecture", index: "architecture", contracts: "contracts" };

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

  // A thing that is asked, or that can wait, with the button that moves it from one to the other.
  function flip(x) {
    if (!ED) return "";
    var t = x.n ? x.a.n(x.n) : x.a.t;
    return '<button type="button" class="pt-flip" data-pt-ask="' + x.k + '" data-pt-on="' + (x.need ? "0" : "1") + '" aria-label="' + esc((x.need ? L("It can wait: ", "Puede esperar: ") : L("Ask for it again: ", "Volver a pedirlo: ")) + t) + '"' + (busy ? " disabled" : "") + ">" + (x.need ? L("It can wait", "Puede esperar") : L("Ask for it again", "Volver a pedirlo")) + "</button>";
  }
  function row(x) {
    return '<li class="pt-item' + (x.need ? "" : " wait") + '"><div><a href="' + x.a.h + '">' + esc(x.a.n(x.n)) + "</a>" + (x.need ? "" : " <small>" + L("can wait", "puede esperar") + "</small>") +
      (x.near ? '<details data-pt="near"' + (OPEN.near ? " open" : "") + "><summary>" + L("By feature", "Por funcionalidad") + '</summary><ul class="pt-items">' + x.near.map(function (f) { return '<li><a href="#/specs/' + encodeURIComponent(f.id) + '">' + esc(f.name) + "</a> <small>" + (BRAINS.length > 1 && f.b ? esc(f.b) + " · " : "") + num(f.n) + "</small></li>"; }).join("") + "</ul></details>" : "") + "</div>" + flip(x) + "</li>";
  }

  function html(o) {
    LASTO = o;
    var items = measure(o), steps = STEPS(), next = null, done = 0, open = 0;
    steps.forEach(function (s) {
      var mine = items.filter(function (x) { return x.a.s === s.k; }), need = mine.filter(function (x) { return x.need; });
      s.left = need.filter(function (x) { return x.n; }); s.blind = need.filter(function (x) { return !x.n && x.says; });
      s.later = mine.filter(function (x) { return !x.need && x.n; });
      s.asks = need.length > 0; s.ok = !s.left.length && !s.blind.length;
      if (!s.ok) open++; else if (s.asks) done++;
      if (!next && s.left.length) { next = s.left[0]; s.now = true; }
    });
    var blind = steps.some(function (s) { return s.blind.length; }), first = steps.filter(function (s) { return s.now; })[0] || steps.filter(function (s) { return !s.ok; })[0] || steps[0];
    // The one they chose; if not, the one it is at.
    SHOWN = STEP || first.k;
    // The same reason once, however many things it leaves unmeasured.
    var blindOnce = function (xs) { var seen = {}; return xs.filter(function (x) { if (seen[x.says]) return false; seen[x.says] = 1; return true; }).map(function (x) { return '<li class="pt-item"><div><small>' + L("Not measured: ", "Sin medir: ") + esc(x.says) + "</small></div></li>"; }).join(""); };
    var sub = function (s) {
      if (s.left.length) return pl(s.left.length, "thing to solve", "things to solve", "cosa por resolver", "cosas por resolver");
      if (s.blind.length) return L("could not be measured", "no se pudo medir");
      return !s.asks && s.later.length ? L("all of it can wait", "todo puede esperar") : !s.asks ? L("nothing asked here", "acá no se pide nada") : s.later.length ? L("done, with something waiting", "listo, con algo en espera") : L("done", "listo");
    };
    var stable = !open && !items.worse;
    var out = '<div class="pt-head"><h2>' + L("The path to a stable project", "El camino a un proyecto estable") + "</h2><span>" + L(num(done) + " of " + num(done + open) + " steps done", num(done) + " de " + num(done + open) + " pasos listos") + '</span></div><p class="pt-lead">' +
      (stable ? "<b>✓ " + L("It is stable, by what this project asks.", "Está estable, según lo que pide este proyecto.") + "</b> " + L("New changes start from something firm. To keep it that way in CI: ", "Los cambios nuevos parten de algo firme. Para mantenerlo en CI: ") + "<code>flowbrain architecture --check</code>."
        : L("The order matters: each step makes the next safer. How far to go, and when, is up to you.", "El orden importa: cada paso hace más seguro al siguiente. Hasta dónde llegar, y cuándo, lo decidís vos.")) + "</p>";
    out += '<div class="pt-tabs" role="group" aria-label="' + L("Steps", "Pasos") + '">' + steps.map(function (s, i) {
      return '<button type="button" class="pt-tab" data-pt-step="' + s.k + '" aria-pressed="' + (s.k === SHOWN) + '"><span class="pt-dot' + (!s.asks ? "" : s.ok ? " ok" : s.now ? " now" : "") + '" aria-hidden="true">' + (!s.asks ? "–" : s.ok ? "✓" : i + 1) + "</span><span><b>" + s.t + "</b><small>" + sub(s) + "</small></span></button>";
    }).join("") + '</div><div class="pt-body"><div class="pt-left">' + steps.map(function (s) {
      return '<div data-pt-panel="' + s.k + '"' + (s.k === SHOWN ? "" : " hidden") + "><p>" + s.y + "</p>" + (s.left.length + s.blind.length + s.later.length ? '<ul>' + s.left.map(row).join("") + blindOnce(s.blind) + s.later.map(row).join("") + "</ul>" : "") + "</div>";
    }).join("");
    out += '<p role="status"' + (MSG ? ' class="fd-msg' + (MSG.error ? " error" : "") + '"' : "") + ' style="margin-top:10px">' + (MSG ? esc(MSG.text) : ED && steps.some(function (s) { return s.left.length; }) ? L("If something does not hold you back, choose «It can wait»: the path and the menu change right away.", "Si algo no te frena, tocá «Puede esperar»: el camino y el menú cambian en el momento.") : "") + "</p>";
    if (items.open) out += "<p>" + L("Before you start: ", "Antes de empezar: ") + '<a href="#/architecture/baseline">' + L("take today as the baseline", "tomá hoy como punto de partida") + "</a>, " + L("so nothing gets worse while you move along.", "así nada empeora mientras avanzás.") + "</p>";
    // What has nothing left is asked too: it comes back to its step the day it is not met.
    var met = items.filter(function (x) { return !x.n && !x.says; });
    if (met.length) out += '<details data-pt="asks"' + (OPEN.asks ? " open" : "") + "><summary>" + pl(met.length, "other thing with nothing left", "other things with nothing left", "otra cosa sin nada pendiente", "otras cosas sin nada pendiente") + "</summary><p>" + L("If one of them stops being met, it shows up in its step. The ones that can wait do not hold it back.", "Si alguna deja de cumplirse, aparece en su paso. Las que pueden esperar no lo frenan.") + "</p><ul>" + met.map(function (x) { return '<li class="pt-item' + (x.need ? "" : " wait") + '"><div><small>' + esc(x.a.t) + (x.need ? "" : " · " + L("can wait", "puede esperar")) + "</small></div>" + flip(x) + "</li>"; }).join("") + "</ul></details>";
    out += "<p style=\"margin:8px 0 0\"><small>" + (ED ? L("It is saved in <code>architecture.yaml</code>, for the whole team.", "Se guarda en <code>architecture.yaml</code>, para todo el equipo.") : L("What can wait is chosen with the page open with <code>flowbrain viewer --serve</code>, or under <code>stable</code> in <code>architecture.yaml</code>.", "Lo que puede esperar se elige con la página abierta con <code>flowbrain viewer --serve</code>, o en <code>stable</code>, en <code>architecture.yaml</code>.")) + "</small></p></div>";
    // What got worse goes before anything.
    if (items.worse) out += '<div class="pt-next pt-worse"><small>' + L("First", "Primero") + "</small><b>" + L("Undo what got worse", "Deshacer lo que empeoró") + "</b><p>" + esc(pl(items.worse, "new problem since the baseline", "new problems since the baseline", "problema nuevo desde el punto de partida", "problemas nuevos desde el punto de partida")) + ". " + L("It is cheapest now, while whoever wrote it remembers why.", "Ahora es cuando menos cuesta, mientras quien lo escribió se acuerda por qué.") + '</p><a class="btn pri" href="#/architecture/baseline">' + L("See it", "Verlo") + "</a></div>";
    else if (next) out += '<div class="pt-next"><small>' + L("Next", "Lo próximo") + "</small><b>" + esc(next.a.d) + "</b><p>" + esc(next.a.n(next.n)) + ". " + esc(first.y) + '</p><a class="btn pri" href="' + next.a.h + '">' + L("Start", "Empezar") + "</a></div>";
    else if (blind) out += '<div class="pt-next"><p>' + L("Nothing left of what could be measured. What is missing is being able to measure the rest.", "No queda nada de lo que se pudo medir. Lo que falta es poder medir el resto.") + "</p></div>";
    return out + "</div>";
  }
  // Painting again must not take the keyboard from whoever is on a button.
  function paint() {
    var e = document.getElementById("ho-path"); if (!e || !LASTO) return;
    var on = document.activeElement, at = on && on.getAttribute && e.contains && e.contains(on) ? ["data-pt-ask", "data-pt-step"].filter(function (a) { return on.getAttribute(a); })[0] : "", v = at ? on.getAttribute(at) : "";
    e.innerHTML = html(LASTO);
    var b = at ? e.querySelector("[" + at + '="' + v + '"]') : null; if (b) b.focus();
  }
  // The numbers of the menu that speak only of what can wait.
  function waiting(o) {
    var by = {};
    measure(o).forEach(function (x) { var k = COUNTED[x.k]; if (k && x.n) by[k] = by[k] !== false && !x.need; });
    return by;
  }
  // In every brain that is followed: what it asks is of the whole project.
  function ask(k, on) {
    var ds = (D.structure || []).filter(function (d) { return d.st && LASTO.inBrain(d.c); }), left = ds.slice(), x = measure(LASTO).filter(function (y) { return y.k === k; })[0];
    if (!ED || busy || !ds.length || !x) { paint(); return; }
    // The step they were on stays in view, even if with this it is done.
    STEP = SHOWN; busy = true; MSG = { text: L("Saving…", "Guardando…") }; paint();
    var one = function () {
      var d = left.shift();
      if (!d) return Promise.resolve();
      return fetch("/api/edit", { method: "POST", headers: { "content-type": "application/json", "x-flowbrain-token": ED.token }, body: JSON.stringify({ type: "stable", brain: BRAINS[d.c] ? BRAINS[d.c].name : "", ask: k, asked: on }) })
        .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || L("the server responded ", "el servidor respondió ") + r.status); d.st[k] = on; }); }).then(one);
    };
    var end = function (m) { busy = false; MSG = m; paint(); if (window.shellBrain) window.shellBrain.refresh(); };
    var t = x.n ? x.a.n(x.n) : x.a.t;
    one().then(function () { end({ text: L("Saved. ", "Guardado. ") + (on ? L("It counts again: ", "Vuelve a contar: ") : L("It can wait: ", "Puede esperar: ")) + t + "." }); }, function (e) { end({ text: e.message, error: true }); });
  }
  document.addEventListener("click", function (ev) {
    var b = ev.target && ev.target.closest ? ev.target.closest("[data-pt-ask], [data-pt-step]") : null; if (!b) return;
    if (b.getAttribute("data-pt-ask")) ask(b.getAttribute("data-pt-ask"), b.getAttribute("data-pt-on") === "1");
    else { STEP = b.getAttribute("data-pt-step"); paint(); }
  });
  // Home is painted again whenever something is counted: what was unfolded stays so.
  document.addEventListener("toggle", function (ev) { var t = ev.target, k = t && t.getAttribute ? t.getAttribute("data-pt") : null; if (k) OPEN[k] = t.open; }, true);

  window.pathBrain = { html: html, paint: function (o) { LASTO = o; paint(); }, waiting: waiting, writing: function () { return busy; } };
})();
`;
