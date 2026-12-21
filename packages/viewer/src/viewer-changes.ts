import { CRUMBS_JS } from "./viewer-back.js";
/**
 * "Changes" (`#/changes`) and "Change detail" (`#/change/<id>[/code|/tests|/map][?case=<id>&file=<path>]`): what is open in
 * the project's repositories (pull requests, branches with no pull request, worktrees), what each one lacks to be approved
 * and what it touches. It lives on the local server (`flowbrain viewer --serve`): everything comes from `/api/changes…`
 * with the session token; without it, the screen says so, like Drafts.
 *
 * - The list reads once and, while there are analyses running (`analyzing > 0`), asks again every 4 s repainting only the
 *   parts that change, so the search, the focus and the scroll stay where they are.
 * - The detail's head and "Code" come from `detail` (git and the host) and do not wait for the analysis; "Summary", "Tests"
 *   and "Map" show the stage ("Copying the code…", "Indexing…") and ask every 1.5 s until it is done or failed.
 * - Diffs are asked per file when its block gets near the screen (IntersectionObserver; without it, all, four at a time).
 *   A diff is never cut: one of more than 1500 lines starts folded, saying how many it has, with "Open".
 * - Everything that comes from outside (titles, branches, paths, code, errors) goes through `esc`.
 *
 * The map tab is `viewer-changes-map` (`window.changesMap`). Plain JavaScript inside `String.raw`: no backticks or `${`.
 */
