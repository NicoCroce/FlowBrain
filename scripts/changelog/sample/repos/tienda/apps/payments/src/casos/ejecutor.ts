/** Un caso de uso de pagos: lo que corre el ejecutor genérico. Reembolsar y Cancelar lo implementan. */
export interface CasoDeUso<E, S> {
  execute(entrada: E): Promise<S>;
}

export function adaptarError(e: unknown): Error {
  return e instanceof Error ? e : new Error(String(e));
}

/** Ejecutor genérico compartido por todas las operaciones sobre un pago. */
export async function ejecutar<E, S>({ caso, entrada }: { caso: CasoDeUso<E, S>; entrada: E }): Promise<S> {
  try {
    return await caso.execute(entrada);
  } catch (e) {
    throw adaptarError(e);
  }
}
