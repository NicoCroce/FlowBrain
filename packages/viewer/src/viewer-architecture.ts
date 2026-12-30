/**
 * "Architecture" (`#/architecture`, dec. 398): how the code holds together. Who breaks the rules the project declares, the files
 * that import each other in a circle, the dependencies against the project's own habit and the files most of the code leans on,
 * with the shared filter (viewer-filters); and which layer depends on which. The rules are written by hand in
 * `architecture.yaml`, and the screen says how. It opens with what can be acted on, and every kind of finding says what it is
 * and what to do with it (dec. 400).
 *
 * Each finding, and each group of them, can be decided (dec. 405): copy a request to solve it inside the project, with the agent
 * the person uses (it studies, proposes stages and waits: how much to do is theirs to say); leave it as it is, with the reason,
 * which is written in `architecture.yaml` (only with the viewer served); or copy a request to review the rule. FlowBrain never
 * touches the code.
 *
 * One question per tab (dec. 441), each with its own link: the summary (where to start, the baseline and the layers), the dictionary
 * (`/dictionary`), the rules (`/rules`) and what was found (`/findings`, or the kind: `/cycle`).
 *
 * "What is not defined yet" (dec. 406) proposes: rules nobody wrote and the code keeps, layers nobody decided and the project's
 * words. A person makes a rule of one, says it is not one, or takes the rest to their agent. None of it is pending: it is not counted
 * in the menu; the path to a stable project, in Home, does (viewer-path).
 *
 * Data, one per brain (`D.structure`, see `viewerStructure`). Plain JavaScript inside `String.raw`: no backticks or `${`.
 */
