import { CancelPayment } from "../usecases/CancelPayment.js";
import { RefundPayment } from "../usecases/RefundPayment.js";
import { execute, type UseCase } from "../usecases/executor.js";

type Operation = UseCase<{ id: string; reason: string }, void>;

export class PaymentsService {
  constructor(
    private readonly _refund: RefundPayment,
    private readonly _cancel: CancelPayment,
  ) {}

  refund(id: string, reason: string) {
    return execute({ useCase: this._refund, entry: { id, reason } });
  }

  cancel(id: string, reason: string) {
    return execute({ useCase: this._cancel, entry: { id, reason } });
  }

  /** La operación se elige en tiempo de ejecución: el índice no puede saber cuál corre. */
  operate(action: string, id: string, operations: Record<string, Operation>) {
    const operation: Operation = operations[action]!;
    return operation.execute({ id, reason: action });
  }
}

export const payments = new PaymentsService(new RefundPayment(), new CancelPayment());
