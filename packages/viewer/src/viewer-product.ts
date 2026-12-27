import { CRUMBS_JS } from "./viewer-back.js";
import { MARKDOWN_JS } from "./viewer-markdown.js";
/**
 * The viewer's product view: feature catalog and the card of each. It runs in the browser over the
 * embedded data (`window.viewerBrain.D`); navigation by `location.hash` is in `viewer-map.ts`. No dependencies or network.
 *
 * It asks the agent through the single request (`window.requestBrain`, dec. 229 and 233): it registers the `feature` type
 * (describe the ones with no business name or description, or propose those of a brain that has none,
 * always as drafts in `_drafts/product/`) and, in the card, puts the button of Specifications' `write` type
 * with its same key (`write|<id>`), so it shows "✔ In the request" on both screens.
 *
 * It is plain JavaScript inside `String.raw`: no backticks or `${`.
 */
export const PRODUCT_JS = MARKDOWN_JS + String.raw`
(function () {
  "use strict";
  var V = window.viewerBrain, D = V.D, byId = V.byId, esc = V.esc;
${CRUMBS_JS}  // Language (dec. 214): every visible text is built when painting with L(English, Spanish).
  var L = function (en, es) { return window.brainI18n && window.brainI18n.lang === "es" ? es : en; };
  var num = function (n) { return Number(n).toLocaleString(window.brainI18n && window.brainI18n.lang === "es" ? "es" : "en"); };
  var cards = D.features || [];
  var byCard = {};
  cards.forEach(function (f) { byCard[f.id] = f; });
  var owners = {};
  cards.forEach(function (f) { f.exposes.forEach(function (e) { (owners[e] = owners[e] || []).push(f.id); }); });
  var consumers = {};
  cards.forEach(function (f) { f.uses.forEach(function (u) { if (u.endpoint) (consumers[u.endpoint] = consumers[u.endpoint] || []).push(f.id); }); });
  var root = document.getElementById("product");
  var PD = window.requestBrain || null, BRAINS = D.brains || [];

  var name = function (id) { return byId[id] ? byId[id].n : id; };
  var pending = function (r) { return !r || /^(Borrador|Draft):/.test(r); };
  var plural = function (n, one, several) { return num(n) + " " + (n === 1 ? one : several); };
  var hrefCard = function (id) { return "#/f/" + encodeURIComponent(id); };
  var chipFeat = function (id) { return '<a class="chip" href="' + hrefCard(id) + '">' + esc(name(id)) + "</a>"; };

  // The page's own title and the notice of a draft are not part of its text.
  function markdown(md) {
    return window.viewerMarkdown(md.split("\n").filter(function (l) { return !/^#\s/.test(l) && !/^>\s*(Borrador generado|Draft generated)/.test(l); }).join("\n"));
  }

  // ---------- Data it touches: its own and that of the features it uses ----------
  function dataOf(f) {
    var seen = {}, out = [];
    f.data.forEach(function (d) { seen[d.table] = true; out.push({ table: d.table, reads: d.reads, writes: d.writes, via: null }); });
    f.usesFeatures.forEach(function (u) {
      (byCard[u] ? byCard[u].data : []).forEach(function (d) {
        if (seen[d.table]) return;
        seen[d.table] = true;
        out.push({ table: d.table, reads: d.reads, writes: d.writes, via: u });
      });
    });
    return out;
  }

  // ---------- Catalog ----------
  // With several brains the ids are "brain/feat-x". The same feature in several brains (same id) is a single
  // card, with a link to each brain's card: the front end that shows it and the back end that serves it.
  var brainOf = function (id) { var i = id.indexOf("/"); return i < 0 ? "" : id.slice(0, i); };
  var idBase = function (id) { return id.slice(id.indexOf("/") + 1); };
  function groups() {
    var g = {}, order = [];
    cards.forEach(function (f) {
      var k = idBase(f.id);
      if (!g[k]) { g[k] = []; order.push(k); }
      g[k].push(f);
    });
    return order.map(function (k) { return g[k]; });
  }
  // Its use cases as Specifications reads them: joined across brains, with whether each is met.
  var CASES_ALL = false;
  function casesOf(group) { var sp = window.specsBrain; return sp && sp.product ? sp.product(group[0].id) : null; }
  function casesHtml(group, open) {
    var P = casesOf(group);
    if (!P || !P.cases.length) return "";
    return '<details class="ft-cases"' + (open ? " open" : "") + "><summary>" + plural(P.cases.length, L("use case", "caso de uso"), L("use cases", "casos de uso")) + '</summary><ul class="ty-list">' + P.cases.map(function (c) {
      return '<li><div><a class="nm" href="#/c/' + encodeURIComponent(c.k) + '">' + esc(c.name) + "</a>" + (c.who ? "<p>" + L("Who: ", "Quién: ") + esc(c.who) + "</p>" : "") + '</div><span class="ft-n">' + plural(c.rules, L("rule", "regla"), L("rules", "reglas")) + '</span><span class="fd-state ' + c.cls + '">' + esc(c.txt) + "</span></li>";
    }).join("") + "</ul></details>";
  }
  function cardItem(group, open) {
    var f = group[0];
    var desc = group.map(function (x) { return (byId[x.id] || {}).r; }).filter(function (r) { return !pending(r); })[0];
    var files = 0, api = 0, tables = {}, rel = {};
    group.forEach(function (x) {
      files += x.files;
      api += x.exposes.length;
      dataOf(x).forEach(function (d) { tables[d.table] = true; });
      x.usesFeatures.concat(x.usedBy).forEach(function (u) { rel[idBase(u)] = true; });
    });
    var chips = [plural(files, L("file", "archivo"), L("files", "archivos"))];
    var nr = Object.keys(rel).length, nt = Object.keys(tables).length;
    if (nr) chips.push(plural(nr, L("related", "relacionada"), L("related", "relacionadas")));
    if (nt) chips.push(plural(nt, L("table", "tabla"), L("tables", "tablas")));
    if (api) chips.push("API: " + api);
    var cases = 0;
    group.forEach(function (x) { (x.tests || []).forEach(function (t) { cases += t.cases.length; }); });
    chips.push(cases ? plural(cases, "test", "tests") : L("untested", "sin tests"));
    var bodyContent = "<h3>" + esc(name(f.id)) + "</h3>" +
      (desc ? "<p>" + esc(desc) + "</p>" : '<p class="pending">' + L("No description yet", "Sin descripción todavía") + "</p>") +
      '<div class="chips">' + chips.map(function (c) { return '<span class="chip">' + esc(c) + "</span>"; }).join("") + "</div>";
    var go = '<a class="btn" href="' + hrefCard(f.id) + '">' + L("Open", "Abrir") + "</a>", cs = casesHtml(group, open);
    bodyContent = bodyContent.replace("<h3>" + esc(name(f.id)) + "</h3>", '<div class="ft-top"><h3><a href="' + hrefCard(f.id) + '">' + esc(name(f.id)) + "</a></h3>" + go + "</div>");
    if (!brainOf(f.id)) return '<section class="tile ft-feat">' + bodyContent + cs + "</section>";
    return '<section class="tile ft-feat">' + bodyContent +
      '<div class="chips brains">' + group.map(function (x) {
        var cc = V.brainColor ? V.brainColor(brainOf(x.id)) : "";
        return '<a class="chip" href="' + hrefCard(x.id) + '" title="' + esc(name(x.id)) + '">' + (cc ? '<span class="pc" style="background:' + cc + '"></span>' : "") + esc(brainOf(x.id)) + "</a>";
      }).join("") + "</div>" + cs + "</section>";
  }
  // The catalog uses the same filter and statistics as the other list screens (viewer-filters.ts): figures,
  // groups, search box, brain and panels. An item is a card: the same feature in all its brains.
  var NO_BRAIN = "\u0000";
  function info(g) {
    var desc = g.some(function (x) { return !pending((byId[x.id] || {}).r); }), tests = 0;
    g.forEach(function (x) { (x.tests || []).forEach(function (t) { tests += t.cases.length; }); });
    var cs = g.map(function (x) { return brainOf(x.id); }).filter(Boolean);
    return { g: g, desc: desc, tests: tests, c: cs.length ? cs : [NO_BRAIN],
      text: g.map(function (f) { var n = byId[f.id] || {}; return [f.id, n.n || "", n.r || ""].concat(n.to || []).join(" "); }).join(" ") };
  }
  var ITEMS_FU = null;
  var itemsFu = function () { return ITEMS_FU || (ITEMS_FU = groups().map(info)); };
  var nBrains = function () { var v = {}; cards.forEach(function (f) { var c = brainOf(f.id); if (c) v[c] = true; }); return Object.keys(v).length; };
  var fl = window.filtersBrain.create({
    // The labels are functions: filtersBrain evaluates them when painting, so they follow the language change.
    pre: "ft", key: "flowbrain.features", unit: function () { return L(["feature", "features"], ["funcionalidad", "funcionalidades"]); }, all: function () { return L("all features", "todas las funcionalidades"); },
    items: itemsFu,
    groups: [
      { id: "", label: function () { return L("All", "Todas"); } },
      { id: "sindesc", label: function () { return L("No description", "Sin descripción"); }, word: function () { return L("no description", "sin descripción"); }, es: function (x) { return !x.desc; }, hideEmpty: true },
      { id: "sintests", label: function () { return L("Untested", "Sin tests"); }, word: function () { return L("untested", "sin tests"); }, es: function (x) { return !x.tests; }, hideEmpty: true }
    ],
    find: { ph: function () { return L("Search by name or description…", "Buscar por nombre o descripción…"); }, text: function (x) { return x.text; } },
    fields: [
      { id: "brain", label: function () { return L("Brain", "Cerebro"); }, own: function () { return L("the chosen brain", "el cerebro elegido"); }, only: function () { return nBrains() > 1; }, of: function (x) { return x.c; },
        labelOf: function (v) { return v === NO_BRAIN ? L("No brain", "Sin cerebro") : v; }, word: function (v) { return L("brain ", "cerebro ") + v; } },
      { id: "tests", label: "Tests", all: function () { return L("With or without tests", "Con o sin tests"); }, own: function () { return L("the tests", "los tests"); }, of: function (x) { return x.tests ? "yes" : "no"; },
        labelOf: function (v) { return v === "yes" ? L("With tests", "Con tests") : L("Untested", "Sin tests"); }, word: function (v) { return v === "yes" ? L("with tests", "con tests") : L("untested", "sin tests"); } }
    ],
    panels: [
      { title: function () { return L("By brain", "Por cerebro"); }, field: "brain" },
      { title: "Tests", field: "tests", order: "fixed" }
    ],
    figures: function () {
      var xs = itemsFu(), noDesc = xs.filter(function (x) { return !x.desc; }).length, noTests = xs.filter(function (x) { return !x.tests; }).length;
      var out = [[xs.length, L("features", "funcionalidades")]];
      if (xs.length !== cards.length) out.push([cards.length, L("cards, one per brain that has it", "fichas, una por cerebro que la tiene")]);
      out.push([noDesc, L("no description", "sin descripción"), noDesc ? "var(--attention)" : "", "sindesc"]);
      out.push([noTests, L("untested", "sin tests"), noTests ? "var(--attention)" : "", "sintests"]);
      return out;
    },
    onChange: function (all) { if (all) paintCatalog(); else { var l = document.getElementById("cards"); if (l) l.innerHTML = cardsItem(); } }
  });
  function cardsItem() {
    var list = fl.filter().map(function (x) { return x.g; }).sort(function (a, b) { return name(a[0].id).localeCompare(name(b[0].id), L("en", "es")); });
    if (!list.length) return fl.empty(itemsFu().length);
    var n = 0, many;
    list.forEach(function (g) { var P = casesOf(g); n += P ? P.cases.length : 0; });
    // With many, each feature says how many use cases it has and they open one by one or all together.
    many = n > 60;
    return fl.result(list.length, "", n && many ? '<button type="button" class="button" data-action="cases-all">' + (CASES_ALL ? L("Fold the use cases", "Plegar los casos de uso") : L("Unfold the use cases", "Desplegar los casos de uso")) + "</button>" : "") + barNoDescription() + list.map(function (g) { return cardItem(g, !many || CASES_ALL); }).join("");
  }
  function paintCatalog() {
    if (!cards.length) {
      root.innerHTML = "<h1>" + L("Features", "Funcionalidades") + "</h1>" + emptyWithAgent();
      return;
    }
    root.innerHTML = "<h1>" + L("Features", "Funcionalidades") + "</h1>" +
      '<p class="subtitle">' + L("What the product lets its users do, one card per feature: which brains it belongs to, how much code it has, which tables and endpoints it touches and whether it has tests. Click one to see its card.",
        "Lo que el producto le permite hacer a quien lo usa, una tarjeta por funcionalidad: de qué cerebros es, cuánto código tiene, qué tablas y endpoints toca y si tiene tests. Tocá una para ver su ficha.") + "</p>" +
      (window.screensBrain && window.screensBrain.tabs ? window.screensBrain.tabs("features") : "") + brainsNoFeatures() + fl.html() + '<div id="cards">' + cardsItem() + '</div><div id="ft-pieces">' + (window.piecesBrain ? window.piecesBrain.html() : "") + "</div>";
  }
  // How it is done without the agent: from the terminal (or by hand). It is the usual explanation.
  function byTerminal() {
    return L("<code>flowbrain draft &lt;repo&gt;</code> proposes them from the <code>features/</code>, <code>modules/</code> or <code>domains/</code> folders (or, without them, <code>pages/</code>, <code>screens/</code> or <code>views/</code>) in <code>_drafts/product/</code>. To complete them with a business name and description, run <code>/flowbrain-features</code> in Claude Code, or review them by hand and move them to <code>product/</code> with <code>flowbrain promote</code>.",
          "<code>flowbrain draft &lt;repo&gt;</code> las propone a partir de las carpetas <code>features/</code>, <code>modules/</code> o <code>domains/</code> (o, sin ellas, <code>pages/</code>, <code>screens/</code> o <code>views/</code>) en <code>_drafts/product/</code>. Para completarlas con nombre de negocio y descripción, corré <code>/flowbrain-features</code> en Claude Code, o revisalas a mano y pasalas a <code>product/</code> con <code>flowbrain promote</code>.");
  }
  if (root) root.addEventListener("click", function (ev) {
    if (fl.handle(ev, "click")) return;
    if (window.piecesBrain && window.piecesBrain.handle(ev)) { var pz = document.getElementById("ft-pieces"); if (pz) pz.innerHTML = window.piecesBrain.html(); return; }
    var ca = ev.target && ev.target.closest ? ev.target.closest("[data-action]") : null, action = ca && ca.getAttribute("data-action");
    if (action === "cases-all") { CASES_ALL = !CASES_ALL; var l = document.getElementById("cards"); if (l) l.innerHTML = cardsItem(); return; }
    // "Request": adds to the single request or removes what was already there; the component changes the buttons without repainting.
    var b = ev.target && ev.target.closest ? ev.target.closest('[data-action="request"]') : null;
    if (b && !b.disabled && PD) PD.add(b.getAttribute("data-type"), b.getAttribute("data-k"));
  });
  if (root) root.addEventListener("change", function (ev) { fl.handle(ev, "change"); });
  if (root) root.addEventListener("input", function (ev) { fl.handle(ev, "input"); });

  // ---------- The agent request: "feature" type (dec. 233) ----------
  // Two kinds of item, in a single type and a single guide (flowbrain features --guide): describe a feature with no
  // business name or description (k = the card's id) or propose those of a brain that has none
  // (k = "propose|<brain>", with no feature). The agent writes only drafts in _drafts/product/.
  // What goes to the model, in English only (dec. 214).
  var GUIDE_F = "following the flowbrain features --guide guide (in Claude Code: /flowbrain-features)";
  var reposOf = function (c) {
    var i = -1; BRAINS.forEach(function (x, j) { if (x.name === c) i = j; });
    return D.nodes.filter(function (n) { return n.t === "repo" && (i < 0 || n.c === i); }).map(function (n) { return n.n; });
  };
  var withCards = function (c) { return cards.some(function (f) { return brainOf(f.id) === c; }); };
  // The brains with no feature at all, which can be asked to propose them.
  var noFeatures = function () { return BRAINS.map(function (c) { return c.name; }).filter(function (c) { return c && !withCards(c); }); };
  function itemDescribe(f) {
    var c = brainOf(f.id), fid = idBase(f.id), n = name(f.id);
    var que = [f.exposes.length ? f.exposes.length + (f.exposes.length === 1 ? " endpoint" : " endpoints") : "", f.files + (f.files === 1 ? " file" : " files")].filter(Boolean).join(", ");
    return { type: "feature", k: f.id, brain: c, repo: null, data: { brain: c, feature: fid, name: n, files: f.files,
      line: "- " + fid + " (today: " + n + "), brain " + c + ": " + que + ". No business name or description yet." } };
  }
  function itemPropose(c) {
    var rs = reposOf(c);
    return { type: "feature", k: "propose|" + c, brain: c, repo: null, data: { brain: c, feature: "", repos: rs,
      line: "- brain " + c + (rs.length ? " (repos: " + rs.join(", ") + ")" : "") + ": it has no features yet." } };
  }
  // The catalog's cards with no description, with the current filters.
  var cardsNoDescription = function () {
    var out = [];
    fl.filter().forEach(function (x) { x.g.forEach(function (f) { if (pending((byId[f.id] || {}).r)) out.push(f); }); });
    return out;
  };
  // What each button adds: "f|<id>" (one card), "nodesc" (those of the filtered catalog), "propose|<brain>" or "propose|" (all).
  function itemsOfButton(k) {
    if (k === "sindesc") return cardsNoDescription().map(itemDescribe);
    if (k.indexOf("f|") === 0) { var f = byCard[k.slice(2)]; return f && pending((byId[f.id] || {}).r) ? [itemDescribe(f)] : []; }
    if (k.indexOf("propose|") === 0) { var c = k.slice(9); return (c ? [c] : noFeatures()).filter(function (x) { return !withCards(x); }).map(itemPropose); }
    return [];
  }
  var button = function (k, et) { return PD ? PD.button({ type: "feature", k: k, et: et }) : ""; };
  function barNoDescription() {
    var n = PD ? cardsNoDescription().length : 0;
    if (!n) return "";
    return '<div class="sp-heading ft-request"><p><small>' + L(plural(n, "card", "cards") + " without a business name or description in this list: the agent writes " + (n === 1 ? "it" : "them") + " from the code, as " + (n === 1 ? "a draft." : "drafts."),
      (n === 1 ? "Una ficha" : num(n) + " fichas") + " sin nombre de negocio ni descripción en esta lista: el agente " + (n === 1 ? "la escribe" : "las escribe") + " a partir del código, como " + (n === 1 ? "borrador." : "borradores.")) + "</small></p>" +
      button("sindesc", L(n === 1 ? "Request it" : "Request the " + num(n), n === 1 ? "Pedirla" : "Pedir las " + num(n))) + "</div>";
  }
  // With features in some brains and not in others: the request for those that have none.
  function brainsNoFeatures() {
    var cs = PD ? noFeatures() : [];
    if (!cs.length) return "";
    return '<section class="ft-propose"><p class="notice">' + L(cs.length === 1 ? "The brain " + esc(cs[0]) + " has no features yet." : "These brains have no features yet: " + esc(cs.join(", ")) + ".", cs.length === 1 ? "El cerebro " + esc(cs[0]) + " todavía no tiene funcionalidades." : "Estos cerebros todavía no tienen funcionalidades: " + esc(cs.join(", ")) + ".") + "</p>" +
      '<ul class="list">' + cs.map(rowPropose).join("") + "</ul></section>";
  }
  function rowPropose(c) {
    var rs = reposOf(c);
    return '<li class="sp-row"><span><strong>' + esc(c) + "</strong>" + (rs.length ? " <small>" + esc(rs.join(", ")) + "</small>" : "") + "</span>" +
      button("propose|" + c, L("Request the features", "Pedir que proponga las funcionalidades")) + "</li>";
  }
  // There is no feature at all: the request per brain, and the terminal as an alternative (or the only one, with no brains).
  function emptyWithAgent() {
    var cs = PD ? noFeatures() : [];
    if (!cs.length) return '<p class="notice">' + L("No features yet. ", "Todavía no hay funcionalidades. ") + byTerminal() + "</p>";
    return '<p class="notice">' + L("No features yet. The agent can propose them from the code of each brain: what the people who use the product can do, with a business name and a description. It writes them as drafts in <code>_drafts/product/</code>, never the repos' code; a person reviews and promotes them.",
        "Todavía no hay funcionalidades. El agente puede proponerlas a partir del código de cada cerebro: lo que puede hacer quien usa el producto, con nombre de negocio y descripción. Las escribe como borradores en <code>_drafts/product/</code>, nunca en el código de los repos; una persona las revisa y las promueve.") + "</p>" +
      '<section class="ft-propose">' + (cs.length > 1 ? '<div class="sp-heading"><h3>' + L("Brains (", "Cerebros (") + num(cs.length) + ")</h3>" + button("propose|", L("Request them all", "Pedir todos")) + "</div>" : "") +
      '<ul class="list">' + cs.map(rowPropose).join("") + "</ul></section>" +
      (PD && PD.agent ? '<details class="tf"><summary>' + L("Or from the terminal", "O desde la terminal") + "</summary><p><small>" + byTerminal() + "</small></p></details>"
        : '<p><small>' + L("Without an agent on this machine, the panel downloads the request as .md for your agent. Or from the terminal: ", "Sin un agente en esta máquina, el panel baja el pedido como .md para tu agente. O desde la terminal: ") + byTerminal() + "</small></p>");
  }
  var key = function (x) { return x.brain + "|" + (x.feature || ""); };
  function mdFeatures(its) {
    var desc = its.filter(function (it) { return it.data.feature; }), prop = its.filter(function (it) { return !it.data.feature; }), out = [];
    if (desc.length) out.push("Complete " + (desc.length === 1 ? "this FlowBrain feature" : "these " + desc.length + " FlowBrain features") + " with a business name, a one-line summary and the \"what it is\" section, " + GUIDE_F + ". Write each one as a draft: copy its page to .flowbrain/<brain>/_drafts/product/<id>.md (same id, same codigo) and complete it there.", "", desc.map(function (it) { return it.data.line; }).join("\n"), "");
    if (prop.length) out.push((prop.length === 1 ? "This FlowBrain brain has" : "These " + prop.length + " FlowBrain brains have") + " no features yet. Propose them " + GUIDE_F + ": each one with a business name, a one-line summary, the \"what it is\" section and all of its code.", "", prop.map(function (it) { return it.data.line; }).join("\n"), "");
    out.push("Do NOT modify the project's repositories, and do NOT edit product/ or promote anything: write ONLY drafts in .flowbrain/<brain>/_drafts/product/. A person reviews and promotes them.", "");
    return out.join("\n");
  }
  if (PD && root) {
    PD.root(root);
    PD.register("feature", {
      get name() { return L("Features", "Funcionalidades"); },
      unit: ["task", "tasks", "tarea", "tareas"],
      root: root,
      keys: function (k) { return itemsOfButton(k).map(function (it) { return it.k; }); },
      items: itemsOfButton,
      // First the proposals (a whole brain), then the cards by name.
      order: function (a, b) { return (a.data.feature ? 1 : 0) - (b.data.feature ? 1 : 0) || String(a.data.name || a.data.brain).localeCompare(String(b.data.name || b.data.brain)); },
      summary: function (its) {
        var p = its.filter(function (it) { return !it.data.feature; }).length, d = its.length - p;
        return [[d ? L(plural(d, "card to describe", "cards to describe"), plural(d, "ficha a describir", "fichas a describir")) : "", p ? L(plural(p, "brain to propose features for", "brains to propose features for"), plural(p, "cerebro al que proponerle funcionalidades", "cerebros a los que proponerles funcionalidades")) : ""].filter(Boolean).join(" · "),
          L("Only drafts in _drafts/product/: a person promotes them", "Solo borradores en _drafts/product/: una persona los promueve")];
      },
      cost: function (mo, it) { var c = mo.costByPageUsd, v = c ? c[it && !it.data.feature ? "propose" : "feature"] : null; return typeof v === "number" ? v : null; },
      run: function (its) {
        return { type: "feature", items: its.map(function (it) { var x = it.data, o = { brain: x.brain, line: x.line }; if (x.feature) o.feature = x.feature; return o; }) };
      },
      md: { file: "features.md", text: mdFeatures },
      key: function (it) { return key(it.data); },
      batch: { list: "items", key: key },
      tracking: {
        asking: function (n) { return L("Writing " + plural(n, "draft task", "draft tasks"), "Escribiendo " + plural(n, "tarea de borrador", "tareas de borrador")); }
      },
      card: function (it) {
        var x = it.data;
        return '<p class="sp-text">' + esc(x.feature ? x.name : L("Propose the features of " + x.brain, "Proponer las funcionalidades de " + x.brain)) + '</p><div class="chips">' +
          '<span class="chip">' + (x.feature ? L("No description", "Sin descripción") : L("No features", "Sin funcionalidades")) + "</span>" +
          (x.feature ? "" : (x.repos || []).map(function (r) { return '<span class="chip">' + esc(r) + "</span>"; }).join("")) +
          '<span class="chip sp-brain" title="' + L("Brain", "Cerebro") + '">' + esc(x.brain) + "</span></div>";
      }
    });
    // What is no longer pending leaves the list: the card already has a description or the brain already has features.
    PD.prune("feature", function (it) {
      var x = it.data;
      if (!x.feature) return withCards(x.brain) ? null : it;
      return byCard[it.k] && !pending((byId[it.k] || {}).r) ? null : it;
    });
  }

  // Which brain this card is from and in which others the same feature is (the front end that shows it, the back end that serves it).
  function chipBrain(id, actual) {
    var c = brainOf(id), cc = V.brainColor ? V.brainColor(c) : "";
    var point = cc ? '<span class="pc" style="background:' + cc + '"></span>' : "";
    return actual ? '<span class="chip on">' + point + esc(c) + "</span>" : '<a class="chip" href="' + hrefCard(id) + '">' + point + esc(c) + "</a>";
  }
  function inBrains(f) {
    if (!brainOf(f.id)) return "";
    var othersItem = cards.filter(function (x) { return x.id !== f.id && idBase(x.id) === idBase(f.id); });
    return '<div class="chips card-brains">' + chipBrain(f.id, true) + (othersItem.length ? '<small class="empty">' + L("Also in", "También en") + "</small>" + othersItem.map(function (x) { return chipBrain(x.id, false); }).join("") : "") + "</div>";
  }

  // ---------- How it is built ----------
  // Label tables as functions: they are read when painting, in the language of the moment.
  var LAYER = function () { return { entry: L("Entry", "Entrada"), logic: L("Logic", "Lógica"), domain: L("Domain", "Dominio"), data: L("Data", "Datos"), interface: L("Interface", "Interfaz"), no_layer: L("No layer", "Sin capa"), others: L("No layer", "Sin capa") }; };
  var VERB_TOUCH = function () { return { reads_from: L("reads from", "lee de"), writes_to: L("writes to", "escribe en"), calls: L("calls", "llama a") }; };
  var layer = function (c) { return '<span class="layer layer-' + esc(c) + '">' + esc(LAYER()[c] || c) + "</span>"; };
  function short(f, file) {
    for (var i = 0; i < f.code.length; i++) if (file.indexOf(f.code[i] + "/") === 0) return file.slice(f.code[i].length + 1);
    return file.slice(file.indexOf(":") + 1);
  }
  function touch(t) {
    var target = t.endpoint ? name(t.endpoint) + " (" + name(t.to) + ")" : name(t.to) + (t.noPage ? L(" · no page", " · sin página") : "");
    return '<span class="chip">' + esc(VERB_TOUCH()[t.verb] || t.verb) + " " + esc(target) + "</span>";
  }
  // Steps of a walk, indented by level, with what each touches. cut shortens the evidence.
  function stepsHtml(steps, cut) {
    return '<ol class="steps">' + steps.map(function (p) {
      return '<li style="margin-left:' + p.level * 18 + 'px">' + (p.level ? '<span class="arrow">↳</span> ' : "") + layer(p.layer) + " <strong>" + esc(p.symbol) + "</strong>" +
        ' <small><code>' + esc(cut(p.evidence)) + "</code></small>" +
        (p.onlyOnFailure ? ' <span class="chip chip-failure" title="' + esc(L("It runs only if something fails before it (error path); what it touches still counts.", "Corre solo si algo falla antes (camino de error); lo que toca igual cuenta.")) + '">⚠ ' + L("only if it fails", "solo si falla") + "</span>" : "") +
        (p.repeats ? ' <small class="empty">' + (p.repeats === "cycle" ? L("(recursive)", "(recursivo)") : L("(already traversed above)", "(ya recorrido arriba)")) + "</small>" : "") +
        (p.notice ? ' <small class="empty">⚠ ' + esc(p.notice) + "</small>" : "") +
        (p.touches.length || p.answers ? '<div class="chips touches">' + p.touches.map(touch).join("") + (p.answers ? '<span class="chip">↩ ' + esc(window.brainI18n.answers(p)) + "</span>" : "") + "</div>" : "") + "</li>";
    }).join("") + "</ol>";
  }
  function summaryWalk(r) {
    var tables = {}, others = {};
    r.steps.forEach(function (p) { p.touches.forEach(function (t) { if (t.verb === "calls") others[name(t.to)] = true; else tables[name(t.to)] = true; }); });
    var parts = [];
    if (r.steps.length) parts.push(esc(r.steps[0].symbol) + " · " + plural(r.steps.length, L("step", "paso"), L("steps", "pasos")) + (r.truncated ? L(" (trimmed)", " (recortado)") : ""));
    if (Object.keys(tables).length) parts.push(L("tables: ", "tablas: ") + esc(Object.keys(tables).sort().join(", ")));
    if (Object.keys(others).length) parts.push(L("calls: ", "llama a: ") + esc(Object.keys(others).sort().join(", ")));
    return parts.join(" · ");
  }
  function walks(f) {
    if (!f.walks.length) return "";
    var open = f.walks.length <= 2;
    return f.walks.map(function (r) {
      var bodyContent = r.steps.length
        ? stepsHtml(r.steps, function (ev) { return short(f, ev); })
        : ('<p class="empty">' + L("The method that handles this endpoint wasn't found.", "No se encontró el método que atiende este endpoint.") + "</p>");
      if (r.truncated) bodyContent += '<p class="empty">' + L("Its walk was cut by depth or number of steps: there may be more below. Full flow: ", "Su recorrido se cortó por profundidad o cantidad de pasos: abajo puede haber más. Completo: ") + '<code>flowbrain flow "' + esc(name(r.endpoint)) + '"</code>.</p>';
      return "<details" + (open ? " open" : "") + ' class="walk"><summary><code>' + esc(name(r.endpoint)) + "</code><br><small>" + summaryWalk(r) + "</small></summary>" + bodyContent + "</details>";
    }).join("");
  }
  function domain(f) {
    // First what is shared with other features, then what defines types, last the files with only functions.
    var weight = function (d) { return d.of || d.usedBy.length ? 0 : d.elements.length ? 1 : 2; };
    var order = f.domain.slice().sort(function (a, b) { return weight(a) - weight(b) || (a.file < b.file ? -1 : 1); });
    return order.map(function (d) {
      var othersItem = d.usedBy.length ? "<br><small>" + L("Also used by: ", "También la usan: ") + d.usedBy.map(chipFeat).join(" ") + "</small>" : "";
      var title = d.elements.length ? esc(d.elements.join(", ")) : '<span class="empty">' + esc(plural(d.functions, L("function", "función"), L("functions", "funciones"))) + "</span>";
      return "<li><strong>" + title + "</strong>" +
        "<br><small><code>" + esc(d.file.slice(d.file.indexOf(":") + 1)) + "</code>" + (d.of ? L(" · from ", " · de ") + chipFeat(d.of) : "") + "</small>" + othersItem + "</li>";
    });
  }
  function built(f) {
    // For people: the walks and the shared domain. The layers and the file detail go through the CLI and the MCP.
    var shared = domain({ domain: f.domain.filter(function (d) { return d.of || d.usedBy.length; }), code: f.code });
    if (!f.walks.length && !shared.length) return "";
    return "<section><h2>" + L("How it's built", "Cómo está construida") + "</h2>" +
      (f.walks.length ? "<h3>" + L("What each endpoint runs (", "Qué ejecuta cada endpoint (") + num(f.walks.length) + ")</h3><p><small>" + L("From the method that handles the request: what it calls and what data it touches at each step.", "Desde el método que atiende el pedido: qué llama y qué datos toca en cada paso.") + "</small></p>" + walks(f) : "") +
      (shared.length ? "<h3>" + L("Domain shared with other features (", "Dominio compartido con otras funcionalidades (") + num(shared.length) + ")</h3><p><small>" + L("Types this feature uses that others use too: a change here affects them.", "Tipos que esta funcionalidad usa y que también usan otras: un cambio acá las afecta.") + "</small></p>" + list(shared) : "") +
      "</section>";
  }

  // ---------- Ficha ----------
  // Without use cases or rules (in any brain): the same "write" request as Specifications, with its key.
  function noCases(f) {
    var nobody = cards.filter(function (x) { return idBase(x.id) === idBase(f.id); }).every(function (x) { return !(x.specs || []).length; });
    var request = nobody && PD ? PD.button({ type: "write", k: "write|" + idBase(f.id), et: L("Request use cases and specifications", "Pedir casos de uso y especificaciones") }) : "";
    return '<div class="sp-heading ft-request"><p class="notice">' + L("Nobody has written yet what can be done with this feature. The agent deduces it from the code and the tests; ", "Nadie escribió todavía qué se puede hacer con esta funcionalidad. Lo deduce el agente a partir del código y de los tests; ") +
      '<a href="#/specs">' + L("Specifications", "Especificaciones") + "</a>" + L(" has the same request for every feature.", " tiene el mismo pedido para todas.") + "</p>" + request + "</div>";
  }
  // What the feature already does and no use case names: tests that verify no rule, endpoints and screens no rule
  // reaches (core works it out, "loose"). Only when there are use cases to join it to: without any, noCases says it all.
  function outsideCases(f, listed, total) {
    var x = f.loose, SP = window.specsBrain, can = x && SP && SP.canLink && SP.canLink(f.id), out = "";
    var ask = can && PD ? PD.button({ type: "link", k: "link|" + f.id, et: L("Request linking them", "Pedir que los vincule") }) : "";
    var part = function (title, help, body) {
      var h = '<section class="cu-sec"><div class="sp-heading"><h2>' + title + "</h2>" + ask + "</div><p><small>" + help + "</small></p>" + body + "</section>";
      ask = "";
      return h;
    };
    var asks = ask ? L(" The agent joins each one to a rule, or says it is technical. It never creates use cases: what fits in none, it tells you.", " El agente vincula cada uno a una regla, o dice que es técnico. Nunca crea casos de uso: lo que no entra en ninguno, te lo informa.") : "";
    if (can && x.tests.length) {
      var by = {}, order = [];
      x.tests.forEach(function (t) { if (!by[t.file]) { by[t.file] = []; order.push(t.file); } by[t.file].push({ name: t.case, line: t.line, group: t.group }); });
      out += part(L("Tested, but in no use case (", "Se prueba, pero no está en ningún caso de uso (") + num(x.tests.length) + ")",
        L("These tests exist, but no rule names them: if one fails, nobody knows what stops being fulfilled.", "Estos tests existen, pero ninguna regla los nombra: si uno falla, no se sabe qué deja de cumplirse.") + asks,
        order.map(function (file, i) { return testFile({ file: file, cases: by[file] }, x.tests.length <= 12 || i === 0); }).join(""));
      asks = "";
    }
    if (can && x.entries.length) out += part(L("It exists in the code, but no use case names it (", "Existe en el código, pero ningún caso de uso lo nombra (") + num(x.entries.length) + ")",
      L("Endpoints and screens of this feature that no rule reaches.", "Endpoints y pantallas de esta funcionalidad a los que no llega ninguna regla.") + asks,
      '<ul class="list">' + x.entries.map(function (e) {
        return "<li>" + (e.kind === "screen" ? '<a href="#/p/' + encodeURIComponent(e.id) + '">' + esc(name(e.id)) + "</a>" : '<a href="#/n/' + encodeURIComponent(e.id) + '"><code>' + esc(name(e.id)) + "</code></a>") +
          (e.tests && !e.tests.length ? ' <span class="chip sp-notice" title="' + esc(L("No test of this feature imports its code.", "Ningún test de esta funcionalidad importa su código.")) + '">' + L("untested", "sin test") + "</span>" : "") +
          (e.evidence ? "<br><small><code>" + esc(short(f, e.evidence)) + "</code></small>" : "") + "</li>";
      }).join("") + "</ul>");
    var lines = [];
    if (can && total && !x.tests.length) {
      var other = x.elsewhere.length;
      lines.push(!other && !x.technical.length ? L(total === 1 ? "The only test of this feature already verifies a rule." : "The " + num(total) + " tests of this feature already verify a rule.", total === 1 ? "El único test de esta funcionalidad ya verifica una regla." : "Los " + num(total) + " tests de esta funcionalidad ya verifican una regla.")
        : L("No test of this feature is left to link.", "No queda ningún test de esta funcionalidad sin vincular."));
    }
    if (x && x.elsewhere.length) {
      var of = {};
      x.elsewhere.forEach(function (t) { of[t.feature] = (of[t.feature] || 0) + 1; });
      lines.push(L(plural(x.elsewhere.length, "test verifies", "tests verify") + " rules of another feature: ", plural(x.elsewhere.length, "test verifica", "tests verifican") + " reglas de otra funcionalidad: ") +
        Object.keys(of).sort().map(function (id) { return '<a href="#/f/' + encodeURIComponent(id) + '?tab=tests">' + esc(name(id)) + "</a> (" + num(of[id]) + ")"; }).join(", ") + ".");
    }
    if (can && x.unread.length) lines.push(L("What these endpoints run could not be read whole, so it isn't known whether a rule reaches them: ", "No se pudo leer entero qué ejecutan estos endpoints, así que no se sabe si una regla les llega: ") + x.unread.map(function (e) { return "<code>" + esc(name(e)) + "</code>"; }).join(", ") + ".");
    if (can && x.recompile) lines.push(L("Reindex to also see the screens no use case names.", "Reindexá para ver también las pantallas que ningún caso de uso nombra."));
    var folded = "";
    if (x && x.technical.length) folded += '<details class="tf"><summary>' + L("Technical, not a requirement (", "Técnico, no es un requisito (") + num(x.technical.length) + ')</summary><ul class="list">' +
      x.technical.map(function (t) { return "<li>" + esc(t.why) + "<br><small><code>" + esc(byId[t.ref] ? name(t.ref) : t.ref) + "</code></small></li>"; }).join("") + "</ul><p><small>" + L("The agent said so when it linked the rest. If one does matter, delete it from ", "Lo dijo el agente al vincular el resto. Si alguno sí importa, borralo de ") + "<code>technical</code>" + (byId[f.id].p ? L(" in ", " en ") + "<code>" + esc(byId[f.id].p) + "</code>" : "") + ".</small></p></details>";
    folded += listed;
    return out + '<section class="cu-sec">' + lines.map(function (l) { return '<p class="empty">' + l + "</p>"; }).join("") + folded + "</section>";
  }
  // A test file with its cases.
  function testFile(t, open) {
    var path = t.file.slice(t.file.indexOf(":") + 1);
    return '<details class="tf"' + (open ? " open" : "") + "><summary><code>" + esc(path) + "</code> <small>· " + plural(t.cases.length, L("case", "caso"), L("cases", "casos")) + (t.by === "imports" ? L(" · outside its code: it belongs here because this is the feature it imports the most", " · fuera de su código: es de esta porque es de la que más importa") : "") + "</small></summary>" +
      (t.cases.length ? '<ul class="list">' + t.cases.map(function (c) { return "<li>" + (c.group ? "<small>" + esc(c.group) + " ›</small> " : "") + esc(c.name) + " <small>L" + c.line + "</small></li>"; }).join("") + "</ul>" : "<p><small>" + L("It's a test, but its cases couldn't be read: it builds them at runtime or doesn't use a known framework.", "Es un test, pero no se le pudieron leer los casos: los arma al correr o no usa un framework conocido.") + "</small></p>") + "</details>";
  }
  function section(title, bodyContent) { return bodyContent ? "<section><h2>" + title + "</h2>" + bodyContent + "</section>" : ""; }
  function list(items) { return items.length ? '<ul class="list">' + items.join("") + "</ul>" : ""; }
  function card(id, tab) {
    var f = byCard[id], n = byId[id];
    if (!f || !n) return "<p>" + L("There's no feature ", "No existe la funcionalidad ") + "<code>" + esc(id) + '</code>. <a href="#/features">' + L("Back to the catalog", "Volver al catálogo") + "</a></p>";
    var sinceValue = function (v) { return D.edges.filter(function (e) { return e.s === id && e.v === v; }).map(function (e) { return e.h; }); };

    var consumes = f.uses.filter(function (u) { return u.endpoint; }).map(function (u) {
      var de = (owners[u.endpoint] || []).filter(function (x) { return x !== id; });
      return "<li><code>" + esc(name(u.endpoint)) + "</code><br><small>" + esc(name(u.to)) +
        (de.length ? " · " + de.map(function (x) { return esc(name(x)); }).join(", ") : "") +
        (u.times > 1 ? " · " + num(u.times) + L(" calls", " llamadas") : "") + " · <code>" + esc(u.evidence) + "</code></small></li>";
    });
    var exposes = f.exposes.map(function (e) {
      var la = (consumers[e] || []).filter(function (x) { return x !== id; });
      return "<li><code>" + esc(name(e)) + "</code>" + (la.length ? "<br><small>" + L("Used by: ", "La usan: ") + la.map(function (x) { return esc(name(x)); }).join(", ") + "</small>" : "") + "</li>";
    });
    var data = dataOf(f).map(function (d) {
      var que = [d.reads ? L("reads", "lee") : "", d.writes ? L("writes", "escribe") : ""].filter(Boolean).join(L(" and ", " y "));
      return "<li>" + esc(name(d.table)) + " <small>· " + que + (d.via ? L(" · through ", " · a través de ") + esc(name(d.via)) : "") + "</small></li>";
    });
    var externals = f.uses.filter(function (u) { return byId[u.to] && byId[u.to].t === "ext"; }).map(function (u) {
      return "<li>" + esc(name(u.to)) + " <small>· <code>" + esc(u.evidence) + "</code></small></li>";
    });
    var relation = (f.usesFeatures.length ? "<p><small>" + L("Uses", "Usa") + "</small><br>" + '<span class="chips">' + f.usesFeatures.map(chipFeat).join("") + "</span></p>" : "") +
      (f.usedBy.length ? "<p><small>" + L("Used by", "La usan") + "</small><br>" + '<span class="chips">' + f.usedBy.map(chipFeat).join("") + "</span></p>" : "");
    var team = sinceValue("belongs_to").map(function (t) { return "<li>" + esc(name(t)) + "</li>"; });
    var decisions = sinceValue("decided_by").map(function (d) { return "<li>" + esc(name(d)) + (byId[d] && byId[d].r ? "<br><small>" + esc(byId[d].r) + "</small>" : "") + "</li>"; });
    var code = f.code.map(function (c) { return "<li><code>" + esc(c) + "</code></li>"; });
    var bodyContent = markdown(f.body);
    // Tests: each file with its cases (the first ones in view, the rest folded). With no tests, it says so.
    var tests = f.tests || [], totalCases = 0;
    tests.forEach(function (t) { totalCases += t.cases.length; });
    var testsItem = tests.length
      ? "<p><small>" + L("What is tested of this feature today, as its tests name it. Click a file to see its cases.", "Lo que hoy se prueba de esta funcionalidad, tal como lo nombran sus tests. Tocá un archivo para ver sus casos.") + "</small></p>" +
        tests.slice().sort(function (a, b) { return b.cases.length - a.cases.length || (a.file < b.file ? -1 : 1); }).map(function (t) { return testFile(t); }).join("")
      : '<p class="notice">' + L("No tests found for this feature: no test file lives in its code or imports one of its files. If there are some and the index predates this version, they show up after you reindex.", "No se encontraron tests de esta funcionalidad: ningún archivo de test vive en su código ni importa un archivo suyo. Si los hay y el índice es anterior a esta versión, se ven al reindexar.") + "</p>";

    var PB = window.pieceBrain, on = /^(code|tests|trace|impact)$/.test(tab || "") && PB ? tab : "summary", cs = casesHtml([f], true);
    var head = crumbs([[L("Features", "Funcionalidades"), "#/features"], [n.n]]) +
      "<h1>" + esc(n.n) + "</h1>" + inBrains(f) +
      (pending(n.r) ? '<div class="sp-heading ft-request"><p class="subtitle pending">' + L("No description yet", "Sin descripción todavía") + "</p>" + button("f|" + id, L("Request description", "Pedir descripción")) + "</div>" : '<p class="subtitle">' + esc(n.r) + "</p>") +
      (PB ? PB.tabs("#/f/" + encodeURIComponent(id), on, [["summary", L("Summary", "Resumen")], ["code", L("Code", "Código"), num(f.files)], ["tests", L("Tests", "Pruebas"), num(totalCases)], ["trace", L("Trace", "Recorrido")], ["impact", L("Impact", "Impacto")]]) : "");
    var all = !PB, codeHtml = section(L("What it consumes (", "Qué consume (") + num(consumes.length) + ")", list(consumes)) +
      section(L("What it exposes (", "Qué expone (") + num(exposes.length) + ")", list(exposes)) +
      built(f);
    var codeSide = section(L("Code", "Código"), list(code) + "<p><small>" + plural(f.files, L("file", "archivo"), L("files", "archivos")) +
        (f.implement.length ? " · " + f.implement.map(function (s) { return esc(name(s)); }).join(", ") : "") + "</small></p>" +
        (n.p ? "<p><small>" + L("This card's text is edited in ", "El texto de esta ficha se edita en ") + "<code>" + esc(n.p) + "</code></small></p>" : ""));
    var testsPart = "<section><h2>Tests (" + (tests.length ? plural(totalCases, L("case", "caso"), L("cases", "casos")) + L(" in ", " en ") + plural(tests.length, L("file", "archivo"), L("files", "archivos")) : L("none", "ninguno")) + ")</h2>" + testsItem + "</section>";
    if (on === "trace") return head + PB.trace(id);
    if (on === "impact") return head + PB.impact(id);
    if (on === "code") return head + '<div class="card"><div class="text">' + (codeHtml || '<p class="notice">' + L("It neither consumes nor exposes endpoints, and no walk of its code is known.", "No consume ni expone endpoints, y no se conoce ningún recorrido de su código.") + "</p>") + "</div><div>" + codeSide + "</div></div>";
    if (on === "tests") {
      var every = tests.length ? '<details class="tf"><summary>' + L("All its tests (", "Todos sus tests (") + plural(totalCases, L("case", "caso"), L("cases", "casos")) + L(" in ", " en ") + plural(tests.length, L("file", "archivo"), L("files", "archivos")) + ")</summary>" + testsItem + "</details>" : testsItem;
      return head + '<div class="cu-body"><section class="cu-sec"><h2>' + L("Use cases", "Casos de uso") + '</h2><div id="ft-specs">' + noCases(f) + "</div></section>" + outsideCases(f, every, totalCases) + "</div>";
    }
    return head + '<div class="card"><div class="text">' +
      (bodyContent || '<p class="notice">' + L("The page has no text. Write what it is and how it's used in ", "La página no tiene texto. Escribí qué es y cómo se usa en ") + "<code>" + esc(n.p || "") + "</code>.</p>") +
      "<section><h2>" + L("Use cases (", "Casos de uso (") + num(cs ? casesOf([f]).cases.length : (f.cases || []).length) + ")</h2>" + ((f.specs || []).length
        ? ((f.cases || []).length ? cs || "<p>" + f.cases.map(function (c) { return esc(c.name); }).join(" · ") + "</p>" : "<p>" + (function (nr, ns) { return L("Not grouped into use cases yet: there are " + num(nr) + " written rules, " + num(ns) + " untested. ", "Todavía no están agrupadas en casos de uso: hay " + nr + " reglas escritas, " + ns + " sin test. "); })((f.specs || []).length, (f.specs || []).filter(function (e) { return !e.tests.length; }).length) + "</p>") + '<p><a href="#/specs/' + esc(f.id) + '">' + L("See whether they're met", "Ver si están cumplidos") + "</a></p>"
        : noCases(f)) + "</section>" +
      (window.screensBrain ? window.screensBrain.sectionCard(f) : "") +
      (all ? codeHtml + testsPart : "") +
      "</div><div>" +
      section(L("Related to", "Se relaciona con"), relation) +
      section(L("Data (", "Datos (") + num(data.length) + ")", list(data)) +
      section(L("External services", "Servicios externos"), list(externals)) +
      section(L("Team", "Equipo"), list(team)) +
      section(L("Decisions", "Decisiones"), list(decisions)) +
      (all ? codeSide : "") +
      '<p><a href="#/graph/' + encodeURIComponent(id) + '">' + L("See it on the 3D map →", "Verla en el mapa 3D →") + "</a></p>" +
      "</div></div>";
  }

  // Navigation between views is done by the viewer-map router.
  window.productBrain = {
    show: function (h, tab) { var m = /^\/f\/(.+)$/.exec(h); if (!m) { paintCatalog(); return; } root.innerHTML = card(m[1], tab); if (tab === "trace" && window.pieceBrain && byCard[m[1]]) window.pieceBrain.draw(m[1]); if (tab === "tests" && window.specsBrain && window.specsBrain.mount) window.specsBrain.mount(document.getElementById("ft-specs"), m[1]); },
    dataOf: dataOf,
    stepsHtml: stepsHtml,
    walks: walks,
    summaryWalk: summaryWalk,
    section: section,
    pending: pending
  };
})();
`;