export const CHANGES_JS = String.raw`
(function () {
  "use strict";
  var V = window.viewerBrain, D = V.D || {}, esc = V.esc;
${CRUMBS_JS}  var root = document.getElementById("changes");
  if (!root) return;
  var ED = window.FLOWBRAIN_EDITING || null, PD = window.requestBrain || null;
  var say = window.changesSay || function (t) { return String(t); };
  var L = function (en, es) { return window.brainI18n && window.brainI18n.lang === "es" ? es : en; };
  var num = function (n) { return Number(n).toLocaleString(window.brainI18n && window.brainI18n.lang === "es" ? "es" : "en"); };
  var plural = function (n, one, several) { return num(n) + " " + (n === 1 ? one : several); };
  var pl = function (n, a, b, c, d) { return L(plural(n, a, b), plural(n, c, d)); };
  var elem = function (id) { return document.getElementById(id); };
  var enc = encodeURIComponent;
  var visible = function () { return !root.classList || !root.classList.contains("hidden"); };
  var BIG = 1500, WORKERS = 4, KEY_SEEN = "flowbrain.changes.seen", KEY_SPLIT = "flowbrain.changes.split";
  var PROV = { github: "GitHub", bitbucket: "Bitbucket" };

  function store(k) { try { return typeof localStorage !== "undefined" ? localStorage.getItem(k) : null; } catch (e) { return null; } }
  function put(k, v) { try { if (typeof localStorage !== "undefined") localStorage.setItem(k, v); } catch (e) { /* no storage */ } }
  function dec(s) { try { return decodeURIComponent(s); } catch (e) { return s; } }

  // ---------- State ----------
  var MODE = "list", CUR = null, LIST = null, LERR = "", LBUSY = false, REFRESHING = false;
  var TL = 0, TD = 0, TC = 0;
  var FQ = "", FS = "", FK = "", FR = "", OPENREPO = {};
  var DET = {}, ANA = {}, DIFFS = {}, CONF = {}, UI = null;
  var SPLIT = store(KEY_SPLIT) === "1", LASTHASH = null, SIG = "";
  var QUEUE = [], INFLIGHT = 0, IO = null;
  var newUi = function () { return { caseSel: "", unc: false, onlyTests: false, trace: "", mapView: "", mapCase: null, mapAll: false, mapMore: false, mapRest: false, mapOpen: {}, mapWay: {}, det: {}, blk: {}, ctx: {}, rv: { k: "", draft: "" }, rvMsg: null, pk: { k: "", from: 0, to: 0, at: 0, note: "" }, pkMsg: null, mapSel: "", opened: {}, full: {}, filter: "", alt: {}, altMore: false, altBad: "", altMsg: null, altBusy: false, runErr: "" }; };
  UI = newUi();
  var SEEN = (function () { try { var o = JSON.parse(store(KEY_SEEN) || "{}"); return o && typeof o === "object" && !Array.isArray(o) ? o : {}; } catch (e) { return {}; } })();

  // ---------- Time ----------
  var pad = function (n) { return (n < 10 ? "0" : "") + n; };
  var hhmm = function (d) { return pad(d.getHours()) + ":" + pad(d.getMinutes()); };
  function dayStart(d) { var x = new Date(d.getTime()); x.setHours(0, 0, 0, 0); return x.getTime(); }
  function ago(iso) {
    var t = Date.parse(iso);
    if (isNaN(t)) return "";
    var s = Math.max(0, Math.round((Date.now() - t) / 1000));
    if (s < 45) return L("just now", "hace un momento");
    var m = Math.round(s / 60);
    if (m < 60) return L(plural(m, "minute", "minutes") + " ago", "hace " + plural(m, "minuto", "minutos"));
    var h = Math.round(s / 3600);
    if (h < 24) return L(plural(h, "hour", "hours") + " ago", "hace " + plural(h, "hora", "horas"));
    var d = Math.round(s / 86400);
    if (d < 30) return L(plural(d, "day", "days") + " ago", "hace " + plural(d, "día", "días"));
    var mo = Math.round(d / 30);
    if (mo < 12) return L(plural(mo, "month", "months") + " ago", "hace " + plural(mo, "mes", "meses"));
    var y = Math.round(mo / 12);
    return L(plural(y, "year", "years") + " ago", "hace " + plural(y, "año", "años"));
  }
  function dayText(t, withTime) {
    var d = new Date(t), today = dayStart(new Date()), day = dayStart(d), time = withTime ? " " + hhmm(d) : "";
    if (day === today) return L("Today", "Hoy") + time;
    if (day === today - 86400000 || dayStart(new Date(today - 43200000)) === day) return L("Yesterday", "Ayer") + time;
    return pad(d.getDate()) + "/" + pad(d.getMonth() + 1) + "/" + pad(d.getFullYear() % 100) + time;
  }
  // "Today 17:05", "Yesterday 18:02" or the date: the column "Last change".
  function whenShort(iso) { var t = Date.parse(iso); return isNaN(t) ? "" : dayText(t, true); }

  // ---------- Server ----------
  function call(path, body) {
    var init = body ? { method: "POST", headers: { "content-type": "application/json", "x-flowbrain-token": ED.token }, body: JSON.stringify(body) } : { headers: { "x-flowbrain-token": ED.token } };
    return fetch(path, init).then(function (r) {
      return r.json().then(function (j) {
        if (!r.ok) throw new Error(j && j.error ? j.error : L("the server responded ", "el servidor respondió ") + r.status);
        return j;
      }, function () { throw new Error(L("the server responded ", "el servidor respondió ") + r.status); });
    });
  }
  function stopTimers() { clearTimeout(TL); clearTimeout(TD); clearTimeout(TC); TL = 0; TD = 0; TC = 0; }

  // ---------- Hash ----------
  // Read raw: the router decodes the whole hash, so the id (which can carry a slash) is read here from the encoded text.
  function parseHash() {
    var raw = String((window.location && window.location.hash) || "").replace(/^#/, ""), q = raw.indexOf("?");
    var path = q < 0 ? raw : raw.slice(0, q), query = q < 0 ? "" : raw.slice(q + 1), out = { id: null, tab: "summary", q: {} };
    var m = /^\/change\/(.+?)(?:\/(code|tests|map))?\/?$/.exec(path);
    if (m) { out.id = dec(m[1]); out.tab = m[2] || "summary"; }
    query.split("&").forEach(function (p) { var i = p.indexOf("="); if (i > 0) out.q[p.slice(0, i)] = dec(p.slice(i + 1)); });
    return out;
  }
  function href(tab, params, id) {
    var s = "#/change/" + enc(id || CUR.id) + (tab && tab !== "summary" ? "/" + tab : ""), p = [];
    if (params) Object.keys(params).forEach(function (k) { p.push(k + "=" + enc(params[k])); });
    return s + (p.length ? "?" + p.join("&") : "");
  }
  var link = function (tab, params, id) { return esc(href(tab, params, id)); };

  var chip = function (cls, text, title) { return '<span class="ch-chip' + (cls ? " " + cls : "") + '"' + (title ? ' title="' + esc(title) + '"' : "") + ">" + text + "</span>"; };
  var isHttps = function (u) { return typeof u === "string" && u.indexOf("https:" + "//") === 0; };
  var cmd = function (t) { return '<span class="ch-m">' + esc(t) + "</span>"; };

  // ---------- Without a server ----------
  function paintNoServer(detail) {
    root.innerHTML = '<div><h1>' + L("Changes", "Cambios") + '</h1><p class="ch-mid">' + L("Everything that is open in the project's repositories.", "Todo lo que está abierto en los repositorios del proyecto.") + "</p></div>" +
      '<p class="ch-note">' + L("This page is read-only (it was opened as a file), and the changes are read from git and from GitHub or Bitbucket on this machine, so it can't show them. Open the served viewer: ", "Esta página es de solo lectura (se abrió como archivo), y los cambios se leen de git y de GitHub o Bitbucket en esta máquina, así que no puede mostrarlos. Abrí el visor servido: ") +
      '<code>flowbrain viewer --serve</code>' + (detail ? ' <a href="#/changes">← ' + L("Changes", "Cambios") + "</a>" : "") + "</p>";
  }

  // =====================================================================
  // THE LIST
  // =====================================================================
  var STATES = ["none", "review", "problems", "ready"];
  function stateInfo(s) {
    return {
      none: { n: L("No PR", "Sin PR"), h: L("Branches and worktrees", "Ramas y worktrees"), cls: "", col: "var(--mid)" },
      review: { n: L("In review", "En revisión"), h: L("Someone else's turn", "Le toca a otra persona"), cls: "ch-blu", col: "var(--accent)" },
      problems: { n: L("With problems", "Con problemas"), h: L("Something is missing to approve", "Falta algo para aprobar"), cls: "ch-att", col: "var(--attention)" },
      ready: { n: L("Ready to approve", "Listo para aprobar"), h: L("Everything is met", "Cumple todo"), cls: "ch-ok", col: "var(--good)" }
    }[s];
  }
  var textOf = function (c) { return [c.title || "", c.branch || "", c.repoName || "", c.author || "", c.number != null ? "#" + c.number : "", c.base || ""].join(" ").toLowerCase(); };
  var byQ = function (c) { return !FQ || textOf(c).indexOf(FQ.toLowerCase()) >= 0; };
  var byK = function (c) { return !FK || (c.kinds || [c.kind]).indexOf(FK) >= 0; };
  var byS = function (c) { return !FS || c.state === FS; };
  var byR = function (c) { return !FR || c.repo === FR; };
  var checkOf = function (c, id) { var r = null; (c.checks || []).forEach(function (x) { if (x.id === id) r = x; }); return r; };

  function prsUnread(c) { return !!LIST && LIST.repos.some(function (r) { return r.id === c.repo && r.prsError && r.prsError.code !== "no_remote"; }); }
  // What a change still lacks, said short: the unmet and unknown conditions, or what is left to publish.
  function why(c) {
    var bits = [], n, k = c.kind;
    if (k !== "pr") {
      if (c.unpublished) bits.push(L("Branch not published", "Rama sin publicar"));
      // If the host could not be read, nobody knows whether the branch has one.
      else if (c.ahead > 0 && prsUnread(c)) bits.push(pl(c.ahead, "commit", "commits", "commit", "commits") + " · " + L("its PRs could not be read", "no se pudieron leer sus PRs"));
      else if (c.ahead > 0) bits.push(pl(c.ahead, "commit with no PR", "commits with no PR", "commit sin PR", "commits sin PR"));
      var dirty = c.worktree && c.worktree.dirty;
      if (dirty > 0) bits.push(pl(dirty, "uncommitted file", "uncommitted files", "archivo sin commitear", "archivos sin commitear"));
      return bits.length ? bits.join(" · ") : L("Nothing to publish", "Nada para publicar");
    }
    var analyzing = c.analysis === "queued" || c.analysis === "working";
    if (analyzing) bits.push(L("Analyzing…", "Analizando…"));
    else if (c.analysis === "failed") bits.push(L("Could not be analyzed", "No se pudo analizar"));
    var conflicts = checkOf(c, "conflicts"), tests = checkOf(c, "tests"), rules = checkOf(c, "rules"), cov = checkOf(c, "coverage"), ci = checkOf(c, "ci"), alt = checkOf(c, "existing");
    if (conflicts && conflicts.state === "unmet") bits.push(L("Conflicts with the base", "Tiene conflictos con la base"));
    if (!analyzing) {
      if (alt && alt.state === "unmet") bits.push(pl(Number(alt.data.pending) || 0, "existing test to review", "existing tests to review", "test existente por revisar", "tests existentes por revisar"));
      if (tests && tests.state === "unmet") { n = Number(tests.data.failed) || 0; bits.push(n ? pl(n, "test fails", "tests fail", "test falla", "tests fallan") : L("The tests failed", "Los tests fallaron")); }
      else if (tests && tests.state === "unknown" && c.analysis !== "failed") bits.push(L("The tests need to run", "Faltan correr los tests"));
      if (rules && Number(rules.data.undescribed)) bits.push(pl(Number(rules.data.undescribed), "file with no rule", "files with no rule", "archivo sin regla", "archivos sin regla"));
      if (rules && rules.state === "unmet" && Number(rules.data.missing)) { n = Number(rules.data.missing) || 0; bits.push(pl(n, "rule with no test", "rules with no test", "regla sin test", "reglas sin test")); }
      if (cov && cov.state === "unmet" && cov.data.percent != null) bits.push(num(cov.data.percent) + L("% coverage", " % de cobertura"));
    }
    if (!bits.length && ci && ci.state === "unmet") bits.push(L("CI is failing", "El CI no pasa"));
    if (bits.length) return bits.join(" · ");
    var wait = (c.reviewers || []).filter(function (r) { return r.state === "pending"; }).length;
    if (c.state === "review" || wait) return wait === 1 ? L("Waiting for 1 review", "Espera 1 revisión") : L("Waiting for " + num(wait || 1) + " reviews", "Espera " + num(wait || 1) + " revisiones");
    if ((c.reviewers || []).some(function (r) { return r.state === "changes_requested"; })) return L("Changes were requested", "Pidieron cambios");
    if (c.state === "ready") return L("Everything met", "Todo cumplido");
    return L("Not analyzed yet", "Todavía sin analizar");
  }
  function ciLine(c) {
    var s = c.ci && c.ci.state;
    return s === "passed" ? L("CI green", "CI en verde") : s === "failed" ? L("CI red", "CI en rojo") : s === "running" ? L("CI running", "CI corriendo") : L("No CI", "Sin CI");
  }

  // Why the pull requests of a repo could not be read, and how it is fixed.
  function prsHelp(code) {
    return {
      no_remote: L("The clone has no remote. Add one with git remote add origin <url> and press Refresh.", "El clon no tiene remoto. Agregá uno con git remote add origin <url> y tocá Actualizar."),
      unknown_host: L("The remote is not GitHub or Bitbucket, so its pull requests are not read. Branches and worktrees still show.", "El remoto no es de GitHub ni de Bitbucket, así que no se leen sus PRs. Las ramas y los worktrees se ven igual."),
      no_cli: L("The host's command line tool is missing (gh for GitHub). Install it, sign in and press Refresh.", "Falta la herramienta de línea de comandos del proveedor (gh para GitHub). Instalala, iniciá sesión y tocá Actualizar."),
      no_credentials: L("There is no session or token. Sign in (gh auth login for GitHub) or set the host's token and press Refresh.", "No hay sesión ni token. Iniciá sesión (gh auth login en GitHub) o configurá el token del proveedor y tocá Actualizar."),
      denied: L("The host denied access. Check that your session or token can read this repository, then press Refresh. If you changed an environment variable, restart the viewer: it reads them when it starts.", "El proveedor negó el acceso. Revisá que tu sesión o token pueda leer este repositorio y tocá Actualizar. Si cambiaste una variable de entorno, reiniciá el visor: las lee al arrancar."),
      not_found: L("The host does not know this repository. Check the remote's address with git remote -v.", "El proveedor no conoce este repositorio. Revisá la dirección del remoto con git remote -v."),
      network: L("There is no connection to the host. Check your network and press Refresh.", "No hay conexión con el proveedor. Revisá tu red y tocá Actualizar."),
      other: L("It could not be read. See the message and press Refresh to try again.", "No se pudo leer. Mirá el mensaje y tocá Actualizar para probar de nuevo.")
    }[code] || "";
  }

  // The same reason in several repos (a missing session, an expired token) is said once, above the list: each row only says
  // that its pull requests were not read.
  var errorKey = function (r) { return r.prsError ? (r.provider || "") + "|" + r.prsError.code + "|" + r.prsError.message : ""; };
  function sameError(r) { return LIST.repos.filter(function (x) { return x.prsError && errorKey(x) === errorKey(r); }).length > 1; }
  function prsWarn(e, title) {
    return '<div class="ch-warn" role="note"><span>' + chip("ch-att", esc(title)) + ' <span class="ch-m">' + esc(say(e.message)) + '</span></span><span class="ch-mid">' + esc(prsHelp(e.code)) + "</span></div>";
  }
  function sharedErrors() {
    var seen = {};
    return LIST.repos.filter(function (r) { var k = errorKey(r); if (!k || seen[k] || !sameError(r) || r.provider) return false; // A known host says it in Connections, once.
      seen[k] = true; return true; }).map(function (r) {
      var n = LIST.repos.filter(function (x) { return errorKey(x) === errorKey(r); }).length, where = r.provider ? " " + L("on ", "de ") + PROV[r.provider] : "";
      return prsWarn(r.prsError, L("The pull requests of " + num(n) + " repositories" + where + " could not be read", "No se pudieron leer los PRs de " + num(n) + " repositorios" + where));
    }).join("").replace(/class="ch-warn"/g, 'class="ch-warn ch-shared"');
  }

  function repoRow(r, i) {
    var open = !!OPENREPO[r.id], counts;
    var prs = r.prsError ? L("PRs not read", "PRs sin leer") : pl(r.counts.prs, "PR", "PRs", "PR", "PRs");
    counts = prs + " · " + pl(r.counts.branches, "branch", "branches", "rama", "ramas") + " · " + pl(r.counts.worktrees, "worktree", "worktrees", "worktree", "worktrees");
    var br = r.branch ? esc(r.branch) + (r.dirty > 0 ? '<span title="' + esc(pl(r.dirty, "uncommitted file", "uncommitted files", "archivo sin commitear", "archivos sin commitear")) + '">*</span>' : "") : '<span class="ch-soft">' + L("detached commit", "commit suelto") + "</span>";
    var sync = !r.branch ? "" : r.sync ? num(r.sync.behind) + "↓ " + num(r.sync.ahead) + "↑" : L("Not published", "Sin publicar");
    var syncTitle = r.sync ? L(plural(r.sync.behind, "commit behind", "commits behind") + ", " + plural(r.sync.ahead, "commit ahead", "commits ahead"), plural(r.sync.behind, "commit atrás", "commits atrás") + ", " + plural(r.sync.ahead, "commit adelante", "commits adelante")) : "";
    var out = '<div class="ch-repo"><div class="ch-row ch-sp"><div class="ch-row"><button type="button" class="ch-rt" data-a="repo" data-k="' + i + '" data-f="repo-' + i + '" aria-expanded="' + open + '"><span class="ch-soft" aria-hidden="true">' + (open ? "▾" : "▸") + "</span>" + esc(r.name) + "</button>" +
      '<span class="ch-s ch-soft">' + (r.provider ? PROV[r.provider] || esc(r.provider) : L("No known host", "Sin proveedor conocido")) + '</span><span class="ch-s ch-soft">' + counts + "</span>" +
      (r.counts.merged > 0 ? '<span class="ch-s ch-soft">' + (r.counts.merged === 1 ? L("1 already merged", "1 ya mergeada") : L(num(r.counts.merged) + " already merged", num(r.counts.merged) + " ya mergeadas")) + "</span>" : "") +
      '</div><div class="ch-row"><span class="ch-branch"><svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="4" cy="3.5" r="1.8"></circle><circle cx="4" cy="12.5" r="1.8"></circle><circle cx="12" cy="5" r="1.8"></circle><path d="M4 5.3v5.4M12 6.8c0 3-8 1.5-8 4"></path></svg>' + br + '</span><span class="ch-s ch-soft" style="min-width:84px"' + (syncTitle ? ' title="' + esc(syncTitle) + '"' : "") + ">" + esc(sync) + "</span></div></div>";
    if (r.prsError && !sameError(r)) out += prsWarn(r.prsError, L("Its pull requests could not be read", "No se pudieron leer sus PRs"));
    if (r.error) out += '<div class="ch-warn" role="note"><span>' + chip("ch-bad", L("The clone could not be read", "No se pudo leer el clon")) + ' <span class="ch-m">' + esc(r.error) + "</span></span></div>";
    if (open) {
      out += '<div class="ch-wts">' + (r.worktrees.length ? r.worktrees.map(function (w) {
        var st = w.error ? '<span class="ch-bad">' + esc(w.error) + "</span>" : w.dirty > 0 ? pl(w.dirty, "uncommitted file", "uncommitted files", "archivo sin commitear", "archivos sin commitear") : L("No changes", "Sin cambios");
        return '<div class="ch-row ch-s">' + chip("", w.main ? L("Clone", "Clon") : "Worktree") + '<span class="ch-m ch-mid">' + esc(w.path) + "</span><span>" + (w.branch ? esc(w.branch) : esc(L("detached commit ", "commit suelto ") + String(w.head || "").slice(0, 7))) + '</span><span class="ch-soft">' + st + "</span></div>";
      }).join("") : '<span class="ch-s ch-soft">' + L("No worktrees.", "Sin worktrees.") + "</span>") + "</div>";
    }
    return out + "</div>";
  }
  function reposHtml() {
    if (!LIST) return "";
    return '<div class="ch-row" style="padding:10px 0"><h2>' + L("Repositories", "Repositorios") + '</h2><span class="ch-soft">' + num(LIST.repos.length) + "</span></div>" + sharedErrors() +
      (LIST.repos.length ? LIST.repos.map(repoRow).join("") : '<p class="ch-s ch-soft" style="padding:0 0 12px">' + L("No repository of the project has its folder on this machine, so there is nothing to read. Clone them (or open the brain from the folder where they are) and press Refresh.", "Ningún repositorio del proyecto tiene su carpeta en esta máquina, así que no hay nada para leer. Clonalos (o abrí el cerebro desde la carpeta donde están) y tocá Actualizar.") + "</p>");
  }
  function statesHtml() {
    var all = LIST ? LIST.changes : [];
    return STATES.map(function (s) {
      var info = stateInfo(s), n = all.filter(function (c) { return byR(c) && byQ(c) && byK(c) && c.state === s; }).length, on = FS === s;
      return '<button type="button" class="ch-state' + (on ? " on" : "") + '" data-a="state" data-k="' + s + '" data-f="state-' + s + '" aria-pressed="' + on + '"><span class="ch-big" style="color:' + info.col + '">' + (s !== "none" && !n && unread().length ? '<span title="' + esc(L("Not read, so it isn't known", "Sin leer: no se sabe cuántos hay")) + '">?</span>' : num(n)) + '</span><span class="ch-nm"><b>' + esc(info.n) + "</b><span>" + esc(info.h) + "</span></span></button>";
    }).join("");
  }
  function kindsHtml() {
    var all = LIST ? LIST.changes : [];
    return [["", L("All", "Todo")], ["pr", L("PRs", "PRs")], ["branch", L("Branches with no PR", "Ramas sin PR")], ["worktree", "Worktrees"]].map(function (k) {
      var n = all.filter(function (c) { return byR(c) && byQ(c) && byS(c) && (!k[0] || (c.kinds || [c.kind]).indexOf(k[0]) >= 0); }).length, on = FK === k[0];
      return '<button type="button" class="ch-b' + (on ? " on" : "") + '" data-a="kind" data-k="' + k[0] + '" data-f="kind-' + (k[0] || "all") + '" aria-pressed="' + on + '">' + esc(k[1]) + ' <span class="ch-soft">' + (k[0] === "pr" && !n && unread().length ? '<span title="' + esc(L("Not read, so it isn't known", "Sin leer: no se sabe cuántos hay")) + '">?</span>' : num(n)) + "</span></button>";
    }).join("");
  }
  // The repos in view whose pull requests are unknown: a zero there would say there are none.
  function unread() { return LIST ? LIST.repos.filter(function (r) { return (!FR || r.id === FR) && r.prsError && r.prsError.code !== "no_remote"; }) : []; }
  function unreadNote() {
    var rs = unread();
    if (!rs.length) return "";
    var seen = {};
    return rs.filter(function (r) { var k = errorKey(r); if (seen[k]) return false; seen[k] = true; return true; }).map(function (r) {
      var names = rs.filter(function (x) { return errorKey(x) === errorKey(r); }).map(function (x) { return x.name; }).join(", ");
      return prsWarn(r.prsError, L("Pull requests are missing from this list: those of " + names + " could not be read", "En esta lista faltan PRs: no se pudieron leer los de " + names));
    }).join("");
  }
  function repoSelectHtml() {
    if (!LIST || LIST.repos.length < 2) return "";
    return '<select class="ch-sel" id="ch-repo" data-f="repo-filter" aria-label="' + esc(L("Filter by repository", "Filtrar por repositorio")) + '"><option value="">' + L("All repositories", "Todos los repositorios") + "</option>" +
      LIST.repos.map(function (r) { return '<option value="' + esc(r.id) + '"' + (FR === r.id ? " selected" : "") + ">" + esc(r.name) + "</option>"; }).join("") + "</select>";
  }
  function emptyWhy() {
    var repos = LIST.repos;
    if (!repos.length) return L("There are no repositories to read: none of the project's repos has its folder on this machine.", "No hay repositorios para leer: ninguno de los del proyecto tiene su carpeta en esta máquina.");
    var failed = repos.filter(function (r) { return r.prsError || r.error; });
    var s = L("Nothing is open: no pull requests, no branches with no PR and no worktrees with changes in " + plural(repos.length, "repository", "repositories") + ".", "No hay nada abierto: ni PRs, ni ramas sin PR, ni worktrees con cambios en " + plural(repos.length, "repositorio", "repositorios") + ".");
    if (failed.length) s += " " + L(plural(failed.length, "repository's", "repositories'") + " pull requests could not be read (see the reasons above): that may be why.", (failed.length === 1 ? "No se pudieron leer los PRs de 1 repositorio" : "No se pudieron leer los PRs de " + num(failed.length) + " repositorios") + " (mirá los motivos arriba): puede ser la razón.");
    return s;
  }
  // How many tests that were already there an analyzed change alters, whatever kind it is: which ones to look at first.
  function alteredMark(c) {
    var x = checkOf(c, "existing"), t = x && Number(x.data.total) || 0, f = t && Number(x.data.first) || 0, b = t && Number(x.data.broken) || 0;
    if (!t) return "";
    var all = !Number(x.data.pending);
    return '<br><a class="ch-chip ' + (all ? "ch-ok" : b ? "ch-bad" : f ? "ch-att" : "") + '" style="margin-top:6px" href="' + link("tests", { show: "altered" }, c.id) + '" title="' + esc(L("Tests that were already written and this change edits, replaces or deletes, or that now fail", "Tests que ya estaban escritos y este cambio edita, reemplaza o borra, o que ahora fallan")) + '">' +
      (all ? "✔ " + pl(t, "existing test reviewed", "existing tests reviewed", "test existente revisado", "tests existentes revisados") : b ? pl(b, "existing test fails", "existing tests fail", "test existente falla", "tests existentes fallan") : pl(t, "existing test altered", "existing tests altered", "test existente alterado", "tests existentes alterados") + (f && f < t ? " · " + num(f) + L(" to look at first", " para mirar primero") : "")) + "</a>";
  }
  function tableHtml() {
    if (!LIST) return '<p class="ch-mid" style="padding:20px" role="status">' + (LERR ? "" : L("Reading the repositories…", "Leyendo los repositorios…")) + "</p>";
    var rows = LIST.changes.filter(function (c) { return byR(c) && byQ(c) && byK(c) && byS(c); }).sort(function (a, b) { return Date.parse(b.updated) - Date.parse(a.updated); });
    if (!LIST.changes.length) return '<p class="ch-mid" style="padding:20px">' + esc(emptyWhy()) + "</p>";
    var th = function (t, w) { return '<th scope="col" style="width:' + w + '%">' + esc(t) + "</th>"; };
    var rowOf = function (c) {
      var info = stateInfo(c.state), title = c.title || c.branch || c.repoName;
      var stateName = c.kind !== "pr" && c.state === "none" && !c.unpublished && prsUnread(c) ? L("PRs not read", "PRs sin leer") : info.n;
      var past = c.past ? " " + chip("ch-att", c.past.state === "merged" ? L("#" + c.past.number + " merged: has new commits", "#" + c.past.number + " mergeado: tiene commits nuevos") : L("#" + c.past.number + " declined", "#" + c.past.number + " descartado")) : "";
      return '<tr data-a="open" data-k="' + esc(c.id) + '"><td><a class="ch-title" href="' + link("summary", null, c.id) + '">' + esc(title) + (c.number != null ? ' <span class="ch-soft">#' + esc(c.number) + "</span>" : "") + "</a>" + past + '<br><span class="ch-m ch-soft">' + esc(c.branch || L("detached commit ", "commit suelto ") + String(c.head || "").slice(0, 7)) + "</span></td>" +
        "<td>" + esc(c.repoName) + '<br><span class="ch-s ch-soft">' + esc(c.author || "") + '</span></td><td><span class="ch-chip ' + info.cls + '">' + esc(stateName) + "</span>" + alteredMark(c) + "</td>" +
        "<td>" + esc(why(c)) + '<br><span class="ch-s ch-soft">' + esc(ciLine(c)) + '</span></td><td class="ch-mid ch-s">' + esc(whenShort(c.updated)) + "</td></tr>";
    };
    // By what there is to do with each: review it, publish it, or commit it.
    var body = [["pr", L("Open pull requests", "PRs abiertos")], ["branch", L("Branches with no pull request", "Ramas sin PR")], ["worktree", L("Uncommitted work and worktrees", "Sin commitear y worktrees")]].map(function (g) {
      var mine = rows.filter(function (c) { return c.kind === g[0]; });
      return mine.length ? '<tr class="ch-group"><th scope="colgroup" colspan="5">' + esc(g[1]) + ' <span class="ch-soft">' + num(mine.length) + "</span></th></tr>" + mine.map(rowOf).join("") : "";
    }).join("");
    return unreadNote() + '<table class="ch-t"><thead><tr>' + th(L("Change", "Cambio"), 32) + th(L("Repository and author", "Repositorio y autor"), 18) + th(L("State", "Estado"), 17) + th(L("To approve", "Para aprobar"), 22) + th(L("Last change", "Último cambio"), 11) + "</tr></thead><tbody>" + body + "</tbody></table>" +
      (rows.length ? "" : '<div class="ch-row" style="padding:20px"><span class="ch-mid">' + L("No change matches the filters.", "Ningún cambio coincide con los filtros.") + '</span><button type="button" class="ch-b" data-a="clear" data-f="clear">' + L("Clear filters", "Quitar filtros") + "</button></div>") + doneHtml();
  }
  // What is over is out of the way, and there for whoever looks for it.
  function doneHtml() {
    if (FS || FK) return "";
    var all = [];
    LIST.repos.forEach(function (r) { if (!FR || r.id === FR) (r.done || []).forEach(function (d) { if (!FQ || (d.branch + " " + (d.title || "") + " " + r.name).toLowerCase().indexOf(FQ.toLowerCase()) >= 0) all.push({ r: r, d: d }); }); });
    if (!all.length) return "";
    return '<details class="tf" data-d="done"' + isOpen("done", false) + "><summary>" + L("Merged or declined", "Mergeadas o descartadas") + ' <span class="ch-soft">' + num(all.length) + '</span></summary><ul class="ch-list">' + all.map(function (x) {
      var d = x.d, pr = d.number != null ? ' <a href="' + esc(d.url) + '" target="_blank" rel="noopener">#' + esc(d.number) + "</a> " + esc(d.title || "") : "";
      return "<li>" + chip(d.state === "merged" ? "ch-ok" : "", d.state === "merged" ? L("Merged", "Mergeada") : L("Declined", "Descartada")) + ' <span class="ch-m">' + esc(d.branch) + '</span> <span class="ch-soft">' + esc(x.r.name) + "</span>" + pr + "</li>";
    }).join("") + "</ul></details>";
  }
  // One line per host the project uses, and how to fix the one that does not answer. A token typed here stays on this machine.
  function connHtml() {
    if (!LIST) return "";
    return ["github", "bitbucket"].map(function (p) {
      var repos = LIST.repos.filter(function (r) { return r.provider === p; });
      if (!repos.length) return "";
      var bad = repos.filter(function (r) { return r.prsError; });
      var head = "<b>" + PROV[p] + "</b> " + chip(bad.length ? "ch-att" : "ch-ok", bad.length ? L("Not connected", "Sin conexión") : L("Connected", "Conectado")) + ' <span class="ch-s ch-soft">' + pl(repos.length, "repository", "repositories", "repositorio", "repositorios") + "</span>";
      var how = p === "github"
        ? "<p>" + L("Your own session of the GitHub CLI is used. To sign in, run <code>gh auth login</code> in a terminal and press Refresh.", "Se usa tu sesión de la CLI de GitHub. Para iniciarla, corré <code>gh auth login</code> en una terminal y tocá Actualizar.") + "</p>"
        : "<p>" + L("Create a token in Bitbucket that can read repositories and pull requests. With an API token, write your account email too; an access token of a repository or workspace goes alone. It is kept on this machine only.", "Creá un token en Bitbucket que pueda leer repositorios y pull requests. Con un API token, escribí también el email de tu cuenta; un access token de repositorio o workspace va solo. Queda guardado solo en esta máquina.") + '</p><p class="ch-row"><input class="ch-sel" id="ch-bb-email" type="email" autocomplete="off" placeholder="' + esc(L("Account email", "Email de la cuenta")) + '" aria-label="' + esc(L("Account email", "Email de la cuenta")) + '"><input class="ch-sel" id="ch-bb-token" type="password" autocomplete="off" placeholder="Token" aria-label="Token"><button type="button" class="ch-b" data-a="bb-save" data-f="bb-save">' + L("Save and try", "Guardar y probar") + '</button><button type="button" class="ch-b" data-a="bb-forget" data-f="bb-forget">' + L("Forget the saved one", "Olvidar el guardado") + '</button></p><p class="ch-s" id="ch-bb-msg" role="status"></p>';
      return '<details class="tf"' + (bad.length ? " open" : "") + "><summary>" + head + "</summary>" + (bad.length ? '<p class="ch-s ch-mid">' + esc(say(bad[0].prsError.message)) + "</p>" : "") + how + "</details>";
    }).join("");
  }
  var CONN = "";
  // Repainted only when it says something else: what is being typed is not lost to a refresh.
  function paintConn() {
    var h = connHtml(), e = elem("ch-conn");
    if (!e || (h === CONN && e.innerHTML)) return;
    CONN = h; e.innerHTML = h; e.hidden = !h;
  }
  function saveToken(forget) {
    var email = elem("ch-bb-email"), token = elem("ch-bb-token"), msg = elem("ch-bb-msg");
    var say2 = function (t) { if (msg) msg.textContent = t; };
    if (!forget && !(token && token.value.trim())) return say2(L("Write the token.", "Escribí el token."));
    say2(L("Trying…", "Probando…"));
    call("/api/connections/bitbucket", forget ? { token: null } : { email: email.value.trim(), token: token.value.trim() }).then(function (r) { LIST = r; CONN = ""; paintListParts(); }, function (er) { say2(er.message); });
  }
  function topHtml() {
    return (LIST ? '<span class="ch-s ch-soft" id="ch-read">' + L("Read ", "Leído ") + esc(ago(LIST.read)) + "</span>" : "") +
      '<button type="button" class="ch-b" data-a="refresh" data-f="refresh"' + (REFRESHING ? ' disabled aria-busy="true"' : "") + ">" + (REFRESHING ? L("Refreshing…", "Actualizando…") : L("Refresh", "Actualizar")) + "</button>";
  }
  function msgHtml() {
    if (!LERR) return "";
    return '<div class="ch-err" role="alert">' + L("The changes could not be read: ", "No se pudieron leer los cambios: ") + esc(LERR) + ' <button type="button" class="ch-b" data-a="retry-list" data-f="retry">' + L("Try again", "Reintentar") + "</button></div>";
  }
  // Repaints the parts without losing which button had the focus.
  function keep(fn) {
    var a = typeof document !== "undefined" ? document.activeElement : null, key = a && a.getAttribute ? a.getAttribute("data-f") : null;
    fn();
    if (key && root.querySelector) { var n = root.querySelector('[data-f="' + key + '"]'); if (n && n.focus) n.focus(); }
  }
  var setPart = function (id, h) { var e = elem(id); if (e) e.innerHTML = h; };
  function paintListParts() {
    keep(function () {
      setPart("ch-top", topHtml()); setPart("ch-msg", msgHtml()); paintConn(); setPart("ch-repos", reposHtml());
      setPart("ch-states", statesHtml()); setPart("ch-kinds", kindsHtml()); setPart("ch-repo-box", repoSelectHtml()); setPart("ch-table", tableHtml());
    });
  }
  function paintListFilters() { keep(function () { setPart("ch-states", statesHtml()); setPart("ch-kinds", kindsHtml()); setPart("ch-table", tableHtml()); }); }
  function paintListShell() {
    root.innerHTML = '<div class="ch-row ch-sp"><div><h1>' + L("Changes", "Cambios") + '</h1><p class="ch-mid">' + L("Everything that is open in the project's repositories, whether they are on GitHub or on Bitbucket.", "Todo lo que está abierto en los repositorios del proyecto, estén en GitHub o en Bitbucket.") + '</p></div><div class="ch-row" id="ch-top"></div></div>' +
      '<div id="ch-msg"></div><section class="ch-card" style="padding:8px 18px" aria-label="' + esc(L("Connections", "Conexiones")) + '" id="ch-conn" hidden></section><section class="ch-card" style="padding:8px 18px" aria-label="' + esc(L("Repositories", "Repositorios")) + '" id="ch-repos"></section>' +
      '<div class="ch-states" id="ch-states" role="group" aria-label="' + esc(L("Filter by state", "Filtrar por estado")) + '"></div>' +
      '<section class="ch-col" style="gap:12px"><div class="ch-row"><div class="ch-row" style="gap:6px" id="ch-kinds" role="group" aria-label="' + esc(L("Filter by kind", "Filtrar por tipo")) + '"></div>' +
      '<div id="ch-repo-box"></div>' +
      '<label for="ch-q" style="flex:1 1 240px"><input id="ch-q" class="ch-q" type="search" aria-label="' + esc(L("Search a change", "Buscar un cambio")) + '" placeholder="' + esc(L("Search by title, branch, repository or author", "Buscar por título, rama, repositorio o autor")) + '" value="' + esc(FQ) + '"></label></div>' +
      '<div class="ch-card ch-tablecard" id="ch-table"></div></section>';
    paintListParts();
  }
  function loadList(refresh) {
    if (!ED || LBUSY) return;
    LBUSY = true;
    if (refresh) { REFRESHING = true; setPart("ch-top", topHtml()); }
    call("/api/changes" + (refresh ? "?refresh=1" : "")).then(function (j) {
      LBUSY = false; REFRESHING = false; LERR = ""; LIST = j;
      if (FR && !j.repos.some(function (r) { return r.id === FR; })) FR = "";
      afterList();
    }, function (e) { LBUSY = false; REFRESHING = false; LERR = e.message; afterList(); });
  }
  function afterList() {
    tell();
    if (MODE !== "list" || !visible()) return;
    paintListParts();
    clearTimeout(TL);
    // While analyses run, the list is asked again (only its parts are repainted: search, focus and scroll stay).
    if (LIST && LIST.analyzing > 0) TL = setTimeout(function () { loadList(false); }, 4000);
    clearTimeout(TC);
    TC = setTimeout(function () { if (MODE === "list" && visible()) setPart("ch-top", topHtml()); }, 30000);
  }

  // =====================================================================
  // THE DETAIL
  // =====================================================================
  var detailOf = function () { var e = CUR && DET[CUR.id]; return e && e.data ? e.data : null; };
  var anaOf = function () { var a = CUR && ANA[CUR.id]; return a && a.status === "done" ? a.analysis : null; };
  var isPr = function () { var d = detailOf(); return !!d && d.change.kind === "pr"; };
  var caseTitle = function (c) { return c.name || (/\|$/.test(c.id) ? L("Rules in no use case", "Reglas sin caso de uso") + " · " + c.feature.name : c.feature.name); };
  var STAGE = { copy: ["Copying the code…", "Copiando el código…"], index: ["Indexing…", "Indexando…"], analyze: ["Analyzing the use cases…", "Analizando los casos de uso…"], wait: ["Waiting its turn…", "Esperando su turno…"] };
  function stageText(a) {
    if (!a) return L("Asking for the analysis…", "Pidiendo el análisis…");
    var s = a.stage && STAGE[a.stage] ? STAGE[a.stage] : a.status === "queued" ? STAGE.wait : STAGE.analyze;
    return L(s[0], s[1]);
  }
  function stageCard() {
    var a = CUR ? ANA[CUR.id] : null;
    return '<div class="ch-card ch-row" role="status"><span class="ch-spin" aria-hidden="true"></span><span>' + esc(stageText(a)) + '</span><span class="ch-s ch-soft">' + L("It updates by itself.", "Se actualiza solo.") + "</span></div>";
  }
  function failedCard(a) {
    return '<div class="ch-err" role="alert"><b>' + L("This change could not be analyzed.", "No se pudo analizar este cambio.") + "</b><br>" + esc(a.error || "") + '<br><button type="button" class="ch-b" style="margin-top:8px" data-a="reanalyze" data-f="reanalyze">' + L("Try again", "Reintentar") + "</button></div>";
  }
  // The analysis tabs: the stage while it works, the error with "Try again" if it failed, the content if it is done.
  function withAnalysis(fn) {
    var a = ANA[CUR.id];
    if (a && a.status === "failed") return failedCard(a);
    if (!a || a.status !== "done") return stageCard();
    return fn(a.analysis);
  }
  var missingRules = function (A) { var seen = {}, n = 0; A.cases.forEach(function (c) { c.rules.forEach(function (r) { var k = ruleOf(c, r).k; if (!seen[k]) { seen[k] = true; if (r.missing) n++; } }); }); return n; };

  var titleOf = function (c) { return c.title || c.branch || L("detached commit ", "commit suelto ") + String(c.head || "").slice(0, 7); };
  function headHtml() {
    var e = DET[CUR.id], back = crumbs([[L("Changes", "Cambios"), "#/changes"], [e && e.data ? titleOf(e.data.change) : CUR.id]]);
    if (!e || !e.data) {
      if (e && e.error) return '<div class="ch-col" style="gap:10px">' + back + '<div class="ch-err" role="alert">' + L("This change could not be read: ", "No se pudo leer este cambio: ") + esc(e.error) + " " + L("It may no longer exist (a closed pull request or a deleted branch).", "Puede que ya no exista (un PR cerrado o una rama borrada).") + ' <button type="button" class="ch-b" data-a="retry-detail" data-f="retry">' + L("Try again", "Reintentar") + "</button></div></div>";
      return '<div class="ch-col" style="gap:10px">' + back + '<p class="ch-mid" role="status">' + L("Reading the change…", "Leyendo el cambio…") + "</p></div>";
    }
    var d = e.data, c = d.change;
    var kind = c.kind === "pr" ? chip("ch-blu", c.draft ? L("Draft PR", "PR borrador") : L("Open PR", "PR abierto")) : c.kind === "branch" ? chip("", L("Branch with no PR", "Rama sin PR")) : chip("", "Worktree");
    var btn = c.kind === "pr" && isHttps(c.url) ? '<a class="ch-b" href="' + esc(c.url) + '" target="_blank" rel="noopener noreferrer">' + (c.provider ? L("Open on " + PROV[c.provider], "Abrir en " + PROV[c.provider]) : L("Open the PR", "Abrir el PR")) + "</a>" : "";
    var branch = c.branch || L("detached commit ", "commit suelto ") + String(c.head || "").slice(0, 7);
    return '<div class="ch-col" style="gap:10px">' + back + '<div class="ch-row ch-sp"><h1>' + esc(c.title || branch) + (c.number != null ? ' <span class="ch-soft" style="font-weight:600">#' + esc(c.number) + "</span>" : "") + '</h1><div class="ch-row">' + btn + "</div></div>" +
      '<div class="ch-row ch-s ch-mid">' + kind + "<span>" + esc(c.repoName) + '</span><span class="ch-m" style="display:inline-flex;gap:6px;align-items:center"><svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="4" cy="3.5" r="1.8"></circle><circle cx="4" cy="12.5" r="1.8"></circle><circle cx="12" cy="5" r="1.8"></circle><path d="M4 5.3v5.4M12 6.8c0 3-8 1.5-8 4"></path></svg>' + esc(branch) + (c.base ? " → " + esc(c.base) : "") + "</span>" +
      "<span>" + esc(c.author || L("Unknown author", "Autor desconocido")) + (c.commits != null ? " · " + pl(c.commits, "commit", "commits", "commit", "commits") : "") + " · " + esc(ago(c.updated)) + "</span>" +
      '<span><b style="color:var(--good)">+' + num(d.additions) + '</b> <b style="color:var(--bad)">−' + num(d.deletions) + "</b> " + L("in ", "en ") + pl(d.files.length, "file", "files", "archivo", "archivos") + "</span>" +
      (d.includesUncommitted ? chip("ch-att", L("Includes uncommitted files", "Incluye archivos sin commitear")) : "") + "</div></div>";
  }
  function tabsHtml() {
    var d = detailOf(), A = anaOf(), miss = A ? missingRules(A) : 0, alt = A ? toReview(A) : 0;
    var tabs = [["summary", L("Summary", "Resumen"), ""], ["code", L("Code", "Código"), d ? num(d.files.length) : ""], ["tests", L("Tests", "Pruebas"), alt ? L(num(alt) + " altered", num(alt) + (alt === 1 ? " alterado" : " alterados")) : miss ? L(num(miss) + " untested", num(miss) + " sin test") : "", alt ? "warn" : ""], ["map", L("Trace", "Recorrido"), ""]], keepCase = CUR.tab !== "summary" && UI.caseSel ? { "case": UI.caseSel } : null;
    return tabs.map(function (t) {
      var on = CUR.tab === t[0];
      return '<a href="' + link(t[0], t[0] === "summary" ? null : keepCase) + '"' + (on ? ' class="on" aria-current="page"' : "") + ">" + esc(t[1]) + (t[2] ? "<b" + (t[3] ? ' class="' + t[3] + '"' : "") + ">" + esc(t[2]) + "</b>" : "") + "</a>";
    }).join("");
  }

  // One choice of use case for the code, the tests and the trace: it goes in the address, so it is shared and it can be gone back to.
  function caseBarHtml() {
    var A = anaOf();
    if (CUR.tab === "summary" || !A || !A.cases.length) return "";
    var opts = function (cs) { return cs.map(function (c) { return '<option value="' + esc(c.id) + '"' + (UI.caseSel === c.id ? " selected" : "") + ">" + esc(caseTitle(c)) + (c.name ? " (" + esc(c.feature.name) + ")" : "") + "</option>"; }).join(""); };
    var group = function (label, cs) { return cs.length ? '<optgroup label="' + esc(label) + '">' + opts(cs) + "</optgroup>" : ""; };
    return '<label for="ch-case">' + L("Use case", "Caso de uso") + '</label><select id="ch-case" class="ch-sel" data-f="case-filter"><option value="">' + L("The whole change", "Todo el cambio") + "</option>" +
      group(L("The ones it changes", "Los que cambia"), A.cases.filter(function (c) { return c.how === "changed"; })) + group(L("They use code that changes", "Usan código que cambia"), A.cases.filter(function (c) { return c.how !== "changed"; })) + "</select>" +
      (UI.caseSel ? '<a class="ch-b" href="' + link(CUR.tab) + '">' + L("See the whole change", "Ver todo el cambio") + "</a>" : "");
  }

  // ---------- Summary ----------
  function condText(c, d, chk) {
    var x = chk.data || {}, ch = d.change, st = chk.state, id = chk.id, why = chk.why ? esc(say(chk.why)) : "";
    var base = esc(ch.base || L("the base", "la base"));
    if (id === "ci") {
      var ci = ch.ci || {};
      if (st === "met") return L(num(ci.passed) + " of " + num(ci.total) + " checks passed", num(ci.passed) + " de " + num(ci.total) + " verificaciones pasaron");
      var names = (ci.pending || []).map(function (p) { return esc(p.name); }).join(", ");
      if (st === "unmet") return L(num(ci.passed) + " of " + num(ci.total) + " checks passed", num(ci.passed) + " de " + num(ci.total) + " verificaciones pasaron") + (names ? ". " + L("Failing: ", "Fallan: ") + names : "");
      if (ci.state === "none") return L("This change has no CI checks.", "Este cambio no tiene verificaciones de CI.");
      if (ci.state === "running") return L("Still running: ", "Todavía corren: ") + names;
      return why || L("No data.", "Sin dato.");
    }
    if (id === "conflicts") {
      if (st === "met") return L("The branch is up to date with " + base, "La rama está al día con " + base);
      if (st === "unmet") return L("The branch has conflicts with " + base + ": solve them to approve.", "La rama tiene conflictos con " + base + ": resolvelos para aprobar.");
      return why || L("No data.", "Sin dato.");
    }
    if (id === "tests") {
      var tot = (Number(x.passed) || 0) + (Number(x.failed) || 0);
      if (st === "met") return L(num(x.passed) + " of " + num(tot) + " pass", num(x.passed) + " de " + num(tot) + " pasan");
      if (st === "unmet") return x.failed ? L(num(x.failed) + " of " + num(tot) + " fail", num(x.failed) + " de " + num(tot) + " fallan") : L("The run failed before giving results.", "La corrida falló antes de dar resultados.");
      return why || L("The tests were not run.", "Los tests no se corrieron.");
    }
    if (id === "existing") {
      if (st === "met") return Number(x.total) ? L("The " + num(x.total) + " tests that were already there and this change alters were reviewed", "Se revisaron los " + num(x.total) + " tests que ya existían y este cambio altera") : L("The change alters no test that was already there", "El cambio no altera ningún test que ya existía");
      if (st === "unmet") return L(num(x.pending) + " of the " + num(x.total) + " altered tests are to be reviewed", "Falta revisar " + num(x.pending) + " de los " + num(x.total) + " tests alterados") + (Number(x.broken) ? L(": " + num(x.broken) + " of them fail", ": " + num(x.broken) + (Number(x.broken) === 1 ? " falla" : " fallan")) : "");
      return why || L("No data.", "Sin dato.");
    }
    if (id === "rules") {
      var und = Number(x.undescribed) || 0;
      if (und) return L(pl(und, "file that changes has", "files that change have") + " no rule that says what it fulfills", pl(und, "", "", "archivo que cambia no tiene", "archivos que cambian no tienen") + " ninguna regla que diga qué cumple") + (x.missing ? L("; " + num(x.missing) + " rules have no test", "; " + num(x.missing) + " reglas no tienen test") : "");
      if (st === "met") return L("The " + num(x.total) + " affected rules have a test or are tested by hand", "Las " + num(x.total) + " reglas afectadas tienen test o se prueban a mano");
      if (st === "unmet") return L(num(x.missing) + " of the " + num(x.total) + " affected rules have no test", num(x.missing) + " de las " + num(x.total) + " reglas afectadas no tienen test");
      return why || L("No data.", "Sin dato.");
    }
    if (id === "coverage") {
      if (x.none) return L("The change adds no lines that can be covered.", "El cambio no agrega líneas que se puedan cubrir.");
      if (st === "unknown") return why || L("No data.", "Sin dato.");
      return num(x.percent) + " %, " + L("the minimum is ", "el mínimo es ") + num(x.minimum) + " %";
    }
    return why;
  }
  var CONDITIONS = ["existing", "ci", "conflicts", "tests", "rules", "coverage"];
  function conditionsCard(d) {
    var c = d.change, A = anaOf(), checks = A ? A.checks : c.checks, order = CONDITIONS;
    var list = order.map(function (id) { var r = null; (checks || []).forEach(function (x) { if (x.id === id) r = x; }); return r || { id: id, state: "unknown", data: {}, why: L("No data yet.", "Todavía sin dato.") }; });
    var lacking = list.filter(function (x) { return x.state !== "met"; }).length, host = c.provider ? PROV[c.provider] : "";
    var TITLE = { existing: L("Tests that were already there", "Tests que ya existían"), ci: L("CI is green", "CI en verde"), conflicts: L("No conflicts with ", "Sin conflictos con ") + esc(c.base || L("the base", "la base")), tests: L("Tests of the change", "Tests del cambio"), rules: L("Rules with a test", "Reglas con test"), coverage: L("Coverage of the changed lines", "Cobertura de las líneas cambiadas") };
    var waiting = !A && (!ANA[c.id] || ANA[c.id].status !== "failed");
    var rows = list.map(function (x) {
      var lk = "";
      if (x.id === "tests") lk = '<a class="ch-s" href="' + link("tests") + '">' + L("See tests", "Ver tests") + "</a>";
      else if (x.id === "existing") lk = x.state === "met" ? "" : '<a class="ch-s" href="' + link("tests", { show: "altered" }) + '">' + L("Review them", "Revisarlos") + "</a>";
      else if (x.id === "rules") lk = '<a class="ch-s" href="' + link("tests") + '">' + L("See which", "Ver cuáles") + "</a>";
      else if (x.id === "coverage") lk = '<a class="ch-s" href="' + link("code") + '" data-a="unc">' + L("See the uncovered", "Ver sin cubrir") + "</a>";
      else if (x.id === "ci") { var first = null; ((c.ci && c.ci.pending) || []).forEach(function (p) { if (!first && isHttps(p.url)) first = p; }); if (first) lk = '<a class="ch-s" href="' + esc(first.url) + '" target="_blank" rel="noopener noreferrer">' + L("See the CI", "Ver el CI") + "</a>"; }
      var text = waiting && x.state === "unknown" && (x.id === "existing" || x.id === "tests" || x.id === "rules" || x.id === "coverage") ? esc(stageText(ANA[c.id])) : condText(c, d, x);
      var ch = x.state === "met" ? chip("ch-ok", L("Met", "Cumple")) : x.state === "unmet" ? chip("ch-att", L("Missing", "Falta")) : chip("", L("No data", "Sin dato"));
      return '<div class="ch-cond"><div><span style="font-weight:600">' + TITLE[x.id] + '</span><br><span class="ch-s ch-mid">' + text + '</span></div><div class="ch-row">' + lk + ch + "</div></div>";
    }).join("");
    return '<section class="ch-card" style="flex:3 1 560px"><div class="ch-row ch-sp" style="padding-bottom:12px"><h2>' + (lacking ? L(num(lacking) + " of " + num(list.length) + " conditions are missing to approve", "Faltan " + num(lacking) + " de " + num(list.length) + " condiciones para aprobar") : L("All " + num(list.length) + " conditions to approve are met", "Se cumplen las " + num(list.length) + " condiciones para aprobar")) + "</h2>" +
      (host ? '<span class="ch-s ch-soft">' + L("It is approved on " + host, "Se aprueba en " + host) + "</span>" : "") + "</div>" + rows + "</section>";
  }
  var LEVEL = function (l) { return { low: [L("Low", "Bajo"), "ch-ok"], medium: [L("Medium", "Medio"), "ch-blu"], high: [L("High", "Alto"), "ch-att"] }[l] || [l, ""]; };
  // ---------- Summary: how it is, what is left and what it can break ----------
  var sumCheck = function (d, id) { var A = anaOf(), r = null; ((A ? A.checks : d.change.checks) || []).forEach(function (x) { if (x.id === id) r = x; }); return r || { id: id, state: "unknown", data: {} }; };
  var intoOf = function (d) { return d.into || { behind: null, conflicts: null }; };
  var namesBox = function (k, title, xs) { return '<details class="tf" data-d="' + esc(k) + '"' + isOpen(k, false) + "><summary>" + title + '</summary><ul class="ch-list">' + xs.map(function (x) { return "<li>" + x + "</li>"; }).join("") + "</ul></details>"; };
  // What is left to do, in the order it is worth doing it. Each step takes to where it is done.
  function stepsOf(d) {
    var c = d.change, A = anaOf(), out = [], into = intoOf(d), base = esc(c.base || L("the base", "la base")), x;
    var step = function (text, href, label, extra) { out.push("<li><div class=\"ch-row ch-sp\"><span>" + text + "</span>" + (href ? '<a class="ch-s" href="' + esc(href) + '"' + (extra || "") + ">" + label + "</a>" : "") + "</div>"); };
    if (sumCheck(d, "conflicts").state === "unmet") {
      var fs = into.conflicts || [];
      step(L("Bring " + base + " in: ", "Traer " + base + ": ") + (into.behind ? L("it is " + plural(into.behind, "commit", "commits") + " behind and ", "está " + plural(into.behind, "commit", "commits") + " atrás y ") : "") + (fs.length ? L("it conflicts in " + plural(fs.length, "file", "files"), "choca en " + plural(fs.length, "archivo", "archivos")) : L("it has conflicts", "tiene conflictos")));
      if (fs.length) out[out.length - 1] += namesBox("sum-conf", L("Which files", "Qué archivos"), fs.map(function (f) { return "<code>" + esc(f) + "</code>"; }));
    }
    if (sumCheck(d, "ci").state === "unmet") { var bad = null; ((c.ci && c.ci.pending) || []).forEach(function (p) { if (!bad && isHttps(p.url)) bad = p; }); step(L("Fix the CI: it is failing", "Arreglar el CI: está fallando"), bad && bad.url, L("See the CI", "Ver el CI"), ' target="_blank" rel="noopener noreferrer"'); }
    if (A) {
      x = sumCheck(d, "tests");
      if (x.state === "unmet") step(Number(x.data.failed) ? pl(Number(x.data.failed), "test fails: fix it", "tests fail: fix them", "test falla: hay que arreglarlo", "tests fallan: hay que arreglarlos") : L("Run the tests again: the last run failed", "Correr los tests de nuevo: la última corrida falló"), link("tests"), L("See tests", "Ver tests"));
      else if (x.state === "unknown" && A.run.command && A.run.status !== "running") step(L("Run the tests: there are no results yet", "Correr los tests: todavía no hay resultados"), link("tests"), L("Go to run them", "Ir a correrlos"));
      else if (x.state === "unknown" && A.run.unknown) step(L("Say how the tests run: FlowBrain did not recognize it", "Decir cómo se corren los tests: FlowBrain no lo reconoció"), link("tests"), L("Go to see it", "Ir a verlo"));
      var n = toReview(A), first = (A.altered || []).filter(function (t) { return t.level !== "setup" && !t.reviewed; }).length;
      if (n) step(L("Review " + pl(n, "test", "tests") + " that " + (n === 1 ? "was" : "were") + " already there and this change alters", "Revisar " + pl(n, "", "", "test que ya existía y este cambio altera", "tests que ya existían y este cambio altera")) + (first && first < n ? ' <span class="ch-mid">' + L(num(first) + " to look at first", num(first) + " para mirar primero") + "</span>" : ""), link("tests", { show: "altered" }), L("Review", "Revisar"));
      x = sumCheck(d, "rules");
      if (x.state === "unmet" && Number(x.data.undescribed)) step(L("Write the rule of " + pl(Number(x.data.undescribed), "file that changes", "files that change") + ", with its test", "Escribir la regla de " + pl(Number(x.data.undescribed), "", "", "archivo que cambia", "archivos que cambian") + ", con su test"), link("tests"), L("See which", "Ver cuáles"));
      if (x.state === "unmet" && Number(x.data.missing)) step(L("Cover " + pl(Number(x.data.missing), "rule with no test", "rules with no test"), "Cubrir " + pl(Number(x.data.missing), "", "", "regla sin test", "reglas sin test")), link("tests"), L("See which", "Ver cuáles"));
      x = sumCheck(d, "coverage");
      if (x.state === "unmet") step(L("Raise the coverage: " + num(x.data.percent) + " %, the minimum is " + num(x.data.minimum) + " %", "Subir la cobertura: " + num(x.data.percent) + " %, el mínimo es " + num(x.data.minimum) + " %"), link("code"), L("See the uncovered", "Ver sin cubrir"), ' data-a="unc"');
    }
    if (c.worktree && c.worktree.dirty > 0) step(L("Commit " + pl(c.worktree.dirty, "file", "files"), "Commitear " + pl(c.worktree.dirty, "", "", "archivo", "archivos")));
    if (c.kind !== "pr" && c.unpublished) step(L("Publish the branch: it exists only on this machine", "Publicar la rama: existe solo en esta máquina"));
    return out.map(function (s) { return s + "</li>"; });
  }
  function verdictCard(d) {
    var c = d.change, A = anaOf(), steps = stepsOf(d), pr = c.kind === "pr", title, sub = "", tone = steps.length ? "" : " ok";
    if (pr) {
      var lack = CONDITIONS.filter(function (id) { return sumCheck(d, id).state !== "met"; }).length;
      title = !lack ? L("Ready to approve", "Listo para aprobar") : !A ? L("What is known so far", "Lo que se sabe hasta ahora") : L("Not ready to approve yet", "Todavía no está listo para aprobar");
      if (lack) tone = "";
    } else title = !A ? L("What is known so far", "Lo que se sabe hasta ahora") : steps.length ? L("Not ready for a pull request yet", "Todavía no está lista para un PR") : L("Ready to open a pull request", "Lista para abrir un PR");
    if (!A) tone = " wait";
    if (A) {
      var direct = A.cases.filter(function (x) { return x.how === "changed"; }).length, used = A.cases.length - direct;
      sub = !A.cases.length ? L("No use case reaches the code that changes.", "Ningún caso de uso llega al código que cambia.") :
        (direct ? L("It changes " + plural(direct, "use case", "use cases"), "Cambia " + plural(direct, "caso de uso", "casos de uso")) : L("It changes no use case", "No cambia ningún caso de uso")) + (used ? L(direct ? "; " + (used === 1 ? "1 more uses" : num(used) + " more use") + " that code" : ", but " + (used === 1 ? "1 uses" : num(used) + " use") + " that code", direct ? "; " + (used === 1 ? "otro usa" : "otros " + num(used) + " usan") + " ese código" : ", pero " + (used === 1 ? "1 usa" : num(used) + " usan") + " ese código") : "") + ".";
    }
    var lv = A ? LEVEL(A.reach.level) : null;
    return '<section class="ch-card ch-stack ch-verdict' + tone + '"><div class="ch-row ch-sp" style="align-items:flex-start"><div><h2>' + title + "</h2>" + (sub ? '<p class="ch-mid">' + sub + "</p>" : "") + "</div>" +
      (lv ? chip(lv[1], L("Scope: ", "Alcance: ") + esc(lv[0].toLowerCase())) : "") + "</div>" +
      (steps.length ? '<ol class="ch-steps">' + steps.join("") + "</ol>" : "") + (!pr && A && !steps.length && c.ahead > 0 ? '<p class="ch-s ch-mid">' + pl(c.ahead, "commit has no pull request yet.", "commits have no pull request yet.", "commit todavía no tiene un PR.", "commits todavía no tienen un PR.") + "</p>" : "") + "</section>";
  }
  var segs = function (xs) { return '<div class="ch-seg" aria-hidden="true">' + xs.filter(function (x) { return x[0]; }).map(function (x) { return '<i style="flex:' + x[0] + " 1 0;background:" + x[1] + '"></i>'; }).join("") + "</div>"; };
  function tilesHtml(d) {
    var A = anaOf(), into = intoOf(d), cf = sumCheck(d, "conflicts"), base = esc(d.change.base || L("the base", "la base")), out = "", x;
    var tile = function (label, big, sub, cls, bar, href, act) { out += '<div><span class="ch-s ch-mid">' + label + '</span><b class="' + (cls || "") + '">' + big + "</b>" + (bar || "") + '<span class="ch-s ch-soft">' + sub + "</span>" + (href ? '<a class="ch-s" href="' + href + '">' + act + "</a>" : "") + "</div>"; };
    if (A) {
      x = sumCheck(d, "rules").data;
      var tot = Number(x.total) || 0, miss = Number(x.missing) || 0;
      tile(L("Rules with a test", "Reglas con test"), tot ? L(num(tot - miss) + " of " + num(tot), num(tot - miss) + " de " + num(tot)) : "—", tot ? (miss ? L(num(miss) + " with no test", num(miss) + " sin test") : L("None is missing", "No falta ninguna")) : (Number(x.undescribed) ? pl(Number(x.undescribed), "file with no rule", "files with no rule", "archivo sin regla", "archivos sin regla") : L("No rule is affected", "Ninguna regla afectada")), tot ? (miss ? "warn" : "ch-tok") : Number(x.undescribed) ? "warn" : "", tot ? segs([[tot - miss, "var(--good)"], [miss, "var(--attention)"]]) : "", link("tests"), L("See the rules", "Ver las reglas"));
      var all = (A.altered || []).length, left = toReview(A);
      tile(L("Existing tests to review", "Tests existentes por revisar"), num(left), all ? L(num(all - left) + " of " + num(all) + " reviewed", num(all - left) + " de " + num(all) + " revisados") : L("The change alters none", "El cambio no altera ninguno"), left ? "warn" : "ch-tok", "", all ? link("tests", { show: "altered" }) : "", L("Review them", "Revisarlos"));
    }
    var late = into.behind === null || into.behind === undefined ? "" : into.behind ? L(plural(into.behind, "commit", "commits") + " behind " + base, plural(into.behind, "commit", "commits") + " atrás de " + base) : L("Up to date with " + base, "Al día con " + base);
    var nf = (into.conflicts || []).length;
    tile(L("Conflicts with ", "Conflictos con ") + base, cf.state === "met" ? L("None", "Ninguno") : cf.state === "unmet" ? (nf ? plural(nf, L("file", "archivo"), L("files", "archivos")) : L("Yes", "Sí")) : L("No data", "Sin dato"), late || (cf.why ? esc(say(cf.why)) : ""), cf.state === "met" ? "ch-tok" : cf.state === "unmet" ? "warn" : "");
    if (A) {
      var ch = A.coverage.changed, pct = ch && ch.total ? Math.floor(ch.covered * 100 / ch.total) : null, run = A.run, ran = run.passed + run.failed;
      tile(L("Coverage of what changed", "Cobertura de lo que cambió"), pct === null ? (ch ? "—" : L("No data", "Sin dato")) : num(pct) + " %", pct === null ? (ch ? L("It adds no lines to cover", "No agrega líneas para cubrir") : A.run.status === "never" ? L("The tests were not run yet", "Falta correr los tests") : esc(say(A.coverage.why || ""))) : (ran ? L(num(run.passed) + " of " + num(ran) + " tests pass", num(run.passed) + " de " + num(ran) + " tests pasan") : L("The minimum is " + num(A.coverage.minimum) + " %", "El mínimo es " + num(A.coverage.minimum) + " %")), pct === null ? "" : pct >= A.coverage.minimum ? "ch-tok" : "warn", pct === null ? "" : segs([[ch.covered, "var(--good)"], [ch.total - ch.covered, "var(--attention)"]]), link(pct === null ? "tests" : "code"), pct === null ? L("See the tests", "Ver las pruebas") : L("See the code", "Ver el código"));
    }
    return '<div class="ch-tiles">' + out + "</div>";
  }
  // How much of the change is the product, its tests and the rest: the size alone does not say what there is to read.
  function madeCard(d) {
    var K = { product: [L("Product", "Producto"), "var(--primary)"], test: [L("Tests", "Tests"), "var(--good)"], other: [L("Configuration and others", "Configuración y otros"), "var(--soft)"] }, n = { product: [0, 0], test: [0, 0], other: [0, 0] };
    d.files.forEach(function (f) { var k = f.kind || (f.test ? "test" : "product"); n[k][0] += f.additions + f.deletions; n[k][1]++; });
    var total = n.product[0] + n.test[0] + n.other[0], ks = Object.keys(K);
    if (!d.files.length) return "";
    return '<section class="ch-card ch-stack"><div class="ch-row ch-sp"><h2>' + L("What it is made of", "De qué está hecho") + '</h2><span class="ch-s ch-soft">' + pl(total, "line touched", "lines touched", "línea tocada", "líneas tocadas") + "</span></div>" +
      (total ? '<div class="ch-made">' + segs(ks.map(function (k) { return [n[k][0], K[k][1]]; })) + "</div>" : "") + '<div class="ch-row ch-s">' + ks.filter(function (k) { return n[k][1]; }).map(function (k) { return '<span class="ch-key"><i style="background:' + K[k][1] + '"></i>' + K[k][0] + ": <b>" + num(n[k][0]) + '</b> <span class="ch-soft">' + L("in " + plural(n[k][1], "file", "files"), "en " + plural(n[k][1], "archivo", "archivos")) + "</span></span>"; }).join("") + "</div></section>";
  }
  function casesCard(A) {
    var of = function (c) { var f = 0, m = 0; c.rules.forEach(function (r) { if (failedOf(r)) f++; else if (r.missing) m++; }); return { bad: f, miss: m, ok: c.rules.length - f - m, n: c.rules.length }; };
    var max = 1, sum = function (cs) { return cs.map(of).reduce(function (a, b) { return { bad: a.bad + b.bad, miss: a.miss + b.miss, ok: a.ok + b.ok, n: a.n + b.n }; }, { bad: 0, miss: 0, ok: 0, n: 0 }); };
    var order = function (cs) { return cs.slice().sort(function (a, b) { var x = of(a), y = of(b); return y.bad - x.bad || y.miss - x.miss || y.n - x.n; }); };
    A.cases.forEach(function (c) { max = Math.max(max, c.rules.length); });
    var bar = function (t) { return '<div style="width:' + Math.max(4, Math.round(Math.min(1, t.n / max) * 100)) + '%">' + segs([[t.ok, "var(--good)"], [t.miss, "var(--attention)"], [t.bad, "var(--bad)"]]) + "</div>"; };
    var said = function (t) { return t.bad ? '<span class="ch-tbad">' + pl(t.bad, "rule fails", "rules fail", "regla falla", "reglas fallan") + "</span>" : t.miss ? '<span class="ch-tatt">' + L(num(t.miss) + " of " + num(t.n) + " with no test", num(t.miss) + " de " + num(t.n) + " sin test") + "</span>" : '<span class="ch-tok">' + L("All " + num(t.n) + " with a test", t.n === 1 ? "Con test" : "Las " + num(t.n) + " con test") + "</span>"; };
    var row = function (c) { var t = of(c); var q = { "case": c.id }; return '<div class="ch-crow"><span><a class="ch-cname" href="' + link("tests", q) + '">' + esc(caseTitle(c)) + "</a>" + (c.name ? '<br><a class="ch-s" href="#/f/' + enc(c.feature.id) + '">' + esc(c.feature.name) + "</a>" : "") + "</span><div>" + bar(t) + '<span class="ch-s">' + said(t) + '</span></div><span class="ch-row" style="gap:8px"><a class="ch-b" href="' + link("tests", q) + '">' + L("Rules", "Reglas") + '</a><a class="ch-b" href="' + link("code", q) + '">' + L("Code", "Código") + '</a><a class="ch-b" href="' + link("map", q) + '">' + L("Trace", "Recorrido") + "</a></span></div>"; };
    var direct = order(A.cases.filter(function (c) { return c.how === "changed"; })), used = order(A.cases.filter(function (c) { return c.how !== "changed"; })), SHOW = 8;
    var group = function (k, title, cs, open) { var t = sum(cs); return '<details class="tf ch-cmore" data-d="' + k + '"' + isOpen(k, open) + "><summary>" + title + ' <span class="ch-s">· ' + said(t) + "</span></summary>" + cs.map(row).join("") + "</details>"; };
    var first = direct.filter(function (_, i) { return i < SHOW; }), more = direct.filter(function (_, i) { return i >= SHOW; });
    return '<section class="ch-card ch-stack"><div class="ch-row ch-sp"><div><h2>' + L("What changes in the product", "Qué cambia en el producto") + '</h2><p class="ch-s ch-mid">' + L("The use cases this change touches, first the ones with more rules with no test.", "Los casos de uso que toca este cambio, primero los que tienen más reglas sin test.") + '</p></div><span class="ch-row ch-s ch-soft"><span class="ch-key"><i style="background:var(--good)"></i>' + L("Rules with a test", "Reglas con test") + '</span><span class="ch-key"><i style="background:var(--attention)"></i>' + L("With no test", "Sin test") + "</span></span></div>" +
      (direct.length ? "<div>" + first.map(row).join("") + "</div>" : '<p class="ch-mid">' + L("It changes no use case directly.", "No cambia ningún caso de uso en forma directa.") + "</p>") +
      (more.length ? group("sum-more", L(num(more.length) + " more that it changes", "Otros " + num(more.length) + " que cambia"), more, false) : "") +
      (used.length ? group("sum-used", pl(used.length, "use case only uses the code that changes", "use cases only use the code that changes", "caso de uso solo usa el código que cambia", "casos de uso solo usan el código que cambia"), used, !direct.length) : "") +
      (A.withoutCase.length ? '<p class="ch-s ch-soft">' + pl(A.withoutCase.length, "file that changes is in no use case.", "files that change are in no use case.", "archivo que cambia no está en ningún caso de uso.", "archivos que cambian no están en ningún caso de uso.") + ' <a href="' + link("tests") + '">' + L("See which", "Ver cuáles") + "</a></p>" : "") + "</section>";
  }
  function reachCard(A) {
    var r = A.reach, mono = function (x) { return '<span class="ch-m">' + esc(x.name) + "</span>"; };
    var box = function (k, n, one, many, xs) { return "<div><b>" + num(n) + '</b><span class="ch-s ch-mid">' + (n === 1 ? one : many) + "</span>" + (n ? namesBox("sum-" + k, L("See which", "Ver cuáles"), xs) : "") + "</div>"; };
    return '<section class="ch-card ch-stack"><div class="ch-row ch-sp"><h2>' + L("How far it reaches", "Hasta dónde llega") + '</h2><a class="ch-b" href="' + link("map") + '">' + L("See the trace", "Ver el recorrido") + '</a></div><div class="ch-tiles">' +
      box("feat", r.features.length, L("feature", "funcionalidad"), L("features", "funcionalidades"), r.features.map(function (x) { return esc(x.name); })) +
      box("scr", r.screens.length, L("screen", "pantalla"), L("screens", "pantallas"), r.screens.map(function (x) { return esc(x.name); })) +
      box("end", r.endpoints.length, "endpoint", "endpoints", r.endpoints.map(mono)) +
      box("tab", r.tables.length, L("table", "tabla"), L("tables", "tablas"), r.tables.map(function (x) { return mono(x) + (x.writes ? " (" + L("writes", "escribe") + ")" : ""); })) + "</div>" +
      (r.otherRepos.length ? '<p class="ch-mid">' + L("Other repositories use it: ", "Lo usan otros repositorios: ") + esc(r.otherRepos.join(", ")) + ".</p>" : "") +
      r.reasons.filter(function (t) { return /no known caller/.test(t); }).map(function (t) { return '<p class="ch-s ch-soft">' + esc(say(t)) + "</p>"; }).join("") + "</section>";
  }
  function reviewsCard(c) {
    var RV = { approved: [L("Approved", "Aprobó"), "ch-ok"], changes_requested: [L("Asked for changes", "Pidió cambios"), "ch-bad"], commented: [L("Commented", "Comentó"), ""], pending: [L("Pending", "Pendiente"), ""] };
    return '<section class="ch-card ch-stack"><h2>' + L("Reviews", "Revisiones") + "</h2>" + (c.reviewers.length ? c.reviewers.map(function (r) { var x = RV[r.state] || [r.state, ""]; return '<div class="ch-row ch-sp"><span>' + esc(r.name) + "</span>" + chip(x[1], esc(x[0])) + "</div>"; }).join("") : '<p class="ch-s ch-soft">' + L("Nobody was asked to review it yet.", "Todavía no le pidieron la revisión a nadie.") + "</p>") + "</section>";
  }
  function relatedCard(d) {
    return !d.related.length ? "" : '<section class="ch-card ch-stack"><h2>' + L("Related change", "Cambio relacionado") + "</h2>" + d.related.map(function (r) {
      return '<p><a href="' + link("summary", null, r.id) + '" style="color:var(--text)"><b style="font-weight:600">' + esc(r.title) + "</b></a>" + (r.number != null ? ' <span class="ch-soft">#' + esc(r.number) + "</span>" : "") + '</p><p class="ch-s ch-mid">' + esc(r.repoName) + (r.provider ? L(", on ", ", en ") + PROV[r.provider] : "") + ". " + L("It uses the same branch name.", "Usa el mismo nombre de rama.") + "</p>";
    }).join("") + "</section>";
  }
  /** With the brain in another repo, the branch its rules come from: found by itself, or the one a person picks here. */
  function rulesFromCard(A) {
    var HOW = { chosen: L("you chose it", "la elegiste vos"), work: L("a work file names it", "la nombra un archivo de trabajo"), name: L("it has the same name", "tiene el mismo nombre"), code: L("its rules name files of this change", "sus reglas nombran archivos de este cambio") };
    return (A.rulesFrom || []).map(function (x) {
      return '<section class="ch-card ch-stack" style="gap:8px"><h2>' + L("Rules from the branch", "Reglas desde la rama") + (A.rulesFrom.length > 1 ? " · " + esc(x.brain) : "") + '</h2><p><select data-rules="' + esc(x.brain) + '" aria-label="' + L("Branch of the brain's repository", "Rama del repositorio del cerebro") + '"><option value="">' + L("Find it by itself", "Buscarla solo") + "</option>" +
        x.branches.map(function (b) { return '<option value="' + esc(b) + '"' + (b === x.branch ? " selected" : "") + ">" + esc(b) + "</option>"; }).join("") + '</select> <span class="ch-soft">' + (x.branch ? HOW[x.by] : L("none found: choose one", "no se encontró ninguna: elegí una")) + "</span></p></section>";
    }).join("");
  }
  function summaryHtml() {
    var d = detailOf();
    if (!d) return "";
    var A = anaOf(), c = d.change, pr = c.kind === "pr", ana = ANA[c.id], top = ana && ana.status === "failed" ? failedCard(ana) : !A ? stageCard() : "";
    return top + verdictCard(d) + tilesHtml(d) + (A ? meaningHtml(A) : "") + (A && A.cases.length ? casesCard(A) : "") +
      (A ? '<div class="ch-two ch-pair">' + reachCard(A) + '<div class="ch-col" style="gap:14px">' + madeCard(d) + rulesFromCard(A) + "</div></div>" : madeCard(d)) +
      (pr ? '<div class="ch-two">' + conditionsCard(d) + '<div style="flex:2 1 360px;display:flex;flex-direction:column;gap:20px">' + reviewsCard(c) + relatedCard(d) + "</div></div>" : relatedCard(d)) +
      (c.description ? '<section class="ch-card ch-stack" style="gap:8px"><h2>' + L("Description", "Descripción") + '</h2><div class="md">' + window.viewerMarkdown(c.description, true) + "</div></section>" : "") +
      (A && A.notices.length ? '<section class="ch-card">' + namesBox("sum-not", "<b>" + L("What could not be measured", "Lo que no se pudo medir") + "</b> <span class=\"ch-soft\">" + num(A.notices.length) + "</span>", A.notices.map(function (t) { return esc(say(t)); })) + "</section>" : "");
  }

  // ---------- Code ----------
  var KW = {};
  ("abstract as async await break case catch class const continue debugger def default defer del delete do elif else enum except export extends extern false final finally fn for foreach from func function go if implements import in instanceof interface is lambda let match module namespace new nil null of or override package pass private protected pub public raise readonly ref return select self static struct super switch this throw throws trait true try type typeof undefined unless until use using var virtual void volatile when where while with yield and echo elseif endif begin rescue then None True False")
    .split(" ").forEach(function (k) { KW[k] = true; });
  var TAIL = '|("(?:[^"\\\\]|\\\\.)*"?|\'(?:[^\'\\\\]|\\\\.)*\'?|\\x60(?:[^\\x60\\\\]|\\\\.)*\\x60?)|(\\b\\d[\\d_]*(?:\\.\\d+)?\\b)|([A-Za-z_$][\\w$]*)';
  var RES = {};
  function reOf(ext) {
    var hash = /^(py|rb|sh|bash|zsh|yml|yaml|php|pl|r|toml|ini|conf)$/.test(ext), slash = !/^(py|rb|sh|bash|zsh|yml|yaml|toml|ini|conf|r|pl)$/.test(ext), k = (slash ? "s" : "") + (hash ? "h" : "");
    if (!RES[k]) {
      var com = [];
      if (slash) com.push("\\/\\/.*$", "\\/\\*.*?\\*\\/", "\\/\\*.*$");
      if (hash) com.push("#.*$");
      RES[k] = new RegExp("(" + (com.length ? com.join("|") : "(?!)") + ")" + TAIL, "g");
    }
    return RES[k];
  }
  // A small tokenizer, line by line: comments, strings, numbers and the keywords common to TS/JS/PHP/Python/Go/Java/C#/Ruby. The text is escaped piece by piece.
  function tok(text, ext) {
    if (text.length > 2000) return esc(text);
    if (/^(ts|tsx|js|jsx|mjs|cjs|java|cs|php|go|kt|swift|c|h|cpp|scala|rs)$/.test(ext) && /^\s*\*/.test(text)) return '<span class="ch-c">' + esc(text) + "</span>";
    var re = reOf(ext), out = "", last = 0, m;
    re.lastIndex = 0;
    while ((m = re.exec(text))) {
      if (m.index > last) out += esc(text.slice(last, m.index));
      var cls = m[1] ? "ch-c" : m[2] !== undefined ? "ch-s2" : m[3] !== undefined ? "ch-n" : m[4] !== undefined && KW[m[4]] ? "ch-k" : "";
      out += cls ? '<span class="' + cls + '">' + esc(m[0]) + "</span>" : esc(m[0]);
      last = re.lastIndex;
      if (m[0] === "") re.lastIndex++;
    }
    return out + esc(text.slice(last));
  }
  var extOf = function (p) { var i = p.lastIndexOf("."); return i < 0 ? "" : p.slice(i + 1).toLowerCase(); };

  function seenKey() { var d = detailOf(); return CUR.id + "@" + (d ? d.change.head : ""); }
  var isSeen = function (path) { var m = SEEN[seenKey()]; return !!(m && m[path]); };
  function setSeen(path, on) {
    var k = seenKey(), cur = SEEN[k] || {};
    delete SEEN[k];
    if (on) cur[path] = 1; else delete cur[path];
    SEEN[k] = cur;
    var keys = Object.keys(SEEN);
    while (keys.length > 60) delete SEEN[keys.shift()];
    put(KEY_SEEN, JSON.stringify(SEEN));
  }
  var covOf = function (A, path) { return A && A.coverage.files ? A.coverage.files[path] || null : null; };
  function shownFiles() {
    var d = detailOf(), A = anaOf(), cs = null, out = [];
    if (UI.caseSel && A) A.cases.forEach(function (c) { if (c.id === UI.caseSel) cs = c; });
    d.files.forEach(function (f, i) {
      if (cs && cs.files.indexOf(f.path) < 0) return;
      if (UI.onlyTests && !f.test) return;
      if (UI.unc) { var cv = covOf(A, f.path); if (!cv || cv.covered >= cv.total) return; }
      out.push(i);
    });
    return out;
  }
  // Which files are tests is known from the diff: it does not wait for the analysis.
  function onlyTestsButton() {
    var n = detailOf().files.filter(function (f) { return f.test; }).length;
    return '<button type="button" class="ch-b' + (UI.onlyTests ? " on" : "") + '" data-a="only-tests" aria-pressed="' + !!UI.onlyTests + '">' + L("Only test files", "Solo archivos de test") + " " + num(n) + "</button>";
  }
  function ctrlHtml() {
    var A = anaOf(), btns = "";
    if (A) {
      btns = '<button type="button" class="ch-b' + (UI.unc ? " on" : "") + '" data-a="unc" aria-pressed="' + !!UI.unc + '">' + L("Only with uncovered lines", "Solo con líneas sin cubrir") + "</button>" + onlyTestsButton();
    } else btns = '<span class="ch-s ch-soft" role="status">' + esc(stageText(ANA[CUR.id])) + " " + L("The use case filters and the coverage appear when the analysis is done.", "Los filtros por caso y la cobertura aparecen cuando termine el análisis.") + "</span>" + onlyTestsButton();
    return '<div class="ch-row ch-sp" style="align-items:flex-start"><div class="ch-row" style="gap:6px;flex:1 1 420px;min-width:0">' + btns + '</div><div class="ch-row" style="gap:6px"><button type="button" class="ch-b' + (SPLIT ? "" : " on") + '" data-a="split" data-k="0" aria-pressed="' + !SPLIT + '">' + L("Unified", "Unificado") + '</button><button type="button" class="ch-b' + (SPLIT ? " on" : "") + '" data-a="split" data-k="1" aria-pressed="' + SPLIT + '">' + L("Side by side", "Lado a lado") + "</button></div></div>";
  }
  function legendHtml() {
    var A = anaOf(), t = "";
    if (A) t = A.coverage.changed ? '<span>' + L(num(A.coverage.changed.covered) + " of " + num(A.coverage.changed.total) + " lines covered", num(A.coverage.changed.covered) + " de " + num(A.coverage.changed.total) + " líneas cubiertas") + "</span>" : "<span>" + L("No coverage report: ", "Sin informe de cobertura: ") + esc(say(A.coverage.why || "")) + "</span>";
    return '<div class="ch-row ch-s ch-mid"><span class="ch-leg"><i></i>' + L("Covered by a test", "Cubierta por un test") + '</span><span class="ch-leg"><i class="u"></i>' + L("Not covered", "Sin cubrir") + "</span>" + t + "</div>";
  }
  function treeHtml() {
    var d = detailOf(), A = anaOf(), seen = d.files.filter(function (f) { return isSeen(f.path); }).length;
    return '<div class="ch-row ch-sp" style="padding-bottom:8px"><h3>' + L("Files", "Archivos") + '</h3><span class="ch-s ch-soft">' + L(num(seen) + " of " + num(d.files.length) + " seen", num(seen) + " de " + num(d.files.length) + " vistos") + "</span></div>" +
      shownFiles().map(function (i) {
        var f = d.files[i], k = f.path.lastIndexOf("/"), cv = covOf(A, f.path), s = isSeen(f.path);
        return '<button type="button" class="ch-tf" data-a="goto" data-k="' + i + '"><span class="ch-m" style="color:var(--text)">' + (s ? '<span aria-label="' + esc(L("seen", "visto")) + '">✓ </span>' : "") + esc(f.path.slice(k + 1)) + '</span><div class="ch-row ch-s" style="gap:4px 8px"><span class="ch-soft">' + esc(k < 0 ? "" : f.path.slice(0, k)) + '</span><span style="color:var(--good)">+' + num(f.additions) + '</span><span style="color:var(--bad)">−' + num(f.deletions) + '</span><span class="ch-soft">' + esc(cv ? L(num(cv.covered) + " of " + num(cv.total) + " covered", num(cv.covered) + " de " + num(cv.total) + " cubiertas") : f.test ? "Test" : "") + "</span></div></button>";
      }).join("");
  }

  // The rows of a diff. Coverage is by the number of the new line.
  // at: the line to mark. pick: { k, from, to } in a block whose lines can be selected.
  function rowsUnified(lines, cov, ext, at, pick) {
    return lines.map(function (l) {
      if (l.k === "@") return '<div class="ch-ln hunk"><span class="cv"></span><span class="hk">⋯ ' + esc(l.text) + "</span></div>";
      var c = l.k !== "-" && l.n != null && cov ? cov[l.n] : null;
      return '<div class="ch-ln ' + (l.k === "+" ? "add" : l.k === "-" ? "del" : "") + (at && l.n === at ? " at" : "") + (pick && l.n && l.n >= pick.from && l.n <= pick.to ? " pk" : "") + '"' + (pick && l.n ? ' data-n="' + l.n + '"' : "") + '><span class="cv ' + (c === "covered" ? "c" : c === "uncovered" ? "u" : "") + '"></span><span class="no">' + (l.o == null ? "" : l.o) + '</span>' + (pick && l.n ? '<button type="button" class="no" data-a="pick" data-k="' + esc(pick.k) + '" data-n="' + l.n + '" aria-label="' + esc(L("Select from line ", "Seleccionar desde la línea ") + l.n) + '" title="' + esc(L("Select this line; another one extends the selection", "Seleccionar esta línea; otra extiende la selección")) + '">' + l.n + "</button>" : '<span class="no">' + (l.n == null ? "" : l.n) + "</span>") + '<span class="sg">' + (l.k === "+" ? "+" : l.k === "-" ? "−" : "") + '</span><span class="tx">' + tok(l.text, ext) + "</span></div>";
    }).join("");
  }
  function rowsSplit(lines, cov, ext) {
    var left = [], right = [], dels = [], adds = [];
    var flush = function () { for (var i = 0; i < Math.max(dels.length, adds.length); i++) { left.push(dels[i] || null); right.push(adds[i] || null); } dels = []; adds = []; };
    lines.forEach(function (l) {
      if (l.k === "-") dels.push(l); else if (l.k === "+") adds.push(l);
      else { flush(); left.push(l); right.push(l); }
    });
    flush();
    var hunk = function (l) { return '<div class="ch-ln hunk"><span class="hk">⋯ ' + esc(l.text) + "</span></div>"; };
    var empty = '<div class="ch-ln empty"><span class="no"></span><span class="tx"> </span></div>';
    var L1 = left.map(function (l) { return !l ? empty : l.k === "@" ? hunk(l) : '<div class="ch-ln ' + (l.k === "-" ? "del" : "") + '"><span class="no">' + (l.o == null ? "" : l.o) + '</span><span class="tx">' + tok(l.text, ext) + "</span></div>"; }).join("");
    var R1 = right.map(function (l) {
      if (!l) return empty;
      if (l.k === "@") return hunk(l);
      var c = l.n != null && cov ? cov[l.n] : null;
      return '<div class="ch-ln ' + (l.k === "+" ? "add" : "") + '"><span class="cv ' + (c === "covered" ? "c" : c === "uncovered" ? "u" : "") + '"></span><span class="no">' + (l.n == null ? "" : l.n) + '</span><span class="tx">' + tok(l.text, ext) + "</span></div>";
    }).join("");
    return '<div class="ch-split"><div role="region" tabindex="0" aria-label="' + esc(L("Before", "Antes")) + '"><div class="ch-in">' + L1 + '</div></div><div role="region" tabindex="0" aria-label="' + esc(L("After", "Después")) + '"><div class="ch-in">' + R1 + "</div></div></div>";
  }
  var dkey = function (path, full) { return CUR.id + "|" + path + (full ? "|full" : ""); };

  function fileInner(i) {
    var d = detailOf(), f = d.files[i], A = anaOf(), cv = covOf(A, f.path), seen = isSeen(f.path), forced = !!UI.opened[f.path], ext = extOf(f.path);
    var min = A ? A.coverage.minimum : 80, chips = "";
    if (f.status === "added") chips += chip("", L("New", "Nuevo"));
    if (f.status === "deleted") chips += chip("", L("Deleted", "Eliminado"));
    if (f.status === "renamed") chips += chip("", L("Renamed from ", "Renombrado desde ") + esc(f.from || ""));
    if (f.binary) chips += chip("", L("Binary", "Binario"));
    var cases = A ? A.cases.filter(function (c) { return c.files.indexOf(f.path) >= 0; }) : [];
    var caseLinks = (cases.length > 4 ? cases.slice(0, 3) : cases).map(function (c) { return '<a class="ch-s" href="' + link("tests", { "case": c.id }) + '">' + esc(caseTitle(c)) + "</a>"; }).join(" ");
    // The rest of a shared file's cases are named in the title and are in the Tests tab.
    if (cases.length > 4) caseLinks += ' <a class="ch-s" href="' + link("tests") + '" title="' + esc(cases.slice(3).map(caseTitle).join("\n")) + '">' + L("and " + num(cases.length - 3) + " more use cases", "y " + num(cases.length - 3) + " casos de uso más") + "</a>";
    var covChip = cv ? chip(cv.total && cv.covered * 100 >= min * cv.total ? "ch-ok" : "ch-att", esc(L(num(cv.covered) + " of " + num(cv.total) + " covered", num(cv.covered) + " de " + num(cv.total) + " cubiertas"))) : f.test ? chip("", "Test") : "";
    var full = !!UI.full[f.path], ds = DIFFS[dkey(f.path, full)], base = DIFFS[dkey(f.path, false)];
    var shown = ds && ds.d ? ds : base && base.d ? base : null;
    var fullBtn = !f.binary && !seen ? '<button type="button" class="ch-b" data-a="full" data-k="' + i + '" aria-pressed="' + full + '">' + (full ? L("See only what changed", "Ver solo lo que cambió") : L("See the whole file", "Ver archivo entero")) + "</button>" : "";
    var head = '<div class="ch-fh"><div class="ch-row"><span class="ch-m" style="color:var(--text);font-weight:600">' + esc(f.path) + "</span>" + chips + caseLinks + '</div><div class="ch-row">' + covChip + fullBtn + '<button type="button" class="ch-b' + (seen ? " on" : "") + '" data-a="seen" data-k="' + i + '" aria-pressed="' + seen + '">' + (seen ? L("Seen", "Visto") : L("Mark as seen", "Marcar visto")) + "</button></div></div>";
    var note = function (t, btn) { return '<p class="ch-s ch-soft" style="padding:0 14px 12px">' + t + (btn ? ' <button type="button" class="ch-b" data-a="open-file" data-k="' + i + '">' + L("Open", "Abrir") + "</button>" : "") + "</p>"; };
    if (f.binary) return head + note(L("A binary file: there are no lines to show.", "Es un archivo binario: no hay líneas para mostrar."));
    if (seen && !forced) return head + note(L("Folded because you already saw it.", "Plegado porque ya lo viste."), true);
    if (ds && ds.error && !shown) return head + note(L("The diff could not be read: ", "No se pudo leer el diff: ") + esc(ds.error) + ' <button type="button" class="ch-b" data-a="retry-diff" data-k="' + i + '">' + L("Try again", "Reintentar") + "</button>");
    if (!shown) return head + note(L("Loading the diff…", "Cargando el diff…"));
    var lines = shown.d.lines;
    if (!lines.length) return head + note(shown.d.reason ? esc(shown.d.reason) : L("There are no lines to show.", "No hay líneas para mostrar."));
    if (lines.length > BIG && !forced) return head + note(L("This diff has " + num(lines.length) + " lines. It is folded so the page stays light; nothing is cut.", "Este diff tiene " + num(lines.length) + " líneas. Está plegado para que la página siga liviana; no se recorta nada."), true);
    var cov = A && A.coverage.lines ? A.coverage.lines[f.path] : null;
    return head + (full && !(ds && ds.d) ? note(L("Loading the whole file…", "Cargando el archivo entero…")) : "") + (SPLIT ? rowsSplit(lines, cov, ext) : '<div class="ch-code" role="region" tabindex="0" aria-label="' + esc(f.path) + '"><div class="ch-in">' + rowsUnified(lines, cov, ext) + "</div></div>") + (shown.d.reason ? note(esc(shown.d.reason)) : "");
  }
  function paintFile(i) { var e = elem("ch-f-" + i); if (e) e.innerHTML = fileInner(i); }
  function filesHtml() {
    var idx = shownFiles();
    if (!idx.length) return '<p class="ch-card ch-mid">' + L("No file matches the filters.", "Ningún archivo coincide con los filtros.") + "</p>";
    return idx.map(function (i) { return '<article class="ch-file" id="ch-f-' + i + '">' + fileInner(i) + "</article>"; }).join("");
  }
  function wantDiff(i) {
    var d = detailOf(); if (!d) return;
    var f = d.files[i], full = !!UI.full[f.path];
    if (!f || f.binary || (isSeen(f.path) && !UI.opened[f.path])) return;
    var k = dkey(f.path, full);
    if (DIFFS[k] && (DIFFS[k].d || DIFFS[k].loading)) return;
    DIFFS[k] = { loading: true };
    QUEUE.push({ id: CUR.id, i: i, path: f.path, full: full, k: k });
    pump();
  }
  function pump() {
    while (INFLIGHT < WORKERS && QUEUE.length) {
      var job = QUEUE.shift();
      INFLIGHT++;
      (function (job) {
        call("/api/changes/diff?id=" + enc(job.id) + "&path=" + enc(job.path) + (job.full ? "&full=1" : "")).then(function (r) { DIFFS[job.k] = { d: r }; done(job); }, function (e) { DIFFS[job.k] = { error: e.message }; done(job); });
      })(job);
    }
  }
  function done(job) { INFLIGHT--; if (CUR && CUR.id === job.id && MODE === "detail" && CUR.tab === "code") paintFile(job.i); pump(); }
  // Each file asks for its diff when its block gets near the screen; without IntersectionObserver, all of them, four at a time.
  function watchFiles() {
    if (IO && IO.disconnect) IO.disconnect();
    IO = null;
    var idx = shownFiles();
    if (typeof IntersectionObserver !== "undefined") {
      IO = new IntersectionObserver(function (es) {
        es.forEach(function (en) { if (en.isIntersecting) { var n = Number(String(en.target.id).replace("ch-f-", "")); IO.unobserve(en.target); wantDiff(n); } });
      }, { rootMargin: "800px 0px" });
      idx.forEach(function (i) { var e = elem("ch-f-" + i); if (e) IO.observe(e); });
    } else idx.forEach(wantDiff);
  }
  function codeShell() {
    return '<div id="ch-ctrl"></div><div class="ch-two"><aside class="ch-card ch-treecard" id="ch-tree" aria-label="' + esc(L("Files of the change", "Archivos del cambio")) + '"></aside><div class="ch-codecol"><div id="ch-legend"></div><div class="ch-col" style="gap:16px" id="ch-files"></div></div></div>';
  }
  function paintCode() {
    setPart("ch-ctrl", ctrlHtml()); setPart("ch-tree", treeHtml()); setPart("ch-legend", legendHtml()); setPart("ch-files", filesHtml());
    watchFiles();
  }

  // ---------- Tests ----------
  var featureHas = function (fid, rid) { var cards = D.features || []; for (var i = 0; i < cards.length; i++) if (cards[i].id === fid) { var sp = cards[i].specs || []; for (var j = 0; j < sp.length; j++) if (sp[j].id === rid) return true; } return false; };
  // A rule as it is written: in the feature of its case or, if the case was joined with another brain's, in that one.
  var ruleOf = function (c, r) { var s = r.source || { feature: c.feature.id, id: r.id }; return { k: s.feature + "|" + s.id, f: s.feature, id: s.id, r: r, c: c }; };
  // The case of the link ("See the tests of the case"): the tab shows only its tests. One that is gone shows them all.
  var caseInView = function (A) { return A.cases.filter(function (c) { return c.id === UI.caseSel; })[0] || null; };
  var casesInView = function (A) { var c = caseInView(A); return c ? [c] : A.cases; };
  function ruleList(A) {
    var seen = {}, out = [];
    casesInView(A).forEach(function (c) { c.rules.forEach(function (r) { var x = ruleOf(c, r); if (!seen[x.k]) { seen[x.k] = true; out.push(x); } }); });
    return out;
  }
  var written = function (r) { return !!(r.missing && r.elsewhere && r.elsewhere.length); };
  var askable = function (x) { return x.r.missing && !x.r.manual && !written(x.r) && PD && featureHas(x.f, x.id); };
  // The agent writes the tests in the branch active in the person's folder: with another one active, this change would go on without them.
  var otherBranch = function () { var e = detailOf() && detailOf().editable; return e && e.why === "other_branch" && e.branch ? e : null; };
  function askHtml(A) {
    if (!PD) return "";
    var xs = ruleList(A).filter(askable);
    if (!xs.length) return "";
    var all = xs.every(function (x) { return PD.this("test", x.k); });
    return '<button type="button" class="ch-b pri" data-a="ask-all" aria-pressed="' + all + '"' + (otherBranch() && !all ? ' disabled aria-describedby="ch-where"' : "") + ">" + (all ? pl(xs.length, "test in the request", "tests in the request", "test en el pedido", "tests en el pedido") : (xs.length === 1 ? L("Ask the agent for the test", "Pedir el test al agente") : L("Ask the agent for the " + num(xs.length) + " tests", "Pedir los " + num(xs.length) + " tests al agente"))) + "</button>";
  }
  var RESULT = { passed: ["Passed", "Pasó"], failed: ["Failed", "Falló"], skipped: ["Skipped", "Saltado"], not_run: ["Not run", "Sin correr"] };
  // The rules are written as in Specifications: what it says, who fulfills it and who verifies it, with its same classes.
  var TYPE = function (t) { return { business: [L("Business", "Negocio"), L("Business rule: holds even if the screen changes", "Regla del negocio: vale aunque cambie la pantalla")], product: [L("Product", "Producto"), L("How the product behaves for whoever uses it", "Cómo se comporta el producto para quien lo usa")] }[t] || [t, ""]; };
  var lastOf = function (path) { return path.slice(path.lastIndexOf("/") + 1); };
  var brainOfId = function (id) { var i = id.indexOf("/"); return i > 0 ? id.slice(0, i) : ""; };
  var failedOf = function (r) { return r.tests.filter(function (t) { return t.result === "failed"; }).length; };
  // A test with a result: until one has it, "not run" is said once, next to the button that runs them.
  var someRan = function (A) { return A.cases.concat(A.sustained || []).some(function (c) { return c.rules.some(function (r) { return r.tests.some(function (t) { return t.result !== "not_run"; }); }); }); };
  // What lacks the most, first: a test that fails, no test, the rest; and the business rules before the others.
  var byNeed = function (rules) {
    var w = function (r) { return (failedOf(r) ? 0 : r.missing ? 2 : 4) + (r.type === "business" ? 0 : 1); };
    return rules.map(function (r, i) { return [r, i]; }).sort(function (a, b) { return w(a[0]) - w(b[0]) || a[1] - b[1]; }).map(function (x) { return x[0]; });
  };
  // What the person opened or closed stays so when the results of a run repaint the list.
  var isOpen = function (k, byDefault) { return (UI.det[k] === undefined ? byDefault : UI.det[k]) ? " open" : ""; };
  // ---------- The code of a rule or a test, in its place ----------
  // The name opens the block under it: only its lines, with what the change adds and deletes. "See around it" brings the
  // whole file to the same box. Several can be open, and a repaint leaves them as they were.
  var BK = {}, CODES = {}, BIDS = {}, NBID = 0;
  var bidOf = function (k) { return (BIDS[k] = BIDS[k] || "ch-bk-" + (++NBID)); };
  var ckey = function (o) { return CUR.id + "|" + o.path + "|" + (o.own || o.line || ""); };
  function blockButton(o) {
    BK[o.k] = o;
    return '<button type="button" class="ch-bb' + (o.name ? " name" : "") + '" data-a="block" data-k="' + esc(o.k) + '" data-f="' + esc(o.k) + '" aria-expanded="' + !!UI.blk[o.k] + '" aria-controls="' + bidOf(o.k) + '" title="' + esc(o.path + (o.line ? " L" + o.line : "")) + '">' + o.label + "</button>";
  }
  var blockBox = function (o) { return '<div id="' + bidOf(o.k) + '">' + blockHtml(o.k) + "</div>"; };
  function blockHtml(k) {
    var o = BK[k], c = o && UI.blk[k] ? CODES[ckey(o)] : null;
    if (!o || !UI.blk[k]) return "";
    if (!c || c.loading) return '<p class="ch-s ch-soft" role="status">' + L("Loading the code…", "Cargando el código…") + "</p>";
    if (c.error) return '<p class="ch-s ch-soft">' + L("The code could not be read: ", "No se pudo leer el código: ") + esc(c.error) + ' <button type="button" class="ch-b" data-a="block-retry" data-k="' + esc(k) + '">' + L("Try again", "Reintentar") + "</button></p>";
    var d = c.d, from = o.from && o.to ? o.from : d.block ? d.block.from : null, to = o.from && o.to ? o.to : d.block ? d.block.to : null, all = from === null || !!UI.ctx[k];
    if (!d.lines.length) return '<p class="ch-s ch-soft">' + L("There is no code to show: ", "No hay código para mostrar: ") + esc(d.reason || "") + "</p>";
    var rows = all ? d.lines : linesIn(d.lines, from, to), A = anaOf();
    // A line the page cites and the file no longer has: the whole file, and it is said.
    var lost = o.line && from === null ? '<p class="ch-s ch-soft">' + L("Its block was not found in this version of the file: here it is whole.", "No se encontró su bloque en esta versión del archivo: acá está entero.") + "</p>" : "";
    return '<div class="ch-bx' + (d.changed ? "" : " same") + '"><div class="ch-row ch-sp ch-bxh"><span class="ch-m ch-mid">' + esc(d.path) + (all || from === null ? "" : from === to ? L(" · line ", " · línea ") + from : L(" · lines " + from + " to " + to, " · líneas " + from + " a " + to)) + '</span><span class="ch-row ch-s">' +
      (from === null ? "" : '<button type="button" class="ch-bl" data-a="block-ctx" data-k="' + esc(k) + '" aria-pressed="' + all + '">' + (all ? L("Only the block", "Solo el bloque") : L("See around it", "Ver el contexto")) + "</button>") +
      (d.changed ? '<a href="' + link("code", { file: d.path }) + '">' + L("See its diff", "Ver su diff") + "</a>" : '<span class="ch-soft">' + L("Does not change", "No cambia") + "</span>") + "</span></div>" + lost +
      '<div class="ch-code" role="region" tabindex="0" aria-label="' + esc(d.path) + '"><div class="ch-in">' + rowsUnified(rows, A && A.coverage.lines ? A.coverage.lines[d.path] : null, extOf(d.path), o.mark || (all ? from : null), o.ref && PD ? { k: k, from: UI.pk.k === k ? UI.pk.from : 0, to: UI.pk.k === k ? UI.pk.to : -1 } : null) + "</div></div>" + (o.ref && PD ? '<div class="ch-ask">' + askCodeHtml(k) + "</div>" : "") + "</div>";
  }
  // ---------- Asking the agent to change the selected lines ----------
  // It writes in the person's own folder, so only with this branch active. The server asks git again when it is sent.
  var CODEQ = {};
  var codeCount = 0;
  var BYKEY = false;
  function askCodeHtml(k) {
    var e = detailOf() && detailOf().editable, P = UI.pk, msg = UI.pkMsg && UI.pkMsg.k === k ? UI.pkMsg : null;
    var hint = '<p class="ch-s ch-soft ch-bxf">' + L("Select lines (by their number or dragging over the code) to ask the agent to change them.", "Seleccioná líneas (por su número o arrastrando sobre el código) para pedirle un cambio al agente.") + (msg && P.k !== k ? ' <b class="ch-tok" role="status">' + esc(msg.text) + "</b>" : "") + "</p>";
    if (P.k !== k) return hint;
    var b = e && e.branch, ready = e && e.ok;
    var what = P.from === P.to ? L("Line " + P.from, "Línea " + P.from) : L("Lines " + P.from + " to " + P.to, "Líneas " + P.from + " a " + P.to);
    var off = '<button type="button" class="button" data-a="pick-off" data-k="' + esc(k) + '">' + L("Cancel", "Cancelar") + "</button>";
    var check = ' <button type="button" class="ch-bl" data-a="pick-check" data-k="' + esc(k) + '">' + L("Check again", "Volver a comprobar") + "</button>";
    // With another branch active it can be written and added all the same: what it cannot do is be sent.
    var state = ready ? L("It is sent from the Agent panel. It changes the code in your folder, without committing.", "Se manda desde el panel del Agente. Cambia el código en tu carpeta, sin commitear.") :
      !b ? L("This change has no branch, and the agent writes in the branch of your folder: it can't be asked here.", "Este cambio no tiene rama, y el agente escribe en la rama de tu carpeta: no se puede pedir acá.") :
      e.why === "behind" ? L("You can write it now. To send it, update your copy of ", "Podés escribirlo ahora. Para mandarlo, actualizá tu copia de ") + cmd(b) + L(": it does not have the commit you are reviewing.", ": no tiene el commit que estás revisando.") + check :
      L("You can write it now. To send it, switch to its branch: ", "Podés escribirlo ahora. Para mandarlo, activá su rama: ") + cmd("git switch " + b) + "." + check;
    return hint + '<div class="ch-tip sp-form" role="dialog" aria-label="' + esc(L("Ask the agent for a change", "Pedirle un cambio al agente")) + '" data-k="' + esc(k) + '">' +
      (b ? '<label for="ch-code-note"><b>' + what + ".</b> " + L("What should change?", "¿Qué querés que cambie?") + '</label><textarea id="ch-code-note" rows="3" maxlength="2000" placeholder="' + esc(L("Tell the agent what to change in these lines…", "Contale al agente qué cambiar en estas líneas…")) + '">' + esc(P.note) + "</textarea>" : "<b>" + what + ".</b>") +
      (msg ? '<p class="fd-msg error" role="alert">' + esc(msg.text) + "</p>" : "") + "<small" + (b && !ready ? ' class="ch-tipw"' : "") + ">" + state + "</small>" +
      '<div class="fd-action">' + (b ? '<button type="button" class="button sp-request" data-a="pick-add" data-k="' + esc(k) + '" title="' + esc(L("Ctrl or ⌘ + Enter", "Ctrl o ⌘ + Enter")) + '">' + L("Add to the request", "Sumar al pedido") + "</button>" : "") + off + "</div></div>";
  }
  function pickLines(k, a, b) {
    var old = UI.pk.k, note = (old || UI.pk.was) === k ? UI.pk.note : "";
    UI.pk = { k: k, from: Math.min(a, b), to: Math.max(a, b), at: a, note: note };
    UI.pkMsg = null;
    if (old && old !== k) paintPick(old);
    paintPick(k);
  }
  // keep: what was written comes back if lines of the same block are selected again.
  function pickOff(keep) {
    var P = UI.pk;
    UI.pk = { k: "", from: 0, to: 0, at: 0, note: keep ? P.note : "", was: keep ? P.k : "" };
    UI.pkMsg = null;
    if (P.k) paintPick(P.k);
  }
  // Only the marked lines and the box: the rows stay, with their scroll and what the person has selected to copy.
  function paintPick(k) {
    var e = elem(bidOf(k)), ask = e && e.querySelector ? e.querySelector(".ch-ask") : null, P = UI.pk;
    if (!e) return;
    if (!ask) { e.innerHTML = blockHtml(k); return; }
    [].forEach.call(e.querySelectorAll(".ch-ln[data-n]"), function (x) { var n = Number(x.getAttribute("data-n")); x.classList.toggle("pk", P.k === k && n >= P.from && n <= P.to); });
    ask.innerHTML = askCodeHtml(k);
    placeTip();
  }
  // Under the last selected line, or over the first one if it does not fit under it.
  function placeTip() {
    var k = UI.pk.k, e = k ? elem(bidOf(k)) : null, tip = e && e.querySelector ? e.querySelector(".ch-tip") : null;
    if (!tip) return;
    var rows = e.querySelectorAll(".ch-ln.pk"), box = e.querySelector(".ch-bx").getBoundingClientRect(), code = e.querySelector(".ch-code").getBoundingClientRect(), head = elem("header");
    if (!rows.length) return;
    var inside = function (y) { return Math.max(code.top, Math.min(code.bottom, y)); }, h = tip.offsetHeight, ceil = head && head.getBoundingClientRect ? Math.max(0, head.getBoundingClientRect().bottom) : 0;
    var top = inside(rows[0].getBoundingClientRect().top), bottom = inside(rows[rows.length - 1].getBoundingClientRect().bottom);
    var over = bottom + 8 + h > window.innerHeight && top - 8 - h > ceil;
    tip.style.top = (over ? top - 8 - h : bottom + 8) - box.top + "px";
    tip.style.left = Math.max(8, Math.min(64, box.width - tip.offsetWidth - 8)) + "px";
  }
  function focusNote() { var t = elem("ch-code-note"); if (t && t.focus) t.focus({ preventScroll: true }); }
  function addCode(k) {
    var P = UI.pk, o = BK[k], c = CODES[ckey(o)], note = P.note.trim();
    if (P.k !== k || !c || !c.d || !detailOf().editable || !detailOf().editable.branch) return;
    if (!note) { UI.pkMsg = { k: k, text: L("Write what should change: it's what the agent will read.", "Escribí qué tiene que cambiar: es lo que va a leer el agente.") }; paintPick(k); focusNote(); return; }
    var text = c.d.lines.filter(function (l) { return l.n !== null && l.n >= P.from && l.n <= P.to; }).map(function (l) { return l.text; }).join("\n");
    var id = CUR.id + "|" + o.path + "|" + P.from + "-" + P.to + "|" + Date.now().toString(36) + (++codeCount);
    CODEQ[id] = { type: "code", k: id, brain: o.brain, repo: o.ref.split(":")[0], data: { id: id, change: CUR.id, branch: detailOf().editable.branch, brain: o.brain, file: o.ref.replace(/#.*$/, ""), path: o.path, from: P.from, to: P.to, text: text, note: note, rule: o.rule || "" } };
    PD.add("code", id);
    UI.pk = { k: "", from: 0, to: 0, at: 0, note: "" };
    UI.pkMsg = { k: k, text: L("Added to the request.", "Sumado al pedido.") };
    paintPick(k);
  }
  if (PD && PD.register) PD.register("code", {
    get name() { return L("Code changes", "Cambios de código"); },
    unit: ["change", "changes", "cambio", "cambios"],
    root: root,
    keys: function (k) { return [k]; },
    items: function (k) { return CODEQ[k] ? [CODEQ[k]] : PD.items ? PD.items("code").filter(function (it) { return it.k === k; }) : []; },
    repaint: function () {},
    summary: function (its) { var bs = []; its.forEach(function (it) { if (bs.indexOf(it.data.branch) < 0) bs.push(it.data.branch); }); return [L("In your folder, without committing. Branch: ", "En tu carpeta, sin commitear. Rama: ") + bs.join(", ")]; },
    cost: function (mo) { return typeof mo.costByRuleUsd === "number" ? mo.costByRuleUsd : null; },
    run: function (its) { return { type: "code", items: its.map(function (it) { var d = it.data, x = { id: d.id, change: d.change, brain: d.brain, file: d.file, path: d.path, from: d.from, to: d.to, text: d.text, note: d.note }; if (d.rule) x.rule = d.rule; return x; }) }; },
    md: { file: "code-changes.md", text: function (its) {
      var tick = String.fromCharCode(96), fence = tick + tick + tick + tick;
      return ["Change the code below as each request asks. Do only what is asked, run the tests of what you touch, and do not commit: a person reviews the changes.", ""].concat(its.map(function (it) {
        var d = it.data;
        return ["## " + d.file + "#L" + d.from + (d.to > d.from ? "-L" + d.to : "") + " (branch " + d.branch + ")", "", "What the person wants: " + d.note, d.rule ? "The rule it was selected from: " + d.rule : "", "", fence, d.text, fence, ""].join("\n");
      })).join("\n");
    } },
    batch: { list: "code", key: function (x) { return x.id; } },
    tracking: { asking: function (n) { return L("Changing the code of " + plural(n, "request", "requests"), "Cambiando el código de " + plural(n, "pedido", "pedidos")); } },
    card: function (it) {
      var d = it.data;
      return '<p class="sp-text">' + esc(d.note) + "</p><small><code>" + esc(lastOf(d.path)) + "</code> · " + (d.from === d.to ? L("line ", "línea ") + d.from : L("lines " + d.from + " to " + d.to, "líneas " + d.from + " a " + d.to)) + '</small><div class="chips"><span class="chip" title="' + esc(L("Branch", "Rama")) + '">' + esc(d.branch) + '</span><span class="chip sp-brain">' + esc(d.brain) + "</span></div>";
    }
  });
  // The lines from one number to another, with the deleted ones that were among them.
  function linesIn(lines, from, to) {
    var out = [], last = 0, gone = [];
    lines.forEach(function (l) {
      if (l.n === null) { gone.push(l); return; }
      // What was deleted just before the first line is of the block only if that line takes its place.
      if (l.n >= from && l.n <= to) out = out.concat(l.n > from || l.k === "+" ? gone : [], [l]);
      gone = []; last = l.n;
    });
    return out;
  }
  function paintBlock(k) {
    var e = elem(bidOf(k));
    if (!e) return;
    e.innerHTML = blockHtml(k);
    // The box opens on the line that matters: the one the rule cites or, in the whole file, where the block starts.
    var box = e.querySelector ? e.querySelector(".ch-code") : null, at = box ? box.querySelector(".ch-ln.at") : null;
    if (at) box.scrollTop = Math.max(0, at.offsetTop - box.offsetTop - 63);
    placeTip();
  }
  function wantBlock(k) {
    var o = BK[k], id = CUR.id, ck = ckey(o);
    if (CODES[ck] && !CODES[ck].error) return;
    CODES[ck] = { loading: true };
    var end = function (v) { CODES[ck] = v; if (CUR && CUR.id === id && CUR.tab === "tests") Object.keys(UI.blk).forEach(function (x) { if (UI.blk[x] && BK[x] && ckey(BK[x]) === ck) paintBlock(x) }); };
    call("/api/changes/code?id=" + enc(id) + "&path=" + enc(o.path) + (o.line ? "&line=" + o.line : "")).then(function (d) { end({ d: d }); }, function (e) { end({ error: e.message }); });
  }
  // The rule a selection comes from, as the agent reads it.
  var ruleLine = function (x) { return (x.f.slice(x.f.indexOf("/") + 1) + "/" + x.id + ": " + x.r.text).slice(0, 1000); };
  // The files that fulfill a rule. One of another repository is only named: its code is not in this change.
  function fulfilledHtml(x) {
    var r = x.r, d = detailOf(), boxes = "", seen = {};
    var names = r.code.map(function (c, i) {
      var m = /^(?:[^:]*:)?([^#]+)/.exec(c.file), path = c.path || (m ? m[1] : c.file), same = c.file + "|" + c.from + "|" + c.line;
      if (seen[same]) return "";
      seen[same] = true;
      if (c.path === null) return '<code title="' + esc(c.file) + '">' + esc(lastOf(path)) + "</code>";
      var changes = !!d && d.files.some(function (f) { return f.path === c.path; });
      var o = { k: "f|" + x.c.id + "|" + r.id + "|" + i, path: c.path, line: c.line, from: c.from, to: c.to, mark: c.line, ref: c.file, brain: brainOfId(x.f), rule: ruleLine(x), label: "<code>" + esc(lastOf(path)) + "</code>" };
      boxes += blockBox(o);
      return blockButton(o) + (changes ? '<span class="ch-dot" role="img" aria-label="' + esc(L("Changes in this branch", "Cambia en esta rama")) + '" title="' + esc(L("Changes in this branch", "Cambia en esta rama")) + '"></span>' : "");
    }).filter(Boolean).join(" ");
    return (names || '<span class="sp-wrong">' + L("doesn't say which file fulfills it", "no dice qué archivo la cumple") + "</span>") + boxes;
  }
  function verifiedHtml(x, A, says) {
    var r = x.r, n = r.tests.length;
    if (r.manual) return '<span class="sp-manual">' + L("Tested by hand: ", "Se prueba a mano: ") + esc(r.manual) + "</span> " + says.askTest;
    if (written(r)) {
      var cur = detailOf() && detailOf().editable && detailOf().editable.current;
      return '<span class="ch-tatt">' + (otherBranch() && cur ? L("Its test is already written in ", "Su test ya está escrito en ") + cmd(cur) + L(", not in this change.", ", no en este cambio.") : L("Its test is already written in your folder, not in this change.", "Su test ya está escrito en tu carpeta, no en este cambio.")) + "</span><ul class=\"ch-list ch-s\">" +
        r.elsewhere.map(function (t) { return "<li>" + (t.name ? "«" + esc(t.name) + "»" : L("The whole file", "Todo el archivo")) + ' <code title="' + esc(t.file) + '">' + esc(lastOf(t.file)) + "</code></li>"; }).join("") + "</ul>";
    }
    if (r.missing) {
      var ask = featureHas(x.f, x.id) ? (PD && otherBranch() && !PD.this("test", x.k) ? '<small>' + L("It is requested with ", "Se pide con ") + cmd(otherBranch().branch) + L(" active.", " activa.") + "</small>" : PD ? PD.button({ type: "test", k: "test|" + x.k, et: L("Request the test", "Pedir el test") }) : "") : "";
      return '<div class="sp-verifies"><span class="sp-untested">' + L("No test verifies it: if someone breaks it, nothing warns you.", "Ningún test la verifica: si alguien la rompe, nada avisa.") + "</span><span class=\"ch-row\" style=\"gap:8px\">" + ask + says.noTest + "</span></div>" +
        (featureHas(x.f, x.id) ? "" : '<small>' + L("This rule exists only in the branch: it is not in the brain yet, so its test can't be requested from here.", "Esta regla solo está en la rama: todavía no está en el cerebro, así que desde acá no se puede pedir su test.") + "</small>");
    }
    var out = r.tests.filter(function (t) { return t.blocked; }), count = function (v) { return r.tests.filter(function (t) { return t.result === v; }).length; }, bad = count("failed"), ok = count("passed"), ran = someRan(A), of = pl(n, "test", "tests", "test", "tests"), sum;
    if (bad) sum = '<span class="sp-wrong">✘ ' + (n === 1 ? L("The test fails", "El test falla") : L(num(bad) + " of " + num(n) + " tests fail", num(bad) + " de " + num(n) + " tests " + (bad === 1 ? "falla" : "fallan"))) + "</span>";
    else if (out.length) sum = '<span class="ch-tatt">' + of + "</span> <small>" + L("could not run: ", "no se pudo correr: ") + "<code>" + esc(out[0].blocked) + "</code> " + L("is not installed", "no está instalado") + "</small>";
    else if (ok === n) sum = '<span class="sp-well">✔ ' + (n === 1 ? L("1 test passes", "1 test pasa") : L(num(n) + " tests pass", num(n) + " tests pasan")) + "</span>";
    else sum = '<span class="sp-well">✔ ' + of + "</span>" + (ran ? ' <span class="ch-soft">(' + [[ok, L("passed", ok === 1 ? "pasó" : "pasaron")], [count("skipped"), L("skipped", count("skipped") === 1 ? "saltado" : "saltados")], [count("not_run"), L("not run", "sin correr")]].filter(function (y) { return y[0]; }).map(function (y) { return num(y[0]) + " " + y[1]; }).join(", ") + ")</span>" : "");
    var k = "t|" + x.c.id + "|" + r.id;
    return '<details class="ch-vt" data-d="' + esc(k) + '"' + isOpen(k, bad > 0) + "><summary>" + sum + "</summary><ul>" + r.tests.map(function (t, i) {
      var res = RESULT[t.result] || [t.result, t.result];
      var label = t.name ? "«" + esc(t.name) + "»" : L("The whole file", "Todo el archivo");
      // One of another repository (it keeps its "repo:") has no code here.
      var o = t.file.indexOf(":") < 0 ? { k: "b|" + x.c.id + "|" + r.id + "|" + i, path: t.file, line: t.line, ref: t.ref, brain: brainOfId(x.f), rule: ruleLine(x), name: true, label: label } : null;
      return "<li><span>" + (o ? blockButton(o) : label) + (t.change ? " " + chip("", t.change === "added" ? L("New", "Nuevo") : L("Edited", "Editado"), t.change === "added" ? L("This change writes it", "Lo escribe este cambio") : L("It existed and this change edits it", "Ya existía y este cambio lo edita")) : "") + '</span><small><code title="' + esc(t.file) + '">' + esc(lastOf(t.file)) + "</code>" + (ran ? ' · <span class="ch-res ' + esc(t.result) + '">' + esc(L(res[0], res[1])) + "</span>" : "") + "</small>" + (t.error ? '<pre class="ch-pre">' + esc(t.error) + "</pre>" : "") + (o ? blockBox(o) : "") + (t.result === "failed" && failureAt(A, t) ? '<div class="fd-action">' + repairButton(failureAt(A, t), L("Request the fix of the code", "Pedir que arregle el código")) + "</div>" : "") + "</li>";
    }).join("") + "</ul></details>";
  }
  function ruleHtml(x, A) {
    var r = x.r, ty = TYPE(r.type), brain = brainOfId(x.f), says = RV() && RV().rule && RV().rule(x.k, "ch") || { chip: "", links: "", box: "", noTest: "", askTest: "" };
    // The same words, colors and place as in Specifications.
    var st = failedOf(r) ? ["no", L("Fails", "Falla")] : !r.files.length ? ["no", L("No code", "Sin código")] : r.missing ? ["missing", L("Untested", "Sin test")] : r.manual ? ["na", L("By hand", "A mano")] : ["ok", L("With a test", "Con test")];
    return '<li class="sp-rule" data-spot="r|' + esc(x.k) + '"><p class="sp-text">' + esc(r.text) + ' <span class="chip" title="' + esc(ty[1]) + '">' + esc(ty[0]) + "</span>" + (x.c.twins && brain ? ' <span class="chip">' + esc(brain) + "</span>" : "") + ' <span class="fd-state ' + st[0] + '">' + st[1] + "</span>" + (r.page ? " " + chip("ch-att", r.page === "added" ? L("New rule", "Regla nueva") : L("Rewritten rule", "Regla reescrita"), L("This change writes it in the project's pages: read that it says what the code does.", "La escribe este cambio en las páginas del proyecto: leé que diga lo que hace el código.")) : "") + (r.how === "reached" ? ' <span class="chip" title="' + esc(L("Its own code does not change", "Su propio código no cambia")) + '">' + L("Uses code that changed", "Usa código que cambió") + "</span>" : "") + (alteredFor(A, x.f, x.id).length ? ' <span class="chip ch-att" title="' + esc(L("A test that verified it and was already there is altered by this change", "Este cambio altera un test que ya existía y que la verificaba")) + '">' + L("Its existing test changes", "Cambia un test que ya tenía") + "</span>" : "") + says.chip + says.links + "</p>" +
      '<div class="sp-ref"><span class="lbl">' + L("Fulfilled by", "Lo cumple") + "</span><div>" + fulfilledHtml(x) + "</div></div>" +
      '<div class="sp-ref"><span class="lbl">' + L("Verified by", "Lo verifica") + "</span><div>" + verifiedHtml(x, A, says) + "</div></div>" + says.box + "</li>";
  }
  // ---------- Tests that were already there and the change alters ----------
  // The analysis says which ones (core, altered.ts). Each one shows its own lines before and after, never the code of the
  // product. It says where to look: whether the test is right as it is now is for a person to say.
  var toReview = function (A) { var x = null; (A.checks || []).forEach(function (c) { if (c.id === "existing") x = c; }); return x && Number(x.data.pending) || 0; };
  // Until the person chooses, what is to be reviewed goes first.
  var filterOf = function (A) { return UI.filter || (toReview(A) ? "altered" : "all"); };
  // With a case in view, only the tests of its rules.
  function alteredOf(A) { var c = caseInView(A), xs = A.altered || []; return c ? xs.filter(function (t) { return t.rules.some(function (r) { return r["case"] === c.id; }); }) : xs; }
  var alteredFor = function (A, f, id) { return (A.altered || []).filter(function (t) { return t.rules.some(function (r) { return r.feature.id === f && r.id === id; }); }); };
  function alteredKind(t) {
    var K = { replaced: ["ch-att", L("Replaced", "Reemplazado"), L("Another test is written in its place.", "En su lugar hay escrito otro test.")], deleted: ["ch-bad", L("Deleted", "Borrado"), t.name ? L("What it checked is no longer checked by it.", "Lo que comprobaba ya no lo comprueba nadie en su lugar.") : L("The change deletes this file.", "El cambio borra este archivo.")],
      renamed: ["", L("Renamed", "Cambió su nombre"), L("Its name changes; what it does, not.", "Cambia su nombre; lo que hace, no.")], shared: ["ch-att", L("Shared check", "Comprobación compartida"), L("A check that tests of this file share changes.", "Cambia una comprobación que comparten los tests de este archivo.")],
      snapshot: ["ch-att", L("Snapshot", "Snapshot"), L("What some tests compare with changes.", "Cambia con qué comparan algunos tests.")], support: ["", L("Support file", "Archivo de apoyo"), L("Tests use it to prepare; it has none of its own.", "Los tests lo usan para prepararse; no tiene tests propios.")], same: ["", "", L("The change does not edit this test, and it fails.", "El cambio no toca este test, y falla.")] };
    var k = K[t.what] || (t.level === "setup" ? ["", L("How it prepares", "Cambió su preparación"), L("How it prepares changes, not what it checks.", "Cambia cómo se prepara, no lo que comprueba.")] : ["ch-att", L("What it checks", "Cambió lo que comprueba"), L("What this test checks may have changed.", "Puede haber cambiado lo que comprueba este test.")]);
    return { chips: (t.level === "broken" ? chip("ch-bad", L("Fails", "Falla")) : "") + (k[1] ? chip(k[0], k[1]) : ""), text: k[2] };
  }
  // Its lines go in the same box as the other code, so a part can be selected and asked for too.
  function alteredBlock(t) {
    if (!t.lines.length) return null;
    var r = t.rules[0], o = { k: "al|" + t.key, path: t.file, own: "al" + t.key, line: null, ref: t.line !== null ? t.ref : null, brain: t.brain, rule: r ? (r.feature.id.slice(r.feature.id.indexOf("/") + 1) + "/" + r.id + ": " + r.text).slice(0, 1000) : "" };
    BK[o.k] = o; CODES[ckey(o)] = { d: { path: t.file, lines: t.lines, block: null, changed: t.what !== "same" } };
    return o;
  }
  // The serious ones are read without asking for it; the others open with their button.
  var alteredOpen = function (t) { return UI.alt[t.key] === undefined ? t.level !== "setup" : UI.alt[t.key]; };
  var altB = function (a, t, text, cls) { return '<button type="button" class="button' + (cls || "") + '" data-a="' + a + '" data-k="' + esc(t.key) + '" data-f="' + esc(a + "-" + t.key) + '"' + (UI.altBusy ? " disabled" : "") + ">" + text + "</button>"; };
  var ruleSaid = function (t) { var f = t.rules.filter(function (r) { return featureHas(r.feature.id, r.id); })[0]; return f && RV() && RV().rule ? f.feature.id + "|" + f.id : ""; };
  function alteredHtml(t) {
    var kind = alteredKind(t), o = alteredBlock(t), open = !!o && alteredOpen(t), rk = ruleSaid(t), says = rk && RV().rule(rk, "ch") || { chip: "", box: "" }, bad = UI.altBad === t.key, A = anaOf();
    // One that only fails is fixed in the code: its lines have nothing to ask for.
    var canCode = !!o && !!o.ref && !!PD && t.what !== "same", fail = t.level === "broken" && A ? failureAt(A, { file: t.file, name: t.by || t.name }) : null;
    if (o) UI.blk[o.k] = open;
    var msg = UI.altMsg && UI.altMsg.k === t.key ? '<p class="fd-msg error" role="alert">' + esc(UI.altMsg.text) + "</p>" : "";
    return '<li class="sp-rule ch-alt" data-spot="a|' + esc(t.key) + '"><div class="ch-row ch-sp" style="align-items:flex-start"><p class="sp-text">' + (t.name ? "«" + esc(t.name) + "»" : "<code>" + esc(lastOf(t.file)) + "</code>") + '</p><span class="ch-row" style="gap:6px">' + kind.chips + (t.reviewed ? chip("ch-ok", "✔ " + L("Still holds", "Sigue valiendo"), L("Said ", "Dicho ") + whenShort(t.reviewed)) : "") + "</span></div>" +
      (t.by ? '<p class="ch-s">' + L("Now: ", "Ahora: ") + "«" + esc(t.by) + "»</p>" : "") +
      '<p class="ch-s ch-mid">' + kind.text + ' <code title="' + esc(t.file) + '">' + esc(lastOf(t.file)) + "</code></p>" +
      (t.rules.length ? '<div class="sp-ref"><span class="lbl">' + L("Verifies", "Verifica") + "</span><div>" + t.rules.map(function (r) { return "<p>" + esc(r.text) + "</p>"; }).join("") + says.chip + "</div></div>" : '<p class="ch-s ch-soft">' + L("No rule of the specifications names it.", "Ninguna regla de las especificaciones lo nombra.") + "</p>") +
      (t.error ? '<pre class="ch-pre">' + esc(t.error) + "</pre>" : "") + (open ? blockBox(o) : "") +
      '<div class="fd-action">' + (o ? '<button type="button" class="button" data-a="alt-see" data-k="' + esc(t.key) + '" data-f="' + esc("alt-see-" + t.key) + '" aria-expanded="' + open + '">' + (t.what === "same" ? (open ? L("Hide the test", "Ocultar el test") : L("See the test", "Ver el test")) : open ? L("Hide the diff", "Ocultar el diff") : L("See the diff", "Ver el diff")) + "</button>" : t.what === "same" ? "" : '<a class="button" href="' + link("code", { file: t.file }) + '">' + L("See its diff in Code", "Ver su diff en Código") + "</a>") +
      (fail ? repairButton(fail, L("Request the fix of the code", "Pedir que arregle el código")) : "") + (!ED ? "" : t.reviewed ? altB("alt-undo", t, L("Undo", "Deshacer")) : altB("alt-ok", t, L("Still holds", "Sigue valiendo")) + (canCode || rk ? altB("alt-bad", t, L("It's wrong", "Está mal")) : "")) + "</div>" + msg +
      (bad ? '<div class="sp-form"><b>' + L("What is wrong?", "¿Qué está mal?") + '</b><div class="fd-action">' + (canCode ? altB("alt-code", t, L("The test should not change", "El test no tenía que cambiar")) : "") + (rk ? altB("alt-rule", t, L("The rule is no longer so", "La regla ya no es así")) : "") + altB("alt-bad", t, L("Cancel", "Cancelar")) + "</div><small>" +
        L("You write what should change and the agent fixes it when you ask.", "Escribís qué tiene que cambiar y el agente lo corrige cuando se lo pidas.") + "</small></div>" : "") + says.box + "</li>";
  }
  // By use case, as the rest of the tab; the ones no rule names, by their file.
  function alteredCases(ts, A) {
    var by = {}, order = [];
    ts.forEach(function (t) {
      var r = t.rules[0], id = r ? r["case"] : "f|" + t.file;
      if (!by[id]) { by[id] = { r: r, t: t, ts: [] }; order.push(id); }
      by[id].ts.push(t);
    });
    return order.map(function (id) {
      var o = by[id], c = o.r && A.cases.filter(function (x) { return x.id === id; })[0];
      return '<section class="ch-card ch-tcase"><div class="sp-head"><div><h3>' + (c ? esc(caseTitle(c)) : L("Test of no rule", "Test sin regla")) + "</h3><small>" + esc(o.r ? o.r.feature.name : o.t.file) + (c ? ' · <a href="' + link("tests", { "case": c.id }) + '">' + L("See the whole case", "Ver el caso completo") + '</a> · <a href="' + link("map", { "case": c.id }) + '">' + L("See on the map", "Ver en el mapa") + "</a>" : "") + "</small></div></div>" +
        '<ul class="list">' + o.ts.map(alteredHtml).join("") + "</ul></section>";
    }).join("");
  }
  function alteredView(A) {
    var ts = alteredOf(A), first = ts.filter(function (t) { return t.level !== "setup"; }), rest = ts.filter(function (t) { return t.level === "setup"; });
    if (!ts.length) return '<p class="ch-card ch-mid">' + L("This change alters no test that was already there.", "Este cambio no altera ningún test que ya existía.") + "</p>";
    // With nothing more serious, there is nothing to fold behind.
    var open = UI.altMore || !first.length, head = function (t, n, about, btn) { return '<div class="ch-row ch-sp"><div><h2>' + t + ' <span class="ch-soft">' + num(n) + '</span></h2><p class="ch-s ch-mid">' + about + "</p></div>" + btn + "</div>"; };
    return (first.length ? head(L("Look at first", "Mirar primero"), first.length, L("They fail, or what they check is not what it was.", "Fallan, o lo que comprueban ya no es lo que era."), "") + alteredCases(first, A) : "") +
      (rest.length ? head(L("Only how they prepare", "Solo cambió su preparación"), rest.length, L("They seem to check the same as before.", "Parecen comprobar lo mismo que antes."), first.length ? '<button type="button" class="ch-b" data-a="alt-more" data-f="alt-more" aria-expanded="' + open + '">' + (open ? L("Hide them", "Ocultarlos") : rest.length === 1 ? L("See it", "Verlo") : L("See the " + num(rest.length), "Ver los " + num(rest.length))) + "</button>" : "") + (open ? alteredCases(rest, A) : "") : "");
  }
  function alteredCard(A) {
    var ts = A.altered || [];
    if (!ts.length) return '<p class="ch-s ch-soft">✔ ' + L("This change alters no test that was already there.", "Este cambio no altera ningún test que ya existía.") + "</p>";
    var n = function (l) { return ts.filter(function (t) { return t.level === l; }).length; }, done = ts.filter(function (t) { return t.reviewed; }).length, ran = A.run.status === "done" || A.run.passed + A.run.failed > 0;
    var tile = function (t, v, about, cls) { return "<div><span class=\"ch-s ch-mid\">" + t + "</span><b" + (cls ? ' class="' + cls + '"' : "") + ">" + v + '</b><span class="ch-s ch-soft">' + about + "</span></div>"; };
    return '<section class="ch-card ch-stack ch-alert' + (done === ts.length ? " ok" : n("broken") ? " bad" : "") + '" style="gap:16px" aria-labelledby="ch-alt-t"><div class="ch-row ch-sp" style="align-items:flex-start"><div style="flex:1 1 420px"><h2 id="ch-alt-t">' + L("This change alters " + pl(ts.length, "test", "tests", "", "") + " that " + (ts.length === 1 ? "was" : "were") + " already there", "Este cambio altera " + pl(ts.length, "", "", "test", "tests") + " que ya " + (ts.length === 1 ? "existía" : "existían")) + '</h2><p class="ch-mid">' + L("They are what was agreed before this change. Confirm they are right as they are now before approving.", "Son lo que estaba acordado antes de este cambio. Confirmá que están bien como quedaron antes de aprobar.") + "</p></div>" +
      '<div style="flex:0 1 220px"><span class="ch-s" role="status"><b>' + num(done) + L(" of ", " de ") + num(ts.length) + "</b> " + L("reviewed", ts.length === 1 ? "revisado" : "revisados") + '</span><div class="ch-bar" aria-hidden="true"><i style="width:' + Math.round(done * 100 / ts.length) + '%;background:var(--good)"></i></div></div></div><div class="ch-tiles">' +
      tile(L("Fail", "Fallan"), n("broken") ? num(n("broken")) : ran ? "0" : L("No data", "Sin dato"), ran ? L("They were already there and do not pass", "Ya existían y no pasan") : L("Run the tests to know", "Corré los tests para saberlo"), n("broken") ? "ch-tbad" : ran ? "" : "ch-soft") +
      tile(L("What they check changed", "Cambió lo que comprueban"), num(n("checks")), L("Edited, replaced or deleted", "Editados, reemplazados o borrados"), n("checks") ? "warn" : "") +
      tile(L("Only how they prepare", "Solo su preparación"), num(n("setup")), L("They seem to check the same", "Parecen comprobar lo mismo"), "") + "</div></section>";
  }
  function actAltered(a, k) {
    var A = anaOf(), id = CUR.id, t = A && (A.altered || []).filter(function (z) { return z.key === k; })[0];
    if (a === "alt-more") { UI.altMore = !UI.altMore; keep(paintBody); return; }
    if (!t || UI.altBusy) return;
    UI.altMsg = null;
    if (a === "alt-see") { UI.alt[k] = !alteredOpen(t); keep(paintBody); return; }
    if (a === "alt-bad") { UI.altBad = UI.altBad === k ? "" : k; keep(paintBody); return; }
    if (a === "alt-rule") { var rk = ruleSaid(t); UI.altBad = ""; RV().handle({ getAttribute: function (n) { return n === "data-action" ? "rule-note" : n === "data-k" ? rk : null; } }); return; }
    if (a === "alt-code") {
      // Its lines, selected, with the request half written: the person says the rest.
      var ns = t.lines.filter(function (l) { return l.n !== null; }).map(function (l) { return l.n; });
      UI.altBad = ""; UI.alt[k] = true; keep(paintBody);
      pickWith("al|" + k, ns[0], ns[ns.length - 1], L("This test was already there and has to check the same as before (as it was in " + (detailOf().change.base || "the base") + "): adapt the code, not the test. ", "Este test ya existía y tiene que comprobar lo mismo que antes (como estaba en " + (detailOf().change.base || "la base") + "): adaptá el código, no el test. "));
      return;
    }
    UI.altBusy = true; keep(paintBody);
    var end = function (m) { UI.altBusy = false; UI.altMsg = m; if (showing() && CUR.id === id) { setPart("ch-tabs", tabsHtml()); keep(paintBody); } };
    call("/api/changes/review", { id: id, keys: [t.key], still: a === "alt-ok" }).then(function (r) { ANA[id] = r; end(null); }, function (e) { end({ k: k, text: say(e.message) }); });
  }
  // Selects lines of a block and opens the box to ask for a change of them, with something written.
  function pickWith(k, from, to, note) {
    var e = elem(bidOf(k));
    UI.pk = { k: k, from: from, to: to, at: from, note: note };
    paintPick(k);
    var tip = e && e.querySelector ? e.querySelector(".ch-tip") : null;
    if (tip && tip.scrollIntoView) tip.scrollIntoView({ block: "nearest" });
    focusNote();
    var t = elem("ch-code-note"); if (t && t.setSelectionRange) t.setSelectionRange(t.value.length, t.value.length);
  }
  // ---------- Right or wrong, as in Specifications ----------
  // What a person says about a use case is written in the pages of the project, by the same code as that screen. A case the
  // branch adds is in no page yet, so there is nothing to mark.
  var RV = function () { return window.specsBrain && window.specsBrain.review || null; };
  var reviewOf = function (c) { return RV() && c.name ? RV().find(c.feature.id, c.id.slice(c.id.indexOf("|") + 1)) : null; };
  // The rules of the case that are in view and in the pages: what "It's right" approves.
  var keysOf = function (c, R) { return c.rules.map(function (r) { return ruleOf(c, r).k; }).filter(function (k) { return R.status[k] !== undefined; }); };
  function reviewHtml(c) {
    var R = reviewOf(c), out = { chip: "", buttons: "", box: "" };
    if (!ED || !RV() || !c.name) return out;
    if (!R) { out.box = '<p class="ch-s ch-soft">' + L("This use case exists only in the branch: it can be marked when it reaches the project's pages.", "Este caso solo existe en la rama: se va a poder marcar cuando llegue a las páginas del proyecto.") + "</p>"; return out; }
    var ks = keysOf(c, R), ok = !R.problems.length && ks.length > 0 && ks.every(function (k) { return R.status[k] === "confirmed"; }), dis = RV().busy() ? " disabled" : "", K = esc(c.id);
    var b = function (a, t, cls) { return '<button type="button" class="button' + (cls || "") + '" data-a="' + a + '" data-k="' + K + '" data-f="' + a + "-" + K + '"' + dis + ">" + t + "</button>"; };
    if (ok) out.chip = '<span class="chip sp-ok" title="' + esc(L("A person read these rules and said they are right.", "Una persona leyó estas reglas y dijo que están bien.")) + '">✔ ' + L("Reviewed", "Revisado") + "</span>";
    if (R.wrong) out.chip += R.wrong;
    if (UI.rv.k !== c.id) {
      if (!R.problems.length && !R.wrong && ks.length) out.buttons = b(ok ? "rv-unright" : "rv-right", ok ? L("Undo review", "Quitar la revisión") : L("This is right", "Está bien"), " quiet");
      if (!R.problems.length) out.buttons += b("rv-wrong", L("This is wrong", "Esto está mal"), " quiet");
    }
    if (R.problems.length && UI.rv.k !== c.id) {
      var seen = {};
      out.box = '<div class="sp-problem"><b>' + L("Marked as wrong", "Marcado como mal") + "</b>" + R.problems.filter(function (x) { if (seen[x.text]) return false; seen[x.text] = true; return true; }).map(function (x) { return "<p>«" + esc(x.text) + "»</p>"; }).join("") +
        '<div class="fd-action">' + (PD ? PD.button({ type: "fix", k: "fix|case|" + R.k, et: L("Request the fix", "Pedir la corrección") }) : "") + b("rv-wrong", L("Change what it says", "Cambiar lo que dice")) + b("rv-unmark", L("Remove the mark", "Quitar la marca")) + "</div></div>";
    }
    if (UI.rv.k === c.id) out.box = '<div class="sp-form"><label for="ch-note">' + L("What's wrong, or what should change", "Qué está mal, o qué habría que modificar") + '</label><textarea id="ch-note" rows="3" maxlength="1000" placeholder="' + esc(L("The rule no longer says this, a rule is missing, the file or the test isn't that one…", "La regla ya no dice eso, falta una regla, el archivo o el test no es ese…")) + '">' + esc(UI.rv.draft) + "</textarea>" +
      '<div class="fd-action">' + b("rv-save", L("Save", "Guardar"), " pri") + b("rv-cancel", L("Cancel", "Cancelar")) + "</div><small>" + L("It is saved in the project's page of this feature. The agent reads it and fixes it when you ask.", "Se guarda en la página de esta funcionalidad en el proyecto. El agente lo lee y lo corrige cuando se lo pidas.") + "</small></div>";
    if (UI.rv.k !== c.id && RV().caseManual) {
      // Only the rules in view with no test: the others of the case were not read here.
      var cm = RV().caseManual(R.k, c.rules.filter(function (r) { return r.missing; }).map(function (r) { return ruleOf(c, r).k; }).filter(function (k) { return R.status[k] !== undefined; }), "ch"), said = UI.rvMsg ? null : RV().said(R.k);
      out.buttons = cm.button + out.buttons; out.box += cm.box;
      if (said) out.box += '<p class="fd-msg' + (said.error ? " error" : "") + '" role="status">' + esc(said.text) + "</p>";
    }
    if (UI.rvMsg && UI.rvMsg.k === c.id) out.box += '<p class="fd-msg' + (UI.rvMsg.error ? " error" : "") + '" role="status">' + esc(UI.rvMsg.text) + "</p>";
    return out;
  }
  function actReview(a, k) {
    var A = anaOf(), c = A && A.cases.filter(function (x) { return x.id === k; })[0], R = c && reviewOf(c), id = CUR.id;
    if (!R || RV().busy()) return;
    var done = function (text, error) { UI.rvMsg = { k: k, text: text, error: error }; if (!error) UI.rv = { k: "", draft: "" }; if (showing() && CUR.id === id && CUR.tab === "tests") paintBody(); };
    UI.rvMsg = null;
    if (a === "rv-wrong") { UI.rv = { k: k, draft: R.problems.length ? R.problems[0].text : "" }; paintBody(); var t = elem("ch-note"); if (t && t.focus) t.focus(); return; }
    if (a === "rv-cancel") { UI.rv = { k: "", draft: "" }; paintBody(); return; }
    var note = UI.rv.draft.trim(), saving = UI.rvMsg = { k: k, text: L("Saving…", "Guardando…") };
    if (a === "rv-save") {
      if (!note) { done(L("Write what's wrong: it's what the agent will read to fix it.", "Escribí qué está mal: es lo que va a leer el agente para corregirlo."), true); return; }
      RV().mark(R.k, note, function (text, error) { done(error ? text : L("Saved. Ask for the fix whenever you want.", "Guardado. Pedí la corrección cuando quieras."), error); });
    } else if (a === "rv-unmark") RV().mark(R.k, "", function (text, error) { done(error ? text : L("The mark was removed.", "Se quitó la marca."), error); });
    else RV().confirm(R.k, a === "rv-right", keysOf(c, R), done);
    if (UI.rvMsg === saving) paintBody();
  }
  // Who fulfills it and who verifies it in each brain, at a glance: the table of Specifications, with the rules of the change.
  function legsHtml(c) {
    var legs = {}, order = [];
    c.rules.forEach(function (r) { var b = brainOfId(ruleOf(c, r).f); if (!legs[b]) { legs[b] = []; order.push(b); } legs[b].push(r); });
    return '<table class="sp-legs"><thead><tr><th scope="col">' + L("Brain", "Cerebro") + '</th><th scope="col">' + L("Fulfilled by", "Lo cumple") + '</th><th scope="col">' + L("Verified by", "Lo verifica") + "</th></tr></thead><tbody>" + order.sort().map(function (b) {
      var rs = legs[b], files = {}, tests = {}, bad = 0, miss = 0;
      rs.forEach(function (r) {
        r.code.forEach(function (x) { var p = x.path || x.file.replace(/#.*$/, ""); files[p] = lastOf(p); });
        r.tests.forEach(function (t) { tests[t.file + "|" + t.name] = true; });
        bad += failedOf(r); if (r.missing) miss++;
      });
      var fs = Object.keys(files), n = Object.keys(tests).length, SHOW = 4;
      var code = fs.length ? fs.filter(function (_, i) { return i < SHOW; }).map(function (p) { return '<code title="' + esc(p) + '">' + esc(files[p]) + "</code>"; }).join(" ") + (fs.length > SHOW ? " <small>" + L("and " + (fs.length - SHOW) + " more", "y " + (fs.length - SHOW) + " más") + "</small>" : "") : '<span class="sp-wrong">' + L("no code", "sin código") + "</span>";
      var v = bad ? '<span class="fd-state no">' + pl(bad, "test fails", "tests fail", "test falla", "tests fallan") + "</span>" : miss ? '<span class="fd-state missing">' + (miss === rs.length ? L("Untested", "Sin test") : L(num(miss) + " of " + num(rs.length) + " rules untested", num(miss) + " de " + num(rs.length) + " reglas sin test")) + "</span>" + (n ? " <small>(" + pl(n, "test", "tests", "test", "tests") + L(" in the others", " en las otras") + ")</small>" : "") :
        '<span class="fd-state ok">' + (n ? pl(n, "test", "tests", "test", "tests") : L("Tested by hand", "Se prueba a mano")) + "</span>";
      return '<tr><th scope="row">' + esc(b || "—") + "</th><td>" + code + "</td><td>" + v + "</td></tr>";
    }).join("") + "</tbody></table>";
  }
  function caseHtml(c, A, alone) {
    var rules = byNeed(c.rules.filter(function (r) { return filterOf(A) !== "missing" || r.missing; }));
    if (!rules.length) return "";
    var cvr = c.coverage && c.coverage.total ? Math.floor(c.coverage.covered * 100 / c.coverage.total) : null, min = A.coverage.minimum, rv = reviewHtml(c);
    var bad = c.rules.reduce(function (n, r) { return n + failedOf(r); }, 0);
    // The words and colors of Specifications, over the rules this change reaches; a test that fails goes before everything.
    var st = bad ? ["no", pl(bad, "test fails", "tests fail", "test falla", "tests fallan"), L("A test that verifies one of its rules does not pass.", "Un test que verifica una de sus reglas no pasa.")] :
      c.rules.some(function (r) { return !r.files.length; }) ? ["no", L("No code", "Sin código"), L("Some rule doesn't say which file fulfills it.", "Alguna regla no dice qué archivo la cumple.")] :
      c.rules.some(function (r) { return r.missing; }) ? ["missing", L("Untested", "Sin test"), L("Some rule has no test that verifies it: if it breaks, nothing warns you.", "Alguna regla no tiene un test que la verifique: si se rompe, nada avisa.")] :
      ["ok", L("Fulfilled", "Cumplido"), L("Every rule has the code that fulfills it and a test that verifies it.", "Cada regla tiene el código que la cumple y un test que la verifica.")];
    var list = '<ul class="list">' + rules.map(function (r) { return ruleHtml(ruleOf(c, r), A); }).join("") + "</ul>", k = "c|" + c.id;
    var rest = c.unaffected > 0 ? '<p class="ch-s ch-soft">' + pl(c.unaffected, "more rule of this use case does not change", "more rules of this use case do not change", "regla más de este caso no cambia", "reglas más de este caso no cambian") + "</p>" : "";
    return '<section class="ch-card ch-tcase" data-spot="c|' + esc(c.id) + '"><div class="sp-head"><div><div class="sp-name"><h2>' + esc(caseTitle(c)) + '</h2><span class="fd-state ' + st[0] + '" title="' + esc(st[2]) + '">' + st[1] + "</span>" + (cvr !== null ? chip(cvr >= min ? "ch-ok" : "ch-att", L(num(cvr) + " % of " + num(c.coverage.total) + " lines covered", num(cvr) + " % de " + num(c.coverage.total) + " líneas cubiertas")) : "") + rv.chip + "</div><small>" + (c.who ? L("Who: ", "Quién: ") + esc(c.who) + " · " : "") + esc(c.feature.name) +
      ' · <a href="' + link("code", { "case": c.id }) + '">' + L("See the code", "Ver código") + '</a> · <a href="' + link("map", { "case": c.id }) + '">' + L("See the trace", "Ver el recorrido") + "</a></small></div></div>" + rv.box + legsHtml(c) + (rv.buttons ? '<div class="sp-actions sp-case-do">' + rv.buttons + "</div>" : "") +
      (alone ? list + rest : '<details class="tf sp-rules" data-d="' + esc(k) + '"' + isOpen(k, bad > 0 || filterOf(A) === "missing") + "><summary>" + pl(rules.length, "rule", "rules", "regla", "reglas") + ": " + esc(rules.filter(function (_, i) { return i < 3; }).map(function (r) { return r.text.replace(/\.$/, ""); }).join(" · ")) + (rules.length > 3 ? " …" : "") + "</summary>" + list + rest + "</details>") + "</section>";
  }
  function runBar(A) {
    var run = A.run, id = CUR.id, left, btn, label = caseInView(A) ? L("Run all the tests of the change", "Correr todos los tests del cambio") : L("Run tests", "Correr tests");
    if (run.status === "running") {
      // The server says it is running until the results are in the rules: there is nothing to press meanwhile.
      left = '<span class="ch-s" role="status"><span class="ch-spin" aria-hidden="true"></span> ' + (run.reading ? L("The tests finished. Reading the results…", "Los tests terminaron. Leyendo los resultados…") : L("Running the tests…", "Corriendo los tests…") + (run.started ? " " + L("since ", "desde las ") + hhmm(new Date(run.started)) : "")) + "</span>";
      btn = run.reading ? "" : '<button type="button" class="ch-b" data-a="run-cancel" data-f="run-cancel">' + L("Cancel", "Cancelar") + "</button>";
    } else {
      var fin = run.finished ? Date.parse(run.finished) : NaN;
      left = '<span class="ch-s ch-soft">' + (isNaN(fin) ? L("The tests of this change have not been run on this machine yet", "Los tests de este cambio todavía no se corrieron en esta máquina") : L("Run ", "Corridos ") + esc(dayText(fin, true).replace(/^Today|^Hoy/, L("today", "hoy")).replace(/^Yesterday|^Ayer/, L("yesterday", "ayer"))) + L(" on this machine", " en esta máquina")) + "</span>";
      btn = run.command || run.unknown ? '<button type="button" class="ch-b" data-a="run" data-f="run"' + (CONF[id] ? " disabled" : "") + ">" + label + "</button>" : '<button type="button" class="ch-b" disabled title="' + esc(say(run.why || "")) + '">' + label + "</button>";
    }
    return '<div class="ch-row ch-sp"><div class="ch-row" style="gap:6px" id="ch-filter" role="group"' + (A.cases.length ? "" : " hidden") + '></div><div class="ch-row">' + left + btn + '<span id="ch-ask">' + askHtml(A) + "</span></div></div>";
  }
  // Where the tests are written, when it is not in this change: so nobody asks twice for the same ones.
  function whereHtml(A) {
    var e = detailOf().editable || {}, o = otherBranch(), xs = ruleList(A), there = xs.filter(function (x) { return written(x.r); }), n = there.length, asks = !!o && xs.some(askable);
    if (!n && !asks) return "";
    var check = ' <button type="button" class="ch-bl" data-a="where-check" data-f="where-check">' + L("Check again", "Volver a comprobar") + "</button>";
    var go = o ? L("The agent writes in the active branch", "El agente escribe en la rama activa") + (o.current ? ", " + cmd(o.current) : "") + L(". To ask for the missing tests of this change, switch first: ", ". Para pedir los tests que le faltan a este cambio, cambiá antes de rama: ") + cmd("git switch " + o.branch) + "." : "";
    if (!n) return '<p class="ch-s ch-mid" id="ch-where">' + go + check + "</p>";
    var files = [];
    there.forEach(function (x) { x.r.elsewhere.forEach(function (t) { if (files.indexOf(t.file) < 0) files.push(t.file); }); });
    files.sort();
    return '<section class="ch-card ch-stack ch-alert" role="status" style="gap:8px"><h3>' + pl(n, "rule already has its test written, but not in this change", "rules already have their test written, but not in this change", "regla ya tiene su test escrito, pero no en este cambio", "reglas ya tienen su test escrito, pero no en este cambio") + "</h3><p>" +
      (o ? L("The tests are in your folder, with ", "Los tests están en tu carpeta, con ") + (o.current ? cmd(o.current) : L("no branch", "ninguna rama")) + L(" active. This change is of ", " activa. Este cambio es de ") + cmd(o.branch) + L(", which does not have them: that is why it goes on counting them as missing.", ", que no los tiene: por eso los sigue contando como faltantes.") :
        L("The tests are in your folder, but not in the commits of this change: that is why it goes on counting them as missing.", "Los tests están en tu carpeta, pero no en los commits de este cambio: por eso los sigue contando como faltantes.")) + "</p><p class=\"ch-s ch-mid\">" +
      (o ? L("Bring these files, and the FlowBrain pages that name them, to ", "Llevá estos archivos, y las páginas de FlowBrain que los nombran, a ") + cmd(o.branch) + L(" and run the tests there: they were written looking at the code of the other branch.", " y corré los tests ahí: se escribieron mirando el código de la otra rama.") : e.branch ? L("Commit them, with the FlowBrain pages that name them, in ", "Commitealos, con las páginas de FlowBrain que los nombran, en ") + cmd(e.branch) + L(" and, if it is a pull request, push them.", " y, si es un pull request, subilos.") : L("Commit them in this change, with the FlowBrain pages that name them.", "Commitealos en este cambio, con las páginas de FlowBrain que los nombran.")) + check + "</p>" +
      '<details class="tf" data-d="where"' + isOpen("where", false) + "><summary>" + pl(files.length, "file", "files", "archivo", "archivos") + '</summary><ul class="ch-list ch-s">' + files.map(function (f) { return "<li><code>" + esc(f) + "</code></li>"; }).join("") + "</ul></details>" + (asks ? '<p class="ch-s ch-mid" id="ch-where">' + go + "</p>" : "") + "</section>";
  }
  // The Node of the project and not the one of the terminal: with another one, a test may fail for that alone.
  function nodeText(run) {
    var n = run.node;
    if (!n) return "";
    return n.found ? '<p class="ch-s ch-mid">' + L("With Node ", "Con Node ") + esc(n.version) + (n.version === n.asked ? L(", the one the project asks for", ", el que pide el proyecto") : L("; the project asks for ", "; el proyecto pide ") + esc(n.asked)) + " (<code>" + esc(n.from) + "</code>).</p>" :
      '<p class="ch-s ch-tatt">' + L("The project asks for Node " + esc(n.asked) + " (" + esc(n.from) + ") and it is not installed: it runs with " + esc(n.version) + ". Some tests may fail only for that.", "El proyecto pide Node " + esc(n.asked) + " (" + esc(n.from) + ") y no está instalado: corre con " + esc(n.version) + ". Algún test puede fallar solo por eso.") + "</p>";
  }
  // What could not run is told apart from what fails: nothing in the code is to be fixed for it.
  function blockedHtml(A) {
    var b = A.run.blocked, e = detailOf().editable || {};
    if (!b || !b.files || A.run.status === "running") return "";
    var ps = b.packages.map(function (p) { return "<code>" + esc(p) + "</code>"; }).join(", "), one = b.packages.length === 1;
    return '<section class="ch-card ch-stack ch-alert" role="status" style="gap:8px"><h3>' + pl(b.files, "test file could not run", "test files could not run", "archivo de test no se pudo correr", "archivos de test no se pudieron correr") + "</h3><p>" + L("They need ", "Necesitan ") + ps + L(one ? ", which this branch declares and is not installed." : ", which this branch declares and are not installed.", one ? ", que esta rama declara y no está instalado." : ", que esta rama declara y no están instalados.") + " " + L("It is not an error of the code.", "No es un error del código.") + '</p><p class="ch-s ch-mid">' +
      (e.branch && e.current && e.branch !== e.current ? L("The installed packages are those of the active branch, ", "Los paquetes instalados son los de la rama activa, ") + cmd(e.current) + L(". Switch to ", ". Cambiá a ") + cmd(e.branch) + L(", install its packages and run the tests again.", ", instalá sus paquetes y volvé a correr los tests.") : L("Install the packages of this branch and run the tests again.", "Instalá los paquetes de esta rama y volvé a correr los tests.")) + "</p></section>";
  }
  // ---------- What fails, by its cause, and asking the agent to fix the code ----------
  var failuresOf = function (A) { return A.run.status === "running" ? [] : A.failures || []; };
  // Its key in the request: the same failure in another change is another one.
  var repairKey = function (f) { return CUR.id + "|" + f.key; };
  var REPAIRQ = {};
  function repairButton(f, text) {
    if (!PD || !ED || !f.repo) return "";
    var k = repairKey(f), e = detailOf().editable || {};
    REPAIRQ[k] = { type: "repair", k: k, brain: f.brain, repo: f.repo, data: { id: f.key, change: CUR.id, branch: e.branch || "", brain: f.brain, error: f.error, where: f.where || "", tests: f.tests, rules: f.rules } };
    return PD.button({ type: "repair", k: k, et: text });
  }
  // A test may fall for what others fall too: the request is for the cause.
  var failureAt = function (A, t) { return failuresOf(A).filter(function (f) { return f.tests.some(function (x) { return x.file === t.file && (t.name === null || x.name === t.name || x.name.slice(-t.name.length - 1) === " " + t.name || f.tests.length === 1 && x.name.charAt(0) === "("); }); })[0] || null; };
  function failuresHtml(A) {
    var fs = failuresOf(A), e = detailOf().editable || {};
    if (!fs.length) return "";
    var n = fs.reduce(function (t, f) { return t + f.tests.length; }, 0), able = fs.filter(function (f) { return f.repo; }), all = able.length > 0 && able.every(function (f) { return PD && PD.this("repair", repairKey(f)); }), SHOW = 3;
    var rows = fs.map(function (f) {
      var lines = f.error.split("\n"), first = lines.filter(function (l) { return l.trim(); })[0] || L("It gives no reason.", "No dice por qué."), open = !!UI.alt["f|" + f.key], shown = open ? f.tests : f.tests.filter(function (_, i) { return i < SHOW; });
      return '<li class="sp-rule ch-alt" data-spot="f|' + esc(f.key) + '"><div class="ch-row ch-sp" style="align-items:flex-start"><p class="sp-text ch-m" style="font-size:13px">' + esc(first) + "</p>" + chip("ch-bad", pl(f.tests.length, "test", "tests", "test", "tests")) + "</div>" +
        (f.where ? '<p class="ch-s ch-mid">' + L("It falls in ", "Cae en ") + "<code>" + esc(f.where) + "</code></p>" : "") +
        (f.rules.length ? '<div class="sp-ref"><span class="lbl">' + L("Rules", "Reglas") + "</span><div>" + f.rules.map(function (r) { return "<p>" + esc(r.text) + "</p>"; }).join("") + "</div></div>" : "") +
        '<ul class="ch-list ch-s">' + shown.map(function (t) { return "<li>«" + esc(t.name) + "» <code title=\"" + esc(t.file) + '">' + esc(lastOf(t.file)) + "</code></li>"; }).join("") + "</ul>" + (open && lines.length > 1 ? '<pre class="ch-pre">' + esc(f.error) + "</pre>" : "") +
        '<div class="fd-action">' + repairButton(f, L("Request the fix of the code", "Pedir que arregle el código")) + (f.tests.length > SHOW || lines.length > 1 ? '<button type="button" class="button" data-a="fail-see" data-k="' + esc(f.key) + '" data-f="' + esc("fs-" + f.key) + '" aria-expanded="' + open + '">' + (open ? L("See less", "Ver menos") : L("See the whole error", "Ver el error completo") + (f.tests.length > SHOW ? (f.tests.length === SHOW + 1 ? L(" and the other test", " y el otro test") : L(" and the other " + num(f.tests.length - SHOW) + " tests", " y los otros " + num(f.tests.length - SHOW) + " tests")) : "")) + "</button>" : "") + "</div></li>";
    }).join("");
    return '<section class="ch-card ch-stack ch-alert bad" aria-labelledby="ch-fail-t"><div class="ch-row ch-sp" style="align-items:flex-start"><div style="flex:1 1 420px"><h2 id="ch-fail-t">' + pl(n, "test fails", "tests fail", "test falla", "tests fallan") + (fs.length < n ? L(" for ", " por ") + pl(fs.length, "cause", "causes", "causa", "causas") : "") + '</h2><p class="ch-s ch-mid">' +
      L("The agent fixes the code, never the tests: if it thinks the test is what is wrong, it tells you.", "El agente arregla el código, nunca los tests: si cree que lo que está mal es el test, te lo dice.") + (PD && e.branch && !e.ok ? " " + L("To send it, switch to its branch: ", "Para mandarlo, activá su rama: ") + cmd("git switch " + e.branch) : "") + "</p></div>" +
      (PD && ED && able.length > 1 ? '<button type="button" class="ch-b pri" data-a="repair-all" data-f="repair-all" aria-pressed="' + all + '">' + (all ? L("The " + num(able.length) + " are in the request", "Las " + num(able.length) + " están en el pedido") : L("Request the fix of the " + num(able.length) + " causes", "Pedir que arregle las " + num(able.length) + " causas")) + "</button>" : "") + '</div><ul class="list">' + rows + "</ul></section>";
  }
  if (PD && PD.register) PD.register("repair", {
    get name() { return L("Failing tests", "Tests que fallan"); },
    unit: ["failure", "failures", "fallo", "fallos"],
    root: root,
    keys: function (k) { return [k]; },
    items: function (k) { return REPAIRQ[k] ? [REPAIRQ[k]] : PD.items ? PD.items("repair").filter(function (it) { return it.k === k; }) : []; },
    repaint: function () {},
    summary: function (its) { var bs = []; its.forEach(function (it) { if (bs.indexOf(it.data.branch) < 0) bs.push(it.data.branch); }); return [L("It fixes the code in your folder, without committing. Branch: ", "Arregla el código en tu carpeta, sin commitear. Rama: ") + bs.join(", ")]; },
    cost: function (mo) { return typeof mo.costByRuleUsd === "number" ? mo.costByRuleUsd : null; },
    run: function (its) { return { type: "repair", items: its.map(function (it) { return { change: it.data.change, key: it.data.id }; }) }; },
    md: { file: "failing-tests.md", text: function (its) {
      var tick = String.fromCharCode(96), fence = tick + tick + tick + tick;
      return ["Fix the product's code so that these tests pass. Do not edit tests, helpers or snapshots: if the test is what is wrong, or it fails because of the environment, say so instead. Run them again, and do not commit: a person reviews the changes.", ""].concat(its.map(function (it) {
        var d = it.data;
        return ["## " + (d.where || d.tests[0].file) + " (branch " + d.branch + ")", "", "Tests that fail for this:"].concat(d.tests.map(function (t) { return "- " + t.file + "::" + t.name; }), d.rules.length ? ["", "The rules they verify:"].concat(d.rules.map(function (r) { return "- " + r.text; })) : [], ["", fence, d.error, fence, ""]).join("\n");
      })).join("\n");
    } },
    key: function (it) { return it.data.id; },
    batch: { list: "repairs", key: function (x) { return x.id; } },
    tracking: { asking: function (n) { return L("Fixing " + plural(n, "failure", "failures"), "Arreglando " + plural(n, "fallo", "fallos")); } },
    card: function (it) {
      var d = it.data;
      return '<p class="sp-text ch-m">' + esc(d.error.split("\n")[0]) + "</p><small>" + pl(d.tests.length, "test", "tests", "test", "tests") + (d.where ? " · <code>" + esc(d.where) + "</code>" : "") + '</small><div class="chips"><span class="chip" title="' + esc(L("Branch", "Rama")) + '">' + esc(d.branch) + '</span><span class="chip sp-brain">' + esc(d.brain) + "</span></div>";
    }
  });
  // How the tests run, when the project's profile says it: a command a model wrote runs only if a person approved it here.
  var enginesOf = function (run) { return run.engines || []; };
  var toApprove = function (run) { return enginesOf(run).filter(function (e) { return !e.approved; }); };
  function enginesHtml(run) {
    return enginesOf(run).map(function (e) {
      return '<p class="ch-s ch-mid">' + L("With ", "Con ") + "<b>" + esc(e.name) + "</b> (" + esc(e.repo) + "). " + (e.tried ? '<span class="ch-tok">' + L("It worked here ", "Funcionó acá ") + esc(whenShort(e.tried.date)) + ".</span>" : '<span class="ch-tatt">' + L("Not verified yet: it was never run on this machine.", "Sin verificar: todavía no se corrió en esta máquina.") + "</span>") +
        (e.needs.length ? " " + L("It needs: ", "Necesita: ") + esc(e.needs.join(", ")) + "." : "") + "</p>";
    }).join("");
  }
  // Nobody knows how they run: the agent finds it out from the repo and writes it in the profile. It never runs anything.
  var ENGINE = {};
  var engineJob = function () { var id = ENGINE[CUR.id], js = PD && PD.jobs ? PD.jobs() : [], out = null; js.forEach(function (t) { if (t.type === "engine" && (t.id === id || PD.live(t))) out = t; }); return out; };
  function unknownHtml(run) {
    var t = engineJob(), on = t && PD.live(t), agent = ED && PD && PD.agent;
    return '<section class="ch-card ch-stack ch-alert" role="alert" style="gap:8px"><h3>' + L("FlowBrain does not know how to run these tests", "FlowBrain no sabe cómo correr estos tests") + '</h3><p class="ch-mid">' + esc(say(run.why || "")) + "</p>" +
      (!run.unknown ? "" : '<p class="ch-s ch-mid">' + L("An agent can read the repository (its manifests, its CI, its README) and write in the project's profile with what they run, in any language. It does not run them: you approve the command first.", "Un agente puede leer el repositorio (sus manifiestos, su CI, su README) y escribir en el perfil del proyecto con qué se corren, en cualquier lenguaje. No los corre: antes aprobás vos el comando.") + "</p>") +
      (t && !on ? '<p class="ch-s ' + (t.status === "finished" ? "ch-mid" : "ch-tbad") + '">' + (t.status === "finished" ? L("The agent finished and there is still no command that works for these files. It said: ", "El agente terminó y todavía no hay un comando que sirva para estos archivos. Dijo: ") + esc(t.result || "") : L("The agent could not finish: ", "El agente no pudo terminar: ") + esc(PD.said ? PD.said(t.error || "") : t.error || "")) + "</p>" : "") +
      '<div class="ch-row">' + (on ? '<span role="status"><span class="ch-spin" aria-hidden="true"></span> ' + L("The agent is finding it out…", "El agente lo está averiguando…") + "</span>" : run.unknown && agent ? '<button type="button" class="ch-b pri" data-a="engine" data-f="engine">' + L("Ask the agent to find it out", "Pedirle al agente que lo averigüe") + "</button>" : "") +
      '<button type="button" class="ch-b" data-a="run-no" data-f="run-no">' + L("Close", "Cerrar") + "</button></div>" + (run.unknown ? '<p class="ch-s ch-soft">' + L("Or write it by hand, in ", "O escribilo a mano, en ") + cmd("review.commands") + L(" of flowbrain.yaml.", " de flowbrain.yaml.") + "</p>" : "") + "</section>";
  }
  function confirmHtml(A) {
    var run = A.run, c = detailOf().change, fresh = toApprove(run);
    if (!CONF[CUR.id] || run.status === "running") return "";
    if (!run.command) return unknownHtml(run);
    return '<section class="ch-card ch-stack" style="border-color:var(--attention-border)" role="alertdialog" aria-label="' + esc(L("Confirm running the tests", "Confirmar correr los tests")) + '"><h3>' + L("Run the tests of this change?", "¿Correr los tests de este cambio?") + "</h3>" +
      "<p>" + L("This runs code of the branch " , "Esto corre código de la rama ") + "<b>" + esc(c.branch || c.head) + "</b>" + L(" on this machine, with your permissions: the tests, and whatever scripts they call, can do anything your user can.", " en esta máquina, con tus permisos: los tests, y los scripts que llamen, pueden hacer todo lo que puede tu usuario.") + "</p>" +
      (fresh.length ? '<p class="ch-tatt">' + L("An agent wrote this command when it analyzed the project, and nobody approved it on this machine yet. Read it: if you run it, it stays approved until it changes.", "Este comando lo escribió un agente al analizar el proyecto, y todavía nadie lo aprobó en esta máquina. Leelo: si lo corrés, queda aprobado hasta que cambie.") + "</p>" : "") +
      '<p class="ch-s ch-mid">' + L("Command: ", "Comando: ") + cmd(run.command) + "</p><p class=\"ch-s ch-mid\">" + L("Folder: ", "Carpeta: ") + cmd(run.folder || "") + "</p>" + enginesHtml(run) + nodeText(run) + '<div class="ch-row"><button type="button" class="ch-b pri" data-a="run-go" data-f="run-go">' + (fresh.length ? L("Approve and run", "Aprobar y correr") : L("Run", "Correr")) + '</button><button type="button" class="ch-b" data-a="run-no" data-f="run-no">' + L("Cancel", "Cancelar") + "</button></div></section>";
  }
  function filterHtml(A) {
    var xs = ruleList(A), miss = xs.filter(function (x) { return x.r.missing; }).length, alt = alteredOf(A).length, f = filterOf(A);
    return (alt ? '<button type="button" class="ch-b' + (f === "altered" ? " on" : "") + '" data-a="tfilter" data-k="altered" aria-pressed="' + (f === "altered") + '">' + L("Existing tests altered", "Tests existentes alterados") + ' <span class="ch-soft">' + num(alt) + "</span></button>" : "") + '<button type="button" class="ch-b' + (f === "all" ? " on" : "") + '" data-a="tfilter" data-k="all" aria-pressed="' + (f === "all") + '">' + L("All the rules", "Todas las reglas") + ' <span class="ch-soft">' + num(xs.length) + '</span></button><button type="button" class="ch-b' + (f === "missing" ? " on" : "") + '" data-a="tfilter" data-k="missing" aria-pressed="' + (f === "missing") + '">' + L("Missing a test", "Falta testear") + ' <span class="ch-soft">' + num(miss) + "</span></button>";
  }
  function meter(title, big, color, pct, tail, mark) {
    return '<div class="ch-card ch-stack" style="flex:1 1 260px;gap:8px"><div class="ch-row ch-sp"><span style="font-weight:600">' + title + '</span><span class="ch-big" style="color:' + color + '">' + big + '</span></div><div class="ch-bar" aria-hidden="true"><i style="width:' + Math.max(0, Math.min(100, pct)) + "%;background:" + color + '"></i>' + (mark != null ? '<span style="left:' + mark + '%"></span>' : "") + '</div><span class="ch-s ch-mid">' + tail + "</span></div>";
  }
  // ---------- What the change means for the product ----------
  function meaningHtml(A) {
    var d = detailOf(), code = d.files.filter(function (f) { return f.kind === "product"; }), tests = d.files.filter(function (f) { return f.kind === "test"; }).length, other = d.files.length - code.length - tests;
    var changed = A.cases.filter(function (c) { return c.how === "changed"; }), title, body = "", tone = "";
    if (!code.length) {
      title = L("It does not change what the product does", "No cambia lo que hace el producto");
      body = L("No product code changes: ", "No cambia código del producto: ") + [tests ? pl(tests, "test file", "test files", "archivo de test", "archivos de test") : "", other ? pl(other, "file of configuration, documents or dependencies", "files of configuration, documents or dependencies", "archivo de configuración, documentos o dependencias", "archivos de configuración, documentos o dependencias") : ""].filter(Boolean).join(L(" and ", " y ")) + ".";
      tone = " ok";
    } else if (changed.length) {
      title = changed.length > 3 ? L("It changes " + num(changed.length) + " use cases", "Cambia " + num(changed.length) + " casos de uso") : L("It changes: ", "Cambia: ") + changed.map(caseTitle).join(" · ");
      body = L("Its rules and tests are under Tests.", "Sus reglas y tests están en Pruebas.");
    } else {
      title = L("It touches product code that no use case describes", "Toca código del producto que ningún caso de uso describe");
      body = pl(code.length, "product file", "product files", "archivo del producto", "archivos del producto") + ".";
    }
    var ask = "";
    var undescribed = code.length && (A.withoutCase.length || !changed.length);
    if (undescribed) {
      if (A.withoutCase.length && changed.length) body += " " + pl(A.withoutCase.length, "file that changes is not described yet.", "files that change are not described yet.", "archivo que cambia todavía no está descripto.", "archivos que cambian todavía no están descriptos.");
      var e = d.editable || {};
      if (PD && ED) ask = e.ok ? '<div class="fd-action"><button type="button" class="ch-b pri" data-a="describe" data-f="describe">' + L("Describe what it adds", "Describir lo que agrega") + "</button><small>" + L("The agent writes the use cases and rules in the project's pages, for you to review.", "El agente escribe los casos de uso y las reglas en las páginas del proyecto, para que las revises.") + "</small></div>"
        : '<p class="ch-s ch-soft">' + (e.branch ? L("To describe what it adds, switch your folder to ", "Para describir lo que agrega, pasá tu carpeta a ") + cmd(e.branch) + "." : L("It has no branch: it can't be described from here.", "No tiene rama: desde acá no se puede describir.")) + "</p>";
      if (UI.descMsg) ask += '<p class="fd-msg' + (UI.descMsg.error ? " error" : "") + '" role="status">' + esc(UI.descMsg.text) + "</p>";
    }
    return '<section class="ch-card ch-stack ch-mean' + tone + '" style="gap:8px"><h2>' + esc(title) + '</h2><p class="ch-mid">' + body + "</p>" + ask + "</section>";
  }
  function sustainedHtml(A) {
    var cs = A.sustained || [];
    if (!cs.length) return "";
    var n = cs.reduce(function (t, c) { return t + c.rules.length; }, 0);
    return '<section class="ch-card ch-stack"><h2>' + pl(n, "rule held by the tests this change touches", "rules held by the tests this change touches", "regla que sostienen los tests tocados", "reglas que sostienen los tests tocados") + '</h2><p class="ch-s ch-mid">' + L("The rule does not change: its test file does. Run the tests to see that it still holds.", "La regla no cambia: cambia el archivo de su test. Corré los tests para ver que sigue valiendo.") + "</p>" +
      cs.map(function (c) { return '<div class="ch-stack" style="gap:4px"><h3>' + esc(caseTitle(c)) + "</h3><small>" + esc(c.feature.name) + '</small><ul class="list">' + c.rules.map(function (r) { return ruleHtml(ruleOf(c, r), A); }).join("") + "</ul></div>"; }).join("") + "</section>";
  }
  // A test file opens into its tests, each with its code, and the code it validates.
  function testFileHtml(t, A, i) {
    var STAT = { added: L("New", "Nuevo"), modified: L("Modified", "Modificado"), deleted: L("Deleted", "Eliminado"), renamed: L("Renamed", "Renombrado") };
    var cs = t.cases.map(function (id) { var c = null; A.cases.forEach(function (x) { if (x.id === id) c = x; }); return c ? '<a class="ch-s" href="' + link("tests", { "case": id }) + '">' + esc(caseTitle(c)) + "</a>" : ""; }).join(" ");
    var head = '<span class="ch-m">' + esc(t.path) + "</span> " + chip("", esc(STAT[t.status] || t.status)) + " " + cs;
    if (t.status === "deleted") return '<div class="ch-row ch-s" style="border-top:1px solid var(--border);padding-top:8px">' + head + "</div>";
    var block = function (o) { var h = blockButton(o); return [h, blockBox(o)]; };
    // Each test reads as a rule: what it says, the code that fulfills it and the test that verifies it, each opening in its place.
    var covers = function (j) {
      var buttons = "", boxes = "";
      (t.covers || []).forEach(function (c, n) {
        var x = block({ k: "cv|" + i + "|" + j + "|" + n, path: c.path, line: c.line, mark: c.line, label: "<code>" + esc(lastOf(c.path)) + "</code>" });
        buttons += '<span title="' + esc(c.path + " · " + (c.by === "rule" ? L("a rule names it", "lo nombra una regla") : L("the test file imports it", "lo importa el archivo de test"))) + '">' + x[0] + "</span> ";
        boxes += x[1];
      });
      return buttons ? buttons + boxes : '<span class="ch-soft">' + L("No code file could be told: no rule names one and the test imports none of the repo without mocking it.", "No se pudo saber qué archivo: ninguna regla nombra uno y el test no importa ninguno del repo sin simularlo.") + "</span>";
    };
    var tests = (t.tests || []).map(function (x, j) {
      var res = x.result && x.result !== "not_run" ? RESULT[x.result] : null;
      var mark = x.result === "failed" ? '<span class="sp-wrong" aria-hidden="true">✘</span> ' : x.result === "passed" ? '<span class="sp-well" aria-hidden="true">✔</span> ' : "";
      var v = block({ k: "tf|" + i + "|" + j, path: t.path, line: x.line, name: true, label: "<code>" + esc(lastOf(t.path)) + "</code>" });
      return '<li class="sp-rule"><p class="sp-text">' + mark + esc(x.name) + (res ? ' <span class="ch-res ' + esc(x.result) + '">' + esc(L(res[0], res[1])) + "</span>" : "") + "</p>" +
        '<div class="sp-ref"><span class="lbl">' + L("Fulfilled by", "Lo cumple") + "</span><div>" + covers(j) + "</div></div>" +
        '<div class="sp-ref"><span class="lbl">' + L("Verified by", "Lo verifica") + "</span><div>" + v[0] + (x.error ? '<pre class="ch-pre">' + esc(x.error) + "</pre>" : "") + v[1] + "</div></div></li>";
    }).join("");
    var whole = block({ k: "tf|" + i + "|all", path: t.path, line: null, label: L("See the whole file", "Ver el archivo entero") });
    var k = "tf|" + i;
    // A file with no test the index can tell still says what it validates.
    var none = tests ? "" : '<div class="sp-ref"><span class="lbl">' + L("Fulfilled by", "Lo cumple") + "</span><div>" + covers("all") + "</div></div>";
    return '<details class="tf ch-s" data-d="' + esc(k) + '"' + isOpen(k, false) + ' style="border-top:1px solid var(--border);padding-top:8px"><summary>' + head + (t.tests && t.tests.length ? ' <span class="ch-soft">' + pl(t.tests.length, "test", "tests", "test", "tests") + "</span>" : "") + "</summary>" +
      (tests ? '<ul class="list">' + tests + "</ul>" : "") + none + "<div>" + whole[0] + whole[1] + "</div></details>";
  }

  function testsHtml() {
    return withAnalysis(function (A) {
      var cov = A.coverage, ch = cov.changed, xs = ruleList(A), miss = xs.filter(function (x) { return x.r.missing; }).length, run = A.run;
      var pct = ch && ch.total ? Math.floor(ch.covered * 100 / ch.total) : null, okCov = pct !== null && pct >= cov.minimum;
      var repo = cov.repo && cov.repo.total ? L(" The whole repository: ", " Todo el repositorio: ") + num(Math.floor(cov.repo.covered * 100 / cov.repo.total)) + " %." : "";
      var src = cov.source ? ' <span class="ch-soft">' + L("Report: ", "Informe: ") + (cov.source.kind === "run" ? L("from a run here", "de una corrida acá") : esc(cov.source.path)) + ".</span>" : "";
      var c1 = meter(L("Coverage of what changed", "Cobertura de lo que cambió"), pct === null ? "—" : num(pct) + " %", pct === null ? "var(--soft)" : okCov ? "var(--good)" : "var(--attention)", pct || 0,
        ch ? (ch.total ? L(num(ch.covered) + " of " + num(ch.total) + " lines. The minimum is " + num(cov.minimum) + " %.", num(ch.covered) + " de " + num(ch.total) + " líneas. El mínimo es " + num(cov.minimum) + " %.") : L("The change adds no lines that can be covered.", "El cambio no agrega líneas que se puedan cubrir.")) + repo + src : esc(L("No data: ", "Sin dato: ") + say(cov.why || "")) + repo, pct === null ? null : cov.minimum);
      var withTest = xs.length - miss;
      var c2 = meter(L("Rules with a test", "Reglas con test"), xs.length ? num(withTest) + L(" of ", " de ") + num(xs.length) : "—", !xs.length ? "var(--soft)" : miss ? "var(--attention)" : "var(--good)", xs.length ? withTest * 100 / xs.length : 0, xs.length ? (miss ? L("Missing " + num(miss) + " to be able to approve.", "Faltan " + num(miss) + " para poder aprobar.") : L("Every rule has a test or is tested by hand.", "Todas las reglas tienen test o se prueban a mano.")) : (A.sustained || []).length ? L("The change does not touch any rule: below, the ones its tests hold.", "El cambio no toca ninguna regla: abajo, las que sostienen sus tests.") : L("No use case reaches this code.", "Ningún caso de uso llega a este código."), null);
      var tot = run.passed + run.failed, uniq = {}, isNew = 0, old = 0;
      xs.forEach(function (x) { x.r.tests.forEach(function (t) { var k = t.file + "|" + t.name; if (!uniq[k]) { uniq[k] = 1; if (t.change === "added") isNew++; else old++; } }); });
      var c3 = meter(L("Tests that pass", "Tests que pasan"), run.status === "never" || !tot ? "—" : num(run.passed) + L(" of ", " de ") + num(tot), run.status === "never" || !tot ? "var(--soft)" : run.failed ? "var(--bad)" : "var(--good)", tot ? run.passed * 100 / tot : 0,
        run.status === "never" ? L("They were not run yet.", "Todavía no se corrieron.") : isNew || old ? L(num(isNew) + " new in this change and " + num(old) + " that already existed.", num(isNew) + " nuevos en este cambio y " + num(old) + " que ya existían.") : (run.skipped ? pl(run.skipped, "skipped", "skipped", "saltado", "saltados") + "." : ""), null);
      var one = caseInView(A), altered = filterOf(A) === "altered" && alteredOf(A).length > 0;
      var cases = altered ? alteredView(A) : casesInView(A).map(function (c) { return caseHtml(c, A, !!one); }).join("");
      var noCase = A.withoutCase.length ? '<section class="ch-card ch-stack"><h2>' + L("Code in no use case", "Código sin caso de uso") + '</h2><p class="ch-s ch-mid">' + L("This changed, but no rule cites it or reaches it.", "Esto cambió, pero ninguna regla lo cita ni lo alcanza.") + "</p>" + A.withoutCase.map(function (w) {
        return '<div class="ch-row ch-s" style="border-top:1px solid var(--border);padding-top:8px"><a class="ch-m" href="' + link("code", { file: w.path }) + '">' + esc(w.path) + "</a>" + (w.feature ? '<span class="ch-soft">' + esc(w.feature.name) + "</span>" : "") + (w.symbols.length ? '<span class="ch-m ch-mid">' + esc(w.symbols.join(", ")) + "</span>" : "") + "</div>";
      }).join("") + "</section>" : detailOf().files.some(function (f) { return f.kind === "product"; }) ? '<p class="ch-s ch-soft">' + L("All the code that changed belongs to a use case.", "Todo el código que cambió pertenece a algún caso de uso.") + "</p>" : "";
      var tfs = '<section class="ch-card ch-stack"><h2>' + L("Test files of the change", "Archivos de test del cambio") + "</h2>" + (A.testFiles.length ? A.testFiles.map(function (t, i) { return testFileHtml(t, A, i); }).join("") : '<p class="ch-s ch-soft">' + L("The change does not add or modify test files.", "El cambio no agrega ni modifica archivos de test.") + "</p>") + "</section>";
      // With one case in view, the figures of the whole change, its other code and its test files are left for "all the tests".
      var top = one ? '<div class="ch-row ch-sp"><p class="ch-mid">' + L("Only the tests of this use case.", "Solo las pruebas de este caso de uso.") + '</p><a class="ch-b" href="' + link("tests") + '">' + L("See all the tests of the change", "Ver todas las pruebas del cambio") + "</a></div>" : '<div class="ch-two" style="align-items:stretch">' + c1 + c2 + c3 + "</div>";
      var out = (one ? "" : meaningHtml(A) + alteredCard(A)) + (altered && !one ? "" : top) + runBar(A) + confirmHtml(A) + whereHtml(A) + blockedHtml(A) + (one ? "" : failuresHtml(A)) +
        (UI.runErr ? '<div class="ch-err" role="alert">' + esc(UI.runErr) + "</div>" : "") +
        (run.status === "failed" || (run.output && run.status !== "running") ? '<section class="ch-card ch-stack"><h3>' + L("What the run said", "Lo que dijo la corrida") + "</h3>" + (run.why ? '<p class="ch-s ch-mid">' + esc(say(run.why)) + "</p>" : "") + '<pre class="ch-pre">' + esc(run.output || "") + "</pre></section>" : "");
      return out + (cases || (!one && (A.sustained || []).length ? "" : '<p class="ch-card ch-mid">' + (A.cases.length ? L("No rule is missing a test.", "A ninguna regla le falta test.") : L("No use case reaches this code, so there are no rules to test.", "Ningún caso de uso llega a este código, así que no hay reglas para testear.")) + "</p>")) + (one ? "" : (altered ? "" : sustainedHtml(A) + noCase) + tfs);
    });
  }
  function paintFilter() { var A = anaOf(); if (A && ruleList(A).length) { setPart("ch-filter", filterHtml(A)); setPart("ch-ask", askHtml(A)); } }

  // ---------- Trace ----------
  // The pieces whose trace can be drawn: the endpoints and screens of the case in view, or of the whole change, the ones it changes first.
  function traces(A) {
    var known = window.viewerBrain.byId || {}, by = {}, out = [], changed = {};
    A.map.nodes.forEach(function (n) { by[n.id] = n; if (n.state !== "affected") changed[n.id] = true; });
    var add = function (id) { if (!id || !known[id] || out.some(function (x) { return x.id === id; })) return; var t = known[id].t; if (t === "endpoint" || t === "screen") out.push({ id: id, t: t, n: known[id].n, on: !!changed[id], steps: 0 }); };
    A.map.cases.forEach(function (c) { if (UI.caseSel && c.id !== UI.caseSel) return; c.paths.forEach(function (p) {
      add(p.endpoint); (p.from || []).forEach(function (f) { f.forEach(function (s) { add(s.id); }); });
      var n = 0; (p.entry || []).concat.apply(p.entry || [], (p.branches || []).map(function (b) { return b.steps; })).forEach(function (s) { if (changed[s.id]) n++; });
      out.forEach(function (x) { if (x.id === p.endpoint) x.steps = Math.max(x.steps, n); });
    }); });
    if (!UI.caseSel) A.map.nodes.forEach(function (n) { add(n.id); });
    return out.sort(function (a, b) { return (b.on ? 1 : 0) - (a.on ? 1 : 0) || b.steps - a.steps || (a.t === b.t ? 0 : a.t === "endpoint" ? -1 : 1); });
  }
  function traceNow() { var A = anaOf(), xs = A ? traces(A) : []; return xs.some(function (x) { return x.id === UI.trace; }) ? UI.trace : xs.length ? xs[0].id : ""; }
  var diagramOn = function (A) { return !!window.viewerBrain.embed && UI.mapView !== "paths" && traces(A).length > 0; };
  function traceBarHtml(A) {
    var can = !!window.viewerBrain.embed && traces(A).length > 0, on = diagramOn(A), xs = traces(A), now = traceNow();
    var opts = function (t, label) { var ys = xs.filter(function (x) { return x.t === t; }); return ys.length ? '<optgroup label="' + esc(label) + '">' + ys.map(function (x) { return '<option value="' + esc(x.id) + '"' + (x.id === now ? " selected" : "") + ">" + esc(x.n) + (x.on ? " · " + L("changes", "cambia") : "") + "</option>"; }).join("") + "</optgroup>" : ""; };
    return '<div class="ch-row ch-sp"><div class="ch-row" style="flex:1 1 420px;min-width:0">' + (on ? '<label for="ch-trace-of">' + L("Trace of", "Recorrido de") + '</label><select id="ch-trace-of" class="ch-sel" data-f="trace-of">' + opts("endpoint", "Endpoints") + opts("screen", L("Screens", "Pantallas")) + "</select>" : "") + '</div><div class="ch-row" style="gap:8px">' +
      (can ? '<button type="button" class="ch-b' + (on ? " on" : "") + '" data-a="mapview" data-k="diagram" data-f="view-d" aria-pressed="' + on + '">' + L("2D diagram", "Diagrama 2D") + '</button><button type="button" class="ch-b' + (on ? "" : " on") + '" data-a="mapview" data-k="paths" data-f="view-p" aria-pressed="' + !on + '">' + L("Step by step", "Paso por paso") + "</button>" : "") +
      (on ? '<button type="button" class="ch-b" data-a="bigtrace">' + L("Full size", "Ver en grande") + "</button>" : "") + "</div></div>" +
      (on ? '<p class="ch-s ch-mid">' + (UI.caseSel ? L("Only what this use case goes through. ", "Solo lo que recorre este caso de uso. ") : "") + L("Hover a piece to see where the information comes in and how far it goes. What this change touches carries the “Changes” mark. It is drawn with the last index: what is new in this branch is in “Step by step”.", "Pasá el mouse por una pieza para ver por dónde entra y hasta dónde llega la información. Lo que toca este cambio lleva la marca «Cambia». Se dibuja con el último índice: lo nuevo de esta rama está en «Paso por paso».") + "</p>" : "");
  }
  function mapHtml() {
    return withAnalysis(function (A) {
      if (diagramOn(A)) return '<div class="ch-col" style="gap:12px" id="ch-tracebar"></div><div id="ch-trace" class="solo-box"></div>';
      return '<div class="ch-col" style="gap:12px" id="ch-tracebar"></div>' + pathsHtml();
    });
  }
  function pathsHtml() {
      return '<div class="ch-mlay"><nav class="ch-mlist" id="ch-maplist" aria-label="' + esc(L("Use cases", "Casos de uso")) + '"></nav><div class="ch-col" style="gap:16px"><div class="ch-col" style="gap:16px" id="ch-mapmain"></div><div id="ch-mapdet" class="ch-mstick"></div><div id="ch-maprest"></div></div></div>';
  }
  function paintMap() {
    var A = anaOf();
    if (!A) return;
    var box = elem("ch-trace"), bar = window.viewerBrain.embed ? traceBarHtml(A) : "";
    if (bar) keep(function () { setPart("ch-tracebar", bar); });
    if (bar && box && diagramOn(A)) {
      var touched = {}, now = traceNow();
      A.map.nodes.forEach(function (n) { if (n.state !== "affected") touched[n.id] = true; });
      if (!window.viewerBrain.embed(box, { mode: "solo", id: now, marks: function (n) { return !!touched[n.id]; } }))
        box.innerHTML = '<p class="ch-mid" style="padding:18px">' + L("This piece is not in the index, so its diagram can't be drawn. “Step by step” shows it.", "Esta pieza no está en el índice, así que no se puede dibujar su diagrama. «Paso por paso» la muestra.") + "</p>";
      return;
    }
    if (!window.changesMap || !elem("ch-mapmain")) return;
    keep(function () { window.changesMap.paint(A, UI, { num: num, L: L, esc: esc, elem: elem, caseTitle: caseTitle, href: href, isPr: isPr() }); });
  }

  // ---------- Painting the detail ----------
  var sigOf = function () {
    var a = ANA[CUR.id], r = a && a.status === "done" ? a.analysis.run : null;
    return [CUR.id, CUR.tab, DET[CUR.id] && DET[CUR.id].data ? "d" : DET[CUR.id] && DET[CUR.id].error ? "e" : "", a ? a.status + (a.stage || "") + (a.error || "") : "", r && (CUR.tab === "tests" || CUR.tab === "summary") ? r.status + r.passed + r.failed + r.skipped + (r.reading ? "r" : "") : r ? r.status : "", r ? (r.command || "") + enginesOf(r).map(function (e) { return e.hash + e.approved + (e.tried ? e.tried.date : ""); }).join() : "", CONF[CUR.id] ? "c" : ""].join("|");
  };
  function bodyHtml() {
    var d = detailOf();
    if (!d) return "";
    if (CUR.tab === "code") return codeShell();
    if (CUR.tab === "tests") return testsHtml();
    if (CUR.tab === "map") return mapHtml();
    return summaryHtml();
  }
  function paintBody() {
    SIG = sigOf();
    if (CUR.tab !== "code" && IO && IO.disconnect) { IO.disconnect(); IO = null; }
    // The 2D diagram is the map itself, moved here: it goes back to its place before this is painted again.
    if (window.viewerBrain.release && elem("ch-trace")) window.viewerBrain.release();
    setPart("ch-casebar", caseBarHtml());
    setPart("ch-body", bodyHtml());
    placeTip();
    if (!detailOf()) return;
    if (CUR.tab === "code") paintCode();
    else if (CUR.tab === "tests") { paintFilter(); tryWant(); }
    else if (CUR.tab === "map") paintMap();
  }
  function paintDetail() { setPart("ch-head", headHtml()); setPart("ch-tabs", tabsHtml()); paintBody(); }
  function paintDetailShell() {
    root.innerHTML = '<div id="ch-head"></div><nav class="ch-tabs" id="ch-tabs" aria-label="' + esc(L("Change detail", "Detalle del cambio")) + '"></nav><div class="ch-row" id="ch-casebar"></div><div class="ch-col" id="ch-body"></div>';
    paintDetail();
  }
  var showing = function () { return MODE === "detail" && CUR && visible(); };
  function loadDetail() {
    var id = CUR.id, e = DET[id];
    if (e && e.data) return;
    if (e && e.loading) return;
    DET[id] = { loading: true };
    call("/api/changes/detail?id=" + enc(id)).then(function (j) { DET[id] = { data: j }; if (showing() && CUR.id === id) { paintDetail(); applyFileParam(); } }, function (er) { DET[id] = { error: er.message }; if (showing() && CUR.id === id) paintDetail(); });
  }
  var live = function (a) { return !!a && (a.status === "queued" || a.status === "working" || (a.status === "done" && a.analysis.run.status === "running")); };
  // A question that gets lost while something runs is asked again: the answer is still on its way.
  var LOST = 0;
  function loadAnalysis() {
    var id = CUR.id;
    call("/api/changes/analysis?id=" + enc(id)).then(function (a) { LOST = 0; ANA[id] = a; onAnalysis(id); }, function (er) {
      if (live(ANA[id]) && LOST < 5) { LOST++; onAnalysis(id); return; }
      LOST = 0; ANA[id] = { status: "failed", error: er.message }; onAnalysis(id);
    });
  }
  function onAnalysis(id) {
    if (!showing() || CUR.id !== id) return;
    if (sigOf() !== SIG) { setPart("ch-tabs", tabsHtml()); paintBody(); }
    clearTimeout(TD);
    if (live(ANA[id])) TD = setTimeout(function () { if (showing() && CUR.id === id) loadAnalysis(); }, 1500);
  }
  function applyParams(h) {
    UI.caseSel = ""; UI.mapCase = null; UI.mapOpen = {}; UI.mapWay = {}; UI.mapMore = false; UI.mapSel = ""; UI.fileParam = h.q.file || "";
    if (h.q["case"]) { UI.caseSel = h.q["case"]; UI.mapCase = h.q["case"]; UI.filter = "all"; }
    if (h.q.show === "altered") UI.filter = "altered";
  }
  function applyFileParam() {
    if (!UI.fileParam || CUR.tab !== "code" || !detailOf()) return;
    var d = detailOf(), i = -1;
    d.files.forEach(function (f, k) { if (f.path === UI.fileParam) i = k; });
    if (i < 0) return;
    UI.opened[UI.fileParam] = true;
    UI.fileParam = "";
    paintFile(i); wantDiff(i);
    var e = elem("ch-f-" + i);
    if (e && e.scrollIntoView) e.scrollIntoView();
  }

  // ---------- Actions ----------
  function post(path, body, id) {
    return call(path, body).then(function (r) { return r; }, function (e) { UI.runErr = e.message; if (showing() && CUR.id === id) paintBody(); throw e; });
  }
  function act(a, k, b) {
    if (a === "repo") { var r = LIST && LIST.repos[Number(k)]; if (r) { OPENREPO[r.id] = !OPENREPO[r.id]; paintListParts(); } return; }
    if (a === "bb-save" || a === "bb-forget") return saveToken(a === "bb-forget");
    if (a === "state") { FS = FS === k ? "" : k; paintListFilters(); return; }
    if (a === "kind") { FK = k; paintListFilters(); return; }
    if (a === "clear") { FS = ""; FK = ""; FQ = ""; FR = ""; var q = elem("ch-q"); if (q) q.value = ""; var sel = elem("ch-repo"); if (sel) sel.value = ""; paintListFilters(); return; }
    if (a === "refresh") { loadList(true); return; }
    if (a === "retry-list") { loadList(false); return; }
    if (a === "open") { if (window.location) window.location.hash = href("summary", null, k); return; }
    if (MODE !== "detail" || !CUR) return;
    var id = CUR.id, d = detailOf();
    if (a === "retry-detail") { delete DET[id]; paintDetail(); loadDetail(); return; }
    if (a === "reanalyze") { ANA[id] = { status: "queued", stage: "wait" }; paintBody(); setPart("ch-tabs", tabsHtml()); post("/api/changes/reanalyze", { id: id }, id).then(function (r) { ANA[id] = r; onAnalysis(id); }, function (er) { ANA[id] = { status: "failed", error: er.message }; onAnalysis(id); }); return; }
    if (a === "only-tests") { UI.onlyTests = !UI.onlyTests; paintCode(); return; }
    if (a === "unc") { UI.unc = CUR.tab === "code" ? !UI.unc : true; if (CUR.tab === "code") paintCode(); return; }
    if (a === "casesel") { UI.caseSel = k; setPart("ch-casebar", caseBarHtml()); paintCode(); return; }
    if (a === "mapview") { UI.mapView = k; paintBody(); return; }
    if (a === "bigtrace") { var tg = traceNow(); if (tg && window.shellBrain) window.shellBrain.big(tg, detailOf().change.title || detailOf().change.branch); return; }
    if (a === "split") { SPLIT = k === "1"; put(KEY_SPLIT, k); paintCode(); return; }
    if (a === "goto") { var e = elem("ch-f-" + k); if (e && e.scrollIntoView) e.scrollIntoView(); return; }
    if (a === "seen") { var f = d.files[Number(k)]; setSeen(f.path, !isSeen(f.path)); delete UI.opened[f.path]; paintFile(Number(k)); setPart("ch-tree", treeHtml()); if (!isSeen(f.path)) wantDiff(Number(k)); return; }
    if (a === "open-file") { var g = d.files[Number(k)]; UI.opened[g.path] = true; paintFile(Number(k)); wantDiff(Number(k)); return; }
    if (a === "full") { var h = d.files[Number(k)]; UI.full[h.path] = !UI.full[h.path]; UI.opened[h.path] = true; paintFile(Number(k)); wantDiff(Number(k)); return; }
    if (a === "retry-diff") { var j = d.files[Number(k)]; delete DIFFS[dkey(j.path, !!UI.full[j.path])]; paintFile(Number(k)); wantDiff(Number(k)); return; }
    if (a === "tfilter") { UI.filter = k; UI.det = {}; paintBody(); return; }
    if (a === "fail-see") { UI.alt["f|" + k] = !UI.alt["f|" + k]; keep(paintBody); return; }
    if (a === "repair-all") {
      var A3 = anaOf(); if (!A3 || !PD) return;
      var fs = failuresOf(A3).filter(function (f) { return f.repo; }), every = fs.every(function (f) { return PD.this("repair", repairKey(f)); });
      fs.forEach(function (f) { var rk = repairKey(f); if (every) PD.remove("repair", rk); else if (!PD.this("repair", rk)) PD.add("repair", rk); });
      keep(paintBody);
      return;
    }
    if (a.indexOf("alt-") === 0) { actAltered(a, k); return; }
    if (a.indexOf("rv-") === 0) { actReview(a, k); return; }
    if (a === "block") { UI.blk[k] = !UI.blk[k]; if (b && b.setAttribute) b.setAttribute("aria-expanded", String(UI.blk[k])); if (UI.blk[k]) wantBlock(k); paintBlock(k); return; }
    if (a === "pick") {
      var ln = Number(b.getAttribute("data-n")), P = UI.pk;
      // The first one starts the selection, the next one extends it from there; the same alone again, takes it away.
      if (P.k === k && P.from === P.to && P.from === ln) { pickOff(true); return; }
      var more = P.k === k && P.from === P.to;
      pickLines(k, more ? P.at : ln, ln);
      // With the keyboard, the first line keeps the focus: the next one is still to be chosen.
      if (more || !BYKEY) focusNote();
      return;
    }
    if (a === "pick-off") { pickOff(false); return; }
    if (a === "pick-add") { addCode(k); return; }
    if (a === "pick-check") { call("/api/changes/detail?id=" + enc(id)).then(function (j) { DET[id] = { data: j }; if (showing() && CUR.id === id) paintPick(k); }, function (er) { UI.pkMsg = { k: k, text: er.message }; paintPick(k); }); return; }
    if (a === "block-ctx") { UI.ctx[k] = !UI.ctx[k]; paintBlock(k); return; }
    if (a === "block-retry") { wantBlock(k); paintBlock(k); return; }
    if (a === "describe") {
      var pr = PD.provider && PD.provider(), mo = PD.model && PD.model();
      UI.descMsg = { text: L("Sending…", "Enviando…") }; paintBody();
      post("/api/changes/describe", { id: id, provider: pr ? pr.id : undefined, model: mo ? mo.id : undefined }, id).then(function () { UI.descMsg = { text: L("Sent to the agent. Follow it in the Agent panel.", "Enviado al agente. Seguilo en el panel del Agente.") }; PD.update(); if (showing() && CUR.id === id) paintBody(); }, function (er) { UI.descMsg = { text: er.message, error: true }; if (showing() && CUR.id === id) paintBody(); });
      return;
    }
    if (a === "run") { CONF[id] = true; UI.runErr = ""; paintBody(); return; }
    if (a === "run-no") { delete CONF[id]; paintBody(); return; }
    if (a === "run-go") {
      delete CONF[id]; UI.runErr = "";
      post("/api/changes/tests", { id: id, approve: toApprove(anaOf() ? anaOf().run : {}).map(function (e) { return e.hash; }) }, id).then(function (st) { var A = ANA[id]; if (A && A.status === "done") A.analysis.run = st; if (showing() && CUR.id === id) { paintBody(); } clearTimeout(TD); TD = setTimeout(function () { if (showing() && CUR.id === id) loadAnalysis(); }, 1500); }, function () {});
      return;
    }
    if (a === "engine") {
      var pv = PD.provider && PD.provider(), md = PD.model && PD.model();
      UI.runErr = "";
      post("/api/changes/engine", { id: id, provider: pv ? pv.id : undefined, model: md ? md.id : undefined }, id).then(function (t) { ENGINE[id] = t.id; PD.update(); if (showing() && CUR.id === id) paintBody(); }, function () {});
      return;
    }
    if (a === "run-cancel") { post("/api/changes/tests/cancel", { id: id }, id).then(function (st) { var A = ANA[id]; if (A && A.status === "done") A.analysis.run = st; if (showing() && CUR.id === id) paintBody(); }, function () {}); return; }
    // Another branch may be active now: which one, and what this change has with it.
    if (a === "where-check") { call("/api/changes/detail?id=" + enc(id)).then(function (j) { DET[id] = { data: j }; UI.runErr = ""; if (!showing() || CUR.id !== id) return; paintDetail(); SIG = ""; loadAnalysis(); }, function (er) { UI.runErr = er.message; if (showing() && CUR.id === id) paintBody(); }); return; }
    if (a === "ask-all") {
      var A2 = anaOf(); if (!A2 || !PD) return;
      var xs = ruleList(A2).filter(askable), all = xs.every(function (x) { return PD.this("test", x.k); });
      if (!all && otherBranch()) return;
      xs.forEach(function (x) { if (all) PD.remove("test", x.k); else if (!PD.this("test", x.k)) PD.add("test", "test|" + x.k); });
      paintFilter();
      return;
    }
    if (a === "mapcase") { UI.mapCase = k; UI.caseSel = k; setPart("ch-casebar", caseBarHtml()); UI.mapOpen = {}; UI.mapWay = {}; UI.mapMore = false; UI.mapSel = ""; paintMap(); return; }
    if (a === "mapall") { UI.mapAll = !UI.mapAll; UI.mapOpen = {}; paintMap(); return; }
    if (a === "mapmore") { UI.mapMore = !UI.mapMore; paintMap(); return; }
    if (a === "maprest") { UI.mapRest = !UI.mapRest; paintMap(); return; }
    if (a === "mapfold") { UI.mapOpen[k] = !UI.mapOpen[k]; paintMap(); return; }
    if (a === "mapway") { var bar = k.indexOf("|"); UI.mapWay[k.slice(bar + 1)] = Number(k.slice(0, bar)); paintMap(); return; }
    if (a === "mapsel") { UI.mapSel = k; paintMap(); return; }
  }
  root.addEventListener("click", function (ev) {
    var t = ev.target, b = t && t.closest ? t.closest("[data-a],[data-action]") : null;
    BYKEY = ev.detail === 0;
    // A click outside takes the box away, unless something was already written in it.
    if (UI.pk.k && !UI.pk.note.trim() && t && t.closest && !t.closest(".ch-tip") && !t.closest(".ch-code")) pickOff(false);
    if (!b || b.disabled) return;
    var a = b.getAttribute("data-a"), k = b.getAttribute("data-k");
    // A button of the agent request ("Ask for the test"): the component does the adding.
    if (!a && b.getAttribute("data-action") === "request") { if (PD && PD.add) { PD.add(b.getAttribute("data-type"), b.getAttribute("data-k")); paintFilter(); } return; }
    // What is said of a rule is written by Specifications, from here too.
    if (!a) { UI.rvMsg = null; if (RV() && RV().handle) RV().handle(b); return; }
    act(a, k === null ? "" : k, b);
  });
  // Dragging over the code selects its whole lines.
  root.addEventListener("mouseup", function (ev) {
    var s = window.getSelection ? window.getSelection() : null, on = ev.target;
    // What is selected stays so while the box is used: a click in it is not another selection.
    if (on && on.closest && on.closest(".ch-tip, button")) return;
    if (!s || s.isCollapsed || !s.anchorNode || !String(s).trim()) return;
    var row = function (n) { var e = n && (n.nodeType === 1 ? n : n.parentNode); return e && e.closest ? e.closest(".ch-ln[data-n]") : null; };
    var a = row(s.anchorNode), b = row(s.focusNode), box = a && a.closest(".ch-code"), one = a && a.querySelector('[data-a="pick"]');
    if (!a || !b || !one || b.closest(".ch-code") !== box) return;
    pickLines(one.getAttribute("data-k"), Number(a.getAttribute("data-n")), Number(b.getAttribute("data-n")));
  });
  root.addEventListener("keydown", function (ev) {
    var k = UI.pk.k;
    if (!k) return;
    if (ev.key === "Escape") { pickOff(true); return; }
    if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey) && ev.target && ev.target.id === "ch-code-note") { ev.preventDefault(); addCode(k); }
  });
  // The code scrolls inside its block: the box follows its lines.
  root.addEventListener("scroll", function (ev) { if (UI.pk.k && ev.target && ev.target.id !== "ch-code-note") placeTip(); }, true);
  if (window.addEventListener) window.addEventListener("resize", function () { if (UI.pk.k) placeTip(); });
  root.addEventListener("toggle", function (ev) {
    var t = ev.target, k = t && t.getAttribute ? t.getAttribute("data-d") : null;
    if (k) UI.det[k] = t.open;
  }, true);
  root.addEventListener("input", function (ev) {
    var t = ev.target;
    if (t && t.id === "ch-code-note") { UI.pk.note = t.value; return; }
    if (t && t.id === "ch-note") { UI.rv.draft = t.value; return; }
    if (t && RV() && RV().typed && RV().typed(t.id, t.value)) return;
    if (t && t.id === "ch-q") { FQ = t.value; paintListFilters(); }
  });

  root.addEventListener("change", function (ev) {
    var t = ev.target;
    if (t && t.id === "ch-case" && CUR) { window.location.hash = href(CUR.tab, t.value ? { "case": t.value } : null); return; }
    if (t && t.id === "ch-trace-of" && CUR) { UI.trace = t.value; paintMap(); return; }
    if (t && t.id === "ch-repo") { FR = t.value; paintListFilters(); }
    var brain = t && t.getAttribute && t.getAttribute("data-rules");
    if (brain && CUR) {
      var id = CUR.id;
      ANA[id] = { status: "queued", stage: "wait" }; paintBody(); setPart("ch-tabs", tabsHtml());
      post("/api/changes/rules-branch", { id: id, brain: brain, branch: t.value || null }, id).then(function (r) { ANA[id] = r; onAnalysis(id); }, function (er) { ANA[id] = { status: "failed", error: er.message }; onAnalysis(id); });
    }
  });

  // ---------- Entry ----------
  function show() {
    stopTimers();
    var h = parseHash();
    if (!ED) { paintNoServer(h.id !== null); return; }
    var raw = String((window.location && window.location.hash) || ""), fresh = raw !== LASTHASH;
    LASTHASH = raw;
    if (h.id === null) {
      MODE = "list"; CUR = null;
      paintListShell();
      loadList(false);
      if (fresh && window.scrollTo) window.scrollTo(0, 0);
      return;
    }
    var changed = !CUR || CUR.id !== h.id;
    if (changed) UI = newUi();
    MODE = "detail"; CUR = { id: h.id, tab: h.tab };
    if (changed || fresh) applyParams(h);
    if (IO && IO.disconnect) { IO.disconnect(); IO = null; }
    paintDetailShell();
    loadDetail();
    loadAnalysis();
    if (fresh && window.scrollTo) window.scrollTo(0, 0);
    applyFileParam();
  }
  if (PD) {
    if (PD.root) PD.root(root);
    if (PD.listen) PD.listen(function (ev) { if (ev === "list" && showing() && CUR.tab === "tests") paintFilter(); });
    // The agent that was finding out how the tests run ended: what it wrote is read again.
    var ENGINE_ON = false;
    if (PD.listen) PD.listen(function (ev) {
      if (ev !== "jobs" || !showing()) return;
      var t = engineJob(), on = !!t && PD.live(t);
      if (on !== ENGINE_ON) { ENGINE_ON = on; if (!on) loadAnalysis(); if (CUR.tab === "tests") paintBody(); }
    });
  }
  if (RV() && RV().listen) RV().listen(function (what) {
    if (!showing() || CUR.tab !== "tests") return;
    paintBody();
    // "Needs no test" also changes what is missing to approve: the server counts it again.
    var id = CUR.id;
    if (what === "manual") call("/api/changes/analysis?id=" + enc(id)).then(function (a) { ANA[id] = a; if (showing() && CUR.id === id) { setPart("ch-tabs", tabsHtml()); paintBody(); } }, function () {});
  });
  // ---------- Showing what was requested in its place ----------
  // A rule is shown here while its change is in view; otherwise, Specifications does it. What is only of a change (a piece of
  // code, a failure) always takes to it.
  var WANT = null;
  function spotIn(box, id) { var xs = box && box.querySelectorAll ? box.querySelectorAll("[data-spot]") : []; for (var i = 0; i < xs.length; i++) if (xs[i].getAttribute("data-spot") === id) return xs[i]; return null; }
  // What to show of an item in this analysis: { filter, open (its case), find }. null if it has none of it.
  function placeOf(A, type, it) {
    var d = it.data, k = type === "test" ? it.k : "", hit = null;
    if (type === "repair") return failuresOf(A).some(function (f) { return f.key === d.id; }) ? { filter: UI.filter, find: function () { return spotIn(root, "f|" + d.id); } } : null;
    if (type === "code") {
      var t = (A.altered || []).filter(function (x) { return x.file === d.path && x.lines.some(function (l) { return l.n === d.from; }); })[0];
      if (t) return { filter: "altered", more: true, find: function () { return spotIn(root, "a|" + t.key); } };
    }
    var same = function (x) {
      if (k) return x.k === k;
      if (type === "code") return brainOfId(x.f) === d.brain && d.rule.indexOf(x.f.slice(x.f.indexOf("/") + 1) + "/" + x.id + ": ") === 0;
      return x.id === d.rule && (x.f === d.brain + "/" + d.feature || x.f === d.feature);
    };
    var rule = type !== "fix" || d.rule;
    A.cases.forEach(function (c) {
      if (rule) { c.rules.forEach(function (r) { var x = ruleOf(c, r), own = c.id.slice(c.id.indexOf("|") + 1) === (d["case"] || ""); if (same(x) && (!hit || (own && !hit.own))) hit = { c: c, id: "r|" + x.k, own: own }; }); return; }
      // The same case may be written in several brains, and only one of them be here: it is the same one for whoever reads it.
      if (c.id.slice(c.id.indexOf("|") + 1) !== d["case"] || c.feature.id.slice(c.feature.id.indexOf("/") + 1) !== d.feature) return;
      var mine = [c.feature.id].concat(c.twins || []).indexOf(d.brain + "/" + d.feature) >= 0;
      if (!hit || (mine && !hit.own)) hit = { c: c, id: "", own: mine };
    });
    return hit && { filter: "all", open: hit.c.id, find: function () { var box = spotIn(root, "c|" + hit.c.id); return hit.id ? spotIn(box, hit.id) : box; } };
  }
  function showPlace(p) {
    UI.filter = p.filter; UI.caseSel = "";
    if (p.more) UI.altMore = true;
    if (p.open) UI.det["c|" + p.open] = true;
    paintBody();
    window.spotlightBrain.on(p.find);
  }
  // It waits for the analysis, which may still be on its way when arriving from another screen.
  function tryWant() {
    var A = anaOf();
    if (!WANT || !showing() || CUR.id !== WANT.id || CUR.tab !== "tests" || !A || !detailOf()) return;
    var w = WANT, p = placeOf(A, w.type, w.it);
    WANT = null;
    if (p) setTimeout(function () { if (showing()) showPlace(p); }, 0);
  }
  if (PD && PD.finder) PD.finder(function (type, it) {
    if (!ED || !window.spotlightBrain) return false;
    var own = type === "code" || type === "repair", A = showing() ? anaOf() : null;
    if (!own && (["test", "fix"].indexOf(type) < 0 || !A || !placeOf(A, type, it))) return false;
    var id = own ? it.data.change : CUR.id;
    WANT = { id: id, type: type, it: it };
    if (showing() && CUR.id === id && CUR.tab === "tests") tryWant();
    else if (window.location) window.location.hash = href("tests", null, id);
    return true;
  }, true);
  // For the menu and Home: what is open, without starting any analysis (that is done when entering Changes).
  var WATCH = [], PEEKED = false;
  function tell() { WATCH.forEach(function (f) { f(); }); }
  function peek() {
    if (!ED || LIST || LBUSY || PEEKED) return;
    PEEKED = true; tell();
    call("/api/changes?quiet=1").then(function (j) { PEEKED = false; if (!LIST) LIST = j; tell(); }, function (e) { PEEKED = false; LERR = LERR || e.message; tell(); });
  }
  function openOnes() {
    if (!ED) return null;
    if (!LIST) return { prs: 0, unread: false, loading: PEEKED || LBUSY, error: LERR };
    var prs = LIST.changes.filter(function (c) { return c.kind === "pr"; }), by = {};
    prs.forEach(function (c) { by[c.state] = (by[c.state] || 0) + 1; });
    var active = {};
    LIST.repos.forEach(function (r) { (r.worktrees || []).forEach(function (w) { if (w.main && w.branch) active[r.id + "|" + w.branch] = true; }); });
    // The branch someone is working on: the one open in its folder, the latest if there are several.
    var mine = LIST.changes.filter(function (c) { return active[c.repo + "|" + c.branch] && (c.kind === "pr" || c.ahead > 0 || (c.worktree && c.worktree.dirty > 0)); }).sort(function (a, b) { return Date.parse(b.updated) - Date.parse(a.updated); })[0];
    return {
      prs: prs.length, loading: false, error: "",
      unread: LIST.repos.some(function (r) { return r.prsError && r.prsError.code !== "no_remote"; }),
      says: ["ready", "review", "problems"].filter(function (s) { return by[s]; }).map(function (s) { return num(by[s]) + " " + stateInfo(s).n.toLowerCase(); }).join(", ") + ".",
      current: mine ? { title: mine.kind === "pr" ? mine.title || mine.branch : L("Your changes in ", "Tus cambios en ") + mine.branch, why: why(mine), href: href("", null, mine.id) } : null
    };
  }
  window.changesBrain = {
    // The title of a change by its address, if it was read.
    title: function (hash) { var m = /^#\/change\/(.+?)(?:\/(?:code|tests|map))?(?:\?.*)?$/.exec(hash), e = m && DET[dec(m[1])]; return e && e.data ? titleOf(e.data.change) : ""; },
    show: show, reload: function () { loadList(true); }, peek: peek, open: openOnes, watch: function (f) { WATCH.push(f); },
    all: function () { return (LIST ? LIST.changes : []).map(function (c) { return { title: c.title || c.branch || "", sub: [c.number != null ? "#" + c.number : "", c.repoName, c.branch].filter(Boolean).join(" · "), href: href("", null, c.id) }; }); }
  };
})();
`;
