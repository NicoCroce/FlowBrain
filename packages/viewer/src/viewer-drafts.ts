/**
 * "Drafts" (`#/drafts`, dec. 234): closes the cycle request → review → confirm without a terminal. Everything the
 * agent (or `flowbrain draft`) left in each brain's `_drafts/`: features, specifications, libraries, other
 * technical pieces and `flowbrain-note` notes. Each draft shows what changes against the current page (new page,
 * or the field-by-field diff of the frontmatter and section-by-section of the body) and it can be:
 * - "Accept": the server promotes it with the logic of `flowbrain promote` (if the brain stops compiling, it is undone
 *   and the error comes back); afterwards the page reloads to show what is new. "Accept all" does the same with the filtered
 *   list (without the notes, which are not promoted);
 * - "Discard": deletes it from `_drafts/` (asks first: it cannot be undone);
 * - "Request correction": adds a `draft` item to the agent request, the single component (`window.requestBrain`), with
 *   the reviewer's note. The agent edits only `_drafts/`.
 * It needs the viewer served (`flowbrain viewer --serve`): the list comes from `/api/drafts`. Without a server, the screen
 * says why and gives the equivalent terminal commands.
 *
 * The same list is the "To review" stage of the "Agent" button (dec. 236): the request's `draft` type puts it with
 * `review()`, with the same rows, the same diff and the same buttons as this screen (one code for both).
 * This screen is the detail (with filters), without a tab in the navigation: it is reached with "Open the full review".
 * A single number for the whole viewer: how many drafts there are in `_drafts/` (`count()`), the ones waiting for someone to
 * accept or discard them; the button, the stage and this screen's title show that same one. What the
 * agent's last run left is not another number: it is the "From the agent" mark on its row.
 * An empty state always says why. Plain JavaScript inside `String.raw`: no backticks or `${`.
 */
