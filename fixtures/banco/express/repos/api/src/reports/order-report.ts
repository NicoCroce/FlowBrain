import { col, fn } from "sequelize";
import { Customer, OrderRow } from "../db/models";

export class OrderReport {
  // Lo que no es una columna de orders: la dirección del orden ('ASC', 'DESC'), las claves de la asociación
  // ({ model, as }), la columna de la tabla asociada (name, de users) y el alias de un cálculo (items).
  latest(userId: number) {
    return OrderRow.findAll({
      where: { user_id: userId },
      attributes: ["id", "total", [fn("COUNT", col("id")), "items"]],
      include: [{ model: Customer, as: "customer", attributes: ["name"] }],
      order: [[{ model: Customer, as: "customer" }, "name", "ASC"], ["created_at", "DESC"]],
    });
  }
}
