/**
 * Viewer language (dec. 214): English by default and Spanish as a second option, with an EN/ES switch in the header
 * that is saved in this browser (`localStorage`, `flowbrain.locale`).
 *
 * Each visible text goes in a pair: `L("Features", "Funcionalidades")`, English first. `L` is evaluated when painting, so
 * changing language does not reload the data: the static parts are repainted (the elements with `data-en`/`data-es`), the
 * `onChange` callbacks each screen registered run (what it builds only once on load) and at the end `repaint` (the router, which
 * redraws the open screen).
 *
 * Without `window.brainI18n` (the tests that mount a single screen) `L` returns English.
 */

export type Locale = "en" | "es";

const attribute = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/**
 * A static text of the page, in both languages: `<a ${two("Features", "Funcionalidades")}</a>` leaves the attributes and
 * the text in English; the script changes it if the saved language is Spanish.
 */
export const bilingual = (en: string, es: string) => `data-en="${attribute(en)}" data-es="${attribute(es)}">${attribute(en)}`;

/** Attributes in two languages (`placeholder`, `title`, `aria-label`): `${attr("placeholder", "Search…", "Buscar…")}`. */
export const attr = (name: "placeholder" | "title" | "aria-label", en: string, es: string) =>
  `${name}="${attribute(en)}" data-${name}-en="${attribute(en)}" data-${name}-es="${attribute(es)}"`;

/** The header switch. */
export const LOCALE_SWITCH = `<div id="locale" class="locale" role="group" aria-label="Language / Idioma"><button type="button" class="chip on" data-locale="en" aria-pressed="true" title="English">EN</button><button type="button" class="chip" data-locale="es" aria-pressed="false" title="Castellano">ES</button></div>`;

