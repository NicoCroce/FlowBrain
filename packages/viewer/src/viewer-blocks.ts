/**
 * The code of a rule or of a test, in its place: its name opens a box with only its lines, "See around it" brings the whole
 * file, and its lines can be selected to ask the agent for a change (request of type "code"). The Tests of a change,
 * Specifications and the Tests tab of a feature show it with this same code (`window.codeBlocks`).
 *
 * `create(H)` makes the blocks of a screen. H: `ui()`, the state it keeps (`{ blk, ctx, pk, pkMsg }`); `id(o)`, what the
 * code of a block is of; `load(o)`, a promise of `{ path, lines, changed, block, line?, moved?, reason? }`; `live()`, a function
 * that says whether what was asked for is still in view; `editable(o, code)`, the branch the agent would write in; `about(d)`,
 * what the head of the box says of the file; `noBranch()`, why it cannot be asked; `recheck(o, end)`, asks again for that
 * branch; `change()`, the change it is of, and `coverage(path)`, its covered lines, if any.
 * A block (o): `{ k, path, line, from, to, mark, ref, brain, rule, name, label, wide }`. `wide`: it opens on the whole file, at the
 * block and with all its lines marked, instead of showing only them.
 *
 * Plain JavaScript inside `String.raw`: no backticks or `${`.
 */
