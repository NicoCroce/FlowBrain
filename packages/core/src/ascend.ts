/**
 * Climb from a symbol to whoever calls it without going through unrelated paths (dec. 259). A generic executor
 * (`executeUseCase({ useCase })` → `useCase.execute()`) calls all the implementations through dynamic dispatch, and many
 * call it: climbing from `GetExpiringLicenses.execute` through `executeUseCase` to all its callers gathers the endpoints of
 * all the use cases. The executor's invocation of the candidate carries `dispatch` (which parameter the class goes in) and
 * each call to the executor carries `binding` (which class it passes in that parameter, or which parameter of its own it
 * passes through): with that, above the executor only the callers that pass it that class are followed.
 *
 * `r`: the constraint the target was reached with (`{ by, class }`: its callers have to pass it `class` in parameter `by`),
 * or null. `call`: the invocation of whoever calls the target (`dispatch`: the `by` if it is a dynamic dispatch; `binding`).
 * `targetClass`: the class of the target (`file#Class`, without repo). Returns whether it is followed and with which
 * constraint it is followed further up. A call that says nothing about that parameter is followed (unknown: it is not
 * discarded). Plain JavaScript in `String.raw`: the engine (`who_calls`, `impact`, `risk`) and the viewer use it.
 */
export const ASCEND_JS = String.raw`function ascendByCall(r, call, targetClass) {
  var next = null;
  if (r) {
    var bound = (call.binding || []).filter(function (x) { return x.by === r.by; })[0];
    if (bound && bound.to && bound.to.length) {
      if (!bound.to.some(function (chain) { return chain.indexOf(r.class) >= 0; })) return { follows: false, r: null };
    } else if (bound && bound.of !== undefined && bound.of !== null) next = { by: bound.of, class: r.class };
  }
  // Whoever calls is the executor and reaches the target by dispatch: further up, only those that pass it this class.
  if (call.dispatch !== undefined && call.dispatch !== null && call.dispatch !== "?" && targetClass) next = { by: call.dispatch, class: targetClass };
  return { follows: true, r: next };
}`;

/**
 * Descend from a symbol to what it calls without going through unrelated paths: from a generic executor, by dispatch, only
 * to the candidates the one who called it passed (`bindings`: parameter → class chains, or null if unknown). `call`: the
 * invocation being followed; `targetClass`: the class of the callee. Returns whether it is followed and with which bindings
 * the callee is entered.
 */
export const DESCEND_JS = String.raw`function descendByCall(bindings, call, targetClass) {
  if (call.dispatch !== undefined && call.dispatch !== null && bindings && bindings[call.dispatch]) {
    if (!targetClass || !bindings[call.dispatch].some(function (chain) { return chain.indexOf(targetClass) >= 0; })) return { follows: false, bindings: null };
  }
  var next = null;
  (call.binding || []).forEach(function (l) {
    var v = l.to && l.to.length ? l.to : l.of !== undefined && l.of !== null && bindings ? bindings[l.of] : null;
    if (v) { next = next || {}; next[l.by] = v; }
  });
  return { follows: true, bindings: next };
}`;

export interface AscentConstraint {
  by: string;
  class: string;
}
export interface CallForAscent {
  dispatch?: string | undefined;
  binding?: Array<{ by: string; to?: string[][] | undefined; of?: string | undefined }> | undefined;
}

export const ascendByCall = new Function(`${ASCEND_JS}; return ascendByCall;`)() as (r: AscentConstraint | null, call: CallForAscent, targetClass: string | null) => { follows: boolean; r: AscentConstraint | null };

/** The class of a symbol `repo:file#Class.method` as the bindings cite it (`file#Class`), or null if it is not a method. */
export function keyClass(k: string): string | null {
  const h = k.indexOf("#"), p = k.lastIndexOf(".");
  return p > h && h > 0 ? k.slice(k.indexOf(":") + 1, p) : null;
}
/** Key of a constraint, to avoid expanding the same thing twice. */
export const ascentSignature = (r: AscentConstraint | null) => (r ? `${r.by}=${r.class}` : "");
