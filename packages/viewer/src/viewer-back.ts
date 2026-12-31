/**
 * The way back, in the header of every screen: one step of the browser's own history, saying where it leads ("Back to
 * Checkout · Tests"), and the screen opens at the height it was left. Each entry of the history carries, in its state, the
 * place it was reached from, so it outlives a reload. It sets `window.backBrain`: `enter(view, hash)`, which the router calls
 * with the screen about to be drawn, and `moved()`, when a screen rewrites its own address. An installed app has no
 * browser arrow: this is it. Plain JavaScript inside `String.raw`: no backticks or `${`.
 */
export const BACK_HTML = `<button type="button" id="back-btn" class="btn hidden"><span aria-hidden="true">←</span><span id="back-to"></span></button>`;

export const BACK_CSS = `
#back-btn { flex: 3 1 96px; min-width: 0; max-width: max-content; min-height: 38px; gap: 6px; } #back-btn.hidden { display: none; } #back-to { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.crumbs { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; margin-bottom: 14px; font-size: 13px; color: var(--mid); } .crumbs a { text-decoration: none; } .crumbs a:hover { text-decoration: underline; } .crumbs span { min-width: 0; max-width: 60ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
`;

/** The route to a screen, from its section: each step but the last one is a link. Goes inside a module that has `esc` and `L`. */
export const CRUMBS_JS = String.raw`
  // [[text, address], …, [text]]: the last one is where you are.
  function crumbs(steps) {
    return '<nav class="crumbs" aria-label="' + L("Route", "Ruta") + '">' + steps.map(function (s) { return s[1] ? '<a href="' + esc(s[1]) + '">' + esc(s[0]) + "</a>" : '<span aria-current="page" title="' + esc(s[0]) + '">' + esc(s[0]) + "</span>"; }).join('<i aria-hidden="true">›</i>') + "</nav>";
  }
`;

export const BACK_JS = String.raw`
(function () {
  "use strict";
  var V = window.viewerBrain || {}, byId = V.byId || {}, H = window.history, btn = document.getElementById("back-btn"), to = document.getElementById("back-to");
  if (!H || !H.replaceState || !btn || !to) return;
  var L = function (en, es) { return window.brainI18n && window.brainI18n.lang === "es" ? es : en; };
  // CUR: { i, p: the place it was reached from, y } of the entry in view; HERE: this place, as the next one will keep it.
  var CUR = null, HERE = null, SEQ = 0, WAIT = 0, TIMER = 0;
  try { H.scrollRestoration = "manual"; } catch (e) { /* the browser's own */ }

  var TABS = { code: ["Code", "Código"], tests: ["Tests", "Pruebas"], trace: ["Trace", "Recorrido"], impact: ["Impact", "Impacto"], map: ["Trace", "Recorrido"], dictionary: ["Dictionary", "Diccionario"], rules: ["Rules", "Reglas"], findings: ["Findings", "Hallazgos"] };
  function section(view) {
    var s = document.querySelector('#menu [data-view="' + view + '"] .sb-name');
    return s ? s.textContent : L("the previous screen", "la pantalla anterior");
  }
  // A place as its screen calls it. { h: address, v: section, n: the title of a change, which is read from the server }
  function name(p) {
    var h = p.h.replace(/^#/, ""), m, tab = "", n = "";
    try { h = decodeURIComponent(h); } catch (e) { /* as it is */ }
    if ((m = /\?tab=(\w+)$/.exec(h))) { tab = m[1]; h = h.slice(0, m.index); }
    if ((m = /^\/change\/.+?(?:\/(code|tests|map))?(?:\?.*)?$/.exec(h))) { tab = m[1] || ""; n = p.n || section("changes"); }
    else if (/^\/c\//.test(h)) n = window.caseBrain && window.caseBrain.name(h.slice(3)) || L("the use case", "el caso de uso");
    else if ((m = /^\/impact\/(.+?)(?:\/(?:affects|depends))?$/.exec(h)) && byId[m[1]]) { n = byId[m[1]].n; tab = "impact"; }
    else if ((m = /^\/(?:f|p|n)\/(.+)$/.exec(h)) && byId[m[1]]) n = byId[m[1]].n;
    else if ((m = /^\/architecture\/(\w+)$/.exec(h))) { n = section(p.v); tab = window.architectureBrain && window.architectureBrain.tab ? window.architectureBrain.tab(m[1]) : ""; }
    else n = /^\/screens/.test(h) ? L("Screens", "Pantallas") : /^\/code/.test(h) ? L("Code", "Código") : section(p.v);
    return n + (TABS[tab] ? " · " + L(TABS[tab][0], TABS[tab][1]) : "");
  }
  function paint() {
    var p = CUR && CUR.p;
    btn.classList.toggle("hidden", !p);
    if (!p) return;
    to.textContent = L("Back to ", "Volver a ") + name(p);
    btn.title = to.textContent;
    btn.setAttribute("aria-label", to.textContent);
  }
  function keep() { try { H.replaceState({ fb: CUR }, ""); } catch (e) { /* too many in a row: the next one keeps it */ } }

  // ---------- The height ----------
  function save() {
    clearTimeout(TIMER); TIMER = 0;
    if (!CUR || WAIT) return;
    var y = Math.round(window.scrollY || 0);
    if (y !== CUR.y) { CUR.y = y; keep(); }
  }
  function stop() { clearInterval(WAIT); WAIT = 0; }
  // What a screen reads from the server arrives later: it waits for the page to be long enough, unless the person moves first.
  function restore(y) {
    var since = Date.now(), tries = function () {
      var room = document.documentElement.scrollHeight - window.innerHeight >= y;
      if (room || Date.now() - since > 5000) { stop(); window.scrollTo(0, y); }
    };
    stop(); WAIT = setInterval(tries, 60);
    setTimeout(function () { if (WAIT) tries(); }, 0);
  }
  window.addEventListener("scroll", function () { if (!WAIT && !TIMER) TIMER = setTimeout(save, 200); }, { passive: true });
  ["wheel", "touchstart", "keydown", "pointerdown"].forEach(function (t) { window.addEventListener(t, stop, { passive: true, capture: true }); });
  // Before the click leads anywhere.
  document.addEventListener("click", save, true);

  function enter(view) {
    var s = H.state && H.state.fb, again = s && CUR && s.i === CUR.i;
    if (again) { HERE = { h: location.hash, v: view }; paint(); return; }
    clearTimeout(TIMER); TIMER = 0; stop();
    if (s) { CUR = s; if (s.y) restore(s.y); }
    else {
      if (HERE && /^#\/change\//.test(HERE.h) && window.changesBrain && window.changesBrain.title) HERE.n = window.changesBrain.title(HERE.h);
      CUR = { i: Date.now() + "-" + (++SEQ), p: HERE, y: 0 };
      keep();
    }
    HERE = { h: location.hash, v: view };
    paint();
  }
  btn.addEventListener("click", function () { H.back(); });
  window.backBrain = { enter: enter, moved: function () { if (HERE) HERE.h = location.hash; }, from: function () { return CUR && CUR.p ? CUR.p.h : ""; } };
})();
`;
