import { ArchiveOrder } from "./bus.js";
import { CreateOrder } from "./cases/CreateOrder.js";
import { CloseSession } from "./cases/CloseSession.js";
import { Audit } from "./cases/Audit.js";
import { withLog, run, execute, type UseCase } from "./executor.js";

export class OrdersService {
  constructor(
    private readonly _create: CreateOrder,
    private readonly _close: CloseSession,
    private readonly bus: any,
  ) {}

  create(id: string) {
    return execute({ useCase: this._create, entry: { id } });
  }

  close(id: string) {
    return run(this._close, { id });
  }

  audit(event: string) {
    return withLog(new Audit(), { event });
  }

  archive(id: string) {
    return this.bus.execute(new ArchiveOrder(id));
  }

  byType(type: string, cases: Record<string, UseCase<{ id: string }, void>>) {
    const useCase: UseCase<{ id: string }, void> = cases[type]!;
    return useCase.execute({ id: type });
  }
}

export const service = new OrdersService(new CreateOrder(), new CloseSession(), null);
