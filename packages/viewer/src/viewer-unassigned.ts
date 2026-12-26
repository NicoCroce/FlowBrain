/**
 * "Unassigned" (`#/unassigned`): the code FlowBrain sees and cannot say which part of the product it is. It opens with how much
 * of the code has an owner and what is lost with the rest, what each file is (`what`) and its way out, and the agent for all
 * of it; then the charts and the files that belong to no feature or library, isolated and grouped
 * by folder, each with the feature recommended for it and why. It is not a score: it is a work list.
 * If the page is served by `flowbrain viewer --serve`, it is assigned right there (the file, or the whole folder when nothing
 * in it has an owner); otherwise, it builds the request for the agent. Shared code is marked apart: it does not belong to a
 * feature. An empty state always says why. Plain JavaScript inside `String.raw`: no backticks or `${`.
 *
 * Each recommended file carries its confidence (high, medium or low: the criterion is in the engine's `confidenceOf`), with its
 * label, its filter and, with the server, "Accept the high-confidence ones" to assign them in a batch. The reason arrives
 * structured (signal, count, feature) and is said in the viewer's language; the English text is kept for the
 * agent request. "See code" shows the file with `/api/file?…&content=1`: without a server it does not appear and the
 * read-only notice says why.
 *
 * The agent request is the same experience as Specifications' "Requested tests" (dec. 227): each file has
 * "Request" (light blue), each folder "Request all N" and the filtered list "Request all N of the list"; once added it says "✔ In the
 * request" and touching it removes it. It is the `assign` type of the agent request, the viewer's single component (viewer-request,
 * dec. 229): the list is one for all screens, with its tray in the top bar and its side panel
 * (Provider and Model, the summary by type with the estimated cost, "Request all", "Download .md", "Empty the list" and
 * a card per file with "Remove"). Here it is said what a requested file is and how it is sent: "Request all" sends the batch
 * (`/api/agent/run`, type `assign`, with limited permissions: only `feat-*` and `lib-*` pages and drafts in
 * `_drafts/`) with what is in the list, in runs of up to 30 per brain and repo; right there the progress is seen,
 * "Cancel all" and the summary. The .md carries the whole list for any agent: on the static page or without an agent
 * it is the way.
 * What the agent assigned leaves the list; what remains unassigned stays, to decide. "Propose a new
 * feature" and "Create a library" are another instruction (they write drafts): they remain a standalone request (`/api/agent`)
 * that opens next to the row or the list that asked for it. Shared code is assigned to
 * a library (`lib`) or a request is made to create one; what has no hint is requested as a new feature or marked "Not
 * product" (the brain's `not-product.yaml`, with its reason), which is undone from "Marked as not product".
 *
 * Configuration and start-up do not get to the list (dec. 386): the engine recognizes them (`architectureOf`) and here they are
 * a folded line with who reads each one, and the way to put one back.
 */
