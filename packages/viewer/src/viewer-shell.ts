import { attr, bilingual } from "./locale.js";

/**
 * What surrounds every screen: the side menu with what is pending in each one, the search of the whole project, the brain
 * that is followed, Home and the bar of the map. It sets `window.shellBrain`:
 * - `route(view, hash)`: the router tells it which screen is about to be drawn;
 * - `home()`: draws Home;
 * - `big(id, name)`: opens a trace that was embedded in a screen at full size, with the way back;
 * - `refresh()`: counts again what is pending.
 * A number in the menu is never a false zero: what could not be read says so. Plain JavaScript inside `String.raw`: no
 * backticks or `${`.
 */
const ICON = {
  home: "M4 11l8-7 8 7v9h-5v-6H9v6H4z",
  changes: "M6 8.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM6 8.5v7M6 20.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM18 20.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM18 15.5V9a3 3 0 0 0-3-3h-3M14 3.5L11.5 6 14 8.5",
  graph: "M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5",
  product: "M4 4h6.5v6.5H4zM13.5 4H20v6.5h-6.5zM4 13.5h6.5V20H4zM13.5 13.5H20V20h-6.5z",
  impact: "M12 13.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z",
  architecture: "M9 3.5h6v5H9zM3.5 15.5h6v5h-6zM14.5 15.5h6v5h-6zM12 8.5V12M6.5 15.5V12h11v3.5",
  specs: "M4 6l1.5 1.5L8 5M4 12l1.5 1.5L8 11M4 18l1.5 1.5L8 17M11.5 6H20M11.5 12H20M11.5 18H20",
  contracts: "M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4",
  fidelity: "M4.5 18a9 9 0 1 1 15 0M12 14l4-5M12 15a1 1 0 1 0 0-2 1 1 0 0 0 0 2z",
  unassigned: "M9 7H7a5 5 0 0 0 0 10h2M15 7h2a5 5 0 0 1 0 10h-2M12 4v3M12 17v3",
  drafts: "M4 20l1-4L16 5l3 3L8 19zM13.5 7.5l3 3",
};
const item = (view: keyof typeof ICON, href: string, en: string, es: string) =>
  `<a class="sb" href="${href}" data-view="${view}"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICON[view]}"></path></svg><span class="sb-name" ${bilingual(en, es)}</span><span class="sb-n" data-count="${view}"></span></a>`;

// The same drawing folds the menu from inside it and, on a narrow screen, opens it from the header.
const PANEL_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4.5h14a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 18V6A1.5 1.5 0 0 1 5 4.5zM9.5 4.5v15"></path></svg>';
export const MENU_OPENER = `<button type="button" id="menu-open" class="menu-icon" aria-controls="menu" ${attr("aria-label", "Open the menu", "Abrir el menú")}>${PANEL_ICON}</button>`;

/** The side menu: each option with its own icon, always the same one. */
export const MENU_HTML = `<nav id="menu" ${attr("aria-label", "Sections", "Secciones")}>
  <div class="sb-first"><button type="button" id="menu-btn" class="menu-icon" aria-controls="menu" aria-expanded="true">${PANEL_ICON}</button>${item("home", "#/", "Home", "Inicio")}${item("changes", "#/changes", "Changes", "Cambios")}</div>
  <div><p ${bilingual("Explore the system", "Explorar el sistema")}</p>${item("graph", "#/graph", "3D map", "Mapa 3D")}${item("product", "#/features", "Features", "Funcionalidades")}${item("impact", "#/impact", "Impact", "Impacto")}${item("architecture", "#/architecture", "Architecture", "Arquitectura")}</div>
  <div><p ${bilingual("What the AI understood", "Lo que entendió la IA")}</p>${item("specs", "#/specs", "Specifications", "Especificaciones")}${item("contracts", "#/contracts", "Contracts", "Contratos")}${item("fidelity", "#/fidelity", "Fidelity", "Fidelidad")}${item("unassigned", "#/unassigned", "Unassigned", "Sin asociar")}${item("drafts", "#/drafts", "Drafts", "Borradores")}</div>
</nav>`;

