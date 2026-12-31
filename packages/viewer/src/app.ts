import { APP_CSS } from "./app-css.js";
import { BASE_CSS } from "./base-css.js";
import { attr, bilingual, LOCALE_JS, LOCALE_SWITCH, type Locale } from "./locale.js";

/**
 * The app (`flowbrain app`): the page with all the projects of a person. Each one opens the same viewer as always, at
 * `/p/<id>/`; here is the rest of what the terminal menu does. Everything comes from `/api/app/…` of its own server.
 * Routes: `#/` (projects), `#/import`, `#/project/<id>` and `#/settings`.
 */
const LOGO = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#9DB4FF" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="6" cy="7" r="2.2"></circle><circle cx="18" cy="6" r="1.6"></circle><circle cx="12" cy="17" r="3"></circle><path d="M7.8 8.4l2.6 6M16.8 7.2l-3.4 7.4M8.2 7l8.2-.8"></path></svg>';
const HEAD = '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="manifest" href="/manifest.webmanifest"><link rel="icon" type="image/svg+xml" href="/icon.svg"><link rel="apple-touch-icon" href="/icon.png"><meta name="theme-color" content="#0D1016">';

const json = (x: unknown) => JSON.stringify(x).replace(/</g, "\\u003c");

export function appHtml(o: { token: string; locale: Locale }): string {
  return `<!doctype html>
<html lang="en">
<head>${HEAD}
<title>FlowBrain</title>
<style>${BASE_CSS}${APP_CSS}</style>
</head>
<body>
<header id="header">
  <a class="mark" href="#/">${LOGO}FlowBrain</a>
  <div class="header-tools">
    <a class="button" id="ap-nav-projects" href="#/" ${bilingual("Projects", "Proyectos")}</a>
    <a class="button" id="ap-nav-settings" href="#/settings" ${bilingual("Settings", "Ajustes")}</a>
    ${LOCALE_SWITCH}
  </div>
</header>
<main class="page"><div id="ap-main"><div id="ap-error" class="ap-error" role="alert"></div><div id="ap-view"></div><div id="ap-job" aria-live="polite"></div></div></main>
<noscript ${bilingual("FlowBrain needs JavaScript.", "FlowBrain necesita JavaScript.")}</noscript>
<script>window.FLOWBRAIN_SERVER=${json(o)};try{if(!localStorage.getItem("flowbrain.locale"))localStorage.setItem("flowbrain.locale",window.FLOWBRAIN_SERVER.locale)}catch(e){}</script>
<script>${LOCALE_JS}</script>
<script>${OPENING_JS}${NEWS_JS}</script>
<script>${APP_JS}</script>
</body>
</html>
`;
}

/**
 * The viewer of a project, inside the app: its requests go to its own address and what this browser remembers of it does
 * not mix with the other projects' (they share the address of the app). The language and the sizes are the person's: shared.
 */
export function inAppHtml(html: string, app: { id: string; projects: Array<{ id: string; name: string; path: string }> }): string {
  const script = String.raw`(function(A){window.FLOWBRAIN_APP=A;var base="/p/"+A.id,f=window.fetch,SHARED=/^flowbrain(\.(locale|menu|agentWidth)$|-m3-)/;
window.fetch=function(u,o){return f.call(window,typeof u==="string"&&u.indexOf("/api/")===0&&u.indexOf("/api/app/")!==0&&u!=="/api/who"?base+u:u,o)};
["localStorage","sessionStorage"].forEach(function(n){try{var s=window[n],k=function(x){return SHARED.test(x)?x:A.id+":"+x};Object.defineProperty(window,n,{configurable:true,value:{getItem:function(x){return s.getItem(k(x))},setItem:function(x,v){s.setItem(k(x),v)},removeItem:function(x){s.removeItem(k(x))}}})}catch(e){}});
${OPENING_JS}${NEWS_JS}
A.projects.forEach(function(p){if(p.id===A.id)document.title=p.name+" · FlowBrain"});})`;
  return html.replace(/<title>[^<]*<\/title>/, () => `<title>FlowBrain</title><link rel="manifest" href="/manifest.webmanifest"><script>${script}(${json(app)});</script>`);
}

export const APP_MANIFEST = JSON.stringify({
  id: "/", name: "FlowBrain", short_name: "FlowBrain", start_url: "/", scope: "/", display: "standalone", background_color: "#0A0C11", theme_color: "#0D1016",
  icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any maskable" }, { src: "/icon.png", sizes: "512x512", type: "image/png", purpose: "any maskable" }],
});

/**
 * The installed window opens even if FlowBrain is not running: it says so and goes on by itself when it starts. Nothing
 * else is kept: every page comes from the server, so an update never shows an old screen.
 */