export const ARCHITECTURE_JS = String.raw`
(function () {
  "use strict";
  var V = window.viewerBrain, D = V.D, byId = V.byId, esc = V.esc;
  var root = document.getElementById("architecture");
  var BRAINS = D.brains || [];
  var DATA = D.structure || null;
  var L = function (en, es) { return window.brainI18n && window.brainI18n.lang === "es" ? es : en; };
  var num = function (n) { return Number(n).toLocaleString(L("en", "es")); };
  var plural = function (n, one, several) { return num(n) + " " + (n === 1 ? one : several); };
  var elem = function (id) { return document.getElementById(id); };
  var LAYERS = ["interface", "entry", "logic", "domain", "data", "no_layer"];
  var LAYER_IN = { entry: "Entry", logic: "Logic", domain: "Domain", data: "Data", interface: "Interface", no_layer: "No layer" };
  var LAYER_IS = { entry: "Entrada", logic: "Lógica", domain: "Dominio", data: "Datos", interface: "Interfaz", no_layer: "Sin capa" };
  var layer = function (k) { return L(LAYER_IN[k], LAYER_IS[k]) || k; };
  // What goes in each layer, in the words of whoever writes the code.
  var layerHas = function (k) {
    return { interface: L("components, screens", "componentes, pantallas"), entry: L("controllers, routes", "controladores, rutas"), logic: L("services, use cases", "servicios, casos de uso"),
      domain: L("entities, types", "entidades, tipos"), data: L("repositories, clients", "repositorios, clientes"), no_layer: L("could not be told", "no se pudo deducir") }[k];
  };
  var STEP = 30, S = null, fl = null;

  // ---------- The items: one list with everything there is to see ----------
  var KINDS = ["rule", "cycle", "index", "habit", "types", "central"];
  var COLOR = { rule: "var(--bad)", cycle: "var(--bad)", index: "var(--attention)", habit: "var(--attention)", types: "var(--soft)", central: "var(--primary)" };
  var kindEt = function (k) {
    return { rule: L("Breaks a rule", "Rompe una regla"), cycle: L("Import cycle", "Ciclo de imports"), index: L("Cycle closed by an index", "Ciclo que cierra un index"),
      habit: L("Against the usual direction", "Al revés de lo habitual"), types: L("Cycle of types only", "Ciclo solo de tipos"), central: L("Most used file", "Archivo más usado") }[k];
  };
  var repoPath = function (f) { return f.slice(f.indexOf(":") + 1); };
  var ED = window.FLOWBRAIN_EDITING || null, ITEMS = [];
  // y: why a person left it as it is; ok: it is not pending (a person or the project's cycles setting says so); src: where it comes from.
  function build() {
    ITEMS = [];
    (DATA || []).forEach(function (d) {
      var yes = function (x) { return x.ok || (x.y !== undefined ? 1 : 0); };
      d.v.forEach(function (x) { ITEMS.push({ k: "rule", c: d.c, e: x.e, l: x.l, t: x.t, th: x.th, r: d.rules[x.r], ri: x.r, y: x.y, w: x.w, ok: yes(x), src: x }); });
      d.cy.forEach(function (x) { ITEMS.push({ k: x.k, c: d.c, f: x.f, ex: x.ex, cut: x.cut, th: x.th, l: x.l, ban: x.ban, ok: yes(x), y: x.y, w: x.w, nk: x.nk, src: x }); });
      d.sg.forEach(function (x) { ITEMS.push({ k: "habit", c: d.c, from: x.f, not: x.n, a: x.a, ty: x.ty || 0, o: x.o, ev: x.ev, l: [x.f], y: x.y, ok: yes(x), src: x }); });
      d.ce.forEach(function (x) { ITEMS.push({ k: "central", c: d.c, to: x.f, l: [x.l], u: x.u, r: x.r, p: x.p, i: x.i }); });
    });
    ITEMS.forEach(function (x, i) { x.id = i; });
  }
  build();
  var ofKind = function (k) { return function (x) { return x.k === k; }; };
  var count = function (k) { return ITEMS.filter(ofKind(k)).length; };
  // What the project accepts in its architecture.yaml is still listed, but it is not pending.
  var pending = function (k) { return function (x) { return x.k === k && !x.ok; }; };
  var waiting = function (k) { return ITEMS.filter(pending(k)).length; };
  var textOf = function (x) {
    return [x.to || "", (x.e || []).join(" "), (x.f || []).join(" "), x.k === "rule" ? says(x.r) + " " + (x.r.w || "") : "", (x.ev || []).map(function (e) { return e.join(" "); }).join(" ")].join(" ");
  };
  // A rule in words; its layers go with the name the screen gives them.
  function says(r) {
    var side = function (xs) { return xs.map(function (x) { return LAYER_IN[x] ? layer(x) : x; }).join(", "); };
    return (r.a ? r.a + L(": apart from each other", ": separados entre sí") : side(r.f) + L(" must not depend on ", " no debe depender de ") + side(r.t).replace(/, ([^,]*)$/, L(" or $1", " ni $1"))) + (r.i ? L(", except through their index", ", salvo a través de su index") : "");
  }

  var CFG = {
    pre: "ar", key: "flowbrain.architecture", unit: ["", ""], all: "",
    items: function () { return ITEMS; },
    status: { howMany: STEP },
    groups: [""].concat(KINDS).map(function (g) { return { id: g, es: g ? ofKind(g) : null, hideEmpty: g !== "" && g !== "rule" && g !== "cycle" }; }),
    find: { ph: "", text: textOf },
    fields: [
      { id: "brain", only: function () { return BRAINS.length > 1; }, of: function (x) { return x.c; },
        values: function () { return BRAINS.map(function (c, i) { return [i, c.name, ITEMS.filter(function (x) { return x.c === i; }).length]; }); },
        labelOf: function (v) { return BRAINS[Number(v)] ? BRAINS[Number(v)].name : v; }, word: function (v) { return L("brain ", "cerebro ") + (BRAINS[Number(v)] ? BRAINS[Number(v)].name : v); } },
      { id: "layer", of: function (x) { return x.l; }, labelOf: layer, word: function (v) { return L("layer ", "capa ") + layer(v); } },
      { id: "what", of: function (x) { return x.k; }, labelOf: kindEt, color: function (v) { return COLOR[v]; },
        values: function () { return KINDS.map(function (k) { return [k, kindEt(k), count(k)]; }).filter(function (v) { return v[2]; }); }, only: function () { return false; } }
    ],
    panels: [{ field: "brain" }, { field: "layer" }],
    figures: function () {
      var rules = (DATA || []).reduce(function (n, d) { return n + d.rules.length; }, 0);
      return [[rules ? waiting("rule") : "—", rules ? L("breaks of the project's rules", "incumplimientos de las reglas del proyecto") : L("no rules declared yet", "todavía sin reglas declaradas"), waiting("rule") ? "var(--bad)" : rules ? "var(--good)" : "", rules ? "rule" : null],
        [count("cycle"), L("import cycles", "ciclos de imports"), waiting("cycle") ? "var(--bad)" : "var(--good)", "cycle"],
        [count("index"), L("cycles an index closes", "ciclos que cierra un index"), waiting("index") ? "var(--attention)" : "", "index"],
        [count("types"), L("of types only (harmless when it runs)", "solo de tipos (no afectan al ejecutar)"), "", "types"],
        [count("central"), L("files most of the code leans on", "archivos en los que más se apoya el código"), "", "central"]];
    },
    onChange: function (all) { S.howMany = STEP; fl.save(); if (all) paint(); else paintList(); }
  };
  function texts() {
    var g = CFG.groups, c = CFG.fields, p = CFG.panels;
    CFG.unit[0] = L("finding", "hallazgo"); CFG.unit[1] = L("findings", "hallazgos");
    CFG.all = L("everything found", "todo lo encontrado");
    CFG.find.ph = L("Search by file, folder or rule…", "Buscar por archivo, carpeta o regla…");
    g[0].label = L("All", "Todo");
    KINDS.forEach(function (k, i) { g[i + 1].label = { rule: L("Broken rules", "Reglas rotas"), cycle: L("Cycles", "Ciclos"), index: L("Closed by an index", "Cerrados por un index"), habit: L("Against the usual direction", "Al revés de lo habitual"), types: L("Of types only", "Solo de tipos"), central: L("Most used", "Más usados") }[k]; });
    c[0].label = L("Brain", "Cerebro"); c[0].own = L("the chosen brain", "el cerebro elegido");
    c[1].label = L("Layer", "Capa"); c[1].all = L("All", "Todas"); c[1].own = L("the chosen layer", "la capa elegida");
    c[2].label = L("What it is", "Qué es");
    p[0].title = L("By brain", "Por cerebro"); p[1].title = L("By layer", "Por capa");
  }
  if (DATA) {
    texts();
    if (window.brainI18n && window.brainI18n.onChange) window.brainI18n.onChange(texts);
    fl = window.filtersBrain.create(CFG);
    S = fl.S(); S.howMany = STEP;
  }

  // What each kind is and what to do with it: above the list when it shows only that kind.
  function help(k) {
    var t = {
      rule: [L("An import the project's own rules do not allow.", "Un import que las reglas del proyecto no permiten."), L("Copy the request and solve it in your project, all at once or in stages. If one is right as it is, accept it with the reason. If the rule is wrong, review it.", "Copiá el pedido y resolvelo en tu proyecto, todo junto o por etapas. Si uno está bien así, aceptalo con el motivo. Si la que está mal es la regla, revisala.")],
      cycle: [L("Files that need each other to load: changing one can break the others.", "Archivos que se necesitan entre sí para cargarse: cambiar uno puede romper los otros."), L("Each one proposes which imports to cut. Usually what both need moves to a third file.", "Cada uno propone qué imports cortar. Lo común es mover a un tercer archivo lo que los dos necesitan.")],
      index: [L("The circle only exists because files import each other through an <code>index</code>.", "El círculo existe solo porque los archivos se importan a través de un <code>index</code>."), L("Import the file itself instead of the <code>index</code>.", "Importá el archivo mismo en lugar del <code>index</code>.")],
      habit: [L("One layer imports another in the direction this repo almost never uses: at least 10 times less than the other way round. It is a clue, not a mistake.", "Una capa importa a otra en el sentido que este repo casi nunca usa: al menos 10 veces menos que al revés. Es una pista, no un error."),
        L("Open its imports. It is usually fine if the file implements an interface of the other layer, only brings types, or its layer was told wrong (it is deduced from folders and names). If it is not, move that code or declare a rule.", "Abrí sus imports. Suele estar bien si el archivo implementa una interfaz de la otra capa, si solo trae tipos o si su capa se dedujo mal (sale de carpetas y nombres). Si no, mové ese código o declará una regla.")],
      types: [L("Only types go around, and they are gone when it runs.", "Solo circulan tipos, que desaparecen al ejecutar."), L("Nothing is needed.", "No hace falta nada.")],
      central: [L("At least 1 % of the files of its repo, and no fewer than 5, import it.", "Lo importa al menos el 1 % de los archivos de su repo, y no menos de 5."), L("It is not a problem. Change it in a small pull request and test it well: it reaches a lot of code.", "No es un problema. Cambialo en un PR chico y probalo bien: llega a mucho código.")]
    }[k];
    return t ? '<div class="ar-help"><p><b>' + L("What it is: ", "Qué es: ") + "</b>" + t[0] + "</p><p><b>" + L("What to do: ", "Qué hacer: ") + "</b>" + t[1] + "</p></div>" : "";
  }

  // ---------- Pieces ----------
  // A file, with its card if the map has it. at: its line.
  function file(f, line) {
    var text = "<code>" + esc(repoPath(f)) + (line ? ":" + line : "") + "</code>";
    return byId[f] ? '<a href="#/n/' + encodeURIComponent(f) + '">' + text + "</a>" : text;
  }
  var brainEt = function (x) { return BRAINS.length > 1 && BRAINS[x.c] ? " <small>" + esc(BRAINS[x.c].name) + "</small>" : ""; };
  // It was not there when the baseline was taken.
  var fresh = function (x) { return x.w && !x.ok; };
  var newEt = function (x) { return fresh(x) ? ' <span class="fd-state ar-new">' + L("new", "nuevo") + "</span>" : ""; };
  var state = function (k) { return '<span class="ar-kind" style="color:' + COLOR[k] + '">' + kindEt(k) + "</span>"; };
  var chain = function (xs) { return '<ol class="ar-chain">' + xs.map(function (e) { return "<li>" + file(e[0], e[1]) + " → " + file(e[2]) + "</li>"; }).join("") + "</ol>"; };
  var yaml = function (from, not) { return "- { from: " + from + ", not: " + not + " }"; };

  function row(x) {
    if (x.k === "central") {
      return '<li class="ar-row">' + file(x.to) + brainEt(x) + "<div><small>" + layer(x.l[0]) + " · " + L("used by ", "lo usan ") + plural(x.u, L("file", "archivo"), L("files", "archivos")) + " · " +
        L("a change can reach ", "un cambio puede llegar a ") + num(x.r) + (x.p ? L(" and ", " y a ") + plural(x.p, L("feature", "funcionalidad"), L("features", "funcionalidades")) : "") +
        (x.i ? " · " + L("it only passes on other files", "solo reexporta otros archivos") : "") + "</small></div></li>";
    }
    if (x.k === "rule") {
      return '<li class="ar-row">' + state(x.k) + newEt(x) + brainEt(x) + "<div>" + file(x.e[0], x.e[1]) + " → " + file(x.e[2]) + "</div><small>" + esc(says(x.r)) + (x.r.w ? ": " + esc(x.r.w) : "") + (x.t ? " · " + L("it only brings types", "solo trae tipos") : "") + (x.th ? " · " + L("through ", "a través de ") + esc(repoPath(x.th)) : "") + "</small>" + decide(x) + "</li>";
    }
    if (x.k === "habit") {
      return '<li class="ar-row">' + state(x.k) + brainEt(x) + "<div>" + L("<b>" + layer(x.from) + "</b> imports <b>" + layer(x.not) + "</b> " + plural(x.a, "time", "times") + "; the usual is the other way round (" + num(x.o) + ").", "<b>" + layer(x.from) + "</b> importa a <b>" + layer(x.not) + "</b> " + plural(x.a, "vez", "veces") + "; lo habitual es al revés (" + num(x.o) + ").") +
        (x.ty === x.a ? " " + L("They only bring types: nothing changes when it runs.", "Solo traen tipos: nada cambia al ejecutar.") : x.ty ? " " + L(num(x.ty) + " only bring types.", num(x.ty) + (x.ty === 1 ? " solo trae tipos." : " solo traen tipos.")) : "") + "</div>" +
        '<details class="tf"><summary>' + L("See ", "Ver ") + plural(x.a, L("import", "el import"), L("imports", "imports")).replace(/^1 el /, "el ") + "</summary>" + chain(x.ev) + "</details>" +
        '<details class="tf"><summary>' + L("If it should never happen, make it a rule", "Si no tiene que pasar, hacelo regla") + "</summary><p>" + L("Add to <code>architecture.yaml</code>, under <code>rules</code>:", "Agregá en <code>architecture.yaml</code>, dentro de <code>rules</code>:") + '</p><pre class="ar-yaml">' + esc(yaml(x.from, x.not)) + "</pre>" + (ED ? '<div class="ar-do">' + ruleButton("h:" + x.id) + "</div>" + noteOf("h:" + x.id) : "") + "</details>" + decide(x) + "</li>";
    }
    var why = x.k === "types" ? L("Only types go around: nothing breaks when it runs.", "Solo circulan tipos: nada se rompe al ejecutar.")
      : x.k === "index" ? L("The code does not depend in a circle: it is closed by " + x.th.map(function (f) { return "<code>" + esc(repoPath(f)) + "</code>"; }).join(", ") + ". Importing the file itself, instead of the index, undoes it.", "El código no depende en círculo: lo cierra " + x.th.map(function (f) { return "<code>" + esc(repoPath(f)) + "</code>"; }).join(", ") + ". Se deshace importando el archivo mismo en lugar del index.")
      : x.nk ? L("It may be of types only, and harmless: this index does not say. Reindex the repo to know.", "Puede ser solo de tipos, y no afectar: este índice no lo dice. Reindexá el repo para saberlo.")
      : L("These files need each other to load: changing one can break the others, and none can be taken apart.", "Estos archivos se necesitan entre sí para cargarse: cambiar uno puede romper los otros, y ninguno se puede separar.");
    return '<li class="ar-row">' + state(x.k) + newEt(x) + (x.ban ? ' <span class="fd-state na">' + L("the project forbids it", "el proyecto lo prohíbe") + "</span>" : x.ok ? ' <span class="fd-state na">' + L("the project accepts it", "el proyecto lo acepta") + "</span>" : "") + brainEt(x) + "<div><b>" + plural(x.f.length, L("file", "archivo"), L("files", "archivos")) + "</b>. " + why + "</div>" +
      "<p>" + (x.f.length > x.ex.length ? L("A short circle inside it:", "Un círculo corto adentro:") : L("The circle:", "El círculo:")) + "</p>" + chain(x.ex) +
      '<details class="tf"><summary>' + L("One way to break it: ", "Una forma de cortarlo: ") + plural(x.cut.length, L("import", "import"), L("imports", "imports")) + "</summary>" + chain(x.cut) + "</details>" +
      (x.f.length > x.ex.length ? '<details class="tf"><summary>' + L("The " + num(x.f.length) + " files", "Los " + num(x.f.length) + " archivos") + '</summary><ul class="list">' + x.f.map(function (f) { return "<li>" + file(f) + "</li>"; }).join("") + "</ul></details>" : "") + decide(x) + "</li>";
  }

  // ---------- Deciding: solve it in the project, leave it as it is, or review the rule (dec. 405) ----------
  // A group is "k:<kind>" (all pending of that kind, of the followed brain), "r:<brain>:<rule>" (pending), "a:<brain>:<rule>" (accepted) or "i:<item>".
  // FORM: the reason being written; ASK: the last request copied; MSG: how the last decision ended. Each says its group in k.
  var FORM = null, ASK = null, MSG = null, busy = false, AT = "";
  function groupOf(key) {
    var p = String(key).split(":");
    if (p[0] === "i") return ITEMS[p[1]] ? [ITEMS[p[1]]] : [];
    if (p[0] === "a") return ITEMS.filter(function (x) { return x.k === "rule" && x.y !== undefined && String(x.c) === p[1] && String(x.ri) === p[2]; });
    return ITEMS.filter(function (x) { return !x.ok && (p[0] === "k" ? x.k === p[1] && (S.brain === "" || String(x.c) === String(S.brain)) : x.k === "rule" && String(x.c) === p[1] && String(x.ri) === p[2]); });
  }
  var askButton = function (key, n) { return '<button type="button" class="button' + (key.charAt(0) === "k" ? "" : " small") + '" data-action="ask" data-k="' + key + '" title="' + esc(L("Copies a request for the agent you use in this project: it studies it, proposes stages and waits for your answer before changing anything", "Copia un pedido para el agente que usás en este proyecto: lo estudia, propone etapas y espera tu respuesta antes de cambiar nada")) + '">' + (n ? L("Copy the request for the ", "Copiar el pedido de los ") + n : L("Copy the request", "Copiar el pedido")) + "</button>"; };
  // It is written in the project: a static page cannot.
  var acceptButton = function (key, n) { return ED ? '<button type="button" class="button small" data-action="accept" data-k="' + key + '"' + (busy ? " disabled" : "") + ">" + (n > 1 ? L("Accept the " + num(n), "Aceptar los " + num(n)) : L("Accept it", "Aceptarlo")) + "</button>" : ""; };
  function noteOf(key) {
    if (FORM && FORM.k === key && FORM.rule) {
      return '<div class="ar-form sp-form"><label for="ar-why">' + L("Why it is a rule (it will be read by your team and your agent)", "Por qué es una regla (lo van a leer tu equipo y tu agente)") + '</label><textarea id="ar-why" rows="2" maxlength="1000">' + esc(FORM.text) + '</textarea><p class="fd-note">' +
        L("It is written in <code>architecture.yaml</code>. From then on, whoever breaks it shows up here, and <code>flowbrain architecture --check</code> can stop it in CI. To take it out, delete it from that file.", "Se escribe en <code>architecture.yaml</code>. Desde ahí, quien la rompa aparece acá, y <code>flowbrain architecture --check</code> puede frenarlo en CI. Para sacarla, borrala de ese archivo.") +
        '</p><div class="ar-do"><button type="button" class="button small pri" data-action="rule-save" data-k="' + key + '"' + (busy ? " disabled" : "") + ">" + L("Make it a rule", "Hacerla regla") + '</button><button type="button" class="button small" data-action="accept-cancel">' + L("Cancel", "Cancelar") + "</button></div>" + (MSG && MSG.k === key ? said(MSG) : "") + "</div>";
    }
    if (FORM && FORM.k === key) {
      var n = groupOf(key).length;
      return '<div class="ar-form sp-form"><label for="ar-why">' + (n > 1 ? L("Why these " + num(n) + " stay as they are", "Por qué estos " + num(n) + " se dejan así") : L("Why it stays as it is", "Por qué se deja así")) + '</label><textarea id="ar-why" rows="2" maxlength="1000" placeholder="' + esc(L("It goes away when the old screen is removed", "Se va cuando se saque la pantalla vieja")) + '">' + esc(FORM.text) + "</textarea>" +
        '<p class="fd-note">' + L("The reason is saved in <code>architecture.yaml</code>: your agent and CI respect it too. It covers only what is here today: anything new is pending.", "El motivo se guarda en <code>architecture.yaml</code>: también lo respetan tu agente y CI. Vale solo para lo que hay hoy: lo nuevo queda pendiente.") + (key.charAt(0) === "i" && ITEMS[key.slice(2)].k === "index" ? " " + L("If another file joins this circle, it is pending again. To accept every cycle an index closes, now and later, write <code>cycles: allow-index</code> there instead.", "Si otro archivo entra en este círculo, vuelve a quedar pendiente. Para aceptar todos los ciclos que cierra un index, los de hoy y los que vengan, escribí ahí <code>cycles: allow-index</code>.") : "") + '</p><div class="ar-do"><button type="button" class="button small pri" data-action="accept-save" data-k="' + key + '"' + (busy ? " disabled" : "") + ">" + L("Accept", "Aceptar") + '</button><button type="button" class="button small" data-action="accept-cancel">' + L("Cancel", "Cancelar") + "</button></div>" + (MSG && MSG.k === key ? said(MSG) : "") + "</div>";
    }
    return (MSG && MSG.k === key ? said(MSG) : "") + (ASK && ASK.k === key ? said(ASK) + (ASK.text ? '<textarea class="fd-prompt" readonly rows="8" aria-label="Prompt">' + esc(ASK.text) + "</textarea>" : "") : "");
  }
  var said = function (m) { return '<p class="fd-msg' + (m.error ? " error" : "") + '" role="status">' + esc(m.note) + "</p>"; };
  function decide(x) {
    var key = "i:" + x.id;
    if (x.k === "types" || x.k === "central") return "";
    if (x.y !== undefined) return '<p class="ar-why">' + (x.f ? "" : '<span class="fd-state na">' + L("accepted", "aceptado") + "</span> ") + L("Why: ", "Por qué: ") + esc(x.y) + (ED ? ' <button type="button" class="button small" data-action="undo" data-k="' + key + '"' + (busy ? " disabled" : "") + ">" + L("Undo", "Deshacer") + "</button>" : "") + "</p>" + noteOf(key);
    return x.ok ? "" : '<div class="ar-do">' + askButton(key, "") + acceptButton(key, 1) + "</div>" + noteOf(key);
  }

  // ---------- The decision, in the project ----------
  var local = function (f, c) { var p = BRAINS[c] ? BRAINS[c].name + "/" : ""; return p && f.indexOf(p) === 0 ? f.slice(p.length) : f; };
  function save(key, why) {
    var xs = groupOf(key), x = xs[0];
    if (!ED || busy || !x) return;
    if (why !== null && !why.trim()) { MSG = { k: key, error: true, note: L("Write why: whoever sees it later will need it.", "Escribí por qué: lo va a necesitar quien lo vea después.") }; paint(); return; }
    var arrow = function (e) { return local(e[0], x.c) + " -> " + local(e[2], x.c); };
    var body = { type: "architecture", brain: BRAINS[x.c] ? BRAINS[x.c].name : "", why: why };
    if (x.f) body.cycle = x.f.map(function (f) { return local(f, x.c); });
    else { body.imports = x.k === "habit" ? x.ev.map(arrow) : xs.map(function (y) { return arrow(y.e); }); if (x.k === "rule") body.rule = x.r.s; }
    busy = true; MSG = { k: key, note: L("Saving…", "Guardando…") }; paint();
    fetch("/api/edit", { method: "POST", headers: { "content-type": "application/json", "x-flowbrain-token": ED.token }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || L("the server responded ", "el servidor respondió ") + r.status); return j; }); })
      .then(function (r) {
        busy = false; FORM = null;
        xs.forEach(function (y) {
          if (why === null) { delete y.src.y; delete y.src.ok; } else { y.src.y = why.trim(); if (y.f) y.src.ok = 1; }
          if (y.k === "rule") y.r.v += why === null ? 1 : -1;
        });
        build();
        MSG = { k: key, note: (why === null ? L("It is pending again.", "Vuelve a estar pendiente.") : L("Accepted: it is no longer pending.", "Aceptado: ya no está pendiente.")) + " (" + r.written + ")" };
        paint();
        if (window.shellBrain && window.shellBrain.refresh) window.shellBrain.refresh();
        settle();
      }).catch(function (e) { busy = false; MSG = { k: key, error: true, note: e.message }; paint(); });
  }

  // ---------- The request, for the agent of the person ----------
  // In English, like everything a model reads; it asks for the answer in the viewer's language.
  function promptOf(key, review) {
    var xs = groupOf(key), k = xs[0].k, out = [], one = xs.length === 1, names = [];
    xs.forEach(function (x) { var n = BRAINS[x.c] ? BRAINS[x.c].name : "<brain>"; if (names.indexOf(n) < 0) names.push(n); });
    var arrow = function (e, c) { return local(e[0], c) + (e[1] ? ":" + e[1] : "") + " -> " + local(e[2], c); };
    var inBrain = function (c) { return " (brain " + (BRAINS[c] ? BRAINS[c].name : "<brain>") + ")"; };
    var what = { rule: "imports that break this project's own architecture rules", cycle: "import cycles", index: "import cycles that only exist because files import each other through an index file", habit: "dependencies between layers that go against the direction this project almost always uses" }[k];
    out.push((review ? "Help me decide whether an architecture rule of this project is still right." : "Help me sort out " + what + ".") + " FlowBrain (the code index of this project) found them. Do not change anything until I answer: I do not know yet how much work this is. Talk to me in " + L("English", "Spanish") + ", in plain words.", "", "## What FlowBrain found", "");
    if (k === "rule") {
      var by = {}, order = [];
      xs.forEach(function (x) { var g = x.c + ":" + x.ri; if (!by[g]) { by[g] = []; order.push(g); } by[g].push(x); });
      order.forEach(function (g) {
        var ys = by[g], r = ys[0].r;
        out.push("### Rule: " + r.s + inBrain(ys[0].c), "", "- Where the rule comes from: " + (r.w || "it does not say"), "- It applies to " + r.n + " files. " + ys.length + (ys.length === 1 ? " import breaks it:" : " imports break it:"), "");
        ys.forEach(function (x) { out.push("  - " + arrow(x.e, x.c) + (x.t ? " (only types)" : "") + (x.th ? " (through " + local(x.th, x.c) + ")" : "")); });
        out.push("");
      });
    } else if (k === "habit") {
      xs.forEach(function (x) {
        out.push("### " + x.from + " imports " + x.not + inBrain(x.c), "", "- " + x.a + " times, against " + x.o + " the other way round. It is a clue, not a mistake: no rule forbids it.", "");
        x.ev.forEach(function (e) { out.push("  - " + arrow(e, x.c)); });
        out.push("");
      });
    } else {
      xs.forEach(function (x, i) {
        out.push("### Cycle " + (i + 1) + ": " + x.f.length + " files" + inBrain(x.c), "");
        if (x.ban) out.push("- The project forbids cycles.");
        if (x.nk) out.push("- It may be of types only, and harmless: the index does not say. Check it first.");
        if (x.th) out.push("- Closed by: " + x.th.map(function (f) { return local(f, x.c); }).join(", "));
        out.push("- A short circle:"); x.ex.forEach(function (e) { out.push("  - " + arrow(e, x.c)); });
        out.push("- One way to break it, taking out these imports:"); x.cut.forEach(function (e) { out.push("  - " + arrow(e, x.c)); });
        if (x.f.length > x.ex.length) { out.push("- All its files:"); x.f.forEach(function (f) { out.push("  - " + local(f, x.c)); }); }
        out.push("");
      });
    }
    var brain = names.length === 1 ? names[0] : "<brain>", files = ".flowbrain/" + brain + "/architecture.yaml or .flowbrain/" + brain + "/repos/<repo>/architecture.yaml";
    out.push("Each path is repo:path:line, inside that repo's folder. The code may have changed since it was indexed: open the files before saying anything.", "");
    if (review) {
      out.push("## Step 1. Study the rule, without changing anything", "",
        "1. Read where the rule comes from, and what the code really does: who follows it and who does not.",
        "2. Tell me which of these it is, and what shows it: the rule is right and the code has to change; the rule is right but has legitimate exceptions; the rule is written too broadly or too narrowly; or the project no longer works that way.",
        "3. If it has to change, give me the exact text of the new rule, how many imports would still break it, and what it would stop protecting.",
        "", "## Step 2. Ask me", "", "Give me the options, the one you recommend first, and wait for my answer.",
        "", "## Step 3. Only after I answer", "",
        "- The rule is in " + files + ". A rule takes: from and not (a layer: interface, entry, logic, domain, data; or a path), or apart (a path with {name}); and except (paths it leaves out), index: true (allowed through the index), types: false (types are allowed) and why.",
        "- If the rule also lives in the project's docs or linter, tell me: both have to say the same.");
    } else {
      out.push("## Step 1. Study it, without changing anything", "",
        one ? "1. Tell me why this happens and what the real problem is, if there is one." : "1. Group them by cause and by how they are solved, not by file: several may go away with one change.",
        "2. For " + (one ? "it" : "each group") + ": how you would solve it, which files it touches, how big it is (small, medium, large), what could break, and whether tests cover it. If FlowBrain's tools are available, use impact and who_calls to see how far it reaches.",
        "3. Say what should not be fixed and why: an exception that makes sense, a rule that is wrong, a layer FlowBrain deduced wrong.",
        "4. " + { rule: "Look for the solution the project already uses in the files that respect the rule, before inventing another.", cycle: "The proposed cut is only one way: usually what both files need moves to a third one.", index: "Usually it is enough to import the file itself instead of the index. If this project prefers its indexes, accepting these cycles is a valid answer (cycles: allow-index).", habit: "First say of each one whether it is on purpose: it implements an interface of the other layer, only brings types, or its layer was deduced wrong." }[k],
        "5. Propose an order. If it is little, say it can be done in one go. If not, split it in stages: each one leaves the project working and could be its own pull request. If something has no tests and is risky, the first stage is to cover it.",
        "", "## Step 2. Ask me how far to go", "", "Show me the plan in a few lines, with the option you recommend first: everything, only some stages, only the plan written down, or nothing for now. Then stop and wait for my answer.",
        "", "## Step 3. Do only what I choose", "",
        "- One stage at a time, without changing what the product does. After each one, run the project's tests and its type check or linter, and tell me the result before going on.",
        "- Never loosen a rule, add an exception or accept a finding on your own just to lower the number. If I decide to leave something as it is, write it in .flowbrain/" + brain + "/architecture.yaml, under accepted, with my reason:", "",
        "  accepted:", k === "rule" || k === "habit" ? "    - imports: [\"<repo>:<path> -> <repo>:<path>\"]   # without the line" : "    - cycle: [\"<repo>:<path>\", \"<repo>:<path>\"]   # all its files");
      if (k === "rule") out.push("      rule: \"<the rule, exactly as written above>\"");
      out.push("      why: \"<my reason>\"");
    }
    out.push("", "- To check it: flowbrain brains apply " + brain + " and then flowbrain architecture --check --brain " + brain + (k === "rule" ? "" : " (without --check, it lists cycles and suggested)") + (names.length > 1 ? ", for each of these brains: " + names.join(", ") : "") + ". Tell me how many there were, how many are left and why.");
    return out.join("\n") + "\n";
  }
  function copy(key, review) { if (groupOf(key).length) copyText(key, promptOf(key, review)); }
  function copyText(key, text) {
    var nav = typeof navigator !== "undefined" ? navigator : null;
    var end = function (ok) {
      FORM = null; MSG = null;
      ASK = ok ? { k: key, note: L("✔ Copied: paste it in the agent you use, inside your project. It changes nothing until you answer.", "✔ Copiado: pegalo en el agente que uses, dentro de tu proyecto. No cambia nada hasta que le respondas.") + (ED && ED.version ? " " + L("When it reindexes, this page updates by itself.", "Cuando reindexe, esta página se actualiza sola.") : "") }
        : { k: key, error: true, note: L("The browser did not allow copying: copy it from here.", "El navegador no dejó copiar: copialo de acá."), text: text };
      watch(); paint();
    };
    if (!nav || !nav.clipboard || !nav.clipboard.writeText) { end(false); return; }
    nav.clipboard.writeText(text).then(function () { end(true); }, function () { end(false); });
  }

  // ---------- Finding out that it was solved from outside ----------
  // Nobody tells the page: after copying a request it looks whether the brains changed, reloads and says what each number was.
  // WATCH: { v: the version seen, n: { kind: how many were pending } }.
  var KEY_WATCH = "flowbrain.architecture.watch", KEY_SAID = "flowbrain.architecture.said", WATCH = null, NEWS = null, TIMER = null, LAST = null, LOOKED = ["rule", "cycle", "index", "habit"];
  var counts = function () { var n = {}; LOOKED.forEach(function (k) { n[k] = waiting(k); }); return n; };
  function keep() { try { if (WATCH) sessionStorage.setItem(KEY_WATCH, JSON.stringify(WATCH)); else sessionStorage.removeItem(KEY_WATCH); } catch (e) { /* no storage */ } }
  function compare() {
    // A rule changes what is broken, what is proposed and the table: the page is loaded again, and says here how it ended.
    try { MSG = JSON.parse(sessionStorage.getItem(KEY_SAID) || "null"); sessionStorage.removeItem(KEY_SAID); } catch (e) { /* no storage */ }
    try { WATCH = JSON.parse(sessionStorage.getItem(KEY_WATCH) || "null"); } catch (e) { /* no storage */ }
    if (!WATCH || !WATCH.n || !ED || !ED.version || !DATA) { WATCH = null; return; }
    if (WATCH.v !== ED.version) { NEWS = { was: WATCH.n, now: counts() }; WATCH = { v: ED.version, n: NEWS.now }; keep(); }
    look();
  }
  function newsHtml() {
    if (!NEWS) return "";
    var moved = LOOKED.filter(function (k) { return NEWS.was[k] !== NEWS.now[k]; });
    var better = moved.length && moved.every(function (k) { return NEWS.now[k] < NEWS.was[k]; });
    return '<p class="fd-msg" role="status">' + (moved.length ? (better ? "✔ " : "") + L("The project changed. ", "El proyecto cambió. ") + moved.map(function (k) { return { rule: L("Broken rules", "Reglas rotas"), cycle: L("Cycles", "Ciclos"), index: L("Closed by an index", "Cerrados por un index"), habit: L("Against the usual direction", "Al revés de lo habitual") }[k] + ": " + num(NEWS.was[k]) + " → " + num(NEWS.now[k]); }).join(" · ") + "."
      : L("The project changed, but here the numbers are the same. If something was solved, reindexing may be missing.", "El proyecto cambió, pero acá los números son los mismos. Si se resolvió algo, puede faltar reindexar.")) + "</p>";
  }
  function watch() { if (!ED || !ED.version) return; WATCH = { v: WATCH ? WATCH.v : ED.version, n: counts() }; keep(); look(); }
  var version = function () { return fetch("/api/version", { method: "GET", headers: { "x-flowbrain-token": ED.token } }).then(function (r) { return r.json(); }); };
  // What was decided on this page is already on it: it is not news.
  function settle() { if (!WATCH) return; version().then(function (r) { WATCH = { v: r.version, n: counts() }; keep(); }, function () { /* it will be seen as a change */ }); }
  function look() {
    if (TIMER || !WATCH) return;
    TIMER = setTimeout(function () {
      TIMER = null;
      version().then(function (r) {
        // Twice the same: whoever is writing has finished.
        if (busy) LAST = null;
        else if (r.version && r.version !== WATCH.v && r.version === LAST) { changed(); return; }
        LAST = r.version; look();
      }, function () { look(); });
    }, 3000);
  }
  function changed() {
    // Never over a reason being written, nor from another screen: there it waits for the person.
    if (!FORM && !(root.classList && root.classList.contains("hidden"))) { fl.save(); location.reload(); return; }
    var e = elem("ar-changed"); if (e) e.innerHTML = '<p class="fd-msg">' + L("The project changed since this page was opened.", "El proyecto cambió desde que abriste esta página.") + ' <button type="button" class="button small" data-action="reload">' + L("See it up to date", "Verlo al día") + "</button></p>";
  }

  // ---------- Which layer depends on which ----------
  var here = function () { return (DATA || []).filter(function (d) { return S.brain === "" || String(d.c) === String(S.brain); }); };
  function matrix() {
    var n = {}, used = {}, broken = {}, rare = {}, max = 0, ds = here();
    ds.forEach(function (d) {
      d.l.forEach(function (x) { var k = x[0] + " " + x[1]; n[k] = (n[k] || 0) + x[2]; used[x[0]] = used[x[1]] = 1; if (x[0] !== x[1]) max = Math.max(max, n[k]); });
      d.v.forEach(function (x) { if (x.y === undefined) broken[x.l.join(" ")] = (broken[x.l.join(" ")] || 0) + 1; });
      d.sg.forEach(function (x) { rare[x.f + " " + x.n] = (rare[x.f + " " + x.n] || 0) + x.a; });
    });
    var ls = LAYERS.filter(function (l) { return used[l]; });
    if (ls.length < 2) return "";
    var one = L("imports", "importa a");
    // With several brains added up, only part of a cell may go against the usual direction: that part is the one marked.
    // The row in words: which layer it leans on most, leaving itself out.
    var words = function (a) {
      var out = ls.filter(function (b) { return b !== a && n[a + " " + b]; }).sort(function (x, y) { return n[a + " " + y] - n[a + " " + x]; });
      if (!out.length) return L("It leans on no other layer.", "No se apoya en ninguna otra capa.");
      var total = out.reduce(function (t, b) { return t + n[a + " " + b]; }, 0), few = out.filter(function (b) { return rare[a + " " + b] === n[a + " " + b]; }), top = out[0];
      return L("Outside itself, it leans most on ", "Fuera de sí misma, se apoya más en ") + "<b>" + layer(top) + "</b> (" + num(Math.round(100 * n[a + " " + top] / total)) + " %)." +
        (few.length ? " " + L("Against the usual direction: ", "Al revés de lo habitual: ") + few.map(layer).join(", ") + "." : "");
    };
    return '<section class="im-card ar-layers"><h2>' + L("Which layer depends on which", "Qué capa depende de cuál") + '</h2><p class="subtitle">' +
      L("Read each row from left to right: how many times the files of that layer import the files of each column.", "Leé cada fila de izquierda a derecha: cuántas veces los archivos de esa capa importan a los de cada columna.") +
      (ds.length > 1 ? " " + L("These are all the brains added up: choose one at the top of the page to read it on its own.", "Son todos los cerebros sumados: elegí uno arriba de la página para leerlo solo.") : "") + "</p>" +
      '<div class="ar-scroll"><table class="data"><thead><tr><th scope="col">' + L("This layer ↓ imports →", "Esta capa ↓ importa a →") + "</th>" + ls.map(function (l) { return '<th scope="col">' + layer(l) + "</th>"; }).join("") + '<th scope="col" class="ar-words">' + L("In words", "En palabras") + "</th></tr></thead><tbody>" + ls.map(function (a) {
        return '<tr><th scope="row">' + layer(a) + "<small>" + layerHas(a) + "</small></th>" + ls.map(function (b) {
          var k = a + " " + b, v = n[k] || 0, r = broken[k], w = rare[k];
          var says = v ? layer(a) + " " + one + " " + layer(b) + ": " + num(v) + (w ? ". " + L("Against the usual direction", "Al revés de lo habitual") + (w < v ? ": " + num(w) : "") : "") : "";
          return "<td" + (says ? ' title="' + esc(says) + '"' : "") + (a === b ? ' class="own"' : v ? ' style="background:rgba(110,140,255,' + (0.08 + 0.32 * v / (max || 1)).toFixed(2) + ')"' : "") + ">" +
            (w && w < v ? num(v) + " " : "") + (w ? '<button type="button" class="ar-rare" data-action="go" data-kind="habit" aria-label="' + esc(says) + '">' + num(w) + " ↩</button>" : v ? num(v) : "·") +
            (r ? ' <span class="ar-broken" title="' + esc(plural(r, L("breaks a rule", "rompe una regla"), L("break a rule", "rompen una regla"))) + '">' + num(r) + " ✕</span>" : "") + "</td>";
        }).join("") + '<td class="ar-words">' + words(a) + "</td></tr>";
      }).join("") + '</tbody></table></div><p class="fd-note">' +
      L("A stronger color is only more imports, not a problem. In gray, a layer importing itself.", "Un color más fuerte es solo más imports, no un problema. En gris, una capa que se importa a sí misma.") +
      (Object.keys(rare).length ? " " + L("↩ goes against the usual direction of its repo: worth a look, it may be fine.", "↩ va al revés de lo habitual en su repo: conviene mirarlo, puede estar bien.") : "") +
      (Object.keys(broken).length ? " " + L("✕ breaks a rule.", "✕ rompe una regla.") : "") + "</p></section>";
  }

  // ---------- Where to start: what can be acted on, most serious first ----------
  function start() {
    var mine = ITEMS.filter(function (x) { return S.brain === "" || String(x.c) === String(S.brain); });
    var many = function (k) { return mine.filter(pending(k)).length; }, none = !here().some(function (d) { return d.rules.length || d.ban || d.ok; });
    // The imports are many and the rules they break, few: how much work it is depends on both.
    var broke = {}; mine.filter(pending("rule")).forEach(function (x) { broke[x.c + ":" + x.ri] = 1; }); broke = Object.keys(broke).length;
    var step = function (k, color, title, text, action) {
      return '<li><span class="ar-dot" style="background:' + color + '"></span><div><b>' + title + "</b><small>" + text + "</small></div>" + (k === "rules" ? "" : askButton("k:" + k, "")) + '<button type="button" class="button" data-action="go" data-kind="' + k + '">' + action + "</button></li>" + (k === "rules" || !noteOf("k:" + k) ? "" : '<li class="ar-said">' + noteOf("k:" + k) + "</li>");
    };
    var see = L("See", "Ver"), out = [], n;
    if ((n = many("rule"))) out.push(step("rule", COLOR.rule, plural(n, L("import breaks ", "import rompe "), L("imports break ", "imports rompen ")) + (broke === 1 ? L("a rule", "una regla") : num(broke) + L(" rules", " reglas")), L("Fix them first: the project decided it must not happen.", "Es lo primero: el proyecto decidió que no tiene que pasar."), see));
    if ((n = many("cycle"))) out.push(step("cycle", COLOR.cycle, plural(n, L("import cycle", "ciclo de imports"), L("import cycles", "ciclos de imports")), L("Files that need each other to load. Each one says which import to cut.", "Archivos que se necesitan entre sí para cargarse. Cada uno dice qué import cortar."), see));
    if ((n = many("index"))) out.push(step("index", COLOR.index, plural(n, L("cycle closed by an index", "ciclo que cierra un index"), L("cycles closed by an index", "ciclos que cierra un index")), L("Undone by importing the file itself. If the project prefers its indexes, accept them with <code>cycles: allow-index</code>.", "Se deshace importando el archivo mismo. Si el proyecto prefiere sus index, aceptalos con <code>cycles: allow-index</code>."), see));
    if ((n = many("habit"))) out.push(step("habit", COLOR.habit, plural(n, L("dependency against the usual direction", "dependencia al revés de lo habitual"), L("dependencies against the usual direction", "dependencias al revés de lo habitual")), L("A clue, not a mistake: look whether it is on purpose.", "Es una pista, no un error: mirá si es a propósito."), see));
    if (none) out.push(step("rules", "var(--primary)", L("No rules yet", "Todavía no hay reglas"), L("Without rules this screen only informs. With one, FlowBrain says who breaks it, and CI can stop it.", "Sin reglas, esta pantalla solo informa. Con una, FlowBrain dice quién la rompe y CI puede frenarlo."), L("How to write one", "Cómo escribir una")));
    var rest = [], t = many("types"), c = many("central"), ok = mine.filter(function (x) { return x.ok; }).length;
    var okCycles = mine.filter(function (x) { return x.ok && x.f; }).length;
    if (okCycles) rest.push(plural(okCycles, L("cycle accepted", "ciclo aceptado"), L("cycles accepted", "ciclos aceptados")) + L(" by the project.", " por el proyecto."));
    if (ok - okCycles) rest.push(plural(ok - okCycles, L("dependency accepted", "dependencia aceptada"), L("dependencies accepted", "dependencias aceptadas")) + L(", with the reason.", ", con su motivo."));
    if (t) rest.push(L("Nothing to do with ", "No hay que hacer nada con ") + plural(t, L("cycle of types only", "ciclo solo de tipos"), L("cycles of types only", "ciclos solo de tipos")) + ".");
    if (c) rest.push(L("Take care when changing ", "Tené cuidado al cambiar ") + plural(c, L("very used file", "archivo muy usado"), L("very used files", "archivos muy usados")) + ".");
    if (out.length && !none) rest.push(L("How much to solve, and when, is up to you: the request studies it, proposes stages and waits for your answer. FlowBrain does not change your code.", "Cuánto resolver, y cuándo, lo decidís vos: el pedido lo estudia, propone etapas y espera tu respuesta. FlowBrain no cambia tu código."));
    return '<section class="im-card ar-start"><h2>' + L("Where to start", "Por dónde empezar") + "</h2>" + (out.length ? "<ul>" + out.join("") + "</ul>" : '<p class="subtitle">' + L("Nothing to solve: no broken rules, no pending cycles and nothing against the usual direction.", "Nada para resolver: sin reglas rotas, sin ciclos pendientes y sin nada al revés de lo habitual.") + "</p>") +
      (rest.length ? '<p class="fd-note">' + rest.join(" ") + "</p>" : "") + "</section>";
  }

  // ---------- The baseline: what is there today is solved at its pace, what is new is not let in (dec. 408) ----------
  var WORSE = false;
  function baseline() {
    var ds = here(), with_ = ds.filter(function (d) { return d.bl; }), without = ds.filter(function (d) { return !d.bl; });
    var news = ITEMS.filter(function (x) { return fresh(x) && (S.brain === "" || String(x.c) === String(S.brain)); }).length, solved = with_.reduce(function (n, d) { return n + d.bl.solved; }, 0);
    var names = function (xs) { return BRAINS.length > 1 && xs.length < ds.length ? " (" + xs.map(function (d) { return esc(nameOfBrain(d)); }).join(", ") + ")" : ""; };
    var button = function (key, text, pri) { return ED ? '<button type="button" class="button small' + (pri ? " pri" : "") + '" data-action="baseline" data-k="' + key + '"' + (busy ? " disabled" : "") + ">" + text + "</button>" : ""; };
    var out = "<h2>" + L("So it does not get worse", "Que no empeore") + "</h2>";
    WORSE = news > 0;
    if (with_.length) {
      var dates = with_.map(function (d) { return d.bl.date; }).filter(function (x, i, xs) { return xs.indexOf(x) === i; }).join(", ");
      out += '<p class="ar-verdict" style="color:var(--' + (news ? "bad" : "good") + ')">' + (news ? plural(news, L("new problem", "problema nuevo"), L("new problems", "problemas nuevos")) : "✓ " + L("Nothing new", "Nada nuevo")) + "</p>" +
        '<p class="im-what">' + L("Since the baseline of ", "Desde el punto de partida del ") + esc(dates) + names(with_) + ", " + plural(solved, L("solved", "resuelto"), L("solved", "resueltos")) + ". " +
        L("What is new is marked, and it fails in CI with <code>flowbrain architecture --check</code>.", "Lo nuevo queda marcado, y falla en CI con <code>flowbrain architecture --check</code>.") + "</p>";
      if (solved) out += "<p>" + L("Save what was solved, so it cannot come back.", "Guardá lo resuelto, para que no pueda volver.") + '</p><div class="ar-do">' + button("bl:less", L("Save what was solved", "Guardar lo resuelto"), true) + "</div>";
      if (news && ED) out += '<details class="tf"><summary>' + L("The new ones have to stay", "Los nuevos se tienen que quedar") + "</summary><p>" + L("Better accept each one with its reason. Taking the baseline again leaves all of them as if they had always been there.", "Mejor aceptá cada uno con su motivo. Tomar de nuevo el punto de partida los deja a todos como si siempre hubieran estado.") + '</p><div class="ar-do">' + button("bl:all", L("Take the baseline again", "Tomar de nuevo el punto de partida")) + "</div></details>";
    }
    if (without.length) {
      out += "<p>" + L("Keep what is pending today as the baseline" + names(without) + ". You solve it at your pace, and from then on anything new that breaks a rule or closes a cycle is told apart here, in CI and in the pull requests. You do not have to wait for everything to be solved to add changes.", "Guardá lo que está pendiente hoy como punto de partida" + names(without) + ". Eso lo resolvés a tu ritmo, y desde ahí lo nuevo que rompa una regla o cierre un ciclo se distingue acá, en CI y en los PRs. No hace falta esperar a tener todo resuelto para sumar cambios.") + "</p>" +
        (ED ? '<div class="ar-do">' + button("bl:take", L("Take today as the baseline", "Tomar hoy como punto de partida"), true) + "</div>" : '<p class="fd-note">' + L("Run <code>flowbrain architecture --baseline</code>.", "Corré <code>flowbrain architecture --baseline</code>.") + "</p>");
    }
    return '<section class="im-card" id="ar-baseline">' + out + (MSG && MSG.k === "baseline" ? said(MSG) : "") + "</section>";
  }
  function takeBaseline(key) {
    var ds = here().filter(function (d) { return key === "bl:take" ? !d.bl : d.bl; }), left = ds.slice(), files = [];
    if (!ED || busy || !ds.length) return;
    busy = true; MSG = { k: "baseline", note: L("Saving…", "Guardando…") }; paint();
    var one = function () {
      var d = left.shift();
      if (!d) return Promise.resolve();
      return fetch("/api/edit", { method: "POST", headers: { "content-type": "application/json", "x-flowbrain-token": ED.token }, body: JSON.stringify({ type: "baseline", brain: BRAINS[d.c] ? BRAINS[d.c].name : "", all: key !== "bl:less" }) })
        .then(function (a) { return a.json().then(function (j) { if (!a.ok) throw new Error(j.error || L("the server responded ", "el servidor respondió ") + a.status); files.push(j.written); }); }).then(one);
    };
    one().then(function () {
      try { sessionStorage.setItem(KEY_SAID, JSON.stringify({ k: "baseline", note: L("Saved. Commit it, so your team and CI have it too: ", "Guardado. Commitealo, así también lo tienen tu equipo y CI: ") + files.join(", ") })); } catch (e) { /* no storage */ }
      busy = false; if (WATCH) { WATCH = null; keep(); }
      fl.save(); location.reload();
    }).catch(function (e) { busy = false; MSG = { k: "baseline", error: true, note: e.message }; paint(); });
  }

  // ---------- What is not defined yet: proposals, for a person to decide (dec. 406) ----------
  // Keys: "p:<brain>:<n>" a rule proposed, "d:<brain>:<n>" one discarded, "h:<item>" a habit, "w:<brain>:<n>" a concept, "layers", "words".
  var ruleButton = function (key) { return '<button type="button" class="button small" data-action="rule-yes" data-k="' + key + '"' + (busy ? " disabled" : "") + ">" + L("Make it a rule", "Hacerla regla") + "</button>"; };
  var dataOf = function (c) { return (DATA || []).filter(function (d) { return String(d.c) === String(c); })[0]; };
  var where = function (d, r) { return brainEt(d) + (r.p && d.repos > 1 ? " <small>" + esc(local(r.p, d.c)) + "</small>" : ""); };
  var ruleYaml = function (r) { return r.cy ? "cycles: forbid" : "- { " + (r.a ? 'apart: "' + r.a + '"' : "from: [" + r.f.join(", ") + "], not: [" + r.t.join(", ") + "]") + (r.i ? ", index: true" : "") + (r.x ? ", except: [" + r.x.map(function (x) { return '"' + x + '"'; }).join(", ") + "]" : "") + " }"; };
  // What is gained when a layer does not know another (dec. 440), by "<from> <to>" or, if it is the same for all, by "<to>".
  var GAIN = {
    "interface": ["The screens can be redone without touching this code, and it also works without a screen: in a scheduled task or a script.", "Las pantallas se pueden rehacer sin tocar este código, y también sirve sin pantalla: en una tarea programada o un script."],
    "entry": ["The same code can be used from another route, a scheduled task or a test, without faking an HTTP call.", "El mismo código se puede usar desde otra ruta, una tarea programada o un test, sin simular una llamada HTTP."],
    "domain logic": ["Entities and types are used all over the project: if one leaned on a service, changing that service could break everything that uses it.", "Las entidades y los tipos se usan en todo el proyecto: si uno dependiera de un servicio, cambiar ese servicio podría romper todo lo que lo usa."],
    "data logic": ["Reading and saving stays apart from deciding: a service can change without touching the queries.", "Leer y guardar queda separado de decidir: un servicio puede cambiar sin tocar las consultas."],
    "data domain": ["The data access can be used without knowing the business.", "El acceso a los datos se puede usar sin conocer el negocio."],
    "data": ["The database can change, and this code can be tested without one.", "Se puede cambiar la base de datos, y probar este código sin tener una."]
  };
  // These two are a way of organizing the project, not what almost everyone does: the reason to say no.
  var UNSURE = {
    "data domain": ["your repositories should return entities of the domain. It is common, and it needs that import.", "tus repositorios tienen que devolver entidades del dominio. Es lo común, y necesita ese import."],
    "logic data": ["your services may call the repositories directly. It is common, and simpler: the rule forces an interface in between.", "tus servicios pueden llamar directo a los repositorios. Es común y más simple: la regla obliga a poner una interfaz en el medio."]
  };
  // What a proposal means, what it is for and how to decide: whoever reads it may not know the architecture's words.
  function explain(r) {
    var two = function (x) { return L(x[0], x[1]); }, a = r.f && r.f[0], named = function (k) { return layer(k) + " (" + layerHas(k) + ")"; };
    if (r.cy) return { sure: true,
      is: L("Two files must not need each other, not even through others: if A imports B, B cannot end up importing A. Cycles of types only do not count.", "Dos archivos no se pueden necesitar entre sí, tampoco a través de otros: si A importa a B, B no puede terminar importando a A. Los ciclos solo de tipos no cuentan."),
      gain: [L("Each file can be changed, tested and moved on its own, and there are no errors that depend on which one loads first.", "Cada archivo se puede cambiar, probar y mover solo, y no hay errores que dependan de cuál se carga primero.")],
      yes: L("you want it to stay this way. There is nothing to fix today.", "querés que siga así. Hoy no hay nada para corregir."),
      no: L("your project needs some files to import each other, such as entities that refer to one another.", "tu proyecto necesita que algunos archivos se importen entre sí, como entidades que se nombran una a la otra.") };
    if (r.a) return { sure: false,
      is: L("Each folder of ", "Cada carpeta de ") + (r.a.replace(/\/?\{name\}.*$/, "") || L("the repo's root", "la raíz del repo")) + L(" is used only through its index: the others cannot import a file from inside.", " se usa solo a través de su index: las otras no pueden importar un archivo de adentro."),
      gain: [L("The inside of a folder can be reorganized without breaking the others: only what its index exports is a promise.", "Se puede reordenar una carpeta por dentro sin romper las otras: solo lo que exporta su index es un compromiso.")],
      yes: L("each folder is a module with its own subject.", "cada carpeta es un módulo con su propio tema."),
      no: L("they are only a way of sorting files, and importing any of them directly is fine.", "son solo una forma de ordenar archivos, y está bien importar cualquiera directamente.") };
    var doubts = r.t.map(function (to) { return UNSURE[a + " " + to]; }).filter(Boolean), gains = [];
    r.t.forEach(function (to) { var g = two(GAIN[a + " " + to] || GAIN[to]); if (gains.indexOf(g) < 0) gains.push(g); });
    return { sure: !doubts.length,
      is: L("A file of " + named(a) + " cannot import anything from ", "Un archivo de " + named(a) + " no puede importar nada de ") + r.t.map(named).join(L(" or ", " ni de ")) + L(". The other way round is still allowed.", ". Al revés se sigue pudiendo."),
      gain: gains,
      yes: doubts.length ? L("you separated them on purpose.", "los separaste a propósito.") : L("you want it to stay this way. It is the usual order between these layers.", "querés que siga así. Es el orden habitual entre estas capas."),
      no: doubts.length ? doubts.map(two).join(" ") : L("it is a coincidence, and soon " + layer(a) + " will have to import something from there.", "es casualidad, y pronto " + layer(a) + " va a tener que importar algo de ahí.") };
  }
  // The words of a rule, what it means and what in the code shows it.
  function proposal(d, r, i) {
    var key = "p:" + d.c + ":" + i, names = function (xs) { return xs.map(layer).join(L(" or ", " ni ")); };
    var text = r.cy ? L("No import cycles", "Sin ciclos de imports") : says(r) + (r.x ? L(" (everyone uses: ", " (de uso común: ") + r.x.join(", ") + ")" : "");
    var shows = r.cy ? L("There is none today, over " + plural(r.n, "file", "files") + ".", "Hoy no hay ninguno, sobre " + plural(r.n, "archivo", "archivos") + ".")
      : r.a ? L("The " + num(r.m) + " folders use each other " + num(r.o) + " times, always through their index.", "Las " + num(r.m) + " carpetas se usan entre sí " + num(r.o) + " veces, siempre a través de su index.")
      : L("None of the " + num(r.n) + " files of " + layer(r.f[0]) + " imports " + names(r.t) + "; the other way round there are " + num(r.o) + " imports.", "Ninguno de los " + num(r.n) + " archivos de " + layer(r.f[0]) + " importa a " + names(r.t) + "; al revés hay " + num(r.o) + " imports.");
    // Each answer goes with its reason and its button: they are read as one choice of two.
    var x = explain(r), option = function (yes, title, what, button) { return '<div class="ar-opt' + (yes && x.sure ? " ok" : "") + '"><b>' + title + "</b><p>" + esc(what) + "</p>" + (ED ? button : "") + "</div>"; };
    return '<li class="ar-prop"><div class="ar-prop-top"><h4>' + esc(text) + "</h4>" + where(d, r) + '<span class="fd-state ' + (x.sure ? "ok" : "na") + '">' + (x.sure ? L("Recommended", "Recomendada") : L("Depends on your project", "Depende de tu proyecto")) + "</span></div>" +
      '<p class="ar-is">' + esc(x.is) + '</p><dl class="ar-facts"><dt>' + L("What it is for", "Para qué sirve") + "</dt><dd>" + esc(x.gain.join(" ")) + "</dd><dt>" + L("In your code", "En tu código") + "</dt><dd>" + esc(shows) + "</dd></dl>" +
      '<div class="ar-opts">' + option(true, L("Make it a rule if", "Hacela regla si"), x.yes, ruleButton(key)) +
      option(false, L("It is not a rule if", "No es una regla si"), x.no, '<button type="button" class="button small" data-action="rule-no" data-k="' + key + '"' + (busy ? " disabled" : "") + ">" + L("It is not a rule", "No es una regla") + "</button>") + "</div>" +
      (ED ? noteOf(key) : '<details class="tf"><summary>' + L("How to declare it", "Cómo declararla") + '</summary><pre class="ar-yaml">' + esc(ruleYaml(r)) + "</pre></details>") + "</li>";
  }
  var askFor = function (key, text) { return '<button type="button" class="button small" data-action="' + key + '" data-k="' + key + '">' + text + "</button>"; };
  var proposed = function () { return here().some(function (d) { return (d.pr || []).length || (d.un || []).length; }); };
  function define() {
    var ds = here(), props = "", n = 0, gone = [], un = 0, out = "";
    ds.forEach(function (d) {
      (d.pr || []).forEach(function (r, i) { props += proposal(d, r, i); n++; });
      (d.dis || []).forEach(function (r, i) { gone.push("<li><code>" + esc(r.rule) + "</code>" + brainEt(d) + (ED ? ' <button type="button" class="button small" data-action="rule-undo" data-k="d:' + d.c + ":" + i + '">' + L("Propose it again", "Volver a proponerla") + "</button>" : "") + "</li>"); });
      un += (d.un || []).length;
    });
    out += "<h3>" + L("Rules the code already keeps", "Reglas que el código ya cumple") + "</h3>" + (n ? "<p>" + L("Your code already works like this, but nobody wrote it down. Neither answer changes your code, and both can be undone:", "Tu código ya funciona así, pero nadie lo escribió. Ninguna de las dos respuestas cambia tu código, y las dos se pueden deshacer:") + '</p><ul class="ar-means"><li>' +
      L("<b>Make it a rule:</b> it is written in the project. If someone breaks it later, you see it here, and your agent knows it.", "<b>Hacerla regla:</b> queda escrita en el proyecto. Si después alguien la rompe, lo ves acá, y tu agente la conoce.") + "</li><li>" +
      L("<b>It is not a rule:</b> it is not proposed again, and nobody is warned.", "<b>No es una regla:</b> no se vuelve a proponer y no se avisa nada.") + "</li><li>" +
      L("<b>Not sure?</b> Leave it: nothing happens until you decide.", "<b>¿No sabés?</b> Dejala: no pasa nada hasta que decidas.") + '</li></ul><ul class="list ar-props">' + props + "</ul>"
      : "<p>" + L("Nothing to propose: either its rules are already declared, or no habit is clear enough (at least 10 imports have to show it).", "Nada para proponer: o las reglas ya están declaradas, o ninguna costumbre es lo bastante clara (la tienen que mostrar al menos 10 imports).") + "</p>") +
      (gone.length ? '<details class="tf"><summary>' + plural(gone.length, L("proposal you discarded", "propuesta que descartaste"), L("proposals you discarded", "propuestas que descartaste")) + '</summary><ul class="list">' + gone.join("") + "</ul></details>" : "");
    if (un) out += "<h3>" + L("Files whose layer nobody decided", "Archivos con una capa que nadie decidió") + "</h3><p>" + L(plural(un, "file does", "files do") + " not say by name or folder what they are, so no rule by layer sees them.", plural(un, "archivo no dice", "archivos no dicen") + " por su nombre ni su carpeta qué " + (un === 1 ? "es" : "son") + ", así que ninguna regla por capa " + (un === 1 ? "lo ve." : "los ve.")) + '</p><div class="ar-do">' + askFor("layers", L("Copy the request to define them", "Copiar el pedido para definirlas")) + "</div>" + noteOf("layers") +
      '<details class="tf"><summary>' + L("See them", "Verlos") + '</summary><ul class="list">' + ds.map(function (d) { return (d.un || []).map(function (f) { return "<li>" + file(f) + brainEt(d) + "</li>"; }).join(""); }).join("") + "</ul></details>";
    return '<section class="im-card ar-define" id="ar-define"><h2>' + L("What is not defined yet", "Lo que falta definir") + '</h2><p class="subtitle">' + L("FlowBrain proposes and you decide. None of this is an error, so the menu does not count it.", "FlowBrain propone y vos decidís. Nada de esto es un error, así que el menú no lo cuenta.") + "</p>" + (MSG && MSG.k === "define" ? said(MSG) : "") + out + "</section>";
  }
  // ---------- The dictionary: what each thing is called (dec. 406, 441) ----------
  // One entry per word, however many brains define it. Its key names them all: "w:<brain>:<n>,<brain>:<n>".
  var ASKED = "", OUT = "";
  var plain = function (t) { return String(t).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""); };
  function entries() {
    var by = {}, out = [];
    here().forEach(function (d) {
      (d.co || []).forEach(function (w, i) {
        var id = (w.p ? "p " : "k ") + plain(w.n), e = by[id];
        if (!e) { e = by[id] = { n: w.n, p: w.p, al: [], in_: [], refs: [] }; out.push(e); }
        e.refs.push(d.c + ":" + i); e.in_.push({ b: nameOfBrain(d), m: w.m });
        (w.al || []).forEach(function (a) { if (e.al.indexOf(a) < 0) e.al.push(a); });
      });
    });
    return out.sort(function (a, b) { return a.n.localeCompare(b.n, L("en", "es")); });
  }
  var defined = function () { return entries().filter(function (e) { return !e.p; }).length; };
  function entry(e) {
    var key = "w:" + e.refs.join(","), same = e.in_.every(function (x) { return x.m === e.in_[0].m; }), several = BRAINS.length > 1;
    var brains = e.in_.map(function (x) { return esc(x.b); }).join(L(" and ", " y "));
    var quiet = '<button type="button" class="ar-quiet" data-action="word-out" data-k="' + key + '" aria-label="' + esc((e.p ? L("Discard ", "Descartar ") : L("Take out ", "Sacar ")) + e.n) + '">' + (e.p ? L("Discard it", "Descartarla") : L("Take it out", "Sacarla")) + "</button>";
    return '<div class="ar-word"><dt>' + esc(e.n) + (several ? "<small>" + brains + "</small>" : "") + "</dt><dd>" +
      (same ? "<p>" + esc(e.in_[0].m) + "</p>" : '<p class="ar-differ">' + L("Each brain says something different: choose one.", "Cada cerebro dice algo distinto: conviene dejar una sola.") + "</p>" + e.in_.map(function (x) { return "<p><b>" + esc(x.b) + ":</b> " + esc(x.m) + "</p>"; }).join("")) +
      (e.al.length ? '<p class="ar-names"><span>' + L("Also called: ", "También se llama: ") + "</span>" + e.al.map(function (a) { return "<code>" + esc(a) + "</code>"; }).join(" ") + "</p>" : "") +
      (!ED ? "" : OUT === key ? '<div class="ar-do"><span>' + (e.p ? L("Discard it?", "¿Descartarla?") : several && e.refs.length > 1 ? L("Take it out of ", "¿Sacarla de ") + brains + "?" : L("Take it out of the dictionary?", "¿Sacarla del diccionario?")) + '</span><button type="button" class="button small" data-action="word-no" data-k="' + key + '"' + (busy ? " disabled" : "") + ">" + (e.p ? L("Discard it", "Descartarla") : L("Take it out", "Sacarla")) + '</button><button type="button" class="button small" data-action="word-keep">' + L("Cancel", "Cancelar") + "</button></div>"
        : e.p ? '<div class="ar-do"><button type="button" class="button small pri" data-action="word-yes" data-k="' + key + '"' + (busy ? " disabled" : "") + ">" + L("It is right", "Está bien") + "</button>" + quiet + "</div>" : "") + noteOf(key) + "</dd>" + (ED && !e.p && OUT !== key ? '<dd class="ar-take">' + quiet + "</dd>" : "") + "</div>";
  }
  function wordsHtml() {
    var q = plain(ASKED).trim(), all = entries(), xs = all.filter(function (e) { return !q || plain([e.n].concat(e.al, e.in_.map(function (x) { return x.m; })).join(" ")).indexOf(q) >= 0; });
    var asked = xs.filter(function (e) { return e.p; }), known = xs.filter(function (e) { return !e.p; });
    if (!xs.length) return all.length ? '<p class="notice" role="status">' + L("No word is called like that.", "Ninguna palabra se llama así.") + "</p>" : "";
    return (asked.length ? '<section class="im-card"><h2>' + L("Your agent proposed these: are they right?", "Tu agente propuso estas: ¿están bien?") + '</h2><dl class="ar-words-list">' + asked.map(entry).join("") + "</dl></section>" : "") +
      (known.length ? '<section class="im-card"><p class="im-what" role="status">' + plural(known.length, L("word defined", "palabra definida"), L("words defined", "palabras definidas")) + (q ? L(" with that name", " con ese nombre") : "") + '</p><dl class="ar-words-list">' + known.map(entry).join("") + "</dl></section>" : "");
  }
  function dictionary() {
    var some = here().some(function (d) { return d.vo && d.vo.features.length; }), any = entries().length;
    return '<p class="subtitle">' + L("The product, the code and the tables may call the same thing differently. With each word defined, your agent finds the code by any of its names, and new code uses the right one.", "El producto, el código y las tablas pueden llamar distinto a lo mismo. Con cada palabra definida, tu agente encuentra el código por cualquiera de sus nombres y el código nuevo usa el correcto.") + "</p>" +
      (MSG && MSG.k === "dictionary" ? said(MSG) : "") +
      '<div class="ar-find">' + (any ? '<input type="search" id="ar-word-q" value="' + esc(ASKED) + '" placeholder="' + esc(L("Search by any of its names…", "Buscar por cualquiera de sus nombres…")) + '" aria-label="' + esc(L("Search a word by any of its names", "Buscar una palabra por cualquiera de sus nombres")) + '">' : "") + (some ? askFor("words", L("Copy the request to define them", "Copiar el pedido para definirlas")) : "") + "</div>" + noteOf("words") +
      (some ? any ? "" : '<p class="notice">' + L("No word is defined yet.", "Todavía no hay palabras definidas.") + "</p>" : '<p class="fd-note">' + L("They are proposed from the features, and there is none yet: analyze the project first.", "Se proponen a partir de las funcionalidades, y todavía no hay: primero analizá el proyecto.") + "</p>") +
      '<div id="ar-dictionary">' + wordsHtml() + "</div>";
  }
  function paintWords() { var e = elem("ar-dictionary"); if (e) e.innerHTML = wordsHtml(); }

  // A habit's form lives inside its folded details.
  function openHabit(key) { if (key.charAt(0) !== "h") return; var e = elem("ar-why"), t = e && e.closest ? e.closest("details") : null; if (t) t.open = true; }
  function defineIt(key, decision, why) {
    var p = key.split(":"), x = p[0] === "h" ? ITEMS[p[1]] : null, d = dataOf(x ? x.c : p[1]), i = p[2];
    if (!ED || busy || !d) return;
    var send = function (b) {
      return fetch("/api/edit", { method: "POST", headers: { "content-type": "application/json", "x-flowbrain-token": ED.token }, body: JSON.stringify(b) })
        .then(function (a) { return a.json().then(function (j) { if (!a.ok) throw new Error(j.error || L("the server responded ", "el servidor respondió ") + a.status); return j; }); });
    };
    var r = p[0] === "p" ? d.pr[i] : p[0] === "d" ? d.dis[i] : null, w = p[0] === "w", body = { type: "define", brain: BRAINS[d.c] ? BRAINS[d.c].name : "", decision: decision };
    var left = w ? key.slice(2).split(",").map(function (ref) { var at = ref.split(":"), o = dataOf(at[0]); return { type: "define", brain: BRAINS[o.c] ? BRAINS[o.c].name : "", decision: decision, concept: o.co[at[1]].n }; }) : [body];
    if (!w) { body.rule = x ? x.from + " must not depend on " + x.not : p[0] === "d" ? r.rule : r.s; if (r && (r.p || r.repo)) body.repo = local(r.p || r.repo, d.c); }
    if (why) body.why = why;
    busy = true; MSG = { k: key, note: L("Saving…", "Guardando…") }; paint(); openHabit(key);
    // One at a time: two brains can live in the same file.
    var files = [], next = function () { var b = left.shift(); return b ? send(b).then(function (a) { if (files.indexOf(a.written) < 0) files.push(a.written); }).then(next) : Promise.resolve(); };
    next().then(function () {
        var note = (w ? (decision === "yes" ? L("Defined: your agent already uses it.", "Definida: tu agente ya la usa.") : L("Taken out.", "Quedó afuera.")) : decision === "yes" ? L("It is a rule now.", "Ya es una regla.") : decision === "no" ? L("It will not be proposed again.", "No se vuelve a proponer.") : L("It is proposed again.", "Se vuelve a proponer.")) + " (" + files.join(", ") + ")";
        try { sessionStorage.setItem(KEY_SAID, JSON.stringify({ k: w ? "dictionary" : "define", note: note })); } catch (e) { /* no storage */ }
        busy = false; FORM = null;
        // The change was made here: it is not news.
        if (WATCH) { WATCH = null; keep(); }
        fl.save(); location.reload();
      }).catch(function (e) { busy = false; MSG = { k: key, error: true, note: e.message }; paint(); openHabit(key); });
  }
  var ASKING = function () { return " Do not change anything until I answer. Talk to me in " + L("English", "Spanish") + ", in plain words."; };
  var nameOfBrain = function (d) { return BRAINS[d.c] ? BRAINS[d.c].name : "<brain>"; };
  function layersPrompt() {
    var out = ["Help me decide which architecture layer some files of this project belong to. FlowBrain (the code index of this project) could not tell by their name or folder, and nobody said it." + ASKING(), "", "## The files", ""], ds = here().filter(function (d) { return (d.un || []).length; });
    ds.forEach(function (d) { out.push("### Brain " + nameOfBrain(d), ""); d.un.forEach(function (f) { out.push("- " + local(f, d.c)); }); out.push(""); });
    out.push("Each path is repo:path, inside that repo's folder.", "", "## Step 1. Study them, without changing anything", "",
      "1. Open them and see what each one does, who uses it and what it uses. Group those that are the same kind of thing.",
      "2. For each group, say its layer: interface (components, screens), entry (controllers, routes), logic (services, use cases), domain (entities, types), data (repositories, clients), or no_layer if it is none on purpose (scripts, wiring, test support).",
      "3. If a file mixes two layers, say so: it may be worth splitting, but that is another decision.",
      "", "## Step 2. Ask me", "", "Show me the groups with the layer you recommend and why, and ask only what the code cannot answer. Then wait.",
      "", "## Step 3. Only after I answer", "",
      "- Add to layers, in .flowbrain/<brain>/profiles/<repo>.yaml, one rule per group, by folder or name pattern and not file by file: - { layer: logic, where: { path: \"src/jobs/**\" }, note: \"<why>\" }. The first one that matches wins, so check it does not catch other files.",
      "- Validate it with flowbrain profile check <file>, reindex with " + ds.map(function (d) { return "flowbrain brains apply " + nameOfBrain(d); }).join(" and ") + ", and check with flowbrain architecture --brain <brain> that undecidedLayer went down. Tell me also if a rule is now broken that was not before.");
    return out.join("\n") + "\n";
  }
  function wordsPrompt() {
    var out = ["Help me define the words of this project: what each thing of the business is called, what it means and how else the product, the code and the tables call it." + ASKING(), "", "## What FlowBrain (the code index of this project) sees", ""], ds = here().filter(function (d) { return d.vo && d.vo.features.length; });
    ds.forEach(function (d) {
      out.push("### Brain " + nameOfBrain(d), "", "Features, with the folders of their code and the tables they touch:", "");
      d.vo.features.forEach(function (f) { out.push("- " + f.name + ": code in " + f.folders.map(function (x) { return local(x, d.c); }).join(", ") + (f.tables.length ? "; tables " + f.tables.join(", ") : "")); });
      if (d.vo.sameName.length) { out.push("", "Domain types with the same name in different folders (the same thing twice, or two things that share a word):", ""); d.vo.sameName.forEach(function (t) { out.push("- " + t.name + ": " + t.files.map(function (f) { return local(f, d.c); }).join(", ")); }); }
      if ((d.co || []).length) { out.push("", "Already defined (do not repeat them; tell me if one is wrong):", ""); d.co.forEach(function (w) { out.push("- " + w.n + (w.p ? " (not confirmed)" : "") + ": " + w.m + (w.al ? " Also: " + w.al.join(", ") : "")); }); }
      out.push("");
    });
    out.push("## Step 1. Study it, without changing anything", "",
      "1. Find the words that matter: the things the business talks about, not the technical ones (service, handler, DTO). Read the screens' texts, the entities, the tables and the docs.",
      "2. Find where the same thing has several names (in another language, a synonym, an old name) and where one name means different things. Show me the evidence, with file and line.",
      "3. For each word, propose the name to use from now on, one sentence of what it means here and its other names. Say which mix-ups are the most expensive.",
      "", "## Step 2. Ask me", "", "Show me the list, the most confusing ones first, and ask only what the code cannot answer. Then wait. Renaming code is not part of this: if something is worth renaming, list it apart, with its size and risk, for me to decide later.",
      "", "## Step 3. Only after I answer", "",
      "- Write them in .flowbrain/<brain>/architecture.yaml, under concepts, in each brain where the word is used (" + ds.map(nameOfBrain).join(", ") + "). Keep what the file already has:", "",
      "  concepts:", "    - name: <the name to use>", "      means: \"<one sentence>\"", "      also: [<other names: in the code, the tables, the screens>]", "      status: proposed   # only if I did not confirm it", "",
      "- Leave out status in the ones I confirmed. The proposed ones wait for me in FlowBrain's Architecture screen.",
      "- Then run flowbrain compile and check it with flowbrain search \"<one of the other names>\": the answer has to bring the concept.");
    return out.join("\n") + "\n";
  }

  // ---------- The rules ----------
  // The files a rule speaks of, and the code it looks at in each one: its imports, in the boxes every screen uses (viewer-blocks).
  // OPEN: { key of the rule: { q: what is searched, n: how many are in view } }.
  var FSTEP = 40, OPEN = {}, BU = { blk: {}, ctx: {}, pk: { k: "", from: 0, to: 0, at: 0, note: "" }, pkMsg: null }, PD = window.requestBrain || null;
  var blocks = ED && window.codeBlocks ? window.codeBlocks.create({
    ui: function () { return BU; },
    id: function (o) { return "architecture|" + o.brain; },
    load: function (o) {
      return fetch("/api/specs/code?brain=" + encodeURIComponent(o.brain) + "&file=" + encodeURIComponent(o.file) + (o.line ? "&exact=1&line=" + o.line : ""), { headers: { "x-flowbrain-token": ED.token } })
        .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || L("the server responded ", "el servidor respondió ") + r.status); return j; }); });
    },
    live: function () { return function () { return true; }; },
    editable: function (o, c) { return c && c.d && c.d.editable || null; },
    about: function (d) { return d.editable && d.editable.branch ? '<span class="ch-soft">' + L("Your folder, branch ", "Tu carpeta, rama ") + "<code>" + esc(d.editable.branch) + "</code></span>" : ""; },
    noBranch: function () { return L("The folder of this code is on no branch, and the agent writes in the active one: switch to a branch to ask for it.", "La carpeta de este código no está en ninguna rama, y el agente escribe en la que esté activa: activá una para pedirlo."); },
    recheck: function (o, end) { end(null); }
  }) : null;
  // Why a rule exists, told apart from where it is written: "docs/rules.md, rule 5: «No one…»; and a note".
  function reason(w) {
    var m = /^([^\s:«]+\.\w+[^:«]*(?:«[^»]*»)?)\s*:\s*(.+)$/.exec(w || ""), text = m ? m[2] : w || "", q = /^«([^»]+)»[\s;.,]*(.*)$/.exec(text);
    var up = function (t) { return t.charAt(0).toUpperCase() + t.slice(1); };
    return { text: up(q ? q[1] : text), note: q ? up(q[2]) : "", from: m ? m[1].trim() : "" };
  }
  function ruleCard(d, r, ri) {
    var key = "r:" + d.c + ":" + ri, ok = d.v.filter(function (x) { return x.r === ri && x.y !== undefined; }).length, byLayer = !r.a && r.f.concat(r.t).every(function (k) { return LAYER_IN[k]; });
    var w = reason(r.w), lead = r.w && !byLayer, chips = function (xs) { return xs.map(function (x) { return LAYER_IN[x] ? "<span>" + layer(x) + "</span>" : "<code>" + esc(x) + "</code>"; }).join(""); };
    // What a rule by layers says is already its title.
    var sides = byLayer ? "" : '<dl class="ar-sides">' + (r.a ? "<dt>" + L("Apart from each other", "Separados entre sí") + "</dt><dd>" + chips([r.a]) + "</dd>" + (r.i ? "<dt>" + L("Allowed", "Se permite") + "</dt><dd><span>" + L("through their index", "a través de su index") + "</span></dd>" : "")
      : "<dt>" + L("These", "Estos") + "</dt><dd>" + chips(r.f) + "</dd><dt>" + L("do not import", "no importan") + "</dt><dd>" + chips(r.t) + "</dd>" + (r.i ? "<dt>" + L("except", "salvo") + "</dt><dd><span>" + L("through their index", "a través de su index") + "</span></dd>" : "")) + "</dl>";
    var state = !r.n ? '<span class="fd-state na">' + L("applies to no file: check its paths or layers", "no se aplica a ningún archivo: revisá sus rutas o capas") + "</span>"
      : r.v ? '<span class="fd-state ar-new">' + plural(r.v, L("break", "incumplimiento"), L("breaks", "incumplimientos")) + "</span>" : '<span class="fd-state ok">✓ ' + L("nobody breaks it", "nadie la rompe") + "</span>";
    var undo = ok && ED ? '<button type="button" class="button small" data-action="undo" data-k="a' + key.slice(1) + '"' + (busy ? " disabled" : "") + ">" + (ok > 1 ? L("Take back the " + num(ok) + " accepted", "Dejar de aceptar los " + num(ok)) : L("Take back the accepted one", "Dejar de aceptarlo")) + "</button>" : "";
    var files = r.n && r.fi ? '<button type="button" class="button small ar-toggle" data-action="files" data-k="' + key + '" aria-expanded="' + !!OPEN[key] + '">' + (OPEN[key] ? L("Hide the files", "Ocultar los archivos") : r.n === 1 ? L("See the file", "Ver el archivo") : L("See the " + num(r.n) + " files", "Ver los " + num(r.n) + " archivos")) + "</button>" : "";
    return '<li class="ar-rule' + (r.v ? " bad" : "") + '"><div class="ar-rule-top"><h3>' + esc(lead ? w.text : says(r)) + "</h3>" + brainEt(d) + state + "</div>" +
      (lead ? (w.note ? '<p class="ar-from">' + esc(w.note) + "</p>" : "") + (w.from ? '<p class="ar-from">' + L("From ", "Sale de ") + esc(w.from) + "</p>" : "") : r.w ? '<p class="ar-from">' + esc(r.w) + "</p>" : "") + sides +
      '<div class="ar-do">' + files + (r.v ? askButton(key, r.v > 1 ? num(r.v) : "") + acceptButton(key, r.v) + '<button type="button" class="button small" data-action="review" data-k="' + key + '" title="' + esc(L("Copies a request for your agent: is this rule still right, and how should it be written?", "Copia un pedido para tu agente: ¿esta regla sigue siendo correcta, y cómo habría que escribirla?")) + '">' + L("Review the rule", "Revisar la regla") + "</button>" : "") + undo +
      (ok ? "<small>" + plural(ok, L("accepted", "aceptado"), L("accepted", "aceptados")) + "</small>" : "") + "</div>" + noteOf(key) + noteOf("a" + key.slice(1)) + (OPEN[key] ? filesHtml(key) : "") + "</li>";
  }
  function filesHtml(key) {
    var r = ruleAt(key), many = r && r.r.n > 20;
    if (!r) return "";
    return '<div class="ar-files"><p class="im-what">' + (blocks ? L("Open one to see its code, with its imports marked: they are what the rule looks at.", "Tocá uno para ver su código, con los imports marcados: es lo que mira la regla.") : L("To see their code here, open this page with <code>flowbrain viewer --serve</code>.", "Para ver su código acá, abrí esta página con <code>flowbrain viewer --serve</code>.")) + "</p>" +
      (many ? '<input type="search" data-rule="' + key + '" value="' + esc(OPEN[key].q) + '" placeholder="' + esc(L("Search a file or folder…", "Buscar un archivo o carpeta…")) + '" aria-label="' + esc(L("Search among the files of this rule", "Buscar entre los archivos de esta regla")) + '">' : "") + '<div id="ar-f-' + key.replace(/:/g, "-") + '">' + filesList(key) + "</div></div>";
  }
  function ruleAt(key) { var p = key.split(":"), d = dataOf(p[1]); return d && d.rules[p[2]] ? { d: d, r: d.rules[p[2]], i: Number(p[2]) } : null; }
  function filesList(key) {
    var at = ruleAt(key), d = at.d, o = OPEN[key], q = o.q.trim().toLowerCase(), broke = {};
    d.v.forEach(function (x) { if (x.r === at.i && x.y === undefined) (broke[x.e[0]] = broke[x.e[0]] || []).push(x.e); });
    var xs = at.r.fi.map(function (i) { return d.fs[i]; }).filter(function (f) { return !q || repoPath(f[0]).toLowerCase().indexOf(q) >= 0; });
    // The ones that break it go first; the rest, by folder.
    xs = xs.filter(function (f) { return broke[f[0]]; }).concat(xs.filter(function (f) { return !broke[f[0]]; }));
    if (!xs.length) return '<p class="im-what">' + L("No file of this rule is called like that.", "Ningún archivo de esta regla se llama así.") + "</p>";
    var last = null, shown = xs.slice(0, o.n), out = "";
    shown.forEach(function (f) {
      var path = repoPath(f[0]), cut = path.lastIndexOf("/") + 1, bad = broke[f[0]], folder = bad ? "!" : (d.repos > 1 ? esc(local(f[0], d.c).split(":")[0]) + ": " : "") + esc(path.slice(0, cut) || "/");
      if (folder !== last) { out += (last === null ? "" : "</ul>") + "<h4>" + (bad ? L("They break it", "La rompen") : folder) + "</h4><ul>"; last = folder; }
      var name = "<code>" + esc(bad ? path : path.slice(cut)) + "</code>", box = "";
      if (blocks) {
        var line = bad && bad[0][1] || f[1], b = { k: "ar|" + key + "|" + f[0], path: path, file: local(f[0], d.c), ref: local(f[0], d.c), brain: nameOfBrain(d), line: line || null, mark: bad && bad[0][1] || null, from: line ? 1 : null, to: line ? Math.max(f[1], line) : null, rule: at.r.s, name: true, label: name, wide: !!line && !bad };
        name = blocks.button(b); box = blocks.box(b);
      }
      out += "<li>" + name + (bad ? " <small>→ " + bad.map(function (e) { return esc(repoPath(e[2])); }).join(", ") + "</small>" : f[1] ? "" : " <small>" + L("imports nothing of the project", "no importa nada del proyecto") + "</small>") + box + "</li>";
    });
    out += "</ul>";
    return out + (xs.length > shown.length ? '<p class="fd-more"><button type="button" class="button small" data-action="more-files" data-k="' + key + '">' + L("Show " + Math.min(FSTEP, xs.length - shown.length) + " more", "Mostrar " + Math.min(FSTEP, xs.length - shown.length) + " más") + "</button> <small>" + num(shown.length) + L(" of ", " de ") + num(xs.length) + "</small></p>" : "");
  }
  function paintFiles(key) { var e = elem("ar-f-" + key.replace(/:/g, "-")); if (e) e.innerHTML = filesList(key); }
  function rules() {
    var ds = here(), any = ds.filter(function (d) { return d.rules.length || d.ban || d.ok; }), bad = [];
    ds.forEach(function (d) { d.bad.forEach(function (m) { bad.push((BRAINS.length > 1 && BRAINS[d.c] ? BRAINS[d.c].name + "/" : "") + m); }); });
    var out = '<section class="im-card" id="ar-rules" tabindex="-1"><h2>' + L("The project's rules", "Las reglas del proyecto") + "</h2>";
    if (bad.length) out += '<p class="fd-msg error">' + L("Not applied because they could not be read: ", "Sin aplicar porque no se pudieron leer: ") + bad.map(esc).join("; ") + "</p>";
    if (any.length) {
      var all = [];
      any.forEach(function (d) { d.rules.forEach(function (r, ri) { all.push({ d: d, r: r, ri: ri, o: r.v ? 0 : r.n ? 2 : 1 }); }); });
      all.sort(function (a, b) { return a.o - b.o; });
      out += '<ul class="ar-rules">' + all.map(function (x) { return ruleCard(x.d, x.r, x.ri); }).join("") + any.map(function (d) {
        var plainCard = function (title, what, code, repo) { return '<li class="ar-rule"><div class="ar-rule-top"><h3>' + title + "</h3>" + brainEt(d) + "</div>" + (what ? '<p class="ar-from">' + what + "</p>" : "") + '<p class="ar-from"><code>cycles: ' + code + "</code>" + (repo ? " " + esc(repo) : "") + "</p></li>"; };
        return (d.ban ? plainCard(L("No import cycles", "Sin ciclos de imports"), "", "forbid", "") : "") + (d.ok || []).map(function (x) {
          return plainCard(x.o === "allow" ? L("import cycles are accepted", "se aceptan los ciclos de imports") : L("cycles closed by an index are accepted; any other is still pending", "se aceptan los ciclos que cierra un index; cualquier otro sigue pendiente"), "", x.o, x.r === "*" ? "" : x.r);
        }).join("");
      }).join("") + "</ul>";
    }
    return out + (any.length ? '<details class="tf"><summary>' + L("How to write them", "Cómo se escriben") + "</summary>" : "<p>" + L("None yet, so nothing here is right or wrong: only the imports are counted.", "Todavía no hay, así que nada de esto está bien ni mal: solo se cuentan los imports.") + "</p>") +
      "<p>" + L("In <code>architecture.yaml</code>, in the brain's folder. A side is a layer (interface, entry, logic, domain, data) or a path. They apply without reindexing: run <code>flowbrain compile</code> to see them here. <code>flowbrain architecture --check</code> fails if someone breaks one, for CI.", "En <code>architecture.yaml</code>, en la carpeta del cerebro. Cada lado es una capa (interface, entry, logic, domain, data) o una ruta. Se aplican sin reindexar: corré <code>flowbrain compile</code> para verlas acá. <code>flowbrain architecture --check</code> falla si alguien rompe una, para CI.") + "</p>" +
      '<pre class="ar-yaml">version: 1\ncycles: forbid   # ' + L("or allow-index, or allow", "o allow-index, o allow") + '\nrules:\n  - from: domain\n    not: [data, interface]\n    why: ' + L("the domain does not know where data is kept", "el dominio no sabe dónde se guardan los datos") + "\n  - apart: src/features/{name}/**\n    index: true   # " + L("allowed through its index", "permitido por su index") + "\n    except: [src/features/shared/**]\naccepted:   # " + L("stays as it is, with the reason", "se deja así, con el motivo") + '\n  - imports: ["repo-x:src/a.ts -&gt; repo-x:src/b.ts"]\n    rule: domain must not depend on data, interface\n    why: ' + L("it goes away with the new billing", "se va con la facturación nueva") + "</pre>" + (any.length ? "</details>" : "") + "</section>";
  }

  // ---------- What could not be seen ----------
  function limits() {
    var ds = here(), out = [], none = 0, langs = {};
    ds.forEach(function (d) { none += (d.un || []).length; Object.keys(d.blind).forEach(function (e) { langs[e] = (langs[e] || 0) + d.blind[e]; }); });
    if (none) out.push(plural(none, L("file has", "archivo tiene"), L("files have", "archivos tienen")) + L(" a layer nobody decided: rules by layer do not see them.", " una capa que nadie decidió: las reglas por capa no los ven."));
    if (Object.keys(langs).length) out.push(L("Their imports are not read, so nothing is known of ", "No se leen sus imports, así que no se sabe nada de ") + Object.keys(langs).map(function (e) { return num(langs[e]) + " ." + esc(e); }).join(", ") + ".");
    if (ds.some(function (d) { return d.same; })) out.push(L("In Java, Kotlin and PHP, a class of the same package is used without importing it: that dependency is not seen.", "En Java, Kotlin y PHP, una clase del mismo paquete se usa sin importarla: esa dependencia no se ve."));
    if (ds.some(function (d) { return d.old; })) out.push(L("A repo was indexed by an older FlowBrain: its cycles of types, or closed by an index, count as any other. Reindex it.", "Un repo se indexó con un FlowBrain anterior: sus ciclos de tipos, o cerrados por un index, cuentan como cualquier otro. Reindexalo."));
    return out.length ? '<p class="fd-note">' + out.join(" ") + "</p>" : "";
  }

  function list() {
    var xs = fl.filter().sort(function (a, b) { return (fresh(b) ? 1 : 0) - (fresh(a) ? 1 : 0) || KINDS.indexOf(a.k) - KINDS.indexOf(b.k); });
    if (!xs.length) return ITEMS.length ? fl.empty(ITEMS) : '<p class="notice">' + L("No cycles, no broken rules and no file used by many.", "Sin ciclos, sin reglas rotas y sin archivos usados por muchos.") + "</p>";
    // Searching, or choosing them, shows them; otherwise they are one line at the end.
    var calm = S.group === "" && !S.q ? xs.filter(ofKind("central")) : [];
    var see = calm.length ? xs.filter(function (x) { return x.k !== "central"; }) : xs, shown = see.slice(0, S.howMany), left = see.length - shown.length;
    return fl.result(xs) + help(S.group) + (shown.length ? '<ul class="list ar-list">' + shown.map(row).join("") + "</ul>" : "") +
      (left > 0 ? '<p class="fd-more"><button type="button" class="button" data-action="more">' + L("Show " + Math.min(STEP, left) + " more", "Mostrar " + Math.min(STEP, left) + " más") + "</button> <small>" + num(shown.length) + L(" of ", " de ") + num(see.length) + "</small></p>" : "") +
      (calm.length ? '<div class="im-card ar-calm"><div><b>' + plural(calm.length, L("very used file", "archivo muy usado"), L("very used files", "archivos muy usados")) + '</b><p class="im-what">' + L("They are not a problem: a change there reaches a lot of code, so take care.", "No son un problema: un cambio ahí llega a mucho código, así que conviene tener cuidado.") + '</p></div><button type="button" class="button small" data-action="central">' + L("See them", "Verlos") + "</button></div>" : "");
  }
  function paintList() { var e = elem("ar-list"); if (e) e.innerHTML = list(); }
  // ---------- The tabs: each link of the screen opens in the one that answers it ----------
  var TAB = "summary";
  function tabOf(to) { return KINDS.indexOf(to) >= 0 || to === "findings" ? "findings" : to === "dictionary" || to === "words" ? "dictionary" : to === "rules" || to === "define" || to === "layers" ? "rules" : "summary"; }
  function tabs() {
    var nr = here().reduce(function (n, d) { return n + d.rules.length; }, 0), nf = LOOKED.reduce(function (n, k) { return n + ITEMS.filter(pending(k)).filter(function (x) { return S.brain === "" || String(x.c) === String(S.brain); }).length; }, 0);
    return '<nav class="tabs" aria-label="' + esc(L("Architecture sections", "Secciones de Arquitectura")) + '">' + [["summary", L("Summary", "Resumen"), 0], ["dictionary", L("Dictionary", "Diccionario"), defined()], ["rules", L("Rules", "Reglas"), nr], ["findings", L("Findings", "Hallazgos"), nf]].map(function (t) {
      return '<a class="tab' + (TAB === t[0] ? ' on" aria-current="page' : "") + '" href="#/architecture' + (t[0] === "summary" ? "" : "/" + t[0]) + '">' + t[1] + (t[2] ? " <b>" + num(t[2]) + "</b>" : "") + "</a>";
    }).join("") + "</nav>";
  }
  function summary() { var b = baseline(), s = start(); return '<div class="ar-home">' + (WORSE ? b + s : s + b) + "</div>" + matrix(); }
  function rulesTab() {
    // What is broken goes first; then what waits for an answer.
    var broken = here().some(function (d) { return d.rules.some(function (r) { return r.v; }); });
    return proposed() && !broken ? define() + rules() : rules() + define();
  }
  function paint() {
    var head = '<div class="sp-title"><h1>' + L("Architecture", "Arquitectura") + '</h1></div><p class="subtitle">' + L("Which part of the code depends on which, read from its imports, without AI and without the tests. It describes the code: what is right or wrong is said by the project's rules.", "Qué parte del código depende de cuál, según sus imports, sin IA y sin contar los tests. Describe el código: qué está bien o mal lo dicen las reglas del proyecto.") + "</p>";
    if (!DATA) {
      root.innerHTML = head + '<p class="notice">' + L("There is no code index, so there are no imports to read. Run <code>flowbrain index</code> on each repo and then <code>flowbrain compile</code> (or <code>flowbrain brains apply</code>).", "No hay índice de código, así que no hay imports para leer. Corré <code>flowbrain index</code> en cada repo y después <code>flowbrain compile</code> (o <code>flowbrain brains apply</code>).") + "</p>";
      return;
    }
    // The filter takes the followed brain when it paints: it goes first, the rest reads it.
    var filter = fl.html();
    root.innerHTML = head + '<div id="ar-changed"></div>' + (ED ? "" : '<p class="notice">' + L("This page is read-only: you can copy the requests. To accept something with its reason, open it with <code>flowbrain viewer --serve</code>.", "Esta página es de solo lectura: podés copiar los pedidos. Para aceptar algo con su motivo, abrila con <code>flowbrain viewer --serve</code>.") + "</p>") + tabs() + newsHtml() +
      (TAB === "dictionary" ? dictionary() : TAB === "rules" ? rulesTab() : TAB === "findings" ? limits() + '<div class="ar-found">' + filter + '<div id="ar-list" tabindex="-1">' + list() + "</div></div>" : summary());
  }
  if (blocks) { blocks.listen(root); if (PD && PD.root) PD.root(root); }
  root.addEventListener("click", function (ev) {
    if (blocks) blocks.clicked(ev);
    if (fl && fl.handle(ev, "click")) return;
    var c = blocks && ev.target.closest ? ev.target.closest("[data-a]") : null;
    if (c) { blocks.act(c.getAttribute("data-a"), c.getAttribute("data-k") || "", c); return; }
    var b = ev.target.closest ? ev.target.closest("[data-action]") : null;
    if (!b) return;
    var action = b.getAttribute("data-action");
    if (action === "more") { S.howMany += STEP; paintList(); }
    var key = b.getAttribute("data-k");
    if (action === "ask" || action === "review") copy(key, action === "review");
    if (action === "accept") { FORM = { k: key, text: "" }; ASK = null; MSG = null; paint(); var w = elem("ar-why"); if (w && w.focus) w.focus(); }
    if (action === "accept-cancel") { FORM = null; paint(); }
    if (action === "accept-save") save(key, FORM ? FORM.text : "");
    if (action === "undo") save(key, null);
    if (action === "baseline") takeBaseline(key);
    if (action === "rule-yes") { FORM = { k: key, text: L("Decided in FlowBrain: the code already works like this", "Decidido en FlowBrain: el código ya funciona así"), rule: true }; ASK = null; MSG = null; paint(); openHabit(key); var f = elem("ar-why"); if (f && f.focus) f.focus(); }
    if (action === "rule-save") defineIt(key, "yes", FORM ? FORM.text : "");
    if (action === "rule-no" || action === "rule-undo") defineIt(key, action === "rule-no" ? "no" : "undo");
    if (action === "word-yes" || action === "word-no") { OUT = ""; defineIt(key, action === "word-yes" ? "yes" : "no"); }
    if (action === "word-out" || action === "word-keep") { OUT = action === "word-out" ? key : ""; paintWords(); }
    if (action === "files") {
      if (OPEN[key]) delete OPEN[key]; else OPEN[key] = { q: "", n: FSTEP };
      // Only its card: the page stays where it is, and the focus on its button.
      var li = b.closest ? b.closest(".ar-rule") : null, on = ruleAt(key);
      if (!li || !li.parentNode || !on) paint();
      else { var up = li.parentNode, at = [].indexOf.call(up.children, li); li.outerHTML = ruleCard(on.d, on.r, on.i); var again = up.children[at].querySelector('[data-action="files"]'); if (again) again.focus({ preventScroll: true }); }
    }
    if (action === "more-files" && OPEN[key]) { OPEN[key].n += FSTEP; paintFiles(key); }
    if (action === "central") fl.put({ group: "central" });
    if (action === "layers" || action === "words") copyText(key, action === "layers" ? layersPrompt() : wordsPrompt());
    if (action === "reload") { fl.save(); location.reload(); }
    if (action === "go") {
      // It has its link: going back returns to where the person was. Without an address (or already on it), it opens the same way.
      var k = b.getAttribute("data-kind"), to = "#/architecture/" + k, at = window.location;
      AT = "";
      if (at && at.hash !== to) at.hash = to; else window.architectureBrain.show(k);
    }
  });
  root.addEventListener("input", function (ev) {
    if (blocks && blocks.typed(ev.target)) return;
    var of = ev.target && ev.target.getAttribute ? ev.target.getAttribute("data-rule") : null;
    if (of && OPEN[of]) { OPEN[of].q = ev.target.value; OPEN[of].n = FSTEP; paintFiles(of); return; }
    if (FORM && ev.target && ev.target.id === "ar-why") { FORM.text = ev.target.value; return; } if (ev.target && ev.target.id === "ar-word-q") { ASKED = ev.target.value; OUT = ""; paintWords(); return; } if (fl) fl.handle(ev, "input"); });
  root.addEventListener("change", function (ev) { if (fl) fl.handle(ev, "change"); });

  compare();
  // Coming back to the same section from another screen opens it there again; painting it again (the language) does not.
  if (window.addEventListener) window.addEventListener("hashchange", function () { if (!/^#\/architecture/.test(window.location.hash)) AT = ""; });
  window.architectureBrain = {
    // The tab a link opens, for whoever has to name it (the way back).
    tab: tabOf,
    // The browser goes back to where the page was; what changed is said at the top, once.
    // to: a tab, a kind, "define" or "baseline": the page opens there. true if it scrolled by itself.
    show: function (to) {
      TAB = tabOf(to);
      // Whatever else was filtered would hide what the link counts; the brain stays.
      if (KINDS.indexOf(to) >= 0 && to !== AT && fl) fl.put({ group: to, q: "", layer: "", what: "" });
      paint();
      if (to && to !== AT) { AT = to; var e = to === "define" || to === "baseline" ? elem("ar-" + to) : KINDS.indexOf(to) >= 0 ? elem("ar-list") : null; if (e && e.scrollIntoView) { e.scrollIntoView({ block: "start" }); return true; } }
      AT = to || "";
      if (NEWS && !NEWS.seen) { NEWS.seen = true; setTimeout(function () { if (window.scrollTo) window.scrollTo(0, 0); }, 200); }
      return false;
    },
    // For the path to a stable project: how many of a kind are pending, and the files that solving them would move.
    kinds: function (inBrain) {
      var n = { define: 0, layers: 0, words: 0, worse: ITEMS.filter(function (x) { return fresh(x) && inBrain(x.c); }).length }, files = {}, open = 0;
      LOOKED.forEach(function (k) { n[k] = ITEMS.filter(function (x) { return x.k === k && !x.ok && inBrain(x.c); }).length; });
      ITEMS.forEach(function (x) { if (x.ok || !inBrain(x.c)) return; if (x.k === "rule") { files[local(x.e[0], x.c)] = 1; files[local(x.e[2], x.c)] = 1; } if (x.k === "cycle") x.cut.forEach(function (e) { files[local(e[0], x.c)] = 1; files[local(e[2], x.c)] = 1; }); });
      (DATA || []).forEach(function (d) { if (!inBrain(d.c)) return; if (!d.bl) open++; n.define += (d.pr || []).length; n.layers += (d.un || []).length; n.words += (d.co || []).filter(function (w) { return w.p; }).length; });
      return { n: n, moves: files, open: open };
    },
    // For the menu: what breaks a rule and the circles nobody accepted, of the brain that is followed.
    pending: function (inBrain) { return ITEMS.filter(function (x) { return (x.k === "rule" || x.k === "cycle" || x.k === "index") && !x.ok && inBrain(x.c); }).length; }
  };
})();
`;
