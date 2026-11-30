import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

export class BaseRepository<T> {
  guardar(x: T) {
    return prisma.user.create({ data: x as never });
  }
}

export class OrdersRepository extends BaseRepository<{ id: number }> {
  guardar(x: { id: number }) {
    return prisma.order.create({ data: x });
  }
}
