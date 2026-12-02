import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

export class Service {
  ver(id: number) {
    return prisma.user.findUnique({ where: { id } });
  }
  orders() {
    return prisma.order.findMany();
  }
  createOrder() {
    return prisma.order.create({ data: {} });
  }
  create() {
    return prisma.user.create({ data: {} });
  }
  items() {
    return prisma.item.findMany();
  }
  health() {
    return "ok";
  }
}
export const svc = new Service();
