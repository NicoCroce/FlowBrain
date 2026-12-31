/**
 * The agent request: ONE component for the whole viewer (dec. 229). It sets `window.requestBrain`.
 *
 * There is a single request list, saved under a single key of this browser (`flowbrain.request`, localStorage), that
 * stays alive when changing screens. Each item is `{ type, k, brain, repo, data }`: the type (`test`, `assign` and
 * whatever comes), its key within the type, the brain and repo, and what its card shows (`data`, built by the
 * screen). What came before (`flowbrain.especificaciones.pedidos`, `flowbrain.sinasociar.pedidos` and their panel,
 * model and batch keys) is moved to the new key the first time, so nothing is lost.
 *
 * Each screen REGISTERS its type with `register(type, def)` and places its button with `button(...)`; the component does everything
 * others: the light-blue "Request" / "✔ In the request" button, the "Agent" button in the top bar (`#request-tray`,
 * visible from any screen) and its side panel (`#request-panel`). The button works like a cart (dec. 236):
 * it carries ONE number, what waits for the person (what is left to request plus what is left to review), and the panel has three
 * stages, each with its number:
 * - "To request": Provider and Model, the summary grouped by type with the total estimated cost, "Request all" (one run
 *   per type, `/api/agent/run`), "Download .md", "Empty the list" and "Remove" per card;
 * - "Working": the tracking of the batches (progress, "Cancel all", what each run carries and how each
 *   item ended); runs in progress do not add to the button's number;
 * - "To review": what each type puts with `review()` (the drafts, the rules to decide).
 * On sending a run, the panel moves by itself to "Working"; when it finishes and left something new to review, to "To review".
 * The open stage is remembered. It also queries the agent's state (`/api/agent`) for the whole viewer: the
 * screens listen with `listen`.
 *
 * `def` (what each type provides; what is marked with ? is optional):
 * - `name`: title of the group in the panel (getter, in the language of that moment); `unit`: [in one, in several, es one,
 *   es several] ("rule", "rules", "regla", "reglas");
 * - `root`: the screen's element with its `request` buttons; `keys(k)`: the item keys the button `k` adds;
 *   `items(k)`: those items built (`keys(k, memo)`: memo lasts one pass over the buttons); `repaint?()`: if the buttons cannot be marked without repainting;
 * - `card(item)`: the card's HTML (the state, "The agent is resolving it…" or how it ended, is put by the component); `order?(a, b)`; `summary?(items)`: texts under the type's total;
 *   `notes?(items)`: notices of the type; `cost(model, item)`: estimated US$ of that item (the same for all, if the type
 *   does not distinguish), or null if that model has no estimate;
 * - `run(items)`: the body of `/api/agent/run` without provider or model (`{ type, rules }` or `{ type, files }`);
 *   `md`: `{ file, text(items) }`, the .md for any agent (in English);
 * - the tracking: `key?(item)` (how the list's item is recognized in a run; by default `k`), `batch`
 *   (`{ list, key }`: in which field of the run its items come and each one's key, the same as `key(item)`),
 *   and `tracking` (what the batch says: `requesting(n, repos)`, `reindexing?`, `summary?(ts)`: what the type adds
 *   to the common summary);
 * - `review?()`: what the type puts in the "To review" stage, `{ n, html, loading }`: how many things wait for
 *   a decision from the person (they add to the number of the button and the stage; the same number the type's screen shows),
 *   their HTML (it can carry `button(...)` buttons, which the panel handles the same as the screen) and whether it is still being
 *   read (the number is not final); `action?(act, k, button)`: the panel's own buttons (true if it
 *   handled it; a `request` of its type goes through here first, in case the screen has to read something before adding).
 *
 * A button of a type can be on a different screen than the one that registered it (a feature's card asks for
 * "write", which belongs to Specifications: same type and key, so the button says "✔ In the request" on both). That
 * screen reports where it paints with `root(el)`, and the component marks the buttons of any type there too.
 *
 * How each item ends (dec. 235): the server returns in each run its `outcomes` (`{ item, resolved, change,
 * reason }`, the same for all types). When the run ends, its items leave the list and stay in `res` with their
 * state: "✔ Resolved by the agent" (with what changed) or "Could not resolve" (with the reason and "Request again",
 * which adds it back). The state is seen in the panel and next to each "Request" button on the screens (`mark`, painted
 * by `button` and updated by `mark`, without repainting). When a run that changed something ends, the page reloads
 * by itself (when nobody is typing) and returns to the same screen and scroll: the filters and the list already live in this
 * browser. If it ended while another screen was being viewed (or with the panel closed), the "Agent" button announces it.
 *
 * What goes to the model, in English only (dec. 214). Plain JavaScript inside `String.raw`: no backticks or `${`.
 */
