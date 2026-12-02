import { prisma } from "../db.js";
import type { UseCase } from "./executor.js";

/** Cancela un pago pendiente con su motivo. */
export class CancelPayment implements UseCase<{ id: string; reason: string }, void> {
  async execute(entry: { id: string; reason: string }): Promise<void> {
    await prisma.payment.update({ where: { id: entry.id }, data: { status: "cancelled", reason: entry.reason } });
  }
}
