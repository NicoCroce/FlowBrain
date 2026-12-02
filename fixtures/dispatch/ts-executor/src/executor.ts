/** Un caso de uso: lo que ejecuta el ejecutor genérico. Varias clases lo implementan. */
export interface UseCase<E, S> {
  execute(entry: E): Promise<S>;
}

export function adaptError(e: unknown): Error {
  return e instanceof Error ? e : new Error(String(e));
}

/** Ejecutor genérico con el caso adentro de un objeto (`{ caso, entrada }`): despacha por `0.caso`. */
export async function execute<E, S>({ useCase, entry }: { useCase: UseCase<E, S>; entry: E }): Promise<S> {
  try {
    return await useCase.execute(entry);
  } catch (e) {
    throw adaptError(e);
  }
}

/** Ejecutor posicional: despacha por su primer parámetro. */
export function run<E, S>(useCase: UseCase<E, S>, entry: E): Promise<S> {
  return useCase.execute(entry);
}

/** Un decorador de ejecución que pasa su parámetro a otro ejecutor: la ligadura llega de quien lo llama. */
export function withLog<E, S>(useCase: UseCase<E, S>, entry: E): Promise<S> {
  return execute({ useCase, entry });
}
