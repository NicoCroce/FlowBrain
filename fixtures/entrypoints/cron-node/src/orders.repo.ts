import { PrismaClient } from "@prisma/client";

export class OrdersRepo {
  constructor(private readonly db: PrismaClient) {}

  deleteOld() {
    return this.db.order.deleteMany({});
  }

  count() {
    return this.db.order.count();
  }

  summarize() {
    return this.db.summary.create({ data: { id: "1", day: "hoy" } });
  }
}
