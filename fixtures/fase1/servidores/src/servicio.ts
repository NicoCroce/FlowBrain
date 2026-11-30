import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

export class Servicio {
  ver(id: number) {
    return prisma.user.findUnique({ where: { id } });
  }
  ordenes() {
    return prisma.order.findMany();
  }
  crearOrden() {
    return prisma.order.create({ data: {} });
  }
  crear() {
    return prisma.user.create({ data: {} });
  }
  items() {
    return prisma.item.findMany();
  }
  salud() {
    return "ok";
  }
}
export const svc = new Servicio();
