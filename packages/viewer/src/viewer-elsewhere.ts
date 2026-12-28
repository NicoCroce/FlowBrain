/**
 * In the header, next to whether the code changed: what the project has and this folder does not (dec. 435). The main branch
 * is ahead, with the button that brings it and indexes it; or someone is writing in another folder of the same repo. Each
 * one can be put away until it changes. Without a server it does not appear. Plain JavaScript inside `String.raw`: no
 * backticks or `${`.
 */
export const ELSEWHERE_HTML = `<span id="elsewhere" class="news" role="status"></span>`;

export const ELSEWHERE_CSS = `
#elsewhere .news-why { max-width: 60ch; overflow-wrap: anywhere; } #elsewhere .news-why.bad { color: var(--bad); } @media (max-width: 640px) { #elsewhere .button { min-height: 44px; } }
`;

export const ELSEWHERE_JS = String.raw`
(function () {
  "use strict";
  var ED = window.FLOWBRAIN_EDITING || null, box = document.getElementById("elsewhere");
  if (!ED || !ED.token || !box) return;
  var I = window.brainI18n, L = function (en, es) { return I && I.lang === "es" ? es : en; }, num = function (n) { return I && I.num ? I.num(n) : String(n); };
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }); };
  var pl = function (n, one, several, uno, varios) { return num(n) + " " + (n === 1 ? L(one, uno) : L(several, varios)); };
  // SURE: the one the person is about to bring. AWAY: what they put away, until it is another commit.
  var CLONES = [], SURE = "", BUSY = false, WHY = "", ASKING = false, DRAWN = "", SHOWN = 8, KEY = "flowbrain.elsewhere", AWAY = {};
  try { AWAY = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch (e) { AWAY = {}; }
  function call(path, body) {
    return fetch(path, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", "x-flowbrain-token": ED.token }, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error); return j; }); });
  }
  var some = function (fs) { return fs.slice(0, SHOWN).join("\n") + (fs.length > SHOWN ? "\n" + L("and " + num(fs.length - SHOWN) + " more", "y " + num(fs.length - SHOWN) + " más") : ""); };
  var button = function (act, k, text, cls, title) { return '<button type="button" class="button ' + cls + '" data-act="' + act + '" data-k="' + esc(k) + '"' + (title ? ' title="' + esc(title) + '" aria-label="' + esc(title) + '"' : "") + ">" + text + "</button>"; };
  var away = function (k) { return button("away", k, "✕", "quiet", L("Put away until it changes", "Ocultar hasta que cambie")); };
  // One line per thing, the first that was not put away of each kind: the header is no place for a list.
  function all() {
    var newer = [], folders = [];
    CLONES.forEach(function (c) {
      c.newer.forEach(function (n) { var k = "n|" + c.top + "|" + n.name + "|" + n.at; if (!AWAY[k]) newer.push({ k: k, c: c, n: n }); });
      c.folders.forEach(function (w) { var k = "f|" + w.path + "|" + w.head; if (!AWAY[k]) folders.push({ k: k, c: c, w: w }); });
    });
    return { newer: newer, folders: folders };
  }
  function whyNot(b) {
    var which = b.files.length ? '<span title="' + esc(some(b.files)) + '">' + esc(b.files[0]) + (b.files.length > 1 ? L(" and " + num(b.files.length - 1) + " more", " y " + num(b.files.length - 1) + " más") : "") + "</span>" : "";
    return b.why === "conflicts" ? L("They have conflicts to solve by hand in ", "Tienen conflictos para resolver a mano en ") + which
      : b.why === "uncommitted" ? L("To bring them, first commit your changes in ", "Para traerlos, antes commiteá tus cambios en ") + which
      : b.why === "staged" ? L("To bring them, first commit what is staged: ", "Para traerlos, antes commiteá lo que está preparado: ") + which
      : b.why === "halfway" ? L("There is a merge or a rebase halfway: finish it first", "Hay un merge o un rebase a medias: terminalo antes")
      : L("No branch is active in the folder: switch to one to bring them", "La carpeta no está en ninguna rama: pasate a una para traerlos");
  }
  function draw() {
    var a = all(), x = a.newer[0], f = a.folders[0], html = "";
    if (BUSY) html = '<span class="ap-spin" aria-hidden="true"></span><span class="news-why">' + L("Bringing it…", "Trayéndolo…") + "</span>";
    else {
      if (WHY) html += '<span class="news-why bad">' + esc(WHY) + "</span>";
      if (x) {
        var n = x.n, where = CLONES.length > 1 ? L(" in ", " en ") + esc(x.c.clone) : "";
        if (SURE === x.k) html += '<span class="news-why">' + L("They are merged into ", "Se unen a ") + "<b>" + esc(x.c.branch) + "</b>" + L(", in the folder ", ", en la carpeta ") + esc(x.c.clone) + ": " + pl(n.files.length, "code file", "code files", "archivo de código", "archivos de código") + ". " + L("Nothing is pushed.", "No se sube nada.") + (n.packages ? " " + L("The dependencies change: install them afterwards.", "Cambian las dependencias: instalalas después.") : "") + "</span>" +
          button("yes", x.k, L("Bring them", "Traerlos"), "pri") + button("no", x.k, L("Cancel", "Cancelar"), "");
        else html += '<span class="news-why" title="' + esc(L("Code files that are different there:", "Archivos de código que allá son distintos:") + "\n" + some(n.files) + (x.c.offline ? "\n\n" + L("The remote did not answer: there may be more.", "El remoto no respondió: puede haber más.") : "")) + '"><b>' + esc(n.name) + "</b> " + L("has ", "tiene ") + pl(n.commits, "commit", "commits", "commit", "commits") + (n.commits === 1 ? L(" that is not here", " que no está acá") : L(" that are not here", " que no están acá")) + where + (n.blocked ? ". " + whyNot(n.blocked) : "") + "</span>" +
          (n.blocked ? "" : button("sure", x.k, L("Bring and reindex", "Traer y reindexar"), "news-button")) + away(x.k);
      }
      if (f && !SURE) html += '<span class="news-why" title="' + esc(f.w.path + (f.w.branch ? "\n" + L("Branch: ", "Rama: ") + f.w.branch : "") + "\n" + some(f.w.files)) + '">' + L("There is code in ", "Hay código en ") + "<b>" + esc(f.w.name) + "</b>" + L(" that is not here: ", " que no está acá: ") + pl(f.w.files.length, "file", "files", "archivo", "archivos") + (a.folders.length > 1 ? L(" (and " + num(a.folders.length - 1) + " more folders)", " (y " + num(a.folders.length - 1) + (a.folders.length === 2 ? " carpeta más)" : " carpetas más)")) : "") + '</span><a class="button news-button" href="#/changes">' + L("See it", "Verlo") + "</a>" + away(f.k);
    }
    if (html !== DRAWN) { DRAWN = html; box.innerHTML = html; }
  }
  function ask() {
    if (document.hidden || BUSY || ASKING) return Promise.resolve();
    ASKING = true;
    return call("/api/elsewhere").then(function (r) { ASKING = false; if (BUSY) return; CLONES = r.clones || []; if (SURE && !all().newer.some(function (x) { return x.k === SURE; })) SURE = ""; draw(); }, function () { ASKING = false; /* closed or restarting: the next one says */ });
  }
  function bring(k) {
    var x = all().newer.filter(function (y) { return y.k === k; })[0];
    if (!x) return;
    BUSY = true; WHY = ""; SURE = ""; draw();
    call("/api/elsewhere/bring", { top: x.c.top, at: x.n.at }).then(function () {
      BUSY = false; CLONES = CLONES.map(function (c) { return c !== x.c ? c : Object.assign({}, c, { newer: c.newer.filter(function (n) { return n !== x.n; }) }); }); draw();
      if (window.staleBrain) return window.staleBrain.index();
    }).catch(function (e) { BUSY = false; WHY = e.message; draw(); });
  }
  box.addEventListener("click", function (ev) {
    var b = ev.target.closest ? ev.target.closest("[data-act]") : null, act = b && b.getAttribute("data-act"), k = b && b.getAttribute("data-k");
    if (!b) return;
    if (act === "yes") { bring(k); return; }
    WHY = "";
    if (act === "away") { AWAY[k] = 1; try { localStorage.setItem(KEY, JSON.stringify(AWAY)); } catch (e) { /* it comes back with the page */ } }
    SURE = act === "sure" ? k : "";
    draw();
  });
  if (I && I.onChange) I.onChange(draw);
  document.addEventListener("visibilitychange", ask);
  window.addEventListener("focus", ask);
  setInterval(ask, 60000);
  ask();
})();
`;
