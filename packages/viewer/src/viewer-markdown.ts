/**
 * Markdown to HTML, for what people write: the description of a pull request, the body of a feature. It covers what GitHub and
 * Bitbucket show: headings, nested and task lists, tables, code, quotes, links. Everything is escaped before anything else and
 * a link only goes to http(s) or to this same page, because the text comes from outside. An image is a link: the page does not
 * load anything from the network. Plain JavaScript inside `String.raw`: no backticks (they go as \x60) or `${`.
 */
export const MARKDOWN_JS = String.raw`
(function () {
  "use strict";
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }); };
  var L = function (en, es) { return window.brainI18n && window.brainI18n.lang === "es" ? es : en; };
  var ITEM = /^( *)([-*+]|\d{1,9}[.)])(?: +(.*)|$)/, FENCE = /^ {0,3}(\x60{3,}|~{3,})/, RULE = /^ {0,3}([-*_])(?: *\1){2,} *$/, HEAD = /^ {0,3}(#{1,6}) +(.*?)(?: +#+)? *$/, QUOTE = /^ {0,3}> ?/, SPLIT = /^ *\|? *:?-+:? *(?:\| *:?-+:? *)*\|? *$/, FOLD = /^ *<\/?(?:details|summary)\b/i;

  function link(href, text) {
    return href.charAt(0) === "#" ? '<a href="' + href + '">' + text + "</a>" : '<a href="' + href + '" target="_blank" rel="noopener noreferrer">' + text + "</a>";
  }
  function inline(source) {
    // What is already solved (code, links) is set aside, so nothing inside it is read again.
    var kept = [], keep = function (h) { kept.push(h); return "\u0000" + (kept.length - 1) + "\u0000"; };
    var marks = function (t) {
      return t.replace(/\*\*(?=\S)([^]*?\S)\*\*/g, "<strong>$1</strong>").replace(/(^|[^\w])__(?=\S)([^]*?\S)__(?!\w)/g, "$1<strong>$2</strong>")
        .replace(/\*(?=[^\s*])([^*]*?[^\s*])\*/g, "<em>$1</em>").replace(/(^|[^\w])_(?=[^\s_])([^_]*?[^\s_])_(?!\w)/g, "$1<em>$2</em>")
        .replace(/~~(?=\S)([^]*?\S)~~/g, "<del>$1</del>");
    };
    var out = esc(String(source).replace(/\u0000/g, ""))
      .replace(/(\x60+)([^]*?[^\x60])\1(?!\x60)/g, function (_, m, code) { return keep("<code>" + code.replace(/^ (.*[^ ].*) $/, "$1") + "</code>"); })
      .replace(/\\([\\\x60*_{}\[\]()#+.!|~-])/g, function (_, c) { return keep(c); })
      .replace(/(!?)\[([^\[\]]*)\]\(\s*([^\s()]*(?:\([^\s()]*\)[^\s()]*)*)(?:\s+&#3[49];[^]*?&#3[49];)?\s*\)/g, function (_, image, text, href) {
        var label = marks(text) || esc(href);
        if (image) label = L("image", "imagen") + (text ? ": " + label : "");
        // An address of the repository means nothing here: its text stays.
        return /^(https?:\/\/|#)/i.test(href) ? keep(link(href, label)) : label;
      })
      .replace(/https?:\/\/[^\s<\u0000]+/g, function (u) {
        var end = /(?:&#(?:34|39|60|62);[^]*|[.,;:!?)*_~]+)$/.exec(u), tail = end ? end[0] : "", href = u.slice(0, u.length - tail.length);
        return keep(link(href, href)) + tail;
      });
    out = marks(out).replace(/&#60;br *\/?&#62;/gi, "<br>");
    // A link can have code inside its text.
    for (var i = 0; i < 4 && out.indexOf("\u0000") >= 0; i++) out = out.replace(/\u0000(\d+)\u0000/g, function (_, n) { return kept[Number(n)]; });
    return out;
  }

  var indent = function (l) { return /^ */.exec(l)[0].length; };
  var cells = function (l) { return l.trim().replace(/^\||\|$/g, "").replace(/\\\|/g, "\u0001").split("|").map(function (c) { return c.trim().replace(/\u0001/g, "|"); }); };
  var isTable = function (ls, i) { return ls[i].indexOf("|") >= 0 && i + 1 < ls.length && ls[i + 1].indexOf("|") >= 0 && SPLIT.test(ls[i + 1]); };
  var opens = function (ls, i) { var l = ls[i]; return FENCE.test(l) || HEAD.test(l) || RULE.test(l) || QUOTE.test(l) || ITEM.test(l) || FOLD.test(l) || isTable(ls, i); };

  function blocks(ls, breaks, depth) {
    var out = [], i = 0, m;
    while (i < ls.length) {
      var l = ls[i];
      if (!l.trim()) { i++; continue; }
      if ((m = FENCE.exec(l))) {
        var code = [], mark = m[1], base = indent(l);
        for (i++; i < ls.length && !(ls[i].trim().indexOf(mark) === 0 && !ls[i].trim().replace(new RegExp("^" + mark.charAt(0) + "+"), "")); i++) code.push(ls[i].slice(Math.min(base, indent(ls[i]))));
        i++;
        out.push('<pre class="md-code"><code>' + esc(code.join("\n")) + "</code></pre>");
      } else if ((m = HEAD.exec(l))) {
        // Under the title of its section, whatever level it was written with.
        var h = "h" + Math.min(5, Math.max(3, m[1].length + 1));
        out.push("<" + h + ">" + inline(m[2]) + "</" + h + ">"); i++;
      } else if (RULE.test(l)) { out.push("<hr>"); i++; }
      else if (QUOTE.test(l) && depth < 12) {
        var quote = [];
        for (; i < ls.length && ls[i].trim() && (QUOTE.test(ls[i]) || !opens(ls, i)); i++) quote.push(ls[i].replace(QUOTE, ""));
        out.push("<blockquote>" + blocks(quote, breaks, depth + 1) + "</blockquote>");
      } else if (isTable(ls, i)) {
        var head = cells(l), rows = [];
        for (i += 2; i < ls.length && ls[i].trim() && ls[i].indexOf("|") >= 0; i++) rows.push(cells(ls[i]));
        out.push('<div class="md-table"><table><thead><tr>' + head.map(function (c) { return "<th>" + inline(c) + "</th>"; }).join("") + "</tr></thead><tbody>" + rows.map(function (r) { return "<tr>" + head.map(function (_, k) { return "<td>" + inline(r[k] || "") + "</td>"; }).join("") + "</tr>"; }).join("") + "</tbody></table></div>");
      } else if (ITEM.test(l) && depth < 12) { var r = list(ls, i, breaks, depth); out.push(r.html); i = r.next; }
      else if (FOLD.test(l)) { var t = l.replace(/<\/?(?:details|summary)\b[^>]*>/gi, "").trim(); if (t) out.push("<p><strong>" + inline(t) + "</strong></p>"); i++; }
      else {
        var p = [l.trim()];
        for (i++; i < ls.length && ls[i].trim() && !opens(ls, i); i++) p.push(ls[i].trim());
        out.push("<p>" + inline(p.join("\n")).replace(/\n/g, breaks ? "<br>" : " ") + "</p>");
      }
    }
    return out.join("");
  }

  function list(ls, i, breaks, depth) {
    var first = ITEM.exec(ls[i]), at = first[1].length, ordered = /\d/.test(first[2]), items = [];
    while (i < ls.length) {
      var m = ITEM.exec(ls[i]);
      // Less indented belongs to the list outside; of the other kind, it is another list.
      if (!m || m[1].length < at || m[1].length > at + 1 || /\d/.test(m[2]) !== ordered || RULE.test(ls[i])) break;
      var inside = [m[3] || ""], fence = null;
      for (i++; i < ls.length; i++) {
        var l = ls[i], f = FENCE.exec(l.trim());
        if (fence) { inside.push(l.slice(Math.min(at + 2, indent(l)))); if (f && f[1].indexOf(fence) === 0) fence = null; continue; }
        if (!l.trim()) {
          var k = i; while (k < ls.length && !ls[k].trim()) k++;
          if (k < ls.length && indent(ls[k]) >= at + 2) { inside.push(""); continue; }
          // The next item may come after a blank line.
          if (k < ls.length && ITEM.test(ls[k])) i = k;
          break;
        }
        if (indent(l) < at + 2 && opens(ls, i)) break;
        if (f) fence = f[1];
        inside.push(l.slice(Math.min(at + 2, indent(l))));
      }
      var task = /^\[([ xX])\] +/.exec(inside[0]);
      if (task) inside[0] = inside[0].slice(task[0].length);
      var html = blocks(inside.map(function (x, n) { return n ? x : x.replace(/^ +/, ""); }), breaks, depth + 1);
      // A single text goes as it is, without the space of a paragraph.
      html = html.replace(/^<p>([^]*?)<\/p>/, "$1");
      items.push(task ? '<li class="md-task"><input type="checkbox" disabled' + (task[1] === " " ? "" : " checked") + "><div>" + html + "</div></li>" : "<li>" + html + "</li>");
    }
    var start = ordered ? parseInt(first[2], 10) : 1;
    return { next: i, html: (ordered ? "<ol" + (start === 1 ? "" : ' start="' + start + '"') + ">" : "<ul>") + items.join("") + (ordered ? "</ol>" : "</ul>") };
  }

  // breaks: each line ends where the person ended it, as in a pull request. In a page, lines are joined.
  window.viewerMarkdown = function (text, breaks) {
    return blocks(String(text || "").replace(/\r\n?/g, "\n").replace(/^ *<!--[^]*?--> *$/gm, "").replace(/\t/g, "    ").split("\n"), !!breaks, 0);
  };
})();
`;
