import { BaseRepository, OrdersRepository } from "./repositorios";

export class OrdersService {
  constructor(
    private readonly generico: BaseRepository<{ id: number }>,
    private readonly orders: OrdersRepository,
  ) {}
  guardarVirtual() {
    return this.generico.guardar({ id: 1 });
  }
  guardarConcreto() {
    return this.orders.guardar({ id: 1 });
  }
  guardarNuevo() {
    const r: BaseRepository<{ id: number }> = new OrdersRepository();
    return r.guardar({ id: 1 });
  }
}
