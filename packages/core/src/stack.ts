/**
 * Depth-first walks without JavaScript recursion (H11, dec. 300): the visit function is a generator that, instead of calling
 * itself, yields the arguments of the child visit; this function runs them with an explicit stack. The order of effects is
 * exactly that of the recursive version (what comes before the `yield`, the whole child, what comes after), but a chain
 * of thousands of calls does not overflow the engine's stack.
 */
export function walkWithStack<A extends unknown[]>(visit: (...args: A) => Generator<A, void, void>, ...initial: A): void {
  const stack: Array<Generator<A, void, void>> = [visit(...initial)];
  while (stack.length) {
    const r = stack[stack.length - 1]!.next();
    if (r.done) stack.pop();
    else stack.push(visit(...r.value));
  }
}

/**
 * The same for a visit that returns a value: the generator yields the child's arguments and receives (as the value of the
 * `yield`) what it returned. It returns what the initial visit returns.
 */
export function computeWithStack<A extends unknown[], R>(visit: (...args: A) => Generator<A, R, R>, ...initial: A): R {
  const stack: Array<Generator<A, R, R>> = [visit(...initial)];
  let value: R | undefined;
  let has = false;
  for (;;) {
    const g = stack[stack.length - 1]!;
    const r = has ? g.next(value as R) : g.next(undefined as unknown as R);
    has = false;
    if (r.done) {
      stack.pop();
      if (!stack.length) return r.value;
      value = r.value;
      has = true;
    } else stack.push(visit(...r.value));
  }
}
