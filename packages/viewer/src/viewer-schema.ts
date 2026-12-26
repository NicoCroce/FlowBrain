/**
 * What an endpoint receives and returns, as a table of fields and a JSON example (dec. 370). Contracts, the card of an
 * endpoint and the 3D map's card show it with this same code (`window.schemaBrain`).
 *
 * The types come in `D.contracts` (one per service: `types`, field → type, and `rules`, the validations of each field) and
 * each endpoint names its own in its attributes. A side that could not be read says so and why: it is never left out.
 * Plain JavaScript inside `String.raw`: no backticks or `${`.
 */
export const SCHEMA_CSS = `
.io-two { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr)); gap: 16px; align-items: start; }
.io-side { min-width: 0; } .io-tw { overflow-x: auto; } .io-side h4 { margin: 0 0 6px; font: 600 13px/1.4 var(--sans); color: var(--text); } .io-side h4 small { margin-left: 6px; color: var(--soft); font-weight: 400; } .io-side h5 { margin: 12px 0 4px; font: 500 12px/1.4 var(--sans); color: var(--mid); }
.io-t { width: 100%; border-collapse: collapse; font-size: 13px; } .io-t th { padding: 4px 12px 6px 0; border-bottom: 1px solid var(--border); color: var(--soft); font-weight: 500; text-align: left; } .io-t td { padding: 6px 12px 6px 0; border-bottom: 1px solid var(--border); vertical-align: top; overflow-wrap: anywhere; } .io-t tr:last-child td { border-bottom: 0; }
.io-t td:first-child, .io-t td:nth-child(3) { white-space: nowrap; } .io-t td:first-child code { color: var(--text); overflow-wrap: normal; } .io-t td code { font-size: 12px; } .io-t .req { color: var(--light); } .io-t .opt { color: var(--soft); }
.io-json { margin: 0; padding: 10px 12px; border: 1px solid var(--border); border-radius: 8px; background: #0B0E14; color: var(--light); font: 12px/1.55 var(--mono); white-space: pre-wrap; overflow-wrap: anywhere; } .io-side details { margin-top: 10px; } .io-side summary { cursor: pointer; color: var(--mid); font-size: 13px; } .io-side details .io-json { margin-top: 8px; }
.io-none { margin: 0; color: var(--mid); font-size: 13px; } .io-miss { margin: 0; padding: 8px 12px; border: 1px dashed var(--attention-border); border-radius: 8px; color: var(--mid); font-size: 13px; }
`;

