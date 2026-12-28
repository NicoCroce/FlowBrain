/**
 * In the header of every screen: the code changed after it was indexed, so what is shown is from before, with the button
 * that indexes it again and leaves the person where they were (dec. 412). Once nobody writes for a minute it is indexed by
 * itself, unless they turned that off (dec. 436), and the page is reloaded only when nobody is using it. If someone else indexed it (an agent, the
 * terminal), it offers the new data instead. An index of an earlier FlowBrain, which reads less, is told too (dec. 418). It asks when the page opens, when the person comes back to it and every 20
 * seconds while it is in view. Without a server it does not appear. Plain JavaScript inside `String.raw`: no backticks or `${`.
 */
export const STALE_HTML = `<span id="stale" class="news" role="status"></span>`;

export const STALE_CSS = `
#stale .news-why { max-width: 46ch; overflow-wrap: anywhere; } #stale .news-why.bad { color: var(--bad); } #stale label { display: inline-flex; align-items: center; gap: 5px; color: var(--mid); font-size: 13px; white-space: nowrap; } @media (max-width: 640px) { #stale .news-button { min-height: 44px; } }
`;

export const STALE_JS = String.raw`
(function () {
  "use strict";
  var ED = window.FLOWBRAIN_EDITING || null, box = document.getElementById("stale"), PD = window.requestBrain;
  if (!ED || !ED.token || !box) return;
  var I = window.brainI18n, L = function (en, es) { return I && I.lang === "es" ? es : en; }, num = function (n) { return I && I.num ? I.num(n) : String(n); };
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }); };
  // NOW: the last answer. FRESH: the code was indexed again after this page. LAST: to know that whoever indexes has finished.
  var NOW = null, FRESH = false, BUSY = false, WHY = "", LAST = null, ASKING = false, SOON = 0, DRAWN = "", SHOWN = 8;
  // TRIED: what was already indexed by itself, also before a reload: if the code still counts as changed, it is not done over and over.
  var TRIED = "", TKEY = "flowbrain.stale.tried", USED = Date.now(), IDLE = 20000;
  try { TRIED = sessionStorage.getItem(TKEY) || ""; } catch (e) { /* only in this page */ }
  var idle = function () { return Date.now() - USED > IDLE; };
  ["pointerdown", "pointermove", "keydown", "wheel", "touchmove"].forEach(function (t) { document.addEventListener(t, function () { USED = Date.now(); }, { passive: true }); });
  function call(path, body) {
    return fetch(path, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", "x-flowbrain-token": ED.token }, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error); return j; }); });
  }
  var files = function () { return NOW ? [].concat.apply([], NOW.brains.map(function (b) { return b.files; })) : []; };
  // Indexed by an earlier FlowBrain: nothing changed in the code, and there is more to read in it.
  var isOld = function () { return !!NOW && NOW.brains.some(function (b) { return b.old; }); };
  function draw() {
    var fs = files(), n = fs.length, html = "";
    if (BUSY) html = '<span class="ap-spin" aria-hidden="true"></span><span class="news-why">' + L("Reindexing… it may take a few seconds.", "Reindexando… puede tardar unos segundos.") + "</span>";
    else if (WHY) html = '<span class="news-why bad">' + L("It could not be reindexed: ", "No se pudo reindexar: ") + esc(WHY) + '</span><button type="button" class="button news-button" data-stale="index">' + L("Try again", "Probar de nuevo") + "</button>";
    else if (n || isOld()) {
      var said = { edited: L("edited", "editado"), deleted: L("deleted", "borrado"), added: L("new", "nuevo") };
      var list = fs.slice(0, SHOWN).map(function (f) { return f.file.slice(f.file.indexOf(":") + 1) + " (" + said[f.state] + ")"; }).join("\n") + (n > SHOWN ? "\n" + L("and " + num(n - SHOWN) + " more", "y " + num(n - SHOWN) + " más") : "");
      var more = isOld() ? L("This version of FlowBrain reads more than the one that made this index.", "Esta versión de FlowBrain lee más que la que hizo este índice.") : "";
      html = !n ? '<span class="news-why" title="' + more + '">' + L("FlowBrain now reads more of your code", "FlowBrain ahora lee más de tu código") + "</span>" : '<span class="news-why" title="' + L("Changed since the last index:", "Cambiaron desde el último índice:") + "\n" + esc(list) + (more ? "\n\n" + more : "") + '">' + L("The code changed: ", "El código cambió: ") + num(n) + " " + (n === 1 ? L("file", "archivo") : L("files", "archivos")) + "</span>";
      html += '<button type="button" class="button news-button" data-stale="index" title="' + L("Reads the code again, without AI, and leaves you on this screen", "Lee el código de nuevo, sin IA, y te deja en esta pantalla") + '">' + L("Reindex", "Reindexar") + "</button>";
      if (n && typeof NOW.auto === "boolean") html += '<label title="' + L("When nobody has written for a minute it is indexed without asking, in every project. It uses no AI.", "Cuando nadie escribe durante un minuto se indexa sin preguntar, en todos los proyectos. No usa IA.") + '"><input type="checkbox" data-stale="auto"' + (NOW.auto ? " checked" : "") + "> " + L("By itself", "Solo") + "</label>";
    } else if (FRESH) html = '<span class="news-why">' + L("The project was reindexed", "El proyecto se reindexó") + '</span><button type="button" class="button news-button" data-stale="reload">' + L("See the new data", "Ver los datos nuevos") + "</button>";
    // Only when it says something else: a screen reader announces every change.
    if (html !== DRAWN) { DRAWN = html; box.innerHTML = html; }
  }
  function ask() {
    if (document.hidden || BUSY || ASKING) return;
    ASKING = true;
    call("/api/stale").then(function (r) {
      ASKING = false;
      if (BUSY) return;
      var moved = r.indexed !== ED.indexed;
      // Indexing writes in several steps: the new data is offered once two answers in a row are the same.
      if (moved && !FRESH && r.version !== LAST) { LAST = r.version; clearTimeout(SOON); SOON = setTimeout(ask, 3000); return; }
      FRESH = moved; NOW = r;
      if (WHY && TRIED && r.mark !== TRIED) WHY = "";
      if (r.auto && r.settled && !r.busy && !WHY && files().length && r.mark !== TRIED) {
        TRIED = r.mark;
        try { sessionStorage.setItem(TKEY, TRIED); } catch (e) { /* only in this page */ }
        index(true);
        return;
      }
      if (FRESH && !files().length && r.auto && !r.busy && idle() && !unsaved()) { reload(); return; }
      draw();
    }, function () { ASKING = false; /* closed or restarting: the next one says */ });
  }
  var reload = function () { if (PD && PD.reload) PD.reload(); else window.location.reload(); };
  // A reason or a note left half written: the new data waits until the person asks for it.
  var unsaved = function () { return [].some.call(document.querySelectorAll('textarea, input[type="text"]'), function (t) { return !t.readOnly && t.offsetParent && t.value !== t.defaultValue; }); };
  // alone: nobody asked for it, so the page of someone who is using it is not reloaded under their hands.
  function index(alone) {
    var names = NOW ? NOW.brains.map(function (b) { return b.brain; }) : [], errors = [];
    if (BUSY || !names.length) return;
    BUSY = true; WHY = ""; draw();
    names.reduce(function (p, name) { return p.then(function () { return call("/api/apply", { brain: name }); }).then(function (r) { errors = errors.concat(r.errors || []); }); }, Promise.resolve()).then(function () {
      if (!errors.length && (unsaved() || (alone && !idle()))) { BUSY = false; NOW = null; FRESH = true; draw(); return; }
      if (!errors.length) { reload(); return; }
      BUSY = false; WHY = errors.join("; "); draw();
    }, function (e) { BUSY = false; WHY = e.message; draw(); });
  }
  box.addEventListener("click", function (ev) {
    var b = ev.target.closest ? ev.target.closest("[data-stale]") : null;
    if (!b) return;
    var what = b.getAttribute("data-stale");
    if (what === "auto") {
      NOW.auto = !NOW.auto; TRIED = ""; draw();
      call("/api/stale/auto", { on: NOW.auto }).then(ask, function (e) { NOW.auto = !NOW.auto; WHY = e.message; draw(); });
    } else if (what === "index") index(); else reload();
  });
  // Whoever has just changed the code from here (viewer-elsewhere) has it indexed without another click.
  window.staleBrain = { index: function () { return call("/api/stale").then(function (r) { NOW = r; if (r.brains.length) index(); else draw(); }); } };
  if (I && I.onChange) I.onChange(draw);
  document.addEventListener("visibilitychange", ask);
  window.addEventListener("focus", ask);
  setInterval(ask, 20000);
  ask();
})();
`;
