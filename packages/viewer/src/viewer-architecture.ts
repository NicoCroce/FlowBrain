/**
 * "Architecture" (`#/architecture`, dec. 398): how the code holds together. Who breaks the rules the project declares, the files
 * that import each other in a circle, the dependencies against the project's own habit and the files most of the code leans on,
 * with the shared filter (viewer-filters); and which layer depends on which. It only shows: the rules are written by hand in
 * `architecture.yaml`, and the screen says how. It opens with what can be acted on, and every kind of finding says what it is
 * and what to do with it (dec. 400).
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
  var ITEMS = [];
  (DATA || []).forEach(function (d) {
    d.v.forEach(function (x) { ITEMS.push({ k: "rule", c: d.c, e: x.e, l: x.l, t: x.t, th: x.th, r: d.rules[x.r] }); });
    d.cy.forEach(function (x) { ITEMS.push({ k: x.k, c: d.c, f: x.f, ex: x.ex, cut: x.cut, th: x.th, l: x.l, ban: x.ban, ok: x.ok, nk: x.nk }); });
    d.sg.forEach(function (x) { ITEMS.push({ k: "habit", c: d.c, from: x.f, not: x.n, a: x.a, ty: x.ty || 0, o: x.o, ev: x.ev, l: [x.f] }); });
    d.ce.forEach(function (x) { ITEMS.push({ k: "central", c: d.c, to: x.f, l: [x.l], u: x.u, r: x.r, p: x.p, i: x.i }); });
  });
  var ofKind = function (k) { return function (x) { return x.k === k; }; };
  var count = function (k) { return ITEMS.filter(ofKind(k)).length; };
  // A cycle the project accepts in its architecture.yaml is still listed, but it is not pending.
  var pending = function (k) { return function (x) { return x.k === k && !x.ok; }; };
  var waiting = function (k) { return ITEMS.filter(pending(k)).length; };
  var textOf = function (x) {
    return [x.to || "", (x.e || []).join(" "), (x.f || []).join(" "), x.k === "rule" ? says(x.r) + " " + (x.r.w || "") : "", (x.ev || []).map(function (e) { return e.join(" "); }).join(" ")].join(" ");
  };
  // A rule in words; its layers go with the name the screen gives them.
  function says(r) {
    var side = function (xs) { return xs.map(function (x) { return LAYER_IN[x] ? layer(x) : x; }).join(", "); };
    return (r.a ? r.a + L(": apart from each other", ": separados entre sí") : side(r.f) + L(" must not depend on ", " no debe depender de ") + side(r.t)) + (r.i ? L(", except through their index", ", salvo a través de su index") : "");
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
      return [[rules ? count("rule") : "—", rules ? L("breaks of the project's rules", "incumplimientos de las reglas del proyecto") : L("no rules declared yet", "todavía sin reglas declaradas"), count("rule") ? "var(--bad)" : rules ? "var(--good)" : "", rules ? "rule" : null],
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
      rule: [L("An import the project's own rules do not allow.", "Un import que las reglas del proyecto no permiten."), L("Remove that import. If it is right, add its path to <code>except</code> in the rule.", "Quitá ese import. Si está bien, agregá su ruta al <code>except</code> de la regla.")],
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
      return '<li class="ar-row">' + state(x.k) + brainEt(x) + "<div>" + file(x.e[0], x.e[1]) + " → " + file(x.e[2]) + "</div><small>" + esc(says(x.r)) + (x.r.w ? ": " + esc(x.r.w) : "") + (x.t ? " · " + L("it only brings types", "solo trae tipos") : "") + (x.th ? " · " + L("through ", "a través de ") + esc(repoPath(x.th)) : "") + "</small></li>";
    }
    if (x.k === "habit") {
      return '<li class="ar-row">' + state(x.k) + brainEt(x) + "<div>" + L("<b>" + layer(x.from) + "</b> imports <b>" + layer(x.not) + "</b> " + plural(x.a, "time", "times") + "; the usual is the other way round (" + num(x.o) + ").", "<b>" + layer(x.from) + "</b> importa a <b>" + layer(x.not) + "</b> " + plural(x.a, "vez", "veces") + "; lo habitual es al revés (" + num(x.o) + ").") +
        (x.ty === x.a ? " " + L("They only bring types: nothing changes when it runs.", "Solo traen tipos: nada cambia al ejecutar.") : x.ty ? " " + L(num(x.ty) + " only bring types.", num(x.ty) + (x.ty === 1 ? " solo trae tipos." : " solo traen tipos.")) : "") + "</div>" +
        '<details class="tf"><summary>' + L("See ", "Ver ") + plural(x.a, L("import", "el import"), L("imports", "imports")).replace(/^1 el /, "el ") + "</summary>" + chain(x.ev) + "</details>" +
        '<details class="tf"><summary>' + L("If it should never happen, make it a rule", "Si no tiene que pasar, hacelo regla") + "</summary><p>" + L("Add to <code>architecture.yaml</code>, under <code>rules</code>:", "Agregá en <code>architecture.yaml</code>, dentro de <code>rules</code>:") + '</p><pre class="ar-yaml">' + esc(yaml(x.from, x.not)) + "</pre></details></li>";
    }
    var why = x.k === "types" ? L("Only types go around: nothing breaks when it runs.", "Solo circulan tipos: nada se rompe al ejecutar.")
      : x.k === "index" ? L("The code does not depend in a circle: it is closed by " + x.th.map(function (f) { return "<code>" + esc(repoPath(f)) + "</code>"; }).join(", ") + ". Importing the file itself, instead of the index, undoes it.", "El código no depende en círculo: lo cierra " + x.th.map(function (f) { return "<code>" + esc(repoPath(f)) + "</code>"; }).join(", ") + ". Se deshace importando el archivo mismo en lugar del index.")
      : x.nk ? L("It may be of types only, and harmless: this index does not say. Reindex the repo to know.", "Puede ser solo de tipos, y no afectar: este índice no lo dice. Reindexá el repo para saberlo.")
      : L("These files need each other to load: changing one can break the others, and none can be taken apart.", "Estos archivos se necesitan entre sí para cargarse: cambiar uno puede romper los otros, y ninguno se puede separar.");
    return '<li class="ar-row">' + state(x.k) + (x.ban ? ' <span class="fd-state na">' + L("the project forbids it", "el proyecto lo prohíbe") + "</span>" : x.ok ? ' <span class="fd-state na">' + L("the project accepts it", "el proyecto lo acepta") + "</span>" : "") + brainEt(x) + "<div><b>" + plural(x.f.length, L("file", "archivo"), L("files", "archivos")) + "</b>. " + why + "</div>" +
      "<p>" + (x.f.length > x.ex.length ? L("A short circle inside it:", "Un círculo corto adentro:") : L("The circle:", "El círculo:")) + "</p>" + chain(x.ex) +
      '<details class="tf"><summary>' + L("One way to break it: ", "Una forma de cortarlo: ") + plural(x.cut.length, L("import", "import"), L("imports", "imports")) + "</summary>" + chain(x.cut) + "</details>" +
      (x.f.length > x.ex.length ? '<details class="tf"><summary>' + L("The " + num(x.f.length) + " files", "Los " + num(x.f.length) + " archivos") + '</summary><ul class="list">' + x.f.map(function (f) { return "<li>" + file(f) + "</li>"; }).join("") + "</ul></details>" : "") + "</li>";
  }

  // ---------- Which layer depends on which ----------
  var here = function () { return (DATA || []).filter(function (d) { return S.brain === "" || String(d.c) === String(S.brain); }); };
  function matrix() {
    var n = {}, used = {}, broken = {}, rare = {}, max = 0, ds = here();
    ds.forEach(function (d) {
      d.l.forEach(function (x) { var k = x[0] + " " + x[1]; n[k] = (n[k] || 0) + x[2]; used[x[0]] = used[x[1]] = 1; if (x[0] !== x[1]) max = Math.max(max, n[k]); });
      d.v.forEach(function (x) { broken[x.l.join(" ")] = (broken[x.l.join(" ")] || 0) + 1; });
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
    var step = function (k, color, title, text, action) {
      return '<li><span class="ar-dot" style="background:' + color + '"></span><div><b>' + title + "</b><small>" + text + '</small></div><button type="button" class="button" data-action="go" data-kind="' + k + '">' + action + "</button></li>";
    };
    var see = L("See", "Ver"), out = [], n;
    if ((n = many("rule"))) out.push(step("rule", COLOR.rule, plural(n, L("import breaks a rule", "import rompe una regla"), L("imports break a rule", "imports rompen una regla")), L("Fix them first: the project decided it must not happen.", "Es lo primero: el proyecto decidió que no tiene que pasar."), see));
    if ((n = many("cycle"))) out.push(step("cycle", COLOR.cycle, plural(n, L("import cycle", "ciclo de imports"), L("import cycles", "ciclos de imports")), L("Files that need each other to load. Each one says which import to cut.", "Archivos que se necesitan entre sí para cargarse. Cada uno dice qué import cortar."), see));
    if ((n = many("index"))) out.push(step("index", COLOR.index, plural(n, L("cycle closed by an index", "ciclo que cierra un index"), L("cycles closed by an index", "ciclos que cierra un index")), L("Undone by importing the file itself. If the project prefers its indexes, accept them with <code>cycles: allow-index</code>.", "Se deshace importando el archivo mismo. Si el proyecto prefiere sus index, aceptalos con <code>cycles: allow-index</code>."), see));
    if ((n = many("habit"))) out.push(step("habit", COLOR.habit, plural(n, L("dependency against the usual direction", "dependencia al revés de lo habitual"), L("dependencies against the usual direction", "dependencias al revés de lo habitual")), L("A clue, not a mistake: look whether it is on purpose.", "Es una pista, no un error: mirá si es a propósito."), see));
    if (none) out.push(step("rules", "var(--primary)", L("No rules yet", "Todavía no hay reglas"), L("Without rules this screen only informs. With one, FlowBrain says who breaks it, and CI can stop it.", "Sin reglas, esta pantalla solo informa. Con una, FlowBrain dice quién la rompe y CI puede frenarlo."), L("How to write one", "Cómo escribir una")));
    var rest = [], t = many("types"), c = many("central"), ok = mine.filter(function (x) { return x.ok; }).length;
    if (ok) rest.push(plural(ok, L("cycle accepted", "ciclo aceptado"), L("cycles accepted", "ciclos aceptados")) + L(" by the project.", " por el proyecto."));
    if (t) rest.push(L("Nothing to do with ", "No hay que hacer nada con ") + plural(t, L("cycle of types only", "ciclo solo de tipos"), L("cycles of types only", "ciclos solo de tipos")) + ".");
    if (c) rest.push(L("Take care when changing ", "Tené cuidado al cambiar ") + plural(c, L("very used file", "archivo muy usado"), L("very used files", "archivos muy usados")) + ".");
    return '<section class="im-card ar-start"><h2>' + L("Where to start", "Por dónde empezar") + "</h2>" + (out.length ? "<ul>" + out.join("") + "</ul>" : '<p class="subtitle">' + L("Nothing to solve: no broken rules, no pending cycles and nothing against the usual direction.", "Nada para resolver: sin reglas rotas, sin ciclos pendientes y sin nada al revés de lo habitual.") + "</p>") +
      (rest.length ? '<p class="fd-note">' + rest.join(" ") + "</p>" : "") + "</section>";
  }

  // ---------- The rules ----------
  function rules() {
    var ds = here(), any = ds.filter(function (d) { return d.rules.length || d.ban || d.ok; }), bad = [];
    ds.forEach(function (d) { d.bad.forEach(function (m) { bad.push((BRAINS.length > 1 && BRAINS[d.c] ? BRAINS[d.c].name + "/" : "") + m); }); });
    var out = '<section class="im-card" id="ar-rules" tabindex="-1"><h2>' + L("The project's rules", "Las reglas del proyecto") + "</h2>";
    if (bad.length) out += '<p class="fd-msg error">' + L("Not applied because they could not be read: ", "Sin aplicar porque no se pudieron leer: ") + bad.map(esc).join("; ") + "</p>";
    if (any.length) {
      out += '<ul class="list">' + any.map(function (d) {
        return d.rules.map(function (r) {
          return "<li><b>" + esc(says(r)) + "</b>" + brainEt(d) + (r.w ? "<div><small>" + esc(r.w) + "</small></div>" : "") + "<div>" +
            (!r.n ? '<span class="fd-state na">' + L("applies to no file: check its paths or layers", "no se aplica a ningún archivo: revisá sus rutas o capas") + "</span>"
              : r.v ? '<span style="color:var(--bad)">' + plural(r.v, L("break", "incumplimiento"), L("breaks", "incumplimientos")) + "</span>" : '<span style="color:var(--good)">' + L("nobody breaks it", "nadie la rompe") + "</span>") + " <small>" + L("over ", "sobre ") + plural(r.n, L("file", "archivo"), L("files", "archivos")) + "</small></div></li>";
        }).join("") + (d.ban ? "<li><code>cycles: forbid</code>" + brainEt(d) + "</li>" : "") +
          (d.ok || []).map(function (x) { return "<li><code>cycles: " + x.o + "</code>" + brainEt(d) + (x.r === "*" ? "" : " <small>" + esc(x.r) + "</small>") + "<div><small>" + (x.o === "allow" ? L("import cycles are accepted", "se aceptan los ciclos de imports") : L("cycles closed by an index are accepted; any other is still pending", "se aceptan los ciclos que cierra un index; cualquier otro sigue pendiente")) + "</small></div></li>"; }).join("");
      }).join("") + "</ul>";
    }
    return out + (any.length ? '<details class="tf"><summary>' + L("How to write them", "Cómo se escriben") + "</summary>" : "<p>" + L("None yet, so nothing here is right or wrong: only the imports are counted.", "Todavía no hay, así que nada de esto está bien ni mal: solo se cuentan los imports.") + "</p>") +
      "<p>" + L("In <code>architecture.yaml</code>, in the brain's folder. A side is a layer (interface, entry, logic, domain, data) or a path. They apply without reindexing: run <code>flowbrain compile</code> to see them here. <code>flowbrain architecture --check</code> fails if someone breaks one, for CI.", "En <code>architecture.yaml</code>, en la carpeta del cerebro. Cada lado es una capa (interface, entry, logic, domain, data) o una ruta. Se aplican sin reindexar: corré <code>flowbrain compile</code> para verlas acá. <code>flowbrain architecture --check</code> falla si alguien rompe una, para CI.") + "</p>" +
      '<pre class="ar-yaml">version: 1\ncycles: forbid   # ' + L("or allow-index, or allow", "o allow-index, o allow") + '\nrules:\n  - from: domain\n    not: [data, interface]\n    why: ' + L("the domain does not know where data is kept", "el dominio no sabe dónde se guardan los datos") + "\n  - apart: src/features/{name}/**\n    index: true   # " + L("allowed through its index", "permitido por su index") + "\n    except: [src/features/shared/**]</pre>" + (any.length ? "</details>" : "") + "</section>";
  }

  // ---------- What could not be seen ----------
  function limits() {
    var ds = here(), out = [], none = 0, langs = {};
    ds.forEach(function (d) { none += d.none; Object.keys(d.blind).forEach(function (e) { langs[e] = (langs[e] || 0) + d.blind[e]; }); });
    if (none) out.push(plural(none, L("file has", "archivo no tiene"), L("files have", "archivos no tienen")) + L(" no layer: rules by layer do not see them.", " capa: las reglas por capa no los ven."));
    if (Object.keys(langs).length) out.push(L("Their imports are not read, so nothing is known of ", "No se leen sus imports, así que no se sabe nada de ") + Object.keys(langs).map(function (e) { return num(langs[e]) + " ." + esc(e); }).join(", ") + ".");
    if (ds.some(function (d) { return d.same; })) out.push(L("In Java, Kotlin and PHP, a class of the same package is used without importing it: that dependency is not seen.", "En Java, Kotlin y PHP, una clase del mismo paquete se usa sin importarla: esa dependencia no se ve."));
    if (ds.some(function (d) { return d.old; })) out.push(L("A repo was indexed by an older FlowBrain: its cycles of types, or closed by an index, count as any other. Reindex it.", "Un repo se indexó con un FlowBrain anterior: sus ciclos de tipos, o cerrados por un index, cuentan como cualquier otro. Reindexalo."));
    return out.length ? '<p class="fd-note">' + out.join(" ") + "</p>" : "";
  }

  function list() {
    var xs = fl.filter().sort(function (a, b) { return KINDS.indexOf(a.k) - KINDS.indexOf(b.k); });
    if (!xs.length) return ITEMS.length ? fl.empty(ITEMS) : '<p class="notice">' + L("No cycles, no broken rules and no file used by many.", "Sin ciclos, sin reglas rotas y sin archivos usados por muchos.") + "</p>";
    var shown = xs.slice(0, S.howMany), left = xs.length - shown.length;
    return fl.result(xs) + help(S.group) + '<ul class="list ar-list">' + shown.map(row).join("") + "</ul>" +
      (left > 0 ? '<p class="fd-more"><button type="button" class="button" data-action="more">' + L("Show " + Math.min(STEP, left) + " more", "Mostrar " + Math.min(STEP, left) + " más") + "</button> <small>" + num(shown.length) + L(" of ", " de ") + num(xs.length) + "</small></p>" : "");
  }
  function paintList() { var e = elem("ar-list"); if (e) e.innerHTML = list(); }
  function paint() {
    var head = '<div class="sp-title"><h1>' + L("Architecture", "Arquitectura") + '</h1></div><p class="subtitle">' + L("Which part of the code depends on which, read from its imports, without AI and without the tests. It describes the code: what is right or wrong is said by the project's rules.", "Qué parte del código depende de cuál, según sus imports, sin IA y sin contar los tests. Describe el código: qué está bien o mal lo dicen las reglas del proyecto.") + "</p>";
    if (!DATA) {
      root.innerHTML = head + '<p class="notice">' + L("There is no code index, so there are no imports to read. Run <code>flowbrain index</code> on each repo and then <code>flowbrain compile</code> (or <code>flowbrain brains apply</code>).", "No hay índice de código, así que no hay imports para leer. Corré <code>flowbrain index</code> en cada repo y después <code>flowbrain compile</code> (o <code>flowbrain brains apply</code>).") + "</p>";
      return;
    }
    // The filter takes the followed brain when it paints: it goes first, the rest reads it.
    var filter = fl.html();
    root.innerHTML = head + start() + matrix() + rules() + '<h2 class="ar-all" id="ar-all" tabindex="-1">' + L("Everything found", "Todo lo encontrado") + "</h2>" + limits() + filter + '<div id="ar-list" tabindex="-1">' + list() + "</div>";
  }
  root.addEventListener("click", function (ev) {
    if (fl && fl.handle(ev, "click")) return;
    var b = ev.target.closest ? ev.target.closest("[data-action]") : null;
    if (!b) return;
    var action = b.getAttribute("data-action");
    if (action === "more") { S.howMany += STEP; paintList(); }
    if (action === "go") {
      var k = b.getAttribute("data-kind");
      // Whatever else was filtered would hide what the button counts; the brain stays.
      if (k !== "rules") fl.put({ group: k, q: "", layer: "", what: "" });
      var to = elem(k === "rules" ? "ar-rules" : "ar-list");
      if (to && to.scrollIntoView) to.scrollIntoView({ block: "start" });
      if (to && to.focus) to.focus({ preventScroll: true });
    }
  });
  root.addEventListener("input", function (ev) { if (fl) fl.handle(ev, "input"); });
  root.addEventListener("change", function (ev) { if (fl) fl.handle(ev, "change"); });

  window.architectureBrain = {
    show: paint,
    // For the menu: what breaks a rule and the circles nobody accepted, of the brain that is followed.
    pending: function (inBrain) { return ITEMS.filter(function (x) { return (x.k === "rule" || x.k === "cycle" || x.k === "index") && !x.ok && inBrain(x.c); }).length; }
  };
})();
`;