export const SHELL_CSS = `
.menu-icon { display: inline-flex; align-items: center; justify-content: center; width: 38px; height: 38px; padding: 0; border: 0; border-radius: 8px; background: none; color: #B4BBCB; cursor: pointer; } .menu-icon:hover { background: var(--hover); color: #FFFFFF; } #menu-open { display: none; }
#find-btn { flex: 1 1 200px; min-width: 0; max-width: 520px; min-height: 38px; margin: 0 auto; justify-content: space-between; color: var(--mid); font-size: 14px; font-weight: 500; }
#find-btn > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#find-btn kbd { flex: none; white-space: nowrap; font: 500 12px var(--sans); color: var(--soft); border: 1px solid var(--border2); border-radius: 6px; padding: 0 6px; line-height: 20px; }
#shell-brain, #shell-project { width: auto; max-width: 220px; min-height: 38px; } #shell-project { field-sizing: content; max-width: 180px; font-weight: 500; }
#menu { position: fixed; z-index: 4; top: var(--header-height, 59px); left: 0; bottom: 0; width: 236px; overflow-y: auto; padding: 16px 12px; background: var(--panel); border-right: 1px solid var(--border); }
.sb-first { position: relative; } .sb-first .sb:first-of-type { margin-right: 44px; } #menu-btn { position: absolute; top: 0; right: 0; }
#menu > div { padding-bottom: 18px; } #menu p { margin: 0; padding: 0 12px 6px; font-size: 13px; color: var(--mid); }
.sb { display: flex; align-items: center; gap: 10px; min-height: 38px; padding: 8px 12px; border-radius: 8px; color: #B4BBCB; text-decoration: none; font: 500 14px/1.35 var(--sans); }
.sb svg { flex: none; } .sb-name { flex: 1 1 auto; min-width: 0; }
.sb:hover { background: var(--hover); color: #FFFFFF; } .sb.active { background: var(--sel-bg); color: #FFFFFF; }
.sb-n { font: 600 12px var(--sans); color: var(--attention); font-variant-numeric: tabular-nums; white-space: nowrap; } .sb-n:empty { display: none; }
.sb-n.unread, .sb-n.na { color: var(--soft); font-weight: 500; } .sb-n.ok { color: var(--good); font-size: 14px; }
.sb-n.pill { display: inline-flex; align-items: center; justify-content: center; min-width: 22px; height: 22px; padding: 0 7px; border-radius: 999px; background: var(--attention); color: #0A0C11; }
@media (min-width: 901px) { body > .page, body > #app, body > #map-bar { margin-left: 61px; } body.with-menu > .page, body.with-menu > #app, body.with-menu > #map-bar { margin-left: 236px; }
  /* Folded, the menu is a strip of icons: what is pending, or that nothing is, becomes a dot and the name is the tooltip. */
  body:not(.with-menu) #menu { width: 61px; padding: 16px 11px; } body:not(.with-menu) #menu p { height: 1px; margin: 0 6px 12px; padding: 0; overflow: hidden; background: var(--border); color: transparent; }
  body:not(.with-menu) #menu-btn { position: static; } body:not(.with-menu) .sb-first .sb:first-of-type { margin: 6px 0 0; }
  body:not(.with-menu) .sb { position: relative; justify-content: center; padding: 8px 0; } body:not(.with-menu) .sb-name { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  body:not(.with-menu) .sb-n:not(:empty) { position: absolute; top: 6px; right: 5px; min-width: 0; width: 8px; height: 8px; padding: 0; border-radius: 50%; background: var(--attention); overflow: hidden; color: transparent; }
  body:not(.with-menu) .sb-n.ok:not(:empty) { background: var(--good); } body:not(.with-menu) .sb-n.na:not(:empty) { background: var(--soft); } }
@media (max-width: 900px) { #menu { display: none; } #menu-open { display: inline-flex; } body.with-menu #menu { display: block; width: min(300px, 100vw); box-shadow: 12px 0 32px rgba(0,0,0,.5); } #find-btn { order: 5; flex-basis: 100%; max-width: none; } #find-btn kbd { display: none; } }
@media (max-width: 640px) { #header { position: static; padding: 10px 14px; gap: 8px 10px; } .tabs .tab { flex: none; white-space: nowrap; } .page { padding: 20px 14px 56px; } .page h1 { font-size: 24px; } }
@media (pointer: coarse) { .sb, .btn, .button, .tab, #find-btn { min-height: 44px; } .menu-icon { width: 44px; height: 44px; } }

#map-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; min-height: 56px; padding: 8px 16px; border-bottom: 1px solid var(--border); background: var(--bg); }
#map-bar h1 { margin: 0; font-size: 18px; font-weight: 600; } #map-bar .from { color: var(--mid); font-size: 13px; } #map-bar #presets { margin-left: auto; }

#finder { position: fixed; inset: 0; z-index: 40; padding: calc(var(--header-height, 59px) + 4px) 16px 16px; background: rgba(5,6,9,.6); overflow-y: auto; }
.fi-box { max-width: 680px; margin: 0 auto; padding: 18px 20px; border: 1px solid #5A6580; border-radius: 12px; background: var(--card); box-shadow: 0 20px 60px rgba(0,0,0,.6); }
.fi-top { display: flex; gap: 10px; } .fi-top input { flex: 1; min-width: 0; font-size: 14px; }
.fi-box h2 { display: flex; align-items: baseline; gap: 8px; margin: 16px 0 4px; font: 600 14px/1.4 var(--sans); letter-spacing: 0; } .fi-box h2 small { color: var(--mid); font-weight: 400; } .fi-box h2 button { margin-left: auto; }
.fi-box ul { list-style: none; margin: 0; padding: 0; } .fi-box li { border-top: 1px solid var(--border); }
.fi-box li a { display: block; padding: 9px 4px; color: var(--text); text-decoration: none; overflow-wrap: anywhere; } .fi-box li a:hover, .fi-box li a:focus-visible { background: var(--hover); } .fi-box li b { font-weight: 600; } .fi-box li small { color: var(--mid); font-size: 13px; }
.linkish { padding: 4px 0; border: 0; background: none; color: var(--accent); font: 500 13px var(--sans); cursor: pointer; text-align: left; } .linkish:hover { text-decoration: underline; }

#home { display: flex; flex-direction: column; gap: 20px; }
#home.hidden { display: none; }
.ho-hero { position: relative; height: 400px; overflow: hidden; border: 1px solid var(--border); border-radius: 12px; background: var(--card); }
.ho-map { position: absolute; inset: 0; } .ho-txt { position: absolute; left: 20px; top: 18px; max-width: 320px; pointer-events: none; } .ho-txt p { margin: 4px 0 0; color: var(--mid); font-size: 13px; }
.ho-go { position: absolute; left: 20px; bottom: 18px; }
.ho-cols { display: flex; flex-wrap: wrap; gap: 20px; align-items: flex-start; }
.ho-card { min-width: 0; padding: 18px 20px; border: 1px solid var(--border); border-radius: 12px; background: var(--card); } .page .ho-card h2 { margin: 0 0 12px; }
.ho-card ul { list-style: none; margin: 0; padding: 0; }
.ho-li { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; justify-content: space-between; padding: 13px 0; border-top: 1px solid var(--border); }
.ho-li > div { flex: 1 1 260px; min-width: 0; } .ho-li b { font-weight: 600; } .ho-li p { margin: 0; color: var(--mid); font-size: 13px; } .ho-li a.open { display: block; flex: 1 1 100%; color: var(--text); text-decoration: none; } .ho-li a.open:hover b { color: var(--accent); }

/* The map drawn inside another screen: only the brains (Home) or one trace with its card. */
#app.hero, #app.solo { height: 100%; min-height: 0; margin: 0; }
#app.hero { display: block; } #app.hero .m3-center { height: 100%; }
#app.hero #m3-left, #app.hero #m3-left-btn, #app.hero #m3-border, #app.hero .m3-right, #app.hero .m3-bar, #app.hero .m3-guide, #app.hero #m3-handle,
#app.solo #m3-left, #app.solo #m3-left-btn, #app.solo #m3-border, #app.solo [data-action=tz-exit] { display: none !important; }
#app.solo, #app.solo.left-folded { grid-template-columns: minmax(0, 1fr) var(--right, clamp(340px, 34%, 480px)); }
.solo-box { height: 680px; overflow: hidden; border: 1px solid var(--border); border-radius: 12px; background: var(--bg); }
@media (max-width: 900px) { .solo-box { height: auto; } #app.solo, #app.solo.left-folded { grid-template-columns: 1fr; grid-template-rows: 60vh auto; height: auto; } #app.hero .m3-center { height: 400px; } }
`;

