import { prisma } from "../db.js";

export function stockDe(id: string) {
  return prisma.producto.findUnique({ where: { id }, select: { stock: true } });
}
