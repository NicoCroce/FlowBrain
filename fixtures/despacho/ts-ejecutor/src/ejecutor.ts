/** Un caso de uso: lo que ejecuta el ejecutor genérico. Varias clases lo implementan. */
export interface CasoDeUso<E, S> {
  execute(entrada: E): Promise<S>;
}

export function adaptarError(e: unknown): Error {
  return e instanceof Error ? e : new Error(String(e));
}

/** Ejecutor genérico con el caso adentro de un objeto (`{ caso, entrada }`): despacha por `0.caso`. */
export async function ejecutar<E, S>({ caso, entrada }: { caso: CasoDeUso<E, S>; entrada: E }): Promise<S> {
  try {
    return await caso.execute(entrada);
  } catch (e) {
    throw adaptarError(e);
  }
}

/** Ejecutor posicional: despacha por su primer parámetro. */
export function correr<E, S>(caso: CasoDeUso<E, S>, entrada: E): Promise<S> {
  return caso.execute(entrada);
}

/** Un decorador de ejecución que pasa su parámetro a otro ejecutor: la ligadura llega de quien lo llama. */
export function conLog<E, S>(caso: CasoDeUso<E, S>, entrada: E): Promise<S> {
  return ejecutar({ caso, entrada });
}
