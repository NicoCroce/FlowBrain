import { prisma } from "../db.js";
import type { UseCase } from "./executor.js";
import { EmailNotices } from "../adapters/notices.js";

/** Devuelve el pago: lo marca reembolsado, registra el reembolso y le manda el comprobante al cliente. */
export class RefundPayment implements UseCase<{ id: string; reason: string }, void> {
  constructor(private readonly notices: EmailNotices = new EmailNotices()) {}

  async execute(entry: { id: string; reason: string }): Promise<void> {
    const payment = await prisma.payment.findUnique({ where: { id: entry.id }, select: { amount: true, status: true } });
    if (!payment || payment.status !== "approved") throw new Error("solo se reembolsa un pago aprobado");
    await prisma.payment.update({ where: { id: entry.id }, data: { status: "refunded", refundedAt: new Date() } });
    await prisma.refund.create({ data: { id: entry.id, paymentId: entry.id, amount: payment.amount, reason: entry.reason } });
    await this.notices.refundReceipt(entry.id, payment.amount);
  }
}
