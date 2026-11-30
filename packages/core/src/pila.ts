/**
 * Recorridos en profundidad sin recursión de JavaScript (H11, dec. 300): la función de visita es un generador que, en vez
 * de llamarse a sí misma, entrega (`yield`) los argumentos de la visita hija; esta función las corre con una pila
 * explícita. El orden de los efectos es exactamente el de la versión recursiva (lo de antes del `yield`, la hija entera,
 * lo de después), pero una cadena de miles de llamadas no desborda la pila del motor.
 */
export function recorrerConPila<A extends unknown[]>(visitar: (...args: A) => Generator<A, void, void>, ...inicial: A): void {
  const pila: Array<Generator<A, void, void>> = [visitar(...inicial)];
  while (pila.length) {
    const r = pila[pila.length - 1]!.next();
    if (r.done) pila.pop();
    else pila.push(visitar(...r.value));
  }
}

/**
 * Lo mismo para una visita que devuelve un valor: el generador entrega los argumentos de la hija y recibe (como valor
 * del `yield`) lo que devolvió. Devuelve lo que devuelve la visita inicial.
 */
export function calcularConPila<A extends unknown[], R>(visitar: (...args: A) => Generator<A, R, R>, ...inicial: A): R {
  const pila: Array<Generator<A, R, R>> = [visitar(...inicial)];
  let valor: R | undefined;
  let hay = false;
  for (;;) {
    const g = pila[pila.length - 1]!;
    const r = hay ? g.next(valor as R) : g.next(undefined as unknown as R);
    hay = false;
    if (r.done) {
      pila.pop();
      if (!pila.length) return r.value;
      valor = r.value;
      hay = true;
    } else pila.push(visitar(...r.value));
  }
}
