import { OrderRepository } from "../repositories/order-repository";
import { UserRepository } from "../repositories/user-repository";

export class OrderService {
  private readonly orders = new OrderRepository();
  private readonly users = new UserRepository();

  async place(userId: number, total: number) {
    const ok = await this.users.exists(userId);
    if (!ok) throw new Error("unknown user");
    return this.orders.create(userId, total);
  }

  async history(userId: number) {
    return this.orders.listByUser(userId);
  }
}
