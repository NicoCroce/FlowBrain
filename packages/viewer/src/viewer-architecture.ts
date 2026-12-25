/**
 * "Architecture" (`#/architecture`, dec. 398): how the code holds together. Who breaks the rules the project declares, the files
 * that import each other in a circle, the dependencies against the project's own habit and the files most of the code leans on,
 * with the shared filter (viewer-filters); and which layer depends on which. It only shows: the rules are written by hand in
 * `architecture.yaml`, and the screen says how.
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
  var STEP = 30, S = null, fl = null;

  // ---------- The items: one list with everything there is to see ----------
  var KINDS = ["rule", "cycle", "index", "habit", "types", "central"];
  var COLOR = { rule: "var(--bad)", cycle: "var(--bad)", index: "var(--attention)", habit: "var(--attention)", types: "var(--soft)", central: "var(--primary)" };
  var kindEt = function (k) {
    return { rule: L("Breaks a rule", "Rompe una regla"), cycle: L("Import cycle", "Ciclo de imports"), index: L("Cycle closed by an index", "Ciclo que cierra un index"),
      habit: L("Against the habit", "Contra la costumbre"), types: L("Cycle of types only", "Ciclo solo de tipos"), central: L("Most used file", "Archivo más usado") }[k];
  };
  var repoPath = function (f) { return f.slice(f.indexOf(":") + 1); };
  var ITEMS = [];
  (DATA || []).forEach(function (d) {
    d.v.forEach(function (x) { ITEMS.push({ k: "rule", c: d.c, e: x.e, l: x.l, t: x.t, th: x.th, r: d.rules[x.r] }); });
    d.cy.forEach(function (x) { ITEMS.push({ k: x.k, c: d.c, f: x.f, ex: x.ex, cut: x.cut, th: x.th, l: x.l, ban: x.ban, nk: x.nk }); });
    d.sg.forEach(function (x) { ITEMS.push({ k: "habit", c: d.c, from: x.f, not: x.n, a: x.a, o: x.o, ev: x.ev, l: [x.f] }); });
    d.ce.forEach(function (x) { ITEMS.push({ k: "central", c: d.c, to: x.f, l: [x.l], u: x.u, r: x.r, p: x.p, i: x.i }); });
  });
  var ofKind = function (k) { return function (x) { return x.k === k; }; };
  var count = function (k) { return ITEMS.filter(ofKind(k)).length; };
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
        [count("cycle"), L("import cycles", "ciclos de imports"), count("cycle") ? "var(--bad)" : "var(--good)", "cycle"],
        [count("index"), L("cycles an index closes", "ciclos que cierra un index"), count("index") ? "var(--attention)" : "", "index"],
        [count("types"), L("of types only (harmless when it runs)", "solo de tipos (no afectan al ejecutar)"), "", "types"],
        [count("central"), L("files most of the code leans on", "archivos en los que más se apoya el código"), "", "central"]];
    },
    onChange: function (all) { S.howMany = STEP; fl.save(); if (all) paint(); else paintList(); }
  };
  function texts() {
    var g = CFG.groups, c = CFG.fields, p = CFG.panels;
    CFG.unit[0] = L("item", "punto"); CFG.unit[1] = L("items", "puntos");
    CFG.all = L("everything found", "todo lo encontrado");
    CFG.find.ph = L("Search by file, folder or rule…", "Buscar por archivo, carpeta o regla…");
    g[0].label = L("All", "Todo");
    KINDS.forEach(function (k, i) { g[i + 1].label = { rule: L("Broken rules", "Reglas rotas"), cycle: L("Cycles", "Ciclos"), index: L("Closed by an index", "Cerrados por un index"), habit: L("Against the habit", "Contra la costumbre"), types: L("Of types only", "Solo de tipos"), central: L("Most used", "Más usados") }[k]; });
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
      return '<li class="ar-row">' + state(x.k) + brainEt(x) + "<div>" + L("<b>" + layer(x.from) + "</b> depends on <b>" + layer(x.not) + "</b> " + plural(x.a, "time", "times") + "; the other way round, " + num(x.o) + ".", "<b>" + layer(x.from) + "</b> depende de <b>" + layer(x.not) + "</b> " + plural(x.a, "vez", "veces") + "; al revés, " + num(x.o) + ".") + "</div>" +
        "<small>" + L("It is not a rule: if it should be one, add ", "No es una regla: si tiene que serlo, agregá ") + "<code>" + esc(yaml(x.from, x.not)) + "</code> " + L("to architecture.yaml.", "a architecture.yaml.") + "</small>" +
        '<details class="tf"><summary>' + plural(x.a, L("import", "import"), L("imports", "imports")) + "</summary>" + chain(x.ev) + "</details></li>";
    }
    var why = x.k === "types" ? L("Only types go around: nothing breaks when it runs.", "Solo circulan tipos: nada se rompe al ejecutar.")
      : x.k === "index" ? L("The code does not depend in a circle: it is closed by " + x.th.map(function (f) { return "<code>" + esc(repoPath(f)) + "</code>"; }).join(", ") + ". Importing the file itself, instead of the index, undoes it.", "El código no depende en círculo: lo cierra " + x.th.map(function (f) { return "<code>" + esc(repoPath(f)) + "</code>"; }).join(", ") + ". Se deshace importando el archivo mismo en lugar del index.")
      : x.nk ? L("It may be of types only, and harmless: this index does not say. Reindex the repo to know.", "Puede ser solo de tipos, y no afectar: este índice no lo dice. Reindexá el repo para saberlo.")
      : L("These files need each other to load: changing one can break the others, and none can be taken apart.", "Estos archivos se necesitan entre sí para cargarse: cambiar uno puede romper los otros, y ninguno se puede separar.");
    return '<li class="ar-row">' + state(x.k) + (x.ban ? ' <span class="fd-state na">' + L("the project forbids it", "el proyecto lo prohíbe") + "</span>" : "") + brainEt(x) + "<div><b>" + plural(x.f.length, L("file", "archivo"), L("files", "archivos")) + "</b>. " + why + "</div>" +
      "<p>" + (x.f.length > x.ex.length ? L("A short circle inside it:", "Un círculo corto adentro:") : L("The circle:", "El círculo:")) + "</p>" + chain(x.ex) +
      '<details class="tf"><summary>' + L("One way to break it: ", "Una forma de cortarlo: ") + plural(x.cut.length, L("import", "import"), L("imports", "imports")) + "</summary>" + chain(x.cut) + "</details>" +
      (x.f.length > x.ex.length ? '<details class="tf"><summary>' + L("The " + num(x.f.length) + " files", "Los " + num(x.f.length) + " archivos") + '</summary><ul class="list">' + x.f.map(function (f) { return "<li>" + file(f) + "</li>"; }).join("") + "</ul></details>" : "") + "</li>";
  }

  // ---------- Which layer depends on which ----------
  var here = function () { return (DATA || []).filter(function (d) { return S.brain === "" || String(d.c) === String(S.brain); }); };
  function matrix() {
    var n = {}, used = {}, broken = {}, max = 0;
    here().forEach(function (d) {
      d.l.forEach(function (x) { var k = x[0] + " " + x[1]; n[k] = (n[k] || 0) + x[2]; used[x[0]] = used[x[1]] = 1; if (x[0] !== x[1]) max = Math.max(max, n[k]); });
      d.v.forEach(function (x) { broken[x.l.join(" ")] = (broken[x.l.join(" ")] || 0) + 1; });
    });
    var ls = LAYERS.filter(function (l) { return used[l]; });
    if (ls.length < 2) return "";
    return '<section class="im-card ar-layers"><h2>' + L("Which layer depends on which", "Qué capa depende de cuál") + '</h2><p class="subtitle">' + L("Each row, how many times its files import those of each column. In red, how many break a rule.", "En cada fila, cuántas veces sus archivos importan los de cada columna. En rojo, cuántas rompen una regla.") + "</p>" +
      '<div class="ar-scroll"><table class="data"><thead><tr><th scope="col">' + L("Depends on →", "Depende de →") + "</th>" + ls.map(function (l) { return '<th scope="col">' + layer(l) + "</th>"; }).join("") + "</tr></thead><tbody>" + ls.map(function (a) {
        return '<tr><th scope="row">' + layer(a) + "</th>" + ls.map(function (b) {
          var v = n[a + " " + b] || 0, r = broken[a + " " + b];
          return "<td" + (a === b ? ' class="own"' : v ? ' style="background:rgba(110,140,255,' + (0.08 + 0.32 * v / (max || 1)).toFixed(2) + ')"' : "") + ">" + (v ? num(v) : "·") + (r ? ' <span class="ar-broken" title="' + esc(plural(r, L("breaks a rule", "rompe una regla"), L("break a rule", "rompen una regla"))) + '">' + num(r) + " ✕</span>" : "") + "</td>";
        }).join("") + "</tr>";
      }).join("") + "</tbody></table></div></section>";
  }

  // ---------- The rules ----------
  function rules() {
    var ds = here(), any = ds.filter(function (d) { return d.rules.length || d.ban; }), bad = [];
    ds.forEach(function (d) { d.bad.forEach(function (m) { bad.push((BRAINS.length > 1 && BRAINS[d.c] ? BRAINS[d.c].name + "/" : "") + m); }); });
    var out = '<section class="im-card"><h2>' + L("The project's rules", "Las reglas del proyecto") + "</h2>";
    if (bad.length) out += '<p class="fd-msg error">' + L("Not applied because they could not be read: ", "Sin aplicar porque no se pudieron leer: ") + bad.map(esc).join("; ") + "</p>";
    if (any.length) {
      out += '<ul class="list">' + any.map(function (d) {
        return d.rules.map(function (r) {
          return "<li><b>" + esc(says(r)) + "</b>" + brainEt(d) + (r.w ? "<div><small>" + esc(r.w) + "</small></div>" : "") + "<div>" +
            (!r.n ? '<span class="fd-state na">' + L("applies to no file: check its paths or layers", "no se aplica a ningún archivo: revisá sus rutas o capas") + "</span>"
              : r.v ? '<span style="color:var(--bad)">' + plural(r.v, L("break", "incumplimiento"), L("breaks", "incumplimientos")) + "</span>" : '<span style="color:var(--good)">' + L("nobody breaks it", "nadie la rompe") + "</span>") + " <small>" + L("over ", "sobre ") + plural(r.n, L("file", "archivo"), L("files", "archivos")) + "</small></div></li>";
        }).join("") + (d.ban ? "<li><code>cycles: forbid</code>" + brainEt(d) + "</li>" : "");
      }).join("") + "</ul>";
    }
    return out + (any.length ? '<details class="tf"><summary>' + L("How to write them", "Cómo se escriben") + "</summary>" : "<p>" + L("None yet, so nothing here is right or wrong: only the imports are counted.", "Todavía no hay, así que nada de esto está bien ni mal: solo se cuentan los imports.") + "</p>") +
      "<p>" + L("In <code>architecture.yaml</code>, in the brain's folder. A side is a layer (interface, entry, logic, domain, data) or a path. They apply without reindexing: run <code>flowbrain compile</code> to see them here. <code>flowbrain architecture --check</code> fails if someone breaks one, for CI.", "En <code>architecture.yaml</code>, en la carpeta del cerebro. Cada lado es una capa (interface, entry, logic, domain, data) o una ruta. Se aplican sin reindexar: corré <code>flowbrain compile</code> para verlas acá. <code>flowbrain architecture --check</code> falla si alguien rompe una, para CI.") + "</p>" +
      '<pre class="ar-yaml">version: 1\ncycles: forbid\nrules:\n  - from: domain\n    not: [data, interface]\n    why: ' + L("the domain does not know where data is kept", "el dominio no sabe dónde se guardan los datos") + "\n  - apart: src/features/{name}/**\n    index: true   # " + L("allowed through its index", "permitido por su index") + "\n    except: [src/features/shared/**]</pre>" + (any.length ? "</details>" : "") + "</section>";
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
    return fl.result(xs) + '<ul class="list ar-list">' + shown.map(row).join("") + "</ul>" +
      (left > 0 ? '<p class="fd-more"><button type="button" class="button" data-action="more">' + L("Show " + Math.min(STEP, left) + " more", "Mostrar " + Math.min(STEP, left) + " más") + "</button> <small>" + num(shown.length) + L(" of ", " de ") + num(xs.length) + "</small></p>" : "");
  }
  function paintList() { var e = elem("ar-list"); if (e) e.innerHTML = list(); }
  function paint() {
    var head = '<div class="sp-title"><h1>' + L("Architecture", "Arquitectura") + '</h1></div><p class="subtitle">' + L("How the code holds together, from its imports: the project's rules and who breaks them, files that import each other in a circle, and the ones most of the code leans on. Tests are left out.", "Cómo se sostiene el código, según sus imports: las reglas del proyecto y quién las rompe, los archivos que se importan en círculo y los que más se usan. Sin contar los tests.") + "</p>";
    if (!DATA) {
      root.innerHTML = head + '<p class="notice">' + L("There is no code index, so there are no imports to read. Run <code>flowbrain index</code> on each repo and then <code>flowbrain compile</code> (or <code>flowbrain brains apply</code>).", "No hay índice de código, así que no hay imports para leer. Corré <code>flowbrain index</code> en cada repo y después <code>flowbrain compile</code> (o <code>flowbrain brains apply</code>).") + "</p>";
      return;
    }
    // The filter takes the followed brain when it paints: it goes first, the rest reads it.
    var filter = fl.html();
    root.innerHTML = head + limits() + filter + '<div class="ar-two">' + matrix() + rules() + '</div><div id="ar-list">' + list() + "</div>";
  }
  root.addEventListener("click", function (ev) {
    if (fl && fl.handle(ev, "click")) return;
    var b = ev.target.closest ? ev.target.closest("[data-action]") : null;
    if (b && b.getAttribute("data-action") === "more") { S.howMany += STEP; paintList(); }
  });
  root.addEventListener("input", function (ev) { if (fl) fl.handle(ev, "input"); });
  root.addEventListener("change", function (ev) { if (fl) fl.handle(ev, "change"); });

  window.architectureBrain = {
    show: paint,
    // For the menu: what breaks a rule and the circles of the brain that is followed.
    pending: function (inBrain) { return ITEMS.filter(function (x) { return (x.k === "rule" || x.k === "cycle" || x.k === "index") && inBrain(x.c); }).length; }
  };
})();
`;