export const SCHEMA_JS = String.raw`
(function () {
  "use strict";
  var V = window.viewerBrain, D = V.D, byId = V.byId || {}, esc = V.esc;
  var L = function (en, es) { return window.brainI18n && window.brainI18n.lang === "es" ? es : en; };
  var OF = {};
  (D.contracts || []).forEach(function (c) { OF[c.svc] = c; });
  // "brain/svc-x:GET:/path" → "brain/svc-x"
  var svcOf = function (id) { var i = String(id).indexOf(":"); return i < 0 ? String(id) : String(id).slice(0, i); };
  var has = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };

  // A type text, taken apart: { k: "shape" | "list" | "map" | "union" | "one", … }.
  function parse(text, types) {
    var s = String(text).trim(), m;
    if (has(types, s)) return { k: "shape", n: s };
    // The bars outside parentheses, brackets and quotes split a union; a list wraps what is before its last "[]".
    var parts = [], deep = 0, q = "", last = 0, i, c;
    for (i = 0; i < s.length; i++) {
      c = s.charAt(i);
      if (q) { if (c === q && s.charAt(i - 1) !== "\\") q = ""; continue; }
      if (c === '"' || c === "'") q = c;
      else if ("(<{[".indexOf(c) >= 0) deep++;
      else if (")>}]".indexOf(c) >= 0) deep--;
      else if (c === "|" && !deep) { parts.push(s.slice(last, i)); last = i + 1; }
    }
    if (parts.length) return { k: "union", xs: parts.concat([s.slice(last)]).map(function (x) { return parse(x, types); }) };
    if (/\[\]$/.test(s)) return { k: "list", of: parse(s.slice(0, -2), types) };
    if ((m = /^Record<string, (.*)>$/.exec(s))) return { k: "map", of: parse(m[1], types) };
    if ((m = /^\((.*)\)$/.exec(s))) return parse(m[1], types);
    return { k: "one", n: s };
  }
  // The shapes a type names by itself, without going into their fields.
  function named(t) { return t.k === "shape" ? [t.n] : t.k === "union" ? [].concat.apply([], t.xs.map(named)) : t.of ? named(t.of) : []; }

  // ---------- The JSON example ----------
  function scalar(text, field, rules) {
    var s = text.trim(), f = String(field || "").toLowerCase(), r = rules || [], m;
    var rule = function (re) { for (var i = 0; i < r.length; i++) { var x = re.exec(r[i]); if (x) return x; } return null; };
    if ((m = /^"(.*)"$/.exec(s) || /^'(.*)'$/.exec(s))) return m[1];
    if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
    if (s === "true" || s === "false") return s === "true";
    if (s === "null" || s === "undefined" || s === "void") return null;
    if (s === "boolean") return !rule(/^default false$/);
    if (/^(number|bigint|int|integer|float|decimal)$/i.test(s)) {
      m = rule(/^default (-?\d+(?:\.\d+)?)$/) || rule(/^min (-?\d+(?:\.\d+)?)$/);
      return m ? Number(m[1]) : 1;
    }
    if (/^(Date|date|datetime|DateTime)$/.test(s)) return "2026-01-31T12:00:00.000Z";
    if (/^string$/i.test(s)) {
      if (rule(/^email\b/) || /e?mail$/.test(f)) return "name@example.com";
      if (rule(/^uuid\b/)) return "3f2a8c1e-5b7d-4e90-a1c2-6d8f0b3e4a57";
      if (rule(/^url\b/) || /url$/.test(f)) return "https:" + "//example.com"; // apart: the page names no outside address
      if (rule(/^(datetime|date)\b/)) return "2026-01-31T12:00:00.000Z";
      return "string";
    }
    return "<" + s + ">";
  }
  function example(c, text, field, rules, open) {
    var types = c ? c.types : {}, t = typeof text === "string" ? parse(text, types) : text;
    open = open || [];
    if (t.k === "shape") {
      // A type that contains itself (a tree): its second turn is left empty.
      if (open.indexOf(t.n) >= 0) return {};
      var out = {}, rs = c.rules && c.rules[t.n] || {};
      Object.keys(types[t.n]).forEach(function (k) { var n = k.replace(/\?$/, ""); out[n] = example(c, types[t.n][k], n, rs[n], open.concat([t.n])); });
      return out;
    }
    if (t.k === "list") return [example(c, t.of, field, null, open)];
    if (t.k === "map") return { key: example(c, t.of, "", null, open) };
    if (t.k === "union") {
      var xs = t.xs.filter(function (x) { return !(x.k === "one" && /^(null|undefined)$/.test(x.n)); });
      return xs.length ? example(c, xs[0], field, rules, open) : null;
    }
    return scalar(t.n, field, rules);
  }

  // ---------- The table of fields ----------
  // A validation, in words. What is not known goes as the code says it.
  var RULE = [
    [/^min (.+)$/, function (m) { return L("min ", "mínimo ") + m[1]; }], [/^max (.+)$/, function (m) { return L("max ", "máximo ") + m[1]; }], [/^length (.+)$/, function (m) { return L("length ", "largo ") + m[1]; }],
    [/^default (.*)$/, function (m) { return L("default ", "por defecto ") + (m[1] || "''"); }], [/^int$/, function () { return L("integer", "entero"); }], [/^positive$/, function () { return L("positive", "positivo"); }],
    [/^nonnegative$/, function () { return L("zero or more", "cero o más"); }], [/^email$/, function () { return L("valid email", "email válido"); }],
    [/^coerced$/, function () { return L("converted from text", "se convierte desde texto"); }]
  ];
  var ruleTxt = function (r) { for (var i = 0; i < RULE.length; i++) { var m = RULE[i][0].exec(r); if (m) return RULE[i][1](m); } return r; };
  var rulesHtml = function (rs) { return (rs || []).map(function (r) { return "<span>" + esc(ruleTxt(r)) + "</span>"; }).join(" · "); };
  // A type, written again: the name FlowBrain gives a shape with none of its own ("X:request", "Order.lines") says nothing.
  var own = function (n) { return !/:(request|response|query|params)\b|\./.test(n); };
  function write(t) {
    if (t.k === "shape") return own(t.n) ? t.n : L("object", "objeto");
    if (t.k === "list") return (t.of.k === "union" ? "(" + write(t.of) + ")" : write(t.of)) + "[]";
    if (t.k === "map") return "Record<string, " + write(t.of) + ">";
    return t.k === "union" ? t.xs.map(write).join(" | ") : t.n;
  }
  // A type with a name whose fields are nowhere.
  var closed = function (t) { return t.k === "union" ? t.xs.some(closed) : t.of ? closed(t.of) : t.k === "one" && /^[A-Z]/.test(t.n) && !/^(Date|Buffer|File|FileList|Blob|FormData|Uint8Array|ArrayBuffer|ReadableStream|URL)\b/.test(t.n); };
  // Every shape under one, all the way down.
  function below(c, n, seen) {
    Object.keys(c.types[n]).forEach(function (k) { named(parse(c.types[n][k], c.types)).forEach(function (x) { if (seen.indexOf(x) < 0) { seen.push(x); below(c, x, seen); } }); });
    return seen;
  }
  function rows(c, n, level, open, output) {
    var f = c.types[n], rs = c.rules && c.rules[n] || {};
    return Object.keys(f).map(function (k) {
      var field = k.replace(/\?$/, ""), opt = k !== field || /(^|\|)\s*undefined\s*(\||$)/.test(f[k]), under = named(parse(f[k], c.types)), again = under.filter(function (x) { return open.indexOf(x) >= 0; });
      return '<tr><td style="padding-left:' + level * 16 + 'px"><code>' + (level ? "↳ " : "") + esc(field) + "</code></td><td><code>" + esc(write(parse(f[k], c.types))) + "</code></td><td>" +
        (output ? opt ? '<span class="opt">' + L("may not come", "puede no venir") + "</span>" : "" : opt ? '<span class="opt">' + L("optional", "opcional") + "</span>" : '<span class="req">' + L("required", "obligatorio") + "</span>") + "</td><td>" + rulesHtml(rs[field]) + (again.length ? "<small>" + L("the same fields again", "los mismos campos otra vez") + "</small>" : "") + "</td></tr>" +
        under.filter(function (x) { return open.indexOf(x) < 0; }).map(function (x) { return rows(c, x, level + 1, open.concat([x]), output); }).join("");
    }).join("");
  }
  function typeHtml(id, text, validates, output) {
    var c = OF[svcOf(id)], types = c ? c.types : {}, t = parse(text, types), ns = named(t).filter(function (x, i, a) { return a.indexOf(x) === i; });
    if (/^(void|undefined|null|never)$/.test(String(text).trim())) return '<p class="io-none">' + L("Nothing.", "Nada.") + "</p>";
    // A side that may not be sent is said in words, not as "| undefined".
    var some = t.k === "union" ? t.xs.filter(function (x) { return x.n !== "undefined"; }) : [t], opt = t.k === "union" && some.length < t.xs.length, out = "";
    if (opt) t = some.length === 1 ? some[0] : { k: "union", xs: some };
    if (opt || t.k !== "shape" || own(t.n)) out += '<p class="io-none"><code>' + esc(write(t)) + "</code>" + (opt ? " · " + (output ? L("may not come", "puede no venir") : L("optional", "opcional")) : "") + (validates && validates.length ? " · " + rulesHtml(validates) : "") + "</p>";
    out += ns.map(function (n) {
      return (ns.length > 1 && own(n) ? "<h5><code>" + esc(n) + "</code></h5>" : "") + '<div class="io-tw"><table class="io-t"><thead><tr><th>' + L("Field", "Campo") + "</th><th>" + L("Type", "Tipo") + "</th><th></th><th>" + (!output && c.rules && below(c, n, [n]).some(function (x) { return c.rules[x]; }) ? L("Validation", "Validación") : "") + "</th></tr></thead><tbody>" + rows(c, n, 0, [n], output) + "</tbody></table></div>";
    }).join("");
    if (closed(t)) return out + '<p class="io-miss">' + L("The type has this name, but its fields could not be read.", "El tipo se llama así, pero sus campos no se pudieron leer.") + "</p>";
    return out + (ns.length ? "<details open><summary>" + L("Example", "Ejemplo") + '</summary><pre class="io-json">' + esc(JSON.stringify(example(c, text, "", validates), null, 2)) + "</pre></details>" : "");
  }

  // ---------- An endpoint ----------
  var attrs = function (id) { return byId[id] && byId[id].at || {}; };
  // The parameters its route names, when no schema declares them.
  var inPath = function (path) { return (String(path || "").match(/\{([^}]+)\}/g) || []).map(function (x) { return x.slice(1, -1); }); };
  // What it is known to receive, by side: [side, type]. A scheduled job receives nothing from anyone.
  function inputs(id) { var a = attrs(id); return ["params", "query", "request"].filter(function (k) { return a[k]; }).map(function (k) { return [k, a[k]]; }); }
  // The sides that could not be read: ["request", "response"].
  function unread(id) {
    var a = attrs(id), out = [];
    if (/^(CRON|QUEUE|EVENT)$/.test(a.method || "")) return out;
    if (!a.no_input && !inputs(id).length && !(/^(GET|HEAD|DELETE)$/.test(a.method || "") && inPath(a.path).length)) out.push("request");
    if (!a.response) out.push("response");
    return out;
  }
  // Its brain was indexed by an older FlowBrain: nothing is known of its sides, and that is not the code's fault.
  function old(id) { var n = byId[id]; return (D.outdated || []).some(function (o) { return o.c === undefined || (n && n.c === o.c); }); }
  function why(id, side) {
    if (old(id)) return '<p class="io-miss">' + L("Not known yet: this index was made by an older FlowBrain, which did not read it. Reindex to see it.", "Todavía no se sabe: este índice lo hizo un FlowBrain anterior, que no lo leía. Reindexá para verlo.") + "</p>";
    var a = attrs(id), at = a.declared_in && a.declared_in[side];
    var seen = at ? L("Its schema is at ", "Su esquema está en ") + "<code>" + esc(at) + "</code>" + L(", but it is built in a way the index cannot read.", ", pero está armado de una forma que el índice no puede leer.")
      : side === "request" ? L("No schema or type was found for what it receives.", "No se encontró un esquema ni un tipo de lo que recibe.")
      : L("Its handler does not say what it returns: no type, no schema and no typed object was found.", "Su handler no dice qué devuelve: no se encontró un tipo, un esquema ni un objeto tipado.");
    var how = side === "request" ? L("Giving it a type or a schema in the code is enough; if it has one, an extractor of the project can declare it.", "Alcanza con darle un tipo o un esquema en el código; si ya lo tiene, un extractor del proyecto puede declararlo.")
      : L("If the code does say it, the agent can teach the index to read it from ", "Si el código lo dice, el agente puede enseñarle al índice a leerlo desde ") + '<a href="#/fidelity">' + L("Fidelity", "Fidelidad") + "</a>.";
    return '<p class="io-miss">' + seen + " " + how + "</p>";
  }
  var SIDE = function () { return { params: L("Path", "Ruta"), query: "Query", request: L("Body", "Cuerpo") }; };
  function inputHtml(id) {
    var a = attrs(id), xs = inputs(id), miss = unread(id).indexOf("request") >= 0, v = a.validates || {}, loose = a.params ? [] : inPath(a.path);
    if (a.method === "CRON") return '<p class="io-none">' + L("Nothing: it runs by itself", "Nada: corre solo") + (a.schedule ? " (<code>" + esc(a.schedule) + "</code>)" : "") + ".</p>";
    var out = loose.length ? "<h5>" + SIDE().params + "</h5><p class=\"io-none\">" + loose.map(function (p) { return "<code>" + esc(p) + "</code>"; }).join(", ") + "</p>" : "";
    // A tRPC query travels in the query, but it is one input: its side is only named when there are several.
    out += xs.map(function (x) { return (xs.length > 1 || loose.length || x[0] !== "request" ? "<h5>" + SIDE()[x[0]] + "</h5>" : "") + typeHtml(id, x[1], v[x[0]], false); }).join("");
    if (miss) return out + why(id, "request");
    return out || '<p class="io-none">' + L("Nothing: it takes no input.", "Nada: no recibe datos.") + "</p>";
  }
  function outputHtml(id) {
    var a = attrs(id);
    if (a.response) return typeHtml(id, a.response, a.validates && a.validates.response, true);
    return /^(CRON|QUEUE|EVENT)$/.test(a.method || "") ? '<p class="io-none">' + L("Nothing: nobody waits for its answer.", "Nada: nadie espera su respuesta.") + "</p>" : why(id, "response");
  }
  function html(id) {
    return '<div class="io-two"><div class="io-side"><h4>' + L("Receives", "Recibe") + "</h4>" + inputHtml(id) + '</div><div class="io-side"><h4>' + L("Returns", "Devuelve") + "</h4>" + outputHtml(id) + "</div></div>";
  }
  // In one line, for a row: "{ mail, password } → Document[]".
  function brief(id) {
    var a = attrs(id), c = OF[svcOf(id)], types = c ? c.types : {}, miss = unread(id);
    var one = function (text) {
      var t = parse(text, types);
      if (/^(void|undefined)$/.test(text)) return "—";
      if (t.k === "union") {
        var some = t.xs.filter(function (x) { return x.n !== "undefined"; });
        if (some.length < t.xs.length) return some.map(write).join(" | ") + "?";
      }
      if (t.k !== "shape" || own(t.n)) return write(t);
      var fs = Object.keys(types[t.n]).map(function (k) { return k.replace(/\?$/, ""); });
      return "{ " + fs.slice(0, 3).join(", ") + (fs.length > 3 ? " +" + (fs.length - 3) : "") + " }";
    };
    var ins = inputs(id).map(function (x) { return one(x[1]); });
    if (/^(CRON|QUEUE|EVENT)$/.test(a.method || "") && !ins.length && !a.response) return a.schedule || "—";
    return (ins.length ? ins.join(" + ") : miss.indexOf("request") >= 0 ? "?" : "—") + " → " + (a.response ? one(a.response) : "?");
  }
  // Every name of its fields, to search by them.
  function words(id) {
    var a = attrs(id), c = OF[svcOf(id)], seen = {}, out = [];
    var see = function (text) { out.push(text); if (c) named(parse(text, c.types)).forEach(function (n) { if (seen[n]) return; seen[n] = true; Object.keys(c.types[n]).forEach(function (k) { out.push(k); see(c.types[n][k]); }); }); };
    inputs(id).forEach(function (x) { see(x[1]); });
    if (a.response) see(a.response);
    return out.join(" ");
  }
  // The type the contract gives to a field of what it receives; "" if it has none.
  function fieldType(id, field) {
    var c = OF[svcOf(id)], found = "";
    if (c) inputs(id).forEach(function (x) { named(parse(x[1], c.types)).forEach(function (n) { var f = c.types[n], t = f[field] || f[field + "?"]; if (t && !found) found = write(parse(t, c.types)); }); });
    return found;
  }
  window.schemaBrain = { fieldType: fieldType, html: html, input: inputHtml, output: outputHtml, unread: unread, brief: brief, words: words, old: old, example: function (id, side) { var a = attrs(id); return a[side] ? example(OF[svcOf(id)], a[side], "", a.validates && a.validates[side]) : undefined; } };
})();
`;
