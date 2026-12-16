import { Model } from "sequelize";

export class Order extends Model {}
Order.init({}, { tableName: "orders" } as never);

export async function approve(id: number) {
  const order = await Order.findByPk(id);
  if (!order) return null;
  await order.update({ status: "approved" });
  return order;
}
export async function fresh(total: number) {
  const order = new Order({ total });
  await order.save();
}
export async function closeAll() {
  for (const order of await Order.findAll({ where: { status: "open" } })) await order.destroy();
}
export async function touch(order: Order) {
  await order.increment("views");
}
export async function first(code: string) {
  const [order] = await Order.findOrCreate({ where: { code } });
  await order.save();
}
// Not a row: an object of the app that happens to have `update` and `save`.
export async function other(cart: { update(x: object): void; save(): void }) {
  cart.update({ a: 1 });
  cart.save();
}
