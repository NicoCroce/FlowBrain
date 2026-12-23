/**
 * The filter and statistics of the list screens (`window.filtersBrain`): a single component for Fidelity,
 * Specifications, Unassigned, Contracts, Impact and Navigation, edited in one place.
 *
 * Each screen builds it with its data: the items, the groups (buttons with their count), the search box, the
 * filter fields (selects or numbers) and the statistics panels. A panel counts the items that pass all the filters except
 * its own, and says so ("Over … · without applying the chosen brain, which is marked in its bar"): this way it reflects the list and
 * still works to choose another bar. Touching a bar switches its filter on; touching it again switches it off.
 *
 * The component does not listen to events: the screen passes it its own with `handle(ev, type)`, which says whether they were the filter's.
 * Ids: `<pre>-q` the search box, `<pre>-<field>` each field, `<pre>-charts` the statistics (when searching it repaints by itself,
 * without redoing the search box, so focus is not lost). Plain JavaScript inside `String.raw`: no backticks or `${`.
 */
export const FILTERS_JS = String.raw`
(function () {
  "use strict";
  var esc = function (s) { return window.viewerBrain.esc(s); };
  // Language (dec. 214): the text is built when painting. Without window.brainI18n (the tests), English.
  var isIs = function () { return !!(window.brainI18n && window.brainI18n.lang === "es"); };
  var L = function (en, es) { return isIs() ? es : en; };
  var num = function (n) { return Number(n).toLocaleString(isIs() ? "es" : "en"); };
  // A label of the configuration: text or a function that returns it when painting (so it follows the language change).
  var val = function (x) { return typeof x === "function" ? x() : x; };
  var plural = function (n, one, several) { return num(n) + " " + (n === 1 ? val(one) : val(several)); };
  var elem = function (id) { return document.getElementById(id); };
  var pct1 = function (n, total) { return total ? Math.round((1000 * n) / total) / 10 : 0; };

  // A statistics bar. pct: the length (0 to 100). set: the filters it switches on, as an object.
  function bar(pre, label, pct, detail, set, activeItem, color, title) {
    return '<button type="button" class="fd-bar' + (activeItem ? " on" : "") + '" data-fl="' + pre + '" data-fl-set="' + esc(JSON.stringify(set)) + '" aria-pressed="' + !!activeItem + '" title="' + esc(title || detail) + '">' +
      '<span class="fd-et">' + label + '</span><span class="fd-hint"><span class="fd-fill" style="width:' + Math.max(pct, pct > 0 ? 1.5 : 0) + "%;background:" + (color || "var(--primary)") + '"></span></span>' +
      '<span class="fd-val">' + esc(detail) + "</span></button>";
  }
  var figure = function (value, text, color, group, pre, on) {
    var go = group !== undefined && group !== null;
    return '<div class="fd-figure' + (go ? " sp-goto" : "") + '"' + (go ? ' role="button" tabindex="0" aria-pressed="' + !!on + '" data-fl="' + pre + '" data-group="' + esc(group) + '"' : "") + "><b" + (color ? ' style="color:' + color + '"' : "") + ">" + (typeof value === "number" ? num(value) : value) + "</b><span>" + text + "</span></div>";
  };

  /**
   * Language: the component translates nothing that belongs to the screen, it paints what it receives. The labels (unit, all,
   * find.ph, groups[].label/word/notePanels, fields[].label/all/own, panels[].title/noValue/none)
   * can be a text or a function that returns it: the function is evaluated when painting, so it follows the language change
   * without redoing the filter (e.g. unit: function () { return L(["case", "cases"], ["caso", "casos"]); }).
   * cfg = {
   *   pre, key (sessionStorage; without a key it is not saved), items: (except?) => [...] (except: the dimension a panel leaves out, for a screen that applies some filters while building its items), unit: ["caso", "casos"] (with "f" as a third element if feminine: "Ninguna pieza"; only counts in Spanish), all: "todos los casos",
   *   groups: [{ id, label, es(x), n?() , word?, noPanels?, hideEmpty? }]  (the first, id "", is "All"),
   *   buscar: { ph, texto(x) },
   *   fields: [{ id, label, of(x) → value or list, values?() → [[v, label, n]], labelOf?(v), all?, word?(v),
   *              type?: "number", initial?, min?, max?, dim?, test?(x, v), color?(v), only?: () => bool }],
   *   panels: [{ title, field, max?, order?: "count" | "fixed", noValue?: "no recommendation", none?, note?(xs) }  or  { title, except, html(xs, api) }],
   *   countItem?: (xs) → text ("12 use cases and 2 loose rules"), figures?: () → [[value, text, color, group]], actions?: () → html, onChange(all),
 *   status?: { the screen's own state that is saved and cleared with the filter, like the order }
   * }
   */
  // The charts are in view unless someone hides them: the same choice in every screen.
  var CHARTS = true, KEY_CHARTS = "flowbrain.charts";
  try { CHARTS = !(typeof localStorage !== "undefined" && localStorage.getItem(KEY_CHARTS) === "hidden"); } catch (e) { /* no storage */ }

  // ---------- The brain that is followed ----------
  // One choice for the whole viewer (the header's): each screen's "brain" field takes it, and choosing one in a screen changes
  // it everywhere. BRAIN is the name; a screen can keep it as a number, so it is looked up by its label.
  var BRAIN = "", TURN = 0, ONBRAIN = [], KEY_BRAIN = "flowbrain.brain";
  try { BRAIN = (typeof localStorage !== "undefined" && localStorage.getItem(KEY_BRAIN)) || ""; } catch (e) { /* no storage */ }
  function follow(name, quiet) {
    name = name || "";
    if (name && window.viewerBrain && window.viewerBrain.D && !(window.viewerBrain.D.brains || []).some(function (c) { return c.name === name; })) name = "";
    if (name === BRAIN) return;
    BRAIN = name; TURN++;
    try { if (typeof localStorage !== "undefined") localStorage.setItem(KEY_BRAIN, BRAIN); } catch (e) { /* no storage */ }
    if (quiet) ONBRAIN.forEach(function (f) { f(BRAIN); });
  }

  function create(cfg) {
    var pre = cfg.pre, fields = cfg.fields || [], groups = cfg.groups || [], panels = cfg.panels || [];
    // The unit is read when painting: it can change with the language.
    var unit = function () { return val(cfg.unit) || L(["item", "items"], ["elemento", "elementos"]); };
    // How many, in words: with countItem, the screen says it its own way ("12 use cases and 2 loose rules").
    var count = function (xs) { var u = unit(); return cfg.countItem ? cfg.countItem(xs) : plural(xs.length, u[0], u[1]); };
    var initial = function () { var s = { group: "", q: "" }, e = JSON.parse(JSON.stringify(cfg.status || {})); Object.keys(e).forEach(function (k) { s[k] = e[k]; }); fields.forEach(function (c) { s[c.id] = c.initial !== undefined ? c.initial : ""; }); return s; };
    var S = initial();
    var save = function () { if (!cfg.key) return; try { if (typeof sessionStorage !== "undefined") sessionStorage.setItem(cfg.key, JSON.stringify(S)); } catch (e) { /* sin almacenamiento */ } };
    if (cfg.key) {
      try {
        var previous = typeof sessionStorage !== "undefined" ? JSON.parse(sessionStorage.getItem(cfg.key) || "null") : null;
        if (previous) Object.keys(S).forEach(function (k) { if (previous[k] !== undefined && typeof previous[k] === typeof S[k]) S[k] = previous[k]; });
      } catch (e) { /* sin almacenamiento */ }
    }
    var groupOf = function (id) { for (var i = 0; i < groups.length; i++) if (groups[i].id === id) return groups[i]; return null; };
    var fieldOf = function (id) { for (var i = 0; i < fields.length; i++) if (fields[i].id === id) return fields[i]; return null; };
    if (!groupOf(S.group)) S.group = "";
    // The followed brain, taken the first time it is painted after changing.
    var seen = -1;
    function take() {
      if (seen === TURN) return;
      var c = fieldOf("brain");
      seen = TURN;
      if (!c) return;
      var v = "";
      if (BRAIN) optionsOf(c).forEach(function (o) { if (String(o[0]) === BRAIN || String(o[1]) === BRAIN) v = String(o[0]); });
      if (S.brain !== v) { S.brain = v; save(); }
    }
    function told() {
      var c = fieldOf("brain");
      if (!c || seen < 0 || !visible(c)) return;
      var name = S.brain === "" ? "" : labelOf(c, S.brain);
      if (name !== BRAIN) { follow(name, true); seen = TURN; }
    }
    var dimOf = function (c) { return c.dim || c.id; };
    var visible = function (c) { return !c.only || c.only(); };
    var placed = function (c) { var i = c.initial !== undefined ? c.initial : ""; return visible(c) && S[c.id] !== i; };
    var valuesOf = function (c, x) { var v = c.of(x); return Array.isArray(v) ? v.map(String) : v === undefined || v === null || v === "" ? [] : [String(v)]; };
    var labelOf = function (c, v) { return c.labelOf ? c.labelOf(v) : String(v); };
    var et = function (x) { return String(val(x.label) || ""); };
    var word = function (c) { return c.word ? c.word(S[c.id]) : et(c).toLowerCase() + " " + labelOf(c, S[c.id]); };

    // except: the dimension a panel does not apply to itself.
    function matches(x, except) {
      var g = groupOf(S.group);
      if (g && g.es && !(except && g.noPanels) && !g.es(x)) return false;
      for (var i = 0; i < fields.length; i++) {
        var c = fields[i];
        if (dimOf(c) === except || !placed(c)) continue;
        if (c.test ? !c.test(x, S[c.id]) : valuesOf(c, x).indexOf(String(S[c.id])) < 0) return false;
      }
      var q = S.q.trim().toLowerCase();
      if (q && cfg.find && cfg.find.text(x).toLowerCase().indexOf(q) < 0) return false;
      return true;
    }
    var filter = function (except) { take(); return cfg.items(except).filter(function (x) { return matches(x, except); }); };
    // What is set, in words: for the result line and to say why something ended up empty.
    function active(except) {
      take();
      var out = [], g = groupOf(S.group);
      if (g && g.id && !(except && g.noPanels)) out.push(val(g.word) || et(g).toLowerCase());
      fields.forEach(function (c) { if (dimOf(c) !== except && placed(c)) { var w = word(c); if (w && out.indexOf(w) < 0) out.push(w); } });
      if (S.q.trim()) out.push(L("text “" + S.q.trim() + "”", "texto «" + S.q.trim() + "»"));
      return out;
    }
    function optionsOf(c) {
      if (c.values) return c.values();
      var n = {};
      cfg.items().forEach(function (x) { valuesOf(c, x).forEach(function (v) { n[v] = (n[v] || 0) + 1; }); });
      return Object.keys(n).sort(function (a, b) { return c.orderByCount ? n[b] - n[a] || (a < b ? -1 : 1) : labelOf(c, a).localeCompare(labelOf(c, b), L("en", "es")); }).map(function (v) { return [v, labelOf(c, v), n[v]]; });
    }

    // ---------- Parts of the screen ----------
    function figures() {
      var cs = cfg.figures ? cfg.figures() : [];
      return cs.length ? '<div class="fd-figures">' + cs.map(function (x) { return figure(x[0], x[1], x[2], x[3], pre, x[3] && S.group === x[3]); }).join("") + "</div>" : "";
    }
    function htmlGroups() {
      if (groups.length < 2) return "";
      var xs = cfg.items();
      return '<div class="fd-groups" role="group" aria-label="' + L("What to show", "Qué ver") + '">' + groups.map(function (g) {
        var n = g.n ? g.n() : g.es ? xs.filter(g.es).length : xs.length;
        if (g.hideEmpty && !n && S.group !== g.id) return "";
        return '<button type="button" class="fd-group' + (S.group === g.id ? " on" : "") + '" data-fl="' + pre + '" data-group="' + esc(g.id) + '" aria-pressed="' + (S.group === g.id) + '">' + esc(et(g)) + " <small>" + num(n) + "</small></button>";
      }).join("") + "</div>";
    }
    function tools() {
      var action = cfg.actions ? cfg.actions() : "";
      if (panels.length) action += '<button type="button" class="btn" data-fl="' + pre + '" data-fl-charts="1" aria-expanded="' + CHARTS + '">' + (CHARTS ? L("Hide charts", "Ocultar gráficos") : L("Show charts", "Ver gráficos")) + "</button>";
      if (!cfg.find && !action) return "";
      return '<div class="fd-tools">' + (cfg.find ? '<input id="' + pre + '-q" type="search" placeholder="' + esc(val(cfg.find.ph)) + '" aria-label="' + L("Search", "Buscar") + '" autocomplete="off" value="' + esc(S.q) + '">' : "") + action + "</div>";
    }
    function control(c) {
      var id = pre + "-" + c.id;
      if (c.type === "number") return '<input id="' + id + '" type="number" min="' + c.min + '" max="' + c.max + '" step="1" value="' + esc(S[c.id]) + '">';
      return '<select id="' + id + '"><option value="">' + esc(val(c.all) || L("All", "Todos")) + "</option>" + optionsOf(c).map(function (v) {
        return '<option value="' + esc(v[0]) + '"' + (String(v[0]) === String(S[c.id]) ? " selected" : "") + ">" + esc(v[1]) + (v[2] !== undefined ? " (" + num(v[2]) + ")" : "") + "</option>";
      }).join("") + "</select>";
    }
    function filters() {
      var exists = fields.filter(function (c) { return visible(c) && (c.type === "number" || placed(c) || optionsOf(c).length > 1); });
      if (!exists.length) return "";
      return '<div class="fd-filters">' + exists.map(function (c) { return '<label class="fd-field" for="' + pre + "-" + c.id + '"><span class="lbl">' + esc(et(c)) + "</span>" + control(c) + "</label>"; }).join("") + "</div>";
    }
    // Over which set a panel is computed, in words, and which own filter it does not apply.
    function over(except, xs) {
      var fs = active(except), own = fields.filter(function (c) { return dimOf(c) === except && placed(c); });
      var g = groupOf(S.group);
      var ownItem = own.length ? val(own[0].own) || L("the " + et(own[0]).toLowerCase() + " filter", "el filtro de " + et(own[0]).toLowerCase()) : "";
      return '<p class="fd-over">' + L("Across ", "Sobre ") + (fs.length ? esc(fs.join(", ")) : esc(val(cfg.all) || L("everything", "todos"))) + " · " + count(xs) +
        (own.length ? L(" · ignoring " + esc(ownItem) + ", highlighted in its bar", " · sin aplicar " + esc(ownItem) + ", que se marca en su barra") : "") +
        (except && g && g.noPanels && g.notePanels ? " · " + esc(val(g.notePanels)) : "") + "</p>";
    }
    var remove = function () { return '<button type="button" class="button" data-fl="' + pre + '" data-fl-clean="1">' + L("Clear filters", "Quitar filtros") + "</button>"; };
    // "all the screens" → "No screen"; "all the files" → "No file".
    var none = function (u) { return u[2] === "f" || /^todas\b/.test(val(cfg.all) || "") ? "Ninguna " : "Ningún "; };
    var emptyPanel = function () { var u = unit(); return '<p class="fd-none">' + L("No " + esc(u[0]) + " matches the other filters. ", none(u) + esc(u[0]) + " coincide con los demás filtros. ") + remove() + "</p>"; };
    var api = {
      bar: function (label, pct, detail, set, activeItem, color, title) { return bar(pre, label, pct, detail, set, activeItem, color, title); },
      empty: emptyPanel, S: function () { return S; }, plural: plural
    };
    // A field's panel: one bar per value with its count. With many values, the ones with the most and the chosen one.
    function panelOfField(p, xs) {
      var c = fieldOf(p.field), n = {}, de = {}, order = [], u = unit();
      if (!xs.length) return emptyPanel();
      xs.forEach(function (x) { valuesOf(c, x).forEach(function (v) { if (n[v] === undefined) { n[v] = 0; de[v] = []; order.push(v); } n[v]++; de[v].push(x); }); });
      if (p.order === "fixed") { var fixed = optionsOf(c).map(function (v) { return String(v[0]); }); order = fixed.filter(function (v) { return n[v]; }); }
      else order.sort(function (a, b) { return n[b] - n[a] || labelOf(c, a).localeCompare(labelOf(c, b), L("en", "es")); });
      if (!order.length) return '<p class="fd-none">' + esc(val(p.none) || L("None of these " + u[1] + " has " + et(c).toLowerCase() + ".", (none(u) === "Ninguna " ? "Ninguna de estas " : "Ninguno de estos ") + u[1] + " tiene " + et(c).toLowerCase() + ".")) + "</p>";
      var max = p.max || 8, sel = String(S[c.id]), vis = order.slice(0, max);
      if (sel && order.indexOf(sel) >= max) vis.push(sel);
      var cap = 0; vis.forEach(function (v) { if (n[v] > cap) cap = n[v]; });
      var noValue = xs.filter(function (x) { return !valuesOf(c, x).length; }).length;
      return vis.map(function (v) {
        var set = {}; set[c.id] = v;
        return bar(pre, esc(labelOf(c, v)), (100 * n[v]) / cap, count(de[v]) + " · " + pct1(n[v], xs.length) + " %", set, sel === v, c.color ? c.color(v) : c.id === "brain" && window.viewerBrain.brainColor ? window.viewerBrain.brainColor(v) : "");
      }).join("") +
        (order.length > vis.length ? '<p class="fd-none">' + L("And " + plural(order.length - vis.length, "more value", "more values") + ": pick them in the “" + esc(et(c)) + "” filter.", "Y " + plural(order.length - vis.length, "valor más", "valores más") + ": elegilos en el filtro «" + esc(et(c)) + "».") + "</p>" : "") +
        (noValue && p.noValue ? '<p class="fd-none">' + plural(noValue, u[0], u[1]) + ": " + esc(val(p.noValue)) + "</p>" : "");
    }
    function charts() {
      if (!CHARTS) return "";
      var facts = panels.map(function (p) {
        if (p.only && !p.only()) return "";
        var except = p.except || (p.field ? dimOf(fieldOf(p.field)) : ""), xs = filter(except);
        if (p.field && !visible(fieldOf(p.field))) return "";
        var bodyContent = p.html ? p.html(xs, api) : panelOfField(p, xs);
        if (!bodyContent) return "";
        return "<section><h2>" + esc(val(p.title)) + "</h2>" + over(except, xs) + '<div class="fd-bars">' + bodyContent + "</div>" + (p.note ? p.note(xs) : "") + "</section>";
      }).join("");
      return facts ? '<div class="fd-charts">' + facts + "</div>" : "";
    }
    // Everything above the list: figures, groups, search box, filters and statistics.
    function html() { take(); return figures() + htmlGroups() + tools() + filters() + '<div id="' + pre + '-charts">' + charts() + "</div>"; }
    function paintCharts() { var g = elem(pre + "-charts"); if (g) g.innerHTML = charts(); }

    // The result line: how many match and with what, what the screen adds and "Clear filters".
    // xs: the list that remained (or how many there are).
    function result(xs, extra, buttons) {
      var a = active(), n = typeof xs === "number" ? xs : xs.length, u = unit();
      var says = typeof xs === "number" ? plural(n, u[0], u[1]) : count(xs);
      return '<div class="fd-head"><p class="subtitle">' + says + (a.length ? " " + (n === 1 ? L("matches", "coincide") : L("match", "coinciden")) + " (" + esc(a.join(", ")) + ")" : "") + (extra || "") + "</p>" +
        ((buttons || a.length) ? '<div class="fd-action">' + (buttons || "") + (a.length ? remove() : "") + "</div>" : "") + "</div>";
    }
    // Empty list: why (which filters) and how many there are in total, with the way out. total: the items or how many they are.
    function empty(total, unitTotal) {
      var a = active(), u = unit(), ut = val(unitTotal) || u;
      var exists = typeof total === "number" ? plural(total, ut[0], ut[1]) : count(total);
      if (!isIs()) return '<p class="notice">No ' + esc(u[0]) + " matches" + (a.length ? " " + esc(a.join(", ")) : "") + ". " + exists + " in total." + (a.length ? " " + remove() : "") + "</p>";
      var no = none(u);
      return '<p class="notice">' + no + esc(u[0]) + " coincide" + (a.length ? " con " + esc(a.join(", ")) : "") + ". Hay " + exists + " en total." +
        (a.length ? " " + remove() : "") + "</p>";
    }

    var change = function (all) { save(); told(); if (cfg.onChange) cfg.onChange(all); };
    function put(changes, all) { Object.keys(changes).forEach(function (k) { if (k in S) S[k] = changes[k]; }); change(all !== false); }
    // It is emptied on the same object: the screen can hold S = fl.S() by hand. quiet: without notifying the screen.
    function clear(silent) { var start = initial(); Object.keys(start).forEach(function (k) { S[k] = start[k]; }); if (silent) save(); else change(true); }
    var numero = function (c, v) { var n = parseInt(v, 10); return isNaN(n) ? c.initial : Math.min(c.max, Math.max(c.min, n)); };
    // The screen is repainted whole on filtering: with the keyboard, focus returns to the same control (not to the start).
    function refocus(b, attr, value) {
      if (typeof document === "undefined" || !document.querySelectorAll || !b || b.isConnected !== false) return;
      var xs = document.querySelectorAll("[data-fl]");
      for (var i = 0; i < xs.length; i++) if (xs[i].getAttribute("data-fl") === pre && xs[i].getAttribute(attr) === value && xs[i].focus) { xs[i].focus(); return; }
    }
    // The screen's events: true if they were the filter's (and were already handled).
    // type: "click", "change" or "input" (if absent, the event's).
    function handle(ev, type) {
      var t = ev.target || {};
      type = type || ev.type;
      if (type === "input") {
        if (t.id !== pre + "-q") return false;
        S.q = String(t.value || ""); save(); paintCharts(); if (cfg.onChange) cfg.onChange(false);
        return true;
      }
      if (type === "change") {
        var id = t.id || "";
        if (id.indexOf(pre + "-") !== 0) return false;
        var c = fieldOf(id.slice(pre.length + 1));
        if (!c) return false;
        if (c.type === "number") {
          S[c.id] = numero(c, t.value);
          // A range (from/to of the same dimension) is not crossed.
          fields.forEach(function (o) { if (o !== c && o.type === "number" && dimOf(o) === dimOf(c)) { if (o.initial > c.initial && S[o.id] < S[c.id]) S[o.id] = S[c.id]; if (o.initial < c.initial && S[o.id] > S[c.id]) S[o.id] = S[c.id]; } });
        } else S[c.id] = String(t.value || "");
        change(true);
        return true;
      }
      var b = t.closest ? t.closest("[data-fl]") : null;
      if (!b || b.getAttribute("data-fl") !== pre) return false;
      if (b.getAttribute("data-fl-charts")) { CHARTS = !CHARTS; try { if (typeof localStorage !== "undefined") localStorage.setItem(KEY_CHARTS, CHARTS ? "shown" : "hidden"); } catch (e) { /* no storage */ } change(true); refocus(b, "data-fl-charts", "1"); return true; }
      if (b.getAttribute("data-fl-clean")) { clear(false); return true; }
      var g = b.getAttribute("data-group");
      if (g !== null && g !== undefined) { S.group = S.group === g && g ? "" : g; change(true); refocus(b, "data-group", g); return true; }
      var set = b.getAttribute("data-fl-set");
      if (set) {
        var o = JSON.parse(set), ya = Object.keys(o).every(function (k) { return String(S[k]) === String(o[k]); });
        Object.keys(o).forEach(function (k) { var cc = fieldOf(k); S[k] = ya ? (cc && cc.initial !== undefined ? cc.initial : "") : o[k]; });
        change(true);
        refocus(b, "data-fl-set", set);
        return true;
      }
      return false;
    }

    return {
      S: function () { return S; }, matches: matches, filter: filter, active: active, html: html, charts: charts, paintCharts: paintCharts,
      result: result, empty: empty, handle: handle, put: put, clean: clear, save: save, bar: api.bar
    };
  }

  window.filtersBrain = { create: create, plural: plural, val: val, brain: function () { return BRAIN; }, follow: function (name) { follow(name, false); }, onBrain: function (f) { ONBRAIN.push(f); } };
})();
`;
