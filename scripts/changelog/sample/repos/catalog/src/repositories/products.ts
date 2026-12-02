import { prisma } from "../db.js";

export function stockOf(id: string) {
  return prisma.product.findUnique({ where: { id }, select: { stock: true } });
}