export const UNASSIGNED_JS = String.raw`
(function () {
  "use strict";
  var V = window.viewerBrain, D = V.D, byId = V.byId, esc = V.esc;
  var root = document.getElementById("unassigned");
  var BRAINS = D.brains || [];
  var U = D.unassigned ? D.unassigned.slice() : null;
  var ED = window.FLOWBRAIN_EDITING || null;
  var L = function (en, es) { return window.brainI18n && window.brainI18n.lang === "es" ? es : en; };
  var num = function (n) { return Number(n).toLocaleString(window.brainI18n && window.brainI18n.lang === "es" ? "es" : "en"); };
  var LAYER_IN = { entry: "Entry", logic: "Logic", domain: "Domain", data: "Data", interface: "Interface", no_layer: "No layer", others: "No layer" };
  var LAYER_IS = { entry: "Entrada", logic: "Lógica", domain: "Dominio", data: "Datos", interface: "Interfaz", no_layer: "Sin capa", others: "Sin capa" };
  var layer = function (k) { return L(LAYER_IN[k], LAYER_IS[k]) || k; };
  // REQUEST_CAP: those the copy text carries. RUN: the files of a run of the batch on the server.
  var STEP = 30, VISIBLE = 8, CAP_REQUEST = 80, BATCH = 30;
  var S = null, fl = null;
  // REQUEST: the open standalone request ({ type: feat | lib, xs: the files, where: the row's file or "list", copied, sending, error }).
  var OTHER = null, MSG = null, REQUEST = null, busy = false, facts = 0;
  // The agent request is the viewer's single component (viewer-request): the list, the panel, the run and the agent's
  // state. With the viewer served and an agent installed, the request is sent directly; otherwise, it is copied.
  var PD = window.requestBrain;
  var AG = PD.agent;
  // The "assign" requests sent from this tab (they survive the reload) and those that already reloaded the list on finishing.
  var KEY_AGENT = "flowbrain.unassigned.agent";
  var AGS = (function () { try { var j = JSON.parse(sessionStorage.getItem(KEY_AGENT) || "{}"); return { sent: j.sent || {}, reloaded: j.reloaded || {} }; } catch (e) { return { sent: {}, reloaded: {} }; } })();
  var saveAgs = function () { try { sessionStorage.setItem(KEY_AGENT, JSON.stringify(AGS)); } catch (e) { /* sin sessionStorage */ } };
  // JOBS: the standalone requests sent from here (what the agent is running is brought by the component).
  var JOBS = [];
  // "Not product" marks of each brain ({ e: entry, m: reason, n: files it covers, c: brain }).
  var IGNORED = D.notProduct ? D.notProduct.slice() : [];
  // Configuration and start-up, which nobody has to own ({ to: file, r: config | start, b: who reads it, c: brain }).
  var ARCH = D.architecture ? D.architecture.slice() : [];
  // NP: file with the "Not product" panel open; LIB: file with the library selector open.
  var NP = null, LIB = null;
  // CODE: the file opened with "See code" ({ a, d: server response or null while reading, error }).
  var CODE = null;

  var plural = function (n, one, several) { return num(n) + " " + (n === 1 ? one : several); };
  var elem = function (id) { return document.getElementById(id); };
  var name = function (id) { return byId[id] ? byId[id].n : id; };
  var brainOf = function (x) { return x.c !== undefined && BRAINS[x.c] ? BRAINS[x.c].name : ""; };
  // "brain/repo-x:path" → "repo-x:path": the server knows the brain's ids, without the viewer's prefix.
  var local = function (id, x) { var c = brainOf(x); return c && id.indexOf(c + "/") === 0 ? id.slice(c.length + 1) : id; };
  var folderOf = function (a) { var i = a.lastIndexOf("/"), j = a.indexOf(":"); return i > j ? a.slice(0, i) : a.slice(0, j + 1); };
  var pathOf = function (a, x) { var l = local(a, x), i = l.indexOf(":"); return i < 0 ? l : l.slice(i + 1); };
  var repoOf = function (a, x) { var l = local(a, x), i = l.indexOf(":"); return i < 0 ? "" : l.slice(0, i); };
  var fileOf = function (a) { return a.slice(a.lastIndexOf("/") + 1).replace(/^[^:]*:/, ""); };
  var kind = function (x) { return x.g ? "recommended" : x.m ? "shared" : "nohint"; };

  // ---------- What each one is ----------
  // Shared code first (also what gathers it); then the role the engine read in the code (r); the rest, by who uses it. Each one
  // has a way out of its own.
  var WHAT = ["feature", "shared", "used", "unused", "barrel", "start", "config"];
  var what = function (x) { return x.m ? "shared" : x.r || (x.g ? "feature" : "used"); };
  var WHAT_COLOR = { feature: "var(--good)", shared: "var(--primary)", used: "var(--attention)", unused: "var(--bad)", barrel: "var(--soft)", start: "var(--soft)", config: "var(--soft)" };
  var whatEt = function (k) {
    return k === "feature" ? L("Of one feature", "De una funcionalidad") : k === "shared" ? L("Shared code", "Código compartido") : k === "used" ? L("In use, no clear feature", "Se usa, sin funcionalidad clara")
      : k === "unused" ? L("No use in sight", "Sin uso a la vista") : k === "barrel" ? L("Only re-exports", "Solo reexporta") : k === "start" ? L("App start-up", "Arranque de la app") : k === "config" ? L("Configuration", "Configuración") : k;
  };
  var whatIs = function (k) {
    return k === "feature" ? L("One feature uses it more than the others, or its files are next to it.", "Una funcionalidad lo usa más que las otras, o sus archivos están al lado.")
      : k === "shared" ? L("Several features use it and none dominates.", "Lo usan varias funcionalidades y ninguna domina.")
      : k === "used" ? L("Who uses it has no feature either: the menu, the layout, the routes.", "Quien lo usa tampoco tiene funcionalidad: el menú, el layout, las rutas.")
      : k === "unused" ? L("The index sees nobody using it.", "El índice no ve a nadie que lo use.")
      : k === "barrel" ? L("It gathers other files (an index) and has no code of its own.", "Junta otros archivos (un index) y no tiene código propio.")
      : k === "start" ? L("It is named like what starts the app, and it may also do something of the product.", "Tiene nombre de arranque de la app, y puede hacer además algo del producto.")
      : L("It is named like a configuration, but no tool FlowBrain knows reads it.", "Tiene nombre de configuración, pero no la lee ninguna herramienta que FlowBrain conozca.");
  };
  var whatToDo = function (k) {
    return k === "feature" ? L("Assign it to that feature. With low confidence, open it first.", "Asociarlo a esa funcionalidad. Con confianza baja, abrilo antes.")
      : k === "shared" ? L("Assign it to a library, not to a feature.", "Asociarlo a una librería, no a una funcionalidad.")
      : k === "used" ? L("Choose its feature, or propose a new one.", "Elegir su funcionalidad, o proponer una nueva.")
      : k === "unused" ? L("Check it: it may be left over, or be loaded in a way the index does not see.", "Revisarlo: puede sobrar, o cargarse de un modo que el índice no ve.")
      : k === "barrel" ? L("It goes where what it gathers goes.", "Va donde va lo que junta.")
      : L("Open it: if it is product, choose its feature; if not, mark it as not product.", "Abrirlo: si es de producto, elegir su funcionalidad; si no, marcarlo como no de producto.");
  };
  // Who uses it: the files, by name, and of which features they are.
  function useHtml(x) {
    var w = x.w || [], tests = x.wt ? plural(x.wt, L("test", "test"), L("tests", "tests")) : "";
    if (!w.length) return tests ? '<small class="un-use">' + L("Only " + tests + (x.wt === 1 ? " uses it." : " use it."), "Solo lo " + (x.wt === 1 ? "usa " : "usan ") + tests + ".") + "</small>" : "";
    var link = function (id) { return '<a href="#/n/' + encodeURIComponent(id) + '" title="' + esc(local(id, x)) + '"><code>' + esc(fileOf(id)) + "</code></a>"; };
    var fs = (x.wf || []).map(function (u) { return '<a href="#/f/' + encodeURIComponent(u[0]) + '">' + esc(name(u[0])) + "</a> (" + num(u[1]) + ")"; });
    var from = fs.length ? L("Features: ", "Funcionalidades: ") + fs.join(", ") + "." : L("None of them has a feature.", w.length === 1 ? "Tampoco tiene funcionalidad." : "Ninguno tiene funcionalidad.");
    var also = tests ? L(" and " + tests, " y " + tests) : "";
    return w.length <= 4 ? '<small class="un-use">' + L("Used by ", w.length === 1 ? "Lo usa " : "Lo usan ") + w.map(link).join(", ") + also + ". " + from + "</small>"
      : '<details class="un-use"><summary><small>' + L("Used by ", "Lo usan ") + plural(w.length, "file", L("files", "archivos")) + also + (fs.length ? L(" of ", " de ") + plural(fs.length, L("feature", "funcionalidad"), L("features", "funcionalidades")) : "") + "</small></summary><small>" + from + "<br>" + w.map(link).join(", ") + "</small></details>";
  }

  // ---------- Confidence and reason ----------
  // Confidence comes from the engine (g[2]); the criterion is documented in confidenceOf (core/engine/fidelity.ts).
  var CONF = ["high", "medium", "low"];
  var CONF_CLASS = { high: "ok", medium: "missing", low: "na" };
  var CONF_COLOR = { high: "var(--good)", medium: "var(--attention)", low: "var(--soft)" };
  var confOf = function (x) { return x.g && x.g[2] ? x.g[2] : ""; };
  var confEt = function (v) { return v === "high" ? L("High", "Alta") : v === "medium" ? L("Medium", "Media") : v === "low" ? L("Low", "Baja") : v; };
  var confByThat = function (v) {
    return v === "high" ? L("Its endpoints or the files that use it point to this feature, and it clearly beats the next one.", "Sus endpoints o los archivos que lo usan señalan a esta funcionalidad, y le gana clara a la siguiente.")
      : v === "medium" ? L("It has direct signals, but another feature is not far behind, or it is only known that it uses this one.", "Tiene señales directas, pero otra funcionalidad no queda lejos, o solo se sabe que usa a esta.")
      : L("Only folder neighbors point to it, or another feature is almost tied: open the file before deciding.", "Solo la señalan los vecinos de carpeta, o otra funcionalidad está casi empatada: abrí el archivo antes de decidir.");
  };
  var labelConf = function (x) {
    var v = confOf(x);
    return v ? ' <span class="fd-state ' + CONF_CLASS[v] + ' un-conf" title="' + esc(confByThat(v)) + '">' + L(confEt(v) + " confidence", "Confianza " + confEt(v).toLowerCase()) + "</span>" : "";
  };
  // The reason in the viewer's language, built from the signals [type, count, folder?]. Without signals (older data), the engine's text.
  function reasonOf(id, text, signals) {
    if (!signals || !signals.length) return text || "";
    var f = name(id);
    return signals.map(function (s) {
      var n = s[1];
      if (s[0] === "endpoints") return L("serves " + plural(n, "endpoint", "endpoints") + " called by " + f, "atiende " + plural(n, "endpoint", "endpoints") + " que llama " + f);
      if (s[0] === "used_by") return L("used by " + plural(n, "file", "files") + " of " + f, (n === 1 ? "lo usa " : "lo usan ") + plural(n, "archivo", "archivos") + " de " + f);
      if (s[0] === "uses") return L("imports " + plural(n, "file", "files") + " of " + f, "importa " + plural(n, "archivo", "archivos") + " de " + f);
      if (s[0] === "neighbors") return L(plural(n, "folder neighbor belongs", "folder neighbors belong") + " to " + f, plural(n, "vecino de carpeta es", "vecinos de carpeta son") + " de " + f);
      if (s[0] === "up") return L(plural(n, "file", "files") + " in " + s[2] + "/ " + (n === 1 ? "belongs" : "belong") + " to " + f, plural(n, "archivo", "archivos") + " de " + s[2] + "/ " + (n === 1 ? "es" : "son") + " de " + f);
      return text || "";
    }).join("; ");
  }
  // Features with a page, of the same brain: files can be assigned to those.
  var featsOf = function (x) {
    return D.nodes.filter(function (n) { return n.t === "feat" && n.p && (x.c === undefined || n.c === x.c); }).sort(function (a, b) { return a.n.toLowerCase() < b.n.toLowerCase() ? -1 : 1; });
  };

  // Libraries with a page, of the same brain: shared code goes there.
  var libsOf = function (x) {
    return D.nodes.filter(function (n) { return n.t === "lib" && n.p && (x.c === undefined || n.c === x.c); }).sort(function (a, b) { return a.n.toLowerCase() < b.n.toLowerCase() ? -1 : 1; });
  };
  // The files of the same folder and brain with the same class (shared, no hint): the scope of a row's requests.
  var neighborsOf = function (x) { var k = folderOf(x.to), cl = kind(x); return U.filter(function (y) { return y.c === x.c && folderOf(y.to) === k && kind(y) === cl; }); };
  var filtered = function () { return fl.filter(); };
  function folders(xs) {
    var m = {}, order = [];
    xs.forEach(function (x) { var k = (x.c === undefined ? "" : x.c) + "|" + folderOf(x.to); if (!m[k]) { m[k] = { k: k, folder: folderOf(x.to), xs: [] }; order.push(m[k]); } m[k].xs.push(x); });
    order.forEach(function (g) {
      var votes = {}, best = null;
      g.xs.forEach(function (x) { if (x.g) votes[x.g[0]] = (votes[x.g[0]] || 0) + 1; });
      Object.keys(votes).sort().forEach(function (id) { if (!best || votes[id] > votes[best]) best = id; });
      // The folder has a recommendation only if more than half of its files vote for it.
      if (best && 2 * votes[best] <= g.xs.length) best = null;
      g.feat = best; g.votes = best ? votes[best] : 0; g.free = g.xs.every(function (x) { return x.cl; });
    });
    return order.sort(function (a, b) { return b.xs.length - a.xs.length || (a.folder < b.folder ? -1 : 1); });
  }

  // ---------- Request for the agent ----------
  // It is an instruction for the model: always in English, whatever the viewer's language.
  function lineOf(x) {
    var c = brainOf(x);
    return "- " + local(x.to, x) + (c ? " (brain " + c + ")" : "") + ": " +
      (x.g ? "recommended " + local(x.g[0], x) + " (" + x.g[1] + ")" + (x.o ? "; others: " + x.o.map(function (o) { return local(o[0], x); }).join(", ") : "")
        : x.m ? (x.mt ? "shared code: " + x.m + " features get to it through other shared code" : "shared code, used by " + x.m + " features")
        : (x.w || []).length ? "no feature: who uses it has none either" : "no hint: nothing links it to a feature") + factsOf(x);
  }
  var ROLE_FOR = { barrel: "it only re-exports other files", start: "named like what starts the app: open it, it may also do something of the product", config: "named like a configuration, and no known tool reads it: open it to decide whether it is product", unused: "the index sees nobody using it: search for its names before saying it is left over, and do not delete it" };
  function factsOf(x) {
    var w = x.w || [];
    return (w.length ? "; used by " + (w.length <= 6 ? w.map(function (id) { return pathOf(id, x); }).join(", ") : w.length + " files") + ((x.wf || []).length ? " (" + x.wf.map(function (u) { return local(u[0], x) + ": " + u[1]; }).join(", ") + ")" : "") : "") + (x.r ? "; " + ROLE_FOR[x.r] : "");
  }
  function queue(out, xs, chosen) {
    if (xs.length > chosen.length) out.push("", (xs.length - chosen.length) + " more remain for another batch.");
  }
  // The .md of "Download .md": the whole list, by brain and repo, for any agent with access to the repos (like
  // that of "Requested tests"). They are instructions for the model: in English only.
  function mdOfList(es) {
    var byRepo = {}, order = [], brains = [];
    es.forEach(function (e) {
      var r = "brain " + e.brain + ", " + e.file.split(":")[0];
      if (!byRepo[r]) { byRepo[r] = []; order.push(r); } byRepo[r].push(e);
      if (brains.indexOf(e.brain) < 0) brains.push(e.brain);
    });
    var n = function (k) { return es.filter(function (e) { return e.class === k; }).length; };
    var out = ["# Files to assign in FlowBrain", "",
      es.length + (es.length === 1 ? " file" : " files") + " (" + n("recommended") + " with a recommendation, " + n("shared") + " shared, " + n("nohint") + " with no hint) in " + order.length + (order.length === 1 ? " repo" : " repos") + ". Today they belong to no feature or library.", "",
      "> **You need an agent with access to the repos** (Claude Code, Codex, Gemini CLI, OpenCode…): it has to open each file. A web chat won't do.", "",
      "Open your agent in the project folder and pass it this whole file.", "",
      "## How to assign", "",
      "- To assign a file: add repo:path to the codigo list in the frontmatter of the feature's page (the brain's product/feat-*.md). If a whole folder belongs to the same feature, add the folder.",
      "- The recommendation is a hint: open the file before deciding.",
      "- Shared code does not go to a feature: add it to the codigo of a lib page (technology/lib-*.md) or leave it unassigned, and say so.",
      "- If no feature covers it, propose a new one as a draft (_drafts/product/feat-<id>.md). Tests, configuration, scripts and generated files are not product: leave them and list them.",
      "- Only edit the brain's feature and library pages and drafts in _drafts/: never the repos' code.", "",
      "## The files", ""];
    order.forEach(function (r) {
      out.push("### " + r + " (" + byRepo[r].length + ")", "");
      byRepo[r].forEach(function (e) { out.push(e.line); });
      out.push("");
    });
    out.push("## When done", "",
      "1. Compile each brain: \u0060flowbrain compile --brain <brain>\u0060 (" + brains.map(function (c) { return "\u0060" + c + "\u0060"; }).join(", ") + ").",
      "2. Run \u0060flowbrain unassigned\u0060 to see what is still unassigned and why.",
      "3. Don't commit: the changes stay for review.", "");
    return out.join("\n");
  }
  // "Propose a new feature" (no hint) and "Create a library" (shared code): drafts that a person reviews.
  function textNew(type, xs) {
    var chosen = xs.slice(0, CAP_REQUEST);
    var out = type === "feat" ? [
      "Propose a new feature in FlowBrain for " + (chosen.length === 1 ? "this file" : "these " + chosen.length + " files") + ". Nothing links " + (chosen.length === 1 ? "it" : "them") + " to an existing feature: no imports, no endpoints, no folder neighbors.",
      "Open each file. If they are product code, write a draft _drafts/product/feat-<id>.md in the brain folder with them in its codigo list (the folder, when all of it belongs), a business name, a one-line summary, and its use cases and specifications (flowbrain specs --guide). If they are several features, write one draft each. If a file does belong to an existing feature, assign it there instead.",
      "Tests, configuration, scripts and generated files are not product: leave them and list them, so they get marked as not product.",
      ""
    ] : [
      "Create a library in FlowBrain for " + (chosen.length === 1 ? "this shared file" : "these " + chosen.length + " shared files") + ": several features use each one and none dominates, so it is common code, not a feature.",
      "If a lib page that fits already exists (technology/lib-*.md), add them to its codigo list. If not, write a draft _drafts/<repo-id>/technology/lib-<id>.md in the brain folder with tipo: lib, a name, a one-line summary and the files (or their folder) in codigo. If they are unrelated, make more than one library.",
      ""
    ];
    chosen.forEach(function (x) { out.push(lineOf(x)); });
    queue(out, xs, chosen);
    out.push("", "A person reviews the drafts and promotes them with " + "flowbrain promote <id> --write" + ": do not promote them yourself.");
    return out.join("\n");
  }
  var textCurrent = function () { return textNew(REQUEST.type, REQUEST.xs); };
  function copy(text, ready) {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text).then(function () { ready(true); }, function () { ready(false); }); return; }
    } catch (e) { /* sin portapapeles */ }
    ready(false);
  }
  function openRequest(type, xs, where) {
    REQUEST = { type: type, xs: xs, where: where, copied: false };
    paintList();
    // Without an agent, copying is the only thing: it copies on opening. With an agent, copy stays as a button.
    if (!AG) copy(textCurrent(), function (ok) { if (REQUEST) { REQUEST.copied = ok ? true : "no"; paintList(); } });
  }
  var provider = function () { return PD.provider(); };
  var model = function () { return PD.model(); };
  var copiedHtml = function () { return REQUEST.copied === true ? '<span class="fd-ok">' + L("Copied. Paste it into your agent.", "Copiado. Pegalo en tu agente.") + "</span>" : REQUEST.copied === "no" ? '<span class="fd-note">' + L("Could not copy automatically: select the text and copy it.", "No se pudo copiar solo: seleccioná el texto y copialo.") + "</span>" : ""; };
  // "Propose a new feature" and "Create a library": it opens next to the row (where: its file) or the list that asked for it.
  function requestItem(where) {
    if (!REQUEST || REQUEST.where !== where) return "";
    var xs = REQUEST.xs, n = Math.min(xs.length, CAP_REQUEST), t = REQUEST.type;
    var title = t === "feat" ? L("Propose a new feature", "Proponer funcionalidad nueva") : L("Create a library", "Crear librería");
    var que = t === "feat"
      ? L("The agent opens these " + plural(n, "file", "files") + " and writes a draft feature with them in <code>_drafts/product/</code>, with its use cases and specifications. A person reviews and promotes it: until then the files stay here.", "El agente abre " + (n === 1 ? "este archivo" : "estos " + num(n) + " archivos") + " y escribe un borrador de funcionalidad con " + (n === 1 ? "él" : "ellos") + " en <code>_drafts/product/</code>, con sus casos de uso y especificaciones. Una persona lo revisa y lo promueve: hasta entonces siguen acá.")
      : L("The agent adds these " + plural(n, "shared file", "shared files") + " to a library that fits, or writes a draft library in <code>_drafts/</code>. A person reviews and promotes the draft: until then they stay here.", "El agente suma " + (n === 1 ? "este archivo compartido" : "estos " + num(n) + " archivos compartidos") + " a una librería que encaje, o escribe un borrador de librería en <code>_drafts/</code>. Una persona revisa y promueve el borrador: hasta entonces siguen acá.");
    var trim = xs.length > CAP_REQUEST ? " " + L("It carries the first " + CAP_REQUEST + " of " + num(xs.length) + ": send the rest in another request once these are done.", "Lleva los primeros " + CAP_REQUEST + " de " + num(xs.length) + ": el resto va en otro pedido cuando terminen estos.") : "";
    var pr = provider(), mo = model();
    var shipment = AG
      ? PD.selector("un-req", false) + '<div class="fd-actions"><button type="button" class="button pri" data-action="send"' + (REQUEST.sending || !n ? " disabled" : "") + ">" + (REQUEST.sending ? L("Sending…", "Mandando…") : L("Send to the agent", "Mandar al agente") + " (" + plural(n, L("file", "archivo"), L("files", "archivos")) + ")") + "</button>" +
        '<button type="button" class="button" data-action="copy">' + L("Copy the text", "Copiar el texto") + "</button></div>" +
        '<p class="fd-note">' + L("It runs " + esc(pr ? pr.name : "") + (mo ? " (" + esc(mo.name) + ")" : "") + " in this project. It can only write the brain's feature and library pages and drafts in <code>_drafts/</code>, never the repos' code. When it finishes, the page reloads with the list up to date.", "Lo corre " + esc(pr ? pr.name : "") + (mo ? " (" + esc(mo.name) + ")" : "") + " en este proyecto. Solo puede escribir las páginas de funcionalidades y librerías del cerebro y borradores en <code>_drafts/</code>, nunca el código de los repos. Cuando termina, la página se recarga con la lista al día.") + "</p>"
      : ED
      ? '<p class="fd-note">' + L("It can't be sent directly: ", "No se puede mandar directo: ") + esc((ED.agent && ED.agent.unavailable) || L("the server did not report any agent", "el servidor no informó ningún agente")) + ". " + L("Copy it and paste it into your agent.", "Copialo y pegalo en tu agente.") + ' <button type="button" class="button small" data-action="copy">' + L("Copy", "Copiar") + "</button></p>"
      : '<p class="fd-note">' + L("This page is static, so it can't send the request: paste it into your agent (with access to the repos, not a web chat). To send it from here, open the page with <code>flowbrain viewer --serve</code>.", "Esta página es estática, así que no puede mandar el pedido: pegalo en tu agente (con acceso a los repos, no un chat web). Para mandarlo desde acá, abrí la página con <code>flowbrain viewer --serve</code>.") + ' <button type="button" class="button small" data-action="copy">' + L("Copy again", "Copiar de nuevo") + "</button></p>";
    return '<div class="fd-plan un-request"><div class="sp-heading"><h2>' + title + '</h2><button type="button" class="button small" data-action="close-request" aria-label="' + L("Close the request", "Cerrar el pedido") + '">✕</button></div>' +
      '<p class="fd-note">' + que + trim + "</p>" + shipment +
      (REQUEST.error ? '<p class="fd-msg error">' + L("It could not be sent: ", "No se pudo mandar: ") + esc(PD.said(REQUEST.error)) + "</p>" : "") +
      '<textarea class="fd-text" readonly rows="10" aria-label="' + title + '">' + esc(textCurrent()) + "</textarea>" + copiedHtml() + "</div>";
  }
  var isNot = function (x) { return !x.p && (x.r === "config" || x.r === "start"); };
  var canBeFeat = function (x) { return kind(x) === "nohint" && !isNot(x); };
  function runNot(xs) {
    var n = ED ? xs.filter(isNot).length : 0;
    return n ? '<div class="fd-actions un-run"><button type="button" class="button" data-action="not-all"' + (busy ? " disabled" : "") + ">" + L("Mark the " + num(n) + " of configuration and start-up as not product", "Marcar los " + num(n) + " de configuración y arranque como no de producto") + "</button> <small>" + L("They stop being listed. It can be undone below.", "Dejan de listarse. Se deshace abajo.") + "</small></div>" : "";
  }
  // Requests that cover the entire filtered list: those of shared code and those with no hint, all together.
  function requestsOfList(xs) {
    var comp = xs.filter(function (x) { return kind(x) === "shared"; }).length, sin = xs.filter(canBeFeat).length, not = xs.filter(function (x) { return kind(x) === "nohint"; }).length > sin;
    if (comp < 2 && sin < 2) return "";
    return '<div class="fd-actions un-run">' +
      (comp >= 2 ? '<button type="button" class="button" data-action="create-lib" data-all="1">' + L("Create a library with the " + num(comp) + " shared ones", "Crear librería con los " + num(comp) + " compartidos") + "</button>" : "") +
      (sin >= 2 ? '<button type="button" class="button" data-action="new-feat" data-all="1">' + L("Propose a feature for the " + num(sin) + " with no hint", "Proponer funcionalidad para los " + num(sin) + " sin pista") + (not ? L(" that can be product", " que pueden ser de producto") : "") + "</button>" : "") +
      "<small>" + L("With the files in the list below, filters applied.", "Con los archivos de la lista de abajo, con los filtros aplicados.") + "</small></div>" + requestItem("list");
  }

  // ---------- The "assign" type of the agent request (viewer-request, dec. 229) ----------
  // The item: { type: "assign", k: "brain|repo:path", brain, repo, data: { k, brain, file, name, class, rec, conf, line } }.
  var keyOf = function (x) { return brainOf(x) + "|" + local(x.to, x); };
  function entryOf(x) {
    var e = { k: keyOf(x), brain: brainOf(x), file: local(x.to, x), name: fileOf(x.to), class: kind(x), rec: x.g ? name(x.g[0]) : "", conf: confOf(x), line: lineOf(x) };
    return { type: "assign", k: e.k, brain: e.brain, repo: e.file.split(":")[0], data: e };
  }
  // What is no longer unassigned (assigned, marked as not product) leaves the request; what remains is brought up to date.
  function pruneList() {
    if (!U) return;
    var active = {}; U.forEach(function (x) { active[keyOf(x)] = x; });
    PD.prune("assign", function (it) { return active[it.k] ? entryOf(active[it.k]) : null; });
  }
  // What each light-blue button adds, according to its data-k: "a|<file>", "c|<folder>" or "l|" (the filtered list).
  function xsOfButton(k, memo) {
    if (!k || !U) return [];
    if (k.indexOf("a|") === 0) { var x = byFile(k.slice(2)); return x ? [x] : []; }
    // The folder as it is seen: with the filters applied (the button says how many).
    if (k.indexOf("c|") === 0) { var cs = memo ? memo.cs || (memo.cs = folders(filtered())) : folders(filtered()); for (var i = 0; i < cs.length; i++) if (cs[i].k === k.slice(2)) return cs[i].xs; return []; }
    if (k === "l|") return filtered();
    if (k === "t|") return U;
    return [];
  }
  var buttonAdd = function (k, xs, et) { return PD.button({ type: "assign", k: k, et: et, keys: xs.map(keyOf) }); };
  var countClass = function (es, k) { return es.filter(function (e) { return e.data.class === k; }).length; };
  // How many runs the server builds from the list: per brain and repo, of up to RUN files.
  function batchesOfList(es) {
    var g = {}, n = 0;
    es.forEach(function (e) { var k = e.brain + "|" + e.repo; g[k] = (g[k] || 0) + 1; });
    Object.keys(g).forEach(function (k) { n += Math.ceil(g[k] / BATCH); });
    return n;
  }
  PD.register("assign", {
    get name() { return L("Files to assign", "Archivos a asociar"); },
    unit: ["file", "files", "archivo", "archivos"],
    root: root,
    keys: function (k, memo) { return xsOfButton(k, memo).map(keyOf); },
    items: function (k) { return xsOfButton(k).map(entryOf); },
    repaint: function () { if (U && U.length) paintList(); },
    summary: function (es) {
      return [L(num(countClass(es, "recommended")) + " with a recommendation · " + num(countClass(es, "shared")) + " shared · " + num(countClass(es, "nohint")) + " with no hint", num(countClass(es, "recommended")) + " con recomendación · " + plural(countClass(es, "shared"), "compartido", "compartidos") + " · " + num(countClass(es, "nohint")) + " sin pista"),
        AG && es.length ? L("In " + plural(batchesOfList(es), "batch", "batches") + " of up to " + BATCH + " files of the same repo", "En " + plural(batchesOfList(es), "tanda", "tandas") + " de hasta " + BATCH + " archivos de un mismo repo") : ""];
    },
    cost: function (mo) { return typeof mo.costByFileUsd === "number" ? mo.costByFileUsd : null; },
    run: function (es) { return { type: "assign", files: es.map(function (e) { return { brain: e.data.brain, file: e.data.file, line: e.data.line }; }) }; },
    md: { file: "requested-files.md", text: function (es) { return mdOfList(es.map(function (e) { return e.data; })); } },
    batch: { list: "files", key: function (a) { return a.brain + "|" + a.file; } },
    tracking: {
      asking: function (n, repos) { return L("Assigning " + plural(n, "file", "files") + " in " + plural(repos, "repo", "repos"), "Asociando " + plural(n, "archivo", "archivos") + " en " + plural(repos, "repo", "repos")); },
    },
    // Each file's card: its name and reason, the recommended with its confidence (or shared / no hint) and the brain.
    card: function (it) {
      var e = it.data, x = byFileOf(e.k);
      var chips = e.class === "recommended"
        ? (e.conf ? '<span class="chip' + (e.conf === "high" ? " sp-ok" : e.conf === "medium" ? " sp-notice" : "") + '" title="' + esc(confByThat(e.conf)) + '">' + L(confEt(e.conf) + " confidence", "Confianza " + confEt(e.conf).toLowerCase()) + "</span>" : "") +
          '<span class="chip" title="' + L("Recommended feature", "Funcionalidad recomendada") + '">→ ' + esc(e.rec) + "</span>"
        : '<span class="chip">' + (e.class === "shared" ? L("Shared code", "Código compartido") : L("No hint", "Sin pista")) + "</span>";
      var reason = !x ? "" : x.g ? reasonOf(x.g[0], x.g[1], x.g[3])
        : x.m ? L("Used by " + x.m + " features and none dominates: it fits a library.", "Lo usan " + x.m + " funcionalidades y ninguna domina: conviene una librería.")
        : L("Nothing links it to a feature: no imports, no endpoints, no folder neighbors.", "Nada lo une a una funcionalidad: ni imports, ni endpoints, ni vecinos de carpeta.");
      return '<p class="sp-text"><code>' + esc(e.name) + "</code>" + (reason ? " <small>" + esc(reason) + "</small>" : "") + '</p><div class="chips">' + chips + '<span class="chip sp-brain" title="' + L("Brain", "Cerebro") + '">' + esc(e.brain) + '</span></div><small class="sp-file">' + L("File: ", "Archivo: ") + "<code>" + esc(e.file) + "</code></small>";
    }
  });
  // The unassigned file of a request key (for the card's reason).
  function byFileOf(k) { if (!U) return null; for (var i = 0; i < U.length; i++) if (keyOf(U[i]) === k) return U[i]; return null; }

  // ---------- The agent: what was sent from here, its progress and its cancellation ----------
  var call = function (path, bodyContent) { return PD.call(path, bodyContent); };
  var live = function (t) { return PD.live(t); };
  function send() {
    if (!REQUEST || !AG || REQUEST.sending) return;
    var xs = REQUEST.xs.slice(0, CAP_REQUEST);
    if (!xs.length) return;
    var brains = [];
    xs.forEach(function (x) { var c = brainOf(x); if (c && brains.indexOf(c) < 0) brains.push(c); });
    var t = REQUEST.type, pr = provider(), mo = model();
    var label = t === "feat" ? L("Propose a feature for " + plural(xs.length, "file", "files"), "Proponer funcionalidad para " + plural(xs.length, "archivo", "archivos"))
      : L("Create a library for " + plural(xs.length, "shared file", "shared files"), "Crear librería para " + plural(xs.length, "archivo compartido", "archivos compartidos"));
    REQUEST.sending = true; REQUEST.error = null; paintList();
    call("/api/agent", { type: "assign", request: textCurrent(), label: label, brains: brains, provider: pr ? pr.id : undefined, model: mo ? mo.id : undefined })
      .then(function (tr) {
        AGS.sent[tr.id] = true; saveAgs();
        REQUEST = null; JOBS = [tr].concat(JOBS.filter(function (x) { return x.id !== tr.id; }));
        repaint(); PD.update();
      })
      .catch(function (e) { if (REQUEST) { REQUEST.sending = false; REQUEST.error = e.message; paintList(); } });
  }
  var reload = function () { if (typeof window.location !== "undefined" && window.location && window.location.reload) { window.location.reload(); return true; } return false; };
  // What the agent is running is brought by the component for the whole viewer: here, the standalone requests sent from this tab.
  PD.listen(function (ev) {
    if (ev !== "jobs") return;
    JOBS = PD.jobs().filter(function (t) { return t.type === "assign" && !t.run && AGS.sent[t.id]; });
    // One sent from here finished: the page reloads once, with the list the agent left (already recompiled).
    var fresh = JOBS.filter(function (t) { return t.status === "finished" && !AGS.reloaded[t.id]; });
    if (fresh.length) {
      fresh.forEach(function (t) { AGS.reloaded[t.id] = true; }); saveAgs();
      if (reload()) return;
    }
    repaint();
  });
  var STATUSES = function (e) { return PD.status(e); };
  function job(t) {
    var e = STATUSES(t.status), steps = t.steps || [];
    var changes = (t.changes || []).map(function (c) { return "<li><b>" + esc(c.repo) + "</b>: " + c.files.map(function (a) { return "<code>" + esc(a) + "</code>"; }).join(" ") + "</li>"; }).join("");
    return '<li class="sp-job"><div class="sp-heading"><b>' + esc(t.label) + '</b><span class="fd-state ' + e[1] + '">' + e[0] + "</span></div>" +
      (live(t) && steps.length ? '<ul class="sp-steps">' + steps.slice(-4).map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul>" : "") +
      (t.status === "queued" ? "<small>" + L("Waits for the previous request to finish.", "Espera a que termine el pedido anterior.") + "</small>" : "") +
      (t.status === "running" ? "<small>" + L("When it finishes, the page reloads with the list up to date.", "Cuando termine, la página se recarga con la lista al día.") + "</small>" : "") +
      (t.status === "finished" ? "<small>" + L("The list below already includes what it assigned. The drafts it wrote are reviewed and promoted with <code>flowbrain promote</code>.", "La lista de abajo ya incluye lo que asoció. Los borradores que escribió se revisan y se promueven con <code>flowbrain promote</code>.") + "</small>" : "") +
      (t.error ? '<p class="fd-msg error">' + esc(PD.said(t.error)) + "</p>" : "") +
      (!live(t) && t.result ? '<details class="tf"><summary>' + L("What the agent said", "Lo que dijo el agente") + '</summary><p class="sp-result">' + esc(t.result) + "</p></details>" : "") +
      (changes ? '<div class="sp-changes"><small>' + L("Changed in the repos, uncommitted:", "Cambió en los repos, sin commitear:") + "</small><ul>" + changes + "</ul></div>" : "") +
      '<div class="fd-action">' + (live(t) ? '<button type="button" class="button" data-action="cancel-agent" data-k="' + esc(t.id) + '">' + L("Cancel", "Cancelar") + "</button>" : '<button type="button" class="button" data-action="close-agent" data-k="' + esc(t.id) + '">' + L("Close", "Cerrar") + "</button>") +
      (t.status === "failure" || t.status === "cancelled" ? '<button type="button" class="button" data-action="reload">' + L("Reload to see what it changed", "Recargar para ver lo que cambió") + "</button>" : "") + "</div></li>";
  }
  // The standalone requests ("Propose a feature", "Create a library") are seen on the page; the batch, in the panel.
  function htmlAgent() {
    if (!AG || !JOBS.length) return "";
    return '<div class="un-agent"><h2>' + L("The agent", "El agente") + '</h2><ul class="list">' + JOBS.map(job).join("") + "</ul></div>";
  }

  // ---------- Not product ----------
  var REASONS = ["test", "config", "script", "generated", "other"];
  var reasonEt = function (m) {
    return m === "test" ? L("Tests", "Tests") : m === "config" ? L("Configuration", "Configuración") : m === "script" ? L("Script", "Script") : m === "generated" ? L("Generated", "Generado") : L("Other", "Otro");
  };
  // The reason proposed according to the path; the person changes it if it is not right.
  var reasonLikely = function (a) {
    var r = fileOf(a), path = a.slice(a.indexOf(":") + 1);
    if (/(^|\/)(tests?|__tests__|spec|e2e|fixtures|mocks?)\//i.test(path) || /[._-](test|spec)\./i.test(r)) return "test";
    if (/(^|\/)(generated|__generated__|gen|dist|build)\//i.test(path) || /\.(g|gen|generated)\.[^.]+$/i.test(r)) return "generated";
    if (/(^|\/)(scripts?|bin|tools)\//i.test(path)) return "script";
    if (/(^|\/)(config|conf|settings)\//i.test(path) || /(\.config\.[^.]+|rc|\.(json|ya?ml|toml|ini|env\.example))$/i.test(r)) return "config";
    return "other";
  };
  var covers = function (e, y) { return y.to === e || y.to.indexOf(e + "/") === 0; };
  // The file and the folders that contain it (up to 4, without the repo root), with how many unassigned each would cover.
  function scopes(x) {
    var out = [[x.to, L("This file", "Este archivo") + " (" + fileOf(x.to) + ")"]], k = folderOf(x.to);
    while (out.length < 5 && k.charAt(k.length - 1) !== ":") {
      var n = U.filter(function (y) { return y.c === x.c && covers(k, y); }).length;
      out.push([k, L("The folder ", "La carpeta ") + pathOf(k, x) + "/ (" + plural(n, L("unassigned file", "archivo sin asociar"), L("unassigned files", "archivos sin asociar")) + ")"]);
      k = folderOf(k);
    }
    return out;
  }
  function panelNotProduct(x) {
    var m = reasonLikely(x.to);
    return '<div class="fd-edit un-np"><p class="fd-note">' + L("It stops being listed here and in <code>unassigned</code>. It is saved in the brain's <code>not-product.yaml</code>, and you can undo it in «Marked as not product».", "Deja de listarse acá y en <code>unassigned</code>. Se guarda en el <code>not-product.yaml</code> del cerebro, y se deshace en «Marcados como no de producto».") + "</p>" +
      '<div class="fd-line"><label>' + L("What", "Qué") + ' <select id="un-np-entry">' + scopes(x).map(function (o) { return '<option value="' + esc(o[0]) + '">' + esc(o[1]) + "</option>"; }).join("") + "</select></label> " +
      "<label>" + L("Why", "Por qué") + ' <select id="un-np-reason">' + REASONS.map(function (v) { return '<option value="' + v + '"' + (v === m ? " selected" : "") + ">" + reasonEt(v) + "</option>"; }).join("") + "</select></label> " +
      '<button type="button" class="button pri" data-action="noprod-mark" data-a="' + esc(x.to) + '"' + (busy ? " disabled" : "") + ">" + L("Mark as not product", "Marcar como no de producto") + "</button>" +
      '<button type="button" class="button" data-action="noprod" data-a="' + esc(x.to) + '">' + L("Cancel", "Cancelar") + "</button></div></div>";
  }
  var totalIgnored = function () { return IGNORED.reduce(function (n, m) { return n + (m.n || 0); }, 0); };
  // The mark that covers a file: the file itself or a folder above it.
  var covering = function (id) { return IGNORED.filter(function (m) { var f = local(id, m), e = local(m.e, m); return f === e || f.indexOf(e + "/") === 0; })[0] || null; };
  function htmlIgnored() {
    if (!IGNORED.length) return "";
    var t = totalIgnored();
    return '<details class="tf un-ignored"' + (HIT && covering(HIT) ? " open" : "") + "><summary>" + L("Marked as not product: " + plural(t, "file", "files") + " (" + plural(IGNORED.length, "entry", "entries") + ")", "Marcados como no de producto: " + plural(t, "archivo", "archivos") + " (" + plural(IGNORED.length, "entry", "entradas") + ")") + "</summary>" +
      '<p class="fd-note">' + L("Tests, configuration, scripts or generated files: they are not listed above or in <code>unassigned</code>. They live in each brain's <code>not-product.yaml</code>.", "Tests, configuración, scripts o generados: no se listan arriba ni en <code>unassigned</code>. Viven en el <code>not-product.yaml</code> de cada cerebro.") +
      (ED ? "" : " " + L("To list them again, remove the entry from that file and recompile, or open this page with <code>flowbrain viewer --serve</code> and undo it here.", "Para volver a listarlos, sacá la entrada de ese archivo y recompilá, o abrí esta página con <code>flowbrain viewer --serve</code> y deshacela acá.")) + "</p>" +
      '<ul class="list">' + IGNORED.map(function (m, i) {
        var c = BRAINS.length > 1 && BRAINS[m.c] ? ' <span class="chip">' + esc(BRAINS[m.c].name) + "</span>" : "";
        return '<li class="un-ignored-row' + (HIT && covering(HIT) === m ? " un-hit" : "") + '"><code>' + esc(local(m.e, m)) + '</code> <span class="chip">' + reasonEt(m.m) + "</span>" + c + " <small>" +
          (m.n ? plural(m.n, L("unassigned file hidden", "archivo sin asociar oculto"), L("unassigned files hidden", "archivos sin asociar ocultos")) : L("it hides no unassigned file today", "hoy no oculta ningún archivo sin asociar")) + "</small>" +
          (ED ? ' <button type="button" class="button small" data-action="noprod-undo" data-k="' + i + '"' + (busy ? " disabled" : "") + ">" + L("Undo", "Deshacer") + "</button>" : "") + "</li>";
      }).join("") + "</ul></details>";
  }

  // ---------- Architecture: configuration and start-up ----------
  // Who reads it. The engine's proper names go as they are; the generic ones, in the viewer's language.
  function whyArch(x) {
    if (x.r === "start") return L("It starts the app.", "Pone en marcha la app.");
    var b = x.b;
    return b === "Tests" ? L("It prepares the tests.", "Prepara los tests.") : b === "CI" ? L("Continuous integration reads it.", "Lo lee la integración continua.")
      : b === "AI agent" ? L("The AI agent's folder.", "Es de la carpeta del agente de IA.") : b === "Tool folder" || b === "Dotfile" || b === "Tool settings" ? L("A development tool reads it.", "Lo lee una herramienta de desarrollo.")
      : L("Read by ", "Lo lee ") + esc(b) + ".";
  }
  function htmlArch() {
    if (!ARCH.length) return "";
    return '<details class="tf un-arch"' + (ARCH.some(function (x) { return x.to === HIT; }) ? " open" : "") + "><summary>" + L("Architecture, not counted: " + plural(ARCH.length, "file", "files"), "De arquitectura, no " + (ARCH.length === 1 ? "cuenta" : "cuentan") + ": " + plural(ARCH.length, "archivo", "archivos")) + "</summary>" +
      '<p class="fd-note">' + L("Configuration and start-up: they hold the project up and are no part of the product, so they need no feature. One that the product uses, that serves endpoints or that reads data stays in the list.", "Configuración y arranque: sostienen el proyecto y no son parte del producto, así que no necesitan funcionalidad. El que el producto usa, atiende endpoints o lee datos se queda en la lista.") +
      (ED ? "" : " " + L("If one is product, add it to <code>not-product.yaml</code> with <code>reason: product</code> and recompile, or open this page with <code>flowbrain viewer --serve</code>.", "Si uno es de producto, sumalo a <code>not-product.yaml</code> con <code>reason: product</code> y recompilá, o abrí esta página con <code>flowbrain viewer --serve</code>.")) + "</p>" +
      '<ul class="list">' + ARCH.map(function (x, i) {
        return '<li class="un-arch-row' + (HIT === x.to ? " un-hit" : "") + '"><code>' + esc(local(x.to, x)) + '</code> <span class="chip">' + whatEt(x.r) + "</span>" + (BRAINS.length > 1 ? ' <span class="chip">' + esc(brainOf(x)) + "</span>" : "") + " <small>" + whyArch(x) + "</small>" +
          (ED ? ' <button type="button" class="button small" data-action="arch-back" data-k="' + i + '"' + (busy ? " disabled" : "") + ">" + L("It is product", "Es de producto") + "</button>" : "") + "</li>";
      }).join("") + "</ul></details>";
  }
  // "It is product" puts it back in the list; in the list, "Take it out again" undoes it. The server recompiles and the page reloads.
  function relist(x, back) {
    if (busy || !ED || !x) return;
    var path = local(x.to, x);
    busy = true; MSG = { text: L("Saving…", "Guardando…") }; repaint();
    call("/api/edit", { type: "not_product", brain: brainOf(x), file: path, entry: path, reason: back ? "product" : null })
      .then(function () {
        busy = false;
        if (reload()) return;
        MSG = { text: back ? L(path + " goes back to the list: reload the page to see it.", path + " vuelve a la lista: recargá la página para verlo.") : L(path + " leaves the list: reload the page.", path + " sale de la lista: recargá la página.") };
        repaint();
      }).catch(function (e) { busy = false; MSG = { text: e.message, error: true }; repaint(); });
  }

  // ---------- Filas ----------
  function selector(key, x) {
    var fs = featsOf(x);
    if (!fs.length) return '<p class="fd-note">' + L("This brain has no features with a page yet: create them with <code>/flowbrain-features</code>.", "Este cerebro no tiene funcionalidades con página todavía: se crean con <code>/flowbrain-features</code>.") + "</p>";
    return '<div class="fd-line un-other"><select id="un-feat" aria-label="' + L("Feature", "Funcionalidad") + '">' + fs.map(function (n) { return '<option value="' + esc(n.id) + '">' + esc(n.n) + "</option>"; }).join("") + "</select>" +
      '<button type="button" class="button pri" data-action="assign-chosen" data-k="' + esc(key) + '"' + (busy ? " disabled" : "") + ">" + L("Assign", "Asociar") + "</button></div>";
  }
  function selectorLib(x) {
    var ls = libsOf(x);
    return '<div class="fd-line un-other"><select id="un-lib" aria-label="' + L("Library", "Librería") + '">' + ls.map(function (n) { return '<option value="' + esc(n.id) + '">' + esc(n.n) + "</option>"; }).join("") + "</select>" +
      '<button type="button" class="button pri" data-action="assign-lib" data-k="' + esc(x.to) + '"' + (busy ? " disabled" : "") + ">" + L("Assign", "Asociar") + "</button></div>";
  }
  function row(x) {
    var que = x.g
      ? '<span class="un-rec">→ <a href="#/f/' + encodeURIComponent(x.g[0]) + '">' + esc(name(x.g[0])) + "</a></span>" + labelConf(x) + " <small>" + esc(reasonOf(x.g[0], x.g[1], x.g[3])) + "</small>"
      : x.m ? '<span class="fd-state na">' + L("Shared code", "Código compartido") + "</span> <small>" + L("Used by " + x.m + " features and none dominates: it fits a library, not a feature.", "Lo usan " + x.m + " funcionalidades y ninguna domina: conviene una librería, no una funcionalidad.") + (x.mt ? " " + L("They get to it through other shared code.", "Llegan a él por otro código compartido.") : "") +
        (ED && !libsOf(x).length ? " " + L("This brain has no library yet: «Create library» asks the agent for one.", "Este cerebro no tiene librerías todavía: «Crear librería» se la pide al agente.") : "") + "</small>"
      : x.r ? "" : (x.w || []).length ? '<span class="fd-state na">' + whatEt("used") + "</span> <small>" + whatToDo("used") + "</small>"
      : '<span class="fd-state na">' + L("No hint", "Sin pista") + "</span> <small>" + L("Nothing links it to a feature: no imports, no endpoints, no folder neighbors.", "Nada lo une a una funcionalidad: ni imports, ni endpoints, ni vecinos de carpeta.") + "</small>";
    if (x.r) que = '<span class="fd-state na">' + whatEt(x.r) + "</span> <small>" + (x.p ? L("You said it is product: choose its feature.", "Dijiste que es de producto: elegí su funcionalidad.") : whatIs(x.r) + " " + whatToDo(x.r)) + "</small>" + (que ? "<div>" + que + "</div>" : "");
    que += useHtml(x);
    // Its own actions first, then the explanation and the request last, as in Fidelity.
    var buttons = "";
    if (ED) {
      var a = ' data-a="' + esc(x.to) + '"' + (busy ? " disabled" : "");
      buttons += (x.g ? '<button type="button" class="button' + (confOf(x) === "low" ? "" : " pri") + '" data-action="assign" data-f="' + esc(x.g[0]) + '"' + a + ">" + L("Assign to ", "Asociar a ") + esc(name(x.g[0])) + "</button>" : "") +
        (x.o || []).map(function (o) { return '<button type="button" class="button" data-action="assign" data-f="' + esc(o[0]) + '" title="' + esc(reasonOf(o[0], o[1], o[2])) + '"' + a + ">" + esc(name(o[0])) + "</button>"; }).join("") +
        '<button type="button" class="button' + (OTHER === x.to ? " on" : "") + '" data-action="other" data-k="' + esc(x.to) + '">' + (x.g ? L("Another…", "Otra…") : L("Choose feature", "Elegir funcionalidad")) + "</button>" +
        '<button type="button" class="button' + (CODE && CODE.to === x.to ? " on" : "") + '" data-action="code" data-a="' + esc(x.to) + '">' + (CODE && CODE.to === x.to ? L("Hide code", "Ocultar código") : L("View code", "Ver código")) + "</button>" +
        (x.m && libsOf(x).length ? '<button type="button" class="button' + (LIB === x.to ? " on" : "") + '" data-action="lib" data-a="' + esc(x.to) + '">' + L("Assign to a library…", "Asociar a una librería…") + "</button>" : "") +
        (x.p ? '<button type="button" class="button" data-action="arch-out" data-a="' + esc(x.to) + '"' + (busy ? " disabled" : "") + ">" + L("Take it out again", "Volver a sacarlo") + "</button>" : "") +
        (!x.p && (kind(x) === "nohint" || x.r) ? '<button type="button" class="button' + (NP === x.to ? " on" : "") + '" data-action="noprod" data-a="' + esc(x.to) + '">' + L("Not product…", "No es de producto…") + "</button>" : "");
    }
    // The agent requests are also built without a server: there they are copied.
    var cl = kind(x), nv = cl === "recommended" ? 0 : neighborsOf(x).filter(function (y) { return cl === "shared" || canBeFeat(y); }).length;
    if (cl === "shared") buttons += '<button type="button" class="button" data-action="create-lib" data-a="' + esc(x.to) + '" title="' + esc(L("With the shared files of this folder", "Con los archivos compartidos de esta carpeta")) + '">' + L("Create library", "Crear librería") + (nv > 1 ? " (" + num(nv) + ")" : "") + "</button>";
    if (canBeFeat(x)) buttons += '<button type="button" class="button" data-action="new-feat" data-a="' + esc(x.to) + '" title="' + esc(L("With the files of this folder that have no hint", "Con los archivos sin pista de esta carpeta")) + '">' + L("Propose new feature", "Proponer funcionalidad nueva") + (nv > 1 ? " (" + num(nv) + ")" : "") + "</button>";
    buttons += buttonExplain(x) + buttonAdd("a|" + x.to, [x], L("Request", "Pedir"));
    return '<li class="un-row' + (HIT === x.to ? " un-hit" : "") + '"><div class="un-what"><code title="' + esc(local(x.to, x)) + '">' + esc(fileOf(x.to)) + '</code> <span class="layer layer-' + esc(x.k) + '">' + esc(layer(x.k)) + "</span><div>" + que + "</div></div>" +
      (buttons ? '<div class="fd-actions">' + buttons + "</div>" : "") + (OTHER === x.to ? selector(x.to, x) : "") + (LIB === x.to ? selectorLib(x) : "") + (NP === x.to ? panelNotProduct(x) : "") + (CODE && CODE.to === x.to ? panelCode(x) : "") + askHtml(x) + requestItem(x.to) + "</li>";
  }
  // ---------- "Explain what it does": a prompt for the person's own LLM ----------
  // ASK: the last one copied ({ to, note, error, text }). The prompt goes in English and asks for the answer in the viewer's language.
  var ASK = null, FENCE = "\x60\x60\x60\x60";
  var COPY_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"></rect><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"></path></svg>';
  var buttonExplain = function (x) { return '<button type="button" class="button fd-copy" data-action="explain" data-a="' + esc(x.to) + '" title="' + esc(L("Copies a prompt for your own LLM: it explains the file, proposes where it goes, asks you what it needs and assigns it", "Copia un prompt para tu propio LLM: te explica el archivo, propone dónde va, te pregunta lo que necesita y lo asocia")) + '">' + COPY_ICON + L("Explain what it does", "Explicar funcionalidad") + "</button>"; };
  function promptOf(x, code) {
    var c = brainOf(x) || "<brain>", names = function (ns) { return ns.length ? ns.map(function (n) { return n.n + " (" + local(n.id, x) + ")"; }).join("; ") : "none yet"; };
    var out = ["Help me decide which part of the product a file of this project belongs to. FlowBrain (its code index) sees it and cannot tell. Do it in three steps: explain it, propose where it goes and ask me what you need, and assign it once I answer. Talk to me in " + L("English", "Spanish") + ", in plain words: I may not have written this code.",
      "", "## The file, and what FlowBrain knows", "", lineOf(x)];
    if (x.wt) out.push("- Tests that use it: " + x.wt);
    out.push("- Features of this brain: " + names(featsOf(x)), "- Libraries of this brain: " + names(libsOf(x)),
      "", "## Step 1. Explain it", "", "Read the file and whoever uses it before answering, if you can open the project.", "",
      "1. What it is for in the product, in two or three sentences and without jargon.",
      "2. Who uses it, and from which screens or processes. If nobody does, whether it looks left over or loaded some other way, and what tells you so.",
      "3. What a user would notice if it failed or changed.", "", "Do not guess: say what the code does not tell.",
      "", "## Step 2. Propose where it goes, and ask me", "",
      "- The options are: an existing feature, a library (several features use it), a new feature or library, or not product (tests, configuration, scripts, generated, start-up). Give me the one you recommend first, and why. FlowBrain's recommendation is only a hint.",
      "- Ask me only what the code cannot answer. Then stop and wait: change nothing before my answer.",
      "", "## Step 3. Do it, after I answer", "",
      "- The brain is .flowbrain/" + c + "/ in the project's folder. Write only there: never the project's code, and do not delete files.",
      "- Feature or library: add " + local(x.to, x) + " to the code list in the frontmatter of its page (product/feat-*.md or technology/lib-*.md).",
      "- New one: a draft in _drafts/product/feat-<id>.md or _drafts/<repo-id>/technology/lib-<id>.md, which I review and promote with flowbrain promote <id> --write. Until then the file stays unassigned.",
      "- Not product: tell me to press «" + L("Not product…", "No es de producto…") + "» on this file in the viewer.",
      "- Compile and prove it: flowbrain compile --brain " + c + ", then flowbrain unassigned --brain " + c + ". The file must no longer be listed.",
      "- Finish by telling me what you wrote and where.");
    if (code && code.lines) {
      out.push("", "## Source of " + pathOf(x.to, x), "");
      if (code.trimmed) out.push("The file is longer: these are its first " + code.trimmed.shown + " lines.", "");
      out.push(FENCE, code.lines.join("\n"), FENCE);
    } else out.push("", "The source is not included: open the file.");
    return out.join("\n") + "\n";
  }
  var get = function (path) { return fetch(path, { method: "GET", headers: { "x-flowbrain-token": ED.token } }).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || L("the server responded ", "el servidor respondió ") + r.status); return j; }); }); };
  function explain(x) {
    var ready = function (code, why) {
      var text = promptOf(x, code);
      var note = code ? L("It carries the file's code, with any secret masked, and who uses it.", "Lleva el código del archivo, con las claves tapadas, y quién lo usa.") : L("It goes without the code" + (why ? " (" + why + ")" : "") + ": paste it in an LLM that can open the project.", "Va sin el código" + (why ? " (" + why + ")" : "") + ": pegalo en un LLM que pueda abrir el proyecto.");
      copy(text, function (ok) {
        ASK = ok ? { to: x.to, note: L("✔ Prompt copied: paste it in your LLM. ", "✔ Prompt copiado: pegalo en tu LLM. ") + note } : { to: x.to, error: true, note: L("The browser did not allow copying: copy it from here. ", "El navegador no dejó copiar: copialo de acá. ") + note, text: text };
        watch(x); paintList();
      });
    };
    if (!ED) { ready(null, ""); return; }
    get("/api/file?brain=" + encodeURIComponent(brainOf(x)) + "&file=" + encodeURIComponent(local(x.to, x)) + "&content=1").then(function (d) { ready(d && d.lines ? d : null, d && d.error || ""); }, function (e) { ready(null, e.message); });
  }
  function askHtml(x) {
    var w = WATCH.filter(function (y) { return y.to === x.to; })[0], a = ASK && ASK.to === x.to ? ASK : null;
    if (!w && !a) return "";
    return '<div class="un-ask">' + (a ? '<p class="fd-msg' + (a.error ? " error" : "") + '" role="status"><span>' + esc(a.note) + "</span></p>" + (a.text ? '<textarea class="fd-text" readonly rows="10" aria-label="Prompt">' + esc(a.text) + "</textarea>" : "") : "") +
      (!w ? "" : w.still ? '<p class="fd-msg error" role="status"><span>' + L("The brain changed, but this file still has no owner. If your LLM wrote a draft, promote it; if it assigned it, compiling may be missing.", "El cerebro cambió, pero este archivo sigue sin dueño. Si tu LLM escribió un borrador, promovelo; si lo asoció, puede faltar compilar.") + "</span></p>"
        : '<p class="fd-note">' + L("Waiting for your LLM: when it assigns it, this page updates by itself and tells you.", "Esperando a tu LLM: cuando lo asocie, esta página se actualiza sola y te avisa.") + "</p>") + "</div>";
  }
  // Nobody tells the page that it was assigned from outside: it looks whether the brains changed, reloads and compares, like Fidelity.
  var KEY_WATCH = "flowbrain.unassigned.watch", WATCH = [], CLOSED = [], TIMER = null, LAST = null, SEEN = ED && ED.version || "";
  try { WATCH = JSON.parse(sessionStorage.getItem(KEY_WATCH) || "[]") || []; } catch (e) { /* no storage */ }
  function saveWatch() { try { sessionStorage.setItem(KEY_WATCH, JSON.stringify(WATCH)); } catch (e) { /* no storage */ } }
  function watch(x) {
    if (!ED || !ED.version) return;
    WATCH = WATCH.filter(function (w) { return w.to !== x.to; }).concat([{ to: x.to, v: SEEN }]);
    saveWatch(); look();
  }
  function compareWatched() {
    if (!ED || !ED.version || !U || !WATCH.length) return;
    WATCH = WATCH.filter(function (w) {
      if (!byFile(w.to)) { CLOSED.push(w); return false; }
      if (w.v === ED.version) return true;
      w.still = 1; w.v = ED.version;
      return true;
    });
    saveWatch();
  }
  function look() {
    if (TIMER || !WATCH.length || !ED || !ED.version) return;
    TIMER = setTimeout(function () {
      TIMER = null;
      get("/api/version").then(function (r) {
        // Twice the same: whoever is writing has finished.
        if (busy) LAST = null; else if (r.version !== SEEN && r.version === LAST) { changed(); return; }
        LAST = r.version; look();
      }, function () { look(); });
    }, 3000);
  }
  // What was changed from this page is already on it: it is not news, nor a reason to reload. What left by hand is not waited for.
  function settle() {
    if (!WATCH.length || !ED || !ED.version) return;
    WATCH = WATCH.filter(function (w) { return byFile(w.to); });
    get("/api/version").then(function (r) { SEEN = r.version; WATCH.forEach(function (w) { w.v = SEEN; }); saveWatch(); }, function () { /* it will be seen as a change */ });
  }
  function changed() {
    var a = document.activeElement, writing = a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName || ""), away = root.classList && root.classList.contains("hidden");
    // Never over something half done, nor from another screen: there it waits for the person.
    if (!busy && !OTHER && !NP && !LIB && !REQUEST && !ALL && !writing && !away) { save(); if (reload()) return; }
    var e = elem("un-closed"); if (e) e.innerHTML = '<p class="fd-msg"><span>' + L("The brain changed since this page was opened.", "El cerebro cambió desde que abriste esta página.") + '</span> <button type="button" class="button" data-action="reload">' + L("See the list up to date", "Ver la lista al día") + "</button></p>";
  }
  var closedHtml = function () { return CLOSED.map(function (w) { return '<p class="fd-msg" role="status"><span>✔ <code>' + esc(fileOf(w.to)) + "</code> " + L("is no longer unassigned.", "ya no está sin asociar.") + "</span></p>"; }).join(""); };

  // ---------- What it is for: how much of the code has an owner, and what is lost with the rest ----------
  // The brains with no feature yet: nothing in them can have an owner, so the engine lists none of their files. That is not 100%.
  var NO_FEATS = BRAINS.length > 1 ? BRAINS.map(function (b, i) { return i; }).filter(function (i) { return !(D.features || []).some(function (f) { return f.id.indexOf(BRAINS[i].name + "/") === 0; }); }) : [];
  var noFeats = function (i) { return NO_FEATS.indexOf(i) >= 0; };
  var filesIn = function (i) { var F = D.fidelity, here = function (x) { return x.c === i; }; return F ? (F.files || []).filter(here).length + (F.uncertain || []).filter(here).length : 0; };
  function noFeatsHtml() {
    if (!NO_FEATS.length) return "";
    var n = NO_FEATS.reduce(function (t, i) { return t + filesIn(i); }, 0), one = NO_FEATS.length === 1, names = NO_FEATS.map(function (i) { return "<b>" + esc(BRAINS[i].name) + "</b>"; }).join(", ");
    return '<p class="fd-note">' + L(names + (one ? " has" : " have") + " no features yet, so there is nothing to assign " + (one ? "its" : "their") + " files to" + (n ? " (" + num(n) + ")" : "") + " and they do not count here. Create them with <code>/flowbrain-features</code> in the agent.",
      names + " todavía no " + (one ? "tiene" : "tienen") + " funcionalidades: no hay a qué asociar sus archivos" + (n ? " (" + num(n) + ")" : "") + " y no cuentan acá. Se crean con <code>/flowbrain-features</code> en el agente.") + "</p>";
  }
  // The code files of a brain (or of all of them) that count: the ones marked as not product and the architecture do not, nor
  // those of a brain with no features.
  function coverage(c) {
    var F = D.fidelity, here = function (x) { return c === undefined ? !noFeats(x.c) : x.c === c; };
    if (!F || !U) return null;
    var off = IGNORED.filter(here).reduce(function (n, m) { return n + (m.n || 0); }, 0), total = (F.files || []).filter(here).length + (F.uncertain || []).filter(here).length - off - ARCH.filter(here).length;
    var loose = U.filter(here).length;
    return total >= loose && total > 0 ? { total: total, own: total - loose, pct: Math.floor(100 * (total - loose) / total) } : null;
  }
  function purposeHtml() {
    var t = coverage(), most = U.filter(function (x) { return x.r !== "barrel" && (x.w || []).length > 1; }).sort(function (a, b) { return b.w.length - a.w.length || (a.to < b.to ? -1 : 1); }).slice(0, 3);
    var bar = function (label, v) { return "<li><span>" + esc(label) + '</span><span class="un-bar" aria-hidden="true"><i style="width:' + v.pct + '%"></i></span><small><b>' + num(v.pct) + "%</b> · " + num(v.own) + L(" of ", " de ") + num(v.total) + "</small></li>"; };
    var bars = t && BRAINS.length > 1 ? BRAINS.map(function (b, i) {
      if (noFeats(i)) return "<li><span>" + esc(b.name) + '</span><span></span><small>' + L("No features yet", "Sin funcionalidades todavía") + "</small></li>";
      var v = coverage(i); return v ? bar(b.name, v) : ""; }).join("") : t ? bar(L("With an owner", "Con dueño"), t) : "";
    return '<div class="fd-how">' + (t ? "<p>" + L("Of <b>" + num(t.total) + "</b> code files, FlowBrain knows which feature or library <b>" + num(t.own) + "</b> belong to. Of the other <b>" + num(U.length) + "</b> it does not know which part of the product they are.", "De <b>" + num(t.total) + "</b> archivos de código, FlowBrain sabe de qué funcionalidad o librería son <b>" + num(t.own) + "</b>. De los otros <b>" + num(U.length) + "</b> no sabe de qué parte del producto son.") + "</p>" : "") +
      "<p>" + L("While they are here, no feature's card shows them: neither you nor your agent see them when asking about it, and if someone changes one, nothing says which part of the product it is. ", "Mientras estén acá, no salen en la ficha de ninguna funcionalidad: ni vos ni tu agente los ven al preguntar por ella, y si alguien cambia uno, nada dice de qué parte del producto es. ") +
      (most.length ? L("The most used: ", "Los más usados: ") + most.map(function (x) { return "<code>" + esc(fileOf(x.to)) + "</code> (" + plural(x.w.length, L("file uses it", "archivo lo usa"), L("files use it", "archivos lo usan")) + ")"; }).join(", ") + "." : "") + "</p>" +
      (bars ? '<ul class="un-cover">' + bars + "</ul>" : "") + noFeatsHtml() +
      '<div class="io-tw"><table class="io-t un-ways"><thead><tr><th>' + L("What they are", "Qué son") + "</th><th>" + L("How it is known", "Cómo se sabe") + "</th><th>" + L("Files", "Archivos") + "</th><th>" + L("What to do", "Qué hacer") + "</th><th></th></tr></thead><tbody>" +
      WHAT.map(function (k) {
        var n = U.filter(function (x) { return what(x) === k; }).length, on = S && S.what === k;
        return n ? "<tr><td>" + whatEt(k) + "</td><td>" + whatIs(k) + "</td>" + '<td data-u="' + (n === 1 ? L("file", "archivo") : L("files", "archivos")) + '">' + num(n) + "</td><td>" + whatToDo(k) + '</td><td><button type="button" class="button small' + (on ? " on" : "") + '" aria-pressed="' + on + '" data-fl="un"' + (on ? "" : ' data-see="1"') + ' data-fl-set="' + esc(JSON.stringify({ what: k })) + '">' + (on ? L("See all", "Ver todos") : L("See them", "Verlos")) + "</button></td></tr>" : "";
      }).join("") + "</tbody></table></div></div>";
  }

  // ---------- The agent for everything ----------
  var ALL = false;
  function topHtml() {
    var n = U.length, mo = AG ? model() : null, one = mo && typeof mo.costByFileUsd === "number" ? mo.costByFileUsd : null, now = Math.min(n, PD.cap || n), files = function (k) { return plural(k, L("file", "archivo"), L("files", "archivos")); };
    if (PD.runLive && PD.run && PD.runLive(PD.run("assign"))) return "<p><b>" + L("The agent is assigning the files.", "El agente está asociando los archivos.") + '</b></p><button type="button" class="button sp-request" data-action="all-see">' + L("See the progress", "Ver el avance") + "</button>";
    var cost = !mo ? "" : one === null ? L("There is no estimate for " + esc(mo.name) + ": the actual cost shows while it runs.", "No hay estimación para " + esc(mo.name) + ": el costo real se ve mientras corre.") : L("Estimated cost: ", "Costo estimado: ") + "<b>≈ " + PD.dollars(one * now) + "</b> " + L("with ", "con ") + esc(mo.name) + ".";
    var head = "<p><b>" + files(n) + L(" without an owner", " sin dueño") + "</b> " + cost + "</p>";
    if (!mo) return head + '<button type="button" class="button sp-request" data-action="all-list" title="' + esc(L("There is no agent to run it from here: it prepares the request, to download it and give it to yours", "Desde acá no hay un agente que lo corra: arma el pedido, para descargarlo y dárselo al tuyo")) + '">' + L("Prepare the request with everything", "Armar el pedido con todo") + "</button>";
    if (!ALL) return head + '<button type="button" class="button sp-request" data-action="all-ask">' + L("Sort everything with the agent", "Ordenar todo con el agente") + "</button>";
    var es = U.slice(0, now).map(entryOf);
    return head + '<div class="fd-confirm">' + PD.selector("un-all", false) + "<ul><li>" + L("It opens each file and assigns it to its feature or to a library. If none fits, it writes a draft for you to review.", "Abre cada archivo y lo asocia a su funcionalidad o a una librería. Si ninguna encaja, escribe un borrador para que lo revises.") + "</li><li>" +
      L("It goes in " + plural(batchesOfList(es), "batch", "batches") + ". You can cancel it.", "Va en " + plural(batchesOfList(es), "tanda", "tandas") + ". Lo podés cancelar.") + "</li><li>" + L("It reads your code and does not change it: it only writes in the .flowbrain folder.", "Lee tu código y no lo cambia: solo escribe en la carpeta .flowbrain.") + "</li><li>" +
      L("What is not product it only tells you: you mark it here.", "Lo que no es de producto solo te lo dice: lo marcás vos acá.") + "</li>" +
      (now < n ? "<li><b>" + L("A request carries up to " + num(now) + " files: this one takes the first " + num(now) + " of " + num(n) + ".", "Un pedido lleva hasta " + num(now) + " archivos: este lleva los primeros " + num(now) + " de " + num(n) + ".") + "</b></li>" : "") + '</ul><div class="fd-actions"><button type="button" class="button sp-request" data-action="all-go">' + L("Start with " + files(now), "Empezar con " + files(now)) + '</button><button type="button" class="button" data-action="all-no">' + L("Not now", "Ahora no") + "</button></div></div>";
  }
  function paintTop() { var e = elem("un-top"); if (e && U && U.length) e.innerHTML = topHtml(); }
  PD.listen(function (ev) { if (ev === "jobs" || ev === "chosen") paintTop(); });

  // ---------- See code ----------
  function panelCode(x) {
    var d = CODE.d, path = local(x.to, x);
    if (CODE.error) return '<div class="fd-edit un-code"><p class="fd-msg error">' + L("Could not read the file: ", "No se pudo leer el archivo: ") + esc(CODE.error) + "</p></div>";
    if (!d) return '<div class="fd-edit un-code"><p class="empty">' + L("Reading the file…", "Leyendo el archivo…") + "</p></div>";
    if (d.error) return '<div class="fd-edit un-code"><p class="fd-note">' + L("There is no code to show for <code>" + esc(path) + "</code>: ", "No hay código para mostrar de <code>" + esc(path) + "</code>: ") + esc(d.error) + "</p></div>";
    var ls = d.lines || [];
    if (!ls.length || (ls.length === 1 && ls[0] === "")) return '<div class="fd-edit un-code"><p class="fd-note">' + L("The file <code>" + esc(path) + "</code> is empty.", "El archivo <code>" + esc(path) + "</code> está vacío.") + "</p></div>";
    var r = d.trimmed;
    var note = !r ? "" : '<p class="fd-note">' + (r.total === null
      ? L("Showing the first " + num(r.shown) + " lines: the file weighs " + num(Math.round(r.bytes / 1024)) + " KB, more than this view shows. Open it in your editor to see the rest.", "Se muestran las primeras " + num(r.shown) + " líneas: el archivo pesa " + num(Math.round(r.bytes / 1024)) + " KB, más de lo que muestra esta vista. Abrilo en tu editor para ver el resto.")
      : L("Showing " + num(r.shown) + " of " + num(r.total) + " lines. Open it in your editor to see the rest.", "Se muestran " + num(r.shown) + " de " + num(r.total) + " líneas. Abrilo en tu editor para ver el resto.")) + "</p>";
    return '<div class="fd-edit un-code"><div class="un-code-head"><code>' + esc(path) + "</code> <small>" + plural(ls.length, L("line", "línea"), L("lines", "líneas")) + "</small></div>" + note +
      '<pre class="un-pre">' + ls.map(function (l, i) { return '<span class="un-ln">' + (i + 1) + "</span>" + esc(l); }).join("\n") + "</pre></div>";
  }
  function viewCode(a) {
    if (CODE && CODE.to === a) { CODE = null; paintList(); return; }
    var x = byFile(a);
    if (!x || !ED) return;
    CODE = { to: a, d: null }; paintList();
    fetch("/api/file?brain=" + encodeURIComponent(brainOf(x)) + "&file=" + encodeURIComponent(local(x.to, x)) + "&content=1", { method: "GET", headers: { "x-flowbrain-token": ED.token } })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || L("the server responded ", "el servidor respondió ") + r.status); return j; }); })
      .then(function (d) { if (CODE && CODE.to === a) { CODE.d = d; paintList(); } })
      .catch(function (e) { if (CODE && CODE.to === a) { CODE.error = e.message; paintList(); } });
  }
  function group(g) {
    var x0 = g.xs[0], c = BRAINS.length > 1 ? brainOf(x0) : "", path = pathOf(g.folder, x0), repo = repoOf(g.folder + (path ? "" : "x"), x0);
    var rec = g.feat
      ? '<span class="chip">' + L("Recommended: ", "Recomendada: ") + esc(name(g.feat)) + (g.votes < g.xs.length ? " (" + g.votes + L(" of ", " de ") + g.xs.length + ")" : "") + "</span>"
      : "";
    var actions = "";
    if (ED && path) {
      var dis = busy ? " disabled" : "";
      actions = g.free
        ? (g.feat ? '<button type="button" class="button pri" data-action="assign-folder" data-k="' + esc(g.k) + '" data-f="' + esc(g.feat) + '"' + dis + ">" + L("Assign the folder to ", "Asociar la carpeta a ") + esc(name(g.feat)) + "</button>" : "") +
          '<button type="button" class="button' + (OTHER === g.k ? " on" : "") + '" data-action="other" data-k="' + esc(g.k) + '">' + (g.feat ? L("To another…", "A otra…") : L("Assign the folder…", "Asociar la carpeta…")) + "</button>"
        : "";
    }
    var note = ED && path && !g.free ? '<p class="fd-note">' + L("Other files in this folder already belong to a feature: here you assign them one by one.", "Otros archivos de esta carpeta ya son de alguna funcionalidad: acá se asocia de a uno.") + "</p>" : "";
    var visible = g.xs.slice(0, VISIBLE), rest = g.xs.slice(VISIBLE);
    return '<section class="sp-feat"><div class="sp-heading"><h3><code>' + esc(path ? path + "/" : L("(repo root)", "(raíz del repo)")) + "</code>" + (repo ? " <small>" + esc(repo) + "</small>" : "") + "</h3>" +
      '<div class="sp-actions"><div class="chips"><span class="chip">' + plural(g.xs.length, L("file", "archivo"), L("files", "archivos")) + "</span>" + rec + (c ? '<span class="chip">' + esc(c) + "</span>" : "") + "</div>" +
      buttonAdd("c|" + g.k, g.xs, g.xs.length === 1 ? L("Request", "Pedir") : L("Request the " + num(g.xs.length), "Pedir los " + num(g.xs.length))) + "</div></div>" +
      (actions ? '<div class="fd-actions un-action">' + actions + "</div>" : "") + (OTHER === g.k ? selector(g.k, x0) : "") + note +
      '<ul class="list">' + visible.map(row).join("") + "</ul>" +
      (rest.length ? '<details class="tf"' + (rest.some(function (x) { return HIT === x.to || OTHER === x.to || LIB === x.to || NP === x.to || (CODE && CODE.to === x.to) || (REQUEST && REQUEST.where === x.to); }) ? " open" : "") + "><summary>" + plural(rest.length, L("more file", "archivo más"), L("more files", "archivos más")) + '</summary><ul class="list">' + rest.map(row).join("") + "</ul></details>" : "") + "</section>";
  }

  // ---------- Filter and statistics: the shared component (viewer-filters) ----------
  // The filter configuration is built once; its fixed texts are set in filterTexts() and redone on changing language.
  var GROUPS = ["", "recommended", "shared", "nohint"];
  var CFG = {
    pre: "un", key: "flowbrain.unassigned", unit: ["file", "files"], all: "",
    items: function () { return U; },
    status: { howMany: STEP },
    groups: GROUPS.map(function (g) { return { id: g, es: g ? function (x) { return kind(x) === g; } : null }; }),
    find: { ph: "", text: function (x) { return x.to + " " + (x.g ? name(x.g[0]) : ""); } },
    fields: [
      { id: "brain", only: function () { return BRAINS.length > 1; }, of: function (x) { return x.c; },
        values: function () { return BRAINS.map(function (c, i) { return [i, c.name, U.filter(function (x) { return x.c === i; }).length]; }); },
        labelOf: function (v) { return BRAINS[Number(v)] ? BRAINS[Number(v)].name : v; }, word: function (v) { return L("brain ", "cerebro ") + (BRAINS[Number(v)] ? BRAINS[Number(v)].name : v); } },
      { id: "recommended", orderByCount: true, of: function (x) { return x.g ? x.g[0] : ""; },
        labelOf: name, word: function (v) { return L("recommended ", "recomendada ") + name(v); } },
      { id: "layer", orderByCount: true, of: function (x) { return x.k; },
        labelOf: layer, word: function (v) { return L("layer ", "capa ") + layer(v); } },
      { id: "repo", orderByCount: true, of: function (x) { return repoOf(x.to, x); }, word: function (v) { return "repo " + v; } },
      { id: "confidence", of: confOf, labelOf: confEt, color: function (v) { return CONF_COLOR[v]; },
        values: function () { return CONF.map(function (v) { return [v, confEt(v), U.filter(function (x) { return confOf(x) === v; }).length]; }); },
        word: function (v) { return L("confidence ", "confianza ") + confEt(v).toLowerCase(); } },
      { id: "what", of: what, labelOf: whatEt, color: function (v) { return WHAT_COLOR[v]; },
        values: function () { return WHAT.map(function (v) { return [v, whatEt(v), U.filter(function (x) { return what(x) === v; }).length]; }); },
        word: function (v) { return whatEt(v).toLowerCase(); } }
    ],
    panels: [
      { field: "what", order: "fixed" },
      { field: "brain" },
      { field: "layer" },
      { field: "recommended", max: 8 },
      { field: "confidence", order: "fixed" }
    ],
    figures: function () {
      var n = function (k) { return U.filter(function (x) { return kind(x) === k; }).length; };
      return [[U.length, L("unassigned files", "archivos sin asociar"), U.length ? "var(--attention)" : ""], [n("recommended"), L("with a recommended feature", "con una funcionalidad recomendada"), n("recommended") ? "var(--good)" : "", "recommended"],
        [n("shared"), L("of shared code", "de código compartido"), "", "shared"], [n("nohint"), L("with no hint at all", "sin ninguna pista"), "", "nohint"], [folders(U).length, L("folders", "carpetas")]]
        .concat(IGNORED.length ? [[totalIgnored(), L("marked as not product (not listed)", "marcados como no de producto (no se listan)")]] : [])
        .concat(ARCH.length ? [[ARCH.length, L("of architecture (not counted)", "de arquitectura (no cuentan)")]] : []);
    },
    onChange: function (all) { refresh(all); }
  };
  // The filter's fixed texts, in the current language. They are changed on the same object (and the same unit list) that the
  // shared component kept when it was created.
  function textsFilter() {
    var g = CFG.groups, c = CFG.fields, p = CFG.panels;
    CFG.unit[0] = L("file", "archivo"); CFG.unit[1] = L("files", "archivos");
    CFG.all = L("all unassigned files", "todos los archivos sin asociar");
    CFG.find.ph = L("Search by path or by recommended feature…", "Buscar por ruta o por funcionalidad recomendada…");
    g[0].label = L("All", "Todos"); g[1].label = L("With a recommendation", "Con recomendación");
    g[2].label = L("Shared code", "Código compartido"); g[3].label = L("No hint", "Sin pista");
    c[0].label = L("Brain", "Cerebro"); c[0].own = L("the chosen brain", "el cerebro elegido");
    c[1].label = L("Recommended", "Recomendada"); c[1].all = L("Any", "Cualquiera"); c[1].own = L("the chosen recommendation", "la recomendada elegida");
    c[2].label = L("Layer", "Capa"); c[2].all = L("All", "Todas"); c[2].own = L("the chosen layer", "la capa elegida");
    c[3].label = "Repo"; c[3].own = L("the chosen repo", "el repo elegido");
    c[4].label = L("Confidence", "Confianza"); c[4].all = L("Any", "Cualquiera"); c[4].own = L("the chosen confidence", "la confianza elegida");
    c[5].label = L("What it is", "Qué es"); c[5].all = L("Any", "Cualquiera"); c[5].own = L("what was chosen", "lo elegido");
    p[0].title = L("What each one is", "Qué es cada uno");
    p[1].title = L("By brain", "Por cerebro");
    p[2].title = L("By layer", "Por capa");
    p[3].title = L("Recommended feature", "Funcionalidad recomendada");
    p[3].noValue = L("no recommendation (shared code or no hint)", "sin recomendación (código compartido o sin pista)");
    p[3].none = L("None has a recommended feature: they are shared code or have no hint.", "Ninguno tiene una funcionalidad recomendada: son código compartido o no tienen pista.");
    p[4].title = L("Confidence of the recommendation", "Confianza de la recomendación");
    p[4].noValue = L("no recommendation, so no confidence (shared code or no hint)", "sin recomendación, así que sin confianza (código compartido o sin pista)");
    p[4].none = L("None has a recommended feature, so there is no confidence to show.", "Ninguno tiene una funcionalidad recomendada, así que no hay confianza para mostrar.");
  }
  if (U) {
    textsFilter();
    if (window.brainI18n && window.brainI18n.onChange) window.brainI18n.onChange(textsFilter);
    fl = window.filtersBrain.create(CFG);
  }
  if (fl) { S = fl.S(); S.howMany = STEP; if (S.brain !== "" && !BRAINS[Number(S.brain)]) S.brain = ""; }
  var save = function () { if (fl) fl.save(); };
  function list() {
    var xs = filtered();
    var msg = MSG ? '<p class="fd-msg' + (MSG.error ? " error" : "") + '">' + esc(MSG.text) + "</p>" : "";
    if (!xs.length) return msg + htmlAgent() + fl.empty(U.length, [L("unassigned file", "archivo sin asociar"), L("unassigned files", "archivos sin asociar")]) + htmlArch() + htmlIgnored();
    var cs = folders(xs), visible = cs.slice(0, S.howMany);
    // "Add all N of the list": the entire filtered list (the filters applied), to the request.
    var addList = buttonAdd("l|", xs, xs.length === 1 ? L("Request it", "Pedirlo") : L("Request the " + num(xs.length) + " in the list", "Pedir los " + num(xs.length) + " de la lista"));
    return msg + htmlAgent() + run(xs) + runNot(xs) + requestsOfList(xs) + fl.result(xs, L(" in ", " en ") + plural(cs.length, L("folder", "carpeta"), L("folders", "carpetas")), addList) +
      visible.map(group).join("") +
      (cs.length > visible.length ? '<p class="fd-more"><button type="button" class="button" data-action="more">' + L("Show " + Math.min(STEP, cs.length - visible.length) + " more folders", "Mostrar " + Math.min(STEP, cs.length - visible.length) + " carpetas más") + "</button> <small>" + num(visible.length) + L(" of ", " de ") + num(cs.length) + "</small></p>" : "") + htmlArch() + htmlIgnored();
  }
  var AS = function () { return '<p class="subtitle">' + L("The code FlowBrain sees and cannot say which part of the product it is. Here you give each file an owner: its feature, a library, or none if it is not product.", "El código que FlowBrain ve y no sabe de qué parte del producto es. Acá le das un dueño a cada archivo: su funcionalidad, una librería, o ninguno si no es de producto.") + "</p>"; };
  function notice() {
    if (!ED) return '<p class="notice">' + L("This page is read-only: you can see each file's recommendation and build the requests for the agent, to copy them. To assign from here (to a feature or a library), accept the high-confidence ones in bulk, mark what is not product, view each file's code or send the requests to the agent, open it with <code>flowbrain viewer --serve</code>: a static page cannot read the repos.", "Esta página es de solo lectura: podés ver la recomendación de cada archivo y armar los pedidos para el agente, para copiarlos. Para asociar desde acá (a una funcionalidad o a una librería), aceptar en lote las de confianza alta, marcar lo que no es de producto, ver el código de cada archivo o mandarle los pedidos al agente, abrila con <code>flowbrain viewer --serve</code>: una página estática no puede leer los repos.") + "</p>";
    return "";
  }
  // "Accept the high-confidence ones": only with the server; it counts those of the filtered list.
  function run(xs) {
    if (!ED) return "";
    var n = xs.filter(function (x) { return confOf(x) === "high"; }).length;
    if (!n) return '<p class="fd-note un-run">' + L("No file in this list has a high-confidence recommendation to accept in bulk: review them one by one, or open the code first.", "Ningún archivo de esta lista tiene una recomendación de confianza alta para aceptar en lote: revisalos de a uno, o abrí el código antes.") + "</p>";
    return '<div class="fd-actions un-run"><button type="button" class="button pri" data-action="accept-high"' + (busy ? " disabled" : "") + ">" + L("Accept the high-confidence ones", "Aceptar las de confianza alta") + " (" + num(n) + ')</button> <small title="' + esc(confByThat("high")) + '">' +
      L("Assigns each one to its recommended feature. Only the files in the list below, with the filters applied.", "Asocia cada uno a su funcionalidad recomendada. Solo los archivos de la lista de abajo, con los filtros aplicados.") + "</small></div>";
  }
  function paintList() { var e = elem("un-list"); if (e) e.innerHTML = list(); }
  // What changes outside a list action (the agent advances): with the list empty there is no #un-list, everything is painted.
  function repaint() { if (U && U.length) paintList(); else paintAll(); }
  var title = function () { return '<div class="sp-title"><h1>' + L("Unassigned", "Sin asociar") + "</h1></div>"; };
  function paintAll() {
    // What was assigned or marked from here also leaves the request.
    pruneList();
    if (!U) {
      root.innerHTML = title() + '<p class="notice">' + L("There is no code index, so there is no telling which files exist. Run <code>flowbrain index</code> on each repo and then <code>flowbrain compile</code> (or <code>flowbrain brains apply</code>).", "No hay índice de código, así que no se sabe qué archivos hay. Corré <code>flowbrain index</code> sobre cada repo y después <code>flowbrain compile</code> (o <code>flowbrain brains apply</code>).") + "</p>";
      return;
    }
    if (!(D.features || []).length) {
      root.innerHTML = title() + '<p class="notice">' + L("There are no features yet, so there is nothing to assign the files to. First deduce the product's features: <code>/flowbrain-features</code> in the agent (or <code>flowbrain feature --guide</code>).", "Todavía no hay funcionalidades, así que no hay a qué asociar los archivos. Primero se deducen las funcionalidades del producto: <code>/flowbrain-features</code> en el agente (o <code>flowbrain feature --guide</code>).") + "</p>";
      return;
    }
    if (!U.length) {
      var ignored = totalIgnored();
      root.innerHTML = title() + AS() + closedHtml() + (MSG ? '<p class="fd-msg' + (MSG.error ? " error" : "") + '">' + esc(MSG.text) + "</p>" : "") + htmlAgent() + '<p class="notice">' + (facts ? L("Done: no unassigned files left.", "Listo: ya no queda ningún archivo sin asociar.") : (NO_FEATS.length ? L("In the brains with features, every file belongs to a feature or library.", "En los cerebros con funcionalidades, todos los archivos son de alguna funcionalidad o librería.") : L("Every file in the index belongs to a feature or library. There is nothing to assign.", "Todos los archivos del índice son de alguna funcionalidad o librería. No hay nada para asociar."))) +
        (ARCH.length ? " " + L(plural(ARCH.length, "file of configuration or start-up needs", "files of configuration or start-up need") + " none: see below.", plural(ARCH.length, "archivo de configuración o arranque no la necesita", "archivos de configuración o arranque no la necesitan") + ": abajo se " + (ARCH.length === 1 ? "ve" : "ven") + ".") : "") +
        (ignored ? " " + L(plural(ignored, "file is", "files are") + " marked as not product and not listed: see them below.", plural(ignored, "archivo está marcado", "archivos están marcados") + " como no de producto y no se " + (ignored === 1 ? "list" : "listan") + ": abajo se ven.") : "") + "</p>" + noFeatsHtml() + htmlArch() + htmlIgnored();
      return;
    }
    root.innerHTML = title() + AS() + notice() + '<div id="un-closed">' + closedHtml() + "</div>" + '<div id="un-top" class="fd-top">' + topHtml() + "</div>" + purposeHtml() + fl.html() + '<div id="un-list">' + list() + "</div>";
  }
  function refresh(all) { S.howMany = STEP; if (REQUEST) REQUEST.copied = false; save(); if (all) paintAll(); else paintList(); }
  var byFile = function (a) { for (var i = 0; i < U.length; i++) if (U[i].to === a) return U[i]; return null; };
  var byKey = function (k) { var cs = folders(U); for (var i = 0; i < cs.length; i++) if (cs[i].k === k) return cs[i]; return null; };
  // Sends the server the assignment of file x (or of its folder, if entry is given) to the feature.
  function requestAssign(x, feat, entry) {
    var bodyContent = { type: "feature", brain: brainOf(x), file: local(x.to, x), feature: local(feat, x) };
    if (entry) bodyContent.entry = local(entry, x);
    return fetch("/api/edit", { method: "POST", headers: { "content-type": "application/json", "x-flowbrain-token": ED.token }, body: JSON.stringify(bodyContent) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || L("the server responded ", "el servidor respondió ") + r.status); return j; }); });
  }
  // Removes from the list what was assigned; returns how many files left.
  function take(x, entry) {
    var before = U.length;
    U = U.filter(function (y) { return y.c !== x.c || (entry ? y.to.indexOf(entry + "/") !== 0 : y.to !== x.to); });
    // With a single file assigned, its folder and those above it already have something with an owner: they can no longer be assigned whole.
    if (!entry) U.forEach(function (y) { if (y.c === x.c && x.to.indexOf(folderOf(y.to) + "/") === 0) delete y.cl; });
    if (CODE && !byFile(CODE.to)) CODE = null;
    if (LIB && !byFile(LIB)) LIB = null;
    if (NP && !byFile(NP)) NP = null;
    facts += before - U.length;
    return before - U.length;
  }
  // Assigns file x (or its folder, if entry is given) to the feature. What was assigned leaves the list without reloading.
  function assign(x, feat, entry) {
    if (busy || !ED || !x || !feat) return;
    busy = true; MSG = { text: L("Saving…", "Guardando…") }; paintList();
    requestAssign(x, feat, entry)
      .then(function (r) {
        busy = false; OTHER = null; LIB = null;
        var left = take(x, entry); settle();
        MSG = { text: r.message + " (" + r.written + ")" + (left > 1 ? " " + L(left + " files left the list.", left + " archivos salieron de la lista.") : "") };
        paintAll();
      }).catch(function (e) { busy = false; MSG = { text: e.message, error: true }; paintList(); });
  }
  // Assigns in a batch, one by one (each assignment writes the page and recompiles), the high-confidence ones of the filtered list.
  function acceptHigh() {
    if (busy || !ED) return;
    var xs = filtered().filter(function (x) { return confOf(x) === "high"; });
    if (!xs.length) return;
    var question = L("Assign " + plural(xs.length, "file", "files") + " to their high-confidence recommended feature? Each one is written to its feature's page.", "¿Asociar " + plural(xs.length, "archivo", "archivos") + " a su funcionalidad recomendada de confianza alta? Cada uno se escribe en la página de su funcionalidad.");
    if (!window.confirm || !window.confirm(question)) return;
    busy = true; OTHER = null;
    var well = 0, errors = [];
    var stepData = function (i) {
      if (i >= xs.length) {
        busy = false; settle();
        MSG = errors.length
          ? { text: L(plural(well, "file was", "files were") + " assigned; " + plural(errors.length, "failed", "failed") + ": ", plural(well, "archivo se asoció", "archivos se asociaron") + "; " + plural(errors.length, "falló", "fallaron") + ": ") + errors.join("; "), error: true }
          : { text: L(plural(well, "file was", "files were") + " assigned to " + (well === 1 ? "its" : "their") + " recommended feature.", plural(well, "archivo se asoció", "archivos se asociaron") + " a su funcionalidad recomendada.") };
        paintAll();
        return;
      }
      var x = xs[i];
      MSG = { text: L("Assigning " + num(i + 1) + " of " + num(xs.length) + "…", "Asociando " + num(i + 1) + " de " + num(xs.length) + "…") }; paintList();
      requestAssign(x, x.g[0])
        .then(function () { well++; take(x); }, function (e) { errors.push(local(x.to, x) + ": " + e.message); })
        .then(function () { stepData(i + 1); });
    };
    stepData(0);
  }

  // "Not product": marks the file or one of its folders; what it covers leaves the list without reloading.
  function markNotProduct(x, entry, reason) {
    if (busy || !ED || !x || !entry) return;
    busy = true; MSG = { text: L("Saving…", "Guardando…") }; paintList();
    call("/api/edit", { type: "not_product", brain: brainOf(x), file: local(x.to, x), entry: local(entry, x), reason: reason })
      .then(function (r) {
        busy = false; NP = null;
        var before = U.length;
        U = U.filter(function (y) { return y.c !== x.c || !covers(entry, y); });
        var left = before - U.length; settle();
        if (CODE && !byFile(CODE.to)) CODE = null;
        if (OTHER && !byFile(OTHER) && !byKey(OTHER)) OTHER = null;
        facts += left;
        var ya = null;
        IGNORED.forEach(function (m) { if (m.c === x.c && local(m.e, m) === local(entry, x)) ya = m; });
        if (ya) { ya.m = reason; ya.n = (ya.n || 0) + left; } else IGNORED.push({ e: entry, m: reason, n: left, c: x.c });
        MSG = { text: L(plural(left, "file is", "files are") + " marked as not product (" + reasonEt(reason).toLowerCase() + ") and left the list. You can undo it in «Marked as not product».", plural(left, "archivo quedó marcado", "archivos quedaron marcados") + " como no de producto (" + reasonEt(reason).toLowerCase() + ") y " + (left === 1 ? "salió" : "salieron") + " de la lista. Se deshace en «Marcados como no de producto».") + " (" + r.written + ")" };
        paintAll();
      }).catch(function (e) { busy = false; MSG = { text: e.message, error: true }; repaint(); });
  }
  // The configuration and start-up files of the filtered list, one by one.
  function markAll() {
    if (busy || !ED) return;
    var xs = filtered().filter(isNot), well = 0, errors = [];
    if (!xs.length) return;
    busy = true;
    var next = function (i) {
      if (i >= xs.length) {
        busy = false; settle();
        MSG = { text: L(plural(well, "file is", "files are") + " marked as not product.", plural(well, "archivo quedó marcado", "archivos quedaron marcados") + " como no de producto.") + (errors.length ? " " + L(plural(errors.length, "failed: ", "failed: "), plural(errors.length, "falló: ", "fallaron: ")) + errors.join("; ") : ""), error: !!errors.length };
        paintAll(); return;
      }
      var x = xs[i], reason = x.r === "config" ? "config" : "other";
      MSG = { text: L("Marking " + num(i + 1) + " of " + num(xs.length) + "…", "Marcando " + num(i + 1) + " de " + num(xs.length) + "…") }; paintList();
      call("/api/edit", { type: "not_product", brain: brainOf(x), file: local(x.to, x), entry: local(x.to, x), reason: reason })
        .then(function () { well++; facts++; U = U.filter(function (y) { return y !== x; }); IGNORED.push({ e: x.to, m: reason, n: 1, c: x.c }); }, function (e) { errors.push(local(x.to, x) + ": " + e.message); })
        .then(function () { next(i + 1); });
    };
    next(0);
  }
  // Undo: removes the mark. The files come back with the page reloaded (the server already recompiled the brain).
  function undoNotProduct(i) {
    var m = IGNORED[i];
    if (busy || !ED || !m) return;
    busy = true; MSG = { text: L("Saving…", "Guardando…") }; repaint();
    call("/api/edit", { type: "not_product", brain: brainOf(m), entry: local(m.e, m), reason: null })
      .then(function () {
        busy = false; IGNORED.splice(i, 1);
        if (m.n && reload()) return;
        MSG = { text: m.n ? L(local(m.e, m) + " is no longer marked: reload the page to see its files in the list again.", local(m.e, m) + " ya no está marcado: recargá la página para volver a ver sus archivos en la lista.") : L(local(m.e, m) + " is no longer marked.", local(m.e, m) + " ya no está marcado.") };
        repaint();
      }).catch(function (e) { busy = false; MSG = { text: e.message, error: true }; repaint(); });
  }

  root.addEventListener("click", function (ev) {
    // From the table of what they are, the filter also takes you to the list, which is below.
    var see = ev.target.closest ? ev.target.closest("button") : null, down = see && see.getAttribute("data-see");
    if (fl && fl.handle(ev, "click")) { var li = down ? elem("un-list") : null; if (li && li.scrollIntoView) li.scrollIntoView({ block: "start" }); return; }
    var b = ev.target.closest ? ev.target.closest("button") : null;
    if (!b) return;
    var action = b.getAttribute("data-action"), k = b.getAttribute("data-k"), g;
    if (action === "more") { S.howMany += STEP; paintList(); return; }
    // Add to or remove from the agent request (the component changes the buttons and the panel, without repainting the list).
    if (action === "request") { PD.add("assign", k); return; }
    if (action === "new-feat" || action === "create-lib") {
      var cl = action === "new-feat" ? "nohint" : "shared", x0 = byFile(b.getAttribute("data-a")), allItem = !!b.getAttribute("data-all");
      var xs = allItem ? filtered().filter(function (x) { return kind(x) === cl; }) : x0 ? neighborsOf(x0) : [];
      if (cl === "nohint") xs = xs.filter(canBeFeat);
      var where = allItem ? "list" : x0 ? x0.to : "";
      if (REQUEST && REQUEST.where === where && REQUEST.type === (action === "new-feat" ? "feat" : "lib")) { REQUEST = null; paintList(); return; }
      if (xs.length) openRequest(action === "new-feat" ? "feat" : "lib", xs, where);
      return;
    }
    if (action === "close-request") { REQUEST = null; paintList(); return; }
    if (action === "copy") { if (REQUEST) copy(textCurrent(), function (ok) { if (REQUEST) { REQUEST.copied = ok ? true : "no"; paintList(); } }); return; }
    if (action === "send") { send(); return; }
    if (action === "cancel-agent") { call("/api/agent/cancel", { id: k }).then(PD.update, PD.update); return; }
    if (action === "close-agent") { delete AGS.sent[k]; saveAgs(); JOBS = JOBS.filter(function (t) { return t.id !== k; }); repaint(); return; }
    if (action === "reload") { reload(); return; }
    if (action === "lib") { var la = b.getAttribute("data-a"); LIB = LIB === la ? null : la; paintList(); return; }
    if (action === "assign-lib") { var sl = elem("un-lib"); assign(byFile(k), sl ? String(sl.value || "") : ""); return; }
    if (action === "noprod") { var na = b.getAttribute("data-a"); NP = NP === na ? null : na; paintList(); return; }
    if (action === "noprod-mark") {
      var se = elem("un-np-entry"), sm = elem("un-np-reason"), xn = byFile(b.getAttribute("data-a"));
      if (xn) markNotProduct(xn, se && se.value ? String(se.value) : xn.to, sm && sm.value ? String(sm.value) : reasonLikely(xn.to));
      return;
    }
    if (action === "noprod-undo") { undoNotProduct(Number(k)); return; }
    if (action === "arch-back") { relist(ARCH[Number(k)], true); return; }
    if (action === "arch-out") { relist(byFile(b.getAttribute("data-a")), false); return; }
    if (action === "other") { OTHER = OTHER === k ? null : k; paintList(); return; }
    if (action === "code") { viewCode(b.getAttribute("data-a")); return; }
    if (action === "explain") { var xe = byFile(b.getAttribute("data-a")); if (xe) explain(xe); return; }
    if (action === "not-all") { markAll(); return; }
    if (action === "all-ask" || action === "all-no") { ALL = action === "all-ask"; paintTop(); return; }
    if (action === "all-go") { ALL = false; PD.sendNow("assign", U.map(entryOf)); paintTop(); return; }
    if (action === "all-see") { PD.stage("working"); return; }
    if (action === "all-list") { PD.add("assign", "t|"); return; }
    if (action === "accept-high") { acceptHigh(); return; }
    if (action === "assign") { assign(byFile(b.getAttribute("data-a")), b.getAttribute("data-f")); return; }
    if (action === "assign-folder") { g = byKey(k); if (g) assign(g.xs[0], b.getAttribute("data-f"), g.folder); return; }
    if (action === "assign-chosen") {
      var sel = elem("un-feat"), feat = sel ? String(sel.value || "") : "";
      g = byKey(k);
      if (g) assign(g.xs[0], feat, g.folder); else assign(byFile(k), feat);
      return;
    }
  });
  root.addEventListener("change", function (ev) {
    if (fl && fl.handle(ev, "change")) return;
    var id = ev.target.id;
    // Provider and model of the standalone request: the same as the request panel's (the component saves them).
    if (id === "un-req-prov" || id === "un-all-prov") PD.choose(String(ev.target.value || ""), null);
    else if (id === "un-req-model" || id === "un-all-model") PD.choose(null, String(ev.target.value || ""));
  });
  root.addEventListener("input", function (ev) { if (fl) fl.handle(ev, "input"); });

  // Choosing another provider or model changes what the open standalone request says.
  PD.listen(function (ev) { if (ev === "chosen" && REQUEST) paintList(); });
  // Coming for one file, from another screen: the list opens on it, marked, with nothing filtered that would hide it.
  var HIT = null;
  function show(id) {
    compareWatched();
    var x = id && U ? byFile(id) : null, arch = ARCH.some(function (y) { return y.to === id; });
    HIT = id || null;
    if (x && fl) {
      var all = { group: "", q: "" };
      CFG.fields.forEach(function (f) { if (f.id !== "brain" || (S.brain !== "" && String(x.c) !== String(S.brain))) all[f.id] = ""; });
      fl.put(all, false);
      // The folders come in pages: as many as it takes to get to its own.
      var at = folders(filtered()).map(function (g) { return g.xs.indexOf(x) >= 0; }).indexOf(true);
      if (at >= S.howMany) S.howMany = Math.ceil((at + 1) / STEP) * STEP;
    }
    if (id && !x && !arch && !covering(id)) MSG = { text: L("That file is no longer unassigned: it already has an owner, or it is not in the index.", "Ese archivo ya no está sin asociar: tiene dueño, o no está en el índice.") };
    paintAll(); look();
    var e = id && root.querySelector ? root.querySelector(".un-hit") : null;
    if (!e || !e.scrollIntoView) return false;
    e.scrollIntoView({ block: "center" });
    return true;
  }
  window.brainUnassigned = { show: show };
})();
`;
