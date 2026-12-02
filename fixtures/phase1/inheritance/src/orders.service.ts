import { BaseRepository, OrdersRepository } from "./repositories";

export class OrdersService {
  constructor(
    private readonly generic: BaseRepository<{ id: number }>,
    private readonly orders: OrdersRepository,
  ) {}
  saveVirtual() {
    return this.generic.save({ id: 1 });
  }
  saveConcrete() {
    return this.orders.save({ id: 1 });
  }
  saveNew() {
    const r: BaseRepository<{ id: number }> = new OrdersRepository();
    return r.save({ id: 1 });
  }
}