export const REQUEST_JS = String.raw`
(function () {
  "use strict";
  var esc = function (s) { return window.viewerBrain.esc(s); };
  var L = function (en, es) { return window.brainI18n && window.brainI18n.lang === "es" ? es : en; };
  var num = function (n) { return Number(n).toLocaleString(window.brainI18n && window.brainI18n.lang === "es" ? "es" : "en"); };
  var plural = function (n, one, several) { return num(n) + " " + (n === 1 ? one : several); };
  var pl = function (n, u) { return L(plural(n, u[0], u[1]), plural(n, u[2], u[3])); };
  var elem = function (id) { return typeof document !== "undefined" && document.getElementById ? document.getElementById(id) : null; };
  var ED = window.FLOWBRAIN_EDITING || null;
  // With the viewer served and an agent installed, the run is sent directly; otherwise, the .md is the way.
  var AG = !!(ED && ED.agent && !ED.agent.unavailable);
  var PROVS = AG && ED.agent.providers ? ED.agent.providers : [];
  // Agents that are on the machine and cannot be offered, with the reason.
  var NOTES = ED && ED.agent && ED.agent.notes ? ED.agent.notes : [];
  // The server accepts up to 3000 items per run.
  var CAP = 3000;

  // ---------- What is saved: a single key ----------
  var KEY = "flowbrain.request", STAGES = ["request", "working", "review", "history"];
  var read = function (k) { try { if (typeof localStorage !== "undefined") { var v = localStorage.getItem(k); if (v !== null) return JSON.parse(v); } } catch (e) { /* sin almacenamiento */ } return null; };
  var deleteItem = function (k) { try { if (typeof localStorage !== "undefined" && localStorage.removeItem) localStorage.removeItem(k); } catch (e) { /* sin almacenamiento */ } };
  var valid = function (x) { return x && typeof x.type === "string" && typeof x.k === "string" && x.data && typeof x.data === "object"; };
  // E: { items, panel (open), chosen: { provider, model }, cleaned: runs whose result already cleaned the list, hidden: runs with the summary closed,
  // res: "type|k" → how that item ended { l: run, ok, c: change, m: reason, it: the item, to request it again }, followed: runs seen
  // running (on finishing it is announced and reloaded), notices: runs that finished without being looked at { l, ok, no },
  // stage: the panel's open stage (request, working or review), onFinish: a run just finished { n: what
  // there was to review before, l: its ids }: when the new is known, the panel moves to "To review" if something appeared }.
  // What an earlier version saved under Spanish names (keys, item types, data fields, stages) is renamed on load, so nothing is orphaned.
  function legacyRequest(o) {
    if (!o || typeof o !== "object" || Array.isArray(o)) return o;
    var TYPE = { agrupar: "group", escribir: "write", corregir: "fix", asociar: "assign", funcionalidad: "feature", deriva: "drift", fidelidad: "fidelity", borrador: "draft" };
    var FIELD = { cerebro: "brain", funcionalidad: "feature", nombre: "name", linea: "line", regla: "rule", texto: "text", hoy: "today", cambio: "change", caso: "case", casoNombre: "caseName", problema: "problem", archivo: "file", clase: "class", origen: "origin", nota: "note", que: "what", llamada: "call", archivos: "files" };
    var STAGE = { pedir: "request", trabajando: "working", revisar: "review" };
    var key = function (k) { return typeof k === "string" ? k.replace(/\|regla\|/, "|rule|").replace(/\|caso\|/, "|case|").replace(/^proponer\|/, "propose|") : k; };
    var typed = function (k) { var i = typeof k === "string" ? k.indexOf("|") : -1; return i > 0 && TYPE[k.slice(0, i)] ? TYPE[k.slice(0, i)] + "|" + key(k.slice(i + 1)) : key(k); };
    var data = function (d, type) {
      if (!d || typeof d !== "object" || Array.isArray(d)) return d;
      var r = {};
      Object.keys(d).forEach(function (f) { r[type === "fidelity" && f === "a" ? "to" : FIELD[f] || f] = f === "k" ? key(d[f]) : d[f]; });
      return r;
    };
    var item = function (x) {
      if (!x || typeof x !== "object") return x;
      if (typeof x.tipo !== "string" && x.datos === undefined && x.cerebro === undefined) return x;
      var t = typeof x.tipo === "string" ? (TYPE[x.tipo] || x.tipo) : x.type;
      return { type: t, k: key(x.k), brain: x.cerebro !== undefined ? x.cerebro : x.brain, repo: x.repo, data: data(x.datos !== undefined ? x.datos : x.data, t) };
    };
    var list = function (xs) { return Array.isArray(xs) ? xs.map(typed) : xs; };
    var res = null;
    if (o.res && typeof o.res === "object" && !Array.isArray(o.res)) {
      res = {};
      Object.keys(o.res).forEach(function (k) {
        var r = o.res[k];
        if (r && typeof r === "object") {
          r = { l: r.l, ok: r.ok, c: r.c && typeof r.c === "object" && r.c.borrador !== undefined && r.c.draft === undefined ? { draft: r.c.borrador } : r.c, m: r.m, it: item(r.it) };
        }
        res[typed(k)] = r;
      });
    }
    var el = o.elegido || o.chosen, fin = o.alTerminar || o.onFinish;
    return {
      v: o.v, items: Array.isArray(o.items) ? o.items.map(item) : o.items, panel: o.panel, parallel: o.parallel,
      chosen: el && typeof el === "object" ? { provider: el.proveedor !== undefined ? el.proveedor : el.provider, model: el.modelo !== undefined ? el.modelo : el.model } : el,
      clean: list(o.limpios || o.clean), hidden: list(o.ocultos || o.hidden), res: res || o.res, followed: o.seguidos || o.followed, notices: o.avisos || o.notices,
      stage: STAGE[o.etapa] || STAGE[o.stage] || o.etapa || o.stage, onFinish: fin
    };
  }
  // How many batches work at the same time in each repo.
  var PARALLEL = [1, 2, 4, 6, 8];
  var RAW = read(KEY);
  var OLD_NAMES = !!RAW && typeof RAW === "object" && (RAW.elegido !== undefined || RAW.etapa !== undefined || (Array.isArray(RAW.items) && RAW.items.some(function (x) { return x && typeof x.tipo === "string"; })));
  var E = legacyRequest(RAW);
  if (!E || typeof E !== "object") E = migrate();
  E = {
    items: Array.isArray(E.items) ? E.items.filter(valid) : [],
    panel: E.panel === true,
    chosen: E.chosen && typeof E.chosen === "object" ? { provider: String(E.chosen.provider || ""), model: String(E.chosen.model || "") } : { provider: "", model: "" },
    parallel: PARALLEL.indexOf(E.parallel) >= 0 ? E.parallel : 4,
    clean: Array.isArray(E.clean) ? E.clean : [],
    hidden: Array.isArray(E.hidden) ? E.hidden : [],
    res: E.res && typeof E.res === "object" && !Array.isArray(E.res) ? E.res : {},
    followed: Array.isArray(E.followed) ? E.followed : [],
    notices: Array.isArray(E.notices) ? E.notices : [],
    stage: STAGES.indexOf(E.stage) >= 0 ? E.stage : "request",
    onFinish: E.onFinish && typeof E.onFinish === "object" && Array.isArray(E.onFinish.l) ? E.onFinish : null
  };
  if (OLD_NAMES) save();
  // The earlier lists (one per screen) move to the new key, with their type; the old keys are deleted.
  function migrate() {
    var out = { items: [], panel: false, chosen: null, clean: [], hidden: [], res: {}, followed: [], notices: [] };
    var old = [["flowbrain.especificaciones.pedidos", "test"], ["flowbrain.sinasociar.pedidos", "assign"]];
    old.forEach(function (v) {
      var xs = read(v[0]);
      if (Array.isArray(xs)) xs.forEach(function (x) {
        if (!x || typeof x.k !== "string" || (typeof x.line !== "string" && typeof x.linea !== "string")) return;
        var it = legacyRequest({ items: [{ tipo: v[1], k: x.k, cerebro: x.cerebro || x.brain || "", repo: x.repo || null, datos: x }] }).items[0];
        var repo = v[1] === "assign" ? String(it.data.file || "").split(":")[0] : x.repo || null;
        out.items.push({ type: v[1], k: it.k, brain: it.brain || "", repo: repo, data: it.data });
      });
    });
    out.panel = out.items.length > 0 && (read("flowbrain.especificaciones.panel") === true || read("flowbrain.sinasociar.panel") === true);
    var el = read("flowbrain.especificaciones.agente") || read("flowbrain.sinasociar.modelo");
    if (el && typeof el === "object") out.chosen = el;
    var ve = read("flowbrain.especificaciones.lotes");
    if (Array.isArray(ve)) ve.forEach(function (x) { if (typeof x === "string" && x.indexOf("oculto:") === 0) out.hidden.push(x.slice(7)); });
    var vs = read("flowbrain.sinasociar.lotes");
    if (Array.isArray(vs)) vs.forEach(function (x) { if (typeof x === "string") out.hidden.push(x); });
    ["flowbrain.especificaciones.pedidos", "flowbrain.especificaciones.panel", "flowbrain.especificaciones.agente", "flowbrain.especificaciones.lotes",
      "flowbrain.sinasociar.pedidos", "flowbrain.sinasociar.panel", "flowbrain.sinasociar.modelo", "flowbrain.sinasociar.lotes"].forEach(deleteItem);
    E = out; save();
    return out;
  }
  function save() {
    try { if (typeof localStorage !== "undefined") localStorage.setItem(KEY, JSON.stringify({ v: 1, items: E.items, panel: E.panel, chosen: E.chosen, parallel: E.parallel, clean: E.clean.slice(-400), hidden: E.hidden.slice(-60), res: E.res, followed: E.followed.slice(-20), notices: E.notices.slice(-10), stage: E.stage, onFinish: E.onFinish })); } catch (e) { /* sin almacenamiento */ }
  }
  // Index type|k → item, to know at a glance whether something is already in the list.
  var INDEX = {};
  var index = function () { INDEX = {}; E.items.forEach(function (x) { INDEX[x.type + "|" + x.k] = x; }); };
  index();

  // ---------- The types ----------
  var TYPES = {}, ORDER = [], ROOTS = [];
  var def = function (type) { return TYPES[type] || null; };
  var itemsOf = function (type) {
    var xs = E.items.filter(function (x) { return x.type === type; }), d = def(type);
    return d && d.order ? xs.slice().sort(d.order) : xs;
  };
  // The types with something in the list: the registered ones in their order and, at the end, those of a screen this viewer does not have.
  function typesInList() {
    var out = ORDER.filter(function (t) { return INDEX_TYPE()[t]; });
    Object.keys(INDEX_TYPE()).forEach(function (t) { if (out.indexOf(t) < 0) out.push(t); });
    return out;
  }
  function INDEX_TYPE() { var m = {}; E.items.forEach(function (x) { m[x.type] = true; }); return m; }
  var unitOf = function (type) { var d = def(type); return d && d.unit ? d.unit : ["item", "items", "ítem", "ítems"]; };
  var nameOf = function (type) { var d = def(type); return d && d.name ? d.name : type; };

  // ---------- The agent: provider, model and what is running ----------
  // FOLDERS: the folders of the repos, with their active branch: what the agent writes stays there.
  var FOLDERS = [];
  var JOBS = [], RUNS = [], WAIT = null, LISTENERS = [], ASKING = false, ERROR = "", NOTE = "";
  var live = function (t) { return t.status === "queued" || t.status === "running"; };
  var status = function (e) {
    var T = { queued: [L("Queued", "En cola"), "na"], running: [L("Working…", "Trabajando…"), "na"], finished: [L("Finished", "Terminó"), "ok"], failure: [L("Failed", "Falló"), "no"], cancelled: [L("Canceled", "Cancelado"), "na"] };
    return T[e] || [e, "na"];
  };
  var dollars = function (n) { return "US$ " + (n < 0.1 ? n.toFixed(3) : n.toFixed(2)); };
  var batches = function (LT) { return JOBS.filter(function (t) { return t.run === LT.id; }).sort(function (a, b) { return a.repo < b.repo ? -1 : a.repo > b.repo ? 1 : a.batch.n - b.batch.n; }); };
  var runLive = function (LT) { return !!LT && (LT.status !== "finished" || batches(LT).some(live)); };
  var typeOfRun = function (LT) { return LT.type || "test"; };
  // The run shown for each type: the newest, until its summary is closed.
  function runOf(type) {
    for (var i = 0; i < RUNS.length; i++) if (typeOfRun(RUNS[i]) === type && E.hidden.indexOf(RUNS[i].id) < 0) return RUNS[i];
    return null;
  }
  var runsVisible = function () { var out = []; ORDER.concat(Object.keys(TYPES_OF_RUNS())).forEach(function (t) { var LT = runOf(t); if (LT && out.indexOf(LT) < 0) out.push(LT); }); return out; };
  function TYPES_OF_RUNS() { var m = {}; RUNS.forEach(function (LT) { m[typeOfRun(LT)] = true; }); return m; }
  function provider() {
    for (var i = 0; i < PROVS.length; i++) if (PROVS[i].id === E.chosen.provider) return PROVS[i];
    return PROVS[0] || null;
  }
  function model() {
    var p = provider(); if (!p) return null;
    for (var i = 0; i < p.models.length; i++) if (p.models[i].id === E.chosen.model) return p.models[i];
    // A version chosen before the aliases (dec. 379): it stays in its family, now in the latest one.
    var fam = /^claude-([a-z]+)-\d/.exec(E.chosen.model);
    if (fam) for (var k = 0; k < p.models.length; k++) if (p.models[k].latest && p.models[k].id === fam[1]) return p.models[k];
    for (var j = 0; j < p.models.length; j++) if (p.models[j].default) return p.models[j];
    return p.models[0] || null;
  }
  function choose(prov, mod) {
    if (prov !== undefined && prov !== null && prov !== (provider() ? provider().id : "")) E.chosen = { provider: String(prov), model: "" };
    else E.chosen.provider = provider() ? provider().id : "";
    if (mod !== undefined && mod !== null) E.chosen.model = String(mod);
    save(); warn("chosen"); paint();
  }
  // The selects carry id pre + "-prov" and pre + "-model": the panel's is handled by the component; the screens'
  // (pedidos sueltos) llaman a elegir.
  function modelOptions(models, mo) {
    var one = function (m) { return '<option value="' + esc(m.id) + '"' + (mo && m.id === mo.id ? " selected" : "") + ">" + esc(m.name) + (m.latest ? L(" · latest version", " · última versión") : "") + (m.default ? L(" (default)", " (por defecto)") : "") + "</option>"; };
    var groups = [], by = {};
    models.forEach(function (m) { var g = m.group || ""; if (!by["g" + g]) { by["g" + g] = []; groups.push(g); } by["g" + g].push(m); });
    return groups.map(function (g) { var os = by["g" + g].map(one).join(""); return g ? '<optgroup label="' + esc(g) + '">' + os + "</optgroup>" : os; }).join("");
  }
  // What was found and is not in the list: said, with what is missing for it to be.
  function notesHtml() {
    return NOTES.map(function (n) {
      var name = "<b>" + esc(n.name) + "</b>", d = "<code>" + esc(n.detail) + "</code>";
      return '<p class="fd-note">' + (n.why === "bridge" ? name + L(" is installed, but needs one more piece to receive requests: ", " está instalado, pero le falta una pieza para recibir pedidos: ") + d
        : n.why === "missing" ? name + L(" is in your agents.json, but its command isn't on this machine: ", " está en tu agents.json, pero su comando no está en esta máquina: ") + d
        : n.why === "silent" ? name + L(" is installed, but can't be used: ", " está instalado, pero no se puede usar: ") + esc(n.detail)
        : L("Your agents.json can't be read: ", "No se puede leer tu agents.json: ") + esc(n.detail)) + "</p>";
    }).join("");
  }
  function selector(pre, disabled) {
    var pr = provider(), mo = model(), dis = disabled ? " disabled" : "";
    if (!pr) return "";
    return '<div class="sp-agent-select"><label>' + L("Provider", "Proveedor") + '<select id="' + pre + '-prov"' + dis + ">" + PROVS.map(function (p) { return '<option value="' + esc(p.id) + '"' + (p.id === pr.id ? " selected" : "") + ">" + esc(p.name) + "</option>"; }).join("") + "</select></label>" +
      (pr.models.length ? "<label>" + L("Model", "Modelo") + '<select id="' + pre + '-model"' + dis + ">" + modelOptions(pr.models, mo) + "</select></label>" : "") + "</div>" +
      (pr.limits === "asked" ? '<p class="fd-note">' + L(esc(pr.name) + " has no limits of its own that FlowBrain can set: FlowBrain answers each permission it asks for and stops it if it goes beyond, but it can't prevent what it does without asking. Check its changes.", esc(pr.name) + " no tiene límites propios que FlowBrain pueda fijar: FlowBrain responde cada permiso que pide y lo corta si se pasa, pero no puede impedir lo que haga sin preguntar. Revisá sus cambios.") + "</p>" : "") + notesHtml();
  }
  function parallelHtml() {
    return '<div class="sp-agent-select"><label>' + L("Batches at the same time in each repo", "Tandas a la vez en cada repo") + '<select id="request-parallel">' + PARALLEL.map(function (n) { return '<option value="' + n + '"' + (n === E.parallel ? " selected" : "") + ">" + (n === 1 ? L("1 · one after another", "1 · una detrás de otra") : n) + "</option>"; }).join("") + "</select></label></div>" +
      '<p class="fd-note">' + L("With more, they finish sooner at about the same cost, but they use your agent's limits and this computer faster. Those that touch the same files or the same feature wait for each other.", "Con más terminan antes y cuestan casi lo mismo, pero gastan más rápido los límites de tu agente y exigen más a esta computadora. Las que tocan los mismos archivos o la misma funcionalidad se esperan entre sí.") + "</p>";
  }
  // What the server says when nobody is signed in to the agent: the one error a person solves with a command, in their language.
  var NO_SESSION = /^(.+) has no active session: run (.+) in a terminal and request it again$/;
  var said = function (text) { var m = NO_SESSION.exec(String(text)); return m ? L(m[1] + " is not signed in. Run " + m[2] + " in a terminal and request it again.", m[1] + " no tiene la sesión iniciada. Corré " + m[2] + " en una terminal y volvé a pedirlo.") : String(text); };
  function call(path, bodyContent) {
    return fetch(path, bodyContent ? { method: "POST", headers: { "content-type": "application/json", "x-flowbrain-token": ED.token }, body: JSON.stringify(bodyContent) } : { method: "GET", headers: { "x-flowbrain-token": ED.token } })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || L("the server responded ", "el servidor respondió ") + r.status); return j; }); });
  }
  var warn = function (ev) { LISTENERS.forEach(function (f) { try { f(ev); } catch (e) { /* one screen does not block the others */ } }); };
  var DONE = -1;
  // The agent's state, for the whole viewer: every 2 s while something runs.
  function update() {
    if (!AG) return;
    if (WAIT) { clearTimeout(WAIT); WAIT = null; }
    var p;
    try { p = call("/api/agent"); } catch (e) { return; }
    p.then(function (j) {
      JOBS = j.jobs || []; RUNS = j.runs || []; FOLDERS = j.folders || [];
      // An agent that took long to answer, or was installed since, appears without reloading.
      if (j.providers && j.providers.length) PROVS.splice.apply(PROVS, [0, PROVS.length].concat(j.providers));
      if (j.notes) NOTES = j.notes;
      clear();
      var reload = finish();
      warn("jobs"); paint();
      // A request that has just ended is already in the history.
      var done = JOBS.filter(function (t) { return !live(t); }).length;
      if (done !== DONE) { DONE = done; readHistory(); }
      if (reload) { reloadOnly(); return; }
      if (JOBS.some(live) || RUNS.some(runLive)) WAIT = setTimeout(update, 2000);
    }).catch(function () { WAIT = setTimeout(update, 5000); });
  }
  var runWithId = function (id) { for (var i = 0; i < RUNS.length; i++) if (RUNS[i].id === id) return RUNS[i]; return null; };
  // Each run that finished, only once: its items leave the list and stay with their outcome (resolved or not, and
  // why). A run without outcomes (cancelled before starting) leaves its items in the list.
  function clear() {
    var before = E.items.length, change = false;
    JOBS.forEach(function (t) {
      if (!t.run || live(t) || E.clean.indexOf(t.id) >= 0) return;
      var LT = runWithId(t.run), type = LT ? typeOfRun(LT) : "", d = def(type);
      if (!d) return;
      E.clean.push(t.id); change = true;
      if (!Array.isArray(t.outcomes)) return;
      var byKey = {}, outside = {}, cl = batchOf(d).key;
      E.items.forEach(function (x) { if (x.type === type) byKey[keyOf(x)] = x; });
      t.outcomes.forEach(function (ds) {
        var c = cl(ds.item), x = byKey[c];
        E.res[type + "|" + (x ? x.k : c)] = { l: LT.id, ok: !!ds.resolved, c: ds.change || null, m: ds.reason || null, e: ds.explained || null, it: x || null };
        if (x) outside[x.k] = true;
      });
      E.items = E.items.filter(function (x) { return x.type !== type || !outside[x.k]; });
    });
    if (E.items.length !== before) { index(); warn("list"); }
    if (change) { save(); markItem(); }
  }
  // The runs that were seen running and already finished: the "Agent" button announces if they were not being watched, and if they changed
  // something after this page loaded, the new data has to be fetched (returns true).
  var LOADED = Date.now();
  function finish() {
    var reload = false, change = false;
    RUNS.forEach(function (LT) {
      var i = E.followed.indexOf(LT.id);
      if (runLive(LT)) { if (i < 0) { E.followed.push(LT.id); change = true; } return; }
      if (i < 0) return;
      E.followed.splice(i, 1); change = true;
      var ts = batches(LT), c = countRes(LT.id), d = def(typeOfRun(LT)), rv = byReview();
      E.onFinish = { n: E.onFinish ? E.onFinish.n : rv.n, l: (E.onFinish ? E.onFinish.l : []).concat([LT.id]) };
      if (!E.panel || !d || !inScreen(d.root)) E.notices = E.notices.filter(function (a) { return a.l !== LT.id; }).concat([{ l: LT.id, ok: c.ok, no: c.no }]);
      var end = ts.reduce(function (m, t) { return Math.max(m, t.finished || 0); }, 0);
      if (end >= LOADED && (c.ok || ts.some(function (t) { return t.changes && t.changes.length; }) || (LT.changed || []).length)) reload = true;
    });
    if (change) save();
    return reload;
  }
  // Whether an element is visible: neither it nor what contains it is hidden (the screens not being viewed carry "hidden").
  function inScreen(el) {
    for (var n = el; n && n.classList; n = n.parentNode) if (n.classList.contains("hidden")) return false;
    return !!el;
  }
  var countRes = function (l) { var c = { ok: 0, no: 0 }; Object.keys(E.res).forEach(function (k) { var r = E.res[k]; if (r.l === l) c[r.ok ? "ok" : "no"]++; }); return c; };
  var keyOf = function (x) { var d = def(x.type); return d && d.key ? d.key(x) : x.k; };
  // Where the items of a type come in a run, and with which key.
  var batchOf = function (d) { return d && d.batch ? d.batch : { list: "items", key: function (x) { return x.k; } }; };
  var ofBatch = function (d, t) { var o = batchOf(d); return t[o.list] || []; };
  function inBatches() {
    var m = {};
    runsVisible().forEach(function (LT) {
      if (!runLive(LT)) return;
      var d = def(typeOfRun(LT));
      if (d) batches(LT).forEach(function (t) { if (live(t)) ofBatch(d, t).forEach(function (x) { m[typeOfRun(LT) + "|" + batchOf(d).key(x)] = true; }); });
    });
    return m;
  }

  // ---------- The list ----------
  var isIn = function (type, k) { return !!INDEX[type + "|" + k]; };
  // Whether button k is already entirely in the list (null: the button adds nothing). ks: its keys, if the screen already has them;
  // memo: an object that lasts one marking pass, so the screen does not recompute the same thing on each button.
  function ya(type, k, ks, memo) {
    var d = def(type);
    if (!ks) { if (!d || !d.keys) return null; ks = d.keys(k, memo || {}); }
    return ks.length ? ks.every(function (c) { return isIn(type, c); }) : null;
  }
  // Touching a button: if everything was already there, it removes it; if not, it adds what is missing and opens the panel.
  function add(type, k) {
    var d = def(type); if (!d) return;
    var xs = d.items(k).filter(valid);
    if (!xs.length) return;
    if (xs.every(function (x) { return isIn(type, x.k); })) {
      var outside = {}; xs.forEach(function (x) { outside[x.k] = true; });
      E.items = E.items.filter(function (x) { return x.type !== type || !outside[x.k]; });
    } else {
      xs.forEach(function (x) { if (!isIn(type, x.k)) { E.items.push(x); INDEX[type + "|" + x.k] = x; delete E.res[type + "|" + x.k]; } });
      E.panel = true; E.stage = "request";
    }
    ERROR = "";
    change();
  }
  // "Request again" from the panel: the same item that had been requested goes back to the list.
  function otherTime(type, k) {
    var r = E.res[type + "|" + k];
    if (!r || !valid(r.it)) return;
    delete E.res[type + "|" + k];
    if (!isIn(type, r.it.k)) E.items.push(r.it);
    E.panel = true; E.stage = "request"; ERROR = "";
    change();
  }
  function remove(type, k) { E.items = E.items.filter(function (x) { return x.type !== type || x.k !== k; }); change(); }
  function emptyItem() { var liveItem = inBatches(); E.items = E.items.filter(function (x) { return liveItem[x.type + "|" + keyOf(x)]; }); change(); }
  // Brings up to date (or removes, if fn returns null) the items of a type: what is no longer pending on the screen.
  function prune(type, fn) {
    var before = E.items.length, out = [];
    E.items.forEach(function (x) { if (x.type !== type) { out.push(x); return; } var y = fn(x); if (!valid(y)) return; if (x.context && !y.context) y.context = x.context; out.push(y); });
    E.items = out;
    if (out.length !== before) change(); else { index(); save(); }
  }
  function change() { index(); save(); warn("list"); markItem(); paint(); }

  // ---------- The light-blue button ----------
  var TEXTS = {
    get already() { return L("✔ In the request", "✔ En el pedido"); },
    get title() { return L("Adds it to the request to the agent: nothing is sent until «Request all», in the panel", "Lo suma al pedido al agente: no se manda nada hasta «Pedir todos», en el panel"); },
    get titleAlready() { return L("Click to remove it from the request", "Tocalo para sacarlo del pedido"); },
    get otherTime() { return L("Request again", "Pedir de nuevo"); },
    get resolved() { return L("Resolved by the agent", "Resuelto por el agente"); },
    get couldNot() { return L("It could not resolve it", "No lo pudo resolver"); },
    get working() { return L("The agent is working on it…", "El agente lo está resolviendo…"); }
  };
  // What a resolved item changed and why another was not resolved, in the page's language (HTML).
  function textChange(c) {
    if (!c) return "";
    var code = function (x) { return "<code>" + esc(x) + "</code>"; };
    if (c.result) return ({ a: L("new test", "test nuevo"), b: L("it already had a test", "ya tenía test"), c: L("the code doesn't fulfill it: to decide", "el código no la cumple: para decidir"), d: L("it can't be tested without touching the code", "no se puede testear sin tocar el código") })[c.result] + (c.tests && c.tests.length ? " " + c.tests.map(code).join(" ") : "");
    if (c.assigned) return L("file assigned", "archivo asociado");
    if (c.score) return L("score ", "puntaje ") + num(c.score.before) + " → " + (c.score.after === null || c.score.after === undefined ? "—" : num(c.score.after));
    if (c.fixed) return L("no longer in the drift", "ya no está en la deriva");
    if (c.draft) return '<a href="#/drafts">' + L("new draft to review", "borrador nuevo para revisar") + "</a>";
    if (c.files) return L("code changed: ", "código cambiado: ") + c.files.map(code).join(", ");
    if (c.page) return L("page updated: ", "página actualizada: ") + code(c.page);
    return "";
  }
  function textReason(m) {
    if (!m) return "";
    var T = { follows: L("after the batch it is still pending", "después de la tanda sigue pendiente"), failure: L("the batch failed", "la tanda falló"), cancelled: L("the batch was canceled", "la tanda se canceló"), no_response: L("the agent didn't return a valid result", "el agente no devolvió un resultado válido") };
    var named = /^the agent named a test that is not in the code: (.+)$/.exec(m.detail || "");
    if (named) return L("the agent says it verified it with a test that is not in the code, so it was not counted: ", "el agente dice que la verificó con un test que no está en el código, así que no se contó: ") + "<code>" + esc(named[1]) + "</code>";
    return (T[m.code] || esc(m.code)) + (m.agent ? ". " + L("The agent says: ", "El agente dice: ") + "«" + esc(m.agent) + "»" : "") + (m.detail ? ' <small>(' + esc(said(m.detail)) + ")</small>" : "");
  }
  var flat = function (h) { return String(h).replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"); };
  // What the agent explained of an item (fidelity, dec. 374): what the code is for, what it did and what it needs to know.
  function htmlExplained(e) {
    if (!e || !e.what) return "";
    return '<dl class="rq-why"><dt>' + L("What it is for", "Para qué sirve") + "</dt><dd>" + esc(e.what) + "</dd>" + (e.did ? "<dt>" + L("What the agent did", "Qué hizo el agente") + "</dt><dd>" + esc(e.did) + "</dd>" : "") +
      (e.needs ? "<dt>" + L("What it needs you to say", "Qué necesita que le digas") + "</dt><dd><b>" + esc(e.needs) + "</b></dd>" : "") + "</dl>";
  }
  // A button's state: null (there is no outcome for everything it adds, or something is in the list), resolved or not.
  function statusOf(type, ks) {
    if (!ks || !ks.length || ks.some(function (c) { return isIn(type, c); })) return null;
    var rs = ks.map(function (c) { return E.res[type + "|" + c]; });
    if (rs.some(function (r) { return !r; })) return null;
    var no = rs.filter(function (r) { return !r.ok; });
    return { ok: !no.length, r: no.length ? no[0] : rs[0], one: rs.length === 1 };
  }
  // The mark next to the button: the same on all screens. It names the files; their whole path is in its tooltip.
  function htmlMark(e) {
    if (!e) return "";
    if (e.ok) { var c = e.one ? textChange(e.r.c) : ""; return '<span class="rq-mark ok" title="' + esc(TEXTS.resolved + (c ? ": " + flat(c) : "")) + '">✔ ' + TEXTS.resolved + (c ? " · " + c.replace(/<code>(?:repo-[\w.-]+:)?(?:[^<:\/]*\/)*/g, "<code>") : "") + "</span>"; }
    if (askOf(e.r)) return '<span class="rq-mark ask" title="' + esc("«" + e.r.m.agent + "»") + '">' + L("Up to you: the agent explained why", "Te toca decidir: el agente explicó por qué") + "</span>";
    return '<span class="rq-mark no" title="' + esc(flat(textReason(e.r.m))) + '">✕ ' + TEXTS.couldNot + "</span>";
  }
  // o: { type, k, et: what it says without adding, keys?: the item keys it adds (otherwise def.keys(k)) }. The
  // screen handles data-action="request" with add(type, k).
  // What pressing it asks for, with how many: its tooltip, the same on every screen.
  function tipOf(type, ks) {
    var d = def(type), n = ks ? ks.length : 0;
    return (!n || !d || !d.unit ? "" : type === "test" ? L("Asks the agent for " + plural(n, "test", "tests") + (n > 1 ? ", one per rule" : " for this rule") + ". ", "Le pide al agente " + plural(n, "test", "tests") + (n > 1 ? ", uno por regla" : " para esta regla") + ". ")
      : L("Asks the agent to take care of ", "Le pide al agente que se ocupe de ") + pl(n, d.unit) + ". ") + TEXTS.title + ".";
  }
  function button(o) {
    var d = def(o.type), ks = o.keys || (d && d.keys ? d.keys(o.k, {}) : []), y = ya(o.type, o.k, ks) === true, e = y ? null : statusOf(o.type, ks);
    return '<button type="button" class="button sp-request' + (y ? " in-list" : "") + '" data-action="request" data-type="' + esc(o.type) + '" data-k="' + esc(o.k) + '" data-et="' + esc(o.et) + '" aria-pressed="' + y + '" title="' + esc(y ? TEXTS.titleAlready : tipOf(o.type, ks)) + '">' + esc(y ? TEXTS.already : e && !e.ok ? TEXTS.otherTime : o.et) + "</button>" + htmlMark(e);
  }
  // Changes the already painted buttons without repainting the screen (so what was being looked at does not close).
  function markItem() {
    ORDER.forEach(function (type) {
      var d = def(type), roots = [d.root].concat(ROOTS).filter(function (r, i, xs) { return r && r.querySelectorAll && xs.indexOf(r) === i; });
      if (!d.root || !d.root.querySelectorAll) { if (d.repaint) d.repaint(); }
      var bs = [], memo = {};
      roots.forEach(function (r) { var xs = r.querySelectorAll('[data-action="request"]'); for (var j = 0; j < xs.length; j++) bs.push(xs[j]); });
      for (var i = 0; i < bs.length; i++) {
        var b = bs[i];
        if (b.getAttribute("data-type") !== type) continue;
        var ks = d.keys ? d.keys(b.getAttribute("data-k"), memo) : null, y = ya(type, b.getAttribute("data-k"), ks, memo);
        if (y === null) continue;
        var e = y ? null : statusOf(type, ks);
        b.setAttribute("aria-pressed", String(y));
        b.setAttribute("title", y ? TEXTS.titleAlready : tipOf(type, ks));
        if (b.classList) { if (y) b.classList.add("in-list"); else b.classList.remove("in-list"); }
        b.textContent = y ? TEXTS.already : e && !e.ok ? TEXTS.otherTime : (b.getAttribute("data-et") || "");
        putMark(b, htmlMark(e));
      }
    });
  }

  // The mark goes right after the button: it is changed, added or removed without touching the rest.
  function putMark(b, h) {
    var sig = b.nextElementSibling, has = !!(sig && sig.classList && sig.classList.contains("rq-mark"));
    if (has && !h) { sig.parentNode.removeChild(sig); return; }
    if (!h) return;
    if (has) { if (sig.outerHTML !== h) sig.outerHTML = h; }
    else if (b.insertAdjacentHTML) b.insertAdjacentHTML("afterend", h);
  }

  // ---------- Tracking a run ----------
  // Several batches work at the same time, but never two that touch the same files or the same feature.
  function waitsFor(t, LT) {
    if (t.waits) return t.waits.batch ? L("It touches the same as batch " + t.waits.batch + ": it waits for it to finish.", "Toca lo mismo que la tanda " + t.waits.batch + ": espera a que termine.") : L("It touches the same as another request that is running: it waits for it to finish.", "Toca lo mismo que otro pedido en curso: espera a que termine.");
    return LT.parallel > 1 ? L("Waits for one of the " + LT.parallel + " that work at the same time to finish.", "Espera a que termine una de las " + LT.parallel + " que trabajan a la vez.") : L("Waits for the previous batch to finish.", "Espera a que termine la tanda anterior.");
  }
  function htmlBatch(t, o, u, d, type, LT) {
    var e = status(t.status), steps = (t.steps || []).slice(-2);
    return '<li class="sp-batch"><div class="sp-heading"><span>' + (t.batch.of > 1 ? L("Batch " + t.batch.n + " of " + t.batch.of, "Tanda " + t.batch.n + " de " + t.batch.of) : L("One batch", "Una tanda")) + " · " + pl(ofBatch(d, t).length, u) + '</span><span class="fd-state ' + e[1] + '">' + e[0] + "</span></div>" +
      (live(t) && steps.length ? '<ul class="sp-steps">' + steps.map(stepHtml).join("") + "</ul>" : "") +
      (t.status === "queued" ? "<small>" + waitsFor(t, LT) + "</small>" : "") +
      (t.error ? '<p class="fd-msg error">' + esc(said(t.error)) + "</p>" : "") +
      (t.status === "cancelled" && !Array.isArray(t.outcomes) ? "<small>" + L("It was not done: it stays in «To request».", "No se hizo: sigue en «Por pedir».") + "</small>" : "") + (live(t) ? "" : figuresBatch(t, d, type)) + "</li>";
  }
  // How a run ended: how many it resolved and how many not, and the conversation.
  function figuresBatch(t, d, type) {
    var ds = Array.isArray(t.outcomes) ? t.outcomes : null, ok = ds ? ds.filter(function (x) { return x.resolved; }).length : 0;
    return (ds ? "<small>" + figures(ok, ds.length - ok) + "</small>" : "") + (t.result || ds ? htmlTalk(t, askedCards(t, d, type), t.batch.of === 1, unitOf(type), HIST && HIST.some(function (x) { return x.id === t.id; }) ? '<div class="fd-action"><button type="button" class="button small" data-action="history" data-k="' + esc(t.id) + '">' + L("See the files it changed", "Ver los archivos que cambió") + "</button></div>" : "") : "");
  }
  // ---------- The conversation: what was asked, what the agent answered and how it got there (dec. 413) ----------
  // What the person opened or closed: the panel is drawn again every 2 s while something runs.
  var FOLDS = {};
  function fold(id, open, title, body) {
    return '<details class="tf" data-fold="' + esc(id) + '"' + ((FOLDS[id] === undefined ? open : FOLDS[id]) ? " open" : "") + "><summary>" + title + "</summary>" + body + "</details>";
  }
  if (typeof document !== "undefined" && document.addEventListener) document.addEventListener("toggle", function (ev) {
    var id = ev.target && ev.target.getAttribute ? ev.target.getAttribute("data-fold") : null;
    var was = id ? FOLDS[id] : false;
    if (id) FOLDS[id] = ev.target.open;
    // Its content is drawn when it is opened: drawing it again fires this too, already open.
    if (id && ev.target.open && !was && id.indexOf("h:") === 0) { if (ENTRY[id.slice(2)]) paint(); else loadEntry(id.slice(2)); }
  }, true);
  var asMarkdown = function (text) { return window.viewerMarkdown ? '<div class="md rq-md">' + window.viewerMarkdown(text, true) + "</div>" : '<p class="sp-result">' + esc(text) + "</p>"; };
  // The blocks the agent writes for FlowBrain are shown with each item, in words. One that cannot be read stays: nothing else tells what it said.
  function answerOf(t) {
    var text = String(t.result || "");
    if (!Array.isArray(t.outcomes)) return text.trim();
    return text.replace(/\x60{3}flowbrain-(?:explained|pending|results|resultados)[ \t]*\r?\n([^]*?)\x60{3}/g, function (all, json) { try { return Array.isArray(JSON.parse(json)) ? "" : all; } catch (e) { return all; } }).trim();
  }
  // Each thing of the batch as its screen shows it. One that is no longer known goes with its key.
  function askedCards(t, d, type) {
    var o = batchOf(d), by = {};
    E.items.forEach(function (x) { if (x.type === type) by[keyOf(x)] = x; });
    return ofBatch(d, t).map(function (x) {
      var k = o.key(x), it = by[k] || (E.res[type + "|" + k] || {}).it;
      if (!it) Object.keys(E.res).some(function (c) { var r = E.res[c]; if (c.indexOf(type + "|") === 0 && r.it && keyOf(r.it) === k) it = r.it; return !!it; });
      return "<li>" + (it && d.card ? titled(d.card(it, false), type, it.k) + saidContext(it) : "<code>" + esc(k) + "</code>") + "</li>";
    });
  }
  // ---------- History: what was asked before, kept by the server (dec. 415) ----------
  // HIST: null until it is read. ENTRY: the whole of each one opened.
  var HIST = null, KEPT = true, HERR = "", ENTRY = {}, HREAD = false;
  function readHistory() {
    if (!ED || HREAD) return;
    HREAD = true;
    var p; try { p = call("/api/agent/history"); } catch (e) { HREAD = false; return; }
    p.then(function (j) {
      HREAD = false; HERR = ""; HIST = j.entries || []; KEPT = j.kept !== false;
      // One that was read while it was running is read again.
      Object.keys(ENTRY).forEach(function (id) { var x = ENTRY[id]; if (!x.d || !x.d.finished) { delete ENTRY[id]; if (FOLDS["h:" + id]) loadEntry(id); } });
      paint();
    }, function (e) { HREAD = false; HERR = e.message; paint(); });
  }
  function loadEntry(id) {
    if (ENTRY[id]) return;
    ENTRY[id] = {};
    call("/api/agent/history/entry?id=" + encodeURIComponent(id)).then(function (d) { ENTRY[id] = { d: d }; paint(); }, function (e) { ENTRY[id] = { error: e.message }; paint(); });
  }
  function openHistory(id) {
    E.panel = true; E.stage = "history"; FOLDS["h:" + id] = true; HSEEN = id;
    save(); readHistory(); loadEntry(id); paint();
  }
  // The one just opened from elsewhere is brought into view, once.
  var HSEEN = "";
  function showEntry() {
    if (!HSEEN || !HIST || typeof document === "undefined" || !document.querySelector) return;
    var el = document.querySelector('#request-panel [data-fold="h:' + HSEEN + '"]');
    if (!el) return;
    HSEEN = "";
    if (el.scrollIntoView) el.scrollIntoView({ block: "start" });
  }
  var diffHtml = function (patch) {
    return '<pre class="dr-diff">' + patch.replace(/\n$/, "").replace(/^--- [^\n]*\n\+\+\+ [^\n]*\n/, "").split("\n").map(function (l) {
      return '<span class="dr-l ' + (l.charAt(0) === "+" ? "dr-more" : l.charAt(0) === "-" ? "dr-minus" : /^@@/.test(l) ? "dr-cut" : "dr-equal") + '">' + esc(/^@@/.test(l) ? l.replace(/^@@ -\d+(?:,\d+)? \+(\d+).*@@/, "⋯ L$1") : l) + "</span>";
    }).join("") + "</pre>";
  };
  function filesHtml(id, xs) {
    var state = { added: L("new", "nuevo"), deleted: L("deleted", "borrado"), edited: L("edited", "editado") };
    return xs.map(function (f) {
      var head = "<code>" + esc(f.path) + '</code> <span class="chip">' + state[f.state] + "</span>";
      return f.patch ? fold(id + ":f:" + f.path, false, head, diffHtml(f.patch)) : '<p class="rq-file">' + head + " <small>" + (f.without === "long" ? L("Its diff is too long to show here: see it with git.", "Su diff es demasiado largo para mostrarlo acá: miralo con git.") : f.without === "ignored" ? L("Git ignores it, so there is no diff.", "Git lo ignora, así que no hay diff.") : L("Without a diff: it is binary or only its permissions changed.", "Sin diff: es binario o solo cambiaron sus permisos.")) + "</small></p>";
    }).join("");
  }
  function whatChanged(d) {
    var xs = d.touched || [], own = xs.filter(function (f) { return f.own; }), rest = xs.filter(function (f) { return !f.own; }), cs = d.commits || [];
    var none = !xs.length && d.compared ? '<p class="fd-note">' + L("No file changed.", "No cambió ningún archivo.") + "</p>" : "";
    return '<section class="rq-answer"><h5>' + L("What it changed", "Qué cambió") + "</h5>" + none +
      (d.compared || live(d) ? "" : '<p class="fd-note">' + (d.status === "interrupted" ? L("The app closed before it ended, so its files were not compared.", "La app se cerró antes de que terminara, así que sus archivos no se compararon.") : L("Git could not compare what there was before with what there was after, so some change may be missing.", "Git no pudo comparar lo que había antes con lo que quedó, así que puede faltar algún cambio.")) + "</p>") +
      (own.length ? "<b>" + L("The agent edited ", "El agente editó ") + pl(own.length, ["file", "files", "archivo", "archivos"]) + "</b>" + filesHtml(d.id, own) : "") +
      (rest.length ? fold(d.id + ":rest", !own.length && rest.length < 6, L("Also changed meanwhile", "También cambió mientras trabajaba") + ' <span class="chip">' + num(rest.length) + "</span>", '<p class="fd-note">' + L("By a command it ran, like reindexing, or by someone else at that moment.", "Por un comando que corrió, como reindexar, o por otra persona o sesión en ese momento.") + "</p>" + filesHtml(d.id, rest)) : "") +
      (cs.length ? "<b>" + L("Commits that appeared meanwhile", "Commits que aparecieron mientras trabajaba") + '</b><ul class="rq-commits">' + cs.map(function (c) { return "<li><code>" + esc(c.hash.slice(0, 9)) + "</code> " + esc(c.subject) + " <small>" + esc(c.author + " · " + c.repo) + "</small></li>"; }).join("") + "</ul>" : d.compared ? '<p class="fd-note">' + L("No commits: what changed was left for you to review.", "Sin commits: lo que cambió quedó para que lo revises.") + "</p>" : "") + "</section>";
  }
  var asked_ = function (o) { return !o.resolved && o.reason && o.reason.code === "follows" && !!o.reason.agent; };
  // How each thing it was asked ended.
  function endedHtml(d) {
    var os = d.outcomes || [], as = d.asked || [];
    if (!os.length) return "";
    return fold(d.id + ":ended", os.length < 4, L("How each one ended", "Cómo terminó cada uno") + ' <span class="chip">' + num(os.length) + "</span>", '<ul class="rq-asked">' + os.map(function (o, i) {
      return "<li><code>" + esc((as[i] || {}).name || "") + '</code><p class="rq-status ' + (o.resolved ? "ok" : asked_(o) ? "ask" : "no") + '">' + (asked_(o) ? L("It is up to you. The agent says: ", "Te toca decidir a vos. El agente dice: ") + "«" + esc(o.reason.agent) + "»" : o.resolved ? "✔ " + TEXTS.resolved + (o.change ? " · " + textChange(o.change) : "") : "✕ " + TEXTS.couldNot + ": " + textReason(o.reason)) + "</p>" + htmlExplained(o.explained) + "</li>";
    }).join("") + "</ul>");
  }
  function entryHtml(id) {
    var x = ENTRY[id] || {}, d = x.d;
    if (x.error) return '<p class="fd-msg error">' + esc(x.error) + "</p>";
    if (!d) return '<p class="fd-note">' + L("Reading it…", "Leyéndolo…") + "</p>";
    var cards = (d.asked || []).map(function (a) { return "<li><code>" + esc(a.name) + "</code>" + (a.context ? '<p class="rq-added"><b>' + L("You added: ", "Agregaste: ") + "</b>" + esc(a.context) + "</p>" : "") + "</li>"; });
    return (d.error ? '<p class="fd-msg error">' + esc(said(d.error)) + "</p>" : "") + htmlTalk(d, cards.length ? cards : ["<li>" + esc(d.label) + "</li>"], true, null, rulesHtml(d) + whatChanged(d) + decideHtml(d) + endedHtml(d)) +
      '<p class="fd-note">' + (typeof d.costUsd === "number" ? L("Cost: ", "Costo: ") + dollars(d.costUsd) + ". " : "") + (d.usedModel ? L("Model: ", "Modelo: ") + esc(modelName(String(d.usedModel))) + ". " : "") + "</p>";
  }
  // ---------- What a request changed, for a person to accept or take back ----------
  // SURE: the request whose discard waits for a second click. DECIDING: the one being written.
  var SURE = "", DECIDING = "", DERR = {};
  var toReview = function () { return (HIST || []).filter(function (x) { return x.review === "pending"; }); };
  function whyNot(m) {
    var a = /^changed again since that request: ([^]*)$/.exec(m), b = /^these files can only be taken back by hand: ([^]*)$/.exec(m);
    var by = [[/^it was made over changes that are not committed yet: ([^]*)$/, function (x) { return L("It was made over changes that are not committed yet, in ", "Se hizo encima de cambios que todavía no están commiteados, en ") + x + L(". It can't go alone. Use «Commit everything accepted», in «To review»: it goes together with the rest.", ". Solo no puede ir. Usá «Commitear todo lo aceptado», en «A revisar»: va junto con lo demás."); }],
      [/^these files can only be committed by hand: ([^]*)$/, function (x) { return L(m, "Estos archivos solo se pueden commitear a mano: " + x); }],
      [/^(\S+) has changes already staged/, function (x) { return L(m, x + " ya tiene cambios preparados (staged) y se irían en el mismo commit: commitealos o sacalos primero"); }],
      [/^(\S+) is on no branch/, function (x) { return L(m, x + " no está en ninguna rama: activá una para commitear"); }],
      [/^(\S+) is in the middle of/, function (x) { return L(m, x + " está en medio de un merge o un rebase: terminalo primero"); }],
      [/^(\S+) did not accept the commit([^:]*): ([^]*)$/, function (x, q) { return L(m, x + " no aceptó el commit: " + q[3]) + L(". Nothing was left staged.", ". No quedó nada preparado."); }],
      [/^that is not a name for a branch: (.*)$/, function (x) { return L(m, "ese nombre no sirve para una rama: " + x); }],
      [/^(\S+) cannot go to (\S+) with what is uncommitted: ([^]*)$/, function (x, q) { return L(m, x + " no puede pasar a la rama " + q[2] + " con lo que tiene sin commitear: " + q[3]) + L(". Nothing was touched: write another branch, or commit in the one you are on.", ". No se tocó nada: escribí otra rama, o commiteá en la que estás."); }],
      [/^git ignores everything/, function () { return L(m, "git ignora todo lo que cambió: no hay nada para commitear"); }], [/^an agent is working: commit/, function () { return L(m, "hay un agente trabajando: commitealo cuando termine"); }]];
    by.push([/^these files also have what a request you have not decided on changed: ([^]*)$/, function (x) { return L("In these files there are also changes of a request you have not decided on: ", "En estos archivos también hay cambios de un pedido que todavía no decidiste: ") + x + L(". Accept it or discard it first.", ". Primero aceptalo o descartalo."); }],
      [/^what is accepted changed since you looked/, function () { return L(m, "lo aceptado cambió desde que lo miraste: miralo de nuevo"); }], [/^everything accepted is already committed/, function () { return L(m, "todo lo aceptado ya está commiteado, o solo se puede commitear a mano"); }]);
    for (var i = 0; i < by.length; i++) { var q = by[i][0].exec(m); if (q) return by[i][1](q[1], q); }
    return a ? L(m, "Volvieron a cambiar después de ese pedido: " + a[1]) + L(". Nothing was touched: discard first the newer request, or take it back by hand.", ". No se tocó nada: descartá primero el pedido más nuevo, o deshacelo a mano.")
      : b ? L(m, "Estos archivos solo se pueden deshacer a mano: " + b[1]) : m === "an agent is working: discard it when it finishes" ? L(m, "hay un agente trabajando: descartalo cuando termine") : m;
  }
  function decide(id, state) {
    if (DECIDING) return;
    DECIDING = id; SURE = ""; ALLPLAN = null; delete DERR[id]; paint();
    call("/api/agent/history/decide", { id: id, state: state }).then(function (j) {
      DECIDING = ""; ENTRY[id] = { d: j.entry };
      if (j.error) DERR[id] = j.error;
      (HIST || []).forEach(function (x) { if (x.id === id) x.review = j.entry.review.state; });
      paint();
      // The rules, the tests and the numbers of every screen are others now.
      if (state === "discarded" && !j.error) reloadOnly();
    }, function (e) { DECIDING = ""; DERR[id] = whyNot(e.message); paint(); });
  }
  // PLAN: what would be committed of a request, by its id, with the message as it is being written.
  var PLAN = {};
  function askCommit(id) {
    if (DECIDING) return;
    DECIDING = id; delete DERR[id]; paint();
    call("/api/agent/history/commit", { id: id }).then(function (j) { DECIDING = ""; PLAN[id] = j.plan; paint(); }, function (e) { DECIDING = ""; DERR[id] = whyNot(e.message); paint(); });
  }
  function doCommit(id) {
    var p = PLAN[id];
    if (DECIDING || !p) return;
    if (!p.to) { DERR[id] = L("Write the branch.", "Escribí la rama."); paint(); return; }
    if (!p.message.trim()) { DERR[id] = L("Write the message of the commit.", "Escribí el mensaje del commit."); paint(); return; }
    DECIDING = id; delete DERR[id]; paint();
    call("/api/agent/history/commit", { id: id, message: p.message, to: p.to }).then(function (j) {
      DECIDING = ""; delete PLAN[id]; ENTRY[id] = { d: j.entry };
      (HIST || []).forEach(function (x) { if (x.id === id) x.committed = true; });
      paint();
    }, function (e) { DECIDING = ""; DERR[id] = whyNot(e.message); paint(); });
  }
  // ---------- All at once ----------
  // ALLSURE: accepting all waits for a second click. ALLPLAN: what one commit with everything accepted would have.
  var ALL = "all", ALLSURE = false, ALLPLAN = null;
  // One that was cut short left its work half done: it is looked at on its own.
  var whole_ = function (x) { return x.status === "finished"; };
  function all(body, done, at) {
    if (DECIDING) return;
    DECIDING = at || ALL; delete DERR[ALL]; delete DERR.accept; paint();
    call("/api/agent/history/all", body).then(function (j) { DECIDING = ""; done(j); paint(); }, function (e) { DECIDING = ""; DERR[at || ALL] = whyNot(e.message); paint(); });
  }
  function took_(j) {
    (j.entries || []).forEach(function (e) { ENTRY[e.id] = { d: e }; (HIST || []).forEach(function (x) { if (x.id === e.id) { x.review = e.review.state; x.committed = !!e.review.commits; } }); });
  }
  function acceptAll() { ALLSURE = false; ALLPLAN = null; all({ ids: toReview().filter(whole_).map(function (x) { return x.id; }) }, took_, "accept"); }
  function commitAll() {
    var p = ALLPLAN;
    if (!p) return;
    if (!p.to) { DERR[ALL] = L("Write the branch.", "Escribí la rama."); paint(); return; }
    if (!p.message.trim()) { DERR[ALL] = L("Write the message of the commit.", "Escribí el mensaje del commit."); paint(); return; }
    all({ ids: p.requests, message: p.message, to: p.to }, function (j) { ALLPLAN = null; took_(j); });
  }
  var allButton = function (action, text, cls) { return '<button type="button" class="button' + (cls || "") + '" data-action="' + action + '" data-k="all"' + (DECIDING ? " disabled" : "") + ">" + text + "</button>"; };
  var filesIn = function (id, title, xs) { return xs.length ? fold(id, false, title + ' <span class="chip">' + num(xs.length) + "</span>", '<ul class="rq-commits">' + xs.map(function (f) { return "<li><code>" + esc(f) + "</code></li>"; }).join("") + "</ul>") : ""; };
  var allError = function (at) { return DERR[at] ? '<p class="fd-msg error" role="alert">' + esc(DERR[at]) + "</p>" : ""; };
  function acceptAllHtml(xs) {
    var ok = xs.filter(whole_), cut = xs.length - ok.length, S = window.specsBrain;
    if (ok.length < 2) return "";
    if (!ALLSURE) return '<div class="fd-action">' + allButton("all-sure", DECIDING === "accept" ? L("Saving…", "Guardando…") : L("Accept the " + num(ok.length), "Aceptar los " + num(ok.length))) + "</div>" + allError("accept");
    var files = {}, mute = {};
    ok.forEach(function (x) {
      x.files.forEach(function (f) { if (f.own) files[f.path] = 1; });
      x.asked.forEach(function (a) { var q = a.split(" · "); if (q.length === 3 && S && S.deaf && S.deaf(q[0], q[1], q[2])) mute[a] = 1; });
    });
    var n = Object.keys(files).length, m = Object.keys(mute).length;
    return '<section class="rq-decide" role="alert"><p><b>' + L("You accept " + num(ok.length) + " requests without opening them one by one: " + plural(n, "file", "files") + ".", "Aceptás " + num(ok.length) + " pedidos sin abrirlos uno por uno: " + plural(n, "archivo", "archivos") + ".") + "</b></p>" +
      (m ? '<p class="sp-untested">⚑ ' + L(plural(m, "of their rules has a test that doesn't notice", "of their rules have a test that doesn't notice") + " when it breaks. See them in Specifications, with «The test doesn't notice».", plural(m, "de sus reglas tiene un test que no avisa", "de sus reglas tienen un test que no avisa") + " cuando se rompe. Miralas en Especificaciones, con «El test no avisa».") + "</p>" : "") +
      (cut ? '<p class="fd-note">' + L(plural(cut, "that was cut short stays", "that were cut short stay") + " to be looked at: it may be half done.", plural(cut, "que se cortó queda para mirar aparte: puede estar", "que se cortaron quedan para mirar aparte: pueden estar") + " a medio hacer.") + "</p>" : "") +
      '<p class="fd-note">' + L("Nothing is committed yet.", "Todavía no se commitea nada.") + '</p><div class="fd-action">' + allButton("all-accept", L("Yes, accept them", "Sí, aceptarlos"), " pri") + allButton("all-no", L("Cancel", "Cancelar")) + "</div></section>";
  }
  // Where it goes: FlowBrain's branch, created if it is not there, or the one the person writes.
  function branchHtml(p, key) {
    var from = p.repos.map(function (r) { return r.branch; }).filter(function (b, i, a) { return b !== p.to && a.indexOf(b) === i; });
    return '<label for="rq-branch-' + esc(key) + '">' + L("Branch", "Rama") + '</label><input type="text" id="rq-branch-' + esc(key) + '" class="rq-ctx" spellcheck="false" autocomplete="off" maxlength="250" data-branch="' + esc(key) + '" value="' + esc(p.to) + '">' +
      '<p class="fd-note">' + (from.length ? L("You are on ", "Estás en ") + from.map(function (b) { return "<code>" + esc(b) + "</code>"; }).join(", ") + L(". If that branch doesn't exist it is created from here, and the folder stays on it, with whatever is left uncommitted.", ". Si esa rama no existe, se crea desde acá, y la carpeta queda en ella, con lo que siga sin commitear.") : L("It is the one you are on.", "Es en la que estás.")) + "</p>" +
      (/^(main|master|trunk|develop|production)$/.test(p.to) ? '<p class="sp-untested">⚑ ' + L("It is the shared branch.", "Es la rama compartida.") + "</p>" : "");
  }
  function commitAllHtml(n) {
    var p = ALLPLAN;
    if (!p) return '<div class="fd-action">' + allButton("all-plan", DECIDING === ALL ? L("Looking…", "Mirando…") : L("Commit everything accepted", "Commitear todo lo aceptado") + " (" + num(n) + ")", " pri") + "</div>" + allError(ALL);
    return '<section class="rq-decide"><div class="rq-commit"><p><b>' + L("One commit with ", "Un commit con ") + pl(p.requests.length, ["accepted request", "accepted requests", "pedido aceptado", "pedidos aceptados"]) + (p.repos.length > 1 ? L(", in each repository", ", en cada repositorio") : "") + "</b></p>" +
      p.repos.map(function (r) { return "<p><b>" + esc(r.repo) + "</b></p>" + filesIn("all:" + r.repo, L("Files that go", "Archivos que van"), r.files); }).join("") +
      branchHtml(p, ALL) +
      filesIn("all:whole", L("Of those, they go whole, with what they already had uncommitted", "De esos, van enteros, con lo que ya tenían sin commitear"), p.whole) +
      filesIn("all:rest", L("Uncommitted and not from the agent: they stay out", "Sin commitear y que no son del agente: quedan afuera"), p.rest) +
      (p.rest.length ? '<p class="fd-note">' + L("If a test needs one of those, commit that first.", "Si algún test necesita uno de esos, commitealo antes.") + "</p>" : "") +
      filesIn("all:hand", L("They only go by hand (too long, binary or with a possible secret)", "Solo van a mano (muy largos, binarios o con un posible secreto)"), p.hand) + filesIn("all:left", L("Git ignores them: they don't go", "Git los ignora: no van"), p.left) +
      '<label for="rq-message-all">' + L("Message", "Mensaje") + '</label><textarea id="rq-message-all" class="rq-ctx" rows="2" maxlength="5000" data-message="all">' + esc(p.message) + "</textarea>" +
      '<p class="fd-note">' + L("The project's checks run as in any commit. Nothing is pushed.", "Corren los controles del proyecto, como en cualquier commit. No se sube nada.") + '</p><div class="fd-action">' + allButton("all-commit", DECIDING === ALL ? L("Committing…", "Commiteando…") : L("Commit", "Commitear"), " pri") + allButton("all-cancel", L("Cancel", "Cancelar")) + "</div></div>" + allError(ALL) + "</section>";
  }
  function commitHtml(d, b) {
    var p = PLAN[d.id];
    if (!p) return b("commit-ask", DECIDING === d.id ? L("Looking…", "Mirando…") : L("Commit it", "Commitear"), " pri");
    return '<div class="rq-commit"><p>' + (p.repos.length > 1 ? L("One commit in each repository, with this and nothing else:", "Un commit en cada repositorio, con esto y nada más:") : L("One commit, with this and nothing else:", "Un commit, con esto y nada más:")) + "</p>" + p.repos.map(function (r) { return "<p><b>" + esc(r.repo) + "</b></p>" + '<ul class="rq-commits">' + r.files.map(function (f) { return "<li><code>" + esc(f) + "</code></li>"; }).join("") + "</ul>"; }).join("") +
      branchHtml(p, d.id) +
      (p.later && p.later.length ? '<p class="fd-note">' + L("They changed again afterwards: what you reviewed is what goes, and the rest stays uncommitted. ", "Volvieron a cambiar después: va lo que revisaste, y el resto queda sin commitear. ") + p.later.map(function (f) { return "<code>" + esc(f) + "</code>"; }).join(", ") + "</p>" : "") +
      (p.left.length ? '<p class="fd-note">' + L("Not included, because git ignores them: ", "No van, porque git los ignora: ") + p.left.map(function (f) { return "<code>" + esc(f) + "</code>"; }).join(", ") + "</p>" : "") +
      '<label for="rq-message">' + L("Message", "Mensaje") + '</label><textarea id="rq-message" class="rq-ctx" rows="2" maxlength="5000" data-message="' + esc(d.id) + '">' + esc(p.message) + "</textarea>" +
      '<p class="fd-note">' + L("The project's checks run as in any commit. Nothing is pushed.", "Corren los controles del proyecto, como en cualquier commit. No se sube nada.") + '</p><div class="fd-action">' + b("commit-yes", DECIDING === d.id ? L("Committing…", "Commiteando…") : L("Commit", "Commitear"), " pri") + b("commit-no", L("Cancel", "Cancelar")) + "</div></div>";
  }
  function decideHtml(d) {
    var r = d.review, own = (d.touched || []).filter(function (f) { return f.own; }), hand = own.filter(function (f) { return !f.undo || f.fixed; });
    if (!r) return "";
    var b = function (action, text, cls) { return '<button type="button" class="button' + (cls || "") + '" data-action="' + action + '" data-k="' + esc(d.id) + '"' + (DECIDING ? " disabled" : "") + ">" + text + "</button>"; };
    var WHY = { secret: L("it has what may be a secret, which is not kept", "tiene lo que puede ser un secreto, y eso no se guarda"), long: L("its diff is too long", "su diff es demasiado largo"), ignored: L("git ignores it", "git lo ignora"), binary: L("it is binary", "es binario"), shared: L("another batch changed it at the same time", "otra tanda lo cambió a la vez") };
    var err = DERR[d.id] ? '<p class="fd-msg error" role="alert">' + esc(DERR[d.id]) + "</p>" : "";
    if (r.state === "discarded") return '<section class="rq-decide"><p>↩ ' + L("You discarded it: its files are as they were before.", "Lo descartaste: sus archivos quedaron como estaban antes.") + "</p>" + err + "</section>";
    if (r.commits) return '<section class="rq-decide"><p>✔ ' + L("You accepted it and it is committed, not pushed:", "Lo aceptaste y está commiteado, sin subir:") + '</p><ul class="rq-commits">' + r.commits.map(function (c) { return "<li><code>" + esc(c.hash.slice(0, 9)) + "</code> " + esc(c.repo) + " · " + esc(c.branch) + "</li>"; }).join("") + "</ul>" + err + "</section>";
    var news = own.filter(function (f) { return f.state === "added"; }).length, rest = own.length - news;
    var discard = hand.length ? "" : SURE === d.id
      ? '<div role="alert"><p>' + L("This ", "Esto ") + [news ? L("deletes ", "borra ") + pl(news, ["new file", "new files", "archivo nuevo", "archivos nuevos"]) : "", rest ? L("undoes what it changed in ", "deshace lo que cambió en ") + pl(rest, ["file", "files", "archivo", "archivos"]) : ""].filter(Boolean).join(L(" and ", " y ")) + L(". What you had changed yourself stays.", ". Lo que habías cambiado vos queda.") + "</p>" + '<div class="fd-action">' + b("decide-discard", L("Yes, discard", "Sí, descartar"), " pri") + b("decide-no", L("Cancel", "Cancelar")) + "</div></div>"
      : b("decide-sure", L("Discard", "Descartar"));
    return '<section class="rq-decide">' + (r.state === "accepted" ? "<p>✔ " + L("You accepted it. It is not committed from here yet.", "Lo aceptaste. Todavía no se commiteó desde acá.") + "</p>" : SURE === d.id ? "" : "<p><b>" + L("Does it stay?", "¿Queda?") + "</b></p>") +
      '<div class="fd-action">' + (r.state === "accepted" || SURE === d.id ? "" : b("decide-accept", DECIDING === d.id ? L("Saving…", "Guardando…") : L("Accept", "Aceptar"), " pri")) + (r.state === "accepted" && SURE !== d.id && !PLAN[d.id] ? commitHtml(d, b) : "") + (PLAN[d.id] ? "" : discard) + "</div>" + (r.state === "accepted" && PLAN[d.id] ? commitHtml(d, b) : "") +
      (hand.length ? '<p class="fd-note">' + L("It can only be discarded by hand: ", "Solo se puede descartar a mano: ") + hand.map(function (f) { return "<code>" + esc(f.path) + "</code> (" + (WHY[f.fixed] || L("it is from before this version", "es de antes de esta versión")) + ")"; }).join(", ") + ".</p>" : "") + err + "</section>";
  }
  // The rules it was about, with whether their tests notice when they break: that is what says if the test is any good.
  function rulesHtml(d) {
    var S = window.specsBrain, xs = d.rules || [];
    if (!xs.length || !S || !S.verdict) return "";
    var rows = xs.map(function (x) { return S.verdict(x.brain, x.feature, x.rule); });
    return '<section class="rq-answer"><h5>' + L("The rules, and what their tests are worth", "Las reglas, y cuánto valen sus tests") + '</h5><ul class="rq-asked">' + rows.map(function (h, i) { return "<li>" + (h || "<code>" + esc(xs[i].rule) + "</code> " + L("(it is no longer in the page)", "(ya no está en la página)")) + "</li>"; }).join("") + "</ul></section>";
  }
  function htmlPending() {
    var xs = toReview(), kept = (HIST || []).filter(function (x) { return x.review === "accepted" && !x.committed; });
    // An accepted one stays at hand, to commit it: it no longer waits, so it does not count.
    var more = kept.length ? commitAllHtml(kept.length) + fold("kept", true, L("Accepted, not committed from here", "Aceptados, sin commitear desde acá") + ' <span class="chip">' + num(kept.length) + "</span>", kept.map(entryRow).join("")) : "";
    if (!xs.length) return more && '<section class="rq-review rq-pending">' + more + "</section>";
    return '<section class="rq-review rq-pending"><h3>' + L("What the agent changed", "Lo que cambió el agente") + ' <span class="chip">' + num(xs.length) + '</span></h3><p class="fd-note">' + L("Look at each request and say if it stays. Accepting commits nothing.", "Mirá cada pedido y decí si queda. Aceptar no commitea nada.") + "</p>" + acceptAllHtml(xs) + xs.map(entryRow).join("") + more + "</section>";
  }
  function htmlHistory() {
    if (!ED) return '<p class="fd-note">' + L("The history needs the served viewer: this page was opened as a file.", "El historial necesita el visor servido: esta página se abrió como archivo.") + "</p>";
    if (HERR) return '<p class="fd-msg error">' + L("The history could not be read: ", "No se pudo leer el historial: ") + esc(HERR) + "</p>";
    if (!HIST) return '<p class="fd-note">' + L("Reading the history…", "Leyendo el historial…") + "</p>";
    if (!KEPT) return '<p class="fd-note">' + L("This machine has no user folder to keep it in.", "Esta máquina no tiene una carpeta de usuario donde guardarlo.") + "</p>";
    if (!HIST.length) return '<p class="fd-note">' + L("Nothing yet. From now on, each request to the agent is kept here: what you asked, what it answered, the files it changed and the commits.", "Todavía no hay nada. Desde ahora, cada pedido al agente queda acá: qué pediste, qué respondió, qué archivos cambió y los commits.") + "</p>";
    var day = "";
    return '<p class="fd-note">' + L("It is kept on this machine, outside the project.", "Se guarda en esta máquina, fuera del proyecto.") + "</p>" + HIST.map(function (x) {
      var d = dayOf(x.created), head = d !== day ? '<h3 class="rq-day">' + esc(d) + "</h3>" : "";
      day = d;
      return head + entryRow(x);
    }).join("");
  }
  // A request of the history, folded: the same in the history and in what waits for a decision.
  function entryRow(x) {
      var STATE = { interrupted: [L("Cut short", "Se cortó"), "no"] }, KEEP = { pending: [L("To review", "A revisar"), "missing"], accepted: [x.committed ? L("Committed", "Commiteado") : L("Accepted", "Aceptado"), "ok"], discarded: [L("Discarded", "Descartado"), "na"] }[x.review], s = STATE[x.status] || status(x.status), own = x.files.filter(function (f) { return f.own; }).length, type = def(x.type);
      var what = x.asked.length === 1 ? x.asked[0] : x.asked.length ? pl(x.asked.length, type && type.unit ? type.unit : ["item", "items", "ítem", "ítems"]) : x.label;
      return '<details class="rq-entry" data-fold="h:' + esc(x.id) + '"' + (FOLDS["h:" + x.id] ? " open" : "") + '><summary><span class="rq-entry-top"><b>' + esc(type ? nameOf(x.type) : x.label) + '</b><span class="fd-state ' + s[1] + '">' + s[0] + "</span>" + (KEEP ? '<span class="fd-state ' + KEEP[1] + '">' + KEEP[0] + "</span>" : "") + "</span>" +
        '<span class="rq-entry-what">' + esc(what) + (x.batch && x.batch.of > 1 ? " · " + L("batch " + x.batch.n + " of " + x.batch.of, "tanda " + x.batch.n + " de " + x.batch.of) : "") + "</span>" +
        "<small>" + hourOf(x.created) + (x.total ? " · " + figures(x.resolved, x.total - x.resolved) : "") + (x.finished ? " · " + L(plural(own, "file edited", "files edited"), plural(own, "archivo editado", "archivos editados")) + " · " + (x.commits ? plural(x.commits, "commit", "commits") : L("no commits", "sin commits")) : "") + "</small></summary>" + (FOLDS["h:" + x.id] ? '<div class="rq-entry-body">' + entryHtml(x.id) + "</div>" : "") + "</details>";
  }
  // The steps come from the server in English: what it did with each thing, in the viewer's language.
  var DID = [["Not allowed: ", "Not allowed", "No se le permitió"], ["Runs: ", "Ran", "Corrió"], ["Reads ", "Read", "Leyó"], ["Edits ", "Edited", "Editó"], ["Writes ", "Wrote", "Escribió"], ["Searches ", "Searched", "Buscó"]];
  function stepHtml(s) {
    for (var i = 0; i < DID.length; i++) if (s.indexOf(DID[i][0]) === 0) {
      var rest = s.slice(DID[i][0].length);
      return "<li><b>" + L(DID[i][1], DID[i][2]) + "</b> " + (i ? "<code>" + esc(rest) + "</code>" : stepHtml(rest).replace(/^<li>|<\/li>$/g, "")) + "</li>";
    }
    // What it said between one thing and the next: its marks are drawn, and it is one paragraph whatever it starts with.
    return '<li class="rq-thought">' + (window.viewerMarkdown ? window.viewerMarkdown("\u200b" + s) : esc(s)) + "</li>";
  }
  // asked: the cards (<li>) of what it was about, or nothing if its title already says it. open: its answer starts in view.
  function htmlTalk(t, asked, open, unit, more) {
    var steps = t.steps || [], text = answerOf(t), last = steps.length ? steps[steps.length - 1].replace(/…$/, "") : "";
    // The answer itself also comes as the last step, cut.
    if (last && String(t.result || "").trim().replace(/\s+/g, " ").indexOf(last) === 0) steps = steps.slice(0, -1);
    var pr = PROVS.filter(function (p) { return p.id === t.provider; })[0], who = pr ? esc(pr.name) : L("the agent", "el agente"), n = (asked || []).length;
    var cards = n ? '<ul class="rq-asked">' + asked.join("") + "</ul>" : "";
    var files = (t.changes || []).map(function (c) { return "<li><b>" + esc(c.repo) + "</b>: " + c.files.map(function (a) { return "<code>" + esc(a) + "</code>"; }).join(" ") + "</li>"; }).join("");
    return '<div class="rq-talk"><section class="rq-you"><h5>' + L("What you asked", "Lo que pediste") + "</h5>" + (n > 3 ? fold(t.id + ":items", false, pl(n, unit || ["item", "items", "ítem", "ítems"]), cards) : cards) +
      (t.request ? fold(t.id + ":request", false, L("The full request, as the agent received it", "El pedido completo, como lo recibió el agente") + L("", " (en inglés)"), asMarkdown(t.request)) : "") + "</section>" +
      (text ? '<section class="rq-answer">' + (open ? "<h5>" + L("What " + who + " answered", "Lo que respondió " + who) + "</h5>" + asMarkdown(text) : fold(t.id + ":answer", false, L("What " + who + " answered", "Lo que respondió " + who), asMarkdown(text))) + "</section>" : "") +
      (steps.length ? fold(t.id + ":steps", false, L("How it did it, step by step", "Cómo lo hizo, paso a paso") + ' <span class="chip">' + num(steps.length + (t.earlierSteps || 0)) + "</span>", (t.earlierSteps ? '<p class="fd-note">' + L("The first " + num(t.earlierSteps) + " are not kept: these are the last " + num(steps.length) + ".", "Los primeros " + num(t.earlierSteps) + " no se guardan: estos son los últimos " + num(steps.length) + ".") + "</p>" : "") + '<ol class="rq-steps">' + steps.map(stepHtml).join("") + "</ol>") : "") +
      (more || "") + (files ? '<div class="sp-changes"><small>' + L("Changed in the repos, uncommitted:", "Cambió en los repos, sin commitear:") + "</small><ul>" + files + "</ul></div>" : "") + "</div>";
  }
  // "Today 17:05", "Yesterday 18:02" or the date.
  function dayOf(ms) {
    var d = new Date(ms), t = new Date(), lang = L("en", "es"), y = new Date(t.getFullYear(), t.getMonth(), t.getDate() - 1);
    return d.toDateString() === t.toDateString() ? L("Today", "Hoy") : d.toDateString() === y.toDateString() ? L("Yesterday", "Ayer") : d.toLocaleDateString(lang, d.getFullYear() === t.getFullYear() ? { day: "numeric", month: "long" } : { day: "numeric", month: "long", year: "numeric" });
  }
  var hourOf = function (ms) { var d = new Date(ms); return ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2); };
  var figuresRun = function (ts) { var ok = 0, allItem = 0; ts.forEach(function (t) { (t.outcomes || []).forEach(function (x) { allItem++; if (x.resolved) ok++; }); }); return figures(ok, allItem - ok); };
  var figures = function (ok, no) { return L(num(ok) + " resolved · " + num(no) + " could not be resolved", plural(ok, "resuelto", "resueltos") + " · " + num(no) + " sin resolver"); };
  // The retry icon: the words go in its tooltip, so the card keeps its width for what the agent said.
  var ICON_AGAIN = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"></path><path d="M21 3v5h-5"></path></svg>';
  // Measured after the batch, still pending, and the agent said why.
  var askOf = function (r) { return !r.ok && r.m && r.m.code === "follows" && r.m.agent; };
  // What a run left, item by item: first what was not resolved (with "Request again"), then what was resolved.
  function htmlResults(LT) {
    var type = typeOfRun(LT), d = def(type), rs = [];
    Object.keys(E.res).forEach(function (k) { var r = E.res[k]; if (r.l === LT.id) rs.push({ k: k.slice(type.length + 1), r: r }); });
    if (!rs.length) return "";
    var MAX = 200;
    var li = function (x) {
      var r = x.r, bodyContent = r.it && d && d.card ? titled(d.card(r.it, false), type, x.k) : "<code>" + esc(x.k) + "</code>";
      // The agent looked and explained why it cannot be closed by reading the code: it is not a failure, it waits for a person.
      var asks = askOf(r), more = asks && d && d.decide && r.it ? d.decide(r.it, r) : "";
      var status = asks ? '<p class="rq-status ask">' + L("It is up to you. The agent says: ", "Te toca decidir a vos. El agente dice: ") + "«" + esc(r.m.agent) + "»</p>" + more : r.ok ? '<p class="rq-status ok">✔ ' + TEXTS.resolved + (r.c ? " · " + textChange(r.c) : "") + "</p>" : '<p class="rq-status no">✕ ' + TEXTS.couldNot + ": " + textReason(r.m) + "</p>";
      status += htmlExplained(r.e);
      return '<li class="sp-request-item rq-res' + (r.ok ? " ok" : asks ? " ask" : " no") + '"><div>' + bodyContent + status + "</div>" + (!r.ok && r.it ? '<button type="button" class="button small rq-again" data-action="other-time" data-type="' + esc(type) + '" data-k="' + esc(x.k) + '" title="' + esc(TEXTS.otherTime) + '" aria-label="' + esc(TEXTS.otherTime) + '">' + ICON_AGAIN + "</button>" : "") + "</li>";
    };
    var ask = rs.filter(function (x) { return askOf(x.r); }), no = rs.filter(function (x) { return !x.r.ok && !askOf(x.r); }), ok = rs.filter(function (x) { return x.r.ok; });
    var mas = function (n) { return n > MAX ? '<p class="fd-note">' + L("And " + num(n - MAX) + " more.", "Y " + num(n - MAX) + " más.") + "</p>" : ""; };
    return '<div class="rq-results">' +
      (ask.length ? "<h4>" + L("For you to decide", "Para que decidas vos") + ' <span class="chip">' + num(ask.length) + '</span></h4><ul class="sp-requests">' + ask.slice(0, MAX).map(li).join("") + "</ul>" + mas(ask.length) : "") +
      (no.length ? "<h4>" + TEXTS.couldNot + ' <span class="chip">' + num(no.length) + '</span></h4><ul class="sp-requests">' + no.slice(0, MAX).map(li).join("") + "</ul>" + mas(no.length) : "") +
      (ok.length ? '<details class="tf"' + (no.length + ask.length ? "" : " open") + "><summary>" + TEXTS.resolved + ' <span class="chip">' + num(ok.length) + '</span></summary><ul class="sp-requests">' + ok.slice(0, MAX).map(li).join("") + "</ul>" + mas(ok.length) + "</details>" : "") + "</div>";
  }
  // "claude-opus-5-6" → "Opus 5.6"; any other id is shown as the agent says it.
  function modelName(id) {
    var m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id);
    return m ? m[1].charAt(0).toUpperCase() + m[1].slice(1) + " " + m[2] + (m[3] ? "." + m[3] : "") : id;
  }
  // The version that really answered, which an alias does not say.
  function htmlUsedModel(ts) {
    var names = [];
    ts.forEach(function (t) { var n = t.usedModel ? modelName(String(t.usedModel)) : ""; if (n && names.indexOf(n) < 0) names.push(n); });
    return names.length ? '<span class="rq-model">' + L("Model used: ", "Modelo usado: ") + esc(names.join(", ")) + "</span>" : "";
  }
  // What the run left different in the rules, measured by the server: each one with its feature and use case, to go and see it.
  function htmlChanged(LT) {
    var xs = LT.changed, T = LT.tests, out = "";
    if (!xs) return "";
    var count = function (how) { return xs.filter(function (x) { return x.how === how; }).length; }, tests = xs.reduce(function (n, x) { return n + x.tests; }, 0);
    var HOW = { "new": [L("New", "Nueva"), "ok"], tests: [L("One more test", "Sumó un test"), "ok"], first: [L("Has a test now", "Ahora tiene test"), "ok"], rewritten: [L("Rewritten", "Reescrita"), "na"], moved: [L("Changed use case", "Cambió de caso"), "na"], removed: [L("Removed", "Quitada"), "missing"], breaks: [L("Can be checked", "Se puede comprobar"), "ok"] };
    var said = [];
    if (count("new")) said.push(pl(count("new"), ["new rule", "new rules", "regla nueva", "reglas nuevas"]));
    var first = xs.filter(function (x) { return x.first; }).length;
    if (first) said.push(pl(first, ["rule that had no test has one now", "rules that had no test have one now", "regla que no tenía test ahora tiene", "reglas que no tenían test ahora tienen"]));
    if (tests) said.push(pl(tests, ["test linked", "tests linked", "test vinculado", "tests vinculados"]));
    if (count("breaks")) said.push(pl(count("breaks"), ["rule whose test can now be checked", "rules whose tests can now be checked", "regla cuyo test ya se puede comprobar", "reglas cuyos tests ya se pueden comprobar"]));
    if (count("rewritten")) said.push(pl(count("rewritten"), ["rule rewritten", "rules rewritten", "regla reescrita", "reglas reescritas"]));
    if (count("moved")) said.push(pl(count("moved"), ["rule changed use case", "rules changed use case", "regla cambió de caso", "reglas cambiaron de caso"]));
    if (count("removed")) said.push(pl(count("removed"), ["rule removed", "rules removed", "regla quitada", "reglas quitadas"]));
    if (!xs.length) out = "<p>" + L("The rules are the same as before.", "Las reglas quedaron igual que antes.") + "</p>";
    else {
      var groups = [], by = {};
      xs.forEach(function (x) { var k = x.feature + "|" + (x["case"] ? x["case"].id : ""); if (!by[k]) { by[k] = { x: x, xs: [] }; groups.push(by[k]); } by[k].xs.push(x); });
      out = "<p><b>" + said.join(" · ") + "</b></p>" + (!first && !count("new") && (tests || count("breaks")) ? "<p>" + L("All these rules already had a test: the number of untested ones doesn't go down with this.", "Todas estas reglas ya tenían test: con esto no baja el número de las que no tienen.") + "</p>" : "") + groups.map(function (g) {
        var x = g.x, c = x["case"], href = c ? "#/c/" + encodeURIComponent(x.feature + "|" + c.id) : "#/f/" + encodeURIComponent(x.brain + "/" + x.feature);
        return '<h4><a href="' + esc(href) + '">' + esc(x.featureName) + (c ? " › " + esc(c.name) : "") + "</a></h4><ul>" + g.xs.map(function (r) {
          return "<li>" + '<span class="fd-state ' + HOW[r.first ? "first" : r.how][1] + '">' + HOW[r.first ? "first" : r.how][0] + "</span> " + esc(r.text) + " <small>" + esc(r.brain) + (r.tests ? " · " + pl(r.tests, ["test", "tests", "test", "tests"]) : "") + "</small></li>";
        }).join("") + "</ul>";
      }).join("") + (LT.shared ? "<small>" + L("Another request was working at the same time: some of these changes may be its own.", "Otro pedido trabajaba a la vez: algunos de estos cambios pueden ser suyos.") + "</small>" : "");
    }
    if (T) out += '<p class="' + (T.started ? "" : "sp-untested") + '">' + (T.started ? tests ? L("The tests were run again by themselves, to include the new ones, and then it is checked whether they notice when their rule breaks.", "Los tests se volvieron a correr solos, para incluir los nuevos, y después se comprueba si avisan cuando su regla se rompe.") : L("It is being checked by itself whether the tests notice when their rule breaks.", "Se está comprobando solo si los tests avisan cuando su regla se rompe.")
      : L("The new tests were not run by themselves: ", "Los tests nuevos no se corrieron solos: ") + ({
        off: L("you turned it off.", "lo desactivaste."), never: L("the tests of this project were never run on this machine, and the first time you see the command before.", "los tests de este proyecto nunca se corrieron en esta máquina, y la primera vez ves antes el comando."),
        approve: L("the command is new or changed, and you have to approve it.", "el comando es nuevo o cambió, y lo tenés que aprobar vos."), node: L("the Node the project asks for is not installed. You can install it from there.", "falta instalar el Node que pide el proyecto. Se instala desde ahí."),
        cannot: esc(T.detail || L("they can't run here.", "acá no se pueden correr.")) })[T.why]) + ' <a href="#/specs">' + (T.started ? L("See the result", "Ver el resultado") : L("Go to Specifications", "Ir a Especificaciones")) + "</a></p>";
    return '<section class="rq-changed"><h3>' + L("What changed", "Qué cambió") + "</h3>" + out + "</section>";
  }
  function htmlRun(LT) {
    var d = def(typeOfRun(LT)); if (!d || !d.tracking) return "";
    var o = d.tracking, u = unitOf(typeOfRun(LT)), ts = batches(LT);
    var v = LT.status !== "finished" || ts.some(live), done = ts.filter(function (t) { return !live(t); }).length;
    var byRepo = {}, repos = []; ts.forEach(function (t) { if (!byRepo[t.repo]) { byRepo[t.repo] = []; repos.push(t.repo); } byRepo[t.repo].push(t); });
    var bodyContent = repos.map(function (r) { return '<div class="sp-repo"><h4>' + esc(r) + "</h4><ul>" + byRepo[r].map(function (t) { return htmlBatch(t, o, u, d, typeOfRun(LT), LT); }).join("") + "</ul></div>"; }).join("");
    var n = ts.reduce(function (s, t) { return s + ofBatch(d, t).length; }, 0);
    var cost = ts.reduce(function (s, t) { return s + (t.costUsd || 0); }, 0);
    var failed = ts.filter(function (t) { return t.status === "failure"; }).length, cancelled = ts.filter(function (t) { return t.status === "cancelled"; }).length;
    var cab = v ? (LT.status === "reindexing" ? o.reindexing || L("Finishing…", "Terminando…") : o.asking(n, repos.length)) : L("Finished", "Terminó") + " · " + esc(nameOf(typeOfRun(LT)));
    // A cancelled run does not get to report its cost: it says so instead of showing it as if nothing had been spent.
    var noCost = ts.filter(function (t) { return t.status === "cancelled" && typeof t.costUsd !== "number"; }).length;
    var end = !v
      ? '<div class="sp-end"><b>' + L("Actual cost: ", "Costo real: ") + dollars(cost) + "</b>" +
        (noCost ? '<small class="rq-none-cost">' + L(" (without the canceled batches: the agent reports no cost for them)", " (sin las tandas canceladas: el agente no informa su costo)") + "</small>" : "") + "<span>" + figuresRun(ts) + (o.summary ? " · " + o.summary(ts) : "") +
        (failed ? " · " + pl(failed, ["batch failed", "batches failed", "tanda falló", "tandas fallaron"]) : "") + (cancelled ? " · " + pl(cancelled, ["batch canceled", "batches canceled", "tanda cancelada", "tandas canceladas"]) : "") + ".</span>" + htmlUsedModel(ts) +
        (LT.error ? '<p class="fd-msg error">' + esc(LT.error) + "</p>" : "") + "</div>" + htmlResults(LT)
      : '<div class="sp-end"><span>' + L("Cost so far: ", "Costo hasta ahora: ") + dollars(cost) + "</span>" + htmlUsedModel(ts) + "</div>";
    return '<section class="sp-run" data-type="' + esc(typeOfRun(LT)) + '"><div class="sp-heading"><h3>' + cab + '</h3><span class="fd-state ' + (v ? "na" : failed ? "no" : "ok") + '">' + L(done + " of " + ts.length + " batches", done + " de " + ts.length + " tandas") + "</span></div>" +
      (LT.created ? '<small class="rq-when">' + L("Requested: ", "Pedido: ") + esc(dayOf(LT.created)) + " " + hourOf(LT.created) + "</small>" : "") +
      '<progress max="' + Math.max(1, ts.length) + '" value="' + done + '"></progress>' + (v ? "" : htmlChanged(LT)) + bodyContent + end +
      '<div class="fd-action">' + (v ? '<button type="button" class="button" data-action="cancel-run" data-k="' + esc(LT.id) + '">' + L("Cancel all", "Cancelar todo") + "</button>" : '<button type="button" class="button" data-action="close-run" data-k="' + esc(LT.id) + '">' + L("Close the summary", "Cerrar el resumen") + "</button>") + "</div></section>";
  }

  // ---------- Request all: one run per type ----------
  // What can be sent now: the types without a run in progress, up to CAP each.
  function sendable(only) {
    return typesInList().filter(function (t) { return !only || t === only; }).filter(function (t) { var d = def(t); return d && d.run && !runLive(runOf(t)); })
      .map(function (t) { return { type: t, items: itemsOf(t).slice(0, CAP) }; });
  }
  // Sends these items now, already confirmed on their screen with how many they are and what they cost: they go into the list (that is
  // how their outcome is followed) and only their type is sent.
  function sendNow(type, items) {
    items.filter(valid).forEach(function (x) { E.items = E.items.filter(function (y) { return y.type !== type || y.k !== x.k; }); E.items.push(x); delete E.res[type + "|" + x.k]; });
    change();
    requestAll(type);
  }
  function requestAll(only) {
    var ms = sendable(only), pr = provider(), mo = model();
    if (!ms.length || !AG || !pr || ASKING) return;
    ASKING = true; ERROR = ""; paint();
    var errors = [], noSession = "", chain = Promise.resolve();
    // One by one: if the server rejects a type, the others still go out.
    ms.forEach(function (m) {
      chain = chain.then(function () {
        // Nobody is signed in: the other types would get the same answer.
        if (noSession) { errors.push(noSession); return; }
        var bodyContent = withContexts(m.type, def(m.type).run(m.items), m.items);
        bodyContent.provider = pr.id; if (mo) bodyContent.model = mo.id;
        bodyContent.parallel = E.parallel;
        return call("/api/agent/run", bodyContent).then(function (j) {
          if (j && j.run) {
            E.hidden = E.hidden.filter(function (id) { return id !== j.run.id; });
            RUNS = [j.run].concat(RUNS.filter(function (l) { return l.id !== j.run.id; }));
            JOBS = (j.jobs || []).concat(JOBS);
          }
        }, function (e) { if (NO_SESSION.test(e.message)) noSession = said(e.message); errors.push(noSession || nameOf(m.type) + ": " + e.message); });
      });
    });
    chain.then(function () {
      ASKING = false;
      // What went out is followed in "Working"; if nothing went out, it stays in "To request" with the error.
      if (only && errors.length === ms.length) { E.panel = true; E.stage = "request"; save(); }
      if (errors.length < ms.length) { E.stage = "working"; E.panel = true; save(); }
      if (errors.length) ERROR = L("It could not be sent: ", "No se pudo mandar: ") + errors.filter(function (x, i) { return errors.indexOf(x) === i; }).join(" · ");
      paint(); update();
    });
  }
  // ---------- What the person adds to an item (optional) ----------
  // A type that already keeps a note of its own (a draft, a code change) edits that one: { of(it), put(it, text) }.
  function contextOf(it) { var d = def(it.type); return String((d && d.context ? d.context.of(it) : it.context) || ""); }
  function putContext(it, text) {
    var d = def(it.type);
    if (d && d.context) d.context.put(it, text); else if (text.trim()) it.context = text; else delete it.context;
    save();
  }
  var ownNote = function (type) { var d = def(type); return !!(d && d.context); };
  function withContexts(type, bodyContent, items) {
    if (ownNote(type)) return bodyContent;
    var xs = bodyContent.files || bodyContent.items || bodyContent.rules || bodyContent.problems || [];
    xs.forEach(function (x, i) { if (items[i] && items[i].context) x.context = items[i].context.trim(); });
    return bodyContent;
  }
  function htmlContext(x) {
    var text = contextOf(x), d = def(x.type), id = "ctx:" + x.type + "|" + x.k;
    return fold(id, !!text, d && d.context && d.context.title ? d.context.title() : L("Add context (optional)", "Agregar contexto (opcional)"),
      '<textarea class="rq-ctx" rows="2" maxlength="2000" data-ctx="' + esc(x.k) + '" data-type="' + esc(x.type) + '" aria-label="' + esc(L("Context for the agent", "Contexto para el agente")) + '" placeholder="' + esc(L("E.g. this endpoint is used by another team; look at how orders does it", "P. ej.: este endpoint lo usa otro equipo; mirá cómo lo hace pedidos")) + '">' + esc(text) + "</textarea>");
  }
  // As it was sent. The types with their own note already show it in their card.
  function saidContext(x) { return x && x.context && !ownNote(x.type) ? '<p class="rq-added"><b>' + L("You added: ", "Agregaste: ") + "</b>" + esc(x.context) + "</p>" : ""; }
  function mdOf(type) {
    var its = itemsOf(type), with_ = ownNote(type) ? [] : its.filter(function (x) { return x.context; });
    return def(type).md.text(its) + (with_.length ? "\nWhat the person added to some of them:\n" + with_.map(function (x) { return "- " + keyOf(x) + ": " + x.context.replace(/\s+/g, " ").trim(); }).join("\n") + "\n" : "");
  }
  // The .md: each type's part, one after the other, for any agent with access to the repos.
  function md() {
    var ts = typesInList().filter(function (t) { var d = def(t); return d && d.md; });
    if (!ts.length) return null;
    if (ts.length === 1) return { file: def(ts[0]).md.file, text: mdOf(ts[0]) };
    return { file: "flowbrain-request.md", text: ts.map(function (t) { return mdOf(t); }).join("\n---\n\n") };
  }
  // Downloads a text file with the page's document: true if the browser allowed it.
  function download(file, text) {
    try {
      var blob = new Blob([text], { type: "text/markdown;charset=utf-8" }), url = URL.createObjectURL(blob), a = document.createElement("a");
      a.href = url; a.download = file; document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
      return true;
    } catch (e) { return false; }
  }

  // ---------- The panel and the "Agent" button ----------
  var buttonP = function (b, pri) { return '<button type="button" class="button' + (pri ? " pri" : "") + '" data-action="' + b[0] + '"' + (b[2] ? " disabled" : "") + ">" + b[1] + "</button>"; };
  // What each type has to review: { n: the total, loading: whether some type does not know yet, types: [{ type, n, html }] }.
  function byReview() {
    var out = { n: 0, loading: false, types: [] };
    ORDER.forEach(function (t) {
      var d = def(t), r = d && d.review ? d.review() : null;
      if (!r) return;
      out.n += r.n || 0; if (r.loading) out.loading = true;
      out.types.push({ type: t, n: r.n || 0, html: r.html || "" });
    });
    return out;
  }
  // The stage numbers: what can be requested (what is not in a run), what is in a run and what
  // waits for a decision. The button adds the first and the last: what waits for the person.
  function counts() {
    var liveItem = inBatches(), working = E.items.filter(function (x) { return liveItem[x.type + "|" + keyOf(x)]; }).length;
    return { request: E.items.length - working, working: working, review: byReview().n + toReview().length, history: HIST ? HIST.length : null };
  }
  function htmlStages(c) {
    var et = { request: L("To request", "Por pedir"), working: L("Working", "Trabajando"), review: L("To review", "A revisar"), history: L("History", "Historial") };
    return '<div class="seg rq-stages" role="tablist" aria-label="' + esc(L("Stages", "Etapas")) + '">' + STAGES.map(function (e) {
      var on = E.stage === e;
      return '<button type="button" class="sb' + (on ? " on" : "") + '" role="tab" aria-selected="' + on + '" data-action="stage" data-k="' + e + '">' + et[e] + (c[e] === null ? "" : ' <span class="rq-num">' + num(c[e]) + "</span>") + "</button>";
    }).join("") + "</div>";
  }
  // ---------- Where each request comes from ----------
  // The title of a card takes to its place, with the rest of the screen dimmed (viewer-spotlight). Each screen says how to
  // find its things with finder(fn): fn(type, item) is true if it takes care. For the others, its "Request" button is looked
  // for in the screen of the type.
  var FINDERS = [], HOME = { drift: "#/contracts", assign: "#/unassigned", fidelity: "#/fidelity", draft: "#/drafts", feature: "#/features" };
  function titled(html, type, k) {
    return html.replace(/^<p class="(sp-text[^"]*)"([^>]*)>([\s\S]*?)<\/p>/, function (_, cls, more, text) {
      return '<p class="' + cls + '"' + more + '><button type="button" class="rq-go" data-action="locate" data-type="' + esc(type) + '" data-k="' + esc(k) + '" title="' + esc(L("See it in its place", "Verlo en su lugar")) + '">' + text + "</button></p>";
    });
  }
  function rowOf(type, k) {
    var d = def(type), bs = document.querySelectorAll('[data-action="request"][data-type="' + type + '"]'), best = null, few = Infinity;
    for (var i = 0; i < bs.length; i++) {
      var ks = d && d.keys && bs[i].offsetParent !== null ? d.keys(bs[i].getAttribute("data-k"), {}) : [];
      // A button may be of many items ("Request them all"): the one of the fewest is the nearest.
      if (ks.indexOf(k) >= 0 && ks.length < few) { best = bs[i]; few = ks.length; }
    }
    return best && few === 1 ? best.closest("li, tr, article, section") : null;
  }
  function locate(type, k) {
    var r = E.res[type + "|" + k], it = INDEX[type + "|" + k] || (r && r.it);
    if (!it) return;
    // On a narrow screen the panel covers what is going to be shown.
    if (window.innerWidth && window.innerWidth <= 880 && E.panel) { E.panel = false; save(); paint(); }
    if (FINDERS.some(function (f) { return f(type, it); })) return;
    if (!HOME[type] || !window.spotlightBrain) return;
    var tries = 0, look = function () { if (!window.spotlightBrain.on(function () { return rowOf(type, k); }) && ++tries < 20) setTimeout(look, 100); };
    if (String(location.hash).indexOf(HOME[type]) !== 0) location.hash = HOME[type];
    setTimeout(look, 50);
  }
  // The list's cards, grouped by type. blocked: true for what is in a run in progress, false for the rest.
  function htmlGroups(blocked) {
    var liveItem = inBatches(), ts = typesInList(), out = [];
    ts.forEach(function (t) {
      var d = def(t), xs = itemsOf(t).filter(function (x) { return !!liveItem[t + "|" + keyOf(x)] === blocked; });
      if (!xs.length) return;
      out.push({ t: t, d: d, xs: xs });
    });
    return out.map(function (g) {
      return '<section class="rq-group" data-type="' + esc(g.t) + '">' + (out.length > 1 || blocked ? '<h3>' + esc(nameOf(g.t)) + ' <span class="chip">' + num(g.xs.length) + "</span></h3>" : "") + '<ul class="sp-requests">' + g.xs.map(function (x) {
        return '<li class="sp-request-item"><div>' + (g.d && g.d.card ? titled(g.d.card(x, blocked), g.t, x.k) : "<code>" + esc(x.k) + "</code>") + (blocked ? saidContext(x) + '<p class="rq-status na">' + TEXTS.working + "</p>" : htmlContext(x)) + "</div>" +
          (blocked ? "" : '<button type="button" class="button small" data-action="remove" data-type="' + esc(g.t) + '" data-k="' + esc(x.k) + '" aria-label="' + L("Remove from the list", "Quitar de la lista") + '">' + L("Remove", "Quitar") + "</button>") + "</li>";
      }).join("") + "</ul></section>";
    }).join("");
  }
  var goTo = function (e, text) { return '<button type="button" class="button small" data-action="stage" data-k="' + e + '">' + text + "</button>"; };
  // "To request": the usual (provider, model, cost, "Request all", .md, "Empty"), without what is already in a run.
  function htmlRequest(c) {
    var liveItem = inBatches(), ts = typesInList().filter(function (t) { return itemsOf(t).some(function (x) { return !liveItem[t + "|" + keyOf(x)]; }); });
    var pr = provider(), mo = model(), running = runsVisible().some(runLive);
    var free = function (t) { return itemsOf(t).filter(function (x) { return !liveItem[t + "|" + keyOf(x)]; }); };
    var ms = sendable(), send = ms.reduce(function (s, m) { return s + m.items.length; }, 0);
    var sel = AG && pr
      ? selector("request", running) + (c.request > 1 ? parallelHtml() : "")
      : '<p class="fd-note">' + (ED ? L("There's no agent installed on this machine", "No hay ningún agente instalado en esta máquina") + (ED.agent && ED.agent.unavailable ? ": " + esc(ED.agent.unavailable) : "") + "." : L("This page is read-only: it can't send the requests.", "Esta página es de solo lectura: no puede mandar los pedidos.")) +
        L(" Download the .md and give it to your agent (with access to the repos, not a web chat).", " Descargá el .md y dáselo a tu agente (con acceso a los repos, no un chat web).") + "</p>";
    if (!c.request) {
      var empty = '<p class="fd-note">' + L("Nothing to request. Click «Request» on a rule, a file or a folder, on any screen: it's added here, and only «Request all» sends it.", "No hay nada por pedir. Tocá «Pedir» en una regla, un archivo o una carpeta, en cualquier pantalla: se suma acá, y recién «Pedir todos» lo manda.") + "</p>";
      var othersItem = [];
      if (c.working || runsVisible().length) othersItem.push(goTo("working", L("See what's running", "Ver lo que está en curso")));
      if (c.review) othersItem.push(goTo("review", L("Review what came back", "Revisar lo que volvió")));
      return empty + (othersItem.length ? '<div class="fd-action">' + othersItem.join("") + "</div>" : "");
    }
    // The summary, grouped by type, with its cost; below, the total if there is more than one.
    var costTotal = 0, noEstimate = false;
    var totals = ts.map(function (t) {
      // The type's cost: the sum of what each item in the request estimates (null if any has no estimate).
      var d = def(t), xs = free(t), c2 = d && d.cost && mo ? xs.slice(0, CAP).reduce(function (s, x) { var u = s === null ? null : d.cost(mo, x); return typeof u === "number" ? s + u : null; }, 0) : null;
      if (typeof c2 === "number") costTotal += c2; else noEstimate = true;
      var cost = AG && mo ? "<span>" + L("Estimated cost: ", "Costo estimado: ") + (typeof c2 !== "number" ? L("no estimate for this model: the actual cost shows while it runs", "sin estimación para este modelo: el costo real se ve mientras corre") : (c2 ? "≈ " + dollars(c2) : dollars(0)) + " <small>(" + L("approx., with ", "aprox., con ") + esc(mo.name) + ")</small>") + "</span>" : "";
      return '<div class="sp-totals" data-type="' + esc(t) + '"><b>' + pl(xs.length, unitOf(t)) + "</b>" + (ts.length > 1 ? "<small>" + esc(nameOf(t)) + "</small>" : "") +
        (d && d.summary ? d.summary(xs).filter(Boolean).map(function (s) { return "<span>" + s + "</span>"; }).join("") : "") + cost + "</div>";
    }).join("");
    if (ts.length > 1 && AG && mo) totals += '<div class="sp-totals rq-total"><b>' + L("Total: ", "Total: ") + plural(c.request, L("item", "ítem"), L("items", "ítems")) + "</b><span>" + L("Estimated cost: ", "Costo estimado: ") + "≈ " + dollars(costTotal) + (noEstimate ? L(" (plus what has no estimate)", " (más lo que no tiene estimación)") : "") + "</span></div>";
    var notes = [];
    ts.forEach(function (t) { var d = def(t); if (d && d.notes) notes = notes.concat(d.notes(free(t))); });
    ts.forEach(function (t) { if (AG && free(t).length > CAP) notes.push(L("A request carries up to " + num(CAP) + " per type: it takes the first " + num(CAP) + " of " + num(free(t).length) + " " + esc(nameOf(t)) + "; request the rest when it finishes. The .md carries them all.", "Un pedido lleva hasta " + num(CAP) + " por tipo: lleva los primeros " + num(CAP) + " de " + num(free(t).length) + " (" + esc(nameOf(t)) + "); el resto se pide cuando termine. El .md los lleva todos.")); });
    ts.forEach(function (t) { if (AG && runLive(runOf(t))) notes.push(L("A batch of " + esc(nameOf(t)) + " is running: these go when it finishes (see «Working»).", "Hay un lote de " + esc(nameOf(t)) + " en curso: estos salen cuando termine (mirá «Trabajando»).")); });
    var buttons = '<div class="fd-action">' + buttonP(["request-all", ASKING ? L("Sending…", "Mandando…") : L("Request all", "Pedir todos") + (send ? " (" + num(send) + ")" : ""), !AG || !send || ASKING], true) +
      buttonP(["download-list", L("Download .md", "Descargar .md"), !c.request], false) + buttonP(["empty", L("Empty the list", "Vaciar la lista"), !c.request], false) + "</div>";
    return sel + totals + buttons + notes.map(function (t) { return '<p class="fd-note">' + t + "</p>"; }).join("") + htmlGroups(false);
  }
  // "Working": each run with its progress and, when it ends, how each item ended; below, what the runs in progress carry.
  function htmlWorking(c) {
    var runs = runsVisible();
    if (!runs.length && !c.working) {
      return '<p class="fd-note">' + (AG ? L("Nothing is running. When you click «Request all» in «To request», the progress of each batch shows here, and then how each item ended.", "No hay nada en curso. Cuando tocás «Pedir todos» en «Por pedir», acá se ve el avance de cada tanda y después cómo terminó cada ítem.")
        : L("Nothing runs from this page: without the served viewer and an installed agent, the request goes as a .md (in «To request») and the agent works outside.", "Desde esta página no corre nada: sin el visor servido y un agente instalado, el pedido va como .md (en «Por pedir») y el agente trabaja afuera.")) + "</p>" +
        (c.request ? '<div class="fd-action">' + goTo("request", L("Go to «To request»", "Ir a «Por pedir»")) + "</div>" : "");
    }
    // What is in progress on top: the summaries of finished runs do not push it out of view.
    return runs.filter(runLive).concat(runs.filter(function (LT) { return !runLive(LT); })).map(htmlRun).join("") + htmlGroups(true);
  }
  // "To review": what each type puts (the drafts, the rules to decide).
  function htmlReview(rv) {
    var con = rv.types.filter(function (x) { return x.html; });
    var pend = htmlPending();
    if (!con.length && pend) return pend;
    if (!con.length) return '<p class="fd-note">' + L("Nothing to review. What the agent leaves for you to decide (what it changed, drafts, rules the code doesn't fulfill) shows here.", "No hay nada para revisar. Acá aparece lo que el agente te deja para decidir (lo que cambió, borradores, reglas que el código no cumple).") + "</p>";
    return pend + con.map(function (x) {
      return '<section class="rq-review" data-type="' + esc(x.type) + '">' + (con.length > 1 ? "<h3>" + esc(nameOf(x.type)) + ' <span class="chip">' + num(x.n) + "</span></h3>" : "") + x.html + "</section>";
    }).join("");
  }
  function htmlPanel() {
    var c = counts(), rv = byReview(), e = E.stage;
    var bodyContent = e === "history" ? htmlHistory() : e === "working" ? htmlWorking(c) : e === "review" ? htmlReview(rv) : htmlRequest(c);
    return '<div class="sp-panel-heading"><h2>' + L("Agent", "Agente") + '</h2><button type="button" class="button small" data-action="close-panel" aria-label="' + L("Close the panel", "Cerrar el panel") + '">✕</button></div>' +
      htmlStages(c) +
      (ERROR ? '<p class="fd-msg error">' + esc(ERROR) + "</p>" : NOTE ? '<p class="fd-note">' + esc(NOTE) + "</p>" : "") +
      '<div class="rq-stage" data-stage="' + e + '">' + bodyContent + "</div>";
  }
  // The bar's button: always there (it is the door to the agent), with ONE number: what waits for the person.
  function htmlTray() {
    var c = counts(), n = c.request + c.review, running = runsVisible().some(runLive);
    var title = L(c.request + " to request · " + c.working + " working · " + c.review + " to review", c.request + " por pedir · " + c.working + " trabajando · " + c.review + " a revisar");
    var notice = E.notices.length ? ' <span class="rq-notice" title="' + esc(L("A batch finished: open the panel to see how it ended", "Terminó un lote: abrí el panel para ver cómo terminó")) + '">' + L("finished", "terminó") + "</span>" : running ? ' <span class="rq-live" title="' + esc(L("The agent is working", "El agente está trabajando")) + '">' + L("working…", "trabajando…") + "</span>" : "";
    return '<button type="button" class="button sp-request rq-agent' + (running ? " rq-running" : "") + '" data-action="panel" aria-expanded="' + E.panel + '" aria-controls="request-panel" title="' + esc(title) + '">' +
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"></path><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"></path></svg>' +
      L("Agent", "Agente") + (n ? ' <span class="rq-count" aria-label="' + esc(title) + '">' + num(n) + "</span>" : "") + notice + "</button>";
  }
  // Repaints the panel (keeping the scroll) and the "Agent" button, and leaves room on the right of the page while it is open.
  function paint() {
    var el = elem("request-panel");
    // Someone is typing in the panel (the "Request correction" note): the field is not erased; it repaints on leaving.
    if (el && writingIn(el)) { DEFERRED = true; el = null; }
    if (el) {
      var before = typeof el.scrollTop === "number" ? el.scrollTop : 0;
      el.innerHTML = htmlPanel();
      el.className = "sp-panel" + (E.panel ? " open" : "");
      if (typeof el.scrollTop === "number") el.scrollTop = before;
    }
    var b = elem("request-tray"); if (b) b.innerHTML = htmlTray();
    var body = typeof document !== "undefined" ? document.body : null;
    if (body && body.classList) { if (E.panel) body.classList.add("with-request"); else body.classList.remove("with-request"); }
    adjustHeight(); showEntry();
    if (E.onFinish && !RESOLVING) { RESOLVING = true; setTimeout(resolveStage, 0); }
  }
  var DEFERRED = false;
  // ---------- Width of the panel: its left edge is dragged (or moved with the arrows) and the width is kept ----------
  var WIDTH_KEY = "flowbrain.agentWidth", MIN_W = 360;
  function setWidth(w, keep) {
    if (typeof document === "undefined" || !document.documentElement || !document.documentElement.style) return;
    var max = Math.max(MIN_W, Math.round((typeof innerWidth === "number" ? innerWidth : 1440) * 0.8));
    w = Math.round(Math.min(max, Math.max(MIN_W, w)));
    document.documentElement.style.setProperty("--agent-width", w + "px");
    var h = elem("agent-resize");
    if (h && h.setAttribute) { h.setAttribute("aria-valuenow", String(w)); h.setAttribute("aria-valuemin", String(MIN_W)); h.setAttribute("aria-valuemax", String(max)); }
    if (keep) try { localStorage.setItem(WIDTH_KEY, String(w)); } catch (e) { /* sin almacenamiento */ }
    adjustHeight();
  }
  // ---------- Tooltip of the request links ----------
  // The title of the link, shown at once and also with the keyboard. While it is shown the title is put aside, so the
  // browser does not draw its own on top.
  function startTips() {
    if (typeof document === "undefined" || !document.addEventListener || !document.body || !document.body.appendChild || !document.createElement) return;
    var box = null, on = null;
    var hide = function () {
      if (!on) return;
      if (!on.getAttribute("title") && on.getAttribute("data-tip")) on.setAttribute("title", on.getAttribute("data-tip"));
      on.removeAttribute("data-tip"); on.removeAttribute("aria-describedby"); on = null; box.hidden = true;
    };
    var show = function (ev) {
      var b = ev.target && ev.target.closest ? ev.target.closest('.sp-request[data-action="request"], .rq-again') : null;
      if (b === on) return;
      hide();
      var t = b && b.getAttribute("title");
      if (!t) return;
      if (!box) { box = document.createElement("div"); box.id = "ask-tip"; box.className = "ask-tip"; box.setAttribute("role", "tooltip"); document.body.appendChild(box); }
      on = b; b.setAttribute("data-tip", t); b.removeAttribute("title"); b.setAttribute("aria-describedby", "ask-tip");
      box.textContent = t; box.hidden = false;
      var r = b.getBoundingClientRect(), h = box.offsetHeight, w = box.offsetWidth;
      box.style.left = Math.max(8, Math.min(r.left, document.documentElement.clientWidth - w - 8)) + "px";
      box.style.top = (r.bottom + 6 + h > innerHeight ? Math.max(8, r.top - h - 6) : r.bottom + 6) + "px";
    };
    document.addEventListener("mouseover", show); document.addEventListener("focusin", show);
    document.addEventListener("focusout", hide); document.addEventListener("click", hide, true); document.addEventListener("scroll", hide, true);
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") hide(); });
  }
  function startResize() {
    var h = elem("agent-resize");
    if (!h || !h.addEventListener) return;
    var saved = Number(read(WIDTH_KEY));
    if (saved) setWidth(saved, false);
    var current = function () { var p = elem("request-panel"); return p && p.getBoundingClientRect ? p.getBoundingClientRect().width : 440; };
    h.addEventListener("pointerdown", function (ev) {
      ev.preventDefault();
      if (h.setPointerCapture) h.setPointerCapture(ev.pointerId);
      h.classList.add("dragging"); document.body.classList.add("resizing-agent");
      var move = function (e) { setWidth(innerWidth - e.clientX, false); };
      var up = function () {
        h.removeEventListener("pointermove", move); h.removeEventListener("pointerup", up); h.removeEventListener("pointercancel", up);
        h.classList.remove("dragging"); document.body.classList.remove("resizing-agent");
        setWidth(current(), true);
      };
      h.addEventListener("pointermove", move); h.addEventListener("pointerup", up); h.addEventListener("pointercancel", up);
    });
    // Arrows widen or narrow it; a double click goes back to the usual width.
    h.addEventListener("keydown", function (e) {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault(); setWidth(current() + (e.key === "ArrowLeft" ? 40 : -40), true);
    });
    h.addEventListener("dblclick", function () { setWidth(440, true); });
  }
  function writingIn(el) {
    var a = typeof document !== "undefined" ? document.activeElement : null;
    if (!a || !el.contains || !el.contains(a)) return false;
    var tag = String(a.tagName || "").toLowerCase();
    return tag === "textarea" || (tag === "input" && /^(text|number|email|url|search)$/.test(a.type || "text"));
  }
  // A run finished: when all the types already know what they have to review (after each screen read
  // its own again), the panel moves to "To review" if something new appeared (or the run left a draft); if not, it stays on
  // "Working", which shows how each item ended. It waits for the next turn: so all the screens registered
  // their type and started reading.
  var RESOLVING = false;
  function resolveStage() {
    RESOLVING = false;
    var a = E.onFinish, rv = byReview();
    if (!a || rv.loading) return;
    var left = Object.keys(E.res).some(function (k) { var r = E.res[k]; return a.l.indexOf(r.l) >= 0 && r.ok && r.c && r.c.draft; });
    E.onFinish = null;
    E.stage = rv.n && (rv.n > a.n || left) ? "review" : "working";
    // With the panel open, the stage that changed by itself already shows how it ended: the button's notice is redundant.
    if (E.panel) E.notices = [];
    save(); paint();
  }
  // The panel starts below the top bar, which on narrow screens takes more than one line: so it does not cover the "Agent" button.
  function adjustHeight() {
    var c = elem("header"), root = typeof document !== "undefined" ? document.documentElement : null;
    if (c && c.offsetHeight && root && root.style && root.style.setProperty) root.style.setProperty("--header-height", c.offsetHeight + "px");
  }
  // A notice that arrives later (the code changed, there is a new version) can add a line to the bar.
  if (typeof ResizeObserver !== "undefined" && elem("header")) new ResizeObserver(adjustHeight).observe(elem("header"));
  function openItem(open) { E.panel = open; if (open) E.notices = []; save(); paint(); if (open) update(); }
  // In which branch the agent is going to write what these items ask for, in words (HTML). Empty if it is not known.
  function whereWritten(its) {
    var by = {}, names = [];
    FOLDERS.filter(function (f) { return its.some(function (x) { return f.brains.indexOf(x.brain) >= 0; }); }).forEach(function (f) { var b = f.branch || ""; if (!by[b]) { by[b] = []; names.push(b); } by[b].push(f.name); });
    if (!names.length) return "";
    return L("It writes in your folder, without committing. Active branch: ", "Escribe en tu carpeta, sin commitear. Rama activa: ") + names.sort().map(function (b) {
      return (b ? "<b>" + esc(b) + "</b>" : L("none (a detached commit)", "ninguna (un commit suelto)")) + " (" + by[b].map(esc).join(", ") + ")";
    }).join(" · ");
  }

  // ---------- New data, by itself ----------
  // Each screen builds its indexes once, with the page's data: bringing the new ones means reloading it. It
  // happens by itself, when nobody is typing, and returns to the same screen and the same scroll (the filters and the list already
  // live in this browser).
  var VIEW = "flowbrain.request.view";
  function editing() {
    var a = typeof document !== "undefined" ? document.activeElement : null;
    if (!a) return false;
    if (a.isContentEditable) return true;
    var tag = String(a.tagName || "").toLowerCase();
    return tag === "textarea" ? !!a.value : tag === "input" && /^(text|number|email|url)$/.test(a.type || "text") && !!a.value;
  }
  function reloadOnly() {
    if (!(window.location && window.location.reload)) return;
    if (editing()) { setTimeout(reloadOnly, 1500); return; }
    try {
      var p = elem("request-panel");
      sessionStorage.setItem(VIEW, JSON.stringify({ h: window.location.hash || "", x: window.scrollX || 0, y: window.scrollY || 0, p: p ? p.scrollTop : 0, n: Date.now() }));
    } catch (e) { /* sin almacenamiento: se recarga igual */ }
    window.location.reload();
  }
  function restoreView() {
    var v = null;
    try { if (typeof sessionStorage !== "undefined") { v = JSON.parse(sessionStorage.getItem(VIEW) || "null"); sessionStorage.removeItem(VIEW); } } catch (e) { v = null; }
    if (!v || Date.now() - v.n > 60000 || !window.location || (window.location.hash || "") !== v.h) return;
    // The screens paint on load (Drafts, after requesting their list): the scroll is restored a couple of times.
    var go = function () { if (window.scrollTo) window.scrollTo(v.x, v.y); var p = elem("request-panel"); if (p) p.scrollTop = v.p; };
    if (window.addEventListener) window.addEventListener("load", function () { go(); setTimeout(go, 300); setTimeout(go, 900); });
  }

  // ---------- The panel's and the "Agent" button's buttons ----------
  function actionName(b) {
    var action = b.getAttribute("data-action"), k = b.getAttribute("data-k");
    if (action === "panel") { openItem(!E.panel); return; }
    if (action === "stage") { if (k === "history" || k === "review") readHistory(); if (k === "review" && window.specsBrain && window.specsBrain.peek) window.specsBrain.peek(paint); if (STAGES.indexOf(k) >= 0) { E.stage = k; E.notices = []; save(); paint(); var p = elem("request-panel"); if (p && typeof p.scrollTop === "number") p.scrollTop = 0; } return; }
    if (action === "history") { openHistory(k); return; }
    if (action === "decide-sure" || action === "decide-no") { SURE = action === "decide-sure" ? k : ""; paint(); return; }
    if (action === "all-sure" || action === "all-no") { ALLSURE = action === "all-sure"; paint(); return; }
    if (action === "all-accept") { acceptAll(); return; }
    if (action === "all-plan") { all({}, function (j) { ALLPLAN = j.plan; }); return; }
    if (action === "all-commit") { commitAll(); return; }
    if (action === "all-cancel") { ALLPLAN = null; delete DERR[ALL]; paint(); return; }
    if (action === "commit-ask") { askCommit(k); return; }
    if (action === "commit-yes") { doCommit(k); return; }
    if (action === "commit-no") { delete PLAN[k]; delete DERR[k]; paint(); return; }
    if (action === "decide-accept" || action === "decide-discard") { decide(k, action === "decide-accept" ? "accepted" : "discarded"); return; }
    if (action === "close-panel") { openItem(false); return; }
    if (action === "locate") { locate(b.getAttribute("data-type"), b.getAttribute("data-k")); return; }
    if (action === "remove") { remove(b.getAttribute("data-type"), k); return; }
    // A "Request" button painted inside the panel (in what a type puts at the end, like "Request the correction").
    // Its type sees it first, in case it has to read something before (a draft's note).
    if (action === "request") { var dp = def(b.getAttribute("data-type")); if (dp && dp.action && dp.action(action, k, b) === true) return; add(b.getAttribute("data-type"), k); return; }
    if (action === "empty") { emptyItem(); return; }
    if (action === "request-all") { requestAll(); return; }
    if (action === "download-list") { var m = md(); if (m && !download(m.file, m.text)) { ERROR = L("It couldn't be downloaded.", "No se pudo descargar."); paint(); } return; }
    if (action === "cancel-run") { call("/api/agent/run/cancel", { id: k }).then(update, update); return; }
    if (action === "other-time") { otherTime(b.getAttribute("data-type"), k); return; }
    // Closing the summary also forgets how each item of that run ended (the screens' marks go away).
    if (action === "close-run") {
      E.hidden.push(k);
      Object.keys(E.res).forEach(function (c) { if (E.res[c].l === k) delete E.res[c]; });
      E.notices = E.notices.filter(function (a) { return a.l !== k; });
      save(); markItem(); paint(); return;
    }
    // The rest belongs to a type (the tests' results, the drafts): whoever painted it handles it.
    for (var i = 0; i < ORDER.length; i++) { var d = def(ORDER[i]); if (d.action && d.action(action, k, b) === true) return; }
  }
  var toClick = function (ev) { var b = ev.target && ev.target.closest ? ev.target.closest("[data-action]") : null; if (b && !b.disabled) actionName(b); };
  var panelEl = elem("request-panel"), tray = elem("request-tray");
  if (panelEl && panelEl.addEventListener) {
    panelEl.addEventListener("click", toClick);
    panelEl.addEventListener("focusout", function () { if (DEFERRED) setTimeout(function () { if (DEFERRED && !writingIn(panelEl)) { DEFERRED = false; paint(); } }, 0); });
    // It is kept as it is written, without drawing the panel again.
    panelEl.addEventListener("input", function (ev) {
      var t = ev.target, k = t && t.getAttribute ? t.getAttribute("data-ctx") : null, it = k ? INDEX[t.getAttribute("data-type") + "|" + k] : null;
      var mid = t && t.getAttribute ? t.getAttribute("data-message") : null;
      var bid = t && t.getAttribute ? t.getAttribute("data-branch") : null, bp = bid === ALL ? ALLPLAN : bid ? PLAN[bid] : null;
      if (bp) { bp.to = String(t.value || "").trim(); return; }
      if (mid === ALL && ALLPLAN) { ALLPLAN.message = String(t.value || ""); return; }
      if (mid && PLAN[mid]) { PLAN[mid].message = String(t.value || ""); return; }
      if (it) putContext(it, String(t.value || ""));
    });
    panelEl.addEventListener("change", function (ev) {
      var id = ev.target ? ev.target.id : "";
      if (id === "request-prov") choose(String(ev.target.value || ""), null);
      else if (id === "request-model") choose(null, String(ev.target.value || ""));
      else if (id === "request-parallel") { E.parallel = Number(ev.target.value); save(); }
    });
  }
  if (tray && tray.addEventListener) tray.addEventListener("click", toClick);
  if (window.addEventListener) window.addEventListener("resize", adjustHeight);
  if (window.brainI18n && window.brainI18n.onChange) window.brainI18n.onChange(function () { paint(); });
  // Another tab changed the request: this one takes it, so both show the same list.
  if (window.addEventListener) window.addEventListener("storage", function (ev) {
    if (ev.key !== KEY || !ev.newValue) return;
    try {
      var n = JSON.parse(ev.newValue);
      if (!n || !Array.isArray(n.items)) return;
      E.items = n.items.filter(valid); E.panel = n.panel === true;
      if (n.chosen) E.chosen = n.chosen;
      if (Array.isArray(n.clean)) E.clean = n.clean;
      if (Array.isArray(n.hidden)) E.hidden = n.hidden;
      if (n.res && typeof n.res === "object") E.res = n.res;
      if (Array.isArray(n.followed)) E.followed = n.followed;
      if (Array.isArray(n.notices)) E.notices = n.notices;
      if (STAGES.indexOf(n.stage) >= 0) E.stage = n.stage;
      index(); warn("list"); markItem(); paint();
    } catch (e) { /* no era JSON */ }
  });

  window.requestBrain = {
    // Register a type (see def above). It can be called once per type; it repaints.
    register: function (type, d) { if (!TYPES[type]) ORDER.push(type); TYPES[type] = d; paint(); },
    // Another screen with "Request" buttons (of any type): the component marks them there too.
    root: function (el) { if (el && ROOTS.indexOf(el) < 0) ROOTS.push(el); },
    button: button, add: add, remove: remove, this: isIn, prune: prune, items: itemsOf, paint: paint, open: openItem, sendNow: sendNow, cap: CAP, explained: htmlExplained,
    /** A request and its answer, as a conversation: htmlTalk(job, cards or null, open). */
    talk: htmlTalk, answer: function (t) { return asMarkdown(answerOf(t)); },
    /** An error of the agent as it is shown: the missing session, in the viewer's language; the rest, as it came. */
    /** Reloads where the person is, and never over something being written. */
    reload: reloadOnly,
    said: said, whereWritten: whereWritten,
    listen: function (f) { LISTENERS.push(f); },
    // first: it is asked before the others (a screen that shows the same thing with more detail).
    finder: function (f, first) { if (first) FINDERS.unshift(f); else FINDERS.push(f); },
    // The agent, for the whole viewer.
    agent: AG, providers: PROVS, provider: provider, model: model, choose: choose, selector: selector, call: call, update: update,
    jobs: function () { return JOBS; }, runs: runsVisible, run: runOf, batches: batches, runLive: runLive,
    // Notices in the panel (a type's results use them when saving something).
    notice: function (o) { ERROR = o && o.error ? o.error : ""; NOTE = o && o.note ? o.note : ""; paint(); },
    live: live, status: status, day: dayOf, hour: hourOf, history: openHistory, dollars: dollars, download: download,
    // How an item of the list ended in its last run (null if there is no outcome).
    result: function (type, k) { return E.res[type + "|" + k] || null; },
    // The panel's stage: stage() says it, stage("review") opens it (with the panel).
    stage: function (e) { if (e && STAGES.indexOf(e) >= 0) { E.stage = e; E.panel = true; save(); paint(); } return E.stage; }
  };
  restoreView();
  paint();
  // How many requests wait for a decision is said from the start, in the button.
  if (ED && AG) setTimeout(readHistory, 0);
  startResize();
  startTips();
  update();
})();
`;
