/**
 * The spotlight: shows one piece of a screen with everything else at half opacity, until a click anywhere (or Escape, or
 * another screen). The agent panel uses it to show where what was requested comes from. It sets `window.spotlightBrain`:
 * - `on(find)`: `find()` returns the element, or null if it is not painted yet. It is asked again each time the screen is
 *   repainted (they repaint whole), so the light follows the piece and not a node that is gone;
 * - `off()`.
 * What is dimmed are the siblings of the piece and of each of its ancestors: the opacity of a parent could not be undone by
 * its child. The agent panel is never dimmed: the next request is chosen from there. Plain JavaScript inside `String.raw`.
 */
export const SPOTLIGHT_CSS = `
@media (prefers-reduced-motion: no-preference) { .spot-dim, .spot-on { transition: opacity .2s; } }
.spot-dim { opacity: .5 !important; } .spot-on { outline: none; }
`;

export const SPOTLIGHT_JS = String.raw`
(function () {
  "use strict";
  var FIND = null, LIT = null, WATCH = null, WAIT = 0, MOVED = false;
  var NEVER = { SCRIPT: 1, STYLE: 1, LINK: 1 };
  function clean() {
    var xs = document.querySelectorAll(".spot-dim, .spot-on");
    for (var i = 0; i < xs.length; i++) xs[i].classList.remove("spot-dim", "spot-on");
  }
  // What floats over the page (the header) keeps its background: half transparent, the text under it would show through.
  function dim(x) {
    var pos = window.getComputedStyle ? window.getComputedStyle(x).position : "", kids = x.children;
    if (pos !== "sticky" && pos !== "fixed") { x.classList.add("spot-dim"); return; }
    for (var i = 0; i < kids.length; i++) kids[i].classList.add("spot-dim");
  }
  function light(el) {
    clean();
    LIT = el;
    el.classList.add("spot-on");
    for (var x = el; x && x !== document.body && x.parentElement; x = x.parentElement) {
      var all = x.parentElement.children;
      for (var i = 0; i < all.length; i++) if (all[i] !== x && all[i].id !== "request-panel" && !NEVER[all[i].tagName]) dim(all[i]);
    }
  }
  function off() {
    if (!FIND) return;
    FIND = null; LIT = null; clearTimeout(WAIT);
    if (WATCH) { WATCH.disconnect(); WATCH = null; }
    clean();
  }
  // After a repaint the piece is another node. If it is no longer there, nothing is left dimmed.
  function again() {
    if (!FIND) return;
    // What was painted around it is new too, so it is dimmed again.
    var el = LIT && document.body.contains(LIT) ? LIT : FIND();
    if (!el) { clean(); LIT = null; return; }
    light(el);
    // What arrives late (a run's results) pushes it down: it is brought back, unless the person already moved the page.
    if (!MOVED) place(el);
  }
  function place(el) {
    if (!el.scrollIntoView) return;
    // One that is taller than the screen is read from its start, under the header.
    var tall = el.getBoundingClientRect && el.getBoundingClientRect().height > window.innerHeight * 0.8, head = document.getElementById("header");
    if (tall) el.style.scrollMarginTop = ((head ? head.offsetHeight : 0) + 16) + "px";
    el.scrollIntoView({ block: tall ? "start" : "center" });
  }
  function on(find) {
    off();
    var el = find();
    if (!el) return false;
    FIND = find; MOVED = false;
    light(el);
    place(el);
    // For whoever uses the keyboard or a screen reader: what follows is read from here.
    if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
    if (el.focus) el.focus({ preventScroll: true });
    if (typeof MutationObserver !== "undefined") { WATCH = new MutationObserver(function () { clearTimeout(WAIT); WAIT = setTimeout(again, 0); }); WATCH.observe(document.body, { childList: true, subtree: true }); }
    return true;
  }
  // Before any other handler: the click that takes the light away also does what it was for, and one on another request
  // turns it on again after this.
  document.addEventListener("click", off, true);
  ["wheel", "touchmove", "pointerdown", "keydown"].forEach(function (t) { document.addEventListener(t, function () { MOVED = true; }, { capture: true, passive: true }); });
  document.addEventListener("keydown", function (ev) { if (ev.key === "Escape") off(); }, true);
  if (window.addEventListener) window.addEventListener("hashchange", off);
  window.spotlightBrain = { on: on, off: off };
})();
`;
