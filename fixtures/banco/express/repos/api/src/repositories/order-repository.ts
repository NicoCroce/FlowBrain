import { db } from "../db/pool";

export class OrderRepository {
  async listByUser(userId: number) {
    return db("orders").where({ user_id: userId }).select("id", "total");
  }

  async create(userId: number, total: number) {
    return db("orders").insert({ user_id: userId, total });
  }
}