/** `window.brainI18n`: runs before any screen. Plain JavaScript inside `String.raw`: no backticks or `${`. */
export const LOCALE_JS = String.raw`
(function () {
  "use strict";
  var KEY = "flowbrain.locale";
  // One-time move of the keys this browser stored under their old Spanish names: read the new key, fall back to the old one once, write only the new one.
  var MOVED = [["flowbrain.idioma", KEY], ["flowbrain.pedido", "flowbrain.request"], ["flowbrain.pedido.vista", "flowbrain.request.view"], ["flowbrain.especificaciones.cerebros", "flowbrain.specs.brains"],
    ["flowbrain.especificaciones.v2", "flowbrain.specs.v2"], ["flowbrain.sinasociar", "flowbrain.unassigned"], ["flowbrain.sinasociar.agente", "flowbrain.unassigned.agent"],
    ["flowbrain.borradores.aviso", "flowbrain.drafts.notice"],
    ["flowbrain.borradores.filtro", "flowbrain.drafts.filter"], ["flowbrain.fidelidad", "flowbrain.fidelity"], ["flowbrain.funcionalidades", "flowbrain.features"], ["flowbrain.impacto", "flowbrain.impact"],
    ["flowbrain.navegacion", "flowbrain.navigation"], ["flowbrain-m3-izq", "flowbrain-m3-left"], ["flowbrain-m3-der", "flowbrain-m3-right"]];
  ["localStorage", "sessionStorage"].forEach(function (where) {
    MOVED.forEach(function (p) {
      try {
        var st = where === "localStorage" ? (typeof localStorage !== "undefined" ? localStorage : null) : (typeof sessionStorage !== "undefined" ? sessionStorage : null);
        if (!st) return;
        var old = st.getItem(p[0]);
        if (old === null) return;
        if (st.getItem(p[1]) === null) {
          if (p[0] === "flowbrain-m3-izq") old = old === "plegado" ? "folded" : old === "fijo" ? "fixed" : old;
          st.setItem(p[1], old);
        }
        st.removeItem(p[0]);
      } catch (e) { /* no storage */ }
    });
  });
  var saved = null;
  try { saved = typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null; } catch (e) { /* sin almacenamiento */ }
  var listeners = [];
  var I = {
    lang: saved === "es" ? "es" : "en",
    // The text in the current language: English first.
    L: function (en, es) { return I.lang === "es" ? es : en; },
    num: function (n) { return Number(n).toLocaleString(I.lang === "es" ? "es" : "en"); },
    // What a step answers with, and no table or service behind (dec. 419, 421): done in the browser, or data it already has.
    // short: for a box of the diagram, which already says that it is the answer.
    gives: function (p, short) {
      var T = {
        clears_cookie: function (n) { return I.L("clears the cookie", "borra la cookie") + (n ? " " + n : ""); },
        ends_session: function () { return I.L("ends the session", "cierra la sesión"); },
        reads_env: function (n) { return (short ? I.L("variable", "variable") : I.L("gives the environment variable", "devuelve la variable de entorno")) + (n ? " " + n : ""); },
        fixed: function () { return short ? I.L("value written in the code", "valor escrito en el código") : I.L("gives a value written in the code", "devuelve un valor escrito en el código"); },
        held: function () { return short ? I.L("value it already has", "dato que ya tiene") : I.L("gives a value it already has (configuration, memory or the request)", "devuelve un dato que ya tiene (configuración, memoria o el propio pedido)"); }
      };
      return (p.answers || []).map(function (a) { return T[a.what] ? T[a.what](a.name) : ""; }).filter(function (t, i, all) { return t && all.indexOf(t) === i; }).join(", ");
    },
    answers: function (p) { var t = I.gives(p); return t ? I.L("Answers the front end: ", "Responde al front: ") + t : ""; },
    // What a screen builds only once on load and has to redo when the language changes.
    onChange: function (fn) { listeners.push(fn); },
    // The router (viewer-map) sets it: it redraws the open screen.
    repaint: null,
    apply: apply,
    change: change,
  };
  function apply(root) {
    var es = I.lang === "es";
    (root || document).querySelectorAll("[data-en]").forEach(function (el) { el.textContent = es ? el.getAttribute("data-es") : el.getAttribute("data-en"); });
    ["placeholder", "title", "aria-label"].forEach(function (a) {
      (root || document).querySelectorAll("[data-" + a + "-en]").forEach(function (el) { el.setAttribute(a, el.getAttribute("data-" + a + (es ? "-es" : "-en"))); });
    });
    document.querySelectorAll("#locale [data-locale]").forEach(function (b) {
      var on = b.getAttribute("data-locale") === I.lang;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
    });
    document.documentElement.lang = I.lang;
  }
  function change(fresh) {
    if (fresh !== "en" && fresh !== "es") return;
    I.lang = fresh;
    try { if (typeof localStorage !== "undefined") localStorage.setItem(KEY, fresh); } catch (e) { /* sin almacenamiento */ }
    apply(document);
    listeners.forEach(function (fn) { try { fn(fresh); } catch (e) { if (typeof console !== "undefined") console.error(e); } });
    if (I.repaint) I.repaint();
  }
  window.brainI18n = I;
  // Keyboard: what is not a native button but presents itself as one (role="button" with tabindex: the figures that
  // filter, for example) is activated with Enter or Space, like a click. If a screen already handled it, it is not repeated.
  if (typeof document !== "undefined" && document.addEventListener) document.addEventListener("keydown", function (ev) {
    if ((ev.key !== "Enter" && ev.key !== " ") || ev.defaultPrevented) return;
    var t = ev.target;
    if (!t || !t.getAttribute || t.getAttribute("role") !== "button" || /^(BUTTON|A|INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;
    if (t.ownerSVGElement) return;
    ev.preventDefault();
    t.click();
  });
  if (typeof document !== "undefined" && document.querySelectorAll) {
    apply(document);
    var sw = document.getElementById("locale");
    if (sw) sw.addEventListener("click", function (ev) {
      var b = ev.target && ev.target.closest ? ev.target.closest("[data-locale]") : null;
      if (b) change(b.getAttribute("data-locale"));
    });
  }
})();
`;