export const SHELL_JS = String.raw`
(function () {
  "use strict";
  var V = window.viewerBrain, D = V.D, byId = V.byId || {}, esc = V.esc;
  var home = document.getElementById("home"), menu = document.getElementById("menu"), body = document.body;
  if (!home || !menu) return;
  var L = function (en, es) { return window.brainI18n && window.brainI18n.lang === "es" ? es : en; };
  var num = function (n) { return Number(n).toLocaleString(window.brainI18n && window.brainI18n.lang === "es" ? "es" : "en"); };
  var pl = function (n, en1, en2, es1, es2) { return num(n) + " " + (n === 1 ? L(en1, es1) : L(en2, es2)); };
  var el = function (id) { return document.getElementById(id); };
  var ED = window.FLOWBRAIN_EDITING || null, CH = window.changesBrain || {};
  var BRAINS = D.brains || [], KEY = "flowbrain.menu";
  var narrow = function () { return !!(window.matchMedia && window.matchMedia("(max-width: 900px)").matches); };

  // ---------- The app that holds it, when this project is one of several ----------
  var APP = window.FLOWBRAIN_APP || null, pick = el("shell-project"), mark = el("mark");
  function paintProjects() {
    if (!APP || !pick) return;
    pick.classList.remove("hidden");
    pick.innerHTML = '<option value="/">' + L("All the projects", "Todos los proyectos") + "</option>" + APP.projects.map(function (p) { return '<option value="/p/' + esc(p.id) + '/" title="' + esc(p.path) + '"' + (p.id === APP.id ? " selected" : "") + ">" + esc(p.name) + "</option>"; }).join("") +
      '<option value="/#/project/' + esc(APP.id) + '">' + L("Manage this project…", "Administrar este proyecto…") + "</option>";
  }
  if (APP && pick) {
    pick.addEventListener("change", function () { var to = pick.value, name = pick.options[pick.selectedIndex].text; paintProjects(); if (to.indexOf("/p/") === 0) window.flowbrainOpening(L("Opening ", "Abriendo ") + name + "…"); window.location.href = to; });
    window.addEventListener("pageshow", function (ev) { if (ev.persisted) window.flowbrainOpening(null); });
    if (mark) { mark.setAttribute("href", "/"); mark.setAttribute("title", L("All the projects", "Todos los proyectos")); }
    paintProjects();
    if (window.brainI18n && window.brainI18n.onChange) window.brainI18n.onChange(paintProjects);
  }

  // ---------- The brain that is followed, in the whole viewer ----------
  var FB = window.filtersBrain, sel = el("shell-brain");
  var brain = function () { return FB.brain(); };
  var inBrain = function (c) { var b = brain(); return !b || !BRAINS[c] || BRAINS[c].name === b; };
  function paintBrains() {
    if (!sel) return;
    sel.classList.toggle("hidden", BRAINS.length < 2);
    sel.innerHTML = '<option value="">' + L("All the brains", "Todos los cerebros") + "</option>" + BRAINS.map(function (c) { return '<option value="' + esc(c.name) + '"' + (brain() === c.name ? " selected" : "") + ">" + esc(c.name) + "</option>"; }).join("");
  }
  function mapBrain() { var b = brain(), i = -1; BRAINS.forEach(function (c, j) { if (c.name === b) i = j; }); V.onlyBrain(i); }
  if (sel) sel.addEventListener("change", function () { FB.follow(sel.value); mapBrain(); if (window.brainI18n && window.brainI18n.repaint) window.brainI18n.repaint(); });
  // A screen's own brain filter is the same choice: the selector above says it too.
  FB.onBrain(function () { paintBrains(); mapBrain(); refresh(); });

  // ---------- What is pending ----------
  var sum = function (xs, f) { var n = 0; (xs || []).forEach(function (x) { n += f(x); }); return n; };
  function counts() {
    var dr = window.draftsBrain, drift = (D.drift || []).filter(function (d, i) { return inBrain(d.c === undefined ? i : d.c); });
    return {
      specs: sum(D.features, function (f) { return byId[f.id] && !inBrain(byId[f.id].c) ? 0 : (f.specs || []).filter(function (e) { return !e.tests.length && !e.manual; }).length; }),
      contracts: sum(drift, function (d) { return d.noEndpoint.length + d.noCalls.length + d.disputed.length + (d.fields ? d.fields.withDifferences : 0); }),
      fidelity: sum(D.fidelity ? D.fidelity.files : [], function (x) { return inBrain(x.c) && x.p < 100 ? 1 : 0; }),
      unassigned: sum(D.unassigned || [], function (x) { return inBrain(x.c) ? 1 : 0; }),
      architecture: window.architectureBrain ? window.architectureBrain.pending(inBrain) : 0,
      drafts: dr ? dr.howMany() : 0
    };
  }
  var WHAT = function () { return {
    specs: L("untested rules", "reglas sin test"), contracts: L("contracts that don't add up", "contratos sin cerrar"), fidelity: L("files with something not understood", "archivos con algo sin entender"),
    unassigned: L("files with no feature", "archivos sin asociar"), architecture: L("broken rules and import cycles", "reglas rotas y ciclos de imports"), drafts: L("drafts to review", "borradores por revisar") }; };
  // A zero is a check only if everything it speaks of could be looked at: if not, a dash says what is missing. "" is that it is not known yet.
  function zero(k) {
    var fo = BRAINS.length ? BRAINS.map(function (c, i) { return i; }).filter(inBrain) : [0];
    var has = function (xs) { var on = {}; (xs || []).forEach(function (x, i) { on[x.c === undefined ? i : x.c] = 1; }); return fo.length > 0 && fo.every(function (c) { return on[c]; }); };
    var ok = function (text) { return { ok: true, says: text }; }, no = function (text) { return { ok: false, says: text }; };
    if (k === "specs") {
      var fs = (D.features || []).filter(function (f) { return !byId[f.id] || inBrain(byId[f.id].c); }), bare = fs.filter(function (f) { return !(f.specs || []).length; }).length;
      var wrong = sum(fs, function (f) { return (f.specs || []).concat(f.cases || []).filter(function (e) { return e.problem; }).length; });
      if (!fs.length || bare === fs.length) return no(L("No rules written yet", "Todavía no hay reglas escritas"));
      if (bare) return no(pl(bare, "feature has no rules written", "features have no rules written", "funcionalidad no tiene reglas escritas", "funcionalidades no tienen reglas escritas"));
      if (wrong) return no(pl(wrong, "rule or use case is marked as wrong", "rules or use cases are marked as wrong", "regla o caso está marcado como mal", "reglas o casos están marcados como mal"));
      return ok(L("Every rule has a test, or a person checks it by hand", "Todas las reglas tienen un test, o una persona las prueba a mano"));
    }
    if (k === "drafts") {
      var dr = window.draftsBrain, st = dr && dr.state ? dr.state() : "none";
      return st === "read" ? ok(L("No drafts to review", "No hay borradores por revisar")) : st === "waiting" ? null : no(st === "failed" ? L("The drafts could not be read", "No se pudieron leer los borradores") : L("The drafts are only seen in the served viewer", "Los borradores solo se ven en el visor servido"));
    }
    var noIndex = L("Some brain has no code index: it can't be measured", "Hay cerebros sin índice de código: no se puede medir");
    if (k === "contracts") {
      if (!has(D.drift)) return no(noIndex);
      var blind = sum(D.drift, function (d) { return inBrain(d.c === undefined ? 0 : d.c) ? (d.ambiguous || []).length + sum(d.fields ? d.fields.notComparable : [], function (x) { return x.calls; }) : 0; });
      return ok(L("Every contract adds up", "Todos los contratos cierran") + (blind ? L("; " + pl(blind, "call", "calls", "", "") + " could not be compared", "; no se " + (blind === 1 ? "pudo" : "pudieron") + " comparar " + pl(blind, "", "", "llamada", "llamadas")) : ""));
    }
    if (!has(D.structure)) return no(noIndex);
    if (k === "architecture") {
      var part = (D.structure || []).filter(function (d) { return inBrain(d.c) && (d.old || Object.keys(d.blind || {}).length); }).length;
      return part ? no(L("The imports of some files could not be read", "No se pudieron leer los imports de algunos archivos")) : ok(L("No broken rules and no pending cycles", "Sin reglas rotas ni ciclos pendientes"));
    }
    if (k === "fidelity") return D.fidelity ? ok(L("Everything the index saw was followed to the end", "Todo lo que vio el índice se siguió hasta el final")) : no(noIndex);
    return D.unassigned ? ok(L("Every file has its feature", "Todos los archivos tienen su funcionalidad")) : no(noIndex);
  }
  function refresh() {
    var c = counts(), w = WHAT(), o = CH.open ? CH.open() : null;
    var put = function (k, text, title, cls) {
      var e = menu.querySelector('[data-count="' + k + '"]');
      if (!e) return;
      e.textContent = text; e.className = "sb-n" + (cls ? " " + cls : ""); e.title = title || "";
      // Read aloud, a check or a dash alone says nothing.
      if (cls === "ok" || cls === "na") { e.setAttribute("role", "img"); e.setAttribute("aria-label", title); } else { e.removeAttribute("role"); e.removeAttribute("aria-label"); }
    };
    Object.keys(c).forEach(function (k) {
      if (c[k]) return put(k, num(c[k]), num(c[k]) + " " + w[k]);
      var z = zero(k);
      put(k, z ? (z.ok ? "✓" : "—") : "", z ? z.says : "", z ? (z.ok ? "ok" : "na") : "");
    });
    // With pull requests that could not be read, nobody knows how many there are: it is said, not shown as none.
    if (o && o.prs) put("changes", num(o.prs) + (o.unread ? "+" : ""), pl(o.prs, "open pull request", "open pull requests", "PR abierto", "PRs abiertos") + (o.unread ? L("; some repositories could not be read", "; hay repositorios que no se pudieron leer") : ""), "pill");
    else put("changes", o && o.unread ? L("not read", "sin leer") : "", o && o.unread ? L("The pull requests could not be read: open Changes to see why", "No se pudieron leer los PRs: abrí Cambios para ver por qué") : "", "unread");
    labelMenu();
    if (!home.classList.contains("hidden")) paintTodo();
  }
  if (CH.watch) CH.watch(refresh);
  if (window.requestBrain && window.requestBrain.listen) window.requestBrain.listen(function () { refresh(); });

  // ---------- The menu ----------
  // What the button does now, and each option's name as its tooltip: folded, it is the only text.
  function labelMenu() {
    var on = body.classList.contains("with-menu"), b = el("menu-btn"), o = el("menu-open");
    if (b) { b.setAttribute("aria-expanded", String(on)); b.title = on ? L("Fold the menu", "Plegar el menú") : L("Unfold the menu", "Desplegar el menú"); b.setAttribute("aria-label", b.title); }
    if (o) o.setAttribute("aria-expanded", String(on));
    menu.querySelectorAll("a").forEach(function (a) {
      var n = a.querySelector(".sb-name"), c = a.querySelector(".sb-n");
      a.title = on || !n ? "" : n.textContent + (c && c.textContent ? ": " + (c.title || c.textContent) : "");
    });
  }
  function openMenu(on, keep) {
    body.classList.toggle("with-menu", on);
    labelMenu();
    if (!keep) { try { localStorage.setItem(KEY, on ? "open" : "closed"); } catch (e) { /* no storage */ } }
    if (V.refit) setTimeout(V.refit, 0);
  }
  var saved = null;
  try { saved = typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null; } catch (e) { /* no storage */ }
  openMenu(!narrow() && saved !== "closed", true);
  ["menu-btn", "menu-open"].forEach(function (id) { if (el(id)) el(id).addEventListener("click", function () { openMenu(!body.classList.contains("with-menu"), narrow()); }); });
  // Entering the map by the menu is not seeing a trace at full size.
  var FROMMENU = false;
  menu.addEventListener("click", function (ev) {
    var a = ev.target && ev.target.closest ? ev.target.closest("a") : null;
    if (!a) return;
    FROMMENU = true;
    if (narrow()) openMenu(false, true);
    // The same address does not change the hash: the screen is drawn again from the start.
    if (a.getAttribute("href") === location.hash && window.brainI18n && window.brainI18n.repaint) window.brainI18n.repaint();
  });

  // ---------- The bar of the map: a trace seen at full size goes back to its screen ----------
  var LAST = null, BACK = null, BIG = null;
  function mapBar() {
    var e = el("map-from");
    if (!e) return;
    e.innerHTML = BACK ? '<button type="button" class="btn" data-shell="back">← ' + L("Back to normal size", "Volver al tamaño normal") + '</button><span class="from">' + L("Trace of “" + esc(BACK.big) + "”, full size", "Recorrido de «" + esc(BACK.big) + "», en grande") + "</span>" : "<h1>" + L("3D map", "Mapa 3D") + "</h1>";
  }
  function route(view, h) {
    V.release();
    if (view === "graph") {
      if (FROMMENU) BACK = null;
      else if (LAST && LAST.view !== "graph") BACK = BIG ? { hash: LAST.hash, big: BIG } : null;
      mapBar();
      mapBrain();
    }
    if (el("map-bar")) el("map-bar").classList.toggle("hidden", view !== "graph");
    FROMMENU = false; BIG = null;
    LAST = { view: view, hash: location.hash };
    menu.querySelectorAll("a").forEach(function (a) { var on = a.getAttribute("data-view") === (/^\/n\//.test(h) ? "product" : view); a.classList.toggle("active", on); if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
    refresh();
  }
  function big(id, name) {
    BIG = name || (byId[id] ? byId[id].n : id);
    location.hash = "#/trace/" + encodeURIComponent(id);
  }

  // ---------- Home ----------
  var row = function (t, href) { return '<li class="ho-li"><div><b>' + t[0] + "</b><p>" + t[1] + '</p></div><a class="btn" href="' + href + '">' + t[2] + "</a></li>"; };
  function todo() {
    var c = counts(), w = WHAT(), o = CH.open ? CH.open() : null, out = [], open = L("Open", "Abrir");
    if (o && o.prs) out.push(row([L("Accept or review " + pl(o.prs, "open pull request", "open pull requests", "", ""), "Aceptar o revisar " + pl(o.prs, "", "", "PR abierto", "PRs abiertos")), esc(o.says) + (o.unread ? " " + L("Some repositories could not be read.", "Hay repositorios que no se pudieron leer.") : ""), L("See the PRs", "Ver los PRs")], "#/changes"));
    else if (o && o.unread) out.push(row([L("Read the pull requests", "Leer los PRs"), L("They could not be read, so it isn't known how many are waiting.", "No se pudieron leer, así que no se sabe cuántos esperan."), L("See why", "Ver por qué")], "#/changes"));
    if (o && o.current) out.push(row([esc(o.current.title), L("The branch you are on. ", "La rama en la que estás. ") + esc(o.current.why) + ".", L("Open the change", "Abrir el cambio")], esc(o.current.href)));
    [["specs", L("Cover rules with no test", "Cubrir reglas sin test")], ["contracts", L("Fix contracts", "Arreglar contratos")], ["fidelity", L("Complete what the AI didn't understand", "Completar lo que la IA no entendió")], ["unassigned", L("Assign files to a feature", "Asociar archivos")], ["drafts", L("Review drafts", "Revisar borradores")]].forEach(function (x) {
      if (c[x[0]]) out.push(row([x[1], num(c[x[0]]) + " " + w[x[0]] + ".", open], "#/" + x[0]));
    });
    if (o && o.loading) out.unshift('<li class="ho-li"><p role="status">' + L("Reading the repositories' changes…", "Leyendo los cambios de los repositorios…") + "</p></li>");
    if (o && o.error) out.unshift(row([L("Read the changes", "Leer los cambios"), esc(o.error), open], "#/changes"));
    if (!ED) out.push('<li class="ho-li"><p>' + L("This page is read-only, so the changes of the repositories are not here: open it with <code>flowbrain viewer --serve</code>.", "Esta página es de solo lectura, por eso no están los cambios de los repositorios: abrila con <code>flowbrain viewer --serve</code>.") + "</p></li>");
    return out.length ? "<ul>" + out.join("") + "</ul>" : '<p class="empty">' + L("Nothing is waiting for you.", "No te espera nada.") + "</p>";
  }
  function paintTodo() { var e = el("ho-todo"); if (e) e.innerHTML = todo(); }
  var ALL = false, SHOWN = 6;
  // The same feature in several brains is one for whoever uses the product.
  function products() {
    var by = {}, out = [];
    (D.features || []).forEach(function (f) {
      var n = byId[f.id];
      if (!n || !inBrain(n.c)) return;
      var k = n.n.toLowerCase(), x = by[k];
      if (!x) { x = by[k] = { id: f.id, name: n.n, text: "", cases: 0 }; out.push(x); }
      if (!x.text && n.r && !/^(Borrador|Draft):/.test(n.r)) x.text = n.r;
      x.cases += (f.cases || []).length;
    });
    return out.sort(function (a, b) { return b.cases - a.cases || (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1); });
  }
  function showHome() {
    var n = 0, links = (D.connections || []).length, svcs = (D.nodes || []).filter(function (x) { if (inBrain(x.c)) n++; return x.t === "svc" && inBrain(x.c); }).length, xs = products();
    var nb = brain() ? 1 : BRAINS.length;
    home.innerHTML = '<section class="ho-hero"><div class="ho-map" id="ho-map"></div><div class="ho-txt"><h1>' + L("Your system", "Tu sistema") + "</h1><p>" +
      [nb > 0 ? pl(nb, "brain", "brains", "cerebro", "cerebros") : "", svcs ? pl(svcs, "service", "services", "servicio", "servicios") : "", pl(n, "piece", "pieces", "pieza", "piezas")].filter(Boolean).join(", ") + (links && !brain() ? L(" and how they connect", " y cómo se conectan") : "") + ". " + L("Tap a neuron to see what's inside.", "Tocá una neurona para ver qué hay adentro.") +
      '</p></div><a class="btn pri ho-go" href="#/graph" data-shell="map">' + L("Explore the 3D map", "Explorar el mapa 3D") + "</a></section>" +
      '<div class="ho-cols"><section class="ho-card" style="flex:3 1 min(100%,440px)"><h2>' + L("Waiting for you", "Te espera a vos") + '</h2><div id="ho-todo">' + todo() + "</div></section>" +
      '<section class="ho-card" style="flex:2 1 min(100%,320px)"><h2>' + L("Enter through the product", "Entrar por el producto") + "</h2>" + (xs.length
        ? "<ul>" + (ALL ? xs : xs.slice(0, SHOWN)).map(function (x) { return '<li class="ho-li"><a class="open" href="#/f/' + encodeURIComponent(x.id) + '"><b>' + esc(x.name) + "</b><p>" + (x.text ? esc(x.text) : L("No description yet.", "Todavía sin descripción.")) + "</p></a></li>"; }).join("") + "</ul>" +
          (xs.length > SHOWN ? '<button type="button" class="linkish" data-shell="all">' + (ALL ? L("Show fewer", "Ver menos") : L("See the " + num(xs.length) + " features", "Ver las " + num(xs.length) + " funcionalidades")) + "</button>" : "")
        : '<p class="empty">' + L("No features deduced yet: run <code>/flowbrain-features</code> in the agent.", "Todavía no hay funcionalidades deducidas: corré <code>/flowbrain-features</code> en el agente.") + "</p>") + "</section></div>";
    mapBrain();
    V.embed(el("ho-map"), { mode: "hero", pick: function (id) { location.hash = "#/graph/" + encodeURIComponent(id); } });
    if (CH.peek) CH.peek();
  }

  // ---------- The search of the whole project ----------
  var finder = null, Q = "", FULL = {}, RETURN = null, PER = 6;
  var INDEX = null;
  function index() {
    if (INDEX) return INDEX;
    INDEX = [];
    var TT = {}, add = function (g, title, sub, href, more) { INDEX.push({ g: g, t: title, s: sub, h: href, x: (title + " " + sub + " " + (more || "")).toLowerCase() }); };
    (D.nodes || []).forEach(function (n) {
      var p = n.at && n.at.path ? String(n.at.path) : "", b = BRAINS.length > 1 && BRAINS[n.c] ? BRAINS[n.c].name : "";
      add(n.t, n.n, b, (n.t === "feat" ? "#/f/" : n.t === "screen" ? "#/p/" : "#/n/") + encodeURIComponent(n.id), p + " " + n.id);
    });
    (V.symbols || []).forEach(function (x) { add(x.t, x.n, String(x.file || ""), "#/impact/" + encodeURIComponent(x.id), ""); });
    var once = {};
    (D.features || []).forEach(function (f) {
      var P = window.specsBrain && window.specsBrain.product ? window.specsBrain.product(f.id) : null;
      (P ? P.cases : []).forEach(function (c) { if (!once[c.k]) { once[c.k] = true; add("case", c.name, byId[f.id] ? byId[f.id].n : "", "#/c/" + encodeURIComponent(c.k), c.who); } });
    });
    (D.features || []).forEach(function (f) { (f.specs || []).forEach(function (e) { add("rule", e.text, byId[f.id] ? byId[f.id].n : "", "#/specs/" + encodeURIComponent(f.id), e.files.join(" ")); }); });
    return INDEX;
  }
  var ORDER = ["change", "feat", "case", "rule", "screen", "hook", "endpoint", "svc", "class", "method", "function", "table", "queue", "ext", "file", "test"];
  function groupName(g) {
    if (g === "change") return L("Changes", "Cambios");
    if (g === "case") return L("Use cases", "Casos de uso");
    if (g === "rule") return L("Rules", "Reglas");
    return V.typeName ? V.typeName(g) : g;
  }
  function found() {
    var ws = Q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!ws.length) return "";
    var all = index().concat((CH.all ? CH.all() : []).map(function (c) { return { g: "change", t: c.title, s: c.sub, h: c.href, x: (c.title + " " + c.sub).toLowerCase() }; })), by = {}, names = [];
    all.forEach(function (x) { if (!ws.every(function (w) { return x.x.indexOf(w) >= 0; })) return; if (!by[x.g]) { by[x.g] = []; names.push(x.g); } by[x.g].push(x); });
    if (!names.length) return '<p class="empty" role="status">' + L("Nothing matches. Search by the name of a piece, a file or the text of a rule.", "Nada coincide con eso. Buscá por nombre de pieza, archivo o texto de una regla.") + "</p>";
    var place = function (g) { var i = ORDER.indexOf(g); return i < 0 ? 50 : i; };
    // What has it in the name goes before what only has it in the path.
    var weight = function (x) { var t = x.t.toLowerCase(); return t === ws.join(" ") ? 0 : t.indexOf(ws[0]) === 0 ? 1 : t.indexOf(ws[0]) >= 0 ? 2 : 3; };
    return names.sort(function (a, b) { return place(a) - place(b); }).map(function (g) {
      var xs = by[g].sort(function (a, b) { return weight(a) - weight(b) || a.t.length - b.t.length; }), vis = FULL[g] ? xs : xs.slice(0, PER);
      return "<section><h2>" + esc(groupName(g)) + " <small>" + (vis.length < xs.length ? L(num(vis.length) + " of " + num(xs.length), num(vis.length) + " de " + num(xs.length)) : num(xs.length)) + "</small>" + (vis.length < xs.length ? '<button type="button" class="linkish" data-shell="more" data-k="' + esc(g) + '">' + L("See all", "Ver todas") + "</button>" : "") + "</h2><ul>" +
        vis.map(function (x) { return '<li><a href="' + esc(x.h) + '"><b>' + esc(x.t) + "</b>" + (x.s ? "<small> · " + esc(x.s) + "</small>" : "") + "</a></li>"; }).join("") + "</ul></section>";
    }).join("");
  }
  function openFinder() {
    if (finder) return;
    RETURN = document.activeElement; FULL = {};
    if (CH.peek) CH.peek();
    finder = document.createElement("div");
    finder.id = "finder";
    finder.innerHTML = '<div class="fi-box" role="dialog" aria-modal="true" aria-label="' + L("Search", "Buscar") + '"><div class="fi-top"><input id="fi-q" type="search" autocomplete="off" aria-label="' + L("Search", "Buscar") + '" placeholder="' + L("Search a piece, rule, file or change", "Buscar una pieza, regla, archivo o cambio") + '" value="' + esc(Q) + '"><button type="button" class="btn" data-shell="close">' + L("Close", "Cerrar") + '</button></div><div id="fi-res">' + found() + "</div></div>";
    body.appendChild(finder);
    var q = el("fi-q"), wait = 0;
    q.focus(); q.select();
    q.addEventListener("input", function () { clearTimeout(wait); wait = setTimeout(function () { Q = q.value; FULL = {}; var r = el("fi-res"); if (r) r.innerHTML = found(); }, 80); });
    finder.addEventListener("click", function (ev) {
      if (ev.target === finder) return closeFinder();
      var b = ev.target.closest ? ev.target.closest("[data-shell]") : null;
      if (b && b.getAttribute("data-shell") === "close") return closeFinder();
      if (b && b.getAttribute("data-shell") === "more") { FULL[b.getAttribute("data-k")] = true; el("fi-res").innerHTML = found(); return; }
      if (ev.target.closest && ev.target.closest("a")) closeFinder(true);
    });
    finder.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape") { ev.preventDefault(); closeFinder(); return; }
      var fs = Array.prototype.slice.call(finder.querySelectorAll("input, button, a")), i = fs.indexOf(document.activeElement), links = Array.prototype.slice.call(finder.querySelectorAll("li a")), j = links.indexOf(document.activeElement);
      if (ev.key === "Tab" && fs.length) { if (ev.shiftKey && i <= 0) { ev.preventDefault(); fs[fs.length - 1].focus(); } else if (!ev.shiftKey && i === fs.length - 1) { ev.preventDefault(); fs[0].focus(); } }
      if (ev.key === "ArrowDown" && links.length) { ev.preventDefault(); links[Math.min(links.length - 1, j + 1)].focus(); }
      if (ev.key === "ArrowUp" && links.length) { ev.preventDefault(); if (j <= 0) q.focus(); else links[j - 1].focus(); }
      if (ev.key === "Enter" && document.activeElement === q && links.length) { ev.preventDefault(); Q = q.value; links[0].click(); }
    });
  }
  function closeFinder(left) {
    if (!finder) return;
    body.removeChild(finder); finder = null;
    if (!left && RETURN && RETURN.focus) RETURN.focus();
  }
  if (el("find-btn")) el("find-btn").addEventListener("click", openFinder);
  document.addEventListener("keydown", function (ev) { if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !ev.altKey && String(ev.key).toLowerCase() === "k") { ev.preventDefault(); openFinder(); } });

  document.addEventListener("click", function (ev) {
    var b = ev.target && ev.target.closest ? ev.target.closest("[data-shell]") : null, k = b ? b.getAttribute("data-shell") : "";
    if (k === "back" && BACK) { if (window.backBrain && window.backBrain.from() === BACK.hash) window.history.back(); else location.hash = BACK.hash || "#/"; }
    if (k === "map") FROMMENU = true;
    if (k === "all") { ALL = !ALL; showHome(); }
  });
  if (window.brainI18n && window.brainI18n.onChange) window.brainI18n.onChange(function () { INDEX = null; paintBrains(); refresh(); });
  paintBrains();
  refresh();
  if (CH.peek) CH.peek();
  window.shellBrain = { route: route, home: showHome, big: big, refresh: refresh };
})();
`;