export const APP_WORKER = `
var OFF = ${JSON.stringify(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>FlowBrain</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0A0C11;color:#E6E8EE;font:16px/1.6 system-ui,sans-serif}main{max-width:460px;padding:24px}h1{font-size:24px;margin:0 0 8px}p{color:#A3ABBD;margin:0 0 14px}code{display:block;padding:12px 14px;border:1px solid #2A3142;border-radius:10px;background:#0D1016;color:#E6E8EE;font:14px ui-monospace,Menlo,monospace}</style></head><body><main id="m"></main><script>var es=false;try{es=localStorage.getItem("flowbrain.locale")==="es"}catch(e){}document.getElementById("m").innerHTML=es?"<h1>FlowBrain no está corriendo</h1><p>Abrí una terminal y escribí este comando. La ventana sigue sola cuando arranque.</p><code>flowbrain app</code><p style='margin-top:14px'>En Ajustes podés hacer que arranque con la computadora.</p>":"<h1>FlowBrain is not running</h1><p>Open a terminal and type this command. This window goes on by itself when it starts.</p><code>flowbrain app</code><p style='margin-top:14px'>In Settings you can make it start with the computer.</p>";setInterval(function(){fetch("/api/who",{cache:"no-store"}).then(function(r){if(r.ok)location.reload()},function(){})},2000)</script></body></html>`).replace(/</g, "\\u003c")};
self.addEventListener("install", function () { self.skipWaiting(); });
self.addEventListener("activate", function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener("fetch", function (e) {
  if (e.request.mode !== "navigate") return;
  e.respondWith(fetch(e.request.url, { cache: "no-store" }).catch(function () { return new Response(OFF, { headers: { "content-type": "text/html; charset=utf-8" } }); }));
});
`;

/** The notice over the page while another project opens: the browser keeps the old page until the new one arrives. */
export const OPENING_JS = String.raw`
window.flowbrainOpening = function (text) {
  var box = document.getElementById("opening");
  if (!text) { if (box) box.remove(); return; }
  if (!box) { box = document.createElement("div"); box.id = "opening"; box.setAttribute("role", "status"); document.body.appendChild(box); }
  box.innerHTML = '<span class="ap-spin" aria-hidden="true"></span><b></b>';
  box.lastChild.textContent = text;
};
`;

/**
 * In the header of every page of the app: FlowBrain changed and has to start again, or there is something newer to bring. It
 * asks every minute while the page is in view, and when the person comes back to it.
 */
const NEWS_JS = String.raw`
(function () {
  var NEWS = null, BUSY = false, WHY = "", box = null;
  var L = function (en, es) { return window.brainI18n && window.brainI18n.lang === "es" ? es : en; };
  var headers = function () { return { "content-type": "application/json", "x-flowbrain-token": (window.FLOWBRAIN_SERVER || window.FLOWBRAIN_EDITING || {}).token || "" }; };
  function draw() {
    var tools = document.querySelector(".header-tools");
    if (!tools) return;
    if (!box) { box = document.createElement("span"); box.className = "news"; box.setAttribute("role", "status"); box.addEventListener("click", click); tools.insertBefore(box, tools.firstChild); }
    var t = !NEWS ? null
      : NEWS.reload ? [L("Reload the page", "Recargar la página"), L("FlowBrain restarted: this page is from before.", "FlowBrain se reinició: esta página es de antes.")]
      : NEWS.restart ? [L("Restart to update", "Reiniciar para actualizar"), L("FlowBrain changed since it started. It takes a few seconds and this page comes back by itself.", "FlowBrain cambió desde que arrancó. Tarda unos segundos y esta página vuelve sola.")]
      : NEWS.update ? [NEWS.update === true ? L("Update available", "Hay una actualización") : L("Version ", "Versión ") + NEWS.update + L(" available", " disponible"), L("See it in Settings", "Verla en Ajustes")] : null;
    box.textContent = "";
    if (WHY) { var w = document.createElement("span"); w.className = "news-why"; w.textContent = WHY; box.appendChild(w); }
    if (!t) return;
    var b = document.createElement("button");
    b.type = "button"; b.className = "button news-button"; b.textContent = t[0]; b.title = t[1]; b.disabled = BUSY;
    box.appendChild(b);
  }
  function ask() {
    if (document.hidden || BUSY) return;
    fetch("/api/app/news", { headers: headers() }).then(function (r) { return r.status === 403 ? { reload: true } : r.ok ? r.json() : null; }).then(function (n) { if (n && !BUSY) { NEWS = n; draw(); } }, function () {});
  }
  function click(ev) {
    if (!ev.target.closest("button") || BUSY || !NEWS) return;
    if (NEWS.reload) return location.reload();
    if (!NEWS.restart) { location.href = "/#/settings"; return; }
    BUSY = true; WHY = ""; draw();
    var who = function () { return fetch("/api/who", { cache: "no-store" }).then(function (r) { return r.json(); }); }, since = Date.now();
    who().then(function (before) {
      return fetch("/api/app/leave", { method: "POST", headers: headers(), body: JSON.stringify({ how: "restart" }) }).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error); }); }).then(function () {
        window.flowbrainOpening(L("Restarting FlowBrain…", "Reiniciando FlowBrain…"));
        // Until it is another process: the one leaving still answers for a moment.
        (function back() {
          if (Date.now() - since > 30000) window.flowbrainOpening(L("It is taking too long. Run flowbrain app in a terminal.", "Está tardando demasiado. Corré flowbrain app en una terminal."));
          setTimeout(function () { who().then(function (now) { if (now.process !== before.process) location.reload(); else back(); }, back); }, 500);
        })();
      });
    }).catch(function (e) { BUSY = false; WHY = e.message; draw(); setTimeout(function () { WHY = ""; draw(); }, 8000); });
  }
  document.addEventListener("DOMContentLoaded", function () {
    if (window.brainI18n && window.brainI18n.onChange) window.brainI18n.onChange(draw);
    ask(); setInterval(ask, 60000);
    document.addEventListener("visibilitychange", ask);
    window.addEventListener("focus", ask);
  });
})();
`;

/** Plain JavaScript inside `String.raw`: no backticks or `${`. */
export const APP_JS = String.raw`
(function () {
  "use strict";
  var S = window.FLOWBRAIN_SERVER, I = window.brainI18n, L = I.L, num = I.num;
  var el = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s === null || s === undefined ? "" : s).replace(/[&<>"']/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }); };
  var enc = encodeURIComponent;
  var plural = function (n, en1, en2, es1, es2) { return num(n) + " " + (n === 1 ? L(en1, es1) : L(en2, es2)); };
  var view = el("ap-view"), jobBox = el("ap-job"), errorBox = el("ap-error");
  // What each screen knows. LAST: what is drawn, so an answer that says the same does not erase what is being typed.
  var LIST = null, PROJECT = null, FOLDER = null, FOUND = null, DETECTED = null, QUESTIONS = null, MACHINE = null, LAST = "", TIMER = null, SENDING = false;
  var SKIP = {}, SPLIT = true, FROM = "", FOLD = {}, FILTER = "", INSTALL = null;
  // PARTS: a repo with several applications inside goes separated. AGENT and MODEL: who does the analysis; the choice is kept.
  var PARTS = true, AGENT = "", MODEL = "";
  try { AGENT = localStorage.getItem("flowbrain.app.agent") || ""; MODEL = localStorage.getItem("flowbrain.app.model") || ""; } catch (e) { /* no storage */ }

  function call(path, body) {
    return fetch("/api/app/" + path, { method: body ? "POST" : "GET", headers: body ? { "content-type": "application/json", "x-flowbrain-token": S.token } : { "x-flowbrain-token": S.token }, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || r.status); return j; }); }, function () { throw new Error(L("FlowBrain is not answering. Is it still running?", "FlowBrain no responde. ¿Sigue corriendo?")); });
  }
  function showOpening(name) { window.flowbrainOpening(L("Opening ", "Abriendo ") + (name || L("the project", "el proyecto")) + "…"); }
  function hideOpening() { window.flowbrainOpening(null); }
  var fail = function (e) { errorBox.textContent = e ? e.message : ""; };
  // One thing at a time: a second click while the first is on its way does nothing.
  function send(path, body, then) {
    if (SENDING) return;
    SENDING = true; fail(null);
    call(path, body).then(function (r) { SENDING = false; then(r); }, function (e) { SENDING = false; fail(e); LAST = ""; load(); });
  }
  // What is being written or chosen stays when the screen is drawn again.
  function paint(html) {
    if (html === LAST) return;
    var kept = [], on = document.activeElement, at = on && on.id && view.contains(on) ? on.id : null, from = at && on.selectionStart;
    if (LAST) view.querySelectorAll("textarea[id], select[id], input[id]").forEach(function (x) { kept.push([x.id, x.value, x.checked, x.defaultValue]); });
    // The work in progress goes under the title, where it is seen without looking for it.
    var log = jobBox.querySelector("pre"), scrolled = log ? log.scrollTop : 0;
    LAST = html; view.innerHTML = html;
    (el("ap-slot") || view.parentNode).appendChild(jobBox);
    if (log) log.scrollTop = scrolled;
    kept.forEach(function (k) { var x = el(k[0]); if (!x) return; if (k[3] === undefined || k[1] !== k[3]) x.value = k[1]; if (k[2]) x.checked = true; });
    if (at && el(at)) { el(at).focus(); try { el(at).setSelectionRange(from, from); } catch (e) { /* not a text field */ } }
  }
  var route = function () { return location.hash.replace(/^#/, "") || "/"; };
  var projectOf = function () { var m = /^\/project\/([\w-]+)/.exec(route()); return m ? m[1] : null; };
  var button = function (action, text, more) { return '<button type="button" class="button' + (more && more.pri ? " pri" : "") + '" data-action="' + action + '"' + (more && more.k !== undefined ? ' data-k="' + esc(more.k) + '"' : "") + (more && more.off ? " disabled" : "") + ">" + text + "</button>"; };
  var spin = function (text) { return '<span class="ap-row"><span class="ap-spin" aria-hidden="true"></span>' + text + "</span>"; };

  // "today at 10:57", or the day.
  function when(ms) {
    var d = new Date(ms), lang = I.lang === "es" ? "es" : "en", hour = d.toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit" });
    return d.toDateString() === new Date().toDateString() ? L("today at ", "hoy a las ") + hour : d.toLocaleDateString(lang, { day: "numeric", month: "long" }) + L(" at ", " a las ") + hour;
  }

  // ---------- What is said of a project: the same words in the list and in its page ----------
  function stateOf(p) {
    var S2 = {
      missing: ["no", L("Folder not found", "No está la carpeta"), L("Its folder was moved or deleted. Import it again from where it is now, or take it off the list.", "Su carpeta se movió o se borró. Importalo de nuevo desde donde está ahora, o quitalo de la lista.")],
      broken: ["no", L("Can't be read", "No se puede leer"), esc(p.error)],
      unset: ["na", L("Not set up", "Sin configurar"), L("FlowBrain is not in this project yet: choose its repositories and it indexes them.", "FlowBrain todavía no está en este proyecto: elegí sus repositorios y los indexa.")],
      unindexed: ["missing", L("Not indexed", "Sin indexar"), L("Its code has not been read yet.", "Todavía no se leyó su código.")],
      outdated: ["missing", L("Older version", "Versión anterior"), L("It was prepared by an earlier FlowBrain: it needs updating to answer well.", "Lo preparó un FlowBrain anterior: hay que actualizarlo para que responda bien.")],
      unanalyzed: ["missing", L("Not analyzed", "Sin analizar"), L("The index is ready; the AI has not described its features and rules yet.", "El índice está listo; falta que la IA describa sus funcionalidades y reglas.")],
      stale: ["missing", L("New commits", "Commits nuevos"), (p.stale || []).map(function (x) {
        return (x.commits ? plural(x.commits, "new commit in ", "new commits in ", "commit nuevo en ", "commits nuevos en ") : L("Changes in ", "Cambios en ")) + esc(x.repo) + (x.indexed ? L(" since it was indexed, ", " desde que se indexó, ") + when(x.indexed) : "") + ".";
      }).join(" ")],
      questions: ["ok", L("Up to date", "Al día"), plural(p.questions, "question waits for your answer.", "questions wait for your answer.", "pregunta espera tu respuesta.", "preguntas esperan tu respuesta.")],
      ready: ["ok", L("Up to date", "Al día"), L("Index and analysis up to date.", "Índice y análisis al día.")],
    }[p.state];
    return { chip: '<span class="fd-state ' + S2[0] + '">' + S2[1] + "</span>", text: S2[2] };
  }
  var NAMES = function () { return { setup: L("Getting ready", "Preparando"), install: L("Setting up the project", "Configurando el proyecto"), configure: L("Updating the setup", "Actualizando la configuración"), reindex: L("Reindexing", "Reindexando"), status: L("Status", "Estado"), mcp: L("Connecting the agent", "Conectando el agente"), update: L("Updating FlowBrain", "Actualizando FlowBrain") }; };

  // ---------- Projects ----------
  function paintList() {
    var ps = LIST.projects.slice().sort(function (a, b) { return b.opened - a.opened || a.name.localeCompare(b.name); });
    var runs = {}; LIST.running.forEach(function (r) { if (r.project) runs[r.project] = r.kind; });
    var top = '<div class="ap-top"><div><h1>' + L("Your projects", "Tus proyectos") + '</h1><p class="subtitle">' + (ps.length ? plural(ps.length, "project with FlowBrain on this machine", "projects with FlowBrain on this machine", "proyecto con FlowBrain en esta máquina", "proyectos con FlowBrain en esta máquina") : L("All in one place, without starting FlowBrain in each one.", "Todos en un lugar, sin levantar FlowBrain en cada uno.")) + '</p></div>' + (ps.length ? '<a class="button pri" href="#/import">' + L("Import a project", "Importar un proyecto") + "</a>" : "") + "</div>";
    if (!ps.length) return paint(top + '<section class="ap-block"><h2>' + L("There are no projects yet", "Todavía no hay proyectos") + "</h2><p>" + L("Choose a folder. If it already has FlowBrain, it is added as it is; if not, FlowBrain sets it up. You can also look for all the ones inside a folder.", "Elegí una carpeta. Si ya tiene FlowBrain, se suma como está; si no, FlowBrain la configura. También podés buscar todos los que haya adentro de una carpeta.") + '</p><a class="button pri" href="#/import">' + L("Import a project", "Importar un proyecto") + "</a></section>");
    paint(top + (ps.length > 6 ? '<div class="ap-row" style="margin-bottom:16px"><input id="ap-filter" type="search" value="' + esc(FILTER) + '" placeholder="' + L("Search by name or folder", "Buscar por nombre o carpeta") + '" aria-label="' + L("Search a project", "Buscar un proyecto") + '"></div>' : "") + '<ul class="ap-grid">' + ps.map(function (p) {
      var s = stateOf(p), manage = "#/project/" + enc(p.id), open = "/p/" + enc(p.id) + "/";
      return '<li class="ap-card" data-name="' + esc((p.name + " " + p.path).toLowerCase()) + '"><div class="ap-row"><h2><a href="' + (p.viewer ? open : manage) + '">' + esc(p.name) + "</a></h2>" + (runs[p.id] ? '<span class="fd-state">' + spin(NAMES()[runs[p.id]]) + "</span>" : s.chip) + "</div><code>" + esc(p.path) + "</code><p>" + s.text + (p.brains.length ? " " + plural(p.brains.length, "brain", "brains", "cerebro", "cerebros") + ": " + p.brains.map(esc).join(", ") + "." : "") + '</p><div class="ap-row">' +
        (p.viewer && p.next ? '<a class="button pri" href="' + manage + '">' + (p.state === "outdated" ? L("Bring up to date", "Poner al día") : L("Finish setting up", "Terminar de configurar")) + '</a><a class="button" href="' + open + '">' + L("Open", "Abrir") + "</a>"
          : p.viewer ? '<a class="button pri" href="' + open + '">' + L("Open", "Abrir") + '</a><a class="button" href="' + manage + '">' + L("Manage", "Administrar") + "</a>" : '<a class="button pri" href="' + manage + '">' + (p.state === "unset" ? L("Set up", "Configurar") : L("Manage", "Administrar")) + "</a>") + "</div></li>";
    }).join("") + "</ul>" + '<p class="empty" id="ap-none" hidden>' + L("No project has that name.", "Ningún proyecto tiene ese nombre.") + "</p>");
    applyFilter();
  }
  function applyFilter() {
    var q = FILTER.trim().toLowerCase(), n = 0;
    view.querySelectorAll("[data-name]").forEach(function (li) { var on = li.getAttribute("data-name").indexOf(q) >= 0; li.classList.toggle("hidden", !on); if (on) n++; });
    var none = el("ap-none"); if (none) none.hidden = n > 0;
  }

  // ---------- Import ----------
  var FOLDER_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h6l2 2.5h10V19H3z"></path></svg>';
  function paintImport() {
    var f = FOLDER;
    paint('<a class="back" href="#/">← ' + L("Projects", "Proyectos") + "</a><h1>" + L("Import a project", "Importar un proyecto") + '</h1><p class="subtitle">' + L("Go to its folder: the one that holds the repository, or all of its repositories.", "Andá hasta su carpeta: la del repositorio, o la que tiene todos sus repositorios.") + "</p>" +
      (f ? '<section class="ap-block"><form class="ap-row" id="ap-go" style="margin-bottom:12px"><input class="ap-input mono" id="ap-path" value="' + esc(f.path) + '" aria-label="' + L("Folder", "Carpeta") + '" spellcheck="false" autocomplete="off"><button class="button">' + L("Go", "Ir") + "</button></form>" +
        '<ul class="ap-folders">' + (f.parent ? '<li><button type="button" data-action="folder" data-k="' + esc(f.parent) + '">' + FOLDER_ICON + "<span>.. " + L("(up)", "(subir)") + "</span></button></li>" : "") + f.folders.map(function (x) { return '<li><button type="button" data-action="folder" data-k="' + esc(x.path) + '">' + FOLDER_ICON + "<span>" + esc(x.name) + "</span>" + (x.flowbrain ? '<span class="fd-state ok">FlowBrain</span>' : "") + (x.repo ? '<span class="fd-state">git</span>' : "") + "</button></li>"; }).join("") + (f.folders.length ? "" : '<li style="padding:12px" class="empty">' + L("There are no folders inside.", "No hay carpetas adentro.") + "</li>") + "</ul>" +
        "<p>" + (f.flowbrain ? L("This folder already has FlowBrain: it is added as it is.", "Esta carpeta ya tiene FlowBrain: se suma como está.") : L("This folder doesn't have FlowBrain: it is added to the list and you choose what to index. Nothing is written until you confirm.", "Esta carpeta no tiene FlowBrain: se suma a la lista y elegís qué indexar. No se escribe nada hasta que confirmes.")) + '</p><div class="ap-row">' + button("import", f.flowbrain ? L("Import this folder", "Importar esta carpeta") : L("Set up this folder", "Configurar esta carpeta"), { pri: true, k: f.path }) + button("search", FOUND === "wait" ? spin(L("Searching…", "Buscando…")) : L("Search for projects inside", "Buscar proyectos acá adentro"), { off: FOUND === "wait" }) + "</div></section>" + foundHtml() : spin(L("Reading the folder…", "Leyendo la carpeta…"))));
  }
  function foundHtml() {
    if (!FOUND || FOUND === "wait") return "";
    var fresh = FOUND.found.filter(function (x) { return !x.listed; }), n = fresh.filter(function (x) { return !SKIP[x.path]; }).length;
    return '<section class="ap-block"><h2>' + plural(FOUND.found.length, "project with FlowBrain inside", "projects with FlowBrain inside", "proyecto con FlowBrain adentro", "proyectos con FlowBrain adentro") + "</h2>" + (FOUND.full ? "<p>" + L("The folder is too big and some subfolders were not searched: if one is missing, search from a folder closer to it.", "La carpeta es muy grande y algunas subcarpetas quedaron sin mirar: si falta alguno, buscá desde una carpeta más cercana.") + "</p>" : "") +
      (FOUND.found.length ? '<ul class="ap-list" style="margin-bottom:12px">' + FOUND.found.map(function (x) { return '<li><label class="ap-check"><input type="checkbox" data-skip="' + esc(x.path) + '"' + (x.listed || !SKIP[x.path] ? " checked" : "") + (x.listed ? " disabled" : "") + "><span><code>" + esc(x.path) + "</code></span></label>" + (x.listed ? '<span class="empty">' + L("Already in the list", "Ya está en la lista") + "</span>" : "") + "</li>"; }).join("") + "</ul>" + (fresh.length ? button("import-found", L("Import ", "Importar ") + num(n), { pri: true, off: !n }) : "") : "") + "</section>";
  }
  function goFolder(path) { FOUND = null; SKIP = {}; call("folder" + (path ? "?path=" + enc(path) : "")).then(function (f) { fail(null); FOLDER = f; if (route() === "/import") paintImport(); }, fail); }

  // ---------- One project ----------
  // The repositories to choose from: the ones found or, when the only one is a workspace, the applications inside it.
  var inWorkspace = function () { return !!(DETECTED && DETECTED.parts && DETECTED.parts.length && PARTS); };
  var repos = function () { return !DETECTED ? [] : inWorkspace() ? DETECTED.parts : DETECTED.repos; };
  var picked = function () { return repos().filter(function (r) { return !SKIP[r.path]; }); };
  function reposHtml() {
    if (!DETECTED) return spin(L("Looking for repositories…", "Buscando repositorios…"));
    var rs = repos(), n = picked().length, many = n > DETECTED.max;
    var where = '<details data-fold="where"' + (FOLD.where || !rs.length ? " open" : "") + '><summary>' + L("They are in another folder", "Están en otra carpeta") + '</summary><form class="ap-row" id="ap-from" style="margin-top:8px"><input class="ap-input mono" id="ap-from-path" value="' + esc(DETECTED.folder) + '" aria-label="' + L("Folder with the repositories", "Carpeta de los repositorios") + '" spellcheck="false" autocomplete="off"><button class="button">' + L("Look here", "Buscar acá") + "</button></form></details>";
    if (!rs.length) return "<p>" + L("There is no code here. FlowBrain is built on code that already exists: if the repositories are in another folder, write it.", "Acá no hay código. FlowBrain se arma sobre código que ya existe: si los repositorios están en otra carpeta, escribila.") + "</p>" + where;
    return (DETECTED.parts && DETECTED.parts.length ? '<p>' + (PARTS ? L("It is one repository with several applications inside: each one is a map of its own, joined with the others.", "Es un repositorio con varias aplicaciones adentro: cada una es un mapa propio, unido con los demás.") : L("The whole repository goes as one.", "El repositorio entero va como uno solo.")) + ' <button type="button" class="linkish" data-action="parts">' + (PARTS ? L("Take it as only one", "Tomarlo como uno solo") : L("Separate its applications", "Separar sus aplicaciones")) + "</button></p>" : "") +
      '<ul class="ap-list">' + rs.map(function (r) {
      var tech = r.stack.concat(r.languages.length ? r.languages : r.extensions.slice(0, 3)).filter(function (x, i, a) { return a.indexOf(x) === i; });
      var has = [r.endpoints && num(r.endpoints) + " endpoints", r.screens && plural(r.screens, "screen", "screens", "pantalla", "pantallas"), r.tables && plural(r.tables, "table", "tables", "tabla", "tablas")].filter(Boolean);
      return '<li><label class="ap-check"><input type="checkbox" data-skip="' + esc(r.path) + '"' + (SKIP[r.path] ? "" : " checked") + "><span><b>" + esc(r.name) + "</b><small>" + (tech.length ? tech.map(esc).join(", ") : L("no recognized code", "sin código reconocido")) + (has.length ? " · " + has.join(", ") : "") + "</small></span></label></li>";
    }).join("") + "</ul>" +
      (n > 1 && !inWorkspace() ? (many ? "<p>" + L("There are more than " + DETECTED.max + " repositories: they all go in one brain. You can group them later in .flowbrain/flowbrain.yaml.", "Son más de " + DETECTED.max + " repositorios: van todos en un cerebro. Después se pueden agrupar en .flowbrain/flowbrain.yaml.") + "</p>"
        : '<div class="ap-row"><label class="ap-check"><input type="radio" name="ap-split" value="1"' + (SPLIT ? " checked" : "") + "><span>" + L("One map per repository", "Un mapa por repositorio") + '<small class="empty">' + L("each one is a service: a front end, an API", "cada uno es un servicio: un front, una API") + '</small></span></label><label class="ap-check"><input type="radio" name="ap-split" value=""' + (SPLIT ? "" : " checked") + "><span>" + L("All in one", "Todos en uno") + '<small class="empty">' + L("they are parts of the same thing", "son partes de lo mismo") + "</small></span></label></div>") : "") + where;
  }
  // ---------- Who does the analysis ----------
  var agentOf = function (p) { return p.agents.filter(function (a) { return a.id === AGENT; })[0] || p.agents[0] || null; };
  function whoHtml(p) {
    var a = agentOf(p);
    if (!a) return "";
    var ms = a.models || [], m = ms.some(function (x) { return x.id === MODEL; }) ? MODEL : (ms[0] || {}).id;
    return '<div class="ap-row ap-who"><label>' + L("Agent", "Agente") + ' <select data-who="agent">' + p.agents.map(function (x) { return '<option value="' + esc(x.id) + '"' + (x === a ? " selected" : "") + ">" + esc(x.name) + "</option>"; }).join("") + "</select></label>" +
      (ms.length ? "<label>" + L("Model", "Modelo") + ' <select data-who="model">' + ms.map(function (x, i) { return '<option value="' + esc(x.id) + '"' + (x.id === m ? " selected" : "") + ">" + esc(x.name) + (i ? "" : L(" (recommended)", " (recomendado)")) + "</option>"; }).join("") + "</select></label>"
        : "<small>" + L("It uses the model you have chosen in " + esc(a.name) + ".", "Usa el modelo que tengas elegido en " + esc(a.name) + ".") + "</small>") + "</div>";
  }
  function whoSent(p) { var a = agentOf(p); if (!a) return {}; var ms = a.models || []; return ms.length ? { agent: a.id, model: ms.some(function (x) { return x.id === MODEL; }) ? MODEL : ms[0].id } : { agent: a.id }; }

  // ---------- The setup, step by step: what is done, what is being done and what is left ----------
  function ago(ms) { var m = Math.max(0, Math.round((Date.now() - ms) / 60000)); return m < 1 ? L("just now", "recién") : m < 60 ? L(m + " min ago", "hace " + m + " min") : when(ms); }
  var underWay = function (p) { return !!(p.analysis && p.analysis.opened && !p.analysis.stopped && !p.analysis.finished); };
  var working = function () { return (PROJECT.jobs || []).filter(function (j) { return j.kind === "setup"; })[0]; };
  var pending = function (p) { return !p.setup || !p.setup.repos || !p.setup.index || !p.setup.analysis || !p.setup.machine; };
  function guideHtml(p) {
    var j = working(), on = j && j.status === "running", d = p.setup, a = agentOf(p), run = active(), way = underWay(p), old = p.state === "outdated";
    // While it installs, the registry appears first and the index comes after.
    var step = j && (j.step === "repos" && d.repos ? "index" : j.step), failed = j && j.status === "failure" ? step : null;
    var connected = a ? a.connected : d.agent;
    var rows = [
      { k: "machine", t: L("This computer", "Esta computadora"), ok: d.machine, x: L("FlowBrain's command and its hooks for Claude Code.", "El comando de FlowBrain y sus hooks para Claude Code.") },
      { k: "repos", t: L("Repositories", "Repositorios"), ok: d.repos, x: d.repos ? plural(p.brains.length, "brain", "brains", "cerebro", "cerebros") + ": " + p.brains.map(esc).join(", ") + "." : L("What goes in. It creates .flowbrain/ in the project and a block of rules in its CLAUDE.md and AGENTS.md; your code is not touched.", "Qué entra. Crea .flowbrain/ en el proyecto y un bloque de reglas en su CLAUDE.md y su AGENTS.md; tu código no se toca."), h: d.repos || on ? "" : reposHtml() },
      { k: "index", t: L("Index", "Índice"), ok: d.index, x: d.index ? L("The code is read.", "El código está leído.") : old ? L("This version reads more of the code: it has to be read again.", "Esta versión lee más del código: hay que leerlo de nuevo.") : L("It reads the code of each repository.", "Lee el código de cada repositorio.") },
      { k: "agent", t: L("Connection with the agent", "Conexión con el agente"), ok: connected, x: !a ? L("No agent was found: install Claude Code, Codex or OpenCode.", "No encontré ningún agente: instalá Claude Code, Codex u OpenCode.") : connected ? L(esc(a.name) + " asks FlowBrain in all your projects.", esc(a.name) + " le pregunta a FlowBrain en todos tus proyectos.") : a.paste ? L("It is configured by hand and does not stop the rest: add this to ", "Se configura a mano y no frena lo demás: agregá esto en ") + "<code>" + esc(a.file) + "</code>" : L("So that " + esc(a.name) + " asks FlowBrain (MCP).", "Para que " + esc(a.name) + " le pregunte a FlowBrain (MCP)."), h: a && !connected && a.paste ? '<pre class="ap-log">' + esc(a.paste) + "</pre>" + button("copy", L("Copy", "Copiar"), { k: a.paste }) : "", skip: !a || (!connected && !!a.paste) },
      { k: "analysis", t: L("Analysis with AI", "Análisis con IA"), ok: d.analysis && !way, x: way ? "" : d.analysis ? L("Features and rules described.", "Funcionalidades y reglas descriptas.") : (p.analysis && p.analysis.stopped ? L("It was left halfway: it goes on with what is missing. ", "Quedó a medias: sigue con lo que falta. ") : "") + (p.needsScratch ? L("This version needs it done again from scratch; what a person confirmed is kept. ", "Esta versión necesita hacerlo de nuevo desde cero; lo que confirmó una persona se conserva. ") : "") + L("An agent studies each repository and describes the features and their rules. It opens in a console, where it asks you. From several minutes to over an hour, and it uses your agent's plan.", "Un agente estudia cada repositorio y describe las funcionalidades y sus reglas. Se abre en una consola, donde te pregunta. De varios minutos a más de una hora, y consume el plan de tu agente."),
        h: way ? wayHtml(p) : d.analysis || on ? "" : a ? whoHtml(p) : '<details data-fold="byhand"' + (FOLD.byhand ? " open" : "") + "><summary>" + L("Do it with another agent", "Hacerlo con otro agente") + "</summary><p>" + L("Give it this request in the project's folder:", "Pasale este pedido en la carpeta del proyecto:") + '</p><pre class="ap-log">' + esc(p.prompt) + "</pre>" + button("copy", L("Copy the request", "Copiar el pedido"), { k: p.prompt }) + "</details>" }
    ];
    var current = on ? step : way ? "analysis" : failed || (rows.filter(function (r) { return !r.ok && !r.skip; })[0] || {}).k;
    var free = rows.some(function (r) { return !r.ok && !r.skip && r.k !== "analysis"; }), think = !d.analysis && !!a && !way, n = picked().length, wait = !d.repos && !n;
    var go = on || way ? "" : '<div class="ap-row ap-go">' + (think ? button("setup", free ? L("Do everything", "Hacer todo") : L("Start the analysis", "Empezar el análisis"), { pri: true, k: "all", off: !!run || wait }) : "") +
      (free ? button("setup", think ? L("Only what uses no AI", "Solo lo que no usa IA") : failed ? L("Try again", "Reintentar") : L("Do everything", "Hacer todo"), { pri: !think, k: "", off: !!run || wait }) : "") + "</div>" +
      (think && free ? '<p class="ap-note">' + L("The first steps take seconds or a few minutes and use no AI. Then the analysis opens in a console with ", "Los primeros pasos tardan segundos o pocos minutos y no usan IA. Después se abre el análisis en una consola con ") + esc(a.name) + ".</p>" : "");
    var title = way ? L("The analysis is under way", "El análisis está en curso") : on ? L("Getting it ready…", "Preparándolo…") : failed ? L("It stopped halfway", "Se detuvo a mitad de camino") : old ? L("Bring this project to the new version", "Poner este proyecto en la versión nueva") : !d.repos ? L("Set up FlowBrain here", "Configurar FlowBrain acá") : L("What is left to do", "Lo que falta");
    return '<section class="ap-block next"><h2>' + title + "</h2>" + (failed ? "<p>" + L("What was done is kept. Below is what it wrote; trying again goes on from here.", "Lo hecho queda. Abajo está lo que escribió; al reintentar sigue desde acá.") + "</p>" : "") + '<ol class="ap-steps">' + rows.map(function (r, i) {
      var now = current === r.k, bad = failed === r.k, mark = r.ok && !(on && now) ? "✓" : bad ? "✕" : on && now || way && now ? '<span class="ap-spin" aria-hidden="true"></span>' : num(i + 1);
      var says = r.ok && !(on && now) ? L("done", "hecho") : bad ? L("failed", "falló") : now && (on || way) ? L("under way", "en curso") : L("pending", "pendiente");
      return '<li class="' + (r.ok && !(on && now) ? "done" : bad ? "bad" : now ? "now" : "") + '"' + (now ? ' aria-current="step"' : "") + '><span class="ap-mark">' + mark + '</span><div><b>' + r.t + '</b><span class="ap-says"> · ' + says + "</span>" + (r.x ? "<small>" + r.x + "</small>" : "") + (r.h ? '<div class="ap-in">' + r.h + "</div>" : "") + "</div></li>";
    }).join("") + "</ol>" + go + "</section>";
  }
  // The analysis while its console works: what it has written so far, since it reports to nobody.
  function wayHtml(p) {
    var x = p.analysis, quiet = Date.now() - (x.last || x.started) > 20 * 60000;
    var line = function (done, text) { return '<li class="' + (done ? "done" : "") + '"><span class="ap-mark">' + (done ? "✓" : "·") + "</span><div>" + text + "</div></li>"; };
    return '<ul class="ap-steps small">' + line(x.study.total && x.study.done >= x.study.total, L("Repositories studied: ", "Repositorios estudiados: ") + num(x.study.done) + L(" of ", " de ") + num(x.study.total)) +
      line(x.specs > 0, L("Features described: ", "Funcionalidades descriptas: ") + num(x.features)) + line(x.features > 0 && x.specs >= x.features, L("With their rules: ", "Con sus reglas: ") + num(x.specs) + (x.features ? L(" of ", " de ") + num(x.features) : "")) + line(false, L("Close: it reindexes and asks you what the code does not say", "Cierre: reindexa y te pregunta lo que el código no dice")) + "</ul>" +
      "<p>" + L("It started ", "Empezó ") + ago(x.started) + (x.last ? L(" and last wrote something ", " y escribió algo por última vez ") + ago(x.last) : L("; it has not written anything yet", "; todavía no escribió nada")) + ". " + (quiet ? L("If you closed its console, it is not working any more: open it again and it goes on with what is left.", "Si cerraste su consola, ya no está trabajando: abrila de nuevo y sigue con lo que falta.") : L("It asks you and requests permissions in its console. This page updates by itself.", "Te pregunta y te pide permisos en su consola. Esta página se actualiza sola.")) + "</p>" +
      '<div class="ap-row">' + button("resume", L("Open the console again", "Abrir la consola de nuevo"), { pri: quiet }) + button("forget", L("It is not running any more", "Ya no está corriendo")) + "</div>" +
      '<details data-fold="command"' + (FOLD.command ? " open" : "") + "><summary>" + L("Run it by hand", "Correrlo a mano") + '</summary><pre class="ap-log">' + esc(x.command) + "</pre>" + button("copy", L("Copy the command", "Copiar el comando"), { k: x.command }) + "</details>";
  }
  var active = function () { return (PROJECT.jobs || []).filter(function (j) { return j.status === "running" && j.kind !== "status"; })[0]; };
  // Again, when it was already done: from the project's actions.
  function analyzeHtml(p) {
    if (!p.agents.length) return "<p>" + L("No agent that can do it was found: install Claude Code, Codex or OpenCode, or give this request to the one you use, in the project's folder.", "No encontré un agente que pueda hacerlo: instalá Claude Code, Codex u OpenCode, o pasale este pedido al que uses, en la carpeta del proyecto.") + '</p><pre class="ap-log">' + esc(p.prompt) + "</pre>" + button("copy", L("Copy the request", "Copiar el pedido"), { k: p.prompt });
    return "<p>" + L("It opens in a console, where the agent asks you and requests permissions. It uses your agent's plan.", "Se abre en una consola, donde el agente te pregunta y te pide permisos. Consume el plan de tu agente.") + '</p><label class="ap-check" style="margin-bottom:12px"><input type="checkbox" id="ap-scratch"><span>' + L("From scratch: study everything again and rewrite it, keeping what a person confirmed", "Desde cero: volver a estudiar todo y reescribirlo, conservando lo que confirmó una persona") + "</span></label>" + whoHtml(p) + '<div class="ap-row">' + button("analyze", L("Open the console", "Abrir la consola"), { off: !!active() }) + "</div>";
  }
  function questionsHtml(p) {
    if (!p.questions && !QUESTIONS) return "";
    var qs = QUESTIONS && QUESTIONS.questions ? QUESTIONS.questions.filter(function (q) { return q.status === "open" || q.now; }) : null;
    return '<details class="ap-block" data-fold="questions"' + (FOLD.questions ? " open" : "") + "><summary><b>" + L("Answer the open questions", "Responder las preguntas abiertas") + " (" + num(p.questions) + ")</b></summary><p style=\"margin-top:12px\">" + L("What the analysis could not tell from the code. The next analysis applies your answers.", "Lo que el análisis no pudo saber leyendo el código. El próximo análisis aplica tus respuestas.") + "</p>" + (!qs ? spin(L("Reading…", "Leyendo…")) : '<ul class="ap-list">' + qs.map(function (q) {
      if (q.now) return '<li><div><b>' + esc(q.question) + "</b><small>" + esc(q.now) + '</small></div><span class="fd-state ok">' + L("Saved", "Guardada") + "</span></li>";
      var note = q.source === "connection" && !q.connection;
      return '<li><div style="flex-basis:100%"><b>' + esc(q.question) + "</b><small>" + esc([q.brain, q.about].filter(Boolean).join(" · ")) + " · <code>" + esc(q.file) + ":" + q.line + "</code></small>" + (note ? "<small>" + L("It is settled by editing that file.", "Se resuelve editando ese archivo.") + "</small>" : (q.connection && q.connection.options.length ? '<div class="chips" style="margin-top:8px">' + q.connection.options.map(function (o) { return '<button type="button" class="chip" data-action="suggest" data-k="' + esc(q.id) + '" data-text="' + esc(o) + '">' + esc(o) + "</button>"; }).join("") + "</div>" : "") + '<textarea class="ap-answer" id="ap-a-' + esc(q.id) + '" aria-label="' + L("Your answer", "Tu respuesta") + '"></textarea>' + button("answer", L("Save the answer", "Guardar la respuesta"), { k: q.id })) + "</div></li>";
    }).join("") + "</ul>") + "</details>";
  }
  function paintProject() {
    var p = PROJECT, s = stateOf(p), now = active(), busy = !!now, last = (p.jobs || [])[0];
    // The setup stays in view until everything is done, and while it is being done.
    var guided = !!p.setup && (pending(p) || underWay(p) || !!last && last.kind === "setup" && last.status === "running");
    // While something runs, that is its state: what was missing before is being solved.
    var chip = now ? '<span class="fd-state">' + spin(NAMES()[now.kind]) + "</span>" : underWay(p) ? '<span class="fd-state">' + spin(L("Analyzing", "Analizando")) + "</span>" : s.chip;
    var head = '<a class="back" href="#/">← ' + L("Projects", "Proyectos") + '</a><div class="ap-top"><div><div class="ap-row"><h1>' + esc(p.name) + "</h1>" + chip + "</div><code>" + esc(p.path) + "</code></div>" + (p.viewer ? '<a class="button' + (guided ? "" : " pri") + '" href="/p/' + enc(p.id) + '/">' + L("Open the project", "Abrir el proyecto") + "</a>" : "") + "</div>" + (guided ? guideHtml(p) : "") + '<div id="ap-slot"></div>';
    var away = '<section class="ap-block"><h2>' + L("Take it off the list", "Quitarlo de la lista") + "</h2><p>" + L("Nothing in its folder is deleted: you can import it again whenever you want.", "No se borra nada de su carpeta: podés volver a importarlo cuando quieras.") + "</p>" + button("remove", L("Take off the list", "Quitar de la lista"), { off: busy }) + "</section>";
    if (p.state === "missing" || p.state === "broken") return paint(head + '<p class="notice">' + s.text + "</p>" + away);
    if (p.state === "unset") return paint(head + (busy ? "" : away));
    var next = guided || busy ? "" : '<p class="notice">' + s.text + "</p>";
    var row = function (title, text, b) { return "<li><div><b>" + title + "</b><small>" + text + "</small></div>" + b + "</li>"; };
    paint(head + next + questionsHtml(p) + '<section class="ap-block"><h2>' + L("Actions", "Acciones") + '</h2><ul class="ap-list">' +
      row(L("Reindex", "Reindexar"), L("Reads the code again and redoes the viewer. It uses no AI.", "Vuelve a leer el código y rehace el visor. No usa IA."), button("reindex", L("Reindex", "Reindexar"), { off: busy })) +
      row(L("See the status", "Ver el estado"), L("Each repository, what was counted and the known gaps.", "Cada repositorio, lo que se contó y los huecos conocidos."), button("status", L("See the status", "Ver el estado"))) +
      row(L("Update the setup", "Actualizar la configuración"), L("Command, hooks and working rules up to date, and reindexes the brains of flowbrain.yaml.", "Comando, hooks y reglas de trabajo al día, y reindexa los cerebros de flowbrain.yaml."), button("configure", L("Update", "Actualizar"), { off: busy })) + "</ul></section>" +
      (guided ? "" : '<details class="ap-block" data-fold="analyze"' + (FOLD.analyze ? " open" : "") + "><summary><b>" + L("Analyze the whole project again", "Volver a analizar el proyecto completo") + '</b></summary><div style="margin-top:12px">' + analyzeHtml(p) + "</div></details>") + away);
  }

  // ---------- The work in progress, or the last one, with everything it wrote ----------
  function paintJob(jobs) {
    var j = (jobs || [])[0];
    // The setup says its steps by itself: what each program wrote is there for whoever wants it, and in view if it failed.
    var quiet = !!j && j.kind === "setup" && j.status !== "failure";
    if (!j || quiet && j.status === "finished") { jobBox.innerHTML = ""; jobBox.removeAttribute("data-k"); return; }
    var s = { running: ["", spin(L("Running", "En curso"))], finished: ["ok", L("Done", "Listo")], failure: ["no", L("Failed", "Falló")], cancelled: ["na", L("Cancelled", "Cancelado")] }[j.status], old = jobBox.querySelector("pre"), end = !old || old.scrollTop + old.clientHeight > old.scrollHeight - 30, at = old ? old.scrollTop : 0;
    var html = '<section class="ap-block"><div class="ap-row" style="margin-bottom:12px"><h2 style="margin:0">' + NAMES()[j.kind] + '</h2><span class="fd-state ' + s[0] + '">' + s[1] + "</span>" + (j.status === "running" ? button("cancel", L("Cancel", "Cancelar"), { k: j.id }) : "") + "</div>" + (quiet ? '<details data-fold="log"' + (FOLD.log ? " open" : "") + "><summary>" + L("See what it writes", "Ver lo que escribe") + "</summary>" : "") + '<pre class="ap-log" tabindex="0">' + (j.lines.length ? esc(j.lines.join("\n")) : L("Starting…", "Arrancando…")) + "</pre>" + (quiet ? "</details>" : "") + "</section>";
    if (jobBox.innerHTML !== html) { jobBox.innerHTML = html; var now = jobBox.querySelector("pre"); now.scrollTop = jobBox.getAttribute("data-k") !== j.id && j.kind === "status" ? 0 : end && j.kind !== "status" ? now.scrollHeight : at; }
    if (jobBox.getAttribute("data-k") !== j.id) { jobBox.setAttribute("data-k", j.id); if (j.status === "running" && jobBox.scrollIntoView) jobBox.scrollIntoView({ block: "nearest" }); }
  }

  // ---------- Settings ----------
  function paintSettings() {
    var m = MACHINE, busy = m.jobs.some(function (j) { return j.status === "running"; });
    var standalone = window.matchMedia && window.matchMedia("(display-mode: standalone)").matches;
    paint("<h1>" + L("Settings", "Ajustes") + '</h1><p class="subtitle">FlowBrain ' + esc(m.version === "dev" ? L("from its code", "desde el código") : m.version) + (m.repo ? " · <code>" + esc(m.repo) + "</code>" : "") + "</p>" + (m.git ? "" : '<p class="notice">' + L("git was not found: FlowBrain needs it to know whether a repository changed.", "No encontré git: FlowBrain lo necesita para saber si un repositorio cambió.") + "</p>") + '<div id="ap-slot"></div>' +
      '<section class="ap-block"><h2>' + L("Agents that consult FlowBrain (MCP)", "Agentes que consultan FlowBrain (MCP)") + "</h2><p>" + L("Once connected, the agent asks FlowBrain in all your projects: impact, screens, traces.", "Una vez conectado, el agente le pregunta a FlowBrain en todos tus proyectos: impacto, pantallas, recorridos.") + '</p><ul class="ap-list">' + m.agents.map(function (a) {
        return "<li><div><b>" + esc(a.name) + "</b> " + (a.connected ? '<span class="fd-state ok">' + L("Connected", "Conectado") + "</span>" : a.installed ? '<span class="fd-state missing">' + L("Not connected", "Sin conectar") + "</span>" : '<span class="fd-state na">' + L("Not installed", "No está instalado") + "</span>") + (a.installed && a.paste && !a.connected ? "<small>" + L("It is configured by hand: add this to ", "Se configura a mano: agregá esto en ") + "<code>" + esc(a.file) + '</code></small><pre class="ap-log" style="margin-top:8px">' + esc(a.paste) + "</pre>" : "") + "</div>" + (!a.installed ? "" : a.run ? button("mcp", a.connected ? L("Connect again", "Volver a conectar") : L("Connect", "Conectar"), { k: a.id, off: busy }) : a.connected ? "" : button("copy", L("Copy", "Copiar"), { k: a.paste })) + "</li>";
      }).join("") + "<li><div><b>" + L("Another one", "Otro") + "</b><small>" + L("Any MCP client, with this command (stdio): ", "Cualquier cliente MCP, con este comando (stdio): ") + "<code>" + esc(m.other) + "</code></small></div>" + button("copy", L("Copy", "Copiar"), { k: m.other }) + "</li></ul></section>" +
      '<section class="ap-block"><h2>' + L("Update", "Actualizar") + "</h2><p>" + (m.dev ? L("It brings the latest version of its repository (git pull), installs it and restarts FlowBrain.", "Trae la última versión de su repositorio (git pull), la instala y reinicia FlowBrain.") : m.new ? L("There is a new version: " + m.new + ". It is installed and FlowBrain restarts.", "Hay una versión nueva: " + m.new + ". Se instala y FlowBrain se reinicia.") : L("You have the latest published version, or it could not be checked.", "Tenés la última versión publicada, o no se pudo consultar.")) + "</p>" + button("update", L("Update FlowBrain", "Actualizar FlowBrain"), { pri: !!m.new, off: busy }) + "</section>" +
      '<section class="ap-block"><h2>' + L("As an app", "Como aplicación") + '</h2><ul class="ap-list"><li><div><b>' + L("Install in its own window", "Instalarla en su propia ventana") + "</b><small>" + (standalone ? L("You are already using it installed.", "Ya la estás usando instalada.") : INSTALL ? L("With its icon, without the browser's bars.", "Con su ícono, sin las barras del navegador.") : L("From the browser's menu: «Install FlowBrain» in Chrome or Edge, «Add to Dock» in Safari.", "Desde el menú del navegador: «Instalar FlowBrain» en Chrome o Edge, «Agregar al Dock» en Safari.")) + "</small></div>" + (INSTALL && !standalone ? button("install-app", L("Install", "Instalar"), { pri: true }) : "") + "</li><li><div><b>" + L("Start with the computer", "Arrancar con la computadora") + "</b><small>" + (m.autostart.file ? (m.autostart.on ? L("On: it is always ready when you open the app. It is this file: ", "Encendido: siempre está lista cuando abrís la app. Es este archivo: ") : L("Off: before opening the app you have to run flowbrain app. Turning it on writes this file: ", "Apagado: antes de abrir la app hay que correr flowbrain app. Al encenderlo se escribe este archivo: ")) + "<code>" + esc(m.autostart.file) + "</code>" : L("This system has no known place for it.", "Este sistema no tiene un lugar conocido para eso.")) + "</small></div>" + (m.autostart.file ? button("autostart", m.autostart.on ? L("Turn off", "Apagar") : L("Turn on", "Encender"), { k: m.autostart.on ? "" : "1" }) : "") + "</li><li><div><b>" + L("Restart or stop", "Reiniciar o detener") + "</b><small>" + L("Stopped, no project opens from here until you run flowbrain app again.", "Detenida, no se abre ningún proyecto desde acá hasta que vuelvas a correr flowbrain app.") + '</small></div><div class="ap-row">' + button("leave", L("Restart", "Reiniciar"), { k: "restart", off: busy }) + button("leave", L("Stop", "Detener"), { k: "stop", off: busy }) + "</div></li></ul></section>");
  }

  // ---------- Which screen, and when it is asked again ----------
  function load() {
    clearTimeout(TIMER);
    var r = route(), id = projectOf(), here = function () { return route() === r; };
    var again = function (ms) { clearTimeout(TIMER); TIMER = setTimeout(function () { if (document.hidden) again(ms); else load(); }, ms); };
    var bad = function (e) { if (!here()) return; fail(e); again(4000); };
    el("ap-nav-projects").classList.toggle("on", r !== "/settings"); el("ap-nav-settings").classList.toggle("on", r === "/settings");
    if (r === "/import") { jobBox.innerHTML = ""; if (FOLDER) paintImport(); else { paintImport(); goFolder(""); } return; }
    if (r === "/settings") return void call("machine").then(function (m) { if (!here()) return; if (errorBox.textContent && !SENDING) fail(null); MACHINE = m; paintSettings(); paintJob(m.jobs); if (m.jobs.some(function (j) { return j.status === "running"; })) again(1500); }, bad);
    if (id) return void call("project?id=" + enc(id)).then(function (p) {
      if (!here()) return;
      PROJECT = p; document.title = p.name + " · FlowBrain"; paintProject(); paintJob(p.jobs);
      if (p.state === "unset" && !DETECTED && !active()) detect(p.path);
      if (p.questions && FOLD.questions && !QUESTIONS) readQuestions();
      again(p.jobs.some(function (j) { return j.status === "running"; }) ? 1200 : 6000);
    }, bad);
    jobBox.innerHTML = "";
    call("projects").then(function (l) { if (!here()) return; fail(null); LIST = l; paintList(); again(l.running.length ? 2000 : 15000); }, bad);
  }
  function detect(folder) { DETECTED = null; var id = projectOf(); call("detect", { folder: folder }).then(function (d) { if (projectOf() !== id) return; fail(null); DETECTED = d; FROM = d.folder; SKIP = {}; paintProject(); }, function (e) { fail(e); DETECTED = { folder: folder, repos: [], parts: [], max: 0 }; if (PROJECT) paintProject(); }); }
  function readQuestions() { var id = projectOf(); call("questions?id=" + enc(id)).then(function (q) { if (projectOf() !== id) return; QUESTIONS = q; paintProject(); }, fail); }
  function go() {
    PROJECT = null; DETECTED = null; QUESTIONS = null; PARTS = true; FOUND = null; SKIP = {}; FOLD = {}; LAST = ""; document.title = "FlowBrain";
    fail(null); view.innerHTML = spin(L("Loading…", "Cargando…")); jobBox.innerHTML = ""; view.parentNode.appendChild(jobBox); window.scrollTo(0, 0); load();
  }
  var act = function (body) { body.id = projectOf(); send("action", body, function () { load(); }); };

  // Opening a big project takes a moment: it starts when the pointer stops on it, and the click says so at once.
  var READY = {}, HOVER = null;
  function openLink(ev) { var a = ev.target.closest ? ev.target.closest('a[href^="/p/"]') : null; return a; }
  function prepare(ev) {
    var a = openLink(ev), id = a && a.getAttribute("href").split("/")[2];
    clearTimeout(HOVER);
    if (!id || READY[id] > Date.now() - 60000) return;
    HOVER = setTimeout(function () { READY[id] = Date.now(); call("prepare", { id: id }).then(function () {}, function () {}); }, 120);
  }
  document.addEventListener("pointerover", prepare);
  document.addEventListener("focusin", prepare);
  document.addEventListener("click", function (ev) {
    var a = openLink(ev);
    if (!a || ev.defaultPrevented || ev.button || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    clearTimeout(HOVER); clearTimeout(TIMER);
    var p = (LIST ? LIST.projects : []).concat(PROJECT || []).filter(function (x) { return a.getAttribute("href") === "/p/" + enc(x.id) + "/"; })[0];
    showOpening(p ? p.name : "");
  });
  // Coming back with the browser's button shows this same page as it was left: without the notice.
  window.addEventListener("pageshow", function (ev) { if (ev.persisted) { hideOpening(); load(); } });
  document.addEventListener("click", function (ev) {
    var t = ev.target.closest ? ev.target.closest("[data-action]") : null;
    if (!t || t.disabled) return;
    var action = t.getAttribute("data-action"), k = t.getAttribute("data-k");
    if (action === "folder") return goFolder(k);
    if (action === "import") return send("import", { paths: [k] }, function (r) { location.hash = "#/project/" + r.ids[0]; });
    if (action === "search") { FOUND = "wait"; paintImport(); return send("search", { folder: FOLDER.path }, function (r) { FOUND = r; SKIP = {}; paintImport(); }); }
    if (action === "import-found") return send("import", { paths: FOUND.found.filter(function (x) { return !x.listed && !SKIP[x.path]; }).map(function (x) { return x.path; }) }, function () { location.hash = "#/"; });
    if (action === "parts") { PARTS = !PARTS; SKIP = {}; return paintProject(); }
    if (action === "setup") {
      var b = whoSent(PROJECT);
      // Connecting the agent uses no AI: it is done either way.
      b.action = "setup"; b.analyze = !!k;
      if (!PROJECT.setup.repos) { b.from = FROM; b.split = inWorkspace() || SPLIT && picked().length <= DETECTED.max; b.repos = picked().map(function (r) { return r.path; }); }
      return act(b);
    }
    if (action === "resume") return send("action", { id: projectOf(), action: "analyze", agent: PROJECT.analysis.agent, model: PROJECT.analysis.model }, load);
    if (action === "forget") return act({ action: "forget" });
    if (action === "reindex" || action === "status" || action === "configure") return act({ action: action });
    if (action === "analyze") { var again = whoSent(PROJECT), s = el("ap-scratch"); again.id = projectOf(); again.action = "analyze"; again.scratch = !!(s && s.checked); return send("action", again, load); }
    if (action === "cancel") return send("cancel", { job: k }, load);
    if (action === "remove") return send("remove", { id: projectOf() }, function () { location.hash = "#/"; });
    if (action === "suggest") { var i = el("ap-a-" + k); i.value = t.getAttribute("data-text"); i.focus(); return; }
    if (action === "answer") { var v = el("ap-a-" + k).value.trim(); if (!v) { el("ap-a-" + k).focus(); return; } return send("answer", { id: projectOf(), question: k, answer: v }, function () { QUESTIONS.questions.forEach(function (q) { if (q.id === k) q.now = v; }); load(); }); }
    if (action === "copy") return void navigator.clipboard.writeText(k).then(function () { t.textContent = L("Copied", "Copiado"); }, function () { fail(new Error(L("It could not be copied: select the text.", "No se pudo copiar: seleccioná el texto."))); });
    if (action === "mcp") return send("mcp", { agent: k }, load);
    if (action === "update") return send("update", {}, load);
    if (action === "autostart") return send("autostart", { on: !!k }, load);
    if (action === "install-app") { INSTALL.prompt(); INSTALL = null; return; }
    if (action === "leave") return send("leave", { how: k }, function () { clearTimeout(TIMER); LAST = ""; view.innerHTML = '<section class="ap-block"><h2>' + (k === "restart" ? spin(L("Restarting…", "Reiniciando…")) : L("FlowBrain stopped", "FlowBrain se detuvo")) + "</h2><p>" + (k === "restart" ? L("This page comes back by itself.", "Esta página vuelve sola.") : L("Run flowbrain app to open it again.", "Corré flowbrain app para volver a abrirlo.")) + "</p></section>"; jobBox.innerHTML = ""; if (k === "restart") back(); });
  });
  // After a restart the token is another one: the page is loaded again as soon as it answers.
  function back() { setTimeout(function () { fetch("/api/who", { cache: "no-store" }).then(function () { location.reload(); }, back); }, 1500); }
  document.addEventListener("submit", function (ev) {
    ev.preventDefault();
    if (ev.target.id === "ap-go") goFolder(el("ap-path").value.trim());
    if (ev.target.id === "ap-from") { var f = el("ap-from-path").value.trim(); DETECTED = null; paintProject(); detect(f); }
  });
  document.addEventListener("change", function (ev) {
    var t = ev.target, skip = t.getAttribute("data-skip");
    if (skip !== null) { if (t.checked) delete SKIP[skip]; else SKIP[skip] = true; if (route() === "/import") paintImport(); else paintProject(); }
    if (t.name === "ap-split") SPLIT = !!t.value;
    var who = t.getAttribute("data-who");
    if (who) {
      if (who === "agent") AGENT = t.value; else MODEL = t.value;
      try { localStorage.setItem("flowbrain.app." + who, t.value); } catch (e) { /* no storage */ }
      paintProject();
    }
  });
  document.addEventListener("input", function (ev) { if (ev.target.id === "ap-filter") { FILTER = ev.target.value; applyFilter(); } });
  document.addEventListener("toggle", function (ev) { var f = ev.target.getAttribute && ev.target.getAttribute("data-fold"); if (!f) return; FOLD[f] = ev.target.open; if (f === "questions" && ev.target.open && !QUESTIONS) readQuestions(); else if (PROJECT && f !== "log") paintProject(); }, true);
  window.addEventListener("hashchange", go);
  window.addEventListener("beforeinstallprompt", function (ev) { ev.preventDefault(); INSTALL = ev; if (route() === "/settings" && MACHINE) paintSettings(); });
  I.onChange(function (lang) { call("locale", { lang: lang }).then(function () {}, fail); });
  I.repaint = function () { LAST = ""; load(); };
  // What the terminal says goes in the language of the page.
  if (I.lang !== S.locale) call("locale", { lang: I.lang }).then(function () {}, fail);
  if (navigator.serviceWorker) navigator.serviceWorker.register("/sw.js").then(function () {}, function () {});
  go();
})();
`;