export const BLOCKS_JS = String.raw`
(function () {
  "use strict";
  var V = window.viewerBrain || {}, esc = V.esc, PD = window.requestBrain || null, NBID = 0;
  var L = function (en, es) { return window.brainI18n && window.brainI18n.lang === "es" ? es : en; };
  var num = function (n) { return Number(n).toLocaleString(window.brainI18n && window.brainI18n.lang === "es" ? "es" : "en"); };
  var plural = function (n, one, several) { return num(n) + " " + (n === 1 ? one : several); };
  var elem = function (id) { return document.getElementById(id); };
  var lastOf = function (path) { return path.slice(path.lastIndexOf("/") + 1); };
  var cmd = function (t) { return '<span class="ch-m">' + esc(t) + "</span>"; };
  var CODEQ = {}, codeCount = 0;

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

  // The rows of a diff. Coverage is by the number of the new line.
  // at: the line to mark. pick: { k, from, to } in a block whose lines can be selected.
  function rows(lines, cov, ext, at, pick, end) {
    return lines.map(function (l) {
      if (l.k === "@") return '<div class="ch-ln hunk"><span class="cv"></span><span class="hk">⋯ ' + esc(l.text) + "</span></div>";
      var c = l.k !== "-" && l.n != null && cov ? cov[l.n] : null;
      return '<div class="ch-ln ' + (l.k === "+" ? "add" : l.k === "-" ? "del" : "") + (at && l.n !== null && l.n >= at && l.n <= (end || at) ? " at" : "") + (pick && l.n && l.n >= pick.from && l.n <= pick.to ? " pk" : "") + '"' + (pick && l.n ? ' data-n="' + l.n + '"' : "") + '><span class="cv ' + (c === "covered" ? "c" : c === "uncovered" ? "u" : "") + '"></span><span class="no">' + (l.o == null ? "" : l.o) + '</span>' + (pick && l.n ? '<button type="button" class="no" data-a="pick" data-k="' + esc(pick.k) + '" data-n="' + l.n + '" aria-label="' + esc(L("Select from line ", "Seleccionar desde la línea ") + l.n) + '" title="' + esc(L("Select this line; another one extends the selection", "Seleccionar esta línea; otra extiende la selección")) + '">' + l.n + "</button>" : '<span class="no">' + (l.n == null ? "" : l.n) + "</span>") + '<span class="sg">' + (l.k === "+" ? "+" : l.k === "-" ? "−" : "") + '</span><span class="tx">' + tok(l.text, ext) + "</span></div>";
    }).join("");
  }
  if (PD && PD.register) PD.register("code", {
    get name() { return L("Code changes", "Cambios de código"); },
    unit: ["change", "changes", "cambio", "cambios"],
    root: elem("changes"),
    keys: function (k) { return [k]; },
    items: function (k) { return CODEQ[k] ? [CODEQ[k]] : PD.items ? PD.items("code").filter(function (it) { return it.k === k; }) : []; },
    repaint: function () {},
    summary: function (its) { var bs = []; its.forEach(function (it) { if (bs.indexOf(it.data.branch) < 0) bs.push(it.data.branch); }); return [L("In your folder, without committing. Branch: ", "En tu carpeta, sin commitear. Rama: ") + bs.join(", ")]; },
    cost: function (mo) { return typeof mo.costByRuleUsd === "number" ? mo.costByRuleUsd : null; },
    run: function (its) { return { type: "code", items: its.map(function (it) { var d = it.data, x = { id: d.id, brain: d.brain, file: d.file, path: d.path, from: d.from, to: d.to, text: d.text, note: d.note }; if (d.change) x.change = d.change; else x.branch = d.branch; if (d.rule) x.rule = d.rule; return x; }) }; },
    md: { file: "code-changes.md", text: function (its) {
      var tick = String.fromCharCode(96), fence = tick + tick + tick + tick;
      return ["Change the code below as each request asks. Do only what is asked, run the tests of what you touch, and do not commit: a person reviews the changes.", ""].concat(its.map(function (it) {
        var d = it.data;
        return ["## " + d.file + "#L" + d.from + (d.to > d.from ? "-L" + d.to : "") + " (branch " + d.branch + ")", "", "What the person wants: " + d.note, d.rule ? "The rule it was selected from: " + d.rule : "", "", fence, d.text, fence, ""].join("\n");
      })).join("\n");
    } },
    batch: { list: "code", key: function (x) { return x.id; } },
    tracking: { asking: function (n) { return L("Changing the code of " + plural(n, "request", "requests"), "Cambiando el código de " + plural(n, "pedido", "pedidos")); } },
    // What to change is its own note. Without it there is nothing to ask for: an empty one is not kept.
    context: { of: function (it) { return it.data.note; }, put: function (it, text) { if (text.trim()) it.data.note = text.trim(); }, title: function () { return L("Change what you asked", "Cambiar lo que pediste"); } },
    card: function (it) {
      var d = it.data;
      return '<p class="sp-text">' + esc(d.note) + "</p><small><code>" + esc(lastOf(d.path)) + "</code> · " + (d.from === d.to ? L("line ", "línea ") + d.from : L("lines " + d.from + " to " + d.to, "líneas " + d.from + " a " + d.to)) + '</small><div class="chips"><span class="chip" title="' + esc(L("Branch", "Rama")) + '">' + esc(d.branch) + '</span><span class="chip sp-brain">' + esc(d.brain) + "</span></div>";
    }
  });

  function create(H) {
  // ---------- The code of a rule or a test, in its place ----------
  // The name opens the block under it: only its lines, with what the change adds and deletes. "See around it" brings the
  // whole file to the same box. Several can be open, and a repaint leaves them as they were.
  var BK = {}, CODES = {}, BIDS = {}, BYKEY = false;
  var bidOf = function (k) { return (BIDS[k] = BIDS[k] || "ch-bk-" + (++NBID)); };
  var ckey = function (o) { return H.id(o) + "|" + o.path + "|" + (o.own || o.line || "") + (o.wide ? "|w" : ""); };
  function blockButton(o) {
    BK[o.k] = o;
    return '<button type="button" class="ch-bb' + (o.name ? " name" : "") + '" data-a="block" data-k="' + esc(o.k) + '" data-f="' + esc(o.k) + '" aria-expanded="' + !!H.ui().blk[o.k] + '" aria-controls="' + bidOf(o.k) + '" title="' + esc(o.path + (o.line ? " L" + o.line : "")) + '">' + o.label + "</button>";
  }
  var blockBox = function (o) { return '<div id="' + bidOf(o.k) + '">' + blockHtml(o.k) + "</div>"; };
  // Whether it shows the whole file: what the person chose, or how that block opens.
  var wide = function (k) { var c = H.ui().ctx[k]; return c === undefined ? !!(BK[k] && BK[k].wide) : !!c; };
  function blockHtml(k) {
    var o = BK[k], c = o && H.ui().blk[k] ? CODES[ckey(o)] : null;
    if (!o || !H.ui().blk[k]) return "";
    if (!c || c.loading) return '<p class="ch-s ch-soft" role="status">' + L("Loading the code…", "Cargando el código…") + "</p>";
    if (c.error) return '<p class="ch-s ch-soft">' + L("The code could not be read: ", "No se pudo leer el código: ") + esc(c.error) + ' <button type="button" class="ch-b" data-a="block-retry" data-k="' + esc(k) + '">' + L("Try again", "Reintentar") + "</button></p>";
    var d = c.d, from = o.from && o.to ? o.from : d.block ? d.block.from : null, to = o.from && o.to ? o.to : d.block ? d.block.to : null, all = from === null || wide(k);
    if (!d.lines.length) return '<p class="ch-s ch-soft">' + L("There is no code to show: ", "No hay código para mostrar: ") + esc(d.reason || "") + "</p>";
    var shown = all ? d.lines : linesIn(d.lines, from, to);
    // A line the page cites and the file no longer has: the whole file, and it is said.
    var lost = o.line && from === null ? '<p class="ch-s ch-soft">' + L("Its block was not found in this version of the file: here it is whole.", "No se encontró su bloque en esta versión del archivo: acá está entero.") + "</p>" : "";
    if (d.moved) lost += '<p class="ch-s ch-soft">' + L("The file changed since it was indexed and its place was not found: these lines may be others.", "El archivo cambió desde que se indexó y no se encontró su lugar: estas líneas pueden ser otras.") + "</p>";
    return '<div class="ch-bx' + (d.changed ? "" : " same") + '"><div class="ch-row ch-sp ch-bxh"><span class="ch-m ch-mid">' + esc(d.path) + (all || from === null ? "" : from === to ? L(" · line ", " · línea ") + from : L(" · lines " + from + " to " + to, " · líneas " + from + " a " + to)) + '</span><span class="ch-row ch-s">' +
      (from === null ? "" : '<button type="button" class="ch-bl" data-a="block-ctx" data-k="' + esc(k) + '" aria-pressed="' + all + '">' + (all ? L("Only the block", "Solo el bloque") : L("See around it", "Ver el contexto")) + "</button>") +
      H.about(d) + "</span></div>" + lost +
      '<div class="ch-code" role="region" tabindex="0" aria-label="' + esc(d.path) + '"><div class="ch-in">' + rows(shown, H.coverage ? H.coverage(d.path) : null, extOf(d.path), o.wide && from !== null ? (all ? from : null) : (o.mark && d.line) || o.mark || (all ? from : null), o.ref && PD ? { k: k, from: H.ui().pk.k === k ? H.ui().pk.from : 0, to: H.ui().pk.k === k ? H.ui().pk.to : -1 } : null, o.wide && all ? to : null) + "</div></div>" + (o.ref && PD ? '<div class="ch-ask">' + askCodeHtml(k) + "</div>" : "") + "</div>";
  }
  // ---------- Asking the agent to change the selected lines ----------
  // It writes in the person's own folder, so only with this branch active. The server asks git again when it is sent.
  function askCodeHtml(k) {
    var e = H.editable(BK[k], CODES[ckey(BK[k])]), P = H.ui().pk, msg = H.ui().pkMsg && H.ui().pkMsg.k === k ? H.ui().pkMsg : null;
    var hint = '<p class="ch-s ch-soft ch-bxf">' + L("Select lines (by their number or dragging over the code) to ask the agent to change them.", "Seleccioná líneas (por su número o arrastrando sobre el código) para pedirle un cambio al agente.") + (msg && P.k !== k ? ' <b class="ch-tok" role="status">' + esc(msg.text) + "</b>" : "") + "</p>";
    if (P.k !== k) return hint;
    var b = e && e.branch, ready = e && e.ok;
    var what = P.from === P.to ? L("Line " + P.from, "Línea " + P.from) : L("Lines " + P.from + " to " + P.to, "Líneas " + P.from + " a " + P.to);
    var off = '<button type="button" class="button" data-a="pick-off" data-k="' + esc(k) + '">' + L("Cancel", "Cancelar") + "</button>";
    var check = ' <button type="button" class="ch-bl" data-a="pick-check" data-k="' + esc(k) + '">' + L("Check again", "Volver a comprobar") + "</button>";
    // With another branch active it can be written and added all the same: what it cannot do is be sent.
    var state = ready ? L("It is sent from the Agent panel. It changes the code in your folder, without committing.", "Se manda desde el panel del Agente. Cambia el código en tu carpeta, sin commitear.") :
      !b ? H.noBranch() :
      e.why === "behind" ? L("You can write it now. To send it, update your copy of ", "Podés escribirlo ahora. Para mandarlo, actualizá tu copia de ") + cmd(b) + L(": it does not have the commit you are reviewing.", ": no tiene el commit que estás revisando.") + check :
      L("You can write it now. To send it, switch to its branch: ", "Podés escribirlo ahora. Para mandarlo, activá su rama: ") + cmd("git switch " + b) + "." + check;
    return hint + '<div class="ch-tip sp-form" role="dialog" aria-label="' + esc(L("Ask the agent for a change", "Pedirle un cambio al agente")) + '" data-k="' + esc(k) + '">' +
      (b ? '<label for="ch-code-note"><b>' + what + ".</b> " + L("What should change?", "¿Qué querés que cambie?") + '</label><textarea id="ch-code-note" rows="3" maxlength="2000" placeholder="' + esc(L("Tell the agent what to change in these lines…", "Contale al agente qué cambiar en estas líneas…")) + '">' + esc(P.note) + "</textarea>" : "<b>" + what + ".</b>") +
      (msg ? '<p class="fd-msg error" role="alert">' + esc(msg.text) + "</p>" : "") + "<small" + (b && !ready ? ' class="ch-tipw"' : "") + ">" + state + "</small>" +
      '<div class="fd-action">' + (b ? '<button type="button" class="button sp-request" data-a="pick-add" data-k="' + esc(k) + '" title="' + esc(L("Ctrl or ⌘ + Enter", "Ctrl o ⌘ + Enter")) + '">' + L("Add to the request", "Sumar al pedido") + "</button>" : "") + off + "</div></div>";
  }
  function pickLines(k, a, b) {
    var old = H.ui().pk.k, note = (old || H.ui().pk.was) === k ? H.ui().pk.note : "";
    H.ui().pk = { k: k, from: Math.min(a, b), to: Math.max(a, b), at: a, note: note };
    H.ui().pkMsg = null;
    if (old && old !== k) paintPick(old);
    paintPick(k);
  }
  // keep: what was written comes back if lines of the same block are selected again.
  function pickOff(keep) {
    var P = H.ui().pk;
    H.ui().pk = { k: "", from: 0, to: 0, at: 0, note: keep ? P.note : "", was: keep ? P.k : "" };
    H.ui().pkMsg = null;
    if (P.k) paintPick(P.k);
  }
  // Only the marked lines and the box: the rows stay, with their scroll and what the person has selected to copy.
  function paintPick(k) {
    var e = elem(bidOf(k)), ask = e && e.querySelector ? e.querySelector(".ch-ask") : null, P = H.ui().pk;
    if (!e) return;
    if (!ask) { e.innerHTML = blockHtml(k); return; }
    [].forEach.call(e.querySelectorAll(".ch-ln[data-n]"), function (x) { var n = Number(x.getAttribute("data-n")); x.classList.toggle("pk", P.k === k && n >= P.from && n <= P.to); });
    ask.innerHTML = askCodeHtml(k);
    placeTip();
  }
  // Under the last selected line, or over the first one if it does not fit under it.
  function placeTip() {
    var k = H.ui().pk.k, e = k ? elem(bidOf(k)) : null, tip = e && e.querySelector ? e.querySelector(".ch-tip") : null;
    if (!tip) return;
    var rows = e.querySelectorAll(".ch-ln.pk"), box = e.querySelector(".ch-bx").getBoundingClientRect(), code = e.querySelector(".ch-code").getBoundingClientRect(), head = elem("header");
    if (!rows.length) return;
    var inside = function (y) { return Math.max(code.top, Math.min(code.bottom, y)); }, h = tip.offsetHeight, ceil = head && head.getBoundingClientRect ? Math.max(0, head.getBoundingClientRect().bottom) : 0;
    var top = inside(rows[0].getBoundingClientRect().top), bottom = inside(rows[rows.length - 1].getBoundingClientRect().bottom);
    var over = bottom + 8 + h > window.innerHeight && top - 8 - h > ceil;
    tip.style.top = (over ? top - 8 - h : bottom + 8) - box.top + "px";
    tip.style.left = Math.max(8, Math.min(64, box.width - tip.offsetWidth - 8)) + "px";
  }
  // Another screen, hidden, may have its own box.
  function noteBox() { var e = elem(bidOf(H.ui().pk.k)); return e && e.querySelector && e.querySelector("textarea") || elem("ch-code-note"); }
  function focusNote() { var t = noteBox(); if (t && t.focus) t.focus({ preventScroll: true }); }
  function addCode(k) {
    var P = H.ui().pk, o = BK[k], c = CODES[ckey(o)], note = P.note.trim(), ed = o && H.editable(o, c);
    if (P.k !== k || !c || !c.d || !ed || !ed.branch) return;
    if (!note) { H.ui().pkMsg = { k: k, text: L("Write what should change: it's what the agent will read.", "Escribí qué tiene que cambiar: es lo que va a leer el agente.") }; paintPick(k); focusNote(); return; }
    var text = c.d.lines.filter(function (l) { return l.n !== null && l.n >= P.from && l.n <= P.to; }).map(function (l) { return l.text; }).join("\n");
    var id = H.id(o) + "|" + o.path + "|" + P.from + "-" + P.to + "|" + Date.now().toString(36) + (++codeCount);
    CODEQ[id] = { type: "code", k: id, brain: o.brain, repo: o.ref.split(":")[0], data: { id: id, change: H.change ? H.change() : undefined, branch: ed.branch, brain: o.brain, file: o.ref.replace(/#.*$/, ""), path: o.path, from: P.from, to: P.to, text: text, note: note, rule: o.rule || "" } };
    PD.add("code", id);
    H.ui().pk = { k: "", from: 0, to: 0, at: 0, note: "" };
    H.ui().pkMsg = { k: k, text: L("Added to the request.", "Sumado al pedido.") };
    paintPick(k);
  }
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
    // Two lines before it. The rows are measured from the box itself, unless it is not positioned.
    if (at) box.scrollTop = Math.max(0, at.offsetTop - (at.offsetParent === box ? 0 : box.offsetTop) - 42);
    placeTip();
  }
  function wantBlock(k) {
    var o = BK[k], live = H.live(), ck = ckey(o);
    if (CODES[ck] && !CODES[ck].error) return;
    CODES[ck] = { loading: true };
    var end = function (v) { CODES[ck] = v; if (live()) Object.keys(H.ui().blk).forEach(function (x) { if (H.ui().blk[x] && BK[x] && ckey(BK[x]) === ck) paintBlock(x) }); };
    H.load(o).then(function (d) { end({ d: d }); }, function (e) { end({ error: e.message }); });
  }

  // Selects lines of a block and opens the box to ask for a change of them, with something written.
  function pickWith(k, from, to, note) {
    var e = elem(bidOf(k));
    H.ui().pk = { k: k, from: from, to: to, at: from, note: note };
    paintPick(k);
    var tip = e && e.querySelector ? e.querySelector(".ch-tip") : null;
    if (tip && tip.scrollIntoView) tip.scrollIntoView({ block: "nearest" });
    focusNote();
    var t = noteBox(); if (t && t.setSelectionRange) t.setSelectionRange(t.value.length, t.value.length);
  }
  // What its buttons do: true if it was one of them.
  // A drawing inside this screen has its own blocks: a key that is not of these is left to them.
  function act(a, k, b) {
    var U = H.ui();
    if (!BK[k]) return false;
    if (a === "block") { U.blk[k] = !U.blk[k]; if (b && b.setAttribute) b.setAttribute("aria-expanded", String(U.blk[k])); if (U.blk[k]) wantBlock(k); paintBlock(k); return true; }
    if (a === "pick") {
      var ln = Number(b.getAttribute("data-n")), P = U.pk;
      // The first one starts the selection, the next one extends it from there; the same alone again, takes it away.
      if (P.k === k && P.from === P.to && P.from === ln) { pickOff(true); return true; }
      var more = P.k === k && P.from === P.to;
      pickLines(k, more ? P.at : ln, ln);
      // With the keyboard, the first line keeps the focus: the next one is still to be chosen.
      if (more || !BYKEY) focusNote();
      return true;
    }
    if (a === "pick-off") { pickOff(false); return true; }
    if (a === "pick-add") { addCode(k); return true; }
    if (a === "pick-check") { H.recheck(BK[k], function (e) { if (e) H.ui().pkMsg = { k: k, text: e.message }; paintPick(k); }); return true; }
    if (a === "block-ctx") { U.ctx[k] = !wide(k); paintBlock(k); return true; }
    if (a === "block-retry") { wantBlock(k); paintBlock(k); return true; }
    return false;
  }
  // Every click of the screen goes through here first: one outside takes the box away, unless something was already written in it.
  function clicked(ev) {
    var t = ev.target, P = H.ui().pk;
    BYKEY = ev.detail === 0;
    if (P.k && !P.note.trim() && t && t.closest && !t.closest(".ch-tip") && !t.closest(".ch-code")) pickOff(false);
  }
  // The box to write in belongs to these blocks.
  var typed = function (t) { if (!t || t.id !== "ch-code-note") return false; H.ui().pk.note = t.value; return true; };
  function listen(root) {
    // Dragging over the code selects its whole lines.
    root.addEventListener("mouseup", function (ev) {
      var s = window.getSelection ? window.getSelection() : null, on = ev.target;
      // What is selected stays so while the box is used: a click in it is not another selection.
      if (on && on.closest && on.closest(".ch-tip, button")) return;
      if (!s || s.isCollapsed || !s.anchorNode || !String(s).trim()) return;
      var row = function (n) { var e = n && (n.nodeType === 1 ? n : n.parentNode); return e && e.closest ? e.closest(".ch-ln[data-n]") : null; };
      var a = row(s.anchorNode), b = row(s.focusNode), box = a && a.closest(".ch-code"), one = a && a.querySelector('[data-a="pick"]');
      if (!a || !b || !one || b.closest(".ch-code") !== box || !BK[one.getAttribute("data-k")]) return;
      pickLines(one.getAttribute("data-k"), Number(a.getAttribute("data-n")), Number(b.getAttribute("data-n")));
    });
    root.addEventListener("keydown", function (ev) {
      var k = H.ui().pk.k;
      if (!k) return;
      if (ev.key === "Escape") { pickOff(true); return; }
      if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey) && ev.target && ev.target.id === "ch-code-note") { ev.preventDefault(); addCode(k); }
    });
    // The code scrolls inside its block: the box follows its lines.
    root.addEventListener("scroll", function (ev) { if (H.ui().pk.k && ev.target && ev.target.id !== "ch-code-note") placeTip(); }, true);
  }
  if (window.addEventListener) window.addEventListener("resize", function () { if (H.ui().pk.k) placeTip(); });
  return { button: blockButton, box: blockBox, paint: paintBlock, act: act, clicked: clicked, typed: typed, listen: listen, pickWith: pickWith, place: placeTip,
    // A block whose lines are already known.
    put: function (o, d) { BK[o.k] = o; CODES[ckey(o)] = { d: d }; },
    // The ones a repaint finds open and whose code is no longer here are asked for again.
    fresh: function () { CODES = {}; var U = H.ui(); Object.keys(U.blk).forEach(function (k) { if (U.blk[k] && BK[k]) wantBlock(k); }); } };
  }
  // The Node the tests run with: with another one than the project asks for, a test may fail for that alone.
  // st: { busy, error } of its installation. button(text): how that screen draws it; null, where it cannot be asked.
  window.testsNode = function (run, st, button) {
    var n = run && run.node;
    if (!n) return "";
    if (n.found) return '<p class="ch-s ch-mid">' + L("With Node ", "Con Node ") + esc(n.version) + (n.version === n.asked ? L(", the one the project asks for", ", el que pide el proyecto") : L("; the project asks for ", "; el proyecto pide ") + esc(n.asked)) + " (<code>" + esc(n.from) + "</code>).</p>";
    return '<p class="ch-s ch-tatt">⚠ ' + L("The project asks for Node " + esc(n.asked) + " (" + esc(n.from) + ") and it is not installed: it runs with " + esc(n.version) + ". Some tests may fail only for that.", "El proyecto pide Node " + esc(n.asked) + " (" + esc(n.from) + ") y no está instalado: corre con " + esc(n.version) + ". Algún test puede fallar solo por eso.") + "</p>" +
      (st.busy ? '<p class="ch-s" role="status"><span class="ch-spin" aria-hidden="true"></span> ' + L("Downloading and checking Node… it can take a minute.", "Descargando y comprobando Node… puede tardar un minuto.") + "</p>" :
        (st.error ? '<p class="ch-s ch-tbad" role="alert">' + L("It could not be installed: ", "No se pudo instalar: ") + esc(st.error) + "</p>" : "") +
        (button ? '<div class="ch-row">' + button(L("Install Node ", "Instalar Node ") + esc(n.asked)) + '<span class="ch-s ch-soft">' + L("It is downloaded from nodejs.org to FlowBrain's folder. The Node of your terminal does not change.", "Se descarga de nodejs.org a la carpeta de FlowBrain. El Node de tu terminal no cambia.") + "</span></div>" : ""));
  };
  window.codeBlocks = { create: create, tok: tok, extOf: extOf, rows: rows };
})();
`;
