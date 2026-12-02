/** Un caso de uso de pagos: lo que corre el ejecutor genérico. RefundPayment y CancelPayment lo implementan. */
export interface UseCase<E, S> {
  execute(entry: E): Promise<S>;
}

export function adaptError(e: unknown): Error {
  return e instanceof Error ? e : new Error(String(e));
}

/** Ejecutor genérico compartido por todas las operaciones sobre un pago. */
export async function execute<E, S>({ useCase, entry }: { useCase: UseCase<E, S>; entry: E }): Promise<S> {
  try {
    return await useCase.execute(entry);
  } catch (e) {
    throw adaptError(e);
  }
}