export const DRAFTS_JS = String.raw`
(function () {
  "use strict";
  var V = window.viewerBrain, D = V.D, esc = V.esc, byId = V.byId || {};
  var root = document.getElementById("drafts");
  if (!root) return;
  var ED = window.FLOWBRAIN_EDITING || null, PD = window.requestBrain || null;
  var L = function (en, es) { return window.brainI18n && window.brainI18n.lang === "es" ? es : en; };
  var num = function (n) { return Number(n).toLocaleString(window.brainI18n && window.brainI18n.lang === "es" ? "es" : "en"); };
  var plural = function (n, one, several) { return num(n) + " " + (n === 1 ? one : several); };
  var elem = function (id) { return document.getElementById(id); };
  var BRAINS = (D.brains || []).map(function (c) { return c.name; });
  var NOTICE = "flowbrain.drafts.notice";
  // The panel shows up to IN_PANEL rows; the rest, in the full review (this screen, with filters).
  var IN_PANEL = 50;

  // LIST: null until the server answers. DIFFS: the diff of each open draft. NOTES: what was written for
  // "Request correction". MSG: the result of the last action ({ text, error, lines }).
  var LIST = null, LOADING = false, ERROR = "", DIFFS = {}, OPEN = {}, NOTES = {}, MSG = null, BUSY = false;
  var key = function (x) { return x.brain + "|" + x.origin; };
  var byKey = function (k) { var xs = LIST || []; for (var i = 0; i < xs.length; i++) if (key(xs[i]) === k) return xs[i]; return null; };
  // THE number of drafts (dec. 236): those in _drafts/ waiting for a decision from the person. The ones equal to their page
  // do not count: there is nothing to decide, and indexing writes them again (dec. 415). The ones returned to the agent ("Request
  // correction") do not count: they wait for the agent, and are seen in "To request" or "Working". The same in the button, the stage and the title.
  var review = function () { return (LIST || []).filter(function (x) { return x.status !== "equal" && !(PD && PD.this("draft", key(x))); }); };
  var howMany = function () { return review().length; };
  var CLASSES = ["feature", "specs", "library", "technology", "note"];
  function classEt(c, several) {
    var T = {
      feature: [L("Feature", "Funcionalidad"), L("Features", "Funcionalidades")],
      specs: [L("Specifications", "Especificaciones"), L("Specifications", "Especificaciones")],
      library: [L("Library", "Librería"), L("Libraries", "Librerías")],
      technology: [L("Technical page", "Página técnica"), L("Technical pages", "Páginas técnicas")],
      note: [L("Note", "Nota"), L("Notes", "Notas")]
    };
    return T[c] ? T[c][several ? 1 : 0] : c;
  }
  function statusEt(e) {
    return { new: L("New page", "Página nueva"), different: L("Changes a page", "Cambia una página"), equal: L("Same as the page", "Igual a la página"), note: L("Note to review", "Nota para revisar") }[e] || e;
  }
  var several = function () { var m = {}; (LIST || []).forEach(function (x) { m[x.brain] = true; }); return Object.keys(m).length > 1 || BRAINS.length > 1; };

  // ---------- The filter: the same component as the other screens ----------
  var fl = window.filtersBrain.create({
    pre: "dr", key: "flowbrain.drafts.filter",
    unit: function () { return L(["draft", "drafts"], ["borrador", "borradores"]); },
    all: function () { return L("all the drafts", "todos los borradores"); },
    items: function () { return LIST || []; },
    groups: [{ id: "", label: function () { return L("All", "Todos"); } }].concat(CLASSES.map(function (c) {
      return { id: c, label: function () { return classEt(c, true); }, word: function () { return classEt(c, true).toLowerCase(); }, es: function (x) { return x.class === c; }, hideEmpty: true };
    })),
    find: { ph: function () { return L("Search an id, a name or a path…", "Buscar un id, un nombre o una ruta…"); }, text: function (x) { return x.id + " " + (x.name || "") + " " + x.origin; } },
    fields: [
      { id: "brain", label: function () { return L("Brain", "Cerebro"); }, own: function () { return L("the chosen brain", "el cerebro elegido"); }, only: several, of: function (x) { return x.brain; }, word: function (v) { return L("brain ", "cerebro ") + v; } },
      { id: "status", label: function () { return L("Change", "Cambio"); }, own: function () { return L("the chosen change", "el cambio elegido"); }, of: function (x) { return x.status; }, labelOf: statusEt, word: function (v) { return statusEt(v).toLowerCase(); } },
      { id: "repo", label: function () { return "Repo"; }, own: function () { return L("the chosen repo", "el repo elegido"); }, of: function (x) { return x.repo || ""; }, word: function (v) { return "repo " + v; } }
    ],
    panels: [
      { title: function () { return L("By brain", "Por cerebro"); }, field: "brain" },
      { title: function () { return L("By change", "Por cambio"); }, field: "status" }
    ],
    onChange: function (all) { if (all) paint(); else paintList(); }
  });

  // ---------- The server ----------
  function call(path, bodyContent) {
    if (PD && PD.call) return PD.call(path, bodyContent);
    return fetch(path, bodyContent ? { method: "POST", headers: { "content-type": "application/json", "x-flowbrain-token": ED.token }, body: JSON.stringify(bodyContent) } : { headers: { "x-flowbrain-token": ED.token } })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || L("the server responded ", "el servidor respondió ") + r.status); return j; }); });
  }
  function load() {
    if (!ED || LOADING) return;
    LOADING = true;
    call("/api/drafts").then(function (j) {
      LOADING = false; ERROR = "";
      LIST = j.drafts || [];
      // What is no longer there (accepted, discarded or resolved by the agent) is forgotten.
      Object.keys(DIFFS).forEach(function (k) { if (!byKey(k)) { delete DIFFS[k]; delete OPEN[k]; } });
      prune(); if (PD) PD.paint();
      if (visible()) paint();
    }, function (e) { LOADING = false; ERROR = e.message; if (PD) PD.paint(); if (visible()) paint(); });
  }
  var visible = function () { return !root.classList || !root.classList.contains("hidden"); };
  // The drafts left by an agent run that already finished: those written after it started (the "From the agent" mark).
  function ofRuns() {
    if (!PD || !PD.runs || !LIST) return [];
    var sinceValue = null;
    PD.runs().forEach(function (LT) { if (!PD.runLive(LT) && (sinceValue === null || LT.created < sinceValue)) sinceValue = LT.created; });
    if (sinceValue === null) return [];
    return (LIST || []).filter(function (x) { return x.status !== "equal" && x.modified >= sinceValue; });
  }

  // ---------- The diff ----------
  // The lines of a diff; long equal stretches are shortened to two lines of context on each side of the change.
  function linesDiff(ls) {
    var line = function (l) { return '<span class="dr-l ' + (l[0] === "+" ? "dr-more" : l[0] === "-" ? "dr-minus" : "dr-equal") + '">' + (l[0] === "=" ? " " : l[0]) + " " + esc(l[1]) + "</span>"; };
    var out = [], i = 0;
    while (i < ls.length) {
      if (ls[i][0] !== "=") { out.push(line(ls[i])); i++; continue; }
      var j = i; while (j < ls.length && ls[j][0] === "=") j++;
      var before = i === 0 ? 0 : 2, after = j === ls.length ? 0 : 2, cut = (j - i) - before - after;
      if (cut > 1) {
        ls.slice(i, i + before).forEach(function (l) { out.push(line(l)); });
        out.push('<span class="dr-l dr-cut">… ' + L(plural(cut, "same line", "same lines"), plural(cut, "línea igual", "líneas iguales")) + "</span>");
        ls.slice(j - after, j).forEach(function (l) { out.push(line(l)); });
      } else ls.slice(i, j).forEach(function (l) { out.push(line(l)); });
      i = j;
    }
    return '<pre class="dr-diff">' + out.join("") + "</pre>";
  }
  // ---------- The draft as it will be read ----------
  // VIEW: the ones seen as text or line by line, instead of as they will be read.
  var VIEW = {};
  // A link to another page of the brain goes with its name.
  var asRead = function (text, brain) {
    return window.viewerMarkdown(String(text).replace(/\[\[([^\]|]+)\]\]/g, function (all, id) { if (!byId[id]) id = brain + "/" + id; var n = byId[id]; return n ? "[" + n.n.replace(/[\[\]]/g, "") + "](#/n/" + encodeURIComponent(id) + ")" : "\x60" + id.slice(brain.length + 1) + "\x60"; }));
  };
  var FIELDS = { name: ["Name", "Nombre"], summary: ["Summary", "Resumen"], aliases: ["Also called", "También se llama"], code: ["Code", "Código"], cases: ["Use cases", "Casos de uso"], specs: ["Specifications", "Especificaciones"], id: ["Id", "Id"], type: ["Type", "Tipo"], text: ["Text", "Texto"] };
  var fieldName = function (k) { return Object.prototype.hasOwnProperty.call(FIELDS, k) ? L(FIELDS[k][0], FIELDS[k][1]) : k; };
  var plain = function (v) { return v === null || typeof v !== "object"; };
  function valueHtml(v, name) {
    if (v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length)) return '<span class="dr-none">' + L("empty", "vacío") + "</span>";
    if (plain(v)) return /^(id|type|code)$/.test(name) ? "<code>" + esc(v) + "</code>" : esc(v);
    if (Array.isArray(v) && name === "aliases" && v.every(plain)) return esc(v.join(", "));
    if (Array.isArray(v)) return "<ul>" + v.map(function (y) { return "<li>" + valueHtml(y, name) + "</li>"; }).join("") + "</ul>";
    // Of each thing, first what a person calls it.
    var ks = Object.keys(v), title = ["name", "title", "text", "id"].filter(function (k) { return typeof v[k] === "string"; })[0];
    return (title ? "<strong>" + esc(v[title]) + "</strong>" : "") + '<dl class="dr-fields">' + ks.filter(function (k) { return k !== title; }).map(function (k) { return "<dt>" + esc(fieldName(k)) + "</dt><dd>" + valueHtml(v[k], k) + "</dd>"; }).join("") + "</dl>";
  }
  function readHtml(x, d) {
    var ch = {}; if (x.status === "different") d.changes.forEach(function (c) { ch[c.where + "|" + c.name] = c.change; });
    var mark = function (where, name) { var c = ch[where + "|" + name]; return c === "new" ? ' <span class="chip sp-ok">' + L("added", "se agrega") + "</span>" : c === "changed" ? ' <span class="chip sp-notice">' + L("changes", "cambia") + "</span>" : ""; };
    var gone = d.changes.filter(function (c) { return x.status === "different" && c.change === "removed"; }).map(function (c) { return c.where === "field" ? fieldName(c.name) : c.name || L("the text before the first section", "el texto antes de la primera sección"); });
    var fields = d.page.fields.filter(function (f) { return !/^(id|type)$/.test(f.name) || ch["field|" + f.name]; });
    return '<div class="dr-page md">' + (fields.length ? '<dl class="dr-fields">' + fields.map(function (f) {
      // A long list (its files) is folded, so the text is in view.
      var v = valueHtml(f.value, f.name), n = Array.isArray(f.value) ? f.value.length : 0;
      return "<dt>" + esc(fieldName(f.name)) + mark("field", f.name) + "</dt><dd>" + (n > 6 ? "<details><summary>" + num(n) + "</summary>" + v + "</details>" : v) + "</dd>";
    }).join("") + "</dl>" : "") + d.page.sections.map(function (s) {
      var text = s.name ? s.text : s.text.replace(/^#\s[^\n]*\n?/, "").trim();
      if (!s.name && !text) return "";
      return '<section class="' + (ch["section|" + s.name] ? "dr-new" : "") + '">' + (s.name ? "<h3>" + esc(s.name === "What it is" ? L("What it is", "Qué es") : s.name) + mark("section", s.name) + "</h3>" : "") + (text ? asRead(text, x.brain) : '<p class="dr-none">' + L("empty", "vacío") + "</p>") + "</section>";
    }).join("") + (gone.length ? '<p class="dr-gone">' + L("Removed: ", "Se quita: ") + gone.map(esc).join(", ") + ".</p>" : "") + "</div>";
  }
  function htmlDiff(x, d) {
    if (!d || d.error || !d.page || !window.viewerMarkdown) return htmlLines(x, d);
    var k = key(x), text = !!VIEW[k], tab = function (on, v, label) { return '<button type="button" class="sb' + (on ? " on" : "") + '" aria-pressed="' + on + '" data-action="draft-view" data-v="' + v + '" data-k="' + esc(k) + '">' + label + "</button>"; };
    if (x.class === "note") return noteSays(x) + readHtml(x, d);
    if (x.status === "equal") return htmlLines(x, d);
    var says = x.status === "new" ? L("New page: there is no ", "Página nueva: todavía no hay ") + "<code>" + esc(x.target) + "</code>" + L(" yet. Accepting it creates it.", ". Aceptarla la crea.")
      : L("Replaces ", "Reemplaza ") + "<code>" + esc(x.target) + "</code> · " + L(plural(d.changes.length, "change", "changes"), plural(d.changes.length, "cambio", "cambios"));
    return '<div class="seg dr-tabs" role="group">' + tab(!text, "read", L("How it will read", "Cómo queda")) + tab(text, "text", x.status === "new" ? L("The file", "El archivo") : L("Line by line", "Línea por línea")) + "</div>" + (text ? htmlLines(x, d) : '<p class="fd-note">' + says + "</p>" + readHtml(x, d));
  }
  function noteSays(x) {
    var node = byId[x.brain + "/" + x.id] ? x.brain + "/" + x.id : byId[x.id] ? x.id : "";
    return '<p class="fd-note">' + L("Someone saw that the code contradicts the brain about ", "Alguien vio que el código contradice al cerebro sobre ") + (node ? '<a href="#/n/' + esc(encodeURIComponent(node)) + '"><code>' + esc(x.id) + "</code></a>" : "<code>" + esc(x.id) + "</code>") +
      L(". A note is not promoted: ask the agent to resolve it (it writes the fix as a draft) or discard it once reviewed.", ". Una nota no se promueve: pedile al agente que la resuelva (escribe el arreglo como borrador) o descartala cuando la revises.") + "</p>";
  }
  function htmlLines(x, d) {
    if (!d) return '<p class="fd-note">' + L("Loading the changes…", "Cargando los cambios…") + "</p>";
    if (d.error) return '<p class="fd-msg error">' + esc(d.error) + "</p>";
    if (x.class === "note") return noteSays(x) + linesDiff(d.changes[0] ? d.changes[0].lines : []);
    if (x.status === "new") return '<p class="fd-note">' + L("New page: there is no ", "Página nueva: todavía no hay ") + "<code>" + esc(x.target) + "</code>" + L(" yet. Accepting it creates it.", ". Aceptarla la crea.") + "</p>" + '<pre class="dr-diff">' + esc(d.draft) + "</pre>";
    if (!d.changes.length) return '<p class="fd-note">' + L("Same as ", "Igual a ") + "<code>" + esc(x.target) + "</code>" + L(": accepting it only takes it out of the drafts; discarding it, too.", ": aceptarlo solo lo saca de los borradores; descartarlo, también.") + "</p>";
    return '<p class="fd-note">' + L("Replaces ", "Reemplaza ") + "<code>" + esc(x.target) + "</code> · " + L(plural(d.changes.length, "change", "changes"), plural(d.changes.length, "cambio", "cambios")) + "</p>" +
      d.changes.map(function (c) {
        var where = c.where === "field" ? L("Field ", "Campo ") + "<code>" + esc(c.name) + "</code>" : c.name ? L("Section «", "Sección «") + esc(c.name) + "»" : L("Text before the first section", "Texto antes de la primera sección");
        var que = { new: L("added", "se agrega"), removed: L("removed", "se quita"), changed: L("changes", "cambia") }[c.change] || c.change;
        return '<section class="dr-change"><h4>' + where + ' <span class="chip ' + (c.change === "removed" ? "sp-missing" : c.change === "new" ? "sp-ok" : "sp-notice") + '">' + que + "</span></h4>" + linesDiff(c.lines) + "</section>";
      }).join("");
  }
  function openItem(k) {
    if (OPEN[k]) { delete OPEN[k]; refresh(); return; }
    OPEN[k] = true;
    var x = byKey(k);
    if (!x) return;
    refresh();
    if (DIFFS[k]) return;
    call("/api/drafts/diff?brain=" + encodeURIComponent(x.brain) + "&origin=" + encodeURIComponent(x.origin)).then(function (d) { DIFFS[k] = d; refresh(); }, function (e) { DIFFS[k] = { error: e.message }; refresh(); });
  }
  // The same thing is seen in two places (this screen and the "To review" stage of the panel): both are brought up to date.
  function refresh(all) {
    if (visible()) { if (all) paint(); else paintList(); }
    if (PD) PD.paint();
  }

  // ---------- Accept and discard ----------
  function accept(xs) {
    xs = xs.filter(function (x) { return x.class !== "note"; });
    if (!xs.length || BUSY || !ED) return;
    BUSY = true; MSG = { text: L("Accepting " + plural(xs.length, "draft", "drafts") + " and compiling…", "Aceptando " + plural(xs.length, "borrador", "borradores") + " y compilando…") }; refresh(true);
    call("/api/drafts/accept", { drafts: xs.map(function (x) { return { brain: x.brain, origin: x.origin }; }) }).then(function (j) {
      BUSY = false;
      var moved = 0, errors = [], skipped = [];
      (j.brains || []).forEach(function (c) {
        moved += c.moved.length;
        c.errors.forEach(function (e) { errors.push(c.brain + ": " + e); });
        c.skipped.forEach(function (s) { skipped.push(c.brain + ": " + s.origin + " — " + s.reason); });
      });
      if (!errors.length && !skipped.length) {
        // What is new is seen by reloading the page (the server builds it with what it just compiled).
        try { sessionStorage.setItem(NOTICE, JSON.stringify({ n: moved })); } catch (e) { /* sin almacenamiento */ }
        if (window.location && window.location.reload) window.location.reload();
        return;
      }
      MSG = { error: true, text: (moved ? L("Accepted " + num(moved) + ", but not everything: ", "Se aceptaron " + num(moved) + ", pero no todos: ") : L("Nothing was accepted: ", "No se aceptó nada: ")) +
        (errors.length ? L("the brain stopped compiling, so it was undone. Fix the draft (or ask for a fix) and try again.", "el cerebro dejó de compilar, así que se deshizo. Corregí el borrador (o pedí la corrección) y probá de nuevo.") : L("some were skipped.", "algunos se saltearon.")), lines: errors.concat(skipped) };
      load(); refresh(true);
    }, function (e) { BUSY = false; MSG = { error: true, text: e.message }; refresh(true); });
  }
  // xs: the filtered list (on the screen) or all of it (in the panel).
  function acceptAll(xs) {
    xs = xs.filter(function (x) { return x.class !== "note"; });
    if (!xs.length) return;
    var overwrites = xs.filter(function (x) { return x.status === "different"; }).length;
    var question = L("Accept " + plural(xs.length, "draft", "drafts") + "?" + (overwrites ? " " + plural(overwrites, "page is", "pages are") + " replaced by the draft." : "") + " If a brain stops compiling, its part is undone.",
      "¿Aceptar " + plural(xs.length, "borrador", "borradores") + "?" + (overwrites ? " " + (overwrites === 1 ? "Una página se reemplaza" : num(overwrites) + " páginas se reemplazan") + " por el borrador." : "") + " Si un cerebro deja de compilar, lo suyo se deshace.");
    if (!window.confirm || !window.confirm(question)) return;
    accept(xs);
  }
  function discard(x) {
    if (!x || BUSY || !ED) return;
    var question = L("Discard " + x.origin + "? It is deleted from _drafts/ and this can't be undone.", "¿Descartar " + x.origin + "? Se borra de _drafts/ y no se puede deshacer.");
    if (!window.confirm || !window.confirm(question)) return;
    BUSY = true;
    call("/api/drafts/discard", { brain: x.brain, origin: x.origin }).then(function () {
      BUSY = false; MSG = { text: L("Discarded: ", "Descartado: ") + x.origin }; load();
    }, function (e) { BUSY = false; MSG = { error: true, text: e.message }; refresh(true); });
  }

  // ---------- Request correction: the "draft" type of the single request ----------
  // The line the agent reads, in English (dec. 214).
  function line(x, note) {
    var que = x.class === "note" ? "note " + x.origin + " about node " + x.id : "draft " + x.origin + (x.target ? " (" + (x.status === "new" ? "new page " : "replaces ") + x.target + ")" : "");
    return "- brain " + x.brain + " · " + que + (note ? " · the person asks: " + note.replace(/\s+/g, " ").trim() : "");
  }
  function itemOf(k) {
    var x = byKey(k), ya = PD ? PD.items("draft").filter(function (it) { return it.k === k; })[0] : null;
    if (!x) return ya ? [ya] : [];
    var note = String(NOTES[k] !== undefined ? NOTES[k] : ya ? ya.data.note : "").trim();
    // Without a note, the agent compares it with the code and completes it.
    return [{ type: "draft", k: k, brain: x.brain, repo: x.repo, data: { brain: x.brain, origin: x.origin, id: x.id, class: x.class, name: x.name || "", note: note, line: line(x, note) } }];
  }
  var keyItem = function (o) { return o.brain + "|" + (o.origin || o.draft); };
  function mdDrafts(its) {
    return ["Revise " + (its.length === 1 ? "this FlowBrain draft" : "these " + its.length + " FlowBrain drafts") + " as the person asked (run flowbrain specs --guide for the page format). Each line has the brain, the path inside .flowbrain/<brain>/ and the person's note.", "",
      its.map(function (it) { return it.data.line; }).join("\n"), "",
      "Edit each draft in place (same id, same tipo). For a note in _drafts/notes/, write the fix as a draft and delete the note file. Do NOT modify the project's repositories, and do NOT edit product/ or technology/ or promote anything: write ONLY in .flowbrain/<brain>/_drafts/. A person reviews and accepts the drafts.", ""].join("\n");
  }
  function prune() {
    if (!PD || !LIST) return;
    PD.prune("draft", function (it) { return byKey(it.k) ? it : null; });
  }
  if (PD) {
    PD.register("draft", {
      get name() { return L("Drafts", "Borradores"); },
      unit: ["draft", "drafts", "borrador", "borradores"],
      root: root,
      keys: function (k) { return [k]; },
      items: itemOf,
      order: function (a, b) { return a.k < b.k ? -1 : a.k > b.k ? 1 : 0; },
      // The same note that is written while reviewing it.
      context: { of: function (it) { return it.data.note; }, put: function (it, text) {
        var d = it.data, x = byKey(it.k);
        d.note = text.trim(); NOTES[it.k] = text;
        d.line = x ? line(x, d.note) : d.line.split(" · the person asks: ")[0] + (d.note ? " · the person asks: " + d.note.replace(/\s+/g, " ") : "");
      }, title: function () { return L("What to fix (optional)", "Qué corregir (opcional)"); } },
      summary: function () { return [L("Only in _drafts/: you accept what comes back", "Solo en _drafts/: lo que vuelva lo aceptás vos")]; },
      cost: function (mo) { var c = mo.costByPageUsd; return c && typeof c.draft === "number" ? c.draft : null; },
      run: function (its) { return { type: "draft", items: its.map(function (it) { var x = it.data; return { brain: x.brain, feature: x.id, draft: x.origin, line: x.line }; }) }; },
      md: { file: "drafts.md", text: mdDrafts },
      key: function (it) { return keyItem(it.data); },
      batch: { list: "items", key: keyItem },
      tracking: {
        asking: function (n) { return L("Revising " + plural(n, "draft", "drafts"), "Revisando " + plural(n, "borrador", "borradores")); }
      },
      card: function (it) {
        var x = it.data;
        return '<p class="sp-text">' + esc(x.name || x.id) + " <small><code>" + esc(x.origin) + "</code></small></p>" + (x.note ? '<p class="sp-text"><small>' + esc(x.note) + "</small></p>" : "") +
          '<div class="chips"><span class="chip">' + esc(classEt(x.class)) + '</span><span class="chip sp-brain" title="' + L("Brain", "Cerebro") + '">' + esc(x.brain) + "</span></div>";
      },
      // The "To review" stage of the "Agent" button: the same rows as this screen, without the filter.
      review: htmlReview,
      action: function (action, k, b) { return serve(action, k, b, elem("request-panel")); }
    });
    // A run that finishes can leave new drafts (or resolve some): the list is requested again.
    var liveItem = 0;
    PD.listen(function (ev) {
      if (ev !== "jobs") return;
      var now = (PD.runs ? PD.runs() : []).filter(PD.runLive).length;
      if (now < liveItem) load();
      liveItem = now;
    });
  }

  // ---------- The screen ----------
  var title = function () { var n = howMany(); return '<div class="sp-title"><h1>' + L("Drafts", "Borradores") + (n ? ' <span class="chip" title="' + esc(L(plural(n, "draft", "drafts") + " to review", plural(n, "borrador", "borradores") + " para revisar")) + '">' + num(n) + "</span>" : "") + "</h1></div>"; };
  var cmd = function (t) { return "<code>" + esc(t) + "</code>"; };
  function byTerminal() {
    var b = BRAINS.length === 1 ? BRAINS[0] : "<" + L("brain", "cerebro") + ">";
    return '<ul class="list dr-terminal">' +
      "<li>" + cmd("flowbrain promote --brain " + b) + " <small>" + L("lists the drafts and whether each one is new or changes a page", "lista los borradores y si cada uno es nuevo o cambia una página") + "</small></li>" +
      "<li>" + cmd("flowbrain promote <id...> --write --brain " + b) + " <small>" + L("accepts them (add --overwrite to replace a page that exists; if the brain stops compiling, it is undone)", "los acepta (con --overwrite reemplaza una página que existe; si el cerebro deja de compilar, se deshace)") + "</small></li>" +
      "<li>" + cmd("flowbrain status --brain " + b) + " <small>" + L("counts the drafts not promoted and the notes", "cuenta los borradores sin promover y las notas") + "</small></li>" +
      "<li><small>" + L("Discarding is deleting the file in ", "Descartar es borrar el archivo en ") + "</small>" + cmd(".flowbrain/" + b + "/_drafts/") + "</li></ul>";
  }
  var AS = function () {
    return '<p class="subtitle">' + L("What the agent (or flowbrain draft) left for review in each brain's _drafts/. See what each one changes against the current page, then accept it, discard it or send it back to the agent with a note.",
      "Lo que el agente (o flowbrain draft) dejó para revisar en _drafts/ de cada cerebro. Mirá qué cambia cada uno frente a la página actual y aceptalo, descartalo o devolvéselo al agente con una nota.") + "</p>";
  };
  function notice() {
    var out = "";
    if (MSG) out += '<div class="fd-msg' + (MSG.error ? " error" : "") + '"><span>' + esc(MSG.text) + "</span>" + (MSG.lines && MSG.lines.length ? '<ul class="dr-errors">' + MSG.lines.slice(0, 20).map(function (l) { return "<li><code>" + esc(l) + "</code></li>"; }).join("") + "</ul>" : "") + "</div>";
    return out;
  }
  // pre: what tells the screen's ids («dr») apart from the panel's («bp»).
  function row(x, i, recent, pre) {
    var k = key(x), open = !!OPEN[k], fresh = recent.indexOf(x) >= 0, ya = PD ? PD.this("draft", k) : false;
    var note = NOTES[k] !== undefined ? NOTES[k] : ya ? (PD.items("draft").filter(function (it) { return it.k === k; })[0] || { data: {} }).data.note || "" : "";
    var buttons = '<button type="button" class="button" data-action="view" data-k="' + esc(k) + '" aria-expanded="' + open + '">' + (open ? L("Hide changes", "Ocultar cambios") : x.class === "note" ? L("Read the note", "Leer la nota") : L("See changes", "Ver cambios")) + "</button>" +
      (x.class !== "note" ? '<button type="button" class="button pri" data-action="accept" data-k="' + esc(k) + '"' + (BUSY ? " disabled" : "") + ">" + L("Accept", "Aceptar") + "</button>" : "") +
      '<button type="button" class="button" data-action="discard" data-k="' + esc(k) + '"' + (BUSY ? " disabled" : "") + ">" + L("Discard", "Descartar") + "</button>";
    var request = "";
    if (open && PD) {
      var et = x.class === "note" ? L("Request it", "Pedirlo") : L("Request a fix", "Pedir corrección");
      request = '<div class="dr-request"><label class="fd-field" for="' + pre + "-note-" + i + '"><span class="lbl">' + (x.class === "note" ? L("Anything to add (optional)", "Algo para sumar (opcional)") : L("What to fix (optional)", "Qué corregir (opcional)")) + "</span>" +
        '<textarea id="' + pre + "-note-" + i + '" data-k="' + esc(k) + '" rows="2" placeholder="' + esc(x.class === "note" ? L("The note already says what's wrong", "La nota ya dice qué está mal") : L("E.g. the name should be the one the menu shows; the second section repeats the first", "P. ej.: el nombre tiene que ser el que muestra el menú; la segunda sección repite la primera")) + '"' + (ya ? " disabled" : "") + ">" + esc(note) + "</textarea></label>" +
        PD.button({ type: "draft", k: k, et: et }) + (x.class !== "note" && !ya ? " <small>" + L("If you leave it empty, the agent compares it with the code and completes it.", "Si lo dejás vacío, el agente lo compara con el código y lo completa.") + "</small>" : "") + "</div>";
    }
    return '<li class="dr-item" data-k="' + esc(k) + '"><div class="sp-row"><span><strong>' + esc(x.name || x.id) + "</strong> <small><code>" + esc(x.origin) + "</code></small>" +
      (x.modified && PD && PD.day ? '<small class="dr-when" title="' + esc(L("The last time this draft was written", "La última vez que se escribió este borrador")) + '">' + L("Written: ", "Escrito: ") + esc(PD.day(x.modified)) + " " + PD.hour(x.modified) + "</small>" : "") + writtenBy(x) + "</span>" +
      '<div class="chips"><span class="chip">' + esc(classEt(x.class)) + '</span><span class="chip ' + (x.status === "different" ? "sp-notice" : x.status === "new" ? "sp-ok" : "") + '">' + esc(statusEt(x.status)) + "</span>" +
      (several() ? '<span class="chip sp-brain" title="' + L("Brain", "Cerebro") + '">' + esc(x.brain) + "</span>" : "") + (x.repo ? '<span class="chip">' + esc(x.repo) + "</span>" : "") +
      (fresh ? '<span class="chip sp-ok" title="' + L("Written by an agent batch that just finished", "Lo escribió un lote del agente que acaba de terminar") + '">' + L("From the agent", "Del agente") + "</span>" : "") + (ya ? '<span class="chip sp-ok">' + L("In the request", "En el pedido") + "</span>" : "") + "</div></div>" +
      '<div class="fd-action">' + buttons + "</div>" + (open ? '<div class="dr-detail">' + htmlDiff(x, DIFFS[k]) + request + "</div>" : "") + "</li>";
  }
  // Who wrote it: a request, with its conversation at hand, or indexing.
  function writtenBy(x) {
    if (!PD || !PD.history || x.by === undefined) return "";
    var b = x.by, see = b && b.id ? ' <button type="button" class="rq-go dr-by" data-action="history" data-k="' + esc(b.id) + '">' + (b.kind === "request" ? L("See what was asked and answered", "Ver qué se pidió y qué respondió") : L("See that request", "Ver ese pedido")) + "</button>" : "";
    var when = b && b.created ? PD.day(b.created) + " " + PD.hour(b.created) : "";
    return '<small class="dr-when">' + (!b ? L("Written by: not known (before the history, by hand or from a terminal)", "Lo escribió: no se sabe (es de antes del historial, a mano o desde una terminal)")
      : b.kind === "request" ? L("Written by: your request of ", "Lo escribió: tu pedido de ") + esc(when) + "."
      : L("Written by: FlowBrain, when indexing", "Lo escribió: FlowBrain, al indexar") + (when ? L(", during your request of ", ", durante tu pedido de ") + esc(when) : "") + ".") + see + "</small>";
  }
  // The ones equal to their page, apart and folded.
  function equals(xs, recent, pre, open) {
    return xs.length ? '<details class="dr-same"' + (open ? " open" : "") + "><summary>" + L("Same as their page: nothing to decide", "Iguales a su página: nada que decidir") + ' <span class="chip">' + num(xs.length) + '</span></summary><p class="fd-note">' + L("Indexing writes them again each time. Accepting or discarding them only takes them out of here.", "La indexación los vuelve a escribir cada vez. Aceptarlos o descartarlos solo los saca de acá.") + '</p><ul class="list dr-list' + (pre === "bp" ? " bp-list" : "") + '">' + xs.map(function (x) { return row(x, LIST.indexOf(x), recent, pre); }).join("") + "</ul></details>" : "";
  }
  var isSame = function (x) { return x.status === "equal"; }, notSame = function (x) { return x.status !== "equal"; };
  // The newest first, under the day they were written.
  function byDay(xs, max, recent, pre) {
    var day = null, counts = {}, of = function (x) { return PD && PD.day && x.modified ? PD.day(x.modified) : ""; };
    xs.forEach(function (x) { counts[of(x)] = (counts[of(x)] || 0) + 1; });
    return xs.slice().sort(function (a, b) { return b.modified - a.modified; }).slice(0, max).map(function (x) {
      var d = of(x), head = d && d !== day ? '<li class="dr-day"><h3>' + esc(d) + ' <span class="chip">' + num(counts[d]) + "</span></h3></li>" : "";
      day = d;
      return head + row(x, LIST.indexOf(x), recent, pre);
    }).join("");
  }
  function list() {
    var xs = fl.filter(), recent = ofRuns(), news = xs.filter(notSame), same = xs.filter(isSame), acceptable = news.filter(function (x) { return x.class !== "note"; }).length;
    var buttons = acceptable ? '<button type="button" class="button pri" data-action="accept-all"' + (BUSY ? " disabled" : "") + ">" + L("Accept all", "Aceptar todo") + " (" + num(acceptable) + ")</button>" : "";
    if (!xs.length) return fl.empty(LIST);
    return fl.result(xs, "", buttons) + '<ul class="list dr-list">' + byDay(news, news.length, recent, "bo") + "</ul>" + equals(same, recent, "bo", !news.length);
  }
  function paintList() { var e = elem("dr-list"); if (e) e.innerHTML = list(); else paint(); }
  // What was accepted before reloading: the notice survives the reload once (on the screen or in the panel).
  function readNotice() {
    try { var a = JSON.parse(sessionStorage.getItem(NOTICE) || "null"); if (a) { sessionStorage.removeItem(NOTICE); MSG = { text: L("Accepted " + plural(a.n, "draft", "drafts") + ": the brain compiled and the viewer already shows it.", "Se " + (a.n === 1 ? "aceptó 1 borrador" : "aceptaron " + num(a.n) + " borradores") + ": el cerebro compiló y el visor ya lo muestra.") }; } } catch (e) { /* sin almacenamiento */ }
  }
  // The "To review" stage: { n, loading, html } (see the component). Without a server there is no list: it says how to open the viewer.
  function htmlReview() {
    if (!ED) return { n: 0, loading: false, html: '<p class="notice">' + L("Reviewing the drafts needs the served viewer: this page was opened as a file. Open it from the flowbrain menu («Open the viewer») or with ", "Revisar los borradores necesita el visor servido: esta página se abrió como archivo. Abrilo desde el menú de flowbrain («Abrir el visor») o con ") + "<code>flowbrain viewer --serve</code>.</p>" };
    var loading = LOADING || (LIST === null && !ERROR);
    if (LIST === null) return { n: 0, loading: loading, html: ERROR ? '<p class="fd-msg error">' + L("The drafts could not be read: ", "No se pudieron leer los borradores: ") + esc(ERROR) + ' <button type="button" class="button small" data-action="reload">' + L("Try again", "Reintentar") + "</button></p>" : '<p class="fd-note">' + L("Reading the drafts…", "Leyendo los borradores…") + "</p>" };
    readNotice();
    var xs = review(), n = xs.length, recent = ofRuns(), same = (LIST || []).filter(function (x) { return isSame(x) && !(PD && PD.this("draft", key(x))); }), acceptable = xs.filter(function (x) { return x.class !== "note"; }).length;
    // Going to the full review closes the panel: the screen shows the same, with filters.
    var full = '<a class="button small" href="#/drafts" data-action="close-panel">' + L("Open the full review", "Abrir la revisión completa") + "</a>";
    if (!n) return { n: 0, loading: loading, html: (MSG ? notice() : "") + equals(same, recent, "bp", false) };
    return { n: n, loading: loading, html: notice() +
      '<div class="fd-action bp-action"><span>' + L(plural(n, "draft", "drafts") + " to review", plural(n, "borrador", "borradores") + " para revisar") + "</span>" +
      (acceptable ? '<button type="button" class="button pri small" data-action="accept-all"' + (BUSY ? " disabled" : "") + ">" + L("Accept all", "Aceptar todo") + " (" + num(acceptable) + ")</button>" : "") + full + "</div>" +
      '<ul class="list dr-list bp-list">' + byDay(xs, IN_PANEL, recent, "bp") + "</ul>" +
      (n > IN_PANEL ? '<p class="fd-note">' + L("And " + num(n - IN_PANEL) + " more: ", "Y " + num(n - IN_PANEL) + " más: ") + '<a href="#/drafts">' + L("open the full review, with filters", "abrí la revisión completa, con filtros") + "</a>.</p>" : "") + equals(same, recent, "bp", false) };
  }
  function paint() {
    readNotice();
    if (!ED) {
      root.innerHTML = title() + AS() + '<p class="notice">' + L("This page is read-only (it was opened as a file), so it can't read the drafts or accept them. Open the served viewer to review them here: ", "Esta página es de solo lectura (se abrió como archivo), así que no puede leer los borradores ni aceptarlos. Abrí el visor servido para revisarlos acá: ") + cmd("flowbrain viewer --serve") + L(". Or from the terminal:", ". O desde la terminal:") + "</p>" + byTerminal();
      return;
    }
    if (LIST === null) {
      root.innerHTML = title() + AS() + (ERROR ? '<p class="fd-msg error">' + L("The drafts could not be read: ", "No se pudieron leer los borradores: ") + esc(ERROR) + ' <button type="button" class="button" data-action="reload">' + L("Try again", "Reintentar") + "</button></p>" : '<p class="fd-note">' + L("Reading the drafts…", "Leyendo los borradores…") + "</p>");
      return;
    }
    if (!LIST.length) {
      root.innerHTML = title() + AS() + notice() + '<p class="notice">' + L("No drafts to review: every brain's _drafts/ is empty. Drafts appear when you ask the agent for features (Features), when flowbrain draft proposes pages, or when the agent leaves a note about something that contradicts the brain.",
        "No hay borradores para revisar: _drafts/ de cada cerebro está vacío. Aparecen cuando le pedís funcionalidades al agente (Funcionalidades), cuando flowbrain draft propone páginas o cuando el agente deja una nota sobre algo que contradice al cerebro.") + ' <a href="#/features">' + L("Go to Features", "Ir a Funcionalidades") + "</a></p>";
      return;
    }
    root.innerHTML = title() + AS() + notice() + fl.html() + '<div id="dr-list">' + list() + "</div>";
  }

  // The buttons of a row, on the screen or in the panel (where: the element that contains them). true if it handled it.
  function serve(action, k, b, where) {
    if (action === "view") { openItem(k); return true; }
    if (action === "draft-view") { VIEW[k] = b.getAttribute("data-v") === "text"; refresh(); return true; }
    if (action === "accept") { var x = byKey(k); if (x) accept([x]); return true; }
    if (action === "accept-all") { acceptAll(where === root ? fl.filter().filter(notSame) : review()); return true; }
    if (action === "discard") { discard(byKey(k)); return true; }
    if (action === "reload") { load(); return true; }
    if (action === "history") { if (PD && PD.history) PD.history(k); return true; }
    // Add to or remove from the request: with the note written (the component changes the button and the panel).
    if (action === "request") {
      if (!PD || (b && b.getAttribute && b.getAttribute("data-type") && b.getAttribute("data-type") !== "draft")) return false;
      var t = where && where.querySelector ? where.querySelector('textarea[data-k="' + (window.CSS && window.CSS.escape ? window.CSS.escape(k) : k) + '"]') : null;
      if (t && !t.disabled) NOTES[k] = t.value;
      var before = PD.this("draft", k);
      PD.add("draft", k);
      if (!before && !PD.this("draft", k)) { if (t && t.focus) t.focus(); return true; }
      refresh(true);
      return true;
    }
    return false;
  }
  root.addEventListener("click", function (ev) {
    if (fl.handle(ev, "click")) return;
    var b = ev.target.closest ? ev.target.closest("button") : null;
    if (!b || b.disabled) return;
    serve(b.getAttribute("data-action"), b.getAttribute("data-k"), b, root);
  });
  root.addEventListener("change", function (ev) { fl.handle(ev, "change"); });
  root.addEventListener("input", function (ev) {
    var t = ev.target;
    if (t && t.tagName === "TEXTAREA" && t.getAttribute("data-k")) { NOTES[t.getAttribute("data-k")] = t.value; return; }
    fl.handle(ev, "input");
  });
  // What enters or leaves the request changes the title's number: it is repainted whole.
  if (PD) PD.listen(function (ev) { if (ev === "list" && visible()) paint(); });
  // The "Request correction" note written in the panel.
  var panel = elem("request-panel");
  if (panel && panel.addEventListener) panel.addEventListener("input", function (ev) {
    var t = ev.target;
    if (t && t.tagName === "TEXTAREA" && t.getAttribute && t.getAttribute("data-k")) NOTES[t.getAttribute("data-k")] = t.value;
  });
  // The "Agent" button's number is requested on load, on any screen.
  load();
  window.draftsBrain = { show: function () { paint(); load(); }, load: load, howMany: howMany,
    // Whether a zero is known: without a server there is no list, and until it answers nothing is known.
    state: function () { return !ED ? "none" : LIST ? "read" : ERROR ? "failed" : "waiting"; } };
})();
`;
